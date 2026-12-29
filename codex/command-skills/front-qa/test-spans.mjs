/**
 * test-spans: which tests of a JavaScript or TypeScript test file some lines belong to (node:test, jest, vitest, playwright).
 *
 *   testsIn(text)          [{ name, from, to }], the lines of each `test(...)` or `it(...)`, in the order of the file. Empty
 *                          when there is none, or when one of them cannot be read to its end: then nothing is said of any.
 *   testsAt(tests, spans)  what the spans [[from, to]] hold: [{ name, from, to, cut }]. `cut`: the span has only a part of that
 *                          test. One that begins at the test's first line, or lacks no more than its closing line, is no cut.
 *
 * A front-qa run copied the line numbers its Critic had given before the clean-up took 11 lines out of the test file. Each
 * was a line of the file still, and the report sent the user to the tests of other items.
 */
export const isTestFile = (path) => /(?:(?:^|\/)(?:tests?|specs?|__tests__|e2e)\/.*|[._-](?:test|spec))\.[cm]?[jt]sx?$/i.test(path);

const TOKEN = /\s+|\/\/[^\n]*|\/\*[^]*?\*\/|'(?:[^'\\\n]|\\[^])*'|"(?:[^"\\\n]|\\[^])*"|[\w$]+|=>|\.{3}|[^]/y;
const REGEX = /\/(?![*/>])(?:[^\\/[\n]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/[a-z]*/y;
const TEMPLATE = /(?:[^`\\$]|\\[^]|\$(?!\{))*(?:`|\$\{|$)/y;
// What a `/` can stand after to begin a regular expression and not to divide.
const VALUE_NEXT = /^(?:|=>|\.{3}|[(,=:[!&|?{;+\-*%~^]|return|typeof|case|in|of|await|yield|void|delete)$/;
const take = (re, text, i) => { re.lastIndex = i; return re.exec(text)?.[0] ?? ""; };
const blank = (s) => s.replace(/[^\n]/g, " ");
const hollow = (s) => (s.length < 2 ? blank(s) : s[0] + blank(s.slice(1, -1)) + s[s.length - 1]);

/** `text` with every comment, string and regular expression blanked, each character and line where it was. */
function masked(text) {
  const open = []; // for each `${` that is not closed yet, how many braces have been opened in it
  let out = "", last = "";
  const template = () => {
    const s = take(TEMPLATE, text, out.length), end = s.endsWith("${") ? "${" : s.endsWith("`") ? "`" : "";
    out += blank(s.slice(0, s.length - end.length)) + (end === "${" ? " {" : end);
    if (end === "${") open.push(0);
    last = end === "${" ? "{" : "`";
  };
  const code = (s) => {
    const top = open.length - 1;
    out += s;
    last = s;
    if (s === "`") template();
    else if (s === "{" && top >= 0) open[top] += 1;
    else if (s === "}" && top >= 0 && (open[top] -= 1) < 0) { open.pop(); template(); }
  };
  while (out.length < text.length) {
    const regex = text[out.length] === "/" && VALUE_NEXT.test(last) ? take(REGEX, text, out.length) : "", s = regex || take(TOKEN, text, out.length);
    if (/^(?:\s|\/[/*])/.test(s) && !regex) out += blank(s);
    else if (regex || /^["'][^]/.test(s)) { out += hollow(s); last = '"'; } else code(s);
  }
  return out;
}

// The first of `stops` from `from` on that is in no bracket opened after it, or -1.
function next(mask, from, stops) {
  for (let i = from, depth = 0; i < mask.length; i += 1) {
    if (!depth && stops.includes(mask[i])) return i;
    if ("([{".includes(mask[i])) depth += 1;
    else if (")]}".includes(mask[i]) && (depth -= 1) < 0) return -1;
  }
  return -1;
}

// Not in the arguments of a call, in a list or behind a `=`: `fit("text", 8)` in an assertion is a function of the file's own.
const DECLARED = /(?<![\w$.]|\bfunction\s+|[(,[!+]\s*|[^=]=\s*)(?:t\.)?(?:test|it|fit|xit|xtest)((?:\.(?:only|skip|todo|concurrent|sequential|failing|fails|fixme|each|for|runIf|skipIf))*)\s*(?:<[^()]*>\s*)?(?=[(`])/g;
const spaces = (mask, i) => i + /^\s*/.exec(mask.slice(i, i + 1000))[0].length;

// Where the call with the name opens. `it.each(table)(name, ...)` and `test.runIf(it)(name, ...)` have a call before it.
function opening(mask, at, words) {
  if (!/each|for|If/.test(words)) return mask[at] === "(" ? at : -1;
  const end = next(mask, at + 1, mask[at] === "`" ? "`" : ")"), open = end < 0 ? -1 : spaces(mask, end + 1);
  return mask[open] === "(" ? open : -1;
}

// The first argument, without its quotes when it is one string and nothing more.
function nameOf(text, mask, from, to) {
  const s = text.slice(from, to).trim(), one = /["'`]/.test(mask[from]) && next(mask, from + 1, mask[from]) === from + s.length - 1;
  return (one ? s.slice(1, -1).replace(/\\(["'`])/g, "$1") : s).replace(/\s+/g, " ").trim();
}

// One declaration: { name, start, end }, null when the words only look like one, "?" when its end cannot be found.
function declared(text, mask, m) {
  const open = opening(mask, m.index + m[0].length, m[1]);
  if (open < 0) return null;
  const from = spaces(mask, open + 1), end = next(mask, open + 1, ")"), comma = next(mask, open + 1, ",)");
  if (end < 0) return "?";
  // `test(name, run)` in a loop has no string. `test.skip(isWindows, "why")` in a test, and a function called test, are none.
  if (!/["'`]/.test(mask[from]) && (m[1] || comma === end || mask[spaces(mask, end + 1)] === "{")) return null;
  return { name: nameOf(text, mask, from, comma), start: m.index, end };
}

export function testsIn(text) {
  const mask = masked(text), found = [...mask.matchAll(DECLARED)].map((m) => declared(text, mask, m)).filter(Boolean);
  if (found.includes("?")) return [];
  const lineAt = (i) => text.slice(0, i).split("\n").length;
  return found.map((x) => ({ name: x.name, from: lineAt(x.start), to: lineAt(x.end) }));
}

// Whether a span from `from` to `to` has the test as good as whole: runs often leave out the line that closes it.
const covers = (from, to, t) => from <= t.from && to >= Math.max(t.to - 1, Math.min(t.from + 1, t.to));
const inside = (a, b) => a.from >= b.from && a.to <= b.to && a.to - a.from < b.to - b.from;

// A test with tests of its own in it is there when it is whole, else by those of them that the span reaches.
function heldBy(tests, [from, to]) {
  const hit = tests.filter((t) => t.from <= to && t.to >= from), whole = hit.filter((t) => covers(from, to, t));
  const part = hit.filter((t) => !whole.includes(t) && !hit.some((s) => inside(s, t)));
  return hit.filter((t) => part.includes(t) || (whole.includes(t) && !whole.some((s) => inside(t, s)))).map((t) => ({ ...t, cut: part.includes(t) && from !== t.from }));
}

export function testsAt(tests, spans) {
  const all = spans.flatMap((s) => heldBy(tests, s));
  return all.filter((t, i) => all.findIndex((x) => x.name === t.name && x.from === t.from) === i);
}
