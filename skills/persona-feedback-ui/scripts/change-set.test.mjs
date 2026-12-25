// Change sets, combination sets and supplement records. Every rule has a case that passes and a case that must fail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChangeError, applyRecords, chooseSets, compareItems, composeSets, documentText, findOverlaps, hashSets, mergeStateSteps, orderRecords, rebuild, rebuildProblems, recordProblems, removeRecords, resolveEdits, sharedIdentifiers, unjudgedIdentifiers } from './lib/change-set.mjs';
import { validate } from './lib/schema.mjs';
import { sha256 } from './lib/run-state.mjs';
import { touchesOf } from './lib/classify.mjs';
import { addsUnmarked, checkOverlay, markKinds, outsideTitle } from './lib/no-overlay.mjs';

const BASE = `<!doctype html>
<html><head><title>메모</title>
<style>
.row { color: gray; }
.chip { color: green; }
</style></head>
<body>
<button class="btn" id="save">저장</button><button class="btn" id="drop">삭제</button>
<ul id="list"></ul>
<script>
const note = '<\\/script> 와 $& 는 글자일 뿐';
function draw() {
  document.querySelector('#list').innerHTML = '<li class="row">하나</li>';
  const first = document.querySelector('.row');
}
draw();
</script>
</body></html>
`;
const edit = (find, text, op = 'replace', layer = 'html') => ({ op, find, text, layer, copyIds: [] });
const probe = { id: 'P1', from: { screen: 'S01', state: 'a' }, steps: [], ready: null, expect: [{ selector: '#save', check: 'exists', value: '' }], why: '다른 경로' };
/** A set named by one item ('S01-1') or several ('S01-1 S02-1'); an option other than A follows a colon. */
const set = (names, edits, more = {}) => ({ schemaVersion: 1, items: names.split(' ').map((n) => ({ item: n.split(':')[0], option: n.split(':')[1] ?? 'A' })), requires: [], baseSha256: sha256(BASE), edits, stateSteps: [], probes: [probe], probeSkipReason: '', why: '요청한 개선', ...more });
const record = (seq, reason, edits, more = {}) => ({ schemaVersion: 1, seq, item: 'S01-1', active: true, reason, author: 'writer', beforeSha256: sha256('x'), afterSha256: sha256('x'), edits, stateSteps: [], probeChanges: [], intendedDiffs: [], why: '필요한 보완', ...more });
const code = (name) => (e) => e instanceof ChangeError && e.code === name;
const pick = (...names) => names.map((n) => ({ item: n.split(':')[0], option: n.split(':')[1] ?? 'A' }));

const color = set('S01-1', [edit('.row { color: gray; }', '.row { color: black; }', 'replace', 'css')]);
const label = set('S01-2', [edit('id="save">저장<', 'id="save">메모 저장<')]);
const title = set('S01-10', [edit('class="btn" id="save"', 'class="btn" title="저장" id="save"')]);

test('the examples keep the contract', () => {
  for (const s of [color, label, title]) assert.deepEqual(validate('change-set', s), []);
  assert.deepEqual(validate('supplement', record(1, 'combo', [edit('a', 'b')])), []);
});

test('position: a text that occurs once is found, none or two are refused', () => {
  assert.equal(composeSets(BASE, [color]), BASE.replace('gray', 'black'));
  assert.throws(() => composeSets(BASE, [set('S01-1', [edit('없는 글', 'x')])]), code('anchor'));
  assert.throws(() => composeSets(BASE, [set('S01-1', [edit('class="btn"', 'class="btn big"')])]), code('anchor'));
  assert.throws(() => resolveEdits('aaa', set('S01-1', [edit('aa', 'b')])), code('anchor'), 'overlapping occurrences count as two');
  assert.throws(() => composeSets(BASE, [set('S01-1', [edit('gray', 'gray')])]), code('no-change'));
});

test('position: in a file of single-mockup an edit may be written as its page reads; in the blocks of that file `<` has another form', () => {
  const block = (text) => text.replaceAll('<', '\uE000\uE002'), html = '<main><button id="go">이동</button><p class="note">안내</p></main>', css = '.note { color: gray; }';
  const page = (body, style = css) => `<!doctype html><head><style data-src="a.css">${style}</style><script type="application/json" id="mock-config">{}</script>\n<script type="text/x-mock-page" data-path="a.html">${block(body)}</script><script>const x = '<b>', y = 'z';</script></head>`;
  const made = (...edits) => composeSets(page(html), [set('S01-1', edits, { baseSha256: sha256(page(html)) })]);
  const added = html.replace('</button>', '</button><i>새 글</i>');
  for (const e of [edit('>이동</button>', '>이동</button><i>새 글</i>'), edit(block('이동</button>'), block('이동</button><i>새 글</i>')), edit('이동</button>', '<i>새 글</i>', 'insert-after')]) assert.equal(made(e), page(added));
  assert.equal(made(edit('class="note"', 'class="note" title="<"')), page(html.replace('class="note"', 'class="note" title="<"')));
  assert.equal(made(edit('gray', 'black')), page(html, '.note { color: black; }'));
  assert.equal(made(edit("'<b>'", "'<i>'")), page(html).replace("'<b>'", "'<i>'"));
  assert.throws(() => made(edit('<em>없는 글</em>', 'x')), code('anchor'));
  const both = page(`${html}'<b>'`);
  assert.throws(() => composeSets(both, [set('S01-1', [edit("'<b>'", "'<i>'")], { baseSha256: sha256(both) })]), code('anchor'), 'once outside the blocks and once inside one');
});

