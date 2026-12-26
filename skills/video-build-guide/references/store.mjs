/*
 * 받은 그림, 영상, 소리를 보관함: upload/<칸>/<판>.<확장자>.
 * 이름이 아니라 내용으로 종류를 가르고, 덮어쓰지 않고 판을 늘림. 가장 나중 판이 지금 것임.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { isMine, removeFile, removeFolder } from './common.mjs';

const PLAYED = 'mp4|mov|webm|mp3|wav|m4a|aac|ogg|flac';
export const FILE_NAME = new RegExp(`^(\\d{1,4})\\.(png|jpg|webp|${PLAYED})$`);
export const LIMIT = { image: 50e6, video: 2e9, voice: 2e8, music: 5e8, final: 4e9 };
const HEAD = 1 << 20; // 큰 사진 정보가 앞에 붙은 JPEG 도 크기를 찾을 만큼

function jpegSize(buf) {
  for (let i = 2; i < buf.length - 9;) {
    if (buf[i] !== 0xff) return null;
    const mark = buf[i + 1];
    if (mark >= 0xc0 && mark <= 0xc3) return [buf.readUInt16BE(i + 7), buf.readUInt16BE(i + 5)];
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}

function webpSize(buf) {
  const kind = buf.toString('latin1', 12, 16);
  if (kind === 'VP8X') return [1 + buf.readUIntLE(24, 3), 1 + buf.readUIntLE(27, 3)];
  if (kind === 'VP8 ') return [buf.readUInt16LE(26) & 0x3fff, buf.readUInt16LE(28) & 0x3fff];
  if (kind !== 'VP8L') return null;
  const bits = buf.readUInt32LE(21);
  return [1 + (bits & 0x3fff), 1 + ((bits >> 14) & 0x3fff)];
}

/** PNG, JPG, WebP 이면 { ext, w, h }, 아니면 null. */
export function sniffImage(buf) {
  if (buf.length < 32) return null;
  const found = (ext, size) => (size && size[0] > 0 && size[1] > 0 ? { ext, w: size[0], h: size[1] } : null);
  if (buf.readUInt32BE(0) === 0x89504e47 && buf.toString('latin1', 12, 16) === 'IHDR') return found('png', [buf.readUInt32BE(16), buf.readUInt32BE(20)]);
  if (buf.readUInt16BE(0) === 0xffd8) return found('jpg', jpegSize(buf));
  return buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP' ? found('webp', webpSize(buf)) : null;
}

/** MP4, MOV, WebM 이면 { ext }, 아니면 null. 같은 상자를 쓰는 사진과 소리 파일은 뺌. */
export function sniffVideo(buf) {
  if (buf.length < 12) return null;
  if (buf.toString('latin1', 4, 8) === 'ftyp') {
    const brand = buf.toString('latin1', 8, 12);
    return /^(hei|hev|mif|msf|avi|M4A|M4B)/.test(brand) ? null : { ext: brand === 'qt  ' ? 'mov' : 'mp4' };
  }
  return buf.readUInt32BE(0) === 0x1a45dfa3 && buf.subarray(0, 64).includes('webm') ? { ext: 'webm' } : null;
}

const STARTS = { OggS: 'ogg', fLaC: 'flac' };
/** 소리 파일이면 { ext }. 소리만 담아 받은 영상도 받음. */
export function sniffSound(buf) {
  if (buf.length < 12) return null;
  const [start, box] = [buf.toString('latin1', 0, 4), buf.toString('latin1', 4, 12)];
  if (/^ftypM4[AB]/.test(box)) return { ext: 'm4a' };
  if (start === 'RIFF') return buf.toString('latin1', 8, 12) === 'WAVE' ? { ext: 'wav' } : null;
  if (STARTS[start]) return { ext: STARTS[start] };
  if (start.startsWith('ID3')) return { ext: 'mp3' };
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return { ext: buf[1] & 0x06 ? 'mp3' : 'aac' };
  return sniffVideo(buf);
}

const PLAY = [sniffVideo, 'MP4, MOV, WebM 영상만 받음'];
const HEAR = [sniffSound, 'WAV, MP3, M4A 같은 소리 파일이나 소리가 든 영상만 받음'];
const KINDS = { image: [sniffImage, 'PNG, JPG, WebP 그림만 받음'], video: PLAY, final: PLAY, voice: HEAR, music: HEAR };

function headOf(file, size) {
  const head = Buffer.alloc(size);
  const fd = fs.openSync(file);
  try { return head.subarray(0, fs.readSync(fd, head)); } finally { fs.closeSync(fd); }
}

/** 칸에 든 판 모두. 오래된 것부터 [{ n, ext, path, at }]. */
export function versions(root, slot) {
  const dir = path.join(root, slot);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).map((name) => FILE_NAME.exec(name)).filter(Boolean)
    .map(([name, n, ext]) => ({ n: Number(n), ext, path: path.join(dir, name), at: fs.statSync(path.join(dir, name)).mtimeMs }))
    .sort((a, b) => a.n - b.n);
}

/** 칸마다 가장 나중 판: { n, count, url, path, at, w, h }. 그림만 크기를 앎. 빈 칸은 빠짐. */
export function latest(root, slots) {
  const out = {};
  for (const { id, kind } of slots) {
    const all = versions(root, id);
    const last = all.at(-1);
    if (!last) continue;
    const size = kind === 'image' ? sniffImage(headOf(last.path, HEAD)) : null;
    out[id] = { n: last.n, count: all.length, url: `upload/${id}/${last.n}.${last.ext}`, path: last.path, at: last.at, ...(size && { w: size.w, h: size.h }) };
  }
  return out;
}

