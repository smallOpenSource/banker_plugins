/**
 * png-ink: whether a line of letters is drawn with thicker strokes. A run left a button bold that was regular in the
 * reference; its size, place and color all fitted, so nothing said so.
 * The measure is how much ink the line has: each pixel by its share of the way from the ground to the letters' color.
 * It holds only between pictures drawn alike. Regular letters of macOS have up to 1.46 times the ink of the same ones of
 * Linux, more than bold against regular on one PC (1.26 on macOS), so it is asked for only where some letters are the
 * very same in both pictures (alike, sameLetters).
 * A picture is { width, height, px, at(x, y) } and a box { x0, y0, x1, y1 }, as in png-box.mjs.
 */
import { TOL, apart, high, wide } from "./png-box.mjs";

// Measured with one browser, six fonts of 13 to 30px on two grounds, half a pixel of place apart: the same weight and size
// stays in 0.97 to 1.03. 500 against 400 is 1.12 to 1.28 (11 pairs of 1,696 are not told), 700 is 1.16 and more, 300 is
// 0.75 and less. Of 37,226 pairs 1px apart in size 73 are told as another weight, nearly all 13px against 14px.
// Another spacing alone (0.5 to 1.5px, 72,560 pairs) leaves the ink in 0.98 to 1.02. So where the ink goes one way and the
// width the other, 1.08 and 0.92 take no size or spacing alone for a weight; both changed at once do, 3,496 of 55,836 pairs
// with 1px of spacing or more instead of 2,545. Of 500 one size smaller than 400 they tell 84% instead of 20%.
const THICK = 1.15;
const THIN = 0.85;
const [MORE, LESS] = [1.08, 0.92];
const SAME_WIDTH = 0.02;
const SAME_INK = 0.03;
const [TILE_W, TILE_H] = [48, 16]; // a tile this large holds a few letters
const CROSS = 8; // four strokes in a row of the tile: a checkbox has two, three with its tick, and is the same on every OS

const channels = (c) => [c >> 16, (c >> 8) & 255, c & 255];

function ink(img, box, base, color) {
  const ground = channels(base);
  const to = channels(color).map((v, i) => v - ground[i]);
  const size = to.reduce((s, v) => s + v * v, 0);
  let sum = 0;
  for (let y = Math.max(box.y0 - 1, 0); y <= Math.min(box.y1 + 1, img.height - 1); y += 1) {
    for (let x = Math.max(box.x0 - 1, 0); x <= Math.min(box.x1 + 1, img.width - 1); x += 1) {
      const share = channels(img.at(x, y)).reduce((s, v, i) => s + (v - ground[i]) * to[i], 0) / size;
      sum += Math.min(Math.max(share, 0), 1);
    }
  }
  return sum;
}

/**
 * What to say of the strokes of a line (a: the reference, b: the shot; each { box, base, ink }): { told, text }. Both the
 * ink and the ink for its box have to say so: a larger size alone has more ink, and a wider spacing alone less for its box.
 * Lines of one width are of one size, and the thicker strokes themselves make the box 1px higher: a button of 600 against
 * 400 had 1.22 times the ink, 1.14 for its box, and nothing was said. The width alone would take 376 sizes for a weight.
 * Where the width went the other way than the ink, less ink will do: 600 of 17px against 400 of 18px had 1.13 times the ink
 * in 0.95 of the width, and the report guessed from the judge's eye that it was thinner. What does not say so is told as a
 * number, so that a guess stands beside it.
 */
export function strokeText(ref, shot, a, b) {
  if (Math.abs(high(a.box) - high(b.box)) > 1) return { told: false, text: "" };
  const more = ink(shot, b.box, b.base, b.ink) / ink(ref, a.box, a.base, a.ink);
  const wider = wide(b.box) / wide(a.box);
  const dense = more / (wider * (Math.abs(wider - 1) <= SAME_WIDTH ? 1 : high(b.box) / high(a.box)));
  const thick = dense >= THICK && more >= (wider < 1 - SAME_WIDTH ? MORE : THICK);
  const thin = dense <= THIN && more <= (wider > 1 + SAME_WIDTH ? LESS : THIN);
  if (thick || thin) return { told: true, text: `. 획의 양이 목표의 약 ${more.toFixed(1)}배(글 상자에 견주면 ${dense.toFixed(1)}배)라 굵기가 다를 수 있음(결과가 더 ${thick ? "굵음" : "가늚"})` };
  return { told: false, text: Math.abs(more - 1) > SAME_INK ? `. 획의 양은 목표의 약 ${more.toFixed(2)}배(글 상자에 견주면 ${dense.toFixed(2)}배)라 굵기가 다른지는 말하지 못함` : "" };
}

/** Whether two lines of one size have the same pixels, wherever each stands. One as narrow as an icon tells nothing. */
export function alike(ref, shot, a, b) {
  if (wide(a) < TILE_W || wide(a) !== wide(b) || high(a) !== high(b)) return false;
  for (let y = 0; y < high(a); y += 1) for (let x = 0; x < wide(a); x += 1) if (apart(ref.at(a.x0 + x, a.y0 + y), shot.at(b.x0 + x, b.y0 + y)) > TOL) return false;
  return true;
}

// How often a row of the tile goes on or off.
function crossed(on, x0) {
  let n = 0;
  for (let x = x0; x < x0 + TILE_W; x += 1) if (on(x) !== (x > x0 && on(x - 1))) n += 1;
  return n;
}

// Letters: one ground, rows that go on and off often, and smoothed edges, which stripes and dashes do not have.
function lettered(ref, x0, y0) {
  const n = new Map();
  for (let y = y0; y < y0 + TILE_H; y += 1) for (let x = x0; x < x0 + TILE_W; x += 1) n.set(ref.at(x, y), (n.get(ref.at(x, y)) || 0) + 1);
  const [base, most] = [...n].reduce((m, c) => (c[1] > m[1] ? c : m));
  const reach = [...n.keys()].reduce((m, c) => Math.max(m, apart(c, base)), 0);
  if (reach < 64 || most < (TILE_W * TILE_H) / 2) return false;
  const smooth = [...n].reduce((s, [c, k]) => s + (apart(c, base) > reach * 0.15 && apart(c, base) < reach * 0.85 ? k : 0), 0);
  let rows = 0;
  for (let y = y0; y < y0 + TILE_H; y += 1) if (crossed((x) => apart(ref.at(x, y), base) > reach / 2, x0) >= CROSS) rows += 1;
  return smooth >= 20 && rows >= 5;
}

/** Whether some letters stand in the same place with the same pixels in both pictures. */
export function sameLetters(ref, shot, w, h) {
  const same = (x0, y0) => {
    for (let y = y0; y < y0 + TILE_H; y += 1) for (let x = x0; x < x0 + TILE_W; x += 1) if (apart(ref.at(x, y), shot.at(x, y)) > TOL) return false;
    return true;
  };
  for (let y = 0; y + TILE_H <= h; y += TILE_H / 2) for (let x = 0; x + TILE_W <= w; x += TILE_W / 2) if (same(x, y) && lettered(ref, x, y)) return true;
  return false;
}
