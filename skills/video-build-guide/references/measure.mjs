/*
 * 조각과 완성본을 재는 것. ffmpeg 로 작은 흑백 장과 소리 크기를 받아 여기서 셈함.
 * 문턱값은 실제로 받은 조각과 만든 조각으로 정했고, 뜻과 까닭은 review.md 에 있음.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CODE, Stop, writeWhole } from './common.mjs';
import { ff, input } from './ffmpeg.mjs';

const MEASURE = 6; // 재는 방법이 바뀌면 올림. 적어 둔 값을 다시 쓰지 않게 됨
const LONG = 160; // 재는 장의 긴 변
const CELL = 10; // 번쩍임을 볼 때 나누는 칸의 크기
export const LIMITS = {
  black: 16, blackTop: 48, // 평균 밝기와 가장 밝은 1% 의 밝기(0~255)
  cut: 9, cutTimes: 4, // 앞 장과의 평균 차이, 둘레 장의 몇 배
  jump: 1, jumpTimes: 8, // 화면 일부만 갑자기 바뀐 곳
  flash: 12, flashBack: 0.4, flashArea: 0.25, // 칸의 차이, 앞뒤 장이 닮은 정도, 넓이
  still: 0.12, stillCell: 1.5, stillSeconds: 0.5, // 멈춘 첫 장과의 평균 차이와 가장 크게 다른 칸의 차이
  silent: -60, voice: -16, voiceGap: 10, // 말소리를 맞출 크기(LUFS)와 알릴 차이
  brief: 0.4, briefPeak: -45, // 크기는 0.4초씩 재므로 그보다 짧은 파일은 -70 으로 나옴. 그때는 가장 큰 순간(dBTP)으로 봄
  cutShort: 0.25, cutShortPart: 0.02, // 적힌 길이보다 이만큼(초, 비율) 넘게 짧으면 덜 받은 것
  tail: 0.1, // 화면보다 이만큼(초) 넘게 긴 소리
};

/** 들리는 소리: none 없음, short 있지만 너무 짧아 크기를 못 잼, ok 있음. */
export function soundState(heard) {
  if (!heard) return 'none';
  if (heard.lufs >= LIMITS.silent) return 'ok';
  return heard.seconds < LIMITS.brief && heard.peak > LIMITS.briefPeak ? 'short' : 'none';
}

/** 24000/1001 같은 값을 ffmpeg 에 넘길 꼴로. */
export function rate(fps) {
  const ntsc = Math.round(fps * 1.001);
  return Math.abs(fps - ntsc / 1.001) < 0.006 && Math.abs(fps - Math.round(fps)) > 0.006 ? { text: `${ntsc * 1000}/1001`, value: ntsc / 1.001 } : { text: String(fps), value: Number(fps) };
}

