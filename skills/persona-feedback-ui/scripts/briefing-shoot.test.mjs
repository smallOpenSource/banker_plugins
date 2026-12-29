// The pictures of the briefing in a real browser: which are taken, what part of the page they show and where their boxes lie.
// Both runs are the compared run of report-fixtures.mjs with another document: the sample mock-hash.html with a long page
// and windows that a button opens, and a file of several pages from single-mockup. The tests of the first run go on from
// one another, because taking all its pictures again for each of them would take a minute.
import { strict as assert } from 'node:assert';
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SKIP } from '../../../scripts/test-fixtures/persona-browser.mjs';
import { writePagedMock } from '../../../scripts/test-fixtures/persona-paged.mjs';
import { change, item, pf } from './checkpoint-fixtures.mjs';
import { readBriefing, shotsOf } from './lib/briefing.mjs';
import { hashPath, readJson, sha256, updateRun, writeFileAtomic, writeJson } from './lib/run-state.mjs';
import { validate } from './lib/schema.mjs';
import { decodePng } from './png.mjs';
import { finishedRun } from './report-fixtures.mjs';
import { removeFile, removeTree } from './remove-tree.mjs';

const SLOW = { timeout: 300000 }, S1 = 'briefing/S01.json', S2 = 'briefing/S02.json', DIR = 'shots/briefing', INDEX = `${DIR}/index.json`;
const DESKTOP = { id: 'desktop', w: 1000, h: 700, dpr: 2, mobile: false, touch: false }, PHONE = { id: 'mobile', w: 390, h: 700, dpr: 2, mobile: true, touch: true };
const BLUE = [0, 90, 200], INK = [46, 38, 32], VEIL = [40, 40, 40], NEW = [0, 140, 60];

// #mark lies far down the page and #end lower than one picture can reach, #tip shows 700 ms after its button, and every other button opens something fixed.
// #mark is red where the browser would draw its line under a word that it does not know. The line itself comes at no sure time.
const BUTTONS = ['veil', 'ask', 'bar', 'spread', 'pan', 'tip-on'].map((id) => `<button id="${id}">${id}</button>`).join('');
const ADDED = `<style>.main { min-height: 2400px; } #mark { position: absolute; left: 300px; top: 1800px; width: 200px; height: 40px; background: rgb(${BLUE}); } html:not([spellcheck="false"]) #mark { background: red; }
.cover { position: fixed; inset: 0; background: rgb(${VEIL}); } .bar { position: fixed; left: 0; right: 0; bottom: 0; height: 60px; background: rgb(${INK}); } dialog::backdrop { background: rgb(${VEIL}); } @media (max-width: 600px) { #mark, #wide, #far, #edge, #end { display: none; } .shell { display: block; } }</style>
<div id="mark"></div><p id="end" style="position:absolute;top:8900px">끝</p><p id="wide" style="position:absolute;left:900px;top:900px;width:400px;height:20px;margin:0"></p>${[['far', 1500], ['edge', 980]].map(([id, x]) => `<div id="${id}" style="position:absolute;left:${x}px;top:1000px;width:100px;height:40px;background:rgb(${NEW})"></div>`).join('')}<dialog id="window">창</dialog>
<script>for (const [id, work] of Object.entries({ veil: () => document.body.insertAdjacentHTML('beforeend', '<div class="cover"></div>'), ask: () => document.getElementById('window').showModal(),
  bar: () => document.body.insertAdjacentHTML('beforeend', '<div class="bar">아래 줄</div>'), spread: () => document.body.insertAdjacentHTML('beforeend', '<div style="width:600px;height:9px"></div>'), pan: () => document.body.insertAdjacentHTML('beforeend', '<div id="side" style="position:fixed;left:900px;top:100px;width:300px;height:60px;background:rgb(${NEW})"></div><div style="width:1300px;height:9px"></div>'), 'tip-on': () => setTimeout(() => document.getElementById('mark').insertAdjacentHTML('beforebegin', '<p id="tip">안내</p>'), 700) })) document.getElementById(id).onclick = work;</script>`;
