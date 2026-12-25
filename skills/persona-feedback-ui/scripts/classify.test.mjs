// visual or wording: the five conditions, the promotion, and the rules for an item without any visible change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, measuredChange, noVisibleChangeProblems, touchesOf } from './lib/classify.mjs';
import { STYLE_PROPS, validate } from './lib/schema.mjs';
import { sha256 } from './lib/run-state.mjs';

const PAGE = `<!doctype html>
<html><head><title>메모</title>
<style>
.btn { color: gray; }
</style></head>
<body>
<button class="btn" id="save" title="저장">저장</button><input id="name" placeholder="입력"><img src="a.svg" alt="그림">
<div id="list"></div>
<script>
const LABEL = { done: '끝난 일' };
function row(note) {
  const li = document.createElement('li');
  li.className = 'row';
  li.setAttribute('aria-label', '메모 한 줄');
  li.textContent = '새 메모';
  return li;
}
function draw() {
  list.innerHTML = \`<p class="entry \${on ? 'on' : ''}" title="\${note.id} 설명">\${note.name} 보기</p><b>고정 글</b>\`;
}
</script>
</body></html>
`;
const edit = (find, text, op = 'replace') => ({ op, find, text, layer: 'html', copyIds: [] });
const set = (edits, probes = [{}]) => ({ items: [{ item: 'S01-1', option: 'A' }], requires: [], edits, probes });
const touch = (...args) => touchesOf(PAGE, set([edit(...args)]))[0];

const plain = Object.fromEntries(STYLE_PROPS.map((p) => [p, '']));
const element = (selector, text, rect, more = {}) => ({ screen: 'S01', state: 'a', probe: null, selector, item: null, text, role: null, dom: { id: null, tag: 'button', classes: ['btn'], parent: null },
  attrs: { placeholder: null, 'aria-label': null, title: null, alt: null, value: null, checked: null, selected: null, 'aria-expanded': null, 'aria-pressed': null },
  style: 0, before: null, after: null, graphic: null, rect: { x: 0, y: 0, w: 40, h: 20, ...rect }, visible: true, contrast: null, ...more });
const measured = (items, styles = [plain, { ...plain, color: 'navy' }]) => ({ schemaVersion: 1, source: { set: 'current', sha256: sha256('x') }, items, styles, unstable: [] });
const now = measured([element('#save', '저장', {}), element('#drop', '삭제', { x: 50 }), element('#list', '', { y: 40, w: 200 })]);
/** The measurement after the change, with fields of some elements replaced. */
const later = (changes, extra = []) => measured([...now.items.map((e) => { const c = changes[e.selector] ?? {}; return { ...e, ...c, rect: { ...e.rect, ...c.rect } }; }), ...extra]);

const longer = later({ '#save': { text: '메모 저장', rect: { w: 70 } }, '#drop': { rect: { x: 80 } } });
const words = set([edit('>저장<', '>메모 저장<')]);
const lines = (more = {}) => [{ screen: 'S01', state: 'a', probe: null, selector: '#save', linesBefore: 1, linesAfter: 1, clippedBefore: false, clippedAfter: false, ...more }];
const judge = (more) => classify({ declared: 'wording', page: PAGE, set: words, before: now, after: longer, layout: lines(), ...more });
const is = (r, rule, final) => assert.deepEqual([r.rule, r.display.final, r.display.promoted], [rule, final, r.display.declared !== final], r.display.reason);

test('the measured example keeps the contract', () => {
  assert.deepEqual(validate('elements', now), []);
  assert.deepEqual(validate('elements', longer), []);
});

test('condition 3: a longer button word is wording, also when the row beside it moves', () => is(judge(), 3, 'wording'));

test('condition 1: CSS, class, style, a picture, or an element added or removed is visual', () => {
  for (const [find, text, op] of [
    ['color: gray', 'color: black'], ['class="btn"', 'class="btn big"'], ['id="save"', 'id="save" style="color:red"'], ['a.svg', 'b.svg'],
    ['저장</button>', '저장</button><i>새 글</i>'], ['<img src="a.svg" alt="그림">', ''], ["'row'", "'row big'"], ['return li;', "li.classList.add('on');\n  return li;"],
    ["'on'", "'on big'"], ['class="entry', 'class="entry big'], ['<b>고정 글</b>', '<i>고정 글</i>'],
  ]) {
    assert.equal(touch(find, text, op), 'looks', `${find} to ${text}`);
    is(judge({ set: set([edit(find, text, op)]) }), 1, 'visual');
  }
});

