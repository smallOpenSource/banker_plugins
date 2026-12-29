// preview-compare.mjs: compares two measured pages element by element. The check of the recommended and the approved set
// (preview.mjs) and the comparison with the final page use the same functions. No browser is needed.
//   compareElements(before, after, { pair, prefer })   differences of two elements documents (plan 7.3), each a root or
//                                                      derived from one, with the largest shift under each root
//   itemElements                  the elements that an item means in a page, for its boxes
//   interactions, sideEffects     what a set of changes did to an item, or to elements that no item names
//   residualPixels                changed pixels that no recorded difference explains
//   refusal, judge, entryVerdict  whether a difference is `expected`, and the verdict of an item
//   rowsIn, rowsByQuestion, tellRows   the answers that a reviewer wrote into a list of differences, each with the one it is about
//   removable, afterRemoval       which records a mismatch takes out, and which page is kept after the regression test
//
// Pairs: `preview-approved` (what the user saw and the approved set) forgives small sizes and does not judge positions;
// `approved-final` (the approved set and the final page) forgives half a pixel only.
// Elements that are hidden in both pages are compared by existence, text and graphic, not by looks.
import { decodePng } from '../png.mjs';
import { PfError } from './run-state.mjs';
import { APPROVAL_REASONS, LAYOUT_PROPS, STYLE_PROPS, groupBy } from './schema.mjs';

const EXACT = 0.5, SIZE_PX = 4, SIZE_SHARE = 0.05; // CSS pixels and share; assumptions of the plan
const NOISE = 8; // a channel difference up to this is not a change

export const placeOf = (e) => `${e.screen}:${e.state}${e.probe ? `#${e.probe}` : ''}`;
const plain = (property) => property.replace(/^::(before|after)\./, '');

// ---------- the answers of a reviewer ----------

/** The rows of a file that a reviewer filled in. One without a list is not written over: it may hold the answers. */
export function rowsIn(doc, file) {
  if (!Array.isArray(doc?.candidates)) throw new PfError(`${file} 에 candidates 목록이 없음. { "schemaVersion": 1, "candidates": [...] } 꼴로 고치고 다시 실행`);
  return doc.candidates.filter((r) => r && typeof r === 'object');
}
const GONE = '지금 목록에 없는 차이의 것(값이나 원인이 바뀌었거나 차이가 없어짐)';
/**
 * Which question each row answers now. Whoever fills in the file may write it again and lose or spoil `key`. Then the row
 * still counts when what was judged, `idOf(row)`, is that of one question and no other; a question with `keyOnly` holds
 * more than its row shows. Nothing is guessed: a key and a text that name two questions, or two answers to one, are no
 * answer. `said(row)` is the answer as text, '' without one. Returns { of: Map of key to row, gone: rows of no question,
 * lost: [{ row, why }] with the answers that count for nothing }.
 */
export function rowsByQuestion(rows, questions, { idOf, said }) {
  const byKey = new Map(questions.map((q) => [q.key, q])), byId = groupBy(questions, idOf), claims = new Map(), of = new Map(), gone = [], lost = [];
  for (const row of rows) {
    const named = byKey.get(row.key), fit = byId.get(idOf(row)) ?? [], sure = named ? !fit.length || fit.includes(named) : fit.length === 1 && !fit[0].keyOnly;
    if (sure) { const { key } = named ?? fit[0]; claims.set(key, [...(claims.get(key) ?? []), row]); }
    else if (!fit.length) gone.push(row);
    else lost.push({ row, why: named ? 'key 와 나머지 칸이 서로 다른 차이를 가리킴' : 'key 가 맞지 않고, 나머지 칸으로는 어느 차이인지 하나로 정해지지 않음' });
  }
  for (const [key, own] of claims) {
    const answers = own.filter(said);
    if (new Set(answers.map(said)).size > 1) lost.push(...answers.map((row) => ({ row, why: '한 차이에 서로 다른 답이 있음' })));
    else of.set(key, answers[0] ?? own[0]);
  }
  return { of, gone, lost: lost.filter((x) => said(x.row)) };
}
export const goneRows = (rows) => rows.map((row) => ({ row, why: GONE }));
/** One line for each reason why answers were taken out of `file`, or ''. The file has no such row afterwards, so it is said once. */
export function tellRows(file, lost, nameOf) {
  const lines = [...groupBy(lost, (x) => x.why)].map(([why, list]) => `${file} 에서 비운 답 ${list.length}건: ${list.slice(0, 3).map((x) => nameOf(x.row)).join(' / ')}${list.length > 3 ? ` 외 ${list.length - 3}건` : ''}. 까닭: ${why}`);
  return lines.length ? `${lines.join('\n')}\n이 프로그램이 한 일이라 사용자에게 묻지 않고 이어 감. 다시 답할 차이가 있으면 이 명령이 알림\n` : '';
}

// ---------- reading a document ----------

/** Map of place to its elements in page order: { e, style, before, after, parent, children }. */
export function readPages(doc) {
  const styled = (p) => p && { ...p, style: doc.styles[p.style] };
  const nodes = doc.items.map((e) => ({ e, style: doc.styles[e.style], before: styled(e.before), after: styled(e.after), parent: null, children: [] }));
  const pages = new Map();
  nodes.forEach((n) => {
    if (n.e.dom.parent !== null) { n.parent = nodes[n.e.dom.parent]; n.parent.children.push(n); }
    const at = placeOf(n.e);
    if (!pages.has(at)) pages.set(at, []);
    pages.get(at).push(n);
  });
  return pages;
}