test('what is checked in the text of a page is checked inside the blocks of a single-mockup file too', () => {
  const block = (text) => text.replaceAll('<', '\uE000\uE002'), js = "const view = document.getElementById('view');\nif (view && 1 < 2) view.querySelector('.note').title = '안내';\n";
  const html = (body, title = '물품') => `<!DOCTYPE html>\n<html><head><title>${title}</title></head><body>${body}<script src="js/app.js"></script></body></html>`;
  const page = ({ body = '<main id="view"><button id="go">이동</button><p class="note">안내</p></main>', title, code = js } = {}) => `<!DOCTYPE html><html><head><meta charset="utf-8">\n<style data-src="a.css">.note { color: gray; }</style>\n<script type="application/json" id="mock-config">{}</script>\n`
    + `<script type="text/x-mock-file" data-path="js/app.js" data-enc="text">${block(code)}</script>\n<script type="text/x-mock-page" data-path="a.html">${block(html(body, title))}</script>\n<script type="text/x-mock-page" data-path="b.html">${block(html('<h1>도움말</h1>', '도움말'))}</script>\n<script>__mock.boot()</script>`;
  const base = page(), of = (item, ...edits) => set(item, edits, { baseSha256: sha256(base) }), failures = (out) => checkOverlay(base, out).failures.map((f) => [f.rule, f.line]);
  assert.deepEqual(failures(page({ code: `${js}new MutationObserver(() => {});\n` })), [['mutation-observer', 6]]);
  assert.deepEqual(failures(page({ body: '<main id="view"></main><script>new MutationObserver(() => {});</script>' })).map(([rule]) => rule), ['script', 'mutation-observer']);
  // the title of each page is one; anything else is not
  assert.equal(outsideTitle(page({ title: '물품 (개선안)' })), outsideTitle(base));
  assert.equal(outsideTitle(page({ code: `${js}document.title = '물품 (개선안)';\n` })), outsideTitle(base));
  assert.notEqual(outsideTitle(page({ body: '<main id="view"></main>' })), outsideTitle(base));
  // marks and new elements
  const add = (mark) => of('S01-1', edit('안내</p>', `안내</p><i${mark}>새 글</i>`)), put = (s) => composeSets(base, [s]);
  assert.deepEqual([add(''), add(' data-mx="add" data-mx-item="S01-1"')].map((s) => addsUnmarked(base, put(s), s)), [true, false]);
  assert.deepEqual(markKinds(base, put(add(' data-mx="new" data-mx-item="S01-1"'))).failures.length, 1);
  assert.equal(addsUnmarked(base, put(add('><!-- S01-1 --')), add('><!-- S01-1 --')), true, 'a comment marks nothing');
  // what an edit touches, and the names that a page looks for
  assert.deepEqual([edit('안내</p>', '알림</p>'), edit("'안내'", "'알림'"), edit('gray', 'black'), edit('안내</p>', '안내</p><b>새 글</b>')].flatMap((e) => touchesOf(base, of('S01-1', e))), ['words', 'words', 'looks', 'looks']);
  assert.deepEqual(sharedIdentifiers(base, [of('S01-1', edit('class="note"', 'class="memo"'))]).map((c) => [c.token, c.reader, c.where]), [['note', 'base', '기준 문서 5행']]);
});

test('a set written for another base page is refused', () => {
  assert.throws(() => composeSets(`${BASE} `, [color]), code('anchor'));
});

test('only the changed part of an edit counts, widened to whole words', () => {
  const at = (find, text, op) => { const [e] = resolveEdits('width: 10px; 저장 단추', set('S01-1', [edit(find, text, op)])); return [e.start, e.end, e.text]; };
  assert.deepEqual(at('width: 10px;', 'width: 12px;'), [7, 11, '12px']);
  assert.deepEqual(at('저장 단추', '메모 저장 단추'), [13, 13, '메모 ']);
  assert.deepEqual(at('저장 단추', '저장하기 단추'), [13, 15, '저장하기']);
  assert.deepEqual([at('저장', '저'), at('저장', '장'), at('단추', '단')], [[13, 15, '저'], [13, 15, '장'], [16, 18, '단']], 'a part of a word taken away');
  assert.deepEqual(at('width:', 'max-', 'insert-before'), [0, 5, 'max-width']);
  assert.deepEqual(at('10px;', ' color: red;', 'insert-after'), [12, 12, ' color: red;']);
  assert.deepEqual(at('; 저장', ''), [11, 15, '']);
});

test('overlap: one line with separate parts is applied, one part twice is refused', () => {
  assert.equal(composeSets(BASE, [label, title]), BASE.replace('class="btn" id="save">저장', 'class="btn" title="저장" id="save">메모 저장'));
  assert.deepEqual(findOverlaps(BASE, [color, label, title]), []);
  const other = set('S02-1', [edit('.row { color: gray; }', '.row { color: navy; }', 'replace', 'css')]);
  assert.throws(() => composeSets(BASE, [color, other]), (e) => code('overlap')(e) && e.items.join() === 'S01-1,S02-1');
  assert.deepEqual(findOverlaps(BASE, [color, label, other]), [{ items: ['S01-1', 'S02-1'] }]);
});