test('condition 1: colour changed along with the words is visual although declared as wording', () => {
  is(judge({ set: set([...words.edits, edit('color: gray', 'color: navy')]) }), 1, 'visual');
});

test('the edits of words alone are read as words, in markup, attributes, strings and templates', () => {
  for (const [find, text, op] of [
    ['>저장<', '>보관<'], ['placeholder="입력"', 'placeholder="이름 입력"'], ['title="저장"', 'title="메모 저장"'], ['alt="그림"', 'alt="지도"'],
    ['id="name"', ' aria-label="이름"', 'insert-after'], ["'새 메모'", "'빈 메모'"], ["'메모 한 줄'", "'메모 줄'"], ["'끝난 일'", "'끝낸 일'"],
    ['} 보기<', '} 열기<'], ['고정 글', '바뀐 글'], ['id} 설명', 'id} 안내'], ['return li;', "li.setAttribute('title', '메모');\n  ", 'insert-before'],
  ]) assert.equal(touch(find, text, op), 'words', `${find} to ${text}`);
});

const LOGIC = `<body><button id="save" onclick="list.forEach((x) => x.hide())">저장</button><button data-a="a>b" style="margin:1px" class="c" title="b">가</button>
<script>
save.addEventListener('click', go);
if (mode === 'draft' || 'late' !== mode) go();
localStorage.setItem('memo', v);
localStorage.getItem('지난 메모');
document.querySelector('#save').focus();
switch (k) { case 'Enter': go(); case '둘째': go('셋째' === k); }
el.innerText = 'Text';
box.append('Tail');
el.style.setProperty('color', 'red');
fetch('/a/b');
const url = \`/api/\${id}/x\`;
const map = { 'one': '첫째', '글 키': 1, kind: 'plain' };
if (/메모/.test(name) || ['초안', '완료'].includes(name)) go();
out.innerHTML = \`<p>\${mode === 'open' ? '열림' : 'Shut'} \${t('key')}</p>\`;
row.innerHTML = '<b title="' + a + '" data-k="z" style="top:0">끝말</b>';
rows['first'].hide();
</script></body>`;
const inLogic = (find, text) => touchesOf(LOGIC, set([edit(find, text)]))[0];

test('text of a script that no one reads is not taken for words', () => {
  for (const [find, text] of [
    ["'click'", "'dblclick'"], ["'draft'", "'final'"], ["'late'", "'soon'"], ["'memo'", "'note'"], ["'memo'", "'내 메모'"], ["'지난 메모'", "'내 메모'"], ["'#save'", "'#drop'"], ["'Enter'", "'Tab'"], ["'/a/b'", "'/a/c'"], ['/api/', '/app/'], ["'one'", "'two'"], ["'글 키'", "'새 키'"], ["'둘째'", "'다음'"], ["'셋째'", "'다음'"], ["'plain'", "'bold'"],
    ['/메모/', '/일정/'], ["'초안'", "'임시'"], ["'open'", "'done'"], ["'key'", "'word'"], ["'first'", "'last'"], ['x.hide()', 'x.remove()'], ['data-k="z"', 'data-k="y"'],
  ]) assert.equal(inLogic(find, text), 'unknown', `${find} to ${text}`);
  for (const [find, text] of [["'red'", "'blue'"], ['margin:1px', 'margin:9px'], ['class="c"', 'class="d"'], ['top:0', 'top:9px']]) assert.equal(inLogic(find, text), 'looks', `${find} to ${text}`);
  for (const [find, text] of [["'Text'", "'Word'"], ["'Tail'", "'End'"], ["'첫째'", "'처음'"], ["'열림'", "'펼침'"], ["'Shut'", "'Closed'"], ['title="b"', 'title="나"'], ['>가<', '>나<'], ['끝말', '맺음']]) assert.equal(inLogic(find, text), 'words', `${find} to ${text}`);
});

const JSX = `<script type="text/babel">
const Box = () => <Card className="bx" title="제목글" aria-label="Save" data-k="z k" src="그림.svg">본문글</Card>;
const Tag = () => <b className={on ? 'hot' : 'cold'} title={on ? '켜짐' : '꺼짐'} alt={t('key')}>{on ? '열림' : '닫힘'}</b>;
const Row = () => <i title="앞글" className={\`row \${on ? 'big' : ''}\`} style={{ color: 'red', fontFamily: '고딕' }}>끝</i>;
const Pic = () => <img title="그림" src={on ? '가.svg' : '나.svg'} data-k={on ? 'k1' : 'k2'} />;
li.className = 'row ' + (on ? 'one' : 'two');
</script>`;
const inJsx = (find, text) => touchesOf(JSX, set([edit(find, text)]))[0];

