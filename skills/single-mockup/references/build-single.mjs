// build-single.mjs - 사이트 폴더(정적 빌드 결과)를 파일 하나짜리 HTML 목업으로 묶음
// Node 내장 모듈만 씀(ESM). 블록 형식의 정본은 같은 폴더 mock-runtime.js 머리 주석
//
// 쓰기:
//   node build-single.mjs <사이트 폴더> --entry <진입 HTML> --out <파일.html>
//     [--pages p1.html,p2.html | --pages-auto] [--mock <응답표.json>] [--design-css a.css,b.css]
//     [--exclude <글롭>]... [--external fail|drop|keep-links] [--clock recorded|off|<ISO>]
//     [--wrap N] [--max-mb N] [--storage <저장소.json>] [--report <보고.json>]
//   --exclude 글롭: 앞의 ./ 와 끝의 / 는 떼고 봄. / 가 없으면 어느 깊이의 이름에나 맞음. 폴더가 맞으면 그 아래를 모두 뺌
//   --external drop 은 바깥 주소를 지움. keep-links 는 a, area 의 http, https 링크만 원래 글로 남기고 그 밖의 바깥 주소에서 멈춤
//   --wrap 은 base64 로 넣는 내장 파일을 N 글자마다 줄바꿈. 0(기본)이면 한 줄
//   --clock 기본값 recorded 는 응답 표의 녹화 시각. 응답 표에 없으면 시계를 넣지 않고 경고 clock-missing
//   페이지, CSS, JS 는 BOM, 파일 안 선언, 부르는 문서의 charset, UTF-8, CP949 순서로 인코딩을 정해 UTF-8 로 넣음.
//   모듈 스크립트는 UTF-8. 태그가 부르지 않은 CSS, JS 는 UTF-8 로 풀리면 UTF-8, 아니면 진입 페이지의 charset(UTF-8 이면 다른 charset 을 쓰는 첫 페이지의 것).
//   못 푼 바이트는 경고 encoding-replaced(count 는 바이트 수). 그런 JS 는 원래 바이트 그대로 넣음
//   --storage 파일: {"local":{"키":"값"},"session":{"키":"값"}}. 값은 문자열. 부트가 앱보다 먼저, 키가 없을 때만 넣음
//   --out 의 폴더 이름이 out 이면 본 빌드. 그 위 폴더의 ledger.jsonl 에 1묶음 답(A1~A4)이 있어야 함. 그 밖의 자리는 시험 빌드라 보지 않음
// 종료: 0 성공(경고 포함), 1 멈춤(착수 답 없음, 상대 청크 import, 바깥 주소, 사이트 폴더 밖을 가리키는 링크, 인코딩을 알 수 없는 페이지),
//       2 인자 오류, 입력 못 읽음(사이트 폴더, 진입이나 --pages 페이지, --design-css, --mock, --storage), 응답 표 형식 틀림,
//       EUC-KR 파일이 있는데 이 Node 에 변환표가 없음,
//       --out 이나 --report 가 입력이나 사이트의 원본을 덮어씀, 쓰기 실패, 예상 못 한 예외
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { charsetOf, cssImports, cssMask, decodeText, isObject, isSingleHtml, isToolReport, isUtf8Text, mapCssTokens, outputConflict, printResult,
  readMockTable, relInside, reportFailure, writeJson } from './common.mjs';
import { removeFile } from './remove-tree.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PAGE_PARAM = '__mp';
// 점으로 시작하는 파일과 폴더(.env, .git, 편집기 백업 등)는 받는 팀 파일로 나가지 않게 기본으로 뺌
const DEFAULT_EXCLUDE = ['**/*.map', '**/.DS_Store', '**/.*', '**/.*/**'];
const TEXT_EXT = new Set(['json', 'txt', 'csv', 'svg', 'html', 'htm', 'xml', 'md']);
const PAGE_EXT = new Set(['html', 'htm']);
const JS_EXT = new Set(['js', 'mjs', 'cjs']);
const TYPE_OF = {
  js: 'js', mjs: 'js', cjs: 'js', png: 'img', jpg: 'img', jpeg: 'img', gif: 'img', svg: 'img', webp: 'img',
  ico: 'img', avif: 'img', bmp: 'img', woff: 'font', woff2: 'font', ttf: 'font', otf: 'font', eot: 'font', pdf: 'pdf'
};
const MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml',
  webp: 'image/webp', ico: 'image/x-icon', avif: 'image/avif', bmp: 'image/bmp', woff: 'font/woff',
  woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', eot: 'application/vnd.ms-fontobject',
  pdf: 'application/pdf', css: 'text/css', json: 'application/json', txt: 'text/plain'
};
const SKIP_REF = /^\s*(#|data:|blob:|javascript:|mailto:|tel:|about:)/i;
const EXTERNAL_REF = /^\s*([a-z][a-z0-9+.-]*:|\/\/)/i;
const RES_ATTRS = ['src', 'href', 'srcset', 'poster', 'data'];
const RAW_TAGS = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes']);
const FONT_FACE_RE = /@font-face\s*\{[^}]*\}/gi;
const BUNDLER_HINT = [
  '단일 파일에는 모듈 해석기가 없음. 청크를 하나로 합쳐 다시 빌드하세요(bundlers.md 참고)',
  '  Vite: build.rollupOptions.output.inlineDynamicImports: true, build.cssCodeSplit: false,',
  '        build.assetsInlineLimit 큰 값, base: "./"',
  '  webpack: new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 }), output.publicPath: "auto"(webpack 4 는 "./")'
].join('\n');
const USAGE = [
  '쓰기: node build-single.mjs <사이트 폴더> --entry <진입 HTML> --out <파일.html>',
  '  [--pages p1.html,p2.html | --pages-auto] [--mock <응답표.json>] [--design-css a.css,b.css]',
  '  [--exclude <글롭>]... [--external fail|drop|keep-links] [--clock recorded|off|<ISO>]',
  '  [--wrap N] [--max-mb N] [--storage <저장소.json>] [--report <보고.json>]',
  '--exclude 글롭: 폴더가 맞으면 그 아래를 모두 뺌(assets, ./assets/ 는 같음). 맞는 파일이 없으면 경고 exclude-no-match',
  '--external fail(기본): 바깥 주소가 있으면 종료 1. drop: 지우고 묶음. keep-links: a, area 의 http, https 링크만 남기고 그 밖의 바깥 주소는 종료 1',
  '--wrap N: base64 로 넣는 내장 파일을 N 글자마다 줄바꿈(편집기나 전송 도구가 긴 줄을 못 다룰 때). 기본 0 은 한 줄',
  '--clock 기본값 recorded: 응답 표의 녹화 시각. 응답 표에 없으면 시계를 넣지 않고 경고 clock-missing',
  '인코딩: 페이지, CSS, JS 는 UTF-8 로 바꿔 넣음. 못 푼 바이트는 경고 encoding-replaced(수는 바이트)',
  '--out 의 폴더 이름이 out 이면 본 빌드: 그 위 폴더의 ledger.jsonl 에 1묶음 답(A1~A4)이 없으면 종료 1. 시험 빌드는 tmp 에 둠',
  '종료: 0 성공(경고 포함), 1 멈춤(착수 답 없음, 상대 청크 import, 바깥 주소, 사이트 폴더 밖을 가리키는 링크, 인코딩을 알 수 없는 페이지), 2 인자 오류, 입력 못 읽음, 입력을 덮어씀, 쓰기 실패'
].join('\n');

class BuildError extends Error {
  constructor(message, exit) { super(message); this.exit = exit || 1; }
}

// ---------- 작은 도구 ----------

export function escapeText(s) {
  return String(s).replace(/\uE000/g, '\uE000\uE001').replace(/</g, '\uE000\uE002');
}
function htmlAttr(s) { return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;'); }
function encPath(p) { return encodeURIComponent(String(p)).replace(/%2F/g, '/'); }
function safeDecode(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }
function extOf(p) { return path.posix.extname(String(p)).slice(1).toLowerCase(); }
function baseOf(p) { return path.posix.basename(String(p)); }
function uniqPush(list, v) { if (list.indexOf(v) < 0) list.push(v); }
function addWarning(ctx, code, file, extra) {
  const hit = ctx.warnings.find((w) => w.code === code && w.file === file);
  if (hit) { hit.count++; if (extra && hit.items && hit.items.length < 20) hit.items.push(extra); return; }
  const w = { code, file, count: 1 };
  if (extra) w.items = [extra];
  ctx.warnings.push(w);
}
function decodeEntities(s) {
  const named = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: '\u00A0' };
  return String(s).replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, e) => {
    if (e[0] !== '#') return Object.prototype.hasOwnProperty.call(named, e.toLowerCase()) ? named[e.toLowerCase()] : m;
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    // 브라우저는 0, 서로게이트, 범위를 넘는 값을 대체 글자로 읽음
    return String.fromCodePoint((n > 0 && n < 0xD800) || (n > 0xDFFF && n < 0x110000) ? n : 0xFFFD);
  });
}