const HASH = readFileSync(fileURLToPath(new URL('../assets/sample/mock-hash.html', import.meta.url)), 'utf8').replace('</nav>', `${BUTTONS}</nav>`).replace('</body>', `${ADDED}</body>`);
const IMPROVED = HASH.replace('</nav>', `<button id="fresh" style="background:rgb(${NEW})">새 단추</button></nav>`).replace('.brand {', '.brand { color: rgb(200, 0, 0);');

const go = (value) => ({ do: 'goto', selector: '', value }), click = (selector) => ({ do: 'click', selector, value: '' });
const state = (key, steps, ready = null) => ({ key, caption: key, steps, ready, clip: null });
const slide = (name, more = {}) => ({ state: name, opinion: '', items: [], who: '', when: '', now: '저장 단추만 있음', head: '저장 단추에 대상을 적음', body: '나머지는 그대로 둠', cur: [], aft: [], aftBy: '', curSteps: [], aftSteps: [], ...more });
const spoken = (name, n, selector = '', more = {}) => slide(name, { opinion: `O0${n}`, who: '사무원', when: '급하게 봄', now: '', cur: selector ? [[selector]] : [], aft: selector ? [[selector]] : [], ...more });
const read = (dir, file) => readJson(join(dir, file)), records = (dir) => Object.fromEntries(read(dir, INDEX).shots.map((s) => [s.name, s]));
const shoot = (dir, ...more) => pf(dir, 'briefing', 'shoot', ...more), told = (r) => /찍은 그림 (\d+)개, 건너뛴 그림 (\d+)개/.exec(r.out).slice(1).map(Number);
const slides = (dir, work, file = S1) => change(dir, file, (d) => work(d.slides));

