// The two checkpoints: what opens them, every row of the answer table, the two hashes, one follow-up, resuming, and the
// gate that later steps call. Browser and network are not used.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { composeSets, documentText } from './lib/change-set.mjs';
import { answerTwo, approvedCandidate, calledOf, commands, exampleAnswer, previewShortfall, requireApproval, toolCalls, unseenSet } from './lib/checkpoint.mjs';
import { rejectedTraces } from './lib/no-overlay.mjs';
import { hashJson, readJson, readRun, sha256, updateRun, writeFileAtomic, writeJson } from './lib/run-state.mjs';
import { checkRun } from './lib/schema.mjs';
import { answer, candidate, change, item, keptWording, openDraft, otherWording, pf, present, proposalRun, withoutCombined } from './checkpoint-fixtures.mjs';

const NAMES = { S: 'no-preview-option', C: 'combo', U: 'user-instruction' };
const CHANGED = { answer: 'changed', userText: '나머지는 권고대로' };
const HOW_OPENED = { browser: true, 'path-only': false, 'not-tried': false };
const openedBy = (dir, method) => change(dir, 'checkpoint-2/manifest.json', (m) => { m.opened = { method, ok: HOW_OPENED[method] }; });
const approvalOf = (dir, n = 2) => readJson(join(dir, `approval-${n}.json`));
const statusOf = (dir) => Object.fromEntries(Object.entries(readJson(join(dir, 'status.json')).items).map(([id, s]) => [id, s.status]));
const setHash = (dir, name) => hashJson(readJson(join(dir, 'previews/changes', name)));
async function opened(t, edit) {
  const dir = proposalRun(t, edit), r = await pf(dir, 'checkpoint', 'open', '2');
  assert.equal(r.code, 0, r.err);
  return dir;
}
/** 1A 2A for items built from their own sets, 6+ for a combination, 5S for a supplement and why. */
const short = (a) => a.approvedItems.map((x) => `${x.item.slice(4)}${x.option}${x.appliedBy === 'combo' ? '+' : ''}${x.appliedBy === 'supplement' ? '*' : ''}${x.requiredReasons.map((r) => Object.keys(NAMES).find((k) => NAMES[k] === r)).join('')}`).join(' ');

// ---------- the answer table of checkpoint 2 ----------

const row = (target, more) => ({ ...CHANGED, changes: [{ target, ...more }] });
for (const [name, given, expected] of [
  ['the recommendation as it is', { answer: 'approved' }, { list: '1A 2A 3A 6A+ 7A+', same: true, not: { 4: 'deferred', 5: 'deferred', 8: 'rejected' } }],
  ['an open question answered with an option that has a preview', row('D04', { choice: 1, confidence: 0.9, confidenceWhy: '사용자가 답함' }), { list: '1A 2A 3A 4A 6A+ 7A+', change: ['hold', 'A', 0.9] }],
  ['an open question answered with an option without a preview', row('D04', { choice: 2, confidence: 0.9, confidenceWhy: '사용자가 답함' }), { list: '1A 2A 3A 4B*S 6A+ 7A+', change: ['hold', 'B', 0.9], blind: [4] }],
  ['an open question answered with do not know', row('D04', { choice: 3, confidence: 0.6, confidenceWhy: '모름' }), { list: '1A 2A 3A 6A+ 7A+', same: true, not: { 4: 'deferred' }, change: ['hold', 'hold', 0.6] }],
  ['an open question that leads to keeping the screen', row('D04', { choice: 4, confidence: 0.9, confidenceWhy: '쓰지 않음' }), { list: '1A 2A 3A 6A+ 7A+', same: true, not: { 4: 'rejected' }, change: ['hold', 'K', 0.9] }],
  ['a rejected item', row(item(3), { action: 'reject' }), { list: '1A 2A 6A+ 7A+', not: { 3: 'rejected' }, change: ['A', 'reject'] }],
  ['a rejected part of a combination', row(item(6), { action: 'reject' }), { list: '1A 2A 3A 7A', not: { 6: 'rejected' } }],
  ['a rejected item that another one needs', row(item(1), { action: 'reject' }), { list: '3A 6A+ 7A+', not: { 1: 'rejected', 2: 'deferred' }, held: ['2<1'] }],
  ['an alternative with a preview', { ...CHANGED, changes: [{ target: item(1), option: 'B' }, { target: item(2), action: 'reject' }] }, { list: '1B 3A 6A+ 7A+', change: ['A', 'B'] }],
  ['an alternative whose set does not fit the next item', row(item(1), { option: 'B' }), { list: '1B 2A*C 3A 6A+ 7A+' }],
  ['an alternative without a preview', { ...CHANGED, changes: [{ target: item(1), option: 'C' }, { target: item(2), action: 'reject' }] }, { list: '1C*S 3A 6A+ 7A+', blind: [1] }],
  ['the keep option', row(item(3), { option: 'K' }), { list: '1A 2A 6A+ 7A+', not: { 3: 'rejected' } }],
  ['an item without a preview, approved by name', row(item(5), { action: 'approve' }), { list: '1A 2A 3A 5A*S 6A+ 7A+', blind: [5], change: ['hold', 'A'] }],
  ['a request in free words', row(item(3), { instruction: '문구 앞에 아이콘을 넣어 주십시오' }), { list: '1A 2A 3AU 6A+ 7A+', same: true }],
  ['a request in free words with an alternative', row(item(3), { option: 'B', instruction: '아이콘도 추가' }), { list: '1A 2A 3B*U 6A+ 7A+', blind: [3], change: ['A', 'B'] }],
  ['a request in free words for an item without a preview', row(item(5), { instruction: '표 대신 목록으로' }), { list: '1A 2A 3A 5A*U 6A+ 7A+', blind: [5] }],
  ['a request that is not clear', row(item(3), { unclear: '무엇을 바꿀지 알 수 없음' }), { list: '1A 2A 6A+ 7A+', not: { 3: 'deferred' }, change: ['A', 'hold'], say: /모호해서 보류함: S01-3/ }],
  ['a whole decision', row('D08', { option: 'A' }), { list: '1A 2A 3A 6A+ 7A+ 8A*S', blind: [8], change: ['none', 'A'] }],
  ['stopping', { answer: 'stopped' }, { list: '', stopped: true, same: false }],
]) {
  test(`answer: ${name}`, async (t) => {
    const dir = await opened(t), r = await answer(dir, 2, given);
    assert.equal(r.code, 0, r.err);
    const a = approvalOf(dir), same = expected.same ?? false;
    assert.equal(short(a), expected.list);
    assert.equal(a.answeredBy, 'test');
    assert.equal(a.sameAsRecommended, same);
    assert.equal(/보지 못한 조합/.test(r.out), !same && !expected.stopped);
    assert.deepEqual(a.approvedWithoutPreview, (expected.blind ?? []).map(item));
    assert.deepEqual(a.heldByDependency.map((h) => `${h.item.slice(4)}<${h.because.slice(4)}`), expected.held ?? []);
    if (expected.change) assert.deepEqual([a.changes[0].from, a.changes[0].to, ...(a.changes[0].confidence === undefined ? [] : [a.changes[0].confidence])], expected.change);
    if (expected.say) assert.match(r.out, expected.say);
    const run = readRun(dir);
    assert.deepEqual(run.checkpoints.map((c) => [c.n, Boolean(c.closedAt), c.inputFollowUps]), [[1, true, 0], [2, true, 0]], 'no new question');
    if (expected.stopped) { assert.throws(() => requireApproval(dir, 2), { exitCode: 1, message: /사용자가 중단함/ }); return; }
    const status = statusOf(dir);
    for (const [n, s] of Object.entries(expected.not ?? {})) assert.equal(status[item(n)], s, item(n));
    for (const x of a.approvedItems) assert.equal(status[x.item], 'approved');
    assert.deepEqual(requireApproval(dir, 2), a);
    assert.deepEqual(checkRun(dir).filter((p) => !/필요한 승인 내용 기록이 없음/.test(p)), []);
  });
}
test('an option of a wording item whose words the table did not show is approved without a preview, the one in the table is not', async (t) => {
  const tried = (files) => { // `preview build` tries B too, and does not find the words of the table
    const { 'previews.json': p } = files;
    keptWording(files);
    otherWording(files);
    p.entries.push({ ...structuredClone(p.entries.find((e) => e.status === 'missing')), id: 'V012', kind: 'alternative', items: [item(3)], option: 'B', missingReason: 'copy' });
    p.counts.missing += 1;
  };
  for (const [option, blind] of [['A', []], ['B', [item(3)]]]) {
    const dir = await opened(t, tried), r = await answer(dir, 2, row(item(3), { option })), a = approvalOf(dir), own = a.approvedItems.find((x) => x.item === item(3));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([own.option, own.appliedBy, a.approvedWithoutPreview], [option, 'change-set', blind]);
    assert.equal(/시안 없이 승인: S01-3/.test(r.out), blind.length > 0);
    assert.deepEqual(checkRun(dir), []);
  }
});

