// briefing-viewer.test.mjs: the page of the briefing in a real browser, with data made by hand in the shape that
// build-briefing.mjs gives it: moving through the slides, the window with the screens, what it says about each case, its
// layout, and what it leaves alone. Skips with the reason when no Chrome, Edge or Chromium is found.
import { strict as assert } from 'node:assert';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SKIP } from '../../../scripts/test-fixtures/persona-browser.mjs';
import { writePagedMock } from '../../../scripts/test-fixtures/persona-paged.mjs';
import { openBrowser } from './lib/browser-adapter.mjs';
import { dataOf, viewerPage } from './lib/build-mirror.mjs';
import { injectShim, jsonText, stripShim } from './lib/html-inject.mjs';
import { inlineAssets } from './lib/inline-assets.mjs';
import { serve } from './lib/static-server.mjs';

const SAMPLE = fileURLToPath(new URL('../assets/sample/', import.meta.url)), HASH_MOCK = readFileSync(join(SAMPLE, 'mock-hash.html'), 'utf8');
const MODIFY = HASH_MOCK.replace('>비우기<', '>모두 비우기<').replace('>할 일</a>', '>오늘 할 일</a>');
const WIDE = { w: 1440, h: 900, dpr: 1, mobile: false, touch: false }, PHONE = { w: 390, h: 844, dpr: 1, mobile: true, touch: false };
const TEST_ANSWER = '시험용 응답으로 진행한 실행. 사용자가 승인한 결과가 아님', NO_STATE = '개선 화면에는 이 창이 없어 만들 수 없음';
const DIFFERENT = '이 화면은 이 창에서 원래와 다르게 보일 수 있습니다.', FROM_START = '첫 화면부터 열립니다. 보던 화면까지 눌러서 옮기십시오.';
const BY_PATH = '주소의 경로로 화면을 옮기는 문서라 여기서는 눌러도 다른 화면으로 가지 않을 수 있습니다. mock.html 을 웹 서버에 올려 여십시오. 파일로 바로 열어도 옮겨지지 않습니다.';
const shimmed = (html) => injectShim(html, { file: 'mock-hash.html' });

