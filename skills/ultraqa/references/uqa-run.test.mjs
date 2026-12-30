// Tests for uqa-run.mjs: the status checks that let COMPLETE be claimed, the end lines, the resume conditions, the
// matrix rows, the rows that leave the repo alone, the saved report, the short text and the cleanup. Run: node --test skills/ultraqa/references/uqa-run.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { CLASSES } from "./gate-evidence.mjs";
import { buildReport, reportPlaces, saveReport } from "./uqa-report.mjs";
import { harnessText, touchesRepo, unseenWhy } from "./uqa-touch.mjs";
import { MAX_CYCLES, endAllowed, goalGates, matrixCheck, runsOf, staleCheck, statusOf } from "./uqa-run.mjs";

const RUN = fileURLToPath(new URL("./uqa-run.mjs", import.meta.url));
const GATE = fileURLToPath(new URL("./gate-evidence.mjs", import.meta.url));
const WIN = process.platform === "win32";
const HAS_GIT = spawnSync("git", ["--version"]).status === 0;
const NODE = process.execPath;
const q = (s) => (WIN ? `'${s.replaceAll("'", "''")}'` : `'${s.replaceAll("'", "'\\''")}'`);
const nodeCmd = (...args) => `${WIN ? "& " : ""}${[NODE, ...args].map(q).join(" ")}`;

// What a harness prints for a signal it measured (uqa-touch.mjs).
const SEES = 'console.log("UQA-SEEN want=1 | got=" + 1);\n';

// ---- pure checks

const FP = "fp";
const obs = (id, iter, verdict, seq, extra = {}) => ({ kind: "observed", id, iter, seq, cmd: id, fingerprint: FP, verdict, signature: verdict === "pass" ? null : `${id}:s`, ...extra });
// Ten passing scenario records of one cycle (seq from, from + 1, ...), the ten rows that rest on them (the nine classes
// and the normal path), and two more runs of the flaky-test row's command, the goal's own.
const KINDS = [...CLASSES.map(([c]) => c), "normal"];
const FLAKY = KINDS.indexOf("flaky-test");
const scenarios = (iter, from = 10, cmd = "tests") => [...KINDS.map((_, i) => i), FLAKY, FLAKY].map((k, n) => obs(`scenario-${k + 1}`, iter, "pass", from + n, k === FLAKY ? { cmd, timeout: 60 } : {}));
const fullMatrix = (from = 10) => KINDS.map((c, i) => ({ id: `ADV-${i + 1}`, class: c, status: "pass", evidenceRef: from + i }));

test("matrix-incomplete: a class with no row, an excluded row without a reason, a pass with no record, an open row", () => {
  const ev = scenarios(1);
  assert.equal(matrixCheck(fullMatrix(), ev, 1).ok, true);
  assert.deepEqual(matrixCheck(fullMatrix().slice(1), ev, 1).missing, ["malformed-input"]);
  const rows = fullMatrix();
  rows[0] = { id: "ADV-1", class: "malformed-input", status: "excluded", excludeReason: " " };
  assert.deepEqual(matrixCheck(rows, ev, 1).missing, ["malformed-input"]);
  for (const excludeReason of ["없음", "해당 없음", "해당 사항 없음.", "-", "none", "N/A", "None."]) {
    rows[0] = { id: "ADV-1", class: "malformed-input", status: "excluded", excludeReason };
    assert.deepEqual(matrixCheck(rows, ev, 1).missing, ["malformed-input"], excludeReason);
  }
  rows[0] = { id: "ADV-1", class: "prompt-injection", status: "excluded", excludeReason: "글을 지시로 읽는 곳이 없다" };
  rows[2] = { ...rows[2], class: "malformed-input" };
  assert.equal(matrixCheck(rows, ev, 1, ["tests"]).ok, true, "excluded with a reason covers the class");
  rows[1] = { ...rows[1], evidenceRef: undefined };
  assert.deepEqual(matrixCheck(rows, ev, 1).bad, ["ADV-2"]);
  rows[1] = { ...rows[1], status: "blocked" };
  assert.deepEqual(matrixCheck(rows, ev, 1).open, ["ADV-2"]);
  assert.equal(matrixCheck([], ev, 1).ok, false);
});

// S11 H2: a passed row rests on a scenario record of this cycle that passed, never on whatever record number it gives.
test("matrix: a pass row citing a failed scenario, a goal gate's record, a record of an earlier cycle or a reported line is bad", () => {
  const ev = [obs("tests", 2, "pass", 1), obs("scenario-1", 2, "fail", 2), obs("scenario-2", 1, "pass", 3), { kind: "reported", id: "scenario-3", iter: 2, seq: 4, verdict: "pass" },
    ...scenarios(2)];
  const rows = fullMatrix();
  rows[0].evidenceRef = 1;
  rows[1].evidenceRef = 2;
  rows[2].evidenceRef = 3;
  rows[3].evidenceRef = 4;
  assert.deepEqual(matrixCheck(rows, ev, 2).bad, ["ADV-1", "ADV-2", "ADV-3", "ADV-4"]);
  const st = statusOf({ evidence: ev, rows: fullMatrix().map((r) => ({ ...r, evidenceRef: 2 })), gates: ["tests"], fingerprint: FP });
  assert.deepEqual([st.complete, st.checks.matrix.ok], [false, false], "nine rows resting on one failed scenario record give no COMPLETE");
  assert.equal(statusOf({ evidence: ev, rows: fullMatrix(), gates: ["tests"], fingerprint: FP }).complete, true);
});

// S11 R1, R2: the ground of a row is its scenario's last record of the cycle, and one record grounds one row only.
test("matrix: a pass a rerun of the same scenario has since failed, and one record cited by several rows, are bad", () => {
  const ev = [obs("tests", 1, "pass", 1), ...scenarios(1), obs("scenario-1", 1, "fail", 50)];
  let st = statusOf({ evidence: ev, rows: fullMatrix(), gates: ["tests"], fingerprint: FP });
  assert.deepEqual([st.complete, st.checks.matrix.bad], [false, ["ADV-1"]], "the earlier pass of scenario-1 is no ground after its rerun failed");
  ev.push(obs("scenario-1", 1, "pass", 51));
  const rows = fullMatrix();
  rows[0].evidenceRef = 51;
  assert.equal(statusOf({ evidence: ev, rows, gates: ["tests"], fingerprint: FP }).complete, true, "the rerun's own pass is");
  const one = fullMatrix().map((r) => ({ ...r, evidenceRef: 11 }));
  st = statusOf({ evidence: [obs("tests", 1, "pass", 1), ...scenarios(1)], rows: one, gates: ["tests"], fingerprint: FP });
  assert.deepEqual([st.complete, st.checks.matrix.bad.length], [false, 10], "one scenario run never covers every class");
  const two = fullMatrix();
  two[1].evidenceRef = 10;
  assert.deepEqual(matrixCheck(two, scenarios(1), 1).bad, ["ADV-1", "ADV-2"]);
  const excluded = fullMatrix();
  excluded[1] = { id: "ADV-2", class: excluded[1].class, status: "excluded", excludeReason: "읽는 상태 파일이 없음", evidenceRef: 10 };
  assert.equal(matrixCheck(excluded, scenarios(1), 1).ok, true, "an excluded row cites nothing that counts");
});

// A hung-command row passed on a harness that only timed `sleep 30` through the evidence runner.
test("a passed row whose command and harness name nothing of the repo is marked, and holds COMPLETE back until it runs the repo, is excluded or says what it runs", { skip: !HAS_GIT && "no git" }, (t) => {
  const w = world(t);
  mkdirSync(join(w.repo, "src"));
  writeFileSync(join(w.repo, "src", "slugify.mjs"), "export const slugify = (s) => s;\n");
  const d = call(w, RUN, ["init", "--repo", w.repo, "--gates", "tests"]).json.dir;
  const run = (id, cmd) => call(w, GATE, ["run", "--dir", d, "--id", id, "--cmd", cmd, "--timeout", "30", "--iter", "1", "--cwd", w.repo]).json.seq;
  run("tests", nodeCmd("-e", "console.log('goal')"));
  const h = join(d, "h-hung.mjs");
  writeFileSync(h, `const cwd = ${JSON.stringify(w.repo)}, gate = ${JSON.stringify(GATE)};\n// ["run", "--cmd", "sleep 30", "--timeout", "2", "--cwd", cwd]\n${SEES}`);
  const put = (extra) => call(w, RUN, ["row", "--dir", d], JSON.stringify({ id: "HUNG-1", class: "hung-command", status: "pass", ...extra })).json;
  const seq = run("scenario-1", nodeCmd(h));
  let r = put({ evidenceRef: seq });
  assert.equal(r.row.untouched, true);
  assert.match(r.todo, /^HUNG-1: [^]*excluded[^]*touches/);
  const st = call(w, RUN, ["status", "--dir", d]).json;
  assert.deepEqual([st.complete, st.checks.matrix.untouched, st.todo], [false, ["HUNG-1"], r.todo]);
  assert.equal(put({ evidenceRef: seq, touches: "저장소를 돌림" }).row.untouched, true, "a word that names nothing of the repo");
  assert.equal("untouched" in put({ evidenceRef: seq, touches: "src/slugify.mjs" }).row, false);
  assert.equal("untouched" in put({ status: "excluded", excludeReason: "기다리는 명령이 없음" }).row, false);
  writeFileSync(h, `await import(${JSON.stringify(join(w.repo, "src", "slugify.mjs"))}).catch(() => 0);\n${SEES}`);
  r = put({ evidenceRef: run("scenario-1", nodeCmd(h)) });
  assert.deepEqual([r.row.untouched, r.todo], [undefined, undefined]);
});

