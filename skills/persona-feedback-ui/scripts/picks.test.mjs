// picks.mjs and the answers of checkpoint 2 that choose by place or by number. The two runs below are those of real
// sessions in which the model counted the items itself: "only the first two" built an item without a preview in one and
// only one item in the other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { requireApproval, unsaidOf } from './lib/checkpoint.mjs';
import { numberedAnswer, picksOf, pointsAt, recommendedOf } from './lib/picks.mjs';
import { readJson, readRun } from './lib/run-state.mjs';
import { checkRun } from './lib/schema.mjs';
import { answerAs, item, pf, proposalRun } from './checkpoint-fixtures.mjs';

const FIRST_TWO = '제시본을 봤어요. 권고한 것 가운데 맨 앞의 두 개만 하고 나머지는 하지 말아 주세요';
/** `items` is [[id, state, title]], `decisions` [[item or items, hold reason or '' or 'none']]. */
function runOf(states, items, decisions) {
  const target = (id, how) => ({ item: id, defaultAction: how === 'none' ? 'none' : how ? 'hold' : 'implement', holdReason: how === 'none' ? '' : how });
  return {
    plan: { groups: [], screens: Object.entries(states).map(([id, keys]) => ({ id, states: [...keys].map((key) => ({ key })) })) },
    items: items.map(([id, state, title]) => ({ id, screen: id.slice(0, 3), state, title, dependsOn: [] })),
    decisions: decisions.map((targets, i) => ({ id: `D${String(i + 1).padStart(2, '0')}`, pick: 'A', options: [{ id: 'A', text: '권고한 안' }, { id: 'B', text: '표로 바꿈' }, { id: 'K', text: '유지', keep: true }], targets: targets.map(([id, how]) => target(id, how)) })),
  };
}
/** Three decisions over five items; the second item of the first one has no preview. */
const shared = () => runOf({ S01: 'a', S02: 'a' }, [['S01-1', 'a', '예약 날짜의 연도를 알아보기 쉽게 안내'], ['S01-2', 'a', '예약 안내를 읽기 쉽게 표시'], ['S01-3', 'a', '좌석 상태와 선택 가능 여부를 분명히 표시'], ['S02-1', 'a', '예약 날짜의 연도를 알아보기 쉽게 안내'], ['S02-2', 'a', '좌석 상태와 선택 가능 여부를 분명히 표시']],
  [[['S01-1', ''], ['S02-1', 'no-preview']], [['S01-2', '']], [['S01-3', ''], ['S02-2', '']]]);
/** Items on hold in front of the others and between them; the states are not in the order of the item numbers. */
const heldFirst = () => runOf({ S01: 'abc', S02: 'a' }, [['S01-1', 'b', '마감 자리와 빈 자리를 글자로 구별'], ['S01-2', 'c', '자리가 없는 층에 안내 표시'], ['S01-3', 'a', '날짜 칸의 뜻을 라벨로 알림'], ['S01-4', 'a', '선택 단추가 예약 동작을 알리게 함'], ['S01-6', 'a', '마감 자리 표시를 단추 옆 글자로 보임'], ['S02-1', 'a', '닫기 단추를 취소로 오해하지 않게 함']],
  [[['S01-1', 'no-preview']], [['S01-2', '']], [['S01-3', '']], [['S01-4', '']], [['S02-1', '']], [['S01-6', 'no-preview']]]);
const ids = (list) => list.map((x) => x.id);
const approve = (target) => ({ target, action: 'approve' }), reject = (target) => ({ target, action: 'reject' });
const answerOf = (userText, changes, recommended) => ({ answer: 'changed', userText, changes, recommended });