/** The data of a small run: ten slides of three screens, the last screen on a phone. */
async function dataOfRun(browser) {
  const shots = {}, boxes = {};
  for (const [side, html] of [['cur', HASH_MOCK], ['aft', MODIFY]]) {
    const server = await serve({ html });
    try {
      for (const [name, route, viewport, selector] of [['S01-a', '#/tasks', WIDE, '[data-later="t2"]'], ['S02-a', '#/files', WIDE, '#file-query'], ['S03-a', '#/rooms', PHONE, 'h1']]) {
        const page = await browser.newPage({ url: server.url, viewport });
        await page.goto(server.url + route);
        const clip = { x: 0, y: 0, w: viewport.w, h: viewport.h };
        shots[`${side}-${name}`] = { src: `data:image/webp;base64,${(await page.shot({ format: 'webp', clip })).toString('base64')}`, top: 0, height: viewport.h };
        boxes[`${side}-${name}`] = await page.run((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; }, selector);
        await page.close();
      }
    } finally { await server.close(); }
  }
  const slide = (screen, given) => {
    const pointed = (side) => ({ shot: `${side}-${screen}-a`, boxes: given.at ? [boxes[`${side}-${screen}-a`]] : [], why: '' }), phone = screen === 'S03', { at: _, say, ...rest } = given;
    return { screen, state: 'a', caption: '처음 상태', width: phone ? 390 : 1440, height: phone ? 844 : 900, mobile: phone,
      opinion: say ? { id: say[0], text: say[1], object: '미루기 단추', age: 41, unplaced: '' } : null, who: say ? '총무 담당자' : '', when: say ? '아침 회의 전에 급하게 봄' : '', now: say ? '' : '할 일이 만든 차례로 놓여 늦은 일이 아래에 묻힘',
      head: '늦은 일을 목록의 맨 위로 올림', body: '나머지의 차례는 그대로 둠', items: [], result: null, reasons: [], cur: pointed('cur'), aft: pointed('aft'), route: { S01: '#/tasks', S02: '#/files', S03: '#/rooms' }[screen], windowNote: '', ...rest };
  };
  const unplaced = { id: 'O03', text: '어디를 눌러야 하는지 한참 찾았어요', object: '화면 전체', age: 58, unplaced: '화면에서 찾지 못함. 적은 단추가 이 화면에 없음' };
  return {
    title: '온자리 업무실', testAnswer: '', observations: [{ id: 'U01', text: '늦은 일이 어디 있는지 모르겠다' }],
    groups: [{ name: '업무', screens: ['S01', 'S02'] }, { name: '그 밖의 화면', screens: ['S03'] }],
    screens: { S01: { title: '할 일', wide: false, note: '<ul><li>관찰: 늦은 일에 표시가 있음</li></ul>' }, S02: { title: '자료실', wide: true, note: '' }, S03: { title: '회의실', wide: false, note: '' } },
    slides: [
      slide('S01', { route: '' }),
      slide('S01', { say: ['O01', '미루기 단추가 무엇을 미루는지 모르겠어요'], at: true, items: ['S01-1'], result: 'fixed' }),
      slide('S01', { say: ['O02', '늦은 일이 붉어서 바로 보여요'], at: true, result: 'kept' }),
      slide('S01', { say: ['O03', ''], opinion: unplaced, result: 'left' }),
      slide('S02', { say: ['O04', '찾는 칸이 작아요'], at: true, items: ['S02-1'], result: 'open', reasons: ['필요한 승인 기록이 없어 만들지 못함'], windowNote: DIFFERENT }),
      slide('S02', { say: ['O05', '비우기를 누르면 무엇이 비는지 몰라요'], at: true, items: ['S01-1', 'S02-1'], result: 'partly', reasons: ['단추의 글만 바뀜'] }),
      slide('S02', { items: ['S02-1'], result: 'open', aft: { shot: null, boxes: [], why: NO_STATE } }),
      slide('S03', { at: true, items: ['S01-1'], result: 'fixed' }),
      slide('S03', { say: ['O06', '빈 시간이 한눈에 안 들어와요'], at: true, result: 'left' }),
      slide('S01', { route: '', windowNote: FROM_START }),
    ],
    shots, details: { items: { 'S01-1': '<h3><span class="idb">S01-1</span>늦은 일이 아래에 묻힘</h3><h4>문제</h4><ul><li>만든 차례로 놓임</li></ul>', 'S02-1': '<h3><span class="idb">S02-1</span>찾는 칸이 좁음</h3><p>폭 150px</p>' },
      opinions: Object.fromEntries(['O01', 'O02', 'O03', 'O04', 'O05', 'O06'].map((id) => [id, `<p>41세 총무 담당자의 자세한 글 ${id}</p>`])) },
    record: [{ title: '핵심 사실', html: '<ul><li>개선 항목 2건</li></ul>' }], pages: { mock: shimmed(HASH_MOCK), modify: shimmed(MODIFY) }, source: { 'mock.html': '0' },
  };
}

