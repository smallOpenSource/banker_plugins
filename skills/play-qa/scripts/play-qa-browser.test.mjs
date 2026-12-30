// 실제 브라우저로 끝까지 보는 시험: 멀쩡한 게임, 결함 셋이 있는 게임(저절로 떨어지는 것이 판마다 다름), 폴더로 준 DOM 게임
// 이 PC 가 붐벼도 맞도록 시간에 기대는 단언은 하지 않음
import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { OPEN_SIDE } from "./lens.mjs";
import { readPlan } from "./plan.mjs";
import { browserPath, openBrowser, perform } from "./player.mjs";
import { outcome } from "./report.mjs";
import { lookId, readState } from "./work.mjs";

const script = join(dirname(fileURLToPath(import.meta.url)), "play-qa.mjs"), tmp = mkdtempSync(join(tmpdir(), "play-qa-browser-"));
const NONE = !browserPath() && "Chrome, Edge, Chromium 이 없음";

// 배가 떨어지는 상자를 받는 게임. bugs: tap(누르기로 시작 안 됨), left(왼쪽 키 무시), score(받아도 숫자 그대로). turn: 그 게임을 연 차례. 저절로 떨어지는 것의 자리를 무작위 대신 이것으로 정해, 어느 판에서도 재는 결과가 같음
// random: 연 차례마다 셋으로 나눈 구역 하나에만 떨어짐. 이어진 다섯 판이 우연히 같은 자리를 바꾸지 못함
// rain: 별이 배의 높이를 지나 바닥까지 떨어짐. 한 판은 왼쪽 반, 다음 판은 오른쪽 반이라 판마다 다르고, 이어진 두 판이면 배가 갈 자리를 모두 덮음
const boat = ({ bugs = [], random = false, rain = false }, turn = 0) => `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#fff}canvas{display:block;margin:40px auto;touch-action:none}</style><canvas id="c" width="500" height="600"></canvas><script>
const c = document.getElementById("c"), g = c.getContext("2d"), held = {}, start = () => { on = true; };
const stars = (i, y) => (i % 2 ? [85, 245] : [5, 165]).map((at) => ({ x: ${turn % 2 ? "500 - at" : "at"}, y, dust: true }));
let on = false, x = 250, n = 0, count = 0, boxes = ${rain ? "Array.from({ length: 14 }, (_, i) => stars(i, 60 + i * 40)).flat()" : "[]"}, lit = 0;
c.onpointerdown = () => { ${bugs.includes("tap") ? "" : "start();"} };
onkeydown = (e) => { if (e.code === "Enter") start(); held[e.code] = true; };
onkeyup = (e) => { held[e.code] = false; };
setInterval(() => {
  if (!on) return;
  n++;
  ${bugs.includes("left") ? "" : "if (held.ArrowLeft) x = Math.max(40, x - 5);"}
  if (held.ArrowRight) x = Math.min(460, x + 5);
  if (n % 90 === 1) boxes.push({ x: 250, y: 60 });
  ${rain ? "if (n % 10 === 0) boxes.push(...stars(n / 10, 60));" : ""}
  ${random ? `if (n % 25 === 1) boxes.push({ x: ${60 + (turn % 3) * 127} + Math.random() * 127, y: 60, dust: true });` : ""}
  for (const b of boxes) b.y += 4;
  boxes = boxes.filter((b) => { if (!b.dust && b.y > 520 && Math.abs(b.x - x) < 50) { lit = 20; ${bugs.includes("score") ? "" : "count++;"} return false; } return b.y < (b.dust ? ${rain ? 620 : 480} : 620); });
  if (lit) lit--;
}, 16);
(function draw() {
  g.fillStyle = "#e8f4ee"; g.fillRect(0, 0, 500, 600); g.fillStyle = "#123"; g.font = "bold 26px sans-serif";
  if (!on) { g.fillText("BOX BOAT", 180, 200); g.fillText("Tap or press Enter to start", 80, 300); g.fillText("Arrow keys to move", 130, 350); }
  else {
    g.fillText("SCORE " + count, 20, 36);
    for (const b of boxes) { g.fillStyle = b.dust ? "#9ab" : "#b5651d"; g.fillRect(b.x - 9, b.y - 9, 18, 18); }
    g.fillStyle = lit ? "#e33" : "#247"; g.fillRect(x - 45, 530, 90, 24);
  }
  requestAnimationFrame(draw);
})();
</script>`;
// 누르면 시작하고, 단추를 누를 때마다 말이 한 칸 가는 DOM 게임. 저절로 움직이는 것은 없음
const board = `<!doctype html><meta charset="utf-8"><style>body{margin:0;font:28px sans-serif}#go,#step{position:absolute;left:260px;top:600px;width:200px;height:90px}#step{top:900px}#pawn{position:absolute;top:300px;left:60px;width:60px;height:60px;background:#c33}</style>
<button id="go">Start</button><script>
go.onclick = () => { document.body.innerHTML = '<div id="pawn"></div><button id="step">Step</button>'; let at = 60; step.onclick = () => { at += 90; pawn.style.left = at + "px"; }; };
</script>`;

// 화면을 가득 채운 판에서 Enter 를 누르면 작은 글만 사라지고, 오른쪽 키는 칸을 옮기고, 왼쪽 키를 누르면 끝없이 도는 게임
const stuck = `<!doctype html><meta charset="utf-8"><style>body{margin:0;overflow:hidden}</style><canvas id="c" width="1280" height="800"></canvas><script>
const g = document.getElementById("c").getContext("2d"); let on = false, at = 600;
function draw() {
  for (let y = 0; y < 800; y += 40) for (let x = 0; x < 1280; x += 40) { g.fillStyle = (x + y) % 80 ? "#354" : "#687"; g.fillRect(x, y, 40, 40); }
  g.fillStyle = "#fff"; g.font = "20px sans-serif"; if (!on) g.fillText("Press Enter", 580, 380); g.fillStyle = "#d22"; g.fillRect(at, 700, 60, 60);
}
onkeydown = (e) => { if (e.code === "Enter") on = true; if (on && e.code === "ArrowRight") at += 40; if (on && e.code === "ArrowLeft") for (;;); draw(); };
draw();
</script>`;

