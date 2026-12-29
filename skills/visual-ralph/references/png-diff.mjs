#!/usr/bin/env node
/**
 * png-diff: where a screenshot differs from the reference, measured from the pixels and written as finished lines.
 * Judges that looked at the two pictures once called the text color and the bar's end the same five times over; both
 * were wrong. The lines give the color of each side, the place, and the numbers of the next edit (png-box.mjs). They do
 * not say why a letter's shape differs.
 *
 *   node png-diff.mjs <reference.png> <shot.png> [--out <file.md>]
 *
 * Out: the lines on stdout, and in --out (UTF-8). Exit 0 compared (a difference is no error), 2 a usage error or a file
 * it cannot read. PNG only: open another picture in the browser that takes the screenshots and shoot it there.
 */
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { decodePng } from "./png.mjs";
import { TOL, apart, boxText, faceText, hex, lineText, linesOf } from "./png-box.mjs";
import { alike, sameLetters, strokeText } from "./png-ink.mjs";
import { bordersText } from "./png-line.mjs";

const FACE = 0.001; // the least share of the picture one flat color covers to count as a face
const CELL = 4;
const LINK = [3, 1]; // cells to the side and down that join two places: the letters of a line, not two lines
const SHOWN = 10;
const MEASURED = 60; // places measured whole, the largest first: letters may be the first dozens and a bar's end after them
const WIDE = 0.25; // of the picture: a place this wide holds many things, and one color says nothing of them
const PAD = 3;
const SAME_COLOR = 8;
const SOLID = 6; // pixels of the very same color that a stroke needs for its color to be read
const INKS = 4; // text colors one place may have; what more colors than these leave over is a fringe

// The picture as one 24-bit number per pixel; what shows through a transparent pixel is white, as in a browser.
function flat(file) {
  const { width, height, data } = decodePng(readFileSync(file));
  const px = new Uint32Array(width * height);
  for (let i = 0, j = 0; i < px.length; i += 1, j += 4) {
    const a = data[j + 3] / 255;
    const on = (v) => Math.round(v * a + 255 * (1 - a));
    px[i] = (on(data[j]) << 16) | (on(data[j + 1]) << 8) | on(data[j + 2]);
  }
  return { width, height, px, at: (x, y) => px[y * width + x] };
}

function counted(list) {
  const n = new Map();
  for (const c of list) n.set(c, (n.get(c) || 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]);
}

// Flat faces with another color in the same place: a color of the reference and the one the shot has there, for each
// pair that covers enough. A small change of color shows here only, since it stays under TOL. A color that gave way to
// another face of the reference is a thing that moved or is missing: places() tells that.
export function faces(ref, shot, w, h) {
  const pairs = new Map();
  const total = new Map();
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const from = ref.at(x, y);
      const k = from * 0x1000000 + shot.at(x, y);
      const p = pairs.get(k);
      if (p) p.n += 1;
      else pairs.set(k, { from, to: k % 0x1000000, n: 1, x, y });
      total.set(from, (total.get(from) || 0) + 1);
    }
  }
  const least = FACE * w * h;
  const wide = [...pairs.values()].filter((p) => p.n >= least && p.n >= total.get(p.from) * 0.2).sort((a, b) => b.n - a.n);
  const recolored = (p) => apart(p.from, p.to) >= 2 && !(apart(p.from, p.to) > TOL && total.get(p.to) >= least);
  const colors = new Set([...total].filter(([, n]) => n >= least).map(([c]) => c));
  return { read: wide.length > 0, colors, moved: wide.filter(recolored).map((p) => ({ ...p, share: p.n / (w * h) })) };
}

// The places that differ: cells with a differing pixel, joined to their near neighbours, as boxes of the pixels.
export function places(ref, shot, w, h) {
  const [cw, ch] = [Math.ceil(w / CELL), Math.ceil(h / CELL)];
  const cells = new Map();
  let count = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (apart(ref.at(x, y), shot.at(x, y)) <= TOL) continue;
      count += 1;
      const k = Math.floor(y / CELL) * cw + Math.floor(x / CELL);
      const c = cells.get(k) || { x0: x, y0: y, x1: x, y1: y, n: 0 };
      cells.set(k, { x0: Math.min(c.x0, x), y0: Math.min(c.y0, y), x1: Math.max(c.x1, x), y1: Math.max(c.y1, y), n: c.n + 1 });
    }
  }
  const boxes = [];
  for (const [first] of cells) if (cells.has(first)) boxes.push(joined(cells, first, cw, ch));
  return { count, boxes: boxes.sort((a, b) => b.n - a.n) };
}