// from(사이트 상대 경로) 기준 ref 를 풂. 건너뛸 주소는 null, 바깥은 {external}, 그 밖 {path, query, hash}
// / 로 시작하는 루트 주소는 사이트 폴더(가상 루트) 기준, .. 은 루트 위로 나가지 않음
function resolveRef(from, ref) {
  const s = String(ref == null ? '' : ref).trim();
  if (!s || SKIP_REF.test(s)) return null;
  if (EXTERNAL_REF.test(s)) return { external: true, url: s };
  let u;
  try { u = new URL(s, 'http://v/' + encPath(from)); } catch (e) { return null; }
  if (u.origin !== 'http://v') return { external: true, url: s };
  // u.hash 는 끝의 빈 # 을 버림. 앱이 그 뒤에 글을 붙이면 조각이 아니라 query 가 되므로 남김
  return { path: safeDecode(u.pathname.slice(1)), query: u.search.slice(1), hash: u.hash || (u.href.endsWith('#') ? '#' : '') };
}

// 페이지 안의 주소. base 요소가 있으면 그 경로 기준. 폴더 주소(/, sub/)는 그 폴더의 index.html
function pageRef(ctx, page, ref) {
  const r = resolveRef(ctx.bases.has(page) ? ctx.bases.get(page) : page, ref);
  if (r && !r.external && /(^|\/)$/.test(r.path) && ctx.all.has(r.path + 'index.html')) r.path += 'index.html';
  return r;
}

export function pageLink(page, query, hash) {
  const q = String(query || '').split('&').filter((kv) => kv !== PAGE_PARAM && kv.indexOf(PAGE_PARAM + '=') !== 0).join('&');
  return '?' + (q ? q + '&' : '') + PAGE_PARAM + '=' + encPath(page) + (hash || '');
}

// ---------- 인자 ----------

const VALUE_OPTS = {
  '--entry': 'entry', '--out': 'out', '--pages': 'pages', '--mock': 'mock', '--design-css': 'designCss',
  '--exclude': 'exclude', '--external': 'external', '--clock': 'clock', '--wrap': 'wrap',
  '--max-mb': 'maxMb', '--report': 'report', '--storage': 'storage'
};
const FLAG_OPTS = { '--pages-auto': 'pagesAuto', '--help': 'help' };

export function readArgs(argv) {
  const o = { site: null, pages: [], exclude: [], designCss: null, external: 'fail', clock: 'recorded', wrap: 0, maxMb: 60 };
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i];
    let v = null;
    const eq = a.indexOf('=');
    if (a.slice(0, 2) === '--' && eq > 0) { v = a.slice(eq + 1); a = a.slice(0, eq); }
    if (FLAG_OPTS[a]) { o[FLAG_OPTS[a]] = true; continue; }
    if (!VALUE_OPTS[a]) {
      if (a.slice(0, 2) === '--' || o.site) throw new BuildError('알 수 없는 인자: ' + a, 2);
      o.site = a;
      continue;
    }
    if (v === null) { v = argv[++i]; if (v === undefined) throw new BuildError(a + ' 값 없음', 2); }
    setOpt(o, VALUE_OPTS[a], v);
  }
  return checkArgs(o);
}
function setOpt(o, key, v) {
  if (key === 'exclude') { o.exclude.push(v); return; }
  if (key === 'pages' || key === 'designCss') { o[key] = v.split(',').map((s) => s.trim()).filter(Boolean).map(sitePath); return; }
  if (key === 'wrap' || key === 'maxMb') {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw new BuildError('--' + (key === 'wrap' ? 'wrap' : 'max-mb') + ' 은 0 이상 숫자', 2);
    o[key] = n;
    return;
  }
  o[key] = v;
}
// 사이트 폴더 기준 경로로 적은 인자. 역슬래시와 앞의 ./ 나 / 를 정리함
function sitePath(p) { return p.replace(/\\/g, '/').replace(/^\.?\//, ''); }
function checkArgs(o) {
  if (o.help) return o;
  if (!o.site || !o.entry || !o.out) throw new BuildError('사이트 폴더, --entry, --out 이 필요함', 2);
  if (['fail', 'drop', 'keep-links'].indexOf(o.external) < 0) throw new BuildError('--external 은 fail, drop, keep-links 가운데 하나', 2);
  if (o.clock !== 'recorded' && o.clock !== 'off' && Number.isNaN(Date.parse(o.clock))) {
    throw new BuildError('--clock 은 recorded, off, ISO 시각 가운데 하나', 2);
  }
  o.entry = sitePath(o.entry);
  return o;
}
const STORAGE_AREAS = ['local', 'session'];
function storageArea(data, area) {
  const v = data[area] === undefined ? {} : data[area];
  if (!isObject(v)) throw new BuildError('--storage 의 ' + area + ' 는 객체여야 함', 2);
  const bad = Object.keys(v).filter((k) => typeof v[k] !== 'string');
  if (bad.length) throw new BuildError('--storage 의 ' + area + ' 값은 문자열이어야 함: ' + bad.slice(0, 5).join(', '), 2);
  return v;
}
// --storage 파일. {"local":{...},"session":{...}} 꼴이 아니거나 값이 문자열이 아니면 인자 오류
function readStorage(file) {
  if (!file) return null;
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch (e) {
    throw new BuildError('--storage 파일을 읽을 수 없음: ' + file + ' (' + e.message + ')', 2);
  }
  if (!isObject(data)) throw new BuildError('--storage 파일은 {"local":{...},"session":{...}} 꼴이어야 함', 2);
  const extra = Object.keys(data).filter((k) => STORAGE_AREAS.indexOf(k) < 0);
  if (extra.length) throw new BuildError('--storage 에 모르는 키: ' + extra.join(', '), 2);
  return { local: storageArea(data, 'local'), session: storageArea(data, 'session') };
}

// ---------- 파일 목록과 제외 ----------

export function globToRegExp(g) {
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*' && g[i + 1] === '*') {
      i++;
      if (g[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*';
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$');
}
// 글롭이 경로나 그 위 폴더 가운데 하나에 맞으면 뺌. / 가 없는 글롭은 이름만 봄
// 돌려주는 함수의 list 에 글롭마다 뺀 수(뺀 폴더는 하나로 셈)를 둠. probe 면 세지 않음
function makeExcluder(globs) {
  const list = globs.map((glob) => {
    const clean = sitePath(glob).replace(/\/+$/, '');
    return { glob, clean, re: globToRegExp(clean), base: clean.indexOf('/') < 0, count: 0 };
  });
  const hit = (x, p) => {
    for (let at = p; at !== '.'; at = path.posix.dirname(at)) if (x.re.test(at) || (x.base && x.re.test(baseOf(at)))) return true;
    return false;
  };
  const excluded = (p, probe) => {
    const hits = list.filter((x) => hit(x, p));
    // 통째로 뺀 폴더 p 의 아래만 가리키는 글롭도 뺀 것으로 셈
    if (!probe) list.forEach((x) => { if (hits.indexOf(x) >= 0 || x.clean.indexOf(p + '/') === 0) x.count++; });
    return hits.length > 0;
  };
  excluded.list = list;
  return excluded;
}
// 링크가 사이트 폴더 밖을 가리키면 멈춤. 안을 가리키는 링크는 따름
function checkLink(root, r) {
  const real = fs.realpathSync(path.join(root, r));
  const rel = path.relative(fs.realpathSync(root), real);
  if (rel === '..' || rel.indexOf('..' + path.sep) === 0 || path.isAbsolute(rel)) {
    throw new BuildError('사이트 폴더 밖을 가리키는 링크: ' + r + ' -> ' + real, 1);
  }
}
// 링크 대상 상태. 깨졌거나 순환이면 사유를 붙여 판정 불가(종료 2). 이름이 제외 대상이면 null(건너뜀)
function linkStat(root, r, excluded) {
  try {
    return fs.statSync(path.join(root, r));
  } catch (e) {
    if (excluded(r)) return null;
    throw new BuildError('읽을 수 없는 링크(' + e.code + '): ' + r, 2);
  }
}
// 폴더 안의 얕은 파일과 깊은 파일이 모두 제외되면 그 폴더는 내려가지 않음.
// 판정용 경로는 세지 않고(probe), 뺀 폴더는 그 이름으로 한 번 셈
function dirExcluded(excluded, r) {
  if (!excluded(r + '/\uFFFF', true) || !excluded(r + '/\uFFFF/\uFFFF', true)) return false;
  excluded(r);
  return true;
}
// 순환 판정은 조상 폴더의 실제 경로로만 함. 사이트 안 별칭 폴더는 두 이름 모두 담김
function listFiles(root, excluded) {
  const out = [];
  const walk = (rel, up) => {
    const real = fs.realpathSync(path.join(root, rel));
    if (up.indexOf(real) >= 0) return;
    const chain = up.concat(real);
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      visit(rel ? rel + '/' + e.name : e.name, e, chain);
    }
  };
  const visit = (r, e, chain) => {
    const link = e.isSymbolicLink();
    const st = link ? linkStat(root, r, excluded) : e;
    if (!st) return;
    const dir = st.isDirectory();
    if (dir ? dirExcluded(excluded, r) : !st.isFile() || excluded(r)) return;
    if (link) checkLink(root, r);
    if (dir) walk(r, chain);
    else out.push(r);
  };
  walk('', []);
  return out.sort();
}

// ---------- HTML 훑기 ----------

const ATTR_RE = /([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>][^\s>]*)))?/g;
function parseAttrs(s) {
  const out = [];
  let m;
  ATTR_RE.lastIndex = 0;
  while ((m = ATTR_RE.exec(s))) {
    const raw = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4];
    out.push({ name: m[1].toLowerCase(), value: raw === undefined ? '' : decodeEntities(raw), text: m[0], changed: false });
  }
  return out;
}
function attrOf(attrs, name) { const a = attrs.find((x) => x.name === name); return a ? a.value : null; }
function tagText(name, attrs, selfClose) {
  const one = (n, v) => n + '="' + htmlAttr(v) + '"';
  const parts = attrs.filter((a) => !a.removed).map((a) => (a.changed ? one(a.name, a.value) + (a.raw ? ' ' + one(a.raw.name, a.raw.value) : '') : a.text));
  return '<' + name + (parts.length ? ' ' + parts.join(' ') : '') + (selfClose ? ' /' : '') + '>';
}