// 화면보다 4 화소 긴 페이지. Space 는 페이지를 밀기만 하고 Enter 가 시작함. 아래쪽 키는 상자를 옮기며 페이지도 밂
const tall = `<!doctype html><meta charset="utf-8"><style>body{margin:0;height:804px;background:repeating-linear-gradient(#354 0 8px,#cdb 8px 16px)}#a,#b{position:absolute;left:400px;top:200px;width:300px;height:200px;background:#fff}#b{display:none;top:300px;width:80px;height:80px;background:#d22}</style><div id="a">Press Space or Enter to start</div><div id="b"></div><script>
let y = 300; onkeydown = (e) => { if (e.code === "Enter") { a.style.display = "none"; b.style.display = "block"; } if (e.code === "ArrowDown" && !e.repeat) b.style.top = (y += 100) + "px"; };
</script>`;

// 별을 받침으로 받는 게임. 받아도 점수는 0 그대로(결함). 캔버스 밖에서 시작한 끌기는 듣지 않고(실제 휴대폰도 같음), 캔버스 위에 다른 곳으로 가는 링크가 있음
const star = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:#0d1322;display:grid;place-items:center}canvas{touch-action:none}a{position:fixed;left:200px;top:20px;font:40px sans-serif;color:#fff}</style><a href="/away">More</a><canvas id="c" width="360" height="640"></canvas><script>
const c = document.getElementById("c"), g = c.getContext("2d"); let on = false, x = 180, y = -10, lit = 0, down = false;
c.onpointerdown = (e) => { if (!on) on = true; else { down = true; go(e); } };
c.onpointermove = (e) => { if (down) go(e); }; onpointerup = onpointercancel = () => { down = false; };
function go(e) { x = Math.max(36, Math.min(324, e.clientX - c.getBoundingClientRect().left)); }
setInterval(() => { if (!on) return; y += 4; if (lit) lit--; if (y > 556 && y < 580 && Math.abs(270 - x) < 46) { lit = 14; y = -10; } if (y > 660) y = -10; }, 16);
(function draw() {
  g.fillStyle = "#16203a"; g.fillRect(0, 0, 360, 640); g.fillStyle = "#e8ecf6"; g.font = "bold 24px sans-serif";
  if (!on) g.fillText("Tap to start", 110, 300);
  else { g.fillText("SCORE 0", 16, 36); g.fillStyle = "#ffd75e"; g.fillRect(260, y - 10, 20, 20); g.fillStyle = lit ? "#9ff0c0" : "#5aa9ff"; g.fillRect(x - 36, 570, 72, 18); }
  requestAnimationFrame(draw);
})();
</script>`;

// 상자가 좌우로 달리며 길에 놓인 동전을 줍는 게임. bad: 주워도 숫자 그대로. far: 동전이 상자가 가지 못하는 위쪽에만 있음
const coins = ({ bad = false, far = false }) => `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#fff}canvas{display:block;margin:40px auto}</style><canvas id="c" width="600" height="500"></canvas><script>
const g = document.getElementById("c").getContext("2d"), held = {}; let on = false, x = 300, n = 0, coins = [60, 180, 420, 540].map((at) => ({ at, back: 0 }));
onkeydown = (e) => { if (e.code === "Enter") on = true; held[e.code] = true; }; onkeyup = (e) => { held[e.code] = false; };
setInterval(() => { if (!on) return; x = Math.max(25, Math.min(575, x + (held.ArrowRight ? 6 : 0) - (held.ArrowLeft ? 6 : 0))); for (const c of coins) { if (c.back) c.back--; else if (${!far} && Math.abs(c.at - x) < 30) { c.back = 90; ${bad ? "" : "n += 10;"} } } }, 16);
(function draw() {
  g.fillStyle = "#e8f4ee"; g.fillRect(0, 0, 600, 500); g.fillStyle = "#123"; g.font = "bold 26px sans-serif";
  if (!on) { g.fillText("Press Enter to start", 160, 200); g.fillText("Left and right arrow keys to run", 90, 250); g.fillText("Each coin is worth 10 points", 110, 300); }
  else { g.fillText("SCORE " + n, 20, 36); g.fillStyle = "#c90"; for (const c of coins) if (!c.back) g.fillRect(c.at - 10, ${far ? 120 : 400}, 20, 20); g.fillStyle = "#247"; g.fillRect(x - 20, 390, 40, 40); }
  requestAnimationFrame(draw);
})();
</script>`;

// 열매를 바구니로 받는 게임. 가만히 있어도 셋 가운데 둘은 받고, 셋째 열매는 점수 글자 바로 오른쪽 아래를 지나 떨어짐. bad: 받아도 숫자 그대로
const fruit = ({ bad = false }) => `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:#1d1408;display:grid;place-items:center}</style><canvas id="c" width="420" height="700"></canvas><script>
const c = document.getElementById("c"), g = c.getContext("2d"), fruits = []; let on = false, x = 210, n = 0, tick = 0, lit = 0;
c.onpointerdown = (e) => { if (!on) on = true; else x = e.offsetX; }; c.onpointermove = (e) => { if (on && e.buttons) x = e.offsetX; };
setInterval(() => { if (!on) return; if (tick++ % 60 === 0) fruits.push({ x: [210, 210, 95][Math.floor(tick / 60) % 3], y: 0 }); if (lit) lit--; for (const f of [...fruits]) { f.y += 5; const got = f.y > 600 && f.y < 625 && Math.abs(f.x - x) < 50; if (got) { lit = 12; ${bad ? "" : "n++;"} } if (got || f.y > 700) fruits.splice(fruits.indexOf(f), 1); } }, 16);
(function draw() {
  g.fillStyle = "#33240f"; g.fillRect(0, 0, 420, 700); g.fillStyle = "#fff4dd"; g.font = "bold 24px sans-serif";
  if (!on) g.fillText("Tap to start", 140, 340);
  else { g.fillText("Fruit " + n, 16, 36); g.fillStyle = "#ff5a4e"; for (const f of fruits) { g.beginPath(); g.arc(f.x, f.y, 12, 0, 7); g.fill(); } g.fillStyle = lit ? "#ffe27a" : "#b07a3c"; g.fillRect(x - 40, 620, 80, 22); }
  requestAnimationFrame(draw);
})();
</script>`;

// 한자리에서 깜박이는 별 옆에서 받침이 좌우로 가는 게임(떨어지는 별은 느린 PC 에서 판마다 다르게 찍혀 가려진 줄이 됨). 왼쪽 키를 누르는 동안 한 번에 left 화소씩 감. 0 은 듣지 않음(결함), 아주 작으면 받침 가장자리의 색만 옅게 달라짐
const paddle = (left) => `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:#0d1322;display:grid;place-items:center}</style><canvas id="c" width="450" height="800"></canvas><script>
const g = document.getElementById("c").getContext("2d"), held = {}; let on = false, x = 180, tick = 0;
onkeydown = (e) => { if (e.code === "Space") on = true; if (!held[e.code] && e.code === "ArrowLeft") x -= ${left}; held[e.code] = true; }; onkeyup = (e) => { held[e.code] = false; };
setInterval(() => { if (!on) return; tick++; if (held.ArrowRight) x = Math.min(350, x + 3); }, 16);
(function draw() {
  g.fillStyle = "#16203a"; g.fillRect(0, 0, 450, 800); g.fillStyle = "#e8ecf6"; g.font = "bold 24px sans-serif";
  if (!on) g.fillText("Press Space to start", 90, 300); else { g.fillText("SCORE 0", 16, 36); g.fillStyle = tick % 24 < 12 ? "#ffd75e" : "#5a4a1e"; g.fillRect(400, 300, 20, 20); g.fillStyle = "#5aa9ff"; g.fillRect(x, 700, 96, 24); }
  requestAnimationFrame(draw);
})();
</script>`;

// 화면보다 긴 페이지에 놓인 게임. 캔버스 밖을 끌면 페이지만 밀리고, 안을 끌면 상자가 따라옴
const long = `<!doctype html><meta charset="utf-8"><style>body{margin:0;height:1700px;background:#0d1322}canvas{touch-action:none;position:absolute;left:180px;top:320px}</style><canvas id="c" width="360" height="640"></canvas><script>
const c = document.getElementById("c"), g = c.getContext("2d"); let on = false, y = 300, down = false;
c.onpointerdown = (e) => { if (!on) on = true; else { down = true; y = e.offsetY; } }; c.onpointermove = (e) => { if (down) y = e.offsetY; }; onpointerup = () => { down = false; };
(function draw() { g.fillStyle = "#16203a"; g.fillRect(0, 0, 360, 640); g.fillStyle = "#e8ecf6"; g.font = "bold 24px sans-serif"; if (!on) g.fillText("Tap to start", 110, 300); else g.fillRect(140, Math.max(0, Math.min(580, y - 30)), 80, 60); requestAnimationFrame(draw); })();
</script>`;

// 화면을 가득 채운 검은 바탕의 게임. 왼쪽 반을 탭하면 배가 왼쪽으로 가고, 오른쪽 반은 듣지 않음(결함). 그려진 것은 왼쪽과 가운데에만 있음
const half = `<!doctype html><meta charset="utf-8"><style>body{margin:0;overflow:hidden}canvas{display:block;touch-action:none}</style><canvas id="c" width="720" height="1280"></canvas><script>
const c = document.getElementById("c"), g = c.getContext("2d"); let on = false, x = 320;
c.onpointerdown = (e) => { if (!on) on = true; else if (e.offsetX < 360) x = Math.max(20, x - 60); };
(function draw() { g.fillStyle = "#000"; g.fillRect(0, 0, 720, 1280); g.fillStyle = "#fff"; g.font = "bold 28px sans-serif"; if (!on) g.fillText("Tap to start", 60, 640); else { g.fillText("SCORE 0", 20, 50); g.fillRect(x, 1100, 80, 40); } requestAnimationFrame(draw); })();
</script>`;

// 끌기를 듣지 않는, 움직이는 것이 없는 게임. style: html 에 직접 적는 것(스크립트가 넣는 규칙을 이김)
const still = (style = "") => `<!doctype html><html style="${style}"><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:#0d1322;display:grid;place-items:center}</style><canvas id="c" width="360" height="640"></canvas><script>const g = document.getElementById("c").getContext("2d"); g.fillStyle = "#e8ecf6"; g.fillRect(16, 16, 120, 24);</script>`;

// 시작하고 7초 뒤에 떨어지던 것이 가만히 있는 배에 닿으면 끝없이 도는 게임
const crash = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#fff}</style><canvas id="c" width="600" height="700"></canvas><script>
const g = document.getElementById("c").getContext("2d"); let began = 0; onkeydown = (e) => { if (e.code === "Enter" && !began) began = performance.now(); };
(function draw() {
  const t = began ? (performance.now() - began) / 7000 : 0; g.fillStyle = "#e8f4ee"; g.fillRect(0, 0, 600, 700); g.fillStyle = "#123"; g.font = "bold 26px sans-serif";
  if (!began) g.fillText("Press Enter to start", 160, 300); else { g.fillText("SCORE 0", 20, 36); g.fillRect(250, 620, 100, 30); g.fillRect(290, 60 + t * 540, 20, 20); }
  if (t >= 1) for (;;);
  requestAnimationFrame(draw);
})();
</script>`;

const run = (...args) => new Promise((done) => {
  const p = spawn(process.execPath, [script, ...args]), out = [];
  for (const s of [p.stdout, p.stderr]) s.on("data", (d) => out.push(d));
  p.on("close", (code) => done({ code, text: Buffer.concat(out).toString("utf8") }));
});
/** JPEG 의 너비와 높이 */
function sizeOf(file) {
  const b = readFileSync(file);
  for (let i = 2; i < b.length; i += 2 + b.readUInt16BE(i + 2)) if (b[i + 1] >= 0xc0 && b[i + 1] <= 0xc3) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
  throw new Error("JPEG 가 아님: " + file);
}
async function play(name, target, device, plan) {
  const dir = join(tmp, name), opened = await run("open", target, "--device", device, "--because", device === "pc" ? "PC 게임이야" : "휴대폰 게임이야", "--out", dir);
  assert.equal(opened.code, 0, opened.text);
  writeFileSync(join(dir, "plan.json"), JSON.stringify(plan));
  let last, again = false;
  for (let i = 0; i < 8; i++) {
    last = await run("run", dir, "--limit", "240");
    if (/남은 일이 있음/.test(last.text)) continue;
    if (last.code || again || !/잰 것: 끝내지 못함/.test(last.text)) break;
    again = true; // 붐비는 PC 에서 오류로 끝난 줄. 스크립트의 안내대로 run 을 한 번 더 부르면 그 줄만 다시 잼
    console.log(name + ' 를 한 번 더 잼: ' + last.text.split("\n").filter((l) => /잰 것: 끝내지 못함/.test(l)).join(" / "));
  }
  assert.equal(last.code, 0, last.text);
  for (const f of readdirSync(dir).filter((v) => v.endsWith(".jpg"))) assert.ok(Math.max(...sizeOf(join(dir, f))) <= OPEN_SIDE, `${f}: ${sizeOf(join(dir, f))}`);
  const read = readPlan(join(dir, "plan.json")), state = readState(dir);
  return { dir, plan: read, log: last.text, outs: Object.fromEntries(read.rows.map((r) => [r.n, outcome(r, read, state)])) };
}
/** 줄마다 판정을 적고 보고 글을 받음 */
async function reported(got, verdicts) {
  for (const r of got.plan.rows) Object.assign(r, { code: got.outs[r.n].code, before: "앞 0", after: "뒤 0", ...verdicts[r.n] });
  writeFileSync(join(got.dir, "plan.json"), JSON.stringify(got.plan));
  return run("report", got.dir);
}
const ROWS = [
  { n: 1, device: "pc", kind: "start", guide: 1, do: { tap: [640, 340] }, expect: "시작됨" },
  { n: 2, device: "pc", kind: "start", guide: 1, do: { key: "Enter", ms: 250 }, expect: "시작됨" },
  { n: 3, device: "pc", kind: "move", guide: 2, do: { key: "ArrowLeft", ms: 700 }, expect: "배가 왼쪽으로 감" },
  { n: 4, device: "pc", kind: "score", do: { wait: true }, at: [405, 48, 170, 40], secs: 10, expect: "상자를 받으면 점수가 오름" },
];
const PLAN = { guide: ["Tap or press Enter to start", "Arrow keys to move"], skip: [{ guide: 2, why: "이 시험은 왼쪽 키만 봄" }], rows: ROWS };

describe("실제 브라우저", { skip: NONE, concurrency: true }, () => {
  let server, base;
  const turns = {};
  before(async () => {
    const pages = { "/good": boat({}), "/bad": (turn) => boat({ bugs: ["tap", "left", "score"], random: true }, turn), "/rain": (turn) => boat({ rain: true }, turn), "/rain-bad": (turn) => boat({ rain: true, bugs: ["left"] }, turn), "/stuck": stuck, "/tall": tall, "/star": star, "/paddle-bad": paddle(0), "/paddle-faint": paddle(0.05), "/fruit": fruit({}), "/fruit-bad": fruit({ bad: true }), "/coin": coins({}), "/coin-bad": coins({ bad: true }), "/coin-far": coins({ far: true }), "/long": long, "/half": half, "/pull": still(), "/pull-auto": still("overscroll-behavior:auto !important"), "/pull-frame": '<!doctype html><style>html,body{margin:0;height:2600px}iframe{border:0;display:block;width:720px;height:1280px}</style><iframe src="/pull"></iframe>', "/crash": crash, "/away": "<!doctype html><title>away</title><h1>Other page</h1>" };
    server = createServer((q, s) => {
      const page = pages[q.url], turn = turns[q.url] = (turns[q.url] ?? -1) + 1;
      s.writeHead(page ? 200 : 404, { "content-type": "text/html; charset=utf-8" }).end(typeof page === "function" ? page(turn) : page || "");
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => { server.close(); rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

  test("멀쩡한 게임: 네 줄이 모두 바뀌고 왼쪽으로 간 것을 재며, 결함 0건으로 보고함", { timeout: 1_500_000 }, async () => {
    const got = await play("good", `${base}/good`, "pc", PLAN);
    for (const n of [1, 2, 3, 4]) assert.equal(got.outs[n].changed, true, `${n}번 줄\n${got.log}`);
    assert.match(got.log, /옮겨 간 쪽: 왼쪽 \d+ 화소 \/ 왼쪽/);
    const wrong = await reported(got, { 1: { verdict: "결함" }, 2: { verdict: "됨", code: "0" }, 3: { verdict: "됨" }, 4: { verdict: "됨" } });
    assert.equal(wrong.code, 1);
    assert.match(wrong.text, /1번 줄: [^\n]*because[^]*2번 줄: code 가/);
    const ok = await reported(got, { 1: { verdict: "됨" }, 2: { verdict: "됨", code: got.outs[2].code }, 3: { verdict: "됨" }, 4: { verdict: "됨" } });
    assert.equal(ok.code, 0, ok.text);
    assert.match(ok.text, /\[보낼 글\][^]*보지 않은 기기: 휴대폰[^]*실제 결함: 0건[^]*\[보낼 글 끝\]\n\[지금 할 일\] [^\n]*아무 글도 쓰지 않음\s*$/);
    assert.equal(got.outs[4].sheets.length, 1, "점수 줄에서 꼭 열 그림은 한 장");
    assert.match(wrong.text, /^\[다음 차례\] 아직 답을 내지 않음/);
  });

  test("결함 셋: 상자가 판마다 다른 자리에 떨어져도 세 줄이 그대로임을 재고, 됨 을 돌려보내고, 결함 3건으로 보고함", { timeout: 1_500_000 }, async () => {
    const got = await play("bad", `${base}/bad`, "pc", PLAN);
    assert.deepEqual([1, 2, 3, 4].map((n) => got.outs[n].changed), [false, true, false, false], got.log);
    assert.ok(got.outs[4].ways[0].events.length, `받은 장을 찾음\n${got.log}`);
    const rows = { 1: { verdict: "결함" }, 2: { verdict: "됨" }, 3: { verdict: "됨" }, 4: { verdict: "됨" } }, wrong = await reported(got, rows);
    assert.match(wrong.text, /고칠 것 2건[^]*3번 줄: 조작 앞뒤가 그대로[^]*4번 줄: 점수 자리가 내내 그대로/);
    const ok = await reported(got, { ...rows, 3: { verdict: "결함", because: "두 판 모두 배가 가운데에 그대로 있음" }, 4: { verdict: "결함", frame: got.outs[4].ways[0].events[0].frame } });
    assert.equal(ok.code, 0, ok.text);
    assert.match(ok.text, /실제 결함: 3건[^]*되는 시작 방법: Enter 키[^]*시작: Enter 키/);
    assert.match(readFileSync(join(got.dir, "report.md"), "utf8"), /실제 결함: 3건/);
  });

  test("별이 배의 자리를 지나 바닥까지 떨어지는 게임: 움직인 배를 그대로로 재도, 그림에서 본 자리를 적으면 됨 으로 받아 결함 0건. 정말 움직이지 않으면 결함 1건", { timeout: 1_500_000 }, async () => {
    const seen = {};
    for (const name of ["rain", "rain-bad"]) {
      const got = seen[name] = await play(name, `${base}/${name}`, "pc", { guide: ["Press Enter to start", "Arrow keys to move"], skip: [...PLAN.skip, { guide: "score", why: "이 시험은 이동만 봄" }], rows: ROWS.slice(1, 3) });
      assert.deepEqual([got.outs[3].changed, got.outs[3].ways[0].j.random], [false, true], got.log);
      assert.match(got.log, /3번 줄[^\n]*\n[^\n]*저절로 움직이는 것이 가렸을 수 있음/);
      for (const verdict of ["됨", "결함"]) assert.match((await reported(got, { 2: { verdict: "됨" }, 3: { verdict } })).text, /고칠 것 1건[^]*3번 줄: [^\n]*가렸을 수 있음[^\n]*because/);
    }
    const ok = await reported(seen.rain, { 2: { verdict: "됨" }, 3: { verdict: "됨", because: "두 판 모두 배가 가운데에서 왼쪽으로 감" } }), bad = await reported(seen["rain-bad"], { 2: { verdict: "됨" }, 3: { verdict: "결함", because: "두 판 모두 배가 가운데에 그대로 있음" } });
    assert.match(ok.text, /실제 결함: 0건/);
    assert.match(bad.text, /실제 결함: 1건/);
  });

  test("시작할 때 조금만 바뀌는 게임에도 들어가고, 조작 뒤 게임이 멈추면 결함으로 보고함", { timeout: 1_500_000 }, async () => {
    const key = (n, kind, code, ms) => ({ n, device: "pc", kind, guide: n, do: { key: code, ms }, expect: "바뀜" });
    const got = await play("stuck", `${base}/stuck`, "pc", { guide: ["Press Enter to start", "Right arrow key", "Left arrow key"], skip: [{ guide: "score", why: "점수가 없는 게임" }], rows: [key(1, "start", "Enter", 250), key(2, "move", "ArrowRight", 300), key(3, "move", "ArrowLeft", 300)] });
    assert.equal(got.outs[2].changed, true, got.log);
    assert.ok(got.outs[3].hung >= 2 && got.outs[3].sheets.length === 1, got.log);
    const ok = await reported(got, { 1: { verdict: "됨", because: "Press Enter 글이 사라짐" }, 2: { verdict: "됨" }, 3: { verdict: "결함" } });
    assert.equal(ok.code, 0, ok.text);
    assert.match(ok.text, /실제 결함: 1건[^]*왼쪽 키[^\n]* 뒤에 게임이 멈춤/);
  });

  test("페이지만 밀린 Space 는 됨 이 되지 않고 들어가는 방법도 아님. 밀리면서 게임도 답한 키는 바뀜으로 잼", { timeout: 1_500_000 }, async () => {
    const key = (n, kind, code) => ({ n, device: "pc", kind, guide: kind === "start" ? 1 : 2, do: { key: code, ms: 250 }, expect: "바뀜" });
    const got = await play("tall", `${base}/tall`, "pc", { guide: ["Press Space or Enter to start", "Down arrow key to dive"], skip: [{ guide: "score", why: "점수가 없는 게임" }], rows: [key(1, "start", "Space"), key(2, "start", "Enter"), key(3, "move", "ArrowDown")] });
    assert.deepEqual([1, 2, 3].map((n) => got.outs[n].changed), [null, true, true], got.log);
    assert.match(got.log, /1번 줄[^\n]*\n[^\n]*페이지가 4 화소 밀렸을 뿐/);
    assert.match(got.log, /들어간 방법: Enter 키/);
    const bad = await reported(got, { 1: { verdict: "됨" }, 2: { verdict: "됨" }, 3: { verdict: "됨" } });
    assert.match(bad.text, /고칠 것 1건[^]*1번 줄: 페이지가 밀렸을 뿐/);
    const ok = await reported(got, { 1: { verdict: "결함" }, 2: { verdict: "됨" }, 3: { verdict: "됨" } });
    assert.match(ok.text, /실제 결함: 1건/);
  });

  test("휴대폰에서 오른쪽으로 끌어도 게임을 떠나지 않음. 링크로 떠난 줄은 결함이 아니고, 별이 받침에 닿은 장을 짚어 점수 결함을 놓치지 않음", { timeout: 1_500_000 }, async () => {
    const line = (n, kind, act, more) => ({ n, device: "phone", kind, guide: n, do: act, expect: "바뀜", ...more });
    const got = await play("star", `${base}/star`, "phone", { guide: ["Tap to start", "Drag to move", "More", "별을 받으면 1점"], rows: [line(1, "start", { tap: [360, 640] }),
      line(2, "move", { drag: [[150, 900], [450, 900]] }), line(5, "move", { drag: [[360, 900], [500, 900]] }, { guide: 2 }), line(3, "move", { tap: [240, 45] }), line(4, "score", [{ drag: [[360, 900], [200, 900]] }, { drag: [[200, 900], [450, 900]] }], { at: [190, 325, 130, 45], secs: 12 })] });
    assert.deepEqual([got.outs[2].changed, got.outs[2].left], [false, ""], got.log);
    assert.match(got.log, /2번 줄[^\n]*\n[^\n]*그러나 끌기 [^\n]* 때는 바뀜/, "캔버스 안에서 끌면 된다고 알려 줌");
    assert.match(got.outs[3].left || "", /\/away$/, got.log);
    const [touch] = got.outs[4].main.events.filter((e) => e.touch && e.lit);
    assert.ok(got.outs[4].changed === false && touch, got.log);
    const rows = { 1: { verdict: "됨" }, 2: { verdict: "확인하지 못함", because: "캔버스 밖에서 끌어 게임에 닿지 않음" }, 3: { verdict: "결함" }, 4: { verdict: "확인하지 못함", because: `${touch.frame}번 장에 닿는 장면이 찍히지 않음` } }, wrong = await reported(got, rows);
    assert.match(wrong.text, /2번 줄: do 의 시작 자리가 게임 화면 밖[^]*3번 줄: 조작 뒤 게임의 주소를 떠나[^]*4번 줄: 잰 것은 결함을 가리킴[^]*"saw"/);
    assert.match(got.log, /5번 줄[^\n]*\n[^\n]*옮겨 간 쪽: 오른쪽/);
    got.plan.rows = got.plan.rows.filter((r) => r.n !== 2); // 게임 화면 안에서 끈 5번 줄이 대신함
    const ok = await reported(got, { ...rows, 5: { verdict: "됨" }, 3: { verdict: "확인하지 못함", because: "게임 밖의 다른 페이지로 가는 링크임" }, 4: { verdict: "결함", frame: touch.frame } });
    assert.equal(ok.code, 0, ok.text);
    assert.match(ok.text, /실제 결함: 1건[^]*점수나 목숨 숫자가 안내대로 바뀌지 않음/);
  });

  test("놀아 보기: 줍는 게임에서 숫자가 오르면 됨, 주워도 그대로면 결함, 끝내 줍지 못하면 몇 판을 놀았는지와 함께 확인하지 못함", { timeout: 1_500_000 }, async () => {
    const key = (n, kind, code, guide) => ({ n, device: "pc", kind, guide, do: { key: code, ms: 500 }, expect: "바뀜" });
    const rows = [key(1, "start", "Enter", 1), key(2, "move", "ArrowLeft", 2), key(3, "move", "ArrowRight", 2), { n: 4, device: "pc", kind: "score", guide: 3, do: { play: true }, at: [355, 48, 170, 40], secs: 12, expect: "동전마다 10점" }], fine = { 1: { verdict: "됨" }, 2: { verdict: "됨" }, 3: { verdict: "됨" } };
    const got = {};
    for (const name of ["coin", "coin-bad", "coin-far"]) got[name] = await play(name, `${base}/${name}`, "pc", { guide: ["Press Enter to start", "Left and right arrow keys to run", "Each coin is worth 10 points"], rows: structuredClone(rows) });
    assert.deepEqual(Object.values(got).map((g) => g.outs[4].changed), [true, false, false], Object.values(got).map((g) => g.log).join("\n"));
    const ok = await reported(got.coin, { ...fine, 4: { verdict: "됨" } });
    assert.match(ok.text, /실제 결함: 0건/);
    const { events } = got["coin-bad"].outs[4].main, coin = events.find((e) => !e.touch && [60, 180, 420, 540].some((at) => Math.abs(e.x - 340 - at) < 25)) || events[0];
    assert.ok(coin, `동전이 사라진 장을 찾음\n${got["coin-bad"].log}`);
    assert.match((await reported(got["coin-bad"], { ...fine, 4: { verdict: "됨" } })).text, /4번 줄: 점수 자리가 내내 그대로라 됨 이 아님/);
    assert.match((await reported(got["coin-bad"], { ...fine, 4: { verdict: "결함", frame: coin.frame } })).text, /실제 결함: 1건[^]*점수나 목숨 숫자가 안내대로 바뀌지 않음/);
    assert.deepEqual(got["coin-far"].outs[4].main.runs.flatMap((r) => r.events.filter((e) => e.touch)), [], "닿을 수 없는 게임에서 닿은 장을 짚지 않음");
    const seen = got["coin-far"].outs[4].main.events, said = { because: `상자가 동전에 닿지 못함. ${seen.map((e) => e.frame).join(", ")}번 장은 상자가 옮겨 간 것`, saw: Object.fromEntries(seen.map((e) => [e.frame, "상자가 옮겨 간 것이고 동전은 위쪽에 그대로임"])) };
    const far = await reported(got["coin-far"], { ...fine, 4: { verdict: "확인하지 못함", ...said } });
    assert.match(far.text, /실제 결함: 0건[^]*4번 줄 확인하지 못함: 상자가 동전에[^\n]*3판, 모두 36초를 놀아 봄/);
  });

  test("점수 자리를 잘못 짚어도 멀쩡한 게임의 점수를 결함으로 받지 않고 진짜 자리를 알려 줌. 숫자가 오르지 않는 게임은 결함으로 냄", { timeout: 1_500_000 }, async () => {
    // 놀이판은 (150, 290) 에서 시작함. 글자는 (166, 304) 에서 약 90x26. 밀린 자리는 눈금 여백만큼 어긋난 빈 곳, 낱말 자리는 숫자를 뺀 "Fruit"
    const right = [160, 300, 130, 36], shifted = [210, 346, 90, 36], word = [160, 300, 40, 36], bug = { verdict: "결함", frame: 9, because: "열매가 바구니에서 사라지고 바구니가 번쩍이는데 숫자가 그대로임" };
    const row = (at) => ({ guide: ["Tap to start", "Each fruit is worth 1 point"], rows: [{ n: 1, device: "phone", kind: "start", guide: 1, do: { tap: [360, 640] }, expect: "바뀜" }, { n: 2, device: "phone", kind: "score", guide: 2, do: { wait: true }, at, secs: 12, expect: "열매마다 1점" }] });
    for (const [name, at] of [["fruit-shifted", shifted], ["fruit-word", word]]) {
      const got = await play(name, `${base}/fruit`, "phone", row(at));
      assert.deepEqual([got.outs[2].changed, got.outs[2].main.blank], [false, name === "fruit-shifted"], got.log);
      assert.doesNotMatch(got.log, /결함을 가리킴/);
      const wrong = await reported(got, { 1: { verdict: "됨" }, 2: bug });
      assert.match(wrong.text, /고칠 것 1건[^]*잘못 짚은 듯함/, wrong.text);
      const [place] = got.outs[2].main.other;
      assert.ok(place && place.x >= 215 && place.x <= 260 && place.y >= 290 && place.y <= 315, `숫자의 자리를 찾음 ${JSON.stringify(place)}\n${got.log}`);
      if (name !== "fruit-word") continue;
      const fixed = await play("fruit-fixed", `${base}/fruit`, "phone", row([place.x, place.y, place.w, place.h]));
      assert.equal(fixed.outs[2].changed, true, "알려 준 자리로 고치면 숫자가 오른 것을 잼");
      assert.match((await reported(fixed, { 1: { verdict: "됨" }, 2: { verdict: "됨" } })).text, /실제 결함: 0건/);
    }
    const bad = await play("fruit-bad", `${base}/fruit-bad`, "phone", row(right)), [touch] = bad.outs[2].main.events.filter((e) => e.touch);
    assert.ok(bad.outs[2].changed === false && touch && !bad.outs[2].main.other.length, bad.log);
    assert.match((await reported(bad, { 1: { verdict: "됨" }, 2: { ...bug, frame: touch.frame } })).text, /실제 결함: 1건/);
  });

  test("게임 화면 밖에서 끌어 페이지만 밀린 줄은 안에서도 끌어 보고, 멀쩡한 게임의 결함으로 받지 않음", { timeout: 1_500_000 }, async () => {
    const line = (n, kind, act) => ({ n, device: "phone", kind, guide: n, do: act, expect: "바뀜" });
    const got = await play("long", `${base}/long`, "phone", { guide: ["Tap to start", "Drag up to move"], skip: [{ guide: "score", why: "점수가 없는 게임" }], rows: [line(1, "start", { tap: [360, 640] }), line(2, "move", { drag: [[90, 900], [90, 500]] })] });
    assert.match(got.log, /2번 줄[^\n]*\n[^\n]*밀렸을 뿐[^\n]*그러나 끌기 [^\n]* 때는 바뀜/);
    assert.match((await reported(got, { 1: { verdict: "됨" }, 2: { verdict: "결함", because: "끌어도 움직이지 않음" } })).text, /고칠 것 1건[^]*2번 줄: do 의 시작 자리가 게임 화면 밖/);
  });

  // 2026-12-29 macOS: 캔버스 밖을 끄는 동안 화면 전체가 14 화소 밀렸다 돌아와, 끌기를 듣지 않는 게임을 "바뀜" 으로 잼. macOS 밖에서는 실행 인자로 그 동작을 켬
  test("화면 끝을 넘겨 끌어도 화면 전체가 끌려가지 않음. 안쪽 프레임에서 바깥 페이지로 이어지는 스크롤은 그대로임", { timeout: 600_000 }, async () => {
    const bw = await openBrowser(["--enable-features=ElasticOverscroll"]), wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const pull = async (path, points) => {
      const page = await bw.openPage("phone", base + path), read = (expression) => page.send("Runtime.evaluate", { expression, returnByValue: true }).then((r) => r.result.value);
      while (!(await read("document.readyState === 'complete'"))) await wait(100);
      await wait(700);
      const first = await page.shot(), mode = (doc) => read(`getComputedStyle(${doc}.documentElement).overscrollBehaviorX`);
      let done = false, moved = 0;
      const act = perform(page, { drag: points, ms: 3000 }).finally(() => { done = true; });
      while (!done) if (await page.shot() !== first) moved++;
      await act;
      const seen = { moved: moved > 0, scrolled: (await page.scroll())[1] > 0, mode: await mode("document"), inner: path === "/pull-frame" ? await mode("document.querySelector('iframe').contentDocument") : null };
      await page.close();
      return seen;
    };
    try {
      const side = [[90, 900], [450, 900]], down = [[90, 300], [90, 800]], up = [[90, 1100], [90, 500]];
      for (const way of [side, down]) assert.deepEqual(await pull("/pull", way), { moved: false, scrolled: false, mode: "none", inner: null });
      if (process.platform !== "win32") assert.equal((await pull("/pull-auto", side)).moved, true, "이 브라우저에서 그 동작이 켜져 있음");
      assert.deepEqual(await pull("/pull-frame", side), { moved: false, scrolled: false, mode: "none", inner: "auto" });
      assert.equal((await pull("/pull-frame", up)).scrolled, true);
    } finally { bw.close(); }
  });

  test("왼쪽 키가 어느 방법에서도 그대로이고 오른쪽 키는 움직이면, 움직인 것이 보였다는 판정을 두 번 돌려보낸 뒤 결함으로 실음. 문턱보다 작게 움직인 게임에는 끼어들지 않음", { timeout: 1_500_000 }, async () => {
    const key = (n, kind, code, guide, more) => ({ n, device: "pc", kind, guide, do: { key: code, ms: kind === "start" ? 250 : 800 }, expect: "바뀜", ...more }), claim = "왼쪽으로 약 40 화소 옮겨 간 것이 그림에서 보임";
    const plan = () => ({ guide: ["Press Space to start", "Left and right arrow keys to move"], skip: [{ guide: "score", why: "이 시험은 이동만 봄" }], rows: [key(1, "start", "Space", 1), key(2, "move", "ArrowLeft", 2, { more: [{ key: "ArrowLeft", ms: 1500 }] }), key(3, "move", "ArrowRight", 2)] });
    const bad = await play("paddle-bad", `${base}/paddle-bad`, "pc", plan()), said = (verdict) => ({ 1: { verdict: "됨" }, 2: { verdict, because: claim }, 3: { verdict: "됨" } });
    assert.match(bad.log, /볼 것: 잰 것은 결함을 가리킴: 해 본 방법 4가지 모두[^\n]*3번 줄 오른쪽 키/, bad.log);
    for (const verdict of ["됨", "확인하지 못함"]) { const no = await reported(bad, said(verdict)); assert.equal(no.code, 1, no.text); assert.match(no.text, /고칠 것 1건[^]*2번 줄: 잰 것은 결함을 가리킴/); }
    const last = await reported(bad, said("확인하지 못함"));
    assert.equal(last.code, 0, last.text);
    assert.match(last.text, /실제 결함: 1건[^]*왼쪽 키\(ArrowLeft\)로는 안내대로 되지 않음/);
    assert.doesNotMatch(last.text, /40 화소/);
    const faint = await play("paddle-faint", `${base}/paddle-faint`, "pc", plan());
    assert.ok(faint.outs[2].ways[0].j.faint > 0, faint.log);
    assert.equal(faint.outs[2].changed, false, faint.log);
    assert.doesNotMatch(faint.log, /잰 것은 결함을 가리킴/);
    const kept = await reported(faint, said("확인하지 못함"));
    assert.equal(kept.code, 0, kept.text);
    assert.match(kept.text, /실제 결함: 0건[^]*2번 줄 확인하지 못함/);
  });

  test("게임 화면 밖을 짚은 more 의 탭 때문에 멀쩡한 게임의 탭을 결함으로 받지 않음", { timeout: 1_500_000 }, async () => {
    const got = await play("long-tap", `${base}/long`, "phone", { guide: ["Tap to start"], skip: [{ guide: "score", why: "점수가 없는 게임" }], rows: [{ n: 1, device: "phone", kind: "start", guide: 1, do: { tap: [360, 640] }, more: [{ tap: [360, 1100] }], expect: "시작됨" }] });
    assert.match(got.log, /탭 \(360, 1100\) [^\n]*그대로[^\n]*게임 화면 밖을 짚었음/);
    assert.match((await reported(got, { 1: { verdict: "결함", because: "빈 아래쪽을 탭하면 시작되지 않음" } })).text, /고칠 것 1건[^]*1번 줄: more 의 탭 \(360, 1100\) [^\n]*게임 화면 밖/);
    const ok = await reported(got, { 1: { verdict: "됨", because: undefined } });
    assert.match(ok.text, /실제 결함: 0건/);
  });

  test("바탕이 한 색인 게임에서 화면 안을 탭한 결함은 게임 화면 밖이라며 돌려보내지 않음", { timeout: 1_500_000 }, async () => {
    const line = (n, kind, at) => ({ n, device: "phone", kind, guide: n, do: { tap: at }, expect: "바뀜" });
    const got = await play("half", `${base}/half`, "phone", { guide: ["Tap to start", "Tap the right side to move right"], skip: [{ guide: "score", why: "이 시험은 이동만 봄" }], rows: [line(1, "start", [360, 640]), line(2, "move", [600, 900])] });
    assert.equal(got.outs[2].changed, false, got.log);
    assert.match(got.log, /2번 줄[^\n]*\n[^\n]*그러나 탭 [^\n]* 때는 바뀜/, "다른 자리를 탭하면 배가 왼쪽으로 감");
    const ok = await reported(got, { 1: { verdict: "됨" }, 2: { verdict: "결함", because: "오른쪽을 탭해도 배가 그대로임" } });
    assert.equal(ok.code, 0, ok.text);
    assert.match(ok.text, /실제 결함: 1건/);
  });

  test("화면에서 본 것은 처음 화면, 게임 화면, 줄의 화면에서 그 자리를 크게 잘라 다시 보게 함. 글자 내용은 결함으로 세지 않음", { timeout: 1_500_000 }, async () => {
    const look = (screen, kind, at, saw) => ({ device: "phone", screen, kind, at, saw }), looks = [look("title", "글자 내용", [50, 610, 200, 45], "안내의 글자가 오타로 보임"), look("play", "겹침", [15, 20, 150, 45], "점수가 겹침"), look(1, "잘림", [310, 1090, 100, 60], "배가 잘림")];
    const got = await play("looks", `${base}/half`, "phone", { guide: ["Tap to start"], skip: [{ guide: "score", why: "이 시험은 화면만 봄" }], rows: [{ n: 1, device: "phone", kind: "start", guide: 1, do: { tap: [360, 640] }, expect: "바뀜" }], looks });
    assert.equal(got.log.match(/확대 그림: [^\n]*look-[0-9a-f]+\.jpg/g).length, 3, got.log);
    const made = readState(got.dir).looks, code = (l) => made[lookId(l)].sheets[0].code, rows = { 1: { verdict: "됨" } };
    assert.match((await reported(got, rows)).text, /고칠 것 3건[^]*looks 의 1번째: 확대 그림을 열고 code 와 again/);
    got.plan.looks = looks.map((l) => ({ ...l, code: code(l), again: "다시 봐도 같음" }));
    const ok = await reported(got, rows);
    assert.equal(ok.code, 0, ok.text);
    assert.match(ok.text, /실제 결함: 2건\n1\. \*\*휴대폰: 겹침\*\*[^]*2\. \*\*휴대폰: 잘림\*\*[^]*### 확인할 것[^]*글자 내용\*\* 안내의 글자가 오타로 보임/);
  });

  test("기다리기만 해도 멈추는 게임: 점수 줄과 오래 누르는 줄이 모두 그 결함 하나로 나감", { timeout: 1_500_000 }, async () => {
    const line = (n, kind, act, more) => ({ n, device: "pc", kind, guide: n, do: act, expect: "바뀜", ...more });
    const got = await play("crash", `${base}/crash`, "pc", { guide: ["Press Enter to start", "Hold the right arrow key", "상자를 피하면 1점"], rows: [line(1, "start", { key: "Enter", ms: 250 }), line(2, "move", { key: "ArrowRight", ms: 9000 }), line(3, "score", { wait: true }, { at: [15, 10, 160, 40], secs: 12 })] });
    for (const n of [2, 3]) assert.ok(got.outs[n].idle && got.outs[n].sheets.length === 1, `${n}번 줄\n${got.log}`);
    const ok = await reported(got, { 1: { verdict: "됨", because: "안내가 사라지고 배와 점수가 나옴" }, 2: { verdict: "결함" }, 3: { verdict: "결함" } });
    assert.equal(ok.code, 0, ok.text);
    assert.match(ok.text, /실제 결함: 1건[^]*아무것도 하지 않아도 게임이 멈춤\*\* \(줄 2, 3\)/);
  });

  test("폴더로 준 DOM 게임: 휴대폰에서 단추를 탭해 시작하고, 빗나간 탭은 그대로임을 잼", { timeout: 1_500_000 }, async () => {
    const root = join(tmp, "board-src");
    mkdirSync(root);
    writeFileSync(join(root, "index.html"), board);
    const tap = (n, kind, at) => ({ n, device: "phone", kind, do: { tap: at }, expect: "바뀜" });
    const got = await play("board", root, "phone", { guide: [], skip: [{ guide: "score", why: "점수가 없는 게임" }], rows: [tap(1, "start", [360, 640]), tap(2, "move", [360, 940]), tap(3, "move", [600, 200])] });
    assert.deepEqual([1, 2, 3].map((n) => got.outs[n].changed), [true, true, false], got.log);
    assert.match(got.log, /2번 줄[^\n]*\n[^\n]*오른쪽 90 화소/);
  });
});
