// A run folder that waits before checkpoint 2, for the tests of the checkpoints, the opinions, the names and the
// wording. The pictures are a few bytes; what counts is that every record fits the others.
//   const { dir, edit, call } = proposalRun(t);
// Items: 1 has the alternatives B (with a preview) and C (without) and K (keep), 2 depends on 1, 3 is a wording,
// 4 is held below the threshold with a question, 5 is held without a preview, 6 and 7 overlap and have a combination
// set, 8 keeps the screen as it is.
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { commands as draft } from './lib/build-draft.mjs';
import { chooseSets, hashSets } from './lib/change-set.mjs';
import { presentedHash } from './lib/checkpoint.mjs';
import { PREVIEWS, lookAt, noteSlides } from './lib/look.mjs';
import { closeCheckpoint, createRun, hashJson, hashPath, openCheckpoint, readJson, sha256, updateRun, writeFileAtomic, writeJson } from './lib/run-state.mjs';
import { STYLE_PROPS, loadRun } from './lib/schema.mjs';
import { main } from './pf.mjs';
import { removeTree } from './remove-tree.mjs';

// The tests may run inside a session, whose record says nothing of the answers made up here.
for (const name of ['CLAUDE_CODE_SESSION_ID', 'CODEX_THREAD_ID']) delete process.env[name];

const REV = 'a1'.repeat(20), AT = '2026-01-02T03:04:05.000Z', SAID = { answeredBy: 'test', userText: '시험용 답' };
export const BASE = `<!doctype html><title>메모</title>
<style>
.a{color:red}
.b{color:red}
.d{color:red}
.f{color:red}
</style>
<button id="save">저장</button><p id="list">목록 보기</p>
`;
export const item = (n) => `S01-${n}`;
const rule = (size) => ({ country: 'Korea', split: 'train', audience: '직장인', workforce: true, occupations: [], excludedOccupations: [], bands: [[20, 34], [35, 49]], size, quota: 'equal', shortageFallback: 'tier2-then-tier3', assumptionFields: ['career'] });
export const ORIGIN = { kind: 'network', bundleSha256: null, sourceRows: 100, totalRows: 100 };
export const panelSource = (more = {}) => ({ dataset: 'd', revision: REV, url: 'https://data.example/d', license: 'l', licenseUrl: 'https://license.example/l', attribution: 'a', notices: ['시험용 고지'], caveats: ['시험용 주의점'], changes: '시험용으로 고른 사람', split: 'train', seed: '7', files: ['f'], origin: ORIGIN, ...more });
export const candidate = (id, size, more = {}) => ({ id, recommended: id === 'A', rule: rule(size), seed: '7', sha: REV, origin: ORIGIN, uuidListSha256: sha256(id), shortage: [],
  members: Array.from({ length: size }, (_, i) => ({ uuid: `u${i + 1}`, globalRow: i, age: 40, sex: '여자', occupation: '사무원', region: '서울', tier: 1 })), ...more });

const option = (id, text, previewIds = [], more = {}) => ({ id, text, previewIds, noPreviewReason: previewIds.length ? '' : '글로 설명함', incompatibleWith: [], ...more });
const decision = (n, defaultAction, options, more = {}) => ({ id: `D0${n}`, targets: n > 0 ? [{ item: item(n), defaultAction, holdReason: '' }] : [], options: [...options, option('K', '유지', [], { keep: true })],
  pick: 'A', why: '화면에서 확인함', confidence: 0.9, confidenceWhy: '직접 확인', askCandidate: false, ask: false, research: [], belowThreshold: false, openQuestion: null, ...more });
const edit = (find, text, layer = 'css') => ({ op: 'replace', find, text, layer, copyIds: [] });
const set = (names, optionId, edits, more = {}) => ({ schemaVersion: 1, items: names.map((n) => ({ item: item(n), option: optionId })), requires: [], baseSha256: sha256(BASE), edits, stateSteps: [], probes: [], probeSkipReason: '한 화면에만 적용됨', why: '요청한 개선', ...more });

