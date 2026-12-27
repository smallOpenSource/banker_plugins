/**
 * png-box: the numbers the next edit needs, for one place png-diff.mjs found. The place itself is only where pixels
 * differ: a run read its "21x21" as the size of a 20px dot and stayed at 84. Here the whole thing is measured on both
 * sides: a face's box, line width and corner radius, and the factor and the way to move of a line of letters.
 * A picture is { width, height, px: one 24-bit number per pixel, at(x, y) }; a box is { x0, y0, x1, y1 }, ends included.
 */
export const TOL = 16; // a channel difference above this is a differing pixel; anti-aliasing noise stays under it
const CORNER = 1 - Math.PI / 4; // of r*r: what a round corner leaves out of its square
const ROUND = 0.75; // radii closer than this are the same: anti-aliasing leaves about half a pixel
const NAMES = ["왼쪽 위", "오른쪽 위", "왼쪽 아래", "오른쪽 아래"];

export const hex = (c) => `#${c.toString(16).padStart(6, "0")}`;
export const apart = (a, b) => Math.max(Math.abs((a >> 16) - (b >> 16)), Math.abs(((a >> 8) & 255) - ((b >> 8) & 255)), Math.abs((a & 255) - (b & 255)));
export const wide = (b) => b.x1 - b.x0 + 1;
export const high = (b) => b.y1 - b.y0 + 1;
export const boxText = (b) => `${b.x0},${b.y0} ${wide(b)}x${high(b)}`;

// The pixels joined to (x, y) that `on` accepts, reaching over gaps of up to [rx, ry] pixels, marked `id` in `seen`.
// null once `stop(box)`.
function flood(img, [x, y], on, { seen, id = 1 }, [rx, ry], stop = () => false) {
  const box = { x0: x, y0: y, x1: x, y1: y, n: 0 };
  seen[y * img.width + x] = id;
  for (const todo = [y * img.width + x]; todo.length;) {
    const k = todo.pop();
    const [cx, cy] = [k % img.width, Math.floor(k / img.width)];
    Object.assign(box, { x0: Math.min(box.x0, cx), y0: Math.min(box.y0, cy), x1: Math.max(box.x1, cx), y1: Math.max(box.y1, cy), n: box.n + 1 });
    if (stop(box)) return null;
    for (let ny = Math.max(cy - ry, 0); ny <= Math.min(cy + ry, img.height - 1); ny += 1) {
      for (let nx = Math.max(cx - rx, 0); nx <= Math.min(cx + rx, img.width - 1); nx += 1) {
        const q = ny * img.width + nx;
        if (seen[q] || !on(img.px[q])) continue;
        seen[q] = id;
        todo.push(q);
      }
    }
  }
  return box;
}

function* spots(img, box, pad) {
  for (let y = Math.max(box.y0 - pad, 0); y <= Math.min(box.y1 + pad, img.height - 1); y += 1) {
    for (let x = Math.max(box.x0 - pad, 0); x <= Math.min(box.x1 + pad, img.width - 1); x += 1) yield [x, y];
  }
}

// How much of a pixel the color covers, when what is not covered shows `out`.
const cover = (c, color, out) => 1 - Math.min(apart(c, color) / Math.max(apart(out, color), 1), 1);

// The box with the edge lines that are at least half covered: a curve or a half pixel leaves them outside the flood.
function fitted(img, b, color) {
  const half = (list) => list.some(([x, y, ox, oy]) => ox >= 0 && oy >= 0 && ox < img.width && oy < img.height && apart(img.at(ox, oy), color) > TOL && cover(img.at(x, y), color, img.at(ox, oy)) >= 0.5);
  const [xs, ys] = [Array.from({ length: wide(b) }, (_, i) => b.x0 + i), Array.from({ length: high(b) }, (_, i) => b.y0 + i)];
  return {
    ...b,
    x0: b.x0 - half(ys.map((y) => [b.x0 - 1, y, b.x0 - 2, y])),
    x1: b.x1 + half(ys.map((y) => [b.x1 + 1, y, b.x1 + 2, y])),
    y0: b.y0 - half(xs.map((x) => [x, b.y0 - 1, x, b.y0 - 2])),
    y1: b.y1 + half(xs.map((x) => [x, b.y1 + 1, x, b.y1 + 2])),
  };
}

// The faces of one color found so far in one picture: each pixel is flooded once, however many places ask.
const FOUND = new WeakMap();
function found(img, color) {
  if (!FOUND.has(img)) FOUND.set(img, new Map());
  const by = FOUND.get(img);
  if (!by.has(color)) by.set(color, { seen: new Uint16Array(img.px.length), list: [null] });
  return by.get(color);
}

