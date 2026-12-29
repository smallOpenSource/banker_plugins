// media.mjs - 그림과 영상으로 하는 일(장 확인, 모음 그림, 굽기, 완성 영상 검사). 장 확인 말고는 ffmpeg 를 부름. CLI 없음
// ffmpeg 4.4 부터 되는 인자만 씀. 장 수를 그대로 두는 -fps_mode 는 5.1 부터라 쓰지 않음
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { EXIT, ToolError, ending, needProgram, run } from './common.mjs';

export const PAD = 8; // 실행기가 사방으로 더 그리는 화소. 잡음 제거가 가장자리에 남기는 띠를 잘라 냄
const COLOR = 'setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709';

// -xerror: 읽다가 틀린 자료를 만나면 이웃 장으로 메우지 않고 오류로 끝냄
const tryFfmpeg = (args, opts) => run(needProgram('ffmpeg'), ['-hide_banner', '-nostdin', '-v', 'error', '-xerror', '-y', ...args], opts);
const lastWords = (r) => r.err.trim().split('\n').slice(-3).join(' / ') || ending(r);
async function ffmpeg(args, opts) {
  const r = await tryFfmpeg(args, opts);
  if (r.code !== 0) throw new ToolError(EXIT.bad, 'ffmpeg 오류: ' + lastWords(r));
  return r;
}

// ---------- 장 확인 ----------

const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }; // 색 종류마다 화소 하나의 값 개수
const inflate = promisify(zlib.inflate);

// 압축된 그림 자료를 모음. 마지막 조각(IEND)까지 이어지지 않으면 null
function packed(png) {
  const data = [];
  for (let at = PNG.length; at + 12 <= png.length;) {
    const [size, type] = [png.readUInt32BE(at), png.toString('latin1', at + 4, at + 8)];
    if (type === 'IEND') return Buffer.concat(data);
    if (type === 'IDAT') data.push(png.subarray(at + 8, at + 8 + size));
    at += 12 + size;
  }
  return null;
}

// 끝까지 쓰인 w x h PNG 인지. 압축은 이벤트 순환을 막지 않고 풂
export async function wholePng(file, w, h) {
  let png;
  try { png = await fs.promises.readFile(file); } catch (e) { if (e.code === 'ENOENT') return false; throw e; }
  if (png.length < 33 || !png.subarray(0, 8).equals(PNG) || png.readUInt32BE(16) !== w || png.readUInt32BE(20) !== h) return false;
  const data = packed(png);
  const want = h * (1 + Math.ceil(w * png[24] * CHANNELS[png[25]] / 8));
  if (!data || !want) return false;
  // 큰 통 하나로 한 번에 풂. 잘게 풀면 PC 가 바쁠 때 차례를 기다리는 시간이 쌓임
  try { return (await inflate(data, { maxOutputLength: want, chunkSize: want + 64 })).length === want; } catch { return false; }
}

// ---------- 그림 ----------

// 더 그린 가장자리를 잘라 냄. 낮은 배율로 그린 시안에도 맞게 비율로
export function cropText([w, h], pad = PAD) {
  return pad ? `crop=iw*${w}/${w + 2 * pad}:ih*${h}/${h + 2 * pad}` : 'null';
}

// 몇 칸씩 놓을지. 6장이면 3x2
export function grid(n) {
  const cols = n <= 3 ? n : Math.round(Math.sqrt(n * 1.4));
  return [cols, Math.ceil(n / cols)];
}

// 처음부터 끝까지 고르게 고른 장 번호. 한 장이면 가운데
export function evenly(count, total) {
  const n = Math.min(count, total);
  return Array.from({ length: n }, (_, i) => (n === 1 ? total >> 1 : Math.round(i * (total - 1) / (n - 1))));
}

// 그림 파일 이름의 % 를 번호 자리로 읽지 않게 함. 그림을 쓸 때는 -update 1 이 같은 일을 함
const ONE = ['-f', 'image2', '-pattern_type', 'none'];

// 그림 여러 장을 한 장으로. 색 정보가 떨어져 완성 영상과 같은 밝기로 보임
export async function sheet(files, out, crop, cell = 640) {
  const [cols, rows] = grid(files.length);
  const joined = files.map((_, i) => `[${i}:v]`).join('') + `concat=n=${files.length}:v=1:a=0,`;
  const graph = `${joined}${crop},scale=${cell}:-2:flags=area,tile=${cols}x${rows}:padding=6:color=white`;
  await ffmpeg([...files.flatMap((f) => [...ONE, '-i', f]), '-filter_complex', graph, '-frames:v', '1', '-map_metadata', '-1', '-update', '1', out]);
}