// ---------- which element is which ----------

const deep = (n) => (n.deep ??= [n.e.text, n.e.graphic ?? '', ...n.children.map(deep)].filter(Boolean).join(' '));
const classed = (n) => `${n.e.dom.tag}.${n.e.dom.classes.join('.')}`;
const STRONG = [(n) => `${classed(n)} ${deep(n)}`, (n) => `${classed(n)} ${n.e.text}`, (n) => n.e.text && `${n.e.dom.tag} ${n.e.text}`];
const WEAK = [classed, (n) => n.e.dom.tag];

/** Map of the elements of one page to those of another: by id, by mark, then by tag, class and text among siblings. */
export function pairNodes(a, b) {
  const to = new Map(), taken = new Set();
  const put = (x, y) => { to.set(x, y); taken.add(y); };
  const single = (list, key) => {
    const found = new Map();
    for (const n of list) { const k = key(n); if (k) found.set(k, found.has(k) ? null : n); }
    return found;
  };
  const byUnique = (key) => {
    const others = single(b.filter((n) => !taken.has(n)), key);
    for (const [k, x] of single(a.filter((n) => !to.has(n)), key)) if (x && others.get(k)) put(x, others.get(k));
  };
  const walk = (keys) => {
    for (const x of a) { // a parent stands before its children
      const y = to.get(x);
      if (!y) continue;
      for (const key of keys) {
        const waiting = new Map();
        // An element that has a mark only now is often a new one, so it is the last choice.
        for (const c of y.children.filter((n) => !taken.has(n)).sort((p, q) => Boolean(p.e.item) - Boolean(q.e.item))) {
          const k = key(c);
          if (k) waiting.set(k, [...(waiting.get(k) ?? []), c]);
        }
        for (const c of x.children) if (!to.has(c) && waiting.get(key(c))?.length) put(c, waiting.get(key(c)).shift());
      }
    }
  };
  byUnique((n) => n.e.dom.id && `#${n.e.dom.id}`);
  byUnique((n) => !n.e.selector.includes(' > ') && n.e.selector); // an attribute that only this element has
  byUnique((n) => n.e.item && `${n.e.item} ${classed(n)} ${deep(n)}`);
  byUnique((n) => n.e.item && `${n.e.item} ${classed(n)}`);
  walk(STRONG);
  byUnique((n) => deep(n) && `${classed(n)} ${deep(n)}`); // moved to another parent
  walk([...STRONG, ...WEAK]);
  return to;
}

/** Both pages of a place as one tree of { a, b, parent, kids, diffs }; `a` or `b` is null for a lost or a new element. */
function unitsOf(a, b) {
  const to = pairNodes(a, b), of = new Map(), units = [];
  const add = (x, y) => { const u = { a: x, b: y, parent: null, kids: [], diffs: [] }; units.push(u); if (x) of.set(x, u); if (y) of.set(y, u); };
  for (const x of a) add(x, to.get(x) ?? null);
  for (const y of b) if (!of.has(y)) add(null, y);
  for (const u of units) {
    const up = (u.a ?? u.b).parent;
    if (up) { u.parent = of.get(up); u.parent.kids.push(u); }
  }
  return units;
}

// ---------- differences ----------

const round = (n) => Math.round(n * 100) / 100;
const WORD_ATTRS = ['placeholder', 'aria-label', 'title', 'alt', 'value', 'checked', 'selected', 'aria-expanded', 'aria-pressed'];
/** Own text, followed by the attributes that differ. Both count as the text of an element. */
const wordsOf = (e, names) => [e.text, ...names.map((n) => `[${n}=${e.attrs[n] ?? null}]`)].filter(Boolean).join(' ');

/** A transform without the part that follows the size of the element, as in translateX(-50%). */
function sameTransform(u) {
  const read = (n) => /^matrix\(([^)]+)\)$/.exec(n.style.transform)?.[1].split(',').map(Number);
  const [p, q] = [read(u.a), read(u.b)];
  if (!p || !q || p.slice(0, 4).some((v, i) => v !== q[i])) return false;
  return [['w', 4], ['h', 5]].every(([side, i]) => Math.abs(p[i] - q[i]) <= 0.1 || (u.a.e.rect[side] && u.b.e.rect[side] && Math.abs(p[i] / u.a.e.rect[side] - q[i] / u.b.e.rect[side]) < 0.005));
}

const outOfFlow = (n) => ['absolute', 'fixed'].includes(n.style.position);
/** How far an element moved inside its parent. One out of the flow stands still when it does so in the page. */
function shiftOf(u, top) {
  const at = (n, base) => ({ x: n.e.rect.x - (base?.e.rect.x ?? 0), y: n.e.rect.y - (base?.e.rect.y ?? 0) });
  const [p, q] = [at(u.a, u.a.parent), at(u.b, u.b.parent)], [r, s] = [at(u.a, top.a), at(u.b, top.b)];
  const free = outOfFlow(u.a) || outOfFlow(u.b);
  return ['x', 'y'].map((k) => (free && Math.abs(r[k] - s[k]) <= EXACT ? [k, 0, 0] : [k, p[k], q[k]]));
}

