// build-mirror.test.mjs: mirror.html from a run, and in a real browser what it does with the neutral mocks: repeated
// clicks and typing, routes, the magnifier, the guide, and the fixed clock and random numbers. The browser part skips
// with the reason when no Chrome, Edge or Chromium is found.
import { strict as assert } from 'node:assert';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SKIP } from '../../../scripts/test-fixtures/persona-browser.mjs';
import { writePagedMock } from '../../../scripts/test-fixtures/persona-paged.mjs';
import { openBrowser } from './lib/browser-adapter.mjs';
import { dataOf, mirrorPage, mirrorProblems, shutPlaces, viewerPage } from './lib/build-mirror.mjs';
import { inlineAssets } from './lib/inline-assets.mjs';
import { iconFile } from './lib/report-kit.mjs';
import { readJson, readRun, writeJson } from './lib/run-state.mjs';
import { serve } from './lib/static-server.mjs';
import { decodePng } from './png.mjs';
import { change, item, keptWording, otherWording, pf } from './checkpoint-fixtures.mjs';
import { finishedRun, ok } from './report-fixtures.mjs';

const SAMPLE = fileURLToPath(new URL('../assets/sample/', import.meta.url)), HASH_MOCK = readFileSync(join(SAMPLE, 'mock-hash.html'), 'utf8');
const RUN = { input: { path: 'mock-hash.html' }, clock: { startAt: '2026-03-02T01:00:00.000Z', timezone: 'Asia/Seoul' }, randomSeed: 'one', viewports: [{ id: 'desktop', w: 1440, h: 900, dpr: 2, mobile: false, touch: false }] };

/** The text of a file of single-mockup with several pages, made for the tests. */
function pagedMock(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pf-paged-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return readFileSync(writePagedMock(dir), 'utf8');
}

// ---------- the command ----------

const PREFLIGHT = { schemaVersion: 1, headCount: 0, routing: 'none', editability: 'source', editabilityEvidence: { samples: 2, traced: 2, markerSurvivedRerender: null }, scriptKinds: [], external: [], storage: [], titleWrites: 0, usesClock: false, usesRandom: false,
  frameBusting: false, csp: null, srcdocParity: { start: true, mismatchedStates: [] }, limits: [], verdict: 'supported' };
async function mirrorRun(t) {
  const dir = await finishedRun(t);
  writeJson(join(dir, 'preflight.json'), PREFLIGHT);
  return dir;
}

test('mirror holds the two documents of out/, and is not built again without a reason', async (t) => {
  const dir = await mirrorRun(t), file = join(dir, 'out/mirror.html');
  await ok(pf(dir, 'mirror'));
  const html = readFileSync(file, 'utf8'), data = dataOf(html);
  assert.deepEqual(mirrorProblems(dir), []);
  assert.equal(readRun(dir).phases.mirror.status, 'done');
  assert.match(data.left, /<script data-pf-shim>/);
  assert.deepEqual(data.changes, [{ item: item(1), sel: '#save', kind: 'change', text: '단추의 색' }]);
  assert.deepEqual(data.viewport, { w: 1440, h: 900 });
  assert.match((await ok(pf(dir, 'mirror'))).out, /다시 만들지 않음/);
  change(dir, 'diff-catalog.json', (v) => { v.entries[0].text = '단추의 글자색'; });
  assert.doesNotMatch((await ok(pf(dir, 'mirror'))).out, /다시 만들지 않음/);
  assert.equal(dataOf(readFileSync(file, 'utf8')).changes[0].text, '단추의 글자색');
  change(dir, 'preflight.json', (v) => { Object.assign(v, { verdict: 'limited', limits: [{ code: 'srcdoc-state', message: 'S01:a(#save)' }], srcdocParity: { start: true, mismatchedStates: ['S01:a'] } }); });
  await ok(pf(dir, 'mirror'));
  const limited = dataOf(readFileSync(file, 'utf8'));
  assert.equal(limited.unseen, 1);
  assert.match(limited.limits.join(), /1건 중 1건[^]*메모: 처음$/);
  // one letter of an embedded document
  assert.deepEqual(mirrorProblems(dir, html.replace('메모 (개선안)', '메모 (개선만)')), ['대조의 개선 화면이 out/modify.html 과 다름']);
  assert.throws(() => mirrorProblems(dir, '<p>x</p>'), /자료를 읽지 못함/);
});

test('words that were proposed and not built, because the user asked for something else or chose another option, are not told as built', async (t) => {
  const own = (change) => ({ answer: 'changed', userText: '나머지는 권고대로', changes: [{ target: item(3), ...change }] }), instead = '승인한 안 B: 저장하기';
  for (const [name, given, expected, before] of [['as recommended', { answer: 'approved' }, '저장 단추: 메모 저장'], ['a request', own({ instruction: '더 짧게' }), '저장 단추: 사용자 지시에 맞춤'], ['another option', own({ option: 'B' }), instead], ['another option and a request', own({ option: 'B', instruction: '더 짧게' }), '사용자 지시에 맞춤'], ['another option with a set', own({ option: 'B' }), instead, otherWording],
    ['kept, the first option', own({ option: 'A' }), '저장 단추: 메모 저장', keptWording], ['kept, the second option', own({ option: 'B' }), instead, keptWording]]) {
    const dir = await finishedRun(t, { given, before, more: (files) => { files['diff-catalog.json'].entries.push({ item: item(3), sel: '#save', kind: 'change', text: '저장 단추: 메모 저장', where: '메모(처음)' }); } });
    writeJson(join(dir, 'preflight.json'), PREFLIGHT);
    await ok(pf(dir, 'mirror'));
    assert.deepEqual(dataOf(readFileSync(join(dir, 'out/mirror.html'), 'utf8')).changes.map((c) => c.text), ['단추의 색', expected], name);
  }
});

test('a title that may speak of the option that was not built gives way to the approved one', async (t) => {
  for (const [option, expected] of [['A', '개선 1'], ['B', '승인한 안 B: 초록']]) {
    const dir = await finishedRun(t, { given: { answer: 'changed', userText: '나머지는 권고대로', changes: [{ target: item(1), option }] }, more: (files) => { files['diff-catalog.json'].entries.push(...[1, 6].map((n) => ({ item: item(n), sel: '#save', kind: 'change', text: `개선 ${n}`, where: '메모(처음)' }))); } });
    writeJson(join(dir, 'preflight.json'), PREFLIGHT);
    await ok(pf(dir, 'mirror'));
    assert.deepEqual(dataOf(readFileSync(join(dir, 'out/mirror.html'), 'utf8')).changes.map((c) => c.text), ['단추의 색', expected, '개선 6']);
  }
});

test('an improvement that cannot be opened has the name of the approved option when its title may speak of another one', async (t) => {
  for (const [option, expected] of [['A', 'S01-1 개선 1'], ['B', 'S01-1 초록 (승인한 안 B)']]) {
    const dir = await finishedRun(t, { given: { answer: 'changed', userText: '나머지는 권고대로', changes: [{ target: item(1), option }] } });
    writeJson(join(dir, 'preflight.json'), { ...PREFLIGHT, verdict: 'limited', limits: [{ code: 'srcdoc-state', message: 'S01:a(#save)' }], srcdocParity: { start: true, mismatchedStates: ['S01:a'] } });
    await ok(pf(dir, 'mirror'));
    const [line] = dataOf(readFileSync(join(dir, 'out/mirror.html'), 'utf8')).limits;
    assert.equal(line.split('확인하십시오: ')[1], expected);
  }
});

