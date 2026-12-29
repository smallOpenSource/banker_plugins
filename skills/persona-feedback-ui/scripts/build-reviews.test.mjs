// build-reviews.test.mjs: test I9, the final file. What it holds against the files of out/, and in a real browser its
// menu, its links, the state of its documents and what it leaves alone. The browser part skips with the reason when no
// Chrome, Edge or Chromium is found.
import { strict as assert } from 'node:assert';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { SKIP } from '../../../scripts/test-fixtures/persona-browser.mjs';
import { writePagedMock } from '../../../scripts/test-fixtures/persona-paged.mjs';
import { openBrowser } from './lib/browser-adapter.mjs';
import { dataOf, mirrorPage, viewerPage } from './lib/build-mirror.mjs';
import { DOCUMENTS, embeddedDocuments, reviewsPage, reviewsProblems } from './lib/build-reviews.mjs';
import { injectShim, jsonText } from './lib/html-inject.mjs';
import { readRun, sha256, writeJson } from './lib/run-state.mjs';
import { serve } from './lib/static-server.mjs';
import { change, item, pf } from './checkpoint-fixtures.mjs';
import { finishedRun, ok, shootBriefing } from './report-fixtures.mjs';

const HASH_MOCK = readFileSync(fileURLToPath(new URL('../assets/sample/mock-hash.html', import.meta.url)), 'utf8');
const PREFLIGHT = { schemaVersion: 1, headCount: 0, routing: 'none', editability: 'source', editabilityEvidence: { samples: 2, traced: 2, markerSurvivedRerender: null }, scriptKinds: [], external: [], storage: [], titleWrites: 0, usesClock: false, usesRandom: false,
  frameBusting: false, csp: null, srcdocParity: { start: true, mismatchedStates: [] }, limits: [], verdict: 'supported' };
const NAMES = ['대조', '페르소나 피드백', '개선제안', '개선제안본', '원본', '브리핑'];

/** The final file with its data changed by `work`. */
const changed = (html, work) => { const data = dataOf(html), before = jsonText(data); work(data); assert.ok(html.includes(before)); return html.replace(before, () => jsonText(data)); };