test('overlap: two endings of one word do not merge into a third word', () => {
  const a = set('S01-1', [edit('id="save">저장', 'id="save">저장하기')]), b = set('S01-2', [edit('id="save">저장', 'id="save">저장소')]);
  assert.throws(() => composeSets(BASE, [a, b]), code('overlap'));
});

test('overlap: a shorter word and another change of the same word are refused', () => {
  const base = '<p>저장하기 단추</p>', on = (id, text) => set(id, [edit('저장하기', text)], { baseSha256: sha256(base) });
  for (const [a, b] of [['저장', '보장하기'], ['하기', '저장하자']]) for (const texts of [[a, b], [b, a]]) assert.throws(() => composeSets(base, [on('S01-1', texts[0]), on('S01-2', texts[1])]), code('overlap'), texts.join());
  assert.equal(composeSets(base, [on('S01-1', '저장'), set('S01-2', [edit('단추', '버튼')], { baseSha256: sha256(base) })]), '<p>저장 버튼</p>');
});

test('overlap: two values of one decimal number do not merge into a third number', () => {
  const base = '<p style="line-height: 1.5; margin: 1">가. 나</p>', on = (id, find, text, op) => set(id, [edit(find, text, op)], { baseSha256: sha256(base) });
  assert.throws(() => composeSets(base, [on('S01-1', '1.5', '2.5'), on('S01-2', '1.5', '1.7')]), code('overlap'));
  assert.throws(() => composeSets(base, [on('S01-1', 'margin: 1', '.5', 'insert-after'), on('S01-2', 'margin: 1', 'margin: 2')]), code('overlap'));
  assert.match(composeSets(base, [on('S01-1', '가. 나', '다. 나'), on('S01-2', '가. 나', '가. 라')]), />다\. 라</, 'a full stop is no part of a word');
});

test('overlap: an insertion inside a replaced part is refused in both orders, one at its edge is not', () => {
  const block = set('S01-1', [edit('저장</button><button class="btn" id="drop">삭제', '보관')]);
  const inside = set('S01-2', [edit('<button class="btn" id="drop">', '<i>|</i>', 'insert-before')]);
  for (const list of [[block, inside], [inside, block]]) assert.throws(() => composeSets(BASE, list), code('overlap'));
  const edge = set('S01-2', [edit('id="save">', '<i>|</i>', 'insert-after')]);
  assert.match(composeSets(BASE, [block, edge]), /id="save"><i>\|<\/i>보관<\/button>/);
});

test('overlap: an insertion between two replaced parts keeps its place, a later one inside a replaced part is refused', () => {
  const base = '<p><b>나</b></p>', on = (s) => ({ ...s, baseSha256: sha256(base) });
  const left = set('S01-1', [edit('<b>', '')]), right = set('S01-2', [edit('나', '다')]), between = set('S01-3', [edit('<b>', '(', 'insert-after')]);
  for (const list of [[left, right, between], [between, right, left]]) assert.equal(composeSets(base, list.map(on)), '<p>(다</b></p>');
  const block = set('S01-1', [edit('저장</button><button class="btn" id="drop">삭제', '보관')]);
  const inside = set('S01-3', [edit('id="drop">', '<i>|</i>', 'insert-after')], { requires: ['S01-2'] });
  assert.throws(() => composeSets(BASE, [block, inside, set('S01-2', [edit('하나', '둘')])]), (e) => code('overlap')(e) && e.items.join() === 'S01-1,S01-3');
});

test('overlap: two edits of one set may not change the same part', () => {
  assert.throws(() => composeSets(BASE, [set('S01-1', [edit('gray', 'black'), edit('color: gray', 'color: navy')])]), code('overlap'));
});

test('order: the result does not depend on the list, and insertions at one place follow the item number', () => {
  const one = (id) => set(id, [edit('<ul id="list">', `<p>${id}</p>`, 'insert-before')]);
  const sets = [one('S01-10'), one('S01-2'), color, one('S02-1')];
  const all = composeSets(BASE, sets);
  assert.match(all, /<p>S01-2<\/p><p>S01-10<\/p><p>S02-1<\/p><ul id="list">/);
  assert.equal(composeSets(BASE, [...sets].reverse()), all);
  assert.equal(hashSets(sets), hashSets([...sets].reverse()));
  assert.notEqual(hashSets(sets), hashSets(sets.slice(1)));
  assert.deepEqual(['DOC', 'S02-1', 'S01-10', 'S01-2'].sort(compareItems), ['S01-2', 'S01-10', 'S02-1', 'DOC']);
});

test('dependency: applied after what it needs, even when others change the same line', () => {
  const box = set('S01-5', [edit('<ul id="list">', '<div data-mx="add" data-mx-item="S01-5">빈칸</div>', 'insert-before')]);
  const inner = set('S01-1', [edit('빈칸', '채운 칸')], { requires: ['S01-5'] });
  const near = set('S01-3', [edit('<ul id="list">', '<ul id="list" title="목록">')]);
  const all = composeSets(BASE, [inner, near, box]);
  assert.match(all, /data-mx-item="S01-5">채운 칸<\/div><ul id="list" title="목록">/);
  assert.equal(composeSets(BASE, [box, inner, near]), all);
  assert.throws(() => composeSets(BASE, [inner]), code('dependency'));
  assert.throws(() => composeSets(BASE, [set('S01-1', inner.edits), box]), code('anchor'), 'the place needs the declared dependency');
});

