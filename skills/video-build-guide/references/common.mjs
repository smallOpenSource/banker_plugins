/*
 * 모든 명령이 함께 쓰는 것: 종료 코드, 인자, 자료 파일 읽기.
 * 내장 모듈만 쓰고, OLDEST_NODE 의 판에 없는 이름은 쓰지 않음.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
// 종료 코드. 모든 명령이 같은 뜻으로 씀.
export const CODE = { ok: 0, fix: 1, input: 2, ffmpeg: 3, notYet: 4, failed: 5 };
/** 박스에서 돌려 본 가장 낮은 Node. 운영체제마다 다름. */
export const OLDEST_NODE = { linux: [16, 7], win32: [16, 7], darwin: [22, 23] };
/** 판 [큰 수, 작은 수] 가 least 보다 낮은가. */
export const below = ([a, b], least) => (a === least[0] ? b < least[1] : a < least[0]);
export const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const RESERVED = ['music', 'final'];

/** 링크를 따라간 실제 자리. 가상 드라이브처럼 실제 자리를 읽을 수 없으면 적힌 경로 그대로. */
export const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
export const inside = (root, file) => { const r = path.relative(root, file); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };

/** 까닭과 다음 할 일을 담은 오류. vbg.mjs 가 종료 코드와 마지막 줄로 바꿈. */
export class Stop extends Error {
  constructor(code, reason, next = '', more = {}) {
    super(reason);
    Object.assign(this, { code, next, more });
  }
}
export const wrong = (reason, next, more) => new Stop(CODE.input, reason, next, more);

/** 사용자에게 보낼 글을 두 표지 사이에 냄. */
export const printReply = (lines) => console.log(['[보낼 글]', ...lines, '[보낼 글 끝]'].join('\n'));
/** 답의 처음과 끝을 짚는 말. 그대로 보내라는 말만으로는 새로 쓴 요약을 보내므로 할 일의 맨 끝에 둠. 첫 줄과 끝 줄에는 경로를 두지 않음. */
export const replyEnds = (lines) => `마지막 답의 첫 줄은 '${lines[0]}', 끝 줄은 '${lines[lines.length - 1]}' 이고 그 사이까지 모두 ${lines.length}줄임. 새로 쓴 요약은 마지막 답이 아님`;

/** 이름이 물려받은 것이 아니라 바로 거기 있는가. */
export const has = (o, name) => Object.prototype.hasOwnProperty.call(o, name);

/** `--이름 값` 과 `--이름` 만 받음. known 은 { 이름: 'value' | 'flag' }. 모르는 인자는 종료 코드 2. */
export function parseArgs(list, known) {
  const out = {};
  for (let i = 0; i < list.length; i += 1) {
    const [name, joined] = list[i].startsWith('--') ? splitArg(list[i].slice(2)) : [null];
    if (!name || !known[name]) throw wrong(`모르는 인자: ${list[i]}`, `쓸 수 있는 인자: ${Object.keys(known).map((k) => `--${k}`).join(' ')}`);
    if (known[name] === 'flag') { out[name] = true; continue; }
    const value = joined ?? list[(i += 1)];
    if (value === undefined || (joined === undefined && value.startsWith('--'))) throw wrong(`--${name} 뒤에 값이 없음`);
    out[name] = value;
  }
  return out;
}

function splitArg(text) {
  const at = text.indexOf('=');
  return at < 0 ? [text] : [text.slice(0, at), text.slice(at + 1)];
}

export function readJson(file, what = path.basename(file)) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { throw wrong(`읽지 못함(${what}): ${file}`, e.code === 'ENOENT' ? 'init 으로 영상 폴더를 만들었는지, --dir 이 맞는지 확인함' : e.message); }
  try { return JSON.parse(text.replace(/^\uFEFF/, '')); } catch (e) { throw wrong(`바른 JSON 이 아님(${what}): ${e.message}`, `고칠 파일: ${file}`); }
}

export function videoDir(args) {
  if (!args.dir) throw wrong('--dir 이 없음', '영상 폴더를 --dir 로 줌');
  const dir = path.resolve(args.dir);
  if (!fs.existsSync(path.join(dir, 'kit.json'))) throw wrong(`영상 폴더가 아님(kit.json 없음): ${dir}`, 'init 으로 만듦');
  return dir;
}

export const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const LISTS = ['images', 'clips', 'voices'];
/** 목록이어야 하는데 아닌 필드. */
export const notLists = (kit) => LISTS.filter((k) => !Array.isArray(kit[k]));

