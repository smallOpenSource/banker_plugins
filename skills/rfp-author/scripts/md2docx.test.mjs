// md2docx.py 를 실제로 돌리고, 나온 DOCX 를 python-docx 가 아니라 표준 라이브러리(zipfile, ElementTree)로 읽어 글과 구조를 견준다.
// python-docx 가 필요하다. 배포에는 들지 않는다(package.json 의 !**/*.test.mjs).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findPython, needPython } from "../../../scripts/test-fixtures/find-python.mjs";

const HERE = dirname(fileURLToPath(import.meta.url)), SCRIPT = join(HERE, "md2docx.py");
const python = findPython("import docx", "python-docx");

const READ = String.raw`
import json, sys, zipfile
import xml.etree.ElementTree as ET
W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
z = zipfile.ZipFile(sys.argv[1])
assert z.testzip() is None
xml = {n: ET.fromstring(z.read(n)) for n in z.namelist() if n.endswith(('.xml', '.rels'))}
doc, styles = xml['word/document.xml'], xml['word/styles.xml']
names = {s.get(W + 'styleId'): s for s in styles.iter(W + 'style')}
name = lambda i: names[i].find(W + 'name').get(W + 'val') if i else 'Normal'
def para(p):
    st = p.find(W + 'pPr/' + W + 'pStyle')
    runs = [[''.join(t.text or '' for t in r.iter(W + 't')), r.find(W + 'rPr/' + W + 'b') is not None] for r in p.iter(W + 'r')]
    pr = [r.find(W + 'rPr') for r in p.iter(W + 'r')]
    jc = p.find(W + 'pPr/' + W + 'jc')
    return {'style': name(st.get(W + 'val') if st is not None else None), 'runs': runs, 'text': ''.join(r[0] for r in runs),
            'italic': [x is not None and x.find(W + 'i') is not None for x in pr],
            'pt': [int(x.find(W + 'sz').get(W + 'val')) / 2 if x is not None and x.find(W + 'sz') is not None else None for x in pr],
            'align': jc.get(W + 'val') if jc is not None else None}
def table(t):
    rows = [[''.join(para(p)['text'] for p in c.iter(W + 'p')) for c in r.iter(W + 'tc')] for r in t.iter(W + 'tr')]
    first = [r[1] for p in t.find(W + 'tr').iter(W + 'p') for r in para(p)['runs'] if r[0]]
    return {'rows': rows, 'grid': [int(g.get(W + 'w')) for g in t.iter(W + 'gridCol')], 'headBold': all(first),
            'layout': t.find(W + 'tblPr/' + W + 'tblLayout').get(W + 'type')}
body = doc.find(W + 'body')
size, mar = body.find('.//' + W + 'pgSz'), body.find('.//' + W + 'pgMar')
fonts = {n.find(W + 'name').get(W + 'val'): {k.split('}')[1]: v for k, v in n.find('.//' + W + 'rFonts').attrib.items()}
         for n in names.values() if n.find('.//' + W + 'rFonts') is not None}
print(json.dumps({
    'body': [para(b) if b.tag == W + 'p' else table(b) for b in body if b.tag in (W + 'p', W + 'tbl')],
    'width': int(size.get(W + 'w')) - int(mar.get(W + 'left')) - int(mar.get(W + 'right')), 'fonts': fonts,
    'footer': [[i.text for i in p.iter(W + 'instrText')] + [para(p)['align']] for n, x in xml.items() if 'footer' in n for p in x.iter(W + 'p')]}))
`;

let dir;
before(() => { dir = mkdtempSync(join(tmpdir(), "md2docx-")); });
after(() => rmSync(dir, { recursive: true, force: true }));

