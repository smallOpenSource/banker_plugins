// Tests for chain-frame.mjs: the mock's page with the real output in the place of the expected one.
import { test, after } from "node:test";
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { framesOf, viewsOf, writeFrames } from "./chain-frame.mjs";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "chain-frame-test-")));
after(() => rmSync(tmp, { recursive: true, force: true }));
const utf8 = (buf) => buf.toString("utf8");

let n = 0;
/** A run folder with these pages, expected files and real files; the frames of it. */
function framed(pages, expected, actual) {
  const dir = join(tmp, `run-${++n}`);
  for (const f of ["mock/expected", "actual"]) mkdirSync(join(dir, f), { recursive: true });
  const put = (at, files) => Object.entries(files).forEach(([name, body]) => writeFileSync(join(dir, at, name), body));
  put("mock", pages);
  put("mock/expected", expected);
  put("actual", actual);
  const got = framesOf(dir, Object.keys(expected).map((f) => `mock/expected/${f}`), utf8);
  return { dir, ...got, page: Object.fromEntries(got.frames.map((f) => [f.view, f.html])) };
}

test("the expected text is found through tags, entities, <br> and CRLF, and only it is replaced", () => {
  const { page, frames } = framed(
    { "a.html": "<title>x &amp; y</title><style>p{}</style><p>$ t list</p><pre>[ ] 1 <b>우유</b> &lt;1&gt;\r\n[x] 2 &#x27;빵&#39;</pre><p>끝</p>", "b.html": "<div>한 줄<br>두&nbsp;줄<br></div>" },
    { "list.stdout": "[ ] 1 우유 <1>\n[x] 2 '빵'\n", "two.txt": "한 줄\n두 줄\n" },
    { "list.stdout": "<script>&\n", "two.txt": "한 줄\r\n두 줄\r\n" });
  assert.equal(page.a, "<title>x &amp; y</title><style>p{}</style><p>$ t list</p><pre>&lt;script&gt;&amp;<b></b></pre><p>끝</p>");
  assert.equal(page.b, "<div>한 줄<br>두&nbsp;줄<br></div>", "the same text leaves the page as it is");
  assert.deepEqual(frames.map((f) => [f.view, f.changed]), [["a", ["list.stdout"]], ["b", []]]);
});

test("a text stands by itself: never inside a line, never inside a longer one, and two files of one text take turns", () => {
  const { page, notShown } = framed(
    { "a.html": "<h1>1. add 오류</h1><pre>오류\n둘째</pre><pre>오류</pre><pre>같음</pre><pre>같음</pre>" },
    { "long.stderr": "오류\n둘째\n", "short.stderr": "오류\n", "x.stdout": "같음\n", "y.stdout": "같음\n", "one.stdout": "1\n" },
    { "long.stderr": "긴 것\n", "short.stderr": "짧은 것\n", "x.stdout": "엑스\n", "y.stdout": "와이\n", "one.stdout": "1\n" });
  assert.equal(page.a, "<h1>1. add 오류</h1><pre>긴 것</pre><pre>짧은 것</pre><pre>엑스</pre><pre>와이</pre>");
  assert.deepEqual(notShown, ["one.stdout"]);
});

test("what no picture can show is named: a view with none of the texts, output where none was expected, a missing file", () => {
  const { page, others, notShown } = framed(
    { "index.html": "x", "web.html": "<main>화면</main>", "cli.html": "<pre>목록</pre>" },
    { "cli.stdout": "목록\n", "cli.stderr": "", "cli.code": "0\n", "web.json": "{\"a\":1}" },
    { "cli.stderr": "경고\n", "cli.code": "0\n", "web.json": "{\"a\":2}" });
  assert.deepEqual([others, notShown], [["web"], ["cli.stderr"]]);
  assert.equal(page.cli, "<pre>(실제 출력 파일이 없음: actual/cli.stdout)</pre>");
});

test("a page that is itself an expected output is not written over, and the list page counts only when it is alone", () => {
  const own = framed({ "index.html": "x", "home.html": "<p>안녕</p>" }, { "home.html": "<p>안녕</p>", "home.txt": "안녕\n" }, { "home.html": "<p>실제</p>", "home.txt": "실제\n" });
  assert.deepEqual([own.frames, own.others], [[], ["home"]]);
  const alone = framed({ "index.html": "<pre>목록</pre>" }, { "l.stdout": "목록\n" }, { "l.stdout": "다름\n" });
  assert.deepEqual(viewsOf(alone.dir), ["index"]);
  writeFrames(alone.dir, alone.frames);
  assert.equal(readFileSync(join(alone.dir, "actual", "index.html"), "utf8"), "<pre>다름</pre>");
  assert.deepEqual(viewsOf(join(tmp, "nowhere")), []);
});
