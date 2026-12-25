// SKILL.md 의 두 산출물을 실제로 만든다: build_pptx_template.py 로 PPTX, PlantUML 명령으로 PNG.
// PPTX 는 python-pptx 가 아니라 표준 라이브러리로 읽는다. 배포에는 들지 않는다(package.json 의 !**/*.test.mjs).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findPython, needPython } from "../../scripts/test-fixtures/find-python.mjs";
import { decodePng } from "../presentation-graphic-gen/scripts/png.mjs";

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
