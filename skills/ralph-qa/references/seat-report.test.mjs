// Tests for seat-report.mjs: the finished head of the report and the end word of the quorum rules.
// Run from the repo root: node --test skills/ralph-qa/references/seat-report.test.mjs
import { strict as assert } from "node:assert";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { world } from "../../../scripts/test-fixtures/seat-world.mjs";
import { exhausted } from "./gate-evidence.mjs";
import { endOf, tally } from "./seat-report.mjs";

const INNER = ["backbone#1(plan)", "backbone#2(critic)", "backbone-si#3(critic)"];
const CODEX = "external:codex(critic)";
const [A, I, E] = ["APPROVE", "ITERATE", "ERROR"];
const values = (...rounds) => rounds.flatMap((r, k) => r.map((verdict, i) => ({ iter: k + 1, seat: [...INNER, CODEX][i], verdict })).filter((v) => v.verdict));
const end = (rounds, o = {}, x = {}) => endOf(tally(values(...rounds), x), { max: 5, ...o }).end;

test("the end word follows the quorum block", () => {
  assert.equal(end([[A, A, A]]), "APPROVE(모델축 미커버 — 저자 요청)");
  assert.equal(end([[A, A, A]], { reasons: ["cli-absent"] }), "APPROVE(모델축 미커버 — 환경)");
  assert.equal(end([[A, A, A, A]]), "APPROVE(3축)");
  assert.equal(end([[I, A, A], [A, A, A]]), "APPROVE(모델축 미커버 — 저자 요청)", "the seat's own later APPROVE lifts its dissent");
  assert.equal(end([[A, I, A]]), "ITERATE", "a majority with one blocker left");
  assert.equal(end([[A, A, E]]), "ITERATE");
  assert.equal(end([[A, A, A, I]]), "ITERATE");
  assert.equal(end([[A, A, A, I]], {}, { weak: [`1=${CODEX}`] }), "APPROVE(3축)", "an unproven external dissent does not block");
  assert.equal(end([[A, A, A, I], [A, A, A, I]], {}, { weak: [`2=${CODEX}`] }), "ITERATE", "the proven dissent of the iteration before still stands");
  assert.equal(end([[A, A, A]], {}, { blockers: 1 }), "ITERATE", "the author names a blocker still open");
  assert.equal(end([[A, A, A]], { gateOk: false }), "ITERATE");
});

test("what ends as INCONCLUSIVE, and the limit", () => {
  for (const [rounds, o, x] of [
    [[[A, A, A, A], [A, A, A]]], [[[A, A, E], [A, A, E]]], [[[A, A]]], [[]], [[[A, A, A]], {}, { foreign: [INNER[0]] }], [[[A, A, A]], { again: "x" }], [[[A, I, A]], { max: 1 }],
    [[[A, A, A, I], [A, A, A, E], [A, A, A, A]].slice(0, 2), { max: 2 }],
  ]) assert.equal(end(rounds, o, x), "INCONCLUSIVE", JSON.stringify([rounds, o, x]));
  const spent = (gateOk, quorumWithoutGate) => exhausted({ blockers: 0, quorumWithoutGate, gateOk });
  assert.equal(end([[A, A, A]], { max: 1, gateOk: false }), spent(false, true));
  assert.equal(end([[A, A, E]], { max: 1, gateOk: false }), spent(false, false));
  assert.equal(end([[A, A, E]], { max: 1 }), spent(null, false));
});

function judged(w, rounds, prompts = null) {
  let dir = null;
  rounds.forEach((r, k) => {
    const p = w.prepare(dir ? ["--verdicts", dir] : [], { id: `a1b2c3d${k}` }).json;
    const ids = r.map((v, i) => w.claude(`it${k}seat${i}`, prompts?.[i] ?? p.seats[i].prompt, [`답\nVERDICT: ${v}`]));
    dir = w.run(["verdicts", ...(dir ? ["--dir", dir] : []), "--iter", String(k + 1), ...ids.flatMap((id, i) => ["--answer", `${INNER[i]}=${id}`])]).json.dir;
  });
  return dir;
}

