// The run of checkpoint-fixtures.mjs with real pictures and more kinds of opinions, for the tests of draft.html and of
// the two reports. In every picture the button lies at BUTTON and has a color of its own.
//   const dir = draftRun(t);       waits before `draft build`
//   const dir = await finishedRun(t);   approved, improved, captured and compared, waits before `report`
//   shootBriefing(dir)              what `briefing shoot` leaves behind, without a browser
// Added to the base run: screen S02 for the whole page, and the opinions 3 (screen-wide), 4 (not found), 5 (nothing to
// object to) and 6 (about an element that no item covers), and one observation of a real user.
import { crc32, deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readBriefing, shotsOf } from './lib/briefing.mjs';
import { hashJson, hashPath, readJson, sha256, writeFileAtomic, writeJson } from './lib/run-state.mjs';
import { BASE, answer, change, item, pf, openDraft, present, proposalRun } from './checkpoint-fixtures.mjs';

export const BUTTON = { x: 120, y: 60, w: 80, h: 30 }, LIST = { x: 120, y: 110, w: 100, h: 20 };
export const GRAY = [200, 200, 200], RED = [220, 30, 30], BLUE = [30, 60, 220];
const SIZE = { w: 1000, h: 500 }, DPR = 2, AT = '2026-01-02T03:04:05.000Z';