function joined(cells, first, cw, ch) {
  const box = { ...cells.get(first) };
  cells.delete(first);
  for (const todo = [first]; todo.length;) {
    const k = todo.pop();
    const [cx, cy] = [k % cw, Math.floor(k / cw)];
    for (let y = Math.max(cy - LINK[1], 0); y <= Math.min(cy + LINK[1], ch - 1); y += 1) {
      for (let x = Math.max(cx - LINK[0], 0); x <= Math.min(cx + LINK[0], cw - 1); x += 1) {
        const c = cells.get(y * cw + x);
        if (!c) continue;
        cells.delete(y * cw + x);
        todo.push(y * cw + x);
        Object.assign(box, { x0: Math.min(box.x0, c.x0), y0: Math.min(box.y0, c.y0), x1: Math.max(box.x1, c.x1), y1: Math.max(box.y1, c.y1), n: box.n + c.n });
      }
    }
  }
  return box;
}

const channels = (c) => [c >> 16, (c >> 8) & 255, c & 255];
const furthest = (colors, base) => {
  const reach = colors.reduce((m, [c]) => Math.max(m, apart(c, base)), 0);
  return colors.find(([c]) => apart(c, base) >= reach * 0.9);
};

// Whether the pixels are no mixes of the ground with a few text colors: Windows smooths letters for each channel apart
// (ClearType), so an edge has colors that are in neither.
function fringed(colors, base) {
  const ground = channels(base);
  const off = (c) => channels(c).map((v, i) => v - ground[i]);
  const drawn = colors.filter(([c]) => apart(c, base) > TOL);
  let left = drawn;
  for (let k = 0; k < INKS && left.length; k += 1) {
    const to = off(furthest(left, base)[0]);
    const size = to.reduce((s, v) => s + v * v, 0);
    left = left.filter(([c]) => {
      const by = off(c);
      const share = by.reduce((s, v, i) => s + v * to[i], 0) / size;
      return by.some((v, i) => Math.abs(v - share * to[i]) > SAME_COLOR);
    });
  }
  const sum = (list) => list.reduce((s, [, n]) => s + n, 0);
  return sum(left) > sum(drawn) * 0.1;
}

// The color of the letters and how many pixels have it. A fringe color can be more common than the letters' own, which
// is the one that has gone furthest from the ground in every channel.
function inkOf(colors, base) {
  const [ink, solid] = furthest(colors, base);
  if (!fringed(colors, base)) return { ink, solid, fringe: false };
  const ends = channels(base).map((v, i) => colors.reduce((m, [c]) => (Math.abs(channels(c)[i] - v) > Math.abs(m - v) ? channels(c)[i] : m), v));
  const own = ends.reduce((c, v) => c * 256 + v, 0);
  return { ink: own, solid: colors.find(([c]) => c === own)?.[1] || 0, fringe: true };
}

// One side of a place: its ground (`ground` when the other side has told where it is), the color of its letters, how
// many pixels have that very color, where the drawing stands, and how often a row crosses it (letters do so often).
function side(img, box, w, h, ground = null) {
  const [x0, y0, x1, y1] = [Math.max(box.x0 - PAD, 0), Math.max(box.y0 - PAD, 0), Math.min(box.x1 + PAD, w - 1), Math.min(box.y1 + PAD, h - 1)];
  const all = [];
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) all.push(img.at(x, y));
  const colors = counted(all);
  const base = ground ?? colors[0][0];
  const reach = all.reduce((m, c) => Math.max(m, apart(c, base)), 0);
  const drawn = { x0: x1, y0: y1, x1: x0, y1: y0 };
  let [cross, rows] = [0, 0];
  for (let y = y0, i = 0; y <= y1; y += 1) {
    let [was, here] = [false, 0];
    for (let x = x0; x <= x1; x += 1, i += 1) {
      const on = reach > TOL && apart(all[i], base) > reach / 2;
      if (on) Object.assign(drawn, { x0: Math.min(drawn.x0, x), y0: Math.min(drawn.y0, y), x1: Math.max(drawn.x1, x), y1: Math.max(drawn.y1, y) });
      if (on !== was) here += 1;
      was = on;
    }
    if (here) rows += 1;
    cross += here;
  }
  return { base, ...inkOf(colors, base), drawn, reach, cross: rows ? cross / rows : 0, blank: reach <= TOL };
}

