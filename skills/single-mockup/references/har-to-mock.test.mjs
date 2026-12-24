// har-to-mock.mjs 단위 시험(node:test)
import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { convert, parseCli } from "./har-to-mock.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const tool = path.join(here, "har-to-mock.mjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "har-to-mock-test-"));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const BASE = "https://t.example.test";
let clock = 0;

function entry(url, over) {
  const o = Object.assign({ method: "GET", type: "fetch", status: 200, mime: "application/json", text: "{}", reqHeaders: [], resHeaders: [], encoding: undefined, at: clock += 10 }, over);
  const content = { size: o.text.length, mimeType: o.mime, text: o.text };
  if (o.encoding) content.encoding = o.encoding;
  return {
    startedDateTime: new Date(Date.UTC(2026, 0, 1, 0, 0, 0, o.at)).toISOString(),
    request: { method: o.method, url, headers: o.reqHeaders },
    response: { status: o.status, headers: o.resHeaders.concat([{ name: "Content-Type", value: o.mime }]), content },
    _resourceType: o.type,
  };
}

const harOf = (entries) => ({ log: { entries } });
const opts = (extra) => Object.assign({ input: "x.har", out: "o.json", api: [], origin: [] }, extra);
const doc = () => entry(BASE + "/", { type: "document", mime: "text/html", text: "<p>" });

function runCli(args, env) {
  return spawnSync(process.execPath, [tool].concat(args), { encoding: "utf8", env: Object.assign({}, process.env, env) });
}
const lastJson = (r) => JSON.parse(r.stdout.trim().split("\n").pop());
// content.text 가 아예 없는 항목
function unread(url, over) {
  const e = entry(url, over);
  delete e.response.content.text;
  e.response.content.size = over && "size" in over ? over.size : -1;
  return e;
}
function writeHar(name, entries) {
  const f = path.join(tmp, name);
  fs.writeFileSync(f, JSON.stringify(harOf(entries)));
  return f;
}

test("골든 비교: demo.har 변환 결과가 손으로 쓴 골든과 같다", () => {
  const har = JSON.parse(fs.readFileSync(path.join(here, "fixtures", "demo.har"), "utf8"));
  const golden = JSON.parse(fs.readFileSync(path.join(here, "fixtures", "demo-mock.expected.json"), "utf8"));
  const got = convert(har, opts({ redactKeys: "token" }), "demo.har");
  assert.strictEqual(JSON.stringify(got), JSON.stringify(golden)); // 키 순서까지. origin 이 하나면 새 칸이 없음
});

test("인증 머리 4종과 --strip-headers 추가분을 제거하고 수를 센다", () => {
  const reqHeaders = ["Authorization", "Cookie", "Proxy-Authorization", "X-Extra"].map((name) => ({ name, value: "v" }));
  const resHeaders = [{ name: "Set-Cookie", value: "a=b" }, { name: "X-Keep", value: "1" }];
  const out = convert(harOf([doc(), entry(BASE + "/api/a", { reqHeaders, resHeaders })]), opts({ strip: "x-extra" }), "a.har");
  assert.deepStrictEqual(out.routes[0].seq[0].headers, { "content-type": "application/json" });
  assert.strictEqual(out.redacted.headers, 5);
  assert.ok(!/authorization|set-cookie/i.test(JSON.stringify(out)));
});

test("--keep-headers 로 남길 응답 머리를 늘린다", () => {
  const e = entry(BASE + "/api/a", { resHeaders: [{ name: "X-Keep", value: "1" }, { name: "Cache-Control", value: "no-store" }] });
  const out = convert(harOf([doc(), e]), opts({ keep: "content-type,x-keep" }), "a.har");
  assert.deepStrictEqual(out.routes[0].seq[0].headers, { "content-type": "application/json", "x-keep": "1" });
});

test("깊은 JSON 의 가릴 키를 대소문자 구분 없이 가리고 공백 없이 다시 직렬화한다", () => {
  const text = JSON.stringify({ a: { Token: "s1", list: [{ token: "s2", ok: 1 }] }, name: "n" }, null, 2);
  const out = convert(harOf([doc(), entry(BASE + "/api/a", { text })]), opts({ redactKeys: "token" }), "a.har");
  assert.strictEqual(out.routes[0].seq[0].body, '{"a":{"Token":"***","list":[{"token":"***","ok":1}]},"name":"n"}');
  assert.strictEqual(out.redacted.keys, 2);
});

