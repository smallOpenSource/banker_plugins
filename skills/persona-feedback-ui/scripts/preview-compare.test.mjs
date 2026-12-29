// The comparison of two measured pages, without a browser. The pages are small trees written here, so each test says
// what changed and what may be called a cause.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { reviews } from './lib/compare.mjs';
import { review } from './lib/preview.mjs';
import { readJson, writeJson } from './lib/run-state.mjs';
import { removeTree } from './remove-tree.mjs';
import { afterRemoval, compareElements, entryVerdict, interactions, itemElements, judge, pairNodes, readPages, refusal, removable, residualPixels, sideEffects } from './lib/preview-compare.mjs';
import { DRAW_PROPS, LAYOUT_PROPS, STYLE_PROPS, validate } from './lib/schema.mjs';

const PLAIN = Object.fromEntries(STYLE_PROPS.map((p) => [p, ''])), ATTRS = { placeholder: null, 'aria-label': null, title: null, alt: null, value: null, checked: null, selected: null, 'aria-expanded': null, 'aria-pressed': null };
const LOOK = { ...PLAIN, color: 'rgb(0, 0, 0)', borderColor: 'rgb(0, 0, 0)', outline: 'rgb(0, 0, 0) none 0px', display: 'block', position: 'static', gap: 'normal', padding: '0px', borderWidth: '0px', margin: '0px', transform: 'none', backgroundImage: 'none', boxShadow: 'none', outlineOffset: '0px', borderRadius: '0px', fontSize: '14px' };
/** One element: el('p.note', [x, y, w, h], { text, id, item, style, before, ... }, children). Colors are inherited by hand. */
const el = (name, [x, y, w, h], more = {}, kids = []) => ({ name, rect: { x, y, w, h }, more, kids });
/** An elements document of one place from a tree of el(). */
function page(root, { screen = 'S01', state = 'a', probe = null } = {}, docInto = { schemaVersion: 1, source: { set: 'current', sha256: 'a'.repeat(64) }, items: [], styles: [], unstable: [] }) {
  const put = (style) => docInto.styles.push({ ...LOOK, ...style }) - 1;
  const add = (n, parent, selector) => {
    const [tag, ...classes] = n.name.split('.'), { id = null, item = null, text = '', style = {}, before = null, after = null, attrs = {}, visible = true, graphic = null } = n.more, at = docInto.items.length;
    const pseudo = (p) => p && { content: p.content, w: p.w ?? 0, h: p.h ?? 0, style: put(p.style) };
    docInto.items.push({ screen, state, probe, selector, item, text, role: null, dom: { id, tag, classes, parent }, attrs: { ...ATTRS, ...attrs }, style: put(style), before: pseudo(before), after: pseudo(after), graphic, rect: n.rect, visible, contrast: null });
    n.kids.forEach((k, i) => add(k, at, k.more.id ? `#${k.more.id}` : `${selector} > ${k.name.split('.')[0]}:nth-of-type(${n.kids.slice(0, i + 1).filter((o) => o.name.split('.')[0] === k.name.split('.')[0]).length})`));
  };
  add(root, null, 'html');
  return docInto;
}
const body = (kids, h = 400, style = {}) => el('html', [0, 0, 400, h], {}, [el('body', [0, 0, 400, h], { style }, kids)]);
const compare = (a, b, pair = 'approved-final', prefer) => compareElements(page(a), page(b), { pair, prefer });
const brief = (list) => list.map((d) => `${d.selector} ${d.property}${d.root === d ? '' : ` <- ${d.root.selector} ${d.root.property}`}`);
const roots = (r) => brief(r.differences.filter((d) => d.root === d));

test('the trees of this file follow the contract', () => {
  assert.deepEqual(validate('elements', page(body([el('p', [0, 0, 1, 1], { text: 'x', before: { content: '"a"' } })]))), []);
});

// ---------- which element is which ----------

test('elements are paired by id, mark, then tag, class and text, so one new element does not shift the rest', () => {
  const row = (t, y, more) => el('div.row', [0, y, 400, 20], more, [el('span', [0, y, 50, 20], { text: t })]);
  const [a] = readPages(page(body([row('가', 0), row('나', 20), row('다', 40)]))).values(), [b] = readPages(page(body([row('새', 0), row('가', 20), row('나', 40), row('다', 60)]))).values();
  const to = pairNodes(a, b), named = [...to].filter(([x]) => x.e.text).map(([x, y]) => `${x.e.text}${y.e.text}`);
  assert.deepEqual(named, ['가가', '나나', '다다']);
  const changed = compare(body([el('button.b', [0, 0, 50, 20], { text: '저장' }), el('button.b', [60, 0, 50, 20], { text: '취소' })]), body([el('button.b', [0, 0, 50, 20], { text: '보내기' }), el('button.b', [60, 0, 50, 20], { text: '취소' })]));
  assert.deepEqual(brief(changed.differences), ['html > body:nth-of-type(1) > button:nth-of-type(1) text']);
  // an id wins over the place and the text
  const swapped = compare(body([el('p', [0, 0, 9, 9], { id: 'a', text: '하나' }), el('p', [0, 20, 9, 9], { id: 'b', text: '둘' })]), body([el('p', [0, 0, 9, 9], { id: 'a', text: '둘' }), el('p', [0, 20, 9, 9], { id: 'b', text: '하나' })]));
  assert.deepEqual(brief(swapped.differences), ['#a text', '#b text']);
});

