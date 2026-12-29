// A complete run on the sample mock-hash.html, made by the real commands, for the tests of `finish` and `verify-run`. It
// needs a browser and takes some minutes, so each test works on a copy.
//   const space = await openComplete();  const dir = space.copy();  ...  space.close();
// To the run of modify-fixtures.mjs it adds the panel, the opinions, a wording (S04-2) and an open question (S01-1), and
// it goes on from the answer over the briefing to reviews.html. What only `finish` writes is not there yet.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { answer, byAgents, change, lookAtSlides, openDraft, pf, proposalRun, rechecked } from './checkpoint-fixtures.mjs';
import { readJson, sha256, updateRun, writeJson } from './lib/run-state.mjs';
import { approvalRecords, compose, diff, edit, openSpace, record, rule } from './modify-fixtures.mjs';
import { removeTree } from './remove-tree.mjs';

const PREFLIGHT = { schemaVersion: 1, headCount: 1, routing: 'hash', editability: 'source', editabilityEvidence: { samples: 2, traced: 2, markerSurvivedRerender: true }, scriptKinds: ['js'], external: [], storage: ['onjari-state'], titleWrites: 1, usesClock: true, usesRandom: false,
  frameBusting: false, csp: null, srcdocParity: { start: true, mismatchedStates: [] }, limits: [{ code: 'web-font', message: '글꼴은 이 PC 의 것으로 보임' }], verdict: 'limited' };
const LATE = 'div[data-id="t2"] > span:nth-of-type(3)';
// The rooms of the sample have the names of the people of the smaller run.
const PEOPLE = [['나래', '보름'], ['다온', '한별']];

const slide = (state, more) => ({ state, opinion: '', items: [], who: '', when: '', now: '', cur: [], aft: [], aftBy: '', curSteps: [], aftSteps: [], ...more });
const said = (opinion, more) => slide('a', { opinion, who: '사무원', when: '문서를 다루다가 봄', ...more });
/** The slides of the briefing, by screen. They say only what is to be seen on the two pages. */
const SLIDES = {
  S01: [
    slide('a', { items: ['S01-1', 'S01-3', 'S01-4'], now: '늦은 일에 붙는 지남 표시의 바탕이 옅은 분홍색임', head: '지남 표시의 바탕과 글자를 더 진하게 함', body: '왼쪽 위의 업무실 이름은 초록으로 바꾸고 조금 키움. 목록의 차례와 단추는 그대로 둠' }),
    said('O01', { head: '지남 표시만 진해지고 정렬 단추는 그대로임', body: '무엇을 기준으로 정렬하는지는 아직 화면에 나오지 않음', cur: [['.badge.late'], ['#task-sort']], aft: [['.badge.late'], ['#task-sort']] }),
    slide('detail', { now: '보기를 누르면 오른쪽에 기한, 요청 팀, 상태가 나옴', head: '오른쪽 상세 창은 그대로 둠', body: '왼쪽 위의 업무실 이름만 초록으로 바뀌고 조금 커짐' }),
  ],
  S04: [
    slide('a', { items: ['S04-1', 'S04-2'], now: '입력란에 검색이라고만 적혀 있음', head: '무엇으로 찾는지 입력란과 그 아래에 적음', body: '자료의 줄과 단추는 그대로 둠' }),
    said('O02', { head: '자료 이름을 넣는 칸이라고 알림', body: '입력란에 "자료 이름", 바로 아래에 "이름으로 찾음" 이 보임', cur: [['#file-query']], aft: [['#file-query', '[data-mx-item="S04-1"]']] }),
  ],
  S05: [slide('kept', { now: '자료실에서 담은 자료가 한 줄로 남음', head: '내 기록 화면은 그대로 둠', body: '왼쪽 위의 업무실 이름만 초록으로 바뀌고 조금 커짐' })],
};
/** The slides of a run in which the user refused every item. */
const REFUSED = {
  S01: [
    slide('a', { items: SLIDES.S01[0].items, now: SLIDES.S01[0].now, head: '화면을 바꾸지 않음', body: '지남 표시를 진하게 하는 안과 업무실 이름을 고치는 안을 하지 않기로 함' }),
    said('O01', { head: '정렬 단추를 그대로 둠', body: '무엇을 기준으로 정렬하는지는 여전히 화면에 나오지 않음', cur: [['#task-sort']], aft: [['#task-sort']] }),
    slide('detail', { now: SLIDES.S01[2].now, head: '오른쪽 상세 창을 그대로 둠', body: '두 화면이 같음' }),
  ],
  S04: [
    slide('a', { items: SLIDES.S04[0].items, now: SLIDES.S04[0].now, head: '화면을 바꾸지 않음', body: '입력란의 글을 바꾸는 안과 아래에 안내를 더하는 안을 하지 않기로 함' }),
    said('O02', { head: '입력란을 그대로 둠', body: '무엇을 넣어야 찾아지는지는 여전히 화면에 나오지 않음', cur: [['#file-query']], aft: [['#file-query']] }),
  ],
  S05: [slide('kept', { now: SLIDES.S05[0].now, head: '내 기록 화면을 그대로 둠', body: '두 화면이 같음' })],
};