// The largest face of this color that reaches into the place. One that fills the picture is the ground, not a thing.
function face(img, color, place) {
  const [{ seen, list }, on] = [found(img, color), (c) => apart(c, color) <= TOL];
  let best = null;
  for (const [x, y] of spots(img, place, 1)) {
    const k = y * img.width + x;
    if (!seen[k] && on(img.px[k])) {
      if (list.length > 60000) return null; // a photo, not faces
      list.push(flood(img, [x, y], on, { seen, id: list.length }, [1, 1]));
    }
    const f = list[seen[k]];
    if (f && (!best || f.n > best.n)) best = f;
  }
  return best && !(wide(best) === img.width && high(best) === img.height) ? fitted(img, best, color) : null;
}

// The covered length from (x, y) inward along dx, dy, up to `most`; `empty` counts what is not covered.
function along(img, color, [x, y, dx, dy], most, out, empty = false) {
  let sum = 0;
  for (let i = 0; i < most; i += 1) {
    const c = cover(img.at(x + dx * i, y + dy * i), color, out);
    if (empty ? c > 0.9 : c < 0.1) break;
    sum += empty ? 1 - c : c;
  }
  return sum;
}

// The radius of one corner, from the part of its square the face leaves empty. dx, dy point into the box.
function radius(img, box, color, [x, y, dx, dy]) {
  const [ox, oy] = [x - dx, y - dy];
  if (ox < 0 || oy < 0 || ox >= img.width || oy >= img.height) return 0;
  let empty = 0;
  for (let j = 0; j < Math.ceil(high(box) / 2); j += 1) {
    const row = along(img, color, [x, y + dy * j, dx, 0], Math.ceil(wide(box) / 2), img.at(ox, oy), true);
    if (!row) break;
    empty += row;
  }
  return Math.sqrt(empty / CORNER);
}

// { box, line, round }: line 0 for a filled face; round null when the outline is no box with round corners (an icon).
function measured(img, color, place) {
  const b = face(img, color, place);
  if (!b) return null;
  const [mx, my] = [(b.x0 + b.x1) >> 1, (b.y0 + b.y1) >> 1];
  const lines = [along(img, color, [b.x0, my, 1, 0], wide(b), img.at(Math.max(b.x0 - 1, 0), my)), along(img, color, [mx, b.y0, 0, 1], high(b), img.at(mx, Math.max(b.y0 - 1, 0)))];
  const thin = lines[0] < wide(b) / 3 && lines[1] < high(b) / 3 && Math.abs(lines[0] - lines[1]) <= 1;
  const round = [[b.x0, b.y0, 1, 1], [b.x1, b.y0, -1, 1], [b.x0, b.y1, 1, -1], [b.x1, b.y1, -1, -1]].map((c) => radius(img, b, color, c));
  const boxy = Math.min(...lines) > 0 && round.every((r) => r <= Math.min(wide(b), high(b)) / 2 + 1);
  return { box: b, line: thin ? Math.max(Math.round(lines[0]), 1) : 0, round: boxy ? round : null };
}

const ends = (a, b) => ["x0", "y0", "x1", "y1"].reduce((n, k) => n + Math.abs(a[k] - b[k]), 0);
const near = (n) => `${n < ROUND ? "0" : `약 ${n.toFixed(1).replace(/\.0$/, "")}`}px`;

// The radii that differ, the corners with the same two values told together.
function roundText(a, b) {
  if (!a.round || !b.round) return null;
  const groups = [];
  a.round.forEach((r, i) => {
    if (Math.abs(r - b.round[i]) < ROUND) return;
    const g = groups.find((o) => Math.abs(o.a - r) < ROUND && Math.abs(o.b - b.round[i]) < ROUND);
    if (g) g.names.push(NAMES[i]);
    else groups.push({ a: r, b: b.round[i], names: [NAMES[i]] });
  });
  return groups.map((g) => `${g.names.length === 4 ? "네" : g.names.join(", ")} 모서리 반지름 목표 ${near(g.a)}, 결과 ${near(g.b)}`).join(". ") || null;
}

const lineName = (n) => (n ? `${n}px` : "없음(채워짐)");

// Two boxes mostly in the same place: in a wide place a color may meet another thing of that color.
function overlap(a, b) {
  const both = Math.max(Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) + 1, 0) * Math.max(Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) + 1, 0);
  return both / (wide(a) * high(a) + wide(b) * high(b) - both) >= 0.5;
}