test('a new and a lost element are one difference each, without their children', () => {
  const chip = el('span.chip', [0, 0, 40, 20], { item: 'S01-1' }, [el('b', [0, 0, 9, 9], { text: '새' })]), p = el('p', [0, 50, 40, 20], { id: 'p', text: '글' });
  assert.deepEqual(roots(compare(body([p]), body([p, chip]))), ['html > body:nth-of-type(1) > span:nth-of-type(1) exists']);
  const lost = compare(body([p, chip]), body([p])).differences;
  assert.deepEqual(lost.map((d) => [d.property, d.before, d.after]), [['exists', 'true', 'false']]);
  const hidden = compare(body([p]), body([el('p', p.rect ? [0, 50, 40, 20] : [], { id: 'p', text: '글', visible: false })])).differences;
  assert.deepEqual(hidden.map((d) => [d.selector, d.property, d.after]), [['#p', 'exists', 'false']]);
  // text that only a screen reader gets still counts
  const note = el('p', [0, 0, 1, 1], { id: 'n', text: '안내', visible: false });
  assert.deepEqual(roots(compare(body([note]), body([el('p', [0, 0, 1, 1], { id: 'n', text: '다른 안내', visible: false })]))), ['#n text']);
});

// ---------- properties and limits ----------

test('every drawn property and every layout property is compared, also on ::before and ::after', () => {
  const one = (style, pseudo) => body([el('p', [0, 0, 40, 20], { id: 'p', style, before: pseudo && { content: '"-"', w: 4, h: 4, style: pseudo } })]);
  for (const p of STYLE_PROPS.filter((x) => x !== 'order')) {
    const found = compare(one({ [p]: '1px' }), one({ [p]: '2px' })).differences;
    assert.deepEqual(brief(found), [`#p ${p}`], p);
    assert.deepEqual(brief(compare(one({}, { [p]: '1px' }), one({}, { [p]: '2px' })).differences), [`#p ::before.${p}`], p);
    assert.deepEqual(brief(compare(one({ [p]: '1px' }), one({ [p]: '2px' }), 'preview-approved').differences), DRAW_PROPS.includes(p) ? [`#p ${p}`] : [], p);
  }
  assert.ok(LAYOUT_PROPS.includes('margin'));
  const more = (o) => body([el('p', [0, 0, 40, 20], { id: 'p', ...o })]);
  assert.deepEqual(brief(compare(more({ graphic: 'a' }), more({ graphic: 'b' })).differences), ['#p graphic']);
  assert.deepEqual(brief(compare(more({}), more({ before: { content: '"!"' } })).differences), ['#p ::before.content']);
  assert.deepEqual(brief(compare(more({ after: { content: '"!"', w: 4 } }), more({ after: { content: '"!"', w: 9 } })).differences), ['#p ::after.w']);
  assert.deepEqual(brief(compare(more({ attrs: { 'aria-pressed': 'true' } }), more({ attrs: { 'aria-pressed': 'false' } })).differences), ['#p text']);
  assert.deepEqual(brief(compare(more({ text: '글', style: { color: 'rgb(1, 1, 1)' } }), more({ text: '글', style: { color: 'rgb(1, 1, 1)' } })).differences), []);
});

test('the first pair forgives 4 px or 5 percent and does not judge positions, the second forgives half a pixel', () => {
  const box = (x, w) => body([el('p', [x, 0, w, 20], { id: 'p' })]);
  const count = (a, b, pair) => compare(a, b, pair).differences.length;
  assert.deepEqual([count(box(0, 40), box(0, 44), 'preview-approved'), count(box(0, 200), box(0, 210), 'preview-approved')], [0, 0]);
  assert.deepEqual([count(box(0, 40), box(0, 44.5), 'preview-approved'), count(box(0, 200), box(0, 211), 'preview-approved')], [1, 1]);
  assert.deepEqual([count(box(0, 40), box(300, 40), 'preview-approved'), count(box(0, 40), box(0, 40.5), 'approved-final'), count(box(0, 40), box(0.5, 40), 'approved-final')], [0, 0, 0]);
  assert.deepEqual([count(box(0, 200), box(0, 200.6), 'approved-final'), count(box(0, 40), box(3, 40), 'approved-final')], [1, 1]);
});

test('a transform in percent follows the size of its element, any other change of it is a difference', () => {
  const toast = (w, tx) => body([el('p', [0, 0, w, 20], { id: 't', style: { position: 'fixed', transform: `matrix(1, 0, 0, 1, ${tx}, 0)` } })]);
  assert.deepEqual(brief(compare(toast(100, -50), toast(102, -51), 'preview-approved').differences), []);
  assert.deepEqual(brief(compare(toast(100, -50), toast(100, -20), 'preview-approved').differences), ['#t transform']);
});

test('two buttons of one size that change places are a change of order, a shift of both is not', () => {
  const pair = (x1, x2) => body([el('button', [x1, 0, 50, 20], { id: 'a', text: '저장' }), el('button', [x2, 0, 50, 20], { id: 'b', text: '취소' })]);
  assert.deepEqual(compare(pair(0, 60), pair(60, 0), 'preview-approved').differences.map((d) => [d.property, d.before, d.after]), [['order', '1번째', '2번째']]);
  assert.deepEqual(compare(pair(0, 60), pair(100, 160), 'preview-approved').differences, []);
  const lines = (y1, y2) => body([el('p', [0, y1, 50, 20], { id: 'a' }), el('p', [0, y2, 50, 20], { id: 'b' }), el('p', [0, 60, 50, 20], { id: 'c' })]);
  assert.deepEqual(brief(compare(lines(0, 30), lines(30, 0), 'preview-approved').differences), ['#a order']);
  const moved = compare(body([el('div', [0, 0, 90, 20], { id: 'x' }, [el('b', [0, 0, 9, 9], { text: '옮김' })]), el('div', [0, 30, 90, 20], { id: 'y' })]), body([el('div', [0, 0, 90, 20], { id: 'x' }), el('div', [0, 30, 90, 20], { id: 'y' }, [el('b', [0, 30, 9, 9], { text: '옮김' })])]), 'preview-approved');
  assert.deepEqual(brief(moved.differences), ['#x > b:nth-of-type(1) order']);
});

// ---------- causes ----------

