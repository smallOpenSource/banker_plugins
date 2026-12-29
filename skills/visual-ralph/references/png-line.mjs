/**
 * png-line: the borders and rules that differ in one place of two pictures, side by side: how many pixels of which color.
 * A run stopped at 80 with a card's border at 1px for 2px: the border had the color of a bar inside the card, so no face
 * of that color could be paired (png-box.mjs), and the lines spoke of the face colors, which were right already.
 * Pictures and boxes are those of png-box.mjs. What cannot be told for sure (a shadow, half a pixel) is left out.
 */
import { TOL, apart, boxText, hex, high, wide } from "./png-box.mjs";

const THICK = 8; // a line is this thick at most: a border of 4px at a scale of 2
const ASIDE = 12; // pixels looked at on either side of what differs, to see where a line ends
const CORNER = 64; // how far a round corner keeps a side from the next one
const ROWS = 9; // places along a side where it is measured
const LEAST = 24; // a side shorter than this may be the stroke of a letter

const turned = (img) => ({ width: img.height, height: img.width, at: (x, y) => img.at(y, x) });
const turnedBox = (b) => ({ x0: b.y0, y0: b.x0, x1: b.y1, y1: b.x1 });
const shared = (a, b) => Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) + 1;

// The stretches down one column where the two pictures differ, `least` pixels long or more.
function stretches(ref, shot, box, x, least) {
  const out = [];
  for (let y = box.y0, from = -1; y <= box.y1 + 1; y += 1) {
    const on = y <= box.y1 && apart(ref.at(x, y), shot.at(x, y)) > TOL;
    if (on && from < 0) from = y;
    if (on || from < 0) continue;
    if (y - from >= least) out.push({ x0: x, y0: from, x1: x, y1: y - 1 });
    from = -1;
  }
  return out;
}

// Those of neighbouring columns as one upright band; one wider than a line and its way to the next is a face.
function bands(ref, shot, box, least) {
  const out = [];
  for (let x = box.x0; x <= box.x1; x += 1) {
    for (const s of stretches(ref, shot, box, x, least)) {
      const b = out.find((o) => x - o.x1 <= THICK && shared(o, s) >= 0.8 * Math.max(high(o), high(s)));
      if (b) Object.assign(b, { x1: x, y0: Math.min(b.y0, s.y0), y1: Math.max(b.y1, s.y1) });
      else out.push(s);
    }
  }
  return out.filter((b) => wide(b) <= ASIDE);
}

// One row across a band as runs of one color, the first and the last of them cut off.
function runsAt(img, b, y) {
  const runs = [];
  for (let x = Math.max(b.x0 - ASIDE, 0); x <= Math.min(b.x1 + ASIDE, img.width - 1); x += 1) {
    const [c, r] = [img.at(x, y), runs.at(-1)];
    if (r && apart(r.color, c) <= TOL / 2) Object.assign(r, { x1: x, n: r.n + 1 });
    else runs.push({ color: c, x0: x, x1: x, n: 1 });
  }
  return runs;
}

const between = (c, a, b) => [16, 8, 0].every((k) => {
  const [m, p, q] = [c, a, b].map((v) => (v >> k) & 255);
  return m >= Math.min(p, q) - 2 && m <= Math.max(p, q) + 2;
});
const blended = (runs, i) => i > 0 && i < runs.length - 1 && runs[i].n === 1 && between(runs[i].color, runs[i - 1].color, runs[i + 1].color);

// The line in one row: { n, color }, n 0 where one face meets another with none between, `faint` when it may be only the
// smoothed edge of a face; null when more than one thing there could be it, or nothing is there: what the other picture
// has there may only have moved.
function lineIn(runs, b) {
  const at = runs.map((_, i) => i).filter((i) => i > 0 && i < runs.length - 1 && runs[i].n <= THICK);
  const over = at.filter((i) => runs[i].x1 >= b.x0 && runs[i].x0 <= b.x1);
  const hit = over.length ? over : at.filter((i) => runs[i].x1 === b.x0 - 1 || runs[i].x0 === b.x1 + 1);
  if (!hit.length) return runs.some((r, i) => i > 0 && r.x0 >= b.x0 && r.x0 <= b.x1 + 1) ? { n: 0, color: 0 } : null;
  const [i] = hit;
  if (hit.length > 1 || sloped(runs, i) || blended(runs, i - 1) || blended(runs, i + 1)) return null;
  return { n: runs[i].n, color: runs[i].color, faint: blended(runs, i) };
}