/** -1 when p stands before q on the screen, 1 after it, 0 when they lie on each other. */
function side(p, q) {
  const overlap = Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y);
  if (overlap < Math.min(p.h, q.h) / 2) return Math.sign(p.y + p.h / 2 - q.y - q.h / 2);
  const beside = Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x);
  return beside < Math.min(p.w, q.w) / 2 ? Math.sign(p.x + p.w / 2 - q.x - q.w / 2) : 0;
}
/** The fewest children whose place among their siblings changed: [[unit, place before, place after]]. */
function reordered(kids) {
  const rank = (which) => new Map([...kids].sort((u, v) => side(u[which].e.rect, v[which].e.rect) || kids.indexOf(u) - kids.indexOf(v)).map((u, i) => [u, i + 1]));
  const inRow = (which) => kids.every((u, i) => !i || side(kids[i - 1][which].e.rect, u[which].e.rect) < 0);
  const byPlace = (which) => [...kids].sort((u, v) => u[which].e.rect.y - v[which].e.rect.y || u[which].e.rect.x - v[which].e.rect.x);
  const now = byPlace('b');
  if ((inRow('a') && inRow('b')) || byPlace('a').every((u, i) => u === now[i])) return [];
  const against = new Map(kids.map((u) => [u, new Set()]));
  kids.forEach((u, i) => {
    for (const v of kids.slice(i + 1)) if (side(u.a.e.rect, v.a.e.rect) * side(u.b.e.rect, v.b.e.rect) < 0) { against.get(u).add(v); against.get(v).add(u); }
  });
  const [was, is] = [rank('a'), rank('b')], moved = [];
  for (;;) {
    const [u, rivals] = [...against].reduce((m, x) => (x[1].size > m[1].size ? x : m));
    if (!rivals.size) return moved;
    moved.push([u, was.get(u), is.get(u)]);
    for (const v of rivals) against.get(v).delete(u);
    against.set(u, new Set());
  }
}

/** Every difference of one place with the narrow limits, in the `diffs` of its unit. */
function measureDifferences(units, place) {
  const top = units.find((u) => !u.parent);
  const add = (u, property, before, after) => {
    if (before === after) return;
    const n = u.a ?? u.b;
    u.diffs.push({ ...place, selector: n.e.selector, property, before: before === null ? null : String(before), after: after === null ? null : String(after), unit: u, root: null });
  };
  for (const u of units) {
    const shown = [u.a, u.b].map((n) => Boolean(n?.e.visible));
    if (!u.a || !u.b) { if (!u.parent || (u.parent.a && u.parent.b)) add(u, 'exists', String(Boolean(u.a)), String(Boolean(u.b))); continue; }
    if (shown[0] !== shown[1]) {
      const up = u.parent && [u.parent.a, u.parent.b].map((n) => n.e.visible);
      if (!up || up[0] === up[1]) add(u, 'exists', String(shown[0]), String(shown[1]));
      continue;
    }
    const attrs = WORD_ATTRS.filter((n) => (u.a.e.attrs[n] ?? null) !== (u.b.e.attrs[n] ?? null));
    add(u, 'text', wordsOf(u.a.e, attrs), wordsOf(u.b.e, attrs));
    add(u, 'graphic', u.a.e.graphic, u.b.e.graphic);
    if (!shown[0]) continue;
    for (const p of STYLE_PROPS) if (p !== 'order' && !(p === 'transform' && sameTransform(u))) add(u, p, u.a.style[p], u.b.style[p]);
    for (const name of ['before', 'after']) {
      const [p, q] = [u.a[name], u.b[name]];
      if (!p && !q) continue;
      add(u, `::${name}.content`, p?.content ?? 'none', q?.content ?? 'none');
      if (!p || !q) continue;
      for (const s of ['w', 'h']) if (Math.abs(p[s] - q[s]) > EXACT) add(u, `::${name}.${s}`, p[s], q[s]);
      for (const s of STYLE_PROPS) add(u, `::${name}.${s}`, p.style[s], q.style[s]);
    }
    for (const s of ['w', 'h']) if (Math.abs(u.a.e.rect[s] - u.b.e.rect[s]) > EXACT) add(u, s, u.a.e.rect[s], u.b.e.rect[s]);
    if (!u.parent) continue;
    if (u.parent.a !== u.a.parent || u.parent.b !== u.b.parent) { add(u, 'order', `${u.a.parent.e.selector} 안`, `${u.b.parent.e.selector} 안(부모가 바뀜)`); continue; }
    for (const [k, p, q] of shiftOf(u, top)) if (Math.abs(p - q) > EXACT) add(u, k, round(p), round(q));
  }
  for (const u of units) {
    const kids = u.kids.filter((k) => k.a?.e.visible && k.b?.e.visible && k.a.parent === u.a && k.b.parent === u.b);
    if (kids.length > 1) for (const [k, was, is] of reordered(kids)) add(k, 'order', `${was}번째`, was === is ? `${is}번째(겹침이 바뀜)` : `${is}번째`);
  }
}

// ---------- causes ----------

const INHERITED = ['color', 'fontSize', 'fontWeight', 'fontFamily', 'lineHeight', 'letterSpacing', 'textAlign', 'fill', 'stroke'];
const FOLLOW_COLOR = ['borderColor', 'outline', 'fill'];
const RESIZES = ['text', 'graphic', 'content', 'fontSize', 'fontWeight', 'fontFamily', 'lineHeight', 'letterSpacing']; // by an amount that cannot be foreseen
const PUSHES = ['w', 'h', 'exists', 'padding', 'borderWidth'];
const FOLLOWERS = ['w', 'h', 'x', 'y', 'margin', 'inset'];
const AXIS = { x: 'w', y: 'h', w: 'w', h: 'h' };

