// 데모 e2e(node:test). playwright 와 브라우저를 찾으면 데모를 빌드하고 check-single 을 실제로 돌림.
// 못 찾으면 이유와 함께 건너뜀(SINGLE_MOCKUP_REQUIRE_BROWSER=1 이면 실패). 임시 폴더는 os.tmpdir() 아래에만 만듦
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { found, needBrowser, openBrowser } from '../../../scripts/test-fixtures/find-browser.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const BS = path.join(here, 'build-single.mjs');
const CS = path.join(here, 'check-single.mjs');
const DEMO = path.join(here, 'fixtures', 'demo-spa');
const MOCK = path.join(here, 'fixtures', 'demo-mock.expected.json');
const NAV_KEYS = ['link', 'windowOpen', 'windowOpenBlank', 'sameWindow', 'reload', 'backForward', 'renamedCopy',
  'reopenSameTab', 'replaceState', 'queryChange', 'formSubmit'];

// 데모 앱이 일부러 부르는 녹화 밖 API
const ALLOW = 'api\tGET /api/unrecorded\t데모가 일부러 부르는 녹화 밖 API\n';

function node(args) {
  return spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 600000 });
}
function workDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-demo-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function allowFile(dir) {
  const file = path.join(dir, 'allow.txt');
  fs.writeFileSync(file, ALLOW);
  return file;
}
// 데모 앱의 사본. 내려받기 파일의 이름만 한글과 공백이 든 것으로 바꿈
function koreanNameSite(dir) {
  const site = path.join(dir, 'site');
  fs.cpSync(DEMO, site, { recursive: true });
  fs.renameSync(path.join(site, 'files', 'guide.md'), path.join(site, 'files', 'guide 안내.md'));
  const index = path.join(site, 'index.html');
  const html = fs.readFileSync(index, 'utf8');
  assert.ok(html.includes('"files/guide.md"'));
  fs.writeFileSync(index, html.replace('"files/guide.md"', '"files/guide 안내.md"'));
  return site;
}

test('데모: 빌드, 원본 비교, 편집 시험, 쪽 이동', (t) => {
  if (!needBrowser(t)) return;
  const dir = workDir(t);
  const site = koreanNameSite(dir);
  const out = path.join(dir, 'demo.html');
  const json = path.join(dir, 'demo-check.json');
  const b = node([BS, site, '--entry', 'index.html', '--pages', 'about.html,sub/page.html', '--exclude', '**/OFL-NotoSansKR.md',
    '--exclude', 'sub/leak.html', '--mock', MOCK, '--out', out]);
  assert.strictEqual(b.status, 0, b.stderr);
  const c = node([CS, out, '--browser', 'on', '--playwright', found.pw, '--chromium', found.cr, '--compare-dir', site,
    '--compare-serve', '--mock', MOCK, '--allow', allowFile(dir), '--edit-probe', ':root|--brand|#ff00ff', '--perf', '--json', json]);
  const r = JSON.parse(fs.readFileSync(json, 'utf8'));
  const br = r.browser;
  assert.strictEqual(c.status, 0, c.stderr + '\n' + JSON.stringify(br && br.failed));
  assert.strictEqual(r.static.fail, 0);
  assert.strictEqual(br.ran, true);
  assert.strictEqual(br.outward, 0);
  assert.strictEqual(br.missedFiles, 0);
  assert.deepStrictEqual([br.apiMisses, br.apiMissesNotAllowed], [1, 0]);
  assert.deepStrictEqual(br.allowed.map((a) => [a.kind, a.value, a.items]), [['api', 'GET /api/unrecorded', ['GET /api/unrecorded']]]);
  assert.deepStrictEqual(br.lists.blockedConnections, ['WebSocket wss://demo.example.test/socket', 'EventSource /api/events', 'sendBeacon /api/beacon']);
  assert.strictEqual(br.nearestHits, 1);
  assert.strictEqual(br.consoleErrorsUnexplained, 0, JSON.stringify(br.lists.unexplained));
  assert.deepStrictEqual(br.diffOverOwnLimit, []);
  assert.ok(br.maxDiffRatio <= br.noiseLimit, br.maxDiffRatio + ' > ' + br.noiseLimit);
  assert.strictEqual(br.apiCompare, 'same-mock');
  assert.strictEqual(br.apiMissesExtra, 0);
  assert.strictEqual(br.navOutward, 0);
  assert.strictEqual(br.navConsoleErrorsUnexplained, 0, JSON.stringify(br.lists.navUnexplained));
  assert.strictEqual(br.editProbe, 'changed');
  assert.ok(br.firstLoadMs > 0 && br.heapMB > 0);
  assert.deepStrictEqual(Object.keys(br.nav), NAV_KEYS);
  NAV_KEYS.forEach((k) => {
    const ok = k === 'sameWindow' ? ['ok', 'recorded-miss'].indexOf(br.nav[k]) >= 0 : br.nav[k] === 'ok';
    assert.ok(ok, k + ': ' + br.nav[k] + ' ' + (br.navDetail[k] || ''));
  });
});

