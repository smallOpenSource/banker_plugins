// classify.mjs: is an item a change of looks (visual) or only of words (wording)?
//   classify({ declared, page, set, before, after, layout })   { display, rule, evidence }
//   noVisibleChangeProblems({ ... })                           why an item may not go without a preview
// Two sources are read together: what the edits touch in the source, and what the measured elements show. The type only
// moves up to visual, never down, and whatever cannot be decided is visual.
import { resolveEdits } from './change-set.mjs';
import { TEXT, asRead, isCode, isJsxAttribute, readCode, scanHtml } from './no-overlay.mjs';

/** An element outside the changed row may move this far (CSS px). An assumption of the plan, to be tuned by trial. */
export const MOVE_LIMIT = 4;
const WORD_ATTRS = ['placeholder', 'aria-label', 'title', 'alt'];
// Used values that follow the width of the content, so a longer word changes them without any style change.
const FOLLOWS_WIDTH = ['margin', 'inset', 'transform'];

// ---------- what the edits touch ----------

const LOOKS = /\bclass(?:Name|List)?\b|\bstyle\b|\bcssText\b|\bsrc(?:set)?\s*=|\bbackground/;
const WORD_ATTRIBUTE = new RegExp(`^(?:\\s*(?:${WORD_ATTRS.join('|')})\\s*=\\s*(?:"[^"<>]*"|'[^'<>]*'))+\\s*$`);
const WORD_STATEMENT = new RegExp(`^(?:\\s*[\\w$.]+\\.(?:setAttribute\\(\\s*["'](?:${WORD_ATTRS.join('|')})["']\\s*,[^;{}<>]*\\)|(?:placeholder|title|alt|ariaLabel|textContent)\\s*=[^=;{}<>][^;{}<>]*);)+\\s*$`);

// Calls and comparisons whose text no one reads on the screen, and places whose text everyone does.
const NOT_READ = /^(?:(?:add|remove)EventListener|dispatchEvent|(?:Custom)?Event|querySelector(?:All)?|\$\$?|closest|matches|getElement\w+|(?:get|set|remove)Item|(?:get|set|has|remove|toggle)Attribute|getPropertyValue|removeProperty|fetch|open|get|set|has|delete|includes|indexOf|startsWith|endsWith|split|replace(?:All)?|match|test|import|require|URL|URLSearchParams|postMessage|emit|on)$/;
const READ_CALL = /^(?:createTextNode|append|prepend|insertAdjacentHTML|alert|confirm)$/;
const READ_VALUE = /\b(?:textContent|innerText|innerHTML|outerHTML|placeholder|title|alt|ariaLabel)\s*\+?=(?!=)[^;\n]*$/;
const TOKEN = /^[\w$.:#/?&=@%*+-]*$/;

/** The name of the call whose argument stands at the end of `code`. */
function callAround(code) {
  for (let i = code.length - 1, level = 0; i >= 0; i--) {
    if (')]}'.includes(code[i])) level++;
    else if ('([{'.includes(code[i]) && --level < 0) return code[i] === '(' ? /([\w$]+)\s*$/.exec(code.slice(0, i))?.[1] : undefined;
  }
}
/** True for a string that a script compares, looks up or passes on, or that reads like a name and is not known to be shown. */
function isInternal(code, after, text) {
  if (/(?:[=!]==?|\bcase|[\w$)\]]\s*\[)\s*$/.test(code) || /^\s*[=!]==?|^[^;\n[\]]*\]\s*\.\s*(?:includes|indexOf)\b/.test(after)) return true;
  const call = callAround(code);
  if (NOT_READ.test(call) || (/[{,]\s*$/.test(code) && /^\s*:/.test(after))) return true;
  return TOKEN.test(text.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, '')) && !(call ? READ_CALL.test(call) : READ_VALUE.test(code));
}

/** 'looks', 'words' or 'unknown' for a changed attribute value. */
const touchOfAttribute = (name) => (['class', 'style', 'src', 'srcset', 'width', 'height', 'hidden'].includes(name.toLowerCase()) ? 'looks' : WORD_ATTRS.includes(name.toLowerCase()) ? 'words' : 'unknown');

