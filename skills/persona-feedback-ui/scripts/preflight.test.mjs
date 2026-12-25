// preflight.test.mjs: test M and the cases of plan chapter 8 in a real browser, and the reading of the source without one.
// Browser tests skip with the reason when no Chrome, Edge or Chromium is found.
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SKIP } from '../../../scripts/test-fixtures/persona-browser.mjs';
import { writePagedMock } from '../../../scripts/test-fixtures/persona-paged.mjs';
import { withBrowser } from './lib/browser-adapter.mjs';
import { replay } from './lib/capture.mjs';
import { readSource, sameInFrame, traceTexts } from './lib/preflight.mjs';
import { PfError, createRun, nextPhase, readJson, readRun, sha256, writeJson } from './lib/run-state.mjs';
import { checkRun } from './lib/schema.mjs';
import { listen, serve } from './lib/static-server.mjs';
import { main } from './pf.mjs';
import { fixtureDir, writeBase64Mock, writeBundledMock, writeJsxMock } from './test-fixtures.mjs';

const SAMPLE = fileURLToPath(new URL('../assets/sample/', import.meta.url));
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/></svg>';

// ---------- without a browser ----------

test('texts are looked for in the source that a person can edit', () => {
  const dir = fixtureDir();
  try {
    const of = (html, texts, scripts) => { const { editability, samples, traced } = traceTexts(texts, readSource(html, scripts)); return [editability, traced.length, samples.length]; };
    const texts = ['물품 목록', '연필', '공책', '가위', '담기 0'];
    const bundle = readFileSync(writeBundledMock(dir), 'utf8'), base64 = readFileSync(writeBase64Mock(dir), 'utf8');
    assert.deepEqual(of(bundle, texts), ['bundled', 0, 5]);
    assert.deepEqual(of(base64, texts), ['opaque', 0, 5]);
    assert.deepEqual(of(readFileSync(writeJsxMock(dir), 'utf8'), texts), ['source', 5, 5]);
    // a packed library beside readable code does not matter, and packed code in a file of the folder does
    const packed = `var a=${'function(e,t){return e=>t(e)},'.repeat(400)}0;`;
    assert.equal(of(`<h1>물품 목록</h1><script>${packed}</script><script>const T = ['\\uC5F0\\uD544', '공책'];</script>`, texts.slice(0, 3))[0], 'source');
    assert.equal(of('<div id="root"></div>', texts, [{ file: 'app.js', text: `${packed.slice(0, -2)}["물품 목록","연필"]` }])[0], 'bundled');
    assert.deepEqual(of('<canvas></canvas>', []), ['opaque', 0, 0]);
    // what only packed or encoded code holds is counted, but not a word that the data holds too, nor a word in a picture
    const hidden = (html, data) => traceTexts(texts, readSource(html), null, data).hidden;
    for (const html of [bundle, base64]) assert.deepEqual(hidden(html), ['물품 목록', '연필', '공책', '가위', '담기']);
    assert.deepEqual(hidden(`<h1>물품 목록</h1><script>${packed.slice(0, -2)}["물품 목록","연필","공책"]</script>`, '["공책"]'), ['연필']);
    assert.deepEqual(hidden(`<img src="data:image/png;base64,${Buffer.concat([Buffer.from([0x89, 0xff]), Buffer.from('연필'.repeat(40))]).toString('base64')}">`), []);
    // the document that later steps change has to hold the texts too
    const js = "draw('물품 목록', '연필');", source = readSource('<main></main>', [{ file: 'a.js', text: js }]), made = (address) => traceTexts(texts.slice(0, 2), source, readSource(`<script>s.src = '${address}';</script>`)).editability;
    assert.deepEqual([made(`data:text/javascript;charset=utf-8,${js.replaceAll("'", '%27')}`), made(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`)], ['source', 'opaque']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a picture of many megabytes in the page or in its code does not stop the reading', () => {
  const picture = `data:image/png;base64,${'iVBO'.repeat(6e6)}`, read = (body) => { const s = readSource(body, []); return [s.encoded.length, traceTexts(['첫째 화면'], s).editability]; };
  assert.deepEqual(read(`<img src="${picture}"><script>const p = "${picture}"; draw('첫째 화면');</script>`), [0, 'source']);
  assert.deepEqual(read(`<img src="${picture}"><script>const p = "${picture}"; draw();</script>`), [0, 'opaque']);
});

test('the words of a date that code writes are not texts of the packed code, others are', () => {
  const packed = `var a=${'function(e,t){return e=>t(e)},'.repeat(400)}["January","Mar","Tuesday","Sat","PM","März","Dienstag","Closed","Marmalade"];`;
  const hidden = (texts, html = '') => traceTexts(texts, readSource(`${html}<script>${packed}</script>`)).hidden;
  assert.deepEqual(hidden(['Tuesday, January 5', 'Sat Mar 7, 3 PM', 'Closed', 'Marmalade']), ['Closed', 'Marmalade']);
  assert.deepEqual(hidden(['Dienstag, 3. März'], '<html lang="de">'), []);
  for (const html of ['', '<html lang="ko">', '<html lang="not a language">']) assert.deepEqual(hidden(['Dienstag, 3. März'], html), ['Dienstag', 'März']);
});

test('facts are read from code and not from comments or other text', () => {
  const s = readSource(`<head></head><script type="module">\nlocalStorage.a = 1; document.title = 'x'; if (document.title == 'y') {}\nnew URL('b', location.href); Math.random();\n</script>
    <script>// Date.now() top.location = 'x' document.cookie\nhistory.pushState({}, '', '#/a'); open('b.html');</script><a href="c.html#x">c</a><a href="https://example.com/">d</a>`);
  assert.deepEqual([s.headCount, s.scriptKinds, s.storage, s.titleWrites, s.usesClock, s.usesRandom, s.busts, s.hashHistory, s.pages, s.urlFromLocation],
    [1, ['module', 'js'], ['localStorage'], 1, false, true, false, true, ['c.html#x', 'b.html'], ['3행']]);
  assert.equal(readSource("<script>if (top !== self) top.location = self.location;</script>").busts, true);
  const busts = (js) => readSource(`<script>${js}</script>`).busts;
  for (const js of ["top.location.href='x'", "window.top.location = 'x'", "if (a) self.parent.location.replace('x')", "window.parent.parent.location='x'"]) assert.equal(busts(js), true, js);
  for (const js of ["row.parent.location = '서울'", "a.b?.top.location.href = 1", "$top.location = 1", 'if (top.location == 1) {}']) assert.equal(busts(js), false, js);
  assert.deepEqual([readSource('<script>if (window.top !== window.self) hide();</script>').checksFrame, readSource('<script>const top = self.name;</script>').checksFrame], [true, false]);
});

test('letters written as character references count as written, and only with their meaning', () => {
  const texts = ['Paramètres', 'Sécurité', 'Zurück', '한글'], letters = { '&egrave;': 'è', '&eacute;': 'é', '&uumlck': 'ück', '&#54620;': '한' };
  const of = (html, known) => { const { editability, traced } = traceTexts(texts, readSource(html, [], known)); return [editability, traced.length]; };
  const mock = `<h1>Param&egrave;tres</h1><b onclick="m.innerHTML = 'S&amp;eacute;curit&amp;eacute;'">Zur&uumlck</b><script src="data:text/javascript;charset=utf-8,m.innerHTML = '&%2354620;글'"></script>`;
  assert.deepEqual(of(mock, letters), ['source', 4]);
  assert.deepEqual(of(mock), ['opaque', 0]);
  assert.deepEqual(of(mock, { ...letters, '&eacute;': 'e' }), ['source', 3]);
});

test('a call that logs in at a server is told from the mock opening something of its own', () => {
  const calls = (js) => readSource(`<script>${js}</script>`).serverLogin;
  for (const js of ["fetch('/login')", "axios.post('/api/session', x)", "r.open('POST', '/login')", 'r.open( "get", base + "/auth")']) assert.equal(calls(js), true, js);
  for (const js of ["modal.open('login-help')", "open('signin')", "tabs.open('post', 'news'); go('login')", "dialog.open(name, 'login')"]) assert.equal(calls(js), false, js);
});

test('a page of a single-mockup file that opens in a new window is seen in the blocks of its pages, and not in its runtime or in an outside link', () => {
  const block = (text) => text.replaceAll('<', '\uE000\uE002'), file = (html, js = '') => `<!DOCTYPE html><html><head><script data-role="mock-runtime">window.open('x.html')</script><script type="application/json" id="mock-config">{}</script>`
    + `<script type="text/x-mock-file" data-path="a.js" data-enc="text">${block(js)}</script><script type="text/x-mock-page" data-path="a.html">${block(html)}</script><script>__mock.boot()</script>`;
  const opens = (...args) => readSource(file(...args)).newWindow;
  assert.deepEqual([opens('<a href="b.html" target="_blank">나</a>'), opens('<form action="b.html" target="other"></form>'), opens('', "go.onclick = () => window.open('b.html?id=1');")], [true, true, true]);
  assert.deepEqual([opens('<a href="b.html">나</a>'), opens('<a href="b.html" target="_self">나</a>'), opens('<a href="https://a.example/" target="_blank">밖</a>', "window.open('https://a.example/'); dialog.open('b');")], [false, false, false]);
  assert.equal(readSource('<a href="b.html" target="_blank">나</a>').newWindow, false, 'another mock says so by itself');
});

test('a failure of the browser is not called a difference; one of the mock is tried twice and kept as the reason', async () => {
  const run = { viewports: [{ id: 'desktop' }] }, attempt = async (fail) => {
    let pages = 0;
    const page = { errors: [], goto: async () => { pages++; throw fail(pages); }, run: async () => true, close: async () => {} };
    return [await sameInFrame({ newPage: async () => page }, run, { url: 'u', alone: 'a', place: {}, screen: [], moving: new Set() }), pages];
  };
  await assert.rejects(attempt(() => new Error('Page.navigate: no reply in 5 ms')), /no reply/);
  assert.deepEqual(await attempt((n) => new PfError(`${n}번째`)), [{ same: false, reason: '2번째' }, 2]);
});

test('unknown arguments and a folder without a run end with a message and code 2', async () => {
  const pf = async (...args) => { let err = ''; const code = await main(['preflight', ...args], { cwd: tmpdir(), stdout: { write() {} }, stderr: { write: (s) => { err += s; } } }); return [code, err]; };
  for (const [args, message] of [[['--nope'], /모르는 인자: --nope/], [['extra'], /모르는 인자: extra/], [[], /실행 폴더가 아님/]]) {
    const [code, err] = await pf(...args);
    assert.equal(code, 2);
    assert.match(err, message);
  }
});

// ---------- in a browser ----------

describe('preflight', { skip: SKIP, concurrency: 3, timeout: 900000 }, () => {
  let root, n = 0;
  before(() => { root = mkdtempSync(join(tmpdir(), 'pf-preflight-')); });
  after(() => rmSync(root, { recursive: true, force: true }));

  const pf = async (runDir) => {
    let out = '', err = '';
    const code = await main(['preflight', '--run', runDir], { stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } } });
    return { code, out, err, runDir, report: existsSync(join(runDir, 'preflight.json')) ? readJson(join(runDir, 'preflight.json')) : null };
  };
  /** Runs preflight on a mock: a path, or the files of a new folder. */
  const check = async (mock, viewport) => {
    let path = mock;
    if (typeof mock === 'object') {
      const dir = join(root, `mock${n++}`);
      for (const [name, text] of Object.entries(mock)) { mkdirSync(dirname(join(dir, name)), { recursive: true }); writeFileSync(join(dir, name), text); }
      path = join(dir, Object.keys(mock)[0]);
    }
    return pf(createRun({ mock: path, cwd: root, viewport }));
  };
  const codes = (r) => r.report.limits.map((l) => l.code);
  const base = (r) => readFileSync(join(r.runDir, 'base.html'), 'utf8');
  const isSupported = (r, verdict, limits) => {
    assert.deepEqual([r.report?.verdict, r.report && codes(r), r.code], [verdict, limits, 0], r.err);
    assert.deepEqual(checkRun(r.runDir), []);
    const { base: made, phases, imageFormat } = readRun(r.runDir);
    assert.equal(imageFormat, 'webp');
    for (const f of ['base.html', 'out/mock.html']) assert.equal(sha256(readFileSync(join(r.runDir, f))), made.sha256);
    assert.equal(phases.prepare.status, 'done');
  };
  const isRefused = (r, code) => {
    assert.deepEqual([r.report?.verdict, r.report?.limits[0]?.code, r.code], ['unsupported', code, 1], r.err || r.out);
    assert.match(r.err, new RegExp(r.report.limits[0].message.slice(0, 12).replace(/[<>()]/g, '.')));
    for (const f of ['base.html', 'out/mock.html']) assert.equal(existsSync(join(r.runDir, f)), false, f);
    // nothing after this step can start, so checkpoint 1 is not reached
    assert.deepEqual([nextPhase(r.runDir).name, readRun(r.runDir).phases.prepare.status, readRun(r.runDir).checkpoints.length, readRun(r.runDir).base], ['prepare', 'failed', 0, null]);
  };
  const page = (body, head = '') => `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>예</title>${head}</head><body>${body}</body></html>`;
  /** Three screens drawn again at every click. */
  const SCREENS = `<nav><button data-to="a">가나다</button><button data-to="b">라마바</button></nav><main id="m"></main><script>
    const m = document.getElementById('m'), draw = (to) => { m.innerHTML = to === 'b' ? '<h1>둘째 화면</h1>' : '<h1>첫째 화면</h1><p>본문 글자</p>'; };
    for (const b of document.querySelectorAll('[data-to]')) b.onclick = () => draw(b.dataset.to); draw('a');</script>`;

  test('M: a minified bundle and a base64 page stop before checkpoint 1', async () => {
    const dir = fixtureDir();
    try {
      isRefused(await check(writeBundledMock(dir)), 'bundled');
      isRefused(await check(writeBase64Mock(dir)), 'opaque');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('a background picture of many megabytes in a file beside the mock is put in, and the screens can be compared', async () => {
    const big = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><!--${'x'.repeat(9e6)}--><rect width="20" height="20"/></svg>`;
    const r = await check({ 'a.html': page('<div class="hero"><h1>첫째 화면</h1></div><p>본문 글자</p>', '<style>.hero{height:200px;background:url(big.svg) center/cover}</style>'), 'big.svg': big });
    isSupported(r, 'supported', []);
    assert.ok(base(r).includes(Buffer.from(big).toString('base64')));
  });

  test('JSX that is compiled in the browser goes on with limits', async () => {
    const dir = fixtureDir();
    try {
      const r = await check(writeJsxMock(dir));
      isSupported(r, 'limited', ['jsx']);
      assert.deepEqual(r.report.scriptKinds.sort(), ['js', 'jsx']);
      assert.deepEqual(r.report.external.map((e) => `${e.ref} ${e.result}`), ['view.js inlined', 'jsx.js inlined']);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  // every state of the samples, by the steps that lead to it
  const go = (selector) => ({ do: 'click', selector, value: '' }), type = (selector, value) => ({ do: 'fill', selector, value });
  const SAMPLES = [
    ['mock-hash.html', undefined, 'hash', [], [[], ...['requests', 'rooms', 'files', 'notes', 'settings'].map((s) => [go(`a[href="#/${s}"]`)]), [go('a[href="#/requests"]'), go('#new-request')],
      [go('a[href="#/requests"]'), go('#new-request'), type('#req-name', '의자'), go('#req-send')], [{ do: 'goto', selector: '', value: '#/requests' }, go('#more')], [go('a[href="#/rooms"]'), go('button[data-open="room:가람/11시"]'), go('#layer .btn-main')],
      [go('a[href="#/files"]'), go('button[data-keep="f1"]'), go('a[href="#/notes"]')], [go('button[data-open="task:t1"]'), { do: 'press', selector: '', value: 'Tab' }]], []],
    ['mock-consumer.html', undefined, 'none', [], [[], [go('button[data-course="c1"]')], [go('button[data-course="c1"]'), go('button[data-page="info"]'), type('#name', '가'), type('#birth', '19500101'), go('button[data-do="info"]'), go('input[value="카드"]'), go('button[data-do="pay"]'), go('main button[data-page="mine"]'), go('button[data-cancel="0"]')]], []],
    ['mock-history/index.html', { w: 390, h: 844 }, 'history-hash', [], [[], [go('button[data-go="visit-v1"]')], [go('button[data-go="visit-v1"]'), go('button[data-go="report-v1"]'), type('#minutes', '5'), go('form button.wide')], [go('a[data-go="account"]'), go('[data-offline]')]], []],
    ['mock-history/path.html', { w: 390, h: 844 }, 'history-path', ['path-routing'], [[], [go('button[data-go="visit-v1"]')], [go('button[data-filter="Sent"]')]], ['S01:s1']],
  ];
  for (const [file, viewport, routing, limits, states, mismatched] of SAMPLES) {
    test(`sample ${file}: judged, and every state replays without the network and without other files`, async () => {
      const mock = join(SAMPLE, file), before = sha256(readFileSync(mock)), r = await check(mock, viewport);
      isSupported(r, limits.length ? 'limited' : 'supported', limits);
      assert.deepEqual([r.report.routing, r.report.editability, r.report.editabilityEvidence.markerSurvivedRerender, r.report.srcdocParity.start], [routing, 'source', true, true]);
      assert.equal(readRun(r.runDir).base.byteIdentical, r.report.external.length === 0);

      writeJson(join(r.runDir, 'screen-plan.json'), { schemaVersion: 1, groups: [{ id: 'g', name: 'g', screens: ['S01'] }],
        screens: [{ id: 'S01', title: 't', route: '', scope: 'screen', viewport: readRun(r.runDir).viewports[0].id, priority: 1, tasks: ['t'], observed: [], cautions: [],
          states: states.map((steps, i) => ({ key: `s${i}`, caption: 'c', steps, ready: null, clip: null })) }] });
      writeJson(join(r.runDir, 'coverage.json'), { schemaVersion: 1, unpressed: [], notReached: [] });
      const kept = base(r), again = await pf(r.runDir);
      assert.equal(again.code, 0, again.err);
      assert.deepEqual([r.out, again.out].map((out) => /화면 계획의 상태 (\d+)개를 모두 재생함\n판정: /.exec(out)?.[1]), [undefined, String(states.length)]);
      assert.deepEqual(again.report.srcdocParity, { start: true, mismatchedStates: mismatched });
      assert.equal(base(r), kept);
      assert.deepEqual([readRun(r.runDir).phases.scout.status, nextPhase(r.runDir).name, checkRun(r.runDir)], ['done', 'current', []]);
      assert.match((await pf(r.runDir)).out, /건너뜀/);

      const server = await serve({ html: base(r) }), run = readRun(r.runDir);
      try {
        await withBrowser(async (browser) => {
          for (const steps of states) {
            const p = await browser.newPage({ viewport: run.viewports[0], clock: run.clock, seed: run.randomSeed });
            await replay(p, { url: server.url, steps });
            // the browser itself asks for /favicon.ico
            assert.deepEqual([p.requests.map((q) => new URL(q.url).pathname).filter((path) => !/^\/(favicon\.ico)?$/.test(path)), p.errors], [[], []]);
          }
        });
      } finally { await server.close(); }
      assert.equal(sha256(readFileSync(mock)), before);
    });
  }

  test('no head, tags inside strings, storage by property, deferred scripts, a picture of a later screen', async () => {
    const r = await check({ 'a.html': `<!doctype html><link rel="stylesheet" href="css/a.css"><script defer src="late.js"></script><h1>첫째 화면</h1><p id="p"></p><button id="b">다음 화면</button>
      <script>localStorage.foo = 1; window.text = '<head></head>' + "<\\/script>"; document.getElementById('b').onclick = () => { document.querySelector('h1').innerHTML = '둘째 화면<img src="img/late.svg">'; };</script>`,
    'css/a.css': 'h1{color:red;background:url(../img/bg.svg)}', 'late.js': 'document.getElementById("p").textContent = localStorage.foo + text + "</script>";', 'img/bg.svg': SVG, 'img/late.svg': SVG });
    isSupported(r, 'supported', []);
    assert.equal(r.report.headCount, 0);
    assert.deepEqual(r.report.external.map((e) => `${e.kind} ${e.ref} ${e.result}`).sort(), ['css css/a.css inlined', 'img img/bg.svg inlined', 'img img/late.svg inlined', 'js late.js inlined']);
    const server = await serve({ html: base(r) });
    try {
      await withBrowser(async (browser) => { const p = await browser.newPage(); await p.goto(server.url); assert.equal(await p.run(() => document.getElementById('p').textContent), '1<head></head></script></script>'); });
    } finally { await server.close(); }
  });

  test('modules, also one that imports back, run from one file', async () => {
    const r = await check({ 'a.html': page(`${SCREENS}<p id="p"></p><script type="module" src="main.js"></script>`), 'main.js': "import { a } from './lib/a.js'; document.getElementById('p').textContent = a();",
      'lib/a.js': "import { b } from './b.js'; export const word = '모듈 글자'; export const a = () => b();", 'lib/b.js': "import { word } from './a.js'; export const b = () => `<b>${word}</b> 100%`;" });
    isSupported(r, 'limited', ['module']);
    assert.deepEqual(r.report.external.map((e) => `${e.kind} ${e.ref} ${e.result}`), ['module main.js inlined', 'module lib/a.js inlined', 'module lib/b.js inlined']);
  });

  test('requests for data keep their failed screen and are reported', async () => {
    const r = await check({ 'a.html': page(`${SCREENS}<p id="p">읽는 중</p><script>fetch('data.json').then((x) => x.json()).then((x) => { p.textContent = x.text; }, () => { p.textContent = '읽지 못함'; });</script>`), 'data.json': '{"text":"읽음"}' });
    isSupported(r, 'limited', ['fetch']);
    assert.deepEqual(r.report.external, [{ kind: 'fetch', ref: 'data.json', result: 'blocked' }]);
  });

  test('data that fills most of a screen does not make the source unreadable; a bundle, a base64 page and texts that only the data holds stay refused', async () => {
    const names = ['김하늘', '이바다', '박나무', '최구름', '정이슬', '한겨울', '오가을', '유봄'], data = { 'd.json': JSON.stringify({ names, html: '<h2>받은 제목</h2><p>받은 본문</p>' }) };
    const call = (then, or = '') => `<script>fetch('d.json').then((x) => x.json()).then((d) => { ${then} }, () => { ${or} });</script>`;
    const r = await check({ 'a.html': page(`${SCREENS}<ul id="l"></ul>${call("l.innerHTML = d.names.map((n) => `<li>${n}</li>`).join('');", "l.textContent = '읽지 못함';")}`), ...data });
    isSupported(r, 'limited', ['fetch']);
    assert.deepEqual([r.report.editability, r.report.editabilityEvidence.markerSurvivedRerender], ['source', true]);
    // the first look that the later steps get is empty: then the texts with the data decide
    isSupported(await check({ 'a.html': page(`<main id="m"></main>${call("m.innerHTML = '<h1>주문 목록</h1><p>오늘 주문</p>' + d.names[0];")}`), ...data }), 'limited', ['fetch']);
    const empty = await check({ 'a.html': page(`<main id="m"></main>${call('m.innerHTML = d.html;')}`), ...data });
    isRefused(empty, 'opaque');
    assert.match(empty.err, /데이터로 받는 문구도 HTML 안에 적어야 함/);
    const dir = fixtureDir();
    try {
      for (const [write, code] of [[writeBundledMock, 'bundled'], [writeBase64Mock, 'opaque']]) isRefused(await check({ 'a.html': readFileSync(write(dir), 'utf8').replace('<body>', `<body>${call('window.data = d;')}`), ...data }), code);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('a bundle or a base64 page that waits for data is refused, whatever its HTML shows meanwhile; a packed library beside data is not', async () => {
    const dir = fixtureDir(), read = (write) => readFileSync(write(dir), 'utf8'), wait = "fetch('d.json').then((x) => x.json()).then(() => {";
    const change = (html, ...pairs) => pairs.reduce((all, [from, to]) => { assert.ok(all.includes(from), from); return all.replace(from, () => to); }, html), root = '<div id="root"></div>';
    try {
      const bundle = change(read(writeBundledMock), ['n(1)})();', `${wait}n(1)})})();`]), base64 = change(read(writeBase64Mock), ['document.open();', `${wait}document.open();`], ['document.close();', 'document.close();});'], ['<body>', '<body><p>불러오는 중</p>']);
      const loading = change(bundle, [root, '<div id="root"><p>불러오는 중</p></div>']), shell = change(bundle, [root, `<header><h1>물품 관리</h1><nav><a href="#/a">물품</a><a href="#/b">주문</a></nav></header>${root}`]);
      for (const [html, code] of [[loading, 'bundled'], [shell, 'bundled'], [base64, 'opaque']]) isRefused(await check({ 'a.html': html, 'd.json': '{"v":1}' }), code);
    } finally { rmSync(dir, { recursive: true, force: true }); }
    // names from the data, some of them also words of the library
    const words = ['Open', 'Closed', 'Pending', 'January', 'February'], names = ['김하늘', '이바다', '박나무', '최구름', '정이슬', '한겨울'], lib = `var lib=${'function(e,t){return e=>t(e)},'.repeat(400)}${JSON.stringify(words)};`;
    const r = await check({ 'a.html': page(`<h1>주문 관리</h1><ul id="l"></ul><script src="lib.js"></script><script>fetch('d.json').then((x) => x.json()).then((d) => { l.innerHTML = d.map((n) => '<li>' + n + '</li>').join(''); }, () => { l.textContent = '읽지 못함'; });</script>`), 'lib.js': lib, 'd.json': JSON.stringify([...words, ...names]) });
    isSupported(r, 'limited', ['fetch']);
    assert.equal(r.report.editability, 'source');
  });

  test('dates that the mock writes with names of months do not make it a bundle; a bundle that shows such dates is still refused', async () => {
    // the names stand only in the packed library, and the data has numbers
    const names = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2026, i, 5)).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }));
    const library = `var lib=[${'function(e,t){return e=>t(e)},'.repeat(400)}0],names=${JSON.stringify([...names, 'Status', 'Date', 'Amount'])};`, day = "new Date(x.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })";
    const data = JSON.stringify(names.slice(0, 8).map((_, i) => ({ amount: i, date: `2026-${String(12 - i).padStart(2, '0')}-1${i}` })));
    const table = (rows) => `fetch('d.json').then((r) => r.json()).then((d) => { t.innerHTML = d.map((x) => '<tr><td>' + ${day} + '</td><td>' + x.amount + '</td></tr>').join('')${rows}; }, () => { t.textContent = 'No data'; });`;
    const r = await check({ 'a.html': page(`<h1>Sales overview</h1><p>Dashboard, Revenue, Recent orders, Status, Date, Amount</p><table id="t"></table><script src="lib.min.js"></script><script>${table('')}</script>`), 'lib.min.js': library, 'd.json': data });
    isSupported(r, 'limited', ['fetch']);
    assert.equal(r.report.editability, 'source');
    isRefused(await check({ 'a.html': page('<div id="t">Loading</div><script src="app.min.js"></script>'), 'app.min.js': `${library}var words=["Customers","Overview","Reports"];${table(" + '<tr><td>' + words.join('</td><td>') + '</td></tr>'")}`, 'd.json': data }), 'bundled');
  });

  test('a page whose letters are character references is source, also after it is drawn again; the same page as base64 is not', async () => {
    const body = `<nav><button id="x">Pr&eacute;f&eacute;rences</button><button id="y">S&#233;curit&#xe9;</button></nav><main id="m"><h1>Param&egrave;tres g&eacute;n&eacute;raux</h1></main>
      <script>x.onclick = () => { m.innerHTML = '<h1>Pr&eacute;nom</h1>'; }; y.onclick = () => { m.innerHTML = '<h2>T&eacute;l&eacute;phone</h2>'; };</script>`;
    const r = await check({ 'a.html': page(body) });
    isSupported(r, 'supported', []);
    const { samples, traced, markerSurvivedRerender } = r.report.editabilityEvidence;
    assert.deepEqual([samples, traced, markerSurvivedRerender], [5, 5, null], 'no text comes back here, so no mark can be tried');
    const again = await check({ 'a.html': page(body.replace(/<h1>Param.*?<\/h1>/, '').replace('</script>', ' x.click();</script>')) });
    isSupported(again, 'supported', []);
    assert.equal(again.report.editabilityEvidence.markerSurvivedRerender, true);
    // the visible text is only a copy again, this time written with a reference
    isRefused(await check({ 'a.html': page(`<h1 id="h">Pr&eacute;nom</h1><button id="x">Un</button><button id="y">Deux</button><script>const a = String.fromCharCode(${[...'Prénom'].map((c) => c.charCodeAt(0)).join()});
      x.onclick = () => { h.textContent = a; }; y.onclick = () => { h.textContent = 'Un'; };</script>`) }), 'opaque');
    isRefused(await check({ 'a.html': page(`<script>document.body.innerHTML = atob('${Buffer.from(body.repeat(3)).toString('base64')}');</script>`) }), 'opaque');
  });

  test('a service worker is a limit; another new error is still refused, with the place of its file', async () => {
    const worker = "<script>navigator.serviceWorker.register('sw.js')</script>", files = { 'sw.js': 'self.addEventListener("fetch", () => {});', 'a.css': 'h1{color:red}', 't.vtt': 'WEBVTT' }, css = '<link rel="stylesheet" href="a.css">';
    isSupported(await check({ 'a.html': page(`${SCREENS}${worker.replace(')<', ').catch(() => {})<')}`), ...files }), 'limited', ['service-worker']);
    isSupported(await check({ 'a.html': page(`${SCREENS}${worker}`, css), ...files }), 'limited', ['service-worker']);
    const track = '\n<video controls><track default src="t.vtt"></video>', other = await check({ 'a.html': page(`${SCREENS}${worker}${track}`, css), ...files });
    isRefused(other, 'inline-changed');
    assert.match(other.err, /화면은 같지만 새 오류가 생김: .*t\.vtt\. 이 오류를 내는 파일이나 코드\(4행\)를 뺀 뒤/);
  });

  test('a picture beside a module, a deferred script behind a module, a background attribute', async () => {
    const r = await check({ 'a.html': page(`${SCREENS}<p id="o">글자</p><img id="i"><script type="module" src="js/one.js"></script><script defer src="two.js"></script>`).replace('<body>', '<body background="bg.svg">'),
      'js/one.js': "window.order = '모듈'; i.src = new URL('./logo.svg', import.meta.url).href;", 'two.js': "o.textContent = (window.order ?? '없음') + ' \"다음\" & 끝'; var two = 1;", 'js/logo.svg': SVG, 'bg.svg': SVG });
    isSupported(r, 'limited', ['module']);
    const [original, made] = await bothPages(r, () => [o.textContent, i.naturalWidth, window.two, getComputedStyle(document.body).backgroundImage.slice(0, 4)]);
    assert.deepEqual([original, made], [['모듈 "다음" & 끝', 20, 1, 'url('], ['모듈 "다음" & 끝', 20, 1, 'url(']]);
  });

  test('what a frame or a comparison cannot show is a limit: canvas, inner frames, cookies, addresses, dead links', async () => {
    const r = await check({ 'a.html': page(`${SCREENS}<canvas></canvas><iframe srcdoc="<p>x</p>"></iframe><a href="gone.html">없는 곳</a><script>document.cookie = 'a=1';\nconst late = () => new URL('x', location.href);</script>`) });
    isSupported(r, 'limited', ['dead-link', 'closed-content', 'shared-storage', 'url-from-location']);
    assert.match(r.report.limits.at(-1).message, /: 4행$/);
  });

  test('files from the internet are put in, unused parts of a font are not', async () => {
    const face = (f, range) => `@font-face{font-family:F;src:url(${f}) format("woff2");unicode-range:${range}}`;
    const files = { '/lib.js': ['text/javascript', 'window.word = "받은 글자";'], '/f.css': ['text/css', `${face('/1.woff2', 'U+0-FFFFF')}${face('/2.woff2', 'U+100000')}h1{font-family:F}`], '/1.woff2': ['font/woff2', 'wOF2'], '/2.woff2': ['font/woff2', 'wOF2'] };
    const asked = [], net = createServer((q, s) => { asked.push(q.url); const f = files[q.url]; s.writeHead(f ? 200 : 404, { 'content-type': f?.[0] ?? 'text/plain', 'access-control-allow-origin': '*' }); s.end(f?.[1]); });
    await listen(net);
    try {
      const at = `http://127.0.0.1:${net.address().port}`;
      const r = await check({ 'a.html': page(`${SCREENS}<p id="p"></p><script src="${at}/lib.js"></script><script>p.textContent = word;</script>`, `<link rel="stylesheet" href="${at}/f.css"><link rel="icon" href="${at}/i.png">`) });
      isSupported(r, 'limited', ['internet-assets', 'web-font']);
      assert.match(r.out, /^인터넷에서 불러오는 파일이 있어 연결한 상태로 다시 열었음$/m);
      assert.deepEqual(r.report.external.map((e) => `${e.kind} ${e.ref.replace(at, '')} ${e.result}`).sort(), ['css /f.css inlined', 'font /1.woff2 inlined', 'js /lib.js inlined']);
      assert.doesNotMatch(base(r), /127\.0\.0\.1/);
      assert.ok(!asked.includes('/2.woff2'));
      // the same mock without the network: the library is missing, and that is said
      await new Promise((done) => { net.close(done); net.closeAllConnections(); });
      const cut = await check({ 'a.html': page(`${SCREENS}<script src="${at}/lib.js"></script>`) });
      isSupported(cut, 'limited', ['missing-asset']);
    } finally { net.close(); }
  });

  test('an address that never answers is cut off and named, and the examination goes on', async () => {
    const held = new Set(), net = createNetServer((s) => { held.add(s); s.on('error', () => {}); }); // takes the connection and says nothing, like a firewall that drops packets
    await listen(net);
    try {
      const at = `http://127.0.0.1:${net.address().port}`;
      const [font, script] = await Promise.all([check({ 'a.html': page(SCREENS, `<style>@font-face{font-family:F;src:url(${at}/f.woff2) format("woff2")}h1{font-family:F}</style>`) }),
        check({ 'a.html': page(SCREENS, `<script src="${at}/lib.js"></script>`) })].map(async (r) => { const from = Date.now(), done = await r; return { ...done, ms: Date.now() - from }; }));
      for (const [r, file, limits] of [[font, 'f.woff2', ['web-font', 'missing-asset']], [script, 'lib.js', ['missing-asset']]]) {
        isSupported(r, 'limited', limits);
        assert.ok(r.out.includes(`응답이 없는 주소를 끊고 다시 열었음: ${at}/${file}\n`), r.out);
        assert.ok(r.report.limits.at(-1).message.includes(`받지 못한 파일: ${at}/${file}`));
        assert.ok(r.ms < 120000, `took ${r.ms} ms`);
      }
    } finally { net.close(); for (const s of held) s.destroy(); }
  });

  test('without a font for Hangul the check stops with the command that installs one', { skip: process.platform !== 'linux' && 'Linux only: the other systems come with one' }, async () => {
    const dir = mkdtempSync(join(root, 'fonts-')), conf = join(dir, 'fonts.conf');
    // every font of this PC but those with Hangul
    writeFileSync(conf, `<?xml version="1.0"?><fontconfig><include ignore_missing="yes">/etc/fonts/fonts.conf</include><cachedir>${dir}/cache</cachedir><selectfont><rejectfont><pattern><patelt name="charset"><charset><int>0xac00</int></charset></patelt></pattern></rejectfont></selectfont></fontconfig>`);
    const runDir = createRun({ mock: join(SAMPLE, 'mock-hash.html'), cwd: dir }), env = { ...process.env, FONTCONFIG_FILE: conf }, pfOf = (over) => spawnSync(process.execPath, [fileURLToPath(new URL('./pf.mjs', import.meta.url)), 'preflight', '--run', runDir], { encoding: 'utf8', env: over, timeout: 200000 });
    const without = pfOf(env);
    assert.equal(without.status, 2, without.stdout + without.stderr);
    assert.match(without.stderr, /이 PC 에 한글 글꼴이 없어 화면의 한글이 네모나 빈칸으로 찍힘\(예: .+\)/);
    for (const command of ['dnf install -y google-noto-sans-cjk-ttc-fonts', 'apt-get install -y fonts-noto-cjk']) assert.ok(without.stderr.includes(command), command);
    // the same run goes on once there is one
    const { status, stdout, stderr } = pfOf(process.env);
    assert.deepEqual([status, stderr], [0, '']);
    assert.match(stdout, /판정: /);
  });

  test('refused: several pages, frame busting, a server login, two heads', async () => {
    isRefused(await check({ 'a.html': page(`${SCREENS}<a href="b.html">다른 화면</a>`), 'b.html': page('<p>b</p>') }), 'multipage');
    isRefused(await check({ 'a.html': page(`${SCREENS}<script>if (top !== self) top.location = self.location;</script>`) }), 'frame-busting');
    isRefused(await check({ 'a.html': page('<h1>업무 시작</h1><form action="/session" method="post"><label>비밀번호<input type="password"></label><button>들어가기</button></form>') }), 'login');
    isRefused(await check({ 'a.html': page(SCREENS).replace('<body>', '</head><head></head><body>') }), 'two-heads');
  });

  test('refused: another start screen inside a frame, a text that loses its mark, a file that stays outside', async () => {
    const framed = await check({ 'a.html': page(`${SCREENS}<script>if (window.top !== window.self) document.body.textContent = '';</script>`) });
    isRefused(framed, 'srcdoc');
    assert.deepEqual([framed.report.frameBusting, framed.report.srcdocParity.start], [true, false]);
    // the text of the page is only a copy, the screen comes from numbers
    const secret = [...'첫째 화면'].map((c) => c.codePointAt(0) + 1);
    isRefused(await check({ 'a.html': page(`<h1 id="h">첫째 화면</h1><button id="x">가나다</button><button id="y">라마바</button><script>const a = String.fromCodePoint(...${JSON.stringify(secret)}.map((c) => c - 1));
      x.onclick = () => { h.textContent = a; }; y.onclick = () => { h.textContent = '둘'; };</script>`) }), 'opaque');
    const left = await check({ 'a.html': page(`${SCREENS}<img id="i"><script>i.src = 'img/' + 'x' + '.svg';</script>`), 'img/x.svg': SVG });
    isRefused(left, 'asset-left');
    assert.match(left.report.limits[0].message, /\(img\/x\.svg: 이어 붙인 주소\)/);
    // a kind of file that is not put in: the page has no other file, and the error is still seen
    const silent = await check({ 'a.html': page(`${SCREENS}<video controls><track default src="t.vtt"></video>`), 't.vtt': 'WEBVTT' });
    isRefused(silent, 'inline-changed');
    assert.match(silent.report.limits[0].message, /t\.vtt/);
    const named = await check({ 'a.html': page(`${SCREENS}<img id="i">\n<script>const all = { x: 'my x.svg' };\ni.src = 'img/' + all.x;</script>`), 'img/my x.svg': SVG });
    isRefused(named, 'asset-left');
    assert.match(named.report.limits[0].message, /\(img\/my x\.svg: 4행\)/);
    assert.deepEqual(left.report.external, [{ kind: 'img', ref: 'img/x.svg', result: 'missing' }]);
  });

  test('a frame with another address is a limit; a start screen that goes to another address is refused', async () => {
    const net = createServer((q, s) => { s.writeHead(200, { 'content-type': 'text/html' }); s.end('<p>지도</p>'); });
    await listen(net);
    try {
      const at = `http://127.0.0.1:${net.address().port}`;
      isSupported(await check({ 'a.html': page(`${SCREENS}<iframe src="${at}/map"></iframe>`) }), 'limited', ['closed-content']);
      isRefused(await check({ 'a.html': page(`${SCREENS}<script>location.href = '${at}/login';</script>`) }), 'login');
      isRefused(await check({ 'a.html': page(SCREENS, `<meta http-equiv="refresh" content="0;url=${at}/login">`) }), 'login');
    } finally { net.close(); net.closeAllConnections(); }
  });

  test('a script file that draws the screens stays source, and its texts can be changed in base.html', async () => {
    const r = await check({ 'a.html': page('<main id="m"></main><script>const s = document.createElement("script"); s.src = "screens.js"; document.body.append(s);</script>'),
      'screens.js': `const m = document.getElementById('m'), draw = (to) => { m.innerHTML = (to === 'b' ? '<h1>둘째 화면</h1>' : '<h1>첫째 화면</h1><p>본문 글자</p>') + '<button id="x">가나다</button><button id="y">라마바</button>'; x.onclick = () => draw('b'); y.onclick = () => draw('a'); };\ndraw('a');` });
    isSupported(r, 'supported', []);
    assert.deepEqual([r.report.editability, r.report.editabilityEvidence.markerSurvivedRerender], ['source', true]);
    assert.match(base(r), /첫째 화면/);
  });

  /** What `read` finds in the page of a run, next to the same of the original mock: [original, base]. */
  const bothPages = async (r, read, steps = []) => {
    const mock = readRun(r.runDir).input.path, servers = [await serve({ root: dirname(mock), start: basename(mock) }), await serve({ html: base(r) })];
    try {
      return await withBrowser(async (browser) => {
        const found = [];
        for (const s of servers) { const p = await browser.newPage(); await replay(p, { url: s.url, steps }); found.push(await p.run(read)); await p.close(); }
        return found;
      });
    } finally { for (const s of servers) await s.close(); }
  };
  /** A drawing whose icon is colored by a rule and a gradient of the drawing itself. */
  const SPRITE = '<svg xmlns="http://www.w3.org/2000/svg"><style>.a{fill:url(#g)}</style><linearGradient id="g"><stop stop-color="#00f"/><stop offset="1" stop-color="#0f0"/></linearGradient><symbol id="home" viewBox="0 0 20 20"><rect class="a" width="20" height="20"/></symbol></svg>';

  test('icons from a drawing beside the mock stay visible: in HTML, drawn by a script, on a later screen', async () => {
    const icon = (address) => `<svg width="40" height="40"><use href="${address}"></use></svg>`;
    const r = await check({ 'a.html': page(`${icon('icons.svg#home')}${SCREENS}<p id="d"></p><script>for (const n of ['home']) d.innerHTML = \`${icon('icons.svg#${n}')}\`;</script><button onclick="d.innerHTML = '<svg width=40 height=40><use href=more.svg#home></use></svg>'">그림</button>`), 'icons.svg': SPRITE, 'more.svg': SPRITE });
    isSupported(r, 'supported', []);
    assert.deepEqual(r.report.external.map((e) => `${e.kind} ${e.ref} ${e.result}`), ['img icons.svg inlined', 'img more.svg inlined']);
    const sizes = () => [...document.querySelectorAll('use')].map((u) => u.getBoundingClientRect().width);
    assert.deepEqual(await bothPages(r, sizes), [[40, 40], [40, 40]]);
    assert.deepEqual(await bothPages(r, sizes, [go('body > button')]), [[40, 40], [40, 40]]);
    // the icon also keeps its colors: the picture is the same, and another one without the drawing
    const servers = [await serve({ root: dirname(readRun(r.runDir).input.path), start: 'a.html' }), await serve({ html: base(r) }), await serve({ html: base(r).replaceAll('#pf-', '#') })];
    try {
      await withBrowser(async (browser) => {
        const shots = [];
        for (const s of servers) { const p = await browser.newPage(); await p.goto(s.url); shots.push(sha256(await p.shot({ clip: { x: 0, y: 0, w: 100, h: 60 } }))); }
        assert.deepEqual([shots[1] === shots[0], shots[2] === shots[0]], [true, false]);
      });
    } finally { for (const s of servers) await s.close(); }
    // an address that is put together cannot be exchanged, and the lost icon is not kept quiet
    const lost = await check({ 'a.html': page(`${SCREENS}<p id="d"></p><script>const S = 'icons.svg', n = '#home'; d.innerHTML = \`${icon('${S}${n}')}\`;</script>`), 'icons.svg': SPRITE });
    isRefused(lost, 'asset-left');
    assert.match(lost.report.limits[0].message, /\(icons\.svg: \d+행\)/);
  });

  test('a picture in a frame is in the page; the frame does not show the mock itself', async () => {
    const r = await check({ 'a.html': page(`${SCREENS}<iframe src="doc.svg"></iframe>`), 'doc.svg': SVG });
    isSupported(r, 'limited', ['closed-content']);
    assert.deepEqual(r.report.external, [{ kind: 'img', ref: 'doc.svg', result: 'inlined' }]);
    assert.match(base(r), /<iframe src="data:image\/svg/);
    isRefused(await check({ 'a.html': page(`${SCREENS}<iframe id="f"></iframe><script>f.src = 'do' + 'c.svg';</script>`), 'doc.svg': SVG }), 'asset-left');
  });

  test('imports with and without a condition keep their order', async () => {
    const theme = (tag) => `${tag}{color:rgb(1,2,3);border-radius:9px;box-shadow:0 0 9px red}`, cases = [['h2', '@import "reset.css";\n@import "h2.css" screen;', true], ['h3', '@import "reset.css";@import url("h3.css") layer(t);', true],
      ['h4', '@layer t, r;@import "h4.css" layer(r) supports(display:grid);@import "h4-reset.css" layer(t);', true], ['h5', '@import "reset.css";@import "h5.css" print;', false]];
    const r = await check({ 'a.html': page(SCREENS + cases.map(([tag]) => `<${tag}>제목 글자</${tag}>`).join(''), cases.map(([, css]) => `<style>${css}</style>`).join('')), 'reset.css': 'body{margin:0}', 'h4-reset.css': 'h4{color:red}',
      ...Object.fromEntries(cases.map(([tag]) => [`${tag}.css`, theme(tag)])) });
    isSupported(r, 'supported', []);
    const [original, made] = await bothPages(r, () => ['h2', 'h3', 'h4', 'h5'].map((tag) => { const c = getComputedStyle(document.querySelector(tag)); return `${c.color} ${c.borderRadius} ${c.boxShadow}`; }));
    assert.deepEqual(made, original);
    assert.deepEqual(made.map((s) => /^rgb\(1, 2, 3\) 9px rgb/.test(s)), cases.map(([, , applies]) => applies));
  });

  test('a shadow or a corner that is lost is seen, also when the mock asks for data', async () => {
    const mock = (more) => ({ 'a.html': page(`${SCREENS}<button onclick="theme.href = 'dark.css'">어둡게</button>${more}`, '<link id="theme" rel="stylesheet" href="light.css">'), 'light.css': 'h1{margin:0}', 'dark.css': 'h1{margin:0;border-radius:9px;box-shadow:0 0 9px red}', 'd.json': '{"text":"읽음"}' });
    isRefused(await check(mock('')), 'inline-changed');
    const call = `<p id="p">읽는 중</p><script>fetch('d.json').then((x) => x.json()).then((x) => { p.textContent = x.text; }, () => { p.textContent = '읽지 못함'; });</script>`;
    isRefused(await check(mock(call)), 'inline-changed');
    // the text that only the original gets is no difference
    const { 'dark.css': none, ...files } = mock(call);
    isSupported(await check({ ...files, 'a.html': files['a.html'].replace("theme.href = 'dark.css'", '') }), 'limited', ['fetch']);
  });

  test('a login that the mock does itself is allowed, and one that leaves the page is not', async () => {
    const login = (form) => ({ 'a.html': page(`<main id="m"><h1>업무 시작</h1><form action="/login" ${form}><input type="password" required minlength="8"><button>들어가기</button></form></main>`) });
    isSupported(await check(login(`onsubmit="event.preventDefault();m.innerHTML='<h1>첫 화면</h1><p>업무 목록</p>'"`)), 'supported', []);
    isRefused(await check(login('onsubmit="window.sent = true"')), 'login');
    isRefused(await check({ 'a.html': login('')['a.html'].replace('/login', 'https://example.com/login') }), 'login');
    const help = (js) => check({ 'a.html': page(`<main id="m"><h1>업무 시작</h1><form onsubmit="event.preventDefault();m.innerHTML='<h1>첫 화면</h1>'"><input type="password"><button>들어가기</button></form><button id="h">도움말</button></main><script>const modal = { open() {} }; h.onclick = () => { ${js} };</script>`) });
    isSupported(await help("modal.open('login-help');"), 'supported', []);
    isRefused(await help("const r = new XMLHttpRequest(); r.open('POST', '/login'); r.send();"), 'login');
  });

  test('a worker beside the mock runs from the page', async () => {
    const r = await check({ 'a.html': page(`${SCREENS}<p id="o">기다림</p><script>const w = new Worker('w.js'); w.onmessage = (e) => { o.textContent = e.data; };</script>`), 'w.js': 'postMessage("일꾼 글자")' });
    isSupported(r, 'supported', []);
    assert.deepEqual(r.report.external, [{ kind: 'js', ref: 'w.js', result: 'inlined' }]);
    assert.deepEqual(await bothPages(r, async () => { for (let i = 0; i < 40 && document.getElementById('o').textContent === '기다림'; i++) await new Promise((done) => setTimeout(done, 50)); return document.getElementById('o').textContent; }), ['일꾼 글자', '일꾼 글자']);
    isSupported(await check({ 'a.html': page(`${SCREENS}<script>new Worker('gone.js');</script>`) }), 'limited', ['missing-asset']);
  });

  test('the first message of a slow worker belongs to the first screen: it is no change by itself', async () => {
    const r = await check({ 'a.html': page(`${SCREENS}<p id="o">기다림</p><script>new Worker('w.js').onmessage = (e) => { o.textContent = e.data; };</script>`), 'w.js': 'for (const end = Date.now() + 900; Date.now() < end;); postMessage("일꾼 글자")' });
    isSupported(r, 'supported', []);
    // one that never speaks holds nothing up for long
    const from = Date.now(), mute = await check({ 'a.html': page(`${SCREENS}<script>new Worker('w.js');</script>`), 'w.js': 'onmessage = () => {};' });
    isSupported(mute, 'supported', []);
    assert.ok(Date.now() - from < 90000, `took ${Date.now() - from} ms`);
  });

  test('a link by the own file name is said', async () => {
    const r = await check({ 'a.html': page(`${SCREENS}<a href="a.html#x">같은 문서</a>`) });
    isSupported(r, 'limited', ['own-name']);
    assert.match(r.report.limits[0].message, /a\.html/);
  });

  test('a file of single-mockup: every page is reached and looks the same inside a frame, and no web server is asked for', async () => {
    const r = await check(writePagedMock(mkdtempSync(join(root, 'paged-'))));
    isSupported(r, 'supported', []);
    assert.equal(r.report.routing, 'none');
    const states = [[], [go('#more')], [go('#first'), go('#rent')], [go('#keep'), go('#go')], [go('#help'), go('#back')], [type('input', '1'), go('#find')], [go('#only')], [go('#keep'), { do: 'goto', selector: '', value: '#x' }]];
    writeJson(join(r.runDir, 'screen-plan.json'), { schemaVersion: 1, groups: [{ id: 'g', name: 'g', screens: ['S01'] }],
      screens: [{ id: 'S01', title: 't', route: '', scope: 'screen', viewport: 'desktop', priority: 1, tasks: ['t'], observed: [], cautions: [], states: states.map((steps, i) => ({ key: `s${i}`, caption: 'c', steps, ready: null, clip: null })) }] });
    writeJson(join(r.runDir, 'coverage.json'), { schemaVersion: 1, unpressed: [], notReached: [] });
    const again = await pf(r.runDir);
    assert.deepEqual([again.code, again.report?.srcdocParity, again.report?.routing, again.report?.limits], [0, { start: true, mismatchedStates: [] }, 'none', []], again.err);
  });

  test('a file of an older single-mockup that differs inside a frame: the message says to bundle it again', async () => {
    const old = (code) => page(`${SCREENS}<p id="p">안내 글</p><script type="application/json" id="mock-config">{"entry":"index.html","pages":{"index.html":{}}}</script><script>${code}</script>`), again = /새 판의 single-mockup 으로 다시 묶은 파일로 다시 실행$/;
    const start = await check({ 'a.html': old('if (window.frameElement) p.remove();') });
    isRefused(start, 'srcdoc');
    assert.match(start.report.limits[0].message, again);
    // the history calls of its runtime are not those of the mock, unless the path has really changed
    const quiet = await check({ 'a.html': old("addEventListener('x', () => history.pushState({}, '', '/x')); history.replaceState({}, '', '?x=1');") });
    isSupported(quiet, 'supported', []);
    const moved = await check({ 'a.html': old("history.replaceState({}, '', '/x');") });
    isSupported(moved, 'limited', ['path-routing']);
  });

  test('a document that replaces the one in the frame is named as the reason', async () => {
    const r = await check({ 'a.html': page(`${SCREENS}<script>if (window.top !== window.self) location.href = 'data:text/html,x';</script>`) });
    isRefused(r, 'srcdoc');
    assert.match(r.report.limits[0].message, /틀 안의 문서가 다른 문서로 바뀜/);
  });

  test('a screen that differs only inside a frame: the message has the first place that differs and the first error there', async () => {
    const r = await check({ 'a.html': page(`${SCREENS}<p id="p">읽는 중</p><script>if (window.frameElement) throw new TypeError('틀 안에서만 실패'); p.textContent = '다 읽음';</script>`) });
    isRefused(r, 'srcdoc');
    assert.match(r.report.limits[0].message, /시작 화면이 달라짐\(처음 달라진 자리: p#p '다 읽음', 틀 안에서는 '읽는 중'\. 틀 안의 첫 콘솔 오류: TypeError: 틀 안에서만 실패\)$/);
    const gone = await check({ 'a.html': page(`${SCREENS}<p id="p">안내 글</p><script>if (window.frameElement) p.remove();</script>`) });
    assert.match(gone.report.limits[0].message, /\(처음 달라진 자리: p#p '안내 글', 틀 안에는 없음\)$/);
  });

  const DARK = 'body{background:rgb(1,2,3)}h1{color:rgb(4,5,6)}', TICKS = `<p id="t">0초</p><script>let n = 0; setInterval(() => { t.textContent = ++n + '초'; }, 1000);</script>`;
  const themed = (body = '') => ({ 'a.html': page(`${SCREENS}${body}<button onclick="theme.href = 'dark.css'">어둡게</button>`, '<link id="theme" rel="stylesheet" href="light.css">'), 'light.css': 'h1{color:rgb(7,8,9)}', 'dark.css': DARK });

  test('sheets that are switched off stay off and can be switched on; a screen that differs only in color is refused', async () => {
    const r = await check({ 'a.html': page(`${SCREENS}<button onclick="dark.disabled = false">어둡게</button>`, '<link id="dark" rel="stylesheet" href="dark.css" disabled><link rel="alternate stylesheet" title="d" href="more.css"><link rel="stylesheet" href="a.css">'),
      'dark.css': DARK, 'more.css': 'h1{color:red}', 'a.css': '/* @import "old.css"; url(none.png) */ p{color:rgb(9,8,7)}', 'old.css': '/* old */ p{color:red}' });
    isSupported(r, 'supported', []);
    const server = await serve({ html: base(r) }), colors = () => [document.body, document.querySelector('h1'), document.querySelector('main p')].map((e, i) => getComputedStyle(e)[i ? 'color' : 'backgroundColor']);
    try {
      await withBrowser(async (browser) => {
        const p = await browser.newPage();
        await p.goto(server.url);
        assert.deepEqual(await p.run(colors), ['rgba(0, 0, 0, 0)', 'rgb(0, 0, 0)', 'rgb(9, 8, 7)']);
        await p.step({ do: 'click', selector: 'body > button', value: '' });
        assert.deepEqual(await p.run(colors), ['rgb(1, 2, 3)', 'rgb(4, 5, 6)', 'rgb(9, 8, 7)']);
      });
    } finally { await server.close(); }
    const lost = await check(themed());
    isRefused(lost, 'inline-changed');
    assert.match(lost.report.limits[0].message, /3번째 동작 뒤 화면이 다름/);
  });

  test('what changes by itself is left out of the comparison and reported; another change beside it is still refused', async () => {
    const alone = await check({ 'a.html': page(`${SCREENS}${TICKS}`) });
    isSupported(alone, 'limited', ['self-changing']);
    assert.match(alone.report.limits[0].message, /\(p#t\)/);
    assert.equal(alone.report.srcdocParity.start, true);
    // the count goes on during the replays, so the numbers of two of them differ
    isSupported(await check({ 'a.html': page(`${SCREENS}${TICKS.replace('1000', '300')}`, '<link rel="stylesheet" href="a.css">'), 'a.css': 'h1{color:red}' }), 'limited', ['self-changing']);
    isRefused(await check(themed(TICKS)), 'inline-changed');
  });

  test('a changed file beside the mock, or a missing one that is there now, is judged again', async () => {
    const r = await check({ 'a.html': page(`${SCREENS}<img src="img/x.svg">`, '<link rel="stylesheet" href="a.css">'), 'a.css': '\uFEFFh1{color:red}' }), folder = dirname(readRun(r.runDir).input.path);
    isSupported(r, 'limited', ['missing-asset']);
    assert.match((await pf(r.runDir)).out, /건너뜀/);
    writeFileSync(join(folder, 'a.css'), 'h1{color:blue}');
    const again = await pf(r.runDir);
    isSupported(again, 'limited', ['missing-asset']);
    assert.match(base(again), /h1\{color:blue\}/);
    mkdirSync(join(folder, 'img'));
    writeFileSync(join(folder, 'img', 'x.svg'), SVG);
    isSupported(await pf(r.runDir), 'supported', []);
    assert.match((await pf(r.runDir)).out, /건너뜀/);
  });

  test('a text that shows only under the mouse does not make a state look different inside a frame', async () => {
    const r = await check({ 'a.html': page(`${SCREENS}<style>#tip{display:none}#k:hover + #tip{display:block}</style><button id="k">k</button><p id="tip">도움말</p>`) });
    const state = (key, act) => ({ key, caption: 'c', steps: [{ do: act, selector: '#k', value: '' }], ready: null, clip: null });
    writeJson(join(r.runDir, 'screen-plan.json'), { schemaVersion: 1, groups: [{ id: 'g', name: 'g', screens: ['S01'] }], screens: [{ id: 'S01', title: 't', route: '', scope: 'screen', viewport: 'desktop', priority: 1, tasks: ['t'], observed: [], cautions: [],
      states: [state('a', 'click'), state('b', 'hover')] }] });
    writeJson(join(r.runDir, 'coverage.json'), { schemaVersion: 1, unpressed: [], notReached: [] });
    const again = await pf(r.runDir);
    assert.deepEqual([again.code, again.report.srcdocParity], [0, { start: true, mismatchedStates: [] }], again.err);
  });

  test('files that only one state loads are found with the screen plan; a state that cannot be reached fails', async () => {
    const mock = page(`${SCREENS}<input id="q"><p id="p"></p><script>q.oninput = () => { if (q.value === 'x') { const s = document.createElement('script'); s.src = 'late.js'; document.body.append(s); } };</script>`);
    const first = await check({ 'a.html': mock, 'late.js': 'document.getElementById("p").textContent = "늦은 글자";' });
    isSupported(first, 'supported', []);
    assert.deepEqual(first.report.external, []);
    const plan = (selector) => ({ schemaVersion: 1, groups: [{ id: 'g', name: 'g', screens: ['S01'] }], screens: [{ id: 'S01', title: 't', route: '', scope: 'screen', viewport: 'desktop', priority: 1, tasks: ['t'], observed: [], cautions: [],
      states: [{ key: 'a', caption: 'c', steps: [type(selector, 'x')], ready: null, clip: null }] }] });
    writeJson(join(first.runDir, 'screen-plan.json'), plan('#q'));
    assert.equal((await pf(first.runDir)).code, 2, 'coverage.json is needed too');
    writeJson(join(first.runDir, 'coverage.json'), { schemaVersion: 1, unpressed: [], notReached: [] });
    const second = await pf(first.runDir);
    isSupported(second, 'supported', []);
    assert.deepEqual(second.report.external, [{ kind: 'js', ref: 'late.js', result: 'inlined' }]);
    assert.match(base(second), /data:text\/javascript;charset=utf-8,[^"]*늦은 글자/);
    assert.equal(nextPhase(first.runDir).name, 'current');
    writeJson(join(first.runDir, 'screen-plan.json'), plan('#gone'));
    const kept = base(second), third = await pf(first.runDir);
    assert.doesNotMatch(third.out, /모두 재생함/);
    assert.match(third.err, /^S01:a 상태에 들어가지 못함\. 1번째 동작\(fill #gone\) 실패/);
    assert.deepEqual([third.code, base(third), nextPhase(first.runDir).name, readRun(first.runDir).phases.scout.status], [1, kept, 'scout', 'failed']);
  });
});
