// check-single.mjs 브라우저 단계의 계약 시험(node:test): 바깥 차단, 녹화 밖 API, 면제, 대상별 콘솔 비교, 소켓과 저장소 기록,
// 멈춘 페이지의 상한, 늦은 화면, 그려짐 판정, 임시 폴더. 런타임의 이동, 주소, 재조회도 원본과 견줌.
// 시험마다 작은 사이트를 임시 폴더에 만들어 빌드하고 검사 도구를 자식 프로세스로 돌림
import test from 'node:test';
import assert from 'node:assert';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as bs from './build-single.mjs';
import { decodePng, startServer } from './check-single.mjs';
import { cp949 } from '../../../scripts/test-fixtures/cp949-bytes.mjs';
import { found, needBrowser, openBrowser } from '../../../scripts/test-fixtures/find-browser.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const CS = path.join(here, 'check-single.mjs');
const CSS = 'body { margin: 0; color: #123456; }\np { font-size: 20px; }\n';
const page = (script, body) => '<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>t</title><link rel="stylesheet" href="a.css">' +
  '</head><body><p>본문</p>' + (body || '') + '<script src="' + script + '"></script></body></html>\n';
const link = (name, more) => '<link rel="stylesheet" href="' + name + '.css"' + (more || '') + '>';
const titlePage = (links) => '<!DOCTYPE html><html><head><meta charset="utf-8"><title>t</title>' + links + '</head><body><h1>제목</h1><p>본문</p></body></html>';
const route = (method, p, body, status) => ({ method, path: p, query: '', seq: [{ status: status || 200, headers: { 'X-Kind': 'rec' }, body, enc: 'utf8' }] });
const table = (...routes) => ({ version: 1, apiPrefixes: ['/api'], routes });

// 사이트와 응답 표를 쓰고 단일 HTML 로 묶음. files: {경로: 글}
function setup(t, files, mock, extra) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const at = (name) => path.join(dir, name);
  fs.mkdirSync(at('site'));
  for (const [name, text] of Object.entries(Object.assign({ 'a.css': CSS }, files))) {
    fs.mkdirSync(path.dirname(path.join(dir, 'site', name)), { recursive: true });
    fs.writeFileSync(path.join(dir, 'site', name), text);
  }
  fs.writeFileSync(at('mock.json'), JSON.stringify(mock || table()));
  fs.writeFileSync(at('states.txt'), '# 상태 없음\n');
  bs.build(bs.readArgs([at('site'), '--entry', 'index.html', '--mock', at('mock.json'), '--out', at('o.html')].concat(extra || [])));
  return { at, site: at('site'), compare: ['--compare-dir', at('site'), '--compare-serve', '--mock', at('mock.json')] };
}
// 시험 안의 서버가 답할 수 있게 비동기로 돌림. {status, stderr, br: 보고의 browser}
// outer 는 도구가 물려받는 임시 폴더. watch 는 도는 동안 20ms 마다 부름. autoStates 는 상태 목록 없이 돌림
function check(s, args, allow, { outer, watch, autoStates } = {}) {
  const json = s.at('r.json');
  if (allow) fs.writeFileSync(s.at('allow.txt'), allow);
  const argv = [CS, s.at('o.html'), '--browser', 'on', '--playwright', found.pw, '--chromium', found.cr,
    '--settle-max-ms', '800', '--json', json].concat(autoStates ? [] : ['--states', s.at('states.txt')], allow ? ['--allow', s.at('allow.txt')] : [], args || []);
  return new Promise((resolve) => {
    const env = Object.assign({}, process.env, outer ? { TMPDIR: outer, TEMP: outer, TMP: outer } : {});
    const child = spawn(process.execPath, argv, { stdio: ['ignore', 'ignore', 'pipe'], env });
    const timer = watch && setInterval(watch, 20);
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (d) => { stderr += d; });
    child.on('close', (status) => {
      clearInterval(timer);
      const report = fs.existsSync(json) ? JSON.parse(fs.readFileSync(json, 'utf8')) : {}; // 신호로 멈추면 보고가 없음
      resolve({ status, stderr, report, br: report.browser });
    });
  });
}
function assertRun(r, status, failed) {
  assert.deepStrictEqual([r.status, r.br.failed], [status, failed], r.stderr + JSON.stringify(r.br.lists || r.br, null, 1));
}
// 바깥 서버. 닿은 연결과 요청, STUN(UDP)을 모두 적음
async function outside(t) {
  const hits = [];
  const server = http.createServer((req, res) => {
    hits.push(req.method + ' ' + req.url);
    res.writeHead(200, { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' });
    res.end('실제 서버');
  });
  server.on('connection', () => hits.push('연결'));
  server.on('upgrade', (req, socket) => { hits.push('UPGRADE ' + req.url); socket.destroy(); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const udp = dgram.createSocket('udp4').on('message', () => hits.push('UDP'));
  await new Promise((resolve) => udp.bind(0, '127.0.0.1', resolve));
  t.after(() => udp.close());
  return { hits, host: '127.0.0.1:' + server.address().port, stun: 'stun:127.0.0.1:' + udp.address().port };
}

// ---------- 원본판의 바깥 요청 ----------

// 답은 console.error 로 남겨 단일판과 원본판을 대상별 콘솔 비교로 견줌
const OUTWARD_APP = ({ host, stun }) => `var H = "http://${host}", W = "ws://${host}";
function say(k, p) {
  p.then(function (r) { return r.text().then(function (b) { console.error(k + " " + r.status + " " + b + " " + r.headers.get("x-kind")); }); })
    .catch(function (e) { console.error(k + " 거절 " + e.message); });
}
say("get", fetch(H + "/api/none"));
say("auth", fetch(H + "/api/save", { method: "POST", headers: { Authorization: "Bearer x", "Content-Type": "application/json" }, body: "{}" }));
say("cred", fetch(H + "/api/me", { credentials: "include" }));
new EventSource(H + "/sse");
new WebSocket(W + "/socket");
var worker = "fetch('" + H + "/worker').catch(function () {}); new WebSocket('" + W + "/worker-socket');";
new Worker(URL.createObjectURL(new Blob([worker])));
var rtc = new RTCPeerConnection({ iceServers: [{ urls: "${stun}" }] });
rtc.createDataChannel("a");
rtc.createOffer().then(function (d) { return rtc.setLocalDescription(d); });
addEventListener("pagehide", function () {
  navigator.sendBeacon(H + "/beacon", "a");
  fetch(H + "/keep", { method: "POST", keepalive: true, body: "a" }).catch(function () {});
});
`;

test('원본판과 단일판의 바깥 요청 10종은 바깥 서버에 닿지 않고, 답은 응답 표나 missStatus 로 두 판이 같음', async (t) => {
  if (!needBrowser(t)) return;
  const out = await outside(t);
  const mock = Object.assign(table(route('POST', '/api/save', '저장됨', 201), route('GET', '/api/me', '나')), { missStatus: 410 });
  const s = setup(t, { 'index.html': page('app.js'), 'app.js': OUTWARD_APP(out) }, mock);
  for (const mode of [s.compare, ['--compare-dir', s.site, '--mock', s.at('mock.json')]]) {
    const { br, stderr } = await check(s, mode);
    assert.deepStrictEqual(out.hits, [], mode.join(' '));
    const said = br.lists.consoleErrors.filter((e) => /^(get|auth|cred) /.test(e.text)).map((e) => [e.text, e.inOriginal]).sort();
    assert.deepStrictEqual(said, [['auth 201 저장됨 rec', true], ['cred 200 나 rec', true], ['get 410  null', true]], stderr);
    assert.deepStrictEqual(br.failed, ['outward', 'apiMisses']); // 단일판의 Worker 는 런타임이 닿지 않아 바깥 요청으로 셈
    assert.deepStrictEqual(br.lists.apiMissesNotAllowed, ['GET /api/none']);
    const seen = ['/api/none', '/api/save', '/api/me', '/sse', '/worker'].filter((p) => !br.lists.origOutward.includes('http://' + out.host + p));
    assert.deepStrictEqual([seen, br.origOutward], [[], br.lists.origOutward.length]);
    assert.ok(br.lists.origOutward.every((u) => u.includes(out.host)), JSON.stringify(br.lists.origOutward));
  }
});

// 상태 글을 화면과 콘솔에 쓰는 앱
const STATUS_APP = `var note = document.createElement("div"); document.body.appendChild(note);
function say(text) { note.textContent += text + " / "; console.error("상태 " + text); }
["/api/none", "/api/own", "/api/h2", "n.json", "https://other.example.test/api/gone", "https://other.example.test/none"].reduce(function (p, u) {
  return p.then(function () { return fetch(u); }).then(function (r) {
    say(u + " " + r.status + " [" + r.statusText + "]");
    return new Promise(function (done) {
      var x = new XMLHttpRequest(); x.open("GET", u);
      x.onload = function () { say("xhr " + x.status + " [" + x.statusText + "]"); done(); };
      x.send();
    });
  });
}, Promise.resolve()).then(function () { note.className = "ok"; });
`;
test('녹화한 상태 글(statusText)이 단일판과 원본판의 fetch, XHR 에서 같아 화면과 콘솔 비교를 통과함', async (t) => {
  if (!needBrowser(t)) return;
  const said = (r, statusText) => { r.seq[0].statusText = statusText; return r; };
  const home = 'https://home.example.test';
  const mock = Object.assign(table(said(route('GET', '/api/none', 'x', 404), 'Not Found'), said(route('GET', '/api/own', 'x', 409), 'Busy now'), said(route('GET', '/api/h2', 'x'), ''),
    Object.assign(said(route('GET', '/api/gone', 'x', 410), 'Gone'), { origin: 'https://other.example.test' })), { pageOrigin: home });
  mock.routes.slice(0, 3).forEach((r) => { r.origin = home; });
  const s = setup(t, { 'index.html': page('app.js'), 'app.js': STATUS_APP, 'n.json': '1' }, mock);
  const { status, br, stderr } = await check(s, s.compare.concat('--ready', '.ok'), 'api\tGET /none\t일부러 부르는 녹화 밖 API\n');
  const texts = Array.from(new Set(br.lists.consoleErrors.map((e) => e.text))).filter((x) => /^상태/.test(x));
  assert.deepStrictEqual(texts, ['상태 /api/none 404 [Not Found]', '상태 xhr 404 [Not Found]', '상태 /api/own 409 [Busy now]', '상태 xhr 409 [Busy now]', '상태 /api/h2 200 []', '상태 xhr 200 []',
    '상태 n.json 200 [OK]', '상태 xhr 200 [OK]', '상태 https://other.example.test/api/gone 410 [Gone]', '상태 xhr 410 [Gone]', '상태 https://other.example.test/none 404 [Not Found]'], stderr);
  assert.deepStrictEqual([status, br.failed, br.consoleErrorsExtra], [0, [], 0], stderr + JSON.stringify(br.lists));
});

// ---------- 녹화 밖 API, 면제, 소켓과 저장소 ----------

const LIVE_APP = `fetch("/api/ok").catch(function () {});
fetch("/api/gone?b=2&a=1").catch(function () {});
var post = new XMLHttpRequest(); post.open("POST", "/api/gone"); post.send("x");
try { new WebSocket("wss://live.example.test/feed"); } catch (e) {}
try { new EventSource("/stream"); } catch (e) {}
navigator.sendBeacon("https://log.example.test/x", "a");
`;
const API_ALLOW = '# 설명\napi\tGET /api/gone\t상세는 녹화하지 않음\napi\tpost /api/gone\t저장은 시험하지 않음\n';

test('녹화 밖 API 는 비교가 없어도 있어도 종료 1, 사유를 적은 면제가 있으면 종료 0. 막힌 소켓과 비콘은 보고만', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': page('app.js'), 'app.js': LIVE_APP }, table(route('GET', '/api/ok', '1')));
  for (const mode of [[], s.compare]) {
    const bad = await check(s, mode);
    assertRun(bad, 1, ['apiMisses']);
    assert.deepStrictEqual(bad.br.lists.apiMissesNotAllowed.slice().sort(), ['GET /api/gone?a=1&b=2', 'POST /api/gone']);
    assert.match(bad.stderr, /녹화 밖 API\(면제 없음\) 2건/);
    const ok = await check(s, mode, API_ALLOW + 'api\tGET /api/never\t쓰이지 않는 줄\n');
    assertRun(ok, 0, []);
    assert.deepStrictEqual([ok.br.apiMisses, ok.br.apiMissesNotAllowed], [2, 0]);
    assert.deepStrictEqual(ok.br.allowed.map((a) => [a.value, a.reason, a.items]), [
      ['GET /api/gone', '상세는 녹화하지 않음', ['GET /api/gone?a=1&b=2']], ['POST /api/gone', '저장은 시험하지 않음', ['POST /api/gone']]]);
    assert.deepStrictEqual(ok.br.allowUnused.map((a) => a.value), ['GET /api/never']);
    assert.match(ok.stderr, /경고: 쓰이지 않은 면제 줄 1건: api GET \/api\/never/);
    assert.deepStrictEqual([ok.br.blockedConnections, ok.br.lists.blockedConnections],
      [3, ['WebSocket wss://live.example.test/feed', 'EventSource /stream', 'sendBeacon https://log.example.test/x']]);
    assert.strictEqual(ok.stderr.split('\n').filter((l) => /^막힌 소켓과 비콘.*live\.example\.test.*stream.*log\.example\.test/.test(l)).length, 1, ok.stderr);
  }
});

const PREFIX_APP = `fetch("/rest/orders").catch(function () {});
["none.json", "tpl/none.xml", "none.csv"].forEach(function (u) { fetch(u).catch(function () {}); });
fetch("none.csv", { method: "POST", body: "x" }).catch(function () {});
fetch("https://live.example.test/orders").then(function () { return fetch("https://live.example.test/orders", { method: "POST", body: "x" }); });
fetch("https://cdn.example.test/gone.png").catch(function () {});
new Image().src = "gone.png";
`;

test('녹화의 API 접두사가 틀려도 답 없는 조회는 종료 1. 메서드마다 셈. 원본에도 없는 정적 파일의 읽기만 빼고, 막힌 바깥 파일은 놓친 파일을 가리지 않음', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': page('app.js'), 'app.js': PREFIX_APP, 'gone.png': 'x' }, table(), ['--exclude', 'gone.png']);
  const { status, br } = await check(s, s.compare);
  assert.strictEqual(status, 1);
  assert.deepStrictEqual(br.lists.apiMissesNotAllowed.slice().sort(), ['GET /gone.png', 'GET /orders', 'GET /rest/orders', 'POST /none.csv', 'POST /orders']);
  assert.deepStrictEqual(br.lists.missedFilesExcluded.map((u) => path.basename(u)).sort(), ['none.csv', 'none.json', 'none.xml']);
  assert.deepStrictEqual(br.lists.missedFiles.map((u) => path.basename(u)), ['gone.png']);
  assert.deepStrictEqual(br.failed, ['missedFiles', 'apiMisses']);
});

test('저장소 값을 넣지 못하면 종료 1, storage 면제가 있으면 종료 0', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': page('app.js'), 'app.js': '', '../storage.json': JSON.stringify({ local: { token: 't' }, session: { step: '2' } }) });
  bs.build(bs.readArgs([s.site, '--entry', 'index.html', '--storage', s.at('storage.json'), '--out', s.at('o.html')]));
  const deny = '<script>Object.defineProperty(window, "localStorage", { get() { throw new DOMException("막힘", "SecurityError"); } });</script>';
  const html = fs.readFileSync(s.at('o.html'), 'utf8');
  fs.writeFileSync(s.at('o.html'), html.replace('<script data-role="mock-runtime">', deny + '$&'));
  const bad = await check(s);
  assertRun(bad, 1, ['storageMisses']);
  assert.deepStrictEqual(bad.br.lists.storageMisses, ['local token']);
  assert.match(bad.stderr, /넣지 못한 저장소 키 1건: local token/);
  const ok = await check(s, [], 'storage\ttoken\t로그인 없이 도는 화면\n');
  assertRun(ok, 0, []);
  assert.deepStrictEqual([ok.br.storageMisses, ok.br.storageMissesNotAllowed, ok.br.allowed[0].items], [1, 0, ['local token']]);
});

// ---------- 콘솔 오류의 대상별 비교 ----------

// 원본과 단일판이 같이 내는 오류: 글, 스택이 붙은 오류 객체, 주소가 든 글, 놓친 예외, JSON 이 아닌 답의 json() 실패
const NOISE = `console.error("Warning: key");
console.error("실패", new Error("같은 오류"));
console.error("자리 " + new URL("img/x.png", document.currentScript.src).href);
setTimeout(function () { throw new Error("늦은 예외"); }, 0);
fetch("/api/bad").then(function (r) { return r.json(); }).catch(function (e) { console.error("못 읽음", e); });
`;
const LINK = '<a href="b.html">다음</a>';
const pagesOf = (list) => Array.from(new Set(list.map((e) => e.page))).sort();

test('원본에도 있는 콘솔 오류는 비교가 있으면 실패가 아님(쪽 이동 시험도). 비교가 없으면 실패이고 console 면제로 통과', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': page('app.js', LINK), 'b.html': page('app.js'), 'app.js': NOISE }, table(route('GET', '/api/bad', '<bad')),
    ['--pages', 'b.html']);
  const same = await check(s, s.compare.concat('--pages', 'index.html')); // b.html 은 이동 시험에서만 열림
  assertRun(same, 0, []);
  assert.deepStrictEqual([same.br.consoleErrorsExtra, same.br.consoleErrorsUnexplained], [0, 5]);
  assert.strictEqual(same.br.navConsoleErrorsExtra, 0);
  assert.deepStrictEqual(pagesOf(same.br.lists.navUnexplained), ['b.html', 'index.html']);
  const alone = await check(s, []);
  assertRun(alone, 1, ['consoleErrors', 'navConsoleErrors']);
  const allow = ['Warning: key', '같은 오류', '자리 ', '늦은 예외', '못 읽음'].map((x) => 'console\t' + x + '\t원래 서비스의 오류\n').join('');
  assertRun(await check(s, [], allow), 0, []);
});

test('index.html 의 원본에만 있는 오류가 b.html 의 단일판에서 나면 종료 1, 이동으로 닿아도 같음', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': page('a.js', LINK), 'b.html': page('b.js'),
    'a.js': 'if (!window.__mock) throw new Error("boom");', 'b.js': 'if (window.__mock) throw new Error("boom");' }, table(), ['--pages', 'b.html']);
  const r = await check(s, s.compare);
  assertRun(r, 1, ['consoleErrors', 'navConsoleErrors']);
  assert.deepStrictEqual(r.br.lists.unexplained.map((e) => [e.text, e.page, e.inOriginal]), [['boom', 'b.html', false]]);
  assert.deepStrictEqual(pagesOf(r.br.lists.navUnexplained), ['b.html']);
});

test('--viewport 로 준 크기로 화면을 찍어 --shots 폴더에 둠', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': page('app.js'), 'app.js': '' });
  assertRun(await check(s, ['--viewport', '800x600', '--shots', s.at('shots')]), 0, []);
  const size = (png) => [png.readUInt32BE(16), png.readUInt32BE(20)];
  const shots = fs.readdirSync(s.at('shots')).sort().map((f) => [f, size(fs.readFileSync(path.join(s.at('shots'), f)))]);
  assert.deepStrictEqual(shots, ['0-single.png', 'stored1-0-single.png', 'stored2-0-single.png'].map((f) => [f, [800, 600]]));
});

// ---------- 인코딩과 CSS ----------

// 아래 시험들이 브라우저 하나를 함께 씀
let shared = null;
test.after(async () => { if (shared) await (await shared).close(); });
async function newPage() {
  if (!shared) shared = openBrowser();
  return (await shared).newPage();
}
// 원본(origin 이 없으면 file:)과 단일판을 각각 열어 fn 의 값을 [원본, 단일판] 으로
// 진입이 아닌 페이지는 name 으로
async function renderBoth(s, fn, origin, name) {
  const page = await newPage();
  const out = [];
  for (const url of [origin || pathToFileURL(path.join(s.site, name || 'index.html')).href, pathToFileURL(s.at('o.html')).href + (name ? '?__mp=' + name : '')]) {
    await page.goto(url, { waitUntil: 'load' });
    out.push(await page.evaluate(fn));
  }
  await page.close();
  return out;
}
const seenText = () => [document.title, document.body.innerText.replace(/\s+/g, ' ').trim(), getComputedStyle(document.querySelector('p'), '::before').content];
const krIndex = (meta, attrs) => '<!DOCTYPE html>\n<html><head>' + meta + '<title>실적</title><link rel="stylesheet" href="a.css">' +
  '</head><body><p>똠방각하 뷁</p><b></b><i></i><script src="a.js"' + attrs + '></script></body></html>\n';
const KR_CSS = CSS + 'p::before { content: "자료"; }\n';
const KR_JS = 'document.querySelector("b").textContent = "한글";\r\nvar s = document.createElement("script");\r\ns.src = "b.js"; document.body.appendChild(s);\r\n';
const KR_LATE = 'document.querySelector("i").textContent = "화면";\n';

test('EUC-KR, UTF-16, charset 속성을 쓰는 페이지, CSS, JS 의 글이 원본과 단일판에서 같음', async (t) => {
  if (!needBrowser(t)) return;
  const utf16 = (s) => Buffer.from('\uFEFF' + s, 'utf16le');
  const forms = {
    'euc-kr': [cp949, cp949, '<meta charset="euc-kr">', ''],
    'UTF-16': [utf16, utf16, '', ''],
    '요소의 charset': [Buffer.from, cp949, '<meta charset="utf-8">', ' charset="euc-kr"'],
    '못 푸는 바이트가 든 JS': [cp949, (text) => Buffer.concat([cp949(text + '//'), Buffer.from([0xC9, 0xA1, 0x0A])]), '<meta charset="euc-kr">', '']
  };
  for (const [name, [enc, code, meta, attrs]] of Object.entries(forms)) {
    const s = setup(t, { 'index.html': enc(krIndex(meta, attrs)), 'a.css': enc(KR_CSS), 'a.js': code(KR_JS), 'b.js': enc(KR_LATE) });
    const [orig, single] = await renderBoth(s, seenText);
    assert.deepStrictEqual(orig, ['실적', '똠방각하 뷁 한글화면', '"자료"'], name + ' 원본');
    assert.deepStrictEqual(single, orig, name);
  }
});

test('UTF-8 사이트의 EUC-KR 하위 페이지에서 스크립트가 부르는 CP949 JS 의 글이 원본과 단일판에서 같음', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': page('b.js', '<b></b><i></i>'), 'kr.html': cp949(krIndex('<meta charset="euc-kr">', '')), 'a.js': cp949(KR_JS), 'b.js': cp949(KR_LATE) },
    table(), ['--pages', 'kr.html']);
  // 진입 페이지가 b.js 를 태그로 부르지 않게 함
  fs.writeFileSync(path.join(s.site, 'index.html'), page('a.css', '한글').replace(/<script.*?<\/script>/, ''));
  bs.build(bs.readArgs([s.site, '--entry', 'index.html', '--pages', 'kr.html', '--out', s.at('o.html')]));
  const [orig, single] = await renderBoth(s, seenText, null, 'kr.html');
  assert.strictEqual(orig[1], '똠방각하 뷁 한글화면');
  assert.deepStrictEqual(single, orig);
});

test('EUC-KR 페이지가 부르는 UTF-8 모듈 스크립트와 fetch 로 읽는 UTF-8 CSS 의 글이 원본과 단일판에서 같음', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': cp949('<!DOCTYPE html><html><head><meta charset="euc-kr"><title>실적</title></head><body><p></p><i></i>' +
    '<script type="module" src="m.js"></script><script type="module" src="u.js"></script></body></html>'),
    'm.js': 'document.querySelector("p").textContent = "마나"; window.late = fetch("t.css").then((r) => r.text());',
    'u.js': 'document.querySelector("i").textContent = "한글" + /^(http|data|blob):/.test(new URL("i.png", import.meta.url).href);', 't.css': '/* 마나 */', 'i.png': 'x' });
  // 모듈 스크립트는 file: 에서 막히므로 원본은 http 로 엶
  const server = await startServer(s.site, table());
  try {
    const both = await renderBoth(s, async () => [document.querySelector('p').textContent, document.querySelector('i').textContent, await window.late], server.url + 'index.html');
    assert.deepStrictEqual(both[0], ['마나', '한글true', '/* 마나 */']);
    assert.deepStrictEqual(both[1], both[0]);
  } finally { await server.close(); }
});

test('EUC-KR 사이트의 5단계 검사: 원본 서버가 파일의 charset 을 따라 두 판의 화면이 같음', async (t) => {
  if (!needBrowser(t)) return;
  const say = 'console.error("글 " + document.title + document.querySelector("p").textContent);\n';
  const s = setup(t, { 'index.html': cp949(krIndex('<meta charset="euc-kr">', '')), 'a.css': cp949(KR_CSS), 'a.js': cp949(say + KR_JS), 'b.js': cp949(KR_LATE) });
  const r = await check(s, s.compare);
  assertRun(r, 0, []);
  assert.deepStrictEqual(r.br.lists.consoleErrors.map((e) => [e.text, e.inOriginal]), [['글 실적똠방각하 뷁', true]]);
});

const IMPORT_CSS = `@layer low, high;
@import "print.css" print;
@import url("narrow.css") (max-width: 10px);
@import "nosup.css" supports(display: nosuch);
@import "sup.css" supports(display: grid) screen;
@import "high.css" layer(high);
@import "low.css" layer(low);
/* @import "off.css"; */
#q::before { content: "@import 'off.css'; url(off.png)"; }
@import "late.css";
#e { background: url("x(1).png"); }
`;

test('@import 의 조건, 층 순서, 주석과 문자열 속 글이 원본과 단일판에서 같은 화면을 냄', async (t) => {
  if (!needBrowser(t)) return;
  const ids = ['print', 'narrow', 'nosup', 'sup', 'layer', 'off', 'late', 'e', 'q'];
  const files = { 'index.html': '<!DOCTYPE html><html><head><meta charset="utf-8"><title>t</title><link rel="stylesheet" href="a.css"></head><body>' +
    ids.map((id) => '<div id="' + id + '">a</div>').join('') + '</body></html>', 'a.css': IMPORT_CSS, 'x(1).png': 'x' };
  for (const id of ['print', 'narrow', 'nosup', 'sup', 'off', 'late']) files[id + '.css'] = '#' + id + ' { color: rgb(200, 0, 0); }\n';
  files['high.css'] = '#layer { color: rgb(0, 0, 9); }';
  files['low.css'] = '#layer { color: rgb(0, 0, 1); }';
  const s = setup(t, files);
  const [orig, single] = await renderBoth(s, () => {
    const css = (id, pseudo) => getComputedStyle(document.getElementById(id), pseudo);
    return { color: ['print', 'narrow', 'nosup', 'sup', 'layer', 'off', 'late'].map((id) => css(id).color), q: css('q', '::before').content,
      image: /^url/.test(css('e').backgroundImage) };
  });
  const black = 'rgb(0, 0, 0)';
  assert.deepStrictEqual(orig, { color: [black, black, black, 'rgb(200, 0, 0)', 'rgb(0, 0, 9)', black, black], q: '"@import \'off.css\'; url(off.png)"', image: true });
  assert.deepStrictEqual(single, orig);
});