function files() {
  const wording = (after) => [{ selector: '#save', objectLabel: '저장 단추', kind: 'text', before: '저장', after }];
  const one = (n, type = 'visual', more = {}) => ({ id: item(n), screen: 'S01', state: 'a', title: `개선 ${n}`, opinions: ['O01'], userObservations: [], selectors: ['#save'], problem: [`문제 ${n}`], fix: [`제안 ${n}`], decisionId: `D0${n}`, irreversible: n === 5, dependsOn: [],
    display: { declared: type, final: type, reason: '', promoted: false }, wording: type === 'wording' ? wording('메모 저장') : [], ...more });
  const attrs = Object.fromEntries(['placeholder', 'aria-label', 'title', 'alt', 'value', 'checked', 'selected', 'aria-expanded', 'aria-pressed'].map((k) => [k, null]));
  const element = (selector, text) => ({ screen: 'S01', state: 'a', probe: null, selector, item: null, text, role: 'button', dom: { id: null, tag: 'button', classes: [], parent: null }, attrs, style: 0, before: null, after: null, graphic: null, rect: { x: 0, y: 0, w: 10, h: 10 }, visible: true, contrast: null });
  const elements = (name) => ({ schemaVersion: 1, source: { set: name, sha256: sha256(BASE) }, items: [element('#save', '저장'), element('#list', '목록 보기')], styles: [Object.fromEntries(STYLE_PROPS.map((p) => [p, '']))], unstable: [] });
  const opinion = (n) => ({ id: `O0${n}`, personaId: `P0${n}`, synthetic: true, stance: 'issue', screen: 'S01', state: 'a', selector: '#save', objectLabel: '저장 단추', shotRef: 'S01:a', text: '무엇을 저장하는지 모르겠음', evidence: { kind: 'text', value: '저장' }, verdict: 'confirmed', verdictReason: '', attempt: 1 });
  const persona = (n) => ({ id: `P0${n}`, uuid: `u${n}`, file: 'f', row: n, globalRow: n - 1, tier: 1, facts: { age: 40, sex: '여자', occupation: '사무원', education: '대학교', region: '서울' }, summary: '문서를 자주 다루는 사무원', rawRef: `private/P0${n}.json`, nameCheck: 'replaced', assumptions: [] });
  const opinions = [opinion(1), opinion(2)];
  const preview = (id, items, optionId, status = 'ready', kind = 'single') => {
    const ready = status === 'ready';
    return { id, kind, label: '시안', items, withDependencies: [], option: optionId, screen: 'S01', state: 'a', probe: null, viewport: 'desktop', heldItems: [], changesSha256: [], stepsSha256: '', current: { file: 'shots/cur/S01-a.png', sha256: '' },
      preview: ready ? { file: `previews/img/${id}.png`, sha256: '' } : null, elements: ready ? { file: `previews/elements/${id}.json`, sha256: '' } : null, boxes: [], checks: ready ? { changedInBox: true, newConsoleErrors: 0, clipped: [], overflow: [], copyMatches: true } : null,
      status, linkedPreviewId: null, missingReason: ready ? '' : 'anchor', attempts: 1, elapsedMs: 1 };
  };
  const wanted = [1, 2, 3, 6, 7].map(item);
  const entries = [preview('V001', [item(1)], 'A'), preview('V002', [item(2)], 'A'), preview('V004', [item(4)], 'A'), preview('V005', [item(5)], 'A', 'missing'), preview('V006', [item(6)], 'A'), preview('V007', [item(7)], 'A'), preview('V011', [item(1)], 'B', 'ready', 'alternative'),
    preview('V020', wanted, null, 'ready', 'combined')];
  return {
    'base.html': BASE, 'checkpoint-2/draft.html': '<!doctype html><title>제시본</title><p>시안</p>', 'shots/cur/S01-a.png': 'current',
    'screen-plan.json': { schemaVersion: 1, groups: [], screens: [{ id: 'S01', title: '메모', route: '', scope: 'screen', viewport: 'desktop', priority: 1, tasks: ['저장', '조회'], states: [{ key: 'a', caption: '처음', steps: [], ready: null, clip: null }], observed: [], cautions: [] }] },
    'coverage.json': { schemaVersion: 1, unpressed: [{ screen: 'S01', selector: '#del', name: '삭제', reason: '되돌릴 수 없음' }], notReached: [] },
    'elements.json': elements('current'),
    'panel-candidates.json': { schemaVersion: 1, candidates: [candidate('A', 25), candidate('B', 30)] },
    'decisions-1.json': { schemaVersion: 1, checkpoint: 1, decisions: [{ ...decision(0, 'none', [option('A', '25명'), option('B', '30명')]), id: 'D01', ask: true }] },
    'panel.json': { schemaVersion: 1, source: panelSource(), ruleSha256: hashJson(rule(25)), excludedGroups: [], shortage: [], personas: [persona(1), persona(2)] },
    'private/P01.json': { schemaVersion: 1, id: 'P01', uuid: 'u1', row: { uuid: 'u1', occupation: '사무원', persona: '김나래 씨는 매일 아침 보고서를 정리하며 하루를 시작합니다. 나래 씨는 표를 좋아합니다.' } },
    'private/P02.json': { schemaVersion: 1, id: 'P02', uuid: 'u2', row: { uuid: 'u2', occupation: '사무원', persona: '이다온 씨는 회의 일정을 관리합니다.' } },
    'private/names.json': { schemaVersion: 1, people: [{ id: 'P01', names: ['김나래'] }, { id: 'P02', names: ['이다온'] }] },
    'assignments.json': { schemaVersion: 1, rows: [{ personaId: 'P01', screen: 'S01', task: '저장' }, { personaId: 'P02', screen: 'S01', task: '조회' }], uncoveredScreens: [] },
    'opinions.json': { schemaVersion: 1, frozenSha256: hashJson(opinions), opinions, discarded: [], userObservations: [] },
    'items.json': { schemaVersion: 1, items: [one(1), one(2, 'visual', { dependsOn: [item(1)] }), one(3, 'wording'), one(4), one(5), one(6), one(7), one(8)], excluded: [{ sources: ['O02'], why: '저장은 S01-1 에서 고침', coveredBy: '' }] },
    'copy.json': { schemaVersion: 1, entries: [{ id: 'C01', item: item(3), option: 'A', text: '메모 저장' }] },
    'decisions-2.json': { schemaVersion: 1, checkpoint: 2, decisions: [
      decision(1, 'implement', [option('A', '파랑', ['V001']), option('B', '초록', ['V011']), option('C', '아이콘 추가')]), decision(2, 'implement', [option('A', '파랑', ['V002'])]), decision(3, 'implement', [option('A', '메모 저장'), option('B', '저장하기')]),
      decision(4, 'hold', [option('A', '파랑', ['V004']), option('B', '초록')], { targets: [{ item: item(4), defaultAction: 'hold', holdReason: 'below-threshold' }], confidence: 0.7, belowThreshold: true, ask: true, research: [{ round: 1, checked: '화면', result: '알 수 없음', from: 0.6, to: 0.7 }],
        openQuestion: { variable: '사용자', question: '누가 씁니까', choices: [{ text: '모든 직원', leadsTo: 'A' }, { text: '관리자만', leadsTo: 'B' }, { text: '모름', leadsTo: 'hold' }, { text: '아무도', leadsTo: 'K' }] } }),
      decision(5, 'hold', [option('A', '표 추가')], { targets: [{ item: item(5), defaultAction: 'hold', holdReason: 'no-preview' }] }), decision(6, 'implement', [option('A', '파랑', ['V006'])]), decision(7, 'implement', [option('A', '초록', ['V007'])]),
      decision(8, 'none', [option('A', '굵게')], { pick: 'K' })] },
    'previews/changes/g/S01-1-A.json': set([1], 'A', [edit('.a{color:red}', '.a{color:blue}')]), 'previews/changes/g/S01-1-B.json': set([1], 'B', [edit('.a{color:red}\n.b{color:red}', '.a{color:green}\n.b{color:green}')]),
    'previews/changes/g/S01-2-A.json': set([2], 'A', [edit('.b{color:red}', '.b{color:blue}')], { requires: [item(1)] }), 'previews/changes/g/S01-3-A.json': set([3], 'A', [{ ...edit('>저장</button>', '>메모 저장</button>', 'text'), copyIds: ['C01'] }]),
    'previews/changes/g/S01-4-A.json': set([4], 'A', [edit('.d{color:red}', '.d{color:blue}')]), 'previews/changes/g/S01-6-A.json': set([6], 'A', [edit('.f{color:red}', '.f{color:blue}')]), 'previews/changes/g/S01-7-A.json': set([7], 'A', [edit('.f{color:red}', '.f{color:green}')]),
    'previews/changes/combo/6-7.json': set([6, 7], 'A', [edit('.f{color:red}', '.f{color:teal}')]),
    'previews/cross-probes.json': { schemaVersion: 1, candidates: [], probes: [] },
    ...Object.fromEntries(entries.filter((e) => e.elements).flatMap((e) => [[e.elements.file, elements(e.kind === 'combined' ? 'recommended' : 'single')], [e.preview.file, e.id]])),
    'previews.json': { schemaVersion: 1, baseSha256: sha256(BASE), settings: { format: 'png', dpr: 2, clockStartAt: AT, randomSeed: '7' }, entries, conflicts: [],
      combination: { items: wanted.map((x) => ({ item: x, option: 'A' })), setSha256: sha256('set'), statesChecked: 1, statesSkipped: [], probesChecked: 0, probesSkipped: [], rounds: 1, combinedOmitted: [] },
      counts: { visual: 7, wording: 1, ready: 7, combinedOnly: 0, noVisibleChange: 0, missing: 1 }, elapsedMs: 1 },
    'checkpoint-2/img/V001.png': 'V001',
    'wording/agreed.json': { schemaVersion: 1, sha256: [sha256('메모 저장')] },
  };
}

