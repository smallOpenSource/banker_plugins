// change-set.mjs: change sets, combination sets and supplement records, without a browser.
//   composeSets(base, sets)             the page with the sets applied, whatever the order of the list
//   chooseSets(sets, selection)         which sets an approved list of items uses
//   findOverlaps, mergeStateSteps, sharedIdentifiers
//   unjudgedIdentifiers(...)            the shared names without a verdict: one choice for every step that asks for them
//   orderRecords, applyRecords, removeRecords, rebuild, rebuildProblems
//   recordProblems({ ... })             records that bring in what their reason does not allow
// An edit names a text that occurs exactly once in the page it was written for: the base page, or the base page with
// the sets it depends on. Only the part that really changes counts, widened to whole words, so two edits of one line
// can stand together while two new endings of one word cannot.
import { APPROVAL_REASONS, DOC_ITEM, QUALITY_REASONS } from './schema.mjs';
import { asRead, outsideTitle, scanHtml, scriptProblems } from './no-overlay.mjs';
import { PfError, canonicalJson, hashJson, sha256 } from './run-state.mjs';

/** A change that cannot be applied. `code` tells the caller what to do: anchor, no-change, overlap, cycle, dependency,
 *  combo, state-steps, script, record. `items` are the items involved. */
export class ChangeError extends PfError {
  constructor(code, message, items = []) { super(message); this.code = code; this.items = items; }
}

/** The text of a page, refused when writing it back would not give the same bytes. */
export function documentText(bytes) {
  const text = bytes.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(bytes)) throw new PfError('UTF-8 문서가 아니어서 그대로 다시 쓸 수 없음');
  return text;
}

/** S01-2 comes before S01-10. The whole document comes last. */
export const compareItems = (a, b) => (a === DOC_ITEM) - (b === DOC_ITEM) || a.localeCompare(b, 'en', { numeric: true });
const itemsOf = (set) => set.items.map((x) => x.item).sort(compareItems);
const nameOf = (set) => (set.items ? itemsOf(set).join('+') : `${set.seq}-${set.item}`);

// ---------- where an edit changes a page ----------

const excerpt = (s) => JSON.stringify(s.length > 60 ? `${s.slice(0, 60)}...` : s);
/** True for a character of a word. The point of 1.5 is one too. */
const isWord = (s, i) => /[\p{L}\p{N}_-]/u.test(s[i] ?? '') || (s[i] === '.' && /\d/.test(s[i - 1] ?? '') && /\d/.test(s[i + 1] ?? ''));
const inWord = (s, i) => isWord(s, i - 1) && isWord(s, i);

/** Gives a text the line ends of a page. A page that mixes both kinds takes the text as it is written. */
function lineEndsOf(page) {
  const crlf = page.includes('\r\n'), bare = /(?<!\r)\n/.test(page);
  if (crlf === bare) return (s) => s;
  return (s) => s.replace(/\r?\n/g, crlf ? '\r\n' : '\n');
}

/** `<` as a file of single-mockup writes it inside the script blocks that hold its pages and files. */
const blockText = (s) => s.replaceAll('<', '\uE000\uE002');
const inBlock = (page, at) => page.startsWith('<script type="text/x-mock-', page.lastIndexOf('<', at));
/** An edit as it stands in the page: { find, text, at, isOnly }. In a file of single-mockup an edit may be written as the page of the mock reads. */
function anchorOf(page, find, text) {
  const written = page.includes(find) ? find : blockText(find), at = page.indexOf(written), held = at >= 0 && inBlock(page, at);
  if (written !== find && !held) return { find, text, at: -1 };
  const isOnly = page.indexOf(written, at + 1) < 0 && (written === blockText(find) || !page.includes(blockText(find)));
  return { find: written, text: held ? blockText(text) : text, at, isOnly };
}