// What a place's differing pixels are on each side, as [reference, shot], the most common pair first.
function swaps(ref, shot, box) {
  const list = [];
  for (let y = box.y0; y <= box.y1; y += 1) for (let x = box.x0; x <= box.x1; x += 1) if (apart(ref.at(x, y), shot.at(x, y)) > TOL) list.push(ref.at(x, y) * 0x1000000 + shot.at(x, y));
  return counted(list).map(([k]) => [Math.floor(k / 0x1000000), k % 0x1000000]);
}

// The borders and the faces of these colors that differ here, measured whole; the most common change of color when none
// can be told.
function shapeText(ref, shot, box, colors, together = false) {
  const told = [...bordersText(ref, shot, box).slice(0, 4), ...faceText(ref, shot, box, new Set(colors), together).slice(0, together ? 3 : 1)];
  if (told.length) return told.join(". ");
  const [[from, to]] = swaps(ref, shot, box);
  return `가장 많은 바뀜은 목표 ${hex(from)}, 결과 ${hex(to)}`;
}

function inkText(a, b) {
  // Fringed letters too thin for a pixel of their own color: only their furthest channels agreeing with the other side tells.
  const thin = [a, b].filter((s) => s.fringe && s.solid < SOLID);
  if (thin.length && !(a.ink === b.ink && Math.max(a.solid, b.solid) >= SOLID)) return "글자색은 화소마다 색이 갈려(ClearType 같은 글자 번짐) 가르지 못함";
  if (thin.length) return `글자색 같음(${hex(a.ink)})`;
  if (a.solid < SOLID || b.solid < SOLID) return `글자색은 획이 가늘어 가르지 못함(가장 진한 화소 목표 ${hex(a.ink)}, 결과 ${hex(b.ink)})`;
  const both = `목표 ${hex(a.ink)}, 결과 ${hex(b.ink)}`;
  if (a.ink === b.ink) return `글자색 같음(${hex(a.ink)})`;
  return apart(a.ink, b.ink) >= SAME_COLOR ? `글자색이 다름: ${both}` : `글자색이 조금 다름: ${both}`;
}

const FITS = "크기 맞음. 옮길 값 가로 0px, 세로 0px";

// A line of letters: `stroke` is what its ink says of the weight, `same` that both sides have the very same letters. One
// that fits is told without its box, so that such lines come together as one: seven of them were left out of an answer.
function letterText(ref, shot, a, b, lines) {
  const at = lines || [a.drawn, b.drawn];
  const move = lines ? lineText(...lines) : "";
  const text = `${inkText(a, b)}. ${move === FITS ? "자리와 크기 맞음" : `그려진 자리 목표 ${boxText(at[0])}, 결과 ${boxText(at[1])}${move && `. ${move}`}`}`;
  if (!lines) return { letters: true, text };
  return { letters: true, text, same: alike(ref, shot, ...lines), stroke: strokeText(ref, shot, { ...a, box: lines[0] }, { ...b, box: lines[1] }) };
}

// { letters, text } of one place; `known`: the colors of the faces, null to say where it is without measuring it whole.
// `recolored`: some face has another color, which may be what joined a wide place.
export function placeText(ref, shot, box, w, h, known = null, recolored = false) {
  if ((box.x1 - box.x0 + 1) * (box.y1 - box.y0 + 1) > w * h * WIDE) return { letters: false, text: `넓게 이어져 나누지 못함. ${recolored ? "면 색을 맞춘 뒤 다시 견준다. " : ""}${shapeText(ref, shot, box, known ? swaps(ref, shot, box).flat().filter((c) => known.has(c)) : [], true)}` };
  const a = side(ref, box, w, h);
  const under = [];
  for (let y = box.y0; y <= box.y1; y += 1) for (let x = box.x0; x <= box.x1; x += 1) if (ref.at(x, y) === a.base) under.push(shot.at(x, y));
  const [there] = counted(under);
  const b = side(shot, box, w, h, there && there[1] >= under.length * 0.6 ? there[0] : null);
  const shape = (text) => ({ letters: false, text: `${text}. ${shapeText(ref, shot, box, known ? [a.base, a.ink] : [])}` });
  if (a.blank || b.blank) return shape(`${a.blank ? "결과에만" : "목표에만"} 그려진 것이 있음`);
  if (Math.min(a.cross, b.cross) < 4) return shape("면의 크기, 자리나 끝 모양이 다름");
  const lines = known && linesOf([ref, shot], box, [a, b]);
  const told = letterText(ref, shot, a, b, lines);
  return { ...told, text: `${told.text}${bordersText(ref, shot, box, 0.6).map((s) => `. ${s}`).join("")}` };
}

