// Run from the repo root: node --test skills/setup-persona-feedback/scripts/sampler.test.mjs
import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { getEdition, loadRegistry } from './lib/registry.mjs';
import { byRank, checkRule, choose, isFilled, isPartial, ruleSha256, shortageText, tierOf } from './lib/sampler.mjs';

const registry = loadRegistry();
const korea = getEdition(registry, 'Korea');
const RULE = { audience: '사무직', workforce: true, occupations: [], excludedOccupations: [], bands: [[20, 34], [35, 49]], size: 12, quota: 'equal', shortageFallback: 'tier2-then-tier3' };
const sexes = ['남자', '여자'];
let row = 0;
const people = (n, age, sex, occupation, tier = 1) => Array.from({ length: n }, () => ({ globalRow: row++, age, sex, occupation, tier }));
const from = (list, rule = RULE, seed = 's', edition = { sexes }) => choose(list, { rule, edition, seed, scannedRows: 100, totalRows: 100 });
const JOBS = ['가', '나', '다', '라'];
const full = [25, 40].flatMap((age) => sexes.flatMap((sex) => JOBS.flatMap((job) => people(10, age, sex, job))));

test('칸마다 같은 수를 뽑고, 순서가 섞여 들어와도 같은 명단', () => {
  const { members, shortage } = from(full);
  assert.deepEqual(shortage, []);
  for (const age of [25, 40]) for (const sex of sexes) assert.equal(members.filter((m) => m.age === age && m.sex === sex).length, 3);
  assert.deepEqual(from([...full].reverse()).members, members);
  assert.notDeepEqual(from(full, RULE, 'other').members, members);
});

test('나누어떨어지지 않는 인원은 앞 칸부터 한 명씩 더함', () => {
  assert.equal(from(full, { ...RULE, size: 14 }).members.length, 14);
});

test('한 직업은 칸의 3분의 1까지, 다른 사람이 없을 때만 그보다 많이', () => {
  const rule = { ...RULE, bands: [[20, 34]], size: 18 };
  const mixed = sexes.flatMap((sex) => [...people(200, 25, sex, '가'), ...people(5, 25, sex, '나'), ...people(5, 25, sex, '다')]);
  const count = (r) => r.members.filter((m) => m.sex === '남자' && m.occupation === '가').length;
  assert.equal(count(from(mixed, rule)), 3, 'nine wanted: three of each');
  const scarce = sexes.flatMap((sex) => [...people(200, 25, sex, '가'), ...people(1, 25, sex, '나')]);
  const lifted = from(scarce, rule);
  assert.equal(count(lifted), 8);
  assert.deepEqual(lifted.shortage, []);
});

// A stand-in for the edition as it is: most people over 64 do not work, and one job is common.
const CONSUMERS = { ...RULE, workforce: false, bands: [[20, 39], [40, 64], [65, 84]], size: 30 };
const consumers = [[25, 30, 0], [50, 36, 2], [70, 66, 4]].flatMap(([age, idle, looking]) => sexes.flatMap((sex) => [
  ...people(idle, age, sex, '무직'), ...Array.from({ length: looking }, (_, i) => people(1, age, sex, `전직 ${i} 사무원, 현재 구직중`)).flat(),
  ...people(15, age, sex, '상점 판매원'), ...Array.from({ length: 85 - idle - looking }, (_, i) => people(1, age, sex, `직업 ${i}`)).flat()]));
const idleOf = (r, age) => r.members.filter((m) => /무직|구직/.test(m.occupation) && (!age || m.age === age)).length;

