// opinions check and items check: the rules on top of the contracts, freezing, names, and the phases they close.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { hashJson, readJson, readRun, updateRun, writeJson } from './lib/run-state.mjs';
import { change, item, pf, proposalRun } from './checkpoint-fixtures.mjs';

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
  ['a task the screen does not have', (f) => { f['assignments.json'].rows.push({ personaId: 'P01', screen: 'S01', task: '삭제' }); }, /화면의 과업이 아닌 글이 있음: S01 삭제/],
  ['an opinion about another screen', (f) => {
    const s = f['screen-plan.json'].screens; s.push({ ...structuredClone(s[0]), id: 'S02' }); f['assignments.json'].uncoveredScreens = [{ screen: 'S01', reason: '인원 부족' }];
    f['assignments.json'].rows = [{ personaId: 'P01', screen: 'S02', task: '저장' }, { personaId: 'P02', screen: 'S02', task: '조회' }]; f['previews.json'].combination.statesChecked = 2;
  }, /O01 이 배정하지 않은 화면을 말함: P01 S01/],
  ['a second attempt without the first text', (f) => { again(f); f['opinions.json'].discarded = []; }, /2번째 의견인데 버린 원문의 기록이 0건/],
  ['two dropped texts for one attempt', (f) => { again(f); f['opinions.json'].discarded.push({ id: 'O01', text: '또', reason: 'x' }); }, /기록이 2건/],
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
  assert.match(r.err, /before 가 화면의 값과 다름[^]*지적 4건\. .*excluded 에 번호와 까닭을 적음\n {2}O02\t무엇을 저장하는지 모르겠음\n {2}U01\t전화가 많음\n {2}S01:observed1\t저장한 시각이 없음\n {2}S01:observed2\t글씨가 흐림\n/);
  assert.doesNotMatch(r.err, /O01\t/);
  change(dir, 'items.json', (v) => { v.items[2].wording[0].before = '저장'; v.items[0].observed = ['S01:observed2']; v.excluded = [{ sources: ['O02', 'U01', 'S01:observed1'], why: '업무 규칙을 화면에서 알 수 없음' }]; });
  const good = await pf(dir, 'items', 'check');
  assert.equal(good.code, 0, good.err);
});
test('an opinion without a problem, or not found on the screen, needs no reason; one about the whole screen does', async (t) => {
  for (const [more, code] of [[{ stance: 'no-issue' }, 0], [{ verdict: 'not-found', verdictReason: '여섯 자리라는 전제가 화면에 없음' }, 0], [{ verdict: 'screen-wide' }, 1]]) {
    const dir = proposalRun(t, (f) => { const o = f['opinions.json']; Object.assign(o.opinions[1], more); o.frozenSha256 = hashJson(o.opinions); f['items.json'].excluded = []; }), r = await pf(dir, 'items', 'check');
    assert.equal(r.code, code, r.err);
  }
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