test('dependency: a dependent item keeps its place while an independent one edits or repeats the text', () => {
  const box = set('S01-1', [edit('<ul id="list">', '<p class="tip">안내 문장</p>', 'insert-before')]);
  const tail = set('S01-2', [edit('<button class="btn" id="drop">삭제</button>', '<button class="btn" id="drop">안 보기</button>')], { requires: ['S01-1'] });
  const wider = set('S01-3', [edit('class="btn" id="drop"', 'class="btn wide" id="drop"')]);
  assert.match(composeSets(BASE, [box, tail, wider]), /<button class="btn wide" id="drop">안 보기<\/button>/);
  const same = set('S01-4', [edit('id="drop">삭제', 'id="drop">지우기')]);
  assert.throws(() => composeSets(BASE, [box, tail, same]), (e) => code('overlap')(e) && e.items.join() === 'S01-2,S01-4');
});

test('dependency: a chain works, a circle is refused', () => {
  const a = set('S01-1', [edit('하나', '하나 둘')]), b = set('S01-2', [edit('둘', '두울')], { requires: ['S01-1'] }), c = set('S01-3', [edit('두울', '세엣')], { requires: ['S01-2'] });
  assert.match(composeSets(BASE, [c, b, a]), /하나 세엣/);
  assert.throws(() => composeSets(BASE, [{ ...a, requires: ['S01-3'] }, b, c]), code('cycle'));
});

test('dependency: a long chain does not take longer and longer', () => {
  const chain = Array.from({ length: 40 }, (_, i) => set(`S01-${i + 1}`, [edit(i ? `<i id="n${i}">` : '<ul id="list">', `<i id="n${i + 1}">`, 'insert-after')], { requires: i ? [`S01-${i}`] : [] }));
  const started = performance.now(), out = composeSets(BASE, chain);
  assert.ok(out.includes(`<ul id="list">${chain.map((_, i) => `<i id="n${i + 1}">`).join('')}</ul>`));
  assert.ok(performance.now() - started < 5000, 'every page is built once');
});

test('combination: both items when both are approved, the own set when one is rejected', () => {
  const other = set('S02-1', [edit('color: gray;', 'color: navy;')]);
  const both = set('S01-1 S02-1', [edit('color: gray;', 'color: black; outline-color: navy;')]);
  assert.deepEqual(chooseSets([color, other, both], pick('S01-1', 'S02-1')), [both]);
  assert.match(composeSets(BASE, [both]), /color: black; outline-color: navy;/);
  assert.deepEqual(chooseSets([color, other, both], pick('S01-1')), [color]);
  assert.deepEqual(chooseSets([color, other, both], pick('S02-1')), [other]);
  assert.throws(() => composeSets(BASE, [color, both]), code('combo'), 'an item applied twice');
});

test('combination: the largest first, and one item in two chosen combinations is refused', () => {
  const [ab, abc, bc] = ['S01-1 S01-2', 'S01-1 S01-2 S01-3', 'S01-2 S01-3'].map((n) => set(n, [edit('gray', n)]));
  const single = ['S01-1', 'S01-2', 'S01-3'].map((n) => set(n, [edit('gray', n)]));
  assert.deepEqual(chooseSets([ab, ...single, abc], pick('S01-1', 'S01-2', 'S01-3')), [abc]);
  assert.deepEqual(chooseSets([ab, ...single, abc], pick('S01-1', 'S01-2')), [ab]);
  assert.throws(() => chooseSets([ab, bc, ...single], pick('S01-1', 'S01-2', 'S01-3')), code('combo'));
  assert.throws(() => chooseSets(single.slice(1), pick('S01-1')), (e) => code('combo')(e) && e.items.join() === 'S01-1');
});

test('combination: the set of the chosen option is used, a combination of another option is not', () => {
  const b = set('S01-1:B', [edit('gray', 'red')]), both = set('S01-1 S01-2', [edit('gray', 'navy')]);
  assert.deepEqual(chooseSets([color, b, label, both], pick('S01-1:B', 'S01-2')), [b, label]);
  assert.deepEqual(chooseSets([color, b, label, both], pick('S01-1', 'S01-2')), [both]);
});

test('combination: an item that depends on a member is placed in the page of the combination', () => {
  const add = set('S01-1', [edit('<ul id="list">', '<p>안내</p>', 'insert-before')]), other = set('S01-2', [edit('<ul id="list">', '<p>다른</p>', 'insert-before')]);
  const child = set('S01-3', [edit('안내', '짧은 안내')], { requires: ['S01-1'] });
  const keeps = set('S01-1 S01-2', [edit('<ul id="list">', '<p>다른 안내</p>', 'insert-before')]), drops = set('S01-1 S01-2', [edit('<ul id="list">', '<p>설명</p>', 'insert-before')]);
  assert.match(composeSets(BASE, chooseSets([add, other, child, keeps], pick('S01-1', 'S01-2', 'S01-3'))), /<p>다른 짧은 안내<\/p>/);
  assert.throws(() => composeSets(BASE, [child, drops]), code('anchor'));
});

