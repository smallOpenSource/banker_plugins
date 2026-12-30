// The values that change sets replace and the texts they take off the screen: what the edits say, and which sets of a run count. No browser.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { madeLines } from './lib/agent-files.mjs';
import { changedHere, changedValues, deniesOf, droppedHere, droppedIn, droppedLine, leftOut, quoted, saysOf, textDiff, valueLine } from './lib/changed-values.mjs';
import { hashJson, readJson, writeJson } from './lib/run-state.mjs';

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

// A session of Codex wrote ' + (s.name + ' 선택') + ' into a button, and the report said that it now read 선택') + '.
const SEAT = `'<div><h3>' + s.name + '</h3><span class="state ' + s.state + '">' + s.floor + '층 자리</span></div><button data-seat="' + s.id + '">선택</button></div>').join("");`;
const NAMED = replace(`<button data-seat="' + s.id + '">선택</button>`, `<button data-seat="' + s.id + '" data-mx-item="S01-4">' + (s.name + ' 선택') + '</button>`, 'template');
const STATED = replace(`<span class="state ' + s.state + '">' + s.floor + '층 자리</span>`, `<span class="state ' + s.state + '" data-mx-item="S01-1">' + s.floor + '층 자리 · ' + (s.state === 'free' ? '예약 가능' : '예약 마감') + '</span>`, 'template');
const button = (text) => replace('>선택<', `>${text}<`, 'template');
for (const [name, edit, expected] of [
  ['a string in brackets', NAMED, ['글자 "선택" 대신 "선택"(다른 말과 이어짐)']],
  ['a comparison and an arrow', button("' + s.all.map((x) => (x.n > 1 ? '여러 자리' : '한 자리')).join('') + '"), ['글자 "선택" 대신 "여러 자리", "한 자리"']],
  ['a template in a call', button("' + f(`${x}개`) + '"), ['글자 "선택" 대신 "개"']],
  ['a template literal', button("${s.full ? '마감' : `${s.n}석`}"), ['글자 "선택" 대신 "마감", "석"']],
  ['the name of an element', button(`' + $("day").value + '일`), ['글자 "선택" 대신 "일"']],
  ['a quote in a string', button("' + (s.a === 'x' ? 'It\\'s' : '글') + '"), ['글자 "선택" 대신 "It\'s", "글"']],
  ['an attribute', replace('<button data-seat', `<button aria-label="' + s.name + ' 고르기" data-seat`, 'template'), []],
]) {
  test(`changed values: no code is told as words, ${name}`, () => { assert.deepEqual(lines(SEAT, edit), expected); });
}
test('changed values: an attribute that code puts together is told by its words', () => {
  assert.deepEqual(lines('<b aria-label="날짜">1</b>', replace('aria-label="날짜"', `aria-label="' + s.name + ' 고르기"`, 'template')), ['읽어 주는 이름 "날짜" 대신 "고르기"']);
});
test('a run tells what code puts together as the measured page shows it, and without one as parts', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pf-made-')), docs = new Map(), put = (file, kind, value) => docs.set(file, { kind, value });
  t.after(() => rm(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'base.html'), `<script>${SEAT}</script>`);
  const sets = [['S01-1', STATED], ['S01-4', NAMED]].map(([id, edit]) => ({ items: [{ item: id, option: 'A' }], edits: [edit] }));
  for (const s of sets) put(`previews/changes/g/${s.items[0].item}-A.json`, 'change-set', s);
  put('approval-2.json', 'approval', { approvedItems: sets.map((s) => ({ item: s.items[0].item, changesSha256: hashJson(s) })) });
  assert.deepEqual(changedHere(dir, docs).map((c) => c.line), ['글자 "층 자리" 대신 "층 자리 ·", "예약 가능", "예약 마감"', '글자 "선택" 대신 "선택"(다른 말과 이어짐)']);
  const page = (...rows) => ({ items: rows.map(([text, id = null]) => ({ screen: 'S01', state: 'a', visible: true, text, item: id })) });
  put('elements.json', 'elements', page(['창가 A1'], ['2층 자리'], ['선택'], ['칸막이 B2'], ['3층 자리'], ['선택']));
  put('shots/aft/elements.json', 'elements', page(['창가 A1'], ['2층 자리 · 예약 가능', 'S01-1'], ['창가 A1 선택', 'S01-4'], ['칸막이 B2'], ['3층 자리 · 예약 마감', 'S01-1'], ['칸막이 B2 선택', 'S01-4'], ['층을 선택', 'S01-9']));
  assert.deepEqual(changedHere(dir, docs).map((c) => c.line), ['글자 "2층 자리", "3층 자리" 대신 "2층 자리 · 예약 가능", "3층 자리 · 예약 마감"', '글자 "선택" 대신 "창가 A1 선택", "칸막이 B2 선택"']);
});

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

