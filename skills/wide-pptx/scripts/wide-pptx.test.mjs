// Run: node --test skills/wide-pptx/scripts/wide-pptx.test.mjs
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { toHtml } from "./wp-html.mjs";
import { bulletsHeight, cleanText, imageSize, openSpots, readDeck } from "./wp-model.mjs";
import { patchChart, patchTable, patchTheme, pptxgen, toPptx } from "./wp-pptx.mjs";
import { tickLabels } from "./wp-svg.mjs";
import { niceAxis, valueLabels } from "./wp-values.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "wide-pptx.mjs");
const example = () => JSON.parse(readFileSync(join(HERE, "..", "assets", "example.json"), "utf8"));
// 1x1 PNG (red) and 2x1 GIF.
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000" + "1f15c4890000000d49444154789c63f8cfc0f01f0005000201" + "e5274dc40000000049454e44ae426082", "hex");
const GIF = Buffer.from("474946383961020001008000000000ffffff21f90401000000002c00000000020001000002024c01003b", "hex");

const run = (args, cwd) => spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8", timeout: 60000 });

test("the vendored bundle is the recorded PptxGenJS 4.0.1 file and loads in its own context", () => {
  const keys = () => [Uint8Array, Uint8Array.prototype, ArrayBuffer, ArrayBuffer.prototype, Promise, Promise.prototype, Array.prototype, Object.prototype]
    .map((o) => Reflect.ownKeys(o).map(String).sort().join(","));
  const before = keys();
  const sha = createHash("sha256").update(readFileSync(join(HERE, "..", "vendor", "pptxgen.bundle.js"))).digest("hex");
  assert.equal(sha, "4fb9eac5cfefb213e2d8743c2b7151025f31bfb3f834c73c12062916daa0f3f8");
  const { PptxGenJS, JSZip } = pptxgen();
  assert.equal(typeof PptxGenJS, "function");
  assert.equal(typeof JSZip, "function");
  assert.equal(typeof globalThis.PptxGenJS, "undefined", "nothing leaks into this process's globals");
  assert.deepEqual(keys(), before, "the bundle's polyfills patch its own built-ins, not this process's");
});

test("the example deck checks clean", () => {
  const { errors, warnings, model } = readDeck(example(), HERE);
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
  assert.deepEqual(model.slides.map((s) => s.type), ["title", "section", "bullets", "two", "table", "chart", "quote", "closing"]);
  assert.deepEqual(model.slides[2].bullets[1], { text: "계열사 지표는 따로 받아 엑셀로 합침", level: 2 });
});

test("deck errors and overflow warnings", () => {
  const bad = { title: "t", theme: { primary: "red", nope: "FFFFFF" }, slides: [
    { type: "poster", title: "x" },
    { type: "bullets" },
    { type: "chart", title: "c", chart: { kind: "pie", labels: ["a", "b"], series: [{ name: "s", values: [1, -2] }] } },
    { type: "chart", title: "c", chart: { kind: "bar", labels: ["a"], series: [{ name: "s", values: ["x"] }] } },
    { type: "image", title: "i", image: "https://example.com/a.png" },
    { type: "table", title: "t" },
  ] };
  const all = readDeck(bad, HERE).errors.join("\n");
  for (const want of ["theme.primary", "theme.nope", "type 은", "title 이 없음", "pie 는", "숫자만", "URL", "표에 칸이 없음"]) {
    assert.ok(all.includes(want), `missing: ${want}\n${all}`);
  }
  const long = { title: "t", slides: [{ type: "bullets", title: "가".repeat(32), bullets: Array(12).fill("가".repeat(50)) }] };
  const r = readDeck(long, HERE);
  assert.equal(r.errors.length, 0);
  assert.equal(r.warnings.length, 2, r.warnings.join("\n"));
  assert.ok(bulletsHeight([{ text: "가".repeat(50), level: 1 }], 11.73) > bulletsHeight([{ text: "가".repeat(10), level: 1 }], 11.73), "a long Hangul line wraps");
  const types = readDeck({ title: { x: 1 }, slides: [{ type: "bullets", title: "t", notes: ["a"], bullets: [null, 5] }] }, HERE).errors.join("\n");
  for (const want of ["title: 글이어야 함", "notes: 글이어야 함", "bullets[0]: 글이어야 함"]) assert.ok(types.includes(want), `missing: ${want}\n${types}`);
  assert.deepEqual(readDeck([], HERE).errors, ["deck 은 JSON 객체여야 함"]);
});

