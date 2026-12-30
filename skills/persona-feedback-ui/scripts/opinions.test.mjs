// opinions assign, opinions check and items check: who is asked about what, the rules on top of the contracts, freezing,
// names, and the phases they close.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { hashJson, readJson, readRun, updateRun, writeJson } from './lib/run-state.mjs';
import { change, item, pf, present, proposalRun } from './checkpoint-fixtures.mjs';
import { countedVoices } from './lib/counted-voices.mjs';
import { otherChange } from './lib/other-change.mjs';
import { loadRun } from './lib/schema.mjs';

const opinionsOf = (dir) => readJson(join(dir, 'opinions.json'));
const open = (f) => { f['opinions.json'].frozenSha256 = ''; f['opinions.json'].opinions[1].text = '조회할 곳을 못 찾겠음'; };
const again = (f, verdict = 'confirmed') => { Object.assign(f['opinions.json'].opinions[0], { attempt: 2, verdict, verdictReason: '화면에 없음' }); f['opinions.json'].discarded = [{ id: 'O01', text: '버린 글', reason: '없는 문구' }]; };

test('opinions check passes, freezes, closes its two phases and leaves them alone the next time', async (t) => {
  const dir = proposalRun(t, open);
  const r = await pf(dir, 'opinions', 'check');
  assert.deepEqual([r.code, readRun(dir).phases.opinions.status, readRun(dir).phases.verdicts.status], [0, 'done', 'pending'], r.err);
  assert.match((await pf(dir, 'opinions', 'check', '--freeze')).out, /의견 동결/);
  const o = opinionsOf(dir), { phases } = readRun(dir);
  assert.equal(o.frozenSha256, hashJson(o.opinions));
  assert.equal(phases.verdicts.status, 'done');
  assert.equal((await pf(dir, 'items', 'check')).code, 0);
  assert.equal(readRun(dir).phases.items.status, 'done');
  assert.equal((await pf(dir, 'opinions', 'check', '--freeze')).code, 0);
  assert.deepEqual(readRun(dir).phases.verdicts, phases.verdicts);
  assert.equal((await pf(dir, 'opinions', 'check', 'x')).code, 2);
});
test('an opinion made again once passes with the record of the first one, also when it is still not found', async (t) => {
  for (const verdict of ['confirmed', 'not-found']) {
    const dir = proposalRun(t, (f) => { open(f); again(f, verdict); }), r = await pf(dir, 'opinions', 'check', '--freeze');
    assert.equal(r.code, 0, r.err);
  }
});
for (const [name, edit, expected, freeze] of [
  ['a task nobody was asked about', (f) => { f['assignments.json'].rows[1].task = '저장'; }, /배정도 사유도 없는 과업: S01 조회/],
  ['a task that is left out for "없음"', (f) => { f['assignments.json'].rows[1].task = '저장'; f['assignments.json'].uncoveredScreens = [{ screen: 'S01', reason: '없음' }]; }, /배정도 사유도 없는 과업: S01 조회/],
  ['a second opinion that is not found for "N/A"', (f) => { again(f, 'not-found'); f['opinions.json'].opinions[0].verdictReason = 'N/A'; }, /판정의 까닭이 없음: O01\. 검토 에이전트에 다시 맡겨/, true],
  ['a task the screen does not have', (f) => { f['assignments.json'].rows.push({ personaId: 'P01', screen: 'S01', task: '삭제' }); }, /화면의 과업이 아닌 글이 있음: S01 삭제/],
  ['an opinion about another screen', (f) => {
    const s = f['screen-plan.json'].screens; s.push({ ...structuredClone(s[0]), id: 'S02' }); f['assignments.json'].uncoveredScreens = [{ screen: 'S01', reason: '인원 부족' }];
    f['assignments.json'].rows = [{ personaId: 'P01', screen: 'S02', task: '저장' }, { personaId: 'P02', screen: 'S02', task: '조회' }]; f['previews.json'].combination.statesChecked = 2;
  }, /O01 이 배정하지 않은 화면을 말함: P01 S01/],
  ['a second attempt without the first text', (f) => { again(f); f['opinions.json'].discarded = []; }, /2번째 의견인데 버린 원문의 기록이 0건/],
  ['two dropped texts for one attempt', (f) => { again(f); f['opinions.json'].discarded.push({ id: 'O01', text: '또', reason: 'x' }); }, /기록이 2건/],
  ...['없음', '-', '해당 없음', 'none'].map((none) => [`a dropped text with "${none}" as the reason`, (f) => { open(f); again(f); f['opinions.json'].discarded[0].reason = none; }, /버린 까닭이 없음: O01\. [^\n]*reason 으로 적고 opinions check 를 다시 실행/]),
  ['a dropped text of nobody', (f) => { f['opinions.json'].discarded = [{ id: 'O09', text: 'x', reason: 'x' }]; }, /의견이 없음: O09/],
  ['two opinions with the same words', (f) => { const [a, b] = f['opinions.json'].opinions; b.text = `${a.text} `; }, /O02 의 글이 O01 의 글과 같음\. P02 의 의견을 다시 받음/],
  ['a wrong opinion that was not made again', (f) => Object.assign(f['opinions.json'].opinions[0], { verdict: 'not-found', verdictReason: '없는 문구' }), /한 번 다시 만들지 않음: O01/, true],
  ['a description where the element of the evidence belongs', (f) => Object.assign(f['opinions.json'].opinions[0], { verdict: '', evidence: { kind: 'element', value: '저장 단추가 작음' } }), /O01 이 근거로 든 요소가 화면에 없음: 저장 단추가 작음\. .*value 에 agents\/screens\/S01\.json 의 selector 를 글자 그대로/],
  ['a description as the evidence of a screen without a problem', (f) => Object.assign(f['opinions.json'].opinions[0], { stance: 'no-issue', evidence: { kind: 'element', value: '단추가 큼' } }), /O01 이 근거로 든 요소가 화면에 없음: 단추가 큼\. /],
  ['a name in an opinion', (f) => { f['opinions.json'].opinions[0].text = '나래는 저장을 모르겠음'; }, /opinions\.json: P01 의 이름 일부 1곳/],
  ['a name in a summary', (f) => { f['panel.json'].personas[1].summary = '이다온 씨'; }, /panel\.json: P02 의 이름/],
]) {
  test(`opinions check fails with ${name}`, async (t) => {
    const dir = proposalRun(t, (f) => { open(f); edit(f); }), r = await pf(dir, 'opinions', 'check', ...(freeze ? ['--freeze'] : []));
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, expected);
    assert.equal(opinionsOf(dir).frozenSha256, '');
    assert.equal(readRun(dir).phases.opinions.status, 'pending');
  });
}
test('an element as evidence passes with its selector, before the verdict and without a problem', async (t) => {
  for (const more of [{ verdict: '' }, { stance: 'no-issue' }, { verdict: 'not-found', verdictReason: '없음', evidence: { kind: 'element', value: '#gone' } }]) {
    const dir = proposalRun(t, (f) => { open(f); Object.assign(f['opinions.json'].opinions[0], { evidence: { kind: 'element', value: '#save' }, ...more }); }), r = await pf(dir, 'opinions', 'check');
    assert.equal(r.code, 0, r.err);
  }
});
test('two people who find no problem may use the same words, and texts that are frozen are not asked for again', async (t) => {
  const same = (stance) => (f) => { open(f); for (const o of f['opinions.json'].opinions.slice(0, 2)) Object.assign(o, { stance, text: '막히는 곳 없음' }); };
  assert.equal((await pf(proposalRun(t, same('no-issue')), 'opinions', 'check')).code, 0);
  const old = proposalRun(t, (f) => { same('issue')(f); f['opinions.json'].frozenSha256 = hashJson(f['opinions.json'].opinions); }), r = await pf(old, 'opinions', 'check');
  assert.equal(r.code, 0, r.err);
});
test('a wrong opinion passes until it is frozen', async (t) => {
  const dir = proposalRun(t, (f) => { open(f); Object.assign(f['opinions.json'].opinions[0], { verdict: 'not-found', verdictReason: '없는 문구' }); });
  assert.equal((await pf(dir, 'opinions', 'check')).code, 0);
});
test('a screen named as uncovered needs no person', async (t) => {
  const dir = proposalRun(t, (f) => { open(f); f['assignments.json'].rows[1].task = '저장'; f['assignments.json'].uncoveredScreens = [{ screen: 'S01', reason: '조회는 인원이 모자람' }]; });
  assert.equal((await pf(dir, 'opinions', 'check')).code, 0);
});
test('the observations given at the start have to be there as given', async (t) => {
  const dir = proposalRun(t, open), given = { id: 'U01', text: '글자가 작음', source: '면담' };
  updateRun(dir, (r) => { r.request.observations = [given]; });
  assert.match((await pf(dir, 'opinions', 'check')).err, /받은 관찰이 빠지거나 바뀜: U01/);
  change(dir, 'opinions.json', (o) => { o.userObservations = [given]; });
  assert.equal((await pf(dir, 'opinions', 'check')).code, 0);
});
for (const [name, edit, expected] of [
  ['opinions that are not frozen', open, /의견을 동결하지 않음/], ['four candidates for a question', (f) => { for (const d of f['decisions-2.json'].decisions.slice(0, 4)) d.askCandidate = true; }, /3개까지임: 4개/],
  ['a name in an item', (f) => { f['items.json'].items[0].title = '김나래의 불편'; }, /items\.json: P01 의 이름 1곳/], ['a wrong text before', (f) => { f['items.json'].items[2].wording[0].before = '없는 값'; }, /before 가 화면의 값과 다름/],
]) {
  test(`items check fails with ${name}`, async (t) => {
    const dir = proposalRun(t, edit), r = await pf(dir, 'items', 'check');
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, expected);
    assert.equal(readRun(dir).phases.items.status, 'pending');
  });
}
const seen = (f) => { f['screen-plan.json'].screens[0].observed = ['저장한 시각이 없음', '글씨가 흐림']; f['opinions.json'].userObservations = [{ id: 'U01', text: '전화가 많음', source: '' }]; };
test('items check names every finding without an item or a reason at once, together with the other problems', async (t) => {
  const dir = proposalRun(t, (f) => { seen(f); delete f['items.json'].excluded; f['items.json'].items[2].wording[0].before = '없는 값'; }), r = await pf(dir, 'items', 'check');
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, /before 가 화면의 값과 다름[^]*지적 4건\. .*excluded 에 번호, 까닭, coveredBy 를 적음\. '없음' 은 까닭이 아님\n {2}O02\t무엇을 저장하는지 모르겠음\n {2}U01\t전화가 많음\n {2}S01:observed1\t저장한 시각이 없음\n {2}S01:observed2\t글씨가 흐림\n/);
  assert.doesNotMatch(r.err, /O01\t/);
  change(dir, 'items.json', (v) => { v.items[2].wording[0].before = '저장'; v.items[0].observed = ['S01:observed2']; v.excluded = [{ sources: ['O02', 'U01', 'S01:observed1'], why: '업무 규칙을 화면에서 알 수 없음', coveredBy: '' }]; });
  change(dir, 'items.json', (v) => { v.excluded[0].why = '없음'; });
  assert.match((await pf(dir, 'items', 'check')).err, /지적 3건\. /);
  change(dir, 'items.json', (v) => { v.excluded[0].why = '업무 규칙을 화면에서 알 수 없음'; });
  const good = await pf(dir, 'items', 'check');
  assert.equal(good.code, 0, good.err);
  change(dir, 'items.json', (v) => { v.excluded[0].why = '없음'; });
  assert.equal((await pf(dir, 'items', 'check')).code, 0, 'a step that is closed stays closed');
});
test('an opinion without a problem, or not found on the screen, needs no reason; one about the whole screen does', async (t) => {
  for (const [more, code] of [[{ stance: 'no-issue' }, 0], [{ verdict: 'not-found', verdictReason: '여섯 자리라는 전제가 화면에 없음' }, 0], [{ verdict: 'screen-wide' }, 1]]) {
    const dir = proposalRun(t, (f) => { const o = f['opinions.json']; Object.assign(o.opinions[1], more); o.frozenSha256 = hashJson(o.opinions); f['items.json'].excluded = []; }), r = await pf(dir, 'items', 'check');
    assert.equal(r.code, code, r.err);
  }
});
test('a finding that another item mends goes into that item, and a list that does not say so is sent back', async (t) => {
  const dir = proposalRun(t), check = () => pf(dir, 'items', 'check'), by = (coveredBy) => change(dir, 'items.json', (v) => { v.excluded[0].coveredBy = coveredBy; });
  by(undefined);
  assert.match((await check()).err, /excluded 의 coveredBy 가 없음: O02\. 그 지적을 함께 고치는 항목이 있으면 그 번호\(예: "S01-1"\), 없으면 "" 을 적음/);
  by('S09-9');
  assert.match((await check()).err, /coveredBy 에 적은 항목이 없음: S09-9\(O02\)/);
  by('S01-3');
  assert.match((await check()).err, /S01-3 이 함께 고치는 지적이 excluded 에 있음: O02\. S01-3 의 opinions[^\n]*excluded 에서 뺌\. 다른 화면의 지적도/);
  updateRun(dir, (r) => { r.phases.items.status = 'done'; });
  assert.equal((await check()).code, 0, 'a step that is closed stays closed');
  updateRun(dir, (r) => { r.phases.items.status = 'pending'; });
  change(dir, 'items.json', (v) => { v.items[2].opinions.push('O02'); v.excluded = []; });
  const { code, err } = await check();
  assert.equal(code, 0, err);
});
test('a run of an older version, which closed the step without the list, goes on', async (t) => {
  const dir = proposalRun(t, (f) => { seen(f); delete f['items.json'].excluded; });
  updateRun(dir, (r) => { r.phases.items.status = 'done'; });
  assert.equal((await pf(dir, 'items', 'check')).code, 0);
});
for (const [name, edit, expected] of [
  ['a number that is not there', (v) => { v.excluded.push({ sources: ['O09', 'S01:observed1'], why: 'x' }); }, /의견이나 관찰이 없음: O09\n[^]*의견이나 관찰이 없음: S01:observed1/],
  ['a finding of an item', (v) => { v.excluded.push({ sources: ['O01'], why: 'x' }); }, /항목에 넣었는데 excluded 에도 있음: O01/],
  ['the same finding twice', (v) => { v.excluded.push({ sources: ['O02'], why: 'x' }); }, /excluded 의 번호 중복: O02/],
  ['no reason', (v) => { v.excluded[0].why = ''; }, /excluded\[0\]\.why: 빈 값이 아닌/],
  ['an observation that an item made up', (v) => { v.items[0].observed = ['S01:observed3']; }, /S01-1 의 observed 가 없음: S01:observed3/],
  ['an opinion among the observations of the search', (v) => { v.items[0].observed = ['O02']; }, /observed\[0\]: S01:observed1 형식/],
]) {
  test(`items check refuses a list with ${name}`, async (t) => {
    const r = await pf(proposalRun(t, (f) => edit(f['items.json'])), 'items', 'check');
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, expected);
  });
}
test('three candidates for a question pass, and a changed item is recorded again', async (t) => {
  const dir = proposalRun(t, (f) => { for (const d of f['decisions-2.json'].decisions.slice(0, 3)) d.askCandidate = true; });
  assert.equal((await pf(dir, 'items', 'check')).code, 0);
  const before = readRun(dir).phases.items.outputs['items.json'], items = readJson(join(dir, 'items.json'));
  items.items.find((x) => x.id === item(1)).title = '새 제목';
  writeJson(join(dir, 'items.json'), items);
  assert.equal((await pf(dir, 'items', 'check')).code, 0);
  assert.notEqual(readRun(dir).phases.items.outputs['items.json'], before);
});

