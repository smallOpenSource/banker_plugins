// Tests for ralph-state.mjs as a program: a run ends only on gates that passed on the tree as it is now, a fresh
// reviewer's APPROVE of the tree it was shown and this iteration's slop pass on that tree; any change after them, a
// REJECT of that tree in any iteration, a baseline failure nobody accepted, another repo or a spent limit keeps it
// from ending. The Codex Stop hook's question (continueFor) keeps only the session that started a run going.
// Run: node --test codex/skills/ralph/scripts/ralph-state.test.mjs
import { strict as assert } from "node:assert";
import { spawn, spawnSync } from "node:child_process";
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { checkRun, continueFor, parseArgs, reviewerLines } from "./ralph-state.mjs";

const TOOL = fileURLToPath(new URL("./ralph-state.mjs", import.meta.url));
const GATE = fileURLToPath(new URL("./gate-evidence.mjs", import.meta.url));
const WIN = process.platform === "win32";
const NODE = process.execPath;
const SESSION = "0199aaaa-bbbb-7ccc-8ddd-eeeeffff0001";
const q = (s) => (WIN ? `'${s.replaceAll("'", "''")}'` : `'${s.replaceAll("'", "'\\''")}'`);
const nodeCmd = (...args) => `${WIN ? "& " : ""}${[NODE, ...args].map(q).join(" ")}`;
const PASS = nodeCmd("-e", "process.exit(0)");
// A gate that fails while a.txt starts with "one" (the bug), and passes once it is fixed.
const BUGGY = nodeCmd("-e", "const t=require('fs').readFileSync('a.txt','utf8'); if (t.startsWith('one')) { console.log('a.txt still one'); process.exit(1) }");

function world(t) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "br-rs-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = join(dir, "home");
  const base = WIN ? join(home, "AppData", "Local", "Temp") : join(dir, "run");
  mkdirSync(base, { recursive: true, mode: 0o700 });
  const env = { ...process.env, HOME: home, USERPROFILE: home, CODEX_THREAD_ID: SESSION,
    ...(WIN ? { TEMP: base, TMP: base } : process.platform === "darwin" ? { TMPDIR: base } : { XDG_RUNTIME_DIR: base }),
    GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const repo = join(dir, "repo");
  mkdirSync(repo);
  writeFileSync(join(repo, "a.txt"), "one\n");
  for (const a of [["-c", "init.defaultBranch=main", "init", "-q"], ["add", "a.txt"], ["commit", "-q", "-m", "base"]]) spawnSync("git", ["-C", repo, ...a], { env });
  const w = { dir, env, repo, base };
  w.g = gate(w, ["init", "--cwd", repo]).json?.dir;
  return w;
}

function call(w, tool, args) {
  const r = spawnSync(NODE, [tool, ...args], { encoding: "utf8", env: w.env, timeout: 120000 });
  let json = null;
  try {
    json = JSON.parse(r.stdout);
  } catch {
    /* not JSON */
  }
  return { code: r.status, json, stdout: r.stdout, stderr: r.stderr };
}
const rs = (w, args) => call(w, TOOL, args);
const gate = (w, args) => call(w, GATE, args);
const runGate = (w, id, cmd, iter, g = w.g) => gate(w, ["run", "--dir", g, "--id", id, "--cmd", cmd, "--timeout", "30", "--iter", String(iter), "--cwd", w.repo]);
const start = (w, extra = ["--gates", "tests"]) => rs(w, ["start", "--dir", w.g, "--cwd", w.repo, "--task", "fix a", ...extra]);
const check = (w) => rs(w, ["check", "--dir", w.g, "--cwd", w.repo]);
const fp = (w) => check(w).json.fingerprint;
const judge = (w, by, word, extra = []) => rs(w, ["verdict", "--dir", w.g, "--cwd", w.repo, "--by", by, "--verdict", word, "--fingerprint", fp(w), "--note", "seen", ...extra]);
const approve = (w, by = "reviewer-1") => judge(w, by, "APPROVE");
const diff = (w) => rs(w, ["diff", "--dir", w.g, "--cwd", w.repo]);
const seenIn = (out) => /\nseen: ([0-9a-f]{8})\n$/.exec(out)?.[1];
const record = (w, seen) => rs(w, ["deslop", "--dir", w.g, "--cwd", w.repo, ...(seen === undefined ? [] : ["--seen", seen]), "--note", "a.txt 점검, 바꾼 것 없음"]);
// What a script that chains the two does: it passes, since no program can tell whether the printed change was read.
const deslop = (w) => record(w, seenIn(diff(w).stdout));
const next = (w) => rs(w, ["next", "--dir", w.g]);
const state = (w) => JSON.parse(readFileSync(join(w.g, "ralph.md"), "utf8"));
const ctxOf = (w) => ({ env: w.env, platform: process.platform });

