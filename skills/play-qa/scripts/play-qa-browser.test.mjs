// 실제 브라우저로 끝까지 보는 시험: 멀쩡한 게임, 결함 셋이 있는 게임(저절로 떨어지는 것이 판마다 다름), 폴더로 준 DOM 게임
// 이 PC 가 붐벼도 맞도록 시간에 기대는 단언은 하지 않음
import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { readPlan } from "./plan.mjs";
import { browserPath } from "./player.mjs";
import { outcome } from "./report.mjs";
import { readState } from "./work.mjs";

const script = join(dirname(fileURLToPath(import.meta.url)), "play-qa.mjs"), tmp = mkdtempSync(join(tmpdir(), "play-qa-browser-"));
const NONE = !browserPath() && "Chrome, Edge, Chromium 이 없음";

// 배가 떨어지는 상자를 받는 게임. bugs: tap(누르기로 시작 안 됨), left(왼쪽 키 무시), score(받아도 숫자 그대로). random: 상자의 자리가 판마다 다름
const boat = ({ bugs = [], random = false }) => `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#fff}canvas{display:block;margin:40px auto;touch-action:none}</style><canvas id="c" width="500" height="600"></canvas><script>
const c = document.getElementById("c"), g = c.getContext("2d"), held = {}, start = () => { on = true; };
let on = false, x = 250, n = 0, count = 0, boxes = [], lit = 0;
c.onpointerdown = () => { ${bugs.includes("tap") ? "" : "start();"} };
onkeydown = (e) => { if (e.code === "Enter") start(); held[e.code] = true; };
onkeyup = (e) => { held[e.code] = false; };
setInterval(() => {
  if (!on) return;
  n++;
  ${bugs.includes("left") ? "" : "if (held.ArrowLeft) x = Math.max(40, x - 5);"}
  if (held.ArrowRight) x = Math.min(460, x + 5);
  if (n % 90 === 1) boxes.push({ x: 250, y: 60 });
  if (${random} && n % 25 === 1) boxes.push({ x: 60 + Math.random() * 380, y: 60, dust: true });
  for (const b of boxes) b.y += 4;
  boxes = boxes.filter((b) => { if (!b.dust && b.y > 520 && Math.abs(b.x - x) < 50) { lit = 20; ${bugs.includes("score") ? "" : "count++;"} return false; } return b.y < (b.dust ? 480 : 620); });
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

const run = (...args) => new Promise((done) => {
  const p = spawn(process.execPath, [script, ...args]), out = [];
  for (const s of [p.stdout, p.stderr]) s.on("data", (d) => out.push(d));
  p.on("close", (code) => done({ code, text: Buffer.concat(out).toString("utf8") }));
});
async function play(name, target, device, plan) {
  const dir = join(tmp, name), opened = await run("open", target, "--device", device, "--because", device === "pc" ? "PC 게임이야" : "휴대폰 게임이야", "--out", dir);
  assert.equal(opened.code, 0, opened.text);
  writeFileSync(join(dir, "plan.json"), JSON.stringify(plan));
  let last;
  for (let i = 0; i < 6; i++) { last = await run("run", dir, "--limit", "240"); if (last.code === 0 || !/남은 일이 있음/.test(last.text)) break; }
  assert.equal(last.code, 0, last.text);
  const read = readPlan(join(dir, "plan.json")), state = readState(dir);
  return { dir, plan: read, log: last.text, outs: Object.fromEntries(read.rows.map((r) => [r.n, outcome(r, read, state)])) };
}
/** 줄마다 판정을 적고 보고 글을 받음 */
async function reported(got, verdicts) {
  for (const r of got.plan.rows) Object.assign(r, { code: got.outs[r.n].code, before: "앞", after: "뒤", ...verdicts[r.n] });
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
  before(async () => {
    const pages = { "/good": boat({}), "/bad": boat({ bugs: ["tap", "left", "score"], random: true }), "/stuck": stuck, "/tall": tall };
    server = createServer((q, s) => s.writeHead(pages[q.url] ? 200 : 404, { "content-type": "text/html; charset=utf-8" }).end(pages[q.url] || ""));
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
    assert.match(ok.text, /\[보낼 글\][^]*보지 않은 기기: 휴대폰[^]*실제 결함: 0건[^]*\[보낼 글 끝\]\s*$/);
    assert.equal(got.outs[4].sheets.length, 1, "점수 줄에서 꼭 열 그림은 한 장");
    assert.match(wrong.text, /^\[다음 차례\] 아직 답을 내지 않음/);
  });

  test("결함 셋: 상자가 판마다 다른 자리에 떨어져도 세 줄이 그대로임을 재고, 됨 을 돌려보내고, 결함 3건으로 보고함", { timeout: 1_500_000 }, async () => {
    const got = await play("bad", `${base}/bad`, "pc", PLAN);
    assert.deepEqual([1, 2, 3, 4].map((n) => got.outs[n].changed), [false, true, false, false], got.log);
    assert.ok(got.outs[4].ways[0].events.length, `받은 장을 찾음\n${got.log}`);
    const rows = { 1: { verdict: "결함" }, 2: { verdict: "됨" }, 3: { verdict: "됨" }, 4: { verdict: "됨" } }, wrong = await reported(got, rows);
    assert.match(wrong.text, /고칠 것 2건[^]*3번 줄: 조작 앞뒤가 그대로[^]*4번 줄: 점수 자리가 내내 그대로/);
    const ok = await reported(got, { ...rows, 3: { verdict: "결함" }, 4: { verdict: "결함", frame: got.outs[4].ways[0].events[0].frame } });
    assert.equal(ok.code, 0, ok.text);
    assert.match(ok.text, /실제 결함: 3건[^]*되는 시작 방법: Enter 키[^]*시작: Enter 키/);
    assert.match(readFileSync(join(got.dir, "report.md"), "utf8"), /실제 결함: 3건/);
  });

  test("시작할 때 조금만 바뀌는 게임에도 들어가고, 조작 뒤 게임이 멈추면 결함으로 보고함", { timeout: 1_500_000 }, async () => {
    const key = (n, kind, code, ms) => ({ n, device: "pc", kind, guide: n, do: { key: code, ms }, expect: "바뀜" });
    const got = await play("stuck", `${base}/stuck`, "pc", { guide: ["Press Enter to start", "Right arrow key", "Left arrow key"], skip: [{ guide: "score", why: "점수가 없는 게임" }], rows: [key(1, "start", "Enter", 250), key(2, "move", "ArrowRight", 300), key(3, "move", "ArrowLeft", 300)] });
    assert.equal(got.outs[2].changed, true, got.log);
    assert.ok(got.outs[3].hung >= 2 && got.outs[3].sheets.length === 1, got.log);
    const ok = await reported(got, { 1: { verdict: "됨", because: "Press Enter 글이 사라짐" }, 2: { verdict: "됨" }, 3: { verdict: "결함" } });
    assert.equal(ok.code, 0, ok.text);
    assert.match(ok.text, /실제 결함: 1건[^]*왼쪽 키[^\n]*하고 나면 게임이 멈춤/);
  });

  test("페이지만 밀린 Space 는 됨 이 되지 않고 들어가는 방법도 아님. 밀리면서 게임도 답한 키는 바뀜으로 잼", { timeout: 1_500_000 }, async () => {
    const key = (n, kind, code) => ({ n, device: "pc", kind, guide: 1, do: { key: code, ms: 250 }, expect: "바뀜" });
    const got = await play("tall", `${base}/tall`, "pc", { guide: ["Press Space or Enter to start"], skip: [{ guide: "score", why: "점수가 없는 게임" }], rows: [key(1, "start", "Space"), key(2, "start", "Enter"), key(3, "move", "ArrowDown")] });
    assert.deepEqual([1, 2, 3].map((n) => got.outs[n].changed), [null, true, true], got.log);
    assert.match(got.log, /1번 줄[^\n]*\n[^\n]*페이지가 4 화소 밀렸을 뿐/);
    assert.match(got.log, /들어간 방법: Enter 키/);
    const bad = await reported(got, { 1: { verdict: "됨" }, 2: { verdict: "됨" }, 3: { verdict: "됨" } });
    assert.match(bad.text, /고칠 것 1건[^]*1번 줄: 페이지가 밀렸을 뿐/);
    const ok = await reported(got, { 1: { verdict: "결함" }, 2: { verdict: "됨" }, 3: { verdict: "됨" } });
    assert.match(ok.text, /실제 결함: 1건/);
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