test('@import 구간을 끝내는 규칙과 이름 없는 layer 가 원본과 단일판에서 같은 화면을 냄', async (t) => {
  if (!needBrowser(t)) return;
  // [@import 앞의 글, 그 @import 가 살아 있는지]
  const heads = [['@-ms-viewport{width:device-width}', true], ['@tailwind base;@custom-media --s (width > 1px);', true], ['@foo (a;b);@foo{a{b{}} @import "off.css";c;}', true],
    ['@import "nest.css" layer;', true], ['@import "off.css"{}', true], ['@import "lay.css" layer();@import "lay-s.css" layer( ) screen;', true], ['@media print{}', false], ['@font-face{}', false], ['@namespace "x";', false], ['@import "nest.css" layer;@layer q;', false]];
  const files = { 'nest.css': '@import "deep.css"; div { background-color: rgb(9, 9, 9); }', 'deep.css': '.d { background-color: rgb(1, 2, 3); }', 'off.css': 'div { color: rgb(200, 0, 0); }',
    'lay.css': 'div { color: rgb(200, 0, 0); }', 'lay-s.css': 'div { color: rgb(200, 0, 0); }',
    'index.html': '<!DOCTYPE html><html><head><meta charset="utf-8"><title>t</title>' + heads.map((h, i) => '<link rel="stylesheet" href="m' + i + '.css">').join('') +
      '</head><body>' + heads.map((h, i) => '<div class="d" id="d' + i + '">a</div>').join('') + '</body></html>' };
  heads.forEach(([head], i) => {
    files['m' + i + '.css'] = head + '\n@import "x' + i + '.css";\n#z { top: 0; }\n';
    files['x' + i + '.css'] = '#d' + i + ' { color: rgb(0, 0, 9); }';
  });
  const [orig, single] = await renderBoth(setup(t, files), () => Array.from(document.querySelectorAll('div'), (d) => [getComputedStyle(d).color, getComputedStyle(d).backgroundColor]));
  assert.deepStrictEqual(orig, heads.map(([, live]) => [live ? 'rgb(0, 0, 9)' : 'rgb(0, 0, 0)', 'rgb(1, 2, 3)']));
  assert.deepStrictEqual(single, orig);
});

test('늦게 켜는 CSS 링크, 같은 CSS 를 두 번 부르는 링크, noscript 안의 링크가 원본과 단일판에서 같은 화면을 냄', async (t) => {
  if (!needBrowser(t)) return;
  const noscript = (name) => '<noscript>' + link(name) + '</noscript>';
  const files = { 'index.html': '<!DOCTYPE html><html><head><meta charset="utf-8"><title>t</title>' +
    link('late', ' media="print" onload="this.media=\'all\'"') + noscript('late') +
    '<link rel="preload" as="style" href="pre.css" onload="this.onload=null;this.rel=\'stylesheet\'">' + noscript('pre') +
    link('twice', ' media="print"') + link('mid') + link('twice') + link('print', ' media="print"') + noscript('print') + noscript('none') +
    link('p', ' media="print"') + link('m') + '</head><body>' +
    ['late', 'pre', 'twice', 'print', 'none', 'base'].map((id) => '<div id="' + id + '">a</div>').join('') + '</body></html>',
  'mid.css': '#twice { color: rgb(0, 0, 9); }', 'p.css': '@import "base.css";', 'm.css': '@import "base.css";' };
  for (const id of ['late', 'pre', 'twice', 'print', 'none', 'base']) files[id + '.css'] = '#' + id + ' { color: rgb(200, 0, 0); }\n';
  const [orig, single] = await renderBoth(setup(t, files), async () => {
    const color = (id) => getComputedStyle(document.getElementById(id)).color;
    // 원본은 load 뒤에 켜질 수 있음
    for (let i = 0; i < 100 && (color('late') === 'rgb(0, 0, 0)' || color('pre') === 'rgb(0, 0, 0)'); i++) await new Promise((r) => setTimeout(r, 20));
    return ['late', 'pre', 'twice', 'print', 'none', 'base'].map(color);
  });
  const [black, red] = ['rgb(0, 0, 0)', 'rgb(200, 0, 0)'];
  assert.deepStrictEqual(orig, [red, red, red, black, black, red]);
  assert.deepStrictEqual(single, orig);
});

// noscript 의 글을 꺼내 CSS 를 넣는 스크립트와, onload 의 함수로 켜는 preload. 두 CSS 모두 @import 를 씀
const DEFER_APP = `addEventListener("load", function () {
  var n = document.getElementById("deferred-styles"), r = document.createElement("div");
  r.innerHTML = n.textContent; document.body.appendChild(r); n.parentElement.removeChild(n);
});`;
test('스크립트가 noscript 의 글이나 onload 의 함수로 켜는 CSS 와 여러 번 부르는 CSS 의 순서가 원본과 단일판에서 같은 화면을 냄', async (t) => {
  if (!needBrowser(t)) return;
  const rule = (id, blue) => '#' + id + ' { color: rgb(' + (blue ? '0, 0, 9' : '200, 0, 0') + '); }\n';
  const ids = ['defer', 'defer2', 'pre', 'pre2', 'again', 'base', 'narrow'];
  const files = { 'index.html': '<!DOCTYPE html><html><head><meta charset="utf-8"><title>t</title>' +
    '<script>function on(l) { l.onload = null; l.rel = "stylesheet"; }</script>' +
    '<link rel="preload" as="style" href="pre.css" onload="on(this)"><noscript>' + link('pre') + '</noscript>' +
    '<noscript id="deferred-styles">' + link('defer') + '</noscript>' +
    link('again') + link('narrow', ' media="screen"') + link('mid') + link('again') + link('narrow', ' media="(min-width: 99999px)"') + link('m') + link('n') +
    '</head><body>' + ids.map((id) => '<div id="' + id + '">a</div>').join('') + '<script>' + DEFER_APP + '</script></body></html>',
  'defer.css': '@import "sub/defer2.css";\n' + rule('defer'), 'sub/defer2.css': rule('defer2'), 'pre.css': '@import "pre2.css";\n' + rule('pre'), 'pre2.css': rule('pre2'),
  'again.css': rule('again'), 'narrow.css': rule('narrow'), 'mid.css': rule('again', true) + rule('narrow', true),
  'base.css': rule('base'), 'm.css': '@import "base.css";\n' + rule('base', true), 'n.css': '@import "base.css";\n' };
  const [orig, single] = await renderBoth(setup(t, files), async () => {
    const seen = () => Array.from(document.querySelectorAll('div[id]'), (d) => d.id + ' ' + getComputedStyle(d).color);
    // load 뒤에 넣는 CSS 를 기다림
    for (let i = 0; i < 100 && seen().some((s) => / rgb\(0, 0, 0\)$/.test(s)); i++) await new Promise((r) => setTimeout(r, 20));
    return seen();
  });
  assert.deepStrictEqual(orig, ids.map((id) => id + (id === 'narrow' ? ' rgb(0, 0, 9)' : ' rgb(200, 0, 0)')));
  assert.deepStrictEqual(single, orig);
});

const cssLink = (name, rel, more) => '<link rel="' + (rel || 'stylesheet') + '" href="' + name + '.css"' + (more || '') + '>';
const cssPage = (head, ids, tail) => '<!DOCTYPE html><html><head><meta charset="utf-8"><title>t</title>' + head + '</head><body>' +
  ids.map((id) => '<div id="' + id + '" class="box">글</div>').join('') + (tail || '') + '</body></html>';
const box = (id, n) => '#' + id + ' { background-color: rgb(' + n + ', 0, 0); }\n';
// 상자마다 바탕색과 그림이 있는지. 늦게 넣는 CSS 를 기다림. rgb(9, 0, 0) 은 그 CSS 가 덮기 전의 색
const boxes = async () => {
  const seen = () => Array.from(document.querySelectorAll('.box'), (d) => {
    const c = getComputedStyle(d);
    return d.id + ' ' + c.backgroundColor + (/^url/.test(c.backgroundImage) ? ' 그림' : '');
  });
  for (let i = 0; i < 100 && seen().some((s) => / rgba\(0, 0, 0, 0\)| rgb\(9, /.test(s)); i++) await new Promise((r) => setTimeout(r, 20));
  return seen();
};
const NOSCRIPT = (name) => '<noscript id="deferred-styles">' + cssLink(name) + '</noscript>';
const BOX_CSS = '.box { width: 600px; height: 90px; }\n';

test('다른 페이지나 같은 페이지가 보통 link 로 부르는 디자인 CSS 를 noscript 의 글, onload 의 함수, 미리 받기, 빈 창의 link 로 또 불러도 원본과 같음', async (t) => {
  if (!needBrowser(t)) return;
  const on = '<script>function on(l) { l.onload = null; l.rel = "stylesheet"; }</script>';
  const app = '<script>' + DEFER_APP + '</script>';
  const frame = '<iframe id="f"></iframe><script>var d = document.getElementById("f").contentDocument;' +
    'd.write("<link rel=stylesheet href=a.css><body class=box id=a>"); d.close();</script>';
  const s = setup(t, {
    'index.html': cssPage(cssLink('a', 'preload', ' as="style"') + cssLink('c', 'prefetch', ' as="style"') + cssLink('a') + cssLink('c') + NOSCRIPT('a'), ['a', 'base', 'c'], app),
    'two.html': cssPage(on + cssLink('c', 'preload', ' as="style" onload="on(this)"') + NOSCRIPT('a'), ['a', 'base', 'c'], app + frame),
    'a.css': '@import "sub/base.css";\n' + BOX_CSS + box('a', 200) + '#a { background-image: url(q.svg); }\n', 'sub/base.css': box('base', 100), 'c.css': box('c', 50) + box('a', 9),
    'q.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9" fill="blue"/></svg>'
  }, table(), ['--pages', 'two.html']);
  const want = ['a rgb(200, 0, 0) 그림', 'base rgb(100, 0, 0)', 'c rgb(50, 0, 0)'];
  assert.deepStrictEqual(await renderBoth(s, boxes), [want, want]);
  assert.deepStrictEqual(await renderBoth(s, boxes, null, 'two.html'), [want, want]);
  const inFrame = () => new Promise((resolve) => {
    const look = (n) => {
      const c = document.getElementById('f').contentWindow.getComputedStyle(document.getElementById('f').contentDocument.body);
      if (n && c.backgroundColor === 'rgba(0, 0, 0, 0)') setTimeout(look, 20, n - 1); else resolve([c.backgroundColor, /^url/.test(c.backgroundImage)]);
    };
    look(100);
  });
  const framed = ['rgb(200, 0, 0)', true];
  assert.deepStrictEqual(await renderBoth(s, inFrame, null, 'two.html'), [framed, framed]);
  const r = await check(s, s.compare.concat('--edit-probe', 'auto'));
  assertRun(r, 0, []);
  assert.deepStrictEqual([r.br.missedFiles, r.br.maxDiffRatio, r.br.editProbe], [0, 0, 'changed'], JSON.stringify(r.br.editDetail));
});

test('진입 페이지가 디자인 CSS 를 스크립트로만 불러도 디자인 블록을 고치면 그 화면이 바뀜(편집 시험 auto 와 직접 준 것)', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': cssPage(NOSCRIPT('a'), ['a', 'base'], '<script>' + DEFER_APP + '</script>'), 'two.html': cssPage(cssLink('a'), ['a', 'base']),
    'a.css': '@import "base.css";\n' + BOX_CSS + '.box { border: 1px solid; }\n' + box('a', 200), 'base.css': box('base', 100) }, table(), ['--pages', 'two.html']);
  for (const [probe, block] of [['auto', 'base.css'], ['#base|border-top-width|9px', 'a.css']]) {
    const r = await check(s, ['--edit-probe', probe]);
    assertRun(r, 0, []);
    assert.deepStrictEqual([r.br.editProbe, r.br.editDetail.block], ['changed', block], probe);
  }
});

test('style 의 @import 따옴표 글이 원본처럼 적용됨. HTML 에 적힌 것도, 앱이 넣은 것도, 디자인 블록이 된 CSS 도', async (t) => {
  if (!needBrowser(t)) return;
  const app = '<script>var s = document.createElement("style"); s.textContent = "@import \'b.css\';"; document.head.appendChild(s);' +
    'var e = document.createElement("style"); e.textContent = "@import \\"d.css\\";"; document.head.appendChild(e);</script>';
  const s = setup(t, { 'index.html': cssPage(cssLink('a') + '<style>@import "c.css";</style>', ['a', 'b', 'c', 'd'], app), 'two.html': cssPage(cssLink('d'), ['d']),
    'a.css': BOX_CSS + box('a', 200), 'b.css': box('b', 100), 'c.css': box('c', 50), 'd.css': box('d', 25) }, table(), ['--pages', 'two.html']);
  const want = ['a rgb(200, 0, 0)', 'b rgb(100, 0, 0)', 'c rgb(50, 0, 0)', 'd rgb(25, 0, 0)'];
  assert.deepStrictEqual(await renderBoth(s, boxes), [want, want]);
  const r = await check(s, s.compare.concat('--edit-probe', 'auto'));
  assertRun(r, 0, []);
  assert.deepStrictEqual([r.br.missedFiles, r.br.maxDiffRatio, r.br.editProbe], [0, 0, 'changed']);
});

// ---------- 상한과 화면 판정 ----------

const LOOP = 'for (;;) {}';
// 불러오는 글만 2초 동안 보이다가 본 화면이 나타나 녹화 밖 API 를 부름
const LATE_APP = `setTimeout(function () {
  document.querySelector("p").outerHTML = '<div id="main">본 화면</div>';
  fetch("/api/late").catch(function () {});
}, 2000);
`;

test('늦게 나타나는 화면은 --ready 로 기다려 그 뒤의 일까지 봄(원본 비교, 편집 시험도). --ready 가 없으면 readyChecked false 와 경고', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': page('app.js'), 'app.js': LATE_APP, 'a.css': '#main { background-color: #123456; color: white; }\n' });
  const late = 'api\tGET /api/late\t늦은 조회\n';
  const seen = await check(s, s.compare.concat('--ready', '#main', '--edit-probe', 'auto'), late);
  assertRun(seen, 0, []);
  const d = seen.br.detail[0];
  assert.deepStrictEqual([seen.br.readyChecked, d.readyMissing, d.origReadyMissing, seen.br.editProbe], [true, false, false, 'changed']);
  assert.ok(d.readyMs >= 2000 && d.loadMs < 2000, JSON.stringify(d));
  assert.deepStrictEqual(seen.br.allowed[0].items, ['GET /api/late']);
  assert.doesNotMatch(seen.stderr, /--ready/);
  const blind = await check(s, []);
  assertRun(blind, 0, []);
  assert.deepStrictEqual([blind.br.readyChecked, blind.br.apiMisses], [false, 0]);
  assert.match(blind.stderr, /경고: --ready 가 없어/);
});

test('이어 쓰는 방문의 --ready 는 앞 문서에 남은 같은 선택자가 아니라 새로 연 문서의 것을 기다림', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': page('app.js'), 'app.js': LATE_APP });
  // 여는 일이 늦은(바쁜 PC) 브라우저. 그 사이에 앞 문서를 볼 수 있음
  const slow = wrapPw(s, '', withContext('const open = c.newPage.bind(c); c.newPage = async () => { const p = await open(); for (const k of ["goto", "reload"]) { ' +
    'const go = p[k].bind(p); p[k] = async (...a) => { await new Promise((ok) => setTimeout(ok, 300)); return go(...a); }; } return p; };'));
  const r = await check(s, s.compare.concat(slow, '--ready', '#main'), 'api\tGET /api/late\t늦은 조회\n');
  assertRun(r, 0, []);
  assert.ok(r.br.storedDetail.length === 2 && r.br.storedDetail.every((d) => d.readyMs >= 2000), JSON.stringify(r.br.storedDetail));
});

// 상한 안에 끝난 뒤 남은 임시 파일이 없는지도 봄. 브라우저가 강제로 끝나면 스스로 지우지 못하는 폴더(.org.chromium.*)는
// 도구가 끝에 지우는 check-single-* 안에 생겨야 함
async function checkHang(s, args) {
  const outer = s.at('outer');
  fs.mkdirSync(outer, { recursive: true });
  const made = new Set();
  const watch = () => fs.readdirSync(outer).forEach((n) => made.add(n));
  const r = await check(s, ['--timeout-ms', '3000', '--settle-max-ms', '1000'].concat(args), null, { outer, watch });
  assert.deepStrictEqual([Array.from(made).filter((n) => /chromium\./i.test(n)), fs.readdirSync(outer)], [[], []]);
  assert.ok(Array.from(made).some((n) => /^check-single-/.test(n)), Array.from(made).join());
  const slow = r.br.detail.filter((d) => d.ms > 20000);
  assert.deepStrictEqual(slow, []);
  return r;
}
const failedPages = (br) => br.pagesFailed.map((f) => [f.target.page, f.side, f.reason]);

test('무한 루프에 빠진 페이지, 쪽 이동, 편집 시험은 상한에서 timeout 으로 끝나고 다른 결과는 남음. 글꼴이 끝내 준비되지 않는 페이지는 기다리다 통과', async (t) => {
  if (!needBrowser(t)) return;
  const app = 'if (/edit-probe/.test(location.pathname)) addEventListener("load", function () { setTimeout(function () { ' + LOOP + ' }, 50); });';
  const s = setup(t, { 'index.html': page('app.js', LINK), 'app.js': app, 'b.html': page('b.js'), 'hang.html': page('hang.js'), 'sync.html': page('sync.js'),
    'b.js': 'if (performance.getEntriesByType("navigation")[0].type === "reload") addEventListener("load", function () { setTimeout(function () { ' + LOOP + ' }, 0); });',
    'hang.js': 'addEventListener("load", function () { setTimeout(function () { ' + LOOP + ' }, 50); });', 'sync.js': LOOP,
    'font.html': page('font.js'), 'font.js': 'Object.defineProperty(document.fonts, "ready", { value: new Promise(function () {}) });' },
  table(), ['--pages', 'b.html,font.html,hang.html,sync.html']);
  const r = await checkHang(s, ['--edit-probe', 'body|color|#ff00ff']);
  assertRun(r, 1, ['pages', 'editProbe', 'nav']);
  assert.deepStrictEqual(failedPages(r.br), [['hang.html', 'single', 'timeout'], ['sync.html', 'single', 'timeout']]);
  assert.match(r.stderr, /실패한 페이지 2건: hang\.html\(timeout: 스크린샷 3000ms 초과/);
  assert.deepStrictEqual(r.br.detail.filter((d) => d.drawn).map((d) => d.path), ['index.html', 'b.html', 'font.html']);
  assert.deepStrictEqual([r.br.nav.link, r.br.nav.windowOpen, r.br.nav.backForward, r.br.nav.reload], ['ok', 'ok', 'ok', 'fail']);
  assert.match(r.br.navDetail.reload, /^timeout: 페이지의 답 3000ms 초과/);
  assert.deepStrictEqual([r.br.editProbe, r.br.editDetail.reason], ['timeout', 'timeout']);
});

test('원본만 멈춘 페이지는 원본의 timeout 으로 남기고, 진입 페이지가 멈추면 이동과 편집 시험은 기다리지 않고 실패', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': page('a.js', LINK), 'b.html': page('b.js'), 'c.html': page('c.js'), 'c.js': '',
    'a.js': 'if (window.__mock) setTimeout(function () { ' + LOOP + ' }, 50);', 'b.js': 'if (!window.__mock) setTimeout(function () { ' + LOOP + ' }, 50);' },
  table(), ['--pages', 'b.html,c.html']);
  const r = await checkHang(s, s.compare.concat('--edit-probe', 'auto'));
  assertRun(r, 1, ['pages', 'editProbe', 'nav']);
  assert.deepStrictEqual(failedPages(r.br), [['index.html', 'single', 'timeout'], ['b.html', 'original', 'timeout']]);
  assert.deepStrictEqual(r.br.detail.map((d) => typeof d.diff), ['undefined', 'undefined', 'number']);
  assert.ok(Object.values(r.br.nav).every((x) => x === 'fail'), JSON.stringify(r.br.nav));
  assert.match(r.br.navDetail.link, /^timeout: 진입 페이지가/);
  assert.strictEqual(r.br.editProbe, 'timeout');
});

test('그려짐 판정: 흰 화면, 투명 글자, 배경과 같은 색 글자, 빈 틀, 오려서 숨긴 글은 blank 로 실패. 고정 배치 글, 그림, canvas, 섀도 DOM 의 글, 스크롤하면 보이는 글은 통과', async (t) => {
  if (!needBrowser(t)) return;
  const wrap = (body, style) => '<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>t</title><link rel="stylesheet" href="a.css"><style>' + (style || '') +
    '</style></head><body>' + body + '</body></html>\n';
  const GRADIENT = 'body{min-height:100vh;background:linear-gradient(red,blue)}';
  const HERO = '<div style="height:100vh;background:linear-gradient(red,blue)"></div>';
  const good = { index: wrap('<div style="position:fixed;inset:0">고정 배치</div>'), svg: wrap('<svg width="50" height="50"><rect width="40" height="40"/></svg>'),
    img: wrap('<img src="i.svg">'), canvas: wrap('<canvas></canvas><script>var c = document.querySelector("canvas").getContext("2d"); c.fillRect(5, 5, 50, 50);</script>'),
    shadow: wrap('<div></div><script>document.querySelector("div").attachShadow({ mode: "open" }).innerHTML = "<p>글</p>";</script>'),
    clip: wrap('<h1>글</h1>', 'h1{color:transparent;background:linear-gradient(red,blue);-webkit-background-clip:text}'),
    below: wrap(HERO + '<p>아래 글</p>'), inner: wrap('<div style="height:100vh;overflow:auto">' + HERO + '<p>아래 글</p></div>'),
    bodyscroll: wrap(HERO + '<p>아래 글</p>', 'html,body{height:100%}html{overflow:hidden}body{overflow:auto}'),
    placed: wrap('<div style="position:absolute;top:0"><p>글</p></div>', GRADIENT + 'html,body{overflow:hidden}body{min-height:0;height:0}'),
    bodybg: wrap('', 'body{background:url(i.svg) no-repeat}'), htmlbg: wrap('', 'html{background:url(i.svg) no-repeat}'),
    before: wrap('<div></div>', GRADIENT + 'div::before{content:"글"}'), icon: wrap('<div></div>', 'div::after{content:url(i.svg)}'),
    out: wrap('<div style="height:0;overflow:hidden"><p style="position:absolute">글</p></div>', GRADIENT) };
  const hidden = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)';
  const blank = { white: wrap('<div id="app"></div>'), clear: wrap('<p>글</p>', GRADIENT + 'p{color:transparent}'),
    faded: wrap('<div style="opacity:0"><p>글</p><img src="i.svg"></div>', GRADIENT), same: wrap('<p>글</p>', 'p{color:white}'),
    shell: wrap('<div id="app"></div>', GRADIENT + '#app::before{content:""}'),
    reader: wrap('<h1 style="' + hidden + '">hidden</h1><div id="app"></div>', GRADIENT), folded: wrap('<div style="height:0;overflow:hidden"><p>접힌 글</p></div>', GRADIENT),
    foldedIn: wrap('<div style="height:100vh;overflow:auto"><div style="height:0;overflow:hidden"><p>접힌 글</p></div></div>', GRADIENT),
    away: wrap('<p style="position:absolute;left:-9999px">글</p>', GRADIENT),
    awayIn: wrap('<div style="position:relative;height:100vh;overflow:auto"><p style="position:absolute;left:-9999px">글</p></div>', GRADIENT), drawer: wrap(HERO + HERO + '<p style="position:fixed;top:100%">글</p>') };
  const files = { 'a.css': 'body { margin: 0; }\n', 'i.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect width="40" height="40"/></svg>' };
  for (const [name, html] of Object.entries(Object.assign({}, good, blank))) files[name + '.html'] = html;
  const names = Object.keys(good).concat(Object.keys(blank)).filter((n) => n !== 'index');
  const s = setup(t, files, table(), ['--pages', names.map((n) => n + '.html').join()]);
  const r = await check(s, ['--settle-max-ms', '0']);
  assertRun(r, 1, ['pages']);
  assert.deepStrictEqual(failedPages(r.br).sort(), Object.keys(blank).sort().map((n) => [n + '.html', 'single', 'blank']));
  assert.match(r.stderr, /blank: 그려진 내용 없음/);
});

test('단일 파일은 --tmp 아래의 사본으로 엶: 옆의 파일을 읽어 가리지 않고, 도중에 바꿔도 섞이지 않고, 임시 파일은 그 폴더에만 생겼다가 없어짐', async (t) => {
  if (!needBrowser(t)) return;
  // 런타임이 바꾸지 않는 주소
  const app = 'var b = document.createElement("input"); b.type = "image"; b.src = "btn.png"; document.body.appendChild(b);';
  const s = setup(t, { 'index.html': page('app.js'), 'app.js': app, 'btn.png': 'x' });
  fs.writeFileSync(s.at('btn.png'), 'x');
  const outer = s.at('outer');
  const inner = s.at('t/' + '긴 이름'.repeat(8));
  fs.mkdirSync(outer);
  const made = { outer: new Set(), inner: new Set() };
  const sha = bs.build(bs.readArgs([s.site, '--entry', 'index.html', '--out', s.at('o.html')])).outSha256;
  const watch = () => {
    fs.readdirSync(outer).forEach((n) => made.outer.add(n));
    if (!fs.existsSync(inner)) return;
    fs.readdirSync(inner).forEach((n) => made.inner.add(n.replace(/-[^-]*$/, '')));
    if (made.inner.has('playwright_chromiumdev_profile')) fs.writeFileSync(s.at('o.html'), '<p>다른 파일</p>');
  };
  const r = await check(s, ['--tmp', inner], null, { outer, watch });
  assert.strictEqual(fs.readFileSync(s.at('o.html'), 'utf8'), '<p>다른 파일</p>');
  assertRun(r, 1, ['missedFiles']);
  assert.deepStrictEqual(r.br.lists.missedFiles.map((u) => path.basename(u)), ['btn.png']);
  assert.strictEqual(r.report.fileSha256, sha);
  assert.deepStrictEqual([Array.from(made.outer), fs.readdirSync(inner)], [[], []]);
  assert.ok(made.inner.has('check-single'), Array.from(made.inner).join());
});

// 진짜 playwright 를 부르되, 불릴 때 setup 을, 브라우저가 뜬 뒤 started 를 도는 모듈. 띄우는 인자(프로필도)는 check-single.mjs 가 준 그대로
function wrapPw(s, setup, started) {
  fs.mkdirSync(s.at('pw'), { recursive: true });
  fs.writeFileSync(s.at('pw/index.js'), 'const fs = require("fs");\nconst real = require(' + JSON.stringify(found.pw) + ').chromium;\n' + setup + '\n' +
    'const then = async (work) => { const got = await work; ' + started + '; return got; };\n' +
    'const call = (o, k) => (...args) => (/^launch/.test(k) ? then(o[k](...args)) : o[k](...args));\n' +
    'module.exports = { chromium: new Proxy(real, { get: (o, k) => (typeof o[k] === "function" ? call(o, k) : o[k]) }) };\n');
  return ['--playwright', s.at('pw'), '--tmp', s.at('t')];
}

test('임시 폴더를 못 지워도 통과한 검사는 종료 0 이고 보고가 그대로이며, 남은 폴더를 표준 오류에 알림', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': page('app.js'), 'app.js': '' });
  const locked = `for (const [o, k] of [[fs, "rmSync"], [fs.promises, "rm"]]) {
  const real = o[k];
  o[k] = function (p) { if (/check-single-[^\\\\/]*$/.test(String(p))) { const e = Object.assign(new Error("EPERM, Permission denied"), { code: "EPERM" }); if (k === "rm") return Promise.reject(e); throw e; } return real.apply(o, arguments); };
}`;
  const r = await check(s, wrapPw(s, locked, ''));
  assertRun(r, 0, []);
  assert.strictEqual(r.report.static.pass, 8);
  const left = fs.readdirSync(s.at('t')).filter((n) => n.startsWith('check-single-'));
  assert.strictEqual(left.length, 1);
  assert.ok(r.stderr.includes('경고: 임시 폴더를 지우지 못함') && r.stderr.includes(left[0]), r.stderr);
});

test('브라우저가 떠 있을 때 SIGINT, SIGTERM, SIGHUP 을 받으면 브라우저를 닫고 임시 폴더를 비운 뒤 128+신호 번호로 끝남', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': page('app.js'), 'app.js': '' });
  for (const [name, code] of [['SIGHUP', 129], ['SIGINT', 130], ['SIGTERM', 143]]) {
    // Windows 의 process.kill 은 신호를 전하지 않고 바로 끝냄
    const raise = 'setTimeout(() => { if (process.platform === "win32") process.emit("' + name + '", "' + name + '"); else process.kill(process.pid, "' + name + '"); }, 700)';
    const r = await check(s, wrapPw(s, '', raise));
    assert.deepStrictEqual([r.status, fs.readdirSync(s.at('t')), r.report], [code, [], {}], name + ' ' + r.stderr);
  }
});

