/* 시험이 함께 쓰는 것: 임시 영상 폴더, 만들어 낸 조각, 화면과 소리를 풀어 보는 도구. */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HERE } from './common.mjs';
import { needText, ready } from './ffmpeg.mjs';

// VBG_REQUIRE_FFMPEG=1 이면 ffmpeg 가 없을 때 건너뛰지 않고 실패함
export const FF = (() => { try { return ready(); } catch (e) { if (process.env.VBG_REQUIRE_FFMPEG === '1') throw e; return null; } })();
export const skip = FF ? false : 'ffmpeg 가 없음';
/** 이 ffmpeg 로 글자를 얹을 수 있는가. */
export const TEXT = Boolean(FF) && (() => { try { return Boolean(needText()); } catch { return false; } })();
export const SIZE = [320, 568];
export const FPS = 24;

/** 시험이 만든 폴더를 지움. Windows 의 일부 Node 는 한글 경로의 동기 지우기에서 죽음. */
export const wiped = (dir) => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
export const temp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'vbg 시험-')); t.after(() => wiped(d)); return d; };
/** 명령이 쓸 임시 폴더를 바꾸는 환경. 운영체제마다 보는 이름이 다름. */
export const tempEnv = (dir) => ({ TMPDIR: dir, TEMP: dir, TMP: dir });
// 시험 파일마다 다른 임시 폴더를 씀. 함께 도는 시험끼리 영상 작업의 잠금을 다투지 않음
const OWN = tempEnv(fs.mkdtempSync(path.join(os.tmpdir(), 'vbg-own-')));
function wipe(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) wipe(path.join(dir, e.name)); else fs.unlinkSync(path.join(dir, e.name));
  fs.rmdirSync(dir);
}
process.on('exit', () => { try { wipe(OWN.TMPDIR); } catch (e) { console.error(`시험의 임시 폴더를 지우지 못함: ${e.message}`); } });
export const run = (args, env = {}) => {
  const r = spawnSync(process.execPath, [path.join(HERE, 'vbg.mjs'), ...args], { encoding: 'utf8', env: { ...process.env, ...OWN, ...env } });
  return { code: r.status, out: r.stdout, err: r.stderr, last: JSON.parse(r.stdout.trim().split('\n').at(-1)) };
};
export function ffmpeg(args, encoding = 'buffer') {
  const r = spawnSync(FF, ['-hide_banner', '-nostdin', '-v', 'error', '-y', ...args], { encoding, maxBuffer: 1e9 });
  if (r.status !== 0) throw new Error(`시험용 ffmpeg 실패: ${r.stderr}\n${args.join(' ')}`);
  return r.stdout;
}

const TAG709 = 'setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709';
const USUAL = { picture: 'testsrc2', size: SIZE, fps: FPS, seconds: 2, sound: 'anoisesrc=color=pink:amplitude=0.1:seed=1:r=48000', filter: '', tag: TAG709, delay: 0 };
/** 조각 하나를 만듦. picture 와 sound 는 lavfi 글. sound 가 null 이면 소리 없음. delay 는 화면이 늦는 초. */
export function make(file, how = {}) {
  const { picture, size, fps, seconds, sound, filter, tag, delay } = { ...USUAL, ...how };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const source = `${picture}${picture.includes('=') ? ':' : '='}s=${size.join('x')}:r=${fps}`;
  // ffmpeg 9.1 의 AAC 는 한 갈래 184k~208k 에서 고요 뒤에 소리가 나오면 끝나지 않음. 제품이 쓰는 두 갈래 256k 는 됨
  const [heard, coded] = [sound ? ['-f', 'lavfi', '-t', String(seconds), '-i', sound] : [], sound ? ['-c:a', 'aac', '-b:a', '160k'] : []];
  const chain = [filter, 'format=yuv420p', tag].filter(Boolean).join(',');
  const drawn = ['-f', 'lavfi', '-t', String(seconds - delay), '-i', source];
  const shown = ['-vf', chain, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '10'];
  if (!delay) { ffmpeg([...drawn, ...heard, ...shown, ...coded, file]); return file; }
  // 만들면서 늦추면 판에 따라 앞을 채우거나 시각을 0 으로 돌림. 화면만 만든 뒤 시각만 바꿔 담음
  const bare = file.replace(/(\.[^.]+)$/, '-화면$1');
  ffmpeg([...drawn, ...shown, bare]);
  ffmpeg(['-itsoffset', String(delay), '-i', bare, ...heard, '-map', '0:v', ...(sound ? ['-map', '1:a'] : []), '-c:v', 'copy', ...coded, file]);
  fs.unlinkSync(bare);
  const first = firstPicture(file);
  if (Math.abs(first - delay) > 1 / fps) throw new Error(`시험 자료의 화면이 ${delay}초 늦어야 하는데 ${first}초임: ${file}`);
  return file;
}
/** 첫 장의 시각(초). */
export function firstPicture(file) {
  const r = spawnSync(FF, ['-hide_banner', '-nostdin', '-i', file, '-map', '0:v:0', '-vf', 'showinfo', '-frames:v', '1', '-f', 'null', '-'], { encoding: 'utf8' });
  return Number(/pts_time:\s*(-?[\d.]+)/.exec(r.stderr)?.[1] ?? NaN);
}