const px = (v) => Number.parseFloat(v) || 0;
/** [top, right, bottom, left] of a shorthand value. */
const sides = (value) => { const v = (value ?? '').split(' ').map(px); return [v[0], v[1] ?? v[0], v[2] ?? v[0], v[3] ?? v[1] ?? v[0]]; };
const ofAxis = ([top, right, bottom, left], axis) => (axis === 'w' ? [right, left] : [top, bottom]);
/** How much a difference can move or stretch what lies beside, around or inside its element, in CSS pixels. */
function reach(d, axis) {
  const name = plain(d.property);
  if (name === axis) return Math.abs(d.after - d.before);
  if (['padding', 'borderWidth', 'margin'].includes(name)) {
    const [p, q] = [d.before, d.after].map((v) => ofAxis(sides(v), axis));
    return Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]);
  }
  if (name === 'gap') {
    const [p, q] = [d.before, d.after].map((v) => { const g = v.split(' ').map(px); return axis === 'w' ? g[1] ?? g[0] : g[0]; });
    return Math.abs(p - q) * Math.max(0, d.unit.kids.length - 1);
  }
  if (name === 'exists') {
    const n = d.unit.b?.e.visible ? d.unit.b : d.unit.a ?? d.unit.b, gaps = (d.unit.parent?.b ?? d.unit.parent?.a)?.style.gap.split(' ').map(px) ?? [0];
    if (outOfFlow(n) || !n.e.visible) return 0;
    return n.e.rect[axis] + ofAxis(sides(n.style.margin), axis).reduce((s, v) => s + Math.abs(v), 0) + (axis === 'w' ? gaps[1] ?? gaps[0] : gaps[0]);
  }
  return 0;
}

const depthOf = (u) => { let n = 0; for (let p = u.parent; p; p = p.parent) n++; return n; };

/**
 * Gives every difference its root: itself, or the difference it follows from. A shift or a size follows only from a
 * neighbour, a parent or a content that changed by at least as much; so a small declared change cannot hide a large
 * undeclared one. A shift of an element is never derived when a layout property of it or of its parent changed.
 * `prefer(d)` names differences to take as roots first, for example the declared ones.
 */
function findRoots(units, prefer) {
  const all = units.flatMap((u) => u.diffs), done = (d) => d.root !== null, resized = new Map();
  const settle = (d, root) => {
    d.root = root;
    if (d !== root && ['w', 'h'].includes(d.property)) resized.set(root, (resized.get(root) ?? new Set()).add(d.selector));
  };
  for (const u of units) { // parents come before their children except for new elements, which have one difference only
    for (const d of u.diffs.filter((x) => !FOLLOWERS.includes(plain(x.property)))) {
      const name = plain(d.property), holders = d.property === name ? [u.parent] : [u];
      const same = INHERITED.includes(name) && holders[0]?.diffs.find((x) => x.property === name && x.before === d.before && x.after === d.after);
      const color = FOLLOW_COLOR.includes(name) && u.diffs.find((x) => x.property === 'color');
      d.root = same?.root ?? (color?.root && d.before.includes(color.before) && d.before.split(color.before).join(color.after) === d.after ? color.root : d);
    }
  }

  // A cause that is no size itself, such as a longer text, pushes through an element that it made larger.
  const pushed = (root, d) => PUSHES.includes(plain(root.property)) || (['x', 'y'].includes(d.property) && [...(resized.get(root) ?? [])].some((s) => s !== d.selector));
  const flow = (u) => !outOfFlow(u.b ?? u.a);
  function sourcesOf(d) {
    const u = d.unit, name = plain(d.property), up = u.parent, out = [];
    const take = (list, axis, names) => { for (const x of list) if (x !== d && done(x) && names.includes(x.property)) { const n = reach(x, axis); if (n) out.push([n, x.root]); } };
    if (name !== d.property) { // the size of ::before or ::after
      const own = u.diffs.filter((x) => x !== d && done(x) && x.property.startsWith(d.property.slice(0, d.property.indexOf('.') + 1)));
      for (const x of own) if (RESIZES.includes(plain(x.property)) || ['padding', 'borderWidth', 'display'].includes(plain(x.property))) out.push([Infinity, x.root]);
      take(u.diffs, name, ['w', 'h']);
      return out;
    }
    if (['w', 'h'].includes(name)) {
      for (const x of u.diffs) if (done(x) && RESIZES.includes(plain(x.property))) out.push([Infinity, x.root]);
      take(u.diffs, name, ['padding', 'borderWidth', 'gap']);
      const own = u.diffs.find((x) => x.property === 'w' && done(x));
      if (name === 'h' && own && u.b.e.text) out.push([Infinity, own.root]); // the text breaks at other places
      for (const k of u.kids.filter(flow)) take(k.diffs, name, [name, 'exists', 'margin']);
      if (up) take(up.diffs, name, [name, 'padding', 'borderWidth']);
      if (up && /flex|grid|table/.test((up.b ?? up.a).style.display)) for (const k of up.kids.filter((x) => x !== u && flow(x))) take(k.diffs, name, [name, 'exists']);
      return out;
    }
    const stopped = ['x', 'y'].includes(name) && ([u, up].some((x) => x.diffs.some((y) => LAYOUT_PROPS.includes(y.property) && y.property !== 'order')) || up.kids.some((k) => k.diffs.some((x) => x.property === 'order')));
    if (stopped || !up) return out;
    for (const axis of name in AXIS ? [AXIS[name]] : ['w', 'h']) {
      take(u.diffs, axis, [axis]);
      take(up.diffs, axis, [axis, 'padding', 'borderWidth']);
      for (const k of up.kids.filter((x) => x !== u && flow(x))) take(k.diffs, axis, [axis, 'exists']);
    }
    return out.filter(([, root]) => pushed(root, d));
  }
  const need = (d) => (plain(d.property) in AXIS ? Math.abs(d.after - d.before) : Math.max(...sides(d.before).map((v, i) => Math.abs(v - sides(d.after)[i]))));

  for (let left = all.filter((d) => !done(d)); left.length; left = left.filter((d) => !done(d))) {
    const wanted = left.filter(prefer);
    for (const d of wanted) settle(d, d);
    let found = wanted.length > 0;
    for (const d of left.filter((x) => !done(x))) {
      const sources = sourcesOf(d);
      if (!sources.length || need(d) > sources.reduce((s, [n]) => s + n, 0) + 1) continue;
      settle(d, sources.reduce((m, x) => (x[0] > m[0] ? x : m))[1]);
      found = true;
    }
    if (found) continue;
    // Nothing more follows from what is known, so new roots are needed. A width comes from outside, a height from inside.
    const sizes = left.filter((d) => ['w', 'h'].includes(plain(d.property)));
    if (!sizes.length) { for (const d of left) d.root = d; break; }
    const best = (list, sign) => {
      const depths = new Map(list.map((d) => [d, depthOf(d.unit) * sign])), first = Math.min(...depths.values()), parents = new Set();
      for (const d of list) if (depths.get(d) === first && !parents.has(d.unit.parent)) { parents.add(d.unit.parent); d.root = d; }
    };
    const widths = sizes.filter((d) => plain(d.property) === 'w');
    if (widths.length) best(widths, 1); else best(sizes, -1);
  }
}

