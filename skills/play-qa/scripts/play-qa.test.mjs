// 브라우저 없이 보는 시험: 화소로 재기, 빠진 줄 찾기, 조작표의 꼴, 판정 거절, 명령의 종료 코드
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { biggest, boardOf, changedCells, drawnCells, busyNear, faintPixels, followsTouch, happenings, isThing, movedBy, placesOf, playBox, readings, restless, without } from "./measure.mjs";
import { isRule, missingRows, narrowProblem, planProblems, readPlan, unreadParts } from "./plan.mjs";
import { OPEN_SIDE, lookAtRun, lookAtWatch, sheetSize } from "./lens.mjs";
import * as measure from "./measure.mjs";
import { DEVICES, film, keyOf, leftFor } from "./player.mjs";
import { cellsOf, doubt, freshen, hiddenHint, lapse, lookOutcome, lookProblem, measuredWords, noteDenied, noteDoubt, noteMeasured, noteShown, noteWritten, outcome, pairHint, weigh, reportText, sendLines, verdictProblem } from "./report.mjs";
import { fileOf } from "./site.mjs";
import { PLAYS, closeShape, controlId, judge, lookId, nextWork, playActs, probeVerdicts, retryFailed, touchesOf, waysOf, workOn } from "./work.mjs";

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
  assert.equal(readings([digit(0), digit(0), digit(0), digit(0, 10), digit(1, 30), digit(1), digit(1), digit(1)]).held, 2, "지나가는 것이 가린 장은 바뀌기 전의 값이 아님");
  assert.equal(readings([picture([], 80, 30), picture([], 80, 30), picture([], 80, 30)]).blank, true);
  assert.equal(drawnCells(picture([[40, 40, 160, 80, BLUE]])), 200, "그려진 칸만 셈");
  assert.deepEqual(playBox(picture([[40, 60, 100, 120, BLUE]])), { x: 40, y: 60, w: 100, h: 120 });
});

test("이어 찍은 그림: 움직이던 것이 받는 것에 닿는 자리에서 사라진 장을 짚고, 끝으로 나간 것과 제자리로 돌아온 받침은 짚지 않음", () => {
  // 받침은 100 에서 20 으로 갔다가 6번 장에 돌아옴. 별 하나는 받침 바로 위에서 사라지고(12), 하나는 빗나가 아래 끝으로 나감
  const pad = (i) => (i < 1 ? 100 : i < 6 ? [80, 50, 20, 20, 60][i - 1] : 100), star = (x, from, last) => (i) => (i >= from && i <= last ? [[x, 14 + (i - from) * 16, 10, 10, GOLD]] : []);
  const caught = star(115, 1, 11), missed = star(200, 4, 17);
  const film = (flash) => happenings(Array.from({ length: 26 }, (x, i) => picture([[pad(i), 196, 40, 10, flash && i === 12 ? GOLD : BLUE], ...caught(i), ...missed(i)])), { x: 0, y: 0, w: 60, h: 12 }).filter((e) => e.touch);
  assert.deepEqual(film(true).map((e) => [e.frame, e.lit]), [[12, true]]);
  const [quietly] = film(false);
  assert.deepEqual([film(false).length, quietly.frame, quietly.lit], [1, 12, false], "받는 것이 번쩍이지 않아도 짚음");
  assert.ok(Math.abs(quietly.to[1] - quietly.y - 16) < 2, "이어 갔을 자리");
});

// 2026-12-28 Rocky 8 세션의 100번 장(받침이 비켜 간 빈자리를 별이 지나감)과 26번 장(별이 놀이판 아래 끝에 잘려 나감)을 닿아 사라진 것으로 짚음
test("이어 찍은 그림: 받침이 비켜 간 자리를 지나는 별, 놀이판 아래로 나가는 별, 뛰어 옮긴 받침은 닿은 것이 아니고, 옮겨 간 받침에 받힌 별은 짚음", () => {
  const board = [40, 20, 160, 200, [60, 70, 90]], GREEN = [160, 240, 190];
  // 받침(x)은 100 이 제자리. 별은 y 24 에서 한 장에 16 씩 내려와 받침 높이(190)를 10번 장에 지나고 12번 장에 아래 끝에 걸림
  const film = (pad, stars) => Array.from({ length: 30 }, (x, i) => picture([board, ...stars(i), [pad(i), 190, 40, 10, stars(i).lit ? GREEN : BLUE], [0, 220, 240, 20, BG]]));
  const star = (x, from, last) => (i) => (i >= from && i <= last ? [[x, 24 + (i - from) * 16, 10, 10, GOLD]] : []), touched = (frames) => happenings(frames, { x: 0, y: 0, w: 10, h: 10 }).filter((e) => e.touch);
  assert.equal(boardOf(film(() => 100, () => [])[0]).h, 200);
  const aside = (i) => (i < 9 || i > 16 ? 100 : i === 9 ? 138 : 160), jump = (i) => (i === 7 ? 60 : i === 8 ? 155 : 100);
  assert.deepEqual(touched(film(aside, star(130, 0, 12))), [], "빈자리를 지나 아래로 나감");
  assert.deepEqual(touched(film((i) => (i < 6 ? 100 - i * 8 : 60), star(150, 1, 13))), [], "비켜 선 받침의 높이를 지나 아래로 나감");
  assert.deepEqual(touched(film(jump, star(180, 0, 12))), [], "받침이 뛰어 옮김");
  const caught = (flash) => film(aside, (i) => Object.assign(star(165, 0, 9)(i), { lit: flash && i === 10 }));
  for (const flash of [true, false]) assert.deepEqual(touched(caught(flash)).map((e) => [e.frame, Math.round(e.x)]), [[10, 170]], `옮겨 간 받침에 받힘, 번쩍임 ${flash}`);
});

// 2026-12-30 GitHub 의 느린 arm64 Mac: 동전에 닿을 수 없는 게임에서, 조금 갔다가 다음 장에 멀리 간 상자를 닿아 사라진 것으로 짚음(30번, 38번 장)
test("이어 찍은 그림: 장 사이가 고르지 않아 조작하던 것이 갑자기 멀리 간 것은 닿아 사라진 것이 아님. 뒤따라오는 별이 있어도 받힌 별은 짚음", () => {
  const touched = (frames) => happenings(frames, { x: 0, y: 0, w: 10, h: 10 }).filter((e) => e.touch).map((e) => [e.frame, Math.round(e.x)]);
  const steps = [4, 20, 28, 28, 4, 20, 28, -28, -28, -4, -20, -28, -28, 4, 20, 28, 28, 4, 20], xs = steps.reduce((all, s) => [...all, all[all.length - 1] + s], [30]);
  const box = (i) => [xs[Math.min(i, xs.length - 1)], 190, 14, 14, BLUE], coins = [40, 180].map((x) => [x, 40, 8, 8, GOLD]);
  assert.deepEqual(touched(xs.map((x, i) => picture([box(i), ...coins]))), [], "움직이는 것이 상자뿐인데 상자가 저와 닿았다고 함");
  // 별 셋이 54 화소 사이로 한 줄로 떨어지고, 받침에 닿은 것만 사라짐. 뒤따라온 별을 받힌 별이 옮겨 간 것으로 보지 않음
  const stars = (i) => Array.from({ length: 8 }, (v, k) => i - k * 3).filter((age) => age >= 0 && age < 10).map((age) => [70, 22 + age * 18, 10, 10, GOLD]);
  const caught = Array.from({ length: 24 }, (v, i) => picture([[60, 200, 110, 10, i >= 10 && i % 3 === 1 ? GOLD : BLUE], ...stars(i)]));
  assert.deepEqual(touched(caught).map(([frame]) => frame), [10, 13, 16, 19, 22], "받힌 별은 모두 짚음");
  // 넓은 화면의 작은 놀이판(160x200): 받힌 별이 90 화소 위에서 바로 다시 나옴. 옮겨 간 것으로 볼 거리는 화면이 아니라 놀이판에 견줌
  const again = Array.from({ length: 24 }, (v, i) => picture([[130, 20, 160, 200, [60, 70, 90]], [150, 200, 110, 10, i && i % 6 === 0 ? GOLD : BLUE], [170, 94 + (i % 6) * 18, 10, 10, GOLD]], 420, 240));
  assert.deepEqual(touched(again).map(([frame]) => frame), [6, 12, 18], "받힌 별이 다시 나온 별로 옮겨 갔다고 함");
});

test("점수 자리를 잘못 짚은 것: 별이 지나갈 뿐인 자리는 빈 자리이고, 닿은 때에 바뀌어 남은 자리를 찾아 줌", () => {
  const blankAt = (n) => readings(Array.from({ length: 20 }, (x, i) => picture(i >= 6 && i < 6 + n ? [[30, 4, 12, 12, GOLD]] : [], 80, 30))).blank;
  assert.deepEqual([blankAt(2), blankAt(14)], [true, false], "잠깐 지나간 것은 글자가 아님");
  // 별은 8번 장마다 받침에 닿아 사라짐. 받을 때마다 왼쪽 위의 막대(숫자 대신)가 길어짐. bad 면 길어지지 않음
  const film = (bad) => Array.from({ length: 30 }, (x, i) => { const turn = Math.floor(i / 8), step = i % 8; return picture([[100, 200, 40, 10, step === 0 && i ? GOLD : BLUE], ...(step ? [[115, 20 + step * 22, 10, 10, GOLD]] : []), [12, 8, 6 + (bad ? 0 : turn * 5), 8, BLUE]]); });
  const events = (frames) => happenings(frames, { x: 200, y: 0, w: 30, h: 20 }).filter((e) => e.touch), good = film(false), met = events(good), [place, ...rest] = placesOf(good, met);
  assert.ok(met.length >= 2 && place && !rest.length, JSON.stringify({ met, place, rest }));
  assert.ok(place.x >= 12 && place.y >= 7 && place.x + place.w <= 40 && place.y + place.h <= 17, JSON.stringify(place));
  assert.deepEqual(placesOf(film(true), events(film(true))), [], "숫자가 그대로인 게임에는 다른 자리가 없음");
  assert.deepEqual([followsTouch([9, 17], [{ frame: 8 }, { frame: 16 }]), followsTouch([3, 12, 21], [{ frame: 8 }]), followsTouch([], [{ frame: 8 }])], [true, false, false]);
});

test("닿은 때에 바뀐 자리가 숫자인지 물건인지: 주운 동전, 떠난 배, 옮겨 간 배는 물건. 숫자와, 곁이 조용한 하트는 물건이 아님", () => {
  const crop = (shapes) => picture(shapes, 60, 40), coin = crop([[20, 10, 20, 20, GOLD]]), empty = crop([]), boat = (x) => crop([[x, 6, 24, 28, BLUE]]);
  const eight = [[20, 8, 14, 3, BLUE], [20, 18, 14, 3, BLUE], [20, 28, 14, 3, BLUE], [20, 8, 3, 23, BLUE], [31, 8, 3, 23, BLUE]], digits = { 1: [[31, 8, 3, 23, BLUE]], 3: [...eight.slice(0, 3), eight[4]], 8: eight };
  assert.deepEqual([[coin, empty], [empty, coin], [boat(10), empty], [coin, boat(14)]].map(([a, b]) => isThing(a, b, true)), [true, true, true, true]);
  assert.deepEqual([isThing(boat(8), boat(20), false), isThing(boat(8), boat(20), true)], [true, true], "꼴은 그대로 자리만 옮김");
  for (const [a, b] of [[1, 8], [8, 1], [3, 8], [8, 3], [1, 3]]) assert.equal(isThing(crop(digits[a]), crop(digits[b]), true), false, `${a} 에서 ${b} 로`);
  assert.deepEqual([isThing(coin, empty, false), isThing(empty, coin, false)], [false, true], "하트가 하나 없어짐, 주운 동전이 다시 나옴");
  // 배가 한 장에 14 화소씩 가다 5번 장에 동전을 주움. 왼쪽 위의 하트는 같은 장에 없어짐
  const film = Array.from({ length: 10 }, (x, i) => picture([[20 + i * 14, 190, 20, 20, BLUE], ...(i < 5 ? [[105, 195, 10, 10, GOLD], [12, 12, 10, 10, GOLD]] : [])]));
  assert.deepEqual([busyNear(film, { x: 105, y: 195, w: 10, h: 10 }, 5), busyNear(film, { x: 12, y: 12, w: 10, h: 10 }, 5)], [true, false]);
});