// ---------- opinions assign ----------

const two = (n) => String(n).padStart(2, '0');
/** A run with `ages.length` people and one screen for each { tasks, elements }. A name of an element is its selector. */
function peopleRun(t, ages, screens) {
  return proposalRun(t, (f) => {
    open(f);
    const [p] = f['panel.json'].personas, [s] = f['screen-plan.json'].screens;
    f['panel.json'].personas = ages.map((age, n) => ({ ...structuredClone(p), id: `P${two(n + 1)}`, uuid: `u${n + 1}`, rawRef: `private/P${two(n + 1)}.json`, facts: { ...p.facts, age } }));
    f['screen-plan.json'].screens = screens.map(({ tasks }, n) => ({ ...structuredClone(s), id: `S${two(n + 1)}`, title: `화면 ${n + 1}`, priority: n + 1, tasks }));
    screens.forEach(({ elements }, n) => { f[`agents/screens/S${two(n + 1)}.json`] = { elements: [{ selector: '#frame', box: true }, ...elements.map((selector) => ({ selector }))] }; });
    delete f['assignments.json'];
    delete f['opinions.json'];
  });
}
const names = (letter, n) => Array.from({ length: n }, (_, i) => `#${letter}${i}`);
const tableOf = (dir) => readJson(join(dir, 'assignments.json'));
const onScreen = (dir, id) => tableOf(dir).rows.filter((r) => r.screen === id);

