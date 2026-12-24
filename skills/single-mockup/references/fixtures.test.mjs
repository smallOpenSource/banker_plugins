// 시험 자료(fixtures) 일관성 검사. Node 내장 모듈만 사용한다.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const FX = path.join(here, "fixtures");
const SPA = path.join(FX, "demo-spa");
const read = (p) => fs.readFileSync(p, "utf8");
const readJson = (p) => JSON.parse(read(p));

// 의도된 누락: 음성 대조 페이지가 일부러 가리키는 자원
const INTENDED_MISSING = ["img/none.png", "img/none2.png", "sub/data/none.json"];

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]);
}

// 외부 주소, 해시, 데이터 주소, 스킴이 있는 값은 파일 참조가 아님
function isLocalRef(v) {
  return v && !/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(v);
}

function refsOfHtml(html) {
  // script 안의 글자(JS 가 만드는 주소)는 제외하고 태그 속성만 본다
  html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (s) => s.slice(0, s.indexOf(">") + 1));
  const out = [];
  const re = /\b(?:src|href)\s*=\s*"([^"]*)"/gi;
  let m;
  while ((m = re.exec(html))) if (isLocalRef(m[1])) out.push(m[1].split(/[?#]/)[0]);
  return out.filter(Boolean);
}

function refsOfCss(css) {
  const out = [];
  const re = /url\(\s*["']?([^"')]+)["']?\s*\)/gi;
  let m;
  while ((m = re.exec(css))) if (isLocalRef(m[1])) out.push(m[1]);
  return out;
}

test("필수 파일이 모두 있다", () => {
  const need = [
    "demo.har", "demo-mock.expected.json",
    "demo-spa/index.html", "demo-spa/about.html", "demo-spa/sub/page.html", "demo-spa/sub/leak.html",
    "demo-spa/css/design.css", "demo-spa/css/layout.css", "demo-spa/js/app.js", "demo-spa/js/data/extra.js",
    "demo-spa/img/logo.png", "demo-spa/img/bg.svg", "demo-spa/data/items.json",
    "demo-spa/files/guide.md", "demo-spa/fonts/demo.woff2", "demo-spa/fonts/OFL-NotoSansKR.md",
    "demo-spa/esm.html", "demo-spa/js/esm-app.js",
  ];
  for (const f of need) assert.ok(fs.existsSync(path.join(FX, f)), "없음: " + f);
});

// git archive 의 tar 를 한국어 Windows 의 tar 로 풀면 비ASCII 이름이 깨질 수 있음. 그런 이름은 시험이 임시 폴더에 만듦
test("시험 자료의 파일 이름은 공백 없는 ASCII 뿐", () => {
  assert.deepEqual(walk(FX).map((f) => path.relative(FX, f)).filter((f) => !/^[!-~]+$/.test(f)), []);
});

test("글꼴은 woff2 이고 라이선스 원문이 있다", () => {
  const f = fs.readFileSync(path.join(SPA, "fonts/demo.woff2"));
  assert.equal(f.subarray(0, 4).toString("latin1"), "wOF2");
  assert.match(read(path.join(SPA, "fonts/OFL-NotoSansKR.md")), /SIL OPEN FONT LICENSE/i);
});

test("HAR 는 유효한 1.2 이고 비밀 머리와 token 키와 base64 본문과 같은 경로 다른 query 가 있다", () => {
  const har = readJson(path.join(FX, "demo.har"));
  assert.equal(har.log.version, "1.2");
  const es = har.log.entries;
  assert.ok(es.length > 0);
  const names = new Set(es.flatMap((e) => e.request.headers.concat(e.response.headers).map((h) => h.name)));
  for (const n of ["Authorization", "Cookie", "Set-Cookie"]) assert.ok(names.has(n), "머리 없음: " + n);
  assert.ok(es.some((e) => /"token"\s*:/.test(e.response.content.text || "")), "token 키 본문 없음");
  assert.ok(es.some((e) => e.response.content.encoding === "base64"), "base64 본문 없음");
  const queries = new Set(es.map((e) => new URL(e.request.url)).filter((u) => u.pathname === "/api/items" && u.search).map((u) => u.search));
  assert.ok(queries.size >= 2, "같은 경로 다른 query 2건 미만");
  assert.equal(es.filter((e) => new URL(e.request.url).pathname === "/api/status").length, 3);
});

test("골든은 유효하고 HAR 와 맞고 비밀이 없다", () => {
  const raw = read(path.join(FX, "demo-mock.expected.json"));
  const g = JSON.parse(raw);
  const har = readJson(path.join(FX, "demo.har"));
  assert.equal(g.version, 1);
  assert.equal(g.source.entries, har.log.entries.length);
  assert.ok(g.routes.length > 0);
  for (const r of g.routes) {
    assert.ok(r.seq.length > 0);
    for (const s of r.seq) {
      assert.ok(["utf8", "base64"].includes(s.enc));
      assert.deepEqual(Object.keys(s.headers), ["content-type"]);
    }
  }
  assert.ok(g.routes.some((r) => r.seq.some((s) => s.enc === "base64")));
  assert.equal(g.routes.find((r) => r.path === "/api/status").seq.length, 3);
  for (const bad of ["Authorization", "Set-Cookie", "demo-fake", "tok-demo"]) {
    assert.ok(!raw.includes(bad), "골든에 비밀 흔적: " + bad);
  }
  assert.ok(raw.includes('\\"token\\":\\"***\\"'));
  // 라우트 query 는 키 정렬 상태
  for (const r of g.routes) {
    const keys = r.query ? r.query.split("&").map((p) => p.split("=")[0]) : [];
    assert.deepEqual(keys, [...keys].sort(), "query 정렬 아님: " + r.query);
  }
});

test("데모 앱이 참조하는 상대 파일이 모두 있다(의도된 누락 제외)", () => {
  const missing = [];
  const check = (from, ref) => {
    const p = path.resolve(path.dirname(from), decodeURI(ref));
    if (!fs.existsSync(p)) missing.push(path.relative(SPA, from) + " -> " + ref);
  };
  for (const f of walk(SPA)) {
    if (f.endsWith(".html")) for (const r of refsOfHtml(read(f))) check(f, r);
    if (f.endsWith(".css")) for (const r of refsOfCss(read(f))) check(f, r);
  }
  // JS 가 currentScript.src 기준으로 만드는 주소
  const app = path.join(SPA, "js/app.js");
  const re = /new URL\("([^"]+)",\s*(?:document\.currentScript|s)\.src\)/g;
  let m;
  let n = 0;
  while ((m = re.exec(read(app)))) { n++; check(app, m[1]); }
  assert.ok(n >= 2, "currentScript 꼴 주소가 2개 미만");
  // ESM 페이지의 import.meta.url 기준 주소
  const esm = path.join(SPA, "js/esm-app.js");
  for (const mm of read(esm).matchAll(/new URL\("([^"]+)",\s*import\.meta\.url\)/g)) { n++; check(esm, mm[1]); }
  // 문서 기준 상대 주소 (index.html 이 루트)
  for (const mm of read(app).matchAll(/url\(([^)"']+)\)|new URL\("([^"]+)",\s*document\.baseURI\)/g)) {
    check(path.join(SPA, "index.html"), mm[1] || mm[2]);
  }
  assert.deepEqual(missing, []);
});

test("ESM 페이지: type=module 단일 청크, 디자인 CSS 하나, data/items.json 을 받아 그림", () => {
  const html = read(path.join(SPA, "esm.html"));
  const js = read(path.join(SPA, "js/esm-app.js"));
  assert.deepEqual(html.match(/<script\b[^>]*>/gi), ['<script type="module" crossorigin src="js/esm-app.js">']);
  assert.deepEqual(html.match(/<link\b[^>]*>/gi), ['<link rel="stylesheet" href="css/design.css">']);
  assert.match(js, /fetch\("data\/items\.json"\)/);
  assert.match(js, /import\.meta\.url/);
  assert.match(js, /^export \{/m);
  assert.doesNotMatch(js, /^\s*import\s/m, "단일 청크는 다른 청크를 import 하지 않음");
});

test("음성 대조 페이지는 의도한 누락을 실제로 가진다", () => {
  for (const f of INTENDED_MISSING) assert.ok(!fs.existsSync(path.join(SPA, f)), "있으면 안 됨: " + f);
  const leak = read(path.join(SPA, "sub/leak.html"));
  assert.match(leak, /innerHTML/);
  assert.match(leak, /backgroundImage\s*=\s*"url\(\.\.\/img\/none\.png\)"/);
  assert.match(leak, /https:\/\/example\.invalid\/x\.png/);
  assert.match(leak, /fetch\("data\/none\.json"\)/);
  // JS 가 넣는 style 규칙(.leak2)과 그 규칙을 쓰는 요소가 함께 있어야 none2.png 요청이 생김
  assert.match(leak, /\.leak2\s*\{\s*background:\s*url\(\.\.\/img\/none2\.png\)/);
  assert.match(leak, /<div[^>]*class="[^"]*\bleak2\b[^"]*"/);
});

test("브라우저 시험이 쓰는 경로가 데모 앱에 심겨 있다", () => {
  const app = read(path.join(SPA, "js/app.js"));
  const idx = read(path.join(SPA, "index.html"));
  const about = read(path.join(SPA, "about.html"));
  const css = read(path.join(SPA, "css/layout.css")) + read(path.join(SPA, "css/design.css"));
  const must = [
    [app, "/api/items?sort=name&page=1"], [app, "/api/items/1"], [app, "/api/items?page=2&sort=name"],
    [app, "/api/unrecorded"], [app, "/api/config"], [app, "/api/status"], [app, '"POST"'],
    [app, "XMLHttpRequest"], [app, "document.currentScript"], [app, "document.baseURI"],
    [app, "style.backgroundImage"], [app, "window.open"], [app, "about:blank"], [app, "location.replace"],
    [app, 'location.href = "about.html"'], [app, "history.replaceState"], [app, "WebSocket"],
    [app, "EventSource"], [app, "sendBeacon"], [app, "<script"], [app, "hashchange"],
    [idx, 'id="seed"'], [idx, "download"], [idx, "about.html?x=1"], [idx, "#/detail/1"],
    [about, 'href="#tab2"'], [css, ":target"], [css, "@font-face"], [css, "--brand:"],
  ];
  for (const [text, needle] of must) assert.ok(text.includes(needle), "없음: " + needle);
  assert.ok(!app.includes("-->"), "app.js 에 닫는 주석 글자가 있으면 안 됨");
  assert.ok(read(path.join(SPA, "sub/page.html")).includes('href="../index.html"'));
  const seed = /<script type="application\/json" id="seed">([\s\S]*?)<\/script>/.exec(idx);
  const seedObj = JSON.parse(seed[1]);
  assert.ok(seedObj.note.includes("<!--") && seedObj.note.includes("<script"));
});

// HTML 토큰화의 script data 상태를 따라가 인라인 script 가 제대로 닫히는지 본다.
// 상태: data, escaped(`<!--` 뒤), double(escaped 안의 `<script` 뒤). `-->` 는 data 로 돌아감.
const SCRIPT_STATE_NEXT = {
  "<!--": { data: "escaped" },
  "-->": { data: "data", escaped: "data", double: "data" },
  "<script": { escaped: "double" },
  "</script": { double: "escaped" },
};
function nextScriptState(state, tok) {
  return SCRIPT_STATE_NEXT[tok][state] || state;
}

function scanScripts(html) {
  const out = [];
  const startRe = /<script\b[^>]*>/gi;
  let m;
  while ((m = startRe.exec(html))) {
    const tokenRe = /<!--|-->|<script(?=[\s/>])|<\/script(?=[\s/>])/gi;
    tokenRe.lastIndex = startRe.lastIndex;
    let state = "data";
    let t;
    let closedAt = -1;
    while ((t = tokenRe.exec(html))) {
      const tok = t[0].toLowerCase();
      if (tok === "</script" && state !== "double") { closedAt = t.index; break; }
      state = nextScriptState(state, tok);
    }
    out.push({ start: m.index, closed: closedAt >= 0, endState: state, content: closedAt >= 0 ? html.slice(startRe.lastIndex, closedAt) : "" });
    if (closedAt < 0) break;
    startRe.lastIndex = closedAt;
  }
  return out;
}

test("모든 데모 HTML 은 doctype 이 같고 인라인 script 가 문서 끝까지 먹지 않는다", () => {
  for (const f of walk(SPA).filter((x) => x.endsWith(".html"))) {
    const html = read(f);
    const name = path.relative(SPA, f);
    assert.ok(html.startsWith("<!DOCTYPE html>\n"), "doctype 다름: " + name);
    for (const sc of scanScripts(html)) {
      assert.ok(sc.closed, "닫히지 않은 script: " + name);
      assert.equal(sc.endState, "data", "`<!--` 뒤 `-->` 없음: " + name);
    }
  }
  const idx = scanScripts(read(path.join(SPA, "index.html")));
  assert.equal(idx.length, 2, "index.html script 수");
  assert.ok(idx[0].content.includes("<!--") && idx[0].content.includes("-->"));
});

test("디자인 CSS 블록 합계가 2KB 이상이다(design-small 거짓 경고 방지)", () => {
  const dir = path.join(SPA, "css");
  const bytes = fs.readdirSync(dir).filter((f) => f.endsWith(".css")).reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0);
  assert.ok(bytes >= 2048, "디자인 합계: " + bytes);
  assert.ok(fs.statSync(path.join(dir, "design.css")).size >= 2048);
});

test("크기 한도", () => {
  const total = walk(FX).reduce((s, f) => s + fs.statSync(f).size, 0);
  assert.ok(total <= 204800, "크기 초과: " + total);
});