test("가릴 키가 없으면 JSON 본문을 원문 그대로 둔다", () => {
  const text = '{ "a" : 1 }';
  const out = convert(harOf([doc(), entry(BASE + "/api/a", { text })]), opts({ redactKeys: "token" }), "a.har");
  assert.strictEqual(out.routes[0].seq[0].body, text);
  assert.strictEqual(out.redacted.keys, 0);
});

test("query 의 가릴 키 값을 가리고 키 순서로 정렬한다", () => {
  const out = convert(harOf([doc(), entry(BASE + "/api/a?z=1&token=abc&b=2")]), opts({ redactKeys: "token" }), "a.har");
  assert.strictEqual(out.routes[0].query, "b=2&token=***&z=1");
  assert.strictEqual(out.redacted.keys, 1);
});

test("query 순서가 달라도 같은 경로로 묶고, 값이 다르면 나눈다", () => {
  const es = [doc(), entry(BASE + "/api/a?x=1&y=2"), entry(BASE + "/api/a?y=2&x=1"), entry(BASE + "/api/a?x=2&y=2")];
  const out = convert(harOf(es), opts(), "a.har");
  assert.deepStrictEqual(out.routes.map((r) => [r.query, r.seq.length]), [["x=1&y=2", 2], ["x=2&y=2", 1]]);
});

test("같은 키 응답은 녹화 순서대로 seq 에 쌓고 t 는 첫 요청부터의 ms 이다", () => {
  clock = 0;
  const es = [entry(BASE + "/", { type: "document", mime: "text/html", text: "<p>", at: 0 }), entry(BASE + "/api/p", { text: '{"n":1}', at: 100 }), entry(BASE + "/api/p", { text: '{"n":2}', at: 250 })];
  const out = convert(harOf(es), opts(), "a.har");
  assert.deepStrictEqual(out.routes[0].seq.map((s) => [s.body, s.t]), [['{"n":1}', 100], ['{"n":2}', 250]]);
});

test("base64 본문은 enc base64 로 그대로 둔다", () => {
  const e = entry(BASE + "/api/img", { mime: "image/png", text: "iVBORw0KGgo=", encoding: "base64" });
  const out = convert(harOf([doc(), e]), opts(), "a.har");
  assert.deepStrictEqual([out.routes[0].seq[0].enc, out.routes[0].seq[0].body], ["base64", "iVBORw0KGgo="]);
});

test("글 응답은 base64 여도 풀어서 가릴 키를 가리고 utf8 글로 저장한다", () => {
  const b64 = Buffer.from(JSON.stringify({ token: "SECRET-XYZ", ok: 1 })).toString("base64");
  const e = entry(BASE + "/api/t", { text: b64, encoding: "base64" });
  const out = convert(harOf([doc(), e]), opts({ redactKeys: "token" }), "a.har");
  const s = out.routes[0].seq[0];
  assert.deepStrictEqual([s.enc, s.body], ["utf8", '{"token":"***","ok":1}']);
  assert.ok(out.redacted.keys >= 1);
  assert.ok(!JSON.stringify(out).includes("SECRET"));
});

test("base64 본문이라도 text 응답은 풀어 보고, 가릴 것이 없으면 base64 원문을 둔다", () => {
  const b64 = Buffer.from('{"a":1}').toString("base64");
  const e = entry(BASE + "/api/t", { mime: "text/plain", text: b64, encoding: "base64" });
  const out = convert(harOf([doc(), e]), opts({ redactKeys: "token" }), "a.har");
  assert.deepStrictEqual([out.routes[0].seq[0].enc, out.routes[0].seq[0].body], ["base64", b64]);
});

