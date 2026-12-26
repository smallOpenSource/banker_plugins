// harness.py 를 127.0.0.1 의 표본 페이지로 끝까지 돌려 캡처(픽셀), 콘솔, WebGL 결과를 본다.
// 파이썬용 playwright 와 그 판의 Chromium 이 필요하다. 배포에는 들지 않는다(package.json 의 !**/*.test.mjs).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createSecureServer } from "node:https";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { findPython, needPython } from "../../scripts/test-fixtures/find-python.mjs";
import { decodePng } from "../presentation-graphic-gen/scripts/png.mjs";

const HARNESS = join(dirname(fileURLToPath(import.meta.url)), "harness.py");
const PROBE = "from playwright.sync_api import sync_playwright as s\nwith s() as p: p.chromium.launch(headless=True).close()";
const VENV = join(homedir(), ".venvs", "playwright", ...(process.platform === "win32" ? ["Scripts", "python.exe"] : ["bin", "python"]));
const plain = findPython("import sys; sys.exit(sys.version_info < (3, 7))", "3.7 이상", [VENV]); // playwright 없이 도는 시험용
const python = findPython(PROBE, "playwright 로 Chromium 띄우기", [VENV]); // VENV: setup-playwright 가 만드는 자리

// 왼쪽 절반은 셰이더로 그린 파랑, 나머지는 지운 색 빨강. 프레임버퍼가 안 서면 검정으로 나온다.
const WEBGL = `<canvas id="c" width="320" height="200" style="display:block"></canvas><script>
const g = document.getElementById("c").getContext("webgl"), p = g.createProgram();
for (const [type, src] of [[g.VERTEX_SHADER, "attribute vec2 a;void main(){gl_Position=vec4(a,0,1);}"], [g.FRAGMENT_SHADER, "void main(){gl_FragColor=vec4(0,0,1,1);}"]]) {
  const s = g.createShader(type); g.shaderSource(s, src); g.compileShader(s); g.attachShader(p, s);
}
g.linkProgram(p); g.useProgram(p); g.clearColor(1, 0, 0, 1); g.clear(g.COLOR_BUFFER_BIT);
g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 0, -1, -1, 1, 0, 1]), g.STATIC_DRAW);
g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0); g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
</script>`;
// 단추 다섯(먹통 하나, 대화 상자 안 둘), 누르면 생기는 단추, 링크, 입력 칸, 그린 그림과 빈 그림
const STOCK = `<button id="load">다시 읽기</button><button id="dead">먹통</button><button id="open">등록</button>
<button id="more">더 보기</button><button id="broken">고장</button><p id="note">처음</p><a href="/secure">다른 화면</a>
<dialog id="box"><label>수량 <input id="count" type="number" value="1"></label><button id="save">저장</button><button id="close">닫기</button></dialog>
<canvas id="drawn" width="300" height="100" aria-label="그린 그림"></canvas>
<canvas id="blank" width="300" height="100" aria-label="빈 그림" style="border:2px solid red;border-radius:12px;background:#fff"></canvas>
<script>const $ = (id) => document.getElementById(id);
const g = $("drawn").getContext("2d"); g.fillRect(150, 50, 20, 20);
$("load").onclick = async () => { await fetch("/icon"); $("note").textContent = "다시 읽음"; };
$("open").onclick = () => $("box").showModal(); $("close").onclick = () => $("box").close();
$("save").onclick = () => fetch("/saved", { method: "POST" });
$("more").onclick = () => $("note").insertAdjacentHTML("afterend", "<button>나중에 생긴 단추</button>");
$("broken").onclick = () => { throw new Error("고장남"); };</script>`;
const PAGES = {
  "/stock": STOCK,
  "/odd": `<button disabled>꺼짐</button><button onclick="confirm('정말?')">물음</button><a href="/secure" target="_blank">새 창</a><a href="/logo" download="표.csv">파일</a><img src="/none.png" alt="깨진 그림" width="50" height="50"><iframe src="http://127.0.0.1:1/"></iframe>`,
  "/plain": "글만 있는 화면",
  "/webgl": `${WEBGL}<script>new EventSource("/events"); console.log("준비됨")</script>`, // 끝나지 않는 연결
  "/errors": `<script>console.error("콘솔 오류 \u{1F525}"); setTimeout(() => { throw new Error("잡히지 않은 예외"); }, 0)</script>`,
  "/icon": `<script>fetch("/favicon.ico")</script>`,
  "/logo": `<img src="/logo.png">`,
  "/broken": "서버 오류 화면",
  "/secure": "자체서명 화면",
};

