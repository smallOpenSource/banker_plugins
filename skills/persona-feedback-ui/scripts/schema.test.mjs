// The contracts of a run: every contract has a document that passes and at least one change that must fail, and every
// rule between documents fails on its own when one document stops matching the others.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONTRACTS, SLIDE_TEXTS, STYLE_PROPS, checkDocs, checkRun, commands, layoutProps, validate } from './lib/schema.mjs';
import { PHASES, createRun, hashJson, readRun, sha256, writeFileAtomic, writeJson } from './lib/run-state.mjs';
import { ORIGIN, panelSource } from './checkpoint-fixtures.mjs';

const H = (s) => sha256(String(s)), REV = 'a1'.repeat(20), AT = '2026-01-02T03:04:05.000Z';
const BASE = H('base'), MODIFY = H('modify');
const styles = [Object.fromEntries(STYLE_PROPS.map((p) => [p, '']))];
const attrs = { placeholder: null, 'aria-label': null, title: null, alt: null, value: null, checked: null, selected: null, 'aria-expanded': null, 'aria-pressed': null };
const element = (selector, text, more = {}) => ({ screen: 'S01', state: 'a', probe: null, selector, item: null, text, role: 'button', dom: { id: null, tag: 'button', classes: [], parent: null },
  attrs: { ...attrs }, style: 0, before: null, after: null, graphic: null, rect: { x: 0, y: 0, w: 10, h: 10 }, visible: true, contrast: null, ...more });
const elementsOf = (set) => ({ schemaVersion: 1, source: { set, sha256: BASE }, items: [element('#save', '저장'), element('#list', '목록 보기')], styles, unstable: [] });

const opinion = (n) => ({ id: `O0${n}`, personaId: `P0${n}`, synthetic: true, stance: 'issue', screen: 'S01', state: 'a', selector: '#save', objectLabel: '저장 단추', shotRef: 'S01:a',
  text: '저장이 무엇을 저장하는지 모르겠음', evidence: { kind: 'text', value: '저장' }, verdict: 'confirmed', verdictReason: '', attempt: 1 });
const item = (n, type, more = {}) => ({ id: `S01-${n}`, screen: 'S01', state: 'a', title: '저장 단추', opinions: ['O01'], userObservations: [], selectors: ['#save'], problem: ['뜻이 모호함'], fix: ['뜻을 적음'],
  decisionId: `D0${n}`, irreversible: false, dependsOn: [], display: { declared: type, final: type, reason: '', promoted: false },
  wording: type === 'wording' ? [{ selector: '#save', objectLabel: '저장 단추', kind: 'text', before: '저장', after: '메모 저장' }] : [], ...more });
const decision = (n, action, previewIds) => ({ id: `D0${n}`, targets: [{ item: `S01-${n}`, defaultAction: action, holdReason: '' }],
  options: [{ id: 'A', text: '고침', previewIds, noPreviewReason: '', incompatibleWith: [] }, { id: 'B', text: '유지', previewIds: [], noPreviewReason: '현재 화면', incompatibleWith: [] }],
  pick: 'A', why: '화면 근거', confidence: 0.9, confidenceWhy: '직접 확인', askCandidate: false, ask: false, research: [], belowThreshold: false, openQuestion: null });
const probe = (id, more = {}) => ({ id, from: { screen: 'S01', state: 'a' }, steps: [{ do: 'press', selector: '', value: 'Tab' }], ready: { selector: '#save' }, expect: [{ selector: '#save', check: 'exists', value: '' }], why: '다른 경로', ...more });
const edit = (find, text, layer = 'css') => ({ op: 'replace', find, text, layer, copyIds: [] });
const changeSet = (n, edits) => ({ schemaVersion: 1, items: [{ item: `S01-${n}`, option: 'A' }], requires: [], baseSha256: BASE, edits, stateSteps: [], probes: [probe(`S01-${n}-P1`)], probeSkipReason: '', why: '요청한 개선' });
const preview = (id, kind, items, more = {}) => ({ id, kind, label: '시안', items, withDependencies: [], option: kind === 'combined' ? null : 'A', screen: 'S01', state: 'a', probe: null, viewport: 'desktop', heldItems: [],
  changesSha256: [H(id)], stepsSha256: '', current: { file: 'shots/cur/S01-a.png', sha256: H('cur') }, preview: { file: `previews/img/${id}.png`, sha256: H(id) },
  elements: { file: `previews/elements/${id}.json`, sha256: H(`previews/elements/${id}.json`) }, boxes: [], checks: { changedInBox: true, newConsoleErrors: 0, clipped: [], overflow: [], copyMatches: true },
  status: 'ready', linkedPreviewId: null, missingReason: '', attempts: 1, elapsedMs: 600, ...more });
const record = (seq, name, reason, more = {}) => ({ schemaVersion: 1, seq, item: name, active: true, reason, author: 'writer', beforeSha256: H(seq), afterSha256: H(seq + 1),
  edits: [edit('<title>메모', '<title>메모 (개선안)', 'html')], stateSteps: [], probeChanges: [], intendedDiffs: [], why: '필요한 보완', ...more });
const shot = (file) => ({ w: 200, h: 400, dpr: 2, clipCss: { x: 0, y: 0, w: 100, h: 200 }, source: { file, sha256: file.includes('modify') ? MODIFY : H(file), capturedAt: AT },
  tiles: [[1, 0, 120], [2, 120, 80]].map(([n, yCss, hCss]) => ({ file: `shots/${file.includes('modify') ? 'aft' : 'cur'}/S01-a-${n}.webp`, sha256: H(n), yCss, hCss })), boxes: [{ n: 1, item: 'S01-1', selector: '#save', x: 90, y: 0, w: 10, h: 10 }] });
const difference = (more = {}) => ({ pair: 'approved-final', screen: 'S01', state: 'a', probe: null, selector: '#save', property: 'padding', before: '4px', after: '6px', verdict: 'expected',
  cause: { code: 'quality-record', item: 'S01-1', seq: 2, verifiedBy: 'without-record' }, derivedFrom: null, declared: true, review: { accepted: true, evidence: '누르는 영역 20에서 24', reviewer: 'reviewer' }, ...more });
const derived = (more = {}) => difference({ selector: '#list', property: 'y', before: '10', after: '12', derivedFrom: { selector: '#save', property: 'padding' }, declared: false, review: { accepted: false, evidence: '', reviewer: '' }, ...more });
const member = (n) => ({ uuid: `u${n}`, globalRow: n, age: 40, sex: '여', occupation: '사무원', region: '', tier: 1 });
const persona = (n) => ({ id: `P0${n}`, uuid: `u${n}`, file: 'f', row: n, globalRow: n, tier: 1, facts: { age: 40, sex: '여', occupation: '사무원', education: '', region: '' }, summary: '요약',
  rawRef: `private/P0${n}.json`, nameCheck: 'replaced', assumptions: [{ field: 'career', value: '5년', reason: '구분용', label: '가정' }] });
const approval = (n) => ({ schemaVersion: 1, checkpoint: n, presentedSha256: H('presented'), approvedSha256: H('approved'), answeredAt: AT, answeredBy: 'test', userText: '권고대로', answer: 'approved', changes: [] });
const conflict = { items: ['S01-1', 'S01-2'], kind: 'interaction', foundIn: { set: 'recommended', screen: 'S01', state: 'a', probe: null }, evidence: '표시가 사라짐', verdict: 'conflict', why: 'class 변경', resolution: 'combo-change' };
const combination = () => ({ items: [{ item: 'S01-1', option: 'A' }, { item: 'S01-2', option: 'A' }, { item: 'S01-3', option: 'A' }], setSha256: H('set'), statesChecked: 2, statesSkipped: [], probesChecked: 4, probesSkipped: [], rounds: 1, combinedOmitted: [] });
const slide = (state, more = {}) => ({ state, opinion: '', items: [], who: '', when: '', now: '저장 단추만 있음', head: '저장 단추에 대상을 적음', body: '나머지는 그대로 둠', cur: [], aft: [], aftBy: '', curSteps: [], aftSteps: [], ...more });
const spoken = (id, more = {}) => slide('a', { opinion: id, who: '사무원', when: '급하게 봄', now: '', cur: [['#save']], aft: [['#save']], ...more });

/** A small finished run: two visual items in one state, one wording item, one quality record. */
function sample() {
  const run = { schemaVersion: 1, runId: 'r1', title: '메모', kind: 'ui', input: { path: 'memo.html', sha256: H('input'), bytes: 5 }, base: { sha256: BASE, byteIdentical: true, transforms: [] },
    locale: { mock: 'ko', report: 'ko' }, viewports: [{ id: 'desktop', w: 1440, h: 900, dpr: 2, mobile: false, touch: false }], clock: { startAt: AT, timezone: 'UTC' }, randomSeed: '7',
    request: { country: null, audience: null, panel: null, observations: [] },
    previewLimits: { single: 48, combined: 32, alternative: 6, total: 86, comboStates: 64, comboProbes: 48, singleProbes: 48, probesPerItem: 3, rewrite: 1, minutes: 30, comboMinutes: 20, finalMinutes: 60, missingShare: 0.3, missingMin: 3 },
    checkpoints: [{ n: 1, openedAt: AT, closedAt: AT, inputFollowUps: 0 }, { n: 2, openedAt: AT, closedAt: AT, inputFollowUps: 1 }],
    phases: Object.fromEntries(PHASES.map((p) => [p, { status: 'done', inputs: { 'base.html': BASE }, outputs: { 'screen-plan.json': H(1) }, startedAt: AT, elapsedMs: 5, totalElapsedMs: 9, note: '' }])) };
  const rule = { country: 'Korea', split: 'train', audience: '직장인', workforce: true, occupations: [{ value: '사무원', tier: 1 }], excludedOccupations: [], bands: [[20, 34], [35, 49]], size: 25, quota: 'equal', shortageFallback: 'tier2-then-tier3', assumptionFields: ['career'] };
  return {
    'run.json': run,
    'preflight.json': { schemaVersion: 1, headCount: 1, routing: 'hash', editability: 'source', editabilityEvidence: { samples: 3, traced: 3, markerSurvivedRerender: true }, scriptKinds: ['js'], external: [], storage: [], titleWrites: 0,
      usesClock: false, usesRandom: false, frameBusting: false, csp: null, srcdocParity: { start: true, mismatchedStates: [] }, limits: [], verdict: 'supported' },
    'panel-candidates.json': { schemaVersion: 1, candidates: [{ id: 'A', recommended: true, rule, seed: '7', sha: REV, origin: ORIGIN, uuidListSha256: H('list'), shortage: [], members: Array.from({ length: 25 }, (_, i) => member(i + 1)) }] },
    'panel.json': { schemaVersion: 1, source: panelSource(), ruleSha256: H('rule'), excludedGroups: [], shortage: [], personas: [persona(1), persona(2)] },
    'assignments.json': { schemaVersion: 1, rows: [{ personaId: 'P01', screen: 'S01', task: '저장' }, { personaId: 'P02', screen: 'S01', task: '조회' }], uncoveredScreens: [] },
    'opinions.json': { schemaVersion: 1, frozenSha256: '', opinions: [opinion(1), opinion(2)], discarded: [], userObservations: [{ id: 'U01', text: '글자가 작음', source: '면담' }] },
    'screen-plan.json': { schemaVersion: 1, groups: [{ id: 'g', name: '메모', screens: ['S01'] }], screens: [{ id: 'S01', title: '메모', route: '#a', scope: 'screen', viewport: 'desktop', priority: 1, tasks: ['저장'],
      states: [{ key: 'a', caption: '처음', steps: [{ do: 'goto', selector: '', value: '#a' }], ready: { selector: '#save' }, clip: null }, { key: 'b', caption: '연 뒤', steps: [{ do: 'click', selector: '#save', value: '' }], ready: null, clip: null }], observed: [], cautions: [] }] },
    'coverage.json': { schemaVersion: 1, unpressed: [{ screen: 'S01', selector: '#del', name: '삭제', reason: '되돌릴 수 없음' }], notReached: [] },
    'elements.json': elementsOf('current'),
    'items.json': { schemaVersion: 1, items: [item(1, 'visual', { dependsOn: ['S01-2'] }), item(2, 'visual'), item(3, 'wording')] },
    'copy.json': { schemaVersion: 1, entries: [{ id: 'C01', item: 'S01-1', option: 'A', text: '메모 저장' }] },
    'decisions-1.json': { schemaVersion: 1, checkpoint: 1, decisions: [{ ...decision(1, 'none', []), targets: [] }] },
    'decisions-2.json': { schemaVersion: 1, checkpoint: 2, decisions: [decision(1, 'implement', ['V001']), decision(2, 'implement', ['V002']), decision(3, 'implement', [])] },
    'previews/changes/g1/S01-1-A.json': changeSet(1, [{ ...edit('저장</button>', '메모 저장</button>', 'text'), copyIds: ['C01'] }]),
    'previews/changes/g1/S01-2-A.json': changeSet(2, [edit('.a{color:red}', '.a{color:blue}')]),
    'previews/changes/g1/S01-3-A.json': changeSet(3, [edit('b', 'c', 'text')]),
    'previews/cross-probes.json': { schemaVersion: 1, candidates: [{ token: 'a', writer: 'S01-2', reader: 'base', where: '목록', verdict: 'probe-added', why: '같은 class', probeIds: ['X01'] }], probes: [{ ...probe('X01'), items: ['S01-1', 'S01-2'] }] },
    'previews.json': { schemaVersion: 1, baseSha256: BASE, settings: { format: 'png', dpr: 2, clockStartAt: AT, randomSeed: '7' },
      entries: [preview('V001', 'single', ['S01-1']), preview('V002', 'single', ['S01-2']), preview('V003', 'combined', ['S01-1', 'S01-2', 'S01-3'])], conflicts: [structuredClone(conflict)], combination: combination(),
      counts: { visual: 2, wording: 1, ready: 3, combinedOnly: 0, noVisibleChange: 0, missing: 0 }, elapsedMs: 9 },
    'previews/elements/V001.json': elementsOf('single'), 'previews/elements/V002.json': elementsOf('single'), 'previews/elements/V003.json': elementsOf('recommended'),
    'checkpoint-2/manifest.json': { schemaVersion: 1, presentedSha256: H('presented'), draftSha256: H('draft'), images: [{ file: 'img/V001.png', sha256: H('V001'), label: '시안' }], opened: { method: 'browser', ok: true } },
    'approval-1.json': approval(1),
    'approval-2.json': { ...approval(2), opened: 'browser', approvedItems: [1, 2, 3].map((n) => ({ item: `S01-${n}`, option: 'A', changesSha256: H(n), appliedBy: 'change-set', previewId: n < 3 ? `V00${n}` : null, requiredReasons: [] })),
      approvedCombos: [], sameAsRecommended: true, approvedWithoutPreview: [], heldByDependency: [] },
    'status.json': { schemaVersion: 1, items: { 'S01-1': { status: 'implemented', reason: '' } } },
    'modify/supplements/1-DOC.json': record(1, 'DOC', 'document'),
    'modify/supplements/2-S01-1.json': record(2, 'S01-1', 'accessibility', { edits: [edit('padding:4px', 'padding:6px')], intendedDiffs: [{ selector: '#save', states: ['*'], property: 'padding', from: '4px', to: '6px', why: '누르는 영역' }] }),
    'modify/approved-check.json': { schemaVersion: 1, conflicts: [], combination: combination() },
    'modify/approved-elements.json': elementsOf('approved'),
    'shots/aft/elements.json': elementsOf('final'),
    'after-plan.json': { schemaVersion: 1, states: [{ screen: 'S01', key: 'a', origin: 'existing', aftSteps: [], aftReady: { selector: '' }, reason: '', item: null, originalReplay: 'ok' }] },
    'spec/S01.json': { schemaVersion: 1, id: 'S01', states: [{ key: 'a', cur: shot('out/mock.html'), aft: shot('out/modify.html'), aftReason: '' }] },
    'diff-catalog.json': { schemaVersion: 1, entries: [{ item: 'S01-1', sel: '#save', kind: 'change', text: '단추 문구', where: '메모' }] },
    'preview-compare.json': { schemaVersion: 1, modifySha256: MODIFY, approvedSetSha256: H('set'),
      entries: [{ item: 'S01-1', previewId: 'V001', verdict: 'expected', differences: [difference(), derived()], moved: { x: 0, y: 0 }, probes: [{ id: 'S01-1-P1', passed: true }], repair: { attempted: false, result: null }, reportText: '누르는 영역을 넓힘' },
        ...[['S01-2', 'V002'], ['S01-3', null]].map(([name, previewId]) => ({ item: name, previewId, verdict: 'match', differences: [], moved: null, probes: [], repair: { attempted: false, result: null }, reportText: '' }))],
      sideEffects: [], derivedShifts: [{ screen: 'S01', state: 'a', probe: null, cause: { selector: '#save', property: 'padding' }, maxPx: 2 }],
      pixelChecks: [{ screen: 'S01', state: 'a', changedShare: 0.01, excludedShare: 0.02, unexplained: 0 }], removedRecords: [], skipped: [] },
    'recheck.json': { schemaVersion: 1, checks: [{ item: 'S01-1', order: 'before-first', result: 'resolved', withinApprovedFix: true, evidence: '문구 확인' }] },
    'briefing/S01.json': { schemaVersion: 1, slides: [slide('a', { items: ['S01-1'] }), spoken('O01'), spoken('O02'), slide('b')] },
    'shots/briefing/index.json': { schemaVersion: 1, source: { cur: BASE, aft: MODIFY }, shots: [{ name: 'cur-S01-a', file: `shots/briefing/${H('in').slice(0, 12)}.webp`, sha256: H('picture'), input: H('in'), viewport: 'desktop', width: 1440, dpr: 2, top: 0, height: 900, boxes: { '#save': [40, 120, 96, 32.5] } }] },
  };
}
const KINDS = { 'previews/changes/': 'change-set', 'previews/elements/': 'elements', 'previews/cross-probes': 'cross-probes', 'modify/supplements/': 'supplement', 'modify/approved-check': 'approved-check',
  'modify/approved-elements': 'elements', 'shots/aft/elements': 'elements', 'checkpoint-2/manifest': 'manifest', 'spec/': 'spec', 'briefing/': 'briefing', 'shots/briefing/': 'briefing-shots', 'decisions-': 'decisions', 'approval-': 'approval' };
