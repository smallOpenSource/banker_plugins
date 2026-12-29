// build-single.mjs 단위 시험(node:test). 임시 폴더는 os.tmpdir() 아래에만 만듦
import test from "node:test";
import assert from "node:assert";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as bs from "./build-single.mjs";
import { runStatic } from "./check-single.mjs";
import { loadRuntime } from "./common.mjs";
import { symlinkSkip } from "../../../scripts/test-fixtures/can-symlink.mjs";
import { cp949 } from "../../../scripts/test-fixtures/cp949-bytes.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const BS = path.join(here, "build-single.mjs");
const RT_SRC = fs.readFileSync(path.join(here, "mock-runtime.js"), "utf8");
const rt = loadRuntime();

const PAGE = (head, body) => "<!DOCTYPE html>\n<html><head><meta charset=\"utf-8\"><title>t</title>" + (head || "") +
  "</head><body>" + (body || "") + "</body></html>\n";
const BIG_CSS = "/* 큰 디자인 */\n" + Array.from({ length: 80 }, (_, i) => ".c" + i + " { color: #123456; margin: " + i + "px; }").join("\n") + "\n";
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

function mkSite(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bs-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [p, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, "site", p)), { recursive: true });
    fs.writeFileSync(path.join(dir, "site", p), body);
  }
  return dir;
}
function run(dir, extra) {
  const opts = bs.readArgs([path.join(dir, "site"), "--entry", "index.html", "--out", path.join(dir, "out.html")].concat(extra || []));
  const report = bs.build(opts);
  return { report, html: fs.readFileSync(path.join(dir, "out.html"), "utf8") };
}
function cli(dir, extra) {
  return spawnSync(process.execPath, [BS, path.join(dir, "site"), "--entry", "index.html", "--out", path.join(dir, "out.html")].concat(extra || []),
    { encoding: "utf8" });
}
function blocks(html, type) {
  const re = new RegExp("<script type=\"text/x-mock-" + type + "\" data-path=\"([^\"]*)\"(?: data-enc=\"(\\w+)\")?>([\\s\\S]*?)</script>", "g");
  const out = {};
  let m;
  while ((m = re.exec(html))) out[m[1]] = { enc: m[2], raw: m[3], text: rt.unescapeText(m[3]) };
  return out;
}
const styleOf = (html, src) => html.match(new RegExp("<style data-src=\"" + src + "\">([\\s\\S]*?)</style>"))[1];
const assetOf = (html, src) => html.match(new RegExp("<style data-role=\"mock-assets\" data-src=\"" + src + "\">([\\s\\S]*?)</style>"))[1];
const configOf = (html) => JSON.parse(rt.unescapeText(html.match(/<script type="application\/json" id="mock-config">([\s\S]*?)<\/script>/)[1]));

test("범위를 넘는 글자 번호(&#9999999999;, &#x110000;), 0, 서로게이트는 브라우저처럼 대체 글자로 읽고 빌드가 끝나지 않음", (t) => {
  const refs = ["&#9999999999;", "&#x110000;", "&#0;", "&#xD800;", "&#xdfff;", "&#" + "9".repeat(400) + ";"];
  const imgs = refs.concat("&#x1F600;", "&#xFFFF;", "&#x10FFFF;").map((r) => "<img src=\"a.png?q=" + r + "\" alt=\"" + r + "\">").join("");
  const dir = mkSite(t, { "index.html": "<html><head><title>&#x110000;</title></head><body>" + imgs + "<script src=\"app.js\"></script></body></html>", "a.png": PNG,
    "app.js": "// new URL(\"\\u{110000}.png\", import.meta.url)\n" });
  const page = blocks(run(dir).html, "page")["index.html"].text;
  const raws = Array.from(page.matchAll(/data-mock-raw-src="a\.png\?q=([^"]*)"/g), (m) => m[1]);
  assert.deepStrictEqual(raws, refs.map(() => "\uFFFD").concat("\u{1F600}", "\uFFFF", "\u{10FFFF}"));
  assert.ok(refs.every((r) => page.includes("alt=\"" + r + "\"")) && page.includes("<title>&#x110000;</title>"));
});

test("HTML 훑기: link, script, defer, async, module, 인라인 JSON 을 셈", (t) => {
  const head = "<link rel=\"stylesheet\" href=\"a.css\"><script src=\"x.js\"></script><script defer src=\"y.js\"></script>" +
    "<script async src=\"z.js\"></script><script type=\"module\" src=\"m.js\"></script><script type=\"application/json\" id=\"d\">{\"a\":1}</script>";
  const dir = mkSite(t, { "index.html": PAGE(head), "a.css": BIG_CSS, "x.js": "1", "y.js": "2", "z.js": "3", "m.js": "4" });
  const { report, html } = run(dir);
  assert.deepStrictEqual(report.pages[0], { path: "index.html", scripts: 4, defer: 1, async: 1, module: 1, inlineJson: 1, styles: 1, css: ["a.css"] });
  const tpl = blocks(html, "page")["index.html"].text;
  assert.match(tpl, /<script data-mock-src="x.js"><\/script>/);
  assert.match(tpl, /<script defer data-mock-src="y.js">/);
  assert.match(tpl, /<script type="module" data-mock-src="m.js">/);
  assert.match(tpl, /<script type="application\/json" id="d">\{"a":1\}<\/script>/);
  assert.doesNotMatch(tpl, /<link/);
  assert.deepStrictEqual(configOf(html).pages, { "index.html": { css: ["a.css"] } });
});

test("블록 형식: 순서와 런타임 원문, 끝 부트", (t) => {
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": BIG_CSS });
  const { html } = run(dir);
  assert.ok(html.startsWith("<!DOCTYPE html><html><head><meta charset=\"utf-8\">"));
  assert.ok(html.endsWith("<script>__mock.boot()</script>"));
  assert.ok(html.indexOf("<script data-role=\"mock-runtime\">" + RT_SRC + "</script>") > 0);
  const order = ["<style data-src=", "<style data-role=\"mock-assets\"", "data-role=\"mock-runtime\"", "id=\"mock-config\"", "text/x-mock-page"]
    .map((s) => html.indexOf(s));
  assert.deepStrictEqual(order.slice().sort((a, b) => a - b), order);
  assert.doesNotMatch(html, /<\/head>|<body/);
});

test("이스케이프: 글 VFS, 페이지 틀, 설정 블록 안 < 0, 런타임으로 풀면 원문", (t) => {
  const risky = "var a = \"<!-- 주석 <script 글자 </script> \uE000 \uE001 \uE002\";\n";
  const dir = mkSite(t, { "index.html": PAGE("", "<script src=\"r.js\"></script><p>&lt;b&gt; \u{E000}</p>"), "r.js": risky });
  const { html } = run(dir);
  const files = blocks(html, "file");
  const pages = blocks(html, "page");
  assert.strictEqual(files["r.js"].enc, "text");
  assert.strictEqual(files["r.js"].text, risky);
  assert.ok(!files["r.js"].raw.includes("<") && !pages["index.html"].raw.includes("<"));
  assert.ok(pages["index.html"].text.includes("<p>&lt;b&gt; \u{E000}</p>"));
  const cfgRaw = html.match(/id="mock-config">([\s\S]*?)<\/script>/)[1];
  assert.ok(!cfgRaw.includes("<"));
  for (let i = 0; i < 200; i++) {
    const s = Array.from({ length: 20 }, () => "<a\u{E000}\u{E001}\u{E002}!-/"[Math.floor(Math.random() * 10)]).join("");
    assert.strictEqual(rt.unescapeText(bs.escapeText(s)), s);
    assert.strictEqual(bs.escapeText(s), rt.escapeText(s));
  }
});

test("글 파일에 CR 이나 NUL 이 있으면 base64 로 넣음(파서 줄바꿈 정규화 회피)", (t) => {
  const dir = mkSite(t, { "index.html": PAGE("", "<script src=\"w.js\"></script>"), "w.js": "a\r\nb", "n.txt": "x\0y" });
  const files = blocks(run(dir).html, "file");
  assert.strictEqual(files["w.js"].enc, "base64");
  assert.strictEqual(Buffer.from(files["w.js"].raw, "base64").toString(), "a\r\nb");
  assert.strictEqual(files["n.txt"].enc, "base64");
});

test("new URL 세 꼴: currentScript 꼴 치환, document.baseURI 꼴 유지, 페이지 .html 유지", (t) => {
  const js = [
    "var a = new URL(\"../img/a.png\", document.currentScript && document.currentScript.tagName.toUpperCase() === \"SCRIPT\" && document.currentScript.src || document.baseURI).href;",
    "var b = new URL(\"img/b.png\", document.baseURI);",
    "var c = new URL(\"../pages/p.html\", document.currentScript.src);",
    "var d = new URL('../img/b.png#frag', document.currentScript.src);"
  ].join("\n");
  const dir = mkSite(t, { "index.html": PAGE("", "<script src=\"js/app.js\"></script>"), "pages/p.html": PAGE(),
    "js/app.js": js, "img/a.png": PNG, "img/b.png": PNG });
  const { report, html } = run(dir, ["--pages", "pages/p.html"]);
  const out = blocks(html, "file")["js/app.js"].text;
  assert.ok(out.includes("var a = new URL(__mock.asset(\"img/a.png\")).href;"));
  assert.ok(out.includes("var b = new URL(\"img/b.png\", document.baseURI);"));
  assert.ok(out.includes("var c = new URL(\"../pages/p.html\", document.currentScript.src);"));
  assert.ok(out.includes("var d = new URL(__mock.asset(\"img/b.png\") + \"#frag\");"));
  assert.strictEqual(report.rewrites.newUrlCurrentScript, 2);
  assert.strictEqual(report.rewrites.keptBaseUri, 1);
  assert.strictEqual(report.rewrites.keptPage, 1);
});

test("import.meta.url 꼴 치환과 / 루트 주소 정규화", (t) => {
  const js = "export const u = new URL(\"./font/x.woff2\", import.meta.url);\nexport const r = new URL(\"/img/a.png\", import.meta.url);\n";
  const dir = mkSite(t, { "index.html": PAGE("", "<script type=\"module\" src=\"/assets/app.js\"></script><img src=\"/img/a.png\">"),
    "assets/app.js": js, "assets/font/x.woff2": PNG, "img/a.png": PNG });
  const { report, html } = run(dir);
  const out = blocks(html, "file")["assets/app.js"].text;
  assert.ok(out.includes("new URL(__mock.asset(\"assets/font/x.woff2\"))"));
  assert.ok(out.includes("new URL(__mock.asset(\"img/a.png\"))"));
  assert.strictEqual(report.rewrites.importMetaUrl, 2);
  const tpl = blocks(html, "page")["index.html"].text;
  assert.ok(tpl.includes("data-mock-src=\"assets/app.js\"") && tpl.includes("<img data-mock-res-src=\"img/a.png\" data-mock-raw-src=\"/img/a.png\">"));
});