test('hashes of the sets that are used: own, combination, own again for a part, none for a new one', async (t) => {
  const first = await opened(t);
  await answer(first, 2, { answer: 'approved' });
  const combo = setHash(first, 'combo/6-7.json'), a = approvalOf(first), of = (x, n) => x.approvedItems.find((y) => y.item === item(n)).changesSha256;
  assert.deepEqual(a.approvedCombos, [{ items: [item(6), item(7)], changesSha256: combo }]);
  assert.deepEqual([of(a, 1), of(a, 6)], [setHash(first, 'g/S01-1-A.json'), combo]);
  const second = await opened(t);
  await answer(second, 2, { ...CHANGED, changes: [{ target: item(6), action: 'reject' }, { target: item(1), option: 'C' }] });
  const b = approvalOf(second);
  assert.deepEqual(b.approvedCombos, []);
  assert.equal(of(b, 7), setHash(second, 'g/S01-7-A.json'));
  assert.equal(of(b, 1), null);
  assert.equal(of(b, 2), setHash(second, 'g/S01-2-A.json'), 'the approved set is named although a record writes it again');
  assert.deepEqual(b.approvedItems[1].requiredReasons, ['combo']);
});
test('a mixed answer on the sample page (K): the approved sets build a page without a trace of what was rejected', () => {
  const base = documentText(readFileSync(new URL('../assets/sample/mock-hash.html', import.meta.url)));
  const set = (ids, option, find, text, requires = []) => ({ schemaVersion: 1, items: ids.map((n) => ({ item: item(n), option })), requires: requires.map(item), baseSha256: sha256(base), edits: [{ op: 'replace', find, text, layer: 'css', copyIds: [] }], stateSteps: [], probes: [], probeSkipReason: '-', why: '-' });
  const meta = (size) => `.entry .meta { color: var(--soft); font-size: ${size}px; }`, name = 'placeholder="입력"', badge = '.badge { border-radius: 10px;', sort = '<button class="btn" id="task-sort">정렬</button>';
  const sets = [set([1], 'A', badge, '.badge { border-radius: 8px;'), set([1], 'B', badge, '.badge { border-radius: 4px;'), set([2], 'A', sort, sort.replace('정렬', '기한순 정렬')), set([3], 'A', name, 'placeholder="요청 제목"'),
    set([4], 'A', meta(12), meta(13)), set([5], 'A', meta(12), meta(14)), set([4, 5], 'A', meta(12), meta(15)), set([6], 'A', '기한순 정렬', '기한순 정렬(가까운 날부터)', [2])];
  const ids = [1, 2, 3, 4, 5, 6], decisions = ids.map((n) => ({ id: `D0${n}`, pick: 'A', targets: [{ item: item(n), defaultAction: 'implement', holdReason: '' }], options: ['A', 'B', 'C'].map((id) => ({ id, text: id, previewIds: [], incompatibleWith: [] })), openQuestion: null }));
  const items = ids.map((n) => ({ id: item(n), display: { final: 'visual' }, dependsOn: n === 6 ? [item(2)] : [] }));
  const previews = { entries: sets.filter((s) => s.items.length === 1).map((s, i) => ({ id: `V00${i + 1}`, kind: 'single', items: [s.items[0].item], option: s.items[0].option, status: 'ready' })) };
  const run = (changes) => answerTwo({ items, decisions, previews, sets, base }, { userText: '섞은 답', changes }).lists;
  const used = (a) => sets.filter((s) => [...a.approvedItems.filter((x) => x.appliedBy !== 'supplement'), ...a.approvedCombos].some((x) => x.changesSha256 === hashJson(s)));
  const all = composeSets(base, used(run([])));
  assert.ok(all.includes(meta(15)) && all.includes('가까운 날부터'));
  const mixed = run([{ target: item(1), option: 'B' }, { target: item(2), action: 'reject' }, { target: item(3), option: 'C' }, { target: item(4), action: 'reject' }]), applied = used(mixed), rejected = sets.filter((s) => !applied.includes(s));
  assert.equal(short(mixed), '1B 3C*S 5A');
  assert.deepEqual(mixed.heldByDependency, [{ item: item(6), because: item(2) }]);
  assert.deepEqual(rejectedTraces({ base, out: composeSets(base, applied), applied, rejected }), []);
  assert.notDeepEqual(rejectedTraces({ base, out: all, applied, rejected }), [], 'the page of the recommendation has traces of them');
});
test('a rejected item holds a whole chain that is written from its far end', () => {
  const ids = [1, 2, 3, 4, 5], base = ids.map((n) => `<i>글 ${n}</i>`).join('');
  const sets = ids.map((n) => ({ schemaVersion: 1, items: [{ item: item(n), option: 'A' }], requires: [], baseSha256: sha256(base), edits: [{ op: 'replace', find: `글 ${n}`, text: `새 글 ${n}`, layer: 'text', copyIds: [] }], stateSteps: [], probes: [], probeSkipReason: '-', why: '-' }));
  const decisions = ids.map((n) => ({ id: `D0${n}`, pick: 'A', targets: [{ item: item(n), defaultAction: 'implement', holdReason: '' }], options: [{ id: 'A', text: 'A', previewIds: [], incompatibleWith: [] }], openQuestion: null }));
  const items = ids.map((n) => ({ id: item(n), display: { final: 'visual' }, dependsOn: n < 5 ? [item(n + 1)] : [] }));
  const previews = { entries: ids.map((n) => ({ id: `V00${n}`, kind: 'single', items: [item(n)], option: 'A', status: 'ready' })) };
  const { lists } = answerTwo({ items, decisions, previews, sets, base }, { userText: '5번 거절', changes: [{ target: item(5), action: 'reject' }] });
  assert.equal(short(lists), '');
  assert.deepEqual(lists.heldByDependency, [1, 2, 3, 4].map((n) => ({ item: item(n), because: item(n + 1) })));
});
test('options that cannot be used together: the named one stays, the other is held', async (t) => {
  const clash = (f) => { f['decisions-2.json'].decisions[0].options[1].incompatibleWith = [{ item: item(3), option: 'A' }]; };
  const dir = await opened(t, clash);
  await answer(dir, 2, { ...CHANGED, changes: [{ target: item(1), option: 'B' }, { target: item(2), action: 'reject' }] });
  assert.equal(short(approvalOf(dir)), '1B 6A+ 7A+');
  assert.deepEqual(approvalOf(dir).heldByDependency, [{ item: item(3), because: item(1) }]);
  const both = await opened(t, clash);
  await answer(both, 2, { ...CHANGED, changes: [{ target: item(1), option: 'B' }, { target: item(2), action: 'reject' }, { target: item(3), action: 'approve' }] });
  assert.equal(short(approvalOf(both)), '1B 6A+ 7A+', 'between two named ones the earlier number stays');
});
test('an item that is held for its dependency pushes nothing else out', async (t) => {
  const dir = await opened(t, (f) => { f['decisions-2.json'].decisions[1].options.push({ id: 'B', text: '다른 안', previewIds: [], noPreviewReason: '', incompatibleWith: [{ item: item(3), option: 'A' }] }); });
  await answer(dir, 2, { ...CHANGED, changes: [{ target: item(1), action: 'reject' }, { target: item(2), option: 'B' }] });
  assert.equal(short(approvalOf(dir)), '3A 6A+ 7A+');
});
test('a recommendation that no longer fits together is not approved', async (t) => {
  const gone = await opened(t);
  rmSync(join(gone, 'previews/changes/combo/6-7.json'));
  const late = await answer(gone, 2, { answer: 'approved' });
  assert.deepEqual([late.code, /권고 조합을 점검한 뒤 변경 묶음이 바뀜/.test(late.err), readRun(gone).checkpoints[1].closedAt], [1, true, '']);
  const dir = await opened(t, (f) => { delete f['previews/changes/combo/6-7.json']; });
  const r = await answer(dir, 2, { answer: 'approved' });
  assert.deepEqual([r.code, /점검한 권고 조합을 그대로 적용하지 못함: S01-7/.test(r.err)], [1, true]);
  assert.equal(readRun(dir).checkpoints[1].closedAt, '');
});
test('several changes in one answer', async (t) => {
  const dir = await opened(t);
  await answer(dir, 2, { ...CHANGED, changes: [{ target: item(1), action: 'reject' }, { target: item(7), action: 'reject' }, { target: 'D04', choice: 1, confidence: 0.95, confidenceWhy: '직접 답함' }, { target: item(5), action: 'approve' }, { target: item(3), instruction: '더 짧게' }] });
  assert.equal(short(approvalOf(dir)), '3AU 4A 5A*S 6A');
  assert.deepEqual(approvalOf(dir).changes.at(-1), { target: item(3), from: 'A', to: 'A', userText: '더 짧게' });
});
test('an answer that is not well formed is not recorded', async (t) => {
  const dir = await opened(t);
  for (const [given, expected] of [
    [{ answer: 'yes' }, /approved, changed, stopped/], [{ answer: 'approved', note: 'x' }, /모르는 항목 note/], [{ answer: 'approved', changes: [{ target: item(1), action: 'reject' }] }, /바꿀 내용을 적지 않음/],
    [row('S09-1', { action: 'reject' }), /없는 항목이나 결정: S09-1/], [row(item(1), { option: 'Z' }), /없는 선택지: Z/], [row(item(1), { action: 'reject', option: 'B' }), /하나만/], [row(item(3), { option: 'K', instruction: '아이콘만 추가' }), /S01-3: 선택지 K\(유지\)와 수정 요청을 함께/], [row(item(1), {}), /하나만/], [row(item(1), { action: 'maybe' }), /approve, reject/],
    [row('D04', { choice: 9, confidence: 1, confidenceWhy: 'x' }), /없는 답 번호/], [row('D04', { choice: 1 }), /confidence/], [row(item(4), { choice: 1, confidence: 1, confidenceWhy: 'x' }), /결정 번호로 적음: D04/], [row('D01', { choice: 1, confidence: 1, confidenceWhy: 'x' }), /없는 답 번호/],
    [{ ...CHANGED, changes: [{ target: item(1), action: 'reject' }, { target: 'D01', option: 'B' }] }, /두 번 나온 항목/], [{ answer: 'changed', changes: [{ target: item(1), action: 'reject' }] }, /사용자가 한 말/],
  ]) {
    const r = await answer(dir, 2, given);
    assert.equal(r.code, 2, r.out);
    assert.match(r.err, expected);
  }
  assert.equal(existsSync(join(dir, 'approval-2.json')), false);
  assert.equal(readRun(dir).checkpoints[1].closedAt, '');
  assert.equal((await answer(dir, 2, { answer: 'approved' })).code, 0, 'the same checkpoint still takes an answer');
});