test('state steps: equal steps pass, different ones need a combination, a later record wins', () => {
  const step = (selector) => ({ screen: 'S01', state: 'b', steps: [{ do: 'click', selector, value: '' }], ready: { selector: '#list' } });
  const a = { ...color, stateSteps: [step('#more')] }, same = { ...label, stateSteps: [step('#more')] }, other = { ...label, stateSteps: [step('#menu')] };
  assert.deepEqual(mergeStateSteps([a, same]), [step('#more')]);
  assert.throws(() => mergeStateSteps([a, other]), (e) => code('state-steps')(e) && e.items.join() === 'S01-1,S01-2');
  const both = set('S01-1 S01-2', [edit('gray', 'navy')], { stateSteps: [step('#both')] });
  assert.deepEqual(mergeStateSteps(chooseSets([a, other, both], pick('S01-1', 'S01-2'))), [step('#both')]);
  const records = [record(2, 'repair', [edit('a', 'b')], { stateSteps: [step('#late')] }), record(1, 'combo', [edit('a', 'b')], { stateSteps: [step('#early')] })];
  assert.deepEqual(mergeStateSteps([a], records), [step('#late')]);
  assert.deepEqual(mergeStateSteps([a], [{ ...records[0], active: false }, records[1]]), [step('#early')]);
});

test('shared identifiers: a class one item writes and another one or the base page looks up', () => {
  const renames = set('S01-1', [edit('<li class="row">', '<li class="line">', 'replace', 'template')]);
  const reads = set('S02-3', [edit('draw();\n<', "draw();\nfor (const x of document.querySelectorAll('.line')) x.title = '줄';\n<", 'replace', 'logic')]);
  const found = sharedIdentifiers(BASE, [renames, reads]);
  assert.ok(found.some((c) => c.token === 'line' && c.writer === 'S01-1' && c.reader === 'S02-3' && c.where === 'S02-3 편집 1'));
  assert.ok(found.some((c) => c.token === 'row' && c.writer === 'S01-1' && c.reader === 'base' && c.where === '기준 문서 14행'));
  const doc = { schemaVersion: 1, candidates: found.map((c) => ({ ...c, verdict: 'unrelated', why: '다른 화면', probeIds: [] })), probes: [] };
  assert.deepEqual(validate('cross-probes', doc), []);
  assert.deepEqual(sharedIdentifiers(BASE, [color, label]), [], 'items that share nothing give no candidate');
});

test('shared identifiers: tags count in selectors only, and a fragment inside a class attribute counts', () => {
  const span = (id, near) => set(id, [edit(near, `${near}<span>새 글</span>`)]);
  assert.deepEqual(sharedIdentifiers(BASE, [span('S01-1', '저장</button>'), span('S01-2', '삭제</button>')]), []);
  const css = set('S01-3', [edit('.chip { color: green; }', '\n#list span { color: teal; }', 'insert-after', 'css')]);
  assert.ok(sharedIdentifiers(BASE, [span('S01-1', '저장</button>'), css]).some((c) => c.token === 'span' && c.writer === 'S01-1' && c.reader === 'S01-3'));
  const part = set('S01-4', [edit('btn" id="save"', 'btn chip" id="save"')]), style = set('S01-5', [edit('.chip { color: green; }', '\n.btn.chip { color: teal; }', 'insert-after', 'css')]);
  assert.ok(sharedIdentifiers(BASE, [part, style]).some((c) => c.token === 'chip' && c.writer === 'S01-4' && c.reader === 'S01-5'));
});

test('shared identifiers: the base page reads a tag in a selector, not in other text', () => {
  const reads = (call) => { const base = BASE.replace('draw();\n<', `draw();\n${call};\n<`); return sharedIdentifiers(base, [set('S01-1', [edit('저장</button>', '저장</button><span>새 글</span>')], { baseSha256: sha256(base) })]).map((c) => c.token); };
  assert.deepEqual(reads("document.querySelector('p > span')"), ['span']);
  assert.deepEqual(reads("text.includes('span')"), []);
  for (const call of ["document.getElementsByTagName('span')", "text.replace(/<span[^>]*>/g, '')", 'text.replace(/<\\/span>/, 1)', "text.split('<span>')", "const PART = 'p span'; $(PART, '#list span')", "if (el.tagName === 'SPAN') go()"]) assert.deepEqual(reads(call), ['span'], call);
  for (const call of ["text.split('<spanner>')", "const PART = '.span'"]) assert.deepEqual(reads(call), [], call);
});

test('shared identifiers: the base page reads a class in a comparison or through a named selector', () => {
  const reads = (call) => { const base = BASE.replace('draw();\n<', `draw();\n${call};\n<`); return sharedIdentifiers(base, [set('S01-1', [edit('id="list"', 'id="list" class="memo"')], { baseSha256: sha256(base) })]).map((c) => c.token); };
  assert.ok(reads("if (el.className === 'memo') go()").includes('memo'));
  assert.ok(reads("const MEMO = '.memo'; document.querySelector(MEMO)").includes('memo'));
  assert.ok(!reads("const MEMO = 'memo 는 글'").includes('memo'));
});

