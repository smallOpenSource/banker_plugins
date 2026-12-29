// Tests for chain-frame.mjs: the mock's page with the real output in the place of the expected one.
import { test, after } from "node:test";
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { framesOf, gapWords, viewsOf, writeFrames } from "./chain-frame.mjs";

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

const linesIn = (pages, expected) => {
  const { extra, hidden } = framed(pages, expected, {});
  return [extra.map((e) => e.line), hidden];
};
const DUE = { "due.stdout": "[ ] 1 우유 사기 (마감: 2026-04-03)\n", "bad.stderr": "잘못된 마감일: 2026-02-30\n" };

test("the mock of 2026-12-30 (254rx): the two lines of the list no expected file has, and the file it does not show", () => {
  const html = `<title>할 일</title><main class="terminal"><header class="bar"><i class="dot"></i><span>todo 미리보기</span></header><section class="body"><div class="eyebrow">할 일 목록</div>
<div class="command"><span class="prompt">$</span> todo add --due 2026-04-03 우유 사기</div><div class="command"><span class="prompt">$</span> todo list</div><div class="output">[ ] 1 우유 사기 <span class="due">(마감: 2026-04-03)</span></div><div class="output">[ ] 2 세탁물 맡기기</div><div class="output">[x] 3 도서관 책 반납 <span class="due">(마감: 2026-04-04)</span></div><hr class="rule"><div class="command"><span class="prompt">$</span> todo add --due 2026-02-30 생일 카드</div><div class="output error">잘못된 마감일: 2026-02-30</div><div class="muted">명령은 오류 코드 2로 끝나고 목록은 바뀌지 않습니다.</div></section></main>`;
  const { extra, hidden, frames } = framed({ "index.html": html }, { ...DUE, "no-due.stdout": "[ ] 1 세탁물 맡기기\n", "due.stderr": "", "due.code": "0\n" }, {});
  assert.deepEqual([extra.map((e) => e.line), hidden], [["[ ] 2 세탁물 맡기기", "[x] 3 도서관 책 반납 (마감: 2026-04-04)"], ["no-due.stdout"]]);
  assert.equal(frames[0].shown.length, 2);
  assert.equal(gapWords({ extra, hidden }), '기대 파일 어디에도 없는 글이 목업의 출력 자리에 있음: mock/index.html 의 "[ ] 2 세탁물 맡기기", mock/index.html 의 "[x] 3 도서관 책 반납 (마감: 2026-04-04)". 목업에 그대로 보이지 않는 기대 출력: mock/expected/no-due.stdout');
  assert.equal(gapWords({ extra: [], hidden: [] }), "");
});

test("what stands below a command is output unless it is told of it; a page of commands with no expected file is held to the same", () => {
  assert.deepEqual(linesIn({ "a.html": "<pre>$ todo list\n[ ] 1 우유\n</pre><pre>PS C:\\x> todo add 빵\n저장함</pre>" }, {}), [["[ ] 1 우유", "저장함"], []]);
  assert.deepEqual(linesIn({ "a.html": "<div>$ todo add --due x</div><div>날짜가 틀림</div>" }, DUE), [["날짜가 틀림"], ["due.stdout", "bad.stderr"]]);
  assert.deepEqual(linesIn({ "a.html": "<pre>[ ] 1 우유 사기 (마감: 2026-04-03)\n끝</pre><p class='error'>잘못된 마감일: 2026-02-31</p><pre>잘못된 마감일: 2026-02-30</pre>" }, DUE), [["끝", "잘못된 마감일: 2026-02-31"], []]);
});

test("nothing of the pages of earlier runs is taken for output that is none", () => {
  const whole = "[ ] 1 우유 사기 (마감: 2026-04-03)", bad = "잘못된 마감일: 2026-02-30";
  for (const html of [
    `<h1>목업</h1><p>날짜가 있으면 끝에 붙습니다.</p><pre>$ todo add 우유 사기 --due 2026-04-03\ntodo list</pre><pre>${whole}\n</pre><p>종료 코드: 0</p><pre>$ todo add x\n${bad}\n(종료 코드 2, 저장 안 함)</pre>`,
    `<section><header>목록 · AC-1</header><div class="cmd">$ todo list</div><div class="out">${whole}</div><div class="code">exit 0</div></section><section><div class="label">틀린 날짜</div><div class="cmd">$node todo.mjs add</div><div class="err">${bad}</div><div class="label">저장하지 않습니다 · exit 2</div></section><div class="x">날짜 형식: YYYY-MM-DD</div>`,
    `<section><small>todo add 우유\ntodo list</small><pre>${whole}\n</pre><small>종료 코드 0</small></section><section><h2>stderr</h2><pre>${bad}\n</pre></section>`,
    `<div class="window"><div class="bar">todo</div><div class="screen">$ todo add \\\n  --due 2026-04-03 우유\n$ todo list\n${whole}</div></div><div class="window"><div class="bar">todo - ~/project</div><div class="screen">$ todo add x\n${bad}</div></div>`,
  ]) assert.deepEqual(linesIn({ "a.html": html }, DUE), [[], []], html);
  assert.deepEqual(linesIn({ "a.html": "<pre>add(1, 2)\n3\nadd(2, 3)\n5</pre>" }, { "one.json": "3\n" }), [[], []], "the calls of a library");
  assert.deepEqual(linesIn({ "a.html": "<h1>안내</h1><pre>$ npm install todo</pre><div>그 뒤에 켭니다.</div>" }, {}), [["그 뒤에 켭니다."], []], "a line right below a command: told of it only in <p>");
});

test("only what a command prints has to be on a page: a page that is the output itself, and the files a command writes, are not asked for", () => {
  const site = { "index.html": "<ul><li>home</li></ul>", "home.html": "<h1>안녕</h1><p>첫 글</p>", "cli.html": "<pre>$ site build\n1개 만듦</pre>" };
  const files = { "home.html": "<h1>안녕</h1><p>첫 글</p>", "logo.svg": "<svg/>", "site.css": "h1 { color: red }\n", "posts.csv": "id,title\n1,첫 글\n", "feed.xml": "<rss/>\n", "a.md": "# 안녕\n", "build.stdout": "1개 만듦\n" };
  const { hidden, extra, notShown } = framed(site, files, files);
  assert.deepEqual([hidden, extra], [[], []]);
  assert.deepEqual(notShown, ["site.css", "posts.csv", "feed.xml", "a.md"], "still named as what no picture shows");
  assert.deepEqual(linesIn({ "cli.html": "<pre>$ site build</pre>", "index.html": "x", "home.html": "y" }, files), [[], ["build.stdout"]]);
  assert.deepEqual(linesIn({ "cli.html": "<pre>$ site build\n1개 만듦</pre><pre>id,title\n1,첫 글</pre><pre>h1 { color: red }</pre>", "b.html": "<pre>$ site build\n1개 만듦\n1,첫 글</pre>" }, files), [[], []], "a written file shown, whole or a line of it");
  assert.deepEqual(linesIn({ "cli.html": "<pre>$ site build\n1개 만듦\n2,둘째 글</pre>" }, files), [["2,둘째 글"], []], "a line of no file is still told");
});