test('opinions assign gives a screen with few elements few people, and every screen young and old ones', async (t) => {
  // the people of a panel are numbered from young to old; what lies under the dialog of S02 is not counted again
  const ages = Array.from({ length: 25 }, (_, n) => 20 + 2 * n), list = names('a', 16);
  const dir = peopleRun(t, ages, [{ tasks: ['찾기'], elements: list }, { tasks: ['예약'], elements: [...list, ...names('b', 7)] }, { tasks: ['확인'], elements: names('c', 3) }]);
  const r = await pf(dir, 'opinions', 'assign');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(['S01', 'S02', 'S03'].map((id) => onScreen(dir, id).length), [15, 7, 3]);
  assert.equal(new Set(tableOf(dir).rows.map((x) => x.personaId)).size, 25);
  assert.deepEqual(tableOf(dir).uncoveredScreens, []);
  for (const id of ['S01', 'S02', 'S03']) {
    const of = onScreen(dir, id).map((x) => ages[Number(x.personaId.slice(1)) - 1]);
    assert.ok(Math.min(...of) < 40 && Math.max(...of) >= 58, `${id} ${of}`);
  }
  assert.match(r.out, /S03 화면 3: 3명\(\d+~\d+세\)/);
  const first = JSON.stringify(tableOf(dir));
  assert.equal((await pf(dir, 'opinions', 'assign')).code, 0);
  assert.equal(JSON.stringify(tableOf(dir)), first);
});
test('opinions assign asks somebody about each task, and names the tasks left when there are too few people', async (t) => {
  const dir = peopleRun(t, [20, 40, 60], [{ tasks: ['가', '나'], elements: names('a', 1) }, { tasks: ['다'], elements: names('b', 30) }]);
  assert.equal((await pf(dir, 'opinions', 'assign')).code, 0);
  assert.deepEqual(tableOf(dir).rows.map((r) => r.task).sort(), ['가', '나', '다']);
  const few = peopleRun(t, [20, 40], [{ tasks: ['가'], elements: names('a', 1) }, { tasks: ['나', '다'], elements: names('b', 1) }, { tasks: ['라'], elements: [] }]);
  assert.equal((await pf(few, 'opinions', 'assign')).code, 0);
  assert.deepEqual(tableOf(few).rows.map((r) => r.task).sort(), ['가', '나']);
  assert.deepEqual(tableOf(few).uncoveredScreens, [{ screen: 'S02', reason: '인원 2명이 모자라 배정하지 못한 과업: 다' }, { screen: 'S03', reason: '인원 2명이 모자라 배정하지 못한 과업: 라' }]);
});
test('opinions assign keeps a table that opinions were given for, and needs the files of panel fetch', async (t) => {
  const dir = proposalRun(t, open), before = JSON.stringify(tableOf(dir)), r = await pf(dir, 'opinions', 'assign');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /받은 의견이 있어 그대로 둠/);
  assert.equal(JSON.stringify(tableOf(dir)), before);
  const bare = peopleRun(t, [20], [{ tasks: ['가'], elements: [] }]);
  rmSync(join(bare, 'agents'), { recursive: true });
  assert.match((await pf(bare, 'opinions', 'assign')).err, /S01\.json\. panel fetch 를 먼저 끝냄/);
});