// A session of Codex put the state of a seat in the place of its floor. The item asked for a state, and nobody was told.
const DRAW = `$("seats").innerHTML = SEATS.map((s) => '<h3>' + s.name + '</h3><span class="state ' + s.state + '">' + s.floor + '층 자리</span><button data-seat="' + s.id + '">선택</button>').join("");`;
const STATE = [replace(`'">' + s.floor + '층 자리</span>`, `'" data-mx="add" data-mx-item="S01-1">' + (s.state === "free" ? "이용 가능" : "예약됨") + '</span>`, 'logic')];
const shown = (...texts) => texts.map((text) => ({ visible: true, text })), SEATS = shown('창가 1번', '2층 자리', '선택', '창가 2번', '3층 자리', '선택'), FREE = shown('창가 1번', '이용 가능', '선택', '창가 2번', '예약됨', '선택');
const item1 = (...fix) => [{ fix, wording: [] }];
const dropped = (edits, was, now, { fix = ['카드에 상태를 보임'], removes } = {}) => droppedIn([{ place: 'S01:start', was, now }], { changes: changedValues(DRAW, [{ items: ['S01-1'], edits }]), items: item1(...fix), removes }).map(droppedLine);

test('dropped texts: a text that made room for another is told, until the item or the change set names it', () => {
  assert.deepEqual(dropped(STATE, SEATS, FREE), ['"2층 자리"(S01:start). 까닭을 적지 않음']);
  assert.deepEqual(dropped(STATE, SEATS, FREE, { fix: ['"2층 자리" 대신 상태를 보임'] }), []);
  assert.deepEqual(dropped(STATE, SEATS, FREE, { fix: ['자리마다 상태를 보임'] }).length, 1, 'half of its words is not its name');
  for (const [why, expected] of [['층은 위에서 고름', '까닭: 층은 위에서 고름'], ['', '까닭을 적지 않음'], ['없음', '까닭을 적지 않음']]) assert.deepEqual(dropped(STATE, SEATS, FREE, { removes: [{ text: '2층 자리', why }] }), [`"2층 자리"(S01:start). ${expected}`]);
  assert.equal(dropped(STATE, SEATS, FREE, { removes: [{ text: '다른 글자', why: '까닭' }] })[0], '"2층 자리"(S01:start). 까닭을 적지 않음');
  const both = [replace(`'층 자리</span>`, `'층 자리, ' + s.state + '</span>`, 'logic')];
  assert.deepEqual(dropped(both, SEATS, shown('창가 1번', '2층 자리, 이용 가능', '선택', '창가 2번', '3층 자리, 예약됨', '선택')), []);
});
test('dropped texts: what code had made is one entry, and one reason answers for it', () => {
  const edits = [replace(`'<h3>' + s.name + '</h3><span`, "'<span", 'logic')], was = shown('도서관 창가', '강당 옆'), at = (more) => dropped(edits, was, shown('2층 자리'), more);
  assert.deepEqual(at(), ['"도서관 창가", "강당 옆"(S01:start). 까닭을 적지 않음']);
  assert.deepEqual(at({ removes: [{ text: '강당 옆', why: '이름이 단추에 있음' }] }), ['"도서관 창가", "강당 옆"(S01:start). 까닭: 이름이 단추에 있음']);
});
test('dropped texts: data that changed, another number of rows of it, and a window that did not open are none', () => {
  assert.deepEqual(dropped(STATE, shown('3/4', '14:30', '12명'), shown('12/29', '9:00', '3명')), []);
  assert.deepEqual(dropped([replace('.a{}', '.b{}', 'css')], SEATS, shown('선택')), [], 'the source still writes it');
  assert.deepEqual(dropped(STATE, [...SEATS, { visible: false, text: '층 자리 안내' }], SEATS), []);
});
// The item asked for both, and its picture had only the number above the list.
test('words that an item puts in quotes and its change set does not hold are left out', () => {
  const FIX = "카드마다 '예약 가능' 또는 '예약 마감' 글자를 보이게 하고 목록 위에 남은 자리 수를 보임", BOTH = `'<b>' + (s.free ? '예약 가능' : '예약 마감') + '</b>'`, base = '<option>모든 층</option><b>선택</b>';
  const out = (asked, text, shown = []) => leftOut({ asked: [asked], edits: [replace('x', text)], base, shown });
  assert.deepEqual(out(FIX, '<p>남은 자리 수 <span></span></p>'), ['예약 가능', '예약 마감']);
  assert.deepEqual(out(FIX, `'<b>예약 가능</b>'`), ['예약 마감']);
  assert.deepEqual(out(FIX, BOTH), [], 'one of them shows in another state only');
  assert.deepEqual(out(FIX, '<p></p>', ['A1 예약 가능', '예약 마감']), [], 'what the picture shows is there');
  assert.deepEqual(out(`단추 글자 '선택' 을 "예약하기" 로 바꿈`, '<b>예약하기</b>'), [], 'a word of the page as it was is not asked for');
  assert.deepEqual(out('"남은 자리 3개" 를 보임', '`남은 자리 ${free}개`'), []);
  assert.deepEqual(out('"남은 자리 3개" 를 보임', "'남은 자리 ' + free + '개'"), []);
  assert.deepEqual(out("필수 칸에 '*' 를 붙이고 글자를 키움", '<p></p>'), [], 'a sign is no word, and nothing is said without quotes');
});
test('the texts of two boxes, and whether a slide names one that came', () => {
  const texts = textDiff(['창가 1번', '2층 자리', '선택'], ['창가 1번', '이용 가능', '선택']);
  assert.deepEqual(texts, { cur: ['2층 자리'], aft: ['이용 가능'] });
  assert.equal(textDiff(['선택', '가'], ['가', '선택']), null);
  for (const [words, expected] of [['자리 이름과 층을 그대로 둠 A1 이름과 층 표시는 바뀌지 않음', false], ['예약됨 표시와 재선택 방지는 추가하지 않아 A1을 처음 화면에서 다시 선택할 수 있음', false], ['층 표시 대신 이용 가능으로 보임', true]]) assert.equal(saysOf(texts, words), expected, words);
  assert.deepEqual([saysOf({ cur: ['3/4'], aft: ['12/2'] }, '날짜 120개'), saysOf({ cur: ['3/4'], aft: ['12/2'] }, '12월로 바뀜')], [false, true]);
  assert.deepEqual([saysOf({ cur: ['2층'], aft: [] }, '그대로 둠'), saysOf({ cur: ['2층'], aft: [] }, '2층이 없어짐')], [false, true]);
});