/** The faces of `colors` that reach into the place and differ, as lines; the one whose ends moved least comes first. */
export function faceText(ref, shot, place, colors, together = false) {
  const told = new Map();
  for (const color of colors) {
    const [a, b] = [measured(ref, color, place), measured(shot, color, place)];
    if (!a || !b || (together && !overlap(a.box, b.box))) continue;
    const moved = ends(a.box, b.box);
    const more = [a.line === b.line ? null : `선 두께 목표 ${lineName(a.line)}, 결과 ${lineName(b.line)}`, roundText(a, b)].filter(Boolean);
    if (!moved && !more.length) continue;
    const at = moved ? `${hex(color)} 면 전체 목표 ${boxText(a.box)}, 결과 ${boxText(b.box)}` : `${hex(color)} 면 전체 ${boxText(a.box)} 는 같음`;
    told.set(boxText(a.box), { moved, text: [at, ...more].join(". ") });
  }
  return [...told.values()].sort((x, y) => x.moved - y.moved).map((x) => x.text);
}

// One run of letters, not a dot, a label and a tag that one place joined: no gap across that a blank does not fill.
function single(parts, gap) {
  let end = Infinity;
  for (const p of [...parts].sort((a, b) => a.x0 - b.x0)) {
    if (p.x0 - end > gap + 1) return false;
    end = end === Infinity ? p.x1 : Math.max(end, p.x1);
  }
  return true;
}

/**
 * The whole line of letters a place is part of, on both sides. Asked twice: a blank between words may be just too wide on
 * one side only, and half a line against a whole one gives a wrong factor. null when it holds or runs into something else.
 */
export function linesOf([ref, shot], place, [a, b]) {
  const both = (at) => [lineOf(ref, at, a.base, a.reach), lineOf(shot, at, b.base, b.reach)];
  const [p, q] = both(place);
  if (!p || !q) return null;
  const lines = both({ x0: Math.min(p.x0, q.x0), y0: Math.min(p.y0, q.y0), x1: Math.max(p.x1, q.x1), y1: Math.max(p.y1, q.y1) });
  return lines.every(Boolean) ? lines : null;
}

export function lineOf(img, place, base, reach) {
  const seen = new Uint8Array(img.px.length);
  const gap = Math.max(Math.round(high(place) * 0.7), 4); // a blank between words, not one between columns
  const tall = high(place) * 1.5 + 4;
  const parts = [];
  for (const [x, y] of spots(img, place, 0)) {
    if (seen[y * img.width + x] || apart(img.at(x, y), base) <= reach / 2) continue;
    const f = flood(img, [x, y], (c) => apart(c, base) > reach / 2, { seen }, [gap, 2], (b) => high(b) > tall);
    if (!f) return null;
    parts.push(f);
  }
  if (!parts.length || !single(parts, gap)) return null;
  const of = (pick, k) => parts.reduce((n, p) => pick(n, p[k]), parts[0][k]);
  const line = { x0: of(Math.min, "x0"), y0: of(Math.min, "y0"), x1: of(Math.max, "x1"), y1: of(Math.max, "y1") };
  return high(line) > tall ? null : line;
}

const signed = (n) => (n > 0 ? `+${n}` : `${n}`);
const middle = (a, b, k) => Math.round((a[`${k}0`] + a[`${k}1`] - b[`${k}0`] - b[`${k}1`]) / 2);

/** What to do to a line of letters (a: the reference, b: the shot). Moves are to the right and down when positive. */
export function lineText(a, b) {
  const [w, h] = [wide(a) / wide(b), high(a) / high(b)];
  const move = `옮길 값 가로 ${signed(middle(a, b, "x"))}px, 세로 ${signed(middle(a, b, "y"))}px`;
  if (Math.abs(wide(a) - wide(b)) <= 1 && Math.abs(high(a) - high(b)) <= 1) return `크기 맞음. ${move}`;
  const both = `너비 ${w.toFixed(2)}배, 높이 ${h.toFixed(2)}배`;
  const agree = Math.abs(w - h) <= 1 / wide(b) + 1 / high(b);
  const least = Math.abs(w - 1) < Math.abs(h - 1) ? w : h;
  if (!agree && ((w - 1) * (h - 1) <= 0 || Math.abs(least - 1) < 0.05)) return `목표가 ${both}라 글자 크기로는 맞지 않음. ${move}`;
  const scale = agree ? (wide(a) + high(a)) / (wide(b) + high(b)) : least;
  return `글자 크기에 곱할 값 ${scale.toFixed(2)}(목표가 ${both}). 크기를 고치기 전의 어긋남 왼쪽 끝 ${signed(a.x0 - b.x0)}px, 오른쪽 끝 ${signed(a.x1 - b.x1)}px, 세로 가운데 ${signed(middle(a, b, "y"))}px`;
}