test('mirror stops when a file is missing, wrong or of another run', async (t) => {
  const dir = await mirrorRun(t), said = async (...args) => { const r = await pf(dir, 'mirror', ...args); return [r.code, r.err]; };
  assert.throws(() => mirrorProblems(dir), /mirror 를 먼저 실행/);
  assert.deepEqual((await said('--fast'))[0], 2);
  assert.match((await said('more'))[1], /모르는 인자: more/);
  const catalog = readJson(join(dir, 'diff-catalog.json'));
  change(dir, 'diff-catalog.json', (v) => { v.entries[0].kind = 'move'; });
  assert.match((await said()).join(), /^1,실패: diff-catalog.json .*kind/);
  change(dir, 'diff-catalog.json', (v) => { v.entries = catalog.entries; });
  writeFileSync(join(dir, 'out/mock.html'), '<p>x</p>');
  assert.match((await said()).join(), /^1,.*기준 문서가 아님/);
});

test('limits of frames, a touch screen and the size reach the page; others do not', () => {
  const limits = [{ code: 'srcdoc-state', message: 'S01:b' }, { code: 'web-font', message: '글꼴' }], page = (view) => dataOf(mirrorPage({ mock: '<p>a', modify: '<p>b', run: { ...RUN, viewports: [{ ...RUN.viewports[0], ...view }] }, limits, changes: [] }));
  assert.deepEqual(page({}).limits, ['S01:b']);
  const phone = page({ w: 390, h: 844, touch: true });
  assert.deepEqual([phone.viewport, phone.limits.length, /터치/.test(phone.limits[1])], [{ w: 390, h: 844 }, 2, true]);
});

/** Screens of a page that moves by path: the list opens, one of its states and the details do not. */
const SHUT = {
  preflight: { ...PREFLIGHT, srcdocParity: { start: true, mismatchedStates: ['S01:empty', 'S02:open'] }, limits: [{ code: 'srcdoc-state', message: 'S01:empty(button[data-go="report-v1"])' }, { code: 'path-routing', message: '경로' }, { code: 'shared-storage', message: 'cookie' }] },
  plan: { screens: [{ id: 'S01', title: '방문 목록', route: '/visits', states: [{ key: 'a', caption: '처음' }, { key: 'empty', caption: '모두 보고한 뒤' }] }, { id: 'S02', title: '방문 상세', route: '/visit-v1', states: [{ key: 'open', caption: '보고 전' }] }] },
  items: { items: [['S01-1', 'S01', 'empty', '빈 목록'], ['S01-2', 'S01', 'a', '글자 대비'], ['S02-1', 'S02', 'open', '단추 이름'], ['S02-2', 'S02', 'open', '하지 않음']].map(([id, screen, state, title]) => ({ id, screen, state, title, wording: [] })) },
  changes: ['S01-1', 'S01-2', 'S01-2', 'S02-1', 'DOC'].map((item) => ({ item, sel: 'p', kind: 'change', text: item })),
  decisions: { decisions: [] }, approval: { approvedItems: [] },
};
test('what cannot be opened is told with the names of screens and improvements, without keys and selectors', () => {
  const { limits, routes, unseen } = shutPlaces(SHUT), lines = limits.map((l) => l.message);
  assert.deepEqual(lines, ['구현한 개선 3건 중 2건은 이 창에서 볼 수 없습니다. 개선제안의 그림에서 확인하십시오: S01-1 빈 목록, S02-1 단추 이름', '이 문서는 주소의 경로로 화면을 옮기는데, 이 창에서는 경로를 바꿀 수 없습니다.',
    '열리지 않는 화면 - 방문 목록: 모두 보고한 뒤', '열리지 않는 화면 - 방문 상세: 보고 전', 'cookie']);
  assert.deepEqual([routes, unseen], [[{ route: '/visits', title: '방문 목록', open: true }, { route: '/visit-v1', title: '방문 상세', open: false }], 2]);
  // an improvement with words in a state that opens can be seen there
  const items = { items: SHUT.items.items.map((i) => (i.id === 'S02-1' ? { ...i, wording: [{ at: 'S01:a' }] } : i)) };
  assert.equal(shutPlaces({ ...SHUT, items }).unseen, 1);
  // but not when another option was approved: these are the words of the one that was not built
  const decisions = { decisions: [{ id: 'D01', pick: 'A', options: [{ id: 'A', text: '이름을 바꿈' }, { id: 'B', text: '설명을 더함' }], targets: [{ item: 'S02-1', defaultAction: 'implement' }] }] }, unseenWith = (option) => shutPlaces({ ...SHUT, items, decisions, approval: { approvedItems: [{ item: 'S02-1', option }] } }).unseen;
  assert.deepEqual([unseenWith('A'), unseenWith('B')], [1, 2]);
  // other reasons than the path, and no state at all
  const other = shutPlaces({ ...SHUT, preflight: { ...SHUT.preflight, limits: SHUT.preflight.limits.slice(0, 1) } });
  assert.deepEqual([other.routes, /^다르게 보이는 화면 - 방문 상세/.test(other.limits.at(-1).message)], [[], true]);
  const none = { ...PREFLIGHT, limits: [{ code: 'path-routing', message: '경로' }] };
  assert.deepEqual(shutPlaces({ ...SHUT, preflight: none }), { limits: none.limits, routes: [], unseen: 0 });
});

// ---------- in a browser ----------

/** In the page: the element of a frame and its middle in the window. frames[0] is the left one. */
const AT = ({ side, selector, index = 0 }) => {
  const frame = document.querySelectorAll('.view iframe')[side], el = frame.contentDocument.querySelectorAll(selector)[index];
  if (!el) return null;
  el.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  const f = frame.getBoundingClientRect(), r = el.getBoundingClientRect(), s = f.width / frame.offsetWidth;
  return { x: f.left + (r.left + r.width / 2) * s, y: f.top + (r.top + r.height / 2) * s };
};
const LEFT = 0, RIGHT = 1;