/** 비어 있어도 되는 칸을 채운 kit.json. 값이 맞는지는 보지 않으므로 check 만 바로 씀. */
export function readKit(dir) {
  const kit = readJson(path.join(dir, 'kit.json'));
  if (!isObject(kit)) throw wrong('kit.json 의 맨 바깥은 { } 이어야 함');
  return { ...kit, use: kit.use ?? {}, images: kit.images ?? [], clips: kit.clips ?? [], voices: kit.voices ?? [], music: kit.music ?? null };
}

const SEE = 'check 로 어긋남을 보고 kit.json 을 고침';
/** 목록이 목록인 kit.json. 어긋난 이름까지 보여 줄 page 가 씀. */
export function loadKit(dir) {
  const kit = readKit(dir);
  const bad = notLists(kit);
  if (bad.length) throw wrong(`kit.json 의 ${bad.join(', ')} 는 목록이어야 함`, SEE);
  return kit;
}

/** 파일을 올리는 칸 모두: [{ id, kind, item }]. 차례는 만드는 차례. */
export function slotsOf(kit) {
  const of = (list, kind) => list.map((item) => ({ id: item.id, kind, item }));
  return [...of(kit.images, 'image'), ...of(kit.clips, 'video'), ...of(kit.voices, 'voice'),
    ...(kit.music ? [{ id: 'music', kind: 'music', item: kit.music }] : []), { id: 'final', kind: 'final', item: {} }];
}

function idFault(id, seen) {
  if (typeof id !== 'string' || !ID.test(id)) return `id 는 영문 소문자, 숫자, - 만 씀: ${id}`;
  if (!seen.has(id)) return null;
  return RESERVED.includes(id) ? `id 로 쓸 수 없는 이름: ${id}` : `id 가 겹침: ${id}`;
}
/** 칸 이름의 어긋남 [{ where, what }]. 칸 이름은 폴더 이름이 되므로 꼴, 겹침, 못 쓰는 이름을 봄. */
export function idFaults(kit) {
  const seen = new Set(RESERVED);
  return LISTS.flatMap((kind) => kit[kind].map((x, i) => {
    const what = idFault(x?.id, seen);
    seen.add(x?.id);
    return { where: `${kind}[${i}]`, what };
  })).filter((f) => f.what);
}

/** 붙일 그림의 목록인가. */
export const isPictures = (v) => Array.isArray(v) && v.every((p) => typeof p?.id === 'string');
/** 칸의 파일을 넣고 찾는 명령이 쓰는 kit.json. 칸 이름이나 붙일 그림의 목록이 하나라도 맞지 않으면 2. */
export function safeKit(dir) {
  const kit = loadKit(dir);
  const bad = idFaults(kit);
  if (bad.length) throw wrong(`칸 이름이 맞지 않음. ${bad.map((f) => `${f.where}: ${f.what}`).join(' / ')}`, SEE);
  const lists = slotsOf(kit).flatMap(({ id, item }) => ['needs', 'pictures'].filter((k) => item[k] != null && !isPictures(item[k])).map((k) => `${id} 의 ${k}`));
  if (lists.length) throw wrong(`붙일 그림의 목록이 아님: ${lists.join(', ')}`, SEE);
  return kit;
}

/** "9:16" 같은 글의 값. 아니면 null. */
export const ratioOf = (text) => { const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(String(text)); return m && Number(m[2]) ? m[1] / m[2] : null; };
const isSide = (v) => Number.isInteger(v) && v >= 64 && v <= 7680 && v % 2 === 0;
/** 완성본의 크기와 초당 장 수로 쓸 수 있는 값인가. */
export const FRAME = { size: (v) => Array.isArray(v) && isSide(v[0]) && isSide(v[1]), fps: (v) => v >= 10 && v <= 60 };
/** 영상을 재고 만드는 명령이 쓰는 kit.json. 쓰는 값(needs)이 하나라도 맞지 않으면 2. */
export function filmKit(dir, needs = ['size', 'fps']) {
  const kit = safeKit(dir);
  const bad = needs.filter((k) => !FRAME[k](kit[k]));
  if (bad.length) throw wrong(`kit.json 의 ${bad.join(', ')} 가 없거나 맞지 않음`, SEE);
  return kit;
}

const LAYOUT_EXTS = ['svg', 'png', 'jpg', 'webp'];
export const LAYOUT_LIMIT = 20e6; // 페이지 안에 넣는 그림이라 너무 크면 페이지가 열리지 않음
/** layout/ 에 있는 그림의 경로. 없으면 null. */
export function layoutFile(dir, id) {
  if (!ID.test(String(id))) return null;
  return LAYOUT_EXTS.map((ext) => path.join(dir, 'layout', `${id}.${ext}`)).find((f) => fs.existsSync(f)) ?? null;
}