test("chart values must be numbers; pie needs a positive total; several series need distinct names", () => {
  const chart = (c) => readDeck({ title: "t", slides: [{ type: "chart", title: "c", chart: c }] }, HERE).errors.join("\n");
  assert.match(chart({ labels: ["a", "b"], series: [{ name: "s", values: [null, ""] }] }), /숫자만/);
  assert.match(chart({ labels: ["a", "b"], series: [{ name: "s", values: [true, [5]] }] }), /숫자만/);
  assert.match(chart({ kind: "pie", labels: ["a", "b"], series: [{ name: "s", values: [0, 0] }] }), /모두 0/);
  assert.match(chart({ labels: ["a"], series: [{ name: "x", values: [1] }, { name: "x", values: [2] }] }), /서로 달라야/);
  assert.equal(chart({ labels: ["a"], series: [{ name: "", values: [1] }] }), "", "one series may be unnamed");
});

// The words a deck used in a measured session for a target nobody had set yet; the report then said nothing was left.
const UNSET = { title: "4분기 실적", footer: "담당 TBD", slides: [
  { type: "title", title: "4분기 실적" },
  { type: "table", title: "지역별 실적", header: ["지역", "목표"], rows: [["서울", "6.1"], ["부산", "미정"]],
    caption: "다음 분기 목표는 2027년 1월 8일 본부 회의에서 확정 예정",
    notes: "서울 6.1억 원입니다. 다음 분기 목표는 아직 정해지지 않았으며 회의에서 확정할 예정입니다. 끝." },
  { type: "two", title: "비교", left: { heading: "[확인 필요]", bullets: ["가"] }, right: { heading: "나", bullets: ["추후 결정"] } },
] };

test("openSpots: each place that says a value is not set yet, with its slide and the sentence", () => {
  assert.deepEqual(openSpots(readDeck(UNSET, HERE).model), [
    '덱 공통 바닥글: "담당 TBD"',
    '슬라이드 2 표 2행 2열: "미정"',
    '슬라이드 2 설명: "다음 분기 목표는 2027년 1월 8일 본부 회의에서 확정 예정"',
    '슬라이드 2 발표자 노트: "다음 분기 목표는 아직 정해지지 않았으며 회의에서 확정할 예정입니다."',
    '슬라이드 3 왼쪽 소제목: "[확인 필요]"',
    '슬라이드 3 오른쪽 글머리 1: "추후 결정"',
  ]);
  const words = (w) => openSpots(readDeck({ title: "t", slides: [{ type: "bullets", title: "b", bullets: [w] }] }, HERE).model).length;
  for (const w of ["목표: 아직 정하지 않음", "1월에 정할 예정", "담당자 미확정", "값은 to be decided", "단가 결정되지 않음", "입력 필요"]) assert.equal(words(w), 1, w);
  for (const w of ["미정산 3건", "폴더를 지정하지 않음", "요건 확정일 1월 5일", "1월 배포 예정", "8월 7일까지 확정되지 않으면 뺌", "TBDX-100"]) assert.equal(words(w), 0, w);
});

