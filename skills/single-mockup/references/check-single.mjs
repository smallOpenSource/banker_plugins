// check-single.mjs - 단일 HTML 목업 검사(정적 검사 8종과 브라우저 검사)
// Node 내장 모듈만 씀(ESM). playwright 는 설치하지 않고 실행 때 찾아 씀
//
// 쓰기:
//   node check-single.mjs <단일.html>
//     [--forbid <금지어 파일> [--forbid-allow <면제 파일>]] [--max-mb N] [--browser auto|on|off]
//     [--playwright <모듈 경로>] [--chromium <실행 파일>] [--pages auto|p1,p2] [--states <목록 파일>]
//     [--compare-dir <원본 폴더> [--compare-serve [--mock <응답표.json>]]] [--allow <면제 파일>] [--clock recorded|<ISO>]
//     [--viewport 1920x1080] [--timeout-ms 30000] [--edit-probe auto|"<선택자>|<속성>|<새 값>"]
//     [--ready <선택자>] [--settle-max-ms 8000] [--perf] [--shots <폴더>] [--json <보고.json>] [--tmp <폴더>]
//   --forbid-allow 파일: 줄마다 <낱말><탭><사유>. 그 금지어가 앱 JS(VFS 스크립트 파일)와 응답 표(설정 mock)에서만
//   걸리면 면제하고 forbidden-terms 의 allowed[] 에 남김. 사유가 빈 줄은 인자 오류
//   --allow 파일: 줄마다 <종류><탭><값><탭><사유>. 브라우저 검사의 실패를 면제하고 보고의 allowed 에 남김. 종류와 값은
//     api      녹화 밖 API. GET /api/x 꼴. query 를 적으면 그 query 만, 안 적으면 모두
//     console  콘솔 오류 글의 일부
//     storage  넣지 못한 브라우저 저장소 키
//   모두 면제하는 값(*, 빈 값)과 사유가 빈 줄은 인자 오류. 쓰이지 않은 줄은 경고
//   페이지와 상태를 저마다 빈 저장소로 연 뒤(첫 방문), 탭 하나에서 저장소를 이어 쓰며 차례로 두 바퀴 더 엶.
//   비교가 있으면 원본도 같은 순서로 열어 걸음마다 견줌
//   --ready 선택자가 나타난 뒤에 화면을 봄. 없으면 불러오는 중인 화면을 봤을 수 있어 경고와 readyChecked: false
//   --timeout-ms 는 기다림 하나(열기, --ready, 페이지의 답, 스크린샷)의 상한. 넘은 페이지는 닫고 pagesFailed 에 timeout 으로 적음
//   --edit-probe auto 는 진입 페이지에 켜진 디자인 블록을 모두 보고 화면에 드러나는 색 규칙을 골라 고쳐 봄.
//   디자인 CSS 가 없는 사이트(설정에도 없음)면 고칠 블록이 없으므로 건너뜀
//   --clock recorded 는 단일 파일에 든 녹화 시각. 없으면 인자 오류
//   --tmp 는 검사 도구와 브라우저의 임시 파일을 둘 폴더. 없으면 만들고, 넣은 것은 끝나거나 신호로 멈추면 지움.
//   못 지운 폴더는 표준 오류에 알리고 결과와 종료 코드는 그대로 둠
// 종료: 0 통과, 1 검사 실패, 2 인자 오류, 읽을 수 없는 입력, --browser on 인데 playwright 나 브라우저를 못 찾음,
//       --browser on 이나 --playwright 로 쓸 playwright 에 이 Node 가 모자람,
//       명시한 --playwright, --chromium 경로가 틀림, 브라우저 단계 오류(정적 결과는 JSON 에 남음), 응답 표 형식 틀림,
//       --json 이나 --shots 가 입력을 덮어씀, 쓰기 실패, 예상 못 한 예외.
//       브라우저 단계에서 SIGHUP, SIGINT, SIGTERM 을 받으면 보고 없이 128+신호 번호
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cssImports, decodeText, isReason, isToolReport, loadRuntime, outputConflict, printResult, readMockTable, reportFailure, screenOf, writeJson } from './common.mjs';
import { nodeNeeded } from './playwright-node.mjs';
import { removeTree } from './remove-tree.mjs';

const rt = loadRuntime();
const USAGE = [
  '쓰기: node check-single.mjs <단일.html> [--forbid <금지어 파일> [--forbid-allow <면제 파일>]] [--max-mb N]',
  '  [--browser auto|on|off]',
  '  [--playwright <모듈 경로>] [--chromium <실행 파일>] [--pages auto|p1,p2] [--states <목록 파일>]',
  '  [--compare-dir <원본 폴더> [--compare-serve [--mock <응답표.json>]]] [--allow <면제 파일>] [--clock recorded|<ISO>]',
  '  [--viewport 1920x1080] [--timeout-ms 30000] [--edit-probe auto|"<선택자>|<속성>|<새 값>"]',
  '  [--ready <선택자>] [--settle-max-ms 8000] [--perf] [--shots <폴더>] [--json <보고.json>] [--tmp <폴더>]',
  '--ready: 이 선택자가 나타난 뒤에 화면을 봄. 없으면 불러오는 중인 화면을 봤을 수 있음',
  '--timeout-ms: 기다림 하나의 상한. 넘은 페이지는 닫고 실패(timeout)로 적음',
  '--edit-probe auto: 진입 페이지에 켜진 디자인 블록을 모두 보고 색 규칙을 골라 고쳐 봄. 못 찾으면 실패이므로 고칠 곳을 직접 줌. 디자인 블록이 없는 사이트면 건너뜀',
  '--clock recorded: 단일 파일에 든 녹화 시각. --tmp: 임시 파일을 둘 폴더',
  '--allow 파일: 줄마다 <종류><탭><값><탭><사유>. 종류와 값: api(GET /api/x 꼴), console(오류 글의 일부), storage(키)',
  '종료: 0 통과, 1 검사 실패, 2 인자 오류, 입력 못 읽음, 브라우저 단계 오류, --browser on 인데 playwright 나 브라우저가 없거나 playwright 에 Node 가 모자람, 쓰기 실패'
].join('\n');
const PW_NAMES = ['playwright', 'playwright-core', '@playwright/test'];
const CHROME_REL = ['chrome-linux64/chrome', 'chrome-linux-arm64/chrome', 'chrome-linux/chrome', 'chrome-win64/chrome.exe', 'chrome-win/chrome.exe',
  'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
  'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
  'chrome-mac/Chromium.app/Contents/MacOS/Chromium'];
const SHELL_REL = ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-headless-shell-linux-arm64/chrome-headless-shell', 'chrome-linux/headless_shell',
  'chrome-headless-shell-win64/chrome-headless-shell.exe', 'chrome-headless-shell-mac-arm64/chrome-headless-shell',
  'chrome-headless-shell-mac-x64/chrome-headless-shell', 'chrome-win/headless_shell.exe', 'chrome-mac/headless_shell'];
const MIME = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', js: 'text/javascript', mjs: 'text/javascript',
  css: 'text/css', json: 'application/json', txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8', csv: 'text/csv', xml: 'application/xml', svg: 'image/svg+xml',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  ico: 'image/x-icon', avif: 'image/avif', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', wasm: 'application/wasm',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', pdf: 'application/pdf'
};
// 조회가 정적 파일을 찾은 것으로 보는 확장자. 없는 확장자와 서버가 만드는 답의 확장자(php, do 등)는 API 로 셈
const STATIC_EXTS = new Set(Object.keys(MIME).concat(('xsl xslt tsv yaml yml toml ini geojson map webmanifest vtt srt ' +
  'bmp eot ogg glb gltf').split(' ')));