/** The compared run with the documents `cur` and `aft`. `work(dir)` writes the states and the slides. */
async function briefed(t, { cur, aft, format }, work) {
  const dir = await finishedRun(t);
  writeFileAtomic(join(dir, 'base.html'), cur);
  writeFileAtomic(join(dir, 'out/modify.html'), aft);
  updateRun(dir, (r) => { r.base.sha256 = sha256(cur); r.imageFormat = format; r.viewports = [DESKTOP, PHONE]; Object.assign(r.phases.compare, { status: 'done', startedAt: r.clock.startAt, elapsedMs: 1, totalElapsedMs: 1 }); });
  work(dir);
  return dir;
}
/** The states of a screen, in the plan and in spec/. `more` changes the entry of a state in spec/. */
function statesOf(dir, screen, states, more = {}) {
  change(dir, 'screen-plan.json', (p) => { p.screens.find((s) => s.id === screen).states = states; });
  change(dir, `spec/${screen}.json`, (s) => { s.states = states.map(({ key }) => ({ ...structuredClone(s.states[0]), key, ...more[key] })); });
}
/** A state that only the improved page has. `file` is the current picture that the reports show beside it. */
function addState(dir, key, owner, file, aftSteps) {
  change(dir, 'after-plan.json', (p) => { p.states.push({ screen: 'S01', key, origin: 'new', aftSteps, aftReady: null, reason: '새 상태', item: owner, originalReplay: null }); });
  change(dir, 'spec/S01.json', (s) => { const n = structuredClone(s.states[0]); n.cur.tiles[0].file = file; s.states.push({ ...n, key }); });
}
function hashRun(dir) {
  const tasks = go('#/tasks');
  statesOf(dir, 'S01', [state('a', [tasks]), state('veil', [tasks, click('#veil')]), state('ask', [tasks, click('#ask')]), state('toast', [go('#/requests'), click('#export')]), state('late', [tasks, click('#tip-on')]), state('gone', [tasks])], { gone: { aft: null, aftReason: '들어가지 못함' } });
  statesOf(dir, 'S02', [state('a', [tasks]), state('bar', [tasks, click('#bar')]), state('spread', [tasks, click('#bar'), click('#spread')]), state('pan', [tasks, click('#pan')])]);
  change(dir, 'screen-plan.json', (p) => { p.screens[1].viewport = 'mobile'; });
  // E8: the improved page waits for an element of its own
  change(dir, 'after-plan.json', (p) => { p.states.push({ screen: 'S01', key: 'late', origin: 'existing', aftSteps: [], aftReady: { selector: '#tip' }, reason: '안내가 늦게 나옴', item: null, originalReplay: 'ok' }); });
  // E7: `probed` belongs to an item with a preview after a probe, `plain` to one without
  change(dir, 'previews.json', (p) => { p.entries[0].probe = 'S01-1-P1'; });
  change(dir, 'previews/changes/g/S01-1-A.json', (c) => { c.probes = [{ id: 'S01-1-P1', from: { screen: 'S01', state: 'a' }, steps: [click('#task-clear')], ready: null, expect: [{ selector: '.empty', check: 'exists', value: '' }], why: '확인' }]; });
  addState(dir, 'probed', item(1), 'shots/cur-probe/S01-probed.png', [tasks, click('#fresh')]);
  addState(dir, 'plain', item(2), 'shots/cur/S01-a.png', [tasks, click('#fresh')]);
  const scroll = [{ do: 'scroll', selector: '', value: '1500' }], to = (selector) => [{ do: 'scroll', selector, value: '' }];
  writeJson(join(dir, S1), { schemaVersion: 1, slides: [spoken('a', 1, '#task-sort'), spoken('a', 2, '#task-list', { cur: [['#task-sort', '#task-clear'], ['#task-list']] }), spoken('a', 5, '#mark', { curSteps: scroll, aftSteps: scroll }), spoken('a', 4, '', { curSteps: [click('[data-tab="done"]')] }), spoken('a', 6, '#wide', { curSteps: [click('#task-sort')], aftSteps: [click('#task-sort')] }),
    ...['far', 'edge'].map((id) => slide('a', { cur: [[`#${id}`]], aft: [['#task-sort']], curSteps: [...to(`#${id}`), { do: 'wait', selector: '', value: '50' }] })), slide('veil'), slide('veil', { curSteps: to('#far') }), slide('ask'), slide('toast', { cur: [['#toast-area > div']], aft: [['#toast-area > div']] }), slide('late', { cur: [['#task-sort']], aft: [['#tip']] }), slide('gone', { cur: [['#task-sort']] }), slide('probed', { aft: [['#fresh']] }), slide('plain')] });
  writeJson(join(dir, S2), { schemaVersion: 1, slides: [spoken('a', 3), ...['bar', 'spread'].map((name) => slide(name, { cur: [['.bar']], aft: [['.bar']] })), slide('pan', { cur: [['#side']], aft: [['#side']], curSteps: to('#side'), aftSteps: to('#side') })] });
}

