// 브라우저 없이 보는 시험: 화소로 재기, 빠진 줄 찾기, 조작표의 꼴, 판정 거절, 명령의 종료 코드
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { biggest, changedCells, drawnCells, happenings, movedBy, playBox, readings, restless, without } from "./measure.mjs";
import { missingRows, planProblems, readPlan } from "./plan.mjs";
import { keyOf } from "./player.mjs";
import { measuredWords, verdictProblem } from "./report.mjs";
import { controlId, judge, probeVerdicts } from "./work.mjs";

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), "play-qa-test-"));
after(() => rmSync(tmp, { recursive: true, force: true }));

// ---------- 그림 만들기 ----------
const BG = [20, 30, 60], BLUE = [90, 170, 255], GOLD = [255, 215, 90];
function picture(shapes, width = 240, height = 240) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p++) data.set([...BG, 255], p * 4);
  for (const [x, y, w, h, color] of shapes) for (let v = Math.max(0, y); v < Math.min(height, y + h); v++) for (let u = Math.max(0, x); u < Math.min(width, x + w); u++) data.set(color, (v * width + u) * 4);
  return { width, height, data };
}

test("조작 때만 바뀐 자리: 떨어지는 것은 빼고, 옮겨 간 물건의 쪽과 거리를 잼(겹쳐 옮겨 가도)", () => {
  const still = picture([[100, 200, 40, 10, BLUE], [120, 20, 10, 10, GOLD]]);
  const control = changedCells(still, picture([[100, 200, 40, 10, BLUE], [120, 90, 10, 10, GOLD]]));
  const quiet = restless([control.on], control.cols, control.rows);
  for (const [to, dx] of [[40, -60], [112, 12]]) {
    const moved = picture([[to, 200, 40, 10, BLUE], [120, 80, 10, 10, GOLD]]), only = without(changedCells(still, moved).on, quiet);
    assert.ok(biggest(only, control.cols, control.rows).y >= 192, "받침 자리만 남음");
    const by = movedBy(still, moved, only);
    assert.ok(Math.abs(by.dx - dx) < 2 && Math.abs(by.dy) < 2, JSON.stringify(by));
  }
  const ignored = picture([[100, 200, 40, 10, BLUE], [120, 80, 10, 10, GOLD]]);
  assert.equal(biggest(without(changedCells(still, ignored).on, quiet), control.cols, control.rows), null, "떨어지는 것만 움직였으면 그대로임");
});

test("이어 찍은 그림: 번쩍임과 사라짐을 살펴볼 장으로 내고, 지나가는 것이 가린 점수는 바뀐 것으로 치지 않음", () => {
  const frames = Array.from({ length: 24 }, (x, i) => picture([[100, 200, 40, 10, i === 9 || i === 10 ? GOLD : BLUE], ...(i < 9 ? [[115, 10 + i * 21, 10, 10, GOLD]] : [])]));
  const found = happenings(frames, { x: 0, y: 0, w: 60, h: 20 });
  assert.ok(found.some((e) => e.frame === 9 && /색이나 꼴/.test(e.how)), JSON.stringify(found));
  assert.ok(found.some((e) => e.frame === 9 && /사라짐/.test(e.how)), JSON.stringify(found));
  const digit = (n, cover) => picture([[10, 6, 4 + n * 6, 14, BLUE], ...(cover === undefined ? [] : [[cover, 4, 12, 12, GOLD]])], 80, 30);
  assert.deepEqual(readings([digit(0), digit(0), digit(0), digit(0, 10), digit(0, 30), digit(0), digit(0), digit(0)]).changes, []);
  assert.deepEqual(readings([digit(0), digit(0), digit(0), digit(1), digit(1), digit(1), digit(2), digit(2), digit(2)]).changes, [3, 6]);
  assert.equal(readings([picture([], 80, 30), picture([], 80, 30), picture([], 80, 30)]).blank, true);
  assert.equal(drawnCells(picture([[40, 40, 160, 80, BLUE]])), 200, "그려진 칸만 셈");
  assert.deepEqual(playBox(picture([[40, 60, 100, 120, BLUE]])), { x: 40, y: 60, w: 100, h: 120 });
});