// 진입 페이지(leak.html)에 __mp 링크가 없으므로 쪽 이동 시험은 스크립트 이동으로 진행되고 link 는 skip
test('음성 대조: sub/leak.html 은 검사 실패(놓친 파일 2 이상, 바깥 요청 1 이상), 링크 없는 진입의 쪽 이동', (t) => {
  if (!needBrowser(t)) return;
  const dir = workDir(t);
  const out = path.join(dir, 'leak.html');
  const json = path.join(dir, 'leak-check.json');
  const b = node([BS, DEMO, '--entry', 'sub/leak.html', '--pages', 'about.html', '--exclude', '**/OFL-NotoSansKR.md', '--out', out]);
  assert.strictEqual(b.status, 0, b.stderr);
  const c = node([CS, out, '--browser', 'on', '--playwright', found.pw, '--chromium', found.cr, '--json', json]);
  assert.strictEqual(c.status, 1, c.stderr);
  const br = JSON.parse(fs.readFileSync(json, 'utf8')).browser;
  assert.ok(br.missedFiles >= 2, String(br.missedFiles));
  assert.ok(br.outward >= 1, String(br.outward));
  assert.strictEqual(br.nav.link, 'skip');
  assert.strictEqual(br.navDetail.link, 'no-page-link');
  assert.ok(br.navSkipped.indexOf('link') >= 0);
  ['reload', 'backForward', 'renamedCopy', 'reopenSameTab'].forEach((k) => {
    assert.strictEqual(br.nav[k], 'ok', k + ' ' + (br.navDetail[k] || ''));
    assert.strictEqual(br.navMethod[k], 'script');
  });
});

// 디자인 블록이 @layer 안에 있어도 --edit-probe auto 가 규칙을 찾고, --clock 아래에서도 firstLoadMs 가 나옴
test('@layer 디자인 블록 편집 자동 시험과 시계 고정 아래 첫 로드 시간', (t) => {
  if (!needBrowser(t)) return;
  const dir = workDir(t);
  const out = path.join(dir, 'layer.html');
  const json = path.join(dir, 'layer-check.json');
  const b = node([BS, DEMO, '--entry', 'index.html', '--pages', 'about.html', '--exclude', '**/OFL-NotoSansKR.md', '--exclude', 'sub/leak.html',
    '--mock', MOCK, '--out', out]);
  assert.strictEqual(b.status, 0, b.stderr);
  const html = fs.readFileSync(out, 'utf8').replace(/(<style data-src="css\/design.css">)([\s\S]*?)(<\/style>)/, '$1@layer base {\n$2\n}$3');
  assert.ok(html.indexOf('@layer base {') > 0);
  fs.writeFileSync(out, html);
  const c = node([CS, out, '--browser', 'on', '--playwright', found.pw, '--chromium', found.cr, '--pages', 'index.html',
    '--allow', allowFile(dir), '--clock', '2026-05-28T09:00:00Z', '--perf', '--edit-probe', 'auto', '--json', json]);
  const br = JSON.parse(fs.readFileSync(json, 'utf8')).browser;
  assert.strictEqual(c.status, 0, c.stderr + '\n' + JSON.stringify(br && br.failed));
  assert.strictEqual(br.editProbe, 'changed', JSON.stringify(br.editDetail));
  assert.strictEqual(br.editDetail.method, 'replaced');
  assert.ok(br.firstLoadMs > 0, String(br.firstLoadMs));
  assert.ok(br.detail.every((d) => typeof d.settleMs === 'number'));
});