test("페이지 링크는 query 상대 주소, 조각 링크와 내려받기 자리표", (t) => {
  const body = "<a href=\"about.html?x=1#top\">소개</a><a href=\"sub/p.html\">하위</a><a href=\"#tab2\">탭</a>" +
    "<a href=\"about.html?x=1#\">끝 조각</a><a href=\"files/안내 문서.txt\" download>받기</a>";
  const dir = mkSite(t, { "index.html": PAGE("", body), "about.html": PAGE(), "sub/p.html": PAGE("", "<a href=\"../index.html\">홈</a>"),
    "files/안내 문서.txt": "안내" });
  const { report, html } = run(dir, ["--pages", "about.html,sub/p.html"]);
  const pages = blocks(html, "page");
  const idx = pages["index.html"].text;
  assert.ok(idx.includes("<a href=\"?x=1&amp;__mp=about.html#top\">"));
  assert.ok(idx.includes("<a href=\"?x=1&amp;__mp=about.html#\">"));
  assert.ok(idx.includes("<a href=\"?__mp=sub/p.html\">"));
  assert.ok(idx.includes("<a href=\"#tab2\">"));
  assert.ok(idx.includes("<a data-mock-res-href=\"files/안내 문서.txt\" download>"));
  assert.ok(pages["sub/p.html"].text.includes("<a href=\"?__mp=index.html\">"));
  assert.strictEqual(rt.pageLink("about.html", "x=1", "#top"), bs.pageLink("about.html", "x=1", "#top"));
  assert.strictEqual(report.rewrites.pageLinks, 4);
});

test("따옴표 없는 속성 값은 = 와 따옴표가 들어 있어도 끝까지 읽음. 값 끝의 / 는 값의 일부", (t) => {
  const body = "<a href=d.html?id=5>1</a><a href=d.html?id=5&tab=2#top class=b>2</a><img src=a.png onclick=location.href='d.html?id=3'><a href=sub/>3</a><img src=a.png />";
  const dir = mkSite(t, { "index.html": PAGE("", body), "d.html": PAGE(), "sub/index.html": PAGE(), "a.png": PNG });
  const tpl = blocks(run(dir, ["--pages-auto"]).html, "page")["index.html"].text;
  const want = ["<a href=\"?id=5&amp;__mp=d.html\">1</a>", "<a href=\"?id=5&amp;tab=2&amp;__mp=d.html#top\" class=b>2</a>",
    "<img data-mock-res-src=\"a.png\" onclick=location.href='d.html?id=3'>", "<a href=\"?__mp=sub/index.html\">3</a>", "<img data-mock-res-src=\"a.png\" />"];
  assert.ok(tpl.includes(want.join("")), tpl);
});

test("폴더 주소 링크(/, ./, sub/, ../)는 그 폴더의 index.html 페이지로. index.html 이 없으면 없는 파일 경고", (t) => {
  const dir = mkSite(t, { "index.html": PAGE("", "<a href=\"sub/?a=1#t\">s</a><a href=\"none/\">n</a>"),
    "sub/index.html": PAGE("", "<a href=\"/\">r</a><a href=\"./\">d</a><a href=\"../\">u</a>") });
  const { report, html } = run(dir, ["--pages-auto"]);
  const pages = blocks(html, "page");
  assert.ok(pages["index.html"].text.includes("<a href=\"?a=1&amp;__mp=sub/index.html#t\">s</a><a href=\"none/\">n</a>"), pages["index.html"].text);
  assert.ok(pages["sub/index.html"].text.includes("<a href=\"?__mp=index.html\">r</a><a href=\"?__mp=sub/index.html\">d</a><a href=\"?__mp=index.html\">u</a>"));
  assert.deepStrictEqual(report.warnings.filter((w) => w.code === "missing-file").map((w) => [w.file, w.items]), [["index.html", ["none/"]]]);
});

