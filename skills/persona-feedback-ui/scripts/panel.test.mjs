// panel candidates and panel fetch, with a stand-in for the setup skill: the approval comes first, the panel is the
// approved one, names are replaced, and a run that stopped goes on where it was.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { findSetup } from './lib/find-setup.mjs';
import { childEnv, peopleOf, startHub } from '../../../scripts/test-fixtures/persona-hub.mjs';
import { main as personaSource } from '../../setup-persona-feedback/scripts/lib/commands.mjs';
import { commands as checkpoints } from './lib/checkpoint.mjs';
import { commands } from './lib/panel.mjs';
import { hashJson, nextPhase, readJson, readRun, updateRun, writeJson } from './lib/run-state.mjs';
import { STYLE_PROPS, validate } from './lib/schema.mjs';
import { answer, candidate, change, emptyRun, panelSource, pf } from './checkpoint-fixtures.mjs';

const plan = { schemaVersion: 1, groups: [], screens: [{ id: 'S01', title: '메모', route: '', scope: 'screen', viewport: 'desktop', priority: 1, tasks: ['저장'], states: ['a', 'b'].map((key) => ({ key, caption: '처음', steps: key === 'b' ? [{ do: 'click', selector: '#save' }] : [], ready: null, clip: null })), observed: ['MARK-1 단추가 작음'], cautions: ['MARK-2 목록이 비어 있음'] }] };
const attrs = Object.fromEntries(['placeholder', 'aria-label', 'title', 'alt', 'value', 'checked', 'selected', 'aria-expanded', 'aria-pressed'].map((k) => [k, null]));
const el = (state, selector, more = {}) => ({ screen: 'S01', state, probe: null, selector, item: null, text: '', role: null, dom: { id: null, tag: 'div', classes: [], parent: null }, attrs: { ...attrs, alt: '' }, style: 0, before: null, after: null, graphic: null, rect: { x: 1, y: 2, w: 30, h: 28 }, visible: true, contrast: null, ...more });
const SAVE = { text: '저장', role: 'button', contrast: 3.6 };
const CARD = { borderColor: 'rgb(9, 9, 9)', borderWidth: '0px 0px 1px', borderStyle: 'solid' };
const elements = { schemaVersion: 1, source: { set: 'current', sha256: hashJson('page') }, unstable: [], styles: [{}, CARD, { backgroundColor: 'rgb(255, 255, 255)' }, { backgroundImage: 'linear-gradient(red, blue)' }, { ...CARD, borderColor: 'rgba(0, 0, 0, 0)' }, { ...CARD, borderWidth: '0px' }].map((own) => ({ ...Object.fromEntries(STYLE_PROPS.map((p) => [p, ''])), backgroundColor: 'rgba(0, 0, 0, 0)', backgroundImage: 'none', borderColor: 'rgb(0, 0, 0)', borderWidth: '0px', borderStyle: 'none', boxShadow: 'none', fontSize: '12px', ...own })), items: [el('a', '#box'), ...[1, 2, 3, 4, 5].map((style) => el('a', `#box${style}`, { style })), el('a', '#save', SAVE), el('b', '#save', SAVE), el('b', '#name', { role: 'textbox', attrs: { ...attrs, placeholder: '이름' } }), el('b', '#hidden', { text: '숨김', visible: false })] };
const decision = { id: 'D01', targets: [], options: ['25명', '30명'].map((text, i) => ({ id: 'AB'[i], text, previewIds: [], noPreviewReason: '', incompatibleWith: [] })), pick: 'A', why: '기본', confidence: 0.9, confidenceWhy: '기본', askCandidate: false, ask: false, research: [], belowThreshold: false, openQuestion: null };
const RULES = { candidates: ['A', 'B'].map((id, i) => ({ id, recommended: !i, seed: '7', rule: candidate(id, i ? 30 : 25).rule })) };