test("이어 찍은 그림: 받침을 놓치고 놀이판 아래로 나간 것은 닿은 것도, 화면 안에서 사라진 것도 아님", () => {
  // 화면(240x240) 가운데의 놀이판(위 20 에서 아래 220). 별이 받침 옆을 지나 놀이판 아래로 나가고, 그 옆에서 받침이 움직임
  const frames = Array.from({ length: 24 }, (x, i) => picture([[40, 20, 160, 200, [60, 70, 90]], [44 + (i % 4) * 6, 190, 40, 8, BLUE], ...(i > 1 && i < 14 ? [[112, 24 + (i - 2) * 16, 8, 8, GOLD]] : [])]));
  assert.deepEqual(happenings(frames, { x: 0, y: 0, w: 10, h: 10 }).filter((e) => e.y > 150 && !/제자리/.test(e.how)), []);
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

test("안내마다 줄이 있어야 함: 목숨, 다시 시작, 일시정지, 이름을 적은 키, 점수 안내가 여럿", () => {
  const guide = ["Press Enter to start", "코인은 10점", "적에 닿으면 목숨이 1 줄어듦", "R 키로 다시 시작", "P 키로 일시정지, 다시 누르면 재개", "Z 키로 쏘아 적을 맞히면 점수 50점"];
  const rows = [{ n: 1, device: "pc", kind: "start", do: { key: "Enter" } }, { n: 2, device: "pc", kind: "score", guide: 2, do: { wait: true } }];
  assert.deepEqual(whats(missingRows(plan(guide, rows), ["pc"]).others), ["PC에서 KeyR 키", "PC에서 KeyP 키", "PC에서 KeyZ 키", "점수나 목숨을 바꾸는 행동(안내 3번)", "점수나 목숨을 바꾸는 행동(안내 6번)"]);
  assert.deepEqual(whats(missingRows(plan(["R 키로 다시 시작"], [], { noStart: true, skip: [{ guide: "score", why: "점수가 없는 게임" }] }), ["phone"]).others), ['안내 1번 "R 키로 다시 시작"']);
  assert.deepEqual(whats(missingRows(plan(["Press X to jump", "A, D 키로 이동", "Space 로 점프"], [], { noStart: true }), ["pc"]).others).slice(0, 4), ["PC에서 KeyX 키", "PC에서 KeyA 키", "PC에서 KeyD 키", "PC에서 Space 키"]);
});

test("한 줄에 조작이 여럿이면 조작마다 나눠 읽음: 시작 키는 시작 줄 하나로, 일시정지와 다시 시작은 따로", () => {
  const pc = (...guide) => { const lost = missingRows(plan(guide, [], { skip: [{ guide: "score", why: "점수가 없는 게임" }] }), ["pc"]); return [lost.starts, lost.others].map((l) => l.map((w) => w.row.do.key || (w.row.do.tap ? "클릭" : w.row.do.drag ? "끌기" : "?"))); };
  for (const [text, starts, others] of [
    ["SPACE: START   P: PAUSE   → : MOVE", ["Space"], ["KeyP", "ArrowRight"]],
    ["SPACE: START P: PAUSE → : MOVE", ["Space"], ["KeyP", "ArrowRight"]],
    ["Space 로 시작, P 키로 일시정지", ["Space"], ["KeyP"]],
    ["Press Space to start / R to restart", ["Space"], ["KeyR"]],
    ["스페이스로 시작하고 다시 시작은 R 키", ["Space"], ["KeyR"]],
    ["S 키로 시작", ["KeyS"], []],
    ["START: SPACE   PAUSE: P", ["Space"], ["KeyP"]],
    ["SPACE   START   P   PAUSE", ["Space"], ["KeyP"]],
    ["R 키로 다시 시작, Enter 로 시작", ["Enter"], ["KeyR"]],
    ["[ENTER] Start  [R] Restart  [ESC] Pause", ["Enter"], ["KeyR", "Escape"]],
    ["Space/Enter: start, Z: shoot", ["Space", "Enter"], ["KeyZ"]],
    ["Space 키를 눌러 시작", ["Space"], []],
    ["화면을 누르거나 Enter 로 시작", ["클릭", "Enter"], []],
    ["PC: Space 로 시작, 모바일: 탭으로 시작", ["Space"], []],
    ["아무 키나 눌러 시작", ["Space"], []],
    ["PRESS A KEY TO START", ["Space"], []],
    ["Click to start. Arrow keys to move left and right", ["클릭"], ["ArrowLeft", "ArrowRight"]],
    ["시작 버튼을 클릭한 뒤 방향키로 좌우 이동", ["클릭"], ["ArrowLeft", "ArrowRight"]],
    ["Space 로 시작, Space 로 점프", ["Space"], ["Space"]],
    ["SPACE → START", ["Space"], []],
    ["ENTER 시작  ← → 이동  P 일시정지", ["Enter"], ["ArrowLeft", "ArrowRight", "KeyP"]],
  ]) assert.deepEqual(pc(text), [starts, others], text);
  assert.deepEqual(pc("게임이 시작되면 방향키로 좌우 이동", "Enter 로 시작"), [["Enter"], ["ArrowLeft", "ArrowRight"]]);
  assert.deepEqual(pc("← → 단추를 탭해 이동", "Enter 로 시작"), [["Enter"], ["?"]], "화면의 단추는 키가 아님");
});

test("확실히 읽지 못한 안내는 없는 조작을 요구하지 않고 한계에 적음", () => {
  const lines = (guide, rows = []) => { const p = plan(guide, rows, { skip: [{ guide: "score", why: "점수가 없는 게임" }] }), lost = missingRows(p, ["pc"]); return { lost, unread: unreadParts(p).map((u) => u.text), p }; };
  const mixed = lines(["시작 Space 일시정지"]);
  assert.deepEqual(whats(mixed.lost.starts), ["PC에서 시작"], "클릭이라고 짐작하지 않음");
  assert.deepEqual(mixed.unread, ["시작 Space 일시정지"]);
  const start = { n: 1, device: "pc", kind: "start", guide: 1, do: { key: "Space" }, expect: "시작됨" };
  assert.deepEqual(lines(["시작 Space 일시정지"], [start]).lost, { starts: [], others: [] }, "시작 줄 하나면 됨");
  assert.deepEqual(whats(lines(["PRESS SPACE"]).lost.starts), ["PC에서 시작"]);
  assert.deepEqual(lines(["PRESS SPACE"], [start]).lost, { starts: [], others: [] }, "들어간 뒤 같은 키를 또 묻지 않음");
  assert.deepEqual(lines(["Space 로 시작, P 키로 일시정지"]).unread, []);
  assert.deepEqual(lines(["Enter 로 시작", "Shift + → : 달리기, Z: 쏘기"]).unread, ["Shift + → : 달리기"], "함께 누르는 조작");
  const { p, state } = made(base, [[shot(lit), shot(lit)]]);
  p.guide = ["시작 Space 일시정지"];
  assert.match(reportText([], p, state, "dir").join("\n"), /### 한계와 사용자 몫\n- 안내 1번에서 [^\n]*"시작 Space 일시정지"/);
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
  assert.equal(wrong({ more: [{ key: "ArrowLeft", ms: 1600 }] }), "");
  assert.match(wrong({ more: [{ key: "ArrowRight" }] }), /저마다 줄을 나눔/);
  assert.match(wrong({ more: [{ drag: [[1, 1], [90, 1]] }] }), /저마다 줄을 나눔/);
  assert.equal(wrong({ kind: "score", at: [10, 10, 80, 30], do: { wait: true }, more: [{ key: "ArrowLeft" }] }), "", "점수 줄의 more 는 다른 조작도 됨");
  assert.match(planProblems(plan([], [row({ device: "phone", do: { tap: [9, 9] }, more: [{ key: "Space" }] })]), ["phone"]).join(), /휴대폰에는 키보드가 없음/);
  assert.match(planProblems(plan([], [row({}), row({})]), ["pc"]).join(), /번호가 겹침/);
  const file = join(tmp, "wide.json");
  writeFileSync(file, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('{"guide": ["점수"], "rows": []}', "utf16le")]));
  assert.deepEqual(readPlan(file).guide, ["점수"]);
  assert.equal(keyOf("KeyZ").key, "z");
});

// 2026-12-28 Windows 세션: 안내는 "왼쪽, 오른쪽 키" 인데 more 에서 거절된 KeyA 를 새 줄로 만들어 결함으로 셈
const STARS = ["탭하거나 Space 로 시작", "왼쪽, 오른쪽 키나 끌기로 움직임", "별을 받으면 1점"];
const keyRow = (key, more) => ({ n: 7, device: "pc", kind: "move", guide: 2, do: { key, ms: 800 }, expect: "왼쪽으로 움직임", ...more });
const refused = (guide, row) => planProblems(plan(guide, [row]), ["pc"]).join("\n");
test("안내에 없는 키의 줄은 받지 않고 지우라고 함. 방향 말은 화살표 키, 글자 키는 안내가 WASD 나 그 글자를 적은 때만", () => {
  assert.match(refused(STARS, keyRow("KeyA")), /^7번 줄: KeyA 는 안내 2번 "왼쪽, 오른쪽 키나 끌기로 움직임"에 없는 키\. [^\n]*이 줄을 지움/);
  assert.equal(refused(STARS, keyRow("ArrowLeft")), "");
  assert.match(refused(STARS, keyRow("KeyA", { guide: undefined })), /^7번 줄: KeyA 는 안내에 없는 키/, "번호가 없으면 모든 안내에 견줌");
  assert.match(refused(STARS, keyRow("KeyA", { guide: 3 })), /없는 키/, "점수만 말한 안내의 번호로 피하지 못함");
  assert.match(refused(STARS, keyRow("ArrowLeft", { guide: 1 })), /안내 2번이 말한 키이니 guide 를 2 로 고침/);
  const more = refused(STARS, keyRow("ArrowLeft", { more: [{ key: "KeyA", ms: 800 }] }));
  assert.match(more, /안내에 있는 다른 키와 다른 입력은 저마다 줄을 나눔\. 안내에 없는 키는 줄로 만들지 말고 more 에서 지움/);
  assert.match(more, /KeyA 는 안내 2번 [^\n]*more 에서 지움/);
  const taken = (text, keys) => keys.split(" ").filter((k) => !refused([text], keyRow(k, { guide: 1 }))).join(" ");
  for (const [text, all, some] of [
    ["WASD 로 이동", "KeyA KeyD ArrowLeft Space", "KeyA KeyD"],
    ["방향키 또는 WASD 로 이동", "KeyA KeyW ArrowLeft ArrowUp Space", "KeyA KeyW ArrowLeft ArrowUp"],
    ["Use arrow keys or WASD to move", "KeyA ArrowLeft KeyJ", "KeyA ArrowLeft"],
    ["A 키로 왼쪽, D 키로 오른쪽", "KeyA KeyD ArrowLeft", "KeyA KeyD"],
    ["왼쪽, 오른쪽으로 움직임", "ArrowLeft KeyA", "ArrowLeft"],
    ["Shift + → : 달리기", "ArrowRight ShiftLeft KeyD", "ArrowRight ShiftLeft"],
    ["방향키로 좌우 이동", "ArrowLeft ArrowUp KeyA", "ArrowLeft ArrowUp"],
    ["끌어서 움직임", "ArrowLeft KeyA", ""],
    ["아무 키나 누르면 점프", "KeyA Space", "KeyA Space"],
  ]) assert.equal(taken(text, all), some, text);
});

test("안내에서 키를 읽지 못했으면 막지 않음: 그림 글자, 다른 언어, 번호 키, 붙여 적은 글자, 안내가 없는 게임", () => {
  for (const [text, key] of [["⌨ 로 이동", "ArrowLeft"], ["キーで移動", "KeyA"], ["1, 2 키로 무기 바꾸기", "Digit1"], ["AD 키로 이동", "KeyA"], ["A D: 이동", "KeyA"], ["press a to jump", "KeyA"], ["Flechas para mover", "ArrowLeft"], ["화면을 눌러 점프", "Space"], ["별 받기", "KeyA"]]) assert.equal(refused([text], keyRow(key, { guide: 1 })), "", text);
  assert.equal(refused([], keyRow("KeyA", { guide: undefined })), "");
  assert.equal(refused(["별을 받으면 1점"], keyRow("ArrowLeft", { guide: 1 })), "");
});

test("시작 키를 찾으려고 Space 와 Enter 를 눌러 보는 줄은 안내에 없어도 받고, 다른 키의 시작 줄과 안내에 없는 멈춤 키는 받지 않음", () => {
  const start = (key, guide = ["화면을 탭해 시작"]) => refused(guide, keyRow(key, { kind: "start", guide: 1 }));
  for (const key of ["Space", "Enter"]) assert.equal(start(key), "", key);
  assert.match(start("KeyS"), /없는 키/);
  assert.equal(start("KeyS", ["S 키로 시작"]), "");
  const again = ["R 키로 다시 시작", "P 키로 일시정지"];
  assert.equal(refused(again, keyRow("KeyR", { guide: 1 })), "");
  assert.match(refused(again, keyRow("Escape", { guide: 2 })), /없는 키/);
  assert.match(refused(again, keyRow("KeyP", { guide: 1 })), /guide 를 2 로 고침/);
});

test("안내가 말한 방향은 안내가 적은 키의 줄로만 채움", () => {
  const lost = (guide, key) => missingRows(plan([guide], [keyRow(key, { guide: 1 })], { noStart: true, skip: [{ guide: "score", why: "점수가 없는 게임" }] }), ["pc"]).others.map((w) => w.row.do.key);
  assert.deepEqual(lost("왼쪽 키로 이동", "KeyA"), ["ArrowLeft"]);
  assert.deepEqual(lost("왼쪽 키로 이동", "ArrowLeft"), []);
  assert.deepEqual(lost("방향키 또는 WASD 로 좌우 이동", "KeyA"), ["ArrowRight"]);
});

test("기기를 줄이려면 그 기기 하나를 말한 사용자의 말이 있어야 함", () => {
  assert.equal(narrowProblem(["phone", "pc"]), "");
  assert.match(narrowProblem(["phone"]), /--because/);
  assert.match(narrowProblem(["phone"], "휴대폰이랑 PC 둘 다에서 하는 게임이야"), /PC 도 말하고 있음/);
  assert.match(narrowProblem(["phone"], "휴대폰이랑 PC 둘 다에서 하는 게임이야. 고치지는 말고 알려만 줘"), /PC 도 말하고 있음/);
  assert.match(narrowProblem(["phone"], "폰하고 PC 에서 하는 건데 고치지 말고 결함만 말해 줘"), /PC 도 말하고 있음/);
  assert.match(narrowProblem(["phone"], "works on phone and desktop, just tell me, do not fix"), /PC 도 말하고 있음/);
  assert.match(narrowProblem(["phone"], "내가 폰이랑 컴퓨터용으로 만든 게임이야"), /PC 도 말하고 있음/);
  assert.match(narrowProblem(["phone"], "게임 한번 해 봐"), /휴대폰 이야기가 없음/);
  for (const said of ["휴대폰 게임이야", "PC 는 빼고 폰만 봐 줘", "just the phone, not the desktop", "PC 도 되지만 이번에는 휴대폰에서만 봐", "phone only, desktop later"]) assert.equal(narrowProblem(["phone"], said), "", said);
  assert.equal(narrowProblem(["pc"], "PC 에서만 하는 게임"), "");
});

// ---------- 판정 ----------
const seen = (changed, more = {}) => ({ way: { name: "ㄱ", kind: "move" }, j: { changed, moved: [], runs: 2, hits: changed ? 2 : 0, share: 0.1, where: { x: 1, y: 1, w: 9, h: 9 }, ...more }, tried: [] });
const pressed = (row, changed, more) => ({ main: seen(changed, more), row: { n: 1, device: "pc", kind: "move", do: { key: "ArrowLeft" }, code: "123", before: "가운데", after: "왼쪽", verdict: "됨", ...row }, code: "123", sheets: [{ file: "a.jpg", code: "123" }], ways: [seen(changed, more)], tried: ["ㄱ"], changed });
test("판정이 잰 것과 맞지 않으면 돌려보냄", () => {
  const no = (...a) => verdictProblem(pressed(...a));
  assert.equal(no({}, true), "");
  assert.equal(no({ verdict: "결함" }, false), "");
  assert.match(no({}, false), /앞뒤가 그대로라 됨 이 아님/);
  assert.match(no({ verdict: "결함" }, true), /because/);
  assert.equal(no({ verdict: "결함", because: "키를 놓아도 계속 움직임" }, true), "");
  assert.match(no({ code: "124" }, true), /CODE 와 다름/);
  assert.doesNotMatch(no({ code: "124" }, true), /123/, "CODE 를 알려 주지 않음");
  assert.equal(no({ code: "555, 123" }, true), "", "더 본 그림의 숫자가 섞여도 됨");
  assert.match(no({ code: undefined }, true), /그림 1장을 열고/);
  assert.match(no({ after: "" }, true), /before 와 after/);
  assert.match(no({}, null), /기계가 가르지 못한/);
  assert.match(no({}, true, { moved: [{ dx: 80, dy: 0 }, { dx: 78, dy: 1 }] }), /반대쪽/);
  assert.match(no({ verdict: "확인하지 못함", because: "조준이 안 맞음" }, false), /방법이 셋 이상/);
  assert.equal(verdictProblem({ ...pressed({ verdict: "확인하지 못함", because: "조준이 안 맞음" }, false), tried: ["ㄱ", "ㄴ", "ㄷ"] }), "");
  assert.match(measuredWords(pressed({}, true, { moved: [{ dx: -80, dy: 1 }] })), /옮겨 간 쪽: 왼쪽 80 화소/);
});
// 2026-12-28 macOS 세션: 연 그림에는 점수가 2 까지만 있는데 "점수 3" 이라고 적음. 다른 세션은 가운데 있는 받침을 왼쪽에 있다고 적음
test("앞뒤 칸: 바뀐 숫자, 옮겨 간 거리, 그대로인 줄은 잰 것으로 채우고 모델이 적은 값을 쓰지 않음. 가르지 못한 것은 모델이 적음", () => {
  const score = watched({ verdict: "됨", at: [1, 1, 9, 9], code: "1", before: "점수 0", after: "점수 3" }, { changes: [8, 13, 30], held: 5 }), went = (...dx) => ({ moved: dx.map((v) => ({ dx: v, dy: 0 })) });
  assert.deepEqual(cellsOf(score), ["0번 장부터 5번 장까지 숫자가 그대로", "3번 바뀜(바뀐 숫자가 보인 장 8, 13, 30)"], "별이 숫자를 가린 6, 7번 장은 그대로라고 하지 않음");
  assert.deepEqual(cellsOf(pressed({}, true, went(-144, -140))), ["조작하기 전 자리", "왼쪽 144 화소 / 왼쪽 140 화소 옮겨 감"]);
  assert.deepEqual(cellsOf(pressed({}, true, went(-144, -144)))[1], "왼쪽 144 화소 옮겨 감");
  assert.deepEqual(cellsOf(pressed({ verdict: "결함" }, false)), ["조작하기 전", "조작하기 전과 같음"]);
  assert.deepEqual([cellsOf(pressed({ kind: "start" }, false)), cellsOf(pressed({ kind: "start" }, true))], [["처음 화면", "처음 화면 그대로"], ["처음 화면", ""]]);
  for (const [o, why] of [[pressed({}, true, went(-144, 60)), "판마다 다른 쪽"], [pressed({}, true), "거리를 재지 못함"], [pressed({}, false, { veiled: true }), "가렸을 수 있음"], [pressed({}, null), "가르지 못함"], [watched({ verdict: "결함" }, {}), "그대로인 점수의 숫자"], [{ ...pressed({}, true, went(-9)), left: "http://x/" }, "떠난 줄"]]) assert.deepEqual(cellsOf(o), ["", ""], why);
  const bare = { before: undefined, after: undefined };
  assert.equal(verdictProblem(pressed({ ...bare, key: 1 }, true, went(-144, -144))), "", "채운 칸은 묻지 않음");
  assert.match(verdictProblem(pressed({ ...bare, kind: "start" }, true)), /^after 에 /);
  const state = { target: "x", devices: { pc: {} }, enter: {}, errors: [] }, text = reportText([score], plan([], [score.row]), state, "dir").join("\n");
  assert.match(text, /\| 0번 장부터 5번 장까지 숫자가 그대로 \| 3번 바뀜\(바뀐 숫자가 보인 장 8, 13, 30\) \|/);
  assert.doesNotMatch(text, /점수 3/);
});
// 2026-12-28 세션: 두 번 하고 다른 방법 세 가지를 해 본 줄의 뒤 그림에 "타이틀 그대로(3번 모두)" 라고 적음
test("앞뒤 그림의 칸에 적은 횟수가 해 본 횟수와 다르면 돌려보내고, 줄이나 장의 번호는 횟수로 보지 않음", () => {
  const no = (after, more) => verdictProblem({ ...pressed({ kind: "start", after, verdict: "결함", because: "안내와 다른 화면" }, true), ...more });
  for (const after of ["타이틀 그대로(3번 모두)", "3회 다 그대로", "그대로. 5번 다."]) assert.match(no(after), /횟수나 시간과 다름. 그 말을 지우고/, after);
  for (const after of ["타이틀 그대로(2번 모두)", "3번 줄과 같음", "3번 다시 봐도 그대로", "점수 3", "12번 장 모두 그대로"]) assert.equal(no(after), "", after);
  assert.equal(no("3번 모두 멈춤", { hung: 3, froze: true }), "", "멈춘 판의 수");
});
test("모델이 여는 그림의 긴 변은 2000 화소를 넘지 않음", () => {
  const long = (spec) => { const s = sheetSize(spec); return Math.max(s.width, s.height); }, cells = (n) => Array(n);
  for (const wide of [true, false]) for (let n = 1; n <= 20; n++) assert.ok(long({ ...closeShape(wide, n), strip: 70, cells: cells(n) }) <= OPEN_SIDE, `${wide} ${n}`);
  const over = sheetSize({ across: 4, w: 260, h: 400, strip: 70, cells: cells(16) });
  assert.deepEqual([over.width, over.height, Math.floor(over.height * over.scale)], [1100, 2082, 2000], "칸을 잘못 정해도 줄여서 냄");
  assert.equal(OPEN_SIDE, 2000);
  for (const d of Object.values(DEVICES)) assert.ok(Math.max(d.width, d.height) + 44 <= OPEN_SIDE, "눈금 그림");
});
test("다시 재어 갈리는 줄은 바뀜 도 그대로 도 아니고, 근거를 적어 확인하지 못함 으로 둘 수 있음", () => {
  const cols = 10, rows = 10, on = (...cells) => Array.from({ length: 100 }, (x, i) => (cells.indexOf(i) >= 0 ? "1" : "0")).join(""), none = on(), hit = on(44, 45, 46), far = on(81, 82, 83);
  const verdicts = (dids, stills) => probeVerdicts(dids.map((d) => [d]), stills.map((d) => [d]), [none], cols, rows)[0];
  assert.equal(verdicts([hit, hit], [none, none]), true);
  assert.equal(verdicts([hit, none], [none, none]), null, "한 번만 바뀜");
  assert.equal(verdicts([hit, far], [none, none]), null, "번번이 다른 자리");
  assert.equal(verdicts([hit, none], [none, hit]), false, "두기만 한 판에서도 바뀐 자리");
  assert.equal(probeVerdicts([[hit], [none]], [[none]], [none], cols, rows, true)[0], false, "무작위 게임에서 한 번뿐인 것은 잡음");
  assert.equal(probeVerdicts([[hit], [hit]], [[none]], [none], cols, rows, true)[0], true);
  const way = { id: "w", device: "pc", kind: "move", acts: [{ key: "ArrowLeft", ms: 800 }] }, run = (active) => ({ ok: true, active, last: active, cols, rows, scale: 1 });
  const seenIn = (...runs) => judge(way, { devices: { pc: { drawn: 100 } }, enter: {}, runs: { w: runs.map(run) }, controls: { [controlId(way)]: [run(none), run(none)] } }).changed;
  assert.deepEqual([seenIn(hit, hit), seenIn(none, none), seenIn(hit, none, none), seenIn(hit, hit, none)], [true, false, null, null]);

  const split = pressed({ verdict: "확인하지 못함", because: "세 번 가운데 한 번만 움직임" }, null, { split: true, runs: 3, hits: 1 });
  assert.equal(verdictProblem(split), "");
  assert.match(measuredWords(split), /3번 가운데 1번만 바뀌어/);
  const torn = pressed({ verdict: "결함" }, false);
  torn.ways[0].tried = [{ name: "ㄴ", changed: null }];
  assert.match(verdictProblem(torn), /잴 때마다 갈렸음/);
  assert.match(measuredWords(torn), /ㄴ 때는 잴 때마다 달라 가르지 못함/);
});
const watched = (row, { changes = [], events = [], tried = ["ㄱ"], blank = false, other = [], held = 0 }) => {
  const d = { other, way: { name: "ㄱ" }, runs: [{ every: 200, events }], shown: { every: 200, events, score: { held } }, changes, events, frames: 60, blank, noisy: false, sheets: [] };
  return { row: { n: 1, device: "pc", kind: "score", do: { wait: true }, code: "1", before: "0", after: "0", ...row }, code: "1", sheets: [], ways: [d], main: d, tried, changed: changes.length > 0 };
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
  assert.match(no({ verdict: "확인하지 못함", because: "잘 모르겠음 셋 다" }, three), /결함을 가리킴[^]*11번 장/);
  assert.match(no({ verdict: "확인하지 못함" }, { events }), /결함을 가리킴/, "방법을 더하라고 하기 전에 볼 장을 알려 줌");
  assert.match(no({ verdict: "확인하지 못함", because: "11번 장은 배경이 깜빡인 것" }, three), /놀아 본 뒤에만 됨[^]*\{"play": true\}/, "방법이 셋이어도 놀아 보지 않았으면 받지 않음");
  assert.equal(no({ verdict: "확인하지 못함", because: "11번 장은 배경이 깜빡인 것", more: [{ play: true }] }, { events }), "");
  const touch = (frame, lit) => ({ frame, x: 238, y: 837, to: [238, 877], touch: true, lit, how: "닿는 자리에서 사라짐" }), met = { ...three, events: [...events, touch(20, false), touch(36, true), touch(50, true)] };
  const unsure = { more: [{ play: true }], verdict: "확인하지 못함", because: "11번, 36번, 50번 장에 닿는 장면이 찍히지 않음" };
  assert.match(no(unsure, met), /점수 자리가 내내 그대로인데[^]*20번 장 \(238, 837\), 36번 장 \(238, 837\)[^]*"saw": \{"20": [^]*"36": [^]*"50": /, "장 번호를 뭉뚱그려 적은 것으로는 받지 않음");
  assert.match(no({ ...unsure, saw: { 20: "별이 아래 끝으로 나감", 36: "별이 받침 옆으로 지나감" } }, met), /"saw": \{"50": /);
  assert.equal(no({ ...unsure, saw: { 20: "별이 아래 끝으로 나감", 36: "별이 받침 옆으로 지나감", 50: "다른 별과 겹쳐 보임" } }, met), "");
  assert.deepEqual([[20, 36, 50], [36, 50, 60]].map((all, i) => touchesOf([...all, 70].map((f) => touch(f, i ? f === 70 : false))).map((t) => t.frame)), [[20, 36, 50], [36, 50, 70]], "번쩍인 장을 먼저 고르고, 나머지 장도 버리지 않음");
  assert.equal(no({ verdict: "결함", frame: 36 }, met), "");
});

test("점수 줄: 빈 자리나 잘못 짚은 자리로는 결함을 받지 않고, 결함에는 띠에서 읽은 앞뒤 숫자를 적게 함", () => {
  const events = [{ frame: 7, x: 5, y: 5, to: [5, 9], touch: true, lit: true, how: "닿는 자리에서 사라짐" }], other = [{ x: 190, y: 330, w: 60, h: 36, frame: 8 }], bug = { at: [236, 372, 90, 36], verdict: "결함", frame: 7, because: "받침이 번쩍이는데 점수가 그대로임" }, no = (...a) => verdictProblem(watched(...a));
  assert.match(no(bug, { events, blank: true }), /점수 자리\(at\)에 글자가 없음/);
  assert.match(measuredWords(watched(bug, { events, blank: true, other })), /글자가 없음[^]*\[190, 330, 60, 36\]/);
  for (const verdict of ["결함", "확인하지 못함"]) assert.match(no({ ...bug, verdict }, { events, other }), /잘못 짚은 듯함[^]*\[190, 330, 60, 36\][^]*at 을 그 자리로 고치고/);
  assert.equal(no({ ...bug, other: "남은 시간 막대이고 점수가 아님" }, { events, other }), "", "다른 것이라고 적으면 받음");
  assert.match(no({ ...bug, before: "빈 자리", after: "7번 장도 빈 자리" }, { events }), /읽은 숫자를 before 와 after 에/);
  assert.match(no({ ...bug, because: undefined, before: "점수 0", after: "점수 1" }, { events }), /다름/);
  assert.equal(no({ ...bug, before: "6번 장 점수 0", after: "8번 장 점수 0" }, { events }), "");
});

test("점수 줄: 꼭 열 그림은 한 장이고, 숫자가 바뀐 것을 본 뒤에는 다른 방법을 하지 않음. 보지 않은 기기는 보고 첫머리에 적음", () => {
  const row = { n: 1, device: "pc", kind: "score", guide: 1, do: { wait: true }, more: [{ key: "ArrowLeft" }], at: [10, 10, 80, 30], expect: "받으면 1점", verdict: "됨", before: "0", after: "1" };
  const p = plan(["받으면 1점"], [row], { noStart: true }), run = (changes, events, sheets) => ({ ok: true, events, frames: 60, every: 200, score: { changes }, sheets });
  const pictures = (name) => [{ file: `${name}-look.jpg`, code: "111", must: true }, { file: `${name}-1.jpg`, code: "222" }, { file: `${name}-2.jpg`, code: "333" }];
  const device = { boot: 0, play: { x: 0, y: 0, w: 9, h: 9 }, drawn: 9 }, state = { target: "x", left: { devices: ["phone"], because: "PC 게임이야" }, devices: { pc: device }, enter: { pc: { ok: true, acts: [] } }, runs: {}, controls: {}, probes: {}, sheets: {}, errors: [] };
  const [first, second] = waysOf(row, p, state), hit = [{ frame: 7, x: 1, y: 1, how: "사라짐" }];
  state.runs = { [first.id]: [run([], [], pictures("a")), run([], [])], [second.id]: [run([], hit, pictures("b")), run([], hit)] };
  const still = outcome(row, p, state);
  assert.deepEqual([still.code, still.main.way.id, still.sheets.map((s) => s.file), still.extra.length], ["111", second.id, ["b-look.jpg"], 2]);
  assert.match(verdictProblem({ ...still, row: { ...row, code: "111", verdict: "확인하지 못함" } }), /결함을 가리킴[^]*7번 장/);
  state.runs = { [first.id]: [run([9], hit, pictures("a"))] };
  const scored = outcome(row, p, state);
  assert.deepEqual([scored.changed, scored.sheets.length, verdictProblem({ ...scored, row: { ...row, code: "111" } })], [true, 1, ""]);
  state.enter = {};
  nextWork(p, state).put({ ok: true, acts: [] });
  assert.equal(nextWork(p, state), null, "남은 방법을 하지 않음");
  assert.equal(reportText([scored], p, state, "dir")[2], '보지 않은 기기: 휴대폰. 사용자의 말로 적은 까닭: "PC 게임이야"');
});

test("점수, 목숨, 이기고 지는 안내는 건너뛸 수 없고, 놀아 볼 줄을 알려 줌. 숫자의 이름만 있는 글과 다시 하는 법은 규칙이 아님", () => {
  for (const text of ["별을 받으면 1점", "Lose a life when hit", "적에 닿으면 짐", "모두 깨면 승리", "세 번 놓치면 게임 오버, R 키로 다시 시작", "Reach the flag to win"]) assert.equal(isRule(text), true, text);
  for (const text of ["점수 0", "BEST SCORE: 12", "♥ 목숨 3", "좌우 키로 움직이기", "길잡이 보이기", "잠시 뒤 사라집니다", "게임 오버 뒤 R 키로 다시 시작", "Press Enter to start", undefined]) assert.equal(isRule(text), false, String(text));
  const skip = (guide, ...skips) => planProblems(plan(guide, [], { skip: skips }), ["pc"]).join("\n"), why = "정밀 조작은 재기 어려움";
  assert.match(skip(["방향키로 이동", "별을 받으면 1점"], { guide: 2, why }), /안내 2번 "별을 받으면 1점"[^]*놀아 보기 전에는 넘기지 않음[^]*\{"play": true\}/);
  assert.match(skip(["별을 받으면 1점"], { guide: "score", why }), /안내 1번/);
  assert.match(skip(["닿으면 게임 오버"], { guide: 1, why }), /안내 1번/);
  assert.equal(skip(["방향키로 이동", "점수 0", "닿으면 게임 오버"], { guide: 1, why }, { guide: 2, why }, { guide: "score", why }), "");
  for (const none of ["없음", "해당 없음", "-", "none", "N/A", "", undefined]) {
    assert.match(skip(["방향키로 이동"], { guide: 1, why: none }), /안내 1: why 에 까닭이 없음[^\n]*skip 에서 지우고 run 을 다시 실행/, String(none));
    assert.equal(missingRows(plan(["R 키로 다시 시작"], [], { noStart: true, skip: [{ guide: 1, why: none }, { guide: "score", why: "점수가 없는 게임" }] }), ["pc"]).others.length, 1, String(none));
  }
  assert.equal(skip(["제목"], { guide: 1, why: "제목 글자라 누를 조작이 없음" }), "");
  const [score, end] = missingRows(plan(["별을 받으면 1점", "세 번 놓치면 게임 오버"], [], { noStart: true }), ["pc"]).others.map((w) => w.row);
  assert.deepEqual([score.do, typeof score.at, end.do, end.at, end.guide], [{ play: true }, "string", { play: true }, undefined, 2]);
  assert.deepEqual(whats(missingRows(plan(["닿으면 게임 오버"], [{ n: 1, ...end, guide: 1 }], { noStart: true }), ["pc"]).others), ["점수나 목숨을 바꾸는 행동"], "숫자 자리를 보지 않는 줄은 점수를 본 것이 아님");
  const shape = (row, guide = ["닿으면 게임 오버"]) => planProblems(plan(guide, [{ n: 1, device: "pc", expect: "끝남", guide: 1, ...row }]), ["pc"]).join("\n");
  assert.equal(shape({ kind: "score", do: { play: true } }), "", "이기고 지는 줄은 숫자 자리가 없어도 됨");
  assert.match(shape({ kind: "score", do: { play: true } }, ["받으면 1점"]), /숫자 자리/);
  assert.match(shape({ kind: "move", do: { play: true } }), /가운데 하나/);
});

test("놀아 보기: 그 기기의 move 줄 조작을 판마다 다르게 되풀이함. 일시정지와 게임을 멈추게 한 것은 빼고, 세 판 동안 그대로일 때만 끝까지 놂", () => {
  const row = { n: 9, device: "pc", kind: "score", guide: 1, do: { play: true }, at: [10, 10, 80, 30], secs: 10, expect: "받으면 1점" }, move = (n, act, more) => ({ n, device: "pc", kind: "move", guide: 2, do: act, expect: "움직임", ...more });
  const left = move(1, { key: "ArrowLeft", ms: 800 }), right = move(2, { key: "ArrowRight", ms: 800 }), pause = move(3, { key: "KeyP" }), hang = move(4, { key: "KeyX" }), pull = move(5, { drag: [[400, 700], [600, 700]] }), phone = { ...pull, n: 6, device: "phone" };
  const p = plan(["받으면 1점", "방향키로 이동, P 키로 일시정지"], [row, left, right, pause, hang, pull, phone], { noStart: true }), box = { x: 400, y: 80, w: 400, h: 640 };
  const state = { devices: { pc: { play: box } }, enter: { pc: { ok: true, acts: [] } }, runs: {}, controls: {}, probes: {}, sheets: {} };
  state.runs[waysOf(hang, p, state)[0].id] = [{ ok: false, hung: true }];
  const [way] = waysOf(row, p, state), kinds = (acts) => [...new Set(acts.map((a) => a.key || Object.keys(a)[0]))].sort();
  assert.deepEqual(way.play.controls, [left.do, right.do, pull.do]);
  assert.match(way.name, /^놀아 보기\(왼쪽 키[^]*오른쪽 키[^]*끌기 되풀이, 10초\)$/);
  const rounds = Array.from({ length: PLAYS }, (x, i) => playActs(way.play, i)), long = (acts) => acts.reduce((n, a) => n + a.ms, 0);
  for (const acts of rounds) { assert.deepEqual(kinds(acts), ["ArrowLeft", "ArrowRight", "drag", "wait"]); assert.ok(long(acts) >= 10000 && long(acts) < 13000, String(long(acts))); }
  assert.deepEqual([rounds[0][0], new Set(rounds.map((r) => JSON.stringify(r))).size], [{ wait: true, ms: 3000 }, PLAYS]);
  const swept = rounds[0].find((a) => a.drag).drag.map(([x]) => x);
  assert.ok(Math.min(...swept) < 440 && Math.max(...swept) > 760, "끌기는 놀이판의 끝에서 끝까지 감");
  assert.deepEqual(kinds(playActs({ controls: [], box, secs: 10 }, 1)), ["tap", "wait"], "move 줄이 없으면 화면 여러 곳을 누름");
  const only = { ...p, rows: [row] }, [alone] = waysOf(row, only, state), done = (n, changes) => { state.runs[alone.id] = Array.from({ length: n }, () => ({ ok: true, events: [], score: { changes } })); return nextWork(only, { ...state, enter: state.enter }); };
  state.enter.pc.key = undefined;
  nextWork(only, state).put({ ok: true, acts: [] });
  assert.deepEqual([Boolean(done(PLAYS - 1, [])), done(PLAYS, []), done(1, [5])], [true, null, null]);
});

test("report 의 출력은 보낼 글 뒤, 맨 마지막 줄에 할 일을 적음. 앞에는 두지 않고, 파일 안내는 한 곳에만 둠", () => {
  const state = { target: "x", devices: {}, enter: {}, runs: {}, controls: {}, probes: {}, sheets: {}, errors: [] }, text = reportText([], plan([], []), state, "dir");
  const out = sendLines(text, "dir/report.md"), all = out.join("\n"), from = out.indexOf("[보낼 글]"), to = out.indexOf("[보낼 글 끝]");
  assert.deepEqual(out.slice(from + 1, to), text, "두 표지 사이는 보고 글 그대로");
  assert.equal(to, out.length - 2, "보낼 글 뒤에는 할 일 한 줄만");
  assert.match(out.at(-1), /^\[지금 할 일\] 사용자는 이 출력을 보지 못함[^\n]*글자 그대로[^\n]*잰 것[^\n]*첫 줄은 "## play-qa 결과" 로 시작[^\n]*마지막 줄은 "- 그림:[^\n]*원인 추정[^\n]*아무 글도 쓰지 않음$/);
  assert.ok(text[0].startsWith("## play-qa 결과") && text.at(-1).startsWith("- 그림: "));
  assert.doesNotMatch(out.slice(0, from + 1).join("\n"), /답으로 보냄/);
  assert.equal(all.split("report.md").length, 2);
  assert.match(sendLines(["## play-qa 결과: 실제 결함 10건"], "f").at(-1), /고칠 요청이면 SKILL\.md 의 수정 루프를 먼저 함/);
});

test("놀아 봐도 받지 못한 줄은 몇 판을 놀았는지와 함께 확인하지 못함 으로 나가고, 닿은 장이 있으면 결함으로 나감", () => {
  const row = { n: 1, device: "pc", kind: "score", guide: 1, do: { play: true }, at: [10, 10, 80, 30], expect: "받으면 1점", before: "0", after: "0", code: "111" }, p = plan(["받으면 1점"], [row], { noStart: true });
  const state = { target: "x", devices: { pc: { play: { x: 0, y: 0, w: 900, h: 700 }, drawn: 100 } }, enter: { pc: { ok: true, acts: [] } }, runs: {}, controls: {}, probes: {}, sheets: {}, errors: [] }, [way] = waysOf(row, p, state);
  const seen = (events, verdict) => {
    state.runs[way.id] = [events, [], []].map((e, i) => ({ ok: true, events: e, frames: 100, every: 200, score: { changes: [] }, ...(i ? {} : { sheets: [{ file: "a-look.jpg", code: "111", must: true }] }) }));
    Object.assign(row, { frame: undefined, because: undefined, ...verdict });
    const o = outcome(row, p, state), problem = verdictProblem(o);
    return { problem, text: problem ? "" : reportText([o], p, state, "dir").join("\n") };
  };
  const missed = seen([], { verdict: "확인하지 못함", because: "떨어지는 별을 하나도 받지 못함" });
  assert.equal(missed.problem, "");
  assert.match(missed.text, /실제 결함: 0건[^]*1번 줄 확인하지 못함: 떨어지는 별을[^\n]*잰 것: 3판, 모두 60초를 놀아 봄\. [^\n]*장 0개[^\n]*놀아 보기\(/);
  assert.match(seen([], { verdict: "결함", frame: 5 }).problem, /찾지 못했으면 결함이 아니라 확인하지 못함/);
  const touch = [{ frame: 40, x: 300, y: 600, to: [300, 640], touch: true, lit: true, how: "닿는 자리에서 사라짐" }];
  assert.match(seen(touch, { verdict: "확인하지 못함", because: "정밀 조작이라 재기 어려움" }).problem, /결함을 가리킴[^]*40번 장/);
  const bug = seen(touch, { verdict: "결함", frame: 40 });
  assert.equal(bug.problem, "");
  assert.match(bug.text, /실제 결함: 1건[^]*놀아 보기\([^\n]*40번 장/);
});

// 2026-12-28 세션: 12초씩 3판을 놀고 because 에 "3판 36초씩" 이라고 적은 것이 근거로 나감. 앞 세션들에도 "3판 각 60초"(실제 20초)가 있음
test("놀아 본 판의 수와 시간은 스크립트가 적음: because 에 있으면 돌려보내고, before 와 after 에는 잰 값과 다를 때만 돌려보냄", () => {
  const events = [{ frame: 7, x: 5, y: 5, how: "제자리에서 색이나 꼴이 바뀜" }], row = { verdict: "결함", frame: 7 };
  const no = (more, runs = 3, secs = 12) => { const o = watched({ ...row, ...more }, { events }); o.main.way.secs = secs; o.main.runs = Array(runs).fill(o.main.runs[0]); return verdictProblem(o); };
  for (const because of ["3판 36초씩 놀아 본 장 중 별이 닿음", "3판 각 60초 놀아 봤는데 점수가 0 그대로", "별이 닿아 사라짐. 3판 모두 같음", "세 판 내내 점수가 0", "20초 한 판에서 별이 닿음", "휴대폰 3판/60초에서 별이 닿음", "3판을 놀았지만 점수가 0", "60초 동안 놀아 봤는데 점수가 0"]) {
    assert.match(no({ because }), /because 에 적은 "[^"]+" 은 놀아 본 판의 수나 시간/, because);
    assert.match(no({ because: "별이 닿아 사라짐", verdict: "확인하지 못함", again: because, more: [{ play: true }] }), /again 에 적은/, because);
    assert.equal(no({ because, verdict: "됨" }, 3).includes("놀아 본 판"), false, "보고에 나가지 않는 글");
  }
  for (const because of ["7번 장에서 별이 닿았는데 점수 0", "별이 닿는 장(7, 13, 32)에서 점수는 0 그대로", "같은 판에서 오른쪽 키(5번 줄)는 움직임", "무입력 판에서도 막대 위치가 판마다 달라짐", "2번째 판에서 점수 1", "왼쪽 키 0.8초와 2.0초 두 번 모두 움직이지 않음", "장 사이가 0.2초라 닿는 순간이 없음", "1판을 깨고 2판으로 넘어갔는데 점수 0", "두 발판 사이로 떨어짐", "3초 동안 초록으로 바뀜"]) assert.equal(no({ because }), "", because);
  for (const after of ["점수 0 그대로(3판 모두)", "점수 0 (3판 36초 내내 그대로)", "점수 0 (12초씩 3판)", "점수 0, 2번째 판도 0", "점수 0. 1판을 깨고 나온 화면"]) assert.equal(no({ after }), "", after);
  for (const after of ["점수 0 (5판 모두)", "점수 0 (3판 36초씩)", "점수 0 (3판 각 60초)", "점수 0 (3판 60초)", "점수 0 (36초씩 3판)", "두 판 다 점수 0"]) assert.match(no({ after }), /횟수나 시간과 다름/, after);
  assert.equal(no({ before: "0 (20초 한 판)" }, 3, 20), "", "판마다의 시간");
});
test("닿은 장마다 적는 saw 에도 놀아 본 판의 수와 시간을 적지 못하게 함", () => {
  const met = { events: [{ frame: 36, x: 238, y: 837, to: [238, 877], touch: true, lit: true, how: "닿는 자리에서 사라짐" }] };
  const no = (saw) => verdictProblem(watched({ verdict: "확인하지 못함", because: "닿는 장면이 찍히지 않음", more: [{ play: true }], saw: { 36: saw } }, met));
  assert.match(no("3판 각 60초 동안 별이 옆으로 지나감"), /saw 에 적은 "3판 각 60초"/);
  assert.equal(no("별이 받침 옆으로 지나감"), "");
});

// 2026-12-28 macOS Codex 세션: 별이 받침에 닿아 사라진 장을 짚어 주었는데 그 장에 새로 나온 다른 별을 보고 "떨어진 위치" 라고 적어, 심은 결함(점수 0 그대로)이 보고에서 조용히 빠짐
/** 두 기기의 점수 줄. films 는 기기마다 세 판에서 잰 [사라진 장들], changes 는 숫자가 바뀐 장 */
function unsure(films, rows = [{}, {}], changes = []) {
  const box = { x: 0, y: 0, w: 700, h: 700 }, acts = [{ key: "Space", ms: 250 }], base = { kind: "score", guide: 1, do: { play: true }, at: [195, 330, 75, 40], expect: "별을 받으면 1점", before: "점수 0", after: "점수 0", verdict: "확인하지 못함", because: "별이 막대와 닿은 뒤 사라지는 모습은 확인되지 않음" };
  const p = plan(["별을 받으면 1점"], ["phone", "pc"].map((device, i) => ({ ...base, n: 8 + i, device, code: "111", ...rows[i] })), { noStart: true });
  const state = { target: "x", devices: { phone: { play: box, drawn: 100 }, pc: { play: box, drawn: 100 } }, enter: { phone: { ok: true, acts, play: box }, pc: { ok: true, acts, play: box } }, runs: {}, controls: {}, probes: {}, sheets: {}, errors: [] };
  p.rows.forEach((row, i) => {
    const events = films[i].map((frame) => ({ frame, x: 358, y: 841, to: [358, 895], touch: true, lit: false, how: "닿는 자리에서 사라짐" }));
    state.runs[waysOf(row, p, state)[0].id] = [0, 1, 2].map((k) => ({ ok: true, events: k ? [] : events, frames: 144, every: 200, score: { changes, held: 5 }, ...(k ? {} : { sheets: [{ file: `${row.device}-look.jpg`, code: "111", must: true }] }) }));
  });
  const outs = () => doubt(p.rows.map((r) => freshen(outcome(r, p, state), state)), state), problems = () => outs().map(verdictProblem);
  return { p, state, problems, ask: () => { const all = outs(), sent = all.filter((o) => verdictProblem(o) && verdictProblem(o) === o.recheck); noteDoubt(sent, state); return sent.length; }, text: () => reportText(outs(), p, state, "dir").join("\n") };
}
const FAR = { saw: { 7: "별이 점수 표시줄 오른쪽 위에 있어 플레이어와 닿지 않음", 13: "별이 플레이어와 떨어진 위치에 있음", 31: "별이 플레이어와 떨어진 위치에 있음" } };
test("닿아 사라진 장이 여럿인데 확인하지 못함 으로 끝난 점수 줄은 결함 수에 넣지 않고, 보고 맨 위에 직접 확인할 것으로 냄", () => {
  const f = unsure([[7, 13, 31], [7, 13, 31]], [FAR, FAR]), text = f.text();
  assert.match(text, /^## play-qa 결과: 실제 결함 0건\n\n먼저 직접 확인할 것\(결함 수에 넣지 않음\)\n- \*\*휴대폰: 잰 것은 점수나 목숨 숫자가 안내대로 바뀌지 않는 결함을 가리킴\*\* \(줄 8\)[^\n]*7, 13, 31번 장[^\n]*\n {3}- 되풀이할 순서: 1\) 게임을 새로 엶\(휴대폰\) 2\) 시작: Space[^\n]* 3\) 놀아 보기\([^\n]*7번 장\(시작하고 약 1\.4초 뒤\)[^\n]*\n {3}- 확대 그림: phone-look\.jpg\n- \*\*PC: [^]*\n\n대상: x/);
  assert.match(text, /\n실제 결함: 0건\n/);
  const none = /먼저 직접 확인할 것/;
  assert.doesNotMatch(unsure([[], []]).text(), none, "닿은 적이 없음");
  assert.doesNotMatch(unsure([[7], [7]], [FAR, FAR]).text(), none, "한 번뿐인 것은 우연일 수 있음");
  assert.doesNotMatch(unsure([[7, 13], [7, 13]], [{ verdict: "됨" }, { verdict: "됨" }], [8, 14]).text(), none, "숫자가 바뀌는 멀쩡한 게임");
  assert.doesNotMatch(unsure([[7, 13], [7, 13]], [{}, {}], [8, 14]).text(), none, "숫자가 바뀌었으면 판정이 어떻든");
  assert.doesNotMatch(unsure([[7, 13], [7, 13]], [{ verdict: "결함", frame: 7 }, { verdict: "결함", frame: 7 }]).text(), none, "이미 결함으로 센 줄");
});
test("닿은 장을 두고 확인하지 못함 이라 하면 표시 자리를 짚어 한 번만 돌려보냄. saw 가 글자까지 같으면 그것도 말함", () => {
  const f = unsure([[7, 13, 31], [7, 13, 31]], [FAR, FAR]);
  for (const text of f.problems()) assert.match(text, /글자까지 같은 글이 둘 이상[^]*6번 장의 분홍 표시 \(358, 841\) 에 있던 것이 7번 장의 [^]*30번 장의 분홍 표시[^]*같은 꼴은 다른 것임/);
  assert.equal(f.ask(), 2);
  assert.deepEqual(f.problems(), ["", ""], "같은 촬영에서는 다시 묻지 않음");
  f.state.runs[waysOf(f.p.rows[0], f.p, f.state)[0].id][0].sheets[0].file = "phone-2-look.jpg";
  assert.deepEqual(f.problems().map(Boolean), [true, false], "다시 찍은 줄만 한 번 더 물음");
  const own = unsure([[7, 13], [40]], [{ saw: { 7: "별이 받침 옆으로 지나감", 13: "별이 아래 끝으로 나감" } }, { saw: { 40: "별이 받침 위에 아직 보임" } }]);
  assert.match(own.problems()[0], /^잰 것은 움직이던 것이/);
  assert.equal(own.problems()[1], "", "한 번뿐이고 글도 따로 적은 줄");
  const twin = unsure([[7], [40]], [{ saw: { 7: "별이 받침 옆으로  지나감" } }, { saw: { 40: "별이 받침 옆으로 지나감" } }]);
  assert.equal(twin.ask(), 2, "다른 기기의 줄과 같은 글");
  assert.deepEqual(unsure([[], []]).problems(), ["", ""], "닿은 적이 없음");
});

// 2026-12-28 macOS Codex 세션: 받침 위의 별이 사라진 7번 장을 "위쪽 점수 HUD와 겹친 채 사라지고" 라고 적은 글이 잰 값 바로 뒤에 근거로 나감. Windows Claude 세션은 6장에서 7장을 "5장→6장", 두 번 해 본 탭을 "3번 모두" 라고 적음
test("보고의 근거: 잰 것이 결함을 받치면 잰 값으로 만든 문장을 싣고 모델의 글은 싣지 않음. 받치지 않는 결함만 모델의 글을 실음", () => {
  const state = { target: "x", devices: { pc: {} }, enter: {}, errors: [] }, proof = (o) => { assert.equal(verdictProblem(o), ""); return (/ {3}- 근거: (.*)/.exec(reportText([o], plan(["안내"], [o.row]), state, "dir").join("\n")) || ["", ""])[1]; };
  const touch = (frame) => ({ frame, x: 638, y: 622, to: [638, 666], touch: true, lit: false, how: "닿는 자리에서 사라짐" }), told = "7번 장에서 별이 위쪽 점수 HUD와 겹친 채 사라지고 받침대가 초록색으로 바뀌었지만 점수는 0임";
  const score = (more, seen) => proof(watched({ verdict: "결함", frame: 7, at: [1, 1, 9, 9], because: told, ...more }, seen)), measured = "(638, 622) 에 있던 움직이던 것이 7번 장에서 다른 것에 닿는 자리에서 사라졌고, 점수 자리는 그 뒤에도 그대로인 것으로 잼";
  assert.equal(score({}, { events: [touch(7), touch(13)] }), measured);
  assert.equal(score({ frame: 6, because: "별이 패들 바로 위에서 사라지고(5장→6장) 점수는 0 그대로" }, { events: [touch(7)] }), measured, "닿기 바로 앞 장을 적음");
  assert.equal(score({ because: undefined }, { events: [touch(7)] }), measured);
  for (const [seen, why] of [[{ events: [touch(20)] }, "잰 것과 다른 장"], [{ events: [{ frame: 7, x: 5, y: 5, how: "제자리에서 색이나 꼴이 바뀜" }] }, "닿은 것으로 재지 않음"], [{ events: [touch(7)], changes: [9] }, "숫자가 바뀜"]]) assert.equal(score({}, seen), told, why);
  const three = "탭 3번 모두 그대로", press = (changed, more, over) => proof({ ...pressed({ verdict: "결함", because: three }, changed, more), ...over });
  assert.equal(press(false), "", "잰 것 칸이 이미 말함");
  assert.equal(press(true, { moved: [{ dx: 80, dy: 0 }] }), "누른 키와 반대쪽으로 옮겨 간 것으로 잼");
  for (const [args, why] of [[[true], "바뀐 자리가 있음"], [[null], "가르지 못함"], [[false, { veiled: true }], "가렸을 수 있음"], [[false, {}, { hung: 1, stuck: { name: "ㄱ" } }], "한 판만 멈춤"], [[false, {}, { left: "http://x/none" }], "다른 주소로 옮겨 감"]]) assert.equal(press(...args), three, why);
  const other = pressed({ verdict: "결함", because: three }, false);
  other.ways[0].tried = [{ name: "ㄴ", changed: true }];
  assert.equal(proof(other), three, "다른 방법으로는 바뀜");
});

test("이기고 지는 줄은 숫자를 재지 않고, 그림에서 본 끝을 적어야 판정을 받음", () => {
  const row = { n: 1, device: "pc", kind: "score", guide: 1, do: { play: true }, expect: "닿으면 게임 오버", before: "놂", after: "끝남", code: "111", verdict: "됨" }, p = plan(["닿으면 게임 오버"], [row], { noStart: true });
  const state = { target: "x", devices: { pc: { play: { x: 0, y: 0, w: 900, h: 700 }, drawn: 100 } }, enter: { pc: { ok: true, acts: [] } }, runs: {}, controls: {}, probes: {}, sheets: {}, errors: [] };
  state.runs[waysOf(row, p, state)[0].id] = [{ ok: true, events: [], frames: 100, every: 200, score: { changes: [], noisy: false, blank: false }, sheets: [{ file: "a-look.jpg", code: "111", must: true }] }];
  assert.match(verdictProblem(outcome(row, p, state)), /끝났어야 할 장의 번호와 거기서 본 것을 because/);
  row.because = "52번 장부터 GAME OVER 가 보임";
  assert.equal(verdictProblem(outcome(row, p, state)), "");
  Object.assign(row, { verdict: "결함", frame: 52, because: "52번 장에서 적에 닿았는데 놀이가 이어짐" });
  assert.match(reportText([outcome(row, p, state)], p, state, "dir").join("\n"), /실제 결함: 1건[^]*이기고 지는 것이 안내대로 되지 않음/);
});

// 브라우저 없이 만든 결과: 두 판이 모두 changed 이거나 모두 그대로
const quiet = "0".repeat(100), lit = "0".repeat(44) + "1111" + "0".repeat(52);
const shot = (on) => ({ ok: true, active: on, last: on, cols: 10, rows: 10, scale: 1 }), froze = { ok: false, hung: true, error: "멈춤", files: {} }, broke = { ok: false, error: "no reply" };
function made(row, runs, more = {}) {
  const p = plan(["아무 키나 누르면 쏨", "안내 둘"], [row], { noStart: true }), state = { target: "x", devices: { pc: { drawn: 100 }, phone: { drawn: 100 } }, enter: { pc: { ok: true, acts: [] }, phone: { ok: true, acts: [] } }, runs: {}, controls: {}, probes: {}, sheets: {}, errors: [], ...more };
  waysOf(row, p, state).forEach((w, i) => { state.runs[w.id] = runs[i]; state.controls[controlId(w)] = [shot(quiet), shot(quiet)]; state.sheets[w.id] = { ok: true, sheets: [{ file: i + ".jpg", code: "10" + i }] }; });
  return { p, state, out: outcome(row, p, state) };
}
const base = { n: 1, device: "pc", kind: "move", guide: 1, do: { key: "KeyZ" }, expect: "쏨", before: "앞", after: "뒤", code: "100, 101" };
const judged = (row, runs) => (verdict, because) => verdictProblem(made({ ...base, ...row, verdict, because }, runs).out);
test("됨 은 do 의 결과로만 받음. 게임이 멈춘 줄은 결함으로, 끝내지 못한 줄은 한 번 더 해 본 뒤 확인하지 못함 으로 끝낼 수 있음", () => {
  const more = judged({ more: [{ key: "KeyZ", ms: 2000 }] }, [[shot(quiet), shot(quiet)], [shot(lit), shot(lit)]]);
  assert.match(more("됨"), /more 만 바뀌어 됨 이 아님/);
  assert.equal(more("결함", "안내대로 짧게 누르면 안 됨"), "");
  assert.match(judged({}, [[froze, shot(lit), shot(lit)]])("결함"), /다시 하니 멈추지 않음/, "한 판만 멈춘 것은 결함이 아님");
  const stuck = judged({}, [[froze, froze]]);
  assert.match(stuck("됨"), /게임이 멈췄음/);
  assert.equal(stuck("결함"), "");
  const { p, state, out } = made({ ...base, verdict: "결함" }, [[froze, froze]]);
  assert.match(reportText([out], p, state, "dir").join("\n"), /실제 결함: 1건\n1\. \*\*PC: KeyZ 키 0\.8초 누름 뒤에 게임이 멈춤/);

  const row = { ...base, verdict: "확인하지 못함", because: "게임이 답하지 않아 찍지 못함" }, bad = made(row, [[broke, broke]]);
  assert.match(verdictProblem(bad.out), /run 을 다시 실행함/);
  assert.equal(nextWork(bad.p, bad.state)?.name, "PC의 게임 화면");
  nextWork(bad.p, bad.state).put({ ok: true, acts: [] });
  nextWork(bad.p, bad.state).put({ ok: true, acts: [] });
  assert.equal(nextWork(bad.p, bad.state), null, "실패 두 번이면 남은 일이 없음");
  assert.equal(retryFailed([bad.out], bad.p, bad.state), true, "run 을 다시 부르면 한 번 더 해 봄");
  bad.state.runs[waysOf(row, bad.p, bad.state)[0].id] = [broke, broke];
  const last = outcome(row, bad.p, bad.state);
  assert.equal(retryFailed([last], bad.p, bad.state), false, "끝없이 되풀이하지 않음");
  assert.equal(verdictProblem(last), "");
  for (const verdict of ["결함", "됨"]) assert.match(verdictProblem({ ...last, row: { ...row, verdict } }), /재지 못한 줄임\(no reply\)[^]*확인하지 못함 으로/);
  assert.match(reportText([last], bad.p, bad.state, "dir").join("\n"), /1번 줄 확인하지 못함: 게임이 답하지 않아/);
});

test("안내에서 확인하지 못한 키가 답하지 않은 것은 결함으로 세지 않고 확인할 것에 적음. 안내가 말한 키와 게임을 멈춘 키는 결함", () => {
  const said = (guide, row, runs = [shot(quiet), shot(quiet)]) => { const r = { ...base, ...row, verdict: "결함" }, { p, state } = made(r, [runs]); p.guide = guide; return reportText([outcome(r, p, state)], p, state, "dir").join("\n"); };
  const unread = said(["⌨ 로 쏘기"], {});
  assert.match(unread, /실제 결함: 0건[^]*### 확인할 것\(결함으로 세지 않음\)\n- \*\*PC: KeyZ 키로는 바뀌지 않음\*\* \(줄 1\)\. 안내에서 이 키를 확실히 읽지 못해/);
  assert.match(unread, /\| 확인할 것 \|/, "조작표의 판정도 결함이라고 하지 않음");
  assert.match(said(["화면을 탭해 시작"], { kind: "start", do: { key: "Enter" } }), /실제 결함: 0건[^]*안내에 없는 키라 결함으로 세지 않음/);
  assert.match(said(["Enter 로 시작"], { kind: "start", do: { key: "Enter" } }), /실제 결함: 1건/);
  assert.match(said(["Z 키로 쏨"], {}), /실제 결함: 1건/);
  assert.match(said(["⌨ 로 쏘기"], {}, [froze, froze]), /실제 결함: 1건/);
});

test("잰 뒤에 지운 줄은 잰 값과 함께 보고에 적음. 자리를 고친 줄과 번호만 바꾼 줄은 지운 것이 아님", () => {
  const tap = { ...base, n: 2, do: { tap: [100, 100] }, expect: "왼쪽 단추" }, { p, state } = made(base, [[shot(quiet), shot(quiet)]]);
  p.guide = ["Z 키로 쏨"];
  p.rows = [base, tap, { ...tap, n: 3, do: { tap: [300, 100] }, expect: "오른쪽 단추" }];
  for (const r of p.rows.slice(1)) for (const w of waysOf(r, p, state)) { state.runs[w.id] = [shot(lit), shot(lit)]; state.controls[controlId(w)] = [shot(quiet), shot(quiet)]; }
  const measure = () => noteMeasured(p.rows.map((r) => outcome(r, p, state)), p, state), gone = () => reportText([], p, state, "dir").filter((l) => /조작표에서 지운 줄/.test(l));
  const all = p.rows;
  measure();
  assert.deepEqual(gone(), []);
  p.rows = [{ ...all[0], n: 9 }, { ...all[1], do: { tap: [120, 140] } }, all[2]];
  assert.deepEqual(gone(), [], "번호와 자리만 바꿈");
  p.rows = all.slice(1);
  assert.match(gone().join("\n"), /^- 잰 뒤에 조작표에서 지운 줄: PC KeyZ 키 0\.8초 누름\. 기대: 쏨\. 잰 것: 2번 다 조작 앞뒤가 그대로$/);
  measure();
  assert.equal(gone().length, 1, "run 을 다시 해도 잊지 않음");
  p.rows = all.slice(1, 2);
  assert.match(gone().join("\n"), /KeyZ[^]*오른쪽 단추/, "같은 조작의 줄 둘 가운데 하나를 지움");
  p.rows = all;
  assert.deepEqual(gone(), [], "도로 적으면 지운 것이 아님");
});

// 2026-12-28 Windows 세션(271w): 왼쪽 키가 네 방법에서 그대로이고 오른쪽 키는 144 화소 갔는데, "왼쪽으로 약 40 화소 옮겨 간 것이 보임" 이라며 됨, 확인하지 못함 으로 적어 결함이 보고에서 빠짐
const SEEN40 = "왼쪽 키 뒤 패들이 왼쪽으로 약 40 화소 옮겨 간 것이 그림에서 보이나(두 번 다), 스크립트 측정은 그대로로 잡음";
const went = (dx, dy = 0, from = { x0: 592, y0: 640, x1: 688, y1: 672 }) => ({ ...shot(lit), moved: { dx, dy, from } });
/** 줄마다 [조작, 판들, 덧붙일 칸] 을 재고 그림까지 붙인 게임. 놀이판은 415 에서 865 까지 */
function pairGame(list, { controls = [shot(quiet), shot(quiet)], probe = false, guide = "방향키나 끌기로 움직임" } = {}) {
  const play = { x: 415, y: 0, w: 450, h: 800 }, rows = list.map(([act, , more], i) => ({ n: i + 4, device: "pc", kind: "move", guide: 1, do: act, expect: "움직임", code: String(104 + i), verdict: "됨", ...more })), p = plan([guide], rows, { noStart: true });
  const state = { target: "x", devices: { pc: { drawn: 100, play }, phone: { drawn: 100, play } }, enter: { pc: { ok: true, acts: [], play }, phone: { ok: true, acts: [], play } }, runs: {}, controls: {}, probes: {}, sheets: {}, errors: [] };
  rows.forEach((row, i) => waysOf(row, p, state).forEach((w) => {
    Object.assign(state.runs, { [w.id]: list[i][1] });
    state.controls[controlId(w)] = typeof controls === "function" ? controls(w) : controls;
    state.probes[w.id] = { ok: true, tried: [{ name: "화면을 한 번 누른 뒤 " + w.name, changed: probe }] };
    state.sheets[w.id] = { ok: true, sheets: [{ file: `${row.n}.jpg`, code: row.code }] };
  }));
  const outs = () => weigh(rows.map((r) => freshen(outcome(r, p, state), state)), state), first = () => verdictProblem(outs()[0]);
  /** report 한 번: 돌려보낸 말이나 보고 글 */
  const report = () => { const all = outs(), bad = all.filter((o) => verdictProblem(o)); noteDenied(bad.filter((o) => verdictProblem(o) === o.denial), state); return bad.length ? verdictProblem(bad[0]) : reportText(all, p, state, "dir").join("\n"); };
  return { rows, state, outs, first, report };
}
const LEFT = { key: "ArrowLeft", ms: 800 }, RIGHT = { key: "ArrowRight", ms: 800 }, STILL = [shot(quiet), shot(quiet)], DENIED = /^잰 것은 결함을 가리킴/;
test("모든 방법에서 그대로이고 짝이 되는 조작은 움직인 줄: 그림에서 보였다는 됨 과 확인하지 못함 을 잰 값과 함께 두 번 돌려보내고, 그래도 두면 결함으로 싣고 모델의 말은 옮기지 않음", () => {
  for (const verdict of ["됨", "확인하지 못함"]) {
    const g = pairGame([[LEFT, STILL, { more: [{ key: "ArrowLeft", ms: 1500 }], verdict, because: SEEN40 }], [RIGHT, [went(144), went(118)]]]);
    for (const time of [1, 2]) assert.match(g.report(), /^잰 것은 결함을 가리킴: 해 본 방법 4가지 모두 앞뒤 그림에서 바뀐 자리 없음, 옮겨 간 화소 0\. [^\n]*5번 줄 오른쪽 키\(ArrowRight\) 때는 오른쪽 144 화소 옮겨 감\.[^\n]*verdict 는 결함 으로/, `${verdict} ${time}`);
    const text = g.report();
    assert.match(text, /실제 결함: 1건\n1\. \*\*PC: 왼쪽 키\(ArrowLeft\)로는 안내대로 되지 않음\*\* \(줄 4\)[^]*근거: 판정은 잰 값으로 정함\. [^\n]*오른쪽 144 화소 옮겨 감/);
    assert.doesNotMatch(text, /40 화소|직접 확인할 것/);
  }
  const told = pairGame([[LEFT, STILL, { verdict: "결함" }], [RIGHT, [went(144), went(118)]]]);
  assert.match(told.report(), /실제 결함: 1건/, "시킨 대로 고치면 한 번에 통과함");
  assert.match(pairHint(told.outs()[0], told.outs(), told.state), DENIED, "run 의 출력에도 미리 말함");
});
test("짝이 되는 줄이 움직였어도 다른 까닭으로 확인하지 못했다고 하면, 두 번 물은 뒤 결함으로 세지 않고 맨 위에 직접 확인할 것으로 적음", () => {
  const g = pairGame([[LEFT, STILL, { more: [{ key: "ArrowLeft", ms: 1500 }], verdict: "확인하지 못함", because: "왼쪽에 상자가 있어 패들이 움직이지 않음" }], [RIGHT, [went(144), went(144)]]]);
  for (const time of [1, 2]) assert.match(g.report(), DENIED, String(time));
  assert.match(g.report(), /실제 결함 0건\n\n먼저 직접 확인할 것[^\n]*\n- \*\*PC: 잰 것은 왼쪽 키\(ArrowLeft\)로는 안내대로 되지 않는 결함을 가리킴\*\* \(줄 4\)[^]*4번 줄 확인하지 못함: 왼쪽에 상자가 있어/);
});
test("화소 재기가 틀릴 수 있거나 짝이 없는 줄에는 끼어들지 않음", () => {
  const pair = [RIGHT, [went(144), went(144)]], unsure = { verdict: "확인하지 못함", because: SEEN40, more: [{ key: "ArrowLeft", ms: 1500 }] };
  const first = (runs, more = {}, peer = pair, act = LEFT) => pairGame([[act, runs, unsure], ...(peer ? [peer] : [])], more).first();
  assert.match(first(STILL), DENIED);
  assert.match(first(STILL, {}, [{ drag: [[640, 660], [500, 660]] }, [went(-140), went(-140)]]), DENIED, "끌기도 짝");
  assert.match(first(STILL, {}, pair, { drag: [[640, 660], [500, 660]] }), DENIED, "끌기가 그대로여도 같음");
  const faint = { ...shot(quiet), faint: 6 }, all = shot("1".repeat(100)), half = shot("1".repeat(90) + "0".repeat(10));
  for (const [why, got] of [
    ["문턱보다 작게 달라진 화소가 있음", first([shot(quiet), faint])],
    ["한 판에서 바뀜", first([shot(quiet), shot(lit)])],
    ["화면 전체가 늘 움직임", first([all, all], { controls: [all, all] })],
    ["저절로 움직이는 것이 놀이판을 거의 덮음", first([half, half], { controls: [half, half] })],
    ["다른 방법은 판마다 갈림", first(STILL, { probe: null })],
    ["다른 방법은 바뀜", first(STILL, { probe: true })],
    ["짝이 없음", first(STILL, {}, null)],
    ["짝도 그대로", first(STILL, {}, [RIGHT, STILL])],
    ["짝이 옮긴 거리를 재지 못함", first(STILL, {}, [RIGHT, [shot(lit), shot(lit)]])],
    ["다른 축으로 움직임", first(STILL, {}, [RIGHT, [went(144), went(144)]], { key: "ArrowUp" })],
    ["벽에 붙어 그쪽으로 갈 자리가 없음", first(STILL, {}, [RIGHT, [went(144, 0, { x0: 420, y0: 640, x1: 516, y1: 672 }), went(144)]])],
  ]) assert.doesNotMatch(got, DENIED, why);
  const wall = [RIGHT, [went(144, 0, { x0: 420, y0: 640, x1: 516, y1: 672 }), went(144)]];
  assert.match(pairGame([[LEFT, STILL, unsure], wall, [{ drag: [[640, 660], [500, 660]] }, [went(-40), went(-40)]]]).first(), DENIED, "다른 조작으로 왼쪽으로 간 것은 자리가 있는 것");
  assert.match(pairGame([[LEFT, STILL, unsure], [{ ...RIGHT }, pair[1], { device: "phone", do: { drag: [[300, 660], [440, 660]] } }]]).first(), /^$|셋 이상/, "다른 기기의 줄은 짝이 아님");
});
// 2026-12-28 Rocky 8 세션(271r): 0.8초 방법만 "가렸을 수 있음" 이라 앞뒤 칸을 모델에게 맡겼더니, 그대로인 막대를 "x≈105", "x≈92", "약 13 화소 왼쪽으로 옮긴 뒤 멈춤" 이라고 적음
const wide = (...at) => { const on = Array(1600).fill("0"); for (const i of at) on.fill("1", i, i + 4); return { ok: true, active: on.join(""), last: on.join(""), cols: 40, rows: 40, scale: 1 }; };
const CALM = [wide(), wide()], RAIN = [wide(0), wide(30)], SAID13 = "막대가 거의 움직이지 않음(약 13 화소 왼쪽으로 옮긴 뒤 멈춤). 오른쪽 키는 0.8초에 144 화소 움직임";
const sailed = () => ({ ...wide(1210), moved: { dx: 144, dy: 0, from: { x0: 592, y0: 640, x1: 688, y1: 672 } } }), rained = (longest) => (w) => (w.acts[0].ms > longest ? CALM : RAIN);
const guessed = { verdict: "결함", before: "막대 x≈105 (그림 패널 눈금)", after: "x≈92 로 약간 옮겨 간 뒤 멈춤", because: SAID13 };
test("같은 키를 do 만큼은 누른 다른 방법이 가림 없이 그대로면 가려진 줄로 보지 않음: 앞뒤 칸과 근거를 스크립트가 채우고 짝도 견줌", () => {
  const game = (row, calm = 1000) => pairGame([[LEFT, CALM, { more: [{ key: "ArrowLeft", ms: 1500 }], ...row }], [RIGHT, [sailed(), sailed()]]], { controls: rained(calm) });
  const text = game(guessed).report();
  assert.match(text, /실제 결함: 1건[^]*앞 그림: 조작하기 전\n[^]*뒤 그림: 조작하기 전과 같음/);
  assert.doesNotMatch(text, /x≈|13 화소|가렸을 수 있음/);
  assert.match(game({ verdict: "됨", because: SAID13 }).report(), DENIED);
  assert.deepEqual(cellsOf(game(guessed, 9000).outs()[0]), ["", ""], "두 방법 다 가려짐");
  const short = pairGame([[LEFT, CALM, { ...guessed, more: [{ key: "ArrowLeft", ms: 300 }] }], [RIGHT, [sailed(), sailed()]]], { controls: (w) => (w.acts[0].ms < 500 ? CALM : RAIN) });
  assert.deepEqual(cellsOf(short.outs()[0]), ["", ""], "더 짧게 누른 것이 그대로인 것으로는 모름");
  const spots = pairGame([[{ tap: [500, 500] }, CALM, { ...guessed, more: [{ tap: [600, 500], ms: 1500 }] }]], { controls: rained(1000), guide: "탭하면 움직임" });
  assert.deepEqual(cellsOf(spots.outs()[0]), ["", ""], "다른 자리의 탭으로는 모름");
});
test("모두 가려진 줄: 스크립트가 재지 않은 자리와 거리를 두 번 돌려보내고, 그래도 남으면 그 칸을 가려져 재지 못함 으로 바꿔 실음. 수가 까닭의 전부인 됨 은 확인하지 못함", () => {
  const game = (row) => pairGame([[LEFT, CALM, { ...guessed, ...row }], [RIGHT, [sailed(), sailed()]]], { controls: RAIN }), hidden = "저절로 움직이는 것에 가려져 재지 못함";
  const bug = game({});
  for (const time of [1, 2]) assert.match(bug.report(), /^before, after, because 에 적은 "x≈105", "x≈92", "13 화소" 는 스크립트가 잰 값이 아님/, String(time));
  const text = bug.report();
  assert.match(text, new RegExp(`실제 결함: 1건[^]*앞 그림: ${hidden}\n[^]*뒤 그림: ${hidden}\n[^]*근거: ${hidden}`));
  assert.doesNotMatch(text, /x≈|13 화소/);
  const works = game({ verdict: "됨" });
  works.report(); works.report();
  assert.match(works.report(), new RegExp(`실제 결함: 0건[^]*4번 줄 확인하지 못함: ${hidden}`));
  const half = game({ before: "가운데", after: "가운데 그대로", because: "막대가 13px 갔다가 제자리로 돌아옴" });
  half.report(); half.report();
  assert.match(half.report(), new RegExp(`앞 그림: 가운데\n[^]*뒤 그림: 가운데 그대로\n[^]*근거: ${hidden}`), "수가 없는 칸은 그대로 둠");
  assert.match(hiddenHint(game({}).outs()[0]), /좌표나 화소 수는 적지 않음/, "run 의 출력에도 미리 말함");
  assert.equal(hiddenHint(game({}).outs()[1]), "");
  const plainly = { before: "가운데", after: "가운데 그대로" };
  for (const because of ["막대가 가운데에 그대로 있음", "오른쪽 키는 144 화소 갔으나 왼쪽은 그대로임", "0.8초 눌러도 가운데 그대로이고 5번 줄은 움직임"]) assert.match(game({ ...plainly, because }).report(), /실제 결함: 1건/, because);
  for (const because of ["막대가 (105, 92) 에 있음", "위치 105 에서 멈춤", "막대가 640→627 로 감", "831에서 1073으로 감", "92 지점에서 멈춤", "bar at x = 92"]) assert.match(game({ ...plainly, because }).report(), /잰 값이 아님/, because);
  assert.doesNotMatch(pairGame([[LEFT, [sailed(), sailed()], guessed]], { controls: CALM }).report(), /잰 값이 아님/, "가려지지 않은 줄에는 묻지 않음");
});
test("진짜 명령으로: run 이 미리 알리고, report 가 두 번 돌려보낸 뒤 결함으로 실음. 방법을 더해도 돌려보낸 수를 잊지 않음", () => {
  const left = { n: 3, device: "pc", kind: "move", guide: 2, do: { ...LEFT }, expect: "왼쪽으로 감" }, right = { n: 4, device: "pc", kind: "move", guide: 2, do: { ...RIGHT }, expect: "오른쪽으로 감" }, f = folder("paired", { more: [left, right] }), file = join(tmp, "paired", "state.json");
  f.p.guide.push("왼쪽, 오른쪽 키로 움직임", "Z 키로 쏨");
  const still = () => { const s = f.state(); for (const [row, runs] of [[left, STILL], [right, [went(144), went(144)]]]) for (const w of waysOf(row, f.p, s)) { s.runs[w.id] = runs; if (row === left) s.probes[w.id] = { ok: true, tried: [{ name: "더 길게", changed: false }] }; } writeFileSync(file, JSON.stringify(s)); };
  f.run(42);
  still();
  assert.match(f.run(42).stdout, /3번 줄 \|[^\n]*\n[^\n]*\n[^\n]*\n {2}볼 것: 잰 것은 결함을 가리킴/);
  Object.assign(f.score, BUG, { code: f.code(f.score) });
  for (const r of [f.left, right]) Object.assign(r, FINE, { code: f.code(r) });
  Object.assign(left, { verdict: "됨", because: SEEN40, code: f.code(left) });
  assert.match(f.report().stdout, /고칠 것 1건[^]*- 3번 줄: 잰 것은 결함을 가리킴/);
  left.more = [{ key: "ArrowLeft", ms: 1500 }];
  f.run(42);
  still();
  Object.assign(left, { verdict: "확인하지 못함" });
  assert.match(f.report().stdout, /고칠 것 1건[^]*- 3번 줄: 잰 것은 결함을 가리킴/);
  const last = f.report();
  assert.equal(last.status, 0, last.stdout + last.stderr);
  assert.match(last.stdout, /실제 결함: 2건[^]*PC: 왼쪽 키\(ArrowLeft\)로는 안내대로 되지 않음/);
  assert.doesNotMatch(last.stdout, /40 화소/);
});
test("바뀐 칸이 없어도 문턱에 못 미치게 달라진 화소를 셈. 저절로 바뀌는 칸은 뺌", () => {
  const at = (x, color) => picture([[x, 200, 40, 10, color]]), a = at(100, [30, 30, 30]), cells = "0".repeat(changedCells(a, a).on.length);
  assert.equal(faintPixels(a, a, cells), 0);
  assert.equal(faintPixels(a, picture([[100, 200, 40, 10, [30, 30, 30]], [40, 40, 3, 1, BLUE]]), cells), 3, "칸의 문턱(4)보다 작은 것");
  assert.ok(faintPixels(a, at(104, [30, 30, 30]), cells) > 0);
  assert.equal(faintPixels(a, at(104, [30, 30, 30]), cells.replace(/0/g, "1")), 0);
});

test("페이지만 밀린 줄은 까닭 없이 됨 이 되지 않음", () => {
  const slid = judged({}, [[{ ...shot(quiet), scrolled: 4 }, { ...shot(quiet), scrolled: 4 }]]);
  assert.match(slid("됨"), /밀렸을 뿐/);
  assert.equal(slid("결함"), "");
  assert.equal(judged({}, [[{ ...shot(lit), scrolled: 4 }, { ...shot(lit), scrolled: 4 }]])("됨"), "", "되돌려도 바뀌어 있으면 게임이 답한 것");
});

test("폴더로 여는 서버: 폴더 안의 파일만 내주고, 링크로 나가는 파일은 내주지 않음", () => {
  const root = join(tmp, "served"), out = join(tmp, "outside");
  for (const d of [join(root, "sub"), out]) mkdirSync(d, { recursive: true });
  for (const f of [join(root, "index.html"), join(root, "sub", "a.js"), join(out, "secret.txt")]) writeFileSync(f, "x");
  symlinkSync(out, join(root, "link"), "junction");
  symlinkSync(root, join(tmp, "alias"), "junction");
  assert.equal(fileOf(root, "/"), join(root, "index.html"));
  assert.equal(fileOf(join(tmp, "alias"), "/sub/a.js"), join(tmp, "alias", "sub", "a.js"), "게임 폴더 자체가 링크인 것은 됨");
  for (const url of ["/link/secret.txt", "/../outside/secret.txt", "/..%2foutside/secret.txt", "/none"]) assert.equal(fileOf(root, url), null, url);
});

test("멈춤은 그대로 둔 판이 멈추지 않을 때만 결함: 점수 줄은 두 번 멈춘 뒤 그대로 둔 판을 하나 더 봄", () => {
  const row = { ...base, kind: "score", at: [1, 1, 9, 9], verdict: "결함", because: "끌고 나면 멈춤" }, after = (still) => {
    const { p, state } = made(row, [[froze, froze]]), [way] = waysOf(row, p, state);
    Object.assign(state, { controls: {}, sheets: {}, enter: {} });
    for (const d of ["PC", "휴대폰"]) { assert.equal(nextWork(p, state).name, `${d}의 게임 화면`); nextWork(p, state).put({ ok: true, acts: [] }); }
    for (const r of still) { assert.equal(nextWork(p, state).name, "1번 줄을 그대로 둔 판"); nextWork(p, state).put(r); }
    return { p, state, way, out: outcome(row, p, state) };
  };
  const by = after([{ ok: true }]);
  assert.equal(nextWork(by.p, by.state).name, "1번 줄의 그림");
  assert.equal(by.out.froze, true);
  const lost = after([broke, broke]);
  assert.equal(nextWork(lost.p, lost.state), null);
  assert.match(verdictProblem({ ...lost.out, retried: true }), /재지 못한 줄임\(no reply\)/, "그대로 둔 판이 답하지 않은 것은 멈춘 것이 아님");
});

test("그대로 두어도 게임이 멈추면 그것이 결함. 줄과 기기가 여럿이어도 한 건이고, 한 번만 멈춘 것과 답이 없는 것은 아님", () => {
  const wait = { ...base, kind: "score", do: { wait: true }, at: [1, 1, 9, 9], verdict: "결함", because: undefined }, press = { ...base, n: 2, verdict: "결함" }, still = (row, runs, controls) => {
    const { p, state } = made(row, [runs]), [way] = waysOf(row, p, state);
    Object.assign(state, { controls: { [controlId(way)]: controls }, sheets: {} });
    for (const d of ["PC", "휴대폰"]) { assert.equal(nextWork(p, state).name, `${d}의 게임 화면`); nextWork(p, state).put({ ok: true, acts: [] }); }
    return { p, state, next: nextWork(p, state)?.name, out: outcome(row, p, state) };
  };
  const waited = still(wait, [froze, froze], []), pressed = still(press, [], [froze, froze]), scored = still({ ...wait, do: { key: "KeyZ" } }, [froze, froze], [froze]);
  for (const { next, out } of [waited, pressed, scored]) {
    assert.equal(next, `${out.row.n}번 줄의 그림`);
    assert.equal(verdictProblem(out), "");
    assert.match(verdictProblem({ ...out, row: { ...out.row, verdict: "됨" } }), /그대로 두어도 게임이 멈췄음/);
  }
  const text = reportText([waited.out, pressed.out, { ...pressed.out, row: { ...press, n: 3, device: "phone" } }], waited.p, waited.state, "dir").join("\n");
  assert.match(text, /실제 결함: 1건\n1\. \*\*PC, 휴대폰: 아무것도 하지 않아도 게임이 멈춤\*\* \(줄 1, 2, 3\)[^]*아무것도 하지 않고 12초쯤 둠[^]*아무것도 넣지 않아도 게임이 멈춰/);
  assert.ok(still(wait, [froze], []).out.error, "한 번만 멈춤");
  assert.ok(still(wait, [broke, broke], []).out.error, "답이 없음");
});

// 40x25 칸. 저절로 떨어지는 것(dust)의 자리와 배(ship)를 칸으로
const cells = (...at) => Array.from({ length: 1000 }, (_, i) => (at.some(([x, y]) => (i % 40) - x >= 0 && (i % 40) - x < 3 && Math.floor(i / 40) - y >= 0 && Math.floor(i / 40) - y < 3) ? "1" : "0")).join("");
const wideShot = (on) => ({ ...shot(on), cols: 40, rows: 25 }), ship = [30, 20], spot = (i) => [(i % 6) * 6, Math.floor(i / 6) * 5];
/** 판마다의 그림을 주고 다 잰 뒤의 판정과 찍은 판의 수 */
function measured(control, run) {
  const { p, state } = made(base, [[]]), [way] = waysOf(base, p, state), id = controlId(way);
  Object.assign(state, { runs: {}, controls: {}, sheets: {} });
  for (const d of ["PC", "휴대폰"]) nextWork(p, state).put({ ok: true, acts: [], play: { x: 104, y: 0, w: 96, h: 200 } }); // 놀이판은 13~24 번째 열
  for (let i = 0; i < 30 && nextWork(p, state).name === "1번 줄"; i++) {
    const controls = (state.controls[id] || []).length, runs = (state.runs[way.id] || []).length, got = {};
    nextWork(p, state).put(got);
    Object.assign(got, wideShot(state.controls[id].length > controls ? control(controls) : run(runs)));
  }
  const say = (verdict, because, row = base) => verdictProblem({ ...outcome({ ...row, verdict, because }, p, state), code: "100, 101", sheets: [] });
  return { ...judge(way, state), runs: state.runs[way.id].length, controls: state.controls[id].length, say, words: measuredWords(outcome(base, p, state)) };
}
test("떨어지는 것이 판마다 다른 게임: 몇 판에서 우연히 겹친 자리는 바뀐 것도 갈린 것도 아님. 다섯 판에서 되풀이된 것만 바뀜", () => {
  const dust = (i) => cells(spot(i)), hit = (...n) => (i) => (n.includes(i) ? cells(spot(20), spot(10 + i)) : cells(spot(10 + i)));
  for (const same of [[0, 1], [0, 2], [0, 1, 2]]) assert.equal(measured(dust, hit(...same)).changed, false, `겹친 판 ${same}`);
  const moves = measured(dust, (i) => cells(ship, spot(10 + i)));
  assert.deepEqual([moves.changed, moves.runs, moves.controls], [true, 5, 8]);
  const once = measured(dust, (i) => (i === 2 ? cells(spot(12)) : cells(ship, spot(10 + i))));
  assert.deepEqual([once.changed, once.split, once.hits], [null, true, 4]);
  for (const first of [0, 1]) assert.equal(measured((i) => (i === first ? cells() : cells(spot(i), spot(i + 6))), hit(0, 1)).changed, false, `대조 ${first} 에만 떨어지는 것이 없음`);
});
test("떨어지는 것이 배의 자리를 지나 바닥까지 가는 게임: 그대로로 쟀어도 까닭을 적은 됨 과 결함 만 받음. 늘 같은 게임에서는 까닭을 적어도 됨 이 아님", () => {
  const fall = (x) => Array.from({ length: 7 }, (_, i) => [x, 2 + i * 3]), column = (n) => 13 + [0, 7, 3, 10, 5][n % 5], sail = [[17, 20], [21, 20]];
  const moved = measured((i) => cells(...fall(column(i))), (i) => cells(...fall(column(i + 2)), ...sail));
  assert.deepEqual([moved.changed, moved.random], [false, true], "배가 갔는데 별이 지나는 자리라 가려짐");
  assert.match(moved.words, /조작 앞뒤가 그대로[^/]*저절로 움직이는 것이 가렸을 수 있음/);
  for (const verdict of ["됨", "결함"]) {
    assert.match(moved.say(verdict), /그대로로 쟀으나, 저절로 움직이는 것이[^]*because/, verdict);
    assert.equal(moved.say(verdict, "두 판 모두 배가 가운데에서 오른쪽 끝으로 감"), "", verdict);
  }
  const still = measured(() => cells(...fall(17)), () => cells(...fall(17)));
  assert.deepEqual([still.changed, still.random], [false, false]);
  assert.match(still.say("됨", "두 판 모두 배가 가운데에서 오른쪽 끝으로 감"), /그대로라 됨 이 아님/);
  assert.equal(still.say("결함"), "");
  assert.doesNotMatch(still.words, /가렸을/);
});
test("촘촘히 떨어져 대조마다 놀이판이 거의 다 덮이는 게임: 늘 같은 게임으로 보여도 까닭을 물음. 덜 덮인 게임은 전과 같음", () => {
  const rain = (n, ...more) => cells(...Array.from({ length: 4 * n }, (_, i) => [13 + (i % 4) * 3, Math.floor(i / 4) * 3]), ...more), dense = measured(() => rain(8), () => rain(8, [17, 20]));
  assert.deepEqual([dense.changed, dense.random, dense.veiled], [false, false, true]);
  assert.match(dense.words, /가렸을 수 있음/);
  for (const verdict of ["됨", "결함"]) {
    assert.match(dense.say(verdict), /가렸을 수 있음[^]*because/, "까닭 없는 " + verdict);
    assert.equal(dense.say(verdict, "두 판 모두 배가 가운데에서 오른쪽 끝으로 감"), "", verdict);
  }
  const usual = measured(() => rain(6), () => rain(6));
  assert.deepEqual([usual.changed, usual.random, usual.veiled], [false, false, false], "놀이판의 4분의 3 을 덮음");
  assert.match(usual.say("됨", "두 판 모두 배가 가운데에서 오른쪽 끝으로 감"), /그대로라 됨 이 아님/);
  assert.equal(usual.say("결함"), "");
  assert.equal(measured(() => rain(6), () => rain(6, [17, 21])).changed, true, "덮이지 않은 자리의 배는 전처럼 바뀜으로 잼");
});
test("무작위 게임에서 more 만 바뀐 줄도 까닭을 적으면 됨 을 받음", () => {
  const more = (veiled) => (because) => { const o = pressed({ because }, false, { veiled }); return verdictProblem({ ...o, ways: [o.ways[0], seen(true, { veiled })] }); };
  assert.match(more(true)(), /가렸을 수 있음/);
  assert.equal(more(true)("짧게 눌러도 배가 오른쪽으로 감"), "");
  assert.match(more(false)("짧게 눌러도 배가 오른쪽으로 감"), /more 만 바뀌어 됨 이 아님/);
});
test("늘 같은 게임은 두 판과 대조 두 판으로 끝나고, 저절로 바뀌는 것이 있을 때만 대조를 더 찍음", () => {
  const still = measured(() => cells(), () => cells(ship)), moving = measured(() => cells(spot(3)), () => cells(ship, spot(3)));
  assert.deepEqual([still.changed, still.runs, still.controls], [true, 2, 2]);
  assert.deepEqual([moving.changed, moving.runs, moving.controls], [true, 2, 4]);
});

test("조작 뒤 다른 주소로 옮겨 간 줄은 결함으로 세지 않음. 제 주소를 고친 것과 다시 연 것은 옮겨 간 것이 아님", () => {
  const at = (url, loaderId) => ({ url, loaderId });
  assert.equal(leftFor(at("http://h/", "a"), at("about:blank", "b")), "about:blank");
  for (const to of [at("http://h/", "a"), at("http://h/?level=2", "a"), at("http://h/", "b"), null]) assert.equal(leftFor(at("http://h/", "a"), to), "");
  const gone = { ...shot(lit), left: "about:blank" }, say = judged({}, [[gone, gone]]);
  assert.match(say("결함", "화면이 하얗게 비었음"), /주소를 떠나 about:blank [^]*결함으로 세지 않음/);
  assert.match(say("됨"), /because/);
  assert.equal(say("확인하지 못함", "게임이 아니라 빈 화면으로 감"), "");
  const lost = { ...shot(lit), left: "http://h/level2.html" }, button = judged({}, [[lost, lost]]);
  assert.match(button("결함"), /주소를 떠나 http:\/\/h\/level2\.html [^]*없는 페이지로 간 것이면[^]*because/);
  assert.equal(button("결함", "안내의 다음 판 단추인데 404 Not Found 만 나옴"), "", "없는 페이지로 가는 단추는 까닭을 적으면 결함");
  assert.match(measuredWords(made(base, [[gone, gone]]).out), /주소를 떠나 about:blank 로 옮겨 감/);
});

test("놀이판 밖을 짚어 그대로인 줄은 안에서 된 자리로 do 를 고치게 함", () => {
  const drag = (from, outside) => { const row = { ...base, device: "phone", do: { drag: [[from, 900], [550, 900]] }, verdict: "결함", because: "오른쪽으로 끌어도 그대로임" }, { p, state } = made(row, [[{ ...shot(quiet), outside }, { ...shot(quiet), outside }]]);
    state.enter.phone.play = { x: 240, y: 330, w: 200, h: 600 }; // 그려진 것만 감싼 상자. 밖인지는 이것으로 보지 않음
    state.probes[waysOf(row, p, state)[0].id] = { ok: true, tried: [{ name: "끌기 (360, 640)에서 (536, 640)까지", changed: true }] };
    return verdictProblem(outcome(row, p, state)); };
  assert.match(drag(150, true), /게임 화면 밖[^]*끌기 \(360, 640\)[^]*do 를/);
  assert.equal(drag(200, false), "", "안을 짚었으면 까닭을 적은 결함을 받음");
});

test("게임 화면 밖에서 끌어 페이지만 밀린 줄은 다른 자리를 해 보고, 안에서 되면 do 를 고치게 함. 어디서 끌어도 그대로면 결함", () => {
  const pull = (from, changed) => {
    const slid = { ...shot(quiet), scrolled: 385, outside: from < 180 };
    const row = { ...base, device: "phone", do: { drag: [[from, 900], [from, 500]] }, verdict: "결함" }, { p, state } = made(row, [[slid, slid]]), [way] = waysOf(row, p, state);
    for (const d of ["PC", "휴대폰"]) { assert.equal(nextWork(p, state).name, `${d}의 게임 화면`); nextWork(p, state).put({ ok: true, acts: [], play: { x: 180, y: 320, w: 360, h: 640 } }); }
    assert.equal(nextWork(p, state)?.name, "1번 줄의 다른 자리");
    state.probes[way.id] = { ok: true, tried: [{ name: "끌기 (360, 640)에서 (360, 324)까지", changed }] };
    return (because) => verdictProblem(outcome({ ...row, because }, p, state));
  };
  assert.match(pull(90, true)("끌어도 그대로임"), /게임 화면 밖[^]*끌기 \(360, 640\)[^]*do 를/);
  assert.match(pull(360, true)(), /because/, "안을 짚었어도 다른 자리에서 되면 까닭을 물음");
  assert.equal(pull(90, false)(), "");
});

// 2026-12-28 Windows 세션: 멀쩡한 게임(캔버스 y 320 에서 960)에서 탭 (360, 640) 은 시작됐는데 밖을 짚은 more 의 탭 (360, 1100) 때문에 탭을 해도 시작되지 않는다는 결함으로 냄
const phoneTap = (at, more, runs, extra) => made({ ...base, device: "phone", kind: "start", do: { tap: at }, more: more.map((tap) => ({ tap })), expect: "게임 화면이 나옴", before: "", after: "게임 화면. 타이틀 사라짐", verdict: "결함", because: "빈 아래쪽 탭 (360, 1100) 은 두 번 다 시작되지 않음", ...extra }, runs);
const twice = (on, outside = false) => [{ ...shot(on), outside }, { ...shot(on), outside }], told = ({ out, p, state }) => reportText([out], p, state, "dir").join("\n");
test("more 가 게임 화면 밖을 짚어 그대로인 것은 결함의 근거가 아님. 안을 짚어 그대로인 자리가 있으면 결함으로 받음", () => {
  const off = [twice(lit), twice(quiet, true)], got = phoneTap([360, 640], [[360, 1100]], off);
  assert.match(verdictProblem(got.out), /^more 의 탭 \(360, 1100\) 0\.25초 는 게임 화면 밖이라[^]*verdict 는 됨/);
  assert.match(measuredWords(got.out), /탭 \(360, 1100\) 0\.25초: 2번 다 조작 앞뒤가 그대로\. 게임 화면 밖을 짚었음/);
  assert.equal(verdictProblem(phoneTap([360, 640], [[360, 1100]], off, { verdict: "됨", because: undefined }).out), "", "됨 은 돌려보내지 않음");
  assert.equal(verdictProblem(phoneTap([360, 640], [[360, 1100]], [twice(quiet), twice(quiet, true)]).out), "", "안에서도 그대로면 결함");
  assert.equal(verdictProblem(phoneTap([360, 640], [[360, 1100], [360, 900]], [twice(lit), twice(quiet, true), twice(quiet)], { code: "100, 101" }).out), "");
  const heard = phoneTap([360, 640], [[360, 1100], [360, 200]], [twice(lit), twice(quiet, true), twice(lit, true)], { code: "100, 101" });
  assert.equal(verdictProblem(heard.out), "", "밖도 듣는 게임이면 밖의 한 자리가 안 되는 것도 결함");
  assert.match(told(heard), /휴대폰: 탭 \(360, 1100\) 0\.25초로는 시작되지 않음\. 탭 \(360, 640\) 0\.25초, 탭 \(360, 200\) 0\.25초 때는 바뀜/);
  assert.match(verdictProblem(phoneTap([360, 1100], [[360, 640]], [twice(quiet, true), twice(lit)]).out), /do 의 시작 자리가 게임 화면 밖[^]*탭 \(360, 640\)/, "do 가 밖이면 more 에서 된 자리로 고치게 함");
});
test("자리마다 갈린 결함은 안 된 자리와 된 자리를 제목에 말하고, 순서와 앞뒤 그림도 안 된 자리의 것", () => {
  const part = told(phoneTap([360, 640], [[360, 900]], [twice(lit), twice(quiet)]));
  assert.match(part, /\*\*휴대폰: 탭 \(360, 900\) 0\.25초로는 시작되지 않음\. 탭 \(360, 640\) 0\.25초 때는 바뀜\*\*/);
  assert.match(part, /2\) 휴대폰 탭 \(360, 900\) 0\.25초\n[^]*뒤 그림: 처음 화면 그대로/);
  assert.match(part, /\| 1 \| 휴대폰 \| 탭 \(360, 900\) 0\.25초 \| [^|]+\| 처음 화면 \| 처음 화면 그대로 \|/);
  assert.match(told(phoneTap([360, 640], [[360, 900]], [twice(quiet), twice(quiet)])), /\*\*휴대폰: 탭으로는 시작되지 않음\*\*/, "모두 안 되면 제목은 전과 같음");
  const probed = phoneTap([360, 900], [], [twice(quiet)]);
  probed.state.probes[waysOf(probed.out.row, probed.p, probed.state)[0].id] = { ok: true, tried: [{ name: "탭 (360, 640) 0.25초", changed: true }] };
  probed.out = outcome(probed.out.row, probed.p, probed.state);
  assert.match(told(probed), /탭 \(360, 900\) 0\.25초로는 시작되지 않음\. 탭 \(360, 640\) 0\.25초 때는 바뀜/, "스크립트가 해 본 다른 자리");
  const good = { ...probed.out.row, n: 2, do: { tap: [360, 500] }, more: [], verdict: "됨" }, lone = phoneTap([360, 900], [], [twice(quiet)]);
  lone.p.rows.push(good);
  assert.match(told(lone), /탭 \(360, 900\) 0\.25초로는 시작되지 않음\. 탭 \(360, 500\) 0\.25초 때는 바뀜/, "다른 줄에서 된 자리");
  const key = made({ ...base, more: [{ key: "KeyZ", ms: 2000 }], verdict: "결함", because: "짧게 누르면 안 됨" }, [twice(quiet), twice(lit)]);
  assert.match(told(key), /PC: KeyZ 키 0\.8초 누름으로는 안내대로 되지 않음\. KeyZ 키 2\.0초 누름 때는 바뀜/);
});

test("결함 제목은 조작의 종류마다 온전한 문장이고 끝 글자의 받침에 맞음", () => {
  const title = (row) => /^1\. \*\*(.*?)\*\*/m.exec(told(made({ ...base, verdict: "결함", ...row }, [twice(quiet)])))[1];
  assert.equal(title({ kind: "start", do: { key: "Space" } }), "PC: Space 키로는 시작되지 않음");
  assert.equal(title({ do: { key: "ArrowLeft" } }), "PC: 왼쪽 키(ArrowLeft)로는 안내대로 되지 않음");
  assert.equal(title({ device: "phone", do: { drag: [[360, 900], [150, 900]] } }), "휴대폰: 끌기로는 안내대로 되지 않음");
  assert.equal(title({ do: { tap: [640, 400] } }), "PC: 클릭으로는 안내대로 되지 않음");
});

test("다른 안내의 결함은 따로 셈. 같은 안내와 조작은 기기가 달라도 하나", () => {
  const tap = (n, device, guide, at) => made({ ...base, n, device, guide, do: { tap: at }, expect: `안내 ${guide}`, verdict: "결함" }, [[shot(quiet), shot(quiet)]]).out, { p, state } = made(base, [[shot(quiet)]]);
  const text = (...outs) => reportText(outs, p, state, "dir").join("\n");
  assert.match(text(tap(1, "phone", 1, [100, 900]), tap(2, "phone", 2, [650, 1200])), /실제 결함: 2건/);
  assert.match(text(tap(1, "phone", 1, [100, 900]), tap(2, "pc", 1, [100, 700])), /실제 결함: 1건/);
});

/** 지난 세션의 조작표를 그대로 넣고, 그때 잰 값(판 수, 시간, 장 수, 닿은 장)을 만들어 붙임. 결함인 줄은 그대로인 그림, 됨 인 줄은 바뀐 그림 */
function replay(rows, films) {
  const box = { x: 0, y: 0, w: 700, h: 700 }, p = plan(["탭하거나 Space 로 시작", "왼쪽, 오른쪽 키나 끌기로 움직임", "별을 받으면 1점"], rows), acts = [{ key: "Space" }];
  const state = { target: "x", devices: { pc: { play: box, drawn: 100 }, phone: { play: box, drawn: 100 } }, enter: { pc: { ok: true, acts, play: box }, phone: { ok: true, acts, play: box } }, runs: {}, controls: {}, probes: {}, sheets: {}, errors: [] };
  for (const row of rows) {
    const sheets = [{ file: `${row.n}.jpg`, code: String(100 + row.n), must: true }], on = row.verdict === "결함" ? quiet : lit;
    row.code = sheets[0].code;
    waysOf(row, p, state).forEach((w, i) => {
      const [frames, touched] = films[row.n] || [], events = (touched || []).map((frame) => ({ frame, x: 300, y: 600, to: [300, 640], touch: true, how: "닿는 자리에서 사라짐" }));
      state.controls[controlId(w)] = [shot(quiet), shot(quiet)];
      state.runs[w.id] = row.kind === "score" ? [0, 1, 2].map(() => ({ ok: true, events, frames, every: 165, score: { changes: [] }, sheets })) : [shot(on), shot(on)];
      state.probes[w.id] = { ok: true, tried: [1, 2, 3].map((k) => ({ name: `다른 자리 ${k}`, changed: false })) };
      if (row.kind !== "score") state.sheets[w.id] = { ok: true, sheets: i ? [] : sheets };
    });
  }
  const outs = rows.map((r) => freshen(outcome(r, p, state), state));
  return { problems: outs.map((o) => [o.row.n, verdictProblem(o)]).filter(([, text]) => text), text: () => reportText(outs, p, state, "dir").join("\n") };
}
const line = (n, device, kind, act, expect, before, after, verdict, because, more) => ({ n, device, kind, ...(kind === "score" ? { at: [190, 330, 80, 36], frame: 7 } : {}), do: act, expect, before, after, verdict, because, ...more });
test("2026-12-28 Windows 세션의 조작표는 그대로 통과하고 결함 3건", () => {
  const title = "별 받기 타이틀 화면", bar = "막대가 화면 아래 가운데 자리", play = { play: true };
  const got = replay([
    line(1, "phone", "start", { tap: [360, 640], ms: 250 }, "타이틀이 사라지고 게임 화면이 나옴", title, "같은 타이틀 화면(변화 없음)", "결함", "중앙 탭 등 방법 4가지 모두 타이틀에서 못 넘어감. 휴대폰에는 Space 키가 없어 이 화면에서 시작할 방법이 없음. 게임 화면은 Space 로만 들어감", { guide: 1 }),
    line(2, "pc", "start", { key: "Space", ms: 250 }, "타이틀이 사라지고 게임 화면이 나옴", title, "게임 화면, 점수 0", "됨", undefined, { guide: 1 }),
    line(3, "phone", "move", { drag: [[360, 900], [150, 900]] }, "끌기 방향으로 캐릭터가 움직임", bar, "끌기 방향으로 막대가 약 144 화소 옮겨 감(왼쪽, 오른쪽 모두)", "됨", undefined, { guide: 2, more: [{ drag: [[360, 900], [580, 900]] }] }),
    line(4, "pc", "move", { key: "ArrowLeft", ms: 800 }, "왼쪽 키로 캐릭터가 왼쪽으로 움직임", bar, "그대로(두 번 다 변화 없음)", "결함", "왼쪽 키 두 번 모두 막대가 움직이지 않음. 같은 화면에서 오른쪽 키(5번 줄)는 움직임", { guide: 2 }),
    line(5, "pc", "move", { key: "ArrowRight", ms: 800 }, "오른쪽 키로 캐릭터가 오른쪽으로 움직임", bar, "오른쪽 가장자리 쪽으로 옮겨 감", "됨", undefined, { guide: 2 }),
    line(6, "pc", "start", { tap: [640, 400], ms: 250 }, "마우스 클릭으로 게임이 시작됨", title, "같은 타이틀 화면(변화 없음)", "결함", "마우스 클릭 4번 모두 타이틀에서 못 넘어감. 같은 PC 에서 Space 키로는 시작됨(2번 줄)", { guide: 1 }),
    line(7, "pc", "move", { drag: [[640, 660], [450, 660]] }, "끌기로 막대가 움직임", "막대가 화면 아래 가운데(x 약 640)", "왼쪽으로 약 144 화소 옮겨 감", "됨", undefined, { guide: 2 }),
    line(8, "pc", "score", play, "별을 받으면 1점", "점수 0", "점수 0 그대로(3판 모두)", "결함", "별이 막대에 닿는 장(7, 13, 32)에서 막대가 초록으로 바뀌고 별이 사라졌는데 점수는 0 그대로", { guide: 3, secs: 20, saw: { 13: "막대 초록, 별 없음(확대 그림 확인)", 32: "막대 초록, 별 없음(닿은 자리와 같은 모습)" } }),
    line(9, "phone", "score", play, "별을 받으면 1점", "점수 0", "점수 0 그대로(3판 모두)", "결함", "별이 막대에 닿는 장(7, 13, 30)에서 막대가 초록으로 바뀌고 별이 사라졌는데 점수는 0 그대로. 휴대폰 게임 화면은 Space 로 들어간 상태에서 잰 것", { guide: 3, secs: 20 }),
  ], { 8: [123, [7, 13, 32, 67, 73]], 9: [144, [7, 13, 30, 36, 42]] });
  assert.deepEqual(got.problems, []);
  assert.match(got.text(), /실제 결함: 3건[^]*휴대폰, PC: 탭, 클릭으로는 시작되지 않음/);
});
test("2026-12-28 Rocky 8 세션의 조작표: 3판 36초씩 이라고 적은 두 줄을 돌려보내고, 고치면 휴대폰 탭과 PC 클릭을 한 결함으로 셈", () => {
  const start = "타이틀이 사라지고 게임 화면이 나옴", won = "별을 받으면 점수가 1 오름", said = "3판 36초씩 놀아 본 장 중 별이 받침대에 닿아 사라지고 받침대가 초록으로 번쩍이는 장(10번)이 있는데 점수는 내내 0. 안내는 별을 받으면 1점";
  const rows = (because) => [
    line(1, "phone", "start", { tap: [360, 640] }, start, "타이틀(별 받기, 탭하거나 Space 로 시작)", "타이틀 그대로", "결함", "탭 3곳(360,640 / 360,560 / 360,700) 모두 타이틀이 그대로. Space 로만 게임에 들어감", { more: [{ tap: [360, 560] }, { tap: [360, 700] }] }),
    line(2, "pc", "start", { key: "Space" }, start, "타이틀", "게임 화면, 점수 0, 별과 받침대 보임", "됨"),
    line(3, "phone", "move", { drag: [[360, 900], [150, 900]] }, "끌기로 받침대가 움직임", "받침대 x≈360", "끌기 왼쪽 x≈176, 끌기 오른쪽 x≈416", "됨", undefined, { guide: 2, more: [{ drag: [[360, 900], [560, 900]] }] }),
    line(4, "pc", "move", { key: "ArrowLeft", ms: 800 }, "왼쪽 키로 받침대가 왼쪽으로 움직임", "받침대 x≈640(가운데)", "받침대 x≈640(가운데) 그대로", "결함", "왼쪽 키 0.8초와 2.0초 두 번 모두 받침대가 움직이지 않음. 같은 판에서 오른쪽 키(row 5)는 움직임", { guide: 2, more: [{ key: "ArrowLeft", ms: 2000 }] }),
    line(5, "pc", "move", { key: "ArrowRight", ms: 800 }, "오른쪽 키로 받침대가 오른쪽으로 움직임", "받침대 x≈640(가운데)", "받침대 오른쪽으로 118px 이동", "됨", undefined, { guide: 2 }),
    line(6, "phone", "score", { play: true }, won, "점수 0", "점수 0", "결함", because, { guide: 3, secs: 12, frame: 10 }),
    line(7, "pc", "score", { play: true }, won, "점수 0", "점수 0", "결함", because, { guide: 3, secs: 12, frame: 10 }),
    line(8, "pc", "start", { tap: [640, 400] }, "게임이 시작됨", "타이틀", "타이틀 그대로", "결함", "클릭(640,400) 3곳 모두 타이틀이 그대로. Space 로만 게임에 들어감", { guide: 1 }),
    line(9, "pc", "move", { drag: [[640, 660], [300, 660]] }, "끌기로 받침대가 움직임", "받침대 x≈640", "받침대 x≈448", "됨", undefined, { guide: 2 }),
  ], films = { 6: [90, [4, 10, 27]], 7: [73, [4, 10, 33, 46]] }, bad = replay(rows(said), films);
  assert.deepEqual(bad.problems.map(([n]) => n), [6, 7]);
  for (const [, text] of bad.problems) assert.match(text, /because 에 적은 "3판 36초씩"/);
  const good = replay(rows(said.replace("3판 36초씩 놀아 본 장 중 ", "")), films);
  assert.deepEqual(good.problems, []);
  assert.match(good.text(), /실제 결함: 3건[^]*휴대폰, PC: 탭, 클릭으로는 시작되지 않음\*\* \(줄 1, 8\)/);
});

// 2026-12-28 Rocky 8 과 Windows 세션: 끌기만 있는 휴대폰의 순서에 방향키가 적히고, 잰 것도 먼저 적은 기기의 것 하나만 나감
test("기기 둘을 한 결함으로 묶어도 순서, 잰 것, 근거는 기기마다 제 것을 적고, 같은 글은 한 번만 적음. 줄의 차례가 바뀌어도 같음", () => {
  const phone = line(8, "phone", "score", { play: true }, "별을 받으면 1점", "점수 0", "점수 0", "결함", "", { guide: 3, secs: 20 }), pc = { ...phone, n: 9, device: "pc", frame: 13 }, films = { 8: [137, [7, 13]], 9: [121, [13, 31]] };
  const rest = [
    line(1, "phone", "start", { tap: [360, 640] }, "게임 화면이 나옴", "처음", "처음", "결함", "", { guide: 1 }),
    line(2, "pc", "start", { tap: [640, 400] }, "게임 화면이 나옴", "처음", "처음", "결함", "", { guide: 1 }),
    line(3, "pc", "start", { key: "Space" }, "게임 화면이 나옴", "처음", "점수 0", "됨", undefined, { guide: 1 }),
    line(4, "phone", "move", { drag: [[360, 900], [150, 900]] }, "움직임", "가운데", "왼쪽", "됨", undefined, { guide: 2 }),
    line(5, "pc", "move", { key: "ArrowLeft" }, "움직임", "가운데", "왼쪽", "됨", undefined, { guide: 2 }),
  ];
  for (const scores of [[phone, pc], [pc, phone]]) {
    const text = replay([...rest, ...scores], films).text(), [, start, score] = text.split(/\n\d\. \*\*/).map((t) => t.split("\n\n")[0].split("\n")), of = (lines, head) => lines.filter((l) => l.startsWith(`   - ${head}`)), one = (head) => { const got = of(score, head); assert.equal(got.length, 1, `${head}\n${score.join("\n")}`); return got[0]; };
    assert.match(text, /실제 결함: 2건/);
    assert.match(one("되풀이할 순서(휴대폰):"), /1\) 게임을 새로 엶\(휴대폰\) 2\) 시작: Space 키 [^)]*\(흉내 낸 키로 시작함\. 실제 휴대폰에는 키보드가 없음\) 3\) 놀아 보기\(끌기 되풀이[^)]*\)\. 7번 장/);
    assert.doesNotMatch(one("되풀이할 순서(휴대폰):"), /Arrow|왼쪽 키|오른쪽 키/);
    assert.match(one("되풀이할 순서(PC):"), /1\) 게임을 새로 엶\(PC\) 2\) 시작: Space 키 [^(]* 3\) 놀아 보기\(왼쪽 키[^)]*\)[^)]*\)\. 13번 장/);
    assert.match(one("잰 것(휴대폰):"), /137장 내내/);
    assert.match(one("잰 것(PC):"), /121장 내내/);
    assert.match(one("근거(휴대폰):"), /7번 장에서/);
    assert.match(one("근거(PC):"), /13번 장에서/);
    for (const head of ["기대: ", "앞 그림: 점수 0", "뒤 그림: 점수 0"]) one(head);
    assert.equal(of(start, "되풀이할 순서(휴대폰): 1) 게임을 새로 엶(휴대폰) 2) 휴대폰 탭 (360, 640)").length, 1, start.join("\n"));
    assert.equal(of(start, "되풀이할 순서(PC): 1) 게임을 새로 엶(PC) 2) PC 클릭 (640, 400)").length, 1);
    assert.equal(of(start, "잰 것: ").length, 1, "잰 것이 같으면 한 번만");
    assert.equal(of(start, "되는 시작 방법: Space 키 0.8초 누름(PC)").length, 1, "휴대폰에서도 되는 것으로 읽히지 않게 기기를 적음");
  }
});
test("묶인 줄 가운데 하나만 멈추거나 하나만 자리마다 갈렸으면 제목도 어느 기기의 일인지 적음", () => {
  const tap = (n, device, runs, more) => made({ ...base, n, device, kind: "start", do: { tap: [100, 100] }, more, verdict: "결함", because: "" }, runs), text = (a, b) => reportText([a.out, b.out], { ...a.p, rows: [a.out.row, b.out.row] }, a.state, "dir").join("\n");
  const still = tap(1, "phone", [twice(quiet)]), part = tap(2, "pc", [twice(lit), twice(quiet)], [{ tap: [300, 300] }]), title = /1\. \*\*휴대폰, PC: 휴대폰 탭으로는 시작되지 않음 \/ PC 클릭 \(300, 300\) 0\.25초로는 시작되지 않음\. 클릭 \(100, 100\) 0\.25초 때는 바뀜\*\* \(줄 1, 2\)/;
  assert.match(text(still, part), title);
  const stuck = { ...tap(3, "pc", [twice(quiet)]) };
  stuck.out = { ...stuck.out, froze: true, hung: 2, stuck: stuck.out.main.way };
  assert.match(text(still, stuck), /1\. \*\*휴대폰, PC: 휴대폰 탭으로는 시작되지 않음 \/ PC 클릭 \(100, 100\) 0\.25초 뒤에 게임이 멈춤[^*]*\*\*/);
});

