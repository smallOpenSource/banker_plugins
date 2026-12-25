// mock-runtime.js 단위 시험(node:test). 브라우저 없이 순수 함수와 가짜 window 로
import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { resolveObjectURL } from "node:buffer";

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(here, "mock-runtime.js"), "utf8");
const GOLDEN = JSON.parse(fs.readFileSync(path.join(here, "fixtures", "demo-mock.expected.json"), "utf8"));

// 같은 realm 에서 IIFE 를 돌림. module 을 주면 내보내기, window 만 주면 설치 경로
function runRuntime(mod, win) {
  const fn = vm.runInThisContext("(function (module, window) {" + SRC + "\n})", { filename: "mock-runtime.js" });
  fn(mod, win);
  return mod ? mod.exports : win;
}
const rt = runRuntime({ exports: {} }, undefined);

const HREF = "file:///site/out/demo.html?x=1&__mp=index.html";
const VROOT = "file:///site/out/.mock-vroot/";
const PAGES = { "index.html": { css: ["css/design.css"] }, "about.html": { css: [] }, "sub/page.html": { css: [] }, "자료/목록 1.html": { css: [] } };
const tick = () => new Promise((r) => setTimeout(r, 5));

function makeXhrClass(calls) {
  class FakeXHR extends EventTarget {
    constructor() { super(); this.responseType = ""; }
  }
  const P = FakeXHR.prototype;
  P.open = function (m, u) { calls.push(["xhr-open", m, u]); };
  P.send = function () { calls.push(["xhr-send"]); };
  for (const n of ["setRequestHeader", "abort", "overrideMimeType"]) P[n] = function () { calls.push(["xhr-" + n]); };
  P.getResponseHeader = () => "native";
  P.getAllResponseHeaders = () => "native";
  for (const n of ["readyState", "status", "statusText", "responseText", "response", "responseURL", "responseXML"]) {
    Object.defineProperty(P, n, { configurable: true, enumerable: true, get() { return "native-" + n; } });
  }
  return FakeXHR;
}