// ---------- who answered, in which words, and what was shown ----------

test('an answer names who gave it and in which words: nothing is taken for granted', async (t) => {
  const dir = await opened(t), file = join(dir, 'answer.json'), give = (value) => { writeJson(file, value); return pf(dir, 'checkpoint', 'answer', '2', '--answer', 'answer.json'); };
  for (const [given, expected] of [
    [{ answer: 'approved', userText: '권고대로' }, /answeredBy 에 user 나 test/], [{ answer: 'approved', answeredBy: 'agent', userText: '권고대로' }, /answeredBy 에 user 나 test/], [{ answer: 'stopped', userText: '중단' }, /answeredBy/],
    [{ answer: 'approved', answeredBy: 'user' }, /userText 에 사용자가 한 말/], [{ answer: 'approved', answeredBy: 'user', userText: ' ' }, /userText 에 사용자가 한 말/], [{ answer: 'stopped', answeredBy: 'user' }, /userText 에 사용자가 한 말/],
  ]) {
    const r = await give(given);
    assert.equal(r.code, 2, r.out);
    assert.match(r.err, expected);
  }
  assert.deepEqual([existsSync(join(dir, 'approval-2.json')), readRun(dir).checkpoints[1].closedAt], [false, '']);
  assert.equal((await give({ answer: 'approved', answeredBy: 'user', userText: '권고대로 승인' })).code, 0);
  assert.deepEqual([approvalOf(dir).answeredBy, approvalOf(dir).userText], ['user', '권고대로 승인']);
  const one = proposalRun(t, () => {}, { until: 1 });
  await pf(one, 'checkpoint', 'open', '1');
  writeJson(join(one, 'answer.json'), { answer: 'approved' });
  const r = await pf(one, 'checkpoint', 'answer', '1', '--answer', 'answer.json');
  assert.deepEqual([r.code, /answeredBy/.test(r.err), existsSync(join(one, 'approval-1.json'))], [2, true, false]);
});
for (const [name, edit] of [['who answered', (v) => { v.answeredBy = 'user'; }], ['the words of the answer', (v) => { v.userText = '다른 말'; }]]) {
  test(`approved hash: changing ${name} in the record of either checkpoint stops with 1`, async (t) => {
    const one = proposalRun(t, () => {}, { until: 1 }), two = await opened(t);
    await pf(one, 'checkpoint', 'open', '1');
    for (const [n, dir] of [[1, one], [2, two]]) {
      assert.equal((await answer(dir, n, { answer: 'approved' })).code, 0);
      requireApproval(dir, n);
      change(dir, `approval-${n}.json`, edit);
      assert.throws(() => requireApproval(dir, n), { exitCode: 1, message: /해시와 다름/ }, `checkpoint ${n}`);
    }
  });
}
test('checkpoint 2 takes no approval of a proposal that was not opened, and says how to open it', async (t) => {
  const dir = await opened(t);
  openedBy(dir, 'not-tried');
  for (const given of [{ answer: 'approved' }, row(item(3), { action: 'reject' }), { answer: 'changed' }]) {
    const r = await answer(dir, 2, given);
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, /제시본을 아직 열지 않음[^]*draft open/);
  }
  assert.deepEqual([existsSync(join(dir, 'approval-2.json')), readRun(dir).checkpoints[1].closedAt, readRun(dir).checkpoints[1].inputFollowUps], [false, '', 0]);
  await openDraft(dir);
  assert.equal((await answer(dir, 2, { answer: 'approved' })).code, 0, 'the same checkpoint goes on');
  assert.equal(approvalOf(dir).opened, 'browser');
  const stopped = await opened(t);
  openedBy(stopped, 'not-tried');
  assert.equal((await answer(stopped, 2, { answer: 'stopped' })).code, 0, 'the user may stop without looking');
});
test('an approval that only the path was told for is recorded as such, and cannot be made another one later', async (t) => {
  const dir = await opened(t), seen = await opened(t), told = /브라우저로 열지 못하고 경로만 알린 채/;
  await openDraft(dir, '화면이 없는 환경');
  const r = await answer(dir, 2, { answer: 'approved' });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, told);
  assert.equal(approvalOf(dir).opened, 'path-only');
  assert.doesNotMatch((await answer(seen, 2, { answer: 'approved' })).out, told);
  change(dir, 'approval-2.json', (v) => { v.opened = 'browser'; });
  assert.throws(() => requireApproval(dir, 2), { exitCode: 1, message: /해시와 다름/ });
});

// ---------- the calls of a question tool ----------

const LIMITS = { 'Claude Code AskUserQuestion': [4, 4], 'Codex request_user_input': [3, 3] };
/** The calls that the output tells for each tool: { tool: [[{ id, press, rest }]] }. */
function callsIn(out) {
  const calls = {};
  let tool;
  for (const line of out.slice(out.indexOf('질문 도구의 한도')).split('\n').slice(1)) {
    const name = /^ {2}(\S.*?)\(질문 (\d)개, 선택지 (\d)개까지\)$/.exec(line), call = /^ {4}호출 (\d+): (.+)$/.exec(line);
    if (name) { [, tool] = name; calls[tool] = []; assert.deepEqual(name.slice(2).map(Number), LIMITS[tool]); }
    else if (call) {
      assert.equal(Number(call[1]), calls[tool].length + 1);
      calls[tool].push(call[2].split(' / ').map((q) => { const [, id, press, rest] = /^(.+?)\[(.+?)\](?: 질문 글에 적고 기타로 받음\[(.+)\])?$/.exec(q); return { id, press: press.split(', '), rest: rest?.split(', ') ?? [] }; }));
    }
  }
  return calls;
}
test('five questions with five choices each fit both tools, and no choice is lost', () => {
  const asked = [1, 2, 3, 4, 5].map((q) => ({ id: `D0${q}`, choices: ['A', 'B', 'C', 'D', 'E'].map((key) => ({ key, pick: key === 'E' })) }));
  for (const [questions, options] of Object.values(LIMITS)) {
    const calls = toolCalls(asked, { questions, options });
    assert.ok(calls.length === 2 && calls.every((c) => c.length <= questions), JSON.stringify(calls));
    assert.deepEqual(calls.flat().map((q) => q.id), asked.map((q) => q.id));
    for (const q of calls.flat()) {
      assert.ok(q.press.length <= options && q.press.includes('E'), 'the recommended one can be pressed');
      assert.deepEqual([...q.press, ...q.rest].sort(), ['A', 'B', 'C', 'D', 'E']);
    }
  }
  assert.deepEqual(toolCalls([{ id: 'D01', choices: [{ key: '1' }, { key: '2' }] }], { questions: 3, options: 3 }), [[{ id: 'D01', press: ['1', '2'], rest: [] }]]);
});
test('checkpoint 2 with every question and more choices than a tool takes: both sets are within the limits and complete', async (t) => {
  const dir = proposalRun(t, (f) => {
    const { decisions } = f['decisions-2.json'], more = (d, ids) => d.options.push(...ids.map((id) => ({ id, text: `안 ${id}`, previewIds: [], noPreviewReason: '글로 설명함', incompatibleWith: [] })));
    more(decisions[0], ['D']);
    more(decisions[2], ['C', 'D']);
    decisions[0].ask = decisions[2].ask = true;
    decisions[3].openQuestion.choices.push({ text: '밖의 사람', leadsTo: 'B' });
  }), { out, code, err } = await pf(dir, 'checkpoint', 'open', '2');
  assert.equal(code, 0, err);
  const calls = callsIn(out), all = { '전체 승인': ['권고대로 승인', '일부 변경', '중단'], D01: ['A', 'B', 'C', 'D', 'K'], D03: ['A', 'B', 'C', 'D', 'K'], D04: ['1', '2', '3', '4', '5'] };
  assert.deepEqual(Object.fromEntries(Object.entries(calls).map(([tool, c]) => [tool, c.map((q) => q.length)])), { 'Claude Code AskUserQuestion': [4], 'Codex request_user_input': [3, 1] });
  for (const [tool, list] of Object.entries(calls)) {
    assert.deepEqual(list.flat().map((q) => q.id), Object.keys(all));
    for (const q of list.flat()) { assert.ok(q.press.length <= LIMITS[tool][1], tool); assert.deepEqual([...q.press, ...q.rest].sort(), [...all[q.id]].sort(), `${tool} ${q.id}`); }
  }
  const REST = "\n    호출 1 에서 전체를 권고대로 승인받았거나(말로 한 답도 같음) 중단이면 남은 호출을 부르지 않음. 권고대로면 묻지 않은 결정(D04)도 권고대로임.";
  assert.deepEqual([out.split(REST).length, out.indexOf(REST) > out.indexOf('Codex request_user_input')], [2, true], 'only the tool that needs a second call is told when to leave it out');
  for (const text of ['5) 밖의 사람(안 B)', 'D) 안 D']) assert.ok(out.includes(text), `${text} is told in words too`);
});