// ---------- the same element again and again ----------

const TEXTS = ['퇴근길이라 급한데 어디로 가는지 모르겠어요', '손주와 함께 쓰는데 뜻이 헷갈려요', '점심에 잠깐 보는데 무슨 말인지 몰라요', '야간 근무 뒤라 어디인지 안 보여요', '거래처에 보내야 하는데 끝난 건지 모르겠어요'];
/** `people` people on S01; those in `on` name `#save` as a problem, the others nothing. */
const crowded = (people, on) => (f) => {
  open(f);
  const [p] = f['panel.json'].personas, [o] = f['opinions.json'].opinions, ids = Array.from({ length: people }, (_, n) => two(n + 1));
  f['panel.json'].personas = ids.map((n) => ({ ...structuredClone(p), id: `P${n}`, uuid: `u${n}`, rawRef: `private/P${n}.json` }));
  for (const n of ids.slice(2)) f[`private/P${n}.json`] = { ...f['private/P01.json'], id: `P${n}`, uuid: `u${n}` };
  f['private/names.json'].people = ids.map((n) => ({ id: `P${n}`, names: [n === '02' ? '이다온' : '김나래'] }));
  f['assignments.json'].rows = ids.map((n, i) => ({ personaId: `P${n}`, screen: 'S01', task: ['저장', '조회'][i % 2] }));
  f['opinions.json'].opinions = ids.map((n, i) => ({ ...structuredClone(o), id: `O${n}`, personaId: `P${n}`, selector: '#save', verdict: '', ...(i < on ? { stance: 'issue', text: TEXTS[i % 5] + (i > 4 ? ` ${i}` : '') } : { stance: 'no-issue', text: '막히는 곳 없음' }) }));
};
test('opinions check sends back who is too many on one element, and leaves three of them however many people there are', async (t) => {
  for (const [people, on, back] of [[2, 2, null], [3, 3, 'P03\\(O03\\)'], [5, 3, null], [5, 5, 'P04\\(O04\\), P05\\(O05\\)'], [10, 3, null], [20, 5, 'P04\\(O04\\), P05\\(O05\\)']]) {
    const dir = proposalRun(t, crowded(people, on)), r = await pf(dir, 'opinions', 'check');
    assert.equal(r.code, back ? 1 : 0, `${on} of ${people}: ${r.err}`);
    if (back) assert.match(r.err, new RegExp(`S01 #save: ${on}명이 지적함\\..*다시 받을 사람: ${back}\\n`));
  }
});
test('nobody is asked again twice: the same people are named until they answer, and any other answer is kept', async (t) => {
  const dir = proposalRun(t, crowded(5, 5)), say = (n, more) => change(dir, 'opinions.json', (v) => { Object.assign(v.opinions[n], more); });
  const first = (await pf(dir, 'opinions', 'check')).err;
  assert.equal((await pf(dir, 'opinions', 'check')).err, first);
  say(3, { text: '주말에만 오는데 다음에 뭘 할지 안 나와요' }); // still about the same element
  assert.match((await pf(dir, 'opinions', 'check', '--freeze')).err, /다시 받을 사람: P05\(O05\)\n/);
  say(4, { stance: 'no-issue', text: '더 볼 곳 없음' });
  const r = await pf(dir, 'opinions', 'check');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /알림: S01 #save: 4명이 지적함\. 이미 다시 받았으므로 그대로 둠/);
  assert.equal(readRun(dir).phases.opinions.status, 'done');
});
test('opinions that are frozen are not sent back', async (t) => {
  const dir = proposalRun(t, (f) => { crowded(5, 5)(f); const o = f['opinions.json']; for (const x of o.opinions) x.verdict = 'confirmed'; o.frozenSha256 = hashJson(o.opinions); });
  const r = await pf(dir, 'opinions', 'check');
  assert.equal(r.code, 0, r.err);
});

