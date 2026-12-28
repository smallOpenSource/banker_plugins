/*
 * edits.json 의 구간 하나를 원본에서 한 번에 만듦. 원본은 읽기만 하고, 같은 내용이면 만들어 둔 것을 다시 씀.
 * 소리 크기, 소리 끔, 겹치기는 합칠 때 적용함(바꿔도 화면을 다시 만들지 않음).
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CODE, filmKit, makeDir, removeFile, wrong } from './common.mjs';
import { THREADS, alone, ff, inWork, input, needText } from './ffmpeg.mjs';
import { findFont, missingGlyphs, widthsOf } from './fonts.mjs';
import { otherShape, unfit } from './inspect.mjs';
import { hashOf, measured, rate, sheet } from './measure.mjs';
import { staleUses, uploadsOf } from './status.mjs';
import { sniffImage, tidy } from './store.mjs';
import { outDir, readEdits, sized, sourceOf } from './timeline.mjs';

const TOOL = 3; // 만드는 방법이 바뀌면 올림. 전에 만든 중간 파일을 쓰지 않게 됨
export const RATE = 48000;
export const TAGS = 'setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709'; // 표시가 없으면 브라우저마다 색을 다르게 읽음
const even = (v) => 2 * Math.round(v / 2);

/** % 로 적은 자리를 원본의 짝수 화소로. */
function pixels([x, y, w, h], { w: W, h: H }) {
  const [left, top] = [even((x * W) / 100), even((y * H) / 100)];
  return { x: left, y: top, w: Math.max(2, Math.min(W - left, even((w * W) / 100))), h: Math.max(2, Math.min(H - top, even((h * H) / 100))) };
}

const steady = (src) => `fps=${rate(src.fps).text}:start_time=0,${src.full ? 'scale=in_range=full:out_range=tv,' : ''}format=yuv420p`;

/** 다른 시각의 한 장을 따로 뽑음. 같은 입력을 갈라 쓰면 그 시각까지 장이 메모리에 쌓임. */
async function still(file, src, at, out, cwd) {
  const n = Math.min(src.seen.frames - 1, Math.round(at * src.seen.fps));
  await ff([...input(file), '-map', '0:v:0', '-vf', `${steady(src)},select='eq(n,${n})'`, '-frames:v', '1', '-c:v', 'ffv1', out], { cwd, seconds: 600, what: '덮을 장 뽑기' });
}

/** 덮을 그림을 작업 폴더에 짧은 이름으로 둠. ffmpeg 는 이름의 % 를 번호로, 확장자를 그림의 종류로 봄. */
function shortCopy(dir, name, to) {
  const from = imageOf(dir, name);
  const out = `${to}.${sniffImage(fs.readFileSync(from)).ext}`;
  fs.copyFileSync(from, out);
  return path.basename(out);
}

/** 덮는 것 하나의 필터와 입력. 시각은 원본의 초, 자리는 원본 화면. */
async function coverPart(c, k, { dir, file, src, cwd }) {
  const p = pixels(c.box, src);
  const own = src.seen.fps;
  const when = `between(n,${Math.round((c.from ?? 0) * own)},${Math.round((c.to ?? src.seen.frames / own) * own) - 1})`;
  const cut = `crop=${p.w}:${p.h}:${p.x}:${p.y}`;
  const lay = `overlay=${p.x}:${p.y}:eof_action=repeat:enable='${when}'`;
  if (c.with.blur) return { files: [], make: (from, to) => [`${from}split[k${k}][s${k}]`, `[s${k}]${cut},gblur=sigma=${Math.max(6, Math.round(Math.min(p.w, p.h) / 5))}:steps=2[c${k}]`, `[k${k}][c${k}]${lay}${to}`] };
  if (c.with.image) return { files: [shortCopy(dir, c.with.image, path.join(cwd, `cover${k}`))], make: (from, to, i) => [`[${i}:v]scale=${p.w}:${p.h}:force_original_aspect_ratio=increase:out_color_matrix=${src.matrix}:out_range=tv,crop=${p.w}:${p.h},format=yuva420p[c${k}]`, `${from}[c${k}]${lay}${to}`] };
  await still(file, src, c.with.at, `still${k}.mkv`, cwd);
  return { files: [`still${k}.mkv`], make: (from, to, i) => [`[${i}:v]${cut}[c${k}]`, `${from}[c${k}]${lay}${to}`] };
}

function imageOf(dir, name) {
  const file = path.resolve(dir, name);
  if (!fs.existsSync(file)) throw wrong(`덮을 그림이 없음: ${name}`, 'cover 의 image 에 영상 폴더 기준 경로를 적음');
  if (!sniffImage(fs.readFileSync(file))) throw wrong(`PNG, JPG, WebP 그림이 아님: ${name}`);
  return file;
}