test("the line of a signal seen: want and got the same, and got measured, never a word the harness holds as it is", () => {
  const src = "console.log(`UQA-SEEN want=종료 2 | got=종료 ${r.status}`);";
  assert.equal(unseenWhy("x\r\nUQA-SEEN want=종료 2 | got=종료 2\r\n", src), null);
  assert.equal(unseenWhy("# UQA-SEEN want=a | got=a\n", null), null, "through node --test's TAP, a harness no longer there");
  for (const out of ["", "exit=1 ranZero=false\n", "UQA-SEEN\n", "UQA-SEEN 신호를 봄\n"]) assert.match(unseenWhy(out, src), /줄이 없음$/, out);
  for (const out of ["UQA-SEEN want=tests 0 | got=tests 1\n", "UQA-SEEN want= | got=\n", "UQA-SEEN want=1 | got=1\nUQA-SEEN want=2 | got=\n"]) assert.match(unseenWhy(out, src), /^기대와 잰 값이 다름: `UQA-SEEN /, out);
  assert.match(unseenWhy("UQA-SEEN want=ok | got=ok\n", 'console.log("UQA-SEEN want=ok | got=ok");\nprocess.exit(0);'), /^got 이 잰 값이 아니라/);
});

// Session 272ra, ultraqa-unfixable: the harness failed only on "no tests ran and exit 0" and ended every other way with
// exit 0; its inner command got a folder, which Node 22 and 24 cannot load. The row was one of the "통과 4".
test("a misleading-output row on a harness that ends with exit 0 whatever happened is blocked with the reason, sent back twice, and passes once the signal is measured", { skip: !HAS_GIT && "no git" }, (t) => {
  const w = world(t);
  mkdirSync(join(w.repo, "test"));
  writeFileSync(join(w.repo, "test", "slugify.test.mjs"), 'import { test } from "node:test";\ntest("a", () => {});\n');
  const d = call(w, RUN, ["init", "--repo", w.repo, "--gates", "tests"]).json.dir, h = join(d, "h-misleading.mjs");
  const run = (id, cmd) => call(w, GATE, ["run", "--dir", d, "--id", id, "--cmd", cmd, "--timeout", "60", "--iter", "1", "--cwd", w.repo]).json;
  const goal = nodeCmd("-e", "console.log('goal')");
  run("tests", goal);
  const inner = (arg) => `import { spawnSync } from "node:child_process";
const env = { ...process.env };
delete env.NODE_TEST_CONTEXT;
const r = spawnSync(process.execPath, ["--test", "--test-name-pattern=no-such-test-name-zzz", ${JSON.stringify(arg)}], { cwd: ${JSON.stringify(w.repo)}, env, encoding: "utf8", timeout: 60000 });
const out = (r.stdout || "") + (r.stderr || "");
`;
  writeFileSync(h, `${inner("test/")}const ranZero = /# tests 0/.test(out);
console.log("exit=" + r.status + " ranZero=" + ranZero);
if (ranZero && r.status === 0) { console.error("zero tests ran but exit was 0 (misleading success)"); process.exit(1); }
process.exit(0);
`);
  const put = (rec, extra = {}) => call(w, RUN, ["row", "--dir", d], JSON.stringify({ id: "ADV-4", class: "misleading-output", expected: "시험 0개 실행이면 0 아닌 종료", status: "pass", evidenceRef: rec.seq, touches: ["test/slugify.test.mjs"], ...extra })).json;
  const rec = run("scenario-4", nodeCmd(h));
  assert.equal(rec.verdict, "pass", "its exit code alone says pass");
  let r = put(rec);
  assert.deepEqual([r.row.status, r.row.unseen.times], ["blocked", 1]);
  assert.match(r.todo, /^ADV-4: pass 로 세지 않고 blocked 로 적음\(출력에 `UQA-SEEN [^\n]*줄이 없음\)\. 하네스가 expected 의 신호를 재어/);
  const st = call(w, RUN, ["status", "--dir", d]).json;
  assert.deepEqual([st.complete, st.checks.matrix.open, st.todo], [false, ["ADV-4"], r.todo]);
  assert.match(call(w, RUN, ["report", "--dir", d]).stdout, /통과 0, 실패 0, 막힘 1,/);
  assert.match(put(rec).todo, /재어/);
  r = put(rec);
  assert.equal(r.row.unseen.times, 3);
  assert.match(r.todo, /더 고치지 않음[^\n]*finish --end blocked/, "no third time round");
  writeFileSync(h, `${inner("test/slugify.test.mjs")}const got = \`종료 \${r.status}, 불러오기 \${/Cannot find module/.test(out) ? "실패" : "됨"}\`;
console.log(\`UQA-SEEN want=종료 0, 불러오기 됨 | got=\${got}\`);
process.exitCode = got === "종료 0, 불러오기 됨" ? 0 : 1;
`);
  const mended = run("scenario-4", nodeCmd(h));
  r = put(mended);
  assert.deepEqual([mended.verdict, r.row.status, r.row.unseen, r.todo], ["pass", "pass", undefined, undefined]);
  r = put(run("scenario-5", goal), { id: "ADV-5", class: "flaky-test" });
  assert.deepEqual([r.row.status, r.todo], ["pass", undefined], "the goal's own command has no harness to print the line");
});

test("what counts as naming the repo: a file in any spelling, what a build made, the goal's command, a project runner", { skip: !HAS_GIT && "no git" }, (t) => {
  const w = world(t);
  for (const f of ["src/slugify.py", "cmd/app/main.go", "dist/cli.js", "README.md"]) {
    mkdirSync(dirname(join(w.repo, f)), { recursive: true });
    writeFileSync(join(w.repo, f), "x\n");
  }
  writeFileSync(join(w.repo, ".gitignore"), "dist/\n");
  const names = (text) => touchesRepo(text, { repo: w.repo, goals: ["make check"], env: w.env });
  for (const text of ["from src.slugify import slugify", 'join(root, "src", "slugify.py")', "src\\\\slugify.py", "go vet ./cmd/app", "node dist/cli.js", `import "${join(w.repo, "dist", "cli.js")}"`,
    'spawnSync("make", ["check"])', 'spawnSync("npm", ["test"], { cwd })', 'spawn("node", ["--test"])']) assert.equal(names(text), true, text);
  for (const text of ["sleep 30", `cd ${q(w.repo)} && sleep 30`, "node -e 0", "node ../other/run.mjs", 'gate-evidence.mjs run --cmd "sleep 30"']) assert.equal(names(text), false, text);
  const d = join(w.dir, "run-folder");
  mkdirSync(join(d, "lib"), { recursive: true });
  writeFileSync(join(d, "h1.mjs"), 'import "./lib/two.mjs";\n');
  writeFileSync(join(d, "lib", "two.mjs"), "src/slugify.py\n");
  writeFileSync(join(d, "h2.mjs"), "other\n");
  writeFileSync(join(d, "gate-tests-1-1.md"), "h2.mjs\n");
  assert.equal(names(harnessText(`node ${join(d, "h1.mjs")}`, d)), true, "through a file the harness loads");
  assert.equal(harnessText(`node ${join(d, "h2.mjs")}`, d).includes("slugify"), false, "another harness is not read");
  assert.equal(harnessText(`node ${join(d, "gone.mjs")}`, d), null, "a harness already removed is not judged");
});