/** Drops what the first pair does not judge: positions, layout values and small sizes. */
function forgive(diffs) {
  const small = (d) => { const by = Math.abs(d.after - d.before); return by <= SIZE_PX || by <= SIZE_SHARE * Math.max(d.before, d.after); };
  const kept = diffs.filter((d) => !['x', 'y'].includes(d.property) && (!LAYOUT_PROPS.includes(plain(d.property)) || d.property === 'order') && !(['w', 'h'].includes(plain(d.property)) && small(d)));
  return [...new Set([...kept, ...kept.map((d) => d.root)])];
}

/**
 * Differences of two documents at every place that both have. A difference has `root` (itself when it is a cause) and
 * `unit` with its elements in both pages. `derivedShifts` has the largest shift under each root in each place.
 */
export function compareElements(before, after, { pair, prefer = () => false }) {
  const [A, B] = [readPages(before), readPages(after)], differences = [], derivedShifts = [], units = new Map(), skipped = [];
  for (const at of new Set([...A.keys(), ...B.keys()])) {
    const { screen, state, probe } = (A.get(at) ?? B.get(at))[0].e;
    if (!A.has(at) || !B.has(at)) { skipped.push({ screen, state, probe, reason: '한쪽에서 재생하지 못함' }); continue; }
    const here = unitsOf(A.get(at), B.get(at));
    measureDifferences(here, { screen, state, probe });
    findRoots(here, prefer);
    units.set(at, here);
    const all = here.flatMap((u) => u.diffs), shifts = new Map();
    for (const d of all) if (d.root !== d && ['x', 'y'].includes(d.property)) shifts.set(d.root, Math.max(shifts.get(d.root) ?? 0, Math.abs(d.after - d.before)));
    if (pair === 'approved-final') for (const [root, maxPx] of shifts) derivedShifts.push({ screen, state, probe, cause: { selector: root.selector, property: root.property }, maxPx: round(maxPx) });
    differences.push(...(pair === 'approved-final' ? all : forgive(all)));
  }
  return { differences, derivedShifts, units, skipped };
}

// ---------- candidates of a set of changes ----------

/** Whether an element belongs to an item: marked with it, inside such an element, or one that the item names. */
export function belongs(unit, item, targets) {
  if (targets.has(unit)) return true;
  for (let n = unit.a ?? unit.b; n; n = n.parent) if (n.e.item === item.id) return true;
  for (let n = unit.b; n; n = n.parent) if (n.e.item === item.id) return true;
  return false;
}
/**
 * The elements of a page that an item means: those with its mark, not again inside such an element, and those its
 * selectors name. With `original`, the elements of the page before the change, a named element is followed to where it
 * is now, because its own selector may fit another element there. Both are lists of readPages().
 */