/** 비율이 다르면 넘치게 맞춘 뒤 남길 자리만 자름. */
function fitted(src, [W, H], [cx, cy] = [0.5, 0.5]) {
  const k = Math.max(W / src.w, H / src.h);
  const [w, h] = [Math.max(W, even(src.w * k)), Math.max(H, even(src.h * k))];
  return `scale=${w}:${h}:flags=lanczos+accurate_rnd+full_chroma_int:in_color_matrix=${src.matrix}:out_color_matrix=bt709:in_range=tv:out_range=tv,crop=${W}:${H}:${even((w - W) * cx)}:${even((h - H) * cy)}`;
}

/** 글자 한 덩이의 자리(화소). x 와 y 는 가운데, step 은 줄 사이, w 는 가장 넓은 줄의 너비. */
function blockOf(t, font, [W, H]) {
  const px = Math.round(((t.size ?? 5) / 100) * H);
  const lines = t.words.split(/\r?\n/);
  const step = px * 1.35;
  return { px, lines, step, x: Math.round(((t.x ?? 50) / 100) * W), y: ((t.y ?? 75) / 100) * H, w: Math.max(...widthsOf(font, lines)) * px, h: px + (lines.length - 1) * step };
}

const EDGE = 0.05; // 화면의 가장자리에서 비워 둘 만큼
/** 화면 밖으로 나가 잘리는 글자는 2, 안쪽 90% 를 벗어난 글자는 알림. */
export function textNotes(dir, s, [W, H]) {
  return (s.text ?? []).flatMap((t, k) => {
    const b = blockOf(t, findFont(dir, t.font, t.words), [W, H]);
    return [['너비', b.x, b.w, W], ['높이', b.y, b.h, H]].flatMap(([side, at, long, full]) => {
      const room = Math.min(at, full - at) - long / 2; // 가까운 가장자리까지 남는 화소. 음수면 잘림
      const told = `글자가 화면 ${side}의 ${Math.round((long / full) * 100)}%`;
      if (room < 0) throw wrong(`구간 ${s.id} 의 text[${k}]: 글자가 화면 밖으로 나가 잘림. ${told}`, 'words 에 \\n 을 넣어 줄을 나누거나 size 를 줄임. 그래도 나가면 x 와 y 를 옮김');
      return room < full * EDGE ? [`구간 ${s.id} 의 text[${k}]: 글자가 화면 가장자리에 붙음(안쪽 90% 를 벗어남). ${told}`] : [];
    });
  });
}

const paint = (c) => `0x${c.slice(1)}`;
/** 글자 뒤의 바탕. 줄마다 그리면 겹친 자리가 진해지므로 네모 하나를 얹음. drawbox 는 색을 bt601 로 바꿔 넣어 쓰지 않음. */
function backPart(k, t, b, when) {
  const pad = b.px * 0.3;
  const [w, h] = [even(b.w + 2 * pad), even(b.h + 2 * pad)];
  const made = `color=c=${paint(t.back)}:s=${w}x${h}:r=1:d=1,format=rgba,scale=out_color_matrix=bt709:out_range=tv,format=yuva420p[b${k}]`;
  return { made, lay: `overlay=${even(b.x - w / 2)}:${even(b.y - h / 2)}:eof_action=repeat:enable='${when}'` };
}

/** 글자 한 덩이: 바탕을 먼저 얹고 줄마다 하나씩 그림. 자리는 덩이의 가운데, 시각은 이 구간이 시작한 뒤의 초. */
function textPart(t, k, { size, fps, frames, cwd, dir }) {
  const font = findFont(dir, t.font, t.words);
  const lack = missingGlyphs(font, t.words);
  if (lack.length) throw wrong(`글꼴에 없는 글자: ${lack.join(' ')} (${path.basename(font)})`, '그 글자가 있는 글꼴을 font 로 줌');
  fs.copyFileSync(font, path.join(cwd, `font${k}`)); // 경로의 쌍점과 공백이 필터 글을 깨지 않게 짧은 이름으로 둠
  const b = blockOf(t, font, size);
  const { px, lines, step } = b;
  const when = `between(n,${Math.round((t.from ?? 0) * fps)},${Math.round((t.to ?? frames / fps) * fps) - 1})`;
  const look = t.back ? '' : `:borderw=${Math.max(1, Math.round(px / 18))}:bordercolor=0x000000a0`;
  const draws = lines.map((line, i) => {
    if (!line.trim()) return null;
    fs.writeFileSync(path.join(cwd, `line${k}-${i}`), line);
    const base = Math.round(b.y + (i - (lines.length - 1) / 2) * step + px * 0.36); // 글자의 밑줄. 줄마다 높이가 흔들리지 않게 함
    return `drawtext=fontfile=font${k}:textfile=line${k}-${i}:expansion=none:fontsize=${px}:fontcolor=${paint(t.color ?? '#ffffff')}:x=${b.x}-text_w/2:y=${base}-ascent${look}:enable='${when}'`;
  }).filter(Boolean);
  const back = t.back ? backPart(k, t, b, when) : null;
  return [...(back ? [back.made] : []), `[t${k}]${back ? `[b${k}]${back.lay},` : ''}${draws.join(',')}[t${k + 1}]`];
}