test('the final file holds the six documents of out/ in their order, each picture once', async (t) => {
  const dir = await finishedRun(t);
  writeJson(join(dir, 'preflight.json'), PREFLIGHT);
  const said = async (...args) => { const r = await pf(dir, 'reviews', ...args); return `${r.code} ${r.out}${r.err}`; };
  assert.throws(() => reviewsProblems(dir), /reviews 를 먼저 실행/);
  assert.match(await said('--fast'), /^2 .*모르는 인자/);
  assert.match(await said('more'), /^2 .*모르는 인자: more/);
  assert.match(await said(), /^1 .*먼저 실행할 명령: report, mirror, briefing build\./);
  await ok(pf(dir, 'report'));
  assert.match(await said(), /^1 .*먼저 실행할 명령: mirror, briefing build\./);
  await ok(pf(dir, 'mirror'));
  assert.match(await said(), /^1 .*먼저 실행할 명령: briefing build\./);
  shootBriefing(dir);
  await ok(pf(dir, 'briefing', 'build'));
  assert.match(await said(), /^0 .*reviews\.html: [\d.]+MB/);
  assert.match(await said(), /^0 .*다시 만들지 않음/);
  assert.equal(readRun(dir).phases.reviews.status, 'done');

  const html = readFileSync(join(dir, 'out/reviews.html'), 'utf8'), inside = embeddedDocuments(html), data = dataOf(html);
  assert.deepEqual(reviewsProblems(dir), []);
  assert.deepEqual(inside.map((d) => d.name), NAMES);
  for (const d of inside) assert.equal(sha256(d.html), sha256(readFileSync(join(dir, 'out', d.file))), d.file);
  assert.doesNotMatch(html, /<(?:script|img|iframe|link)[^>]*(?:src|href)="(?!data:)/);
  // the run has pictures that both reports show
  const [persona, proposal] = data.documents.slice(1, 3).map((d) => new Set(d.pieces)), shared = [...persona].filter((n) => proposal.has(n));
  assert.ok(shared.length > 0);
  assert.equal(new Set(data.pieces).size, data.pieces.length);

  const problems = (work) => reviewsProblems(dir, changed(html, work)), order = /^최종 파일의 문서나 순서가 다름/;
  assert.match(problems((d) => { d.documents.reverse(); }).join(), order);
  assert.match(problems((d) => { d.documents.pop(); }).join(), order);
  assert.match(problems((d) => { d.documents.push({ ...d.documents[4], id: 'draft', name: '제시본', file: 'draft.html' }); }).join(), order);
  assert.match(problems((d) => { d.documents[0].name = '비교'; }).join(), order);
  assert.throws(() => problems((d) => { d.pieces[0] = d.pieces[0].slice(0, 40); }), /문서를 풀지 못함: 대조/);

  // one letter of a file, and a link that leads out of the six
  const file = join(dir, 'out/02-persona-feedback.html'), report = readFileSync(file, 'utf8');
  writeFileSync(file, report.replace('페르소나', '페르소니'));
  assert.deepEqual(reviewsProblems(dir), ['최종 파일에 든 페르소나 피드백 문서가 out/02-persona-feedback.html 과 다름']);
  assert.match(await said(), /^1 .*먼저 실행할 명령: report/);
  const linked = report.replace('href="mock.html"', 'href="../base.html"');
  writeFileSync(file, linked);
  const texts = Object.fromEntries(DOCUMENTS.map((d) => [d.file, readFileSync(join(dir, 'out', d.file), 'utf8')]));
  assert.deepEqual(reviewsProblems(dir, reviewsPage(texts, readRun(dir))), ['페르소나 피드백 문서의 링크가 여섯 문서 밖을 가리킴: ../base.html']);
  writeFileSync(file, report);
  assert.deepEqual(reviewsProblems(dir), []);

  // material that changed after the mirror was made
  change(dir, 'diff-catalog.json', (v) => { v.entries[0].text = '다른 설명'; });
  assert.match(await said(), /^1 .*먼저 실행할 명령: report, mirror/);
});

test('the screens of a page that moves by path say that they need a web server', async (t) => {
  const dir = await finishedRun(t), notices = () => dataOf(readFileSync(join(dir, 'out/reviews.html'), 'utf8')).documents.map((d) => d.notice);
  const build = async (routing) => { writeJson(join(dir, 'preflight.json'), { ...PREFLIGHT, routing }); for (const name of ['report', 'mirror']) await ok(pf(dir, name)); shootBriefing(dir); await ok(pf(dir, 'briefing', 'build')); await ok(pf(dir, 'reviews')); };
  await build('hash');
  assert.deepEqual(notices(), Array(6).fill(undefined));
  await build('history-path');
  assert.deepEqual(notices().slice(0, 3), Array(3).fill(undefined));
  assert.match(notices()[3], /modify\.html 을 웹 서버에 올려 여십시오/);
  assert.match(notices()[4], /mock\.html 을 웹 서버에 올려 여십시오/);
  assert.equal(notices()[5], undefined);
  assert.deepEqual(reviewsProblems(dir), []);
  assert.deepEqual(reviewsProblems(dir, changed(readFileSync(join(dir, 'out/reviews.html'), 'utf8'), (d) => { delete d.documents[4].notice; })), ['최종 파일의 원본 문서에 웹 서버로 열라는 안내가 없음']);
});

test('a document with a picture of several MB is packed, and its picture kept once', async (t) => {
  const dir = await finishedRun(t), settings = readRun(dir), src = `data:image/png;base64,${randomBytes(6e6).toString('base64')}`, picture = `<p><img src="${src}">`;
  const texts = { ...Object.fromEntries(DOCUMENTS.map((d) => [d.file, '<p>글'])), 'modify.html': `${picture}<p>새 글`, 'mock.html': picture };
  const html = reviewsPage(texts, settings), { documents, pieces } = dataOf(html), of = (id) => documents.find((d) => d.id === id).pieces;
  for (const d of embeddedDocuments(html)) assert.ok(d.html === texts[d.file], d.file);
  assert.deepEqual([of('modify').length, of('mock').length, of('modify')[1] === of('mock')[1]], [3, 3, true]);
  assert.ok(gunzipSync(Buffer.from(pieces[of('mock')[1]], 'base64')).toString() === src);
  // a small picture is not worth a piece
  assert.equal(dataOf(reviewsPage({ ...texts, 'mock.html': `<img src="${src.slice(0, 4000)}">` }, settings)).documents.find((d) => d.id === 'mock').pieces.length, 1);
});

describe('I9: the final file in a browser', { skip: SKIP, timeout: 600000 }, () => {
  let browser, dir, html;
  before(async () => {
    browser = await openBrowser();
    const releases = [], run = await finishedRun({ after: (f) => releases.push(f) });
    dir = { path: run, remove: () => releases.forEach((f) => f()) };
    writeJson(join(run, 'preflight.json'), PREFLIGHT);
    await ok(pf(run, 'report'));
    shootBriefing(run);
    await ok(pf(run, 'briefing', 'build'));
    // the reports and the slides of the small run beside the larger sample mock, which has screens, storage and links
    const settings = { ...readRun(run), input: { path: 'mock-hash.html' }, clock: { startAt: '2026-03-02T01:00:00.000Z', timezone: 'Asia/Seoul' } }, modify = HASH_MOCK.replace('>비우기<', '>모두 비우기<');
    const report = (f) => readFileSync(join(run, 'out', f), 'utf8');
    const slides = dataOf(report('presentational.html')), page = (text) => injectShim(text, { file: 'mock-hash.html' });
    slides.pages = { mock: page(HASH_MOCK), modify: page(modify) };
    for (const s of slides.slides) s.route = '#/files';
    html = reviewsPage({ 'presentational.html': viewerPage('briefing', slides), 'mirror.html': mirrorPage({ mock: HASH_MOCK, modify, run: settings, limits: [], changes: [] }), 'modify.html': modify, 'mock.html': HASH_MOCK,
      '01-uiux-improvement.html': report('01-uiux-improvement.html'), '02-persona-feedback.html': report('02-persona-feedback.html') }, settings);
  });
  after(async () => { await browser?.close(); dir?.remove(); });

  async function reviews(work, { page: text = html, hash = '', url = null } = {}) {
    const server = url ? null : await serve({ html: text }), address = url ?? server.url, page = await browser.newPage({ ...(url ? {} : { url: address }), viewport: { w: 1600, h: 900, dpr: 1, mobile: false, touch: false } });
    const r = {
      page, address,
      async until(check, about) { for (const end = Date.now() + 15000; Date.now() < end; await new Promise((f) => { setTimeout(f, 50); })) if (await check().catch(() => false)) return; assert.fail(about); },
      /** Runs code in the document of a name, or null while it is not there. */
      inside: (name, code) => page.run(({ n, c }) => { const f = document.querySelector(`#stage iframe[title="${n}"]`); return f ? f.contentWindow.eval(c) : null; }, { n: name, c: code }),
      shown: () => page.run(() => [document.getElementById('current').textContent, [...document.querySelectorAll('#stage iframe:not(.away)')].map((f) => f.title).join(), location.hash, document.title]),
      ready: (name) => r.until(async () => await r.inside(name, 'location.href.startsWith("about:srcdoc") && document.readyState === "complete"') && page.run(() => document.getElementById('note').hidden), `${name} opens`),
      async choose(name) { await page.click('#menu'); await page.click(`#list li:nth-child(${NAMES.indexOf(name) + 1}) button`); await r.ready(name); },
      /** Clicks an element inside the shown document. */
      async click(name, selector) {
        const p = await page.run(({ n, s }) => { const f = document.querySelector(`#stage iframe[title="${n}"]`), el = f.contentDocument.querySelector(s); el.scrollIntoView({ block: 'center' }); const a = f.getBoundingClientRect(), b = el.getBoundingClientRect(); return { x: a.left + b.left + b.width / 2, y: a.top + b.top + b.height / 2 }; }, { n: name, s: selector });
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...p, ...(type === 'mouseMoved' ? {} : { button: 'left', clickCount: 1 }) });
      },
    };
    try { await page.goto(address + hash); await work(r); } finally { await page.close(); await server?.close(); }
  }
  const clean = (r) => { assert.deepEqual(r.page.errors, []); assert.deepEqual(r.page.requests.filter((q) => q.url !== r.address && !q.url.endsWith('/favicon.ico')), []); };

  test('the comparison opens first, also for an unknown address; the address of a document opens that one', async () => {
    const opens = (hash, name, id) => reviews(async (r) => { await r.ready(name); assert.deepEqual(await r.shown(), [name, name, `#${id}`, `검토 모음 - ${name}`]); clean(r); }, { hash });
    await opens('', '대조', 'mirror');
    await opens('#nothing', '대조', 'mirror');
    await opens('#nothing:/files', '대조', 'mirror');
    await opens('#proposal', '개선제안', 'proposal');
  });

  test('the notice of a page that moves by path is seen above the two screens only', async () => {
    const texts = Object.fromEntries(embeddedDocuments(html).map((d) => [d.file, d.html])), page = reviewsPage(texts, { ...readRun(dir.path), input: { path: 'mock-hash.html' } }, 'history-path');
    await reviews(async (r) => {
      const strip = () => r.page.run(() => { const n = document.getElementById('notice'), b = n.getBoundingClientRect(), f = document.querySelector('#stage iframe:not(.away)').getBoundingClientRect(); return { height: b.height, above: b.bottom <= f.top + 1, text: n.textContent }; });
      await r.ready('대조');
      assert.equal((await strip()).height, 0);
      await r.choose('개선제안본');
      const seen = await strip();
      assert.ok(seen.height > 20 && seen.above, JSON.stringify(seen));
      assert.match(seen.text, /modify\.html 을 웹 서버에/);
      await r.choose('개선제안');
      assert.equal((await strip()).height, 0);
      clean(r);
    }, { page });
  });

  test('the menu has the six names in order and works with the keyboard', () => reviews(async (r) => {
    await r.ready('대조');
    const focus = () => r.page.run(() => document.activeElement.textContent.trim() || document.activeElement.id), open = () => r.page.run(() => !document.getElementById('list').hidden);
    await r.page.run(() => document.getElementById('menu').focus());
    await r.page.press('Enter');
    assert.deepEqual(await r.page.run(() => [...document.querySelectorAll('#list button')].map((b) => b.textContent)), NAMES);
    assert.equal(await focus(), '대조');
    for (const [key, name] of [['ArrowUp', '브리핑'], ['ArrowDown', '대조'], ['End', '브리핑'], ['Home', '대조'], ['ArrowDown', '페르소나 피드백']]) { await r.page.press(key); assert.equal(await focus(), name, key); }
    await r.page.press('Escape');
    assert.deepEqual([await focus(), await open()], ['menu', false]);
    await r.page.press('ArrowDown');
    await r.page.press('End');
    await r.page.press('Enter');
    await r.ready('브리핑');
    assert.deepEqual((await r.shown()).slice(0, 2), ['브리핑', '브리핑']);
    await r.page.click('#menu');
    await r.page.click('#shield');
    assert.equal(await open(), false);
    clean(r);
  }));

  test('a document keeps its screen, its scroll position and what was typed while another one is shown', () => reviews(async (r) => {
    await r.choose('원본');
    await r.click('원본', '[data-nav="files"]');
    await r.until(() => r.inside('원본', 'Boolean(document.getElementById("file-query"))'), 'the screen changes');
    await r.click('원본', '#file-query');
    await r.page.send('Input.insertText', { text: '양식' });
    await r.choose('개선제안');
    await r.inside('개선제안', 'scrollTo(0, 700)');
    await r.choose('원본');
    assert.deepEqual(await r.inside('원본', '[location.hash, document.getElementById("file-query").value]'), ['#/files', '양식']);
    await r.choose('개선제안');
    assert.equal(await r.inside('개선제안', 'scrollY'), 700);
    clean(r);
  }));

  test('links lead to the other documents and to a place in the same one', () => reviews(async (r) => {
    await r.ready('대조');
    await r.click('대조', '#guide-close');
    await r.click('대조', '#bar a[href$="#proposal"]');
    await r.ready('개선제안');
    assert.equal((await r.shown())[0], '개선제안');
    const other = await r.inside('개선제안', '[...document.querySelectorAll("a")].map((a) => a.getAttribute("href")).find((h) => /#persona:./.test(h))');
    await r.click('개선제안', `a[href="${other}"]`);
    await r.ready('페르소나 피드백');
    await r.until(() => r.inside('페르소나 피드백', `location.hash === "#${other.split('#persona:')[1]}"`), 'the link reaches its place');
    const own = await r.inside('페르소나 피드백', '[...document.querySelectorAll("nav a, li a")].map((a) => a.getAttribute("href")).filter((h) => /#persona:./.test(h)).at(-1)');
    for (const again of [false, true]) {
      if (again) await r.inside('페르소나 피드백', 'scrollTo(0, 0)');
      await r.click('페르소나 피드백', `a[href="${own}"]`);
      await r.until(() => r.inside('페르소나 피드백', `location.hash === "#${own.split('#persona:')[1]}" && scrollY > 0`), `${own} ${again}`);
    }
    assert.equal((await r.shown())[2], '#persona');
    clean(r);
  }));

  test('a link opened in a new tab, or its copied address, leads to the same place of this file', () => reviews(async (r) => {
    await r.choose('개선제안');
    const [other, own, screen] = await r.inside('개선제안', `["#persona:", "#proposal:", "#mock"].map((s) => [...document.querySelectorAll("a")].map((a) => a.href).find((h) => h.includes(s)))`);
    assert.deepEqual(await r.inside('개선제안', '[...document.querySelectorAll("a[href]")].map((a) => a.href).filter((h) => !h.startsWith(parent.location.href.split("#")[0] + "#"))'), []);
    assert.equal(screen, `${r.address}#mock`);
    for (const [address, name] of [[other, '페르소나 피드백'], [own, '개선제안']]) {
      const page = await browser.newPage({ url: r.address, viewport: { w: 1600, h: 900, dpr: 1, mobile: false, touch: false } });
      try {
        await page.goto(address);
        const place = address.split(/#\w+:/)[1], at = () => page.run((n) => { const f = document.querySelector('#stage iframe:not(.away)'); return f?.title === n ? f.contentWindow.location.hash : ''; }, name);
        await r.until(async () => await at() === `#${place}`, `${name} opens at ${place}`);
      } finally { await page.close(); }
    }
    // the address changes after the page is open
    await r.page.run((h) => { location.hash = h; }, other.slice(other.indexOf('#')));
    await r.ready('페르소나 피드백');
    await r.until(() => r.inside('페르소나 피드백', `location.hash === "#${other.split('#persona:')[1]}"`), 'the changed address reaches its place');
    clean(r);
  }));

  test('the reports call the documents by the names of the menu', () => reviews(async (r) => {
    for (const name of ['개선제안', '페르소나 피드백']) {
      await r.choose(name);
      assert.deepEqual(await r.inside(name, '[...document.querySelectorAll("nav")[0].children].map((a) => a.textContent)'), NAMES);
      assert.equal(await r.inside(name, 'document.querySelector("nav b").textContent'), name);
      assert.deepEqual(await r.inside(name, '[...document.querySelectorAll("a")].map((a) => a.textContent).filter((s) => /\\.html/.test(s))'), []);
    }
  }));

  test('the comparison works inside, also when its address is changed twice to the same screen', () => reviews(async (r) => {
    await r.ready('대조');
    await r.click('대조', '#guide-start');
    const titles = (want) => r.until(() => r.inside('대조', `[0, 1].every((n) => frames[n].document.querySelector('#view h1').textContent === '${want}')`), `both show ${want}`);
    for (let i = 0; i < 2; i++) {
      await r.inside('대조', 'location.hash = "#/rooms"');
      await titles('회의실');
      await r.inside('대조', 'frames[0].document.querySelector(\'[data-nav="tasks"]\').click()');
      await titles('할 일');
      await r.until(() => r.inside('대조', 'location.hash === "#/tasks"'), 'the comparison follows');
    }
    await r.until(() => r.inside('대조', '/^차이 1곳/.test(document.getElementById("toast").textContent)'), 'the difference is shown');
    clean(r);
  }));

  /** Waits until the briefing shows slide n. */
  const slideAt = (r, n) => r.until(async () => (await r.inside('브리핑', 'document.getElementById("count").textContent')).startsWith(`${n} / `), `slide ${n}`);

  test('the briefing works inside: its slides, the window of a screen, the words of the reports and the contents', () => reviews(async (r) => {
    await r.choose('브리핑');
    await slideAt(r, 1);
    await r.page.press('ArrowRight');
    await slideAt(r, 2);
    await r.click('브리핑', '#next');
    await slideAt(r, 3);
    await r.click('브리핑', '[data-page="modify"]');
    await r.until(() => r.inside('브리핑', 'frames[0].location.hash === "#/files" && frames[0].document.querySelector("#view h1").textContent.startsWith("자료실")'), 'the window opens the screen of the slide');
    assert.equal(await r.inside('브리핑', 'document.getElementById("liveTab").href'), `${r.address}#modify:/files`);
    await r.click('브리핑', '#liveClose');
    await r.click('브리핑', '.more');
    assert.match(await r.inside('브리핑', 'document.querySelector("#sheet .text").innerText'), /의견 O0\d[^]*개선 항목/);
    await r.click('브리핑', '#sheetClose');
    await r.click('브리핑', '#toc');
    await r.click('브리핑', '.toc li:nth-child(5) button');
    await slideAt(r, 5);
    assert.deepEqual(await r.shown(), ['브리핑', '브리핑', '#present', '검토 모음 - 브리핑']);
    clean(r);
  }));

  test('the new tab of the briefing shows the screen of this file', () => reviews(async (r) => {
    await r.ready('원본');
    await r.until(() => r.inside('원본', 'location.hash === "#/files" && document.querySelector("#view h1").textContent.startsWith("자료실")'), 'the place of the address');
    clean(r);
  }, { hash: '#mock:/files' }));

  test('an address with the number of a slide opens it, and again after the reader went on', () => reviews(async (r) => {
    await r.ready('브리핑');
    await slideAt(r, 5);
    await r.page.press('ArrowRight');
    await slideAt(r, 6);
    await r.page.run(() => { location.hash = '#present:5'; });
    await slideAt(r, 5);
    clean(r);
  }, { hash: '#present:5' }));

  test('the current and the improved screen have the real clock and new random numbers; the comparison does not', () => reviews(async (r) => {
    const drawn = [];
    for (const name of ['개선제안본', '원본']) {
      await r.choose(name);
      assert.ok(Math.abs(await r.inside(name, 'Date.now()') - await r.page.run(() => Date.now())) < 60000, name);
      drawn.push(await r.inside(name, 'Math.random()'));
    }
    assert.notEqual(drawn[0], drawn[1]);
    await r.choose('대조');
    assert.equal(await r.inside('대조', 'frames[0].eval("new Date().getFullYear() + new Date().getMonth() / 100")'), 2026.02);
  }));

  test('the storage of the reader stays as it is; without the shim it does not', async () => {
    const use = async (r) => {
      await r.page.run(() => { localStorage.setItem('onjari-state', '{"tasks":[]}'); sessionStorage.setItem('mine', '1'); });
      await r.page.goto(r.address);
      await r.choose('원본');
      const first = await r.inside('원본', 'state.tasks.length');
      if (first) await r.click('원본', '[data-later="t2"]');
      await r.inside('원본', 'save()');
      return [first, await r.page.run(() => [{ ...localStorage }, { ...sessionStorage }])];
    };
    await reviews(async (r) => assert.deepEqual(await use(r), [4, [{ 'onjari-state': '{"tasks":[]}' }, { mine: '1' }]]));
    const bare = changed(html, (d) => { const mock = embeddedDocuments(html)[4].html, n = d.pieces.push(gzipSync(mock).toString('base64')) - 1; d.documents[4].pieces = [n]; });
    await reviews(async (r) => { const [first, [local]] = await use(r); assert.equal(first, 0); assert.notEqual(local['onjari-state'], '{"tasks":[]}'); }, { page: bare });
  });

  /** The final file with another current and improved screen. */
  const showing = (screen) => reviewsPage({ ...Object.fromEntries(embeddedDocuments(html).map((d) => [d.file, d.html])), 'modify.html': screen, 'mock.html': screen }, { ...readRun(dir.path), input: { path: 'mock.html' } });
  const heading = (r, name, want) => r.until(async () => await r.inside(name, 'document.querySelector("h1").textContent') === want, `${name} shows ${want}`);

  test('a file of single-mockup moves through its pages in the current and the improved screen', async (t) => {
    const folder = mkdtempSync(join(tmpdir(), 'pf-paged-'));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    await reviews(async (r) => {
      for (const name of ['원본', '개선제안본']) {
        await r.choose(name);
        for (const [selector, want] of [['#first', '물품 상세 정보'], ['#help', '대여 도움말'], ['#back', '물품 상세 정보'], ['#list', '빌릴 수 있는 물품']]) {
          await r.click(name, selector);
          await heading(r, name, want);
          await r.ready(name);
        }
      }
      clean(r);
    }, { page: showing(readFileSync(writePagedMock(folder), 'utf8')) });
  });

  test('a page of a single-mockup file that opens in a window or a frame of its own says that it cannot be seen here, and is not the final file again', () => reviews(async (r) => {
    await r.page.goto(`${r.address}?id=1&__mp=detail.html`);
    const text = await r.page.run(() => document.body.innerText);
    assert.match(text, /이 파일에서 볼 수 없습니다\. 새 창으로 열렸으면 창을 닫고/);
    assert.doesNotMatch(text, /\.html/);
    assert.deepEqual([r.page.errors, await r.page.run(() => document.querySelectorAll('iframe').length)], [[], 0]);
  }));

  test('a screen that ends on something the page cannot read says which browsers to use, names no other file, and opens again from the start', async () => {
    // as in the comparison, see build-mirror.test.mjs: Firefox gives an error page and no load event for it. Here a document of
    // another origin has the same effect, once with the event and once without
    const page = showing('<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>화면</title></head><body><h1>처음 화면</h1><button id="away" onclick="location.href = \'data:text/html,<p>x\'">이동</button></body></html>');
    for (const [name, quiet] of [['원본', false], ['개선제안본', true]]) await reviews(async (r) => {
      const note = () => r.page.run(() => { const n = document.getElementById('note'); return n.hidden ? '' : n.textContent; });
      const pick = async (other) => { await r.page.click('#menu'); await r.page.click(`#list li:nth-child(${NAMES.indexOf(other) + 1}) button`); };
      const leave = async () => {
        await r.click(name, '#away');
        await r.until(() => r.page.run((n) => document.querySelector(`#stage iframe[title="${n}"]`).contentDocument === null, name), 'the frame is away');
        await r.until(async () => { const text = await note(); return /Chrome, Edge, Safari 로 여십시오/.test(text); }, 'the note');
        assert.doesNotMatch(await note(), /\.html|같은 폴더/);
        assert.equal(await r.page.run(() => document.querySelector('#note a')), null);
      };
      await r.choose(name);
      await r.inside(name, 'localStorage.setItem("kept", "1")');
      if (quiet) await r.page.run(() => { window.hold = (e) => e.stopPropagation(); document.addEventListener('load', window.hold, true); });
      await leave();
      if (quiet) await r.page.run(() => document.removeEventListener('load', window.hold, true));
      await r.choose('개선제안');
      assert.equal(await note(), '');
      await pick(name);
      assert.match(await note(), /Chrome, Edge, Safari/);
      if (!quiet) {
        // back with the button of the browser
        await r.page.run(() => history.back());
        await r.ready(name);
        await heading(r, name, '처음 화면');
        await leave();
      }
      await r.page.click('#note button');
      await r.ready(name);
      await heading(r, name, '처음 화면');
      assert.equal(await r.inside(name, 'localStorage.getItem("kept")'), null);
      assert.equal(await r.page.run(() => document.querySelectorAll('#stage iframe').length), 3);
      clean(r);
    }, { page });
  });

  test('from a folder of its own, opened as a file, every document opens', async (t) => {
    const alone = mkdtempSync(join(tmpdir(), 'pf-reviews-'));
    t.after(() => rmSync(alone, { recursive: true, force: true }));
    writeFileSync(join(alone, '옮긴 파일.html'), html);
    await reviews(async (r) => { await r.ready('대조'); for (const name of NAMES.slice(1)) await r.choose(name); clean(r); }, { url: pathToFileURL(join(alone, '옮긴 파일.html')).href });
  });

  test('a damaged document says so and sends the reader to no other file; the others still open', () => reviews(async (r) => {
    await r.page.click('#menu');
    await r.page.click('#list li:nth-child(5) button');
    await r.until(() => r.page.run(() => /열지 못했습니다.*다시 받거나/.test(document.getElementById('note').textContent)), 'the message');
    assert.equal(await r.page.run(() => document.querySelector('#note a')), null);
    await r.choose('개선제안본');
    assert.equal(await r.inside('개선제안본', 'state.tasks.length'), 4);
    assert.ok(r.page.errors.length > 0);
  }, { page: changed(html, (d) => { const n = d.documents[4].pieces[0]; d.pieces[n] = `${d.pieces[n].slice(0, 400)}AAAA${d.pieces[n].slice(404)}`; }) }));
});
