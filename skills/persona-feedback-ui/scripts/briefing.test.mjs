// The slides of the briefing before any picture is taken: which are missing, how each picture is made, and what a slide
// says about its opinion and items. No browser is needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { missingSlides, readBriefing, resultOf, shotOf, shotsOf } from './lib/briefing.mjs';
import { hashJson, readJson, sha256, updateRun, writeFileAtomic, writeJson } from './lib/run-state.mjs';
import { change, item } from './checkpoint-fixtures.mjs';
import { finishedRun } from './report-fixtures.mjs';
import { removeFile } from './remove-tree.mjs';

const slide = (state, more = {}) => ({ state, opinion: '', items: [], who: '', when: '', now: '저장 단추만 있음', head: '저장 단추에 대상을 적음', body: '나머지는 그대로 둠', cur: [], aft: [], aftBy: '', curSteps: [], aftSteps: [], ...more });
const spoken = (n, selector, more = {}) => slide('a', { opinion: `O0${n}`, who: '사무원', when: '급하게 봄', now: '', cur: selector ? [[selector]] : [], aft: selector ? [[selector]] : [], ...more });
const click = (selector) => [{ do: 'click', selector, value: '' }], wait = (selector) => ({ do: 'wait', selector, value: undefined });
const START = [{ do: 'goto', selector: '', value: '#memo' }], S1 = 'briefing/S01.json', S2 = 'briefing/S02.json';
const bare = (steps) => steps.map((s) => [s.do, s.selector].join(' ').trim());

/** The compared run of report-fixtures.mjs with the slides of both screens. S01:a is entered with START and waits for #save. */
async function briefed(t, work = () => {}) {
  const dir = await finishedRun(t);
  change(dir, 'screen-plan.json', (p) => { Object.assign(p.screens[0].states[0], { steps: START, ready: { selector: '#save' } }); });
  writeJson(join(dir, S1), { schemaVersion: 1, slides: [slide('a', { items: [item(3)] }), spoken(1, '#save'), spoken(2, '#list'), spoken(4), spoken(5, '#save'), spoken(6, '#list')] });
  writeJson(join(dir, S2), { schemaVersion: 1, slides: [spoken(3)] });
  work(dir);
  return dir;
}
const slides = (dir, work, path = S1) => change(dir, path, (d) => work(d.slides));
const entry = (dir, more) => change(dir, 'after-plan.json', (p) => { Object.assign(p.states[0], more); });
/** Shot of a slide by its number on S01. */
const shot = (dir, n, side) => { const data = readBriefing(dir); return shotOf(data, data.slides[n - 1], side); };

test('a screen without slides is named with its file and the next command', async (t) => {
  const dir = await briefed(t);
  assert.deepEqual(missingSlides(dir), []);
  removeFile(join(dir, S2));
  assert.deepEqual(missingSlides(dir), ['장이 없는 화면: S02. briefing/S02.json 을 references/briefing.md 대로 쓰고, briefing shoot 와 장의 검토를 마친 뒤 이어감']);
  assert.deepEqual(missingSlides(dir, ['S01']), []);
  assert.throws(() => readBriefing(dir), { message: missingSlides(dir)[0], exitCode: 1 });
  assert.deepEqual([...new Set(readBriefing(dir, { screens: ['S01'] }).slides.map((s) => s.screen))], ['S01']);
  assert.throws(() => readBriefing(dir, { screens: ['S01', 'S09'] }), { message: /없는 화면: S09/, exitCode: 2 });
  removeFile(join(dir, S1));
  assert.match(missingSlides(dir)[0], /^장이 없는 화면: S01, S02\. briefing\/S01\.json, briefing\/S02\.json 을/);
});
test('slides are read in the order of the screen plan, also from a file with a BOM', async (t) => {
  const dir = await briefed(t);
  writeFileSync(join(dir, S1), `\u{FEFF}${JSON.stringify(readJson(join(dir, S1)))}`);
  const { slides: list, source, format } = readBriefing(dir);
  assert.deepEqual(list.map((s) => [s.screen, s.opinion]), [['S01', ''], ...['O01', 'O02', 'O04', 'O05', 'O06'].map((o) => ['S01', o]), ['S02', 'O03']]);
  assert.deepEqual([list[1].at, list[6].at], ['briefing/S01.json 2번째 장', 'briefing/S02.json 1번째 장']);
  assert.deepEqual([source.cur, source.aft, format], [readJson(join(dir, 'run.json')).base.sha256, readJson(join(dir, 'preview-compare.json')).modifySha256, 'webp']);
});
test('a slide that breaks a rule stops the reading, and one of a screen that is left out does not', async (t) => {
  const dir = await briefed(t, (d) => slides(d, (list) => { list[0].head = '가'.repeat(43); list[1].state = 'z'; }));
  assert.throws(() => readBriefing(dir), { message: /briefing\/S01\.json .*1번째 장\. 제목: 43자임\. 42자까지/, exitCode: 1 });
  assert.equal(readBriefing(dir, { screens: ['S02'] }).slides.length, 1);
  slides(dir, (list) => { list[0].head = '가'; });
  assert.throws(() => readBriefing(dir), /briefing\/S01\.json 2번째 장: 없는 상태: z/);
  assert.equal(readBriefing(dir, { screens: ['S02'] }).slides.length, 1);
  slides(dir, (list) => { list[1].state = 'a'; });
  writeFileAtomic(join(dir, 'base.html'), 'x');
  assert.throws(() => readBriefing(dir), /base\.html 이 준비 단계 뒤에 바뀜/);
  removeFile(join(dir, 'after-plan.json'));
  assert.throws(() => readBriefing(dir), { message: /after-plan\.json/, exitCode: 2 });
});