/** What plan and fetch of the setup skill leave behind. `spoil` changes the panel before it is written. */
function setupLike({ code = {}, spoil = () => {}, picked = [candidate('A', 25), candidate('B', 30)] } = {}) {
  const calls = [];
  const setup = async (args, { stdout }) => {
    const [name] = args, of = (flag) => args[args.indexOf(flag) + 1];
    calls.push(name);
    if (code[name]) return code[name];
    if (name === 'plan') writeJson(of('--out'), { schemaVersion: 1, candidates: picked });
    else {
      const c = readJson(of('--candidates')).candidates.find((x) => x.id === of('--id')), id = (i) => `P${String(i + 1).padStart(2, '0')}`;
      const panel = { schemaVersion: 1, source: panelSource({ revision: c.sha, seed: c.seed, origin: c.origin }), ruleSha256: hashJson(c.rule), excludedGroups: [], shortage: [],
        personas: c.members.map((m, i) => ({ id: id(i), uuid: m.uuid, file: 'f', row: i, globalRow: m.globalRow, tier: 1, facts: { age: m.age, sex: m.sex, occupation: m.occupation, education: '', region: m.region }, summary: '', rawRef: `private/${id(i)}.json`, nameCheck: null, assumptions: [] })) };
      spoil(panel);
      writeJson(join(of('--out'), 'panel.json'), panel);
      for (const p of panel.personas) writeJson(join(of('--out'), p.rawRef), { schemaVersion: 1, id: p.id, uuid: p.uuid, row: { persona: '김나래 씨는 보고서를 씁니다.' } });
    }
    stdout.write(`${name} 끝\n`);
    return 0;
  };
  return { setup, calls };
}
async function call(name, dir, setup, positionals = [], options = {}) {
  let out = '';
  try { return { code: await { ...commands, ...checkpoints }[name].run({ positionals, options, cwd: dir, stdout: { write: (s) => { out += s; } }, stderr: { write() {} }, setup }), out }; } catch (e) { return { code: e.exitCode, out, err: e.message }; }
}
function ready(t) {
  const dir = emptyRun(t);
  updateRun(dir, (r) => { for (const p of ['prepare', 'scout', 'current']) r.phases[p].status = 'skipped'; }); // so nextPhase looks at ours
  writeJson(join(dir, 'screen-plan.json'), plan);
  writeJson(join(dir, 'elements.json'), elements);
  writeJson(join(dir, 'panel-rules.json'), RULES);
  writeJson(join(dir, 'decisions-1.json'), { schemaVersion: 1, checkpoint: 1, decisions: [decision] });
  return dir;
}
async function approved(t, given = { answer: 'approved' }) {
  const dir = ready(t), { setup } = setupLike();
  assert.equal((await call('panel candidates', dir, setup)).code, 0);
  const shown = await pf(dir, 'checkpoint', 'open', '1'), r = await answer(dir, 1, given);
  assert.deepEqual([shown.code, r.code], [0, 0], shown.err + r.err);
  return dir;
}
const names = (dir) => writeJson(join(dir, 'private/names.json'), { schemaVersion: 1, people: readJson(join(dir, 'panel.json')).personas.map((p) => ({ id: p.id, names: ['김나래'] })) });
const CAREER = { field: 'career', value: '5년', reason: '구분용', label: '가정' };
const summaries = (dir) => change(dir, 'panel.json', (p) => { for (const x of p.personas) Object.assign(x, { summary: '보고서를 쓰는 사무원', assumptions: [CAREER] }); });