test("접두사는 응답 표 경로의 서로 다른 첫 마디 전부와 --api 값의 합집합이다", () => {
  const es = [doc(), entry(BASE + "/api/a"), entry(BASE + "/auth/me"), entry(BASE + "/api/b")];
  assert.deepStrictEqual(convert(harOf(es), opts(), "a.har").apiPrefixes, ["/api", "/auth"]);
  const out = convert(harOf(es), opts({ api: ["/api", "/extra"] }), "a.har");
  assert.deepStrictEqual(out.apiPrefixes, ["/api", "/extra"]);
  const es2 = [doc(), entry(BASE + "/api/a"), entry(BASE + "/auth/me")];
  assert.deepStrictEqual(convert(harOf(es2), opts({ api: ["/api", "/auth", "/x"] }), "a.har").apiPrefixes, ["/api", "/auth", "/x"]);
});

test("resourceType 이 other 여도 JSON 응답은 응답 표에 넣는다", () => {
  const out = convert(harOf([doc(), entry(BASE + "/api/o", { type: "other" })]), opts(), "a.har");
  assert.deepStrictEqual([out.routes.length, out.skipped.static], [1, 1]); // 정적 1건은 첫 문서
});

test("2xx 빈 본문(DELETE 204)은 상태와 빈 본문으로 넣고, OPTIONS 는 preflight 로 센다", () => {
  const es = [doc(), entry(BASE + "/api/a", { method: "DELETE", status: 204, text: "" }), entry(BASE + "/api/a", { method: "OPTIONS", status: 204, text: "" })];
  const out = convert(harOf(es), opts(), "a.har");
  assert.deepStrictEqual(out.routes.map((r) => [r.method, r.seq[0].status, r.seq[0].body]), [["DELETE", 204, ""]]);
  assert.deepStrictEqual([out.skipped.preflight, out.skipped.noContent], [1, 0]);
});

test("t 와 firstRequestAt 은 startedDateTime 최소값 기준이다(순서가 섞여도)", () => {
  const es = [entry(BASE + "/api/late", { at: 500 }), entry(BASE + "/", { type: "document", mime: "text/html", text: "<p>", at: 100 })];
  const out = convert(harOf(es), opts({ origin: [BASE] }), "a.har");
  assert.strictEqual(out.source.firstRequestAt, new Date(Date.UTC(2026, 0, 1, 0, 0, 0, 100)).toISOString());
  assert.strictEqual(out.routes[0].seq[0].t, 400);
});

test("--redact-file 의 키 목록(빈 줄, # 주석 무시)으로 가린다", () => {
  const f = path.join(tmp, "keys.txt");
  fs.writeFileSync(f, "# 가릴 키\n\nSecretKey\n");
  const text = JSON.stringify({ secretkey: "S1", keep: 1 });
  const out = convert(harOf([doc(), entry(BASE + "/api/a?secretKey=q", { text })]), opts({ redactFile: f }), "a.har");
  assert.strictEqual(out.routes[0].seq[0].body, '{"secretkey":"***","keep":1}');
  assert.strictEqual(out.routes[0].query, "secretKey=***");
  assert.strictEqual(out.redacted.keys, 2);
  assert.throws(() => convert(harOf([doc()]), opts({ redactFile: path.join(tmp, "none.txt") }), "a.har"), /키 목록 파일/);
});

test("WebSocket, 정적 자원, 본문 없음, 다른 origin, 큰 본문의 건너뜀 수를 센다", () => {
  const es = [
    doc(),
    entry(BASE + "/a.css", { type: "stylesheet", mime: "text/css", text: "a{}" }),
    entry("wss://t.example.test/s", { type: "websocket", status: 101, text: "" }),
    entry(BASE + "/api/empty", { status: 304, text: "" }),
    entry("https://other.example.test/api/x"),
    entry(BASE + "/api/big", { text: JSON.stringify({ v: "x".repeat(3000) }) }),
    entry(BASE + "/api/ok"),
  ];
  const out = convert(harOf(es), opts({ maxBodyKb: "1" }), "a.har");
  assert.deepStrictEqual(out.skipped, { static: 2, websocket: 1, noContent: 1, tooLarge: 1, otherOrigin: 1, preflight: 0 });
  assert.deepStrictEqual(out.routes.map((r) => r.path), ["/api/ok"]);
});