test("base 요소: 주소를 그 경로 기준으로 풀고 href 만 떼어 원래 글로 남김. 처음 것만 쓰고, 바깥 주소면 멈춤", (t) => {
  const head = "<base target=\"_self\"><base href=\"../\" target=\"_self\"><base href=\"/x/\"><link rel=\"stylesheet\" href=\"a.css\">";
  const files = { "index.html": PAGE("<base href=\"/\">", "<a href=\"#/list\">h</a>"), "a.css": BIG_CSS, "a.png": PNG,
    "sub/p.html": PAGE(head, "<img src=\"a.png\"><a href=\"./\">i</a><a href=\"sub/p.html\">p</a>"), "c.html": PAGE() };
  const { html } = run(mkSite(t, files), ["--pages", "sub/p.html,c.html"]);
  const pages = blocks(html, "page");
  assert.ok(pages["index.html"].text.includes("<base data-mock-raw-href=\"/\">") && pages["index.html"].text.includes("<a href=\"#/list\">"));
  const sub = pages["sub/p.html"].text;
  assert.ok(sub.includes("<base target=\"_self\"><base data-mock-raw-href=\"../\" target=\"_self\"><base data-mock-raw-href=\"/x/\"></head>"), sub);
  assert.ok(sub.includes("<img data-mock-res-src=\"a.png\"><a href=\"?__mp=index.html\">i</a><a href=\"?__mp=sub/p.html\">p</a>"), sub);
  assert.deepStrictEqual(configOf(html).pages, { "index.html": { base: "", css: [] }, "sub/p.html": { base: "", css: ["a.css"] }, "c.html": { css: [] } });
  const out = mkSite(t, { "index.html": PAGE("<base href=\"https://app.example.test/\">", "<a href=\"b.html\">b</a>"), "b.html": PAGE() });
  assert.match(cli(out).stderr, /바깥 주소가 있음[\s\S]*index\.html href: https:\/\/app\.example\.test\//);
  const dropped = blocks(run(out, ["--external", "drop", "--pages", "b.html"]).html, "page")["index.html"].text;
  assert.ok(dropped.includes("<base></head>") && dropped.includes("<a href=\"?__mp=b.html\">"), dropped);
});

test("자리표로 바꾼 주소의 원래 글이 경로와 다르면 data-mock-raw- 속성으로 남김", (t) => {
  const body = "<img src=\"../img/a.png\"><img src=\"/img/a.png?v=1&amp;w=2\" srcset=\"../img/a.png 2x\"><script src=\"../app.js?v=3\"></script><img src=\"b.png\">";
  const dir = mkSite(t, { "index.html": PAGE("", "<img src=\"img/a.png\">"), "sub/p.html": PAGE("", body), "img/a.png": PNG, "sub/b.png": PNG, "app.js": "1" });
  const pages = blocks(run(dir, ["--pages", "sub/p.html"]).html, "page");
  assert.ok(pages["index.html"].text.includes("<img data-mock-res-src=\"img/a.png\">"));
  const sub = pages["sub/p.html"].text;
  assert.ok(sub.includes("<img data-mock-res-src=\"img/a.png\" data-mock-raw-src=\"../img/a.png\">"), sub);
  assert.ok(sub.includes("<img data-mock-res-src=\"img/a.png\" data-mock-raw-src=\"/img/a.png?v=1&amp;w=2\" " +
    "data-mock-res-srcset=\"img/a.png 2x\" data-mock-raw-srcset=\"../img/a.png 2x\">"), sub);
  assert.ok(sub.includes("<script data-mock-src=\"app.js\" data-mock-raw-src=\"../app.js?v=3\">"), sub);
  assert.ok(sub.includes("<img data-mock-res-src=\"sub/b.png\" data-mock-raw-src=\"b.png\">"), sub);
});

test("CSS: url() 은 변수로, @font-face 는 정적 자원 블록으로, url(#...) 은 그대로", (t) => {
  const css = BIG_CSS + "@font-face { font-family: F; src: url(\"../fonts/f.woff2\") format(\"woff2\"); }\n" +
    ".a { background: url(../img/bg.png) no-repeat; }\n.b { fill: url(#grad); }\n.c { background-image: url('../img/bg.png'); }\n";
  const dir = mkSite(t, { "index.html": PAGE("<link rel=\"stylesheet\" href=\"css/s.css\">"), "css/s.css": css,
    "fonts/f.woff2": PNG, "img/bg.png": PNG });
  const { report, html } = run(dir);
  const design = styleOf(html, "css/s.css");
  const assets = assetOf(html, "css/s.css");
  assert.doesNotMatch(design, /data:|@font-face \{|\.png|\.woff2/);
  assert.match(design, /\.a \{ background: var\(--mock-asset-img-bg-png\) no-repeat; \}/);
  assert.match(design, /\.b \{ fill: url\(#grad\); \}/);
  assert.match(design, /\.c \{ background-image: var\(--mock-asset-img-bg-png\); \}/);
  assert.match(assets, /@font-face \{ font-family: F; src: url\("data:font\/woff2;base64,/);
  assert.match(assets, /:root\{--mock-asset-img-bg-png:url\("data:image\/png;base64,/);
  assert.deepStrictEqual(report.designBlocks[0], { src: "css/s.css", bytes: Buffer.byteLength(design.slice(1, -1)), urlVars: 2, fontFacesMoved: 1, fragmentUrls: 1 });
  assert.strictEqual(report.vfs.omittedCssOnly, 2);
});

test("CSS: image-set 의 따옴표 주소도 변수로. type() 의 글, content 의 글, 주석은 그대로. 바깥 주소와 없는 파일도 url() 처럼 다룸", (t) => {
  const css = ".a{background:image-set(\"i.png\" 1x, /* \"no.png\" */ 'j.png?v=2' type(\"image/png\") 2x)}\n.b::before{content:\"i.png\" \"image-set(\"}\n" +
    ".c{background:-webkit-image-set( url(i.png) 1x, \"none.png\" 2x) , url(j.png)}\n";
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": css + BIG_CSS, "i.png": PNG, "j.png": PNG });
  const { report, html } = run(dir);
  const design = styleOf(html, "a.css");
  assert.ok(design.includes("image-set(var(--mock-asset-i-png) 1x, /* \"no.png\" */ var(--mock-asset-j-png) type(\"image/png\") 2x)"), design);
  assert.ok(design.includes("content:\"i.png\" \"image-set(\""), design);
  assert.ok(design.includes("-webkit-image-set( var(--mock-asset-i-png) 1x, \"none.png\" 2x) , var(--mock-asset-j-png)"), design);
  assert.deepStrictEqual(codeOf(report, "css-missing-url").map((w) => w.items), [["none.png"]]);
  assert.deepStrictEqual(report.unreferenced, []);
  const failed = runStatic(html).checks.filter((c) => !c.ok).map((c) => c.name);
  assert.deepStrictEqual(failed, ["single-file", "design-no-asset-url"], "없는 파일의 주소는 url() 처럼 정적 검사가 잡음");
  const out = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": ".a{background:image-set(\"https://example.test/x.png\" 1x)}\n" + BIG_CSS });
  assert.match(cli(out).stderr, /바깥 주소가 있음\(1건\)[\s\S]*https:\/\/example\.test\/x\.png/);
});

test("CSS: @supports 조건 안의 image-set 글은 부르지 않는 이름이라 그대로 두고, 그 블록 안의 것은 변수로", (t) => {
  const cond = "@supports (background: image-set(\"x.png\" 1x)) and (not (background: -webkit-image-set('https://example.test/y.png' 1x)))";
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": cond + " {\n.a{background:image-set(\"i.png\" 1x)}\n}\n" + BIG_CSS, "i.png": PNG });
  const { report, html } = run(dir);
  const design = styleOf(html, "a.css");
  assert.ok(design.includes(cond + " {\n.a{background:image-set(var(--mock-asset-i-png) 1x)}"), design);
  assert.deepStrictEqual(codeOf(report, "css-missing-url"), []);
  assert.deepStrictEqual(runStatic(html).checks.filter((c) => !c.ok), []);
});

test("@import 는 가져온 파일을 앞 블록으로 펼침", (t) => {
  const dir = mkSite(t, { "index.html": PAGE("<link rel=\"stylesheet\" href=\"main.css\">"),
    "main.css": "@import url(\"base.css\");\n" + BIG_CSS, "base.css": ":root { --brand: #0055aa; }\n" });
  const { report, html } = run(dir);
  assert.deepStrictEqual(report.designBlocks.map((b) => b.src), ["base.css", "main.css"]);
  assert.deepStrictEqual(configOf(html).pages["index.html"].css, ["base.css", "main.css"]);
  assert.doesNotMatch(styleOf(html, "main.css"), /@import/);
  assert.ok(html.indexOf("<style data-src=\"base.css\">") < html.indexOf("<style data-src=\"main.css\">"));
});

test("상대 청크 import 가 남으면 종료 1 과 번들러 안내", (t) => {
  const dir = mkSite(t, { "index.html": PAGE("", "<script type=\"module\" src=\"app.js\"></script>"),
    "app.js": "const m = await import(\"./chunk-1.js\");\n", "chunk-1.js": "export default 1;\n" });
  const r = cli(dir);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /inlineDynamicImports/);
  assert.match(r.stderr, /LimitChunkCountPlugin/);
  assert.match(r.stderr, /bundlers\.md/);
  const s = bs.scanImports("import a from \"./a.js\";export{b}from'../b.js';x.import(\"./no\");import(e.module);import(\"https://x/y.js\")");
  assert.deepStrictEqual(s, { relative: ["./a.js", "../b.js"], expr: 2 });
});

test("식 인자 import() 는 경고 dynamic-import-expr", (t) => {
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>", "<script src=\"app.js\"></script>"), "a.css": BIG_CSS,
    "app.js": "function f(e){ return import(e.module); }\n" });
  const { report } = run(dir, ["--clock", "off"]);
  assert.deepStrictEqual(report.warnings, [{ code: "dynamic-import-expr", file: "app.js", count: 1 }]);
});

test("--external fail 은 종료 1, drop 은 속성을 지우고 셈", (t) => {
  const body = "<img src=\"https://example.invalid/x.png\"><a href=\"//cdn.example.invalid/y\">y</a>";
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>", body), "a.css": BIG_CSS });
  const r = cli(dir);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /바깥 주소가 있음\(2건\)/);
  const { report, html } = run(dir, ["--external", "drop"]);
  assert.strictEqual(report.rewrites.externalDropped, 2);
  const tpl = blocks(html, "page")["index.html"].text;
  assert.ok(tpl.includes("<img>") && tpl.includes("<a>y</a>"));
  assert.strictEqual(cli(dir, ["--external", "keep"]).status, 2);
});

test("--external keep-links 는 http, https 의 a 와 area 의 href 만 남기고 셈. 자원과 그 밖의 바깥 주소는 종료 1. 정적 검사는 남긴 링크를 자원으로 세지 않음", (t) => {
  const links = "<a class=x href='https://help.example.test/a?b=1&amp;c=2'>도움말</a><map name=m><area href=\"HTTP://example.test/\"></map><a href=\"b.html\">b</a>";
  const site = (body) => mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>", body), "b.html": PAGE("", links), "a.css": BIG_CSS });
  const args = ["--pages", "b.html", "--external", "keep-links"];
  const { report, html } = run(site(links), args);
  assert.deepStrictEqual([report.rewrites.externalLinksKept, report.rewrites.externalDropped], [4, 0]);
  const pages = blocks(html, "page");
  Object.keys(pages).forEach((p) => assert.ok(pages[p].text.includes(links.replace("\"b.html\"", "\"?__mp=b.html\"")), pages[p].text));
  const single = runStatic(html).checks.find((c) => c.name === "single-file");
  assert.deepStrictEqual([single.ok, single.count, single.links], [true, 0, 4]);
  const kept = cli(site(links), ["--pages", "b.html"]);
  assert.strictEqual(kept.status, 1);
  assert.match(kept.stderr, /바깥 주소가 있음\(4건\).*--external drop.*--external keep-links/);
  const bad = ["<img src=\"https://example.test/x.png\">", "<svg><image href=\"https://example.test/x.png\"/></svg>", "<a href=\"//cdn.example.test/y\">y</a>",
    "<a href=\"ftp://example.test/\">f</a>", "<img srcset=\"https://example.test/x.png 2x\">", "<base href=\"https://example.test/\">", "<link rel=icon href=https://example.test/i.png>"];
  bad.forEach((tag) => {
    const r = cli(site(links + tag), args);
    assert.strictEqual(r.status, 1, tag);
    assert.match(r.stderr, /바깥 주소가 있음\(1건\)/, tag);
  });
});

test("앱이 fetch 하는 페이지의 원래 글: 틀에서 바꾼 태그만 설정 pageEdits 에 적음. drop 으로 지운 바깥 주소는 되살리지 않음", (t) => {
  const part = "<link rel=stylesheet href=a.css>\r\n<nav><a href='b.html?x=1#y'>b</a><img src=../site/img/a.png alt=\"<글>\"><script src=\"app.js\"></script>\uE000</nav><img class=c src=https://example.test/x.png>";
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "part.html": part, "b.html": PAGE(), "a.css": BIG_CSS, "site/img/a.png": PNG, "app.js": "1" });
  const { html } = run(dir, ["--pages-auto", "--external", "drop"]);
  const cfg = configOf(html);
  const tpl = blocks(html, "page")["part.html"].text;
  let at = 0;
  const source = cfg.pageEdits["part.html"].map(([from, len, old]) => { const head = tpl.slice(at, from); at = from + len; return head + old; }).join("") + tpl.slice(at);
  assert.strictEqual(source, part.replace("\r\n", "\n").replace(" src=https://example.test/x.png", ""));
  assert.strictEqual(cfg.pageEdits["b.html"], undefined);
  assert.doesNotMatch(html, /https:\/\/example\.test/);
});

test("앱이 fetch 하는 페이지를 위해 늘어나는 크기는 바꾼 태그만큼. 글이 많은 페이지를 두 번 넣지 않음", (t) => {
  const row = (i) => "<tr><td>" + "가".repeat(200) + "</td><td><a href=\"b.html?id=" + i + "\">보기</a></td></tr>";
  const body = "<table>" + Array.from({ length: 2000 }, (_, i) => row(i)).join("") + "</table>";
  const { html } = run(mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>", body), "b.html": PAGE(), "a.css": BIG_CSS }), ["--pages-auto"]);
  const extra = Buffer.byteLength(JSON.stringify(configOf(html).pageEdits));
  assert.ok(extra < Buffer.byteLength(body) * 0.1, String(extra / Buffer.byteLength(body)));
});

test("doctype 이 다르면 경고 doctype-mismatch", (t) => {
  const dir = mkSite(t, { "index.html": "<html><head><link rel=stylesheet href=a.css></head><body>쿼크</body></html>",
    "ok.html": "<!doctype html><html><body>x</body></html>", "a.css": BIG_CSS });
  const { report } = run(dir, ["--pages", "ok.html"]);
  assert.deepStrictEqual(report.warnings.filter((w) => w.code === "doctype-mismatch").map((w) => w.file), ["index.html"]);
});

test("디자인 블록이 작으면 경고 design-small", (t) => {
  const small = mkSite(t, { "index.html": PAGE("<link rel=\"stylesheet\" href=\"a.css\">"), "a.css": ".a{color:red}" });
  const { bytes } = run(small).report.warnings.find((w) => w.code === "design-small");
  assert.ok(bytes > 0 && cli(small, []).stderr.includes("경고 design-small 1건 " + bytes + "바이트\n"));
  const inline = mkSite(t, { "index.html": PAGE("<link rel=\"stylesheet\" href=\"a.css\"><style>" + BIG_CSS.repeat(12) + "</style>"), "a.css": BIG_CSS });
  assert.ok(run(inline).report.warnings.some((w) => w.code === "design-small"));
  const big = mkSite(t, { "index.html": PAGE("<link rel=\"stylesheet\" href=\"a.css\">"), "a.css": BIG_CSS });
  assert.ok(!run(big).report.warnings.some((w) => w.code === "design-small"));
});

test("--exclude 글롭과 기본 제외(**/*.map, **/.DS_Store)", (t) => {
  assert.ok(bs.globToRegExp("**/OFL-NotoSansKR.md").test("fonts/OFL-NotoSansKR.md") && bs.globToRegExp("**/OFL-NotoSansKR.md").test("OFL-NotoSansKR.md"));
  assert.ok(bs.globToRegExp("favicon-dashboard/**").test("favicon-dashboard/a/b.png"));
  assert.ok(!bs.globToRegExp("sub/*.html").test("sub/x/y.html"));
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>", "<script src=\"app.js\"></script>"), "a.css": BIG_CSS,
    "app.js": "1", "app.js.map": "{}", ".DS_Store": "x", "skip/me.txt": "x", "keep/me.txt": "x" });
  const files = Object.keys(blocks(run(dir, ["--exclude", "skip/**"]).html, "file"));
  assert.deepStrictEqual(files.sort(), ["app.js", "keep/me.txt"]);
  const r = cli(dir, ["--exclude", "index.html"]);
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /진입 페이지를 읽을 수 없음/);
});

test("참조 없음 목록: 이름이 어디에도 안 나오는 파일만", (t) => {
  const js = "get('/api/items'); var area = 'branch'; load('data/' + area + '.js');\n";
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>", "<script src=\"app.js\"></script>"), "a.css": BIG_CSS,
    "app.js": js, "data/items.json": "[]", "data/branch.js": "1", "LICENSE.txt": "LICENSE 원문 LICENSE", "orphan.png": PNG });
  const { report } = run(dir);
  assert.deepStrictEqual(report.unreferenced.sort(), ["LICENSE.txt", "orphan.png"]);
});

test("보고 JSON 형식과 크기 경고(--max-mb)", (t) => {
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": BIG_CSS });
  const rep = path.join(dir, "rep.json");
  const r = cli(dir, ["--max-mb", "0.001", "--report", rep]);
  assert.strictEqual(r.status, 0);
  const last = lastJson(r);
  assert.strictEqual(last.tool, "build-single");
  assert.strictEqual(last.exit, 0);
  assert.ok(last.warnings.indexOf("size-over") >= 0);
  const report = JSON.parse(fs.readFileSync(rep, "utf8"));
  for (const k of ["out", "bytes", "pages", "designBlocks", "assetBlock", "vfs", "rewrites", "unreferenced", "warnings"]) assert.ok(k in report, k);
  for (const k of ["js", "img", "font", "pdf", "other"]) assert.ok(k in report.vfs.byType, k);
});