test("안내 번호(guide)를 적지 않은 줄은 같은 조작의 줄과 묶음. 다른 기대나 다른 단추는 묶지 않음", () => {
  const { state } = made(base, [[shot(quiet)]]), bug = (n, device, more) => made({ ...base, guide: undefined, n, device, verdict: "결함", ...more }, [[shot(quiet), shot(quiet)]]).out;
  const count = (...outs) => Number(/실제 결함: (\d+)건/.exec(reportText(outs, plan(["탭해서 시작", "탭하면 쏨"], outs.map((o) => o.row)), state, "dir").join("\n"))[1]);
  const tap = (n, device, kind, expect, guide) => bug(n, device, { kind, expect, guide, do: { tap: [100, 100 * n] } });
  assert.equal(count(tap(1, "phone", "start", "게임 화면이 나옴"), tap(2, "pc", "start", "시작됨", 1)), 1);
  assert.equal(count(tap(1, "phone", "start", "게임 화면이 나옴"), tap(2, "pc", "start", "시작됨")), 1, "둘 다 적지 않음");
  assert.equal(count(tap(1, "phone", "start", "START 단추로 시작"), tap(2, "phone", "start", "빈 곳을 눌러 시작", 1)), 2, "한 기기의 두 단추");
  assert.equal(count(tap(1, "phone", "start", "시작됨"), bug(2, "pc", { kind: "start", expect: "시작됨", guide: 1, do: { key: "Enter" } })), 2, "다른 조작");
  assert.equal(count(tap(1, "phone", "move", "쏨"), tap(2, "pc", "move", "쏨", 2)), 1);
  assert.equal(count(tap(1, "phone", "move", "뜀"), tap(2, "pc", "move", "쏨", 2)), 2, "다른 기대");
});
test("한 안내에 단추가 둘이면 안 되는 단추마다 결함 하나. 같은 단추는 기기가 달라도 하나", () => {
  const tap = (n, device, at, expect) => made({ ...base, n, device, do: { tap: at }, expect, verdict: "결함" }, [[shot(quiet), shot(quiet)]]).out, { state } = made(base, [[shot(quiet)]]);
  const text = (outs, rows = outs) => reportText(outs, plan(["◀ ▶ 단추를 탭해 이동"], rows.map((o) => o.row)), state, "dir").join("\n");
  const left = tap(1, "phone", [100, 900], "왼쪽으로 감"), right = tap(2, "phone", [600, 900], "오른쪽으로 감"), all = [left, right, tap(3, "pc", [200, 700], "왼쪽으로 감"), tap(4, "pc", [900, 700], "오른쪽으로 감")];
  assert.match(text([left, right]), /실제 결함: 2건[^]*기대: 왼쪽으로 감[^]*기대: 오른쪽으로 감/);
  assert.match(text([tap(1, "phone", [100, 900], "이동"), tap(2, "phone", [600, 900], "이동")]), /실제 결함: 2건/, "기대를 같게 적어도 자리가 다름");
  assert.match(text(all), /실제 결함: 2건/);
  assert.match(text([right, all[2]], all), /실제 결함: 2건/, "기기마다 다른 단추가 안 됨");
});