const ALLOW = 'Codex 샌드박스면 승인을 청하고, 아니면 폴더 권한을 봄';
const FOLDER = ['파일이 있어야 할 자리에 폴더가 있음', '그 폴더를 다른 곳으로 옮기고 다시 돌림'];
const FILE = ['폴더가 있어야 할 자리에 파일이 있음', '그 파일을 다른 곳으로 옮기거나 다른 --dir 을 줌'];
const FAULTS = {
  ENOSPC: ['디스크가 가득 참', '빈 자리를 만들고 다시 돌림'], EBUSY: ['다른 프로그램이 쥐고 있음', '그 파일을 연 프로그램을 닫고 다시 돌림'],
  EACCES: ['권한이 없음', ALLOW], EPERM: ['권한이 없음', ALLOW], EROFS: ['쓸 수 없는 자리임', ALLOW],
  EISDIR: FOLDER, ENOTDIR: FILE, 'EEXIST mkdir': FILE,
  'EPERM rename win32': ['다른 프로그램이 쥐고 있거나 권한이 없음', `그 파일을 연 프로그램이 있으면 닫고 다시 돌림. ${ALLOW}`], // Windows 는 열린 파일에 이름을 바꿔 놓아도 권한 오류를 냄
};
const isFolder = (f) => { try { return fs.statSync(f).isDirectory(); } catch { return false; } };
/** 파일을 다루다 난 오류의 까닭과 할 일. 여기 없는 오류면 null. */
export function fileFault(e, platform = process.platform) {
  if (!e) return null;
  const at = e.dest ?? e.path ?? '';
  const known = FAULTS[`${e.code} ${e.syscall} ${platform}`] ?? FAULTS[e.code] ?? FAULTS[`${e.code} ${e.syscall}`];
  if (!known) return null;
  const [why, next] = e.code === 'EPERM' && e.syscall === 'rename' && isFolder(at) ? FOLDER : known; // Windows 는 폴더를 덮으려 하면 권한 오류를 냄
  return { reason: `파일을 읽거나 쓰지 못함(${e.code}). ${why}${at && `: ${at}`}`, next };
}

/** 자기가 만든 파일을 지움. 이미 없으면 그만이고, 못 지워도 본래 결과를 바꾸지 않게 표준 오류에만 적음. */
export function removeFile(file) {
  try { fs.unlinkSync(file); } catch (e) { if (e.code !== 'ENOENT') console.error(`지우지 못함(${e.code}): ${file}`); }
}

/** 자기가 만든 폴더를 지움. 잠긴 파일은 몇 번 다시 해 보고, 못 지워도 본래 결과를 바꾸지 않음. */
export async function removeFolder(dir) {
  try { await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { console.error(`지우지 못함(${e.code}): ${dir}`); }
}

/** 이 사용자의 파일인가. Windows 에는 번호로 된 주인이 없고, 임시 폴더가 사용자마다 따로임. */
export const isMine = (file) => !process.getuid || fs.lstatSync(file).uid === process.getuid();

/** 폴더를 위에서부터 한 단계씩 만듦. 이미 있으면 그만. Windows 의 Node 22.9.0 은 한글이 든 자리(예: 영상)에서 recursive 로 여러 단계를 만들면 말없이 죽음. */
export function makeDir(dir) {
  try { fs.mkdirSync(dir); } catch (e) {
    const up = path.dirname(dir);
    if (e.code === 'ENOENT' && !fs.existsSync(up) && up !== dir) { makeDir(up); makeDir(dir); return; }
    if (isFolder(dir)) return;
    if (e.code === 'ENOENT' && fs.existsSync(up) && !isFolder(up)) e.code = 'ENOTDIR'; // Windows 는 파일 아래에 만들려 해도 ENOENT 를 냄
    throw e;
  }
}

/** 다 쓴 뒤에 이름을 바꿈. 쓰는 도중의 반쪽 파일을 다른 명령이나 서버가 읽지 않음. */
export function writeWhole(file, data, mode = 0o666) {
  makeDir(path.dirname(file));
  const part = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}-${Math.random().toString(36).slice(2)}`);
  try { fs.writeFileSync(part, data, { flag: 'wx', mode }); fs.renameSync(part, file); } catch (e) { removeFile(part); throw e; }
}