async function ok(dir, ...argv) {
  const r = await pf(dir, ...argv);
  if (r.code) throw new Error(`${argv.join(' ')}: ${r.code}\n${r.err}\n${r.out}`);
  return r;
}

/** The panel, both people and what checkpoint 1 left, from the run of checkpoint-fixtures.mjs. */
function addPanel(dir) {
  const removals = [], from = proposalRun({ after: (f) => removals.push(f) });
  for (const f of ['panel-candidates.json', 'decisions-1.json', 'approval-1.json', 'panel.json', 'coverage.json', 'private/P01.json', 'private/P02.json', 'private/names.json']) {
    writeJson(join(dir, f), JSON.parse(PEOPLE.reduce((s, [a, b]) => s.replaceAll(a, b), readFileSync(join(from, f), 'utf8'))));
  }
  const { opinions } = readJson(join(from, 'opinions.json')), say = (o, screen, selector, objectLabel, text, value) => ({ ...o, screen, shotRef: `${screen}:a`, selector, objectLabel, text, evidence: { kind: 'text', value } });
  removals.forEach((f) => f());
  change(dir, 'panel.json', (v) => { for (const p of v.personas) p.assumptions = [{ field: 'career', value: '5년', reason: '구분용', label: '가정' }]; });
  writeJson(join(dir, 'opinions.json'), { schemaVersion: 1, frozenSha256: '', discarded: [], userObservations: [], opinions: [say(opinions[0], 'S01', '#task-sort', '정렬 단추', '무엇을 기준으로 정렬하는지 모르겠어요', '정렬'), say(opinions[1], 'S04', '#file-query', '검색란', '무엇을 넣어야 찾아지는지 모르겠어요', '검색')] });
  byAgents(dir);
  writeJson(join(dir, 'assignments.json'), { schemaVersion: 1, rows: [{ personaId: 'P01', screen: 'S01', task: '보기' }, { personaId: 'P02', screen: 'S04', task: '보기' }], uncoveredScreens: [{ screen: 'S05', reason: '두 사람뿐이라 배정하지 못함' }] });
  writeJson(join(dir, 'preflight.json'), PREFLIGHT);
}

/** One more item, which changes words only, and a question about the first one. */
function addItems(dir) {
  const words = '자료 이름', set = readJson(join(dir, 'previews/changes/g/S04-1-A.json'));
  writeJson(join(dir, 'previews/changes/g/S04-2-A.json'), { ...set, items: [{ item: 'S04-2', option: 'A' }], edits: [edit('placeholder="검색"', `placeholder="${words}"`, 'template', ['C02'])] });
  change(dir, 'copy.json', (c) => { c.entries.push({ id: 'C02', item: 'S04-2', option: 'A', text: words }); });
  change(dir, 'items.json', (v) => {
    const wording = [{ selector: '#file-query', objectLabel: '검색란', kind: 'placeholder', before: '검색', after: words }];
    v.items.push({ ...structuredClone(v.items.find((x) => x.id === 'S04-1')), id: 'S04-2', title: '개선 S04-2', selectors: ['#file-query'], decisionId: 'D06', display: { declared: 'wording', final: null, reason: '', promoted: false }, wording });
    for (const x of v.items) x.opinions = [x.screen === 'S04' ? 'O02' : 'O01'];
  });
  change(dir, 'decisions-2.json', (d) => {
    d.decisions.push({ ...structuredClone(d.decisions[4]), id: 'D06', targets: [{ item: 'S04-2', defaultAction: 'implement', holdReason: '' }] });
    Object.assign(d.decisions[0], { targets: [{ item: 'S01-1', defaultAction: 'hold', holdReason: 'below-threshold' }], confidence: 0.7, belowThreshold: true, ask: true, research: [{ round: 1, checked: '화면', result: '알 수 없음', from: 0.6, to: 0.7 }],
      openQuestion: { variable: '사용자', question: '지난 일을 먼저 봅니까', choices: [{ text: '먼저 봄', leadsTo: 'A' }, { text: '모름', leadsTo: 'hold' }] } });
  });
  writeJson(join(dir, 'wording/agreed.json'), { schemaVersion: 1, sha256: ['이름으로 찾음', words].map((s) => sha256(s)) });
}

