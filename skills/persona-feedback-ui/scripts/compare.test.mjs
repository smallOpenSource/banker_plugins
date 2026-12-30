// compare on a real run: what the user saw, the approved set and the final page. Tests I8 and I8-1 to I8-8.
import { strict as assert } from 'node:assert';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { SKIP } from '../../../scripts/test-fixtures/persona-browser.mjs';
import { change, pf, rechecked } from './checkpoint-fixtures.mjs';
import { approvedFix, countLine, countsOf, coverageProblems, reportLines, reportMismatches } from './lib/compare.mjs';
import { hashPath, readJson, readRun, sha256, updateRun, writeJson } from './lib/run-state.mjs';
import { checkRun, groupBy } from './lib/schema.mjs';
import { approvalRecords, approve, compose, diff, edit, openSpace, recommendOther, record, rule } from './modify-fixtures.mjs';
import { removeFile } from './remove-tree.mjs';

const SLOW = { timeout: 300000 }, RESULT = 'preview-compare.json', REVIEW = 'modify/compare-review.json', LATE = 'div[data-id="t2"] > span:nth-of-type(3)';
const AFTER = '.form { max-width: 460px; }', LAST = '.drawer .close { float: right; }';
const read = (dir, file) => readJson(join(dir, file));
const DARKER = [rule(AFTER, '.badge.late { color: #8a1d16; }')], DECLARED = [diff(LATE, 'color', 'rgb(163, 38, 31)', 'rgb(138, 29, 22)')];

/** The records so far in a checked page, and the first comparison. */
async function compared(dir) {
  for (const r of [await compose(dir), await pf(dir, 'modify', 'check')]) assert.equal(r.code, 0, r.err);
  return pf(dir, 'compare');
}
const review = (dir, more = {}) => change(dir, REVIEW, (r) => { for (const c of r.candidates) Object.assign(c, { accepted: true, evidence: '제안한 뜻과 같음', reviewer: '검토자', ...more }); });
/** Answers the last question, whether the first problem of each item is solved, and finishes. */
async function finished(dir) {
  const asked = await pf(dir, 'compare');
  assert.equal(asked.code, 1, asked.out);
  assert.match(asked.err, /해소 확인이 없는 항목: [^]*검토 에이전트 1개에 아래 한 줄씩을 그대로 맡김[^\n]*\n {2}다음 파일을 읽고 적힌 대로 함: [^\n]*brief-recheck-[0-9a-f]{8}\.md\n/);
  const { items } = read(dir, 'modify/recheck-input.json');
  assert.ok(items.some((x) => x.order === 'after-first') && items.some((x) => x.order === 'before-first'), 'the order of the pictures changes');
  for (const x of items) assert.deepEqual(x.fix, [...read(dir, 'items.json').items.find((y) => y.id === x.item).fix, ...(x.item === 'S01-3' ? ['사용자 지시: 초록으로'] : [])]);
  rechecked(dir);
  const r = await pf(dir, 'compare');
  assert.equal(r.code, 0, r.err);
  assert.equal(readRun(dir).phases.compare.status, 'done');
  assert.deepEqual(checkRun(dir, { groups: ['compare'] }), []);
  assert.deepEqual(coverageProblems(dir), []);
  return { ...r, asked: asked.out };
}
const all = (dir) => { const d = read(dir, RESULT); return [...d.entries.flatMap((e) => e.differences), ...d.sideEffects].filter((x) => x.pair === 'approved-final'); };
const roots = (dir) => all(dir).filter((d) => !d.derivedFrom);
const verdicts = (dir) => Object.fromEntries(read(dir, RESULT).entries.map((e) => [e.item, e.verdict]));

test('the counts name every mismatch that the lines name, and call one that shows in the pictures alone by its own name', () => {
  const root = (property, verdict = 'mismatch') => ({ property, verdict }), entry = (verdict, differences = [], probes = []) => ({ verdict, differences, probes }), line = (entries, sideEffects = []) => countLine({ entries, sideEffects });
  assert.equal(line([entry('match'), entry('expected', [root('color', 'expected')]), entry('mismatch', [root('color')]), entry('not-comparable')]), '시안과 같음 1건, 의도한 차이 1건, 시안과 다름 1건, 비교할 시안 없음 1건. 항목의 대상 밖에서 달라진 곳 0건');
  assert.match(line([entry('mismatch', [root('pixels'), root('color', 'expected')])]), /시안과 다름 0건, 그림만 다름 1건, /);
  // a measured value or a probe that failed is more than a picture
  for (const more of [entry('mismatch', [root('pixels'), root('w')]), entry('mismatch', [root('pixels')], [{ passed: false }]), entry('mismatch', [], [{ passed: false }])]) assert.match(line([more]), /시안과 다름 1건, 비교할/);
  assert.match(line([entry('match')], [root('pixels'), root('pixels'), root('text'), { ...root('y'), derivedFrom: {} }]), /대상 밖에서 달라진 곳 3건\(그림만 다름 2건\)$/);
  // the numbers that finish reads and the lines that ask for a repair keep the two apart as well
  const named = (item, property) => ({ ...entry('mismatch', [root(property)]), item, reportText: '다름' }), outside = (property) => ({ ...root(property), screen: 'S01', state: 'a', selector: 'p' });
  const doc = { entries: [named('S01-1', 'pixels'), named('S01-2', 'color')], sideEffects: [outside('pixels'), outside('text')] }, { mismatch, pictureOnly, sideEffects } = countsOf(doc);
  assert.deepEqual([mismatch, pictureOnly, sideEffects], [1, 1, 2]);
  assert.deepEqual(reportMismatches(doc).map((l) => l.replace(/\. .*/, '')), ['S01-1 그림만 다름', 'S01-2 시안과 다름', 'S01:a 대상 밖에서 그림만 다름', 'S01:a 대상 밖의 차이']);
});