test("a run with no external flag: the whole template, in its order, on stdout and in report.md", (t) => {
  const w = world(t);
  const v = judged(w, [[A, I, I], [A, A, A]]);
  const r = w.run(["report", "--dir", v, "--runtime", "claude", "--no-gates", "문서 검토"]);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.json.text, [
    "프로브(관측): 미실행 (외부 플래그 없음)",
    "선택(관측): 없음",
    "좌석(선언): 내부 3 (출처-독립 1 포함) / 외부 0 (사유: no-flag) — authorFamily=claude(runtime)",
    "            반복 1 = {backbone#1(plan) APPROVE, backbone#2(critic) ITERATE, backbone-si#3(critic) ITERATE}",
    "            반복 2 = {backbone#1(plan) APPROVE, backbone#2(critic) APPROVE, backbone-si#3(critic) APPROVE}",
    "외부 전송(선언): 없음",
    "백본(선언): type=Plan · model=claude-haiku-5-5(상속) · strength=세션 상속(low)",
    "독립성 축: 컨텍스트 ◐ / 프레이밍 ✅ / 모델 ⬜",
    "게이트: 선언 없음(문서 검토)",
    "저자 시험(신고, 게이트 증거 아님): 미상",
    "판정: APPROVE(모델축 미커버 — 저자 요청) — 내부 3/3, 외부 0, 미해소 blocker 0, ERROR 0, 좌석 상실 0",
    "반복: 2/5",
  ]);
  assert.equal(r.json.end, "APPROVE(모델축 미커버 — 저자 요청)");
  assert.equal(readFileSync(r.json.file, "utf8"), `${r.json.text.join("\n")}\n`);
});