const py = (args) => spawnSync(python.bin, ["-B", ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" }, windowsHide: true });

/** 마크다운을 변환하고 DOCX 를 읽은 결과. */
function convert(name, markdown, ...font) {
  writeFileSync(join(dir, `${name}.md`), markdown);
  const r = py([SCRIPT, `${name}.md`, `${name}.docx`, ...font]);
  assert.equal(r.status, 0, r.stderr);
  const read = py(["-c", READ, `${name}.docx`]);
  assert.equal(read.status, 0, read.stderr);
  return JSON.parse(read.stdout);
}
const lines = (d) => d.body.filter((b) => b.style && b.text).map((b) => [b.style, b.text]);
const tables = (d) => d.body.filter((b) => b.rows);

test("md2docx.py: 제목 단계, 굵게, 목록, 인용이 글을 잃지 않고 제 스타일로 들어간다", (t) => {
  if (!needPython(t, python)) return;
  const md = ["\ufeff# 제안요청서 **표본**", "", "## 1. 개요 **강조**", "### 1.1 배경", "#### 네 단계", "---", "본문에 **굵은 글**과 `코드`",
    "- 첫째 항목", "  - 안쪽 항목", "* 별표 항목", "1. 순서 하나", "> 인용 문장"].join("\r\n"); // Windows 메모장의 BOM 과 CRLF
  const d = convert("글", md);
  assert.deepEqual(lines(d), [["Title", "제안요청서 표본"], ["heading 1", "1. 개요 강조"], ["heading 2", "1.1 배경"], ["heading 3", "네 단계"],
    ["Normal", "본문에 굵은 글과 코드"], ["List Bullet", "첫째 항목"], ["List Bullet 2", "안쪽 항목"], ["List Bullet", "별표 항목"],
    ["Normal", "1. 순서 하나"], ["Normal", "인용 문장"]]);
  assert.deepEqual(d.body.find((b) => b.text?.startsWith("본문에")).runs, [["본문에 ", false], ["굵은 글", true], ["과 코드", false]]);
  assert.deepEqual(d.footer, [["PAGE", "center"]], "가운데 쪽 번호");
});

test("md2docx.py: 문서 제목은 모두 20pt, 인용은 모두 기울임 8pt 이고, 본문은 따로 정한 크기가 없다", (t) => {
  if (!needPython(t, python)) return;
  const d = convert("크기", "# 제안서 **표본**\n본문 **굵게** 끝\n> 인용 **굵은** 문장\n"), look = (start) => { const { pt, italic } = d.body.find((b) => b.text?.startsWith(start)); return { pt, italic }; };
  assert.deepEqual(look("제안서"), { pt: [20, 20], italic: [false, false] });
  assert.deepEqual(look("인용"), { pt: [8, 8, 8], italic: [true, true, true] });
  assert.deepEqual(look("본문"), { pt: [null, null, null], italic: [false, false, false] });
});

test("md2docx.py: 표의 모든 행과 칸이 남는다(- 만 있는 행, 빈 첫 칸, 칸 안의 \\|)", (t) => {
  if (!needPython(t, python)) return;
  const md = "| 구분 | 내용 | 비고 |\n|---|:---:|---:|\n| 요구사항 | **한글** 셀 | - |\n| - | - | - |\n|| 빈 첫 칸 | 셋 |\n| a \\| b | 둘 |\n";
  const [table, ...more] = tables(convert("표", md));
  assert.equal(more.length, 0);
  assert.deepEqual(table.rows, [["구분", "내용", "비고"], ["요구사항", "한글 셀", "-"], ["-", "-", "-"], ["", "빈 첫 칸", "셋"], ["a | b", "둘", ""]]);
  assert.equal(table.headBold, true);
});

test("md2docx.py: 표가 본문 폭을 넘지 않고, 첫 칸은 내용에 맞고 나머지는 같은 폭이다", (t) => {
  if (!needPython(t, python)) return;
  const d = convert("폭", "| 구분 | 내용 | 비고 |\n|---|---|---|\n| SFR | 긴 설명 | 없음 |\n"), [{ grid, layout }] = tables(d);
  const sum = grid.reduce((a, b) => a + b, 0);
  assert.equal(layout, "fixed");
  assert.ok(sum <= d.width && sum > d.width - 10, `표 ${sum}, 본문 ${d.width} twips`);
  assert.ok(grid[0] < grid[1] && grid[1] === grid[2], grid.join());
});

test("md2docx.py: 본문과 제목 모두 고른 한글 글꼴을 네 자리에 쓰고, 테마 글꼴이 남지 않는다", (t) => {
  if (!needPython(t, python)) return;
  const { fonts } = convert("글꼴", "# 제목\n## 절\n본문\n", "나눔고딕");
  const want = { ascii: "나눔고딕", hAnsi: "나눔고딕", eastAsia: "나눔고딕", cs: "나눔고딕" };
  for (const style of ["Normal", "Title", "heading 1", "heading 2", "heading 3", "heading 4", "heading 5"]) assert.deepEqual(fonts[style], want, style);
});

for (const name of ["rfp-skeleton.md", "rfp-skeleton-public.md"]) test(`md2docx.py: 스킬의 ${name} 가 마크다운 기호를 남기지 않고 모든 표 행과 함께 변환된다`, (t) => {
  if (!needPython(t, python)) return;
  const md = readFileSync(join(HERE, "..", "templates", name), "utf8"), d = convert("골격", md);
  const rows = md.split(/\r?\n/).filter((l) => l.startsWith("|") && !/^[|\s:-]+$/.test(l));
  assert.equal(tables(d).reduce((n, x) => n + x.rows.length, 0), rows.length);
  const text = [...lines(d).map(([, s]) => s), ...tables(d).flatMap((x) => x.rows.flat())];
  assert.deepEqual(text.filter((s) => /\*\*|`|^#|^---$/.test(s)), []);
});

test("md2docx.py: 인자가 모자라면 쓰는 법을 알리고 종료 2", (t) => {
  if (!needPython(t, python)) return;
  const r = py([SCRIPT, "글.md"]);
  assert.equal(r.status, 2);
  assert.match(r.stdout, /usage:/);
});
