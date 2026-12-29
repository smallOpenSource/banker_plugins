// SKILL.md 의 두 산출물을 실제로 만든다: build_pptx_template.py 로 PPTX, PlantUML 명령으로 PNG.
// PPTX 는 python-pptx 가 아니라 표준 라이브러리로 읽는다. 배포에는 들지 않는다(package.json 의 !**/*.test.mjs).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findPython, needPython } from "../../scripts/test-fixtures/find-python.mjs";
import { decodePng } from "../presentation-graphic-gen/scripts/png.mjs";
import { pptxgen } from "../presentation-graphic-gen/scripts/vendor.mjs";
import { fontsOf, main } from "./check-hangul.mjs";
import { main as render, placesToLook } from "./render-pptx.mjs";

const HERE = dirname(fileURLToPath(import.meta.url)), TEMPLATE = join(HERE, "build_pptx_template.py");
const python = findPython("import pptx", "python-pptx");
// docs-setup 이 두는 자리. 다른 자리면 BANKER_PLANTUML_JAR 로 준다.
const JAR = process.env.BANKER_PLANTUML_JAR || join(homedir(), "bin", "plantuml.jar");

const READ = String.raw`
import json, sys, zipfile
import xml.etree.ElementTree as ET
A = '{http://schemas.openxmlformats.org/drawingml/2006/main}'
P = '{http://schemas.openxmlformats.org/presentationml/2006/main}'
z = zipfile.ZipFile(sys.argv[1])
assert z.testzip() is None
size = ET.fromstring(z.read('ppt/presentation.xml')).find(P + 'sldSz')
tree = ET.fromstring(z.read('ppt/slides/slide1.xml')).find(P + 'cSld/' + P + 'spTree')
def box(e):
    x = e.find(P + 'spPr/' + A + 'xfrm')
    o, s, on = x.find(A + 'off'), x.find(A + 'ext'), lambda k: x.get(k) == '1'
    l, t, w, h = int(o.get('x')), int(o.get('y')), int(s.get('cx')), int(s.get('cy'))
    return {'box': [l, t, w, h], 'from': [l + w * on('flipH'), t + h * on('flipV')], 'to': [l + w * (not on('flipH')), t + h * (not on('flipV'))]}
def shape(e):
    faces = sorted({r.find(A + 'rPr/' + A + k).get('typeface') for r in e.iter(A + 'r') for k in ('latin', 'ea', 'cs')})
    return dict(box(e), geom=e.find(P + 'spPr/' + A + 'prstGeom').get('prst'), faces=faces,
        text=[''.join(t.text for t in p.iter(A + 't')) for p in e.iter(A + 'p')],
        fill=[c.get('val') for c in e.findall(P + 'spPr/' + A + 'solidFill/' + A + 'srgbClr')])
print(json.dumps({'size': [int(size.get('cx')), int(size.get('cy'))], 'slides': sum(n.startswith('ppt/slides/slide') for n in z.namelist()),
    'shapes': [shape(e) for e in tree.findall(P + 'sp')],
    'arrows': [dict(box(e), line=[c.tag.split('}')[1] for c in e.find(P + 'spPr/' + A + 'ln')], head=e.find(P + 'spPr/' + A + 'ln/' + A + 'tailEnd').get('type')) for e in tree.findall(P + 'cxnSp')]}))
`;

let dir;
before(() => { dir = mkdtempSync(join(tmpdir(), "arch-diagram-")); });
after(() => rmSync(dir, { recursive: true, force: true }));