test("본문이 있는 304(재검증된 조회)는 200 과 그 본문으로 넣고 2xx 녹화처럼 셈. 본문이 빈 304 는 뺌", () => {
  const cached = (url, over) => {
    const e = entry(url, Object.assign({ status: 304, text: '{"a":1}', mime: "application/json" }, over));
    e.response.headers = [{ name: "ETag", value: "x" }]; // 304 응답에는 content-type 이 없음
    return e;
  };
  const es = [doc(), entry(BASE + "/api/list", { text: '{"a":1}' }), cached(BASE + "/api/list"), unread(BASE + "/api/list"),
    cached(BASE + "/api/only"), unread(BASE + "/api/only"), cached(BASE + "/api/typed"), cached(BASE + "/api/blob", { encoding: "base64", text: "AAE=", mime: "image/png" }),
    cached(BASE + "/api/empty", { text: "" }), unread(BASE + "/api/none", { status: 304, size: 7 }), entry(BASE + "/api/bad", { status: 404, text: "없음", mime: "text/plain" })];
  es[6].response.headers = [{ name: "content-type", value: "application/vnd.x+json" }];
  const out = convert(harOf(es), opts(), "a.har");
  const seq = Object.fromEntries(out.routes.map((r) => [r.path, r.seq.map((s) => [s.status, Object.values(s.headers).join(), s.body, s.bodyMissing])]));
  assert.deepStrictEqual(seq, {
    "/api/list": [[200, "application/json", '{"a":1}', undefined], [200, "application/json", '{"a":1}', undefined]],
    "/api/only": [[200, "application/json", '{"a":1}', undefined]],
    "/api/typed": [[200, "application/vnd.x+json", '{"a":1}', undefined]],
    "/api/blob": [[200, "image/png", "AAE=", undefined]],
    "/api/bad": [[404, "text/plain", "없음", undefined]],
  });
  assert.deepStrictEqual([out.skipped.noContent, out.skipped.bodyMissing], [2, 2]);
});

test("--api 접두사에 맞지 않는 경로는 정적으로 센다", () => {
  const out = convert(harOf([doc(), entry(BASE + "/api/a"), entry(BASE + "/other/b")]), opts({ api: ["/api"] }), "a.har");
  assert.deepStrictEqual([out.routes.length, out.skipped.static, out.apiPrefixes], [1, 2, ["/api"]]);
});

test("--api 접두사는 경로의 마디 단위로 맞는다: /api 는 /apiary.js, /apix 에 맞지 않음. 끝의 / 는 떼고 봄", () => {
  const paths = ["/api", "/api/x", "/apiary.js", "/apix", "/v1/a", "/v10/a"];
  const har = harOf([doc()].concat(paths.map((p) => entry(BASE + p))));
  const got = (api) => convert(har, opts({ api }), "a.har").routes.map((r) => r.path);
  assert.deepStrictEqual(got(["/api"]), ["/api", "/api/x"]);
  assert.deepStrictEqual(got(["/api/", "/v1"]), ["/api", "/api/x", "/v1/a"]);
  assert.deepStrictEqual(got(["/"]), ["/"].concat(paths));
});

test("--origin 을 주면 첫 문서 origin 대신 쓴다", () => {
  const es = [doc(), entry(BASE + "/api/a"), entry("https://other.example.test/api/b")];
  const out = convert(harOf(es), opts({ origin: ["https://other.example.test"] }), "a.har");
  assert.deepStrictEqual(out.routes.map((r) => r.path), ["/api/b"]);
  assert.strictEqual(out.skipped.otherOrigin, 2);
});

test("인자 해석: 알 수 없는 옵션과 값 없음과 --out 없음은 오류", () => {
  assert.throws(() => parseCli(["a.har", "--out", "o", "--nope", "1"]), /알 수 없는/);
  assert.throws(() => parseCli(["a.har", "--out"]), /값이 없습니다/);
  assert.throws(() => parseCli(["a.har"]), /--out/);
  assert.deepStrictEqual(parseCli(["a.har", "--out", "o", "--api", "/a", "--api", "/b"]).api, ["/a", "/b"]);
});