// A slide with the result 고침 said this of a box that read 2층 자리 before and 2층 자리 · 예약 마감 after.
test('a slide that says only that the text stayed denies the change, and an honest one does not', () => {
  const texts = textDiff(['2층 자리'], ['2층 자리 · 예약 마감']), all = (expected, list) => { for (const words of list) assert.equal(deniesOf(texts, words), expected, words); };
  all(true, ['자리 층수 표시는 현재대로 둠\n2층 자리라는 글자를 바꾸지 않음', '층수 표시를 유지함', '2층이라는 말에는 변경이 없음', '안내의 글자 크기를 키움\n2층 자리라는 글자는 그대로임', '층수는 그대로 두고 예약 마감은 더하지 않음', '상태를 표시하지 않음']);
  all(false, ['2층이라는 말은 그대로 두고 상태를 덧붙임', '층수 뒤에 상태를 붙임\n2층 자리라는 글자는 바꾸지 않음', '2층 자리라는 글자를 바꾸지 않고 예약 마감을 더함', '2층 자리는 그대로이고 뒤에 예약 마감이 보임', '2층 자리는 그대로 둔 채 상태를 표시함',
    '좌석 상태를 글자로 표시\n층 안의 위치는 표시하지 않음', '좌석을 상태로 구분\n눌린 모습은 별도로 표시하지 않음', '좌석 상태를 색뿐 아니라 글자로 알림', '20분 안에 앉지 않으면 취소됨을 보임', '2층 자리']);
  assert.deepEqual([deniesOf(textDiff(['2층 자리'], []), '2층 자리를 그대로 둠\n다른 글은 바꾸지 않음'), deniesOf(textDiff(['2층 자리'], []), '이름은 그대로 두고 2층 자리를 없앰')], [false, false]);
});