/** [{ start, end, text }] of a set or a record in the page it was written for. */
export function resolveEdits(page, set) {
  const fit = lineEndsOf(page), who = nameOf(set), items = set.items ? itemsOf(set) : [set.item];
  return set.edits.map((e, i) => {
    const { find, text, at, isOnly } = anchorOf(page, fit(e.find), fit(e.text));
    if (!find || at < 0 || !isOnly) {
      throw new ChangeError('anchor', `${who} 편집 ${i + 1}: 찾을 글이 ${find && at >= 0 ? '두 번 넘게' : '한 번도 안'} 나옴 ${excerpt(find)}`, items);
    }
    let start = at, end = at + find.length, fresh = text;
    if (e.op === 'insert-before') end = start;
    else if (e.op === 'insert-after') start = end;
    else {
      while (start < end && fresh && page[start] === fresh[0]) { start++; fresh = fresh.slice(1); }
      while (start < end && fresh && page[end - 1] === fresh.at(-1)) { end--; fresh = fresh.slice(0, -1); }
    }
    if (start === end && !fresh) throw new ChangeError('no-change', `${who} 편집 ${i + 1}: 바뀌는 내용이 없음`, items);
    // A change that begins or ends inside a word is a change of that word.
    const lead = page.slice(Math.max(0, start - 2), start), made = lead + fresh + page.slice(end, end + 2), replaces = start < end;
    const widenStart = inWord(made, lead.length) || (replaces && inWord(page, start)), widenEnd = inWord(made, lead.length + fresh.length) || (replaces && inWord(page, end));
    if (widenStart) do fresh = page[--start] + fresh; while (isWord(page, start - 1));
    if (widenEnd) do fresh += page[end++]; while (isWord(page, end));
    return { start, end, text: fresh };
  });
}

// ---------- applying several sets at once ----------
// A page is a list of pieces of the base page and of inserted texts. A place is a character of one of them, so a place
// found in one page can be found again in another page made from the same sources.

const sizeOf = (page) => page.reduce((n, p) => n + p.to - p.from, 0);
const textOf = (page) => page.map((p) => p.source.text.slice(p.from, p.to)).join('');

/** The pieces between two offsets, neighbours of the same source joined. */
function cut(page, start, end) {
  const out = [];
  let at = 0;
  for (const p of page) {
    const from = p.from + Math.max(0, start - at), to = p.from + Math.min(p.to - p.from, end - at);
    at += p.to - p.from;
    if (from >= to) continue;
    if (out.at(-1)?.source === p.source && out.at(-1).to === from) out.at(-1).to = to;
    else out.push({ source: p.source, from, to });
  }
  return out;
}
/** The character at an offset, null outside the page. */
const charAt = (page, offset) => cut(page, offset, offset + 1)[0] ?? null;
function offsetOf(page, char) {
  let at = 0;
  for (const p of page) {
    if (p.source === char.source && char.from >= p.from && char.from < p.to) return at + char.from - p.from;
    at += p.to - p.from;
  }
  return -1;
}
/** The base page or another text as a page of one piece. */
const whole = (source) => cut([{ source, from: 0, to: source.text.length }], 0, source.text.length);
/** The page with the pieces between two offsets replaced by an inserted text. */
const splice = (page, start, end, insert) => [...cut(page, 0, start), ...whole(insert), ...cut(page, end, sizeOf(page))];
/** Where the edits of a set or a record stand in a page: what goes, and the characters beside it. */
const placesOf = (page, entry) => resolveEdits(textOf(page), entry).map(({ start, end, text }) => ({ set: entry, insert: { text, set: entry }, start, end, gone: cut(page, start, end), left: charAt(page, start - 1), right: charAt(page, end) }));
const samePieces = (a, b) => a.length === b.length && a.every((p, i) => p.source === b[i].source && p.from === b[i].from && p.to === b[i].to);

/** Sets in layers: a set stands after every set it depends on. */
function layersOf(sets) {
  const owner = new Map();
  for (const set of sets) {
    for (const id of itemsOf(set)) {
      if (owner.has(id)) throw new ChangeError('combo', `${id} 이 적용할 묶음 두 개에 들어 있음`, [id]);
      owner.set(id, set);
    }
  }
  const needs = new Map(sets.map((set) => [set, [...new Set(set.requires.map((id) => {
    if (!owner.has(id)) throw new ChangeError('dependency', `${nameOf(set)} 이 의존하는 ${id} 이 적용 목록에 없음`, [...itemsOf(set), id]);
    return owner.get(id);
  }))].filter((s) => s !== set)]));
  const layers = [];
  for (let left = [...sets].sort((a, b) => compareItems(itemsOf(a)[0], itemsOf(b)[0])); left.length;) {
    const layer = left.filter((s) => !needs.get(s).some((n) => left.includes(n)));
    if (!layer.length) throw new ChangeError('cycle', `서로 의존하는 순환: ${left.map(nameOf).join(', ')}`, left.flatMap(itemsOf));
    layers.push(layer);
    left = left.filter((s) => !layer.includes(s));
  }
  const closures = new Map();
  const closure = (set) => {
    if (!closures.has(set)) closures.set(set, new Set(needs.get(set).flatMap((n) => [n, ...closure(n)])));
    return closures.get(set);
  };
  return { layers, closure };
}