// --ready 선택자가 끝내 나타나지 않으면(로그인 화면만 뜨는 꼴) 검사 실패 readyMissing. 원본에도 없으면 origReadyMissing
test('--ready 선택자가 없는 대상은 readyMissing 으로 실패, 원본 비교에도 기록', (t) => {
  if (!needBrowser(t)) return;
  const dir = workDir(t);
  const out = path.join(dir, 'ready.html');
  const json = path.join(dir, 'ready-check.json');
  const b = node([BS, DEMO, '--entry', 'index.html', '--exclude', '**/OFL-NotoSansKR.md', '--exclude', 'sub/leak.html', '--mock', MOCK, '--out', out]);
  assert.strictEqual(b.status, 0, b.stderr);
  const states = path.join(dir, 'states.txt');
  fs.writeFileSync(states, '# 상태 없음\n');
  const c = node([CS, out, '--browser', 'on', '--playwright', found.pw, '--chromium', found.cr, '--pages', 'index.html',
    '--states', states, '--compare-dir', DEMO, '--compare-serve', '--mock', MOCK, '--ready', '#none-such-ready',
    '--timeout-ms', '5000', '--settle-max-ms', '1000', '--json', json]);
  const br = JSON.parse(fs.readFileSync(json, 'utf8')).browser;
  assert.strictEqual(c.status, 1, c.stderr);
  assert.ok(br.failed.indexOf('readyMissing') >= 0, JSON.stringify(br.failed));
  assert.ok(br.detail.length > 0 && br.detail.every((d) => d.readyMissing === true && d.origReadyMissing === true), JSON.stringify(br.detail));
  assert.match(br.readyRule, /--ready/);
  const ok = node([CS, out, '--browser', 'on', '--playwright', found.pw, '--chromium', found.cr, '--pages', 'index.html',
    '--states', states, '--ready', 'body', '--settle-max-ms', '1000', '--json', json]);
  const br2 = JSON.parse(fs.readFileSync(json, 'utf8')).browser;
  assert.ok(br2.failed.indexOf('readyMissing') < 0, ok.stderr + JSON.stringify(br2.failed));
  assert.ok(br2.detail.every((d) => d.readyMissing === false), JSON.stringify(br2.detail));
});

// 현대 번들러 기본 출력 꼴(type="module" 단일 청크)도 file:// 로 열어 그려지고 놓친 파일이 없어야 함
test('ESM 페이지(type="module" 단일 청크): 묶어서 file:// 로 열면 data/items.json 을 받아 그리고 놓친 파일 0', (t) => {
  if (!needBrowser(t)) return;
  const dir = workDir(t);
  const out = path.join(dir, 'esm.html');
  const rep = path.join(dir, 'esm-build.json');
  const b = node([BS, DEMO, '--entry', 'esm.html', '--exclude', '**/OFL-NotoSansKR.md', '--exclude', 'sub/leak.html',
    '--out', out, '--report', rep]);
  assert.strictEqual(b.status, 0, b.stderr);
  const built = JSON.parse(fs.readFileSync(rep, 'utf8'));
  assert.strictEqual(built.pages[0].module, 1);
  assert.deepStrictEqual(built.pages[0].css, ['css/design.css']);
  assert.strictEqual(built.rewrites.importMetaUrl, 1);
  const states = path.join(dir, 'states.txt');
  fs.writeFileSync(states, '# 상태 없음\n');
  const json = path.join(dir, 'esm-check.json');
  const c = node([CS, out, '--browser', 'on', '--playwright', found.pw, '--chromium', found.cr, '--states', states,
    '--ready', '#esm-list[data-count="2"] + #esm-ready', '--settle-max-ms', '3000', '--json', json]);
  const r = JSON.parse(fs.readFileSync(json, 'utf8'));
  const br = r.browser;
  assert.strictEqual(c.status, 0, c.stderr + '\n' + JSON.stringify(br && br.failed));
  assert.strictEqual(br.ran, true);
  assert.strictEqual(br.missedFiles, 0);
  assert.strictEqual(br.outward, 0);
  assert.strictEqual(br.consoleErrorsUnexplained, 0, JSON.stringify(br.lists.unexplained));
  assert.ok(br.detail.length > 0 && br.detail.every((d) => d.readyMissing === false), JSON.stringify(br.detail));
  assert.strictEqual(r.fileSha256, built.outSha256);
});