test('the reviewer who checks whether a problem is solved reads what was approved, not the option that was recommended', () => {
  const options = [{ id: 'A', text: '먼저 물음' }, { id: 'B', text: '되돌리기를 보임' }, { id: 'K', text: '유지', keep: true }];
  const fixOf = (a, { pick = 'A', changes = [] } = {}) => approvedFix({ approvedItems: [{ item: 'S01-1', requiredReasons: [], ...a }], changes }, [{ id: 'D01', pick, options, targets: [{ item: 'S01-1', defaultAction: 'implement' }] }], { id: 'S01-1', decisionId: 'D01', fix: ['버리기 전에 먼저 물음'] });
  assert.deepEqual(fixOf({ option: 'A' }), ['버리기 전에 먼저 물음']);
  assert.deepEqual(fixOf({ option: 'B' }), ['되돌리기를 보임']);
  assert.deepEqual(fixOf({ option: 'A' }, { pick: 'K' }), ['버리기 전에 먼저 물음'], 'the words of an item whose recommendation keeps the screen are those of the first other option');
  const asked = (target) => ({ changes: [{ target, userText: '단추는 초록으로' }, { target: 'S01-2', userText: '다른 항목' }] });
  for (const target of ['S01-1', 'D01']) assert.deepEqual(fixOf({ option: 'B', requiredReasons: ['user-instruction'] }, asked(target)), ['되돌리기를 보임', '사용자 지시: 단추는 초록으로']);
  assert.deepEqual(fixOf({ option: 'A' }, asked('S01-1')), ['버리기 전에 먼저 물음']);
});

