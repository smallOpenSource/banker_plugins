// browser-adapter.test.mjs: test I1, the server and the adapter in a real browser. Skips with the reason when no
// Chrome, Edge or Chromium is found.
import { strict as assert } from 'node:assert';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SKIP } from '../../../scripts/test-fixtures/persona-browser.mjs';
import { browserReason, keyEvent, openBrowser, removeProfile, withBrowser } from './lib/browser-adapter.mjs';
import { PfError, createRun } from './lib/run-state.mjs';
import { REFUSED_PORTS, listen, serve } from './lib/static-server.mjs';

const SAMPLE = fileURLToPath(new URL('../assets/sample/', import.meta.url));
const PHONE = { w: 390, h: 844, dpr: 2, mobile: true, touch: true };
const CLOCK = { startAt: '2026-03-02T01:00:00.000Z', timezone: 'Asia/Seoul' };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** Whether the process ends within 5 seconds. On Linux an ended one keeps its number until its new parent collects it. */
async function ended(pid) {
  for (const until = Date.now() + 5000; alive(pid) && Date.now() < until;) await new Promise((r) => setTimeout(r, 50));
  return !alive(pid);
}

test('keyEvent knows the named keys, letters and modifiers, and refuses anything else', () => {
  assert.deepEqual(keyEvent('Tab'), { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 0, text: undefined });
  assert.equal(keyEvent('Escape').windowsVirtualKeyCode, 27);
  assert.deepEqual(keyEvent('Shift+Tab').modifiers, 8);
  assert.deepEqual([keyEvent('a').text, keyEvent('Control+a').text, keyEvent('Space').text, keyEvent('Enter').text, keyEvent('+').text], ['a', undefined, ' ', '\r', '+']);
  for (const bad of ['Esc', 'Tabb', 'Hyper+a', '', 'toString']) assert.throws(() => keyEvent(bad), /처리하지 않는 키 이름/, bad);
});

test('a browser that broke down is told in words, with what helps on macOS; other errors stay as they are', () => {
  const crash = new Error('Target.createBrowserContext: the browser exited (SIGSEGV)');
  assert.match(browserReason(crash, 'darwin').message, /^브라우저가 뜨지 않았거나 도중에 죽음: Target\.createBrowserContext: the browser exited \(SIGSEGV\)\. macOS .*SSH.*chrome-headless-shell/);
  assert.match(browserReason(crash, 'linux').message, /\(SIGSEGV\)\. 다시 실행해도 같으면 CHROME/);
  assert.doesNotMatch(browserReason(new Error('browser did not start: /b (the browser did not run (ENOENT))'), 'darwin').message, /SSH/);
  assert.deepEqual([browserReason(crash) instanceof PfError, browserReason(crash).exitCode], [true, 2]);
  for (const e of [new Error('Page.navigate: no reply in 5 ms'), new PfError('the browser exited (1)')]) assert.equal(browserReason(e, 'darwin'), e);
});

// a stand-in that answers the first commands and then breaks down, as Chrome does on macOS over SSH
for (const [when, answers] of [['while it starts', 0], ['after it started', 1], ['with a page open', 5]]) {
  test(`pf.mjs preflight ends soon with the reason when the browser breaks down ${when}`, { skip: process.platform === 'win32' && 'POSIX only: the stand-in is a script' }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'pf-crash-')), exe = join(dir, 'browser');
    try {
      writeFileSync(`${exe}.mjs`, `import { createReadStream, writeSync } from 'node:fs';
let left = ${answers};
if (!left) process.kill(process.pid, 'SIGSEGV');
createReadStream(null, { fd: 3 }).on('data', (d) => { for (const text of String(d).split('\\0').filter(Boolean)) { if (!left--) process.kill(process.pid, 'SIGSEGV'); writeSync(4, JSON.stringify({ id: JSON.parse(text).id, result: { browserContextId: 'c', targetId: 't', sessionId: 's' } }) + '\\0'); } });
setInterval(() => {}, 1000);
`);
      writeFileSync(exe, `#!/bin/sh\nexec "${process.execPath}" "${exe}.mjs"\n`, { mode: 0o755 });
      const run = createRun({ mock: join(SAMPLE, 'mock-hash.html'), cwd: dir }), from = Date.now();
      const r = spawnSync(process.execPath, [fileURLToPath(new URL('./pf.mjs', import.meta.url)), 'preflight', '--run', run], { encoding: 'utf8', timeout: 60000, env: { ...process.env, CHROME: exe } });
      assert.deepEqual([r.status, r.signal], [2, null], r.stderr);
      assert.match(r.stderr, /^오류: 브라우저가 뜨지 않았거나 도중에 죽음: .*the browser exited \(SIGSEGV\)/);
      assert.ok(Date.now() - from < 20000, `took ${Date.now() - from} ms`);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}

