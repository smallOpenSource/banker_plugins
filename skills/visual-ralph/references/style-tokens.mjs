/**
 * style-tokens: whether the colors and the spacing a run wrote are kept under a name, or stand in the rules as bare values.
 *
 *   hardcoded(repo, base)  { color: ["#f3ebd9", ...], space: ["32px", ...], names: ["src/theme.css", ...] }, or null
 *
 * Read from the lines the run added since the commit `base` (null without one: nothing to compare with). A name is
 * whatever the repo uses: a CSS variable, a Sass or Less variable, a Tailwind scale class, theme.x, tokens.x. A kind is
 * reported only when three or more different bare values were added and not one name of that kind, so a leftover #fff, a
 * shadow or a fixed width is not. `names`: the files that hold the repo's names already, to add to.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { git } from "./ralph-signoff.mjs";

const MANY = 3, BIG = 512 * 1024;
const STYLED = /\.(?:css|scss|sass|less|styl|html?|vue|svelte|astro|[jt]sx?|mjs)$/i;
const NOT_OURS = /(?:^|\/)(?:\.[^/]+|node_modules|dist|build|vendor|tests?|__tests__)\/|\.(?:min|test|spec|stories)\./i;
// Files whose very job is to hold the values.
const HOLDS = /(?:^|[/._-])(?:tailwind\.config|themes?|(?:design-?)?tokens?|variables|vars|palette|colou?rs|spacing)(?:[/._-]|$)/i;

const COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|hwb|lab|lch|oklab|oklch)a?\([^)$]*\d[^)$]*\)/gi;
const LENGTH = /(?<![\w.#-])\d*\.?\d+(?:px|r?em)\b/gi;
const NAME = /var\(\s*--|(?<![\w$])\$[\w{-]|(?:^|[\s(,])@[\w-]|\b(?:theme|tokens?|colou?rs?|palette|vars|spacing|space)[.([]/i;
const PAIR = /(--[\w-]+|[$@][\w-]+|[\w-]+)["']?\s*:\s*([^;{}]+)/g;
const COLORED = /^(?:color|background|border|outline|box-?shadow|fill|stroke|accent-?color|caret-?color)/i, SPACED = /^(?:padding|margin|gap|row-?gap|column-?gap|inset)/i;
const NAMES_SPACE = /spac|gap|pad|margin|inset|gutter/i;
// Tailwind: bg-[#f3ebd9] is a bare value, bg-amber-500 and p-4 are steps of a scale.
const BARE_CLASS = /(?<![\w-])(?:(?:bg|text|border|ring|from|via|to|fill|stroke|outline)-\[(#[0-9a-f]{3,8})\]|-?(?:[pm][trblxyse]?|gap(?:-[xy])?|space-[xy])-\[(\d*\.?\d+(?:px|r?em))\])/gi;
const COLOR_CLASS = /(?<![\w-])(?:bg|text|border|ring|from|via|to|fill|stroke)-(?:[a-z]+-)+\d{2,3}\b|(?<![\w-])(?:bg|text|border)-(?:primary|secondary|accent|muted|foreground|background)\b/;
const SPACE_CLASS = /(?<![\w-])(?:[pm][trblxyse]?|gap(?:-[xy])?|space-[xy])-\d/;

const zero = (v) => parseFloat(v) === 0;

function addedLines(repo, base, file, fresh) {
  const path = join(repo, file);
  if (!existsSync(path) || statSync(path).size > BIG) return [];
  if (fresh) return readFileSync(path, "utf8").split(/\r?\n/);
  return (git(repo, "diff", "--no-color", "--no-ext-diff", "-U0", base, "--", file) || "").split(/\r?\n/).filter((l) => /^\+(?!\+\+ )/.test(l)).map((l) => l.slice(1));
}

// One `property: value` of an added line.
function readPair(found, prop, value) {
  const colors = value.match(COLOR) || [];
  if (/^(?:--|[$@])/.test(prop)) {
    found.color.named += colors.length;
    if (NAMES_SPACE.test(prop)) found.space.named += 1;
    return;
  }
  const kind = COLORED.test(prop) ? "color" : SPACED.test(prop) ? "space" : null;
  if (!kind) return;
  if (NAME.test(value)) found[kind].named += 1;
  else for (const v of kind === "color" ? colors : (value.match(LENGTH) || []).filter((x) => !zero(x))) found[kind].bare.add(v.toLowerCase());
}

function readLine(found, line) {
  for (const [, prop, value] of line.matchAll(PAIR)) readPair(found, prop, value);
  for (const [, color, space] of line.matchAll(BARE_CLASS)) found[color ? "color" : "space"].bare.add((color || space).toLowerCase());
  if (COLOR_CLASS.test(line)) found.color.named += 1;
  if (SPACE_CLASS.test(line)) found.space.named += 1;
}

export function hardcoded(repo, base) {
  if (!base) return null;
  const list = (...args) => (git(repo, ...args) || "").split("\0").filter((f) => STYLED.test(f) && !NOT_OURS.test(f));
  const found = { color: { bare: new Set(), named: 0 }, space: { bare: new Set(), named: 0 } };
  const read = (file, fresh) => addedLines(repo, base, file, fresh).forEach((line) => {
    if (HOLDS.test(file)) for (const [kind, re] of [["color", COLOR], ["space", LENGTH]]) found[kind].named += (line.match(re) || []).length;
    else readLine(found, line);
  });
  list("diff", "--name-only", "--diff-filter=d", "--relative", "-z", base).forEach((f) => read(f, false));
  list("ls-files", "--others", "--exclude-standard", "-z").forEach((f) => read(f, true));
  const bare = ({ bare: values, named }) => (named || values.size < MANY ? [] : [...values]);
  return { color: bare(found.color), space: bare(found.space), names: list("ls-files", "-z").filter((f) => HOLDS.test(f)).slice(0, 3) };
}