// ---------- 굽기 ----------

// 장면마다 그림 폴더 하나. frames 폴더에서 상대 경로로 불러 폴더 이름의 % 를 피함
function bakeArgs(shots, { size, fps }, out) {
  const [w, h] = size;
  const input = shots.flatMap((s) => ['-framerate', String(fps), '-start_number', '0', '-i', `${s}/%05d.png`]);
  const joined = shots.map((_, i) => `[${i}:v]`).join('') + `concat=n=${shots.length}:v=1:a=0,`;
  const graph = `${joined}${cropText(size)},scale=${w}:${h}:out_range=tv:out_color_matrix=bt709,format=yuv420p,${COLOR}`;
  return [...input, '-filter_complex', graph, '-c:v', 'libx264', '-crf', '18', '-preset', 'slow', '-movflags', '+faststart', '-an', out];
}
export async function bake(framesDir, shots, video, out) {
  await ffmpeg(bakeArgs(shots, video, out), { cwd: framesDir });
}

// 완성 영상에서 장을 꺼냄. at 은 장 번호 목록
export async function grab(file, at, out, cell) {
  const [cols, rows] = grid(at.length);
  const pick = `select='${at.map((n) => `eq(n,${n})`).join('+')}'`;
  const size = cell ? `,scale=${cell}:-2:flags=area,tile=${cols}x${rows}:padding=6:color=white` : '';
  await ffmpeg(['-i', file, '-vf', pick + size, '-frames:v', '1', '-update', '1', out]);
}

// ---------- 완성 영상 검사 ----------

// ffmpeg 가 알려 주는 영상 줄에서 형식, 색, 크기를 읽음
export function readStream(text) {
  const line = text.split('\n').find((l) => /Stream #.*Video:/.test(l)) || '';
  const size = line.match(/, (\d{2,5})x(\d{2,5})/);
  const pix = line.match(/\b(yuv\w+)\(([^)]*)\)/);
  return {
    codec: (line.match(/Video: (\w+)/) || [])[1],
    pixel: pix ? pix[1] : (line.match(/\b(yuv\w+)/) || [])[1],
    color: pix ? pix[2] : '',
    size: size ? [Number(size[1]), Number(size[2])] : null,
    fps: Number((line.match(/([\d.]+) fps/) || [])[1]),
    sound: /Stream #.*Audio:/.test(text),
  };
}

const THUMB = [64, 36];

// 거른 장을 w x h 회색 화소로. 간격이 고르지 않은 영상도 장을 더하거나 빼지 않게, 읽을 때와 거른 뒤에 시각을 1/25초 간격으로 새로 매김
// 읽을 때의 -r 을 빼면 ffmpeg 8 은 첫 장의 길이를 원래 간격으로 보고 앞에 장을 더함
async function grayFrames(file, filter, [w, h]) {
  const r = await tryFfmpeg(['-r', '25', '-i', file, '-vf', filter + ',format=gray,settb=1/25,setpts=N', '-r', '25', '-f', 'rawvideo', '-'], { raw: true });
  const frames = Array.from({ length: Math.floor(r.out.length / (w * h)) }, (_, i) => r.out.subarray(i * w * h, (i + 1) * w * h));
  return { frames, error: r.code === 0 ? '' : lastWords(r) };
}

// 장마다 작은 회색 그림. 밝기와 장 사이 차이를 재는 재료
const small = (file, size) => grayFrames(file, `scale=${size.join(':')}:flags=area`, size);

const mean = (a) => a.reduce((s, x) => s + x, 0) / (a.length || 1);
export function median(a) {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[s.length >> 1] : 0;
}
function gap(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i += 1) s += Math.abs(a[i] - b[i]);
  return s / a.length;
}

// 검은 장: 가장 밝은 점도 어두움
function blackFrames(frames) {
  return frames.flatMap((f, i) => (Math.max(...f) < 12 ? [i] : []));
}
// 튀는 장: 앞 장과의 차이가 둘레의 다른 차이보다 훨씬 큼. 컷 자리는 뺌
function jumpFrames(frames, cuts = []) {
  const d = frames.map((f, i) => (i ? gap(f, frames[i - 1]) : 0));
  return d.flatMap((x, i) => {
    if (x < 4 || cuts.includes(i)) return [];
    const near = d.slice(Math.max(1, i - 6), i + 7).filter((_, k) => !cuts.includes(Math.max(1, i - 6) + k));
    return x > 5 * Math.max(0.4, median(near)) ? [i] : [];
  });
}
// 깜박임: 움직이지 않는 자리의 밝기가 장마다 오르내리는 크기(0~255)
export function flicker(frames, cuts = []) {
  const wave = [];
  for (let i = 1; i < frames.length - 1; i += 1) {
    if (cuts.includes(i) || cuts.includes(i + 1)) continue;
    wave.push(median(Array.from(frames[i], (x, k) => Math.abs(x - (frames[i - 1][k] + frames[i + 1][k]) / 2))));
  }
  return mean(wave);
}

