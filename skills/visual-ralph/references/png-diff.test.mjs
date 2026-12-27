// Tests for png-diff.mjs: what the judges missed (a text color, a bar's end) comes out of the pixels.
// Run from the repo root: node --test skills/visual-ralph/references/png-diff.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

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
  assert.match(r.stdout, /면이나 테두리의 모양이 다른 자리[^\n]* 2곳:\n- 116,20 4x4: [^\n]*목표 #2f6b4f, 결과 #e0d2b5\n- 116,32 4x4: /);
  assert.match(r.stdout, /글자로 보이는 다른 자리[^\n]* 1곳:\n- 30,70 56x18: 글자색이 다름: 목표 #3a2c1e, 결과 #222222\. 그려진 자리 목표 30,70 56x18, 결과 30,70 56x18\n/);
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
  assert.match(stdout, /글자색 같음\(#3a2c1e\)\. 그려진 자리 목표 30,70 56x18, 결과 33,70 56x18/);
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
