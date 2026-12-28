/*
 * 구간을 모두 만들어 잇고, 소리를 섞어 완성본 하나를 만든 뒤 다시 잼.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { filmKit, inside, makeDir, real, removeFile, wrong } from './common.mjs';
import { RATE, TAGS, part, prepared, soundEnd } from './edit.mjs';
import { THREADS, alone, ff, inWork, input } from './ffmpeg.mjs';
import { BRIEF, cutShort, faultNotes, inspectFinal, spans } from './inspect.mjs';
import { LIMITS, measured, rate, soundState } from './measure.mjs';
import { Mix, addMusic, fades, master, power } from './mix.mjs';
import { reportLines, sendNext } from './report.mjs';
import { staleUses, unused, uploadsOf } from './status.mjs';
import { placeNew, tidy } from './store.mjs';
import { laid, narrationAt, outDir, readEdits, sourceOf } from './timeline.mjs';

const EDGE = 480; // 컷에서 소리가 튀지 않게 줄이는 표본 수
const CREDIT = '다시 압축한 파일이라 서비스가 파일 안에 넣은 출처 정보가 사라졌을 수 있음. 공개할 때 AI 로 만들었다고 밝히고, 서비스가 화면에 넣은 표시가 잘리거나 가려졌으면 고쳐 다시 만듦';

/** 아직 없는 파일은 있는 윗 폴더까지만 링크를 따라감. 뿌리까지 없으면 2. 뒤의 셋은 다른 운영체제의 경로를 시험할 때 바꿈. */
export function placeOf(p, { way = path, exists = fs.existsSync, follow = real } = {}) {
  const rest = [];
  let at = way.resolve(p);
  while (!exists(at)) {
    const up = way.dirname(at);
    if (up === at) throw wrong(`없는 드라이브나 공유 폴더임: ${p}`, '--out 을 있는 드라이브의 자리로 주거나 뺌');
    rest.unshift(way.basename(at));
    at = up;
  }
  return way.join(follow(at), ...rest);
}