export function itemElements(item, nodes, original = null) {
  const marked = new Set(nodes.filter((n) => n.e.item === item.id)), inside = (n) => { for (let up = n.parent; up; up = up.parent) if (marked.has(up)) return true; return false; };
  const to = original && pairNodes(original, nodes), at = (list, selector) => list.find((n) => n.e.selector === selector);
  const named = item.selectors.map((s) => { const was = original && at(original, s); return was ? to.get(was) : at(nodes, s); }).filter(Boolean);
  return [...new Set([...marked, ...named])].filter((n) => !inside(n));
}
/** The units of a comparison whose element is named by the item in the page before its change. */
function targetUnits(units, item, original) {
  const named = original ? new Set(original.filter((n) => item.selectors.includes(n.e.selector))) : null;
  if (!named) return new Set(units.filter((u) => u.a && item.selectors.includes(u.a.e.selector)));
  const nodes = units.map((u) => u.a).filter(Boolean), to = pairNodes(original, nodes), wanted = new Set([...named].map((n) => to.get(n)));
  return new Set(units.filter((u) => u.a && wanted.has(u.a)));
}

const FONT = ['fontSize', 'fontWeight', 'fontFamily', 'lineHeight', 'letterSpacing'];
const drawn = ({ style }) => `${/^(transparent|rgba\(.*, 0\))?$/.test(style.backgroundColor) ? '' : style.backgroundColor}${style.backgroundImage === 'none' ? '' : style.backgroundImage}`;
/**
 * Leaves out what a cause outside the item did once more to elements inside an element of the item that has it already.
 * A new text size stands for the line height and the sizes that follow from it. A text color on a background of its
 * own can be read or not by itself, so each such background keeps one entry.
 */
function withoutRepeats(list) {
  const of = groupBy(list, (d) => d.unit), grounds = [];
  const sameCause = (d, e) => e.root === d.root || (e.root.unit === d.root.unit && [d, e].every((x) => FONT.includes(x.root.property)));
  const scaled = (d, e) => e.property === 'fontSize' && Math.abs(px(d.after) / px(d.before) - px(e.after) / px(e.before)) < 0.02;
  const says = (e, d) => {
    if (e === d || !sameCause(d, e)) return false;
    if (d.property === 'lineHeight' && scaled(d, e)) return true;
    if (['w', 'h'].includes(d.property) && (e.unit !== d.unit || FONT.includes(e.property))) return true;
    return e.unit !== d.unit && e.property === d.property;
  };
  return list.filter((d) => {
    let ground = '';
    for (let u = d.unit; u; u = u.parent) {
      if ((of.get(u) ?? []).some((e) => says(e, d))) {
        if (!ground || !['color', 'fill', 'stroke'].includes(d.property) || grounds.some((g) => g.root === d.root && g.property === d.property && g.ground === ground)) return false;
        grounds.push({ root: d.root, property: d.property, ground });
        return true;
      }
      ground ||= drawn(u.b ?? u.a);
    }
    return true;
  });
}

/**
 * What the set did to the elements of one item: the differences between the item alone and the set, except those that
 * follow from another difference of the same item. A cause outside the item, such as a new color of its parent, is the
 * work of another item, so what follows from it counts here, once for the topmost element of the item that it reaches.
 */
export function interactions({ item, single, combined, current = null }) {
  const { differences, units } = compareElements(single, combined, { pair: 'preview-approved' }), original = current && readPages(current), out = [];
  const lost = (u) => Boolean(u.a?.e.visible && !u.b?.e.visible);
  for (const [at, here] of units) {
    const targets = targetUnits(here, item, original?.get(at)), own = new Set(here.filter((u) => belongs(u, item, targets)));
    const withColor = (d) => FOLLOW_COLOR.includes(d.property) && d.unit.diffs.some((x) => x.property === 'color' && x.root === d.root);
    out.push(...withoutRepeats(differences.filter((d) => own.has(d.unit) && (d.root === d || !(own.has(d.root.unit) || withColor(d))))));
    // An element that went away together with its parent has no difference of its own yet.
    for (const u of own) {
      if (!lost(u) || u.diffs.some((d) => d.property === 'exists')) continue;
      let up = u.parent;
      while (up && !(own.has(up) && lost(up))) up = up.parent;
      if (up) continue;
      const { screen, state, probe, selector } = u.a.e, d = { screen, state, probe, selector, property: 'exists', before: 'true', after: 'false', unit: u };
      out.push(Object.assign(d, { root: d }));
    }
  }
  return out;
}

/** What the set did to elements that belong to none of its items: root differences between the current page and the set. */
export function sideEffects({ items, current, combined }) {
  const { differences, units } = compareElements(current, combined, { pair: 'preview-approved' });
  const targets = new Map([...units].map(([at, here]) => [at, items.map((item) => [item, targetUnits(here, item, null)])]));
  return differences.filter((d) => d.root === d && !targets.get(placeOf(d)).some(([item, own]) => belongs(d.unit, item, own)));
}

// ---------- pixels that nothing explains ----------

/** How far the shadow and the outline of an element reach outside it. */
function spreadOf({ style }) {
  const shadows = (style.boxShadow ?? '').replace(/\w+\([^)]*\)/g, '').split(',').map((s) => (s.includes('inset') ? [] : s.match(/-?[\d.]+px/g) ?? []).map((v) => Math.abs(px(v))));
  const shadow = Math.max(0, ...shadows.map(([x = 0, y = 0, blur = 0, spread = 0]) => Math.max(x, y) + blur + spread));
  const outline = /\bnone\b/.test(style.outline ?? 'none') ? 0 : px(/[\d.]+px/.exec(style.outline)?.[0]) + Math.max(0, px(style.outlineOffset));
  return Math.ceil(Math.max(shadow, outline)) + 1;
}
const grow = (r, by) => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by });

