#!/usr/bin/env node
/**
 * leak-scan: strings that must not leave this PC, looked for in a folder that is about to be handed over.
 *
 *   node leak-scan.mjs <folder or file> --deny <list>
 *
 * Reports deny strings, forbidden colours, IPv4 addresses, absolute paths and token shapes, in file names, in text,
 * in the printable parts of binary files, inside base64 and in URL encoded text. A match is printed masked, so the
 * report is no leak.
 * Exit 0: nothing found. 1: something found, or the list holds no deny string. 2: wrong arguments, unreadable input
 * or an empty folder.
 *
 * The list: UTF-8, one entry per line. A line that is a hex colour (`#` and 3, 4, 6 or 8 hex digits) is a forbidden
 * colour. Any other line that starts with `#` is a comment. Letter case is ignored, and a space in an entry matches
 * any white space.
 *
 * Word boundary: an entry of 4 letters or digits or fewer also occurs inside ordinary words, so it counts only as a
 * word of its own. Digits, symbols, another script and a camelCase hump end a word, so `abc` is found in `abc_id`,
 * `abc2`, `myAbcList` and before a Korean particle, not in `xabcy`. A short Korean entry must start a word, since
 * particles and compounds follow it without a space. A longer entry is found anywhere.
 *
 * Not read: the inside of compressed data, text drawn in an image, names written as HTML entities or \u escapes, and
 * colours written in other ways than hex or rgb() with whole numbers. Base64 is read across line breaks (also written
 * \n or \r\n) and with other letters in front of it, but not when it is cut up in another way (joined strings, `\/`, the
 * `-` and `_` of its URL form), nor when those letters stand before binary data or are many beside a short text.
 * A zip, gzip, bzip2, xz, zstd, 7z or rar file is reported because it could not be checked, also inside base64. Other
 * compressed data (in images, fonts and PDF files) passes without a word, and so does a Latin line of fewer than 8
 * characters in a binary file.
 */
import { isUtf8 } from 'node:buffer';
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SHORT = 4;
const LONG_RUN = 200; // a base64 run this long is data: deny strings are looked for in what it decodes to
const WRAPPED = 40; // a base64 line this long may go on in the next line
const MAX_DEPTH = 4; // encoded text inside encoded text (a page that embeds a page that embeds an icon)

const TOKENS = [
  /(?<![A-Z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Z0-9])/g,
  /(?<![A-Za-z0-9])(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{22,255})/g,
  /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{20,255}/g,
  /(?<![A-Za-z0-9-])sk-[A-Za-z0-9_-]{20,255}/g,
  /(?<![A-Za-z0-9])[rs]k_(?:live|test)_[A-Za-z0-9]{16,255}/g,
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{36}/g,
  /(?<![A-Za-z0-9])hf_[A-Za-z0-9]{30,255}/g,
  /(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{35}/g,
  /(?<![A-Za-z0-9])xox[abprs]-[A-Za-z0-9-]{10,255}/g,
  /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{10,2048}\.eyJ[A-Za-z0-9_-]{10,4096}\.[A-Za-z0-9_-]{10,2048}/g,
  /-----BEGIN (?:[A-Z0-9]{1,32} ){0,8}PRIVATE KEY/g,
];

// Program folders are the same on every PC and tell nothing about this one.
const PATHS = [
  /(?<![A-Za-z0-9])[A-Za-z]:(?:\\{1,2}|\/)(?!Program Files|Windows\b)[\p{L}\p{N}_.~-][^\s"'`<>|*?]{0,200}/gu,
  // a network share as it is, or escaped in source; `\\a\\b` is an escaped \a\b and no share
  /(?<![\w./\\])(?:\\\\[A-Za-z0-9][\w.-]{1,62}\\(?!\\)|\\\\\\\\[A-Za-z0-9][\w.-]{1,62}\\\\)[A-Za-z0-9_$][\w.$-]{0,62}/g,
  /(?<![\w.])\/(?:Users|home|root)\/[\p{L}\p{N}_][^\s"'`<>|*?]{0,200}/gu,
  // a drive in Git Bash and WSL; `/d/name` alone may be a web address or a regex, so it needs one more slash
  /(?<=file:\/\/|^|[^\w./\\)\]}])\/(?:mnt\/[A-Za-z]\/[\p{L}\p{N}_]|[A-Za-z]\/[\p{L}\p{N}_][\p{L}\p{N}_.-]{0,62}\/)[^\s"'`<>|*?]{0,200}/gu,
];

const IPV4 = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?!\.?\d)/g;
// this PC itself, "any address", and the three ranges set aside for examples (RFC 5737)
const PUBLIC_IP = /^(?:127\.|0\.0\.0\.0$|255\.255\.255\.255$|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.)/;
const isLeakIp = (ip) => ip.split('.').every((n) => +n <= 255) && !PUBLIC_IP.test(ip);

