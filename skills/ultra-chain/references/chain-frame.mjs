// The pictures of the visual stage, for output that is text. The real output has to stand in the frame the mock showed
// the expected one in; left to do that by hand, one run skipped the whole stage as "a CLI has no screen". So the page is
// made here: each mock page with the expected text in it replaced by what actual/ holds. Pure Node, no dependencies.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inStateFolder } from "./chain-early.mjs";

const EXPECTED = "mock/expected/";
// An exit code or a list of fields is no text a page shows; one digit would be found anywhere.
const NO_TEXT = /\.(code|exit|status|png|jpe?g|gif|webp|svg|pdf|html?)$|\.ignore\.json$/i;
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

/** The text a page shows, one unit per character: { ch, at, end, edge }. `edge`: a tag stands right before it. */
function unitsOf(html) {
  const units = [];
  let edge = true;
  const parts = /<!--[^]*?-->|<(script|style|title)\b[^]*?<\/\1\s*>|<br\b[^>]*>|<\/?[a-z!][^>]*>|&(?:#\w+|\w+);|\r\n?|[^]/gi;
  for (const { 0: raw, index: at } of html.matchAll(parts)) {
    const end = at + raw.length;
    if (/^(?:<br\b|\r)/i.test(raw)) units.push({ ch: "\n", at, end, edge });
    else if (raw.length > 1 && raw.startsWith("<")) { edge = true; continue; }
    else for (const ch of (raw.length > 1 ? charOf(raw) : raw).split("")) units.push({ ch, at, end, edge });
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
 * { frames: [{ view, html, shown, changed }], others: [view], notShown: [name] }; `others` are views with no expected text
 * on them (a web page, a drawing), `notShown` the texts no picture will show.
 */
export function framesOf(dir, paths, decode) {
  const files = filesOf(dir, paths, decode);
  const wanted = files.filter((f) => f.want);
  const frames = [];
  const others = [];
  for (const view of viewsOf(dir)) {
    const html = decode(readFileSync(join(dir, "mock", `${view}.html`)));
    const units = unitsOf(html);
    // actual/<view>.html is then a real output that is compared, not a picture's page
    const places = paths.includes(`${EXPECTED}${view}.html`) ? [] : shownOn({ units, text: units.map((u) => u.ch).join("") }, wanted);
    const shown = [...new Set(places.map((p) => p.file))];
    if (shown.length) frames.push({ view, html: filled(html, units, places), shown: shown.map((f) => f.name).sort(), changed: shown.filter((f) => f.got !== f.want).map((f) => f.name).sort() });
    else others.push(view);
  }
  const seen = new Set(frames.flatMap((f) => f.shown));
  return { frames, others, notShown: files.filter((f) => (f.want ? !seen.has(f.name) && !/\.json$/i.test(f.name) : f.got)).map((f) => f.name) };
}

export function writeFrames(dir, frames) {
  for (const { view, html } of frames) writeFileSync(join(dir, "actual", `${view}.html`), html);
}
