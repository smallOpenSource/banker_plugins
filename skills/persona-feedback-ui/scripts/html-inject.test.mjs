// html-inject.test.mjs: finding the real <head>, putting code in, and the viewer shim in a real browser. Browser tests
// skip with the reason when no Chrome, Edge or Chromium is found.
import { strict as assert } from 'node:assert';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { SKIP } from '../../../scripts/test-fixtures/persona-browser.mjs';
import { writePagedMock } from '../../../scripts/test-fixtures/persona-paged.mjs';
import { openBrowser } from './lib/browser-adapter.mjs';
import { headTags, injectHead, injectShim, jsonText, scriptText, stripShim, styleText, withoutSpelling } from './lib/html-inject.mjs';
import { serve } from './lib/static-server.mjs';

const SETTINGS = { clock: { startAt: '2026-03-02T01:00:00.000Z', timezone: 'Asia/Seoul' }, seed: 'one' };

test('the mark against red lines goes into the <html> tag only, and not into the text of a script', () => {
  const print = '<script>w.document.write("<html><body>x</body></html>");</script>';
  assert.equal(withoutSpelling(`<!-- <html> --><!doctype html><HTML lang="ko">${print}`), `<!-- <html> --><!doctype html><HTML spellcheck="false" lang="ko">${print}`);
  assert.equal(withoutSpelling(`<html>${print}`), `<html spellcheck="false">${print}`);
  assert.equal(withoutSpelling(`<!doctype html><title>x</title>${print}`), `<!doctype html><title>x</title>${print}`);
});
test('only a real head counts: not one in a script, a comment, an attribute or a style', () => {
  const page = `<!doctype html><!-- <head> --><html><head lang="ko" data-x="<head>"><title><head></title><style>/* <head> */</style></head>
    <body><script>const a = '<head>', b = "<\\/script><head>";</script><header>x</header></body></html>`;
  assert.equal(headTags(page).length, 1);
  assert.equal(injectHead(page, '[X]'), page.replace('data-x="<head>">', 'data-x="<head>">[X]'));
  const two = '<html><head></head><head></head><body></body></html>';
  assert.equal(headTags(two).length, 2);
  assert.throws(() => injectHead(two, 'x'), /<head> 태그가 2개/);
});

test('without a head the code goes behind html, behind the doctype, or to the start', () => {
  assert.equal(injectHead('<!doctype html>\n<html lang="ko"><p>a</p></html>', '[X]'), '<!doctype html>\n<html lang="ko">[X]<p>a</p></html>');
  assert.equal(injectHead('<!-- note -->\n<!DOCTYPE html><p>a</p><script>"<head>"</script>', '[X]'), '<!-- note -->\n<!DOCTYPE html>[X]<p>a</p><script>"<head>"</script>');
  assert.equal(injectHead('<p>a</p>', '[X]'), '[X]<p>a</p>');
});

test('text for script and style elements keeps its meaning', () => {
  const js = 'return ["</script>", "<!-- <script>", /<\\/SCRIPT>/.test("</SCRIPT>"), `</Script x`].join("|")';
  const safe = scriptText(js);
  assert.doesNotMatch(safe, /<\/?script/i);
  assert.equal(new Function(safe)(), new Function(js)());
  assert.equal(scriptText('a < script'), 'a < script');
  assert.equal(styleText('a::after{content:"</style>"}'), 'a::after{content:"<\\/style>"}');
  assert.deepEqual([jsonText({ a: '</script>\u2028' }), JSON.parse(jsonText({ a: '</script>\u2028' }))], ['{"a":"\\u003c/script>\\u2028"}', { a: '</script>\u2028' }]);
});

test('the page without the shim is the page before it, and one changed letter is seen', () => {
  const page = '<!doctype html><html><head><title>a</title></head><body><script>"$& $1"</script></body></html>', shown = injectShim(page, SETTINGS);
  assert.notEqual(shown, page);
  assert.equal(headTags(shown).length, 1);
  assert.equal(stripShim(shown), page);
  assert.notEqual(stripShim(shown.replace('<title>a', '<title>b')), page);
  assert.equal(stripShim(page), page);
});