async function* upTo(parts, max) {
  let size = 0;
  for await (const part of parts) {
    size += part.length;
    if (size > max) throw new Error(`파일이 너무 큼. ${Math.round(max / 1e6)}MB 까지 받음`);
    yield part;
  }
}

/**
 * 다 쓴 파일을 같은 폴더의 아직 없는 이름에 놓음. 그 이름이 이미 있으면 놓지 않고 false.
 * 하드 링크가 없는 드라이브에서는 옮겨지므로, 놓은 뒤에는 from 이 없을 수 있음.
 */
export function placeNew(from, to) {
  try { fs.linkSync(from, to); return true; } catch (e) { if (e.code === 'EEXIST') return false; }
  // 하드 링크가 없는 드라이브. 빈 파일로 이름을 먼저 잡고 한 번에 바꿔 놓음. 복사하면 덜 쓴 것이 그 이름으로 보임
  try { fs.closeSync(fs.openSync(to, 'wx')); } catch (e) { if (e.code === 'EEXIST') return false; throw e; }
  try { fs.renameSync(from, to); return true; } catch (e) { removeFile(to); throw e; }
}

/** 다 쓴 파일을 빈 판 번호에 놓음. 다른 프로그램이 먼저 그 번호를 쓰면 다음 번호로 감. */
function place(part, dir, ext, from) {
  for (let n = from; ; n += 1) {
    const to = path.join(dir, `${n}.${ext}`);
    if (fs.readdirSync(dir).some((name) => FILE_NAME.exec(name)?.[1] === String(n))) continue;
    if (placeNew(part, to)) return n;
  }
}

/**
 * 흐름을 새 파일에 씀. 파일이 열린 뒤에 받기 시작하고 닫힌 뒤에 돌아옴.
 * 열기 전에 끊기면 파일이 뒤늦게 생겨, 부르는 쪽이 지운 뒤에 남음.
 */
async function pour(stream, file, max) {
  let early = null; // 여는 동안 난 오류. 받아 두지 않으면 프로세스가 죽음
  stream.on('error', (e) => { early ??= e; });
  const out = fs.createWriteStream(file, { flags: 'wx' });
  const closed = new Promise((done) => out.once('close', done));
  try {
    await new Promise((done, fail) => out.once('open', done).once('error', fail));
    if (stream.destroyed) throw early ?? new Error('받는 도중에 끊김');
    await pipeline(stream, (parts) => upTo(parts, max), out);
  } finally {
    out.destroy();
    await closed;
  }
}

/** 받는 대로 디스크에 쓰고, 다 받아 종류가 맞을 때만 새 판이 됨. check 는 그 직전에 부름. */
export async function save(root, slot, kind, stream, { max = LIMIT[kind], check = () => {} } = {}) {
  const [look, refuse] = KINDS[kind];
  const dir = path.join(root, slot);
  fs.mkdirSync(dir, { recursive: true });
  const part = path.join(dir, `${randomUUID()}.part`);
  try {
    await pour(stream, part, max);
    const info = look(headOf(part, HEAD));
    if (!info) throw new Error(refuse);
    check();
    const n = place(part, dir, info.ext, (versions(root, slot).at(-1)?.n ?? 0) + 1);
    return { n, url: `upload/${slot}/${n}.${info.ext}`, ...(info.w && { w: info.w, h: info.h }) };
  } finally {
    removeFile(part);
  }
}

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const HOUR = 3600e3;
// 강제로 끝난 작업이 남기는 이름. 이 꼴이 아니면 사용자의 것임
const LEFT = { film: new RegExp(`^\\.${UUID}\\.mp4$`), work: /^\.work-[A-Za-z0-9]{6}$/, look: /^vbg-inspect-[A-Za-z0-9]{6}$/, part: new RegExp(`^${UUID}\\.part$`) };
const listOf = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
/** 이 사용자의 것이고 age 넘게 그대로인가. 폴더는 안에 든 것(inner)도 봄. 보는 동안 사라졌으면 아님. */
function stale(at, inner, { age, own }) {
  const changed = (f) => fs.lstatSync(f).mtimeMs;
  try { return own(at) && Date.now() - Math.max(changed(at), ...inner.map((e) => changed(path.join(at, e.name)))) > age; } catch { return false; }
}

/** 이름이 꼴에 맞고 오래 그대로인 것을 지움. 링크는 두고 따라가지도 않음. */
async function sweep(dir, { files, folders, ...rule }) {
  for (const e of listOf(dir)) {
    const at = path.join(dir, e.name);
    if (e.isFile() && files?.test(e.name) && stale(at, [], rule)) removeFile(at);
    if (e.isDirectory() && folders?.test(e.name) && stale(at, listOf(at), rule)) await removeFolder(at);
  }
}

/** 강제로 끝난 작업이 남긴 것을 치움. 올리던 조각은 한 시간, 나머지는 하루 넘게 그대로인 것만. dir 이 없으면 임시 폴더만 봄. */
export async function tidy(dir, { tmp = os.tmpdir(), own = isMine } = {}) {
  await sweep(tmp, { folders: LEFT.look, age: 24 * HOUR, own });
  if (!dir) return;
  await sweep(path.join(dir, 'out'), { files: LEFT.film, folders: LEFT.work, age: 24 * HOUR, own });
  const upload = path.join(dir, 'upload');
  for (const e of listOf(upload)) if (e.isDirectory()) await sweep(path.join(upload, e.name), { files: LEFT.part, age: HOUR, own });
}