test('both sides are entered the same way, and more steps come after the wait and give a name of their own', async (t) => {
  const more = click('#list'), dir = await briefed(t, (d) => slides(d, (list) => { list[2].curSteps = more; }));
  const plain = { screen: 'S01', state: 'a', steps: START, ready: { selector: '#save' } };
  for (const side of ['cur', 'aft']) { const { viewport, ...rest } = shot(dir, 1, side); assert.deepEqual([rest, viewport.id], [{ name: `${side}-S01-a`, side, ...plain }, 'desktop']); }
  const own = shot(dir, 3, 'cur');
  assert.deepEqual([own.name, bare(own.steps), own.ready], [`cur-S01-a:${hashJson(more).slice(0, 6)}`, ['goto', 'wait #save', 'click #list'], null]);
  assert.equal(shot(dir, 3, 'aft').name, 'aft-S01-a');
});
test('E8: a state with only aftReady is entered as now and waits for that element', async (t) => {
  const dir = await briefed(t, (d) => entry(d, { aftReady: { selector: '#list' } }));
  assert.deepEqual([shot(dir, 1, 'aft').steps, shot(dir, 1, 'aft').ready, shot(dir, 1, 'cur').ready], [START, { selector: '#list' }, { selector: '#save' }]);
});
test('aftBy takes the steps of the improved page, and without it they are those of the current page', async (t) => {
  const aftSteps = click('#menu'), dir = await briefed(t, (d) => { entry(d, { aftSteps, aftReady: { selector: '#list' } }); slides(d, (list) => { list[1].aftBy = 'review'; }); });
  assert.deepEqual([1, 2].map((n) => { const s = shot(dir, n, 'aft'); return [s.name, s.steps, s.ready]; }), [['aft-S01-a', START, { selector: '#save' }], ['aft-S01-a:review', aftSteps, { selector: '#list' }]]);
  assert.equal(shot(dir, 2, 'cur').name, 'cur-S01-a');
});
/** S01-1 was approved with a preview after a probe and has the new state n. `file` is the current picture in spec/. */
async function added(t, file, owner = item(1)) {
  return briefed(t, (d) => {
    change(d, 'previews.json', (p) => { p.entries[0].probe = 'S01-1-P1'; });
    change(d, 'previews/changes/g/S01-1-A.json', (c) => { c.probes = [{ id: 'S01-1-P1', from: { screen: 'S01', state: 'a' }, steps: click('#open'), ready: { selector: '#box' }, expect: [{ selector: '#box', check: 'exists', value: '' }], why: '확인' }]; });
    change(d, 'screen-plan.json', (p) => { p.screens[0].states.unshift({ ...p.screens[0].states[0], key: 'first', steps: [], ready: null }); });
    change(d, 'after-plan.json', (p) => { p.states.push({ screen: 'S01', key: 'n', origin: 'new', aftSteps: click('#new'), aftReady: null, reason: '확인 조작 뒤', item: owner, originalReplay: null }); });
    change(d, 'spec/S01.json', (s) => { const n = structuredClone(s.states[0]); n.cur.tiles[0].file = file; s.states.push({ ...n, key: 'n' }); });
    slides(d, (list) => { list.push(slide('n', { aft: [['#new']] }), slide('first')); });
  });
}
test('E7: a new state shows the current page after the probe when the reports do', async (t) => {
  const dir = await added(t, 'shots/cur-probe/S01-n.webp'), cur = shot(dir, 7, 'cur'), aft = shot(dir, 7, 'aft');
  assert.deepEqual([cur.name, bare(cur.steps), cur.ready], ['cur-S01-n', ['goto', 'wait #save', 'click #open'], { selector: '#box' }]);
  assert.deepEqual([aft.name, bare(aft.steps), aft.ready], ['aft-S01-n', ['click #new'], null]);
});
test('E7: without a picture after the probe it shows the state of the item, or the first one when the item is of another screen', async (t) => {
  const own = shot(await added(t, 'shots/cur/S01-a.webp'), 7, 'cur');
  assert.deepEqual([own.name, own.steps, own.ready], ['cur-S01-n', START, { selector: '#save' }]);
  const other = shot(await added(t, 'shots/cur/S01-first.webp', 'DOC'), 7, 'cur');
  assert.deepEqual([other.name, other.steps, other.ready], ['cur-S01-n', [], null]);
});
test('E9: a state that the improved page cannot enter has no picture on the right', async (t) => {
  const dir = await briefed(t, (d) => { change(d, 'spec/S01.json', (s) => { Object.assign(s.states[0], { aft: null, aftReason: '들어가지 못함' }); }); slides(d, (list) => { for (const s of list) s.aft = []; }); });
  assert.deepEqual([shot(dir, 1, 'aft'), shot(dir, 1, 'cur').name], [null, 'cur-S01-a']);
  assert.deepEqual(shotsOf(readBriefing(dir)).map((s) => s.name), ['cur-S01-a', 'cur-S02-a', 'aft-S02-a']);
});
test('slides share a picture, whose input follows what is drawn and not the texts', async (t) => {
  const dir = await briefed(t), all = () => Object.fromEntries(shotsOf(readBriefing(dir)).map((s) => [s.name, s])), first = all(), input = () => Object.values(all()).map((s) => s.input);
  assert.deepEqual(Object.keys(first), ['cur-S01-a', 'aft-S01-a', 'cur-S02-a', 'aft-S02-a']);
  assert.deepEqual([first['cur-S01-a'].targets, first['cur-S02-a'].targets], [[[], ['#list'], ['#save']], [[]]]);
  const was = input(), changed = () => input().map((x, i) => x !== was[i]);
  slides(dir, (list) => { list[0].head = '다른 글'; list.reverse(); });
  assert.deepEqual(changed(), [false, false, false, false]);
  slides(dir, (list) => { list.at(-2).cur = [['#save', '#list']]; });
  assert.deepEqual(changed(), [true, false, false, false], 'another selector');
  slides(dir, (list) => { list.at(-2).cur = [['#save']]; });
  writeFileAtomic(join(dir, 'out/modify.html'), 'x');
  assert.deepEqual(changed(), [false, true, false, true], 'another document');
  updateRun(dir, (r) => { r.imageFormat = 'png'; });
  assert.deepEqual([changed(), readBriefing(dir).format], [[true, true, true, true], 'png']);
});