// 단일 파일 설정 storage 를 원본 비교(폴더 모드, serve 모드)의 원본 페이지에도 같은 규칙으로 넣음.
// 데모 앱은 저장소를 그리지 않아 시험 안에서 작은 표본 페이지를 만듦(fixtures 는 그대로)
test('--storage 빌드의 원본 비교: 원본과 단일판 모두 앱이 미리 채운 값을 봄, origStorageSeeded', (t) => {
  if (!needBrowser(t)) return;
  const dir = workDir(t);
  const site = path.join(dir, 'site');
  fs.mkdirSync(site);
  fs.writeFileSync(path.join(site, 'a.css'), 'body { margin: 0; color: #123456; }\n#o { font-size: 20px; }\n');
  fs.writeFileSync(path.join(site, 'index.html'), '<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>s</title>' +
    '<link rel="stylesheet" href="a.css"></head><body><p id="o">로그인 화면</p><script>\n' +
    'var t = localStorage.getItem("token"), s = sessionStorage.getItem("step");\n' +
    'if (t === "t-1" && s === "2") { document.getElementById("o").textContent = "본 화면 " + t + " " + s;\n' +
    '  var r = document.createElement("div"); r.id = "signed-in"; r.textContent = "준비"; document.body.appendChild(r); }\n' +
    '</script></body></html>\n');
  const storage = path.join(dir, 'storage.json');
  fs.writeFileSync(storage, JSON.stringify({ local: { token: 't-1' }, session: { step: '2' } }));
  const out = path.join(dir, 'st.html');
  const b = node([BS, site, '--entry', 'index.html', '--storage', storage, '--out', out]);
  assert.strictEqual(b.status, 0, b.stderr);
  const states = path.join(dir, 'states.txt');
  fs.writeFileSync(states, '# 상태 없음\n');
  const json = path.join(dir, 'st-check.json');
  for (const mode of [[], ['--compare-serve']]) {
    const c = node([CS, out, '--browser', 'on', '--playwright', found.pw, '--chromium', found.cr, '--states', states,
      '--compare-dir', site].concat(mode, ['--ready', '#signed-in', '--settle-max-ms', '1000', '--json', json]));
    const br = JSON.parse(fs.readFileSync(json, 'utf8')).browser;
    const label = mode.join(' ') || 'folder';
    assert.strictEqual(c.status, 0, label + ' ' + c.stderr + '\n' + JSON.stringify(br && br.failed));
    assert.strictEqual(br.origStorageSeeded, 2, label);
    assert.ok(br.detail.length > 0 && br.detail.every((d) => d.readyMissing === false && d.origReadyMissing === false),
      label + ' ' + JSON.stringify(br.detail));
    assert.deepStrictEqual(br.diffOverOwnLimit, [], label);
  }
});

// ---------- 응답마다 innerHTML 로 행을 그리는 사이트 ----------

const ROWS = `async function load() {
  try {
    const r = await fetch('/api/orders?state=' + document.getElementById('state').value);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const orders = await r.json();
    document.getElementById('rows').innerHTML = orders.map((o) => '<tr class="row"><td><img src="img/box.svg" alt=""></td><td>' + o.name + '</td><td><a href="edit.html?id=' + o.id +
      '&amp;copy=1">고치기</a></td><td><i class="mark" style="background-image: url(./img/mark.svg)"></i></td></tr>').join('');
  } catch (e) { document.getElementById('rows').innerHTML = '<tr class="row"><td colspan="4">불러오지 못했습니다: ' + e.message + '</td></tr>'; }
}
document.getElementById('again').onclick = load;
document.getElementById('state').onchange = load;
load();
`;
const EDIT = `const id = new URLSearchParams(location.search).get('id') || '1';
fetch('/api/orders/' + id).then((r) => r.json()).then((o) => {
  const made = document.createElement('div');
  made.innerHTML = '<form class="row"><img src="/img/box.svg" alt=""><input name="name" value="' + o.name + '"><button>저장</button><p id="said"></p></form>';
  document.getElementById('form').append(made.firstChild);
  document.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const r = await fetch('/api/orders/' + id, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: e.target.name.value }) });
    document.getElementById('said').insertAdjacentHTML('beforeend', '<img src="img/mark.svg" alt="">' + (await r.json()).message);
  };
});
`;
const shell = (title, body, script) => '<!DOCTYPE html>\n<html lang="ko"><head><meta charset="utf-8"><title>' + title + '</title><link rel="stylesheet" href="css/design.css"></head><body><h1>' + title +
  '</h1>' + body + '<script src="js/' + script + '"></script></body></html>\n';
const rect = (color) => '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="' + color + '"/></svg>';
const ORDER_SITE = {
  'index.html': shell('주문 목록', '<select id="state"><option value="all">모두</option><option value="open">진행</option></select><button id="again">새로 고침</button><table><tbody id="rows"></tbody></table>', 'list.js'),
  'edit.html': shell('주문 고치기', '<a href="index.html">목록</a><div id="form"></div>', 'edit.js'),
  'css/design.css': 'body { margin: 20px; font: 16px sans-serif; background: #f4f6fa; }\nh1 { color: #234567; }\n.mark { display: inline-block; width: 24px; height: 24px; }\n',
  'js/list.js': ROWS, 'js/edit.js': EDIT, 'img/box.svg': rect('#3366cc'), 'img/mark.svg': rect('#cc6633'),
};
const ORDERS = { '/api/orders?state=all': [{ id: 1, name: '연필' }, { id: 2, name: '지우개' }], '/api/orders?state=open': [{ id: 2, name: '지우개' }], '/api/orders/1': { id: 1, name: '연필' }, '/api/orders/2': { id: 2, name: '지우개' } };
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };

// ETag 를 주는 서버. 다시 온 조회에는 본문과 content-type 이 없는 304
async function liveServer(t) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const file = ORDER_SITE[url.pathname.slice(1) || 'index.html'];
    if (file) { res.writeHead(200, { 'content-type': TYPES[path.extname(url.pathname)] || TYPES['.html'] }); res.end(file); return; }
    const data = req.method === 'POST' ? { message: '저장했습니다' } : ORDERS[req.url];
    if (!data) { res.writeHead(404); res.end(); return; }
    const body = JSON.stringify(data);
    const etag = '"' + Buffer.byteLength(body) + '"';
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, { etag, 'cache-control': 'no-cache' }); res.end(); return; }
    res.writeHead(200, Object.assign({ 'content-type': 'application/json' }, req.method === 'GET' ? { etag, 'cache-control': 'no-cache' } : {}));
    res.end(body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return 'http://127.0.0.1:' + server.address().port + '/';
}
// 개발자 도구가 보는 것(CDP)으로 HAR 을 만듦. 재검증된 조회는 브라우저가 받은 상태(304)와 캐시의 본문이 함께 적힘
async function recordLikeDevtools(page, steps) {
  const cdp = await page.context().newCDPSession(page);
  const seen = new Map();
  const at = (id) => seen.get(id) || seen.set(id, {}).get(id);
  cdp.on('Network.requestWillBeSent', (e) => Object.assign(at(e.requestId), { request: e.request, type: e.type, wall: e.wallTime }));
  cdp.on('Network.responseReceived', (e) => { at(e.requestId).response = e.response; });
  cdp.on('Network.responseReceivedExtraInfo', (e) => { at(e.requestId).wire = e; });
  cdp.on('Network.loadingFinished', (e) => { at(e.requestId).body = cdp.send('Network.getResponseBody', { requestId: e.requestId }); });
  await cdp.send('Network.enable');
  await steps();
  await page.waitForTimeout(300);
  const entries = [];
  for (const r of seen.values()) {
    const body = await r.body;
    const headers = Object.entries(r.wire ? r.wire.headers : r.response.headers).map(([name, value]) => ({ name, value }));
    entries.push({ startedDateTime: new Date(r.wall * 1000).toISOString(), _resourceType: r.type.toLowerCase(), request: { method: r.request.method, url: r.request.url, headers: [] },
      response: { status: r.wire ? r.wire.statusCode : r.response.status, headers,
        content: Object.assign({ size: body.body.length, mimeType: r.response.mimeType, text: body.body }, body.base64Encoded ? { encoding: 'base64' } : {}) } });
  }
  return { log: { version: '1.2', entries } };
}
// 목록을 열어 새로 고치고 상태를 바꾸고, 둘째 주문을 고쳐 저장. 화면의 글과 그림 폭을 돌려줌
async function useOrders(page) {
  const look = () => page.evaluate(() => [Array.from(document.querySelectorAll('.row'), (r) => r.textContent), Array.from(document.images, (i) => i.naturalWidth),
    getComputedStyle(document.querySelector('.mark') || document.body).backgroundImage.slice(0, 3)]);
  const seen = [];
  const next = async (act) => { await act(); await page.waitForTimeout(400); seen.push(await look()); };
  await page.waitForSelector('.row img');
  seen.push(await look());
  await next(() => page.click('#again'));
  await next(() => page.selectOption('#state', 'open'));
  await next(() => page.selectOption('#state', 'all'));
  await next(async () => { await page.click('.row:nth-child(2) a'); await page.waitForSelector('form img'); });
  await next(() => page.click('form button'));
  return seen;
}