test('one word of what came is always enough: numbers, nothing left, marks, a long word, a long box', () => {
  const says = (cur, aft, words) => saysOf(textDiff(cur, aft), words), long = 'x1'.repeat(80), many = Array.from({ length: 500 }, (_, i) => `줄${i} 글`);
  assert.deepEqual([says(['3명'], ['5명'], '그대로 둠'), says(['3명'], ['5명'], '5명으로 보임'), says(['1,000원'], ['1,200원'], '1,200원으로 바뀜')], [false, true, true]);
  assert.deepEqual([says(['2층'], [], '그대로 둠'), says(['2층'], [], '2층이 없어짐'), textDiff([], [])], [false, true, null]);
  assert.deepEqual([says(['★'], ['☆'], '그대로 둠'), says(['가 나'], ['가', '나'], '그대로 둠')], [true, true], 'no word came or went');
  assert.deepEqual([says(['가'], [long], '그대로 둠'), says(['가'], [long], `${long.slice(0, 25)} 로 시작하는 글`)], [false, true], 'a slide holds 110 letters');
  assert.deepEqual([says(['가'], many, '그대로 둠'), says(['가'], many, '줄3이 나옴'), quoted(many).length < 60], [false, true, true]);
  assert.ok(says(['가'], ['Save'.normalize('NFD'), '저장'.normalize('NFD')], '저장으로 바뀜') && says(['가'], ['Save'], 'save 로 바뀜'));
});

test('a run tells the texts that its previews lost, and after the approval those that the improved page lost', async (t) => {
  const lose = (list) => { for (const e of list.items) if (e.text === '목록 보기') e.text = '전체 보기'; };
  const dir = proposalRun(t, (f) => {
    const s = f['previews/changes/g/S01-1-A.json'], x = f['items.json'].items[0];
    s.edits.push({ ...s.edits[0], find: '목록 보기', text: '전체 보기', layer: 'text' });
    lose(f['previews/elements/V001.json']);
    x.fix = ['색을 바꿈'];
  });
  const LOST = '"목록 보기"(S01:a). 까닭을 적지 않음', told = () => droppedHere(dir).map((d) => [d.items.join(), droppedLine(d)]);
  assert.deepEqual(told(), [[item(1), LOST]]);
  await openDraft(dir);
  const opened = await pf(dir, 'checkpoint', 'open', '2');
  assert.equal(opened.code, 0, opened.err);
  assert.ok(opened.out.includes(`\n  승인하면 화면에서 사라지는 글자 1개\n    S01-1 ${LOST}\n`), opened.out);
  assert.equal((await answer(dir, 2, { answer: 'approved' })).code, 0);
  const page = readJson(join(dir, 'elements.json'));
  writeJson(join(dir, 'shots/aft/elements.json'), page);
  assert.deepEqual(told(), [], 'the improved page has it');
  lose(page);
  writeJson(join(dir, 'shots/aft/elements.json'), page);
  assert.deepEqual(told(), [[item(1), LOST]]);
  assert.ok(madeLines(dir).includes('구현한 변경으로 화면에서 사라진 글자 1개'));
});