// 원본과 단일판이 응답 머리와 시각을 같은 글로 봄
const HEADER_APP = `function say(k, v) { console.error(k + " " + v); }
var H = "content-disposition";
fetch("/api/file").then(function (r) { say("fetch", r.headers.get(H)); });
fetch("https://files.example.test/api/file").then(function (r) { say("바깥", r.headers.get(H)); });
var x = new XMLHttpRequest(); x.open("GET", "/api/file"); x.onload = function () { say("xhr", x.getResponseHeader(H)); }; x.send();
say("시각", new Date().toISOString().slice(0, 13));
`;

test('한글이 든 응답 머리는 원본과 단일판에서 같은 글이고 검사가 죽지 않음. --clock recorded 는 단일 파일의 녹화 시각을 두 판에 씀', async (t) => {
  if (!needBrowser(t)) return;
  const mock = Object.assign(table(route('GET', '/api/file', 'a')), { clock: { recorded: '2025-03-04T05:06:07.000Z' } });
  mock.routes[0].seq[0].headers = { 'Content-Disposition': 'attachment; filename="보고서.xlsx"' };
  const s = setup(t, { 'index.html': page('app.js'), 'app.js': HEADER_APP }, mock);
  const r = await check(s, s.compare.concat('--clock', 'recorded'));
  assertRun(r, 0, []);
  const sent = Buffer.from('attachment; filename="보고서.xlsx"').toString('latin1');
  assert.deepStrictEqual(r.br.lists.consoleErrors.map((e) => [e.text, e.inOriginal]).sort(),
    [['fetch ' + sent, true], ['xhr ' + sent, true], ['바깥 ' + sent, true], ['시각 2025-03-04T05', true]]);
  assert.deepStrictEqual([r.br.clock, r.br.serverErrors], ['2025-03-04T05:06:07.000Z', 0]);
});

// ---------- 편집 시험 ----------

test('편집 시험 auto 는 디자인 블록을 모두 보고 색 규칙이 있는 블록을 고침. 지금 화면에 적용되지 않는 규칙(꺼진 블록, media, @supports)은 고르지 않음. 색 규칙이 없으면 선택자를 달라고 안내', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': titlePage(link('reset') + link('print', ' media="print"') + link('off').replace('rel="', 'title="다른 색" rel="alternate ') + link('main')), 'reset.css': 'body { margin: 0; font: 16px sans-serif; }\n',
    'print.css': 'body { background-color: white; }\nh1 { background-color: #eee; }\n',
    'off.css': 'h1 { background-color: #eee; }\n',
    'main.css': '@media print { h1 { background-color: white; } }\n@supports (display: none-such) { body { background-color: red; } }\nh1 { background-color: #eee; }\n' }, table());
  const r = await check(s, ['--edit-probe', 'auto']);
  assertRun(r, 0, []);
  const d = r.br.editDetail;
  assert.deepStrictEqual([r.br.editProbe, d.block, d.selector, d.method, d.tried], ['changed', 'main.css', 'h1', 'replaced', 1]);
  const none = setup(t, { 'index.html': titlePage(link('reset') + link('main')), 'reset.css': 'body { margin: 0; }\n', 'main.css': 'h1 { margin: 0; }\n@media print { h1 { color: red; } }\n' }, table());
  const bad = await check(none, ['--edit-probe', 'auto']);
  assertRun(bad, 1, ['editProbe']);
  assert.strictEqual(bad.br.editProbe, 'not-found');
  assert.match(bad.stderr, /편집 시험: .*색 규칙.*--edit-probe "<선택자>\|<속성>\|<새 값>"/);
  assertRun(await check(none, ['--edit-probe', 'h1|background|#ff00ff']), 0, []);
});

test('편집 시험: 직접 준 고칠 곳은 진입 페이지에 켜진 블록에서만 고치고, 그 규칙에 없는 속성은 켜진 마지막 블록에 덧붙임', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': titlePage(link('off').replace('rel="', 'title="다른 색" rel="alternate ') + link('main') + link('print', ' media="print"')), 'sub.html': titlePage(link('sub')),
    'off.css': 'h1 { background-color: #eee; }\n', 'main.css': 'h1 { margin: 0; background-color: #ddd; }\n',
    'print.css': 'h1 { margin: 0; }\n', 'sub.css': 'h1 { margin: 0; padding: 0; }\n' }, table(), ['--pages', 'sub.html']);
  for (const [spec, method] of [['h1|border-left|200px solid #ff00ff', 'appended'], ['h1|background-color|#ff00ff', 'replaced']]) {
    const r = await check(s, ['--edit-probe', spec]);
    assertRun(r, 0, []);
    assert.deepStrictEqual([r.br.editProbe, r.br.editDetail.block, r.br.editDetail.method], ['changed', 'main.css', method], spec);
  }
});

test('디자인 CSS 가 없는 사이트: --edit-probe auto 는 사유를 적고 건너뜀. 고칠 곳을 직접 주거나, 규칙이 없는 디자인 블록이 있으면 실패', async (t) => {
  if (!needBrowser(t)) return;
  const html = (links) => '<!DOCTYPE html><html><head><meta charset="utf-8"><title>t</title>' + links + '<style>h1 { background: #ddd; }</style></head><body><h1>제목</h1><p>본문</p></body></html>';
  const s = setup(t, { 'index.html': html('') }, table());
  const r = await check(s, s.compare.concat('--edit-probe', 'auto'));
  assertRun(r, 0, []);
  assert.strictEqual(r.br.editProbe, 'skipped');
  assert.match(r.br.editDetail.reason, /디자인 블록이 없/);
  assert.match(r.stderr, /편집 시험 건너뜀: .*디자인 블록이 없/);
  const direct = await check(s, ['--edit-probe', 'h1|background|#ff00ff']);
  assertRun(direct, 1, ['editProbe']);
  assert.deepStrictEqual([direct.br.editProbe, direct.br.editDetail.reason], ['not-found', '디자인 블록이 없음']);
  const empty = setup(t, { 'index.html': html('<link rel="stylesheet" href="a.css">'), 'a.css': '/* 규칙 없음 */\n' }, table());
  const bad = await check(empty, ['--edit-probe', 'auto']);
  assertRun(bad, 1, ['editProbe']);
  assert.strictEqual(bad.br.editProbe, 'not-found');
});

test('편집 시험: 작은 요소 하나에만 걸리는 색도 그 자리가 바뀌면 changed. 다른 요소에 덮였거나 인라인 style 이 이기면 unchanged', async (t) => {
  if (!needBrowser(t)) return;
  const html = (body) => '<!DOCTYPE html><html><head><meta charset="utf-8"><title>t</title><link rel="stylesheet" href="a.css"></head><body>' + body + '</body></html>';
  const css = { 'a.css': 'h1 { font: 14px sans-serif; color: #123456; }\n' };
  const small = await check(setup(t, Object.assign({ 'index.html': html('<h1>Hi</h1>') }, css), table()), ['--edit-probe', 'auto']);
  assertRun(small, 0, []);
  const d = small.br.editDetail;
  assert.deepStrictEqual([small.br.editProbe, d.selector, d.prop, d.tried], ['changed', 'h1', 'color', 1]);
  assert.ok(d.diffRatio > 0 && d.diffRatio < d.noiseLimit && d.elementDiffRatio > d.elementNoiseLimit, JSON.stringify(d));
  const cover = '<h1>Hi</h1><p style="position:fixed;top:0;left:0;right:0;height:90px;margin:0;background:#eee">덮음</p>';
  for (const [body, same] of [[cover, false], ['<h1 style="color:#000">Hi</h1>', true]]) {
    const bad = await check(setup(t, Object.assign({ 'index.html': html(body) }, css), table()), ['--edit-probe', 'h1|color|#ff00ff']);
    assertRun(bad, 1, ['editProbe']);
    assert.deepStrictEqual([bad.br.editProbe, bad.br.editDetail.before === bad.br.editDetail.after], ['unchanged', same], body);
  }
});

// ---------- 다른 판정 규칙 ----------

test('원본과 화면이 다르면 diff, 원본만 답을 받은 조회가 있으면 apiMissesExtra, 이동 시험에서만 부르는 바깥 주소가 있으면 navOutward 로 종료 1', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': page('app.js'), 'app.js': 'fetch("https://api.example.test/api/new");' }, table(route('GET', '/api/new', '1')));
  assertRun(await check(s, s.compare), 0, []);
  fs.writeFileSync(path.join(s.site, 'a.css'), CSS + 'p { background: #eee; }\n');
  const diff = await check(s, s.compare);
  assertRun(diff, 1, ['diff']);
  assert.deepStrictEqual(diff.br.diffOverOwnLimit.map((d) => [d.page, d.diff > d.noiseLimit]), [['index.html', true]]);
  // 단일 파일에 없는 녹화를 비교에만 줌
  const less = setup(t, { 'index.html': page('app.js'), 'app.js': 'fetch("https://api.example.test/api/new");' }, table());
  const extra = await check(less, ['--compare-dir', less.site, '--mock', s.at('mock.json')]);
  assertRun(extra, 1, ['apiMisses', 'apiMissesExtra']);
  assert.deepStrictEqual(extra.br.lists.apiMissesExtra, ['https://api.example.test/api/new']);
  const nav = setup(t, { 'index.html': page('app.js', LINK), 'app.js': '', 'b.html': page('b.js'),
    'b.js': 'if (/nav-test/.test(location.search)) new Image().src = "https://x.example.test/a.gif";' }, table(), ['--pages', 'b.html']);
  const out = await check(nav, []);
  assertRun(out, 1, ['navOutward']);
  assert.deepStrictEqual(out.br.lists.navOutward, ['https://x.example.test/a.gif']);
});

// 처음 온 사람에게만 화면을 덮는 안내창
const WELCOME = `if (!localStorage.getItem("seen")) {
  localStorage.setItem("seen", "1");
  var d = document.createElement("div");
  d.textContent = "처음 오셨네요";
  d.style.cssText = "position:fixed;left:0;top:300px;width:100%;height:500px;background:#036;color:#fff";
  document.body.appendChild(d);
}
`;

test('첫 방문에만 안내창이 뜨는 사이트: 두 판을 모두 첫 방문으로 견줘 같으면 통과하고, 안내창보다 작은 실제 차이도 diff 로 실패', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': page('app.js', LINK), 'b.html': page('app.js'), 'app.js': WELCOME }, table(), ['--pages', 'b.html']);
  const limits = (r) => r.br.detail.map((d) => [d.page, d.noise, d.noiseLimit]);
  const same = await check(s, s.compare);
  assertRun(same, 0, []);
  fs.writeFileSync(path.join(s.site, 'a.css'), CSS + 'p { background: #eee; }\n');
  const diff = await check(s, s.compare.concat('--pages', 'index.html'));
  assertRun(diff, 1, ['diff']);
  assert.deepStrictEqual(diff.br.diffOverOwnLimit.map((d) => d.page), ['index.html']);
  assert.deepStrictEqual(limits(same), [['index.html', 0, 0.001], ['b.html', 0, 0.001]]);
});

test('다시 온 사람에게만 나는 오류와 원본에도 없는 파일은 쪽 이동 시험에서 나도 원본에 있는 것으로 봄. 단일판에만 있으면 실패', async (t) => {
  if (!needBrowser(t)) return;
  const app = (more) => 'if (localStorage.getItem("went")) { new Image().src = "none.png"; console.error("다시 옴 " + document.title);' + more + ' }\n';
  const files = (more) => ({ 'index.html': page('a.js', LINK), 'b.html': page('b.js'), 'a.js': 'localStorage.setItem("went", "1");', 'b.js': app(more) });
  const s = setup(t, files(''), table(), ['--pages', 'b.html']);
  const ok = await check(s, s.compare);
  assertRun(ok, 0, []);
  assert.deepStrictEqual(pagesOf(ok.br.lists.navUnexplained), ['b.html']);
  const only = setup(t, files(' if (window.__mock) console.error("단일판에만");'), table(), ['--pages', 'b.html']);
  const bad = await check(only, only.compare);
  assertRun(bad, 1, ['consoleErrors', 'navConsoleErrors']);
  assert.deepStrictEqual(bad.br.lists.navUnexplained.filter((e) => !e.inOriginal).map((e) => e.text), ['단일판에만']);
});

// ---------- 저장소를 이어 쓰는 방문 ----------

const over = (r) => r.br.diffOverOwnLimit.map((d) => [d.page, d.stored]);
const BOX = 'var d = document.createElement("div"); d.className = "box"; d.textContent = "상자"; document.body.appendChild(d);';
const TEAM_CSS = CSS + '.box { height: 300px; background: #036; }\n';

test('앞이나 뒤의 페이지가 남긴 값이 있어야 그려지는 화면: 같으면 통과, 그 화면만 다르면 diff 로 실패', async (t) => {
  if (!needBrowser(t)) return;
  // [a, index, z 의 스크립트, 걸리는 자리]. a 는 뒤의 z 가 남긴 값을 읽으므로 둘째 바퀴에만 그려짐
  const cases = [
    ['', 'localStorage.setItem("team", "A");', 'if (localStorage.getItem("team")) { ' + BOX + ' }', ['z.html', 1]],
    ['if (sessionStorage.getItem("team")) { ' + BOX + ' }', '', 'sessionStorage.setItem("team", "A");', ['a.html', 2]]
  ];
  for (const [a, index, z, want] of cases) {
    const s = setup(t, { 'a.css': TEAM_CSS, 'index.html': page('i.js'), 'a.html': page('a.js'), 'z.html': page('z.js'), 'i.js': index, 'a.js': a, 'z.js': z },
      table(), ['--pages', 'a.html,z.html']);
    assertRun(await check(s, s.compare), 0, []);
    fs.writeFileSync(path.join(s.site, 'a.css'), TEAM_CSS.replace('#036', '#063'));
    const diff = await check(s, s.compare.concat('--shots', s.at('shots')));
    assertRun(diff, 1, ['diff']);
    assert.deepStrictEqual(over(diff), [want]);
    assert.ok(diff.br.detail.every((d) => d.diff === 0), JSON.stringify(diff.br.detail));
    assert.ok(fs.readdirSync(s.at('shots')).some((n) => n.startsWith('stored' + want[1])), fs.readdirSync(s.at('shots')).join());
    // 화면마다 열 그림의 경로를 모두 냄
    diff.br.detail.forEach((d) => {
      const pair = d.shots.filter((f) => /-(single|original-1)\.png$/.test(f)).map((f) => path.join(s.at('shots'), f));
      assert.ok(pair.length === 2 && pair.every((f) => fs.existsSync(f)), JSON.stringify(d.shots));
      assert.ok(diff.stderr.includes('  ' + d.page + ': ' + pair.map((f) => '"' + f + '"').join(', ') + '\n'), diff.stderr);
    });
    assert.match(diff.stderr, /눈으로 안 봄\(미확인\): <화면 이름>\. 화소 비교만 함\(화면 3개의 차이 최대 /);
  }
});

test('저장소를 이어 쓰는 방문은 방문 횟수, 안내창, 로그인 뒤 이동처럼 다시 온 사람에게 달라지는 화면을 같은 순서의 원본과 견줘 통과', async (t) => {
  if (!needBrowser(t)) return;
  const count = 'var n = Number(localStorage.getItem("n") || 0) + 1; localStorage.setItem("n", n); document.querySelector("p").style.fontSize = 20 + n * 9 + "px";';
  const login = 'if (localStorage.getItem("token")) location.href = "index.html"; else localStorage.setItem("token", "1");';
  // 값이 있을 때만 그리는, 열 때마다 화소가 다른 그림. 원본끼리의 흔들림을 재야 통과함
  const noisy = `if (localStorage.getItem("token")) { var c = document.createElement("canvas"); c.width = c.height = 200; document.body.appendChild(c);
    var x = c.getContext("2d"), m = x.createImageData(200, 200); for (var i = 0; i < m.data.length; i++) m.data[i] = i % 4 === 3 ? 255 : Math.random() * 256; x.putImageData(m, 0, 0); }`;
  const s = setup(t, { 'index.html': page('h.js', LINK), 'b.html': page('b.js'), 'login.html': page('l.js'), 'l.js': login, 'h.js': WELCOME + count, 'b.js': WELCOME + count + noisy },
    table(), ['--pages', 'b.html,login.html']);
  for (const mode of [s.compare, ['--compare-dir', s.site]]) {
    const r = await check(s, mode);
    assertRun(r, 0, []);
    assert.deepStrictEqual([r.br.pages, r.br.storedDetail.length, r.br.detail.length], [3, 6, 3]);
    const b = r.br.storedDetail.filter((d) => d.page === 'b.html' && d.stored === 2);
    assert.ok(b.length === 1 && b.every((d) => d.diff > 0.001 && d.noise > 0.001), JSON.stringify(b));
  }
  assertRun(await check(s, []), 0, []);
});

// 브라우저가 만드는 모든 컨텍스트(c)를 손보는 wrapPw 의 뒷부분. Windows 의 전체판은 컨텍스트를 돌려줌
const withContext = (code) => 'const b = got.newContext ? got : got.browser(); const make = b.newContext.bind(b); b.newContext = async (o) => { const c = await make(o); ' + code + ' return c; }';
const withInit = (fn) => withContext('await c.addInitScript(' + fn + ');');
// Chromium 이 바쁠 때 가끔 하는 일을 늘 하게 함: 앞 문서가 값을 남긴 file: 문서에 저장소가 안 옴. 런타임이 다시 읽은 문서에는 옴.
// 시험의 코드도 createObjectURL 로 브라우저의 문서 전환 처리를 기다린 뒤에 저장소를 엶. 먼저 열면 그 문서의 localStorage 가 끝까지 빔
const lateStorage = () => {
  if (location.protocol !== 'file:' || window.parent !== window) return;
  URL.revokeObjectURL(URL.createObjectURL(new Blob([])));
  if (!localStorage.length || (history.state && history.state['__mp:session'])) return;
  const none = { length: 0, getItem: () => null, setItem() {}, removeItem() {} };
  for (const k of ['sessionStorage', 'localStorage']) Object.defineProperty(window, k, { configurable: true, value: none });
};

test('저장소가 늦게 오는 브라우저에서도 이어 쓰는 방문이 정상 단일 파일을 통과시키고, 다른 화면은 그대로 diff. 조각만 다른 대상과 시계를 고정한 검사도 같음', async (t) => {
  if (!needBrowser(t)) return;
  const count = 'for (const s of [localStorage, sessionStorage]) s.setItem("n", Number(s.getItem("n") || 0) + 1); ' + BOX +
    ' d.style.cssText = "height: " + localStorage.getItem("n") * 40 + "px; width: " + sessionStorage.getItem("n") * 40 + "px";';
  // 주소의 __mp 를 지우는 페이지. 그 뒤에 여는 진입 페이지는 같은 주소가 됨
  const bare = '<script>for (var i = 0; i < 2; i++) history.replaceState(null, "", location.pathname); document.querySelector("p").textContent = "둘째";</script>';
  const s = setup(t, { 'a.css': TEAM_CSS, 'index.html': page('i.js'), 'b.html': page('i.js'), 'c.html': page('i.js', bare), 'i.js': count }, table(), ['--pages', 'b.html,c.html']);
  fs.writeFileSync(s.at('states.txt'), 'index.html#/a\nindex.html#/b\n');
  const late = wrapPw(s, '', withInit(lateStorage));
  for (const more of [[], ['--clock', '2026-01-01T00:00:00Z']]) {
    const r = await check(s, s.compare.concat(late, more));
    assertRun(r, 0, []);
    assert.deepStrictEqual(r.br.storedDetail.map((d) => [d.stored, d.path, d.hash]), [1, 2].flatMap((n) => [[n, 'index.html', ''], [n, 'b.html', ''], [n, 'c.html', ''], [n, 'index.html', '#/a'], [n, 'index.html', '#/b']]));
  }
  // 둘째 화면부터만 다른 판. 첫 방문에서는 걸리지 않음
  fs.writeFileSync(path.join(s.site, 'i.js'), count + ' if (localStorage.getItem("n") > 3) d.style.background = "#063";');
  const diff = await check(s, s.compare.concat(late));
  assertRun(diff, 1, ['diff']);
  assert.deepStrictEqual(diff.br.diffOverOwnLimit.map((d) => [d.page, d.hash, d.stored]), [['index.html', '#/a', 1], ['index.html', '#/b', 1], ['index.html', '', 2], ['b.html', '', 2], ['c.html', '', 2]]);
});

// Chromium 156 이 바쁠 때 가끔 하는 일을 늘 하게 함: window.name 에는 두 문서 앞의 사본이 오고, 저장소는 두 번 다시 읽은 뒤에야 옴.
// 이 코드는 검사가 시계를 바꾸기 전에 돎
const staleName = () => {
  if (location.protocol !== 'file:' || window.parent !== window) return;
  URL.revokeObjectURL(URL.createObjectURL(new Blob([])));
  if (!localStorage.length) return;
  const { tries } = (history.state && history.state['__mp:session']) || { tries: 0 };
  if (tries >= 2) return;
  const old = { at: performance.timeOrigin - 1000, items: { n: '1' }, name: '' };
  window.name = tries ? '' : '__mp:session' + JSON.stringify(old); // 바로 앞 문서의 이름이 다시 읽은 문서에 늦게 오는 것도 막음
  const none = { length: 0, getItem: () => null, setItem() {}, removeItem() {} };
  for (const k of ['sessionStorage', 'localStorage']) Object.defineProperty(window, k, { configurable: true, value: none });
};

test('시계를 고정한 검사에서도 늦게 온 옛 window.name 을 앞 문서의 것으로 보지 않음', async (t) => {
  if (!needBrowser(t)) return;
  const count = 'for (const s of [localStorage, sessionStorage]) s.setItem("n", Number(s.getItem("n") || 0) + 1); ' + BOX +
    ' d.style.cssText = "height: " + localStorage.getItem("n") * 40 + "px; width: " + sessionStorage.getItem("n") * 40 + "px";';
  const s = setup(t, { 'a.css': TEAM_CSS, 'index.html': page('i.js'), 'b.html': page('i.js'), 'c.html': page('i.js'), 'i.js': count }, table(), ['--pages', 'b.html,c.html']);
  const r = await check(s, s.compare.concat(wrapPw(s, '', withInit(staleName)), '--clock', '2026-01-01T00:00:00Z'));
  assertRun(r, 0, []);
  assert.strictEqual(r.br.storedDetail.length, 6);
});

test('앞 화면이 떠나며 낸 콘솔 오류를 이어 쓰는 방문의 다음 대상에 세지 않음', async (t) => {
  if (!needBrowser(t)) return;
  const app = 'addEventListener("pagehide", function () { console.error("떠남"); });';
  const s = setup(t, { 'index.html': page('i.js'), 'b.html': page('i.js'), 'i.js': app }, table(), ['--pages', 'b.html']);
  for (const mode of [[], s.compare]) {
    const { br } = await check(s, mode);
    assert.deepStrictEqual([br.storedDetail.length, br.lists.consoleErrors], [4, []]); // 페이지를 옮겨 보는 시험(navConsoleErrors)은 떠나는 문서의 것도 셈
  }
});

test('저장소를 이어 쓰는 방문에서만 부르는 없는 파일, 콘솔 오류, 해시 화면도 봄. 비교가 없어도 같음', async (t) => {
  if (!needBrowser(t)) return;
  const files = (code) => ({ 'a.css': TEAM_CSS, 'index.html': page('i.js'), 'b.html': page('b.js'), 'i.js': 'localStorage.setItem("team", "A");',
    'b.js': 'if (localStorage.getItem("team")) { ' + code + ' }' });
  const miss = setup(t, files('new Image().src = "gone.png";'), table(), ['--pages', 'b.html']);
  const alone = await check(miss, []);
  assertRun(alone, 1, ['missedFiles']);
  assertRun(await check(miss, miss.compare), 0, []);
  const err = setup(t, files('console.error("팀 화면");'), table(), ['--pages', 'b.html']);
  const e = await check(err, err.compare);
  assertRun(e, 0, []);
  assert.deepStrictEqual(e.br.lists.consoleErrors.map((x) => [x.text, x.page, x.inOriginal]), [['팀 화면', 'b.html', true]]);
  const menu = 'var a = document.createElement("a"); a.href = "#/t"; a.textContent = "팀"; document.body.appendChild(a); if (location.hash) { ' + BOX + ' }';
  const hash = setup(t, files(menu), table(), ['--pages', 'b.html']);
  fs.writeFileSync(path.join(hash.site, 'a.css'), TEAM_CSS.replace('#036', '#063'));
  const h = await check(hash, hash.compare, null, { autoStates: true });
  assertRun(h, 1, ['diff']);
  assert.deepStrictEqual(h.br.diffOverOwnLimit.map((d) => [d.page, d.hash, d.stored]), [['b.html', '#/t', 1]]);
});

test('저장소를 이어 쓰는 방문의 둘째 바퀴에 처음 나온 해시 화면이 있어도 원본을 더 돌릴 때 걸음이 어긋나지 않음', async (t) => {
  if (!needBrowser(t)) return;
  // a 의 해시 링크는 뒤의 z 가 남긴 값이 있어야(둘째 바퀴) 나옴. 해시 화면은 열 때마다 달라 원본을 더 돌리게 함
  const a = `if (localStorage.getItem("team")) { var l = document.createElement("a"); l.href = "#/t"; l.textContent = "팀"; document.body.appendChild(l); }
if (location.hash) { ${BOX} d.style.height = 100 + Math.random() * 300 + "px"; }`;
  const s = setup(t, { 'a.css': TEAM_CSS, 'index.html': page('i.js'), 'a.html': page('a.js'), 'z.html': page('z.js'), 'i.js': '', 'a.js': a, 'z.js': 'localStorage.setItem("team", "A");' },
    table(), ['--pages', 'a.html,z.html']);
  const { br } = await check(s, s.compare.concat('--shots', s.at('shots')), null, { autoStates: true });
  assert.deepStrictEqual(br.storedDetail.map((d) => [d.stored, d.page, d.hash]), [[1, 'index.html', ''], [1, 'a.html', ''], [1, 'z.html', ''],
    [2, 'index.html', ''], [2, 'a.html', ''], [2, 'z.html', ''], [2, 'a.html', '#/t']]);
  assert.ok(fs.existsSync(path.join(s.at('shots'), 'stored2-3-original-3.png')), '원본을 더 돌림');
  assert.deepStrictEqual(br.storedDetail.map((d) => d.noise > 0), [false, false, false, false, false, false, true], JSON.stringify(br.storedDetail));
});

test('저장소를 이어 쓰는 방문에서만 멈추는 페이지는 어느 판이 멈췄는지 적고 끝남', async (t) => {
  if (!needBrowser(t)) return;
  const hang = (when) => ({ 'index.html': page('i.js'), 'b.html': page('b.js'), 'i.js': 'localStorage.setItem("team", "A");',
    'b.js': 'if (localStorage.getItem("team") && ' + when + ') for (;;) {}' });
  for (const [when, side] of [['window.__mock', 'single'], ['!window.__mock', 'original']]) {
    const s = setup(t, hang(when), table(), ['--pages', 'b.html']);
    const r = await check(s, s.compare.concat('--timeout-ms', '4000'));
    assert.strictEqual(r.status, 1, r.stderr);
    assert.deepStrictEqual(r.br.pagesFailed.map((p) => [p.target.page, p.target.stored, p.side, p.reason]), [['b.html', 1, side, 'timeout']]);
  }
});

test('쿠키로 다시 온 사람을 가리는 앱은 단일 파일(file:)에서 늘 첫 방문이라 --compare-serve 비교에서 diff 로 드러남', async (t) => {
  if (!needBrowser(t)) return;
  const app = WELCOME.replace('!localStorage.getItem("seen")', '!/seen/.test(document.cookie)').replace('localStorage.setItem("seen", "1")', 'document.cookie = "seen=1"');
  const s = setup(t, { 'index.html': page('app.js'), 'b.html': page('app.js'), 'app.js': app }, table(), ['--pages', 'b.html']);
  const r = await check(s, s.compare);
  assertRun(r, 1, ['diff']);
  assert.deepStrictEqual(over(r), [['b.html', 1], ['index.html', 2]]);
  assertRun(await check(s, ['--compare-dir', s.site]), 0, []);
});

test('편집 시험: 첫 방문에만 뜨는 안내창의 색 규칙이 후보여도 늘 첫 방문으로 열어 changed', async (t) => {
  if (!needBrowser(t)) return;
  const app = 'if (!localStorage.getItem("seen")) { localStorage.setItem("seen", "1"); var d = document.createElement("div"); d.className = "welcome"; d.innerHTML = "<b>처음</b>"; document.body.appendChild(d); }';
  const css = CSS + '.welcome { position: fixed; inset: 0; background: #036; color: #fff; }\n.welcome b { color: #ff0; }\n';
  const s = setup(t, { 'a.css': css, 'index.html': page('app.js'), 'app.js': app });
  for (const how of ['auto', '.welcome|background|#ff00ff']) {
    const r = await check(s, ['--edit-probe', how]);
    assertRun(r, 0, []);
    assert.deepStrictEqual([r.br.editProbe, r.br.editDetail.selector, r.br.editDetail.after], ['changed', '.welcome', r.br.editDetail.after], how);
    assert.match(r.br.editDetail.after, /255, 0, 255/);
  }
});

// ---------- 이동, 주소, 재조회 ----------

test('/ 로 끝나는 API 를 되풀이 조회하고 그 사이에 HTML 조각을 읽어도 원본의 녹화 순서가 처음으로 돌아가지 않아 두 판의 화면이 같음', async (t) => {
  if (!needBrowser(t)) return;
  const poll = `(async function () {
  var out = [];
  for (var i = 0; i < 3; i++) { out.push(await (await fetch("/api/items/")).text()); await fetch("part.html"); }
  document.querySelector("p").textContent = out.join(" ");
  console.error("답 " + out.join(" "));
})();`;
  const mock = table({ method: 'GET', path: '/api/items/', query: '', seq: ['A', 'B'].map((body) => ({ status: 200, headers: {}, body, enc: 'utf8' })) });
  const s = setup(t, { 'index.html': page('app.js'), 'app.js': poll, 'part.html': '<b>조각</b>' }, mock);
  const r = await check(s, s.compare);
  assertRun(r, 0, []);
  assert.deepStrictEqual(r.br.lists.consoleErrors.map((e) => [e.text, e.inOriginal]), [['답 A B B', true]]);
});

test('--external keep-links 로 남긴 바깥 링크: 원본과 같은 글과 모양이고, 검사는 자원 요청으로 세지 않고, 누르면 그 주소로 감', async (t) => {
  if (!needBrowser(t)) return;
  const out = await outside(t);
  const href = 'http://' + out.host + '/help?a=1&amp;b=2';
  const body = '<a id="x" href="' + href + '">도움말</a><map name="m"><area href="' + href + '"></map><a href="b.html">다음</a>';
  const s = setup(t, { 'index.html': page('a.js', body), 'b.html': page('a.js', body), 'a.js': 'console.error("주소 " + x.href + " " + x.getAttribute("href"));' },
    null, ['--pages-auto', '--external', 'keep-links']);
  const r = await check(s, s.compare);
  assertRun(r, 0, []);
  assert.deepStrictEqual([r.br.outward, r.br.navOutward, r.br.nav.link, out.hits], [0, 0, 'ok', []]);
  const p = await newPage();
  await p.goto(pathToFileURL(s.at('o.html')).href);
  await Promise.all([p.waitForURL('http://' + out.host + '/**'), p.click('#x')]);
  assert.ok(out.hits.includes('GET /help?a=1&b=2'), out.hits.join());
  await p.close();
});

test('--pages-auto 로 페이지가 된 HTML 을 앱이 fetch, XHR 로 읽어 넣어도 원본과 같은 글과 화면이고 놓친 파일이 없음', async (t) => {
  if (!needBrowser(t)) return;
  const part = '<link rel="stylesheet" href="part.css"><img id="i" src="img/i.svg"><a href="b.html?x=1">다음</a><script src="a.js"></script>';
  const app = `function put(id, text) { console.error(id + " " + text); document.getElementById(id).innerHTML = text; }
fetch("part.html?v=1").then(function (r) { return r.text(); }).then(function (x) { put("one", x); });
fetch("sub/").then(function (r) { return r.text(); }).then(function (x) { put("two", x); });
var q = new XMLHttpRequest(); q.open("GET", "part.html"); q.onload = function () { put("three", q.responseText); }; q.send();
[l.href, l.getAttribute("href"), location.href, location.pathname + "?x=2"].forEach(function (u, i) {
  fetch(u).then(function (r) { return r.text(); }).then(function (x) { console.error("링크 " + i + " " + x); });
});`;
  const slots = '<a id="l" href="b.html?q=1#z">다음</a><div id="one"></div><div id="two"></div><div id="three"></div>';
  const site = { 'index.html': page('app.js', slots), 'b.html': page('a.js') };
  const s = setup(t, { 'index.html': site['index.html'], 'part.html': part, 'part.css': 'a { color: red; }', 'sub/index.html': '<h2>하위</h2><img src="/img/i.svg">',
    'b.html': site['b.html'], 'a.js': '', 'app.js': app, 'img/i.svg': svg(30) }, null, ['--pages-auto']);
  const r = await check(s, s.compare.concat('--pages', 'index.html,b.html'));
  assertRun(r, 0, []);
  assert.deepStrictEqual([r.br.missedFiles, r.br.lists.consoleErrors.map((e) => e.text).sort()],
    [0, ['one ' + part, 'three ' + part, 'two <h2>하위</h2><img src="/img/i.svg">']
      .concat(['b.html', 'b.html', 'index.html', 'index.html'].map((p, i) => '링크 ' + i + ' ' + site[p])).sort()]);
});

// 그려진 화면의 색 모음('r,g,b')
async function paintedColors(p) {
  const { rgba } = decodePng(await p.screenshot());
  const seen = new Set();
  for (let i = 0; i < rgba.length; i += 4) seen.add(rgba[i] + ',' + rgba[i + 1] + ',' + rgba[i + 2]);
  return seen;
}

test('image-set 의 따옴표 주소(디자인 CSS, style, 스크립트)와 스크립트가 넣는 feImage 의 그림이 원본과 같은 화면이고 놓친 파일이 없음', async (t) => {
  if (!needBrowser(t)) return;
  const paint = (color) => '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="' + color + '"/></svg>';
  const css = CSS + 'div { width: 80px; height: 80px; }\n#a { background: image-set("img/a2.svg" type("image/none") 1x, "img/a.svg" 1x); }\n';
  const fe = '<svg width="80" height="80"><filter id="f" x="0" y="0" width="1" height="1"><feImage href="img/e.svg"></feImage></filter><rect width="80" height="80" filter="url(#f)"></rect></svg>';
  const app = `d.style.backgroundImage = 'image-set("img/d.svg" 1x)';
g.innerHTML = ${JSON.stringify(fe.replace(/#?\bf\b(?=[)"])/g, (m) => m + '2'))};
h.setAttribute('href', 'img/h.svg');`;
  const body = '<style>#c { background: -webkit-image-set("img/c.svg" 1x); }</style><div id="a"></div><div id="c"></div><div id="d"></div><div id="g"></div>' + fe +
    '<svg width="80" height="80"><filter id="f3" x="0" y="0" width="1" height="1"><feImage id="h"></feImage></filter><rect width="80" height="80" filter="url(#f3)"></rect></svg>';
  const img = Object.fromEntries([['a', 'red'], ['a2', 'black'], ['c', 'lime'], ['d', 'blue'], ['e', 'orange'], ['h', 'purple']].map(([n, c]) => ['img/' + n + '.svg', paint(c)]));
  const s = setup(t, Object.assign({ 'index.html': page('app.js', body), 'a.css': css, 'app.js': app }, img));
  const r = await check(s, s.compare);
  assertRun(r, 0, []);
  assert.strictEqual(r.br.missedFiles, 0);
  // 두 판 모두 그림이 없어서 같은 것이 아님
  const p = await newPage();
  for (const url of [pathToFileURL(path.join(s.site, 'index.html')).href, pathToFileURL(s.at('o.html')).href]) {
    await p.goto(url);
    await p.waitForTimeout(300);
    const colors = await paintedColors(p);
    ['255,0,0', '0,255,0', '0,0,255', '255,165,0', '128,0,128'].forEach((c) => assert.ok(colors.has(c), url + ' 에 없는 색 ' + c + ': ' + [...colors].join(' ')));
  }
  await p.close();
});

// 페이지에서 script 를 돌리고 새 문서가 열릴 때까지 기다림
async function leave(page, script) {
  const opened = page.waitForNavigation({ waitUntil: 'load' });
  await page.evaluate((code) => { setTimeout(code, 0); }, script);
  await opened;
}
// 페이지 이름과 주소의 query. 페이지 인자는 앱의 것이 아니라 뺌
const place = () => [document.title, location.search.slice(1).split('&').filter((kv) => kv.indexOf('__mp=')).join('&'), location.hash];
const NAMED = (title, more) => '<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + title + '</title><link rel="stylesheet" href="a.css"></head><body><p>' + title +
  '</p>' + (more || '') + '</body></html>\n';
const FORM = 'var f = document.createElement("form"); f.innerHTML = "<input name=q value=abc>"; document.body.appendChild(f); ';

test('진입이 아닌 페이지에서 query 만 바꾸는 이동, form 제출, history 뒤 새로고침이 원본처럼 같은 페이지. 진입 페이지의 주소에는 아무것도 붙지 않음', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': NAMED('첫 화면'), 'list.html': NAMED('목록', '<a href="index.html">처음</a>') }, table(), ['--pages', 'list.html']);
  const single = pathToFileURL(s.at('o.html')).href;
  const page = await newPage();
  // [이동하는 코드, 기대하는 자리, 새로고침하는지]
  const steps = [['location.search = "?q=1"', 'q=1', ''], ['location.href = "?q=1#x"', 'q=1', '#x'], ['location.replace("?q=1")', 'q=1', ''],
    ['location.href = location.pathname + "?q=2"', 'q=2', ''], [FORM + 'f.submit()', 'q=abc', ''], [FORM + 'f.requestSubmit()', 'q=abc', ''],
    ['var a = document.createElement("a"); a.href = location.pathname + "?q=3"; document.body.appendChild(a); a.click()', 'q=3', ''],
    ['history.pushState({}, "", "?tab=2")', 'tab=2', '', true], ['history.replaceState({}, "", "?tab=2")', 'tab=2', '', true],
    ['history.pushState({}, "", "?tab=2"); location.hash = "x"', 'tab=2', '#x', true]];
  for (const url of [pathToFileURL(path.join(s.site, 'list.html')).href, single + '?__mp=list.html']) {
    for (const [code, query, hash, reload] of steps) {
      await page.goto(url);
      if (reload) { await page.evaluate(code); await page.reload(); } else await leave(page, code);
      assert.deepStrictEqual(await page.evaluate(place), ['목록', query, hash], url + ' ' + code);
    }
    await page.evaluate('history.pushState({}, "", "?tab=3")');
    await leave(page, 'document.querySelector("a").click()');
    assert.strictEqual((await page.evaluate(place))[0], '첫 화면');
    await page.goBack();
    assert.deepStrictEqual(await page.evaluate(place), ['목록', 'tab=3', '']);
  }
  await page.goto(single);
  await leave(page, 'location.search = "?q=1"');
  assert.strictEqual(page.url(), single + '?q=1');
  // 같은 기록 자리에 남은 앞 페이지의 표시가 진입 페이지를 바꾸지 않음
  await page.goto(single + '?__mp=list.html');
  await page.evaluate('sessionStorage.clear(); history.replaceState({}, "", "?tab=2")');
  assert.strictEqual(page.url(), single + '?tab=2&__mp=list.html');
  await page.evaluate('history.replaceState({}, "", "?tab=2")');
  assert.deepStrictEqual([page.url(), await page.evaluate(() => sessionStorage.length)], [single + '?tab=2', 1]);
  await leave(page, 'location.replace("index.html")');
  await page.evaluate('history.replaceState({}, "", "?x=1")');
  await page.reload();
  assert.deepStrictEqual([page.url(), await page.title(), await page.evaluate(() => sessionStorage.length)], [single + '?x=1', '첫 화면', 0]);
  await page.close();
});