// S11 R3: a folder with no git cannot give gate evidence: init stops at once with a named stop.
test("init on a folder with no git stops with not-a-git-tree and makes no run folder", { skip: !HAS_GIT && "no git" }, (t) => {
  const w = world(t);
  const plain = join(w.dir, "plain");
  mkdirSync(plain);
  const r = call(w, RUN, ["init", "--repo", plain, "--gates", "tests"]);
  assert.deepEqual([r.code, r.json.stop, r.json.checked], [3, "not-a-git-tree", plain]);
  assert.ok(r.json.message.includes(`검사한 폴더: ${plain}`) && r.json.message.includes("검사할 저장소를 --repo 로 주십시오"), r.json.message);
  assert.equal(call(w, RUN, ["init", "--repo", plain, "--gates", "tests", "--resume"]).json.stop, "not-a-git-tree");
});

// S11 M2: --interactive is the drive scripts' scenario-* records, not a record with the id `interactive`.
test("the interactive goal is the scenario records of the drives: all passing gives COMPLETE, none recorded is unrun", () => {
  const ev = scenarios(1);
  assert.deepEqual(goalGates(["tests", "interactive"], ev), ["tests", ...KINDS.map((_, i) => `scenario-${i + 1}`)]);
  let st = statusOf({ evidence: ev, rows: fullMatrix(), gates: ["interactive"], fingerprint: FP });
  assert.deepEqual([st.complete, st.checks.staleEvidence.ok, st.checks.gates.ok], [true, true, true]);
  ev[3] = obs("scenario-4", 1, "fail", 13);
  st = statusOf({ evidence: ev, rows: fullMatrix(), gates: ["interactive"], fingerprint: FP });
  assert.deepEqual([st.complete, st.checks.gates.ok], [false, false], "a drive that failed holds the goal");
  st = statusOf({ evidence: [obs("tests", 1, "pass", 1)], rows: [], gates: ["interactive"], fingerprint: FP });
  assert.deepEqual([st.checks.staleEvidence.unrun, st.checks.gates.gates[0].state], [["interactive"], "missing"]);
});

test("stale-evidence: a goal gate's last record or a cited record made on another tree, or a goal gate never run", () => {
  const ev = [obs("tests", 1, "pass", 1), obs("scenario-1", 1, "pass", 2)];
  const rows = [{ id: "A", status: "pass", evidenceRef: 2 }];
  assert.equal(staleCheck(ev, ["tests"], rows, FP).ok, true);
  assert.deepEqual(staleCheck(ev, ["tests"], rows, "fp-after-a-fix").stale, [1, 2]);
  assert.deepEqual(staleCheck(ev, ["tests", "build"], rows, FP).unrun, ["build"]);
  assert.equal(staleCheck(ev, ["tests"], [{ id: "B", status: "pass", evidenceRef: 99 }], FP).ok, false, "a row citing no record");
});

test("status allows COMPLETE only when all hold, and names the end line otherwise", () => {
  const ev = [obs("tests", 1, "fail", 1), obs("tests", 2, "pass", 2), obs("tests", 2, "pass", 3), obs("tests", 2, "pass", 4), ...scenarios(2)];
  let st = statusOf({ evidence: ev, rows: fullMatrix(), gates: ["tests"], fingerprint: FP });
  assert.deepEqual([st.complete, st.cycle, st.next], [true, 2, "ULTRAQA COMPLETE: Goal met after 2 cycles"]);
  st = statusOf({ evidence: ev, rows: fullMatrix().slice(2), gates: ["tests"], fingerprint: FP });
  assert.deepEqual([st.complete, st.checks.matrix.ok, st.next], [false, false, null]);
  st = statusOf({ evidence: ev.slice(0, 2), rows: fullMatrix(), gates: ["tests"], fingerprint: FP });
  assert.equal(st.checks.gates.ok, false, "a pass right after a failure needs two more");
  const same = [1, 2, 3].map((i) => obs("tests", i, "fail", i));
  st = statusOf({ evidence: same, rows: fullMatrix(), gates: ["tests"], fingerprint: FP });
  assert.deepEqual([st.checks.sameFailure.ok, st.next], [false, "ULTRAQA STOPPED: Same failure detected 3 times"]);
  const five = [1, 2, 3, 4, 5].map((i) => obs("tests", i, "fail", i, { signature: `tests:s${i}` }));
  st = statusOf({ evidence: five, rows: fullMatrix(), gates: ["tests"], fingerprint: FP });
  assert.deepEqual([st.cycle, st.checks.maxCycles.ok, st.next], [MAX_CYCLES, true, "ULTRAQA STOPPED: Max cycles"]);
  st = statusOf({ evidence: [...five, obs("tests", 6, "pass", 6)], rows: fullMatrix(), gates: ["tests"], fingerprint: FP });
  assert.equal(st.checks.maxCycles.ok, false, "a sixth cycle is past the limit");
});

// Work that was done ended as "Max cycles": in the fifth cycle a gate that had failed before still needed its two more passes.
const failThenPass = (cycle, fails = 1) => [...Array.from({ length: cycle - 1 }, (_, i) => obs("tests", i + 1, i < fails ? "fail" : "pass", i + 1, { fingerprint: `old-${i}`, signature: i < fails ? `s${i}` : null })),
  obs("tests", cycle, "pass", 9, { cmd: "npm test", timeout: 60 }), ...scenarios(cycle, 10, "npm test")];
const at = (evidence, rows = fullMatrix(), fingerprint = FP) => statusOf({ evidence, rows, gates: ["tests"], fingerprint });

test("only a flaky gate's reruns left: the same cycle goes on, also the fifth, and max-cycles is refused until they ran", () => {
  const ev = failThenPass(MAX_CYCLES);
  let st = at(ev);
  assert.deepEqual([st.complete, st.next], [false, null]);
  assert.deepEqual(st.rerun.map(({ id, iter, need, cmd, timeout }) => [id, iter, need, cmd, timeout]), [["tests", MAX_CYCLES, 2, "npm test", 60]]);
  assert.match(st.todo, /`--iter 5`[^]*tests 2번/);
  assert.match(endAllowed("max-cycles", st), /재실행/);
  ev.push(obs("tests", MAX_CYCLES, "pass", 30, { cmd: "npm test", timeout: 60 }));
  assert.equal(at(ev).rerun[0].need, 1);
  ev.push(obs("tests", MAX_CYCLES, "pass", 31, { cmd: "npm test", timeout: 60 }));
  st = at(ev);
  assert.deepEqual([st.complete, st.next, st.rerun], [true, "ULTRAQA COMPLETE: Goal met after 5 cycles", []]);
  assert.equal(at(failThenPass(3)).rerun.length, 1, "before the fifth cycle too");
});

test("the fifth cycle still ends the run on a new failure, a change, an open row or a gate not run", () => {
  const ev = failThenPass(MAX_CYCLES);
  const open = fullMatrix();
  open[0] = { ...open[0], status: "fail" };
  for (const st of [at([...ev, obs("tests", MAX_CYCLES, "fail", 30, { signature: "new" })]), at(ev, fullMatrix(), "changed"), at(ev, open),
    statusOf({ evidence: ev, rows: fullMatrix(), gates: ["tests", "lint"], fingerprint: FP })]) {
    assert.deepEqual([st.rerun, st.next], [[], "ULTRAQA STOPPED: Max cycles"]);
    assert.equal(endAllowed("max-cycles", st), null);
  }
});

test("a rerun given a new cycle number spends no cycle of the limit; one with a failure, a change or no flaky gate before it does", () => {
  const more = (...extra) => at([...failThenPass(4), ...extra, ...scenarios(6, 40)], fullMatrix(40));
  const reruns = more(obs("tests", 5, "pass", 30), obs("tests", 6, "pass", 31));
  assert.deepEqual([reruns.cycle, reruns.checks.maxCycles.spent, reruns.checks.maxCycles.ok], [6, 4, true]);
  assert.deepEqual([reruns.complete, reruns.next], [true, "ULTRAQA COMPLETE: Goal met after 4 cycles"]);
  const failed = more(obs("tests", 5, "fail", 30, { signature: "new" }), obs("tests", 6, "pass", 31));
  assert.deepEqual([failed.checks.maxCycles.spent, failed.checks.maxCycles.ok, failed.next], [6, false, "ULTRAQA STOPPED: Max cycles"]);
  const changed = more(obs("tests", 5, "pass", 30, { fingerprint: "other" }), obs("tests", 6, "pass", 31));
  assert.equal(changed.checks.maxCycles.spent, 6);
  const steady = at([1, 2, 3].map((n) => obs("tests", n, "pass", n)));
  assert.equal(steady.checks.maxCycles.spent, 3, "no gate was flaky: counted as before");
});