const unrelated = (list) => list.map((c) => ({ ...c, verdict: 'unrelated', why: '시험', probeIds: [] }));
async function propose(dir) {
  updateRun(dir, (r) => {
    r.checkpoints.length = 1;
    for (const p of ['prepare', 'scout', 'candidates', 'panel', 'wording', 'after-wording']) r.phases[p].status = 'skipped'; // made here by hand
  });
  for (const f of ['approval-2.json', 'answer.json', 'checkpoint-2']) removeTree(join(dir, f));
  writeJson(join(dir, 'status.json'), { schemaVersion: 1, items: {} });
  await ok(dir, 'opinions', 'check', '--freeze');
  await ok(dir, 'items', 'check');
  await ok(dir, 'preview', 'build');
  await ok(dir, 'preview', 'candidates');
  change(dir, 'previews/cross-probes.json', (c) => { c.candidates = [...c.candidates, ...unrelated(readJson(join(dir, 'previews/candidates.json')).candidates)]; });
  const combine = ['preview', 'combine', '--set', 'recommended'];
  if ((await pf(dir, ...combine)).code) {
    change(dir, 'previews/review.json', (r) => { for (const c of r.candidates) Object.assign(c, { verdict: 'intended', why: '함께 적용한 모습이 맞음' }); });
    await ok(dir, ...combine);
  }
  await ok(dir, 'draft', 'build');
  await openDraft(dir, '화면이 없는 환경'); // the whole run has an approval that only the path was told for, of pictures that nobody looked at
  await ok(dir, 'checkpoint', 'open', '2', '--no-look', '시험');
  const given = await answer(dir, 2, { answer: 'changed', userText: 'D01은 1번, S01-3은 초록으로, S01-2는 하지 않음', changes: [{ target: 'D01', choice: 1, confidence: 0.95, confidenceWhy: '사용자가 답함' }, { target: 'S01-2', action: 'reject' }, { target: 'S01-3', instruction: '초록으로' }] });
  if (given.code) throw new Error(given.err);
}

/** The user answers checkpoint 2 again and refuses every item, so the improved page is the current one with another title. `title` are the edits of the title. */
export async function refuseAll(dir, title) {
  updateRun(dir, (r) => { r.checkpoints.length = 1; });
  for (const f of ['approval-2.json', 'answer.json', 'modify', 'preview-compare.json', 'recheck.json', 'report.json', 'after-plan.json', 'spec', 'shots/aft', 'briefing', 'shots/briefing']) removeTree(join(dir, f));
  writeJson(join(dir, 'status.json'), { schemaVersion: 1, items: {} });
  await openDraft(dir, '화면이 없는 환경');
  await ok(dir, 'checkpoint', 'open', '2', '--no-look', '시험');
  const given = await answer(dir, 2, { answer: 'changed', userText: '모두 하지 않음', changes: readJson(join(dir, 'items.json')).items.map((x) => ({ target: x.id, action: 'reject' })) });
  if (given.code) throw new Error(given.err);
  record(dir, 1, 'DOC', 'document', title);
  await goOn(dir, REFUSED);
}

async function improve(dir) {
  approvalRecords(dir);
  record(dir, 4, 'S01-1', 'accessibility', [rule('.form { max-width: 460px; }', '.badge.late { color: #8a1d16; }')], { intendedDiffs: [diff(LATE, 'color', 'rgb(163, 38, 31)', 'rgb(138, 29, 22)')] });
  await goOn(dir);
}

/** From the records of a run to reviews.html: what comes after a record was added or changed. */
export async function goOn(dir, slides = SLIDES) {
  const made = await compose(dir);
  if (made.code) throw new Error(made.err);
  await ok(dir, 'modify', 'check');
  await pf(dir, 'compare');
  const review = 'modify/compare-review.json'; // not there when no difference was declared
  if (existsSync(join(dir, review))) {
    change(dir, review, (r) => { for (const c of r.candidates) Object.assign(c, { accepted: true, evidence: '지난 일이 더 잘 읽힘', reviewer: '검토자' }); });
    await pf(dir, 'compare');
  }
  rechecked(dir);
  await ok(dir, 'compare');
  for (const [screen, list] of Object.entries(slides)) writeJson(join(dir, `briefing/${screen}.json`), { schemaVersion: 1, slides: list });
  for (const command of [['briefing', 'shoot'], ['report'], ['mirror'], ['briefing', 'build'], ['reviews']]) {
    await ok(dir, ...command);
    if (command[1] === 'shoot') lookAtSlides(dir);
  }
}

/** A temp folder with the complete run in `first`. `copy(from)` gives a run of its own to each test; `close()` removes everything. */
export async function openComplete() {
  const space = await openSpace();
  try {
    const dir = space.copy();
    addPanel(dir);
    addItems(dir);
    await propose(dir);
    await improve(dir);
    return { ...space, first: dir, copy: (from = dir) => space.copy(from) };
  } catch (e) { space.close(); throw e; }
}
