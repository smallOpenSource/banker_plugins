// A run after the answer to checkpoint 2, made by the real commands on the sample mock-hash.html, for the tests of
// `modify compose`, `modify check` and `compare`. It needs a browser.
//   const space = await openSpace();  const dir = space.copy();  ...  space.close();
// Items: S01-1 (a color, with a probe) and S04-1 (a new marked line) are approved as shown. S01-2 is refused. S01-2,
// S01-3 and S01-4 change one rule and shared a combination set, so S01-4 now needs a record (`combo`), and S01-3 was
// approved with an instruction (`user-instruction`). approvalRecords(dir) writes these two and the document title.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { answer, change, pf } from './checkpoint-fixtures.mjs';
import { removeProfile } from './lib/browser-adapter.mjs';
import { chooseSets, hashSets } from './lib/change-set.mjs';
import { presentedHash } from './lib/checkpoint.mjs';
import { createRun, readJson, sha256, updateRun, writeJson } from './lib/run-state.mjs';
import { loadRun } from './lib/schema.mjs';
import { removeTree } from './remove-tree.mjs';

const HTML = readFileSync(fileURLToPath(new URL('../assets/sample/mock-hash.html', import.meta.url)), 'utf8');
const go = (route) => ({ do: 'goto', value: `#/${route}` }), click = (selector) => ({ do: 'click', selector });
const state = (key, caption, ...steps) => ({ key, caption, steps, ready: null, clip: null });
const SCREENS = [['S01', '할 일', 'tasks', [state('a', '목록', go('tasks')), state('detail', '상세를 연 뒤', go('tasks'), click('[data-open="task:t1"]'), { do: 'press', value: 'Tab' })]], ['S04', '자료실', 'files', [state('a', '목록', go('files'))]], ['S05', '내 기록', 'notes', [state('kept', '자료를 담은 뒤', go('files'), click('[data-keep="f1"]'), go('notes'))]]]
  .map(([id, title, route, states], i) => ({ id, title, route: `#/${route}`, scope: 'screen', viewport: 'desktop', priority: i + 1, tasks: ['보기'], states, observed: [], cautions: [] }));

export const edit = (find, text, layer = 'css', copyIds = []) => ({ op: 'replace', find, text, layer, copyIds });
/** A new CSS rule after one that is there. */
export const rule = (find, text) => edit(find, `${find}\n${text}`);
export const TIP = '<p class="note" data-mx="add" data-mx-item="S04-1">이름으로 찾음</p>', FORM_END = '<button class="btn">찾기</button></form>';
export const REFUSED = '.brand { font-size: 18px;';
const brand = (text) => [edit('.brand { font-size: 17px; font-weight: 700;', text)];
const SETS = {
  'S01-1': { selector: '.badge.late', edits: [edit('.badge.late { background: #f8e2df;', '.badge.late { background: #f2b8b0;')], probes: [{ id: 'S01-1-P1', from: { screen: 'S01', state: 'a' }, steps: [click('#task-sort')], ready: null, expect: [{ selector: '.badge.late', check: 'exists' }], why: '순서를 바꾼 뒤' }] },
  'S01-2': { selector: '.brand', edits: brand(`${REFUSED} font-weight: 700;`) },
  'S01-3': { selector: '.brand', edits: brand('.brand { font-size: 19px; font-weight: 700;') },
  'S01-4': { selector: '.brand', edits: brand('.brand { font-size: 20px; font-weight: 600;') },
  'S04-1': { selector: '.toolbar', edits: [edit(FORM_END, `${FORM_END}${TIP}`, 'template', ['C01'])] },
};

const read = (dir, file) => readJson(join(dir, file));
async function ok(dir, ...argv) {
  const r = await pf(dir, ...argv);
  if (r.code) throw new Error(`${argv.join(' ')}: ${r.code}\n${r.err}\n${r.out}`);
  return r;
}
const unrelated = (list) => list.map((c) => ({ ...c, verdict: 'unrelated', why: '시험', probeIds: [] }));
const judgeAll = (dir, file) => change(dir, file, (r) => { for (const c of r.candidates) if (!c.verdict) Object.assign(c, { verdict: 'intended', why: '함께 적용한 모습이 맞음' }); });

