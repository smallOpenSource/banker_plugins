// changed-values.mjs: which values of the page as it was the change sets replace, read from their edits.
//   changedValues(base, entries)   [{ items, name, before, after }] of [{ items: ['S01-1'], edits }]. before and after are
//                                  lists of what is gone and of what came for it, [] when nothing of that kind came
//   valueLine(change)              one of them for a reader: 입력값 "3/4" 대신 "12/29"
//   changedHere(runDir)            those of the approved sets and records, or before an answer to checkpoint 2 those of the
//                                  recommended options. { items, held, line }, held: only when the user approves it
// A change set gave a date field another date, which its item had not asked for. The slides said that the date had stayed,
// and the user was told nothing. Nothing here judges a change: it is put before the one who looks and before the user.
// The edits are read as text and not run, so a value that new code makes shows as gone.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chooseSets, documentText, orderRecords } from './change-set.mjs';
import { targetsOf } from './picks.mjs';
import { hashJson } from './run-state.mjs';
import { DOC_ITEM, loadRun } from './schema.mjs';

const AROUND = 400, LONG = 60, MANY = 4;
/** Where a value stands: a comment, an attribute, the words between two tags, a string of a script, a tag, a number, a word. */
const TOKEN = /<!--[^]*?-->|(?<attr>[\w:@.-]+)\s*=\s*(?<value>"[^"<]*"|'[^'<]*')|(?<=(?:^|<\/?[a-z])[^<>]*>)(?<text>[^<>]+)(?=<\/?[a-z])|(?<string>"[^"<\n]*"|'[^'<\n]*'|`[^`<]*`)|<\/?[a-z][\w-]*|(?<number>(?<![\w.])\d+(?:\.\d+)?(?![\w.]))|(?<word>[\p{L}_$][\p{L}\p{N}_$-]*)/giu;
const FLAGS = ['checked', 'selected', 'disabled', 'readonly', 'required', 'hidden', 'multiple'];
/** How a thing looks or is called in the code. The pictures show the first, and nobody reads the second. */
const LOOKS = /^(?:class(?:Name)?|style|id|for|size|rows|cols|width|height|d|points|viewbox|fill|stroke[\w-]*|c?[xyr][12]?|r[xy]|transform|data-mx[\w-]*|aria-(?:labelledby|describedby|controls|owns))$/i;
const NAMES = { value: '입력값', placeholder: '입력란의 안내 글', 'aria-label': '읽어 주는 이름', alt: '그림의 설명', href: '링크 주소', text: '글자', string: '코드의 글', number: '코드의 숫자', flag: '설정' };

/** Code between the words of a markup string: ' + name + ' or ${name}. The words that it may put there are words too. */
const CODE = /(["'`])\s*\+[^]*?\+\s*\1|\$\{[^{}]*\}/g, WRITTEN = /([=!]=\s*)?(["'`])([^"'`]*)\2/g;
const wordsIn = (text) => [...text.split(CODE).filter((_, i) => i % 2 === 0), ...[...text.matchAll(CODE)].flatMap(([code]) => [...code.replace(/^["'`]\s*\+|\+\s*["'`]$/g, '').matchAll(WRITTEN)].filter((m) => !m[1]).map((m) => m[3]))];

const bare = (s) => s.replace(/\s+/g, ' ').trim();
const inside = (literal) => bare(literal.slice(1, -1));
/** [name, value] of what a part of TOKEN holds. In a script a number may be a value; elsewhere it is in the words. */
const VALUES = {
  attr: (g) => (LOOKS.test(g.attr) ? [] : [[g.attr.toLowerCase(), inside(g.value)]]),
  text: (g) => wordsIn(g.text).map((w) => ['text', bare(w)]),
  string: (g) => (/^[a-z][\w-]*$/.test(inside(g.string)) ? [] : [['string', inside(g.string)]]), // 'full' is a name in the code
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
      const of = (list) => list.filter(([n]) => n === name).map(([, v]) => v), before = more(of(was), of(now)).filter((v) => lost.includes(v));
      if (before.length) { const change = { items, name, before, after: more(of(now), of(was)) }; out.set(hashJson(change), change); }
    }
  }
  return [...out.values()];
}

const cutTo = (v) => (v.length > LONG ? `${v.slice(0, LONG)}(뒤 줄임)` : v);
const quoted = (list) => [...list.slice(0, MANY).map((v) => `"${cutTo(v)}"`), ...(list.length > MANY ? [`그 밖 ${list.length - MANY}개`] : [])].join(', ');
export const valueLine = ({ name, before, after }) => `${NAMES[name] ?? name} ${quoted(before)}${after.length ? ` 대신 ${quoted(after)}` : ' 없앰'}`;

/** What the user approved, with the records that were made afterwards. */
function approvedOf({ approvedItems }, sets, records) {
  const used = approvedItems.map((a) => a.changesSha256);
  return [...sets.filter((s) => used.includes(hashJson(s))).map((s) => entryOf(s)), ...orderRecords(records).filter((r) => r.active && r.item !== DOC_ITEM).map((r) => ({ items: [r.item], edits: r.edits, held: false }))];
}
/** What is recommended, and each item on hold, which the user may approve too. */
function proposedOf({ decisions }, sets) {
  const targets = targetsOf(decisions), action = (x) => targets.get(x.item)?.defaultAction, picked = sets.filter((s) => s.items.every((x) => targets.get(x.item)?.decision.pick === x.option));
  const chosen = [...new Map(picked.flatMap((s) => s.items).filter((x) => action(x) === 'implement').map((x) => [x.item, x])).values()];
  return [...chooseSets(picked, chosen).map((s) => entryOf(s)), ...picked.filter((s) => s.items.length === 1 && action(s.items[0]) === 'hold').map((s) => entryOf(s, true))];
}
const entryOf = (set, held = false) => ({ items: set.items.map((x) => x.item), edits: set.edits, held });

export function changedHere(runDir, docs = loadRun(runDir)) {
  const of = (f) => docs.get(f)?.value, all = (kind) => [...docs.values()].filter((d) => d.kind === kind && d.value).map((d) => d.value), sets = all('change-set'), approval = of('approval-2.json');
  if (!sets.length) return [];
  const entries = approval ? approvedOf(approval, sets, all('supplement')) : proposedOf(of('decisions-2.json'), sets), held = new Set(entries.filter((e) => e.held).flatMap((e) => e.items));
  return changedValues(documentText(readFileSync(join(runDir, 'base.html'))), entries).map((c) => ({ items: c.items, held: c.items.some((id) => held.has(id)), line: valueLine(c) }));
}