function commentEnd(html, start) {
  const e = html.indexOf('-->', start + 4);
  return e < 0 ? html.length : e + 3;
}
function rawEnd(html, name, i) {
  const close = new RegExp('</' + name + '(?=[\\s/>])', 'ig');
  close.lastIndex = i;
  const c = close.exec(html);
  return c ? c.index : html.length;
}
// 여는 태그마다 onTag(name, attrs) 를 부르고, raw 글 요소(script, style 등)의 내용은 onRaw 로 넘김
// onTag 는 원래 태그의 글과 결과에서의 자리도 받음. null 을 돌려주면 태그를 그대로, 글을 돌려주면 그 글로 바꿈. onClose 는 닫는 태그의 이름을 받음
function mapTags(html, onTag, onRaw, onClose) {
  const re = /<!--|<(\/?)([a-zA-Z][^\s\/>]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let out = '';
  let i = 0;
  let m;
  while ((m = re.exec(html))) {
    out += html.slice(i, m.index);
    if (m[0] === '<!--' || m[1]) {
      i = re.lastIndex = m[1] ? re.lastIndex : commentEnd(html, m.index);
      out += html.slice(m.index, i);
      if (m[1]) onClose(m[2].toLowerCase());
      continue;
    }
    const name = m[2].toLowerCase();
    const attrs = parseAttrs(m[3]);
    // 따옴표 없는 값의 끝에 붙은 / 는 값의 일부(href=sub/)
    const r = onTag(name, attrs, m[3].replace(ATTR_RE, '').includes('/'), m[0], out.length);
    out += r === null ? m[0] : r;
    i = re.lastIndex;
    if (!RAW_TAGS.has(name)) continue;
    const end = rawEnd(html, name, i);
    out += onRaw(name, html.slice(i, end), attrs);
    i = re.lastIndex = end;
  }
  return out + html.slice(i);
}

// ---------- 인코딩 ----------

// 부르는 태그의 charset 속성이나 부르는 문서의 charset 을 남김. 먼저 부른 것을 씀
function noteCharset(ctx, from, p, label) {
  if (!ctx.charsets.has(p)) ctx.charsets.set(p, charsetOf(label) || ctx.charsets.get(from) || null);
}
// 아무 태그도 부르지 않은 파일은 앱이 실행 중에 부름. fetch, import(), Worker 는 UTF-8 로, script 요소는 문서의 charset 으로 읽으므로
// UTF-8 로 풀리면 UTF-8, 아니면 진입 페이지의 charset 으로 봄. 그것도 UTF-8 이면 다른 charset 을 쓰는 첫 페이지가 부른 것으로 봄
function envCharset(ctx, p, buf) {
  if (ctx.charsets.has(p)) return ctx.charsets.get(p);
  if (isUtf8Text(buf)) return 'utf-8';
  const entry = ctx.charsets.get(ctx.opts.entry);
  if (entry !== 'utf-8') return entry;
  return ctx.pageList.map((x) => ctx.charsets.get(x)).find((c) => c && c !== 'utf-8') || entry;
}
function decodeFile(ctx, p, kind) {
  const buf = fs.readFileSync(path.join(ctx.root, p));
  let d;
  try { d = decodeText(buf, kind, kind === 'html' ? null : envCharset(ctx, p, buf)); } catch (e) { throw new BuildError(p + ': ' + e.message, 2); }
  if (d.bad) ctx.warnings.push({ code: 'encoding-replaced', file: p, count: d.bad, charset: d.charset });
  return Object.assign(d, { buf });
}
function readPage(ctx, p) {
  const d = decodeFile(ctx, p, 'html');
  if (!d.charset) {
    throw new BuildError('페이지의 인코딩을 알 수 없음(charset 선언이 없고 UTF-8 도 CP949 도 아님): ' + p +
      '\n  사본의 head 에 <meta charset="인코딩"> 을 적고 다시 빌드하세요', 1);
  }
  ctx.charsets.set(p, d.sure ? d.charset : null);
  return d.text;
}

// ---------- 페이지 틀 ----------

function scriptKind(attrs) {
  const t = (attrOf(attrs, 'type') || '').trim().toLowerCase();
  if (!t || /^(text|application)\/(x-)?(java|ecma)script$/.test(t)) return 'classic';
  if (t === 'module') return 'module';
  return /json$/.test(t) ? 'json' : 'other';
}
function countScript(info, attrs) {
  const k = scriptKind(attrs);
  const hasSrc = attrOf(attrs, 'src') !== null;
  if (k === 'json' && !hasSrc) { info.inlineJson++; return; }
  if (k !== 'classic' && k !== 'module') return;
  info.scripts++;
  if (k === 'module') info.module++;
  if (attrOf(attrs, 'defer') !== null) info.defer++;
  if (attrOf(attrs, 'async') !== null) info.async++;
}
function isDesignCss(ctx, p) {
  return ctx.all.has(p) && extOf(p) === 'css' && (!ctx.opts.designCss || ctx.opts.designCss.indexOf(p) >= 0);
}
// 누를 때만 열리는 바깥 링크. // 로 시작하는 주소는 file:// 에서 다른 곳을 가리키므로 아님
function isOuterLink(tag, a) { return (tag === 'a' || tag === 'area') && a.name === 'href' && /^\s*https?:\/\//i.test(a.value); }
function externalAttr(ctx, file, tag, a) {
  if (ctx.opts.external === 'keep-links' && isOuterLink(tag, a)) { ctx.rewrites.externalLinksKept++; return false; }
  ctx.externals.push({ file, attr: a.name, url: a.value });
  if (ctx.opts.external !== 'drop') return false;
  a.removed = true;
  ctx.rewrites.externalDropped++;
  return true;
}
// 속성을 자리표로 바꿈. 원래 글이 자리표의 값과 다르면 런타임이 앱에 돌려줄 수 있게 함께 남김
function setPlaceholder(ctx, a, name, value) {
  if (a.value !== value) a.raw = { name: 'data-mock-raw-' + a.name, value: a.value };
  Object.assign(a, { name, value, changed: true });
  ctx.rewrites.assetAttrs++;
}
function mapSrcsetAttr(ctx, page, tag, a) {
  const out = [];
  for (const part of a.value.split(',').map((s) => s.trim()).filter(Boolean)) {
    const sp = part.split(/\s+/);
    const r = pageRef(ctx, page, sp[0]);
    if (r && r.external) return externalAttr(ctx, page, tag, a);
    if (!r || !ctx.files.has(r.path)) return false;
    ctx.used.add(r.path);
    out.push([r.path].concat(sp.slice(1)).join(' '));
  }
  if (!out.length) return false;
  setPlaceholder(ctx, a, 'data-mock-res-srcset', out.join(', '));
  return true;
}
// 주소 속성 하나. 페이지 링크는 query 상대 주소, 내장 파일은 자리표, 바깥은 기록(drop 이면 지움)
function mapResAttr(ctx, page, tag, a) {
  if (a.name === 'srcset') return mapSrcsetAttr(ctx, page, tag, a);
  const r = pageRef(ctx, page, a.value);
  if (!r) return false;
  if (r.external) return externalAttr(ctx, page, tag, a);
  if (ctx.pages.has(r.path) && (a.name === 'href' || tag === 'iframe')) return pageLinkAttr(ctx, a, r);
  return localTarget(ctx, page, tag, r.path) && placeholderAttr(ctx, tag, a, r);
}
function pageLinkAttr(ctx, a, r) {
  a.value = pageLink(r.path, r.query, r.hash);
  a.changed = true;
  ctx.rewrites.pageLinks++;
  return true;
}
function localTarget(ctx, page, tag, p) {
  if (PAGE_EXT.has(extOf(p)) && tag === 'a') { addWarning(ctx, 'unlisted-page-link', page, p); return false; }
  if (!ctx.files.has(p)) { addWarning(ctx, 'missing-file', page, p); return false; }
  return true;
}
function placeholderAttr(ctx, tag, a, r) {
  ctx.used.add(r.path);
  if (tag === 'script' && a.name === 'src') setPlaceholder(ctx, a, 'data-mock-src', r.path);
  else setPlaceholder(ctx, a, 'data-mock-res-' + a.name, r.path + r.hash);
  return true;
}
function hasWord(v, w) { return new RegExp('(^|\\s)' + w + '(\\s|$)', 'i').test(v || ''); }
// 늦게 켜는 CSS 의 onload 에서 자기 media, rel 을 바꾸는 글과, 함께 쓰는 조건과 onload 지우기
const ONLOAD_SELF = '(?<![\\w$.])(?:(?:this|event\\.(?:currentT|t)arget)\\.)?';
const ONLOAD_CALL_RE = /\b(?:set|remove)Attribute\(\s*(["'`])(media|rel|onload)\1\s*(?:,\s*((["'`]).*?\4)\s*)?\)/g;
const ONLOAD_SET_RE = new RegExp(ONLOAD_SELF + '(media|rel)\\s*=\\s*(["\'`])(.*?)\\2', 'g');
const ONLOAD_IDLE_RE = new RegExp('\\bif\\s*\\(\\s*' + ONLOAD_SELF + '(?:media|rel)\\s*!==?\\s*(["\'`]).*?\\1\\s*\\)|' +
  ONLOAD_SELF + 'onload\\s*=\\s*(?:null|""|\'\')', 'g');
// link 가 다 읽힌 뒤의 rel 과 media. 디자인 블록이 되면 onload 는 없어지므로 그 결과를 미리 적용함. rest 는 읽지 못한 글
function linkAfterLoad(attrs) {
  const link = { rel: attrOf(attrs, 'rel') || '', media: attrOf(attrs, 'media') || '' };
  link.rest = (attrOf(attrs, 'onload') || '')
    .replace(ONLOAD_CALL_RE, (m, q, name, value) => name + '=' + (value || "''"))
    .replace(ONLOAD_IDLE_RE, '')
    .replace(ONLOAD_SET_RE, (m, name, q, value) => { link[name] = value; return ''; });
  return link;
}
function isStyleLink(name, attrs) { return name === 'link' && hasWord(linkAfterLoad(attrs).rel, 'stylesheet'); }
// link 의 media 와 rel="alternate stylesheet" 를 설정 css 항목으로 넘김(런타임이 블록에 맞춤)
function linkMeta(link) {
  const meta = {};
  const media = link.media.trim();
  if (media && media.toLowerCase() !== 'all') meta.media = media;
  if (hasWord(link.rel, 'alternate')) meta.alternate = true;
  return meta;
}
// 한 파일을 여러 번 부르면 하나라도 맞을 때 적용되므로 media 를 합침. 켜진 것이 있으면 꺼진 alternate 는 세지 않음.
// a 가 이미 b 를 덮으면 a 를 그대로 돌려줌
function mergeMeta(a, b) {
  if (Boolean(a.alternate) !== Boolean(b.alternate)) return a.alternate ? b : a;
  if (!a.media || !b.media) return a.media ? b : a;
  const [have, more] = [a.media, b.media].map((s) => s.split(',').map((x) => x.trim()));
  const added = more.filter((x) => have.indexOf(x) < 0);
  return added.length ? Object.assign({}, a, { media: have.concat(added).join(', ') }) : a;
}
// 디자인 CSS 를 부르는 link 면 기록하고 true(태그는 지움). 스크립트가 켜진 브라우저는 noscript 안의 link 를 쓰지 않으므로 기록하지 않음.
// 그 글을 꺼내 쓰는 스크립트가 있어 태그는 남김. preload 도 남기고, onload 의 함수로 켜는 것은 경고함.
// 남긴 link 가 디자인 블록이 된 CSS 를 부르면 런타임이 블록의 글로 답함
// 한계: 디자인 블록은 파일 맨 앞이라, 원본에서 인라인 style 이 link 보다 앞이면 캐스케이드 순서가 바뀜. 경고만 함
function takeDesignLink(ctx, page, info, attrs) {
  const isStyle = isStyleLink('link', attrs);
  if (isStyle) info.styles++;
  const r = pageRef(ctx, page, attrOf(attrs, 'href'));
  if (!r || r.external || !isDesignCss(ctx, r.path) || info.inNoscript) return false;
  const link = linkAfterLoad(attrs);
  if (/\w/.test(link.rest)) addWarning(ctx, 'css-onload', page, r.path);
  if (!isStyle) return false;
  if (info.inlineStyleSeen) addWarning(ctx, 'inline-style-before-link', page, r.path);
  uniqPush(info.css, r.path);
  info.cssLinks.push([r.path, linkMeta(link)]);
  return true;
}
function countTag(info, name, attrs) {
  if (name === 'script') countScript(info, attrs);
  if (name !== 'style') return;
  info.styles++;
  if (!info.inNoscript) info.inlineStyleSeen = true;
}
// 브라우저는 모듈 스크립트를 늘 UTF-8 로 읽음. 미리 받기만 하는 link(preload, modulepreload)와 스크립트가 아닌 type 은 남기지 않음
function noteTagCharset(ctx, page, name, attrs) {
  const isStyle = isStyleLink(name, attrs);
  const kind = name === 'script' ? scriptKind(attrs) : null;
  if (!isStyle && kind !== 'classic' && kind !== 'module') return;
  const r = pageRef(ctx, page, attrOf(attrs, isStyle ? 'href' : 'src'));
  if (r && r.path) noteCharset(ctx, page, r.path, kind === 'module' ? 'utf-8' : attrOf(attrs, 'charset'));
}
// base 의 href 를 남기면 브라우저가 링크를 단일 파일 밖으로 풂. 경로는 설정에, 원래 글은 앱이 읽게 요소에 남김. 처음 것만 씀
function takeBase(ctx, page, attrs) {
  const a = attrs.find((x) => x.name === 'href');
  if (!a) return false;
  const r = resolveRef(page, a.value);
  if (r && r.external) return externalAttr(ctx, page, 'base', a);
  if (r && !ctx.bases.has(page)) ctx.bases.set(page, r.path);
  Object.assign(a, { name: 'data-mock-raw-href', changed: true });
  return true;
}
function pageTag(ctx, page, info, name, attrs, selfClose) {
  countTag(info, name, attrs);
  noteTagCharset(ctx, page, name, attrs);
  if (name === 'noscript') info.inNoscript = true;
  if (name === 'base') return !info.inNoscript && takeBase(ctx, page, attrs) ? tagText(name, attrs, selfClose) : null;
  if (name === 'link' && takeDesignLink(ctx, page, info, attrs)) return '';
  return mapResAttrs(ctx, page, name, attrs) ? tagText(name, attrs, selfClose) : null;
}
function mapResAttrs(ctx, page, tag, attrs) {
  return attrs.filter((a) => RES_ATTRS.indexOf(a.name) >= 0 && mapResAttr(ctx, page, tag, a)).length > 0;
}
// 앱이 이 페이지를 fetch 로 읽을 때 되돌릴 원래 태그. --external drop 으로 지운 속성은 빼고 적음
function sourceTag(name, attrs, selfClose, old) {
  return attrs.some((a) => a.removed) ? tagText(name, attrs.map((a) => Object.assign({}, a, { changed: false })), selfClose) : old;
}
function pageRaw(ctx, page, name, body, attrs) {
  if (name === 'style') ctx.inlineStyleBytes += Buffer.byteLength(body);
  if (name === 'script' && attrOf(attrs, 'src') === null) {
    const k = scriptKind(attrs);
    if (k === 'classic' || k === 'module') noteImports(ctx, page + ' (인라인 script)', body);
  }
  return body;
}
function transformPage(ctx, page, source) {
  const html = source.replace(/\r\n?/g, '\n'); // 브라우저가 틀 블록을 읽을 때도 이렇게 바꿈. edits 의 자리를 맞춤
  const edits = [];
  const info = { path: page, scripts: 0, defer: 0, async: 0, module: 0, inlineJson: 0, styles: 0, css: [] };
  Object.defineProperty(info, 'cssMeta', { value: {}, enumerable: false });
  Object.defineProperty(info, 'cssLinks', { value: [], enumerable: false });
  Object.defineProperty(info, 'inNoscript', { value: false, writable: true, enumerable: false });
  Object.defineProperty(info, 'inlineStyleSeen', { value: false, writable: true, enumerable: false });
  const out = mapTags(html,
    (name, attrs, selfClose, old, at) => {
      const text = pageTag(ctx, page, info, name, attrs, selfClose);
      if (text !== null) edits.push([at, text.length, sourceTag(name, attrs, selfClose, old)]);
      return text;
    },
    (name, body, attrs) => (info.inNoscript ? body : pageRaw(ctx, page, name, body, attrs)),
    (name) => { if (name === 'noscript') info.inNoscript = false; });
  if (!/^\uFEFF?\s*(<!--[\s\S]*?-->\s*)*<!doctype\s+html\s*>/i.test(html)) addWarning(ctx, 'doctype-mismatch', page);
  return { path: page, html: out, source: html, edits, info };
}

// ---------- 디자인 블록과 정적 자원 블록 ----------

function dataUri(ctx, p) {
  const mime = MIME[extOf(p)] || 'application/octet-stream';
  return 'data:' + mime + ';base64,' + fs.readFileSync(path.join(ctx.root, p)).toString('base64');
}
function cssVarName(ctx, key) {
  if (ctx.varNames.has(key)) return ctx.varNames.get(key);
  const slug = key.replace(/^data:/i, 'data-').slice(0, 80).replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  const base = '--mock-asset-' + (slug || 'x');
  let name = base;
  for (let n = 2; ctx.varTaken.has(name); n++) name = base + '-' + n;
  ctx.varNames.set(key, name);
  ctx.varTaken.add(name);
  return name;
}
function cssRef(ctx, cssPath, ref) {
  const s = ref.trim();
  if (s[0] === '#') return { kind: 'frag' };
  if (/^data:/i.test(s)) return { kind: 'data' };
  const r = resolveRef(cssPath, s);
  if (!r) return { kind: 'keep' };
  if (r.external) return { kind: 'external' };
  return ctx.all.has(r.path) ? { kind: 'file', path: r.path, hash: r.hash } : { kind: 'missing', path: r.path };
}
function externalCss(ctx, cssPath, ref, m) {
  ctx.externals.push({ file: cssPath, attr: 'url()', url: ref.trim() });
  if (ctx.opts.external !== 'drop') return m;
  ctx.rewrites.externalDropped++;
  return 'none';
}
function cssQuote(v) { return 'url("' + v.replace(/["\\\n]/g, encodeURIComponent) + '")'; }
// url() 과 image-set 의 따옴표 주소마다 fn(글, 주소). 주석과 그 밖의 문자열 안은 그대로
function mapUrlTokens(text, fn) { return mapCssTokens(text, (m, ref) => (ref === undefined ? null : fn(m, ref))); }
// @font-face 안 url() 은 data URI 로(정적 자원 블록에 들어감)
function fontFaceToData(ctx, cssPath, block) {
  return mapUrlTokens(block, (m, ref) => {
    const t = cssRef(ctx, cssPath, ref);
    if (t.kind === 'external') return externalCss(ctx, cssPath, ref, m);
    if (t.kind === 'missing') { addWarning(ctx, 'css-missing-url', cssPath, t.path); return m; }
    if (t.kind !== 'file') return m;
    ctx.cssUsed.add(t.path);
    return cssQuote(dataUri(ctx, t.path) + t.hash);
  });
}
// 디자인 블록 안 url() 은 var(--mock-asset-이름) 으로. url(#...) 은 그대로
function designUrl(ctx, cssPath, m, ref, info, vars) {
  const t = cssRef(ctx, cssPath, ref);
  if (t.kind === 'frag') { info.fragmentUrls++; return m; }
  if (t.kind === 'keep') return m;
  if (t.kind === 'external') return externalCss(ctx, cssPath, ref, m);
  if (t.kind === 'missing') { addWarning(ctx, 'css-missing-url', cssPath, t.path); return m; }
  const key = t.kind === 'data' ? ref.trim() : t.path + t.hash;
  const name = cssVarName(ctx, key);
  if (!vars.some((v) => v[0] === name)) vars.push([name, t.kind === 'data' ? key : dataUri(ctx, t.path) + t.hash]);
  if (t.path) ctx.cssUsed.add(t.path);
  info.urlVars++;
  return 'var(' + name + ')';
}
// 위치를 늘려 가며 부르면 그 위치를 감싼 블록 머리(@media, @supports 등) 목록을 돌려줌
function preludeScanner(text, mask) {
  const stack = [];
  let pos = 0;
  let start = 0;
  const head = (end) => mapCssTokens(text.slice(start, end), (m) => (m.startsWith('/*') ? '' : null)).trim();
  return (idx) => {
    for (; pos < idx; pos++) {
      const c = mask[pos];
      if (c === '{') { stack.push(head(pos)); start = pos + 1; }
      else if (c === '}' || c === ';') { if (c === '}') stack.pop(); start = pos + 1; }
    }
    return stack.slice();
  };
}
// @font-face 를 꺼낼 때 감싼 @media, @supports 같은 규칙을 그대로 둘러 줌.
// @layer 는 뺌. 자원 블록이 디자인 블록보다 먼저 층 이름을 내면 층 순서가 바뀜
function wrapRule(preludes, rule) {
  return preludes.reduceRight((inner, p) => (p && !/^@layer/i.test(p) ? p + '{' + inner + '}' : inner), rule);
}
// @import 하나. 블록이 될 파일은 imports 에 넣고 글에서 지움
function importRule(ctx, cssPath, m, im, charset, imports) {
  if (!im.valid) { addWarning(ctx, 'css-import-ignored', cssPath, m.slice(0, 120)); return ''; }
  const r = resolveRef(cssPath, im.ref);
  if (!r) return m;
  if (r.external) { externalCss(ctx, cssPath, im.ref, m); return ''; }
  if (!ctx.all.has(r.path) || extOf(r.path) !== 'css') { addWarning(ctx, 'css-missing-url', cssPath, r.path); return m; }
  noteCharset(ctx, cssPath, r.path, charset);
  imports.push({ src: r.path, before: im.before, heads: im.heads });
  return '';
}
function takeImports(ctx, cssPath, d, imports) {
  let out = '';
  let i = 0;
  for (const im of cssImports(d.text)) {
    out += d.text.slice(i, im.start) + importRule(ctx, cssPath, d.text.slice(im.start, im.end), im, d.sure ? d.charset : null, imports);
    i = im.end;
  }
  return out + d.text.slice(i);
}
function takeFontFaces(ctx, cssPath, text, faces) {
  const mask = cssMask(text);
  const wrapAt = preludeScanner(text, mask);
  let out = '';
  let i = 0;
  mask.replace(FONT_FACE_RE, (m, at) => {
    faces.push({ preludes: wrapAt(at), rule: fontFaceToData(ctx, cssPath, text.slice(at, at + m.length)) });
    out += text.slice(i, at);
    i = at + m.length;
  });
  return out + text.slice(i);
}
function designHead(cssPath) {
  const name = cssPath.replace(/\*\//g, '* /');
  return '/* 원본 파일: ' + name + '. 이 디자인 블록만 고치면 화면에 반영됨.\n' +
    '   var(--mock-asset-이름) 은 그림 자리이고 그림과 글꼴 자료 블록에 있음.\n' +
    '   글꼴 파일 선언(@font-face)이 있으면 그 자료 블록에 있음. 여기서는 font-family 와 크기만 고침 */\n';
}
function noStyleClose(s) { return s.replace(/<\/(style)/gi, '<\\/$1'); }
function splitCss(ctx, cssPath) {
  const info = { src: cssPath, bytes: 0, urlVars: 0, fontFacesMoved: 0, fragmentUrls: 0 };
  const vars = [];
  const imports = [];
  const faces = [];
  const text = takeFontFaces(ctx, cssPath, takeImports(ctx, cssPath, decodeFile(ctx, cssPath, 'css'), imports), faces);
  info.fontFacesMoved = faces.length;
  return { src: cssPath, text: mapUrlTokens(text, (m, ref) => designUrl(ctx, cssPath, m, ref, info, vars)), info, imports, faces, vars };
}
// 짝 없는 닫는 중괄호가 감싼 블록을 먼저 닫지 않게 ! 로 바꿈. 어느 쪽이든 브라우저는 뒤의 규칙 하나를 버림
function guardBraces(text) {
  const mask = cssMask(text);
  let out = '';
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (mask[i] === '{') depth++;
    const stray = mask[i] === '}' && --depth < 0;
    if (stray) depth = 0;
    out += stray ? '!' : text[i];
  }
  return out;
}
// 블록의 글을 마무리함. wraps 는 이 파일을 부른 @import 들의 조건(바깥부터)
function finishBlock(b, wraps) {
  const heads = [].concat(...wraps.map((w) => w.heads));
  const open = wraps.map((w) => w.before + w.heads.map((h) => h + '{').join('')).join('');
  const text = open ? open + '\n' + guardBraces(b.text) + '\n' + '}'.repeat(heads.length) : b.text;
  b.design = designHead(b.src) + noStyleClose(text);
  b.info.bytes = Buffer.byteLength(b.design);
  const root = b.vars.length ? ':root{' + b.vars.map((v) => v[0] + ':' + cssQuote(v[1])).join(';') + '}' : '';
  const faces = b.faces.map((f) => wrapRule(heads.concat(f.preludes), f.rule));
  b.assets = noStyleClose(faces.join('\n') + (faces.length && root ? '\n' : '') + root);
}
// 뒤에 부른 own 이 old 가 적용되는 화면을 모두 덮는지. 인쇄는 보지 않음
function coversOnScreen(own, old) {
  if (mergeMeta(own, old) === own) return true;
  return Boolean(own.alternate) === Boolean(old.alternate) && (/^screen$/i.test(own.media) || /^print$/i.test(old.media));
}
// link 하나가 부르는 파일을 적용 순서로. @import 로 가져온 파일은 가져오는 파일 앞이고, 여러 번 가져오면 마지막 자리
function importOrder(blocks, src) {
  const seen = new Set();
  const visit = (c) => {
    if (seen.has(c) || !blocks.has(c)) return;
    seen.add(c);
    blocks.get(c).imports.slice().reverse().forEach((i) => visit(i.src));
  };
  visit(src);
  return Array.from(seen).reverse();
}
// media 같은 link 속성은 부르는 link 것을 물려받고, 부르는 link 가 여럿이면 합침.
// 뒤의 link 가 앞의 것을 덮으면 블록을 그 자리로 옮김(뒤에 부른 것이 이김). 덮지 못하면 앞자리에 둠
function expandCss(blocks, links, meta) {
  const out = [];
  links.forEach(([src, own]) => importOrder(blocks, src).forEach((c) => {
    const old = meta[c];
    meta[c] = old ? mergeMeta(old, own) : own;
    if (old && !coversOnScreen(own, old)) return;
    if (old) out.splice(out.indexOf(c), 1);
    out.push(c);
  }));
  return out;
}
// 파일마다 부르는 자리(페이지의 link, @import)의 조건을 모음. Map(경로 -> Map(조건 -> wraps))
function importChains(blocks, order) {
  const found = new Map(Array.from(blocks.keys(), (src) => [src, new Map()]));
  const visit = (src, wraps, stack) => {
    if (!found.has(src) || stack.indexOf(src) >= 0) return;
    const key = [].concat(...wraps.map((w) => w.heads)).join('\n');
    if (found.get(src).has(key)) return;
    found.get(src).set(key, wraps);
    blocks.get(src).imports.forEach((i) => visit(i.src, wraps.concat(i), stack.concat(src)));
  };
  order.forEach((src) => visit(src, [], []));
  return found;
}
// 이름 없는 layer 로 부른 파일과 그 파일이 부르는 파일은 원본에서 한 층임. 블록이 나뉘어도 한 층이 되게 @import 마다 이름을 붙임
function nameLayers(blocks) {
  let n = 0;
  blocks.forEach((b) => b.imports.forEach((i) => {
    i.heads = i.heads.map((h) => (h === '@layer' ? '@layer mock-import-' + (++n) : h));
  }));
}
// 파일마다 블록은 하나라, 부르는 자리마다 조건이 다르거나 블록 안에 둘 수 없는 규칙이 있으면 감싸지 못함. 조건 없이 넣고 경고함
function wrapBlocks(ctx, blocks, order) {
  const found = importChains(blocks, order);
  nameLayers(blocks);
  found.forEach((chains, src) => {
    const b = blocks.get(src);
    const keys = Array.from(chains.keys());
    const fits = keys.length === 1 && (!keys[0] || !/@(?:import|namespace)(?![\w-])/i.test(cssMask(b.text)));
    if (!fits) ctx.warnings.push({ code: 'css-import-condition', file: src, count: 1, items: keys.filter(Boolean),
      hint: '@import 조건을 감쌀 수 없어 조건 없이 넣음(부르는 자리마다 조건이 다르거나 @namespace 가 있음)' });
    finishBlock(b, fits ? chains.get(keys[0]) : []);
  });
}
// 페이지 link 순서대로 블록을 만듦. @import 로 가져온 파일은 가져오는 블록 앞 블록이 됨
function buildDesign(ctx, pages) {
  const order = [];
  pages.forEach((p) => p.info.css.forEach((c) => uniqPush(order, c)));
  const blocks = new Map();
  const visit = (c, stack) => {
    if (blocks.has(c) || stack.indexOf(c) >= 0) return;
    const b = splitCss(ctx, c);
    b.imports.forEach((i) => visit(i.src, stack.concat(c)));
    blocks.set(c, b);
  };
  order.forEach((c) => visit(c, []));
  wrapBlocks(ctx, blocks, order);
  pages.forEach((p) => { p.info.css = expandCss(blocks, p.info.cssLinks, p.info.cssMeta); });
  ctx.designSet = new Set(blocks.keys());
  blocks.forEach((b, src) => { if (b.imports.length) ctx.cssImports[src] = importOrder(blocks, src).slice(0, -1); });
  return Array.from(blocks.values());
}
function checkDesignSize(ctx, blocks) {
  const design = blocks.reduce((n, b) => n + b.info.bytes, 0);
  const total = design + ctx.inlineStyleBytes;
  if (design < 2048 || design < total * 0.1) {
    ctx.warnings.push({ code: 'design-small', file: null, count: 1, bytes: design, totalStyleBytes: total,
      hint: '디자인 블록이 작음. CSS-in-JS 앱이면 디자인 블록 튜닝 효과가 작음' });
  }
}

// ---------- JS 치환과 import 훑기 ----------

const NEW_URL_RE = /\bnew\s+URL\s*\(\s*(["'`])((?:\\[\s\S]|(?!\1)[^\\\n])*)\1\s*,/g;
const DYN_IMPORT_RE = /(^|[^.\w$])import\s*\(\s*(?:(["'`])([^"'`\n]*)\2)?/g;
const STATIC_IMPORT_RE = /(?:^|[;}\n])\s*(?:import|export)\s*(?:[\w$*{}\s,]+?\s*from\s*)?(["'])((?:\.{1,2})?\/[^"'\n]*)\1/g;
const REL_SPEC = /^(\.{1,2})?\/(?!\/)/;

const QUOTES = '"\'`';
const OPENERS = '([{';
const CLOSERS = ')]}';
function skipString(text, i) {
  const q = text[i];
  for (i++; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === q) return i;
  }
  return i;
}
// i 부터 짝 맞는 닫는 괄호 위치. 못 찾으면 -1(2,000글자 안에서만 찾음)
function argEnd(text, i) {
  let depth = 0;
  const stop = Math.min(text.length, i + 2000);
  for (; i < stop; i++) {
    const c = text[i];
    if (QUOTES.indexOf(c) >= 0) i = skipString(text, i);
    else if (OPENERS.indexOf(c) >= 0) depth++;
    else if (CLOSERS.indexOf(c) >= 0) {
      if (depth === 0) return c === ')' ? i : -1;
      depth--;
    }
  }
  return -1;
}
function jsString(s) {
  return s.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (m, e) => {
    if (e[0] === 'u' && e.length > 1) {
      const n = parseInt(e[1] === '{' ? e.slice(2, -1) : e.slice(1), 16);
      return n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    if (e[0] === 'x' && e.length === 3) return String.fromCharCode(parseInt(e.slice(1), 16));
    return { n: '\n', t: '\t', r: '\r', 0: '\0' }[e] || e;
  });
}
// 둘째 인자가 currentScript 꼴이나 import.meta.url 이면 스크립트 경로 기준으로 풀어 치환. baseURI 꼴은 유지
function newUrlKind(arg) {
  if (/\bcurrentScript\b/.test(arg)) return 'newUrlCurrentScript';
  if (/\bimport\.meta\.url\b/.test(arg)) return 'importMetaUrl';
  return /\bbaseURI\b/.test(arg) ? 'keptBaseUri' : null;
}
function newUrlReplacement(ctx, jsPath, lit, arg) {
  const kind = newUrlKind(arg);
  if (!kind) return null;
  if (kind === 'keptBaseUri') { ctx.rewrites.keptBaseUri++; return null; }
  const r = resolveRef(jsPath, lit);
  if (!r || r.external) return null;
  if (ctx.pages.has(r.path)) { ctx.rewrites.keptPage++; return null; }
  if (!ctx.files.has(r.path)) { addWarning(ctx, 'missing-file', jsPath, r.path); return null; }
  ctx.rewrites[kind]++;
  ctx.used.add(r.path);
  return 'new URL(__mock.asset(' + JSON.stringify(r.path) + ')' + (r.hash ? ' + ' + JSON.stringify(r.hash) : '') + ')';
}
function rewriteJs(ctx, jsPath, text) {
  let out = '';
  let i = 0;
  let m;
  NEW_URL_RE.lastIndex = 0;
  while ((m = NEW_URL_RE.exec(text))) {
    if (m[1] === '`' && m[2].indexOf('${') >= 0) continue;
    const start = NEW_URL_RE.lastIndex;
    const end = argEnd(text, start);
    if (end < 0) continue;
    const rep = newUrlReplacement(ctx, jsPath, jsString(m[2]), text.slice(start, end));
    if (rep === null) continue;
    out += text.slice(i, m.index) + rep;
    i = end + 1;
    NEW_URL_RE.lastIndex = i;
  }
  return out + text.slice(i);
}
// 상대 청크 import 글자(멈춤 대상)와 식 인자 import() 수(경고)
export function scanImports(text) {
  const relative = [];
  let expr = 0;
  let m;
  DYN_IMPORT_RE.lastIndex = 0;
  while ((m = DYN_IMPORT_RE.exec(text))) {
    if (m[3] !== undefined && REL_SPEC.test(m[3])) relative.push(m[3]);
    else expr++;
  }
  STATIC_IMPORT_RE.lastIndex = 0;
  while ((m = STATIC_IMPORT_RE.exec(text))) if (REL_SPEC.test(m[2])) relative.push(m[2]);
  return { relative, expr };
}
function noteImports(ctx, file, text) {
  const r = scanImports(text);
  r.relative.forEach((spec) => ctx.chunkImports.push({ file, spec }));
  if (r.expr) ctx.warnings.push({ code: 'dynamic-import-expr', file, count: r.expr });
}

// ---------- 내장 파일(VFS)과 참조 없음 ----------

const TOKEN_RE = /[^\s"'`()<>,;:=+/\\?#&{}[\]|*!~^%@]+/g;
const TOKEN_BREAK = /[\s"'`()<>,;:=+/\\?#&{}[\]|*!~^%@]/;
// 낱말마다 처음 나온 출처 경로. 둘 이상 출처에 나오면 '*'
function tokenOwners(sources) {
  const owner = new Map();
  for (const s of sources) {
    TOKEN_RE.lastIndex = 0;
    let m;
    while ((m = TOKEN_RE.exec(s.text))) {
      const o = owner.get(m[0]);
      if (o === undefined) owner.set(m[0], s.path);
      else if (o !== s.path && o !== '*') owner.set(m[0], '*');
    }
  }
  return owner;
}
// 파일 이름(확장자 포함 또는 뺀 이름)이 자기 밖 글 어딘가에 나오는지. 동적 주소("data/"+이름+".js")도 잡으려는 느슨한 기준
function mentioned(owner, sources, p) {
  const name = baseOf(p);
  const stem = name.replace(/\.[^.]*$/, '');
  for (const k of [name, stem, encodeURIComponent(name)]) {
    const o = owner.get(k);
    if (k.length >= 2 && o !== undefined && o !== p) return true;
  }
  if (!TOKEN_BREAK.test(name)) return false;
  return sources.some((s) => s.path !== p && s.text.indexOf(name) >= 0);
}
// JS 와 CSS 는 UTF-8 글로 바꿈. 원래 바이트와 다르면 charset 을 적어 런타임이 요소의 charset 속성 대신 쓰게 함.
// 못 푸는 바이트가 있는 JS 는 원래 바이트와 그 charset 을 넣어 브라우저가 원본과 같게 풀게 함
function loadCode(ctx, p) {
  const js = JS_EXT.has(extOf(p));
  const d = decodeFile(ctx, p, js ? 'js' : 'css');
  if (js && d.bad) return { path: p, buf: d.buf, text: null, charset: d.charset === 'utf-8' ? null : d.charset };
  const charset = d.bad || !Buffer.from(d.text).equals(d.buf) ? 'utf-8' : null;
  if (!js) return { path: p, buf: d.buf, text: d.text, charset };
  const text = rewriteJs(ctx, p, d.text);
  noteImports(ctx, p, text);
  return { path: p, buf: d.buf, text, charset };
}
function loadVfsFile(ctx, p) {
  if (JS_EXT.has(extOf(p)) || extOf(p) === 'css') return loadCode(ctx, p);
  const buf = fs.readFileSync(path.join(ctx.root, p));
  let text = null;
  if (TEXT_EXT.has(extOf(p))) {
    const t = buf.toString('utf8');
    if (Buffer.from(t, 'utf8').equals(buf)) text = t;
  }
  return { path: p, buf, text };
}
function vfsBlock(ctx, e) {
  const asText = e.text !== null && !/[\r\0]/.test(e.text);
  let body = asText ? escapeText(e.text) : (e.text !== null ? Buffer.from(e.text, 'utf8') : e.buf).toString('base64');
  if (!asText && ctx.opts.wrap > 0) body = body.replace(new RegExp('.{1,' + Math.floor(ctx.opts.wrap) + '}', 'g'), '$&\n');
  return '<script type="text/x-mock-file" data-path="' + htmlAttr(e.path) + '" data-enc="' +
    (asText ? 'text' : 'base64') + (e.charset ? '" data-charset="' + e.charset : '') + '">' + body + '</script>';
}
// 디자인 CSS 에서만 쓰는 자원(글꼴, 배경)은 정적 자원 블록에 이미 있으므로 VFS 에서 뺌
function buildVfs(ctx, pages) {
  const entries = ctx.allList.filter((p) => !ctx.pages.has(p) && !ctx.designSet.has(p)).map((p) => loadVfsFile(ctx, p));
  const sources = pages.map((pg) => ({ path: pg.path, text: pg.source }))
    .concat(entries.filter((e) => e.text !== null).map((e) => ({ path: e.path, text: e.text })));
  const owner = tokenOwners(sources);
  const kept = [];
  const stat = { files: 0, bytes: 0, byType: { js: 0, img: 0, font: 0, pdf: 0, other: 0 }, omittedCssOnly: 0 };
  for (const e of entries) {
    const known = ctx.used.has(e.path) || mentioned(owner, sources, e.path);
    if (!known && ctx.cssUsed.has(e.path)) { stat.omittedCssOnly++; continue; }
    if (!known) ctx.unreferenced.push(e.path);
    kept.push(vfsBlock(ctx, e));
    stat.files++;
    stat.bytes += e.text !== null ? Buffer.byteLength(e.text) : e.buf.length;
    stat.byType[TYPE_OF[extOf(e.path)] || 'other']++;
  }
  return { blocks: kept, stat };
}

// ---------- 묶기 ----------

function readMock(file) {
  if (!file) return null;
  try { return readMockTable(file); } catch (e) { throw new BuildError(e.message, 2); }
}
// 쓰기 전에 봄. 실패 보고도 이 확인을 거친 뒤에만 씀
function guardOutputs(opts) {
  const inputs = [{ flag: '사이트 폴더', file: opts.site }, { flag: '--mock', file: opts.mock }, { flag: '--storage', file: opts.storage }]
    .concat([opts.entry].concat(opts.pages).map((p) => ({ flag: '페이지 ' + p, file: path.join(opts.site, p) })));
  const why = outputConflict([{ flag: '--out', file: opts.out, isOwn: isSingleHtml },
    { flag: '--report', file: opts.report, isOwn: isToolReport }], inputs, opts.site);
  if (why) throw new BuildError(why, 2);
}
const QUESTIONS = ['A1', 'A2', 'A3', 'A4'];
const UNASKED = /^(물을 수 없는 실행|묻지 말라는 요청): *\S/;
// 장부에서 1묶음 답이 된 질문. 같은 질문은 마지막 줄만 봄. 묻지 않고 권장값으로 정한 줄(provisional)은 까닭이 위 둘일 때만 답으로 침
function answeredIn(ledger) {
  let text = '';
  try { text = fs.readFileSync(ledger, 'utf8').replace(/^\uFEFF/, ''); } catch (e) { /* 장부가 없으면 답도 없음 */ }
  const got = {};
  text.split(/\r?\n/).forEach((line) => {
    let r = null;
    try { r = JSON.parse(line); } catch (e) { return; }
    const m = isObject(r) && /^A[1-4](?!\d)/.exec(r.item);
    const why = String((r && r.evidence) || '').trim();
    if (m) got[m[0]] = (r.status === 'done' && why !== '') || (r.status === 'provisional' && UNASKED.test(why));
  });
  return QUESTIONS.filter((q) => got[q]);
}
// 작업 폴더의 out 에 두는 본 빌드는 1묶음 답을 받은 뒤에만
function requireAnswers(opts) {
  const dir = path.dirname(path.resolve(opts.out));
  if (path.basename(dir).toLowerCase() !== 'out') return;
  const ledger = path.join(path.dirname(dir), 'ledger.jsonl');
  const got = answeredIn(ledger);
  const missing = QUESTIONS.filter((q) => got.indexOf(q) < 0);
  if (!missing.length) return;
  throw new BuildError('1묶음 답이 장부에 없음: ' + missing.join(', ') + '\n' +
    '  지금 할 일: 사용자에게 1묶음 질문을 내고(questions.md) 답을 기다림. 답 전에는 --out 을 작업 폴더의 tmp 로 준 시험 빌드만 함\n' +
    '  답을 받았으면 질문마다 한 줄씩 적음(ledger.md 2절): ' + ledger + '\n' +
    '  묻지 않은 질문을 답을 받은 것처럼 적지 않음', 1);
}
// --out, --report 가 사이트 폴더 안이면 그 경로(다시 빌드할 때 이전 결과가 VFS 로 들어가지 않게).
// 별칭 폴더를 거쳐 줬으면 준 이름과 실제 이름 모두
function ownOutputs(root, opts) {
  const files = [opts.out, opts.report].filter(Boolean);
  return files.map((f) => path.relative(root, path.resolve(f)).split(path.sep).join('/')).concat(files.map((f) => relInside(root, f)));
}
// 기본 제외로 뺀 파일과 폴더 수는 counter.n, 사용자 글롭마다 뺀 수는 counter.user 에 셈
function siteExcluder(root, opts, counter) {
  const own = ownOutputs(root, opts);
  const byDefault = makeExcluder(DEFAULT_EXCLUDE);
  const byUser = makeExcluder(opts.exclude);
  counter.user = byUser.list;
  return (p, probe) => {
    const user = byUser(p, probe);
    if (byDefault(p, true)) { if (!probe) counter.n++; return true; }
    return user || own.indexOf(p) >= 0;
  };
}
function makeContext(opts) {
  const root = path.resolve(opts.site);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new BuildError('사이트 폴더를 읽을 수 없음: ' + opts.site, 2);
  const counter = { n: 0 };
  const allList = listFiles(root, siteExcluder(root, opts, counter));
  const all = new Set(allList);
  const auto = opts.pagesAuto ? allList.filter((p) => PAGE_EXT.has(extOf(p))) : [];
  const pageList = Array.from(new Set([opts.entry].concat(opts.pages, auto)));
  for (const p of pageList) {
    if (!all.has(p)) throw new BuildError((p === opts.entry ? '진입 페이지' : '페이지') + '를 읽을 수 없음(없거나 제외됨): ' + p, 2);
  }
  const noCss = (opts.designCss || []).filter((p) => !all.has(p) || extOf(p) !== 'css');
  if (noCss.length) throw new BuildError('--design-css 파일을 읽을 수 없음(없거나 제외됐거나 .css 가 아님): ' + noCss.join(', '), 2);
  const pages = new Set(pageList);
  return {
    root, opts, all, allList, pageList, pages, files: new Set(allList.filter((p) => !pages.has(p))), defaultExcluded: counter.n, excluded: counter.user,
    charsets: new Map(),
    designSet: new Set(), cssImports: {}, used: new Set(), cssUsed: new Set(), varNames: new Map(), varTaken: new Set(),
    rewrites: { newUrlCurrentScript: 0, importMetaUrl: 0, keptBaseUri: 0, keptPage: 0, pageLinks: 0, assetAttrs: 0, externalDropped: 0, externalLinksKept: 0 },
    bases: new Map(), warnings: [], externals: [], chunkImports: [], unreferenced: [], inlineStyleBytes: 0, mock: readMock(opts.mock),
    storage: readStorage(opts.storage)
  };
}
// 인자가 뜻대로 듣지 않은 것
function warnOptions(ctx) {
  ctx.excluded.filter((x) => !x.count).forEach((x) => addWarning(ctx, 'exclude-no-match', x.glob));
  if (ctx.opts.clock !== 'recorded' || clockConfig('recorded', ctx.mock)) return;
  ctx.warnings.push({ code: 'clock-missing', file: null, count: 1,
    hint: '응답 표에 녹화 시각이 없어 시계를 넣지 않음. 시각을 고정하려면 --clock <ISO>, 필요 없으면 --clock off' });
}
function mockRoutes(ctx) { return ctx.mock ? ctx.mock.routes.length : null; }
function stopIfNeeded(ctx) {
  if (ctx.chunkImports.length) {
    const list = ctx.chunkImports.slice(0, 10).map((c) => '  ' + c.file + ': ' + c.spec).join('\n');
    throw new BuildError('상대 청크 import 가 남아 있음(' + ctx.chunkImports.length + '건)\n' + list + '\n' + BUNDLER_HINT, 1);
  }
  if (ctx.externals.length && ctx.opts.external !== 'drop') {
    const list = ctx.externals.slice(0, 10).map((x) => '  ' + x.file + ' ' + x.attr + ': ' + x.url).join('\n');
    throw new BuildError('바깥 주소가 있음(' + ctx.externals.length + '건). 지우고 묶으려면 --external drop, a 와 area 의 http, https 링크만 남기려면 --external keep-links\n' + list, 1);
  }
}
function makeConfig(ctx, pages) {
  const mock = ctx.mock;
  const cfg = { version: 1, entry: ctx.opts.entry, pages: {}, mock: mockConfig(mock), clock: clockConfig(ctx.opts.clock, mock),
    options: { bfcache: 'keep' } };
  pages.forEach((p) => { cfg.pages[p.path] = { base: ctx.bases.get(p.path), css: p.info.css.map((c) => cssItem(c, p.info.cssMeta[c])) }; });
  pages.filter((p) => p.edits.length).forEach((p) => { cfg.pageEdits = Object.assign(cfg.pageEdits || {}, { [p.path]: p.edits }); });
  if (Object.keys(ctx.cssImports).length) cfg.cssImports = ctx.cssImports;
  if (ctx.storage) cfg.storage = ctx.storage;
  return cfg;
}
// css 항목: 꾸밈 없으면 경로 글, media 나 alternate 가 있으면 {src, media, alternate}
function cssItem(src, meta) {
  return meta && (meta.media || meta.alternate) ? Object.assign({ src }, meta) : src;
}
function mockConfig(mock) {
  if (!mock) return null;
  const m = { apiPrefixes: mock.apiPrefixes || [], routes: mock.routes };
  if (mock.missStatus) m.missStatus = mock.missStatus;
  if (mock.pageOrigin) m.pageOrigin = mock.pageOrigin;
  return m;
}
function clockConfig(opt, mock) {
  if (opt === 'off') return null;
  if (opt !== 'recorded') return new Date(opt).toISOString();
  return (mock && mock.clock && mock.clock.recorded) || null;
}
function readRuntime() {
  const text = fs.readFileSync(path.join(HERE, 'mock-runtime.js'), 'utf8');
  if (/<\/script|<!--/i.test(text)) throw new BuildError('mock-runtime.js 에 인라인에 쓸 수 없는 글자가 있음', 1);
  return text;
}
function assemble(ctx, pages, blocks, vfs) {
  const cfg = makeConfig(ctx, pages);
  return [
    '<!DOCTYPE html><html><head><meta charset="utf-8">',
    '<!-- 디자인 블록은 바로 아래 style 뿐. 그 밖은 고치지 마세요 -->',
    ...blocks.map((b) => '<style data-src="' + htmlAttr(b.src) + '">\n' + b.design + '\n</style>'),
    ...blocks.map((b) => '<style data-role="mock-assets" data-src="' + htmlAttr(b.src) + '">' + b.assets + '</style>'),
    '<script data-role="mock-runtime">' + readRuntime() + '</script>',
    '<script type="application/json" id="mock-config">' + escapeText(JSON.stringify(cfg)) + '</script>',
    ...vfs.blocks,
    ...pages.map((p) => '<script type="text/x-mock-page" data-path="' + htmlAttr(p.path) + '">' + escapeText(p.html) + '</script>'),
    '<script>__mock.boot()</script>'
  ].join('\n');
}
function makeReport(ctx, pages, blocks, vfs, written) {
  const assetBlocks = blocks.map((b) => ({ src: b.src, fontFaces: b.faces.length, vars: b.vars.length, bytes: Buffer.byteLength(b.assets) }));
  return {
    tool: 'build-single', ok: true, out: written.out, bytes: written.bytes, outSha256: written.sha256,
    pages: pages.map((p) => p.info),
    designBlocks: blocks.map((b) => b.info),
    assetBlock: assetBlocks.reduce((a, b) => ({ fontFaces: a.fontFaces + b.fontFaces, vars: a.vars + b.vars, bytes: a.bytes + b.bytes }),
      { fontFaces: 0, vars: 0, bytes: 0 }),
    assetBlocks,
    vfs: vfs.stat,
    rewrites: ctx.rewrites,
    defaultExcluded: ctx.defaultExcluded,
    excluded: ctx.excluded.map((x) => ({ glob: x.glob, count: x.count })),
    unreferenced: ctx.unreferenced,
    mockRoutes: mockRoutes(ctx),
    warnings: ctx.warnings
  };
}
// 같은 폴더의 임시 이름(점으로 시작)에 쓴 뒤 이름을 바꿈. 중간에 멈춰도 반쯤 쓴 결과 파일이 남지 않음
function writeOut(file, html) {
  const out = path.resolve(file);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const tmp = path.join(path.dirname(out), '.' + path.basename(out) + '.' + crypto.randomBytes(6).toString('hex') + '.tmp');
  try {
    fs.writeFileSync(tmp, html, { flag: 'wx' });
    fs.renameSync(tmp, out);
  } catch (e) {
    removeFile(tmp);
    throw e;
  }
  return { out, bytes: Buffer.byteLength(html), sha256: crypto.createHash('sha256').update(html).digest('hex') };
}
// 빌드 전체. 결과 파일을 쓰고 보고 객체를 돌려줌. 멈출 일이 있으면 BuildError
export function build(opts) {
  const ctx = makeContext(opts);
  const pages = ctx.pageList.map((p) => transformPage(ctx, p, readPage(ctx, p)));
  const blocks = buildDesign(ctx, pages);
  checkDesignSize(ctx, blocks);
  ctx.designSet.forEach((p) => ctx.files.delete(p));
  const vfs = buildVfs(ctx, pages);
  if (ctx.unreferenced.length) ctx.warnings.push({ code: 'unreferenced-files', file: null, count: ctx.unreferenced.length });
  if (mockRoutes(ctx) === 0) ctx.warnings.push({ code: 'mock-empty', file: opts.mock, count: 1 });
  warnOptions(ctx);
  stopIfNeeded(ctx);
  const html = assemble(ctx, pages, blocks, vfs);
  const bytes = Buffer.byteLength(html);
  if (opts.maxMb > 0 && bytes > opts.maxMb * 1024 * 1024) {
    ctx.warnings.push({ code: 'size-over', file: null, count: 1, bytes, maxMb: opts.maxMb });
  }
  return makeReport(ctx, pages, blocks, vfs, writeOut(opts.out, html));
}

// ---------- 명령 ----------

export function main(argv) {
  const t0 = Date.now();
  let file = null;
  try {
    const opts = readArgs(argv);
    if (opts.help) { process.stdout.write(USAGE + '\n'); return 0; }
    guardOutputs(opts);
    requireAnswers(opts);
    file = opts.report;
    const r = build(opts);
    r.ms = Date.now() - t0;
    if (opts.report) writeJson(opts.report, r);
    r.warnings.forEach((w) => process.stderr.write('경고 ' + w.code + (w.file ? ' ' + w.file : '') + ' ' + w.count + '건\n'));
    printResult({ tool: 'build-single', ok: true, exit: 0, ms: r.ms, out: r.out, bytes: r.bytes,
      outSha256: r.outSha256, mockRoutes: r.mockRoutes, warnings: r.warnings.map((w) => w.code) });
    return 0;
  } catch (e) {
    const known = e instanceof BuildError;
    const exit = known ? e.exit : 2;
    return reportFailure({ tool: 'build-single', exit, t0, message: e.message, error: String(e.message).split('\n')[0],
      log: 'build-single: ' + e.message + (known && exit === 2 ? '\n' + USAGE : ''), file });
  }
}

// realpath 가 읽지 못하는 경로는 resolve 로 견줌. false 로 답하면 아무 일도 안 하고 종료 0 이 됨
function invokedDirectly() {
  const ranAs = (p) => { try { return fs.realpathSync(p); } catch (e) { return path.resolve(p); } };
  return Boolean(process.argv[1]) && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url));
}

if (invokedDirectly()) {
  process.exitCode = main(process.argv.slice(2));
}