// ---------- 한 장만 다른 곳 ----------

const [ODD, CELL] = [[160, 88], 4]; // 재는 그림의 크기와 칸 한 변. 칸은 화면 폭의 1/40
const [ACROSS, DOWN] = ODD.map((n) => n / CELL);
const NEAR = 5; // 둘레로 볼 칸 수. 화면 높이의 약 23%. 한 장에 12% 까지 움직이는 물건의 앞뒤 자리가 들어옴

// 칸마다 두 장의 차이(0~255)
function cellGaps(a, b) {
  const out = new Float32Array(ACROSS * DOWN);
  for (let i = 0; i < a.length; i += 1) {
    out[Math.floor(i / ODD[0] / CELL) * ACROSS + Math.floor((i % ODD[0]) / CELL)] += Math.abs(a[i] - b[i]) / CELL ** 2;
  }
  return out;
}
// 칸 k 의 둘레에서 가장 큰 값
function around(gaps, k) {
  const [x, y] = [k % ACROSS, Math.floor(k / ACROSS)];
  let top = 0;
  for (let v = Math.max(0, y - NEAR); v <= Math.min(DOWN - 1, y + NEAR); v += 1) {
    for (let u = Math.max(0, x - NEAR); u <= Math.min(ACROSS - 1, x + NEAR); u += 1) top = Math.max(top, gaps[v * ACROSS + u]);
  }
  return top;
}
// 한 장만 다른 곳: 앞뒤 장은 서로 같은데 그 장만 한 칸이 크게 다름. 장면마다 첫 장과 끝 장은 견줄 짝이 없어 못 봄
// 지나가거나 튀어 오르는 물건은 둘레의 칸이나 앞뒤 두 장 안에서도 움직이므로 뺌
export function oddFrames(frames, cuts = []) {
  const step = frames.map((f, i) => (i && !cuts.includes(i) ? cellGaps(frames[i - 1], f) : null));
  return frames.flatMap((_, i) => {
    const [before, after] = [step[i], step[i + 1]];
    if (!before || !after) return [];
    const calm = [cellGaps(frames[i - 1], frames[i + 1]), ...[i - 2, i - 1, i + 2, i + 3].map((n) => step[n]).filter(Boolean)];
    const odd = before.some((x, k) => {
      const least = Math.min(x, after[k]);
      return least > LIMIT.odd && calm.every((c) => least > 3 * around(c, k));
    });
    return odd ? [i] : [];
  });
}

// ---------- 가장자리 띠 ----------

// 이웃한 줄의 밝기 차 d 에서 k 번째가 앞뒤의 차를 벗어난 정도. 앞뒤가 가파르면 덜 셈
// 그림자는 차가 조금씩 커지고 작아지며, 띠의 경계는 한 자리만 큼
function sharpStep(d, k) {
  const near = [d[k + 1], d[k ? k - 1 : k + 1]];
  const off = Math.max(d[k] - Math.max(...near), Math.min(...near) - d[k]);
  return off - Math.max(...near.map(Math.abs)) / 2;
}
// 가장자리 띠: 바깥 1~5줄이 안쪽과 뚝 끊긴 정도(0~255). 네 변 가운데 가장 큰 값
export function edgeBand(px, w, h) {
  const sides = [
    [w, (i, k) => px[k * w + i]], [w, (i, k) => px[(h - 1 - k) * w + i]],
    [h, (i, k) => px[i * w + k]], [h, (i, k) => px[i * w + w - 1 - k]],
  ];
  return Math.max(0, ...sides.flatMap(([length, at]) => {
    const d = Array.from({ length: 6 }, (_, k) => median(Array.from({ length }, (_, i) => at(i, k) - at(i, k + 1))));
    return [0, 1, 2, 3, 4].map((k) => sharpStep(d, k));
  }));
}
async function bandOf(file, size, total) {
  const at = [0.1, 0.5, 0.9].map((k) => Math.floor(k * (total - 1)));
  const { frames, error } = await grayFrames(file, `select='${at.map((n) => `eq(n,${n})`).join('+')}'`, size);
  if (error) throw new ToolError(EXIT.bad, 'ffmpeg 오류: ' + error);
  return median(frames.map((f) => edgeBand(f, ...size)));
}