/** No state has a picture of several items together. */
export function withoutCombined({ 'previews.json': p }) {
  p.entries = p.entries.filter((e) => e.kind !== 'combined');
  p.combination.combinedOmitted = [{ screen: 'S01', state: 'a', reason: 'limit' }];
}

/** The recommendation of the wording item is to keep the words. Its table has those of A, the first option that changes them. */
export function keptWording({ 'decisions-2.json': { decisions }, 'previews.json': p }) {
  decisions[2].pick = 'K';
  decisions[2].targets[0].defaultAction = 'none';
  p.combination.items = p.combination.items.filter((x) => x.item !== item(3));
  p.entries.find((e) => e.kind === 'combined').items = p.combination.items.map((x) => x.item);
}
/** Option B of the wording item has a change set of its own with other words. */
export function otherWording(files) {
  const b = structuredClone(files['previews/changes/g/S01-3-A.json']);
  b.items[0].option = 'B';
  Object.assign(b.edits[0], { text: '>저장하기</button>', copyIds: ['C08'] });
  files['previews/changes/g/S01-3-B.json'] = b;
  files['copy.json'].entries.push({ id: 'C08', item: item(3), option: 'B', text: '저장하기' });
  files['wording/agreed.json'].sha256.push(sha256('저장하기'));
}

