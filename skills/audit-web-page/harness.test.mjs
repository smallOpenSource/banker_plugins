// harness.py 를 127.0.0.1 의 표본 페이지로 끝까지 돌려 캡처(픽셀), 콘솔, WebGL 결과를 본다.
// 파이썬용 playwright 와 그 판의 Chromium 이 필요하다. 배포에는 들지 않는다(package.json 의 !**/*.test.mjs).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createSecureServer } from "node:https";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findPython, needPython } from "../../scripts/test-fixtures/find-python.mjs";
import { decodePng } from "../presentation-graphic-gen/scripts/png.mjs";

const HARNESS = join(dirname(fileURLToPath(import.meta.url)), "harness.py");
const PROBE = "from playwright.sync_api import sync_playwright as s\nwith s() as p: p.chromium.launch(headless=True).close()";
const VENV = join(homedir(), ".venvs", "playwright", ...(process.platform === "win32" ? ["Scripts", "python.exe"] : ["bin", "python"]));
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
const PAGES = {
  "/webgl": `${WEBGL}<script>new EventSource("/events"); console.log("준비됨")</script>`, // 끝나지 않는 연결
  "/errors": `<script>console.error("콘솔 오류 \u{1F525}"); setTimeout(() => { throw new Error("잡히지 않은 예외"); }, 0)</script>`,
  "/icon": `<img src="/favicon.ico">`,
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

/** 하니스를 한 번 돌린 결과 { code, out, shots }. 출력 인코딩은 한국어 Windows 의 파이프(cp949)로 고정한다. */
function run(path, scheme = "http") {
  const shots = join(dir, path.slice(1));
  const env = { ...process.env, AUDIT_URL: `${scheme}://127.0.0.1:${(scheme === "https" ? secure : server).address().port}${path}`, AUDIT_OUT: shots, PYTHONIOENCODING: "cp949" };
  return new Promise((done, fail) => {
    const child = spawn(python.bin, ["-B", HARNESS], { env, cwd: dir, timeout: 120000, windowsHide: true });
    let out = "";
    for (const s of [child.stdout, child.stderr]) s.setEncoding("utf8").on("data", (d) => { out += d; });
    child.on("error", fail).on("close", (code) => done({ code, out, shots }));
  });
}

const colorAt = (png, x, y) => Array.from(png.data.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 3));

test("harness.py: WebGL 캔버스와 화면을 캡처하고, 끝나지 않는 연결이 있어도 통과로 끝난다", async (t) => {
  if (!needPython(t, python)) return;
  const { code, out, shots } = await run("/webgl");
  assert.equal(code, 0, out);
  assert.match(out, /=== 3\/3 PASS/);
  const canvas = decodePng(readFileSync(join(shots, "canvas.png"))), page = decodePng(readFileSync(join(shots, "page.png")));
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
  assert.ok(existsSync(join(shots, "page.png")) && !existsSync(join(shots, "canvas.png")));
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