// 로그아웃하면 진입 페이지로 가고, 진입 페이지는 언어 값을 붙여 다시 엶
test('주소를 맞추는 페이지에서 location.replace 로 간 진입 페이지가 다시 query 를 바꿔도 앞 페이지가 열리지 않음', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': NAMED('첫 화면', '<script>if (location.search.indexOf("lang=") < 0) location.replace("?lang=ko");</script>'),
    'list.html': NAMED('목록', '<script>function sync() { if (location.search !== "?tab=1") history.replaceState(null, "", "?tab=1"); } sync(); setTimeout(sync, 0);</script>') },
  table(), ['--pages', 'list.html']);
  const page = await newPage();
  for (const url of [pathToFileURL(path.join(s.site, 'list.html')).href, pathToFileURL(s.at('o.html')).href + '?__mp=list.html']) {
    await page.goto(url);
    await page.waitForFunction(() => location.search === '?tab=1');
    await page.evaluate(() => { setTimeout(() => location.replace('index.html'), 0); });
    await page.waitForFunction(() => location.search.indexOf('lang=ko') >= 0 && document.readyState === 'complete');
    assert.deepStrictEqual(await page.evaluate(place), ['첫 화면', 'lang=ko', ''], url);
  }
  await page.close();
});

test('새 창, 이름 있는 창, iframe 으로 보내는 GET form 이 원본과 같은 페이지를 열고 form 은 그대로 남음', async (t) => {
  if (!needBrowser(t)) return;
  const form = (attrs, button) => '<form ' + attrs + '><input name="q" value="1"><button ' + (button || '') + '>보냄</button></form>';
  const s = setup(t, { 'index.html': NAMED('첫 화면', form('target="_blank"')), 'sub/보기 a.html': NAMED('보기'),
    'sub/list.html': NAMED('목록', form('target="_blank"') + form('target="_blank" action="보기 a.html?gone=1"') +
      form('', 'formtarget="_blank" formaction="../index.html"') + form('target="pop" action="보기 a.html"') + form('target="frame"') +
      form('target="_blank" onsubmit="event.preventDefault(); window.stopped = 1"') + '<iframe name="frame"></iframe>') }, table(), ['--pages', 'sub/list.html,sub/보기 a.html']);
  const clicks = (n) => 'document.querySelectorAll("button")[' + n + '].click()';
  // [form 을 보내는 코드, 기대하는 페이지]
  const steps = [[clicks(0), '목록'], ['document.forms[0].submit()', '목록'], [clicks(1), '보기'], [clicks(2), '첫 화면'],
    ['window.open("", "pop"); document.forms[3].submit()', '보기'], [clicks(4), '목록'], ['document.forms[4].submit()', '목록']];
  const single = pathToFileURL(s.at('o.html')).href;
  for (const url of [pathToFileURL(path.join(s.site, 'sub/list.html')).href, single + '?__mp=sub/list.html']) {
    for (const [code, title] of steps) {
      const page = await newPage();
      await page.goto(url);
      const forms = await page.evaluate(() => Array.from(document.forms, (f) => f.outerHTML));
      const opened = /4\]/.test(code) ? null : page.waitForEvent('popup');
      await page.evaluate(code);
      const target = opened ? await opened : page.frame({ name: 'frame' });
      await target.waitForFunction(() => location.search && document.title && document.readyState === 'complete');
      assert.deepStrictEqual(await target.evaluate(place), [title, 'q=1', ''], url + ' ' + code);
      assert.deepStrictEqual(await page.evaluate(() => Array.from(document.forms, (f) => f.outerHTML)), forms);
      assert.deepStrictEqual(await page.evaluate(() => Array.from(new FormData(document.forms[0]).keys())), ['q']);
      await page.close();
    }
  }
  const page = await newPage();
  await page.goto(single + '?__mp=sub/list.html');
  await page.evaluate(clicks(5));
  assert.deepStrictEqual([await page.evaluate(() => window.stopped), page.context().pages().length], [1, 1]);
  await page.goto(single);
  const [opened] = await Promise.all([page.waitForEvent('popup'), page.evaluate(clicks(0))]);
  await opened.waitForURL(single + '?q=1');
  await page.close();
});

// base 요소가 있는 하위 페이지. action 이 없는 form 은 base 가 아니라 지금 페이지로 감
test('base 가 있는 하위 페이지의 action 없는 GET form 과, 링크에서 읽은 주소를 action 에 넣은 GET form 이 원본과 같은 페이지를 엶', async (t) => {
  if (!needBrowser(t)) return;
  const body = '<a href="view.html">보기</a><form><input name="q" value="1"></form>';
  const s = setup(t, { 'index.html': NAMED('첫 화면', body.replace('view', 'sub/view')), 'sub/index.html': NAMED('하위'), 'sub/view.html': NAMED('보기'),
    'sub/list.html': NAMED('목록', body).replace('<head>', '<head><base href="./">').replace('a.css', '../a.css') }, table(), ['--pages-auto']);
  const f = 'var f = document.forms[0], a = document.querySelector("a"); ';
  const send = 'f.requestSubmit()';
  // [form 을 맞추는 코드, 진입 페이지에서 열리는 페이지, 목록에서 열리는 페이지]
  const steps = [['', '첫 화면', '목록'], ['f.action = a.getAttribute("href"); ', '보기', '보기'], ['f.action = a.href; ', '보기', '보기'],
    ['f.action = a.getAttribute("href") + "?gone=1"; ', '보기', '보기'], ['f.setAttribute("action", a.href + "?gone=1#x"); ', '보기', '보기']];
  for (const [name, at] of [['index.html', 1], ['sub/list.html', 2]]) {
    for (const url of [pathToFileURL(path.join(s.site, name)).href, pathToFileURL(s.at('o.html')).href + (at === 1 ? '' : '?__mp=' + name)]) {
      for (const step of steps) {
        const page = await newPage();
        await page.goto(url);
        const [opened] = await Promise.all([page.waitForEvent('popup'), page.evaluate(f + step[0] + 'f.target = "_blank"; ' + send)]);
        await opened.waitForFunction(() => location.search && document.title && document.readyState === 'complete');
        assert.deepStrictEqual((await opened.evaluate(place)).slice(0, 2), [step[at], 'q=1'], url + ' 새 창 ' + step[0]);
        for (const how of [send, 'f.submit()']) {
          await page.goto(url);
          await leave(page, f + step[0] + how);
          assert.deepStrictEqual((await page.evaluate(place)).slice(0, 2), [step[at], 'q=1'], url + ' ' + how + ' ' + step[0]);
        }
        await page.close();
      }
    }
  }
});

test('지금 페이지의 조각만 다른 링크와 이동은 처음부터 문서 안 이동이라 화면의 상태가 남음. query 가 다르면 원본처럼 새로 읽음', async (t) => {
  if (!needBrowser(t)) return;
  const body = '<a id="r" href="index.html#/r">r</a><a id="same" href="index.html#/r">r</a><a id="q" href="index.html?x=1#/r">q</a>' +
    '<script>var log = []; addEventListener("hashchange", function () { log.push(location.hash); });</script>';
  const s = setup(t, { 'index.html': NAMED('첫 화면', body), 'list.html': NAMED('목록', body.replace(/index\.html/g, 'list.html')) }, table(), ['--pages', 'list.html']);
  const post = (action) => 'var f = document.createElement("form"); f.method = "post"; f.action = "' + action + '"; document.body.append(f); f.submit();';
  const seen = [];
  for (const single of [false, true]) {
    for (const name of ['index.html', 'list.html']) {
      const page = await newPage();
      const url = single ? pathToFileURL(s.at('o.html')).href + (name === 'index.html' ? '' : '?__mp=' + name) : pathToFileURL(path.join(s.site, name)).href;
      await page.goto(url);
      await page.evaluate(() => { window.kept = 1; });
      const out = [];
      const from = await page.evaluate(() => history.length);
      const step = async (code) => {
        await page.evaluate((c) => { setTimeout(c, 0); }, code);
        await page.waitForTimeout(150);
        out.push(await page.evaluate((n) => [window.kept, location.hash, window.log.join(), history.length - n], from));
      };
      for (const code of ['r.click()', 'same.click()', 'location.href = "' + name + '#/s"', 'location.replace("' + name + '#/t")', 'location.href = location.pathname + location.search + "#/u"', 'history.back()']) await step(code);
      await leave(page, 'q.click()');
      out.push([await page.evaluate(() => window.kept), await page.evaluate(place)]);
      // 조각만 다른 주소로 보내는 POST form 은 문서 안 이동이 아니라 새로 읽음
      for (const hash of ['#/p', '#/p2']) {
        await page.goto(url);
        await page.evaluate(() => { window.kept = 1; });
        if (hash === '#/p2') await page.evaluate((h) => { location.hash = h; }, hash);
        await Promise.all([page.waitForEvent('load'), page.evaluate(post(name + hash))]);
        out.push([await page.evaluate(() => window.kept), await page.evaluate(place)]);
      }
      seen.push(out);
      await page.close();
    }
  }
  assert.deepStrictEqual(seen[0].map((x) => x[0]), [1, 1, 1, 1, 1, 1].concat(Array(3).fill(undefined)));
  assert.deepStrictEqual(seen[0].slice(0, 4).map((x) => x[1]), ['#/r', '#/r', '#/s', '#/t']);
  assert.deepStrictEqual(seen.slice(2), seen.slice(0, 2));
});

// 보낼 칸이 없는 GET form 과 "a.html?#x" 는 도착 주소의 query 가 비어 있어, 조각만 다른 a.html 과 다른 주소
test('보낼 칸이 없는 GET form 을 지금 페이지의 조각만 다른 주소로 보내면 원본처럼 새로 읽음. 빈 query 끼리는 문서 안 이동', async (t) => {
  if (!needBrowser(t)) return;
  const form = '<form id="f"><input value="이름 없음"><button>보냄</button></form>';
  const s = setup(t, { 'index.html': NAMED('첫 화면', form), 'list.html': NAMED('목록', form) }, table(), ['--pages', 'list.html']);
  const seen = [];
  for (const single of [false, true]) {
    for (const name of ['index.html', 'list.html']) {
      const send = (action, how) => 'f.action = "' + action + '"; ' + (how || 'f.submit()');
      const flows = [[send(name + '#x'), send(name + '#x'), send(name + '#y'), 'location.href = "' + name + '#z"'], [send(name + '#x', 'f.requestSubmit()'), send(name + '#')],
        ['location.href = "' + name + '#/list?#x"', 'location.href = "' + name + '#/list?#y"', 'location.href = "' + (name === 'index.html' ? 'list.html' : 'index.html') + '#/list?#x"'],
        ['location.hash = "x"', send(name + '#x')], ['location.href = "' + name + '?#a"', 'location.href = "?#b"', 'location.replace("' + name + '?#c")'], ['f.submit()', 'f.submit()'],
        [send(name + '?gone=1#x'), send((name === 'index.html' ? 'list.html' : 'index.html') + '#x'), send((name === 'index.html' ? 'list.html' : 'index.html') + '#y')]];
      for (const flow of flows) {
        const page = await newPage();
        await page.goto(single ? pathToFileURL(s.at('o.html')).href + (name === 'index.html' ? '' : '?__mp=' + name) : pathToFileURL(path.join(s.site, name)).href);
        const out = [];
        for (const code of flow) {
          await page.evaluate((c) => { window.kept = 1; setTimeout(c, 0); }, code);
          await page.waitForTimeout(200);
          await page.waitForFunction(() => document.title && document.readyState === 'complete');
          out.push([await page.evaluate(() => window.kept === 1), await page.evaluate(place)]);
        }
        seen.push(out);
        await page.close();
      }
    }
  }
  const half = seen.length / 2;
  assert.deepStrictEqual(seen[0].map((x) => [x[0], x[1][2]]), [[false, '#x'], [true, '#x'], [true, '#y'], [false, '#z']]); // 이 꼴이 아니면 시험이 헛돎
  assert.deepStrictEqual(seen.slice(half), seen.slice(0, half));
});

// 만든 파일의 글을 통째로 iframe 의 srcdoc 에 넣은 페이지. 그 틀을 돌려줌
async function frameOf(page, host, html) {
  await page.goto(host);
  await page.evaluate((text) => { const f = document.createElement('iframe'); f.srcdoc = text; document.body.append(f); }, html);
  return page.frames()[1];
}
const FRAME_APP = `addEventListener("hashchange", function () { note.textContent += " 조각" + location.hash; });
var img = new Image(); img.src = new URL("../i.svg", document.baseURI).href;
Promise.all([fetch("d.json").then(function (r) { return r.text(); }), fetch("/api/x").then(function (r) { return r.text(); }),
  fetch(new Request("/api/x")).then(function (r) { return r.text(); }), img.decode().then(function () { return img.naturalWidth; }, function () { return "없음"; })])
  .then(function (all) { note.textContent = location.search.replace(/[?&]?__mp=[^&]*/, "") + " " + all.join(" "); note.className = "ok"; });`;