/** Every preview was looked at. The words are made up. */
export function lookAll(dir) {
  if (lookAt(dir, PREVIEWS).pictures) change(dir, PREVIEWS, (v) => { v.pictures.forEach((p, i) => { Object.assign(p, { saw: `시험용 글 ${i + 1} ${p.sha256.slice(0, 8)}`, fix: '없음' }); }); });
}

/** Fills the rows of the slides that `briefing shoot` left, or those of slides without pictures for a run without a browser. */
export function lookAtSlides(dir, { shot = true, fix = () => '없음', fits = () => '맞음' } = {}) {
  for (const f of readdirSync(join(dir, 'briefing')).sort()) {
    const screen = f.slice(0, -5);
    if (!shot) noteSlides(dir, screen, readJson(join(dir, 'briefing', f)).slides.map(() => ({ cur: null, aft: null })));
    change(dir, `agents/briefing-look-${screen}.json`, (v) => { v.pictures.forEach((p, i) => { Object.assign(p, { saw: `시험용 글 ${i + 1}`, fix: fix(p), ...(p.slide ? { fits: fits(p) } : {}) }); }); });
  }
}

/** Fills the hashes that `preview combine` and `draft build` write last. */
export function present(dir) {
  const file = join(dir, 'previews.json'), previews = readJson(file);
  for (const e of previews.entries) for (const f of [e.current, e.preview, e.elements]) if (f) f.sha256 = hashPath(join(dir, f.file));
  const sets = [...loadRun(dir).values()].filter((d) => d.kind === 'change-set').map((d) => d.value);
  if (previews.combination) previews.combination.setSha256 = hashSets(chooseSets(sets, previews.combination.items));
  writeJson(file, previews);
  const manifest = { schemaVersion: 1, presentedSha256: '', draftSha256: hashPath(join(dir, 'checkpoint-2/draft.html')), images: [{ file: 'img/V001.png', sha256: hashPath(join(dir, 'checkpoint-2/img/V001.png')), label: '시안' }], opened: { method: 'browser', ok: true } };
  writeJson(join(dir, 'checkpoint-2/manifest.json'), manifest);
  writeJson(join(dir, 'checkpoint-2/manifest.json'), { ...manifest, presentedSha256: presentedHash(dir, 2) });
  lookAll(dir);
}