describe('the shim inside about:srcdoc', { skip: SKIP }, () => {
  let browser;
  const servers = [];
  const outer = (docs) => `<!doctype html><style>body{margin:0}iframe{width:50%;height:80vh}</style>${docs.map(() => '<iframe></iframe>').join('')}
    <script>localStorage.setItem('kept', 'reader'); ${jsonText(docs)}.forEach((d, i) => { document.querySelectorAll('iframe')[i].srcdoc = d; });</script>`;
  const open = async (...docs) => {
    const server = await serve({ html: outer(docs) }), page = await browser.newPage();
    servers.push(server);
    await page.goto(server.url);
    page.inside = (code, i = 0) => page.run(({ c, n }) => window.frames[n].eval(c), { c: code, n: i });
    return page;
  };
  before(async () => { browser = await openBrowser(); });
  after(async () => { browser?.close(); for (const s of servers) await s.close(); });

  const ROUTES = `<!doctype html><html><head></head><body><a id="hash" href="#/list">a</a><a id="path" href="account">b</a><a id="own" href="#/own">c</a><a id="stop" href="#/stop"><i>d</i></a><p id="log"></p>
    <script>const log = document.getElementById('log'), note = (t) => { log.textContent += t + ' '; };
    addEventListener('hashchange', () => note('change' + location.hash)); addEventListener('pf-route', () => note('route' + location.hash));
    document.getElementById('own').onclick = (e) => { e.preventDefault(); note('own'); };
    addEventListener('click', (e) => { if (e.target.closest('#stop')) e.preventDefault(); });
    for (const u of ['#/a', '/x/y#/b', '/x/y', undefined, new URL('https://example.com/#/c')]) { try { history.pushState({ u: String(u) }, '', u); } catch (e) { note(e.name); } }</script></body></html>`;

  test('pushState with a hash and with a path does not fail; without the shim it does', async () => {
    const page = await open(injectShim(ROUTES), ROUTES);
    assert.equal(await page.inside('log.textContent'), 'route#/a route#/b route route route#/c ');
    assert.equal(await page.inside('history.state.u'), 'https://example.com/#/c');
    assert.match(await page.inside('log.textContent', 1), /^SecurityError SecurityError SecurityError /);
  });

  test('links keep the document; without the shim it is lost', async () => {
    const page = await open(injectShim(ROUTES), ROUTES);
    const press = async (id, i) => { await page.inside(`document.getElementById('${id}').click()`, i); await page.settle(); };
    for (const id of ['hash', 'path', 'own', 'stop']) await press(id, 0);
    assert.equal(await page.inside('location.href'), 'about:srcdoc#/list');
    assert.match(await page.inside('log.textContent'), /change#\/list own $/);
    await press('hash', 1);
    assert.notEqual(await page.run(() => { try { return window.frames[1].location.protocol; } catch { return 'lost'; } }), 'about:');
  });

  test('a link behind stopPropagation and location.href keep the document; without the shim it is lost', async () => {
    const doc = `<!doctype html><html><head></head><body><div onclick="event.stopPropagation()"><a id="link" href="#/link">a</a><a id="path" href="account">b</a></div>
      <button id="set" onclick="location.href = '#/set'; window.after = location.hash">c</button><button id="leave" onclick="location.assign('/other')">d</button></body></html>`;
    const ids = ['link', 'set', 'path', 'leave'], page = await open(injectShim(doc), ...ids.map(() => doc));
    const press = async (id, i) => { await page.inside(`document.getElementById('${id}').click()`, i); await page.settle(); };
    for (const [id, hash] of [['link', '#/link'], ['set', '#/set'], ['path', '#/set'], ['leave', '#/set']]) {
      await press(id, 0);
      assert.deepEqual(await page.inside('[location.href, Boolean(document.getElementById("link"))]'), [`about:srcdoc${hash}`, true], id);
    }
    assert.equal(await page.inside('after'), '#/set', 'the address is new at once, as without a frame');
    for (const [i, id] of ids.entries()) {
      await press(id, i + 1);
      assert.notEqual(await page.run((n) => { try { return window.frames[n].location.protocol; } catch { return 'lost'; } }, i + 1), 'about:', id);
    }
  });

  test('an address made from the own location changes only the part after #; one of another page does not', async () => {
    const doc = `<!doctype html><html><head></head><body><a id="link">a</a><script>link.href = location.pathname + '#/link';</script><button id="path" onclick="location.assign(location.pathname + '#/path')">b</button>
      <button id="whole" onclick="location.href = location.origin + location.pathname + '#/whole'">c</button><button id="other" onclick="location.assign('/x/srcdoc#/other')">d</button></body></html>`;
    const page = await open(injectShim(doc)), seen = [];
    for (const id of ['link', 'path', 'whole', 'other']) { await page.inside(`document.getElementById('${id}').click()`); await page.settle(); seen.push(await page.inside('location.href')); }
    assert.deepEqual(seen, ['about:srcdoc#/link', 'about:srcdoc#/path', 'about:srcdoc#/whole', 'about:srcdoc#/whole']);
  });

  test('a link by the file name of the mock stays in the document; another file name does not count', async () => {
    const file = '내 화면 (1).html', doc = `<!doctype html><html><head></head><body><a id="own" href="${file}#/own">a</a><a id="coded" href="./${encodeURI(file)}#/coded">b</a><a id="other" href="b.html#/other">c</a><a id="odd" href="100%.html#/odd">d</a>
      <button id="set" onclick="location.href = '${file}#/set'">e</button><button id="go" onclick="location.href = 'b.html#/go'">f</button></body></html>`;
    const page = await open(injectShim(doc, { ...SETTINGS, file }), injectShim(doc, SETTINGS)), seen = [[], []];
    for (const i of [0, 1]) for (const id of ['own', 'coded', 'other', 'odd', 'set', 'go']) { await page.inside(`document.getElementById('${id}').click()`, i); await page.settle(); seen[i].push(await page.inside('decodeURI(location.hash)', i)); }
    assert.deepEqual(seen, [['#/own', '#/coded', '#/coded', '#/coded', '#/set', '#/set'], ['', '', '', '', '', '']]);
  });

  test('storage belongs to one document and works by property too; the stored values of the reader stay', async () => {
    const use = `<!doctype html><body><script>localStorage.setItem('kept', 1); localStorage.theme = 'dark'; delete localStorage.none; sessionStorage.s = 2;
      window.seen = [localStorage.getItem('kept'), localStorage.theme, localStorage.length, localStorage.key(1), 'theme' in localStorage, localStorage.none, localStorage.getItem('none'), Object.keys(localStorage).join(), JSON.stringify(sessionStorage), localStorage instanceof Storage];
      delete localStorage.theme; seen.push(localStorage.length); localStorage.clear(); seen.push(localStorage.length); localStorage.setItem('mine', 'x');</script></body>`;
    const page = await open(injectShim(use), injectShim('<!doctype html><body><script>window.seen = localStorage.length;</script></body>'), use);
    assert.deepEqual(await page.inside('seen.map(String)'), ['1', 'dark', '2', 'theme', 'true', 'undefined', 'null', 'kept,theme', '{"s":"2"}', 'true', '1', '0']);
    assert.equal(await page.inside('seen', 1), 0);
    // the third document has no shim, so it reaches the values of the reader
    assert.equal(await page.run(() => [localStorage.getItem('kept'), localStorage.getItem('mine')].join()), ',x');
  });

  test('storage stays while the document in the frame loads again, and starts empty for another document', async () => {
    const doc = `<!doctype html><body><script>localStorage.n = Number(localStorage.n ?? 0) + 1; localStorage.removeItem('gone'); sessionStorage.setItem('s', localStorage.n); window.seen = [localStorage.n, sessionStorage.s, localStorage.length].join();
      if (localStorage.n === '1') { localStorage.gone = 1; location.reload(); }</script></body>`;
    const page = await open(injectShim(doc), injectShim('<!doctype html><body><script>window.seen = String(localStorage.length);</script></body>'));
    await page.settle();
    assert.deepEqual([await page.inside('seen'), await page.inside('seen', 1)], ['2,2,1', '0']);
    await page.run((html) => { const f = document.querySelector('iframe'); f.pfStorage = null; f.srcdoc = html; }, injectShim('<!doctype html><body><script>window.seen = localStorage.length + "," + sessionStorage.length;</script></body>'));
    await page.settle();
    assert.equal(await page.inside('seen'), '0,0');
  });

  test('a file of single-mockup does the same in the frame as when it is opened by itself: pages, calls, stored values', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'pf-paged-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = writePagedMock(dir), html = readFileSync(file, 'utf8'), own = await browser.newPage({ url: pathToFileURL(file).href }), served = await serve({ html }), direct = await browser.newPage(), framed = await open(injectShim(html, { ...SETTINGS, file: 'paged.html' }));
    servers.push(served);
    await own.goto(pathToFileURL(file).href);
    await direct.goto(served.url);
    await framed.run(() => { window.blocked = []; const f = document.querySelector('iframe'), watch = () => f.contentWindow.addEventListener('pf-blocked', (e) => window.blocked.push(e.detail.address)); f.addEventListener('load', watch); watch(); });
    const look = (w) => `[document.querySelector('main').innerText.replace(/\\s+/g, ' '), document.title, JSON.stringify(${w}.__mock.misses), ${w}.__mock.page.path, ${w}.__mock.stats.apiHits].join(' | ')`;
    const ways = [(code) => own.run((c) => window.eval(c), code), (code) => direct.run((c) => window.eval(c), code), (code) => framed.inside(code)], pages = [own, direct, framed];
    for (const id of [null, 'more', 'keep', 'first', 'rent', 'help', 'back', 'list', 'go', 'rent', 'help', 'second', 'list', 'find', 'rent', 'list', 'only']) {
      const seen = [];
      for (const [i, run] of ways.entries()) {
        if (id) { await run(`document.getElementById('${id}').click()`); await pages[i].settle(); }
        await pages[i].settle();
        seen.push(await run(look('window')));
      }
      assert.deepEqual(seen.slice(1), [seen[0], seen[0]], id ?? 'start');
      assert.match(seen[0], { first: /무선 마이크, 남은 수량 3개 관심 물품에 담음/, rent: /신청을 받았습니다/, find: /휴대용 스피커, 남은 수량 0개/, only: /빌릴 수 있는 물품만/ }[id] ?? /./, id);
    }
    assert.deepEqual([own.errors, direct.errors, framed.errors, await framed.run(() => window.blocked)], [[], [], [], []]);
    // a page that the file does not have leaves the document as it is, and that is said
    await framed.inside("document.getElementById('first').setAttribute('href', 'gone.html'); document.getElementById('first').click()");
    await framed.settle();
    assert.match(await framed.inside('location.href'), /^about:srcdoc/);
    assert.match(String(await framed.run(() => window.blocked)), /gone\.html$/);
  });

  test('two documents get the same start time and random numbers; without a seed they differ', async () => {
    const doc = '<!doctype html><body><script>window.r = [Math.random(), crypto.randomUUID(), crypto.getRandomValues(new Uint8Array(3)).join(), Date.now(), new Date().getTime(), new Date(0).getTime(), new Date() instanceof Date, Date.parse(Date())];</script></body>';
    const page = await open(injectShim(doc, SETTINGS), injectShim(doc, SETTINGS), injectShim(doc, { ...SETTINGS, seed: 'two' }), injectShim(doc), injectShim(doc));
    const all = await Promise.all([0, 1, 2, 3, 4].map((i) => page.inside('r', i))), start = Date.parse(SETTINGS.clock.startAt);
    assert.deepEqual(all[0].slice(0, 3), all[1].slice(0, 3));
    assert.notDeepEqual(all[0].slice(0, 3), all[2].slice(0, 3));
    assert.notDeepEqual(all[3].slice(0, 3), all[4].slice(0, 3));
    for (const r of all.slice(0, 3)) for (const t of [r[3], r[4], r[7]]) assert.ok(t >= start - 1000 && t < start + 10000, `${t}`);
    assert.ok(all[3][3] > start + 1e9);
    assert.deepEqual(all[0].slice(5, 7), [0, true]);
    const day = "[new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' }).format(), new Intl.DateTimeFormat('en', { timeZone: 'UTC' }).formatToParts().map((p) => p.value).join(''), new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' }).format(new Date(0)), window.Temporal ? String(Temporal.Now.instant()).slice(0, 10) : '2026-03-02'].join()";
    assert.equal(await page.inside(day), '2026-03-02,3/2/2026,1970-01-01,2026-03-02');
    assert.notEqual(await page.inside(day, 3), '2026-03-02,3/2/2026,1970-01-01,2026-03-02');
    await page.run(() => new Promise((r) => setTimeout(r, 60)));
    assert.ok(await page.inside('Date.now()') > all[0][3], 'the clock goes on');
  });
});