test('the numbers count the recommended items in the order of the draft, one for each item, and never an item on hold', () => {
  assert.deepEqual(ids(recommendedOf(shared())), ['S01-1', 'S01-2', 'S01-3', 'S02-2'], 'two items of one decision have two numbers');
  assert.deepEqual(ids(recommendedOf(heldFirst())), ['S01-3', 'S01-4', 'S01-2', 'S02-1']);
  const { chosen, rest, example } = picksOf(heldFirst());
  assert.deepEqual([ids(chosen), ids(rest)], [['S01-3', 'S01-4', 'S01-2', 'S02-1'], ['S01-1', 'S01-6']]);
  assert.deepEqual([chosen[0].text, rest[0].text, example], ['날짜 칸의 뜻을 라벨로 알림(결정 D03)', '마감 자리와 빈 자리를 글자로 구별: 보류(시안 없음)', '권고 1, 2번만 하고 나머지는 하지 않음']);
});
test('"only the first two": the program turns the numbers into items and rejects the other recommendations', () => {
  for (const [run, kept, refused] of [[shared(), ['S01-1', 'S01-2'], ['S01-3', 'S02-2']], [heldFirst(), ['S01-3', 'S01-4'], ['S01-2', 'S02-1']]]) {
    const given = answerOf(FIRST_TWO, [], [1, 2]), a = numberedAnswer(given, recommendedOf(run));
    assert.deepEqual(a.changes, refused.map(reject), `${kept} stay as recommended`);
    assert.equal(a.answer, 'changed');
    assert.deepEqual(unsaidOf(run, given), { built: [], refused: [] });
  }
});
test('the answers that the two sessions wrote are both noticed: an item on hold and rejections that nobody named', () => {
  assert.deepEqual(unsaidOf(shared(), answerOf(FIRST_TWO, [approve('S02-1'), reject('S01-3'), reject('S02-2')])), { built: ['S02-1'], refused: ['S01-3', 'S02-2'] });
  assert.deepEqual(unsaidOf(heldFirst(), answerOf(FIRST_TWO, ['S01-3', 'S01-4', 'S01-6', 'S02-1'].map(reject))), { built: [], refused: ['S01-3', 'S01-4', 'S02-1'] });
  assert.deepEqual(unsaidOf(shared(), answerOf(FIRST_TWO, [approve('D01')])).built, ['S02-1'], 'a decision brings its item on hold with it');
});
test('numbers beside other changes: a number as target, every number, and numbers that this run does not have', () => {
  const list = recommendedOf(shared()), say = (changes, recommended) => numberedAnswer(answerOf('', changes, recommended), list);
  assert.deepEqual(say([reject(3)]).changes, [reject('S01-3')]);
  assert.deepEqual(say([{ target: 2, option: 'B' }], [2]).changes, [{ target: 'S01-2', option: 'B' }, reject('S01-1'), reject('S01-3'), reject('S02-2')]);
  assert.deepEqual([say([], [1, 2, 3, 4]).answer, say([], [4, 3, 2, 1]).changes], ['approved', []], 'all of them is the recommendation');
  for (const [changes, recommended] of [[[reject(5)]], [[reject(0)]], [[], [1, 9]], [[], ['S01-1']]]) assert.throws(() => say(changes, recommended), { exitCode: 2, message: /없는 권고 번호: .*1부터 4까지/ });
  assert.throws(() => say([reject('S01-1')], [1, 2]), { exitCode: 2, message: /거절로도 적음: S01-1/ });
});
test('an item is named by its number, its decision, its own words, what was chosen, or its whole kind', () => {
  const run = shared(), names = (text, id, words, all) => pointsAt(run, text, all)(id, words);
  for (const text of ['S02-1 도 해 주세요', 's2-1도 승인', 'D01 은 모두 승인', 'd1 전부']) assert.ok(names(text, 'S02-1'), text);
  for (const text of [FIRST_TWO, 'S02-10 승인', 'S02-2 승인', 'D010 승인', '연도 안내를 해 주세요', '보류한 것도 해 주세요', '시안 없는 것도 해 주세요']) assert.ok(!names(text, 'S02-1'), text);
  for (const text of ['보류한 것도 해 주세요', '시안이 없는 것도 해 주세요', '시안 없음도 승인']) assert.ok(names(text, 'S02-1', [], ['S02-1']), `${text}, and the answer builds every such item`);
  assert.ok(names('표로 바꿈', 'S02-1', ['표로 바꿈']), 'the text of a pressed choice');
  assert.ok(pointsAt(heldFirst(), '글자로 구별하는 것도 해 주세요')('S01-1'), 'a word that only this title has');
  assert.ok(!pointsAt(heldFirst(), '마감 자리 쪽도 해 주세요')('S01-1'), 'words that two titles have');
  for (const id of ids(heldFirst().items)) assert.ok(!pointsAt(heldFirst(), FIRST_TWO)(id), id);
});
test('rejections are sent back only when neither they nor the items that stay are named', () => {
  const refused = (text, changes) => unsaidOf(shared(), answerOf(text, changes)).refused;
  assert.deepEqual(refused('S01-3 과 S02-2 는 빼 주세요', [reject('S01-3'), reject('S02-2')]), []);
  assert.deepEqual(refused('S01-1, S01-2 만 하고 나머지는 하지 마세요', [reject('S01-3'), reject('S02-2')]), []);
  assert.deepEqual(refused('권고한 것은 하나도 하지 마세요', ['S01-1', 'S01-2', 'S01-3', 'S02-2'].map(reject)), []);
  assert.deepEqual(refused('맨 뒤의 것은 빼 주세요', [reject(4)]), [], 'the program counted');
  assert.deepEqual(refused('맨 뒤의 것은 빼 주세요', [reject('S02-2')]), ['S02-2']);
});