/** The page of `source` with the sets applied. `places` keeps the places of each set, so a long chain is read once. */
function build(source, sets, places = new Map()) {
  const { layers, closure } = layersOf(sets), removed = [];
  let page = whole(source);
  for (const layer of layers) {
    for (const set of layer) if (!places.has(set)) places.set(set, placesOf(build(source, [...closure(set)], places), set));
    const changes = layer.flatMap((set) => places.get(set));
    // Insertions first: their place is then still there when the text beside it is replaced.
    for (const c of [...changes.filter((x) => !x.gone.length), ...changes.filter((x) => x.gone.length)]) {
      const clash = (other) => {
        const both = [...new Set([...itemsOf(c.set), ...(other ? itemsOf(other) : [])])].sort(compareItems);
        throw new ChangeError('overlap', `바뀌는 구간이 겹침: ${both.join(', ')}`, both);
      };
      const remover = (char) => removed.find((r) => r.pieces.some((p) => p.source === char.source && char.from >= p.from && char.from < p.to))?.set;
      let start, end;
      if (c.gone.length) {
        const last = c.gone.at(-1), lost = c.gone.flatMap((p) => removed.filter((r) => r.pieces.some((q) => q.source === p.source && q.from < p.to && p.from < q.to)))[0];
        if (lost) clash(lost.set);
        start = offsetOf(page, c.gone[0]);
        end = offsetOf(page, { source: last.source, from: last.to - 1 }) + 1;
        const here = cut(page, start, end);
        if (!samePieces(here, c.gone)) clash(here.find((p) => p.source.set && !c.gone.some((q) => q.source === p.source))?.source.set);
        removed.push({ set: c.set, pieces: c.gone });
      } else {
        const right = c.right ? offsetOf(page, c.right) : sizeOf(page), left = c.left ? offsetOf(page, c.left) + 1 : 0;
        if (right < 0 && c.left && left === 0) clash(remover(c.right));
        start = end = right >= 0 ? right : left;
      }
      page = splice(page, start, end, c.insert);
    }
  }
  return page;
}

/** The base page with every set applied. The order of the list does not matter. Throws a ChangeError. */
export function composeSets(base, sets) {
  const hash = sha256(base);
  for (const set of sets) if (set.baseSha256 !== hash) throw new ChangeError('anchor', `${nameOf(set)} 은 다른 기준 문서로 만든 묶음임`, itemsOf(set));
  const page = textOf(build({ text: base }, sets));
  const problems = scriptProblems(base, page);
  if (problems.length) throw new ChangeError('script', problems.join(', '), sets.flatMap(itemsOf));
  return page;
}

/** Pairs of sets that change the same place, as [{ items }]. Each pair is tried with everything it depends on. */
export function findOverlaps(base, sets) {
  const { closure } = layersOf(sets), found = new Map(), source = { text: base }, places = new Map();
  sets.forEach((a, i) => {
    for (const b of sets.slice(i + 1)) {
      try { build(source, [...new Set([a, b, ...closure(a), ...closure(b)])], places); } catch (e) {
        if (e.code !== 'overlap') throw e;
        found.set(e.items.join(), { items: e.items });
      }
    }
  });
  return [...found.values()];
}

/**
 * The sets an approved list of { item, option } uses: the combinations whose items are all approved, larger ones first,
 * and the own set of every other item. A combination with a rejected item is never used.
 */