async function approvedRun(root) {
  writeFileSync(join(root, 'mock.html'), HTML);
  const dir = createRun({ mock: 'mock.html', cwd: root, viewport: { w: 1000, h: 700 } }), ids = Object.keys(SETS), set = (items, { edits, probes = [] }) => ({ schemaVersion: 1, items: items.map((item) => ({ item, option: 'A' })), requires: [], baseSha256: sha256(HTML), edits, stateSteps: [], probes, probeSkipReason: probes.length ? '' : '한 화면에만 적용됨', why: '시험' });
  mkdirSync(join(dir, 'out'));
  for (const f of ['base.html', 'out/mock.html']) writeFileSync(join(dir, f), HTML);
  updateRun(dir, (r) => { r.base = { sha256: sha256(HTML), byteIdentical: true, transforms: [] }; });
  writeJson(join(dir, 'screen-plan.json'), { schemaVersion: 1, groups: [], screens: SCREENS });
  await ok(dir, 'shoot', 'cur');
  const measured = read(dir, 'elements.json').items, selectorOf = (id, s) => measured.find((e) => e.screen === id.slice(0, 3) && e.state === 'a' && s.slice(1).split('.').every((c) => e.dom.classes.includes(c))).selector;
  for (const id of ids) writeJson(join(dir, `previews/changes/g/${id}-A.json`), set([id], SETS[id]));
  writeJson(join(dir, 'previews/changes/combo/S01-2-4.json'), set(['S01-2', 'S01-3', 'S01-4'], { edits: brand('.brand { font-size: 20px; font-weight: 500;') }));
  writeJson(join(dir, 'copy.json'), { schemaVersion: 1, entries: [{ id: 'C01', item: 'S04-1', option: 'A', text: '이름으로 찾음' }] });
  writeJson(join(dir, 'wording/agreed.json'), { schemaVersion: 1, sha256: [sha256('이름으로 찾음')] }); // a new text goes into a page only when it is agreed on
  // Records of S01-1 may change what shows on focus, which needs a probe with the keyboard.
  const tab = { id: 'X01', items: ['S01-1'], from: { screen: 'S01', state: 'a' }, steps: [{ do: 'press', value: 'Tab' }], ready: null, expect: [{ selector: '#task-sort', check: 'exists' }], why: '키보드로 옮긴 뒤' };
  writeJson(join(dir, 'previews/cross-probes.json'), { schemaVersion: 1, candidates: [], probes: [tab] });
  writeJson(join(dir, 'items.json'), { schemaVersion: 1, items: ids.map((id, i) => ({ id, screen: id.slice(0, 3), state: 'a', title: `개선 ${id}`, opinions: ['O01'], userObservations: [], selectors: [selectorOf(id, SETS[id].selector)], problem: ['문제'], fix: ['제안'], decisionId: `D0${i + 1}`, irreversible: false, dependsOn: [], display: { declared: 'visual', final: null, reason: '', promoted: false }, wording: [] })) });
  const option = (id, more = {}) => ({ id, text: id, previewIds: [], noPreviewReason: '', incompatibleWith: [], ...more });
  writeJson(join(dir, 'decisions-2.json'), { schemaVersion: 1, checkpoint: 2, decisions: ids.map((id, i) => ({ id: `D0${i + 1}`, targets: [{ item: id, defaultAction: 'implement', holdReason: '' }], options: [option('A'), option('K', { keep: true })], pick: 'A', why: '시험', confidence: 0.9, confidenceWhy: '시험', askCandidate: false, ask: false, research: [], belowThreshold: false, openQuestion: null })) });
  await ok(dir, 'preview', 'build');
  await ok(dir, 'preview', 'candidates');
  change(dir, 'previews/cross-probes.json', (c) => { c.candidates = unrelated(read(dir, 'previews/candidates.json').candidates); });
  const combine = ['preview', 'combine', '--set', 'recommended'];
  if ((await pf(dir, ...combine)).code) { judgeAll(dir, 'previews/review.json'); await ok(dir, ...combine); }

  await approve(dir);
  return dir;
}

/** Shows checkpoint 2 and answers it, with `more` changes of single items. Opening it is tested in approval.test.mjs; here only its record is needed. */
export async function approve(dir, more = [], usual = [{ target: 'S01-2', action: 'reject' }, { target: 'S01-3', instruction: '초록으로' }]) {
  const at = new Date().toISOString(), manifest = { schemaVersion: 1, presentedSha256: sha256(''), draftSha256: sha256('x'), images: [], opened: { method: 'browser', ok: true } }, file = join(dir, 'checkpoint-2/manifest.json');
  writeJson(file, manifest);
  writeFileSync(join(dir, 'checkpoint-2/draft.html'), 'x');
  const presentedSha256 = presentedHash(dir, 2);
  writeJson(file, { ...manifest, presentedSha256 });
  updateRun(dir, (r) => { r.checkpoints = [{ n: 1, openedAt: at, closedAt: at, inputFollowUps: 0 }, { n: 2, openedAt: at, closedAt: '', inputFollowUps: 0, presentedSha256 }]; });
  const given = await answer(dir, 2, { answer: 'changed', userText: '3번은 초록으로, 2번은 하지 않음', changes: [...usual, ...more] });
  if (given.code) throw new Error(given.err);
}

