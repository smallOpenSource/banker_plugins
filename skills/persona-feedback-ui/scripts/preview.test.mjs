// preview.test.mjs: tests I3, I4, I5-1 to I5-7, I6 and L (previews that fail or run out of time) in a real browser, on the neutral sample mock-hash.html.
// Browser tests skip with the reason when no Chrome, Edge or Chromium is found.
import { strict as assert } from 'node:assert';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SKIP } from '../../../scripts/test-fixtures/persona-browser.mjs';
import { answer, change, pf } from './checkpoint-fixtures.mjs';
import { removeProfile, withBrowser } from './lib/browser-adapter.mjs';
import { composeSets } from './lib/change-set.mjs';
import { presentedHash } from './lib/checkpoint.mjs';
import { lostMarks } from './lib/preview.mjs';
import { createRun, hashPath, readJson, readRun, sha256, updateRun, writeJson } from './lib/run-state.mjs';
import { checkRun } from './lib/schema.mjs';
import { serve } from './lib/static-server.mjs';
import { decodePng } from './png.mjs';

const SLOW = { timeout: 300000 };
const MOCK = fileURLToPath(new URL('../assets/sample/mock-hash.html', import.meta.url)), HTML = readFileSync(MOCK, 'utf8');
const go = (route) => ({ do: 'goto', value: `#/${route}` }), click = (selector) => ({ do: 'click', selector });
const state = (key, ...steps) => ({ key, caption: key, steps, ready: null, clip: null });
const SCREENS = [['S01', '할 일', 'tasks', [state('a', go('tasks')), state('detail', go('tasks'), click('[data-open="task:t1"]'))]], ['S02', '업무 요청', 'requests', [state('a', go('requests')), state('exported', go('requests'), click('#export'))]],
  ['S03', '회의실', 'rooms', [state('a', go('rooms'))]], ['S04', '자료실', 'files', [state('a', go('files'))]], ['S05', '내 기록', 'notes', [state('kept', go('files'), click('[data-keep="f1"]'), go('notes'))]]]
  .map(([id, title, route, states], i) => ({ id, title, route: `#/${route}`, scope: 'screen', viewport: 'desktop', priority: i + 1, tasks: ['보기'], states, observed: [], cautions: [] }));

const edit = (find, text, layer = 'css') => ({ op: 'replace', find, text, layer, copyIds: [] });
const rule = (find, text) => edit(find, `${find}\n${text}`);
const probe = (id, [screen, at], steps, selector) => ({ id, from: { screen, state: at }, steps, ready: null, expect: [{ selector, check: 'exists' }], why: '다른 경로 확인' });

/** One item: its place, what it is about, and the edits of its options. */
const item = (id, [at, ...selectors], edits, more = {}) => ({ id, at, selectors, edits, option: 'A', probes: [], requires: [], stateSteps: [], ...more });
const LATE = item('S01-1', ['a', '.badge.late'], [edit('.badge.late { background: #f8e2df;', '.badge.late { background: #f2b8b0;')]);