/** The areas that the recorded differences explain, in CSS pixels of the page: { cover, spare }, spare being taken back. */
function explained(units, recorded) {
  const areas = [];
  for (const u of units) {
    const own = recorded.filter((d) => d.unit === u), nodes = [u.a, u.b].filter((n) => n?.e.visible);
    const moved = u.a && u.b && ['x', 'y'].some((k) => Math.abs(u.a.e.rect[k] - u.b.e.rect[k]) > EXACT);
    const toggled = Boolean(u.a?.e.visible) !== Boolean(u.b?.e.visible);
    if (!own.length && !moved && !toggled) continue;
    const sized = own.every((d) => ['w', 'h', 'padding'].includes(d.property)) && nodes.length === 2 && !moved;
    // What an element draws itself moves with its size: its text, its picture, its background picture.
    const draws = nodes.some((n) => n.e.text || n.e.attrs.value || n.e.attrs.placeholder || n.e.graphic || n.before || n.after || n.style.backgroundImage !== 'none');
    const cover = nodes.map((n) => grow(n.e.rect, spreadOf(n)));
    if (!sized || draws) { areas.push({ cover, spare: null }); continue; }
    const edge = 1 + Math.max(...nodes.flatMap((n) => [...sides(n.style.borderWidth), ...(n.style.borderRadius ?? '').split(/[ /]+/).map(px)])), [p, q] = nodes.map((n) => grow(n.e.rect, -edge));
    const x = Math.max(p.x, q.x), y = Math.max(p.y, q.y);
    areas.push({ cover, spare: { x, y, w: Math.min(p.x + p.w, q.x + q.w) - x, h: Math.min(p.y + p.h, q.y + q.h) - y } });
  }
  return areas;
}

/**
 * Compares the pictures of one place. `before` and `after` are captures { clipCss, dpr, tiles: [{ png, yCss, hCss }] },
 * `units` and `recorded` come from compareElements, `unstable` holds areas of the page. Returns the shares and one
 * entry { selector, pixels } for each innermost element with changed pixels outside every explained area.
 */
export function residualPixels({ before, after, units, recorded, unstable = [] }) {
  const { x: left, y: top } = before.clipCss, w = Math.max(before.clipCss.w, after.clipCss.w), h = Math.max(before.clipCss.h, after.clipCss.h), dpr = before.dpr;
  const mask = new Uint8Array(w * h);
  const paint = (r, value, over = mask) => {
    const x0 = Math.max(0, Math.floor(r.x - left)), x1 = Math.min(w, Math.ceil(r.x - left + r.w)), y1 = Math.min(h, Math.ceil(r.y - top + r.h));
    if (x1 > x0) for (let y = Math.max(0, Math.floor(r.y - top)); y < y1; y++) over.fill(value, y * w + x0, y * w + x1);
  };
  for (const { cover, spare } of explained(units, recorded)) {
    if (!spare || spare.w <= 0 || spare.h <= 0) { cover.forEach((r) => paint(r, 1)); continue; }
    // the frame around the part that both sizes share
    for (const r of cover) {
      const right = spare.x + spare.w, bottom = spare.y + spare.h;
      paint({ x: r.x, y: r.y, w: r.w, h: spare.y - r.y }, 1);
      paint({ x: r.x, y: bottom, w: r.w, h: r.y + r.h - bottom }, 1);
      paint({ x: r.x, y: spare.y, w: spare.x - r.x, h: spare.h }, 1);
      paint({ x: right, y: spare.y, w: r.x + r.w - right, h: spare.h }, 1);
    }
  }
  for (const r of unstable) paint(r, 1);

  let changed = 0;
  const cells = new Map(), CELL = 16;
  for (let i = 0; i < Math.max(before.tiles.length, after.tiles.length); i++) {
    const [s, t] = [before.tiles[i], after.tiles[i]], y0 = (s ?? t).yCss;
    if (s && t && s.png.equals(t.png)) continue;
    const [A, B] = [s, t].map((tile) => tile && decodePng(tile.png)), rows = Math.max(A?.height ?? 0, B?.height ?? 0);
    for (let y = 0; y < rows; y++) {
      const row = Math.min(h - 1, y0 + Math.floor(y / dpr));
      for (let x = 0; x < w * dpr; x++) {
        const inA = A && x < A.width && y < A.height, inB = B && x < B.width && y < B.height;
        if (inA && inB) {
          const p = (y * A.width + x) * 4, q = (y * B.width + x) * 4;
          if (Math.abs(A.data[p] - B.data[q]) <= NOISE && Math.abs(A.data[p + 1] - B.data[q + 1]) <= NOISE && Math.abs(A.data[p + 2] - B.data[q + 2]) <= NOISE) continue;
        } else if (!inA && !inB) continue;
        changed++;
        const col = Math.min(w - 1, Math.floor(x / dpr));
        if (mask[row * w + col]) continue;
        const key = Math.floor(row / CELL) * w + Math.floor(col / CELL), cell = cells.get(key);
        if (cell) cell.pixels++; else cells.set(key, { x: col + left, y: row + top, pixels: 1 });
      }
    }
  }
  const shown = units.map((u) => u.a ?? u.b).filter((n) => n.e.visible), found = new Map();
  for (const c of cells.values()) {
    const over = shown.filter(({ e: { rect: r } }) => c.x + 0.5 >= r.x && c.x + 0.5 <= r.x + r.w && c.y + 0.5 >= r.y && c.y + 0.5 <= r.y + r.h);
    const selector = over.length ? over.reduce((m, n) => (n.e.rect.w * n.e.rect.h <= m.e.rect.w * m.e.rect.h ? n : m)).e.selector : 'html';
    found.set(selector, (found.get(selector) ?? 0) + c.pixels);
  }
  const share = (n, of) => (of ? Math.round((n / of) * 1e4) / 1e4 : 0);
  return { changedShare: share(changed, w * h * dpr * dpr), excludedShare: share(mask.reduce((s, v) => s + v, 0), w * h), unexplained: [...found].map(([selector, pixels]) => ({ selector, pixels })) };
}

