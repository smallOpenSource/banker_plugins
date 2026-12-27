// The overlay check: source changes pass, code that patches the finished screen fails, unclear cases go to review.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { COMMENT, TEXT, addsUnmarked, checkOverlay, lostIds, markKinds, maskCode, outsideTitle, rejectedTraces, scanHtml, scriptProblems } from './lib/no-overlay.mjs';
import { rebuild } from './lib/change-set.mjs';
import { sha256 } from './lib/run-state.mjs';

const page = (script, body = '<main id="view"></main>') => `<!doctype html>\n<html><head><title>메모</title></head><body>\n${body}\n<script>\n${script}\n</script>\n</body></html>\n`;
const CODE = `const view = document.getElementById('view');
const $ = (selector, root = document) => root.querySelector(selector);
const label = (text) => text.trim();
function row(note) {
  const li = document.createElement('li');
  li.textContent = note;
  return li;
}
function render() {
  view.innerHTML = \`<h1>메모</h1><ul id="list">\${notes.map((n) => \`<li>\${n}</li>\`).join('')}</ul>\`;
}
render();`;
const BASE = page(CODE);
/** Checks CODE with one text replaced. */
const change = (find, text) => { assert.ok(CODE.includes(find)); return checkOverlay(BASE, page(CODE.split(find).join(text))); };
const rules = (list) => list.map((x) => x.rule);
const passes = (r) => assert.deepEqual(r, { failures: [], review: [] });

test('an unchanged page and a change of the source text pass', () => {
  passes(checkOverlay(BASE, BASE));
  passes(change('<h1>메모</h1>', '<h1>내 메모</h1>'));
});

test('MutationObserver, a style element made by a script and adoptedStyleSheets fail', () => {
  for (const [add, rule] of [
    ['new MutationObserver(render).observe(view, {});', 'mutation-observer'], ["new window['MutationObserver'](render);", 'mutation-observer'],
    ["document.head.append(document.createElement('style'));", 'style-element'], ['document.createElement( `style` );', 'style-element'],
    ["document.createElementNS('http://www.w3.org/1999/xhtml', 'style');", 'style-element'], ['document.adoptedStyleSheets = [sheet];', 'adopted-styles'],
  ]) {
    const r = change('\nrender();', `\nrender();\n${add}`);
    assert.deepEqual(rules(r.failures), [rule], add);
    assert.equal(r.failures[0].line, 17, 'the line in the page');
  }
  assert.deepEqual(rules(checkOverlay(BASE, page(CODE, '<main id="view" onclick="new MutationObserver(render)"></main>')).failures), ['mutation-observer']);
});

test('the same patterns pass when the base page has them, in a comment, or for another element', () => {
  const own = `${CODE}\nnew MutationObserver(render).observe(view, {});`;
  passes(checkOverlay(page(own), page(own.replace('메모', '내 메모'))));
  assert.deepEqual(rules(checkOverlay(page(own), page(`${own}\nnew MutationObserver(save);`)).failures), ['mutation-observer'], 'one more than before');
  assert.deepEqual(rules(checkOverlay(page(own), page(`${own}\nnew MutationObserver(render).observe(view, {});`)).failures), ['mutation-observer'], 'the same line once more');
  passes(change('\nrender();', '\n// MutationObserver 없이 다시 그림\n/* adoptedStyleSheets */\nrender();'));
  passes(change("createElement('li')", "createElement('div')"));
});

test('a forbidden name that stands only in a text goes to review', () => {
  for (const [add, rule] of [["const help = 'MutationObserver 설명';", 'mutation-observer'], ['const help = `adoptedStyleSheets 설명`;', 'adopted-styles'], ['const help = "createElement(\'style\') 설명";', 'style-element'], ["new (Reflect.get(window, 'MutationObserver'))(render);", 'mutation-observer']]) {
    const r = change('\nrender();', `\n${add}\nrender();`);
    assert.deepEqual([r.failures, rules(r.review)], [[], [rule]], add);
  }
  const help = `${CODE}\nconst help = 'MutationObserver 설명';`;
  assert.deepEqual(rules(checkOverlay(page(help), page(`${CODE}\nnew MutationObserver(render);`)).failures), ['mutation-observer'], 'a text replaced by a real use');
  assert.deepEqual(rules(change('\nrender();', "\ndocument['adoptedStyleSheets'] = [sheet];\nrender();").failures), ['adopted-styles']);
});

test('the check needs no groupBy, which Node 20 lacks', (t) => {
  for (const type of [Map, Object]) {
    const own = Object.getOwnPropertyDescriptor(type, 'groupBy');
    delete type.groupBy;
    if (own) t.after(() => Object.defineProperty(type, 'groupBy', own));
  }
  passes(checkOverlay(BASE, BASE));
  assert.deepEqual(rules(change('\nrender();', '\nnew MutationObserver(render);\nrender();').failures), ['mutation-observer']);
});

