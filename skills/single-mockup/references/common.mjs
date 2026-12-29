// common.mjs - 도구들이 함께 쓰는 모듈(JSON 쓰기, 결과와 실패의 JSON 한 줄, 쓰기 보호, 장부 읽기, 응답 표 확인, 인코딩, CSS 읽기, 런타임 불러오기). CLI 없음
// Node 내장 모듈만 씀(ESM)
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n');
}
// 도구의 결과. 표준 출력에 JSON 한 줄
export function printResult(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}
// 실패를 표준 오류(log)와 보고 파일(file, 있을 때만), 표준 출력의 JSON 한 줄로 알리고 종료 코드를 돌려줌
// message 는 보고 파일에 적는 오류 전문, error 는 JSON 한 줄에 적는 글
// 보고 파일을 쓰지 못해도 JSON 한 줄은 냄. 그때 종료 코드는 2
export function reportFailure({ tool, exit, t0, message, error, log, file }) {
  let code = exit;
  process.stderr.write(log + '\n');
  try {
    if (file) writeJson(file, { tool, ok: false, exit, error: message });
  } catch (e) {
    code = 2;
    process.stderr.write('보고 파일을 쓸 수 없음: ' + file + ' (' + e.message + ')\n');
  }
  printResult({ tool, ok: false, exit: code, ms: Date.now() - t0, error });
  return code;
}

// 비교 보고의 화면(detail[]) 하나를 부르는 이름
export function screenOf(d) { return (d.page || '(진입)') + (d.query ? '?' + d.query : '') + (d.hash || ''); }

// ---------- 쓰기 보호 ----------

// 링크를 푼 실제 경로. 아직 없는 파일은 있는 위 폴더까지만 풀고 나머지 이름을 붙임.
// 그 이름이 끊긴 링크면 가리키는 자리로 이어서 풂. 서로 가리키는 링크에서 멈추게 hops 번까지만
function realTarget(file, hops = 40) {
  const abs = path.resolve(file);
  try { return fs.realpathSync.native(abs); } catch (e) {
    const up = path.dirname(abs);
    if (up === abs) return abs;
    const dir = realTarget(up, hops);
    const here = path.join(dir, path.basename(abs));
    const to = hops > 0 ? linkText(here) : null;
    return to === null ? here : realTarget(path.resolve(dir, to), hops - 1);
  }
}
function linkText(file) {
  try { return fs.readlinkSync(file); } catch (e) { return null; }
}
// 폴더 안이면 / 로 나눈 상대 경로, 아니면 null. 두 쪽 모두 실제 경로로 견줌
export function relInside(dir, file) {
  const rel = path.relative(realTarget(dir), realTarget(file));
  return !rel || rel === '..' || rel.indexOf('..' + path.sep) === 0 || path.isAbsolute(rel) ? null : rel.split(path.sep).join('/');
}
function fileId(file) {
  try {
    const st = fs.statSync(file, { bigint: true });
    return st.ino ? st.dev + ':' + st.ino : null;
  } catch (e) { return null; }
}
// Windows 와 macOS 의 기본 파일 시스템은 대소문자가 다른 이름을 같은 파일로 봄
function foldName(p, platform) {
  return platform === 'win32' || platform === 'darwin' ? p.normalize('NFC').toLowerCase() : p;
}
// 있는 파일끼리는 파일 번호로 견줌(심볼릭 링크, 하드 링크, 대소문자만 다른 이름). 없는 파일은 실제 경로로
export function sameFile(a, b, platform = process.platform) {
  const x = fileId(a);
  const y = fileId(b);
  if (x && y) return x === y;
  return foldName(realTarget(a), platform) === foldName(realTarget(b), platform);
}
// 도구가 만든 결과의 표지
export function isSingleHtml(text) {
  return text.startsWith('<!DOCTYPE html>') && text.includes('<script data-role="mock-runtime">');
}
export function isToolReport(text) { return /^\{\s*"tool":\s*"(build|check)-single"/.test(text); }
// 폴더 안의 파일이 하드 링크나 심볼릭 링크로 바깥의 file 과 이어져 있는지.
// 심볼릭 링크 폴더는 내려가지 않고 가리키는 폴더 안에 file 이 있는지만 봄(순환, 큰 바깥 폴더)
function linkedFrom(dir, file) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return false; }
  return entries.some((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return linkedFrom(p, file);
    return sameFile(p, file) || (e.isSymbolicLink() && relInside(p, file) !== null);
  });
}
// 사이트 폴더 안에 이미 있거나 그 안의 파일과 링크로 이어진, 도구가 만들지 않은 파일
function isForeign(site, out) {
  try {
    if (!fs.statSync(out.file).isFile() || (out.isOwn && out.isOwn(fs.readFileSync(out.file, 'utf8')))) return false;
  } catch (e) { if (e.code === 'ENOENT') return false; }
  return relInside(site, out.file) !== null || linkedFrom(site, out.file);
}
// 쓸 파일이 입력이나 다른 쓸 파일과 같은 파일이거나 사이트 폴더 안의 남의 파일이면 그 사유, 아니면 null.
// outs: [{flag, file, isOwn}], inputs: [{flag, file}], site: 사이트 폴더(없으면 안 봄). file 이 없는 항목은 건너뜀
export function outputConflict(outs, inputs, site) {
  const seen = inputs.filter((x) => x.file);
  for (const out of outs.filter((x) => x.file)) {
    const hit = seen.find((x) => sameFile(x.file, out.file));
    if (hit) return '쓸 자리 ' + out.flag + ' 가 ' + hit.flag + ' 와 같은 파일이라 덮어쓰게 됨: ' + out.file;
    if (site && isForeign(site, out)) return '쓸 자리 ' + out.flag + ' 가 사이트 폴더에 이미 있거나 그 안의 파일과 링크로 이어진, 도구가 만들지 않은 파일임: ' + out.file;
    seen.push(out);
  }
  return null;
}