// One iteration that may end: change, slop pass, gate pass, reviewer APPROVE.
function greenIteration(w) {
  writeFileSync(join(w.repo, "a.txt"), "two\n");
  assert.equal(next(w).json.iter, 1);
  assert.equal(deslop(w).code, 0);
  assert.equal(runGate(w, "tests", PASS, 1).json.verdict, "pass");
  assert.equal(approve(w).code, 0);
}

test("arguments: unknown flags, values on a boolean, a flag taken for a value and missing flags are usage errors", () => {
  assert.throws(() => parseArgs(["start", "--dir", "x", "--cwd", "y"]), /--task/);
  assert.throws(() => parseArgs(["start", "--dir", "x", "--cwd", "y", "--task", "t", "--no-deslop=yes"]), /값을 받지 않는다/);
  assert.throws(() => parseArgs(["start", "--dir", "x", "--cwd", "y", "--task", "--gates", "tests"]), /--task 에 값이 없다/);
  assert.equal(parseArgs(["start", "--dir", "x", "--cwd", "y", "--task=--odd", "--gates", "t"]).o.task, "--odd");
  assert.throws(() => parseArgs(["next", "--dir", "x", "--force"]), /모르는 인자/);
  assert.throws(() => parseArgs(["launch"]), /모르는 명령/);
  assert.throws(() => parseArgs(["verdict", "--dir", "x", "--cwd", "y", "--by", "reviewer-1", "--verdict", "APPROVE", "--note", "n"]), /--fingerprint/);
});

test("checkRun: an iteration with no gate record, no APPROVE and no slop pass names all three", () => {
  const s = { status: "active", iter: 1, gates: ["tests"], noGates: null, deslop: true, verdicts: [], deslops: [], accepts: [], baseline: "run", startFingerprint: "x" };
  assert.deepEqual(checkRun(s, [], "fp").missing, ["게이트 tests: missing", "지금 작업 트리에 대한 검토자 APPROVE 없음", "지금 작업 트리에 대한 이번 반복의 슬롭 점검 기록 없음"]);
});

test("start: needs gates or a reason for none, refuses a second start, records the session and a baseline only on a clean tree", (t) => {
  const w = world(t);
  assert.ok(w.g, "gate folder");
  assert.equal(rs(w, ["start", "--dir", w.g, "--cwd", w.repo, "--task", "x"]).code, 2);
  const s = start(w);
  assert.equal(s.code, 0, s.stderr);
  assert.equal(s.json.baseline, "run");
  assert.equal(s.json.session, SESSION);
  assert.match(s.json.head, /^[0-9a-f]{40}$/);
  assert.equal(start(w).json.stop, "started");
  const w2 = world(t);
  writeFileSync(join(w2.repo, "new.txt"), "untracked\n");
  assert.equal(start(w2).json.baseline, "none-dirty");
});

test("a full green iteration ends the run once, with its line", (t) => {
  const w = world(t);
  start(w);
  greenIteration(w);
  const d = rs(w, ["done", "--dir", w.g, "--cwd", w.repo]);
  assert.equal(d.code, 0, d.stdout);
  assert.equal(d.json.line, "RALPH COMPLETE iter=1 gates=tests approvals=1 deslop=done baseline=0 misleading=0");
  assert.equal(state(w).status, "complete");
  assert.equal(rs(w, ["done", "--dir", w.g, "--cwd", w.repo]).json.stop, "not-active");
});

test("a change after the gates and the APPROVE makes both stale: done refuses and leaves the run active", (t) => {
  const w = world(t);
  start(w);
  greenIteration(w);
  writeFileSync(join(w.repo, "b.txt"), "new file\n");
  const d = rs(w, ["done", "--dir", w.g, "--cwd", w.repo]);
  assert.equal(d.code, 1);
  for (const m of ["게이트 tests: stale", "지금 작업 트리에 대한 검토자 APPROVE 없음", "지금 작업 트리에 대한 이번 반복의 슬롭 점검 기록 없음"]) assert.ok(d.json.missing.includes(m), d.stdout);
  assert.equal(state(w).status, "active");
});