const HEX_COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const COLORS = /(?<!&)#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![0-9a-z_-])|rgba?\(\s*\d{1,3}[\s,]+\d{1,3}[\s,]+\d{1,3}/gi;
/** A colour as six hex digits, the opacity left out. */
function rgbOf(color) {
  if (!color.startsWith('#')) return color.match(/\d+/g).map((n) => (+n).toString(16).padStart(2, '0')).join('');
  const hex = color.slice(1).toLowerCase();
  return hex.length < 6 ? [...hex.slice(0, 3)].map((c) => c + c).join('') : hex.slice(0, 6);
}

const mask = (s) => (s.length <= SHORT ? `${s[0]}***` : `${s.slice(0, 2)}***`) + ` (${s.length}자)`;

/** Whether the bytes start like a zip, gzip, bzip2, xz, zstd, 7z or rar file. */
const isArchive = (buf) => /^(?:504b(?:0304|0506|0708)|1f8b08|425a68|fd377a58|28b52ffd|377abcaf|52617221)/.test(buf.toString('hex', 0, 4));

/** UTF-16 without its mark, or null. Real text holds a Latin letter, a digit or a space, and no unassigned character. */
function wideText(buf) {
  if (buf.length % 2 || !buf.includes(0)) return null;
  for (const encoding of ['utf-16le', 'utf-16be']) {
    const text = new TextDecoder(encoding).decode(buf);
    if (/[ -~]/.test(text) && !/[\0-\x08\x0e-\x1f\x7f-\x9f\uFFFD\p{Cn}\p{Co}]/u.test(text)) return text;
  }
  return null;
}

/**
 * Text of a file or of decoded base64. A few stray bytes leave it text. binary: only its printable runs of 8 characters
 * or more, or with Korean in them, one per line.
 */