test('inherited values and colors that follow the text color belong to their cause', () => {
  const tree = (c, own = c) => body([el('p', [0, 0, 40, 20], { id: 'p', text: '글', style: { color: c, borderColor: c, outline: `${c} none 0px` } }, [el('b', [0, 0, 9, 9], { id: 'b', style: { color: own, borderColor: own, outline: `${own} none 0px` } })])]);
  const found = brief(compare(tree('rgb(0, 0, 0)'), tree('rgb(9, 9, 9)')).differences);
  assert.deepEqual(found, ['#p color', '#p borderColor <- #p color', '#p outline <- #p color', '#b color <- #p color', '#b borderColor <- #p color', '#b outline <- #p color']);
  // the same property with other values stands alone, and so does a border color that goes its own way
  const other = brief(compare(tree('rgb(0, 0, 0)', 'rgb(1, 1, 1)'), tree('rgb(9, 9, 9)', 'rgb(5, 5, 5)')).differences);
  assert.ok(other.includes('#b color'));
  const border = (c, b) => body([el('p', [0, 0, 40, 20], { id: 'p', style: { color: c, borderColor: b } })]);
  assert.deepEqual(brief(compare(border('rgb(0, 0, 0)', 'rgb(0, 0, 0)'), border('rgb(9, 9, 9)', 'rgb(200, 0, 0)')).differences), ['#p color', '#p borderColor']);
  // a value that is not inherited does not follow a parent with the same change
  const pad = (v) => body([el('p', [0, 0, 40, 20], { id: 'p', style: { padding: v } }, [el('b', [0, 0, 9, 9], { id: 'b', style: { padding: v } })])]);
  assert.deepEqual(brief(compare(pad('4px'), pad('6px')).differences), ['#p padding', '#b padding']);
});

const list = (add, more = {}) => {
  const y = 20 + add;
  return body([el('div', [0, 0, 400, 60 + add], { id: 'list' }, [el('p', [0, 0, 400, 20 + add], { id: 'one', style: { padding: `${add / 2}px 0px` } }), el('p', [more.x ?? 0, y, 400, 20], { id: 'two', style: more.two }), el('p', [0, y + 20 + (more.gap ?? 0), 400, 20], { id: 'three' })])], 400);
};
test('a declared padding explains its own height, the parent and what it pushes, and the shift is recorded', () => {
  const r = compare(list(0), list(20));
  assert.deepEqual(brief(r.differences), ['#list h <- #one padding', '#one padding', '#one h <- #one padding', '#two y <- #one padding', '#three y <- #one padding']);
  assert.deepEqual(r.derivedShifts, [{ screen: 'S01', state: 'a', probe: null, cause: { selector: '#one', property: 'padding' }, maxPx: 20 }]);
});

test('plan 22.2: a small declared change does not hide a move that it cannot cause', () => {
  // the reproduced case: 2 px of padding and an undeclared margin of 300 px on the neighbour
  const margin = compare(list(0), list(2, { x: 300, two: { margin: '0px 0px 0px 300px' } }));
  assert.deepEqual(roots(margin), ['#one padding', '#two margin', '#two x', '#two y']);
  // no property tells of this one, only its size: 40 px cannot follow from 2 px
  assert.deepEqual(roots(compare(list(0), list(2, { gap: 40 }))), ['#one padding', '#three y']);
  // a layout property of the parent makes the moves inside it causes of their own
  const inside = (gap, x) => body([el('div', [0, 0, 400, 20], { id: 'bar', style: { display: 'flex', gap } }, [el('b', [0, 0, 50, 20], { id: 'l' }), el('b', [x, 0, 50, 20], { id: 'r' })])]);
  assert.deepEqual(roots(compare(inside('4px', 54), inside('24px', 74))), ['#bar gap', '#r x']);
});

test('a move without a cause is a cause of its own, and an order change is never derived', () => {
  const p = (x) => body([el('p', [x, 0, 40, 20], { id: 'p' }), el('p', [0, 30, 40, 20], { id: 'q' })]);
  assert.deepEqual(roots(compare(p(0), p(3))), ['#p x']);
  const pair = (x1, x2, w) => body([el('b', [x1, 0, 50, 20], { id: 'a' }), el('b', [x2, 0, w, 20], { id: 'b', style: { padding: `${w - 50}px` } })]);
  const both = roots(compare(pair(0, 60, 50), pair(70, 0, 60)));
  assert.ok(both.includes('#a order') && both.includes('#a x') && both.includes('#b x'), both.join());
});

test('sizes: a longer text, a removed neighbour, a parent that grows, and a width nobody explains', () => {
  const text = (t, w) => body([el('div', [0, 0, 300, 20], { id: 'bar', style: { display: 'flex' } }, [el('b', [0, 0, w, 20], { id: 'l', text: t }), el('i', [w, 0, 50, 20], { id: 'r' })])]);
  assert.deepEqual(brief(compare(text('가', 20), text('가나다', 60)).differences), ['#l text', '#l w <- #l text', '#r x <- #l text']);
  const gone = (has) => body([el('div', [0, 0, 400, has ? 60 : 30], { id: 'd' }, [...(has ? [el('p', [0, 0, 400, 30], { id: 'x' })] : []), el('p', [0, has ? 30 : 0, 400, 30], { id: 'y' })])]);
  assert.deepEqual(brief(compare(gone(true), gone(false)).differences), ['#d h <- #x exists', '#x exists', '#y y <- #x exists']);
  const wide = (w) => body([el('div', [0, 0, w, 20], { id: 'd' }, [el('p', [0, 0, w, 20], { id: 'c' })])]);
  assert.deepEqual(brief(compare(wide(300), wide(200)).differences), ['#d w', '#c w <- #d w']);
  assert.deepEqual(brief(compare(wide(300), wide(200), 'approved-final', (d) => d.selector === '#c').differences), ['#d w <- #c w', '#c w']); // the declared one goes first
  const paint = (c, w) => body([el('p', [0, 0, w, 20], { id: 'p', style: { backgroundColor: c } })]);
  assert.deepEqual(roots(compare(paint('red', 40), paint('blue', 60))), ['#p backgroundColor', '#p w']);
});