const MATRIX = { bt709: 'bt709', smpte170m: 'bt601', bt470bg: 'bt601', fcc: 'bt601', bt2020nc: 'bt2020', bt2020c: 'bt2020' };
const HDR = { smpte2084: 'PQ', 'arib-std-b67': 'HLG' };
/** 화소 하나의 가로와 세로의 비율. 담은 파일에 적은 값(괄호 밖)이 화면에 적은 값보다 먼저임. 없으면 1. */
function pixelShape(line) {
  const [, x, y] = /, SAR (\d+):(\d+)/.exec(line) ?? /\[SAR (\d+):(\d+)/.exec(line) ?? [];
  return x > 0 && y > 0 ? x / y : 1;
}
/** `ffmpeg -i` 가 적은 화면 줄에서 크기, 화소의 비율, 초당 장 수, 색을 읽음. */
export function readPicture(line) {
  const size = /, (\d{2,5})x(\d{2,5})/.exec(line);
  if (!size) return null;
  const fps = Number(/, ([\d.]+) fps/.exec(line)?.[1] ?? /, ([\d.]+) tbr/.exec(line)?.[1] ?? 24);
  const color = (/ (?:yuv|yuvj|nv|gbr|p0)[^ (,]*\(([^)]*)\)/.exec(line)?.[1] ?? '').split(',').map((s) => s.trim());
  // 색은 matrix/primaries/transfer 로 적고, 셋이 같으면 하나로 줄여 적음
  const matrix = color.map((c) => MATRIX[c.split('/')[0]]).find(Boolean) ?? null;
  const hdr = color.map((c) => HDR[c.split('/').at(-1)]).find(Boolean) ?? null;
  return { w: Number(size[1]), h: Number(size[2]), fps, sar: pixelShape(line), matrix, hdr, full: color.includes('pc') };
}

const turned = (text) => /rotation of -?(90|270)\.00 degrees/.test(text);
/** 파일에 적힌 길이(초). 없으면 null. 머리글이 없는 소리 파일에서는 어림한 값이라 크게 틀림. */
function statedSeconds(text) {
  const [, h, m, s, start = 0] = /Duration: (\d+):(\d+):([\d.]+)(?:, start: (-?[\d.]+))?/.exec(text) ?? [];
  if (!s) return null;
  const late = /^Input #0, matroska/m.test(text) ? Math.max(0, Number(start)) : 0; // WebM 에는 길이가 아니라 끝나는 때가 적힘
  return Number(h) * 3600 + Number(m) * 60 + Number(s) - late;
}
/** 화면과 소리가 있는지, 적힌 길이, 화면의 크기, 초당 장 수, 색. 표시가 없으면 브라우저처럼 봄(높이 720 이상은 bt709). */
async function probe(file) {
  const text = await ff(input(file), { loose: true, seconds: 30 });
  const lines = text.split('\n');
  const shown = lines.find((l) => /Stream #0:\d.*: Video: /.test(l) && !l.includes('attached pic'));
  const sounds = lines.filter((l) => /Stream #0:\d.*: Audio: /.test(l)).length;
  const sound = sounds > 0;
  const p = shown ? readPicture(shown) : null;
  if (!p && !sound) throw new Stop(CODE.fix, `읽을 수 없는 파일: ${path.basename(file)}`, '파일이 재생되는지 보고 다시 받아 올림');
  const stated = sounds > 1 ? null : statedSeconds(text); // 적힌 길이는 가장 긴 줄의 것인데, 첫 소리 줄만 풀어 봄
  if (!p) return { sound, stated };
  const [w, h, sar] = turned(text) ? [p.h, p.w, 1 / p.sar] : [p.w, p.h, p.sar];
  return { ...p, w, h, sar, sound, stated, tagged: p.matrix !== null, matrix: p.matrix ?? (h >= 720 ? 'bt709' : 'bt601') };
}

const evenAtLeast = (v) => Math.max(CELL, 2 * Math.round(v / 2));
const smallSize = ({ w, h }) => { const k = LONG / Math.max(w, h); return [evenAtLeast(w * k), evenAtLeast(h * k)]; };

/** 두 장의 칸마다 평균 차이. */
function cellGaps(a, b, w, cols, rows, out) {
  out.fill(0);
  for (let y = 0; y < rows * CELL; y += 1) {
    const at = y * w;
    const row = Math.floor(y / CELL) * cols;
    for (let x = 0; x < cols * CELL; x += 1) out[row + Math.floor(x / CELL)] += Math.abs(a[at + x] - b[at + x]);
  }
  for (let i = 0; i < out.length; i += 1) out[i] /= CELL * CELL;
  return out;
}
const mean = (list) => list.reduce((s, v) => s + v, 0) / (list.length || 1);

function brightness(frame) {
  const counts = new Uint32Array(256);
  let sum = 0;
  for (const v of frame) { counts[v] += 1; sum += v; }
  let left = Math.ceil(frame.length * 0.01);
  let top = 255;
  while (top > 0 && (left -= counts[top]) > 0) top -= 1;
  return { avg: sum / frame.length, top };
}

/** 장마다 밝기, 앞 장과의 차이, 한 장만 튄 넓이를 셈하는 것. push 로 차례대로 넣음. */
function counter(w, h) {
  const [cols, rows] = [Math.floor(w / CELL), Math.floor(h / CELL)];
  const cells = () => new Float32Array(cols * rows);
  const [near, back] = [cells(), cells()];
  let last = cells();
  const drift = cells();
  let held = null; // 멈춤이 시작된 장. 앞 장하고만 견주면 천천히 움직이는 것을 멈춤으로 봄
  const alike = (a, b) => { cellGaps(a, b, w, cols, rows, drift); return mean(drift) < LIMITS.still && drift.every((v) => v < LIMITS.stillCell); };
  const keep = [];
  const out = { avg: [], top: [], gap: [], calm: [], flash: [] };
  return {
    out,
    push(frame) {
      const { avg, top } = brightness(frame);
      out.avg.push(avg); out.top.push(top); out.flash.push(0);
      const prev = keep.at(-1);
      if (prev) cellGaps(frame, prev, w, cols, rows, near);
      out.gap.push(prev ? mean(near) : 0);
      const calm = Boolean(prev) && alike(frame, held);
      out.calm.push(calm);
      if (!calm) held = frame;
      if (keep.length === 2) {
        cellGaps(frame, keep[0], w, cols, rows, back);
        const odd = near.filter((v, i) => { const least = Math.min(v, last[i]); return least > LIMITS.flash && back[i] < least * LIMITS.flashBack; }).length;
        out.flash[out.flash.length - 2] = odd / near.length;
      }
      last = near.slice();
      keep.push(frame);
      if (keep.length > 2) keep.shift();
    },
  };
}

const TAGGED = ['-v', 'repeat+level+info']; // 줄마다 [error] 같은 정도를 붙이고, 되풀이된 줄도 모두 적음
/** 돌릴 때마다 바뀌는 주소와 정도, 끝의 마침표를 뺀 오류 글. */
const plainFault = (line) => line.replace(/ @ 0x[0-9a-f]+/g, '').replace(/\[(error|fatal)\] /, '').trim().slice(0, 200).replace(/\.+$/, '');
/** 푸는 동안 ffmpeg 가 적은 오류를 셈. 긴 영상은 돌려받는 글의 앞이 버려지므로 받는 대로 봄. */
function faults() {
  const found = { count: 0, first: null };
  let rest = '';
  return {
    found,
    onText(d) {
      const lines = (rest + d).split('\n');
      rest = lines.pop();
      for (const l of lines) if (/\[(error|fatal)\]/.test(l)) { found.count += 1; found.first ??= plainFault(l); }
    },
  };
}

/** 화면을 원본의 초당 장 수로 끝까지 읽어 장마다 셈. late 는 화면이 소리보다 늦게 시작한 초. */
async function scan(file, info) {
  const [w, h] = smallSize(info);
  const fps = rate(info.fps);
  const c = counter(w, h);
  let rest = Buffer.alloc(0);
  const onData = (d) => {
    rest = rest.length ? Buffer.concat([rest, d]) : d;
    let at = 0;
    for (; rest.length - at >= w * h; at += w * h) c.push(Buffer.from(rest.subarray(at, at + w * h)));
    rest = rest.subarray(at);
  };
  const filter = `scale=${w}:${h}:flags=area,showinfo,fps=${fps.text}:start_time=0,format=gray`;
  let [early, first] = ['', null]; // 첫 장의 시각. 긴 영상은 글이 많아 앞쪽이 버려지므로 받는 대로 읽음
  const bad = faults();
  const onText = (d) => { bad.onText(d); if (first !== null) return; early += d; first = /pts_time:\s*(-?[\d.]+)\s/.exec(early)?.[1] ?? null; };
  await ff([...TAGGED, ...input(file), '-map', '0:v:0', '-vf', filter, '-f', 'rawvideo', '-'], { onData, onText, seconds: 1800, what: '화면 재기' });
  const late = Math.max(0, Number(first ?? 0));
  return { ...c.out, frames: c.out.avg.length, fps: fps.value, late, faults: bad.found };
}

/** 소리 크기(LUFS)와 참 최고 크기(dBTP). 거의 없으면 -70. */
export async function loudness(file, before = []) {
  const bad = faults();
  const text = await ff([...TAGGED, ...input(file, ...before), '-vn', '-map', '0:a:0', '-af', 'ebur128=peak=true:framelog=verbose', '-f', 'null', '-'], { onText: bad.onText, seconds: 900, what: '소리 재기' });
  const end = text.slice(text.lastIndexOf('Summary:'));
  const value = (re, other) => { const v = Number(re.exec(end)?.[1]); return Number.isFinite(v) ? v : other; };
  return { lufs: value(/I:\s+(-?[\d.]+) LUFS/, -70), peak: value(/Peak:\s+(-?[\d.]+) dBFS/, -99), faults: bad.found };
}

/** 소리를 끝까지 풀어 센 길이(초). 적힌 길이가 틀린 파일이 있어 풀어서 셈. 늦게 시작하면 그만큼을 더해, 화면과 견줄 수 있는 끝의 때가 됨. */
export async function soundSeconds(file) {
  let bytes = 0;
  await ff([...input(file), '-vn', '-map', '0:a:0', '-af', 'aresample=8000:async=1:first_pts=0', '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { onData: (d) => { bytes += d.length; }, seconds: 900, what: '소리 길이 재기' });
  return bytes / 16000;
}

const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;
/** 둘레보다 갑자기 많이 바뀐 장. 한 장만 튄 자리의 앞뒤는 뺌. */
function sudden({ gap, flash }, least, times) {
  const out = [];
  for (let i = 1; i < gap.length; i += 1) {
    const around = middle([...gap.slice(Math.max(1, i - 6), i), ...gap.slice(i + 1, i + 7)]);
    const lone = flash[i] >= LIMITS.flashArea || flash[i - 1] >= LIMITS.flashArea;
    if (gap[i] > least && gap[i] > times * Math.max(around, LIMITS.still) && !lone) out.push(i);
  }
  return out;
}
/** 이어지지 않고 바뀐 장(컷). */
export const findCuts = (s) => sudden(s, LIMITS.cut, LIMITS.cutTimes);
/** 화면은 이어지는데 일부만 갑자기 바뀐 장. */
export function findJumps(s) {
  const cuts = findCuts(s);
  return sudden(s, LIMITS.jump, LIMITS.jumpTimes).filter((n) => !cuts.includes(n));
}
export const findFlashes = ({ flash }) => flash.flatMap((v, i) => (v >= LIMITS.flashArea ? [i] : []));

/** 조건에 맞는 장이 이어진 자리: [{ from, to }]. to 는 마지막 장. */
function runs(length, test, least) {
  const out = [];
  for (let i = 0, from = -1; i <= length; i += 1) {
    if (i < length && test(i)) { if (from < 0) from = i; continue; }
    if (from >= 0 && i - from >= least) out.push({ from, to: i - 1 });
    from = -1;
  }
  return out;
}
export const findBlacks = ({ avg, top }) => runs(avg.length, (i) => avg[i] < LIMITS.black && top[i] < LIMITS.blackTop, 1);
export const findStills = ({ calm, fps }) => runs(calm.length, (i) => calm[i], Math.ceil(LIMITS.stillSeconds * fps));

export async function hashOf(file) {
  const h = createHash('sha256');
  for await (const d of fs.createReadStream(file)) h.update(d);
  return h.digest('hex');
}

/** 파일 하나를 재고 내용의 지문으로 적어 둠. 같은 파일은 다시 재지 않음. */
export async function measured(cache, file) {
  const sha = await hashOf(file);
  const kept = path.join(cache, `${sha.slice(0, 32)}-${MEASURE}.json`);
  try { return JSON.parse(fs.readFileSync(kept, 'utf8')); } catch { /* 처음 재는 파일 */ }
  const info = await probe(file);
  const seen = info.w ? await scan(file, info) : null;
  const heard = info.sound ? { ...(await loudness(file)), seconds: await soundSeconds(file) } : null;
  const out = { sha, ...info, seen: seen && short(seen), heard, faults: worst(seen?.faults, heard?.faults) };
  writeWhole(kept, JSON.stringify(out));
  return out;
}

/** 화면과 소리에서 난 오류를 하나로. 없으면 null. */
function worst(...list) {
  const found = list.filter((f) => f?.count);
  return found.length ? { count: found.reduce((n, f) => n + f.count, 0), first: found[0].first } : null;
}

const two = (list) => list.map((v) => Math.round(v * 100) / 100);
/** 찾은 것만 남김. 장마다 센 값은 gap 만 두어 문턱을 다시 볼 수 있게 함. */
function short(s) {
  return { frames: s.frames, fps: s.fps, late: s.late, cuts: findCuts(s), jumps: findJumps(s), flashes: findFlashes(s), blacks: findBlacks(s), stills: findStills(s), gap: two(s.gap), flash: two(s.flash) };
}

/** 모음 그림에 넣을 시각: 1초마다, 마지막 1초는 0.25초마다, 걸린 자리의 앞뒤 장. */
export function sheetFrames(frames, fps, marks = []) {
  const last = frames - 1;
  const step = Math.max(1, Math.ceil(frames / fps / 40)) * fps;
  const out = new Set([last]);
  for (let f = 0; f <= last; f += step) out.add(Math.round(f));
  for (let k = 1; k <= 4; k += 1) out.add(Math.max(0, Math.round(last - (k * fps) / 4)));
  for (const m of marks.slice(0, 8)) for (const f of [m - 1, m, m + 1]) if (f >= 0 && f <= last) out.add(f);
  return [...out].sort((a, b) => a - b);
}

/** 고른 장을 한 그림으로 모음. 칸마다 몇 초인지 돌려줌. */
export async function sheet(file, { frames, fps, w, h }, marks, out) {
  const list = sheetFrames(frames, fps, marks);
  const [cell, cols] = w > h ? [400, 4] : [240, 6];
  const pick = list.map((f) => `eq(n,${f})`).join('+');
  const filter = `fps=${rate(fps).text}:start_time=0,select='${pick}',scale=${cell}:-2,tile=${cols}x${Math.ceil(list.length / cols)}:padding=6:color=white`;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  await ff([...input(file), '-map', '0:v:0', '-vf', filter, '-frames:v', '1', '-update', '1', '-q:v', '3', out], { seconds: 1800, what: '모음 그림' });
  return { file: out, columns: cols, cells: list.map((f, i) => ({ n: i + 1, seconds: Number((f / fps).toFixed(2)) })) };
}