test('the documents tell the limits that the output keeps, for both tools', () => {
  const doc = (path) => readFileSync(new URL(path, import.meta.url), 'utf8'), own = doc('../SKILL.md'), steps = doc('../references/checkpoints.md'), setup = doc('../../setup-persona-feedback/SKILL.md');
  for (const [tool, [questions, options]] of Object.entries(LIMITS)) {
    const name = `\`${tool.split(' ').at(-1)}\``;
    assert.ok(steps.includes(`| ${name} | ${questions} | ${options} |`), tool);
    assert.ok(own.includes(`${name}. 한 번에 질문 ${questions}개, 선택지 ${options}개까지`), tool);
    assert.ok(setup.includes(`${name}(선택지 ${options}개까지)`), tool);
  }
});

test('the documents name the verdicts of preflight as it prints them', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const printed = [.../const VERDICTS = \{(.+)\};/.exec(read('./lib/preflight.mjs'))[1].matchAll(/'(.+?)'/g)].map((m) => m[1]);
  assert.equal(printed.length, 3);
  const named = ['unsupported.md', 'scout.md'].map((f) => [...read(`../references/${f}`).matchAll(/판정이 ((?:`[^`]+`(?:, )?)+)/g)].flatMap((m) => [...m[1].matchAll(/`([^`]+)`/g)].map((x) => x[1])));
  assert.deepEqual(named, [[printed[2], printed[1]], [printed[1]]]);
  assert.ok(read('../references/unsupported.md').includes(`- \`${printed[1]}\` 을 \`${printed[0]}\` 으로 적지 않는다.`));
});

// ---------- an empty partial change ----------

test('an empty partial change asks once more, then stops without a guess, and goes on after a resume', async (t) => {
  const dir = await opened(t), state = () => { const c = readRun(dir).checkpoints[1]; return [Boolean(c.closedAt), c.inputFollowUps]; };
  const first = await answer(dir, 2, { answer: 'changed' });
  assert.deepEqual([first.code, state()], [1, [false, 1]]);
  assert.match(first.out, /한 번 더 받음/);
  const second = await answer(dir, 2, { answer: 'changed', userText: ' ' });
  assert.deepEqual([second.code, state()], [1, [false, 1]]);
  assert.match(second.err, /추측하지 않고/);
  assert.equal(existsSync(join(dir, 'approval-2.json')), false);
  assert.match((await pf(dir, 'checkpoint', 'open', '2')).out, /이어감. 보인 내용이 그대로임/);
  assert.equal((await answer(dir, 2, row(item(3), { action: 'reject' }))).code, 0);
  assert.equal(short(approvalOf(dir)), '1A 2A 6A+ 7A+', 'what is not named follows its default');
  assert.deepEqual(readRun(dir).checkpoints.map((c) => c.inputFollowUps), [0, 1]);
});

// ---------- opening ----------

test('checkpoints open once each, in order, and a third one never', async (t) => {
  const fresh = proposalRun(t, () => {}, { until: 1 });
  for (const n of ['2', '3', '0']) assert.equal((await pf(fresh, 'checkpoint', 'open', n)).code, 1, n);
  assert.deepEqual(readRun(fresh).checkpoints, []);
  const dir = await opened(t);
  assert.match((await pf(dir, 'checkpoint', 'open', '1')).err, /이미 답을 받아/);
  assert.equal((await answer(dir, 2, { answer: 'approved' })).code, 0);
  const again = await pf(dir, 'checkpoint', 'open', '2');
  assert.deepEqual([again.code, /이미 답을 받아 다시 열 수 없음/.test(again.err)], [1, true]);
  assert.equal((await answer(dir, 2, { answer: 'approved' })).code, 1);
  assert.equal((await pf(dir, 'checkpoint', 'open', '3')).code, 1);
  assert.equal(readRun(dir).checkpoints.length, 2);
  assert.equal((await answer(proposalRun(t), 2, { answer: 'approved' })).code, 1, 'an answer without an open checkpoint');
  for (const argv of [['open'], ['open', 'two'], ['open', '1', '2'], ['answer', '2'], ['answer', '2', '--answer', 'none.json']]) assert.equal((await pf(dir, 'checkpoint', ...argv)).code, argv[3] ? 1 : 2, argv.join(' '));
});
test('checkpoint 2 does not open when the first approval no longer holds', async (t) => {
  const dir = proposalRun(t);
  change(dir, 'panel-candidates.json', (v) => { v.candidates[0].seed = '8'; });
  assert.match((await pf(dir, 'checkpoint', 'open', '2')).err, /확인 1에서 보인 후보안이나 결정이 승인 뒤 바뀜/);
  assert.equal(readRun(dir).checkpoints.length, 1);
});
for (const [name, edit, expected, code = 1] of [
  ['an unfrozen opinion', (f) => { f['opinions.json'].frozenSha256 = ''; }, /동결하지 않음/],
  ['a screen text without consensus', (f) => { f['copy.json'].entries.push({ id: 'C02', item: item(1), option: 'A', text: '새 문구' }); }, /합의하지 않은 화면 문구: C02/],
  ['a screen text without consensus, and says what to run', (f) => { f['copy.json'].entries.push({ id: 'C02', item: item(1), option: 'A', text: '새 문구' }); }, /C02[^\n]*wording extract[^\n]*wording apply[^\n]*draft build/],
  ['a name in the draft', (f) => { f['checkpoint-2/draft.html'] += '<p>김나래</p>'; }, /draft\.html: P01 의 이름 1곳/],
  ['an original sentence in the draft', (f) => { f['checkpoint-2/draft.html'] += '<p>매일 아침 보고서를 정리하며</p><p>이다온 씨는 회의 일정을 관리합니다.</p>'; }, /draft\.html: P02 의 원문 1곳/],
  ['a missing file', (f) => { delete f['copy.json']; }, /보일 파일이 없음: copy\.json/, 2],
  ['a broken rule between documents', (f) => { f['decisions-2.json'].decisions[4].targets = [{ item: item(5), defaultAction: 'implement', holdReason: '' }]; }, /시안이 없는데 보류가 아닌 항목/],
  ['too many missing previews', (f) => {
    for (const e of f['previews.json'].entries.filter((x) => ['V004', 'V006', 'V007'].includes(x.id))) Object.assign(e, { status: 'missing', preview: null, elements: null, checks: null, missingReason: 'anchor' });
    for (const n of [5, 6]) Object.assign(f['decisions-2.json'].decisions[n].targets[0], { defaultAction: 'hold', holdReason: 'no-preview' });
    f['previews.json'].combination.items = f['previews.json'].combination.items.slice(0, 3);
    f['previews.json'].entries.at(-1).items = [1, 2, 3].map(item);
  }, /확인 2를 열지 않음\. 시안 없음 4건이 필요한 6건의 30%/],
]) {
  test(`checkpoint 2 does not open with ${name}`, async (t) => {
    const dir = proposalRun(t, edit), r = await pf(dir, 'checkpoint', 'open', '2');
    assert.equal(r.code, code, r.out);
    assert.match(r.err, expected);
    assert.equal(readRun(dir).checkpoints.length, 1);
  });
}
test('how many previews may be missing', () => {
  const run = (total, missing, more = {}) => {
    const n = Array.from({ length: total }, (_, i) => i + 1);
    return previewShortfall({ limits: { missingMin: 3, missingShare: 0.3 }, items: n.map((i) => ({ id: item(i), display: { final: more.type ?? 'visual' } })), decisions: n.map((i) => ({ pick: 'A', targets: [{ item: item(i), defaultAction: more.action ?? 'implement' }] })),
      previews: { entries: n.map((i) => ({ kind: 'single', items: [item(i)], option: 'A', status: i <= missing ? 'missing' : more.rest ?? 'ready' })) } });
  };
  for (const [total, missing] of [[10, 3], [3, 1], [3, 2], [1, 0]]) assert.equal(run(total, missing), '', `${missing} of ${total}`);
  for (const [total, missing] of [[10, 4], [3, 3], [1, 1]]) assert.notEqual(run(total, missing), '', `${missing} of ${total}`);
  assert.equal(run(3, 3, { type: 'wording' }), '', 'wordings only');
  assert.equal(run(3, 3, { action: 'none' }), '', 'items that keep the screen');
  assert.equal(run(3, 0, { rest: 'no-visible-change' }), '');
  assert.notEqual(run(8, 2, { rest: 'no-visible-change' }), '', 'items without a visible change are not counted, so all are missing');
});
test('what the conversation shows', async (t) => {
  const long = Array.from({ length: 10 }, (_, i) => `문구 ${i}`);
  const dir = proposalRun(t, (f) => {
    f['items.json'].items[2].wording = long.map((after) => ({ ...f['items.json'].items[2].wording[0], after }));
    f['previews.json'].conflicts = [{ items: [item(1), item(3)], kind: 'interaction', foundIn: { set: 'recommended', screen: 'S01', state: 'a', probe: null }, evidence: '겹침', verdict: 'conflict', why: '같은 자리', resolution: 'remaining' }];
    f['previews/cross-probes.json'].probes = [{ id: 'X01', items: [item(1)], from: { screen: 'S01', state: 'a' }, steps: [], ready: null, expect: [{ selector: '#save', check: 'exists' }], why: '다른 경로' }];
    f['previews.json'].combination.probesSkipped = [{ id: 'X01', reason: '상한' }];
  });
  const agreed = join(dir, 'wording/agreed.json');
  writeJson(agreed, { schemaVersion: 1, sha256: [...readJson(agreed).sha256, ...long.map((x) => sha256(x))] });
  change(dir, 'checkpoint-2/manifest.json', (m) => { m.opened = { method: 'path-only', ok: false }; });
  const { out, code, err } = await pf(dir, 'checkpoint', 'open', '2');
  assert.equal(code, 0, err);
  for (const part of [/draft\.html\n제시본을 브라우저로 열지 못해/, /전체 8건, 화면 변경 항목 7건, 문구 변경 항목 1건, 권고대로 승인하면 구현 5건/, /바뀌는 문구 10개\n  S01-3 저장 단추/, /시안 없음 1건\n  S01-5 개선 5\(고칠 위치를 찾지 못함\)/, /남은 충돌 1건\n  S01-1, S01-3: 같은 자리/, /조합 미점검 1건\n  확인 조작 X01/,
    /되돌리기 어려운 변경 1건\n  S01-5/, /확신 미달\. 기본 권고는 보류 1건\n  D04\(S01-4\) 누가 씁니까 1\) 모든 직원\(안 A\).*3\) 모름\(보류\)/, /나머지 2개는 제시본에서/]) assert.match(out, part);
  assert.equal(out.match(/S01-3 저장 단추: 저장 에서/g).length, 8);
});

