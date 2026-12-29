/*
 * 완성본을 건넬 때 사용자에게 보낼 글. 완성본의 시각은 모두 합칠 때 놓은 장 수로 셈함.
 */
import { replyEnds } from './common.mjs';
import { rate, soundState } from './measure.mjs';

const MOST = 4; // 구간을 적는 줄의 상한. 넘으면 한 줄에 여럿을 담아 글 전체를 15줄 안에 둠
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

/** 잘라 낸 자리가 완성본의 어디인지와 까닭. 그 바로 앞을 쓴 구간의 끝이나, 바로 뒤를 쓴 구간의 시작. */
function cutPlace(uses, [from, to], fps) {
  const [before, after] = [uses.find((s) => s.to === from), uses.find((s) => s.from === to)];
  const place = before ? `${sec(before.at + before.frames, fps)}(${before.id} 의 끝)` : `${sec(after.at, fps)}(${after.id} 의 시작)`;
  const why = [...new Set([before?.why, after?.why].filter(Boolean))].join(', ');
  return `자른 자리는 완성본의 ${place}입니다${why ? `. 까닭: ${why.replace(/\s+/g, ' ').trim()}` : ''}`;
}

const same = (a) => (b) => a.slot === b.slot && a.use === b.use;

function cutText(kit, segments, fps) {
  const cuts = segments.filter((s, i) => segments.findIndex(same(s)) === i).flatMap((first) => {
    const uses = segments.filter(same(first));
    return gaps(uses).map((gap) => `${nameOf(kit, first)}에서 ${span(...gap, uses[0].source.seen.fps)}(받은 조각의 시각)를 뺐습니다. 뺀 부분은 완성본에 없고, ${cutPlace(uses, gap, fps)}`);
  });
  return cuts.length ? `잘라 낸 곳: ${cuts.join(' / ')}` : '잘라 낸 곳: 없음. 쓴 조각은 모두 처음부터 끝까지 들어감';
}

/** 앞뒤를 잘라 동작이 도중에 끊겼을 수 있는 완성본의 자리. 같은 조각이 바로 이어지는 자리는 뺌. */
function brokenText(segments, fps) {
  const on = (a, b) => a && b && same(a)(b) && a.to === b.from;
  const ends = segments.filter((s, i) => s.to < s.source.seen.frames && !on(s, segments[i + 1]))
    .map((s) => `${sec(s.at + s.frames - s.held, fps)}(${s.id} ${s.held ? '의 그림이 멈추는 때' : '의 끝'})`);
  const starts = segments.filter((s, i) => s.from > 0 && !on(segments[i - 1], s)).map((s) => `${sec(s.at, fps)}(${s.id} 의 시작)`);
  const told = [
    ...(ends.length ? [`동작이 끝나기 전에 끝날 수 있음: 완성본 ${ends.join(', ')}`] : []),
    ...(starts.length ? [`동작이 시작한 뒤부터 보일 수 있음: 완성본 ${starts.join(', ')}`] : []),
  ];
  return told.length ? [`${told.join('. ')}. 조각을 잘라 낸 자리이니 직접 봐 주십시오.`] : [];
}

const loudOf = (heard) => ({ none: '소리 없음', short: '너무 짧아 크기를 못 잼' }[soundState(heard)] ?? `${heard.lufs} LUFS, 가장 큰 순간 ${heard.peak} dBTP`);

/** 받은 조각마다 파일 전체를 잰 소리. 크기가 같은 것끼리 묶음. */
function receivedText(kit, segments) {
  const by = new Map();
  for (const s of segments.filter((x, i) => segments.findIndex(same(x)) === i)) {
    const loud = loudOf(s.source.heard);
    by.set(loud, [...(by.get(loud) ?? []), nameOf(kit, s)]);
  }
  return `받은 조각의 소리(크기를 맞추기 전): ${[...by].map(([loud, names]) => `${loud}(${names.join(', ')})`).join(' / ')}`;
}