test("설정: 응답 표와 시계(recorded, off, ISO)", (t) => {
  const mock = { version: 1, clock: { recorded: "2026-05-28T09:00:00.000Z" }, apiPrefixes: ["/api"], routes: [{ method: "GET", path: "/api/a", query: "", seq: [] }] };
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": BIG_CSS, "../mock.json": JSON.stringify(mock) });
  const mp = path.join(dir, "mock.json");
  const cfg = configOf(run(dir, ["--mock", mp]).html);
  assert.deepStrictEqual(cfg.mock, { apiPrefixes: ["/api"], routes: mock.routes });
  fs.writeFileSync(mp, JSON.stringify(Object.assign({ pageOrigin: "https://a.example.test" }, mock)));
  assert.strictEqual(configOf(run(dir, ["--mock", mp]).html).mock.pageOrigin, "https://a.example.test");
  assert.strictEqual(cfg.clock, "2026-05-28T09:00:00.000Z");
  assert.strictEqual(configOf(run(dir, ["--mock", mp, "--clock", "off"]).html).clock, null);
  assert.strictEqual(configOf(run(dir, ["--clock", "2026-12-08T10:00:00+09:00"]).html).clock, "2026-12-08T01:00:00.000Z");
  assert.strictEqual(cli(dir, ["--clock", "어제"]).status, 2);
});

test("link 의 media 와 alternate stylesheet 는 설정 css 항목에 남음", (t) => {
  const head = "<link rel=\"stylesheet\" href=\"main.css\"><link rel=\"stylesheet\" media=\"print\" href=\"print.css\">" +
    "<link rel=\"alternate stylesheet\" title=\"dark\" href=\"dark.css\"><link rel=\"stylesheet\" media=\"all\" href=\"all.css\">";
  const dir = mkSite(t, { "index.html": PAGE(head), "main.css": BIG_CSS, "print.css": "body{display:none}",
    "dark.css": "body{background:#000}", "all.css": "p{margin:0}" });
  const { report, html } = run(dir);
  assert.deepStrictEqual(configOf(html).pages["index.html"].css,
    ["main.css", { src: "print.css", media: "print" }, { src: "dark.css", alternate: true }, "all.css"]);
  assert.deepStrictEqual(report.designBlocks.map((b) => b.src), ["main.css", "print.css", "dark.css", "all.css"]);
  assert.deepStrictEqual(report.pages[0].css, ["main.css", "print.css", "dark.css", "all.css"]);
});

test("@import 로 가져온 블록은 가져오는 link 의 media 를 물려받음", (t) => {
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=main.css><link rel=stylesheet media=print href=p.css>"),
    "main.css": BIG_CSS, "p.css": "@import \"p-base.css\";\nbody{color:red}", "p-base.css": "h1{color:red}" });
  const css = configOf(run(dir).html).pages["index.html"].css;
  assert.deepStrictEqual(css, ["main.css", { src: "p-base.css", media: "print" }, { src: "p.css", media: "print" }]);
});

const cssOf = (t, head, files) => {
  const { report, html } = run(mkSite(t, Object.assign({ "index.html": PAGE(head), "a.css": BIG_CSS }, files)));
  return { css: configOf(html).pages["index.html"].css, warned: codeOf(report, "css-onload").map((w) => w.items), tpl: blocks(html, "page")["index.html"].text,
    files: Object.keys(blocks(html, "file")) };
};

test("onload 로 늦게 켜는 CSS 는 켜진 뒤의 media 와 rel 로 적음. 읽지 못한 onload 는 경고 css-onload", (t) => {
  const print = (code) => "<link rel=\"stylesheet\" href=\"a.css\" media=\"print\" onload=\"" + code + "\">";
  const preload = (code) => "<link rel=\"preload\" as=\"style\" href=\"a.css\" onload=\"" + code + "\">";
  const noscript = "<noscript><link rel=\"stylesheet\" href=\"a.css\"></noscript>";
  [print("this.media='all'"), print("this.media=&quot;all&quot;") + noscript, print("this.onload=null;this.media='all';"), print("if(media!='all')media='all'"),
    print("if (this.media !== 'all') { this.media = 'all'; }"), print("this.removeAttribute('media')"), print("this.setAttribute('media', 'all')"),
    print("event.target.media=''"), preload("this.onload=null;this.rel='stylesheet'") + noscript, preload("this.rel='stylesheet'"),
    "<link rel=\"alternate stylesheet\" title=\"x\" href=\"a.css\" onload=\"this.rel='stylesheet'\">"]
    .forEach((head) => {
      const r = cssOf(t, head);
      assert.deepStrictEqual([r.css, r.warned], [["a.css"], []], head);
      assert.doesNotMatch(r.tpl.replace(/<noscript>.*?<\/noscript>/, ""), /<link/, head);
    });
  assert.deepStrictEqual(cssOf(t, print("this.media='screen and (min-width: 1px)'")).css, [{ src: "a.css", media: "screen and (min-width: 1px)" }]);
  ["turnOn(this)", "this.media=this.dataset.media", "other.media='all'", "if(media=='all')done()"].forEach((code) => {
    const r = cssOf(t, print(code));
    assert.deepStrictEqual([r.css, r.warned], [[{ src: "a.css", media: "print" }], [["a.css"]]], code);
  });
  const both = cssOf(t, print("this.media='all';ready()"));
  assert.deepStrictEqual([both.css, both.warned], [["a.css"], [["a.css"]]]);
  // 함수로 켜는 preload 는 link 로 남아 함수가 켬. 디자인 블록이 없다는 것을 경고로 알림
  const call = cssOf(t, preload("on(this)") + noscript);
  assert.deepStrictEqual([call.css, call.warned, call.files], [[], [["a.css"]], ["a.css"]]);
  assert.match(call.tpl, /<link rel="preload" as="style" data-mock-res-href="a\.css"[^>]* onload="on\(this\)">/);
  assert.deepStrictEqual(cssOf(t, "<link rel=preload as=style href=a.css>").warned, []);
});

test("noscript 안의 link 는 적용하지 않고 글로 남김. 그 밖의 link 와 섞지 않고, 거기서만 부르는 CSS 는 내장 파일로 남음", (t) => {
  const r = cssOf(t, "<link rel=stylesheet href=a.css media=print><noscript><link rel=stylesheet href=a.css><link rel=stylesheet href=no.css></noscript><link rel=stylesheet href=b.css>",
    { "no.css": "p{color:red}", "b.css": "b{color:red}" });
  assert.deepStrictEqual(r.css, [{ src: "a.css", media: "print" }, "b.css"]);
  assert.deepStrictEqual(r.files, ["no.css"]);
  assert.match(r.tpl, /<noscript><link [^>]*data-mock-res-href="a\.css"[^>]*><link [^>]*data-mock-res-href="no\.css"[^>]*><\/noscript>/);
});

test("같은 CSS 를 여러 번 부르면 media 를 합치고, 하나라도 없으면 없음. 앞의 것을 덮는 link 의 자리로 옮김. @import 로 닿는 것도 같음", (t) => {
  const link = (href, more) => "<link rel=stylesheet href=" + href + " " + (more || "") + ">";
  const files = { "b.css": "b{color:red}", "base.css": "i{color:red}", "p.css": "@import 'base.css';p{color:red}", "m.css": "@import 'base.css';u{color:red}",
    "deep.css": "@import 'base.css';@import 'b.css';@import 'm.css';", "loop.css": "@import 'loop2.css';", "loop2.css": "@import 'loop.css';" };
  const cases = [
    [link("a.css", "media=print") + link("b.css") + link("a.css"), ["b.css", "a.css"]],
    [link("a.css") + link("b.css") + link("a.css", "media=print"), ["a.css", "b.css"]],
    [link("a.css", "media=print") + link("b.css") + link("a.css", "media=screen"), ["b.css", { src: "a.css", media: "print, screen" }]],
    [link("a.css", "media=screen") + link("b.css") + link("a.css", "media=print"), [{ src: "a.css", media: "screen, print" }, "b.css"]],
    [link("a.css", "media=print") + link("b.css") + link("a.css", "media=print"), ["b.css", { src: "a.css", media: "print" }]],
    [link("a.css") + link("b.css") + link("a.css"), ["b.css", "a.css"]],
    [link("a.css") + link("b.css") + link("a.css", "media=screen"), ["b.css", "a.css"]],
    [link("a.css", "media='(min-width:9px)'") + link("b.css") + link("a.css", "media='(min-width:9px)'"), ["b.css", { src: "a.css", media: "(min-width:9px)" }]],
    [link("a.css", "media=screen") + link("b.css") + link("a.css", "media='(min-width:9px)'"), [{ src: "a.css", media: "screen, (min-width:9px)" }, "b.css"]],
    ["<link rel='alternate stylesheet' title=x href=a.css>" + link("a.css"), ["a.css"]],
    [link("a.css") + "<link rel='alternate stylesheet' title=x href=a.css>", ["a.css"]],
    [link("p.css", "media=print") + link("b.css") + link("m.css"), [{ src: "p.css", media: "print" }, "b.css", "base.css", "m.css"]],
    [link("m.css") + link("base.css", "media=print"), ["base.css", "m.css"]],
    [link("p.css") + link("m.css"), ["p.css", "base.css", "m.css"]],
    [link("deep.css"), ["b.css", "base.css", "m.css", "deep.css"]],
    [link("loop.css"), ["loop2.css", "loop.css"]]
  ];
  cases.forEach(([head, want]) => assert.deepStrictEqual(cssOf(t, head, files).css, want, head));
});

test("인라인 style 이 디자인 link 보다 앞이면 경고 inline-style-before-link", (t) => {
  const dir = mkSite(t, { "index.html": PAGE("<style>.a{color:red}</style><link rel=stylesheet href=a.css>"),
    "ok.html": PAGE("<link rel=stylesheet href=a.css><style>.a{color:red}</style>"), "a.css": BIG_CSS });
  const { report } = run(dir, ["--pages", "ok.html"]);
  assert.deepStrictEqual(report.warnings.filter((w) => w.code === "inline-style-before-link").map((w) => [w.file, w.items]),
    [["index.html", ["a.css"]]]);
  // 스크립트가 켜진 브라우저가 쓰지 않는 noscript 안의 style 은 세지 않음(순서도 크기도)
  const quiet = run(mkSite(t, { "index.html": PAGE("<noscript><style>" + "p{color:red}".repeat(3000) + "</style></noscript><link rel=stylesheet href=a.css>"), "a.css": BIG_CSS }));
  assert.deepStrictEqual(quiet.report.warnings.map((w) => w.code), ["clock-missing"]);
});