/** 화면을 만드는 필터: 원본에 덮기 -> 자르기와 빠르기 -> 크기와 색 -> 글자. */
async function picture(s, ctx) {
  const { src, size, fps } = ctx;
  const [chain, files] = [[`[0:v:0]${steady(src)}[p0]`], []];
  for (const [k, c] of (s.cover ?? []).entries()) {
    const part = await coverPart(c, k, ctx);
    chain.push(...part.make(`[p${k}]`, `[p${k + 1}]`, files.length + 1));
    files.push(...part.files);
  }
  const text = s.text ?? [];
  const speed = s.speed === 1 ? '' : `/${s.speed}`;
  const steps = [`trim=start_frame=${s.from}:end_frame=${s.to}`, `setpts=(PTS-STARTPTS)${speed}`, `fps=${fps.text}`, `tpad=stop_mode=clone:stop=${s.held + 2 + Math.ceil(fps.value / src.seen.fps)}`, `trim=end_frame=${s.frames}`, fitted(src, size, s.crop), 'setsar=1', 'format=yuv420p'];
  chain.push(`[p${(s.cover ?? []).length}]${steps.join(',')}[t0]`, ...text.flatMap((t, k) => textPart(t, k, { ...ctx, frames: s.frames, fps: fps.value })), `[t${text.length}]${TAGS}[v]`);
  return { chain, files };
}

/** 빠르기를 바꾼 뒤 구간의 소리가 끝나는 표본. 합칠 때 여기서 소리를 줄임. */
export const soundEnd = (s) => Math.round(((s.end - s.start) * RATE) / s.speed);

const SOFT = 240; // atempo 에 넣기 전에 끝에서 줄이는 표본 수
const SPARE = 2400; // 뒤에 더 넣는 빈 표본 수. atempo 가 모자라게 내는 것은 0.5배에서 잰 1232개가 가장 많았음
/** atempo 는 느리게 하면 셈보다 짧게 내고, 뚝 끊긴 끝은 그 앞으로 번져 튐. 끝을 줄이고 빈 소리를 더해 넣은 뒤 셈한 자리에서 자름. */
function tempo(s, count) {
  if (s.speed === 1) return '';
  const soft = Math.min(SOFT, count);
  return `afade=t=out:start_sample=${count - soft}:nb_samples=${soft},apad=pad_len=${SPARE},atempo=${s.speed},atrim=end_sample=${soundEnd(s)},`;
}

/** 소리는 화면과 같은 길이로. 늦게 시작하면 앞을 채우고, 모자라면 뒤를 채움. 표본 하나까지는 길 수 있음(이어 붙일 때 모자라지 않게). */
function sound(s, src, fps) {
  const length = Math.ceil((s.frames * RATE) / fps.value - 1e-6);
  if (!src.sound) return `anullsrc=r=${RATE}:cl=stereo,atrim=end_sample=${length}[a]`;
  const [from, to] = [s.start, s.end].map((v) => Math.round(v * RATE));
  return `[0:a:0]aresample=${RATE}:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=start_sample=${from}:end_sample=${to},asetpts=PTS-STARTPTS,${tempo(s, to - from)}apad,atrim=end_sample=${length}[a]`;
}

/** 이 구간의 화면과 소리를 정하는 것 모두의 지문. */
async function printOf(s, { dir, src, size, fps }) {
  const shas = [];
  for (const c of s.cover ?? []) if (c.with.image) shas.push(await hashOf(imageOf(dir, c.with.image)));
  for (const t of s.text ?? []) shas.push(await hashOf(findFont(dir, t.font, t.words)));
  const { start, end, speed, hold, crop = null, cover = [], text = [] } = s;
  return createHash('sha256').update(JSON.stringify([TOOL, src.sha, { start, end, speed, hold, crop, cover, text }, shas, size, fps.text])).digest('hex').slice(0, 16);
}