/** A white PNG with one colored rectangle, in CSS pixels at twice the size. */
export function png(color, box = BUTTON, { w, h } = SIZE) {
  const chunk = (kind, data) => {
    const body = Buffer.concat([Buffer.from(kind, 'latin1'), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const [W, H] = [w * DPR, h * DPR], rows = Buffer.alloc(H * (W * 3 + 1), 255);
  for (let y = 0; y < H; y++) {
    rows[y * (W * 3 + 1)] = 0;
    for (let x = box.x * DPR; x < (box.x + box.w) * DPR && y >= box.y * DPR && y < (box.y + box.h) * DPR; x++) rows.set(color, y * (W * 3 + 1) + 1 + x * 3);
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(W, 0); head.writeUInt32BE(H, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
export function put(dir, path, bytes) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), bytes);
}

const BOXES = { 1: BUTTON, 2: LIST, 3: BUTTON, 4: BUTTON, 5: BUTTON, 6: LIST, 7: LIST, 8: BUTTON };
const boxOf = (id, more = {}) => ({ n: Number(id.split('-')[1]), item: id, selector: '#save', ...BOXES[id.split('-')[1]], ...more });

function extend(files) {
  const plan = files['screen-plan.json'], panel = files['panel.json'], { opinions } = files['opinions.json'], elements = files['elements.json'];
  plan.groups = [{ id: 'g', name: '메모 쓰기', screens: ['S01'] }];
  plan.screens[0].route = '#memo';
  plan.screens[0].cautions = ['저장한 뒤의 모습은 확인하지 않음'];
  plan.screens.push({ ...structuredClone(plan.screens[0]), id: 'S02', title: '화면 전반', scope: 'wide', tasks: ['읽기'], cautions: [] });
  elements.items[0].rect = { ...BUTTON };
  elements.items[1].rect = { ...LIST };
  elements.items.push(...structuredClone(elements.items).map((e) => ({ ...e, screen: 'S02' })));
  const texts = ['저장 단추가 무엇을 저장하는지 모르겠어요', '목록이 어디 있는지 한참 찾았어요', '글자가 전체적으로 작게 느껴져요', '인쇄 단추가 보이지 않아요', '저장은 바로 찾았어요', '목록 보기 글자를 눌러도 되는지 모르겠어요'];
  for (const n of [3, 4, 5, 6]) {
    const id = `P0${n}`;
    panel.personas.push({ ...structuredClone(panel.personas[0]), id, uuid: `u${n}`, row: n, globalRow: n - 1, rawRef: `private/${id}.json` });
    files[`private/${id}.json`] = { schemaVersion: 1, id, uuid: `u${n}`, row: { uuid: `u${n}`, occupation: '사무원', persona: '회의 자료를 모아 정리하는 일을 맡고 있습니다.' } };
    files['private/names.json'].people.push({ id, names: [], recheck: '이름이 없음' });
    files['assignments.json'].rows.push({ personaId: id, screen: n === 3 ? 'S02' : 'S01', task: '저장' });
    opinions.push({ ...structuredClone(opinions[0]), id: `O0${n}`, personaId: id });
  }
  panel.personas.forEach((p, i) => { p.assumptions = [['career', `${i + 1}년`], ['digital_literacy', '보통'], ['device', '노트북'], ['task_condition', '급한 업무']].map(([field, value]) => ({ field, value, reason: '구분용', label: '가정' })); });
  opinions.forEach((o, i) => { o.text = texts[i]; });
  Object.assign(opinions[1], { selector: '#list', objectLabel: '목록 보기', evidence: { kind: 'text', value: '목록' } });
  Object.assign(opinions[2], { screen: 'S02', shotRef: 'S02:a', selector: '', objectLabel: '', evidence: { kind: 'text', value: '저장' }, verdict: 'screen-wide' });
  Object.assign(opinions[3], { selector: '', objectLabel: '인쇄 단추', verdict: 'not-found', verdictReason: '인쇄 단추가 없는 화면' });
  Object.assign(opinions[4], { stance: 'no-issue' });
  Object.assign(opinions[5], { selector: '#list', objectLabel: '목록 보기', evidence: { kind: 'text', value: '목록' } });
  files['opinions.json'].frozenSha256 = hashJson(opinions);
  files['opinions.json'].userObservations = [{ id: 'U01', text: '저장 뒤 아무 안내가 없었다는 전달', source: 'notes.md' }];
  const { items } = files['items.json'];
  items[1].opinions = ['O02'];
  files['items.json'].excluded = [];
  items[1].selectors = ['#list'];
  items[3].userObservations = ['U01'];
  const previews = files['previews.json'];
  previews.combination.statesChecked = 2;
  for (const e of previews.entries) {
    if (e.status !== 'ready') continue;
    e.boxes = e.items.filter((id) => id !== item(3)).flatMap((id) => [boxOf(id, { side: 'current' }), boxOf(id, { side: 'preview' })]);
  }
  previews.counts.ready = previews.entries.filter((e) => e.status === 'ready').length;
}

/** The run before `draft build`. `more(files)` changes the documents, `after(dir)` the files, before the hashes are taken. */
export function draftRun(t, more = () => {}, after = () => {}) {
  const dir = proposalRun(t, (files) => { extend(files); more(files); });
  put(dir, 'shots/cur/S01-a.png', png(GRAY));
  put(dir, 'shots/cur/S02-a.png', png(GRAY));
  for (const e of readJson(join(dir, 'previews.json')).entries) if (e.preview) put(dir, e.preview.file, png(e.kind === 'alternative' ? RED : BLUE));
  after(dir);
  present(dir);
  return dir;
}

export async function ok(promise) {
  const r = await promise;
  if (r.code) throw new Error(`${r.code} ${r.err}`);
  return r;
}

/** The slides of every screen: one of each state as a whole and one for each opinion. Only the title of the small page changes. */
function slidesOf(dir, { 'after-plan.json': { states: after }, ...files }) {
  const { screens } = readJson(join(dir, 'screen-plan.json')), { opinions } = readJson(join(dir, 'opinions.json')), { items } = readJson(join(dir, 'items.json'));
  return Object.fromEntries(screens.map(({ id, states }) => [`briefing/${id}.json`, { schemaVersion: 1, slides: [...states.map((s) => s.key), ...after.filter((s) => s.screen === id && s.origin === 'new').map((s) => s.key)].flatMap((key) => {
    const here = (x) => x.screen === id && x.state === key, way = after.find((s) => s.screen === id && s.key === key), improved = files[`spec/${id}.json`]?.states.find((s) => s.key === key)?.aft;
    const slide = { state: key, opinion: '', items: items.filter(here).map((x) => x.id), who: '', when: '', now: '저장 단추와 목록 보기 글이 있음', head: '단추와 글의 자리는 그대로 둠', body: '문서의 제목에 개선안이라고 적음', cur: [], aft: [], aftBy: way?.origin === 'existing' && way.aftSteps.length ? 'review' : '', curSteps: [], aftSteps: [] };
    return [slide, ...opinions.filter(here).map((o) => { const at = o.verdict === 'confirmed' && o.selector ? [[o.selector]] : []; return { ...slide, opinion: o.id, items: [], who: '사무원', when: '문서를 다루다가 봄', now: '', cur: at, aft: improved ? at : [], aftBy: '' }; })];
  }) }]));
}
/** A small picture of its own color for each shot of the briefing, and the record. */
export function shootBriefing(dir) {
  const data = readBriefing(dir), boxes = { '#save': BUTTON, '#list': LIST };
  writeJson(join(dir, 'shots/briefing/index.json'), { schemaVersion: 1, source: data.source, shots: shotsOf(data).map(({ name, input, viewport, targets }, i) => {
    const file = `shots/briefing/${input.slice(0, 12)}.png`, bytes = png([i * 9, 90, 90], { x: 0, y: 0, w: 4, h: 4 }, { w: 4, h: 4 });
    put(dir, file, bytes);
    return { name, file, sha256: sha256(bytes), input, viewport: viewport.id, width: viewport.w, dpr: viewport.dpr, top: 10 * i, height: 400, boxes: Object.fromEntries(targets.flat().map((s) => [s, Object.values(boxes[s])])) };
  }) });
}

/** Page, captures and comparison after the answer `given`. `more(files)` changes the documents before they are written, `notOpened` is why no browser showed the draft. */
export async function finishedRun(t, { given = { answer: 'approved' }, more = () => {}, before, notOpened = '' } = {}) {
  const dir = draftRun(t, before);
  await ok(pf(dir, 'draft', 'build'));
  await openDraft(dir, notOpened);
  await ok(pf(dir, 'checkpoint', 'open', '2'));
  await ok(answer(dir, 2, given));
  const approved = readJson(join(dir, 'approval-2.json')).approvedItems, ids = approved.map((a) => a.item);
  const modify = BASE.replace('메모', '메모 (개선안)'), modifySha256 = sha256(modify);
  writeFileAtomic(join(dir, 'out/mock.html'), BASE);
  writeFileAtomic(join(dir, 'out/modify.html'), modify);
  for (const s of ['S01', 'S02']) put(dir, `shots/aft/${s}-a.png`, png(BLUE));
  const shot = (screen, side, boxes) => ({ w: SIZE.w * DPR, h: SIZE.h * DPR, dpr: DPR, clipCss: { x: 0, y: 0, ...SIZE },
    source: { file: side === 'cur' ? 'out/mock.html' : 'out/modify.html', sha256: side === 'cur' ? sha256(BASE) : modifySha256, capturedAt: AT },
    tiles: [{ file: `shots/${side}/${screen}-a.png`, sha256: hashPath(join(dir, `shots/${side}/${screen}-a.png`)), yCss: 0, hCss: SIZE.h }], boxes });
  const { items } = readJson(join(dir, 'items.json')), all = items.map((x) => x.id), elements = readJson(join(dir, 'elements.json')), improved = structuredClone(elements);
  for (const x of items.filter((y) => ids.includes(y.id))) for (const w of x.wording) for (const e of improved.items) if (e.screen === (w.at?.split(':')[0] ?? x.screen) && e.selector === w.selector) e.text = w.after; // the improved page has the approved words
  const match = (id) => ({ item: id, previewId: approved.find((a) => a.item === id).previewId, verdict: 'match', differences: [], moved: null, probes: [], repair: { attempted: false, result: null }, reportText: '' });
  const files = {
    'spec/S01.json': { schemaVersion: 1, id: 'S01', states: [{ key: 'a', cur: shot('S01', 'cur', all.map((id) => boxOf(id))), aft: shot('S01', 'aft', ids.map((id) => boxOf(id))), aftReason: '' }] },
    'spec/S02.json': { schemaVersion: 1, id: 'S02', states: [{ key: 'a', cur: shot('S02', 'cur', []), aft: shot('S02', 'aft', []), aftReason: '' }] },
    'after-plan.json': { schemaVersion: 1, states: ['S01', 'S02'].map((screen) => ({ screen, key: 'a', origin: 'existing', aftSteps: [], aftReady: null, reason: '', item: null, originalReplay: 'ok' })) },
    'diff-catalog.json': { schemaVersion: 1, entries: ids.slice(0, 1).map((id) => ({ item: id, sel: '#save', kind: 'change', text: '단추의 색', where: '메모 화면' })) },
    'modify/approved-check.json': { schemaVersion: 1, conflicts: [], combination: readJson(join(dir, 'previews.json')).combination },
    'modify/approved-elements.json': { ...elements, source: { set: 'approved', sha256: modifySha256 } },
    'shots/aft/elements.json': { ...improved, source: { set: 'final', sha256: modifySha256 } },
    'preview-compare.json': { schemaVersion: 1, modifySha256, approvedSetSha256: sha256('set'), entries: ids.map(match), sideEffects: [], derivedShifts: [], pixelChecks: [], removedRecords: [], skipped: [] },
    'recheck.json': { schemaVersion: 1, checks: ids.map((id) => ({ item: id, order: 'before-first', result: 'resolved', withinApprovedFix: true, evidence: `${id} 의 문제가 보이지 않음` })) },
  };
  more(files);
  for (const [path, value] of Object.entries({ ...slidesOf(dir, files), ...files })) writeJson(join(dir, path), value);
  change(dir, 'status.json', (v) => { for (const id of ids) if (v.items[id].status === 'approved') v.items[id].status = 'implemented'; });
  return dir;
}