const kindOf = (path) => Object.entries(KINDS).find(([p]) => path.startsWith(p))?.[1] ?? path.replace('.json', '');
const load = (files) => new Map(Object.entries(files).map(([path, value]) => [path, { kind: kindOf(path), value, sha256: H(path) }]));
const SOURCE = { schemaVersion: 1, defaultCountry: 'Korea', editions: { Korea: { dataset: 'd', sha: REV, origin: ORIGIN, verifiedAt: AT, license: 'CC BY 4.0', split: 'train', columns: { region: 'province' }, codec: 'SNAPPY' } } };

test('the slides that references/contracts.md shows as an example keep their contract', () => {
  const [, example] = /\n## 14단계: briefing\/S01\.json\r?\n[^]*?```json\r?\n([^]*?)```/.exec(readFileSync(new URL('../references/contracts.md', import.meta.url), 'utf8')), value = JSON.parse(example);
  assert.deepEqual(validate('briefing', value), []);
  value.slides[1].head += '!';
  assert.equal(validate('briefing', value).length, 1);
});

// ---------- one contract at a time ----------

const c0 = (d) => d.candidates[0], e0 = (d) => d.entries[0], i0 = (d) => d.items[0], x0 = (d) => d.decisions[0], o0 = (d) => d.opinions[0];
const below = (d) => Object.assign(x0(d), { confidence: 0.8, belowThreshold: true, research: [{ round: 1, checked: '화면', result: '불명', from: 0.7, to: 0.8 }],
  targets: [{ item: 'S01-1', defaultAction: 'hold', holdReason: 'below-threshold' }], openQuestion: { variable: '사용자', question: '누가 씁니까', choices: [{ text: '직원', leadsTo: 'A' }, { text: '모름', leadsTo: 'hold' }] } });
