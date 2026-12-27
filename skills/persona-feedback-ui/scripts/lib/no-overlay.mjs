// no-overlay.mjs: refuses a changed page that patches the finished screen from outside instead of changing its source.
//   checkOverlay(base, out)      { failures, review }, each entry { rule, line, code, message }
//   scriptProblems(base, out)    the script elements must stay the same in number and order
//   lostIds(base, out)           ids of the base page that a page made from it does not have any more
//   addsUnmarked(base, out, set) whether a change set adds elements and marks none with data-mx-item
//   rejectedTraces({ ... })      what a rejected item left in the output
//   markKinds(base, out)         { failures, unsure }: marks whose kind contradicts the page, and marks that nobody can tell about
//   outsideTitle(html)           a page without its title and the statements that set it
//   uncommented(html)            a page without its comments
//   scanHtml, maskCode           how a page and its scripts are read; classify.mjs uses them too
// This reads text, so it cannot prove everything. What it cannot decide goes to `review`, and the test that leaves a
// screen and comes back gives the final answer.

// ---------- reading a page ----------

const RAW = new Set(['script', 'style', 'textarea', 'title']);

/** Where a script ends as a browser sees it: `<!--` followed by `<script` hides the next `</script`. */
function scriptEnd(html, from) {
  const re = /<!--|-->|<(\/?)script(?=[\s/>])/gi;
  re.lastIndex = from;
  let comment = false, nested = false;
  for (let m; (m = re.exec(html));) {
    if (m[0] === '<!--') comment = true;
    else if (m[0] === '-->') comment = nested = false;
    else if (!m[1]) nested = comment;
    else if (nested) nested = false;
    else return m.index;
  }
  return html.length;
}

/** The tags of a page, and the elements whose content is plain text (script, style, textarea, title). */
export function scanHtml(html) {
  const tag = /<!--[^]*?(?:-->|$)|<(\/?)([a-z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
  const tags = [], raw = [];
  for (let m; (m = tag.exec(html));) {
    if (!m[2]) continue;
    const name = m[2].toLowerCase();
    tags.push({ name, attrs: m[3], closing: m[1] === '/', start: m.index, end: tag.lastIndex });
    if (m[1] || !RAW.has(name)) continue;
    const start = tag.lastIndex;
    const close = new RegExp(`</${name}(?=[\\s/>])`, 'gi');
    close.lastIndex = start;
    const end = name === 'script' ? scriptEnd(html, start) : (close.exec(html)?.index ?? html.length);
    raw.push({ name, attrs: m[3], start, end });
    tag.lastIndex = end;
  }
  return { tags, raw };
}

const attribute = (attrs, name) => new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(attrs)?.slice(1).find((v) => v !== undefined) ?? '';
export const isCode = (part) => part.name === 'script' && /^$|javascript|ecmascript|^module$|babel|jsx|typescript/i.test(attribute(part.attrs, 'type').trim());
/**
 * A page as it reads. A file of single-mockup holds its pages and script files in script blocks that the browser does not
 * run; here a block is what it holds, on the same lines. Every check of a text starts from this. Any other page stays as it is.
 */
export function asRead(html) {
  if (!html.includes('<script type="text/x-mock-')) return html;
  return html.replace(/<script type="text\/x-mock-(page|file)" data-path="([^"]*)"[^>]*>([^<]*)<\/script>/g, (block, kind, path, held) => {
    const text = held.replace(/\uE000([\uE001\uE002])/g, (_, c) => (c === '\uE002' ? '<' : '\uE000'));
    if (kind === 'page' || /\.html?$/i.test(path)) return text;
    return /\.[cm]?js$/i.test(path) ? `<script>${text.replace(/<\/(?=script)/gi, '<\\/')}</script>` : block;
  });
}

/** Fills of maskCode: the text inside a string, a template or a regular expression, and the inside of a comment. */
export const TEXT = '\u0001', COMMENT = '\u0002';