test('소비자용은 일하지 않는 사람이 후보에서 차지하는 비율만큼 들어가고, 실제 직업은 칸의 3분의 1까지', () => {
  for (const seed of ['s1', 's2', 's3', 's4']) {
    const r = from(consumers, CONSUMERS, seed, korea);
    assert.equal(r.members.length, 30);
    assert.deepEqual([25, 50, 70].map((age) => idleOf(r, age)), [4, 4, 8], '5명 칸마다 30%, 38%, 70%');
    for (const age of [25, 50, 70]) for (const sex of sexes) assert.ok(r.members.filter((m) => m.age === age && m.sex === sex && m.occupation === '상점 판매원').length <= 1);
    assert.deepEqual(from([...consumers].reverse(), CONSUMERS, seed, korea).members, r.members);
  }
  const unknown = from(consumers, CONSUMERS, 's1').members.filter((m) => m.occupation === '무직').length;
  assert.ok(unknown <= 6, 'one in a cell of five: without the values of the edition 무직 is an occupation like any other');
});

test('직장인 한정이면 일하지 않는 사람이 후보가 되지 않아 상한도 그대로', () => {
  const rule = { ...CONSUMERS, workforce: true };
  const workers = consumers.map((p) => ({ ...p, tier: tierOf(p, rule, korea) })).filter((p) => p.tier);
  const r = from(workers, rule, 's1', korea);
  assert.deepEqual([r.members.length, idleOf(r)], [30, 0]);
  assert.deepEqual(r, from(workers, rule, 's1'));
});

test('일하지 않는 사람이 제 몫만 채운 칸은 조회를 끝내지 않고, 규칙이 그 값뿐이면 끝냄', () => {
  const rule = { ...CONSUMERS, bands: [[20, 39]], size: 10 };
  const idle = sexes.flatMap((sex) => people(50, 25, sex, '무직'));
  const jobs = (n) => sexes.flatMap((sex) => Array.from({ length: n }, (_, i) => people(50, 25, sex, `직업 ${i}`)).flat());
  assert.equal(isFilled([...idle, ...jobs(1)], rule, korea), false, 'half do not work: three of five, and one of the only job');
  assert.equal(isFilled([...idle, ...jobs(4)], rule, korea), true);
  assert.equal(isFilled(idle, { ...rule, occupations: [{ value: '무직', tier: 1 }] }, korea), true);
  assert.equal(from(idle, { ...rule, occupations: [{ value: '무직', tier: 1 }] }, 's', korea).members.length, 10);
});

test('부족한 칸은 요구, 확보, 후보 인원과 조회 범위를 적음', () => {
  const list = [...people(3, 25, '남자', '가'), ...people(1, 25, '여자', '가')];
  const args = { rule: { ...RULE, bands: [[20, 34]], size: 6 }, edition: { sexes }, seed: 's', totalRows: 100 };
  const all = choose(list, { ...args, scannedRows: 100 }).shortage;
  assert.deepEqual(all, [{ band: '20-34', sex: '여자', want: 3, got: 1, pool: 1, scannedRows: 100, sourceRows: 100, totalRows: 100 }]);
  assert.equal(isPartial(all), false);
  assert.match(shortageText(all[0]), /전체 100행 조회 뒤 부족/);
  const part = choose(list, { ...args, scannedRows: 40 }).shortage;
  assert.equal(isPartial(part), true);
  assert.match(shortageText(part[0]), /일부만 조회 40\/100행/);
  const bundle = choose(list, { ...args, scannedRows: 40, sourceRows: 40 }).shortage; // 전체 100행에서 40명을 담은 묶음
  assert.equal(isPartial(bundle), false, '묶음을 모두 읽은 것은 중간에 멈춘 것이 아님');
  assert.match(shortageText(bundle[0]), /묶음 40명을 모두 읽은 뒤 부족, 전체 100행/);
  assert.equal(choose([], { ...args, scannedRows: 100 }).shortage.length, 2, 'an empty pool is short in every cell');
});

test('1단계가 칸을 채워야 조회를 끝내고, none 이면 다음 단계를 쓰지 않음', () => {
  const rule = { ...RULE, bands: [[20, 34]], size: 2 };
  const list = [...people(1, 25, '남자', '가', 1), ...people(1, 25, '여자', '나', 2)];
  assert.equal(isFilled(list, rule, { sexes }), false);
  assert.equal(isFilled([...list, ...people(1, 25, '여자', '가', 1)], rule, { sexes }), true);
  assert.equal(from(list, rule).members.length, 2);
  assert.equal(from(list, { ...rule, shortageFallback: 'none' }).members.length, 1);
});