test('행마다 그림을 innerHTML 로 넣고 ETag 로 재검증하는 두 쪽 사이트: 개발자 도구 꼴 녹화부터 SKILL.md 의 명령대로 4, 5단계가 종료 0 이고, 새로 고침과 저장이 원본처럼 동작', async (t) => {
  if (!needBrowser(t)) return;
  const dir = workDir(t);
  const at = (name) => path.join(dir, name);
  for (const [name, text] of Object.entries(ORDER_SITE)) {
    fs.mkdirSync(path.dirname(at('site/' + name)), { recursive: true });
    fs.writeFileSync(at('site/' + name), text);
  }
  const browser = await openBrowser();
  t.after(() => browser.close());
  const live = await browser.newPage();
  let orig;
  const url = await liveServer(t);
  const har = await recordLikeDevtools(live, async () => {
    await live.goto(url + 'edit.html'); // 검사는 페이지마다 바로 엶
    await live.waitForSelector('form img');
    await live.goto(url);
    orig = await useOrders(live);
  });
  const states = har.log.entries.filter((e) => e.request.url.endsWith('?state=all')).map((e) => [e.response.status, e.response.content.text.length > 2]);
  assert.deepStrictEqual(states, [[200, true], [304, true], [304, true]]); // 이 꼴이 아니면 시험이 헛돎
  fs.writeFileSync(at('rec.har'), JSON.stringify(har));
  const m = node([path.join(here, 'har-to-mock.mjs'), at('rec.har'), '--out', at('mock.json'), '--api', 'api']);
  assert.strictEqual(m.status, 0, m.stderr);
  fs.writeFileSync(at('ledger.jsonl'), [1, 2, 3, 4].map((n) => JSON.stringify({ step: 0, item: 'A' + n, status: 'done', evidence: '시험' })).join('\n'));
  const b = node([BS, at('site'), '--entry', 'index.html', '--pages-auto', '--mock', at('mock.json'), '--out', at('out/o.html')]);
  assert.strictEqual(b.status, 0, b.stderr);
  const common = [CS, at('out/o.html'), '--browser', 'on', '--playwright', found.pw, '--chromium', found.cr, '--ready', '.row img', '--tmp', at('tmp')];
  for (const more of [['--json', at('out/check.json')], ['--compare-dir', at('site'), '--compare-serve', '--mock', at('mock.json'), '--clock', 'recorded', '--edit-probe', 'auto', '--perf',
    '--shots', at('out/shots'), '--json', at('out/compare.json')]]) {
    const c = node(common.concat(more));
    const br = JSON.parse(fs.readFileSync(more[more.length - 1], 'utf8')).browser;
    assert.deepStrictEqual([c.status, br.failed, br.missedFiles, br.consoleErrors], [0, [], 0, 0], c.stderr + JSON.stringify(br.lists));
  }
  const page = await browser.newPage();
  const errors = [];
  page.on('console', (x) => { if (x.type() === 'error') errors.push(x.text()); });
  await page.goto(pathToFileURL(at('out/o.html')).href);
  assert.deepStrictEqual(await useOrders(page), orig);
  assert.deepStrictEqual([orig[1][0], orig[1][1], errors], [['연필고치기', '지우개고치기'], [24, 24], []]);
  assert.match(orig[5][0][0], /저장했습니다/);
});

// ---------- 페이지를 옮기고 새로 고치는 녹화 ----------

// 두 페이지가 같은 조회를 부르고, 상세에서 승인하면 그 답이 바뀜. 실시간 연결 하나가 끝까지 열려 있음
const REVIEW_APP = (api) => `new EventSource('/api/events');
fetch('${api}').then((r) => r.json().then((o) => { document.getElementById('row').textContent = o.state + ' ' + r.status + ' ' + r.statusText; document.body.className = 'ok'; }));
document.getElementById('approve').onclick = () => fetch('/api/approve', { method: 'POST' }).then((r) => r.text().then(() => { document.getElementById('said').textContent = r.status + ' ' + r.statusText; }));
`;
const review = (title, script, to) => '<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + title + '</title><link rel="stylesheet" href="a.css"></head><body><h1>' + title +
  '</h1><p id="row"></p><p id="said"></p><button id="approve">승인</button><a href="' + to + '">옮김</a><script src="' + script + '"></script></body></html>\n';
const REVIEW_SITE = { 'index.html': review('목록', 'a.js', 'b.html'), 'b.html': review('상세', 'b.js', 'index.html'), 'a.css': 'h1 { color: #234567; }\n',
  'a.js': REVIEW_APP('/api/list'), 'b.js': REVIEW_APP('/api/item') };
