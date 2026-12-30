// 여러 도구가 함께 쓰는 것: 인자 읽기, 끝내기, 글자 바꾸기
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERSION = '1.0.0';
export const MARK = `cli-guide ${VERSION}`;
export const HERE = path.dirname(fileURLToPath(import.meta.url));

export class Fail extends Error {
  constructor(code, reason, next = '', data = {}) {
    super(reason);
    Object.assign(this, { code, next, data });
  }
}

// Object.hasOwn 은 Node 16.9 부터라 쓰지 않음
export const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
// 틀이 쓰는 id. 문서마다 달라야 하는 이름이라 그대로는 못 씀
export const TAKEN_IDS = ['sample-deploy', 'my-guide'];

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function takeValue(rest, key) {
  if (!rest.length || rest[0].startsWith('--')) throw new Fail(2, `--${key} 에 값이 없음`);
  return rest.shift();
}

// names: 값이 있는 인자, flags: 값이 없는 인자. MANY 는 여러 번 주는 것
const MANY = ['set', 'repo'];
export function parseArgs(argv, names, flags = []) {
  const out = {}, rest = [...argv];
  while (rest.length) {
    const arg = rest.shift(), [, key, given] = /^--([a-z0-9-]+)(?:=(.*))?$/s.exec(arg) ?? [];
    if (flags.includes(arg.slice(2))) { out[key] = true; continue; }
    if (!names.includes(key)) throw new Fail(2, `모르는 인자: ${arg}`, 'help 로 쓰는 법을 봄');
    const v = given ?? takeValue(rest, key);
    if (!v.trim()) throw new Fail(2, `--${key} 에 값이 없음`);
    if (MANY.includes(key)) (out[key] ??= []).push(v);
    else out[key] = v;
  }
  return out;
}

export function readText(file) {
  let s;
  try { s = fs.readFileSync(file); } catch (e) {
    throw new Fail(2, `읽지 못함: ${file} (${e.code})`, e.code === 'ENOENT' ? '새 문서면 init 으로 틀을 만듦' : '');
  }
  const t = new TextDecoder('utf-8', { fatal: true });
  try { return t.decode(s).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'); } catch { throw new Fail(2, `UTF-8 이 아님: ${file}`, 'UTF-8 로 저장함'); }
}

export function needDir(args) {
  if (!args.dir) throw new Fail(2, '--dir 이 없음', '--dir "<문서 폴더>" 를 붙임');
  return path.resolve(args.dir);
}

// 같은 폴더에 임시로 쓰고 이름을 바꿈. 도중에 끊겨도 반쪽 파일이 남지 않음
export function writeWhole(file, text) {
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* 못 만든 파일. 원래 까닭을 알림 */ }
    throw new Fail(2, `쓰지 못함: ${file} (${e.code})`);
  }
}

// 링크를 풀어 견줌. 못 읽는 경로는 준 그대로 봄
export const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