// ---------- 장부 ----------

function parseRow(line) {
  try { const r = JSON.parse(line); return isObject(r) ? r : null; } catch (e) { return null; }
}
// 장부의 줄 모두(rows)와 JSON 객체가 아니라 건너뛴 줄의 번호(broken). 읽을 수 없으면 예외
export function readLedger(file) {
  const rows = [];
  const broken = [];
  fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    const r = parseRow(line);
    if (r) rows.push(r);
    else broken.push(i + 1);
  });
  return { rows, broken };
}
export function isAmendment(r) { return /^기준 개정/.test(r.item) || r.before !== undefined || r.after !== undefined; }
const QUESTIONS = ['A1', 'A2', 'A3', 'A4'];
const UNASKED = /^(물을 수 없는 실행|묻지 말라는 요청): *\S/;
// 묻지 않아도 되는 두 경우의 까닭을 적은 줄인지
export function isUnasked(r) { return UNASKED.test(String(r.evidence || '').trim()); }
// 장부에 답이 없는 1묶음 질문. 같은 질문은 마지막 줄만 봄. 묻지 않고 권장값으로 정한 줄(provisional)은 그 까닭이 있을 때만 답으로 침
export function unansweredIn(file) {
  let rows = [];
  try { rows = readLedger(file).rows; } catch (e) { /* 장부가 없으면 답도 없음 */ }
  const got = {};
  rows.forEach((r) => {
    const m = /^A[1-4](?!\d)/.exec(r.item);
    const why = String(r.evidence || '').trim();
    if (m) got[m[0]] = (r.status === 'done' && why !== '') || (r.status === 'provisional' && isUnasked(r));
  });
  return QUESTIONS.filter((q) => !got[q]);
}

// 까닭 칸에 적어도 까닭이 아닌 말("없음", "-", "N/A"). 빈 칸과 같게 봄. 뜻이 있는 글("상태 파일이 없음")은 까닭임
const NOTHING = /^(?:(?:해당(?: ?사항)?[이은]? ?)?없(?:음|었음|습니다|다)|none|no|n\/?a|not applicable|null|nothing|false|[-–—]*)$/i;
export const isReason = (v) => !NOTHING.test(String(v ?? '').trim().replace(/[\s.!]+$/, ''));

// ---------- 응답 표 ----------