function listed(title, list) {
  if (!list.length) return [`${title}: 없음`];
  const more = list.length - SHOWN;
  return [`${title} ${list.length}곳:`, ...list.slice(0, SHOWN).map((x) => `- ${x}`), ...(more > 0 ? [`- 그 밖에 ${more}곳`] : [])];
}

// Places with the same words (two ends of one bar) as one line.
function merged(told) {
  const by = new Map();
  for (const p of told) by.set(p.text, [...(by.get(p.text) || []), p.place]);
  return [...by].map(([text, at]) => `${at.slice(0, 4).join(" / ")}${at.length > 4 ? ` 외 ${at.length - 4}곳` : ""}: ${text}`);
}

// The places with letters, those of another weight first, and what the comparison cannot say of them.
function lettersText(ref, shot, w, h, places) {
  const measured = places.some((p) => p.same) || (places.length > 0 && sameLetters(ref, shot, w, h));
  const told = places.map((p) => ({ ...p, stroke: (measured && p.stroke) || { told: false, text: "" } })).sort((p, q) => q.stroke.told - p.stroke.told);
  return [
    ...listed("글자로 보이는 다른 자리(차이 난 화소의 왼쪽,위 너비x높이)", merged(told.map((p) => ({ ...p, text: p.text + p.stroke.text })))),
    ...(places.length ? [`글자 모양이 다른 까닭(글꼴, 굵기, 크기, 자간)은 이 비교로 가르지 못한다${measured ? "" : ". 두 그림에 똑같이 그려진 글자가 없어(글꼴이나 OS 가 다름) 획의 양도 견주지 않음"}`] : []),
  ];
}

/** The finished lines. `sizes`: what to say when the two are not of one size. */
export function compare(refFile, shotFile, sizes = "같은 viewport 와 배율로 다시 찍어 견준다") {
  const [ref, shot] = [flat(refFile), flat(shotFile)];
  const [w, h] = [Math.min(ref.width, shot.width), Math.min(ref.height, shot.height)];
  const { count, boxes } = places(ref, shot, w, h);
  const { read, moved, colors } = faces(ref, shot, w, h);
  const told = boxes.map((b, i) => ({ ...placeText(ref, shot, b, w, h, i < MEASURED ? colors : null, moved.length > 0), place: boxText(b) }));
  const same = ref.width === shot.width && ref.height === shot.height;
  return [
    `픽셀 비교(관측): 목표 ${basename(refFile)} ${ref.width}x${ref.height}, 결과 ${basename(shotFile)} ${shot.width}x${shot.height}. 다른 화소 ${((count / (w * h)) * 100).toFixed(2)}%(${count}개, 채널 차 ${TOL} 초과)`,
    same ? null : `크기가 달라 왼쪽 위 ${w}x${h} 만 견줌. ${sizes}`,
    ...(read ? listed("같은 자리의 면 색이 다른 곳(넓은 순)", moved.map((f) => `목표 ${hex(f.from)}, 결과 ${hex(f.to)}: 화면의 ${(f.share * 100).toFixed(1)}%, 처음 자리 ${f.x},${f.y}`)) : ["같은 자리의 면 색: 가르지 못함(한 색으로 고른 면이 없음. 사진이나 손실 압축 그림)"]),
    ...listed("면이나 테두리의 모양이 다른 자리(차이 난 화소의 왼쪽,위 너비x높이. 물건의 크기가 아님)", merged(told.filter((p) => !p.letters))),
    ...lettersText(ref, shot, w, h, told.filter((p) => p.letters)),
  ].filter(Boolean);
}

function main(argv) {
  const at = argv.indexOf("--out");
  const out = at < 0 ? null : argv[at + 1];
  const files = at < 0 ? argv : [...argv.slice(0, at), ...argv.slice(at + 2)];
  if (files.length !== 2 || files.some((f) => f.startsWith("--")) || out === undefined) {
    process.stderr.write("usage: node png-diff.mjs <reference.png> <shot.png> [--out <file.md>]\n");
    return 2;
  }
  let text;
  try {
    text = `${compare(files[0], files[1]).join("\n")}\n`;
    if (out) writeFileSync(out, text);
  } catch (e) {
    process.stderr.write(`png-diff: ${e.message}. PNG 가 아니거나 읽지 못하는 PNG 면, 스샷에 쓰는 브라우저로 그 그림을 열어 같은 viewport 로 찍은 PNG 를 쓴다\n`);
    return 2;
  }
  process.stdout.write(text);
  return 0;
}

const real = (p) => {
  try {
    return realpathSync.native(p);
  } catch {
    return p;
  }
};
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) process.exitCode = main(process.argv.slice(2));
