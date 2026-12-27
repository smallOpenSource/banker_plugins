// Run: node --test skills/video-gen/scripts/video-gen.test.mjs
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { brotliCompressSync, deflateSync } from "node:zlib";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CATALOG } from "./vg-catalog.mjs";
import { deckToScenes } from "./vg-deck.mjs";
import { Painter } from "./vg-draw.mjs";
import { tagColor, tagSync, yuvFrame } from "./mp4-color.mjs";
import { loadEngine, mp4Writer } from "./vg-engine.mjs";
import { counter, decimals, ease, fitGap, grouped, rand, stagger, stripes, track } from "./vg-fx.mjs";
import { cleanText, imageInfo, readScenes } from "./vg-model.mjs";
import { drawFrame, probeImages, renderMp4, renderStill, sceneAt } from "./vg-render.mjs";
import { ORIGINALS, PACKED, vendorBytes } from "./vg-vendor.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const VENDOR = join(HERE, "..", "vendor");
const CLI = join(HERE, "video-gen.mjs");
const example = () => JSON.parse(readFileSync(join(HERE, "..", "assets", "example.json"), "utf8"));
const run = (args, cwd) => spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8", timeout: 120000 });
/** A w x h RGBA PNG: fully transparent, with an opaque yellow square in the middle. */
function png(w, h) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = y * (w * 4 + 1) + 1 + x * 4;
    if (Math.abs(x - w / 2) < w / 6 && Math.abs(y - h / 2) < h / 6) raw.set([255, 220, 0, 255], o);
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

// The CanvasKit WASM and the fonts are kept brotli-packed (vg-vendor.mjs): each unpacks to the recorded original, no
// unpacked copy is left beside it, and the JavaScript files are kept as they are.
test("the vendored engine and fonts are the recorded files", () => {
  const want = {
    "canvaskit/canvaskit.js": "894815b2d39b24de2eacdb01453778d83e0b6c418b034e3b728e80956ac2a9d5",
    "canvaskit/canvaskit.wasm": "aca7fa6019f95d3de98d4a49ae60a3d66a09e9d5ca74091fbc369b9be959f959",
    "h264-mp4-encoder/h264-mp4-encoder.node.js": "f8df9c1791b249f75e5cef77f8e32a135b4cdb2c918a0c4593669e8571085c0c",
    "fonts/NotoSans-Regular.ttf": "478c558ea716033cd60c03438f628dfa75694dcf6b5f6d505a2f05fd2b4f3823",
    "fonts/NotoSans-Bold.ttf": "1df075a380fc7cb898acf64c1f7b3b4dd780de3caa860178bf929de35817a913",
    "fonts/NotoSansKR-Regular.otf": "69975a0ac8472717870aefeab0a4d52739308d90856b9955313b2ad5e0148d68",
    "fonts/NotoSansKR-Bold.otf": "5a6ceb287ed2fc6cfc6213144ebea68cbd94b20fc9eb873d8486493bf02d9bda",
  };
  assert.deepEqual(ORIGINALS, want);
  for (const [f, h] of Object.entries(want)) {
    if (PACKED.includes(f)) {
      assert.equal(sha(vendorBytes(f)), h, f);
      assert.ok(!existsSync(join(VENDOR, f)), `${f}: only the packed file is kept`);
    } else {
      assert.equal(sha(readFileSync(join(VENDOR, f))), h, f);
    }
  }
  const readme = readFileSync(join(VENDOR, "README.md"), "utf8");
  for (const h of Object.values(want)) assert.ok(readme.includes(h), `README records ${h}`);
});

test("the engine starts from the packed WASM and gives WebAssembly.instantiate back", async () => {
  const before = WebAssembly.instantiate;
  const { CK } = await loadEngine();
  assert.equal(typeof CK.MakeSurface, "function");
  assert.equal(WebAssembly.instantiate, before);
  assert.match(String(WebAssembly.instantiate), /\[native code\]/);
});