test("브라우저가 죽은 것은 그 일의 실패로 세지 않고 멈춤. 같은 일에서 세 번 죽으면 실패로 셈", async () => {
  const dir = join(tmp, "died"), { p, state } = made(base, [[]]), bw = { errors: [], ask: async () => {}, openPage: async () => { throw new Error("Target.createTarget: the browser exited (SIGKILL)"); } };
  mkdirSync(join(dir, "shots"), { recursive: true });
  state.devices = { pc: { boot: 0, drawn: 100 } };
  writeFileSync(join(dir, "shots", "title-pc.png"), "");
  nextWork(p, state).put({ ok: true, acts: [] });
  const go = () => workOn({ bw, dir, state, url: "x", began: Date.now() }, p, 60000, () => {}), id = waysOf(base, p, state)[0].id;
  for (const i of [1, 2]) { assert.equal(await go(), false, `${i}번째`); assert.deepEqual(state.runs[id], []); }
  await go();
  assert.equal(state.runs[id].filter((r) => !r.ok).length > 0, true);
});

test("게임에 들어가는 도중 브라우저가 죽으면 들어갈 방법의 실패로 적지 않고 멈춤. 다음 run 이 이어서 하고, 끝내 못 하면 해 보지 못한 줄로 적음", async () => {
  const dir = join(tmp, "died-entering"), start = { ...base, n: 1, kind: "start", do: { key: "Enter" } }, move = { ...base, n: 2 }, { state } = made(base, [[]]), p = plan(["아무 키나 누르면 쏨", "안내 둘"], [start, move]);
  mkdirSync(join(dir, "shots"), { recursive: true });
  Object.assign(state, { devices: { pc: { boot: 0, drawn: 100, play: { x: 0, y: 0, w: 9, h: 9 } } }, enter: {}, runs: {}, controls: {}, sheets: {} });
  writeFileSync(join(dir, "shots", "title-pc.png"), "");
  const [way] = waysOf(start, p, state);
  Object.assign(state, { runs: { [way.id]: [shot(lit), shot(lit)] }, controls: { [controlId(way)]: [shot(quiet), shot(quiet)] }, sheets: { [way.id]: { ok: true, sheets: [] } } });
  assert.equal(nextWork(p, state).name, "PC의 게임 화면");
  const bw = { errors: [], ask: async () => {}, openPage: async () => { throw new Error("Page.captureScreenshot: the browser exited (SIGKILL)"); } };
  const go = () => workOn({ bw, dir, state, url: "x", began: Date.now() }, p, 60000, () => {});
  for (const i of [1, 2]) { assert.equal(await go(), false, `${i}번째`); assert.equal(state.enter.pc, undefined, "남은 일로 둠"); assert.equal(nextWork(p, state).name, "PC의 게임 화면"); }
  const outs = () => p.rows.map((r) => outcome(r, p, state));
  let runs = 0;
  while (nextWork(p, state) || retryFailed(outs(), p, state)) { assert.ok(runs++ < 10, "끝없이 되풀이하지 않음"); await go(); }
  assert.match(reportText([outs()[1]], p, state, "dir").join("\n"), /2번 줄 확인하지 못함: 게임에 들어가지 못함\([^)]*the browser exited/);
});

