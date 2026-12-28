/*
 * 완성본을 건넬 때 사용자에게 보낼 글. 완성본의 시각은 모두 합칠 때 놓은 장 수로 셈함.
 */
import { rate } from './measure.mjs';

const MOST = 5; // 구간을 적는 줄의 상한. 넘으면 한 줄에 여럿을 담아 글 전체를 15줄 안에 둠
const sec = (n, fps) => `${(n / fps).toFixed(2)}초`;
const span = (from, to, fps) => `${sec(from, fps)} ~ ${sec(to, fps)}`;

/** 사용자가 작업 페이지에서 본 조각 이름과 판. */
function nameOf(kit, { slot, use }) {
  const name = String(kit.clips.find((c) => c.id === slot)?.name ?? '').trim().replace(/\s+/g, ' ');
  return `"${name || slot}" ${use}판`;
}

/** 구간 하나가 완성본의 언제인지. */
function segmentText(kit, s, prev, { frames, fps, silent }) {
  const end = s.at + s.frames;
  const more = [
    ...(prev?.over ? [`앞 구간과 ${sec(prev.over, fps)} 겹침`] : []),
    ...(s.speed !== 1 ? [`빠르기 ${s.speed}배`] : []),
    ...(s.held ? [`끝 ${sec(s.held, fps)}는 멈춘 그림`] : []),
    ...(!silent && (s.sound === 'mute' || !s.source.sound) ? ['조각의 소리 없음'] : []),
  ];
  return `${s.id}: ${span(s.at, end, fps)}${end === frames ? '(영상의 끝)' : ''}, ${[nameOf(kit, s), ...more].join(', ')}`;
}

/** 어느 구간도 쓰지 않은 원본의 [from, to) 장. */
function gaps(uses) {
  const out = [];
  let at = 0;
  for (const s of [...uses].sort((a, b) => a.from - b.from)) {
    if (s.from > at) out.push([at, s.from]);
    at = Math.max(at, s.to);
  }
  const all = uses[0].source.seen.frames;
  return at < all ? [...out, [at, all]] : out;
}

/** 잘라 낸 자리가 완성본의 어디인지. 그 바로 앞을 쓴 구간의 끝이나, 바로 뒤를 쓴 구간의 시작. */
function cutPlace(uses, [from, to], fps) {
  const before = uses.find((s) => s.to === from);
  if (before) return `완성본 ${sec(before.at + before.frames, fps)}, ${before.id} 의 끝`;
  const after = uses.find((s) => s.from === to);
  return `완성본 ${sec(after.at, fps)}, ${after.id} 의 시작`;
}

function cutText(kit, segments, fps) {
  const same = (a) => (b) => a.slot === b.slot && a.use === b.use;
  const cuts = segments.filter((s, i) => segments.findIndex(same(s)) === i).flatMap((first) => {
    const uses = segments.filter(same(first));
    return gaps(uses).map((gap) => `${nameOf(kit, first)}의 ${span(...gap, uses[0].source.seen.fps)}(${cutPlace(uses, gap, fps)})`);
  });
  return cuts.length ? `잘라 낸 시간(받은 조각의 시각): ${cuts.join(' / ')}` : '잘라 낸 시간: 없음. 쓴 조각은 모두 처음부터 끝까지 들어감';
}

function planText(length, frames, fps) {
  const gap = frames / fps - length;
  if (Math.abs(gap) <= 0.5 / fps) return `계획한 길이: ${length}초와 같음`;
  return `계획한 길이: ${length}초보다 ${Math.abs(gap).toFixed(2)}초 ${gap > 0 ? '김' : '짧음'}`;
}

/** 줄이 most 개를 넘지 않게 이웃한 것끼리 한 줄에 담음. */
function folded(list, most) {
  const each = Math.ceil(list.length / most);
  return Array.from({ length: Math.ceil(list.length / each) }, (_, i) => list.slice(i * each, (i + 1) * each).join(' / '));
}

/** 보낼 글의 줄들. segments 와 frames 는 합칠 때 놓은 것, values 는 완성본을 잰 값. */
export function reportLines({ file, kit, segments, frames, silent, values }) {
  const fps = rate(kit.fps).value;
  const rows = segments.map((s, i) => segmentText(kit, s, segments[i - 1], { frames, fps, silent }));
  return [
    `완성본: ${file}`,
    `길이: ${sec(frames, fps)}`,
    `크기: ${values.size}, 초당 ${Number(fps.toFixed(3))}장`,
    '구간(완성본의 시각):',
    ...folded(rows, MOST).map((r) => `- ${r}`),
    cutText(kit, segments, fps),
    silent ? '소리: 없음' : `소리: 있음(전체 크기 ${values.lufs} LUFS, 가장 큰 순간 ${values.peak} dBTP)`,
    planText(kit.length, frames, fps),
    'AI 로 만든 영상입니다. 공개할 때 AI 로 만들었다고 밝혀 주십시오. 다시 압축한 파일이라 서비스가 파일 안에 넣은 출처 정보는 사라졌을 수 있습니다.',
    '재는 도구는 말의 뜻, 어색한 표정, 틀린 숫자를 모릅니다. 처음부터 끝까지 직접 보고 들어 주십시오.',
  ];
}

/** 글 뒤에 두는 할 일. 앞에 두면 긴 글을 읽는 사이에 잊음. */
export const SEND = '모음 그림을 보고, 서비스가 넣은 표시가 잘리거나 가려졌으면 고쳐 다시 만듦. 괜찮으면 serve --dir D --stop 으로 서버를 끄고, [보낼 글] 과 [보낼 글 끝] 사이를 글자 그대로 마지막 답으로 보냄(사용자는 이 출력을 보지 못함). 더할 말은 그 아래에 한두 줄만. 뒤에 시각이나 잘라 낸 곳을 물어도 이 글의 값만 옮기고, 글에 없는 시각은 짐작하지 않음';