test('JSX: the attribute around a text decides, not a className before it on the line', () => {
  for (const [find, text] of [['제목글', '새글'], ['"Save"', '"Keep"'], ["'켜짐'", "'켬'"], ["'열림'", "'펼침'"], ['앞글', '새글']]) assert.equal(inJsx(find, text), 'words', `${find} to ${text}`);
  for (const [find, text] of [['"bx"', '"by"'], ["'hot'", "'warm'"], ["'cold'", "'cool'"], ["'big'", "'wide'"], ['`row ', '`line '], ['그림.svg', '사진.svg'], ["'red'", "'blue'"], ["'고딕'", "'명조'"], ['가.svg', '다.svg'], ["'one'", "'uno'"], ["'two'", "'duo'"], ['"제목글"', '"새글" className="by"']]) assert.equal(inJsx(find, text), 'looks', `${find} to ${text}`);
  for (const [find, text] of [["'k1'", "'k3'"], ["'key'", "'word'"], ['"Save"', '"Keep" hot="1"'], ['본문글', '새글']]) assert.equal(inJsx(find, text), 'unknown', `${find} to ${text}`);
});

test('a text that closes its string and goes on as code is not taken for words', () => {
  assert.equal(touch("'새 메모'", "'빈 메모' + go() + '끝'"), 'unknown');
  assert.equal(touch("'새 메모'", "'빈 메모'; li.style.top = '0'"), 'looks');
  assert.equal(touch("'새 메모'", "'빈 \\'메모\\' \"둘\"'"), 'words', 'an escaped or another quote stays in the string');
});

test('condition 5: words that change together with behaviour are visual', () => {
  const both = (...edits) => judge({ page: LOGIC, set: set([edit('>저장<', '>메모 저장<'), ...edits]) });
  is(both(), 3, 'wording');
  for (const e of [edit("'click'", "'dblclick'"), edit("'draft'", "'final'"), edit('x.hide()', 'x.remove()')]) is(both(e), 5, 'visual');
});

test('condition 2: a script change after which structure or style differs is visual', () => {
  const script = set([edit("'새 메모'", "'빈 메모'")]);
  is(judge({ set: script }), 3, 'wording');
  is(judge({ set: script, after: later({ '#save': { text: '메모 저장', style: 1 } }) }), 2, 'visual');
  is(judge({ set: script, after: later({ '#save': { text: '메모 저장' } }, [element('#new', '새 글', { y: 90 })]) }), 2, 'visual');
  is(judge({ set: script, after: measured(longer.items.slice(0, 2)) }), 2, 'visual');
  is(judge({ set: script, after: later({ '#save': { text: '메모 저장' }, '#drop': { visible: false } }) }), 2, 'visual');
  is(judge({ set: script, after: later({ '#save': { text: '메모 저장', before: { content: '*', w: 5, h: 5, style: 0 } } }) }), 2, 'visual');
});

test('a value that follows the width of the words is no change of style', () => {
  const after = { ...longer, styles: [{ ...plain, margin: '0px 12px', transform: 'matrix(1, 0, 0, 1, -35, 0)' }, plain] };
  is(judge({ after }), 3, 'wording');
  is(judge({ after: { ...after, styles: [{ ...plain, padding: '12px' }, plain] } }), 2, 'visual');
});

test('siblings in another order are a change of structure', () => {
  const tree = (...names) => measured([element('#box', '', {}), ...names.map((n) => element(n, n, {}, { dom: { id: null, tag: 'b', classes: [], parent: 0 } }))]);
  assert.deepEqual(measuredChange(tree('#a', '#b'), tree('#a', '#b')).structure, []);
  assert.deepEqual(measuredChange(tree('#a', '#b'), tree('#b', '#a')).structure, ['S01:a #box']);
});

test('condition 4: another number of lines or cut words promote to visual', () => {
  is(judge({ layout: lines({ linesAfter: 2 }) }), 4, 'visual');
  is(judge({ layout: lines({ clippedAfter: true }) }), 4, 'visual');
  is(judge({ layout: lines({ clippedBefore: true, clippedAfter: true }) }), 3, 'wording');
});