test('checkpoint 2 does not open while the words are still being agreed', async (t) => {
  const dir = proposalRun(t), state = (status) => updateRun(dir, (r) => { r.phases.wording = { ...r.phases.wording, status, startedAt: '2026-01-02T03:04:05.000Z' }; });
  state('running');
  const r = await pf(dir, 'checkpoint', 'open', '2');
  assert.deepEqual([r.code, readRun(dir).checkpoints.length], [1, 1]);
  assert.match(r.err, /문안 합의를 시작하고 끝내지 않음[^\n]*wording extract[^\n]*wording apply[^\n]*draft build/);
  state('pending');
  assert.match((await pf(dir, 'checkpoint', 'open', '2')).err, /문안 합의를 마치지 않음[^\n]*wording extract/, 'step 8 was never done, though every screen text is agreed');
  state('done');
  await opened(t);
  assert.equal((await pf(dir, 'checkpoint', 'open', '2')).code, 0);
});
const SET_3 = 'previews/changes/g/S01-3-A.json', REDRAW = /preview build, preview combine --set recommended, draft build/;
/** What `wording apply` leaves when the consensus turned the new text of item 3 into another one. */
function reworded(dir, from, to) {
  writeJson(join(dir, 'wording/map.json'), { schemaVersion: 1, applied: true, fixed: {}, entries: [{ n: 1, label: `${item(3)} 화면 문구`, text: from, places: [{ file: 'items.json', path: ['items', 2, 'wording', 0, 'after'] }, { file: 'copy.json', path: ['entries', 0, 'text'] }] }] });
  writeFileAtomic(join(dir, 'wording/text.md'), `\`1 ${item(3)} 화면 문구\`\n${to}\n`);
  change(dir, 'items.json', (v) => { v.items[2].wording[0].after = to; });
  change(dir, 'copy.json', (v) => { v.entries[0].text = to; });
  change(dir, 'wording/agreed.json', (v) => { v.sha256.push(sha256(to)); });
}
for (const [name, to] of [['another', '메모 남기기'], ['a shorter', '메모'], ['a longer', '메모 저장 하기']]) {
  test(`checkpoint 2 does not open while the change sets keep the words from before the consensus: ${name} text`, async (t) => {
    const dir = proposalRun(t);
    reworded(dir, '메모 저장', to);
    present(dir);
    const kept = await pf(dir, 'checkpoint', 'open', '2');
    assert.deepEqual([kept.code, readRun(dir).checkpoints.length], [1, 1], kept.out);
    assert.match(kept.err, /S01-3-A 의 변경 묶음에 옛 문구가 남음\(메모 저장\)/);
    assert.match(kept.err, REDRAW);
    change(dir, SET_3, (v) => { v.edits[0].text = `>${to}</button>`; });
    const drawn = await pf(dir, 'checkpoint', 'open', '2');
    assert.equal(drawn.code, 1, drawn.out);
    assert.match(drawn.err, /권고 조합을 점검한 뒤 변경 묶음이 바뀜/);
    assert.match(drawn.err, REDRAW);
    present(dir);
    const opened2 = await pf(dir, 'checkpoint', 'open', '2');
    assert.equal(opened2.code, 0, opened2.err);
  });
}
test('a former text that the page itself has, or that is part of a name in the code, is no old wording', async (t) => {
  const dir = proposalRun(t, (f) => { Object.assign(f['previews/changes/g/S01-3-A.json'].edits[0], { find: '<button id="save">저장</button>', text: '<button id="save" class="보관함">저장하기</button><i>저장</i>' }); });
  reworded(dir, '저장', '저장하기');
  present(dir);
  assert.equal((await pf(dir, 'checkpoint', 'open', '2')).code, 0);
  reworded(dir, '보관', '저장하기');
  present(dir);
  const r = await pf(dir, 'checkpoint', 'open', '2');
  assert.equal(r.code, 0, r.err);
});
test('a change set that changes after its picture was made or shown stops the checkpoint and the answer', async (t) => {
  const file = 'previews/changes/g/S01-1-B.json', drawn = (dir) => { change(dir, 'previews.json', (v) => { v.entries.find((e) => e.id === 'V011').changesSha256 = [setHash(dir, 'g/S01-1-B.json')]; }); present(dir); };
  const dir = proposalRun(t);
  drawn(dir);
  assert.equal((await pf(dir, 'checkpoint', 'open', '2')).code, 0);
  change(dir, file, (v) => { v.edits[0].text = '.a{color:lime}\n.b{color:lime}'; });
  for (const r of [await pf(dir, 'checkpoint', 'open', '2'), await answer(dir, 2, { answer: 'approved' })]) {
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, /시안을 만든 뒤 변경 묶음이 바뀐 항목: S01-1\./);
    assert.match(r.err, REDRAW);
  }
  assert.equal(existsSync(join(dir, 'approval-2.json')), false);
  drawn(dir);
  assert.equal((await pf(dir, 'checkpoint', 'open', '2')).code, 0);
  assert.equal((await answer(dir, 2, { answer: 'approved' })).code, 0);
});
test('checkpoint 2 lists the changed words of every item that would change, and names another screen', async (t) => {
  const dir = await opened(t, (f) => {
    const { items } = f['items.json'], word = (after, more) => ({ ...items[2].wording[0], after, ...more });
    f['screen-plan.json'].screens.push({ ...structuredClone(f['screen-plan.json'].screens[0]), id: 'S02', title: '상세' });
    f['elements.json'].items.push({ ...structuredClone(f['elements.json'].items[0]), screen: 'S02' });
    f['previews.json'].combination.statesChecked = 2;
    f['assignments.json'].uncoveredScreens = [{ screen: 'S02', reason: '문구만 바뀜' }];
    items[0].wording = [word('메모 보관', { at: 'S02:a' })];
    items[7].wording = [word('쓰지 않는 문구')];
    f['wording/agreed.json'].sha256.push(...['메모 보관', '쓰지 않는 문구'].map((x) => sha256(x)));
  }), { out } = await pf(dir, 'checkpoint', 'open', '2');
  assert.match(out, /바뀌는 문구 2개\n  S01-3 저장 단추: 저장 에서 메모 저장\n  S01-1\(S02 화면\) 저장 단추: 저장 에서 메모 보관\n/);
  assert.doesNotMatch(out, /쓰지 않는 문구/, 'the item keeps the screen');
});
test('checkpoint 2 says how it stands and whether the page was opened', async (t) => {
  for (const [method, expected] of [['browser', /\n기본 브라우저로 열었음\n/], ['path-only', /\n제시본: \S.*draft\.html\n제시본을 브라우저로 열지 못해 그림을 보여 드리지 못했습니다\. 위 파일을 직접 열어 보신 뒤 답해 주십시오\. [^\n]*\n[^]*\n물을 것\n[^]*\n그림을 읽는 도구로 연 그림은 모델만 봄\. 사용자에게 보였다고 말하지 않음\n묻기 전에:/], ['not-tried', /\n아직 열지 않음\. draft open 을 실행/]]) {
    const dir = proposalRun(t);
    change(dir, 'checkpoint-2/manifest.json', (m) => { m.opened = { method, ok: method === 'browser' }; });
    const { out } = await pf(dir, 'checkpoint', 'open', '2');
    assert.match(out, /^확인 2: 처음 보임\. 아직 답을 받지 않음\n/);
    assert.match(out, expected);
    assert.equal(out.split('열지 못').length, method === 'path-only' ? 2 : 1, 'told once');
    assert.match((await pf(dir, 'checkpoint', 'open', '2')).out, /^확인 2: 이어감\. 보인 내용이 그대로임\n/);
  }
});

