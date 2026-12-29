// The pictures of the visual stage, for output that is text. The real output has to stand in the frame the mock showed
// the expected one in; left to do that by hand, one run skipped the whole stage as "a CLI has no screen". So the page is
// made here: each mock page with the expected text in it replaced by what actual/ holds. Pure Node, no dependencies.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inStateFolder } from "./chain-early.mjs";

const EXPECTED = "mock/expected/";
// An exit code or a list of fields is no text a page shows; one digit would be found anywhere.
const NO_TEXT = /\.(code|exit|status|png|jpe?g|gif|webp|svg|pdf|html?)$|\.ignore\.json$/i;
// What a command prints, as the skill names it. Any other expected file (.css, .csv, .xml) is one it writes: a page may show it, and need not.
const PRINTED = /\.(?:stdout|stderr)$/i;
const ENTITIES = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'", nbsp: " " };
const escaped = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// How a text is compared: line ends alike, a no-break space as a space, nothing at the end.
const plain = (s) => s.replace(/\r\n?/g, "\n").replace(/\u00A0/g, " ").trimEnd();

function charOf(entity) {
  const [, hex, dec, name] = /^&(?:#x([\da-f]+)|#(\d+)|(\w+));$/i.exec(entity) ?? [];
  const code = hex ? Number.parseInt(hex, 16) : Number(dec);
  if (hex || dec) return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code).replace("\u00A0", " ") : entity;
  return ENTITIES[name] ?? entity;
}

// Tags that stand in a line and do not end it; tags without an end; tags whose text is about the output, not the output.
const INLINE = /^(?:a|abbr|b|bdi|bdo|cite|code|del|em|font|i|ins|kbd|label|mark|q|s|samp|small|span|strong|sub|sup|time|tt|u|var)$/;
const VOID = /^(?:area|base|col|embed|hr|img|input|link|meta|source|track|wbr|!.*)$/;
const TOLD = /^(?:h[1-6]|header|footer|p|small|label|li|dt|dd|td|th|figcaption|caption|nav|aside|summary|legend|button)$/;
const TOLD_CLASS = /(?:^|[\s_-])(?:notes?|muted|hint|caption|desc|description|foot|footer|exit|label|meta|status|tag|bar)(?=$|[\s_-])/i;
const PART = /^(?:section|article|main)$/;

const classOf = (tag) => /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag)?.slice(1).find(Boolean) ?? "";
const toldIn = (open) => open.some((o) => TOLD.test(o.name)) || TOLD_CLASS.test(open.filter((o) => o.kind).at(-1)?.kind ?? "");

/** Where the reading of a page stands: `row` goes up at a tag that ends a line, `part` at the end of a section. */
function placeOf() {
  const open = [];
  const here = { row: 0, part: 0, head: false, told: false };
  const read = (tag) => {
    const [, end, name] = /^<(\/?)([a-z!][\w!-]*)/i.exec(tag.toLowerCase());
    if (!INLINE.test(name)) here.row += 1;
    if (end && PART.test(name)) here.part += 1;
    const last = open.map((o) => o.name).lastIndexOf(name);
    if (end) open.splice(last < 0 ? open.length : last);
    else if (!VOID.test(name) && !tag.endsWith("/>")) {
      if (open.at(-1)?.name === "p" && !INLINE.test(name)) open.pop();
      open.push({ name, kind: classOf(tag) });
    }
    here.head = open.some((o) => /^(?:h[1-6]|header)$/.test(o.name));
    here.told = toldIn(open);
  };
  return { here, read };
}