test('한 직업만으로 찬 칸은 조회를 끝내지 않고, 규칙의 직업이 그 하나뿐이면 끝냄', () => {
  const rule = { ...RULE, bands: [[20, 34]], size: 6, occupations: ['가', '나', '다'].map((value) => ({ value, tier: 1 })) };
  const one = sexes.flatMap((sex) => people(5, 25, sex, '가'));
  assert.equal(isFilled(one, rule, { sexes }), false);
  assert.equal(isFilled(one, { ...rule, occupations: [] }, { sexes }), false);
  assert.equal(isFilled([...one, ...sexes.flatMap((sex) => ['나', '다'].flatMap((job) => people(1, 25, sex, job)))], rule, { sexes }), true);
  assert.equal(isFilled(one, { ...rule, occupations: [{ value: '가', tier: 1 }, { value: '나', tier: 2 }] }, { sexes }), true);
});

test('단계 판정: 나이 구간, 뺀 직업, 비근로자, 목록에 없는 직업', () => {
  const rule = { ...RULE, occupations: [{ value: '약사', tier: 1 }, { value: '간호사', tier: 2 }, { value: '무직', tier: 3 }], excludedOccupations: ['의사'] };
  const tier = (occupation, age = 30, r = rule) => tierOf({ occupation, age }, r, korea);
  assert.deepEqual([tier('약사'), tier('간호사'), tier('무직'), tier('경비원'), tier('약사', 70)], [1, 2, 0, 0, 0]);
  assert.equal(tier('무직', 30, { ...rule, workforce: false }), 3);
  assert.equal(tier('의사', 30, { ...rule, occupations: [] }), 0);
  assert.equal(tier('경비원', 30, { ...rule, occupations: [] }), 1);
});

test('올바른 규칙은 통과하고, 잘못된 규칙은 까닭을 적어 거부', () => {
  checkRule(RULE, korea);
  const wrong = [
    [{ bands: [[15, 34]] }, /19세 미만/], [{ bands: [[20, 34], [30, 40]] }, /겹치지 않는/], [{ bands: [] }, /bands/], [{ bands: [[34, 20]] }, /bands/],
    [{ size: 0 }, /size/], [{ size: 2.5 }, /size/], [{ quota: 'population' }, /quota/], [{ shortageFallback: 'x' }, /shortageFallback/],
    [{ workforce: undefined }, /workforce/], [{ audience: undefined }, /audience/], [{ audience: ' ' }, /audience/], [{ occupations: ['약사'] }, /tier/], [{ occupations: [{ value: '약사', tier: 4 }] }, /tier/], [{ excludedOccupations: '무직' }, /excludedOccupations/],
  ];
  for (const [change, words] of wrong) assert.throws(() => checkRule({ ...RULE, ...change }, korea), (e) => e.code === 'usage' && words.test(e.message), JSON.stringify(change));
});

test('비근로자 값이 확인되지 않은 국가의 직장용 규칙은 뺄 값을 정해야 통과', () => {
  const germany = getEdition(registry, 'Germany');
  assert.throws(() => checkRule(RULE, germany), /비근로자 값이 확인되지 않음/);
  checkRule({ ...RULE, excludedOccupations: ['Nicht zutreffend'] }, germany);
  checkRule({ ...RULE, workforce: false }, germany);
});

test('규칙 해시는 키 순서와 무관하고 값이 바뀌면 달라짐', () => {
  const turned = Object.fromEntries(Object.entries(RULE).reverse());
  assert.equal(ruleSha256(turned), ruleSha256(RULE));
  assert.notEqual(ruleSha256({ ...RULE, size: 13 }), ruleSha256(RULE));
  assert.deepEqual(byRank('s', [1, 2, 3], String).sort(), [1, 2, 3]);
});