test('candidates come from the setup skill, and checkpoint 1 closes the phase', async (t) => {
  const dir = ready(t), { setup, calls } = setupLike(), r = await call('panel candidates', dir, setup);
  assert.deepEqual([r.code, calls, readRun(dir).phases.candidates.status], [0, ['plan'], 'running']);
  assert.match(r.out, /plan 끝/);
  assert.equal((await pf(dir, 'checkpoint', 'open', '1')).code, 0);
  assert.equal(readRun(dir).phases.candidates.status, 'done');
});
for (const [name, edit, shown] of [
  ['new candidates', async (dir) => { await call('panel candidates', dir, setupLike({ picked: [candidate('A', 25, { seed: '8' }), candidate('B', 30)] }).setup); }, /내용이 바뀌어 다시 보임/],
  ['the same candidates made again', async (dir) => { await call('panel candidates', dir, setupLike().setup); }, /그대로임/],
  ['a decision that reads differently', (dir) => change(dir, 'decisions-1.json', (d) => { d.decisions[0].options[0].text = '스물다섯 명'; }), /내용이 바뀌어 다시 보임/],
  ['another reason', (dir) => change(dir, 'decisions-1.json', (d) => { d.decisions[0].why = '다른 근거'; }), /내용이 바뀌어 다시 보임/],
  ['a search that the hash does not cover, answered without opening again', (dir) => change(dir, 'decisions-1.json', (d) => { d.decisions[0].research = [{ round: 1, checked: '통계', result: '같은 답', from: 0.8, to: 0.9 }]; }), null],
]) {
  test(`the phase of the candidates ends with what was approved: ${name}`, async (t) => {
    const dir = ready(t);
    await call('panel candidates', dir, setupLike().setup);
    await pf(dir, 'checkpoint', 'open', '1');
    await edit(dir);
    assert.equal(nextPhase(dir).name, 'candidates');
    if (shown) {
      assert.match((await pf(dir, 'checkpoint', 'open', '1')).out, shown);
      assert.match((await pf(dir, 'start', '--resume', dir)).out, /다음 단계: 확인 1\(아직 답을 받지 않음\)/);
    }
    assert.equal((await answer(dir, 1, { answer: 'approved' })).code, 0);
    assert.deepEqual([readRun(dir).phases.candidates.status, nextPhase(dir).name, readRun(dir).checkpoints.length], ['done', 'panel', 1]);
    assert.match((await pf(dir, 'start', '--resume', dir)).out, /다음 단계: panel/);
  });
}
for (const [name, edit, options, code, expected] of [
  ['no rules file', (dir) => rmSync(join(dir, 'panel-rules.json')), {}, 2, /추출 규칙이 없음/],
  ['one candidate only', (dir) => change(dir, 'panel-rules.json', (r) => r.candidates.pop()), {}, 1, /대안 1~2개/],
  ['four candidates', (dir) => change(dir, 'panel-rules.json', (r) => r.candidates.push({}, {})), {}, 1, /대안 1~2개/],
  ['no network', () => {}, { code: { plan: 3 } }, 3],
  ['a person twice in the result', () => {}, { picked: [candidate('A', 25, { members: Array(25).fill(candidate('A', 25).members[0]) }), candidate('B', 30)] }, 1, /uuid 중복/],
]) {
  test(`candidates stop with ${name}`, async (t) => {
    const dir = ready(t);
    edit(dir);
    const { setup, calls } = setupLike(options), r = await call('panel candidates', dir, setup);
    assert.equal(r.code, code);
    if (expected) assert.match(r.err, expected);
    assert.equal(readRun(dir).phases.candidates.status, calls.length ? 'failed' : 'pending');
  });
}
test('fetch goes on step by step: texts, names, summaries, and then it is done', async (t) => {
  const dir = await approved(t), { setup, calls } = setupLike(), go = () => call('panel fetch', dir, setup);
  const first = await go();
  assert.match(first.out, /private\/names\.json 에 적음/);
  assert.deepEqual([first.code, readRun(dir).phases.panel.status], [1, 'running'], 'work that remains is exit code 1');
  names(dir);
  const second = await go();
  assert.equal(second.code, 1);
  assert.match(second.out, /agents\/summary-<번호>\.json 에 씀[^\n]*panel\.json 의 summary 로 옮김\. 빈 사람: 모두\(25명\)/);
  assert.equal(readJson(join(dir, 'private/replaced/P25.json')).row.persona, 'P25 씨는 보고서를 씁니다.');
  assert.equal(readJson(join(dir, 'panel.json')).personas[0].nameCheck, 'replaced');
  summaries(dir);
  const last = await go();
  assert.equal(last.code, 0);
  assert.match(last.out, /패널 확정: 25명.*agents\/screens\//);
  assert.equal(readRun(dir).phases.panel.status, 'done');
  const kept = await go();
  assert.equal(kept.code, 0);
  assert.match(kept.out, /그대로 있어 건너뜀/);
  assert.deepEqual(calls, ['fetch'], 'the texts are fetched once');
  assert.equal(nextPhase(dir).name, 'opinions');
  assert.equal((await call('panel candidates', dir, setup)).code, 1, 'candidates stay after the answer');
});
test('fetch does not close the phase while a person lacks a summary or an approved assumption', async (t) => {
  const dir = await approved(t), { setup } = setupLike(), go = () => call('panel fetch', dir, setup);
  await go();
  names(dir);
  assert.match((await go()).out, /summary 로 옮김\. 빈 사람: 모두\(25명\)\n.*승인한 가정을 채움. 빠진 사람\n  career: 모두\(25명\)\n/);
  summaries(dir);
  change(dir, 'panel.json', (p) => { p.personas[2].assumptions = [{ ...CAREER, field: 'device' }]; });
  const r = await go();
  assert.equal(r.code, 1);
  assert.match(r.out, /빠진 사람\n  career: P03\n/);
  assert.doesNotMatch(r.out, /빈 사람|패널 확정/);
  change(dir, 'panel.json', (p) => { delete p.personas[2].assumptions; });
  assert.match((await go()).out, /빠진 사람\n  career: P03\n/);
  assert.equal(readRun(dir).phases.panel.status, 'running');
  change(dir, 'panel.json', (p) => { p.personas[2].assumptions = [CAREER]; });
  assert.match((await go()).out, /패널 확정: 25명/);
  assert.equal(readRun(dir).phases.panel.status, 'done');
});
test('the opinion agents get a file for each screen, without what the survey noted', async (t) => {
  const dir = await approved(t), { setup, calls } = setupLike(), go = () => call('panel fetch', dir, setup), file = join(dir, 'agents/screens/S01.json');
  await go();
  names(dir);
  await go();
  assert.equal(existsSync(file), false, 'only when the phase closes');
  summaries(dir);
  await go();
  const text = readFileSync(file, 'utf8'), at = { x: 1, y: 2, w: 30, h: 28 };
  assert.match(readFileSync(join(dir, 'screen-plan.json'), 'utf8'), /MARK-1[^]*MARK-2/);
  assert.doesNotMatch(text, /MARK|observed|cautions/);
  assert.deepEqual(JSON.parse(text), { schemaVersion: 1, screen: 'S01', summary: { title: '메모', viewport: 'desktop', tasks: ['저장'] },
    states: [{ key: 'a', caption: '처음', steps: [] }, { key: 'b', caption: '처음', steps: [{ do: 'click', selector: '#save' }] }],
    elements: [...['#box1', '#box2', '#box3'].map((selector) => ({ states: ['a'], selector, box: true, ...at })), { states: ['a', 'b'], selector: '#save', role: 'button', text: '저장', ...at, fontSize: '12px', contrast: 3.6 }, { states: ['b'], selector: '#name', role: 'textbox', placeholder: '이름', ...at }] });
  change(dir, 'screen-plan.json', (p) => { p.screens[0].id = 'S02'; });
  assert.equal((await go()).code, 0);
  assert.deepEqual([existsSync(file), existsSync(join(dir, 'agents/screens/S02.json'))], [false, true], 'made again for a changed plan, the old file is gone');
  assert.equal(calls.filter((c) => c === 'fetch').length, 1, 'the texts are not fetched again');
});
test('requests, transferred data and 429 answers of the setup skill are kept and added up, also when it fails', async (t) => {
  const { main } = await import(pathToFileURL(findSetup()).href), like = setupLike();
  // the line comes from the real program, which gets its answers here
  const measured = (stats, code = 0) => async (args, io) => {
    const client = { stats, json: async () => ({ data: {} }), get: async () => ({ body: Buffer.from('PAR1') }) };
    await main(['doctor'], { client, env: {}, loadDriver: async () => null, out: (l) => { for (const part of [l.slice(0, 5), l.slice(5), '\n']) io.stdout.write(part); } });
    return code || like.setup(args, io);
  };
  const dir = ready(t), metrics = (phase) => readRun(dir).phases[phase].metrics;
  assert.equal((await call('panel candidates', dir, measured({ requests: 40, bytes: 12170000, retries: 0, limited: 0 }))).code, 0);
  assert.deepEqual(metrics('candidates'), { requests: 40, transferredMB: 12.17, status429: 0 });
  await pf(dir, 'checkpoint', 'open', '1');
  await answer(dir, 1, { answer: 'approved' });
  assert.equal((await call('panel fetch', dir, measured({ requests: 9, bytes: 100000, retries: 3, limited: 4 }, 3))).code, 3);
  assert.deepEqual(metrics('panel'), { requests: 9, transferredMB: 0.1, status429: 4 });
  assert.equal((await call('panel fetch', dir, measured({ requests: 30, bytes: 200000, retries: 1, limited: 1 }))).code, 1, 'the names come next');
  assert.deepEqual(metrics('panel'), { requests: 39, transferredMB: 0.3, status429: 5 });
  assert.equal(validate('run', readRun(dir)).length, 0);
});
test('fetch takes the panel that was approved, and gets it again when a text is gone', async (t) => {
  const dir = await approved(t, { answer: 'changed', userText: '30명', changes: [{ target: 'D01', to: '30명' }], candidate: 'B' }), { setup, calls } = setupLike();
  await call('panel fetch', dir, setup);
  assert.equal(readJson(join(dir, 'panel.json')).personas.length, 30);
  rmSync(join(dir, 'private/P07.json'));
  await call('panel fetch', dir, setup);
  assert.deepEqual([calls, existsSync(join(dir, 'private/P07.json'))], [['fetch', 'fetch'], true]);
});
test('a fetch that stopped goes on with the approved panel, and candidates point to it', async (t) => {
  const dir = await approved(t), { setup } = setupLike();
  assert.equal((await call('panel fetch', dir, setupLike({ code: { fetch: 3 } }).setup)).code, 3);
  const again = await call('panel candidates', dir, setup);
  assert.equal(again.code, 1);
  assert.match(again.err, /후보안을 바꿀 수 없음\. 본문을 받다가 멈췄으면 panel fetch 를 다시 실행/);
  assert.match((await call('panel fetch', dir, setup)).out, /names\.json 에 적음/);
});
test('fetch does not start without the approval or after a change of it', async (t) => {
  const { setup, calls } = setupLike();
  assert.equal((await call('panel fetch', ready(t), setup)).code, 1);
  const dir = await approved(t);
  change(dir, 'approval-1.json', (a) => { a.approvedPanel.rule.size = 40; });
  assert.match((await call('panel fetch', dir, setup)).err, /승인 뒤 바뀜/);
  assert.deepEqual(calls, []);
});
for (const [name, options, edit, code, expected] of [
  ['another seed', { spoil: (p) => { p.source.seed = '8'; } }, null, 1, /승인한 규칙, 시드, SHA, 원천, 명단과 다름/], ['another source', { spoil: (p) => { p.source.origin = { ...p.source.origin, kind: 'import', bundleSha256: 'c'.repeat(64) }; } }, null, 1, /다름/], ['another rule', { spoil: (p) => { p.ruleSha256 = 'x'; } }, null, 1, /다름/], ['another person', { spoil: (p) => { p.personas[3].uuid = 'other'; } }, null, 1, /다름/], ['a missing person', { spoil: (p) => p.personas.pop() }, null, 1, /다름/],
  ['no network', { code: { fetch: 3 } }, null, 3], ['a name that is not in the text', {}, (dir) => { names(dir); change(dir, 'private/names.json', (n) => { n.people[0].names = ['박나래']; }); }, 1, /원문에 그대로 있지 않은/],
  ['a name in a summary', {}, (dir) => { names(dir); summaries(dir); change(dir, 'panel.json', (p) => { p.personas[1].summary = '나래 씨'; }); }, 1, /panel\.json: P01 의 이름 일부/],
]) {
  test(`fetch stops with ${name}`, async (t) => {
    const dir = await approved(t), { setup } = setupLike(options);
    if (edit) { await call('panel fetch', dir, setup); edit(dir); }
    const r = await call('panel fetch', dir, setup);
    assert.equal(r.code, code);
    if (expected) assert.match(r.err, expected);
    assert.notEqual(readRun(dir).phases.panel.status, 'done');
  });
}
test('both commands refuse an extra argument', async (t) => {
  for (const c of Object.keys(commands)) assert.equal((await call(c, ready(t), null, ['x'])).code, 2);
});

// ---------- the real setup skill, with a bundle and without a network ----------

const home = mkdtempSync(join(tmpdir(), 'pf-panel-'));
let hub;
before(async () => { hub = await startHub(); });
after(async () => { await hub?.close(); rmSync(home, { recursive: true, force: true }); });

/** The setup skill as pf.mjs calls it. Without `online` nothing listens where the data is. */
const real = (folder, online) => (args, { stdout }) => {
  const env = childEnv(folder, online ? { hub } : { HF_ENDPOINT: 'http://127.0.0.1:9', PERSONA_SOURCE_ROWS_ENDPOINT: 'http://127.0.0.1:9' }), out = (l) => { stdout.write(`${l}\n`); };
  return personaSource(args, { env, attachedDir: join(folder, 'none'), out, err: out });
};
/** Makes a bundle on one PC and registers it on another, which has no network. `add` does that again and gives its number. */
async function offline(args) {
  const folder = mkdtempSync(join(home, 'pc-')), file = join(folder, 'people.json.gz'), setup = real(folder), out = [];
  const say = async (list, use = setup) => { out.length = 0; const code = await use(list, { stdout: { write: (s) => { out.push(s); } } }); assert.equal(code, 0, out.join('')); return out.join(''); };
  const add = async (list) => {
    rmSync(file, { force: true });
    await say(['export', ...list, '--out', file], real(folder, true));
    return /묶음 ([0-9a-f]{12})/.exec(await say(['import', file]))[1];
  };
  return { setup, say, add, id: await add(args) };
}
const RULE = { country: 'Korea', audience: '시험용 대상', workforce: false, bands: [[20, 34], [35, 49], [50, 64]], size: 30, assumptionFields: ['career'] };
const setRules = (dir, ...rules) => writeJson(join(dir, 'panel-rules.json'), { candidates: rules.map((r, i) => ({ id: 'ABC'[i], recommended: !i, seed: 's1', rule: { ...RULE, ...r } })) });
const NARROW = { bands: [[20, 20]] }; // the test set has only one sex of that age

test('a rule with missing people goes from checkpoint 1 to the finished panel without a network', async (t) => {
  const { setup, id } = await offline(['Korea', '--people', '960']), dir = ready(t), go = () => call('panel fetch', dir, setup);
  setRules(dir, NARROW, {});
  const planned = await call('panel candidates', dir, setup);
  assert.equal(planned.code, 0, planned.out + planned.err);
  assert.equal(readRun(dir).phases.candidates.metrics.requests, 0);
  const { out } = await pf(dir, 'checkpoint', 'open', '1');
  assert.match(out, new RegExp(`원천: 등록한 묶음 ${id}, 묶음 960명, 전체 960행`));
  assert.match(out, /부족한 칸: 20-20 \S+ \d+\/15명/);
  assert.equal((await answer(dir, 1, { answer: 'approved' })).code, 0);
  assert.match((await go()).out, /names\.json 에 적음/);
  writeJson(join(dir, 'private/names.json'), { schemaVersion: 1, people: readJson(join(dir, 'panel.json')).personas.map((p) => ({ id: p.id, names: [], recheck: '시험용 글이라 이름이 없음' })) });
  await go();
  summaries(dir);
  const last = await go(), panel = readJson(join(dir, 'panel.json')), made = new Set(peopleOf('Korea', 'train').map((p) => p.uuid));
  assert.equal(last.code, 0, last.out + last.err);
  assert.equal(panel.personas.length + panel.shortage.reduce((n, s) => n + s.want - s.got, 0), 30);
  assert.ok(panel.personas.length > 0 && panel.shortage.length > 0 && panel.personas.every((p) => made.has(p.uuid)));
  assert.equal(panel.source.origin.kind, 'import');
});
test('after the approval another source of the same people is refused', async (t) => {
  const { setup } = await offline(['Korea', '--people', '960']), dir = ready(t);
  setRules(dir, {}, { size: 36 });
  await call('panel candidates', dir, setup);
  await pf(dir, 'checkpoint', 'open', '1');
  await answer(dir, 1, { answer: 'approved' });
  change(dir, 'panel-candidates.json', (d) => { d.candidates[0].origin = { ...d.candidates[0].origin, kind: 'network', bundleSha256: null }; });
  const r = await call('panel fetch', dir, setup);
  assert.equal(r.code, 1);
  assert.match(r.err, /승인 뒤 바뀜/);
  assert.equal(existsSync(join(dir, 'panel.json')), false);
});
test('a bundle made for the rules of a run gives every candidate people of its own rule, and a rule it does not cover is not recorded', async (t) => {
  const dir = ready(t);
  setRules(dir, {}, { workforce: true, bands: [[20, 40]] });
  const { setup, say, add, id } = await offline(['--rule', join(dir, 'panel-rules.json')]);
  await say(['use', 'Korea', '--source', id, '--run', dir]);
  assert.deepEqual(validate('source', readJson(join(dir, 'source.json'))), []);
  const r = await call('panel candidates', dir, setup);
  assert.equal(r.code, 0, r.out + r.err);
  const [a, b] = readJson(join(dir, 'panel-candidates.json')).candidates;
  assert.equal(a.origin.bundleSha256, b.origin.bundleSha256);
  assert.ok(b.members.every((m) => m.age <= 40 && !/무직|구직중/.test(m.occupation)));
  await pf(dir, 'checkpoint', 'open', '1');
  writeJson(join(dir, 'answer.json'), { answer: 'changed', answeredBy: 'test', userText: '더 넓게', changes: [{ target: 'D01', to: '넓게' }], rule: { ...a.rule, bands: [[20, 70]] } });
  const changed = () => call('checkpoint answer', dir, setup, ['1'], { answer: 'answer.json' }), wide = await changed();
  assert.notEqual(wide.code, 0);
  assert.match(wide.out + wide.err, /덮지 않음[^]*답은 기록하지 않았고 확인 1은 열린 채임/);
  await say(['use', 'Korea', '--source', await add(['Korea', '--people', '960']), '--run', dir]);
  const other = await changed();
  assert.equal(other.code, 1, other.out + other.err);
  assert.match(other.err, /다른 원천에서 뽑음[^]*답은 기록하지 않았고[^]*panel candidates 부터/);
  assert.equal(existsSync(join(dir, 'approval-1.json')), false);
});