describe('the pictures of a briefing', { skip: SKIP }, () => {
  const removals = [], later = { after: (work) => removals.push(work) };
  let dir, first, shots;
  const at = (name) => shots[name] ?? assert.fail(`no picture: ${name}`);
  const picture = (name) => decodePng(readFileSync(join(dir, at(name).file)));
  /** The color at a place of the document, given in CSS pixels. */
  const color = (name, x, y) => { const img = picture(name), i = (Math.round((y - at(name).top) * 2) * img.width + Math.round(x * 2)) * 4; return [...img.data.subarray(i, i + 3)]; };
  before(async () => {
    dir = await briefed(later, { cur: HASH, aft: IMPROVED, format: 'png' }, hashRun);
    first = await shoot(dir);
    assert.equal(first.code, 0, first.err);
    shots = records(dir);
  }, SLOW);
  after(() => { for (const work of removals) work(); });

  test('every picture that a slide shows is there as the run says, with its boxes inside', () => {
    const wanted = shotsOf(readBriefing(dir)), files = new Set(Object.values(shots).map((s) => s.file));
    assert.deepEqual(Object.values(shots).map((s) => [s.name, s.input, s.viewport]), wanted.map((s) => [s.name, s.input, s.viewport.id]));
    assert.deepEqual(validate('briefing-shots', read(dir, INDEX)), []);
    assert.deepEqual(readdirSync(join(dir, DIR)).sort(), [...files].map((f) => f.slice(DIR.length + 1)).concat('index.json').sort());
    assert.deepEqual(told(first), [files.size, 0]);
    for (const s of wanted) {
      const { file, sha256: hash, top, height, boxes } = shots[s.name], { w } = s.viewport, img = picture(s.name);
      assert.match(file, /\.png$/);
      assert.deepEqual([hash, img.width, img.height], [hashPath(join(dir, file)), w * 2, height * 2], s.name);
      assert.deepEqual(Object.keys(boxes).sort(), [...new Set(s.targets.flat())].sort(), s.name);
      for (const [x, y, bw, bh] of Object.values(boxes)) assert.ok(x >= 0 && y >= top && x + bw <= w && y + bh <= top + height && bw > 0 && bh > 0, `${s.name}: ${[x, y, bw, bh]}`);
    }
  });
  test('the record holds what each box shows as text', () => {
    assert.deepEqual([at('aft-S01-probed').texts['#fresh'], at('cur-S02-bar').texts['.bar']], [['새 단추'], ['아래 줄']]);
    const lists = Object.values(shots).find((s) => s.texts['#task-list']).texts['#task-list'];
    assert.ok(lists.length > 3 && lists.every((x) => x && x === x.trim()), JSON.stringify(lists));
  });
  test('a picture reaches as far above and below a place as the slide needs', () => {
    const far = Object.values(shots).find((s) => s.name.startsWith('cur-') && s.boxes['#mark']);
    assert.deepEqual([far.boxes['#mark'], far.top, far.height], [[300, 1800, 200, 40], 1820 - 460, 920]);
    assert.deepEqual([color(far.name, 305, 1805), color(far.name, 495, 1835)], [BLUE, BLUE]);
    assert.notDeepEqual(color(far.name, 295, 1805), BLUE);
  });
  test('E4: an opinion without a place has one screen from the top and no box', () => {
    for (const [name, height] of [['cur-S01-veil', 700], ['cur-S02-a', 740], ['aft-S02-a', 740]]) assert.deepEqual([at(name).top, at(name).height, at(name).boxes], [0, height, {}], name);
    const own = Object.values(shots).find((s) => /^cur-S01-a:/.test(s.name) && !Object.keys(s.boxes).length);
    assert.deepEqual([own.top, own.height], [0, 840]);
  });
  test('E7: beside a new state stands the current page after the probe, or the state of the item', () => {
    assert.notEqual(at('cur-S01-probed').sha256, at('cur-S01-plain').sha256);
    assert.equal(at('aft-S01-probed').boxes['#fresh'].length, 4);
    const [x, y] = at('aft-S01-probed').boxes['#fresh'];
    assert.deepEqual(color('aft-S01-probed', x + 6, y + 4), NEW);
  });
  test('E8: the improved page is taken when the element of aftReady is there', () => {
    assert.ok(at('aft-S01-late').boxes['#tip']);
    assert.deepEqual(Object.keys(at('cur-S01-late').boxes), ['#task-sort']);
  });
  test('E9: a state that the improved page cannot enter has only a picture on the left', () => {
    assert.ok(at('cur-S01-gone'));
    assert.equal(shots['aft-S01-gone'], undefined);
  });
  test('E10: each screen has the width of its own', () => {
    assert.deepEqual(['cur-S01-veil', 'cur-S02-a', 'aft-S02-a'].map((n) => [at(n).viewport, picture(n).width]), [['desktop', 2000], ['mobile', 780], ['mobile', 780]]);
  });
  test('the dark ground of a window reaches the end of its picture, also when no slide points at anything', () => {
    for (const name of ['cur-S01-veil', 'aft-S01-veil', 'cur-S01-ask', 'aft-S01-ask']) {
      assert.deepEqual([at(name).top, at(name).height], [0, 700], name);
      for (const x of [2, 998]) assert.deepEqual(color(name, x, 699), VEIL, name);
    }
  });
  test('what is fixed at the bottom of the screen is in the picture where its box is', () => {
    const [x, y, w, h] = at('cur-S01-toast').boxes['#toast-area > div'];
    assert.deepEqual([at('cur-S01-toast').height, Math.round(y + h)], [700, 676]);
    assert.deepEqual([color('cur-S01-toast', x + 10, y + 4), color('cur-S01-toast', x + w - 10, y + h - 4)], [INK, INK]);
    assert.deepEqual([at('cur-S02-bar').height, at('cur-S02-bar').boxes['.bar'], color('cur-S02-bar', 380, 695)], [700, [0, 640, 390, 60], INK]);
    // a phone shows a page that is too wide smaller, and then more of its height
    const { top, height, boxes: { '.bar': wide } } = at('cur-S02-spread');
    assert.deepEqual([top, height > 1000, wide[1] + wide[3], wide[2], color('cur-S02-spread', 380, height - 5)], [0, true, height, 390, INK]);
    assert.doesNotMatch(readFileSync(new URL('./lib/briefing-shoot.mjs', import.meta.url), 'utf8'), /toast/i);
  });
  test('a box ends where the picture ends', () => {
    assert.deepEqual(Object.values(shots).find((s) => s.boxes['#wide']).boxes['#wide'], [900, 900, 100, 20]);
  });

  test('a place to the right of the screen is shown when a step scrolls to it', () => {
    for (const id of ['#far', '#edge']) { // the second one stands across the edge
      const { name, boxes: { [id]: [x, y, w, h] } } = Object.values(shots).find((s) => s.boxes[id]);
      assert.deepEqual([w, h, x >= 0 && x + w <= 1000, picture(name).width], [100, 40, true, 2000], id);
      assert.deepEqual([color(name, x + 2, y + 2), color(name, x + w - 2, y + h - 2)], [NEW, NEW], id);
    }
    const veiled = Object.values(shots).find((s) => /^cur-S01-veil:/.test(s.name));
    assert.deepEqual([2, 998].map((x) => color(veiled.name, x, veiled.top + 690)), [VEIL, VEIL], 'a screen that stays as it is');
    // a phone moves only what it shows of a page that stays wide
    const pan = Object.values(shots).find((s) => /^cur-S02-pan:/.test(s.name)), [px, py, pw, ph] = pan.boxes['#side'];
    assert.deepEqual([pw, ph, px >= 0 && px + pw <= 390, picture(pan.name).width], [300, 60, true, 780]);
    assert.deepEqual([color(pan.name, px + 2, py + 2), color(pan.name, px + pw - 2, py + ph - 2)], [NEW, NEW]);
  });

  // ---------- again ----------

  const files = () => Object.fromEntries(readdirSync(join(dir, DIR)).map((f) => [f, statSync(join(dir, DIR, f)).mtimeMs]));
  /** Runs the command again and tells the names of the pictures that were taken. */
  async function again(...more) {
    const was = files(), r = await shoot(dir, ...more), now = files();
    assert.equal(r.code, 0, r.err);
    const taken = Object.values(records(dir)).filter((s) => now[s.file.slice(DIR.length + 1)] !== was[s.file.slice(DIR.length + 1)]).map((s) => s.name);
    assert.deepEqual(new Set(Object.values(records(dir)).map((s) => s.file.slice(DIR.length + 1)).concat('index.json')), new Set(Object.keys(now)), 'no picture without a line');
    return taken;
  }
  test('nothing is taken again when nothing or only a text changed', SLOW, async () => {
    const index = read(dir, INDEX);
    assert.deepEqual(await again(), []);
    slides(dir, (list) => { list[0].head = '다른 제목'; list[5].now = '다른 글'; list.reverse(); });
    assert.deepEqual(await again(), []);
    slides(dir, (list) => { list.reverse(); });
    assert.deepEqual(await again(), []);
    assert.deepEqual(read(dir, INDEX), index);
  });
  test('another selector takes its picture again, and a lost or damaged picture too', SLOW, async () => {
    slides(dir, (list) => { list.find((s) => s.state === 'gone').cur = [['#task-clear']]; });
    assert.deepEqual(await again(), ['cur-S01-gone']);
    removeFile(join(dir, at('cur-S02-bar').file));
    writeFileSync(join(dir, at('cur-S01-ask').file), 'x');
    assert.deepEqual(await again(), ['cur-S01-ask', 'cur-S02-bar']);
  });
  test('a selector that finds nothing ends with 1 and names the screen, the state and the selector, and the others are kept', SLOW, async () => {
    const good = read(dir, S1), was = records(dir), first = (name) => good.slides.findIndex((s) => s.state === name) + 1;
    try { // the slides are right again for the tests after this one, also when it fails
      slides(dir, (list) => { list.find((s) => s.state === 'gone').cur = [['#nowhere']]; list.find((s) => s.state === 'late').cur = [['a[']]; });
      slides(dir, (list) => { list.find((s) => s.state === 'veil').cur = [['#task-sort', '#mark']]; list.find((s) => s.state === 'veil').aft = [['#task-sort']]; });
      slides(dir, (list) => { for (const q of ['#task-sort', '#end']) list.push(slide('plain', { cur: [[q]], aft: [['#fresh']] })); });
      const r = await shoot(dir), count = good.slides.length;
      assert.equal(r.code, 1);
      // `plain` has one picture for the slide that was there and the two new ones, and each of them can be the one to mend
      const told = r.err.split('\n').map((l) => /^실패: S01:(\S+) 현재 화면\(briefing\/S01\.json 의 ([\d, ]+)번째 장\)\. (.*)$/.exec(l)?.slice(1)).filter(Boolean);
      assert.deepEqual(told.map(([name, on]) => [name, on]), [['veil', `${first('veil')}`], ['late', `${first('late')}`], ['gone', `${first('gone')}`], ['plain', [first('plain'), count + 1, count + 2].join(', ')]]);
      for (const [i, said] of [/^짚을 자리가 그림 밖에 있음: #mark\. .*scroll/, /^잘못된 선택자: a\[/, /^보이는 요소가 없음: #nowhere/, /^그림의 높이가 16383 장치 픽셀을 넘음\. .*scroll/].entries()) assert.match(told[i][2], said);
      assert.match(r.err, /검사 실패 4건/);
      assert.deepEqual([validate('briefing-shots', read(dir, INDEX)), records(dir)['cur-S01-gone'], existsSync(join(dir, was['cur-S01-gone'].file))], [[], was['cur-S01-gone'], true]);
    } finally { writeJson(join(dir, S1), good); }
    slides(dir, (list) => { for (const s of list) if (['gone', 'late'].includes(s.state)) s.cur = [['#task-sort']]; else if (s.state === 'veil') s.cur = s.aft = []; });
    assert.deepEqual(await again(), ['aft-S01-veil', 'cur-S01-gone', 'aft-S01-plain'], 'cur-S01-veil and cur-S01-late still have theirs');
  });
  test('each picture is in the record as soon as it is taken, and a run that was cut off goes on from there', SLOW, async () => {
    const all = Object.keys(records(dir)).sort();
    for (const f of readdirSync(join(dir, DIR))) removeFile(join(dir, DIR, f));
    let early = null, busy = true;
    const work = shoot(dir).finally(() => { busy = false; });
    while (busy && !early) { if (existsSync(join(dir, INDEX))) early = read(dir, INDEX); await new Promise((f) => { setTimeout(f, 10); }); }
    assert.equal((await work).code, 0);
    assert.ok(early?.shots.length > 0 && early.shots.length < all.length, `${early?.shots.length} of ${all.length}`);
    assert.deepEqual(validate('briefing-shots', early), []);
    assert.deepEqual(Object.keys(records(dir)).sort(), all);
    writeJson(join(dir, INDEX), early);
    assert.deepEqual((await again()).sort(), all.filter((name) => !early.shots.some((s) => s.name === name)));
  });
  test('--screens leaves the pictures of the other screens as they are', SLOW, async () => {
    const was = records(dir);
    slides(dir, (list) => { list.find((s) => s.state === 'gone').cur = [['#task-clear']]; });
    slides(dir, (list) => { list[1].cur = []; list[1].aft = []; }, S2);
    assert.deepEqual(await again('--screens', 'S02'), ['cur-S02-bar', 'aft-S02-bar']);
    assert.deepEqual(records(dir)['cur-S01-gone'], was['cur-S01-gone']);
    assert.deepEqual(await again('--screens', 'S01,S02'), ['cur-S01-gone']);
    // the same screen without a box is there already, under another name
    slides(dir, (list) => { list.find((s) => s.state === 'gone').cur = []; });
    assert.deepEqual(await again(), []);
    assert.equal(records(dir)['cur-S01-gone'].file, records(dir)['cur-S01-plain'].file);
  });
  test('another document takes the pictures of its side again', SLOW, async () => {
    writeFileAtomic(join(dir, 'out/modify.html'), IMPROVED.replace('rgb(200, 0, 0)', 'rgb(0, 0, 200)'));
    const taken = await again(), aft = Object.keys(records(dir)).filter((n) => n.startsWith('aft-'));
    assert.deepEqual([taken, read(dir, INDEX).source.aft], [aft, hashPath(join(dir, 'out/modify.html'))]);
  });
  test('it waits for compare, and wrong arguments stop with a message', async () => {
    for (const [argv, said] of [[['--screens', 'S09'], /없는 화면: S09/], [['S01'], /모르는 인자: S01/]]) { const r = await shoot(dir, ...argv); assert.deepEqual([r.code, said.test(r.err)], [2, true], r.err); }
    updateRun(dir, (r) => { r.phases.compare.status = 'failed'; });
    const r = await shoot(dir);
    assert.deepEqual([r.code, /compare 를 먼저/.test(r.err)], [2, true], r.err);
  });

  test('E14: a state on another page of a file with several pages is taken, as WebP when the run says nothing', SLOW, async () => {
    const folder = mkdtempSync(join(tmpdir(), 'pf-paged-'));
    removals.push(() => removeTree(folder));
    const html = readFileSync(writePagedMock(folder), 'utf8'), detail = [click('#first')];
    const run = await briefed(later, { cur: html, aft: html, format: undefined }, (d) => {
      statesOf(d, 'S01', [state('a', detail, { selector: '#rent' })]);
      statesOf(d, 'S02', [state('a', [go('/?__mp=sub/help.html')])]);
      writeJson(join(d, S1), { schemaVersion: 1, slides: [spoken('a', 1, '#rent'), spoken('a', 2, '#info'), spoken('a', 4), spoken('a', 5, '#rent'), spoken('a', 6, '#rent')] });
      writeJson(join(d, S2), { schemaVersion: 1, slides: [spoken('a', 3), slide('a', { cur: [['#back']], aft: [['#back']] })] });
    });
    const r = await shoot(run);
    assert.equal(r.code, 0, r.err);
    const got = records(run);
    assert.deepEqual(Object.keys(got), ['cur-S01-a', 'aft-S01-a', 'cur-S02-a', 'aft-S02-a']);
    assert.deepEqual([Object.keys(got['cur-S01-a'].boxes).sort(), Object.keys(got['aft-S02-a'].boxes)], [['#info', '#rent'], ['#back']]);
    for (const s of Object.values(got)) {
      const bytes = readFileSync(join(run, s.file));
      assert.match(s.file, /\.webp$/);
      assert.deepEqual([bytes.toString('latin1', 0, 4), bytes.toString('latin1', 12, 16), bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1], ['RIFF', 'VP8X', 2000, s.height * 2], s.name);
    }
  });
});
