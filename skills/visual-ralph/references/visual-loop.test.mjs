// Tests for visual-loop.mjs: a run that read the viewport from the picture and called it an approval, shots left without a
// verdict, and a score that stopped at 84 while the measured numbers were not used.
// Run from the repo root: node --test skills/visual-ralph/references/visual-loop.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { granted, rightSize } from "./visual-loop.mjs";

const SCRIPT = fileURLToPath(new URL("./visual-loop.mjs", import.meta.url));
delete process.env.CLAUDE_CODE_SESSION_ID; // the record of the session these tests run in is not theirs
const FIRST = "목표.png 와 같게 index.html 을 고쳐 줘";
const [W, H] = [160, 120];

function chunk(kind, body) {
  const data = Buffer.concat([Buffer.from(kind, "latin1"), body]);
  let c = ~0;
  for (const b of data) { c ^= b; for (let k = 0; k < 8; k += 1) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; }
  const [len, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  len.writeUInt32BE(body.length);
  sum.writeUInt32BE(~c >>> 0);
  return Buffer.concat([len, data, sum]);
}
// A page with one bar `long` wide. `level`: another file with the same pixels. `w`, `h`: the size of the page.
function picture(long, level = 9, w = W, h = H) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) raw.writeUIntBE(y >= 40 && y < 60 && x >= 20 && x < 20 + long ? 0x2f6b4f : 0xf3ead8, y * (w * 3 + 1) + 1 + x * 3, 3);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", deflateSync(raw, { level })), chunk("IEND", Buffer.alloc(0))]);
}

const sent = (stdout) => /^\[보낼 글\]\n([^]*\n)\[보낼 글 끝\]\n/.exec(stdout)[1];

function setup(t) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "vr 고리-")));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const goal = join(home, "목표.png");
  writeFileSync(goal, picture(80));
  const dir = join(home, "artifacts", "today");
  const run = (cmd, ...args) => spawnSync(process.execPath, [SCRIPT, cmd, dir, ...args], { encoding: "utf8" });
  const approve = (...said) => run("approve", "--reference", goal, ...said.flatMap((s) => ["--said", s]));
  const shot = (n, long, level) => writeFileSync(join(dir, `shot-${n}.png`), picture(long, level));
  const verdict = (n, score, more = {}) => writeFileSync(join(dir, `verdict-${n}.json`), JSON.stringify({ score, verdict: score >= 90 ? "pass" : "revise", differences: ["막대가 짧음"], suggestions: ["늘림"], ...more }));
  return { home, goal, dir, run, approve, shot, verdict };
}

test("the first words name no viewport: refused with the question to send, and the same words again are refused again", (t) => {
  const { dir, approve, run } = setup(t);
  for (let i = 0; i < 2; i += 1) {
    const r = approve(FIRST);
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stdout, i ? /^승인이 아님: 물은 뒤에 더해진 말이 없음/ : /^승인이 아님: 사용자의 말에 화면 크기 160x120 이 없음/);
    assert.match(r.stdout, /거절, 미룸, 되물음은 승인이 아니니 approve 를 돌리지 않고 더 물음/);
    assert.match(r.stdout, /\n목표 그림은 목표\.png, 화면 크기\(viewport\)는 160x120 으로 진행해도 될까요\?[^\n]*\n$/);
  }
  assert.ok(!existsSync(join(dir, "approval.md")) && !existsSync(join(dir, "reference.png")));
  assert.match(run("next").stdout, /다음 할 일: 승인\(3단계\)/);
});

test("the answer is recorded word for word with the question, and the picture is copied", (t) => {
  const { dir, goal, approve, run } = setup(t);
  approve(FIRST);
  const r = approve(FIRST, "네, 그렇게 해 주세요 <b>-->");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const text = readFileSync(join(dir, "approval.md"), "utf8");
  assert.match(text, /- viewport: 160x120\n- 물은 글: 목표 그림은 목표\.png/);
  assert.ok(text.includes(`> ${FIRST}\n`) && text.includes("> 네, 그렇게 해 주세요 <b>-->\n"));
  assert.deepEqual(readFileSync(join(dir, "reference.png")), readFileSync(goal));
  assert.equal(approve(FIRST).status, 1, "the question is used up: the first words alone approve nothing");
  assert.match(run("next").stdout, /ralph 로 구현하고 shot-1\.png[^\n]*번호 없이 before\.png/);
});

test("which words approve", () => {
  const asked = { viewport: "800x600", sha256: "a", said: [FIRST] };
  const ok = (said, more = {}) => granted({ viewport: "800x600", sha256: "a", asked: null, made: false, said, ...more });
  for (const s of ["목표.png 와 같게, 800x600 으로", "목표.png 가 목표야. 가로 800 세로 600", "goal.png at 800 by 600"]) assert.ok(ok([s]), s);
  assert.ok(ok(["첫 화면은 1,440x900"], { viewport: "1440x900" }));
  for (const s of [FIRST, "목표-800x600.png 와 같게 고쳐 줘", "https://x.kr/800/600 처럼", "폭은 800", "1280x720 으로"]) assert.ok(!ok([s]), s);
  // What came after the question is read by the session, not sorted here: any way to say yes goes through.
  for (const s of ["네네", "오케이", "이대로 해 주세요", "네, 바꾸지 말고 그대로 진행해 주세요", "네, 그림 크기대로요", "yes, no changes"]) assert.ok(ok([FIRST, s], { asked }), s);
  assert.ok(!ok([FIRST], { asked }), "no answer yet");
  assert.ok(!ok(["$visual-ralph 목표.png 와 같게 고쳐 줘"], { asked }), "the first words in another form are no answer");
  assert.ok(!ok([FIRST, "네"], { asked: { ...asked, said: [FIRST, "네"] } }) && ok([FIRST, "네", "네"], { asked: { ...asked, said: [FIRST, "네"] } }), "the same word again is a new answer");
  assert.ok(ok([FIRST, "아니, 1280x720 으로 해"], { asked, viewport: "1280x720" }));
  assert.ok(!ok([FIRST, "네"], { asked, viewport: "1280x720" }), "a yes to another size");
  assert.ok(!ok([FIRST, "네"], { asked, sha256: "b" }), "a yes to another picture");
  assert.ok(!ok(["800x600 으로 만들어 줘"], { made: true }), "a generated picture is always shown first");
  assert.ok(ok(["800x600 으로 만들어 줘", "좋아"], { made: true, asked: { ...asked, said: ["800x600 으로 만들어 줘"] } }));
});

test("an approval.md nobody approved, or another reference.png, is no approval", (t) => {
  const { dir, approve, run } = setup(t);
  approve("목표.png 와 같게 160x120 으로");
  writeFileSync(join(dir, "reference.png"), picture(70));
  assert.match(run("next").stdout, /reference\.png 가 승인한 그림이 아님/);
  writeFileSync(join(dir, "approval.md"), `승인 원문: ${FIRST}\nviewport: 160x120 (그림 크기에서 읽음)\n`);
  assert.match(run("next").stdout, /approve 가 쓰지 않음/);
  assert.equal(run("report", "--ralph", "쓰이지 않는 규칙 없음", "--checks", "ok").status, 1);
});

// Codex on Windows wrote this approval.md itself, said "the image and the size the user gave are recorded as the approval",
// and a subagent had built the page before the user answered anything.
const CODEX_FIRST = "$banker-visual-ralph 목표.png 와 같게 index.html 을 고쳐 줘";
const NOTE = "Viewport: 160×120 (목표.png의 픽셀 크기)";

