// Tests for png-diff.mjs, png-box.mjs, png-line.mjs and png-ink.mjs: what the judges missed (a text color, a bar's end) and the numbers of the next
// edit come out of the pixels.
// Run from the repo root: node --test skills/visual-ralph/references/png-diff.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { deflateSync, inflateSync } from "node:zlib";
import { lineOf, lineText, linesOf } from "./png-box.mjs";

const SCRIPT = fileURLToPath(new URL("./png-diff.mjs", import.meta.url));
const [W, H] = [240, 120];

function crc(buf) {
  let c = ~0;
  for (const b of buf) { c ^= b; for (let k = 0; k < 8; k += 1) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; }
  return ~c >>> 0;
}
function chunk(kind, body) {
  const [len, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  const data = Buffer.concat([Buffer.from(kind, "latin1"), body]);
  len.writeUInt32BE(body.length);
  sum.writeUInt32BE(crc(data));
  return Buffer.concat([len, data, sum]);
}
// `at(x, y)` gives 0xrrggbb.
function png(at, w = W, h = H) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) raw.writeUIntBE(at(x, y), y * (w * 3 + 1) + 1 + x * 3, 3);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

// A page with a bar (8 high, round at its right end or not) and a word of upright strokes.
const page = ({ ground = 0xf3ead8, ink = 0x3a2c1e, round = false, dx = 0 } = {}) => (x, y) => {
  if (y >= 20 && y < 36 && x >= 20 && x < 120) return round && x >= 116 && (y < 24 || y >= 32) ? 0xe0d2b5 : 0x2f6b4f;
  if (y >= 20 && y < 36 && x >= 120 && x < 220) return 0xe0d2b5;
  if (y >= 70 && y < 88 && x >= 30 + dx && x < 90 + dx && (x - dx) % 6 < 2) return ink;
  return ground;
};