/** 소리만 든 파일. */
export function tone(file, sound, seconds) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  ffmpeg(['-f', 'lavfi', '-t', String(seconds), '-i', sound, '-ar', '48000', '-ac', '2', file]);
  return file;
}

/** 화면을 장마다 풂. rgb 면 bt709 로 읽은 색. */
export function framesOf(file, { w = SIZE[0], h = SIZE[1], rgb = false } = {}) {
  const raw = ffmpeg(['-i', file, '-map', '0:v:0', '-vf', `scale=${w}:${h}:flags=area+accurate_rnd+full_chroma_int,format=${rgb ? 'gbrp,format=rgb24' : 'gray'}`, '-f', 'rawvideo', '-']);
  const size = w * h * (rgb ? 3 : 1);
  return Array.from({ length: raw.length / size }, (_, i) => raw.subarray(i * size, (i + 1) * size));
}
/** 소리를 한 갈래 48kHz 로 풂. filter 로 골라 들을 수 있음. */
export function pcmOf(file, filter = 'anull') {
  const raw = ffmpeg(['-i', file, '-vn', '-af', `aresample=48000:async=1:first_pts=0,${filter}`, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-']);
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
}
export const db = (list) => 10 * Math.log10(list.reduce((s, v) => s + v * v, 0) / list.length + 1e-12);
export const between = (pcm, a, b) => pcm.subarray(Math.round(a * 48000), Math.round(b * 48000));
export const firstLoud = (pcm, limit = 0.05) => pcm.findIndex((v) => Math.abs(v) > limit) / 48000;
export const avg = (list) => list.reduce((s, v) => s + v, 0) / list.length;
/** 두 장에서 자리(%) 안이나 밖의 평균 차이. */
export function gapIn(a, b, [x, y, bw, bh], outside = false, [w, h] = SIZE) {
  let [sum, n] = [0, 0];
  for (let j = 0; j < h; j += 1) for (let i = 0; i < w; i += 1) {
    const inBox = i >= (x * w) / 100 && i < ((x + bw) * w) / 100 && j >= (y * h) / 100 && j < ((y + bh) * h) / 100;
    if (inBox !== outside) { sum += Math.abs(a[j * w + i] - b[j * w + i]); n += 1; }
  }
  return sum / n;
}

/** 규격 없이 편집과 합치기만 보는 영상 폴더. clips 는 { id: 만드는 법 }, more 는 kit.json 에 더할 칸. */
export function project(t, clips, more = {}, edits = null) {
  const dir = path.join(temp(t), '새 영상');
  fs.mkdirSync(path.join(dir, 'upload'), { recursive: true });
  const kit = { title: '시험 영상', ratio: '40:71', size: SIZE, fps: FPS, length: 4, language: 'ko', use: {}, images: [], clips: Object.keys(clips).map((id) => ({ id, name: id, seconds: 2, prompt: '-', pictures: [] })), voices: [], music: null, ...more };
  fs.writeFileSync(path.join(dir, 'kit.json'), JSON.stringify(kit));
  for (const [id, how] of Object.entries(clips)) if (how) make(path.join(dir, 'upload', id, '1.mp4'), how);
  const write = (e) => fs.writeFileSync(path.join(dir, 'edits.json'), JSON.stringify(e));
  write(edits ?? { segments: Object.keys(clips).map((id) => ({ id, slot: id, use: 1 })) });
  return { dir, kit, write };
}

/** 프로세스가 도는가. 끝났지만 부모가 거두지 않은 것은 아님. */
export function running(pid) {
  if (process.platform === 'linux') { try { return !/^\d+ \(.*\) Z /s.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf8')); } catch { return false; } }
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
/** 조건이 맞을 때까지 기다림. 상한을 넘으면 실패. */
export async function until(ok, what, seconds = 100) {
  for (const end = Date.now() + seconds * 1000; ;) {
    const got = await ok();
    if (got) return got;
    if (Date.now() > end) throw new Error(`${seconds}초 안에 되지 않음: ${what}`);
    await new Promise((r) => setTimeout(r, 30));
  }
}

/** 명령이 시작할 때 먼저 도는 짧은 코드. 다른 기기나 낮은 Node 를 흉내 냄. */
export function preload(t, code) {
  const file = path.join(temp(t), 'first.cjs');
  fs.writeFileSync(file, code);
  return { NODE_OPTIONS: `--require "${file.replace(/\\/g, '/')}"` };
}
/** 기기의 칩을 바꿔 보이는 환경. 제품은 칩의 이름으로도 가르므로 이름도 바꿈. 안 바꾸면 Apple 칩의 Mac 에서는 arch 와 상관없이 arm64 로 보임. */
export const chip = (t, arch, cpu = 'Intel') => preload(t, `Object.defineProperty(process, 'arch', { value: ${JSON.stringify(arch)} }); const os = require('os'); const { cpus } = os; os.cpus = () => cpus().map((c) => ({ ...c, model: ${JSON.stringify(cpu)} })); require('module').syncBuiltinESMExports();`);

const WIN_FAKE = (line) => `$ErrorActionPreference = 'Stop'; Add-Type -OutputType ConsoleApplication -OutputAssembly $env:VBG_FAKE -TypeDefinition 'public class Fake { public static int Main(string[] a) { System.Console.WriteLine("${line}"); return 0; } }'`;
/** 무엇을 물어도 line 한 줄만 답하는 ffmpeg 를 dir 에 만듦. 도구가 셸 없이 부르므로 Windows 에서는 진짜 .exe 를 만듦. */
export function fakeFfmpeg(dir, line) {
  const file = path.join(dir, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  if (process.platform !== 'win32') { fs.writeFileSync(file, `#!/bin/sh\necho '${line}'\n`, { mode: 0o755 }); return file; }
  const shell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const r = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(WIN_FAKE(line), 'utf16le').toString('base64')], { encoding: 'utf8', env: { ...process.env, VBG_FAKE: file }, timeout: 120e3 });
  if (!fs.existsSync(file)) throw new Error(`가짜 ffmpeg.exe 를 만들지 못함: ${r.error?.message ?? r.stderr}`);
  return file;
}

const u16 = (...v) => { const b = Buffer.alloc(v.length * 2); v.forEach((x, i) => b.writeUInt16BE(x & 0xffff, i * 2)); return b; };
const u32 = (...v) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32BE(x >>> 0, i * 4)); return b; };

function cmap4(chars) {
  const codes = [...chars].map((c) => c.codePointAt(0));
  const n = codes.length + 1;
  const body = [u16(n * 2, 0, 0, 0), u16(...codes, 0xffff), u16(0), u16(...codes, 0xffff), u16(...codes.map((c) => chars.indexOf(String.fromCodePoint(c)) + 1 - c), 1), u16(...Array(n).fill(0))];
  const data = Buffer.concat(body);
  return Buffer.concat([u16(4, data.length + 6, 0), data]);
}
/** 형식 12: 이어진 글자 구간 하나. */
export const cmap12 = (from, to) => Buffer.concat([u16(12, 0), u32(28, 0, 1, from, to, 1)]);

/** 글자마다 높이가 다른 네모를 그리는 작은 글꼴. 글자가 그대로 그려지는지 높이로 앎. chars 는 코드 차례. */
export function tinyFont(chars, map = cmap4(chars)) {
  const high = (i) => 150 + i * 50;
  const box = (i) => Buffer.concat([u16(1, 200, 0, 800, high(i), 3, 0), Buffer.from([1, 1, 1, 1]), u16(200, 600, 0, -600), u16(0, 0, high(i), 0), Buffer.alloc(2)]);
  const glyphs = Array.from({ length: Math.max(chars.length, 1) }, (_, i) => box(i));
  const count = glyphs.length + 1;
  const tables = {
    cmap: Buffer.concat([u16(0, 1, 3, map.readUInt16BE(0) === 12 ? 10 : 1), u32(12), map]),
    glyf: Buffer.concat(glyphs),
    head: Buffer.concat([u32(0x10000, 0x10000, 0, 0x5f0f3cf5), u16(0, 1000), Buffer.alloc(16), u16(0, 0, 1000, 1000, 0, 8, 2, 1, 0)]),
    hhea: Buffer.concat([u32(0x10000), u16(1000, -200, 0, 1000, 0, 0, 1000, 1, 0, 0, 0, 0, 0, 0, 0, count)]),
    hmtx: u16(...Array(count).fill([1000, 0]).flat()),
    loca: u32(0, 0, ...glyphs.map((_, i) => (i + 1) * glyphs[0].length)),
    maxp: Buffer.concat([u32(0x10000), u16(count, 4, 1, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0)]),
  };
  const names = Object.keys(tables).sort();
  let at = 12 + names.length * 16;
  const dir = [];
  const data = [];
  for (const n of names) {
    const pad = (4 - (tables[n].length % 4)) % 4;
    dir.push(Buffer.from(n), u32(0, at, tables[n].length));
    data.push(tables[n], Buffer.alloc(pad));
    at += tables[n].length + pad;
  }
  return Buffer.concat([u32(0x10000), u16(names.length, 64, 2, 48), ...dir, ...data]);
}