test("the picture's pixel size is not a viewport the user gave: not in approval.md, not as a note passed off as words", (t) => {
  const { dir, goal, approve, run, shot, verdict } = setup(t);
  for (const said of [[CODEX_FIRST], [CODEX_FIRST, NOTE], [`${CODEX_FIRST}\n\n${NOTE}`], [CODEX_FIRST, "viewport 160x120 (그림 크기에서 읽음)"], [CODEX_FIRST, "160x120, the image's pixel dimensions"]]) {
    const r = approve(...said);
    assert.equal(r.status, 1, said.join(" / "));
    assert.match(r.stdout, /하위 에이전트에도 맡기지 않음/);
    rmSync(join(dir, "approval-question.json"));
  }
  approve(CODEX_FIRST);
  assert.equal(approve(`${CODEX_FIRST}\n${NOTE}`).status, 1, "nor added to the first words after the question");
  copyFileSync(goal, join(dir, "reference.png"));
  writeFileSync(join(dir, "approval.md"), `\uFEFF# Reference approval\n\n승인 원문: "${CODEX_FIRST}"\n\n${NOTE}\n`);
  shot(1, 80);
  verdict(1, 94);
  const gate = run("next");
  assert.equal(gate.status, 3);
  assert.match(gate.stdout, /^다음 할 일: 승인\(3단계\)\. approval\.md 를 approve 가 쓰지 않음\n[^\n]*하위 에이전트에도 맡기지 않음/);
  const report = run("report", "--ralph", "쓰이지 않는 규칙 없음", "--checks", "npm test 통과");
  assert.equal(report.status, 1);
  assert.match(report.stdout, /^\[보낼 글\]\nvisual-ralph: 미완료\n미완료 까닭: 승인: [^]*\n승인: 없음\n/);
});

test("the user's own answer opens the gate, and next and the report quote it", (t) => {
  const { approve, run } = setup(t);
  approve(CODEX_FIRST);
  assert.equal(approve(CODEX_FIRST, "네, 그림 크기 160x120 그대로요").status, 0);
  const gate = run("next");
  assert.equal(gate.status, 1);
  assert.match(gate.stdout, /^승인 확인: 목표 reference\.png, viewport 160x120, 사용자 말 "네, 그림 크기 160x120 그대로요"\n다음 할 일: ralph 로 구현/);
  assert.match(run("report").stdout, /\n승인: [^\n]*viewport 160x120, 사용자 말 "네, 그림 크기 160x120 그대로요"\n/);
});