describe('previews in a real browser', { skip: SKIP, concurrency: 3 }, () => {
  let root, first;
  const names = ['XDG_CONFIG_HOME', 'TEMP', 'TMP', 'TMPDIR'], was = names.map((n) => process.env[n]);
  before(async () => {
    root = mkdtempSync(join(tmpdir(), 'pf-preview-'));
    for (const n of names) process.env[n] = n === 'XDG_CONFIG_HOME' ? join(root, 'config') : root;
    writeFileSync(join(root, 'mock.html'), HTML);
    first = createRun({ mock: 'mock.html', cwd: root, viewport: { w: 1000, h: 700 } });
    writeFileSync(join(first, 'base.html'), HTML);
    updateRun(first, (r) => { r.base = { sha256: sha256(HTML), byteIdentical: true, transforms: [] }; });
    writeJson(join(first, 'screen-plan.json'), { schemaVersion: 1, groups: [], screens: SCREENS });
    const r = await pf(first, 'shoot', 'cur');
    assert.equal(r.code, 0, r.err);
  }, SLOW);
  after(() => {
    names.forEach((n, i) => { if (was[i] === undefined) delete process.env[n]; else process.env[n] = was[i]; });
    removeProfile(root);
  });

  let count = 0, measured;
  const folder = (n) => join(root, 'persona-feedback', `copy-${n}`);
  /** The selectors that the capture gave to the elements of a place that a class selector means. An id stays as it is. */
  function selectorsOf(x) {
    measured ??= readJson(join(first, 'elements.json')).items;
    const here = measured.filter((e) => e.screen === x.id.slice(0, 3) && e.state === x.at && !e.probe), fits = (e, part) => part.slice(1).split('.').every((c) => e.dom.classes.includes(c));
    return x.selectors.flatMap((s) => {
      if (s.startsWith('#')) return [s];
      const parts = s.split(' '), last = parts.pop(), found = here.filter((e) => fits(e, last) && parts.every((p) => { for (let up = e.dom.parent; up !== null; up = measured[up].dom.parent) if (fits(measured[up], p)) return true; return false; }));
      assert.ok(found.length, `${x.id}: ${s}`);
      return found.map((e) => e.selector);
    });
  }
  const put = (dir, x, items = [x]) => writeJson(join(dir, `previews/changes/${items.length > 1 ? 'combo' : 'g'}/${items.map((v) => v.id).join('+')}-${x.option}.json`), { schemaVersion: 1, items: items.map((v) => ({ item: v.id, option: x.option })), requires: x.requires, baseSha256: sha256(HTML), edits: x.edits,
    stateSteps: x.stateSteps, probes: x.probes, probeSkipReason: x.probes.length ? '' : '한 화면에만 적용됨', why: '시험' });
  /** A run with these items, each with a decision of its own that recommends option A. */
  function runWith(items, { copy = [], cross = [] } = {}) {
    const dir = folder(++count), own = [...new Map(items.map((x) => [x.id, x])).values()], option = (id, more = {}) => ({ id, text: id, previewIds: [], noPreviewReason: '', incompatibleWith: [], ...more });
    cpSync(first, dir, { recursive: true });
    for (const x of items) if (x.edits) put(dir, x);
    writeJson(join(dir, 'items.json'), { schemaVersion: 1, items: own.map((x, i) => ({ id: x.id, screen: x.id.slice(0, 3), state: x.at, title: x.id, opinions: ['O01'], userObservations: [], selectors: selectorsOf(x), problem: ['문제'], fix: ['제안'], decisionId: `D${String(i + 1).padStart(2, '0')}`, irreversible: false, dependsOn: x.requires,
      display: { declared: x.wording ? 'wording' : 'visual', final: null, reason: '', promoted: false }, wording: x.wording ?? [] })) });
    writeJson(join(dir, 'decisions-2.json'), { schemaVersion: 1, checkpoint: 2, decisions: own.map((x, i) => ({ id: `D${String(i + 1).padStart(2, '0')}`, targets: [{ item: x.id, defaultAction: x.kept ? 'none' : 'implement', holdReason: '' }],
      options: [...items.filter((v) => v.id === x.id).map((v) => option(v.option)), option('K', { keep: true })], pick: x.kept ? 'K' : 'A', why: '시험', confidence: 0.9, confidenceWhy: '시험', askCandidate: items.filter((v) => v.id === x.id).length > 1, ask: false, research: [], belowThreshold: false, openQuestion: null })) });
    writeJson(join(dir, 'copy.json'), { schemaVersion: 1, entries: copy });
    writeJson(join(dir, 'previews/cross-probes.json'), { schemaVersion: 1, candidates: [], probes: cross });
    return dir;
  }
  const ok = async (dir, ...argv) => { const r = await pf(dir, 'preview', ...argv); assert.equal(r.code, 0, `${argv.join(' ')}\n${r.err}\n${r.out}`); return r; };
  const read = (dir, file) => readJson(join(dir, file)), entries = (dir) => read(dir, 'previews.json').entries;
  /** Names that two items share are marked as judged, so that the test sees what the replay itself finds. */
  async function ignoreNames(dir) {
    await ok(dir, 'candidates');
    change(dir, 'previews/cross-probes.json', (c) => { c.candidates = read(dir, 'previews/candidates.json').candidates.map((x) => ({ ...x, verdict: 'unrelated', why: '시험', probeIds: [] })); });
  }
  /** Builds and combines. Returns the differences put before the reviewer. */
  async function found(dir, { built = false } = {}) {
    if (!built) await ok(dir, 'build');
    await ignoreNames(dir);
    const written = () => statSync(join(dir, 'previews/review.json'), { throwIfNoEntry: false })?.mtimeMs ?? 0, before = written(), r = await pf(dir, 'preview', 'combine', '--set', 'recommended');
    assert.notEqual(written(), before, `the check stopped before the reviewer: ${r.err}`);
    const list = read(dir, 'previews/review.json').candidates;
    assert.equal(r.code, list.length ? 1 : 0, r.err);
    return list;
  }
  const short = (list) => list.map((c) => `${c.kind} ${c.items.join('+')} ${c.foundIn.screen}:${c.foundIn.state}${c.foundIn.probe ? `#${c.foundIn.probe}` : ''}`);
  const judge = (dir, verdict, resolution = '') => change(dir, 'previews/review.json', (r) => { for (const c of r.candidates) if (!c.verdict) Object.assign(c, { verdict, why: '시험 판정', resolution }); });

  test('I3: previews are made in memory; the input, the base page and out/ stay as they are', SLOW, async () => {
    const dir = runWith([LATE, item('S02-1', ['a', '#new-request'], [rule('.btn-main { background: var(--main); border-color: var(--main); color: #fff; }', '#new-request { border-radius: 0; }')])]);
    mkdirSync(join(dir, 'out'));
    writeFileSync(join(dir, 'out/note.md'), 'x');
    const files = () => [hashPath(readRun(dir).input.path), hashPath(join(dir, 'base.html')), hashPath(join(dir, 'out'))], old = files();
    const own = 'previews/changes/g/S01-1-A.json', reason = (v) => change(dir, own, (s) => { s.probeSkipReason = v; }), bare = /S01-1-A 에 확인 조작이 없음\. 변경 묶음의 probes 에[^\n]*'없음' 은 까닭이 아님/;
    reason('없음');
    for (const args of [['build'], ['check', join(dir, own)]]) { const stopped = await pf(dir, 'preview', ...args); assert.equal(stopped.code, 1); assert.match(stopped.err, bare); }
    reason('한 화면에만 적용됨');
    const r = await ok(dir, 'build');
    assert.match(r.out, /시안 2장, 새로 만듦 2건/);
    assert.deepEqual(files(), old);
    const [e] = entries(dir);
    assert.deepEqual([e.status, e.items, e.screen, e.state, e.checks.changedInBox], ['ready', ['S01-1'], 'S01', 'a', true]);
    assert.deepEqual([...new Set(e.boxes.map((b) => b.side))].sort(), ['current', 'preview']);
    assert.notEqual(hashPath(join(dir, e.current.file)), hashPath(join(dir, e.preview.file)));
    assert.equal(readRun(dir).phases.previews.status, 'done');

    assert.match((await ok(dir, 'build')).out, /새로 만듦 0건, 그대로 씀 2건/);
    put(dir, { ...LATE, edits: [edit('.badge.late { background: #f8e2df;', '.badge.late { background: #ffd0c8;')] });
    assert.match((await ok(dir, 'build')).out, /새로 만듦 1건, 그대로 씀 1건/, 'only the changed set is taken again');

    writeFileSync(join(dir, 'out/modify.html'), 'x');
    assert.match((await pf(dir, 'preview', 'build')).err, /승인 전에 out\/modify\.html/);
    change(dir, 'run.json', (run) => { run.base.sha256 = 'a'.repeat(64); });
    assert.match((await pf(dir, 'preview', 'build')).err, /base\.html 이 준비 단계 뒤에 바뀜/);
  });

  test('I4: what one preview stores is not seen in the next', SLOW, async () => {
    const keeper = item('S04-1', ['a', '.btn-small'], [rule('.btn-small { padding: 2px 8px; font-size: 12px; }', '[data-keep] { font-weight: 700; }')], { probes: [probe('S04-1-P1', ['S04', 'a'], [click('[data-keep="f2"]')], '.toast')] });
    const dir = runWith([keeper, item('S05-1', ['kept', '.entry .name'], [edit('.entry .name { flex: 1; }', '.entry .name { flex: 1; font-style: italic; font-weight: 700; }')])]);
    await ok(dir, 'build');
    const notes = read(dir, 'previews/elements/single-S05-1.json').items.filter((e) => e.visible && e.dom.classes.includes('name')).map((e) => e.text);
    assert.deepEqual(notes, ['출장비 정산 안내 자료를 담음'], 'one note, from its own steps');
    // The same steps in one page do see the note, so the expectation above can fail.
    const server = await serve({ html: HTML }), run = readRun(dir);
    try {
      await withBrowser(async (browser) => {
        const page = await browser.newPage({ url: server.url, viewport: run.viewports[0], clock: run.clock, seed: run.randomSeed });
        await page.goto(server.url);
        for (const s of [go('files'), click('[data-keep="f2"]'), go('files'), click('[data-keep="f1"]'), go('notes')]) await page.step(s);
        assert.equal(await page.run(() => document.querySelectorAll('.entry').length), 2);
      });
    } finally { await server.close(); }
  });

  test('I5-1: two items on one line stand together without a combination set', SLOW, async () => {
    const dir = runWith([item('S01-1', ['a', '#task-sort'], [edit('<button class="btn" id="task-sort">', '<button class="btn btn-main" id="task-sort">', 'template')]), item('S01-2', ['a', '#task-clear'], [edit('id="task-clear">', 'id="task-clear" style="border-radius:0">', 'template')])]);
    assert.deepEqual(short(await found(dir)), []);
    const p = read(dir, 'previews.json'), both = p.entries.find((e) => e.kind === 'combined'), doc = read(dir, both.elements.file), style = (s) => doc.styles[doc.items.find((e) => e.selector === s).style];
    assert.deepEqual([both.items, both.screen, both.state, both.checks.changedInBox], [['S01-1', 'S01-2'], 'S01', 'a', true]);
    assert.equal(style('#task-sort').backgroundColor, 'rgb(138, 68, 32)');
    assert.equal(style('#task-clear').borderRadius.startsWith('0px'), true);
    assert.deepEqual([p.combination.statesChecked, p.combination.statesSkipped, p.combination.combinedOmitted], [7, [], []]);
    assert.deepEqual(checkRun(dir, { groups: ['previews'] }), []);
  });

  test('a shared name called unrelated without a reason is asked for again', SLOW, async () => {
    const dir = runWith([item('S01-1', ['a', '#task-sort'], [edit('<button class="btn" id="task-sort">', '<button class="btn extra" id="task-sort">', 'template')]), item('S01-2', ['a', '#task-clear'], [rule('.toolbar .gap { flex: 1; }', '.extra { opacity: .5; }')])]);
    const left = async () => Number(/판정할 후보 (\d+)건/.exec((await ok(dir, 'candidates')).out)[1]), all = await left(), names = read(dir, 'previews/candidates.json').candidates;
    const judged = (why) => change(dir, 'previews/cross-probes.json', (c) => { c.candidates = names.map((x) => ({ ...x, verdict: 'unrelated', why, probeIds: [] })); });
    assert.deepEqual(names.filter((x) => x.token === 'extra').map((x) => [x.writer, x.reader]), [['S01-1', 'S01-2'], ['S01-2', 'S01-1']]);
    judged('없음');
    assert.equal(await left(), all);
    judged('이름만 같음');
    assert.equal(await left(), 0);
  });

  const line = '.badge.late { background: #f8e2df; color: var(--warn); }';
  test('I5-2: items that overlap are both applied by a combination set, and refused without one', SLOW, async () => {
    const red = item('S01-1', ['a', '.badge.late'], [edit(line, '.badge.late { background: #f2b8b0; color: var(--warn); }')]), wide = item('S01-2', ['a', '.badge.late'], [edit(line, '.badge.late { background: #ffffff; color: var(--warn); font-weight: 700; }')]);
    const dir = runWith([red, wide]);
    await ok(dir, 'build');
    const refused = await pf(dir, 'preview', 'combine', '--set', 'recommended');
    assert.equal(refused.code, 1);
    assert.match(refused.err, /조합 묶음이 필요함.*S01-1, S01-2/);
    put(dir, { ...red, edits: [edit(line, '.badge.late { background: #f2b8b0; color: var(--warn); font-weight: 700; }')] }, [red, wide]);
    // Both are about the same badge, so the reviewer sees each change of the other and calls it intended.
    assert.ok((await found(dir)).every((c) => c.kind === 'interaction'));
    judge(dir, 'intended');
    const reason = (why) => change(dir, 'previews/review.json', (r) => { for (const c of r.candidates) c.why = why; });
    reason('없음');
    const bare = await pf(dir, 'preview', 'combine', '--set', 'recommended');
    assert.deepEqual([bare.code, /판정할 차이: interaction [^\n]*why 에 까닭이 없음\. '없음' 은 까닭이 아님/.test(bare.err)], [1, true], bare.err);
    reason('시험 판정');
    await ok(dir, 'combine', '--set', 'recommended');
    const p = read(dir, 'previews.json'), both = p.entries.find((e) => e.kind === 'combined'), doc = read(dir, both.elements.file), look = doc.styles[doc.items.find((e) => e.visible && e.dom.classes.includes('late')).style];
    assert.deepEqual([look.backgroundColor, look.fontWeight], ['rgb(242, 184, 176)', '700']);
    assert.ok(p.conflicts.length && p.conflicts.every((c) => c.verdict === 'intended'));
  });

  test('a difference that a combination set brings is blamed on its items, one that another item brings on that item', SLOW, async () => {
    const apart = item('S01-1', ['a', '#task-clear'], [edit('id="task-clear">', 'id="task-clear" style="border-radius:0">', 'template')]), spaced = item('S01-4', ['a', '.badge.late'], [rule('.toolbar .gap { flex: 1; }', '.badge.late { letter-spacing: 1px; }')]);
    const red = item('S01-2', ['a', '.badge.late'], [edit(line, '.badge.late { background: #f2b8b0; color: var(--warn); }')]), bold = item('S01-3', ['a', '.badge.late'], [edit(line, '.badge.late { background: #ffffff; color: var(--warn); font-weight: 700; }')]);
    const dir = runWith([apart, red, bold, spaced]);
    put(dir, { ...red, edits: [edit(line, '.badge.late { background: #f2b8b0; color: var(--warn); font-weight: 700; }')] }, [red, bold]);
    const list = await found(dir), told = list.map((c) => `${c.items} ${c.evidence}`).join('\n');
    const by = (id, property) => [...new Set(list.filter((c) => c.kind === 'interaction' && c.items[0] === id && c.evidence.includes(` 의 ${property}: `)).map((c) => c.items.join()))];
    assert.deepEqual([by('S01-2', 'fontWeight'), by('S01-3', 'backgroundColor')], [['S01-2,S01-3'], ['S01-3,S01-2']], told);
    assert.deepEqual([by('S01-2', 'letterSpacing'), by('S01-3', 'letterSpacing')], [['S01-2,S01-4'], ['S01-3,S01-4']], told);
    assert.ok(list.every((c) => !c.items.includes('S01-1')), told);
  });

  test('I5-3: a renamed class takes the style of an item on another screen away', SLOW, async () => {
    const dir = runWith([item('S01-1', ['a', '.count'], [rule('.toolbar .gap { flex: 1; }', '.count { font-weight: 700; }')]),
      item('S02-1', ['a', '.count'], [edit('<span class="count"></span>', '<span class="total"></span>', 'template'), edit("$('.count', view)", "$('.total', view)", 'logic'), rule('.count { color: var(--soft); font-size: 12px; }', '.total { color: var(--ink); font-size: 15px; }')])]);
    const list = await found(dir), hit = list.find((c) => c.kind === 'interaction' && c.items[0] === 'S01-1' && c.foundIn.screen === 'S01');
    assert.ok(hit, short(list).join('\n'));
    assert.deepEqual(hit.items, ['S01-1', 'S02-1'], 'the item that causes it is named');
  });

  const chip = item('S04-1', ['a', '.entry .name'], [edit('<span class="name">${esc(f.name)}</span><span class="meta">${f.size}</span>', '<span class="name">${esc(f.name)}<em class="fresh" data-mx-item="S04-1">최신</em></span><span class="meta">${f.size}</span>', 'template')]);
  const chipCopy = [{ id: 'C01', item: 'S04-1', option: 'A', text: '최신' }];
  test('I5-4: the words of a chip on one screen show up in what another screen stored', SLOW, async () => {
    const dir = runWith([chip, LATE], { copy: chipCopy }), list = await found(dir), hit = list.find((c) => c.kind === 'side-effect' && c.foundIn.screen === 'S05');
    assert.ok(hit, short(list).join('\n'));
    assert.deepEqual([hit.items, /최신 자료를 담음/.test(hit.evidence)], [['S04-1'], true]);
  });

  // The badge of the detail window gets a class after its kind; the rooms use a class of the same name for themselves.
  const badge = item('S01-1', ['detail', '.drawer .badge'], [edit('<span class="badge">${d.kind}</span>', '<span class="badge kind-${kind}">${d.kind}</span>', 'template'), rule('.drawer .close { float: right; }', '.drawer .badge { font-weight: 700; }')]);
  const rooms = item('S03-1', ['a', '.room'], [edit('<span class="room">', '<span class="room kind-room">', 'template'), rule('.grid .when, .grid .room { font-size: 12px; align-self: center; }', '.kind-room { color: var(--main); letter-spacing: 1px; }')]);
  const X01 = { ...probe('X01', ['S03', 'a'], [click('[data-open="room:가람/11시"]')], '.drawer .badge'), items: ['S01-1', 'S03-1'] };
  test('I5-5: a conflict that shows only for another kind of target is found by the cross probe, and only by it', SLOW, async () => {
    const dir = runWith([badge, rooms], { cross: [X01] });
    await ok(dir, 'build');
    const blind = folder(++count);
    cpSync(dir, blind, { recursive: true });
    const list = await found(dir, { built: true });
    assert.ok(list.length > 0);
    assert.ok(list.every((c) => c.foundIn.probe === 'X01'), short(list).join('\n'));
    const { tiles } = read(dir, 'previews/combination/index.json').places.find((p) => p.probe === 'X01');
    assert.ok(tiles.length === 1 && existsSync(join(dir, tiles[0].file)), 'the reviewer can look at the place where the items meet');
    assert.ok(list.some((c) => c.kind === 'interaction' && c.items[0] === 'S01-1'));
    // The same without replaying probes: all states and both previews look fine, so nothing is found.
    change(blind, 'run.json', (r) => { r.previewLimits.comboProbes = 0; });
    assert.deepEqual(await found(blind, { built: true }), []);
    assert.deepEqual(read(blind, 'previews.json').combination.probesSkipped, [{ id: 'X01', reason: '상한' }], 'and that is said');

    // Called a conflict, it stops the run until the set changes. Here one of the two items is put on hold.
    judge(dir, 'conflict');
    const stopped = await pf(dir, 'preview', 'combine', '--set', 'recommended');
    assert.equal(stopped.code, 1);
    assert.match(stopped.err, /충돌이 남음: S01-1/);
    change(dir, 'decisions-2.json', (d) => { Object.assign(d.decisions[1].targets[0], { defaultAction: 'hold', holdReason: 'conflict' }); });
    await ok(dir, 'combine', '--set', 'recommended');
    const p = read(dir, 'previews.json');
    assert.deepEqual([p.combination.items, p.combination.rounds], [[{ item: 'S01-1', option: 'A' }], 2]);
    assert.ok(p.conflicts.length === list.length && p.conflicts.every((c) => c.verdict === 'conflict' && c.resolution === 'held'));
    assert.deepEqual(checkRun(dir, { groups: ['previews'] }), []);

    // Back in the set, but the place is not replayed: the conflict counts as there.
    change(dir, 'decisions-2.json', (d) => { Object.assign(d.decisions[1].targets[0], { defaultAction: 'implement', holdReason: '' }); });
    change(dir, 'run.json', (r) => { r.previewLimits.comboProbes = 0; });
    await ok(dir, 'combine', '--set', 'recommended');
    assert.ok(read(dir, 'previews.json').conflicts.every((c) => c.resolution === 'remaining'));
  });

  const moved = item('S02-1', ['a', '#export', '#more'], [edit('<button class="btn" id="export">내려받기</button>', '', 'template'), edit('<div class="menu-list"><button data-menu="print">', '<div class="menu-list" data-mx-item="S02-1"><button id="export">내려받기</button><button data-menu="print">', 'logic')]);
  test('I5-6: a button moved into a menu is reached with its own steps and is no conflict', SLOW, async () => {
    const own = [{ screen: 'S02', state: 'exported', steps: [go('requests'), click('#more'), click('#export')], ready: null }];
    assert.deepEqual(short(await found(runWith([{ ...moved, stateSteps: own }]))), []);
    const list = await found(runWith([moved]));
    assert.deepEqual(short(list), ['replay S02-1 S02:exported'], 'without its steps the state is lost');
  });

  test('a place that could not be entered is tried again on the next run, and stays named while it fails', SLOW, async () => {
    const dir = runWith([LATE]), index = 'previews/combination/index.json', slow = () => change(dir, index, (x) => { Object.assign(x.places.find((p) => p.screen === 'S03'), { error: '화면을 열지 못함', tiles: [] }); });
    assert.deepEqual(short(await found(dir)), []);
    slow();
    const again = await ok(dir, 'combine', '--set', 'recommended');
    assert.deepEqual(again.out.match(/\S+ 재생/g), ['S03:a 재생'], 'only that place');
    assert.deepEqual([read(dir, index).places.find((p) => p.screen === 'S03').error, read(dir, 'previews.json').combination.statesSkipped], [null, []]);
    slow();
    clock(dir, 21);
    const late = await pf(dir, 'preview', 'combine', '--set', 'recommended');
    assert.equal(late.code, 1);
    assert.match(late.err, /판정할 차이: replay S01-1 S03:a/, 'without time the failure is still known');
    const lost = runWith([moved]);
    await ok(lost, 'build');
    await ignoreNames(lost);
    for (let i = 0; i < 2; i++) {
      const r = await pf(lost, 'preview', 'combine', '--set', 'recommended');
      assert.match(r.out, /S02:exported 재생 실패/, `run ${i + 1}`);
      assert.deepEqual(short(read(lost, 'previews/review.json').candidates), ['replay S02-1 S02:exported']);
    }
  });

  test('I5-7: a focus ring that another item covers is found by the probe that presses Tab', SLOW, async () => {
    const tab = [{ do: 'press', selector: '[data-tab="all"]', value: 'Tab' }];
    const ring = item('S01-1', ['a', '.tab'], [rule('.tab.on { border-bottom-color: var(--main); font-weight: 700; }', '.tab { letter-spacing: 1px; }\n.tab:focus-visible { outline: 4px solid var(--warn); }')], { probes: [probe('S01-1-P1', ['S01', 'a'], tab, '[data-tab="open"]:focus-visible')] });
    const flat = item('S01-2', ['a', '#task-sort', '#task-clear'], [rule('.toolbar .gap { flex: 1; }', '.toolbar button { outline: none !important; }\n#task-sort, #task-clear { border-radius: 0; }')]);
    const list = await found(runWith([ring, flat])), hit = list.find((c) => c.kind === 'interaction' && c.items[0] === 'S01-1' && c.foundIn.probe === 'S01-1-P1');
    assert.ok(hit, short(list).join('\n'));
    assert.match(hit.evidence, /outline/);
    assert.ok(list.every((c) => c.foundIn.probe), 'no state shows it');
  });

  test('I6: a change of the source lives through a new drawing, a patch of the finished screen does not', SLOW, async () => {
    const mark = (id) => ` data-mx-item="${id}"`, run = readRun(first);
    const page = composeSets(HTML, [{ schemaVersion: 1, items: [{ item: 'S01-1', option: 'A' }], requires: [], baseSha256: sha256(HTML), stateSteps: [], edits: [edit('<span class="badge late">', `<span class="badge late"${mark('S01-1')}>`, 'template')] },
      { schemaVersion: 1, items: [{ item: 'S02-1', option: 'A' }], requires: [], baseSha256: sha256(HTML), stateSteps: [], edits: [edit("badge.textContent = request.state;", "badge.textContent = request.state;\n  badge.dataset.mxItem = 'S02-1';", 'logic')] }]);
    const patch = (selector, id) => (p) => p.run(({ s, v }) => { document.querySelector(s).setAttribute('data-mx-item', v); }, { s: selector, v: id });
    const servers = [await serve({ html: page }), await serve({ html: HTML })];
    try {
      await withBrowser(async (browser) => {
        const lost = (server, here, away, prepare) => lostMarks(browser, run, { url: server.url, here: { steps: [go(here)] }, away: { steps: [go(away)] }, viewport: run.viewports[0], prepare });
        assert.deepEqual(await lost(servers[0], 'tasks', 'files'), [], 'template');
        assert.deepEqual(await lost(servers[0], 'requests', 'files'), [], 'createElement');
        assert.deepEqual(await lost(servers[1], 'tasks', 'files', patch('.badge.late', 'S01-1')), ['S01-1']);
        assert.deepEqual(await lost(servers[1], 'requests', 'files', patch('.entry .badge', 'S02-1')), ['S02-1']);
        // a mark that hides while the mouse is on it: the way back ends with a click there
        const [hides, stays] = ['nav:hover i', 'nav.never i'].map((selector) => `<!doctype html><title>t</title><style>${selector}{display:none}</style><nav><button id="one" onclick="draw()">하나</button><button id="two" onclick="view.textContent = '둘'">둘</button><i data-mx-item="S01-1">표시</i></nav><p id="view"></p><script>function draw() { view.textContent = '하나'; }</script>`);
        for (const html of [hides, stays, stays.replace("'둘'\"", "'둘'; document.querySelector('i').remove()\"")]) servers.push(await serve({ html }));
        for (const [server, here, expected] of [[servers[2], [click('#one')], []], [servers[2], [], []], [servers[3], [click('#one')], []], [servers[4], [click('#one')], ['S01-1']]]) {
          assert.deepEqual(await lostMarks(browser, run, { url: server.url, here: { steps: here }, away: { steps: [click('#two')] }, viewport: run.viewports[0] }), expected);
        }
      });
    } finally { for (const s of servers) await s.close(); }
  });

  describe('own checks of a preview', () => {
    const reason = async (x, more) => { const dir = runWith([x], more), r = await pf(dir, 'preview', 'check', join(dir, `previews/changes/g/${x.id}-A.json`)); return { dir, code: r.code, text: r.err + r.out }; };
    test('preview check accepts a good set and leaves the run as it was', SLOW, async () => {
      const { dir, code, text } = await reason(LATE);
      assert.equal(code, 0, text);
      assert.doesNotMatch(text, /표시 종류/);
      assert.ok(existsSync(join(dir, 'previews/changes/g/S01-1-A.png')));
      assert.equal(existsSync(join(dir, 'previews.json')), false);
      assert.equal(readRun(dir).phases.previews.status, 'pending');
    });
    for (const [why, x, copy, message] of [
      ['anchor', { ...LATE, edits: [edit('.no-such-rule {', '.other {')] }, [], /찾/],
      ['script-error', { ...LATE, edits: [...LATE.edits, edit("const view = document.getElementById('view');", "const view = document.getElementById('view'); setTimeout(() => { missing(); });", 'logic')] }, [], /오류/],
      ['script-error', { ...LATE, edits: [...LATE.edits, edit('id="toast-area" role', 'role', 'html')] }, [], /기준 문서의 id 가 없어짐: toast-area/],
      ['script-error', { ...chip, edits: [edit(chip.edits[0].find, chip.edits[0].text.replace(' data-mx-item="S04-1"', ''), 'template')] }, chipCopy, /요소를 추가했는데 data-mx-item 표시가 없음: S04-1/],
      ['script-error', { ...chip, edits: [edit(chip.edits[0].find, `<!-- S04-1 -->${chip.edits[0].text.replace(' data-mx-item="S04-1"', '')}`, 'template')] }, chipCopy, /요소를 추가했는데 data-mx-item 표시가 없음: S04-1/],
      ['script-error', { ...chip, edits: [edit(chip.edits[0].find, chip.edits[0].text.replace('<em ', '<em data-mx="new" '), 'template')] }, chipCopy, /표시 종류가 add 나 wrap 이 아님: S04-1/],
      ['state', { ...LATE, probes: [probe('S01-1-P1', ['S01', 'a'], [click('#task-sort')], '.never')] }, [], /S01-1-P1/],
      ['no-change', { ...LATE, edits: [edit('.badge.late { background: #f8e2df;', '.badge.late { background: rgb(248, 226, 223);')] }, [], /바뀌지 않음/],
      ['copy', chip, [], /합의하지 않은 문구: 최신/],
      ['copy', item('S01-1', ['a', '.badge.late'], [edit('.badge { border-radius: 10px; padding: 1px 8px;', '.badge { overflow: hidden; width: 12px; height: 18px; border-radius: 10px; padding: 1px 0;')]), [], /잘린 요소/],
    ]) {
      test(`preview check names the reason ${why}: ${message.source}`, SLOW, async () => {
        const { code, text } = await reason(x, { copy });
        assert.equal(code, 1, text);
        assert.match(text, new RegExp(`A: ${why}\\. `));
        assert.match(text, message);
      });
    }
    test('preview check sends back a set that takes a text off the screen, until the item names it or the set says why', SLOW, async () => {
      const x = item('S01-1', ['a', '#task-list'], [edit('<span class="meta">${task.owner}</span>', '<span class="meta"></span>', 'template')]), { dir, code, text } = await reason(x), file = join(dir, 'previews/changes/g/S01-1-A.json'), again = () => pf(dir, 'preview', 'check', file);
      assert.equal(code, 1, text);
      const [, first] = /S01-1 A: 있던 글자가 화면에서 사라지는데 항목의 fix 와 wording 에 없음\. "([^"]+)"[^\n]*\(S01:a\)\. 까닭을 적지 않음\. 원래 글자를 그대로 두고[^\n]*removes 에 \{ "text": "\1", "why"/.exec(text) ?? assert.fail(text);
      change(dir, 'previews/changes/g/S01-1-A.json', (s) => { s.removes = [{ text: first, why: '담당은 자세히에서 보임' }]; });
      const told = await again();
      assert.equal(told.code, 0, told.err);
      assert.match(told.out, /화면에서 사라지는 글자 "[^\n]*까닭: 담당은 자세히에서 보임\n/);
      change(dir, 'previews/changes/g/S01-1-A.json', (s) => { delete s.removes; s.edits[0].text = `${s.edits[0].find}<!-- -->`; s.edits.push(...LATE.edits); });
      const kept = await again();
      assert.equal(kept.code, 0, kept.err);
      assert.doesNotMatch(kept.out, /사라지는 글자|이 시안에 없는 글자/);
      change(dir, 'items.json', (d) => { d.items[0].fix = ["늦은 일에 '기한 지남' 글자를 보임"]; });
      const part = await again();
      assert.equal(part.code, 0, part.err);
      assert.match(part.out, /고침의 일부만 담음\. 이 시안에 없는 글자 "기한 지남"\. 변경 묶음에 더함/);
    });
    test('unstable: a target inside an area that moves by itself has no picture, one beside it has', SLOW, async () => {
      const dir = runWith([LATE]), file = join(dir, 'previews/changes/g/S01-1-A.json'), area = (rect) => change(dir, 'elements.json', (d) => { d.unstable = [{ screen: 'S01', state: 'a', rect, reason: '시험' }]; });
      area({ x: 0, y: 0, w: 1000, h: 5000 });
      const inside = await pf(dir, 'preview', 'check', file);
      assert.equal(inside.code, 1);
      assert.match(inside.err, /A: unstable\. /);
      area({ x: 0, y: 0, w: 5, h: 5 });
      const beside = await pf(dir, 'preview', 'check', file);
      assert.equal(beside.code, 0, beside.err);
    });
    test('build and combine refuse them too: a set of one item, and a combination set written after build', SLOW, async () => {
      const bare = runWith([{ ...LATE, edits: [...LATE.edits, edit('id="toast-area" role', 'role', 'html')] }]), built = await pf(bare, 'preview', 'build');
      assert.equal(built.code, 1);
      assert.match(built.out, /S01-1-A 실패\(script-error\): 기준 문서의 id 가 없어짐: toast-area/);
      const clear = item('S01-2', ['a', '#task-clear'], [edit('id="task-clear">', 'id="task-clear" style="border-radius:0">', 'template')]), dir = runWith([LATE, clear]), both = [...LATE.edits, ...clear.edits];
      await ok(dir, 'build');
      await ignoreNames(dir);
      for (const [more, message] of [[edit('id="toast-area" role', 'role', 'html'), /실패: 기준 문서의 id 가 없어짐: toast-area/], [edit('<div class="empty">기록 없음</div>', '<div class="empty">기록 없음 <b>0건</b></div>', 'template'), /실패: 요소를 추가했는데 data-mx-item 표시가 없음: S01-1, S01-2/]]) {
        put(dir, { ...LATE, edits: [...both, more] }, [LATE, clear]);
        const r = await pf(dir, 'preview', 'combine', '--set', 'recommended');
        assert.deepEqual([r.code, message.test(r.err)], [1, true], r.err);
      }
      put(dir, { ...LATE, edits: both }, [LATE, clear]);
      assert.doesNotMatch((await pf(dir, 'preview', 'combine', '--set', 'recommended')).err, /실패/);
    });
    test('an agreed text passes', SLOW, async () => { const r = await reason(chip, { copy: chipCopy }); assert.equal(r.code, 0, r.text); });
    test('a new element without the kind of its mark is told, not refused, when it has no id', SLOW, async () => {
      const bare = await reason(chip, { copy: chipCopy }), kind = await reason({ ...chip, edits: [edit(chip.edits[0].find, chip.edits[0].text.replace('<em ', '<em data-mx="add" '), 'template')] }, { copy: chipCopy });
      assert.equal(bare.code, 0, bare.text);
      assert.match(bare.text, /표시 종류를 확인하지 못함: S04-1 '최신'/);
      assert.equal(kind.code, 0, kind.text);
      assert.doesNotMatch(kind.text, /표시 종류/);
    });
  });

  test('an item that needs another is shown with it, and has no picture when the other cannot be applied', SLOW, async () => {
    const bold = item('S01-2', ['a', '.badge.late'], [edit('background: #f2b8b0;', 'background: #f2b8b0; font-weight: 700;')], { requires: ['S01-1'] }), dir = runWith([LATE, bold]);
    await ok(dir, 'build');
    const e = entries(dir).find((x) => x.items[0] === 'S01-2'), doc = read(dir, e.elements.file), look = doc.styles[doc.items.find((x) => x.visible && x.dom.classes.includes('late')).style];
    assert.deepEqual([e.status, e.withDependencies, look.backgroundColor, look.fontWeight], ['ready', ['S01-1'], 'rgb(242, 184, 176)', '700']);
    const alone = runWith([{ ...LATE, edits: [edit('.no-such-rule {', '.other {')] }, bold, chip], { copy: chipCopy }), r = await pf(alone, 'preview', 'build');
    assert.equal(r.code, 1);
    assert.match(r.err, /다시 작성할 변경 묶음: S01-2-A/);
  });

  test('A5-3: probes over the limit are not replayed alone and are named as not checked; within it none is named', SLOW, async () => {
    const press = (id, at, selector) => probe(id, at, [click(selector)], selector);
    const dir = runWith([{ ...LATE, probes: [press('S01-1-P1', ['S01', 'a'], '#task-sort')] }, { ...chip, probes: [press('S04-1-P1', ['S04', 'a'], '[data-keep="f1"]')] }], { copy: chipCopy }), alone = (id) => existsSync(join(dir, `previews/elements/probe-${id}.json`));
    const skipped = async () => { await ok(dir, 'combine', '--set', 'recommended'); return read(dir, 'previews.json').combination.probesSkipped; };
    change(dir, 'run.json', (r) => { r.previewLimits.singleProbes = 1; });
    assert.match((await ok(dir, 'build')).out, /확인 조작 상한을 넘어 단독으로 재생하지 않음: S04-1-P1/);
    assert.deepEqual([alone('S01-1-P1'), alone('S04-1-P1')], [true, false]);
    await found(dir, { built: true });
    judge(dir, 'intended');
    assert.deepEqual(await skipped(), [{ id: 'S04-1-P1', reason: '단독 적용본에서 재생하지 않음' }]);
    change(dir, 'run.json', (r) => { r.previewLimits.singleProbes = 2; });
    assert.match((await ok(dir, 'build')).out, /새로 만듦 1건, 그대로 씀 1건/);
    assert.deepEqual([alone('S04-1-P1'), await skipped()], [true, []]);
  });

  test('A5-2: an item over the limit has no picture of its own but is measured alone, and its conflict is found', SLOW, async () => {
    const dir = runWith([badge, rooms], { cross: [X01] });
    change(dir, 'run.json', (r) => { r.previewLimits.single = 0; });
    await ok(dir, 'build');
    assert.deepEqual(entries(dir), []);
    for (const id of ['S01-1', 'S03-1']) assert.ok(existsSync(join(dir, `previews/elements/single-${id}.json`)), id);
    assert.ok((await found(dir, { built: true })).some((c) => c.kind === 'interaction'));
    judge(dir, 'intended');
    await ok(dir, 'combine', '--set', 'recommended');
    const p = read(dir, 'previews.json'), linked = p.entries.filter((e) => e.kind === 'single');
    assert.deepEqual(linked.map((e) => [e.status, p.entries.some((c) => c.id === e.linkedPreviewId && c.kind === 'combined' && c.items.includes(e.items[0]))]), [['combined-only', true], ['combined-only', true]]);
    assert.deepEqual(checkRun(dir), []);
  });

  describe('L: previews that cannot be made', () => {
    const bad = (n) => item(`S01-${n}`, ['a', '.badge.late'], [edit(`.no-rule-${n} {`, '.x {')]);
    const colors = ['.brand', '.head', '.toolbar', '.tab', '.entry', '.badge', '.count'], good = (n) => item(`S01-${n}`, ['a', colors[n % 7]], [rule(['.brand { font-size: 17px; font-weight: 700; margin: 0 8px 18px; }', '.head h1 { font-size: 22px; margin: 0; }', '.toolbar .gap { flex: 1; }', '.tab.on { border-bottom-color: var(--main); font-weight: 700; }', '.entry .name { flex: 1; }', '.badge.good { background: #e9efdc; color: var(--ok); }', '.count { color: var(--soft); font-size: 12px; }'][n % 7], `${colors[n % 7]} { background: #dfe8f2; }`)]);
    /** Builds until nothing is asked for any more. */
    const finish = async (dir) => { const one = await pf(dir, 'preview', 'build'); return { one, two: await pf(dir, 'preview', 'build') }; };
    test('1 of 3 fails: a rewrite is asked for once, then the item is on hold and the run goes on', SLOW, async () => {
      const dir = runWith([bad(1), good(2), good(3)]), { one, two } = await finish(dir);
      assert.equal(one.code, 1);
      assert.match(one.err, /다시 작성할 변경 묶음: S01-1-A/);
      assert.equal(two.code, 0, two.err);
      assert.deepEqual(entries(dir).map((e) => [e.items[0], e.status, e.missingReason]), [['S01-1', 'missing', 'anchor'], ['S01-2', 'ready', ''], ['S01-3', 'ready', '']]);
      assert.deepEqual(read(dir, 'decisions-2.json').decisions[0].targets, [{ item: 'S01-1', defaultAction: 'hold', holdReason: 'no-preview' }]);
    });
    test('3 of 3 fail: checkpoint 2 does not open; a new execution gives one more rewrite, which helps', SLOW, async () => {
      const dir = runWith([bad(1), bad(2), bad(3)]), { two } = await finish(dir);
      assert.equal(two.code, 1);
      assert.match(two.err, /확인 2를 열지 않음.*모두 시안 없음/);
      assert.equal(readRun(dir).phases.previews.status, 'failed');
      const again = await pf(dir, 'preview', 'build');
      assert.match(again.err, /다시 작성할 변경 묶음: S01-1-A/, 'the new execution asks once more');
      for (const n of [1, 2, 3]) put(dir, { ...bad(n), edits: LATE.edits });
      await ok(dir, 'build');
      assert.ok(entries(dir).every((e) => e.status === 'ready'));
      assert.ok(read(dir, 'decisions-2.json').decisions.every((d) => d.targets[0].defaultAction === 'implement'));
    });
    test('4 of 10 fail: more than 30% stops too', SLOW, async () => {
      const dir = runWith([1, 2, 3, 4].map(bad).concat([5, 6, 7, 8, 9, 10].map(good)));
      assert.match((await finish(dir)).two.err, /시안 없음 4건이 필요한 10건의 30%를 넘음/);
    });
    test('only a wording: no picture, and the run goes on', SLOW, async () => {
      const words = { selector: '#task-clear', objectLabel: '비우기 단추', kind: 'text', before: '비우기', after: '모두 비우기' }, copy = [{ id: 'C01', item: 'S01-1', option: 'A', text: '모두 비우기' }];
      const x = item('S01-1', ['a', '#task-clear'], [{ ...edit('id="task-clear">비우기<', 'id="task-clear">모두 비우기<', 'text'), copyIds: ['C01'] }], { wording: [words] }), dir = runWith([x], { copy });
      await ok(dir, 'build');
      assert.deepEqual([entries(dir), read(dir, 'items.json').items[0].display.final], [[], 'wording']);
      const wrong = runWith([{ ...x, wording: [{ ...words, after: '전부 비우기' }] }], { copy });
      assert.match((await pf(wrong, 'preview', 'build')).out, /바꾼 뒤의 문구가 화면에 없음/);
    });
    test('C5-1: an item that keeps the screen needs no preview and does not count', SLOW, async () => {
      const dir = runWith([good(2), item('S01-1', ['a', '.brand'], null, { kept: true })]);
      const r = await pf(dir, 'preview', 'build');
      assert.equal(r.code, 0, r.err);
      assert.deepEqual(entries(dir).map((e) => e.items[0]), ['S01-2']);
    });
    test('a set that nobody wrote is said to be unwritten, and not to be stopped by a limit', SLOW, async () => {
      const dir = runWith([good(2), item('S01-1', ['a', '.brand'], null), good(3), good(4)]);
      assert.equal((await pf(dir, 'preview', 'build')).code, 1);
      const r = await pf(dir, 'preview', 'build'); // nothing was written since
      assert.equal(r.code, 0, r.err);
      assert.equal(entries(dir).find((e) => e.items[0] === 'S01-1').missingReason, 'unwritten');
      assert.match(r.out, /S01-1-A 시안 없음\(unwritten\): 변경 묶음을 쓰지 않음/);
      const shown = (await pf(dir, 'preview', 'status')).out;
      assert.match(shown, /시안 없음 1건: S01-1 unwritten/);
      assert.doesNotMatch(r.out + shown, /limit|상한/);
    });
    test('time is up: what was not written is missing, and the next execution has the whole time again', SLOW, async () => {
      const dir = runWith([good(2), item('S01-1', ['a', '.brand'], null)]);
      const one = await pf(dir, 'preview', 'build');
      assert.deepEqual([one.code, /작성할 변경 묶음: S01-1-A/.test(one.err)], [1, true]);
      change(dir, 'run.json', (r) => { r.phases.previews.startedAt = new Date(Date.now() - 31 * 60000).toISOString(); });
      const late = await pf(dir, 'preview', 'build');
      assert.equal(late.code, 0, late.err);
      assert.deepEqual(entries(dir).find((e) => e.items[0] === 'S01-1').missingReason, 'limit');
      put(dir, { ...bad(1), selectors: ['.brand'] });
      const wrong = await pf(dir, 'preview', 'build');
      assert.deepEqual([wrong.code, /다시 작성할 변경 묶음: S01-1-A/.test(wrong.err)], [1, true], 'its first set may fail once like any other');
      put(dir, item('S01-1', ['a', '.brand'], good(7).edits));
      const again = await pf(dir, 'preview', 'build');
      assert.equal(again.code, 0, again.err);
      assert.ok(entries(dir).every((e) => e.status === 'ready'), 'the clock started anew');
    });
  });

  /** A run about a small page with one screen and two items, S01-1 on #a and S01-2 on #b. `save` writes the set of one. */
  async function smallRun(html) {
    const from = runWith([LATE]), mock = `small-${count}.html`;
    writeFileSync(join(root, mock), html);
    const dir = createRun({ mock, cwd: root, viewport: { w: 1000, h: 300 } });
    writeFileSync(join(dir, 'base.html'), html);
    updateRun(dir, (r) => { r.base = { sha256: sha256(html), byteIdentical: true, transforms: [] }; });
    writeJson(join(dir, 'screen-plan.json'), { schemaVersion: 1, groups: [], screens: [{ ...SCREENS[0], states: [state('a')] }] });
    const shot = await pf(dir, 'shoot', 'cur');
    assert.equal(shot.code, 0, shot.err);
    const items = read(from, 'items.json').items, { decisions } = read(from, 'decisions-2.json'), id = (n) => ({ id: `S01-${n}`, selectors: [n === 1 ? '#a' : '#b'], decisionId: `D0${n}` });
    writeJson(join(dir, 'items.json'), { schemaVersion: 1, items: [1, 2].map((n) => ({ ...items[0], ...id(n) })) });
    writeJson(join(dir, 'decisions-2.json'), { schemaVersion: 1, checkpoint: 2, decisions: [1, 2].map((n) => ({ ...decisions[0], id: `D0${n}`, targets: [{ item: `S01-${n}`, defaultAction: 'implement', holdReason: '' }] })) });
    writeJson(join(dir, 'copy.json'), { schemaVersion: 1, entries: [] });
    const save = (n, edits, probes = []) => writeJson(join(dir, `previews/changes/g/S01-${n}-A.json`), { schemaVersion: 1, items: [{ item: `S01-${n}`, option: 'A' }], requires: [], baseSha256: sha256(html), edits, stateSteps: [], probes, probeSkipReason: probes.length ? '' : '한 화면에만 적용됨', why: '시험' });
    return { dir, save };
  }

  test('console errors: an old one is no candidate, one that only the set brings is; a set changed after build is refused', SLOW, async () => {
    const html = `<!doctype html><title>t</title><style>button{color:black}</style><button id="a" onclick="console.error('old')">가</button><button id="b">나</button><script>function show() { return 1; }\nconst b = document.getElementById('b');</script>`;
    const { dir, save } = await smallRun(html), probeOf = (id, selector) => ({ id, from: { screen: 'S01', state: 'a' }, steps: [click(selector)], ready: null, expect: [{ selector, check: 'exists' }], why: '시험' });
    const renamed = [edit('button{color:black}', 'button{color:black}\n#a{color:red}'), edit('function show()', 'function reveal()', 'logic')], used = [edit('<button id="b">', '<button id="b" style="color:blue">', 'html'), edit("getElementById('b');", "getElementById('b');\nb.addEventListener('click', () => show());", 'logic')];
    save(1, renamed, [probeOf('S01-1-P1', '#a')]);
    save(2, used, [probeOf('S01-2-P1', '#b')]);
    const list = await found(dir);
    assert.deepEqual(short(list), ['replay S01-2 S01:a#S01-2-P1']);
    assert.match(list[0].evidence, /새 콘솔 오류.*show/);

    save(1, [renamed[0]], [probeOf('S01-1-P1', '#a')]);
    assert.match((await pf(dir, 'preview', 'combine', '--set', 'recommended')).err, /변경 묶음이 바뀐 항목: S01-1/);
    assert.deepEqual(await found(dir), [], 'the old error is still there and is not named');
  });

  test('a page higher than one picture: each item is shown in the part it stands in', SLOW, async () => {
    const { dir, save } = await smallRun('<!doctype html><title>t</title><style>body{margin:0}#a{color:black}#b{color:black}</style><button id="a">가</button><div style="height:17000px"></div><button id="b">나</button>');
    save(1, [edit('#a{color:black}', '#a{color:red}')]);
    save(2, [edit('#b{color:black}', '#b{color:red}')]);
    await ok(dir, 'build');
    const shots = readJson(join(dir, 'shots/cur/index.json')).states[0].tiles, [top, low] = entries(dir);
    assert.ok(shots.length > 1);
    assert.deepEqual([top.current.file, low.current.file], [shots[0].png.file, shots.at(-1).png.file]);
    assert.deepEqual([top.yCss, low.yCss], [undefined, shots.at(-1).yCss], 'where that part begins');
    assert.ok(low.boxes.length === 2 && low.boxes.every((b) => b.item === 'S01-2' && b.y + b.h <= shots.at(-1).hCss), 'boxes count from the top of that part');
    const size = (e) => { const { width, height } = decodePng(readFileSync(join(dir, e.preview.file))); return [width, height]; }, { dpr } = readRun(dir).viewports[0];
    assert.deepEqual([size(top)[1], size(low)[1]], [shots[0].hCss * dpr, shots.at(-1).hCss * dpr]);
  });

  test('a picture of the set that is a lower part of a high page says where that part begins', SLOW, async () => {
    const { dir, save } = await smallRun('<!doctype html><title>t</title><style>body{margin:0}#a{color:black}#b{color:black}</style><div style="height:17000px"></div><button id="a">가</button><button id="b">나</button>');
    save(1, [edit('#a{color:black}', '#a{color:red}')]);
    save(2, [edit('#b{color:black}', '#b{color:red}')]);
    assert.deepEqual(await found(dir), []);
    const all = entries(dir).find((e) => e.kind === 'combined'), low = readJson(join(dir, 'shots/cur/index.json')).states[0].tiles.at(-1);
    assert.deepEqual([all.current.file, all.yCss], [low.png.file, low.yCss]);
  });

  test('C5-2: over 20 minutes the rest is not checked and said so; with nothing checked the run stops', SLOW, async () => {
    const dir = runWith([LATE, item('S01-2', ['a', '.brand'], [rule('.brand { font-size: 17px; font-weight: 700; margin: 0 8px 18px; }', '.brand { color: var(--main); }')])]);
    await ok(dir, 'build');
    await ignoreNames(dir);
    change(dir, 'run.json', (r) => { r.previewLimits.comboMinutes = 0; });
    const none = await pf(dir, 'preview', 'combine', '--set', 'recommended');
    assert.equal(none.code, 1);
    assert.match(none.err, /모음 시안이 지금의 권고와 다름/);
    assert.equal(readRun(dir).phases.proposal.status, 'failed');
    change(dir, 'run.json', (r) => { r.previewLimits.comboMinutes = 20; });
    await ok(dir, 'combine', '--set', 'recommended');
    // Time runs out after two of the states of the same set.
    change(dir, 'previews/combination/index.json', (x) => { x.places = x.places.filter((p) => p.screen === 'S01'); });
    change(dir, 'run.json', (r) => { r.phases.proposal.startedAt = new Date(Date.now() - 21 * 60000).toISOString(); });
    const late = await ok(dir, 'combine', '--set', 'recommended'), c = read(dir, 'previews.json').combination;
    assert.match(late.out, /조합 미점검: S02:a/);
    assert.deepEqual([c.statesChecked, c.statesSkipped.length], [2, 5]);
    assert.ok(entries(dir).some((e) => e.kind === 'combined'));
    assert.deepEqual(checkRun(dir, { groups: ['previews'] }), []);
  });

  test('an item that hides or recolors the parent of another one is named, with the item that did it', SLOW, async () => {
    const hits = (list, words) => list.filter((c) => c.kind === 'interaction' && c.items[0] === 'S01-1' && c.items.includes('S01-2') && words.test(c.evidence));
    const main = item('S01-1', ['a', '#task-sort'], [edit('<button class="btn" id="task-sort">', '<button class="btn btn-main" data-mx-item="S01-1" id="task-sort">', 'template')]);
    const hidden = await found(runWith([main, item('S01-2', ['a', '.toolbar'], [rule('.toolbar .gap { flex: 1; }', '#view .note + .toolbar { display: none; }')])]));
    assert.equal(hits(hidden, /#task-sort 의 exists: true 에서 false/).length, 1, short(hidden).join('\n'));
    const mark = item('S01-1', ['a', '.entry .name'], [edit('<span class="name">${esc(task.name)}</span>', '<span class="name">${esc(task.name)}<em data-mx-item="S01-1" style="background:#fff">담당</em></span>', 'template')]);
    const dark = await found(runWith([mark, item('S01-2', ['a', '.entry'], [rule('.entry .name { flex: 1; }', '#task-list .entry { background: #2e2620; color: #fff; }')])], { copy: [{ id: 'C01', item: 'S01-1', option: 'A', text: '담당' }] }));
    assert.ok(hits(dark, /em.* 의 color: .* 에서 rgb\(255, 255, 255\)/).length, short(dark).join('\n'));
  });

  test('differences side by side are each named with the item that did them', SLOW, async () => {
    const causes = (list, kind, place, words) => list.filter((c) => c.kind === kind && c.foundIn.state === place && c.foundIn.screen === 'S01' && words.test(c.evidence)).map((c) => c.items.join());
    // The badge and the button of the detail window belong to no item. Both also get the same new weight.
    const badges = item('S01-1', ['a', '.badge'], [edit('background: #efe8de; }', 'background: #d8c8b0; font-weight: 700; }')]), buttons = item('S02-1', ['a', '.btn-small'], [edit('.btn-small { padding: 2px 8px;', '.btn-small { padding: 2px 8px; border-radius: 0; font-weight: 700;')]);
    const beside = await found(runWith([badges, buttons])), effects = (words) => causes(beside, 'side-effect', 'detail', words), told = beside.map((c) => `${c.items} ${c.evidence}`).join('\n');
    assert.deepEqual([effects(/aside.* > span 의 backgroundColor/), effects(/^#detail-close 의 borderRadius/)], [['S01-1'], ['S02-1']], told);
    assert.deepEqual([effects(/aside.* > span 의 fontWeight/), effects(/^#detail-close 의 fontWeight/)], [['S01-1'], ['S02-1']], told);
    // Two elements of one item get narrower with their parent. A third item changes how much one of them does.
    const mine = item('S01-1', ['a', '.toolbar', '#task-list'], [rule('.toolbar .gap { flex: 1; }', '#view > .toolbar { background: #efe8de; }')]), narrow = item('S01-2', ['a', '.brand'], [rule('.drawer .close { float: right; }', '#view { padding-right: 300px; } .brand { opacity: .5; }')]);
    const wider = item('S01-3', ['a', '.note'], [rule('.btn-small { padding: 2px 8px; font-size: 12px; }', '#view > .toolbar { margin-right: -16px; } .note { opacity: .5; }')]);
    const inside = await found(runWith([mine, narrow, wider])), widths = (words) => causes(inside, 'interaction', 'a', words).filter((v) => v.startsWith('S01-1'));
    assert.deepEqual([widths(/^\S*(#view|main)[^#]* > div[^>]* 의 w:/), widths(/^#task-list 의 w:/)], [['S01-1,S01-3'], ['S01-1,S01-2']], inside.map((c) => `${c.items} ${c.evidence}`).join('\n'));
  });

  const clock = (dir, minutes) => change(dir, 'run.json', (r) => { r.phases.proposal.startedAt = new Date(Date.now() - minutes * 60000).toISOString(); });
  test('time runs out while the reviewer works: what a cross probe found is still there', SLOW, async () => {
    // The third item makes the cause a search, which has no time later.
    const dir = runWith([badge, { ...LATE, id: 'S01-2' }, rooms], { cross: [X01] }), first = await found(dir);
    assert.ok(first.some((c) => c.kind === 'interaction' && c.items.join() === 'S01-1,S03-1'), short(first).join('\n'));
    clock(dir, 21);
    const late = await pf(dir, 'preview', 'combine', '--set', 'recommended');
    assert.equal(late.code, 1, late.out);
    assert.match(late.err, /판정할 차이: interaction S01-1.*#X01/);
    assert.deepEqual(read(dir, 'previews/review.json').candidates.map((c) => [c.key, c.items]), first.map((c) => [c.key, c.items]));
    // The measurements alone are gone too, so the place cannot be compared any more. That solves nothing.
    judge(dir, 'conflict');
    change(dir, 'previews/work.json', (w) => { w.looks = {}; });
    const blind = await ok(dir, 'combine', '--set', 'recommended'), p = read(dir, 'previews.json');
    assert.match(blind.out, new RegExp(`남은 충돌 ${first.length}건`));
    assert.match(blind.out, /조합 미점검: X01\(시간 상한\)/);
    assert.ok(p.conflicts.length === first.length && p.conflicts.every((c) => c.resolution === 'remaining'));
    assert.deepEqual(checkRun(dir, { groups: ['previews'] }), []);
  });

  test('time runs out after the verdicts: a judged side effect is not asked for again and not called solved', SLOW, async () => {
    // The first item of the set is not the one that causes it, so a guess would name the wrong one.
    const dir = runWith([LATE, chip], { copy: chipCopy }), first = await found(dir), told = (list) => list.map((c) => [c.kind, c.items, c.evidence]);
    assert.ok(first.some((c) => c.foundIn.screen === 'S05') && first.every((c) => c.kind === 'side-effect' && c.items.join() === 'S04-1'), short(first).join('\n'));
    judge(dir, 'conflict', 'remaining');
    clock(dir, 21);
    await ok(dir, 'combine', '--set', 'recommended');
    const { conflicts, combination } = read(dir, 'previews.json');
    assert.deepEqual([told(conflicts), combination.statesSkipped], [told(first), []]);
    assert.ok(conflicts.every((c) => c.resolution === 'remaining'));
    assert.deepEqual(told(read(dir, 'previews/review.json').candidates), told(first));
  });

  test('a new text size and color of the whole page is one difference for a new panel, not one for each element', SLOW, async () => {
    const font = 'body { margin: 0; background: var(--paper); color: var(--ink); font: 14px/1.55', today = '<p class="note" style="margin-top:0">${today}</p>', words = ['요약', ...Array.from({ length: 6 }, (_, i) => [`항목${i}`, `설명${i}`]).flat()];
    const rows = Array.from({ length: 6 }, (_, i) => `<li><b>항목${i}</b> <span>설명${i}</span></li>`).join('');
    const whole = item('S01-1', ['a', '.brand'], [edit(font, font.replace('14px', '16px')), edit('--ink:#2e2620;', '--ink:#1a1410;')]), panel = item('S01-2', ['a', '.note'], [edit(today, `${today}<section data-mx-item="S01-2"><p>요약</p><ul>${rows}</ul></section>`, 'template')]);
    const list = await found(runWith([whole, panel], { copy: words.map((text, i) => ({ id: `C${String(i + 1).padStart(2, '0')}`, item: 'S01-2', option: 'A', text })) }));
    const inPanel = list.filter((c) => c.kind === 'interaction' && c.items[0] === 'S01-2' && /section/.test(c.evidence));
    assert.deepEqual(inPanel.map((c) => [c.items, / 의 (\w+):/.exec(c.evidence)[1]]), [[['S01-2', 'S01-1'], 'color'], [['S01-2', 'S01-1'], 'fontSize']], list.map((c) => c.evidence).join('\n'));
  });

  test('a conflict is solved only when its place was looked at again', SLOW, async () => {
    const dir = runWith([chip, LATE], { copy: chipCopy }), inNotes = (list) => list.filter((c) => c.foundIn.screen === 'S05');
    assert.ok(inNotes(await found(dir)).length);
    change(dir, 'previews/review.json', (r) => { for (const c of r.candidates) Object.assign(c, { verdict: c.foundIn.screen === 'S05' ? 'conflict' : 'intended', why: '시험 판정' }); });
    change(dir, 'previews/combination/index.json', (x) => { x.places = x.places.filter((p) => p.screen !== 'S05'); });
    clock(dir, 21);
    await ok(dir, 'combine', '--set', 'recommended');
    const left = inNotes(read(dir, 'previews.json').conflicts);
    assert.ok(left.length && left.every((c) => c.resolution === 'remaining'));
    assert.deepEqual(checkRun(dir, { groups: ['previews'] }), []);
    // The same place again, once more with the conflict and then without: the word is drawn by a rule and not stored.
    clock(dir, 0);
    assert.match((await pf(dir, 'preview', 'combine', '--set', 'recommended')).err, /충돌이 남음: S04-1 S05:kept/);
    put(dir, { ...chip, edits: [edit('<span class="name">${esc(f.name)}</span><span class="meta">${f.size}</span>', '<span class="name fresh">${esc(f.name)}</span><span class="meta">${f.size}</span>', 'template'), rule('.drawer .close { float: right; }', '.fresh::after { content: "최신"; }')] });
    await ok(dir, 'build');
    await ignoreNames(dir);
    await pf(dir, 'preview', 'combine', '--set', 'recommended');
    judge(dir, 'intended');
    await ok(dir, 'combine', '--set', 'recommended');
    const solved = inNotes(read(dir, 'previews.json').conflicts);
    assert.ok(solved.length === left.length && solved.every((c) => c.resolution === 'combo-change'));
  });

  test('the reason of a verdict is shown to the user, so words of the program are refused before the set is recorded', SLOW, async () => {
    const dir = runWith([chip, LATE], { copy: chipCopy }), combine = () => pf(dir, 'preview', 'combine', '--set', 'recommended');
    const reason = (why) => change(dir, 'previews/review.json', (r) => { for (const c of r.candidates) Object.assign(c, { verdict: 'conflict', why, resolution: 'remaining' }); });
    assert.ok((await found(dir)).length);
    reason('S01-1-P1 뒤에 .badge 의 fontSize 가 다름');
    const refused = await combine();
    assert.equal(refused.code, 1);
    assert.match(refused.err, /까닭에 내부 말이 있음\(S01-1-P1, \.badge, fontSize\): [^]*previews\/review\.json/);
    assert.equal(read(dir, 'previews.json').combination, null);
    reason('파일 표시의 "fix" 가 배지와 겹침');
    const kept = await combine();
    assert.equal(kept.code, 0, kept.err);
    assert.ok(read(dir, 'previews.json').conflicts.every((c) => c.resolution === 'remaining' && c.why.startsWith('파일 표시')));
  });

  test('an item without a picture of its own is linked only to one that shows its change, and without one it says why', SLOW, async () => {
    const menu = item('S02-1', ['a', '#more'], [edit('<div class="menu-list">', '<div class="menu-list" data-mx-item="S02-1" style="background:#ffe680">', 'logic')], { probes: [probe('S02-1-P1', ['S02', 'a'], [click('#more')], '.menu-list')] });
    const dir = runWith([menu, LATE]);
    change(dir, 'run.json', (r) => { r.previewLimits.single = 0; });
    assert.deepEqual(await found(dir), []);
    const all = entries(dir), of = (id) => all.find((e) => e.kind === 'single' && e.items[0] === id), late = of('S01-1'), shown = all.find((e) => e.id === late.linkedPreviewId);
    assert.deepEqual([late.status, shown.state, shown.checks.changedInBox, shown.boxes.some((b) => b.item === 'S01-1' && b.side === 'preview')], ['combined-only', 'a', true, true]);
    assert.deepEqual([of('S02-1').status, of('S02-1').probe, of('S02-1').checks.changedInBox, of('S02-1').linkedPreviewId], ['ready', 'S02-1-P1', true, null]);
    assert.deepEqual(all.filter((e) => e.kind === 'combined').map((e) => e.screen), ['S01'], 'no picture of the set for a state that shows nothing');
    assert.deepEqual(checkRun(dir, { groups: ['previews'] }), []);
    // No room for any picture, and the other item is on hold with an option that nobody wrote a set for.
    change(dir, 'run.json', (r) => { r.previewLimits.total = 0; });
    change(dir, 'decisions-2.json', ({ decisions: [d] }) => { d.options.splice(1, 0, { ...d.options[0], id: 'B', previewIds: [] }); d.pick = 'B'; Object.assign(d.targets[0], { defaultAction: 'hold', holdReason: 'conflict' }); });
    const full = await pf(dir, 'preview', 'combine', '--set', 'recommended'), { results } = read(dir, 'previews/work.json');
    assert.equal(full.code, 1);
    assert.match(full.err, /시안을 만들지 못해 보류로 바꾼 항목: S01-1\. /);
    const why = (id, option) => [entries(dir).find((e) => e.items[0] === id && e.option === option).missingReason, results[`${id}-${option}`].detail];
    assert.deepEqual(why('S01-1', 'A'), ['limit', '장수 상한']);
    assert.deepEqual(why('S02-1', 'B'), ['unwritten', '변경 묶음을 쓰지 않음'], 'a limit does not stop what was not written');
  });

  const said = [{ id: 'C01', item: 'S01-1', option: 'A', text: '맡긴 팀' }, { id: 'C02', item: 'S01-2', option: 'A', text: '이름' }];
  const label = { ...item('S01-1', ['detail', '#detail-close'], [{ ...edit("['요청 팀', t.owner]", "['맡긴 팀', t.owner]", 'text'), copyIds: ['C01'] }]), wording: [{ selector: 'aside[aria-label="상세"] > dl > dt:nth-of-type(2)', objectLabel: '항목 이름', kind: 'text', before: '요청 팀', after: '맡긴 팀' }] };
  test('a wording is followed to its element: one put before it is no conflict, other words are', SLOW, async () => {
    const lost = (list) => list.filter((c) => /확정한 문구가 보이지 않음/.test(c.evidence)).map((c) => c.items), other = (edits) => item('S01-2', ['detail', '.drawer'], edits);
    assert.deepEqual(lost(await found(runWith([label, other([edit("rows: [['기한', t.due]", "rows: [['이름', t.name], ['기한', t.due]", 'logic')])], { copy: said }))), []);
    assert.deepEqual(lost(await found(runWith([label, other([edit("<dt>${name}</dt>", "<dt>${name}:</dt>", 'template')])], { copy: said }))), [['S01-1']]);
    assert.deepEqual(lost(await found(runWith([label, other([rule('.drawer dd { margin: 0; }', '.drawer dt { display: none; }')])], { copy: said }))), [['S01-1']], 'hidden by the other item');
  });

  test('a wording that build had no time to look at gets its type from the check of the set', SLOW, async () => {
    const clear = { ...item('S01-1', ['a', '#task-clear'], [{ ...edit('id="task-clear">비우기<', 'id="task-clear">모두 비우기<', 'text'), copyIds: ['C01'] }]), wording: [{ selector: '#task-clear', objectLabel: '비우기 단추', kind: 'text', before: '비우기', after: '모두 비우기' }] };
    const dir = runWith([clear, { ...LATE, id: 'S01-2' }], { copy: [{ id: 'C01', item: 'S01-1', option: 'A', text: '모두 비우기' }] });
    change(dir, 'run.json', (r) => { r.previewLimits.minutes = 0; });
    await ok(dir, 'build');
    assert.equal(read(dir, 'items.json').items[0].display.final, 'visual');
    await ignoreNames(dir);
    await ok(dir, 'combine', '--set', 'recommended');
    assert.deepEqual([read(dir, 'items.json').items[0].display.final, entries(dir).some((e) => e.kind === 'single' && e.items[0] === 'S01-1')], ['wording', false]);
    assert.deepEqual(checkRun(dir, { groups: ['previews'] }), []);
  });

  test('an alternative gets its own picture and is tried in the set', SLOW, async () => {
    const dir = runWith([LATE, { ...LATE, option: 'B', edits: [edit('.badge.late { background: #f8e2df;', '.badge.late { background: #ffe680;')] }, chip], { copy: chipCopy });
    assert.doesNotMatch((await ok(dir, 'build')).out, /시안 없음/);
    assert.deepEqual(entries(dir).filter((e) => e.kind === 'alternative').map((e) => [e.items, e.option, e.status]), [[['S01-1'], 'B', 'ready']]);
    const [d] = read(dir, 'decisions-2.json').decisions;
    assert.deepEqual(d.options.map((o) => [o.id, o.previewIds.length]), [['A', 1], ['B', 1], ['K', 0]]);
    // It wants the same place as another recommended item, which the reviewer has to see.
    put(dir, { ...LATE, option: 'B', edits: [edit('.badge.late { background: #f8e2df;', '.badge.late { background: #ffe680;'), edit('<span class="name">${esc(f.name)}</span>', '<b class="name">${esc(f.name)}</b>', 'template')] });
    await ok(dir, 'build');
    assert.ok((await found(dir, { built: true })).some((c) => c.kind === 'overlap' && c.foundIn.set === 'alternative' && c.items.includes('S04-1')));
  });

  test('a wording that becomes visual asks for its alternatives in the same run, one that stays a wording does not', SLOW, async () => {
    const one = (text) => { const x = item('S01-1', ['a', '#task-clear'], [edit('id="task-clear">비우기<', text, 'text')], { wording: [clearWords] }); return runWith([x, { ...x, option: 'B', edits: null }]); }, missing = /^시안 없음\(대안\): S01-1-B$/m;
    const risen = one('id="task-clear" style="letter-spacing:3px">모두 비우기<'), words = one('id="task-clear">모두 비우기<');
    for (const [dir, final, told] of [[risen, 'visual', true], [words, 'wording', false]]) assert.deepEqual([missing.test((await ok(dir, 'build')).out), read(dir, 'items.json').items[0].display.final], [told, final]);
  });

  test('an alternative that fails is named with the reason, like the recommended ones', SLOW, async () => {
    const dir = runWith([LATE, { ...LATE, option: 'B', edits: [edit('.no-such-rule {', '.other {')] }]);
    for (let i = 0; i < 2; i++) assert.match((await ok(dir, 'build')).out, /^S01-1-B 시안 없음\(anchor\): .*찾을 글이 한 번도 안 나옴/m, `run ${i + 1}`);
    assert.deepEqual(entries(dir).map((e) => [e.kind, e.status]), [['single', 'ready'], ['alternative', 'missing']]);
  });

  test('the approved set: taken over when nothing changed, checked anew when an item was refused or a record expects more', SLOW, async () => {
    const dir = runWith([{ ...LATE, probes: [probe('S01-1-P1', ['S01', 'a'], [click('#task-sort')], '.badge.late')] }, chip], { copy: chipCopy });
    await found(dir);
    judge(dir, 'intended');
    await ok(dir, 'combine', '--set', 'recommended');
    assert.match((await pf(dir, 'preview', 'combine', '--set', 'approved')).err, /approval-2\.json/, 'not before the answer');
    /** A copy of the run with an answer to checkpoint 2. Opening it is tested in approval.test.mjs. */
    const answered = async (given) => {
      const at = folder(++count), time = new Date().toISOString();
      cpSync(dir, at, { recursive: true });
      mkdirSync(join(at, 'checkpoint-2'));
      writeFileSync(join(at, 'checkpoint-2/draft.html'), 'x');
      const manifest = { schemaVersion: 1, presentedSha256: sha256(''), draftSha256: sha256('x'), images: [], opened: { method: 'browser', ok: true } }, file = join(at, 'checkpoint-2/manifest.json');
      writeJson(file, manifest);
      const presentedSha256 = presentedHash(at, 2);
      writeJson(file, { ...manifest, presentedSha256 });
      updateRun(at, (r) => { r.checkpoints = [{ n: 1, openedAt: time, closedAt: time, inputFollowUps: 0 }, { n: 2, openedAt: time, closedAt: '', inputFollowUps: 0, presentedSha256 }]; });
      const r = await answer(at, 2, given);
      assert.equal(r.code, 0, r.err);
      return at;
    };
    const all = await answered({ answer: 'approved' }), kept = await ok(all, 'combine', '--set', 'approved');
    assert.doesNotMatch(kept.out, /재생/);
    assert.deepEqual(read(all, 'modify/approved-check.json').combination, read(all, 'previews.json').combination);
    assert.equal(read(all, 'modify/approved-elements.json').source.set, 'approved');
    assert.ok(existsSync(join(all, 'modify/approved-shots/S01-a.png')));

    // A new document title changes no element, so the check still holds, but the page is another one.
    const title = [HTML.match(/<title>.*<\/title>/)[0], '<title>새 제목</title>'], page = composeSets(HTML, ['S01-1', 'S04-1'].map((id) => read(all, `previews/changes/g/${id}-A.json`))), record = join(all, 'modify/supplements/1-DOC.json');
    writeJson(record, { schemaVersion: 1, seq: 1, item: 'DOC', active: true, reason: 'document', author: 'test', beforeSha256: sha256(page), afterSha256: sha256(page.replace(...title)), edits: [edit(...title, 'html')], stateSteps: [], probeChanges: [], intendedDiffs: [], why: '시험' });
    assert.doesNotMatch((await ok(all, 'combine', '--set', 'approved')).out, /재생/);
    assert.equal(read(all, 'modify/approved-elements.json').source.sha256, sha256(page.replace(...title)));
    rmSync(record);

    const one = await answered({ answer: 'changed', userText: '칩은 거절', changes: [{ target: 'S04-1', action: 'reject' }] });
    assert.match((await ok(one, 'combine', '--set', 'approved')).out, /S01:a 재생/);
    const now = read(one, 'modify/approved-check.json').combination, texts = read(one, 'modify/approved-elements.json').items.map((e) => e.text);
    assert.deepEqual([now.items, now.statesChecked, now.probesChecked], [[{ item: 'S01-1', option: 'A' }], 7, 1]);
    assert.equal(texts.includes('최신'), false, 'nothing of the refused item is left');

    const more = '.brand { font-size: 16px;';
    writeJson(join(all, 'modify/supplements/1-S01-1.json'), { schemaVersion: 1, seq: 1, item: 'S01-1', active: true, reason: 'conflict', author: 'test', beforeSha256: sha256(page), afterSha256: sha256(page.replace('.brand { font-size: 17px;', more)), edits: [edit('.brand { font-size: 17px;', more)], stateSteps: [],
      probeChanges: [{ id: 'S01-1-P1', expect: [{ selector: '.never', check: 'exists' }], why: '시험' }], intendedDiffs: [], why: '시험' });
    const refused = await pf(all, 'preview', 'combine', '--set', 'approved');
    assert.equal(refused.code, 1);
    assert.match(refused.err, /확인 조작의 기대와 다름.*\.never/);
  });

  // ---------- items that stay as they are, probes that go away, sets of other authors ----------

  const BRAND = '.brand { font-size: 17px; font-weight: 700; margin: 0 8px 18px; }', clearWords = { selector: '#task-clear', objectLabel: '비우기 단추', kind: 'text', before: '비우기', after: '모두 비우기' };
  test('an item that stays as it is has a type, and that of its alternative when there is one', SLOW, async () => {
    const stays = (id, more) => item(id, ['a', '#task-clear'], null, { kept: true, ...more }), red = [edit('id="task-clear">', 'id="task-clear" style="color:red">', 'template')];
    const dir = runWith([LATE, stays('S01-2'), stays('S01-3', { wording: [clearWords] }), stays('S01-4'), { ...stays('S01-5', { wording: [clearWords] }), edits: red }]);
    change(dir, 'decisions-2.json', (d) => {
      Object.assign(d.decisions[3], { pick: 'A', options: ['A', 'B'].map((id) => ({ ...d.decisions[0].options[0], id })) }); // nothing to do, and no option says so
      d.decisions[4].askCandidate = true;
    });
    change(dir, 'items.json', (v) => { v.excluded = []; });
    await ok(dir, 'build');
    assert.deepEqual(read(dir, 'items.json').excluded, []); // build writes the items again and keeps the rest
    const typeOf = () => read(dir, 'items.json').items.map((x) => [x.id, x.display.final, x.display.promoted]);
    assert.deepEqual(typeOf(), [['S01-1', 'visual', false], ['S01-2', 'visual', false], ['S01-3', 'wording', false], ['S01-4', 'visual', false], ['S01-5', 'visual', true]]);
    assert.deepEqual(read(dir, 'decisions-2.json').decisions.map((d) => d.targets[0].defaultAction), ['implement', 'none', 'none', 'none', 'none']);
    assert.deepEqual(entries(dir).map((e) => [e.kind, e.items[0], e.status]), [['single', 'S01-1', 'ready'], ['alternative', 'S01-5', 'ready']]);
    assert.deepEqual(await found(dir, { built: true }), []);
    assert.deepEqual(checkRun(dir, { groups: ['previews'] }), []);
    change(dir, 'items.json', (v) => { Object.assign(v.items[1].display, { final: null }); });
    assert.match(checkRun(dir, { groups: ['previews'] }).join('\n'), /표시 유형을 확정하지 않은 항목: S01-2/);
  });

  test('measurements of a probe that was removed or renamed go away, those of the others stay', SLOW, async () => {
    const sort = (id) => probe(id, ['S01', 'a'], [click('#task-sort')], '.badge.late'), X = (id) => ({ ...sort(id), items: ['S01-1', 'S01-2'] });
    const other = item('S01-2', ['a', '.brand'], [rule(BRAND, '.brand { color: var(--main); }')], { probes: [sort('S01-2-P1')] }), dir = runWith([{ ...LATE, probes: [sort('S01-1-P1')] }, other], { cross: [X('X01'), X('X02')] });
    const files = () => readdirSync(join(dir, 'previews/elements')).filter((f) => /probe|cross/.test(f)).map((f) => f.slice(0, -5)).sort(), clean = () => assert.deepEqual(checkRun(dir, { groups: ['run', 'previews'] }).filter((p) => /확인 조작/.test(p)), []);
    await found(dir);
    const all = ['current-cross-X01', 'current-cross-X02', 'current-probe-S01-1-P1', 'current-probe-S01-2-P1', 'probe-S01-1-P1', 'probe-S01-2-P1', 'probe-X01-S01-1', 'probe-X01-S01-2', 'probe-X02-S01-1', 'probe-X02-S01-2'];
    assert.deepEqual(files(), all);
    change(dir, 'previews/cross-probes.json', (c) => { c.probes = [c.probes[0]]; });
    await ok(dir, 'combine', '--set', 'recommended');
    assert.deepEqual(files(), all.filter((f) => !f.includes('X02')));
    assert.deepEqual(Object.keys(read(dir, 'previews/work.json').looks).filter((n) => n.includes('X02')), []);
    clean();
    put(dir, { ...LATE, probes: [sort('S01-1-P9')] });
    assert.match(checkRun(dir, { groups: ['run'] }).join('\n'), /없는 확인 조작: S01-1-P1/);
    await ok(dir, 'build');
    assert.deepEqual(files().filter((f) => f.includes('S01-1-P')), ['current-probe-S01-1-P9', 'probe-S01-1-P9']);
    clean();
  });

  test('preview check looks at the given set and those it needs, not at a half-written one of another author', SLOW, async () => {
    const dir = runWith([LATE, item('S01-2', ['a', '.badge.late'], [edit('background: #f2b8b0;', 'background: #f2b8b0; font-weight: 700;')], { requires: ['S01-1'] }), item('S01-3', ['a', '.brand'], [])]);
    const file = (id) => join(dir, `previews/changes/g/${id}-A.json`), run = (id) => pf(dir, 'preview', 'check', file(id));
    writeFileSync(file('S01-3'), '{ "schemaVersion": 1, "items": [');
    for (const id of ['S01-1', 'S01-2']) assert.equal((await run(id)).code, 0, id);
    assert.match((await pf(dir, 'preview', 'build')).err, /S01-3-A\.json 올바른 JSON 이 아님/, 'the build still needs every set');
    writeJson(file('S01-1'), { schemaVersion: 1 });
    const needs = await run('S01-2');
    assert.deepEqual([needs.code, /S01-1-A\.json .*edits/.test(needs.err)], [1, true], needs.err);
    const own = await run('S01-3');
    assert.deepEqual([own.code, /올바른 JSON 이 아님/.test(own.err)], [1, true], own.err);
  });

  test('a probe that waits for a new element: said to be no failure', SLOW, async () => {
    const added = { ...LATE, edits: [...LATE.edits, edit('id="task-clear">비우기</button>', 'id="task-clear">비우기</button><i class="new" data-mx-item="S01-1">1</i>', 'template')], probes: [{ ...probe('S01-1-P1', ['S01', 'a'], [click('#task-sort')], '.new'), ready: { selector: '.new' } }] };
    const dir = runWith([added]), r = await pf(dir, 'preview', 'check', join(dir, 'previews/changes/g/S01-1-A.json'));
    assert.deepEqual([r.code, /현재 화면에서는 재생할 수 없는 확인 조작\(실패가 아님/.test(r.out)], [0, true], r.err + r.out);
  });

  // ---------- boxes ----------

  test('boxes: the mark and the named element both have one, and a covered element has none', SLOW, async () => {
    const html = '<!doctype html><title>t</title><style>body{margin:0}#a{color:black}#b{color:black}</style><p><button id="a">가</button></p><p id="more"></p><button id="b">나</button>', { dir, save } = await smallRun(html);
    save(1, [edit('#a{color:black}', '#a{color:red}'), edit('<p id="more"></p>', '<p id="more"><b data-mx-item="S01-1">1</b></p>', 'html')]);
    save(2, [edit('#b{color:black}', '#b{color:red}')]);
    const boxes = (e, side) => e.boxes.filter((b) => b.side === side).map((b) => `${b.n} ${b.selector.split(' > ').at(-1)}`).sort();
    await ok(dir, 'build');
    const [one] = entries(dir);
    assert.deepEqual([boxes(one, 'current'), boxes(one, 'preview')], [['1 #a'], ['1 #a', '1 b']]);
    // The first item now lays something over the second one: that shows only when both are applied.
    save(1, [edit('#a{color:black}', '#a{color:red;position:fixed;inset:0;width:100%;height:100%}')]);
    await ok(dir, 'build');
    await found(dir, { built: true });
    judge(dir, 'intended');
    await ok(dir, 'combine', '--set', 'recommended');
    const all = entries(dir).find((e) => e.kind === 'combined');
    assert.deepEqual([boxes(all, 'current'), boxes(all, 'preview')], [['1 #a', '2 #b'], ['1 #a']]);
    // Covered from the start, it cannot be shown at all.
    const under = await smallRun(html.replace('<p id="more">', '<div style="position:fixed;inset:0;background:#0003"></div><p id="more">'));
    const red = edit('#a{color:black}', '#a{color:red}'), told = async (...edits) => { under.save(1, edits); const r = await pf(under.dir, 'preview', 'check', join(under.dir, 'previews/changes/g/S01-1-A.json')); return [r.code, /다른 요소에 가려짐/.test(r.err)]; };
    assert.deepEqual(await told(red), [1, true]);
    // A new element with the mark is enough, over a covered element and without the named one.
    const more = edit('<p id="more"></p>', '<p id="more"><b data-mx-item="S01-1" style="position:relative">1</b></p>', 'html');
    assert.deepEqual(await told(red, more), [0, false]);
    change(under.dir, 'items.json', (v) => { v.items[0].selectors = ['#elsewhere']; });
    assert.deepEqual(await told(more), [0, false]);
  });

  test('boxes: only what draws something covers an element', SLOW, async () => {
    // In each cell the target .t comes first and something else is laid over it.
    const free = {
      field: '<input type="file" style="opacity:0">', parent: '<div style="opacity:0"><p style="background:#fff">가</p></div>', link: '<a href="#x" aria-label="열기"></a>', stretched: '<h3><a class="wide" href="#x">제목</a></h3>',
      arrow: '<a class="arrow" href="#x" aria-label="열기"></a>', plain: '<input type="checkbox" style="appearance:none">', caption: '<div><p style="position:absolute;bottom:0;margin:0">끝 줄</p></div>', words: '<div>처음</div>', line: '<svg><path d="M0 1h90" stroke="red" fill="none"/><rect width="90" height="50" fill="transparent"/></svg>',
      typing: '<input style="background:none">', area: '<textarea style="background:none"></textarea>', choice: '<select style="background:none"><option>가</option></select>',
    };
    const covered = {
      solid: '<div style="background:#fff"></div>', veil: '<div style="background:#0003"></div>', half: '<div style="background:#fff;opacity:.5"></div>', shade: '<div style="background:linear-gradient(#fff8,#0003)"></div>', modern: '<div style="background:oklch(0.9 0 0 / 0.4)"></div>',
      pseudo: '<h3><a class="wide" href="#x" style="--c:#0003">제목</a></h3>', loading: '<div class="arrow" style="--c:#fffc">잠시만</div>', inner: '<div><p style="background:#fff;height:100%;margin:0"></p></div>', shape: '<svg><rect width="90" height="50" fill="#fffc"/></svg>',
      input: '<input>', memo: '<textarea></textarea>', select: '<select><option>가</option></select>', tick: '<input type="checkbox">', bar: '<progress></progress>',
    };
    const cells = Object.entries({ ...free, ...covered }).map(([id, over]) => `<div class="cell"><p class="t" id="${id}">대상</p>${over}</div>`).join('');
    const css = '.cell{position:relative;float:left;width:90px;height:50px;margin:5px}.cell>:not(.t,h3){position:absolute;inset:0;width:90px;height:50px;margin:0}.cell h3{margin:0;font-size:9px}.t{margin:18px 30px 0;font-size:12px}.wide::after{content:"";position:absolute;inset:0;background:var(--c)}.arrow::before{content:"";position:absolute;inset:0;background:var(--c)}.arrow::after{content:"›";position:absolute;right:0}';
    const { dir, save } = await smallRun(`<!doctype html><title>t</title><style>body{margin:0}${css}.t{color:#777}#b{color:black}</style>${cells}<button id="b">나</button><i id="a"></i>`);
    change(dir, 'items.json', (v) => { v.items[0].selectors = Object.keys({ ...free, ...covered }).map((id) => `#${id}`); });
    save(1, [edit('.t{color:#777}', '.t{color:#c00}')]);
    save(2, [edit('#b{color:black}', '#b{color:red}')]);
    await ok(dir, 'build');
    const { boxes } = entries(dir).find((e) => e.items[0] === 'S01-1');
    for (const side of ['current', 'preview']) assert.deepEqual(boxes.filter((b) => b.side === side).map((b) => b.selector.slice(1)).sort(), Object.keys(free).sort(), side);
  });

  test('boxes: a picture of the set has only the items of its screen, so no number stands for two', SLOW, async () => {
    const brand = (n, css) => item(n, ['a', '.brand'], [rule('.head h1 { font-size: 22px; margin: 0; }', css)]), dir = runWith([LATE, item('S01-2', ['a', '#task-clear'], [edit('id="task-clear">', 'id="task-clear" style="color:red">', 'template')]), brand('S02-1', '.brand { color: var(--main); }')]);
    await found(dir);
    judge(dir, 'intended');
    await ok(dir, 'combine', '--set', 'recommended');
    const [all] = entries(dir).filter((e) => e.kind === 'combined');
    assert.equal(all.screen, 'S01');
    assert.deepEqual([...new Set(all.boxes.map((b) => b.item))].sort(), ['S01-1', 'S01-2']);
  });

  // ---------- the check of the set ----------

  test('the same difference in rows of a list is told once, and one verdict holds for all of them', SLOW, async () => {
    const dir = runWith([LATE, item('S01-2', ['a', '.brand'], [rule(BRAND, '.brand { color: var(--main); }\n.entry .name { text-transform: uppercase; letter-spacing: 2px; }')])]), list = await found(dir), again = () => pf(dir, 'preview', 'combine', '--set', 'recommended');
    const spaced = list.filter((c) => /letterSpacing/.test(c.evidence)), told = (r) => r.err.match(/판정할 차이:.*letterSpacing.*/g) ?? [];
    assert.ok(spaced.filter((c) => c.like === spaced[0].like).length > 2, short(spaced).join('\n'));
    const first = await again();
    assert.ok(told(first).length < spaced.length && /모양이 같은 요소 \d+개도 같음/.test(told(first)[0]), first.err);
    const groups = [...new Set(list.map((c) => c.like + c.items))];
    change(dir, 'previews/review.json', (r) => { for (const g of groups) Object.assign(r.candidates.find((c) => c.like + c.items === g), { verdict: 'intended', why: '시험 판정' }); for (const c of r.candidates) for (const k of ['key', 'like', 'spots']) delete c[k]; });
    const done = await again();
    assert.equal(done.code, 0, done.err);
    assert.doesNotMatch(done.out, /비운 답/, 'every row was found without its key');
    const { conflicts } = read(dir, 'previews.json');
    assert.ok(conflicts.length === list.length && conflicts.every((c) => c.verdict === 'intended' && c.why === '시험 판정'), 'the record still names every element');
    // Two different verdicts in one group: nothing is guessed for the rest.
    change(dir, 'previews/review.json', (r) => { const own = r.candidates.filter((c) => c.like === spaced[0].like); Object.assign(own[0], { verdict: 'conflict', why: '다름', resolution: 'remaining' }); Object.assign(own.at(-1), { verdict: '', why: '' }); });
    const split = await again();
    assert.deepEqual([split.code, told(split).length], [1, 1], split.err);
  });

  test('rows that look alike on two screens are told once for each screen, and a verdict stays on its screen', SLOW, async () => {
    const dir = runWith([LATE, item('S01-2', ['a', '.brand'], [rule(BRAND, '.brand { color: var(--main); }'), rule('.entry .meta { color: var(--soft); font-size: 12px; }', '.entry .meta { letter-spacing: 3px; }')])]), list = await found(dir), again = () => pf(dir, 'preview', 'combine', '--set', 'recommended');
    const screens = (r) => [...new Set((r.err.match(/판정할 차이:.*letterSpacing/g) ?? []).map((l) => l.match(/ (S\d\d):a /)[1]))].sort(), first = await again();
    assert.deepEqual(screens(first), ['S01', 'S02', 'S04'], first.err);
    change(dir, 'previews/review.json', (r) => { for (const c of r.candidates) if (c.foundIn.screen !== 'S02') Object.assign(c, { verdict: 'intended', why: '할 일 목록의 줄 간격' }); });
    const rest = await again();
    assert.deepEqual([rest.code, screens(rest)], [1, ['S02']], rest.err);
    assert.ok(list.some((c) => c.foundIn.screen === 'S02') && read(dir, 'previews/review.json').candidates.every((c) => (c.foundIn.screen === 'S02') === (c.why === '')));
  });

  test('a build without news keeps the check of the set, one with a new set does not', SLOW, async () => {
    const dir = runWith([LATE, item('S01-2', ['a', '.brand'], [rule(BRAND, '.brand { color: var(--main); }')])]);
    await found(dir);
    await ok(dir, 'combine', '--set', 'recommended');
    const files = ['previews.json', 'decisions-2.json', 'items.json'], old = files.map((f) => read(dir, f));
    assert.ok(old[0].combination && old[0].entries.some((e) => e.kind === 'combined'));
    await ok(dir, 'check', join(dir, 'previews/changes/g/S01-1-A.json')); // leaves a trial picture beside the set
    assert.match((await ok(dir, 'build')).out, /권고 조합 점검을 그대로 씀/);
    assert.deepEqual(files.map((f) => read(dir, f)), old);
    change(dir, 'previews/cross-probes.json', (c) => { c.probes.push({ ...probe('X01', ['S01', 'a'], [click('#task-sort')], '.brand'), items: ['S01-1', 'S01-2'] }); });
    assert.doesNotMatch((await ok(dir, 'build')).out, /그대로 씀\. preview/);
    assert.equal(read(dir, 'previews.json').combination, null);
    await ok(dir, 'combine', '--set', 'recommended');
    put(dir, { ...LATE, edits: [edit('.badge.late { background: #f8e2df;', '.badge.late { background: #ffd0c8;')] });
    await ok(dir, 'build');
    assert.equal(read(dir, 'previews.json').combination, null);
  });

  test('a cross probe that no item passes alone: the message says why and what to do', SLOW, async () => {
    const dir = runWith([LATE, item('S01-2', ['a', '.brand'], [rule(BRAND, '.brand { color: var(--main); }')])], { cross: [{ ...probe('X01', ['S01', 'a'], [click('#task-sort')], '.never'), items: ['S01-1', 'S01-2'] }] });
    await ok(dir, 'build');
    await ignoreNames(dir);
    const r = await pf(dir, 'preview', 'combine', '--set', 'recommended');
    assert.equal(r.code, 1);
    assert.match(r.err, /교차 조작 X01 이 어느 단독 적용본에서도 기대를 통과하지 못함\. S01-1: 기대와 다름: \.never.*S01-2: .*관련 항목 하나만 적용한 화면에서도 맞아야 함.*previews\/cross-probes\.json/);
  });

  test('a wording on another state than that of its item is looked for there', SLOW, async () => {
    const place = 'S01:detail', wording = (at, after = '맡긴 팀') => [{ ...label.wording[0], after, ...(at ? { at } : {}) }], x = (words) => ({ ...label, at: 'a', selectors: ['#task-clear'], wording: words });
    const type = async (words) => { const dir = runWith([x(words)], { copy: said.slice(0, 1) }), r = await pf(dir, 'preview', 'build'); return { dir, r, final: read(dir, 'items.json').items[0].display.final }; };
    const good = await type(wording(place));
    assert.deepEqual([good.r.code, good.final], [0, 'wording'], good.r.err + good.r.out);
    assert.deepEqual([...new Set(read(good.dir, 'previews/elements/single-S01-1.json').items.map((e) => e.state))], ['a', 'detail']);
    assert.equal((await type(wording(null))).r.code, 1, 'the state of the item does not show it');
    assert.match((await type(wording(place, '맡은 곳'))).r.out, /바꾼 뒤의 문구가 화면에 없음: S01:detail /);
    const hides = item('S01-2', ['detail', '.drawer'], [rule('.drawer dd { margin: 0; }', '.drawer dt { display: none; }')]), list = await found(runWith([x(wording(place)), hides], { copy: said }));
    assert.deepEqual(list.filter((c) => /확정한 문구가 보이지 않음/.test(c.evidence)).map((c) => [c.items, c.foundIn.state]), [[['S01-1'], 'detail']]);
  });
});