export function chooseSets(sets, selection) {
  const approved = new Map(selection.map((x) => [x.item, x.option])), chosen = [];
  const usable = sets.filter((s) => s.items.every((x) => approved.get(x.item) === x.option)).sort((a, b) => b.items.length - a.items.length || compareItems(itemsOf(a)[0], itemsOf(b)[0]));
  for (const set of usable) {
    const own = itemsOf(set), rivals = chosen.filter((c) => itemsOf(c).some((id) => own.includes(id)));
    if (rivals.length === 1 && rivals[0].items.length > own.length && own.every((id) => itemsOf(rivals[0]).includes(id))) continue;
    if (rivals.length) throw new ChangeError('combo', `한 항목이 묶음 두 개에 걸림: ${[...rivals, set].map(nameOf).join(', ')}. 하나로 합쳐 작성해야 함`, [...new Set([...rivals, set].flatMap(itemsOf))]);
    chosen.push(set);
  }
  const without = [...approved.keys()].filter((id) => !chosen.some((s) => itemsOf(s).includes(id)));
  if (without.length) throw new ChangeError('combo', `변경 묶음이 없는 항목: ${without.join(', ')}`, without);
  return chosen;
}

/** How each changed state is entered. Sets that disagree need a combination set; a later record replaces an earlier one. */
export function mergeStateSteps(sets, records = []) {
  const found = new Map(), key = (s) => `${s.screen}:${s.state}`;
  for (const set of sets) {
    for (const s of set.stateSteps) {
      const other = found.get(key(s));
      if (other && canonicalJson(other.step) !== canonicalJson(s)) {
        throw new ChangeError('state-steps', `${key(s)} 의 진입 동작이 다름: ${nameOf(other.set)}, ${nameOf(set)}. 조합 묶음이 필요함`, [...itemsOf(other.set), ...itemsOf(set)]);
      }
      found.set(key(s), { step: s, set });
    }
  }
  for (const r of orderRecords(records).filter((x) => x.active)) for (const s of r.stateSteps) found.set(key(s), { step: s });
  return [...found.keys()].sort().map((k) => found.get(k).step);
}

// ---------- identifiers that two items share ----------