const LIMIT = { flicker: 1.2, band: 3, odd: 6 };

function formatFaults(s, want) {
  const out = [];
  if (s.codec !== 'h264') out.push('H.264 가 아님: ' + s.codec);
  if (s.pixel !== 'yuv420p') out.push('yuv420p 가 아님: ' + s.pixel);
  if (!/\btv\b/.test(s.color) || !/bt709/.test(s.color)) out.push('색 표시가 tv, bt709 가 아님: ' + (s.color || '없음'));
  if (s.sound) out.push('소리가 들어 있음');
  if (want && s.size.join() !== want.size.join()) out.push(`크기가 다름: ${s.size.join('x')}, 기대 ${want.size.join('x')}`);
  return out;
}
function frameFaults(frames, cuts, want, fine) {
  const black = blackFrames(frames);
  const jump = jumpFrames(frames, cuts).filter((i) => !black.includes(i) && !black.includes(i - 1));
  const out = [];
  if (want && frames.length !== want.frames) out.push(`장 수가 다름: ${frames.length}, 기대 ${want.frames}`);
  if (black.length) out.push('검은 장: ' + black.join(', '));
  if (jump.length) out.push('튀는 장: ' + jump.join(', '));
  const odd = oddFrames(fine, cuts).filter((i) => !black.includes(i) && !jump.includes(i));
  if (odd.length) out.push('한 장만 다른 곳: ' + odd.join(', '));
  return { out, odd };
}

// 자료 상자(mdat)가 적힌 길이보다 먼저 끝난 mp4 인지. 장의 경계에서 잘리면 ffmpeg 는 오류 없이 읽으므로 따로 봄
function cutShort(file) {
  const [fd, head, { size }] = [fs.openSync(file, 'r'), Buffer.alloc(16), fs.statSync(file)];
  try {
    for (let at = 0; at + 8 <= size;) {
      const got = fs.readSync(fd, head, 0, 16, at);
      const type = head.toString('latin1', 4, 8);
      if (!at && type !== 'ftyp') return false; // mp4 가 아님
      // 길이 1 은 뒤의 8바이트에 적었다는 뜻, 0 은 파일 끝까지라는 뜻
      const long = head.readUInt32BE(0) === 1 && got === 16;
      const length = long ? Number(head.readBigUInt64BE(8)) : head.readUInt32BE(0);
      if (type === 'mdat' && at + length > size) return true;
      if (length < 8) return false;
      at += length;
    }
    return false;
  } finally { fs.closeSync(fd); }
}

// want: bake 가 남긴 { frames, cuts, size }. 없으면 장 수와 컷은 판정하지 않음
// 끝까지 읽지 못한 영상은 broken: true 와 흠. 읽힌 장만으로는 다른 것을 재지 않음
export async function inspect(file, want) {
  const info = await run(needProgram('ffmpeg'), ['-hide_banner', '-nostdin', '-i', file]);
  const s = readStream(info.err);
  if (!s.size) throw new ToolError(EXIT.input, '영상으로 읽을 수 없음: ' + path.resolve(file));
  const { frames, error: said } = await small(file, THUMB);
  const error = said || (cutShort(file) ? '파일이 적힌 길이보다 짧음' : '');
  if (error || !frames.length) {
    const cut = `영상을 끝까지 읽지 못함(잘렸거나 깨짐). 읽힌 장 ${frames.length}. ${error}`;
    return { size: s.size, fps: s.fps, frames: frames.length, broken: true, faults: [...formatFaults(s, want), cut] };
  }
  const cuts = want ? want.cuts : [];
  const { out, odd } = frameFaults(frames, cuts, want, (await small(file, ODD)).frames);
  const faults = [...formatFaults(s, want), ...out];
  const wave = flicker(frames, cuts);
  const band = await bandOf(file, s.size, frames.length);
  if (wave > LIMIT.flicker) faults.push('깜박임: ' + wave.toFixed(2));
  if (band > LIMIT.band) faults.push('가장자리 띠: ' + band.toFixed(1));
  return { size: s.size, fps: s.fps, frames: frames.length, flicker: Number(wave.toFixed(2)), band: Number(band.toFixed(1)), odd, faults };
}