test('html and body are compared, so a new space around the page has a cause', () => {
  const p = (m) => el('html', [0, 0, 400, 400], {}, [el('body', [0, 0, 400, 400], { style: { padding: `${m}px` } }, [el('p', [m, m, 100, 20], { id: 'p' })])]);
  assert.deepEqual(brief(compare(p(0), p(16)).differences), ['html > body:nth-of-type(1) padding', '#p x <- html > body:nth-of-type(1) padding', '#p y <- html > body:nth-of-type(1) padding']);
});

test('a place that only one page has is skipped and named', () => {
  const both = page(body([]), { state: 'b' }, page(body([])));
  assert.deepEqual(compareElements(page(body([])), both, { pair: 'approved-final' }).skipped.map((s) => [s.state, s.probe]), [['b', null]]);
});

// ---------- candidates of a set of changes ----------

const ITEM = { id: 'S01-1', selectors: ['#save'] };
const save = (style, kids = [], more = {}) => el('button', [0, 0, 80, 20], { id: 'save', text: '저장', style, ...more }, kids);
test('the elements an item means: its marks, and what its selectors named before, followed to where that is now', () => {
  const [close, open] = [{ text: '닫기' }, { text: '열기' }], at = (list) => list.map((n) => `${n.e.selector} ${n.e.text}`), nodesOf = (root) => readPages(page(root)).get('S01:a');
  const was = nodesOf(body([el('div.top', [0, 0, 400, 40], {}, [el('button.x', [0, 0, 60, 20], close), el('button.x', [80, 0, 60, 20], open)]), el('div.end', [0, 300, 400, 40])]));
  const now = nodesOf(body([el('div.top', [0, 0, 400, 40], {}, [el('button.x', [0, 0, 60, 20], open), el('i', [80, 0, 9, 9], { item: 'S01-1', text: '새' }, [el('b', [80, 0, 5, 5], { item: 'S01-1' })])]), el('div.end', [0, 300, 400, 40], {}, [el('button.x', [0, 300, 60, 20], close)])]));
  const item = { id: 'S01-1', selectors: ['html > body:nth-of-type(1) > div:nth-of-type(1) > button:nth-of-type(1)'] }, mark = 'html > body:nth-of-type(1) > div:nth-of-type(1) > i:nth-of-type(1) 새';
  assert.deepEqual(at(itemElements(item, was)), [`${item.selectors[0]} 닫기`]);
  assert.deepEqual(at(itemElements(item, now, was)), [mark, 'html > body:nth-of-type(1) > div:nth-of-type(2) > button:nth-of-type(1) 닫기'], 'the mark once, and the moved button');
  assert.deepEqual(at(itemElements(item, now)), [mark, `${item.selectors[0]} 열기`], 'without the page before, the selector as it is');
});

test('interaction: an item looks different in the set than alone, on its element or inside its mark', () => {
  const chip = (text) => el('span', [10, 0, 20, 10], { item: 'S01-1' }, [el('b', [10, 0, 9, 9], { text })]), other = (c) => el('p', [0, 50, 9, 9], { id: 'p', text: '글', style: { color: c } });
  const run = (single, combined) => brief(interactions({ item: ITEM, single: page(single), combined: page(combined) }));
  assert.deepEqual(run(body([save({ color: 'red' }), other('red')]), body([save({ color: 'red' }), other('blue')])), []); // another item, another element
  assert.deepEqual(run(body([save({ outline: 'red solid 2px' })]), body([save({ outline: 'red none 0px' })])), ['#save outline']);
  assert.deepEqual(run(body([save({}, [chip('새')])]), body([save({})])), ['#save > span:nth-of-type(1) exists']);
  assert.deepEqual(run(body([save({}, [chip('새')])]), body([save({}, [chip('옛')])])), ['#save > span:nth-of-type(1) > b:nth-of-type(1) text']);
  assert.deepEqual(run(body([save({})]), body([el('p', [0, 0, 400, 100], { id: 'top' }), el('button', [0, 100, 80, 20], { id: 'save', text: '저장', style: {} })])), []); // only pushed down
});

test('interaction: what another item did to the parent reaches the elements of this item', () => {
  const white = 'rgb(255, 255, 255)', chip = (c, more = {}) => el('span.chip', [10, 10, 30, 15], { item: 'S01-1', text: '새', style: { color: c, borderColor: c, outline: `${c} none 0px`, backgroundColor: white }, ...more });
  const panel = (kids, { w = 400, style = {}, visible = true } = {}) => el('div', [0, 0, w, 100], { id: 'panel', style, visible }, kids);
  const run = (single, combined) => brief(interactions({ item: ITEM, single: page(body(single)), combined: page(body(combined)) }));
  const black = 'rgb(0, 0, 0)', alone = [panel([save({}), chip(black)])];
  // hidden and removed: one entry for each element that this item can be seen by
  assert.deepEqual(run(alone, [panel([save({}, [], { visible: false }), chip(black, { visible: false })], { visible: false })]), ['#save exists', '#panel > span:nth-of-type(1) exists']);
  assert.deepEqual(run(alone, []), ['#save exists', '#panel > span:nth-of-type(1) exists']);
  assert.deepEqual(run([panel([save({}, [chip(black)])])], []), ['#save exists'], 'not again for what stands inside it');
  assert.deepEqual(run([panel([save({}, [], { visible: false })], { visible: false })], []), [], 'it was not to be seen alone either');
  // white text on the white chip; its border and outline follow the text and are not named again
  const inherited = interactions({ item: ITEM, single: page(body(alone)), combined: page(body([panel([save({}), chip(white)], { style: { color: white } })])) });
  assert.deepEqual(inherited.map((d) => [d.selector, d.property, d.after]), [['#panel > span:nth-of-type(1)', 'color', white]]);
  assert.equal(inherited[0].root.selector, '#panel');
  // the width of the parent
  const sized = (w) => [panel([el('button', [0, 0, w, 20], { id: 'save', text: '저장' })], { w })];
  assert.deepEqual(run(sized(400), sized(100)), ['#save w <- #panel w']);
  assert.deepEqual(run(sized(400), sized(385)), [], 'inside the 5 percent');
  const pushed = (y) => [panel([el('p', [0, 0, 400, y], { id: 'top' }), el('button', [0, y, 80, 20], { id: 'save', text: '저장' })])];
  assert.deepEqual(run(pushed(20), pushed(60)), [], 'only pushed down');
  // a cause on the element itself is named, what follows from it is not
  const type = (size, w) => [panel([el('button', [0, 0, w, 20], { id: 'save', text: '저장', style: { fontSize: size } })])];
  assert.deepEqual(run(type('14px', 80), type('20px', 110)), ['#save fontSize']);
});