function compared(t, a, b, extra = []) {
  const dir = mkdtempSync(join(tmpdir(), "vr 비교-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "reference.png"), a);
  writeFileSync(join(dir, "shot-1.png"), b);
  const r = spawnSync(process.execPath, [SCRIPT, join(dir, "reference.png"), join(dir, "shot-1.png"), "--out", join(dir, "diff-1.md"), ...extra], { encoding: "utf8" });
  return { ...r, dir };
}

test("a text color and a bar's end that differ are told with both colors and the place, apart from each other", (t) => {
  const r = compared(t, png(page()), png(page({ ink: 0x222222, round: true })));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /면이나 테두리의 모양이 다른 자리[^\n]* 1곳:\n- 116,20 4x4 \/ 116,32 4x4: [^\n]*#2f6b4f 면 전체 20,20 100x16 는 같음\. 오른쪽 위, 오른쪽 아래 모서리 반지름 목표 0px, 결과 약 [\d.]+px\n/);
  assert.match(r.stdout, /글자로 보이는 다른 자리[^\n]* 1곳:\n- 30,70 56x18: 글자색이 다름: 목표 #3a2c1e, 결과 #222222\. 자리와 크기 맞음\n/);
  assert.equal(readFileSync(join(r.dir, "diff-1.md"), "utf8"), r.stdout);
});

test("a ground that is a shade off is told though no pixel passes the threshold", (t) => {
  const r = compared(t, png(page()), png(page({ ground: 0xf3ecdb })));
  assert.match(r.stdout, /다른 화소 0\.00%/);
  assert.match(r.stdout, /같은 자리의 면 색이 다른 곳[^\n]* 1곳:\n- 목표 #f3ead8, 결과 #f3ecdb: 화면의 8\d\.\d%, 처음 자리 0,0\n/);
});

test("letters of the same color in another place: the color is called the same and the cause is left open", (t) => {
  const { stdout } = compared(t, png(page()), png(page({ dx: 3 })));
  assert.match(stdout, /면 색이 다른 곳[^\n]*: 없음\n/, "a stroke that moved is no change of color");
  assert.match(stdout, /글자색 같음\(#3a2c1e\)\. 그려진 자리 목표 30,70 56x18, 결과 33,70 56x18\. 크기 맞음\. 옮길 값 가로 -3px, 세로 0px\n/);
  assert.match(stdout, /까닭\(글꼴, 굵기, 크기, 자간\)은 이 비교로 가르지 못한다/);
});

test("what cannot be told is not claimed: thin strokes, a picture with no flat face, a place as wide as the page", (t) => {
  const thin = (c) => (x, y) => (y === 50 && x >= 40 && x < 52 && x % 3 === 0 ? c : 0xffffff);
  assert.match(compared(t, png(thin(0x333333)), png(thin(0x777777))).stdout, /획이 가늘어 가르지 못함/);
  const photo = (k) => (x, y) => (((x * 7 + y * 13 + k) % 256) * 0x10101) ^ ((x * y) % 97);
  const { stdout } = compared(t, png(photo(0)), png(photo(90)));
  assert.match(stdout, /면 색: 가르지 못함/);
  assert.match(stdout, /넓게 이어져 나누지 못함/);
  assert.doesNotMatch(stdout, /글자색/);
});

test("the same picture has no difference; another size is said; a file that is no PNG and bad arguments exit 2", (t) => {
  const same = compared(t, png(page()), png(page())).stdout;
  assert.deepEqual([same.match(/: 없음$/gm).length, same.trim().split("\n").length], [3, 4]);
  assert.match(compared(t, png(page()), png(page(), W, H + 40)).stdout, /크기가 달라 왼쪽 위 240x120 만 견줌/);
  const jpg = compared(t, Buffer.from("ffd8ffe000104a464946", "hex"), png(page()));
  assert.equal(jpg.status, 2);
  assert.match(jpg.stderr, /브라우저로 그 그림을 열어 같은 viewport 로 찍은 PNG/);
  assert.equal(compared(t, png(page()), png(page()), ["--heat"]).status, 2);
});

// --- the numbers of the next edit

const mix = (over, under, a) => [16, 8, 0].reduce((c, k) => c | (Math.round(((over >> k) & 255) * a + ((under >> k) & 255) * (1 - a)) << k), 0);
const cover = (d) => Math.min(Math.max(0.5 - d, 0), 1);
// A box with a radius for each side's corners, its line `line` wide (0: filled), edges as smooth as a browser draws them.
const box = (x0, y0, w, h, [left, right], line, color, under) => (x, y) => {
  const [px, py] = [x + 0.5 - x0 - w / 2, y + 0.5 - y0 - h / 2];
  const far = (inset) => {
    const r = Math.max((px < 0 ? left : right) - inset, 0);
    const [qx, qy] = [Math.abs(px) - w / 2 + inset + r, Math.abs(py) - h / 2 + inset + r];
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  };
  return mix(color, under(x, y), cover(far(0)) - (line ? cover(far(line)) : 0));
};
const [ROW, GREEN, SAND] = [() => 0xf3ead8, 0x2f6b4f, 0xe2d3b8];
const shapes = (t, a, b) => compared(t, png(a), png(b)).stdout.split("\n").filter((l) => /^- \d/.test(l));

test("a ring one pixel larger with a thinner line: both sizes and both lines are told, not the size of the place that differs", (t) => {
  const ring = (size, line) => box(40, 40, size, size, [size / 2, size / 2], line, GREEN, ROW);
  const [line] = shapes(t, ring(20, 3), ring(21, 2));
  assert.match(line, /#2f6b4f 면 전체 목표 40,40 20x20, 결과 40,40 21x21\. 선 두께 목표 3px, 결과 2px$/);
});

test("a round border of 1px is measured whole, not as the four sides its faint corners leave", (t) => {
  const card = (r, line) => box(20, 20, 200, 80, [r, r], line, 0x333333, () => 0xffffff);
  const told = (a, b) => shapes(t, a, b).join("\n");
  for (const [a, b] of [[1, 2], [2, 1]]) assert.match(told(card(8, a), card(8, b)), new RegExp(`#333333 면 전체 20,20 200x80 는 같음\\. 선 두께 목표 ${a}px, 결과 ${b}px(?!.*반지름)`));
  assert.match(told(card(8, 1), card(12, 1)), /#333333 면 전체 20,20 200x80 는 같음\. 네 모서리 반지름 목표 약 [78](\.\d)?px, 결과 약 1[12](\.\d)?px$/);
  assert.match(told(card(0, 1), card(8, 1)), /네 모서리 반지름 목표 0px, 결과 약 [78](\.\d)?px$/);
});

test("an edge covered in part all along gives no radius: it was read as 19px for 8px", (t) => {
  const half = (r) => { const card = box(20, 20, 200, 80, [r, r], 0, GREEN, ROW); return (x, y) => (y === 99 && x >= 28 && x < 212 ? mix(GREEN, 0xf3ead8, 0.55) : card(x, y)); };
  assert.doesNotMatch(shapes(t, half(8), half(14)).join("\n"), /왼쪽 아래|네 모서리/);
});

test("a rule stays a line: its straight part is told, no width or radius is made up, and it is no pair for a card", (t) => {
  const rule = (w) => (x, y) => (y === 40 && x >= 20 && x < 20 + w ? 0x333333 : 0xffffff);
  assert.match(shapes(t, rule(200), rule(150)).join("\n"), /#333333 가는 선의 곧은 부분 목표 20,40 200x1, 결과 20,40 150x1$/);
  const [line] = shapes(t, rule(200), box(20, 40, 200, 60, [8, 8], 1, 0x333333, () => 0xffffff));
  assert.doesNotMatch(line, /선 두께|반지름|면 전체/);
});

test("a bar with a square end where the shot has a round one: the corners are named with both radii", (t) => {
  const track = box(20, 50, 200, 16, [8, 8], 0, SAND, ROW);
  const [line, more] = shapes(t, box(20, 50, 100, 16, [8, 0], 0, GREEN, track), box(20, 50, 100, 16, [8, 8], 0, GREEN, track));
  assert.match(line, /#2f6b4f 면 전체 20,50 100x16 는 같음\. 오른쪽 위, 오른쪽 아래 모서리 반지름 목표 0px, 결과 약 [78](\.\d)?px$/);
  assert.equal(more, undefined);
});

test("a card with a thinner border and rounder corners is told whole, though the place is as wide as the page", (t) => {
  const card = (line, r) => box(10, 10, 220, 100, [r, r], line, 0xb0a080, box(10, 10, 220, 100, [r, r], 0, 0xfffaf0, ROW));
  const [line] = shapes(t, card(3, 12), card(1, 20));
  assert.match(line, /넓게 이어져[^\n]*#fffaf0 면 전체 목표 13,13 214x94, 결과 11,11 218x98/);
});

// The page of the run that stopped at 80: a card whose border has the color of the empty part of a bar inside it.
const CREAM = 0xfffaf0;
const card = (line, { r = 20, color = SAND, w = 220, x0 = 10, k = 1 } = {}) => {
  const face = box(x0 * k, 10 * k, w * k, 100 * k, [r * k, r * k], 0, CREAM, ROW);
  const at = line ? box(x0 * k, 10 * k, w * k, 100 * k, [r * k, r * k], line * k, color, face) : face;
  return (x, y) => {
    if (y >= 50 * k && y < 58 * k && x >= 40 * k && x < 200 * k) return x < 120 * k ? GREEN : SAND;
    return at(x, y);
  };
};

test("a border of another width is told with the pixels and the color of both, and no face color is asked for when all agree", (t) => {
  for (const r of [0, 8, 20]) {
    const { stdout } = compared(t, png(card(2, { r })), png(card(1, { r })));
    assert.match(stdout, /면 색이 다른 곳[^\n]*: 없음\n/);
    assert.match(stdout, /- 1[01],1[01] 2(?:20|18)x(?:100|98): 넓게 이어져 나누지 못함\. 테두리\([^)]*\) 네 변: 목표 2px #e2d3b8, 결과 1px #e2d3b8/, `radius ${r}`);
    assert.doesNotMatch(stdout, /면 색을 맞춘 뒤/);
  }
  assert.match(shapes(t, card(2), card(0))[0], /네 변: 목표 2px #e2d3b8, 결과 없음/);
  assert.match(shapes(t, card(2), card(2, { color: 0xb89b6a }))[0], /네 변: 목표 2px #e2d3b8, 결과 2px #b89b6a/);
});

test("at a scale of 2 the border is told in the pixels of the picture", (t) => {
  const { stdout } = compared(t, png(card(2, { k: 2 }), W * 2, H * 2), png(card(1, { k: 2 }), W * 2, H * 2));
  assert.match(stdout, /네 변: 목표 4px #e2d3b8, 결과 2px #e2d3b8/);
});

test("a border that differs on one side only is told for that side", (t) => {
  const left = (n, color) => (x, y) => (x >= 10 && x < 10 + n && y >= 10 && y < 110 ? color : card(1, { r: 0 })(x, y));
  const under = (n) => (x, y) => (y >= 110 - n && y < 110 && x >= 10 && x < 230 ? 0x3a2c1e : card(0, { r: 0 })(x, y));
  assert.match(shapes(t, left(4, 0xc8643c), left(1, SAND)).join("\n"), /세로 테두리나 선\(10,10 4x100\): 목표 4px #c8643c, 결과 1px #e2d3b8/);
  assert.match(shapes(t, under(1), under(3)).join("\n"), /가로 테두리나 선\(10,107 220x2\): 목표 1px #3a2c1e, 결과 3px #3a2c1e/);
});

test("a card that moved or has another width, and a shadow, are not told as a border that is missing", (t) => {
  const shadow = (x, y) => { const d = Math.max(10 - x, x - 229, 10 - y, y - 109, 0); return d ? mix(0x000000, 0xf3ead8, Math.max(0.2 - d * 0.02, 0)) : card(0, { r: 0 })(x, y); };
  for (const other of [card(2, { w: 214 }), card(2, { w: 180 }), card(2, { x0: 16, w: 214 })]) assert.doesNotMatch(shapes(t, card(2), other).join("\n"), /테두리/);
  assert.doesNotMatch(shapes(t, shadow, card(0, { r: 0 })).join("\n"), /테두리/);
});

// Letters as Windows smooths them: each channel is measured a third of a pixel apart from the next, so strokes between
// pixels get a color of their own. The first stroke has a pixel that is covered whole, unless `whole` is false.
const clear = (ink, { whole = true, dx = 0, second = ink } = {}) => (x, y) => {
  const at = x - 30 - dx;
  if (y < 40 || y >= 54 || at < 0 || at >= 96) return 0xf3ead8;
  const n = Math.floor(at / 8);
  const [from, thick] = !n && whole ? [0.6, 1.8] : [[0.7, 0.1, 0.35, 0.9, 0.5, 0.2][n % 6], 1.35];
  const part = (i) => Math.max(Math.min((at % 8) + 1 + (i - 1) / 3, from + thick) - Math.max((at % 8) + (i - 1) / 3, from), 0);
  return [16, 8, 0].reduce((c, s, i) => c | (Math.round((((n < 6 ? ink : second) >> s) & 255) * part(i) + ((0xf3ead8 >> s) & 255) * (1 - part(i))) << s), 0);
};

test("letters smoothed for each channel apart: a fringe color is not told as their color, another color still is", (t) => {
  const plain = (ink) => (x, y) => (y >= 40 && y < 54 && x >= 30 && x < 126 && (x - 30) % 8 < 2 ? ink : 0xf3ead8);
  const told = (a, b) => { const lines = shapes(t, a, b); assert.equal(lines.length, 1); return lines[0]; };
  assert.match(told(plain(0x3a2c1e), clear(0x3a2c1e)), /글자색 같음\(#3a2c1e\)/);
  assert.match(told(clear(0x3a2c1e), clear(0x3a2c1e, { dx: 1 })), /글자색 같음\(#3a2c1e\)/, "both sides on Windows");
  assert.match(told(plain(0x3a2c1e), clear(0x2050c0)), /글자색이 다름: 목표 #3a2c1e, 결과 #2050c0/);
  assert.match(told(plain(0x3a2c1e), clear(0x4a3a2a)), /글자색이 다름: 목표 #3a2c1e, 결과 #4a3a2a/);
  assert.match(told(plain(0x3a2c1e), clear(0x2050c0, { whole: 0 })), /글자색은 화소마다 색이 갈려[^.]* 가르지 못함\./, "no pixel of their own color");
  assert.doesNotMatch(told(plain(0x3a2c1e), clear(0x2050c0, { second: 0xc02020 })), /글자색이 (?:조금 )?다름/, "two colors in a fringe");
});

// Words of upright strokes with a smoothed edge: [x, y, width of a stroke, width of the word, ink].
const words = (...list) => (x, y) => {
  for (const [x0, y0, thick, w = 96, ink = 0x333333] of list) {
    if (y < y0 || y >= y0 + 14 || x < x0 || x >= x0 + w) continue;
    const at = (x - x0) % 8;
    return at < thick ? ink : at === thick ? mix(ink, 0xffffff, 0.4) : 0xffffff;
  }
  return 0xffffff;
};
const KEPT = [24, 80, 2, 144]; // the very same letters in both pictures
const letters = (t, a, b) => compared(t, png(a), png(b)).stdout.split("\n글자로 보이는 다른 자리")[1];

test("letters of one size and place with thicker or thinner strokes are told first, when other letters are the very same", (t) => {
  const moved = (dx) => [30 + dx, 50, 2, 184];
  const bold = letters(t, words([30, 10, 2], moved(0), KEPT), words([30, 10, 3], moved(3), KEPT));
  assert.match(bold, /^[^\n]* 2곳:\n- 3\d,10 [^\n]*글자색 같음\(#333333\)[^\n]*\. 획의 양이 목표의 약 1\.4배\([^)]*\)라 굵기가 다를 수 있음\(결과가 더 굵음\)\n- 30,50 (?![^\n]*획의 양)/);
  assert.doesNotMatch(bold, /견주지 않음/);
  assert.match(letters(t, words([30, 10, 3], KEPT), words([30, 10, 2], KEPT)), /획의 양이 목표의 약 0\.7배\([^)]*\)라 굵기가 다를 수 있음\(결과가 더 가늚\)/);
});

// The button of a run on macOS, "다음 일 시작" of 18px in white on #c8643c, 91x23: 400 in the reference, 600 in the shot, whose
// strokes make the line 17px high instead of 16. Each byte is how much of the pixel the letters cover.
const [REGULAR, SEMIBOLD] = [
  "eNrtlU1oE0EYhkdSSAU3kFICbQ9SCvZWhUAtRLCF5iBKwIuwB8mpFS9BMCBYMEIVlCIYIR7EQAlYMQcPLrQFwZNQC/GQQ6QJBNoeIiosmFJ22SzzymZ+9icJSM99Dvvtzjfz7PDN7CwhpwxkvSLuYlduJaL+pHKRxY3d3oHj9Zz3MVs/H+zRsFksHsHBWD8rU6k/gF2LE0IOOp4RV5e7YRqbJLrNeULK4NNgHlhSvYOD3OLMwsM6mkIxR+n3fI2akwH1N5wT6jHTNCks06x61Oaaw4pQh+k+H1jFOL/7ikVCyF0UBqsdtnHDCa66HSiIfTzJCq7TYZ5pmc41hEpAvYsRr/oXNKb+kE/1VT8CbWglbc/GS5H5ggVCyBJKAXUL1z3qm4A51lWDvcOjpoWC03Xq42HbOmppCXe5KK2++kGtYK07eOGqpw26Cn20f0EAlJVRLxGeulbrAPtzgR1yD2hLddpClryBlR9Y6ya8/HY9F0Ld8PS9bDmj089Y4epnMFRCSMbYG6hOPfCiitwnS6BLtYaiYtJ5pg6XlG7jsELedqZcdSgWV58n+TIuZyTunJc2OMeyIAXoITJP7TSv9Ywmifk+GaDI1dStx5BUT8xyfgr1FvQJQohq2xGmThocG5dZl9Xi67Xc/dsJRWw+2owyKh71lnydUKsNdsrEVbmvOe+EuucMoQ3+vONTp/i0L/UeT/+v/ptlHPrUj8UCzJ5cbfer9abbWD6BOpnuhsiIxM2F3cZwj3rojq9K8Uzk9OfXh39NarOX",
  "eNrtlUFo01AYx7+ywQi0BaUOpnjQ3SasQg8TNpAdZJTtUIQNdrCCsIIb6GGHgYU6DzJEB1pwKKyXFguuMNiEFdwoYwgqdNgiETwIVrBSpYIWWbHh/SXJey9p2gp63u/yXvJ9+SXve18SokM6kn/jNSfuyRvxhdDRtkmvi8dazs0Wb9sPk8Upc+I5YqAQAaf1E8oLBh32sk9mD6q/UU52kZ7Ub0kC5437pFCk4znOdSpjyQxrhgd5qf4AVkjcXc0zVIViQAMYoLoc6h+4JdR+cHJ2dblUKpUeCbUPCBqBs4CfK/bxa9g1B4Q6q93hcLiBV+HwgF09yBNNdTdDWl+56yHg45Ea7hNRGUmHuoY7Qk1EXuAtGXlVNd1OTXFAq3z8ogEpoShjm6irjhWHWsO6TZ0BMGxkA5+d6kxikojObVcOtIPq7rhUxAH16Xcwf7P6BPDOUl9mqOAgoKsT/b1ONfBsaMLOBR7K6E1Tjzg6JAmwXq72pIF9z0+wbPtaL84FarDTEBZX8GaoR5+o78UGkLsODZtcvQPs9ZBXxV7HbbyXtrMiNGvfJKdI9k09CFzhHVIw6zehkKrFhHpmfPrqg+yW2MbooiDqkmvfaXCAM3wdW8AUbYDFeK1H1iWjTa8MmFDb6uGWasXHYUJdBB4TUQGsz1RHreuWzZTN3PON9GosdNJSRyM6s3b1rnUdV89o88b45Bp/amWIUxFqC6k2BupuVn8VqxXbqMgg72vBp7+os2s6mWZ1eZlzqeXL9w/qNrW2FUT9D3U84dGHi9MSq0NG5iVjLeqxRMR+uJAaPfz5teEP88kRjg==",
].map((s) => inflateSync(Buffer.from(s, "base64")));
// The same button in another run: 600 of 17px, narrower than the reference and yet with more ink.
const SMALLER = inflateSync(Buffer.from("eNrtlUtoE1EUhk9pQAIlENEuWkoWQrsQmkKgBLJoF7MoCCJCB7IShCBaiEKEgEJTMGKlLqwQF0GhROgiLlwUFKp0IZVm0aBdFEyhoqFYSjHQDmFKOsxv5z7mkUdB1/0XM3PP/OebmXPuvUN0ps7yTSflZX801NXOEsjcaYndyvS4RolM0Bl0+Zl8FMIRC9zegaVazqE/+nG4Oe8jGkbdSQyN+K2Tjkt0t8AVpzoijqPIQNiQ6DSwmc/mSiZWpKUENICtbi/6AHGJrnAGPnrR71Arl8vlpxK9jVcsrqIhHOOASjED15vRqkRfVpQKfipKfzP6jfhAjl5D9TwR9XxCTTieoUpEX7HgRWu4KdEnZdzj9jp2qzc6oUePgT9VHUBCOKagnxz38cKLNjDroBWAPakO4HEbtJHP9xL1FXZ146i2PCodQRN7hR2YYQ/6IvDBRkc07KMRs9DqkL8NGsCE4tYAv3O1AcC4750hObCPYehpE3pgG+bbjrU20uk5uPVZmmKzCasB/b/WZKRbg4l7HD0IHETo3DpWT2ujsuSWXCBXfkuVnTmrJ3Ec4m89X/RZsckAaRhxo5fCY9ceLC6INsaSUqrtmTKFeA2I6KHVtS1ow6KNL19L9brRXA2BXrfLcdiyqIck+jnrYVBDVaBNOyvq2FMb30or7/PJqI3+MmOp4EKrdqJAj5uLbJZ8jwj0xCSX7kY7e4JEZ9kw6kLHYaxyFUWkz74nloy9jk5FV9hWs+xB158IhZvT/gndWuu4Mx9n/gftz6as0+CYlPOCwbitgea0VNa9X6fmLpz9+drqLxcP7cQ=", "base64"));
const button = (bytes) => (x, y) => (x >= 20 && x < 111 && y >= 20 && y < 43 ? mix(0xffffff, 0xc8643c, bytes[(y - 20) * 91 + x - 20] / 255) : y < 60 ? 0xc8643c : words(KEPT)(x, y));

test("a weight of 600 against 400 is told though the thicker strokes make the line 1px higher", (t) => {
  assert.match(letters(t, button(REGULAR), button(SEMIBOLD)), /- 2\d,2\d [^\n]*획의 양이 목표의 약 1\.2배\([^)]*\)라 굵기가 다를 수 있음\(결과가 더 굵음\)/);
  assert.match(letters(t, button(SEMIBOLD), button(REGULAR)), /획의 양이 목표의 약 0\.8배\([^)]*\)라 굵기가 다를 수 있음\(결과가 더 가늚\)/);
});

test("a weight of 600 one size smaller is told as thicker: more ink in less width, and the other way round", (t) => {
  assert.match(letters(t, button(REGULAR), button(SMALLER)), /결과 \d+,\d+ 83x16\.[^\n]*획의 양이 목표의 약 1\.1배\(글 상자에 견주면 1\.2배\)라 굵기가 다를 수 있음\(결과가 더 굵음\)/);
  assert.match(letters(t, button(SMALLER), button(REGULAR)), /획의 양이 목표의 약 0\.9배\(글 상자에 견주면 0\.8배\)라 굵기가 다를 수 있음\(결과가 더 가늚\)/);
});

test("another spacing alone is no weight", (t) => {
  const spaced = (step) => (x, y) => (y >= 10 && y < 24 && x >= 30 && x < 30 + step * 12 && (x - 30) % step < 2 ? 0x333333 : words(KEPT)(x, y));
  assert.doesNotMatch(letters(t, spaced(8), spaced(7)), /획의 양/);
});

test("the same weight of a larger size is not told as thicker: 8% wider and 1px higher with 1.3 times the ink", (t) => {
  const size = (step, tall, thick) => (x, y) => {
    if (y >= 10 && y < 10 + tall && x >= 30 && x < 30 + step * 12) { const at = Math.min((x - 30) % step, 11) % 6; return at < 2 ? 0x333333 : at === 2 ? mix(0x333333, 0xffffff, thick) : 0xffffff; }
    return words(KEPT)(x, y);
  };
  const told = letters(t, size(12, 13, 0.1), size(13, 14, 0.5));
  assert.doesNotMatch(told, /굵기가 다를 수/);
  assert.match(told, /획의 양은 목표의 약 1\.[23]\d배\(글 상자에 견주면 1\.[01]\d배\)라 굵기가 다른지는 말하지 못함/, "the number is there for a guess to stand beside");
});

// Regular letters of macOS have up to 1.46 times the ink of the same ones of Linux. A checkbox is drawn alike on both.
test("no weight is told where no letters are the very same in both: another font or OS, though a checkbox is", (t) => {
  const check = (under) => box(26, 80, 20, 20, [9, 9], 2, GREEN, under);
  const text = letters(t, check(words([30, 10, 2])), check(words([30, 10, 3])));
  assert.doesNotMatch(text, /굵기가 다를 수/);
  assert.match(text, /가르지 못한다\. 두 그림에 똑같이 그려진 글자가 없어[^\n]*획의 양도 견주지 않음\n/);
});

test("the same weight in another place, color or word length is not told as another weight; words that fit come as one line", (t) => {
  for (const other of [[33, 12, 2], [30, 10, 2, 104], [30, 10, 2, 96, 0x883333]]) assert.doesNotMatch(letters(t, words([30, 10, 2], KEPT), words(other, KEPT)), /굵기가 다를 수|견주지 않음/, String(other));
  const red = (ink) => words([30, 10, 2, 96, ink], [30, 50, 2, 96, ink], KEPT);
  assert.match(letters(t, red(0x333333), red(0x883333)), / 1곳:\n- 30,10 \S+ \/ 30,50 \S+: 글자색이 다름: 목표 #333333, 결과 #883333\. 자리와 크기 맞음\n/);
});

test("letters: one factor when both sides agree, the move alone when they do not, none for a dot, a label and a tag together", () => {
  const at = (x0, y0, w, h) => ({ x0, y0, x1: x0 + w - 1, y1: y0 + h - 1 });
  assert.match(lineText(at(622, 97, 24, 13), at(627, 104, 20, 11)), /^글자 크기에 곱할 값 1\.19\([^)]*\)[^\n]*왼쪽 끝 -5px, 오른쪽 끝 -1px, 세로 가운데 -6px$/);
  assert.equal(lineText(at(207, 266, 69, 17), at(208, 264, 73, 16)), "목표가 너비 0.95배, 높이 1.06배라 글자 크기로는 맞지 않음. 어긋남(목표에서 결과를 뺀 값) 왼쪽 끝 -1px, 오른쪽 끝 -5px, 세로 가운데 +3px");
  // letter-spacing 1px in the shot: told to move -7px, the run put a left end that was right wrong and stuck there
  assert.equal(lineText(at(41, 42, 177, 15), at(41, 42, 200, 15)), "높이는 같고 목표의 너비가 0.89배라 글자 크기인지 자간인지 글꼴인지 가르지 못함. 어긋남(목표에서 결과를 뺀 값) 왼쪽 끝 0px, 오른쪽 끝 -23px, 세로 가운데 0px");
  assert.match(lineText(at(155, 91, 125, 30), at(155, 96, 96, 20)), /^글자 크기에 곱할 값 1\.30\(/, "both sides say larger: the smaller change");
  assert.equal(lineText(at(354, 467, 92, 18), at(355, 465, 91, 18)), "크기 맞음. 옮길 값 가로 0px, 세로 +2px");
  const width = 200;
  const img = (f) => { const px = Uint32Array.from({ length: width * 40 }, (_, i) => (f(i % width, Math.floor(i / width)) ? 0 : 0xffffff)); return { width, height: 40, px, at: (x, y) => px[y * width + x] }; };
  const word = (x, y) => y >= 10 && y < 26 && x >= 60 && x < 120 && x % 6 < 2;
  assert.deepEqual(lineOf(img(word), at(100, 10, 8, 16), 0xffffff, 255), at(60, 10, 56, 16), "the whole word, from the few letters that differ");
  assert.equal(lineOf(img((x, y) => word(x, y) || (y >= 10 && y < 26 && x >= 20 && x < 36)), at(20, 10, 100, 16), 0xffffff, 255), null);
  const two = (gap) => img((x, y) => y >= 10 && y < 26 && x % 6 < 2 && ((x >= 60 && x < 90) || (x >= 90 + gap && x < 120 + gap)));
  const ink = { base: 0xffffff, reach: 255 };
  assert.equal(linesOf([two(18), two(6)], at(60, 10, 26, 16), [ink, ink]), null, "one word against two is no measure");
  assert.deepEqual(linesOf([two(0), two(6)], at(60, 10, 26, 16), [ink, ink]), [at(60, 10, 56, 16), at(60, 10, 62, 16)]);
});