test('no lib file calls Map.groupBy or Object.groupBy, which Node 20 lacks', () => {
  const lib = new URL('./lib/', import.meta.url);
  const calls = readdirSync(lib).filter((f) => f.endsWith('.mjs')).flatMap((f) => readFileSync(new URL(f, lib), 'utf8').split('\n').flatMap((line, i) => (/\b(Map|Object)\s*\??\.\s*groupBy\s*(\?\.)?\(/.test(line) ? [`${f}:${i + 1}`] : [])));
  assert.deepEqual(calls, [], 'use groupBy of lib/schema.mjs');
});

test('a second definition of a base function fails', () => {
  for (const add of [
    'const before = render;\nrender = function () { before(); mark(); };', 'window.render = () => {};', "window['render'] = () => {};", 'globalThis.row = null;',
    'function render() { mark(); }', 'var label = (text) => text;', '(function () { render = () => {}; })();', "Object.defineProperty(window, 'render', { value: null });",
  ]) assert.ok(rules(change('\nrender();', `\n${add}\nrender();`).failures).includes('redefine'), add);
});

test('a changed function body, a local name and a new function pass', () => {
  passes(change('li.textContent = note;', "li.textContent = `- ${note}`;"));
  passes(change('  return li;', "  const label = document.createElement('b');\n  let row = 1;\n  row = 2;\n  return li;"));
  passes(change('function render()', 'function head() { return 1; }\nfunction render()'));
  passes(change('\nrender();', "\nif (view.render === render) label('render = 1'); // render = 1\nrender();"));
});

test('a base function that is a property of window or gets its value later is known too', () => {
  for (const [base, add] of [
    ['window.openTab = function (id) { draw(id); };', 'const old = window.openTab;\nwindow.openTab = function (id) { old(id); mark(); };'],
    ["window['openTab'] = (id) => { draw(id); };", 'const old = openTab;\nopenTab = (id) => { old(id); mark(); };'],
    ['(function () {\n  self.openTab = function (id) { draw(id); };\n})();', 'window.openTab = function () { mark(); };'],
    ['var openTab;\nopenTab = function (id) { draw(id); };', 'openTab = function (id) { mark(); };'],
    ['(function () {\n  function openTab(id) { draw(id); }\n  window.openTab = openTab;\n})();', 'window.openTab = function () { mark(); };'],
  ]) {
    const r = checkOverlay(page(base), page(`${base}\n${add}`));
    assert.deepEqual([rules(r.failures), r.review], [['redefine'], []], add);
    assert.equal(r.failures[0].line, page(`${base}\n${add}`).split('\n').findLastIndex((l) => l.includes('mark();')) + 1, 'the line of the new definition');
    passes(checkOverlay(page(base), page(base.replace('draw(id);', 'draw(id, true);'))));
  }
});

test('a redefinition is reported at the added line, or at every line that may be it', () => {
  const at = (text) => checkOverlay(page('function draw() {}'), page(text)).failures.map((f) => [f.line, f.code]);
  assert.deepEqual(at('function draw() {}\ndraw = function () {};'), [[6, 'draw = function () {};']]);
  assert.deepEqual(at('draw = one;\nfunction draw(a) {}').map(([line]) => line).sort(), [5, 6]);
});

test('a parameter, a local name, a class field or a JSX attribute with the name of a base function passes', () => {
  const more = (add) => change('\nrender();', `\n${add}\nrender();`);
  for (const add of [
    'function q(label) { label = label.trim(); return label; }', "function q({ label = 'x' }) { return label; }", "function q({ id: label }) { label = 'x'; }", "function q() { let a, label; label = 'x'; return label; }",
    "function q() {\n  let a = f(1, 2),\n    label\n  label = 'x'\n}", 'notes.map((row) => { row = row.x; return row; });', 'notes.map(row => (row = row.x, row));', 'function q() { const [a, label = 1] = b; }', 'function q() { let label; return () => { label = 1; }; }',
    'function q() { if (a) { var label = 1; } label = 2; }', 'for (let row = 0; row < 3; row = row + 1) go(row);', 'try { go(); } catch (label) { label = 1; }', 'const o = { go(label) { label = 1; } };', 'class A { label = 1; }', 'function q() { const self = this; self.label = 1; }',
    'const T = () => <Chip id="a" label="b" />;', 'const T = () => <Chip\n  {...p} on={() => { go(); }}\n  label={x} />;', 'const old = function label() { return 1; };',
  ]) passes(more(add));
  for (const add of [
    "function q(label) { return label; }\nlabel = 'x';", 'function q(a = label) { label = a; }', 'function q() { const r = () => { let label; };\n label = 1; }', 'if ((label = patch)) go();', 'let a, label = 1;', '{ let label = 1; }\nlabel = 2;',
    'const T = () => <Chip on={() => { label = 1; }} />;',
  ]) assert.deepEqual(rules(more(add).failures), ['redefine'], add);
  const odd = more('const T = () => <p>합계 (원</p>;\nlabel = 1;');
  assert.deepEqual([odd.failures, rules(odd.review)], [[], ['redefine']], 'brackets that do not pair up leave it undecided');
});

test('a function inside a wrapper goes to review when it gets a new value', () => {
  const wrapped = `(function () {\n${CODE}\n})();`;
  const r = checkOverlay(page(wrapped), page(wrapped.replace('\nrender();', '\nrender = () => {};\nrender();')));
  assert.deepEqual([rules(r.failures), rules(r.review)], [[], ['redefine']]);
  const later = '(function () {\n  let draw;\n  draw = () => 1;\n  go(draw);\n})();', add = (text) => checkOverlay(page(later), page(later.replace('  go(', `  ${text}\n  go(`)));
  assert.deepEqual([add('draw = () => 2;').failures, rules(add('draw = () => 2;').review)], [[], ['redefine']]);
  passes(add('function q() { const draw = () => 2; return draw; }'));
});

test('a base function kept under another name and replaced by a new one goes to review', () => {
  const wrap = (old) => change('function render() {', `function render() { renderBase(); patch(); }\n${old}`);
  for (const old of ['function renderBase() {', 'function renderBase() { // 원래 그리기', 'function renderBase()\n{']) { const r = wrap(old); assert.deepEqual([r.failures, rules(r.review)], [[], ['redefine']], old); }
  const arrow = change('const label = (text) => text.trim();', 'const labelBase = (text) => text.trim();\nconst label = (text) => patch(labelBase(text));');
  assert.deepEqual([arrow.failures, rules(arrow.review)], [[], ['redefine']]);
  const wrapped = change('function render() {', 'const render = patch(renderBase);\nfunction renderBase() {');
  assert.deepEqual([wrapped.failures, rules(wrapped.review)], [[], ['redefine']], 'the new value is not written as a function');
  passes(change('render()', 'draw()'));
  passes(checkOverlay(page('function render() { go(1); }'), page('function draw() { go(1); }\nfunction render() { go(1); }')));
  passes(checkOverlay(page('function render() {}'), page('function draw() {}\nfunction render() { go(1); }')));
  passes(checkOverlay(page('function render() { go(1); }'), page('function draw() { go(1); }\nfunction q() { const render = 1; }')));
  passes(change('function render() {', 'function head() { return 1; }\nfunction render() {\n  head();'));
});

test('a base function that gets a value by ??=, ||=, &&= or through a chain of window names fails', () => {
  for (const add of ['render &&= patch;', 'render ||= patch;', 'render ??= patch;', 'window.render &&= patch;', 'window.self.render = patch;', "globalThis.window['render'] = patch;", '({ a: render = 1, b } = patched);']) {
    const r = change('\nrender();', `\n${add}\nrender();`);
    assert.deepEqual([rules(r.failures), r.review], [['redefine'], []], add);
  }
  assert.ok(rules(change('\nrender();', "\nObject.defineProperty(window.self, 'render', { value: patch });\nrender();").failures).includes('redefine'));
  for (const add of ['other ||= render;', 'state.render ??= patch;', 'function q(label) { label ||= 1; }', 'if (a && render === b || render !== c) go();', 'window.self.other = 1;', 'window.selfish.render = 1;']) passes(change('\nrender();', `\n${add}\nrender();`));
});

test('a base function that gets a value by a pattern goes to review', () => {
  for (const add of ['({ render } = patched);', '[render] = [patch];', '({ a: render, b } = patched);', '[{ render }] = list;', '({ draw: window.render } = patched);', 'const { render } = patched;']) {
    const r = change('\nrender();', `\n${add}\nrender();`);
    assert.deepEqual([r.failures, rules(r.review)], [[], ['redefine']], add);
    assert.equal(r.review[0].line, 16, add);
  }
  for (const add of ['function q({ render } = {}) { return render; }', 'const q = ({ render } = {}, [label] = []) => render;', 'function q() { const { render, a: [label] = [] } = x; [label] = [1]; }', '({ render: a, b = render } = x);', '({ a: state.render } = x);', 'cache[render] = 1;', 'go()[label] = 1;', '// [render] = [patch]']) passes(change('\nrender();', `\n${add}\nrender();`));
  const wrap = (js) => page(`(function () {\n${js}\n})();`), inner = checkOverlay(wrap(CODE), wrap(CODE.replace('\nrender();', '\n({ render } = patched);\nrender();')));
  assert.deepEqual([inner.failures, rules(inner.review)], [[], ['redefine']]);
});

test('values given to window in another way than a plain name go to review', () => {
  for (const add of ['Object.assign(window, { render() { patch(); } });', "Reflect.set(window, 'render', wrap(render));", 'Object.defineProperties(globalThis, { render: { value: patch } });', 'for (const k of names) window[k] = wrap(window[k]);', 'window[names[0]] = patch;', 'Object.assign(window.self, { render: patch });', 'window.self[k] = patch;', 'Object.defineProperty(window, name, { value: patch });']) {
    const r = change('\nrender();', `\n${add}\nrender();`);
    assert.deepEqual([r.failures, rules(r.review)], [[], ['redefine']], add);
  }
  for (const add of ['Object.assign(state, { open: true });', 'function q() { const self = this; Object.assign(self, { a: 1 }); }', 'go(window[k] === 1);', '// Object.assign(window, {})']) passes(change('\nrender();', `\n${add}\nrender();`));
});

test('marks: written in HTML, a template, JSX or on an element just created pass', () => {
  passes(checkOverlay(BASE, page(CODE, '<p data-mx="add" data-mx-item="S01-1">안내</p><main id="view"></main>')));
  passes(change('<h1>메모</h1>', '<h1>메모</h1><p class="${notes.length > 3 ? \'many\' : \'\'}" data-mx="add" data-mx-item="S01-1">안내</p>'));
  passes(change('  return li;', "  const chip = document.createElement('span');\n  chip.dataset.mx = 'add';\n  chip.dataset.mxItem = 'S01-1';\n  li.append(chip);\n  return li;"));
  passes(change('  return li;', "  const chip = document.createElement('span');\n  if (note) chip.setAttribute('data-mx-item', 'S01-1');\n  li.append(chip);\n  return li;"));
  passes(change('  return li;', "  li.append(React.createElement('i', { 'data-mx-item': 'S01-1' }));\n  return li;"));
  passes(change('  return li;', "  const copy = document.getElementById('tpl').content.firstElementChild.cloneNode(true);\n  copy.dataset.mxItem = 'S01-1';\n  li.append(copy);\n  return li;"));
  passes(change('  return li;', "  const table = document.createElement('table');\n  const line = table.insertRow();\n  line.dataset.mxItem = 'S01-1';\n  const mark = li.appendChild(document.createElement('i'));\n  mark.dataset.mx = 'add';\n  return li;"));
  passes(change('function render()', 'const Tip = () => <p className="tip" data-mx-item="S01-1">don\'t</p>;\nfunction render()'));
});

test('marks: put later on an element that is already drawn fail', () => {
  for (const add of [
    "document.querySelector('#list').dataset.mxItem = 'S01-1';", "$('#list').setAttribute('data-mx-item', 'S01-1');", "view.firstElementChild.dataset.mx = 'add';",
    "const list = document.getElementById('list');\n  list.dataset.mxItem = 'S01-1';", "document.querySelectorAll('li').forEach((el) => { el.dataset.mxItem = 'S01-1'; });",
    "document.querySelectorAll('li').forEach((el) => el.setAttribute('data-mx-item', 'S01-1'));", "for (const el of document.querySelectorAll('li')) el.dataset['mxItem'] = 'S01-1';",
    "document.querySelector('#list')?.setAttribute('data-mx-item', 'S01-1');", "document.querySelectorAll('li')[0].dataset.mxItem = 'S01-1';", "const e = Array.from(document.querySelectorAll('li'))[0];\n  e.dataset.mxItem = 'S01-1';",
    "const e = view.appendChild(document.querySelector('li'));\n  e.dataset.mxItem = 'S01-1';",
    "const all = document.querySelectorAll('li');\n  for (const el of all) { el.dataset.mxItem = 'S01-1'; }",
  ]) assert.ok(rules(change('</ul>`;\n', `</ul>\`;\n  ${add}\n`).failures).includes('late-mark'), add);
});

test('marks: a new element put into a slot that was looked up, and unclear code, go to review', () => {
  const only = (r) => { assert.deepEqual(r.failures, []); assert.ok(rules(r.review).includes('mark')); };
  only(change('</ul>`;\n', "</ul>`;\n  const chip = document.createElement('i');\n  chip.dataset.mxItem = 'S01-1';\n  $('#list').append(chip);\n"));
  only(change('</ul>`;\n', "</ul>`;\n  $('#list').insertAdjacentHTML('beforeend', '<li data-mx-item=\"S01-1\">끝</li>');\n"));
  only(change('</ul>`;\n', "</ul>`;\n  $('#list').innerHTML = '<li data-mx-item=\"S01-1\">끝</li>';\n"));
  for (const add of [
    "const li = document.getElementById('list').appendChild(document.createElement('li'));\n  li.dataset.mxItem = 'S01-1';", "const li = document.getElementById('list')\n    .appendChild(document.createElement('li'));\n  li.dataset.mxItem = 'S01-1';",
    "const list = document.getElementById('list');\n  const li = list.insertAdjacentElement('beforeend', document.createElement('li'));\n  li.dataset.mxItem = 'S01-1';", "document.querySelector('tbody').insertRow().dataset.mxItem = 'S01-1';", "const t = document.querySelector('tbody');\n  const r = t.insertRow();\n  r.dataset.mxItem = 'S01-1';",
    "const e = document.querySelector('#list') || document.createElement('ul');\n  e.dataset.mxItem = 'S01-1';",
    "const NAME = 'data-mx-item';\n  $('#list').setAttribute(NAME, 'S01-1');", "$('#list').toggleAttribute('data-mx');", "const data = $('#list').dataset;\n  data.mxItem = 'S01-1';", "$('#list').attr('data-mx-item', 'S01-1');",
    "const e = $('#list');\n  e.outerHTML = e.outerHTML.replace('<li', '<li data-mx-item=\"S01-1\"');", "view.innerHTML = view.innerHTML.replace('<li', '<li data-mx-item=\"S01-1\"');",
  ]) only(change('</ul>`;\n', `</ul>\`;\n  ${add}\n`));
  passes(change('</ul>`;\n', "</ul>`;\n  go(view.querySelector('[data-mx-item]')); // data-mx-item\n"));
  only(change('</ul>`;\n', "</ul>`;\n  tag(row('끝')).dataset.mxItem = 'S01-1';\n"));
  only(change('</ul>`;\n', "</ul>`;\n  Object.assign(row('끝').dataset, { mxItem: 'S01-1' });\n"));
  only(change('</ul>`;\n', "</ul>`;\n  const late = document.createElement('i');\n  setTimeout(() => { late.dataset.mxItem = 'S01-1'; });\n"));
  only(change('</ul>`;\n', "</ul>`;\n  const box = document.createElement('p');\n  box.querySelector('b').dataset.mxItem = 'S01-1';\n"));
});

test('marks: a name counts only where it is declared, so the same name elsewhere is no source', () => {
  const judge = (base, add) => checkOverlay(page(base), page(`${base}\n${add}`));
  const review = (r, what) => assert.deepEqual([r.failures, rules(r.review)], [[], ['mark']], what);
  const menu = "function openMenu() { const node = document.querySelector('.menu'); node.focus(); }";
  for (const [base, add] of [
    [menu, "function mark(node) { node.dataset.mxItem = 'S01-1'; return node; }"], [menu, "make(1).then((node) => { node.dataset.mxItem = 'S01-1'; });"],
    [menu, "const mark = node => { node.dataset.mxItem = 'S01-1'; };"], [menu, "function q() { node.dataset.mxItem = 'S01-1'; }"],
    ["const el = document.getElementById('v');", "function mark(el, id) { el.dataset.mxItem = id; }"], ["const el = document.getElementById('v');", "function mark({ el }, id) { el.dataset.mxItem = id; }"],
    ['go();', "document.querySelectorAll('p').forEach((p, el) => { el.dataset.mxItem = 'S01-1'; });"],
    ['go();', "function mark(id, el) { if (id) { const el = document.querySelector('p'); el.focus(); } el.dataset.mxItem = id; }"],
    ['go();', "function mark(id, el = document.querySelector('p')) { el.dataset.mxItem = id; }"], ['go();', "class A { el = document.querySelector('p'); }\nel.dataset.mxItem = 'S01-1';"],
  ]) review(judge(base, add), add);
  passes(judge("const el = document.getElementById('v');", "function add(box) { const el = document.createElement('b'); el.dataset.mxItem = 'S01-1'; return el; }"));
  passes(judge('go();', "function add(x) { const el = document.createElement('b'); if (x) { const el = document.querySelector('#v'); el.focus(); } el.dataset.mxItem = 'S01-1'; return el; }"));
});

test('marks: an element found in a function around the mark or in a global still fails', () => {
  for (const add of [
    "const node = document.querySelector('p');\nfunction mark() { node.dataset.mxItem = 'S01-1'; }", "let node = null;\nfunction init() { node = document.querySelector('p'); }\nfunction mark() { node.dataset.mxItem = 'S01-1'; }",
    "function mark() { node.dataset.mxItem = 'S01-1'; }\nvar node = document.querySelector('p');", "function draw() { const node = document.querySelector('p'); go(() => { node.dataset.mxItem = 'S01-1'; }); }",
    "function draw(id, node) { node = document.querySelector(id); node.dataset.mxItem = 'S01-1'; }", "function draw() { for (var node of document.querySelectorAll('p')) { node.dataset.mxItem = 'S01-1'; } }",
    "document.querySelectorAll('p').forEach(function (node) { if (node.id) { node.dataset.mxItem = 'S01-1'; } });", "const all = document.querySelectorAll('p');\nfunction draw() { all.forEach((node) => { node.dataset.mxItem = 'S01-1'; }); }",
  ]) assert.deepEqual(rules(change('\nrender();', `\n${add}\nrender();`).failures), ['late-mark'], add);
  const walk = Array.from({ length: 30 }, (_, i) => `function up${i}() { node = node.parentElement; }`).join('\n');
  assert.deepEqual(rules(change('\nrender();', `\nlet node = document.querySelector('p');\n${walk}\nfunction mark() { node.dataset.mxItem = 'S01-1'; }\nrender();`).failures), ['late-mark'], 'many values that refer to each other');
});

test('marks: a name that may hold a found or a new element goes to review, the last sure value decides', () => {
  const judge = (add) => change('\nrender();', `\nfunction mark(x) { ${add} el.dataset.mxItem = 'S01-1'; return el; }\nrender();`);
  const found = "document.querySelector('.t')", made = "document.createElement('b')";
  for (const add of [
    `let el = ${found}; if (!el) el = ${made};`, `let el = ${found};\n if (!el)\n el = ${made};\n`, `let el = ${found}; if (!el) { el = ${made}; }`, `let el = ${found}; el ??= ${made};`,
    `let el = ${made}; if (x) el = ${found};`, `let el; if (x) { el = ${found}; } else { el = ${made}; }`, `let el = find(x); if (!el) el = ${made};`,
  ]) { const r = judge(add); assert.deepEqual([r.failures, rules(r.review)], [[], ['mark']], add); }
  passes(judge(`let el = ${found}; el.focus(); el = ${made};`));
  passes(change('\nrender();', `\nfunction mark() { let el = ${made}; el.dataset.mxItem = 'S01-1'; go(el); el = ${found}; }\nrender();`));
  passes(judge(`let el = null; if (x) el = ${made}; else { el = ${made}; }`));
  for (const add of [`let el = ${made}; x.append(el); el = ${found};`, `let el = null; if (x) el = ${found};`]) assert.deepEqual(rules(judge(add).failures), ['late-mark'], add);
});

test('ordinary DOM functions are not refused, a new one is listed', () => {
  const r = change('</ul>`;\n', "</ul>`;\n  view.insertAdjacentHTML('beforeend', '<p>끝</p>');\n");
  assert.deepEqual([r.failures, rules(r.review)], [[], ['dom-insert']]);
  passes(change('</ul>`;\n', '</ul>`;\n  view.append(row(1));\n'));
});

test('script elements: same number and order pass, a new, missing or swapped one fails', () => {
  const two = '<script src="a.js"></script>\n<script>one();</script><p></p><script type="module">two();</script>';
  assert.deepEqual(scriptProblems(two, two.replace('one()', 'one(1)').replace('<p>', '<p title="<script>">')), []);
  assert.match(scriptProblems(two, `${two}<script>late()</script>`).join(), /수가/);
  assert.match(scriptProblems(two, two.replace('<script>one();</script>', '')).join(), /수가/);
  assert.match(scriptProblems(two, '<script>one();</script><p></p><script src="a.js"></script><script type="module">two();</script>').join(), /순서가/);
  assert.match(scriptProblems('<script>a()</script><script>b()</script>', '<script>b()</script><script>a()</script>').join(), /순서가/);
  assert.match(scriptProblems('<script src="a.js"></script><script src="b.js"></script>', '<script src="b.js"></script><script src="a.js"></script>').join(), /순서가/, 'files without a body');
  assert.match(scriptProblems('<script src="a.js"></script>', '<script src="a.js" type="module"></script>').join(), /순서가/, 'another type');
  assert.deepEqual(rules(checkOverlay(BASE, `${BASE}<script>late()</script>`).failures), ['script']);
});

test('script elements: text that looks like one is not counted, a script cut short is found', () => {
  assert.deepEqual(scriptProblems(BASE, page(CODE.replace('메모', '<script> 메모 <\\/script>'), '<!-- <script></script> --><textarea><script></textarea><main id="view"></main>')).filter((p) => !p.includes('끊김')), []);
  assert.deepEqual(scriptProblems(BASE, page(CODE.replace('메모', '<script> <\\/script>'))), []);
  assert.match(scriptProblems(BASE, page(CODE.replace('메모', '</script>'))).join(), /끊김/);
  const hidden = '<script>x = "<!-- <script> </script> -->";</script><script>y()</script>';
  assert.deepEqual(scanHtml(hidden).raw.map((s) => hidden.slice(s.start, s.end)), ['x = "<!-- <script> </script> -->";', 'y()'], 'the end tag after <!-- <script does not end the script');
});

test('maskCode keeps code and fills strings, comments and regular expressions', () => {
  const plain = (js) => maskCode(js).replaceAll(TEXT, '_').replaceAll(COMMENT, '~');
  assert.equal(plain("a('x{') // {"), "a('__') ~~~~");
  assert.equal(plain('`a${b ? `{${c}` : "}"}d` + e'), '`_${b ? `_${c}` : "_"}_` + e');
  assert.equal(plain("s.replace(/['{/]/g, 1) / 2 / 3"), 's.replace(/_____/g, 1) / 2 / 3');
  assert.equal(plain("return /'/.test(a) }"), 'return /_/.test(a) }');
  assert.equal(maskCode(CODE).length, CODE.length);
});

test('traces of a rejected item: none in a clean page, its mark or one line of its style is found', () => {
  const set = (item, text) => ({ items: [{ item, option: 'A' }], edits: [{ op: 'insert-after', find: '<body>', text, layer: 'html', copyIds: [] }] });
  const yes = set('S01-1', '<p class="tip">안내</p>\n'), no = set('S01-12', '\n.badge { color: teal; }\n<i data-mx-item="S01-12">새 배지</i>\n<p class="tip">안내</p>\n');
  const out = (more = '') => BASE.replace('<body>', `<body><p class="tip">안내</p>\n${more}`);
  const traces = (o) => rejectedTraces({ base: BASE, out: o, applied: [yes], rejected: [no] }).map((t) => t.text);
  assert.deepEqual(traces(out()), [], 'a line that an approved item writes too is no trace');
  assert.deepEqual(traces(out('.badge { color: teal; }')), ['.badge { color: teal; }']);
  assert.deepEqual(traces(out('<b data-mx-item="S01-12">')), ['S01-12']);
  assert.deepEqual(traces(out('<b data-mx-item="S01-120">')), []);
});

test('traces of a rejected item: a line that an active record writes again is no trace', () => {
  const edits = [{ op: 'insert-after', find: '<body>', text: '<i class="q">확인</i>', layer: 'html', copyIds: [] }];
  const traces = (records) => rejectedTraces({ base: BASE, out: BASE.replace('<body>', '<body><i class="q">확인</i>'), applied: [], rejected: [{ items: [{ item: 'S01-2', option: 'A' }], edits }], records }).length;
  assert.deepEqual([traces([{ item: 'S02-1', active: true, edits }]), traces([{ item: 'S02-1', active: false, edits }]), traces()], [0, 1, 1]);
});

test('traces of a rejected item: the number of an item that a record puts in is no trace', () => {
  const no = { items: ['S01-3', 'S01-4'].map((item) => ({ item, option: 'A' })), edits: [] }, out = BASE.replace('<body>', '<body><i data-mx-item="S01-4">');
  const traces = (records) => rejectedTraces({ base: BASE, out, applied: [], rejected: [no], records }).map((t) => t.item);
  assert.deepEqual([traces([{ item: 'S01-4', active: true, edits: [] }]), traces([{ item: 'S01-4', active: false, edits: [] }]), traces([{ item: 'S01-3', active: true, edits: [] }])], [[], ['S01-4'], ['S01-4']]);
});

test('traces of a rejected item: a line that approved edits and the base page make together is no trace', () => {
  const base = '<style>\n.row { color: gray; top: 0; }\n</style>', edit = (find, text) => [{ op: 'replace', find, text, layer: 'css', copyIds: [] }];
  const make = (item, edits) => ({ schemaVersion: 1, items: [{ item, option: 'A' }], requires: [], baseSha256: sha256(base), edits, stateSteps: [] });
  const yes = make('S01-1', edit('gray', 'black')), no = make('S01-3', edit('.row { color: gray; top: 0; }', '.row { color: black; top: 0; }\n.badge { color: teal; }'));
  const rebuilt = rebuild({ base: Buffer.from(base), sets: [yes] }).text;
  const traces = (out) => rejectedTraces({ base, rebuilt, out, applied: [yes], rejected: [no] });
  assert.match(rebuilt, /color: black; top: 0/);
  assert.deepEqual(traces(rebuilt), []);
  assert.deepEqual(traces(rebuilt.replace('</style>', '.badge { color: teal; }\n</style>')), [{ item: 'S01-3', text: '.badge { color: teal; }' }]);
  assert.equal(rejectedTraces({ base, rebuilt: base, out: rebuilt, applied: [], rejected: [no] }).length, 1, 'the line without an approved edit that makes it');
});

test('an id of the base page that went away is named; one that moved or is given by a script is not', () => {
  const base = '<p id="a">가</p><i id=\'b\'></i><b class="id"></b>';
  assert.deepEqual(lostIds(base, base), []);
  assert.deepEqual(lostIds(base, '<i id="b"></i><script>el.id = "a";</script>'), []);
  assert.deepEqual(lostIds(base, '<p>가</p><i id="b"></i>'), ['a']);
});

test('an id after an attribute with ">" in it is still there, and is missed when it goes', () => {
  const row = '<li class="r" id="row">', cond = '<li class="r ${n > 1 ? "x" : ""}" id="row">', save = '<button class="a" id="save">', arrow = '<button class="a" onclick="list.filter(x => x)" id="save">';
  assert.deepEqual([lostIds(row, cond), lostIds(save, arrow), lostIds(cond, row), lostIds(arrow, save)], [[], [], [], []]);
  assert.deepEqual([lostIds(cond, '<li class="r">'), lostIds(arrow, '<button class="a">')], [['row'], ['save']]);
  for (const js of ['let id="save";', 'let id = "save";', 'const a = 1, id="save";', 'function f(a, id="save") {}']) assert.deepEqual(lostIds(save, `<button><script>${js}</script>`), ['save'], js);
  assert.deepEqual(lostIds('<script>const id="save";</script>', '<script></script>'), [], 'a variable is no element');
});

test('a set that adds an element has to mark one; a set that only changes or restyles elements does not', () => {
  const base = '<p class="n">가</p>', set = (find, text, layer = 'html') => ({ items: [{ item: 'S01-1', option: 'A' }], edits: [{ op: 'replace', find, text, layer, copyIds: [] }] });
  const bare = (find, text, layer) => addsUnmarked(base, base.replace(find, text), set(find, text, layer));
  assert.equal(bare('가', '가<b>나</b>'), true);
  assert.equal(bare('가', '가<b data-mx-item="S01-12">나</b>'), true, 'the mark of another item');
  assert.equal(bare('가', 'x = document.createElement("i")', 'logic'), true);
  assert.equal(bare('가', '가<b data-mx-item="S01-1">나</b>'), false);
  assert.equal(bare('<p class="n">가</p>', '<div class="n">가</div>'), false);
  assert.equal(bare('가', '/* <b > */', 'css'), false);
});

test('text of an element that code only compares or looks for is no new element', () => {
  const base = '<script>draw();</script>', bare = (text) => addsUnmarked(base, base.replace('draw();', text), { items: [{ item: 'S01-1', option: 'A' }], edits: [{ op: 'replace', find: 'draw();', text, layer: 'logic', copyIds: [] }] });
  for (const text of [`if (box.innerHTML === '<p class="empty">') draw();`, `if ('<p class="empty">' !== html) draw();`, `if (html.includes("<b>")) draw();`, `html = html.replace('<b>', '');`, "switch (html) { case `<b>`: draw(); }"]) assert.equal(bare(text), false, text);
  for (const text of [`box.innerHTML = '<p class="empty">';`, `if (html === '<p>') box.innerHTML = '<b>1</b>';`, `html = html.replace('<b>', '<i>');`, `box.append('<p>' + name);`]) assert.equal(bare(text), true, text);
});

test('a mark that stands only in a comment of the markup, a script or a style marks nothing', () => {
  const base = '<style></style><p class="n">가</p><script></script>';
  const set = (text) => ({ items: [{ item: 'S01-1', option: 'A' }], edits: [{ op: 'replace', find: '가', text, layer: 'html', copyIds: [] }] });
  const bare = (mark, put) => addsUnmarked(base, base.replace('가', '가<b>나</b>').replace(put, mark), set('가<b>나</b>'));
  assert.equal(bare('<!-- S01-1 --></p>', '</p>'), true, 'HTML comment');
  assert.equal(bare('<script>// S01-1\n</script>', '<script></script>'), true, 'script line comment');
  assert.equal(bare('<script>/* S01-1 */</script>', '<script></script>'), true, 'script block comment');
  assert.equal(bare('<style>/* S01-1 */</style>', '<style></style>'), true, 'CSS comment');
  assert.equal(bare('<b data-mx-item="S01-1">', '<b>'), false, 'a real mark');
  assert.equal(bare('<script>x.dataset.mxItem = "S01-1";</script>', '<script></script>'), false, 'a mark given by a script');
});

test('the sample page: source changes in a template and in createElement code pass, a patch at the end fails', () => {
  const mock = readFileSync(new URL('../assets/sample/mock-hash.html', import.meta.url), 'utf8');
  const put = (find, text) => { assert.equal(mock.split(find).length, 2, find); return checkOverlay(mock, mock.split(find).join(text)); };
  passes(put('<span class="name">${esc(task.name)}</span>', '<span class="name">${esc(task.name)}</span><span class="badge" data-mx="add" data-mx-item="S01-1">새 일</span>'));
  passes(put('  row.append(name, meta, badge, open);', "  const tip = document.createElement('span');\n  tip.dataset.mxItem = 'S02-1';\n  row.append(name, meta, badge, tip, open);"));
  const late = put("window.addEventListener('hashchange'", "const draw = render;\nrender = () => { draw(); document.querySelectorAll('.entry').forEach((e) => { e.dataset.mxItem = 'S01-1'; }); };\nwindow.addEventListener('hashchange'");
  assert.deepEqual(rules(late.failures).sort(), ['late-mark', 'redefine']);
});

// ---------- what a mark says ----------

const MARKED = `<html><body><div id="menu"><button id="save" class="btn">저장</button><p class="note">안내</p></div><ul id="list"></ul>
<script>const row = (x) => \`<li id="row-\${x}" class="row">\${x}</li>\`; document.getElementById('list').innerHTML = row(1);</script></body></html>`;
/** A page with one text replaced, which has to be there once. */
const swap = (from, to, html) => { assert.equal(html.split(from).length, 2, from); return html.replace(from, () => to); };
/** The kinds of the marks on the page with one text replaced: the failures as one text, and the items that nobody can tell about. */
const kindsOf = (from, to, base = MARKED) => { const { failures, unsure } = markKinds(base, swap(from, to, base)); return [failures.join('\n'), unsure.map((u) => u.item)]; };
const NOTE = '<p class="note">안내</p>', SAVE = '<button id="save" class="btn">저장</button>', ROW = '<li id="row-${x}" class="row">';

test('mark kinds: marks that are right are passed over in silence', () => {
  assert.deepEqual(kindsOf(NOTE, `${NOTE}<p id="tip" data-mx="add" data-mx-item="S01-1">새 글</p>`), ['', []]);
  assert.deepEqual(kindsOf(SAVE, `<div class="box" data-mx="wrap" data-mx-item="S01-1">${SAVE}</div>`), ['', []]);
  assert.deepEqual(kindsOf(SAVE, `<button id="save" class="btn" data-mx-item="S01-1">저장</button>`), ['', []], 'an element that was there');
  assert.deepEqual(kindsOf(SAVE, `<div data-mx="add" data-mx-item="S01-1">안내 ${SAVE}</div>`), ['', []], 'it has words of its own');
  assert.deepEqual(kindsOf(SAVE, `<div data-mx="add" data-mx-item="S01-1">${SAVE}<b>새 글</b></div>`), ['', []], 'it holds something new');
  assert.deepEqual(kindsOf("innerHTML = row(1);", "innerHTML = row(1); const b = document.createElement('b'); b.dataset.mx = 'add'; b.dataset.mxItem = 'S01-1';"), ['', []]);
  assert.deepEqual(kindsOf('</body>', '<!-- <p id="x" data-mx="new" data-mx-item="S01-1"></p> --><style>[data-mx="new"] { color: red; }</style></body>'), ['', []], 'a comment and a selector mark nothing');
});

test('mark kinds: what contradicts the page for certain fails', () => {
  for (const kind of ['data-mx="new"', "data-mx='change'", 'data-mx=""', 'data-mx']) assert.match(kindsOf(NOTE, `${NOTE}<p id="tip" ${kind} data-mx-item="S01-1">새 글</p>`)[0], /^표시 종류가 add 나 wrap 이 아님: S01-1 /, kind);
  assert.match(kindsOf(NOTE, `${NOTE}<p id="tip" data-mx-item="S01-1">새 글</p>`)[0], /^새 요소에 표시 종류가 없음: S01-1 #tip/);
  assert.match(kindsOf(SAVE, '<button id="save" class="btn" data-mx="add" data-mx-item="S01-1">저장</button>')[0], /^있던 요소를 새 요소로 표시함: S01-1 #save/);
  assert.match(kindsOf(SAVE, `<div class="box" data-mx="add" data-mx-item="S01-1">\n  ${SAVE}\n</div>`)[0], /^있던 요소를 감싼 요소를 새 요소로 표시함: S01-1/);
  // the same in a script
  assert.match(kindsOf('innerHTML = row(1);', "innerHTML = row(1) + \"<p id=\\\"tip\\\" data-mx-item=\\\"S01-1\\\">새 글</p>\";")[0], /^새 요소에 표시 종류가 없음: S01-1 #tip/);
  assert.match(kindsOf('innerHTML = row(1);', "innerHTML = row(1); const b = document.createElement('b'); b.setAttribute('data-mx', 'new'); b.dataset.mxItem = 'S01-1';")[0], /^표시 종류가 add 나 wrap 이 아님: 스크립트의 new/);
  assert.match(kindsOf('innerHTML = row(1);', "innerHTML = row(1); h('b', { 'data-mx': 'new', 'data-mx-item': 'S01-1' });")[0], /^표시 종류가 add 나 wrap 이 아님: 스크립트의 new/);
});

test('mark kinds: a number alone on an element without an id cannot be told', () => {
  assert.deepEqual(kindsOf(NOTE, `${NOTE}<p class="hint" data-mx-item="S01-1">새 글</p>`), ['', ['S01-1']]);
  assert.deepEqual(markKinds(MARKED, swap(NOTE, `${NOTE}<p class="hint" data-mx-item="S01-1">새 글</p>`, MARKED)).unsure, [{ item: 'S01-1', what: '새 글' }]);
  assert.deepEqual(kindsOf(ROW, '<li id="row-${x}" class="row" data-mx-item="S01-1">'), ['', ['S01-1']], 'an id put together at run time');
  assert.deepEqual(kindsOf(NOTE, `${NOTE}<p id="row-9" data-mx-item="S01-1">새 글</p>`), ['', ['S01-1']], 'an id that the page may make at run time');
  assert.deepEqual(kindsOf(NOTE, `${NOTE}<p id="tip" data-mx="\${kind}" data-mx-item="S01-1">새 글</p>`), ['', ['S01-1']], 'a kind put together at run time');
  assert.deepEqual(kindsOf('innerHTML = row(1);', "innerHTML = row(1); const b = document.createElement('b'); b.dataset.mxItem = 'S01-1';"), ['', ['S01-1']]);
  assert.deepEqual(kindsOf('innerHTML = row(1);', "innerHTML = row(1); h('b', { 'data-mx-item': 'S01-1' });"), ['', ['S01-1']]);
  const before = swap(NOTE, `${NOTE}<p class="hint" data-mx-item="S01-1">새 글</p>`, MARKED); // a mock that was improved once already
  assert.deepEqual(kindsOf(SAVE, `${SAVE} `, before), ['', []]);
});

test('mark kinds: the words of an element are told as a reader sees them, and code is told as its tag', () => {
  const told = (from, to) => markKinds(MARKED, swap(from, to, MARKED)).unsure.map((u) => u.what), inCode = (text) => told('innerHTML = row(1);', `innerHTML = row(1); view.innerHTML += ${text};`), MARK = 'data-mx-item="S01-1"';
  // as in a mock that joins its rows: the words stand in one of two strings
  assert.deepEqual(inCode(`'<button data-seat="' + s.id + '"' + (s.full ? ' ${MARK}' : '') + '>' + (s.full ? '예약 마감' : '선택') + '</button>'`), ['button']);
  for (const joined of [`'<b ${MARK}>' + name + '</b>'`, `"<b ${MARK}>" + name + "</b>"`, `'<b ${MARK}>좌석 ' + name + '</b>'`, `\`<b ${MARK}>\` + name + \`</b>\``, `\`<b ${MARK}>\${name}</b>\``]) assert.deepEqual(inCode(joined), ['b'], joined);
  for (const words of ['1+1 행사', '"오늘의 책"', '2 + 3 ? 4 : 5']) for (const code of [`'<b ${MARK}>${words}</b>'`, `\`<b ${MARK}>${words}</b>\``]) assert.deepEqual(inCode(code), [words], code);
  assert.deepEqual(inCode(`'<b ${MARK}>\\'오늘의 책\\'\\n읽기</b>'`), ["'오늘의 책' 읽기"]);
  for (const words of ['1+1 행사', "'오늘의 책'", "' + 더하기 + '"]) assert.deepEqual(told(NOTE, `${NOTE}<p ${MARK}>${words}</p>`), [words]);
});

test('outside the title: only the title of the document and what a script gives it may differ', () => {
  const page = "<html><head><title>메모</title></head><body><h1>메모</h1><svg><title>그림</title></svg><script>\nfunction go() {\n  document.title = `${now} - 메모`;\n  draw('가  나');\n}\n</script></body></html>";
  const same = (from, to) => outsideTitle(swap(from, to, page)) === outsideTitle(page);
  assert.ok(same('<title>메모<', '<title>메모 (개선안)<'));
  assert.ok(same('- 메모`;', '- 메모 (개선안)`;'));
  assert.ok(same("draw('가  나');", "draw('가  나');\n  document.title += ' (개선안)';"), 'a statement that only sets the title');
  for (const [from, to] of [['<h1>메모', '<h1>메모 (개선안)'], ['<title>그림', '<title>그림 (개선안)'], ["'가  나'", "'가 나'"], ["draw('가", "other('가"], ['- 메모`;', '- 메모 (개선안)`, view.textContent = "글";']]) assert.ok(!same(from, to), to);
});
test('outside the title: a title that does something else on its way is not only a title', () => {
  const page = (value) => `<title>메모</title><script>\nconst go = () => {\n  document.title = ${value};\n};\n</script>`, same = (from, to) => outsideTitle(page(from)) === outsideTitle(page(to));
  for (const to of ["view.textContent = '메모 (개선안)'", "now = '메모 (개선안)'", 'now += 1', 'now++', 'delete view.now', 'new Panel']) assert.ok(!same("'메모'", to), to);
  for (const to of ["(document.body.classList.add('x'), '메모 (개선안)')", "`${view.remove()}메모 (개선안)`", "paint`x` + ' (개선안)'", "views[0]('x')", "(() => { hide(); })()", "view?.hide?.() ?? '메모 (개선안)'"]) assert.ok(!same("'메모'", to), to);
  assert.ok(!same('nameOf(page)', "nameOf(other) + ' (개선안)'"), 'another call than before');
  for (const [from, to] of [['nameOf(page)', "nameOf(page) + ' (개선안)'"], ["[names[now], '메모'].join(' - ')", "[names[now], '메모 (개선안)'].join(' - ')"], ["now || '메모'", "(now || '메모') + ' (개선안)'"], ['new Date().getFullYear()', "`${new Date().getFullYear()} (개선안)`"], ['now === 1 ? a : b', "`${now === 1 ? a : b} (개선안)`"]]) assert.ok(same(from, to), to);
});