const plan = (guide, rows = [], more = {}) => ({ guide, rows, skip: [], looks: [], enter: {}, ...more });
const whats = (list) => list.map((w) => w.what);
test("안내에서 빠진 줄을 찾음: 시작은 기기마다, 방향은 키마다, 끌기는 기기마다, 점수", () => {
  const both = ["phone", "pc"];
  const lost = missingRows(plan(["Tap or press Enter to start", "← → 키로 이동", "화면을 끌어 조준", "코인은 10점"]), both);
  assert.deepEqual(whats(lost.starts), ["휴대폰에서 탭으로 시작", "PC에서 클릭으로 시작", "PC에서 Enter 로 시작"]);
  assert.deepEqual(whats(lost.others), ["PC에서 왼쪽 키", "PC에서 오른쪽 키", "휴대폰에서 끌기", "PC에서 끌기", "점수나 목숨을 바꾸는 행동"]);
  assert.deepEqual(whats(missingRows(plan(["Press Space to start", "Use WASD keys to move"]), ["pc"]).starts), ["PC에서 Space 로 시작"]);
  assert.deepEqual(missingRows(plan(["Use WASD keys to move"]), ["pc"]).others.slice(0, 4).map((w) => w.row.do.key), ["KeyA", "KeyD", "KeyW", "KeyS"]);
  assert.deepEqual(whats(missingRows(plan(["두 손가락으로 돌리기"], [], { noStart: true }), ["phone"]).others), ['안내 1번 "두 손가락으로 돌리기"', "점수나 목숨을 바꾸는 행동"]);
  assert.deepEqual(missingRows(plan(["두 손가락으로 돌리기"], [], { noStart: true, skip: [{ guide: 1, why: "손가락 하나만 넣을 수 있음" }, { guide: "score", why: "점수가 없는 게임" }] }), ["phone"]), { starts: [], others: [] });
});

test("조작표의 꼴: 한 줄에 조작 둘, 화면 밖 자리, 모르는 키, 겹친 번호를 거절하고 UTF-16 파일도 읽음", () => {
  const row = (more) => ({ n: 1, device: "pc", kind: "move", do: { key: "ArrowLeft" }, expect: "왼쪽으로 감", ...more }), wrong = (more) => planProblems(plan([], [row(more)]), ["pc"]).join("\n");
  assert.equal(wrong({}), "");
  assert.match(wrong({ do: { key: "Space", tap: [1, 1] } }), /조작이 둘이면 줄을 나눔/);
  assert.match(wrong({ do: [{ key: "Space" }, { key: "ArrowLeft" }] }), /do 는/);
  assert.match(wrong({ do: { tap: [1400, 10] } }), /화면 안/);
  assert.match(wrong({ do: { key: "Left" } }), /모르는 키 Left/);
  assert.match(wrong({ do: { key: "constructor" } }), /모르는 키/);
  assert.match(wrong({ kind: "score" }), /숫자 자리/);
  assert.match(wrong({ verdit: "됨" }), /모르는 칸 verdit/);
  assert.match(planProblems(plan([], [row({}), row({})]), ["pc"]).join(), /번호가 겹침/);
  const file = join(tmp, "wide.json");
  writeFileSync(file, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('{"guide": ["점수"], "rows": []}', "utf16le")]));
  assert.deepEqual(readPlan(file).guide, ["점수"]);
  assert.equal(keyOf("KeyZ").key, "z");
});