test('여러 페이지로 만든 파일의 글을 다른 페이지의 srcdoc 에 넣어도 부모 페이지의 주소를 기준으로 열리고, 그 틀 안에서 페이지를 옮김', async (t) => {
  if (!needBrowser(t)) return;
  const body = '<a id="next" href="b.html?id=5">다음</a><a id="self" href="#x">조각</a><a id="route" href="a.html#y">경로</a><form><input name="q" value="1"></form>' +
    '<img src="../i.svg"><p id="note"></p><script>' + FRAME_APP + '</script>';
  const s = setup(t, { 'index.html': NAMED('첫 화면', '<p id="note" class="ok"></p>'), 'sub/a.html': NAMED('목록', body).replace('a.css', '../a.css'),
    'sub/b.html': NAMED('상세', body).replace('a.css', '../a.css').replace('b.html', 'a.html').replace('a.html#', 'b.html#'), 'sub/d.json': '7', 'i.svg': svg(30) },
  table(route('GET', '/api/x', '녹화')), ['--pages-auto']);
  bs.build(bs.readArgs([s.site, '--entry', 'sub/a.html', '--pages-auto', '--mock', s.at('mock.json'), '--out', s.at('o.html')]));
  const html = fs.readFileSync(s.at('o.html'), 'utf8');
  fs.writeFileSync(s.at('host.html'), '<!DOCTYPE html><meta charset="utf-8"><title>바깥</title><body>');
  const server = http.createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(req.url.indexOf('/view/') ? '' : fs.readFileSync(s.at('host.html'))); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  for (const host of [pathToFileURL(s.at('host.html')).href + '?v=1#z', 'http://127.0.0.1:' + server.address().port + '/view/host?v=1']) {
    const page = await newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const frame = await frameOf(page, host, html);
    const seen = async (title) => {
      await frame.waitForFunction((x) => document.title === x && document.querySelector('#note.ok'), title, { timeout: 5000 });
      return frame.evaluate(() => [document.title, document.getElementById('note').textContent, document.querySelector('img').naturalWidth, document.baseURI.split('/.mock-vroot/')[1].split('?')[0]]);
    };
    const first = ['목록', ' 7 녹화 녹화 30', 30, 'sub/a.html'];
    assert.deepStrictEqual(await seen('목록'), first, host);
    await frame.evaluate(() => { document.getElementById('self').click(); });
    await frame.waitForFunction(() => /조각#x$/.test(document.getElementById('note').textContent));
    await frame.evaluate(() => { document.getElementById('route').click(); });
    await frame.waitForFunction(() => /조각#x 조각#y$/.test(document.getElementById('note').textContent));
    // query 는 브라우저가 못 바꾸게 하지만 오류는 없고, location.pathname 으로 만든 주소도 지금 페이지
    assert.deepStrictEqual(await frame.evaluate(() => {
      history.pushState({ a: 1 }, '', '?tab=2#z');
      const seen = [history.state.a, location.hash];
      history.replaceState(null, '', location.pathname + location.search + '#w');
      return seen.concat(location.hash);
    }), [1, '#z', '#w']);
    await frame.evaluate(() => { document.getElementById('next').click(); });
    assert.deepStrictEqual(await seen('상세'), ['상세', '?id=5 7 녹화 녹화 30', 30, 'sub/b.html']);
    await frame.evaluate(() => { setTimeout(() => document.forms[0].requestSubmit(), 0); });
    await frame.waitForFunction(() => /q=1/.test(location.search) && document.querySelector('#note.ok'));
    assert.deepStrictEqual((await seen('상세')).slice(0, 2), ['상세', '?q=1 7 녹화 녹화 30']);
    await frame.evaluate(() => { setTimeout(() => { location.search = '?t=1'; }, 0); });
    await frame.waitForFunction(() => /t=1/.test(location.search) && document.querySelector('#note.ok'));
    assert.deepStrictEqual((await seen('상세')).slice(0, 2), ['상세', '?t=1 7 녹화 녹화 30']);
    await frame.evaluate(() => { setTimeout(() => { location.href = 'a.html?t=2'; }, 0); });
    assert.deepStrictEqual((await seen('목록')).slice(0, 2), ['목록', '?t=2 7 녹화 녹화 30']);
    await frame.evaluate(() => { setTimeout(() => { location.href = location.pathname + '?t=3'; }, 0); });
    await frame.waitForFunction(() => /t=3/.test(location.search) && document.querySelector('#note.ok'));
    await frame.evaluate(() => { setTimeout(() => history.back(), 0); });
    await frame.waitForFunction(() => /t=2/.test(location.search) && document.querySelector('#note.ok'));
    assert.deepStrictEqual([await page.title(), page.frames().length, await frame.evaluate(() => window.__mock.misses), errors], ['바깥', 2, [], []], host);
    await page.close();
  }
});

// submit 이벤트에서 앱이 보는 값
const SUBMIT_APP = `<script>var seen = [];
addEventListener("error", function (e) { seen.push("오류 " + e.message); });
addEventListener("submit", function (e) {
  if (!e.target.matches || !e.target.matches("form")) { seen.push("form 아님"); return; }
  var b = e.target.querySelector("button");
  seen.push([Array.from(new FormData(e.target).keys()).join(), e.target.getAttribute("action"), b.getAttribute("formaction")]);
  if (e.target.id === "stop") e.preventDefault();
});
document.addEventListener("submit", function (e) { if (e.target.id === "quiet") { e.preventDefault(); e.stopPropagation(); } });</script>`;
test('submit 이벤트에서 앱이 읽는 FormData 와 action 은 원본과 같고, form 이 아닌 대상의 submit 에서 오류가 없음', async (t) => {
  if (!needBrowser(t)) return;
  const form = (id) => '<form id="' + id + '" target="_blank" action="view.html"><input name="q" value="1"><button formaction="view.html?b=1">보냄</button></form>';
  const s = setup(t, { 'index.html': NAMED('첫 화면'), 'view.html': NAMED('보기'), 'list.html': NAMED('목록', form('stop') + form('quiet') + form('go') + SUBMIT_APP) },
    table(), ['--pages', 'list.html,view.html']);
  const out = [];
  for (const url of [pathToFileURL(path.join(s.site, 'list.html')).href, pathToFileURL(s.at('o.html')).href + '?__mp=list.html']) {
    const page = await newPage();
    await page.goto(url);
    await page.evaluate(() => {
      window.dispatchEvent(new Event('submit'));
      document.dispatchEvent(new Event('submit', { bubbles: true }));
      document.querySelector('#stop').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      document.querySelector('#stop button').click();
      document.querySelector('#quiet button').click();
    });
    const opened = page.waitForEvent('popup');
    const after = await page.evaluate(() => {
      window.addEventListener('submit', (e) => window.seen.push('늦게 붙임 ' + Array.from(new FormData(e.target).keys())));
      document.querySelector('#go').requestSubmit(document.querySelector('#go button'));
      return Array.from(new FormData(document.querySelector('#go')).keys());
    });
    const view = await opened;
    await view.waitForFunction(() => location.search && document.title && document.readyState === 'complete');
    out.push([await page.evaluate(() => window.seen), after, await view.evaluate(place), await page.evaluate(() => document.querySelector('#go').outerHTML)]);
    await page.close();
  }
  const read = ['q', 'view.html', 'view.html?b=1'];
  assert.deepStrictEqual(out[0].slice(0, 3), [['form 아님', 'form 아님', read, read, read, '늦게 붙임 q'], ['q'], ['보기', 'q=1', '']]);
  assert.deepStrictEqual(out[1], out[0]);
});

test('Chromium 이 file:// 의 새 문서에 sessionStorage 를 빈 채로 열어도 앱은 앞 문서가 적은 값을 봄. window.name 은 앱의 것 그대로', async (t) => {
  if (!needBrowser(t)) return;
  const app = 'window.seen = [sessionStorage.getItem("token"), sessionStorage.length, window.name]; addEventListener("pagehide", () => { if (window.last) sessionStorage.setItem("last", window.last); });';
  const s = setup(t, { 'index.html': NAMED('첫 화면', '<a href="b.html">다음</a><script src="i.js"></script>'), 'b.html': NAMED('둘째', '<script src="i.js"></script>'), 'i.js': app }, table(), ['--pages', 'b.html']);
  // 그 일은 바쁠 때만 가끔 나므로, 문서마다 런타임보다 먼저 같은 처지를 만듦. 끝내 안 오는 때와, 다시 읽은 문서에는 오는 때(실제 브라우저)
  const never = () => { if (location.protocol === 'file:') sessionStorage.clear(); };
  const late = () => {
    if (location.protocol !== 'file:' || (history.state && history.state['__mp:session'])) return;
    Object.defineProperty(window, 'sessionStorage', { configurable: true, value: { length: 0, getItem: () => null, setItem() {}, removeItem() {} } });
  };
  for (const init of [never, late]) {
    const page = await newPage();
    const seen = () => page.waitForFunction(() => window.seen).then((h) => h.jsonValue());
    await page.goto(pathToFileURL(s.at('o.html')).href);
    assert.deepStrictEqual(await seen(), [null, 0, '']);
    await page.addInitScript(init);
    await page.evaluate(() => { sessionStorage.setItem('token', 'T'); window.name = 'app'; });
    await page.reload();
    assert.deepStrictEqual(await seen(), ['T', 1, 'app']);
    // 끝내 안 오면 되돌릴 것은 beforeunload 때의 사본뿐(limits.md 2절)
    const last = init === late ? '떠나며 적음' : null;
    await page.evaluate(() => { window.last = '떠나며 적음'; });
    await leave(page, 'document.querySelector("a").click()');
    assert.deepStrictEqual([await seen(), await page.evaluate(() => [document.title, sessionStorage.getItem('last')])], [['T', last ? 2 : 1, 'app'], ['둘째', last]]);
    await page.goBack();
    assert.deepStrictEqual([await seen(), await page.evaluate(() => [document.title, sessionStorage.getItem('last')])], [['T', last ? 2 : 1, 'app'], ['첫 화면', last]]);
    // 앱이 비운 것은 되살리지 않음
    await page.evaluate(() => { delete window.last; sessionStorage.clear(); });
    await page.reload();
    assert.deepStrictEqual(await seen(), [null, 0, 'app']);
    await page.close();
  }
});

test('Chromium 이 file:// 의 새 문서에 sessionStorage 를 옛 값으로 열어도 앱은 바로 앞 문서의 값을 봄. 늦게 온 옛 사본은 안 쓰고, 다른 탭에는 아무것도 보이지 않음', async (t) => {
  if (!needBrowser(t)) return;
  const app = 'window.seen = [Object.keys(sessionStorage).filter((k) => k.indexOf("__mp:")).sort().map((k) => k + "=" + sessionStorage[k]).join(), localStorage.length, window.name];' +
    'addEventListener("beforeunload", () => { if (window.last) sessionStorage.setItem("last", window.last); });';
  const s = setup(t, { 'index.html': NAMED('첫 화면', '<a href="b.html">다음</a><script src="i.js"></script>'), 'b.html': NAMED('둘째', '<script src="i.js"></script>'), 'i.js': app }, table(), ['--pages', 'b.html']);
  const probe = await newPage();
  const context = await probe.context().browser().newContext();
  await probe.close();
  const page = await context.newPage();
  // 런타임이 다시 읽는 중인 문서에는 seen 이 없음
  const seen = () => page.waitForFunction(() => window.seen).then((h) => h.jsonValue());
  const url = pathToFileURL(s.at('o.html')).href;
  await page.goto(url);
  await page.evaluate(() => sessionStorage.setItem('lang', 'ko'));
  await leave(page, 'document.querySelector("a").click()');
  assert.deepStrictEqual(await seen(), ['lang=ko', 0, '']);
  // 런타임보다 먼저 옛 값으로 바꿈
  await page.addInitScript(() => { if (location.protocol === 'file:') { sessionStorage.clear(); sessionStorage.setItem('lang', 'ko'); sessionStorage.setItem('gone', '1'); } });
  await page.evaluate(() => { sessionStorage.setItem('token', 'T'); window.last = 'L'; });
  await leave(page, 'location.href = "index.html"');
  assert.deepStrictEqual(await seen(), ['lang=ko,last=L,token=T', 0, '']);
  await page.evaluate(() => { delete window.last; sessionStorage.setItem('token', 'U'); window.name = 'app'; });
  await leave(page, 'document.querySelector("a").click()');
  assert.deepStrictEqual(await seen(), ['lang=ko,last=L,token=U', 0, 'app']);
  const other = await context.newPage();
  await other.goto(url);
  assert.deepStrictEqual(await other.evaluate(() => window.seen), ['', 0, '']);
  await page.reload();
  await seen();
  assert.deepStrictEqual(await page.evaluate(() => { localStorage.setItem('app', '1'); return Object.keys(localStorage); }), ['app']);
  // 앞서 떠난 문서의 이름이 늦게 닿음
  await page.addInitScript(() => {
    if (location.protocol !== 'file:') return;
    if (!history.state) window.name = '__mp:session' + JSON.stringify({ at: performance.timeOrigin - 1000, name: 'old', items: { bad: '1' } });
    localStorage.setItem('app', '1');
  });
  await page.reload();
  assert.deepStrictEqual(await seen(), ['gone=1,lang=ko', 1, 'old']);
  await context.close();
});

test('저장소가 다 왔으면 앱이 사본을 남긴 뒤(unload)에 적은 값도 그대로', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': NAMED('첫 화면', '<script>window.seen = [sessionStorage.lang, sessionStorage.late, localStorage.late];</script>') }, table());
  const page = await newPage();
  await page.goto(pathToFileURL(s.at('o.html')).href);
  await page.evaluate(() => sessionStorage.setItem('lang', 'ko'));
  // 저장소가 표시와 함께 온 문서. 사본에는 뒤에 적은 값이 없음. 바쁜 브라우저는 이 값을 안 줄 때가 있어 시험이 넣음
  await page.addInitScript(() => {
    if (location.protocol !== 'file:') return;
    sessionStorage.setItem('lang', 'ko');
    sessionStorage.setItem('__mp:session', JSON.stringify({ at: Date.now() }));
    for (const store of [sessionStorage, localStorage]) store.setItem('late', '1');
  });
  await page.reload();
  assert.deepStrictEqual(await page.waitForFunction(() => window.seen).then((h) => h.jsonValue()), ['ko', '1', '1']);
  await page.evaluate(() => localStorage.clear());
  await page.close();
});

test('새로 고친 file:// 의 문서에 저장소가 통째로 안 오면 런타임이 앱보다 먼저 한 번만 다시 읽어 되찾음', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': NAMED('첫 화면', '<script>localStorage.runs = Number(localStorage.runs || 0) + 1; window.seen = [sessionStorage.getItem("token"), localStorage.runs, window.name];</script>') }, table());
  const page = await newPage();
  const seen = () => page.waitForFunction(() => window.seen).then((h) => h.jsonValue());
  await page.goto(pathToFileURL(s.at('o.html')).href);
  assert.deepStrictEqual(await seen(), [null, '1', '']);
  // 다시 읽은 문서에는 저장소가 옴
  await page.addInitScript(() => {
    if (location.protocol !== 'file:' || (history.state && history.state['__mp:session'])) return;
    window.name = '';
    const none = { length: 0, getItem: () => null, setItem() {}, removeItem() {} };
    for (const k of ['sessionStorage', 'localStorage']) Object.defineProperty(window, k, { configurable: true, value: none });
  });
  await page.evaluate(() => sessionStorage.setItem('token', 'T'));
  await page.reload();
  assert.deepStrictEqual(await seen(), ['T', '2', '']);
  await page.close();
});

test('다시 읽기는 window.name 도 저장소도 끝내 안 오는 브라우저에서 다섯 번에 멎고, 앱의 history.state 는 그대로', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': NAMED('첫 화면', '<a href="b.html">다음</a>'), 'b.html': NAMED('둘째', '<script>window.seen = history.state;</script>') }, table(), ['--pages', 'b.html']);
  const page = await newPage();
  let docs = 0;
  await page.exposeFunction('counted', () => { docs++; });
  await page.goto(pathToFileURL(s.at('o.html')).href);
  await page.addInitScript(() => {
    if (location.protocol !== 'file:') return;
    window.counted();
    window.name = '';
    const none = { length: 0, getItem: () => null, setItem() {}, removeItem() {} };
    for (const k of ['sessionStorage', 'localStorage']) Object.defineProperty(window, k, { configurable: true, value: none });
  });
  // 옮긴 문서와 새로 고친 문서마다 여섯 번(처음과 다시 읽기 다섯 번)만 열림
  await page.evaluate(() => { setTimeout(() => document.querySelector('a').click(), 0); });
  await page.waitForTimeout(1500);
  assert.deepStrictEqual([docs, await page.evaluate(() => [document.title, window.seen])], [6, ['둘째', null]]);
  await page.evaluate(() => { history.replaceState({ step: 3 }, ''); setTimeout(() => location.reload(), 0); });
  await page.waitForTimeout(1500);
  assert.deepStrictEqual([docs, await page.evaluate(() => [document.title, window.seen, history.state])], [12, ['둘째', { step: 3 }, { step: 3 }]]);
  await page.close();
  // 다시 읽는 도중에 떠났다가 뒤로 온 문서: 남은 표시의 옛 사본은 쓰지 않음
  const back = await newPage();
  await back.goto(pathToFileURL(s.at('o.html')).href + '?__mp=b.html');
  await back.evaluate(() => {
    const old = Date.now() - 9000;
    history.replaceState({ app: { step: 4 }, '__mp:session': { since: old, at: old, items: { token: '옛 값' } } }, '');
  });
  await back.goto(pathToFileURL(s.at('o.html')).href);
  await back.addInitScript(() => { if (location.protocol === 'file:') { sessionStorage.clear(); localStorage.clear(); window.name = ''; } });
  await back.goBack();
  assert.deepStrictEqual(await back.evaluate(() => [document.title, window.seen, sessionStorage.getItem('token')]), ['둘째', { step: 4 }, null]);
  await back.close();
});

test('window.name 도 저장소도 다시 읽은 문서에까지 안 오다가 그다음에 오면, 그때까지 다시 읽어 되찾음', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': NAMED('첫 화면', '<a href="b.html">다음</a>'), 'b.html': NAMED('둘째', '<script>window.seen = [localStorage.getItem("team"), sessionStorage.getItem("token")];</script>') }, table(), ['--pages', 'b.html']);
  const page = await newPage();
  let docs = 0;
  await page.exposeFunction('counted', () => { docs++; });
  await page.goto(pathToFileURL(s.at('o.html')).href);
  await page.addInitScript(() => {
    const state = history.state && history.state['__mp:session'];
    if (location.protocol !== 'file:') return;
    window.counted();
    window.name = '';
    // 세 번 다시 읽은 뒤에 앞 문서의 저장소가 옴
    if (state && state.tries >= 3) return;
    const none = { length: 0, getItem: () => null, setItem() {}, removeItem() {} };
    for (const k of ['sessionStorage', 'localStorage']) Object.defineProperty(window, k, { configurable: true, value: none });
  });
  await page.evaluate(() => { localStorage.setItem('team', 'A'); sessionStorage.setItem('token', 'T'); setTimeout(() => document.querySelector('a').click(), 0); });
  await page.waitForFunction(() => window.seen);
  assert.deepStrictEqual([docs, await page.evaluate(() => window.seen)], [4, ['A', 'T']]);
  await page.evaluate(() => localStorage.clear());
  await page.close();
});

// 새 문서의 앱이 본 localStorage 와 sessionStorage. 런타임이 다시 읽는 중인 문서에는 seen 이 없음
const SEEN = '<script>window.seen = [Object.entries(localStorage).sort().join(" "), sessionStorage.getItem("token")];</script>';
const seenOf = (p, title) => p.waitForFunction((want) => window.seen && document.title === want && window.seen, title).then((h) => h.jsonValue());

test('런타임은 브라우저의 문서 전환 처리를 기다린 뒤 sessionStorage 만 열고 localStorage 는 앱이 처음 열 때까지 열지 않음. 적고 바로 옮긴 값이 새로 연 탭에도 보이고 다시 읽지 않음', async (t) => {
  if (!needBrowser(t)) return;
  const app = '<script>if (window.order) order.push("앱");</script>' + SEEN;
  const s = setup(t, { 'index.html': NAMED('첫 화면', '<a href="b.html">다음</a>' + app), 'b.html': NAMED('둘째', app) }, table(), ['--pages', 'b.html']);
  const url = pathToFileURL(s.at('o.html')).href;
  const probe = await newPage();
  // 저장소를 여는 일(storage 처리기를 붙이는 것도)과 브라우저의 답을 기다리는 호출의 차례
  await probe.addInitScript(() => {
    const order = window.order = [];
    for (const k of ['localStorage', 'sessionStorage']) {
      const { get } = Object.getOwnPropertyDescriptor(window, k);
      Object.defineProperty(window, k, { configurable: true, get() { order.push(k); return get.call(window); } });
    }
    const [add, make] = [window.addEventListener, URL.createObjectURL];
    window.addEventListener = function (type) { if (type === 'storage') order.push(type); return add.apply(this, arguments); };
    URL.createObjectURL = function () { order.push('답을 기다림'); return make.apply(this, arguments); };
  });
  await probe.goto(url);
  const order = await probe.evaluate(() => window.order);
  const before = order.slice(0, order.indexOf('앱'));
  assert.deepStrictEqual([before[0], ['sessionStorage', 'localStorage', 'storage'].map((k) => before.includes(k)), order.includes('localStorage')], ['답을 기다림', [true, false, false], true], order.join());
  // 떠날 때도 localStorage 를 열지 않음
  assert.deepStrictEqual(await probe.evaluate(() => {
    window.order.length = 0;
    for (const e of [new Event('beforeunload'), new PageTransitionEvent('pagehide'), new Event('visibilitychange'), new Event('unload'), new PageTransitionEvent('pageshow')]) dispatchEvent(e);
    return ['sessionStorage', 'localStorage', 'storage'].map((k) => window.order.includes(k));
  }), [true, false, false]);
  const browser = probe.context().browser();
  await probe.close();
  // 브라우저의 처리를 기다리지 않고 먼저 열면 Chromium 156 은 거의 늘 잃음
  for (let i = 0; i < 8; i++) {
    const context = await browser.newContext();
    const page = await context.newPage();
    let docs = 0;
    page.on('framenavigated', () => { docs++; });
    await page.goto(url);
    await seenOf(page, '첫 화면');
    await leave(page, 'localStorage.setItem("team", "A"); sessionStorage.setItem("token", "T"); location.href = "b.html"');
    assert.deepStrictEqual([await seenOf(page, '둘째'), docs], [['team,A', 'T'], 2], String(i));
    const other = await context.newPage();
    await other.goto(url);
    assert.deepStrictEqual(await seenOf(other, '첫 화면'), ['team,A', null], String(i));
    await context.close();
  }
});

test('옮기는 사이에 다른 탭이 적고 지운 localStorage 는 다른 탭의 것 그대로. 떠난 문서가 열려 있는 동안 두 탭이 이미 바꾼 키도 같음', async (t) => {
  if (!needBrowser(t)) return;
  const app = '<script>window.seen = ["theirs", "mine", "cut"].map((k) => localStorage.getItem(k)); window.heard = []; addEventListener("storage", (e) => window.heard.push(e.key));</script>';
  const s = setup(t, { 'index.html': NAMED('첫 화면', '<a href="b.html">다음</a>' + app), 'b.html': NAMED('둘째', app) }, table(), ['--pages', 'b.html']);
  const url = pathToFileURL(s.at('o.html')).href;
  const probe = await newPage();
  const context = await probe.context().browser().newContext();
  await probe.close();
  const [page, other] = [await context.newPage(), await context.newPage()];
  for (const p of [page, other]) await p.goto(url);
  await page.evaluate(() => { localStorage.setItem('mine', 'A'); localStorage.setItem('cut', 'A'); });
  // 옮기고 새로 고치는 동안 다른 탭에 보인 키와 이벤트는 앱의 것뿐
  await leave(page, 'document.querySelector("a").click()');
  await page.reload();
  await page.evaluate(() => localStorage.setItem('end', '1'));
  await other.waitForFunction(() => window.heard.includes('end'));
  assert.deepStrictEqual(await other.evaluate(() => [window.heard, Object.keys(localStorage).sort()]), [['mine', 'cut', 'end'], ['cut', 'end', 'mine']]);
  // 떠날 문서가 열려 있는 동안 다른 탭이 theirs 를 적음. page 는 theirs 에 손대지 않음
  await other.evaluate(() => localStorage.setItem('theirs', 'v1'));
  await page.waitForFunction(() => localStorage.getItem('theirs') === 'v1');
  // 떠난 뒤에, 런타임보다 먼저: 다른 탭이 더 새 값을 적고 지움. 앞서 남긴 표시가 있으면 시작하던 다른 탭이 걷은 것으로 함
  await page.addInitScript(() => {
    if (location.protocol !== 'file:') return;
    localStorage.removeItem('__mp:session');
    localStorage.setItem('theirs', 'v2');
    localStorage.setItem('mine', 'B');
    localStorage.removeItem('cut');
  });
  await page.evaluate(() => localStorage.setItem('mine', 'A2'));
  await leave(page, 'location.href = "index.html"');
  assert.deepStrictEqual(await seenOf(page, '첫 화면'), ['v2', 'B', null]);
  await context.close();
});

test('파일이 커서 앱이 늦게 시작해도 앱의 첫 줄은 다른 탭이 방금 적은 localStorage 값을 봄. 새로 연 탭도, 옮긴 문서도', async (t) => {
  if (!needBrowser(t)) return;
  const app = '<script>window.seen = [Date.now() - Number(localStorage.getItem("clock"))];</script>';
  const s = setup(t, { 'index.html': NAMED('첫 화면', '<a href="b.html">다음</a>' + app), 'b.html': NAMED('둘째', app), 'c.html': NAMED('적는 탭') }, table(), ['--pages', 'b.html,c.html']);
  const url = pathToFileURL(s.at('o.html')).href;
  const probe = await newPage();
  const context = await probe.context().browser().newContext();
  await probe.close();
  const writer = await context.newPage();
  await writer.goto(url + '?__mp=c.html');
  await writer.evaluate(() => { setInterval(() => localStorage.setItem('clock', Date.now()), 5); });
  await writer.waitForFunction(() => localStorage.getItem('clock'));
  // 큰 파일을 풀고 쓰는 시간 대신, 런타임이 화면을 쓰기 바로 앞에서 1초를 보냄
  await context.addInitScript(() => {
    const write = document.write;
    document.write = function () { for (const end = Date.now() + 1000; Date.now() < end;); return write.apply(document, arguments); };
  });
  // 얼마나 옛 값인지(ms). 바쁜 PC 에서는 적는 탭이 쉴 수 있어 다섯 번까지 봄
  const late = { '새로 연 탭': [], '옮긴 문서': [] };
  for (let i = 0; i < 5 && Object.values(late).some((all) => !all.some((ms) => ms < 500)); i++) {
    const page = await context.newPage();
    await page.goto(url);
    late['새로 연 탭'].push(...await seenOf(page, '첫 화면'));
    await leave(page, 'document.querySelector("a").click()');
    late['옮긴 문서'].push(...await seenOf(page, '둘째'));
    await page.close();
  }
  for (const [name, all] of Object.entries(late)) assert.ok(all.some((ms) => ms < 500), name + ' ' + all.join());
  await context.close();
});

test('연달아 옮겨 두 문서 앞의 표시가 함께 온 옛 sessionStorage 를 다 온 것으로 보지 않음', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': NAMED('첫 화면', '<a href="b.html">다음</a>'), 'b.html': NAMED('둘째', SEEN) }, table(), ['--pages', 'b.html']);
  const page = await newPage();
  await page.goto(pathToFileURL(s.at('o.html')).href);
  // 두 문서 앞이 떠난 때는 이 문서를 열기 10ms 앞. sessionStorage 가 그때의 값으로 옴
  await page.addInitScript(() => {
    if (location.protocol !== 'file:' || (history.state && history.state['__mp:session'])) return;
    sessionStorage.clear();
    sessionStorage.setItem('__mp:session', JSON.stringify({ at: performance.timeOrigin - 10 }));
  });
  await page.evaluate(() => { localStorage.setItem('team', 'A'); sessionStorage.setItem('token', 'T'); });
  await leave(page, 'document.querySelector("a").click()');
  assert.deepStrictEqual(await seenOf(page, '둘째'), ['team,A', 'T']);
  await page.close();
});

test('sessionStorage 가 가득 차 표시를 못 남겼거나 끝내 비어 오면 한 번만 다시 읽고 window.name 의 사본으로 되돌림. 앱이 beforeunload 에서 적은 값까지', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': NAMED('첫 화면', '<a href="b.html">다음</a>' + SEEN), 'b.html': NAMED('둘째', SEEN) }, table(), ['--pages', 'b.html']);
  const page = await newPage();
  await page.goto(pathToFileURL(s.at('o.html')).href);
  let docs = 0;
  await page.exposeFunction('counted', () => { docs++; });
  await page.addInitScript(() => { if (location.protocol === 'file:') window.counted(); });
  await page.evaluate(() => {
    localStorage.setItem('team', 'A');
    sessionStorage.setItem('token', 'T');
    Storage.prototype.setItem = () => { throw new DOMException('가득 참', 'QuotaExceededError'); };
  });
  await leave(page, 'location.reload()');
  assert.deepStrictEqual([await seenOf(page, '첫 화면'), docs], [['team,A', 'T'], 2]);
  // 문서마다 비어 옴. 되돌린 문서에서 다시 떠나도 같음
  await page.addInitScript(() => { if (location.protocol === 'file:') sessionStorage.clear(); });
  await page.evaluate(() => { addEventListener('beforeunload', () => sessionStorage.setItem('token', 'U')); });
  for (const [title, script] of [['둘째', 'document.querySelector("a").click()'], ['둘째', 'delete window.seen; location.reload()']]) {
    docs = 0;
    await leave(page, script);
    assert.deepStrictEqual([await seenOf(page, title), docs], [['team,A', 'U'], 2], script);
  }
  await page.close();
});