function serve(req, res) {
  if (req.url === "/events") return void res.writeHead(200, { "content-type": "text/event-stream" }).write(": 열림\n\n");
  const page = PAGES[req.url];
  res.writeHead(!page ? 404 : req.url === "/broken" ? 500 : 200, { "content-type": "text/html; charset=utf-8" });
  res.end(page ? `<!doctype html><title>표본</title><body style="margin:0;background:#00ff00">${page}` : "");
}

const der = (tag, ...parts) => { const b = Buffer.concat(parts), n = b.length; return Buffer.concat([Buffer.from(n < 128 ? [tag, n] : n < 256 ? [tag, 0x81, n] : [tag, 0x82, n >> 8, n & 255]), b]); };
/** 이름이 localhost 인 자체서명 인증서를 그 자리에서 만든다. 키를 저장소에 두지 않고 openssl 도 쓰지 않는다. */
function selfSigned() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const algorithm = der(0x30, der(0x06, Buffer.from("2a8648ce3d040302", "hex"))); // ecdsa-with-SHA256
  const name = der(0x30, der(0x31, der(0x30, der(0x06, Buffer.from("550403", "hex")), der(0x0c, Buffer.from("localhost")))));
  const dates = der(0x30, ...["200101000000Z", "491231235959Z"].map((d) => der(0x17, Buffer.from(d))));
  const body = der(0x30, der(0x02, Buffer.from([1])), algorithm, name, dates, name, publicKey.export({ type: "spki", format: "der" }));
  const cert = der(0x30, body, algorithm, der(0x03, Buffer.from([0]), sign("sha256", body, privateKey)));
  return { key: privateKey.export({ type: "pkcs8", format: "pem" }), cert: `-----BEGIN CERTIFICATE-----\n${cert.toString("base64").replace(/.{64}/g, "$&\n")}\n-----END CERTIFICATE-----\n` };
}