// 런타임이 속성 값의 문자 참조를 풀 때 쓰는 만큼만
class FakeElement {
  set innerHTML(v) { this.firstChild = Object.assign(new FakeElement(), { title: /^<i title=(["']?)(.*)\1>$/.exec(v)[2].replace(/&amp;/g, "&") }); }
  getAttribute(name) { return this[name]; }
}
function fakeWin(href, calls) {
  return {
    location: new URL(href), Date, URL, URLSearchParams, Blob, Response, Request, TextDecoder, TextEncoder,
    atob, Promise, setTimeout, clearTimeout, WeakMap, Event, EventTarget, CloseEvent: globalThis.CloseEvent,
    Element: FakeElement, document: { createElement: () => new FakeElement() },
    fetch: (input, init) => { calls.push(["fetch", String(input), init && init.method]); return Promise.reject(new TypeError("native fail")); },
    XMLHttpRequest: makeXhrClass(calls),
    WebSocket: function () { calls.push(["native-ws"]); },
    EventSource: function () { calls.push(["native-es"]); },
    navigator: { sendBeacon: () => { calls.push(["native-beacon"]); return true; } },
  };
}

const textFile = (s) => ({ enc: "text", text: rt.escapeText(s) });
function baseFiles() {
  const files = Object.create(null);
  files["data/items.json"] = textFile('{"from":"vfs"}');
  files["css/extra.css"] = textFile(".a{background:url(../img/logo.png)} .b{background:url(none.png)}");
  files["img/logo.png"] = { enc: "base64", text: "iVBORw0KGgo=" };
  files["files/guide 안내.md"] = textFile("안내 <script> 글");
  return files;
}

// 상태와 가짜 window 를 만들고 네트워크 가로채기를 설치
function setup(over) {
  const o = Object.assign({ href: HREF, mock: undefined, clock: null, files: baseFiles(), win: null }, over);
  const calls = [];
  const win = o.win || fakeWin(o.href, calls);
  const mock = o.mock === undefined ? structuredCopy(GOLDEN) : o.mock;
  if (mock && mock.routes && !(over && over.keepRoutes)) mock.routes.push({ method: "GET", path: "/data/items.json", query: "", seq: [{ status: 200, headers: {}, body: '{"from":"table"}', enc: "utf8" }] });
  const cfg = { version: 1, entry: "index.html", pages: PAGES, mock, clock: o.clock };
  const st = rt.createState(win, cfg, o.files, o.href);
  st.pagePath = rt.pageFromLocation(win.location.search, cfg);
  rt.installNet(st);
  return { st, win, calls };
}
function structuredCopy(x) { return JSON.parse(JSON.stringify(x)); }
const text = (p) => p.then((r) => r.text());

// ---------- 조회 순서 ----------

test("조회 순서: VFS 정확 일치가 응답 표보다 먼저, 응답 표가 그 밖보다 먼저", async () => {
  const { st, win, calls } = setup();
  assert.strictEqual(await text(win.fetch("data/items.json")), '{"from":"vfs"}');
  assert.strictEqual(st.stats.vfsHits, 1);
  assert.strictEqual(st.stats.apiHits, 0);
  const t = await text(win.fetch("/api/items?sort=name&page=1"));
  assert.match(t, /alpha/);
  assert.strictEqual(st.stats.apiHits, 1);
  await assert.rejects(win.fetch("/api/unrecorded"));
  assert.deepStrictEqual(calls.map((c) => c[0]), ["fetch"]);
});

test("POST 는 VFS 를 보지 않고 응답 표로. base64 본문은 바이트로", async () => {
  const { win } = setup();
  const r = await win.fetch("/api/items", { method: "POST", body: "{}" });
  assert.strictEqual(r.status, 201);
  assert.match(await r.text(), /gamma/);
  const img = await (await win.fetch("/api/items/1/avatar")).arrayBuffer();
  assert.deepStrictEqual(Array.from(new Uint8Array(img).slice(0, 4)), [0x89, 0x50, 0x4e, 0x47]);
});

// ---------- 놓친 요청 ----------

test("file: 놓침은 원래 fetch 로 가상 루트 주소를 넘기고 nativeMisses 로 따로 셈", async () => {
  const { st, win, calls } = setup({ href: "file:///site/out/demo.html?__mp=sub%2Fpage.html" });
  await assert.rejects(win.fetch("data/none.json"), /native fail/);
  await assert.rejects(win.fetch("/api/unrecorded"));
  assert.deepStrictEqual(calls.map((c) => c[1]), [VROOT + "sub/data/none.json", VROOT + "api/unrecorded"]);
  assert.deepStrictEqual(st.nativeMisses.map((m) => [m.kind, m.method, m.page]), [["file", "GET", "sub/page.html"], ["api", "GET", "sub/page.html"]]);
  assert.strictEqual(st.stats.nativeMisses, 2);
  assert.strictEqual(st.misses.length, 0);
});

test("http(s) 놓침은 원래 fetch 를 부르지 않고 missStatus(기본 404, 설정값)", async () => {
  const a = setup();
  const r = await a.win.fetch("https://cdn.example.test/x.png");
  assert.strictEqual(r.status, 404);
  assert.strictEqual(a.calls.length, 0);
  assert.deepStrictEqual(a.st.misses.map((m) => [m.kind, m.url]), [["file", "https://cdn.example.test/x.png"]]);
  const abs = await a.win.fetch("https://t.example.test/api/items/1");
  assert.strictEqual(abs.status, 200);
  const mock = structuredCopy(GOLDEN);
  mock.missStatus = 410;
  const b = setup({ mock });
  assert.strictEqual((await b.win.fetch("https://t.example.test/api/none")).status, 410);
});

test("놓친 요청 분류: 응답 표 접두사(첫 마디와 apiPrefixes)면 api, 그 밖은 file. 스킴과 무관", async () => {
  assert.deepStrictEqual(rt.apiPrefixesOf({ apiPrefixes: ["/admin-api/"], routes: [{ path: "/api/a" }, { path: "/" }] }), ["/admin-api", "/api"]);
  assert.strictEqual(rt.classifyMiss("/api/x", ["/api"]), "api");
  assert.strictEqual(rt.classifyMiss("/api", ["/api"]), "api");
  assert.strictEqual(rt.classifyMiss("/apix/y", ["/api"]), "file");
  assert.strictEqual(rt.classifyMiss("/img/a.png", ["/api"]), "file");
  const { st, win } = setup();
  await win.fetch("https://h.example.test/api/none");
  await assert.rejects(win.fetch("/api/none2"));
  assert.strictEqual(st.misses[0].kind, "api");
  assert.strictEqual(st.nativeMisses[0].kind, "api");
});

// ---------- 근사 답, 폴링 ----------

test("가장 가까운 녹화: 다른 키 수, 그다음 숫자와 날짜 거리. nearestHits 와 목록", async () => {
  const routes = [
    { method: "GET", path: "/r", query: "a=1&b=1" },
    { method: "GET", path: "/r", query: "page=1&sort=name" },
    { method: "GET", path: "/r", query: "page=5&sort=name" },
    { method: "GET", path: "/d", query: "day=2026-01-01" },
    { method: "GET", path: "/d", query: "day=2026-03-01" },
  ];
  assert.strictEqual(rt.pickNearest(routes, "GET", "/r", "page=2&sort=name").query, "page=1&sort=name");
  assert.strictEqual(rt.pickNearest(routes, "GET", "/r", "page=4&sort=name").query, "page=5&sort=name");
  assert.strictEqual(rt.pickNearest(routes, "GET", "/d", "day=2026-02-20").query, "day=2026-03-01");
  assert.strictEqual(rt.pickNearest(routes, "POST", "/r", ""), null);
  assert.deepStrictEqual(rt.queryDistance("a=1&c=2", "a=3&b=1"), [2, 0, 2]);
  const { st, win } = setup();
  assert.match(await text(win.fetch("/api/items?page=2&sort=name")), /"page":1/);
  assert.strictEqual(st.stats.nearestHits, 1);
  assert.deepStrictEqual(st.nearest, [{ asked: "GET /api/items?page=2&sort=name", answered: "GET /api/items?page=1&sort=name" }]);
});

test("query 정렬과 키: har-to-mock 과 같은 정렬", () => {
  assert.strictEqual(rt.sortQuery("?sort=name&page=1&a="), "a=&page=1&sort=name");
  assert.strictEqual(rt.keyOf("get", "/api/x", ""), "GET /api/x");
  assert.strictEqual(rt.keyOf("post", "/api/x", "a=1"), "POST /api/x?a=1");
});

test("폴링: 같은 키 녹화를 순서대로, 넷째부터 마지막을 되풀이(seqWraps)", async () => {
  const { st, win } = setup();
  const got = [];
  for (let i = 0; i < 5; i++) got.push(JSON.parse(await text(win.fetch("/api/status"))).step);
  assert.deepStrictEqual(got, [1, 2, 3, 3, 3]);
  assert.strictEqual(st.stats.seqWraps, 2);
});

// ---------- XHR ----------

test("XHR: 응답 표 답은 가짜로, 놓친 file: 은 원래 open 에 가상 루트 주소", async () => {
  const { st, win, calls } = setup();
  const x = new win.XMLHttpRequest();
  const seen = [];
  x.addEventListener("readystatechange", () => seen.push(x.readyState));
  const loaded = new Promise((r) => x.addEventListener("load", r));
  x.open("GET", "/api/config");
  x.setRequestHeader("X-A", "1");
  x.send();
  await loaded;
  assert.strictEqual(x.status, 200);
  assert.match(x.responseText, /light/);
  assert.strictEqual(x.getResponseHeader("Content-Type"), "application/json");
  assert.deepStrictEqual(seen, [1, 2, 3, 4]);
  const j = new win.XMLHttpRequest();
  j.responseType = "json";
  const jl = new Promise((r) => j.addEventListener("loadend", r));
  j.open("GET", "/api/items/1");
  j.send();
  await jl;
  assert.strictEqual(j.response.name, "alpha");
  const n = new win.XMLHttpRequest();
  n.open("GET", "/api/none");
  n.send();
  assert.deepStrictEqual(calls, [["xhr-open", "GET", VROOT + "api/none"], ["xhr-send"]]);
  assert.strictEqual(n.readyState, "native-readyState");
  assert.strictEqual(st.nativeMisses.length, 1);
});

// ---------- 시계 ----------

test("시계: 시작 시각에서 흐르고, 인자 있는 Date 와 정적 함수는 원래대로", () => {
  let real = 1000;
  const start = Date.parse("2026-05-28T09:00:00.000Z");
  const D = rt.makeClock(Date, start, () => real);
  assert.strictEqual(D.now(), start);
  real += 1500;
  assert.strictEqual(D.now(), start + 1500);
  assert.strictEqual(new D().getTime(), start + 1500);
  assert.ok(new D() instanceof Date);
  assert.strictEqual(new D(2020, 0, 2).getFullYear(), 2020);
  assert.strictEqual(new D("2020-01-01T00:00:00Z").getTime(), Date.UTC(2020, 0, 1));
  assert.strictEqual(typeof D(), "string");
  assert.strictEqual(D.UTC(2020, 0, 1), Date.UTC(2020, 0, 1));
  class Sub extends D {}
  assert.ok(new Sub() instanceof Date);
});

test("시계 설치: 설정 시각이면 바꾸고, 이미 바뀐 Date 는 건드리지 않음, null 은 끔", () => {
  const a = setup({ clock: "2026-05-28T09:00:00.000Z" });
  assert.notStrictEqual(a.win.Date, Date);
  assert.ok(Math.abs(a.win.Date.now() - Date.parse("2026-05-28T09:00:00.000Z")) < 5000);
  assert.strictEqual(a.st.clock.installed, true);
  const calls = [];
  const win = fakeWin(HREF, calls);
  const Fake = function FakeDate() {};
  Fake.now = () => 0;
  Fake.parse = Date.parse;
  win.Date = Fake;
  const b = setup({ clock: "2026-05-28T09:00:00.000Z", win });
  assert.strictEqual(b.win.Date, Fake);
  assert.strictEqual(b.st.clock.reason, "date-already-replaced");
  const c = setup({ clock: null });
  assert.strictEqual(c.win.Date, Date);
  assert.strictEqual(c.st.clock.reason, "off");
});

// ---------- 소켓, 비콘 ----------

test("WebSocket, EventSource, sendBeacon 을 막고 기록. 원래 함수는 부르지 않음", async () => {
  const { st, win, calls } = setup();
  const ws = new win.WebSocket("wss://demo.example.test/socket");
  const got = [];
  ws.addEventListener("error", () => got.push("error"));
  ws.onclose = (e) => got.push("close:" + (e.code === undefined ? "?" : e.code));
  const es = new win.EventSource("/api/events");
  es.onerror = () => got.push("es-error");
  assert.strictEqual(ws.readyState, 0);
  assert.strictEqual(win.navigator.sendBeacon("/api/beacon", "ping"), true);
  await tick();
  assert.strictEqual(ws.readyState, win.WebSocket.CLOSED);
  assert.strictEqual(es.readyState, win.EventSource.CLOSED);
  assert.ok(got.includes("error") && got.includes("es-error") && got.some((g) => g.indexOf("close:") === 0));
  assert.deepStrictEqual(st.misses.map((m) => [m.kind, m.method]), [["ws", "WebSocket"], ["ws", "EventSource"], ["beacon", "POST"]]);
  assert.strictEqual(calls.length, 0);
});

// ---------- 쪽 인자 ----------

test("__mp 읽기: 페이지 표에 있으면 그 페이지, 없거나 모르면 진입 페이지", () => {
  const cfg = { entry: "index.html", pages: PAGES };
  assert.strictEqual(rt.pageFromLocation("?x=1&__mp=sub%2Fpage.html", cfg), "sub/page.html");
  assert.strictEqual(rt.pageFromLocation("?__mp=sub/page.html", cfg), "sub/page.html");
  assert.strictEqual(rt.pageFromLocation("?__mp=" + encodeURIComponent("자료/목록 1.html"), cfg), "자료/목록 1.html");
  assert.strictEqual(rt.pageFromLocation("?__mp=none.html", cfg), "index.html");
  assert.strictEqual(rt.pageFromLocation("", cfg), "index.html");
  assert.strictEqual(rt.pageFromLocation("?__mp=__proto__", cfg), "index.html");
});

test("query 상대 링크: 원래 query 뒤에 __mp, 조각은 끝. 왕복 가능", () => {
  assert.strictEqual(rt.pageLink("about.html", "x=1", ""), "?x=1&__mp=about.html");
  assert.strictEqual(rt.pageLink("about.html", "", "#t"), "?__mp=about.html#t");
  assert.strictEqual(rt.pageLink("sub/page.html", "a=1&__mp=index.html", ""), "?a=1&__mp=sub/page.html");
  const ko = rt.pageLink("자료/목록 1.html", "q=1", "");
  assert.strictEqual(ko, "?q=1&__mp=%EC%9E%90%EB%A3%8C/%EB%AA%A9%EB%A1%9D%201.html");
  assert.strictEqual(rt.pageFromLocation(ko.split("#")[0], { entry: "index.html", pages: PAGES }), "자료/목록 1.html");
  assert.strictEqual(rt.virtualPageUrl(VROOT, "sub/page.html", "?x=1&__mp=sub%2Fpage.html", "#h"), VROOT + "sub/page.html?x=1#h");
});

// ---------- 이스케이프 ----------

test("이스케이프 고정 벡터", () => {
  assert.strictEqual(rt.escapeText("<\uE000"), "\uE000\uE002\uE000\uE001");
  assert.strictEqual(rt.escapeText("a\uE001<\uE002"), "a\uE001\uE000\uE002\uE002");
  assert.strictEqual(rt.unescapeText("\uE000\uE001\uE002"), "\uE000\uE002");
  assert.strictEqual(rt.escapeText("</script>"), "\uE000\uE002/script>");
});

test("이스케이프 왕복: 무작위 1,000건과 위험 글자, 결과 안 < 0", () => {
  const alpha = ["<", ">", "!", "-", "/", "s", "c", "r", "i", "p", "t", "S", " ", "\n", "가", "\uE000", "\uE001", "\uE002", "&", '"'];
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const fixed = ["<!--", "<script", "</script>", "<!-- <script> </script> -->", "\uE000\uE002", "\uE000\uE001\uE002<", ""];
  const cases = fixed.slice();
  for (let i = 0; i < 1000; i++) {
    let s = "";
    const len = rnd(40);
    for (let k = 0; k < len; k++) s += alpha[rnd(alpha.length)];
    cases.push(s);
  }
  for (const s of cases) {
    const e = rt.escapeText(s);
    assert.ok(e.indexOf("<") < 0, JSON.stringify(s));
    assert.strictEqual(rt.unescapeText(e), s);
  }
  assert.strictEqual(cases.length, 1007);
});

// ---------- 가상 주소 정규화 ----------

test("가상 주소 정규화: .., / 루트, 퍼센트 인코딩, 한글, 공백, 표지 폴더", () => {
  const ctx = { vroot: VROOT, page: "sub/page.html", dir: "file:///site/out/", self: "file:///site/out/demo.html" };
  const p = (u, c) => { const v = rt.normalizeVirtual(u, c || ctx); return v && [v.path, v.query, v.hash]; };
  assert.deepStrictEqual(p("../../../img/a.png"), ["img/a.png", "", ""]);
  assert.deepStrictEqual(p("../index.html?x=1#h"), ["index.html", "x=1", "#h"]);
  assert.deepStrictEqual(p("/api/items?page=1"), ["api/items", "page=1", ""]);
  assert.deepStrictEqual(p("files/guide%20%EC%95%88%EB%82%B4.md"), ["sub/files/guide 안내.md", "", ""]);
  assert.deepStrictEqual(p("/files/guide 안내.md"), ["files/guide 안내.md", "", ""]);
  assert.strictEqual(rt.normalizeVirtual("/files/guide 안내.md", ctx).rawPath, "files/guide%20%EC%95%88%EB%82%B4.md");
  assert.deepStrictEqual(p(VROOT + "img/a.png"), ["img/a.png", "", ""]);
  assert.deepStrictEqual(p(VROOT + "x/../../../y.js"), ["y.js", "", ""]);
  assert.deepStrictEqual(p("file:///site/out/img/a.png"), ["sub/img/a.png", "", ""]);
  assert.strictEqual(p("file:///site/out/demo.html?__mp=about.html"), null);
  assert.deepStrictEqual(p("file:///elsewhere/a.png"), ["elsewhere/a.png", "", ""]);
  assert.strictEqual(p("file://other-host/site/out/a.png"), null);
  assert.deepStrictEqual(p("file:///site/index.html"), ["index.html", "", ""]);
  assert.deepStrictEqual(rt.normalizeVirtual("file:///C:/api/items?a=1", ctx).alt.path, "api/items");
  assert.strictEqual(p("https://example.test/a.png"), null);
  assert.strictEqual(p("//example.test/a.png"), null);
  assert.deepStrictEqual(p("?q=1"), ["sub/page.html", "q=1", ""]);
  const ko = { vroot: "file:///%ED%99%88/out/.mock-vroot/", page: "index.html" };
  assert.deepStrictEqual(p("file:///홈/out/.mock-vroot/js/a.js", ko), ["js/a.js", "", ""]);
  assert.deepStrictEqual(p("file:///%ED%99%88/out/.mock-vroot/js/a.js", ko), ["js/a.js", "", ""]);
});

// ---------- 요소 주소, 자원 ----------

test("요소 주소: 페이지는 query 상대 주소, VFS 는 blob, 없는 파일은 가상 루트 주소로 한 번 기록", () => {
  const { st } = setup();
  assert.strictEqual(rt.mapUrl(st, "a", "about.html?x=1#t"), "?x=1&__mp=about.html#t");
  assert.strictEqual(rt.mapUrl(st, "a", "#tab2"), "#tab2");
  assert.strictEqual(rt.mapUrl(st, "a", "?x=1&__mp=about.html"), "?x=1&__mp=about.html");
  assert.match(rt.mapUrl(st, "img", "img/logo.png"), /^blob:/);
  assert.match(rt.mapUrl(st, "a", "files/guide%20%EC%95%88%EB%82%B4.md"), /^blob:/);
  assert.strictEqual(rt.mapUrl(st, "img", "https://example.invalid/x.png"), "https://example.invalid/x.png");
  assert.strictEqual(rt.mapUrl(st, "img", "../img/none.png"), VROOT + "img/none.png");
  assert.strictEqual(rt.mapUrl(st, "img", "img/none.png"), VROOT + "img/none.png");
  assert.strictEqual(rt.mapUrl(st, "a", "none.pdf"), VROOT + "none.pdf");
  assert.deepStrictEqual(st.misses.map((m) => [m.kind, m.url]), [["file", VROOT + "img/none.png"]]);
  const css = rt.mapCss(st, ".x{background:url('img/logo.png')} .y{fill:url(#g)} .z{background:url(data:image/png;base64,AA)}");
  assert.match(css, /url\('blob:/);
  assert.match(css, /url\(#g\)/);
  assert.match(css, /url\(data:image/);
  assert.match(rt.mapSrcset("img/logo.png 1x, img/none.png 2x", (u) => rt.mapUrl(st, "img", u)), /^blob:\S+ 1x, file:\S+none\.png 2x$/);
});

test("asset: 내장 CSS 의 @import 따옴표 글도 blob 으로 바꾸고, 서로 부르는 CSS 에서 멈추지 않음", async () => {
  const files = baseFiles();
  files["css/a.css"] = textFile("@import \"b.css\" screen;@import'../css/b.css';@import \"https://x.example.test/c.css\";/* @import \"b.css\" */.q::before{content:\"b.css\"}");
  files["css/b.css"] = textFile("@import 'a.css';.b{color:red}");
  const { st } = setup({ files });
  const read = async (url) => (await fetch(url)).text();
  const css = await read(rt.asset(st, "css/a.css"));
  const m = /^@import "(blob:[^"]+)" screen;@import"(blob:[^"]+)";(.*)$/.exec(css);
  assert.ok(m, css);
  assert.strictEqual(m[1], m[2]);
  assert.strictEqual(m[3], "@import \"https://x.example.test/c.css\";/* @import \"b.css\" */.q::before{content:\"b.css\"}");
  assert.strictEqual(await read(m[1]), "@import \"data:text/css,\";.b{color:red}");
  assert.deepStrictEqual(st.misses, []);
});

test("asset: 디자인 블록이 된 CSS 는 자료 블록과 가져온 블록을 앞에서 부르는 blob 으로 줌. fetch 는 답하지 않음", async () => {
  const { st, calls } = setup();
  const block = (css, assets) => ({ css: { textContent: css }, assets: { textContent: assets } });
  st.design["css/d.css"] = block("/* 안내 */\n.d{background:var(--x)} .e{background:url(none.png)}", ":root{--x:url(data:,)}");
  st.design["css/base.css"] = block(".b{color:red}", "");
  st.cfg.cssImports = { "css/d.css": ["css/base.css"] };
  const read = async (url) => (await fetch(url)).text();
  const url = rt.mapUrl(st, "link", "css/d.css");
  assert.strictEqual(resolveObjectURL(url).type, "text/css;charset=utf-8");
  const css = await read(url);
  const m = /^@import "(blob:[^"]+)";\n@import "(blob:[^"]+)";\n([\s\S]*)$/.exec(css);
  assert.ok(m, css);
  assert.strictEqual(await read(m[1]), ":root{--x:url(data:,)}");
  assert.match(await read(m[2]), /^@import "blob:[^"]+";\n\.b\{color:red\}$/);
  assert.strictEqual(m[3], "/* 안내 */\n.d{background:var(--x)} .e{background:url(" + VROOT + "css/none.png)}");
  assert.deepStrictEqual(st.misses.map((x) => x.url), [VROOT + "css/none.png"]);
  await assert.rejects(st.win.fetch("css/d.css"));
  assert.deepStrictEqual(calls, [["fetch", VROOT + "css/d.css", undefined]]);
});

test("mapCssUrls: 따옴표 안의 괄호와 다른 따옴표, 역슬래시 글자를 주소로 읽고 주석과 문자열 안은 그대로 둠", () => {
  const seen = [];
  const map = (css) => rt.mapCssUrls(css, (u) => { seen.push(u); return "n(1)'.png"; });
  const css = "a{b:url(\"x(1).png\");c:URL( 'say \"hi\".png' );d:url(\"it's.png\");e:url(p\\(1\\).png);f:url(\\0000e9 t.png)}";
  assert.strictEqual(map(css), "a{b:url(\"n(1)'.png\");c:url(\"n(1)'.png\");d:url(\"n(1)'.png\");e:url(\"n(1)'.png\");f:url(\"n(1)'.png\")}");
  assert.deepStrictEqual(seen, ["x(1).png", "say \"hi\".png", "it's.png", "p(1).png", "\u00e9t.png"]);
  seen.length = 0;
  const keep = "/* url(a.png) */ .q::before{content:\"url(b.png)\"} .bg-\\[\\'x\\'\\]{color:red} .bad{b:url(my pic.png)}";
  assert.strictEqual(map(keep), keep);
  assert.deepStrictEqual(seen, []);
  assert.strictEqual(map(".w\\[\\'\\]{b:url(c.png)}"), ".w\\[\\'\\]{b:url(\"n(1)'.png\")}");
});

test("mapCssUrls: image-set 바로 안의 따옴표 글은 주소. type() 과 다른 자리의 글은 그대로", () => {
  const seen = [];
  const out = rt.mapCssUrls(".a{b:image-set(\"a.png\" 1x, 'b\\'c.png' type('image/png') 2x);content:\"d.png\"} .e{b:-WEBKIT-IMAGE-SET(calc(1) url(f.png) 1x, \"g.png\" 2x} .h{content:\"h.png\"}",
    (u) => { seen.push(u); return u === "a.png" ? "blob:1" : null; });
  assert.deepStrictEqual(seen, ["a.png", "b'c.png", "f.png", "g.png"]);
  assert.ok(out.startsWith(".a{b:image-set(url(\"blob:1\") 1x, 'b\\'c.png' type('image/png') 2x);content:\"d.png\"}"), out);
  seen.length = 0;
  rt.mapCssUrls("@supports (b:image-set(\"x.png\" 1x)){.a{b:image-set(\"a.png\" 1x)}} @import \"i.css\" supports(b:image-set(\"y.png\" 1x));.b{b:image-set(\"b.png\" 1x)}", (u) => { seen.push(u); });
  assert.deepStrictEqual(seen, ["a.png", "b.png"], "@supports 의 조건은 묻기만 하고 파일을 부르지 않음");
});

test("앱이 fetch, XHR 로 읽는 페이지: 원래 글로 답함. 응답 표가 먼저이고, GET 과 HEAD 만", async () => {
  const mock = { version: 1, apiPrefixes: ["/api"], routes: [{ method: "GET", path: "/about.html", query: "ajax=1", seq: [{ status: 200, headers: {}, body: "녹화", enc: "utf8" }] }] };
  const { st, win } = setup({ mock });
  const el = (text) => ({ textContent: rt.escapeText(text) }); // 페이지 틀 블록의 요소
  st.tpls = { "about.html": el("<p>소개"), "sub/page.html": el("<b>1</b><a href=\"?__mp=about.html\">가</a><img data-mock-res-src=\"a.png\">끝"), "index.html": el("<p>첫") };
  const changed = ["<a href=\"?__mp=about.html\">", "<img data-mock-res-src=\"a.png\">"];
  const at = (tag) => rt.unescapeText(st.tpls["sub/page.html"].textContent).indexOf(tag);
  st.cfg.pageEdits = { "sub/page.html": [[at(changed[0]), changed[0].length, "<a href=../about.html>"], [at(changed[1]), changed[1].length, "<img src='../a.png'>"]] };
  const text = async (u, init) => (await win.fetch(u, init)).text();
  const r = await win.fetch("sub/page.html?t=1");
  assert.deepStrictEqual([r.status, r.headers.get("content-type"), await r.text()], [200, "text/html", "<b>1</b><a href=../about.html>가</a><img src='../a.png'>끝"]);
  assert.deepStrictEqual([await text("about.html?ajax=1"), await text("/")], ["녹화", "<p>첫"]);
  const x = new win.XMLHttpRequest();
  x.open("GET", "sub/page.html");
  await new Promise((resolve) => { x.addEventListener("load", resolve); x.send(); });
  assert.strictEqual(x.responseText.slice(-1), "끝");
  assert.strictEqual(st.nativeMisses.length, 0);
  await assert.rejects(win.fetch("sub/page.html", { method: "POST" }));
  assert.strictEqual(st.nativeMisses.length, 1);
});

test("asset: data-charset 이 있는 내장 파일은 blob 형식에 그 charset 을 붙임", async () => {
  const files = baseFiles();
  files["a.js"] = Object.assign(textFile("1"), { charset: "utf-8" });
  files["b.js"] = { enc: "base64", text: "x9E=", charset: "euc-kr" };
  files["c.js"] = textFile("1");
  const { st } = setup({ files });
  assert.deepStrictEqual(["a.js", "b.js", "c.js"].map((p) => resolveObjectURL(rt.asset(st, p)).type),
    ["text/javascript;charset=utf-8", "text/javascript;charset=euc-kr", "text/javascript"]);
});

test("asset: blob 주소를 되풀이 재사용, CSS 안 url() 은 그 CSS 기준, 없으면 가상 루트 주소와 기록", async () => {
  const { st } = setup();
  const a = rt.asset(st, "img/logo.png");
  assert.strictEqual(rt.asset(st, "img/logo.png"), a);
  assert.doesNotThrow(() => new URL(a));
  const css = await resolveObjectURL(rt.asset(st, "css/extra.css")).text();
  assert.match(css, /\.a\{background:url\(blob:/);
  assert.match(css, new RegExp("url\\(" + VROOT.replace(/[.]/g, "\\.") + "css/none\\.png\\)"));
  assert.strictEqual(rt.asset(st, "img/없음.png"), VROOT + "img/%EC%97%86%EC%9D%8C.png");
  assert.ok(st.misses.some((m) => m.url === VROOT + "img/%EC%97%86%EC%9D%8C.png"));
  assert.doesNotThrow(() => new URL(rt.asset(st, "img/없음.png")));
});

// ---------- 같은 host 의 file: 주소 ----------

test("같은 host 의 file: 절대 주소: 후보 1, 후보 2 로 응답 표와 VFS 에 맞춤", async () => {
  const { st, win, calls } = setup({ href: "file:///site/out/demo.html?__mp=sub%2Fpage.html" });
  assert.match(await text(win.fetch(new Request("file:///api/items/1"))), /alpha/);
  assert.match(await text(win.fetch("file:///C:/api/items/1")), /alpha/);
  assert.match(await text(win.fetch(new URL("/api/config", win.location.href).href)), /light/);
  assert.strictEqual(await text(win.fetch(new Request("file:///site/data/items.json"))), '{"from":"vfs"}');
  assert.strictEqual(st.stats.apiHits, 3);
  assert.strictEqual(calls.length, 0);
  await assert.rejects(win.fetch("file:///site/none.json"));
  assert.deepStrictEqual(calls.map((c) => c[1]), [VROOT + "none.json"]);
  assert.strictEqual(st.nativeMisses[0].kind, "file");
});

test("다른 host 의 file: 은 응답 표를 먼저 보고 없으면 원래 fetch 로", async () => {
  const { st, win, calls } = setup();
  assert.match(await text(win.fetch("file://share/api/items/1")), /alpha/);
  await assert.rejects(win.fetch("file://share/x/none.png"));
  assert.deepStrictEqual(calls.map((c) => c[1]), ["file://share/x/none.png"]);
  assert.strictEqual(st.nativeMisses.length, 1);
});

test("놓침 셈: http(s) 의 file 꼴 놓침은 같은 method 와 url 한 번만, vfsHits 는 캐시 적중을 빼고 셈", async () => {
  const { st, win } = setup();
  await win.fetch("https://cdn.example.test/x.png");
  await win.fetch("https://cdn.example.test/x.png");
  await win.fetch("https://cdn.example.test/x.png", { method: "POST" });
  await win.fetch("https://h.example.test/api/none");
  await win.fetch("https://h.example.test/api/none");
  assert.deepStrictEqual(st.misses.map((m) => [m.kind, m.method]), [["file", "GET"], ["file", "POST"], ["api", "GET"], ["api", "GET"]]);
  rt.asset(st, "img/logo.png");
  rt.asset(st, "img/logo.png");
  assert.strictEqual(st.stats.vfsHits, 1);
});

// ---------- 쪽 이동, 창 ----------

function navSetup(href) {
  const o = setup({ href });
  const opened = [];
  const real = { opener: "o", focus() { opened.push(["focus", this === real]); }, location: { replace: (u) => opened.push(["replace", u]), assign: (u) => opened.push(["assign", u]) } };
  o.win.open = function (u) { opened.push(["open", u]); return real; };
  rt.patchOpen(o.st);
  return Object.assign(o, { opened, real });
}

// 페이지, 주소 꼴, 붙인 글의 모든 짝을 원본의 URL 규칙과 견줌
const NAV_PAGES = ["index.html", "about.html", "sub/index.html", "sub/p.html", "sub/deep/index.html", "sub/deep/x.html", "a b/index.html", "a b/한'글.html"];
const NAV_REFS = ["/", "./", ".", "../", "..", "../../", "index.html", "./index.html", "about.html", "/about.html", "sub/", "/sub/", "sub/p.html", "../sub/", "../about.html", "deep/", "/sub/deep/x.html", "/a%20b/", "/a b/한'글.html"];
const NAV_LINKS = ["/", "./", "sub/", "/sub/", "sub/deep/", "about.html", "/sub/p.html", "/a%20b/"];
const NAV_ADDS = ["", "p.html", "p.html?id=5", "index.html?x=1#k", "deep/x.html", "deep/", "./p.html", "?id=5", "?id=5.2/3", "#k", "../about.html", "about.html#a.b"];
const NAV_SELF = "file:///d/out/m.html";
// 원본이 여는 [페이지, query, 조각]. 폴더 주소는 index.html. 없는 페이지면 null
function originalPlace(url) {
  const u = new URL(url);
  const page = decodeURIComponent(u.pathname.slice(1)).replace(/(^|\/)$/, "$1index.html");
  return NAV_PAGES.includes(page) ? [page, u.search, u.hash] : null;
}
// 단일 파일이 여는 [페이지, query, 조각]. navigate 이벤트가 주는 절대 주소를 받음
function singlePlace(st, dest) {
  const u = new URL(rt.mapNav(st, dest) || dest, NAV_SELF);
  const query = u.search.slice(1).split("&").filter((x) => x && !x.startsWith("__mp=")).join("&");
  return [u.href.split(/[?#]/)[0] === NAV_SELF ? u.searchParams.get("__mp") || "index.html" : u.href, query && "?" + query, u.hash];
}
test("mapNav: 스크립트가 여는 주소와 페이지 링크에 글을 붙인 주소가 모든 페이지에서 원본과 같은 곳을 엶", () => {
  const pages = Object.fromEntries(NAV_PAGES.map((p) => [p, { css: [] }]));
  let n = 0;
  const same = (st, dest, original, what) => {
    const want = originalPlace(original);
    if (want) { assert.deepStrictEqual(singlePlace(st, dest), want, what); n++; }
  };
  for (const page of NAV_PAGES) {
    const href = NAV_SELF + (page === "index.html" ? "" : rt.pageLink(page, "", ""));
    const win = { WeakMap, Date, URL, location: { href, search: new URL(href).search, hash: "" } };
    const st = rt.createState(win, { version: 1, entry: "index.html", pages, mock: null }, {}, NAV_SELF);
    st.pagePath = page;
    const base = "http://v/" + encodeURI(page);
    for (const ref of NAV_REFS) {
      for (const tail of ["", "?t=1", "?a=1&b=2#h", "#h"]) same(st, new URL(ref + tail, href).href, new URL(ref + tail, base).href, page + " 에서 " + ref + tail);
    }
    for (const link of NAV_LINKS) {
      const to = new URL(link, base).href;
      const place = originalPlace(to);
      for (const add of place ? NAV_ADDS : []) same(st, new URL(NAV_SELF + rt.pageLink(place[0], "", "") + add).href, to + add, page + " 의 " + link + " + " + add);
    }
  }
  assert.ok(n > 500, String(n));
});

// 드라이브 맨 위나 얕은 폴더에서는 "/" 와 위로 올라가는 주소가 같은 file: 주소가 됨
test("mapNav: 단일 파일이 얕은 폴더에 있어도 하위 페이지의 / 는 맨 위 페이지. 맨 위 페이지가 없으면 그 폴더", () => {
  const css = { css: [] };
  const all = { "index.html": css, "sub/index.html": css, "sub/deep/index.html": css, "sub/deep/x.html": css };
  const { "index.html": top, ...noTop } = all;
  const open = (self, pages, entry, dest) => {
    const win = { WeakMap, Date, URL, location: { href: self, search: "", hash: "" } };
    const st = rt.createState(win, { version: 1, entry, pages, mock: null }, {}, self);
    st.pagePath = "sub/deep/x.html";
    return rt.mapNav(st, dest);
  };
  for (const [self, root] of [["file:///C:/o.html", "file:///C:/"], ["file:///C:/m/o.html", "file:///C:/"], ["file:///C:/Users/k/o.html", "file:///C:/"], ["file:///o.html", "file:///"], ["file:///m/o.html", "file:///"]]) {
    assert.strictEqual(open(self, all, "index.html", root), self + "?__mp=index.html", self);
    assert.strictEqual(open(self, all, "index.html", root + "?a=1#x"), self + "?a=1&__mp=index.html#x", self);
  }
  assert.strictEqual(open("file:///C:/m/o.html", all, "index.html", "file:///C:/m/"), "file:///C:/m/o.html?__mp=sub/deep/index.html");
  assert.strictEqual(open("file:///C:/m/o.html", all, "index.html", "file:///C:/m/x.html"), "file:///C:/m/o.html?__mp=sub/deep/x.html");
  assert.strictEqual(open("file:///C:/m/o.html", noTop, "sub/index.html", "file:///C:/"), "file:///C:/m/o.html?__mp=sub/index.html");
});

test("mapNav: 페이지는 query 주소, VFS 는 blob, 없는 대상은 가상 루트 주소. 폴더 밖 file: 도 같은 규칙", () => {
  const { st } = setup({ href: "file:///site/out/demo.html?__mp=sub%2Fpage.html" });
  assert.strictEqual(rt.mapNav(st, "file:///site/index.html"), "file:///site/out/demo.html?__mp=index.html");
  assert.strictEqual(rt.mapNav(st, "../about.html?x=1#t"), "file:///site/out/demo.html?x=1&__mp=about.html#t");
  assert.match(rt.mapNav(st, "/img/logo.png"), /^blob:/);
  assert.strictEqual(rt.mapNav(st, "none.html"), VROOT + "sub/none.html");
  assert.strictEqual(rt.mapNav(st, "https://example.test/"), null);
  assert.strictEqual(rt.mapNav(st, "?x=1&__mp=about.html"), null);
});

test("window.open: 실제 창을 바로 열고, 없는 대상은 가상 루트 주소로 열며 nav 놓침 1건", () => {
  const { st, win, opened, real } = navSetup(HREF);
  win.open("docs/none.pdf");
  assert.deepStrictEqual(opened[0], ["open", VROOT + "docs/none.pdf"]);
  assert.deepStrictEqual(st.misses.map((m) => [m.kind, m.method, m.url]), [["nav", "OPEN", VROOT + "docs/none.pdf"]]);
  win.open("about.html");
  assert.deepStrictEqual(opened[1], ["open", "file:///site/out/demo.html?__mp=about.html"]);
  const b = win.open("about:blank");
  assert.deepStrictEqual(opened[2], ["open", "about:blank"]);
  b.location.replace("sub/page.html");
  assert.deepStrictEqual(opened[3], ["replace", "file:///site/out/demo.html?__mp=sub/page.html"]);
  b.location = "none2.html";
  assert.deepStrictEqual(opened[4], ["assign", VROOT + "none2.html"]);
  assert.strictEqual(b.opener, "o");
  b.opener = null;
  assert.strictEqual(real.opener, null);
  b.focus();
  assert.deepStrictEqual(opened[5], ["focus", true]);
  assert.strictEqual(st.misses.length, 2);
});

test("같은 창 이동: 폴더 밖 file: 페이지는 취소 뒤 query 주소로, 없는 대상도 취소 뒤 가상 루트 주소로", () => {
  const o = setup({ href: "file:///site/out/demo.html?__mp=sub%2Fpage.html" });
  const went = [];
  o.win.location.assign = (u) => went.push(["assign", u]);
  o.win.location.replace = (u) => went.push(["replace", u]);
  o.win.navigation = new EventTarget();
  rt.patchNavigate(o.st);
  const fire = (url, type, sameDocument) => {
    const e = new Event("navigate", { cancelable: true });
    Object.assign(e, { navigationType: type || "push", destination: { url, sameDocument: !!sameDocument }, hashChange: false, downloadRequest: null });
    o.win.navigation.dispatchEvent(e);
    return e.defaultPrevented;
  };
  assert.strictEqual(fire("file:///site/index.html"), true);
  assert.deepStrictEqual(went[0], ["assign", "file:///site/out/demo.html?__mp=index.html"]);
  assert.strictEqual(fire("file:///site/other.html", "replace"), true);
  assert.deepStrictEqual(went[1], ["replace", VROOT + "other.html"]);
  assert.strictEqual(fire(VROOT + "other.html", "replace"), false);
  assert.strictEqual(fire("file:///site/out/demo.html?__mp=about.html"), false);
  assert.strictEqual(fire("file:///site/index.html", "traverse"), false);
  assert.strictEqual(fire("file:///site/out/demo.html?q=1"), true);
  assert.deepStrictEqual(went[2], ["assign", "file:///site/out/demo.html?q=1&__mp=sub/page.html"]);
  assert.strictEqual(fire("file:///site/out/demo.html?q=1", "push", true), false);
  assert.deepStrictEqual(o.st.misses.map((m) => [m.kind, m.url]), [["nav", VROOT + "other.html"]]);
});

test("srcset: 주소 안 쉼표는 주소의 일부, data: 항목만 건너뜀", () => {
  const f = (u) => "M(" + u + ")";
  assert.strictEqual(rt.mapSrcset("a.png 1x,b.png 2x", f), "M(a.png) 1x, M(b.png) 2x");
  assert.strictEqual(rt.mapSrcset("data:image/png;base64,AA 1x, b.png 2x", f), "data:image/png;base64,AA 1x, M(b.png) 2x");
  assert.strictEqual(rt.mapSrcset(" a.png, b.png 100w", f), "M(a.png), M(b.png) 100w");
});

// ---------- 디자인 블록 켜기(media, alternate) ----------

// arrangeBlocks 가 쓰는 만큼만 흉내 낸 head 와 style 요소
function fakeHead(names) {
  const head = { kids: [] };
  head.insertBefore = (n, ref) => {
    const at = head.kids.indexOf(n);
    if (at >= 0) head.kids.splice(at, 1);
    head.kids.splice(ref ? head.kids.indexOf(ref) : head.kids.length, 0, n);
    n.parentNode = head;
  };
  head.removeChild = (n) => { head.kids.splice(head.kids.indexOf(n), 1); };
  const mk = (src, role) => {
    const a = { "data-src": src };
    if (role) a["data-role"] = role;
    const el = { attrs: a, disabled: false, getAttribute: (k) => (k in a ? a[k] : null),
      setAttribute: (k, v) => { a[k] = String(v); }, removeAttribute: (k) => { delete a[k]; } };
    head.insertBefore(el, null);
    return el;
  };
  const design = names.map((n) => mk(n));
  const assets = names.map((n) => mk(n, "mock-assets"));
  const doc = {
    createTextNode: () => ({ text: true }),
    querySelectorAll: (sel) => (sel.indexOf("mock-assets") >= 0 ? assets : design).filter((e) => head.kids.indexOf(e) >= 0)
  };
  return { doc, head, design, assets };
}
const DESIGN_SEL = 'style[data-src]:not([data-role])';
const ASSET_SEL = 'style[data-role="mock-assets"][data-src]';

test("디자인 블록: media 항목이면 디자인 블록과 정적 자원 블록 모두 그 media(print 는 화면에 적용 안 됨)", () => {
  const h = fakeHead(["main.css", "print.css"]);
  h.design[0].setAttribute("media", "print");
  const want = ["main.css", { src: "print.css", media: "print" }];
  rt.arrangeBlocks(h.doc, DESIGN_SEL, want);
  rt.arrangeBlocks(h.doc, ASSET_SEL, want);
  for (const list of [h.design, h.assets]) {
    assert.strictEqual(list[0].getAttribute("media"), null);
    assert.strictEqual(list[1].getAttribute("media"), "print");
    assert.deepStrictEqual(list.map((e) => e.disabled), [false, false]);
  }
});

test("디자인 블록: alternate 항목은 순서대로 두되 꺼 둠, 목록 밖 블록도 꺼짐", () => {
  const h = fakeHead(["dark.css", "main.css", "other.css"]);
  const want = ["main.css", { src: "dark.css", alternate: true }];
  rt.arrangeBlocks(h.doc, DESIGN_SEL, want);
  rt.arrangeBlocks(h.doc, ASSET_SEL, want);
  for (const list of [h.design, h.assets]) {
    assert.deepStrictEqual(list.map((e) => [e.attrs["data-src"], e.disabled]), [["dark.css", true], ["main.css", false], ["other.css", true]]);
  }
  const order = h.head.kids.filter((e) => !e.text).map((e) => (e.attrs["data-role"] ? "a:" : "d:") + e.attrs["data-src"]);
  assert.deepStrictEqual(order, ["d:main.css", "d:dark.css", "d:other.css", "a:main.css", "a:dark.css", "a:other.css"]);
});

// ---------- 설치와 원문 안전 ----------

test("설치 경로: module 이 없으면 window.__mock 을 만들고 boot 전 asset 은 오류", () => {
  const win = {};
  runRuntime(undefined, win);
  assert.strictEqual(typeof win.__mock.boot, "function");
  assert.strictEqual(win.__mock.version, rt.VERSION);
  assert.throws(() => win.__mock.asset("a.png"), /boot/);
  assert.ok(Array.isArray(win.__mock.misses));
});

test("원문 안전: 인라인 script 를 깨는 글자와 ES2018 이후 문법 기호가 없음", () => {
  assert.ok(!/<\/script|<!--|<script/i.test(SRC));
  assert.ok(!/\?\.|\?\?/.test(SRC));
  assert.ok(!/\.\.\.[A-Za-z_$]/.test(SRC.replace(/\/\*[\s\S]*?\*\//g, "")));
  // 런타임은 단일 HTML 마다 그대로 들어가므로 크기를 막아 둠. 파일은 나누지 않음(빌드가 블록 하나로 넣음).
  // 80000 에서 올림: srcdoc 틀 안의 주소와 이동, XHR 의 XML 문서, 조각 이동을 고치는 데 약 6,000자가 듦.
  // 88000 에서 올림: 조각만 다른 주소로 보내는 POST form 과 @supports 조건 안의 image-set 을 고치는 데 약 300자가 듦.
  // 89000 에서 올림: file:// 의 새 문서에 sessionStorage 가 빈 채로나 옛 값으로 열리는 것을 막고, 그래도 덜 오면 되돌리는 데(carrySession) 약 5,600자가 듦
  assert.ok(SRC.length <= 95500, String(SRC.length));
});

// ---------- 저장소 미리 채우기 ----------

function fakeStorage(init) {
  const m = new Map(Object.entries(init || {}));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, map: m };
}

test("저장소: 설정 storage 의 키가 없을 때만 넣고, 있으면 그대로 둠", () => {
  const win = fakeWin(HREF, []);
  win.localStorage = fakeStorage({ kept: "old" });
  win.sessionStorage = fakeStorage();
  const cfg = { version: 1, entry: "index.html", pages: PAGES, mock: null,
    storage: { local: { token: "t-1", kept: "new" }, session: { step: "2" } } };
  const st = rt.createState(win, cfg, baseFiles(), HREF);
  rt.seedStorage(st);
  assert.strictEqual(win.localStorage.getItem("token"), "t-1");
  assert.strictEqual(win.localStorage.getItem("kept"), "old");
  assert.strictEqual(win.sessionStorage.getItem("step"), "2");
  assert.deepStrictEqual(st.misses, []);
});

test("저장소: 접근 예외면 misses 에 storage 로 남기고 다른 키는 계속 채움", () => {
  const win = fakeWin(HREF, []);
  Object.defineProperty(win, "localStorage", { get() { const e = new Error("denied"); e.name = "SecurityError"; throw e; } });
  win.sessionStorage = fakeStorage();
  const cfg = { version: 1, entry: "index.html", pages: PAGES, mock: null, storage: { local: { token: "t-1" }, session: { step: "2" } } };
  const st = rt.createState(win, cfg, baseFiles(), HREF);
  rt.seedStorage(st);
  assert.strictEqual(win.sessionStorage.getItem("step"), "2");
  assert.strictEqual(st.misses.length, 1);
  const m = st.misses[0];
  assert.deepStrictEqual([m.kind, m.method, m.url, m.area, m.reason], ["storage", "SET", "token", "local", "SecurityError"]);
});

test("저장소: 설정에 storage 가 없으면 저장소에 손대지 않음", () => {
  const win = fakeWin(HREF, []);
  Object.defineProperty(win, "localStorage", { get() { throw new Error("손대면 안 됨"); } });
  const st = rt.createState(win, { version: 1, entry: "index.html", pages: PAGES, mock: null }, baseFiles(), HREF);
  rt.seedStorage(st);
  assert.deepStrictEqual(st.misses, []);
});

test("origin 과 bodyMissing 칸이 있는 응답 표도 오류 없이 답함", async () => {
  const route = (origin, path_, item) => ({ origin, method: "GET", path: path_, query: "", seq: [Object.assign({ status: 200, headers: {}, enc: "utf8", t: 0 }, item)] });
  const mock = { apiPrefixes: ["/api"], pageOrigin: "https://a.example.test", routes: [route("https://a.example.test", "/api/a", { body: "a" }),
    route("https://b.example.test", "/api/a", { body: "b" }), route("https://b.example.test", "/api/none", { body: "", bodyMissing: true })] };
  const { win } = setup({ mock, keepRoutes: true });
  assert.strictEqual(await text(win.fetch("/api/a")), "a");
  assert.strictEqual(await text(win.fetch("https://b.example.test/api/none")), "");
});

test("응답 머리: latin1 밖 글자는 UTF-8 바이트의 글로, 줄바꿈은 빈칸으로 냄", () => {
  assert.deepStrictEqual(["a\tb \xE9", "보고서", "a\r\nb"].map(rt.wireHeader), ["a\tb \xE9", Buffer.from("보고서").toString("latin1"), "a  b"]);
});

// ---------- 두 origin, 응답 주소, 재조회 ----------

const HOST_A = "https://a.example.test";
const HOST_B = "https://b.example.test";
function originMock() {
  const route = (origin, query, bodies) => ({ origin, method: "GET", path: "/api/a", query, seq: bodies.map((body) => ({ status: 200, headers: {}, body, enc: "utf8" })) });
  return { apiPrefixes: ["/api"], pageOrigin: HOST_A, routes: [route(HOST_A, "", ["a1", "a2"]), route(HOST_B, "", ["b1", "b2"]), route(HOST_B, "only=b", ["b3"])] };
}

test("두 origin: 같은 경로의 답과 순서가 섞이지 않고, 상대 주소는 페이지의 origin, 근사 답도 그 origin 안에서만", async () => {
  const { st, win } = setup({ mock: originMock(), keepRoutes: true });
  const got = [];
  for (const u of [HOST_B + "/api/a", "/api/a", HOST_A + "/api/a", HOST_B + "/api/a", "/api/a?only=b"]) got.push(await text(win.fetch(u)));
  assert.deepStrictEqual(got, ["b1", "a1", "a2", "b2", "a2"]);
  assert.deepStrictEqual(st.nearest, [{ asked: "GET /api/a?only=b", answered: "GET " + HOST_A + "/api/a" }]);
});

test("두 origin: 녹화에 없는 origin 은 그 경로가 있어도 놓침으로 기록하고 missStatus", async () => {
  const { st, win } = setup({ mock: originMock(), keepRoutes: true });
  assert.strictEqual((await win.fetch("https://c.example.test/api/a")).status, 404);
  const x = new win.XMLHttpRequest();
  x.open("GET", "https://c.example.test/api/a", false);
  x.send();
  assert.strictEqual(x.status, 404);
  assert.deepStrictEqual(st.misses.map((m) => [m.kind, m.url]), [["api", "https://c.example.test/api/a"], ["api", "https://c.example.test/api/a"]]);
  assert.strictEqual(st.stats.apiHits, 0);
});

test("응답 주소: Response.url 과 responseURL 은 조각을 뺀 절대 주소", async () => {
  const { win } = setup({ href: "file:///site/out/demo.html?__mp=sub%2Fpage.html" });
  const urls = [["/api/config", VROOT + "api/config"], ["../data/items.json#x", VROOT + "data/items.json"],
    ["https://t.example.test/api/config?a=1#x", "https://t.example.test/api/config?a=1"], ["https://t.example.test/none.png", "https://t.example.test/none.png"]];
  for (const [asked, want] of urls) {
    const res = await win.fetch(asked);
    // 앱이 응답을 Proxy 로 감싸거나 clone 을 바꿔 넣어도 원래 응답처럼 던지지 않음
    const wrapped = new Proxy(res, { get: (o, k) => (k === "url" ? "앱" : typeof o[k] === "function" ? o[k].bind(o) : o[k]) });
    assert.deepStrictEqual([wrapped.clone().url, wrapped.url], [want, "앱"]);
    const copy = res.clone();
    assert.deepStrictEqual([res.url, copy.url, copy.clone().url], [want, want, want]);
    assert.deepStrictEqual([copy.status, await copy.text()], [res.status, await res.text()]);
    assert.deepStrictEqual(Object.keys(res), []);
    res.clone = () => "앱";
    assert.strictEqual(res.clone(), "앱");
    const x = new win.XMLHttpRequest();
    x.open("GET", asked, false);
    x.send();
    assert.strictEqual(x.responseURL, want);
  }
});

const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const took = async (fn) => { const t0 = Date.now(); await fn(); return Date.now() - t0; };

test("재조회: 답은 다음 작업에서 옴. 녹화를 다 쓴 조회를 답을 받자마자 이어 부르면 세 번째부터 1초 늦춤(fetch, XHR)", async () => {
  const { win } = setup();
  const order = [];
  const p = win.fetch("/api/config").then(() => order.push("답"));
  for (let i = 0; i < 50; i++) await null;
  order.push("작업 끝");
  await p;
  assert.deepStrictEqual(order, ["작업 끝", "답"]);
  const ask = () => win.fetch("/api/config");
  assert.ok((await took(async () => { await ask(); await ask(); })) < 300);
  assert.ok((await took(ask)) >= 950);
  const xhr = () => new Promise((resolve) => {
    const x = new win.XMLHttpRequest();
    x.addEventListener("load", resolve);
    x.open("GET", "/api/config");
    x.send();
  });
  assert.ok((await took(xhr)) >= 950);
  await nap(1050);
  assert.ok((await took(ask)) < 300, "쉬었다 부르면 다시 바로 답함");
});

test("재조회: 1초보다 드물게 되풀이하거나 한꺼번에 부르면 늦추지 않음", async () => {
  const { st, win } = setup();
  for (let i = 0; i < 5; i++) {
    assert.ok((await took(() => win.fetch("/api/config"))) < 300, String(i));
    await nap(1010);
  }
  for (let i = 0; i < 2; i++) {
    assert.ok((await took(() => Promise.all([1, 2, 3, 4, 5].map(() => win.fetch("/api/items/1"))))) < 300, String(i));
  }
  assert.strictEqual(st.stats.seqWraps, 4 + 9);
});

test("재조회: 늦추는 동안이나 부르기 전에 abort 하면 AbortError. 다시 연 XHR 에 앞 답이 오지 않음", async () => {
  const { st, win } = setup();
  const ask = (init) => win.fetch("/api/config", init);
  for (let i = 0; i < 3; i++) await ask();
  const c = new AbortController();
  setTimeout(() => c.abort(), 50);
  const ms = await took(() => assert.rejects(ask({ signal: c.signal }), { name: "AbortError" }));
  assert.ok(ms < 500, String(ms));
  const hits = st.stats.apiHits;
  await assert.rejects(ask({ signal: c.signal }), { name: "AbortError" });
  await assert.rejects(win.fetch(new Request("file:///api/config", { signal: c.signal })), { name: "AbortError" });
  assert.strictEqual(st.stats.apiHits, hits);
  const x = new win.XMLHttpRequest();
  const got = [];
  x.addEventListener("load", () => got.push(x.responseText));
  x.open("GET", "/api/config");
  x.send();
  x.open("GET", "/api/items/1");
  x.send();
  await nap(1100);
  assert.deepStrictEqual(got.map((g) => /alpha/.test(g)), [true]);
});

test("상태 글: fetch 와 XHR 이 녹화한 statusText 를 줌. 칸이 없는 옛 응답 표는 200 만 OK, latin1 밖 글자도 던지지 않음", async () => {
  const seq = (path_, status, statusText) => ({ method: "GET", path: path_, query: "", seq: [Object.assign({ status, headers: {}, body: "x", enc: "utf8" }, statusText === undefined ? {} : { statusText })] });
  const mock = { apiPrefixes: ["/api"], routes: [seq("/api/none", 404, "Not Found"), seq("/api/h2", 200, ""), seq("/api/own", 409, "Busy\nnow"), seq("/api/ko", 500, "실패"), seq("/api/old", 200), seq("/api/old404", 404)] };
  const { win } = setup({ mock, keepRoutes: true });
  const want = { "/api/none": "Not Found", "/api/h2": "", "/api/own": "Busy now", "/api/ko": Buffer.from("실패").toString("latin1"), "/api/old": "OK", "/api/old404": "",
    "data/items.json": "OK", "https://t.example.test/api/no": "Not Found" };
  for (const [url, text_] of Object.entries(want)) {
    const res = await win.fetch(url);
    assert.deepStrictEqual([res.statusText, res.clone().statusText], [text_, text_], url);
    const x = new win.XMLHttpRequest();
    x.open("GET", url, false);
    assert.strictEqual(x.statusText, "", url + " 보내기 전");
    x.send();
    assert.deepStrictEqual([x.status, x.statusText], [res.status, text_], url);
  }
  const gone = new win.XMLHttpRequest();
  gone.open("GET", "/api/none");
  gone.abort();
  assert.strictEqual(gone.statusText, "");
});

// ---------- 페이지를 지키는 주소 ----------

test("단일 파일 자신의 주소에 __mp 가 없으면 지금 페이지의 주소로 봄. 진입 페이지는 그대로", () => {
  const list = setup({ href: "file:///site/out/demo.html?__mp=sub%2Fpage.html" }).st;
  const self = "file:///site/out/demo.html";
  assert.strictEqual(rt.mapNav(list, self + "?q=1#x"), self + "?q=1&__mp=sub/page.html#x");
  assert.strictEqual(rt.mapNav(list, "/site/out/demo.html?q=1"), self + "?q=1&__mp=sub/page.html");
  assert.strictEqual(rt.mapUrl(list, "a", "/site/out/demo.html?q=1"), "?q=1&__mp=sub/page.html");
  assert.strictEqual(rt.mapUrl(list, "a", self + "?q=1#"), "?q=1&__mp=sub/page.html#");
  assert.strictEqual(rt.mapNav(list, self + "?q=1&__mp=about.html"), null);
  const entry = setup().st;
  assert.strictEqual(rt.mapNav(entry, self + "?q=1"), null);
  assert.strictEqual(rt.mapNav(entry, "/site/out/demo.html?q=1"), null);
});

test("페이지 링크의 페이지 이름에 이어진 글은 원래 주소 뒤에 붙인 것으로 풂. 이름이 맞으면 그대로", () => {
  const pages = Object.assign({ "about.htm": { css: [] }, "it's 1.html": { css: [] }, "site/a.html": { css: [] } }, PAGES);
  const { st } = setup();
  st.cfg.pages = pages;
  const map = (link, text) => rt.mapUrl(st, "a", link + text);
  assert.strictEqual(map("?__mp=about.html", "?id=5"), "?id=5&__mp=about.html");
  assert.strictEqual(map("?id=&__mp=about.html", "5"), "?id=5&__mp=about.html");
  assert.strictEqual(map("?id=&__mp=about.html", "5&x=1#a"), "?id=5&x=1&__mp=about.html#a");
  assert.strictEqual(map("?__mp=about.html", "?id=5&__mp=index.html"), "?id=5&__mp=about.html"); // 지금 페이지의 location.search 를 붙임
  assert.strictEqual(map("?id=&__mp=it's%201.html", "5"), "?id=5&__mp=it's%201.html");
  assert.strictEqual(map(rt.pageLink("about.html", "a=1&", ""), "x=2"), "?a=1&x=2&__mp=about.html");
  assert.strictEqual(map("file:///site/out/demo.html?__mp=about.html", "?id=5"), "?id=5&__mp=about.html");
  // # 로 끝나는 주소는 # 가 남아야 다음에 붙이는 글이 조각이 됨
  assert.strictEqual(map("about.html?id=1#", ""), "?id=1&__mp=about.html#");
  assert.strictEqual(map("?__mp=about.html", "?id=5#"), "?id=5&__mp=about.html#");
  // index.html? 뒤에 붙인 값의 점과 / 는 파일 이름이 아님. 폴더 주소 뒤의 파일 이름은 그 폴더에서 찾음
  assert.strictEqual(map("?__mp=index.html", "user.name=kim&b=1"), "?user.name=kim&b=1&__mp=index.html");
  assert.strictEqual(map("?__mp=index.html", "to=/a/b.html#x"), "?to=/a/b.html&__mp=index.html#x");
  assert.strictEqual(map("?__mp=index.html", "about.html?a=1"), "?a=1&__mp=about.html");
  assert.strictEqual(map("file:///site/about.html?id=1#", ""), "?id=1&__mp=about.html#");
  assert.strictEqual(map("file:///site/a.html?id=1#", ""), "?id=1&__mp=site/a.html#"); // 루트 주소로 본 후보
  assert.strictEqual(rt.mapNav(st, "?__mp=about.html?id=5"), "file:///site/out/demo.html?id=5&__mp=about.html");
  for (const same of ["?__mp=about.html", "?__mp=about.html#", "?a=1&__mp=about.html&x=1#a", "?__mp=sub%2Fpage.html", "?__mp=none.html?id=5"]) {
    assert.strictEqual(rt.mapUrl(st, "a", same), same);
    assert.strictEqual(rt.mapNav(st, same), null);
  }
});

test("CSS 의 범위를 넘는 글자 번호, 0, 서로게이트는 대체 글자로 읽음", () => {
  const seen = [];
  rt.mapCssTokens('url("a\\110000 b\\0 c\\d800 d\\dfff e\\1f600 f\\ffffff.png")', (m, ref) => { seen.push(ref); return null; });
  assert.deepStrictEqual(seen, ["a\uFFFDb\uFFFDc\uFFFDd\uFFFDe\u{1F600}f\uFFFD.png"]);
});

test("글로 넣는 HTML: 되돌릴 수 없는 원래 글만 자리표로 남기고, template 안과 noscript 는 그대로 둠. 주소가 없는 글은 같은 글", () => {
  const { st } = setup();
  const map = (html) => rt.mapWritten(st, html, true, true).replace(/blob:[^"' )]+/g, "B");
  assert.strictEqual(map("<img src=img/logo.png><img src='./img/logo.png'>"), '<img src="B"><img src="B" data-mock-raw-src="./img/logo.png">');
  assert.strictEqual(map('<b style="background:url(img/logo.png)">'), '<b style="background:url(B)" data-mock-raw-style="background:url(img/logo.png)">');
  assert.strictEqual(map('<a href="about.html">'), '<a href="?__mp=about.html">');
  // plaintext 뒤는 끝까지 글. 닫는 태그도 글임
  const plain = '<plaintext><img src="img/logo.png"></plaintext><img src="img/logo.png">';
  assert.strictEqual(map(plain), plain);
  const keep = '<template><img src="{{주소}}"><template></template><img src="img/logo.png"></template><noscript><img src="img/logo.png"></noscript><p a=1 b>x</p>';
  assert.strictEqual(map(keep), keep);
  assert.strictEqual(map("</template><img src=img/logo.png>"), '</template><img src="B">');
  assert.deepStrictEqual(st.misses, []);
});

test("글로 넣는 HTML: 없는 파일의 주소에 든 틀의 자리({n})는 글 그대로 남고, 채운 글을 넣으면 그 파일이 됨", () => {
  const { st } = setup({ href: "file:///site/out/demo.html?__mp=sub%2Fpage.html" });
  const map = (html) => rt.mapWritten(st, html, true, true).replace(/blob:[^"' )]+/g, "B");
  const part = map('<img src="../img/{이름}.png">');
  assert.ok(part.startsWith('<img src="' + VROOT + 'img/{이름}.png"'), part);
  assert.match(map(part.replace(/\{이름\}/g, "logo")), /^<img src="B"/);
  const whole = map('<img src="{{주소}}">');
  assert.match(map(whole.replace(/\{\{주소\}\}/g, "/img/logo.png")), /^<img src="B"/);
  assert.match(map(whole.replace(/\{\{주소\}\}/g, "../img/logo.png")), /^<img src="B"/);
  assert.match(map(whole.replace(/\{\{주소\}\}/g, "https://x.example.test/a.png")), /^<img src="https:\/\/x\.example\.test\/a\.png"/);
  assert.match(map(whole.replace(/\{\{주소\}\}/g, "data:image/gif;base64,R0")), /^<img src="data:image\/gif;base64,R0"/);
  assert.deepStrictEqual(st.misses.map((m) => m.url), [VROOT + "img/%7B%EC%9D%B4%EB%A6%84%7D.png", VROOT + "sub/%7B%7B%EC%A3%BC%EC%86%8C%7D%7D"]);
});

test("document.write 의 글: 온전한 태그의 주소만 바꾸고 script 와 style 의 내용, 주석, 잘린 태그는 그대로 둠", () => {
  const { st } = setup();
  const map = (html) => rt.mapWritten(st, html).replace(/blob:[^"' )]+/g, "B");
  assert.strictEqual(map("<script src='js/x.js'></scr" + "ipt>"), "<script src=\"" + VROOT + "js/x.js\"></script>");
  assert.strictEqual(map("<IMG alt='a>b' src=img/logo.png><a href=\"about.html?a=1&amp;b=2\">x</a>"),
    "<IMG alt='a>b' src=\"B\"><a href=\"?a=1&amp;b=2&amp;__mp=about.html\">x</a>");
  const keep = "<script>var s = '<img src=\"img/logo.png\">';</script><!-- <img src=\"img/logo.png\"> --><p title=\"a\">1 < 2</p><img src=\"img/lo";
  assert.strictEqual(map(keep), keep);
  // srcdoc 은 그 문서를 지켜보기 전에 그려지므로 style 의 내용도 미리 바꿈
  const css = "<style>p{background:url(img/logo.png)} /* url(img/logo.png) */</style><script>var s = 'url(img/logo.png)';</script>";
  assert.strictEqual(map(css), css);
  assert.strictEqual(rt.mapWritten(st, css, true).replace(/blob:[^"' )]+/g, "B"), css.replace("url(img/logo.png)", "url(B)"));
});