test('interaction: what a cause outside the item does to everything in it is one entry, on the topmost element', () => {
  const [ink, dark] = ['rgb(1, 1, 1)', 'rgb(9, 9, 9)'];
  /** A page with a text size and color of its own, and a panel of the item with six rows of two words each. */
  const site = ({ size = 14, line = size * 1.5, color = ink, w = 400, title = null, cell = () => ({}) }) => {
    const font = { fontSize: `${size}px`, lineHeight: `${line}px`, color, borderColor: color, outline: `${color} none 0px` }, row = size * 2;
    const rows = Array.from({ length: 6 }, (_, i) => el('li', [0, i * row, w, row], { style: font }, [el('b', [0, i * row, size * 5, row], { text: `이름${i}`, style: { ...font, ...cell(i) } }), el('i', [size * 5, i * row, size * 9, row], { text: `설명${i}`, style: font })]));
    return page(body([el('section', [0, 0, w, row * 7], { item: 'S01-1', style: font }, [...(title ? [el('h3', [0, 0, w, row], { id: 'title', text: '요약', style: { ...font, fontSize: title } })] : []), ...rows])], 900, font));
  };
  const run = (a, b) => interactions({ item: ITEM, single: site(a), combined: site(b) }).map((d) => `${d.selector.split(' > ').slice(2).join(' > ') || d.selector} ${d.property}`), panel = 'section:nth-of-type(1)';
  assert.deepEqual(run({}, { size: 16, color: dark }), [`${panel} color`, `${panel} fontSize`]);
  assert.deepEqual(run({}, { size: 16, line: 16 }), [`${panel} fontSize`, `${panel} lineHeight`], 'the line height went its own way');
  assert.deepEqual(run({}, { line: 40 }), [`${panel} lineHeight`]);
  assert.deepEqual(run({}, { w: 200 }), [`${panel} w`], 'only its size changed');
  assert.deepEqual(run({ title: '20px' }, { size: 16, title: '30px' }), [`${panel} fontSize`, '#title fontSize'], 'an element with a size of its own');
  // The same color on another background may not be readable, which the entry of the panel does not tell.
  const white = (i) => (i < 4 ? { backgroundColor: 'rgb(255, 255, 255)' } : { backgroundColor: 'rgba(0, 0, 0, 0)' });
  assert.deepEqual(run({ cell: white }, { color: dark, cell: white }), [`${panel} color`, `${panel} > li:nth-of-type(1) > b:nth-of-type(1) color`]);
});

test('side effect: what no item names has changed, but not what merely moved or follows', () => {
  const line = (t, more = {}) => el('p', [0, 50, 200, 20], { id: 'line', text: t, ...more }), run = (a, b) => brief(sideEffects({ items: [ITEM], current: page(a), combined: page(b) }));
  assert.deepEqual(run(body([save({ color: 'red' }), line('안내')]), body([save({ color: 'blue' }), line('안내')])), []);
  assert.deepEqual(run(body([save({}), line('안내 자료를 담음')]), body([save({}), line('안내새 자료를 담음')])), ['#line text']);
  assert.deepEqual(run(body([line('안내')]), body([line('안내', { item: 'S01-1' })])), []);
  const moved = (y) => body([save({ padding: `${y}px` }), el('p', [0, 50 + y, 200, 20], { id: 'line', text: '안내' })]);
  assert.deepEqual(run(moved(0), moved(30)), []);
  const swap = (x1, x2) => body([el('i', [x1, 90, 9, 9], { id: 'i' }), el('b', [x2, 90, 9, 9], { id: 'j' })]);
  assert.deepEqual(run(swap(0, 20), swap(20, 0)), ['#i order']);
});

// ---------- pixels that nothing explains ----------