test("@import 를 쓰는 디자인 블록은 가져온 블록을 적용 순서로 설정 cssImports 에 적음", (t) => {
  const files = { "index.html": PAGE("<link rel=stylesheet href=a.css><link rel=stylesheet href=deep.css>"), "a.css": BIG_CSS,
    "deep.css": "@import 'base.css';@import 'b.css';@import 'm.css';", "m.css": "@import 'base.css';u{color:red}", "b.css": "b{color:red}", "base.css": "i{color:red}" };
  assert.deepStrictEqual(configOf(run(mkSite(t, files)).html).cssImports, { "deep.css": ["b.css", "base.css", "m.css"], "m.css": ["base.css"] });
  assert.ok(!("cssImports" in configOf(run(mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": BIG_CSS })).html)));
});

test("CSS url() 의 조각(#v2)은 변수 값에 남김", (t) => {
  const css = BIG_CSS + ".s{background:url(img/sprite.svg#v2)} .t{background:url(img/sprite.svg#v3)} .u{background:url(img/sprite.svg)}";
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": css,
    "img/sprite.svg": "<svg xmlns=\"http://www.w3.org/2000/svg\"/>" });
  const { html } = run(dir);
  const design = styleOf(html, "a.css");
  const assets = assetOf(html, "a.css");
  const names = design.match(/var\(--mock-asset-[^)]+\)/g);
  assert.strictEqual(new Set(names.filter((n) => n !== "var(--mock-asset-이름)")).size, 3);
  assert.match(assets, /:url\("data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+#v2"\)/);
  assert.match(assets, /:url\("data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+#v3"\)/);
  assert.match(assets, /:url\("data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+"\)/);
});

test("@media, @supports 안 @font-face 는 감싼 규칙과 함께 정적 자원 블록으로", (t) => {
  const css = BIG_CSS + "/* { 주석 안 괄호 */ @media print { @font-face { font-family: P; src: url(f.woff2); } .x{color:red} }\n" +
    "@supports (display: grid) { @media (min-width: 10px) { @font-face { font-family: Q; src: url(f.woff2); } } }\n" +
    "@font-face { font-family: R; src: url(f.woff2); }";
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": css, "f.woff2": PNG });
  const { html } = run(dir);
  const assets = assetOf(html, "a.css");
  assert.match(assets, /^@media print\{@font-face \{ font-family: P; src: url\("data:font\/woff2;base64,/);
  assert.match(assets, /\n@supports \(display: grid\)\{@media \(min-width: 10px\)\{@font-face \{ font-family: Q;[^}]*\}\}\}\n/);
  assert.match(assets, /\n@font-face \{ font-family: R;/);
  assert.match(styleOf(html, "a.css"), /@media print \{  \.x\{color:red\} \}/);
});

test("--out, --report 가 사이트 폴더 안이면 다시 빌드할 때 목록에서 뺌", (t) => {
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": BIG_CSS, "keep.txt": "x" });
  const site = path.join(dir, "site");
  const args = [site, "--entry", "index.html", "--out", path.join(site, "dist", "one.html"), "--report", path.join(site, "rep.json")];
  for (let i = 0; i < 2; i++) assert.strictEqual(spawnSync(process.execPath, [BS].concat(args), { encoding: "utf8" }).status, 0);
  const files = Object.keys(blocks(fs.readFileSync(path.join(site, "dist", "one.html"), "utf8"), "file"));
  assert.deepStrictEqual(files, ["keep.txt"]);
});

test("데모 앱 빌드: 디자인 블록 2, 페이지 3, 참조 없음 0", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bs-demo-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const opts = bs.readArgs([path.join(here, "fixtures", "demo-spa"), "--entry", "index.html", "--pages", "about.html,sub/page.html",
    "--exclude", "**/OFL-NotoSansKR.md", "--exclude", "sub/leak.html", "--exclude", "**/esm*", "--mock", path.join(here, "fixtures", "demo-mock.expected.json"),
    "--out", path.join(dir, "demo.html")]);
  const r = bs.build(opts);
  assert.strictEqual(r.designBlocks.length, 2);
  assert.strictEqual(r.pages.length, 3);
  assert.deepStrictEqual(r.unreferenced, []);
  assert.ok(r.rewrites.newUrlCurrentScript >= 1 && r.rewrites.keptBaseUri >= 1);
  assert.deepStrictEqual(r.warnings, []);
});

test("--storage: 설정 storage 로 넣고, 주지 않으면 키가 없음", (t) => {
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": BIG_CSS });
  const file = path.join(dir, "storage.json");
  fs.writeFileSync(file, JSON.stringify({ local: { token: "a<b" }, session: { step: "2" } }));
  assert.deepStrictEqual(configOf(run(dir, ["--storage", file]).html).storage, { local: { token: "a<b" }, session: { step: "2" } });
  fs.writeFileSync(file, JSON.stringify({ session: { step: "2" } }));
  assert.deepStrictEqual(configOf(run(dir, ["--storage", file]).html).storage, { local: {}, session: { step: "2" } });
  assert.strictEqual("storage" in configOf(run(dir).html), false);
});

test("--storage: 값이 문자열이 아니거나 꼴이 틀리면 인자 오류 종료 2", (t) => {
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": BIG_CSS });
  const file = path.join(dir, "storage.json");
  const bad = [{ local: { n: 1 } }, { session: { o: { a: "b" } } }, { local: ["a"] }, { other: {} }, ["a"]];
  for (const body of bad) {
    fs.writeFileSync(file, JSON.stringify(body));
    const r = cli(dir, ["--storage", file]);
    assert.strictEqual(r.status, 2, JSON.stringify(body) + " " + r.stderr);
    assert.match(r.stderr, /--storage/);
  }
  fs.writeFileSync(file, "{깨짐");
  assert.strictEqual(cli(dir, ["--storage", file]).status, 2);
  assert.strictEqual(cli(dir, ["--storage", path.join(dir, "none.json")]).status, 2);
});

test("디자인 블록 머리 주석: 원본 파일 이름과 고치는 법, 자료 블록 안내", (t) => {
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": BIG_CSS });
  const design = styleOf(run(dir).html, "a.css");
  assert.match(design, /^\n\/\* 원본 파일: a\.css\. 이 디자인 블록만 고치면 화면에 반영됨\./);
  assert.match(design, /var\(--mock-asset-이름\) 은 그림 자리이고 그림과 글꼴 자료 블록에 있음/);
  assert.match(design, /글꼴 파일 선언\(@font-face\)이 있으면 그 자료 블록에 있음\. 여기서는 font-family 와 크기만 고침 \*\//);
  assert.ok(!/받는 팀|정적 자원 블록/.test(design));
});

test("기본 제외: 점으로 시작하는 파일과 폴더는 빼고 보고 defaultExcluded 에 셈", (t) => {
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": BIG_CSS, "keep.md": "x",
    ".env": "SECRET_TOKEN=1", ".git/config": "[core]", "sub/.app.js.swp": "x", ".cache/a/b.json": "{}", "app.js.map": "{}" });
  const { report, html } = run(dir);
  assert.deepStrictEqual(Object.keys(blocks(html, "file")), ["keep.md"]);
  assert.strictEqual(report.defaultExcluded, 5);
  assert.ok(!html.includes("SECRET_TOKEN"));
  assert.strictEqual(run(mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": BIG_CSS })).report.defaultExcluded, 0);
});

test("링크: 사이트 밖을 가리키면 종료 1 과 그 경로, 안을 가리키면 따름", { skip: symlinkSkip }, (t) => {
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": BIG_CSS, "real/in.md": "x",
    "../outside/secret.md": "s" });
  const site = path.join(dir, "site");
  fs.symlinkSync(path.join(site, "real"), path.join(site, "alias"), "dir");
  assert.deepStrictEqual(Object.keys(blocks(run(dir).html, "file")).sort(), ["alias/in.md", "real/in.md"]);
  fs.symlinkSync(path.join(dir, "outside", "secret.md"), path.join(site, "leak.md"));
  let r = cli(dir);
  assert.strictEqual(r.status, 1, r.stderr);
  assert.match(r.stderr, /사이트 폴더 밖을 가리키는 링크: leak\.md -> /);
  assert.strictEqual(cli(dir, ["--exclude", "leak.md"]).status, 0);
  fs.unlinkSync(path.join(site, "leak.md"));
  fs.symlinkSync(path.join(dir, "outside"), path.join(site, "ext"), "dir");
  r = cli(dir);
  assert.strictEqual(r.status, 1, r.stderr);
  assert.match(r.stderr, /사이트 폴더 밖을 가리키는 링크: ext -> /);
});

test("링크: 제외한 폴더는 내려가지 않고, 순환은 다시 내려가지 않고, 깨진 링크는 종료 2(제외 이름이면 건너뜀)", { skip: symlinkSkip }, (t) => {
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": BIG_CSS, "vendor/v.md": "v",
    "../outside/secret.md": "s" });
  const site = path.join(dir, "site");
  fs.symlinkSync(path.join(dir, "outside"), path.join(site, "vendor", "ext"), "dir");
  assert.strictEqual(cli(dir).status, 1);
  assert.strictEqual(cli(dir, ["--exclude", "vendor/**"]).status, 0);
  fs.unlinkSync(path.join(site, "vendor", "ext"));
  fs.symlinkSync("..", path.join(site, "vendor", "loop"), "dir");
  const r = cli(dir);
  assert.strictEqual(r.status, 0, r.stderr);
  fs.symlinkSync(path.join(dir, "nothing"), path.join(site, "broken"));
  const b = cli(dir);
  assert.strictEqual(b.status, 2);
  assert.match(b.stderr, /읽을 수 없는 링크\(ENOENT\): broken/);
  assert.strictEqual(cli(dir, ["--exclude", "broken"]).status, 0);
  fs.unlinkSync(path.join(site, "broken"));
  fs.symlinkSync(path.join(dir, "nothing"), path.join(site, ".#index.html"));
  assert.strictEqual(cli(dir).status, 0);
});

test("참조 없는 파일이 있으면 경고 unreferenced-files 와 수, 없으면 경고 없음", (t) => {
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": BIG_CSS, "orphan.png": PNG, "LICENSE.md": "원문" });
  const { report } = run(dir);
  assert.deepStrictEqual(report.warnings.filter((w) => w.code === "unreferenced-files"), [{ code: "unreferenced-files", file: null, count: 2 }]);
  assert.strictEqual(report.unreferenced.length, 2);
  const r = cli(dir);
  assert.ok(lastJson(r).warnings.indexOf("unreferenced-files") >= 0);
  const clean = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": BIG_CSS });
  assert.ok(!run(clean).report.warnings.some((w) => w.code === "unreferenced-files"));
});

test("입력을 못 읽으면 종료 2: 사이트 폴더 없음, 진입 파일 없음, --mock 없음과 깨짐", (t) => {
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": BIG_CSS });
  const none = spawnSync(process.execPath, [BS, path.join(dir, "none"), "--entry", "index.html", "--out", path.join(dir, "out.html")],
    { encoding: "utf8" });
  assert.strictEqual(none.status, 2, none.stderr);
  assert.match(none.stderr, /사이트 폴더를 읽을 수 없음/);
  const entry = spawnSync(process.execPath, [BS, path.join(dir, "site"), "--entry", "none.html", "--out", path.join(dir, "out.html")],
    { encoding: "utf8" });
  assert.strictEqual(entry.status, 2, entry.stderr);
  assert.strictEqual(cli(dir, ["--pages", "none.html"]).status, 2);
  assert.strictEqual(cli(dir, ["--mock", path.join(dir, "none.json")]).status, 2);
  fs.writeFileSync(path.join(dir, "bad.json"), "{깨짐");
  const bad = cli(dir, ["--mock", path.join(dir, "bad.json")]);
  assert.strictEqual(bad.status, 2, bad.stderr);
  assert.match(bad.stderr, /응답 표를 읽을 수 없음/);
  assert.strictEqual(lastJson(bad).exit, 2);
  assert.ok(!fs.existsSync(path.join(dir, "out.html")));
});

test("작업 폴더의 out 에 두는 본 빌드는 장부에 1묶음 답(A1~A4)이 있어야 함. 그 밖의 자리(시험 빌드)는 묻지 않음", (t) => {
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": BIG_CSS });
  const out = path.join(dir, "work", "out", "one.html");
  const report = path.join(dir, "work", "out", "build.json");
  const ledger = path.join(dir, "work", "ledger.jsonl");
  const real = () => cli(dir, ["--out", out, "--report", report]);
  const rows = (list) => { fs.mkdirSync(path.dirname(ledger), { recursive: true }); fs.writeFileSync(ledger, list.map((r) => JSON.stringify(r)).join("\n") + "\n"); };
  const row = (n, status, evidence) => ({ step: 0, item: "A" + n + " 질문", status, evidence });
  const four = (status, evidence) => [1, 2, 3, 4].map((n) => row(n, status, evidence));
  const stops = (missing) => {
    const r = real();
    assert.deepStrictEqual([r.status, lastJson(r).exit, fs.existsSync(out), fs.existsSync(report)], [1, 1, false, false], r.stderr);
    assert.match(r.stderr, new RegExp("1묶음 답이 장부에 없음: " + missing + "\\n[^]*질문을 냄"));
  };
  stops("A1, A2, A3, A4"); // 장부가 없음
  rows([{ step: 0, item: "작업 시작", status: "done", evidence: "2026-01-05 09:00" }, row(1, "done", "답: 모든 동작"), row(3, "done", " ")]);
  stops("A2, A3, A4");
  rows(four("provisional", "1묶음 질문을 하지 않고 권장값으로 진행")); // 실제 세션이 이렇게 적고 넘어감
  stops("A1, A2, A3, A4");
  rows(four("done", "답: 권장대로").concat(row(2, "redo", "입력이 바뀜"))); // 같은 질문은 마지막 줄만 봄
  stops("A2");
  assert.strictEqual(cli(dir, ["--out", path.join(dir, "work", "tmp", "trial.html")]).status, 0);
  for (const list of [four("done", "답: 권장대로"), four("provisional", "물을 수 없는 실행: codex exec"), four("provisional", "묻지 말라는 요청: \"묻지 말고 끝내\"")]) {
    rows(list);
    const r = real();
    assert.strictEqual(r.status, 0, r.stderr);
    fs.rmSync(out);
    fs.rmSync(report);
  }
});

test("결과 파일은 같은 폴더 임시 이름에 쓴 뒤 renameSync 로 바꾸고 임시 파일을 남기지 않음", (t) => {
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": BIG_CSS });
  const out = path.join(dir, "dist", "one.html");
  const calls = [];
  const orig = fs.renameSync;
  fs.renameSync = function (from, to) { calls.push([from, to, fs.readFileSync(from, "utf8").length]); return orig.apply(this, arguments); };
  try {
    bs.build(bs.readArgs([path.join(dir, "site"), "--entry", "index.html", "--out", out]));
  } finally { fs.renameSync = orig; }
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(path.dirname(calls[0][0]), path.dirname(out));
  assert.notStrictEqual(calls[0][0], out);
  assert.strictEqual(calls[0][1], out);
  assert.strictEqual(calls[0][2], fs.readFileSync(out, "utf8").length);
  assert.deepStrictEqual(fs.readdirSync(path.dirname(out)), ["one.html"]);
  // 결과 자리가 폴더라 이름 바꾸기가 실패해도 임시 파일은 지움
  const blocked = path.join(dir, "blocked.html");
  fs.mkdirSync(blocked);
  assert.strictEqual(spawnSync(process.execPath, [BS, path.join(dir, "site"), "--entry", "index.html", "--out", blocked]).status, 2);
  assert.deepStrictEqual(fs.readdirSync(dir).filter((f) => /\.tmp$/.test(f)), []);
});

test("보고 outSha256 은 결과 파일의 sha256", (t) => {
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": BIG_CSS });
  const rep = path.join(dir, "rep.json");
  const r = cli(dir, ["--report", rep]);
  assert.strictEqual(r.status, 0, r.stderr);
  const sha = crypto.createHash("sha256").update(fs.readFileSync(path.join(dir, "out.html"))).digest("hex");
  assert.strictEqual(JSON.parse(fs.readFileSync(rep, "utf8")).outSha256, sha);
  assert.strictEqual(lastJson(r).outSha256, sha);
  assert.match(sha, /^[0-9a-f]{64}$/);
});

test("이름에 한글과 공백이 든 파일: 그대로 쓴 링크와 퍼센트 인코딩 링크 모두 같은 내장 파일을 가리킴", (t) => {
  const name = "files/guide 안내.md";
  const links = "<a href=\"" + name + "\" download>1</a><a href=\"" + encodeURI(name) + "\" download>2</a>";
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>", links), "a.css": BIG_CSS, [name]: "안내 글" });
  const { report, html } = run(dir, ["--clock", "off"]);
  assert.deepStrictEqual(Object.keys(blocks(html, "file")), [name]);
  assert.strictEqual(blocks(html, "file")[name].text, "안내 글");
  assert.deepStrictEqual(report.unreferenced, []);
  assert.deepStrictEqual(report.warnings, []);
});

// ---------- 쓰기 보호와 응답 표 확인 ----------

const lastJson = (r) => JSON.parse(r.stdout.trim().split("\n").pop());
const MOCK_TABLE = JSON.stringify({ version: 1, apiPrefixes: ["/api"], routes: [{ method: "GET", path: "/api/a", query: "", seq: [] }] });
function guardSite(t) {
  return mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": BIG_CSS, "../mock.json": MOCK_TABLE,
    "../storage.json": "{\"local\":{}}" });
}
// 폴더 아래 모든 파일의 내용. 링크는 따라가지 않음
function snapshotDir(dir) {
  const out = {};
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) Object.assign(out, snapshotDir(path.join(dir, e.name)));
    else if (e.isFile()) out[path.join(dir, e.name)] = fs.readFileSync(path.join(dir, e.name), "utf8");
  }
  return out;
}