const SELECTOR_CALL = /(?:\.\s*(?:querySelector(?:All)?|closest|matches)|(?<![\w$])\$\$?)\s*\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g;
const NAME_CALL = /\.\s*(?:(getElementsByTagName(?:NS)?)|getElementById|getElementsBy\w+|classList\s*\.\s*\w+|replace(?:All)?|split|includes|indexOf|match|search)\s*\(\s*(?:(["'`])((?:\\.|(?!\2)[^\\])*)\2|\/((?:\\.|[^/\\\n])+)\/)|\/((?:\\.|[^/\\\n])+)\/\w*\s*\.\s*(?:test|exec)\s*\(/g;
const COMPARED = /\.\s*(?:className|id|(tagName|nodeName|localName))\s*[!=]==?\s*(["'`])([^"'`\n]*)\2/g;
const SELECTOR_VALUE = /[=:([,]\s*(["'`])([.#][\p{L}_-][^"'`\n]*)\1/gu; // const ROW = '.row'
/** Where a script looks for elements or markup by name. With `tags`, a plain word in the text is a tag name. */
const lookupsOf = (code) => [
  ...[...code.matchAll(SELECTOR_CALL)].map((m) => ({ at: m.index, text: m[2], tags: true })),
  ...[...code.matchAll(SELECTOR_VALUE)].map((m) => ({ at: m.index, text: m[2], tags: true })),
  ...[...code.matchAll(NAME_CALL)].map((m) => ({ at: m.index, text: m[3] ?? m[4] ?? m[5], tags: Boolean(m[1]) })),
  ...[...code.matchAll(COMPARED)].map((m) => ({ at: m.index, text: m[1] ? m[3].toLowerCase() : m[3], tags: Boolean(m[1]) })),
];
const preludesOf = (css) => [...css.matchAll(/([^{}]+)\{/g)].map((m) => m[1]);

/** Class names, ids and tag names a text writes, as '<tag', or 'name' for a class or an id. `chip-${k}` gives 'chip-'. */
function identifiersOf(text, css = false) {
  if (css) return preludesOf(text).flatMap((p) => [...[...p.matchAll(/[.#](-?[\p{L}_][\p{L}\p{N}_-]*)/gu)].map((m) => m[1]), ...[...p.matchAll(/(?<![\w.#:[(@-])(?!(?:true|false)\b)([a-z][a-z0-9]*)(?![\w(-])/g)].map((m) => `<${m[1]}`)]); // [aria-pressed="true"] names no tag
  const literals = (code) => [...code.matchAll(/(["'`])((?:(?!\1)[^])*)\1/g)].map((m) => m[2]);
  const values = [...text.matchAll(/(?<![\w-])(?:class|id)\s*=\s*(["'`])((?:(?!\1)[^])*)\1/g)].map((m) => m[2].replace(/(["'`])\s*\+[^]*?\+\s*\1/g, ' '));
  for (const m of text.matchAll(/\bclassName\s*=(?!=)([^;\n]*)/g)) values.push(...literals(m[1]));
  for (const m of text.matchAll(/(?:classList\s*\.\s*\w+|setAttribute)\s*\(((?:[^()]|\([^()]*\))*)\)/g)) {
    const given = literals(m[1]);
    if (m[0].startsWith('classList')) values.push(...given);
    else if (['class', 'id'].includes(given[0])) values.push(...given.slice(1));
  }
  const tags = [...text.matchAll(/<([a-z][a-z0-9-]*)(?=[\s/>])|createElement\s*\(\s*["'`]([a-z][a-z0-9-]*)["'`]/g)].map((m) => `<${m[1] ?? m[2]}`);
  const names = values.map((v) => v.replace(/\$\{([^}]*)\}/g, (_, code) => ` ${literals(code).join(' ')} `));
  return [...names.join(' ').split(/\s+/).filter((v) => /^-?[\p{L}_][\p{L}\p{N}_-]*$/u.test(v)), ...tags];
}
function pageIdentifiers(html) {
  html = asRead(html);
  const counts = new Map(), styles = scanHtml(html).raw.filter((p) => p.name === 'style');
  const all = [...identifiersOf(html), ...styles.flatMap((p) => identifiersOf(html.slice(p.start, p.end), true))];
  for (const t of all) counts.set(t, (counts.get(t) ?? 0) + 1);
  return counts;
}

/**
 * Class names, ids and tag names that one item writes and another item or the lookup code of the base page reads.
 * A list for a reviewer, not a failure: [{ token, writer, reader, where }]. A set of several items goes by its first.
 */
export function sharedIdentifiers(base, sets, records = []) {
  const { closure } = layersOf(sets), changes = [];
  const add = (name, before, after, entry, given) => {
    const ownPage = asRead(given), old = pageIdentifiers(before), now = pageIdentifiers(after), edits = resolveEdits(ownPage, entry).map((e, i) => ({ ...e, layer: entry.edits[i].layer, old: ownPage.slice(e.start, e.end) }));
    const written = new Set([...new Set([...old.keys(), ...now.keys()])].filter((t) => old.get(t) !== now.get(t)));
    for (const e of edits) for (const t of identifiersOf(`${e.old}\n${e.text}`)) written.add(t);
    changes.push({ name, written, edits });
  };
  for (const set of [...sets].sort((a, b) => compareItems(itemsOf(a)[0], itemsOf(b)[0]))) {
    const before = composeSets(base, [...closure(set)]);
    add(itemsOf(set)[0], before, composeSets(base, [...closure(set), set]), set, before);
  }
  let page = composeSets(base, sets);
  for (const r of orderRecords(records).filter((x) => x.active)) {
    const next = applyEdits(page, r);
    add(r.item, page, next, r, page);
    page = next;
  }

  const readable = asRead(base), lookups = lookupsOf(readable).map((x) => ({ ...x, line: readable.slice(0, x.at).split('\n').length }));
  // A name that ends with a hyphen or underscore was put together with a variable: its first part is enough, on either side.
  const holds = (text, token) => {
    const parts = [...token.matchAll(/(?<=.)[-_](?=.)/gu)].map((m) => `${token.slice(0, m.index + 1)}(?=\\$\\{|["'\`]\\s*\\+|$)`);
    return new RegExp(`(?<![\\p{L}\\p{N}_-])(?:${[/[-_]$/.test(token) ? token : `${token}(?![\\p{L}\\p{N}_-])`, ...parts].join('|')})`, 'u').test(text);
  };
  // A tag is named in a selector as a word of its own, or in other text as <tag.
  const readsTag = (l, tag) => new RegExp(`<(?:\\\\?/)?${tag}(?![\\w-])${l.tags ? `|(?<![\\p{L}\\p{N}_.#-])${tag}(?![\\p{L}\\p{N}_-])` : ''}`, 'u').test(l.text);
  const found = new Map();
  for (const w of changes) {
    for (const token of w.written) {
      const isTag = token.startsWith('<'), name = token.replace(/^</, '');
      const put = (reader, where) => found.set(`${name} ${w.name} ${reader}`, { token: name, writer: w.name, reader, where });
      const lines = [...new Set(lookups.filter((l) => (isTag ? readsTag(l, name) : holds(l.text, name))).map((l) => l.line))].sort((a, b) => a - b);
      if (lines.length) put('base', `기준 문서 ${lines.join(', ')}행`);
      for (const r of changes.filter((c) => c.name !== w.name)) {
        // Two items that both create a span do not touch each other; a selector that names a tag does.
        const read = r.edits.findIndex((e) => (isTag ? [...lookupsOf(e.text), ...(e.layer === 'css' ? preludesOf(e.text) : []).map((text) => ({ text, tags: true }))].some((l) => readsTag(l, name)) : holds(e.text, name)));
        if (read >= 0) put(r.name, `${r.name} 편집 ${read + 1}`);
      }
    }
  }
  return [...found.values()];
}

/** The shared names that nobody judged. `judged` are documents with `candidates`. The names of the document title are no names of elements. */
export function unjudgedIdentifiers(base, sets, records, judged) {
  const key = (c) => `${c.token} ${c.writer} ${c.reader}`, known = new Set(judged.flatMap((d) => d.candidates.map(key)));
  return sharedIdentifiers(base, sets, records).filter((c) => !known.has(key(c)) && ![c.writer, c.reader].includes(DOC_ITEM));
}

// ---------- supplement records ----------

/** Records by sequence number. Approval records come before every quality record and are always active. */
export function orderRecords(records) {
  const out = [...records].sort((a, b) => a.seq - b.seq);
  out.forEach((r, i) => {
    const fail = (message) => { throw new ChangeError('record', `보완 기록 ${r.seq}: ${message}`, [r.item]); };
    if (r.seq === out[i - 1]?.seq) fail('순번이 겹침');
    if (![...APPROVAL_REASONS, ...QUALITY_REASONS].includes(r.reason)) fail(`모르는 이유 ${r.reason}`);
    if (!APPROVAL_REASONS.includes(r.reason)) return;
    if (!r.active) fail('승인 내용 기록은 뺄 수 없음');
    if (QUALITY_REASONS.includes(out[i - 1]?.reason)) fail('승인 내용 기록이 품질 보완 기록보다 뒤에 있음');
  });
  return out;
}

/** One record applied to the page left by the records before it. */
function applyEdits(page, record) {
  const edits = resolveEdits(page, record).map((e, i) => ({ ...e, i })).sort((a, b) => a.start - b.start || a.end - b.end || a.i - b.i);
  let out = '', at = 0;
  for (const e of edits) {
    if (e.start < at) throw new ChangeError('overlap', `보완 기록 ${record.seq}: 편집끼리 구간이 겹침`, [record.item]);
    out += page.slice(at, e.start) + e.text;
    at = e.end;
  }
  out += page.slice(at);
  const problems = scriptProblems(page, out);
  if (problems.length) throw new ChangeError('script', `보완 기록 ${record.seq}: ${problems.join(', ')}`, [record.item]);
  return out;
}

/** { text, records }: the active records applied in order, and every record with its two hashes set. */
export function applyRecords(page, records) {
  let text = page;
  const done = orderRecords(records).map((r) => {
    const beforeSha256 = sha256(text);
    if (r.active) text = applyEdits(text, r);
    return { ...r, beforeSha256, afterSha256: sha256(text) };
  });
  return { text, records: done };
}

const sameChar = (a, b) => (a && b ? a.source === b.source && a.from === b.from : a === b);
/** True when an edit stands at the same place in two pages, not at the same words somewhere else. */
const samePlace = (a, b) => samePieces(a.gone, b.gone) && (a.gone.length > 0 || sameChar(a.left, b.left) || sameChar(a.right, b.right));

/**
 * { text, records, removed }: the page without some quality records. A later quality record whose place disappears or
 * moves with them is removed too. `removed` holds the sequence numbers taken out now.
 */
export function removeRecords(page, records, seqs) {
  const out = orderRecords(records).map((r) => ({ ...r })), removed = [];
  for (const seq of seqs) {
    const r = out.find((x) => x.seq === seq);
    if (!r) throw new ChangeError('record', `없는 보완 기록: ${seq}`);
    if (APPROVAL_REASONS.includes(r.reason)) throw new ChangeError('record', `승인 내용 기록은 뺄 수 없음: ${seq}`, [r.item]);
  }
  // The page is built twice, with and without the removed records, to compare where each later record stands.
  const put = (to, places, inserts) => places.map((p, i) => ({ ...p, insert: inserts[i].insert })).sort((a, b) => a.start - b.start || a.end - b.end).reverse().reduce((p, e) => splice(p, e.start, e.end, e.insert), to);
  let all = whole({ text: page }), less = all;
  for (const r of out.filter((x) => x.active)) {
    const own = placesOf(all, r); // throws for a record that already fails, which does not depend on a removed one
    let now = null;
    if (!seqs.includes(r.seq)) {
      try { now = placesOf(less, r); } catch (e) { if (e.code !== 'anchor' || !removed.length) throw e; }
    }
    all = put(all, own, own);
    if (now?.every((p, i) => samePlace(p, own[i]))) less = put(less, now, own); else { r.active = false; removed.push(r.seq); }
  }
  return { ...applyRecords(page, out), removed };
}

// ---------- what a record may not bring in ----------

const squeeze = (s) => s.replace(/\s+/g, ' ').trim();
/** What the styles of a page say: `selector { property: value }` with the rules around it, one entry for each selector of a list. */
function declarationsOf(html) {
  html = asRead(html);
  const css = scanHtml(html).raw.filter((p) => p.name === 'style').map((p) => html.slice(p.start, p.end).replace(/\/\*[^]*?\*\//g, ' ')).join('\n'), out = new Set(), open = [];
  let from = 0;
  for (const { 0: c, index } of css.matchAll(/[{};]/g)) {
    const text = squeeze(css.slice(from, index));
    from = index + 1;
    if (c === '{') { open.push(text); continue; }
    if (text && open.length) for (const s of open.at(-1).split(',')) out.add(`${[...open.slice(0, -1), s.trim()].join(' ')} { ${text.replace(/\s*:\s*/, ': ')} }`);
    if (c === '}') open.pop();
  }
  return out;
}
const MARK = /\s*data-mx(?:-item)?\s*=\s*\\?(["']).*?\\?\1/g, LONG = 6;
/** The words that a page shows, also those in its scripts: texts between tags, attributes that are read out, and strings of a script with a space or a letter of another script than Latin. */
const saidIn = (page) => { const s = asRead(page); return new Set([...s.split(/<[^<>]*>|\$\{[^{}]*\}/), ...[...s.matchAll(/(?:placeholder|title|alt|aria-label)\s*=\s*\\?(["'])(.*?)\\?\1/g)].map((m) => m[2]), ...[...s.matchAll(/(["'`])((?:(?!\1)[^\\\n])*)\1/g)].map((m) => m[2]).filter((v) => /\s|[^\x00-\x7f]/.test(v))]
  .map(squeeze).filter((v) => v.length >= LONG && /\p{L}{2}/u.test(v) && !/[<>{}=;]/.test(v))); };
/** The edits of a set or a record outside the styles, without marks: what was there, what stands there now and what is beside it. */
function changesIn(written, entry) {
  const page = asRead(written);
  return resolveEdits(page, entry).flatMap(({ start, end, text }, i) => (entry.edits[i].layer === 'css' ? []
    : [{ old: squeeze(page.slice(start, end)), fresh: squeeze(text.replace(MARK, '')), near: squeeze(`${page.slice(Math.max(0, start - 20), start)}|${page.slice(end, end + 20)}`) }]));
}
/** What `after` has and `before` has not. */
const added = (read, before, after) => { const was = read(before); return [...read(after)].filter((x) => !was.has(x)); };
const sameChange = (a, b) => a.old === b.old && a.fresh === b.fresh && a.near === b.near;

/** What a refused set would have brought: { items, styles, changes, said }, or null when it cannot be applied, so that nobody has seen it. */
function broughtBy(base, set, pool) {
  const chain = [], add = (s) => { if (chain.includes(s)) return; for (const id of s.requires) { const need = pool.find((x) => x !== s && x.items.some((v) => v.item === id)); if (need) add(need); } chain.push(s); };
  try {
    add(set);
    const before = composeSets(base, chain.slice(0, -1)), after = composeSets(base, chain);
    return { items: itemsOf(set).join(', '), styles: added(declarationsOf, before, after), said: added(saidIn, before, after), changes: changesIn(before, set) };
  } catch (e) { if (e instanceof ChangeError) return null; throw e; }
}
/** The first thing that a record brings into a page and a refused item would have brought too, or undefined. `approved` is the page before the quality records. */
function takenFrom(refused, { before, after, record, approved }) {
  const styles = added(declarationsOf, before, after), said = added(saidIn, before, after), changes = changesIn(before, record), known = declarationsOf(approved);
  return refused.styles.find((d) => styles.includes(d) && !known.has(d)) ?? refused.said.find((w) => said.some((s) => s.includes(w)) && !approved.includes(w)) ?? refused.changes.find((c) => changes.some((x) => sameChange(x, c)))?.fresh;
}

/**
 * Records that do what their reason does not allow. One of the document changes its title only. A quality record does not
 * bring in a change of `refused`, the sets of items that the user did not approve; `pool` are the sets that those may need.
 */
export function recordProblems({ base, sets, records, refused = [], pool = refused }) {
  const out = [], brought = refused.map((s) => broughtBy(base, s, pool)).filter(Boolean);
  let page = composeSets(base, sets), approved = page;
  for (const r of orderRecords(records).filter((x) => x.active)) {
    const next = applyEdits(page, r), isQuality = QUALITY_REASONS.includes(r.reason);
    if (r.reason === 'document' && outsideTitle(page) !== outsideTitle(next)) out.push(`문서 제목이 아닌 것을 바꾼 기록: ${r.seq}. 이유 코드 document 는 <title> 과 document.title 만 바꿈`);
    if (!isQuality) approved = next;
    for (const b of isQuality ? brought : []) {
      const taken = takenFrom(b, { before: page, after: next, record: r, approved });
      if (taken !== undefined) out.push(`거절하거나 보류한 항목의 변경을 품질 보완으로 넣음: 보완 기록 ${r.seq}, ${b.items}. ${taken.slice(0, 80) || '없앤 글이나 요소'}`);
    }
    page = next;
  }
  return out;
}

// ---------- the improved page ----------

/** One hash for a list of sets, whatever its order. */
export const hashSets = (sets) => hashJson(sets.map(hashJson).sort());

/** The improved page made again from the base page, the approved sets and the records. `base` is a Buffer. */
export function rebuild({ base, sets, records = [] }) {
  const stateSteps = mergeStateSteps(sets, records);
  const done = applyRecords(composeSets(documentText(base), sets), records);
  return { ...done, sha256: sha256(done.text), setSha256: hashSets(sets), stateSteps };
}

/** Why `modify` (a Buffer) is not what the records give; empty when it is. */
export function rebuildProblems({ base, sets, records = [], modify }) {
  let made;
  try { made = rebuild({ base, sets, records }); } catch (e) { if (e instanceof PfError) return [e.message]; throw e; }
  const problems = made.records.filter((r) => {
    const stored = records.find((x) => x.seq === r.seq);
    return stored.beforeSha256 !== r.beforeSha256 || stored.afterSha256 !== r.afterSha256;
  }).map((r) => `보완 기록 ${r.seq} 의 해시가 다시 만든 결과와 다름`);
  if (sha256(modify) !== made.sha256) problems.push('개선본이 기록에서 다시 만든 결과와 다름');
  return problems;
}