test("shot, verdict, edit: each next names the one thing to do, with the judge's words and the measured numbers", (t) => {
  const { dir, approve, run, shot, verdict } = setup(t);
  approve("목표.png 와 같게 160x120 으로");
  shot(1, 70);
  const judge = run("next");
  assert.equal(judge.status, 1);
  assert.match(judge.stdout, /판정이 없는 스샷 shot-1\.png\(verdict-1\.json 없음\)/);
  for (const f of ["reference.png", "shot-1.png", "diff-1.md"]) assert.ok(judge.stdout.includes(join(dir, f)) && existsSync(join(dir, f)), f);
  assert.match(judge.stdout, /\n\{"score": 0, "verdict": "revise"/);
  assert.match(judge.stdout, /\n글자 굵기는 측정값에 말이 없어도 눈으로 견준다\.[^\n]*글자 자리마다[^\n]*differences 에 적는다\. 측정값에 획의 양이 적힌 글자는 그 수를 함께 적고[^\n]*\n/);
  verdict(1, 84);
  const edit = run("next");
  assert.equal(edit.status, 1);
  assert.match(edit.stdout, /^승인 확인: [^\n]*\n다음 할 일: 편집\. shot-1\.png 는 84점/);
  assert.match(edit.stdout, /#2f6b4f 면 전체 목표 20,40 80x20, 결과 20,40 70x20[^]*측정값에 없는 것만[^]*- 막대가 짧음\n[^]*shot-2\.png 를 찍고/);
  shot(2, 80);
  verdict(2, 92);
  const done = run("next");
  assert.equal(done.status, 0, done.stdout);
  assert.match(done.stdout, /shot-2\.png 가 92점/);
});

test("a shot with the pixels of a judged one takes its verdict over with the reason; one other pixel does not", (t) => {
  const { dir, approve, run, shot, verdict } = setup(t);
  approve("목표.png 와 같게 160x120 으로");
  shot(9, 80);
  verdict(9, 92);
  shot(10, 80, 1);
  assert.notDeepEqual(readFileSync(join(dir, "shot-9.png")), readFileSync(join(dir, "shot-10.png")));
  const r = run("next");
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /^승인 확인: [^\n]*\nshot-10\.png 는 shot-9\.png 와 다른 화소가 0개라[^\n]*두 스샷끼리 견준 것이고, 목표 그림과의 차이는 diff-10\.md 에 있음\n/);
  const v = JSON.parse(readFileSync(join(dir, "verdict-10.json"), "utf8"));
  assert.deepEqual([v.score, v.same_as], [92, { shot: "shot-9.png", verdict: "verdict-9.json", differing_pixels: 0 }]);
  shot(11, 79);
  assert.match(run("next").stdout, /shot-11\.png\(verdict-11\.json 없음\)/);
});

test("a verdict holds for the shot and the reference it was given for: another picture under the same name has none", (t) => {
  const { home, dir, approve, run, shot, verdict } = setup(t);
  approve("목표.png 와 같게 160x120 으로");
  shot(1, 80);
  verdict(1, 95);
  assert.equal(run("next").status, 0);
  shot(1, 10);
  const report = run("report", "--ralph", "쓰이지 않는 규칙 없음", "--reviewer", "approved", "--checks", "npm test", "--checks-exit", "0");
  assert.equal(report.status, 1);
  assert.match(report.stdout, /까닭: verdict-1\.json 없음\n/);
  assert.match(readFileSync(join(dir, "diff-1.md"), "utf8"), /결과 20,40 10x20/, "measured again");
  verdict(1, 95);
  assert.equal(run("next").status, 0, "a verdict given after that counts");
  const other = join(home, "새.png");
  writeFileSync(other, picture(30));
  assert.equal(run("approve", "--reference", other, "--said", "새.png 로, 160x120").status, 0);
  const next = run("next");
  assert.equal(next.status, 1);
  assert.match(next.stdout, /verdict-1\.json 은 지금의 reference\.png 를 본 판정이 아니라 verdict-1\.old\.json 으로 옮김\n다음 할 일: 판정/);
  shot(1, 33); // taken again between the judge's instruction and its answer
  verdict(1, 95);
  assert.match(run("next").stdout, /verdict-1\.json 은 지금의 shot-1\.png 를 본 판정이 아니라/);
});

test("a JPEG approved after another picture does not take over the reference.png that is there", (t) => {
  const { home, dir, approve, run } = setup(t);
  approve("목표.png 와 같게 160x120 으로");
  const jpg = join(home, "goal.jpg");
  writeFileSync(jpg, Buffer.from("ffd8ffe000104a464946", "hex"));
  const again = () => run("approve", "--reference", jpg, "--said", "goal.jpg 로 160x120", "--viewport", "160x120").status;
  assert.equal(again(), 0);
  assert.match(run("next").stdout, /reference\.png 가 없음/);
  writeFileSync(join(dir, "reference.png"), picture(80));
  assert.equal(again(), 0);
  assert.ok(existsSync(join(dir, "reference.png")), "the shot of this same picture stays");
});

test("a shot of the wrong size is taken again before anyone judges it; the user's own size is not", (t) => {
  assert.equal(rightSize([160, 120], [160, 120], "160x120"), null);
  assert.match(rightSize([320, 240], [160, 120], "160x120"), /^160x120\(/);
  assert.match(rightSize([800, 600], [1600, 1200], "800x600"), /^1600x1200\([^)]*배율 2\)$/);
  for (const [is, ref] of [[[1280, 720], [800, 600]], [[2560, 1440], [800, 600]], [[1280, 3000], [1280, 2900]]]) assert.equal(rightSize(is, ref, "1280x720"), null, is.join("x"));
  assert.match(rightSize([800, 600], [800, 600], "1280x720"), /^너비 1280\(/);
  const { dir, goal, approve, run, verdict } = setup(t);
  approve("목표.png 와 같게 160x120 으로");
  writeFileSync(join(dir, "shot-1.png"), picture(40, 9, 80));
  verdict(1, 95);
  const next = run("next");
  assert.equal(next.status, 1);
  assert.match(next.stdout, /다음 할 일: 다시 찍기\. shot-1\.png 의 크기가 80x120 임\. 맞는 크기는 160x120\(viewport 160x120, 배율 1\)\n같은 이름/);
  assert.match(run("report").stdout, /까닭: shot-1\.png 의 크기가 80x120 임/);
  assert.equal(run("approve", "--reference", goal, "--viewport", "80x120", "--said", "목표.png 를 80x120 화면으로").status, 0);
  verdict(1, 95);
  const own = run("next");
  assert.equal(own.status, 0, own.stdout);
  const diff = readFileSync(join(dir, "diff-1.md"), "utf8");
  assert.match(diff, /승인한 viewport 80x120 에 맞으므로 다시 찍지 않는다/);
  assert.doesNotMatch(diff, /다시 찍어/);
});

test("a smaller size of the picture's own shape: the shot of that size is right, and a shot of the picture's size is not", (t) => {
  for (const [vw, vh] of [[1440, 960], [1080, 720], [900, 600]]) {
    assert.equal(rightSize([vw, vh], [1536, 1024], `${vw}x${vh}`), null, `${vw}x${vh}`);
    assert.match(rightSize([1536, 1024], [1536, 1024], `${vw}x${vh}`), new RegExp(`^너비 ${vw}\\(`));
  }
  assert.equal(rightSize([1280, 720], [1286, 724], "1280x720"), null);
  const { home, dir, run, verdict } = setup(t);
  const goal = join(home, "크게.png");
  writeFileSync(goal, picture(80, 9, 1536, 1024));
  assert.equal(run("approve", "--reference", goal, "--viewport", "1440x960", "--said", "크게.png 와 같게, 화면은 1440x960 으로").status, 0);
  writeFileSync(join(dir, "shot-1.png"), picture(80, 9, 1440, 960));
  assert.match(run("next").stdout, /\n다음 할 일: 판정\. 판정이 없는 스샷 shot-1\.png/);
  const diff = readFileSync(join(dir, "diff-1.md"), "utf8");
  assert.match(diff, /목표 reference\.png 1536x1024, 결과 shot-1\.png 1440x960\.[^]*승인한 viewport 1440x960 에 맞으므로 다시 찍지 않는다/);
  assert.doesNotMatch(diff, /다시 찍어/);
  verdict(1, 93);
  const next = run("next");
  assert.equal(next.status, 0, next.stdout);
  assert.doesNotMatch(next.stdout, /다시 찍기/);
  const done = run("report", "--ralph", "쓰이지 않는 규칙 없음", "--reviewer", "approved", "--checks", "npm test", "--checks-exit", "0");
  assert.equal(done.status, 0, done.stdout);
  assert.match(done.stdout, /^\[보낼 글\]\nvisual-ralph: 완료\n/);
});

test("a picture shot at a scale of 1.25 or 1.5: the shot of its size goes through, and doing what a refusal says always does", (t) => {
  for (const [viewport, ref] of [["1280x720", [1920, 1080]], ["1536x864", [1920, 1080]], ["960x540", [1920, 1080]], ["1440x960", [1536, 1024]], ["1080x720", [1536, 1024]], ["900x600", [1536, 1024]], ["1280x720", [800, 600]]]) {
    const [vw, vh] = viewport.split("x").map(Number);
    const why = rightSize([7, 7], ref, viewport);
    const scale = Number(/배율 ([\d.]+)\)$/.exec(why)[1]);
    assert.equal(rightSize([vw * scale, vh * scale], ref, viewport), null, `${viewport}: ${why}`);
    if (/^\d/.test(why)) assert.ok(why.startsWith(`${vw * scale}x${vh * scale}(`), why);
  }
  for (const [viewport, scale] of [["1280x720", "1.5"], ["1536x864", "1.25"]]) {
    const { home, dir, run, verdict } = setup(t);
    const goal = join(home, "크게.png");
    writeFileSync(goal, picture(80, 9, 1920, 1080));
    assert.equal(run("approve", "--reference", goal, "--viewport", viewport, "--said", `크게.png 와 같게, 화면은 ${viewport} 으로`).status, 0);
    writeFileSync(join(dir, "shot-1.png"), picture(80, 9, ...viewport.split("x").map(Number)));
    assert.ok(run("next").stdout.includes(`맞는 크기는 1920x1080(viewport ${viewport}, 배율 ${scale})`));
    writeFileSync(join(dir, "shot-1.png"), picture(80, 9, 1920, 1080));
    assert.match(run("next").stdout, /\n다음 할 일: 판정\./);
    assert.doesNotMatch(readFileSync(join(dir, "diff-1.md"), "utf8"), /크기가 달라|면 전체/);
    verdict(1, 97);
    assert.equal(run("next").status, 0);
    const done = run("report", "--ralph", "쓰이지 않는 규칙 없음", "--reviewer", "approved", "--checks", "npm test", "--checks-exit", "0");
    assert.equal(done.status, 0, done.stdout);
    assert.match(done.stdout, /^\[보낼 글\]\nvisual-ralph: 완료\n/);
  }
});

test("a page longer than the viewport is met at the picture's own width and scale, where its pixels lie on the picture's", (t) => {
  for (const [is, ref] of [[1280, [1280, 3000]], [1600, [1600, 3000]], [1920, [1920, 3000]], [2560, [2560, 6000]], [3840, [3840, 9000]]]) {
    for (const long of [2900, ref[1]]) assert.equal(rightSize([is, long], ref, "1280x720"), null, `${is}x${long}`);
    const why = rightSize([is === 1280 ? 2560 : 1280, 3000], ref, "1280x720");
    assert.equal(why, `너비 ${is}(viewport 1280x720, 배율 ${is / 1280})`);
  }
  assert.equal(rightSize([1024, 768], [1536, 1024], "1024x768"), null, "a picture shorter than the viewport at 1.5 is no longer page");
  for (const [scale, w] of [["1.25", 400], ["1.5", 480], ["2", 640]]) {
    const { home, dir, run, verdict } = setup(t);
    const goal = join(home, "긴.png");
    writeFileSync(goal, picture(80, 9, w, 600));
    assert.equal(run("approve", "--reference", goal, "--viewport", "320x180", "--said", "긴.png 와 같게, 화면은 320x180 으로").status, 0);
    writeFileSync(join(dir, "shot-1.png"), picture(60, 9, 320, 600));
    assert.ok(run("next").stdout.includes(`맞는 크기는 너비 ${w}(viewport 320x180, 배율 ${scale})`));
    writeFileSync(join(dir, "shot-1.png"), picture(80, 9, w, 560));
    assert.match(run("next").stdout, /\n다음 할 일: 판정\./);
    const diff = readFileSync(join(dir, "diff-1.md"), "utf8");
    assert.match(diff, /다른 화소 0\.00%[^]*승인한 viewport 320x180 에 맞으므로 다시 찍지 않는다/);
    assert.doesNotMatch(diff, /면 전체|다시 찍어/);
    verdict(1, 95);
    assert.equal(run("next").status, 0);
    const done = run("report", "--ralph", "쓰이지 않는 규칙 없음", "--reviewer", "approved", "--checks", "npm test", "--checks-exit", "0");
    assert.equal(done.status, 0, done.stdout);
  }
});

test("the report: every reason it is not done, then the finished lines", (t) => {
  const { dir, approve, run, shot, verdict } = setup(t);
  approve("목표.png 와 같게 160x120 으로");
  shot(1, 70);
  shot(2, 79);
  writeFileSync(join(dir, "verdict-1.json"), "{ 깨짐");
  verdict(2, 88, { independent: false });
  const open = run("report");
  assert.equal(open.status, 1);
  assert.match(open.stdout, /^\[보낼 글\]\nvisual-ralph: 미완료\n미완료 까닭: verdict-1\.json JSON 이 아님\. 마지막 점수 88 이 90 미만\. ralph 의 슬롭 정리\(--ralph\)가 없음\. ralph 검토자의 승인이 없음\(--reviewer 없음\)\. 빌드와 시험[^\n]*없음\n/);
  verdict(1, 70);
  verdict(2, 95, { independent: false });
  const out = join(dir, "..", "report.md");
  const said = ["--ralph", "중복 규칙 1건을 지움. index.html 만 봄.", "--checks", "npm test 1 통과"];
  for (const [more, why] of [[[], /검토자의 승인이 없음\(--reviewer 없음\)\. 빌드와 시험이 통과하지 않음\(--checks-exit 없음\)/], [["--reviewer", "none", "--checks-exit", "0"], /승인이 없음\(--reviewer none\)\n/], [["--reviewer", "approved", "--checks-exit", "3"], /까닭: 빌드와 시험이 통과하지 않음\(--checks-exit 3\)\n/]]) {
    const no = run("report", ...said, ...more);
    assert.equal(no.status, 1, more.join(" "));
    assert.match(no.stdout, why);
  }
  assert.equal(run("report", ...said, "--reviewer", "아마 승인").status, 2);
  const r = run("report", ...said, "--reviewer", "approved", "--checks-exit", "0", "--out", out);
  assert.equal(r.status, 0, r.stdout);
  assert.equal(readFileSync(out, "utf8"), sent(r.stdout));
  assert.match(r.stdout, /^\[보낼 글\]\nvisual-ralph: 완료\n승인: [^\n]*approval\.md, viewport 160x120, 사용자 말 "[^\n]*"\n판정: [^\n]*verdict-2\.json, score 95, 스샷 shot-2\.png, 독립 판정 아님\. 점수 흐름 70, 95\n판정을 받기 전에 다음 스샷을 찍은 것: shot-1\.png\nralph 의 슬롭 정리: 중복 규칙 1건을 지움\. index\.html 만 봄\.\nralph 의 검토: 검토 기록을 읽지 못함\([^\n]*\)\. 이 실행이 적은 판정은 approved\n빌드와 시험: npm test 1 통과 \(종료 코드 0\)\n비용 한도: [^\n]*\n색과 간격의 이름: 재지 못함[^\n]*\n남은 차이:\n픽셀 비교\(관측\)[^]*판정자가 적은 차이\(눈으로 본 것이 섞임\. 위의 잰 값과 어긋나면 잰 값이 맞음\):\n- 막대가 짧음\n이 보고의 파일: [^\n]*report\.md\n\[보낼 글 끝\]\n지금 할 일: 사용자는 이 출력을 보지 못함[^\n]*그대로, 언어도 그대로[^\n]*앞이나 뒤에 바꾼 것의 설명[^\n]*덧붙이지 않음[^\n]*\n마지막 답의 첫 줄은 "visual-ralph: 완료", 끝 줄은 "이 보고의 파일: [^\n]*report\.md" 이고 그 사이까지 모두 \d+줄임[^\n]*\n$/);
});

// One run named a report file that was not there; another stopped at 88 without report and wrote its own.
test("report leaves its text in the folder and names the file, and next names the command for a run that stops short", (t) => {
  const { dir, approve, run, shot, verdict } = setup(t);
  approve("목표.png 와 같게 160x120 으로");
  shot(1, 70);
  verdict(1, 88);
  const lines = run("next").stdout.split("\n");
  assert.match(lines[1], /^다음 할 일: 편집/);
  assert.ok(lines[2].includes(`이 명령이 낸 글을 보냄: node '${SCRIPT}' report '${dir}'`), lines[2]);
  const r = run("report");
  assert.equal(r.status, 1);
  const file = join(dir, "report.md");
  assert.equal(readFileSync(file, "utf8"), sent(r.stdout));
  assert.ok(sent(r.stdout).endsWith(`\n이 보고의 파일: ${file}\n`));
  assert.match(r.stdout, /\n\[보낼 글 끝\]\n지금 할 일: 부를 수 있는데 부르지 않은 것이 남았으면 보내지 않고[^\n]*멈춘 까닭[^\n]*사용자가 정할 것은 답에 덧붙이지 않고 --stopped [^\n]*모두 그대로[^\n]*\n마지막 답의 첫 줄은 "visual-ralph: 미완료", 끝 줄은 "이 보고의 파일: [^\n]*report\.md" 이고 그 사이까지 모두 \d+줄임[^\n]*\n$/);
  assert.ok(r.stdout.includes(` 모두 ${sent(r.stdout).trimEnd().split("\n").length}줄임`));
  verdict(1, 95);
  assert.ok(run("next").stdout.includes(`report '${dir}' --ralph '`));
});

// A run read diff-2.md right after shot-2, edited by it, and had both shots judged afterwards.
test("a shot without a verdict: its numbers say so first, the next shot is not measured, and the report tells it", (t) => {
  const { home, dir, approve, run, shot, verdict } = setup(t);
  approve("목표.png 와 같게 160x120 으로");
  const diff = (n) => readFileSync(join(dir, `diff-${n}.md`), "utf8");
  shot(1, 60);
  assert.match(run("next").stdout, /\n판정 에이전트를 띄워 [^\n]*그 전에는 화면 코드를 고치지 않고/);
  assert.match(diff(1), /^판정 전임\. [^\n]*verdict-1\.json 을 저장하기 전에는 화면 코드를 고치지 않음\n픽셀 비교/);
  shot(2, 70);
  assert.match(run("next").stdout, /shot-1\.png\(verdict-1\.json 없음\), shot-2\.png\(verdict-2\.json 없음\)[^]*diff-1\.md/);
  assert.ok(!existsSync(join(dir, "diff-2.md")));
  assert.match(run("report").stdout, /\n남은 차이:\n재지 않음\(앞 스샷의 판정이 없음\)\n/);
  verdict(1, 60);
  assert.match(run("next").stdout, /판정이 없는 스샷 shot-2\.png\(/);
  assert.match(diff(1), /^픽셀 비교/);
  assert.match(diff(2), /^판정 전임/);
  verdict(2, 80);
  const edit = run("next").stdout;
  assert.match(edit, /다음 할 일: 편집\. shot-2\.png/);
  assert.doesNotMatch(edit, /판정 전임/);
  shot(3, 80);
  run("next");
  verdict(3, 95);
  assert.match(run("report").stdout, /점수 흐름 60, 80, 95\n판정을 받기 전에 다음 스샷을 찍은 것: shot-1\.png\n/, "shot-2 had its verdict in time");
  const other = join(home, "새.png");
  writeFileSync(other, picture(30));
  run("approve", "--reference", other, "--said", "새.png 로, 160x120");
  run("next");
  for (const n of [1, 2, 3]) verdict(n, 91);
  assert.doesNotMatch(run("report").stdout, /판정을 받기 전에/, "another reference sets every verdict aside: that is no skipping");
});

test("a picture that is no PNG asks for a PNG of it; words from a file; wrong arguments exit 2; --help exits 0", (t) => {
  const { home, dir, goal, run } = setup(t);
  const jpg = join(home, "goal.jpg");
  writeFileSync(jpg, Buffer.from("ffd8ffe000104a464946", "hex"));
  const said = join(home, "said.md");
  writeFileSync(said, "\uFEFFgoal.jpg 와 같게\n\"160x120\" 으로");
  assert.equal(run("approve", "--reference", jpg, "--said", said).status, 2, "the size of a JPEG is not read");
  assert.match(run("approve", "--reference", jpg, "--said", said, "--viewport", "160x120").stdout, /160x120 로 찍은 PNG 를 [^\n]*reference\.png/);
  assert.match(run("next").stdout, /reference\.png 가 없음/);
  copyFileSync(goal, join(dir, "reference.png"));
  assert.match(run("next").stdout, /shot-1\.png/);
  for (const args of [["approve", "--made", "--said"], ["approve", "--reference", join(home, "none.png"), "--said", "a"], ["approve", "--reference", goal], ["next", "--heat"], ["score"], ["approve", "--reference", goal, "--said", "a", "--viewport", "넓게"]]) assert.equal(run(...args).status, 2, args.join(" "));
  assert.match(run("approve", "--made", "--reference", goal, "--said", "160x120").stdout, /아직 보지 못함/);
  assert.equal(spawnSync(process.execPath, [SCRIPT, "--help"]).status, 0);
});

// A repo whose page was committed a day before the run, with the run's folder where the skill puts it.
function repoRun(t, { files = {}, folder = ".omc" } = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "vr 저장소-")));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const put = (name, text) => { mkdirSync(dirname(join(home, name)), { recursive: true }); writeFileSync(join(home, name), text); };
  put("index.html", "<style>\nbody { margin: 0; }\n</style>\n");
  for (const [name, text] of Object.entries(files)) put(name, text);
  const date = new Date(Date.now() - 86400000).toISOString(), env = { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  for (const args of [["init", "-q"], ["add", "."], ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "--no-verify", "-m", "앞"]]) assert.equal(spawnSync("git", ["-C", home, ...args], { env }).status, 0);
  put("목표.png", picture(80));
  const dir = join(home, folder, "artifacts/visual-ralph/today"), session = "session-1";
  const run = (cmd, ...args) => spawnSync(process.execPath, [SCRIPT, cmd, dir, ...args], { encoding: "utf8", env: { ...process.env, CLAUDE_CODE_SESSION_ID: session } });
  assert.equal(run("approve", "--reference", join(home, "목표.png"), "--said", "160x120 으로 해 줘").status, 0);
  writeFileSync(join(dir, "shot-1.png"), picture(80));
  writeFileSync(join(dir, "verdict-1.json"), JSON.stringify({ score: 96, differences: [] }));
  return { home, dir, run, put, state: (s) => put(`.omc/state/sessions/${session}/ralph-state.json`, JSON.stringify(s)) };
}
const BARE = `<style>
body { margin: 0; padding-top: 48px; background: #f3ebd9; color: #3a2c1e; }
.card { padding: 32px; background: #fffaf0; border: 2px solid #e2d3b8; }
.row { gap: 16px; margin-bottom: 10px; }
</style>
`;
const NAMED = `<style>
:root { --page: #f3ebd9; --ink: #3a2c1e; --card: #fffaf0; --line: #e2d3b8; --space-l: 32px; }
body { margin: 0; padding-top: 48px; background: var(--page); color: var(--ink); }
.card { padding: var(--space-l); background: var(--card); border: 2px solid var(--line); }
.row { gap: 16px; margin-bottom: 10px; }
</style>
`;
const DONE = ["--ralph", "쓰이지 않는 규칙 없음", "--reviewer", "approved", "--checks", "npm test", "--checks-exit", "0"];