async function reviewServer(t) {
  let state = '대기';
  const server = http.createServer((req, res) => {
    const file = REVIEW_SITE[req.url.slice(1) || 'index.html'];
    if (file) { res.writeHead(200, { 'content-type': TYPES[path.extname(req.url)] || TYPES['.html'] }); res.end(file); return; }
    if (req.url === '/api/events') { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('data: 1\n\n'); return; }
    if (req.url === '/api/approve') { state = '승인됨'; res.writeHead(202, 'Approved now', { 'content-type': 'application/json' }); res.end('{}'); return; }
    if (!/^\/api\//.test(req.url)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ state }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  return 'http://127.0.0.1:' + server.address().port + '/';
}
// 목록을 보고 상세로 옮겨 승인한 뒤 새로 고침. 화면마다의 글을 돌려줌
async function useReview(page) {
  const seen = [];
  const look = async () => { await page.waitForSelector('body.ok'); await page.waitForTimeout(200); seen.push(await page.evaluate(() => document.title + ' ' + document.getElementById('row').textContent)); };
  await look();
  await page.click('a');
  await page.waitForFunction(() => document.title === '상세');
  await look();
  await page.click('#approve');
  await page.waitForFunction(() => document.getElementById('said').textContent);
  await page.waitForTimeout(500); // 녹화가 본문을 받아 적을 틈. 안내대로 화면이 다 뜬 뒤 옮김
  seen.push(await page.evaluate(() => document.getElementById('said').textContent));
  return seen;
}
// 개발자 도구의 기본 녹화: 마지막 문서부터만 남고, 문서 번호는 붙인 뒤로 이어짐
function lastDocumentOnly(har) {
  const from = har.log.entries.map((e) => /^text\/html/.test(e.request.headers.find((h) => h.name.toLowerCase() === 'accept').value)).lastIndexOf(true);
  return { log: { creator: { name: 'WebInspector', version: '537.36' }, pages: [{ id: 'page_3', title: har.log.entries[from].request.url }],
    entries: har.log.entries.slice(from).map((e) => Object.assign({}, e, { pageref: 'page_3' })) } };
}

test('페이지를 옮기고 승인하고 새로 고친 녹화: playwright recordHar 는 모자란 곳 없이 첫 화면부터 원본과 같고, 뒤만 남은 녹화는 응답 표와 비교 보고가 모자란 것을 알림', async (t) => {
  if (!needBrowser(t)) return;
  const dir = workDir(t);
  const at = (name) => path.join(dir, name);
  fs.mkdirSync(at('site'));
  Object.entries(REVIEW_SITE).forEach(([name, text]) => fs.writeFileSync(at('site/' + name), text));
  const browser = await openBrowser();
  t.after(() => browser.close());
  const ctx = await browser.newContext({ recordHar: { path: at('rec.har'), content: 'embed' } });
  const live = await ctx.newPage();
  await ctx.newPage(); // 요청 없는 빈 탭
  await live.goto(await reviewServer(t));
  const orig = await useReview(live);
  assert.deepStrictEqual(orig, ['목록 대기 200 OK', '상세 대기 200 OK', '202 Approved now']);
  await live.reload();
  await live.waitForSelector('body.ok');
  await ctx.close();
  fs.writeFileSync(at('tail.har'), JSON.stringify(lastDocumentOnly(JSON.parse(fs.readFileSync(at('rec.har'), 'utf8')))));
  const make = (name) => {
    const m = node([path.join(here, 'har-to-mock.mjs'), at(name + '.har'), '--out', at(name + '.json'), '--api', 'api']);
    assert.strictEqual(m.status, 0, m.stderr);
    const b = node([BS, at('site'), '--entry', 'index.html', '--pages-auto', '--mock', at(name + '.json'), '--out', at(name + '.html')]);
    assert.strictEqual(b.status, 0, b.stderr);
    const c = node([CS, at(name + '.html'), '--browser', 'on', '--playwright', found.pw, '--chromium', found.cr, '--compare-dir', at('site'), '--compare-serve', '--mock', at(name + '.json'),
      '--clock', 'recorded', '--json', at(name + '-compare.json')]);
    return { m, made: JSON.parse(m.stdout.trim().split('\n').pop()), c, report: JSON.parse(fs.readFileSync(at(name + '-compare.json'), 'utf8')) };
  };
  const good = make('rec');
  assert.deepStrictEqual([good.made.recording.gaps, good.made.bodyMissing.count, good.made.eventStreams.count], [[], 0, 3], good.m.stderr);
  assert.deepStrictEqual(good.made.recording.documents.map((d) => [d.path, d.api]), [['/', 1], ['/b.html', 2], ['/b.html', 1]]);
  assert.doesNotMatch(good.m.stderr, /경고/);
  assert.deepStrictEqual([good.c.status, good.report.recording.gaps, good.report.recording.pagesNotRecorded, good.report.browser.failed], [0, [], [], []], good.c.stderr);
  const page = await browser.newPage();
  await page.goto(pathToFileURL(at('rec.html')).href);
  assert.deepStrictEqual(await useReview(page), orig);
  // 첫 화면이 승인 뒤 상태이고 목록의 답이 없는데, 원본 폴더판도 같은 응답 표로 답함. 모자란 녹화는 보고가 알림
  const bad = make('tail');
  assert.deepStrictEqual(bad.made.recording.gaps.map((g) => [g.kind, g.paths]), [['clearedLog', ['page_1', 'page_2']], ['startsLater', ['/']]]);
  assert.match(bad.m.stderr, /^경고 clearedLog 2건/m);
  assert.deepStrictEqual([bad.report.recording.gaps, bad.report.recording.pagesNotRecorded], [bad.made.recording.gaps, ['index.html']]);
  assert.match(bad.c.stderr, /^경고: 녹화가 모자람 clearedLog 2건: page_1, page_2$/m);
  assert.match(bad.c.stderr, /^경고: 녹화 때 열지 않은 페이지[^\n]* 1건: index\.html$/m);
});

// ---------- 서비스 워커를 거친 녹화 ----------

// 워커가 화면의 조회를 받아 서버에 다시 보내므로, playwright 는 같은 조회를 두 번 적음
const WORKER_SITE = {
  'index.html': '<!DOCTYPE html><html><head><meta charset="utf-8"><title>수</title></head><body><p id="n"></p><button id="add">더하기</button><script src="app.js"></script></body></html>\n',
  'app.js': `const load = () => fetch('/api/n').then((r) => r.json()).then((o) => { document.getElementById('n').textContent = o.n; });
document.getElementById('add').onclick = () => fetch('/api/add', { method: 'POST' }).then((r) => r.text()).then(load);
const claimed = () => new Promise((done) => { if (navigator.serviceWorker.controller) done(); else navigator.serviceWorker.oncontrollerchange = done; });
Promise.resolve().then(() => navigator.serviceWorker.register('/sw.js')).then(claimed).catch(() => {}).then(load);
`,
  'sw.js': `self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => { if (e.request.method === 'GET') e.respondWith(fetch(e.request)); });
`,
};
async function workerServer(t) {
  let n = 1;
  const server = http.createServer((req, res) => {
    const name = req.url.slice(1) || 'index.html';
    if (req.url === '/api/add') n += 1;
    const known = WORKER_SITE[name] || (/^api\//.test(name) && JSON.stringify({ n }));
    res.writeHead(known ? 200 : 404, { 'content-type': /^api\//.test(name) ? 'application/json' : TYPES[path.extname(name)] || 'text/plain' });
    res.end(known || '');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  return 'http://127.0.0.1:' + server.address().port + '/';
}
async function useCounter(page) {
  const seen = [];
  const look = async () => { await page.waitForFunction((n) => document.getElementById('n').textContent !== n, seen[seen.length - 1] || ''); await page.waitForTimeout(500); seen.push(await page.innerText('#n')); };
  await look();
  for (let i = 0; i < 2; i++) { await page.click('#add'); await look(); }
  return seen;
}

test('서비스 워커가 있는 앱의 playwright 녹화: 워커가 보낸 요청을 빼서, 단일 파일의 조회가 원본과 같은 차례로 답함', async (t) => {
  if (!needBrowser(t)) return;
  const dir = workDir(t);
  const at = (name) => path.join(dir, name);
  fs.mkdirSync(at('site'));
  Object.entries(WORKER_SITE).forEach(([name, text]) => fs.writeFileSync(at('site/' + name), text));
  const browser = await openBrowser();
  t.after(() => browser.close());
  const ctx = await browser.newContext({ recordHar: { path: at('rec.har'), content: 'embed' } });
  const live = await ctx.newPage();
  await live.goto(await workerServer(t));
  assert.deepStrictEqual(await useCounter(live), ['1', '2', '3']);
  await ctx.close();
  const m = node([path.join(here, 'har-to-mock.mjs'), at('rec.har'), '--out', at('mock.json'), '--api', 'api']);
  assert.strictEqual(m.status, 0, m.stderr);
  assert.ok(JSON.parse(m.stdout.trim().split('\n').pop()).skipped.serviceWorker >= 3, m.stdout);
  const b = node([BS, at('site'), '--entry', 'index.html', '--mock', at('mock.json'), '--out', at('sw.html')]);
  assert.strictEqual(b.status, 0, b.stderr);
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(pathToFileURL(at('sw.html')).href);
  assert.deepStrictEqual(await useCounter(page), ['1', '2', '3']);
});