// ---------- 판정 ----------
const seen = (changed, more = {}) => ({ way: { name: "ㄱ", kind: "move" }, j: { changed, moved: [], runs: 2, hits: changed ? 2 : 0, share: 0.1, where: { x: 1, y: 1, w: 9, h: 9 }, ...more }, tried: [] });
const pressed = (row, changed, more) => ({ row: { n: 1, device: "pc", kind: "move", do: { key: "ArrowLeft" }, code: "123", before: "가운데", after: "왼쪽", verdict: "됨", ...row }, code: "123", sheets: [{ file: "a.jpg", code: "123" }], ways: [seen(changed, more)], tried: ["ㄱ"], changed });
test("판정이 잰 것과 맞지 않으면 돌려보냄", () => {
  const no = (...a) => verdictProblem(pressed(...a));
  assert.equal(no({}, true), "");
  assert.equal(no({ verdict: "결함" }, false), "");
  assert.match(no({}, false), /앞뒤가 그대로라 됨 이 아님/);
  assert.match(no({ verdict: "결함" }, true), /because/);
  assert.equal(no({ verdict: "결함", because: "키를 놓아도 계속 움직임" }, true), "");
  assert.match(no({ code: "124" }, true), /CODE 와 다름/);
  assert.doesNotMatch(no({ code: "124" }, true), /123/, "CODE 를 알려 주지 않음");
  assert.match(no({ code: undefined }, true), /그림 1장을 열고/);
  assert.match(no({ after: "" }, true), /before 와 after/);
  assert.match(no({}, null), /기계가 가르지 못한/);
  assert.match(no({}, true, { moved: [{ dx: 80, dy: 0 }, { dx: 78, dy: 1 }] }), /반대쪽/);
  assert.match(no({ verdict: "확인하지 못함", because: "조준이 안 맞음" }, false), /방법이 셋 이상/);
  assert.equal(verdictProblem({ ...pressed({ verdict: "확인하지 못함", because: "조준이 안 맞음" }, false), tried: ["ㄱ", "ㄴ", "ㄷ"] }), "");
  assert.match(measuredWords(pressed({}, true, { moved: [{ dx: -80, dy: 1 }] })), /옮겨 간 쪽: 왼쪽 80 화소/);
});
test("다시 재어 갈리는 줄은 바뀜 도 그대로 도 아니고, 근거를 적어 확인하지 못함 으로 둘 수 있음", () => {
  const cols = 10, rows = 10, on = (...cells) => Array.from({ length: 100 }, (x, i) => (cells.indexOf(i) >= 0 ? "1" : "0")).join(""), none = on(), hit = on(44, 45, 46), far = on(81, 82, 83);
  const verdicts = (dids, stills) => probeVerdicts(dids.map((d) => [d]), stills.map((d) => [d]), [none], cols, rows)[0];
  assert.equal(verdicts([hit, hit], [none, none]), true);
  assert.equal(verdicts([hit, none], [none, none]), null, "한 번만 바뀜");
  assert.equal(verdicts([hit, far], [none, none]), null, "번번이 다른 자리");
  assert.equal(verdicts([hit, none], [none, hit]), false, "두기만 한 판에서도 바뀐 자리");
  const way = { id: "w", device: "pc", kind: "move", acts: [{ key: "ArrowLeft", ms: 800 }] }, run = (active) => ({ ok: true, active, last: active, cols, rows, scale: 1 });
  const seenIn = (...runs) => judge(way, { devices: { pc: { drawn: 100 } }, runs: { w: runs.map(run) }, controls: { [controlId(way)]: [run(none), run(none)] } }).changed;
  assert.deepEqual([seenIn(hit, hit), seenIn(none, none), seenIn(hit, none, none), seenIn(hit, hit, none)], [true, false, null, null]);

  const split = pressed({ verdict: "확인하지 못함", because: "세 번 가운데 한 번만 움직임" }, null, { split: true, runs: 3, hits: 1 });
  assert.equal(verdictProblem(split), "");
  assert.match(measuredWords(split), /3번 가운데 1번만 바뀌어/);
  const torn = pressed({ verdict: "결함" }, false);
  torn.ways[0].tried = [{ name: "ㄴ", changed: null }];
  assert.match(verdictProblem(torn), /잴 때마다 갈렸음/);
  assert.match(measuredWords(torn), /ㄴ 때는 잴 때마다 달라 가르지 못함/);
});
const watched = (row, { changes = [], events = [], tried = ["ㄱ"], blank = false }) => {
  const d = { way: { name: "ㄱ" }, runs: [{ every: 200, events }], changes, events, frames: 60, blank, noisy: false, sheets: [] };
  return { row: { n: 1, device: "pc", kind: "score", do: { wait: true }, code: "1", before: "0", after: "0", ...row }, code: "1", sheets: [], ways: [d], tried, changed: changes.length > 0 };
};
test("점수 줄: 그대로인 점수는 됨 이 아니고, 결함은 그 행동이 된 장이 있어야 하고, 살펴볼 장을 두고 확인하지 못함 이라 하지 못함", () => {
  const events = [{ frame: 11, x: 5, y: 5, how: "제자리에서 색이나 꼴이 바뀜" }], no = (...a) => verdictProblem(watched(...a));
  assert.match(no({ verdict: "됨" }, { events }), /내내 그대로라 됨 이 아님/);
  assert.equal(no({ verdict: "됨" }, { changes: [12] }), "");
  assert.match(no({ verdict: "결함" }, { events }), /frame 에 적음/);
  assert.equal(no({ verdict: "결함", frame: 11 }, { events }), "");
  assert.match(no({ verdict: "결함", frame: 11 }, {}), /because/);
  assert.match(no({ verdict: "됨" }, { blank: true, changes: [3] }), /글자가 없음/);
  const three = { events, tried: ["ㄱ", "ㄴ", "ㄷ"] };
  assert.match(no({ verdict: "확인하지 못함", because: "잘 모르겠음 셋 다" }, three), /살펴볼 장 11/);
  assert.equal(no({ verdict: "확인하지 못함", because: "11번 장은 배경이 깜빡인 것" }, three), "");
});

test("명령: 인자 오류와 없는 폴더는 2, 브라우저가 없으면 3", () => {
  const run = (args, env = {}) => spawnSync(process.execPath, [join(here, "play-qa.mjs"), ...args], { encoding: "utf8", env: { ...process.env, ...env } });
  assert.equal(run([]).status, 2);
  assert.equal(run(["--help"]).status, 0);
  assert.equal(run(["open", join(tmp, "none.html")]).status, 2);
  assert.equal(run(["run", join(tmp, "none")]).status, 2);
  mkdirSync(join(tmp, "game"));
  writeFileSync(join(tmp, "game", "index.html"), "<!doctype html>");
  const lost = run(["open", join(tmp, "game"), "--out", join(tmp, "out")], { CHROME: join(tmp, "no-browser") });
  assert.equal(lost.status, 3, lost.stderr);
  assert.match(lost.stderr, /setup-playwright/);
});
