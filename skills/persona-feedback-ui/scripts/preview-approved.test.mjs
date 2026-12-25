// preview combine --set approved on a run that was answered: who causes a difference when approval records take part, what
// an item that nobody could build does to the others, and what is said when the time is up. In a real browser.
import { strict as assert } from 'node:assert';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { SKIP } from '../../../scripts/test-fixtures/persona-browser.mjs';
import { change, pf } from './checkpoint-fixtures.mjs';
import { readJson, sha256, updateRun } from './lib/run-state.mjs';
import { checkRun } from './lib/schema.mjs';
import { TITLE, approvalRecords, approve, compose, edit, openSpace, recommendOther, record } from './modify-fixtures.mjs';

const SLOW = { timeout: 300000 }, CHECK = 'modify/approved-check.json', COMBO = 'modify/supplements/2-S01-4.json';

describe('the check of the approved set', { skip: SKIP, concurrency: 3 }, () => {
  let space, composed;
  const read = (dir, file) => readJson(join(dir, file)), combine = (dir) => pf(dir, 'preview', 'combine', '--set', 'approved');
  const minutes = (dir, finalMinutes) => updateRun(dir, (r) => { r.previewLimits.finalMinutes = finalMinutes; });
  before(async () => {
    space = await openSpace();
    composed = space.copy();
    approvalRecords(composed);
    const r = await compose(composed);
    assert.equal(r.code, 0, r.err);
  }, SLOW);
  after(() => space?.close());

  test('a difference is blamed on the set or the approval record that brings it', () => {
    const { conflicts } = read(composed, CHECK), told = conflicts.map((c) => `${c.items} ${c.evidence}`).join('\n');
    const by = (item, property) => [...new Set(conflicts.filter((c) => c.kind === 'interaction' && c.items[0] === item && c.evidence.includes(` 의 ${property}: `)).map((c) => c.items.join()))];
    assert.deepEqual(by('S01-3', 'color'), ['S01-3'], told); // its own record
    assert.deepEqual(by('S01-3', 'fontWeight'), ['S01-3,S01-4'], told); // the record of another item
    assert.deepEqual(by('S01-4', 'color'), ['S01-4,S01-3'], told); // the same, the other way round
    assert.deepEqual(by('S01-4', 'fontSize'), ['S01-4,S01-3'], told); // the set of another item
  });

  const unresolved = (dir, status = 'unresolved') => change(dir, 'status.json', (s) => { s.items['S01-4'] = { status, reason: status === 'unresolved' ? '위치를 찾지 못함' : '' }; });
  test('an item without its approval record stops the check, unless it is unresolved: then the others are checked', SLOW, async () => {
    const dir = space.copy(composed);
    rmSync(join(dir, COMBO));
    rmSync(join(dir, CHECK));
    const refused = await combine(dir);
    assert.notEqual(refused.code, 0);
    assert.match(refused.err, /승인 내용 기록을 먼저 써야 하는 항목: S01-4\n/);
    unresolved(dir);
    const r = await compose(dir);
    assert.equal(r.code, 0, r.err);
    const { combination, conflicts } = read(dir, CHECK);
    assert.deepEqual(combination.items.map((x) => x.item), ['S01-1', 'S01-3', 'S04-1'], 'nothing of it is in the page');
    assert.ok(conflicts.every((c) => !c.items.includes('S01-4')));
    assert.deepEqual(checkRun(dir, { groups: ['previews', 'modify'] }), []);
    unresolved(dir, 'approved');
    assert.match((await combine(dir)).err, /항목: S01-4\n/);
  });

  test('an unresolved item whose own set is in the page is still checked', SLOW, async () => {
    const dir = space.copy(composed);
    change(dir, 'status.json', (s) => { s.items['S01-3'] = { status: 'unresolved', reason: '초록을 정하지 못함' }; });
    rmSync(join(dir, 'modify/supplements/1-S01-3.json'));
    const r = await compose(dir);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(read(dir, CHECK).combination.items.map((x) => x.item), ['S01-1', 'S01-3', 'S01-4', 'S04-1']);
  });

  test('agreed words are looked for only when they are those of the approved option and the user asked for nothing else', SLOW, async () => {
    const dir = space.copy(), words = '없는 글', head = (x) => read(dir, 'elements.json').items.find((e) => e.screen === x.screen && e.state === x.state && e.dom.tag === 'h1');
    change(dir, 'items.json', (v) => { for (const x of v.items.filter((y) => ['S01-1', 'S01-3', 'S04-1'].includes(y.id))) { Object.assign(x.display, { declared: 'wording', final: 'wording' }); x.wording = [{ selector: head(x).selector, objectLabel: '화면 제목', kind: 'text', before: head(x).text, after: words }]; } });
    change(dir, 'wording/agreed.json', (v) => { v.sha256.push(sha256(words)); });
    recommendOther(dir, 'S04-1');
    await approve(dir, [{ target: 'S04-1', option: 'A' }]);
    approvalRecords(dir);
    const r = await compose(dir);
    assert.equal(r.code, 0, r.err);
    const { candidates } = read(dir, 'modify/review.json');
    assert.deepEqual(candidates.filter((c) => /확정한 문구가 보이지 않음/.test(c.evidence)).map((c) => c.items), [['S01-1']]);
  });

  test('a record of the document that changes more than the title is refused, also when nothing is approved', SLOW, async () => {
    const dir = space.copy(), more = edit('<p class="brand">온자리 업무실</p>', '<p class="brand">온자리 업무실 (개선안)</p>', 'html'), message = /실패: 문서 제목이 아닌 것을 바꾼 기록: 1\. /;
    await approve(dir, [], ['S01-1', 'S01-2', 'S01-3', 'S01-4', 'S04-1'].map((target) => ({ target, action: 'reject' })));
    record(dir, 1, 'DOC', 'document', [TITLE, more], { beforeSha256: sha256('x'), afterSha256: sha256('x') }); // compose writes the hashes only for a page that it accepts
    for (const r of [await pf(dir, 'modify', 'compose'), await combine(dir)]) assert.deepEqual([r.code, message.test(r.err)], [1, true], r.err);
    assert.equal(existsSync(join(dir, CHECK)), false);
    record(dir, 1, 'DOC', 'document', [TITLE]);
    const r = await compose(dir);
    assert.equal(r.code, 0, r.err);
    const { combination, conflicts } = read(dir, CHECK);
    assert.deepEqual([combination.items, conflicts], [[], []]);
    assert.deepEqual(checkRun(dir, { groups: ['previews', 'modify'] }), []);
  });

  test('a stop for names that nobody judged leaves the list for the reviewer', SLOW, async () => {
    const dir = space.copy(composed), list = join(dir, 'modify/candidates.json');
    rmSync(list, { force: true });
    record(dir, 2, 'S01-4', 'combo', [edit('font-size: 19px; font-weight: 700;', 'font-size: 19px; font-weight: 600;'), edit('.toolbar .gap { flex: 1; }', '.toolbar .gap { flex: 1; }\n#task-sort { gap: 0; }')], { beforeSha256: sha256('x'), afterSha256: sha256('x') });
    const r = await combine(dir);
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, /판정하지 않은 공유 식별자 후보: .*modify\/candidates\.json/);
    assert.equal(readJson(list).candidates.length, r.err.trim().split('\n').length);
    assert.ok(readJson(list).candidates.every((c) => ![c.writer, c.reader].includes('DOC')));
  });

  test('without time nothing is checked, which fails; what was left out is named', SLOW, async () => {
    const dir = space.copy(composed), shots = join(dir, 'modify/approved-shots');
    assert.doesNotMatch((await combine(dir)).out, /조합 미점검/);
    minutes(dir, 0);
    change(dir, 'modify/approved-shots/index.json', (x) => { x.places = x.places.filter((p) => p.screen !== 'S05'); });
    const some = await combine(dir);
    assert.equal(some.code, 0, some.err);
    assert.match(some.out, /조합 미점검: S05:kept\n/);
    rmSync(shots, { recursive: true });
    rmSync(join(dir, CHECK));
    const none = await combine(dir);
    assert.equal(none.code, 1, none.out);
    assert.match(none.err, /승인 조합을 어느 상태에서도 재생하지 못함/);
    assert.equal(existsSync(join(dir, CHECK)), false);
    minutes(dir, 60);
    assert.equal((await combine(dir)).code, 0);
  });
});