test('되돌린 문서가 앱의 첫 줄에서 바로 옮기거나 다시 읽은 문서여도, 되돌린 sessionStorage 의 키가 그다음 문서까지 감', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': NAMED('첫 화면', '<a href="b.html">다음</a>'), 'b.html': NAMED('둘째', '<script>location.replace("c.html");</script>'),
    'c.html': NAMED('셋째', '<script>window.seen = [localStorage.getItem("team"), ["token", "gone", "temp"].map((k) => sessionStorage.getItem(k)).join()];</script>') }, table(), ['--pages', 'b.html,c.html']);
  for (const lost of [false, true]) {
    const page = await newPage();
    await page.goto(pathToFileURL(s.at('o.html')).href);
    // 문서마다 sessionStorage 가 옛 값으로 옴. lost 면 처음 연 문서에는 저장소가 통째로 안 와 런타임이 다시 읽음
    await page.addInitScript((none) => {
      if (location.protocol !== 'file:') return;
      sessionStorage.clear();
      Object.assign(sessionStorage, { gone: '1', temp: '1' });
      if (!none || (history.state && history.state['__mp:session'])) return;
      const empty = { length: 0, getItem: () => null, setItem() {}, removeItem() {} };
      for (const k of ['sessionStorage', 'localStorage']) Object.defineProperty(window, k, { configurable: true, value: empty });
    }, lost);
    await page.evaluate(() => {
      sessionStorage.setItem('gone', '1');
      sessionStorage.clear();
      localStorage.setItem('team', 'A');
      sessionStorage.setItem('token', 'T');
      setTimeout(() => document.querySelector('a').click(), 0);
    });
    assert.deepStrictEqual(await seenOf(page, '셋째'), ['A', 'T,,'], String(lost));
    await page.close();
  }
});

test('떠나며 저장소를 비우거나 지우는 앱(unload, visibilitychange, pagehide, beforeunload)의 다음 문서는 원본처럼 그 값이 없음. unload 가 없는 브라우저도 같음', async (t) => {
  if (!needBrowser(t)) return;
  const app = '<script>window.seen = [localStorage.getItem("token"), sessionStorage.getItem("token")];</script>';
  const s = setup(t, { 'index.html': NAMED('첫 화면', '<a href="b.html">다음</a>' + app), 'b.html': NAMED('둘째', '<a href="index.html">처음</a>' + app) }, table(), ['--pages', 'b.html']);
  const page = await newPage();
  await page.goto(pathToFileURL(s.at('o.html')).href);
  const out = [], want = [];
  let title = '첫 화면', n = 0;
  const each = async (event, areas, act, move) => {
    const value = 'T' + (++n), name = [event, areas, act, move].join(' ');
    await page.evaluate(([ev, on, how, v]) => {
      delete window.seen;
      localStorage.setItem('token', v);
      sessionStorage.setItem('token', v);
      const wipe = () => on.forEach((area) => window[area + 'Storage'][how]('token'));
      (ev === 'visibilitychange' ? document : window).addEventListener(ev, wipe);
    }, [event, areas, act, value]);
    await page.evaluate((link) => { setTimeout(() => { if (link) document.querySelector('a').click(); else location.reload(); }, 0); }, move === '링크');
    if (move === '링크') title = title === '둘째' ? '첫 화면' : '둘째';
    out.push([name, await seenOf(page, title)]);
    want.push([name, ['local', 'session'].map((area) => (areas.includes(area) ? null : value))]);
  };
  const all = async (events) => {
    for (const event of events) for (const areas of [['local'], ['session'], ['local', 'session']]) for (const act of ['clear', 'removeItem']) for (const move of ['링크', '새로 고침']) await each(event, areas, act, move);
  };
  await all(['unload', 'visibilitychange', 'pagehide', 'beforeunload']);
  await page.addInitScript(() => addEventListener('unload', (e) => e.stopImmediatePropagation(), true));
  await page.reload();
  await all(['visibilitychange', 'pagehide']);
  assert.deepStrictEqual(out, want);
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.close();
});

test('뒤로 가기 캐시에서 되살아난 문서: 떠날 때의 처리기가 쌓이지 않고 남긴 표시도 걷힘', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': NAMED('첫 화면', '<a href="b.html">다음</a>'), 'b.html': NAMED('둘째', SEEN) }, table(), ['--pages', 'b.html']);
  const page = await newPage();
  // 런타임보다 먼저, 창에 붙어 있는 처리기를 셈
  await page.addInitScript(() => {
    const held = window.held = { unload: new Set(), visibilitychange: new Set() };
    for (const [name, how] of [['addEventListener', 'add'], ['removeEventListener', 'delete']]) {
      const orig = EventTarget.prototype[name];
      EventTarget.prototype[name] = function (type, fn) { if (this === window && held[type]) held[type][how](fn); return orig.apply(this, arguments); };
    }
  });
  await page.goto(pathToFileURL(s.at('o.html')).href);
  // file: 에는 뒤로 가기 캐시를 쓰지 않으므로 그 이벤트를 만들어 줌
  assert.deepStrictEqual(await page.evaluate(() => {
    const count = () => [window.held.unload.size, window.held.visibilitychange.size, sessionStorage.length];
    const seen = [count()];
    for (let i = 0; i < 3; i++) {
      dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
      seen.push(count());
      dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      seen.push(count());
    }
    return seen;
  }), [[0, 0, 0], [1, 1, 1], [0, 0, 0], [1, 1, 1], [0, 0, 0], [1, 1, 1], [0, 0, 0]]);
  await page.close();
});

test('바깥 사이트에 갔다가 뒤로 온 문서는 다시 읽지 않음. navigation.activation 이 없는 브라우저는 기록 목록으로 가림', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': NAMED('첫 화면', '<a href="b.html">다음</a>'), 'b.html': NAMED('둘째', SEEN) }, table(), ['--pages', 'b.html']);
  for (const [old, times] of [[false, 1], [true, 6]]) {
    const page = await newPage();
    let docs = 0;
    await page.exposeFunction('counted', () => { docs++; });
    await page.addInitScript((hide) => {
      if (location.protocol !== 'file:') return;
      window.counted();
      if (hide) Object.defineProperty(navigation, 'activation', { value: undefined });
    }, old);
    await page.goto(pathToFileURL(s.at('o.html')).href);
    await page.evaluate(() => { sessionStorage.setItem('token', 'T'); });
    await leave(page, 'document.querySelector("a").click()');
    await seenOf(page, '둘째');
    await page.waitForTimeout(100); // 떠난 때가 돌아온 문서를 연 때보다 15ms 넘게 앞서게 함
    await page.goto('data:text/html,<title>out</title>');
    await page.waitForTimeout(100);
    docs = 0;
    await page.goBack({ waitUntil: 'commit' });
    assert.strictEqual((await seenOf(page, '둘째'))[1], 'T');
    assert.strictEqual(docs, times, String(old));
    await page.close();
  }
});

test('떠나기를 그만둔 문서와 되살아난 문서에서 앱은 자기 window.name 을 봄. Chromium 이 아니면 저장소와 이름에 손대지 않음', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': NAMED('첫 화면', '<a href="b.html">다음</a><button>누름</button>'), 'b.html': NAMED('둘째') }, table(), ['--pages', 'b.html']);
  const url = pathToFileURL(s.at('o.html')).href;
  const page = await newPage();
  page.on('dialog', (d) => d.dismiss());
  await page.goto(url);
  await page.click('button'); // 사용자의 조작이 있어야 떠나기를 묻는 창이 뜸
  await page.evaluate(() => { window.name = 'app'; addEventListener('beforeunload', (e) => { e.preventDefault(); window.asked = true; }); });
  await page.evaluate(() => { setTimeout(() => document.querySelector('a').click(), 0); });
  await page.waitForFunction(() => window.asked);
  assert.match(await page.evaluate(() => window.name), /^__mp:session/);
  await page.waitForFunction(() => window.name === 'app', null, { timeout: 15000 });
  assert.strictEqual(await page.title(), '첫 화면');
  await page.close();
  // 뒤로 가기 캐시에서 되살아난 문서. file: 에는 쓰지 않으므로 그 이벤트를 만들어 줌
  const back = await newPage();
  await back.goto(url);
  assert.deepStrictEqual(await back.evaluate(() => {
    window.name = 'app';
    dispatchEvent(new Event('beforeunload'));
    dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    const left = [window.name.indexOf('__mp:session'), Object.keys(sessionStorage), Object.keys(localStorage)];
    dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    return [left, window.name, Object.keys(sessionStorage), Object.keys(localStorage)];
  }), [[0, ['__mp:session'], []], 'app', [], []]);
  const other = await back.context().browser().newContext({ userAgent: 'Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15' });
  await back.close();
  const safari = await other.newPage();
  await safari.goto(url);
  assert.deepStrictEqual(await safari.evaluate(() => {
    window.name = 'app';
    dispatchEvent(new Event('beforeunload'));
    dispatchEvent(new PageTransitionEvent('pagehide'));
    return [window.name, Object.keys(sessionStorage), Object.keys(localStorage)];
  }), ['app', [], []]);
  await other.close();
});

test('주소가 자기 상태와 다르면 맞추는 앱(replaceState, location.replace, location.href)이 원본처럼 멎음', async (t) => {
  if (!needBrowser(t)) return;
  const app = (fix) => '<script>var n = 0;\nfunction sync() { if (location.search === "?tab=1") return; n++; ' + fix + ' }\n' +
    'sessionStorage.loads = Number(sessionStorage.loads || 0) + 1; sync();</script>';
  const s = setup(t, { 'index.html': NAMED('첫 화면'), 'a.html': NAMED('목록', app('history.replaceState(null, "", "?tab=1"); setTimeout(sync, 0);')),
    'b.html': NAMED('목록', app('location.replace("?tab=1");')), 'c.html': NAMED('목록', app('location.href = "?tab=1";')) }, table(), ['--pages', 'a.html,b.html,c.html']);
  const page = await newPage();
  const seen = () => page.evaluate(() => [document.title, location.search, n, Number(sessionStorage.loads)]);
  for (const name of ['a.html', 'b.html', 'c.html']) {
    await page.goto(pathToFileURL(s.at('o.html')).href);
    await page.evaluate(() => sessionStorage.clear());
    await page.goto(pathToFileURL(s.at('o.html')).href + '?__mp=' + name, { waitUntil: 'commit' });
    await page.waitForTimeout(1000);
    const first = await seen();
    await page.waitForTimeout(300);
    assert.deepStrictEqual(await seen(), first, name);
    assert.deepStrictEqual(first.slice(0, 2), ['목록', '?tab=1'], name);
    assert.ok(first[2] <= 2 && first[3] <= 3, name + ' ' + first);
    await page.reload();
    assert.deepStrictEqual((await seen()).slice(0, 2), ['목록', '?tab=1'], name + ' 새로고침');
  }
  await page.close();
});

test('쪽 이동 시험: 페이지가 스스로 query 를 바꿔도 11종이 모두 통과하고, 그 페이지의 오류는 그 페이지의 원본과 견줌', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': page('a.js', LINK), 'b.html': page('b.js'), 'a.js': '',
    'b.js': 'if (location.search !== "?v=1") history.replaceState(null, "", "?v=1");\nconsole.error("원래 있던 오류");' }, table(), ['--pages', 'b.html']);
  const r = await check(s, s.compare);
  assertRun(r, 0, []);
  assert.deepStrictEqual([Object.keys(r.br.nav).length, Array.from(new Set(Object.values(r.br.nav)))], [11, ['ok']]);
  assert.deepStrictEqual(pagesOf(r.br.lists.navUnexplained), ['b.html']);
});

// ---------- 페이지 링크 뒤에 붙인 글 ----------

// [처음 주소, 이어 붙이는 글...]. 둘째부터는 하나씩 차례로 붙임
const APPENDED = [['detail.html', '?id=5'], ['detail.html?id=', '5'], ['detail.html?a=1', '&x=1'], ['detail.html', '#a'], ['detail.html?a=1', '#a'],
  ['detail.html', '?id=5#a'], ['detail.html?id=', '5', '&x=1', '#a'], ['detail.html?', 'id=5'], ['detail.html?a=1&', 'x=2'], ['detail.html?a=1', '?id=5'],
  ['index.html', '?id=5'], ['list.html?page=', '2'], ['?page=', '2'], ["sub/보기 'a.html?id=", '가 나&b=1'], ["sub/보기 'a.html", '?id=5%'],
  ['detail.html?id=1#', 'tab2'], ['detail.html#', 'tab2'], ['detail.html', '?id=5#', 'tab2'], ['index.html#', 'tab2'], ["sub/보기 'a.html?id=1#", '탭']];
const linkOf = (href) => '<a href="' + href + '">글</a>';
const RAW_LINKS = APPENDED.map(([href]) => linkOf(href)).join('');
// 다섯 가지로 만든 링크마다 두 가지로 글을 붙인 뒤의 주소. 넣기 전에 붙이는 것도 봄
async function appendLinks(cases) {
  const box = document.getElementById('box');
  const put = (el) => box.appendChild(el);
  const html = (href) => '<a href="' + href + '">글</a>';
  const make = {
    처음: (href, i, w) => document.querySelectorAll('.raw' + w + ' a')[i],
    innerHTML: (href) => { const li = put(document.createElement('li')); li.innerHTML = html(href); return li.firstChild; },
    insertAdjacentHTML: (href) => { box.insertAdjacentHTML('beforeend', html(href)); return box.lastChild; },
    importNode: (href, i) => document.importNode(document.querySelector('template').content.children[i], true),
    cloneNode: (href, i) => document.querySelectorAll('.raw2 a')[i].cloneNode(true),
  };
  const ways = [(a, t) => { a.href += t; }, (a, t) => a.setAttribute('href', a.getAttribute('href') + t)];
  const links = [];
  for (const [name, fn] of Object.entries(make)) {
    ways.forEach((way, w) => cases.forEach(([href, ...texts], i) => {
      const a = fn(href, i, w);
      texts.forEach((t) => way(a, t));
      if (!a.isConnected) put(a);
      links.push([name + ' ' + w + ' ' + [href, ...texts].join(' + '), a]);
    }));
  }
  await new Promise((r) => setTimeout(r, 50));
  return links.map(([name, a]) => [name, a.href]);
}

test('페이지 링크를 만든 뒤 주소에 글을 이어 붙여도 원본과 같은 페이지가 같은 query 와 조각으로 열림. 진입 페이지에서도, 다른 페이지에서도', async (t) => {
  if (!needBrowser(t)) return;
  const body = ['raw0', 'raw1', 'raw2'].map((c) => '<div class="' + c + '">' + RAW_LINKS + '</div>').join('') + '<template>' + RAW_LINKS + '</template><div id="box"></div>';
  const s = setup(t, { 'index.html': NAMED('첫 화면', body), 'list.html': NAMED('목록', body), 'detail.html': NAMED('상세'), "sub/보기 'a.html": NAMED('보기') },
    table(), ['--pages', "list.html,detail.html,sub/보기 'a.html"]);
  const p = await newPage();
  const single = pathToFileURL(s.at('o.html')).href;
  const opened = {};
  const placeOf = async (url) => {
    if (!opened[url]) { await p.goto('about:blank'); await p.goto(url); opened[url] = await p.evaluate(place); }
    return opened[url];
  };
  for (const name of ['index.html', 'list.html']) {
    const seen = [];
    for (const url of [pathToFileURL(path.join(s.site, name)).href, single + (name === 'index.html' ? '' : '?__mp=' + name)]) {
      await p.goto(url);
      const out = [];
      for (const [what, href] of await p.evaluate(appendLinks, APPENDED)) out.push([what, await placeOf(href)]);
      seen.push(out);
    }
    assert.strictEqual(seen[0].length, 10 * APPENDED.length);
    assert.deepStrictEqual(seen[0].slice(0, 3).map((x) => x[1]), [['상세', 'id=5', ''], ['상세', 'id=5', ''], ['상세', 'a=1&x=1', '']]);
    assert.deepStrictEqual(seen[1], seen[0], name);
  }
  await p.close();
});

test('링크의 주소에 글을 붙여 location, window.open, iframe 으로 열어도 원본과 같은 페이지. 지금 보는 주소를 다시 열어도, 지금 query 를 이어 붙여도 같음', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': NAMED('첫 화면'), 'detail.html': NAMED('상세', linkOf('detail.html')) }, table(), ['--pages', 'detail.html']);
  const a = 'document.querySelector("a")';
  const steps = [['location.href = ' + a + '.href + "?id=5"', 'id=5'], ['location.href = ' + a + '.getAttribute("href") + "?id=5"', 'id=5'],
    ['location.replace(' + a + '.href + "?id=5")', 'id=5'], [a + '.href += location.search; ' + a + '.click()', 'id=5']];
  for (const url of [pathToFileURL(path.join(s.site, 'detail.html')).href + '?id=5', pathToFileURL(s.at('o.html')).href + '?id=5&__mp=detail.html']) {
    const p = await newPage();
    for (const [code, query] of steps) {
      await p.goto(url);
      await leave(p, code);
      await p.waitForLoadState('load');
      assert.deepStrictEqual(await p.evaluate(place), ['상세', query, ''], url + ' ' + code);
    }
    const [pop] = await Promise.all([p.waitForEvent('popup'), p.evaluate('void window.open(' + a + '.href + "?id=6")')]);
    await pop.waitForFunction(() => location.search && document.title && document.readyState === 'complete');
    assert.deepStrictEqual(await pop.evaluate(place), ['상세', 'id=6', '']);
    await pop.close();
    await p.evaluate('var f = document.createElement("iframe"); f.src = ' + a + '.href + "?id=7"; document.body.append(f)');
    const inner = await (await p.waitForSelector('iframe')).contentFrame();
    await inner.waitForFunction(() => location.search && document.title && document.readyState === 'complete');
    assert.deepStrictEqual(await inner.evaluate(place), ['상세', 'id=7', '']);
    await p.close();
  }
});

// 조회한 주문마다 링크를 넣고 번호를 붙임. 상세는 주소의 맨 앞에서 번호를 읽음
const ORDERS_APP = `function show(page) {
  var ul = document.querySelector("ul");
  fetch("/api/orders").then(function (r) { return r.json(); }).then(function (list) {
    list.slice(page * 2 - 2, page * 2).forEach(function (o) {
      var li = document.createElement("li");
      ul.appendChild(li);
      li.innerHTML = '<a class="row" href="shop/detail.html">' + o.name + '</a> <a class="edit" href="shop/detail.html?mode=edit&no=">고침</a>';
      li.querySelector(".row").href += "?no=" + o.id;
      li.querySelector(".edit").setAttribute("href", li.querySelector(".edit").getAttribute("href") + o.id);
    });
    [1, 2].forEach(function (n) { ul.insertAdjacentHTML("beforeend", '<a class="page" href="?page=">' + n + '쪽</a>'); ul.lastChild.href += n; });
  });
}
show(Number((/^\\?page=(\\d+)/.exec(location.search) || [0, 1])[1]));`;
const DETAIL_APP = `fetch("/api/orders").then(function (r) { return r.json(); }).then(function (list) {
  var no = (/^\\?no=(\\d+)/.exec(location.search) || /^\\?mode=edit&no=(\\d+)/.exec(location.search) || [])[1];
  document.querySelector("b").textContent = /mode=edit/.test(location.search) ? "고침 " + no : no + " " + list.find(function (o) { return o.id == no; }).name;
});`;

test('행마다 innerHTML 로 넣은 링크에 번호를 붙이는 여러 쪽 사이트: 누른 행의 상세, 쪽 번호, 뒤로 가기가 원본과 같음', async (t) => {
  if (!needBrowser(t)) return;
  const orders = JSON.stringify([{ id: 5, name: '연필' }, { id: 17, name: '공책' }, { id: 23, name: '지우개' }]);
  const nav = '<nav><a href="index.html">홈</a></nav>';
  const s = setup(t, { 'index.html': NAMED('주문 목록', nav + '<ul></ul><script>' + ORDERS_APP + '</script>'),
    'shop/detail.html': NAMED('주문 상세', nav.replace('index', '../index') + '<b></b><script>' + DETAIL_APP + '</script>').replace('a.css', '../a.css') },
  table(route('GET', '/api/orders', orders)), ['--pages', 'shop/detail.html']);
  const server = await startServer(s.site, table(route('GET', '/api/orders', orders)));
  const seen = [];
  try {
    for (const url of [server.url + 'index.html', pathToFileURL(s.at('o.html')).href]) {
      const p = await newPage();
      const text = () => p.evaluate(() => [document.title, (document.querySelector('b') || document.querySelector('ul')).textContent]);
      const go = async (selector, ready) => { await p.click(selector); await p.waitForFunction(ready); out.push(await text()); };
      const detail = () => document.title === '주문 상세' && document.querySelector('b').textContent;
      const out = [];
      await p.goto(url);
      await p.waitForSelector('.page');
      await go('li:nth-of-type(2) .row', detail);
      await p.goBack();
      await p.waitForSelector('.page');
      await go('li:nth-of-type(1) .edit', detail);
      await go('nav a', () => document.title === '주문 목록' && document.querySelector('.page'));
      await go('.page:last-child', () => /지우개/.test(document.body.textContent) && document.querySelector('.page'));
      await go('li .row', detail);
      seen.push(out);
      await p.close();
    }
  } finally { await server.close(); }
  assert.deepStrictEqual(seen[0].filter((x) => x[0] === '주문 상세').map((x) => x[1]), ['17 공책', '고침 5', '23 지우개']);
  assert.deepStrictEqual(seen[1], seen[0]);
});

// ---------- 이동 시험이 누르는 링크 ----------

// 링크를 누르거나 스크립트로 옮긴 뒤 열린 화면: 제목, query(__mp 는 뺌), 조각, 앱이 적은 글. baseURI 의 index.html 은 표기만 다르므로 뺌
const FOLDER_APP = `addEventListener("hashchange", function () { note.textContent += " 조각" + location.hash; });
var b = document.querySelector("base");
note.textContent = (b ? b.getAttribute("href") : "없음") + " " + document.baseURI.replace(/^.*(?:\\.mock-vroot|:\\d+)/, "").replace("index.html", "");
var made = document.createElement("a"); made.id = "made"; made.href = "sub/"; made.textContent = "만듦"; document.body.append(made);
fetch("d.json").then(function (r) { return r.ok ? r.text() : "없음"; }, function () { return "없음"; }).then(function (s) { note.textContent += " " + s; note.className = "ok"; });`;
const folderPage = (title, base, body) => '<!DOCTYPE html><html><head><meta charset="utf-8">' + base + '<title>' + title + '</title><link rel="stylesheet" href="/a.css"></head><body><h1>' +
  title + '</h1>' + body + '<p id="note"></p><script>' + FOLDER_APP + '</script></body></html>';
const FOLDER_SITE = {
  'index.html': folderPage('첫', '<base href="./">', '<a id="p" href=sub/p.html?q=1=2#z>p</a><a id="h" href="#/list">h</a>'),
  'sub/index.html': folderPage('하위', '', '<a id="up" href="../">u</a><a id="root" href="/">r</a><a id="here" href=./>d</a>'),
  'sub/p.html': folderPage('상세', '<base href="../" target="_self">', '<a id="home" href="./">i</a><a id="dir" href="sub/">s</a><form action="sub/" target="_blank"><input name="q" value="1"></form>'),
  'sub/q.html': folderPage('목록', '', ''),
  'd.json': '7',
  'sub/d.json': '8'
};
const FOLDER_STEPS = [['#h'], ['#p'], ['#p', '#home'], ['#p', '#dir'], ['#p', '#made', '#up'], ['#made', '#root'], ['#made', '#here'], ['#p', '/'], ['#p', 'sub/'], ['#made', '../sub/?t=1'],
  ['#p', './'], ['#p', '#dir', '#here', './?t=1'], ['+made q.html', './'], ['+made q.html', '.'], ['+made q.html', './?tab=1'], ['+made q.html', '../'],
  ['+made p.html?id=5'], ['+made ../sub/p.html?id=5#q'], ['#made', '+here p.html'], ['#made', '+up sub/p.html?a=1&b=2'], ['#made', '+up ?id=5']];
// 누른 뒤의 화면이 나올 때까지 기다림. 쪽을 옮기면 새 문서의 글, 조각만 바뀌면(#h) hashchange 처리가 붙인 글. 앞 화면의 글을 읽지 않게 표시해 둠
async function pressLink(page, selector) {
  await page.evaluate(() => document.getElementById('note').classList.add('old'));
  await page.click(selector);
  await page.waitForSelector(selector === '#h' ? '#note:has-text("조각")' : '#note.ok:not(.old)', { timeout: 5000 });
}
// 새 창으로 보내는 GET form 의 action 이 폴더 주소
async function folderForm(url) {
  const page = await newPage();
  await page.goto(url);
  await page.waitForSelector('#note.ok');
  await pressLink(page, '#p');
  const [opened] = await Promise.all([page.waitForEvent('popup'), page.evaluate(() => document.forms[0].submit())]);
  await opened.waitForSelector('#note.ok');
  const title = await opened.title();
  await page.close();
  return title;
}
async function folderScreen(url, steps) {
  const page = await newPage();
  await page.goto(url);
  for (const step of [''].concat(steps)) {
    if (step[0] === '#') await pressLink(page, step);
    else if (step[0] === '+') {
      // 링크에서 읽은 주소의 끝에 글을 붙여 옮김
      const [id, text] = step.slice(1).split(' ');
      await Promise.all([page.waitForNavigation(), page.evaluate(([i, x]) => { location.href = document.getElementById(i).href + x; }, [id, text])]);
    } else if (step) await Promise.all([page.waitForNavigation(), page.evaluate((u) => { location.href = u; }, step)]);
    await page.waitForSelector('#note.ok', { timeout: 5000 });
  }
  const out = await page.evaluate(() => [document.title, location.search.replace(/[?&]__mp=[^&]*/, '').replace(/^&/, '?'), location.hash, document.getElementById('note').textContent]);
  await page.close();
  return out;
}

test('폴더 주소 링크, base 요소, 따옴표 없는 속성: 누르거나 스크립트로 옮긴 화면, query, 조각, baseURI, fetch 가 원본과 같음', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, FOLDER_SITE, null, ['--pages-auto']);
  const orig = await startServer(s.site, table());
  t.after(() => orig.close());
  for (const steps of FOLDER_STEPS) {
    const want = await folderScreen(orig.url, steps);
    assert.deepStrictEqual(await folderScreen(pathToFileURL(s.at('o.html')).href, steps), want, steps.join(' '));
  }
  assert.deepStrictEqual([await folderForm(orig.url), await folderForm(pathToFileURL(s.at('o.html')).href)], ['하위', '하위']);
  assertRun(await check(s, s.compare), 0, []);
});

test('이동 시험은 다른 페이지로 가는 같은 창 링크를 누름: 앞에 진입 페이지, 새 창, 내려받기 링크가 있어도 종료 0', async (t) => {
  if (!needBrowser(t)) return;
  const nav = '<a href="index.html">홈</a><a href="index.html?tab=1#x">탭</a><a href="b.html" target="_blank">새 창</a><a href="b.html" target="other">다른 창</a>' +
    '<a href="b.html" download>받기</a><a href="c.html" target="_self">다음</a>';
  // c.html 은 링크를 눌러야만 닿음. 스크립트 이동은 페이지 표의 앞인 b.html 로 감
  const s = setup(t, { 'index.html': page('a.js', nav), 'b.html': page('a.js'), 'c.html': page('c.js'), 'a.js': '', 'c.js': 'console.error("눌러서 옴");' },
    table(), ['--pages', 'b.html,c.html']);
  const r = await check(s, ['--pages', 'index.html'], 'console\t눌러서 옴\t원본에도 있음\n');
  assertRun(r, 0, []);
  assert.deepStrictEqual([Array.from(new Set(Object.values(r.br.nav))), Array.from(new Set(Object.values(r.br.navMethod)))], [['ok'], ['link']]);
  assert.deepStrictEqual(pagesOf(r.br.lists.navConsoleErrors), ['c.html']);
});