/** An empty run folder of a small page. The folder goes when the test ends. */
export function emptyRun(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'pf-checkpoint-'));
  t.after(() => removeTree(cwd));
  writeFileSync(join(cwd, 'memo.html'), BASE);
  const dir = createRun({ mock: 'memo.html', cwd });
  updateRun(dir, (r) => { r.base = { sha256: sha256(BASE), byteIdentical: true, transforms: [] }; });
  return dir;
}

/** The files of the agents that wrote the opinions and the verdicts as they are in opinions.json. */
export function byAgents(dir) {
  const { opinions } = readJson(join(dir, 'opinions.json'));
  writeJson(join(dir, 'agents/opinions-01.json'), { opinions: opinions.map(({ id, verdict, verdictReason, ...o }) => o) });
  writeJson(join(dir, 'agents/verdicts-01.json'), opinions.map(({ id, verdict, verdictReason }) => ({ id, verdict, verdictReason })));
}

/** The file in which an agent says that every first problem is solved. `more` changes the answers. */
export function rechecked(dir, more = {}) {
  const { modifySha256, items } = readJson(join(dir, 'modify/recheck-input.json')), file = join(dir, `agents/recheck-${modifySha256.slice(0, 8)}.json`);
  writeJson(file, { schemaVersion: 1, checks: items.map(({ item, order }) => ({ item, order, result: 'resolved', withinApprovedFix: true, evidence: '두 그림을 비교함', ...more })) });
  return file;
}

/** The run of the header. `change(files)` edits the documents before they are written. `until: 1` stops before the first answer. */
export function proposalRun(t, change = () => {}, { until = 2 } = {}) {
  const dir = emptyRun(t), all = files();
  change(all);
  for (const [path, value] of Object.entries(all)) if (typeof value === 'string') writeFileAtomic(join(dir, path), value); else writeJson(join(dir, path), value);
  if (all['opinions.json']) byAgents(dir);
  if (until === 2) {
    const { rule: r, seed, sha, origin } = all['panel-candidates.json'].candidates[0], approvedPanel = { rule: r, seed, sha, origin }, presentedSha256 = presentedHash(dir, 1);
    openCheckpoint(dir, 1);
    writeJson(join(dir, 'approval-1.json'), { schemaVersion: 1, checkpoint: 1, presentedSha256, approvedSha256: hashJson({ checkpoint: 1, panel: approvedPanel, ...SAID }), answeredAt: AT, ...SAID, answer: 'approved', changes: [], approvedPanel });
    closeCheckpoint(dir, 1);
  }
  if (all['wording/agreed.json']) updateRun(dir, (r) => { Object.assign(r.phases.wording, { status: 'done', startedAt: AT }); });
  present(dir);
  return dir;
}

/** Changes one JSON file of a run. */
export function change(dir, path, work) {
  const file = join(dir, path), value = readJson(file);
  work(value);
  writeJson(file, value);
}

/** Runs a pf.mjs command line in a run folder. */
export async function pf(dir, ...argv) {
  let out = '', err = '';
  const code = await main(argv, { cwd: dir, stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } } });
  return { code, out, err };
}

/** `draft open` without a browser of the user: it opened, or it did not for `reason`. */
export async function openDraft(dir, reason = '') {
  const quiet = { write() {} }, code = await draft['draft open'].run({ positionals: [], options: {}, cwd: dir, stdout: quiet, stderr: quiet, open: async () => reason });
  if (code) throw new Error(`draft open: ${code}`);
}

/**
 * `checkpoint answer` with an answer written to a file. A partial change has to bring the words of the user itself. The
 * targets that they do not name are added, as a user would; the tests of the words write their own file with `answerAs`.
 */
export function answer(dir, n, value) {
  const { userText = '', changes = [] } = value, missing = n === 2 && userText.trim() ? changes.map((c) => c.target).filter((x) => !userText.includes(x)) : [];
  return answerAs(dir, n, { ...value, ...(value.answer === 'changed' ? { userText: [...missing, userText].join(', ') } : {}) });
}
export function answerAs(dir, n, value) {
  writeJson(join(dir, 'answer.json'), { ...SAID, ...value });
  return pf(dir, 'checkpoint', 'answer', String(n), '--answer', 'answer.json');
}