test("a damaged or missing packed vendor file stops with a reason, not a broken engine", () => {
  const dir = mkdtempSync(join(tmpdir(), "vg-vendor-"));
  try {
    const src = readFileSync(join(HERE, "vg-vendor.mjs"), "utf8");
    mkdirSync(join(dir, "scripts"));
    mkdirSync(join(dir, "vendor", "fonts"), { recursive: true });
    writeFileSync(join(dir, "scripts", "vg-vendor.mjs"), src);
    writeFileSync(join(dir, "vendor", "fonts", "NotoSans-Bold.ttf.br"), brotliCompressSync(Buffer.from("not the font")));
    writeFileSync(join(dir, "vendor", "fonts", "NotoSans-Regular.ttf.br"), Buffer.from("not brotli"));
    const code = `import("${pathToFileURL(join(dir, "scripts", "vg-vendor.mjs")).href}").then((m) => { for (const f of ["fonts/NotoSans-Bold.ttf", "fonts/NotoSans-Regular.ttf", "fonts/NotoSansKR-Bold.otf"]) { try { m.vendorBytes(f); console.log("no error"); } catch (e) { console.log(e.message); } } })`;
    const r = spawnSync(process.execPath, ["-e", code], { encoding: "utf8" });
    const lines = r.stdout.trim().split("\n");
    assert.match(lines[0], /NotoSans-Bold\.ttf\.br 가 원본과 다름/);
    assert.match(lines[1], /NotoSans-Regular\.ttf\.br 를 풀지 못함/);
    assert.match(lines[2], /NotoSansKR-Bold\.otf\.br 를 풀지 못함\(ENOENT\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("motion helpers are pure functions of time", () => {
  const r1 = rand(7);
  const r2 = rand(7);
  assert.deepEqual([r1(), r1()], [r2(), r2()]);
  assert.equal(ease.outBack(1), 1);
  assert.ok(ease.outBack(0.7) > 1, "outBack overshoots");
  assert.deepEqual(track([[0, 0], [1, 10]])(0.5), 5);
  assert.equal(stagger(0.1, 2, { start: 0, gap: 0.1, dur: 0.5 }), 0);
  assert.equal(counter(10, 1180, 1284, 0, 1), 1284);
  assert.equal(grouped(1234567), "1,234,567");
  assert.equal(grouped(-1234), "-1,234");
  assert.equal(grouped(2.75, 2), "2.75");
  assert.equal(grouped(1234.5, 1), "1,234.5");
  assert.equal(decimals([1.5, 2.75, 0.4]), 2);
  assert.equal(counter(9, 0, 3.5, 0, 1, 1), 3.5, "the last value is exactly `to`");
  assert.equal(fitGap(10, 0.35, 0.6, 0.6, 2), (2 - 0.6 - 0.6) / 9, "gaps shrink so the last item finishes in time");
  const mid = stripes(0.5, 1, 6);
  assert.ok(mid.some(([a, b]) => b > a), "stripes cover the frame in the middle");
  assert.deepEqual(stripes(1, 1, 6).map(([a, b]) => b - a), [0, 0, 0, 0, 0, 0], "and are gone at the end");
});

test("the example checks clean and lays out a timeline", () => {
  const { errors, model } = readScenes(example(), HERE);
  assert.deepEqual(errors, []);
  assert.equal(model.scenes.length, 8);
  assert.equal(model.duration, 32.5);
  assert.equal(model.frames, 975);
  assert.equal(sceneAt(model, 3.6).s.type, "kinetic");
  assert.equal(sceneAt(model, 99).s.type, "credits");
});

test("scene errors", () => {
  const doc = { size: "800x600", fps: 29.5, theme: { bg: "navy" }, scenes: [
    { type: "poster" },
    { type: "title", duration: 0.1 },
    { type: "chart", title: "c", chart: { kind: "pie", labels: ["a"], series: [{ name: "s", values: [null] }] } },
    { type: "image", image: "https://example.com/a.png" },
    { type: "counter", from: 1, to: "x" },
    { type: "bullets", title: "t", bullets: "a", transition: "spin" },
  ] };
  const all = readScenes(doc, HERE).errors.join("\n");
  for (const want of ["size 는", "fps 는 정수", "theme.bg", "type 은", "duration", "title 가 필요함", "bar, line", "숫자만", "URL", "to:", "배열이어야", "transition"]) {
    assert.ok(all.includes(want), `missing: ${want}\n${all}`);
  }
  assert.equal(cleanText("a\u{B}b\u{1}"), "a\nb");
  assert.deepEqual(readScenes([], HERE).errors, ["scene 파일은 JSON 객체여야 함"]);
});

test("images are checked by their bytes: kind, size, a cut-off end", () => {
  const ok = png(40, 20);
  assert.deepEqual(imageInfo(ok), { w: 40, h: 20, whole: true });
  assert.equal(imageInfo(Buffer.from("RIFF\0\0\0\0WAVEfmt ".padEnd(40, " "))), null, "RIFF that is not WebP");
  assert.equal(imageInfo(ok.subarray(0, 60)).whole, false, "a PNG cut short");
  const big = Buffer.from(ok);
  big.writeUInt32BE(24000, 16);
  big.writeUInt32BE(24000, 20);
  const dir = mkdtempSync(join(tmpdir(), "video-gen-"));
  try {
    writeFileSync(join(dir, "cut.png"), ok.subarray(0, 60));
    writeFileSync(join(dir, "big.png"), big);
    const errs = (f) => readScenes({ scenes: [{ type: "image", image: f }] }, dir).errors.join();
    assert.match(errs("cut.png"), /잘림/);
    assert.match(errs("big.png"), /너무 큼/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a JPEG is whole when its end marker follows the scan, whatever is appended (a motion photo)", async () => {
  const { CK } = await loadEngine();
  const surface = CK.MakeSurface(64, 48);
  surface.getCanvas().clear(CK.Color(30, 160, 90, 1));
  const snap = surface.makeImageSnapshot();
  const jpeg = Buffer.from(snap.encodeToBytes(CK.ImageFormat.JPEG, 90));
  snap.delete();
  surface.delete();
  const motion = Buffer.concat([jpeg, Buffer.from("\0\0\0\x18ftypmp42"), Buffer.alloc(10240, 7)]);
  assert.deepEqual(imageInfo(jpeg), { w: 64, h: 48, whole: true });
  assert.deepEqual(imageInfo(motion), { w: 64, h: 48, whole: true }, "data after the end marker");
  assert.equal(imageInfo(jpeg.subarray(0, jpeg.length - 2)).whole, false, "the end marker cut off");
  assert.equal(imageInfo(jpeg.subarray(0, 200)).whole, false, "cut inside the headers or the scan");
  const dir = mkdtempSync(join(tmpdir(), "video-gen-"));
  try {
    writeFileSync(join(dir, "motion.jpg"), motion);
    const { model, errors } = readScenes({ scenes: [{ type: "image", image: "motion.jpg" }] }, dir);
    assert.deepEqual(errors, []);
    assert.deepEqual(await probeImages(model), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("blank text is not content; NFD Hangul is put in NFC", () => {
  const errs = readScenes({ scenes: [{ type: "kinetic", lines: ["", " "] }, { type: "quote", quote: " " }, { type: "image", image: "a.png", motion: "Pan" }] }, HERE).errors.join("\n");
  for (const want of ["lines 가 필요함", "quote 가 필요함", "zoom, pan"]) assert.ok(errs.includes(want), `missing: ${want}\n${errs}`);
  assert.equal(cleanText("\u{1112}\u{1161}\u{11AB}"), "한");
});

test("a wide-pptx deck becomes scenes, nothing invented", () => {
  const deck = JSON.parse(readFileSync(join(HERE, "..", "..", "wide-pptx", "assets", "example.json"), "utf8"));
  const { scenes, skipped } = deckToScenes(deck, HERE);
  assert.deepEqual(skipped, []);
  assert.deepEqual(scenes.scenes.map((s) => s.type), ["title", "title", "bullets", "bullets", "bullets", "chart", "quote", "title"]);
  assert.equal(scenes.theme.bg, "1F3864");
  const { errors } = readScenes(scenes, HERE);
  assert.deepEqual(errors, [], "the converted file checks clean");
  const edge = { title: "t", slides: [{ type: "bullets", title: "빈" }, { type: "two", title: "빈 2단" }, { type: "table", title: "머리만", header: ["a", "b"], rows: [["", ""]] }, { type: "quote", quote: "" }, { type: "title", title: "남음" }] };
  const r = deckToScenes(edge, HERE);
  assert.equal(r.scenes.scenes.length, 1);
  assert.equal(r.skipped.length, 4);
  assert.deepEqual(readScenes(r.scenes, HERE).errors, []);
});

test("the catalog names a built-in kind or a banker skill for every entry", () => {
  const skills = readdirSync(join(HERE, "..", ".."));
  for (const c of CATALOG) assert.ok(c.how === "내장" || skills.includes(c.how), `${c.id}: ${c.how}`);
  const doc = readFileSync(join(HERE, "..", "SKILL.md"), "utf8");
  for (const c of CATALOG.filter((x) => x.how !== "내장")) assert.ok(doc.includes(`| \`${c.id}\` ${c.name} | \`${c.how}\` 스킬 |`), `SKILL.md: ${c.id}`);
});

test("stills are deterministic PNGs and a short render is a valid H.264 MP4", async () => {
  const doc = { size: "1280x720", fps: 12, scenes: [{ type: "title", duration: 1, title: "한글 Title 2026" }, { type: "kinetic", duration: 1, lines: ["가나 AB"], transition: "stripes" }] };
  const { model } = readScenes(doc, HERE);
  const a = await renderStill(model, 0.8);
  const b = await renderStill(model, 0.8);
  assert.equal(a.subarray(1, 4).toString(), "PNG");
  assert.ok(a.equals(b), "the same time gives the same frame");
  const { bytes, frames } = await renderMp4(model);
  assert.equal(frames, 24);
  assert.equal(bytes.subarray(4, 8).toString(), "ftyp");
  assert.ok(bytes.includes(Buffer.from("avc1")), "H.264 track");
});

test("every frame starts clean: a frame drawn after another equals the same frame drawn fresh", async () => {
  const dir = mkdtempSync(join(tmpdir(), "video-gen-"));
  try {
    writeFileSync(join(dir, "alpha.png"), png(64, 36));
    const doc = { fps: 12, scenes: [{ type: "title", duration: 1, title: "PREVIOUS", transition: "cut" }, { type: "lowerthird", duration: 2, name: "홍길동", role: "팀장", image: "alpha.png", transition: "cut" }] };
    const { model } = readScenes(doc, dir);
    const { CK, fonts } = await loadEngine();
    const grab = (T, before) => {
      const s = CK.MakeSurface(model.width, model.height);
      const P = new Painter(CK, fonts, s.getCanvas(), model.width, model.height);
      if (before !== undefined) drawFrame(P, model, before);
      drawFrame(P, model, T);
      const img = s.makeImageSnapshot();
      const px = Buffer.from(img.readPixels(0, 0, { width: model.width, height: model.height, colorType: CK.ColorType.RGBA_8888, alphaType: CK.AlphaType.Unpremul, colorSpace: CK.ColorSpace.SRGB }));
      img.delete();
      P.free();
      s.delete();
      return px;
    };
    assert.ok(grab(1.5, 0.9).equals(grab(1.5)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("decimals are kept in the numbers a chart or counter shows", () => {
  assert.equal(grouped(1.5, decimals([1.5, 2.75])), "1.50");
  assert.equal(grouped(1234567.5, decimals([1234567.5])), "1,234,567.5");
  assert.equal(counter(10, 0, 3.5, 0, 1, decimals([0, 3.5])), 3.5);
});

const chartOf = (kind) => ({ kind, labels: ["A", "B", "C"], series: [{ name: "s", values: [100, 50, 12.5] }, { name: "t", values: [20, 80, 40] }] });
/** One scene of every kind whose content enters and then rests. */
const ENTERING = [
  { type: "title", title: "제목 Title", subtitle: "부제" },
  { type: "kinetic", lines: ["짧은 장면도", "끝까지 Shown"] },
  { type: "bullets", title: "짧은 글머리", bullets: ["하나", "둘", "셋", "넷", "다섯"] },
  { type: "chart", title: "막대", chart: chartOf("bar") },
  { type: "chart", title: "꺾은선", chart: chartOf("line") },
  { type: "counter", label: "평균", from: 0, to: 3.5, unit: "점" },
  { type: "quote", quote: "짧아도 다 보임", by: "video-gen" },
];
const nameOf = (scene) => `${scene.type} ${scene.chart ? scene.chart.kind : ""}`;

test("a scene of the shortest length ends on the same frame as a long one: everything shown, at rest", async () => {
  const last = async (scene, duration) => {
    const { model, errors } = readScenes({ fps: 12, scenes: [{ ...scene, duration, transition: "cut" }, { type: "title", duration: 2, title: "끝", transition: "cut" }] }, HERE);
    assert.deepEqual(errors, []);
    return renderStill(model, duration - 1 / 24);
  };
  for (const scene of ENTERING) {
    assert.ok((await last(scene, 0.5)).equals(await last(scene, 6)), `${nameOf(scene)}: the last frame of a 0.5 s scene matches a 6 s one`);
  }
});

// The end of the video fades to the background. Whatever enters in the last scene must be there before that starts.
test("the last scene shows everything at rest before the video fades out, however short", async () => {
  const still = (scenes, at) => {
    const { model, errors } = readScenes({ fps: 12, scenes }, HERE);
    assert.deepEqual(errors, []);
    return renderStill(model, at);
  };
  for (const scene of ENTERING) {
    const rest = await still([{ ...scene, duration: 6, transition: "cut" }, { type: "title", duration: 2, title: "끝", transition: "cut" }], 5.9);
    for (const [duration, fade] of [[0.5, 0.25], [1, 0.5], [2, 0.5]]) {
      assert.ok((await still([{ ...scene, duration }], duration - fade)).equals(rest), `${nameOf(scene)}, ${duration} s: all shown when the fade starts`);
    }
  }
  const [title] = ENTERING;
  assert.ok(!(await still([{ ...title, duration: 2 }], 1.7)).equals(await still([{ ...title, duration: 2 }], 1.5)), "the end does fade");
});

test("a render that fails reports its own error, not the encoder's", async () => {
  const { model } = readScenes({ fps: 12, scenes: [{ type: "title", duration: 0.5, title: "t" }] }, HERE);
  const broken = { ...model, scenes: [{ ...model.scenes[0], type: "nope" }] };
  await assert.rejects(renderMp4(broken), (e) => !/abort\(/.test(e.message));
});

// Every player reads an untagged picture of 720 lines or more as BT.709, and PowerPoint reads a tagged one so too. The
// encoder's own RGB conversion is BT.601, which showed other colors there.
test("a frame becomes BT.709 limited-range YCbCr, with one chroma value for four pixels", () => {
  // the 8-bit BT.709 values of each color, [Y, Cb, Cr]
  const colors = { white: [255, 255, 255, 235, 128, 128], black: [0, 0, 0, 16, 128, 128], red: [255, 0, 0, 63, 102, 240], green: [0, 255, 0, 173, 42, 26], blue: [0, 0, 255, 32, 240, 118] };
  for (const [name, [r, g, b, ...want]] of Object.entries(colors)) {
    const px = new Uint8Array(4 * 2 * 4);
    for (let o = 0; o < px.length; o += 4) px.set([r, g, b, 255], o);
    const yuv = yuvFrame(px, 4, 2);
    assert.equal(yuv.length, 12, "4 x 2 pixels: 8 of Y, 2 of Cb, 2 of Cr");
    [yuv[0], yuv[8], yuv[10]].forEach((v, i) => assert.ok(Math.abs(v - want[i]) <= 1, `${name}: ${[yuv[0], yuv[8], yuv[10]]} for ${want}`));
  }
  const half = Uint8Array.from([255, 255, 255, 255, 0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255]);
  assert.deepEqual([...yuvFrame(half, 2, 2)], [235, 16, 235, 16, 128, 128]);
});

test("the MP4 says how its colors were made, and its pictures stay where the index points", async () => {
  const px = new Uint8Array(64 * 48 * 4).fill(200);
  const w = await mp4Writer({ width: 64, height: 48, fps: 30 });
  for (let f = 0; f < 3; f++) w.add(px);
  const { bytes } = w.finish();
  // [start, end] of the box of this type between two offsets
  const find = (type, [from, to]) => {
    for (let at = from; at + 8 <= to; at += bytes.readUInt32BE(at)) {
      if (bytes.toString("latin1", at + 4, at + 8) === type) return [at + 8, at + bytes.readUInt32BE(at)];
    }
    return assert.fail(`no ${type} box`);
  };
  let box = [0, bytes.length];
  for (const type of ["moov", "trak", "mdia", "minf", "stbl"]) box = find(type, box);
  const entry = find("avc1", [find("stsd", box)[0] + 8, find("stsd", box)[1]]);
  const parts = [entry[0] + 78, entry[1]]; // the boxes of a video sample entry start after its 78 bytes of fields
  assert.ok(find("avcC", parts));
  const [from, to] = find("colr", parts);
  assert.equal(bytes.subarray(from, to).toString("hex"), "6e636c78" + "0001" + "000d" + "0001" + "00", "nclx: BT.709 primaries, sRGB, BT.709 matrix, limited range");
  const first = bytes.readUInt32BE(find("stco", box)[0] + 8);
  const mdat = find("mdat", [0, bytes.length]);
  assert.ok(first >= mdat[0] && first < mdat[1], "the first chunk is still inside mdat");
  assert.throws(() => tagColor(Buffer.from("not an mp4 at all, just text")), /moov 상자가 없음/);
});

/** An MP4 of this many frames, a bar moving over a grey that changes: no two of them look the same. */
async function movingMp4(frames) {
  const [width, height] = [64, 48];
  const w = await mp4Writer({ width, height, fps: 30 });
  for (let f = 0; f < frames; f++) {
    const px = new Uint8Array(width * height * 4).fill(40 + 3 * f);
    for (let y = 0; y < height; y++) px.fill(255, (y * width + f) * 4, (y * width + f + 8) * 4);
    w.add(px);
  }
  return w.finish().bytes;
}

/** Every box by type, those inside others too. Fails when the boxes in a box do not fill it to its last byte. */
function boxTree(bytes) {
  const inside = { moov: 8, trak: 8, mdia: 8, minf: 8, stbl: 8, stsd: 16, avc1: 86 };
  const found = {};
  const walk = (from, to, name) => {
    let at = from;
    while (at + 8 <= to) {
      const [size, type] = [bytes.readUInt32BE(at), bytes.toString("latin1", at + 4, at + 8)];
      assert.ok(size >= 8, `${type} in ${name}: size ${size}`);
      (found[type] ??= []).push({ at, body: at + 8, end: at + size });
      if (inside[type]) walk(at + inside[type], at + size, type);
      at += size;
    }
    assert.equal(at, to, `the boxes in ${name} end where it ends`);
  };
  walk(0, bytes.length, "the file");
  return found;
}

// Without stss every frame counts as one to start from: a player that jumps into the video lands on another frame.
test("the MP4 lists the frames a player can start from: exactly its IDR frames", async () => {
  const frames = 50;
  const bytes = await movingMp4(frames);
  const { stss, stsz, mdat, ...rest } = boxTree(bytes);
  assert.equal(stss?.length, 1, "one stss box");
  const u32s = (from, to) => Array.from({ length: (to - from) / 4 }, (_, i) => bytes.readUInt32BE(from + 4 * i));
  // the encoder writes the frames one after another, so the sizes alone say where each one is
  const sizes = u32s(stsz[0].body + 12, stsz[0].end);
  assert.equal(sizes.length, frames);
  let at = mdat[0].body;
  const idr = sizes.flatMap((size, i) => {
    const types = [];
    for (const end = at + size; at < end; at += 4 + bytes.readUInt32BE(at)) types.push(bytes[at + 4] & 31);
    return types.includes(5) ? [i + 1] : [];
  });
  assert.equal(at, mdat[0].end, "the frames fill mdat");
  assert.ok(idr.length > 1 && idr.length < frames, `some frames are IDR, not all: ${idr}`);
  const [count, ...numbers] = u32s(stss[0].body + 4, stss[0].end);
  assert.deepEqual(numbers, idr);
  assert.equal(count, idr.length);
  assert.equal(bytes.readUInt32BE(rest.stco[0].body + 8), mdat[0].body, "the first chunk is still where stco says");
  assert.equal(tagSync(bytes), bytes, "a file that has the list gets no second one");
});

test("an MP4 whose frames are all IDR needs no list, and one that cannot be read stops with the reason", async () => {
  assert.equal(boxTree(await movingMp4(1)).stss, undefined);
  const bytes = await movingMp4(30);
  const { stss, stsz, stsc, stco } = boxTree(bytes);
  const broken = (at, value) => {
    const copy = Buffer.from(bytes);
    copy.write("free", stss[0].at + 4, "latin1"); // as if the encoder's file, which has no stss
    copy.writeUInt32BE(value, at);
    return () => tagSync(copy);
  };
  assert.throws(broken(stsz[0].body + 8, 0xffffffff), /stsz 표가 상자보다 김/);
  assert.throws(broken(stsc[0].body + 12, 1), /stsc 와 stsz 의 프레임 수가 다름/);
  assert.throws(broken(stco[0].body + 8, bytes.length), /프레임 자료를 읽을 수 없음/);
  assert.throws(broken(stsz[0].at, 4), /상자 크기가 맞지 않음/);
});

const noFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0 ? false : "ffmpeg 없음: 상자는 앞의 시험이 봄";
test("a jump into the middle of the MP4 shows the frame that playing up to it shows", { skip: noFfmpeg }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "video-gen-"));
  try {
    const file = join(dir, "v.mp4");
    writeFileSync(file, await movingMp4(50));
    const frame = (before, after) => {
      const r = spawnSync("ffmpeg", ["-v", "error", ...before, "-i", file, ...after, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "yuv420p", "-"]);
      assert.equal(r.status, 0, String(r.stderr));
      assert.equal(r.stdout.length, (64 * 48 * 3) / 2, "one frame");
      return r.stdout;
    };
    for (const n of [10, 20, 33, 45]) {
      const jumped = frame(["-ss", String((n - 0.5) / 30)], []);
      assert.ok(jumped.equals(frame([], ["-vf", `select=eq(n\\,${n})`])), `frame ${n}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the CLI checks outputs before rendering and never replaces a file without --force", () => {
  const dir = mkdtempSync(join(tmpdir(), "video-gen-"));
  try {
    writeFileSync(join(dir, "s.json"), JSON.stringify({ fps: 12, scenes: [{ type: "title", duration: 0.5, title: "t" }] }));
    assert.match(run(["list"], dir).stdout, /motion-graphic-make/);
    assert.equal(run(["check", "--scene", "s.json"], dir).status, 0);
    const ok = run(["render", "--scene", "s.json", "--out", "v.mp4"], dir);
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /^OK 장면 1, 0\.5초/m);
    assert.equal(ok.stdout.trimEnd().split("\n").at(-1), '마지막 답에 적을 것: "프로그램이 센 프레임은 6/6 입니다. 영상을 재생기로 재생해 보지는 않았습니다." 재생기로 봤으면 둘째 문장 대신 본 것을 적습니다.');
    assert.equal(run(["render", "--scene", "s.json", "--out", "v.mp4"], dir).status, 2);
    assert.equal(run(["still", "--scene", "s.json", "--at", "0.2", "--out", "missing/x.png"], dir).status, 2);
    assert.equal(run(["render", "--scene", "s.json", "--out", "v.mov"], dir).status, 2);
    assert.equal(run(["render", "--scene", "s.json", "--out", "w.mp4", "--quality", "5"], dir).status, 2);
    assert.deepEqual(readdirSync(dir).sort(), ["s.json", "v.mp4"]);
    const st = run(["still", "--scene", "s.json", "--at", "0.2", "--out", "f.png"], dir);
    assert.match(st.stdout, /^FRAME 2 [^\n]*\n$/m);
    writeFileSync(join(dir, "k.json"), JSON.stringify({ fps: 12, scenes: [{ type: "kinetic", duration: 1, lines: ["재고를", "검사합니다"] }, { type: "title", duration: 1, title: "t" }] }));
    const still = (at, out) => run(["still", "--scene", "k.json", "--at", at, "--out", out], dir).stdout;
    assert.match(still("0.6", "k1.png"), /^FRAME 7 [^\n]*\n강조색: kinetic 은 마지막 글자 "다" 를 늘 강조색으로 그림\. 아직 들어오는 중이라는 뜻이 아님\. [^\n]*still 둘을 견줘서만 말함\n$/m);
    assert.doesNotMatch(still("1.5", "k2.png"), /강조색/, "another kind of scene");
    assert.equal(run(["still", "--scene", "s.json", "--at", "9", "--out", "g.png"], dir).status, 2, "past the end");
    if (process.platform !== "win32") {
      symlinkSync(join(HERE, ".."), join(dir, "link"));
      const viaLink = spawnSync(process.execPath, [join(dir, "link", "scripts", "video-gen.mjs"), "list"], { encoding: "utf8" });
      assert.match(viaLink.stdout, /motion-graphic-make/, "a linked path runs the CLI");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a scene file or deck that is not UTF-8 stops with one line naming the file; a UTF-8 BOM is fine", () => {
  const dir = mkdtempSync(join(tmpdir(), "video-gen-"));
  try {
    // "한글" in cp949 (Korean Windows' code page) is C7 D1 B1 DB; a DRM-encrypted file is bytes that are not text.
    const cp949 = Buffer.from([0xc7, 0xd1, 0xb1, 0xdb]);
    const inJson = (before, after) => Buffer.concat([Buffer.from(before), cp949, Buffer.from(after)]);
    writeFileSync(join(dir, "cp949.json"), inJson('{"fps":12,"scenes":[{"type":"title","duration":0.5,"title":"', '"}]}'));
    writeFileSync(join(dir, "drm.json"), Buffer.from([0x00, 0x9c, 0xff, 0xfe, 0x80, 0xc3, 0x28, 0xa0]));
    writeFileSync(join(dir, "deck949.json"), inJson('{"title":"', '","slides":[{"type":"title","title":"t"}]}'));
    writeFileSync(join(dir, "bom.json"), `\uFEFF${JSON.stringify({ fps: 12, scenes: [{ type: "title", duration: 0.5, title: "한글" }] })}`);
    const refused = (r, file) => {
      assert.equal(r.status, 2, `${file}: ${r.stdout}${r.stderr}`);
      assert.equal(r.stderr.trim().split("\n").length, 1, r.stderr);
      assert.ok(r.stderr.includes(file) && r.stderr.includes("UTF-8"), r.stderr);
    };
    for (const file of ["cp949.json", "drm.json"]) {
      refused(run(["check", "--scene", file], dir), file);
      refused(run(["still", "--scene", file, "--at", "0.2", "--out", "x.png"], dir), file);
    }
    refused(run(["from-deck", "--deck", "deck949.json"], dir), "deck949.json");
    assert.ok(!readdirSync(dir).includes("x.png"), "nothing is drawn from a file that is not UTF-8");
    const bom = run(["check", "--scene", "bom.json"], dir);
    assert.equal(bom.status, 0, bom.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