/** 구간의 중간 파일. 이미 있으면 그대로 씀. { file, made }. */
export async function part(dir, kit, s) {
  const [src, fps, size] = [s.source, rate(kit.fps), kit.size];
  for (const f of new Set((s.text ?? []).filter((t) => !t.font).map((t) => findFont(dir, null, t.words)))) console.log(`글꼴: ${f}`);
  const parts = path.join(outDir(dir), 'parts');
  makeDir(parts);
  const file = path.join(parts, `${s.id}-${await printOf(s, { dir, src, size, fps })}.mov`);
  if (fs.existsSync(file)) return { file, made: false };
  await inWork(outDir(dir), async (cwd) => {
    const { chain, files } = await picture(s, { dir, file: s.path, src, size, fps, cwd });
    const inputs = [s.path, ...files].flatMap((f) => input(f));
    await ff([...inputs, '-filter_complex', [...chain, sound(s, src, fps)].join(';'), '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', '-bf', '0', '-threads', String(THREADS), '-c:a', 'pcm_s16le', 'part.mov'], { cwd, seconds: 300 + (s.frames / fps.value) * 60, what: `구간 ${s.id} 만들기` });
    for (const old of fs.readdirSync(parts)) if (old.startsWith(`${s.id}-`) && /^[0-9a-f]{16}\.mov$/.test(old.slice(s.id.length + 1))) removeFile(path.join(parts, old));
    fs.renameSync(path.join(cwd, 'part.mov'), file);
  });
  return { file, made: true };
}

const HIDDEN = '서비스가 넣은 표시가 잘리거나 가려졌으면 고쳐 다시 만듦';
/** 서비스가 화면에 넣은 표시를 없앴을 수 있는 것. */
function hiddenNotes(s, [W, H]) {
  const [own, want] = [s.source.w / s.source.h, W / H];
  const cut = Math.round(50 * (1 - Math.min(own / want, want / own))); // 한쪽에서 잘리는 %
  return [
    ...(!s.crop && otherShape(s.source.w, s.source.h, [W, H]) ? [`구간 ${s.id}: 비율이 달라 저절로 잘림(${own > want ? '왼쪽과 오른쪽' : '위와 아래'}에서 ${cut}% 씩). 남길 자리는 crop 으로 정함. ${HIDDEN}`] : []),
    ...(s.cover?.length ? [`구간 ${s.id}: 화면을 덮은 곳이 있음. ${HIDDEN}`] : []),
  ];
}

/** 자른 까닭을 묻는 말에 모델이 지어내지 않게, 적지 않았으면 알림. */
const uncut = (s) => (!s.why && (s.from > 0 || s.to < s.source.seen.frames) ? [`구간 ${s.id}: 조각의 앞이나 뒤를 잘랐는데 까닭(why)이 없음. 적으면 merge 가 사용자에게 보낼 글에 넣음`] : []);

/** 구간이 쓰는 원본을 재고 장 수를 셈함. notes 는 편집과 합치기가 함께 알릴 것. */
export async function prepared(dir, kit, s) {
  if (s.text?.length) needText();
  const file = sourceOf(dir, kit, s, 'video');
  const source = await measured(path.join(outDir(dir), 'cache'), file);
  if (!source.seen) throw wrong(`화면이 없는 파일: ${s.slot} ${s.use}판`);
  const [why] = unfit(source);
  if (why) throw wrong(`${s.slot} ${s.use}판: ${why}`, '다시 받아 올리고 use 를 새 판으로 바꿈');
  const ready = sized(s, source, kit.fps);
  return { ...ready, path: file, notes: [...ready.notes, ...uncut(ready), ...textNotes(dir, s, kit.size), ...hiddenNotes(ready, kit.size)] };
}

export async function runEdit(dir, id) {
  const [kit, edits] = [filmKit(dir), readEdits(dir)];
  const s = edits.segments.find((x) => x.id === id);
  if (!s) throw wrong(`없는 구간: ${id}`, `구간: ${edits.segments.map((x) => x.id).join(', ') || '없음. edits.json 의 segments 에 적음'}`);
  return alone(async () => {
    await tidy(dir);
    const ready = await prepared(dir, kit, s);
    const { file, made } = await part(dir, kit, ready);
    const fps = rate(kit.fps).value;
    const view = await sheet(file, { frames: ready.frames, fps, w: kit.size[0], h: kit.size[1] }, [], path.join(outDir(dir), 'sheets', `edit-${id}.jpg`));
    const notes = [...staleUses({ segments: [s] }, uploadsOf(dir, kit)), ...ready.notes];
    for (const n of notes) console.log(`알림 ${n}`);
    return { code: CODE.ok, reason: `구간 ${id}: ${(ready.frames / fps).toFixed(2)}초${made ? '' : ' (바뀐 것이 없어 만들어 둔 것을 씀)'}`, next: '모음 그림을 열어 덮은 자리, 글자, 서비스가 넣은 표시를 봄. 표시가 잘리거나 가려졌으면 고쳐 다시 만듦. 소리 크기와 겹치기는 merge 에서 적용됨', file, made, frames: ready.frames, sheet: view, notes };
  });
}