// ---------- the example of a partial answer ----------

/** What the conversation writes into the answer file for the words of an example. */
function changesFrom(words, n) {
  const parts = words.split(', '), changes = [], rejected = [];
  assert.equal(parts.pop(), '나머지는 권고대로');
  for (const part of parts) {
    let m;
    if ((m = /^(D\d+): (.+)$/.exec(part)) && n === 1) changes.push({ target: m[1], to: m[2] });
    else if ((m = /^(D\d+): (\d+)번$/.exec(part))) changes.push({ target: m[1], choice: Number(m[2]), confidence: 0.9, confidenceWhy: '사용자가 답함' });
    else if ((m = /^(S\d+-\d+): (\w+)안$/.exec(part))) changes.push({ target: m[1], option: m[2] });
    else if ((m = /^(S\d+-\d+) 승인$/.exec(part))) changes.push({ target: m[1], action: 'approve' });
    else if ((m = /^(S\d+-\d+)( 거절)?$/.exec(part))) rejected.push(m[1]);
    else assert.fail(`not a part of an answer: ${part}`);
  }
  return [...changes, ...rejected.map((target) => ({ target, action: 'reject' }))];
}
const exampleOf = (out) => /일부 변경에 적을 예: (.+)/.exec(out)[1];
const without = (...gone) => (f) => { // a run that has only the other items
  const left = (id) => !gone.map(item).includes(id), p = f['previews.json'];
  f['items.json'].items = f['items.json'].items.filter((x) => left(x.id));
  f['decisions-2.json'].decisions = f['decisions-2.json'].decisions.filter((d) => left(d.targets[0].item));
  p.entries = p.entries.filter((e) => e.kind === 'combined' || left(e.items[0]));
  for (const e of p.entries) e.items = e.items.filter(left);
  p.combination.items = p.combination.items.filter((x) => left(x.item));
  if (!p.combination.items.length) p.entries = p.entries.filter((e) => e.kind !== 'combined');
  if (!left(item(3))) f['copy.json'].entries = [];
  Object.assign(p.counts, { visual: f['items.json'].items.filter((x) => x.display.final === 'visual').length, wording: Number(left(item(3))), ready: p.entries.filter((e) => e.status === 'ready').length, missing: p.entries.filter((e) => e.status === 'missing').length });
  for (const file of Object.keys(f)) if (/changes\/g\//.test(file) && !left(file.match(/S01-\d+/)[0])) delete f[file];
  if (gone.includes(6) || gone.includes(7)) delete f['previews/changes/combo/6-7.json'];
};
for (const [name, edit, words] of [
  ['the whole run', undefined, 'S01-1, S01-2 거절, D04: 1번, 나머지는 권고대로'],
  ['no open question', without(4), 'S01-1, S01-2 거절, 나머지는 권고대로'],
  ['one item that would be built', without(1, 2, 4, 5, 6, 7, 8), 'S01-3 거절, 나머지는 권고대로'],
  ['nothing but an open question', without(1, 2, 3, 5, 6, 7, 8), 'D04: 1번, 나머지는 권고대로'],
  ['nothing but an item that keeps the screen', without(1, 2, 3, 4, 5, 6, 7), 'S01-8: A안, 나머지는 권고대로'],
]) {
  test(`example of a partial answer, ${name}: it names what this run has and is accepted as it stands`, async (t) => {
    const dir = proposalRun(t, edit), shown = await pf(dir, 'checkpoint', 'open', '2');
    assert.equal(shown.code, 0, shown.err);
    assert.equal(exampleOf(shown.out), words);
    const empty = await answer(dir, 2, { answer: 'changed' });
    assert.ok(empty.out.includes(`예: ${words}\n`), 'the follow-up gives the same example');
    const changes = changesFrom(words, 2), r = await answer(dir, 2, { answer: 'changed', userText: words, changes });
    assert.equal(r.code, 0, r.err);
    assert.equal(approvalOf(dir).changes.length, changes.length);
  });
}
test('both checkpoints show every decision with its options, the recommended one, why, how sure and why so sure', async (t) => {
  const one = await pf(proposalRun(t, (f) => { Object.assign(f['decisions-1.json'].decisions[0], { why: '화면의 글이 사무용', confidence: 0.85, confidenceWhy: '글에서 직접 확인' }); }, { until: 1 }), 'checkpoint', 'open', '1');
  assert.match(one.out, /\n결정 1건\n  D01: A\) 25명\(권고\) B\) 30명 K\) 유지\n    근거: 화면의 글이 사무용\n    확신 0\.85\. 확신의 근거: 글에서 직접 확인\n물을 것\n/, one.err);
  const two = await pf(proposalRun(t), 'checkpoint', 'open', '2');
  for (const part of [/\n결정 8건\n  D01\(S01-1 권고 1번\): A\) 파랑\(권고\) B\) 초록 C\) 아이콘 추가 시안 없음\(대안\) K\) 유지\n    근거: 화면에서 확인함\n    확신 0\.90\. 확신의 근거: 직접 확인\n/, /\n  D04\(S01-4 보류: 확신 미달\): .*\n.*\n    확신 0\.70\(확신 미달\)\. 확신의 근거: 직접 확인\n/, /\n  D05\(S01-5 보류: 시안 없음\): /, /\n  D08\(S01-8\): .*K\) 유지\(권고\)\n/]) assert.match(two.out, part, two.err);
  assert.equal(two.out.match(/\n    확신 \d\.\d\d.*확신의 근거: /g).length, 8);
});
test('both checkpoints end with what to do before asking and that the turn ends after it, the first time and when shown again', async (t) => {
  const last = "먼저 할 일: 질문 도구를 부르거나 번호 목록으로 묻기 전에, 이 출력의 처음부터 '물을 것' 앞까지를 대화에 그대로 옮겨 보임. 요약하거나 다시 짜면 훅이 되돌려 같은 글을 한 번 더 씀(Claude Code). 결정마다 권고, 근거, 확신을 보이지 않고 받은 답은 승인이 아님";
  const after = "물은 뒤: 질문 도구가 사용자의 답을 바로 돌려주면 이어 감. 질문 도구가 없거나 접수만 알리면(request_user_input_async) 물음을 마지막 답으로 보내고 거기서 턴을 끝냄. 답은 다음 턴에 옴. sleep 같은 대기 도구나 되풀이 확인으로 기다리지 않음";
  for (const n of [1, 2]) {
    const dir = proposalRun(t, () => {}, { until: n });
    for (const state of ['처음 보임', '이어감']) {
      const { out, err } = await pf(dir, 'checkpoint', 'open', String(n));
      assert.ok(out.startsWith(`확인 ${n}: ${state}`), err);
      assert.equal(out.split('\n').slice(-3).join('\n'), `${last}\n${after}\n`, `checkpoint ${n}, ${state}`);
    }
  }
  assert.match(readFileSync(new URL('../references/checkpoints.md', import.meta.url), 'utf8'), /마지막 두 줄은 `먼저 할 일` 과 `물은 뒤` 이고/);
});
test('both checkpoints say, after the questions, to cancel a timer first and to send the whole question again when one still rings', async (t) => {
  for (const n of [1, 2]) {
    const { out, err } = await pf(proposalRun(t, () => {}, { until: n }), 'checkpoint', 'open', String(n));
    assert.match(out.split('\n물을 것\n')[1] ?? '', /\n묻기 전에: [^\n]*stop: true, CronDelete\)[^\n]*글 전체를 그대로 다시 냄\n먼저 할 일: /, err);
  }
});
test('a decision that lacks why or how sure is not shown with a made-up value: the checkpoint names what is missing', async (t) => {
  for (const [n, until] of [[1, 1], [2, 2]]) for (const key of ['why', 'confidence', 'confidenceWhy']) {
    const dir = proposalRun(t, () => {}, { until });
    change(dir, `decisions-${n}.json`, (v) => { delete v.decisions[0][key]; });
    const r = await pf(dir, 'checkpoint', 'open', String(n));
    assert.deepEqual([r.code, r.out], [1, ''], key);
    assert.match(r.err, new RegExp(`decisions-${n}\\.json[^\\n]*\\.${key}\\b`));
  }
});

test('example of a partial answer: an item that is held is approved', () => {
  const held = { id: 'D05', pick: 'A', targets: [{ item: item(5), defaultAction: 'hold' }], options: [{ id: 'A', text: '표' }, { id: 'K', text: '유지' }], openQuestion: null };
  assert.equal(exampleAnswer([held], 2), 'S01-5 승인, 나머지는 권고대로');
});
test('example of a partial answer at checkpoint 1: a decision and a value of this run, accepted with the candidate that has it', async (t) => {
  const dir = proposalRun(t, () => {}, { until: 1 }), words = exampleOf((await pf(dir, 'checkpoint', 'open', '1')).out);
  assert.equal(words, 'D01: 30명, 나머지는 권고대로');
  const r = await answer(dir, 1, { answer: 'changed', userText: words, changes: changesFrom(words, 1), candidate: 'B' });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /바꿈: D01 25명 에서 30명/);
});