describe('I1: pages of the adapter', { skip: SKIP }, () => {
  let browser;
  const servers = [], pages = [];
  const open = async (html, options) => {
    const server = await serve(typeof html === 'string' ? { html } : html), page = await browser.newPage({ url: server.url, ...options });
    servers.push(server); pages.push(page);
    page.still = await page.goto(server.url);
    page.url = server.url;
    return page;
  };
  before(async () => { browser = await openBrowser(); });
  after(async () => { await browser?.close(); for (const s of servers) await s.close(); });

  test('before the first step nothing is hovered, not even in the corner of the page', async () => {
    const page = await browser.newPage();
    await page.goto('data:text/html,<style>*{margin:0}</style><a id="a" style="display:block;width:300px;height:80px">a</a><script>let n = 0; onmouseover = onmousemove = () => { n++; };</script>');
    await page.settle();
    assert.deepEqual(await page.run(() => [document.querySelector('a:hover'), n]), [null, 0]);
    await page.close();
  });

  test('a copy button may write to the clipboard, as in a tab that is in front', async () => {
    const s = await serve({ html: '<!doctype html><title>-</title><button onclick="navigator.clipboard.writeText(\'a\').then(() => { document.title = \'ok\'; }, (e) => { document.title = e.name; })">a</button>' });
    const page = await browser.newPage({ url: s.url });
    try {
      await page.goto(s.url);
      await page.step({ do: 'click', selector: 'button' });
      assert.equal(await page.run(() => document.title), 'ok');
    } finally { await page.close(); await s.close(); }
  });

  test('Tab moves the focus, Shift+Tab moves it back, Escape and typing reach the page', async () => {
    const page = await open(`<button id="a">a</button><input id="b"><p id="log"></p>
      <script>addEventListener('keydown', (e) => { log.textContent += e.key + ' '; });</script>`);
    const focused = () => page.run(() => document.activeElement.id);
    await page.step({ do: 'press', value: 'Tab' });
    assert.equal(await focused(), 'a');
    await page.step({ do: 'press', value: 'Tab' });
    assert.equal(await focused(), 'b');
    await page.step({ do: 'press', value: 'x' });
    await page.step({ do: 'press', value: 'Escape' });
    await page.step({ do: 'press', value: 'Shift+Tab' });
    assert.equal(await focused(), 'a');
    assert.deepEqual(await page.run(() => [b.value, log.textContent]), ['x', 'Tab Tab x Escape Tab ']);
    await assert.rejects(page.step({ do: 'press', value: 'Esc' }), /처리하지 않는 키 이름/);
  });

  test('a phone page is narrow and gets touches, a desktop page gets none', async () => {
    const html = `<meta name="viewport" content="width=device-width"><button id="a">a</button><p id="log"></p>
      <script>for (const t of ['touchstart', 'click']) a.addEventListener(t, () => { log.textContent += t + ' '; });</script>`;
    const read = (page) => page.run(() => [innerWidth, devicePixelRatio, navigator.maxTouchPoints > 0, matchMedia('(pointer: coarse)').matches, matchMedia('(any-pointer: coarse)').matches, log.textContent.trim()]);
    const phone = await open(html, { viewport: PHONE }), desktop = await open(html);
    for (const page of [phone, desktop]) await page.step({ do: 'tap', selector: '#a' });
    assert.deepEqual(await read(phone), [390, 2, true, true, true, 'touchstart click']);
    assert.deepEqual(await read(desktop), [1440, 2, false, false, false, 'click']);
  });

  test('a mock that routes by path opens, goes on and is opened again at a deep path', async () => {
    const page = await open({ root: `${SAMPLE}mock-history`, start: 'path.html' }, { viewport: PHONE });
    const title = () => page.run(() => [location.pathname, document.querySelector('h1').textContent]);
    await page.step({ do: 'click', selector: 'button[data-go="visit-v1"]' });
    assert.deepEqual(await title(), ['/visit-v1', 'Alder Street depot']);
    await page.step({ do: 'goto', value: '/account' });
    assert.deepEqual(await title(), ['/account', 'Account']);
    assert.deepEqual(page.errors, []);
    assert.deepEqual(page.requests.filter((r) => r.blocked || r.status >= 400).map((r) => r.url), []);
    await assert.rejects(page.step({ do: 'goto', value: 'https://example.com/' }), /mock 밖의 주소/);
  });

  test('a hash step keeps the document, and fill, select, scroll and wait work', async () => {
    const page = await open(`<input id="t" value="old"><select id="s"><option value="1">하나</option><option value="2">둘</option></select><input id="d" type="date">
      <div style="height:3000px"></div><p id="late" hidden>late</p><script>window.kept = 1; let n = 0; oninput = () => n++; setTimeout(() => { late.hidden = false; }, 700);</script>`);
    await page.step({ do: 'goto', value: '#/x' });
    await page.step({ do: 'fill', selector: '#t', value: '새 값' });
    await page.step({ do: 'fill', selector: '#s', value: '둘' });
    await page.step({ do: 'fill', selector: '#d', value: '2026-03-02' });
    await page.step({ do: 'scroll', value: '500' });
    await page.step({ do: 'wait', selector: '#late' });
    assert.deepEqual(await page.run(() => [window.kept, location.hash, t.value, s.value, d.value, scrollY, n]), [1, '#/x', '새 값', '2', '2026-03-02', 500, 3]);
    await page.step({ do: 'fill', selector: '#t', value: '' });
    assert.equal(await page.run(() => t.value), '');
    await assert.rejects(page.step({ do: 'fill', selector: '#s', value: '셋' }), /선택 목록에 없는 값/);
    await assert.rejects(page.step({ do: 'scroll', value: '-1' }), /0 이상의 숫자/);
    await assert.rejects(page.step({ do: 'jump' }), /모르는 동작/);
  });

  test('an element that is missing, hidden, covered, disabled or not the only one is refused with the reason', { timeout: 300000 }, async () => {
    const page = await open(`<button id="ok">ok</button><button hidden id="hid">h</button><button disabled id="dis">d</button><i>1</i><i>2</i>
      <button id="under" style="position:absolute;top:100px;left:0">u</button><div id="cover" style="position:absolute;top:90px;left:0;width:200px;height:90px;background:red"></div>`);
    await page.step({ do: 'click', selector: '#ok' });
    const cases = { '#none': /요소가 없음/, '#hid': /보이지 않는/, '#dis': /사용할 수 없는/, i: /2개/, '#under': /가려짐: #cover/, '##': /잘못된 선택자/ };
    for (const [selector, why] of Object.entries(cases)) await assert.rejects(page.step({ do: 'click', selector }), why, selector);
  });

  test('an element under a bar that keeps its place is scrolled free and clicked', async () => {
    const page = await open(`<body style="margin:0;height:3000px"><button id="q" onclick="this.textContent = 'done'" style="position:absolute;top:870px;left:0;height:20px">q</button>
      <div style="position:fixed;bottom:0;left:0;width:100%;height:60px;background:#ccc"></div>`);
    await page.step({ do: 'click', selector: '#q' });
    assert.deepEqual(await page.run(() => [document.querySelector('#q').textContent, scrollY > 0]), ['done', true]);
  });

  test('an element outside the visible part of a scrolling box is brought in first, then clicked, tapped or hovered', async () => {
    const list = (css, tag = 'button') => `<body style="margin:0;height:600px"><main style="height:100%"><div id="box" style="${css}">${Array.from({ length: 20 }, (_, i) => `<${tag} id="b${i}" style="display:inline-block;width:100px;height:40px;margin:0">${i}</${tag}>`).join('')}</div></main>
      <script>for (const t of ['click', 'mouseover']) document.addEventListener(t, (e) => { document.title += ' ' + t + ':' + (e.target.id || e.target.localName); });</script>`;
    const cases = { down: list('width:100px;height:150px;overflow-y:auto'), across: list('width:300px;height:60px;overflow-x:auto;white-space:nowrap'), component: list('width:100px;height:150px;overflow-y:auto', 'x-row').replace('<script>', "<script>customElements.define('x-row', class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: 'open' }).innerHTML = '<slot></slot>'; } });") };
    for (const [name, html] of Object.entries(cases)) {
      for (const [view, act, told] of [[undefined, 'click', /(^| )click:b15$/], [PHONE, 'tap', /(^| )click:b15$/], [undefined, 'hover', /(^| )mouseover:b15$/]]) {
        const page = await open(html, view && { viewport: view });
        await page.step({ do: act, selector: '#b15' });
        assert.match(await page.run(() => document.title), told, `${name} ${act}`);
      }
      // one that can be seen is used where it is
      const page = await open(html);
      await page.step({ do: 'click', selector: '#b1' });
      assert.deepEqual(await page.run(() => [/(^| )click:b1$/.test(document.title), box.scrollTop + box.scrollLeft]), [true, 0], name);
    }
  });

  test('a wide row in a narrow box is clicked, not the box around it', async () => {
    const page = await open('<div id="box" style="width:300px;overflow-x:auto"><p id="row" style="width:900px;height:40px" onclick="document.title = \'row\'">row</p></div>');
    await page.step({ do: 'click', selector: '#row' });
    assert.equal(await page.run(() => document.title), 'row');
  });

  test('a click that would land on the parent is refused', { timeout: 300000 }, async () => {
    const page = await open(`<body><div id="around"><button id="off" style="pointer-events:none">a</button></div><div id="shut" style="height:0;overflow:hidden"><button id="in">b</button></div>
      <script>document.addEventListener('click', () => { document.title = 'clicked'; });</script>`);
    await assert.rejects(page.step({ do: 'click', selector: '#off' }), /가려짐: #around: #off/);
    await assert.rejects(page.step({ do: 'click', selector: '#in' }), /가려짐: .*: #in/);
    assert.equal(await page.run(() => document.title), '');
  });

  test('a value that the field does not take is refused and leaves the field alone', async () => {
    const page = await open(`<input id="n" type="number" value="7"><input id="d" type="date"><input id="t" type="time"><input id="c" type="color"><input id="r" type="range"><p id="log"></p><script>oninput = (e) => { log.textContent += e.target.id; }</script>`);
    for (const [id, value] of [['n', 'abc'], ['n', '12abc'], ['d', '2026/01/02'], ['t', '25:00'], ['c', 'red'], ['r', 'far']]) await assert.rejects(page.step({ do: 'fill', selector: `#${id}`, value }), /입력란이 받지 않는 값: #/, `${id} ${value}`);
    assert.deepEqual(await page.run(() => [document.querySelector('#n').value, document.querySelector('#log').textContent]), ['7', '']);
    for (const [id, value] of [['n', '-1.5'], ['d', '2026-01-02'], ['t', '10:00'], ['c', '#FF0000'], ['r', '20'], ['n', '']]) await page.step({ do: 'fill', selector: `#${id}`, value });
    assert.deepEqual(await page.run(() => [...document.querySelectorAll('input')].map((i) => i.value)), ['', '2026-01-02', '10:00', '#ff0000', '20']);
  });

  test('a mock may use the names of the browser for its own things', async () => {
    const own = { none: '', classes: 'class Node{} class Element{} class Map{} class Set{} const CSS = {}, MutationObserver = 0, performance = 0; let scrollY = 5, innerHeight = 1;', vars: 'var { Map, Set, Search } = { Map: () => 1 }; var Node = function () {}, Element = 1, CSS = 2, Math = 3, Object = 4, getComputedStyle = 5;' };
    for (const [name, code] of Object.entries(own)) {
      const page = await open(`<script>${code}</script><body style="height:3000px"><button data-a="1" onclick="this.textContent = 'done'" style="margin-top:2000px">go</button><input id="d" type="date">`);
      await page.step({ do: 'click', selector: 'button' });
      await page.step({ do: 'fill', selector: '#d', value: '2026-01-02' });
      assert.deepEqual(await page.run(() => [...document.querySelectorAll('button, input')].map((el) => [__pf.selectorOf(el), __pf.nameOf(el), __pf.valueOf(el)])), [['button[data-a="1"]', 'done', null], ['#d', '', '2026-01-02']], name);
    }
  });

  test('a connection that is not made is tried again, and one that never is ends with the reason', { timeout: 120000 }, async () => {
    // the port of a connection refuses others, and no other program can take it
    const hub = await serve({ html: '' });
    servers.push(hub);
    let held;
    do {
      held?.destroy();
      held = connect({ host: '127.0.0.1', port: hub.port });
      await new Promise((r) => held.once('connect', r));
    } while (REFUSED_PORTS.has(held.localPort));
    const port = held.localPort, url = `http://127.0.0.1:${port}/`;
    const page = await browser.newPage({ url });
    await assert.rejects(page.goto(url), /화면을 열지 못함: net::ERR_CONNECTION_REFUSED/);
    const late = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end('<p id="p">late</p>'); }), other = await browser.newPage({ url });
    const take = () => late.listen(port, '127.0.0.1');
    late.on('error', () => setTimeout(take, 20)); // a connection of another program had the free port for a moment
    const timer = setTimeout(() => { held.once('close', take); held.resetAndDestroy(); }, 300);
    try {
      await other.goto(url);
      assert.deepEqual([await other.run(() => document.querySelector('#p').textContent), other.errors, other.requests.filter((r) => r.url === url).map((r) => r.status)], ['late', [], [200]]);
    } finally { clearTimeout(timer); late.close(); late.closeAllConnections(); }
  });

  test('two pages of one address do not share storage', async () => {
    const page = await open('<script>localStorage.setItem("n", Number(localStorage.getItem("n")) + 1); document.write(localStorage.getItem("n"))</script>');
    const other = await browser.newPage();
    await other.goto(page.url);
    assert.equal(await other.run(() => document.body.textContent), '1');
    await other.goto(page.url);
    assert.equal(await other.run(() => document.body.textContent), '2');
  });

  test('clock and random numbers are fixed by the settings and only by them', async () => {
    const html = `<p id="p"></p><script>p.textContent = [Date.now(), new Date().toISOString(), new Date().getHours(), new Date(5).getTime(), new Date() instanceof Date, typeof Date(), Math.random(), crypto.randomUUID(), crypto.getRandomValues(new Uint8Array(4))].join()</script>`;
    const read = async (options) => (await open(html, options)).run(() => p.textContent);
    const a = await read({ clock: CLOCK, seed: 'one' });
    assert.match(a, /^1772413200000,2026-03-02T01:00:00\.000Z,10,5,true,string,0\.\d+,/);
    assert.equal(await read({ clock: CLOCK, seed: 'one' }), a);
    assert.notEqual(await read({ clock: CLOCK, seed: 'two' }), a);
    assert.notEqual(await read({}), await read({}));
  });

  test('the other ways to ask for the time give the fixed clock too', async () => {
    const page = await open('<p>a</p>', { clock: CLOCK });
    const read = () => page.run(() => {
      const f = new Intl.DateTimeFormat('en-GB', { dateStyle: 'short', timeStyle: 'medium' }), join = (parts) => parts.map((x) => x.value).join('');
      return { now: [f.format(), f.format(undefined), join(f.formatToParts()), new Date().toLocaleString('en-GB')], given: [f.format(0), join(f.formatToParts(0)), [0].map(f.format)[0]],
        temporal: window.Temporal ? [Temporal.Now.instant().toString(), Temporal.Now.zonedDateTimeISO('UTC').toString(), Temporal.Now.plainDateTimeISO().toString(), Temporal.Now.plainDateISO().toString(), Temporal.Now.plainTimeISO().toString()] : null };
    });
    const { now, given, temporal } = await read();
    assert.deepEqual([...new Set(now)], ['02/03/2026, 10:00:00']);
    assert.deepEqual([...new Set(given)], ['01/01/1970, 09:00:00']);
    if (temporal) assert.deepEqual(temporal, ['2026-03-02T01:00:00Z', '2026-03-02T01:00:00+00:00[UTC]', '2026-03-02T10:00:00', '2026-03-02', '10:00:00']);
  });

  test('settle waits for late work, ends animations and says when a page never rests', async () => {
    const calm = await open(`<style>@keyframes m { from { opacity: 0 } to { opacity: .5 } } #a { animation: m 60s forwards }</style><p id="a">a</p><p id="b"></p>
      <script>let n = 0; const go = () => { b.textContent = ++n; if (n < 8) setTimeout(go, 60); }; go();</script>`);
    assert.equal(calm.still, true);
    assert.deepEqual(await calm.run(() => [getComputedStyle(a).opacity, b.textContent]), ['0.5', '8']);
    assert.equal(calm.unrest, '');
    const busy = await open('<p id="b"></p><script>setInterval(() => { b.textContent = performance.now(); }, 20)</script>');
    assert.deepEqual([busy.still, busy.unrest], [false, '화면이 계속 바뀌고 있거나 PC 가 바쁨']);
  });

  test('time in which the page gets no processor is no rest, and does not count against an answer', { timeout: 120000 }, async () => {
    // between two looks of settle the page has 200 ms in which none of its timers runs, until `done`
    const stalls = "const c = new MessageChannel(); c.port1.onmessage = () => { for (const t = performance.now() + 200; performance.now() < t;); if (!done()) c.port2.postMessage(0); }; c.port2.postMessage(0);";
    const drawing = await open(`<p id="b"></p><script>let n = 0; const done = () => n > 7, go = () => { b.textContent = ++n; if (n < 8) setTimeout(go, 60); }; go(); ${stalls}</script>`);
    assert.deepEqual([drawing.still, await drawing.run(() => b.textContent)], [true, '8']);
    const service = createServer((req, res) => {
      if (req.url === '/late') setTimeout(() => res.end('답'), 2300);
      else { res.setHeader('content-type', 'text/html'); res.end(`<p id="a">-</p><script>const done = () => a.textContent !== '-'; fetch('/late').then((r) => r.text()).then((t) => { a.textContent = t; }); ${stalls}</script>`); }
    });
    await listen(service);
    const url = `http://127.0.0.1:${service.address().port}/`, page = await browser.newPage({ url });
    try {
      assert.equal(await page.goto(url), true);
      assert.equal(await page.run(() => a.textContent), '답');
    } finally { await page.close(); service.closeAllConnections(); service.close(); }
  });

  test('settle ends at its limit by the clock on the wall, and then does not say that the page is complete', { timeout: 120000 }, async () => {
    // the page gets no processor for 200 ms between two looks, for ever: what is counted grows far slower than the time
    const page = await open(`<p>x</p><script>const c = new MessageChannel(); c.port1.onmessage = () => { for (const t = performance.now() + 200; performance.now() < t;); c.port2.postMessage(0); };
      new Worker(URL.createObjectURL(new Blob(['']))); c.port2.postMessage(0);</script>`);
    const t = Date.now(), still = await page.settle(1500);
    assert.ok(Date.now() - t < 20000, `took ${Date.now() - t} ms`);
    assert.deepEqual([page.still, still, page.unrest], [false, false, '요청한 답을 아직 기다리는 중']);
  });

  test('a page that is busy for longer than settle waits opens all the same, as on a slow computer', { timeout: 120000 }, async () => {
    const page = await open(`<p id="p">a</p><script>
      const drawing = setInterval(() => { p.textContent += '.'; }, 20), wait = (ms) => { for (const end = Date.now() + ms; Date.now() < end;); };
      setTimeout(() => { clearInterval(drawing); wait(13000); p.textContent = 'ready'; }, 600);
    </script>`);
    assert.equal(await page.run(() => p.textContent), 'ready');
  });

  test('settle waits for the answer to a request that is on its way, and not for one that never comes', { timeout: 120000 }, async () => {
    const html = `<p id="a">-</p><p id="b">-</p><script>
      fetch('/late').then((r) => r.text()).then((t) => { a.textContent = t; });
      const x = new XMLHttpRequest(); x.onload = () => { b.textContent = x.responseText; }; x.open('GET', '/later'); x.send();
      fetch('/refused');</script>`;
    const service = createServer((req, res) => {
      const wait = { '/late': 700, '/later': 1100 }[req.url];
      if (wait) setTimeout(() => res.end('답'), wait);
      else if (req.url === '/refused') res.destroy();
      else if (req.url !== '/never') { res.setHeader('content-type', 'text/html'); res.end({ '/quiet': "<p>x</p><script>fetch('/never')</script>", '/again': "<p>x</p><script>const again = () => fetch('/refused').catch(() => setTimeout(again, 20)); again();</script>" }[req.url] ?? html); }
    });
    await listen(service);
    const url = `http://127.0.0.1:${service.address().port}/`, page = await browser.newPage({ url });
    try {
      await page.goto(url);
      assert.deepEqual(await page.run(() => ['a', 'b'].map((id) => document.getElementById(id).textContent)), ['답', '답']);
      assert.ok(page.errors.some((e) => /Failed to fetch/.test(e)), 'a request that nobody looks after is still an error');
      const t = Date.now();
      await page.goto(`${url}quiet`);
      assert.ok(Date.now() - t < 10000);
      await page.goto(`${url}again`);
      assert.equal(await page.settle(60000), true, 'a page that asks without a pause, and shows nothing, is at rest');
    } finally { await page.close(); service.closeAllConnections(); service.close(); }
  });
  test('requests to other addresses are stopped, and only when offline', async () => {
    let hits = 0;
    const outside = await serve({ html: '<p>outside</p>' });
    servers.push(outside);
    const html = `<a id="go" href="${outside.url}away">go</a><p id="p">start</p><script>fetch('${outside.url}', { mode: 'no-cors' }).then(() => { p.textContent = 'reached'; }, () => { p.textContent = 'stopped'; })</script>`;
    const page = await open(html);
    await page.step({ do: 'click', selector: '#go' });
    assert.deepEqual(await page.run(() => [p.textContent, location.href]), ['stopped', page.url]);
    assert.deepEqual(page.requests.filter((r) => r.blocked).map((r) => r.url), [outside.url, `${outside.url}away`]);
    await withBrowser(async (online) => {
      const free = await online.newPage(), server = await serve({ html });
      servers.push(server);
      await free.goto(server.url);
      hits = await free.run(() => p.textContent);
    }, { offline: false });
    assert.equal(hits, 'reached');
  });

  test('another service of this PC is reached by no window, web socket or worker', async () => {
    const hits = [], service = createServer((req, res) => { hits.push(req.url); res.end('x'); });
    service.on('upgrade', (req, socket) => { hits.push(req.url); socket.destroy(); });
    await listen(service);
    const at = `127.0.0.1:${service.address().port}`;
    const html = `<button id="a" onclick="window.open('http://${at}/window')">a</button><script>new WebSocket('ws://${at}/socket'); new Worker(URL.createObjectURL(new Blob(["new WebSocket('ws://${at}/worker')"])))</script>`;
    try {
      const page = await open(html);
      await page.step({ do: 'click', selector: '#a' });
      await page.step({ do: 'wait', value: '1500' });
      assert.deepEqual([hits, page.windows], [[], [`http://${at}/window`]]);
      // the same page in a browser that may go out reaches the service in all three ways
      await withBrowser(async (online) => {
        const free = await online.newPage({ url: page.url });
        await free.goto(page.url);
        await free.step({ do: 'click', selector: '#a' });
        await free.step({ do: 'wait', value: '1500' });
      }, { offline: false });
      assert.deepEqual(hits.filter((u) => u !== '/favicon.ico').sort(), ['/socket', '/window', '/worker']);
    } finally { service.close(); service.closeAllConnections(); }
  });

  test('errors, dialogs and new windows are recorded and do not stop the page', async () => {
    const page = await open(`<button id="a" onclick="p.textContent = confirm('지울까요'); window.open('/other')">a</button><p id="p"></p><img src="/lost.png"><script>console.error('one', 2); null.x</script>`);
    await page.step({ do: 'click', selector: '#a' });
    assert.equal(await page.run(() => p.textContent), 'true');
    assert.deepEqual(page.dialogs, [{ type: 'confirm', message: '지울까요' }]);
    assert.deepEqual(page.windows, ['/other']);
    assert.equal(page.errors.length, 3);
    for (const part of [/^one 2$/, /TypeError/, /404.*\/lost\.png$/]) assert.ok(page.errors.some((e) => part.test(e)), `${part} in ${page.errors}`);
  });
});

describe('the browser leaves nothing behind', { skip: SKIP }, () => {
  // Windows does not remove a folder that is the current folder of a running program
  const lock = async (dir, ms) => {
    const p = spawn(process.execPath, ['-e', `console.log('in'); setTimeout(() => {}, ${ms})`], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    await new Promise((r) => p.stdout.once('data', r));
    return p;
  };
  const temp = (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'pf-close-')), names = ['TEMP', 'TMP', 'TMPDIR'], was = names.map((n) => process.env[n]);
    for (const n of names) process.env[n] = dir;
    t.after(() => { names.forEach((n, i) => { if (was[i] === undefined) delete process.env[n]; else process.env[n] = was[i]; }); removeProfile(dir); });
    return dir;
  };
  test('after many starts, some of them ended by an error', { timeout: 300000 }, async (t) => {
    const dir = temp(t);
    for (let i = 0; i < 8; i++) {
      const run = withBrowser(async (b) => { await (await b.newPage()).goto('data:text/html,<p>a'); if (i % 2) throw new Error('forced'); });
      if (i % 2) await assert.rejects(run, /forced/); else await run;
      assert.deepEqual(readdirSync(dir).filter((n) => n.startsWith('pgg-chrome-')), [], `start ${i + 1}`);
    }
  });
  test('when a process holds the profile for longer than the browser runs', { timeout: 60000 }, async () => {
    const b = await openBrowser();
    await lock(b.profile, 6000);
    await b.close();
    assert.deepEqual([alive(b.pid), existsSync(b.profile)], [false, false]);
  });
  test('a profile that cannot be removed is named', { skip: process.platform !== 'win32' && 'only Windows locks a folder in use' }, async (t) => {
    const dir = mkdtempSync(join(temp(t), 'held-')), holder = await lock(dir, 60000), said = [];
    const write = process.stderr.write;
    process.stderr.write = (s) => { said.push(s); return true; };
    try { removeProfile(dir, 300); } finally { process.stderr.write = write; }
    assert.deepEqual([said, existsSync(dir)], [[`브라우저의 임시 폴더를 지우지 못함: ${dir}\n`], true]);
    holder.kill();
    await new Promise((r) => holder.once('exit', r));
    removeProfile(dir);
    assert.deepEqual([said.length, existsSync(dir)], [1, false]);
  });
  test('after a normal run and after an error', async () => {
    for (const fail of [false, true]) {
      let pid, profile;
      const run = withBrowser(async (b) => {
        ({ pid, profile } = b);
        assert.deepEqual([alive(pid), existsSync(profile)], [true, true]);
        await b.newPage();
        if (fail) throw new Error('forced');
      });
      if (fail) await assert.rejects(run, /forced/); else await run;
      assert.deepEqual([alive(pid), existsSync(profile)], [false, false], `fail: ${fail}`);
    }
  });
  // Windows cannot send these to a process; there the next test covers the same clean-up. A signal that comes while the
  // page works and one that comes while the browser is still starting.
  for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
    test(`after ${sig}, exit ${code}`, { skip: process.platform === 'win32' && 'POSIX only', timeout: 60000 }, async () => {
      const adapter = JSON.stringify(new URL('./lib/browser-adapter.mjs', import.meta.url).href);
      for (const when of ['starting', 'running']) {
        const dir = mkdtempSync(join(process.platform === 'linux' ? '/tmp' : tmpdir(), 'pf-signal-')), work = `const { withBrowser } = await import(${adapter}); await withBrowser(async (b) => { await b.newPage(); console.log('ready'); await new Promise((r) => setTimeout(r, 60000)); });`;
        const p = spawn(process.execPath, ['--input-type=module', '-e', work], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, TMPDIR: dir } }), over = new Promise((r) => p.once('exit', (...how) => r(how)));
        let out = '';
        p.stdout.on('data', (d) => { out += d; });
        while (when === 'running' ? !out.includes('\n') : !readdirSync(dir).some((n) => n.startsWith('pgg-chrome-'))) await new Promise((r) => setTimeout(r, 5));
        p.kill(sig);
        assert.deepEqual(await over, [code, null], when);
        const left = () => spawnSync('ps', ['-A', '-o', 'args'], { encoding: 'utf8', maxBuffer: 1e8 }).stdout.includes(`user-data-dir=${dir}`);
        for (const until = Date.now() + 5000; left() && Date.now() < until;) await new Promise((r) => setTimeout(r, 50));
        assert.deepEqual([left(), readdirSync(dir)], [false, []], `${when}: a process of the browser, or a folder, is left`);
        rmSync(dir, { recursive: true });
      }
    });
  }
  test('after a program that ends without closing it', async () => {
    const adapter = new URL('./lib/browser-adapter.mjs', import.meta.url).href;
    const code = `const { openBrowser } = await import(${JSON.stringify(adapter)}); const b = await openBrowser(); await b.newPage(); console.log(b.pid + ' ' + b.profile); setTimeout(() => { throw new Error('forced'); }, 0);`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
    assert.match(r.stderr, /forced/);
    const [, pid, profile] = /^(\d+) (.+)$/m.exec(r.stdout);
    assert.deepEqual([await ended(Number(pid)), existsSync(profile.trim())], [true, false]);
  });
});