// ---------- verdicts ----------

/** Whether a record announced this difference: the same element, property and values in this state or probe. */
export const declares = (record, d) => record.intendedDiffs.some((i) => i.selector === d.selector && i.property === d.property && ['*', d.probe ?? `${d.screen}:${d.state}`].some((s) => i.states.includes(s))
  && (i.from === null || i.from === d.before) && (i.to === null || i.to === d.after));

/**
 * Why a root difference may not be `expected`, or ''. `cause` is { code, seq }, `confirmed` whether the cause was found
 * by taking the record out, `review` { accepted, evidence, reviewer }. `rect` is the area of the element and `unstable`
 * the areas that change by themselves at this place.
 */
export function refusal(d, { cause, record = null, confirmed = false, review = null, rect = null, unstable = [] }) {
  if (cause.code === 'unstable') {
    const within = (r) => rect && rect.x >= r.x - 1 && rect.y >= r.y - 1 && rect.x + rect.w <= r.x + r.w + 1 && rect.y + rect.h <= r.y + r.h + 1;
    return unstable.some(within) ? '' : '기록한 흔들리는 영역 밖의 차이';
  }
  if (cause.code === 'unknown') return '원인을 하나로 좁히지 못함';
  if (record?.reason === 'document') return '문서 제목용 기록이 화면 요소를 바꿈';
  if (cause.code === 'quality-record') {
    if (!record || APPROVAL_REASONS.includes(record.reason) || !record.active) return '원인인 품질 보완 기록이 없음';
    if (!confirmed) return '기록을 빼도 차이가 사라지는지 확인하지 않음';
    if (!declares(record, d)) return '기록이 선언하지 않은 차이';
  }
  if (!(review?.accepted && review.evidence.trim() && review.reviewer.trim())) return '검토자의 인정이나 근거가 없음';
  return record && review.reviewer === record.author ? '작성자가 스스로 인정함' : '';
}

const VERIFIED = { 'quality-record': 'without-record', 'other-item': 'combination-check', 'approval-record': 'combination-check', unstable: 'unstable-area' };
const NO_REVIEW = { accepted: false, evidence: '', reviewer: '' };
/** Differences as preview-compare.json records them. `about(root)` returns what refusal() needs for a root. */
export function judge(differences, { pair, about }) {
  const known = new Map();
  const of = (root) => {
    if (!known.has(root)) {
      const facts = about(root), reason = refusal(root, facts), { code, item = null, seq = null } = facts.cause;
      const verified = code === 'quality-record' ? facts.confirmed : code !== 'unknown';
      known.set(root, { verdict: reason ? 'mismatch' : 'expected', cause: { code, item, seq, verifiedBy: verified ? VERIFIED[code] : null }, declared: Boolean(facts.record && declares(facts.record, root)), review: facts.review ?? NO_REVIEW });
    }
    return known.get(root);
  };
  return differences.map((d) => {
    const { screen, state, probe, selector, property, before, after, root } = d, made = of(root), derived = root !== d;
    return { pair, screen, state, probe, selector, property, before, after, ...made, derivedFrom: derived ? { selector: root.selector, property: root.property } : null, ...(derived ? { declared: false, review: NO_REVIEW } : {}) };
  });
}

/** match, expected, mismatch or not-comparable for one item. */
export function entryVerdict({ previewId, differences, probes }) {
  if (probes.some((p) => !p.passed) || differences.some((d) => d.verdict === 'mismatch')) return 'mismatch';
  if (differences.length) return 'expected';
  return previewId ? 'match' : 'not-comparable';
}

/**
 * The quality records that a mismatch takes out: its cause, or all of `suspects(d)` when it was not narrowed down.
 * `kept` is true when something approved is the cause; that is reported and never taken out.
 */
export function removable(differences, records, suspects = () => []) {
  const quality = new Set(records.filter((r) => r.active && !APPROVAL_REASONS.includes(r.reason)).map((r) => r.seq)), seqs = new Set();
  let kept = false;
  for (const d of differences.filter((x) => x.verdict === 'mismatch')) {
    const own = (d.cause.code === 'unknown' ? suspects(d) : [d.cause.seq]).filter((s) => quality.has(s));
    if (own.length) own.forEach((s) => seqs.add(s)); else kept = true;
  }
  return { seqs: [...seqs].sort((a, b) => a - b), kept };
}
/** Behaviour goes before looks: a page without the records that fails the regression test is not used. */
export const afterRemoval = (regressions) => (regressions.length ? { use: 'with-records', result: 'restored' } : { use: 'without-records', result: 'records-removed' });