test("a REJECT of this tree outweighs an APPROVE, also when the APPROVE came in a later iteration", (t) => {
  const w = world(t);
  start(w);
  greenIteration(w);
  assert.equal(judge(w, "reviewer-2", "REJECT", ["--blockers", "1"]).code, 0);
  assert.deepEqual(check(w).json.missing, ["이 작업 트리에 검토자 REJECT: reviewer-2"]);
  next(w);
  deslop(w);
  runGate(w, "tests", PASS, 2);
  approve(w, "reviewer-3");
  const d = rs(w, ["done", "--dir", w.g, "--cwd", w.repo]);
  assert.equal(d.code, 1, "an unchanged tree a reviewer rejected cannot end the run");
  assert.deepEqual(d.json.missing, ["이 작업 트리에 검토자 REJECT: reviewer-2"]);
});

test("verdicts: only reviewer-N, no APPROVE with blockers, none before iteration 1, and only for the tree the reviewer saw", (t) => {
  const w = world(t);
  start(w);
  assert.equal(approve(w).json.stop, "no-iteration");
  next(w);
  assert.equal(approve(w, "author").code, 2);
  assert.equal(judge(w, "reviewer-1", "APPROVE", ["--blockers", "2"]).code, 2);
  assert.equal(judge(w, "reviewer-1", "MAYBE").code, 2);
  const seen = fp(w);
  writeFileSync(join(w.repo, "a.txt"), "changed while the review ran\n");
  const r = rs(w, ["verdict", "--dir", w.g, "--cwd", w.repo, "--by", "reviewer-1", "--verdict", "APPROVE", "--fingerprint", seen, "--note", "x"]);
  assert.equal(r.json.stop, "stale-review");
  assert.equal(state(w).verdicts.length, 0);
});

test("a baseline failure the task must fix never ends the run unaccepted; an accepted one needs an APPROVE after it", (t) => {
  const w = world(t);
  start(w);
  assert.equal(runGate(w, "tests", BUGGY, 0).json.verdict, "fail");
  next(w);
  writeFileSync(join(w.repo, "note.txt"), "nothing fixed\n");
  deslop(w);
  runGate(w, "tests", BUGGY, 1);
  approve(w);
  const c = check(w).json;
  assert.equal(c.ok, false);
  assert.match(c.missing.join("\n"), /게이트 tests: 시작 전부터 같은 실패\(baseline\)/);
  const none = rs(w, ["accept-baseline", "--dir", w.g, "--cwd", w.repo, "--id", "tests", "--reason", "해당 없음"]);
  assert.equal(none.code, 2);
  assert.match(none.stderr, /--reason 의 "해당 없음" 는 까닭이 아니다[^\n]*왜 상관없는지 적고 같은 명령을 다시 부른다/);
  assert.equal(rs(w, ["accept-baseline", "--dir", w.g, "--cwd", w.repo, "--id", "tests", "--reason", "상관없는 실패"]).code, 0);
  assert.deepEqual(check(w).json.missing, ["accept-baseline 뒤에 받은 검토자 APPROVE 없음"]);
  approve(w, "reviewer-2");
  const d = rs(w, ["done", "--dir", w.g, "--cwd", w.repo]);
  assert.equal(d.code, 0, d.stdout);
  assert.match(d.json.line, / baseline=1 /);
  assert.match(d.json.warnings.join("\n"), /시작 전부터 같은 실패를 받아들임\(상관없는 실패\)/);
});

test("accept-baseline refuses a gate that does not fail as it did at the start", (t) => {
  const w = world(t);
  start(w);
  greenIteration(w);
  assert.equal(rs(w, ["accept-baseline", "--dir", w.g, "--cwd", w.repo, "--id", "tests", "--reason", "x"]).json.stop, "not-baseline");
});

test("iteration 0 counts as the baseline only on the clean tree the run started from", (t) => {
  const dirty = world(t);
  writeFileSync(join(dirty.repo, "a.txt"), "one, half changed\n");
  assert.equal(start(dirty).json.baseline, "none-dirty");
  runGate(dirty, "tests", BUGGY, 0);
  next(dirty);
  deslop(dirty);
  runGate(dirty, "tests", BUGGY, 1);
  approve(dirty);
  assert.deepEqual(check(dirty).json.missing, ["게이트 tests: fail"]);
  const moved = world(t);
  start(moved);
  writeFileSync(join(moved.repo, "a.txt"), "one, broken before the baseline\n");
  runGate(moved, "tests", BUGGY, 0);
  next(moved);
  deslop(moved);
  runGate(moved, "tests", BUGGY, 1);
  approve(moved);
  assert.deepEqual(check(moved).json.missing, ["게이트 tests: fail"]);
});