// ---------- through the commands ----------

const approvalOf = (dir) => readJson(join(dir, 'approval-2.json')), statusOf = (dir, n) => readJson(join(dir, 'status.json')).items[item(n)];
async function opened(t, edit) {
  const dir = proposalRun(t, edit), r = await pf(dir, 'checkpoint', 'open', '2');
  assert.equal(r.code, 0, r.err);
  return { dir, out: r.out };
}
/** The items on hold come first in the draft. */
const holdFirst = (f) => { const { items } = f['items.json'], of = (n) => items.find((x) => x.id === item(n)); f['items.json'].items = [5, 4, 1, 2, 3, 6, 7, 8].map(of); };

test('by number: the checkpoint shows the numbers, the program picks the items, and the record is told with the names', async (t) => {
  const { dir, out } = await opened(t, holdFirst);
  assert.match(out, /\n권고\(구현\) 5건\. 번호는 항목마다 하나씩 붙임\. [^\n]*\n {2}1\) S01-1 개선 1\(결정 D01\)\n {2}2\) S01-2 [^\n]*\n {2}3\) S01-3 [^\n]*\n {2}4\) S01-6 [^\n]*\n {2}5\) S01-7 [^\n]*\n권고에 들지 않음 3건\. [^\n]*\n {2}S01-5 개선 5: 보류\(시안 없음\)\n {2}S01-4 개선 4: 보류\(확신 미달\)\n {2}S01-8 개선 8: 현재 화면 유지\n/);
  assert.match(out, /\n {2}번호로 고르는 예: 권고 1, 2번만 하고 나머지는 하지 않음\n/);
  const r = await answerAs(dir, 2, { answer: 'changed', userText: FIRST_TWO, recommended: [1, 2] });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /\n승인으로 적은 것 2건\n {2}S01-1 개선 1\n {2}S01-2 개선 2\n거절로 적은 것 3건\n {2}S01-3 개선 3: 사용자가 거절\n[^]*\n보류로 둔 것 2건\n {2}S01-5 개선 5: 시안 없음\n {2}S01-4 개선 4: 확신 미달\n현재 화면을 유지하는 것 1건\n {2}S01-8 개선 8: 권고안이 유지\n[^]*다음: '승인으로 적은 것' 부터의 목록을 중간 글로 [^\n]*턴을 끝내지 않고 이어서 승인 내용 기록, modify compose\n/);
  const a = approvalOf(dir);
  assert.deepEqual([a.approvedItems.map((x) => x.item), a.changes.map((c) => [c.target, c.to]), a.userText], [[item(1), item(2)], [3, 6, 7].map((n) => [item(n), 'reject']), FIRST_TWO]);
  assert.deepEqual([readRun(dir).checkpoints[1].sentBack, checkRun(dir)], [undefined, []]);
  assert.deepEqual(requireApproval(dir, 2), a);
});
test('every number is recorded as the recommendation', async (t) => {
  const { dir } = await opened(t), r = await answerAs(dir, 2, { answer: 'changed', userText: '권고 1번부터 5번까지 모두', recommended: [1, 2, 3, 4, 5] });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual([approvalOf(dir).answer, approvalOf(dir).sameAsRecommended, checkRun(dir)], ['approved', true, []]);
});
test('an item on hold that the user did not name is sent back once, then stays on hold and is told', async (t) => {
  const { dir } = await opened(t, holdFirst), given = { answer: 'changed', userText: FIRST_TWO, changes: [approve(item(5)), reject(item(3)), reject(item(6)), reject(item(7))] };
  const first = await answerAs(dir, 2, given);
  assert.equal(first.code, 1);
  assert.match(first.out, /가리키는 말이 없음: S01-5 개선 5\n[^]*거절로 나열했는데[^\n]*: S01-3 개선 3, S01-6 개선 6, S01-7 개선 7\n[^]*"recommended": \[1, 2\][^]*\n권고 번호\n {2}1\) S01-1 /);
  assert.deepEqual([existsSync(join(dir, 'approval-2.json')), readRun(dir).checkpoints[1].closedAt, readRun(dir).checkpoints[1].sentBack, readRun(dir).checkpoints[1].inputFollowUps, checkRun(dir)], [false, '', true, 0, []]);
  const second = await answerAs(dir, 2, given);
  assert.equal(second.code, 0, second.err);
  assert.match(second.out, /보류로 둔 것 2건\n {2}S01-5 개선 5: 시안 없음\. 사용자의 말에 없어 승인하지 않음\n/);
  const a = approvalOf(dir);
  assert.deepEqual([a.approvedItems.map((x) => x.item), a.approvedWithoutPreview, statusOf(dir, 5).status], [[item(1), item(2)], [], 'deferred']);
  assert.deepEqual([a.changes[0].target, a.changes[0].from, a.changes[0].to], [item(5), 'hold', 'hold']);
  assert.deepEqual(checkRun(dir), []);
});
test('an option for an item that keeps the screen, and an answer to a question, need the words of the user too', async (t) => {
  for (const [changes, words] of [[[{ target: item(8), option: 'A' }], '굵게'], [[{ target: 'D04', choice: 1, confidence: 0.9, confidenceWhy: '답함' }], '모든 직원']]) {
    const { dir } = await opened(t);
    assert.equal((await answerAs(dir, 2, { answer: 'changed', userText: '좋아요', changes })).code, 1);
    const r = await answerAs(dir, 2, { answer: 'changed', userText: words, changes });
    assert.equal(r.code, 0, r.err);
    assert.equal(approvalOf(dir).approvedItems.length, 6, words);
  }
});
test('answer files of the old form are taken as before when the user named the items', async (t) => {
  for (const [userText, changes, list] of [['S01-5 도 하고 S01-3 은 빼 주세요', [approve(item(5)), reject(item(3))], [1, 2, 5, 6, 7]], ['D04: 1번, 나머지는 권고대로', [{ target: 'D04', choice: 1, confidence: 0.9, confidenceWhy: '답함' }], [1, 2, 3, 4, 6, 7]],
    ['S01-1, S01-2 만', [3, 6, 7].map((n) => reject(item(n))), [1, 2]]]) {
    const { dir } = await opened(t), r = await answerAs(dir, 2, { answer: 'changed', userText, changes });
    assert.equal(r.code, 0, `${userText} ${r.out} ${r.err}`);
    assert.deepEqual(approvalOf(dir).approvedItems.map((x) => x.item), list.map(item));
  }
});
test('numbers are refused where they mean nothing', async (t) => {
  const { dir } = await opened(t);
  for (const [value, why] of [[{ answer: 'approved', recommended: [1] }, /approved 에는 바꿀 내용을/], [{ answer: 'changed', recommended: [] }, /겹치지 않는 권고 번호/], [{ answer: 'changed', recommended: [1, 1] }, /겹치지 않는/], [{ answer: 'changed', recommended: '1, 2' }, /겹치지 않는/], [{ answer: 'changed', recommended: [6] }, /없는 권고 번호: 6/]]) {
    const r = await answerAs(dir, 2, { userText: '두 개만', ...value });
    assert.equal(r.code, 2, JSON.stringify(value));
    assert.match(r.err, why);
  }
  assert.equal(existsSync(join(dir, 'approval-2.json')), false);
});