test("--out, --report 가 입력, 서로, 링크를 거친 입력과 같거나 사이트의 원본이면 종료 2 이고 아무 파일도 안 바뀜", (t) => {
  const dir = guardSite(t);
  const site = path.join(dir, "site");
  fs.symlinkSync(dir, path.join(dir, "link"), "junction");
  fs.linkSync(path.join(dir, "mock.json"), path.join(dir, "hard.json"));
  const mock = path.join(dir, "mock.json");
  const storage = path.join(dir, "storage.json");
  const cases = [
    ["--out", path.join(site, "a.css")], ["--out", path.join(site, "index.html")], ["--out", path.join(dir, "link", "site", "a.css")],
    ["--out", mock], ["--out", storage], ["--out", path.join(dir, "link", "mock.json")], ["--out", path.join(dir, "hard.json")], ["--out", site],
    ["--report", path.join(site, "a.css")], ["--report", path.join(site, "index.html")], ["--report", mock],
    ["--report", path.join(dir, "link", "storage.json")], ["--report", path.join(dir, "out.html")],
    ["--report", path.join(dir, "link", "out.html")],
  ];
  assertGuarded(dir, cases.map((args) => ["--mock", mock, "--storage", storage].concat(args)));
});

function assertGuarded(dir, cases) {
  const before = snapshotDir(dir);
  for (const args of cases) {
    const r = cli(dir, args);
    assert.strictEqual(r.status, 2, args.join(" ") + "\n" + r.stdout);
    assert.match(lastJson(r).error, /같은 파일|도구가 만들지 않은 파일/);
    assert.deepStrictEqual(snapshotDir(dir), before, args.join(" "));
  }
}

test("--report 가 사이트의 원본과 하드 링크로 이어진 바깥 파일이면 종료 2 이고 아무 파일도 안 바뀜", (t) => {
  const dir = guardSite(t);
  const hard = path.join(dir, "hard.css");
  fs.linkSync(path.join(dir, "site", "a.css"), hard);
  assertGuarded(dir, [["--report", hard]]);
});

test("--report 가 --out 을 가리키는 끊긴 링크이거나 사이트의 파일 링크가 가리키는 바깥 파일이면 종료 2 이고 아무 파일도 안 바뀜", { skip: symlinkSkip }, (t) => {
  const dir = guardSite(t);
  const at = (name) => path.join(dir, name);
  fs.writeFileSync(at("b.css"), BIG_CSS);
  fs.symlinkSync(at("out.html"), at("dangling"));
  fs.symlinkSync(at("b.css"), path.join(dir, "site", "b.css"));
  assertGuarded(dir, [["--report", at("dangling")], ["--report", at("b.css")], ["--out", at("b.css")]]);
});

test("쓰기 보호에 걸리지 않은 실패만 --report 에 적고, 진입을 못 읽는 실패도 사이트 원본을 건드리지 않음", (t) => {
  const dir = guardSite(t);
  const css = path.join(dir, "site", "a.css");
  const rep = path.join(dir, "rep.json");
  assert.strictEqual(cli(dir, ["--entry", "none.html", "--report", css]).status, 2);
  assert.strictEqual(fs.readFileSync(css, "utf8"), BIG_CSS);
  assert.strictEqual(cli(dir, ["--entry", "none.html", "--report", rep]).status, 2);
  assert.match(JSON.parse(fs.readFileSync(rep, "utf8")).error, /진입 페이지/);
});

test("사이트 안의 도구 결과와 보고(실패 보고도)는 다시 빌드로 덮어쓰고, 별칭 폴더로 줘도 이전 결과가 담기지 않음", (t) => {
  const dir = guardSite(t);
  const site = path.join(dir, "site");
  fs.mkdirSync(path.join(site, "dist"));
  fs.symlinkSync(site, path.join(dir, "alias"), "junction");
  const args = (root) => ["--out", path.join(root, "dist", "one.html"), "--report", path.join(root, "dist", "rep.json")];
  assert.strictEqual(cli(dir, args(site).concat("--external", "drop", "--pages", "none.html")).status, 2);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(site, "dist", "rep.json"), "utf8")).ok, false);
  for (const root of [site, path.join(dir, "alias"), site]) {
    const r = cli(dir, args(root));
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(Object.keys(blocks(fs.readFileSync(path.join(site, "dist", "one.html"), "utf8"), "file")), [], root);
  }
});

test("쓸 수 없는 --out, --report 는 스택 없이 종료 2 와 JSON 한 줄", (t) => {
  const dir = guardSite(t);
  fs.mkdirSync(path.join(dir, "folder"));
  for (const args of [["--out", path.join(dir, "folder")], ["--report", path.join(dir, "folder")], ["--out", path.join(dir, "mock.json", "x.html")]]) {
    const r = cli(dir, args);
    assert.strictEqual(r.status, 2, args.join(" ") + r.stderr);
    assert.deepStrictEqual([lastJson(r).tool, lastJson(r).ok, lastJson(r).exit], ["build-single", false, 2]);
    assert.ok(!/^\s+at /m.test(r.stderr), r.stderr);
  }
});

test("--mock: 응답 표가 아닌 JSON 은 종료 2, 경로 0개는 경고와 mockRoutes 0", (t) => {
  const dir = guardSite(t);
  const mock = path.join(dir, "mock.json");
  const bad = [{ version: 1, routes: {} }, { version: 2, routes: [] }, { routes: [] }, { version: 1 }, [], { log: { entries: [] } },
    { version: 1, routes: [{ method: "GET", seq: [] }] }, { version: 1, routes: [{ method: "GET", path: "/a", seq: {} }] }];
  for (const body of bad) {
    fs.writeFileSync(mock, JSON.stringify(body));
    const r = cli(dir, ["--mock", mock]);
    assert.strictEqual(r.status, 2, JSON.stringify(body) + r.stdout);
    assert.match(lastJson(r).error, /응답 표가 아님/);
    assert.ok(!fs.existsSync(path.join(dir, "out.html")));
  }
  fs.writeFileSync(mock, JSON.stringify({ version: 1, routes: [] }));
  const empty = cli(dir, ["--mock", mock]);
  assert.strictEqual(empty.status, 0, empty.stderr);
  assert.strictEqual(lastJson(empty).mockRoutes, 0);
  assert.ok(lastJson(empty).warnings.includes("mock-empty"));
  fs.writeFileSync(mock, "\uFEFF" + MOCK_TABLE);
  const ok = cli(dir, ["--mock", mock]);
  assert.strictEqual(lastJson(ok).mockRoutes, 1, ok.stderr);
  assert.ok(!lastJson(ok).warnings.includes("mock-empty"));
  assert.strictEqual(lastJson(cli(dir)).mockRoutes, null);
});