test("CLI: 정상 입력은 종료 0, 마지막 줄 요약 JSON, 출력 파일 생성", () => {
  const har = path.join(tmp, "ok.har");
  const out = path.join(tmp, "sub", "ok-mock.json");
  fs.writeFileSync(har, JSON.stringify(harOf([doc(), entry(BASE + "/api/a")])));
  const r = runCli([har, "--out", out]);
  assert.strictEqual(r.status, 0);
  const last = lastJson(r);
  assert.deepStrictEqual([last.tool, last.ok, last.exit, last.routes], ["har-to-mock", true, 0, 1]);
  assert.ok(Number.isInteger(last.ms) && last.ms >= 0);
  assert.strictEqual(JSON.parse(fs.readFileSync(out, "utf8")).routes.length, 1);
});

test("CLI: 깨진 JSON HAR 와 없는 파일과 인자 오류는 종료 2", () => {
  const broken = path.join(tmp, "broken.har");
  fs.writeFileSync(broken, '{"log": {"entries": [');
  assert.strictEqual(runCli([broken, "--out", path.join(tmp, "b.json")]).status, 2);
  assert.strictEqual(runCli([path.join(tmp, "none.har"), "--out", path.join(tmp, "n.json")]).status, 2);
  assert.strictEqual(runCli([broken]).status, 2);
  assert.ok(!fs.existsSync(path.join(tmp, "b.json")));
});

test("CLI: 응답 표에 넣을 경로가 없으면 종료 1 이고 파일을 쓰지 않는다", () => {
  const har = path.join(tmp, "none-routes.har");
  fs.writeFileSync(har, JSON.stringify(harOf([doc()])));
  const out = path.join(tmp, "nr.json");
  assert.strictEqual(runCli([har, "--out", out]).status, 1);
  assert.ok(!fs.existsSync(out));
});

test("CLI: 형식이 틀린 HAR(주소 틀림, response.content 없음, 항목 아님)는 스택 없이 종료 2 와 한국어 오류 한 줄", () => {
  const good = entry(BASE + "/api/a");
  const noContent = JSON.parse(JSON.stringify(good));
  delete noContent.response.content;
  const cases = {
    "bad-url": { log: { entries: [Object.assign(JSON.parse(JSON.stringify(good)), { request: { method: "GET", url: "nota url", headers: [] } })] } },
    "no-content": harOf([noContent]),
    "not-object": harOf([null]),
    "no-entries": { log: {} },
  };
  for (const [name, har] of Object.entries(cases)) {
    const f = path.join(tmp, name + ".har");
    fs.writeFileSync(f, JSON.stringify(har));
    const r = runCli([f, "--out", path.join(tmp, name + ".json")]);
    assert.strictEqual(r.status, 2, name);
    const lines = r.stderr.trim().split("\n");
    assert.strictEqual(lines.length, 1, name + " stderr: " + r.stderr);
    assert.match(lines[0], /^오류: .*HAR/, name);
    assert.ok(!/\bat .*\.mjs|Error:/.test(r.stderr), name + " 스택 노출");
    assert.ok(!fs.existsSync(path.join(tmp, name + ".json")));
  }
});

test("CLI: --help 는 사용법을 표준 출력에 내고 종료 0, 파일을 쓰지 않는다", () => {
  for (const args of [["--help"], [path.join(tmp, "none.har"), "--help"]]) {
    const r = runCli(args);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /^쓰기: node har-to-mock\.mjs <입력\.har> --out <응답표\.json>/);
    assert.match(r.stdout, /--redact-keys/);
    assert.strictEqual(r.stderr, "");
  }
});

// ---------- 본문이 녹화되지 않은 응답 ----------

test("CLI: playwright 가 녹화한 HAR 의 content.text 없는 응답은 bodyMissing 으로 넣고 수와 경로를 알림, 종료 0", () => {
  const out = path.join(tmp, "unread.json");
  const r = runCli([path.join(here, "fixtures", "playwright-unread.har"), "--out", out, "--api", "/api"]);
  assert.strictEqual(r.status, 0, r.stderr);
  const seqOf = (p) => JSON.parse(fs.readFileSync(out, "utf8")).routes.find((x) => x.path === p).seq.map((s) => [s.status, s.body, s.bodyMissing]);
  assert.deepStrictEqual(seqOf("/api/login"), [[200, "", true]]);
  assert.deepStrictEqual(seqOf("/api/items/1"), [[204, "", undefined]]); // DELETE 204
  assert.deepStrictEqual(seqOf("/api/empty"), [[200, "", undefined]]); // size 0
  assert.deepStrictEqual(seqOf("/api/items"), [[200, '{"path":"/api/items"}', undefined]]); // 다시 부른 때의 본문 없는 항목은 뺌
  const last = lastJson(r);
  assert.deepStrictEqual(last.bodyMissing, { count: 1, paths: ["GET /api/login?noread=1"] });
  assert.strictEqual(last.skipped.bodyMissing, 1);
  assert.match(r.stderr, /경고 bodyMissing 1건[\s\S]*GET \/api\/login\?noread=1/);
});