/** A picture of colored rectangles [x, y, w, h, value]. The checksums are left out, which png.mjs does not read. */
function png(w, h, rects) {
  const raw = Buffer.alloc((w * 3 + 1) * h, 255);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  for (const [x0, y0, rw, rh, v] of rects) for (let y = y0; y < Math.min(h, y0 + rh); y++) for (let x = x0; x < Math.min(w, x0 + rw); x++) raw.fill(v, y * (w * 3 + 1) + 1 + x * 3, y * (w * 3 + 1) + 4 + x * 3);
  const chunk = (kind, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(kind, 4, 'latin1'); data.copy(b, 8); return b; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const shot = (rects, h = 100) => ({ dpr: 1, clipCss: { x: 0, y: 0, w: 200, h }, tiles: [{ yCss: 0, hCss: h, png: png(200, h, rects) }] });
const small = (kids, h = 100) => el('html', [0, 0, 200, h], {}, [el('body', [0, 0, 200, h], {}, kids)]);
function residual(a, b, before, after, unstable) {
  const { differences, units } = compareElements(page(a), page(b), { pair: 'approved-final' });
  return residualPixels({ before, after, units: units.get('S01:a'), recorded: differences, unstable });
}
test('residual pixels: inside a recorded element they are explained, beside it they are named', () => {
  const box = (c, more = {}) => small([el('p', [20, 20, 40, 40], { id: 'p', style: { backgroundColor: c, ...more } }), el('p', [120, 20, 40, 40], { id: 'q' })]);
  const plain = [20, 20, 40, 40, 100], recolored = [20, 20, 40, 40, 0];
  assert.deepEqual(residual(box('a'), box('b'), shot([plain]), shot([recolored])).unexplained, []);
  const found = residual(box('a'), box('b'), shot([plain]), shot([recolored, [130, 30, 2, 2, 0]]));
  assert.deepEqual(found.unexplained, [{ selector: '#q', pixels: 4 }]);
  assert.equal(found.changedShare, 0.0802);
  assert.deepEqual(residual(box('a'), box('a'), shot([plain]), shot([recolored])).unexplained, [{ selector: '#p', pixels: 1600 }]); // no property tells of it
  assert.deepEqual(residual(box('a'), box('a'), shot([plain]), shot([[20, 20, 40, 40, 108]])).unexplained, []); // 8 is noise
  assert.deepEqual(residual(box('a'), box('a'), shot([plain]), shot([[20, 20, 40, 40, 109]])).unexplained.length, 1);
  // the shadow reaches 12 px outside: explained when it is recorded
  const shade = [[8, 8, 64, 64, 200], plain];
  assert.deepEqual(residual(box('a'), box('a', { boxShadow: 'rgb(0, 0, 0) 0px 4px 8px 0px' }), shot([plain]), shot(shade)).unexplained, []);
  assert.equal(residual(box('a'), box('b'), shot([plain]), shot(shade)).unexplained[0].selector, 'html > body:nth-of-type(1)');
  assert.deepEqual(residual(box('a'), box('a'), shot([plain]), shot([recolored]), [{ x: 16, y: 16, w: 48, h: 48 }]).unexplained, []); // it flickers by itself
});

test('residual pixels: of an element that only grew the new strip is explained, not its inside', () => {
  const box = (h, inside = 0) => small([el('p', [20, 20, 100, h], { id: 'p' }, [el('b', [40, 30 + inside, 10, 10], { id: 'b' })])]);
  const grown = [[20, 20, 100, 60, 100]];
  assert.deepEqual(residual(box(40), box(60), shot([[20, 20, 100, 40, 100]]), shot(grown)).unexplained, []);
  assert.deepEqual(residual(box(40), box(60), shot([[20, 20, 100, 40, 100]]), shot([...grown, [80, 30, 5, 5, 0]])).unexplained, [{ selector: '#p', pixels: 25 }]);
  assert.deepEqual(residual(box(40), box(60, 20), shot([[20, 20, 100, 40, 100], [40, 30, 10, 10, 0]]), shot([...grown, [40, 50, 10, 10, 0]])).unexplained, []); // the pushed child
  const taller = residual(small([]), small([], 140), shot([]), shot([[0, 120, 9, 9, 0]], 140));
  assert.deepEqual([taller.unexplained, taller.excludedShare > 0.25], [[], true]);
});

// ---------- verdicts ----------

const DIFF = { screen: 'S01', state: 'a', probe: null, selector: '#save', property: 'color', before: 'a', after: 'b' }, REVIEW = { accepted: true, evidence: '대비 3.1에서 4.6', reviewer: 'reviewer' };
const RECORD = { seq: 2, active: true, reason: 'accessibility', author: 'writer', intendedDiffs: [{ selector: '#save', property: 'color', states: ['S01:a'], from: 'a', to: 'b' }] };
test('each cause is allowed on its own conditions only', () => {
  const quality = { cause: { code: 'quality-record', seq: 2 }, record: RECORD, confirmed: true, review: REVIEW };
  assert.equal(refusal(DIFF, quality), '');
  for (const [more, why] of [[{ confirmed: false }, /빼도/], [{ record: { ...RECORD, intendedDiffs: [] } }, /선언하지 않은/], [{ review: null }, /검토자/], [{ review: { ...REVIEW, evidence: ' ' } }, /검토자/], [{ review: { ...REVIEW, accepted: false } }, /검토자/],
    [{ review: { ...REVIEW, reviewer: 'writer' } }, /스스로/], [{ record: { ...RECORD, active: false } }, /없음/], [{ record: { ...RECORD, reason: 'combo' } }, /없음/], [{ record: { ...RECORD, reason: 'document' } }, /문서 제목/]]) assert.match(refusal(DIFF, { ...quality, ...more }), why);
  for (const change of [{ selector: '#x' }, { property: 'fill' }, { state: 'b' }, { after: 'c' }]) assert.match(refusal({ ...DIFF, ...change }, quality), /선언하지 않은/);
  assert.equal(refusal({ ...DIFF, probe: 'S01-1-P1' }, { ...quality, record: { ...RECORD, intendedDiffs: [{ ...RECORD.intendedDiffs[0], states: ['S01-1-P1'] }] } }), '');
  assert.equal(refusal(DIFF, { cause: { code: 'other-item' }, review: REVIEW }), '');
  assert.match(refusal(DIFF, { cause: { code: 'other-item' } }), /검토자/);
  assert.match(refusal(DIFF, { cause: { code: 'unknown' }, review: REVIEW }), /좁히지 못함/);
  const rect = { x: 10, y: 10, w: 10, h: 10 };
  assert.equal(refusal(DIFF, { cause: { code: 'unstable' }, rect, unstable: [{ x: 0, y: 0, w: 32, h: 32 }] }), '');
  assert.match(refusal(DIFF, { cause: { code: 'unstable' }, rect, unstable: [{ x: 15, y: 0, w: 32, h: 32 }] }), /밖/);
});

test('judged differences follow the contract, and a derived one has the verdict of its root', () => {
  const r = compare(list(0), list(20)), record = { ...RECORD, intendedDiffs: [{ selector: '#one', property: 'padding', states: ['*'], from: '0px 0px', to: '10px 0px' }] };
  const make = (more) => judge(r.differences, { pair: 'approved-final', about: () => ({ cause: { code: 'quality-record', item: 'S01-1', seq: 2 }, record, confirmed: true, review: REVIEW, ...more }) });
  const doc = (differences, verdict) => ({ schemaVersion: 1, modifySha256: 'a'.repeat(64), approvedSetSha256: 'a'.repeat(64), entries: [{ item: 'S01-1', previewId: 'V001', verdict, differences, moved: null, probes: [], repair: { attempted: false, result: null }, reportText: '넓힘' }],
    sideEffects: [], derivedShifts: r.derivedShifts, pixelChecks: [], removedRecords: [], skipped: [] });
  assert.deepEqual([make().map((d) => d.verdict), validate('preview-compare', doc(make(), 'expected'))], [Array(5).fill('expected'), []]);
  const bad = make({ review: null });
  assert.deepEqual([bad.map((d) => d.verdict), validate('preview-compare', doc(bad, 'mismatch'))], [Array(5).fill('mismatch'), []]);
  assert.notDeepEqual(validate('preview-compare', doc(bad, 'expected')), []);
});

test('the four verdicts', () => {
  const of = (previewId, verdicts, passed = true) => entryVerdict({ previewId, differences: verdicts.map((verdict) => ({ verdict })), probes: [{ passed }] });
  assert.deepEqual([of('V001', []), of('V001', ['expected']), of('V001', ['expected', 'mismatch']), of(null, []), of(null, ['expected']), of('V001', [], false)], ['match', 'expected', 'mismatch', 'not-comparable', 'expected', 'mismatch']);
});

test('only quality records are taken out, and a page that then fails goes back to the records', () => {
  const records = [{ seq: 1, reason: 'combo', active: true }, { seq: 2, reason: 'state-work', active: true }, { seq: 3, reason: 'width', active: true }, { seq: 4, reason: 'repair', active: false }];
  const d = (seq, verdict = 'mismatch', code = 'quality-record') => ({ verdict, cause: { code, seq } });
  assert.deepEqual(removable([d(3), d(2), d(2)], records), { seqs: [2, 3], kept: false });
  assert.deepEqual(removable([d(1, 'mismatch', 'approval-record'), d(2, 'expected')], records), { seqs: [], kept: true });
  assert.deepEqual(removable([d(4)], records), { seqs: [], kept: true });
  assert.deepEqual(removable([d(null, 'mismatch', 'unknown')], records, () => [1, 2, 3]), { seqs: [2, 3], kept: false });
  assert.deepEqual([afterRemoval([]).use, afterRemoval(['S01:b 에 들어가지 못함']).use], ['without-records', 'with-records']);
});

// ---------- the answers of a reviewer, in a file that was written again ----------

const temp = (t) => { const dir = mkdtempSync(join(tmpdir(), 'pf-answers-')); t.after(() => removeTree(dir)); return dir; };
const HEX = (n) => String(n).repeat(64), CLEARED = /이 프로그램이 한 일이라 사용자에게 묻지 않고 이어 감/;
/** modify/compare-review.json: ask() puts the questions, fill() answers every row and then spoils the file. */
function comparing(t, questions) {
  const m = { runDir: temp(t), modifySha256: HEX(9) }, file = join(m.runDir, 'modify/compare-review.json');
  mkdirSync(join(m.runDir, 'modify'));
  const ask = (list = questions) => reviews(m, list), fill = (spoil) => { const doc = readJson(file); doc.candidates.forEach((c, i) => Object.assign(c, { accepted: true, evidence: `근거 ${i + 1}`, reviewer: '검토자' })); spoil(doc.candidates, doc); writeJson(file, doc); };
  ask();
  return { ask, fill, rows: () => readJson(file).candidates };
}
const QUESTION = (n, more = {}) => ({ key: HEX(n), item: 'S01-1', seq: n, author: 'writer', why: '진하게 함', selector: `#e${n}`, property: 'color', before: 'red', after: 'blue', place: 'S01:a', ...more });

test('an answer without its key stays when the rest of the row names one difference and no other', (t) => {
  const list = [QUESTION(1), QUESTION(1, { place: 'S01:b' }), QUESTION(2), QUESTION(3, { property: 'probe', before: null, after: '[]' })];
  for (const spoil of [(rows) => { for (const r of rows) delete r.key; }, (rows) => { for (const r of rows) r.key = HEX(7); }, (rows) => { for (const r of rows) for (const k of ['key', 'why', 'author', 'places']) delete r[k]; }, (rows) => { for (const r of rows) for (const k of ['selector', 'before', 'after']) delete r[k]; }]) {
    const { ask, fill, rows } = comparing(t, list);
    fill(spoil);
    const r = ask();
    assert.deepEqual([r.open, r.cleared, [...r.answers].map(([k, a]) => [k, a.evidence])], [[], '', [[HEX(1), '근거 1'], [HEX(2), '근거 2'], [HEX(3), '근거 3']]]);
    assert.deepEqual(rows().map((c) => [c.key, c.places, c.author]), [[HEX(1), ['S01:a', 'S01:b'], 'writer'], [HEX(2), ['S01:a'], 'writer'], [HEX(3), ['S01:a'], 'writer']]);
  }
});

test('an answer is not carried to a difference that changed or cannot be told, and the reason is said once', (t) => {
  const two = [QUESTION(1), QUESTION(2)], twins = [QUESTION(1), QUESTION(2, { seq: 1, selector: '#e1' })], drop = (rows) => { for (const r of rows) delete r.key; };
  const cases = [
    [two, drop, [QUESTION(1, { key: HEX(4), after: 'green' }), QUESTION(2)], [2], /비운 답 1건: S01-1 #e1 의 color\. 까닭: 지금 목록에 없는 차이의 것/],
    [two, () => {}, [QUESTION(1, { key: HEX(4), after: 'green' }), QUESTION(2)], [2], /비운 답 1건: S01-1 #e1 의 color\. 까닭: 지금 목록에 없는 차이의 것/],
    [two, (rows) => { delete rows[0].key; delete rows[0].after; }, two, [2], /비운 답 1건[^\n]*지금 목록에 없는/],
    [two, (rows) => { rows[0].key = HEX(2); }, two, [2], /비운 답 1건: S01-1 #e1 의 color\. 까닭: key 와 나머지 칸이 서로 다른 차이를 가리킴/],
    [twins, drop, twins, [], /비운 답 2건: S01-1 #e1 의 color \/ S01-1 #e1 의 color\. 까닭: key 가 맞지 않고, 나머지 칸으로는/],
    [two, (rows) => { rows.push({ ...rows[0], accepted: false }); }, two, [2], /비운 답 2건[^\n]*한 차이에 서로 다른 답이 있음/],
    [[QUESTION(1, { keyOnly: true }), QUESTION(2)], drop, [QUESTION(1, { keyOnly: true }), QUESTION(2)], [2], /비운 답 1건: S01-1 #e1 의 color\. 까닭: key 가 맞지 않고/],
  ];
  for (const [before, spoil, now, kept, why] of cases) {
    const { ask, fill, rows } = comparing(t, before);
    fill(spoil);
    const r = ask(now), again = ask(now);
    assert.deepEqual([...r.answers.keys()], kept.map(HEX), String(why));
    assert.equal(r.open.length, now.length - kept.length);
    for (const what of [why, CLEARED]) assert.match(r.cleared, what);
    assert.deepEqual([again.cleared, again.open], ['', r.open], 'said once, and still asked');
    assert.ok(rows().every((c) => !('keyOnly' in c)));
  }
  const { ask, fill } = comparing(t, two);
  fill((_, doc) => { delete doc.candidates; });
  assert.throws(() => ask(), /compare-review\.json 에 candidates 목록이 없음/);
});

/** previews/review.json of two differences, each in two places. */
const FOUND = [1, 2].map((n) => ({ key: HEX(n), like: HEX(n + 3), items: ['S01-1'], kind: 'side-effect', foundIn: { set: 'recommended', screen: 'S01', state: 'a', probe: null }, evidence: `#e${n} 의 color: red 에서 blue. 같은 차이가 다른 1곳에도 있음`, spots: ['S01:a current', 'S02:a current'], unsure: false }));
function combining(t, verdict = { verdict: 'conflict', resolution: 'remaining' }) {
  const runDir = temp(t), name = 'previews/review.json', file = join(runDir, name);
  mkdirSync(join(runDir, 'previews'));
  const look = (list = FOUND, { checked = () => true, complete = true } = {}) => review({ runDir }, name, list, { checked, complete, held: (o) => !o.items.every((id) => id === 'S01-1'), solved: 'combo-change' });
  const fill = (spoil) => { const doc = readJson(file); doc.candidates.forEach((c, i) => Object.assign(c, { ...verdict, why: `까닭 ${i + 1}` })); spoil(doc.candidates); writeJson(file, doc); };
  look();
  return { look, fill, rows: () => readJson(file).candidates };
}
const without = (...keys) => (rows) => { for (const r of rows) for (const k of keys) delete r[k]; };

test('a verdict without its key stays, and a conflict that is still there is not called solved', (t) => {
  for (const spoil of [without('key'), without('spots'), without('key', 'like', 'spots', 'gone'), (rows) => { for (const r of rows) Object.assign(r, { key: 'x', spots: [], evidence: r.evidence.replace(/\. 같은.*/, '') }); }]) {
    const { look, fill, rows } = combining(t);
    fill(spoil);
    const r = look();
    assert.deepEqual([r.open, r.cleared, r.conflicts.map((c) => [c.why, c.resolution])], [[], '', [['까닭 1', 'remaining'], ['까닭 2', 'remaining']]]);
    assert.deepEqual(rows().map((c) => [c.key, c.spots, c.gone]), FOUND.map((c) => [c.key, c.spots, false]));
  }
});

test('a conflict without key and spots that is not found again is solved only when nothing was skipped', (t) => {
  for (const [how, resolutions] of [[{ complete: true }, ['combo-change', 'combo-change']], [{ complete: false }, ['remaining', 'remaining']]]) {
    const { look, fill } = combining(t);
    fill(without('key', 'like', 'spots'));
    for (let i = 0; i < 2; i++) assert.deepEqual(look([], how).conflicts.map((c) => c.resolution), resolutions);
  }
  // two rows that nobody judged, without key and like: a verdict on one is not one on the other
  const { look, fill, rows } = combining(t, {});
  fill((list) => { without('key', 'like', 'spots')(list); Object.assign(list[0], { verdict: 'intended' }); list[1].why = ''; });
  const r = look([], { complete: false });
  assert.equal(r.open.length, 1);
  assert.match(r.open[0], /판정할 차이: side-effect S01-1 S01:a #e2 /);
  assert.deepEqual(rows().map((c) => c.verdict), ['intended', '']);
});

test('a verdict on a difference that changed, or on nothing that can be told, is taken out with the reason', (t) => {
  const changed = [{ ...FOUND[0], key: HEX(8), evidence: '#e1 의 color: red 에서 green' }, FOUND[1]];
  const cases = [[without('key'), changed, /비운 답 1건: S01-1 S01:a #e1 의 color: red 에서 blue[^\n]*까닭: 지금 목록에 없는 차이의 것/], [(rows) => { delete rows[0].key; delete rows[0].items; }, FOUND, /비운 답 1건: #e1 의[^\n]*까닭: 항목, 자리, 근거 칸이 빠져/],
    [(rows) => { delete rows[0].key; delete rows[0].foundIn; }, FOUND, /항목, 자리, 근거 칸이 빠져/], [(rows) => { rows[0].key = HEX(2); }, FOUND, /key 와 나머지 칸이 서로 다른 차이를 가리킴/]];
  for (const [spoil, now, why] of cases) {
    const { look, fill, rows } = combining(t, { verdict: 'intended', resolution: '' });
    fill(spoil);
    const r = look(now);
    assert.deepEqual([r.open.length, rows().map((c) => c.why)], [1, ['', '까닭 2']], String(why));
    for (const what of [why, CLEARED]) assert.match(r.cleared, what);
    assert.equal(look(now).cleared, '', 'said once');
  }
  const { look, fill } = combining(t);
  fill((rows) => { Object.assign(rows[0], { verdict: null, why: 3, resolution: null }); });
  assert.equal(look().open.length, 1, 'a value of another kind is no verdict and no crash');
});