test('shared identifiers: a value such as true in an attribute selector is no name, a tag beside it is one', () => {
  const css = (id, rule) => set(id, [edit('.chip { color: green; }', `\n${rule}`, 'insert-after', 'css')]);
  const found = (a, b) => sharedIdentifiers(BASE, [css('S01-1', a), css('S01-2', b)]).filter((c) => c.reader !== 'base').map((c) => c.token);
  for (const value of ['true', 'false', '3', '']) assert.deepEqual(found(`[aria-pressed="${value}"] { color: teal; }`, `[aria-invalid="${value}"] { color: red; }`), [], value);
  assert.deepEqual([...new Set(found('input[aria-pressed="true"] { color: teal; }', 'input[aria-invalid="true"] { color: red; }'))], ['input']);
});

test('shared identifiers: a class name put together with a variable matches by its first part', () => {
  const js = (id, text) => set(id, [edit('draw();\n<', `draw();\n${text}\n<`, 'replace', 'logic')]);
  const css = (id, rule) => set(id, [edit('.chip { color: green; }', `\n${rule}`, 'insert-after', 'css')]);
  const found = (...sets) => sharedIdentifiers(BASE, sets).filter((c) => c.writer === 'S01-1' && c.reader === 'S01-2').map((c) => c.token);
  for (const text of ['el.className = `tag tag-${k}`;', "el.className = 'tag-' + k;", 'el.classList.add(`tag-${name(k)}`);', 'el.innerHTML = `<i class="tag-${k}">${k}</i>`;', "el.innerHTML = '<i class=\"tag-' + k + '\">글</i>';"]) {
    assert.deepEqual(found(js('S01-1', text), css('S01-2', '.tag-done { color: teal; }')), ['tag-'], text);
    assert.deepEqual(found(js('S01-1', text), css('S01-2', '.tagline { color: teal; }')), [], text);
  }
  for (const text of ['document.querySelector(`.tag-${k}`);', "document.querySelector('.tag-' + k);"]) assert.deepEqual(found(css('S01-1', '.tag-done { color: teal; }'), js('S01-2', text)), ['tag-done'], text);
  assert.deepEqual(found(css('S01-1', '.tag-done { color: teal; }'), js('S01-2', "document.querySelector('.tag-late');")), []);
});

test('shared identifiers: supplement records are read too', () => {
  const late = record(1, 'state-work', [edit('draw();\n<', "draw();\ndocument.querySelector('.memo');\n<", 'replace', 'logic')], { item: 'S02-1' });
  const adds = set('S01-1', [edit('id="list"', 'id="list" class="memo"')]);
  assert.ok(sharedIdentifiers(BASE, [adds], [late]).some((c) => c.token === 'memo' && c.writer === 'S01-1' && c.reader === 'S02-1'));
  assert.deepEqual(sharedIdentifiers(BASE, [adds], [{ ...late, active: false }]).filter((c) => c.reader === 'S02-1'), []);
});

test('records: two classes in the order of their numbers', () => {
  const e = [edit('a', 'b')];
  assert.deepEqual(orderRecords([record(3, 'repair', e), record(1, 'combo', e), record(2, 'document', e)]).map((r) => r.seq), [1, 2, 3]);
  assert.throws(() => orderRecords([record(1, 'width', e), record(2, 'user-instruction', e)]), code('record'), 'approval after quality');
  assert.throws(() => orderRecords([record(1, 'combo', e), record(1, 'conflict', e)]), code('record'), 'same number');
  assert.throws(() => orderRecords([record(1, 'taste', e)]), code('record'), 'unknown reason');
  assert.throws(() => orderRecords([{ ...record(1, 'user-instruction', e), active: false }]), code('record'), 'an approval record taken out');
  assert.equal(orderRecords([{ ...record(1, 'accessibility', e), active: false }]).length, 1);
});

test('records: each finds its place in the page left by the earlier ones', () => {
  const first = record(1, 'user-instruction', [edit('하나', '첫째 줄')]), second = record(2, 'accessibility', [edit('첫째 줄', '첫째 줄, 강조')]);
  const done = applyRecords(BASE, [second, first]);
  assert.match(done.text, /첫째 줄, 강조/);
  assert.equal(done.records[0].beforeSha256, sha256(BASE));
  assert.equal(done.records[0].afterSha256, done.records[1].beforeSha256);
  assert.equal(done.records[1].afterSha256, sha256(done.text));
  assert.throws(() => applyRecords(BASE, [second]), code('anchor'));
  assert.throws(() => applyRecords(BASE, [record(1, 'repair', [edit('gray', 'red'), edit('color: gray', 'color: blue')])]), code('overlap'));
});