test("content.text 없는 204, 205, size 0, HEAD 는 bodyMissing 이 아니고, --max-body-kb 와 함께 줘도 멈추지 않음", () => {
  const es = [doc(), unread(BASE + "/api/a", { status: 204 }), unread(BASE + "/api/b", { status: 205 }), unread(BASE + "/api/c", { size: 0 }),
    unread(BASE + "/api/d", { method: "HEAD" }), unread(BASE + "/api/e", { size: 12 }), unread(BASE + "/api/f", { status: 404 })];
  const out = convert(harOf(es), opts({ maxBodyKb: "1" }), "a.har");
  assert.deepStrictEqual(out.routes.map((r) => [r.path, r.seq[0].bodyMissing]),
    [["/api/a", undefined], ["/api/b", undefined], ["/api/c", undefined], ["/api/d", undefined], ["/api/e", true]]);
  assert.strictEqual(out.skipped.noContent, 1);
});

test("본문 있는 2xx 녹화가 앞이든 뒤든 있으면 본문 없는 항목은 빼고, 오류나 빈 응답뿐이면 남김", () => {
  const a = BASE + "/api/a";
  const bodies = (es) => convert(harOf([doc()].concat(es)), opts(), "a.har").routes[0].seq.map((s) => [s.status, s.body, Boolean(s.bodyMissing)]);
  assert.deepStrictEqual(bodies([unread(a), entry(a, { text: "1" }), unread(a), entry(a, { text: "2" })]), [[200, "1", false], [200, "2", false]]);
  assert.deepStrictEqual(bodies([entry(a, { status: 500, text: "err" }), unread(a)]), [[500, "err", false], [200, "", true]]);
  assert.deepStrictEqual(bodies([entry(a, { text: "" }), unread(a)]), [[200, "", false], [200, "", true]]);
});

test("본문이 모두 있으면 요약의 bodyMissing 은 0 이고 skipped 에 칸이 없음", () => {
  const r = runCli([writeHar("full.har", [doc(), entry(BASE + "/api/a")]), "--out", path.join(tmp, "full.json")]);
  assert.deepStrictEqual(lastJson(r).bodyMissing, { count: 0, paths: [] });
  assert.ok(!("bodyMissing" in lastJson(r).skipped));
  assert.strictEqual(r.stderr, "");
});

// ---------- API origin 이 둘 이상 ----------

test("origin 이 둘이면 같은 method, path 라도 route 가 나뉘고 origin 과 pageOrigin 을 적음", () => {
  const other = "https://api.example.test";
  const es = [doc(), entry(BASE + "/api/a", { text: "1" }), entry(other + "/api/a", { text: "2" }), entry(other + "/api/a", { text: "3" })];
  const out = convert(harOf(es), opts({ origin: [other, BASE] }), "a.har");
  assert.deepStrictEqual(out.routes.map((r) => [r.origin, r.method, r.path, r.seq.map((s) => s.body)]),
    [[BASE, "GET", "/api/a", ["1"]], [other, "GET", "/api/a", ["2", "3"]]]);
  assert.strictEqual(out.pageOrigin, BASE);
  // 녹화에 남은 origin 이 하나면 --origin 을 둘 줘도 지금까지의 형식
  const one = convert(harOf(es.slice(0, 2)), opts({ origin: [other, BASE] }), "a.har");
  assert.ok(!("pageOrigin" in one) && !("origin" in one.routes[0]));
});

test("origin 이 둘이면 bodyMissing 경로에 origin 을 붙임", () => {
  const other = "https://api.example.test";
  const har = writeHar("two.har", [doc(), entry(BASE + "/api/a"), unread(other + "/api/a")]);
  const r = runCli([har, "--out", path.join(tmp, "two.json"), "--origin", BASE, "--origin", other]);
  assert.deepStrictEqual(lastJson(r).bodyMissing, { count: 1, paths: ["GET " + other + "/api/a"] });
});