let dir, server, secure;
before(async () => {
  dir = mkdtempSync(join(tmpdir(), "audit-web-page-"));
  server = createServer(serve);
  secure = createSecureServer(selfSigned(), serve);
  for (const s of [server, secure]) await new Promise((done) => s.listen(0, "127.0.0.1", done));
});
after(() => {
  for (const s of [server, secure]) {
    s.closeAllConnections?.();
    s.close();
  }
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

/** 하니스를 한 번 돌린 결과 { code, out, shots }. 출력 인코딩은 한국어 Windows 의 파이프(cp949)로 고정한다. checks 는 checks() 에 채울 파이썬 줄. */
function run(path, scheme = "http", checks = "") {
  const shots = join(dir, path.slice(1) + (checks && "-checks"));
  const env = { ...process.env, AUDIT_URL: `${scheme}://127.0.0.1:${(scheme === "https" ? secure : server).address().port}${path}`, AUDIT_OUT: shots, PYTHONIOENCODING: "cp949" };
  return new Promise((done, fail) => {
    const child = spawn(python.bin, ["-B", ...(checks ? ["-c", filled(checks)] : [HARNESS])], { env, cwd: dir, timeout: 120000, windowsHide: true });
    let out = "";
    for (const s of [child.stdout, child.stderr]) s.setEncoding("utf8").on("data", (d) => { out += d; });
    child.on("error", fail).on("close", (code) => done({ code, out, shots }));
  });
}

/** checks() 를 채운 하니스를 돌리는 파이썬 글. */
const filled = (lines) => `import sys\nsys.path.insert(0, ${JSON.stringify(dirname(HARNESS))})\nimport harness\nfrom harness import *\ndef checks(page, items):\n${lines.trim().replace(/^\s*/gm, "    ")}\nharness.checks = checks\nsys.exit(harness.main())`;

const colorAt = (png, x, y) => Array.from(png.data.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 3));

test("harness.py: WebGL 캔버스와 화면을 캡처하고, 끝나지 않는 연결이 있어도 끝난다. 그림을 열어 봤다고 적기 전에는 통과가 아니다", async (t) => {
  if (!needPython(t, python)) return;
  const { code, out, shots } = await run("/webgl");
  assert.equal(code, 2, out);
  assert.match(out, /=== 2\/2 PASS[^]*판정: 통과 아님.*항목 1: 확인함 0, 실패 0, 확인하지 못함 1/);
  assert.match(out, /\[확인하지 못함\] 그림 1 c — 아직 눈으로 보지 않음/);
  const seen = await run("/webgl", "http", 'mark(pick(items, "그림", "c"), DONE, "반은 파랑, 반은 빨강")');
  assert.equal(seen.code, 0, seen.out);
  assert.match(seen.out, /판정: 통과 \(/);
  const canvas = decodePng(readFileSync(join(shots, "image-1.png"))), page = decodePng(readFileSync(join(shots, "page.png")));
  assert.deepEqual([canvas.width, canvas.height, page.width, page.height], [320, 200, 1680, 950]);
  assert.deepEqual([colorAt(canvas, 40, 100), colorAt(canvas, 280, 100)], [[0, 0, 255], [255, 0, 0]], "셰이더 색과 지운 색");
  assert.deepEqual([colorAt(page, 40, 100), colorAt(page, 280, 100), colorAt(page, 1000, 600)], [[0, 0, 255], [255, 0, 0], [0, 255, 0]]);
});

test("harness.py: 콘솔 오류와 잡히지 않은 예외를 글까지 알리고 종료 1", async (t) => {
  if (!needPython(t, python)) return;
  const { code, out, shots } = await run("/errors");
  assert.match(out, /\[FAIL\] 콘솔 에러 0.*콘솔 오류 \u{1F525}.*잡히지 않은 예외/u);
  assert.match(out, /=== 1\/2 PASS/);
  assert.equal(code, 1, out);
  assert.ok(existsSync(join(shots, "page.png")) && !existsSync(join(shots, "image-1.png")));
});

test("harness.py: favicon.ico 404 만 무해로 보고, 다른 404 는 주소와 함께 실패로 알린다", async (t) => {
  if (!needPython(t, python)) return;
  const icon = await run("/icon"), logo = await run("/logo");
  assert.match(icon.out, /=== 2\/2 PASS/);
  assert.equal(icon.code, 0, icon.out);
  assert.match(logo.out, /\[FAIL\] 콘솔 에러 0.*404.*\/logo\.png/);
  assert.equal(logo.code, 1, logo.out);
});

test("harness.py: 자체서명이고 이름도 다른 인증서의 HTTPS 화면을 연다", async (t) => {
  if (!needPython(t, python)) return;
  const { code, out, shots } = await run("/secure", "https");
  assert.equal(code, 0, out);
  assert.match(out, /\[PASS\] 페이지 로드.*https:.*HTTP 200/);
  assert.deepEqual(colorAt(decodePng(readFileSync(join(shots, "page.png"))), 1000, 600), [0, 255, 0]);
});

test("harness.py: 서버가 500 으로 답한 화면은 로드 실패다", async (t) => {
  if (!needPython(t, python)) return;
  const { code, out } = await run("/broken");
  assert.match(out, /\[FAIL\] 페이지 로드.*HTTP 500/);
  assert.equal(code, 1, out);
});

test("harness.py: 그대로 돌리면 단추, 링크, 입력, 그림을 모두 목록에 내고, 하나도 안 해 봤으니 종료 2", async (t) => {
  if (!needPython(t, python)) return;
  const { code, out, shots } = await run("/stock");
  assert.equal(code, 2, out);
  assert.match(out, /항목 11: 확인함 0, 실패 0, 확인하지 못함 11, 누르지 않음 0/);
  for (const line of ["버튼 1 다시 읽기", "버튼 6 저장 (안 보임)", "버튼 7 닫기 (안 보임)", "입력 1 수량 (안 보임)", "링크 1 다른 화면 http://127.0.0.1:"]) assert.ok(out.includes(`[목록] ${line}`), `${line}\n${out}`);
  assert.match(out, /그림 1 그린 그림 — 아직 눈으로 보지 않음/);
  assert.match(out, /그림 2 빈 그림 — 한 가지 색뿐이라 비어 보임/, "테두리와 둥근 모서리는 빼고 본다");
  assert.ok(existsSync(join(shots, "image-1.png")) && existsSync(join(shots, "image-2.png")));
});

test("harness.py: 누른 것마다 바뀐 글, 요청, 콘솔을 적고, 바뀐 것이 없거나 새로 생긴 단추는 확인하지 못함으로 남긴다", async (t) => {
  if (!needPython(t, python)) return;
  const press = ["다시 읽기", "먹통", "더 보기", "저장", "등록"].map((n) => `act(page, items, pick(items, "버튼", "${n}"))`);
  const { code, out } = await run("/stock", "http", [...press, 'act(page, items, pick(items, "입력", "수량"), lambda el: el.fill("2"))',
    'mark(pick(items, "버튼", "저장"), SKIPPED, "누르면 자료가 바뀜")', 'act(page, items, pick(items, "버튼", "닫기"))',
    'act(page, items, pick(items, "링크", "다른"))', 'act(page, items, pick(items, "버튼", "다시 읽기"))'].join("\n"));
  assert.match(out, /\[확인함\] 버튼 1 다시 읽기 — 사라진 글 \['처음'\], 생긴 글 \['다시 읽음'\], GET \S+\/icon 200, 콘솔 오류 0/);
  assert.match(out, /\[확인하지 못함\] 버튼 2 먹통 — 했지만 .*바뀐 것이 없음/);
  assert.match(out, /\[확인하지 못함\] 버튼 6 저장 — 안 보임\. 하지 못함/, "닫힌 대화 상자의 단추는 누르지 못한다");
  assert.match(out, /\[확인함\] 입력 1 수량 — .*입력 1 값: 2/);
  assert.match(out, /\[확인함\] 버튼 7 닫기/);
  assert.match(out, /\[확인함\] 링크 1 다른 화면 — 이동 \S+\/secure 제목 '표본'/);
  assert.match(out, /\[확인하지 못함\] 버튼 8 나중에 생긴 단추 — 아직 해 보지 않음/);
  assert.equal(out.match(/\[확인함\] 버튼 1 /g).length, 2, "링크로 옮긴 뒤 돌아와서 이어 간다");
  assert.match(out, /항목 12: 확인함 6, 실패 0, 확인하지 못함 5, 누르지 않음 1/);
  assert.equal(code, 2, out);
});

test("harness.py: 눌렀을 때 콘솔 오류가 나면 그 항목은 실패, 누르지 않음만 남아도 통과가 아니다", async (t) => {
  if (!needPython(t, python)) return;
  const broken = await run("/stock", "http", 'act(page, items, pick(items, "버튼", "고장"))');
  assert.match(broken.out, /\[실패\] 버튼 5 고장 — 바뀐 것 없음, 콘솔 오류 \['고장남'\]/);
  assert.match(broken.out, /판정: 실패/);
  assert.equal(broken.code, 1, broken.out);
  const skipped = await run("/stock", "http", 'for i in items: mark(i, DONE, "봄")\nmark(pick(items, "버튼", "저장"), SKIPPED, "자료가 바뀜")');
  assert.match(skipped.out, /판정: 통과 아님.*누르지 않음 1/);
  assert.equal(skipped.code, 2, skipped.out);
  const empty = await run("/plain");
  assert.match(empty.out, /판정: 통과 \(항목 0/);
  assert.equal(empty.code, 0, empty.out);
});

test("harness.py: 대화창, 새 창, 내려받기를 적고, 꺼진 단추, 깨진 그림, 불러오지 못한 iframe 을 까닭과 함께 남긴다", async (t) => {
  if (!needPython(t, python)) return;
  const { code, out } = await run("/odd", "http", 'for i in [i for i in items if i["kind"] in ("버튼", "링크")]: act(page, items, i)');
  assert.match(out, /\[확인하지 못함\] 버튼 1 꺼짐 — 꺼져 있음\. 하지 못함/);
  assert.match(out, /\[확인함\] 버튼 2 물음 — 대화창 confirm '정말\?'/);
  assert.match(out, /\[확인함\] 링크 1 새 창 — .*새 창 \S+\/secure/);
  assert.match(out, /\[확인함\] 링크 2 파일 — .*내려받기 표\.csv/);
  assert.match(out, /\[실패\] 그림 1 깨진 그림 — 그림을 불러오지 못함/);
  assert.match(out, /\[확인하지 못함\] iframe 1 .* — 목록을 뽑지 못함: 불러오지 못한 화면/);
  assert.equal(code, 1, out);
});

/** 하니스의 함수를 playwright 없이 부른 결과(JSON). */
function call(code) {
  const r = spawnSync(plain.bin, ["-B", "-c", `import sys, json\nsys.path.insert(0, ${JSON.stringify(dirname(HARNESS))})\nfrom harness import *\nprint(json.dumps(${code}))`], { encoding: "utf8", windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf-8" }, timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

/** 줄마다 필터를 돌려 쓰는 PNG. pixel(x, y) 는 색의 배열. */
function png(width, height, channels, pixel) {
  const rows = [], raw = (x, y, c) => (x < 0 || y < 0 ? 0 : pixel(x, y)[c]);
  const paeth = (a, b, c) => { const p = a + b - c, d = [a, b, c].map((v) => Math.abs(p - v)); return d[0] <= d[1] && d[0] <= d[2] ? a : d[1] <= d[2] ? b : c; };
  for (let y = 0; y < height; y++) {
    const filter = (y + rows.length + FIRST) % 5, row = [filter];
    for (let x = 0; x < width; x++) for (let c = 0; c < channels; c++) {
      const a = raw(x - 1, y, c), b = raw(x, y - 1, c), d = x && y ? raw(x - 1, y - 1, c) : 0;
      row.push((raw(x, y, c) - [0, a, b, (a + b) >> 1, paeth(a, b, d)][filter]) & 255);
    }
    rows.push(Buffer.from(row));
  }
  const chunk = (type, body) => { const n = Buffer.alloc(4); n.writeUInt32BE(body.length); return Buffer.concat([n, Buffer.from(type), body, Buffer.alloc(4)]); };
  const head = Buffer.from([0, 0, 0, width, 0, 0, 0, height, 8, channels === 4 ? 6 : 2, 0, 0, 0]);
  return Buffer.concat([Buffer.alloc(8), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}
let FIRST = 0;

test("harness.py: solid 는 PNG 의 필터가 무엇이든 한 가지 색만 비었다고 본다", (t) => {
  if (!needPython(t, plain)) return;
  const got = [], want = [];
  for (FIRST = 0; FIRST < 5; FIRST++) for (const channels of [3, 4]) for (const [pixel, one] of [
    [() => [201, 7, 90, 255], true], [() => [0, 0, 0, 0], true], [(x, y) => (x === 6 && y === 5 ? [201, 7, 91, 255] : [201, 7, 90, 255]), false],
    [(x, y) => (y > 3 ? [1, 2, 3, 255] : [9, 9, 9, 255]), false], [(x) => [x, x, x, 255], false],
  ]) { got.push(png(7, 6, channels, pixel).toString("base64")); want.push(one); }
  assert.deepEqual(call(`[solid(__import__("base64").b64decode(b)) for b in ${JSON.stringify(got)}]`), want);
});

test("harness.py: 이름이 같은 항목은 순서로 나누고, 이미 아는 항목은 다시 더하지 않는다", (t) => {
  if (!needPython(t, plain)) return;
  const raw = ["지우기", "지우기", "닫기"].map((name) => `dict(frame=0, kind="버튼", id="", name="${name}", to="")`);
  assert.deepEqual(call(`(lambda old: [[title(i) for i in old], [title(i) for i in new_items([${raw}, ${raw[0]}], old)]])(new_items([${raw}], []))`),
    [["버튼 1 지우기", "버튼 2 지우기", "버튼 3 닫기"], ["버튼 4 지우기"]]);
});

test("harness.py: 확인함이 아닌 항목이 하나라도 있으면 verdict 는 통과가 아니다", (t) => {
  if (!needPython(t, plain)) return;
  const codes = (pass, ...states) => call(`verdict([{"pass": ${pass}}], [dict(status=s) for s in [${states}]])[0]`);
  assert.deepEqual([codes("True", "DONE", "DONE"), codes("True", "DONE", "UNKNOWN"), codes("True", "DONE", "SKIPPED"), codes("True", "FAILED", "UNKNOWN"), codes("False", "DONE")], [0, 2, 2, 1, 1]);
  assert.deepEqual(call('[text_change([["가"], [], ["x"]], a) for a in ([["가"], [], ["x"]], [["가"], [], ["y"]], [["나"], [], ["y"]])]'),
    ["", "글은 그대로이고 DOM 만 바뀜", "사라진 글 ['가'], 생긴 글 ['나']"]);
});