test("check and build print the places to fill with the deck's path, or say the word search found none", () => {
  const dir = mkdtempSync(join(tmpdir(), "wide-pptx-"));
  try {
    writeFileSync(join(dir, "u.json"), JSON.stringify(UNSET));
    writeFileSync(join(dir, "ok.json"), JSON.stringify({ title: "t", slides: [{ type: "title", title: "t" }] }));
    for (const cmd of [["check"], ["build", "--out", "u.html"]]) {
      const r = run([cmd[0], "--deck", "u.json", ...cmd.slice(1)], dir);
      assert.equal(r.status, 0, r.stderr);
      const lines = r.stdout.split("\n").filter((l) => l.startsWith("채울 자리 후보: "));
      assert.equal(lines.length, 6, r.stdout);
      assert.match(lines[2], /^채울 자리 후보: 슬라이드 2 설명: "다음 분기 목표는 [^"]*확정 예정" \(고칠 파일: .*u\.json\)$/);
    }
    const none = run(["check", "--deck", "ok.json"], dir).stdout;
    assert.match(none, /^채울 자리 후보: 낱말로 찾은 것은 없음\([^\n]*빈 자리가 없다는 증명은 아님\)$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("control characters are cleaned: U+000B becomes a line break, the rest are dropped", () => {
  assert.equal(cleanText("a\u{B}b\u{1}c\u{FFFE}d\u{D800}e😀"), "a\nbcde😀");
});

test("images: type from the first bytes, size from the header, relative to the deck folder", () => {
  const dir = mkdtempSync(join(tmpdir(), "wide-pptx-"));
  try {
    writeFileSync(join(dir, "a.png"), PNG);
    writeFileSync(join(dir, "b.jpg"), GIF);
    writeFileSync(join(dir, "c.png"), "not an image");
    const deck = { title: "t", slides: [{ type: "image", title: "a", image: "a.png" }, { type: "image", title: "b", image: "b.jpg" }] };
    const { model } = readDeck(deck, dir);
    assert.equal(model.slides[0].image.mime, "image/png");
    assert.deepEqual(model.slides[0].image.size, { w: 1, h: 1 });
    assert.equal(model.slides[1].image.mime, "image/gif", "a GIF named .jpg is a GIF");
    assert.deepEqual(imageSize(GIF, "image/gif"), { w: 2, h: 1 });
    const bad = readDeck({ title: "t", slides: [{ type: "image", title: "c", image: "c.png" }] }, dir);
    assert.match(bad.errors.join(), /PNG, JPEG, GIF 가 아님/);
    for (const p of ["C:\\pics\\a.png", "D:/pics/a.png"]) {
      const e = readDeck({ title: "t", slides: [{ type: "image", title: "w", image: p }] }, dir).errors.join();
      assert.ok(!/URL/.test(e), `a Windows path is a path: ${e}`);
    }
    const folder = readDeck({ title: "t", slides: [{ type: "image", title: "d", image: "." }] }, dir).errors.join();
    assert.match(folder, /보통 파일이 아님/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("theme and chart fonts: Latin Noto Sans, Hangul Noto Sans KR", () => {
  const theme = '<a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/><a:font script="Hang" typeface="맑은 고딕"/>';
  assert.equal(patchTheme(theme), '<a:latin typeface="Noto Sans"/><a:ea typeface="Noto Sans KR"/><a:cs typeface=""/><a:font script="Hang" typeface="Noto Sans KR"/>');
  assert.equal(patchChart('<a:latin typeface="Arial"/>'), '<a:latin typeface="Noto Sans"/><a:ea typeface="Noto Sans KR"/>');
  assert.equal(patchChart('<a:latin typeface="Arial"/><a:ea typeface="X"/>'), '<a:latin typeface="Arial"/><a:ea typeface="X"/>', "an existing ea is kept");
  assert.equal(patchTable('<table id="1" ref="A1:C6\'" totalsRowShown="0">'), '<table id="1" ref="A1:C6" totalsRowShown="0">');
});

test("the PPTX is 16:9 wide with one slide per deck slide, notes, a chart and patched fonts", async () => {
  const { JSZip } = pptxgen();
  const zip = await JSZip.loadAsync(await toPptx(readDeck(example(), HERE).model));
  const names = Object.keys(zip.files);
  assert.equal(names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).length, 8);
  assert.equal(names.filter((n) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(n)).length, 8);
  const pres = await zip.file("ppt/presentation.xml").async("string");
  assert.match(pres, /<p:sldSz cx="12192000" cy="6858000"/);
  const theme = await zip.file("ppt/theme/theme1.xml").async("string");
  assert.ok(theme.includes('<a:font script="Hang" typeface="Noto Sans KR"/>') && !theme.includes("맑은 고딕"));
  const chart = await zip.file("ppt/charts/chart1.xml").async("string");
  assert.ok(!chart.includes("Arial") && chart.includes('<a:ea typeface="Noto Sans KR"/>'));
  const notes = await zip.file("ppt/notesSlides/notesSlide1.xml").async("string");
  assert.ok(notes.includes("오늘 결정할 것은"));
  const slide3 = await zip.file("ppt/slides/slide3.xml").async("string");
  assert.ok(!/typeface=/.test(slide3), "slide text takes the theme fonts");
  assert.ok(slide3.includes(' lang="ko-KR"') && !slide3.includes(' lang="en-US"'), "runs are Korean (altLang en-US is fine)");
  const embedded = names.find((n) => /^ppt\/embeddings\/.+\.xlsx$/.test(n));
  const inner = await JSZip.loadAsync(await zip.file(embedded).async("uint8array"));
  const table = await inner.file("xl/tables/table1.xml").async("string");
  assert.ok(!/ref="[^"]*'"/.test(table), "no stray quote in the chart data table range");
});

test("PPTX text: control characters never reach the XML, a line break stays inside its bullet, images get alt text", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wide-pptx-"));
  try {
    writeFileSync(join(dir, "a.png"), PNG);
    const deck = { title: "t\u{B}x\u{1}", footer: "f\u{5}", slides: [
      { type: "bullets", title: "b", bullets: ["줄 하나\n줄 둘", "셋"], notes: "n\u{B}m" },
      { type: "chart", title: "c", chart: { kind: "pie", labels: Array.from({ length: 10 }, (_, i) => `항목${i}`), series: [{ name: "s", values: Array(10).fill(1) }] } },
      { type: "image", title: "그림", image: "a.png", caption: "설명" },
    ] };
    const { JSZip } = pptxgen();
    const zip = await JSZip.loadAsync(await toPptx(readDeck(deck, dir).model));
    for (const n of Object.keys(zip.files).filter((x) => /\.(xml|rels)$/.test(x))) {
      assert.ok(!/[\u{0}-\u{8}\u{B}\u{C}\u{E}-\u{1F}]/u.test(await zip.file(n).async("string")), `control character in ${n}`);
    }
    const s1 = await zip.file("ppt/slides/slide1.xml").async("string");
    assert.equal((s1.match(/<a:buChar/g) || []).length, 2, "two bullets, not three");
    assert.ok(s1.includes("<a:br/>"));
    const chart = await zip.file("ppt/charts/chart2.xml")?.async("string") ?? await zip.file(Object.keys(zip.files).find((n) => /^ppt\/charts\/chart\d+\.xml$/.test(n))).async("string");
    const colours = [...chart.matchAll(/<c:dPt>[\s\S]*?<a:srgbClr val="([0-9A-F]{6})"/g)].map((m) => m[1]);
    assert.equal(colours[8], "2E86C1", "the 9th slice takes the palette's 1st colour again, not a random one");
    const s3 = await zip.file("ppt/slides/slide3.xml").async("string");
    assert.match(s3, /descr="설명"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the HTML deck is one offline file with its own script, escaped text and 16:9 print pages", () => {
  const deck = example();
  deck.slides[2].bullets[0] = "<img src=x onerror=alert(1)>";
  deck.slides[2].notes = '"</section><script>';
  const html = toHtml(readDeck(deck, HERE).model);
  assert.ok(!/https?:\/\/|<link|@import|url\(|src="(?!data:)/i.test(html), "nothing is loaded from outside");
  assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"));
  assert.ok(html.includes('data-notes="&quot;&lt;/section&gt;&lt;script&gt;"'));
  assert.equal((html.match(/<script>/g) || []).length, 1, "only the deck's own script");
  assert.equal((html.match(/<section class="slide/g) || []).length, 8);
  assert.match(html, /@page\{size:13\.333in 7\.5in;margin:0\}/);
  assert.match(html, /font-family:"Noto Sans","Noto Sans KR",sans-serif/);
  assert.match(html, /<svg viewBox="0 0 1126 446"/);
  assert.match(html, /<table class="t"><thead>/, "the header row is not counted in the stripes");
});

test("chart axes are round numbers that cover the values", () => {
  assert.deepEqual(niceAxis([6, 4, 9]), [0, 10, 2]);
  assert.deepEqual(niceAxis([-3, 7]), [-4, 8, 2]);
  assert.deepEqual(niceAxis([0, 0]), [0, 1, 0.2]);
  assert.deepEqual(niceAxis([1234, 5678]), [0, 6000, 2000]);
  assert.deepEqual(tickLabels(niceAxis([1.2, 0.5])).map((x) => x.text), ["0.00", "0.25", "0.50", "0.75", "1.00", "1.25"]);
  assert.deepEqual(tickLabels(niceAxis([0.02, 0.1])).map((x) => x.text), ["0.00", "0.02", "0.04", "0.06", "0.08", "0.10"]);
  assert.deepEqual(tickLabels([0, 6000, 2000]).map((x) => x.text), ["0", "2,000", "4,000", "6,000"]);
});

const chartDeck = (...charts) => ({ title: "t", slides: charts.map((chart) => ({ type: "chart", title: "c", chart })) });
const series = (...values) => values.map((v, i) => ({ name: `s${i}`, values: v }));
const months = Array.from({ length: 12 }, (_, i) => `${i + 1}월`);
const SALES = { kind: "bar", labels: ["서울", "부산", "대전"], series: series([6.1, 3.5, 2.8]) };
const SIGNED = { kind: "bar", labels: ["a", "b"], series: series([-3, 7], [2, 1200]) };
const TWO = { kind: "line", labels: ["a", "b", "c"], series: series([10, 12, 15], [10.5, 11.5, 2]) };
const PIE = { kind: "pie", labels: ["a", "b"], series: series([3, 1]) };

test("bar and line charts show every value, decimals kept, in the HTML", () => {
  const texts = (c) => [...toHtml(readDeck(chartDeck(c), HERE).model).matchAll(/<text class="v" x="([\d.]+)" y="([\d.]+)"[^>]*>([^<]+)<\/text>/g)].map((m) => ({ y: Number(m[2]), v: m[3] }));
  assert.deepEqual(texts(SALES).map((t) => t.v), ["6.1", "3.5", "2.8"]);
  assert.deepEqual(texts(SIGNED).map((t) => t.v), ["-3", "7", "2", "1,200"]);
  const zero = texts({ ...SALES, series: series([0, 5, -5]) });
  assert.ok(zero[2].y > zero[0].y + 5, "a negative value is under its bar");
  assert.deepEqual(texts(TWO).map((t) => t.v), ["10.0", "12.0", "15.0", "10.5", "11.5", "2.0"]);
  assert.deepEqual(texts(PIE), [], "a pie keeps its percentages alone");
});

test("the values of the PPTX charts: shown, dark, with their decimals, under a negative bar and under the lower of two near points", async () => {
  const { JSZip } = pptxgen();
  const zip = await JSZip.loadAsync(await toPptx(readDeck(chartDeck(SALES, TWO, PIE), HERE).model));
  const charts = await Promise.all(Object.keys(zip.files).filter((n) => /^ppt\/charts\/chart\d+\.xml$/.test(n))
    .sort((a, b) => /\d+/.exec(a)[0] - /\d+/.exec(b)[0]).map((n) => zip.file(n).async("string")));
  const labels = (xml) => /<c:ser>[\s\S]*?<c:dLbls>([\s\S]*?)<\/c:dLbls>/.exec(xml)[1];
  const bar = labels(charts[0]);
  assert.match(bar, /formatCode="#,##0\.0"[\s\S]*srgbClr val="1B2631"[\s\S]*<c:dLblPos val="outEnd"\/><c:showLegendKey val="0"\/><c:showVal val="1"\/>/);
  const html = toHtml(readDeck(chartDeck(SALES), HERE).model);
  const grid = /<c:majorGridlines>[\s\S]*?srgbClr val="([0-9A-F]{6})"/.exec(charts[0])[1];
  assert.equal(grid, "D5D8DC", "light, so a value over a grid line can be read");
  assert.deepEqual([...new Set([...html.matchAll(/<line [^>]*stroke="#([0-9A-F]{6})"/g)].map((m) => m[1]))], [grid], "the same colour in the HTML");
  const sides = [...charts[1].matchAll(/<c:ser>[\s\S]*?<\/c:ser>/g)].map(([s]) => [...s.matchAll(/<c:dLbl><c:idx val="(\d)"\/>([\s\S]*?)<\/c:dLbl>/g)]);
  assert.deepEqual(sides.map((s) => s.map((m) => m[1])), [["0"], ["1"]], "the lower of the two at a and at b; at c they are far apart");
  assert.match(sides[0][0][2], /^\s*<c:numFmt [\s\S]*<\/c:txPr>\s*<c:dLblPos val="b"\/><c:showLegendKey val="0"\/>[\s\S]*<c:showBubbleSize val="0"\/>\s*$/, "a label of its own keeps the format and the schema's order");
  assert.ok(!/<c:showVal val="1"/.test(charts[2]) && charts[2].includes('<c:showPercent val="1"/>') && !/dLblPos val="(outEnd|t|b)"/.test(charts[2]), "the pie is as before");
});

test("values that would overlap are left out in both outputs, with a warning", async () => {
  const pick = (c) => { const v = valueLabels(c); return v && [v.pt, v.format]; };
  assert.deepEqual(pick(SALES), [12, "#,##0.0"]);
  const near = months.map((_, i) => 10.5 + i / 2);
  assert.deepEqual(pick({ kind: "bar", labels: months, series: series(near, near) }), [10, "#,##0.0"], "12 months of two series still fit, smaller");
  assert.deepEqual(pick({ kind: "line", labels: months, series: series(near, near) }), [12, "#,##0.0"], "one above, one below");
  assert.deepEqual(pick({ ...SALES, series: series([0.1 + 0.2, 1e-3, 5]) }), [12, "#,##0.000"], "the noise of 0.30000000000000004 is not shown");
  const many = { kind: "bar", labels: months, series: series(near, near, near) };
  const crowd = { kind: "line", labels: ["a", "b"], series: series([5, 6], [5.1, 6.1], [5.2, 20]) };
  const floor = { kind: "line", labels: ["a", "b"], series: series([0, 9], [0, 4]) };
  for (const c of [many, crowd, floor]) {
    assert.equal(valueLabels(c), null);
    const { errors, warnings, model } = readDeck(chartDeck(c), HERE);
    assert.deepEqual([errors, warnings.length], [[], 1]);
    assert.match(warnings[0], /^slides\[0\]: 차트 값이 많거나 가까워 겹치므로 값 글자를 넣지 않음/);
    assert.ok(!toHtml(model).includes('class="v"'));
  }
  assert.deepEqual(readDeck(chartDeck(SALES, TWO, PIE), HERE).warnings, []);
  const { JSZip } = pptxgen();
  const zip = await JSZip.loadAsync(await toPptx(readDeck(chartDeck(many), HERE).model));
  assert.ok(!/<c:showVal val="1"/.test(await zip.file(Object.keys(zip.files).find((n) => /^ppt\/charts\/chart\d+\.xml$/.test(n))).async("string")));
});

test("the CLI builds both files, refuses an existing one without --force and leaves no temporary file", () => {
  const dir = mkdtempSync(join(tmpdir(), "wide-pptx-"));
  try {
    writeFileSync(join(dir, "deck.json"), run(["example"], dir).stdout);
    const ok = run(["build", "--deck", "deck.json", "--out", "d.pptx", "--out", "d.html"], dir);
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /OK 슬라이드 8, 표 1, 차트 1, 이미지 0, 노트 2/);
    const again = run(["build", "--deck", "deck.json", "--out", "new.html", "--out", "d.pptx"], dir);
    assert.equal(again.status, 2);
    assert.ok(!readdirSync(dir).includes("new.html"), "nothing is written when one output is refused");
    assert.equal(run(["build", "--deck", "deck.json", "--out", "d.pptx", "--force"], dir).status, 0);
    assert.deepEqual(readdirSync(dir).sort(), ["d.html", "d.pptx", "deck.json"]);
    assert.equal(run(["build", "--deck", "deck.json", "--out", "d.pdf"], dir).status, 2);
    const noDir = run(["build", "--deck", "deck.json", "--out", "ok.html", "--out", "missing/x.pptx"], dir);
    assert.equal(noDir.status, 2);
    assert.ok(!readdirSync(dir).includes("ok.html"), "a missing folder is found before anything is written");
    writeFileSync(join(dir, "bad.json"), JSON.stringify({ title: "t", slides: [{ type: "bullets" }] }));
    assert.equal(run(["check", "--deck", "bad.json"], dir).status, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// cp949 (Korean Windows' code page) and a DRM-encrypted file are not UTF-8: read as UTF-8 they would put U+FFFD in
// the outputs. "한글" in cp949 is C7 D1 B1 DB.
const CP949 = Buffer.from([0xc7, 0xd1, 0xb1, 0xdb]);
const NOT_TEXT = Buffer.from([0x00, 0x9c, 0xff, 0xfe, 0x80, 0xc3, 0x28, 0xa0]);

test("a deck that is not UTF-8 stops with one line naming the file; a UTF-8 BOM is fine", () => {
  const dir = mkdtempSync(join(tmpdir(), "wide-pptx-"));
  try {
    writeFileSync(join(dir, "cp949.json"), Buffer.concat([Buffer.from('{"title":"'), CP949, Buffer.from('","slides":[{"type":"title","title":"t"}]}')]));
    writeFileSync(join(dir, "drm.json"), NOT_TEXT);
    writeFileSync(join(dir, "bom.json"), `\uFEFF${JSON.stringify({ title: "한글", slides: [{ type: "title", title: "한글" }] })}`);
    for (const deck of ["cp949.json", "drm.json"]) {
      for (const cmd of [["check"], ["build", "--out", "x.html", "--out", "x.pptx"]]) {
        const r = run([cmd[0], "--deck", deck, ...cmd.slice(1)], dir);
        assert.equal(r.status, 2, `${deck} ${cmd[0]}: ${r.stdout}${r.stderr}`);
        assert.equal(r.stderr.trim().split("\n").length, 1, r.stderr);
        assert.ok(r.stderr.includes(deck) && r.stderr.includes("UTF-8"), r.stderr);
      }
    }
    assert.ok(!readdirSync(dir).some((f) => f.startsWith("x.")), "nothing is written for a deck that is not UTF-8");
    const bom = run(["build", "--deck", "bom.json", "--out", "b.html"], dir);
    assert.equal(bom.status, 0, bom.stderr);
    const html = readFileSync(join(dir, "b.html"), "utf8");
    assert.ok(html.includes("한글") && !html.includes("\uFFFD"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