export function isObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function isRoute(r) {
  return isObject(r) && typeof r.method === 'string' && typeof r.path === 'string' && Array.isArray(r.seq) && r.seq.every(isObject);
}
function mockTableError(mock) {
  if (!isObject(mock)) return '객체가 아님';
  if (mock.version !== 1) return 'version 이 1 이 아님';
  if (!Array.isArray(mock.routes)) return 'routes 가 배열이 아님';
  if (mock.apiPrefixes !== undefined && !Array.isArray(mock.apiPrefixes)) return 'apiPrefixes 가 배열이 아님';
  const i = mock.routes.findIndex((r) => !isRoute(r));
  return i < 0 ? null : 'routes[' + i + '] 의 method, path, seq 가 없거나 틀림';
}
// 응답 표(har-to-mock 의 출력)를 읽음. 읽을 수 없거나 형식이 틀리면 사유를 담은 예외
export function readMockTable(file) {
  let mock;
  try { mock = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch (e) {
    throw new Error('응답 표를 읽을 수 없음: ' + file + ' (' + e.message + ')');
  }
  const why = mockTableError(mock);
  if (why) throw new Error('응답 표가 아님: ' + file + ' (' + why + '). har-to-mock 이 만든 JSON 이 필요함');
  return mock;
}

// mock-runtime.js 를 가짜 module 로 실행해 순수 함수(정렬, 근사 고르기, 분류, 이스케이프)를 같이 씀
export function loadRuntime() {
  const src = fs.readFileSync(path.join(HERE, 'mock-runtime.js'), 'utf8');
  const mod = { exports: {} };
  vm.runInThisContext('(function (module, window) {' + src + '\n})')(mod, undefined);
  return mod.exports;
}

// ---------- 인코딩 ----------

const KR_LABELS = new Set(('euc-kr cseuckr csksc56011987 iso-ir-149 korean ks_c_5601-1987 ks_c_5601-1989 ksc5601 ksc_5601 ' +
  'windows-949').split(' '));
const LATIN_LABELS = new Set(('windows-1252 ansi_x3.4-1968 ascii cp1252 cp819 csisolatin1 ibm819 iso-8859-1 iso-ir-100 iso8859-1 ' +
  'iso88591 iso_8859-1 iso_8859-1:1987 l1 latin1 us-ascii x-cp1252').split(' '));
// windows-1252 의 80~9F. Node 20 의 TextDecoder 는 이 자리를 C1 제어 글자로 풂
const WIN1252_80 = '\u20AC\x81\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\x8D\u017D\x8F' +
  '\x90\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\x9D\u017E\u0178';

// charset 이름을 표준 이름으로. 모르는 이름은 null(선언 없음으로 봄)
export function charsetOf(label) {
  const s = String(label || '').trim().toLowerCase();
  if (KR_LABELS.has(s)) return 'euc-kr';
  if (LATIN_LABELS.has(s)) return 'windows-1252';
  if (s.startsWith('utf-16')) return 'utf-8'; // 글자로 읽힌 선언이면 UTF-16 일 수 없음(HTML, CSS 명세)
  try { return s ? new TextDecoder(s).encoding : null; } catch (e) { return null; }
}
function bomOf(buf) {
  if (buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) return { charset: 'utf-8', size: 3 };
  if (buf[0] === 0xFF && buf[1] === 0xFE) return { charset: 'utf-16le', size: 2 };
  return buf[0] === 0xFE && buf[1] === 0xFF ? { charset: 'utf-16be', size: 2 } : null;
}
function metaCharset(tag) {
  const m = /http-equiv\s*=\s*["']?content-type/i.test(tag) ? /charset\s*=\s*["']?([^\s"';>]+)/i.exec(tag)
    : /\scharset\s*=\s*["']?\s*([^\s"'\/>]+)/i.exec(tag.replace(/=\s*(?:"[^"]*"|'[^']*')/g, (v, at) => (/charset\s*$/i.test(tag.slice(0, at)) ? v : '=x')));
  return m ? charsetOf(m[1]) : null;
}
// 파일이 스스로 적은 charset. 주석과 스크립트 안의 meta 는 세지 않음
const DECLARED = {
  html: (buf) => {
    const text = buf.toString('latin1').replace(/<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1/gi, '');
    return (text.match(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi) || []).map(metaCharset).find(Boolean) || null;
  },
  css: (buf) => charsetOf((/^@charset "([^"]*)";/.exec(buf.toString('latin1', 0, 1024)) || [])[1]),
  js: () => null
};