test('records: a quality record goes out with those that need it, an approval record stays', () => {
  const records = [record(1, 'combo', [edit('저장<', '보관<')]), record(2, 'width', [edit('gray;', 'gray; margin: 4px;')]), record(3, 'state-work', [edit('margin: 4px;', 'margin: 8px;')]), record(4, 'repair', [edit('삭제', '지움')])];
  const less = removeRecords(BASE, records, [2]);
  assert.deepEqual(less.removed, [2, 3]);
  assert.deepEqual(less.records.map((r) => r.active), [true, false, false, true]);
  assert.equal(less.text, BASE.replace('저장<', '보관<').replace('삭제', '지움'));
  assert.equal(less.records[3].beforeSha256, less.records[0].afterSha256, 'later hashes are calculated again');
  assert.deepEqual(records.map((r) => r.active), [true, true, true, true], 'the given records stay as they are');
  assert.deepEqual(removeRecords(BASE, records, [4]).removed, [4]);
  assert.throws(() => removeRecords(BASE, records, [1]), code('record'));
  assert.throws(() => removeRecords(BASE, records, [9]), code('record'));
  assert.throws(() => removeRecords(BASE, [...records, record(5, 'repair', [edit('없는 글', 'x')])], [2]), code('anchor'), 'a broken record is not taken for a dependent one');
});

test('records: one that would land on the same words in another place goes out too', () => {
  const page = '.a{color:red}\n.b{color:blue}\n<p>끝</p>';
  const first = record(1, 'width', [edit('.a{color:red}', '.a{color:navy}'), edit('.b{color:blue}', '.b{color:red}')]);
  const less = removeRecords(page, [first, record(2, 'repair', [edit('color:red', 'color:pink')]), record(3, 'repair', [edit('끝', '마침')])], [1]);
  assert.deepEqual([less.removed, less.text], [[1, 2], page.replace('끝', '마침')]);
  const beside = record(1, 'width', [edit('<p>', '<i>|</i>', 'insert-before')]), inserts = record(2, 'repair', [edit('<p>', '<b>', 'insert-before'), edit('<p>', '<u>', 'insert-before'), edit('<p>', '한', 'insert-after')]);
  const kept = removeRecords(page, [beside, inserts, record(3, 'repair', [edit('<b><u><p>한끝', '<b><u><p>한 줄')])], [1]);
  assert.deepEqual([kept.removed, kept.text], [[1], page.replace('<p>끝', '<b><u><p>한 줄')], 'the place stays when one neighbour does');
  const moved = [record(1, 'width', [edit('.a{', 'x{} .c{'), edit('끝', '.a{ 끝')]), record(2, 'repair', [edit('.a{', '/* */', 'insert-after')])];
  assert.deepEqual(removeRecords(page, moved, [1]).removed, [1, 2], 'an insertion too');
});

test('rebuild: the same page from the records, one changed character is found', () => {
  const base = Buffer.from(BASE), sets = [color, label], made = rebuild({ base, sets, records: [record(1, 'document', [edit('<title>메모', '<title>메모 (개선안)')], { item: 'DOC' })] });
  const run = { base, sets, records: made.records };
  assert.equal(made.sha256, sha256(made.text));
  assert.deepEqual(rebuildProblems({ ...run, modify: Buffer.from(made.text) }), []);
  assert.deepEqual(rebuildProblems({ ...run, sets: [label, color], modify: Buffer.from(made.text) }), []);
  assert.match(rebuildProblems({ ...run, modify: Buffer.from(made.text.replace('하나', '하니')) }).join(), /개선본이/);
  assert.match(rebuildProblems({ ...run, records: [{ ...made.records[0], afterSha256: sha256('y') }], modify: Buffer.from(made.text) }).join(), /해시가/);
  assert.match(rebuildProblems({ ...run, sets: [color, color], modify: Buffer.from(made.text) }).join(), /묶음 두 개/);
  assert.match(rebuildProblems({ ...run, records: [{ ...record(1, 'combo', [edit('하나', '둘')]), active: false }], modify: Buffer.from(made.text) }).join(), /뺄 수 없음/);
});

test('bytes: CRLF, a byte order mark and other text stay as they are', () => {
  const crlf = `\ufeff${BASE.replace(/\n/g, '\r\n')}`, over = set('S01-1', [edit('.row { color: gray; }\n.chip {', '.row { color: black; }\n.memo { top: 0; }\n.chip {')], { baseSha256: sha256(crlf) });
  const out = composeSets(documentText(Buffer.from(crlf)), [over]);
  assert.equal(out, crlf.replace('gray; }\r\n', 'black; }\r\n.memo { top: 0; }\r\n'));
  assert.ok(!/(?<!\r)\n/.test(out), 'no bare line feed');
  const back = set('S01-1', [edit('gray; }\r\n.chip', 'black; }\r\n.chip')]);
  assert.equal(composeSets(BASE, [back]), BASE.replace('gray', 'black'), 'a CRLF edit in an LF page');
  assert.equal(composeSets(crlf, []), crlf);
  assert.throws(() => composeSets(`${BASE}\r\n`, [{ ...over, baseSha256: sha256(`${BASE}\r\n`), edits: [edit('gray; }\r\n.chip', 'x')] }]), code('anchor'), 'mixed line ends need the exact text');
  assert.throws(() => documentText(Buffer.from([0x3c, 0xb0, 0xa1])), /UTF-8/);
});

test('script end: the escaped text is kept and inserted, a raw one or a new script is refused', () => {
  const beside = set('S01-1', [edit('글자일 뿐', "글자임 $& $1 <\\/script>")]);
  assert.equal(composeSets(BASE, [beside]), BASE.split('글자일 뿐').join("글자임 $& $1 <\\/script>"));
  assert.throws(() => composeSets(BASE, [set('S01-1', [edit('글자일 뿐', '글자임 </script>')])]), code('script'));
  assert.throws(() => composeSets(BASE, [set('S01-1', [edit('<ul id="list">', '<script>draw()</script>', 'insert-before')])]), code('script'));
  assert.throws(() => applyRecords(BASE, [record(1, 'repair', [edit('하나', '</script>')])]), code('script'));
});