// ---------- checkpoint 1 ----------

test('checkpoint 1 names who is left out, the numbers by age and sex, and what is below the threshold, in readable words', async (t) => {
  const show = async (edit) => { const r = await pf(proposalRun(t, edit, { until: 1 }), 'checkpoint', 'open', '1'); assert.equal(r.code, 0, r.err); return r.out; };
  const plain = await show();
  assert.match(plain, /제외한 집단: 비근로자\(무직, 구직 중\)/);
  assert.match(plain, /연령과 성별: 20-34 여자 0명 \/ 35-49 여자 25명/);
  assert.match(plain, /가정: 경력/);
  assert.doesNotMatch(plain, /확신 미달/);
  const other = await show((f) => {
    for (const c of f['panel-candidates.json'].candidates) {
      Object.assign(c.rule, { workforce: false, occupations: [{ value: '사무_보조원', tier: 1 }], excludedOccupations: ['회계_사무원'], assumptionFields: ['digital_literacy'] });
      Object.assign(c.members[0], { occupation: '무직', sex: '남자', age: 22 });
    }
    Object.assign(f['decisions-1.json'].decisions[0], { confidence: 0.7, belowThreshold: true, research: [{ round: 1, checked: '화면', result: '알 수 없음', from: 0.6, to: 0.7 }],
      openQuestion: { variable: '규모', question: '몇 명으로 볼까요', choices: [{ text: '적게', leadsTo: 'A' }, { text: '많게', leadsTo: 'B' }] } });
  });
  assert.match(other, /제외한 집단: 없음\. 비근로자\(무직, 구직 중\) 1명/);
  assert.match(other, /20-34 남자 1명, 여자 0명 \/ 35-49 남자 0명, 여자 24명/);
  assert.match(other, /대상 직업: 1단계 사무 보조원/);
  assert.match(other, /제외한 직업: 회계 사무원/);
  assert.match(other, /가정: 디지털 숙련/);
  assert.match(other, /확신 미달 1건\n  D01 몇 명으로 볼까요 1\) 적게\(안 A\) 2\) 많게\(안 B\)/);
  const unknown = await show((f) => { for (const c of f['panel-candidates.json'].candidates) Object.assign(c.rule, { country: 'India', workforce: false }); });
  assert.match(unknown, /제외한 집단: 없음\. 이 국가판에는 비근로자를 가르는 값이 없음/);
});

test('checkpoint 1 tells how long the measured steps took, that the others were not measured, and what the approval costs', async (t) => {
  const { out } = await pf(proposalRun(t, () => {}, { until: 1 }), 'checkpoint', 'open', '1');
  for (const part of [/시안 제작 5\.8~15\.4분/, /조합 점검 5\.3~16\.3분/, /개선본 구현에서 비교까지 11\.5~18\.7분/, /마감 1\.1~9\.5분/, /에이전트 단계\([^)]*의견[^)]*\)[^\n]*재지 않음/,
    /승인 뒤에 드는 비용\.[^\n]*37번[^\n]*\n[^\n]*지금 답함\. 승인하면 확인 2까지 비용이나 진행 여부를 다시 묻지 않음[^]*\n물을 것\n/]) assert.match(out, part);
});

// ---------- the presented hash and resuming ----------

test('waiting for the answer: the same content goes on under the same checkpoint', async (t) => {
  const dir = await opened(t), before = readRun(dir).checkpoints[1];
  change(dir, 'status.json', (s) => { s.items[item(1)] = { status: 'proposed', reason: '' }; });
  const r = await pf(dir, 'checkpoint', 'open', '2');
  assert.match(r.out, /보인 내용이 그대로임/);
  assert.deepEqual(readRun(dir).checkpoints[1], before);
  assert.equal(before.presentedSha256, readJson(join(dir, 'checkpoint-2/manifest.json')).presentedSha256);
  assert.match((await pf(dir, 'start', '--resume', dir)).out, /확인 2: 아직 답을 받지 않음/);
});
for (const [name, edit] of [
  ['one byte of a picture', (dir) => writeFileAtomic(join(dir, 'previews/img/V001.png'), 'V00X')],
  ['one byte of a picture beside the draft', (dir) => writeFileAtomic(join(dir, 'checkpoint-2/img/V001.png'), 'V00X')],
  ['a lost picture', (dir) => rmSync(join(dir, 'previews/img/V001.png'))],
  ['a measurement', (dir) => change(dir, 'previews/elements/V001.json', (e) => { e.items[0].text = '다름'; })],
  ['the draft', (dir) => writeFileAtomic(join(dir, 'checkpoint-2/draft.html'), '<p>다른 제시본</p>')],
  ['the text of a proposal', (dir) => change(dir, 'items.json', (v) => { v.items[0].fix = ['다른 제안']; })],
  ['a new text of a wording', (dir) => change(dir, 'items.json', (v) => { v.items[2].wording[0].after = '메모저장'; })],
  ['a default action', (dir) => change(dir, 'decisions-2.json', (v) => { v.decisions[2].targets[0] = { item: item(3), defaultAction: 'none', holdReason: '' }; })],
]) {
  test(`presented hash: changing ${name} before the answer stops the answer`, async (t) => {
    const dir = await opened(t);
    edit(dir);
    assert.equal((await answer(dir, 2, { answer: 'approved' })).code, 1);
    assert.equal((await pf(dir, 'checkpoint', 'open', '2')).code, 1);
    assert.equal(existsSync(join(dir, 'approval-2.json')), false);
  });
}
test('a proposal made again is shown again under the same checkpoint before it takes an answer', async (t) => {
  const dir = await opened(t);
  writeFileAtomic(join(dir, 'previews/img/V001.png'), 'again');
  present(dir);
  const early = await answer(dir, 2, { answer: 'approved' });
  assert.deepEqual([early.code, /다시 보인 다음/.test(early.err)], [1, true]);
  assert.match((await pf(dir, 'checkpoint', 'open', '2')).out, /내용이 바뀌어 다시 보임/);
  assert.equal((await answer(dir, 2, { answer: 'approved' })).code, 0);
  assert.equal(readRun(dir).checkpoints.length, 2);
});

// ---------- the approved hash ----------

test('later steps stop without an approval', async (t) => {
  const dir = proposalRun(t);
  assert.throws(() => requireApproval(dir, 2), { exitCode: 1, message: /승인 기록이 없음/ });
  await pf(dir, 'checkpoint', 'open', '2');
  writeJson(join(dir, 'approval-2.json'), { ...approvalOf(dir, 1), checkpoint: 2 });
  assert.throws(() => requireApproval(dir, 2), { exitCode: 1, message: /승인 기록이 없음/ }, 'written, but the checkpoint is still open');
  rmSync(join(dir, 'approval-1.json'));
  assert.equal((await pf(dir, 'panel', 'fetch')).code, 1);
});
for (const [name, edit, expected] of [
  ['the text of an approved item', (dir) => change(dir, 'items.json', (v) => { v.items[0].fix = ['다른 제안']; }), /해시와 다름/],
  ['a decision', (dir) => change(dir, 'decisions-2.json', (v) => { v.decisions[0].pick = 'B'; }), /해시와 다름/],
  ['the reason of a decision', (dir) => change(dir, 'decisions-2.json', (v) => { v.decisions[0].why = '다른 까닭'; }), /해시와 다름/],
  ['the confidence of a decision', (dir) => change(dir, 'decisions-2.json', (v) => { v.decisions[0].confidence = 0.99; }), /해시와 다름/],
  ['the reason of its confidence', (dir) => change(dir, 'decisions-2.json', (v) => { v.decisions[0].confidenceWhy = '다른 확신 근거'; }), /해시와 다름/],
  ['the approved list', (dir) => change(dir, 'approval-2.json', (v) => { v.approvedItems.pop(); v.approvedItems.pop(); v.approvedCombos = []; }), /해시와 다름/],
  ['an approved change set', (dir) => change(dir, 'previews/changes/g/S01-1-A.json', (v) => { v.edits[0].text = '.a{color:black}'; }), /변경 묶음이 승인 뒤 바뀜: S01-1/],
  ['an approved combination', (dir) => change(dir, 'previews/changes/combo/6-7.json', (v) => { v.why = '다른 이유'; }), /바뀜: S01-6, S01-7, S01-6\+S01-7/],
  ['the form of the record', (dir) => change(dir, 'approval-2.json', (v) => { delete v.approvedCombos; }), /값이 없음: approvedCombos/],
]) {
  test(`approved hash: changing ${name} after the answer stops with 1`, async (t) => {
    const dir = await opened(t);
    await answer(dir, 2, { answer: 'approved' });
    requireApproval(dir, 2);
    edit(dir);
    assert.throws(() => requireApproval(dir, 2), { exitCode: 1, message: expected });
  });
}
for (const [name, edit] of [
  ['the words of a request', (v) => { v.changes[0].userText = '전부 지움'; }],
  ['the hash of what was shown', (v) => { v.presentedSha256 = '0'.repeat(64); }],
  ['the mark of the recommendation', (v) => { v.sameAsRecommended = !v.sameAsRecommended; }],
  ['the list of what was approved without a preview', (v) => { v.approvedWithoutPreview = [item(3)]; }],
]) {
  test(`approved hash: changing ${name} in the record stops with 1`, async (t) => {
    const dir = await opened(t);
    await answer(dir, 2, row(item(3), { instruction: '짧게' }));
    assert.equal(requireApproval(dir, 2).changes[0].userText, '짧게');
    change(dir, 'approval-2.json', edit);
    assert.throws(() => requireApproval(dir, 2), { exitCode: 1, message: /해시와 다름/ });
  });
}
test('approved hash: records, statuses, pictures and sets that nobody approved may change after the answer', async (t) => {
  const dir = await opened(t);
  await answer(dir, 2, { answer: 'approved' });
  writeJson(join(dir, 'modify/supplements/1-DOC.json'), { seq: 1 });
  change(dir, 'status.json', (s) => { s.items[item(1)].status = 'implemented'; });
  rmSync(join(dir, 'previews/img/V001.png'));
  change(dir, 'previews/changes/g/S01-1-B.json', (v) => { v.why = '쓰지 않음'; });
  assert.equal(requireApproval(dir, 2).answer, 'approved');
});