const twice = (list) => list.push(structuredClone(list[0]));
const REPEATED = {
  run: [['뷰포트 번호', (d) => twice(d.viewports)]],
  'panel-candidates': [['후보 번호', (d) => { twice(d.candidates); d.candidates[1].recommended = false; }]],
  opinions: [['의견 번호', (d) => { d.opinions[1].id = 'O01'; }], ['관찰 번호', (d) => twice(d.userObservations)]],
  'screen-plan': [['화면 번호', (d) => twice(d.screens)]],
  items: [['항목 번호', (d) => twice(d.items)]],
  copy: [['문구 번호', (d) => twice(d.entries)]],
  decisions: [['선택지', (d) => twice(x0(d).options)], ['결정 번호', (d) => { d.decisions[1].id = 'D01'; }], ['두 결정에 든 항목', (d) => { d.decisions[1].targets[0].item = 'S01-1'; }]],
  'change-set': [['항목', (d) => twice(d.items)], ['확인 조작 번호', (d) => twice(d.probes)], ['진입 동작의 상태', (d) => { const s = { screen: 'S01', state: 'a', steps: [], ready: null }; d.stateSteps = [s, s]; }]],
  'cross-probes': [['교차 조작 번호', (d) => twice(d.probes)]],
  previews: [['시안 번호', (d) => twice(d.entries)]],
  approval: [['승인 항목', (d) => twice(d.approvedItems)]],
  'after-plan': [['상태', (d) => twice(d.states)]],
  'preview-compare': [['항목', (d) => twice(d.entries)]],
  'briefing-shots': [['그림 이름', (d) => twice(d.shots)]],
};
const FAILS = {
  source: [['없는 기본 국가판', (d) => { d.defaultCountry = 'Japan'; }, /editions/], ['짧은 SHA', (d) => { d.editions.Korea.sha = 'main'; }, /SHA/], ['원천 없는 이 실행의 국가판', (d) => { d.runEditions = { Korea: { ...d.editions.Korea, origin: undefined } }; }, /runEditions\.Korea\.origin/]],
  run: [
    ['누적보다 긴 이번 시간', (d) => { d.phases.scout.elapsedMs = 10; }, /누적 시간/],
    ['맞지 않는 변환 기록', (d) => { d.base.byteIdentical = false; }, /byteIdentical/],
    ['열기 전에 받은 답', (d) => { d.checkpoints[1].closedAt = '2020-01-01T00:00:00Z'; }, /빠름/],
    ['확인 1의 답 없이 연 확인 2', (d) => { d.checkpoints[0].closedAt = ''; }, /확인 1의 답 없이/],
    ['배열인 단계 목록', (d) => { d.phases = []; }, /phases: 객체여야/],
    ['세 번째 확인', (d) => d.checkpoints.push({ ...d.checkpoints[1] }), /순서대로 한 번씩/],
    ['두 번 넘는 추가 입력', (d) => { d.checkpoints[0].inputFollowUps = 2; }, /inputFollowUps/],
    ['경과 시간이 없는 완료 단계', (d) => { delete d.phases.scout.elapsedMs; }, /경과 시간이 없음/],
    ['관측 기록에 든 글', (d) => { d.phases.scout.metrics = { note: '사람 이름' }; }, /해시만/],
    ['사유 없는 실패', (d) => { d.phases.scout.status = 'failed'; }, /사유가 없음/],
    ['단계 목록이 빈 실행', (d) => { d.phases = {}; }, /\.phases: 단계 이름이 정해진 목록과 다름: prepare, scout, /],
    ['빠진 단계', (d) => { delete d.phases.compare; }, /정해진 목록과 다름: compare$/],
    ['배율 1.75', (d) => { d.viewports[0].dpr = 1.75; }, /viewports\[0\]\.dpr/],
    ['모르는 단계', (d) => { d.phases.bogus = d.phases.scout; }, /정해진 목록과 다름: bogus$/],
  ],
  preflight: [
    ['이유 없는 제한', (d) => { d.verdict = 'limited'; }, /limits/],
    ['묶음 코드인데 지원으로 판정', (d) => { d.editability = 'bundled'; }, /unsupported/], ['모르는 이동 방식', (d) => { d.routing = 'other'; }, /routing/]],
  'panel-candidates': [
    ['부족하지 않은 칸', (d) => { c0(d).shortage = [{ ...{ band: '20-34', sex: '여', want: 2, got: 1, pool: 1, scannedRows: 5, sourceRows: 9, totalRows: 9 }, got: 2 }]; }, /부족하지 않은/],
    ['전체보다 많이 읽은 행', (d) => { c0(d).shortage = [{ ...{ band: '20-34', sex: '여', want: 2, got: 1, pool: 1, scannedRows: 5, sourceRows: 9, totalRows: 9 }, scannedRows: 10 }]; }, /전체 행보다/],
    ['원천보다 많이 읽은 행', (d) => { c0(d).shortage = [{ band: '20-34', sex: '여', want: 2, got: 1, pool: 1, scannedRows: 5, sourceRows: 4, totalRows: 9 }]; }, /원천이나 전체/],
    ['해시 없는 묶음', (d) => { c0(d).origin = { ...ORIGIN, kind: 'import' }; }, /묶음의 해시/], ['해시 있는 네트워크', (d) => { c0(d).origin = { ...ORIGIN, bundleSha256: H('b') }; }, /묶음의 해시/], ['원천이 없음', (d) => { delete c0(d).origin; }, /origin: 값이 없음/],
    ['넘치는 명단', (d) => c0(d).members.push(member(26)), /인원보다 많음/],
    ['중복 uuid', (d) => { c0(d).members[1].uuid = 'u1'; }, /uuid 중복/], ['인원 밖', (d) => { c0(d).rule.size = 24; }, /25~50/], ['권고안 없음', (d) => { c0(d).recommended = false; }, /권고안/],
    ['기록 없는 부족', (d) => c0(d).members.pop(), /부족한 칸/], ['본문이 든 명단', (d) => { c0(d).members[0].persona = '글'; }, /계약에 없는/]],
  panel: [['사실에 섞인 가정', (d) => { d.personas[0].facts.career = '5년'; }, /facts\.career: 계약에 없는/], ['가정에 적은 사실', (d) => { d.personas[0].assumptions[0].field = 'age'; }, /field/], ['가정 표시 누락', (d) => { d.personas[0].assumptions[0].label = ''; }, /가정/]],
  assignments: [['빈 과업', (d) => { d.rows[0].task = ' '; }, /task/], ['사유 없는 미배정', (d) => { d.uncoveredScreens = [{ screen: 'S01', reason: '' }]; }, /reason/]],
  opinions: [
    ['이유 없는 not-found', (d) => { o0(d).verdict = 'not-found'; }, /판정의 이유/],
    ['판정 없이 동결', (d) => { o0(d).verdict = ''; d.frozenSha256 = hashJson(d.opinions); }, /판정이 없는/],
    ['배열이 아닌 의견', (d) => { d.opinions = {}; }, /배열이어야/],
    ['56자', (d) => { o0(d).text = '가'.repeat(56); }, /55자/], ['합성 표시 누락', (d) => { o0(d).synthetic = false; }, /synthetic/], ['한 사람의 의견 2개', (d) => { d.opinions[1].personaId = 'P01'; }, /한 사람의 의견/],
    ['동결 뒤 수정', (d) => { d.frozenSha256 = hashJson(d.opinions); o0(d).text = '다른 말'; }, /동결한 뒤/], ['근거 없음', (d) => { o0(d).evidence.value = ''; }, /근거/]],
  'screen-plan': [
    ['값 없는 이동', (d) => { delete d.screens[0].states[0].steps[0].value; }, /값이 필요함/],
    ['선택자 없는 클릭', (d) => { d.screens[0].states[1].steps[0].selector = ''; }, /선택자/], ['없는 화면의 묶음', (d) => { d.groups[0].screens = ['S09']; }, /없는 화면/], ['중복 상태', (d) => { d.screens[0].states[1].key = 'a'; }, /중복/]],
  coverage: [['이유 없음', (d) => { d.unpressed[0].reason = ''; }, /reason/]],
  elements: [['배치 속성 누락', (d) => { d.styles = [{ ...styles[0] }]; delete d.styles[0].margin; }, /margin/], ['상태 속성 누락', (d) => { delete d.items[0].attrs['aria-expanded']; }, /aria-expanded/],
    ['그대로 적은 비밀번호', (d) => Object.assign(d.items[0].attrs, { type: 'password', value: 'abc' }), /비밀번호/], ['없는 스타일', (d) => { d.items[0].style = 1; }, /순번/], ['다른 상태의 부모', (d) => { d.items[0].dom.parent = 1; d.items[1].state = 'b'; }, /부모/]],
  items: [
    ['화면만 적은 문구의 자리', (d) => { d.items[2].wording[0].at = 'S02'; }, /wording\[0\]\.at: S01:a 형식/],
    ['기록하지 않은 승격', (d) => { d.items[2].display.final = 'visual'; }, /promoted/],
    ['화면과 다른 번호', (d) => { i0(d).screen = 'S02'; }, /항목 번호와 화면/],
    ['의견 없는 항목', (d) => { i0(d).opinions = []; }, /의견이나 관찰/],
    ['전후가 같은 문구', (d) => { d.items[2].wording[0].after = '저장'; }, /같음/], ['화면 글자의 null', (d) => { d.items[2].wording[0].before = null; }, /null/], ['낮춘 유형', (d) => { d.items[0].display.final = 'wording'; }, /낮출 수 없음/],
    ['제안 없음', (d) => { i0(d).fix = []; }, /fix/], ['순환 의존', (d) => { d.items[1].dependsOn = ['S01-1']; }, /순환/], ['문구 없는 문구 항목', (d) => { d.items[2].wording = []; }, /전후 문구가 없음/]],
  copy: [['빈 문구', (d) => { e0(d).text = ''; }, /text/], ['예시 표시에 든 글', (d) => { e0(d).example = '가상 이름'; }, /example/]],
  decisions: [
    ['미달인데 구현', (d) => { below(d).targets = [{ item: 'S01-1', defaultAction: 'implement', holdReason: '' }]; }, /보류여야/],
    ['대상 없는 결정', (d) => { x0(d).targets = []; }, /대상 항목이 없는/],
    ['0.80인데 이력 없음', (d) => { below(d).research = []; }, /조사 이력/], ['0.80인데 미달 표시 없음', (d) => { x0(d).confidence = 0.8; }, /belowThreshold/], ['질문 없는 미달', (d) => { below(d).openQuestion = null; }, /openQuestion/],
    ['없는 선택지로 가는 답', (d) => { below(d).openQuestion.choices[0].leadsTo = 'Z'; }, /없는 선택지/], ['답이 하나인 질문', (d) => below(d).openQuestion.choices.pop(), /2개 이상/], ['없는 권고', (d) => { x0(d).pick = 'Z'; }, /pick/],
    ['이유 없는 보류', (d) => { x0(d).targets[0].defaultAction = 'hold'; }, /holdReason/], ['질문 4개', (d) => { d.decisions = [1, 2, 3, 4].map((n) => ({ ...decision(n, 'implement', []), ask: true })); }, /3개까지/]],
  'change-set': [
    ['자기 의존', (d) => { d.requires = ['S01-1']; }, /자기 자신/],
    ['값 없는 글자 확인', (d) => { d.probes[0].expect = [{ selector: '#a', check: 'text' }]; }, /text 확인/],
    ['조작도 이유도 없음', (d) => { d.probes = []; }, /확인 조작도/], ['바꾼 것이 없는 삽입', (d) => { d.edits = [{ ...edit('a', ''), op: 'insert-after' }]; }, /바뀌는 내용/], ['조작 4개', (d) => { d.probes = [1, 2, 3, 4].map((n) => probe(`p${n}`)); }, /3개까지/], ['바뀌지 않는 편집', (d) => { d.edits[0].text = d.edits[0].find; }, /바뀌는 내용/],
    ['실행할 코드 칸', (d) => { d.script = 'x'; }, /계약에 없는/]],
  'cross-probes': [
    ['번호 없는 probe-added', (d) => { d.candidates[0].probeIds = []; }, /probeIds/],
    ['판정 없는 후보', (d) => { delete d.candidates[0].verdict; }, /verdict/], ['없는 교차 조작', (d) => { d.candidates[0].probeIds = ['X09']; }, /없는 교차 조작/], ['이유 없는 후보', (d) => { d.candidates[0].why = ''; }, /why/]],
  previews: [
    ...['out/a.png', './out/a.png', 'shots/aft/a.png', 'previews/../out/a.png'].map((path) => [`시안의 그림 ${path}`, (d) => { e0(d).preview.file = path; }, /preview\.file: shots\/cur, previews 안의/]),
    ['항목이 둘인 개별 시안', (d) => { e0(d).items = ['S01-1', 'S01-2']; }, /항목 하나와/],
    ['그림이 있는 missing', (d) => Object.assign(e0(d), { status: 'missing', missingReason: 'anchor' }), /그림이 없어야/],
    ['측정값이 있는 missing', (d) => Object.assign(e0(d), { status: 'missing', missingReason: 'anchor', preview: null }), /측정값이 없어야/],
    ['사유가 있는 ready', (d) => { e0(d).missingReason = 'copy'; }, /없는 사유를 적음/],
    ['위로 나간 그림의 시작', (d) => { e0(d).yCss = -1; }, /yCss: 0 이상의 숫자/],
    ['시안 표시 누락', (d) => { e0(d).label = ''; }, /시안/], ['사유 없는 누락', (d) => Object.assign(e0(d), { status: 'missing', preview: null, elements: null }), /사유/], ['연결 없는 combined-only', (d) => Object.assign(e0(d), { status: 'combined-only', preview: null }), /모음 시안 번호/],
    ['없는 모음 시안', (d) => Object.assign(e0(d), { status: 'combined-only', preview: null, linkedPreviewId: 'V002' }), /가리키는 모음 시안/], ['측정값 없는 ready', (d) => { e0(d).elements = null; }, /측정값/], ['오류가 있는 ready', (d) => { e0(d).checks.newConsoleErrors = 1; }, /점검/],
    ['점검 결과가 없는 ready', (d) => { e0(d).checks = null; }, /entries\[0\]: 완성한 시안에 그림, 측정값, 점검 결과 가운데 없는 것/],
    ['처리 없는 충돌', (d) => { d.conflicts[0].resolution = ''; }, /처리가 없음/]],
  'approved-check': [['조합 없음', (d) => { d.combination = null; }, /combination/]],
  manifest: [['모르는 그림 이름표', (d) => { d.images[0].label = '개선 화면'; }, /label/], ['모르는 여는 방법', (d) => { d.opened.method = 'later'; }, /method/]],
  approval: [
    ['답한 사람 없음', (d) => { delete d.answeredBy; }, /answeredBy/], ['사용자의 말 없음', (d) => { d.userText = ' '; }, /userText/],
    ['보인 방법 없음', (d) => { delete d.opened; }, /값이 없음: opened/], ['열지 않은 제시본의 승인', (d) => { d.opened = 'not-tried'; }, /열지 않은 채 승인/],
    ['이유 없는 보완 기록 항목', (d) => { d.approvedItems[0].appliedBy = 'supplement'; }, /이유가 없음/],
    ['중단했는데 승인', (d) => { d.answer = 'stopped'; }, /중단했는데/],
    ['빈 일부 변경', (d) => { d.answer = 'changed'; }, /일부 변경/], ['해시 없는 변경 묶음', (d) => { d.approvedItems[0].changesSha256 = null; }, /해시가 없음/], ['표시 없는 시안 없이 승인', (d) => Object.assign(d.approvedItems[0], { changesSha256: null, appliedBy: 'supplement', requiredReasons: ['no-preview-option'] }), /시안 없이/],
    ['보류한 항목의 승인', (d) => { d.heldByDependency = [{ item: 'S01-1', because: 'S01-2' }]; }, /보류한 항목/], ['승인 목록 누락', (d) => { delete d.approvedItems; }, /값이 없음: approvedItems/], ['확인 1의 승인 항목', (d) => { d.checkpoint = 1; }, /확인 1에는/],
    ['확인 2의 패널 규칙', (d) => { d.approvedPanel = approvedPanel(); }, /확인 2에는/], ['1을 넘는 확신', (d) => Object.assign(d, { answer: 'changed', changes: [{ target: 'D01', from: 'hold', to: 'A', userText: '1번', confidence: 1.2 }] }), /confidence/],
    ['거절한 항목이 든 조합', (d) => { d.approvedItems.pop(); for (const x of d.approvedItems) x.appliedBy = 'combo'; d.approvedCombos = [{ items: ['S01-1', 'S01-2', 'S01-3'], changesSha256: H('combo') }]; }, /조합으로 적용할 승인 항목이 아님: S01-3/],
    ['조합 없는 조합 항목', (d) => { d.approvedItems[0].appliedBy = 'combo'; }, /조합 묶음이 없는 항목: S01-1/],
    ['두 조합에 든 항목', (d) => { for (const x of d.approvedItems) x.appliedBy = 'combo'; d.approvedCombos = [['S01-1', 'S01-2'], ['S01-2', 'S01-3']].map((items) => ({ items, changesSha256: H(items) })); }, /조합에 두 번 든 항목 중복: S01-2/],
    ['승인하지 않은 항목의 시안 없는 승인', (d) => { d.approvedWithoutPreview = ['S01-9']; }, /승인하지 않은 항목: S01-9/]],
  status: [['이유 없는 미해소', (d) => { d.items['S01-1'].status = 'unresolved'; }, /이유/]],
  supplement: [
    ['승인 내용 기록의 선언', (d) => { d.intendedDiffs = [{ selector: '#a', states: ['*'], property: 'x', from: null, to: null, why: 'x' }]; }, /품질 보완 기록에만/],
    ['뺀 승인 내용 기록', (d) => { d.active = false; }, /뺄 수 없음/], ['항목에 쓴 document', (d) => { d.item = 'S01-1'; }, /document/], ['선언하지 않은 배치 변경', (d) => Object.assign(d, record(1, 'S01-1', 'state-work', { edits: [edit('.b{}', '.b{margin-left:300px}')] })), /margin/],
    ['값 없는 색 선언', (d) => Object.assign(d, record(1, 'S01-1', 'width', { intendedDiffs: [{ selector: '#a', states: ['*'], property: 'color', from: null, to: 'red', why: 'x' }] })), /from 과 to/]],
  'after-plan': [['이유 없는 회귀', (d) => { d.states[0].originalReplay = 'regression'; }, /이유/]],
  spec: [
    ['짧은 조각', (d) => { d.states[0].cur.tiles.pop(); }, /합한 높이/],
    ['그림 밖 박스', (d) => { d.states[0].cur.boxes[0].x = 91; }, /밖으로 나간/], ['빈틈 있는 조각', (d) => { d.states[0].cur.tiles[1].yCss = 130; }, /빈틈/], ['시안 그림 사용', (d) => { d.states[0].aft.tiles[0].file = 'previews/img/V001.png'; }, /shots\/aft 안의/],
    ...[['D:', 'run/previews/img/V001.png'].join('/'), './/previews/img/V001.png', 'Previews/img/V001.png', 'shots/cur/S01-a.png', 'shots/aft/../cur/S01-a.png', 'shots/aft/./a.png', 'shots/aft//a.png', 'shots/aft\\a.png', './shots/aft/a.png', 'shots/aft/', 'shots/after/a.png']
      .map((path) => [`개선 화면의 조각 ${path}`, (d) => { d.states[0].aft.tiles[0].file = path; }, /aft\.tiles\[0\]\.file: shots\/aft 안의/]),
    ['현재 화면에 쓴 개선 그림', (d) => { d.states[0].cur.tiles[0].file = 'shots/aft/S01-a.png'; }, /shots\/cur 안의/], ['개선 화면에 쓴 현재 그림', (d) => { d.states[0].aft.tiles[0].file = 'shots/cur-probe/S01-n.png'; }, /shots\/aft 안의/],
    ['이유 없는 개선 화면 누락', (d) => { d.states[0].aft = null; }, /이유/], ['제시본 출처', (d) => { d.states[0].aft.source.file = 'checkpoint-2/draft.html'; }, /source\.file/]],
  'diff-catalog': [['모르는 종류', (d) => { e0(d).kind = 'move'; }, /kind/]],
  'preview-compare': [
    ['순번 없는 원인', (d) => { e0(d).differences[0].cause.seq = null; }, /순번이 없음/],
    ['순번 없는 승인 내용 기록', (d) => Object.assign(e0(d).differences[0], { pair: 'preview-approved', cause: { code: 'approval-record', item: 'S01-1', seq: null, verifiedBy: 'combination-check' } }), /순번이 없음/],
    ['최종 화면의 차이를 다른 항목 탓으로 허용', (d) => Object.assign(e0(d).differences[0], { declared: false, cause: { code: 'other-item', item: 'S01-2', seq: null, verifiedBy: 'combination-check' } }), /approved-final 의 차이를 만들 수 없는 원인/],
    ['승인 조합의 차이를 품질 보완 탓으로 허용', (d) => { e0(d).differences[0].pair = 'preview-approved'; }, /preview-approved 의 차이를 만들 수 없는 원인/],
    ['보고 문장 없음', (d) => { e0(d).reportText = ''; }, /보고할 문장/],
    ['선언하지 않은 허용', (d) => { e0(d).differences[0].declared = false; }, /선언하지 않은/], ['근거 없는 허용', (d) => { e0(d).differences[0].review.evidence = ''; }, /근거 없이/], ['원인 모르는 허용', (d) => Object.assign(e0(d).differences[0].cause, { code: 'unknown', seq: null, verifiedBy: null }), /원인을 확인하지/],
    ['차이가 있는데 match', (d) => { e0(d).verdict = 'match'; }, /expected 여야/], ['실패한 조작인데 expected', (d) => { e0(d).probes[0].passed = false; }, /mismatch 여야/], ['원인 없는 파생', (d) => { e0(d).differences[1].derivedFrom.property = 'borderWidth'; }, /원인 차이가 없는/],
    ['허용하지 않은 원인의 파생만 허용', (d) => { d.sideEffects = [{ ...e0(d).differences.shift(), verdict: 'mismatch', declared: false }]; }, /원인 차이와 판정이나 원인 기록이 다른 파생 차이: S01:a #list y/],
    ['원인과 다른 코드의 파생', (d) => { e0(d).differences[1].cause.code = 'unstable'; }, /판정이나 원인 기록이 다른 파생/],
    ['원인과 다른 순번의 파생', (d) => { e0(d).differences[1].cause.seq = 3; }, /판정이나 원인 기록이 다른 파생/],
    ['파생으로 적은 순서', (d) => { e0(d).differences[1].property = 'order'; }, /파생 차이가 될 수 없음/], ['최대 이동량 누락', (d) => { d.derivedShifts = []; }, /최대 이동량/], ['적지 않은 남은 픽셀', (d) => { d.pixelChecks[0].unexplained = 3; }, /남은 픽셀/]],
  recheck: [['근거 없는 판정', (d) => { d.checks[0].evidence = ''; }, /evidence/]],
  briefing: [
    ['장이 없는 파일', (d) => { d.slides = []; }, /slides: 1개 이상/],
    ...Object.keys(slide('a')).map((k) => [`${k} 가 없는 장`, (d) => { delete d.slides[1][k]; }, new RegExp(`slides\\[1\\]\\.${k}: 2번째 장\\. 값이 없음`)]),
    ...Object.entries(SLIDE_TEXTS).map(([k, [name, max]]) => [`넘치는 ${name}`, (d) => { d.slides[k === 'now' ? 0 : 1][k] = '\u{20BB7}'.repeat(max + 1); }, new RegExp(`${k}: ${k === 'now' ? 1 : 2}번째 장\\. ${name}: ${max + 1}자임\\. ${max}자까지`)]),
    ...['who', 'when', 'head', 'body'].map((k) => [`의견의 장에 빈 ${k}`, (d) => { d.slides[1][k] = ' '; }, new RegExp(`${k}: 2번째 장\\. ${SLIDE_TEXTS[k][0]}: 비었음`)]),
    ...['now', 'head', 'body'].map((k) => [`의견 없는 장에 빈 ${k}`, (d) => { d.slides[0][k] = ''; }, new RegExp(`${k}: 1번째 장\\. ${SLIDE_TEXTS[k][0]}: 비었음`)]),
    ['의견의 장에 적은 지금 화면', (d) => { d.slides[1].now = '단추만 있음'; }, /now: 2번째 장\. 지금 화면: 의견이 있는 장에서는 비움/],
    ...['who', 'when'].map((k) => [`의견 없는 장에 적은 ${k}`, (d) => { d.slides[3][k] = '사무원'; }, new RegExp(`${k}: 4번째 장\\. ${SLIDE_TEXTS[k][0]}: 의견이 없는 장에서는 비움`)]),
    ...[...'\u2192\u00b7\u2026\u2605\u2014!', '\u{1F600}'].map((c) => [`쓰지 않는 글자 ${c}`, (d) => { d.slides[0].body = `가${c}나`; }, new RegExp(`body: 1번째 장\\. 설명: 쓰지 않는 글자 ${c}`)]),
    ['배열이 아닌 상자', (d) => { d.slides[1].cur = ['#save']; }, /cur\[0\]: 2번째 장\. 배열/], ['선택자가 없는 상자', (d) => { d.slides[1].aft = [[]]; }, /aft\[0\]: 2번째 장\. 1개 이상/],
    ['모르는 aftBy', (d) => { d.slides[0].aftBy = 'x'; }, /aftBy: 1번째 장/], ['선택자 없는 클릭', (d) => { d.slides[0].curSteps = [{ do: 'click' }]; }, /curSteps\[0\]: 1번째 장\. click/], ['장의 모르는 칸', (d) => { d.slides[0].note = ''; }, /note: 1번째 장\. 계약에 없는/]],
  'briefing-shots': [
    ['다른 폴더의 그림', (d) => { d.shots[0].file = 'shots/cur/S01-a.webp'; }, /file/], ['입력 해시와 다른 파일 이름', (d) => { d.shots[0].input = H('other'); }, /파일 이름이 입력 해시와 다름/], ['모르는 이름', (d) => { d.shots[0].name = 'S01-a'; }, /name/],
    ['값이 셋인 상자', (d) => { d.shots[0].boxes['#save'].pop(); }, /boxes\.#save/], ['높이가 없는 그림', (d) => { d.shots[0].height = 0; }, /height/], ['폭이 없는 그림', (d) => { delete d.shots[0].width; }, /width/], ['배율이 없는 그림', (d) => { delete d.shots[0].dpr; }, /dpr/], ['문서의 해시 없음', (d) => { delete d.source.aft; }, /source\.aft/]],
};

test('every contract has a passing document and a failing change', () => {
  assert.deepEqual(Object.keys(FAILS).sort(), Object.keys(CONTRACTS).sort());
  assert.throws(() => validate('nothing', {}), /모르는 계약/);
});
const approvedPanel = () => { const { rule, seed, sha, origin } = sample()['panel-candidates.json'].candidates[0]; return { rule, seed, sha, origin }; };
const pathOf = { approval: 'approval-2.json', decisions: 'decisions-2.json' };
for (const [kind, cases] of Object.entries(FAILS)) {
  const good = () => (kind === 'source' ? structuredClone(SOURCE) : structuredClone(sample()[pathOf[kind] ?? Object.keys(sample()).find((p) => kindOf(p) === kind)]));
  test(`${kind}: the sample passes`, () => assert.deepEqual(validate(kind, good()), []));
  const repeats = (REPEATED[kind] ?? []).map(([what, change]) => [`중복된 ${what}`, change, new RegExp(`: ${what} 중복: `)]);
  for (const [name, change, expected] of [...cases, ...repeats, ['판 번호 없음', (d) => { delete d.schemaVersion; }, /schemaVersion/], ['모르는 항목', (d) => { d.extra = 1; }, /extra: 계약에 없는/]]) {
    test(`${kind}: ${name} fails`, () => { const d = good(); change(d); assert.match(validate(kind, d).join('\n'), expected); });
  }
  test(`${kind}: a value that is not an object fails without throwing`, () => { for (const v of [null, [], 'x', undefined]) assert.equal(validate(kind, v).length, 1); });
}
test('more documents that pass', () => {
  const d = sample()['decisions-2.json'];
  below(d);
  assert.deepEqual(validate('decisions', d), []);
  assert.deepEqual(validate('decisions', { ...d, decisions: [{ ...decision(1, 'implement', []), confidence: 0.81 }] }), []);
  d.decisions[0].options[1].keep = true;
  assert.deepEqual(validate('decisions', d), []);
  assert.deepEqual(validate('approval', { ...approval(1), answer: 'changed', changes: [{ target: 'D01', from: '30명', to: '50명', userText: '50명', confidence: 0.9, confidenceWhy: '직접 답함' }], approvedPanel: approvedPanel() }), []);
  assert.match(validate('approval', { ...approval(1), approvedPanel: { ...approvedPanel(), sha: 'main' } }).join(), /approvedPanel\.sha/);
  const run = sample()['run.json'];
  run.checkpoints[0].presentedSha256 = H('shown');
  assert.deepEqual(validate('run', run), []);
  run.checkpoints[0].presentedSha256 = 'shown';
  assert.match(validate('run', run).join(), /presentedSha256: sha256/);
  const e = elementsOf('current');
  Object.assign(e.items[0].attrs, { type: 'password', value: `sha256:${H('x')}` });
  assert.deepEqual(validate('elements', e), []);
  const o = sample()['opinions.json'];
  o.opinions[0].text = '가'.repeat(55);
  o.frozenSha256 = hashJson(o.opinions);
  assert.deepEqual(validate('opinions', o), []);
  const copied = sample()['copy.json'];
  copied.entries[0].example = true;
  assert.deepEqual(validate('copy', copied), []);
  assert.deepEqual(validate('manifest', { ...sample()['checkpoint-2/manifest.json'], opened: { method: 'not-tried', ok: false } }), []);
  const spec = sample()['spec/S01.json'];
  spec.states[0].cur.tiles[0].file = 'shots/cur-probe/S01-n.png';
  assert.deepEqual(validate('spec', spec), []);
  const layout = record(1, 'S01-1', 'width', { edits: [edit('.b{}', '.b{margin-left:3px}')], intendedDiffs: [{ selector: '.b', states: ['S01:a'], property: 'margin', from: '0px', to: '3px', why: '간격' }] });
  assert.deepEqual(validate('supplement', layout), []);
});
test('layoutProps names only the layout declarations an edit changes', () => {
  assert.deepEqual(layoutProps(edit('.a{margin:0;color:red}', '.a{margin:0;color:blue}')), []);
  assert.deepEqual(layoutProps(edit('.a{row-gap:1px}', '.a{row-gap:2px;top:1px}')), ['gap', 'inset']);
  assert.deepEqual(layoutProps(edit('<p>', '<p style="text-align:center">', 'template')), ['textAlign']);
  assert.deepEqual(layoutProps(edit('a()', 'a();b.style.display = "none"', 'logic')), ['display']);
  assert.deepEqual(layoutProps(edit('a()', 'a({ order: 1 })', 'logic')), []);
});
for (const [name, text, layer, expected] of [
  ['class 이름과 :focus-visible', '.flex:focus-visible{outline:2px solid}', 'css', []], ['class 이름과 :hover', '.top:hover{color:red}', 'css', []], ['id 이름과 잘린 선택자', '#top:hover,', 'css', []],
  ['주석', '/* margin: note */', 'css', []], ['사용자 속성', '.a{--gap:3px}', 'css', []], ['선택자 뒤의 선언', '.flex:hover{color:red;top:1px}', 'css', ['inset']], ['끝을 자른 선언', 'margin:3px', 'css', ['margin']],
  ['place-content', '.a{place-content:center}', 'css', ['justifyContent']], ['place-items', '.a{place-items:center}', 'css', ['alignItems']], ['place-self', '.a{place-self:end}', 'css', ['alignSelf']],
  ['<style>', '<style>.a{margin-left:300px}</style>', 'html', ['margin']], ['색만 있는 <style>', '<style>.flex:hover{color:red}</style>', 'html', []], ['본문의 글', '<p>order: 1</p>', 'html', []],
  ['따옴표 없는 style', '<p style=margin:300px>', 'html', ['margin']], ['따옴표를 숨긴 style', 'h("<p style=\\"margin:3px\\">")', 'logic', ['margin']], ['값이 식인 style', '<p style="margin:${m}px">', 'template', ['margin']],
  ['setProperty', 'b.style.setProperty("margin-left","300px")', 'logic', ['margin']], ['색만 바꾸는 setProperty', 'b.style.setProperty("color","red")', 'logic', []],
  ['cssText', 'b.style.cssText="margin:3px"', 'logic', ['margin']], ['cssText 덧붙임', "b.style.cssText += ';top:3px'", 'logic', ['inset']], ['setAttribute', "b.setAttribute('style', 'gap:3px')", 'logic', ['gap']],
  ['JSX style', '<p style={{ color: "red", marginLeft: 3 }}>', 'template', ['margin']], ['Object.assign', 'Object.assign(b.style, { textAlign: "center" })', 'logic', ['textAlign']],
]) test(`layoutProps: ${name} gives [${expected}]`, () => assert.deepEqual(layoutProps(edit('x', `x ${text}`, layer)), expected));

// ---------- between contracts ----------

test('the sample run passes every rule', () => assert.deepEqual(checkDocs(load(sample()), { complete: true }), []));

const P = 'previews.json', D2 = 'decisions-2.json', A2 = 'approval-2.json', CMP = 'preview-compare.json', R2 = 'modify/supplements/2-S01-1.json';
const UNDECLARED = /원인 기록이 선언하지 않은 차이를 declared 로 적음: 2 #save padding/;
/** Adds a parent with one child for each text. */
const family = (f, texts) => { const { items } = f['elements.json'], n = items.push(element('#bar', '')) - 1; for (const [i, t] of texts.entries()) items.push(element(`#bar > :nth-child(${i + 1})`, t, { dom: { id: null, tag: 'span', classes: [], parent: n } })); };
/** Adds S01-4, held because its preview could not be made. */
const heldItem = (f) => {
  f['items.json'].items.push(item(4, 'visual'));
  f[D2].decisions.push({ ...decision(4, 'hold', []), targets: [{ item: 'S01-4', defaultAction: 'hold', holdReason: 'no-preview' }] });
  f[P].entries.push(preview('V004', 'single', ['S01-4'], { status: 'missing', missingReason: 'unstable', preview: null, elements: null, checks: null }));
  f['previews/changes/g1/S01-4-A.json'] = changeSet(4, [edit('d', 'e')]);
};
const approvedHeld = () => ({ item: 'S01-4', option: 'A', changesSha256: H(4), appliedBy: 'change-set', previewId: null, requiredReasons: [] });
const changed = (f, target) => Object.assign(f[A2], { answer: 'changed', sameAsRecommended: false, changes: [{ target, from: '', to: '', userText: `${target} 변경` }] });
const combo = (f) => {
  for (const x of f[A2].approvedItems.slice(0, 2)) x.appliedBy = 'combo';
  f[A2].approvedCombos = [{ items: ['S01-1', 'S01-2'], changesSha256: H('combo') }];
  f['previews/changes/combo/S01-1-S01-2.json'] = { ...changeSet(1, [edit('f', 'g')]), items: [{ item: 'S01-1', option: 'A' }, { item: 'S01-2', option: 'A' }] };
};
const incompatible = (f) => { x0(f[D2]).options[0].incompatibleWith = [{ item: 'S01-2', option: 'A' }]; };
/** Turns the recommendation for an item into a hold and takes it out of the recommended set. */
const hold = (f, n) => {
  Object.assign(f[D2].decisions[n - 1].targets[0], { defaultAction: 'hold', holdReason: 'conflict' });
  f[P].combination.items = f[P].combination.items.filter((x) => x.item !== `S01-${n}`);
  f[P].entries[2].items = f[P].entries[2].items.filter((id) => id !== `S01-${n}`);
};
const byDocument = (verdict) => difference({ pair: 'preview-approved', property: 'color', before: 'gray', after: 'black', verdict, declared: false, cause: { code: 'approval-record', item: 'DOC', seq: 1, verifiedBy: 'combination-check' } });
/** A difference in an area that changes by itself, and the area as the capture of one page recorded it. */
const shaky = (f, more = {}) => f[CMP].sideEffects.push(difference({ selector: '#clock', property: 'margin', before: '0px', after: '300px', declared: false, cause: { code: 'unstable', item: null, seq: null, verifiedBy: 'unstable-area' }, review: { accepted: false, evidence: '', reviewer: '' }, ...more }));
const area = (f, path, state = 'a') => f[path].unstable.push({ screen: 'S01', state, rect: { x: 0, y: 0, w: 9, h: 9 }, reason: '시계' });
const APPROVED_ELEMENTS = 'modify/approved-elements.json', FINAL_ELEMENTS = 'shots/aft/elements.json';
const shift = { screen: 'S01', state: 'a', probe: null, cause: { selector: '#save', property: 'padding' }, maxPx: 2 };
const SET1 = 'previews/changes/g1/S01-1-A.json';
/** The quality record of S01-1 changes what shows on focus. */
const focusRecord = (f) => { f[R2].edits = [edit('.b:focus{outline:none}', '.b:focus{outline:2px solid blue}')]; };
const reject = (f, n) => { changed(f, `D0${n}`); f[A2].approvedItems = f[A2].approvedItems.filter((x) => x.item !== `S01-${n}`); };
/** Screen S02 shows the button too, with another text. The wording of item 3 names it there with `at`. */
const elsewhere = (f, at = 'S02:a', before = '전체 저장') => {
  const { screens } = f['screen-plan.json'];
  screens.push({ ...structuredClone(screens[0]), id: 'S02', states: [structuredClone(screens[0].states[0])] });
  f['assignments.json'].uncoveredScreens = [{ screen: 'S02', reason: '인원 부족' }];
  f['elements.json'].items.push(element('#all', '전체 저장', { screen: 'S02' }));
  for (const p of [f[P], f['modify/approved-check.json']]) p.combination.statesChecked += 1;
  f['items.json'].items[2].wording.push({ selector: '#all', objectLabel: '전체 저장 단추', kind: 'text', before, after: '모두 저장', ...(at && { at }) });
};
const proof = (f, value, more = {}) => Object.assign(o0(f['opinions.json']), { evidence: { kind: 'element', value }, ...more });
const CROSS = [
  ['다른 화면의 문구에 자리가 없음', (f) => elsewhere(f, null), /문구 요소가 화면에 없음: #all\. 다른 화면의 문구면 at 에/],
  ['다른 화면의 문구의 before 가 다름', (f) => elsewhere(f, 'S02:a', '저장'), /S01-3 의 before 가 화면의 값과 다름: #all/],
  ['at 의 상태에 그 요소가 없음', (f) => elsewhere(f, 'S01:a'), /문구 요소가 화면에 없음: #all\(S01:a\)/],
  ['at 의 화면 상태가 없음', (f) => elsewhere(f, 'S02:z'), /문구가 있는 화면 상태가 없음: S02:z/],
  ['판정 전에 설명으로 적은 근거 요소', (f) => proof(f, '단추가 작고 흐림', { verdict: '' }), /O01 이 근거로 든 요소가 화면에 없음: 단추가 작고 흐림\. .*value 에 agents\/screens\/S01\.json 의 selector 를 글자 그대로/],
  ['문제 없음 의견에 설명으로 적은 근거 요소', (f) => proof(f, '단추가 잘 보임', { verdict: '', stance: 'no-issue' }), /O01 이 근거로 든 요소가 화면에 없음: 단추가 잘 보임/],
  ['기록한 영역이 없는 흔들림', (f) => shaky(f), /흔들리는 영역의 기록이 없는데 허용함: S01:a #clock margin/],
  ['다른 상태에만 기록한 흔들림', (f) => { shaky(f); area(f, FINAL_ELEMENTS, 'b'); }, /흔들리는 영역의 기록이 없는데/],
  ['이 짝이 아닌 화면에만 기록한 흔들림', (f) => { shaky(f, { pair: 'preview-approved' }); area(f, FINAL_ELEMENTS); }, /흔들리는 영역의 기록이 없는데/],
  ['뺀 기록이 원인인 차이', (f) => { f[R2].active = false; f[CMP].removedRecords = [{ seq: 2, item: 'S01-1', reason: 'accessibility', why: '회귀 없음' }]; }, /뺀 보완 기록을 원인으로 적음: 2 #save padding/],
  ...[
    ['최종 비교의 차이', (f, p) => f[CMP].sideEffects.push(difference(p)), CMP], ['이동량', (f, p) => f[CMP].derivedShifts.push({ ...shift, ...p }), CMP],
    ['픽셀 점검', (f, { probe: _, ...p }) => f[CMP].pixelChecks.push({ ...p, changedShare: 0, excludedShare: 0, unexplained: 0 }), CMP], ['비교하지 못한 자리', (f, p) => f[CMP].skipped.push({ ...p, reason: 'limit' }), CMP],
    ['측정한 요소', (f, p) => f['elements.json'].items.push(element('#x', '', p)), 'elements.json'], ['흔들리는 영역', (f, { probe: _, ...p }) => f[FINAL_ELEMENTS].unstable.push({ ...p, rect: { x: 0, y: 0, w: 1, h: 1 }, reason: '시계' }), FINAL_ELEMENTS],
    ['충돌', (f, p) => Object.assign(f[P].conflicts[0].foundIn, p), P], ['승인 조합의 충돌', (f, p) => f['modify/approved-check.json'].conflicts.push({ ...conflict, foundIn: { set: 'approved', ...p } }), 'modify/approved-check.json'],
  ].flatMap(([what, put, path]) => [
    [`없는 화면의 ${what}`, (f) => put(f, { screen: 'S99', state: 'a', probe: null }), new RegExp(`없는 화면 상태: S99:a\\(${path}\\)`)],
    ...(/픽셀|영역/.test(what) ? [] : [[`없는 조작의 ${what}`, (f) => put(f, { screen: 'S01', state: 'a', probe: 'NOPE' }), new RegExp(`없는 확인 조작: NOPE\\(${path}\\)`)]]),
  ]),
  ['없는 조작의 시안', (f) => { f[P].entries[0].probe = 'NOPE'; }, /없는 확인 조작: NOPE\(previews\.json\)/],
  ['없는 조작의 비교 결과', (f) => { f[CMP].entries[0].probes[0].id = 'NOPE'; }, /없는 확인 조작: NOPE\(preview-compare\.json\)/],
  ['없는 조작을 바꾼 보완 기록', (f) => { f[R2].probeChanges = [{ id: 'NOPE', expect: [], why: '문구' }]; }, /없는 확인 조작: NOPE\(modify\/supplements/],
  ['없는 번호로 채운 미재생 조작', (f) => Object.assign(f[P].combination, { probesChecked: 3, probesSkipped: [{ id: 'NOPE', reason: 'limit' }] }), /확인 조작의 기록이 모자람: previews\.json[^]*없는 확인 조작: NOPE|없는 확인 조작: NOPE[^]*확인 조작의 기록이 모자람: previews\.json/],
  ['같은 번호의 페르소나', (f) => { f['panel.json'].personas[1].id = 'P01'; }, /페르소나 번호 중복: P01/],
  ['같은 사람의 두 번호', (f) => { f['panel.json'].personas[1].uuid = 'u1'; }, /페르소나 uuid 중복: u1/],
  ['배정하지 않은 페르소나', (f) => f['assignments.json'].rows.pop(), /배정하지 않은 페르소나: P02/],
  ['사유 없는 미배정 화면', (f) => { const p = f['screen-plan.json'].screens; p.push({ ...p[0], id: 'S02' }); }, /배정도 사유도 없는 화면: S02/],
  ['의견이 없는 페르소나', (f) => f['opinions.json'].opinions.pop(), /의견이 없는 페르소나: P02/],
  ['shotRef 만 다른 상태인 의견', (f) => { o0(f['opinions.json']).shotRef = 'S01:z'; }, /O01 의 shotRef 가 screen, state 와 다름: S01:z\. S01:a 로 적음/],
  ['없는 상태의 의견', (f) => { o0(f['opinions.json']).state = 'z'; }, /O01 의 화면 상태가 없음/],
  ['화면에 없는 인용', (f) => { o0(f['opinions.json']).evidence.value = '없는 문구'; }, /인용한 문구가 화면에 없음/],
  ['화면에 없는 요소', (f) => { o0(f['opinions.json']).selector = '#none'; }, /confirmed/],
  ['없는 의견을 든 항목', (f) => { i0(f['items.json']).opinions = ['O09']; }, /의견이 없음: O09/],
  ['없는 관찰을 든 항목', (f) => { i0(f['items.json']).userObservations = ['U09']; }, /관찰이 없음: U09/],
  ['없는 의존 항목', (f) => { i0(f['items.json']).dependsOn = ['S01-9']; }, /의존 항목이 없음/],
  ['화면과 다른 before', (f) => { f['elements.json'].items[0].text = '저장하기'; }, /before 가 화면의 값과 다름/],
  ['결정에 없는 항목', (f) => { i0(f['items.json']).decisionId = 'D02'; }, /대상에 없음/],
  ['보류한 대상에 의존하는 구현', (f) => Object.assign(f[D2].decisions[1].targets[0], { defaultAction: 'hold', holdReason: 'conflict' }), /의존 대상 S01-2/],
  ['없는 선택지와 배타', (f) => { x0(f[D2]).options[0].incompatibleWith = [{ item: 'S01-2', option: 'Z' }]; }, /함께 쓸 수 없다고/],
  ['함께 쓸 수 없는 선택지의 권고', (f) => { incompatible(f); delete f[A2]; }, /함께 쓸 수 없는 선택지를 권고함: S01-1 A, S01-2 A/],
  ['함께 쓸 수 없는 선택지의 승인', (f) => { incompatible(f); hold(f, 1); changed(f, 'D01'); }, /함께 쓸 수 없는 선택지를 승인함: S01-1 A, S01-2 A/],
  ['화면 요소를 바꾼 문서 제목용 기록의 허용', (f) => { f[CMP].sideEffects.push(byDocument('expected')); }, /문서 제목용 기록이 화면 요소를 바꿨는데 허용함: 1 #save color/],
  ['없는 뷰포트', (f) => { f['screen-plan.json'].screens[0].viewport = 'wide'; }, /뷰포트가 없음/],
  ['다른 기준 문서의 묶음', (f) => { f['previews/changes/g1/S01-1-A.json'].baseSha256 = H('old'); }, /기준 문서의 해시/],
  ['합의하지 않은 문구', (f) => { f['copy.json'].entries = []; }, /copy.json 에 없는 문구: C01/],
  ['없는 상태에서 시작하는 조작', (f) => { f['previews/changes/g1/S01-1-A.json'].probes[0].from.state = 'z'; }, /없는 화면 상태: S01:z/],
  ['마우스 조작 없는 :hover', (f) => { f['previews/changes/g1/S01-3-A.json'].edits = [edit('b', '.b:hover{color:red}')]; }, /:hover 편집에 hover/],
  ['키 조작 없는 :focus', (f) => { const c = f['previews/changes/g1/S01-3-A.json']; c.edits = [edit('b', '.b:focus-visible{color:red}')]; c.probes[0].steps = []; }, /:focus 편집에 press/],
  ['키 조작 없이 바꾼 :focus 규칙', (f) => { const c = f['previews/changes/g1/S01-3-A.json']; c.edits = [edit('.b:focus{outline:none}', '.b:focus{outline:2px solid blue}')]; c.probes[0].steps = []; }, /:focus 편집에 press/],
  ['마우스 조작 없이 바꾼 :hover 규칙', (f) => { f['previews/changes/g1/S01-3-A.json'].edits = [edit('.b:hover{color:red}', '.b:hover{color:blue}')]; }, /:hover 편집에 hover/],
  ['마우스 조작 없이 지운 :hover 규칙', (f) => { f['previews/changes/g1/S01-3-A.json'].edits = [edit('.a{}.b:hover{color:red}', '.a{}')]; }, /:hover 편집에 hover/],
  ['조작 없이 보완 기록이 바꾼 :hover 규칙', (f) => { f[R2].edits = [edit('.b:hover{color:red}', '.b:hover{color:blue}')]; }, /:hover 편집에 hover 확인 조작이 없음: modify/],
  ['거절한 항목이 든 교차 조작만 있는 보완 기록의 :focus', (f) => { focusRecord(f); f[SET1].probes[0].steps = []; reject(f, 2); }, /:focus 편집에 press 확인 조작이 없음: modify/],
  ['승인하지 않은 선택지의 묶음에만 있는 키 조작', (f) => { focusRecord(f); f['previews/cross-probes.json'].probes[0].steps = []; f[SET1].items[0].option = 'B'; }, /:focus 편집에 press 확인 조작이 없음: modify/],
  ['다른 항목의 묶음에만 있는 키 조작', (f) => { focusRecord(f); f['previews/cross-probes.json'].probes[0].steps = []; f[SET1].probes[0].steps = []; }, /:focus 편집에 press 확인 조작이 없음: modify/],
  ['보이지 않는 글자의 인용', (f) => { f['elements.json'].items.push(element('#dlg', '숨은 안내', { visible: false })); o0(f['opinions.json']).evidence.value = '숨은 안내'; }, /O01 이 인용한 문구/],
  ['보이지 않는 요소의 의견', (f) => { f['elements.json'].items.push(element('#dlg', '숨은 안내', { visible: false })); o0(f['opinions.json']).selector = '#dlg'; }, /O01 의 요소가 화면에 없는데/],
  ['두 단추에 걸친 인용', (f) => { o0(f['opinions.json']).evidence.value = '장목록'; }, /O01 이 인용한 문구/],
  ['부모가 같은 두 단추의 낱말 중간에 걸친 인용', (f) => { family(f, ['저장', '목록 보기']); o0(f['opinions.json']).evidence.value = '장목록'; }, /O01 이 인용한 문구/],
  ['부모가 다른 요소에 걸친 인용', (f) => { family(f, ['저장', '목록 보기']); f['elements.json'].items.at(-1).dom.parent = null; o0(f['opinions.json']).evidence.value = '저장목록'; }, /O01 이 인용한 문구/],
  ['권고대로 승인에 든 보류 항목', (f) => { heldItem(f); f[A2].sameAsRecommended = false; f[A2].approvedItems.push(approvedHeld()); }, /권고대로 승인했는데 승인 목록이 기본 처리와 다름: S01-4/],
  ['권고대로 승인에서 빠진 구현 항목', (f) => { f[A2].approvedItems.pop(); f[A2].sameAsRecommended = false; }, /권고대로 승인했는데 승인 목록이 기본 처리와 다름: S01-3/],
  ['권고대로 승인의 다른 선택지', (f) => { f[A2].approvedItems[2].option = 'B'; }, /권고대로 승인했는데 승인 목록이 기본 처리와 다름: S01-3/],
  ['권고와 다른데 같다고 적은 승인', (f) => { f[A2].approvedItems.pop(); }, /sameAsRecommended/],
  ['권고와 같은데 다르다고 적은 승인', (f) => { f[A2].sameAsRecommended = false; }, /sameAsRecommended/],
  ['답에 없는 거절', (f) => { changed(f, 'S01-2'); f[A2].approvedItems.pop(); }, /답에 근거가 없음: S01-3/],
  ['지목하지 않은 보류 항목의 승인', (f) => { heldItem(f); changed(f, 'S01-3'); f[A2].approvedItems.push(approvedHeld()); }, /답에 근거가 없음: S01-4/],
  ['지목해 승인했는데 시안이 없다는 표시가 없음', (f) => { heldItem(f); changed(f, 'S01-4'); f[A2].approvedItems.push(approvedHeld()); }, /시안 없이 승인한 표시가 없음: S01-4/],
  ['시안을 만들지 않은 대안의 승인', (f) => { changed(f, 'D02'); f[A2].approvedItems[1].option = 'B'; }, /시안 없이 승인한 표시가 없음: S01-2/],
  ['변경 묶음 파일이 없는 승인', (f) => { delete f['previews/changes/g1/S01-1-A.json']; }, /승인한 항목의 변경 묶음 파일이 없음: S01-1 A/],
  ['조합 묶음 파일이 없는 승인', (f) => { combo(f); delete f['previews/changes/combo/S01-1-S01-2.json']; }, /승인한 조합의 변경 묶음 파일이 없음: S01-1, S01-2/],
  ['품질 보완을 승인 내용 기록으로 적은 원인', (f) => { const d = f[CMP].entries[0].differences[0]; f[CMP].entries[0].differences.pop(); Object.assign(d, { pair: 'preview-approved', declared: false }); d.cause = { code: 'approval-record', item: 'S01-1', seq: 2, verifiedBy: 'combination-check' }; }, /원인 기록의 부류와 원인 코드가 다름: 2/],
  ['승인 내용 기록을 품질 보완으로 적은 원인', (f) => { for (const d of f[CMP].entries[0].differences) d.cause.seq = 1; }, /원인 기록의 부류와 원인 코드가 다름: 1/],
  ['선언이 없는 기록', (f) => { f[R2].intendedDiffs = []; }, UNDECLARED],
  ...[['속성', { property: 'opacity' }], ['요소', { selector: '#list' }], ['상태', { states: ['S01:b'] }], ['바꾼 값', { to: 'red' }], ['원래 값', { from: 'red' }]]
    .map(([what, more]) => [`다른 ${what} 의 선언`, (f) => Object.assign(f[R2].intendedDiffs[0], more), UNDECLARED]),
  ['없는 시안을 가리키는 결정', (f) => { x0(f[D2]).options[0].previewIds = ['V009']; }, /시안이 없음: V009/],
  ['시안도 사유도 없는 항목', (f) => { f[P].entries.splice(0, 1); x0(f[D2]).options[0].previewIds = []; f[A2].approvedItems[0].previewId = null; f[CMP].entries[0].previewId = null; }, /시안도 없는 사유도 없는 항목: S01-1/],
  ['시안이 없는데 구현', (f) => Object.assign(f[P].entries[0], { status: 'missing', missingReason: 'anchor', preview: null, elements: null }), /보류가 아닌 항목: S01-1/],
  ['항목이 빠진 모음 시안', (f) => { f[P].entries[2].items = ['S01-1', 'S01-2']; }, /구현할 항목과 다름: V003/],
  ['표시 없이 빠진 모음 시안', (f) => f[P].entries.pop(), /권고가 둘 이상인데/],
  ['기록 없는 미재생 상태', (f) => { f[P].combination.statesChecked = 1; }, /전체 상태와 다름/],
  ['기록 없는 미재생 조작', (f) => { f[P].combination.probesChecked = 3; }, /확인 조작의 기록이 모자람/],
  ['점검 없는 제시본', (f) => { f[P].combination = null; }, /제시본이 있음/],
  ['단독 측정값 없는 combined-only', (f) => Object.assign(f[P].entries[0], { status: 'combined-only', linkedPreviewId: 'V003', preview: null }), /단독 측정값이 없음: S01-1/],
  ['바뀐 측정값', (f) => { f[P].entries[0].elements.sha256 = H('other'); }, /측정값이 없거나 바뀜/],
  ['다른 제시 해시', (f) => { f[A2].presentedSha256 = H('other'); }, /제시 해시가 다름/],
  ['기록 없는 보완 항목', (f) => Object.assign(f[A2].approvedItems[1], { appliedBy: 'supplement', requiredReasons: ['user-instruction'] }), /S01-2 에 필요한 승인 내용 기록이 없음/],
  ['뒤에 놓인 승인 내용 기록', (f) => { f['modify/supplements/3-DOC.json'] = record(3, 'DOC', 'document'); }, /품질 보완 기록보다 뒤/],
  ['승인하지 않은 항목의 기록', (f) => { f[A2].approvedItems.shift(); }, /승인하지 않은 항목의 보완 기록/],
  ['거절했는데 승인 목록에 있음', (f) => { f['status.json'].items['S01-1'].status = 'rejected'; }, /거절하거나 보류한/],
  ['다시 확인한 없는 항목', (f) => { f['recheck.json'].checks[0].item = 'S01-9'; }, /없는 항목: S01-9\(recheck.json\)/],
  ['목록에 없는 기존 상태', (f) => { f['after-plan.json'].states[0].key = 'z'; }, /origin/],
  ['보고하지 않은 뺀 기록', (f) => { f[R2].active = false; }, /removedRecords/],
  ['자기 기록을 인정한 작성자', (f) => { f[R2].author = 'reviewer'; }, /스스로 인정/],
  ['수정 전 개선본의 캡처', (f) => { f[CMP].modifySha256 = H('new'); }, /다른 문서의 캡처/],
  ['배정표의 모르는 페르소나', (f) => { f['assignments.json'].rows.push({ personaId: 'P09', screen: 'S01', task: '저장' }); }, /배정표에 없는 페르소나: P09/],
  ['배정표의 없는 화면', (f) => { f['assignments.json'].uncoveredScreens = [{ screen: 'S09', reason: '시간' }]; }, /배정표에 없는 화면: S09/],
  ['모르는 페르소나의 의견', (f) => { o0(f['opinions.json']).personaId = 'P09'; }, /O01 의 페르소나가 없음/],
  ['화면에 없는 근거 요소', (f) => { o0(f['opinions.json']).evidence = { kind: 'element', value: '#none' }; }, /근거로 든 요소/],
  ['없는 상태의 항목', (f) => { i0(f['items.json']).state = 'z'; }, /S01-1 의 화면 상태가 없음/],
  ['없는 요소의 문구', (f) => { f['items.json'].items[2].wording[0].selector = '#none'; }, /문구 요소가 화면에 없음/],
  ['항목 목록에 없는 결정 대상', (f) => f[D2].decisions.push(decision(9, 'none', [])), /결정의 대상 항목이 없음: S01-9/],
  ['없는 항목의 문구', (f) => { f['copy.json'].entries[0].item = 'S01-9'; }, /문구 C01 의 항목이 없음/],
  ['없는 화면의 누르지 않은 요소', (f) => { f['coverage.json'].unpressed[0].screen = 'S09'; }, /누르지 않은 요소의 화면/],
  ['없는 선택지의 묶음', (f) => { f['previews/changes/g1/S01-1-A.json'].items[0].option = 'Z'; }, /없는 항목이나 선택지: S01-1 Z/],
  ['없는 의존 항목의 묶음', (f) => { f['previews/changes/g1/S01-1-A.json'].requires = ['S01-9']; }, /없는 의존 항목: S01-9/],
  ['없는 항목의 교차 조작', (f) => { f['previews/cross-probes.json'].probes[0].items = ['S01-9']; }, /없는 항목: S01-9\(previews\/cross-probes/],
  ['없는 상태의 시안', (f) => { f[P].entries[0].state = 'z'; }, /V001 의 화면 상태가 없음/],
  ['없는 항목을 적은 시안', (f) => { f[P].entries[0].heldItems = ['S01-9']; }, /V001 의 항목이 없음: S01-9/],
  ['없는 항목의 충돌', (f) => { f[P].conflicts[0].items = ['S01-9']; }, /충돌에 적은 항목/],
  ['확정하지 않은 유형', (f) => { i0(f['items.json']).display.final = null; }, /표시 유형을 확정하지/],
  ['보류한 combined-only', (f) => {
    Object.assign(f[P].entries[0], { status: 'combined-only', linkedPreviewId: 'V003', preview: null });
    Object.assign(x0(f[D2]).targets[0], { defaultAction: 'hold', holdReason: 'conflict' });
  }, /구현 대상이 아닌 항목: S01-1/],
  ['권고와 다른 항목의 조합', (f) => f[P].combination.items.pop(), /점검한 조합의 항목/],
  ['권고와 다른 선택지의 조합', (f) => { f[P].combination.items[0].option = 'B'; }, /점검한 조합의 선택지/],
  ['없는 상태의 생략 기록', (f) => { f[P].combination.combinedOmitted = [{ screen: 'S01', state: 'z', reason: 'limit' }]; }, /없는 화면 상태: S01:z\(previews.json/],
  ['의존 대상 없이 승인한 항목', (f) => { f[A2].approvedItems = f[A2].approvedItems.filter((x) => x.item !== 'S01-2'); }, /의존 대상 S01-2 을 승인하지 않았는데 S01-1 을 승인함/],
  ['없는 선택지의 승인', (f) => { f[A2].approvedItems[0].option = 'Z'; }, /승인한 항목이나 선택지/],
  ['없는 시안의 승인', (f) => { f[A2].approvedItems[0].previewId = 'V009'; }, /승인 기록의 시안이 없음/],
  ['순번과 다른 파일 이름', (f) => { f['modify/supplements/5-S01-1.json'] = f[R2]; delete f[R2]; }, /파일 이름과 순번/],
  ['순번 중복', (f) => { f['modify/supplements/2-S01-2.json'] = record(2, 'S01-2', 'width'); }, /순번 중복: 2/],
  ['없는 상태의 최종 캡처', (f) => { f['spec/S01.json'].states[0].key = 'z'; }, /없는 화면 상태: S01:z\(spec/],
  ['없는 시안과의 비교', (f) => { f[CMP].entries[0].previewId = 'V009'; }, /비교한 시안이 없음/],
  ['없는 기록이 원인인 차이', (f) => { delete f[R2]; }, /원인으로 적은 보완 기록이 없음: 2/],
  ['번호가 다른 결정 파일', (f) => { f['decisions-1.json'].checkpoint = 2; f['decisions-1.json'].decisions = f[D2].decisions; }, /파일 이름의 번호/],
];
for (const [name, change, expected] of CROSS) {
  test(`between contracts: ${name} fails`, () => { const f = sample(); change(f); assert.match(checkDocs(load(f)).join('\n'), expected); });
}
const ALLOWED = [
  ['다른 화면의 문구를 at 으로 적음', (f) => elsewhere(f)],
  ['선택자로 적은 근거 요소', (f) => proof(f, '#save', { verdict: '' })],
  ['찾지 못한 의견의 근거 요소', (f) => { proof(f, '인쇄 단추', { verdict: 'not-found', verdictReason: '없는 단추' }); Object.assign(s1(f, 2), { cur: [], aft: [] }); }],
  ['권고안이 유지인 항목은 시안이 없어도 됨', (f) => {
    f['items.json'].items.push(item(4, 'visual'));
    f[D2].decisions.push({ ...decision(4, 'none', []), pick: 'B' });
  }],
  ['시안이 없는 항목은 보류로 둠', (f) => {
    heldItem(f);
  }],
  ['시안이 없는 보류 항목을 지목해 승인하고 표시함', (f) => { heldItem(f); changed(f, 'S01-4'); f[A2].approvedItems.push(approvedHeld()); f[A2].approvedWithoutPreview = ['S01-4']; }],
  ['결정 번호로 답한 거절', (f) => { changed(f, 'D03'); f[A2].approvedItems.pop(); }],
  ['중단한 답은 권고와 비교하지 않음', (f) => { Object.assign(f[A2], { answer: 'stopped', approvedItems: [] }); delete f[R2]; delete f[CMP]; }],
  [':focus 규칙을 바꾸고 키 조작을 적음', (f) => { f['previews/changes/g1/S01-3-A.json'].edits = [edit('.b:focus{outline:none}', '.b:focus{outline:2px solid blue}')]; }],
  ['승인된 묶음의 키 조작으로 확인하는 보완 기록의 :focus', (f) => { focusRecord(f); f['previews/cross-probes.json'].probes[0].steps = []; }],
  ['승인된 항목 사이의 교차 조작으로 확인하는 보완 기록의 :focus', (f) => { focusRecord(f); f[SET1].probes[0].steps = []; }],
  [':hover 규칙이 앞뒤 글로만 들어감', (f) => { f['previews/changes/g1/S01-3-A.json'].edits = [edit('.b:hover{color:red}\n.a{color:red}', '.b:hover{color:red}\n.a{color:blue}/* :hover */')]; }],
  ['부모가 같은 이웃에 걸친 인용', (f) => { family(f, ['저장한 메모', '3', '건 있음']); o0(f['opinions.json']).evidence.value = '메모 3건'; }],
  ['상태와 값을 적은 선언', (f) => { f[R2].intendedDiffs[0].states = ['S01:b', 'S01:a']; }],
  ['확인 조작의 번호로 적은 선언', (f) => {
    f[R2].intendedDiffs[0].states = ['S01-1-P1'];
    for (const d of f[CMP].entries[0].differences) d.probe = 'S01-1-P1';
    f[CMP].derivedShifts[0].probe = 'S01-1-P1';
  }],
  ['값을 비운 위치의 선언', (f) => {
    Object.assign(f[R2].intendedDiffs[0], { property: 'x', from: null, to: null });
    Object.assign(f[CMP].entries[0].differences[0], { property: 'x', before: '1', after: '2' });
    f[CMP].entries[0].differences.pop();
  }],
  ['원인을 좁히지 못한 차이', (f) => { const e = f[CMP].entries[0]; e.verdict = 'mismatch'; for (const d of e.differences) { Object.assign(d, { verdict: 'mismatch', declared: false }); d.cause.code = 'unknown'; } }],
  ['최종 화면에서 기록한 흔들림', (f) => { shaky(f); area(f, FINAL_ELEMENTS); }], ['승인 조합에서 기록한 흔들림', (f) => { shaky(f); area(f, APPROVED_ELEMENTS); }],
  ['시안에서 기록한 흔들림', (f) => { shaky(f, { pair: 'preview-approved' }); area(f, 'previews/elements/V001.json'); }],
  ['허용하지 않은 흔들림은 영역을 묻지 않음', (f) => shaky(f, { verdict: 'mismatch' })],
  ['고치며 더한 상태의 측정과 비교', (f) => {
    f['after-plan.json'].states.push({ screen: 'S01', key: 'new', origin: 'new', aftSteps: [], aftReady: null, reason: '새 창', item: 'S01-1', originalReplay: null });
    f[B1].slides.push(slide('new'));
    f[FINAL_ELEMENTS].items.push(element('#x', '', { state: 'new' }));
    f[CMP].skipped.push({ screen: 'S01', state: 'new', probe: 'X01', reason: '기준 없음' });
  }],
  ['함께 쓸 수 없는 선택지 가운데 하나만 권고하고 승인함', (f) => { incompatible(f); hold(f, 1); f[A2].approvedItems.shift(); delete f[R2]; delete f[CMP]; }],
  ['함께 쓸 수 없는 선택지의 다른 짝', (f) => { x0(f[D2]).options[0].incompatibleWith = [{ item: 'S01-2', option: 'B' }]; }],
  ['문서 제목용 기록이 바꾼 화면 요소를 허용하지 않음', (f) => { f[CMP].sideEffects.push(byDocument('mismatch')); }],
  ['승인 내용 기록이 만든 차이', (f) => {
    const e = f[CMP].entries[0];
    f['modify/supplements/1-S01-1.json'] = record(1, 'S01-1', 'conflict');
    delete f['modify/supplements/1-DOC.json'];
    e.differences = [difference({ pair: 'preview-approved', declared: false, cause: { code: 'approval-record', item: 'S01-1', seq: 1, verifiedBy: 'combination-check' } })];
  }],
  ['상한 때문에 빠진 모음 시안을 표시함', (f) => { f[P].entries.pop(); f[P].combination.combinedOmitted = [{ screen: 'S01', state: 'a', reason: 'limit' }]; }],
  ['재생하지 않은 자리를 모두 적음', (f) => Object.assign(f[P].combination, { statesChecked: 1, statesSkipped: [{ screen: 'S01', state: 'b' }], probesChecked: 3, probesSkipped: [{ id: 'X01', reason: 'limit' }] })],
  ['뺀 기록을 보고함', (f) => {
    f[R2].active = false;
    f[CMP].removedRecords = [{ seq: 2, item: 'S01-1', reason: 'accessibility', why: '회귀 없음' }];
    Object.assign(f[CMP].entries[0], { verdict: 'match', differences: [], reportText: '' }); // compared again without it
    f[CMP].derivedShifts = [];
  }],
  ['승인한 두 항목을 조합으로 적용함', (f) => combo(f)],
  ['의존 대상을 거절하면 의존 항목을 보류함', (f) => {
    changed(f, 'S01-2');
    f[A2].approvedItems = f[A2].approvedItems.filter((x) => x.item === 'S01-3');
    f[A2].heldByDependency = [{ item: 'S01-1', because: 'S01-2' }];
    for (const path of Object.keys(f)) if (path.startsWith('modify/supplements/') && f[path].item !== 'DOC') delete f[path];
    delete f[CMP]; // answered, not compared yet
  }],
  ['구현하지 못한 승인 내용을 미해소로 둠', (f) => {
    Object.assign(f[A2].approvedItems[1], { requiredReasons: ['user-instruction'] });
    f['status.json'].items['S01-2'] = { status: 'unresolved', reason: '위치를 찾지 못함' };
  }],
];
for (const [name, change] of ALLOWED) {
  test(`between contracts: ${name}`, () => { const f = sample(); change(f); assert.deepEqual(checkDocs(load(f)), []); });
}

// ---------- the slides of the briefing ----------

const B1 = 'briefing/S01.json', s1 = (f, n) => f[B1].slides[n - 1], AFTER = 'after-plan.json';
const planned = (f, more) => f[AFTER].states.push({ screen: 'S01', key: 'b', origin: 'existing', aftSteps: [{ do: 'wait', selector: '', value: '' }], aftReady: null, reason: '', item: null, originalReplay: 'ok', ...more });
/** A state that only the improved page has, with its slide as the 5th. */
const addNew = (f, more) => { planned(f, { key: 'n', origin: 'new', reason: '확인 조작 뒤', originalReplay: null }); f[B1].slides.push(slide('n', more)); };
const noImproved = (f) => Object.assign(f['spec/S01.json'].states[0], { aft: null, aftReason: '들어가지 못함' });
const SLIDES = [
  ['없는 상태', (f) => { s1(f, 4).state = 'z'; }, /briefing\/S01\.json 4번째 장: 없는 상태: z/],
  ['없는 의견', (f) => { s1(f, 2).opinion = 'O09'; }, /S01\.json 2번째 장: 없는 의견: O09/],
  ['다른 상태의 의견', (f) => { s1(f, 2).state = 'b'; }, /S01\.json 2번째 장: O01 은 S01:a 를 보고 쓴 의견임/],
  ['없는 항목', (f) => { s1(f, 1).items = ['S01-9']; }, /S01\.json 1번째 장: 없는 항목: S01-9/],
  ['장이 없는 의견', (f) => f[B1].slides.splice(2, 1), /S01\.json: O02 의 장이 0개임/],
  ['장이 둘인 의견', (f) => f[B1].slides.push(spoken('O01')), /S01\.json: O01 의 장이 2개임\(2, 5번째\)/],
  ['장이 없는 상태', (f) => f[B1].slides.pop(), /S01\.json: 장이 없는 상태: b/],
  ['장이 없는 새 상태', (f) => { addNew(f); f[B1].slides.pop(); }, /S01\.json: 장이 없는 상태: n/],
  ['개선 화면의 동작으로 찍은 장이 없는 상태', (f) => planned(f), /S01\.json: aftBy 가 "review" 인 장이 없는 상태: b/],
  ['원래 동작이 안 되는 상태의 장 가운데 aftBy 가 없는 장', (f) => { planned(f, { originalReplay: 'intended-change', reason: '단추를 바꿈' }); s1(f, 4).aftBy = 'review'; f[B1].slides.push(slide('b')); }, /^[^\n]*S01\.json 5번째 장: .*원래 동작으로 들어갈 수 없는 상태임\. aftBy 를 "review" 로 적음$/],
  ['개선 화면만의 동작이 없는 상태의 aftBy', (f) => { s1(f, 4).aftBy = 'review'; }, /S01\.json 4번째 장: .*aftBy 를 비움/],
  ['새 상태의 aftBy', (f) => addNew(f, { aftBy: 'review' }), /S01\.json 5번째 장: .*aftBy 를 비움/],
  ['자리가 없는 의견의 장', (f) => Object.assign(s1(f, 2), { cur: [], aft: [] }), /S01\.json 2번째 장: 의견이 가리킨 자리를 cur 에 적음/],
  ['왼쪽에만 자리가 있는 의견의 장', (f) => { s1(f, 2).aft = []; }, /S01\.json 2번째 장: cur 와 aft 를 함께 적거나 함께 비움/],
  ['오른쪽에만 자리가 있는 장', (f) => { s1(f, 1).aft = [['#save']]; }, /S01\.json 1번째 장: cur 와 aft 를 함께/],
  ...['screen-wide', 'route-mismatch', 'not-found'].map((verdict) => [`${verdict} 의견의 자리`, (f) => Object.assign(f['opinions.json'].opinions[0], { verdict, verdictReason: '화면에 없음' }), /S01\.json 2번째 장: 자리를 정하지 못한 의견임\. cur 와 aft 를 비움/]),
  ['개선 화면이 없는 상태의 오른쪽 자리', noImproved, /S01\.json 2번째 장: 개선 화면이 없는 상태임\. aft 를 비움/],
  ['개선 화면이 없는 상태에서 왼쪽 자리가 없는 의견의 장', (f) => { noImproved(f); for (const n of [2, 3]) s1(f, n).aft = []; s1(f, 3).cur = []; }, /S01\.json 3번째 장: 의견이 가리킨 자리를 cur 에 적음/],
  ['왼쪽에만 자리가 있는 새 상태의 장', (f) => addNew(f, { cur: [['#save']] }), /S01\.json 5번째 장: cur 와 aft 를 함께/],
  ['계획에 없는 화면의 장', (f) => { f['briefing/S09.json'] = { schemaVersion: 1, slides: [slide('a')] }; }, /briefing\/S09\.json: 없는 화면의 장/],
];
for (const [name, change, expected] of SLIDES) {
  test(`briefing: ${name} fails, and without any slide nothing is said`, () => {
    const f = sample();
    change(f);
    assert.match(checkDocs(load(f), { groups: ['briefing'] }).join('\n'), expected);
    for (const path of Object.keys(f)) if (path.startsWith('briefing/')) delete f[path];
    assert.deepEqual(checkDocs(load(f), { groups: ['briefing'] }), []);
  });
}
for (const [name, change] of [
  ['개선 화면의 동작으로 찍은 장', (f) => { planned(f); s1(f, 4).aftBy = 'review'; }],
  ['원래 동작도 되는 상태의 aftBy 가 없는 둘째 장', (f) => { planned(f); s1(f, 4).aftBy = 'review'; f[B1].slides.push(slide('b')); }],
  ['두 쪽에 자리가 있는 의견 없는 장', (f) => Object.assign(s1(f, 1), { cur: [['#save', '#list']], aft: [['#save']] })],
  ['자리를 정하지 못한 의견의 장', (f) => { Object.assign(f['opinions.json'].opinions[0], { verdict: 'not-found', verdictReason: '화면에 없음' }); Object.assign(s1(f, 2), { cur: [], aft: [] }); }],
  ['개선 화면이 없는 상태의 왼쪽 자리', (f) => { noImproved(f); for (const n of [2, 3]) s1(f, n).aft = []; }],
  ['오른쪽에만 자리가 있는 새 상태의 장', (f) => addNew(f, { aft: [['#save']] })], ['자리가 없는 새 상태의 장', (f) => addNew(f)],
  ['상한만큼 쓴 글', (f) => { for (const [k, [, max]] of Object.entries(SLIDE_TEXTS)) s1(f, k === 'now' ? 1 : 2)[k] = '\u{20BB7}'.repeat(max); }],
]) test(`briefing: ${name} passes`, () => { const f = sample(); change(f); assert.deepEqual(checkDocs(load(f)), []); });

/** The values of a document with their holders: [holder, key]. Of a list the first three. */
const valuesOf = (v) => (v && typeof v === 'object' ? Object.keys(v).slice(0, Array.isArray(v) ? 3 : undefined).flatMap((k) => [[v, k], ...valuesOf(v[k])]) : []);
test('no wrong or missing value makes the check throw', () => {
  const docs = load(sample());
  let refused = 0;
  for (const [path, d] of docs) for (const [holder, key] of [[d, 'value'], ...valuesOf(d.value)]) {
    const was = holder[key];
    for (const wrong of [null, undefined, '', 'S99', -1, [], [null], { x: null }]) {
      holder[key] = wrong;
      try { refused += checkDocs(docs, { complete: true }).length > 0; } catch (e) { assert.fail(`${path} ${key} = ${JSON.stringify(wrong)}: ${e.stack}`); }
    }
    holder[key] = was;
  }
  assert.ok(refused > 1000, String(refused));
  assert.deepEqual(checkDocs(docs, { complete: true }), []);
});
test('a file with very many problems and a very long chain of items do not make the check throw', () => {
  const f = sample();
  f['elements.json'].items = Array(20000).fill({});
  assert.ok(checkDocs(load(f)).length > 200000);
  const d = sample()['items.json'], first = d.items[1];
  d.items = Array.from({ length: 6000 }, (_, i) => ({ ...first, id: `S01-${i + 1}`, dependsOn: [`S01-${(i + 1) % 6000 + 1}`] }));
  assert.match(validate('items', d).join('\n'), /순환/);
});
test('a long text without braces is checked quickly, also next to a :hover', () => {
  const long = 'QUJD+/'.repeat(10000), at = performance.now();
  for (const [text, expected] of [[`a ${long}`, []], [`${long}:hover{color:red}${long}`, [/:hover 편집에 hover/]]]) {
    const f = sample();
    f['previews/changes/g1/S01-3-A.json'].edits = [edit('b', text, 'html')];
    const problems = checkDocs(load(f));
    assert.equal(problems.length, expected.length, problems.join('\n'));
    expected.forEach((re, i) => assert.match(problems[i], re));
  }
  assert.ok(performance.now() - at < 3000, `${performance.now() - at} ms`);
});

// ---------- derived differences ----------

const CAUSE = { padding: ['4px', '6px'], color: ['gray', 'black'], margin: ['0px', '30px'], h: ['10', '12'], opacity: ['1', '0.5'], exists: ['false', 'true'], text: ['저장', '메모 저장'] };
/** Problems when #save changes one property and the others say they follow from it. Each: [selector, property, before, after, derived]. */
function derivedProblems(property, ...others) {
  const cause = { selector: '#save', property }, [before, after] = CAUSE[property], d = sample()[CMP], e = d.entries[0];
  e.differences = [difference({ property, before, after }), ...others.map(([selector, p, was, now, follows = true]) => (follows ? derived({ selector, property: p, before: was, after: now, derivedFrom: cause }) : difference({ selector, property: p, before: was, after: now })))];
  d.derivedShifts[0].cause = cause;
  return validate('preview-compare', d);
}
for (const [name, property, ...others] of [
  ['a place pushed by padding', 'padding', ['#list', 'y', '10', '12']], ['a place pushed by a size', 'h', ['#list', 'y', '10', '12']], ['a place pushed by a new element', 'exists', ['#list', 'x', '0', '10']],
  ['a place pushed by an element that grew with the text in it', 'text', ['#bar', 'h', '10', '20'], ['#list', 'y', '10', '20']],
  ['a place pushed by an element that grew with a margin in it', 'margin', ['#bar', 'h', '10', '40'], ['#list', 'y', '10', '40']],
  ['the size of the element around', 'padding', ['#bar', 'w', '10', '14']], ['the size of the element with the new padding', 'padding', ['#save', 'h', '10', '14']], ['an automatic margin next to a new size', 'padding', ['#list', 'margin', '0px 5px', '0px 3px']],
  ['an inherited colour', 'color', ['#save > span', 'color', 'gray', 'black']], ['an inherited colour of a pseudo element', 'color', ['#save', '::before.color', 'gray', 'black']],
  ['a border and an outline in the text colour', 'color', ['#save > span', 'color', 'gray', 'black'], ['#save > span', 'borderColor', 'gray', 'black'], ['#save', 'outline', 'gray none 0px', 'black none 0px']],
]) test(`derived difference: ${name} passes`, () => assert.deepEqual(derivedProblems(property, ...others), []));
for (const [name, expected, property, ...others] of [
  ...[['text', '가', '나'], ['exists', 'true', 'false'], ['graphic', H(1), H(2)], ['order', '1', '2'], ['pixels', null, null], ['::before.content', '"가"', '"나"']]
    .map(([p, was, now]) => [p, new RegExp(`: ${p} 는 파생 차이가 될 수 없음`), 'padding', ['#list', p, was, now]]),
  ['another colour', /값이 다름: S01:a #list color/, 'color', ['#list', 'color', 'red', 'blue']],
  ['the same new colour from another old one', /값이 다름/, 'color', ['#list', 'color', 'red', 'black']],
  ['a background in the text colour', /값이 다름/, 'color', ['#save', 'backgroundColor', 'gray', 'black']],
  ['a border of an element whose colour stayed', /값이 다름: S01:a #list borderColor/, 'color', ['#list', 'borderColor', 'gray', 'black']],
  ['an outline that also became visible', /값이 다름: S01:a #save outline/, 'color', ['#save', 'outline', 'gray none 0px', 'black solid 2px']],
  ['a font size after padding', /값이 다름/, 'padding', ['#list', 'fontSize', '12px', '14px']],
  ['a margin after a colour', /값이 다름: S01:a #list margin/, 'color', ['#list', 'margin', '0px', '300px']],
  ['a place after a colour', /밀어낼 수 없는 원인: S01:a #list y/, 'color', ['#list', 'y', '10', '12']],
  ['a place after a margin of another element', /밀어낼 수 없는 원인/, 'margin', ['#list', 'x', '10', '40']],
  ['a place of an element whose own margin changed', /배치 속성이 함께 바뀐 요소의 이동/, 'padding', ['#list', 'margin', '0px', '300px', false], ['#list', 'x', '10', '310']],
  ['a size that names itself', /크기를 바꾸지 않는 원인/, 'h', ['#save', 'h', '10', '12']],
  ['a size after opacity', /크기를 바꾸지 않는 원인/, 'opacity', ['#bar', 'w', '10', '20']],
]) test(`derived difference: ${name} fails`, () => assert.match(derivedProblems(property, ...others).join('\n'), expected));

// ---------- a finished run ----------

for (const [name, change, expected] of [
  ['no checkpoint', (f) => { f['run.json'].checkpoints = []; }, /^run\.json: 두 확인의 답/], ['one checkpoint', (f) => f['run.json'].checkpoints.pop(), /^run\.json: 두 확인의 답/],
  ['an unanswered checkpoint', (f) => { f['run.json'].checkpoints[1].closedAt = ''; }, /^run\.json: 두 확인의 답/],
  ...['pending', 'running'].map((status) => [`a ${status} phase`, (f) => { f['run.json'].phases.compare.status = status; }, /^run\.json: 끝나지 않은 단계: compare$/]),
  ['a failed phase', (f) => { Object.assign(f['run.json'].phases.mirror, { status: 'failed', note: '오류' }); }, /^run\.json: 끝나지 않은 단계: mirror$/],
  ['an approved item without a comparison', (f) => f[CMP].entries.pop(), /^preview-compare\.json: 승인한 항목의 비교 기록이 없음: S01-3$/],
  ...['visual', 'wording', 'ready', 'combinedOnly', 'noVisibleChange', 'missing'].map((k) => [`a wrong count of ${k}`, (f) => { f[P].counts[k] = 99; }, new RegExp(`^previews\\.json: counts\\.${k} 이 실제 수와 다름: 99, 실제 \\d$`)]),
]) {
  test(`a finished run: ${name} fails`, () => {
    const f = sample();
    change(f);
    const problems = checkDocs(load(f), { complete: true });
    assert.equal(problems.length, 1, problems.join('\n'));
    assert.match(problems[0], expected);
    assert.deepEqual(checkDocs(load(f)), [], 'a run that is still going may be in this state');
  });
}

test('a finished run may have skipped phases, and the last phase runs during the check', () => {
  const f = sample();
  f['run.json'].phases.mirror.status = 'skipped';
  f['run.json'].phases.finish.status = 'running';
  assert.deepEqual(checkDocs(load(f), { complete: true }), []);
});

// ---------- a run folder and the commands ----------

/** Writes the sample as a real run folder whose input file exists. */
function runFolder(t, change = () => {}) {
  const root = mkdtempSync(join(tmpdir(), 'pf-schema-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileAtomic(join(root, 'memo.html'), '<title>메모</title>');
  const dir = createRun({ mock: 'memo.html', cwd: root }), files = sample();
  files['run.json'].input = readRun(dir).input;
  change(files);
  for (const [path, value] of Object.entries(files)) writeJson(join(dir, path), value);
  for (const e of files[P].entries) e.elements.sha256 = sha256(readFileSync(join(dir, e.elements.file)));
  writeJson(join(dir, P), files[P]);
  return dir;
}
async function call(name, dir, options = {}, positionals = []) {
  let out = '', err = '';
  const code = await commands[name].run({ positionals, options, cwd: dir, stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } } });
  return { code, out, err };
}

test('checkRun reads a folder, skips private files and asks a finished run for every file', (t) => {
  const dir = runFolder(t);
  writeJson(join(dir, 'private', 'run.json'), { not: 'a contract' });
  assert.deepEqual(checkRun(dir, { complete: true }), []);
  rmSync(join(dir, 'recheck.json'));
  assert.deepEqual(checkRun(dir), []);
  assert.deepEqual(checkRun(dir, { complete: true }), ['recheck.json: 파일이 없음']);
  rmSync(join(dir, 'previews', 'cross-probes.json'));
  assert.deepEqual(checkRun(dir, { complete: true }), ['previews/cross-probes.json: 파일이 없음', 'recheck.json: 파일이 없음']);
  rmSync(join(dir, 'briefing', 'S01.json'));
  assert.ok(checkRun(dir, { complete: true }).includes('briefing/Sxx.json: 파일이 없음'));
  writeFileAtomic(join(dir, 'copy.json'), '{');
  assert.match(checkRun(dir).join('\n'), /copy\.json .*JSON/);
});
test('opinions check passes, freezes, and then notices an edited opinion', async (t) => {
  const dir = runFolder(t);
  assert.equal((await call('opinions check', dir)).code, 0);
  assert.equal((await call('opinions check', dir, { freeze: true })).code, 0);
  const file = join(dir, 'opinions.json'), value = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(value.frozenSha256, hashJson(value.opinions));
  value.opinions[0].text = '바꾼 의견';
  writeJson(file, value);
  const r = await call('opinions check', dir);
  assert.equal(r.code, 1);
  assert.match(r.err, /동결한 뒤 의견이 바뀜/);
});
test('opinions check refuses to freeze an opinion without a verdict', async (t) => {
  const dir = runFolder(t, (f) => { delete f['opinions.json'].opinions[0].verdict; });
  assert.equal((await call('opinions check', dir)).code, 0);
  await assert.rejects(call('opinions check', dir, { freeze: true }), /동결하지 못함/);
});
test('items check passes and fails on a wrong before', async (t) => {
  assert.equal((await call('items check', runFolder(t))).code, 0);
  const r = await call('items check', runFolder(t, (f) => { f['items.json'].items[2].wording[0].before = '없는 값'; }));
  assert.equal(r.code, 1);
  assert.match(r.err, /before 가 화면의 값과 다름/);
});
test('items check stops on a missing file, a changed input and an extra argument', async (t) => {
  const dir = runFolder(t);
  await assert.rejects(call('items check', dir, {}, ['x']), { exitCode: 2 });
  rmSync(join(dir, 'items.json'));
  await assert.rejects(call('items check', dir), { exitCode: 2 });
  const other = runFolder(t);
  writeFileAtomic(readRun(other).input.path, '<title>메모</title> ');
  await assert.rejects(call('items check', other), { exitCode: 1 });
});