/** The recommendation of an item is an option B, built in the same way. So its `wording` has the words of B, and A is another choice. For approve(). */
export function recommendOther(dir, id) {
  writeJson(join(dir, `previews/changes/g/${id}-B.json`), { ...read(dir, `previews/changes/g/${id}-A.json`), items: [{ item: id, option: 'B' }] });
  change(dir, 'copy.json', (v) => { for (const c of v.entries) if (c.item === id) c.option = null; });
  change(dir, 'decisions-2.json', (v) => { const d = v.decisions.find((x) => x.targets[0].item === id); d.options.push({ ...d.options[0], id: 'B', text: '다른 말' }); d.pick = 'B'; });
  change(dir, 'previews.json', (p) => {
    const a = p.entries.find((e) => e.kind === 'single' && e.items[0] === id);
    a.kind = 'alternative';
    p.entries.push({ ...a, id: 'V090', kind: 'single', option: 'B' });
    p.combination.items.find((x) => x.item === id).option = 'B';
    p.combination.setSha256 = hashSets(chooseSets([...loadRun(dir).values()].filter((d) => d.kind === 'change-set').map((d) => d.value), p.combination.items));
  });
}

/** A temp folder with one prepared run. `copy()` gives a run of its own to each test; `close()` removes everything. */
export async function openSpace() {
  const names = ['XDG_CONFIG_HOME', 'TEMP', 'TMP', 'TMPDIR'], was = names.map((n) => process.env[n]), root = mkdtempSync(join(tmpdir(), 'pf-modify-'));
  const close = () => { names.forEach((n, i) => { if (was[i] === undefined) delete process.env[n]; else process.env[n] = was[i]; }); removeProfile(root); };
  for (const n of names) process.env[n] = n === 'XDG_CONFIG_HOME' ? join(root, 'config') : root;
  let count = 0;
  try {
    const first = await approvedRun(root);
    return { first, close, copy: (from = first) => { const dir = join(root, 'persona-feedback', `copy-${++count}`); cpSync(from, dir, { recursive: true, filter: () => true }); return dir; }, drop: (dir) => removeTree(dir, { maxRetries: 10, retryDelay: 200 }) };
  } catch (e) { close(); throw e; }
}

// ---------- records ----------

export function record(dir, seq, item, reason, edits, more = {}) {
  writeJson(join(dir, `modify/supplements/${seq}-${item}.json`), { schemaVersion: 1, seq, item, active: true, reason, author: 'writer', edits, stateSteps: [], probeChanges: [], intendedDiffs: [], why: `보완 ${seq}`, ...more });
}
export const diff = (selector, property, from, to, states = ['*']) => ({ selector, states, property, from, to, why: '시험' });
export const TITLE = edit('<title>온자리 업무실</title>', '<title>온자리 업무실 (개선안)</title>', 'html');
export function approvalRecords(dir) {
  record(dir, 1, 'S01-3', 'user-instruction', [edit('.brand { font-size: 19px;', '.brand { color: #1f6b3a; font-size: 19px;')]);
  record(dir, 2, 'S01-4', 'combo', [edit('font-size: 19px; font-weight: 700;', 'font-size: 19px; font-weight: 600;')]);
  record(dir, 3, 'DOC', 'document', [TITLE, edit("document.title = `${TITLES[now]} - 온자리 업무실`;", "document.title = `${TITLES[now]} - 온자리 업무실 (개선안)`;", 'logic')]);
}
/** `modify compose`, with a reviewer who calls every shared name unrelated and every difference intended. */
export async function compose(dir) {
  let r = await pf(dir, 'modify', 'compose');
  if (r.code && /판정하지 않은 공유 식별자/.test(r.err)) {
    writeJson(join(dir, 'modify/cross-probes.json'), { schemaVersion: 1, candidates: unrelated(read(dir, 'modify/candidates.json').candidates), probes: [] });
    r = await pf(dir, 'modify', 'compose');
  }
  if (r.code && /판정할 차이/.test(r.err)) { judgeAll(dir, 'modify/review.json'); r = await pf(dir, 'modify', 'compose'); }
  return r;
}