test("without gates the author's own test run is a line of its own after a fix, asked for when missing, and never evidence", (t) => {
  const w = world(t);
  const report = (dir, ...more) => w.run(["report", "--dir", dir, "--runtime", "claude", ...more]);
  const once = report(judged(w, [[A, A, A]]), "--no-gates", "x").json;
  assert.ok(!once.todo && !once.text.some((l) => l.startsWith("저자 시험")), "nothing was fixed in one round");
  const v = judged(w, [[A, I, A], [A, A, A]]);
  const bare = report(v, "--no-gates", "x").json;
  assert.match(bare.todo, /`저자 시험` 이 미상이다\.[^\n]*--author-tests '/);
  const said = report(v, "--no-gates", "x", "--author-tests", "npm test, 종료 1").json;
  assert.equal(said.todo, undefined);
  const at = said.text.indexOf("게이트: 선언 없음(x)");
  assert.equal(said.text[at + 1], "저자 시험(신고, 게이트 증거 아님): npm test, 종료 1");
  assert.equal(said.end, bare.end, "the quorum does not count it");
  assert.equal(report(v, "--gates", w.dir, "--author-tests", "npm test").json.stop, "seat-verdict", "with gates the record speaks");
});

test("a weak test an earlier round named and the last one does not is marked as not looked at again", (t) => {
  const w = world(t);
  const note = (s) => `시험 약점(참고): ${s}\n`;
  let dir = null;
  [["a.mjs:1 옛것", "b.mjs:2 그대로"], ["b.mjs:2 그대로"]].forEach((weak, k) => {
    const p = w.prepare(dir ? ["--verdicts", dir] : [], { id: `a1b2c3d${k}` });
    p.json.seats.forEach((s, i) => w.claude(`it${k}seat${i}`, s.prompt, [`${i === 2 ? weak.map(note).join("") : "답\n"}VERDICT: ${k ? A : I}`]));
    dir = w.run(["verdicts", ...(dir ? ["--dir", dir] : []), "--iter", String(k + 1), "--from", p.d]).json.dir;
  });
  const lines = w.run(["report", "--dir", dir, "--runtime", "claude", "--no-gates", "x"]).json.text.filter((l) => l.includes("시험 약점"));
  assert.deepEqual(lines, [`알림: 시험 약점(참고), 반복 1 ${INNER[2]}(마지막 반복의 답에 없음. 고쳐졌는지 확인하지 않음): a.mjs:1 옛것`, `알림: 시험 약점(참고), 반복 2 ${INNER[2]}: b.mjs:2 그대로`]);
});

test("a seat told something other than prepare's line is named, and the source-independent one costs the framing mark", (t) => {
  const w = world(t);
  const text = w.run(["report", "--dir", judged(w, [[A, A, A]], [undefined, undefined, "이 diff 를 보라"]), "--runtime", "claude", "--no-gates", "x"]).json.text.join("\n");
  assert.match(text, /프레이밍 ⬜\(backbone-si#3\(critic\) 의 지시가 prepare 의 것이 아님\)/);
  assert.match(text, /\n알림: prepare 가 낸 한 줄이 아닌 지시를 받은 좌석: 반복 1 backbone-si#3\(critic\)$/);
});

const GATE = fileURLToPath(new URL("./gate-evidence.mjs", import.meta.url));
// A real gate folder: `gate(k)` runs the one gate for iteration k and writes gate-block.md.
function gates(w) {
  const call = (args, cwd = w.repo) => JSON.parse(spawnSync(process.execPath, [GATE, ...args, "--cwd", cwd], { encoding: "utf8", env: { ...process.env, HOME: w.home, USERPROFILE: w.home, TEMP: w.base, TMP: w.base, TMPDIR: w.base, XDG_RUNTIME_DIR: w.base, GIT_CONFIG_NOSYSTEM: "1" }, timeout: 60000 }).stdout);
  const dir = call(["init"]).dir;
  const judge = (k) => call(["gate", "--dir", dir, "--gates", "tests", "--iter", String(k)]);
  return { dir, call, judge, gate: (k, cmd = "git --version") => { call(["run", "--dir", dir, "--id", "tests", "--cmd", cmd, "--timeout", "30", "--iter", String(k)]); return judge(k); } };
}

test("external seats and gates: the contract's lines from the flags and the gate block as it was written", (t) => {
  const w = world(t);
  const v = judged(w, [[A, A, A]]);
  w.run(["verdicts", "--dir", v, "--iter", "1", "--seat", `${CODEX}=APPROVE`]);
  const g = gates(w);
  const args = ["report", "--dir", v, "--runtime", "codex", "--gates", g.dir, "--external", "codex=gpt-5.6-sol", "--split", "codex=2", "--probe", "runtime=claude codex=ask(a|b)", "--choice", "codex → gpt-5.6-sol (사용자 선택)",
    "--sent", "외부 전송(선언): codex 는 config.toml 의 프로바이더, 페이로드 10B, 비밀 검사 0건, 보내지 않은 새 파일 0", "--cleaned", "게이트 기록 폴더는 호출자가 지움(<g>)"];
  assert.equal(w.run(args).json.stop, "seat-verdict", "no gate text yet");
  g.gate(1);
  const block = readFileSync(join(g.dir, "gate-block.md"), "utf8").trimEnd().split("\n");
  assert.match(block[block.length - 1], /연언항 = 참$/);
  assert.match(w.run(args.slice(0, -2)).json.todo, /--cleaned [^\n]*다시 부른다[^\n]*<v> 를 지우면 보고를 다시 만들 수 없다/, "asked for while <v> is still there");
  const made = w.run(args).json;
  assert.equal(made.todo, undefined);
  const text = made.text;
  assert.deepEqual(text.slice(0, 4), ["프로브(관측): runtime=claude codex=ask(a|b)", "선택(관측): codex → gpt-5.6-sol (사용자 선택)", "좌석(선언): 내부 3 (출처-독립 1 포함) / 외부 1 = codex(gpt-5.6-sol, 분할 2)", "            — authorFamily=gpt(runtime)"]);
  assert.equal(text[5], "외부 전송(선언): codex 는 config.toml 의 프로바이더, 페이로드 10B, 비밀 검사 0건, 보내지 않은 새 파일 0");
  assert.deepEqual(text.slice(8), [...block, "게이트(신고): 없음", "시나리오 커버리지(선언): 미상", "정리(관측): 게이트 기록 폴더는 호출자가 지움(<g>)",
    "판정: APPROVE(3축) — 내부 3/3, 외부 1/1, 미해소 blocker 0, ERROR 0, 좌석 상실 0", "반복: 1/5"]);
  g.gate(2, "git no-such-command");
  assert.equal(w.run(args).json.end, "ITERATE");
});

test("a gate text of a tree that has changed since stops the report until the gate is run again", (t) => {
  const w = world(t);
  const v = judged(w, [[I, A, A], [A, A, A]]);
  const g = gates(w);
  const args = ["report", "--dir", v, "--runtime", "claude", "--gates", g.dir];
  g.gate(1);
  assert.match(w.run(args).json.end, /^APPROVE/, "the caller's round number need not be the iteration's");
  writeFileSync(join(w.repo, "a.txt"), "three\n");
  const r = w.run(args);
  assert.deepEqual([r.code, r.json.stop], [3, "seat-verdict"]);
  assert.match(r.json.message, /마지막 gate 뒤에 작업 트리가 바뀌었다/);
  g.gate(2);
  assert.match(w.run(args).json.end, /^APPROVE/);
  writeFileSync(join(g.dir, "evidence.md"), "");
  assert.match(w.run(args).json.message, /돌린 기록이 evidence\.md 에 없다/);
});

test("every gate record the judgement used is held to its own folder, not the last one alone", (t) => {
  const w = world(t);
  const v = judged(w, [[A, A, A]]);
  const g = gates(w);
  const copy = join(w.dir, "copy");
  assert.equal(spawnSync("git", ["worktree", "add", "-q", "--detach", copy], { cwd: w.repo }).status, 0);
  writeFileSync(join(copy, "a.txt"), "two\n");
  const run = (id, cwd, iter) => g.call(["run", "--dir", g.dir, "--id", id, "--cmd", "git --version", "--timeout", "30", "--iter", iter], cwd);
  const report = () => w.run(["report", "--dir", v, "--runtime", "claude", "--gates", g.dir]).json;
  assert.equal(run("tests", w.repo, "1").fingerprint, run("lint", copy, "1").fingerprint, "the copy starts as the same tree");
  assert.equal(g.call(["gate", "--dir", g.dir, "--gates", "tests,lint", "--iter", "1"]).ok, true);
  assert.match(report().end, /^APPROVE/);
  writeFileSync(join(w.repo, "a.txt"), "three\n");
  assert.match(String(report().message), /마지막 gate 뒤에 작업 트리가 바뀌었다/, "the folder of the first record has changed");
  // a gate that was not declared, and a record of another iteration, are no part of the judgement
  writeFileSync(join(w.repo, "a.txt"), "two\n");
  run("tests", w.repo, "2");
  run("lint", copy, "2");
  assert.equal(g.call(["gate", "--dir", g.dir, "--gates", "tests", "--iter", "2"]).ok, true);
  writeFileSync(join(copy, "a.txt"), "three\n");
  assert.match(String(report().end), /^APPROVE/);
});

test("a quorum that waits only for reruns of a gate that failed once: the same iteration, never the limit or a new one", () => {
  const rerun = { iter: "2", gates: ["tests 2회"] };
  for (const max of [5, 2]) {
    const r = endOf(tally(values([A, I, A], [A, A, A])), { max, gateOk: false, rerun });
    assert.equal(r.end, "ITERATE", `max ${max}`);
    assert.match(r.next.join(), /^반복 2 안에서 .*tests 2회/);
    assert.doesNotMatch(r.next.join(), /반복 3/);
  }
  assert.equal(end([[A, I, A]], { max: 1, gateOk: false, rerun }), "INCONCLUSIVE", "a blocker is no rerun's to lift");
  assert.equal(end([[A, A, E]], { max: 1, gateOk: false, rerun }), "ITERATE(한도 소진)");
});

test("the report reads from the gate text whether only reruns are left, and the reruns end in the same iteration", (t) => {
  const w = world(t);
  const v = w.run(["verdicts", "--max", "1", "--iter", "1", ...INNER.flatMap((s, i) => ["--answer", `${s}=${w.claude(`rerun${i}`, "p", ["답\nVERDICT: APPROVE"])}`])]).json.dir;
  const g = gates(w);
  const report = () => w.run(["report", "--dir", v, "--runtime", "claude", "--gates", g.dir]).json;
  const both = () => g.call(["gate", "--dir", g.dir, "--gates", "tests,lint", "--iter", "1"]);
  const lint = (cmd) => g.call(["run", "--dir", g.dir, "--id", "lint", "--cmd", cmd, "--timeout", "30", "--iter", "1"]);
  const SPENT = "ITERATE(한도 소진, 원인 gate)";
  g.gate(1, "git no-such-command");
  assert.equal(report().end, SPENT, "a gate that fails has something to fix");
  g.gate(1);
  const left = report();
  assert.equal(left.end, "ITERATE");
  assert.match(left.text.join("\n"), /\n판정: ITERATE — [^\n]*\n {6}다음 행동: 반복 1 안에서 [^\n]*tests 2회/);
  both();
  assert.equal(report().end, SPENT, "a declared gate that never ran is no rerun");
  lint("git no-such-command");
  both();
  assert.equal(report().end, SPENT, "one gate waits for reruns, another fails");
  for (let i = 0; i < 3; i += 1) lint("git --version");
  both();
  assert.match(report().text.join("\n"), /tests 2회/);
  writeFileSync(join(w.repo, "a.txt"), "three\n");
  assert.match(String(report().message), /마지막 gate 뒤에 작업 트리가 바뀌었다/, "reruns are for the tree the seats judged");
  writeFileSync(join(w.repo, "a.txt"), "two\n");
  g.gate(1);
  assert.match(report().text.join("\n"), /tests 1회/);
  g.gate(1);
  assert.match(report().end, /^APPROVE/);
});

test("an APPROVE past the limit does not end the run as one", (t) => {
  const w = world(t);
  const ids = (k, r) => r.flatMap((v, i) => ["--answer", `${INNER[i]}=${w.claude(`past${k}s${i}`, "p", [`답\nVERDICT: ${v}`])}`]);
  const v = w.run(["verdicts", "--max", "2", "--iter", "1", ...ids(1, [A, I, A])]).json.dir;
  w.run(["verdicts", "--dir", v, "--iter", "2", ...ids(2, [A, I, A])]);
  w.run(["verdicts", "--dir", v, "--iter", "3", ...ids(3, [A, A, A])]);
  const r = w.run(["report", "--dir", v, "--runtime", "claude", "--no-gates", "x"]).json;
  assert.equal(r.end, "INCONCLUSIVE");
  assert.match(r.text.join("\n"), /반복 3 = \{[^\n]*\n[\s\S]*\n반복: 3\/2\n[\s\S]*한도\(2\)를 넘었다/, "the iteration past the limit still shows");
});

test("--unproven lifts one external dissent of one iteration, and nothing else", (t) => {
  const w = world(t);
  const v = judged(w, [[A, I, A]]);
  w.run(["verdicts", "--dir", v, "--iter", "1", "--seat", `${CODEX}=ITERATE`]);
  const report = (...flags) => w.run(["report", "--dir", v, "--runtime", "claude", "--no-gates", "x", ...flags]).json;
  for (const flags of [["--unproven", INNER[1]], ["--unproven", `1=${INNER[1]}`], ["--unproven", CODEX], ["--unproven", `2=${CODEX}`], ["--unproven", "1=external:gemini(critic)"], ["--not-session", CODEX], ["--not-session", "backbone#9(plan)"], ["--split", "gemini=2"], ["--split", "codex=x"]]) {
    assert.equal(report(...flags).stop, "seat-verdict", flags.join(" "));
  }
  assert.match(report("--unproven", `1=${CODEX}`).text.join("\n"), /\n판정: ITERATE — 내부 2\/3, 외부 0\/1, 미해소 blocker 1 이상\(backbone#2\(critic\)\)/);
});

test("--blockers 0 is a count, and one below the record's own is not used", (t) => {
  const w = world(t);
  const run = (rounds) => w.run(["report", "--dir", judged(w, rounds), "--runtime", "claude", "--no-gates", "x", "--blockers", "0"]);
  assert.match(run([[A, A, A]]).json.end, /^APPROVE/);
  const low = run([[A, I, A]]).json;
  assert.equal(low.end, "ITERATE");
  assert.match(low.text.join("\n"), /알림: --blockers 0 가 풀지 않은 좌석의 수\(1\)보다 작아 쓰지 않았다/);
});

test("no seat could start: a report without a record; flags that do not fit stop", (t) => {
  const w = world(t);
  const none = w.run(["report", "--runtime", "codex", "--no-gates", "x"]).json.text;
  assert.match(none.join("\n"), /\n판정: INCONCLUSIVE — 좌석 총합 0 — 내부 0\/0, 외부 0, [^\n]*\n {6}다음 행동: 백본을 띄울 수 있는 세션에서 재실행\n반복: 0\/5$/);
  for (const args of [[], ["--no-gates", "x", "--gates", "/x"], ["--no-gates", "x", "--reason", "lazy"], ["--no-gates", "a\nb"]]) assert.equal(w.run(["report", "--runtime", "claude", ...args]).json.stop, "seat-verdict", args.join(" "));
  assert.equal(w.run(["report", "--runtime", "gpt", "--no-gates", "x"]).json.stop, "seat-verdict");
});
