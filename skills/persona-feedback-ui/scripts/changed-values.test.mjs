// The values that change sets replace: what the edits say, and which sets of a run count. No browser.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { changedHere, changedValues, valueLine } from './lib/changed-values.mjs';
import { writeJson } from './lib/run-state.mjs';

import { answer, change, item, openDraft, pf, proposalRun } from './checkpoint-fixtures.mjs';

const replace = (find, text, layer = 'html') => ({ op: 'replace', find, text, layer });
const lines = (base, ...edits) => changedValues(base, [{ items: ['S01-1'], edits }]).map(valueLine);
const DAY = '<p>날짜</p>\n<input id="day" value="3/4" size="8" aria-label="날짜">\n<button>선택</button>\n';

for (const [name, base, edits, expected] of [
  ['the date that a session put into the page', DAY, [replace('<input id="day" value="3/4" size="8" aria-label="날짜">', '<label for="day" data-mx="add">예약 날짜</label><input id="day" value="12/29" size="8" aria-label="날짜" data-mx-item="S01-1">')], ['입력값 "3/4" 대신 "12/29"']],
  ['a part of a value as the whole value', '<input value="2026/3/4">', [replace('/3/4', '/12/29')], ['입력값 "2026/3/4" 대신 "2026/12/29"']],
  ['a value that nothing came for', DAY, [replace(' value="3/4"', ' placeholder="예: 3/4"')], ['입력값 "3/4" 없앰']],
  ['words between tags, also in the markup of a script', 'x = \'<button>선택</button>\';', [replace('>선택<', '>예약하기<', 'logic')], ['글자 "선택" 대신 "예약하기"']],
  ['words beside code', "h += '<b>' + s.floor + '층 자리</b>';", [replace("+ '층 자리</b>'", "+ '층 자리, ' + (s.state === 'full' ? '마감' : '가능') + '</b>'", 'logic')], ['글자 "층 자리" 대신 "층 자리,", "마감", "가능"']],
  ['a string and a number of a script', "const day = pick('3월 4일', 30);", [replace("'3월 4일', 30", "'12월 29일', 60", 'logic')], ['코드의 글 "3월 4일" 대신 "12월 29일"', '코드의 숫자 "30" 대신 "60"']],
  ['a flag', '<input type="checkbox" checked>', [replace(' checked', '')], ['설정 "checked" 없앰']],
  ['what is not in the page is read as it stands', '<p></p>', [replace('<b>가</b>', '<b>나</b>')], ['글자 "가" 대신 "나"']],
  ['nothing of what only looks, is new, or moved', DAY, [replace('.a{width:3px}', '.a{width:4px}', 'css'), replace('size="8"', 'size="12" class="b" title="고르는 날"'), replace('<p>날짜</p>\n', ''), { op: 'insert-after', find: '<button>선택</button>', text: '<p>날짜</p><p>새 글</p>', layer: 'html' }], []],
]) {
  test(`changed values: ${name}`, () => { assert.deepEqual(lines(base, ...edits), expected); });
}

test('changed values: a record that puts a value back leaves nothing to tell, one of another item does', () => {
  const there = { items: ['S01-1', 'S01-2'], edits: [replace('value="3/4"', 'value="12/29"')] }, back = (id) => ({ items: [id], edits: [replace('value="12/29"', 'value="3/4"')] });
  assert.deepEqual(changedValues(DAY, [there, back('S01-2')]), []);
  assert.equal(changedValues(DAY, [there, back('S01-3')]).length, 2);
});

test('changed values: long ones and many are cut', () => {
  const many = (word) => [1, 2, 3, 4, 5, 6].map((n) => `<b>${word}${n}</b>`).join('');
  assert.deepEqual(lines('<p></p>', replace(many('가'), many('나'))), ['글자 "가1", "가2", "가3", "가4", 그 밖 2개 대신 "나1", "나2", "나3", "나4", 그 밖 2개']);
  assert.match(lines('<p></p>', replace(`<b>${'가'.repeat(80)}</b>`, '<b>나</b>'))[0], /"가{60}\(뒤 줄임\)" 대신 "나"$/);
});

test('a run tells the values of what is recommended and on hold, then those of what was approved and mended', async (t) => {
  const hold = (f) => { const s = f['previews/changes/g/S01-4-A.json']; s.edits.push({ ...s.edits[0], find: '목록 보기', text: '전체 보기', layer: 'text' }); };
  const dir = proposalRun(t, hold), WORDS = '글자 "저장" 대신 "메모 저장"', LIST = '글자 "목록 보기" 대신 "전체 보기"';
  assert.deepEqual(changedHere(dir), [{ items: [item(3)], held: false, line: WORDS }, { items: [item(4)], held: true, line: LIST }]);
  await openDraft(dir);
  const shown = await pf(dir, 'checkpoint', 'open', '2');
  assert.equal(shown.code, 0, shown.err);
  assert.ok(shown.out.includes(`\n  승인하면 바뀌는 기존 값 2곳\n    S01-3 ${WORDS}\n    S01-4 ${LIST}(보류한 항목. 따로 승인하면 바뀜)\n`), shown.out);
  assert.equal((await answer(dir, 2, { answer: 'approved' })).code, 0);
  assert.deepEqual(changedHere(dir), [{ items: [item(3)], held: false, line: WORDS }]);
  writeJson(join(dir, 'modify/supplements/1-S01-1.json'), { schemaVersion: 1, seq: 1, item: item(1), active: true, reason: 'accessibility', edits: [{ ...replace('목록 보기', '메모 목록 보기', 'text'), copyIds: [] }] });
  assert.deepEqual(changedHere(dir).map((c) => c.line), [WORDS, '글자 "목록 보기" 대신 "메모 목록 보기"']);
  change(dir, 'modify/supplements/1-S01-1.json', (r) => { r.active = false; });
  assert.equal(changedHere(dir).length, 1);
});