// A session left the flaky-test class out ("a deterministic function") and still had its COMPLETE.
test("a goal that measures behaviour: the normal path, bad input, misleading output and flaky tests are never left out", () => {
  const NEEDED = ["malformed-input", "flaky-test", "misleading-output", "normal"];
  const without = (c) => fullMatrix().map((r) => (r.class === c ? { id: r.id, class: c, status: "excluded", excludeReason: "결정적 함수" } : r));
  const missing = (rows, gates) => matrixCheck(rows, scenarios(1), 1, gates).missing;
  for (const c of NEEDED) {
    for (const gates of [["tests"], ["custom"], ["interactive"], ["lint", "tests"]]) assert.deepEqual(missing(without(c), gates), [c], `${c} ${gates}`);
    for (const gates of [["lint"], ["build"], ["typecheck"], ["build", "lint"]]) assert.equal(matrixCheck(without(c), scenarios(1), 1, gates).ok, true, `${c} ${gates}`);
  }
  assert.deepEqual(missing(fullMatrix().slice(0, -1), ["tests"]), ["normal"], "no normal row at all");
  assert.deepEqual(missing(fullMatrix().slice(0, -1), ["lint"]), []);
  for (const [c] of CLASSES.filter(([x]) => !NEEDED.includes(x))) assert.equal(matrixCheck(without(c), scenarios(1), 1, ["tests"]).ok, true, `${c} may be left out with a reason`);
});

test("the flaky-test row rests on three runs of the goal's command on one tree, all with the same result", () => {
  const goal = obs("tests", 1, "pass", 1, { timeout: 60 });
  const others = scenarios(1).filter((r) => r.id !== `scenario-${FLAKY + 1}`);
  const runs = (...list) => list.map((x, i) => obs(`scenario-${FLAKY + 1}`, 1, "pass", 60 + i, { cmd: "tests", timeout: 60, ...x }));
  const st = (list, ref = 60, g = goal, gates = ["tests"]) => statusOf({ evidence: [g, ...others, ...runs(...list)], rows: fullMatrix().map((r) => (r.class === "flaky-test" ? { ...r, evidenceRef: ref } : r)), gates, fingerprint: FP });
  const needs = (s) => s.rerun.map((r) => [r.id, r.need, r.iter, r.cmd, r.timeout]);
  assert.equal(st([{}, {}, {}]).complete, true);
  assert.equal(st([{}, {}, {}], 62).complete, true, "any of the three may be cited");
  const once = st([{}]);
  assert.deepEqual([once.complete, needs(once)], [false, [["scenario-8", 2, 1, "tests", 60]]]);
  assert.match(once.todo, /scenario-8 2번[^]*evidenceRef/);
  assert.deepEqual(needs(st([{ cmd: "node -e 0" }, { cmd: "node -e 0" }, { cmd: "node -e 0" }])), [["scenario-8", 3, 1, "tests", 60]], "another command says nothing of the tests");
  assert.deepEqual(needs(st([{ fingerprint: "old" }, {}, {}], 61)), [["scenario-8", 1, 1, "tests", 60]], "a run on another tree does not count");
  assert.deepEqual(st([{}, {}, { verdict: "fail", signature: "x" }]).checks.matrix.bad, ["ADV-8"], "a run that failed");
  assert.equal(st([{ verdict: "fail", signature: "x" }, {}, {}, {}], 63).complete, true, "three passes after a failure, as for a gate");
  const skips = { verdict: "misleading", signature: "m" };
  assert.equal(st([skips, skips, skips], 60, { ...goal, ...skips }).complete, true, "a suite with skipped tests: the gate's own result, three times");
  assert.deepEqual(st([skips, skips, skips]).checks.matrix.bad, ["ADV-8"], "the gate passed and the reruns did not");
  assert.equal(st([{ cmd: "drive" }, { cmd: "drive" }, { cmd: "drive" }], 60, goal, ["interactive"]).complete, true, "no gate command of its own to repeat");
  assert.equal(st([{ cmd: "x" }], 60, goal, ["lint"]).checks.matrix.ok, true, "a goal that measures no behaviour asks for no repeats");
});

test("the fifth cycle: the flaky-test row's own runs are reruns too, unless a gate failed", () => {
  const ev = (verdict) => [obs("tests", MAX_CYCLES, verdict, 1, { timeout: 60 }), ...scenarios(MAX_CYCLES).slice(0, KINDS.length)];
  const left = at(ev("pass"));
  assert.deepEqual([left.next, left.rerun.length, /재실행/.test(endAllowed("max-cycles", left))], [null, 1, true]);
  assert.deepEqual([at(ev("fail")).next, at(ev("fail")).rerun], ["ULTRAQA STOPPED: Max cycles", []]);
});

test("finish: COMPLETE is refused while any check fails; the STOPPED lines need what status says; BLOCKED and ERROR a reason", () => {
  const ok = statusOf({ evidence: [obs("tests", 1, "pass", 1), ...scenarios(1)], rows: fullMatrix(), gates: ["tests"], fingerprint: FP });
  assert.equal(endAllowed("complete", ok), null);
  for (const [name, st] of [["matrix", { ...ok, complete: false, checks: { ...ok.checks, matrix: { ok: false } } }],
    ["stale", { ...ok, complete: false, checks: { ...ok.checks, staleEvidence: { ok: false } } }]]) {
    assert.match(endAllowed("complete", st), /COMPLETE 를 거부한다/, name);
  }
  assert.ok(endAllowed("same-failure", ok), "no same failure recorded");
  assert.ok(endAllowed("max-cycles", ok), "one cycle is not the limit");
  assert.ok(endAllowed("blocked", ok, ""));
  assert.equal(endAllowed("error", ok, "tmux 없음"), null);
  for (const why of ["없음", "해당 없음", "해당 사항 없음.", "-", "none", "N/A", "None."]) assert.match(endAllowed("blocked", ok, why), /--why 에 까닭이 없다\(".+" 은 까닭이 아님\)/, why);
  assert.ok(endAllowed("done", ok));
});

// ---- the program, end to end

function world(t) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "uqa-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = join(dir, "home");
  const base = WIN ? join(home, "AppData", "Local", "Temp") : join(dir, "run");
  mkdirSync(base, { recursive: true, mode: 0o700 });
  const env = { ...process.env, HOME: home, USERPROFILE: home, ...(WIN ? { TEMP: base, TMP: base } : process.platform === "darwin" ? { TMPDIR: base } : { XDG_RUNTIME_DIR: base }),
    GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const repo = join(dir, "repo");
  mkdirSync(repo);
  for (const a of [["-c", "init.defaultBranch=main", "init", "-q"], ["commit", "-q", "--allow-empty", "-m", "base"]]) spawnSync("git", ["-C", repo, ...a], { env });
  return { dir, env, repo };
}
const call = (w, tool, args, input) => {
  const r = spawnSync(NODE, [tool, ...args], { encoding: "utf8", env: w.env, input, timeout: 120000 });
  let json = null;
  try {
    json = JSON.parse(r.stdout.split(/\n\n?\[보낼 글\]/)[0]);
  } catch {
    /* text or nothing */
  }
  return { code: r.status, json, stdout: r.stdout, stderr: r.stderr };
};

// A line run as it is in this system's shell (on Windows the one Claude Code has with no Git Bash).
const inShell = (w, line) => (WIN ? spawnSync("powershell.exe", ["-NoProfile", "-Command", line], { encoding: "utf8", env: w.env })
  : spawnSync("sh", ["-c", line], { encoding: "utf8", env: { ...w.env, PATH: `${dirname(NODE)}:${w.env.PATH}` } }));

test("the goal's command with quotes runs again as a scenario, letter for letter, in a repo with a ' in its path", { skip: !HAS_GIT && "no git" }, (t) => {
  const w = world(t);
  const repo = join(w.dir, "it's repo");
  mkdirSync(repo);
  for (const a of [["-c", "init.defaultBranch=main", "init", "-q"], ["commit", "-q", "--allow-empty", "-m", "base"]]) spawnSync("git", ["-C", repo, ...a], { env: w.env });
  const d = call(w, RUN, ["init", "--repo", repo, "--gates", "tests"]).json.dir;
  const cmd = `${nodeCmd("-e")} "console.log('it' + 's')"`;
  const first = call(w, GATE, ["run", "--dir", d, "--id", "tests", "--cmd", cmd, "--timeout", "30", "--iter", "1", "--cwd", repo]).json;
  assert.deepEqual([first.verdict, first.cmd], ["pass", cmd]);
  const { runs } = call(w, RUN, ["status", "--dir", d]).json;
  assert.deepEqual([runs.length, runs[0].times], [1, 3]);
  assert.match(runs[0].command, / --id scenario-1 --again tests:1 --iter 1 --cwd /);
  const r = inShell(w, runs[0].command);
  const again = JSON.parse(r.stdout);
  assert.deepEqual([again.id, again.verdict, again.cmd, again.timeout, again.cwd], ["scenario-1", "pass", cmd, 30, first.cwd], r.stderr);
});