test('an item is called by the words of the approved option when its title was written for another one', () => {
  const options = [{ id: 'A', text: '파랑' }, { id: 'B', text: '초록' }], x = { id: item(1), title: '파랗게 바꿈' };
  const called = (targets, option) => calledOf([{ id: 'D01', pick: 'A', options, targets: targets.map((n) => ({ item: item(n) })) }], x, option && { item: item(1), option });
  assert.deepEqual([called([1], null), called([1], 'A'), called([1], 'B')], ['파랗게 바꿈', '파랗게 바꿈', '초록 (승인한 안 B)']);
  // items of one decision would all have the same words
  assert.equal(called([1, 2], 'B'), '초록 (승인한 안 B. 권고안의 제목: 파랗게 바꿈)');
});

test('a combination nobody saw is told only when there were pictures of a combination', async (t) => {
  const reject = { ...CHANGED, changes: [{ target: item(3), action: 'reject' }] }, none = await opened(t, withoutCombined);
  for (const [dir, told] of [[await opened(t), true], [none, false]]) {
    const r = await answer(dir, 2, reject);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([approvalOf(dir).sameAsRecommended, /보지 못한 조합/.test(r.out)], [false, told]);
  }
  // one item alone is no combination, unless its only picture is one with others; none at all is none
  const one = { item: item(1), option: 'A' }, some = (approvedItems, status) => unseenSet({ sameAsRecommended: false, approvedItems }, { entries: [{ kind: 'combined', items: [item(1), item(2)] }, { kind: 'single', items: [item(1)], option: 'A', status }] });
  assert.deepEqual([some([], 'combined-only'), some([one], 'ready'), some([one], 'combined-only'), some([{ ...one, option: 'B' }], 'combined-only'), some([one, one], 'ready')], [false, false, true, false, true]);
});

// ---------- checkpoint 1 ----------

const answerOne = async (dir, value, setup) => {
  writeJson(join(dir, 'answer.json'), { answeredBy: 'test', ...value });
  let out = '';
  const code = await commands['checkpoint answer'].run({ positionals: ['1'], options: { answer: 'answer.json' }, cwd: dir, stdout: { write: (s) => { out += s; } }, stderr: { write() {} }, setup });
  return { code, out };
};
async function first(t) {
  const dir = proposalRun(t, () => {}, { until: 1 }), r = await pf(dir, 'checkpoint', 'open', '1');
  assert.equal(r.code, 0, r.err);
  return { dir, out: r.out };
}
test('checkpoint 1 shows the rules and closes its phase, and the recommendation is approved', async (t) => {
  const { dir, out } = await first(t);
  for (const part of [/후보안 A\(권고\): Korea, 직장인, 25명/, /직업 일치: 1단계 25명/, /인구 비율이 아님/, /명단이 아니라 추출 규칙/, /누르지 않은 요소: S01 삭제/, /D01: A\) 25명\(권고\) B\) 30명/]) assert.match(out, part);
  assert.equal(readRun(dir).phases.candidates.status, 'done');
  assert.equal((await answer(dir, 1, { answer: 'approved' })).code, 0);
  assert.equal(approvedCandidate(dir).candidate.id, 'A');
  change(dir, 'panel-candidates.json', (v) => { v.candidates[0].seed = '8'; });
  assert.throws(() => requireApproval(dir, 1), { exitCode: 1, message: /승인 뒤 바뀜/ });
});
test('checkpoint 1 tells elements of one name apart by their selectors, and only those', async (t) => {
  const more = (selector, name, screen = 'S01') => ({ screen, selector, name, reason: '같은 동작' });
  const dir = proposalRun(t, (f) => { f['coverage.json'].unpressed.push(more('#del2', '삭제'), more('#print', '인쇄'), more('#icon', '')); }, { until: 1 }), r = await pf(dir, 'checkpoint', 'open', '1');
  assert.match(r.out, /\n참고\. 누르지 않은 요소: S01 삭제\(#del\), S01 삭제\(#del2\), S01 인쇄, S01 #icon\n/);
});
test('checkpoint 1 shows which occupations a rule takes and what it does when a cell is short', async (t) => {
  assert.match((await first(t)).out, /후보안 A.*\n  대상 직업: 모든 직업\n  부족할 때의 처리: 2단계, 3단계 순으로 채움\n/);
  const occupations = [{ value: '사무원', tier: 1 }, { value: '회계원', tier: 1 }, { value: '비서', tier: 2 }];
  const dir = proposalRun(t, (f) => { Object.assign(f['panel-candidates.json'].candidates[1].rule, { occupations, shortageFallback: 'none' }); }, { until: 1 }), { out, err } = await pf(dir, 'checkpoint', 'open', '1');
  assert.match(out, /후보안 B.*\n  대상 직업: 1단계 사무원, 회계원 \/ 2단계 비서\n  부족할 때의 처리: 채우지 않음\n/, err);
});
test('checkpoint 1: another prepared panel, an unclear value, stopping, and an empty change', async (t) => {
  const other = (await first(t)).dir;
  assert.equal((await answer(other, 1, { ...CHANGED, changes: [{ target: 'D01', to: '30명' }], candidate: 'B' })).code, 0);
  assert.equal(approvedCandidate(other).candidate.id, 'B');
  assert.deepEqual(approvalOf(other, 1).changes, [{ target: 'D01', from: '25명', to: '30명', userText: CHANGED.userText }]);
  const vague = (await first(t)).dir, r = await answer(vague, 1, { ...CHANGED, changes: [{ target: 'D01', unclear: '몇 명인지 알 수 없음' }] });
  assert.match(r.out, /권고값을 유지함: D01/);
  assert.equal(approvedCandidate(vague).candidate.id, 'A');
  const stopped = (await first(t)).dir;
  assert.equal((await answer(stopped, 1, { answer: 'stopped' })).code, 0);
  assert.throws(() => approvedCandidate(stopped), /중단함/);
  const empty = (await first(t)).dir;
  assert.equal((await answer(empty, 1, { answer: 'changed' })).code, 1);
  assert.equal((await answer(empty, 1, { answer: 'changed' })).code, 1);
  assert.deepEqual([readRun(empty).checkpoints[0].closedAt, readRun(empty).checkpoints[0].inputFollowUps], ['', 1]);
});
test('checkpoint 1: a panel that was not prepared is picked at once, and a failure records nothing', async (t) => {
  const { dir } = await first(t), wanted = candidate('changed', 40, { recommended: true }), value = { ...CHANGED, changes: [{ target: 'D01', to: '40명' }], rule: wanted.rule }, calls = [];
  await assert.rejects(answerOne(dir, value, async () => 3), { exitCode: 3 });
  await assert.rejects(answerOne(dir, value, async (args) => { writeJson(args[4], { schemaVersion: 1, candidates: [{ ...wanted, members: wanted.members.slice(1) }] }); return 0; }), { exitCode: 1, message: /부족한 칸의 기록이 없음/ });
  assert.equal(existsSync(join(dir, 'approval-1.json')), false);
  const r = await answerOne(dir, value, async (args) => { calls.push(args); writeJson(args[4], { schemaVersion: 1, candidates: [wanted] }); return 0; });
  assert.match(r.out, /다시 뽑음: 40명/);
  assert.equal(calls[0][0], 'plan');
  assert.deepEqual(readJson(calls[0][2]).candidates, [{ id: 'changed', recommended: true, seed: '7', rule: wanted.rule }]);
  assert.deepEqual([approvedCandidate(dir).file, approvedCandidate(dir).candidate.id], [join(dir, 'panel-changed.json'), 'changed']);
});
test('checkpoint 1: an answer whose rule does not fit its changes is refused', async (t) => {
  const { dir } = await first(t);
  const change1 = { ...CHANGED, changes: [{ target: 'D01', to: '30명' }] };
  for (const [value, expected] of [[change1, /candidate 나 rule 을 하나/], [{ ...change1, candidate: 'Z' }, /없는 후보안/], [{ ...change1, candidate: 'A' }, /권고안과 같음/], [{ ...CHANGED, changes: [{ target: 'D09', to: 'x' }], candidate: 'B' }, /없는 결정/],
    [{ ...CHANGED, changes: [{ target: 'D01', unclear: 'x' }], candidate: 'B' }, /바꾼 값이 없는데/]]) {
    const r = await answer(dir, 1, value);
    assert.deepEqual([r.code, expected.test(r.err)], [2, true], r.err);
  }
});