test('다른 페이지로 가는 같은 창 링크가 없으면 스크립트로 이동하고 link 는 skip. 링크를 눌러도 가지 않는 사이트는 실패', async (t) => {
  if (!needBrowser(t)) return;
  const sites = { 링크마다: '<a href="index.html">홈</a><a href="?tab=1">탭</a><a href="b.html" target="_blank">새 창</a><a href="b.html" download="b.html">받기</a>',
    base: '<base target="_blank"><a href="b.html">새 창</a><a href="index.html" target="_self">홈</a>' };
  for (const [name, nav] of Object.entries(sites)) {
    const s = setup(t, { 'index.html': page('a.js', nav), 'b.html': page('a.js'), 'a.js': '' }, table(), ['--pages', 'b.html']);
    const r = await check(s, ['--pages', 'index.html']);
    assertRun(r, 0, []);
    assert.deepStrictEqual([r.br.navSkipped, r.br.navDetail.link, r.br.navMethod.reload], [['link'], 'no-page-link', 'script'], name);
  }
  const wrong = '<a href="index.html">홈</a><a href="b.html" onclick="location.href = \'index.html?x=1\'; return false">다음</a>';
  const s = setup(t, { 'index.html': page('a.js', wrong), 'b.html': page('a.js'), 'a.js': '' }, table(), ['--pages', 'b.html']);
  const broken = await check(s, ['--pages', 'index.html', '--timeout-ms', '3000']);
  assertRun(broken, 1, ['nav']);
  assert.match(broken.br.navDetail.link, /기대 페이지 b\.html, 실제 index\.html/);
});

test('내장 파일이 아닌 주소의 script 를 넣어도 페이지가 멈추지 않음(blob, 없는 파일, 바깥 주소)', async (t) => {
  if (!needBrowser(t)) return;
  const add = (src) => 'var s = document.createElement("script"); s.src = ' + src + '; document.body.appendChild(s);\n';
  const app = add('URL.createObjectURL(new Blob(["window.X = 1;"]))') + add('"none.js"') + add('"https://x.example.test/a.js"') +
    'document.body.insertAdjacentHTML("beforeend", "<script src=none2.js></" + "script>");';
  const s = setup(t, { 'index.html': page('app.js'), 'app.js': app });
  const p = await newPage();
  await p.goto(pathToFileURL(s.at('o.html')).href, { timeout: 5000 });
  assert.deepStrictEqual(await p.evaluate(() => [window.X, window.__mock.misses.map((m) => m.url.split('/').pop())]), [1, ['none.js', 'none2.js']]);
  await p.close();
});

const svg = (w) => '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="10"><rect width="5" height="5"/></svg>';
// 0.1초짜리 소리
function wav() {
  const b = Buffer.alloc(844, 128);
  b.write('RIFF', 0); b.writeUInt32LE(836, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(800, 40);
  return b;
}
const IMAGES = '<img id="rel" src="../img/btn_off.svg"><img id="root" src="/images/a.svg?v=1"><img id="set" srcset="../img/btn_off.svg 1x">' +
  '<a id="file" href="../files/안내.md" download>받기</a><img id="gone" src="none.svg"><div id="box"></div><script id="late" src="late.js?v=3"></script>';
async function readAddresses() {
  const el = (id) => document.getElementById(id);
  const root = window.__mock ? window.__mock.vroot : location.origin + '/';
  const tail = (u) => (u.indexOf(root) === 0 ? u.slice(root.length) : u);
  const out = {};
  const loaded = (img, change) => new Promise((resolve) => { img.onload = img.onerror = () => resolve(img.naturalWidth); change(); });
  const both = (name, e, attr) => { const text = e.getAttribute(attr); out[name] = [text && tail(text), tail(e[attr])]; };
  both('rel', el('rel'), 'src'); both('root', el('root'), 'src'); both('set', el('set'), 'srcset'); both('file', el('file'), 'href');
  both('gone', el('gone'), 'src'); both('late', el('late'), 'src');
  both('clone', el('rel').cloneNode(), 'src');
  out.toOn = await loaded(el('rel'), () => { el('rel').src = el('rel').src.replace('_off', '_on'); });
  both('on', el('rel'), 'src');
  out.toImages2 = await loaded(el('root'), () => { el('root').setAttribute('src', el('root').getAttribute('src').replace('/images/', '/images2/')); });
  both('images2', el('root'), 'src');
  const made = new Image();
  out.made = await loaded(made, () => { made.src = 'a.svg'; });
  both('madeAttr', made, 'src'); both('madeClone', made.cloneNode(), 'src');
  el('box').innerHTML = '<img src="a.svg">';
  await loaded(el('box').firstChild, () => {});
  both('inner', el('box').firstChild, 'src');
  made.setAttribute('src', 'https://x.example.test/a.svg'); both('outside', made, 'src');
  made.removeAttribute('src'); both('none', made, 'src');
  const link = document.createElement('a');
  link.href = 'work.js';
  out.worker = await new Promise((resolve) => { const w = new Worker(link.href); w.onmessage = (e) => resolve(e.data); w.onerror = () => resolve('오류'); });
  const sound = document.createElement('audio');
  sound.src = 'a.wav';
  const audio = new Audio(sound.src);
  out.audio = await new Promise((resolve) => { audio.onloadedmetadata = () => resolve(audio.duration); audio.onerror = () => resolve('오류'); });
  out.kinds = [audio instanceof Audio, audio instanceof HTMLAudioElement, new Audio().hasAttribute('src'), class extends Worker {}.name];
  return out;
}

test('요소의 src, href, getAttribute 가 원본과 같은 글이고, 그 글을 바꿔 넣으면 그림이 바뀜. Audio 와 Worker 도 그 주소로 동작', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': NAMED('첫 화면'), 'sub/p.html': '<!DOCTYPE html><html><head><meta charset="utf-8"><title>t</title></head><body>' + IMAGES + '</body></html>',
    'img/btn_off.svg': svg(10), 'img/btn_on.svg': svg(20), 'images/a.svg': svg(30), 'images2/a.svg': svg(40), 'sub/a.svg': svg(50), 'files/안내.md': '글',
    'sub/late.js': '', 'sub/work.js': 'postMessage("일");', 'sub/a.wav': wav() }, table(), ['--pages', 'sub/p.html']);
  const server = await startServer(s.site, table());
  try {
    const [orig, single] = await renderBoth(s, readAddresses, server.url + 'sub/p.html', 'sub/p.html');
    assert.deepStrictEqual([orig.toOn, orig.toImages2, orig.made, orig.worker, orig.audio], [20, 40, 50, '일', 0.1]);
    assert.deepStrictEqual([orig.rel, orig.root, orig.images2, orig.madeAttr], [['../img/btn_off.svg', 'img/btn_off.svg'], ['/images/a.svg?v=1', 'images/a.svg?v=1'],
      ['/images2/a.svg?v=1', 'images2/a.svg?v=1'], ['a.svg', 'sub/a.svg']]);
    assert.deepStrictEqual(single, orig);
  } finally { await server.close(); }
});

// 앱이 지운 주소 속성. 원본과 견줄 값을 돌려줌
async function removeUrls() {
  const el = (id) => document.getElementById(id);
  const has = (e) => ['src', 'href', 'srcset', 'poster', 'data'].filter((a) => e.hasAttribute(a)).join();
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const made = [];
  const add = (e) => { made.push(e); document.body.appendChild(e); };
  el('i').removeAttribute('src');
  el('set').removeAttribute('SRCSET');
  el('v').removeAttribute('poster');
  el('a').removeAttribute('href');
  el('s').removeAttribute('href');
  el('o').attributes.removeNamedItem('data');
  el('n').toggleAttribute('src', false);
  add(el('i').cloneNode());
  add(document.importNode(el('s'), true));
  await wait(100);
  add(el('i').cloneNode());
  const box = document.body.appendChild(document.createElement('div'));
  box.innerHTML = el('i').outerHTML;
  await wait(100);
  const kept = el('keep').cloneNode();
  document.body.appendChild(kept);
  const out = { left: ['i', 'set', 'v', 'a', 's', 'o', 'n'].map((id) => has(el(id))), made: made.concat(box.firstChild).map(has), kept: [has(el('keep')), kept.getAttribute('src')] };
  el('i').src = 'i.svg';
  await wait(100);
  out.again = [el('i').naturalWidth, el('i').getAttribute('src')];
  return out;
}

test('앱이 지운 주소 속성은 다시 채워지지 않음(복제해도). 다시 넣으면 나옴', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': NAMED('첫 화면', '<img id="i" src="i.svg"><img id="keep" src="i.svg"><img id="set" srcset="i.svg 1x"><video id="v" poster="i.svg"></video><a id="a" href="f.txt">글</a>' +
    '<svg><image id="s" href="i.svg"></image></svg><object id="o" data="i.svg"></object><img id="n" src="i.svg">'),
  'i.svg': svg(30), 'f.txt': '글' });
  const [orig, single] = await renderBoth(s, removeUrls);
  assert.deepStrictEqual(orig, { left: ['', '', '', '', '', '', ''], made: ['', '', '', ''], kept: ['src', 'i.svg'], again: [30, 'i.svg'] });
  assert.deepStrictEqual(single, orig);
});

// template 에서 꺼낸 요소로 화면의 요소를 맞추는 앱. 속성 맞춤 라이브러리의 두 차례(옮긴 뒤 지움, 지운 뒤 옮김)를 모두 봄
async function morphFromTemplate() {
  const el = document.getElementById('i');
  const inner = document.getElementById('t').content.querySelector('template').content;
  const from = (id) => inner.getElementById(id).cloneNode();
  const put = (to) => Array.from(to.attributes).forEach((a) => { if (el.getAttribute(a.name) !== a.value) el.setAttribute(a.name, a.value); });
  const drop = (to) => Array.from(el.attributes).forEach((a) => { if (!to.hasAttribute(a.name)) el.removeAttribute(a.name); });
  const out = [];
  const step = async (id, order) => {
    const to = from(id);
    order.forEach((f) => f(to));
    await new Promise((r) => setTimeout(r, 100));
    out.push([id, el.naturalWidth, el.getAttribute('src')]);
  };
  for (const order of [[put, drop], [drop, put]]) for (const id of ['same', 'b', 'same', 'none', 'b']) await step(id, order);
  // 없는 속성을 지우지 않는 앱. 뒤에서부터 옮기는 라이브러리도 있음
  const putBack = (to) => Array.from(to.attributes).reverse().forEach((a) => el.setAttribute(a.name, a.value));
  for (const order of [[put], [putBack]]) for (const id of ['same', 'b']) await step(id, order);
  const shadow = document.getElementById('host').shadowRoot;
  return { out, shadow: shadow && shadow.querySelector('img').naturalWidth, misses: window.__mock ? window.__mock.misses.length : 0 };
}

test('HTML 의 template 에서 꺼낸 요소로 속성을 맞추는 앱의 그림이 원본과 같음(같은 그림, 다른 그림, 그림 없음). 선언으로 적은 섀도 나무도', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': NAMED('첫 화면', '<img id="i" src="a.svg"><template id="t"><template><img id="same" src="a.svg"><img id="b" src="./b.svg"><img id="none"><img src="gone.svg"></template></template>' +
    '<div id="host"><template shadowrootmode="open"><img src="b.svg"></template></div>'),
  'a.svg': svg(10), 'b.svg': svg(20) });
  const [orig, single] = await renderBoth(s, morphFromTemplate);
  const round = [['same', 10, 'a.svg'], ['b', 20, './b.svg'], ['same', 10, 'a.svg'], ['none', 0, null], ['b', 20, './b.svg']];
  assert.deepStrictEqual(orig, { out: round.concat(round, round.slice(0, 2), round.slice(0, 2)), shadow: 20, misses: 0 });
  assert.deepStrictEqual(single, orig);
});

// limits.md 3절의 한계와 우회. srcdoc 의 script 가 받은 글(못 받으면 '실패')과 다른 파일의 조각을 그린 너비
async function frameFetches() {
  const doc = document.getElementById('f').contentDocument;
  const get = (id) => doc.getElementById(id).textContent;
  for (let i = 0; i < 50 && !(get('own') && get('up') && get('api')); i++) await new Promise((r) => setTimeout(r, 50));
  return { own: get('own'), up: get('up'), api: get('api'), use: document.getElementById('u').getBBox().width };
}

test('srcdoc 안 script 의 fetch 는 내장 파일을 못 받고 parent.fetch 는 받음. SVG use 의 다른 파일 조각은 그려짐', async (t) => {
  if (!needBrowser(t)) return;
  const call = (id, fetcher, url) => fetcher + "('" + url + "').then((r) => r.text()).catch(() => '실패').then((x) => { document.getElementById('" + id + "').textContent = x; });";
  const inner = '<i id=own></i><i id=up></i><i id=api></i><script>' + call('own', 'fetch', 'a.json') + call('up', 'parent.fetch', 'a.json') + call('api', 'parent.fetch', '/api/x') + '</script>';
  const mock = table(route('GET', '/api/x', '녹화'));
  const s = setup(t, { 'index.html': NAMED('첫 화면', '<iframe id="f" srcdoc="' + inner + '"></iframe><svg><use id="u" href="i.svg#s"></use></svg>'), 'a.json': '[1]',
    'i.svg': '<svg xmlns="http://www.w3.org/2000/svg"><rect id="s" width="30" height="10"/></svg>' }, mock);
  const server = await startServer(s.site, mock);
  try {
    const [orig, single] = await renderBoth(s, frameFetches, server.url + 'index.html');
    assert.deepStrictEqual(orig, { own: '[1]', up: '[1]', api: '녹화', use: 30 });
    assert.deepStrictEqual(single, Object.assign({}, orig, { own: '실패' }));
  } finally { await server.close(); }
});

test('srcdoc 안 style 의 그림이 원본처럼 나옴. HTML 에 적힌 것도, 앱이 넣은 것도', async (t) => {
  if (!needBrowser(t)) return;
  const css = '<style>p { background: url(i.svg); }</style><p>글</p>';
  const app = '<script>var f = document.createElement("iframe"); document.body.appendChild(f); f.srcdoc = ' + JSON.stringify(css).replace(/<\//g, '<\\/') + ';</script>';
  const s = setup(t, { 'index.html': NAMED('첫 화면', '<iframe srcdoc="' + css + '"></iframe>' + app), 'i.svg': svg(30) }, table());
  const page = await newPage();
  for (const url of [pathToFileURL(path.join(s.site, 'index.html')).href, pathToFileURL(s.at('o.html')).href]) {
    await page.goto(url);
    assert.strictEqual(await page.evaluate(() => f.srcdoc), css);
    const widths = [];
    // 페이지의 contentDocument 를 거치지 않고 읽음. 거치면 런타임이 그때 고침
    for (const frame of page.frames().slice(1)) {
      widths.push(await frame.evaluate(async () => {
        const img = new Image();
        img.src = /url\("(.*)"\)/.exec(getComputedStyle(document.querySelector('p')).backgroundImage)[1];
        await img.decode().catch(() => {});
        return img.naturalWidth;
      }));
    }
    assert.deepStrictEqual(widths, [30, 30], url);
  }
  await page.close();
});

// 런타임이 없는 문서와 섀도 나무, SVG 에 그림을 넣는 여러 꼴. 그려진 폭을 돌려줌
async function drawElsewhere() {
  const src = document.getElementById('i').src;
  const tag = '<img id="x" src="' + src + '">';
  // 그려진 뒤에 고치면 늦는 것: 파서가 바로 실행하는 script
  const code = '<script src="../js/x.js"></scr' + 'ipt>';
  const out = {};
  const frame = (set) => { const f = document.createElement('iframe'); if (set) set(f); document.body.appendChild(f); return f; };
  const write = (d, html) => { d.open(); d.write(html); d.close(); return d; };
  const width = async (name, root) => {
    for (let i = 0; i < 40 && !(root().getElementById('x') || {}).naturalWidth; i++) await new Promise((r) => setTimeout(r, 25));
    out[name] = (root().getElementById('x') || {}).naturalWidth;
  };
  const popup = async (name, fill) => { const w = window.open(''); fill(w.document); await width(name, () => w.document); w.close(); };
  // 다른 요소를 넣기 전, 파서가 만든 iframe
  await width('frames', ((d) => () => d)(write(window.frames[0].document, tag)));
  await popup('창 write', (d) => { d.write(tag); d.close(); });
  await popup('창 상대 주소', (d) => { d.write('<img id="x" src="../img/a.svg">'); d.close(); });
  await popup('창 innerHTML', (d) => { d.body.innerHTML = tag; });
  await popup('창 요소', (d) => { const x = d.createElement('img'); x.id = 'x'; x.src = src; d.body.appendChild(x); });
  await popup('창 setAttribute', (d) => { d.body.innerHTML = '<img id="x">'; d.getElementById('x').setAttribute('src', src); });
  const a = frame();
  write(a.contentDocument, tag);
  await width('iframe write', () => a.contentDocument);
  const b = frame();
  b.contentWindow.document.body.innerHTML = tag;
  await width('iframe innerHTML', () => b.contentDocument);
  frame((f) => { f.name = 'late'; });
  await width('frames 이름', ((d) => () => d)(write(window.frames.late.document, tag)));
  await width('srcdoc', () => document.getElementById('sd').contentDocument);
  const c = frame((f) => { f.srcdoc = tag; });
  await width('srcdoc 속성', () => c.contentDocument);
  const w = window.open('');
  write(w.document, code);
  const box = document.body.appendChild(document.createElement('div'));
  box.innerHTML = '<iframe></iframe>';
  write(box.firstChild.contentDocument, code);
  const doc = frame((f) => { f.srcdoc = code; });
  const ran = [w, box.firstChild.contentWindow, doc.contentWindow];
  for (let i = 0; i < 40 && !ran.every((x) => x.X); i++) await new Promise((r) => setTimeout(r, 25));
  out.ran = ran.map((x) => x.X);
  w.close();
  out.text = [c.srcdoc === tag, c.getAttribute('srcdoc') === tag];
  const e = frame((f) => f.setAttribute('srcdoc', tag));
  await width('srcdoc setAttribute', () => e.contentDocument);
  const shadow = document.body.appendChild(document.createElement('div')).attachShadow({ mode: 'open' });
  shadow.innerHTML = tag;
  await width('섀도', () => shadow);
  const sheet = new CSSStyleSheet();
  sheet.replaceSync('p { background-image: url(' + src + '); }');
  document.adoptedStyleSheets = [sheet];
  document.querySelector('#late image').setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', src);
  return out;
}

test('빈 창, 빈 iframe, srcdoc, 섀도 나무에 쓴 그림과 SVG 의 image, 시트에 넣은 배경이 원본처럼 나오고, 거기 쓴 파일 script 가 실행됨', async (t) => {
  if (!needBrowser(t)) return;
  const box = (id, attr) => '<svg id="' + id + '" width="40" height="40"><image ' + attr + ' width="40" height="40"></image></svg>';
  const s = setup(t, { 'index.html': NAMED('첫 화면'), 'img/a.svg': svg(30), 'js/x.js': 'window.X = 1;', 'sub/p.html': '<!DOCTYPE html><html><head><meta charset="utf-8"><title>t</title></head><body><p>x</p>' +
    '<img id="i" src="../img/a.svg"><iframe></iframe><iframe id="sd" srcdoc="<img id=x src=\'../img/a.svg\'>"></iframe>' +
    box('href', 'href="../img/a.svg"') + box('xlink', 'xlink:href="../img/a.svg"') + box('late', '') + '</body></html>' }, table(), ['--pages', 'sub/p.html']);
  const page = await newPage();
  const seen = [];
  for (const url of [pathToFileURL(path.join(s.site, 'sub/p.html')).href, pathToFileURL(s.at('o.html')).href + '?__mp=sub/p.html']) {
    await page.goto(url);
    const out = await page.evaluate(drawElsewhere);
    await page.waitForTimeout(200);
    const shots = [];
    for (const sel of ['#href', '#xlink', '#late', 'p']) shots.push((await page.locator(sel).screenshot()).toString('base64'));
    seen.push(Object.assign(out, { shots, misses: await page.evaluate(() => (window.__mock ? window.__mock.misses : []).length) }));
  }
  const [orig, single] = seen;
  const { ran, text, shots, misses, ...widths } = orig;
  assert.deepStrictEqual([Object.keys(widths).length, Array.from(new Set(Object.values(widths)))], [13, [30]], JSON.stringify(widths));
  assert.deepStrictEqual([ran, text, misses], [[1, 1, 1], [true, true], 0]);
  assert.strictEqual(new Set(shots.slice(0, 3)).size, 1);
  assert.deepStrictEqual(single, orig);
  await page.close();
});

// ---------- 글로 넣는 HTML ----------

// 붙지 않은 요소를 틀로 쓰는 앱, 앱이 다시 읽는 template, 끝까지 글인 plaintext
async function insertTemplates() {
  const wait = () => new Promise((r) => setTimeout(r, 200));
  const box = document.body.appendChild(document.createElement('div'));
  await wait();
  const out = {};
  const tpl = document.createElement('template');
  tpl.innerHTML = '<p style="background:url(i3.svg)"><img src="i3.svg"></p>';
  const before = tpl.innerHTML;
  const copy = document.importNode(tpl.content, true);
  const parsed = new DOMParser().parseFromString('<img src="i3.svg">', 'text/html');
  const shallow = document.importNode(parsed.body.firstChild);
  box.append(copy, shallow);
  await wait();
  out.source = [tpl.innerHTML === before, parsed.body.innerHTML];
  out.copies = Array.from(box.querySelectorAll('img'), (x) => [x.naturalWidth, x.getAttribute('src')]);
  const fill = async (html, change) => {
    const t = document.createElement('div');
    t.innerHTML = html;
    box.innerHTML = change(t.innerHTML);
    await wait();
    return Array.from(box.querySelectorAll('img'), (x) => [x.naturalWidth, x.getAttribute('src')]);
  };
  out.part = await fill('<img src="i{n}.svg">', (h) => h.replace(/\{n\}/g, '3'));
  out.names = await fill('<img src="{폴더}i{ n }.svg?v={v}"><img srcset="i{n}.svg 1x">', (h) => h.replace(/\{폴더\}/g, '/').replace(/\{ ?n ?\}/g, '3'));
  out.once = await fill('<img src="i{n}.svg">', (h) => h.replace('{n}', '3'));
  const urls = { whole: '/i3.svg', data: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="12" height="9"/>') };
  for (const k of Object.keys(urls)) out[k] = await fill('<img src="{{주소}}">', (h) => h.replace(/\{\{주소\}\}/g, urls[k]));
  box.innerHTML = '<i></i><plaintext>';
  box.lastChild.innerHTML = '<img src="i3.svg">';
  out.plain = [box.lastChild.textContent, box.querySelectorAll('img').length];
  box.innerHTML = '<plaintext><img src="i3.svg"></plaintext><img src="i3.svg">';
  out.plainHtml = [box.textContent, box.querySelectorAll('img').length];
  return out;
}
test('글로 넣는 HTML 의 틀: importNode 가 원본 template 을 바꾸지 않고, 붙지 않은 요소에서 읽은 틀을 채운 그림이 나오고, plaintext 의 글은 그대로', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': NAMED('첫 화면'), 'i3.svg': svg(30) });
  const server = await startServer(s.site, table());
  try {
    const [orig, single] = await renderBoth(s, insertTemplates, server.url + 'index.html');
    assert.deepStrictEqual([orig.source, orig.part, orig.whole, orig.data[0][0]], [[true, '<img src="i3.svg">'], [[30, 'i3.svg']], [[30, '/i3.svg']], 12]);
    assert.deepStrictEqual(single, orig);
  } finally { await server.close(); }
});

// 요소에 HTML 글을 넣는 여러 길로 주소를 넣고, 읽은 주소와 그려진 폭을 돌려줌. 요소는 미리 붙여 둠(방금 붙이면 지켜보기가 먼저 돌아 새는 것이 가려짐)
async function insertHtml() {
  const root = window.__mock ? window.__mock.vroot : location.origin + '/';
  const tail = (u) => (String(u).indexOf(root) === 0 ? String(u).slice(root.length) : u);
  const pool = Array.from({ length: 40 }, () => document.body.appendChild(document.createElement('div')));
  const frame = document.body.appendChild(document.createElement('iframe')).contentDocument;
  const frameBox = frame.body.appendChild(frame.createElement('div'));
  await new Promise((r) => setTimeout(r, 50));
  const box = () => pool.pop();
  const inert = (h) => new DOMParser().parseFromString(h, 'text/html').body;
  const tpl = (h) => { const t = document.createElement('template'); t.innerHTML = h; return t.content; };
  const shadow = () => box().attachShadow({ mode: 'open' });
  const put = (f) => (h) => { const b = box(); f(b, h); return b; };
  const ways = {
    innerHTML: put((b, h) => { b.innerHTML = h; }),
    detached: (h) => { const b = document.createElement('div'); b.innerHTML = h; return b; },
    outerHTML: put((b, h) => { b.innerHTML = '<i></i>'; b.firstChild.outerHTML = h; }),
    adjacent: put((b, h) => b.insertAdjacentHTML('beforeend', h)),
    adjacentToRaw: put((b, h) => { b.append(document.createElement('script')); b.firstChild.insertAdjacentHTML('afterend', h); }),
    shadow: (h) => { const s = shadow(); s.innerHTML = h; return s; },
    unsafe: put((b, h) => b.setHTMLUnsafe(h)),
    unsafeShadow: (h) => { const s = shadow(); s.setHTMLUnsafe(h); return s; },
    declaredShadow: (h) => { const b = box(); b.setHTMLUnsafe('<p><template shadowrootmode="open">' + h + '</template></p>'); return b.firstChild.shadowRoot; },
    fragment: put((b, h) => b.append(document.createRange().createContextualFragment(h))),
    fragmentOnly: (h) => document.createRange().createContextualFragment(h),
    parserReplace: put((b, h) => b.replaceChildren(...inert(h).childNodes)),
    parserAdjacent: put((b, h) => b.insertAdjacentElement('beforeend', inert(h).firstElementChild)),
    parserText: put((b, h) => { b.append('x'); b.firstChild.replaceWith(inert(h).firstElementChild); }),
    parserRange: put((b, h) => { const r = document.createRange(); r.selectNodeContents(b); r.insertNode(inert(h).firstElementChild); }),
    parserAdopt: (h) => { const b = document.createElement('div'); b.append(document.adoptNode(inert(h).firstElementChild)); return b; },
    templateClone: put((b, h) => b.append(tpl(h).cloneNode(true))),
    templateReplace: put((b, h) => b.replaceChildren(tpl(h).cloneNode(true))),
  };
  const read = async (b, sel) => {
    const el = b.querySelector(sel);
    const attr = ['src', 'srcset', 'href', 'poster', 'style', 'srcdoc'].filter((a) => el.hasAttribute(a));
    if (sel === 'img') for (let i = 0; i < 80 && !el.naturalWidth; i++) await new Promise((r) => setTimeout(r, 25));
    return attr.map((a) => [el.getAttribute(a), a === 'style' ? '' : tail(el[a])]).concat(sel === 'img' ? el.naturalWidth : []);
  };
  const out = {};
  const srcs = ['../img/a.svg', './b.svg', '/img/a.svg?v=1&copy=2'];
  for (const [name, way] of Object.entries(ways)) {
    out[name] = [];
    for (const src of name === 'innerHTML' ? srcs : srcs.slice(1, 2)) out[name].push(await read(way('<img src="' + src + '">'), 'img'));
  }
  const tags = { source: '<picture><source srcset="./b.svg 1x, ../img/a.svg 2x"><img alt=""></picture>', video: '<video src=\'./v.webm\' poster=./b.svg></video>', audio: '<audio src="./v.webm"></audio>',
    link: '<link rel="stylesheet" href="./late.css">', p: '<P STYLE="background:url(&quot;./b.svg&quot;)">x</P>', a: '<a href="/files/x.txt" download>x</a>', iframe: '<iframe srcdoc="<img src=./b.svg>"></iframe>' };
  for (const [sel, html] of Object.entries(tags)) { const b = box(); b.innerHTML = html; void b.offsetWidth; out[sel] = await read(b, sel); }
  const only = document.importNode(inert('<img src="./b.svg">').firstChild, true);
  for (let i = 0; i < 80 && !only.naturalWidth; i++) await new Promise((r) => setTimeout(r, 25));
  frameBox.innerHTML = '<img src="./b.svg">';
  frameBox.insertAdjacentHTML('beforeend', '<img src="../img/a.svg">');
  await new Promise((r) => setTimeout(r, 200));
  out.widths = [only.naturalWidth].concat(Array.from(frameBox.children, (x) => x.naturalWidth));
  box().innerHTML = '<template><img src="{{주소}}"></template>';
  document.importNode(tpl('<img src="{{주소}}">'), true).firstChild.src = './b.svg';
  await new Promise((r) => setTimeout(r, 100));
  return out;
}

test('innerHTML 처럼 글로 넣는 HTML 과 DOMParser, template 의 요소: 읽은 주소와 그려진 폭이 원본과 같고, 원래 주소로 나가는 요청과 놓친 파일이 없음', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': NAMED('첫 화면'), 'img/a.svg': svg(30), 'sub/b.svg': svg(20), 'sub/v.webm': wav(), 'sub/late.css': 'i { color: red; }', 'files/x.txt': '글',
    'sub/p.html': NAMED('하위').replace('a.css', '../a.css') }, table(), ['--pages', 'sub/p.html']);
  const server = await startServer(s.site, table());
  const asked = [];
  const note = (r) => { if (/^file:/.test(r.url()) && r.url().indexOf('o.html') < 0) asked.push(r.url()); };
  try {
    const p = await newPage();
    p.context().on('request', note);
    await p.goto(server.url + 'sub/p.html');
    const orig = await p.evaluate(insertHtml);
    await p.goto(pathToFileURL(s.at('o.html')).href + '?__mp=sub/p.html');
    const single = await p.evaluate(insertHtml);
    assert.deepStrictEqual(orig.innerHTML, [[['../img/a.svg', 'img/a.svg'], 30], [['./b.svg', 'sub/b.svg'], 20], [['/img/a.svg?v=1&copy=2', 'img/a.svg?v=1&copy=2'], 30]]);
    assert.deepStrictEqual([orig.templateReplace, orig.widths], [[[['./b.svg', 'sub/b.svg'], 20]], [20, 20, 30]]);
    assert.deepStrictEqual(single, orig);
    assert.deepStrictEqual([asked, await p.evaluate(() => window.__mock.misses)], [[], []]);
    await p.close();
  } finally { await server.close(); }
});