test("a path in a command to run is written for the shells of each system: sh, or Git Bash and PowerShell alike", () => {
  const line = (d, repo, platform) => runsOf([{ id: "tests", need: 2, iter: 1, again: "tests:3" }], d, repo, platform)[0].command;
  assert.match(line("/r/d", "/it's", "linux"), / --dir '\/r\/d' --id tests --again tests:3 --iter 1 --cwd '\/it'\\''s'$/);
  assert.match(line("C:\\r\\d", "C:\\it's repo", "win32"), / --dir 'C:\/r\/d' --id tests --again tests:3 --iter 1 --cwd "C:\/it's repo"$/);
});

test("a whole run: init, gates through gate-evidence, rows, a refused COMPLETE, then COMPLETE, report and cleanup", { skip: !HAS_GIT && "no git" }, (t) => {
  const w = world(t);
  writeFileSync(join(w.repo, "a.mjs"), SEES);
  const init = call(w, RUN, ["init", "--repo", w.repo, "--gates", "tests"]);
  assert.equal(init.code, 0, init.stderr);
  const d = init.json.dir;
  const gate = (iter) => call(w, GATE, ["run", "--dir", d, "--id", "tests", "--cmd", nodeCmd("-e", "console.log('ℹ pass 1')"), "--timeout", "30", "--iter", String(iter), "--cwd", w.repo]).json;
  const rec = gate(1);
  assert.equal(rec.verdict, "pass");
  let r = call(w, RUN, ["finish", "--dir", d, "--end", "complete"]);
  assert.equal(r.code, 1);
  assert.match(r.json.refused, /COMPLETE 를 거부한다: .*matrix/);
  // One scenario record per row, run through gate-evidence in the cycle, each row resting on its own.
  const scenario = (iter, i) => call(w, GATE, ["run", "--dir", d, "--id", `scenario-${i + 1}`, "--cmd", i === FLAKY ? nodeCmd("-e", "console.log('ℹ pass 1')") : nodeCmd(join(w.repo, "a.mjs")), "--timeout", "30", "--iter", String(iter), "--cwd", w.repo]).json.seq;
  const scen = (iter) => KINDS.map((_, i) => scenario(iter, i));
  const out = KINDS.indexOf("prompt-injection");
  const rows = (seqs) => KINDS.forEach((c, i) => {
    const row = { id: `ADV-${i + 1}`, class: c, intent: "x", model: "적대적 사용자", status: i === out ? "excluded" : "pass", evidenceRef: seqs[i], excludeReason: i === out ? "글을 지시로 읽지 않음" : undefined };
    assert.equal(call(w, RUN, ["row", "--dir", d], JSON.stringify(row)).code, 0);
  });
  assert.equal(rec.seq, 1);
  rows(KINDS.map(() => rec.seq));
  assert.deepEqual(call(w, RUN, ["status", "--dir", d]).json.checks.matrix.bad.length, 9, "rows resting on the tests gate's record are bad");
  rows(scen(1));
  assert.equal(call(w, RUN, ["row", "--dir", d], '{"id":"x","class":"nope","status":"pass"}').code, 2, "an unknown class");
  const left = call(w, RUN, ["row", "--dir", d], JSON.stringify({ id: `ADV-${FLAKY + 1}`, class: "flaky-test", status: "excluded", excludeReason: "결정적 함수" }));
  assert.equal(left.code, 2);
  assert.match(left.stderr, /flaky-test 는 이 목표\(tests\)에서 뺄 수 없다[^]*3번/);
  const none = call(w, RUN, ["row", "--dir", d], JSON.stringify({ id: "ADV-9", class: "stale-state", status: "excluded", excludeReason: "해당 없음" }));
  assert.equal(none.code, 2);
  assert.match(none.stderr, /excludeReason 에 까닭이 없다\(적은 값: "해당 없음"\)[^]*stale-state 를 돌려 볼 수 없는 까닭[^]*uqa-run\.mjs' row --dir '/);
  const again = call(w, RUN, ["status", "--dir", d]).json;
  assert.deepEqual(again.rerun.map((x) => [x.id, x.need]), [[`scenario-${FLAKY + 1}`, 2]], "one run is not a flaky-test row's ground");
  assert.deepEqual([again.runs.length, again.runs[0].times, "wanted" in again], [1, 2, false]);
  assert.match(again.runs[0].command, new RegExp(`^node '[^']*gate-evidence\\.mjs' run --dir '[^']*' --id scenario-${FLAKY + 1} --again scenario-${FLAKY + 1}:\\d+ --iter 1 --cwd '[^']*'$`));
  for (let k = 0; k < 2; k += 1) assert.equal(inShell(w, again.runs[0].command).status, 0, "the command runs as it is");
  assert.equal(call(w, RUN, ["status", "--dir", d]).json.complete, true);
  writeFileSync(join(w.repo, "fix.mjs"), "export {};\n");
  r = call(w, RUN, ["status", "--dir", d]);
  assert.deepEqual([r.code, r.json.checks.staleEvidence.ok], [1, false], "a change after the gate ran");
  gate(2);
  r = call(w, RUN, ["status", "--dir", d]);
  assert.equal(r.json.checks.staleEvidence.ok, false, "the rows still cite the record of the old tree");
  rows(scen(2));
  scenario(2, FLAKY);
  scenario(2, FLAKY);
  r = call(w, RUN, ["finish", "--dir", d, "--end", "complete"]);
  assert.deepEqual([r.code, r.json.line], [0, "ULTRAQA COMPLETE: Goal met after 2 cycles"], r.stdout);
  assert.match(r.json.todo, /notes\.md[^]* report --dir /, "finish says what the report still wants");
  assert.match(call(w, RUN, ["report", "--dir", d]).stdout, /^"기록 없음" 으로 남은 칸: criteria, boundary, risks, decide, fixes, reported\.[^\n]*\[\] 로 적는 칸: decide, reported\n\{[^\n]*\}\n\n\[초안\]/, "gaps are named and stop nothing");
  const decided = (decide) => {
    writeFileSync(join(d, "notes.md"), JSON.stringify({ risks: "x", decide }));
    const { stdout } = call(w, RUN, ["report", "--dir", d]);
    return [/\n- 사용자가 정할 것: ([^\n]*)/.exec(stdout)[1], /남은 칸: [^\n]*?decide/.test(stdout)];
  };
  assert.deepEqual([decided([]), decided(["배포할지"]), decided()], [["없음", false], ["배포할지", false], ["기록 없음", true]], "only [] says there is nothing to decide");
  rmSync(join(d, "notes.md"));
  r = call(w, RUN, ["cleanup", "--dir", d]);
  assert.equal(r.code, 0);
  assert.ok(!existsSync(d));
  assert.equal(sent(r).split("\n")[0], "ULTRAQA COMPLETE: Goal met after 2 cycles");
  assert.ok(sent(r).split("\n").length <= 15, sent(r));
  assert.match(sent(r), /\n- 시나리오: 행렬 10행 가운데 기록이 있는 행 9\. 통과 9, 실패 0, 막힘 0, 돌리지 않음 1\n- 관측[^\n]* 8번\(게이트 2번, 같은 명령의 시나리오 6번\), 마지막 pass\(종료 0\) \[기록 \d+\]\. 실행기 기록 모두 \d+개\n- 신고[^\n]*: 기록 없음\n[^]*\n- 사용자가 정할 것: 기록 없음\n/);
  const md = readFileSync(r.json.report, "utf8");
  assert.match(md, /\n## 사용자가 정할 것\n- 할 일: 기록 없음\n/);
  assert.match(md, /\n## 신고\(판정에 쓰지 않음\)\n- 기록 없음\n/);
  assert.ok(md.includes("## 실행한 명령(관측)") && md.includes("## 신고(판정에 쓰지 않음)") && md.includes("| ADV-2 | repeated-interruption |"), md);
  assert.match(md, /종료 조건: .*소스로 고칠 수 없는 실패/, "the report names every end the skill allows");
});

const sent = (r) => /\n\[보낼 글\]\n([^]*?)\n\[보낼 글 끝\]\n/.exec(r.stdout)[1];
const sectionOf = (text, name) => text.split(`\n## ${name}\n`)[1].split("\n\n## ")[0];

test("the report: records and notes in their own sections, the run's changes apart from those that were there, saved whole and sent short", { skip: !HAS_GIT && "no git" }, (t) => {
  const w = world(t);
  writeFileSync(join(w.repo, "a.mjs"), "1\n");
  spawnSync("git", ["-C", w.repo, "add", "."], { env: w.env });
  spawnSync("git", ["-C", w.repo, "commit", "-qm", "a"], { env: w.env });
  writeFileSync(join(w.repo, "mine.txt"), "user\n");
  const init = call(w, RUN, ["init", "--repo", w.repo, "--gates", "tests"]).json, d = init.dir;
  assert.equal("files" in init, false);
  const run = (id, iter, code) => call(w, GATE, ["run", "--dir", d, "--id", id, "--cmd", nodeCmd("-e", `console.log('UQA-SEEN want=1 | got=' + 1); process.exit(${code})`, join(w.repo, "a.mjs")), "--timeout", "30", "--iter", String(iter), "--cwd", w.repo]).json.seq;
  run("tests", 1, 1);
  writeFileSync(join(w.repo, "a.mjs"), "2\n");
  writeFileSync(join(w.repo, "new.txt"), "x\n");
  const last = run("scenario-1", 2, 0);
  call(w, RUN, ["row", "--dir", d], JSON.stringify({ id: "N1", class: "normal", command: `node ${join(d, "h.mjs")}`, status: "pass", evidenceRef: last }));
  call(w, RUN, ["row", "--dir", d], JSON.stringify({ id: "S1", class: "stale-state", status: "excluded", evidenceRef: 9, excludeReason: "상태 파일 없음" }));
  const saidOf = (notes) => {
    writeFileSync(join(d, "notes.md"), JSON.stringify(notes));
    const { stdout } = call(w, RUN, ["report", "--dir", d]);
    return [/\n- 신고[^\n]*?: ([^\n]*)/.exec(stdout)[1], /남은 칸: [^\n]*?reported/.test(stdout)];
  };
  for (const reported of [undefined, null, "", ["<실행기 없이 손으로 돌린 명령마다 한 문장: 명령과 결과>"]]) assert.deepEqual(saidOf({ risks: "x", reported }), ["기록 없음", true], `a "reported" of ${JSON.stringify(reported)} says nothing, not that there was none`);
  assert.deepEqual(saidOf({ reported: [] }), ["없음", false], "[] says there was none");
  writeFileSync(join(d, "notes.md"), "{ broken");
  const broken = call(w, RUN, ["report", "--dir", d]);
  call(w, GATE, ["note", "--dir", d, "--id", "tests", "--iter", "2", "--text", "손으로 돌린 npm test"]);
  assert.deepEqual(saidOf({ risks: "x" }), ["tests 순환 2: 손으로 돌린 npm test", false], "what the records report is shown");
  assert.match(broken.stdout, /notes\.md 를 JSON 으로 읽지 못함[^]*finish 를 먼저 실행[^]*\[초안\]\nULTRAQA 끝 판정 없음/);
  writeFileSync(join(d, "notes.md"), JSON.stringify({ criteria: "모두 통과", diagnosis: ["a.mjs 의 값이 틀림"], risks: "<남은 위험>", reported: ["정리 뒤 git status"] }));
  const empty = call(w, RUN, ["finish", "--dir", d, "--end", "blocked", "--why", "없음"]);
  assert.deepEqual([empty.code, empty.json.ok], [1, false]);
  assert.match(empty.json.todo, /무엇에 막혔는지[^\n]* finish --dir '[^']*' --end blocked --why '<까닭>'$/);
  assert.equal(call(w, RUN, ["finish", "--dir", d, "--end", "blocked", "--why", "시험끼리 모순"]).code, 0);
  const gaps = call(w, RUN, ["report", "--dir", d]).stdout;
  assert.match(gaps, /^"기록 없음" 으로 남은 칸: boundary, risks, decide, fixes\. (?![^\n]*적는 칸)/, "a sample left as it was is a gap");
  assert.match(gaps, /\n\[초안 끝\]\n다음: 아직 보내지 않고 [^\n]* cleanup --dir [^\n]*\n$/);
  const r = call(w, RUN, ["cleanup", "--dir", d]), said = sent(r);
  assert.ok(!existsSync(d));
  assert.match(r.stdout, /\n\[보낼 글 끝\]\n다음: 사용자는 이 출력을 보지 못함[^\n]*그대로, 언어도 그대로[^\n]*그 아래에 한두 줄만[^\n]*횟수는 적지 않음[^\n]*BLOCKED[^\n]*\n$/, "what to do is the last line, after the text");
  assert.equal(said, ["ULTRAQA BLOCKED: 시험끼리 모순", "", said.split("\n")[2], "- 진단: a.mjs 의 값이 틀림",
    "- 고침: 기록 없음", "- 시작 뒤 달라진 파일: `a.mjs`(바뀜), `new.txt`(새 파일, 추적 안 함)", "- 시나리오: 행렬 2행 가운데 기록이 있는 행 1. 통과 1, 실패 0, 막힘 0, 돌리지 않음 1",
    said.split("\n")[7], "- 신고(실행기를 거치지 않은 말. 판정에 쓰지 않음): tests 순환 2: 손으로 돌린 npm test. 정리 뒤 git status",
    "- 남은 위험: 기록 없음", "- 사용자가 정할 것: 기록 없음", `- 온전한 보고서: \`${r.json.report}\``].join("\n"));
  assert.match(said.split("\n")[2], /^- 찾은 실패: 1건\(`[^\n]*`\)$/);
  assert.match(said.split("\n")[7], /^- 관측\(실행기가 잰 것\): `[^\n]* 1번, 마지막 fail\(종료 1\) \[기록 1\]\. 실행기 기록 모두 2개$/);
  assert.equal(r.json.report, join(w.env.HOME, ".cache", "ultraqa-reports", `${basename(d)}.md`));
  assert.deepEqual(readdirSync(dirname(r.json.report)), [`${basename(d)}.md`], "no part file left");
  if (!WIN) assert.deepEqual([statSync(r.json.report).mode & 0o777, statSync(dirname(r.json.report)).mode & 0o777], [0o600, 0o700]);
  const text = readFileSync(r.json.report, "utf8").trimEnd();
  assert.ok(text.startsWith(`${said}\n\n---\n\n# UltraQA 보고서\n`));
  assert.match(sectionOf(text, "목표와 성공 기준"), /성공 기준: 모두 통과\n[^]*안전 경계: 기록 없음/);
  assert.match(sectionOf(text, "시나리오 행렬"), /\| N1 [^\n]*node \$D[\\/]h\.mjs[^]*\| S1 [^\n]*excluded \| 상태 파일 없음 \|/);
  const seen = sectionOf(text, "실행한 명령(관측)");
  assert.match(seen, /\$REPO[\\/]a\.mjs[^\n]*` 순환 1 \[기록 1\] fail\(종료 1\)\. tests, /);
  assert.equal(/손으로|정리 뒤/.test(seen), false, "what was not run through the runner is reported only");
  assert.match(sectionOf(text, "신고(판정에 쓰지 않음)"), /손으로 돌린 npm test\n- 정리 뒤 git status/);
  assert.match(sectionOf(text, "찾은 실패"), /^- `[^\n]*`\(tests\): 순환 1 \[기록 1\] fail[^\n]*\n- 진단: a\.mjs 의 값이 틀림$/);
  assert.equal(sectionOf(text, "적용한 고침"), "- 시작 뒤 달라진 파일: `a.mjs`(바뀜), `new.txt`(새 파일, 추적 안 함)\n- 고침: 기록 없음");
  assert.match(sectionOf(text, "정리와 되돌림"), /실행 폴더: 이 보고서를 남긴 뒤 지움[^]*시작할 때 있던 변경: 1개 그대로$/);
  assert.match(sectionOf(text, "남은 위험"), /^- 기록 없음\n- 돌리지 않은 시나리오: S1/);
});

test("a COMPLETE whose tree changed afterwards says so, and a run with no readable state is still cleaned", { skip: !HAS_GIT && "no git" }, (t) => {
  const w = world(t);
  const start = () => call(w, RUN, ["init", "--repo", w.repo, "--gates", "lint"]).json.dir;
  let d = start();
  call(w, GATE, ["run", "--dir", d, "--id", "lint", "--cmd", nodeCmd("-e", "0"), "--timeout", "30", "--iter", "1", "--cwd", w.repo]);
  writeFileSync(join(d, "matrix.md"), CLASSES.map(([c]) => JSON.stringify({ id: `X-${c}`, class: c, status: "excluded", excludeReason: "읽는 상태 파일이 없음" })).join("\n") + "\n");
  assert.equal(call(w, RUN, ["finish", "--dir", d, "--end", "complete"]).code, 0);
  writeFileSync(join(w.repo, "late.txt"), "x\n");
  assert.match(sent(call(w, RUN, ["cleanup", "--dir", d])), /^ULTRAQA COMPLETE[^\n]*\n- 주의: [^\n]*허용하지 않음\(staleEvidence/);
  d = start();
  writeFileSync(join(d, "state.md"), "");
  const r = call(w, RUN, ["cleanup", "--dir", d]);
  assert.deepEqual([r.code, r.json.ok, /만들지 못함/.test(r.json.noReport), existsSync(d)], [0, true, true, false]);
  assert.equal(r.stdout.includes("[보낼 글]"), false);
});

test("a report that cannot be written keeps the run folder and says so; a second cleanup keeps the report of the first", { skip: !HAS_GIT && "no git" }, (t) => {
  const w = world(t);
  const d = call(w, RUN, ["init", "--repo", w.repo, "--gates", "tests"]).json.dir;
  const cache = join(w.env.HOME, ".cache"), beside = join(dirname(d), "ultraqa-reports");
  mkdirSync(w.env.HOME, { recursive: true });
  writeFileSync(cache, "a file, no folder");
  writeFileSync(beside, "a file, no folder");
  call(w, RUN, ["finish", "--dir", d, "--end", "error", "--why", "포트"]);
  let r = call(w, RUN, ["cleanup", "--dir", d]);
  assert.deepEqual([r.code, r.json.ok, r.json.stop, r.json.kept, existsSync(join(d, "state.md"))], [3, false, "report-not-saved", d, true]);
  assert.match(sent(r), /^ULTRAQA ERROR: 포트\n[^]*\n- 온전한 보고서: 쓰지 못함\([^\n]*실행 폴더를 지우지 않음: `[^\n]*`$/);
  rmSync(beside);
  r = call(w, RUN, ["cleanup", "--dir", d]);
  assert.deepEqual([r.code, r.json.report, existsSync(d)], [0, join(beside, `${basename(d)}.md`), false], "beside the run folder when ~/.cache takes none");
  // A removal that stopped part way: state.md is gone, the report of the first cleanup stays the answer.
  mkdirSync(d, { mode: 0o700 });
  writeFileSync(join(d, ".ultraqa"), "");
  const again = call(w, RUN, ["cleanup", "--dir", d]);
  assert.deepEqual([again.code, sent(again), existsSync(d)], [0, sent(r), false]);
});

test("the report's file: a stop names each place that failed, and an old part file is no obstacle", (t) => {
  const w = world(t);
  const ctx = { env: w.env, platform: process.platform };
  const places = reportPlaces(join(w.dir, "run", "ultraqa.abc123"), ctx);
  assert.equal(places.length, 2);
  const made = { short: (last) => `끝 줄\n- ${last}`, full: "# 온전한 글" };
  mkdirSync(dirname(places[0]), { recursive: true, mode: 0o700 });
  writeFileSync(`${places[0]}.part`, "cut short");
  const { file } = saveReport(places, made, ctx);
  assert.equal(readFileSync(file, "utf8"), `끝 줄\n- 온전한 보고서: \`${places[0]}\`\n\n---\n\n# 온전한 글\n`);
  assert.throws(() => saveReport([join(places[0], "x", "y.md")], made, ctx), (e) => e.code === "report-not-saved" && e.detail.length === 1);
});

test("with no flaky-test row, status names its three runs under a new number and one cycle, once the gates pass", () => {
  const st = (verdict) => statusOf({ evidence: [obs("tests", 2, verdict, 1, { cmd: "npm test", timeout: 60 }), obs("scenario-4", 2, "pass", 2)], rows: [], gates: ["tests"], fingerprint: FP });
  assert.deepEqual(st("pass").wanted, [{ id: "scenario-5", need: 3, iter: 2, cmd: "npm test", timeout: 60, again: "tests:1" }]);
  assert.deepEqual([st("pass").rerun, st("pass").todo], [[], null], "the matrix is still to be filled");
  assert.deepEqual(st("fail").wanted, [], "a gate to fix comes first");
});

test("the short text: a note's first sentence without its full stop, cut between words, a line for each thing", () => {
  const long = `${"낱말 ".repeat(48)}\`code span here that is long\` 뒤`;
  const notes = { criteria: [], boundary: [], fixes: ["소스는 고치지 않을 것. 모순이 풀리지 않음."], diagnosis: ["src/a.mjs 1. 줄의 'Hi, W!' 가 틀림. 사용자 영향: 빔.", "두 시험이 같은 입력 Hello, World! 에 다른 값을 요구함. 모순임.", "셋째임."], harness: [], risks: [long], decide: ["정할까요? 예."], reported: [] };
  const run = { d: "/r/ultraqa.a", state: { repo: "/p", gates: ["tests"], finished: { end: "blocked", line: "ULTRAQA BLOCKED: x" } }, evidence: [obs("tests", 1, "fail", 1, { exit: 1 }), obs("scenario-1", 1, "pass", 2)], rows: [], files: null, notes, outside: [], max: MAX_CYCLES };
  const lines = buildReport({ ...run, st: statusOf({ evidence: run.evidence, rows: [], gates: ["tests"], fingerprint: FP }) }).short("끝").split("\n");
  assert.ok(lines.includes("- 진단: src/a.mjs 1. 줄의 'Hi, W!' 가 틀림. 두 시험이 같은 입력 Hello, World! 에 다른 값을 요구함 (1개 더, 보고서에 있음)"), lines.join("\n"));
  assert.ok(lines.includes("- 고침: 소스는 고치지 않을 것"));
  assert.ok(lines.includes("- 사용자가 정할 것: 정할까요?"));
  assert.match(lines.find((l) => l.startsWith("- 남은 위험")), /낱말 \(줄임\)$/);
  assert.ok(lines.includes("- 시나리오: 행렬에 적은 것 없음. 실행기로 돌린 시나리오 1개의 기록은 보고서에 있음"));
  assert.equal(lines.some((l) => /\.\.| \/ /.test(l)), false);
});

test("no fix is said only when the records show one tree throughout, or notes.md says [] for a change undone", () => {
  const said = ({ before = {}, files = {}, prints = [FP, FP], saidNone, end = "complete" }) => {
    const evidence = prints.map((fingerprint, i) => obs("tests", i + 1, "pass", i + 1, { fingerprint }));
    const r = buildReport({ d: "/r/ultraqa.a", state: { repo: "/p", gates: ["tests"], files: before, finished: { end, line: "x" } }, evidence, rows: [], files, saidNone, outside: [], max: MAX_CYCLES,
      notes: Object.fromEntries(["criteria", "boundary", "diagnosis", "fixes", "harness", "risks", "decide", "reported"].map((k) => [k, []])), st: statusOf({ evidence, rows: [], gates: ["tests"], fingerprint: FP }) });
    return [/^- 고침: (.*)$/m.exec(r.short("끝"))[1], r.missing.includes("fixes"), r.blank.includes("fixes")];
  };
  const mine = { "a.mjs": { hash: "1", untracked: false } };
  assert.deepEqual(said({}), ["없음", false, false]);
  assert.deepEqual(said({ prints: ["other", FP] }), ["기록 없음", true, true], "an experiment undone");
  assert.deepEqual(said({ prints: ["other", FP], saidNone: ["fixes"] }), ["없음", false, false]);
  assert.deepEqual(said({ before: mine, saidNone: ["fixes"] }), ["기록 없음", true, false], "a change of the user's is gone");
  assert.deepEqual(said({ files: mine, saidNone: ["fixes"] }), ["기록 없음", true, false], "a file changed");
  const r = (end, saidNone) => buildReport({ d: "/r/x", state: { repo: "/p", gates: [], files: {}, finished: { end, line: "x" } }, evidence: [], rows: [], files: {}, notes: { criteria: [], boundary: [], diagnosis: [], fixes: [], harness: [], risks: [], decide: [], reported: [] }, saidNone, outside: [], max: MAX_CYCLES, st: statusOf({ evidence: [], rows: [], gates: [], fingerprint: FP }) });
  assert.match(r("blocked", ["decide"]).short("끝"), /\n- 사용자가 정할 것: 기록 없음\n/, "an end that is not COMPLETE leaves something to do");
});

test("one failure is counted once, however many run ids and cycles recorded it; another command or another failure of the same is its own", () => {
  const run = (id, iter, verdict, seq, cmd, sign) => obs(id, iter, verdict, seq, { cmd, exit: verdict === "pass" ? 0 : 1, signature: sign ? `${id}:${sign}` : null });
  const npm = (id, iter, seq, sign = "aa") => run(id, iter, "fail", seq, "npm test", sign);
  const found = (evidence, rows = []) => {
    const st = statusOf({ evidence, rows, gates: ["tests"], fingerprint: FP });
    const notes = { criteria: [], boundary: [], diagnosis: [], harness: [], fixes: [], risks: [], decide: [], reported: [] };
    const made = buildReport({ d: "/r/ultraqa.a", state: { repo: "/p", gates: ["tests"] }, evidence, rows, st, files: null, notes, outside: [], max: MAX_CYCLES });
    return [made.short("끝").split("\n").find((l) => l.startsWith("- 찾은 실패")), sectionOf(made.full, "찾은 실패").split("\n").slice(0, -1)];
  };
  const same = [npm("tests", 1, 1), npm("scenario-5", 1, 2), npm("scenario-6", 1, 3), npm("tests", 2, 4), run("tests", 3, "pass", 5, "npm test")];
  assert.deepEqual(found(same, [{ id: "ADV-5", class: "flaky-test", status: "fail", evidenceRef: 3 }]), ["- 찾은 실패: 1건(`npm test`)",
    ["- `npm test`(tests, scenario-5, scenario-6): 순환 1 [기록 1, 2, 3] fail(종료 1), 순환 2 [기록 4] fail(종료 1). 마지막 실행 [기록 5] pass"]]);
  assert.equal(found([...same, npm("tests", 4, 6, "bb")])[0], "- 찾은 실패: 2건(`npm test` 2건)", "the command failed anew, another way");
  const harness = [run("scenario-1", 1, "fail", 7, "node h1.mjs", "aa"), run("scenario-2", 1, "fail", 8, "node h2.mjs", "aa")];
  assert.equal(found([...same, ...harness], [{ id: "ADV-1", class: "normal", status: "fail", evidenceRef: 7 }])[0], "- 찾은 실패: 3건(`npm test`, ADV-1, `node h2.mjs`)", "a scenario by its row");
  // A harness that asked the runner for a time limit in the same folder, and a row whose harness was put right on the same tree.
  const probe = obs("hung-probe", 1, "timeout", 9, { cmd: "sleep 30", timeout: 2, signature: "hung-probe:cc" });
  const wrong = run("scenario-4", 2, "fail", 10, "node h4.mjs", "dd"), right = run("scenario-4", 2, "pass", 11, "node h4.mjs");
  const rows = [{ id: "REP-1", class: "repeated-interruption", status: "pass", evidenceRef: 11 }];
  let [line, full] = found([...same, probe, wrong, right], rows);
  assert.equal(line, "- 찾은 실패: 1건(`npm test`). 저장소를 고치지 않고 통과로 바뀐 것(하네스를 고쳤거나 흔들림) 1건(REP-1)은 세지 않음");
  assert.match(full.join("\n"), /\n- 세지 않음, 저장소를 고치지 않고[^\n]*: REP-1\(scenario-4\)[^\n]*\n- 하네스 잔해: 기록 없음\n- 세지 않음, 목표 게이트도 시나리오도 아닌 기록: `sleep 30`[^\n]*hung-probe/);
  [line] = found([...same, { ...wrong, fingerprint: "before the fix" }, right], rows);
  assert.equal(line, "- 찾은 실패: 2건(`npm test`, REP-1)", "it passed after the repo changed: a failure of the product");
  assert.equal(found([npm("tests", 1, 1), npm("scenario-5", 1, 2), run("scenario-5", 1, "pass", 3, "npm test")])[0], "- 찾은 실패: 1건(`npm test`)", "a gate's own command has no harness");
});

test("SKILL.md: the diagnosis is waited for in the call itself, and no wakeup is set that would ring after the report", () => {
  const skill = readFileSync(new URL("../SKILL.md", import.meta.url), "utf8");
  const step = skill.split("\n").find((l) => /^\s*5\. 진단: /.test(l));
  assert.match(step, /`run_in_background: false`[^]*답을 받은 뒤에만 고친다/);
  assert.match(step, /백그라운드로 떴으면 끝났다는 알림을 받아 이어 간다/);
  assert.match(skill, /`ScheduleWakeup`[^\n]*걸지 않는다/);
});

test("resume only for the same repo, HEAD and work tree of an unfinished run; a changed tree starts anew", { skip: !HAS_GIT && "no git" }, (t) => {
  const w = world(t);
  assert.equal(call(w, RUN, ["init", "--repo", w.repo, "--gates", "tests", "--resume"]).json.stop, "no-resume", "nothing to resume");
  const d = call(w, RUN, ["init", "--repo", w.repo, "--gates", "tests"]).json.dir;
  call(w, GATE, ["run", "--dir", d, "--id", "tests", "--cmd", nodeCmd("-e", "process.exit(1)"), "--timeout", "30", "--iter", "1", "--cwd", w.repo]);
  let r = call(w, RUN, ["init", "--repo", w.repo, "--gates", "tests", "--resume"]);
  assert.deepEqual([r.code, r.json.dir, r.json.resumed, r.json.nextCycle], [0, d, true, 2]);
  writeFileSync(join(w.repo, "edit.txt"), "changed\n");
  r = call(w, RUN, ["init", "--repo", w.repo, "--gates", "tests", "--resume"]);
  assert.deepEqual([r.code, r.json.stop], [3, "no-resume"]);
  rmSync(join(w.repo, "edit.txt"));
  const other = join(w.dir, "other");
  mkdirSync(other);
  spawnSync("git", ["-C", other, "init", "-q"], { env: w.env });
  assert.equal(call(w, RUN, ["init", "--repo", other, "--gates", "tests", "--resume"]).json.stop, "no-resume", "another repo");
  call(w, RUN, ["finish", "--dir", d, "--end", "error", "--why", "test"]);
  assert.equal(call(w, RUN, ["init", "--repo", w.repo, "--gates", "tests", "--resume"]).json.stop, "no-resume", "a finished run");
});

test("the program at the fifth cycle: status names the reruns, finish refuses max-cycles, resume keeps the number, and the reruns end in COMPLETE", { skip: !HAS_GIT && "no git" }, (t) => {
  const w = world(t);
  const d = call(w, RUN, ["init", "--repo", w.repo, "--gates", "lint"]).json.dir;
  const gate = (iter, code) => call(w, GATE, ["run", "--dir", d, "--id", "lint", "--cmd", nodeCmd("-e", `process.exit(${code})`), "--timeout", "30", "--iter", String(iter), "--cwd", w.repo]);
  gate(4, 1);
  gate(5, 0);
  writeFileSync(join(d, "matrix.md"), CLASSES.map(([c]) => JSON.stringify({ id: `X-${c}`, class: c, status: "excluded", excludeReason: "읽는 상태 파일이 없음" })).join("\n") + "\n");
  let r = call(w, RUN, ["status", "--dir", d]);
  assert.deepEqual([r.code, r.json.next, r.json.rerun[0].need, r.json.rerun[0].timeout], [1, null, 2, 30]);
  r = call(w, RUN, ["finish", "--dir", d, "--end", "max-cycles"]);
  assert.deepEqual([r.code, r.json.ok, /--iter 5/.test(r.json.todo)], [1, false, true]);
  assert.equal(call(w, RUN, ["init", "--repo", w.repo, "--gates", "lint", "--resume"]).json.nextCycle, 5);
  gate(5, 0);
  gate(5, 0);
  assert.equal(call(w, RUN, ["finish", "--dir", d, "--end", "complete"]).json.line, "ULTRAQA COMPLETE: Goal met after 5 cycles");
});

test("cleanup removes the run folder only and reports a cleanup path outside it", { skip: !HAS_GIT && "no git" }, (t) => {
  const w = world(t);
  const d = call(w, RUN, ["init", "--repo", w.repo, "--gates", "tests"]).json.dir;
  const outside = join(w.dir, "harness-left");
  mkdirSync(outside);
  call(w, RUN, ["row", "--dir", d], JSON.stringify({ id: "H1", class: "dirty-worktree", status: "fail", cleanup: outside }));
  const r = call(w, RUN, ["cleanup", "--dir", d]);
  assert.deepEqual([r.code, r.json.outside], [0, [outside]]);
  assert.ok(existsSync(outside) && !existsSync(d));
  assert.equal(call(w, RUN, ["init", "--repo", w.repo]).code, 2, "--gates is required");
  assert.equal(call(w, RUN, ["status", "--dir", outside]).json.stop, "not-a-run-folder");
  assert.equal(readFileSync(RUN, "utf8").includes("oh-my-claudecode"), false, "no OMC call");
});
