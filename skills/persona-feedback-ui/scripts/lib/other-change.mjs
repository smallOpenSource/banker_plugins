// other-change.mjs: a recommended option whose words tell of another change than its item does.
//   otherChange(docs)          [{ id, option, items, words, after, form }] of items.json and decisions-2.json
//   otherAsked(runDir, docs)   a line for each that is still sent back: which fields of which decision are to be mended
//   otherLine(x)               one of them for a reader
// An item said that a label becomes "시작 시각", and its recommended option that "시" is added to the values. A check had
// refused the item, and only the item was mended. The user was asked to approve one of two changes and not told which.
// Only words in quotes can be held against the item: in 41 recorded runs an option names the change in other words 27
// times and is right. Of 274 recommended options one had a word in quotes that neither the item nor the page has, the one
// above. What an option leaves out of its item is not looked for.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { IN_QUOTES, quoted, textsOf } from './changed-values.mjs';
import { hashJson, readJson, readRun, writeJson } from './run-state.mjs';

const wordsOf = (text) => [...new Set([...text.matchAll(IN_QUOTES)].map((m) => m.slice(1).find(Boolean).trim()))].filter((w) => /[\p{L}\p{N}]/u.test(w));
/** A single letter is found only as a word of its own or after a number: "시" is not in "시작 시각", but in "18시". */
const holds = (text, word) => (word.length > 1 ? text.includes(word) : new RegExp(`(?<!\\p{L})${word}(?:은|는|이|가|을|를|로|으로|도|만)?(?![\\p{L}\\p{N}])`, 'u').test(text));

export function otherChange(docs) {
  const of = (f) => docs.get(f)?.value, page = textsOf(of('elements.json')?.items ?? []).filter((v) => typeof v === 'string'), copy = of('copy.json')?.entries ?? [];
  return of('decisions-2.json').decisions.flatMap((d) => {
    const option = d.options.find((o) => o.id === d.pick), own = of('items.json').items.filter((x) => d.targets.some((t) => t.item === x.id));
    if (!option || option.keep) return [];
    const after = own.flatMap((x) => x.wording.map((w) => w.after)), made = [...after, ...copy.filter((c) => own.some((x) => x.id === c.item)).map((c) => c.text)].filter((t) => t?.trim());
    const known = [...made, ...page, ...own.flatMap((x) => [x.title, ...x.problem, ...x.fix, ...x.wording.map((w) => w.before ?? '')])];
    const words = wordsOf(option.text).filter((w) => !known.some((t) => holds(t, w)) && !made.some((t) => w.includes(t)));
    return words.length ? [{ id: d.id, option: option.id, items: own.map((x) => x.id), words, after, form: hashJson([option.text, own.map((x) => x.fix), after]) }] : [];
  });
}
export const otherLine = (x) => `안의 글에만 있는 말 ${quoted(x.words)}${x.after.length ? `. 항목이 바꾸는 문구 ${quoted(x.after)}` : ''}`;

const ASKED = 'agents/asked-again.json', TRIES = 3, SAME = 6;
/**
 * Each decision goes back in TRIES forms at most, and each form SAME times: a session that finds nothing to mend has to get
 * on. Three commands look at the same words one after the other, so that is twice through all of them. ASKED keeps the form
 * of every time. What the user saw already is not sent back.
 */
export function otherAsked(runDir, docs) {
  if (readRun(runDir).checkpoints.some((c) => c.n === 2)) return [];
  const file = join(runDir, ASKED), asked = existsSync(file) ? readJson(file) : {}, was = hashJson(asked), out = [];
  for (const x of otherChange(docs)) {
    const sent = asked[x.id] ?? [], same = sent.filter((f) => f === x.form).length;
    if (same ? same >= SAME : new Set(sent).size >= TRIES) continue;
    asked[x.id] = [...sent, x.form];
    out.push(`${x.id} 의 권고 안 ${x.option} 이 ${x.items.join(', ')} 의 고침과 다른 변경을 말함. ${otherLine(x)}. decisions-2.json 의 ${x.id} 에서 안 ${x.option} 의 text 를 항목의 fix, wording 과 같은 변경으로 고치고, 같은 결정의 why, confidenceWhy 도 그 변경의 까닭으로 고침. 안의 글이 맞으면 items.json 의 fix, wording 을 고침`);
  }
  if (hashJson(asked) !== was) writeJson(file, asked);
  return out;
}
