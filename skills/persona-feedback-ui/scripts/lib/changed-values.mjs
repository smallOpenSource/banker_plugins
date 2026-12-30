// changed-values.mjs: which values of the page as it was the change sets replace, read from their edits.
//   changedValues(base, entries)   [{ items, name, before, after, made }] of [{ items: ['S01-1'], edits }]. before and after
//                                  are lists of what is gone and of what came for it, [] when nothing of that kind came.
//                                  made: code puts the new value together, so that before and after are parts of a text
//   valueLine(change)              one of them for a reader: 입력값 "3/4" 대신 "12/29"
//   changedHere(runDir)            those of the approved sets and records, or before an answer to checkpoint 2 those of the
//                                  recommended options. { items, held, line }, held: only when the user approves it
//   droppedIn(at, { changes, items, removes })   [{ texts, places, why }]: texts that the changes took off the screen and the
//                                  items do not name. why: what `removes` of the change set says of it, or ''
//   droppedLine(d)                 one of them for a reader: "2층 자리"(S01:start). 까닭: ...
//   droppedHere(runDir)            [{ items, held, texts, places, why }] of a run, from the pages it has measured
//   leftOut({ asked, edits, base, shown })   the words in quotes that an item asks for and neither its edits nor the texts of
//                                  its picture hold. What the page had before does not count
//   partialHere(runDir)            [{ item, words }] of the recommended options that have a picture
//   askedOf(item, decision, option), textsOf(elements)   the texts for `asked` and `shown`
//   leftOutLine(words)             for a reader: 이 시안에 없는 글자 "예약 가능"
//   textDiff(a, b)                 { cur, aft }: the texts that one list has more often than the other, or null when none
//   quoted(list)                   the first of them in quotes, long ones cut, and how many there are besides
//   saysOf(texts, words)           whether `words` name a text that came, or where none came one that is gone
//   deniesOf(texts, words)         whether `words` say that something stayed or was not done, and nowhere what changed
// A change set gave a date field another date, which its item had not asked for. The slides said that the date had stayed,
// and the user was told nothing. Nothing here judges a change: it is put before the one who looks and before the user.
// Another wrote the state of a seat in the place of its floor, and nobody learned that the floor was gone.
// The edits are read as text and not run, so a value that new code makes shows as gone. What code puts together with
// words is taken from the measured page, where there is one: a report told a reader that a button now said 선택') + '.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chooseSets, documentText, orderRecords } from './change-set.mjs';
import { targetsOf } from './picks.mjs';
import { filledIn, hashJson } from './run-state.mjs';
import { DOC_ITEM, groupBy, loadRun } from './schema.mjs';

const AROUND = 400, LONG = 60, MANY = 4;
/** Where a value stands: a comment, an attribute, the words between two tags with the code among them, a string of a script, a tag, a number, a word. */
const TOKEN = /<!--[^]*?-->|(?<attr>[\w:@.-]+)\s*=\s*(?<value>"[^"<]*"|'[^'<]*')|(?<=(?:^|<\/?[a-z])[^<>]*>)(?<text>(?:[^<>]|=>|\s[<>]=?\s)+)(?=<\/?[a-z])|(?<string>"[^"<\n]*"|'[^'<\n]*'|`[^`<]*`)|<\/?[a-z][\w-]*|(?<number>(?<![\w.])\d+(?:\.\d+)?(?![\w.]))|(?<word>[\p{L}_$][\p{L}\p{N}_$-]*)/giu;
const FLAGS = ['checked', 'selected', 'disabled', 'readonly', 'required', 'hidden', 'multiple'];
/** How a thing looks or is called in the code. The pictures show the first, and nobody reads the second. */
const LOOKS = /^(?:class(?:Name)?|style|id|for|size|rows|cols|width|height|d|points|viewbox|fill|stroke[\w-]*|c?[xyr][12]?|r[xy]|transform|data-mx[\w-]*|aria-(?:labelledby|describedby|controls|owns))$/i;
const NAMES = { value: '입력값', placeholder: '입력란의 안내 글', 'aria-label': '읽어 주는 이름', alt: '그림의 설명', href: '링크 주소', text: '글자', string: '코드의 글', number: '코드의 숫자', flag: '설정' };