/** The text a page shows, one unit per character: { ch, at, end, edge, ...where }. `edge`: a tag stands right before it. */
function unitsOf(html) {
  const units = [];
  const { here, read } = placeOf();
  let edge = true;
  const parts = /<!--[^]*?-->|<(script|style|title)\b[^]*?<\/\1\s*>|<br\b[^>]*>|<\/?[a-z!][^>]*>|&(?:#\w+|\w+);|\r\n?|[^]/gi;
  for (const { 0: raw, index: at } of html.matchAll(parts)) {
    const end = at + raw.length;
    if (/^(?:<br\b|\r)/i.test(raw)) units.push({ ch: "\n", at, end, edge, ...here });
    else if (raw.length > 1 && raw.startsWith("<")) {
      edge = true;
      if (/^<\/?[a-z]/i.test(raw) && !/^<(?:script|style|title)\b/i.test(raw)) read(raw);
      continue;
    } else for (const ch of (raw.length > 1 ? charOf(raw) : raw).split("")) units.push({ ch, at, end, edge, ...here });
    edge = false;
  }
  return units;
}

// Every place the text stands by itself: from the start of a line or an element to the end of one.
function placesOf(text, page, taken) {
  const found = [];
  for (let at = page.text.indexOf(text); at !== -1; at = page.text.indexOf(text, at + 1)) {
    const end = at + text.length;
    const [first, next] = [page.units[at], page.units[end]];
    const alone = (at === 0 || first.edge || page.text[at - 1] === "\n") && (!next || next.edge || next.ch === "\n" || /^[ \t]*(\n|$)/.test(page.text.slice(end, end + 200)));
    if (alone && ![...taken, ...found].some((p) => at < p.end && p.at < end)) found.push({ at, end });
  }
  return found;
}

// The expected texts on a page, the longest first: a short one may stand inside a long one. Two files of the same text
// take the places in turn.
function shownOn(page, files) {
  const taken = [];
  const turn = new Map();
  for (const text of [...new Set(files.map((f) => f.want))].sort((a, b) => b.length - a.length)) {
    turn.set(text, 0);
    const same = files.filter((f) => f.want === text);
    for (const place of placesOf(text, page, taken)) {
      const nth = turn.get(text);
      turn.set(text, nth + 1);
      taken.push({ ...place, file: same[Math.min(nth, same.length - 1)] });
    }
  }
  return taken.sort((a, b) => b.at - a.at);
}

// From the last place to the first, so the earlier ones keep their positions. Tags inside a place stay as they are.
function filled(html, units, places) {
  let out = html;
  for (const { at, end, file } of places) {
    if (file.got === file.want) continue;
    const mine = units.slice(at, end).filter((u, i, all) => !i || u.at !== all[i - 1].at);
    for (const u of [...mine].reverse()) out = out.slice(0, u.at) + (u === mine[0] ? escaped(file.got) : "") + out.slice(u.end);
  }
  return out;
}

/** The lines of a page: { text, left, whole, ...where }. `left`: what no expected text covers, `file`: one that covers some of it. */
function linesOf(units, places) {
  const lines = [];
  let row = null;
  units.forEach((u, i) => {
    if (u.row !== row || (i && units[i - 1].ch === "\n")) lines.push({ text: "", left: "", file: null, head: u.head, told: u.told, part: u.part });
    row = u.row;
    const place = places.find((p) => i >= p.at && i < p.end);
    const line = lines.at(-1);
    line.text += u.ch;
    if (place) line.file = place.file;
    else line.left += u.ch;
  });
  return lines.map((l) => ({ ...l, text: l.text.trim(), left: l.left.trim() })).filter((l) => l.text);
}

const PROMPT = /^(?:\$\s*(?=[^\s\d])|❯\s*|PS(?: [^>]*)?>\s*|[A-Z]:\\[^>]*>\s*)(\S+)/;
// What is told of a command's end where its output stands: "(종료 코드 2)", "exit 0", "표준 출력 없음".
const ABOUT = /^\(.*\)$|종료 코드|exit code|^\W*(?:종료|exit|출력 없음|표준 출력|표준 오류|stdout|stderr)(?![\p{L}\d])|^#/iu;
const shapeOf = (line) => line.trim().replace(/\[[ xX*✓✔-]?\]/g, "[ ]").replace(/\d+/g, "9");
const headOf = (shape) => /^[^\p{L}]*/u.exec(shape)[0].trim();

// The program a line calls: after a prompt, or without one right below another call (the same program, or a line going on).
const calledIn = (text, last) => PROMPT.exec(text)?.[1] ?? (last.program && (last.more || text.split(/\s/)[0] === last.program) ? last.program : null);

/** Whether a line is in the form of an expected one: the same but for its numbers, or the same marks ahead of its words. */
function likeOf(files) {
  const shapes = files.flatMap((f) => f.want.split("\n")).map(shapeOf).filter((s) => /\p{L}/u.test(s));
  const heads = shapes.map(headOf).filter((h) => h.length > 4);
  return (text) => shapes.includes(shapeOf(text)) || heads.includes(headOf(shapeOf(text)));
}

// The lines of a page that pass for output though no expected file has them: any line in the form of an expected one, and
// what stands below a command or an expected text and is not told of it. One run drew two lines of a list that were in no
// file, kept them in the "real" picture, and had it judged the same as the mock.
function extraOn(units, places, files) {
  const printed = files.filter((f) => PRINTED.test(f.name));
  const written = files.filter((f) => !printed.includes(f)).flatMap((f) => f.want.split("\n")).map((l) => l.trim());
  const alike = likeOf(printed);
  const outside = (line, below) => line.left && !line.head && !written.includes(line.left) && !ABOUT.test(line.left) && (alike(line.left) || (below && !line.told));
  const extra = [];
  let below = false, last = {}, part = 0;
  for (const line of linesOf(units, places)) {
    if (line.part !== part) [below, last, part] = [false, {}, line.part];
    const program = calledIn(line.text, last);
    last = { program, more: /[\\`^]$/.test(line.text) };
    if (program) below = true;
    else if (outside(line, below)) extra.push(line.left);
    else if (printed.includes(line.file)) below = true;
    else if (line.told && !line.file) below = false;
  }
  return extra;
}

const readText = (file, decode) => plain(decode(readFileSync(file)));
function filesOf(dir, paths, decode) {
  return paths.filter((p) => !NO_TEXT.test(p) && !inStateFolder(p)).map((p) => {
    const name = p.slice(EXPECTED.length);
    const real = join(dir, "actual", name);
    return { name, want: readText(join(dir, p), decode), got: existsSync(real) ? readText(real, decode) : `(실제 출력 파일이 없음: actual/${name})` };
  }).filter((f) => !`${f.want}${f.got}`.includes("\u0000"));
}

/** The mock pages by name, without the list of them unless it is the only page. */
export function viewsOf(dir) {
  const pages = existsSync(join(dir, "mock")) ? readdirSync(join(dir, "mock")).filter((f) => /\.html$/i.test(f)).map((f) => f.slice(0, -".html".length)).sort() : [];
  return pages.length > 1 ? pages.filter((v) => v.toLowerCase() !== "index") : pages;
}

/**
 * `paths`: the outputs of mock/expected from the run folder. `decode`: bytes to text.
 * { frames: [{ view, html, shown, changed }], others: [view], notShown: [name], hidden: [name], extra: [{ view, line }] };
 * `others` are views with no expected text on them (a web page, a drawing), `notShown` the texts no picture will show,
 * `hidden` those of them a command prints, which the mock should have shown, `extra` the lines of a mock in no expected file (extraOn).
 */
export function framesOf(dir, paths, decode) {
  const files = filesOf(dir, paths, decode);
  const wanted = files.filter((f) => f.want);
  const frames = [];
  const others = [];
  const extra = [];
  for (const view of viewsOf(dir)) {
    const html = decode(readFileSync(join(dir, "mock", `${view}.html`)));
    const units = unitsOf(html);
    // actual/<view>.html is then a real output that is compared, not a picture's page
    const own = paths.includes(`${EXPECTED}${view}.html`);
    const places = own ? [] : shownOn({ units, text: units.map((u) => u.ch).join("") }, wanted);
    if (!own) extra.push(...extraOn(units, places, wanted).map((line) => ({ view, line })));
    const shown = [...new Set(places.map((p) => p.file))];
    if (shown.length) frames.push({ view, html: filled(html, units, places), shown: shown.map((f) => f.name).sort(), changed: shown.filter((f) => f.got !== f.want).map((f) => f.name).sort() });
    else others.push(view);
  }
  const seen = new Set(frames.flatMap((f) => f.shown));
  return { frames, others, notShown: files.filter((f) => (f.want ? !seen.has(f.name) && !/\.json$/i.test(f.name) : f.got)).map((f) => f.name),
    hidden: wanted.filter((f) => PRINTED.test(f.name) && !seen.has(f.name)).map((f) => f.name), extra };
}

/** What a mock and its expected files do not share, in words; "" when they agree. */
export function gapWords({ extra, hidden }) {
  const some = (list) => `${list.slice(0, 8).join(", ")}${list.length > 8 ? ` 외 ${list.length - 8}개` : ""}`;
  return [extra.length ? `기대 파일 어디에도 없는 글이 목업의 출력 자리에 있음: ${some(extra.map((e) => `mock/${e.view}.html 의 "${e.line.slice(0, 160)}"`))}` : "",
    hidden.length ? `목업에 그대로 보이지 않는 기대 출력: ${some(hidden.map((name) => `${EXPECTED}${name}`))}` : ""].filter(Boolean).join(". ");
}

export function writeFrames(dir, frames) {
  for (const { view, html } of frames) writeFileSync(join(dir, "actual", `${view}.html`), html);
}