/** The same script with the inside of strings and comments filled in, so that what is left is code. */
export function maskCode(js) {
  const out = js.split('');
  const fill = (a, b, c) => { for (let k = a; k < b && k < js.length; k++) out[k] = c; };
  const open = []; // brace depth of each `${` that is not closed yet
  let depth = 0, i = 0, last = '';
  const template = (from) => {
    let j = from;
    while (j < js.length && js[j] !== '`' && !(js[j] === '$' && js[j + 1] === '{')) j += js[j] === '\\' ? 2 : 1;
    fill(from, j, TEXT);
    if (js[j] === '$') { open.push(depth); i = j + 2; last = '{'; } else { i = j + 1; last = '`'; }
  };
  while (i < js.length) {
    const c = js[i];
    if (c === '/' && js[i + 1] === '/') { const end = js.indexOf('\n', i); const to = end < 0 ? js.length : end; fill(i, to, COMMENT); i = to; continue; }
    if (c === '/' && js[i + 1] === '*') { const end = js.indexOf('*/', i + 2); const to = end < 0 ? js.length : end + 2; fill(i, to, COMMENT); i = to; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < js.length && js[j] !== c && js[j] !== '\n') j += js[j] === '\\' ? 2 : 1;
      fill(i + 1, j, TEXT);
      i = j + 1; last = c; continue;
    }
    if (c === '`') { template(i + 1); continue; }
    if (c === '/' && (/^$|[(,=:[!&|?{;+\-*%>~^]/.test(last) || /\b(?:return|typeof|case|in|of|void|throw)\s*$/.test(js.slice(Math.max(0, i - 12), i)))) {
      const m = /\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+\//y;
      m.lastIndex = i;
      if (m.test(js)) { fill(i + 1, m.lastIndex - 1, TEXT); i = m.lastIndex; last = '/'; continue; }
    }
    if (c === '{') depth++;
    if (c === '}') {
      if (open.length && open.at(-1) === depth) { open.pop(); template(i + 1); continue; }
      depth--;
    }
    if (!/\s/.test(c)) last = c;
    i++;
  }
  return out.join('');
}

/** Every piece of script in a page: script elements and on... attributes. `at` is its offset in the page. */
function codeUnits(html) {
  const { tags, raw } = scanHtml(html);
  const units = raw.filter(isCode).map((p) => ({ js: html.slice(p.start, p.end), at: p.start }));
  for (const t of tags) {
    for (const m of t.attrs.matchAll(/\son\w+\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) units.push({ js: m[1] ?? m[2], at: t.start });
  }
  return units.map((u) => {
    const unit = { ...u, ...readCode(u.js), origins: new Map() };
    return { ...unit, local: localNames(unit) };
  });
}

/**
 * A script with its brackets: `mask` of maskCode, `code` with comments as blanks, `mate` the other bracket of a pair or -1,
 * `within` the `{` around a place or -1, and `broken` when the brackets do not pair up.
 */
export function readCode(js) {
  const mask = maskCode(js), code = mask.replaceAll(COMMENT, ' '), open = [];
  const mate = new Int32Array(code.length).fill(-1), within = new Int32Array(code.length + 1).fill(-1);
  let block = -1, broken = false;
  for (let i = 0; i < code.length; i++) {
    within[i] = block;
    if ('([{'.includes(code[i])) { open.push(i); if (code[i] === '{') block = i; }
    const pair = ')]}'.indexOf(code[i]);
    if (pair < 0) continue;
    const at = open.findLastIndex((o) => code[o] === '([{'[pair]);
    if (at !== open.length - 1 || at < 0) broken = true;
    if (at < 0) continue;
    mate[i] = open[at];
    mate[open[at]] = i;
    open.length = at;
    if (pair === 2) block = within[mate[i]];
  }
  return { js, mask, code, mate, within, broken: broken || open.length > 0 };
}
const closeOf = (unit, open) => (unit.mate[open] < 0 ? unit.code.length : unit.mate[open]);

/** True when a line end at a place ends the statement: neither side of it can go on. */
const lineEnds = (code, i) => /[\p{ID_Continue}$)\]}"'`/]\s*$/u.test(code.slice(Math.max(0, i - 200), i)) && !/^\s*(?:$|[.?:+\-*/%&|^<>=,;)\]}])/.test(code.slice(i, i + 200));
/** End of the expression that starts at a place. */
function expressionEnd(unit, from) {
  const { code } = unit;
  for (let i = from; i < code.length; i++) {
    if ('([{'.includes(code[i])) i = closeOf(unit, i);
    else if (',;)]}'.includes(code[i]) || (code[i] === '\n' && code.slice(from, i).trim() && lineEnds(code, i))) return i;
  }
  return code.length;
}

/** Matches of `re` that do not start in a comment. With `code`, not in the text of a string either. */
const hits = (units, re, code = false) => units.flatMap((unit) => [...unit.js.matchAll(re)]
  .filter((m) => unit.mask[m.index] !== COMMENT && !(code && unit.mask[m.index] === TEXT)).map((m) => ({ unit, index: m.index, m })));

const around = (h) => h.unit.js.slice(Math.max(0, h.index - 40), h.index + 60);
/** The hit with a little of its own line. */
const nearby = (h) => h.unit.js.slice(Math.max(0, h.index - 20), h.index).split('\n').at(-1) + h.m[0] + h.unit.js.slice(h.index + h.m[0].length, h.index + h.m[0].length + 20).split('\n')[0];
/** The hits of the output beyond those of the base page. When it is not clear which one is new, all that differ. */
function addedHits(before, after) {
  if (after.length <= before.length) return [];
  const known = before.map(nearby);
  return after.filter((h) => { const at = known.indexOf(nearby(h)); if (at >= 0) known.splice(at, 1); return at < 0; });
}

// ---------- rules ----------

const FORBIDDEN = [
  ['mutation-observer', /MutationObserver/g, 'MutationObserver 를 추가함'],
  ['style-element', /createElement\s*\(\s*(["'`])style\1|createElementNS\s*\([^()]*,\s*(["'`])style\2/gi, '스크립트로 style 요소를 만듦'],
  ['adopted-styles', /adoptedStyleSheets/g, 'adoptedStyleSheets 를 추가함'],
];
const NAME = '[\\p{ID_Continue}$]+';
const FUNCTION = new RegExp(`\\s*(?:async\\s*)?(?:function\\b|\\((?:[^()]|\\([^()]*\\))*\\)\\s*=>|${NAME}\\s*=>)`, 'uy');
const DECLARES = `(?<=(?:^|[;{}\\n])\\s*(?:export\\s+(?:default\\s+)?)?(?:async\\s+)?)function\\s*\\*?\\s*(?<declared>${NAME})\\s*\\(`;
const WINDOW = 'window|globalThis|self', CHAIN = `(?:\\s*\\.\\s*(?:${WINDOW}))*\\s*`; // window.self is window too
const GLOBAL = `(?<![\\p{ID_Continue}$.])(?<object>${WINDOW})${CHAIN}`;
const GIVES = '\\s*(?:\\?\\?|\\|\\||&&)?=(?![=>])';
// A declaration, a property of window, or a plain name that gets a value.
const DEFINES = new RegExp(`${DECLARES}|${GLOBAL}(?:\\.\\s*(?<property>${NAME})|\\[\\s*["'\`](?<key>${NAME})["'\`]\\s*\\])${GIVES}|Object\\s*\\.\\s*defineProperty\\s*\\(\\s*(?:${WINDOW})${CHAIN},\\s*["'\`](?<given>${NAME})["'\`]|(?<![\\p{ID_Continue}$]|\\.\\s*)(?<name>${NAME})${GIVES}`, 'gu');
// Other ways to give window a value: a call that takes window first, or a name in brackets that is not written out.
const SETS_WINDOW = /(?<![\p{ID_Continue}$.])(window|globalThis|self)(?:\s*\.\s*(?:window|globalThis|self))*\s*(?:(?<=(?:Object\s*\.\s*(?:assign|definePropert(?:y|ies))|Reflect\s*\.\s*(?:set|defineProperty))\s*\(\s*[\w\s.]+),|\[(?!\s*["'`])(?:[^[\]\n]|\[[^[\]\n]*\])*\]\s*=(?![=>]))/gu;
const quote = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The names that a list of parameters or declarations binds: `{ id: key, label = 'x' }, ...rest` binds key, label and rest. */
function boundNames(unit, from) {
  const { code } = unit, names = [], word = /[\p{ID_Continue}$]+/uy;
  for (let i = from, level = 0, last = ''; i < code.length; i++) {
    const c = code[i];
    word.lastIndex = i;
    const name = word.exec(code)?.[0];
    if (name) {
      if (/^(?:of|in)$/.test(name) && /[\w\]}]/.test(last)) break;
      i += name.length - 1;
      if (level === 0 || !/^\s*:/.test(code.slice(i + 1, i + 50))) names.push(name);
      last = 'a';
      continue;
    }
    if (c === '=') { i = expressionEnd(unit, i + 1) - 1; last = 'a'; continue; }
    if ('([{'.includes(c)) level++;
    if (c === ';' || (')]}'.includes(c) && --level < 0) || (c === '\n' && level === 0 && last && last !== ',' && !/^\s*[,=]/.test(code.slice(i, i + 200)))) break;
    if (/\S/.test(c)) last = c;
  }
  return names;
}

/** What functions, loops and blocks of a script declare for themselves: name to [{ from, to, parameter, isFunction }]. */
function localNames(unit) {
  const { code, within } = unit, local = new Map(), bodies = new Set();
  const bind = (names, from, to, more) => { for (const n of names) local.set(n, [...(local.get(n) ?? []), { from, to, ...more }]); };
  const bodyEnd = (at) => (code[at] === '{' ? closeOf(unit, at) : expressionEnd(unit, at));
  for (const { index: open } of code.matchAll(/\(/g)) {
    const after = /\)\s*(=>)?\s*/y;
    after.lastIndex = closeOf(unit, open);
    const arrow = after.exec(code), at = after.lastIndex, word = /([\p{ID_Continue}$]+)\s*$/u.exec(code.slice(Math.max(0, open - 20), open))?.[1];
    if (!arrow || /^(?:if|while|switch|with)$/.test(word)) continue;
    if (word === 'for') {
      const start = /^\s*(?:let|const)\b/.exec(code.slice(open + 1, open + 50));
      if (start) bind(boundNames(unit, open + 1 + start[0].length), open, bodyEnd(at), { parameter: true });
    } else if (arrow[1] || code[at] === '{') {
      if (code[at] === '{' && word !== 'catch') bodies.add(at);
      bind(boundNames(unit, open + 1), open, bodyEnd(at), { parameter: true });
    }
  }
  for (const m of code.matchAll(new RegExp(`(?<![\\p{ID_Continue}$.])(${NAME})\\s*=>\\s*`, 'gu'))) bind([m[1]], m.index, bodyEnd(m.index + m[0].length), { parameter: true });
  for (const m of code.matchAll(/(?<![\p{ID_Continue}$.])(?:(var)|let|const)(?=[\s[{])/gu)) {
    let block = within[m.index];
    while (m[1] && block >= 0 && !bodies.has(block)) block = within[block];
    if (block >= 0) bind(boundNames(unit, m.index + m[0].length), block, closeOf(unit, block));
  }
  for (const m of code.matchAll(new RegExp(DECLARES, 'gu'))) if (within[m.index] >= 0) bind([m.groups.declared], within[m.index], closeOf(unit, within[m.index]), { isFunction: true });
  return local;
}

/** The innermost declaration of a name around a place, or undefined for a global. */
const scopeAt = (unit, index, name) => unit.local.get(name)?.filter((b) => b.from <= index && index < b.to).reduce((a, b) => (a && a.from > b.from ? a : b), undefined);

/** True for `label` in <Chip id="a" label={x}>. */
export function isJsxAttribute({ code, mate }, index) {
  let text = '';
  for (let i = index - 1; i >= 0 && !';{()>'.includes(code[i]); i--) {
    if (code[i] === '}') { if (mate[i] < 0) return false; i = mate[i]; text = `{}${text}`; } else text = code[i] + text;
    if (code[i] === '<') return /^<[a-z][\w.:-]*(?:\s+(?:[\w:-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|\{\}))?|\{\}))*\s+$/i.test(text);
  }
  return false;
}
const inClassBody = ({ code, within }, index) => within[index] >= 0 && /\bclass\b[^;{}()]*$/.test(code.slice(Math.max(0, within[index] - 200), within[index]));

/** The body of a function without comments and spaces. `from` is its `(`, or the place after `function` or `=>`. */
function bodyOf(unit, from) {
  const { js, code, mask } = unit;
  let start = code.slice(from - 2, from) === '=>' ? from : closeOf(unit, code.indexOf('(', from)) + 1;
  start += /^\s*/.exec(code.slice(start))[0].length;
  const end = code[start] === '{' ? closeOf(unit, start) : expressionEnd(unit, start);
  return js.slice(start, end).split('').filter((_, i) => mask[start + i] !== COMMENT).join('').replace(/\s+/g, '');
}

/** Every place that gives a name a value, as hits with `name`, `isFunction` and `local`, what declares the name around it. */
function definitionsOf(units) {
  const found = hits(units, DEFINES, true).flatMap((h) => {
    const g = h.m.groups, at = h.index + h.m[0].length, name = g.declared ?? g.property ?? g.key ?? g.given ?? g.name;
    if ((g.object && scopeAt(h.unit, h.index, g.object)) || (g.name && (isJsxAttribute(h.unit, h.index) || inClassBody(h.unit, h.index)))) return [];
    const local = g.name || g.declared ? scopeAt(h.unit, h.index, name) : undefined;
    FUNCTION.lastIndex = at;
    const isFunction = g.declared !== undefined || FUNCTION.test(h.unit.code);
    const body = isFunction ? bodyOf(h.unit, g.declared ? at - 1 : FUNCTION.lastIndex) : '';
    if (local && isFunction && !local.parameter) local.isFunction = true;
    const alias = g.object && new RegExp(`^\\s*(${NAME})\\s*(?:[;,\\n]|$)`, 'u').exec(h.unit.code.slice(at, at + 200))?.[1];
    return [{ ...h, name, isFunction, body, local, alias, declares: g.declared !== undefined || /\b(?:var|let|const)\s+$/.test(h.unit.code.slice(Math.max(0, h.index - 20), h.index)) }];
  });
  const functions = new Set(found.filter((d) => d.isFunction).map((d) => d.name));
  return found.map((d) => ({ ...d, isFunction: d.isFunction || functions.has(d.alias) }));
}

// A name that a pattern gives a value: `render` in `{ key: render }`, not in `{ key: a.render }`. DEFINES finds one with a default.
const TARGET = new RegExp(`(?<![\\p{ID_Continue}$]|[.=]\\s*)(?:(?:${WINDOW})${CHAIN}\\.\\s*)?(?<target>${NAME})\\s*(?=[,}\\]])`, 'gu');
/** Every name that gets a value by a pattern: `({ render } = patched)`, `[render] = [patch]`. Names of a scope of their own are left out. */
const patternTargets = (units) => units.flatMap((unit) => [...unit.code.matchAll(/[}\]]\s*=(?![=>])/g)].flatMap(({ index }) => {
  const open = unit.mate[index], lead = unit.code.slice(Math.max(0, open - 20), Math.max(0, open));
  // cache[render] = 1 is a place in a list, not a pattern.
  if (open < 0 || (unit.code[open] === '[' && /[\p{ID_Continue}$)\]"'`]\s*$/u.test(lead) && !/\b(?:var|let|const)\s*$/.test(lead))) return [];
  return [...unit.code.slice(open, index + 1).matchAll(TARGET)].map((m) => ({ unit, index: open + m.index, m, name: m.groups.target }));
})).filter((h) => { const local = scopeAt(h.unit, h.index, h.name); return !local || local.isFunction; });

// ---------- the marks data-mx and data-mx-item ----------

const FINDS = /^(?:querySelector(?:All)?|getElementById|getElementsBy\w+|closest|\$\$?)$/;
const NEXT_TO = /^(?:children|parentElement|parentNode|(?:first|last|next|previous)Element(?:Child|Sibling)|(?:current)?[tT]arget)$/;

/** Index of the `{` that opens the function around a place, or -1 at the top level. */
function functionStart(unit, index) {
  let level = 0;
  for (let i = index - 1; i >= 0; i--) {
    if (unit.mask[i] === '}') level++;
    else if (unit.mask[i] === '{' && level) level--;
    else if (unit.mask[i] === '{') {
      const before = unit.mask.slice(0, i).trimEnd();
      if (before.endsWith('=>')) return i;
      if (!before.endsWith(')')) continue;
      let open = before.length - 1;
      for (let parens = 0; open >= 0; open--) {
        if (before[open] === ')') parens++;
        else if (before[open] === '(' && --parens === 0) break;
      }
      if (!/\b(?:if|for|while|switch|catch|with)\s*$/.test(before.slice(Math.max(0, open - 12), Math.max(0, open)))) return i;
    }
  }
  return -1;
}
/** Start of the statement around a place. */
function statementStart(unit, index) {
  const m = /(?:[;{}\n]|=>)(?:(?!=>)[^;{}\n])*$/.exec(unit.mask.slice(0, index));
  return m ? m.index + (m[0].startsWith('=>') ? 2 : 1) : 0;
}

/** The last step of a chain: `a.b(c)` is { from: 'a', name: 'b', args: 'c' }. Null when the expression is more than one chain. */
function lastStep(e) {
  const { code, mate } = readCode(e);
  let chain = code;
  for (let before = ''; before !== chain;) { before = chain; chain = chain.replace(/\([^()]*\)|\[[^[\]]*\]/g, ''); }
  if (!/^[\w$]+(?:\s*\??\.\s*[\w$]+)*\s*$/.test(chain)) return null;
  const end = code.endsWith(')') ? mate[code.length - 1] : code.length;
  const m = /^(?:([^]*?)\??\.\s*)?([\w$]+)\s*$/.exec(code.slice(0, end));
  return m && { from: e.slice(0, m[1]?.length ?? 0).trim(), name: m[2], args: end < code.length ? e.slice(end + 1, -1) : undefined };
}
/**
 * Where an element expression comes from: 'new' (created here), 'placed' (created here and already put into an element that
 * was looked up), 'existing' (looked up) or 'unknown'. The last step decides: a copy of a template that was looked up is new.
 */
function originOf(unit, expression, index) {
  const e = expression.trim().replace(/^await\s+/, '').replace(/\s*\?$/, '');
  const origin = (x) => originOf(unit, x, index);
  const list = /^Array\.from\(([^]*)\)$|^\[\s*\.\.\.([^]*)\]$/.exec(e);
  if (list) return origin(list[1] ?? list[2]);
  if (/[\w$)\]]\s*\[[^[\]]*\]$/.test(e)) return origin(e.replace(/\s*\[[^[\]]*\]$/, '')); // one of a list
  const step = lastStep(e);
  if (!step) return 'unknown';
  const { from, name, args } = step;
  if (args === undefined && !from) return originOfName(unit, name, index);
  if (args !== undefined && /^(?:createElement(?:NS)?|cloneNode)$/.test(name)) return 'new';
  const placed = (o) => (o === 'new' && origin(from) === 'existing' ? 'placed' : o);
  if (args !== undefined && /^insert(?:Row|Cell)$/.test(name)) return placed('new');
  if (args !== undefined && /^(?:appendChild|insertBefore|insertAdjacentElement)$/.test(name)) { // these return the element they were given
    const start = name === 'insertAdjacentElement' ? expressionEnd(readCode(args), 0) + 1 : 0;
    return placed(origin(args.slice(start, expressionEnd(readCode(args), start))));
  }
  if (!(args === undefined ? NEXT_TO : FINDS).test(name)) return 'unknown';
  return from && from !== 'document' && ['new', 'placed'].includes(origin(from)) ? 'unknown' : 'existing';
}
/**
 * The same for a name, from the values given to it where it is declared. A value that is always given before the place
 * replaces the earlier ones. Values that do not agree, and a parameter of a function that is not called on a list, are unknown.
 */
function originOfName(unit, name, index) {
  const { js, code, mask, origins } = unit, key = `${name} ${index}`;
  if (origins.has(key)) return origins.get(key);
  origins.set(key, 'unknown'); // the answer for names that refer to each other
  const scope = scopeAt(unit, index, name), here = functionStart(unit, index), n = quote(name);
  let found = [];
  if (scope?.parameter && !/\bfor\s*$/.test(code.slice(Math.max(0, scope.from - 10), scope.from))) {
    const start = statementStart(unit, scope.from), list = /^([^]*)\.\s*(?:forEach|map|filter|some|every)\s*\(\s*(?:async\s*)?(?:function\s*)?$/.exec(js.slice(start, scope.from));
    const first = new RegExp(`^\\(?\\s*${n}(?![\\w$])`).test(code.slice(scope.from, scope.from + name.length + 50));
    found.push(list && first ? originOf(unit, list[1], start) : 'unknown');
  }
  const given = new RegExp(`(?<![\\w$.])${n}\\s*(\\?\\?|\\|\\||&&)?=(?![=>])\\s*|(?<=\\bfor\\s*\\(\\s*(?:(?:const|let|var)\\s+)?)${n}\\s+of\\s+`, 'g');
  for (const m of js.matchAll(given)) {
    const at = m.index, inside = functionStart(unit, at) === here;
    if ([TEXT, COMMENT].includes(mask[at]) || scopeAt(unit, at, name) !== scope || (inside && at >= index) || isJsxAttribute(unit, at) || inClassBody(unit, at)) continue;
    const from = at + m[0].length, value = js.slice(from, expressionEnd(unit, from));
    if (/^\s*(?:null|undefined|false|0|''|"")\s*$/.test(value)) continue;
    const block = unit.within[at], always = inside && !m[1] && (block < 0 || index < closeOf(unit, block)) && /(?:^|[;{}])\s*(?:(?:const|let|var)\s+)?$/.test(code.slice(Math.max(0, at - 200), at));
    const origin = originOf(unit, value, at);
    if (always) found = [];
    found.push(origin !== 'existing' && !inside ? 'unknown' : origin);
  }
  const origin = new Set(found).size === 1 ? found[0] : 'unknown';
  origins.set(key, origin);
  return origin;
}

const PUTS = 'append|appendChild|prepend|insertBefore|before|after|replaceWith|replaceChildren|insertAdjacentElement';

/** How a mark in a script reaches its element: 'ok', 'review' or 'fail'. */
function judgeMark(h) {
  const { unit, index, m } = h, { js, mask } = unit;
  const start = statementStart(unit, index), statement = js.slice(start, index);
  if (m[1]) { // x.dataset.mxItem = ..., x.setAttribute('data-mx-item', ...)
    const target = statement.replace(/^\s*(?:(?:(?:if|for|while)\s*\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)|else)\s*)+/, '');
    const origin = originOf(unit, target, index);
    if (origin !== 'new') return origin === 'existing' ? 'fail' : 'review';
    const name = quote(target.trim());
    const put = new RegExp(`([^;\\n{}]*?)\\.(?:${PUTS})\\s*\\([^;\\n]*(?<![\\w$])${name}(?![\\w$])`, 'g');
    const rest = js.slice(index);
    return [...rest.matchAll(put)].some((p) => originOf(unit, p[1], index + p.index) === 'existing') ? 'review' : 'ok';
  }
  if (/^data-mx(?:-item)?\s*=/.test(m[0])) { // markup in a string, a template or JSX
    const tag = js.slice(js.lastIndexOf('<', index), index);
    if (!/^<[a-z][^<>]*\s$/i.test(tag.replace(/=>/g, '').replace(/\$\{[^{}]*\}/g, ''))) return 'review';
    if (mask[index] !== TEXT) return 'ok';
    // Markup that is read back from the page and written again changes what is already drawn.
    if (/\.insertAdjacentHTML\s*\(|\.outerHTML\b|\.innerHTML\b(?!\s*\+?=(?!=))/.test(statement)) return 'review';
    const receiver = /^(.*?)\.innerHTML\s*\+?=/.exec(statement.trim())?.[1];
    return receiver && !/^[\w$]+$/.test(receiver) && originOf(unit, receiver, index) === 'existing' ? 'review' : 'ok';
  }
  return /(?:createElement|\bjsxs?|\bh)\s*\([^()]*$/.test(js.slice(Math.max(0, index - 200), index)) ? 'ok' : 'review';
}
const MARKS = /\.(dataset\s*(?:\.\s*mx(?:Item)?|\[\s*["'`]mx(?:Item)?["'`]\s*\])\s*=(?!=)|setAttribute\s*\(\s*["'`]data-mx(?:-item)?["'`])|(?<!\[)(?<![\w-])data-mx(?:-item)?\s*=|["'](?:data-mx(?:-item)?)["']\s*:|(?<![\w$.])mxItem\s*:/g;

// Any other use of the two names in a script. A selector in square brackets only looks for them.
const MENTIONS = /(?<![\w-]|\[\s*)data-mx(?:-item)?(?![\w-])|(?<![\w$])mxItem(?![\w$])|\.\s*mx(?![\w$])/g;

const MOVES = /\.\s*(?:insertBefore|insertAdjacentHTML|insertAdjacentElement|replaceWith|prepend)\s*\(/g;

/** True for a hit inside a string that is not the name in window['name']. */
const isOnlyText = ({ unit: { js, mask }, index, m }) => mask[index] === TEXT
  && !(/[\w$)\]]\s*(?:\?\.\s*)?\[\s*["'`]$/.test(js.slice(Math.max(0, index - 20), index)) && /^["'`]\s*\]/.test(js.slice(index + m[0].length, index + m[0].length + 20)));

/** Overlay code that `out` adds to `base`. `failures` stop the run; `review` is for a reviewer and the redraw test. */
export function checkOverlay(base, out) {
  [base, out] = [base, out].map(asRead);
  const old = codeUnits(base), now = codeUnits(out), failures = [], review = [];
  const add = (list, rule, h, message) => {
    const at = h.unit.at + h.index;
    list.push({ rule, line: out.slice(0, at).split('\n').length, code: h.unit.js.slice(h.index, h.index + 80).split('\n')[0].trim(), message });
  };
  for (const message of scriptProblems(base, out)) failures.push({ rule: 'script', line: 0, code: '', message });
  for (const [rule, re, message] of FORBIDDEN) {
    const had = hits(old, re), has = hits(now, re), isUse = (h) => !isOnlyText(h);
    for (const h of addedHits(had.filter(isUse), has.filter(isUse))) add(failures, rule, h, message);
    for (const h of addedHits(had.filter(isOnlyText), has.filter(isOnlyText))) add(review, rule, h, `${message}. 문자열 안에만 있어 확인이 필요함`);
  }

  const before = definitionsOf(old), after = definitionsOf(now), patterns = [old, now].map(patternTargets);
  for (const name of new Set(before.filter((d) => d.isFunction).map((d) => d.name))) {
    const [had, has] = [before, after].map((list) => list.filter((d) => d.name === name)), message = `기준 문서에 있던 함수를 다시 정의함: ${name}`;
    const isGlobal = had.some((d) => d.isFunction && !d.local);
    // Where the brackets of a script do not pair up, a plain name may belong to a function around it.
    for (const h of addedHits(had.filter((d) => !d.local), has.filter((d) => !d.local))) add(isGlobal && !(h.m.groups.name && h.unit.broken) ? failures : review, 'redefine', h, message);
    const inner = (list) => list.filter((d) => d.local?.isFunction && !d.declares);
    if (had.some((d) => d.local?.isFunction)) for (const h of addedHits(inner(had), inner(has))) add(review, 'redefine', h, message);
    for (const h of addedHits(...patterns.map((list) => list.filter((x) => x.name === name)))) add(review, 'redefine', h, message);
    // The old body under a new name, and something new under the old name.
    const heir = has.find((x) => x.isFunction || !x.local);
    const moved = heir && had.find((d) => d.isFunction && d.body.length > 2 && !has.some((x) => x.body === d.body) && [before, after].map((list) => list.filter((x) => x.isFunction && x.name !== name && x.body === d.body).length).reduce((a, b) => a < b));
    if (moved) add(review, 'redefine', heir, `기준 문서에 있던 함수의 내용이 다른 이름으로 옮겨지고 새 함수가 그 이름을 씀: ${name}`);
  }
  const setsWindow = (units) => hits(units, SETS_WINDOW, true).filter((h) => !scopeAt(h.unit, h.index, h.m[1]));
  for (const h of addedHits(setsWindow(old), setsWindow(now))) add(review, 'redefine', h, 'window 에 값을 넣는 코드가 늘어남. 기준 문서의 함수를 덮는지 확인이 필요함');
  const isNew = (re) => { const known = hits(old, re).map(around); return hits(now, re).filter((h) => !known.includes(around(h))); };
  const marks = isNew(MARKS);
  for (const h of marks) {
    const verdict = judgeMark(h);
    if (verdict === 'fail') add(failures, 'late-mark', h, '이미 그려진 요소를 찾아 표시만 붙임');
    if (verdict === 'review') add(review, 'mark', h, '표시를 붙인 요소가 새로 만든 것인지 확인이 필요함');
  }
  for (const h of isNew(MENTIONS)) {
    if (!marks.some((x) => x.unit === h.unit && x.index <= h.index && h.index < x.index + x.m[0].length)) add(review, 'mark', h, '표시 이름을 쓰는 코드가 늘어남. 표시를 붙이는지 확인이 필요함');
  }
  for (const h of addedHits(hits(old, MOVES), hits(now, MOVES))) add(review, 'dom-insert', h, 'DOM 에 넣는 코드가 늘어남');
  return { failures, review };
}

/** Problems when the script elements of `out` are not those of `base`, or a script now ends too early. */
export function scriptProblems(base, out) {
  [base, out] = [base, out].map(asRead);
  const read = (html) => scanHtml(html).raw.filter((p) => p.name === 'script').map((p) => ({ key: `${attribute(p.attrs, 'src')} ${attribute(p.attrs, 'type')}`, body: html.slice(p.start, p.end) }));
  const old = read(base), now = read(out), problems = [];
  const ends = (html) => (html.match(/<\/script(?=[\s/>])/gi) ?? []).length;
  if (old.length !== now.length) problems.push(`script 요소의 수가 달라짐: ${old.length}개에서 ${now.length}개`);
  else if (ends(base) !== ends(out)) problems.push('스크립트 안의 글이 </script 로 끊김. <\\/script 로 적어야 함');
  else if (old.some((s, i) => s.key !== now[i].key || (s.body !== now[i].body && old.some((o, j) => j !== i && o.body === now[i].body)))) problems.push('script 요소의 순서가 달라짐');
  return problems;
}

/** Ids that a page or its scripts give to elements. An id put together at run time is not among them. The second pattern
 *  finds an id after an attribute with `>` in it, and leaves out a variable of a script that is called id. */
const idsOf = (html) => new Set([/<[a-z][^<>]*?\sid\s*=\s*\\?["']([^"'$\s\\]+)\\?["']/gi, /(?<!(?:[,;({]|\b(?:const|let|var))\s*)\sid=\\?["']([^"'$\s\\]+)\\?["']/g, /\.id\s*=\s*(?:["'`])([^"'`$\s]+)["'`]/g, /setAttribute\(\s*["']id["']\s*,\s*["'`]([^"'`$\s]+)["'`]/g].flatMap((re) => [...html.matchAll(re)].map((x) => x[1])));
/** Ids of the base page that are not in another page made from it. */
export function lostIds(base, out) { const kept = idsOf(asRead(out)); return [...idsOf(asRead(base))].filter((id) => !kept.has(id)); }

// Text that code only compares or looks for makes no element: x === '<p>', x.includes('<p>').
const SOUGHT = /(?:[=!]==?\s*|\bcase\s+|\.\s*(?:includes|indexOf|lastIndexOf|startsWith|endsWith|split|search|match|replace(?:All)?)\s*\(\s*)(["'`])(?:\\.|(?!\1)[^\\])*\1|(["'`])(?:\\.|(?!\2)[^\\])*\2(?=\s*[=!]==?)/g;
const elementsIn = (s) => (s.replace(SOUGHT, ' ').match(/<[a-z][\w-]*(?=[\s/>])|createElement\s*\(/gi) ?? []).length;
// The last two pages read: addsUnmarked is asked once for each set about the same two pages, which can be large.
const stripped = new Map();
/** A page without the comments of its markup, scripts and styles. An item that is named only there marks nothing. */
export function uncommented(html) {
  html = asRead(html);
  if (stripped.has(html)) return stripped.get(html);
  const markup = (s) => s.replace(/<!--[^]*?-->/g, ' ');
  const code = (js) => { // a comment of markup in a script lies in one string; '<!--' and '-->' in two strings are none
    const mask = maskCode(js), inText = (at, n) => mask.slice(at, at + n) === TEXT.repeat(n);
    return js.replace(/<!--[^]*?-->/g, (c, at) => (inText(at, c.length) ? ' '.repeat(c.length) : c)).split('').filter((_, i) => mask[i] !== COMMENT).join('');
  };
  let out = '', at = 0;
  for (const p of scanHtml(html).raw) {
    const inside = html.slice(p.start, p.end);
    out += markup(html.slice(at, p.start)) + (isCode(p) ? code(inside) : p.name === 'style' ? inside.replace(/\/\*[^]*?\*\//g, ' ') : markup(inside));
    at = p.end;
  }
  out += markup(html.slice(at));
  if (stripped.size > 1) stripped.delete(stripped.keys().next().value);
  stripped.set(html, out);
  return out;
}

/** Whether a change set adds elements while no item of it is named in `out`, the page with the set. */
export function addsUnmarked(base, out, set) {
  const added = set.edits.filter((e) => e.layer !== 'css').reduce((n, e) => n + elementsIn(e.text) - (e.op === 'replace' ? elementsIn(e.find) : 0), 0);
  const named = (html, id) => new RegExp(`(?<![\\w-])${id}(?![\\w-])`).test(html);
  return added > 0 && !set.items.some(({ item }) => named(uncommented(out), item) && !named(uncommented(base), item));
}

/** Marks and lines of rejected change sets found in `out`. Text that the base page or an applied set or an active record
 *  also holds is no trace, nor is a line of `rebuilt`, the page that rebuild() makes from the applied sets and records,
 *  nor the number of an item that an active record puts in. */
export function rejectedTraces({ base, rebuilt = base, out, applied, rejected, records = [] }) {
  [base, rebuilt, out] = [base, rebuilt, out].map(asRead);
  const kept = [base, rebuilt, ...[...applied, ...records.filter((r) => r.active)].flatMap((s) => s.edits.map((e) => e.text))];
  const traces = [];
  for (const set of rejected) {
    const items = set.items.map((x) => x.item).filter((id) => !applied.some((s) => s.items.some((x) => x.item === id)) && !records.some((r) => r.active && r.item === id));
    for (const id of items) {
      const mark = new RegExp(`(?<![\\w-])${id}(?![\\w-])`);
      if (mark.test(out) && !mark.test(base)) traces.push({ item: id, text: id });
    }
    for (const e of set.edits) {
      const own = e.op === 'replace' ? e.find.split(/\r?\n/).map((l) => l.trim()) : [];
      for (const line of e.text.split(/\r?\n/).map((l) => l.trim())) {
        if (/[\p{L}\p{N}]/u.test(line) && !own.includes(line) && out.includes(line) && !kept.some((k) => k.includes(line))) traces.push({ item: items[0] ?? set.items[0].item, text: line });
      }
    }
  }
  return traces;
}

// ---------- the kind of a mark ----------
// `data-mx` says `add` for a new element and `wrap` for one around elements that were there. An element that was there and
// was only changed or moved has its number alone. Which elements were there is known by their ids only, so an element
// without an id that has a number alone may be a changed one or a new one whose kind was left out.

const KINDS = ['add', 'wrap'], EMPTY = /^(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/i;
/** Whether a value is put together at run time. */
const isMade = (value) => /[${+]/.test(value);

const DEPTH = { '{': 1, '}': -1 }, opensCode = (text, i, quote) => text[i] === '{' && (!quote || text[i - 1] === '$');
/** Where a tag ends. In a script a quote may have a backslash before it, and code in braces may hold a `>`. */
function tagEnd(text, from) {
  for (let i = from, quote = '', depth = 0; i < text.length; i++) {
    const c = text[i];
    if (depth || opensCode(text, i, quote)) depth += DEPTH[c] ?? 0;
    else if (quote) quote = c === quote ? '' : quote;
    else if (c === '"' || c === "'") quote = c;
    else if (c === '>') return i + 1;
  }
  return text.length;
}
/** The value of an attribute in the text of a tag, '' for one without a value, undefined when it is not there. */
function valueIn(tag, name) {
  const m = new RegExp(`\\s${name}(?![\\w-])(?:\\s*=\\s*(?:\\\\?(["'])(.*?)\\\\?\\1|\\{\\s*(["'])(.*?)\\3\\s*\\}|([^\\s"'>]+)))?`, 's').exec(tag);
  return m ? m[2] ?? m[4] ?? m[5] ?? '' : undefined;
}
/** What stands directly in the element whose tag ends at a place: { own: its words, spans: where they stand, children: the tags }. Null when its end is not found. */
function contentOf(text, from) {
  const tags = /<(\/?)([a-z][\w-]*)(?=[\s/>])/gi, children = [], spans = [];
  tags.lastIndex = from;
  for (let m, depth = 0, at = from, own = ''; (m = tags.exec(text));) {
    const end = tagEnd(text, tags.lastIndex);
    if (!depth) { own += text.slice(at, m.index); spans.push([at, m.index]); }
    if (m[1] && !depth) return { own: own.trim(), spans, children };
    if (!m[1] && !depth) children.push(text.slice(m.index, end));
    if (m[1]) depth--; else if (!EMPTY.test(m[2]) && text[end - 2] !== '/') depth++;
    tags.lastIndex = at = end;
  }
  return null;
}
/** The tags of a page and its scripts that have a mark, as { tag, end }. A selector in a style or a script is none. */
function markedTags(text) {
  const found = new Map();
  for (const { index } of text.matchAll(/\sdata-mx(?:-item)?(?![\w-])/g)) {
    for (let start = text.lastIndexOf('<', index); start >= 0 && index - start < 5000; start = start ? text.lastIndexOf('<', start - 1) : -1) {
      if (!/^<[a-z][\w-]*\s/i.test(text.slice(start, start + 80))) continue;
      const end = tagEnd(text, start + 1);
      if (end > index) found.set(start, { tag: text.slice(start, end), end });
      break;
    }
  }
  return [...found.values()];
}
const tagName = (tag) => /^<([\w-]+)/.exec(tag)[1];
/** The strings of the scripts of a page: whether a place stands in one, and whether a stretch does from end to end. */
function stringsOf(html) {
  const units = scanHtml(html).raw.filter(isCode).map((p) => ({ ...p, mask: null })), at = (i) => units.find((u) => u.start <= i && i < u.end), maskOf = (u) => u.mask ??= maskCode(html.slice(u.start, u.end));
  return { has: (i) => { const u = at(i); return Boolean(u) && maskOf(u)[i - u.start] === TEXT; }, hold: ([from, to]) => { const u = at(from); return Boolean(u) && maskOf(u).slice(from - u.start, to - u.start) === TEXT.repeat(to - from); } };
}
/** Words that stand in the element itself, when they are written out. In a script, words that leave their string are put together by code. */
function wordsOf(content, end, strings) {
  if (!content || /[$`{}<>]/.test(content.own)) return '';
  const inString = strings.has(end - 1), own = inString ? content.own.replace(/\\[nrt]/g, ' ').replace(/\\(["'`/])/g, '$1') : content.own;
  return inString && (own.includes('\\') || !content.spans.every(strings.hold)) ? '' : own.replace(/\s+/g, ' ').trim().slice(0, 40);
}
/** Whether an element holds nothing but elements that were there. */
const isAround = (content, was) => Boolean(content && !content.own && content.children.length && content.children.every((c) => was.has(valueIn(c, 'id'))));
/** The number of the item, or '' when it is left out or put together at run time. */
const itemIn = (number) => (number && !isMade(number) ? number : '');
/** What the tag of a marked element says against the page: { failure }, { unsure } or {}. `mayBe` tells whether an id may be one that was made at run time. */
function judgeKind(text, { tag, end }, { was, mayBe, strings }) {
  const [id, kind, number] = ['id', 'data-mx', 'data-mx-item'].map((name) => valueIn(tag, name)), content = contentOf(text, end), at = `${number || '항목 번호 없음'} ${id ? `#${id}` : tagName(tag)}`;
  const unsure = { unsure: { item: itemIn(number), what: wordsOf(content, end, strings) || tagName(tag) } }, isOpen = !id || isMade(id) || mayBe(id);
  if (kind === undefined) return was.has(id) ? {} : isOpen ? unsure : { failure: `새 요소에 표시 종류가 없음: ${at}. data-mx="add" 나 "wrap" 을 함께 적어야 함` };
  return isMade(kind) ? unsure : judgeWritten({ id, kind, at, content }, was);
}
function judgeWritten({ id, kind, at, content }, was) {
  if (!KINDS.includes(kind)) return { failure: `표시 종류가 add 나 wrap 이 아님: ${at}. ${kind || '값이 없음'}` };
  if (kind === 'wrap') return {};
  if (was.has(id)) return { failure: `있던 요소를 새 요소로 표시함: ${at}. 바꾸거나 옮긴 요소에는 data-mx-item 만 적음` };
  return isAround(content, was) ? { failure: `있던 요소를 감싼 요소를 새 요소로 표시함: ${at}. data-mx="wrap" 으로 적어야 함` } : {};
}

const SETS_MARK = /\.\s*(?:dataset\s*(?:\.\s*mx(Item)?|\[\s*["'`]mx(Item)?["'`]\s*\])\s*=(?!=)|setAttribute\s*\(\s*["'`]data-mx(-item)?["'`]\s*,)/g;
const NAMES_MARK = /(?<=[{,]\s*)(?:mx(Item)?|["'`]data-mx(-item)?["'`])\s*:(?!:)/g;
/** The marks that a script gives to an element it made, one entry for each element: { kind, number }, the values as they are written. */
function scriptMarks(units) {
  const of = new Map(), put = (h, on, isNumber, from) => {
    const key = `${units.indexOf(h.unit)} ${on}`, value = h.unit.js.slice(from, expressionEnd(h.unit, from)).trim();
    of.set(key, { ...of.get(key), [isNumber ? 'number' : 'kind']: /^(["'`])([^"'`]*)\1$/.exec(value)?.[2] ?? '${}', near: around(h) });
  };
  for (const h of hits(units, SETS_MARK, true)) put(h, `${functionStart(h.unit, h.index)} ${h.unit.js.slice(statementStart(h.unit, h.index), h.index).trim()}`, h.m[1] ?? h.m[2] ?? h.m[3], h.index + h.m[0].length);
  for (const h of hits(units, NAMES_MARK, true)) put(h, `{ ${h.unit.within[h.index]}`, h.m[1] ?? h.m[2], h.index + h.m[0].length);
  return [...of.values()].filter((x) => x.number !== undefined || !KINDS.includes(x.kind));
}

/** What a mark that a script gives says, like judgeKind(). */
function judgeScript({ kind, number }) {
  if (KINDS.includes(kind)) return {};
  if (kind === undefined || isMade(kind)) return { unsure: { item: itemIn(number), what: '실행 중에 만든 요소' } };
  const item = itemIn(number);
  return { failure: `표시 종류가 add 나 wrap 이 아님: 스크립트의 ${kind || '빈 값'}${item && `. ${item}`}` };
}
/** The beginnings of the ids that a page puts together at run time, such as `row-${id}`. An id that begins like one may be any of them. */
const madeIds = (page) => [...page.matchAll(/\sid\s*=\s*\\?["']([^"'$\s]*)(?:\$\{|["']\s*\+)|\.id\s*=\s*(?:`([^`$]*)\$\{|["']([^"']*)["']\s*\+)/g)].map((m) => m[1] ?? m[2] ?? m[3]).filter(Boolean);

/**
 * Whether the kinds of the marks that `out` adds to `base` fit the page. `failures` contradict it for certain. `unsure` are
 * elements of which nobody can tell whether they are new: { item, what }, `what` being its words or its tag.
 */
export function markKinds(base, out) {
  const before = uncommented(base), after = uncommented(out), was = idsOf(before), made = madeIds(before);
  const mayBe = (id) => made.some((lead) => id.startsWith(lead)) || new RegExp(`["'\`]${quote(id)}["'\`]`).test(before);
  const strings = stringsOf(after), old = scriptMarks(codeUnits(asRead(base))).map((x) => x.near), added = scriptMarks(codeUnits(asRead(out))).filter((x) => !old.includes(x.near));
  const said = [...markedTags(after).filter((x) => !before.includes(x.tag)).map((x) => judgeKind(after, x, { was, mayBe, strings })), ...added.map(judgeScript)];
  const seen = new Set(), once = (u) => { const key = `${u.item} ${u.what}`; return !seen.has(key) && seen.add(key); };
  return { failures: [...new Set(said.flatMap((x) => x.failure ?? []))], unsure: said.flatMap((x) => x.unsure ?? []).filter(once) };
}
/** What a writer is told about a mark that nobody can judge. The reports say it in their own words. */
export const unsureLine = ({ item, what }) => `표시 종류를 확인하지 못함: ${item || '항목 번호 없음'} '${what}'. 새 요소면 data-mx="add" 를, 감싼 요소면 "wrap" 을 더함. 있던 요소면 그대로 둠`;

// ---------- the title of the document ----------

// What the value of a title may do besides being a value: give a value to something else, or call something.
const CHANGES_MORE = /(?<![=!<>])=(?![=>])|\+\+|--|\bdelete\b|\bnew\s+[\w$.]+(?![\w$.]|\s*\()/;
const CALLS = /[\p{ID_Continue}$.?]*(?:(?<=[\p{ID_Continue}$)\]}.])\s*\(|(?<=[\p{ID_Continue}$)\]])\s*`)/gu;
/**
 * A page without the text of its title (each page of a file of single-mockup has one) and without the statements `document.title = ...`. The calls in their values stay,
 * because a call can change the screen. Spaces of code between them do not count.
 */
export function outsideTitle(html) {
  html = asRead(html);
  const { tags, raw } = scanHtml(html), titled = new Set(), inSvg = (at) => tags.filter((t) => t.name === 'svg' && t.start < at).reduce((n, t) => n + (t.closing ? -1 : 1), 0) > 0;
  const isFirst = (at) => { const root = tags.findLast((t) => t.name === 'html' && !t.closing && t.start < at)?.start; return !titled.has(root) && titled.add(root); };
  let out = '', at = 0;
  for (const p of raw) {
    const inside = html.slice(p.start, p.end), isTitle = p.name === 'title' && !inSvg(p.start) && isFirst(p.start);
    out += html.slice(at, p.start) + (isTitle ? '' : isCode(p) ? withoutTitles(inside) : inside);
    at = p.end;
  }
  return out + html.slice(at);
}
function withoutTitles(js) {
  const unit = readCode(js), gone = new Set();
  for (const { 0: text, index } of unit.code.matchAll(/(?<![\p{ID_Continue}$.])(?:window\s*\.\s*)?document\s*\.\s*title\s*\+?=(?!=)/gu)) {
    const from = index + text.length, end = expressionEnd(unit, from);
    const value = unit.code.slice(from, end);
    if (CHANGES_MORE.test(value)) continue;
    for (let i = index; i < end + (unit.code[end] === ';'); i++) gone.add(i);
    for (const { 0: call, index: i } of value.matchAll(CALLS)) {
      const open = from + i + call.length - 1, close = call.endsWith('(') ? closeOf(unit, open) : unit.code.indexOf('`', open + 1);
      for (let k = from + i; k <= close; k++) gone.delete(k);
    }
  }
  return js.split('').filter((c, i) => !gone.has(i) && (unit.mask[i] === TEXT || !/\s/.test(c))).join('');
}
