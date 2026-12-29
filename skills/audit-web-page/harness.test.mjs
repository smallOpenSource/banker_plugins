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
const STOCK = `<button id="load">다시 읽기</button><button id="open">등록</button><button id="broken">고장</button><p id="note">처음</p>
<dialog id="box"><label>수량 <input id="count" type="number" value="1"></label><button id="save">저장</button><button id="close">닫기</button></dialog>
<canvas width="300" height="100" aria-label="그린 그림"></canvas>
<canvas width="300" height="100" aria-label="빈 그림" style="border:2px solid red;border-radius:12px;background:#fff"></canvas>
<script>const $ = (id) => document.getElementById(id);
document.querySelector("canvas").getContext("2d").fillRect(150, 50, 20, 20);
$("load").onclick = async () => { await fetch("/ok"); $("note").textContent = "다시 읽음"; };
$("open").onclick = () => $("box").showModal(); $("close").onclick = () => $("box").close();
$("broken").onclick = () => { throw new Error("고장남"); };</script>`;
// 목록에 넣어야 하는 여러 꼴. 이름이 곧 기대하는 항목이다.
const KINDS = `<style>.p{cursor:pointer}</style>
${["option", "radio", "slider", "switch", "tab", "menuitem", "checkbox", "treeitem"].map((x) => `<div role="${x}">역할 ${x}</div>`).join("")}
<div tabindex="0">탭 자리</div><div tabindex="-1">글자리</div><div class="p"><b>손 모양</b></div><div onclick="1">클릭 속성</div>
<div contenteditable="true">고치는 글 <b>굵게</b></div><label class="p">동의 <input type="checkbox"></label>
<video width="100" height="60" aria-label="움직이는 것"></video><div style="background:url(/pic.svg);width:80px;height:80px" title="배경"></div>
<a href="/ok"><img src="/pic.svg" alt="그림 링크" width="40" height="40"></a><x-a></x-a><i id="pin" style="display:block;width:9px;height:9px"></i>
<script>customElements.define("x-a", class extends HTMLElement { constructor() { super().attachShadow({ mode: "open" }).innerHTML = "<button>그늘</button>"; } });
document.getElementById("pin").addEventListener("click", () => { document.title = "x"; document.getElementById("pin").className = "on"; });</script>`;
const PAGES = {
  "/stock": STOCK,
  "/odd": `<button disabled>꺼짐</button><button onclick="this.after(confirm('정말?') ? '지움' : '그만둠')">물음</button><a href="/ok" target="_blank">새 창</a><a href="/ok" download="표.csv">파일</a><img src="/none.png" alt="깨진 그림" width="50" height="50"><iframe src="http://127.0.0.1:1/"></iframe>`,
  "/kinds": KINDS,
  "/ok": "<p>됨</p>",
  "/empty": "",
  "/late": `<script>setTimeout(() => { document.body.innerHTML = "<button>늦은 단추</button>"; }, 2500)</script>`,
  "/later": `<button>먼저</button><script>setTimeout(() => document.body.insertAdjacentHTML("beforeend", "<button>더 늦은 단추</button>"), 5000)</script>`,
  "/same": `<div id="a"><button onclick="this.parentNode.innerHTML = '<button>지우기</button>'">지우기</button></div><button>그대로</button>`,
  "/tabs": `<button onclick="tab('첫')">첫 탭</button><button onclick="tab('둘째')">둘째 탭</button><div id="panel"></div><p id="note"></p>
<script>const tab = (n) => { document.getElementById("panel").innerHTML = "<button>저장</button>"; if (n === "첫") document.querySelector("#panel button").onclick = () => { document.getElementById("note").textContent = "저장됨"; }; }; tab("첫");</script>`,
  "/swap": `<button onclick="document.getElementById('do').textContent = '전체 삭제'; document.getElementById('pic').src = '/blank.svg'">다음 탭</button><button id="do">저장</button><img id="pic" src="/pic.svg" alt="사진">`,
  // 0.2초와 1초마다 글이 바뀌는 것. 마지막 단추는 누르면 하는 일이 바뀐다.
  "/ticker": `<div id="a" style="cursor:pointer" onclick="document.getElementById('n').textContent = '카드 열림'">현재가 1</div><button id="b" onclick="document.getElementById('n').textContent = '다시 보냄'">다시 보내기 1</button><button id="c" onclick="word = '전체 삭제'">저장 1</button><p id="n"></p>
<script>let i = 1, word = "저장"; const put = (id, x) => { document.getElementById(id).textContent = x; };
setInterval(() => { i++; put("a", "현재가 " + (900 + i * 7).toLocaleString("en")); put("c", word + " " + i); }, 200); setInterval(() => put("b", "다시 보내기 " + i), 1000);</script>`,
  // 불러오는 동안 글이 세 번 바뀌고 멈춘 단추. 다른 단추를 누르면 곧바로, 또는 2초 뒤에 먹통인 "전체 삭제" 로 바뀐다.
  "/loading": `<button id="s" onclick="document.title = 'x'">불러오는 중.</button><button onclick="swap()">다음</button><button onclick="setTimeout(swap, 2000)">늦은 다음</button>
<script>const s = document.getElementById("s"), swap = () => { s.textContent = "전체 삭제"; s.onclick = null; }; ["불러오는 중..", "불러오는 중...", "저장"].forEach((x, i) => setTimeout(() => { s.textContent = x; }, 900 + i * 300));</script>`,
  // 1초마다 처음 보는 글로 바뀌는 카드
  "/headline": `<div id="h" style="cursor:pointer" onclick="document.getElementById('n').textContent = '기사 열림'">가</div><button onclick="document.getElementById('n').textContent = '눌림'">옆 단추</button><p id="n"></p><script>let i = 0; setInterval(() => { document.getElementById("h").textContent = String.fromCharCode(44032 + 28 * ++i) + " 소식"; }, 1000);</script>`,
  "/poll": `<button onclick="document.getElementById('n').textContent = '눌림'">단추</button><button onclick="fetch('/none')">없는 요청</button><p id="n"></p><script>fetch("/session"); setInterval(() => fetch("/session"), 900);</script>`,
  // /slow 는 1.5초 뒤에 답한다. start() 를 부르면 0.9초마다 되풀이한다.
  "/slowpoll": `<button>단추</button><button onclick="fetch('/slow-none')">없는 요청</button><button onclick="fetch('/slow', { method: 'POST' })">다른 상태</button><button onclick="fetch('/slow')">새 실패</button><script>fetch("/slow"); const start = () => { setInterval(() => fetch("/slow"), 900); };</script>`,
  // 하니스가 화면의 글을 읽는 바로 그때마다 요청이 나간다
  "/readpoll": `<button>단추</button><script>fetch("/session"); Object.defineProperty(document.documentElement, "outerHTML", { get() { fetch("/session"); return ""; } });</script>`,
  // 1초마다 스스로 통째로 다시 그리는 화면
  "/redraw": `<div id="root"></div><script>let n = 0; const draw = () => { document.getElementById("root").innerHTML = "<button onclick='n++;draw()'>올리기</button><button>옆 단추</button><p>누른 수 " + n + "</p><p>" + Date.now() + "</p>"; }; draw(); setInterval(draw, 1000);</script>`,
  "/login-page": `<input type="password" id="pw" aria-label="비밀번호"><button onclick="fetch('/login', { method: 'POST', body: document.getElementById('pw').value }).then((r) => { document.getElementById('n').textContent = r.ok ? '들어옴' : '틀림'; })">로그인</button><p id="n"></p><script>fetch("/session")</script>`,
  "/dead": `<button>먹통</button><a href="#">빈 링크</a><p id="t"></p><script>setInterval(() => { document.getElementById("t").textContent = Date.now(); }, 100)</script>`,
  "/go": () => `<a href="http://127.0.0.1:${closed}/">끊긴 곳</a><a href="/none" target="_blank">없는 새 창</a><a href="/broken" target="_blank" rel="noopener">고장 난 새 창</a><a href="/hang" target="_blank">답 없는 새 창</a><button onclick="fetch('/hang')">답 없는 요청</button><button onclick="fetch('/none')">없는 요청</button>`,
  "/stuck": `<a href="/hang">답 없는 곳</a><button onclick="location.href='/hang'">답 없는 곳으로</button><button onclick="this.after('눌림')">다음</button>`,
  "/more": `<button onclick="this.insertAdjacentHTML('afterend', '<img src=/pic.svg alt=늦은그림>')">더 보기</button>`,
  "/loop": `<button onclick="for (;;);">돌기</button><button>남은 것</button>`,
  "/hangframe": `<button>바깥</button><canvas width="60" height="60"></canvas><iframe src="/hang"></iframe>`,
  "/pick": `<label>창고 <select><option>서울</option><option>대전</option></select></label><label>수량 <input value="1"></label>`,
  "/orders": `<button onclick="document.title='취소됨'">주문 취소</button><button>주문</button><button>주문 내역</button>`,
  "/webgl": `${WEBGL}<script>new EventSource("/events"); console.log("준비됨")</script>`, // 끝나지 않는 연결
  "/errors": `<script>console.error("콘솔 오류 \u{1F525}"); setTimeout(() => { throw new Error("잡히지 않은 예외"); }, 0)</script>`,
  // 첫 화면이 스스로 부르는 요청(/events 는 끝나지 않고, favicon.ico 는 playwright 가 요청으로 알리지 않음)과 콘솔 오류 넷
  "/traffic": `<script>new EventSource("/events"); fetch("/ok"); fetch("/ok"); fetch("/none?token=secret-1&page=2"); fetch("/favicon.ico"); fetch("/session");
for (const n of [1, 2, 3, 4]) console.error("오류 " + n);</script>`,
  "/revoked": `<button>내려받기</button><script>document.querySelector("button").onclick = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["1"])); a.download = "표.csv"; URL.revokeObjectURL(a.href); a.click(); };</script>`, // 누르기 전에 주소를 지워 누구에게나 취소됨
  // 막대의 이름표가 날인 그림. 다시 그리면 옛 글자는 지워지고, 단추를 누르면 값이 바뀐다
  "/days": `<section><h2>날마다 들어온 수</h2><canvas id="d" width="600" height="120"></canvas></section><canvas id="none" width="90" height="60" aria-label="창고별"></canvas><button onclick="draw(5)">더하기</button>
<script>const c = document.getElementById("d"), g = c.getContext("2d");
function draw(more) { g.clearRect(0, 0, 600, 120); [12, 30, 22].forEach((n, i) => { g.fillStyle = "#2f6fed"; g.fillRect(i * 100, 90 - n, 60, n); g.fillStyle = "#111"; g.fillText((i + 1) + "일 " + (n + more), i * 100, 110); }); }
draw(0); draw(1);</script>`,
  "/pictures": `<svg width="200" height="80" aria-label="주별 매출"><rect width="20" height="80" fill="red"/><text x="30" y="20">1주</text><text x="30" y="60"><tspan>2주</tspan></text></svg>
<svg width="60" height="60" aria-label="선 그림"><rect width="20" height="60" fill="red"/></svg><img src="/pic.svg" alt="사진" width="50" height="50"><img src="/pic.svg" alt="다른 사진" width="50" height="50">
<canvas id="sized" width="100" height="60"></canvas><canvas id="covered" width="100" height="60"></canvas><canvas id="pasted" width="100" height="60"></canvas><canvas id="long" width="100" height="60"></canvas>
<script>const two = (id) => document.getElementById(id).getContext("2d"), put = (g, x, at = 30) => { g.fillStyle = "#222222"; g.fillText(x, 5, at); };
let g = two("sized"); put(g, "옛 크기"); g.canvas.width = 100; put(g, "새 크기", 50);
g = two("covered"); put(g, "덮인 글"); g.fillStyle = "#ffffff"; g.fillRect(0, 0, 100, 60); put(g, "위의 글", 50); g.globalAlpha = 0; put(g, "안 보이는 글", 20);
g = two("pasted"); put(g, "바로 쓴 글"); g.drawImage(document.getElementById("covered"), 50, 0, 20, 20);
g = two("long"); put(g, "가".repeat(50), 0); for (let i = 1; i < 40; i++) put(g, "값 " + i, i * 2);</script>`,
  // 감싼 함수의 이름, 인자 수, 글, 던지는 오류, 글로 바꾸는 횟수가 그대로인지 화면이 스스로 견준다
  "/native": `<canvas id="c" width="100" height="60"></canvas><p id="n"></p><script>const p = CanvasRenderingContext2D.prototype, g = document.getElementById("c").getContext("2d");
let times = 0, thrown = ""; g.fillText({ toString() { times++; return "글"; } }, 5, 30); try { g.fillText("글"); } catch (e) { thrown = e.name; }
document.getElementById("n").textContent = [p.fillText.name, p.fillText.length, /native code/.test(p.fillText), Object.keys(p).includes("fillText"), times, thrown, Object.keys(window).length === Reflect.ownKeys(window).filter((k) => Object.getOwnPropertyDescriptor(window, k).enumerable && typeof k === "string").length].join(" ");</script>`,
  "/icon": `<script>fetch("/favicon.ico")</script>`,
  "/logo": `<img src="/logo.png">`,
  "/broken": "서버 오류 화면",
  "/secure": "자체서명 화면",
};