function countOf(buf, bytes) {
  let n = 0;
  for (let i = buf.indexOf(bytes); i >= 0; i = buf.indexOf(bytes, i + bytes.length)) n++;
  return n;
}
function decodeUtf8(buf) {
  const text = buf.toString('utf8');
  if (text.indexOf('\uFFFD') < 0) return { text, bad: 0 };
  const own = countOf(buf, Buffer.from('\uFFFD')) * 3; // 원본에 이미 있던 U+FFFD
  return { text, bad: buf.length - Buffer.byteLength(text.replace(/\uFFFD/g, '')) - own };
}
function decodeUtf16(buf, bigEndian) {
  const even = Buffer.from(buf.slice(0, buf.length - buf.length % 2));
  let bad = buf.length % 2;
  const text = (bigEndian ? even.swap16() : even).toString('utf16le').replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, (m) => {
    if (m.length === 2) return m;
    bad += 2;
    return '\uFFFD';
  });
  return { text, bad };
}
function decodeLatin(buf) {
  return { text: buf.toString('latin1').replace(/[\x80-\x9F]/g, (c) => WIN1252_80[c.charCodeAt(0) - 0x80]), bad: 0 };
}
function krDecoder() {
  try { return new TextDecoder('euc-kr'); } catch (e) {
    throw new Error('이 Node 에 EUC-KR 변환표가 없음. 전체 ICU 가 든 Node(nodejs.org 배포판)로 다시 실행하거나 파일을 UTF-8 로 바꿈. ' +
      'Rocky, RHEL 의 Node 는 nodejs-full-i18n 패키지를 설치해도 됨');
  }
}
const KR_TRAILS = Array.from({ length: 0xFE - 0x40 }, (v, i) => i + 0x41).filter((t) => t <= 0x5A || (t >= 0x61 && t <= 0x7A) || t >= 0x81);
let krTable = null;
// 두 바이트 -> 글자. KS X 1001 한글 2350자는 TextDecoder 로 얻고, 나머지 한글 음절 8822자는 유니코드 순서로 확장 자리에 채움
function buildKrTable(dec) {
  const table = new Map([[0xA2E6, '\u20AC'], [0xA2E7, '\xAE']]);
  const basic = new Set();
  for (let lead = 0xB0; lead <= 0xC8; lead++) for (let t = 0xA1; t <= 0xFE; t++) {
    const c = dec.decode(Uint8Array.of(lead, t));
    table.set(lead * 256 + t, c);
    basic.add(c);
  }
  const rest = Array.from({ length: 0xD7A4 - 0xAC00 }, (v, i) => String.fromCharCode(0xAC00 + i)).filter((c) => !basic.has(c));
  for (let lead = 0x81, n = 0; n < rest.length; lead++) {
    for (const t of KR_TRAILS) if ((lead < 0xA1 || t <= 0xA0) && n < rest.length) table.set(lead * 256 + t, rest[n++]);
  }
  return table;
}
// TextDecoder 는 못 푸는 자리를 예외 없이 C1 제어 글자나 사용자 정의 글자(U+E000~)로 내기도 함
function krPair(dec, lead, t) {
  const key = lead * 256 + t;
  if (!krTable.has(key)) {
    const c = lead >= 0xA1 && lead <= 0xFE && t >= 0xA1 && t <= 0xFE ? dec.decode(Uint8Array.of(lead, t)) : '';
    krTable.set(key, c.length === 1 && !/[\x80-\x9F\uE000-\uF8FF\uFFFD]/.test(c) ? c : null);
  }
  return krTable.get(key);
}
// EUC-KR 과 확장(CP949). 못 푸는 자리는 브라우저처럼 U+FFFD 로 두고, 뒤 바이트가 ASCII 면 그 글자는 살림
export function decodeCp949(buf) {
  const dec = krDecoder();
  if (!krTable) krTable = buildKrTable(dec);
  let text = '';
  let bad = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] < 0x80) { text += String.fromCharCode(buf[i]); continue; }
    const t = buf[i + 1];
    const c = krPair(dec, buf[i], t);
    const size = c || (t >= 0x80 && buf[i] > 0x80 && buf[i] < 0xFF) ? 2 : 1;
    text += c || '\uFFFD';
    if (!c) bad += size;
    i += size - 1;
  }
  return { text, bad };
}
const DECODERS = {
  'utf-8': decodeUtf8, 'euc-kr': decodeCp949, 'windows-1252': decodeLatin,
  'utf-16le': (buf) => decodeUtf16(buf, false), 'utf-16be': (buf) => decodeUtf16(buf, true)
};
function decodeAs(buf, charset, sure) {
  let r;
  if (DECODERS[charset]) r = DECODERS[charset](buf);
  else {
    const text = new TextDecoder(charset).decode(buf);
    r = { text, bad: text.split('\uFFFD').length - 1 };
  }
  return Object.assign(r, { charset, sure });
}
// ASCII 밖 글자가 있는 온전한 UTF-8 인지
export function isUtf8Text(buf) {
  const r = decodeUtf8(buf);
  return !r.bad && r.text.length !== buf.length;
}
// 바이트를 글로. kind 는 html, css, js. env 는 부르는 문서의 charset(없으면 null)
// 순서: BOM, 자기 선언, env, 엄격한 UTF-8, CP949. 모두 아니면 charset 은 null 이고 글은 UTF-8 로 푼 것
// 결과 {text, bad: 못 푼 바이트 수(text 에서는 U+FFFD), charset, sure: 이 파일이 부르는 파일에 charset 을 물려줄 수 있는지}
export function decodeText(buf, kind, env) {
  const bom = bomOf(buf);
  // UTF-16 문서의 charset 은 물려주지 않음. BOM 없는 CSS, JS 는 거의 UTF-8 임
  if (bom) return decodeAs(buf.slice(bom.size), bom.charset, bom.charset === 'utf-8');
  const named = DECLARED[kind](buf) || env;
  if (named) return decodeAs(buf, named, true);
  const utf8 = decodeAs(buf, 'utf-8', true);
  if (!utf8.bad) return Object.assign(utf8, { sure: utf8.text.length !== buf.length }); // ASCII 뿐이면 알 수 없음
  const kr = decodeAs(buf, 'euc-kr', true);
  return kr.bad ? Object.assign(utf8, { charset: null, sure: false }) : kr;
}