describe('the comparison in a real run', { skip: SKIP, concurrency: 3 }, () => {
  let space, base;
  before(async () => {
    space = await openSpace();
    base = space.copy();
    approvalRecords(base);
    const r = await compose(base);
    assert.equal(r.code, 0, r.err);
  }, SLOW);
  after(() => space?.close());

  test('it waits for modify check, and unknown arguments stop with a message', SLOW, async () => {
    const dir = space.copy(base), r = await pf(dir, 'compare');
    assert.notEqual(r.code, 0);
    assert.match(r.err, /modify check/);
    assert.equal((await pf(dir, 'compare', 'more')).code, 2);
    assert.equal((await pf(dir, 'compare', '--more')).code, 2);
  });

  test('I8-1: a declared contrast change that a reviewer accepts is expected and is in the last report', SLOW, async () => {
    const dir = space.copy(base);
    record(dir, 4, 'S01-1', 'accessibility', DARKER, { intendedDiffs: DECLARED });
    const asked = await compared(dir);
    assert.equal(asked.code, 1);
    assert.match(asked.err, /검토할 차이: S01-1 /);
    assert.equal(verdicts(dir)['S01-1'], 'mismatch', 'nobody accepted it yet');
    review(dir, { evidence: '없음' });
    assert.match((await pf(dir, 'compare')).err, /검토할 차이: S01-1 [^\n]*evidence 나 reviewer 가 비어 있음\. '없음' 은 까닭이 아님/);
    review(dir, { reviewer: 'writer' });
    const own = await pf(dir, 'compare');
    assert.equal(own.code, 1);
    assert.match(own.err, /기록의 작성자가 아닌 검토자가 필요함/);
    // the words of the reviewer are shown to the user
    review(dir, { evidence: '.badge 의 fontSize 와 S01-1-P1 이 그대로임' });
    const inside = await pf(dir, 'compare');
    assert.equal(inside.code, 1);
    assert.match(inside.err, /근거에 내부 말이 있음\(\.badge, fontSize, S01-1-P1\)/);
    review(dir);
    // the whole file again, with what a reader needs and without the keys
    change(dir, REVIEW, (r) => { for (const c of r.candidates) for (const k of ['key', 'why', 'places']) delete c[k]; });
    // a session that answered the last question by itself, right in recheck.json
    const again1 = await pf(dir, 'compare');
    assert.match(again1.err, /해소 확인이 없는 항목/);
    assert.doesNotMatch(again1.out, /비운 답/);
    assert.ok(read(dir, REVIEW).candidates.every((c) => c.accepted && /^[0-9a-f]{64}$/.test(c.key) && c.places.length));
    writeJson(join(dir, 'recheck.json'), { schemaVersion: 1, checks: read(dir, 'modify/recheck-input.json').items.map(({ item, order }) => ({ item, order, result: 'resolved', withinApprovedFix: true, evidence: '직접 봄' })) });
    const alone = await pf(dir, 'compare');
    assert.equal(alone.code, 1, 'no file of an agent has it');
    assert.match(alone.err, /recheck\.json 은 프로그램이 만드니 쓰지 않음/);
    // an answer without its reason is named, not a crash
    const answers = rechecked(dir, { evidence: undefined });
    assert.match((await pf(dir, 'compare')).err, /agents\/recheck-[0-9a-f]{8}\.json .*evidence/);
    removeFile(answers);
    const brief = readFileSync(/읽고 적힌 대로 함: (.*)/.exec(alone.err)[1], 'utf8');
    for (const x of read(dir, 'modify/recheck-input.json').items) for (const part of [`### ${x.item}\n`, x.order, ...x.fix, ...x.pictures.flat().map((f) => join(dir, f))]) assert.ok(brief.includes(part), part);
    const r = await finished(dir);
    assert.equal(read(dir, 'recheck.json').checks[0].evidence, '두 그림을 비교함', 'the words of the agent');
    assert.ok(r.out.includes(`비교 완료: ${countLine(read(dir, RESULT))}\n`));
    assert.deepEqual(verdicts(dir), { 'S01-1': 'expected', 'S01-3': 'not-comparable', 'S01-4': 'expected', 'S04-1': 'match' });
    assert.match(r.out, /S01-1.* 의도한 차이\. .*color.*제안한 뜻과 같음/);
    assert.ok(reportLines(dir).every((l) => r.out.includes(l)));
    assert.deepEqual(['S01-1', 'S01-3', 'S01-4', 'S04-1', 'S01-2'].map((id) => read(dir, 'status.json').items[id].status), ['implemented', 'implemented', 'implemented', 'implemented', 'rejected']);

    // The sentences were agreed on and changed in step 14. A comparison and a page that are made again keep them.
    const texts = (d) => read(d, RESULT).entries.map((e) => e.reportText), edited = texts(dir).map((s) => s && `${s}, 다듬은 문장`), pass = 'wording/after-1', again = space.copy(dir);
    const entries = [...texts(dir).entries()].filter(([, s]) => s).map(([i, s], n) => ({ n: n + 1, label: '비교', text: s, places: [{ file: RESULT, path: ['entries', i, 'reportText'] }] }));
    assert.ok(entries.length >= 2);
    const supplement = { n: entries.length + 1, label: '변경 설명', text: '보완 4', places: [{ file: 'diff-catalog.json', path: ['entries', 0, 'text'] }] };
    mkdirSync(join(again, pass), { recursive: true });
    writeJson(join(again, pass, 'map.json'), { schemaVersion: 1, applied: true, fixed: {}, entries: [...entries, supplement] });
    writeFileSync(join(again, pass, 'text.md'), [...entries.map((e) => [e, `${e.text}, 다듬은 문장`]), [supplement, '지난 일을 더 진하게 함']].map(([e, s]) => `\`${e.n} ${e.label}\`\n${s}\n`).join('\n'));
    for (const argv of [['compare'], ['modify', 'compose'], ['modify', 'check'], ['compare']]) { const x = await pf(again, ...argv); assert.equal(x.code, 0, x.err); }
    assert.deepEqual(texts(again), edited);
    const catalog = read(again, 'diff-catalog.json').entries.map((e) => e.text);
    assert.ok(catalog.includes('지난 일을 더 진하게 함') && !catalog.includes('보완 4'), catalog.join());
    assert.ok((await pf(dir, 'compare')).code === 0 && !texts(dir).join().includes('다듬은'), 'without the pass the sentences are the ones of the program');

    // The stored comparison must hold every difference as it is measured.
    const kept = readFileSync(join(dir, RESULT));
    const spoiled = (work, message) => { change(dir, RESULT, work); assert.match(coverageProblems(dir).join('\n'), message); writeFileSync(join(dir, RESULT), kept); };
    const entry = (d) => d.entries.find((e) => e.item === 'S01-1');
    spoiled((d) => { entry(d).differences = entry(d).differences.filter((x) => x.state !== 'detail'); }, /기록하지 않은 차이: .*S01:detail/);
    spoiled((d) => { d.entries.find((e) => e.item === 'S01-4').differences.find((x) => x.property === 'fontSize').after = '18px'; }, /측정값에 없는 차이를 적음/);
    spoiled((d) => { d.pixelChecks[0].unexplained = 7; }, /pixelChecks/);
    const { tiles } = read(dir, 'shots/aft/index.json').states[0], file = join(dir, tiles[0].png.file);
    writeFileSync(file, Buffer.concat([readFileSync(file), Buffer.from([0])]));
    assert.match(coverageProblems(dir).join('\n'), /개선 화면 의 그림이 캡처한 뒤 바뀜/);
  });

  test('I8 and I8-4: all four verdicts; what is not repaired is taken out, and the records of approved content stay', SLOW, async () => {
    const dir = space.copy(base), hash = () => hashPath(join(dir, 'out/modify.html')), approved = [1, 2, 3].map((n) => `modify/supplements/${n}-${['S01-3', 'S01-4', 'DOC'][n - 1]}.json`);
    record(dir, 4, 'S01-1', 'state-work', DARKER);
    const r = await compared(dir), first = hash(), was = approved.map((f) => hashPath(join(dir, f)));
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /고칠 보완 기록 4\(S01-1\): 기록이 선언하지 않은 차이/);
    assert.deepEqual(verdicts(dir), { 'S01-1': 'mismatch', 'S01-3': 'not-comparable', 'S01-4': 'expected', 'S04-1': 'match' });
    assert.equal(hash(), first, 'nothing is taken out before the repair was offered');
    // The time limit stops a run. The time between two runs does not count.
    const minutes = (finalMinutes) => updateRun(dir, (x) => { x.previewLimits.finalMinutes = finalMinutes; });
    minutes(0);
    assert.match((await pf(dir, 'compare')).err, /시간 상한을 넘음/);
    assert.equal(hash(), first);
    minutes(60);
    updateRun(dir, (x) => { x.phases.compare.startedAt = new Date(Date.now() - 3 * 3600e3).toISOString(); });
    const done = await finished(dir);
    assert.match(done.asked, /만든 보완 기록을 뺌: 4\./);
    assert.notEqual(hash(), first);
    assert.equal(read(dir, 'shots/aft/elements.json').source.sha256, hash(), 'the page was captured again');
    assert.deepEqual(approved.map((f) => hashPath(join(dir, f))), was);
    assert.ok(approved.every((f) => read(dir, f).active) && !read(dir, 'modify/supplements/4-S01-1.json').active);
    assert.deepEqual(verdicts(dir), { 'S01-1': 'match', 'S01-3': 'not-comparable', 'S01-4': 'expected', 'S04-1': 'match' });
    const doc = read(dir, RESULT);
    assert.deepEqual(doc.removedRecords.map((x) => [x.seq, x.item, x.reason]), [[4, 'S01-1', 'state-work']]);
    assert.deepEqual(doc.entries[0].repair, { attempted: false, result: 'records-removed' });
    assert.equal(read(dir, 'status.json').items['S01-1'].status, 'implemented');
    assert.match(done.out, /뺀 보완 기록 4\(S01-1\)/);
    assert.equal((await pf(dir, 'modify', 'check')).code, 0);
  });

  test('I8-5: a record that the page cannot do without stays, and the item is reported as different', SLOW, async () => {
    const dir = space.copy(base);
    record(dir, 4, 'S01-1', 'state-work', [...DARKER, edit('function render() {', 'function settle() {}\nfunction render() {', 'logic')]);
    record(dir, 5, 'S01-1', 'state-work', [edit("location.hash.slice(2) : 'tasks');", "location.hash.slice(2) : 'tasks');\nqueueMicrotask(() => settle());", 'logic')]);
    assert.equal((await compared(dir)).code, 1);
    const page = hashPath(join(dir, 'out/modify.html')), done = await finished(dir);
    assert.equal(hashPath(join(dir, 'out/modify.html')), page);
    assert.ok(read(dir, 'modify/supplements/4-S01-1.json').active);
    assert.match(read(dir, 'modify/compare-work.json').removal.regressions[0], /콘솔 오류.*settle/);
    const entry = read(dir, RESULT).entries[0], state = read(dir, 'status.json').items['S01-1'];
    assert.deepEqual([entry.verdict, entry.repair.result, state.status], ['mismatch', 'restored', 'unresolved']);
    assert.match(state.reason, /시안과 다름/);
    assert.match(done.out, /S01-1 시안과 다름\. .*시안 \S+, 개선 화면 \S+/);
  });

  test('a change that the reviewer refuses goes out with the words of the reviewer, also when the run stops while taking it out', SLOW, async () => {
    const dir = space.copy(base), WORK = 'modify/compare-work.json', files = [4, 5].map((n) => `modify/supplements/${n}-S01-1.json`), DARK = '.badge.late { color: #8a1d16; }';
    const probe = { id: 'S01-1-P1', expect: [{ selector: '.badge', check: 'exists' }], why: '보이는지 확인' };
    record(dir, 4, 'S01-1', 'state-work', DARKER, { intendedDiffs: DECLARED, probeChanges: [probe] });
    record(dir, 5, 'S01-1', 'state-work', [edit(DARK, `${DARK} /* 진하게 */`)]); // stands in record 4 and goes with it
    assert.match((await compared(dir)).err, /검토할 차이/);
    change(dir, REVIEW, (r) => { for (const c of r.candidates) Object.assign(c, { accepted: false, evidence: c.property === 'probe' ? '기대를 바꿀 까닭이 없음' : '대비는 이미 충분함', reviewer: '검토자' }); });
    const words = /4\(S01-1\)[:.] 검토자가 인정하지 않음\. 대비는 이미 충분함, 검토자가 인정하지 않음\. 기대를 바꿀 까닭이 없음/, r = await pf(dir, 'compare');
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, words);
    const stopped = [space.copy(dir), space.copy(dir)], done = await finished(dir), page = hashPath(join(dir, 'out/modify.html')), { removedRecords } = read(dir, RESULT);
    assert.match(done.out, words);
    assert.deepEqual(removedRecords.map((x) => x.seq), [4, 5]);
    assert.ok(files.every((f) => !read(dir, f).active));

    // The PC went down after the decision: before anything was written, and when one record of two was.
    change(stopped[1], files[0], (x) => { x.active = false; });
    for (const at of stopped) {
      const { removal } = read(dir, WORK);
      assert.ok(removal.written);
      change(at, WORK, (w) => { w.repair.tried = false; w.removal = { ...removal, written: false }; });
      assert.notEqual(hashPath(join(at, 'out/modify.html')), page);
      const again = await pf(at, 'compare');
      assert.match(again.err, /recheck\.json/);
      assert.equal(hashPath(join(at, 'out/modify.html')), page);
      assert.ok(files.every((f) => !read(at, f).active));
      assert.deepEqual([read(at, RESULT).removedRecords, verdicts(at)['S01-1']], [removedRecords, 'match']);
    }
  });

  test('I8-2 and I8-6: colour, corner, focus shadow, missing outline and swapped buttons are each found; declared and accepted they are expected', SLOW, async () => {
    const dir = space.copy(base), keep = '<button class="btn btn-small" data-keep="${f.id}">담기</button>', open = '<button class="btn btn-small" data-open="file:${f.id}">보기</button>', FOCUS = '.foot .btn-main:focus', MORE = '.menu { position: relative; }';
    const changes = { 4: ['S01-1', [rule(AFTER, '#task-sort { color: #8a4420; }')], 'color'], 5: ['S01-1', [rule(LAST, '#task-clear { border-radius: 12px; }')], 'borderRadius'], 6: ['S01-1', [rule(MORE, `${FOCUS} { box-shadow: 0 0 0 3px #f6e9df; }`)], 'boxShadow'],
      7: ['S01-1', [rule('.drawer dd { margin: 0; }', `${FOCUS} { outline: none; }`)], 'outline'], 8: ['S04-1', [edit(keep, open, 'template'), edit(open, keep, 'template')], 'order'] };
    for (const [seq, [item, edits]] of Object.entries(changes)) record(dir, Number(seq), item, 'state-work', edits);
    const r = await compared(dir);
    assert.equal(r.code, 1, r.err);
    for (const [seq, [item, , property]] of Object.entries(changes)) {
      assert.ok(roots(dir).some((d) => d.cause.seq === Number(seq) && d.property === property && d.verdict === 'mismatch'), `${property} by record ${seq}`);
      assert.match(r.err, new RegExp(`고칠 보완 기록 ${seq}\\(${item}\\): 기록이 선언하지 않은 차이`));
    }
    assert.ok(roots(dir).every((d) => d.verdict === 'mismatch' && !d.declared));

    // The one repair: the records say what they change.
    const said = groupBy(roots(dir), (d) => d.cause.seq);
    for (const [seq, [item]] of Object.entries(changes)) change(dir, `modify/supplements/${seq}-${item}.json`, (x) => { x.intendedDiffs = [...new Map(said.get(Number(seq)).map((d) => [`${d.selector} ${d.property}`, diff(d.selector, d.property, d.before, d.after)])).values()]; });
    const asked = await compared(dir);
    assert.equal(asked.code, 1);
    assert.match(asked.err, /검토할 차이/);
    assert.doesNotMatch(asked.err, /고칠 보완 기록/);
    review(dir);
    await finished(dir);
    assert.ok(roots(dir).length >= 5 && all(dir).every((d) => d.verdict === 'expected'), JSON.stringify(all(dir).find((d) => d.verdict !== 'expected')));
    assert.deepEqual(read(dir, RESULT).removedRecords, []);
  });

  test('I8-3: hidden text in a result list that changes a stored sentence of another screen is a side effect', SLOW, async () => {
    const dir = space.copy(base), name = '<span class="name">${esc(f.name)}</span>';
    record(dir, 4, 'S04-1', 'accessibility', [edit(name, name.replace('</span>', '<span hidden>새 자료</span></span>'), 'template')]);
    const r = await compared(dir);
    assert.equal(r.code, 1, r.err);
    const side = read(dir, RESULT).sideEffects.filter((d) => d.screen === 'S05');
    assert.deepEqual(side.map((d) => [d.state, d.property, d.after, d.verdict, d.cause.seq]), [['kept', 'text', '출장비 정산 안내새 자료 자료를 담음', 'mismatch', 4]]);
    assert.match(r.err, /S05:kept 대상 밖의 차이/);
    assert.equal(verdicts(dir)['S04-1'], 'match', 'the elements of the item alone show nothing');
  });

  test('I8-7: a property that is not measured is found by its pixels; what a declared 20 px of space pushes down needs no declaration', SLOW, async () => {
    const dir = space.copy(base);
    record(dir, 4, 'S01-1', 'state-work', [rule(AFTER, '.badge.late { clip-path: inset(0 12px 0 0); }')]);
    record(dir, 5, 'S04-1', 'width', [rule(LAST, '#file-search { padding-bottom: 20px; }')], { intendedDiffs: [diff('#file-search', 'padding', '0px', '0px 0px 20px')] });
    assert.equal((await compared(dir)).code, 1);
    review(dir);
    const r = await pf(dir, 'compare'), at = (s) => roots(dir).filter((d) => d.screen === s), doc = read(dir, RESULT);
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /고칠 보완 기록 4/);
    assert.deepEqual(at('S01').map((d) => [d.selector, d.property, d.verdict, d.cause.seq]), [[LATE, 'pixels', 'mismatch', 4]]);
    assert.deepEqual(at('S04').map((d) => [d.selector, d.property, d.verdict]), [['#file-search', 'padding', 'expected']]);
    const pushed = all(dir).filter((d) => d.screen === 'S04' && d.property === 'y');
    assert.ok(pushed.length >= 3 && pushed.every((d) => d.derivedFrom.selector === '#file-search' && d.verdict === 'expected' && d.after - d.before === 20));
    assert.equal(doc.pixelChecks.find((p) => p.screen === 'S04').unexplained, 0);
    assert.ok(doc.pixelChecks.find((p) => p.screen === 'S01' && p.state === 'a').unexplained > 0);
    assert.equal(doc.derivedShifts.find((d) => d.screen === 'S04').maxPx, 20);
    const cause = reportLines(dir).find((l) => l.startsWith('S04-1 의도한 차이'));
    assert.match(cause, /#file-search 의 padding 때문에 밀린 요소의 최대 이동 20px\(S04:a\)/);
    assert.ok(reportLines(dir).filter((l) => l !== cause).every((l) => !l.includes('최대 이동')), 'only the cause has a shift');
  });

  test('I8-8: a declared padding alone is expected; an undeclared margin of the button beside it is not', SLOW, async () => {
    const dir = space.copy(base), padding = diff('#task-sort', 'padding', '6px 12px', '6px 20px'), PAD = '#task-sort { padding: 6px 20px; }', both = [rule(AFTER, `${PAD}\n#task-clear { margin-left: 8px; }`)];
    record(dir, 4, 'S01-1', 'state-work', both, { intendedDiffs: [padding] });
    const refused = await compose(dir);
    assert.equal(refused.code, 1, 'a record that writes a margin names it');
    assert.match(refused.err, /margin/);
    // It names the margin of another element, so only the measurements show it. 8 px are less than what the padding could push.
    record(dir, 4, 'S01-1', 'state-work', both, { intendedDiffs: [padding, diff('#task-sort', 'margin', '0px', '0px 0px 0px 8px')] });
    assert.equal((await compared(dir)).code, 1);
    review(dir);
    const r = await pf(dir, 'compare'), of = (property, id) => roots(dir).filter((d) => d.property === property && d.selector === id).map((d) => d.verdict);
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /고칠 보완 기록 4\(S01-1\): 기록이 선언하지 않은 차이/);
    assert.deepEqual([...new Set(of('margin', '#task-clear'))], ['mismatch']);
    assert.deepEqual([...new Set(of('padding', '#task-sort'))], ['expected']);
    // Repaired: the padding alone.
    record(dir, 4, 'S01-1', 'state-work', [rule(AFTER, PAD)], { intendedDiffs: [padding] });
    const again = await compared(dir);
    assert.equal(again.code, 1);
    assert.doesNotMatch(again.err, /고칠 보완 기록/);
    if (/검토할 차이/.test(again.err)) review(dir);
    await finished(dir);
    assert.deepEqual([...new Set(roots(dir).map((d) => `${d.selector} ${d.property} ${d.verdict}`))], ['#task-sort padding expected']);
    assert.ok(all(dir).some((d) => d.derivedFrom && d.property === 'x') && all(dir).every((d) => d.verdict === 'expected'));
  });

  test('text that an element aligns as its parent does needs no declaration of its own, and the record that declares it is the cause', SLOW, async () => {
    const dir = space.copy(base), align = '#task-list { --side: right; }', use = '#task-list { text-align: var(--side, start); }', declared = (selector) => ({ intendedDiffs: [diff(selector, 'textAlign', 'start', 'right')] });
    record(dir, 4, 'S01-1', 'state-work', [rule(AFTER, align)]);
    record(dir, 5, 'S01-1', 'state-work', [rule(LAST, use)], declared('#task-sort'));
    assert.equal((await compared(dir)).code, 1);
    const found = () => [...new Set(roots(dir).map((d) => `${d.selector} ${d.property} ${d.verdict} ${d.cause.seq}`))];
    assert.deepEqual(found(), ['#task-list textAlign mismatch 5'], 'nobody declared it');
    record(dir, 4, 'S01-1', 'state-work', [rule(AFTER, align)], declared('#task-list'));
    const asked = await compared(dir);
    assert.equal(asked.code, 1);
    assert.doesNotMatch(asked.err, /고칠 보완 기록/);
    review(dir);
    await finished(dir);
    assert.deepEqual(found(), ['#task-list textAlign expected 4']);
    const below = all(dir).filter((d) => d.derivedFrom);
    assert.ok(below.length > 10 && below.every((d) => d.property === 'textAlign' && d.derivedFrom.selector === '#task-list' && d.verdict === 'expected'));
  });

  test('a probe that fails without the record as it did in the approved set does not keep the record; a probe that passed does', SLOW, async () => {
    const X02 = { id: 'X02', items: ['S01-1', 'S01-3'], from: { screen: 'S01', state: 'a' }, steps: [{ do: 'click', selector: '#task-sort' }], ready: null, expect: [{ selector: '.toolbar .tab.on', check: 'exists' }], why: '정렬한 뒤의 탭' };
    const dir = space.copy(base), tab = "ui.tab === key ? 'on' : ''";
    change(dir, 'modify/supplements/1-S01-3.json', (r) => { r.edits.push(edit(tab, tab.replace('on', 'now'), 'template')); });
    record(dir, 4, 'S01-1', 'state-work', DARKER);
    assert.match((await pf(dir, 'modify', 'compose')).err, /판정하지 않은 공유 식별자/);
    writeJson(join(dir, 'modify/cross-probes.json'), { schemaVersion: 1, candidates: read(dir, 'modify/candidates.json').candidates.map((c) => ({ ...c, verdict: 'unrelated', why: '시험', probeIds: [] })), probes: [X02] });
    assert.match((await pf(dir, 'modify', 'compose')).err, /\.tab\.on/);
    change(dir, 'modify/review.json', (v) => { for (const c of v.candidates) if (!c.verdict) Object.assign(c, c.evidence.includes('.tab.on') ? { verdict: 'conflict', why: '탭 표시가 없음', resolution: 'remaining' } : { verdict: 'intended', why: '함께 적용한 모습이 맞음' }); });
    assert.equal((await compared(dir)).code, 1);
    assert.equal(read(dir, 'shots/aft/index.json').probes.find((p) => p.id === 'X02').passed, false);
    const spare = space.copy(dir);
    await finished(dir);
    assert.deepEqual([read(dir, 'modify/compare-work.json').removal.result, read(dir, 'modify/supplements/4-S01-1.json').active], ['records-removed', false]);
    assert.deepEqual([read(dir, 'status.json').items['S01-1'].status, read(dir, RESULT).entries.find((e) => e.item === 'S01-1').probes.find((p) => p.id === 'X02').passed], ['unresolved', false], 'the probe is still reported');
    // The same probe, had it passed in the approved set: then its failure is the work of the removal.
    change(spare, 'modify/approved-shots/index.json', (x) => { x.places.find((p) => p.probe === 'X02').failed = []; });
    await finished(spare);
    assert.ok(read(spare, 'modify/supplements/4-S01-1.json').active);
    assert.match(read(spare, 'modify/compare-work.json').removal.regressions.join('\n'), /#X02 기대와 다름/);
  });

  test('the last report shows an item that was approved after a probe as it is after the probe', SLOW, async () => {
    const dir = space.copy(base);
    record(dir, 4, 'S01-1', 'state-work', DARKER);
    assert.equal((await compared(dir)).code, 1);
    const line = () => reportLines(dir).find((l) => l.startsWith('S01-1 시안과 다름')), { states } = read(dir, 'shots/aft/index.json'), fileOf = (key) => states.find((s) => s.screen === 'S01' && s.key === key).tiles[0].file;
    assert.ok(line().endsWith(`개선 화면 ${fileOf('a')}`));
    change(dir, 'after-plan.json', (p) => { p.states.push({ screen: 'S01', key: 'S01-1-after', origin: 'new', aftSteps: [], aftReady: null, reason: '확인 조작 뒤', item: 'S01-1', originalReplay: null }); });
    change(dir, 'shots/aft/index.json', (x) => { const s = x.states.find((v) => v.key === 'a' && v.screen === 'S01'); x.states.push({ ...s, key: 'S01-1-after', tiles: [{ ...s.tiles[0], file: 'shots/aft/S01-S01-1-after.jpg' }] }); });
    assert.ok(line().endsWith('개선 화면 shots/aft/S01-S01-1-after.jpg'));
  });

  test('an item that only changes words says why it has no picture; another item without one does not', SLOW, async () => {
    const dir = space.copy(base);
    record(dir, 4, 'S01-1', 'state-work', DARKER);
    assert.equal((await compared(dir)).code, 1);
    const line = () => reportLines(dir).find((l) => l.startsWith('S01-1 시안과 다름'));
    change(dir, 'previews.json', (p) => { const e = p.entries.find((x) => x.id === read(dir, RESULT).entries.find((d) => d.item === 'S01-1').previewId); e.preview = null; });
    assert.match(line(), /\. 시안 없음, 개선 화면 /);
    change(dir, 'items.json', (v) => { v.items.find((x) => x.id === 'S01-1').display.final = 'wording'; });
    assert.match(line(), /\. 문구 변경이라 시안 그림 없이 전후 문구로 승인, 개선 화면 /);
  });

  test('a wording of another state is compared there: in place it is no difference, missing it is one, and a state that was not checked gives none', SLOW, async () => {
    const dir = space.copy(base), at = 'S05:kept', head = (d) => d.items.find((e) => e.screen === 'S05' && e.dom.tag === 'h1'), was = head(read(dir, 'elements.json'));
    change(dir, 'items.json', (v) => { v.items.find((x) => x.id === 'S04-1').wording = [{ selector: was.selector, objectLabel: '화면 제목', kind: 'text', before: was.text, after: '새 제목', at }]; });
    change(dir, 'wording/agreed.json', (v) => v.sha256.push(sha256('새 제목'))); // checkpoint 2 opens only with agreed words
    const other = space.copy(dir);
    recommendOther(other, 'S04-1');
    for (const [run, more] of [[dir, []], [other, [{ target: 'S04-1', option: 'A' }]]]) {
      await approve(run, more);
      for (const argv of [['modify', 'compose'], ['modify', 'check']]) { const r = await pf(run, ...argv); assert.equal(r.code, 0, r.err); }
    }
    const words = async (work = () => {}, from = dir) => {
      const own = space.copy(from);
      change(own, 'modify/approved-elements.json', work);
      await pf(own, 'compare');
      return read(own, RESULT).entries.find((e) => e.item === 'S04-1').differences.filter((d) => d.pair === 'preview-approved').map((d) => [`${d.screen}:${d.state}`, d.property, d.before, d.after]);
    };
    assert.deepEqual(await words((d) => { head(d).text = '새 제목'; }), []);
    assert.deepEqual(await words(), [[at, 'text', '새 제목', was.text]]);
    assert.deepEqual(await words(() => {}, other), [], 'the user chose an option with other words');
    // The approved set looks at a limited number of states.
    assert.deepEqual(await words((d) => { const left = d.items.filter((e) => e.screen !== 'S05'), parents = left.map((e) => d.items[e.dom.parent]); left.forEach((e, i) => { if (parents[i]) e.dom.parent = left.indexOf(parents[i]); }); d.items = left; }), []);
  });

  test('an area that changes by itself excuses only what lies inside it', SLOW, async () => {
    const dir = space.copy(base), places = { S05: true, S04: false };
    assert.equal((await pf(dir, 'modify', 'check')).code, 0);
    // The approved set changed neither words: the page at the start had them too.
    for (const file of ['elements.json', 'modify/approved-elements.json']) change(dir, file, (d) => {
      for (const [screen, inside] of Object.entries(places)) {
        const e = d.items.find((x) => x.screen === screen && x.selector.startsWith('#view') && x.dom.tag === 'h1') ?? d.items.find((x) => x.screen === screen && x.dom.tag === 'h1'), { x, y, w, h } = e.rect;
        e.text = `${e.text} 어제`;
        d.unstable.push({ screen, state: e.state, rect: inside ? { x, y, w, h } : { x, y: y + h + 50, w, h }, reason: '저절로 바뀜' });
      }
    });
    await finished(dir);
    const of = (screen) => roots(dir).filter((d) => d.screen === screen).map((d) => [d.property, d.verdict, d.cause.code]);
    assert.deepEqual(of('S05'), [['text', 'expected', 'unstable']]);
    assert.deepEqual(of('S04'), [['text', 'mismatch', 'unknown']]);
    assert.match(reportLines(dir).join('\n'), /S04:a 대상 밖의 차이/);
    // A stored comparison that excuses the other one is found.
    change(dir, RESULT, (d) => { for (const x of d.sideEffects) if (x.screen === 'S04') Object.assign(x, { verdict: 'expected', cause: { code: 'unstable', item: null, seq: null, verifiedBy: 'unstable-area' } }); });
    assert.match(coverageProblems(dir).join('\n'), /흔들리는 영역 밖의 차이를 허용함/);
  });
});