test('shared identifiers: those without a verdict are asked for, but not those of the document title', () => {
  const renames = set('S01-1', [edit('<li class="row">', '<li class="line">', 'replace', 'template')]), sets = [renames, label], records = [record(1, 'document', [edit('<title>메모', '<title class="row">메모')], { item: 'DOC' })];
  const all = sharedIdentifiers(BASE, sets, records), open = unjudgedIdentifiers(BASE, sets, records, []);
  assert.ok(all.some((c) => [c.writer, c.reader].includes('DOC')) && open.length > 0 && open.every((c) => ![c.writer, c.reader].includes('DOC')));
  assert.deepEqual(unjudgedIdentifiers(BASE, sets, records, [{ candidates: open.slice(1) }]), open.slice(0, 1));
});

test('records: one of the document may change its title only', () => {
  const problems = (...edits) => recordProblems({ base: BASE, sets: [color], records: [record(1, 'document', edits, { item: 'DOC' })] });
  const name = edit('<title>메모', '<title>메모 (개선안)');
  assert.deepEqual(problems(name), []);
  assert.deepEqual(problems(name, edit('\ndraw();', "\ndraw();\ndocument.title += ' (개선안)';", 'replace', 'logic')), []);
  for (const other of [edit('>저장<', '>보관<'), edit('.chip { color: green; }', '.chip { color: red; }', 'replace', 'css'), edit("'<li class=\"row\">하나", "'<li class=\"row\">둘", 'replace', 'logic')]) assert.deepEqual(problems(name, other), ['문서 제목이 아닌 것을 바꾼 기록: 1. 이유 코드 document 는 <title> 과 document.title 만 바꿈']);
  assert.deepEqual(recordProblems({ base: BASE, sets: [], records: [record(1, 'combo', [edit('>저장<', '>보관<')])] }), []);
});

test('records: a quality record may not bring in what a refused item would have changed', () => {
  const refused = set('S02-1', [edit('.chip { color: green; }', '.chip { color: red; }\n@media (width < 600px) { .chip { gap: 4px; } }', 'replace', 'css'), edit('id="drop">삭제<', 'id="drop">비우기<'), edit('</ul>', '</ul><p class="hint" data-mx="add" data-mx-item="S02-1">지우면 되돌릴 수 없음</p>')]);
  const problems = (edits, more = {}) => recordProblems({ base: BASE, sets: [color], refused: [refused], records: [record(1, 'state-work', edits, more)] });
  const css = (text) => edit('.row { color: black; }', `.row { color: black; }\n${text}`, 'replace', 'css');
  const told = (...edits) => problems(edits).map((l) => l.replace('거절하거나 보류한 항목의 변경을 품질 보완으로 넣음: 보완 기록 1, ', ''));
  assert.deepEqual(told(css('.chip { color:red }')), ['S02-1. .chip { color: red }']);
  assert.deepEqual(told(css('@media (width < 600px) { .chip, .row { gap: 4px } }')), ['S02-1. @media (width < 600px) .chip { gap: 4px }']);
  assert.deepEqual(told(edit('id="drop">삭제<', 'id="drop">비우기<')), ['S02-1. 비우기']);
  assert.deepEqual(told(edit('</ul>', '</ul><small data-mx="add" data-mx-item="S01-1">지우면 되돌릴 수 없음</small>')), ['S02-1. 지우면 되돌릴 수 없음'], 'the same words in another element');
  // what only looks alike
  assert.deepEqual(told(css('.row { gap: 4px; }')), [], 'the same value on another element');
  assert.deepEqual(told(css('.chip { color: blue; }')), []);
  assert.deepEqual(told(edit('id="save">저장<', 'id="save">비우기<')), [], 'a short word somewhere else');
  assert.deepEqual(told(edit('</ul>', '</ul><p class="hint" data-mx="add" data-mx-item="S01-1">세 줄까지 보임</p>')), []);
  // an approval record is what the user asked for, and what the approved page has already is no trace of the refused item
  assert.deepEqual(problems([css('.chip { color: red; }')], { reason: 'user-instruction' }), []);
  const asked = record(1, 'user-instruction', [css('.chip { color: red; }')]), again = (reason) => record(2, reason, [edit('.chip { color: red; }', '.chip { color: red; }\n.chip { color: red; }', 'replace', 'css')]);
  assert.deepEqual(recordProblems({ base: BASE, sets: [color], refused: [refused], records: [asked, again('repair')] }), []);
  // one that stands on another item is read with it
  const later = set('S02-2', [edit('id="drop">비우기<', 'id="drop">모두 비우기<')], { requires: ['S02-1'] });
  assert.deepEqual(recordProblems({ base: BASE, sets: [], refused: [later], pool: [refused, later], records: [record(1, 'repair', [edit('id="drop">삭제<', 'id="drop" title="모두 비우기">삭제<')])] }), ['거절하거나 보류한 항목의 변경을 품질 보완으로 넣음: 보완 기록 1, S02-2. 모두 비우기']);
});