test("diff prints the change since the start HEAD, new files and commits too, and ends with the value deslop asks for", (t) => {
  const w = world(t);
  start(w);
  next(w);
  assert.match(diff(w).stdout, /^바뀐 파일 없음\nseen: [0-9a-f]{8}\n$/);
  assert.equal(deslop(w).code, 0, "nothing to fix is recorded too");
  writeFileSync(join(w.repo, "a.txt"), "two\n");
  spawnSync("git", ["-C", w.repo, "commit", "-q", "-am", "step"], { env: w.env });
  writeFileSync(join(w.repo, "new.mjs"), "export const added = 1;\n");
  writeFileSync(join(w.repo, "blob.bin"), Buffer.from([1, 0, 2]));
  const d = diff(w);
  assert.equal(d.code, 0, d.stderr);
  assert.match(d.stdout, /-one\n\+two\n/);
  assert.match(d.stdout, /=== 새 파일: new\.mjs\nexport const added = 1;/);
  assert.match(d.stdout, /=== 새 파일: blob\.bin\n\(크거나 글이 아닌 파일/);
  assert.doesNotMatch(d.stdout, /잘려 보일 수 있다/);
  writeFileSync(join(w.repo, "a.txt"), "long line\n".repeat(5000));
  assert.match(diff(w).stdout, /잘려 보일 수 있다[^\n]*\nseen: [0-9a-f]{8}\n$/);
});

test("deslop refuses a note written ahead of the change: no value, a made up one, or one from another tree or iteration", (t) => {
  const w = world(t);
  start(w);
  next(w);
  const before = seenIn(diff(w).stdout);
  writeFileSync(join(w.repo, "a.txt"), "two\n");
  for (const seen of [undefined, "00000000", fp(w).slice(0, 8), before]) {
    const r = record(w, seen);
    assert.equal(r.json.stop, "unseen", String(seen));
    assert.equal(r.code, 3);
    assert.ok(!r.stdout.includes(seenIn(diff(w).stdout)), "the refusal does not hand out the value");
  }
  assert.equal(state(w).deslops.length, 0);
  const now = seenIn(diff(w).stdout);
  runGate(w, "tests", PASS, 1);
  judge(w, "reviewer-1", "REJECT", ["--blockers", "1"]);
  assert.equal(next(w).json.iter, 2);
  assert.equal(record(w, now).json.stop, "unseen", "the same tree in a new iteration is read again");
  assert.equal(deslop(w).code, 0);
});

test("a run whose record has a slop pass from before --seen still ends; --no-deslop needs neither command", (t) => {
  const s = { status: "active", iter: 1, gates: [], noGates: "x", deslop: true, accepts: [], baseline: "run", startFingerprint: "x",
    verdicts: [{ verdict: "APPROVE", iter: 1, fingerprint: "fp", seq: 2 }], deslops: [{ iter: 1, fingerprint: "fp", note: "old record", seq: 1 }] };
  assert.deepEqual(checkRun(s, [], "fp").missing, []);
  const w = world(t);
  start(w, ["--gates", "tests", "--no-deslop"]);
  writeFileSync(join(w.repo, "a.txt"), "two\n");
  next(w);
  runGate(w, "tests", PASS, 1);
  assert.doesNotMatch(check(w).json.todo.join("\n"), / (diff|deslop) --dir/);
  approve(w);
  assert.match(rs(w, ["done", "--dir", w.g, "--cwd", w.repo]).json.line, /deslop=skipped/);
});

test("the slop pass belongs to its iteration and tree; --no-deslop drops it", (t) => {
  const s = { status: "active", iter: 2, gates: [], noGates: "x", deslop: true, accepts: [], baseline: "run", startFingerprint: "x",
    verdicts: [{ verdict: "APPROVE", iter: 2, fingerprint: "fp", seq: 2 }], deslops: [{ iter: 1, fingerprint: "fp", seq: 1 }] };
  assert.deepEqual(checkRun(s, [], "fp").missing, ["지금 작업 트리에 대한 이번 반복의 슬롭 점검 기록 없음"]);
  const w2 = world(t);
  start(w2, ["--gates", "tests", "--no-deslop"]);
  writeFileSync(join(w2.repo, "a.txt"), "two\n");
  next(w2);
  runGate(w2, "tests", PASS, 1);
  approve(w2);
  assert.equal(check(w2).code, 0);
});

test("no gates: allowed with a reason, which the check reports", (t) => {
  const w = world(t);
  for (const none of ["없음", "-", "none", "N/A"]) assert.equal(start(w, [`--no-gates=${none}`]).code, 2, none);
  assert.equal(start(w, ["--no-gates", "시험이 없는 문서 저장소"]).code, 0);
  next(w);
  deslop(w);
  approve(w);
  const c = check(w);
  assert.equal(c.code, 0);
  assert.deepEqual(c.json.warnings, ["게이트 없음: 시험이 없는 문서 저장소"]);
  assert.equal(start(world(t), ["--gates", "tests", "--no-gates", "x"]).code, 2);
});

test("an output file changed after its record keeps the run from ending; evidence shows this iteration's records", (t) => {
  const w = world(t);
  start(w);
  writeFileSync(join(w.repo, "a.txt"), "two\n");
  next(w);
  deslop(w);
  const out = runGate(w, "tests", PASS, 1).json.output;
  approve(w);
  const ev = rs(w, ["evidence", "--dir", w.g]).json;
  assert.deepEqual(ev.records.map((r) => [r.id, r.iter, r.verdict]), [["tests", 1, "pass"]]);
  writeFileSync(out, "edited\n");
  assert.match(check(w).json.missing.join("\n"), /출력 파일이 기록과 다름/);
});

// A reviewer approved with `git diff` and `nl` alone: the paths were in its instructions, the order to open them was not.
test("evidence hands back the reviewer's orders: every output file of iteration 0 and this one, what to write, how to read a large one, no APPROVE without it", (t) => {
  const w = world(t);
  start(w);
  runGate(w, "tests", PASS, 0);
  next(w);
  runGate(w, "tests", nodeCmd("-e", "console.log('x'.repeat(40000))"), 1);
  const { records, reviewerLines: lines } = rs(w, ["evidence", "--dir", w.g]).json;
  assert.equal(records.length, 2);
  assert.deepEqual(lines.slice(1, 3), [`- 반복 0 tests: ${records[0].output} (0 바이트)`, `- 반복 1 tests: ${records[1].output} (${records[1].bytes} 바이트, 큰 파일)`]);
  assert.match(lines[0], /^판정하기 전에 .*직접 연다/);
  assert.match(lines[3], /`게이트 출력: <파일 경로> 통과 <수>, 실패 <수>, 건너뜀 <수>`/);
  assert.match(lines[4], /끝 200줄.*검색/);
  assert.match(lines[5], /열지 못한 파일.*`VERDICT: APPROVE` 를 쓰지 않는다/);
  fix(w);
  next(w);
  assert.deepEqual(rs(w, ["evidence", "--dir", w.g]).json.reviewerLines.filter((l) => l.startsWith("- ")), [lines[1]], "an earlier iteration's file is not asked for");
  assert.deepEqual(reviewerLines([]), [], "a run with no gate record has no such order");
});

test("next stops at --max; stop ends the run with its reason, and done then refuses", (t) => {
  const w = world(t);
  start(w, ["--gates", "tests", "--max", "1"]);
  assert.equal(next(w).json.iter, 1);
  assert.equal(next(w).json.stop, "max-spent");
  assert.equal(rs(w, ["stop", "--dir", w.g, "--reason", "같은 실패 3회"]).json.status, "stopped");
  assert.equal(next(w).json.stop, "not-active");
  assert.equal(rs(w, ["done", "--dir", w.g, "--cwd", w.repo]).json.stop, "not-active");
});

// Iterations 3, 4, 6, 7, 9 and 10 of a real run changed nothing: each took a new number only to run a flaky gate again,
// and the run stopped at its limit of ten with work that was done.
const FLIP = (n) => nodeCmd("-e", `const fs=require('fs'),p='../runs';const n=Number(fs.existsSync(p)&&fs.readFileSync(p,'utf8'))+1;fs.writeFileSync(p,String(n));if(n<=${n}){console.log('not ok');process.exit(1)}`);
const fix = (w, text = "two\n") => writeFileSync(join(w.repo, "a.txt"), text);
const git = (w, ...a) => spawnSync("git", ["-C", w.repo, ...a], { env: w.env });
const finish = (w) => rs(w, ["done", "--dir", w.g, "--cwd", w.repo]);

test("next keeps the iteration while only reruns or the review are left on an unchanged tree, and hands back the commands", (t) => {
  const w = world(t);
  start(w);
  next(w);
  fix(w);
  deslop(w);
  const cmd = FLIP(1);
  assert.equal(runGate(w, "tests", cmd, 1).json.verdict, "fail");
  fix(w, "three\n");
  deslop(w);
  runGate(w, "tests", cmd, 1);
  const c = check(w).json;
  assert.ok(c.missing.includes("게이트 tests: flaky(통과 2회 더)"), JSON.stringify(c));
  const held = next(w);
  assert.equal(held.code, 0, held.stdout);
  assert.deepEqual([held.json.iter, held.json.held, state(w).iter], [1, true, 1]);
  assert.deepEqual(held.json.todo, c.todo);
  const todo = held.json.todo.join("\n");
  assert.match(todo, /next 없이 지금 반복 1 /);
  assert.match(todo, /게이트 tests: 아래 명령을 2번, 하나씩 돌림: node '[^\n]*gate-evidence\.mjs' run --dir '[^\n]*' --id tests --again 2 --iter 1 --cwd '/);
  assert.match(todo, /evidence --dir[^]*verdict --dir[^\n]*--by reviewer-<번호>[^\n]*--fingerprint [0-9a-f]{64}/);
  assert.doesNotMatch(todo, / deslop --dir/, "the slop pass of this tree is there already");
  runGate(w, "tests", cmd, 1);
  runGate(w, "tests", cmd, 1);
  assert.deepEqual(check(w).json.missing, ["지금 작업 트리에 대한 검토자 APPROVE 없음"]);
  assert.equal(next(w).json.iter, 1, "a review left to do needs no new iteration");
  approve(w);
  assert.equal(finish(w).json.line, "RALPH COMPLETE iter=1 gates=tests approvals=1 deslop=done baseline=0 misleading=0");
});

test("the command next hands back runs as it is in this system's shell", (t) => {
  const w = world(t);
  start(w);
  next(w);
  fix(w);
  deslop(w);
  // Both kinds of quote, in a command that passes in sh and in PowerShell 5.1 as written.
  const ran = `${nodeCmd("-e")} "console.log('it' + 's')"`;
  const first = runGate(w, "tests", ran, 1).json;
  assert.deepEqual([first.verdict, first.cmd], ["pass", ran]);
  fix(w, "three\n");
  const line = check(w).json.todo.find((l) => l.startsWith("게이트 tests:"));
  const cmd = line.slice(line.indexOf("node '"));
  assert.doesNotMatch(cmd, /"/, "PowerShell 5.1 takes a double quote out of a word it hands to node");
  const r = WIN ? spawnSync("powershell.exe", ["-NoProfile", "-Command", cmd], { encoding: "utf8", env: w.env }) : spawnSync("sh", ["-c", cmd], { encoding: "utf8", env: { ...w.env, PATH: `${join(NODE, "..")}:${w.env.PATH}` } });
  const again = JSON.parse(r.stdout);
  assert.deepEqual([again.verdict, again.cmd, again.timeout, again.seq], ["pass", ran, 30, 2], r.stdout + r.stderr);
});

test("next still gives a new iteration for a change, a REJECT, a failing gate and an iteration with no record", (t) => {
  const w = world(t);
  start(w);
  assert.equal(next(w).json.iter, 1);
  assert.equal(next(w).json.iter, 2, "no record yet: as before");
  deslop(w);
  judge(w, "reviewer-1", "REJECT", ["--blockers", "1"]);
  assert.match(check(w).json.todo.join("\n"), /blocker 를 고침[^\n]*next --dir/);
  assert.equal(next(w).json.iter, 3, "REJECT");
  deslop(w);
  fix(w);
  assert.equal(next(w).json.iter, 4, "a change since the last record");
  assert.equal(runGate(w, "tests", nodeCmd("-e", "process.exit(1)"), 4).json.verdict, "fail");
  assert.match(check(w).json.todo.join("\n"), /게이트 tests: 실패를 고침/);
  assert.equal(next(w).json.iter, 5, "a failing gate");
  assert.equal(next(w).json.held, undefined);
  judge(w, "reviewer-1", "REJECT", ["--blockers", "1"]);
  fix(w, "three\n");
  deslop(w);
  assert.equal(next(w).json.iter, 7, "a fix after a REJECT counts, also with a record on the new tree");
});

test("an APPROVE that completes the run says done first and commit after; a commit before it is redone in the same iteration", (t) => {
  const w = world(t);
  start(w, ["--gates", "tests", "--max", "1"]);
  next(w);
  fix(w);
  deslop(w);
  runGate(w, "tests", PASS, 1);
  const v = approve(w).json;
  assert.match(v.todo[0], / done --dir '[^']*' --cwd '/);
  assert.match(v.todo.join("\n"), /커밋, `git add`, 파일 수정은 done 뒤에/);
  assert.equal(next(w).json.held, true, "nothing left but done");
  git(w, "commit", "-qam", "too early");
  const late = finish(w);
  assert.equal(late.code, 1);
  assert.match(late.json.todo.join("\n"), / diff --dir[^]* deslop --dir[^\n]*--seen[^]*게이트 tests:[^]*verdict --dir/);
  const held = next(w);
  assert.deepEqual([held.code, held.json.iter, held.json.held], [0, 1, true], "the limit is not spent on work that only has to be shown again");
  deslop(w);
  runGate(w, "tests", PASS, 1);
  approve(w, "reviewer-2");
  assert.equal(finish(w).json.status, "complete");
});

test("the limit still ends a run whose last iteration was rejected or failed, whatever was changed after it", (t) => {
  for (const bad of [(w) => judge(w, "reviewer-1", "REJECT", ["--blockers", "1"]), (w) => runGate(w, "tests", nodeCmd("-e", "process.exit(1)"), 1)]) {
    const w = world(t);
    start(w, ["--gates", "tests", "--max", "1"]);
    next(w);
    fix(w);
    deslop(w);
    bad(w);
    assert.equal(next(w).json.stop, "max-spent");
    fix(w, "three\n");
    assert.equal(next(w).json.stop, "max-spent");
    deslop(w);
    assert.equal(next(w).json.stop, "max-spent", "a slop pass on the new tree does not reopen the limit");
  }
});

test("another repo, a folder no init made, a repo with no git and an unreadable record are stops", (t) => {
  const w = world(t);
  start(w);
  const other = world(t);
  assert.equal(rs(w, ["check", "--dir", w.g, "--cwd", other.repo]).json.stop, "other-repo");
  const fake = join(w.base, "ralph-qa-gates.fake01");
  mkdirSync(fake);
  assert.equal(rs(w, ["status", "--dir", fake]).json.stop, "not-a-run-folder");
  const plain = join(w.dir, "plain");
  mkdirSync(plain);
  assert.equal(rs(w, ["find", "--cwd", plain]).json.stop, "not-a-git-tree");
  const g2 = gate(w, ["init", "--cwd", w.repo]).json.dir;
  writeFileSync(join(g2, "ralph.md"), JSON.stringify({ kind: "banker-ralph", v: 1 }));
  assert.equal(rs(w, ["check", "--dir", g2, "--cwd", w.repo]).json.stop, "bad-state");
  const f = rs(w, ["find", "--cwd", w.repo]).json;
  assert.deepEqual([f.runs.length, f.unreadable], [1, [g2]]);
});

test("find lists this repo's runs only, newest first", (t) => {
  const w = world(t);
  start(w);
  const g2 = gate(w, ["init", "--cwd", w.repo]).json.dir;
  rs(w, ["start", "--dir", g2, "--cwd", w.repo, "--task", "second", "--gates", "tests"]);
  const f = rs(w, ["find", "--cwd", w.repo]);
  assert.equal(f.code, 0);
  assert.deepEqual(f.json.runs.map((r) => r.task), ["second", "fix a"]);
  assert.ok(existsSync(f.json.runs[1].dir));
});

test("verdicts recorded at the same moment are all kept (the record is changed under a lock)", async (t) => {
  const w = world(t);
  start(w);
  next(w);
  const seen = fp(w);
  const one = (i) => new Promise((resolve) => {
    const c = spawn(NODE, [TOOL, "verdict", "--dir", w.g, "--cwd", w.repo, "--by", `reviewer-${i}`, "--verdict", i % 2 ? "REJECT" : "APPROVE",
      ...(i % 2 ? ["--blockers", "1"] : []), "--fingerprint", seen, "--note", `n${i}`], { env: w.env, stdio: "ignore" });
    c.on("close", resolve);
  });
  const codes = await Promise.all([1, 2, 3, 4, 5, 6].map(one));
  assert.deepEqual(codes, [0, 0, 0, 0, 0, 0]);
  assert.equal(state(w).verdicts.length, 6);
  assert.match(check(w).json.missing.join("\n"), /검토자 REJECT/);
});

test("a lock left by a dead process is taken over after a minute", (t) => {
  const w = world(t);
  start(w);
  const lock = join(w.g, ".ralph.lock");
  writeFileSync(lock, "99999 old\n");
  const old = new Date(Date.now() - 120000);
  utimesSync(lock, old, old);
  assert.equal(next(w).json.iter, 1);
  assert.equal(existsSync(lock), false);
});

test("continueFor: keeps only the starting session going while its run is active, and lets go after five stops with no change", (t) => {
  const w = world(t);
  start(w);
  const ask = (turn, sessionId = SESSION) => continueFor({ cwd: w.repo, sessionId, turnId: turn }, ctxOf(w));
  assert.match(ask("t1"), /banker ralph 실행이 아직 active 다/);
  assert.match(ask("t1"), /완성된 답을 이미 보냈으면, ralph 를 마친 뒤 그 답을 처음부터 끝까지 다시 마지막 답으로 보낸다/, "words about ralph never stand in for the report");
  assert.match(ask("t1"), /1\/5/, "a second hook in the same turn does not count again");
  assert.equal(ask("t1", "0199aaaa-bbbb-7ccc-8ddd-eeeeffff0002"), null, "another session (a reviewer) may stop");
  for (const turn of ["t2", "t3", "t4", "t5"]) assert.ok(ask(turn));
  assert.equal(ask("t6"), null, "the sixth stop with nothing new lets the turn end");
  next(w);
  assert.match(ask("t7"), /1\/5/, "progress resets the count");
  const other = "0199aaaa-bbbb-7ccc-8ddd-eeeeffff0003";
  assert.equal(call({ env: { ...w.env, CODEX_THREAD_ID: other } }, TOOL, ["adopt", "--dir", w.g]).json.session, other);
  assert.equal(ask("t8"), null, "after adopt the old session may stop");
  assert.match(ask("t9", other), /banker ralph/, "and the new one is kept going");
  assert.equal(call({ env: { ...w.env, CODEX_THREAD_ID: "" } }, TOOL, ["adopt", "--dir", w.g]).json.stop, "no-session");
  rs(w, ["stop", "--dir", w.g, "--reason", "user"]);
  assert.equal(ask("t10", other), null);
  assert.equal(continueFor({ cwd: join(w.dir, "nowhere"), sessionId: SESSION, turnId: "x" }, ctxOf(w)), null);
});

test("continueFor: keeps the turn going although the count file is refused twice (Windows, a scanner holding it)", (t) => {
  const w = world(t);
  start(w);
  const real = fs.renameSync;
  let left = 2;
  fs.renameSync = (from, to) => {
    if (left > 0 && left--) throw Object.assign(new Error("EPERM: rename"), { code: "EPERM" });
    return real(from, to);
  };
  syncBuiltinESMExports();
  try {
    assert.match(continueFor({ cwd: w.repo, sessionId: SESSION, turnId: "t1" }, ctxOf(w)), /1\/5/);
  } finally {
    fs.renameSync = real;
    syncBuiltinESMExports();
  }
  assert.equal(left, 0);
});

test("continueFor: a continued turn (same turn_id) still counts each stop, a held lock lets the turn end at once, and the rollout name finds the session", (t) => {
  const w = world(t);
  start(w);
  const note = join(w.g, ".ralph-continue.md");
  const age = () => writeFileSync(note, JSON.stringify({ ...JSON.parse(readFileSync(note, "utf8")), at: Date.now() - 10000 }));
  const ask = (extra = {}) => continueFor({ cwd: w.repo, sessionId: SESSION, turnId: "same", ...extra }, ctxOf(w));
  for (let i = 1; i <= 5; i += 1) {
    assert.match(ask(), new RegExp(`${i}/5`));
    age();
  }
  assert.equal(ask(), null, "five blocks in one continued turn with nothing new, then the turn may end");
  next(w);
  const lock = join(w.g, ".ralph.lock");
  writeFileSync(lock, "someone else\n");
  const t0 = Date.now();
  assert.equal(ask({ turnId: "other" }), null);
  assert.ok(Date.now() - t0 < 2000, "the hook does not wait for a held lock");
  rmSync(lock);
  const rollout = join(w.dir, `rollout-2026-11-06T00-00-00-${SESSION}.jsonl`);
  assert.match(continueFor({ cwd: w.repo, sessionId: "not-a-uuid", turnId: "r1", transcript: rollout }, ctxOf(w)), /banker ralph/);
  assert.equal(continueFor({ cwd: w.repo, sessionId: "0199aaaa-bbbb-7ccc-8ddd-eeeeffff0009", turnId: "r2", transcript: rollout }, ctxOf(w)), null,
    "a sub-agent with its own session id is not matched through the parent's rollout path");
  writeFileSync(note, JSON.stringify({ key: "x", count: 1, total: 100, turn: "old", at: 0 }));
  assert.equal(ask({ turnId: "late" }), null, "a hundred blocks in all let the turn end");
});