function toText(buf) {
  if (buf.length > 1 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff))) {
    return { text: new TextDecoder(buf[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(buf), binary: false };
  }
  if (isUtf8(buf) && !buf.includes(0)) return { text: buf.toString('utf8').replace(/^\uFEFF/, ''), binary: false };
  const wide = wideText(buf);
  if (wide !== null) return { text: wide, binary: false };
  const text = buf.toString('utf8'), broken = text.match(/[\x00-\x08\x0e-\x1f\x7f-\x9f\uFFFD]/g) ?? [];
  if (broken.length * 10 < text.length) return { text, binary: false };
  return { text: text.split(/[\x00-\x1f\x7f-\x9f\uFFFD]/).filter((s) => s.length >= 8 || HANGUL.test(s)).join('\n'), binary: true };
}

/** Reads the list. */
export function parseDeny(source) {
  const strings = [], colors = new Set();
  source.split(/\r?\n/).forEach((raw, i) => {
    const entry = raw.trim().normalize('NFC');
    if (HEX_COLOR.test(entry)) colors.add(rgbOf(entry));
    else if (entry && !entry.startsWith('#')) {
      const words = entry.split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      strings.push({ line: i + 1, re: new RegExp(words.join('\\s+'), 'gi'), short: entry.length <= SHORT && /^[\p{L}\p{N}]+$/u.test(entry) });
    }
  });
  return { strings, colors };
}

const HANGUL = /[가-힣]/, LETTER = /[a-z]/i, UPPER = /[A-Z]/, LOWER = /[a-z]/;
/** Whether a word goes on from character a to b (c follows b). */
function joined(a = '', b = '', c = '') {
  if (HANGUL.test(a) && HANGUL.test(b)) return true;
  return LETTER.test(a) && LETTER.test(b) && !(UPPER.test(b) && (LOWER.test(a) || LOWER.test(c)));
}
function wholeWord(text, start, end) {
  if (joined(text[start - 1], text[start], text[start + 1])) return false;
  return HANGUL.test(text[end - 1]) || !joined(text[end - 1], text[end], text[end + 1]);
}

const LINE_BREAK = /(?:\r?\n[ \t]*|(?:\\+r)?\\+n)(?=[A-Za-z0-9+/])/y; // a real one, or \n and \r\n as written in a string
/**
 * Runs of 8 or more base64 characters, and the blocks that such lines form together: [start, end, characters].
 * A loop, since a regex over an embedded page of many MB overflows its stack.
 */
function base64Runs(text) {
  const runs = [], blocks = [];
  let lines = [], first = 0;
  for (let i = 0, start = 0; i <= text.length; i++) {
    const c = i < text.length ? text.charCodeAt(i) : 0;
    if ((c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 47 && c <= 57) || c === 43) continue;
    if (i - start >= 8) runs.push([start, i, text.slice(start, i)]);
    if (!lines.length) first = start;
    lines.push(text.slice(start, i));
    LINE_BREAK.lastIndex = i;
    if (i - start >= WRAPPED && LINE_BREAK.test(text)) i = LINE_BREAK.lastIndex - 1;
    else {
      if (lines.length > 1) blocks.push([first, i, lines.join('')]);
      lines = [];
    }
    start = i + 1;
  }
  return { runs, blocks };
}

// Whole UTF-8 characters only, so that a long run is never cut inside one.
const URL_CODED = /(?:%[0-7][0-9a-f]|%[c-f][0-9a-f](?:%[89ab][0-9a-f]){1,3}){1,256}/gi;
/** The text with its URL encoding undone, and the way back from a place in it to the place in the source. */
function decodeUrl(source) {
  const runs = [];
  let shift = 0;
  const text = source.replace(URL_CODED, (run, index) => {
    const plain = Buffer.from(run.replaceAll('%', ''), 'hex').toString('utf8').normalize('NFC');
    runs.push({ start: index - shift, end: index - shift + plain.length, from: index, to: index + run.length });
    shift += run.length - plain.length;
    return plain;
  });
  // A place inside a decoded run stands for the whole run.
  const back = (i, isEnd) => {
    const r = runs.findLast(({ start }) => (isEnd ? start < i : start <= i));
    if (!r) return i;
    return i < r.end ? (isEnd ? r.to : r.from) : i - r.end + r.to;
  };
  return { text, back };
}

/** Findings in what a base64 run decodes to. Letters in front of the data shift it, so it is read from each of 4 places. */
function scanBase64([start, end, code], deny, depth) {
  const hits = [];
  for (let skip = 0; skip < 4; skip++) {
    const buf = Buffer.from(code.slice(skip), 'base64');
    if (isArchive(buf)) { hits.push({ kind: 'base64 안의 압축 내용(검사하지 못함)', index: start, length: end - start, shown: '' }); continue; }
    if (skip && toText(buf.subarray(-4096)).binary) continue; // the wrong place; the end tells it without reading all
    const inner = toText(buf);
    if (inner.binary && (skip || code.length < LONG_RUN)) continue; // an ordinary word read as base64
    for (const h of scanText(inner.text, deny, depth + 1)) hits.push({ ...h, kind: inside('base64', h.kind), index: start, length: end - start });
  }
  return hits;
}

const inside = (coding, kind) => `${coding} 안의 ${kind.replace(/^.* 안의 /, '')}`;

/** Findings in one text: [{ kind, line, index, length, shown }]. */
export function scanText(source, deny, depth = 0) {
  const text = source.normalize('NFC');
  const { runs, blocks } = base64Runs(text), data = runs.filter(([s, e]) => e - s >= LONG_RUN);
  const inData = (m) => data.some(([s, e]) => s <= m.index && m.index + m[0].length <= e); // chance letters
  const hits = [];
  const add = (kind, index, match) => hits.push({ kind, index, length: match.length, shown: mask(match) });
  for (const { re, line, short } of deny.strings) {
    for (const m of text.matchAll(re)) {
      if (short && !wholeWord(text, m.index, m.index + m[0].length)) continue;
      if (inData(m)) continue;
      add(`금지 문자열(목록 ${line}번째 줄)`, m.index, m[0]);
    }
  }
  if (deny.colors.size) for (const m of text.matchAll(COLORS)) if (deny.colors.has(rgbOf(m[0]))) add('금지 색', m.index, m[0]);
  for (const m of text.matchAll(IPV4)) if (isLeakIp(m[0])) add('IPv4', m.index, m[0]);
  for (const re of PATHS) for (const m of text.matchAll(re)) if (!inData(m)) add('절대 경로', m.index, m[0]);
  for (const re of TOKENS) for (const m of text.matchAll(re)) add('토큰 형태', m.index, m[0]);
  if (depth < MAX_DEPTH) {
    for (const run of runs) for (const h of scanBase64(run, deny, depth)) hits.push(h);
    for (const block of blocks) {
      const known = new Set(hits.filter((h) => h.index >= block[0] && h.index < block[1]).map((h) => h.kind));
      for (const h of scanBase64(block, deny, depth)) if (!known.has(h.kind)) hits.push(h);
    }
    const plain = decodeUrl(text);
    if (plain.text !== text) {
      const seen = new Set(hits.map((h) => `${h.index} ${h.kind}`));
      for (const h of scanText(plain.text, deny, depth + 1)) {
        const index = plain.back(h.index, false), length = plain.back(h.index + h.length, true) - index;
        if (!seen.has(`${index} ${h.kind}`)) hits.push({ ...h, kind: inside('URL 인코딩', h.kind), index, length });
      }
    }
  }
  hits.sort((a, b) => a.index - b.index);
  let line = 1, at = 0;
  for (const h of hits) {
    for (let n; (n = text.indexOf('\n', at)) !== -1 && n < h.index; at = n + 1) line++;
    h.line = line;
  }
  return hits;
}

/** The files under root, links not followed. */
function* walk(root, rel = '') {
  const stat = lstatSync(join(root, rel));
  if (!stat.isDirectory()) { yield { rel, link: stat.isSymbolicLink() }; return; }
  for (const name of readdirSync(join(root, rel)).sort()) yield* walk(root, rel ? `${rel}/${name}` : name);
}

/** Scans a folder or a file: { files, findings: [{ file, line, kind, shown }] }. The names in it are masked. */
export function scanPath(root, deny) {
  const findings = [];
  let files = 0;
  for (const { rel, link } of walk(root)) {
    files++;
    const name = rel || basename(root);
    const inName = scanText(name, deny);
    let file = name.normalize('NFC');
    for (const h of [...inName].reverse()) file = file.slice(0, h.index) + '***' + file.slice(h.index + h.length);
    for (const h of inName) findings.push({ file, line: 0, kind: `파일 이름의 ${h.kind}`, shown: h.shown });
    if (link) { findings.push({ file, line: 0, kind: '검사하지 못한 링크', shown: '' }); continue; }
    const buf = readFileSync(join(root, rel));
    if (isArchive(buf)) findings.push({ file, line: 0, kind: '검사하지 못한 압축 파일', shown: '' });
    const { text, binary } = toText(buf);
    for (const h of scanText(text, deny)) findings.push({ file, line: binary ? 0 : h.line, kind: h.kind, shown: h.shown });
  }
  return { files, findings };
}

const USAGE = '사용법: node leak-scan.mjs <폴더 또는 파일> --deny <금지 목록 파일>';

function main(argv) {
  let root = null, list = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--deny' && list === null && argv[i + 1]) list = argv[++i];
    else if (!argv[i].startsWith('-') && root === null) root = argv[i];
    else { console.error(`알 수 없는 인자이거나 값이 없습니다: ${argv[i]}\n${USAGE}`); return 2; }
  }
  if (!root || !list) { console.error(USAGE); return 2; }
  let deny, result;
  try {
    const { text, binary } = toText(readFileSync(list));
    if (binary) throw new Error('글자로 읽을 수 없는 파일입니다');
    deny = parseDeny(text);
  } catch (e) { console.error(`금지 목록을 읽지 못했습니다: ${e.message}`); return 2; }
  if (!deny.strings.length) { console.error('금지 목록에 문자열이 없습니다. 빈 목록으로는 검사하지 않습니다.'); return 1; }
  try { result = scanPath(root, deny); } catch (e) { console.error(`검사할 파일을 읽지 못했습니다: ${e.message}`); return 2; }
  if (!result.files) { console.error('검사할 파일이 없습니다.'); return 2; }
  for (const f of result.findings) console.log(`${f.file}${f.line ? `:${f.line}` : ''} ${f.kind}${f.shown ? ` ${f.shown}` : ''}`);
  console.log(`파일 ${result.files}개, 발견 ${result.findings.length}건 (금지 문자열 ${deny.strings.length}개, 금지 색 ${deny.colors.size}개로 검사)`);
  return result.findings.length ? 1 : 0;
}

const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url))) process.exitCode = main(process.argv.slice(2));