const plain = (title) => String(title).normalize('NFC').replace(/[\p{Cc}<>:"/\\|?*]+/gu, ' ').trim().replace(/\s+/g, '-').replace(/^\.+|\.+$/g, '').slice(0, 60) || 'video';
/** 완성본 옆에 함께 쓰는 정보 파일. */
const infoOf = (file) => file.replace(/\.mp4$/i, '.json');
/** 그 이름이 쓰이는가. 가리키는 곳이 없는 링크도 이름은 차지함. */
const taken = (f) => Boolean(fs.lstatSync(f, { throwIfNoEntry: false }));
/** out/ 에서 아직 쓰지 않은 다음 번호. */
function nextName(dir, kit) {
  for (let n = 1; ; n += 1) { const f = path.join(outDir(dir), `${plain(kit.title)}-${n}.mp4`); if (!taken(f) && !taken(infoOf(f))) return f; }
}
/** 완성본을 둘 자리. 원본이 있는 upload/ 안과 입력 파일은 받지 않음(심볼릭 링크로 가리켜도). */
export function target(dir, kit, asked, sources) {
  if (!asked) return nextName(dir, kit);
  const file = placeOf(asked);
  if (!/\.mp4$/i.test(file)) throw wrong(`--out 은 .mp4 파일이어야 함: ${asked}`);
  if (inside(placeOf(path.join(dir, 'upload')), file)) throw wrong(`원본이 있는 upload/ 안에는 쓰지 않음: ${asked}`, '--out 을 다른 자리로 주거나 뺌');
  if (sources.some((s) => placeOf(s) === file)) throw wrong(`입력과 같은 파일에는 쓰지 않음: ${asked}`, '--out 을 다른 자리로 주거나 뺌');
  const there = [file, infoOf(file)].find((f) => fs.existsSync(f));
  if (there) throw wrong(`이미 있는 파일은 덮지 않음: ${there}`, '--out 을 다른 이름으로 주거나 뺌');
  return file;
}

/** 말소리가 든 칸인가(해설을 따로 받으면 아님). */
const speaks = (kit, slot) => { const c = kit.clips.find((x) => x.id === slot); return Boolean(c?.say && !c.voice); };
/** 말소리를 같은 크기로 맞출 값. 칸과 판마다 한 번 잰 값이라 나눈 구간이 모두 같음. */
export const level = (heard) => (soundState(heard) === 'ok' ? Math.max(-24, Math.min(24, LIMITS.voice - heard.lufs)) : 0);

/** 원본의 소리에서 구간이 시작하는 표본. 구간의 소리도 여기서 잘려 있음. */
const readFrom = (s) => Math.round(s.start * RATE);
/** 앞 구간의 소리가 원본에서처럼 뒤 구간으로 바로 이어지는가. 빠르기를 바꾸면 소리를 새로 셈해 이어지지 않음. */
function runsOn(a, b, perFrame) {
  if (!a || !b || a.path !== b.path || a.to !== b.from) return false;
  if (a.held || a.over || [a, b].some((s) => s.speed !== 1 || s.sound === 'mute')) return false;
  return Math.abs(readFrom(b) - readFrom(a) - a.frames * perFrame) <= 1;
}

/** 구간에 곱할 값. 앞 구간(before)에서 이어지면 0.01초 안에서 앞의 크기를 이어 바꿈. */
const steered = (own, before) => (k) => (k < EDGE ? before + ((own - before) * (k + 1)) / EDGE : own);

/** 구간 소리를 완성본에 놓음. */
async function placeSegments(mix, kit, segments, files, perFrame) {
  const edge = (joined) => (joined ? 0 : EDGE);
  let at = 0;
  for (const [i, s] of segments.entries()) {
    if (s.sound === 'mute' || !s.source.sound) continue;
    const [prev, next] = [segments[i - 1], segments[i + 1]];
    const [after, before] = [runsOn(prev, s, perFrame), runsOn(s, next, perFrame)];
    // 이어지는 구간은 원본의 표본 수대로 놓음. 자리마다 반올림하면 표본 하나가 겹치거나 비어 튐
    at = after ? at + readFrom(s) - readFrom(prev) : Math.round(s.at * perFrame);
    const length = before ? readFrom(next) - readFrom(s) : Math.round(s.frames * perFrame);
    // 소리는 hold 나 장 수의 반올림 때문에 구간보다 먼저 끝날 수 있음. 겹치기와 따로, 끝나는 자리에서 줄임
    const heard = before ? length : Math.min(length, soundEnd(s));
    const [whole, tail] = [fades(length, prev?.over ? Math.round(prev.over * perFrame) : edge(after), Math.round(s.over * perFrame)), fades(heard, 0, edge(before))];
    const talk = speaks(kit, s.slot);
    const loud = (x) => power((talk ? level(s.source.heard) : 0) + (x.gain ?? 0));
    const gain = steered(loud(s), loud(after ? prev : s));
    await mix.add(files[i], { at, length, talk, gain: (k) => gain(k) * whole(k) * tail(k) });
  }
}

async function placeVoices(mix, voices) {
  for (const v of voices) await mix.add(v.path, { at: Math.round(v.start * RATE), talk: true, gain: (k) => power(level(v.heard) + (v.gain ?? 0)) * Math.min(1, (k + 1) / EDGE) });
}

/** 컷으로 이어지는 구간은 concat 하나로, 겹치는 자리는 xfade 로 이음. */
export function joinFilters(segments, fps) {
  // fps 는 늘 맨 끝. ffmpeg 7.0 과 7.1 의 setpts 는 초당 장 수를 지워, 뒤에 없으면 25 로 나오거나 xfade 가 거절함
  const same = `settb=AVTB,setpts=PTS-STARTPTS,format=yuv420p,setsar=1,fps=${fps.text}`;
  // ffmpeg 4.4 의 xfade 는 앞의 것이 겹침과 함께 끝나면 끝나는 자리의 장을 되풀이하고 뒤를 한 장씩 늦춤. 끝 장을 늘려 두면 그러지 않음. 늘린 것은 -frames:v 가 자름
  const longer = `tpad=stop_mode=clone:stop=5,fps=${fps.text}`;
  const lines = segments.map((s, i) => `[${i}:v:0]${same}[v${i}]`);
  let now = null;
  for (let i = 0, g = 0; i < segments.length; g += 1) {
    const from = i;
    while (segments[i].over === 0 && i < segments.length - 1) i += 1;
    i += 1;
    const count = i - from;
    const name = count > 1 ? `[g${g}]` : `[v${from}]`;
    if (count > 1) lines.push(`${segments.slice(from, i).map((_, k) => `[v${from + k}]`).join('')}concat=n=${count}:v=1:a=0,${same}${name}`);
    if (now) lines.push(`${now}${longer}[p${g}]`, `${name}${longer}[q${g}]`, `[p${g}][q${g}]xfade=transition=fade:duration=${segments[from - 1].over / fps.value}:offset=${segments[from].at / fps.value},${same}[x${g}]`);
    now = now ? `[x${g}]` : name;
  }
  return [...lines, `${now}${TAGS}[v]`];
}

/** 조각을 한꺼번에 열므로 읽기 스레드와 미리 보는 장 수를 줄여 메모리를 아낌(1080x1920 6조각에서 1GB 안쪽). */
async function join(segments, files, fps, frames, cwd) {
  await ff([...files.flatMap((f) => ['-threads', '1', '-i', f]), '-filter_complex', joinFilters(segments, fps).join(';'), '-map', '[v]', '-an', '-frames:v', String(frames), '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-x264-params', 'rc-lookahead=20', '-profile:v', 'high', '-g', String(Math.round(fps.value * 2)), '-threads', String(THREADS), 'picture.mp4'], { cwd, seconds: 300 + (frames / fps.value) * 90, what: '구간 잇기' });
}

/** 구간 하나에서 계획한 대로 바뀌는 자리(완성본의 장). */
function marks(s, fps) {
  const { fps: own, cuts, jumps, blacks } = s.source.seen;
  const place = (n) => s.at + Math.round(((n / own - s.start) / s.speed) * fps);
  const said = (sec) => s.at + Math.round(sec * fps);
  return {
    cuts: [s.at, ...[...cuts, ...jumps].filter((n) => n >= s.from && n < s.to).map(place),
      ...(s.cover ?? []).flatMap((c) => [place((c.from ?? s.start) * own), place((c.to ?? s.end) * own)]),
      ...(s.text ?? []).flatMap((t) => [said(t.from ?? 0), said(t.to ?? 0)])],
    blacks: blacks.filter((b) => b.to >= s.from && b.from < s.to).map((b) => ({ from: place(Math.max(b.from, s.from)), to: place(Math.min(b.to, s.to - 1)) + 1 })),
    holds: s.held ? [{ from: s.at + s.frames - s.held, to: s.at + s.frames - 1 }] : [],
  };
}

/** 다시 잴 때 흠으로 보지 않게 완성본 옆에 적어 두는 것. */
export function planned(segments, fps) {
  const all = segments.map((s) => marks(s, fps));
  return { cuts: [...new Set(all.flatMap((m) => m.cuts))].filter(Boolean).sort((a, b) => a - b), blacks: all.flatMap((m) => m.blacks), holds: all.flatMap((m) => m.holds) };
}

/** 해설이나 음악으로 쓸 파일을 잼. 소리가 없으면 쓰지 못함. */
async function soundOf(cache, slot, file) {
  const seen = await measured(cache, file);
  if (!seen.heard) throw wrong(`${slot} 에 올린 파일에 소리가 없음: ${path.basename(file)}`, '소리가 있는 파일을 다시 받아 올림');
  return { path: file, ...seen };
}

/** 이 편집이 읽는 원본 모두. */
const sourcesOf = (dir, kit, { segments, narration, music }) => [...segments.map((s) => sourceOf(dir, kit, s, 'video')), ...narration.map((n) => sourceOf(dir, kit, n, 'voice')), ...(music ? [sourceOf(dir, kit, music, 'music')] : [])];

async function gather(dir, kit, edits) {
  if (!edits.segments.length) throw wrong('edits.json 의 segments 가 비어 있음', 'edit.md 의 보기처럼 쓸 조각과 판을 차례대로 적음');
  const cache = path.join(outDir(dir), 'cache');
  const ready = [];
  for (const s of edits.segments) ready.push(await prepared(dir, kit, s));
  const { segments, frames } = laid(ready, kit.fps);
  const voices = [];
  for (const n of edits.narration) {
    const file = sourceOf(dir, kit, n, 'voice');
    voices.push({ ...n, start: narrationAt(n, segments, kit.fps), ...(await soundOf(cache, n.slot, file)) });
  }
  const tune = edits.music && sourceOf(dir, kit, edits.music, 'music');
  return { segments, frames, voices, music: tune && { ...edits.music, ...(await soundOf(cache, 'music', tune)) } };
}

/** 원본의 흠 가운데 이 편집이 쓰는 것. 일부러 검게 끝내는 영상도 있어 걸림이 아니라 알림으로 냄. */
function sourceNotes(segments) {
  const dark = segments.map((s) => ({ s, blacks: s.source.seen.blacks.filter((b) => b.to >= s.from && b.from < s.to).map((b) => ({ from: Math.max(b.from, s.from), to: Math.min(b.to, s.to - 1) })) })).filter((x) => x.blacks.length);
  return dark.map(({ s, blacks }) => `구간 ${s.id}: 원본에 검은 화면이 있음(원본의 ${spans(blacks, s.source.seen.fps)}). 일부러 넣은 것이 아니면 start 와 end 로 빼거나 다시 받음`);
}

/** 말하는 조각과 해설 가운데 소리가 없거나, 너무 짧아 크기를 맞추지 못한 것. */
function speechNotes(kit, segments, voices) {
  const said = [
    ...segments.filter((s) => s.sound !== 'mute' && speaks(kit, s.slot)).map((s) => [`${s.slot} ${s.use}판`, s.source.heard, '말소리가 있어야 하는데 소리가 없음. 다시 받거나 해설을 따로 받음(voices)']),
    ...voices.map((v) => [`해설 ${v.slot} ${v.use}판`, v.heard, '소리가 없음. 다시 받음']),
  ];
  return [...new Set(said.flatMap(([name, heard, none]) => {
    const why = { none, short: BRIEF }[soundState(heard)];
    return why ? [`${name}: ${why}`] : [];
  }))];
}

/** 덜 받았거나 깨진 원본. 여러 번 써도 한 번만. 해설과 음악에 적힌 길이는 어림값이라 견주지 않음. */
function brokenNotes(segments, voices, music) {
  const used = [
    ...segments.map((s) => [`${s.slot} ${s.use}판`, [...cutShort(s.source), ...faultNotes(s.source)]]),
    ...voices.map((v) => [`해설 ${v.slot} ${v.use}판`, faultNotes(v)]),
    ...(music ? [[`음악 ${music.use}판`, faultNotes(music)]] : []),
  ];
  return [...new Set(used.flatMap(([name, notes]) => notes.map((n) => `${name}: ${n}`)))];
}

const TOUCH = 0.05; // 해설이 이만큼까지는 겹쳐도 알리지 않음(초)
/** 앞 해설과 겹치거나 말하는 구간 위에 놓인 해설. 두 말이 함께 들림. */
function narrationNotes(kit, segments, voices, fps) {
  const list = voices.map((v) => ({ name: v.slot, from: v.start, to: v.start + v.heard.seconds })).sort((a, b) => a.from - b.from);
  const talks = segments.filter((s) => s.sound !== 'mute' && speaks(kit, s.slot) && soundState(s.source.heard) !== 'none').map((s) => ({ name: s.id, from: s.at / fps, to: (s.at + s.frames - s.held) / fps }));
  const names = (others, v) => others.filter((o) => Math.min(o.to, v.to) - Math.max(o.from, v.from) > TOUCH).map((o) => o.name).join(', ');
  return list.flatMap((v, i) => {
    const [before, under] = [names(list.slice(0, i), v), names(talks, v)];
    return [...(before ? [`해설 ${v.name} 가 앞 해설(${before})과 겹침. at 을 늦추거나 다른 구간에 놓음`] : []), ...(under ? [`해설 ${v.name} 가 말하는 구간(${under}) 위에 놓임. at 을 옮기거나 그 구간의 sound 를 mute 로 둠`] : [])];
  });
}

function warnings(dir, kit, edits, { segments, frames, voices, music }, fps) {
  const uploads = uploadsOf(dir, kit);
  const total = frames / fps;
  const left = unused(kit, edits, uploads).map((s) => s.id);
  return [
    ...staleUses(edits, uploads),
    ...(left.length ? [`받았지만 edits.json 에 없음: ${left.join(', ')}`] : []),
    ...(Math.abs(total - kit.length) > 0.5 / fps ? [`완성본 ${total.toFixed(2)}초가 계획한 length ${kit.length}초와 다름`] : []),
    ...brokenNotes(segments, voices, music),
    ...segments.flatMap((s) => s.notes),
    ...sourceNotes(segments),
    ...speechNotes(kit, segments, voices),
    ...narrationNotes(kit, segments, voices, fps),
    ...voices.filter((v) => v.start + v.heard.seconds > total + 0.05).map((v) => `해설 ${v.slot} 가 완성본보다 길어 끝이 잘림`),
  ];
}

/** 완성본과 옆의 정보 파일을 함께 놓음. 둘 가운데 하나라도 이미 있으면 놓지 않고 false. */
function placePair(film, info, to) {
  if (!placeNew(info, infoOf(to))) return false;
  let placed = false;
  try { placed = placeNew(film, to); } finally { if (!placed) removeFile(infoOf(to)); }
  return placed;
}

/**
 * 놓을 폴더에 다 쓴 뒤 이름을 붙임. 중간에 멈춰도 덜 쓴 파일이 완성본 이름으로 남지 않음.
 * 합치는 동안 같은 이름이 생겼으면 next 의 이름으로 감. 폴더가 바뀔 수 있고 앞의 것이 옮겨졌을 수 있어 다시 씀.
 */
export function settle(film, info, out, next) {
  for (let to = out; ; to = next()) {
    const dir = path.dirname(to);
    makeDir(dir);
    // 정보 파일도 .mp4 로 둠. 남았을 때 치우기가 아는 꼴이고, 옆에 .json 이 없어 페이지가 완성본으로 보지 않음
    const beside = [film, info].map((from) => ({ from, at: path.join(dir, `.${randomUUID()}.mp4`) }));
    try {
      for (const { from, at } of beside) fs.copyFileSync(from, at, fs.constants.COPYFILE_EXCL);
      if (placePair(beside[0].at, beside[1].at, to)) return to;
    } finally { for (const { at } of beside) removeFile(at); }
  }
}

/** 완성본에 소리가 하나도 없는가. */
const silentOf = ({ segments, voices, music }) => voices.length === 0 && !music && segments.every((s) => s.sound === 'mute' || !s.source.sound);

/** 완성본 옆에 적을 계획. 다시 잴 때 이것과 견줌. */
function infoText(kit, edits, got, fps) {
  const { segments, frames } = got;
  const info = { tool: 'video-build-guide', title: kit.title, size: kit.size, fps, frames, length: kit.length, ...edits.output, silent: silentOf(got), segments: segments.map((s) => ({ id: s.id, slot: s.slot, use: s.use, from: s.at / fps, seconds: s.frames / fps })), ...planned(segments, fps) };
  return `${JSON.stringify(info, null, 2)}\n`;
}

async function build(dir, kit, edits, asked) {
  const fps = rate(kit.fps);
  const out = target(dir, kit, asked, sourcesOf(dir, kit, edits)); // 재는 데 오래 걸리므로 자리부터 봄
  const got = await gather(dir, kit, edits);
  const { segments, frames, voices, music } = got;
  const files = [];
  for (const s of segments) { const p = await part(dir, kit, s); files.push(p.file); console.log(`구간 ${s.id}: ${(s.frames / fps.value).toFixed(2)}초${p.made ? '' : ' (만들어 둔 것)'}`); }
  const perFrame = RATE / fps.value;
  const placed = await inWork(outDir(dir), async (cwd) => {
    const mix = new Mix(Math.round(frames * perFrame));
    await placeSegments(mix, kit, segments, files, perFrame);
    await placeVoices(mix, voices);
    const laps = music ? await addMusic(mix, music.path, { ...music, lufs: music.heard.lufs }) : null;
    if (laps) console.log(laps.how);
    const sound = await master(mix, edits.output, cwd);
    await join(segments, files, fps, frames, cwd);
    await ff([...input('picture.mp4'), ...input(sound.file), '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', '-metadata', `title=${kit.title}`, '-movflags', '+faststart', 'whole.mp4'], { cwd, seconds: 300, what: '화면과 소리 합치기' });
    const info = path.join(cwd, 'info.json');
    fs.writeFileSync(info, infoText(kit, edits, got, fps.value));
    return settle(path.join(cwd, 'whole.mp4'), info, out, () => nextName(dir, kit));
  });
  return { out: placed, moved: placed === out ? [] : [`합치는 동안 ${out} 자리에 다른 파일이 생겨 ${placed} 에 둠`], got };
}

export async function runMerge(dir, asked) {
  const [kit, edits] = [filmKit(dir), readEdits(dir)];
  return alone(async () => {
    await tidy(dir);
    const { out, moved, got } = await build(dir, kit, edits, asked);
    const notes = [...moved, ...warnings(dir, kit, edits, got, rate(kit.fps).value)];
    for (const n of notes) console.log(`알림 ${n}`);
    const seen = await inspectFinal(out, path.join(outDir(dir), 'inspect'));
    const { next, ...rest } = seen;
    // 걸림이 있으면 건넬 완성본이 아니므로 보낼 글을 내지 않음
    const lines = seen.code ? [] : reportLines({ file: out, kit, ...got, silent: silentOf(got), values: seen.values });
    if (lines.length) console.log(['[보낼 글]', ...lines, '[보낼 글 끝]'].join('\n'));
    // 할 일(next)이 출력의 맨 끝에 오게 둠
    return { ...rest, reason: `${path.basename(out)}: ${seen.reason}`, file: out, notes: [...notes, ...seen.notes], credit: CREDIT, next: lines.length ? sendNext(lines) : next };
  });
}