// ---------- 인코딩 ----------

const utf16 = (text, big) => { const b = Buffer.from("\uFEFF" + text, "utf16le"); return big ? b.swap16() : b; };
const codeOf = (report, code) => report.warnings.filter((w) => w.code === code);
const krPage = (meta) => "<!DOCTYPE html><html><head>" + meta + "<title>제목</title><link rel=stylesheet href=a.css></head>" +
  "<body>똠방각하 뷁<script src=\"a.js\"></script></body></html>";
const KR_CSS = ".q::before{content:\"자료\"}";
const KR_JS = "var s = \"한글\";\r\n";

test("EUC-KR, UTF-8 BOM, UTF-16 BOM 파일의 한글이 결과에서 원본과 같음", (t) => {
  const bom = (s) => Buffer.from("\uFEFF" + s);
  const forms = { "euc-kr": ["<meta charset=\"euc-kr\">", cp949], "선언 없는 cp949": ["", cp949], "UTF-8 BOM": ["", bom],
    "UTF-16LE BOM": ["", (s) => utf16(s)], "UTF-16BE BOM": ["", (s) => utf16(s, true)] };
  for (const [name, [meta, enc]] of Object.entries(forms)) {
    const dir = mkSite(t, { "index.html": enc(krPage(meta)), "a.css": enc(KR_CSS), "a.js": enc(KR_JS) });
    const { report, html } = run(dir);
    assert.ok(blocks(html, "page")["index.html"].text.includes("<title>제목</title>") && blocks(html, "page")["index.html"].text.includes("똠방각하 뷁"), name);
    assert.ok(styleOf(html, "a.css").includes(KR_CSS), name);
    assert.strictEqual(Buffer.from(blocks(html.replace(/ data-charset="utf-8"/g, ""), "file")["a.js"].raw, "base64").toString(), KR_JS, name);
    assert.match(html, /data-path="a\.js" data-enc="base64" data-charset="utf-8">/, name);
    assert.deepStrictEqual(codeOf(report, "encoding-replaced"), [], name);
  }
});

test("CSS 와 JS 의 인코딩: @charset, script 의 charset 속성, @import 로 부르는 파일이 물려받는 charset", (t) => {
  // EUC-KR 로도 UTF-8 로도 한 글자인 바이트라, 물려받은 charset 을 쓰지 않으면 UTF-8(U+01E1)로 풀림
  const both = Buffer.from("c7a1", "hex");
  const dir = mkSite(t, { "index.html": cp949("<!DOCTYPE html><meta charset=euc-kr><link rel=stylesheet href=a.css><script src=u.js charset=utf-8></script>"),
    "a.css": Buffer.concat([Buffer.from("@import 'b.css';.a::after{content:'"), both, Buffer.from("'}")]),
    "b.css": Buffer.concat([Buffer.from(".b::after{content:'"), both, Buffer.from("'}")]), "u.js": "var u = '한글';" });
  const { html } = run(dir);
  assert.ok(styleOf(html, "a.css").includes("content:'\uD408'") && styleOf(html, "b.css").includes("content:'\uD408'"));
  const files = blocks(html.replace(/ data-charset="utf-8"/g, ""), "file");
  assert.strictEqual(files["u.js"].text, "var u = '한글';");
});

test("모듈 스크립트는 페이지의 charset 과 무관하게 UTF-8. 태그가 부르지 않은 파일은 UTF-8 로 풀리면 UTF-8, 아니면 진입 페이지의 charset", (t) => {
  // '마나' 의 UTF-8 바이트는 CP949 로도 오류 없이 풀림
  const js = "var s = \"마나\";";
  const dir = mkSite(t, { "index.html": cp949("<!DOCTYPE html><meta charset=euc-kr><link rel=modulepreload href=m.js><link rel=preload as=style href=t.css>" +
    "<script type=module charset=euc-kr src=m.js></script><script type=module src=u.js></script><script type=text/babel src=b.js></script>"),
    "m.js": js, "u.js": "var u = new URL('i.png', import.meta.url) + \"한글\";", "b.js": js, "late.js": js, "t.css": "/* 마나 */", "k.js": cp949(KR_JS), "i.png": PNG });
  const { report, html } = run(dir);
  const files = blocks(html, "file");
  assert.deepStrictEqual(["m.js", "b.js", "late.js", "t.css"].map((p) => files[p].text), [js, js, js, "/* 마나 */"]);
  assert.ok(files["u.js"].text.includes("한글") && !files["u.js"].text.includes("import.meta.url"), files["u.js"].text);
  assert.match(html, /data-path="k\.js" data-enc="base64" data-charset="utf-8">/);
  assert.deepStrictEqual(codeOf(report, "encoding-replaced"), []);
  const latin = mkSite(t, { "index.html": "<!DOCTYPE html><meta charset=windows-1252><p>a</p>", "late.js": Buffer.from("var l = 'caf\xE9';", "latin1") });
  assert.strictEqual(blocks(run(latin).html.replace(/ data-charset="utf-8"/g, ""), "file")["late.js"].text, "var l = 'caf\xE9';");
});

test("진입 페이지는 UTF-8 이고 하위 페이지만 EUC-KR 이면, 태그가 부르지 않은 CP949 JS 를 그 페이지의 charset 으로 풂", (t) => {
  const files = { "index.html": PAGE("", "한글"), "kr.html": cp949("<!DOCTYPE html><meta charset=euc-kr><p>한글</p>"), "late.js": cp949(KR_JS) };
  const { report, html } = run(mkSite(t, files), ["--pages", "kr.html"]);
  assert.strictEqual(Buffer.from(blocks(html.replace(/ data-charset="utf-8"/g, ""), "file")["late.js"].raw, "base64").toString(), KR_JS);
  assert.deepStrictEqual(codeOf(report, "encoding-replaced"), []);
  // 그런 페이지가 없으면 UTF-8 로 두고 경고
  const alone = run(mkSite(t, { "index.html": files["index.html"], "late.js": files["late.js"] })).report;
  assert.deepStrictEqual(codeOf(alone, "encoding-replaced").map((w) => [w.file, w.charset]), [["late.js", "utf-8"]]);
});

test("못 푸는 바이트: 참조 없는 JS 는 원래 바이트, 페이지와 디자인 CSS 는 U+FFFD. 모두 종료 0 과 경고 encoding-replaced(파일, 바이트 수)", (t) => {
  const js = Buffer.from("/* \xA9 2010 */ var v = 1;", "latin1");
  const latin = (s) => Buffer.from(s, "latin1");
  const dir = mkSite(t, { "index.html": latin(PAGE("<link rel=stylesheet href=a.css>", "caf\xE9 \xA9")), "a.css": latin("/* \xA9 */ .z{color:red}"), "v.js": js });
  const r = cli(dir, ["--report", path.join(dir, "rep.json")]);
  assert.strictEqual(r.status, 0, r.stderr);
  const report = JSON.parse(fs.readFileSync(path.join(dir, "rep.json"), "utf8"));
  assert.deepStrictEqual(codeOf(report, "encoding-replaced").map((w) => [w.file, w.count]), [["index.html", 2], ["a.css", 1], ["v.js", 1]]);
  assert.match(r.stderr, /경고 encoding-replaced v\.js 1건/);
  const html = fs.readFileSync(path.join(dir, "out.html"), "utf8");
  assert.deepStrictEqual(Buffer.from(blocks(html, "file")["v.js"].raw, "base64"), js);
  assert.ok(blocks(html, "page")["index.html"].text.includes("caf\uFFFD \uFFFD"));
  assert.ok(styleOf(html, "a.css").includes("/* \uFFFD */ .z{color:red}"));
});

test("EUC-KR 사이트의 JS 에 못 푸는 바이트가 있으면 원래 바이트와 charset 을 함께 넣음", (t) => {
  const js = Buffer.concat([cp949("var s = \"한글\"; // "), Buffer.from([0xC9, 0xA1])]);
  const dir = mkSite(t, { "index.html": cp949(krPage("<meta charset=euc-kr>")), "a.css": cp949(KR_CSS), "a.js": js });
  const { report, html } = run(dir);
  assert.deepStrictEqual(codeOf(report, "encoding-replaced"), [{ code: "encoding-replaced", file: "a.js", count: 2, charset: "euc-kr" }]);
  const m = /data-path="a\.js" data-enc="base64" data-charset="euc-kr">([^<]*)</.exec(html);
  assert.deepStrictEqual(Buffer.from(m[1], "base64"), js);
});

test("선언이 없고 UTF-8 도 CP949 도 아닌 페이지만 종료 1 이고 결과 파일이 없음", (t) => {
  const dir = mkSite(t, { "index.html": Buffer.from("<!DOCTYPE html><p>\xA9 2010</p>", "latin1") });
  const r = cli(dir);
  assert.strictEqual(r.status, 1, r.stderr);
  assert.match(r.stderr, /페이지의 인코딩을 알 수 없음.*index\.html/);
  assert.ok(!fs.existsSync(path.join(dir, "out.html")));
});

test("JSON 과 글 파일은 UTF-8 이 아니어도 원래 바이트 그대로", (t) => {
  const raw = { "d.json": cp949("{\"a\":\"한글\"}"), "n.txt": utf16("한글"), "t.csv": cp949("자료,1"), "part.html": cp949("<p>한글</p>") };
  const dir = mkSite(t, Object.assign({ "index.html": cp949(krPage("<meta charset=euc-kr>")), "a.css": "", "a.js": "" }, raw));
  const files = blocks(run(dir).html, "file");
  for (const [p, buf] of Object.entries(raw)) assert.deepStrictEqual([files[p].enc, Buffer.from(files[p].raw, "base64")], ["base64", buf], p);
});

test("euc-kr 을 모르는 Node: EUC-KR 파일이 있으면 종료 2 와 안내, UTF-8 만 있으면 종료 0", (t) => {
  const script = "const Real = TextDecoder; globalThis.TextDecoder = class { constructor(label, o) { if (/kr|949|ksc|korean/i.test(label)) throw new RangeError('no'); return new Real(label, o); } };\n" +
    "const m = await import(" + JSON.stringify(new URL("./build-single.mjs", import.meta.url).href) + "); process.exitCode = m.main(process.argv.slice(1));";
  const go = (files) => {
    const dir = mkSite(t, files);
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", script, "--", path.join(dir, "site"), "--entry", "index.html", "--out", path.join(dir, "o.html")], { encoding: "utf8" });
    return [r.status, r.stderr, fs.existsSync(path.join(dir, "o.html"))];
  };
  const bad = go({ "index.html": cp949(krPage("<meta charset=euc-kr>")) });
  assert.deepStrictEqual([bad[0], bad[2]], [2, false], bad[1]);
  assert.match(bad[1], /index\.html: 이 Node 에 EUC-KR 변환표가 없음.*nodejs\.org.*Rocky.*RHEL.*nodejs-full-i18n/);
  const sniffed = go({ "index.html": krPage("<meta charset=utf-8>"), "a.css": "@charset \"euc-kr\";", "a.js": "" });
  assert.strictEqual(sniffed[0], 2);
  const ok = go({ "index.html": krPage("<meta charset=utf-8>"), "a.css": KR_CSS, "a.js": KR_JS });
  assert.deepStrictEqual([ok[0], ok[2]], [0, true], ok[1]);
});