const bare = (s) => s.replace(/\s+/g, ' ').trim();
/** Where code begins in a markup string: ' + name + ' or ${name}. */
const CODE = /["'`]\s*\+|\$\{/, HOLE = /\$\{((?:[^{}]|\{[^{}]*\})*)(?:\}|$)/;
/** A string of code with what stands before it. The last one may have no end: the markup goes on in it. */
const WRITTEN = /([=!]=\s*|[\w$]\s*[([]\s*)?(["'`])((?:\\[^]|(?!\2)[^\\])*)(?:\2|$)/g;
/** 'full' in s.state === 'full', and the names in $("day") and s["name"]. Nobody reads them on the page. */
const isName = (before = '', value) => /=/.test(before) || (before !== '' && /^[#.]?[a-z][\w-]*$/.test(value));
const joined = (parts) => ({ words: parts.flatMap((p) => p.words), names: parts.flatMap((p) => p.names) });
/**
 * { words, names } of a text of the markup. names are those in the code between the words. One that is gone took what it
 * showed with it. They are no words for a reader, but the strings of the code are: it may put them there.
 */
function partsOf(text) {
  const code = CODE.exec(text);
  if (!code) return { words: [text], names: [] };
  if (code[0] === '${') return joined(text.split(HOLE).map((part, i) => (i % 2 ? codeParts(part) : { words: [part], names: [] })));
  return joined([{ words: [text.slice(0, code.index)], names: [] }, codeParts(text.slice(code.index + code[0].length))]);
}
function codeParts(code) {
  const names = code.replace(WRITTEN, '$1 ').match(/[A-Za-z_$][\w$]*(?:\.[\w$]+)*/g) ?? [], strings = [...code.matchAll(WRITTEN)].filter((m) => !isName(m[1], m[3]));
  return joined([{ words: [], names }, ...strings.map((m) => (m[2] === '`' ? partsOf(m[3]) : { words: [m[3].replace(/\\(["'])/g, '$1')], names: [] }))]);
}
/** The words of a text or an attribute as values, each with whether code puts it together with something else. */
const wordsAs = (name, { words, names }) => words.map((w) => [name, bare(w), names.length > 0 || words.length > 1]);

const inside = (literal) => bare(literal.slice(1, -1));
/** What the pattern takes for a string when it begins at the end of one: " + (n > 1 ? ". */
const BETWEEN = /^\s*[+)\]?:,;][^]*[+([?:,=]\s*$/;
/** [name, value, made] of what a part of TOKEN holds. In a script a number may be a value; elsewhere it is in the words. */
const VALUES = {
  attr: (g) => (LOOKS.test(g.attr) ? [] : wordsAs(g.attr.toLowerCase(), partsOf(inside(g.value)))),
  text: (g) => { const parts = partsOf(g.text); return [...wordsAs('text', parts), ...parts.names.map((n) => ['code', n])]; },
  string: (g) => (/^[a-z][\w-]*$/.test(inside(g.string)) || BETWEEN.test(inside(g.string)) ? [] : [['string', inside(g.string)]]), // 'full' is a name in the code
  number: (g, script) => (script ? [['number', g.number]] : []),
  word: (g, script) => (!script && FLAGS.includes(g.word) ? [['flag', g.word]] : []),
};
const valuesIn = (code, layer) => [...code.matchAll(TOKEN)].flatMap(({ groups }) => {
  const kind = Object.keys(VALUES).find((k) => groups[k]);
  return kind ? VALUES[kind](groups, layer === 'logic') : [];
}).filter(([, v]) => /[\p{L}\p{N}]/u.test(v));

/** An edit with what stands around it up to the next tag or line, so that a part of a value is read as the whole value. */
function widened(base, { find, text }) {
  const at = base.indexOf(find);
  if (!find || at < 0 || base.indexOf(find, at + 1) >= 0) return [find, text];
  const lead = base.slice(Math.max(0, at - AROUND), at), rest = base.slice(at + find.length, at + find.length + AROUND);
  const from = Math.max(lead.lastIndexOf('<'), lead.lastIndexOf('\n')), to = rest.search(/[<\n]/);
  const before = from < 0 && at > AROUND ? '' : lead.slice(Math.max(0, from)), after = to < 0 ? rest : rest.slice(0, to + 3); // with the first letters of the tag
  return [before + find + after, before + text + after];
}

const counted = (list) => list.reduce((n, v) => n.set(v, (n.get(v) ?? 0) + 1), new Map());
/** What `a` has more often than `b`, each value once. */
const more = (a, b) => { const there = counted(b); return [...counted(a)].filter(([v, n]) => n > (there.get(v) ?? 0)).map(([v]) => v); };

/** Entries that share an item: a record may take back what a set did. */
function related(entries) {
  const groups = [];
  for (const entry of entries) {
    const near = groups.filter((g) => g.some((e) => e.items.some((id) => entry.items.includes(id))));
    for (const g of near) groups.splice(groups.indexOf(g), 1);
    groups.push([...near.flat(), entry]);
  }
  return groups;
}

export function changedValues(base, entries) {
  const out = new Map();
  for (const group of related(entries)) {
    const edits = group.flatMap((e) => e.edits.filter((x) => x.layer !== 'css').map((x) => {
      const [find, text] = x.op === 'replace' ? widened(base, x) : ['', x.text];
      return { items: e.items, was: valuesIn(find, x.layer), now: valuesIn(text, x.layer) };
    }));
    const lost = more(edits.flatMap((e) => e.was.map(([, v]) => v)), edits.flatMap((e) => e.now.map(([, v]) => v))); // the others only moved
    for (const { items, was, now } of edits) for (const name of new Set(was.map(([n]) => n))) {
      const of = (list) => list.filter(([n]) => n === name).map(([, v]) => v), madeIn = (list) => list.filter(([n, , made]) => n === name && made).map(([, v]) => v);
      const longer = of(was).filter((v) => madeIn(now).includes(v) && !madeIn(was).includes(v)); // the same word, now a part of a text
      const before = [...new Set([...more(of(was), of(now)).filter((v) => lost.includes(v)), ...longer])];
      if (before.length) { const change = { items, name, before, after: [...new Set([...longer, ...more(of(now), of(was))])], made: madeIn(now).length > 0 }; out.set(hashJson(change), change); }
    }
  }
  return [...out.values()];
}

const cutTo = (v) => (v.length > LONG ? `${v.slice(0, LONG)}(뒤 줄임)` : v);
export const quoted = (list) => [...list.slice(0, MANY).map((v) => `"${cutTo(v)}"`), ...(list.length > MANY ? [`그 밖 ${list.length - MANY}개`] : [])].join(', ');
export const valueLine = ({ name, before, after }) => `${NAMES[name] ?? name} ${quoted(before)}${after.length ? ` 대신 ${quoted(after)}${before.some((v) => after.includes(v)) ? '(다른 말과 이어짐)' : ''}` : ' 없앰'}`;

// ---------- what is gone from the screen ----------

const wordsOf = (text) => text.match(/[\p{L}\p{N}]+/gu) ?? [], lettersOf = (word) => word.replace(/\d+/g, ''), kindOf = (word) => word.replace(/\d+/g, '0');
export function textDiff(a, b) {
  const cur = more(a, b), aft = more(b, a);
  return cur.length || aft.length ? { cur, aft } : null;
}
const ENOUGH = 20; // letters of a word that is too long for a slide
/** One word is enough. Whether the rest is true is for the one who looks. "가능으로" names 가능, and "12" does not name 1. */
export function saysOf({ cur, aft }, words) {
  const plain = (text) => wordsOf(text.normalize('NFC').toLowerCase()), [was, now] = [cur, aft].map((list) => list.flatMap(plain)), come = more(now, was), wanted = come.length ? come : more(was, now);
  const names = (t, w) => (w.length > ENOUGH ? t.startsWith(w.slice(0, ENOUGH)) : t.startsWith(w) && !/^\d/.test(t.slice(w.length)));
  return !wanted.length || plain(words).some((t) => wanted.some((w) => names(t, w)));
}

/** The parts of a sentence that say something of their own: "2층은 그대로 두고 | 상태를 덧붙임". */
const CLAUSE = /[.,;\n]\s*|(?<=[가-힣](?:고|며|되|면서|지만|는데)|\s채로?)\s+/u;
const NOT_DONE = /지(?:는|도)?\s*(?:않(?!으면|은|는)|못)|(?:변경|변화|차이)(?:한 것|된 것)?(?:은|는|이|가|도)?\s*없/, STAYED = /그대로|현재대로|지금(?:대로|처럼)|유지/;
/** Words for a change of a text. One that only makes it larger or darker is none. */
const TOLD = /덧붙|붙[이임여어인]|더[하한함해]|추가|바[꾸꿈꿨뀌뀐뀜꿔]|고[치친침쳐쳤]|달라|넣|없[애앤앰]|[뺐뺀뺌]|빼|지[우운움워]|함께|표시(?:[하한함해된됨]|\s*$)|적[어음]|알[려리림]|구분/;
/** One clause that tells of the change is enough. A slide with the result 고침 said only that the text had stayed. */
export function deniesOf(texts, words) {
  const clauses = words.normalize('NFC').split(CLAUSE).filter(Boolean), done = clauses.filter((c) => !NOT_DONE.test(c));
  if (done.length === clauses.length && !clauses.some((c) => STAYED.test(c))) return false;
  return !done.some((c) => TOLD.test(c) && !STAYED.test(c)) && !saysOf(texts, done.join(' '));
}

/** 2층 and 3층 are one word here, and a time or a number none: those change with the data. What the source still writes is only not shown now. */
function droppedTexts(was, now, changes) {
  const seen = (list) => list.filter((e) => e.visible && e.text), kinds = (list) => seen(list).flatMap((e) => wordsOf(e.text).filter(lettersOf).map(kindOf)), there = kinds(now);
  const written = new Set(changes.filter((c) => ['text', 'string'].includes(c.name)).flatMap((c) => c.before.flatMap(wordsOf).map(lettersOf))), code = changes.some((c) => c.name === 'code');
  const lost = new Set(more(kinds(was), there).filter((w) => written.has(lettersOf(w)) || (code && !there.includes(w)))), out = new Map();
  for (const { text } of seen(was)) {
    const words = [...new Set(wordsOf(text).filter((w) => lost.has(kindOf(w))).map(lettersOf))], same = kindOf(text);
    if (words.length && !out.has(same)) out.set(same, { text: bare(text), words, made: !words.some((w) => written.has(w)) });
  }
  return [...out.values()];
}

/**
 * The dropped texts of several places that no item names in its `fix` or an old wording. `at` is [{ place, was, now }], the
 * measured elements. What code had made, as the names of a list, is one entry, and one of `removes` answers for it.
 */
export function droppedIn(at, { changes, items, removes = [] }) {
  const out = new Map(), named = (text) => (d) => d.words.every((w) => text.includes(w)), asked = named(items.flatMap((x) => [...x.fix, ...x.wording.map((w) => w.before ?? '')]).join('\n'));
  for (const { place, was, now } of at) for (const d of droppedTexts(was, now, changes).filter((v) => !asked(v))) {
    const key = d.made ? '' : d.words.join(' '), had = out.get(key) ?? { texts: [], places: [], why: '' };
    out.set(key, { texts: [...new Set([...had.texts, d.text])], places: [...new Set([...had.places, place])], why: had.why || filledIn(removes.find((r) => named(r.text)(d))?.why) });
  }
  return [...out.values()];
}
export const droppedLine = ({ texts, places, why }) => `${quoted(texts)}(${places.join(', ')}). ${why ? `까닭: ${why}` : '까닭을 적지 않음'}`;

/** Text of a page or of code, with one sign for each number and each value that code puts in. */
const asRead = (s) => s.replace(/\\(["'`])/g, '$1').replace(/&amp;/g, '&').replace(/\$\{[^}]*\}|(["'`])\s*\+[^+"'`]+\+\s*["'`]|\d+/g, '0').replace(/\s+/g, ' ');
export const IN_QUOTES = /"([^"\n]+)"|“([^”\n]+)”|‘([^’\n]+)’|(?<!\w)'((?:[^'\n]|(?<=\w)'(?=\w))+)'/g;
export function leftOut({ asked, edits, base, shown }) {
  const words = [...new Set(asked.flatMap((t) => [...t.matchAll(IN_QUOTES)].map((m) => m.slice(1).find(Boolean).trim())))], there = asRead([base, ...edits.map((e) => e.text), ...shown].join('\n'));
  return words.filter((w) => /\p{L}/u.test(w) && !there.includes(asRead(w)));
}
/** What the user reads of an item and of its option, and every text of measured elements. */
export const askedOf = (x, decision, option = decision.pick) => [...(option === decision.pick ? x.fix : []), decision.options.find((o) => o.id === option)?.text ?? ''];
export const textsOf = (elements) => elements.flatMap((e) => [e.text, ...Object.values(e.attrs ?? {})]).filter(Boolean);
export const leftOutLine = (words) => `이 시안에 없는 글자 ${quoted(words)}`;

// ---------- the sets of a run ----------

/** What the user approved, with the records that were made afterwards. */
function approvedOf({ approvedItems }, sets, records) {
  const used = approvedItems.map((a) => a.changesSha256);
  return [...sets.filter((s) => used.includes(hashJson(s))).map((s) => entryOf(s)), ...orderRecords(records).filter((r) => r.active && r.item !== DOC_ITEM).map((r) => ({ items: [r.item], edits: r.edits, removes: [], held: false }))];
}
/** What is recommended, and each item on hold, which the user may approve too. */
function proposedOf({ decisions }, sets) {
  const targets = targetsOf(decisions), action = (x) => targets.get(x.item)?.defaultAction, picked = sets.filter((s) => s.items.every((x) => targets.get(x.item)?.decision.pick === x.option));
  const chosen = [...new Map(picked.flatMap((s) => s.items).filter((x) => action(x) === 'implement').map((x) => [x.item, x])).values()];
  return [...chooseSets(picked, chosen).map((s) => entryOf(s)), ...picked.filter((s) => s.items.length === 1 && action(s.items[0]) === 'hold').map((s) => entryOf(s, true))];
}
const entryOf = (set, held = false) => ({ items: set.items.map((x) => x.item), edits: set.edits, removes: set.removes ?? [], held });

function readChanges(runDir, docs) {
  const of = (f) => docs.get(f)?.value, all = (kind) => [...docs.values()].filter((d) => d.kind === kind && d.value).map((d) => d.value), sets = all('change-set'), approval = of('approval-2.json');
  if (!sets.length) return { entries: [], changes: [] };
  const entries = approval ? approvedOf(approval, sets, all('supplement')) : proposedOf(of('decisions-2.json'), sets);
  return { entries, changes: changedValues(documentText(readFileSync(join(runDir, 'base.html'))), entries) };
}

/** From what the user is asked about, so the answer changes nothing here. An item without a picture is told as that. */
export function partialHere(runDir, docs = loadRun(runDir)) {
  const of = (f) => docs.get(f).value, { items } = of('items.json'), targets = targetsOf(of('decisions-2.json').decisions), { entries } = of('previews.json');
  const sets = [...docs.values()].filter((d) => d.kind === 'change-set' && d.value).map((d) => d.value), base = documentText(readFileSync(join(runDir, 'base.html')));
  return items.flatMap((x) => {
    const { decision: d, defaultAction } = targets.get(x.id), own = sets.filter((s) => s.items.some((i) => i.item === x.id && i.option === d.pick));
    const shown = entries.filter((e) => e.elements && e.kind !== 'alternative' && e.items.includes(x.id)).flatMap((e) => textsOf(docs.get(e.elements.file)?.value?.items ?? []));
    const words = defaultAction === 'none' || !own.length || !shown.length ? [] : leftOut({ asked: askedOf(x, d), edits: own.flatMap((s) => s.edits), base, shown });
    return words.length ? [{ item: x.id, words }] : [];
  });
}

export function changedHere(runDir, docs = loadRun(runDir)) {
  const { entries, changes } = readChanges(runDir, docs), held = new Set(entries.filter((e) => e.held).flatMap((e) => e.items));
  return changes.filter((c) => c.name !== 'code').map((c) => ({ items: c.items, held: c.items.some((id) => held.has(id)), line: valueLine(asShown(docs, c)) }));
}

const AFTER = 'shots/aft/elements.json', placeOf = (e) => `${e.screen}:${e.state}${e.probe ? `#${e.probe}` : ''}`;
/** The measured pages that show an entry: the improved page, or before there is one the preview of the item. */
function shownOf(docs, { items }) {
  const improved = docs.get(AFTER)?.value, previews = docs.get('previews.json')?.value?.entries ?? [];
  if (improved) return [improved];
  const own = previews.filter((e) => e.elements && !e.probe && e.kind !== 'alternative' && e.items.some((id) => items.includes(id)));
  return (own.some((e) => e.kind === 'single') ? own.filter((e) => e.kind === 'single') : own).map((e) => docs.get(e.elements.file)?.value).filter(Boolean);
}
/** A change that code puts together, with the whole texts of the measured pages in the place of its parts. */
function asShown(docs, change) {
  if (!change.made) return change;
  const read = (e) => bare((change.name === 'text' ? e.text : e.attrs?.[change.name]) ?? ''), texts = (list) => [...new Set(list.filter((e) => e.visible).map(read).filter(Boolean))];
  const page = shownOf(docs, change).flatMap((p) => p.items), was = texts(docs.get('elements.json')?.value?.items ?? []), now = texts(page);
  const whole = (parts, list) => { const found = list.filter((t) => parts.some((p) => t.includes(p))); return [...found, ...parts.filter((p) => !found.some((t) => t.includes(p)))]; };
  const come = texts(page.filter((e) => !e.item || change.items.includes(e.item))).filter((t) => !was.includes(t));
  return { ...change, before: whole(change.before, was.filter((t) => !now.includes(t))), after: whole(change.after, come) };
}
export function droppedHere(runDir, docs = loadRun(runDir)) {
  const { entries, changes } = readChanges(runDir, docs), current = docs.get('elements.json')?.value?.items ?? [], items = docs.get('items.json')?.value?.items ?? [];
  const sets = groupBy(entries, (e) => e.items.join()); // an item has its set and the records made afterwards
  return [...sets.values()].map((list) => ({ ...list[0], removes: list.flatMap((e) => e.removes) })).flatMap((entry) => {
    const own = changes.filter((c) => c.items.join() === entry.items.join()), at = (list, place) => list.filter((e) => placeOf(e) === place);
    const places = own.length ? shownOf(docs, entry).flatMap((page) => [...new Set(page.items.map(placeOf))].map((place) => ({ place, was: at(current, place), now: at(page.items, place) }))) : [];
    return droppedIn(places, { changes: own, items: items.filter((x) => entry.items.includes(x.id)), removes: entry.removes }).map((d) => ({ items: entry.items, held: entry.held, ...d }));
  });
}