test('condition 5: the lines of a changed word are needed in every state and probe', () => {
  const also = (doc, more) => ({ ...doc, items: [...doc.items, ...doc.items.map((e) => ({ ...e, ...more }))] });
  for (const more of [{ state: 'b' }, { screen: 'S02' }, { probe: 'S01-1-P1' }]) {
    const both = { before: also(now, more), after: also(longer, more) };
    const r = judge(both);
    is(r, 5, 'visual');
    assert.equal(r.evidence.length, 1);
    is(judge({ ...both, layout: [...lines(), ...lines(more)] }), 3, 'wording');
    is(judge({ ...both, layout: [...lines(), ...lines({ ...more, linesAfter: 2 })] }), 4, 'visual');
  }
});

test('condition 4: a move outside the row counts from more than 4 CSS pixels', () => {
  const moved = (y) => judge({ after: later({ '#save': { text: '메모 저장', rect: { w: 70 } }, '#list': { rect: { y: 40 + y } } }) });
  is(moved(4), 3, 'wording');
  is(moved(4.5), 4, 'visual');
  assert.deepEqual(moved(5).evidence, ['S01:a #list']);
  is(judge({ after: later({ '#save': { text: '메모 저장' }, '#drop': { rect: { x: 0, y: 24 } } }) }), 4, 'visual');
});

test('condition 5: what cannot be decided is visual', () => {
  is(judge({ set: set([edit('function draw() {', 'function draw() {\n  if (locked) return;')]) }), 5, 'visual');
  is(judge({ set: set([edit('id="save"', 'id="store"')]) }), 5, 'visual');
  is(judge({ after: now }), 5, 'visual');
  is(judge({ layout: [] }), 5, 'visual');
  is(judge({ after: later({ '#save': { text: '메모 저장', attrs: { ...now.items[0].attrs, 'aria-expanded': 'true' } } }) }), 5, 'visual');
});

test('the type is never lowered, and the result fits items.json', () => {
  is(judge({ declared: 'visual' }), 3, 'visual');
  const { display } = judge({ layout: lines({ linesAfter: 2 }) });
  assert.deepEqual(Object.keys(display).sort(), ['declared', 'final', 'promoted', 'reason']);
  assert.equal(display.promoted, true);
});

const keys = set([edit('function draw() {', "document.addEventListener('keydown', move);\nfunction draw() {")]);
const still = (more) => noVisibleChangeProblems({ page: PAGE, set: keys, before: now, after: now, places: ['S01:a', 'S01-1-P1'], pixelDiffs: [{ place: 'S01:a', pixels: 0 }, { place: 'S01-1-P1', pixels: 0 }], ...more });

test('no visible change: a keyboard change with a probe and no different pixel is allowed', () => {
  assert.deepEqual(still(), []);
  const hidden = element('#note', '두 번째 줄', { w: 1, h: 1 });
  assert.deepEqual(still({ after: later({}, [hidden]), set: set([...keys.edits, edit('<div id="list">', '<p class="sr" style="position:absolute">두 번째 줄</p>', 'insert-before')]) }), [], 'markup of a hidden element');
  const css = '\n.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; }';
  assert.deepEqual(still({ after: later({}, [hidden]), set: set([...keys.edits, edit('.btn { color: gray; }', css, 'insert-after')]) }), []);
});

test('no visible change: refused with a style, a visible element, no probe, or a difference in any place', () => {
  assert.match(still({ set: set([edit('gray', 'black')]) }).join(), /CSS/);
  assert.match(still({ set: set([edit('.btn { color: gray; }', '\n.tip { color: red; }', 'insert-after')]) }).join(), /CSS/);
  assert.match(still({ set: set([edit('.btn { color: gray; }', '.sr { position: absolute; width: 1px; overflow: hidden; }\n.sr b { color: gray; }')]) }).join(), /CSS/, 'a rule replaced by a hiding one');
  for (const e of [edit('id="save"', 'id="save" style="outline:none"'), edit('class="btn"', 'class="btn big"'), edit('id="save" title="저장">저장', 'id="save" title="저장" style="top:0"><i>저장</i>'), edit("'row'", "'line'"), edit('return li;', "li.style.outline = 'none';\n  return li;")]) assert.match(still({ set: set([e]) }).join(), /모양을 바꿈: 편집 1/, e.text);
  assert.match(still({ after: later({}, [element('#new', '새 글', { y: 90 })]) }).join(), /새 요소/);
  assert.match(still({ set: { ...keys, probes: [] } }).join(), /확인 조작/);
  assert.match(still({ pixelDiffs: [{ place: 'S01:a', pixels: 0 }, { place: 'S01-1-P1', pixels: 12 }] }).join(), /달라짐: S01-1-P1/);
  assert.match(still({ pixelDiffs: [{ place: 'S01:a', pixels: 0 }] }).join(), /비교하지 않음: S01-1-P1/);
});