// ---------- @import 와 url() ----------

test("세미콜론이 든 바깥 @import 세 꼴: fail 은 종료 1, drop 은 흔적 없이 지우고 뒤 규칙이 살아 있음", (t) => {
  const u = "https://fonts.example.test/css2?family=A:wght@400;700&display=swap";
  const designs = ["url(" + u + ")", "url('" + u + "')", "url(\"" + u + "\")", "'" + u + "'", "\"" + u + "\""].map((ref) => {
    const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": "@import " + ref + ";\n.p1{color:red}\n" + BIG_CSS });
    const r = cli(dir);
    assert.strictEqual(r.status, 1, ref);
    assert.match(r.stderr, /바깥 주소가 있음\(1건\)/);
    assert.ok(r.stderr.includes(u), r.stderr);
    const { report, html } = run(dir, ["--external", "drop"]);
    assert.strictEqual(report.rewrites.externalDropped, 1);
    return styleOf(html, "a.css");
  });
  assert.doesNotMatch(designs[0], /@import|700&display|css2|swap/);
  assert.match(designs[0], /\*\/\n\n\.p1\{color:red\}\n/);
  assert.deepStrictEqual(new Set(designs).size, 1);
});

test("@import 의 media, supports, layer 는 그 파일의 블록과 글꼴을 감싸고, 앞의 @layer 순서 선언도 함께 감", (t) => {
  const main = "@layer low, high;\n@import \"p.css\" print;\n@import url(h.css) layer(high) supports(display: grid) (min-width: 1px);\n@import 'plain.css';\n" + BIG_CSS;
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=m.css>"), "m.css": main,
    "p.css": "@import 'deep.css' (color);.p{color:red}} .stray{x:y}@font-face{font-family:P;src:url(f.woff2)}", "deep.css": ".d{color:red}",
    "h.css": ".h{color:red}@font-face{font-family:H;src:url(f.woff2)}", "plain.css": ".n{color:red}", "f.woff2": PNG });
  const { report, html } = run(dir);
  const body = (p) => styleOf(html, p).replace(/^\n\/\*[\s\S]*?\*\/\n/, "").trim();
  assert.deepStrictEqual(report.designBlocks.map((b) => b.src), ["deep.css", "p.css", "h.css", "plain.css", "m.css"]);
  assert.strictEqual(body("deep.css"), "@layer low, high;@media print{@media (color){\n.d{color:red}\n}}");
  assert.strictEqual(body("p.css"), "@layer low, high;@media print{\n.p{color:red}! .stray{x:y}\n}");
  assert.strictEqual(body("h.css"), "@layer low, high;@media (min-width: 1px){@supports (display: grid){@layer high{\n.h{color:red}\n}}}");
  assert.strictEqual(body("plain.css"), "@layer low, high;\n.n{color:red}");
  assert.match(assetOf(html, "p.css"), /^@media print\{@font-face\{font-family:P;/);
  assert.match(assetOf(html, "h.css"), /^@media \(min-width: 1px\)\{@supports \(display: grid\)\{@font-face\{font-family:H;/);
  assert.deepStrictEqual(codeOf(report, "css-import-condition"), []);
});

test("이름 없는 layer 로 부른 파일과 그 파일이 부르는 파일은 한 층 이름을 함께 쓰고, @import 마다 이름이 다름", (t) => {
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=m.css><link rel=stylesheet href=n.css>"), "m.css": "@import 'a.css' layer;@import 'c.css' layer print;" + BIG_CSS,
    "a.css": "@import 'b.css';.a{color:red}", "b.css": ".b{color:red}", "c.css": ".c{color:red}", "n.css": "@import 'a.css' layer;.n{color:red}" });
  const { report, html } = run(dir);
  const heads = ["b.css", "a.css", "c.css"].map((p) => styleOf(html, p).replace(/^\n\/\*[\s\S]*?\*\/\n/, "").split("\n")[0]);
  assert.deepStrictEqual(heads, ["@layer mock-import-1{", "@layer mock-import-1{", "@media print{@layer mock-import-2{"]);
  assert.deepStrictEqual(codeOf(report, "css-import-condition"), []);
});

test("@import 만 있고 끝에 큰 인라인 소스맵 주석이 붙은 CSS 도 묶음", (t) => {
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=m.css>"), "a.css": ".a{color:red}",
    "m.css": "@import \"a.css\";\n/*# sourceMappingURL=data:application/json;base64," + "A".repeat(1.2e7) + "*/\n" });
  assert.deepStrictEqual(run(dir).report.designBlocks.map((b) => b.src), ["a.css", "m.css"]);
});

test("조건을 감쌀 수 없으면(부르는 자리마다 조건이 다름, @namespace) 조건 없이 넣고 경고 css-import-condition", (t) => {
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=m.css><link rel=stylesheet href=b.css>"), "m.css": "@import 'b.css' print;@import 'ns.css' print;" + BIG_CSS,
    "b.css": ".b{color:red}", "ns.css": "@namespace s \"http://www.w3.org/2000/svg\";s|a{fill:red}" });
  const { report, html } = run(dir);
  assert.deepStrictEqual(codeOf(report, "css-import-condition").map((w) => [w.file, w.items]), [["b.css", ["@media print"]], ["ns.css", ["@media print"]]]);
  assert.doesNotMatch(styleOf(html, "b.css") + styleOf(html, "ns.css"), /@media/);
});

test("주석과 문자열 속의 @import, url() 은 그대로 두고 바깥 주소로도 세지 않음. 다른 규칙 뒤의 @import 는 지우고 경고", (t) => {
  const quiet = "/* 출처 url(https://x.example.test/a.png) @import \"off.css\"; */\n.q::before{content:\"@import 'off.css'; url(off.png)\"}\n.bg-\\[\\'x\\'\\]{color:red}\n";
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": quiet + "@import \"off.css\";.z{background:url(i.png)}" + BIG_CSS, "off.css": ".off{}", "i.png": PNG });
  const { report, html } = run(dir);
  const design = styleOf(html, "a.css");
  assert.ok(design.includes(quiet + ".z{background:var(--mock-asset-i-png)}"), design.slice(0, 600));
  assert.deepStrictEqual(report.designBlocks.map((b) => b.src), ["a.css"]);
  assert.deepStrictEqual(codeOf(report, "css-import-ignored").map((w) => [w.file, w.items]), [["a.css", ["@import \"off.css\";"]]]);
  const single = spawnSync(process.execPath, [path.join(here, "check-single.mjs"), path.join(dir, "out.html"), "--browser", "off", "--json", path.join(dir, "c.json")], { encoding: "utf8" });
  assert.strictEqual(single.status, 0, single.stderr + single.stdout);
});

test("괄호나 작은따옴표가 든 url() 과 작은따옴표가 든 SVG data URI 도 var() 로 바뀌고 정적 검사를 통과", (t) => {
  const svg = "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'><rect width='1' fill='rgb(1,2,3)'/></svg>";
  const css = ".a{background:url(\"x(1).png\")}.b{background:url(\"it's.png\")}.c{background:url(\"" + svg + "\")}.d{background:url(x\\(1\\).png)}\n";
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": css + BIG_CSS, "x(1).png": PNG, "it's.png": PNG });
  const { report, html } = run(dir);
  const vars = styleOf(html, "a.css").match(/\.[abcd]\{background:var\(--mock-asset-[\w-]+\)\}/g);
  assert.strictEqual((vars || []).length, 4, styleOf(html, "a.css").slice(0, 700));
  assert.strictEqual(report.designBlocks[0].urlVars, 4);
  assert.ok(assetOf(html, "a.css").includes("url(\"" + svg.replace("</svg", "<\\/svg") + "\")") || assetOf(html, "a.css").includes("url(\"" + svg + "\")"));
  assert.deepStrictEqual(report.unreferenced, []);
  const single = spawnSync(process.execPath, [path.join(here, "check-single.mjs"), path.join(dir, "out.html"), "--browser", "off", "--json", path.join(dir, "c.json")], { encoding: "utf8" });
  assert.strictEqual(single.status, 0, single.stderr + single.stdout);
});

// ---------- 제외, 디자인 CSS, 시계 인자 ----------

test("--exclude: ./assets/ 와 assets 의 결과가 같고, 글롭마다 뺀 수를 보고하고, 맞는 파일이 없으면 경고 exclude-no-match", (t) => {
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": BIG_CSS, "assets/x.txt": "x", "assets/deep/y.txt": "y",
    "keep/assets.txt": "z", ".git/config": "c" });
  const results = ["assets", "./assets/", "assets/", "/assets", "assets/**", ".\\assets\\"].map((g) => {
    const { report, html } = run(dir, ["--exclude", g]);
    assert.deepStrictEqual(report.excluded, [{ glob: g, count: 1 }], g);
    assert.deepStrictEqual(codeOf(report, "exclude-no-match"), [], g);
    assert.deepStrictEqual(Object.keys(blocks(html, "file")), ["keep/assets.txt"], g);
    return html;
  });
  assert.strictEqual(new Set(results).size, 1);
  const r = cli(dir, ["--exclude", "admni", "--exclude", "assets", "--exclude", "assets/deep"]);
  assert.strictEqual(r.status, 0);
  assert.match(r.stderr, /경고 exclude-no-match admni 1건/);
  assert.strictEqual(r.stderr.match(/exclude-no-match/g).length, 1);
});

test("--design-css: 앞의 ./ 를 정리하고, 없는 파일이면 종료 2 이고 결과 파일을 쓰지 않음", (t) => {
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": BIG_CSS });
  assert.deepStrictEqual(run(dir, ["--design-css", "./a.css"]).report.designBlocks.map((b) => b.src), ["a.css"]);
  fs.rmSync(path.join(dir, "out.html"));
  const r = cli(dir, ["--design-css", "a.css,none.css"]);
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /--design-css 파일을 읽을 수 없음.*none\.css/);
  assert.ok(!fs.existsSync(path.join(dir, "out.html")));
});

test("시계: 응답 표에 녹화 시각이 없으면 기본값에서 경고 clock-missing, --clock 으로 정하면 경고 없음", (t) => {
  const dir = mkSite(t, { "index.html": PAGE("<link rel=stylesheet href=a.css>"), "a.css": BIG_CSS });
  const bare = run(dir);
  assert.deepStrictEqual([configOf(bare.html).clock, codeOf(bare.report, "clock-missing").length], [null, 1]);
  const fixed = run(dir, ["--clock", "2026-12-08T10:00:00+09:00"]);
  assert.deepStrictEqual([configOf(fixed.html).clock, codeOf(fixed.report, "clock-missing").length], ["2026-12-08T01:00:00.000Z", 0]);
  assert.strictEqual(codeOf(run(dir, ["--clock", "off"]).report, "clock-missing").length, 0);
});