// ---------- what the agents are told ----------

const briefsIn = (text) => [...text.matchAll(/ {2}다음 파일을 읽고 적힌 대로 함: (.*)/g)].map((m) => m[1]);
const ruleLines = (heading) => readFileSync(new URL('../references/opinions.md', import.meta.url), 'utf8').split(/\r?\n/).filter((l, i, all) => i > all.indexOf(heading) && i < all.indexOf('### 합치기') && /^ {2}(?:\d\.|-) /.test(l)).filter((l) => l.length > 8);

test('opinions assign writes what each agent is told, with every rule, its people and their screens, and prints one line for each', async (t) => {
  const dir = peopleRun(t, Array.from({ length: 27 }, (_, n) => 20 + n), [{ tasks: ['찾기'], elements: names('a', 16) }, { tasks: ['예약'], elements: names('b', 7) }]);
  change(dir, 'screen-plan.json', (v) => { v.screens[0].states = ['a', 'floor2', 'dialog'].map((key) => ({ ...v.screens[0].states[0], key, caption: `모습 ${key}` })); });
  writeJson(join(dir, 'shots/cur/index.json'), { states: [{ screen: 'S01', key: 'floor2', tiles: [{ file: 'shots/cur/S01-floor2.webp' }] }] });
  const r = await pf(dir, 'opinions', 'assign'), files = briefsIn(r.out), texts = files.map((f) => readFileSync(f, 'utf8'));
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /의견 에이전트 5개에 아래 한 줄씩을 그대로 맡김\(함께 띄움\)\. 할 일을 세션의 말로 옮기거나 줄이거나 더하지 않음\n/);
  const people = texts.map((s) => [...s.matchAll(/^### (P\d\d)$/gm)].map((m) => m[1]));
  assert.deepEqual(people.flat(), tableOf(dir).rows.map((x) => x.personaId), 'in the order of the table');
  assert.ok(people.every((p) => p.length >= 4 && p.length <= 6), people.map((p) => p.length).join());
  const rules = ruleLines('### 의견 에이전트').filter((l) => !/받는|주지 않는/.test(l));
  assert.ok(rules.length >= 10 && rules.some((l) => l.includes('앞사람이 같은 까닭으로 말한 요소는 다시 고르지 않는다')));
  for (const [i, s] of texts.entries()) {
    for (const l of rules) assert.ok(s.includes(l), l);
    assert.ok(s.includes(join(dir, `agents/opinions-0${i + 1}.json`)) && s.includes('"shotRef"') && s.includes(join(dir, 'private/replaced', `${people[i][0]}.json`)));
    assert.doesNotMatch(s, /names\.json|screen-plan\.json 을|private[\\/]P\d/);
  }
  assert.ok(texts[0].includes(`\`floor2\`(모습 floor2): ${join(dir, 'shots/cur/S01-floor2.webp')}`));
  // side by side, the people of a screen begin at different places
  const starts = texts.flatMap((s) => [...s.matchAll(/- 화면: (S\d\d)\n[^]*?- 먼저 볼 상태: (.*)\n- 먼저 볼 것: (.*)/g)].map((m) => m.slice(1).join(' ')));
  const first = starts.filter((s) => s.startsWith('S01')).slice(0, 15);
  assert.equal(new Set(first).size, 15);
});
test('opinions assign, run again when some opinions are there, names the agents that are left', async (t) => {
  const dir = peopleRun(t, Array.from({ length: 10 }, (_, n) => 20 + n), [{ tasks: ['찾기'], elements: names('a', 3) }]);
  const [one, two] = briefsIn((await pf(dir, 'opinions', 'assign')).out), before = readFileSync(two, 'utf8');
  writeJson(join(dir, 'agents/opinions-01.json'), { opinions: [] });
  const r = await pf(dir, 'opinions', 'assign');
  assert.deepEqual(briefsIn(r.out), [two], one);
  assert.equal(readFileSync(two, 'utf8'), before);
});
test('who is asked again gets one brief with the reason, the first words and what is taken; an answer that is there is not asked for twice', async (t) => {
  const dir = proposalRun(t, (f) => { crowded(6, 5)(f); f['opinions.json'].opinions[5].stance = 'issue'; Object.assign(f['opinions.json'].opinions[5], { selector: '#list', objectLabel: '목록', text: '목록이 비었는데 까닭이 없어요' }); });
  const r = await pf(dir, 'opinions', 'check'), [file, ...more] = briefsIn(r.err), s = readFileSync(file, 'utf8');
  assert.equal(r.code, 1);
  assert.deepEqual(more, []);
  assert.deepEqual([...s.matchAll(/^### (P\d\d)$/gm)].map((m) => m[1]), ['P04', 'P05']);
  assert.match(s, /다시 받는 까닭: 5명이 같은 요소\(#save\)를 지적함\n- 먼저 낸 의견: "야간 근무 뒤라/);
  const taken = s.split('## 이미 나온 말')[1].split('## 사람')[0];
  for (const words of [...TEXTS.slice(0, 3), '`#list`(목록): "목록이 비었는데 까닭이 없어요"']) assert.ok(taken.includes(words), words);
  assert.ok(!taken.includes(TEXTS[3]) && s.includes(join(dir, 'agents/opinions-redo-01.json')));
  assert.equal(briefsIn((await pf(dir, 'opinions', 'check')).err)[0], file, 'nobody answered yet');
  writeJson(join(dir, 'agents/opinions-redo-01.json'), { opinions: [{ personaId: 'P04', text: '주말에만 오는데 다음 일이 안 나와요' }, { personaId: 'P05', text: '전화로 물어볼 번호가 없어요' }] });
  const there = await pf(dir, 'opinions', 'check');
  assert.deepEqual(briefsIn(there.err), []);
  assert.match(there.err, /다시 맡기지 않고 opinions\.json 에 그대로 옮김: O04\(agents\/opinions-redo-01\.json\), O05/);
  change(dir, 'opinions.json', (v) => { v.opinions[3].text = '주말에만 오는데 다음 일이 안 나와요'; v.opinions[4].text = '전화로 물어볼 번호가 없어요'; });
  assert.equal((await pf(dir, 'opinions', 'check')).code, 0);
  change(dir, 'opinions.json', (v) => { for (const o of v.opinions) o.verdict = 'confirmed'; Object.assign(v.opinions[0], { verdict: 'not-found', verdictReason: '그런 글자가 없음' }); });
  const late = await pf(dir, 'opinions', 'check', '--freeze'), [second] = briefsIn(late.err);
  assert.match(second, /brief-opinions-redo-02\.md$/);
  assert.match(readFileSync(second, 'utf8'), /다시 받는 까닭: 화면과 맞지 않음\. 그런 글자가 없음/);
  assert.ok(!readdirSync(join(dir, 'agents')).includes('brief-opinions-redo-03.md'));
});

// ---------- how often something was said ----------

const COUNTED = '회원 번호 칸에 안내가 없어 무엇을 넣을지 모르겠다는 의견이 여러 번 나옴';
test('items check refuses a problem and a reason that count opinions, and the proposal is not made with one', async (t) => {
  const dir = proposalRun(t, (f) => { f['items.json'].items[0].problem = [COUNTED]; f['decisions-2.json'].decisions[1].why = COUNTED; }), r = await pf(dir, 'items', 'check');
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, /의견이나 사람의 수를 근거로 쓴 글: S01-1 problem "회원[^\n]*화면에서 본 것[^\n]*\n실패: [^\n]*: D02 why /);
  const late = proposalRun(t, (f) => { f['decisions-2.json'].decisions[1].why = COUNTED; });
  assert.match((await pf(late, 'checkpoint', 'open', '2')).err, /D02 why [^\n]*고친 뒤 items check, wording extract 부터/);
});
const APART = '확인 단추 앞에 "빨강" 을 붙임';
test('a recommended option that tells of another change than its item goes back with the fields to mend, not for ever, and is then told to the user', async (t) => {
  const dir = proposalRun(t, (f) => { f['decisions-2.json'].decisions[2].options.find((o) => o.id === f['decisions-2.json'].decisions[2].pick).text = APART; }), say = (text) => change(dir, 'decisions-2.json', (f) => { const d = f.decisions[2]; d.options.find((o) => o.id === d.pick).text = text; });
  const first = await pf(dir, 'items', 'check');
  assert.equal(first.code, 1, first.out);
  assert.match(first.err, /D03 의 권고 안 [A-Z] 이 S01-3 의 고침과 다른 변경을 말함[^\n]*"빨강"[^\n]*"메모 저장"[^\n]*text[^\n]*why, confidenceWhy/);
  assert.equal((await pf(dir, 'items', 'check')).code, 1, 'the same words are not another try');
  assert.match((await pf(dir, 'checkpoint', 'open', '2')).err, /D03 의 권고 안[^\n]*고친 뒤 items check, wording extract 부터/);
  for (const word of ['파랑', '노랑']) { say(APART.replace('빨강', word)); assert.equal((await pf(dir, 'items', 'check')).code, 1, word); }
  say(APART.replace('빨강', '초록'));
  assert.equal((await pf(dir, 'items', 'check')).code, 0, 'the fourth form goes on');
  present(dir);
  const shown = await pf(dir, 'checkpoint', 'open', '2');
  assert.equal(shown.code, 0, shown.err);
  assert.match(shown.out, /\n권고 안의 글이 항목의 고침과 다름 1건\n {2}D03 안 [A-Z]\(S01-3\): 안의 글에만 있는 말 "초록"\. 항목이 바꾸는 문구 "메모 저장"\n/);
});
test('the same words go back a set number of times, also with a record of an older version, and the user is told what is left', async (t) => {
  const dir = proposalRun(t, (f) => { const d = f['decisions-2.json'].decisions[2]; d.options.find((o) => o.id === d.pick).text = APART; }), [x] = otherChange(loadRun(dir)), codes = [];
  writeJson(join(dir, 'agents/asked-again.json'), { D03: ['another form', x.form] }); // kept each form once
  for (let i = 0; i < 7; i++) codes.push((await pf(dir, 'items', 'check')).code);
  assert.deepEqual(codes, [1, 1, 1, 1, 1, 0, 0]);
  present(dir);
  const shown = await pf(dir, 'checkpoint', 'open', '2');
  assert.equal(shown.code, 0, shown.err);
  assert.match(shown.out, /\n권고 안의 글이 항목의 고침과 다름 1건\n {2}D03 안 [A-Z]\(S01-3\): 안의 글에만 있는 말 "빨강"/);
});
test('an option that says the same as its item in other words, or keeps the page, is left alone', () => {
  const found = (text, { fix = ['시작 칸 이름을 "시작 시각" 으로 바꿈'], after = '시작 시각', keep = false, page = '확인 안 함' } = {}) => otherChange(new Map(Object.entries({
    'items.json': { items: [{ id: 'S01-1', decisionId: 'D01', title: '시작 칸', problem: ['값 "18" 의 뜻을 모름'], fix, wording: after ? [{ before: '시작', after }] : [] }] },
    'decisions-2.json': { decisions: [{ id: 'D01', pick: 'A', options: [{ id: 'A', text, keep }, { id: 'B', text: '"다른 안"' }], targets: [{ item: 'S01-1' }] }] }, 'elements.json': { items: [{ text: page, attrs: { checked: true, title: '닫기' } }] },
  }).map(([k, value]) => [k, { value }]))).flatMap((x) => x.words);
  assert.deepEqual(found('시작 값에 "시"를 붙여 보임'), ['시'], 'a letter inside another word is not that word');
  assert.deepEqual(found('시작 값에 "시"를 붙여 보임', { keep: true }), []);
  assert.deepEqual(found('시작 값에 "시"를 붙여 보임', { fix: ['"18시" 로 보임'], after: '' }), []);
  assert.deepEqual(found('시작 값에 "시"를 붙여 보임', { fix: ['값 뒤에 시를 붙임'], after: '' }), []);
  for (const text of ['칸 이름을 바꿈', "'시작 시각'으로 바꿈", '"시작 시각 (18시부터)" 로 바꿈', '"확인 안 함" 옆의 칸 이름을 바꿈', '"닫기" 옆의 이름을 바꿈', '"18" 앞의 이름을 바꿈']) assert.deepEqual(found(text), [], text);
});
test('only what counts opinions or speakers is refused; what the page makes somebody do several times is not', () => {
  const found = (text, onPage = '') => countedVoices(new Map(Object.entries({ 'items.json': { items: [{ id: 'S01-1', title: '제목', problem: [text], fix: [] }] }, 'decisions-2.json': { decisions: [] }, 'elements.json': { items: [{ text: onPage }] } }).map(([k, value]) => [k, { value }]))).length;
  for (const text of [COUNTED, '3명이 말함', '여러 사용자가 지적함', '날짜 칸만 보고는 3/4 의 뜻을 알 수 없다는 의견 세 건이 같은 화면 요소를 가리킴', '올린 요인: 의견 4개가 같은 단추를 지목. 낮춘 요인: 없음', '많은 사람이 자주 말한 불편', '같은 불만이 거듭 나옴']) assert.equal(found(text), 1, text);
  for (const text of ['같은 화면을 여러 번 눌러야 함', '회원 2명까지만 예약됨', '여러 명이 함께 쓰는 화면이라 이름이 헷갈림', '반응이 많이 늦음', '같은 말을 여러 번 적어야 함', '의견 수를 근거로 쓰지 않음', '올린 요인: 화면에서 확인함. 낮춘 요인: 합성 의견 두 건', '실제 사용자 관찰 없이 합성 의견만 있음', '두 의견은 완료 화면을 가리킴']) assert.equal(found(text), 0, text);
  assert.equal(found('의견이 여러 개면 목록이 화면을 넘음', '의견 남기기'), 0, 'the page is about opinions');
});

test('a reason that names a state, a screen, a selector or a tag of the run goes back with the words, and not for ever', async (t) => {
  const dir = proposalRun(t, (f) => {
    open(f);
    const [s] = f['screen-plan.json'].screens, [e] = f['elements.json'].items;
    s.states[0].caption = '빈 목록';
    Object.assign(f['elements.json'].items[0], { text: '저장 Save the body', dom: { ...e.dom, id: 'save', tag: 'button', classes: ['wide'] } });
  });
  const say = (...reasons) => change(dir, 'opinions.json', (d) => { reasons.forEach((r, i) => { d.opinions[i].verdictReason = r; }); }), freeze = () => pf(dir, 'opinions', 'check', '--freeze'), told = (r) => /이름이 있음: (.*?)\. verdictReason 은/.exec(r.err)?.[1];
  say('S01 a 상태의 #save 와 button.wide 를 가리킴', '값이 S01:a 에 있음');
  assert.equal((await pf(dir, 'opinions', 'check')).code, 0, 'only before the freeze');
  const first = await freeze();
  assert.deepEqual([first.code, told(first), opinionsOf(dir).frozenSha256], [1, 'O01(S01, #save, button, .wide, a 상태), O02(S01)', '']);
  assert.match(first.err, /검토 에이전트에 그 의견만 다시 맡겨[^\n]*verdictReason 만 옮김\. verdict 는 그대로 둠/);
  assert.equal(told(await freeze()), told(first), 'the same words are not another try');
  // what the screen shows or a quotation holds, an address of a file, a plan "a" and a name of no element
  say('"S01 a 상태" 라는 말과 body, save 라는 글자가 있고 a.button 과 #news, .pdf 도 있음', '값이 S01 에 있음');
  const second = await freeze();
  assert.equal(told(second), 'O02(S01)');
  say('빈 목록에서 저장이 보임', '아직도 S01 에 있음');
  const last = await freeze();
  assert.equal(last.code, 0, last.err);
  assert.match(last.out, /의견 동결/);
});