// 넣는 값과 글의 모양이 원본 그대로인지. blob 주소가 보이는 innerHTML 은 읽은 주소로 바꿔 돌려줌
async function insertOddities() {
  const box = document.body.appendChild(document.createElement('div'));
  await null;
  const seen = (b) => Array.from(b.querySelectorAll('*'), (e) => [e.localName, e.children.length ? '' : e.textContent].concat(Array.from(e.attributes)
    .filter((a) => a.name.indexOf('data-mock-')).map((a) => a.name + '=' + (a.value.indexOf('__mp') < 0 ? e.getAttribute(a.name) : '페이지'))));
  const img = '<img src="./i.svg" alt="a&amp;b">';
  const out = {};
  const values = { empty: '', null: null, undefined: undefined, number: 12, array: [img, 'b'], object: { toString: () => img, valueOf: () => '값' }, string: new String(img) };
  for (const k of Object.keys(values)) {
    box.innerHTML = '<b>앞</b>'; box.innerHTML = values[k]; out[k] = [seen(box), box.textContent];
    box.insertAdjacentHTML('beforeend', values[k]); out[k].push(seen(box), box.textContent);
  }
  const fails = (f) => { try { f(); return '통과'; } catch (e) { return e.name; } };
  out.fails = [() => { box.innerHTML = Symbol('a'); }, () => { box.innerHTML = { toString() { throw new RangeError('a'); } }; }, () => box.insertAdjacentHTML('beforeend'),
    () => box.insertAdjacentHTML('밖', img), () => document.createElement('p').insertAdjacentHTML('afterend', img), () => document.createRange().createContextualFragment(),
    () => { document.documentElement.outerHTML = img; }, () => { Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML').set.call({}, img); }].map(fails);
  box.innerHTML = img + '<p style="background: url(./i.svg)">x</p>';
  box.innerHTML = box.innerHTML; out.again = seen(box);
  box.innerHTML += '<i>더</i>' + img; out.more = seen(box);
  box.firstChild.outerHTML = box.firstChild.outerHTML; out.outer = seen(box);
  const text = '<img src="i.svg"> url(i.svg) src="i.svg"';
  const odd = ['<textarea>' + text + '</textarea><img src="i.svg">', '<title>' + text + '</title>', '<script>var s = \'' + text + '\';</scr' + 'ipt>', '<noscript>' + text + '</noscript>',
    '<!-- ' + text + ' --><img src="i.svg">', '<style>/* ' + text + ' */</style>', '<p title=\'' + text + '\'>a < b && c > d</p>', 'src= 1 < 2 <3 <', '<img src="i.svg"', '<img src="i.svg', '<p title=it\'s><img src="i.svg">',
    '<IMG SRC=i.svg ALT = \'"\' hidden><br/><img src=i.svg/>', '<img alt=x src = "i.svg"/>', '<img src=""><img src><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><img src="https://x.example.test/a.png?a=1&copy=2">',
    '<a href="f.txt?a=1&copy=2&amp;b=3">글</a><a href="#a">조각</a><a href="mailto:a@example.test">메일</a><a href="p.html?a=1&copy=2">쪽</a>', '<tr><td><img src="i.svg"></td></tr>',
    '<svg><image href="i.svg"/><use href="#g"/><image xlink:href="./i.svg"/></svg>', '<img src="i.svg" src="none.svg">', '<div data-src="none.svg" data-href="x">a</div>', '<img srcset="i.svg 1x, ./i.svg 2x">'];
  out.odd = odd.map((h) => { box.innerHTML = h; return [seen(box), Array.from(box.childNodes, (n) => n.nodeType), String((box.firstChild || {}).data)]; });
  for (const name of ['textarea', 'title', 'script', 'style', 'noscript', 'template', 'xmp', 'table', 'select']) {
    const e = document.createElement(name);
    e.innerHTML = text; out['in ' + name] = [e.textContent, e.children.length];
    e.insertAdjacentHTML('beforeend', '<img src="i.svg">'); out['in ' + name].push(e.textContent, e.children.length);
  }
  // 틀 만들기가 쓰는 꼴: 붙지 않은 div 에 넣고 옮김(jQuery), template 을 복제해 속성을 채움, script 를 만들어 실행하지 않음(React)
  const made = document.createElement('div');
  made.innerHTML = '<scr' + 'ipt src="run.js"></scr' + 'ipt>'; made.removeChild(made.firstChild);
  made.innerHTML = '<table><tbody><tr><td>' + img + '</td></tr></tbody></table>';
  const row = made.querySelector('tr');
  box.innerHTML = ''; box.append(row); out.row = seen(box);
  row.querySelector('img').src = 'j.svg'; out.changed = seen(box);
  const link = document.createElement('div');
  link.innerHTML = '<a href="f.txt" download>글</a>'; box.append(link);
  await new Promise((r) => setTimeout(r, 200));
  out.end = [row.querySelector('img').naturalWidth, link.firstChild.getAttribute('href'), typeof window.RAN];
  const big = {};
  const rows = { plain: '<p class="a">글 row</p>', img: '<p><img src="i.svg" alt="a"></p>', open: '<a x="', cut: '<img src=', quote: '<a b=\'>', raw: '<textarea>', note: '<!--', tpl: '<template>x</template>' };
  for (const k of Object.keys(rows)) {
    const h = 'src= ' + rows[k].repeat(Math.ceil(1e6 / rows[k].length));
    const b = document.createElement('div');
    const from = performance.now(); b.innerHTML = h; big[k] = Math.round(performance.now() - from);
  }
  return { out, big };
}

test('innerHTML 에 넣는 값과 글이 원본 브라우저와 같음(빈 값, 글이 아닌 값, 다시 넣기, 태그가 아닌 글, 틀 만들기). 1MB 글에서 멎지 않음', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': NAMED('첫 화면'), 'p.html': NAMED('쪽'), 'i.svg': svg(30), 'j.svg': svg(20), 'f.txt': '글', 'run.js': 'window.RAN = 1;' }, table(), ['--pages', 'p.html']);
  const server = await startServer(s.site, table());
  try {
    const p = await newPage();
    p.setDefaultTimeout(60000);
    await p.goto(server.url + 'index.html');
    const orig = await p.evaluate(insertOddities);
    await p.goto(pathToFileURL(s.at('o.html')).href);
    const single = await p.evaluate(insertOddities);
    const page = JSON.stringify(orig.out).replace('href=p.html?a=1&copy=2', 'href=페이지').replace('["a","글","href=f.txt","download="]', '["a","글","href=f.txt","download=f.txt"]');
    assert.deepStrictEqual(single.out, JSON.parse(page));
    assert.deepStrictEqual(orig.out.fails, ['TypeError', 'RangeError', 'TypeError', 'SyntaxError', 'NoModificationAllowedError', 'TypeError', 'NoModificationAllowedError', 'TypeError']);
    for (const k of Object.keys(single.big)) assert.ok(single.big[k] < 5000, k + ' ' + single.big[k] + 'ms(원본 ' + orig.big[k] + 'ms)');
    t.diagnostic('1MB ms 단일판 ' + JSON.stringify(single.big) + ' 원본 ' + JSON.stringify(orig.big));
    assert.deepStrictEqual(await p.evaluate(() => window.__mock.misses.map((m) => m.url.split('.mock-vroot/')[1])), ['i.svg/']); // 원본도 부르는 <img src=i.svg/> 하나
    await p.close();
  } finally { await server.close(); }
});

test('limits.md 3절의 한계와 할 일: 원래 주소가 먼저 나가는 꼴은 놓친 파일로 세고, 적힌 대로 고치면 요청이 없음', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': NAMED('첫 화면', '<div id="box">x</div><svg><image id="s" width="9" height="9"></image></svg><style id="css">i { top: 0; }</style>'), 'i.svg': svg(30), 'late.css': '#box { color: rgb(1, 2, 3); }' });
  const cases = {
    '붙은 style 의 @import': [() => { document.getElementById('css').textContent = '@import "late.css";'; }, () => { const x = document.createElement('style'); x.textContent = '@import "late.css";'; document.head.append(x); }],
    '대입 뒤 크기 읽기': [() => { const b = document.getElementById('box'); b.style.backgroundImage = 'url(i.svg)'; return b.offsetWidth; },
      () => { const b = document.getElementById('box'); b.style.setProperty('background-image', 'url(i.svg)'); return b.offsetWidth; }],
    '빈 iframe 의 createElement': [(d) => { d.createElement('img').src = 'i.svg'; }, (d) => { d.body.innerHTML = '<img src="i.svg">'; }],
    'input 그림': [() => { const x = document.createElement('input'); x.type = 'image'; x.src = 'i.svg'; document.body.append(x); }, () => document.body.insertAdjacentHTML('beforeend', '<button><img src="i.svg"></button>')],
    'background 속성': [() => document.body.insertAdjacentHTML('beforeend', '<table background="i.svg"><tr><td background="i.svg">x</td></tr></table>'),
      () => document.body.insertAdjacentHTML('beforeend', '<table style="background-image:url(i.svg)"><tr><td style="background-image:url(i.svg)">x</td></tr></table>')],
    '미리 받기 imagesrcset': [() => document.head.insertAdjacentHTML('beforeend', '<link rel="preload" as="image" imagesrcset="i.svg 1x">'), () => document.body.insertAdjacentHTML('beforeend', '<img srcset="i.svg 1x">')],
    'SVG 다른 파일의 조각': [() => document.body.insertAdjacentHTML('beforeend', '<svg><rect width="9" height="9" mask="url(i.svg#m)"/></svg>'),
      () => document.body.insertAdjacentHTML('beforeend', '<svg><mask id="m"><rect width="9" height="9" fill="white"/></mask><rect width="9" height="9" mask="url(#m)"/></svg>')],
    'SVG baseVal': [() => { document.getElementById('s').href.baseVal = 'i.svg'; }, () => document.getElementById('s').setAttribute('href', 'i.svg')],
    'cssRules 대입': [() => { document.styleSheets[0].cssRules[0].style.backgroundImage = 'url(i.svg)'; }, () => document.styleSheets[0].cssRules[0].style.setProperty('background-image', 'url(i.svg)')],
    '잘라 쓴 태그': [(d) => { d.write('<link rel="stylesheet" '); d.write('href="late.css">'); d.close(); }, (d) => { d.write('<link rel="stylesheet" href="late.css">'); d.close(); }],
  };
  for (const [name, [bad, good]] of Object.entries(cases)) {
    const count = [];
    for (const fn of [bad, good]) {
      const p = await newPage();
      const asked = [];
      p.on('request', (r) => { if (/(i\.svg|late\.css)$/.test(r.url()) && /^file:/.test(r.url())) asked.push(r.url()); });
      await p.goto(pathToFileURL(s.at('o.html')).href);
      await p.evaluate(async (code) => {
        const f = document.body.appendChild(document.createElement('iframe'));
        await new Promise((r) => setTimeout(r, 50));
        new Function('d', 'return (' + code + ')(d)')(f.contentDocument);
        await new Promise((r) => setTimeout(r, 200));
      }, fn.toString());
      count.push(asked.length > 0);
      await p.close();
    }
    assert.deepStrictEqual(count, [true, false], name);
  }
});

// 글에서 파일 이름을 바꿔 다시 넣는 앱. 방법마다 그 뒤에 그려진 폭
async function swapByText() {
  const box = document.getElementById('box');
  const wait = () => new Promise((r) => setTimeout(r, 150));
  const on = (s) => s.replace('_off', '_on');
  const out = {};
  const run = async (name, change) => {
    box.innerHTML = '<img src="pen_off.svg">';
    await wait();
    change(box.firstChild);
    await wait();
    out[name] = box.firstChild.naturalWidth;
  };
  await run('innerHTML', () => { box.innerHTML = on(box.innerHTML); });
  await run('outerHTML', (i) => { i.outerHTML = on(i.outerHTML); });
  await run('currentSrc', (i) => { i.src = on(i.currentSrc); });
  await run('getAttribute', (i) => i.setAttribute('src', on(i.getAttribute('src'))));
  const drawn = async (change) => {
    box.style.backgroundImage = 'url(pen_off.svg)';
    await wait();
    change();
    const img = new Image();
    img.src = /url\("(.*)"\)/.exec(getComputedStyle(box).backgroundImage)[1];
    await img.decode();
    return img.naturalWidth;
  };
  out.backgroundImage = await drawn(() => { box.style.backgroundImage = on(box.style.backgroundImage); });
  out.style = await drawn(() => box.setAttribute('style', on(box.getAttribute('style'))));
  out.misses = window.__mock ? window.__mock.misses.length : 0;
  return out;
}

test('limits.md 3절: 읽은 글의 파일 이름을 바꿔 넣으면 그림이 그대로이고 놓친 파일도 0. getAttribute 로 읽으면 원본과 같음', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': NAMED('첫 화면', '<div id="box"></div>'), 'pen_off.svg': svg(24), 'pen_on.svg': svg(30) });
  const [orig, single] = await renderBoth(s, swapByText);
  assert.deepStrictEqual(orig, { innerHTML: 30, outerHTML: 30, currentSrc: 30, getAttribute: 30, backgroundImage: 30, style: 30, misses: 0 });
  assert.deepStrictEqual(single, Object.assign({}, orig, { innerHTML: 24, outerHTML: 24, currentSrc: 24, backgroundImage: 24 }));
});

test('limits.md 3절: 페이지 링크의 주소를 잘라 쓰거나 선택자로 고르는 코드는 원본과 다르고, 적힌 대로 고치면 같음', async (t) => {
  if (!needBrowser(t)) return;
  const links = '<a class="go" href="detail.html">상세</a>';
  const s = setup(t, { 'index.html': NAMED('첫 화면', links), 'list.html': NAMED('목록', links), 'detail.html': NAMED('상세') }, table(), ['--pages', 'list.html,detail.html']);
  const single = pathToFileURL(s.at('o.html')).href;
  const go = 'var a = document.querySelector(".go"); ';
  const cases = [['a.href = a.href.split("?")[0] + "?id=5"', false], ['a.search = "?id=5"', false], ['a.href = "detail.html?id=" + 5', true]];
  const p = await newPage();
  for (const [name, title] of [['index.html', '첫 화면'], ['list.html', '목록']]) {
    for (const [url, isSingle] of [[pathToFileURL(path.join(s.site, name)).href, false], [single + '?__mp=' + name, true]]) {
      for (const [code, same] of cases) {
        await p.goto(url);
        await leave(p, go + code + '; a.click()');
        assert.deepStrictEqual(await p.evaluate(place), [isSingle && !same ? title : '상세', 'id=5', ''], url + ' ' + code);
      }
      await p.goto(url);
      assert.deepStrictEqual(await p.evaluate(() => ['a[href="detail.html"]', '.go'].map((q) => !!document.querySelector(q))), [!isSingle, true]);
    }
  }
  await p.close();
});

test('답을 받자마자 다시 조회하는 앱: 3초 동안 호출 10회 이하이고 클릭이 동작', async (t) => {
  if (!needBrowser(t)) return;
  const app = 'var n = 0, clicks = 0;\ndocument.querySelector("button").onclick = function () { clicks++; };\n' +
    '(async function () { for (;;) { var r = await fetch("/api/wait"); n++; if (r.status !== 204) break; } })();';
  const s = setup(t, { 'index.html': page('app.js', '<button>누름</button>'), 'app.js': app }, table(route('GET', '/api/wait', '', 204)));
  const p = await newPage();
  await p.goto(pathToFileURL(s.at('o.html')).href);
  await p.click('button', { timeout: 2000 });
  await p.waitForTimeout(3000);
  const [calls, clicks, wraps] = await p.evaluate(() => [window.n, window.clicks, window.__mock.stats.seqWraps]);
  assert.ok(calls >= 4 && calls <= 10, String(calls));
  assert.deepStrictEqual([clicks, wraps], [1, calls]);
  await p.close();
  const r = await check(s, []);
  assertRun(r, 0, []);
  assert.ok(r.br.seqWraps > 0, String(r.br.seqWraps));
});

test('같은 경로를 쓰는 두 origin: 녹화와 다른 순서로 불러도 답이 섞이지 않고 원본 비교가 통과. 녹화에 없는 origin 은 녹화 밖 API', async (t) => {
  if (!needBrowser(t)) return;
  const A = 'https://a.example.test';
  const B = 'https://b.example.test';
  const at = (origin, body) => Object.assign(route('GET', '/api/a', body), { origin });
  const mock = Object.assign(table(at(B, 'b 의 답'), at(A, 'a 의 답')), { pageOrigin: A });
  const app = (urls) => urls.map((u) => 'fetch("' + u + '/api/a").then(function (r) { return r.text().then(function (x) { console.error("' + u + ' " + r.status + " " + x); }); });').join('\n');
  const s = setup(t, { 'index.html': page('app.js'), 'app.js': app([B, '', A]) }, mock);
  const ok = await check(s, s.compare);
  assertRun(ok, 0, []);
  assert.deepStrictEqual(ok.br.lists.consoleErrors.map((e) => [e.text, e.inOriginal]).sort(),
    [[' 200 a 의 답', true], [A + ' 200 a 의 답', true], [B + ' 200 b 의 답', true]]);
  const other = setup(t, { 'index.html': page('app.js'), 'app.js': app(['https://c.example.test']) }, mock);
  const bad = await check(other, other.compare);
  assertRun(bad, 1, ['apiMisses']);
  assert.deepStrictEqual(bad.br.lists.apiMisses, ['https://c.example.test/api/a']);
  assert.deepStrictEqual(bad.br.lists.consoleErrors.map((e) => [e.text, e.inOriginal]), [['https://c.example.test 404 ', true]]);
});

const OLD_APP = '<script>document.write(\'<script src="js/x.js"></scr\' + \'ipt><img id="w" src="i.svg">\'); document.writeln("<b>글</b>");</script>\n' +
  '<script>window.after = typeof window.X; window.src = document.getElementById("w").getAttribute("src");</script>';

test('document.write 로 넣은 파일 script 가 순서대로 실행되고, fetch 와 XHR 의 응답 주소가 풀리는 절대 주소', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': NAMED('t', OLD_APP), 'js/x.js': 'window.X = 1;', 'i.svg': svg(10) }, table(route('GET', '/api/e', '1')));
  const server = await startServer(s.site, table(route('GET', '/api/e', '1')));
  try {
    const [orig, single] = await renderBoth(s, async () => {
      const r = await fetch('/api/e');
      const x = new XMLHttpRequest();
      x.open('GET', 'api/e');
      await new Promise((resolve) => { x.onload = resolve; x.send(); });
      return [window.after, window.src, document.querySelector('b').textContent, document.getElementById('w').naturalWidth,
        new URL(r.url).pathname.slice(-6), new URL(x.responseURL).pathname.slice(-6), (window.__mock ? window.__mock.misses : []).length];
    }, server.url + 'index.html');
    assert.deepStrictEqual(orig, ['number', 'i.svg', '글', 10, '/api/e', '/api/e', 0]);
    assert.deepStrictEqual(single, orig);
  } finally { await server.close(); }
});

// XHR 로 받은 XML 과 HTML 문서. 응답 형식, responseType, overrideMimeType 의 짝마다 읽은 값
async function readXml() {
  const describe = (x, name) => {
    try {
      const d = x[name];
      if (d === null) return null;
      return [d instanceof Document, d.contentType, d.documentElement && d.documentElement.localName, d.documentElement && d.documentElement.textContent.trim(), d === x[name]];
    } catch (e) { return e.name; }
  };
  const ask = (url, type, set, sync) => new Promise((resolve) => {
    const x = new XMLHttpRequest();
    if (set === 'before') x.overrideMimeType('text/xml');
    x.open('GET', url, !sync);
    if (set && set !== 'before') x.overrideMimeType(set);
    if (type) x.responseType = type;
    const early = [describe(x, 'responseXML')];
    x.onreadystatechange = () => { if (x.readyState === 2) early.push(describe(x, 'responseXML')); };
    x.onloadend = () => resolve([early, describe(x, 'responseXML'), type === 'document' ? describe(x, 'response') : '']);
    x.send();
  });
  const out = {};
  for (const url of ['f.xml', '/api/xml', '/api/plain', '/api/rss', '/api/svg', '/api/html', '/api/bad', '/api/none', '/api/json', '/api/empty', '/api/void', '/api/htmlvoid', '/api/htmlempty', '/api/kr', '/api/fail']) {
    for (const type of ['', 'document', 'text', 'json']) out[url + ' ' + type] = await ask(url, type);
  }
  for (const set of ['text/xml', 'application/xml; charset=utf-8', 'text/plain', 'before']) for (const url of ['/api/plain', '/api/xml']) out[url + ' 형식 ' + set] = await ask(url, '', set);
  out.sync = (await ask('/api/xml', '', '', true)).slice(1); // 동기 요청은 도중의 readystatechange 가 없음
  const x = new XMLHttpRequest();
  x.open('GET', '/api/xml');
  x.send();
  await new Promise((r) => { x.onload = r; });
  const items = x.responseXML.getElementsByTagName('item');
  document.body.append(document.importNode(items[0], true));
  out.used = [items.length, items[1].getAttribute('id'), document.body.lastChild.textContent];
  x.open('GET', '/api/none');
  out.again = x.responseXML;
  return out;
}
test('XHR 의 responseXML 과 responseType document 가 원본과 같음(형식마다, 깨진 XML, 빈 답, EUC-KR, overrideMimeType, 동기)', async (t) => {
  if (!needBrowser(t)) return;
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<list><item id="1">가</item><item id="2">나</item></list>';
  const typed = (p, type, body, status) => ({ method: 'GET', path: p, query: '', seq: [{ status: status || 200, headers: type ? { 'content-type': type } : {}, body, enc: 'utf8' }] });
  const kr = typed('/api/kr', 'text/xml', cp949('<?xml version="1.0" encoding="euc-kr"?><a>자료</a>').toString('base64'));
  kr.seq[0].enc = 'base64';
  const many = (r) => Object.assign(r, { seq: Array(16).fill(r.seq[0]) }); // 녹화를 다 쓴 조회는 늦춰지므로 넉넉히 둠
  const mock = table(...[typed('/api/xml', 'text/xml; charset=utf-8', xml), typed('/api/plain', 'text/plain', xml), typed('/api/rss', 'application/rss+xml', '<rss>글</rss>'),
    typed('/api/svg', 'image/svg+xml', svg(3)), typed('/api/html', 'text/html; charset=utf-8', '<p>글<b>b'), typed('/api/bad', 'text/xml', '<a><b></a>'), typed('/api/none', '', xml),
    typed('/api/json', 'application/json', '{"a":1}'), typed('/api/empty', 'text/xml', ''), typed('/api/void', 'text/xml', '', 204), typed('/api/htmlvoid', 'text/html', '', 204), typed('/api/htmlempty', 'text/html', ''), kr, typed('/api/fail', 'application/xml', '<e>오류</e>', 500)].map(many));
  const s = setup(t, { 'index.html': NAMED('t'), 'f.xml': '\uFEFF' + xml }, mock);
  const server = await startServer(s.site, mock);
  try {
    const [orig, single] = await renderBoth(s, readXml, server.url + 'index.html');
    assert.deepStrictEqual([orig['/api/xml '][1], orig['/api/kr '][1][3], orig['/api/bad '][1], orig['/api/xml json'][1]], [[true, 'text/xml', 'list', '가나', true], '자료', null, 'InvalidStateError']);
    assert.deepStrictEqual(single, orig);
  } finally { await server.close(); }
});

test('녹화 시각 시계를 켠 단일판은 인자 없는 Intl 날짜도 녹화 날짜. 시계가 없으면 원래대로', async (t) => {
  if (!needBrowser(t)) return;
  const s = setup(t, { 'index.html': NAMED('t') }, Object.assign(table(), { clock: { recorded: '2025-01-05T03:00:00.000Z' } }));
  const p = await newPage();
  const read = () => p.evaluate(() => {
    const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' });
    const now = [f.format(), f.format(undefined), f.formatToParts().map((x) => x.value).join(''), ((format) => format())(f.format)];
    return [Array.from(new Set(now)), f.format(new Date(0)), f.formatToParts(0).map((x) => x.value).join('')];
  });
  await p.goto(pathToFileURL(s.at('o.html')).href);
  assert.deepStrictEqual(await read(), [['2025-01-05'], '1970-01-01', '1970-01-01']);
  bs.build(bs.readArgs([s.site, '--entry', 'index.html', '--out', s.at('o.html')]));
  await p.goto(pathToFileURL(s.at('o.html')).href);
  const [days] = await read();
  assert.ok(days.every((d) => Math.abs(Date.parse(d) - Date.now()) < 2 * 86400000), String(days));
  await p.close();
});

// ---------- 건너뜀 ----------

test('SINGLE_MOCKUP_REQUIRE_BROWSER=1 이면 브라우저가 없는 것이 건너뜀이 아니라 실패', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const url = new URL('../../../scripts/test-fixtures/find-browser.mjs', import.meta.url).href;
  const script = 'import { needBrowser } from ' + JSON.stringify(url) + ';\n' +
    'console.log(needBrowser({ skip: (why) => console.log(why) }));';
  const run = (required) => {
    const env = Object.assign({}, process.env, { SINGLE_MOCKUP_REQUIRE_BROWSER: required });
    ['SINGLE_MOCKUP_PLAYWRIGHT', 'SINGLE_MOCKUP_CHROMIUM', 'NODE_PATH'].forEach((k) => delete env[k]);
    // 전역 모듈 폴더(HOME 아래)도 못 찾게 함
    Object.assign(env, { HOME: dir, USERPROFILE: dir, npm_config_prefix: dir });
    return spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: dir, encoding: 'utf8', env });
  };
  const skipped = run('');
  assert.strictEqual(skipped.status, 0, skipped.stderr);
  assert.match(skipped.stdout, /브라우저 검사 건너뜀: .*\nfalse\n/);
  const failed = run('1');
  assert.strictEqual(failed.status, 1, failed.stdout);
  assert.match(failed.stderr, /SINGLE_MOCKUP_REQUIRE_BROWSER=1/);
});