// One step of a shadow or a gradient: the color next to it is nearly its own.
const sloped = (runs, i) => [i - 1, i + 1].some((k) => apart(runs[k].color, runs[i].color) <= TOL);

const alike = (p, q) => p.n === q.n && (!p.n || p.color === q.color);

// What most rows of a band say, as { a, b } of the reference and the shot; null when they do not agree or nothing differs.
function measuredBand(ref, shot, band) {
  const said = new Map();
  for (let i = 1; i <= ROWS; i += 1) {
    const y = band.y0 + Math.round((high(band) * i) / (ROWS + 1));
    const [a, b] = [ref, shot].map((img) => lineIn(runsAt(img, band, y), band));
    const key = a && b ? [a.n, a.color, b.n, b.color].join() : "";
    said.set(key, { a, b, count: (said.get(key)?.count || 0) + 1 });
  }
  const { a, b, count } = [...said.values()].sort((p, q) => q.count - p.count)[0];
  if (count <= ROWS / 2 || !a || !b || alike(a, b)) return null;
  const unsure = (a.faint || b.faint) && !(a.n && b.n && a.color === b.color);
  return unsure ? null : { a, b };
}

function upright(ref, shot, box, least) {
  return bands(ref, shot, box, least).flatMap((band) => {
    const m = measuredBand(ref, shot, band);
    return m ? [{ ...m, box: band }] : [];
  });
}

// A line that is there on one side and has gone from another place moved: the boxes of the faces tell that.
const moved = (list) => list.filter((p) => (p.a.n && p.b.n) || !list.some((q) => (p.a.n ? !q.a.n && alike(p.a, q.b) : !q.b.n && alike(p.b, q.a))));

// Whether an upright side v and a level side h meet at a corner.
const near = (n, a, b) => Math.min(Math.abs(n - a), Math.abs(n - b)) <= CORNER;
const meet = (v, h) => near(h.box.y0, v.box.y0, v.box.y1) && near(v.box.x0, h.box.x0, h.box.x1);
const joinable = (p, q) => p.level !== q.level && (p.level ? meet(q, p) : meet(p, q));

function rings(sides) {
  const out = [];
  for (const left = [...sides]; left.length;) {
    const ring = [left.shift()];
    for (let i = 0; i < ring.length; i += 1) {
      for (let k = left.length - 1; k >= 0; k -= 1) if (joinable(ring[i], left[k])) ring.push(...left.splice(k, 1));
    }
    out.push(ring);
  }
  return out;
}

function sideName({ level, box }, all) {
  if (level) return box.y0 - all.y0 <= all.y1 - box.y1 ? "위" : "아래";
  return box.x0 - all.x0 <= all.x1 - box.x1 ? "왼쪽" : "오른쪽";
}

const lineWords = (l) => (l.n ? `${l.n}px ${hex(l.color)}` : "없음");

function ringText(ring) {
  const of = (pick, k) => pick(...ring.map((s) => s.box[k]));
  const all = { x0: of(Math.min, "x0"), y0: of(Math.min, "y0"), x1: of(Math.max, "x1"), y1: of(Math.max, "y1") };
  const by = new Map();
  for (const s of ring) {
    const words = `목표 ${lineWords(s.a)}, 결과 ${lineWords(s.b)}`;
    by.set(words, (by.get(words) || new Set()).add(sideName(s, all)));
  }
  if (ring.length === 1) return `${ring[0].level ? "가로" : "세로"} 테두리나 선(${boxText(all)}): ${[...by.keys()][0]}`;
  return `테두리(${boxText(all)}) ${[...by].map(([words, names]) => `${names.size === 4 ? "네 변" : `${[...names].join(", ")} 변`}: ${words}`).join(". ")}`;
}

/** The lines that differ in this place, as finished words. `share`: how much of the place's side a line has to run along. */
export function bordersText(ref, shot, place, share = 0) {
  const [tall, long] = [Math.max(LEAST, share * high(place)), Math.max(LEAST, share * wide(place))];
  const sides = [
    ...upright(ref, shot, place, tall).map((s) => ({ ...s, level: false })),
    ...upright(turned(ref), turned(shot), turnedBox(place), long).map((s) => ({ ...s, box: turnedBox(s.box), level: true })),
  ];
  return rings(moved(sides)).map(ringText);
}