// ---------- CSS 읽기 ----------

let runtime = null;
// CSS 글의 토큰(주석, 문자열, url())을 바꿈. 훑는 규칙은 런타임과 하나
export function mapCssTokens(text, fn) {
  if (!runtime) runtime = loadRuntime();
  return runtime.mapCssTokens(text, fn);
}
function isComment(token) { return token.startsWith('/*'); }
// 주석은 빈칸, 문자열과 url() 은 따옴표로 덮은 같은 길이의 글. 구분 글자(; { } 등)를 이 글에서 찾아 그 자리를 원문에 씀
export function cssMask(text) {
  return mapCssTokens(text, (m) => (isComment(m) ? ' ' : '"').repeat(m.length));
}
// 짝 없는 괄호가 있는 조건은 브라우저가 늘 거짓으로 봄
function isBalanced(mask) {
  let depth = 0;
  for (const c of mask) {
    if (c === '(') depth++;
    else if (c === ')' && --depth < 0) return false;
  }
  return depth === 0;
}
function closeParen(mask, i) {
  for (let depth = 1; i < mask.length; i++) {
    if (mask[i] === '(') depth++;
    else if (mask[i] === ')' && --depth === 0) break;
  }
  return i;
}
// @import 주소 뒤의 조건을 바깥부터 감쌀 블록 머리로
function importHeads(cond) {
  const text = mapCssTokens(cond, (m) => (isComment(m) ? ' ' : null));
  const mask = cssMask(text);
  if (!isBalanced(mask)) return ['@media not all'];
  // 이름이 빈 layer() 는 층이 아니라 모르는 조건이라 브라우저가 적용하지 않음
  const layer = /^\s*layer(?:\((?!\s*\))([^()]*)\)|(?![\w(-]))/i.exec(mask);
  let i = layer ? layer[0].length : 0;
  const name = layer && layer[1] ? ' ' + text.slice(layer[0].indexOf('(') + 1, i - 1).trim() : '';
  const inner = layer ? ['@layer' + name] : [];
  const sup = /^\s*supports\(/i.exec(mask.slice(i));
  if (sup) {
    const end = closeParen(mask, i + sup[0].length);
    inner.unshift('@supports (' + text.slice(i + sup[0].length, end).trim() + ')');
    i = end + 1;
  }
  const media = text.slice(i).trim();
  return (media ? ['@media ' + media] : []).concat(inner);
}
// @import 뒤의 글(; 앞까지)에서 주소와 조건. 주소를 읽을 수 없으면 ref 는 null
function importParts(body) {
  let first = null;
  mapCssTokens(body, (m, ref, at) => { if (!first && !isComment(m)) first = { m, ref, at }; });
  if (!first || cssMask(body).slice(0, first.at).trim()) return { ref: null, heads: [] };
  let ref = first.ref;
  if (ref === undefined) mapCssTokens('url(' + first.m + ')', (m, r) => { ref = r; });
  return { ref: ref === undefined ? null : ref.trim(), heads: importHeads(body.slice(first.at + first.m.length)) };
}
// 블록이 붙으면 브라우저가 유효한 규칙으로 보는 at 규칙(Chromium 145 로 잼). 그 뒤의 @import 는 버려짐
const BLOCK_RULES = new Set(('media supports font-face keyframes -webkit-keyframes page layer property container counter-style ' +
  'font-feature-values font-palette-values position-try view-transition scope starting-style function').split(' '));
const CLOSERS = { '(': ')', '[': ']', '{': '}' };
// i 에서 시작하는 규칙의 끝. 괄호 밖의 ; 나 바깥 블록의 } 다음 자리
function ruleEnd(mask, i) {
  const re = /[;()[\]{}]/g;
  const open = [];
  re.lastIndex = i;
  for (let m = re.exec(mask); m; m = re.exec(mask)) {
    const c = m[0];
    if (CLOSERS[c]) open.push(CLOSERS[c]);
    else if (c === open[open.length - 1]) open.pop();
    if (!open.length && (c === ';' || c === '}')) return re.lastIndex;
  }
  return mask.length;
}
// 앞쪽 규칙 하나의 종류. import, layer(순서 선언), skip(@charset 과 브라우저가 세지 않는 규칙). null 이면 뒤의 @import 가 버려짐
function leadingKind(rule) {
  const at = /^@([\w-]+)/.exec(rule);
  if (!at) return null;
  const name = at[1].toLowerCase();
  if (rule.indexOf('{') >= 0) return BLOCK_RULES.has(name) ? null : 'skip';
  if (name === 'namespace') return null;
  return name === 'import' || name === 'layer' ? name : 'skip';
}
// CSS 글의 @import 목록 [{start, end, ref, heads, before, valid}]. 주석과 문자열 안은 세지 않음
// before 는 앞에 있는 @layer 순서 선언. valid 가 false 면 다른 규칙 뒤에 있거나 주소를 읽을 수 없어 브라우저가 버림
// 한계: 선택자나 머리가 틀려 브라우저가 버리는 규칙(.a..{}, @keyframes{})도 유효한 규칙으로 봄
export function cssImports(text) {
  const mask = cssMask(text);
  const list = [];
  const add = (start, end, before, valid) => {
    const p = importParts(text.slice(start + '@import'.length, end).replace(/;$/, ''));
    list.push(Object.assign(p, { start, end, before, valid: valid && p.ref !== null }));
  };
  const addDead = (from, to) => {
    for (const m of mask.slice(from, to).matchAll(/@import(?![\w-])[^;{}]*;?/gi)) add(from + m.index, from + m.index + m[0].length, '', false);
  };
  const gap = /(?:\s+|<!--|-->)*/y;
  let before = '';
  let pos = 0;
  while (pos < text.length) {
    gap.lastIndex = pos;
    gap.exec(mask);
    const start = gap.lastIndex;
    const end = ruleEnd(mask, start);
    const kind = leadingKind(mask.slice(start, end));
    // @import 뒤의 @layer 순서 선언도 @import 구간을 끝냄
    if (!kind || (kind === 'layer' && list.some((x) => x.valid))) break;
    if (kind === 'import') add(start, end, before, true);
    else if (kind === 'layer') before += text.slice(start, end);
    else if (mask.slice(start, end).indexOf('{') >= 0) addDead(start, end);
    pos = end;
  }
  addDead(pos, text.length);
  return list;
}