const PIC = `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="40" height="80" fill="red"/></svg>`;
function serve(req, res) {
  if (req.url === "/session") return void res.writeHead(401).end();
  if (req.url === "/login") return void req.on("data", (pw) => res.writeHead(String(pw) === "맞음" ? 200 : 401).end());
  if (req.url.startsWith("/slow") && req.url !== "/slowpoll") return void setTimeout(() => res.writeHead(req.url !== "/slow" ? 404 : req.method === "POST" ? 403 : 401).end(), 1500);
  if (req.url === "/hang") return; // 끝내 답하지 않는다
  if (req.url === "/blank.svg") return void res.writeHead(200, { "content-type": "image/svg+xml" }).end(PIC.replace("<rect", "<g"));
  if (req.url === "/pic.svg") return void res.writeHead(200, { "content-type": "image/svg+xml" }).end(PIC);
  if (req.url === "/events") return void res.writeHead(200, { "content-type": "text/event-stream" }).write(": 열림\n\n");
  const found = PAGES[req.url], page = typeof found === "function" ? found() : found;
  res.writeHead(page === undefined ? 404 : req.url === "/broken" ? 500 : 200, { "content-type": "text/html; charset=utf-8" });
  res.end(page !== undefined ? `<!doctype html><title>표본</title><body style="margin:0;background:#00ff00">${page}` : "");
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

let dir, server, secure, closed; // closed: 아무도 듣지 않는 포트
before(async () => {
  dir = mkdtempSync(join(tmpdir(), "audit-web-page-"));
  server = createServer(serve);
  secure = createSecureServer(selfSigned(), serve);
  const gone = createServer();
  for (const s of [server, secure, gone]) await new Promise((done) => s.listen(0, "127.0.0.1", done));
  closed = gone.address().port;
  await new Promise((done) => gone.close(done));
});
after(() => {
  for (const s of [server, secure]) {
    s.closeAllConnections?.();
    s.close();
  }
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

/** 하니스를 한 번 돌린 결과 { code, out, shots }. 출력 인코딩은 한국어 Windows 의 파이프(cp949)로 고정한다. checks 는 checks() 에 채울 파이썬 줄. */
function run(path, checks = "", { scheme = "http", limit = "", tag = "" } = {}) {
  const shots = join(dir, path.slice(1) + (checks && "-checks") + tag);
  const env = { ...process.env, AUDIT_URL: `${scheme}://127.0.0.1:${(scheme === "https" ? secure : server).address().port}${path}`, AUDIT_OUT: shots, AUDIT_LIMIT: limit, PYTHONIOENCODING: "cp949" };
  return new Promise((done, fail) => {
    const child = spawn(python.bin, ["-B", ...(checks ? ["-c", filled(checks)] : [HARNESS])], { env, cwd: dir, timeout: 120000, windowsHide: true });
    let out = "";
    for (const s of [child.stdout, child.stderr]) s.setEncoding("utf8").on("data", (d) => { out += d; });
    child.on("error", fail).on("close", (code) => done({ code, out: out.replaceAll("\r\n", "\n"), shots })); // Windows 의 파이썬은 줄 끝을 CRLF 로 냄
  });
}

/** checks() 를 채운 하니스를 돌리는 파이썬 글. */
const filled = (lines) => `import sys\nsys.path.insert(0, ${JSON.stringify(dirname(HARNESS))})\nimport harness\nfrom harness import *\ndef checks(page, items):\n${lines.trim().replace(/^\s*/gm, "    ")}\nharness.checks = checks\nsys.exit(harness.main())`;

const colorAt = (png, x, y) => Array.from(png.data.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 3));

/** 동작 여러 개를 하는 checks 줄. [종류, 이름, 뒤에 붙일 인자] */
const acts = (...list) => list.map(([kind, name, rest = ""]) => `act(page, items, pick(items, "${kind}", "${name}")${rest})`).join("\n");
const READ = 'mark(add(items, "화면", "글만 있는 화면"), DONE, "글을 읽음")';

test("harness.py: WebGL 캔버스와 화면을 캡처하고, 끝나지 않는 연결이 있어도 끝난다. 그림을 열어 봤다고 적기 전에는 통과가 아니다", async (t) => {
  if (!needPython(t, python)) return;
  const { code, out, shots } = await run("/webgl");
  assert.equal(code, 2, out);
  assert.match(out, /=== 2\/2 PASS[^]*판정: 통과 아님.*항목 1: 확인함 0, 실패 0, 누르지 않음 0, 확인하지 못함 0, 판정 안 함 1\)\r?\n답의 첫 줄: 실패 0개, 확인하지 못한 항목 1개, 누르지 않은 항목 0개\. 확인한 항목이 없어 결함이 있는지 알 수 없습니다\.\r?\n/);
  assert.match(out, /\[판정 안 함\] 그림 1 c — 아직 눈으로 보지 않음/);
  const seen = await run("/webgl", 'mark(pick(items, "그림", "c"), DONE, "반은 파랑, 반은 빨강")');
  assert.equal(seen.code, 0, seen.out);
  assert.match(seen.out, /판정: 통과 \(/);
  const canvas = decodePng(readFileSync(join(shots, "image-1.png"))), page = decodePng(readFileSync(join(shots, "page.png")));
  assert.deepEqual([canvas.width, canvas.height, page.width, page.height], [320, 200, 1680, 950]);
  assert.deepEqual([colorAt(canvas, 40, 100), colorAt(canvas, 280, 100)], [[0, 0, 255], [255, 0, 0]], "셰이더 색과 지운 색");
  assert.deepEqual([colorAt(page, 40, 100), colorAt(page, 280, 100), colorAt(page, 1000, 600)], [[0, 0, 255], [255, 0, 0], [0, 255, 0]]);
});

test("harness.py: 콘솔 오류와 잡히지 않은 예외를 글까지 알리고 종료 1", async (t) => {
  if (!needPython(t, python)) return;
  const { code, out, shots } = await run("/errors", READ);
  assert.match(out, /\[FAIL\] 콘솔 에러 0.*콘솔 오류 \u{1F525}.*잡히지 않은 예외/u);
  assert.match(out, /=== 1\/2 PASS/);
  assert.equal(code, 1, out);
  assert.ok(existsSync(join(shots, "page.png")) && !existsSync(join(shots, "image-1.png")));
});

test("harness.py: 첫 화면의 모든 요청을 끝나지 않는 SSE 까지 상태와 함께, 콘솔 오류도 모두 찍는다", async (t) => {
  if (!needPython(t, python)) return;
  const { out } = await run("/traffic", 'FIRST.append(("/session", 401))');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const part = (name) => out.split(`== ${name} `)[1].split("\n\n")[0].replaceAll(origin, "").split("\n").slice(1).sort();
  assert.deepEqual(part("이 화면의 요청"), ["GET /events 200", "GET /none?token=*&page=* 404", "GET /ok 200 (2번)", "GET /session 예상한 401", "GET /traffic 200"], out);
  const errors = part("이 화면의 콘솔 오류"), has = (re) => errors.filter((x) => re.test(x)).length;
  assert.deepEqual([errors.length, has(/^오류 [1-4] /), has(/^\(무해\) .*404.*favicon\.ico/), has(/^\(예상한 것\) .*401/), has(/^Failed.*404.*\/none\?token=\*&page=\*\)$/)], [7, 4, 1, 1, 1], out);
});

test("harness.py: favicon.ico 404 만 무해로 보고, 다른 404 는 주소와 함께 실패로 알린다", async (t) => {
  if (!needPython(t, python)) return;
  const [icon, logo] = await Promise.all([run("/icon", READ), run("/logo")]);
  assert.match(icon.out, /=== 2\/2 PASS/);
  assert.equal(icon.code, 0, icon.out);
  assert.match(logo.out, /\[FAIL\] 콘솔 에러 0.*404.*\/logo\.png/);
  assert.equal(logo.code, 1, logo.out);
});

test("harness.py: 자체서명이고 이름도 다른 인증서의 HTTPS 화면을 연다", async (t) => {
  if (!needPython(t, python)) return;
  const { code, out, shots } = await run("/secure", READ, { scheme: "https" });
  assert.equal(code, 0, out);
  assert.match(out, /\[PASS\] 페이지 로드.*https:.*HTTP 200/);
  assert.deepEqual(colorAt(decodePng(readFileSync(join(shots, "page.png"))), 1000, 600), [0, 255, 0]);
});

test("harness.py: 서버가 500 으로 답한 화면은 로드 실패다", async (t) => {
  if (!needPython(t, python)) return;
  const { code, out } = await run("/broken");
  assert.match(out, /\[FAIL\] 페이지 로드.*HTTP 500/);
  assert.match(out, /답의 첫 줄: 실패 0개, .*누르지 않은 항목 0개, 화면 전체의 검사\(로드, 콘솔 오류 등\) 실패 \d개\.\r?\n/, "항목의 실패가 없어도 결함이 없다고 하지 않는다");
  assert.equal(code, 1, out);
});

test("harness.py: 목록이 비면 통과가 아니고, 늦게 그리는 화면은 기다렸다가 목록에 넣는다", async (t) => {
  if (!needPython(t, python)) return;
  const [empty, late, later] = await Promise.all([run("/empty"), run("/late"), run("/later", 'mark(pick(items, "버튼", "먼저"), DONE, "봄")\npage.wait_for_timeout(3000)')]);
  assert.match(empty.out, /판정: 통과 아님 - 목록이 비어 있음/);
  assert.equal(empty.code, 2, empty.out);
  assert.match(late.out, /\[목록\] 버튼 1 늦은 단추/);
  assert.equal(late.code, 2, late.out);
  assert.match(later.out, /\[판정 안 함\] 버튼 2 더 늦은 단추/, "checks() 뒤에 한 번 더 뽑는다");
  assert.equal(later.code, 2, later.out);
});

test("harness.py: 역할, tabindex, 손 모양, 영상, 배경 그림, shadow DOM 도 목록에 넣고, 나머지는 손으로 더한다", async (t) => {
  if (!needPython(t, python)) return;
  const { code, out } = await run("/kinds", 'act(page, items, add(items, "버튼", "지도의 핀", "#pin"))');
  const listed = [...out.matchAll(/^\[목록\] (\S+) \d+ (.*?)(?: \((?:안 보임|손으로 더함)\))?(?: (?:http|data)\S*)?$/gm)].map((m) => `${m[1]}|${m[2]}`).sort();
  assert.deepEqual(listed, ["option", "radio", "switch", "tab", "menuitem", "checkbox", "treeitem"].map((x) => `버튼|역할 ${x}`).concat("입력|역할 slider", "버튼|탭 자리", "버튼|손 모양", "버튼|클릭 속성",
    "입력|고치는 글 굵게", "입력|동의", "영상|움직이는 것", "그림|배경", "링크|그림 링크", "그림|그림 링크", "버튼|그늘", "버튼|지도의 핀").sort(), out);
  assert.match(out, /\[판정 안 함\] 버튼 \d+ 지도의 핀 — 바뀐 것: 글은 그대로이고 DOM 만 바뀜/);
  assert.equal(code, 2, out);
});

test("harness.py: 그대로 돌리면 목록만 나오고, 빈 그림을 알리며, 닫힌 대화 상자 안의 것도 넣는다", async (t) => {
  if (!needPython(t, python)) return;
  const { code, out, shots } = await run("/stock");
  assert.equal(code, 2, out);
  assert.match(out, /항목 8: 확인함 0, 실패 0, 누르지 않음 0, 확인하지 못함 0, 판정 안 함 8/);
  assert.ok(out.includes(`보고에 적을 것: 결함마다 그림 파일의 경로(${shots} 아래). 보고에 적은 그림은 지우지 않음.`), out);
  for (const line of ["버튼 1 다시 읽기", "버튼 4 저장 (안 보임)", "버튼 5 닫기 (안 보임)", "입력 1 수량 (안 보임)"]) assert.ok(out.includes(`[목록] ${line}`), `${line}\n${out}`);
  assert.match(out, /그림 1 그린 그림 — 아직 눈으로 보지 않음/);
  assert.match(out, /그림 2 빈 그림 — 한 가지 색뿐이라 비어 보임/, "테두리와 둥근 모서리는 빼고 본다");
  assert.ok(existsSync(join(shots, "image-1.png")) && existsSync(join(shots, "image-2.png")));
});

const lineOf = (out, head) => out.split("\n").filter((l) => l.startsWith(`- ${head}`)).join("\n");

test("harness.py: 그림에 적힌 글자를 옮길 줄로 낸다. 다시 그리기 앞의 글자는 빼고, 다시 찍으면 그때의 글자다", async (t) => {
  if (!needPython(t, python)) return;
  const [first, again] = await Promise.all([run("/days"), run("/days", `${acts(["버튼", "더하기"])}\nshoot(page, items[0])`)]);
  assert.equal(lineOf(first.out, "그림 1"), `- 그림 1 d (제목 "날마다 들어온 수"): 적힌 글자 "1일 13", "2일 31", "3일 23". ${join(first.shots, "image-1.png")}`, first.out);
  assert.equal(lineOf(first.out, "그림 2"), "- 그림 2 창고별: 한 가지 색뿐이라 비어 보임. 2d 로 그린 기록이 없어 글자를 모으지 못함");
  assert.match(first.out, /거기 없는 단위나 기간\(월, 원, 건 등\)을 붙이지 않음/);
  assert.match(lineOf(again.out, "그림 1"), /적힌 글자 "1일 17", "2일 35", "3일 27"\. /, again.out);
});

test("harness.py: svg 의 글자도 내고, 모으지 못한 그림은 까닭을 적으며, 긴 글과 많은 글은 자른다", async (t) => {
  if (!needPython(t, python)) return;
  const [{ out }, webgl] = await Promise.all([run("/pictures"), run("/webgl")]);
  assert.match(lineOf(out, "그림 1"), /^- 그림 1 주별 매출: 적힌 글자 "1주", "2주"\. /, out);
  assert.equal(lineOf(out, "그림 2"), "- 그림 2 선 그림: 글자로 적힌 것이 없음(선으로 그린 글자는 모으지 못함)");
  assert.equal(lineOf(out, "그림 3"), "- 그림 3 사진, 그림 4 다른 사진: 그림 파일이라 글자를 모으지 못함");
  assert.match(lineOf(out, "그림 5"), /sized: 적힌 글자 "새 크기"\. /);
  assert.match(lineOf(out, "그림 6"), /covered: 적힌 글자 "위의 글"\. /);
  assert.match(lineOf(out, "그림 7"), /pasted: 적힌 글자 "바로 쓴 글"\. 모으지 못한 글자가 있을 수 있음\(옮겨 붙인 그림 등\)\. /);
  assert.match(lineOf(out, "그림 8"), /long: 적힌 글자 "가{30}\.\.\.", "값 1", [^\n]*"값 23" 외 16개 이상\. /);
  assert.match(webgl.out, /- 그림 1 c: webgl 로 그려 글자를 모으지 못함\n/, webgl.out);
});

test("harness.py: 글자를 모으려고 감싼 함수가 화면에는 원래 것과 같고, 콘솔 오류를 더하지 않는다", async (t) => {
  if (!needPython(t, python)) return;
  const { out } = await run("/native", 'print("화면의 글", page.inner_text("#n"))');
  assert.match(out, /화면의 글 fillText 3 true true 1 TypeError true\n/, out);
  assert.match(out, /== 이 화면의 콘솔 오류 0 ==/);
  assert.match(lineOf(out, "그림 1"), /모으지 못한 글자가 있을 수 있음/);
});

test("harness.py: act 는 증거만 적고, 판정은 mark 가 적는다. 모두 확인함일 때만 통과다", async (t) => {
  if (!needPython(t, python)) return;
  const lines = acts(["버튼", "저장"], ["버튼", "다시 읽기"], ["버튼", "등록"], ["입력", "수량", ', lambda el: el.fill("2")'], ["버튼", "닫기"]);
  const { code, out } = await run("/stock", lines);
  assert.match(out, /\[판정 안 함\] 버튼 1 다시 읽기 — 바뀐 것: 사라진 글 \['처음'\], 생긴 글 \['다시 읽음'\], GET \S+\/ok 200\n/);
  assert.match(out, /\[확인하지 못함\] 버튼 4 저장 — 안 보임\. 하지 못함/, "닫힌 대화 상자의 단추는 누르지 못한다");
  assert.match(out, /\[판정 안 함\] 입력 1 수량 — .*입력 1 값: 2/);
  assert.doesNotMatch(out, /\[확인함\]/);
  assert.equal(code, 2, out);
  const all = 'for i in items: mark(i, DONE, "봄")', skip = '\nmark(pick(items, "버튼", "저장"), SKIPPED, "자료가 바뀜")';
  const [done, skipped, broken] = await Promise.all([all, all + skip, acts(["버튼", "고장"]) + '\nmark(pick(items, "버튼", "고장"), DONE, "봄")'].map((x) => run("/stock", x)));
  assert.equal(done.code, 0, done.out);
  assert.match(done.out, /답의 첫 줄: 실패 0개, 확인하지 못한 항목 0개, 누르지 않은 항목 0개\. 확인한 항목 8개에서는 결함을 찾지 못했습니다\./);
  assert.match(skipped.out, /답의 첫 줄: 실패 0개, 확인하지 못한 항목 0개, 누르지 않은 항목 1개\. 확인한 항목 7개에서는 결함을 찾지 못했습니다\./);
  assert.match(broken.out, /답의 첫 줄: 실패 1개, 확인하지 못한 항목 7개, 누르지 않은 항목 0개, [^\n]*실패 1개\.\r?\n이 실행 뒤에 직접 보고 판정을 바꾼 항목이 있으면 첫 줄의 개수를 그만큼 고침/);
  assert.match(skipped.out, /판정: 통과 아님 - 확인하지 못했거나 누르지 않은 항목이 남음.*누르지 않음 1/);
  assert.equal(skipped.code, 2, skipped.out);
  assert.match(broken.out, /\[실패\] 버튼 3 고장 — 바뀐 것: 없음 \| 실패: 콘솔 오류 고장남/);
  assert.match(broken.out, /\[실패\] 버튼 3 고장 — .* \| 확인함 으로 바꾸지 않음: 봄/);
  assert.equal(broken.code, 1, broken.out);
});

test("harness.py: 누른 자리에 이름이 같은 단추가 새로 생기면 새 항목이다", async (t) => {
  if (!needPython(t, python)) return;
  const { code, out } = await run("/same", `${acts(["버튼", "지우기"])}\nfor i in items[:2]: mark(i, DONE, "봄")`);
  assert.match(out, /\[판정 안 함\] 버튼 3 지우기 — 아직 해 보지 않음/);
  assert.match(out, /항목 3: 확인함 2/);
  assert.equal(code, 2, out);
});

test("harness.py: 탭을 눌러 새로 그린 이름이 같은 단추는 손대지 않은 항목과도 잇지 않는다", async (t) => {
  if (!needPython(t, python)) return;
  const { code, out } = await run("/tabs", `${acts(["버튼", "둘째 탭"], ["버튼", "첫 탭"], ["버튼", "저장", ""]).replace('"저장")', '"저장", nth=-1)')}\nfor i in items: (i["name"] != "저장" or "저장됨" in i["why"]) and mark(i, DONE, "봄")`);
  assert.equal(out.match(/^\[목록\] 버튼 \d+ 저장$/gm).length, 3, out);
  assert.match(out, /항목 5: 확인함 3, .*판정 안 함 2/, "첫 화면의 저장과 둘째 탭의 먹통 저장이 남는다");
  assert.equal(code, 2, out);
});

test("harness.py: 같은 요소라도 이름이나 그림이 바뀌면 새 항목이고, 옛 이름으로는 누르지 않는다", async (t) => {
  if (!needPython(t, python)) return;
  const { code, out } = await run("/swap", `${acts(["버튼", "다음 탭"], ["버튼", "저장"])}\nfor i in items[:3]: mark(i, DONE, "봄")`);
  assert.match(out, /\[판정 안 함\] 버튼 3 전체 삭제 — 아직 해 보지 않음/);
  assert.match(out, /\[판정 안 함\] 그림 2 사진 — 한 가지 색뿐이라 비어 보임/);
  assert.match(out, /\[확인하지 못함\] 버튼 2 저장 — 하지 못함: 지금 화면에 없음/);
  assert.equal(code, 2, out);
});

test("harness.py: 글이 저절로 바뀌는 단추도 누르고 통과할 수 있고, 누른 뒤 하는 일이 바뀌면 새 항목이다", async (t) => {
  if (!needPython(t, python)) return;
  const press = acts(["버튼", "현재가"], ["버튼", "다시 보내기"]);
  const [all, swap] = await Promise.all([run("/ticker", `${press}\nfor i in items: mark(i, DONE, "봄")\npage.wait_for_timeout(2500)`), run("/ticker", `${acts(["버튼", "저장"])}\nfor i in items[:3]: mark(i, DONE, "봄")`, { tag: "swap" })]);
  assert.match(all.out, /버튼 1 현재가 [\d,]+ — 바뀐 것: .*카드 열림/);
  assert.match(all.out, /버튼 2 다시 보내기 \d+ — 바뀐 것: .*다시 보냄/);
  assert.match(all.out, /판정: 통과 \(항목 3:/);
  assert.equal(all.code, 0, all.out);
  assert.match(swap.out, /\[판정 안 함\] 버튼 4 전체 삭제 \d+ — 아직 해 보지 않음/);
  assert.equal(swap.code, 2, swap.out);
});

test("harness.py: 불러오는 동안 글이 바뀌고 멈춘 단추가 누른 뒤 다른 이름이 되면, 늦게 바뀌어도 새 항목이다", async (t) => {
  if (!needPython(t, python)) return;
  const done = '\nfor i in items[:3]: mark(i, DONE, "봄")';
  const runs = await Promise.all([acts(["버튼", "다음"]) + done, `${acts(["버튼", "늦은 다음"])}\npage.wait_for_timeout(2500)${done}`, acts(["버튼", "늦은 다음"], ["버튼", "다음"]) + done].map((x, n) => run("/loading", x, { tag: n })));
  for (const { code, out } of runs) {
    assert.match(out, /\[목록\] 버튼 1 저장\n/);
    assert.match(out, /\[판정 안 함\] 버튼 4 전체 삭제 — 아직 해 보지 않음/);
    assert.equal(code, 2, out);
  }
});

test("harness.py: 늘 처음 보는 글로 바뀌는 카드도 누르고 통과할 수 있다", async (t) => {
  if (!needPython(t, python)) return;
  const { code, out } = await run("/headline", 'card = items[0]\nact(page, items, card)\nact(page, items, pick(items, "버튼", "옆 단추"))\nfor i in items: mark(i, DONE, "봄")\npage.wait_for_timeout(2500)');
  assert.match(out, /버튼 1 .* 소식 — 바뀐 것: .*기사 열림/);
  assert.equal(code, 0, out);
});

test("harness.py: FIRST 에 적은 요청이 되풀이되면 동작 중에 나온 것도 예상한 것이고, 다른 실패는 그대로다", async (t) => {
  if (!needPython(t, python)) return;
  const first = 'harness.FIRST = [("/session", 401)]\n', press = (name, rest = "") => `act(page, items, pick(items, "버튼", "${name}")${rest})\n`, done = 'for i in items: mark(i, DONE, "봄")';
  const [ok, other, absent, unlisted] = await Promise.all([first + press("단추") + done, first + press("없는 요청") + done, first + press("단추", ", expect=[401]") + done, press("단추") + done].map((x, n) => run("/poll", x, { tag: n })));
  assert.match(ok.out, /버튼 1 단추 — 바뀐 것: .*눌림.*\/session 예상한 401/);
  assert.equal(ok.code, 0, ok.out);
  assert.match(other.out, /\[실패\] 버튼 2 없는 요청 — .*실패: .*\/none 404/);
  assert.match(absent.out, /\[실패\] 버튼 1 단추 — .*예상한 401 이 나오지 않음/, "되풀이된 것은 그 동작의 401 이 아니다");
  assert.deepEqual([other.code, absent.code, unlisted.code], [1, 1, 1]);
});

test("harness.py: 되풀이된 요청의 답이 증거를 모은 뒤에 와도 예상한 것이고, 다른 실패는 늦게 와도 실패다", async (t) => {
  if (!needPython(t, python)) return;
  const slow = (name, { rest = "", start = 'page.evaluate("start()")\npage.wait_for_timeout(1000)\n' } = {}) => `harness.FIRST = [("/slow", 401)]\nharness.ANSWER_SEC = 0\n${start}act(page, items, pick(items, "버튼", "${name}")${rest})\npage.wait_for_timeout(2500)\nfor i in items: mark(i, DONE, "봄")`;
  const [ok, unlisted, other, fresh, absent] = await Promise.all([slow("단추"), slow("없는 요청"), slow("다른 상태"), slow("새 실패", { start: "" }), slow("단추", { rest: ", expect=[401]" })].map((x, n) => run("/slowpoll", x, { tag: n })));
  assert.match(ok.out, /버튼 1 단추 — 바뀐 것: .*\/slow 답 없음/, "증거를 모을 때는 답이 없었다");
  assert.equal(ok.code, 0, ok.out);
  assert.match(unlisted.out, /\[FAIL\] 콘솔 에러 0.*errors=\['[^']*404[^']*\/slow-none\)'\]/, "적지 않은 주소");
  assert.match(other.out, /\[FAIL\] 콘솔 에러 0.*errors=\['[^']*403[^']*\/slow\)'\]/, "다른 상태 코드");
  assert.match(fresh.out, /\[FAIL\] 콘솔 에러 0.*errors=\['[^']*401[^']*\/slow\)'\]/, "누르기 앞에는 나오지 않던 것");
  assert.match(absent.out, /\[실패\] 버튼 1 단추 — .*예상한 401 이 나오지 않음/);
  assert.deepEqual([unlisted.code, other.code, fresh.code, absent.code], [1, 1, 1, 1]);
});

test("harness.py: 증거를 모으는 사이에 나간 요청과, 콘솔 줄만 오고 답은 처리되지 않은 요청도 예상한 것으로 본다", async (t) => {
  if (!needPython(t, python)) return;
  const first = 'harness.FIRST = [("/session", 401)]\n', press = 'act(page, items, pick(items, "버튼", "단추"))\n', done = 'for i in items: mark(i, DONE, "봄")\n';
  const deaf = `${first}${press}${done}harness.on_answer = lambda *a: None\n`, wait = "page.wait_for_timeout(1500)"; // 이 뒤로 답을 처리하지 못한다
  const [reading, unheard, none] = await Promise.all([["/readpoll", first + press + done + wait], ["/poll", deaf + wait], ["/poll", `${deaf}page.evaluate("void fetch('/none')")\n${wait}`, { tag: "none" }]].map((x) => run(...x)));
  assert.equal(reading.code, 0, reading.out);
  assert.equal(unheard.code, 0, unheard.out);
  assert.match(none.out, /\[FAIL\] 콘솔 에러 0.*errors=\['[^']*404[^']*\/none\)'\]/);
  assert.equal(none.code, 1, none.out);
});

test("harness.py: 스스로 통째로 다시 그리는 화면의 단추도 누르고, 판정한 뒤 다시 그려져도 새 항목이 되지 않는다", async (t) => {
  if (!needPython(t, python)) return;
  const { code, out } = await run("/redraw", `${acts(["버튼", "올리기"])}\nact(page, items, pick(items, "버튼", "옆 단추", nth=-1))\nfor i in items: mark(i, DONE, "봄")\npage.wait_for_timeout(2500)`);
  assert.match(out, /버튼 1 올리기 — 바뀐 것: .*누른 수 1/);
  assert.match(out, /버튼 \d+ 옆 단추 — 바뀐 것: /);
  assert.doesNotMatch(out, /지금 화면에 없음/);
  assert.equal(code, 0, out);
});

test("harness.py: 미리 적은 401 만 실패에서 빼고, 적지 않았거나 나오지 않은 상태는 실패다", async (t) => {
  if (!needPython(t, python)) return;
  const login = (pw, rest = "") => `act(page, items, pick(items, "입력", "비밀번호"), lambda el: el.fill("${pw}"))\nact(page, items, pick(items, "버튼", "로그인")${rest})\n`;
  const first = 'harness.FIRST = [("/session", 401)]\n', done = 'for i in items: mark(i, DONE, "봄")';
  const both = first + login("틀림", ", expect=[401]") + login("맞음") + done;
  const [ok, unlisted, noFirst, absent, other] = await Promise.all([both, first + login("틀림") + done, login("틀림", ", expect=[401]") + done,
    first + login("맞음", ", expect=[401]") + done, 'harness.FIRST = [("/session", 401), ("/me", 401)]\n' + login("틀림", ", expect=[422]") + done].map((x, n) => run("/login-page", x, { tag: n })));
  assert.match(ok.out, /버튼 1 로그인 — 바뀐 것: .*틀림.*POST \S+\/login 예상한 401\n/);
  assert.match(ok.out, /버튼 1 로그인 — 바뀐 것: .*들어옴.*\/login 200/);
  assert.match(ok.out, /\[PASS\] 첫 화면에서 예상한 \/session 401/);
  assert.equal(ok.code, 0, ok.out);
  assert.match(unlisted.out, /\[실패\] 버튼 1 로그인 — .*실패: 콘솔 오류 .*\/login 401/);
  assert.match(noFirst.out, /\[FAIL\] 콘솔 에러 0.*\/session/);
  assert.match(absent.out, /\[실패\] 버튼 1 로그인 — .*들어옴.*실패: 예상한 401 이 나오지 않음/);
  assert.match(other.out, /\[실패\] 버튼 1 로그인 — .*\/login 401, 예상한 422 이 나오지 않음/);
  assert.match(other.out, /\[FAIL\] 첫 화면에서 예상한 \/me 401 — 나오지 않음/);
  assert.deepEqual([unlisted.code, noFirst.code, absent.code, other.code], [1, 1, 1, 1]);
});

test("harness.py: 먹통 단추와 빈 링크는 판정 안 함으로 남고, 누르지 않아도 바뀐 것을 따로 적는다", async (t) => {
  if (!needPython(t, python)) return;
  const { code, out } = await run("/dead", acts(["버튼", "먹통"], ["링크", "빈 링크"]));
  assert.match(out, /\[판정 안 함\] 버튼 1 먹통 — .*누르지 않아도 바뀐 것: 사라진 글/);
  assert.match(out, /\[판정 안 함\] 링크 1 빈 링크 — 바뀐 것: 이동 \S+\/dead#/);
  assert.match(out, /항목 2: 확인함 0/);
  assert.equal(code, 2, out);
});

test("harness.py: 실패한 이동, 새 창의 404 와 500, 없는 요청은 실패이고, 답 없는 요청은 증거에 남는다", async (t) => {
  if (!needPython(t, python)) return;
  const { code, out } = await run("/go", acts(["링크", "끊긴 곳"], ["링크", "없는 새 창"], ["링크", "고장 난 새 창"], ["링크", "답 없는 새 창"], ["버튼", "답 없는 요청"], ["버튼", "없는 요청"]));
  assert.match(out, /\[실패\] 링크 1 끊긴 곳 — .*실패 net::ERR_CONNECTION_REFUSED/);
  assert.match(out, /\[실패\] 링크 2 없는 새 창 — .*실패: .*\/none 404/);
  assert.match(out, /\[실패\] 링크 3 고장 난 새 창 — .*실패: .*\/broken 500/);
  assert.match(out, /링크 4 답 없는 새 창 — .*\/hang 답 없음/);
  assert.match(out, /\[판정 안 함\] 버튼 1 답 없는 요청 — .*\/hang 답 없음/);
  assert.match(out, /\[실패\] 버튼 2 없는 요청 — .*\/none 404/);
  assert.equal(code, 1, out);
});

test("harness.py: 답하지 않는 주소로 가도 원래 화면으로 돌아와 이어 간다", async (t) => {
  if (!needPython(t, python)) return;
  const { code, out } = await run("/stuck", acts(["링크", "답 없는 곳"], ["버튼", "답 없는 곳으로"], ["버튼", "다음"]), { limit: "90" });
  assert.match(out, /링크 1 답 없는 곳 — .*간 주소가 답하지 않음/);
  assert.match(out, /버튼 1 답 없는 곳으로 — .*간 주소가 답하지 않음/);
  assert.match(out, /버튼 2 다음 — 바뀐 것: .*눌림/);
  assert.match(out, /판정: 통과 아님.*항목 3: 확인함 0/);
  assert.equal(code, 2, out);
});

test("harness.py: 화면이 무한 루프에 빠지면 전체 한도에서 남은 항목을 적고 종료 2 로 끝난다", async (t) => {
  if (!needPython(t, python)) return;
  const start = Date.now(), { code, out } = await run("/loop", acts(["버튼", "돌기"], ["버튼", "남은 것"]), { limit: "20" });
  assert.match(out, /\[확인하지 못함\] 버튼 1 돌기 — 하던 중에 화면이 멈춤/);
  assert.match(out, /\[판정 안 함\] 버튼 2 남은 것 — 아직 해 보지 않음/);
  assert.match(out, /판정: 통과 아님 - 전체 한도 20초를 넘김/);
  assert.match(out, /답의 첫 줄: .*\. 전체 한도 20초를 넘겨 끝까지 점검하지 못했습니다\./);
  assert.equal(code, 2, out);
  assert.ok(Date.now() - start < 60000, `${Date.now() - start}ms`);
});

test("harness.py: 답 없는 iframe 이 있어도 찍고, 그 iframe 은 목록을 뽑지 못했다고 남긴다", async (t) => {
  if (!needPython(t, python)) return;
  const { code, out, shots } = await run("/hangframe", acts(["버튼", "바깥"]), { limit: "90" });
  assert.ok(existsSync(join(shots, "page.png")) && existsSync(join(shots, "image-1.png")), out);
  assert.match(out, /\[판정 안 함\] 화면 1 GET \S+\/hang — 목록을 뽑지 못함/);
  assert.match(out, /버튼 1 바깥 — 바뀐 것: 없음/);
  assert.equal(code, 2, out);
});

test("harness.py: 한도에 걸려 못 찍은 그림은 그렇게 남고, shoot 로 다시 찍는다", async (t) => {
  if (!needPython(t, python)) return;
  const { out, shots } = await run("/more", `harness.SHOTS_SEC = 0\n${acts(["버튼", "더 보기"])}\nprint(items[1]["why"])\nshoot(page, items[1])`);
  assert.match(out, /^한도가 다 되어 찍지 못함/m);
  assert.match(out, /\[판정 안 함\] 그림 1 늦은그림 — 아직 눈으로 보지 않음/);
  assert.ok(existsSync(join(shots, "image-1.png")));
});

test("harness.py: pick 은 똑같은 이름을 먼저 고르고, 부분 일치가 둘 이상이면 누르지 않고 멈춘다", async (t) => {
  if (!needPython(t, python)) return;
  const { code, out } = await run("/orders", `mark(pick(items, "버튼", "주문"), DONE, "봄")\n${acts(["버튼", "주 문"])}`);
  assert.match(out, /\[확인함\] 버튼 2 주문 — 봄/);
  assert.match(out, /\[FAIL\] 점검을 끝까지 돌림 — 하나로 정해지지 않음/);
  assert.equal(code, 1, out);
});

test("harness.py: 선택 칸은 목록에 고르는 방법이 나오고, fill 로 실패하면 그 방법을 알리며, select_option 으로 골라진다", async (t) => {
  if (!needPython(t, python)) return;
  const { out } = await run("/pick", acts(["입력", "창고", ', lambda el: el.fill("대전")'], ["입력", "창고", ', lambda el: el.select_option("대전")'], ["입력", "수량", ', lambda el: el.fill("2")']));
  assert.match(out, /^\[목록\] 입력 1 창고 \(선택 칸: el\.select_option 으로 고름\)$/m);
  assert.match(out, /^\[목록\] 입력 2 수량$/m, "다른 입력에는 붙지 않는다");
  assert.match(out, /\[확인하지 못함\] 입력 1 창고 — 하지 못함: Locator\.fill: .*\. 선택 칸은 fill 이 아니라 el\.select_option 으로 고름 \| 바뀐 것: 없음/);
  assert.match(out, /\[판정 안 함\] 입력 1 창고 — .*입력 1 값: 대전/);
  assert.match(out, /\[판정 안 함\] 입력 2 수량 — .*입력 2 값: 2/);
});

test("harness.py: 확인 창, 새 창, 내려받기를 적고, 꺼진 단추, 깨진 그림, 불러오지 못한 iframe 을 까닭과 함께 남긴다", async (t) => {
  if (!needPython(t, python)) return;
  const { code, out } = await run("/odd", acts(["버튼", "꺼짐"], ["버튼", "물음"], ["버튼", "물음", ", accept=True"], ["링크", "새 창"], ["링크", "파일"]));
  assert.match(out, /\[확인하지 못함\] 버튼 1 꺼짐 — 꺼져 있음\. 하지 못함/);
  assert.match(out, /버튼 2 물음 — .*그만둠.*대화창 confirm '정말\?' 취소함/);
  assert.match(out, /버튼 2 물음 — .*지움.*대화창 confirm '정말\?' 받아들임/);
  assert.match(out, /\[판정 안 함\] 링크 1 새 창 — .*새 창이 열림, GET \S+\/ok 200/);
  assert.match(out, /\[판정 안 함\] 링크 2 파일 — .*내려받기 표\.csv/);
  assert.match(out, /\[실패\] 그림 1 깨진 그림 — 그림을 불러오지 못함/);
  assert.match(out, /\[판정 안 함\] 화면 1 .* — 목록을 뽑지 못함/);
  assert.equal(code, 1, out);
});

/** 하니스의 함수를 playwright 없이 부른 결과(JSON). */
function call(code) {
  const r = spawnSync(plain.bin, ["-B", "-c", `import sys, json\nsys.path.insert(0, ${JSON.stringify(dirname(HARNESS))})\nfrom harness import *\nprint(json.dumps(${code}))`], { encoding: "utf8", windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf-8" }, timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

/**
 * 사건을 적은 순서대로 넣고 report 처럼 센 뒤에 남은 콘솔 오류의 상태 코드. FIRST 는 /session 401 하나다.
 * ["ask", 요청 이름, 주소], ["answer", 요청 이름, 상태], ["say", 주소, 상태](콘솔 줄), ["press"](바로 앞까지 나온 요청이 누르기 앞의 것), ["done"]
 */
const leftover = (...steps) => call(`(lambda asked, steps: [FIRST.append(("/session", 401)), [dict(
  ask=lambda name, url: (asked.update({name: type("R", (), dict(url="http://h" + url, method="GET", is_navigation_request=lambda r: False))()}), on_request(asked[name])),
  answer=lambda name, status: on_answer(asked[name], lambda old: status),
  say=lambda url, status: console.append(("error", f"Failed to load resource: the server responded with a status of {status} () (http://h{url})")),
  press=lambda: phase.update(acting=True, idle=list(sent)), done=lambda: phase.update(acting=False),
)[do](*rest) for do, *rest in steps], excuse(), excuse(), [int(t.split("status of ")[1][:3]) for kind, t in console if kind == "error"]][-1])({}, ${JSON.stringify(steps)})`);

test("SKILL.md 의 견주는 내려받기는 화면의 결함으로 취소된 것을 점검 환경의 막힘과 가른다", async (t) => {
  if (!needPython(t, python)) return;
  const control = readFileSync(join(dirname(HARNESS), "SKILL.md"), "utf8").match(/set_content\('<a download[^\n]*?<\/a>'\)/)[0];
  const { out } = await run("/revoked", `with page.expect_download(timeout=9000) as mine: page.click("button")
    print("화면의 것", mine.value.suggested_filename, mine.value.failure())
    blank = page.context.new_page()
    blank.${control}
    with blank.expect_download(timeout=9000) as other: blank.click("a")
    print("견주는 것", other.value.suggested_filename, other.value.failure())`);
  assert.match(out, /^화면의 것 표\.csv canceled$[^]*^견주는 것 t\.bin None$/m, out);
});

test("harness.py: 답보다 먼저 온 콘솔 줄은, 그 줄을 냈을 수 있는 요청이 모두 예상한 것일 때만 뺀다", (t) => {
  if (!needPython(t, plain)) return;
  const idle = [["ask", "a", "/session"], ["answer", "a", 401], ["say", "/session", 401]], ask = ["ask", "b", "/session"], say = ["say", "/session", 401];
  assert.deepEqual(leftover(ask, say), [], "동작 밖의 요청");
  assert.deepEqual(leftover(ask, ["answer", "b", "끊김"], say), [], "브라우저를 닫아 끊긴 것");
  assert.deepEqual(leftover(...idle, ["press"], ask, ["done"], say), [], "동작 중에 되풀이된 요청");
  assert.deepEqual(leftover(ask, say, say), [401], "한 요청은 한 줄만 뺀다");
  assert.deepEqual(leftover(...idle, say), [401], "답을 기다리는 요청이 없음");
  assert.deepEqual(leftover(ask, ["say", "/session", 403]), [403], "다른 상태 코드");
  assert.deepEqual(leftover(["ask", "b", "/me"], ["say", "/me", 401]), [401], "적지 않은 주소");
  assert.deepEqual(leftover(["press"], ask, ["done"], say), [401], "동작이 새로 만든 실패");
  assert.deepEqual(leftover(["press"], ask, ["done"], ["ask", "c", "/session"], say), [401], "동작이 만든 것일 수도 있는 줄");
  assert.deepEqual(leftover(["press"], ask, ["done"], ["answer", "b", 401], ["ask", "c", "/session"], say), [401], "이미 답한 요청의 줄");
  assert.deepEqual(leftover(["ask", "a", "/session"], ["answer", "a", 200], ["press"], ask, ["done"], ["answer", "b", 401], say), [401], "누르기 앞에는 성공하던 요청");
});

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

/** 요소 하나를 뽑은 꼴. uid 가 요소의 정체다. */
const el = (uid, name, id = "") => `dict(uid="${uid}", frame=0, kind="버튼", id="${id}", name="${name}", face="${name}", to="", visible=True, disabled=False)`;
/** first 를 뽑고 앞의 touch 개를 손댄 뒤, 뒤의 [after, 뽑은 것] 을 차례로 넣는다. [마지막에 새로 나온 것, 모든 uid] */
const merged = (first, touch, ...then) => call(`(lambda items: [merge([${first}], items), [i.update(touched=True) for i in items[:${touch}]], [[title(i) for i in merge(raw, items, after)] for after, raw in [${then.map(([after, raw]) => `("${after}", [${raw}])`)}]][-1], [i["uid"] for i in items]][2:])([])`);

test("harness.py: 항목은 이름이 아니라 요소로 가르고, 동작 뒤에는 잇지 않는다", (t) => {
  if (!needPython(t, plain)) return;
  const two = `${el("a", "지우기")}, ${el("b", "지우기")}`, next = `${el("c", "지우기")}, ${el("d", "지우기")}`;
  assert.deepEqual(merged(two, 1, ["act", two]), [[], ["a", "b"]]);
  assert.deepEqual(merged(two, 1, ["act", `${el("b", "지우기")}, ${el("c", "지우기")}`]), [["버튼 3 지우기"], ["a", "b", "c"]], "누른 것이 사라지고 같은 이름이 생김");
  assert.deepEqual(merged(two, 0, ["act", next]), [["버튼 3 지우기", "버튼 4 지우기"], ["a", "b", "c", "d"]], "동작 뒤에 나타난 것은 손대지 않은 것과도 잇지 않음");
  assert.deepEqual(merged(two, 0, ["act", ""], ["", next]), [["버튼 3 지우기", "버튼 4 지우기"], ["a", "b", "c", "d"]], "동작으로 사라진 뒤 늦게 나타난 것");
  assert.deepEqual(merged(two, 0, ["", next]), [[], ["c", "d"]], "동작 밖에서 저절로 다시 그려진 것은 같은 항목");
  assert.deepEqual(merged(two, 2, ["back", `${next}, ${el("e", "지우기")}`]), [["버튼 3 지우기"], ["c", "d", "e"]], "원래 주소로 돌아옴");
  for (const after of ["", "act", "back"]) assert.deepEqual(merged(el("a", "저장", "do"), 1, [after, el("a", "전체 삭제", "do")]), [["버튼 2 전체 삭제"], ["a", "a"]], "같은 요소의 이름이 바뀜");
});

test("harness.py: 저절로 바뀐 것만 이름에서 빼고 견준다", (t) => {
  if (!needPython(t, plain)) return;
  // 앞의 목록들을 저절로 바뀐 것으로 본 뒤, first 가 second 와 같은 항목인지
  const kept = (seen, first, second) => call(`[[(observe([x]), remember([x])) for x in [${seen}]], same(${first}) == same(${second})][1]`);
  assert.equal(kept(`${el("a", "값 1")}, ${el("a", "값 1,234.5")}`, el("a", "값 1"), el("a", "값 77")), true);
  assert.equal(kept(`${el("a", "값 1")}, ${el("a", "값 2")}`, el("a", "저장 1"), el("a", "전체 삭제 2")), false, "숫자 말고 글이 바뀜");
  assert.equal(kept(`${el("a", "불러오는 중")}, ${el("a", "저장")}`, el("a", "저장"), el("a", "전체 삭제")), false, "처음 그리면서 한 번 바뀐 것");
  const weather = `${el("a", "맑음")}, ${el("a", "흐림")}, ${el("a", "비")}`;
  assert.equal(kept(weather, el("a", "비"), el("a", "맑음")), true, "저절로 나왔던 이름");
  assert.equal(kept(weather, el("a", "비"), el("a", "눈")), false, "글이 자꾸 바뀌었어도 처음 보는 이름");
  // 동작을 한 뒤 저절로 "눈" 이 됐을 때: 누르기 바로 앞에 움직이던 것만 같은 항목
  const later = (still) => call(`[[(observe([x], True), remember([x])) for x in [${weather}${still ? `, ${el("a", "비")}` : ""}]], pressed.add("a"), observe([${el("a", "눈")}]), same(${el("a", "비")}) == same(${el("a", "눈")})][3]`);
  assert.deepEqual([later(false), later(true)], [true, false]);
  const cycle = ["d:1", "d:2", "d:3"].map((uid) => `[${el(uid, "저장")}]`);
  const again = (n) => call(`(lambda items: [[(observe(raw), remember(raw), merge(raw, items), [i.update(touched=True) for i in items]) for raw in [${cycle.slice(0, n)}]], len(items)][1])([])`);
  assert.deepEqual([again(1), again(2), again(3)], [1, 2, 2], "한 번 다시 그려진 것은 잇지 않고, 되풀이되면 잇는다");
});

test("harness.py: pick 은 똑같은 이름, 하나뿐인 부분 일치 순서로 고르고 겹치면 nth 를 요구한다", (t) => {
  if (!needPython(t, plain)) return;
  const items = '[dict(kind="버튼", no=n + 1, name=x) for n, x in enumerate(["주문 취소", "주문", "주문 내역", "닫기", "닫기"])]';
  const got = (args) => call(`(lambda items: [pick(items, "버튼", ${args})["no"]])(${items})`)[0];
  assert.deepEqual([got('"주문"'), got('"내역"'), got('"닫기", 1')], [2, 3, 5]);
  for (const args of ['"주"', '"닫기"', '"없음"']) assert.throws(() => got(args), /하나로 정해지지 않음/);
});

test("harness.py: mark 는 까닭 칸의 \"없음\" 류를 까닭으로 받지 않는다", (t) => {
  if (!needPython(t, plain)) return;
  const mark = (why) => call(`mark(dict(kind="버튼", no=1, name="저장", status=TODO, why=""), SKIPPED, ${JSON.stringify(why)})`);
  for (const why of ["", "없음", "해당 없음", "-", "none", "N/A", "없음."]) assert.throws(() => mark(why), /판정이나 까닭이 없음/, why);
  assert.equal(call(`bool(NOTHING.match("시험용 자료가 없음"))`), false);
});

test("harness.py: 확인함이 아닌 항목이 있거나 목록이 비거나 한도를 넘으면 verdict 는 통과가 아니다", (t) => {
  if (!needPython(t, plain)) return;
  const codes = (pass, states, late = "False") => call(`verdict([{"pass": ${pass}}], [dict(status=s) for s in [${states}]], ${late})[0]`);
  assert.deepEqual([codes("True", "DONE, DONE"), codes("True", ""), codes("True", "DONE, TODO"), codes("True", "DONE, UNKNOWN"), codes("True", "DONE, SKIPPED"), codes("True", "DONE", "True"), codes("True", "FAILED, TODO"), codes("False", "DONE")], [0, 2, 2, 2, 2, 2, 1, 1]);
  assert.deepEqual(call('[text_change([["가"], [], ["x"]], a) for a in ([["가"], [], ["x"]], [["가"], [], ["y"]], [["나"], [], ["y"]])]'),
    ["", "글은 그대로이고 DOM 만 바뀜", "사라진 글 ['가'], 생긴 글 ['나']"]);
  assert.deepEqual(call('[broken(dict(line=x, status=s)) for x, s in (("GET /a", 404), ("GET /a", 200), ("GET /a", "끊김"), ("GET /a", "실패 net"), ("GET /favicon.ico", 404), ("GET /a", ""))]'), [true, false, false, true, false, false]);
});