// ---------- the result of a slide ----------

const STATUS = { i: 'implemented', u: 'unresolved', d: 'deferred', r: 'rejected' };
/** `linked` and `own` name the status of each item: i, u, d, r, or I for an item that is only partly solved. */
function result(linked, own = '', stance = 'issue') {
  const letters = [...linked + own], ids = letters.map((_, i) => `S01-${i + 1}`), said = Boolean(stance);
  const data = { opinions: said ? [{ id: 'O01', stance }] : [], items: ids.map((id, i) => ({ id, opinions: said && i < linked.length ? ['O01'] : ['O02'] })), status: Object.fromEntries(ids.map((id, i) => [id, { status: STATUS[letters[i].toLowerCase()], reason: '' }])),
    checks: ids.flatMap((id, i) => (letters[i].toLowerCase() === 'i' ? [{ item: id, result: 'resolved' }, { item: id, result: letters[i] === 'I' ? 'partly' : 'resolved' }] : [])) };
  return resultOf(data, { opinion: said ? 'O01' : '', items: ids.slice(linked.length) });
}
for (const [name, args, expected] of [
  ['no opinion and no item', ['', '', ''], null],
  ['an opinion that objects to nothing', ['i', '', 'no-issue'], 'kept'], ['an opinion that objects to nothing, without an item', ['', '', 'no-issue'], 'kept'],
  ['an opinion without an item', [''], 'left'], ['only held and refused items', ['dr'], 'left'],
  ['only open items', ['uu'], 'open'], ['open and refused', ['ur'], 'open'],
  ['all made and solved', ['ii'], 'fixed'],
  ['made and refused', ['ir'], 'partly'], ['made and held', ['id'], 'partly'], ['made and open', ['iu'], 'partly'], ['made but partly solved', ['iI'], 'partly'],
  ['items without an opinion', ['', 'i', ''], 'fixed'], ['items without an opinion, one refused', ['', 'ir', ''], 'partly'], ['a refused item without an opinion', ['', 'r', ''], 'left'],
  ['an item added to the slide of an opinion', ['i', 'r'], 'partly'], ['an item added to an opinion without one', ['', 'i'], 'fixed'],
]) test(`the result of ${name} is ${expected}`, () => assert.equal(result(...args), expected));
test('an item counts once, and one that is made but not solved asks for compare again', () => {
  const data = { opinions: [{ id: 'O01', stance: 'issue' }], items: [{ id: item(1), opinions: ['O01'] }], status: { [item(1)]: { status: 'implemented', reason: '' } }, checks: [{ item: item(1), result: 'resolved' }] }, own = { opinion: 'O01', items: [item(1)], at: 'briefing/S01.json 1번째 장' };
  assert.equal(resultOf(data, own), 'fixed');
  data.checks.push({ item: item(1), result: 'unresolved' });
  assert.throws(() => resultOf(data, own), { message: /S01-1 .*compare 를 다시 실행/, exitCode: 1 });
});