const OUTWARD_RE = /^(https?|wss?|ftp):/i;
const OUTSIDE_RE = /^\s*(https?:|\/\/|ftp:|file:)/i;
const INSIDE_RE = /^\s*(#|\?|data:|blob:|javascript:|mailto:|tel:|about:)/i;
const NAV_TAGS = { a: 1, area: 1 };
const DATA_B64_RE = /data:[\w.+/-]*(?:;[\w=.+-]*)*;base64,[A-Za-z0-9+/=\s]*/g;
const PIXEL_TOL = 8;
const SETTLE_STEP_MS = 400;
const SETTLE_SAME = 2;
const MIN_NOISE = 0.001;
const ORIGINAL_SHOTS = 3;
const STORED_ROUNDS = 2; // 저장소를 이어 쓰는 방문의 바퀴 수. 둘째 바퀴에서는 뒤의 페이지가 남긴 값도 앞의 페이지가 봄
const QUIET_MS = 5000; // 요청과 글꼴이 끝나기를 기다리는 상한. 넘어도 실패가 아님
const READY_AGAIN_MS = 1000; // 같은 화면에서 이미 --ready 선택자를 못 찾았을 때의 기다림
const CLOSE_MS = 40000; // playwright 는 브라우저가 30초 안에 안 닫히면 죽임
const STOP_MS = 5000; // 신호를 받은 뒤 띄우기와 닫기를 저마다 기다리는 상한
const STOP_SIGNALS = ['SIGHUP', 'SIGINT', 'SIGTERM'];
const VROOT_MARK = '/.mock-vroot/';
const READY_RULE = '--ready 선택자가 끝내 없는 단일판 대상이 하나라도 있으면 실패. 원본에도 없으면(origReadyMissing) 선택자나 ' +
  '원본 쪽 문제일 수 있으나 목표 화면을 확인하지 못했으므로 그래도 실패';
const AUTO_STATES_RULE = '상태 목록 파일이 없으면 페이지마다 a[href^="#/"] 링크를 5개까지 해시 상태로 더함';
const NO_COLOR_RULE = '켜진 디자인 블록 어디에도 화면에 드러나는 색 규칙이 없음. 고칠 곳을 --edit-probe "<선택자>|<속성>|<새 값>" 으로 직접 주세요';
const NO_DESIGN = '디자인 블록이 없음(빌드 설정에도 없음). 페이지가 link 로 부르는 디자인 CSS 파일이 없어 받는 팀이 고칠 블록이 없음';
const DROP_HEADERS = { 'content-length': 1, 'content-encoding': 1, 'transfer-encoding': 1, connection: 1 };

class CheckError extends Error {}

// ---------- 인자 ----------

const VALUE_OPTS = {
  '--forbid': 'forbid', '--forbid-allow': 'forbidAllow', '--allow': 'allow', '--max-mb': 'maxMb', '--browser': 'browser', '--playwright': 'playwright',
  '--chromium': 'chromium', '--pages': 'pages', '--states': 'states', '--compare-dir': 'compareDir',
  '--mock': 'mock', '--clock': 'clock', '--viewport': 'viewport', '--timeout-ms': 'timeoutMs',
  '--edit-probe': 'editProbe', '--ready': 'ready', '--shots': 'shots', '--json': 'json', '--settle-max-ms': 'settleMaxMs',
  '--tmp': 'tmp'
};
const FLAG_OPTS = { '--compare-serve': 'compareServe', '--perf': 'perf', '--help': 'help' };

function readArgs(argv) {
  const o = { file: null, maxMb: 60, browser: 'auto', pages: 'auto', viewport: '1920x1080', timeoutMs: 30000, settleMaxMs: 8000 };
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i];
    let v = null;
    const eq = a.indexOf('=');
    if (a.slice(0, 2) === '--' && eq > 0) { v = a.slice(eq + 1); a = a.slice(0, eq); }
    if (FLAG_OPTS[a]) { o[FLAG_OPTS[a]] = true; continue; }
    if (!VALUE_OPTS[a]) {
      if (a.slice(0, 2) === '--' || o.file) throw new CheckError('알 수 없는 인자: ' + a);
      o.file = a;
      continue;
    }
    if (v === null) { v = argv[++i]; if (v === undefined) throw new CheckError(a + ' 값 없음'); }
    o[VALUE_OPTS[a]] = v;
  }
  return checkArgs(o);
}
function checkNumbers(o) {
  o.maxMb = Number(o.maxMb);
  o.timeoutMs = Number(o.timeoutMs);
  o.settleMaxMs = Number(o.settleMaxMs);
  if (!(o.settleMaxMs >= 0)) throw new CheckError('--settle-max-ms 는 0 이상 숫자');
  if (!(o.maxMb >= 0)) throw new CheckError('--max-mb 는 0 이상 숫자');
  if (!(o.timeoutMs > 0)) throw new CheckError('--timeout-ms 는 양수');
}
function checkClock(v) {
  if (v && v !== 'recorded' && Number.isNaN(Date.parse(v))) throw new CheckError('--clock 은 recorded, ISO 시각 가운데 하나');
}
// 다른 인자와 함께여야 하는 인자
function checkPairs(o) {
  if (o.compareServe && !o.compareDir) throw new CheckError('--compare-serve 는 --compare-dir 와 함께');
  if (o.forbidAllow && !o.forbid) throw new CheckError('--forbid-allow 는 --forbid 와 함께');
}
function checkArgs(o) {
  if (o.help) return o;
  if (!o.file) throw new CheckError('단일 HTML 파일 경로가 없음');
  checkNumbers(o);
  if (['auto', 'on', 'off'].indexOf(o.browser) < 0) throw new CheckError('--browser 는 auto, on, off 가운데 하나');
  const vp = /^(\d+)x(\d+)$/.exec(o.viewport);
  if (!vp) throw new CheckError('--viewport 는 <너비>x<높이>');
  o.vp = { width: Number(vp[1]), height: Number(vp[2]) };
  checkPairs(o);
  checkClock(o.clock);
  if (o.editProbe && o.editProbe !== 'auto' && o.editProbe.split('|').length < 3) {
    throw new CheckError('--edit-probe 는 auto 또는 "<선택자>|<속성>|<새 값>"');
  }
  return o;
}
function readBytes(file, what) {
  try { return fs.readFileSync(file); } catch (e) { throw new CheckError(what + ' 를 읽을 수 없음: ' + file); }
}
function readText(file, what) { return readBytes(file, what).toString('utf8'); }
function lines(text) { return text.split(/\r?\n/).map((s) => s.trim()).filter((s) => s && s[0] !== '#'); }
function needReason(flag, reason, line) {
  if (!isReason(reason)) throw new CheckError(flag + ' 의 사유가 "' + reason + '" 뿐임. 왜 남겨도 되는지 적고(예: 광고 조회라 목업에 필요 없음) 같은 명령을 다시 실행함: ' + line.trim());
}
// 면제 파일: 줄마다 <낱말><탭><사유>. 사유가 비거나 "없음" 뿐이면 인자 오류
function parseForbidAllow(text) {
  return text.split(/\r?\n/).filter((s) => s.trim() && s.trim()[0] !== '#').map((s) => {
    const tab = s.indexOf('\t');
    const term = (tab < 0 ? s : s.slice(0, tab)).trim();
    const reason = tab < 0 ? '' : s.slice(tab + 1).trim();
    if (!term || !reason) throw new CheckError('--forbid-allow 줄에 낱말과 탭, 사유가 필요함: ' + s.trim());
    needReason('--forbid-allow', reason, s);
    return { term, reason };
  });
}
// --allow 의 종류마다 값의 꼴. api 는 녹화 밖 API 의 이름(missName)과 같게 다듬음
const ALLOW_KINDS = {
  api: (v) => {
    const m = /^([A-Za-z]+)\s+(\/[^?#]*)(?:\?([^#]*))?$/.exec(v);
    return m ? m[1].toUpperCase() + ' ' + decodePath(m[2]) + (m[3] ? '?' + rt.sortQuery(m[3]) : '') : null;
  },
  console: (v) => v,
  storage: (v) => v
};
function decodePath(p) { try { return decodeURIComponent(p); } catch (e) { return p; } }
// 면제 파일: 줄마다 <종류><탭><값><탭><사유>
export function parseAllow(text) {
  return text.split(/\r?\n/).filter((s) => s.trim() && s.trim()[0] !== '#').map((s) => {
    const parts = s.split('\t').map((x) => x.trim());
    const kind = parts[0];
    const reason = parts.slice(2).join(' ').trim();
    const known = Object.prototype.hasOwnProperty.call(ALLOW_KINDS, kind);
    const value = known && parts[1] && parts[1] !== '*' ? ALLOW_KINDS[kind](parts[1]) : null;
    if (!value || !reason) {
      throw new CheckError('--allow 줄은 <종류><탭><값><탭><사유>. 종류는 api(값은 GET /api/x 꼴), console, storage. ' +
        '값은 모두 면제하는 * 일 수 없음: ' + s.trim());
    }
    needReason('--allow', reason, s);
    return { kind, value, reason, items: [] };
  });
}
// 면제 줄 가운데 맞는 것에 item 을 적고 면제되는지 돌려줌
function isAllowed(o, kind, item, test) {
  const hits = o.allowList.filter((a) => a.kind === kind && test(a.value));
  hits.forEach((a) => { if (a.items.indexOf(item) < 0) a.items.push(item); });
  return hits.length > 0;
}
// 쓰기 전에 봄. 실패 보고도 이 확인을 거친 뒤에만 씀
function guardOutputs(o) {
  const inputs = [{ flag: '단일 HTML', file: o.file }, { flag: '--mock', file: o.mock }, { flag: '--forbid', file: o.forbid },
    { flag: '--forbid-allow', file: o.forbidAllow }, { flag: '--allow', file: o.allow }, { flag: '--states', file: o.states }, { flag: '--compare-dir', file: o.compareDir }];
  const why = outputConflict([{ flag: '--json', file: o.json, isOwn: isToolReport }, { flag: '--shots', file: o.shots }], inputs, o.compareDir);
  if (why) throw new CheckError(why);
}
function readMock(file) {
  if (!file) return null;
  let mock;
  try { mock = readMockTable(file); } catch (e) { throw new CheckError(e.message); }
  if (!mock.routes.length) process.stderr.write('경고: 응답 표의 경로가 0개임: ' + file + '\n');
  return mock;
}
// 단일 HTML 은 한 번만 읽음. 정적 검사, 해시, 브라우저가 여는 사본이 모두 이 바이트를 씀
function loadInputs(o) {
  const bytes = readBytes(o.file, '단일 HTML');
  const terms = o.forbid ? lines(readText(o.forbid, '금지어 파일')) : null;
  const allow = o.forbidAllow ? parseForbidAllow(readText(o.forbidAllow, '면제 파일')) : null;
  const allowList = o.allow ? parseAllow(readText(o.allow, '면제 파일(--allow)')) : [];
  const states = o.states ? lines(readText(o.states, '상태 목록 파일')) : null;
  const mock = readMock(o.mock);
  if (o.compareDir && !isDir(o.compareDir)) throw new CheckError('--compare-dir 폴더가 없음: ' + o.compareDir);
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  return { bytes, html: bytes.toString('utf8'), terms, allow, allowList, states, mock, sha256 };
}

// ---------- 단일 HTML 블록 ----------

function decodeEntities(s) {
  return String(s).replace(/&(amp|quot|lt|gt|#39|apos);/g, (m, n) =>
    ({ amp: '&', quot: '"', lt: '<', gt: '>', '#39': "'", apos: "'" })[n]);
}
function attrOf(attrs, name) {
  const m = new RegExp('\\s' + name + '\\s*=\\s*"([^"]*)"', 'i').exec(attrs);
  return m ? decodeEntities(m[1]) : null;
}
// 바깥 블록(디자인, 자원, 런타임, 설정, VFS, 페이지 틀)을 나눔. 블록 안에는 꺾쇠 여는 글자가 없어 겹치지 않음
function parseSingle(html) {
  const out = { design: [], assets: [], runtime: null, config: null, files: [], pages: [], others: [] };
  const re = /<(style|script)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = re.exec(html))) classifyBlock(out, m);
  out.bootLast = /<script>\s*__mock\.boot\(\)\s*<\/script>\s*$/.test(html);
  return out;
}
function classifyBlock(out, m) {
  const b = { tag: m[1].toLowerCase(), attrs: m[2], text: m[3], start: m.index, end: m.index + m[0].length };
  b.innerStart = b.start + m[0].indexOf('>') + 1;
  b.innerEnd = b.innerStart + m[3].length;
  b.src = attrOf(b.attrs, 'data-src');
  b.path = attrOf(b.attrs, 'data-path');
  b.enc = attrOf(b.attrs, 'data-enc');
  const role = attrOf(b.attrs, 'data-role');
  const type = attrOf(b.attrs, 'type');
  if (b.tag === 'style') {
    if (role === 'mock-assets') out.assets.push(b);
    else (b.src !== null && !role ? out.design : out.others).push(b);
  } else if (role === 'mock-runtime') out.runtime = b;
  else if (attrOf(b.attrs, 'id') === 'mock-config') out.config = b;
  else if (type === 'text/x-mock-file') out.files.push(b);
  else if (type === 'text/x-mock-page') out.pages.push(b);
  else out.others.push(b);
}
function readConfig(parsed) {
  if (!parsed.config) return null;
  try { return JSON.parse(rt.unescapeText(parsed.config.text)); } catch (e) { return null; }
}

// ---------- 녹화가 모자란 곳 ----------

// 녹화한 문서의 경로가 어느 페이지인지. 앞에 붙은 배포 경로는 봐주고, 서버가 떼고 내주는 .html 과 index.html 도 맞춰 봄.
// 여럿이면 이름이 긴 쪽. 없으면 null
function pageOfDocument(pathname, pages) {
  let doc = pathname;
  try { doc = decodeURIComponent(pathname); } catch (e) { /* 풀 수 없는 경로는 적힌 그대로 */ }
  const fits = (name) => ('/' + doc.replace(/^\//, '')).endsWith('/' + name);
  const hits = pages.map((p) => ({ p, name: [p, p.replace(/(^|\/)index\.html?$/i, '$1'), p.replace(/\.html?$/i, '')].find(fits) })).filter((x) => x.name !== undefined);
  return hits.length ? hits.sort((a, b) => b.name.length - a.name.length)[0].p : null;
}
// har-to-mock 이 응답 표에 적은 것과, 단일 파일의 페이지 가운데 녹화 때 열지 않은 것. 원본 폴더판도 같은 응답 표로 답해 화면 비교로는
// 드러나지 않으므로 따로 알림. 종료 코드는 바꾸지 않음. 어느 페이지에도 안 맞는 문서는 서버가 주소를 바꾼 진입 페이지로 봄
function recordingOf(mock, cfg) {
  const rec = mock && mock.source && mock.source.recording;
  if (!rec || !cfg || !cfg.pages) return null;
  const pages = Object.keys(cfg.pages);
  const docs = rec.documents || [];
  const opened = new Set(docs.map((d) => pageOfDocument(String(d.path), pages) || cfg.entry));
  return { documents: docs.length, pages: pages.length, pagesNotRecorded: pages.filter((p) => !opened.has(p)), gaps: rec.gaps || [], startedByReload: Boolean(rec.startedByReload) };
}

// ---------- 정적 검사 ----------

function stripCode(markup) {
  return markup.replace(/<(script|style)\b([^>]*)>[\s\S]*?<\/\1\s*>/gi, '<$1$2>').replace(/<!--[\s\S]*?-->/g, '');
}
function refValues(attr, value) {
  if (attr !== 'srcset') return [value];
  return value.split(',').map((s) => s.trim().split(/\s+/)[0]).filter(Boolean);
}
// 마크업의 src, href, srcset, poster, data 속성 가운데 파일 밖을 가리키는 것. a, area 의 상대 주소는 이동이라 뺌.
// 빌드가 --external keep-links 로 남긴 바깥 링크는 누를 때만 열리므로 link: true 로 따로 셈
function markupOutside(markup, where) {
  const out = [];
  const attrRe = /\s(src|href|srcset|poster|data)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  stripCode(markup).replace(/<([a-zA-Z][\w:-]*)\b([^>]*)>/g, (m, tag, attrs) => {
    attrs.replace(attrRe, (x, name, v1, v2, v3) => {
      const attr = name.toLowerCase();
      refValues(attr, decodeEntities(v1 !== undefined ? v1 : v2 !== undefined ? v2 : v3)).forEach((v) => {
        const t = tag.toLowerCase();
        if (isOutsideRef(t, v)) out.push({ where, ref: t + '[' + attr + ']=' + v, link: Boolean(NAV_TAGS[t]) && attr === 'href' && /^\s*https?:\/\//i.test(v) });
      });
      return x;
    });
    return m;
  });
  return out;
}
function isOutsideRef(tag, v) {
  if (!v.trim() || INSIDE_RE.test(v)) return false;
  if (OUTSIDE_RE.test(v)) return true;
  return !NAV_TAGS[tag];
}
function cssUrls(text) {
  const out = [];
  rt.mapCssUrls(text, (ref) => { out.push(ref.trim()); return null; });
  return out;
}
function cssOutside(blocks, where) {
  const out = [];
  blocks.forEach((b) => {
    cssUrls(b.text).forEach((u) => { if (u && !/^(data:|#|blob:)/i.test(u)) out.push({ where: where + ' ' + b.src, ref: 'url(' + u + ')' }); });
    cssImports(b.text).forEach((m) => { if (m.ref && !/^data:/i.test(m.ref)) out.push({ where: where + ' ' + b.src, ref: '@import ' + m.ref }); });
  });
  return out;
}
function listResult(items) { return { ok: items.length === 0, count: items.length, items: items.slice(0, 20) }; }

function checkSingleFile(c) {
  const p = c.p;
  let items = markupOutside(c.html, '바깥 마크업');
  p.pages.forEach((b) => { items = items.concat(markupOutside(rt.unescapeText(b.text), '페이지 ' + b.path)); });
  items = items.concat(cssOutside(p.design, '디자인 블록'), cssOutside(p.assets, '자원 블록'));
  const refs = items.filter((x) => !x.link).map((x) => ({ where: x.where, ref: x.ref }));
  return Object.assign(listResult(refs), { links: items.length - refs.length });
}
function checkSize(c) {
  const limit = c.opts.maxMb * 1024 * 1024;
  return { ok: c.bytes <= limit, bytes: c.bytes, maxMb: c.opts.maxMb };
}
// 디자인 CSS 가 없는 사이트의 단일 파일. 설정이 없거나 깨졌거나 한 페이지라도 디자인 블록을 부르면 아님
function hasNoDesign(p) {
  const cfg = readConfig(p);
  const pages = cfg && cfg.pages && typeof cfg.pages === 'object' ? Object.keys(cfg.pages).map((k) => cfg.pages[k]) : [];
  return p.design.length === 0 && pages.length > 0 && pages.every((x) => x && Array.isArray(x.css) && x.css.length === 0);
}
function checkDesignBlocks(c) {
  const d = c.p.design;
  if (hasNoDesign(c.p)) return { ok: true, count: 0, srcs: [], misplaced: [], warning: NO_DESIGN };
  const rtStart = c.p.runtime ? c.p.runtime.start : Infinity;
  const misplaced = d.filter((b) => b.end > rtStart || !b.src).map((b) => b.src);
  return { ok: d.length > 0 && misplaced.length === 0, count: d.length, srcs: d.map((b) => b.src), misplaced };
}
function checkNoDataUri(c) {
  const items = [];
  c.p.design.forEach((b) => cssUrls(b.text).forEach((u) => { if (/^data:/i.test(u)) items.push({ where: b.src, ref: u.slice(0, 40) }); }));
  return listResult(items);
}
function checkNoAssetUrl(c) {
  const items = [];
  c.p.design.forEach((b) => cssUrls(b.text).forEach((u) => { if (u && !/^(data:|#)/i.test(u)) items.push({ where: b.src, ref: u }); }));
  return listResult(items);
}
function checkRuntime(c) {
  const r = c.p.runtime;
  const reasons = [];
  if (!r) reasons.push('런타임 블록 없음');
  else if (r.text.indexOf('__mock') < 0 || r.text.length < 1000) reasons.push('런타임 블록 내용이 런타임이 아님');
  if (r && c.p.config && c.p.config.start < r.start) reasons.push('설정 블록이 런타임보다 앞');
  if (!c.p.bootLast) reasons.push('파일 끝 부트 호출 없음');
  return { ok: reasons.length === 0, reasons };
}
function configReasons(cfg, p) {
  const r = [];
  if (!cfg || typeof cfg !== 'object') return ['설정 블록 없음 또는 JSON 오류'];
  if (cfg.version !== 1) r.push('version 이 1 이 아님');
  const pages = cfg.pages && typeof cfg.pages === 'object' ? Object.keys(cfg.pages) : [];
  if (!pages.length) r.push('pages 비어 있음');
  if (pages.indexOf(cfg.entry) < 0) r.push('entry 가 pages 에 없음: ' + cfg.entry);
  const tpl = p.pages.map((b) => b.path);
  const css = p.design.map((b) => b.src);
  pages.forEach((k) => {
    if (tpl.indexOf(k) < 0) r.push('페이지 틀 없음: ' + k);
    // css 항목은 경로 글이거나 media, alternate 가 있는 {src}
    ((cfg.pages[k] && cfg.pages[k].css) || []).map((s) => (s && s.src) || s).forEach((s) => { if (css.indexOf(s) < 0) r.push('디자인 블록 없음: ' + s); });
  });
  if (cfg.mock && !Array.isArray(cfg.mock.routes)) r.push('mock.routes 가 배열이 아님');
  return r.concat(storageReasons(cfg.storage));
}
// storage 는 없거나 {"local":{키:글},"session":{키:글}}
function storageReasons(st) {
  if (st === undefined || st === null) return [];
  if (typeof st !== 'object' || Array.isArray(st)) return ['storage 가 객체가 아님'];
  return Object.keys(st).map((area) => {
    const v = st[area];
    if (area !== 'local' && area !== 'session') return 'storage 에 모르는 키: ' + area;
    const ok = v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).every((k) => typeof v[k] === 'string');
    return ok ? null : 'storage.' + area + ' 는 값이 글인 객체여야 함';
  }).filter(Boolean);
}
function checkConfig(c) {
  const reasons = configReasons(readConfig(c.p), c.p);
  return { ok: reasons.length === 0, reasons: reasons.slice(0, 20) };
}
// 설정 블록을 응답 표(mock)와 나머지(config)로 나눔. 응답 표의 base64 본문은 비움. JSON 이 깨지면 통째로 config
function configParts(b) {
  const cfg = readConfig({ config: b });
  if (!cfg) return [['config', rt.unescapeText(b.text)]];
  const mock = cfg.mock;
  ((mock && mock.routes) || []).forEach((r) => (r.seq || []).forEach((e) => { if (e.enc === 'base64') e.body = ''; }));
  delete cfg.mock;
  return [['mock', JSON.stringify(mock === undefined ? null : mock)], ['config', JSON.stringify(cfg)]];
}
function vfsWhere(b) { return /\.(m?js|cjs)$/i.test(b.path || '') ? 'vfs-script' : 'vfs-other'; }
function blockParts(p) {
  const parts = [];
  const add = (list, where) => list.forEach((b) => parts.push({ b, where }));
  add(p.design, 'design');
  add(p.assets, 'assets');
  add(p.pages, 'page');
  p.files.forEach((b) => parts.push({ b, where: vfsWhere(b), skip: b.enc === 'base64' }));
  if (p.config) parts.push({ b: p.config, where: 'config', cfg: true });
  return parts.sort((x, y) => x.b.innerStart - y.b.innerStart);
}
// 훑을 글을 자리별로 나눔. base64 VFS 블록, 응답 표 base64 본문, data: base64 내용은 훑지 않음
function scanRegions(html, p) {
  const out = [];
  let rest = '';
  let at = 0;
  const push = (where, text) => out.push([where, rt.unescapeText(text.replace(DATA_B64_RE, 'data:')).toLowerCase()]);
  blockParts(p).forEach((x) => {
    rest += html.slice(at, x.b.innerStart);
    at = x.b.innerEnd;
    if (x.cfg) configParts(x.b).forEach((c) => push(c[0], c[1]));
    else if (!x.skip) push(x.where, x.b.text);
  });
  push('other', rest + html.slice(at));
  return out;
}
const ALLOW_WHERE = { 'vfs-script': 1, mock: 1 };
function termWhere(regions, term) {
  const t = term.toLowerCase();
  const where = [];
  regions.forEach((r) => { if (r[1].indexOf(t) >= 0 && where.indexOf(r[0]) < 0) where.push(r[0]); });
  return where;
}
function allowReason(allow, term) {
  const hit = (allow || []).find((a) => a.term.toLowerCase() === term.toLowerCase());
  return hit ? hit.reason : null;
}
function checkForbidden(c) {
  const terms = c.opts.forbidTerms;
  if (!terms) return { ok: true, skipped: '금지어 파일을 주지 않음' };
  const regions = scanRegions(c.html, c.p);
  const items = [];
  const allowed = [];
  terms.forEach((term) => {
    const where = termWhere(regions, term);
    if (!where.length) return;
    const reason = allowReason(c.opts.forbidAllow, term);
    if (reason && where.every((w) => ALLOW_WHERE[w])) allowed.push({ term, reason, where });
    else items.push({ term, where });
  });
  return { ok: items.length === 0, terms: terms.length, found: items.map((x) => x.term), items, allowed };
}
const STATIC = [
  ['single-file', checkSingleFile], ['size', checkSize], ['design-blocks', checkDesignBlocks],
  ['design-no-data-uri', checkNoDataUri], ['design-no-asset-url', checkNoAssetUrl],
  ['runtime-present', checkRuntime], ['config-valid', checkConfig], ['forbidden-terms', checkForbidden]
];
export function runStatic(html, opts) {
  const p = parseSingle(html);
  const c = { html, p, bytes: Buffer.byteLength(html), opts: Object.assign({ maxMb: 60, forbidTerms: null, forbidAllow: null }, opts) };
  const checks = STATIC.map((s) => Object.assign({ name: s[0] }, s[1](c)));
  return { checks, pass: checks.filter((x) => x.ok).length, fail: checks.filter((x) => !x.ok).length, parsed: p };
}

// ---------- playwright 와 브라우저 찾기 ----------

function isFile(p) { try { return fs.statSync(p).isFile(); } catch (e) { return false; } }
function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } }
// playwright 는 자기 engines 보다 낮은 Node 에서 불러오면 process.exit 로 이 검사까지 끝냄. 그래서 불러오기 전에 그 모듈의 package.json 으로 봄.
// 모자라면 사유, 쓸 수 있거나 요구하는 판을 모르면 null
function nodeTooOld(file) {
  const old = nodeNeeded(file);
  return old && 'playwright ' + old.version + ' 에는 Node ' + old.need + ' 이상이 필요함(지금 ' + process.versions.node + '): ' + file;
}
// seen: 찾아본 이름과 경로(searched), 찾았으나 Node 가 모자라 불러오지 않은 것(refused)
function loadPw(req, id, reason, seen) {
  seen.searched.push(id);
  let file;
  try { file = req.resolve(id); } catch (e) { return null; }
  const text = nodeTooOld(file);
  if (text) { seen.refused.push({ reason, text }); return null; }
  try {
    const mod = req(file);
    return mod && mod.chromium && mod.chromium.launch ? Object.assign({ mod, path: file, reason }, seen) : null;
  } catch (e) { return null; }
}
// npm i -g 가 넣는 폴더. 지금 폴더의 .npmrc 를 따르지 않게 홈에서 부르고, npm 이 새 판을 물으러 네트워크에 나가지 않게 함. 못 찾으면 null.
// NoDefaultCurrentDirectoryInExePath 는 Windows 의 cmd.exe 가 홈에 놓인 npm.cmd 를 먼저 잡지 않게 함
// Codex 의 Linux 샌드박스에서는 node 프로그램(npm)이 Node 의 pipe 에 쓴 출력이 사라지고, stdin 이 pipe 면 EPERM 이 난다. 그래서
// npm 은 셸의 pipe 에 쓰고, 셸의 printf 가 넘겨준다. 첫 줄은 npm 의 PID: 시간 제한은 셸만 끝내므로 npm 은 여기서 끝낸다.
export function npmGlobalRoot() {
  const opts = { encoding: 'utf8', cwd: os.homedir(), timeout: 20000, windowsHide: true,
    env: Object.assign({}, process.env, { npm_config_update_notifier: 'false', NoDefaultCurrentDirectoryInExePath: '1' }) };
  const win = process.platform === 'win32';
  const r = win ? spawnSync('npm.cmd root -g', Object.assign({ shell: true }, opts))
    : spawnSync('exec 3>&1; r=$(/bin/sh -c \'echo $$ >&3; exec npm root -g 3>&-\') && printf "%s\\n" "$r"', Object.assign({ shell: true, stdio: ['ignore', 'pipe', 'ignore'] }, opts));
  const out = String(r.stdout || '');
  if (!win && r.status === null && parseInt(out, 10) > 0) try { process.kill(parseInt(out, 10)); } catch (e) { /* 이미 끝남 */ }
  const p = (win ? out : out.slice(out.indexOf('\n') + 1)).trim();
  return r.status === 0 && path.isAbsolute(p) ? p : null;
}
// 순서: --playwright, SINGLE_MOCKUP_PLAYWRIGHT, 작업 폴더에서 위로(그리고 NODE_PATH) playwright, playwright-core, @playwright/test,
// 끝으로 전역 npm 폴더의 같은 이름들. o.globalRoot 는 시험이 줌
export function findPlaywright(o) {
  const seen = { searched: [], refused: [] };
  const req = createRequire(path.join(path.resolve(o.cwd || process.cwd()), '__check-single__.js'));
  const tries = [[o.arg, 'arg'], [o.env, 'env']].filter((x) => x[0]);
  for (const t of tries) {
    const r = loadPw(req, path.resolve(t[0]), t[1], seen);
    if (r) return r;
  }
  const byName = (from, how) => PW_NAMES.reduce((hit, n) => hit || loadPw(from, n, how + n, seen), null);
  const near = byName(req, 'module:');
  if (near) return near;
  const root = (o.globalRoot || npmGlobalRoot)();
  if (root) seen.searched.push(root);
  const far = root && byName(createRequire(path.join(path.dirname(root), '__check-single__.js')), 'npm-global:');
  if (far) return far;
  const reason = seen.refused.length ? seen.refused[0].text : 'playwright 를 못 찾음(--playwright, SINGLE_MOCKUP_PLAYWRIGHT, 작업 폴더와 NODE_PATH 와 ' +
    '전역 npm 폴더의 ' + PW_NAMES.join(', ') + '). 설치: npm i -g playwright(1.64 는 Node 20 이상)';
  return Object.assign({ mod: null, path: null, reason }, seen);
}
const FULL_DIR = 'chromium-';
const SHELL_DIR = 'chromium_headless_shell-';
function exeIn(dir, rels) { return rels.map((r) => path.join(dir, r)).find(isFile) || null; }
function latestIn(root, prefix, rels) {
  let names;
  try { names = fs.readdirSync(root); } catch (e) { return null; }
  const found = names.filter((n) => n.indexOf(prefix) === 0 && /^\d+$/.test(n.slice(prefix.length)))
    .map((dir) => ({ dir, prefix, num: Number(dir.slice(prefix.length)), path: exeIn(path.join(root, dir), rels) })).filter((x) => x.path);
  return found.sort((a, b) => b.num - a.num)[0] || null;
}
// playwright 의 기본 전체판과 같은 번호의 headless shell. playwright 도 화면 없이 띄울 때 이것을 씀.
// 전체판은 화면 세션이 없는 macOS(SSH)에서 1~2초 만에 끝나고, Windows 에서는 빈 암호 로그온을 해 봄(launchSeeded)
function shellBeside(full) {
  const m = /^(.*[\\/])chromium-(\d+)[\\/]/.exec(full || '');
  return m && exeIn(m[1] + SHELL_DIR + m[2], SHELL_REL);
}
// PLAYWRIGHT_BROWSERS_PATH 가 없을 때 playwright 가 브라우저를 받아 두는 폴더. platform 과 vars(환경 변수)는 시험이 줌
function defaultBrowsers(o) {
  const platform = o.platform || process.platform;
  const vars = o.vars || process.env;
  const home = o.home || os.homedir();
  const cache = platform === 'win32' ? vars.LOCALAPPDATA || path.join(home, 'AppData', 'Local')
    : platform === 'darwin' ? path.join(home, 'Library', 'Caches') : vars.XDG_CACHE_HOME || path.join(home, '.cache');
  return path.join(cache, 'ms-playwright');
}
// 순서: --chromium, SINGLE_MOCKUP_CHROMIUM, playwright 기본 판의 headless shell, 기본 판의 전체판.
// 기본 판이 없으면 브라우저 폴더 안 가장 큰 번호(같은 번호면 headless shell)
export function findChromium(o) {
  const searched = [];
  for (const [p, reason] of [[o.arg, 'arg'], [o.env, 'env'], [shellBeside(o.defaultPath), 'playwright-headless-shell'], [o.defaultPath, 'playwright-default']]) {
    if (!p) continue;
    searched.push(p);
    if (isFile(p)) return { path: p, reason, searched };
  }
  const root = o.browsersPath || defaultBrowsers(o);
  searched.push(root);
  const hit = [latestIn(root, SHELL_DIR, SHELL_REL), latestIn(root, FULL_DIR, CHROME_REL)].filter(Boolean).sort((a, b) => b.num - a.num)[0];
  if (!hit) return { path: null, reason: '브라우저 실행 파일을 못 찾음(' + root + ' 안 chromium-*, chromium_headless_shell-* 없음)', searched };
  return { path: hit.path, reason: hit.prefix === FULL_DIR ? 'fallback-latest' : 'fallback-headless-shell',
    note: '기대 판 ' + (o.defaultPath || '(모름)') + ' 없음. ' + hit.dir + ' 로 대체', searched };
}
function defaultChromium(mod) {
  try { return mod.chromium.executablePath() || null; } catch (e) { return null; }
}

// ---------- PNG 와 화소 비교 ----------

const CHANNELS = { 0: 1, 2: 3, 4: 2, 6: 4 };
function pngChunks(buf) {
  if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47) throw new Error('PNG 가 아님');
  const idat = [];
  let hdr = null;
  for (let pos = 8; pos + 8 <= buf.length;) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') hdr = { w: data.readUInt32BE(0), h: data.readUInt32BE(4), depth: data[8], color: data[9], interlace: data[12] };
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  return { hdr, idat };
}
function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}
function predict(f, a, b, c) {
  if (f === 0) return 0;
  if (f === 1) return a;
  if (f === 2) return b;
  if (f === 3) return (a + b) >> 1;
  if (f === 4) return paeth(a, b, c);
  throw new Error('PNG 필터 종류 오류: ' + f);
}
function unfilter(raw, w, h, bpp) {
  const stride = w * bpp;
  const out = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const row = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[row + x - bpp] : 0;
      const b = y ? out[row - stride + x] : 0;
      const c = x >= bpp && y ? out[row - stride + x - bpp] : 0;
      out[row + x] = (raw[src + x] + predict(f, a, b, c)) & 255;
    }
  }
  return out;
}
function toRgba(px, n, ch) {
  if (ch === 4) return px;
  const out = Buffer.alloc(n * 4);
  for (let i = 0; i < n; i++) {
    const s = i * ch;
    out[i * 4] = px[s];
    out[i * 4 + 1] = ch >= 3 ? px[s + 1] : px[s];
    out[i * 4 + 2] = ch >= 3 ? px[s + 2] : px[s];
    out[i * 4 + 3] = ch === 2 ? px[s + 1] : 255;
  }
  return out;
}
// 8비트, 비인터레이스, 회색, 회색+알파, RGB, RGBA 만 풂. 결과는 RGBA
export function decodePng(buf) {
  const { hdr, idat } = pngChunks(buf);
  const ch = hdr && CHANNELS[hdr.color];
  if (!ch || hdr.depth !== 8 || hdr.interlace !== 0) throw new Error('지원하지 않는 PNG 형식');
  const raw = zlib.inflateSync(Buffer.concat(idat));
  return { w: hdr.w, h: hdr.h, rgba: toRgba(unfilter(raw, hdr.w, hdr.h, ch), hdr.w * hdr.h, ch) };
}
// 화면 전체가 한 색인지
export function isFlat(png) { return png.rgba.subarray(4).equals(png.rgba.subarray(0, png.rgba.length - 4)); }
function samePixel(a, b, x, y, tol) {
  if (x >= a.w || y >= a.h || x >= b.w || y >= b.h) return false;
  const i = (y * a.w + x) * 4;
  const j = (y * b.w + x) * 4;
  for (let k = 0; k < 4; k++) if (Math.abs(a.rgba[i + k] - b.rgba[j + k]) > tol) return false;
  return true;
}
// 다른 화소 비율. 크기가 다르면 겹치지 않는 자리도 다름으로 셈
export function diffRatio(a, b, tol) {
  const w = Math.max(a.w, b.w);
  const h = Math.max(a.h, b.h);
  let diff = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!samePixel(a, b, x, y, tol)) diff++;
  return w * h ? diff / (w * h) : 0;
}

// ---------- 원본 폴더용 http 서버(응답 표로 API 를 답함) ----------

function serverState(dir, mock) {
  return { dir: path.resolve(dir), errors: [], table: rt.routeTable(mock), cursor: Object.create(null), prefixes: rt.apiPrefixesOf(mock) };
}
// 단일판과 같은 규칙으로 응답 표에서 답할 경로. 없으면 null
function findAnswer(st, method, u, origin) {
  const hit = rt.lookupRoute(st.table, method, u.pathname, u.search, origin);
  return hit && hit.route;
}
// 그 경로의 다음 답(폴링 순서가 여기서 움직임)
function takeAnswer(st, r) {
  const n = st.cursor[r.id] || 0;
  st.cursor[r.id] = n + 1;
  const e = r.seq[Math.min(n, r.seq.length - 1)] || {};
  const headers = {};
  Object.keys(e.headers || {}).forEach((h) => { if (!DROP_HEADERS[h.toLowerCase()]) headers[h] = rt.wireHeader(e.headers[h]); });
  return { status: e.status === undefined ? 200 : e.status, statusText: rt.statusTextOf(e), headers, body: Buffer.from(e.body || '', e.enc === 'base64' ? 'base64' : 'utf8') };
}
function answerRoute(st, r, res) {
  const a = takeAnswer(st, r);
  if (a.status === 0) { res.destroy(); return; } // 녹화된 네트워크 실패
  res.writeHead(a.status, a.statusText, a.headers);
  res.end(a.body);
}
// 빌드와 같은 규칙으로 정한 charset. 알 수 없으면 붙이지 않고 브라우저에 맡김
function htmlType(buf) {
  let charset;
  try { charset = decodeText(buf, 'html', null).charset; } catch (e) { charset = null; }
  return 'text/html' + (charset ? '; charset=' + charset : '');
}
function serveFile(st, pathname, res) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch (e) { rel = pathname; }
  let file = path.join(st.dir, rel);
  if (file !== st.dir && file.indexOf(st.dir + path.sep) !== 0) { res.writeHead(403); res.end(); return; }
  if (isDir(file)) file = path.join(file, 'index.html');
  if (!isFile(file)) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('없음'); return; }
  const ext = path.extname(file).slice(1).toLowerCase();
  const buf = fs.readFileSync(file);
  res.writeHead(200, { 'content-type': MIME[ext] === MIME.html ? htmlType(buf) : MIME[ext] || 'application/octet-stream' });
  res.end(buf);
}
// 새 페이지를 여는 조회인지. 앱이 fetch, XHR 로 읽는 HTML 조각(sec-fetch-dest: empty)은 아님
function opensPage(method, u, req) {
  return method === 'GET' && /(\.html?|\/)$/i.test(u.pathname) && req.headers['sec-fetch-dest'] !== 'empty';
}
// 녹화 안 한 API 는 연결을 끊음. 단일판(file://)에서 같은 요청이 네트워크 실패가 되는 것과 실패 뜻을 맞춤.
// 녹화 순서는 페이지 파일을 내줄 때만 되돌림. / 로 끝나는 API 가 순서를 되돌리면 단일판과 답이 달라짐
function serve(st, u, req, res) {
  const method = String(req.method || 'GET').toUpperCase();
  const r = findAnswer(st, method, u, st.table.pageOrigin);
  if (r) { answerRoute(st, r, res); return; }
  if (rt.classifyMiss(u.pathname, st.prefixes) === 'api') { req.socket.destroy(); return; }
  if (opensPage(method, u, req)) st.cursor = Object.create(null);
  serveFile(st, u.pathname, res);
}
function plainAnswer(res, status, text) {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
  res.end(text);
}
// 요청 하나의 예외가 검사 전체를 죽이지 않게 함
function handle(st, req, res) {
  let u;
  try { u = new URL(req.url, 'http://127.0.0.1'); } catch (e) { plainAnswer(res, 400, '잘못된 주소'); return; }
  try { serve(st, u, req, res); } catch (e) {
    st.errors.push(req.method + ' ' + req.url + ': ' + errText(e));
    if (res.headersSent) res.destroy();
    else plainAnswer(res, 500, '검사 서버 오류');
  }
}
export function startServer(dir, mock) {
  const st = serverState(dir, mock);
  const server = http.createServer((req, res) => { req.resume(); handle(st, req, res); });
  const close = () => new Promise((resolve) => {
    if (server.closeAllConnections) server.closeAllConnections();
    server.close(() => resolve());
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ url: 'http://127.0.0.1:' + server.address().port + '/', close, state: st }));
  });
}

// ---------- 브라우저: 공통 ----------

function delay(ms) { return new Promise((r) => setTimeout(r, ms)); }
function errText(e) { return String((e && e.message) || e).split('\n')[0]; }
// 이름은 playwright 의 시간 초과 오류와 같음
class LimitError extends Error {
  constructor(msg) { super(msg); this.name = 'TimeoutError'; }
}
function isTimeout(e) { return !!e && e.name === 'TimeoutError'; }
// work 를 ms 까지만 기다림. 페이지가 스크립트에 묶이면 evaluate 와 스크린샷은 스스로 끝나지 않음
function limited(work, ms, what) {
  let timer;
  const stop = new Promise((resolve, reject) => { timer = setTimeout(() => reject(new LimitError(what + ' ' + ms + 'ms 초과')), ms); });
  return Promise.race([work, stop]).finally(() => clearTimeout(timer));
}
function ask(page, o, fn, arg) { return limited(page.evaluate(fn, arg), o.timeoutMs, '페이지의 답'); }
function encPath(p) { return encodeURIComponent(String(p)).replace(/%2F/g, '/'); }
function stripHash(u) { return String(u).split('#')[0]; }
function ctxOpts(o) { return { viewport: o.vp, deviceScaleFactor: 1, acceptDownloads: false }; }
// 바깥으로 나가는 길을 막는 실행 인자. 닫힌 포트의 프록시로 보내고 검사 서버만 뺌. 요청 가로채기는 pagehide 때의
// sendBeacon 과 fetch keepalive, WebSocket 을 놓침. <-loopback> 이 뒤에 오면 검사 서버도 막힘.
// WebRTC 의 UDP(STUN)는 프록시를 타지 않으므로 따로 막음. 일반 Chromium 은 앞 이름만, headless shell 은 force- 이름만 받음
function blockArgs(server) {
  return ['--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=<-loopback>' + (server ? ';' + new URL(server.url).host : ''),
    '--webrtc-ip-handling-policy=disable_non_proxied_udp', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'];
}
// 단일판의 바깥 요청은 답 없이 끊음(받는 팀이 오프라인에서 여는 것과 같게)
async function blockOutward(ctx) {
  await ctx.route((u) => OUTWARD_RE.test(u.href), (route) => route.abort().catch(() => {}));
}
function isOutward(env, u) { return OUTWARD_RE.test(u) && !(env.server && new URL(u).host === new URL(env.server.url).host); }
function corsHeaders(headers, origin) {
  const out = {};
  Object.keys(headers).forEach((h) => { if (!/^access-control-/i.test(h)) out[h] = headers[h]; });
  if (!origin) return out;
  return Object.assign(out, { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true',
    'access-control-expose-headers': Object.keys(out).join(', ') });
}
// 원본판의 바깥 요청에 단일판과 같은 답을 줌: 응답 표의 답, 없으면 missStatus. 상태 0(녹화된 실패)은 끊음
async function answerOutward(env, route) {
  const req = route.request();
  const u = new URL(req.url());
  const r = findAnswer(env.table, req.method(), u, u.origin);
  const a = r ? takeAnswer(env.table, r) : { status: env.missStatus, headers: {}, body: '' }; // 상태 글은 playwright 가 상태 코드의 표준 글로 씀
  if (a.status === 0) return route.abort();
  Object.keys(a.headers).forEach((h) => { a.headers[h] = fulfillHeader(a.headers[h]); });
  return route.fulfill({ status: a.status, headers: corsHeaders(a.headers, req.headers().origin), body: a.body });
}
// fulfill 은 머리 값을 UTF-8 로 보내므로, 보낼 바이트가 나오는 글로 바꿈
function fulfillHeader(value) {
  const bytes = Buffer.from(value, 'latin1');
  const text = bytes.toString('utf8');
  return Buffer.from(text).equals(bytes) ? text : value;
}
// 종류마다 하나. single 과 orig 는 열 때마다 새로 만들어 두 판을 모두 첫 방문으로 견줌(첫 방문에만 뜨는 안내창이 원본끼리의
// 차이로 세어져 한도를 키우지 않게). edit 도 같음(안내창의 규칙을 고치면 다시 열 때 그 요소가 없음).
// origAgain 은 원본의 다시 방문, nav 는 저장소를 페이지 검사와 나누려고 따로 둠. walk 와 origWalk 는 walkTabs 가 만들고 닫음
const FRESH_KINDS = { single: 1, orig: 1, edit: 1 };
// 페이지 안에서 돎. 런타임은 저장소의 사본이 바로 앞 문서의 것인지 때로 가림. --clock 이 시계를 바꾸기 전에 진짜 시계를 남겨 줌
function keepRealClock() { window['__mp:clock'] = [performance.timeOrigin, Date.now.bind(Date)]; }
async function newContext(env, o, kind) {
  const orig = /^orig/.test(kind);
  const ctx = await env.browser.newContext(Object.assign(ctxOpts(o), orig ? { serviceWorkers: 'block' } : {}));
  if (kind === 'nav') ctx.on('page', (p) => env.navRecs.push(recordPage(p, newRecord())));
  if (!orig) {
    await blockOutward(ctx);
    if (o.clock) await ctx.addInitScript(keepRealClock);
    return ctx;
  }
  await ctx.route((u) => isOutward(env, u.href), (route) => answerOutward(env, route).catch(() => route.abort().catch(() => {})));
  if (env.origSeed.source) await ctx.addInitScript(env.origSeed.source);
  return ctx;
}
// 대상 하나의 전체 상한. 열기, --ready, 스크린샷이 저마다 상한까지 걸린 경우
function targetMs(o) { return 3 * o.timeoutMs + o.settleMaxMs + 2000; }
// 새 페이지에서 fn 을 상한까지만 돌리고 페이지를 닫음
async function withPage(env, kind, o, fn) {
  if (!env.ctx[kind]) env.ctx[kind] = await limited(newContext(env, o, kind), o.timeoutMs, '브라우저 컨텍스트 열기');
  try {
    const page = await limited(env.ctx[kind].newPage(), o.timeoutMs, '새 페이지 열기');
    return await limited(fn(page), targetMs(o), '대상 하나의 검사');
  } finally {
    await closePages(env, kind, o);
  }
}
// FRESH_KINDS 가 아닌 컨텍스트는 대상들이 함께 쓰므로 페이지만 닫음. 닫히지 않는 페이지가 있으면 컨텍스트를 버리고 다음에 새로 만듦
async function closePages(env, kind, o) {
  const ctx = env.ctx[kind];
  try {
    for (const p of ctx.pages()) await limited(p.close().catch(() => {}), o.timeoutMs, '페이지 닫기');
    if (!FRESH_KINDS[kind]) return;
    env.ctx[kind] = null;
    await limited(ctx.close().catch(() => {}), o.timeoutMs, '컨텍스트 닫기');
  } catch (e) {
    env.ctx[kind] = null;
    ctx.close().catch(() => {});
  }
}
// 페이지 하나의 실패로 남길 사유. 브라우저가 죽었으면 단계 전체의 오류
function failureOf(env, e) {
  if (!env.browser.isConnected()) throw e;
  return { reason: isTimeout(e) ? 'timeout' : 'error', error: errText(e) };
}
function newRecord() { return { outward: [], failed: [], aborted: [], errors: [] }; }
function recordPage(page, rec) {
  page.on('request', (r) => { if (OUTWARD_RE.test(r.url())) rec.outward.push(r.url()); });
  page.on('websocket', (ws) => rec.outward.push(ws.url()));
  page.on('requestfailed', (r) => {
    const t = (r.failure() || {}).errorText || '';
    (/ERR_ABORTED/.test(t) ? rec.aborted : rec.failed).push(r.url());
  });
  page.on('response', (r) => { if (r.status() >= 400) rec.failed.push(r.url()); });
  const addError = (text, url) => rec.errors.push({ text, url, at: page.url() });
  page.on('console', (m) => { if (m.type() === 'error') addError(m.text(), (m.location() || {}).url || ''); });
  page.on('pageerror', (e) => addError(errText(e), ''));
  return rec;
}
function snapshot(rec) {
  return { outward: rec.outward.slice(), failed: rec.failed.slice(), aborted: rec.aborted.slice(), errors: rec.errors.slice() };
}
function shot(page, o) { return limited(page.screenshot({ animations: 'disabled', caret: 'hide' }), o.timeoutMs, '스크린샷'); }
// 화면이 안정될 때까지 기다림. networkidle 과 글꼴 뒤 SETTLE_STEP_MS 마다 찍어 SETTLE_SAME 번 연속 같으면 멈춤.
// 상한은 --settle-max-ms. 원본과 단일판에 같은 규칙. 마지막 스크린샷을 돌려줌
async function settle(page, o) {
  const t0 = Date.now();
  const quiet = Math.min(o.timeoutMs, QUIET_MS);
  await page.waitForLoadState('networkidle', { timeout: quiet }).catch(() => {});
  await limited(page.evaluate(() => (document.fonts ? document.fonts.ready.then(() => 0) : 0)), quiet, '글꼴').catch(() => {});
  let prev = await shot(page, o);
  let same = 0;
  while (same < SETTLE_SAME && Date.now() - t0 < o.settleMaxMs) {
    await delay(SETTLE_STEP_MS);
    const cur = await shot(page, o);
    same = cur.equals(prev) ? same + 1 : 0;
    prev = cur;
  }
  return { ms: Date.now() - t0, stable: same >= SETTLE_SAME, raw: prev };
}
// 본 창이 옮긴 때. 옮기는 일을 시키기 전에 부름
function mainMoved(page, o) {
  return page.waitForEvent('framenavigated', { predicate: (frame) => frame === page.mainFrame(), timeout: o.timeoutMs });
}
// 이동 시작(goto 직전)부터 load 이벤트, 준비 선택자까지를 Node 쪽 실제 시계로 잼(--clock 과 무관)
// 준비 선택자는 새 문서로 옮긴 뒤부터 찾고(앞 문서에도 같은 것이 있을 수 있음), load 뒤 readyMs(기본 --timeout-ms)까지 기다림.
// 끝내 없으면 tm.readyMs 는 null.
// 이미 그 주소면 다시 읽음(goto 는 조각이 있는 같은 주소를 새로 읽지 않음)
async function gotoTimed(page, url, o, readyMs) {
  const tm = { loadMs: null, readyMs: null };
  const wait = readyMs || o.timeoutMs;
  if (o.clock) await limited(page.clock.install({ time: o.clock }), o.timeoutMs, '시계 넣기');
  const t0 = Date.now();
  page.once('load', () => { tm.loadMs = Date.now() - t0; });
  const ready = o.ready ? mainMoved(page, o).then(() => page.locator(o.ready).first().waitFor({ state: 'attached', timeout: o.timeoutMs + wait }))
    .then(() => { tm.readyMs = Date.now() - t0; }, () => {}) : Promise.resolve();
  const how = { waitUntil: 'load', timeout: o.timeoutMs };
  await (page.url() === new URL(url).href ? page.reload(how) : page.goto(url, how));
  if (tm.loadMs === null) tm.loadMs = Date.now() - t0;
  await limited(ready, wait, '--ready').catch(() => {});
  return tm;
}
async function heapOf(page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Performance.enable');
    const r = await cdp.send('Performance.getMetrics');
    const m = r.metrics.find((x) => x.name === 'JSHeapUsedSize');
    return m ? Math.round((m.value / 1048576) * 10) / 10 : null;
  } finally {
    await cdp.detach().catch(() => {});
  }
}
// 이동 중이라 못 읽으면 null. 멈춘 페이지는 그대로 시간 초과
async function pathNow(page, o) {
  try { return await ask(page, o, () => (window.__mock && window.__mock.page ? window.__mock.page.path : null)); } catch (e) {
    if (isTimeout(e)) throw e;
    return null;
  }
}
async function waitPath(page, want, o, ms) {
  const end = Date.now() + ms;
  let got = null;
  while (Date.now() < end && !page.isClosed()) {
    got = await pathNow(page, o);
    if (got === want) return got;
    await delay(100);
  }
  return got;
}
async function mustPath(page, want, o) {
  const got = await waitPath(page, want, o, Math.min(o.timeoutMs, 10000));
  if (got !== want) throw new Error('기대 페이지 ' + want + ', 실제 ' + got);
}

// ---------- 브라우저: 페이지 방문 ----------

function singleUrl(env, t) {
  const mp = t.page && t.page !== env.cfg.entry ? '__mp=' + encPath(t.page) : '';
  const q = [t.query, mp].filter(Boolean).join('&');
  return env.fileUrl + (q ? '?' + q : '') + (t.hash || '');
}
function originalUrl(env, t) {
  return env.origBase + encPath(t.page || env.cfg.entry || 'index.html') + (t.query ? '?' + t.query : '') + (t.hash || '');
}
// 페이지 안에서 돎. window.__mock 의 기록을 가상 루트 기준 절대 주소로 모아 돌려줌
function readMockInPage() {
  const m = window.__mock || {};
  const abs = (u) => { try { return new URL(u, m.vroot || location.href).href; } catch (e) { return String(u); } };
  // 소켓, 비콘 주소와 저장소 키는 앱이 적은 그대로
  const list = (xs) => (xs || []).map((x) => ({ kind: x.kind, method: x.method, area: x.area,
    url: /^(ws|beacon|storage)$/.test(x.kind) ? x.url : abs(x.url) }));
  const links = Array.prototype.map.call(document.querySelectorAll('a[href^="#/"]'), (a) => a.getAttribute('href'));
  return {
    path: m.page ? m.page.path : null, vroot: m.vroot || null, misses: list(m.misses), nativeMisses: list(m.nativeMisses),
    nearest: (m.nearest || []).map((x) => x.asked), stats: m.stats || {},
    hashLinks: links.filter((h, i) => links.indexOf(h) === i).slice(0, 5)
  };
}
// 페이지 안에서 돎. 요소 el 의 자리 r 이 조상에 오려지지 않고, 스크롤하면 보이는 곳에 있는지 보는 함수를 돌려줌
function reachableInPage() {
  const root = document.documentElement;
  const rectOf = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height });
  const cut = (a, b) => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) });
  // 화면 읽기 프로그램용 글은 1px 로 오려 둠
  const visible = (r) => r.right - r.left > 1 && r.bottom - r.top > 1;
  const scrollArea = (e, left, top) => rectOf(left - e.scrollLeft, top - e.scrollTop, e.scrollWidth, e.scrollHeight);
  // html 의 overflow 가 visible 이면 body 의 overflow 는 창의 것이 되어 body 는 오리지 않음
  const clips = (e, cs) => cs.overflow !== 'visible' && !/^(inline|contents)$/.test(cs.display) &&
    (e !== document.body || getComputedStyle(root).overflow !== 'visible');
  // e 를 오릴 수 있는 다음 조상. 절대 배치는 배치 기준만 따르고, 기준이 창이면 없음
  const holder = (e, cs) => {
    if (!/absolute|fixed/.test(cs.position)) return e.parentElement || e.getRootNode().host;
    return e.offsetParent && getComputedStyle(e.offsetParent).position !== 'static' ? e.offsetParent : null;
  };
  // 조상 e 가 오리고 남은 자리. 스크롤하는 조상이면 그 안쪽 어디든 조상 자리에서 보임
  const clipped = (r, e, cs) => {
    const box = e.getBoundingClientRect();
    if (!/auto|scroll/.test(cs.overflow)) return cut(r, box);
    return visible(cut(r, scrollArea(e, box.left, box.top))) ? box : rectOf(0, 0, 0, 0);
  };
  return (el, r) => {
    let area = scrollArea(document.scrollingElement || root, 0, 0);
    for (let e = el; visible(r) && e && e !== root;) {
      const cs = getComputedStyle(e);
      if (clips(e, cs)) r = clipped(r, e, cs);
      if (cs.position === 'fixed') area = rectOf(0, 0, innerWidth, innerHeight);
      e = holder(e, cs);
    }
    return visible(r) && visible(cut(r, area));
  };
}
// 페이지 안에서 돎. 스크롤하면 보이는 곳까지 글이나 그림, 입력 요소가 있는지. body 높이는 보지 않음(position: fixed 화면은 0).
// 다른 요소에 덮인 글은 가리지 못함
function contentInPage(reachable) {
  const MEDIA = 'img,svg,canvas,video,iframe,frame,object,embed,input,textarea,select,button';
  const seen = (el) => {
    if (getComputedStyle(el).visibility !== 'visible') return false;
    for (let e = el; e; e = e.parentElement || e.getRootNode().host) if (getComputedStyle(e).opacity === '0') return false;
    return true;
  };
  // 글자색이 투명해도 배경을 글자 모양으로 오린 글은 보임
  const inked = (cs) => !/^rgba\(.*, 0\)$|\/ 0\)$/.test(cs.webkitTextFillColor) || /text/.test(cs.webkitBackgroundClip);
  const textShown = (el) => inked(getComputedStyle(el)) && Array.prototype.some.call(el.childNodes, (n) => {
    if (n.nodeType !== 3 || !n.textContent.trim()) return false;
    const range = document.createRange();
    range.selectNodeContents(n);
    return Array.prototype.some.call(range.getClientRects(), (r) => reachable(el, r));
  });
  // ::before, ::after 의 글이나 그림
  const generated = (el) => ['::before', '::after'].some((name) => {
    const cs = getComputedStyle(el, name);
    if (/^(none|normal)$/.test(cs.content) || cs.display === 'none') return false;
    return /url\(/.test(cs.content + cs.backgroundImage) || (/[^"\s]/.test(cs.content) && inked(cs));
  });
  const pictured = (el) => el.matches(MEDIA) || /url\(/.test(getComputedStyle(el).backgroundImage) || generated(el);
  // html, body 의 배경은 요소 높이와 상관없이 화면 전체에 그려짐
  const shown = (el) => seen(el) && ((pictured(el) && (el.matches('html,body') || reachable(el, el.getBoundingClientRect()))) || textShown(el));
  const search = (top) => Array.prototype.some.call(top.querySelectorAll('*'), (el) => shown(el) || (!!el.shadowRoot && search(el.shadowRoot)));
  return !!document.body && search(document);
}
// 열린 탭에서 단일판의 대상 하나를 봄. rec 는 그 탭의 기록
async function seeSingle(env, o, t, page, rec, readyMs) {
  const tm = await gotoTimed(page, singleUrl(env, t), o, readyMs);
  const st = await settle(page, o);
  const info = Object.assign(await ask(page, o, readMockInPage), { loadMs: tm.loadMs, readyMs: tm.readyMs,
    drawn: (await ask(page, o, '(' + contentInPage + ')((' + reachableInPage + ')())')) && !isFlat(decodePng(st.raw)) });
  const heapMB = o.perf ? await limited(heapOf(page), o.timeoutMs, '힙 크기') : null;
  return { rec: snapshot(rec), info, raw: env.orig || o.shots ? st.raw : null, heapMB, settleMs: st.ms, settleStable: st.stable,
    readyMissing: o.ready ? tm.readyMs === null : undefined };
}
async function seeOriginal(env, o, t, page, rec, readyMs) {
  env.table.cursor = Object.create(null);
  const tm = await gotoTimed(page, originalUrl(env, t), o, readyMs);
  const st = await settle(page, o);
  return { rec: snapshot(rec), raw: st.raw, settleMs: st.ms, settleStable: st.stable,
    readyMissing: o.ready ? tm.readyMs === null : undefined };
}
async function visitSingle(env, o, t) {
  const rec = newRecord();
  try {
    return await withPage(env, 'single', o, (page) => seeSingle(env, o, t, page, recordPage(page, rec)));
  } catch (e) {
    return Object.assign({ rec: snapshot(rec), info: null }, failureOf(env, e));
  }
}
function visitOriginal(env, o, t, readyMs, kind) {
  return withPage(env, kind || 'orig', o, (page) => seeOriginal(env, o, t, page, recordPage(page, newRecord()), readyMs));
}
// 원본을 ORIGINAL_SHOTS 번 찍음. 원본이 멈추면 거기까지의 것과 그 사유
async function originalShots(env, o, t) {
  const shots = [];
  try {
    while (shots.length < ORIGINAL_SHOTS) {
      shots.push(await visitOriginal(env, o, t, shots.some((s) => s.readyMissing) ? READY_AGAIN_MS : 0));
    }
  } catch (e) {
    if (!isTimeout(e)) throw e;
    return { shots, failure: failureOf(env, e) };
  }
  return { shots, failure: null };
}
function saveShots(o, idx, v) {
  if (!o.shots) return;
  fs.mkdirSync(o.shots, { recursive: true });
  const made = (v.single.raw ? [['single', v.single.raw]] : []).concat((v.origRaws || []).map((raw, i) => ['original-' + (i + 1), raw]));
  v.files = made.map(([name, raw]) => { const file = idx + '-' + name + '.png'; fs.writeFileSync(path.join(o.shots, file), raw); return file; });
}
// noise 는 원본끼리 차이의 최대, diff 는 단일판과 가장 가까운 원본의 차이.
// 한도는 대상마다 max(2*noise, MIN_NOISE)
function compareOriginal(env, o, v, { shots, failure }) {
  v.origFailure = failure;
  if (!failure) comparePixels(v, shots);
  const all = (name) => [].concat.apply([], shots.map((s) => s.rec[name]));
  v.orig = { failed: all('failed'), errors: all('errors'), outward: all('outward').filter((u) => isOutward(env, u)) };
  v.origRaws = shots.map((x) => x.raw);
  v.origSettleMs = maxOf(shots.map((x) => x.settleMs));
  v.origSettleStable = shots.every((x) => x.settleStable);
  v.origReadyMissing = o.ready ? shots.some((x) => x.readyMissing) : undefined;
}
function comparePixels(v, shots) {
  const imgs = shots.map((s) => decodePng(s.raw));
  const single = decodePng(v.single.raw);
  v.noise = 0;
  for (let i = 0; i < imgs.length; i++) for (let j = i + 1; j < imgs.length; j++) v.noise = Math.max(v.noise, diffRatio(imgs[i], imgs[j], PIXEL_TOL));
  v.diff = Math.min.apply(null, imgs.map((im) => diffRatio(im, single, PIXEL_TOL)));
  v.noiseLimit = Math.max(2 * v.noise, MIN_NOISE);
}
async function visitTarget(env, o, t, idx) {
  const t0 = Date.now();
  const v = { target: t, single: await visitSingle(env, o, t) };
  if (env.orig && v.single.raw) compareOriginal(env, o, v, await originalShots(env, o, t));
  v.ms = Date.now() - t0;
  saveShots(o, idx, v);
  v.single.raw = null;
  v.origRaws = null;
  return v;
}
function parseState(line, entry) {
  const m = /^([^?#]*)(\?[^#]*)?(#.*)?$/.exec(line.trim()) || [];
  return { page: m[1] || entry, query: (m[2] || '').slice(1), hash: m[3] || '', state: true, source: 'states-file' };
}
function pageTargets(o, cfg) {
  const all = cfg && cfg.pages ? Object.keys(cfg.pages) : [];
  const pages = o.pages === 'auto' ? all : o.pages.split(',').map((s) => s.trim()).filter(Boolean);
  return (pages.length ? pages : [null]).map((p) => ({ page: p, query: '', hash: '', source: 'page' }));
}
// AUTO_STATES_RULE: 상태 목록 파일이 없으면 페이지에서 찾은 해시 경로 링크(#/...)를 상태로 더함
function moreStates(o, v) {
  if (o.stateLines) return [];
  const links = (v.single.info && v.single.info.hashLinks) || [];
  return links.map((h) => ({ page: v.target.page, query: '', hash: h, state: true, source: 'auto-hash' }));
}
async function visitAll(env, o) {
  const targets = pageTargets(o, env.cfg);
  if (o.stateLines) o.stateLines.forEach((l) => targets.push(parseState(l, env.cfg && env.cfg.entry)));
  const visits = [];
  for (let i = 0; i < targets.length; i++) {
    const v = await visitTarget(env, o, targets[i], i);
    visits.push(v);
    if (!targets[i].state) moreStates(o, v).forEach((s) => targets.push(s));
  }
  return visits;
}

// ---------- 브라우저: 저장소를 이어 쓰는 방문 ----------
// 첫 방문끼리의 비교는 앞 페이지가 저장소에 남긴 값이 있어야 그려지는 화면을 못 봄. 그래서 탭 하나에서 대상들을 차례로 이어서 엶.
// 원본도 새 저장소에서 같은 순서로 열어 걸음마다 견줌. 두 판이 거쳐 온 방문이 같으므로, 첫 방문의 안내창이나 방문 횟수처럼
// 올 때마다 달라지는 화면이 차이로 세어지지 않음

function targetId(t) { return [t.page, t.query, t.hash].join('\n'); }
const SEE = { walk: seeSingle, origWalk: seeOriginal };
async function openTab(env, o, kind) {
  const ctx = await limited(newContext(env, o, kind), o.timeoutMs, '브라우저 컨텍스트 열기');
  const page = await limited(ctx.newPage(), o.timeoutMs, '새 페이지 열기');
  return { kind, ctx, page, rec: recordPage(page, newRecord()), missed: new Set() };
}
async function stepTab(env, o, tab, t) {
  const again = tab.missed.has(targetId(t)) ? READY_AGAIN_MS : 0;
  try {
    await clearTab(tab, o, tab.kind === 'walk' ? singleUrl(env, t) : originalUrl(env, t));
    const seen = await limited(SEE[tab.kind](env, o, t, tab.page, tab.rec, again), targetMs(o), '대상 하나의 검사');
    if (seen.readyMissing) tab.missed.add(targetId(t));
    return seen;
  } catch (e) {
    return Object.assign({ rec: snapshot(tab.rec), info: null }, failureOf(env, e));
  }
}
// targets 를 STORED_ROUNDS 바퀴 도는 걸음. 도는 동안 늘어난 대상도 나옴
function* storedSteps(targets) {
  for (let round = 1; round <= STORED_ROUNDS; round++) for (let i = 0; i < targets.length; i++) yield Object.assign({}, targets[i], { stored: round });
}
// kinds 마다 새 저장소의 탭을 하나씩 열고, 함께 걸음을 맞춰 steps 의 대상을 차례로 엶. 걸음마다 {t, seen: 탭마다 본 것}. after 는 걸음마다 부름.
// 하나가 멈추면 뒤의 걸음은 저장소가 달라지므로 거기서 그침
async function walkTabs(env, o, steps, kinds, after) {
  const tabs = [];
  const out = [];
  try {
    for (const kind of kinds) tabs.push(await openTab(env, o, kind));
    for (const t of steps) {
      const seen = await Promise.all(tabs.map((tab) => stepTab(env, o, tab, t)));
      out.push({ t, seen });
      if (seen.some((x) => x.reason)) break;
      if (after) after(t, seen);
    }
    return out;
  } finally {
    for (const tab of tabs) await limited(tab.ctx.close().catch(() => {}), o.timeoutMs, '컨텍스트 닫기').catch(() => {});
  }
}
// 다음 대상(url)을 열기 전에 새 창을 닫고, 앞 문서가 떠난 뒤부터 새로 적게 함. 앞 문서에서 바로 url 로 감: 사이에 about:blank 를 두면
// file: 의 다음 문서에 저장소가 덜 왔을 때(PC 가 바쁘면 가끔) 런타임이 앞 문서를 몰라 되찾지 못함
async function clearTab({ ctx, page, rec }, o, url) {
  for (const p of ctx.pages()) if (p !== page) await limited(p.close().catch(() => {}), o.timeoutMs, '페이지 닫기');
  if (stripHash(page.url()) === stripHash(new URL(url).href)) await setAddress(page, o, url);
  const left = (frame) => {
    if (frame !== page.mainFrame()) return;
    page.off('framenavigated', left);
    Object.assign(rec, newRecord());
  };
  page.on('framenavigated', left);
}
// 조각만 다른 주소로 가면 문서를 새로 읽지 않으므로, 주소를 먼저 맞춰 gotoTimed 가 다시 읽게 함. 앱이 감싼 replaceState 는 거치지 않음.
// 런타임이 이 기록 자리에 적은 페이지(앱이 __mp 를 지웠을 때 쓰는 것)를 지워, 새로 연 것처럼 주소의 페이지가 열리게 함
async function setAddress(page, o, url) {
  await Promise.all([mainMoved(page, o), ask(page, o, (u) => {
    History.prototype.replaceState.call(history, null, '', u);
    if (window.navigation) sessionStorage.removeItem('__mp:' + navigation.currentEntry.key);
  }, url)]);
}
// 이어 쓰는 저장소에서만 나오는 해시 링크도 대상에 더함. targets 를 바꿈
function addStoredStates(o, targets, t, seen) {
  if (t.state) return;
  moreStates(o, { target: t, single: seen }).filter((s) => !targets.some((x) => targetId(x) === targetId(s))).forEach((s) => targets.push(s));
}
// 걸음마다 단일판과 그때까지 돌린 원본 바퀴들을 견준 방문. 원본이 먼저 그쳤으면 그 걸음까지만
function storedVisits(env, o, single, walks, first) {
  const n = Math.min.apply(null, walks.map((w) => w.length).concat(single.length));
  return single.slice(0, n).map((s, i) => {
    const v = { target: s.t, single: s.seen[0] };
    const before = first.get(targetId(s.t));
    if (!walks.length || !v.single.info) return v;
    const shots = walks.map((w) => w[i]);
    const stuck = shots.find((x) => x.reason);
    compareOriginal(env, o, v, { shots: shots.filter((x) => !x.reason), failure: stuck ? { reason: stuck.reason, error: stuck.error } : null });
    // 첫 방문의 원본에 있던 오류는 이 걸음의 원본에서 안 났어도 원본의 오류
    if (before && before.orig) v.orig.errors = v.orig.errors.concat(before.orig.errors);
    return v;
  });
}
// 원본을 더 돌려 흔들림을 재야 하는지: 첫 방문에서 걸리지 않은 대상이 한도를 넘거나, 첫 방문에 없던 오류가 원본에 없음
function needsMoreWalks(env, visits, first) {
  return visits.some((v) => {
    if (!v.orig || v.origFailure) return false;
    const before = first.get(targetId(v.target));
    const known = new Set(before ? before.single.rec.errors.map(lastingId) : []);
    return (v.diff > v.noiseLimit && !(before && before.diff > before.noiseLimit)) ||
      v.single.rec.errors.some((e) => !known.has(lastingId(e)) && !inOriginal(env, e, v.orig.errors));
  });
}
// 원본은 한 바퀴 묶음만 돌리고, 걸리는 것이 있을 때만 ORIGINAL_SHOTS 묶음까지 더 돌림. 멈춘 대상은 첫 방문에서 이미 실패라 뺌
async function visitStored(env, o, visits) {
  const first = new Map(visits.map((v) => [targetId(v.target), v]));
  const targets = visits.filter((v) => v.single.info && !v.origFailure).map((v) => v.target);
  if (!targets.length) return [];
  const single = await walkTabs(env, o, storedSteps(targets), env.orig ? ['walk', 'origWalk'] : ['walk'],
    (t, seen) => addStoredStates(o, targets, t, seen[0]));
  const walks = env.orig ? [single.map((s) => s.seen[1])] : [];
  // 처음 밟은 걸음을 그대로 따라감. 녹화 순서를 함께 쓰므로 하나씩
  const again = async () => walks.push((await walkTabs(env, o, single.map((s) => s.t), ['origWalk'])).map((s) => s.seen[0]));
  let out = storedVisits(env, o, single, walks, first);
  if (needsMoreWalks(env, out, first)) {
    while (walks.length < ORIGINAL_SHOTS) await again();
    out = storedVisits(env, o, single, walks, first);
  }
  out.forEach((v) => {
    saveShots(o, 'stored' + v.target.stored + '-' + targets.findIndex((t) => targetId(t) === targetId(v.target)), v);
    v.single.raw = v.origRaws = null;
  });
  return out;
}

// ---------- 브라우저: 셈 ----------

function relPath(u, base) {
  const s = stripHash(u).split('?')[0];
  if (!base || s.indexOf(base) !== 0) return null;
  try { return decodeURIComponent(s.slice(base.length)); } catch (e) { return s.slice(base.length); }
}
// 기준 밖 주소는 경로 부분을 루트 기준 상대 경로로 봄(원본 file:// 의 /api/... 는 파일 시스템 루트로, Windows 에서는 /C:/api/... 로 감)
export function apiRel(u, vroot) {
  const r = relPath(u, vroot);
  if (r !== null) return r;
  try { return decodeURIComponent(new URL(u).pathname).replace(/^file:/i.test(u) ? /^\/([A-Za-z]:\/)?/ : /^\//, ''); } catch (e) { return String(u); }
}
function originalFailed(visits, env) {
  const all = new Set();
  const local = new Set(); // 바깥 주소를 뺀 것. 막아서 실패한 바깥 파일이 같은 경로의 놓친 파일을 가리지 않게 함
  visits.forEach((v) => (v.orig ? v.orig.failed : []).forEach((u) => {
    all.add(apiRel(u, env.origBase));
    if (!isOutward(env, u)) local.add(apiRel(u, env.origBase));
  }));
  return { all, local };
}
function newSets() {
  return { outward: new Set(), files: new Set(), excluded: new Set(), apis: new Map(), native: new Set(), nearest: new Set(),
    navMisses: new Set(), seqWraps: 0, blocked: new Set(), storage: new Map(), errors: [], errorIds: new Map(), origOutward: new Set(), aborted: new Set() };
}
function addFileMiss(sets, u, vroot, origFailed) {
  const k = stripHash(u);
  const r = relPath(k, vroot);
  (r !== null && origFailed.local.has(r) ? sets.excluded : sets.files).add(k);
}
// 면제 파일의 api 값과 견주는 이름: GET /api/x, query 가 있으면 GET /api/x?a=1
function missName(method, u, rel) {
  let q = '';
  try { q = rt.sortQuery(new URL(u).search.slice(1)); } catch (e) { q = ''; }
  return method + ' /' + rel + (q ? '?' + q : '');
}
function addApiMiss(sets, method, u, vroot) {
  const url = stripHash(u);
  const rel = apiRel(u, vroot);
  sets.apis.set(method + ' ' + url, { url, rel, name: missName(method, u, rel) });
}
// fetch, XHR 이 답을 받지 못한 조회. 녹화의 --api 접두사가 틀리면 분류가 file 이 되므로 분류와 상관없이 API 로 셈.
// 원본 폴더판에도 없는 정적 파일의 읽기만 제외 목록으로 감
function addAskMiss(sets, m, vroot, origFailed) {
  const rel = relPath(m.url, vroot);
  const isStatic = m.kind === 'file' && /^(GET|HEAD)$/.test(m.method) && rel !== null &&
    STATIC_EXTS.has(path.extname(rel).slice(1).toLowerCase());
  if (isStatic && origFailed.local.has(rel)) sets.excluded.add(stripHash(m.url));
  else addApiMiss(sets, m.method, m.url, vroot);
}
function addMisses(sets, info, isApi, origFailed) {
  const vroot = info.vroot;
  info.nativeMisses.forEach((m) => { sets.native.add(stripHash(m.url)); addAskMiss(sets, m, vroot, origFailed); });
  info.misses.forEach((m) => {
    if (m.kind === 'api' || (m.kind === 'file' && OUTWARD_RE.test(m.url))) addAskMiss(sets, m, vroot, origFailed);
    else if (m.kind === 'file') (isApi(m.url) ? addApiMiss(sets, m.method, m.url, vroot) : addFileMiss(sets, m.url, vroot, origFailed));
    else if (m.kind === 'nav') sets.navMisses.add(m.url);
    else if (m.kind === 'storage') sets.storage.set(m.area + ' ' + m.url, m.url);
    else sets.blocked.add((m.kind === 'beacon' ? 'sendBeacon' : m.method) + ' ' + m.url);
  });
}
// 런타임이 기록하지 않은 실패 요청(요소의 자원)만 더함
function addFailed(sets, s, isApi, origFailed) {
  const vroot = s.info.vroot;
  const asked = new Set(s.info.nativeMisses.map((m) => stripHash(m.url)));
  s.rec.failed.filter((u) => /^file:/i.test(u) && !asked.has(stripHash(u))).forEach((u) => {
    if (isApi(u)) addApiMiss(sets, 'GET', u, vroot);
    else addFileMiss(sets, u, vroot, origFailed);
  });
}
function addVisit(sets, env, v, prefixes, origFailed) {
  const s = v.single;
  s.rec.outward.forEach((u) => sets.outward.add(u));
  s.rec.aborted.forEach((u) => sets.aborted.add(u));
  (v.orig ? v.orig.outward : []).forEach((u) => sets.origOutward.add(u));
  addErrors(env, sets, v);
  if (!s.info) return;
  const isApi = (u) => { const r = relPath(u, s.info.vroot); return r !== null && rt.classifyMiss('/' + r, prefixes) === 'api'; };
  addMisses(sets, s.info, isApi, origFailed);
  addFailed(sets, s, isApi, origFailed);
  s.info.nearest.forEach((k) => sets.nearest.add(k));
  if (!v.target.stored) sets.seqWraps += s.info.stats.seqWraps || 0;
}
// 놓친 요청의 이름과 면제 여부
function apiSummary(sets, o) {
  const all = Array.from(sets.apis.values());
  const left = all.filter((a) => !isAllowed(o, 'api', a.name, (v) => v === a.name || v === a.name.split('?')[0]));
  return { all, left };
}
function storageLeft(sets, o) {
  return Array.from(sets.storage.keys()).filter((k) => !isAllowed(o, 'storage', k, (v) => v === sets.storage.get(k)));
}

// ---------- 브라우저: 콘솔 오류 ----------

// 오류 글에서 호출 자리 줄을 빼고 주소를 루트 기준으로 바꿈. 묶은 파일에서는 줄 번호와 주소가 원본과 다름.
// json() 실패는 Chromium 이 스크립트가 만든 Response(단일판의 답)에만 앞말을 붙이므로 뺌
function plainText(text, base) {
  const t = text.split('\n').filter((l) => !/^\s+at /.test(l)).join('\n').replace(/file:\/\/[^\s'"]*?\/\.mock-vroot\//g, '/')
    .split("Failed to execute 'json' on 'Response': ").join('');
  return base ? t.split(base).join('/') : t;
}
// 단일판 오류의 자리(가상 루트 기준). 페이지 안 스크립트와 blob 은 자리가 남지 않아 null
function singleWhere(url) {
  const u = stripHash(url).split('?')[0];
  const i = u.indexOf(VROOT_MARK);
  if (i >= 0) return decodePath(u.slice(i + VROOT_MARK.length));
  return !u || /^(blob|data|file):/i.test(u) ? null : decodePath(u);
}
// 원본에도 있는 오류인지. 글과 자리가 모두 같아야 하고, 단일판의 자리를 모르면 글만 견줌
function inOriginal(env, e, origErrors) {
  const text = plainText(e.text, null);
  const where = singleWhere(e.url);
  return origErrors.some((x) => {
    if (plainText(x.text, env.origBase) !== text) return false;
    const rel = relPath(x.url, env.origBase);
    return where === null || where === (rel !== null ? rel : stripHash(x.url).split('?')[0]);
  });
}
function errorId(e) { return e.text + ' @ ' + stripHash(e.url); }
// 다시 연 화면의 오류와 견주는 이름. 열 때마다 바뀌는 blob 주소를 뺌
function lastingId(e) { return plainText(e.text, null) + ' @ ' + singleWhere(e.url); }
// 같은 대상의 같은 오류는 한 번만 셈. 원본 오류는 그 대상의 것만 견줌
function addErrors(env, sets, v) {
  const id = targetId(v.target);
  const before = v.target.stored && sets.errorIds.get(id) || new Set();
  const seen = new Set();
  const fresh = v.single.rec.errors.filter((e) => !before.has(lastingId(e)) && !seen.has(errorId(e)) && seen.add(errorId(e)));
  sets.errorIds.set(id, new Set(Array.from(before).concat(fresh.map(lastingId))));
  fresh.forEach((e) => {
    sets.errors.push({ text: e.text, url: e.url, page: pageOf(env, v.target), query: v.target.query, hash: v.target.hash,
      inOriginal: env.orig ? inOriginal(env, e, v.orig ? v.orig.errors : []) : null });
  });
}
function pageOf(env, t) { return t.page || (env.cfg && env.cfg.entry) || null; }
// 오류를 놓친 요청과 묶는 열쇠. 가상 루트 아래 주소는 가상 루트부터의 꼬리(사본, 다른 폴더에서 연 같은 요청도 맞음)
function errorKeys(urls) {
  return urls.map((u) => { const i = u.indexOf(VROOT_MARK); return i >= 0 ? u.slice(i) : u; });
}
function isExplained(e, keys) { return keys.some((k) => e.text.indexOf(k) >= 0 || stripHash(e.url).indexOf(k) >= 0); }
function knownUrls(sets) {
  return [].concat(Array.from(sets.files), Array.from(sets.excluded), Array.from(sets.apis.values()).map((a) => a.url),
    Array.from(sets.outward), Array.from(sets.native));
}
// 놓친 요청, 바깥 요청 주소가 글이나 위치에 든 콘솔 오류는 그 요청 때문인 오류로 봄. 남은 것에서 면제를 뺌
function leftErrors(errors, keys, o) {
  return errors.filter((e) => !isExplained(e, keys) && !isAllowed(o, 'console', e.text, (v) => e.text.indexOf(v) >= 0));
}
function explainErrors(sets, o) {
  const unexplained = leftErrors(sets.errors, errorKeys(knownUrls(sets)), o);
  return { all: sets.errors, unexplained, extra: unexplained.filter((e) => !e.inOriginal) };
}
// 실패한 대상의 사유: timeout(상한 안에 끝나지 않음), error(열지 못함), path(다른 페이지가 열림), blank(그려진 내용 없음).
// 단일판은 열렸는데 원본이 멈췄으면 side 는 original.
// 저장소를 이어 쓰면 원본도 다른 페이지로 가거나 비어 있을 수 있으므로, 앞의 것은 화면 비교로만 보고 뒤의 것은 원본과 같으면 뺌
function pageFailure(v) {
  const i = v.single.info;
  if (!i) return { side: 'single', reason: v.single.reason, error: v.single.error };
  if (!v.target.stored && v.target.page && i.path !== v.target.page) return { side: 'single', reason: 'path', error: '다른 페이지가 열림: ' + i.path };
  if (!i.drawn && !(v.target.stored && v.diff === 0)) return { side: 'single', reason: 'blank', error: '그려진 내용 없음(보이는 글, 그림이 없거나 화면 전체가 한 색)' };
  return v.origFailure ? Object.assign({ side: 'original' }, v.origFailure) : null;
}
// 저장소를 이어 쓴 방문은 같은 대상의 앞 방문이 이미 걸렸으면 또 적지 않음
function firstHits(visits, bad) {
  const seen = new Set();
  return visits.filter((v) => {
    if (!bad(v) || (v.target.stored && seen.has(targetId(v.target)))) return false;
    seen.add(targetId(v.target));
    return true;
  });
}
function pageFailures(visits) {
  return firstHits(visits, pageFailure).map((v) => ({ v, why: pageFailure(v) }))
    .map((x) => Object.assign({ target: x.v.target, path: x.v.single.info ? x.v.single.info.path : null }, x.why));
}
function maxOf(xs) { const n = xs.filter((x) => typeof x === 'number'); return n.length ? Math.max.apply(null, n) : null; }
function perfOf(visits) {
  const pages = visits.filter((v) => !v.target.state && !v.target.stored && v.single.info);
  return {
    firstLoadMs: maxOf(pages.map((v) => (v.single.info.readyMs !== null ? v.single.info.readyMs : v.single.info.loadMs))),
    heapMB: maxOf(pages.map((v) => v.single.heapMB))
  };
}
function visitDetail(v) {
  const i = v.single.info || {};
  return { page: v.target.page, query: v.target.query, hash: v.target.hash, source: v.target.source, stored: v.target.stored, path: i.path,
    drawn: i.drawn, error: v.single.error, ms: v.ms, stats: i.stats, loadMs: i.loadMs, readyMs: i.readyMs,
    readyMissing: v.single.readyMissing, origReadyMissing: v.origReadyMissing, settleMs: v.single.settleMs, settleStable: v.single.settleStable,
    origSettleMs: v.origSettleMs, origSettleStable: v.origSettleStable, diff: v.diff, noise: v.noise, noiseLimit: v.noiseLimit, shots: v.files };
}
// 화소 판정은 대상마다 자기 한도로 함. noiseLimit 은 보고용 최댓값
function diffSummary(visits) {
  const cmp = visits.filter((v) => typeof v.diff === 'number');
  if (!cmp.length) return { maxDiffRatio: null, noiseLimit: MIN_NOISE, originalShots: null, diffOverOwnLimit: [], diffJudge: null };
  return {
    maxDiffRatio: maxOf(cmp.map((v) => v.diff)), noiseLimit: maxOf(cmp.map((v) => v.noiseLimit)), originalShots: ORIGINAL_SHOTS,
    diffOverOwnLimit: firstHits(cmp, (v) => v.diff > v.noiseLimit).map((v) => ({ page: v.target.page, query: v.target.query,
      hash: v.target.hash, stored: v.target.stored, diff: v.diff, noiseLimit: v.noiseLimit })),
    diffJudge: '대상마다 diff <= max(2*noise, ' + MIN_NOISE + '). noise 는 원본 ' + ORIGINAL_SHOTS +
      '장끼리 차이의 최대, diff 는 가장 가까운 원본과의 차이. noiseLimit 은 보고용 최댓값. 저장소를 이어 쓰는 방문은 첫 원본과의 차이가 ' + MIN_NOISE + ' 을 넘을 때만 ' + ORIGINAL_SHOTS + '장'
  };
}
// 원본 실패와 단일판 놓친 API 비교. serve 모드는 원본도 같은 응답 표로 답하므로 늘 같음
function apiCompareSummary(env, apis, origFailed) {
  if (!env.orig) return { apiCompare: null, origFailedRequests: null, apiMissesExtra: null, extra: [] };
  const extra = apis.left.filter((a) => !origFailed.all.has(a.rel)).map((a) => a.url);
  return { apiCompare: env.server ? 'same-mock' : 'original-folder', origFailedRequests: origFailed.all.size,
    apiMissesExtra: extra.length, extra };
}
function countsOf(env, sets, err, apis, storage) {
  return {
    outward: sets.outward.size, missedFiles: sets.files.size, missedFilesAll: sets.files.size + sets.excluded.size,
    missedFilesExcluded: sets.excluded.size, apiMisses: sets.apis.size, apiMissesNotAllowed: apis.left.length,
    blockedConnections: sets.blocked.size, storageMisses: sets.storage.size, storageMissesNotAllowed: storage.length,
    origOutward: env.orig ? sets.origOutward.size : null, navMisses: sets.navMisses.size,
    nativeMisses: sets.native.size, nearestHits: sets.nearest.size, seqWraps: sets.seqWraps, consoleErrors: err.all.length,
    consoleErrorsUnexplained: err.unexplained.length,
    historySecurityErrors: err.all.filter((e) => /SecurityError/.test(e.text) && /history/i.test(e.text)).length
  };
}
function listsOf(sets, err, origFailed, api, apis) {
  return { outward: Array.from(sets.outward), missedFiles: Array.from(sets.files), missedFilesExcluded: Array.from(sets.excluded),
    apiMisses: apis.all.map((a) => a.url), apiMissesNotAllowed: apis.left.map((a) => a.name), apiMissesExtra: api.extra,
    blockedConnections: Array.from(sets.blocked), storageMisses: Array.from(sets.storage.keys()),
    origFailed: Array.from(origFailed.all), origOutward: Array.from(sets.origOutward),
    nativeMisses: Array.from(sets.native), nearest: Array.from(sets.nearest), navMisses: Array.from(sets.navMisses),
    aborted: Array.from(sets.aborted), consoleErrors: err.all, unexplained: err.unexplained };
}
function summarize(env, visits, o) {
  const sets = newSets();
  const origFailed = originalFailed(visits, env);
  visits.forEach((v) => addVisit(sets, env, v, rt.apiPrefixesOf(env.cfg && env.cfg.mock), origFailed));
  const err = explainErrors(sets, o);
  const apis = apiSummary(sets, o);
  const api = apiCompareSummary(env, apis, origFailed);
  const first = visits.filter((v) => !v.target.stored);
  return Object.assign({
    pages: first.filter((v) => !v.target.state).length, states: first.filter((v) => v.target.state).length,
    autoStates: o.stateLines ? null : AUTO_STATES_RULE, readyChecked: !!o.ready, readyRule: o.ready ? READY_RULE : null,
    consoleErrorsExtra: env.orig ? err.extra.length : null, apiCompare: api.apiCompare,
    origFailedRequests: api.origFailedRequests, apiMissesExtra: api.apiMissesExtra, pagesFailed: pageFailures(visits),
    lists: listsOf(sets, err, origFailed, api, apis), detail: first.map(visitDetail),
    storedDetail: visits.filter((v) => v.target.stored).map(visitDetail)
  }, countsOf(env, sets, err, apis, storageLeft(sets, o)), diffSummary(visits), perfOf(visits));
}

// ---------- 브라우저: 쪽 이동 ----------

// 페이지 안에서 돎. 이 창에서 다른 페이지로 가는 첫 링크를 누르고(숨은 링크도 click()) 그 페이지를 돌려줌. 없으면 null.
// 진입 페이지로 가는 링크를 누르면 이동이 끝났는지 알 수 없고, 새 창과 내려받기 링크는 이 창을 옮기지 않음
function clickPageLink(entry) {
  const base = document.querySelector('base[target]');
  const pageOf = (a) => new URLSearchParams(a.getAttribute('href').split('#')[0].replace(/^[^?]*/, '')).get('__mp');
  const stays = (a) => /^(_self|_parent|_top)?$/i.test(a.target || (base ? base.target : ''));
  const a = Array.from(document.querySelectorAll('a[href*="__mp="]'))
    .find((x) => x instanceof HTMLElement && !x.hasAttribute('download') && stays(x) && pageOf(x) !== entry);
  if (!a) return null;
  setTimeout(() => a.click(), 0);
  return pageOf(a);
}
async function gotoEntry(page, c, url) {
  await page.goto(url || c.env.fileUrl, { waitUntil: 'load', timeout: c.o.timeoutMs });
}
// 진입 페이지에서 다른 페이지로 감. 누를 링크가 없으면(링크 없는 앱) query 상대 주소 ?__mp=<다른 페이지> 로 스크립트 이동
async function goOtherPage(page, c, url) {
  await gotoEntry(page, c, url);
  const t0 = Date.now();
  const linked = await ask(page, c.o, clickPageLink, c.env.cfg.entry);
  if (!linked) await ask(page, c.o, (q) => { setTimeout(() => { location.href = q; }, 0); }, '?__mp=' + encPath(c.other));
  const target = linked || c.other;
  await mustPath(page, target, c.o);
  return { target, ms: Date.now() - t0, method: linked ? 'link' : 'script' };
}
async function navLink(page, c) {
  const r = await goOtherPage(page, c);
  if (page.url().indexOf(c.env.fileUrl) !== 0) throw new Error('다른 파일로 이동: ' + page.url());
  return r.method === 'link' ? { status: 'ok', ms: r.ms, method: r.method } : { status: 'skip', detail: 'no-page-link', ms: r.ms, method: r.method };
}
async function openPopup(page, c, script) {
  await gotoEntry(page, c);
  const pop = page.waitForEvent('popup', { timeout: c.o.timeoutMs });
  pop.catch(() => {}); // 아래 ask 가 먼저 실패하면 받을 곳이 없음
  await ask(page, c.o, script, c.other);
  const p = await pop;
  await p.waitForLoadState('load', { timeout: c.o.timeoutMs }).catch(() => {});
  await mustPath(p, c.other, c.o);
  return { status: 'ok' };
}
function navOpen(page, c) {
  return openPopup(page, c, (p) => { setTimeout(() => window.open(new URL(p, document.baseURI).href), 0); });
}
function navOpenBlank(page, c) {
  return openPopup(page, c, (p) => { setTimeout(() => { const w = window.open('about:blank'); if (w) w.location.replace(p); }, 0); });
}
async function navSameWindow(page, c) {
  await gotoEntry(page, c);
  await ask(page, c.o, (p) => { setTimeout(() => { location.href = p; }, 0); }, c.other);
  if ((await waitPath(page, c.other, c.o, 5000)) === c.other) return { status: 'ok' };
  const navs = await ask(page, c.o, () => (window.__mock.misses || []).filter((m) => m.kind === 'nav').length);
  return navs ? { status: 'recorded-miss' } : { status: 'fail', detail: '이동도 기록도 없음' };
}
async function navReload(page, c) {
  const r = await goOtherPage(page, c);
  const before = page.url();
  await page.reload({ waitUntil: 'load', timeout: c.o.timeoutMs });
  await mustPath(page, r.target, c.o);
  return page.url() === before ? { status: 'ok', method: r.method } : { status: 'fail', detail: '주소 바뀜: ' + page.url(), method: r.method };
}
async function navBackForward(page, c) {
  const r = await goOtherPage(page, c);
  await page.goBack({ waitUntil: 'load', timeout: c.o.timeoutMs });
  await mustPath(page, c.env.cfg.entry, c.o);
  await page.goForward({ waitUntil: 'load', timeout: c.o.timeoutMs });
  await mustPath(page, r.target, c.o);
  return { status: 'ok', method: r.method };
}
async function navRenamed(page, c) {
  const copy = path.join(c.env.tmp, '이름 바꾼 사본.html');
  fs.copyFileSync(c.env.file, copy);
  const url = pathToFileURL(copy).href;
  const r = await goOtherPage(page, c, url);
  return page.url().indexOf(url) === 0 ? { status: 'ok', method: r.method } : { status: 'fail', detail: '사본 밖으로 이동: ' + page.url(), method: r.method };
}
async function navReopen(page, c) {
  const r = await goOtherPage(page, c);
  const url = page.url();
  await page.goto('about:blank', { timeout: c.o.timeoutMs });
  await page.goto(url, { waitUntil: 'load', timeout: c.o.timeoutMs });
  await mustPath(page, r.target, c.o);
  return { status: 'ok', method: r.method };
}
// 다른 페이지에서 앱이 돈 뒤, 그리고 query 를 바꾼 replaceState 뒤에 새로고침해도 그 페이지인지. __mp 가 주소에 남는지는 보지 않음
async function navReplaceState(page, c) {
  await gotoOther(page, c);
  await settle(page, c.o);
  await page.reload({ waitUntil: 'load', timeout: c.o.timeoutMs });
  await mustPath(page, c.other, c.o);
  await ask(page, c.o, () => history.replaceState(null, '', '?nav-test=1'));
  await page.reload({ waitUntil: 'load', timeout: c.o.timeoutMs });
  await mustPath(page, c.other, c.o);
  return { status: 'ok' };
}
function gotoOther(page, c) { return gotoEntry(page, c, c.env.fileUrl + '?__mp=' + encPath(c.other)); }
// 다른 페이지에서 script 로 떠난 뒤 새로 열린 문서가 같은 페이지인지
async function staysOnPage(page, c, script) {
  await gotoOther(page, c);
  const opened = page.waitForNavigation({ waitUntil: 'load', timeout: c.o.timeoutMs });
  opened.catch(() => {}); // 아래 ask 가 먼저 실패하면 받을 곳이 없음
  await ask(page, c.o, script);
  await opened;
  await mustPath(page, c.other, c.o);
  return { status: 'ok' };
}
function navQueryChange(page, c) {
  return staysOnPage(page, c, () => { setTimeout(() => { location.search = '?nav-test=1'; }, 0); });
}
function navFormSubmit(page, c) {
  return staysOnPage(page, c, () => {
    const form = document.createElement('form');
    form.innerHTML = '<input type="hidden" name="nav-test" value="1">';
    document.body.appendChild(form);
    setTimeout(() => HTMLFormElement.prototype.submit.call(form), 0);
  });
}
const NAV_CASES = [
  ['link', navLink], ['windowOpen', navOpen], ['windowOpenBlank', navOpenBlank], ['sameWindow', navSameWindow],
  ['reload', navReload], ['backForward', navBackForward], ['renamedCopy', navRenamed], ['reopenSameTab', navReopen],
  ['replaceState', navReplaceState], ['queryChange', navQueryChange], ['formSubmit', navFormSubmit]
];
async function runNavCase(fn, c) {
  try { return await withPage(c.env, 'nav', c.o, (page) => fn(page, c)); } catch (e) {
    const f = failureOf(c.env, e);
    return { status: 'fail', detail: (f.reason === 'timeout' ? 'timeout: ' : '') + f.error };
  }
}
// 진입 페이지가 멈췄으면 이동과 편집 시험은 모두 그 페이지에서 시작하므로 기다리지 않고 실패로 적음
function deadEntry(env, visits) {
  const dead = visits.some((v) => !v.target.state && pageOf(env, v.target) === pageOf(env, {}) && v.single.reason === 'timeout');
  return dead ? '진입 페이지가 상한 안에 답하지 않아 시험하지 않음' : null;
}
// 오류가 난 순간의 주소로 페이지를 정함. 단일 파일이 아닌 주소(about:blank)면 null
function pageAt(env, at) {
  return /^file:/i.test(at) && env.cfg ? rt.pageFromLocation(new URL(at).search, env.cfg) : null;
}
function navRecords(env, recs) {
  const outward = new Set();
  const errors = new Map();
  recs.forEach((r) => {
    r.outward.forEach((u) => outward.add(u));
    r.errors.forEach((e) => { const page = pageAt(env, e.at); errors.set(errorId(e) + ' ' + page, { text: e.text, url: e.url, page }); });
  });
  return { navOutward: Array.from(outward), navErrors: Array.from(errors.values()) };
}
// 쪽 이동 시험. 시험 페이지와 팝업 모두 recordPage 로 콘솔 오류와 바깥 요청을 셈
async function navTests(env, o, dead) {
  const cfg = env.cfg;
  const other = cfg ? Object.keys(cfg.pages || {}).find((p) => p !== cfg.entry) : null;
  const out = { nav: {}, navDetail: {}, navMethod: {}, switchMs: null };
  const run = (fn) => (dead ? { status: 'fail', detail: 'timeout: ' + dead } : runNavCase(fn, { env, o, other }));
  for (const [name, fn] of NAV_CASES) {
    const r = other ? await run(fn) : { status: 'skip', detail: '다른 페이지 없음' };
    out.nav[name] = r.status;
    if (r.detail) out.navDetail[name] = r.detail;
    if (r.method) out.navMethod[name] = r.method;
    if (name === 'link' && r.ms !== undefined) out.switchMs = r.ms;
  }
  out.navSkipped = Object.keys(out.nav).filter((k) => out.nav[k] === 'skip');
  return Object.assign(out, navRecords(env, env.navRecs.map(snapshot)));
}

// ---------- 브라우저: 편집 시험(계산 값 변화와 화소 차이를 함께 요구) ----------

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function normSel(s) { return s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').replace(/\s*,\s*/g, ',').trim(); }
// 선택자 목록을 맨 바깥 쉼표에서만 나눔(:is(a, b), [x="a,b"] 안 쉼표는 그대로)
function splitSelectors(sel) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of sel) {
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; continue; }
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    cur += ch;
  }
  return out.concat(cur);
}
// 선택자 규칙 안의 선언 값을 바꿈. 못 찾으면 null. 같은 선택자의 규칙이 여럿이면(@media print 안 등) 어느 것이
// 화면에 적용되는지 글만으로는 모르므로 모두 바꿈
function replaceDecl(css, spec) {
  const decl = new RegExp('(^|[;\\s])(' + escapeRe(spec.prop) + '\\s*:\\s*)([^;}]*?)(\\s*(?:!\\s*important\\s*)?)(?=[;}]|$)', 'g');
  const want = normSel(spec.selector);
  let n = 0;
  const out = css.replace(/([^{}]+)\{([^{}]*)\}/g, (m, head, body) => {
    const sel = normSel(head);
    if (sel !== want && splitSelectors(sel).indexOf(want) < 0) return m;
    return head + '{' + body.replace(decl, (x, pre, name, old, tail) => { n++; return pre + name + spec.value + tail; }) + '}';
  });
  return n ? out : null;
}
// 디자인 블록만 고친 사본 HTML. 선언이 있으면 값을 바꾸고, 없으면 마지막 블록 끝에 규칙을 덧붙임.
// 고칠 블록은 spec.block, 없으면 on(진입 페이지에 켜진 블록 이름. 적용 순서), 그것도 없으면 모두
export function editDesign(html, spec, on) {
  const p = parseSingle(html);
  const names = spec.block ? [spec.block] : on;
  const blocks = names ? names.map((n) => p.design.find((b) => b.src === n)).filter(Boolean) : p.design;
  for (const b of blocks) {
    const t = replaceDecl(b.text, spec);
    if (t !== null) return { html: html.slice(0, b.innerStart) + t + html.slice(b.innerEnd), method: 'replaced', block: b.src };
  }
  const last = blocks[blocks.length - 1];
  if (!last) return { html: null, method: null, block: null };
  const add = '\n' + spec.selector + ' { ' + spec.prop + ': ' + spec.value + '; }\n';
  return { html: html.slice(0, last.innerEnd) + add + html.slice(last.innerEnd), method: 'appended', block: last.src };
}
function parseProbe(s) {
  const parts = s.split('|');
  return { selector: parts[0].trim(), prop: parts[1].trim(), value: parts.slice(2).join('|').trim() };
}
// 페이지 안에서 돎. 디자인 블록 모두에서 보이는 요소에 걸리는 색 선언을 고름. 배경 선언을 먼저, 그 안에서
// 걸리는 요소 면적이 큰 순으로 봄. 화면에 드러나는 후보만 남김(배경은 요소 가운데에서 그 요소가 맨 위, 글자색은 요소에
// 직접 글자가 있음). 전환 효과를 끈 채 CSSOM 에서 잠깐 바꿔 계산 값이 실제로 바뀌는 후보를 3개까지 돌려줌(되돌림).
// 꺼진 블록, 맞지 않는 media 의 블록, @media, @supports 안의 규칙과 다른 규칙에 덮인 규칙은 여기서 빠짐.
// @layer, @media, @supports, @container 같은 묶음 규칙 안도 재귀로 봄
function findColorRule() {
  const sheets = Array.prototype.filter.call(document.styleSheets, (s) =>
    s.ownerNode && s.ownerNode.hasAttribute('data-src') && !s.ownerNode.hasAttribute('data-role'));
  const elOf = (sel) => { try { return document.querySelector(sel); } catch (e) { return null; } };
  const shows = (c) => {
    if (c.prop === 'color') return Array.prototype.some.call(c.el.childNodes, (n) => n.nodeType === 3 && n.textContent.trim());
    const r = c.el.getBoundingClientRect();
    return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === c.el;
  };
  const area = (el) => { const r = el ? el.getBoundingClientRect() : null; return r ? r.width * r.height : 0; };
  const found = [];
  // background 로 적힌 색은 background-color 로도 읽힘. 적힌 선언을 고치도록 background 를 먼저 봄
  const pick = (r, block) => ['background', 'background-color', 'color'].forEach((prop) => {
    const el = r.style && r.style.getPropertyValue(prop) ? elOf(r.selectorText) : null;
    if (area(el) > 0) found.push({ rule: r, block, el, prop, score: (prop === 'color' ? 0 : 1e9) + area(el) });
  });
  const walk = (rules, block) => Array.prototype.forEach.call(rules, (r) => {
    if (r.selectorText) pick(r, block);
    else if (r.cssRules) walk(r.cssRules, block);
  });
  const effective = (c) => {
    const st = c.rule.style;
    const old = st.getPropertyValue(c.prop);
    const prio = st.getPropertyPriority(c.prop);
    const seen = c.prop === 'background' ? 'background-color' : c.prop;
    const before = getComputedStyle(c.el).getPropertyValue(seen);
    st.setProperty(c.prop, '#ff00ff', prio);
    const after = getComputedStyle(c.el).getPropertyValue(seen);
    st.setProperty(c.prop, old, prio);
    return before !== after;
  };
  sheets.forEach((s) => walk(s.cssRules, s.ownerNode.getAttribute('data-src')));
  // 전환 효과가 있으면 계산 값이 바로 바뀌지 않으므로 시험 동안 끔
  const still = document.createElement('style');
  still.textContent = '*{transition:none !important}';
  document.head.appendChild(still);
  const hits = found.sort((x, y) => y.score - x.score).filter((c) => shows(c) && effective(c)).slice(0, 3);
  still.remove();
  return hits.map((h) => ({ selector: h.rule.selectorText, prop: h.prop, value: '#ff00ff', block: h.block }));
}
// 페이지 안에서 돎. 계산 값과, 지금 화면에 적용되는 디자인 블록의 이름(적용 순서)
function readProbe(s) {
  const el = document.querySelector(s.selector);
  const on = Array.prototype.filter.call(document.querySelectorAll('style[data-src]:not([data-role])'), (b) =>
    b.sheet && !b.sheet.disabled && (!b.media || matchMedia(b.media).matches));
  const names = on.map((b) => b.getAttribute('data-src'));
  window.__mock.designCopies().forEach((c) => c.blocks.forEach((n) => { if (names.indexOf(n) < 0) names.push(n); }));
  const r = el ? el.getBoundingClientRect() : null;
  return { value: el ? getComputedStyle(el).getPropertyValue(s.prop).trim() : null, on: names,
    box: r && { left: r.left, top: r.top, right: r.right, bottom: r.bottom } };
}
// 페이지 안에서 돎. 앱이 link 로 또 부른 디자인 CSS 는 고칠 수 없는 사본이고 블록을 덮으므로, 끄고 그 블록을 켬
function useCopiedBlocks() {
  window.__mock.designCopies().forEach((c) => {
    c.sheet.disabled = true;
    document.querySelectorAll('style[data-src]').forEach((b) => {
      if (c.blocks.indexOf(b.getAttribute('data-src')) >= 0) { b.media = ''; b.disabled = false; }
    });
  });
}
// 요소의 자리(화면 안) 안에서만 센 다른 화소 비율
function elementDiff(box, a, b) {
  const cut = (v, max) => Math.min(Math.max(v, 0), max);
  const [x, y] = [cut(Math.floor(box.left), a.w), cut(Math.floor(box.top), a.h)];
  const [w, h] = [cut(Math.ceil(box.right), a.w) - x, cut(Math.ceil(box.bottom), a.h) - y];
  let diff = 0;
  for (let i = 0; i < w * h; i++) if (!samePixel(a, b, x + (i % w), y + Math.floor(i / w), PIXEL_TOL)) diff++;
  return diff ? diff / (w * h) : 0;
}
function lookProbe(env, url, spec, o, readyMs) {
  return withPage(env, 'edit', o, async (page) => {
    const tm = await gotoTimed(page, url, o, readyMs);
    const st = await settle(page, o);
    const seen = await ask(page, o, readProbe, spec);
    return Object.assign(seen, { png: decodePng(st.raw), readyMs: tm.readyMs });
  });
}
function probeSpec(env, o) {
  if (o.editProbe !== 'auto') return [parseProbe(o.editProbe)];
  return withPage(env, 'edit', o, async (page) => {
    await gotoTimed(page, env.fileUrl, o);
    await settle(page, o); // load 뒤에 넣는 link 를 기다림
    await ask(page, o, useCopiedBlocks);
    return ask(page, o, findColorRule);
  });
}
// 후보 하나를 사본에 적용해 원래 파일과 비교
async function tryProbe(env, o, spec, noiseLimit) {
  const a = await lookProbe(env, env.fileUrl, spec, o);
  const edited = editDesign(env.html, spec, a.on);
  if (!edited.html) return null;
  const copy = path.join(env.tmp, 'edit-probe.html');
  fs.writeFileSync(copy, edited.html);
  const b = await lookProbe(env, pathToFileURL(copy).href, spec, o, o.ready && a.readyMs === null ? READY_AGAIN_MS : 0);
  const d = Object.assign({}, spec, { method: edited.method, block: edited.block, before: a.value, after: b.value,
    diffRatio: diffRatio(a.png, b.png, PIXEL_TOL), noiseLimit, judge: '계산 값이 바뀌고, 화면이나 고친 요소의 자리의 화소 차이가 한도를 넘음' });
  if (a.value === b.value) return { changed: false, detail: d };
  return { changed: d.diffRatio > noiseLimit || (!!a.box && await smallProbe(env, o, spec, a, b, d)), detail: d };
}
// 고친 요소가 작으면 화면 전체의 차이는 한도에 못 미침. 요소의 자리만 다시 보고, 한도는 고치지 않은 파일을 한 번 더 찍어 정함
async function smallProbe(env, o, spec, a, b, d) {
  const again = await lookProbe(env, env.fileUrl, spec, o, o.ready && a.readyMs === null ? READY_AGAIN_MS : 0);
  d.elementDiffRatio = elementDiff(a.box, a.png, b.png);
  d.elementNoiseLimit = Math.max(2 * elementDiff(a.box, a.png, again.png), MIN_NOISE);
  return d.elementDiffRatio > d.elementNoiseLimit;
}
function noProbeReason(env, specs) {
  if (!specs.length) return NO_COLOR_RULE;
  return parseSingle(env.html).design.length ? '진입 페이지에 켜진 디자인 블록이 없음' : '디자인 블록이 없음';
}
async function runProbes(env, o, noiseLimit) {
  const specs = await probeSpec(env, o);
  let last = null;
  for (let i = 0; i < specs.length; i++) {
    const r = await tryProbe(env, o, specs[i], noiseLimit);
    if (r) last = Object.assign(r, { tried: i + 1 });
    if (r && r.changed) break;
  }
  if (!last) return { editProbe: 'not-found', editDetail: { specs, reason: noProbeReason(env, specs) } };
  return { editProbe: last.changed ? 'changed' : 'unchanged', editDetail: Object.assign(last.detail, { tried: last.tried }) };
}
async function editProbe(env, o, noiseLimit, dead) {
  if (!o.editProbe) return { editProbe: null };
  if (o.editProbe === 'auto' && hasNoDesign(parseSingle(env.html))) return { editProbe: 'skipped', editDetail: { reason: NO_DESIGN } };
  if (dead) return { editProbe: 'timeout', editDetail: { reason: 'timeout', error: dead } };
  try { return await runProbes(env, o, noiseLimit); } catch (e) {
    if (!isTimeout(e)) throw e;
    return { editProbe: 'timeout', editDetail: failureOf(env, e) };
  }
}

// ---------- 브라우저: 단계 ----------

// 단일 파일은 빈 폴더의 사본으로 엶. 옆에 있는 파일을 읽어 놓친 파일이 가려지거나 검사 도중 파일이 바뀌는 일을 막음
function newEnv(o, input, parsed) {
  const cfg = readConfig(parsed);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'check-single-'));
  const file = path.join(tmp, 'single', path.basename(o.file));
  return { html: input.html, file, fileUrl: pathToFileURL(file).href, cfg, tmp, server: null, launching: null, browser: null, stopping: null,
    ctx: {}, navRecs: [], orig: false, origSeed: { source: null, keys: 0 }, table: null };
}
// 단일 파일 설정 storage 를 원본 페이지에도 같은 규칙으로 넣는 init 스크립트(앱보다 먼저, 키가 없을 때만).
// 저장소 접근 예외는 무시. 넣을 키가 없으면 source 는 null
export function storageInitScript(storage) {
  const data = { local: (storage && storage.local) || {}, session: (storage && storage.session) || {} };
  const keys = Object.keys(data.local).length + Object.keys(data.session).length;
  if (!keys) return { source: null, keys: 0 };
  const source = '(function (d) { ["local", "session"].forEach(function (a) { Object.keys(d[a]).forEach(function (k) {\n' +
    '  try { var s = window[a + "Storage"]; if (s.getItem(k) === null) s.setItem(k, String(d[a][k])); } catch (e) {}\n' +
    '}); }); })(' + JSON.stringify(data) + ');';
  return { source, keys };
}
// Windows 의 Chrome, Edge, Chromium 전체판(153 이상)은 새 프로필로 뜨면 빈 암호로 로그온해 봄. 로그온 실패로 세어 여러 번이면 계정이 잠기므로,
// 그 답을 미리 쓴 프로필로 띄움. headless shell 은 해 보지 않음. 영구 컨텍스트의 browser() 가 null 인 옛 playwright 는 그대로 띄움
async function launchSeeded(chromium, opts, tmp) {
  const profile = fs.mkdtempSync(path.join(tmp, 'profile-'));
  const answer = { password_manager: { os_password_blank: false, os_password_last_changed: '9223372036854775807' } };
  fs.writeFileSync(path.join(profile, 'Local State'), JSON.stringify(answer), { flag: 'wx' });
  const ctx = await chromium.launchPersistentContext(profile, opts);
  const browser = ctx.browser();
  if (browser) return browser;
  await ctx.close();
  return chromium.launch(opts);
}
// Chromium 이 임시 폴더에 만드는 .org.chromium.* 폴더는 강제로 끝나면 남으므로, 끝에 지우는 폴더(tmp)를 임시 폴더로 줌.
// 거기 두는 소켓의 경로는 104바이트쯤을 넘을 수 없어, 그 폴더에서 띄우고 '.' 으로 줌. MAC_ 이름은 macOS 의 Chromium 이 읽음
// 신호는 stopRun 이 다룸. playwright 의 처리는 임시 폴더를 지우기 전에 끝내거나(SIGINT) 끝내지 않음(SIGTERM, SIGHUP).
// platform 은 시험이 줌
export async function launchBrowser(found, args, tmp, platform) {
  const chromium = found.pw.mod.chromium;
  const opts = { headless: true, executablePath: path.resolve(found.cr.path), args, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false };
  if ((platform || process.platform) === 'win32') return /headless[-_]shell/i.test(path.basename(opts.executablePath)) ? chromium.launch(opts) : launchSeeded(chromium, opts, tmp);
  opts.env = Object.assign({}, process.env, { TMPDIR: '.', MAC_CHROMIUM_TMPDIR: '.' });
  const cwd = process.cwd();
  process.chdir(tmp);
  try { return await chromium.launch(opts); } finally { process.chdir(cwd); }
}
// 중간에 실패해도 closeEnv 가 띄운 것만 닫도록 env 에 하나씩 채움
async function startEnv(env, o, input, found) {
  const built = env.cfg && env.cfg.mock;
  const mock = input.mock || built;
  if (o.compareServe) env.server = await startServer(o.compareDir, mock); // 실행 인자에 포트가 들어가 브라우저보다 먼저
  env.launching = launchBrowser(found, blockArgs(env.server), env.tmp);
  env.browser = await env.launching;
  if (!o.compareDir) return;
  env.orig = true;
  env.origBase = env.server ? env.server.url : pathToFileURL(path.resolve(o.compareDir)).href.replace(/\/?$/, '/');
  env.table = env.server ? env.server.state : serverState(o.compareDir, mock);
  env.missStatus = (built && built.missStatus) || 404;
  env.origSeed = storageInitScript(env.cfg && env.cfg.storage);
}
// 잠긴 파일은 fs.promises.rm 이 기다렸다 다시 시도함. 못 지워도 끝난 검사의 결과를 바꾸지 않음
async function closeEnv(env, ms) {
  if (env.browser) await limited(env.browser.close(), ms, '브라우저 닫기').catch(() => {});
  if (env.server) await limited(env.server.close(), ms, '검사 서버 닫기').catch(() => {});
  try { await fs.promises.rm(env.tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { warnLeft(env, e); }
}
function warnLeft(env, e) { process.stderr.write('경고: 임시 폴더를 지우지 못함. 직접 지우세요: ' + env.tmp + ' (' + errText(e) + ')\n'); }
// 신호를 받으면 띄우는 중인 브라우저까지 닫고 임시 폴더를 지운 뒤 끝냄
async function stopRun(env, signal) {
  process.stderr.write('check-single: ' + signal + ' 을 받아 멈춤\n');
  if (env.launching) await limited(env.launching.then((b) => { env.browser = b; }), STOP_MS, '브라우저 띄우기').catch(() => {});
  await closeEnv(env, STOP_MS);
  quitNow(env, signal);
}
// 아직 떠 있는 브라우저는 playwright 가 exit 때 죽이므로, 그 뒤에 걸어 남은 것을 한 번 더 지움
function quitNow(env, signal) {
  process.once('exit', () => { try { removeTree(env.tmp); } catch (e) { warnLeft(env, e); } });
  process.exit(128 + os.constants.signals[signal]);
}
// 한 번 더 받으면 기다리지 않고 끝냄. 돌려주는 함수는 신호 처리를 거둠
function watchSignals(env) {
  const on = (signal) => { if (env.stopping) quitNow(env, signal); else env.stopping = stopRun(env, signal); };
  STOP_SIGNALS.forEach((s) => process.on(s, on));
  return () => STOP_SIGNALS.forEach((s) => process.removeListener(s, on));
}
function badExplicit(o, pw, cr) {
  if (o.playwright && pw.reason !== 'arg') {
    const old = pw.refused.find((x) => x.reason === 'arg');
    return old ? old.text : '--playwright 로 준 경로에서 playwright 를 못 찾음: ' + o.playwright;
  }
  if (o.chromium && cr && cr.reason !== 'arg') return '--chromium 으로 준 실행 파일이 없음: ' + o.chromium;
  return null;
}
function locate(o) {
  const pw = findPlaywright({ arg: o.playwright, env: process.env.SINGLE_MOCKUP_PLAYWRIGHT, cwd: process.cwd() });
  const cr = pw.mod ? findChromium({ arg: o.chromium, env: process.env.SINGLE_MOCKUP_CHROMIUM, defaultPath: defaultChromium(pw.mod),
    browsersPath: process.env.PLAYWRIGHT_BROWSERS_PATH }) : null;
  const bad = badExplicit(o, pw, cr);
  if (bad) return { skip: { ran: false, fatal: true, reason: bad, searched: pw.searched.concat(cr ? cr.searched : []) } };
  if (!pw.mod) return { skip: { ran: false, reason: pw.reason, searched: pw.searched } };
  if (!cr.path) return { skip: { ran: false, reason: cr.reason, playwright: pw.path, searched: pw.searched.concat(cr.searched) } };
  return { pw, cr, skip: null };
}
function entryLimit(sum, cfg) {
  const d = sum.detail.find((x) => x.source === 'page' && cfg && x.page === cfg.entry);
  return d && typeof d.noiseLimit === 'number' ? d.noiseLimit : MIN_NOISE;
}
// 페이지 검사에서 연 원본의 오류를 페이지마다 모음
function origErrorsByPage(env, visits) {
  const out = Object.create(null);
  visits.filter((v) => v.orig).forEach((v) => {
    const page = pageOf(env, v.target);
    out[page] = (out[page] || []).concat(v.orig.errors);
  });
  return out;
}
// 저장소를 이어 쓰는 원본에서 진입 페이지와 pages 를 두 바퀴 엶. 이동 시험처럼 다른 페이지를 거친 방문과 다시 방문의 오류, 실패한 요청.
// 페이지 검사에 없던 페이지(--pages 로 뺀 것)도 여기서 봄. 멈춘 페이지는 거기까지의 것만
async function revisitOriginal(env, o, pages) {
  const seen = { errors: Object.create(null), failed: new Set() };
  const wait = Object.create(null);
  const round = Array.from(new Set([pageOf(env, {})].concat(pages))).filter(Boolean);
  round.forEach((page) => { seen.errors[page] = []; });
  for (const page of round.concat(round)) {
    if (wait[page] === null) continue;
    try {
      const v = await visitOriginal(env, o, { page, query: '', hash: '' }, wait[page], 'origAgain');
      if (v.readyMissing) wait[page] = READY_AGAIN_MS;
      seen.errors[page] = seen.errors[page].concat(v.rec.errors);
      v.rec.failed.forEach((u) => seen.failed.add(apiRel(u, env.origBase)));
    } catch (e) {
      if (!isTimeout(e)) throw e;
      wait[page] = null;
    }
  }
  return seen;
}
// 이동 시험의 오류마다 inOriginal 을 채움. 첫 방문의 원본에 없는 것만 다시 방문한 원본과 견줌
async function markNavErrors(env, o, errors, visits) {
  if (!env.orig) { errors.forEach((e) => { e.inOriginal = null; }); return; }
  const first = origErrorsByPage(env, visits);
  errors.forEach((e) => { e.inOriginal = inOriginal(env, e, first[e.page] || []); });
  const left = errors.filter((e) => !e.inOriginal);
  if (!left.length) return;
  const again = await revisitOriginal(env, o, left.map((e) => e.page));
  // 없는 파일의 오류 글은 http 와 file 이 다르므로 원본에서도 실패한 요청인지로 봄
  const missing = (e) => /^Failed to load resource/.test(e.text) && again.failed.has(singleWhere(e.url));
  left.forEach((e) => { e.inOriginal = inOriginal(env, e, again.errors[e.page] || []) || missing(e); });
}
// 쪽 이동 시험 페이지의 오류는 페이지 검사에서 찾은 놓친 요청과 쪽 이동 중 바깥 요청으로 설명되는지 보고,
// 남은 것은 오류가 난 페이지의 원본 오류(query, hash 무관)와 견줌
async function navErrorSummary(env, o, sum, nav, visits) {
  const l = sum.lists;
  const keys = errorKeys([].concat(l.missedFiles, l.missedFilesExcluded, l.apiMisses, l.outward, l.nativeMisses, nav.navOutward));
  const unexplained = leftErrors(nav.navErrors, keys, o);
  await markNavErrors(env, o, unexplained, visits);
  l.navOutward = nav.navOutward;
  l.navConsoleErrors = nav.navErrors;
  l.navUnexplained = unexplained;
  return { navOutward: nav.navOutward.length, navConsoleErrors: nav.navErrors.length, navConsoleErrorsUnexplained: unexplained.length,
    navConsoleErrorsExtra: env.orig ? unexplained.filter((e) => !e.inOriginal).length : null };
}
function allowReport(o) {
  const line = (a) => ({ kind: a.kind, value: a.value, reason: a.reason });
  return { allowed: o.allowList.filter((a) => a.items.length).map((a) => Object.assign(line(a), { items: a.items })),
    allowUnused: o.allowList.filter((a) => !a.items.length).map(line) };
}
async function inspect(env, o, found) {
  const first = await visitAll(env, o);
  const t0 = Date.now();
  const visits = first.concat(await visitStored(env, o, first));
  const sum = Object.assign(summarize(env, visits, o), { storedMs: Date.now() - t0 });
  const dead = deadEntry(env, visits);
  const nav = await navTests(env, o, dead);
  const navSum = await navErrorSummary(env, o, sum, nav, visits);
  delete nav.navOutward;
  delete nav.navErrors;
  const edit = await editProbe(env, o, entryLimit(sum, env.cfg), dead);
  sum.lists.serverErrors = env.server ? env.server.state.errors : [];
  return Object.assign({ ran: true, playwright: found.pw.path, playwrightReason: found.pw.reason, chromium: found.cr.path,
    chromiumReason: found.cr.reason, chromiumNote: found.cr.note || null, compare: env.origBase || null,
    clock: o.clock || null, origStorageSeeded: env.origSeed.keys, serverErrors: sum.lists.serverErrors.length }, sum, nav, navSum, allowReport(o), edit);
}
async function runBrowser(o, input, parsed) {
  const found = locate(o);
  if (found.skip) return found.skip;
  const env = newEnv(o, input, parsed);
  const unwatch = watchSignals(env);
  try {
    fs.mkdirSync(path.dirname(env.file));
    fs.writeFileSync(env.file, input.bytes);
    await startEnv(env, o, input, found);
    return await inspect(env, o, found);
  } catch (e) {
    return { ran: false, fatal: true, reason: '브라우저 단계 오류: ' + errText(e) };
  } finally {
    if (!env.stopping) await closeEnv(env, CLOSE_MS);
    if (env.stopping) await env.stopping; // stopRun 이 프로세스를 끝냄
    unwatch();
  }
}
const FAIL_RULES = [
  ['pages', (b) => b.pagesFailed.length > 0],
  ['outward', (b) => b.outward > 0],
  ['missedFiles', (b) => b.missedFiles > 0],
  ['apiMisses', (b) => b.apiMissesNotAllowed > 0],
  ['storageMisses', (b) => b.storageMissesNotAllowed > 0],
  ['consoleErrors', (b, o) => (o.compareDir ? b.consoleErrorsExtra : b.consoleErrorsUnexplained) > 0],
  ['diff', (b) => b.diffOverOwnLimit.length > 0],
  ['apiMissesExtra', (b, o) => !!o.compareDir && !o.compareServe && b.apiMissesExtra > 0],
  ['editProbe', (b, o) => !!o.editProbe && b.editProbe !== 'changed' && b.editProbe !== 'skipped'],
  ['nav', (b) => Object.keys(b.nav).some((k) => b.nav[k] === 'fail')],
  ['navOutward', (b) => b.navOutward > 0],
  ['navConsoleErrors', (b, o) => (o.compareDir ? b.navConsoleErrorsExtra : b.navConsoleErrorsUnexplained) > 0],
  ['historySecurityErrors', (b) => b.historySecurityErrors > 0],
  ['readyMissing', (b) => (b.detail || []).some((d) => d.readyMissing === true) ||
    (b.storedDetail || []).some((d) => d.readyMissing === true && d.origReadyMissing === false)]
];
export function browserFailures(b, o) { return FAIL_RULES.filter((r) => r[1](b, o)).map((r) => r[0]); }

// ---------- 명령 ----------

function shortBrowser(b) {
  const s = Object.assign({}, b);
  delete s.lists;
  delete s.detail;
  delete s.storedDetail;
  delete s.navDetail;
  delete s.editDetail;
  s.pagesFailed = b.pagesFailed.length;
  return s;
}
// 이름 목록을 표준 오류 한 줄로. 비었으면 쓰지 않음
function printList(label, items) {
  if (!items.length) return;
  process.stderr.write(label + ' ' + items.length + '건: ' + items.slice(0, 10).join(', ') + (items.length > 10 ? ' 외' : '') + '\n');
}
function printBrowserLists(b) {
  printList('실패한 페이지', b.pagesFailed.map((f) => (f.target.page || '(진입)') + '(' + (f.side === 'original' ? '원본 ' : '') + f.reason + ': ' + f.error + ')'));
  printList('녹화 밖 API(면제 없음)', b.lists.apiMissesNotAllowed);
  printList('막힌 소켓과 비콘(종료 코드는 안 바뀜)', b.lists.blockedConnections);
  printList('넣지 못한 저장소 키', b.lists.storageMisses);
  printList('검사 서버가 500 으로 답한 요청', b.lists.serverErrors);
  if (b.editProbe === 'not-found') process.stderr.write('편집 시험: ' + b.editDetail.reason + '\n');
  if (b.editProbe === 'skipped') process.stderr.write('편집 시험 건너뜀: ' + b.editDetail.reason + '\n');
  if (!b.readyChecked) process.stderr.write('경고: --ready 가 없어 불러오는 중인 화면을 봤을 수 있음. 화면이 다 그려졌을 때만 있는 선택자를 주세요\n');
  printList('경고: 쓰이지 않은 면제 줄', b.allowUnused.map((a) => a.kind + ' ' + a.value));
}
// 화면마다 열어 볼 그림과, 그림을 열지 않았을 때 쓸 수 있는 말. 화소 비교만 하고 눈으로 봤다고 적는 일을 막음
function printShots(o, b) {
  const seen = b.detail.filter((d) => d.shots && d.shots.length);
  if (!o.shots || !b.compare || !seen.length) return;
  const lines = seen.map((d) => '  ' + screenOf(d) + ': ' + d.shots.filter((f) => /-(single|original-1)\.png$/.test(f)).map((f) => '"' + path.resolve(o.shots, f) + '"').join(', '));
  process.stderr.write(['[볼 그림] 화면마다 그림을 모두 이미지 보기 도구로 엶'].concat(lines, '[적을 말] 눈으로 봤다는 말은 그림을 연 화면의 이름과 함께만 씀. 열지 않은 화면은 아래 줄로 적음',
    '  눈으로 안 봄(미확인): <화면 이름>. 화소 비교만 함(화면 ' + seen.length + '개의 차이 최대 ' + b.maxDiffRatio + ', 한도를 넘은 화면 ' + b.diffOverOwnLimit.length + '개)').join('\n') + '\n');
}
function printReasons(st, browser) {
  st.checks.filter((c) => !c.ok).forEach((c) => process.stderr.write('정적 검사 실패 ' + c.name + '\n'));
  st.checks.filter((c) => c.warning).forEach((c) => process.stderr.write('경고: ' + c.warning + '\n'));
  if (!browser.ran) process.stderr.write('브라우저 검사 안 함: ' + browser.reason + '\n');
  else if (browser.failed.length) process.stderr.write('브라우저 검사 실패: ' + browser.failed.join(', ') + '\n');
  if (browser.ran) printBrowserLists(browser);
  if (browser.navSkipped && browser.navSkipped.length) {
    process.stderr.write('쪽 이동 시험 건너뜀: ' + browser.navSkipped.map((k) => k + '(' + (browser.navDetail[k] || '') + ')').join(', ') + '\n');
  }
}
function printRecording(rec) {
  if (!rec) return;
  rec.gaps.forEach((g) => printList('경고: 녹화가 모자람 ' + g.kind, g.paths || []));
  printList('경고: 녹화 때 열지 않은 페이지(API 를 부르지 않는 페이지면 괜찮음)', rec.pagesNotRecorded);
  if (rec.startedByReload) process.stderr.write('확인: 녹화가 새로 고침으로 시작함. 단일 파일의 첫 화면을 조작하기 전 실제 서비스의 첫 화면과 견주세요\n');
}
function finish(o, t0, st, browser) {
  if (browser.ran) browser.failed = browserFailures(browser, o);
  let exit = st.fail || (browser.failed && browser.failed.length) ? 1 : 0;
  if (browser.fatal || (!browser.ran && o.browser === 'on')) exit = 2;
  const report = { tool: 'check-single', ok: exit === 0, exit, ms: Date.now() - t0, file: path.resolve(o.file),
    fileSha256: o.fileSha256, mockRoutes: o.mockRoutes, recording: o.recording, static: { pass: st.pass, fail: st.fail, checks: st.checks }, browser,
    partial: !browser.ran };
  printReasons(st, browser);
  printRecording(o.recording);
  if (browser.ran) printShots(o, browser);
  if (o.json) writeJson(o.json, report);
  printResult(Object.assign({}, report, { static: { pass: st.pass, fail: st.fail },
    browser: browser.ran ? shortBrowser(browser) : browser }));
  return exit;
}
// playwright 와 브라우저도 임시 폴더를 환경 변수로 정하므로 함께 옮김
function moveTmp(dir) {
  if (!dir) return;
  const abs = path.resolve(dir);
  try { fs.mkdirSync(abs, { recursive: true }); } catch (e) { throw new CheckError('--tmp 폴더를 만들 수 없음: ' + dir + ' (' + e.message + ')'); }
  ['TMPDIR', 'TEMP', 'TMP'].forEach((k) => { process.env[k] = abs; });
}
function recordedClock(parsed) {
  const cfg = readConfig(parsed);
  if (!cfg || !cfg.clock) throw new CheckError('--clock recorded 인데 단일 파일에 녹화 시각이 없음. --clock <ISO> 를 주거나 시계를 넣어 다시 빌드하세요');
  return cfg.clock;
}
async function main(argv) {
  const t0 = Date.now();
  let file = null;
  try {
    const o = readArgs(argv);
    if (o.help) { process.stdout.write(USAGE + '\n'); return 0; }
    guardOutputs(o);
    file = o.json;
    const input = loadInputs(o);
    moveTmp(o.tmp);
    o.stateLines = input.states;
    o.allowList = input.allowList;
    o.fileSha256 = input.sha256;
    o.mockRoutes = input.mock ? input.mock.routes.length : null;
    const st = runStatic(input.html, { maxMb: o.maxMb, forbidTerms: input.terms, forbidAllow: input.allow });
    o.recording = recordingOf(input.mock, readConfig(st.parsed));
    if (o.clock === 'recorded') o.clock = recordedClock(st.parsed);
    const browser = o.browser === 'off' ? { ran: false, reason: '--browser off' } : await runBrowser(o, input, st.parsed);
    return finish(o, t0, st, browser);
  } catch (e) {
    return reportFailure({ tool: 'check-single', exit: 2, t0, message: e.message, error: errText(e),
      log: 'check-single: ' + e.message + (e instanceof CheckError ? '\n' + USAGE : ''), file });
  }
}

// realpath 가 읽지 못하는 경로는 resolve 로 견줌. false 로 답하면 아무 일도 안 하고 종료 0 이 됨
function invokedDirectly() {
  const ranAs = (p) => { try { return fs.realpathSync(p); } catch (e) { return path.resolve(p); } };
  return Boolean(process.argv[1]) && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url));
}

if (invokedDirectly()) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