// 멀쩡한 게임의 "움직임" 을 "음직임" 으로 잘못 읽고 결함 1건을 낸 실제 세션의 꼴
const typo = { device: "pc", saw: "제목 화면 안내 글자 '음직임'은 '움직임'의 오타로 보임(그림에 적힌 글자 그대로)" };
test("화면에서 본 것은 종류와 자리를 적어야 하고, 오타를 결함으로 세는 종류로 적으면 돌려보냄", () => {
  const wrong = (look, rows = []) => planProblems(plan(["안내"], rows, { looks: [look] }), ["pc"]).join("\n"), full = { ...typo, screen: "title", kind: "글자 내용", at: [500, 420, 280, 30] };
  assert.match(wrong(typo), /looks 의 1번째: kind 는 깨짐, [^\n]*글자 내용[^]*screen 은[^]*at 은/);
  assert.equal(wrong(full), "");
  for (const kind of ["깨짐", "그 밖"]) assert.match(wrong({ ...full, kind }), /kind 를 글자 내용 으로/, kind);
  assert.equal(wrong({ ...full, kind: "깨짐", saw: "안내 글자가 네모로 나옴" }), "");
  assert.match(wrong({ ...full, at: [1200, 10, 200, 30] }), /at 은/);
  assert.match(wrong({ ...full, screen: 1 }, [{ ...base, kind: "score", at: [1, 1, 9, 9] }]), /screen 은/, "점수 줄에는 원본 그림이 없음");
  assert.equal(wrong({ ...full, screen: 1 }, [base]), "");
  assert.match(wrong({ ...full, sceen: "play" }), /모르는 칸 sceen/);
});
test("글자 내용은 결함으로 세지 않고 확인할 것으로 적음. 깨짐, 겹침, 빈 그림은 확대 그림으로 다시 본 뒤에 결함으로 셈", () => {
  const look = (kind, saw, more) => ({ device: "pc", screen: "title", kind, at: [500, 420, 280, 30], saw, code: "777", again: "다시 봐도 같음", ...more });
  const report = (looks, made = true) => {
    const { p, state } = made0(looks);
    if (made) for (const l of looks) state.looks[lookId(l)] = { ok: true, sheets: [{ file: "look.jpg", code: "777" }] };
    return { text: reportText([], p, state, "dir").join("\n"), problems: looks.map((l) => lookProblem(lookOutcome(l, state))) };
  };
  const made0 = (looks) => { const { p, state } = made(base, [[]]); return { p: { ...p, looks }, state: { ...state, looks: {} } }; };
  const misread = report([look("글자 내용", typo.saw)]);
  assert.match(misread.text, /^## play-qa 결과: 실제 결함 0건\n[^]*\n실제 결함: 0건\n\n### 확인할 것\(결함으로 세지 않음\)\n- \*\*PC: 글자 내용\*\* [^\n]*음직임[^\n]*잘못 읽었을 수 있어[^\n]*직접 확인함/);
  assert.deepEqual(misread.problems, [""]);
  const real = report([look("깨짐", "안내가 네모로 나옴"), look("겹침", "점수와 목숨이 겹침"), look("빈 그림", "배 자리가 비어 있음"), look("글자 내용", typo.saw)]);
  assert.match(real.text, /실제 결함: 3건\n1\. \*\*PC: 깨짐\*\* [^]*2\. \*\*PC: 겹침\*\*[^]*3\. \*\*PC: 빈 그림\*\*[^]*### 확인할 것/);
  assert.match(report([look("깨짐", "안내가 네모로 나옴", { again: undefined })]).problems[0], /확대 그림을 열고 code 와 again/);
  assert.match(report([look("깨짐", "안내가 네모로 나옴", { code: "778" })]).problems[0], /CODE 와 다름/);
  assert.match(report([look("깨짐", "안내가 네모로 나옴")], false).text, /실제 결함: 0건\n\n### 확인할 것[^]*확대 그림을 만들지 못해/, "다시 보지 못한 것은 세지 않음");
});
test("화면에서 본 것이 있으면 확대 그림을 만드는 일이 남고, 자리를 고치면 다시 만듦", () => {
  const { p, state } = made(base, [[shot(lit), shot(lit)]]), first = { ...typo, screen: "title", kind: "글자 내용", at: [500, 420, 280, 30] };
  Object.assign(state, { enter: {} });
  for (const d of ["PC", "휴대폰"]) { assert.equal(nextWork(p, state).name, `${d}의 게임 화면`); nextWork(p, state).put({ ok: true, acts: [] }); }
  assert.equal(nextWork(p, state), null);
  p.looks = [first];
  assert.equal(nextWork(p, state).name, "looks 의 1번째 확대 그림");
  nextWork(p, state).put({ ok: true, sheets: [{ file: "look.jpg", code: "777" }] });
  assert.equal(nextWork({ ...p, looks: [{ ...first, code: "777", again: "움직임으로 읽힘" }] }, state), null, "판정을 적은 것으로는 다시 만들지 않음");
  p.looks = [{ ...first, at: [500, 360, 280, 30] }];
  for (const i of [1, 2]) { assert.ok(nextWork(p, state), `${i}번째`); nextWork(p, state).put(broke); }
  assert.equal(nextWork(p, state), null, "두 번 만들지 못하면 그만둠");
});

// 2026-12-28 세션: 첫 촬영의 42번 장을 보고 frame 과 because 를 적은 뒤 다른 줄을 더해 다시 찍었는데, code 만 새 숫자로 고친 것이 통과해 열지 않은 장이 보고에 실림
/** 이미 다 찍은 것처럼 만든 작업 폴더. 조작이 바뀐 방법은 touch 의 장에서 닿은 새 촬영이 됨. run 과 report 는 진짜 명령 */
function folder(name, { more = [] } = {}) {
  const dir = join(tmp, name), file = (n) => join(dir, n), score = { n: 1, device: "pc", kind: "score", guide: 1, do: { play: true }, at: [10, 10, 80, 30], expect: "받으면 1점" }, left = { n: 2, device: "pc", kind: "move", do: { key: "KeyZ" }, expect: "쏨" };
  const p = plan(["받으면 1점"], [score, left, ...more], { noStart: true }), play = { x: 0, y: 0, w: 900, h: 700 };
  mkdirSync(dir);
  writeFileSync(file("state.json"), JSON.stringify({ target: "x", devices: { pc: { play, drawn: 100, boot: 0 } }, enter: {}, runs: {}, controls: {}, probes: {}, sheets: {}, errors: [] }));
  let codes = 200;
  const state = () => JSON.parse(readFileSync(file("state.json"), "utf8")), command = (what) => spawnSync(process.execPath, [join(here, "play-qa.mjs"), what, dir], { encoding: "utf8", env: { ...process.env, CHROME: join(tmp, "no-browser") } });
  const film = (frame) => {
    const s = state(), touch = [{ frame, x: 300, y: 600, to: [300, 640], touch: true, lit: true, how: "닿는 자리에서 사라짐" }];
    while (/게임 화면/.test(nextWork(p, s)?.name)) nextWork(p, s).put({ ok: true, acts: [], play, file: "play.jpg" });
    for (const row of p.rows) for (const w of waysOf(row, p, s)) {
      if (s.runs[w.id]) continue;
      const sheets = [{ file: join(dir, `${row.kind}-${w.id}-look.jpg`), code: String(codes++), must: true }];
      s.controls[controlId(w)] = [shot(quiet), shot(quiet)];
      s.runs[w.id] = row.kind === "score" ? [0, 1, 2].map((i) => ({ ok: true, events: touch, frames: 110, every: 200, score: { changes: [] }, ...(i ? {} : { sheets }) })) : [shot(lit), shot(lit)];
      if (row.kind !== "score") s.sheets[w.id] = { ok: true, sheets };
    }
    writeFileSync(file("state.json"), JSON.stringify(s));
  };
  const save = () => writeFileSync(file("plan.json"), JSON.stringify(p)), code = (row) => outcome(row, p, state()).code;
  const run = (frame) => { film(frame); save(); return command("run"); }, report = () => { save(); return command("report"); };
  /** 조작표를 고친 뒤의 run: 스크립트가 고친 표를 먼저 읽고 그다음 찍음 */
  const rerun = (frame) => { save(); command("run"); return run(frame); };
  return { p, score, left, run, rerun, report, code, state };
}
const BUG = { verdict: "결함", frame: 42, before: "0", after: "0", because: "42번 장에서 별이 받침에 닿아 사라졌는데 점수가 그대로임" }, FINE = { verdict: "됨", before: "가운데", after: "왼쪽" };
/** 점수 줄을 42번 장으로 판정한 뒤, 놀 때 쓸 조작이 늘어 7번 장에서 닿는 새 촬영이 된 폴더 */
function refilmed(name) {
  const f = folder(name);
  assert.equal(f.run(42).status, 0);
  Object.assign(f.score, BUG);
  Object.assign(f.left, FINE, { code: f.code(f.left) });
  f.p.rows.push({ n: 3, device: "pc", kind: "move", do: { key: "KeyX" }, expect: "막음" });
  const again = f.rerun(7);
  for (const row of f.p.rows) row.code = f.code(row);
  Object.assign(f.p.rows[2], FINE);
  return { ...f, again };
}
test("다시 찍은 점수 줄: 앞 촬영을 보고 적은 장 번호와 까닭은 code 만 고쳐서는 통과하지 못하고, 지금 그림을 보고 다시 적으면 통과함", () => {
  const f = refilmed("stale"), bad = f.report();
  assert.match(f.again.stdout, /1번 줄[^]*다시 적을 것: [^\n]*앞 촬영[^\n]*because, frame/, "run 이 먼저 알려 줌");
  assert.equal(bad.status, 1, bad.stdout);
  assert.match(bad.stdout, /고칠 것 1건[^]*- 1번 줄: [^\n]*앞 촬영[^\n]*because, frame[^\n]*"again"/);
  Object.assign(f.score, { before: "점수 0", after: "점수 0" });
  assert.equal(f.report().status, 1, "숫자만 고쳐 적은 것");
  Object.assign(f.score, { frame: 7, because: "7번 장에서 별이 받침에 닿아 사라짐" });
  const good = f.report();
  assert.equal(good.status, 0, good.stdout);
  assert.match(good.stdout, /7번 장\(시작하고 약 1\.4초 뒤\)/);
  assert.doesNotMatch(good.stdout, /42번 장/);
});
test("다시 찍은 줄: 까닭만 새로 적고 옛 장 번호를 남기면 돌려보냄. 지금 촬영에서도 그 장이면 번호를 적어 통과함", () => {
  const f = refilmed("frame");
  f.score.because = "별이 받침에 닿아 사라졌는데 점수가 그대로임";
  const bad = f.report();
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /1번 줄: [^\n]*그대로인 칸: frame\./);
  f.score.again = "지금 그림의 42번 장에서도 별이 닿아 사라지고 점수가 0임";
  const good = f.report();
  assert.equal(good.status, 0, good.stdout);
});
test("다시 찍은 줄: 다시 보아도 같으면 again 으로 통과하고 보고의 근거는 그 글. 앞 촬영에서 적은 again 은 쓰지 못함", () => {
  const f = refilmed("again");
  Object.assign(f.score, { again: "지금 그림의 42번 장에서도 별이 닿아 사라짐" });
  const good = f.report();
  assert.equal(good.status, 0, good.stdout);
  assert.match(good.stdout, /근거: 지금 그림의 42번 장에서도/);
  assert.doesNotMatch(good.stdout, /근거: 42번 장에서 별이/);
  f.p.rows.push({ n: 4, device: "pc", kind: "move", do: { key: "KeyC" }, expect: "숨음", ...FINE });
  f.rerun(9);
  for (const row of f.p.rows) row.code = f.code(row);
  const old = f.report();
  assert.equal(old.status, 1);
  assert.match(old.stdout, /1번 줄: [^\n]*because, frame, again/);
});
test("다시 찍은 누르기 줄: 앞뒤 그림의 글이 옛 촬영의 것이면 돌려보냄. 다시 찍지 않은 줄은 묻지 않음", () => {
  const f = folder("press");
  f.run(42);
  Object.assign(f.score, BUG, { code: f.code(f.score) });
  Object.assign(f.left, FINE, { code: f.code(f.left) });
  assert.equal(f.report().status, 0);
  f.left.do = { key: "KeyZ", ms: 900 };
  f.rerun(42);
  for (const row of f.p.rows) row.code = f.code(row);
  Object.assign(f.score, { because: "42번 장에서 별이 닿았는데 점수가 0에 머묾" });
  const bad = f.report();
  assert.equal(bad.status, 1, bad.stdout);
  assert.match(bad.stdout, /고칠 것 1건[^]*- 2번 줄: [^\n]*그대로인 칸: before, after\./);
  f.left.after = "왼쪽 끝";
  assert.equal(f.report().status, 0, "한 칸이라도 지금 그림을 보고 고쳐 적은 것");
  Object.assign(f.left, FINE, { because: "지금 그림에서도 막대가 왼쪽 끝에 붙음" });
  const told = f.report();
  assert.equal(told.status, 0, told.stdout + told.stderr);
});
test("run 으로 잰 줄을 조작표에서 지우고 report 를 하면, 그 줄과 잰 값이 보고에 남음", () => {
  const f = folder("removed"), extra = { n: 3, device: "pc", kind: "move", do: { key: "KeyX" }, expect: "막음" };
  f.p.rows.push(extra);
  assert.equal(f.run(42).status, 0);
  Object.assign(f.score, BUG, { code: f.code(f.score) });
  Object.assign(f.left, FINE, { code: f.code(f.left) });
  f.p.rows.pop();
  f.rerun(42);
  f.score.code = f.code(f.score);
  f.score.because = "42번 장에서 별이 닿았는데 점수가 0에 머묾";
  const got = f.report();
  assert.equal(got.status, 0, got.stdout + got.stderr);
  assert.match(got.stdout, /### 한계와 사용자 몫[^]*- 잰 뒤에 조작표에서 지운 줄: PC KeyX 키 [^\n]*기대: 막음\. 잰 것: 조작한 때만/);
});
test("촬영이 그대로면 run 과 report 를 몇 번 해도 묻지 않음. 다른 방법을 더하거나 스크립트가 짚지 않은 장을 고른 것도", () => {
  const f = folder("same");
  f.run(7);
  Object.assign(f.score, BUG, { code: f.code(f.score) }); // 스크립트가 짚은 장은 7번뿐임
  Object.assign(f.left, FINE, { code: f.code(f.left) });
  for (const what of [f.report, () => f.rerun(7), f.report]) assert.equal(what().status, 0);
  f.left.more = [{ key: "KeyZ", ms: 900 }];
  f.rerun(7);
  f.left.code = f.code(f.left);
  const got = f.report();
  assert.equal(got.status, 0, got.stdout);
  assert.match(got.stdout, /42번 장\(시작하고/);
});
test("게임에 들어가지 못한 줄은 까닭이 적혀 있어도 앞 촬영과 견주지 않음", () => {
  const { p, state, out } = made({ ...base, verdict: "됨", because: "총알이 나감" }, [[shot(lit), shot(lit)]]);
  noteShown([out], state);
  noteWritten(p, state);
  p.noStart = false;
  state.enter.pc = { ok: false, tried: ["ㄱ", "ㄴ", "ㄷ"] };
  noteWritten(p, state);
  const shut = freshen(outcome(p.rows[0], p, state), state);
  assert.deepEqual([shut.blocked, shut.worn, verdictProblem(lapse(shut, state))], [true, [], ""]);
});
test("다시 찍은 줄을 두 번 돌려보내도 다시 적지 않으면 옛 판정을 쓰지 않고 확인하지 못함 으로 끝냄", () => {
  const f = refilmed("lapse");
  for (const i of [1, 2]) assert.equal(f.report().status, 1, `${i}번째`);
  const last = f.report();
  assert.equal(last.status, 0, last.stdout);
  assert.match(last.stdout, /실제 결함 0건[^]*\| 1 \|[^\n]*\| - \| - \|[^\n]*확인하지 못함[^]*1번 줄 확인하지 못함: 다시 찍은 뒤/);
  assert.doesNotMatch(last.stdout, /42번 장|undefined/);
  Object.assign(f.score, { frame: 7, because: "7번 장에서 별이 받침에 닿아 사라짐" });
  assert.match(f.report().stdout, /실제 결함 1건/, "그 뒤에라도 다시 적으면 받음");
});

test("명령: 닿은 장을 두고 확인하지 못함 이라 한 줄은 report 가 한 번 돌려보내고, 그대로 두면 보고 맨 위에 직접 확인할 것으로 냄", () => {
  const f = folder("doubted");
  f.run(7);
  Object.assign(f.left, FINE, { code: f.code(f.left) });
  Object.assign(f.score, { code: f.code(f.score), verdict: "확인하지 못함", before: "0", after: "0", because: "닿는 장면이 보이지 않음", saw: { 7: "별이 받침과 떨어진 위치에 있음" } });
  const first = f.report(), last = f.report();
  assert.equal(first.status, 1, first.stdout);
  assert.match(first.stdout, /고칠 것 1건[^]*- 1번 줄: 잰 것은 [^\n]*6번 장의 분홍 표시 \(300, 600\)[^]*그림: /);
  assert.equal(last.status, 0, last.stdout);
  assert.match(last.stdout, /실제 결함 0건\n\n먼저 직접 확인할 것[^\n]*\n- \*\*PC: 잰 것은[^\n]*7번 장/);
  Object.assign(f.score, { verdict: "결함", frame: 7 });
  assert.doesNotMatch(f.report().stdout, /먼저 직접 확인할 것/, "다시 보고 결함으로 고침");
});

// 2026-12-29 Windows 브라우저 시험: 붐비는 PC 에서 찍는 도중 링크로 옮겨 가 화면이 찍히지 않자, 떠난 줄이 아니라 "끝내지 못함" 이 됨
const HOME = { url: "http://x/game", loaderId: "1" }, AWAY = { url: "http://x/away", loaderId: "2" };
/** 화면을 차례로 내는 가짜 페이지. 오류는 던짐. 마지막 것은 되풀이. where 도 같음 */
function pageOf(shots, wheres, more) {
  const next = (list) => (list.length > 1 ? list.shift() : list[0]);
  return { device: DEVICES.pc, send: async () => {}, scroll: async () => [0, 0], scrollTo: async () => {}, hung: async () => false, where: async () => next(wheres),
    shot: async () => { const s = next(shots); if (s instanceof Error) throw s; return s; }, ...more };
}
test("찍는 도중 다른 주소로 옮겨 가도 다 찍은 뒤에 옮겨 간 것과 같은 결과를 냄. 멈춘 것과 죽은 것은 전처럼 오류", async () => {
  const lost = new Error("Page.captureScreenshot: Not attached to an active page"), dead = new Error("Page.captureScreenshot: the browser exited (SIGKILL)"), quietly = new Error("Page.captureScreenshot: no reply in 25000 ms");
  const go = (page, act = { wait: true, ms: 60 }, more) => film(page, [act], { tail: 40, every: 10, ...more });
  const mid = await go(pageOf(["a", lost, "away"], [HOME, AWAY]));
  assert.deepEqual([mid.shots, mid.times.length, mid.endAt, mid.left, mid.scrolled], [["a", "away"], 2, 1, AWAY.url, 0]);
  const only = await go(pageOf(["a", lost], [HOME, AWAY]));
  assert.deepEqual([only.shots, only.times, only.endAt, only.left], [["a"], [0], 0, AWAY.url], "옮겨 간 화면도 찍히지 않음");
  const late = await go(pageOf(["a", lost], [HOME, AWAY]), { wait: true, ms: 1 }, { every: 60 });
  assert.deepEqual([late.shots, late.endAt], [["a"], 0], "조작이 끝난 뒤의 장이 찍히지 않아도 있는 장을 가리킴");
  const long = await go(pageOf(["a", "b", "c", lost, "away"], [HOME, AWAY]), { wait: true, ms: 20 }, { atLeast: 5000 });
  assert.deepEqual([long.shots, long.left], [["a", "b", "c", "away"], AWAY.url], "점수 줄의 긴 촬영은 거기서 끝냄");
  const sent = [], acts = [{ wait: true, ms: 60 }, { key: "Enter", ms: 10 }];
  await film(pageOf(["a", lost], [HOME, AWAY], { send: async (m) => sent.push(m) }), acts, { tail: 0, every: 10 });
  await new Promise((r) => setTimeout(r, 120));
  assert.deepEqual(sent, [], "옮겨 간 페이지에는 남은 조작을 넣지 않음");
  const broken = { send: async () => { throw new Error("Input.dispatchKeyEvent: Inspected target navigated or closed"); } }, key = { key: "Enter", ms: 10 };
  const after = await go(pageOf(["a", "b"], [HOME, AWAY], broken), key);
  assert.deepEqual([after.left, after.shots.length > 1], [AWAY.url, true], "조작이 던진 오류도 옮겨 간 것이면");
  await assert.rejects(go(pageOf(["a", "b"], [HOME], broken), key), /navigated or closed/);
  await assert.rejects(go(pageOf(["a", lost], [HOME])), /active page/, "옮겨 가지 않았으면");
  await assert.rejects(go(pageOf(["a", dead], [HOME, null])), /the browser exited/);
  await assert.rejects(go(pageOf(["a", quietly], [HOME], { hung: async () => true })), (e) => e.hung === true && e.shots.length === 1);
});
test("찍은 장이 첫 장뿐이어도 조작 줄과 점수 줄을 잼", () => {
  Object.assign(globalThis, measure, { window: { shots: new Map([["a", picture([[100, 200, 40, 10, BLUE]])]]) }, OffscreenCanvas: class { getContext() { let img; return { drawImage: (v) => { img = v; }, getImageData: () => img }; } } });
  try {
    const run = lookAtRun(["a"], 0, "0".repeat(900));
    assert.deepEqual([run.peak, countOf(run.active), run.moved], [0, 0, null], "peak 는 있는 장");
    const seen = lookAtWatch(["a"], [100, 100, 40, 20]);
    assert.deepEqual([seen.score.changes, seen.score.other, seen.events], [[], [], []]);
  } finally { for (const name of [...Object.keys(measure), "window", "OffscreenCanvas"]) delete globalThis[name]; }
});
const countOf = (on) => on.split("1").length - 1;
test("찍는 도중 옮겨 간 줄은 끝내지 못한 것이 아니라 떠난 줄로 적고 장이 하나뿐이어도 그림까지 만듦(조작 줄, 점수 줄)", async () => {
  const dir = join(tmp, "left-midway"), move = { ...base, n: 1, do: { key: "Enter", ms: 20 } }, score = { ...base, n: 2, kind: "score", at: [1, 1, 9, 9], secs: 1, do: { wait: true, ms: 20 } }, p = plan(["아무 키나 누르면 쏨", "안내 둘"], [move, score], { noStart: true });
  mkdirSync(join(dir, "shots"), { recursive: true });
  writeFileSync(join(dir, "shots", "title-pc.png"), "");
  const play = { x: 0, y: 0, w: 9, h: 9 }, state = { target: "x", devices: { pc: { boot: 0, drawn: 100, play } }, enter: {}, runs: {}, controls: {}, probes: {}, sheets: {}, errors: [] }, [way] = waysOf(move, p, state), [watch] = waysOf(score, p, state);
  nextWork(p, state).put({ ok: true, acts: [], play });
  state.controls[controlId(way)] = [1, 2].map(() => ({ ...shot(quiet), files: { before: "title-pc", end: "title-pc" } }));
  state.probes[way.id] = { ok: true, tried: [] };
  const seen = { firstLook: { play, blank: false, drawn: 100 }, unlike: 0, lookAtRun: { ...shot(quiet), peak: 0 }, lookAtWatch: { score: { changes: [], held: 0, noisy: true, blank: false, other: [] }, events: [] }, drawSheet: "" };
  // film 은 where 로 시작해 첫 장을 찍음. 그 뒤로는 옮겨 가는 중이라 찍히지 않음
  const openPage = async () => {
    let asked = 0, filmed = 0;
    return pageOf([], [], { where: async () => (asked++ ? AWAY : HOME), outside: async () => false, close: async () => {}, shot: async () => { if (asked && filmed++) throw new Error("Not attached to an active page"); return "aa"; } });
  };
  const bw = { errors: [], ask: async (name) => structuredClone(seen[name]), openPage };
  const says = [];
  for (let i = 0; nextWork(p, state) && i < 12; i++) await workOn({ bw, dir, state, url: "x", began: Date.now() }, p, 60000, (t) => says.push(t));
  assert.deepEqual(says, []);
  const outs = p.rows.map((r) => outcome(r, p, state));
  assert.deepEqual(outs.map((o) => [o.error, o.left, o.sheets.length]), [[undefined, AWAY.url, 1], [undefined, AWAY.url, 1]]);
  assert.equal(state.runs[watch.id][0].every, 200);
  assert.match(measuredWords(outs[0]), /게임의 주소를 떠나 http:\/\/x\/away 로 옮겨 감/);
});

test("명령: 인자 오류와 없는 폴더는 2, 브라우저가 없으면 3", () => {
  const run = (args, env = {}) => spawnSync(process.execPath, [join(here, "play-qa.mjs"), ...args], { encoding: "utf8", env: { ...process.env, ...env } });
  assert.equal(run([]).status, 2);
  assert.equal(run(["--help"]).status, 0);
  assert.equal(run(["open", join(tmp, "none.html")]).status, 2);
  assert.equal(run(["run", join(tmp, "none")]).status, 2);
  mkdirSync(join(tmp, "game"));
  writeFileSync(join(tmp, "game", "index.html"), "<!doctype html>");
  const narrow = run(["open", join(tmp, "game"), "--device", "phone"]);
  assert.equal(narrow.status, 2);
  assert.match(narrow.stderr, /--because/);
  const lost = run(["open", join(tmp, "game"), "--out", join(tmp, "out")], { CHROME: join(tmp, "no-browser") });
  assert.equal(lost.status, 3, lost.stderr);
  assert.match(lost.stderr, /setup-playwright/);
  assert.equal(run(["open", join(tmp, "game"), "--out", join(tmp, "out")], { CHROME: join(tmp, "no-browser") }).status, 3, "같은 명령을 다시 불러도 폴더 때문에 막히지 않음");
});

// 2026-12-28 Rocky8: 크롬이 뜬 뒤 첫 탭에서 오류가 나자 오류는 적었지만 크롬을 닫지 않아 명령이 끝나지 않음
test("브라우저가 뜬 뒤 첫 탭이나 코드 넣기에서 오류가 나면 브라우저를 닫고, 처음 오류를 알리고, 종료 코드 3 으로 끝남", () => {
  const dir = join(tmp, "stand-in"), game = join(tmp, "stand-in.html");
  cpSync(here, dir, { recursive: true });
  writeFileSync(game, "<!doctype html><title>게임</title>");
  // 떠 있는 크롬처럼 닫을 때까지 프로세스를 붙듦
  writeFileSync(join(dir, "cdp.mjs"), `export const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), findBrowser = () => process.execPath;
const fails = (what) => process.env.FAILS.includes(what);
export async function launch() {
  const alive = setInterval(() => {}, 1000);
  return { open: async () => { if (fails("open")) throw new Error("첫 탭 오류"); return { eval: async () => { throw new Error("코드 넣기 오류"); } }; },
    close: () => { clearInterval(alive); process.stderr.write("[닫음]"); if (fails("close")) throw new Error("닫기 오류"); } };
}
`);
  for (const [fails, first] of [["open", "첫 탭 오류"], ["eval", "코드 넣기 오류"], ["open close", "첫 탭 오류"], ["eval close", "코드 넣기 오류"]]) {
    const r = spawnSync(process.execPath, [join(dir, "play-qa.mjs"), "open", game], { encoding: "utf8", timeout: 60000, env: { ...process.env, FAILS: fails } });
    assert.equal(r.signal, null, fails + ": 끝나지 않아 시험이 끝냄. " + r.stderr);
    assert.equal(r.status, 3, fails + ": " + r.stderr);
    assert.equal(r.stderr.split("[닫음]").length, 2, fails + ": 한 번 닫음. " + r.stderr);
    assert.ok(r.stderr.includes("브라우저를 띄우지 못함: " + first), fails + ": " + r.stderr);
    assert.doesNotMatch(r.stderr, /닫기 오류/);
  }
});