test("colors and spacing left as bare values are the next thing to do after the 90, until they have names or a reason is written", (t) => {
  const { home, dir, run, put } = repoRun(t);
  put("index.html", BARE);
  const r = run("next");
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /다음 할 일: 이름 붙이기\. shot-1\.png 는 96점이지만 이 작업이 더한 색 4가지\(#f3ebd9[^\n]*와 간격 4가지\(48px[^\n]*\n멈춤 조건에[^\n]*\n[^\n]*:root[^\n]*\n[^\n]*shot-2\.png[^\n]*이어 적힘\n/);
  assert.match(sent(run("report", ...DONE).stdout), /^visual-ralph: 미완료\n미완료 까닭: 색 4가지[^\n]*이름 없이 값 그대로임\n/);
  assert.equal(run("next", "--tokens", "메일 서식이라 변수를 못 씀(README.md)").status, 0);
  assert.match(sent(run("report", ...DONE).stdout), /^visual-ralph: 완료\n[^]*색과 간격의 이름: 색은 이름 없음, 값 그대로 4가지\(#f3ebd9[^\n]*\)\. 간격은 이름 없음, 값 그대로 4가지\(48px[^\n]*\)\. 까닭: 메일 서식이라 변수를 못 씀\(README\.md\)\. /);
  rmSync(join(dir, "tokens.md"));
  put("index.html", NAMED);
  assert.equal(run("next").status, 0);
  assert.match(sent(run("report", ...DONE).stdout), /^visual-ralph: 완료\n[^]*색과 간격의 이름: 색은 이름 있음, 값 그대로인 것 없음\. 간격은 이름 있음, 값 그대로 3가지\(48px, 16px, 10px\)\. 작업 전 커밋 뒤에 더하거나 바꾼 줄/);
  assert.ok(home);
});

// One name in a kind ends the asking for more; the report took that for "none left", with a margin of 20px in the page.
test("the report says which bare values are left beside the names, of the lines the run changed alone", (t) => {
  const css = (...rules) => `<style>\n${rules.join("\n")}\n</style>\n`;
  const cases = {
    "이름 하나와 값 둘": [css(":root { --space-m: 16px; }", ".a { padding: var(--space-m); margin-bottom: 20px; }", ".b { margin: 10px 0 0; }"), "색은 더한 것 없음. 간격은 이름 있음, 값 그대로 2가지(20px, 10px)"],
    "모두 이름": [css(":root { --ink: #3a2c1e; --space-m: 16px; }", ".a { color: var(--ink, #000); padding: 0 var(--space-m); width: 560px; }"), "색은 이름 있음, 값 그대로인 것 없음. 간격은 이름 있음, 값 그대로인 것 없음"],
    "이름이 하나도 없음": [css(".a { color: #3a2c1e; padding: 12px; }"), "색은 이름 없음, 값 그대로 1가지(#3a2c1e). 간격은 이름 없음, 값 그대로 1가지(12px)"],
    "더한 것이 없음": [css("body { margin: 0; }", ".a { display: flex; }"), "색은 더한 것 없음. 간격은 더한 것 없음"],
    "한 값에 이름과 값": [css(".a { margin: var(--space-m) auto 24px; border: 1px solid var(--line); }"), "색은 이름 있음, 값 그대로인 것 없음. 간격은 이름 있음, 값 그대로 1가지(24px)"],
    "한 줄의 객체": ['<script>const s = { color: theme.ink, padding: "8px", width: "40px" };</script>\n', "색은 이름 있음, 값 그대로인 것 없음. 간격은 이름 없음, 값 그대로 1가지(8px)"],
    "많으면 다섯까지": [css(":root { --space-m: 16px; }", ...[1, 2, 3, 4, 5, 6].map((n) => `.a${n} { gap: ${n}px; }`)), "색은 더한 것 없음. 간격은 이름 있음, 값 그대로 6가지(1px, 2px, 3px, 4px, 5px 등)"],
  };
  for (const [name, [html, said]] of Object.entries(cases)) {
    const { run, put } = repoRun(t);
    put("index.html", html);
    assert.equal(run("next").status, 0, name);
    const { stdout } = run("report", ...DONE);
    assert.match(sent(stdout), /^visual-ralph: 완료\n/, name);
    assert.ok(stdout.includes(`\n색과 간격의 이름: ${said}. 작업 전 커밋 뒤에`), `${name}: ${stdout}`);
  }
  const old = ".old { margin: 7px; color: #123456; }", { run, put } = repoRun(t, { files: { "index.html": css(old) } });
  put("index.html", css(old, ".a { gap: 9px; }"));
  put("big.css", `.a { gap: 3px; }\n${" ".repeat(600 * 1024)}`);
  assert.match(sent(run("report", ...DONE).stdout), /\n색과 간격의 이름: 색은 더한 것 없음\. 간격은 이름 없음, 값 그대로 1가지\(9px\)\. 읽지 못해 세지 않은 파일 1가지\(big\.css\)\. /);
});

test("the report does not say that the judge found no difference when there is no verdict", (t) => {
  const { dir, run } = repoRun(t);
  assert.match(sent(run("report", ...DONE).stdout), /\n판정자가 적은 차이[^\n]*\n- 없음\n/);
  rmSync(join(dir, "verdict-1.json"));
  assert.match(sent(run("report", ...DONE).stdout), /\n판정자가 적은 차이[^\n]*\n- 판정이 없어 모름\n/);
});

test("a repo that names its values another way, or a run that added few, is not sent back", (t) => {
  const tsx = (cls) => `export const Card = () => <div className="${cls}" />;\n`;
  const cases = {
    "Sass 변수": { "src/card.scss": "$page: #f3ebd9;\n$space-m: 16px;\n.a { background: $page; padding: $space-m; margin: 1px 2px 3px; color: #111; border-color: #222; }\n" },
    "Tailwind 눈금": { "src/Card.tsx": tsx("bg-amber-50 text-stone-800 p-8 gap-4 bg-[#111111] text-[#222222] border-[#333333] p-[1px] m-[2px] gap-[3px]") },
    "테마 파일": { "src/theme.ts": "export const theme = { color: { page: '#f3ebd9', ink: '#3a2c1e', card: '#fffaf0' }, space: ['8px', '16px', '32px'] };\n", "src/Card.tsx": "const s = { color: theme.color.ink, padding: theme.space[1] };\n" },
    "값 몇 개": { "src/a.css": ".a { color: #fff; box-shadow: 0 1px 2px rgba(0,0,0,.1); width: 560px; height: 40px; padding: 8px 12px; margin: 0; }\n" },
    "화면이 아닌 파일": { "test/page.test.mjs": "const a = { color: '#111111', background: '#222222', borderColor: '#333333' };\n", "docs/a.md": BARE },
  };
  for (const [name, files] of Object.entries(cases)) {
    const { run, put } = repoRun(t);
    for (const [file, text] of Object.entries(files)) put(file, text);
    const r = run("next");
    assert.equal(r.status, 0, `${name}: ${r.stdout}${r.stderr}`);
  }
  const { run, put } = repoRun(t, { files: { "src/theme.css": ":root { --page: #ffffff; }\n" } });
  put("src/Card.tsx", tsx("bg-[#111111] text-[#222222] border-[#333333]"));
  assert.match(run("next").stdout, /색 3가지\(#111111, #222222, #333333\)가 값 그대로[^]*이름을 두는 파일\(src\/theme\.css\)에 맞춰 더하고/);
});

test("after the 90 the steps end with ralph off and then the report, which asks for that twice and then does it itself", (t) => {
  const { dir, run, state } = repoRun(t);
  assert.match(run("next").stdout, /다음 할 일은 이 차례다[^\n]*\n1\. ralph 의 검토자[^\n]*\n2\. [^\n]*ralph-signoff\.mjs' '[^\n]*closeout, verify 까지 함\(둘 다 --session session-1 가 있어야 함\)\. cancel 은 아직 부르지 않음[^\n]*dist 함수로 채우지 않고[^\n]*\n3\. [^\n]*마지막 답[^\n]*ralph 를 끄는 호출을 내니[^\n]*visual-loop\.mjs' report /);
  state({ active: true, started_at: new Date().toISOString() });
  const held = run("report", ...DONE, "--out", join(dir, "out.md"));
  assert.equal(held.status, 1);
  assert.match(held.stdout, /^아직 보내지 않음: 이 세션\(session-1\)의 OMC ralph 가 켜져 있어[^]*state_clear` 를 \{"mode": "ralph", "session_id": "session-1"\} 로 부름[^]*\nnode '[^\n]*visual-loop\.mjs' report '[^\n]*' --ralph '[^\n]*--out '[^\n]*out\.md'\n$/, "끈 뒤에 돌릴 명령이 맨 끝");
  assert.match(run("report", ...DONE, "--closeout", "can't close").stdout, /바로 앞에 실행한 report 명령을 인자까지 그대로 다시 실행한다\n$/, "따옴표가 든 값은 명령으로 옮기지 않음");
  assert.ok(!held.stdout.includes("[보낼 글]") && !existsSync(join(dir, "report.md")) && !existsSync(join(dir, "out.md")));
  const forced = run("report", ...DONE);
  assert.equal(forced.status, 0, forced.stdout);
  assert.match(forced.stdout, /^켜져 있던 OMC 의 ralph 를 이 명령이 껐음[^]*\[보낼 글\]/);
  assert.doesNotMatch(sent(forced.stdout.slice(forced.stdout.indexOf("[보낼 글]"))), /이 명령이 껐음/);
  assert.ok(!existsSync(join(dir, ".cancel-asks")), "다음에는 처음부터 셈");
  rmSync(join(dir, "../../../state"), { recursive: true });
  const r = run("report", ...DONE, "--closeout", "the PRD still has incomplete stories");
  assert.equal(r.status, 1, r.stdout);
  assert.match(sent(r.stdout), /^visual-ralph: 미완료\(ralph 의 마무리 기록이 거부됨\)\n미완료 까닭: ralph 의 마무리 기록\(closeout\)이 거부됨\n/);
  assert.match(sent(run("report", ...DONE).stdout), /^visual-ralph: 완료\n/);
  assert.match(sent(r.stdout), /\nralph closeout: 거부됨\. the PRD still has incomplete stories\n/);
  assert.match(r.stdout, /Stop 훅, 알림, 예약이 다시 부르면[^\n]*다시 돌려 나온 글 전체를 마지막 답으로 다시 보냄\n마지막 답의 첫 줄은 [^\n]*\n$/);
  assert.match(sent(r.stdout), /\n비용 한도: 사용자의 답 없이 한도 없이 진행함\n/, "run-cost.mjs 의 기록에서 읽음");
  const codex = repoRun(t, { folder: ".omx" });
  assert.match(codex.run("next").stdout, /\n2\. ralph 를 그 절차대로 끝맺음\n/);
  assert.doesNotMatch(codex.run("report", ...DONE).stdout, /비용 한도/, "Codex 의 ralph 에는 없음");
});

test("why a run stops is a line of the report, and 없음 is neither a reason nor something done", (t) => {
  const { dir, run, put, state } = repoRun(t), why = "critic 호출이 Error: 529 로 끝남. 다시 할지 정해 주십시오";
  const r = run("report", ...DONE, "--stopped", why);
  assert.equal(r.status, 1, r.stdout);
  assert.ok(sent(r.stdout).startsWith(`visual-ralph: 미완료\n미완료 까닭: 여기서 멈춤\n멈춘 까닭과 사용자가 정할 것: ${why}\n승인: `), r.stdout);
  for (const none of ["없음", "해당 없음", "none", "N/A", "-", "(없음)"]) {
    assert.match(sent(run("report", ...DONE, "--stopped", none, "--closeout", none).stdout), /^visual-ralph: 완료\n(?![^]*거부됨)/, none);
    for (const key of ["ralph", "checks"]) {
      const bad = run("report", ...DONE, `--${key}`, none);
      assert.equal(bad.status, 2, key);
      assert.ok(bad.stderr.includes(`--${key} 의 "${none}" 는 까닭이나 한 일이 아님`) && !bad.stdout, bad.stderr);
    }
  }
  assert.equal(run("report", ...DONE, "--checks", "package.json 이 없어 돌릴 빌드와 시험이 없음", "--checks-exit", "none").status, 0);
  put("index.html", BARE);
  assert.equal(run("next", "--tokens", "없음").status, 2);
  assert.ok(!existsSync(join(dir, "tokens.md")) && run("next").status === 1, "이름 붙이기를 건너뛰지 않음");
  state({ active: true, started_at: new Date().toISOString() });
  assert.ok(run("report", ...DONE, "--stopped", why).stdout.includes(`--stopped '${why}'`), "ralph 를 끈 뒤에 돌릴 명령에도 남음");
});

// A reviewer took the "0 pixels differ" of two shots of the run for the distance to the approved picture.
test("the reviewer is told which two pictures a count of pixels is about", (t) => {
  const { dir, run } = repoRun(t), given = () => run("next").stdout.split("[검토자에게 줄 글]\n")[1];
  assert.match(given(), /\n마지막 스샷 shot-1\.png 를 목표 그림과 견준 값: 픽셀 비교\(관측\): 목표 reference\.png 160x120, 결과 shot-1\.png 160x120\. 다른 화소 0\.00%[^\n]*\n코드의 결함/);
  assert.doesNotMatch(given(), /앞 스샷/);
  writeFileSync(join(dir, "shot-2.png"), picture(76));
  writeFileSync(join(dir, "verdict-2.json"), JSON.stringify({ score: 93, differences: [] }));
  writeFileSync(join(dir, "shot-3.png"), picture(76, 1));
  assert.match(given(), /\n마지막 스샷 shot-3\.png 를 목표 그림과 견준 값: [^\n]*결과 shot-3\.png 160x120\. 다른 화소 0\.42%\(80개[^\n]*\n"다른 화소 0개"\(verdict-3\.json 의 differing_pixels\)는 shot-3\.png 를 이 작업의 앞 스샷 shot-2\.png 와 견준 것이다\. 목표 그림과 견준 값이 아니다\.\n코드의 결함/);
  assert.match(sent(run("report", ...DONE).stdout), /\n판정: [^\n]*shot-3\.png\(앞 스샷 shot-2\.png 와 다른 화소 0개라 verdict-2\.json 를 이어 적음\. 목표 그림과의 차이는 아래 '남은 차이'\)/);
});

test("ralph's reviewer is told that the approved picture is no ground to reject, and what it wants looked after is in the report", (t) => {
  const { home, dir, run } = repoRun(t);
  const out = run("next").stdout;
  assert.match(out, /\n1\. [^\n]*\[검토자에게 줄 글\] 을 그대로 넣음\. 거절하면 고치고 다시 받음\. [^\n]*`oh-my-claudecode:ai-slop-cleaner`[^\n]*바꾼 것이 적다는 것은 건너뛸 까닭이 아니고/);
  assert.match(out, /\n\[검토자에게 줄 글\]\n목표 그림 [^\n]*reference\.png 은 사용자가 승인한 것이다\. 그 그림에 있는 색, 크기, 배치는 거절 까닭이 아니다\.[^\n]*'남길 것: <한 줄>'[^\n]*\n마지막 스샷[^\n]*\n코드의 결함, 못 미친 수용 기준,[^\n]*그대로 거절한다\.\n[^\n]*'VERDICT: APPROVE' 나 'VERDICT: REJECT'[^\n]*\n$/);
  const config = join(home, ".claude-test"), seats = join(config, "projects/p/session-1/subagents"), at = (s) => new Date(Date.now() + s * 1000).toISOString();
  const seat = (n, s, text) => {
    mkdirSync(seats, { recursive: true });
    writeFileSync(join(seats, `agent-${n}.meta.json`), JSON.stringify({ agentType: "oh-my-claudecode:architect", description: `검토 ${n}` }));
    writeFileSync(join(seats, `agent-${n}.jsonl`), [{ type: "user", timestamp: at(s), message: { content: "검토" } }, { type: "assistant", timestamp: at(s + 1), message: { id: `m${n}`, content: [{ type: "text", text }] } }].map((r) => JSON.stringify(r)).join("\n"));
  };
  const report = () => sent(spawnSync(process.execPath, [SCRIPT, "report", dir, ...DONE], { encoding: "utf8", env: { ...process.env, CLAUDE_CODE_SESSION_ID: "session-1", CLAUDE_CONFIG_DIR: config } }).stdout);
  assert.doesNotMatch(report(), /남은 것:/);
  seat(1, 5, "남길 것: 앞 검토의 것\nVERDICT: REJECT");
  seat(2, 10, "남길 것: .tag 의 명도비 3.3:1\n\nVERDICT: APPROVE\narchitectStatus: WATCH (명도비)");
  assert.match(report(), /^visual-ralph: 완료\n[^]*\n남은 것: 검토자가 지켜볼 것으로 남김\(검토 2\(architect\)\): architectStatus: WATCH \(명도비\)\n남은 것: [^\n]*: \.tag 의 명도비 3\.3:1\n남은 차이:/);
  assert.doesNotMatch(report(), /앞 검토의 것/);
  const codex = repoRun(t, { folder: ".omx" }).run("next").stdout;
  assert.match(codex, /슬롭 정리는 ralph 의 절차대로 함[^]*\[검토자에게 줄 글\]/);
  assert.doesNotMatch(codex, /oh-my-claudecode/);
});

// The record of the reviewers a run started, as either runtime keeps it: [name, role, seconds from now, answers...].
// In Codex a name with a folder (`impl/reviewer`) is of a reviewer that sub-agent `impl` started. `other`: seats of another session.
function reviewed(home, codex, seats, other = []) {
  const root = join(home, codex ? ".codex-test" : ".claude-test"), at = (s) => new Date(Date.now() + s * 1000).toISOString();
  const dir = join(root, codex ? "sessions/2026/12/30" : "projects/p/session-1/subagents");
  rmSync(root, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  [...seats, ...other].forEach(([name, role, s, ...answers], i) => {
    const session_id = i < seats.length ? "main-1" : "main-2", parent = name.includes("/") ? `${name.split("/")[0]}-id` : session_id;
    const rows = codex
      ? [{ type: "session_meta", timestamp: at(s), payload: { id: `t${i}`, session_id, parent_thread_id: parent, agent_path: `/root/${name}` } }, ...answers.map((text, k) => ({ type: "event_msg", timestamp: at(s + 1 + k), payload: { type: "task_complete", last_agent_message: text } }))]
      : [{ type: "user", timestamp: at(s), message: { content: "검토" } }, ...answers.map((text, k) => ({ type: "assistant", timestamp: at(s + 1 + k), message: { id: `m${i}-${k}`, content: [{ type: "text", text }] } }))];
    if (!codex) writeFileSync(join(dir, `agent-${i}.meta.json`), JSON.stringify({ agentType: role, description: name }));
    writeFileSync(join(dir, `${codex ? "rollout" : "agent"}-${i}.jsonl`), rows.map((r) => JSON.stringify(r)).join("\n"));
  });
  return codex ? { CODEX_HOME: root, CODEX_THREAD_ID: "main-1" } : { CLAUDE_CONFIG_DIR: root, CLAUDE_CODE_SESSION_ID: "session-1" };
}

// A run was sent back twice and told of one rejection and an approval it had not been given.
for (const codex of [false, true]) test(`the reviews in the report are the ones in the record, not the ones the run tells of: ${codex ? "Codex" : "Claude Code"}`, (t) => {
  const { home, dir } = repoRun(t, codex ? { folder: ".omx" } : {}), role = "oh-my-claudecode:architect", name = (n) => (codex ? `${n}` : `${n}(architect)`);
  const report = (seats, ...more) => {
    const r = spawnSync(process.execPath, [SCRIPT, "report", dir, ...DONE, ...more], { encoding: "utf8", env: { ...process.env, ...reviewed(home, codex, seats) } });
    return { ...r, text: sent(r.stdout.slice(r.stdout.indexOf("[보낼 글]"))) };
  };
  const three = [["review_1", role, 5, "VERDICT: REJECT"], ["review_2", role, 10, "까닭\n\nVERDICT: REJECT"], ["review_3", role, 15, "VERDICT: APPROVE"]];
  const told = report(three, "--ralph", "Architect 검토 2회(첫 회 REJECT, 수정 후 재검토 APPROVE). 슬롭 정리: index.html 에서 고칠 것 없음. closeout deslop completed");
  assert.equal(told.status, 0, told.stdout);
  assert.ok(told.text.includes(`\nralph 의 슬롭 정리: 슬롭 정리: index.html 에서 고칠 것 없음. closeout deslop completed\n레퍼런스 승인 뒤의 검토(런타임 기록의 판정 줄, 시간 순):\n1. ${name("review_1")}: VERDICT: REJECT\n2. ${name("review_2")}: VERDICT: REJECT\n3. ${name("review_3")}: VERDICT: APPROVE\n빌드와`), told.text);
  assert.match(told.stdout, /^--ralph 에서 검토의 회차나 판정을 말한 문장은 뺐음[^\n]*다시 돌림\n\[보낼 글\]/);
  const only = report(three, "--ralph", "architect 2차 검토에서 승인");
  assert.equal(only.status, 0);
  assert.match(only.text, /\nralph 의 슬롭 정리: 적은 말이 검토의 회차나 판정이라 싣지 않음\n/);
  assert.match(report(three).stdout, /^\[보낼 글\]\nvisual-ralph: 완료\n/, "nothing left out, nothing said of it");
  const same = report([["reviewer", role, 5, "VERDICT: REJECT", "VERDICT: APPROVE"]]);
  assert.ok(same.status === 0 && same.text.includes(`\n1. ${name("reviewer")}: VERDICT: REJECT\n2. ${name("reviewer")}: VERDICT: APPROVE\n`), same.text);
});

for (const codex of [false, true]) test(`an approval against the last verdict line is not done, and what the record cannot tell holds nothing up: ${codex ? "Codex" : "Claude Code"}`, (t) => {
  const { home, dir } = repoRun(t, codex ? { folder: ".omx" } : {}), role = "oh-my-claudecode:architect";
  const report = (...seats) => {
    const r = spawnSync(process.execPath, [SCRIPT, "report", dir, ...DONE], { encoding: "utf8", env: { ...process.env, ...reviewed(home, codex, seats) } });
    return [r.status, sent(r.stdout)];
  };
  for (const line of ["VERDICT: REJECT", "**REJECT**", "architectStatus: BLOCK (간격 2건만 고치면 승인 가능)", "판정: REJECT"]) {
    const [code, text] = report(["reviewer_1", role, 5, "VERDICT: APPROVE"], ["reviewer_2", role, 10, line]);
    assert.equal(code, 1, text);
    assert.ok(text.startsWith("visual-ralph: 미완료\n미완료 까닭: 검토자의 마지막 판정 줄이 승인이 아니라 --reviewer approved 와 어긋남(reviewer_2"), text);
  }
  assert.equal(report(["reviewer", role, 5, "VERDICT: REJECT"])[0], 1);
  for (const line of ["VERDICT: APPROVE (앞 판정: REJECT 는 풀림)", "**APPROVE**", "> APPROVED", "architectStatus: CLEAR", "architectStatus: WATCH (명도비)", "최종 판정: APPROVE"]) assert.equal(report(["reviewer", role, 5, line])[0], 0, line);
  const [none, text] = report();
  assert.ok(none === 0 && /\nralph 의 검토: 검토 기록을 읽지 못함\([^\n]*\)\. 이 실행이 적은 판정은 approved\n/.test(text), text);
  const [mute, said] = report(["reviewer", role, 5, "VERDICT: APPROVE"], ["code_review", role, 10, "살펴봤음"]);
  assert.ok(mute === 0 && /\n2\. code_review[^\n]*: 판정 줄 없음\n/.test(said), said);
  const [other, seen] = report(["ralph_reviewer", role, 5, "VERDICT: APPROVE"], ["slop_check", "oh-my-claudecode:code-reviewer", 10, "VERDICT: REJECT"]);
  assert.ok(other === 0 && /\n남은 것: 마지막 판정 줄이 승인이 아님\(slop_check[^\n]*: VERDICT: REJECT\)\. [^\n]*가리지 못함\n/.test(seen), seen);
});

// In four of the six Codex runs on record a sub-agent ran ralph and started the reviewer: the report said it had found none, and
// left out what that reviewer wanted looked after.
test("Codex: a reviewer that a sub-agent started is in the report, one of another session is not, and a sub-agent's own report has it", (t) => {
  const { home, dir } = repoRun(t, { folder: ".omx" });
  const report = (seats, other = [], more = {}) => {
    const r = spawnSync(process.execPath, [SCRIPT, "report", dir, ...DONE], { encoding: "utf8", env: { ...process.env, ...reviewed(home, true, seats, other), ...more } });
    return [r.status, sent(r.stdout)];
  };
  const inner = [["impl", "", 1, "구현함"], ["impl/ralph_reviewer", "", 5, "VERDICT: REJECT", "남길 것: 진행 막대에 접근성 이름이 없음\n\nVERDICT: APPROVE"]];
  const lines = /:\n1\. impl\/ralph_reviewer: VERDICT: REJECT\n2\. impl\/ralph_reviewer: VERDICT: APPROVE\n빌드와[^]*\n남은 것: [^\n]*\(impl\/ralph_reviewer\): 진행 막대에 접근성 이름이 없음\n/;
  for (const more of [{}, { CODEX_THREAD_ID: "impl-id" }]) {
    const [code, text] = report(inner, [["ralph_reviewer", "", 9, "VERDICT: REJECT"], ["other/ralph_reviewer", "", 10, "VERDICT: REJECT"]], more);
    assert.equal(code, 0, text);
    assert.match(text, lines);
  }
  const [code, text] = report([["impl/ralph_reviewer", "", 5, "VERDICT: APPROVE", "VERDICT: REJECT"]]);
  assert.ok(code === 1 && /어긋남\(impl\/ralph_reviewer: VERDICT: REJECT\)/.test(text), text);
  assert.match(report([], [["other/ralph_reviewer", "", 10, "VERDICT: APPROVE"]])[1], /검토 기록을 읽지 못함/);
});

// The record Claude Code keeps of a session, in a config folder of its own: [type, text or rows of a sub-agent].
function recorded(t, home, talk, agents = []) {
  const [config, id] = [join(home, "config"), "11111111-2222-4333-8444-555555555555"];
  const at = join(config, "projects", "-repo");
  mkdirSync(join(at, id, "subagents"), { recursive: true });
  const row = ([type, text, more = {}], i) => JSON.stringify({ type, timestamp: new Date(Date.now() + 5000 + i).toISOString(), message: { id: `m${i}`, content: type === "user" ? text : [{ type: "text", text }] }, ...more });
  writeFileSync(join(at, `${id}.jsonl`), talk.map(row).join("\n"));
  agents.forEach((rows, i) => writeFileSync(join(at, id, "subagents", `agent-a${i}.jsonl`), rows.map(row).join("\n")));
  const kept = { CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, CLAUDE_CODE_SESSION_ID: process.env.CLAUDE_CODE_SESSION_ID };
  Object.assign(process.env, { CLAUDE_CONFIG_DIR: config, CLAUDE_CODE_SESSION_ID: id });
  t.after(() => { for (const [k, v] of Object.entries(kept)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
}
const YES = "응, 그 그림이 맞아. 화면 크기는 160x120 이야";

test("a question the session asked in its own words is not called none, and without a record nothing is claimed", (t) => {
  const { home, dir, approve } = setup(t);
  const text = () => readFileSync(join(dir, "approval.md"), "utf8");
  recorded(t, home, [["user", `<command-args>${FIRST}</command-args>`], ["user", `승인을 받는 스킬의 글 ${YES}`, { isMeta: true }], ["assistant", "확인할 것\n1. 160×120 으로 할까요?"], ["user", YES]]);
  assert.equal(approve(FIRST, YES).status, 0);
  assert.match(text(), /- 물은 글: approve 가 낸 물음은 없음\. 승인한 말 바로 앞에 이 세션이 보낸 글은 맨 아래에 있음\n/);
  assert.match(text(), /이 세션이 보낸 글:\n\n> 확인할 것\n> 1\. 160×120 으로 할까요\?\n$/);
  recorded(t, home, [["user", YES], ["assistant", "승인을 적겠습니다"]]);
  approve(YES);
  assert.match(text(), /- 물은 글: 없음\(이 세션이 글을 보내기 전에 사용자가 정함\)\n/);
  recorded(t, home, [["user", "다른 말"]]);
  approve(YES);
  assert.match(text(), /- 물은 글: approve 가 낸 물음은 없음\. 달리 물었는지는 세션 기록에서 확인하지 못함\n/);
});

test("approve's question that went out in other words is recorded with what was sent, and alone when it went out as it was", (t) => {
  const { home, dir, approve } = setup(t);
  const text = () => readFileSync(join(dir, "approval.md"), "utf8");
  const question = approve(FIRST).stdout.trim().split("\n").at(-1);
  recorded(t, home, [["user", FIRST], ["assistant", "확인할 것: 160x120 으로 할까요?"], ["user", "응, 그렇게 해"]]);
  assert.equal(approve(FIRST, "응, 그렇게 해").status, 0);
  assert.ok(text().includes(`- 물은 글: ${question} (approve 가 낸 문장. 이 세션이 실제로 보낸 글은 이와 달라 맨 아래에 있음)\n`), text());
  assert.match(text(), /이 세션이 보낸 글:\n\n> 확인할 것: 160x120 으로 할까요\?\n$/);
  approve(FIRST);
  recorded(t, home, [["user", FIRST], ["assistant", `그림: 목표.png\n\n${question}`], ["user", "응, 그렇게 해"]]);
  approve(FIRST, "응, 그렇게 해");
  assert.ok(text().includes(`- 물은 글: ${question}\n`) && !text().includes("이 세션이 보낸 글"), text());
});

test("a verdict that was shortened on its way into the file is written anew from the judge's answer", (t) => {
  const { home, dir, approve, shot, verdict, run } = setup(t);
  const read = (n) => JSON.parse(readFileSync(join(dir, `verdict-${n}.json`), "utf8"));
  approve(YES);
  shot(1, 40);
  const answer = { score: 70, verdict: "revise", category_match: true, differences: ["막대가 짧음", "굵기 차이가 보이지 않음"], suggestions: ["늘림"], reasoning: "길게 적은 까닭" };
  const judge = (n, v, at) => [["user", `스샷: ${join(dir, `shot-${n}.png`)}`], ["assistant", "그림을 엶"], ["assistant", `\`\`\`json\n${JSON.stringify(v)}\n\`\`\``]].map((r) => [...r, at ? { timestamp: at } : {}]);
  const reviewer = [["user", `코드를 봄 ${join(dir, "shot-1.png")}`], ["assistant", "VERDICT: APPROVE"]];
  recorded(t, home, [["user", YES]], [judge(1, answer), reviewer]);
  verdict(1, 95);
  const r = run("next");
  assert.match(r.stdout, /\nverdict-1\.json 이 판정 에이전트의 답과 달라\(score, verdict, category_match, differences, reasoning\) 그 답 그대로 다시 적음\n[^]*shot-1\.png 는 70점/);
  assert.deepEqual(read(1), answer);
  assert.doesNotMatch(run("next").stdout, /다시 적음/, "the same now");
  shot(2, 60);
  recorded(t, home, [["user", YES]], [judge(1, answer), judge(2, answer, "2020-01-01T00:00:00Z")]);
  verdict(2, 80);
  assert.doesNotMatch(run("next").stdout, /다시 적음/, "an answer from before the shot is about another picture");
  recorded(t, home, [["user", YES]], [judge(1, answer), judge(2, answer)]);
  verdict(2, 80, { independent: false });
  assert.doesNotMatch(run("next").stdout, /다시 적음/, "the session's own verdict says so");
});