describe('mirror.html in a browser', { skip: SKIP, timeout: 600000 }, () => {
  let browser;
  before(async () => { browser = await openBrowser(); });
  after(() => browser?.close());

  /** Runs `work(m)` on a mirror of the two documents. m is the page with helpers for its frames. */
  async function mirror(work, { mock = HASH_MOCK, modify = mock, changes = [], limits = [], routes, unseen, view = {}, hash = '', edit = (html) => html, guide = false } = {}) {
    const html = edit(mirrorPage({ mock, modify, run: { ...RUN, viewports: [{ ...RUN.viewports[0], ...view }] }, limits, changes, routes, unseen }));
    const server = await serve({ html }), page = await browser.newPage({ url: server.url, viewport: { w: 1600, h: 900, dpr: 1, mobile: false, touch: false } });
    const m = {
      page,
      inside: (side, code) => page.run(({ s, c }) => window.frames[s].eval(c), { s: side, c: code }),
      both: async (code) => [await m.inside(LEFT, code), await m.inside(RIGHT, code)],
      /** Waits until `check` returns a value that is not false, and returns it. */
      async until(check, about) {
        let last;
        for (const end = Date.now() + 10000; Date.now() < end; await new Promise((r) => { setTimeout(r, 50); })) { last = await check(); if (last !== false && last !== null) return last; }
        assert.fail(`${about}: ${JSON.stringify(last)}`);
      },
      same: (code, value) => m.until(async () => { const got = await m.both(code).catch(() => ['the document is being opened']); return got.every((v) => JSON.stringify(v) === JSON.stringify(value)) || (m.last = got, false); }, `${code} is not ${JSON.stringify(value)} on both sides`).catch((e) => assert.fail(`${e.message} ${JSON.stringify(m.last)}`)),
      async mouse(side, selector, { click = true, index } = {}) {
        const p = await page.run(AT, { side, selector, index });
        assert.ok(p, `${selector} is there`);
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...p });
        if (click) for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...p, button: 'left', clickCount: 1 });
      },
      click: (side, selector, index) => m.mouse(side, selector, { index }),
      type: (text) => page.send('Input.insertText', { text }),
      hash: () => page.run(() => location.hash),
      areas: () => page.run(() => [...document.querySelectorAll('.layer')].map((l) => l.querySelectorAll('.difference').length)),
      toast: () => page.run(() => (document.getElementById('toast').hidden ? null : document.getElementById('toast').textContent)),
      async compare(expected) { await m.until(async () => expected.test(await m.toast() ?? ''), `the toast says ${expected}`).catch(async (e) => assert.fail(`${e.message} ${await m.toast()}`)); return m.toast(); },
    };
    try {
      await page.goto(server.url + hash);
      await m.until(() => m.both('document.readyState').then((r) => r.every((x) => x === 'complete') || false).catch(() => false), 'both documents open');
      if (!guide) await page.click('#guide-close');
      await work(m);
      assert.deepEqual(page.errors, []);
      assert.deepEqual(page.requests.filter((r) => r.url !== server.url + hash.split('#')[0] && !r.url.endsWith('/favicon.ico')), []);
    } finally { await page.close(); await server.close(); }
  }
  const titleIn = 'document.querySelector("#view h1").textContent';

  test('clicks, typing, a form, a check box, a label and Escape reach the other side, from either one', () => mirror(async (m) => {
    await m.click(LEFT, '[data-open="task:t2"]');
    await m.same('document.querySelector(".drawer h2")?.textContent', '신규 입사자 자리 배치표 작성');
    await m.page.press('Escape');
    await m.same('document.querySelectorAll(".drawer").length', 0);
    await m.click(RIGHT, '[data-check="t1"]');
    await m.same('state.tasks.map((t) => t.done)', [true, false, false, true]);
    await m.click(RIGHT, '[data-nav="requests"]');
    await m.same(titleIn, '업무 요청');
    assert.equal(await m.hash(), '#/requests');
    await m.click(LEFT, '#new-request');
    await m.same(titleIn, '새 요청');
    await m.click(LEFT, 'label[for="req-name"]');
    await m.type('책상 ');
    await m.type('교체');
    await m.same('document.getElementById("req-name").value', '책상 교체');
    assert.equal(await m.page.run(() => document.activeElement.title), '현재 화면'); // the reader types where the click was
    await m.page.press('Enter');
    await m.same('[document.querySelectorAll(".entry").length, document.querySelector(".entry .name").textContent]', [4, '책상 교체']);
  }));

  test('a span in a label toggles its box once on both sides, and a value list and scrolling follow', () => {
    const mock = `<!doctype html><title>a</title><label><span id="s">받기</span><input type="checkbox" id="c"></label><select id="v"><option>1<option>2</select><div style="height:5000px">x</div>
      <script>let n = 0; document.getElementById('c').onchange = () => { n++; };</script>`;
    return mirror(async (m) => {
      await m.click(LEFT, '#s');
      await m.same('[document.getElementById("c").checked, n]', [true, 1]);
      await m.page.press('Tab');
      await m.page.press('2'); // an arrow opens the list on macOS and changes nothing yet
      await m.same('document.getElementById("v").value', '2');
      await m.inside(LEFT, 'scrollTo(0, 1500)');
      await m.until(async () => { const [a, b] = await m.both('Math.round(scrollY)'); return a === 1500 && Math.abs(a - b) < 3; }, 'both scrolled');
    }, { mock });
  });

  const page = (body, script = '') => `<!doctype html><title>a</title><body>${body}<script>const log = []; ${script}</script>`;
  const PRESSED = 'document.onclick = (e) => { const b = e.target.closest("button"); if (b) log.push(b.textContent); };';

  test('after a control was removed, moved or renamed the click reaches the same one, or says that there is none', async () => {
    const bar = (...names) => `<div>${names.map((n) => `<button>${n}</button>`).join('')}</div>`, rows = (...names) => `<ul>${names.map((n) => `<li><span>${n}</span><button>열기 <b>${n}</b></button></li>`).join('')}</ul>`;
    const press = (before, after, index, expected, selector = 'button') => mirror(async (m) => {
      await m.click(LEFT, selector, index);
      await m.until(async () => (await m.inside(LEFT, 'log')).length === 1, 'the left side is pressed');
      assert.deepEqual(await m.inside(RIGHT, 'log'), expected);
      assert.equal(await m.page.run(() => /같은 요소를 찾지 못했습니다/.test(document.getElementById('notice').textContent)), !expected.length);
    }, { mock: page(before, PRESSED), modify: page(after, PRESSED) });
    await press(bar('인쇄', '수정', '삭제'), bar('수정', '삭제'), 1, ['수정']);
    await press(bar('인쇄', '수정', '삭제'), bar('수정', '삭제'), 0, []);
    await press(bar('인쇄', '수정', '삭제'), bar('인쇄', '고치기', '삭제'), 1, ['고치기']); // only the words changed
    await press(bar('인쇄', '수정', '삭제'), bar('고치기', '삭제'), 1, []); // one is gone and one renamed
    await press(rows('다', '가', '나'), rows('가', '나', '다'), 0, ['열기 다']);
    await press(rows('다', '가', '나'), rows('가', '나', '다'), 0, ['열기 다'], 'button b');
    await press(rows('다', '가', '나'), rows('나', '다'), 2, ['열기 나']);
    await press(bar('저장') + bar('취소'), bar('취소') + bar('저장'), 0, ['저장']);
    await press(bar('저장') + bar('취소'), bar('닫기') + bar('저장'), 1, ['닫기']); // the one whose words are new
  });

  test('of controls with the same words, and inside a control, the click reaches the one in the same place', async () => {
    const which = 'document.onclick = (e) => { const b = e.target.closest("button"); log.push(b ? [...document.querySelectorAll("button")].indexOf(b) : e.target.id); };';
    /** Presses `selector` on `side` and expects what the other side notes: the number of the button, or the id of another element. */
    const press = (before, after, expected, { side = LEFT, selector = 'button', index = 0 } = {}) => mirror(async (m) => {
      await m.click(side, selector, index);
      await m.until(async () => (await m.inside(side, 'log')).length === 1, 'the side of the reader is pressed');
      assert.deepEqual(await m.inside(1 - side, 'log'), expected, `${before} ${after} side ${side} number ${index}`);
      assert.equal(await m.page.run(() => /같은 요소를 찾지 못했습니다/.test(document.getElementById('notice').textContent)), !expected.length);
    }, { mock: page(before, which), modify: page(after, which) });
    const bar = (...names) => `<div>${names.map((n) => `<button>${n}</button>`).join('')}</div>`, fields = (...names) => names.map((n) => `<p><input> <button>${n}</button></p>`).join('');
    // one of several with the same words got clearer words
    for (const [before, after] of [[bar('확인', '확인'), bar('검토 확인', '확인')], [fields('찾기', '찾기'), fields('부서 찾기', '찾기')], [bar('예약', '예약', '예약'), bar('예약', '예약 불가', '예약')]]) {
      for (const side of [LEFT, RIGHT]) for (let index = 0; index < before.split('<button>').length - 1; index++) await press(before, after, [index], { side, index });
    }
    // all words are new and the classes changed places
    await press('<div><button class="a">수정</button><button class="b">삭제</button></div>', '<div><button class="b">지우기</button><button class="a">고치기</button></div>', [1]);
    // moved, and one of the two with the same words has other words: nothing tells which
    for (const index of [0, 1]) await press(bar('확인', '확인', '저장'), bar('저장', '검토 확인', '확인'), [], { index });
    // the icon or the words inside a button are gone
    const icon = '<svg width="20" height="20"><path d="M0 0h20v20H0z"/></svg>';
    await press(`<div><button aria-label="삭제">${icon}</button></div>`, bar('삭제'), [0], { selector: 'svg' });
    await press(bar('<span>저장</span>'), bar('저장하기'), [0], { selector: 'span' });
    await press(bar('<i>X</i>', '<i>Y</i>'), bar(`${icon}삭제`, '<i>Y</i>'), [0], { selector: 'i' });
    // an area that only takes the focus is not a button: a click on it can mean something else, such as closing a dialog
    const area = (inside) => `<div tabindex="-1" id="area" style="padding:20px">${inside}</div>`;
    await press(area('<p>설명</p>'), area('<b>제목</b>'), [], { selector: 'p' });
    await press(area('<div><p>설명</p></div><section></section>'), area('<div></div><section><p id="moved">설명</p></section>'), ['moved'], { selector: 'p' });
  });

  test('in a list that was sorted and got an added badge in every row, the click reaches the same row', () => {
    const NAMES = { a: '연차 신청', b: '비품 구매', c: '출장 정산' }, which = 'document.onclick = (e) => log.push(e.target.closest("[data-id]")?.dataset.id);';
    const rows = (ids, badge) => `<table>${[...ids].map((id) => `<tr data-id="${id}"><td class="name">${NAMES[id]}${badge(id)}</td><td>대기</td><td><button>상세</button></td></tr>`).join('')}</table>`;
    return mirror(async (m) => {
      for (const [side, selectors] of [[LEFT, ['button', '.name']], [RIGHT, ['button', '.name', '[data-mx="add"]']]]) for (const selector of selectors) for (const id of 'abc') {
        await m.both('log.length = 0');
        await m.click(side, `[data-id="${id}"] ${selector}`);
        await m.same('log', [id]);
      }
    }, { mock: page(rows('abc', () => ''), which), modify: page(rows('bca', (id) => ` <span data-mx="add" data-mx-item="S01-1">D-${'bca'.indexOf(id) + 2}</span>`), which) });
  });

  test('a form is sent once on each side, also when the document takes long or sends it itself', async () => {
    const slow = 'const wait = () => { for (const t = performance.now(); performance.now() - t < 400;); };', send = `${slow} f.onsubmit = (e) => { e.preventDefault(); log.push(q.value); wait(); };`;
    const once = async (body, script, act) => mirror(async (m) => {
      await m.click(LEFT, '#q');
      await m.type('책상');
      await act(m);
      await m.same('log', ['책상']);
      await new Promise((r) => { setTimeout(r, 600); });
      assert.deepEqual(await m.both('log'), [['책상'], ['책상']]);
    }, { mock: page(body, send + script) });
    const form = (more) => `<form id="f"><input id="q">${more}</form>`, enter = (m) => m.page.press('Enter'), click = (m) => m.click(LEFT, '#go');
    await once(form('<button id="go">저장</button>'), 'go.onclick = wait;', click);
    await once(form('<button id="go">저장</button>'), '', enter);
    await once(form(''), '', enter); // the browser sends it without a click
    await once(form('<button id="go" type="button">저장</button>'), 'go.onclick = () => setTimeout(() => f.requestSubmit(), 50);', click);
    await once(form('<input>'), 'q.onkeydown = (e) => { if (e.key === "Enter") f.requestSubmit(); };', enter);
  });

  test('a menu that closes on pointerdown closes on both sides, and a captured pointer is no error', () => mirror(async (m) => {
    await m.click(LEFT, '#menu');
    await m.same('list.hidden', false);
    await m.click(LEFT, '#rest');
    await m.same('list.hidden', true);
    await m.same('log.map((e) => [e.type, e.pointerType, e.isPrimary, e.button])', ['pointerdown', 'pointerup', 'pointerdown', 'pointerup'].map((type) => [type, 'mouse', true, 0]));
  }, { mock: page('<button id="menu">메뉴</button><div id="list" hidden>목록</div><main id="rest" style="height:300px">본문</main>',
    'menu.onclick = () => { list.hidden = false; }; for (const t of ["pointerdown", "pointerup"]) document.addEventListener(t, (e) => log.push(e)); document.addEventListener("pointerdown", (e) => { e.target.setPointerCapture(e.pointerId); if (e.target.id === "rest") list.hidden = true; });') }));

  test('Enter while a syllable is being composed is left alone on both sides', () => mirror(async (m) => {
    await m.click(LEFT, '#q');
    await m.page.send('Input.imeSetComposition', { text: '한글', selectionStart: 2, selectionEnd: 2 });
    await m.same('q.value', '한글');
    await m.page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', location: 1, windowsVirtualKeyCode: 229 });
    await m.same('[log, q.value]', [[['Enter', true, 1]], '한글']);
  }, { mock: page('<input id="q">', 'q.onkeydown = (e) => { log.push([e.key, e.isComposing, e.location]); if (e.key === "Enter" && !e.isComposing) q.value = ""; };') }));

  test('without synchronisation only one side moves; the start again puts both back', () => mirror(async (m) => {
    await m.page.click('#sync');
    await m.click(LEFT, '[data-nav="files"]');
    await m.until(async () => (await m.inside(LEFT, titleIn)) === '자료실', 'left moved');
    assert.equal(await m.inside(RIGHT, titleIn), '할 일');
    await m.page.click('#restart');
    await m.same(titleIn, '할 일');
  }));

  const MARKED = HASH_MOCK.replace('<button class="btn" id="task-sort">', '<span data-mx="wrap" data-mx-item="S01-1"><button class="btn" id="task-sort">').replace('정렬</button>', '정렬</button></span><button class="btn" id="extra" data-mx="add" data-mx-item="S01-2">새 단추</button>');
  test('an element behind a wrapper is found; one that is only on the right says so and moves nothing', () => mirror(async (m) => {
    await m.click(LEFT, '#task-sort');
    await m.same('state.tasks[1].id', 't3');
    await m.click(RIGHT, '#task-clear');
    await m.same('state.tasks.length', 0);
    await m.click(RIGHT, '#extra');
    await m.until(() => m.page.run(() => /개선 화면에만 있는 요소/.test(document.getElementById('notice').textContent)), 'the notice');
  }, { modify: MARKED }));

  test('the magnifier marks changes in yellow, names them in one line and lets clicks through', () => mirror(async (m) => {
    await m.page.click('#magnifier');
    assert.equal(await m.compare(/^차이/), '차이 3곳 - 제목 색, 단추 추가, 문구 변경');
    assert.deepEqual(await m.areas(), [2, 3]);
    const look = await m.page.run(() => { const s = getComputedStyle(document.querySelector('.difference')), t = document.getElementById('toast'), one = getComputedStyle(t); return [s.backgroundColor, s.pointerEvents, one.whiteSpace, t.getBoundingClientRect().height < 45]; });
    assert.deepEqual(look, ['rgba(255, 212, 59, 0.32)', 'none', 'nowrap', true]);
    await m.mouse(RIGHT, '#extra', { click: false });
    await m.compare(/^\(S01-2\) 단추 추가$/);
    await m.click(RIGHT, '#task-clear'); // a marked button still works
    await m.same('state.tasks.length', 0);
    await m.page.click('#magnifier');
    assert.deepEqual([await m.areas(), await m.toast()], [[0, 0], null]);
  }, { modify: MARKED.replace('>비우기<', '>모두 비우기<').replace('.head h1 { font-size: 22px;', '.head h1 { color: #1f6f78; font-size: 22px;'),
    changes: [{ item: 'S01-1', sel: '[data-mx=wrap]', kind: 'change', text: '감싼 요소' }, { item: 'S01-2', sel: '#extra', kind: 'add', text: '단추 추가' }, { item: 'S01-3', sel: '.head h1', kind: 'change', text: '제목 색' }] }));

  test('no difference is said only where there is none', async () => {
    const alone = `<button class="btn" id="task-clear">비우기</button>`;
    await mirror(async (m) => { await m.page.click('#magnifier'); assert.equal(await m.compare(/./), '이 화면 차이 없음'); assert.deepEqual(await m.areas(), [0, 0]); });
    // a wrapper is not a visible change
    await mirror(async (m) => { await m.page.click('#magnifier'); assert.equal(await m.compare(/./), '이 화면 차이 없음'); }, { modify: HASH_MOCK.replace(alone, `<span data-mx="wrap">${alone}</span>`), changes: [{ item: 'S01-1', sel: '[data-mx=wrap]', kind: 'change', text: '감싼 요소' }] });
    // removed, another placeholder, and a width that only the list of changes makes worth looking at
    await mirror(async (m) => { await m.page.click('#magnifier'); await m.compare(/^차이 1곳 - 구성 변경$/); }, { modify: HASH_MOCK.replace(alone, '') });
    await mirror(async (m) => { await m.page.click('#magnifier'); await m.compare(/^차이 1곳 - 문구 변경$/); }, { hash: '#/files', modify: HASH_MOCK.replace('placeholder="검색"', 'placeholder="자료 이름"') });
    const wide = HASH_MOCK.replace('.head h1 { font-size: 22px;', '.head h1 { width: 300px; font-size: 22px;');
    await mirror(async (m) => { await m.page.click('#magnifier'); await m.compare(/^차이 1곳 - 제목 폭$/); }, { modify: wide, changes: [{ item: 'S01-1', sel: '.head h1', kind: 'change', text: '제목 폭' }] });
  });

  test('a change is found when its parent is outside the window, in a closed list and in generated text', async () => {
    const difference = (before, after, expected, { scroll = 0, style = '' } = {}) => mirror(async (m) => {
      await m.inside(LEFT, `scrollTo(0, ${scroll})`);
      await m.until(async () => { const [a, b] = await m.both('Math.round(scrollY)'); return a === scroll && Math.abs(a - b) < 100; }, 'both scrolled');
      await m.page.click('#magnifier');
      assert.equal(await m.compare(/./), expected);
    }, { mock: `<!doctype html><title>a</title><style>${style}</style><body>${before}`, modify: `<!doctype html><title>a</title><style>${style}</style><body>${after}` });
    const words = '차이 1곳 - 문구 변경', none = '이 화면 차이 없음';
    const long = (title) => `<div>${Array.from({ length: 12 }, (_, i) => `<section style="height:300px"><h2>${i === 8 ? title : i}</h2></section>`).join('')}</div>`;
    for (const style of ['', 'html, body { height: 100%; }', 'html, body { height: 100%; } body { overflow-x: hidden; }']) {
      await difference(long('처리 상태'), long('진행 현황'), words, { scroll: 2100, style });
      await difference(long('처리 상태'), long('진행 현황'), none, { style }); // further down
    }
    const parts = '<p style="height:300px;margin:0">가</p>'.repeat(12);
    await difference(`${parts}<h2>끝</h2><div style="height:900px"></div>`, `${parts}<div style="height:900px"></div>`, '차이 1곳 - 구성 변경', { scroll: 2900, style: 'html, body { height: 100%; margin: 0; }' });
    const dialog = (title, more = '') => `${long('가')}<div style="${more}"><div style="position:fixed;inset:100px;background:#fff"><h2>${title}</h2></div></div>`;
    await difference(dialog('삭제'), dialog('기록 삭제'), words);
    await difference(dialog('삭제', 'height:0;overflow:hidden'), dialog('기록 삭제', 'height:0;overflow:hidden'), words);
    await difference('<div style="height:0;overflow:hidden"><p>삭제</p></div>', '<div style="height:0;overflow:hidden"><p>기록 삭제</p></div>', none);
    const list = (...names) => `<select>${names.map((n, i) => `<option value="${i}">${n}</option>`).join('')}</select>`;
    await difference(list('전체', '가'), list('모든 상태', '가'), words, { style: 'select { width: 200px; }' });
    await difference(list('전체', '가'), list('전체', '나'), none, { style: 'select { width: 200px; }' }); // not seen until it opens
    const label = (css) => `<style>p::after { ${css} }</style><p>이름</p>`;
    await difference(label(''), label('content: " *필수"'), words);
    await difference(label('content: "*"'), label('content: "*"; color: red'), '차이 1곳 - 글자색 변경');
    await difference(label('content: "3"'), label('content: "3"; background: red'), '차이 1곳 - 배경 변경');
    await difference(label(''), label('content: ""; display: table; clear: both'), none);
    await difference(label('content: "가"; display: none'), label('content: "나"; display: none'), none);
  });

  test('80 areas stay as they are, 81 are merged', async () => {
    const page = (n, more, body) => `<!doctype html><title>a</title><style>i{display:inline-block;width:20px;height:9px;background:#ddd}</style>${body ? '' : '<main><p>'}${`<i${more}></i> `.repeat(n)}`;
    const count = async (n, body) => { let found; await mirror(async (m) => { await m.page.click('#magnifier'); found = [await m.compare(/^차이/), (await m.areas())[1]]; }, { mock: page(n, '', body), modify: page(n, ' style="background:#333"', body) }); return found; };
    assert.deepEqual(await count(80), ['차이 80곳 - 배경 변경', 80]);
    assert.deepEqual(await count(81), ['차이 1곳 - 배경 변경', 1]);
    assert.deepEqual(await count(81, true), ['차이 1곳 - 배경 변경', 1]); // directly in the body
  });

  test('the guide opens first; Escape returns the focus to the magnifier, Tab stays inside, and it can turn it on', async () => {
    const focus = (m) => m.page.run(() => document.activeElement.id);
    await mirror(async (m) => {
      assert.deepEqual([await focus(m), await m.page.run(() => document.getElementById('columns').inert)], ['guide-start', true]);
      const seen = [];
      for (let i = 0; i < 3; i++) { await m.page.press('Tab'); seen.push(await focus(m)); }
      assert.deepEqual(seen, ['guide-close', 'guide-start', 'guide-close']);
      await m.page.press('Escape');
      assert.deepEqual(await m.page.run(() => [document.activeElement.id, document.getElementById('guide').hidden, document.getElementById('columns').inert]), ['magnifier', true, false]);
      await m.page.press('Enter');
      await m.compare(/차이 없음/);
      await m.page.click('#open-help');
      await m.page.click('#guide-again');
      assert.equal(await focus(m), 'guide-start');
    }, { guide: true });
    await mirror(async (m) => { await m.page.click('#guide-start'); await m.compare(/차이 없음/); }, { guide: true });
  });

  test('the address opens a screen, also after both sides have moved on', async () => {
    const go = (m) => m.page.run(() => { location.hash = '#/notes'; });
    const both = async (m) => { await m.same(titleIn, '회의실'); await m.click(LEFT, '[data-nav="settings"]'); await m.same(titleIn, '설정'); await go(m); };
    await mirror(async (m) => { await both(m); await m.same(titleIn, '내 기록'); }, { hash: '#/rooms' });
    // without the listener the second address is ignored, as in the page this one was made from
    const deaf = (html) => { const out = html.replace("addEventListener('hashchange', goToAddress);", ''); assert.notEqual(out, html); return out; };
    await mirror(async (m) => { await both(m); await new Promise((r) => { setTimeout(r, 700); }); assert.deepEqual(await m.both(titleIn), ['설정', '설정']); }, { hash: '#/rooms', edit: deaf });
  });

  test('a mock that uses pushState moves on both sides, at the width of a phone', () => {
    const dir = join(SAMPLE, 'mock-history'), at = 'http://127.0.0.1/', read = (name, kind) => [at + name, { kind, data: readFileSync(join(dir, name)) }];
    const mock = inlineAssets(readFileSync(join(dir, 'index.html'), 'utf8'), { url: `${at}index.html`, files: new Map([read('app.js', 'js'), read('style.css', 'css'), read('logo.svg', 'img')]), root: dir }).html;
    return mirror(async (m) => {
      assert.deepEqual(await m.both('innerWidth'), [390, 390]);
      await m.click(LEFT, '[data-go="visit-v2"]');
      await m.same('document.querySelector("h1").textContent', 'Birch Lane workshop');
      assert.equal(await m.hash(), '#/visit-v2');
      await m.click(RIGHT, '.bar [data-go="account"]');
      await m.same('document.querySelector("h1").textContent', 'Account');
      await m.page.click('#limited');
      assert.match(await m.page.run(() => document.getElementById('limits').innerText), /대조 제한[^]*S01:b[^]*터치/);
    }, { mock, view: { w: 390, h: 844, touch: true }, limits: [{ code: 'srcdoc-state', message: 'S01:b' }] });
  });

  test('a file of single-mockup moves through its pages on both sides, and the start again empties its storage', (t) => {
    const mock = pagedMock(t), heading = 'document.querySelector("h1").textContent', text = (id) => `document.getElementById("${id}")?.textContent`;
    return mirror(async (m) => {
      await m.click(LEFT, '#keep');
      await m.same(text('tab'), '관심 물품을 담았습니다');
      await m.click(LEFT, '#first');
      await m.same(heading, '물품 상세 정보');
      await m.same(text('kept'), '관심 물품에 담음');
      await m.click(RIGHT, '#rent');
      await m.same(text('result'), '빌리기 신청을 받았습니다');
      await m.click(RIGHT, '#help');
      await m.same(heading, '대여 도움말');
      await m.click(LEFT, '#back');
      await m.same(heading, '물품 상세 정보');
      await m.page.click('#restart');
      await m.same(heading, '빌릴 수 있는 물품');
      await m.click(LEFT, '#first');
      await m.same(text('kept'), '관심 물품이 아님');
    }, { mock });
  });
  test('a page of a single-mockup file that opens in a new window or an inner frame says where to open it, and is not the comparison again', async (t) => {
    const inner = '\uE000\uE002iframe id="in" src="sub/help.html">\uE000\uE002/iframe>', more = '\uE000\uE002button id="more">', plain = pagedMock(t);
    assert.ok(plain.includes(more));
    const server = await serve({ html: mirrorPage({ mock: plain.replace(more, inner + more), modify: plain, run: RUN, limits: [], changes: [] }) }), page = await browser.newPage({ url: server.url, viewport: { w: 1600, h: 900, dpr: 1, mobile: false, touch: false } });
    const says = /대조 화면에서는 볼 수 없습니다/, inFrame = () => page.run(() => window.frames[0].document.querySelector('#in')?.contentDocument?.body?.innerText ?? '').catch(() => '');
    try {
      await page.goto(server.url);
      let text = '';
      for (const end = Date.now() + 10000; Date.now() < end && !says.test(text); await new Promise((r) => { setTimeout(r, 100); })) text = await inFrame();
      assert.match(text, says);
      await page.goto(`${server.url}?id=1&__mp=detail.html`);
      assert.match(await page.run(() => document.body.innerText), /^이 쪽은 대조 화면에서는 볼 수 없습니다\. 원본\(mock\.html\)이나 개선제안본\(modify\.html\)을 직접 열어 보십시오\.$/);
      assert.deepEqual([page.errors, await page.run(() => document.querySelectorAll('iframe').length)], [[], 0]);
    } finally { await page.close(); await server.close(); }
  });

  test('a frame that ends on something the page cannot read says which browsers to use, and the start again brings both back', async () => {
    // what Firefox does with about:srcdoc?...: an error page, and no load event for it. Here a document of another origin has the
    // same effect, once with the event and once without
    const mock = page('<h1>처음 화면</h1><button id="away" onclick="location.href = \'data:text/html,<p>x\'">이동</button>');
    for (const quiet of [false, true]) await mirror(async (m) => {
      if (quiet) await m.page.run(() => { window.hold = (e) => e.stopPropagation(); document.addEventListener('load', window.hold, true); });
      await m.click(LEFT, '#away');
      await m.until(() => m.page.run(() => [...document.querySelectorAll('iframe')].every((f) => !f.contentDocument)), 'both frames are away');
      await m.until(() => m.page.run(() => !document.getElementById('notice').hidden && /Chrome, Edge, Safari 로 여십시오$/.test(document.getElementById('notice').textContent)), 'the notice');
      await m.page.run(() => new Promise((r) => { setTimeout(r, 700); })); // the comparison that was planned before
      assert.deepEqual(m.page.errors, []);
      if (quiet) await m.page.run(() => document.removeEventListener('load', window.hold, true));
      await m.page.click('#restart');
      await m.same('document.querySelector("h1").textContent', '처음 화면');
    }, { mock });
  });

  test('typing reaches a text field with the same id when it became a textarea, from either side and also by keyboard', async () => {
    const one = '<label>이름 <input id="name"></label><label>메모 <input id="note"></label>', several = '<label>이름 <input id="name"></label><label>메모 <textarea id="note"></textarea></label>';
    await mirror(async (m) => {
      await m.click(LEFT, '#name');
      await m.page.press('Tab');
      await m.type('문 앞');
      await m.same('note.value', '문 앞');
      assert.equal(await m.page.run(() => document.getElementById('notice').hidden), true);
      await m.click(RIGHT, '#name');
      await m.page.press('Tab');
      await m.page.press('End');
      await m.type('에 둠');
      await m.same('note.value', '문 앞에 둠');
    }, { mock: page(one), modify: page(several) });
    // no field with this id, or one that does not take text: said at the first letter, without a click
    for (const other of ['<textarea id="memo"></textarea>', '<select id="note"><option>1</option></select>']) await mirror(async (m) => {
      await m.click(LEFT, '#name');
      await m.page.press('Tab');
      await m.type('가');
      await m.until(() => m.page.run(() => !document.getElementById('notice').hidden && /같은 요소를 찾지 못했습니다/.test(document.getElementById('notice').textContent)), 'the notice');
      assert.equal(await m.inside(RIGHT, 'document.querySelector("textarea, select").value'), other.includes('textarea') ? '' : '1');
    }, { mock: page(one), modify: page(one.replace('<input id="note">', other)) });
  });

  const said = (m) => m.page.run(() => (document.getElementById('notice').hidden ? '' : document.getElementById('notice').textContent));
  test('on a page that moves by path, pressing what cannot open says so at once and names the screen', async () => {
    const dir = join(SAMPLE, 'mock-history'), at = 'http://127.0.0.1/', read = (name, kind) => [at + name, { kind, data: readFileSync(join(dir, name)) }];
    const mock = inlineAssets(readFileSync(join(dir, 'path.html'), 'utf8'), { url: `${at}path.html`, files: new Map([read('app.js', 'js'), read('style.css', 'css'), read('logo.svg', 'img')]), root: dir }).html;
    const parts = shutPlaces(SHUT), press = async (m, side, selector, expected) => {
      await m.page.run(() => { document.getElementById('notice').hidden = true; });
      await m.click(side, selector);
      await new Promise((r) => { setTimeout(r, 200); });
      assert.match(await said(m), expected, selector);
    };
    await mirror(async (m) => {
      await press(m, LEFT, '[data-go="visit-v1"]', /^'방문 상세' 화면은 대조 화면에서 열리지 않습니다/);
      await press(m, RIGHT, '[data-go="visit-v2"]', /^'방문 상세' 화면은/); // differs in its number only
      await press(m, LEFT, '.bar [data-go="account"]', /^누른 곳이 여는 화면은/); // a screen the plan does not have
      await press(m, LEFT, '.bar [data-go="visits"]', /^$/); // the one that is open
      await press(m, LEFT, '[data-filter="Open"]', /^$/);
      await m.same('document.querySelectorAll(".card").length', 2);
      await m.page.click('#sync');
      await press(m, LEFT, '[data-go="visit-v1"]', /^'방문 상세' 화면은/);
      assert.equal(await m.page.run(() => document.getElementById('limited').textContent), '대조 제한: 볼 수 없는 개선 2건');
      await m.page.click('#limited');
      assert.match(await m.page.run(() => document.getElementById('limits').innerText), /3건 중 2건[^]*S01-1 빈 목록[^]*방문 상세: 보고 전/);
    }, { mock, ...parts });
    // all states look the same in a frame, so the document moves on without the address
    await mirror(async (m) => { await press(m, LEFT, '[data-go="visit-v1"]', /^$/); }, { mock });
  });

  test('a blocked address is matched with the screen it opens, not with one whose route is the end of it', async () => {
    const cannot = /^누른 곳이 여는 화면은/, named = (title) => new RegExp(`^'${title}' 화면은 대조 화면에서 열리지 않습니다`), nothing = /^$/;
    /** `screens`: route, title and whether it opens. `presses`: the address, what is said, and whether a link leads there. */
    const routed = (screens, presses, hash = '') => mirror(async (m) => {
      for (const [i, [address, expected]] of presses.entries()) {
        await m.page.run(() => { document.getElementById('notice').hidden = true; });
        await m.click(LEFT, `#b${i}`);
        await new Promise((r) => { setTimeout(r, 200); });
        assert.match(await said(m), expected, `${screens.map(([route]) => route)}: ${address}`);
      }
    }, { hash, routes: screens.map(([route, title, open = false]) => ({ route, title, open })),
      mock: page(presses.map(([address, , link], i) => (link ? `<a id="b${i}" href="${address}">${i}</a> ` : `<button id="b${i}">${i}</button> `)).join(''),
        presses.map(([address, , link], i) => (link ? '' : `b${i}.onclick = () => history.pushState(null, '', ${address.startsWith('location') ? address : `'${address}'`});`)).join('\n')) });
    await routed([['/', '홈', true], ['/settings/', '설정']], [['/settings/', named('설정')], ['/other/', cannot], ['/', nothing]]);
    await routed([['/orders', '주문', true], ['/admin/orders', '주문 관리']], [['/admin/orders', named('주문 관리')], ['/shop/orders', cannot], ['/orders', nothing], ['orders', nothing]]);
    await routed([['/new', '새 글'], ['/orders', '주문', true], ['/orders/new', '새 주문']], [['/orders/new', named('새 주문')], ['orders/new', named('새 주문')], ['/new', named('새 글')], ['/shop/new', cannot]]);
    // values behind ?: the screen of the route without them, and none for an address of the document itself
    await routed([['/', '홈'], ['/orders', '주문', true], ['/orders/7', '주문 상세'], ['/orders?tab=done', '끝난 주문']], [
      ['/orders/7?tab=a', named('주문 상세')], ['/orders/9?tab=a', named('주문 상세')], ['/orders?tab=done', named('끝난 주문')], ['/orders?page=2', nothing], ['/orders?page=2', cannot, 'link'],
      ['?page=2', nothing], ['location.pathname + "?page=2"', nothing], ['location.href + "?q=a"', nothing], ['mock-hash.html?x=1', nothing], ['/next?x=1', cannot], ['?page=2', cannot, 'link']]);
    await routed([['/', '홈', true], ['/?tab=done', '끝난 일']], [['location.pathname + "?tab=done"', named('끝난 일')], ['location.pathname + "?tab=open"', nothing]]);
    // the mirror lies in a folder, and an address without a / leads there
    await routed([['/', '홈', true], ['/orders', '주문', true], ['/admin/orders', '주문 관리']], [['orders', nothing], ['admin/orders', named('주문 관리')], ['/admin/orders', named('주문 관리')], ['./', nothing], ['other', cannot], ['?page=2', nothing]], 'out/mirror.html');
  });

  test('a search field that puts its text into the address says nothing on a page that moves by path', () => mirror(async (m) => {
    await m.click(LEFT, '#q');
    await m.type('a');
    await m.same('q.value', 'a');
    await new Promise((r) => { setTimeout(r, 200); });
    assert.equal(await said(m), '');
  }, { routes: [{ route: '/orders', title: '주문', open: true }, { route: '/orders/7', title: '주문 상세', open: false }],
    mock: page('<input id="q" aria-label="찾기">', 'q.oninput = () => { const to = new URL(location.href); to.searchParams.set("q", q.value); history.replaceState(null, "", to); };') }));

  test('a link and an address that a frame cannot open are said too, but not what the document does by itself', () => mirror(async (m) => {
    assert.equal(await said(m), '');
    for (const id of ['far', 'web', 'move']) {
      await m.page.run(() => { document.getElementById('notice').hidden = true; });
      await m.click(LEFT, `#${id}`);
      await m.until(async () => /^누른 곳이 여는 화면은/.test(await said(m)), id);
    }
    await m.page.run(() => { document.getElementById('notice').hidden = true; });
    for (const id of ['here', 'own', 'none']) await m.click(LEFT, `#${id}`);
    await new Promise((r) => { setTimeout(r, 200); });
    assert.equal(await said(m), '');
    assert.equal(await m.hash(), '#/b');
  }, { mock: page('<a id="far" href="next.html">다음</a> <a id="web" href="https://example.com/">밖</a> <button id="move">이동</button> <a id="here" href="#/a">가</a> <a id="own" href="mock-hash.html#/b">나</a> <a id="none" href="">다</a>',
    'move.onclick = () => { location.href = "/next"; }; addEventListener("load", () => setTimeout(() => { location.href = "/start"; }));') }));

  test('the help opens at its title, also from the button of the limits', () => mirror(async (m) => {
    for (const id of ['#limited', '#open-help']) {
      await m.page.click(id);
      const [top, height, title, box] = await m.page.run(() => { const d = document.getElementById('help'); return [d.scrollTop, d.scrollHeight - d.clientHeight, document.getElementById('help-title').getBoundingClientRect().top, d.getBoundingClientRect().top]; });
      assert.ok(height > 0, 'the help is longer than its window');
      assert.equal(top, 0);
      assert.ok(title >= box);
      await m.page.press('Escape');
    }
  }, { limits: Array.from({ length: 30 }, (_, i) => ({ code: 'srcdoc-state', message: `줄 ${i}` })) }));

  test('a narrow window shows one side at a time in its full width, a wide one both', async () => {
    const seen = (m) => m.page.run(() => ['left', 'right'].map((s) => { const v = document.querySelector(`#column-${s} .view`); return [getComputedStyle(v).visibility, v.clientWidth > 360]; }));
    const at = (m, width) => m.page.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: false });
    await mirror(async (m) => {
      assert.deepEqual([await seen(m), await m.page.run(() => document.getElementById('narrow').offsetHeight)], [[['visible', true], ['visible', true]], 0]);
      await at(m, 390);
      assert.deepEqual(await seen(m), [['visible', true], ['hidden', true]]);
      assert.match(await m.page.run(() => document.getElementById('narrow').innerText), /넓은 창/);
      assert.equal(await m.page.run(() => document.documentElement.scrollWidth), 390);
      await m.until(() => m.page.run(() => document.querySelector('.view iframe').getBoundingClientRect().width < 390), 'the new size');
      await m.click(LEFT, '[data-nav="files"]');
      await m.same(titleIn, '자료실');
      await m.page.click('[data-show="right"]');
      assert.deepEqual(await seen(m), [['hidden', true], ['visible', true]]);
      await m.click(RIGHT, '[data-nav="rooms"]');
      await m.same(titleIn, '회의실');
    });
  });

  test('a copy button says the same on both sides; without the change to writeText it does not', async () => {
    const mock = `<!doctype html><title>a</title><button id="c">복사</button><p id="p"></p><script>c.onclick = () => navigator.clipboard.writeText('x').then(() => { p.textContent = '복사함'; }, () => { p.textContent = '복사 못함'; });</script>`;
    await mirror(async (m) => { await m.click(LEFT, '#c'); await m.same('p.textContent', '복사함'); }, { mock });
    const plain = (html) => { const out = html.replace('if (clipboard) clipboard.writeText', 'if (false) clipboard.writeText'); assert.notEqual(out, html); return out; };
    await mirror(async (m) => { await m.click(LEFT, '#c'); await m.until(async () => (await m.both('p.textContent')).join() === '복사함,복사 못함', 'the right side is refused'); }, { mock, edit: plain });
  });

  test('random numbers and the clock are the same on both sides; without a seed they are not', async () => {
    const mock = '<!doctype html><title>a</title><p id="n"></p><p id="d"></p><script>n.textContent = [Math.random(), crypto.randomUUID()]; d.textContent = new Date().toDateString();</script>';
    await mirror(async (m) => {
      const [a, b] = await m.both('n.textContent + d.textContent');
      assert.equal(a, b);
      assert.match(a, /Mon Mar 02 2026$/);
      await m.page.click('#magnifier');
      await m.compare(/^이 화면 차이 없음$/);
    }, { mock });
    const seed = /\\"seed\\":\d+/g;
    await mirror(async (m) => { await m.page.click('#magnifier'); await m.compare(/^차이 1곳/); }, { mock, edit: (html) => { assert.equal(html.match(seed)?.length, 2); return html.replace(seed, '\\"seed\\":null'); } });
  });

  test('six icons without letters that can be told apart at 16, 32 and 64 pixels', async () => {
    const names = readdirSync(fileURLToPath(new URL('../assets/favicons/', import.meta.url))).sort();
    assert.deepEqual(names, ['briefing.svg', 'mirror.svg', 'modify.svg', 'persona.svg', 'proposal.svg', 'reviews.svg']);
    for (const n of names) assert.doesNotMatch(readFileSync(iconFile(n.slice(0, -4)), 'utf8'), /<(text|tspan|foreignObject|image)\b/, n);
    const page = await browser.newPage({ viewport: { w: 400, h: 100, dpr: 1, mobile: false, touch: false } });
    const urls = names.map((n) => `data:image/svg+xml;base64,${readFileSync(iconFile(n.slice(0, -4))).toString('base64')}`);
    /** The smallest share of pixels that two of the icons draw clearly differently. */
    const apart = async (icons, size) => {
      await page.run(async ({ list, px }) => {
        document.body.innerHTML = list.map((src) => `<img src="${src}" width="${px}" height="${px}" style="display:block;float:left">`).join('');
        document.body.style.margin = '0';
        await Promise.all([...document.images].map((i) => i.decode()));
      }, { list: icons, px: size });
      const { data, width } = decodePng(await page.shot({ clip: { x: 0, y: 0, w: size * icons.length, h: size } }));
      const at = (n, x, y) => data.subarray((y * width + n * size + x) * 4, (y * width + n * size + x) * 4 + 3), shares = [];
      for (let a = 0; a < icons.length; a++) for (let b = a + 1; b < icons.length; b++) {
        let count = 0;
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const [p, q] = [at(a, x, y), at(b, x, y)]; if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > 60) count++; }
        shares.push(count / size ** 2);
      }
      return Math.min(...shares);
    };
    try {
      for (const size of [16, 32, 64]) assert.ok(await apart(urls, size) > 0.4, `${size}px`);
      assert.equal(await apart([urls[0], urls[0]], 16), 0);
    } finally { await page.close(); }
    assert.match(viewerPage('mirror', {}), /<link rel="icon" href="data:image\/svg\+xml;base64,/);
  });
});