describe('the briefing in a browser', { skip: SKIP, timeout: 600000 }, () => {
  let browser, html, alone;
  before(async () => {
    browser = await openBrowser();
    html = viewerPage('briefing', await dataOfRun(browser));
    alone = mkdtempSync(join(tmpdir(), 'pf-briefing-'));
    writeFileSync(join(alone, '옮긴 파일.html'), html);
  });
  after(async () => { await browser?.close(); if (alone) rmSync(alone, { recursive: true, force: true }); });

  /** The page with its data changed by `work`. */
  const changed = (work) => { const data = dataOf(html), old = jsonText(data); work(data); assert.ok(html.includes(old)); return html.replace(old, () => jsonText(data)); };
  /** The page with its code changed. */
  const edited = (from, to) => { assert.equal(html.split(from).length, 2, from); return html.replace(from, () => to); };

  async function briefing(work, { page: text = html, hash = '', url = null, viewport = WIDE } = {}) {
    const server = url ? null : await serve({ html: text }), address = url ?? server.url, page = await browser.newPage({ ...(url ? {} : { url: address }), viewport });
    const r = {
      page, address,
      async until(check, about) { for (const end = Date.now() + 15000; Date.now() < end; await new Promise((f) => { setTimeout(f, 50); })) if (await check().catch(() => false)) return; assert.fail(about); },
      count: () => page.run(() => document.getElementById('count').textContent),
      /** Runs code in the screen of the window, or null while it is not there. */
      inside: (code) => page.run((c) => { const f = document.querySelector('.frame iframe'); return f?.contentWindow.location.href.startsWith('about:srcdoc') && f.contentDocument.readyState === 'complete' ? f.contentWindow.eval(c) : null; }, code),
      heading: (want) => r.until(async () => await r.inside('document.querySelector("h1").textContent') === want, `the window shows ${want}`),
      open: (id) => page.click(`[data-page="${id}"]`),
      close: () => page.click('#liveClose'),
      async click(selector) {
        const p = await page.run((s) => { const f = document.querySelector('.frame iframe'), a = f.getBoundingClientRect(), k = a.width / f.offsetWidth, el = f.contentDocument.querySelector(s); el.scrollIntoView({ block: 'center' }); const b = el.getBoundingClientRect(); return { x: a.left + (b.left + b.width / 2) * k, y: a.top + (b.top + b.height / 2) * k }; }, selector);
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...p, ...(type === 'mouseMoved' ? {} : { button: 'left', clickCount: 1 }) });
      },
      go: (n) => page.run((i) => document.querySelector(`#parts button[data-i="${i}"]`).click(), n - 1),
      /** Whether an element with this text can be read on the screen now. */
      seen: (text, within = 'body') => page.run(({ t, s }) => [...document.querySelectorAll(`${s} *`)].some((el) => {
        const b = el.getBoundingClientRect(), at = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
        return !['SCRIPT', 'STYLE'].includes(el.tagName) && [...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.includes(t)) && el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && b.width > 0 && b.right <= innerWidth && b.bottom <= innerHeight && el.contains(at);
      }), { t: text, s: within }),
    };
    try { await page.goto(address + hash); await work(r); } finally { await page.close(); await server?.close(); }
  }
  const clean = (r) => { assert.deepEqual(r.page.errors, []); assert.deepEqual(r.page.requests.filter((q) => q.url !== r.address && !q.url.endsWith('/favicon.ico')), []); };
  const file = () => pathToFileURL(join(alone, '옮긴 파일.html')).href;

  test('from a file alone and from a web server, the new tab opens the same screen of the same file and leaves the storage alone', async () => {
    for (const url of [file(), null]) await briefing(async (r) => {
      await r.page.run(() => { localStorage.setItem('onjari-state', 'mine'); });
      await r.go(5);
      await r.open('modify');
      await r.heading('자료실');
      await r.page.click('#liveTab');
      const address = `${r.address}#modify:/files`, tabs = async () => (await r.page.send('Target.getTargets')).targetInfos.filter((t) => t.url === address).map((t) => t.title);
      await r.until(async () => (await tabs())[0] === '개선안 화면 - 온자리 업무실', 'the tab opens');
      clean(r);
      // the same address again, in a page that the test can look into
      await briefing(async (tab) => {
        await tab.heading('자료실');
        assert.deepEqual(await tab.inside('[location.hash, document.body.textContent.includes("오늘 할 일"), innerWidth, innerHeight]'), ['#/files', true, 1440, 900]);
        await tab.page.run(() => localStorage.setItem('onjari-state', 'mine'));
        await tab.inside('save()');
        assert.deepEqual(await tab.page.run(() => ({ ...localStorage })), { 'onjari-state': 'mine' });
        assert.deepEqual(tab.page.errors, []);
      }, { url: address });
    }, { url });
  });

  test('buttons and nine keys move through the slides and stop at both ends', () => briefing(async (r) => {
    assert.equal(await r.count(), '1 / 10');
    for (const key of ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace']) { await r.page.press(key); assert.equal(await r.count(), '1 / 10', key); }
    let n = 1;
    for (const [key, way] of [['ArrowRight', 1], ['ArrowDown', 1], ['PageDown', 1], ['Space', 1], ['Enter', 1], ['ArrowLeft', -1], ['ArrowUp', -1], ['PageUp', -1], ['Backspace', -1]]) { await r.page.press(key); n += way; assert.equal(await r.count(), `${n} / 10`, key); }
    await r.page.click('#next');
    assert.equal(await r.count(), '3 / 10');
    await r.page.press('Space'); // not the button that the mouse has pressed
    assert.equal(await r.count(), '4 / 10');
    await r.page.click('#prev');
    assert.deepEqual([await r.count(), new URL(await r.page.run(() => location.href)).hash], ['3 / 10', '#3']);
    await r.page.press('End');
    for (const key of ['ArrowRight', 'ArrowDown', 'PageDown', 'Space', 'Enter']) { await r.page.press(key); assert.equal(await r.count(), '10 / 10', key); }
    assert.deepEqual(await r.page.run(() => [document.getElementById('prev').disabled, document.getElementById('next').disabled]), [false, true]);
    await r.page.press('Home');
    assert.deepEqual([await r.count(), await r.page.run(() => document.getElementById('prev').disabled)], ['1 / 10', true]);
    clean(r);
  }));

  test('on a narrow page the keys scroll to the words below before they move on, and the others move at once', () => briefing(async (r) => {
    const top = () => r.page.run(() => document.scrollingElement.scrollTop), end = await r.page.run(() => document.scrollingElement.scrollHeight - innerHeight);
    await r.page.press('ArrowDown');
    assert.deepEqual([await r.count(), await top()], ['2 / 10', 40]);
    let presses = 0;
    for (; await top() < end - 1 && presses < 9; presses++) await r.page.press('PageDown');
    assert.ok(presses > 0 && presses < 9, `${presses} presses to ${end}`);
    assert.equal(await r.count(), '2 / 10', 'the words below come first');
    await r.page.press('PageDown');
    assert.deepEqual([await r.count(), await top()], ['3 / 10', 0]);
    await r.page.press('ArrowUp');
    assert.equal(await r.count(), '2 / 10', 'nothing is above');
    // the other keys move at once, and what was scrolled before does not go on below the top of the new slide
    await r.page.press('PageDown');
    assert.ok(await top() > 0);
    await r.page.press('ArrowRight');
    assert.equal(await r.count(), '3 / 10');
    const tops = await r.page.run(async () => { const list = []; for (const from = performance.now(); performance.now() - from < 500;) { list.push(document.scrollingElement.scrollTop); await new Promise((f) => { requestAnimationFrame(f); }); } return list; });
    assert.deepEqual([...new Set(tops)], [0]);
  }, { hash: '#2', viewport: { ...WIDE, w: 800, h: 600 } }));

  test('a window that the keyboard opened gives its button back, and one that the mouse opened does not', () => briefing(async (r) => {
    const focused = () => r.page.run(() => document.activeElement.id || document.activeElement.tagName), shut = () => r.until(() => r.page.run(() => !document.querySelector('dialog[open]')), 'the window is closed');
    for (const id of ['record', 'toc']) {
      await r.page.run((name) => document.getElementById(name).focus(), id);
      await r.page.press('Enter');
      await r.page.press('Escape');
      await shut();
      assert.equal(await focused(), id);
      await r.page.click(`#${id}`);
      await r.page.press('Escape');
      await shut();
      await r.until(async () => await focused() === 'BODY', 'the space bar goes to the next slide');
    }
  }));

  test('the button for the whole screen is there only where the browser can do it', async () => {
    const hidden = (r) => r.page.run(() => document.getElementById('full').hidden);
    await briefing(async (r) => assert.equal(await hidden(r), !await r.page.run(() => document.fullscreenEnabled)));
    await briefing(async (r) => { assert.equal(await hidden(r), true); assert.equal(await r.count(), '1 / 10'); clean(r); }, { page: html.replace('<script>', '<script>Object.defineProperty(Document.prototype, "fullscreenEnabled", { value: undefined });') });
  });

  test('the window opens at the screen of the slide, also when it is opened again as soon as it is closed', async () => {
    const again = (r) => r.page.run(async () => { const press = () => document.querySelector('[data-page="mock"]').click(); press(); document.getElementById('live').close(); press(); await new Promise((f) => { setTimeout(f, 300); }); return document.querySelectorAll('#live .frame iframe').length; });
    await briefing(async (r) => {
      for (const [n, id, route, want] of [[2, 'mock', '#/tasks', '할 일'], [5, 'mock', '#/files', '자료실'], [5, 'modify', '#/files', '자료실'], [1, 'modify', '', '할 일']]) {
        await r.go(n);
        await r.open(id);
        await r.heading(want);
        if (route) assert.equal(await r.inside('location.hash'), route);
        assert.equal(await r.inside('document.body.textContent.includes("오늘 할 일")'), id === 'modify');
        await r.close();
      }
      assert.equal(await again(r), 1);
      await r.heading('할 일');
      await r.page.press('Escape');
      await r.until(() => r.page.run(() => !document.querySelector('.frame iframe')), 'a closed window lets go of its screen');
      clean(r);
    });
    await briefing(async (r) => assert.equal(await again(r), 0), { page: edited('if (live.open) return;', '') });
  });

  test('the storage of the reader stays as it is, from a file and from a web server; without the shim it does not', async () => {
    const use = async (r) => {
      await r.page.run(() => { localStorage.clear(); localStorage.setItem('onjari-state', '{"tasks":[]}'); sessionStorage.setItem('mine', '1'); });
      await r.go(2);
      await r.open('mock');
      await r.heading('할 일');
      const first = await r.inside('state.tasks.length');
      if (first) await r.click('[data-later="t2"]');
      await r.inside('save()');
      return [first, await r.page.run(() => [{ ...localStorage }, { ...sessionStorage }])];
    };
    for (const url of [file(), null]) await briefing(async (r) => { assert.deepEqual(await use(r), [4, [{ 'onjari-state': '{"tasks":[]}' }, { mine: '1' }]]); clean(r); }, { url });
    const bare = changed((d) => { d.pages.mock = stripShim(d.pages.mock); });
    writeFileSync(join(alone, 'bare.html'), bare);
    for (const url of [pathToFileURL(join(alone, 'bare.html')).href, null]) await briefing(async (r) => { const [first, [local]] = await use(r); assert.equal(first, 0); assert.notEqual(local['onjari-state'], '{"tasks":[]}'); }, { page: bare, url });
  });

  test('E11: links to its own file, a mock that moves by history and hash, and one that moves by path open in the window', async () => {
    const dir = join(SAMPLE, 'mock-history'), at = 'http://127.0.0.1/', read = (name, kind) => [at + name, { kind, data: readFileSync(join(dir, name)) }];
    const files = new Map([read('style.css', 'css'), read('app.js', 'js'), read('logo.svg', 'img')]), history = (name) => injectShim(inlineAssets(readFileSync(join(dir, name), 'utf8'), { url: at + name, files, root: dir }).html, { file: name });
    const own = '<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>a</title></head><body><h1>처음</h1><a id="go" href="own.html#/둘">둘째 화면</a><script>onhashchange = () => { document.querySelector("h1").textContent = decodeURIComponent(location.hash); };</script></body></html>';
    const show = (mock, route, note, work) => briefing(async (r) => { await r.open('mock'); await work(r); clean(r); }, { page: changed((d) => { d.pages.mock = mock; Object.assign(d.slides[0], { route, windowNote: note }); }) });
    await show(injectShim(own, { file: 'own.html' }), '', '', async (r) => { await r.heading('처음'); await r.click('#go'); await r.heading('#/둘'); assert.equal(await r.page.run(() => document.getElementById('liveNote').hidden), true); });
    await show(history('index.html'), '#/visit-v2', '', async (r) => { await r.heading('Birch Lane workshop'); await r.click('[data-go="visits"]'); await r.heading('Visits'); });
    await show(history('path.html'), '', BY_PATH, async (r) => { await r.heading('Visits'); assert.ok(await r.seen(BY_PATH, '#live')); });
  });

  test('the five results are told by their names, an open one with its reasons, and a slide without one has no mark', () => briefing(async (r) => {
    const told = [], colours = {};
    for (let n = 1; n <= 10; n++) { await r.go(n); const [name = '', colour] = await r.page.run(() => [...document.querySelectorAll('#right .tag')].flatMap((t) => [t.textContent, getComputedStyle(t).color])); told.push(name); colours[name] = colour; }
    assert.deepEqual(told, ['', '고침', '그대로 둠', '고치지 않음', '미해소', '일부 고침', '미해소', '고침', '고치지 않음', '']);
    for (const name of ['미해소', '일부 고침', '고치지 않음']) assert.notEqual(colours[name], colours['고침'], name);
    await r.go(5);
    assert.ok(await r.seen('필요한 승인 기록이 없어 만들지 못함', '#right') && await r.seen('미해소', '#right'));
    await r.go(6);
    assert.ok(await r.seen('단추의 글만 바뀜', '#right'));
    await r.go(2);
    assert.equal(await r.page.run(() => document.querySelectorAll('#right .why').length), 0);
    clean(r);
  }));

  test('E4: an opinion without a place has no box and says why; E9: a state that cannot be made says why where its picture would be', () => briefing(async (r) => {
    const drawn = () => r.page.run(() => [...document.querySelectorAll('.view')].map((v) => [v.querySelectorAll('.box').length, v.querySelectorAll('img.on').length]));
    await r.go(2);
    assert.deepEqual(await drawn(), [[1, 1], [1, 1]]);
    await r.go(4);
    assert.deepEqual(await drawn(), [[0, 1], [0, 1]]);
    assert.ok(await r.seen('화면에서 찾지 못함. 적은 단추가 이 화면에 없음', '#left'));
    await r.go(7);
    assert.deepEqual(await drawn(), [[0, 1], [0, 0]]);
    assert.ok(await r.seen(NO_STATE, '.view[data-side="aft"]'));
    await r.go(6);
    assert.equal(await r.seen(NO_STATE), false);
    clean(r);
  }));

  test('E11: the window says that a screen may look different or opens from the start; the others say nothing', () => briefing(async (r) => {
    for (const [n, note] of [[5, DIFFERENT], [10, FROM_START], [2, '']]) {
      await r.go(n);
      await r.open('mock');
      await r.heading(n === 5 ? '자료실' : '할 일');
      if (note) assert.ok(await r.seen(note, '#live'), note);
      assert.deepEqual(await r.page.run(() => { const p = document.getElementById('liveNote'), f = document.querySelector('.frame').getBoundingClientRect(); return [p.textContent, p.hidden, f.bottom <= innerHeight]; }), [note, !note, true]);
      await r.close();
    }
  }));

  test('E12: a run with test answers says so on the first slide and in the record; another run does not', async () => {
    const page = changed((d) => { d.testAnswer = TEST_ANSWER; }), record = async (r) => { await r.page.click('#record'); return r.seen(TEST_ANSWER, '#sheet'); };
    for (const viewport of [WIDE, { ...WIDE, w: 1440, h: 760 }]) await briefing(async (r) => {
      assert.ok(await r.seen(TEST_ANSWER, '#left') && await r.seen('실제 사용자 관찰: 늦은 일이 어디 있는지 모르겠다', '#left'));
      await r.go(2);
      assert.equal(await r.seen(TEST_ANSWER), false);
      assert.ok(await record(r));
    }, { page, viewport });
    await briefing(async (r) => { assert.equal(await r.seen(TEST_ANSWER), false); assert.equal(await record(r), false); });
    // also when the first slide is an opinion, on a phone screen
    await briefing(async (r) => assert.ok(await r.seen(TEST_ANSWER, '#left') && await r.seen('실제 사용자 관찰: 늦은 일이', '#left')), { page: changed((d) => { d.testAnswer = TEST_ANSWER; d.slides.unshift(d.slides[8]); }) });
  });

  test('many or long observations and reasons leave the two screens their room, and nothing lies under the buttons', async () => {
    const many = Array.from({ length: 15 }, (_, i) => `관찰 ${i + 1}. 늦은 일이 어디 있는지 모르겠다`), long = [1, 2, 3].map((n) => `긴 관찰 ${n}. ${'늦은 일이 목록의 어디에 있는지 한참 찾다가 그만두었다고 함. '.repeat(12)}`);
    const place = () => { const rect = (s) => document.querySelector(s).getBoundingClientRect(), left = document.getElementById('left'), foot = rect('footer').top; left.scrollTop = left.scrollHeight; return { view: rect('.view').height, inside: rect('#left').bottom <= foot + 1 && rect('#right').bottom <= foot + 1, end: left.lastElementChild.getBoundingClientRect().bottom <= rect('#left').bottom + 1, wide: left.scrollWidth <= left.clientWidth }; };
    for (const observations of [many, long]) for (const h of [900, 700]) for (const first of [0, 7]) await briefing(async (r) => {
      const at = await r.page.run(place), about = JSON.stringify([observations.length, h, first, at]);
      assert.ok(at.view >= h * .3 && at.inside && at.end && at.wide, about);
      assert.ok(await r.seen(`실제 사용자 관찰 ${observations.length}건 가운데 2건. 모두 검토 기록에 있음`, '#left'), about);
      clean(r);
    }, { page: changed((d) => { d.observations = observations.map((text, i) => ({ id: `U${i + 1}`, text })); d.slides.unshift(d.slides[first]); }), viewport: { ...WIDE, h } });
    await briefing(async (r) => {
      await r.go(5);
      const at = await r.page.run(() => { const right = document.getElementById('right'), rect = (s) => document.querySelector(s).getBoundingClientRect(); right.scrollTop = right.scrollHeight; return [rect('.view').height >= innerHeight * .3, rect('#right').bottom <= rect('footer').top + 1, rect('#right .body').bottom <= rect('#right').bottom + 1]; });
      assert.deepEqual(at, [true, true, true]);
    }, { page: changed((d) => { d.slides[4].reasons = Array.from({ length: 14 }, (_, i) => `개선 ${i + 1}: 필요한 승인 기록이 없어 만들지 못함`); }), viewport: { ...WIDE, h: 700 } });
  });

  test('E10: the layout follows the screen of each slide, and so does the size of the window', () => briefing(async (r) => {
    const look = () => r.page.run(() => { const [a, b] = [...document.querySelectorAll('.view')].map((v) => v.getBoundingClientRect()), l = document.getElementById('left').getBoundingClientRect(), i = document.querySelector('.view img.on').getBoundingClientRect(); return { phone: document.body.classList.contains('phone'), tall: a.height > a.width, beside: l.right <= a.left + 1, below: l.top >= a.bottom - 1, fits: Math.abs(a.width - 4 - i.width) < 2, same: a.width === b.width }; });
    const wide = { phone: false, tall: false, beside: false, below: true, fits: true, same: true }, phone = { phone: true, tall: true, beside: true, below: false, fits: true, same: true };
    for (const [n, want] of [[7, wide], [8, phone], [9, phone], [10, wide], [8, phone], [1, wide]]) { await r.go(n); assert.deepEqual(await look(), want, `slide ${n}`); }
    for (const [n, width] of [[8, 390], [5, 1440]]) {
      await r.go(n);
      await r.open('mock');
      await r.heading(n === 8 ? '회의실' : '자료실');
      assert.equal(await r.inside('document.documentElement.clientWidth'), width);
      await r.close();
    }
    clean(r);
  }));

  test('E14: after moving through the pages of a single-mockup file, the window of another slide opens its own screen', async (t) => {
    const folder = mkdtempSync(join(tmpdir(), 'pf-paged-'));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    const paged = injectShim(readFileSync(writePagedMock(folder), 'utf8'), { file: 'paged.html' });
    await briefing(async (r) => {
      await r.go(10);
      await r.open('mock');
      await r.heading('빌릴 수 있는 물품');
      assert.ok(await r.seen(FROM_START, '#live'));
      for (const [selector, want] of [['#first', '물품 상세 정보'], ['#help', '대여 도움말'], ['#back', '물품 상세 정보']]) { await r.click(selector); await r.heading(want); }
      await r.close();
      await r.go(1);
      await r.open('mock');
      await r.heading('빌릴 수 있는 물품');
      clean(r);
    }, { page: changed((d) => { d.pages.mock = paged; }) });
  });

  test('E14: a screen that ends on something the page cannot read says so and opens again', async () => {
    // as in build-reviews.test.mjs: a document of another origin stands for the error page of Firefox, once without a load event
    const away = '<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>화면</title></head><body><h1>처음 화면</h1><button id="away" onclick="location.href = \'data:text/html,<p>x\'">이동</button></body></html>', page = changed((d) => { d.pages.mock = shimmed(away); });
    for (const [quiet, hash] of [[false, ''], [true, ''], [false, '#mock']]) await briefing(async (r) => {
      if (!hash) await r.open('mock');
      await r.heading('처음 화면');
      if (quiet) await r.page.run(() => { window.hold = (e) => e.stopPropagation(); document.addEventListener('load', window.hold, true); });
      await r.click('#away');
      await r.until(() => r.seen('화면을 옮겨 보려면 이 파일을 Chrome, Edge, Safari 로 여십시오'), 'the note');
      if (quiet) await r.page.run(() => document.removeEventListener('load', window.hold, true));
      await r.page.click('.away button');
      await r.heading('처음 화면');
      assert.equal(await r.page.run(() => document.querySelector('.away').hidden), true);
      if (!hash) { await r.close(); await r.open('modify'); await r.heading('할 일'); assert.equal(await r.page.run(() => document.querySelector('.away').hidden), true); }
      clean(r);
    }, { page, hash });
  });

  test('a page of a single-mockup file that opens in a window of its own says that it cannot be seen here, and is not the briefing again', () => briefing(async (r) => {
    await r.page.goto(`${r.address}?id=1&__mp=detail.html`);
    assert.equal(await r.page.run(() => document.body.innerText), '이 쪽은 이 파일에서 볼 수 없습니다. 새 창으로 열렸으면 창을 닫고 보던 화면으로 돌아가십시오.');
    assert.deepEqual([r.page.errors, await r.page.run(() => document.querySelectorAll('iframe').length)], [[], 0]);
  }));

  test('at every width nothing is wider than the page, both screens have the same scale, and the improvement stands on its own colour', async () => {
    for (const w of [1440, 860, 390]) await briefing(async (r) => {
      for (let n = 1; n <= 10; n++) {
        await r.go(n);
        const { over, scales, colour } = await r.page.run(() => ({ over: [document.documentElement, document.body, ...document.querySelectorAll('header, main, footer, .plain, .answer')].map((e) => e.scrollWidth - e.clientWidth), colour: getComputedStyle(document.querySelector('.answer')).backgroundColor,
          scales: [...document.querySelectorAll('.cam')].filter((c) => c.querySelector('img.on')).map((c) => new DOMMatrix(getComputedStyle(c).transform).a) }));
        assert.ok(over.every((x) => x <= 0), `${w}, slide ${n}: ${over}`);
        assert.equal(new Set(scales).size, 1, `${w}, slide ${n}: ${scales}`);
        assert.equal(colour, 'rgb(255, 245, 217)'); // #fff5d9
      }
      for (const open of ['#toc', '#record', '[data-page="mock"]']) {
        await r.page.click(open);
        assert.deepEqual(await r.page.run(() => { const d = document.querySelector('dialog[open]'), b = d.getBoundingClientRect(); return [b.left >= 0, b.right <= innerWidth, b.bottom <= innerHeight, d.scrollWidth <= d.clientWidth, document.documentElement.scrollWidth <= innerWidth]; }), Array(5).fill(true), `${w} ${open}`);
        await r.page.press('Escape');
      }
      clean(r);
    }, { viewport: { ...WIDE, w } });
  });

  test('the details, the contents and the record hold the words of the reports; E5 marks its screens, E6 leaves out what is empty', () => briefing(async (r) => {
    const text = (s) => r.page.run((q) => document.querySelector(q).innerText.replace(/\s+/g, ' ').trim(), s);
    await r.go(2);
    await r.page.click('#right .more');
    assert.match(await text('#sheet .text'), /^의견 O01 미루기 단추가 무엇을 미루는지 모르겠어요 41세 총무 담당자의 자세한 글 O01 개선 항목 S01-1\s?늦은 일이 아래에 묻힘 .*할 일 화면을 보며 적은 것 관찰: 늦은 일에 표시가 있음$/);
    await r.page.click('#sheetClose');
    await r.go(3);
    await r.page.click('#right .more');
    assert.match(await text('#sheet .text'), /고칠 점이 없는 의견이라 항목이 없음/);
    await r.page.press('Escape');
    const header = () => text('header h1 + .marks');
    assert.equal(await header(), '');
    await r.go(5);
    assert.equal(await header(), '화면 전반의 예시');
    await r.page.click('#right .more');
    assert.doesNotMatch(await text('#sheet .text'), /보며 적은 것|undefined/);
    await r.page.press('Escape');
    await r.go(8);
    assert.equal(await header(), '그 밖의 화면');
    await r.page.click('#toc');
    assert.match(await text('#sheet .text'), /^업무 S01 할 일 1 .*S02 자료실 화면 전반의 예시 5 .*그 밖의 화면 S03 회의실 8 /);
    await r.page.click('#sheet ul:nth-of-type(1) li:nth-child(2) button');
    assert.equal(await r.count(), '2 / 10');
    await r.page.click('#record');
    assert.match(await text('#sheet .text'), /^개선 항목 목록 S01-1 늦은 일이 아래에 묻힘 2번째 장 S02-1 찾는 칸이 좁음 5번째 장 핵심 사실 개선 항목 2건$/);
    clean(r);
  }));

  test('the number of the slide is in the address, also inside another page, where the new tab leads to the address of that page', async () => {
    await briefing(async (r) => {
      assert.equal(await r.count(), '5 / 10');
      await r.page.run(() => { location.hash = '#7'; });
      await r.until(async () => await r.count() === '7 / 10', 'the address leads to its slide');
      await r.page.run(() => { location.hash = '#mock:/files'; });
      await r.heading('자료실');
    }, { hash: '#5' });
    const outer = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>a</title></head><body><iframe id="f" style="width:1300px;height:800px"></iframe><script>f.srcdoc = ${jsonText(html)};</script></body></html>`;
    await briefing(async (r) => {
      const inner = (c) => r.page.run((code) => document.getElementById('f').contentWindow.eval(code), c), at = () => inner('[location.href, document.getElementById("count").textContent]');
      await r.until(async () => (await at())[1] === '1 / 10', 'the briefing opens');
      for (let i = 0; i < 2; i++) {
        await inner('location.hash = "#5"');
        await r.until(async () => (await at()).join() === 'about:srcdoc#5,5 / 10', 'the fifth slide');
        await inner('document.getElementById("next").click()');
        assert.deepEqual(await at(), ['about:srcdoc#6', '6 / 10']);
      }
      await inner('document.querySelector("[data-page=mock]").click()');
      assert.equal(await inner('document.getElementById("liveTab").href'), `${r.address}#mock:/files`);
      await r.until(() => inner('document.querySelector(".frame iframe").contentDocument.querySelector("h1").textContent === "자료실"'), 'the window opens');
      clean(r);
    }, { page: outer });
  });
});