/** 빌더 사본을 새 폴더에서 돌리고 만든 PPTX 를 읽은 결과. */
function build(name, source, out) {
  const cwd = join(dir, name);
  mkdirSync(cwd);
  writeFileSync(join(cwd, "build.py"), source);
  const py = (args) => spawnSync(python.bin, ["-B", ...args], { cwd, encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" }, windowsHide: true });
  const r = py(["build.py"]);
  assert.equal(r.status, 0, r.stderr);
  const read = py(["-c", READ, out]);
  assert.equal(read.status, 0, read.stderr);
  return JSON.parse(read.stdout);
}

const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 2); // EMU 반올림
/** 화살표가 부모의 오른쪽 가운데에서 자식의 왼쪽 가운데로 가는지. */
function joins(arrow, a, b) {
  const [ax, ay, aw, ah] = a.box, [bx, by, , bh] = b.box;
  return near(arrow.from, [ax + aw, ay + ah / 2]) && near(arrow.to, [bx, by + bh / 2]);
}
const inside = ([x, y, w, h], [W, H]) => x >= 0 && y >= 0 && x + w <= W && y + h <= H;

test("build_pptx_template.py: 받은 그대로 돌리면 output/architecture/diagram.pptx 한 장을 만든다", (t) => {
  if (!needPython(t, python)) return;
  const d = build("그대로", readFileSync(TEMPLATE, "utf8"), "output/architecture/diagram.pptx");
  assert.deepEqual([d.slides, d.shapes.length, d.arrows.length], [1, 4, 2]);
  assert.ok([...d.shapes, ...d.arrows].every((s) => inside(s.box, d.size)));
});

test("build_pptx_template.py: 한글 노드 넷의 모양, 색, 글꼴 세 자리, 화살표가 정한 값대로 들어간다", (t) => {
  if (!needPython(t, python)) return;
  const source = readFileSync(TEMPLATE, "utf8")
    .replace(/^OUT = .*$/m, 'OUT = "구성도.pptx"').replace(/^TITLE = .*$/m, 'TITLE = "표본 구성도"')
    .replace(/^NODES = \{[\s\S]*?^\}$/m, `NODES = {
    "FE": ("프론트엔드", ":8080", 0.4, 2.9, 2.1, 0.85, "E1F5FF", "rrect"),
    "DB": ("데이터베이스", ":5432", 6.0, 1.0, 2.1, 0.85, "E8F5E9", "db"),
    "HW": ("GPU 서버", "", 6.0, 3.0, 2.1, 0.85, "EEEEEE", "cube"),
    "EX": ("외부 플랫폼", "", 6.0, 5.5, 2.1, 1.2, "FFE0B2", "cloud"),
}`).replace(/^EDGES = .*$/m, 'EDGES = [("FE", "DB"), ("FE", "HW"), ("FE", "EX")]');
  const d = build("한글", source, "구성도.pptx"), [title, ...nodes] = d.shapes;
  assert.deepEqual(title.text, ["표본 구성도"]);
  assert.deepEqual(nodes.map((n) => [n.geom, n.fill[0], n.text]), [["roundRect", "E1F5FF", ["프론트엔드", ":8080"]], ["can", "E8F5E9", ["데이터베이스", ":5432"]],
    ["cube", "EEEEEE", ["GPU 서버"]], ["cloud", "FFE0B2", ["외부 플랫폼"]]]);
  assert.deepEqual(d.shapes.map((s) => s.faces), d.shapes.map(() => ["맑은 고딕"]));
  assert.equal(d.arrows.length, 3);
  d.arrows.forEach((a, i) => {
    assert.ok(joins(a, nodes[0], nodes[i + 1]), `화살표 ${i}: ${JSON.stringify(a)}`);
    assert.deepEqual(a.line, ["solidFill", "tailEnd"], "OOXML 이 정한 순서");
    assert.equal(a.head, "triangle", "자식 쪽 화살촉");
  });
});

test("check-hangul.mjs: .puml 이 쓰는 글꼴을 모으고, 전체 글꼴을 정하지 않았으면 기본 글꼴도 본다", () => {
  assert.deepEqual(fontsOf('rectangle "주문" as A'), [""]);
  assert.deepEqual(fontsOf('skinparam defaultFontName "Noto Sans CJK KR"\r\nrectangle "주문"'), ["Noto Sans CJK KR"]);
  assert.deepEqual(fontsOf('skinparam rectangleFontName 맑은 고딕\nskinparam database {\n  FontName "Dotum"\n}\nnote "<font:Batang>글</font>"'), ["", "맑은 고딕", "Dotum", "Batang"]);
});

/** java 대신 도는 것: canDraw 의 글꼴은 글마다 다른 그림을, 나머지는 같은 네모를 낸다. */
const FAKE = String.raw`
import { fstatSync, readFileSync, statSync, writeFileSync } from "node:fs";
if ([0, 1, 2].some((fd) => fstatSync(fd).isSocket() || fstatSync(fd).isFIFO())) process.exit(9); // Codex 의 Linux 샌드박스는 Node 가 만든 파이프를 막음
const args = process.argv.slice(2), able = JSON.parse(process.env.FAKE_FONTS), chunk = (type, data) => { const n = Buffer.alloc(4); n.writeUInt32BE(data.length); return Buffer.concat([n, Buffer.from(type), data, Buffer.alloc(4)]); };
if (process.env.FAKE_EXIT) { console.error("그림을 못 만듦"); process.exit(Number(process.env.FAKE_EXIT)); }
const temp = args.find((a) => a.startsWith("-Djava.io.tmpdir="));
if (!temp || args.indexOf(temp) > args.indexOf("-jar") || !statSync(temp.slice(17)).isDirectory()) process.exit(8);
for (const file of args.slice(args.indexOf("-tpng") + 1)) {
  if (process.env.FAKE_EMPTY) {
    console.error("WARNING: java.io.tmpdir directory does not exist\njavax.imageio.IIOException: Can't create cache file!\n\tat java.desktop/javax.imageio.ImageIO");
    writeFileSync(file.replace(".puml", ".png"), process.env.FAKE_EMPTY === "0" ? "" : Buffer.concat([Buffer.alloc(8), chunk("iTXt", Buffer.from("글")), chunk("IDAT", Buffer.alloc(0))]));
    continue;
  }
  const source = readFileSync(file, "utf8"), font = /FontName "(.*)"/.exec(source)?.[1] ?? "";
  writeFileSync(file.replace(".puml", ".png"), Buffer.concat([Buffer.alloc(8), chunk("iTXt", Buffer.from(source)), chunk("IDAT", Buffer.from(able.includes(font) ? /title (.*)/.exec(source)[1] : "네모"))]));
}`;

test("check-hangul.mjs: 네모면 1과 쓸 수 있는 글꼴을, 그리면 0을, 그리지 못했으면 2를 낸다", (t) => {
  const fake = join(dir, "fake.mjs"), file = join(dir, "글꼴.puml");
  writeFileSync(fake, FAKE);
  writeFileSync(file, 'skinparam defaultFontName "Noto Sans CJK KR"\nrectangle "주문"');
  t.after(() => { delete process.env.FAKE_FONTS; delete process.env.FAKE_EXIT; });
  const run = (able, exit = "") => {
    Object.assign(process.env, { FAKE_FONTS: JSON.stringify(able), FAKE_EXIT: exit });
    const out = [];
    return [main([fake, file], { java: [process.execPath, fake], say: (s) => out.push(s) }), out.join("\n")];
  };
  assert.deepEqual(run(["Noto Sans CJK KR"]), [0, '한글을 그림: "Noto Sans CJK KR"']);
  const [other, told] = run(["Droid Sans Fallback"]);
  assert.equal(other, 1);
  assert.match(told, /^한글이 네모로 나옴: "Noto Sans CJK KR"\n이 PC 에서 한글을 그리는 글꼴: "Droid Sans Fallback"\./);
  const [none, ask] = run([]);
  assert.equal(none, 1);
  assert.match(ask, /찾지 못함\. 설치는 사용자에게 먼저 물음\. 설치하지 않으면 PNG 의 한글이 깨진다고 보고/);
  const [failed, why] = run([], "3");
  assert.equal(failed, 2);
  assert.match(why, /^확인하지 못함: PlantUML 종료 코드 3\. 그림을 못 만듦/);
  const said = [];
  assert.equal(main([fake, file], { java: [join(dir, "없는-java")], say: (s) => said.push(s) }), 2);
  assert.match(said.join(), /^확인하지 못함: .*ENOENT/);
  assert.equal(main([fake, join(dir, "없음.puml")], { say() {} }), 2);
  assert.equal(main([], { say() {} }), 2);
});

test("check-hangul.mjs: 종료 0 이어도 PNG 가 비었거나 그림 부분이 없으면 네모가 아니라 2 와 그 까닭을 낸다", (t) => {
  const fake = join(dir, "fake-empty.mjs"), file = join(dir, "빈.puml");
  writeFileSync(fake, FAKE);
  writeFileSync(file, 'rectangle "주문"');
  t.after(() => { delete process.env.FAKE_FONTS; delete process.env.FAKE_EMPTY; });
  for (const empty of ["0", "no-idat"]) {
    Object.assign(process.env, { FAKE_FONTS: "[]", FAKE_EMPTY: empty });
    const out = [];
    assert.equal(main([fake, file], { java: [process.execPath, fake], say: (s) => out.push(s) }), 2, empty);
    assert.deepEqual(out, ["확인하지 못함: PlantUML 이 종료 0 인데 그림이 빈 PNG 를 냄. javax.imageio.IIOException: Can't create cache file!"]);
  }
});

/** 이 PC 의 한글 글꼴을 모두 가린 fontconfig 설정. */
const noFonts = () => {
  const files = spawnSync("fc-list", [":lang=ko", "--format", "%{file}\n"], { encoding: "utf8" }).stdout.split("\n").filter(Boolean);
  return `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig><include>/etc/fonts/fonts.conf</include><selectfont><rejectfont>${files.map((f) => `<glob>${f}</glob>`).join("")}</rejectfont></selectfont></fontconfig>`;
};
test("check-hangul.mjs: 실제 Java 와 PlantUML 에서 한글 글꼴이 없으면 1, 있으면 0", { skip: process.platform !== "linux" && "FONTCONFIG_FILE 로 글꼴을 가릴 수 있는 Linux 에서만" }, (t) => {
  if (!existsSync(JAR) || spawnSync("java", ["-version"]).status !== 0 || spawnSync("fc-list").status !== 0) return void t.skip("plantuml.jar, java, fc-list 가운데 없는 것이 있음");
  const conf = join(dir, "없음.conf"), file = join(dir, "실제.puml"), given = "/opt/banker-test-tools/fonts-1/fonts.conf";
  writeFileSync(conf, noFonts());
  writeFileSync(file, 'skinparam defaultFontName "Noto Sans CJK KR"\n');
  const run = (config) => spawnSync(process.execPath, [join(HERE, "check-hangul.mjs"), JAR, file], { encoding: "utf8", env: { ...process.env, FONTCONFIG_FILE: config, JAVA_TOOL_OPTIONS: `-Duser.home=${mkdtempSync(join(dir, "home-"))}` } }); // Java 는 찾은 글꼴을 홈에 적어 두고 다시 씀
  const without = run(conf);
  assert.equal(without.status, 1, without.stdout + without.stderr);
  assert.match(without.stdout, /한글이 네모로 나옴: "Noto Sans CJK KR"/);
  if (existsSync(given)) assert.deepEqual([run(given).status, run(given).stdout.trim()], [0, '한글을 그림: "Noto Sans CJK KR"']);
});

const PUML = `@startuml 표본
left to right direction
rectangle "프론트엔드\\n:8080" as FE #E1F5FF
database "데이터베이스\\n:5432" as DB #E8F5E9
node "GPU 서버" as HW #EEEEEE
cloud "외부 플랫폼" as EX #FFE0B2
FE --> DB
FE --> HW
FE --> EX
@enduml
`;

function plantumlMissing() {
  const onPath = (name) => (process.env.PATH || "").split(delimiter).some((d) => existsSync(join(d, process.platform === "win32" ? `${name}.exe` : name)));
  if (!existsSync(JAR)) return `plantuml.jar 없음(${JAR}). BANKER_PLANTUML_JAR 로 줌`;
  if (spawnSync("java", ["-version"], { windowsHide: true }).status !== 0) return "java 없음";
  return onPath("dot") || process.env.GRAPHVIZ_DOT ? "" : "graphviz dot 없음";
}

/** SKILL.md 에 적힌 java 명령 가운데 flag 가 든 것을 자리표시만 바꿔 그대로 돌린다. */
function skillCommand(flag, puml, input) {
  const skill = readFileSync(join(HERE, "SKILL.md"), "utf8");
  const command = [...skill.matchAll(/`[^`]*?(java -jar [^`]+)`/g)].map((m) => m[1]).find((c) => c.split(" ").includes(flag));
  assert.ok(command, `SKILL.md 에 ${flag} 명령이 없음`);
  const args = command.split(" ").slice(1).map((a) => (/^<jar>$|\.jar$/.test(a) ? JAR : a === "<puml>" ? puml : a));
  return spawnSync("java", ["-Djava.awt.headless=true", "-Dfile.encoding=UTF-8", ...args], { cwd: dir, encoding: "utf8", input, windowsHide: true });
}

test("Java 의 임시 폴더를 쓸 수 없어도 check-hangul.mjs 는 판정하고, SKILL.md 의 다시 그리는 명령은 그림을 낸다", (t) => {
  if (!existsSync(JAR) || spawnSync("java", ["-version"], { windowsHide: true }).status !== 0) return void t.skip("plantuml.jar 나 java 가 없음");
  const folder = join(dir, "임시 폴더 없음"), puml = join(folder, "a.puml"), png = join(folder, "a.png");
  mkdirSync(folder);
  writeFileSync(puml, "@startuml\nA -> B\n@enduml\n");
  const env = { ...process.env, JAVA_TOOL_OPTIONS: `-Djava.io.tmpdir=${join(dir, "없는-폴더")} -Djava.awt.headless=true` };
  const check = spawnSync(process.execPath, [join(HERE, "check-hangul.mjs"), JAR, puml], { encoding: "utf8", env, windowsHide: true });
  assert.ok([0, 1].includes(check.status), check.stdout + check.stderr);
  const again = readFileSync(join(HERE, "SKILL.md"), "utf8").match(/`java "(-Djava\.io\.tmpdir=)<puml 의 폴더>" (-jar [^`]+)`/);
  const draw = (first) => spawnSync("java", [...first, ...again[2].split(" ").map((a) => ({ "<jar>": JAR, "<puml>": puml })[a] ?? a)], { encoding: "utf8", env, windowsHide: true });
  const failed = draw([]);
  assert.deepEqual([failed.status, /Can't create cache file!/.test(failed.stderr), readFileSync(png).length], [0, true, 0], "SKILL.md 가 알아보라고 한 모습");
  assert.equal(draw([again[1] + folder]).status, 0);
  assert.ok(readFileSync(png).length > 500);
});

/** RGBA 화소. 색이 적으면 PlantUML 은 색표 PNG(색 종류 3)를 낸다(Rocky 8 의 Droid 글꼴에서 실측): 색 번호를 회색으로 읽은 뒤 색표로 바꾼다. */
function pixels(png) {
  const table = png[25] === 3 ? png.subarray(png.indexOf("PLTE") + 4) : null;
  if (table) png[25] = 0;
  const { data } = decodePng(png);
  for (let k = 0; table && k < data.length; k += 4) data.set(table.subarray(data[k] * 3, data[k] * 3 + 3), k);
  return data;
}

test("SKILL.md 의 PlantUML 명령: 문법검사가 맞고 틀림을 가리고, PNG 가 output/architecture 에 모양과 색대로 나온다", (t) => {
  const missing = plantumlMissing();
  if (missing) return void t.skip(missing);
  const folder = join(dir, "output", "architecture"), puml = "output/architecture/sample.puml";
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(dir, puml), PUML);
  assert.equal(skillCommand("-checkonly", puml).status, 0);
  const broken = PUML.replace("FE --> DB", "이 줄은 틀림 {{");
  writeFileSync(join(folder, "broken.puml"), broken);
  assert.notEqual(skillCommand("-checkonly", "output/architecture/broken.puml").status, 0);
  assert.match(skillCommand("-syntax", "", broken).stdout, /ERROR\s+6\b/, "틀린 7째 줄(0부터 셈)");
  const r = skillCommand("-tpng", puml);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(folder, "표본.png")), "@startuml 뒤의 이름으로 output/architecture 바로 아래에");
  const data = pixels(readFileSync(join(folder, "표본.png")));
  for (const color of ["E1F5FF", "E8F5E9", "EEEEEE", "FFE0B2"]) {
    const want = Buffer.from(color, "hex");
    let n = 0;
    // PlantUML 은 도형에 따라 채널 값을 1 만큼 다르게 칠한다(1.2026.6 실측).
    for (let k = 0; k < data.length; k += 4) if (want.every((v, c) => Math.abs(v - data[k + c]) <= 1)) n++;
    assert.ok(n > 1000, `${color}: ${n} 픽셀`);
  }
});

// ---------- render-pptx.mjs ----------

/** 슬라이드 n 장이 든 것처럼 보이는 파일. 가짜 LibreOffice 는 내용을 읽지 않는다 */
function deck(name, n = 1) {
  const file = join(dir, name);
  writeFileSync(file, Array.from({ length: n }, (x, i) => `PK ppt/slides/slide${i + 1}.xml PK ppt/slides/slide${i + 1}.xml`).join(" "));
  return file;
}
/** 받은 인자를 적고, body 를 하는 가짜 LibreOffice. [명령, 인자…] */
function fakeOffice(name, body) {
  const file = join(dir, `${name}.mjs`);
  writeFileSync(file, `import fs from "node:fs"; import path from "node:path";
const args = process.argv.slice(2), out = args[args.indexOf("--outdir") + 1], png = path.join(out, path.basename(args[args.length - 1]).replace(/\\.pptx$/, ".png"));
fs.writeFileSync(${JSON.stringify(join(dir, `${name}.args.json`))}, JSON.stringify(args));
const paint = () => fs.writeFileSync(png, Buffer.from("89504e470d0a1a0a00", "hex"));
${body}`);
  return [process.execPath, file];
}
async function rendered(file, options) {
  const lines = [], code = await render([file], { say: (l) => lines.push(l), ...options }), text = lines.join("\n");
  return { code, text, said: lines.filter((l) => l.startsWith("보고할 줄: ")) };
}

test("render-pptx.mjs: 바꾸면 새 임시 폴더의 PNG 와 보고할 줄을 내고, 옆의 PNG 는 그대로 둔다", async () => {
  const file = deck("주문 서비스.pptx", 2), beside = join(dir, "주문 서비스.png");
  writeFileSync(beside, "PlantUML 의 그림");
  const r = await rendered(file, { offices: [fakeOffice("good", "paint();")] }), png = /^그림: (.+)$/m.exec(r.text)[1];
  assert.deepEqual([r.code, r.said.length, readFileSync(beside, "utf8")], [0, 1, "PlantUML 의 그림"], r.text);
  assert.ok(existsSync(png) && dirname(png) !== dir, png);
  assert.match(r.said[0], /PNG 로 바꿔 눈으로 확인함\. 슬라이드 2장 가운데 첫 장만 봄/);
  const args = JSON.parse(readFileSync(join(dir, "good.args.json"), "utf8")), profile = args.find((a) => a.startsWith("-env:UserInstallation=file:///"));
  assert.ok(profile && args.includes("--convert-to"), "떠 있는 LibreOffice 와 프로파일을 나누지 않음");
  assert.ok(!existsSync(dirname(fileURLToPath(profile.split("=")[1]))), "프로파일은 지움");
  rmSync(dirname(png), { recursive: true, force: true });
});

test("render-pptx.mjs: 바꾸지 못하면 없다고 하지 않고 까닭을 적으며, 다음 LibreOffice 로 넘어간다", async () => {
  const file = deck("fail.pptx"), broken = fakeOffice("broken", 'console.error("Error: source file could not be loaded");'), dead = fakeOffice("dead", "process.exit(81);"), gone = [join(dir, "없는-soffice")];
  const r = await rendered(file, { offices: [broken, dead, gone] });
  assert.equal(r.code, 1, r.text);
  assert.match(r.said[0], /LibreOffice 는 있으나[^]*종료 0 인데 PNG 가 없음\. 출력: Error: source file could not be loaded[^]*종료 코드 81[^]*실행하지 못함/);
  assert.doesNotMatch(r.text, /찾지 못해/);
  const next = await rendered(file, { offices: [dead, fakeOffice("second", "paint();")] });
  assert.equal(next.code, 0, next.text);
  rmSync(dirname(/^그림: (.+)$/m.exec(next.text)[1]), { recursive: true, force: true });
  const slow = await rendered(file, { offices: [fakeOffice("slow", "setTimeout(() => {}, 60000);")], wait: 1500 });
  assert.equal(slow.code, 1);
  assert.match(slow.said[0], /초 안에 끝나지 않음/);
});

test("render-pptx.mjs: 찾지 못했을 때만 없다고 하고 찾아본 자리를 적는다. PPTX 가 아닌 것은 종료 2", async () => {
  const none = await rendered(deck("none.pptx"), { places: { onPath: [join(dir, "soffice")], usual: ["/어디에도/없는/soffice"] } });
  assert.equal(none.code, 3);
  assert.match(none.text, /찾아본 자리: PATH 의 soffice 와 libreoffice, \/어디에도\/없는\/soffice/);
  assert.match(none.said[0], /찾지 못해 PPTX 를 그림으로 보지 못함/);
  writeFileSync(join(dir, "note.pptx"), "글");
  assert.deepEqual([(await rendered(join(dir, "note.pptx"))).code, (await rendered(join(dir, "없음.pptx"))).code, await render([], { say() {} })], [2, 2, 2]);
});

test("render-pptx.mjs: PATH 와 OS 마다 다른 기본 설치 자리를 모두 본다", () => {
  const list = (d) => { if (d !== "/opt") throw new Error("ENOENT"); return ["libreoffice7.6", "libreoffice24.8", "other"]; };
  const linux = placesToLook({ platform: "linux", env: { PATH: "/usr/bin::상대" }, home: "/home/a", list });
  assert.deepEqual(linux.onPath, ["/usr/bin/soffice", "/usr/bin/libreoffice"]);
  for (const f of ["/usr/lib64/libreoffice/program/soffice", "/opt/libreoffice24.8/program/soffice", "/home/a/.local/lo-distro/usr/lib64/libreoffice/program/soffice"]) assert.ok(linux.usual.includes(f), f);
  assert.ok(placesToLook({ platform: "darwin", env: {}, home: "/Users/a", list }).usual.includes("/Applications/LibreOffice.app/Contents/MacOS/soffice"));
  const win = placesToLook({ platform: "win32", env: { Path: "C:\\Tools;D:\\bin", ProgramFiles: "C:\\Program Files", LOCALAPPDATA: "C:\\Users\\가\\AppData\\Local" }, home: "C:\\Users\\가", list });
  assert.equal(win.onPath[0], "C:\\Tools\\soffice.com");
  assert.deepEqual(win.usual, ["C:\\Program Files\\LibreOffice\\program\\soffice.com", "C:\\Users\\가\\AppData\\Local\\Programs\\LibreOffice\\program\\soffice.com"]);
});

const OFFICE = (() => { const { onPath, usual } = placesToLook(); return [...onPath, ...usual].some((f) => existsSync(f)); })();
// macOS 의 soffice 는 --headless 여도 화면 이벤트를 기다린다. 화면에 로그인한 사용자가 없으면(SSH 만 쓰는 Mac) 끝나지 않는다
const NO_SCREEN = process.platform === "darwin" && statSync("/dev/console").uid === 0;
test("render-pptx.mjs: 실제 LibreOffice 로 덱을 바꾸면 도형의 색이 보인다", async (t) => {
  if (!OFFICE) return void t.skip("LibreOffice 가 없음");
  if (NO_SCREEN) return void t.skip("이 Mac 의 화면에 로그인한 사용자가 없어 LibreOffice 가 변환을 끝내지 못함");
  const { PptxGenJS } = pptxgen(), made = new PptxGenJS(), file = join(dir, "실제 구성도.pptx"); // python-pptx 가 없는 PC 에서도 돌게 빌더를 쓰지 않는다
  made.addSlide().addShape("rect", { x: 1, y: 1, w: 3, h: 2, fill: { color: "2E7D32" } });
  writeFileSync(file, await made.write({ outputType: "nodebuffer" }));
  const r = await rendered(file);
  assert.equal(r.code, 0, r.text);
  const png = /^그림: (.+)$/m.exec(r.text)[1], bytes = readFileSync(png);
  assert.ok(bytes.readUInt32BE(16) >= 640 && bytes.readUInt32BE(20) >= 360, `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`);
  const data = pixels(bytes), want = [0x2e, 0x7d, 0x32];
  let n = 0;
  for (let k = 0; k < data.length; k += 4) if (want.every((v, c) => Math.abs(v - data[k + c]) <= 2)) n++;
  assert.ok(n > 5000, `도형의 색 ${n} 픽셀`);
  rmSync(dirname(png), { recursive: true, force: true });
});