/** 받은 조각에 소리가 있는데 끈 구간. 끈 까닭을 "원래 소리가 거의 없어서" 라고 지어내지 않게 잰 값과 함께 냄. */
function mutedText(segments) {
  const off = segments.filter((s) => s.sound === 'mute' && soundState(s.source.heard) !== 'none');
  const by = [...new Set(off.map((s) => loudOf(s.source.heard)))].map((loud) => `${off.filter((s) => loudOf(s.source.heard) === loud).map((s) => s.id).join(', ')}(${loud})`);
  return off.length ? `. 받은 조각에 있던 소리를 끈 구간: ${by.join(' / ')}. 살리려면 말씀해 주십시오` : '';
}

/** 도구는 크기만 재므로 무슨 소리인지는 들어 달라고 함. 음악과 말소리를 청하지 않았는데 조각의 소리가 남았으면 끄는 법도 알림. */
function filmSound(kit, segments, silent, { lufs, peak }) {
  const muted = mutedText(segments);
  if (silent) return `완성본의 소리: 없음${muted}`;
  const asked = kit.music || kit.voices?.length || kit.clips.some((c) => c.say);
  const kept = segments.some((s) => s.sound !== 'mute' && soundState(s.source.heard) !== 'none');
  const off = !asked && kept ? '. 원하지 않는 소리가 들리면 말씀해 주십시오. 조각의 소리를 끄고 다시 합칠 수 있습니다(edits.json 의 sound: mute)' : '';
  return `완성본의 소리: 있음(들림). 크기를 맞춘 뒤 전체 ${lufs} LUFS, 가장 큰 순간 ${peak} dBTP. 이 소리가 무엇인지(말소리, 음악, 효과음)는 도구가 가리지 못하니 직접 들어 주십시오${off}${muted}`;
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
    '완성본 보고(사용자께 드리는 보고이며, 올릴 글이 아님)',
    `완성본: ${file}`,
    `길이: ${sec(frames, fps)}, 크기: ${values.size}, 초당 ${Number(fps.toFixed(3))}장`,
    '구간(완성본의 시각):',
    ...folded(rows, MOST).map((r) => `- ${r}`),
    cutText(kit, segments, fps),
    ...brokenText(segments, fps),
    receivedText(kit, segments),
    filmSound(kit, segments, silent, values),
    planText(kit.length, frames, fps),
    'AI 로 만든 영상입니다. 공개할 때 AI 로 만들었다고 밝혀 주십시오. 다시 압축한 파일이라 서비스가 파일 안에 넣은 출처 정보는 사라졌을 수 있습니다.',
    '도구는 길이, 크기, 소리 크기, 갑자기 바뀌는 화면만 잽니다. 이음매와 움직임이 자연스러운지, 말의 뜻, 어색한 표정, 틀린 숫자는 재지 못합니다. 처음부터 끝까지 직접 보고 들어 주십시오.',
  ];
}

/** 글 뒤에 두는 할 일. 앞에 두면 긴 글을 읽는 사이에 잊음. */
export const sendNext = (lines) => '모음 그림을 보고, 서비스가 넣은 표시가 잘리거나 가려졌으면 고쳐 다시 만듦. 괜찮으면 serve --dir D --stop 으로 서버를 끄고, [보낼 글] 과 [보낼 글 끝] 사이를 글자 그대로 마지막 답으로 보냄(사용자는 이 출력을 보지 못함). 더할 말은 그 아래에 한두 줄만. 뒤에 시각, 소리, 잘라 낸 곳을 물어도 이 글의 값만 이름과 함께 옮기고, 글에 없는 시각과 장면은 짐작하지 않음. 소리를 물으면 \'완성본의 소리\' 줄을 그대로 옮기고, 무슨 소리가 있다거나 없다고 하지 않음. '
  + replyEnds(lines);