/** The JSX attribute with a written value that begins at a place: `title` in <Box title="here">. */
function jsxAttribute(unit, at) {
  const m = /([\w:-]+)\s*=\s*["']$/.exec(unit.code.slice(Math.max(0, at - 80), at));
  return m && isJsxAttribute(unit, at - m[0].length) ? m[1] : '';
}
/** The code in front of a string, with every JSX attribute that ends before the string left blank. */
function codeBefore(unit, head) {
  const from = Math.max(0, head - 200), code = unit.code.slice(from, Math.max(0, head - 1));
  let left = code;
  for (const m of code.matchAll(/[\w:-]+\s*=\s*(?=["'{])/g)) {
    const at = m.index + m[0].length, end = (code[at] === '{' ? unit.mate[from + at] : unit.code.indexOf(code[at], from + at + 1)) - from;
    if (end > at && end < code.length && isJsxAttribute(unit, from + m.index)) left = left.slice(0, m.index) + ' '.repeat(end + 1 - m.index) + left.slice(end + 1);
  }
  return left;
}

const TAG = /<!--[^]*?-->|<\/?[a-z](?:"[^"]*"|'[^']*'|[^'">])*>/gi;
/** 'looks', 'words' or 'unknown' for one changed range. `area` is the markup in front of it, from outside any tag. */
function touchOfMarkup(area, old, fresh) {
  const tag = /<\/?[a-z][^]*$/i.exec(area.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, '').replace(TAG, ''))?.[0];
  if (/<\/?[a-z!]/i.test(old + fresh)) return 'looks';
  if (!tag) return /[<>]/.test(old + fresh) ? 'looks' : 'words';
  const attr = /([\w:-]+)\s*=\s*(?:"[^"]*|'[^']*)$/.exec(tag)?.[1];
  if (attr && !/["']/.test(old + fresh)) return touchOfAttribute(attr);
  if ([old, fresh].every((s) => !s.trim() || WORD_ATTRIBUTE.test(s))) return 'words';
  return LOOKS.test(old + fresh) ? 'looks' : 'unknown';
}

/** Start of the string text at a place. A template with ${} is read across its parts. */
function stringStart(mask, from) {
  for (let head = from; ;) {
    while (mask[head - 1] === TEXT) head--;
    if (mask[head - 1] !== '}') return head;
    let level = 0;
    do { head--; level += mask[head] === '}' ? 1 : mask[head] === '{' ? -1 : 0; } while (head > 0 && level);
    head--; // the $ of ${
  }
}
/** Index of the `${` around a place, or -1. */
function templateAround(mask, index) {
  let level = 0;
  for (let i = index - 1; i > 0; i--) {
    if (mask[i] === '}') level++;
    else if (mask[i] === '{' && level) level--;
    else if (mask[i] === '{') return mask[i - 1] === '$' ? i - 1 : -1;
  }
  return -1;
}

/** What each edit of a set touches, in the page it was written for. */
export function touchesOf(page, set) {
  page = asRead(page);
  const { tags, raw } = scanHtml(page);
  const units = new Map();
  return resolveEdits(page, set).map(({ start, end, text }) => {
    const old = page.slice(start, end), part = raw.find((p) => start >= p.start && end <= p.end);
    if (part?.name === 'style') return 'looks';
    if (!part) return touchOfMarkup(page.slice(tags.find((t) => t.start < start && start < t.end)?.start ?? start, start), old, text);
    if (!isCode(part)) return part.name === 'script' ? 'unknown' : 'words';
    if (!units.has(part)) units.set(part, readCode(page.slice(part.start, part.end)));
    const unit = units.get(part), { mask } = unit, from = start - part.start, to = end - part.start;
    // Text inside a string: the character before the change is the opening quote or belongs to the string.
    const inString = [...mask.slice(from, to)].every((c) => c === TEXT) && (mask[from] === TEXT || mask[from - 1] === TEXT || /^(["'`])\1$/.test(mask.slice(from - 1, from + 1)));
    if (!inString) return LOOKS.test(old + text) ? 'looks' : !old.trim() && WORD_STATEMENT.test(text) ? 'words' : 'unknown';
    const head = stringStart(mask, from);
    if (text.includes('${') || mask[head - 1] === '/') return 'unknown'; // a regular expression is masked like a string
    if (text.replace(/\\./g, '').includes(mask[head - 1])) return LOOKS.test(text) ? 'looks' : 'unknown'; // the new text ends the string and goes on as code
    const prop = touchOfAttribute(jsxAttribute(unit, head));
    if (prop !== 'unknown') return prop;
    const outer = templateAround(mask, head);
    const markup = page.slice(part.start + head, start);
    let tail = to;
    while (mask[tail] === TEXT) tail++;
    const code = codeBefore(unit, head), rest = page.slice(part.start + to, part.start + tail);
    if (/(?:className\s*=|\b(?:style|src(?:Set)?)\s*=\s*\{|classList\s*\.\s*\w+\s*\(|\bstyle\s*\.\s*setProperty\s*\(|\.\s*(?:style|cssText)\b[^;\n]*=(?!=))[^;\n]*$/.test(code)) return 'looks';
    const attr = /setAttribute\s*\(\s*(["'`])([\w-]+)\1\s*,\s*["'`]$/.exec(page.slice(part.start, part.start + head))?.[2];
    if (attr) return WORD_ATTRS.includes(attr) ? 'words' : ['class', 'style'].includes(attr) ? 'looks' : 'unknown';
    const whole = markup + old + rest;
    // 'on' in class="${open ? 'on' : ''}" belongs to the attribute around it.
    if (outer >= 0 && !markup.includes('<')) {
      const around = touchOfMarkup(page.slice(part.start + stringStart(mask, outer), part.start + outer), old, text);
      // A name such as 'on' is shown here, unless it is compared or passed to a call.
      const inner = mask.slice(outer + 2, head - 1), shown = callAround(inner) ? whole : ' ';
      return around === 'words' && isInternal(inner, mask.slice(tail + 1, tail + 200), shown) ? 'unknown' : around;
    }
    if (!whole.includes('<') && isInternal(code, mask.slice(tail + 1, tail + 200), whole.trim() ? whole : text)) return 'unknown';
    // The rest of a tag that an earlier string opened: '<p title="' + name + '" style="...">'.
    if (!/[<>]/.test(markup + old) && /^[^<]*>/.test(rest)) return LOOKS.test(/[\w-]+\s*=\s*["'][^"']*$/.exec(markup)?.[0] + old + text) ? 'looks' : 'unknown';
    return touchOfMarkup(markup, old, text);
  });
}

// ---------- what the measured elements show ----------

const placeOf = (e) => `${e.screen}:${e.state}${e.probe ? `#${e.probe}` : ''}`;
const keyOf = (e) => `${placeOf(e)} ${e.selector}`;
const pairsOf = (before, after) => {
  const later = new Map(after.items.map((e) => [keyOf(e), e]));
  return before.items.filter((e) => later.has(keyOf(e))).map((e) => [e, later.get(keyOf(e))]);
};
function styleOf(doc, look) {
  const pseudo = (p) => p && [p.content, doc.styles[p.style]];
  return JSON.stringify([doc.styles[look.style], pseudo(look.before), pseudo(look.after)], (k, v) => (FOLLOWS_WIDTH.includes(k) ? undefined : v));
}
/** element to the selectors of its children in order. */
function childrenOf(doc) {
  const children = new Map(doc.items.map((e) => [e, []]));
  for (const c of doc.items) if (c.dom.parent !== null) children.get(doc.items[c.dom.parent]).push(c.selector);
  return (e) => children.get(e).join('\n');
}

/** Compares two measurements (the `elements` contract) of the same screens. */
export function measuredChange(before, after) {
  const had = new Set(before.items.map(keyOf)), has = new Set(after.items.map(keyOf)), pairs = pairsOf(before, after);
  const structure = [...[...had].filter((k) => !has.has(k)), ...[...has].filter((k) => !had.has(k))];
  const style = [], words = [], states = [], childrenBefore = childrenOf(before), childrenAfter = childrenOf(after);
  for (const [a, b] of pairs) {
    if (a.dom.tag !== b.dom.tag || a.visible !== b.visible || childrenBefore(a) !== childrenAfter(b)) structure.push(keyOf(a));
    if (a.dom.classes.join(' ') !== b.dom.classes.join(' ') || a.graphic !== b.graphic || styleOf(before, a) !== styleOf(after, b)) style.push(keyOf(a));
    if (a.text !== b.text || WORD_ATTRS.some((n) => a.attrs[n] !== b.attrs[n])) words.push(keyOf(a));
    if (Object.keys({ ...a.attrs, ...b.attrs }).some((n) => !WORD_ATTRS.includes(n) && a.attrs[n] !== b.attrs[n])) states.push(keyOf(a));
  }
  return { structure, style, words, states, moved: movedOutside(pairs, words) };
}

const sameRow = (a, b) => a.y < b.y + b.h && b.y < a.y + a.h;
/** Elements that moved more than the limit and are not in the row of a changed element, before and after the change. */
function movedOutside(pairs, words) {
  const changed = pairs.filter(([a]) => words.includes(keyOf(a)));
  return pairs.filter(([a, b]) => Math.max(Math.abs(a.rect.x - b.rect.x), Math.abs(a.rect.y - b.rect.y)) > MOVE_LIMIT
    && !changed.some(([c, d]) => placeOf(c) === placeOf(a) && sameRow(a.rect, c.rect) && sameRow(b.rect, d.rect))).map(([a]) => keyOf(a));
}

/**
 * The type of an item. `page` is the page the set was written for and `set` its change set; `before` and `after` are the
 * measured elements of that page without and with the set. `layout` has { screen, state, probe, selector, linesBefore,
 * linesAfter, clippedBefore, clippedAfter } for every element whose words changed, in every state and probe. `display` is the field of items.json.
 */
export function classify({ declared, page, set, before, after, layout = [] }) {
  const touches = touchesOf(page, set), seen = measuredChange(before, after);
  const result = (rule, final, reason, evidence = [], promoted = declared !== final) => ({ rule, evidence, display: { declared, final, reason, promoted } });
  if (touches.includes('looks')) return result(1, 'visual', 'CSS, 모양, 그림을 바꾸거나 요소를 추가, 삭제, 이동함');
  if (seen.structure.length || seen.style.length) return result(2, 'visual', '적용한 뒤 요소 구조나 계산된 스타일이 달라짐', [...seen.structure, ...seen.style]);
  if (touches.includes('unknown')) return result(5, 'visual', '바꾼 코드가 글자만 바꾸는지 정할 수 없음');
  if (seen.states.length) return result(5, 'visual', '글자가 아닌 값이나 상태도 달라짐', seen.states);
  if (!seen.words.length) return result(5, 'visual', '측정한 화면에서 바뀐 글자를 찾지 못함');
  const texts = pairsOf(before, after).filter(([a, b]) => a.text !== b.text).map(([a]) => keyOf(a));
  const unread = texts.filter((k) => !layout.some((l) => keyOf(l) === k));
  if (unread.length) return result(5, 'visual', '바뀐 글자의 줄 수를 재지 못함', unread);
  const reflow = layout.filter((l) => l.linesBefore !== l.linesAfter).map(keyOf), cut = layout.filter((l) => l.clippedAfter && !l.clippedBefore).map(keyOf);
  if (reflow.length) return result(4, 'visual', '문구 변경으로 줄 수가 바뀜', reflow);
  if (cut.length) return result(4, 'visual', '바뀐 글자가 잘림', cut);
  if (seen.moved.length) return result(4, 'visual', `같은 행 밖의 요소가 ${MOVE_LIMIT} CSS 픽셀 넘게 움직임`, seen.moved);
  if (declared === 'visual') return result(3, 'visual', '작성자가 화면 변경으로 적음. 문구 변경으로 낮추지 않음');
  return result(3, 'wording', '기존 요소의 글자만 바뀜');
}

// ---------- a change that no picture can show ----------

const isHidden = (e) => !e.visible || (e.rect.w <= 1 && e.rect.h <= 1);
const HIDING = [/position\s*:\s*absolute/, /(?:width|height)\s*:\s*1px/, /clip(?:-path)?\s*:|overflow\s*:\s*hidden/];

/**
 * Why an item may not be marked `no-visible-change`; empty when it may. `pixelDiffs` has { place, pixels } for the
 * current page against the page with only this set, and `places` names every state and probe it has to cover.
 */
export function noVisibleChangeProblems({ page, set, before, after, places, pixelDiffs }) {
  page = asRead(page);
  const problems = [], { raw } = scanHtml(page), touches = touchesOf(page, set);
  resolveEdits(page, set).forEach((e, i) => {
    if (!raw.some((p) => p.name === 'style' && e.start >= p.start && e.end <= p.end)) {
      // The markup of a new element is left to the check for visible elements below.
      const old = page.slice(e.start, e.end), own = e.text.replace(TAG, '');
      if (LOOKS.test(`${old}\n${own}`) || (touches[i] === 'looks' && !/<[a-z]/i.test(old + e.text))) problems.push(`모양을 바꿈: 편집 ${i + 1}`);
      return;
    }
    const rules = [...e.text.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]);
    if (e.start !== e.end || !rules.length || !rules.every((r) => HIDING.every((h) => h.test(r)))) problems.push(`CSS 를 바꿈: 편집 ${i + 1}`);
  });
  const had = new Set(before.items.map(keyOf));
  for (const e of after.items) if (!had.has(keyOf(e)) && !isHidden(e)) problems.push(`보이는 새 요소가 있음: ${keyOf(e)}`);
  if (!set.probes.length) problems.push('바뀐 동작을 보이는 확인 조작이 없음');
  for (const place of places) {
    const diff = pixelDiffs.find((d) => d.place === place);
    if (!diff) problems.push(`픽셀을 비교하지 않음: ${place}`);
    else if (diff.pixels !== 0) problems.push(`화면이 달라짐: ${place}`);
  }
  return problems;
}