// ---------- 쓰기 보호와 실패 보고 ----------

test("CLI: --out 이 입력 HAR 나 --redact-file 과 같은 파일이면 종료 2 이고 바이트가 그대로", () => {
  const har = writeHar("self.har", [doc(), entry(BASE + "/api/a")]);
  const keys = path.join(tmp, "self-keys.txt");
  fs.writeFileSync(keys, "token\n");
  const hard = path.join(tmp, "self-hard.har");
  fs.linkSync(har, hard);
  const dirLink = path.join(tmp, "self-link");
  fs.symlinkSync(tmp, dirLink, "junction");
  const before = [fs.readFileSync(har), fs.readFileSync(keys)];
  for (const out of [har, hard, path.join(dirLink, "self.har"), keys]) {
    const r = runCli([har, "--redact-file", keys, "--out", out]);
    assert.strictEqual(r.status, 2, out + " " + r.stdout);
    assert.match(lastJson(r).error, /같은 파일/);
    assert.deepStrictEqual([fs.readFileSync(har), fs.readFileSync(keys)], before, out);
  }
});

test("CLI: 쓸 수 없는 --out 과 숫자 아닌 --max-body-kb 는 스택 없이 종료 2 와 JSON 한 줄", () => {
  const har = writeHar("write.har", [doc(), entry(BASE + "/api/a")]);
  const file = path.join(tmp, "plain.txt");
  fs.writeFileSync(file, "x");
  const out = path.join(tmp, "kb.json");
  const cases = [["--out", tmp], ["--out", path.join(file, "m.json")]]
    .concat(["1MB", "abc", "-1", ""].map((v) => ["--out", out, "--max-body-kb", v]));
  for (const args of cases) {
    const r = runCli([har].concat(args));
    assert.strictEqual(r.status, 2, args.join(" ") + r.stdout);
    assert.deepStrictEqual([lastJson(r).tool, lastJson(r).ok, lastJson(r).exit], ["har-to-mock", false, 2]);
    assert.ok(!/^\s+at /m.test(r.stderr), r.stderr);
  }
  assert.ok(!fs.existsSync(out));
  assert.strictEqual(runCli([har, "--out", out, "--max-body-kb", "0.5"]).status, 0);
});

// ---------- --api 와 녹화 시각 ----------

test("CLI: --api api 는 --api /api 와 같은 출력, Git Bash 가 바꾼 C:/... 값은 종료 2 와 안내", () => {
  const har = writeHar("api.har", [doc(), entry(BASE + "/api/a"), entry(BASE + "/auth/me")]);
  const made = ["/api", "api"].map((v) => {
    const out = path.join(tmp, "api-out.json");
    assert.strictEqual(runCli([har, "--api", v, "--out", out]).status, 0, v);
    return fs.readFileSync(out, "utf8");
  });
  assert.strictEqual(made[1], made[0]);
  assert.deepStrictEqual(JSON.parse(made[0]).routes.map((r) => r.path), ["/api/a"]);
  for (const v of ["C:/Program Files/Git/api", "d:\\msys64\\api"]) {
    const r = runCli([har, "--api", v, "--out", path.join(tmp, "msys.json")]);
    assert.strictEqual(r.status, 2, v);
    assert.match(lastJson(r).error, /--api api .*MSYS_NO_PATHCONV=1/);
  }
});

test("CLI: 요약의 녹화 시각은 UTC 와 이 PC 의 현지 시각(시간대 차이 포함)", () => {
  const har = path.join(here, "fixtures", "demo.har");
  const at = (TZ) => lastJson(runCli([har, "--out", path.join(tmp, "tz.json")], { TZ })).recordedAt;
  assert.deepStrictEqual(at("Asia/Seoul"), { utc: "2026-05-28T09:00:00.000Z", local: "2026-05-28T18:00:00.000+09:00" });
  assert.strictEqual(at("America/St_Johns").local, "2026-05-28T06:30:00.000-02:30");
  assert.strictEqual(at("UTC").local, "2026-05-28T09:00:00.000+00:00");
});
