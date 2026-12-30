// Tests for chain-ledger.mjs. Run from the repo root: node --test skills/ultra-chain/references/chain-ledger.test.mjs
import { test, after } from "node:test";
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SKILL_FLAGS, EARLY_ITEM, EXPECTED_ITEM, JUDGE_BY, MOCK_ITEM, RUN_FOLDERS, STAGE_IDS, UsageError, appendEvent, boxesToTests, checkEvent, decodeText, expectedChecklist, gateToTest, handoffLine, initRun, ledgerChecklist, main, markUnverified, nowAgain, observedOf, orderLine, progressLine, readEvents, readRun, runId, runPath, slashed, summarize } from "./chain-ledger.mjs";
import { REPORT_FILE, seatDiffs, seatsOf } from "./chain-declare.mjs";
import { makeRunFolder } from "../../ralph-qa/references/run-folder.mjs";
import { reportLines } from "../../ralph-qa/references/seat-verdicts.mjs";

const tmp = mkdtempSync(join(tmpdir(), "chain-ledger-test-"));
after(() => rmSync(tmp, { recursive: true, force: true }));
let seq = 0;
const fresh = (name) => {
  const d = join(tmp, `${name}-${++seq}`);
  mkdirSync(d, { recursive: true });
  return d;
};
const hasGit = spawnSync("git", ["--version"]).status === 0;
const gitIn = (cwd, args) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@localhost", "-c", "init.defaultBranch=main", ...args], { cwd, encoding: "utf8" });
const repo = (name) => {
  const d = fresh(name);
  gitIn(d, ["init", "-q"]);
  writeFileSync(join(d, "a.txt"), "a\n");
  gitIn(d, ["add", "a.txt"]);
  gitIn(d, ["commit", "-q", "-m", "first"]);
  return d;
};
const at = (iso) => new Date(iso);
const sink = () => ({ text: "", write(s) { this.text += s; } });
/** What a command of the ledger printed; one that failed shows its own words. */
const ran = (...args) => {
  const [out, err] = [sink(), sink()];
  const code = main(args, out, err);
  assert.equal(code, 0, err.text);
  return JSON.parse(out.text);
};

test("runPath keeps plain relative paths and refuses anything that leaves the run folder", () => {
  assert.equal(runPath("mock/home.png"), "mock/home.png");
  assert.equal(runPath("mock\\home.png"), "mock/home.png");
  assert.equal(runPath("./a/./b.md"), "a/b.md");
  for (const bad of ["/etc/passwd", "C:\\x.png", "c:x", "http://x/y", "javascript:alert(1)", "../x", "a/../b", "", "a//b", "a/", "a\u0000b", 5, null]) {
    assert.equal(runPath(bad), null, String(bad));
  }
  assert.equal(runPath("x".repeat(301)), null);
});

test("checkEvent accepts a full event and normalizes it", () => {
  const e = checkEvent({
    stage: "qa", status: "note", round: 2, summary: "ok\u0007 done",
    artifacts: [{ label: "plan", path: "plan\\03-plan.md" }],
    tests: [{ where: "box:mac", os: "darwin", status: "pass", tests: 5, pass: 5, fail: 0, skipped: 0, log: "boxes/r2/mac.log" }],
    visual: [{ name: "home", mock: "mock/home.png", actual: "visual/home.png", score: 92.5, verdict: "pass", intended: false }],
    checklist: [{ item: "문구 톤 확인", why: "취향" }],
    verdict: { by: "ralph-qa", result: "ITERATE", seats: [{ id: "backbone#1", lens: "critic", verdict: "APPROVE" }], blockers: ["x"] },
  });
  assert.equal(e.summary, "ok done");
  assert.equal(e.artifacts[0].path, "plan/03-plan.md");
  assert.equal(e.verdict.blockers[0], "x");
  assert.equal(e.visual[0].score, 92.5);
});

test("checkEvent refuses unknown keys, bad values and endings without a reason", () => {
  const bad = [
    { stage: "qa", status: "done", extra: 1 },
    { stage: "nope", status: "done" },
    { stage: "qa", status: "finished" },
    { stage: "qa" },
    { stage: "qa", status: "skipped" },
    { stage: "qa", status: "stopped", reason: "" },
    { stage: "qa", status: "note", round: 0 },
    { stage: "qa", status: "note", artifacts: [{ path: "../x" }] },
    { stage: "qa", status: "note", artifacts: [{ path: "a.md", size: 1 }] },
    { stage: "qa", status: "note", tests: [{ where: "x", status: "ok" }] },
    { stage: "qa", status: "note", visual: [{ name: "x", score: 101 }] },
    { stage: "qa", status: "note", verdict: { by: "x", result: "MAYBE" } },
    { stage: "qa", status: "note", verdict: { by: "x", result: "APPROVE", blockers: "one" } },
    { stage: "qa", status: "note", verdict: { by: "x", result: "APPROVE", seats: [{ id: "s", verdict: "OK" }] } },
    { stage: "qa", status: "note", summary: "x".repeat(4001) },
    [], null, "event",
  ];
  for (const raw of bad) assert.throws(() => checkEvent(raw), UsageError, JSON.stringify(raw));
  assert.equal(checkEvent({ stage: "plan", status: "skipped", reason: "이미 있음" }).reason, "이미 있음");
});

test("runId is date, time and a random part", () => {
  assert.equal(runId(new Date(2026, 9, 13, 7, 5), "ab12"), "261013-0705-ab12");
});

test("initRun outside git makes the folder with run.json and an empty ledger", () => {
  const cwd = fresh("nogit");
  const r = initRun({ base: "runs", cwd, runtime: "codex", now: at("2026-10-13T00:00:00Z"), rand: "0001" });
  const meta = JSON.parse(readFileSync(join(r.dir, "run.json"), "utf8"));
  assert.equal(meta.schema, 1);
  assert.equal(meta.runtime, "codex");
  assert.equal(readFileSync(join(r.dir, "events.jsonl"), "utf8"), "");
  for (const f of RUN_FOLDERS) assert.ok(existsSync(join(r.dir, f)), f);
  assert.equal(r.excluded, false);
  assert.throws(() => initRun({ base: "runs", cwd, now: at("2026-10-13T00:00:00Z"), rand: "0001" }), /이미 있는/);
  assert.throws(() => initRun({ cwd }), UsageError);
  assert.throws(() => initRun({ base: "x", cwd, runtime: "gemini" }), UsageError);
});

test("initRun in a repo records the commit and adds an unignored base to .git/info/exclude once", { skip: !hasGit }, () => {
  const cwd = repo("repo");
  const head = gitIn(cwd, ["rev-parse", "HEAD"]).stdout.trim();
  const r = initRun({ base: ".chain/runs", cwd, exclude: true, rand: "aaaa" });
  const meta = JSON.parse(readFileSync(join(r.dir, "run.json"), "utf8"));
  assert.equal(meta.baseCommit, head);
  assert.equal(meta.branch, "main");
  assert.equal(r.ignored, false);
  assert.equal(r.excluded, true);
  const exclude = readFileSync(join(cwd, ".git", "info", "exclude"), "utf8");
  assert.match(exclude, /^\/\.chain\/runs\/$/m);
  const again = initRun({ base: ".chain/runs", cwd, exclude: true, rand: "bbbb" });
  assert.equal(again.ignored, true);
  assert.equal(readFileSync(join(cwd, ".git", "info", "exclude"), "utf8").split("/.chain/runs/").length, 2);
  assert.equal(gitIn(cwd, ["status", "--porcelain"]).stdout, "");
});

test("initRun leaves an already ignored base alone", { skip: !hasGit }, () => {
  const cwd = repo("ignored");
  writeFileSync(join(cwd, ".gitignore"), ".omc/\n");
  const r = initRun({ base: ".omc/ultra-chain", cwd, exclude: true, rand: "cccc" });
  assert.equal(r.ignored, true);
  assert.equal(r.excluded, false);
  const ex = join(cwd, ".git", "info", "exclude");
  assert.ok(!existsSync(ex) || !readFileSync(ex, "utf8").includes("ultra-chain"));
});

test("appendEvent stamps the time; readEvents reports a cut-off line and keeps the rest", () => {
  const { dir } = initRun({ base: "runs", cwd: fresh("append"), rand: "dddd" });
  const e = appendEvent(dir, { stage: "preflight", status: "started" }, at("2026-10-13T01:00:00Z"));
  assert.equal(e.t, "2026-10-13T01:00:00.000Z");
  writeFileSync(join(dir, "events.jsonl"), `${readFileSync(join(dir, "events.jsonl"), "utf8")}{"t":"x","stage":\n`);
  appendEvent(dir, { stage: "preflight", status: "note", summary: "보고서" }, at("2026-10-13T01:10:00Z"));
  const { events, bad } = readEvents(dir);
  assert.equal(events.length, 2);
  assert.deepEqual(bad, [2]);
  assert.throws(() => appendEvent(fresh("notrun"), { stage: "qa", status: "done" }), /run\.json/);
});

test("summarize follows the chain: pending, running, skipped, re-entered, stopped and done", () => {
  const ev = (stage, status, t, extra = {}) => ({ t: `2026-10-13T0${t}:00:00.000Z`, stage, status, ...extra });
  assert.equal(summarize([]).current, "preflight");
  const run1 = [ev("preflight", "started", 1), ev("preflight", "done", 2), ev("research", "started", 2)];
  const s1 = summarize(run1);
  assert.equal(s1.overall, "running");
  assert.equal(s1.current, "research");
  assert.equal(s1.stages[0].ms, 3600000);
  const skipped = [...run1, ev("research", "done", 3), ev("interview", "skipped", 3, { reason: "명세 있음" })];
  assert.equal(summarize(skipped).current, "plan");
  const loop = [...skipped, ev("plan", "done", 4), ev("plan", "note", 4, { round: 1, summary: "1회차" }), ev("plan", "started", 5)];
  const s3 = summarize(loop);
  assert.equal(s3.current, "plan");
  assert.equal(s3.stages[3].rounds, 1);
  assert.equal(s3.stages[3].end, null);
  const halted = summarize([...loop, ev("plan", "stopped", 6, { reason: "합의 실패" })]);
  assert.equal(halted.overall, "stopped");
  assert.equal(halted.current, "plan", "a stopped run resumes at the stage that stopped");
  const all = STAGE_IDS.flatMap((id) => [ev(id, "started", 1), ev(id, "done", 2, { summary: `${id} 끝` })]);
  const s4 = summarize(all);
  assert.equal(s4.overall, "done");
  assert.equal(s4.current, null);
  assert.equal(s4.stages[9].summary, "share 끝");
});

test("boxesToTests maps every boxes.mjs outcome to pass, fail or unverified", () => {
  const dir = fresh("boxes");
  const report = { boxes: [
    { name: "mac", os: "darwin", reachable: true, exit: 0, summary: { tests: 3, pass: 3, fail: 0, skipped: 0 }, cleaned: true, log: join(dir, "boxes", "mac.log") },
    { name: "win", os: "win32", reachable: true, exit: 1, summary: { tests: 3, pass: 2, fail: 1, skipped: 0, failures: ["t1"] }, cleaned: false, log: join(tmp, "elsewhere.log") },
    { name: "rocky", os: "linux", reachable: false, error: "Connection timed out" },
    { name: "a", os: "linux", reachable: true, exit: 127 },
    { name: "b", os: "win32", reachable: true, exit: 9009 },
    { name: "c", os: "linux", reachable: true, exit: 97 },
    { name: "d", os: "linux", reachable: true, exit: 0, noTests: true },
    { name: "e", os: "linux", reachable: true, exit: null, timedOut: true },
    { name: "f", os: "beos", reachable: true, exit: 0, stopped: true },
  ] };
  const t = boxesToTests(report, dir);
  assert.deepEqual(t.map((x) => x.status), ["pass", "fail", "unverified", "unverified", "unverified", "unverified", "unverified", "fail", "unverified"]);
  assert.equal(t[0].log, "boxes/mac.log");
  assert.equal(t[1].log, undefined);
  assert.match(t[1].note, /박스 정리 실패; t1/);
  assert.match(t[2].note, /Connection timed out/);
  assert.equal(t[8].os, "other");
  for (const x of t) assert.doesNotThrow(() => checkEvent({ stage: "qa", status: "note", tests: [x] }));
  assert.throws(() => boxesToTests({}, dir), UsageError);
});

test("command line: init, event with a file, boxes, show and the exit codes", () => {
  const cwd = repo("cli");
  const out = sink();
  const prev = process.cwd();
  process.chdir(cwd);
  try {
    assert.equal(main(["init", "--base", "runs", "--runtime=claude"], out, sink()), 0);
  } finally {
    process.chdir(prev);
  }
  const { dir } = JSON.parse(out.text);
  const file = join(dir, ".event.json");
  writeFileSync(file, JSON.stringify({ summary: "계획 합의", verdict: { by: "ralph-qa", result: "APPROVE" } }));
  assert.equal(main(["event", dir, "--stage", "plan", "--status", "note", "--file", file], sink(), sink()), 0);
  writeFileSync(file, JSON.stringify({ stage: "plan", status: "done" }));
  const err = sink();
  assert.equal(main(["event", dir, "--stage", "mock", "--status", "done", "--file", file], sink(), err), 2);
  assert.match(err.text, /--stage 와 --file/);
  writeFileSync(file, JSON.stringify({ boxes: [{ name: "mac", os: "darwin", reachable: true, exit: 0, summary: { tests: 1, pass: 1, fail: 0, skipped: 0 } }] }));
  assert.equal(main(["boxes", dir, "--file", file, "--round", "1"], sink(), sink()), 0);
  const show = sink();
  assert.equal(main(["show", dir], show, sink()), 0);
  const s = JSON.parse(show.text);
  assert.equal(s.stages.find((x) => x.id === "plan").lastVerdict.result, "APPROVE");
  assert.equal(s.stages.find((x) => x.id === "qa").rounds, 1);
  assert.equal(main(["show", cwd], sink(), sink()), 1);
  assert.equal(main(["event", dir, "--bogus"], sink(), sink()), 2);
  assert.equal(main(["nope"], sink(), sink()), 2);
  assert.equal(main(["event", dir, "--stage"], sink(), sink()), 2);
});

test("initRun reports a .git/info/exclude it cannot write instead of failing", { skip: !hasGit }, () => {
  const cwd = repo("readonly");
  const exclude = join(cwd, ".git", "info", "exclude");
  rmSync(exclude, { force: true });
  mkdirSync(exclude, { recursive: true });
  const r = initRun({ base: ".chain/runs", cwd, exclude: true, rand: "eeee" });
  assert.ok(existsSync(join(r.dir, "run.json")));
  assert.equal(r.excluded, false);
  assert.ok(r.excludeError, JSON.stringify(r));
});

test("show keeps what a resumed run needs: the last verdict, its blockers and the highest round", () => {
  const ev = (status, extra) => ({ t: "2026-10-13T01:00:00.000Z", stage: "qa", status, ...extra });
  const s = summarize([ev("started", {}), ev("note", { round: 1, verdict: { by: "ralph-qa", result: "ITERATE", blockers: ["AC-3 미충족"] } }),
    ev("note", { round: 2, tests: [] })]);
  const qa = s.stages.find((x) => x.id === "qa");
  assert.equal(qa.maxRound, 2);
  assert.deepEqual(qa.lastVerdict, { round: 1, by: "ralph-qa", result: "ITERATE", blockers: ["AC-3 미충족"] });
  assert.equal(s.stages.find((x) => x.id === "plan").lastVerdict, null);
  assert.equal(checkEvent({ stage: "visual", status: "note", visual: [{ name: "home", verdict: "unverified", note: "Playwright 없음" }] }).visual[0].verdict, "unverified");
});

test("an unreachable box is not also reported as a failed cleanup", () => {
  const [t] = boxesToTests({ boxes: [{ name: "windows", os: "win32", reachable: false, error: "timeout", cleaned: false }] }, fresh("box2"));
  assert.equal(t.status, "unverified");
  assert.doesNotMatch(t.note, /정리 실패/);
});

test("JSON written as UTF-16 (Windows PowerShell 5.1 redirect) or with a BOM is read", () => {
  const json = JSON.stringify({ boxes: [{ name: "mac", os: "darwin", reachable: true, exit: 0, summary: { tests: 1, pass: 1, fail: 0, skipped: 0 } }] });
  assert.equal(decodeText(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(json, "utf16le")])), json);
  assert.equal(decodeText(Buffer.from(`\ufeff${json}`, "utf8")), json);
  const { dir } = initRun({ base: "runs", cwd: fresh("bom"), rand: "ffff" });
  const file = join(dir, "boxes", "r1.json");
  writeFileSync(file, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(json, "utf16le")]));
  assert.equal(main(["boxes", dir, "--file", file, "--round", "1"], sink(), sink()), 0);
  assert.equal(readEvents(dir).events[0].tests[0].status, "pass");
});

test("--unverified records named boxes as unverified with the reason; unknown names and a missing reason are refused", () => {
  const tests = [{ where: "box:mac", os: "darwin", status: "pass" }, { where: "box:win", os: "win32", status: "pass", note: "x" }];
  const out = markUnverified(tests, "win", "시험 수를 셀 수 없고 로그에 실행 흔적 없음");
  assert.deepEqual(out.map((t) => t.status), ["pass", "unverified"]);
  assert.match(out[1].note, /^시험 수를 셀 수 없고 로그에 실행 흔적 없음; x$/);
  assert.equal(markUnverified(tests, undefined, undefined), tests);
  assert.throws(() => markUnverified(tests, "win", ""), UsageError);
  assert.throws(() => markUnverified(tests, "linux", "y"), /보고서에 없는 박스: linux/);
  const { dir } = initRun({ base: "runs", cwd: fresh("unv"), rand: "abab" });
  const file = join(dir, "boxes", "r1.json");
  writeFileSync(file, JSON.stringify({ boxes: [{ name: "win", os: "win32", reachable: true, exit: 0 }] }));
  assert.equal(main(["boxes", dir, "--file", file, "--round", "1", "--unverified", "win", "--why", "jest 출력이라 시험 수 없음"], sink(), sink()), 0);
  assert.equal(readEvents(dir).events[0].tests[0].status, "unverified");
});

test("show re-makes the stage folders a run folder lacks, so a resumed run can write into them", () => {
  const { dir } = initRun({ base: "runs", cwd: fresh("resume"), rand: "cdcd" });
  rmSync(join(dir, "actual"), { recursive: true });
  assert.equal(main(["show", dir], sink(), sink()), 0);
  for (const f of RUN_FOLDERS) assert.ok(existsSync(join(dir, f)), f);
});

test("resuming an earlier stage after a stop runs again; an earlier stop alone does not hold the run", () => {
  const ev = (stage, status, h, extra = {}) => ({ t: `2026-10-13T${String(h).padStart(2, "0")}:00:00.000Z`, stage, status, ...extra });
  const done = (ids, h) => ids.flatMap((id) => [ev(id, "started", h), ev(id, "done", h)]);
  const upToQa = done(["preflight", "research", "interview", "plan", "mock", "build"], 1);
  const qaStopped = [...upToQa, ev("qa", "started", 2), ev("qa", "stopped", 3, { reason: "한도 소진" })];
  assert.equal(summarize(qaStopped).current, "qa");
  const rebuild = summarize([...qaStopped, ev("build", "started", 4)]);
  assert.equal(rebuild.overall, "running");
  assert.equal(rebuild.current, "build");
  const planStopped = [...done(["preflight", "research", "interview"], 1), ev("plan", "started", 2), ev("plan", "stopped", 2, { reason: "무합의" })];
  const later = [...planStopped, ...done(["mock", "build"], 3), ev("qa", "started", 4), ev("qa", "failed", 4, { reason: "x" })];
  assert.deepEqual([summarize(later).overall, summarize(later).current], ["failed", "qa"]);
  const finished = summarize([...later, ev("qa", "done", 5), ...done(["visual", "trace", "share"], 6)]);
  assert.deepEqual([finished.overall, finished.current], ["running", "plan"], "the plan that never finished is still owed");
});

test("the exclude line is written through a linked path, and a base outside the repo is reported", { skip: !hasGit }, (t) => {
  const real = repo("linked");
  const link = join(tmp, `link-${++seq}`);
  try {
    symlinkSync(real, link, "dir");
  } catch {
    t.skip("symlinks not allowed here");
    return;
  }
  const r = initRun({ base: ".chain/runs", cwd: link, exclude: true, rand: "1111" });
  assert.equal(r.excluded, true, JSON.stringify(r));
  assert.match(readFileSync(join(realpathSync(real), ".git", "info", "exclude"), "utf8"), /^\/\.chain\/runs\/$/m);
  const outside = initRun({ base: join(tmp, `outside-${++seq}`), cwd: real, exclude: true, rand: "2222" });
  assert.equal(outside.excluded, false);
  assert.match(outside.excludeError, /저장소 밖/);
  assert.throws(() => initRun({ base: "runs\nfoo", cwd: real }), UsageError);
});

test("box results follow the TAP count: failures fail, all-skipped is unverified, a stopped box says so", () => {
  const dir = fresh("tap");
  const [failed, skipped, stopped] = boxesToTests({ boxes: [
    { name: "a", os: "linux", reachable: true, exit: 0, summary: { tests: 3, pass: 2, fail: 1, skipped: 0 } },
    { name: "b", os: "win32", reachable: true, exit: 0, summary: { tests: 2, pass: 0, fail: 0, skipped: 2 } },
    { name: "c", os: "darwin", reachable: false, stopped: true, cleaned: false },
  ] }, dir);
  assert.deepEqual([failed.status, skipped.status, stopped.status], ["fail", "unverified", "unverified"]);
  assert.match(failed.note, /시험 실패 1건/);
  assert.match(skipped.note, /모두 건너뜀/);
  assert.match(stopped.note, /^중단됨; 박스 정리 실패/);
});

test("a cut-off last line loses only itself; unknown keys named like Object members are refused; a bad --file exits 1", () => {
  const { dir } = initRun({ base: "runs", cwd: fresh("cut"), rand: "3333" });
  writeFileSync(join(dir, "events.jsonl"), '{"t":"2026-10-13T00:00:00.000Z","stage":"plan","sta');
  appendEvent(dir, { stage: "research", status: "note", summary: "살아남음" });
  const { events, bad } = readEvents(dir);
  assert.deepEqual([events.length, events[0].summary, bad], [1, "살아남음", [1]]);
  for (const raw of ['{"stage":"qa","status":"note","constructor":1}', '{"stage":"qa","status":"note","__proto__":{"x":1}}']) {
    assert.throws(() => checkEvent(JSON.parse(raw)), UsageError, raw);
  }
  assert.equal(main(["boxes", dir, "--file", join(dir, "nope.json")], sink(), sink()), 1);
  const file = join(dir, "boxes", "r9.json");
  writeFileSync(file, JSON.stringify({ untracked: 2, boxes: [{ name: "m", os: "darwin", reachable: true, exit: 0 }] }));
  const out = sink();
  assert.equal(main(["boxes", dir, "--file", file, "--round", "9"], out, sink()), 0);
  assert.match(JSON.parse(out.text).summary, /보내지 않은 새 파일 2개/);
  assert.equal(JSON.parse(out.text).progress, "[ultra-chain] 6/9 OS 시험과 합의 검증: 기록 9회차");
});

test("a record command hands back the progress line to say and to add to the resume memo", () => {
  assert.equal(progressLine({ stage: "preflight", status: "started" }), "[ultra-chain] 0/9 사전 점검: 시작");
  assert.equal(progressLine({ stage: "plan", status: "note", round: 2, verdict: { by: "ralph-qa", result: "ITERATE" } }), "[ultra-chain] 3/9 합의 계획: ralph-qa ITERATE 2회차");
  assert.equal(progressLine({ stage: "share", status: "done" }), "[ultra-chain] 9/9 결과 공유: 끝");
  const { dir } = initRun({ base: "runs", cwd: fresh("progress"), rand: "pppp" });
  const out = { text: "", write(s) { this.text += s; } };
  assert.equal(main(["event", dir, "--stage", "preflight", "--status", "started"], out, { write() {} }), 0);
  assert.equal(JSON.parse(out.text).progress, "[ultra-chain] 0/9 사전 점검: 시작");
  assert.ok(!readFileSync(join(dir, "events.jsonl"), "utf8").includes("progress"), "the ledger keeps no copy of it");
});

test("the progress line stays one line and names the stage it cannot place, and a failed verdict keeps its word", () => {
  assert.equal(progressLine({ stage: "nope", status: "done" }), "[ultra-chain] ?/9 nope: 끝");
  assert.equal(progressLine({ stage: "qa", status: "failed", verdict: { by: "ralph\nqa", result: "REJECT" } }), "[ultra-chain] 6/9 OS 시험과 합의 검증: 실패, ralph qa REJECT");
});

// S15: ultra-chain's local gates run through ralph-qa's gate-evidence.mjs; the ledger reads its records.
const sha = (s) => createHash("sha256").update(s).digest("hex");
function evidenceFixture(name) {
  const g = fresh(name);
  const out = (file, text) => (writeFileSync(join(g, file), text), { output: join(g, file), outputSha256: sha(text) });
  const base = { kind: "observed", id: "lint", iter: 0, cmd: "npm run lint", verdict: "fail", exit: 1, signature: "lint:aaaa", ...out("gate-lint-0-1.md", "x\n") };
  const lint = { kind: "observed", id: "lint", iter: 2, cmd: "npm run lint", cwd: "/repo", verdict: "fail", why: "종료 1", exit: 1, signature: "lint:aaaa", fingerprint: "f1", ...out("gate-lint-2-2.md", "error: no-unused\n") };
  const testsOld = { kind: "observed", id: "tests", iter: 2, cmd: "npm test", verdict: "fail", exit: 1, signature: "tests:bbbb", ...out("gate-tests-2-3.md", "not ok 1\n") };
  const tests = { kind: "observed", id: "tests", iter: 2, cmd: "npm test", cwd: "/repo", verdict: "pass", why: null, exit: 0, signature: null, fingerprint: "f1", ...out("gate-tests-2-4.md", "ok 1 ```x```\n") };
  const typecheck = { kind: "observed", id: "typecheck", iter: 2, cmd: "tsc", verdict: "misleading", why: "node:test 건너뜀", exit: 0, ...out("gate-typecheck-2-5.md", "ℹ skipped 1\n") };
  const build = { kind: "observed", id: "build", iter: 2, cmd: "npm run build", verdict: "pass", exit: 0, ...out("gate-build-2-6.md", "built\n") };
  writeFileSync(join(g, "gate-build-2-6.md"), "changed after the run\n");
  const said = { kind: "reported", id: "scenario-1", iter: 2, exit: 0, text: "모델이 통과라고 함" };
  const lines = [base, lint, testsOld, tests, typecheck, build, said].map((r) => JSON.stringify(r));
  writeFileSync(join(g, "evidence.md"), `${lines.join("\n")}\nnot json\n`);
  return g;
}

test("gates: observed records of the round become tests with their verdict; reported lines never do", () => {
  const g = evidenceFixture("gates");
  const { dir } = initRun({ base: "runs", cwd: fresh("gates-run"), rand: "gggg" });
  const out = sink();
  assert.equal(main(["gates", dir, "--file", join(g, "evidence.md"), "--round", "2"], out, sink()), 0);
  const e = JSON.parse(out.text);
  const by = Object.fromEntries(e.tests.map((t) => [t.where, t]));
  assert.deepEqual(Object.keys(by).sort(), ["local:build", "local:lint", "local:tests", "local:typecheck"], "the reported scenario-1 line is not a test");
  assert.equal(by["local:tests"].status, "pass", "the last record of a gate in the round wins");
  assert.equal(by["local:lint"].status, "fail");
  assert.match(by["local:lint"].note, /기준선과 같은 실패/);
  assert.equal(by["local:typecheck"].status, "unverified", "misleading output is not a pass");
  assert.equal(by["local:build"].status, "unverified");
  assert.match(by["local:build"].note, /sha256 이 기록과 다름/);
  assert.ok(e.tests.every((t) => t.log === "qa/local-r2.md"));
  assert.match(e.summary, /받지 않은 reported 1건/);
  assert.equal(e.progress, "[ultra-chain] 6/9 OS 시험과 합의 검증: 기록 2회차");
  const view = readFileSync(join(dir, "qa", "local-r2.md"), "utf8");
  assert.match(view, /error: no-unused/);
  assert.match(view, /````\nok 1 ```x```\n````/, "a fence longer than the output's own backticks");
  assert.equal(readEvents(dir).events.at(-1).artifacts[0].path, "qa/local-r2.md");
});

test("gates: a round with only reported lines, a missing file or a bad round is refused", () => {
  const g = evidenceFixture("gates-bad");
  const { dir } = initRun({ base: "runs", cwd: fresh("gates-bad-run"), rand: "hhhh" });
  const err = sink();
  writeFileSync(join(g, "only-said.md"), `${JSON.stringify({ kind: "reported", id: "tests", iter: 3, exit: 0 })}\n`);
  assert.equal(main(["gates", dir, "--file", join(g, "only-said.md"), "--round", "3"], sink(), err), 2);
  assert.match(err.text, /observed 기록이 없습니다\(reported 1건은 받지 않음\)/);
  assert.equal(main(["gates", dir, "--file", join(g, "nope.md"), "--round", "2"], sink(), sink()), 1);
  assert.equal(main(["gates", dir, "--file", join(g, "evidence.md")], sink(), sink()), 2);
  assert.equal(main(["gates", dir, "--file", join(g, "evidence.md"), "--round", "0"], sink(), sink()), 2);
  assert.equal(readEvents(dir).events.length, 0, "nothing was recorded");
});

// S11 Q3: the view is shared in stage 9; a record naming a file outside the gate folder never brings it in.
test("gates: an output file outside the gate folder is not read into the view, even with its sha256 right", () => {
  const g = fresh("gates-outside");
  const away = join(fresh("gates-outside-away"), "secret.md");
  writeFileSync(away, "SECRET-OUTSIDE\n");
  writeFileSync(join(g, "evidence.md"), `${JSON.stringify({ kind: "observed", id: "tests", iter: 1, cmd: "npm test", verdict: "pass", exit: 0, output: away, outputSha256: sha("SECRET-OUTSIDE\n") })}\n`);
  const { dir } = initRun({ base: "runs", cwd: fresh("gates-outside-run"), rand: "oooo" });
  const out = sink();
  assert.equal(main(["gates", dir, "--file", join(g, "evidence.md"), "--round", "1"], out, sink()), 0);
  const e = JSON.parse(out.text);
  assert.deepEqual([e.tests[0].status, /게이트 기록 폴더 밖/.test(e.tests[0].note)], ["unverified", true]);
  assert.doesNotMatch(readFileSync(join(dir, "qa", "local-r1.md"), "utf8"), /SECRET-OUTSIDE/);
});

test("observedOf keeps the baseline apart and gateToTest reads a timeout as a failure", () => {
  const { records, base, reported } = observedOf(readFileSync(join(evidenceFixture("observed"), "evidence.md"), "utf8"), 2);
  assert.deepEqual([records.length, base.length, reported], [4, 1, 1]);
  const t = gateToTest({ id: "tests", cmd: "npm test", verdict: "timeout", timedOut: true }, { text: "" }, false, "qa/local-r1.md");
  assert.deepEqual([t.status, /시간 초과/.test(t.note)], ["fail", true]);
});

test("a gate's test counts are read from node:test's own lines, and left out where there are none or the runner lost them", () => {
  const read = (text, more = {}) => { const { tests, pass, fail, skipped } = gateToTest({ id: "tests", cmd: "x", verdict: "pass", exit: 0, ...more }, { text }, false, "qa/local-r1.md"); return [tests, pass, fail, skipped]; };
  assert.deepEqual(read("ok 1 - a\n# tests 5\n# suites 0\n# pass 4\n# fail 1\n# cancelled 0\n# skipped 0\n"), [5, 4, 1, 0]);
  assert.deepEqual(read("\u001B[34mℹ tests 2\u001B[39m\r\nℹ pass 2\r\nℹ fail 0\r\nℹ skipped 0\r\n# tests 3\n# pass 3\n# fail 0\n# skipped 0"), [5, 5, 0, 0], "two runs in one command");
  for (const [text, more] of [["2 passed\n", {}], ["# tests 2\n", {}], ["# tests 1\n# pass 1\n# fail 0\n", { pipesLost: true }]]) assert.deepEqual(read(text, more), [undefined, undefined, undefined, undefined]);
});

// The run of 2026-12-29: the gates were run again after a fix (iteration 4) and only the verdict was recorded, so the last
// answer showed iteration 3, the tree before the fix.
test("ralph-qa's approval takes the gates it read from evidence.md when the chain left them out", () => {
  const g = fresh("gates-fill");
  const dir = runUpTo("build", { runtime: "claude" });
  writeFileSync(join(dir, "05-baseline.md"), `\`${g}\`\n`);
  say(dir, "qa", "started");
  const at = (ms) => new Date(Date.now() + ms).toISOString();
  const kept = [];
  const gate = (iter, pass, endedAt) => {
    const text = `# tests ${pass}\n# pass ${pass}\n# fail 0\n# skipped 0\n`;
    writeFileSync(join(g, `out-${iter}.txt`), text);
    kept.push({ kind: "observed", id: "tests", iter, cmd: "node --test", verdict: "pass", exit: 0, endedAt, output: join(g, `out-${iter}.txt`), outputSha256: sha(text) });
    writeFileSync(join(g, "evidence.md"), kept.map((r) => `${JSON.stringify(r)}\n`).join(""));
  };
  const cli = (...args) => { const [out, err] = [sink(), sink()]; return { code: main(args, out, err), err: err.text, json: out.text ? JSON.parse(out.text) : null }; };
  const verdict = (result, round) => { const file = join(dir, ".event.json"); writeFileSync(file, JSON.stringify({ round, verdict: { by: "ralph-qa", result } })); return cli("event", dir, "--stage", "qa", "--status", "note", "--file", file, "--report", reportAt(reportText(result))); };
  const local = () => readEvents(dir).events.filter((e) => e.stage === "qa" && e.tests).map((e) => [e.round, e.tests[0].pass]);
  gate(0, 1, at(-60000));
  gate(3, 2, at(0));
  assert.equal(cli("gates", dir, "--file", join(g, "evidence.md"), "--round", "3").code, 0);
  gate(4, 5, at(5));
  assert.equal(verdict("ITERATE", 1).code, 0);
  assert.deepEqual(local(), [[3, 2]], "nothing is filled in for a dissent");
  while (Date.now() < Date.parse(kept.at(-1).endedAt)) { /* the fill is noted after the gate ended */ }
  const r = verdict("APPROVE", 2);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(local(), [[3, 2], [4, 5]]);
  assert.deepEqual(readEvents(dir).events.slice(-2).map((e) => e.verdict?.result ?? "gates"), ["gates", "APPROVE"], "ahead of the verdict that read them");
  assert.ok(existsSync(join(dir, "qa", "local-r4.md")));
  assert.equal(verdict("APPROVE", 3).code, 0);
  assert.equal(local().length, 2, "recorded once");
});

test("with no gates on record at all the approval is sent back twice with the command, then taken, and a person is told", () => {
  const dir = runUpTo("build", { runtime: "claude" });
  say(dir, "qa", "started");
  const cli = (status, body, ...more) => { const err = sink(); writeFileSync(join(dir, ".event.json"), JSON.stringify(body)); const code = main(["event", dir, "--stage", "qa", "--status", status, "--file", join(dir, ".event.json"), ...more], sink(), err); return [code, err.text]; };
  const approve = () => cli("note", { round: 1, verdict: { by: "ralph-qa", result: "APPROVE" } }, "--report", reportAt(reportText("APPROVE")));
  for (const nth of [1, 2]) {
    const [code, err] = approve();
    assert.equal(code, 2);
    assert.match(err, new RegExp(`지금 ${nth}번째\\)\\.\\n\\[지금 할 일\\][^\\n]*gate-evidence\\.mjs" run [^\\n]*--iter 1 [^\\n]*chain-ledger\\.mjs" gates [^\\n]*--round 1`));
  }
  assert.deepEqual(approve(), [0, ""]);
  assert.deepEqual(cli("done", { summary: "끝" }), [0, ""]);
  const told = () => ledgerChecklist(dir, readEvents(dir).events).filter((c) => /이 머신에서 돌린 시험의 기록이 없음/.test(c.item)).length;
  assert.equal(told(), 1);
  const meta = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  delete meta.fillsGates;
  writeFileSync(join(dir, "run.json"), JSON.stringify(meta));
  say(dir, "qa", "started");
  assert.deepEqual(approve(), [0, ""], "a run from before is not asked");
});

test("a ralph-qa end word with its cause keeps the word before the parenthesis as result and the cause in note", () => {
  const e = checkEvent({ stage: "qa", status: "note", round: 3, verdict: { by: "ralph-qa", result: "ITERATE", note: "ITERATE(한도 소진, 원인 gate) 게이트(관측): tests = fail" } });
  assert.equal(e.verdict.result, "ITERATE");
  assert.match(e.verdict.note, /원인 gate/);
  assert.throws(() => checkEvent({ stage: "qa", status: "note", verdict: { by: "ralph-qa", result: "ITERATE(한도 소진, 원인 gate)" } }), UsageError);
  const { dir } = initRun({ base: "runs", cwd: fresh("cause"), rand: "cccc" });
  appendEvent(dir, e);
  assert.equal(summarize(readEvents(dir).events).stages.find((s) => s.id === "qa").lastVerdict.result, "ITERATE");
});

test("gates reads what ralph-qa's real gate-evidence.mjs writes: an observed pass and a reported line", () => {
  const root = realpathSync.native(fresh("real-gates"));
  const home = join(root, "home");
  const base = process.platform === "win32" ? join(home, "AppData", "Local", "Temp") : join(root, "run");
  mkdirSync(base, { recursive: true, mode: 0o700 });
  const env = { ...process.env, HOME: home, USERPROFILE: home,
    ...(process.platform === "win32" ? { TEMP: base, TMP: base } : process.platform === "darwin" ? { TMPDIR: base } : { XDG_RUNTIME_DIR: base }) };
  const g = makeRunFolder({ env, platform: process.platform }, "ralph-qa").dir;
  const tool = fileURLToPath(new URL("../../ralph-qa/references/gate-evidence.mjs", import.meta.url));
  const q = (s) => (process.platform === "win32" ? `'${s.replaceAll("'", "''")}'` : `'${s.replaceAll("'", "'\\''")}'`);
  const cmd = `${process.platform === "win32" ? "& " : ""}${[process.execPath, "-e", "console.log('ok 1 - real')"].map(q).join(" ")}`;
  const run = (args) => spawnSync(process.execPath, [tool, ...args], { encoding: "utf8", env, timeout: 120000 });
  spawnSync("git", ["-C", root, "init", "-q"], { env });
  const r = run(["run", "--dir", g, "--id", "tests", "--cmd", cmd, "--timeout", "60", "--iter", "1", "--cwd", root]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(run(["note", "--dir", g, "--id", "tests", "--iter", "1", "--exit", "0", "--text", "model says pass"]).status, 0);
  const { dir } = initRun({ base: "runs", cwd: fresh("real-gates-run"), rand: "rrrr" });
  const out = sink();
  assert.equal(main(["gates", dir, "--file", join(g, "evidence.md"), "--round", "1"], out, sink()), 0);
  const e = JSON.parse(out.text);
  assert.deepEqual(e.tests.map((x) => [x.where, x.status]), [["local:tests", "pass"]]);
  assert.match(e.summary, /받지 않은 reported 1건/);
  assert.match(readFileSync(join(dir, "qa", "local-r1.md"), "utf8"), /ok 1 - real/);
});

// ── --agents: one reviewer count for stages 3, 5, 6 and 7 (plan US-1) ────────

const initCli = (args, cwd = repo("agents"), base = cwd) => {
  const out = sink();
  const err = sink();
  const prev = process.cwd();
  process.chdir(cwd);
  try {
    const code = main(["init", "--base", base, "--runtime", "claude", ...args], out, err);
    return { code, err: err.text, json: code === 0 ? JSON.parse(out.text) : null, meta: code === 0 ? JSON.parse(readFileSync(join(JSON.parse(out.text).dir, "run.json"), "utf8")) : null };
  } finally {
    process.chdir(prev);
  }
};
const seat = (i, verdict, prefix = "critic") => ({ id: `${prefix}#${i}`, verdict });
const critic = (result, seats, extra = {}) => ({ stage: "build", status: "note", round: 1, verdict: { by: "critic", result, seats, ...extra } });
const view = (scores, extra = {}) => ({ stage: "visual", status: "note", visual: [{ name: "home", verdict: "pass",
  judges: scores.map((score, i) => ({ id: `judge#${i + 1}`, score, verdict: "pass" })), ...extra }] });
const runWith = (agents) => initRun({ base: "runs", cwd: fresh("quorum"), agents, rand: "q000" }).dir;
const lines = (dir) => readEvents(dir).events.length;

test("AC1 init records agents: 3 by default, 5 from the flag, 2 raised to 3; 18 and x exit 2", () => {
  assert.deepEqual([initCli([]).meta.agents, initCli([]).meta.agentsSource], [3, "default"]);
  const five = initCli(["--agents", "5"]).meta;
  assert.deepEqual([five.agents, five.agentsSource], [5, "flag"]);
  const raised = initCli(["--agents=2"]).meta;
  assert.deepEqual([raised.agents, raised.agentsSource, raised.agentsAsked], [3, "raised", 2]);
  assert.deepEqual([initCli(["--agents", "17"]).meta.agents], [17]);
  for (const bad of [["--agents", "18"], ["--agents", "x"], ["--agents=3.5"], ["--agents="], ["--agents", "-1"]]) {
    const r = initCli(bad);
    assert.equal(r.code, 2, bad.join(" "));
    assert.match(r.err, /--agents/);
  }
});

test("AC2 a critic APPROVE or ITERATE round needs exactly <agents> seats critic#1..N, and APPROVE needs every seat", () => {
  const dir = runWith(undefined);
  const bad = [
    critic("ITERATE", [seat(1, "ITERATE"), seat(2, "APPROVE")]),
    critic("ITERATE", [seat(1, "ITERATE"), seat(2, "APPROVE"), seat(4, "APPROVE")]),
    critic("ITERATE", [seat(1, "ITERATE"), seat(1, "APPROVE"), seat(2, "APPROVE")]),
    critic("ITERATE", [seat(1, "ITERATE"), seat(2, "APPROVE"), { id: "backbone#3", verdict: "APPROVE" }]),
    critic("APPROVE", [seat(1, "APPROVE"), seat(2, "ITERATE"), seat(3, "APPROVE")]),
    critic("APPROVE", [seat(1, "APPROVE"), seat(2, "APPROVE"), seat(3, "APPROVE"), seat(4, "APPROVE")]),
    critic("APPROVE", []),
  ];
  for (const e of bad) {
    assert.throws(() => appendEvent(dir, e), UsageError, JSON.stringify(e.verdict));
    const file = join(dir, ".event.json");
    writeFileSync(file, JSON.stringify(e));
    assert.equal(main(["event", dir, "--file", file], sink(), sink()), 2, "the command line exits 2");
  }
  assert.equal(lines(dir), 0, "nothing refused was written");
  appendEvent(dir, critic("ITERATE", [seat(3, "APPROVE"), seat(1, "ITERATE"), seat(2, "APPROVE")], { blockers: ["critic#1: AC-2 시험 없음"] }));
  appendEvent(dir, critic("APPROVE", [seat(1, "APPROVE"), seat(2, "APPROVE"), seat(3, "APPROVE")]));
  assert.equal(lines(dir), 2);
  const five = runWith(5);
  assert.throws(() => appendEvent(five, critic("APPROVE", [1, 2, 3].map((i) => seat(i, "APPROVE")))), /좌석 5개/);
  appendEvent(five, critic("APPROVE", [1, 2, 3, 4, 5].map((i) => seat(i, "APPROVE"))));
});

test("AC3 INCONCLUSIVE rounds and ralph's own verdict (ralph-reviewer) are not seat-counted", () => {
  const dir = runWith(undefined);
  appendEvent(dir, critic("INCONCLUSIVE", [seat(1, "APPROVE"), seat(2, "ERROR"), seat(3, "APPROVE")], { note: "critic#2 좌석 상실" }));
  appendEvent(dir, critic("INCONCLUSIVE", [seat(1, "APPROVE"), seat(2, "APPROVE")]));
  appendEvent(dir, { stage: "build", status: "note", verdict: { by: "ralph-reviewer", result: "APPROVE" } });
  appendEvent(dir, { stage: "plan", status: "note", round: 1, verdict: { by: "ralph-qa", result: "APPROVE", seats: [seat(1, "APPROVE", "backbone")] } });
  assert.equal(lines(dir), 4);
  assert.equal(summarize(readEvents(dir).events).stages.find((s) => s.id === "build").lastVerdict.by, "ralph-reviewer");
});

test("a build critic record takes APPROVE, ITERATE, INCONCLUSIVE or STOPPED only (exit 2 otherwise); a run from before --agents is not checked", () => {
  const dir = runWith(undefined);
  for (const result of ["PASS", "REJECT", "FAIL"]) {
    const e = { stage: "build", status: "note", verdict: { by: "critic", result } };
    assert.throws(() => appendEvent(dir, e), /critic 기록은 APPROVE, ITERATE, INCONCLUSIVE, STOPPED 만/, result);
    const file = join(dir, ".event.json");
    writeFileSync(file, JSON.stringify(e));
    assert.equal(main(["event", dir, "--file", file], sink(), sink()), 2, result);
  }
  assert.equal(lines(dir), 0);
  appendEvent(dir, { stage: "build", status: "stopped", reason: "좌석 루프 한도", verdict: { by: "critic", result: "STOPPED" } });
  appendEvent(dir, { stage: "plan", status: "note", verdict: { by: "ralph-qa", result: "PASS" } });
  assert.equal(lines(dir), 2, "STOPPED by critic and PASS outside build are kept");
  const old = runWith(undefined);
  const meta = JSON.parse(readFileSync(join(old, "run.json"), "utf8"));
  delete meta.agents;
  writeFileSync(join(old, "run.json"), `${JSON.stringify(meta, null, 1)}\n`);
  appendEvent(old, { stage: "build", status: "note", verdict: { by: "critic", result: "PASS" } });
  assert.equal(lines(old), 1);
});

test("a build verdict is by critic or ralph-reviewer only (exit 2 otherwise); a run from before --agents is not checked", () => {
  const dir = runWith(undefined);
  for (const by of ["ralph-qa", "architect", "Critic", "critic#1"]) {
    const e = { stage: "build", status: "note", verdict: { by, result: "APPROVE" } };
    assert.throws(() => appendEvent(dir, e), /critic, ralph-reviewer 만/, by);
    const file = join(dir, ".event.json");
    writeFileSync(file, JSON.stringify(e));
    assert.equal(main(["event", dir, "--file", file], sink(), sink()), 2, by);
  }
  assert.equal(lines(dir), 0);
  appendEvent(dir, { stage: "build", status: "note", verdict: { by: "ralph-reviewer", result: "APPROVE" } });
  appendEvent(dir, { stage: "build", status: "note" });
  appendEvent(dir, { stage: "qa", status: "note", verdict: { by: "ralph-qa", result: "ITERATE" } });
  assert.equal(lines(dir), 3);
  const old = runWith(undefined);
  const meta = JSON.parse(readFileSync(join(old, "run.json"), "utf8"));
  delete meta.agents;
  writeFileSync(join(old, "run.json"), `${JSON.stringify(meta, null, 1)}\n`);
  appendEvent(old, { stage: "build", status: "note", verdict: { by: "architect", result: "APPROVE" } });
  assert.equal(lines(old), 1);
});

test("AC4 a visual pass needs all <agents> judges at 90 or more, and its score is their lowest", () => {
  const dir = runWith(undefined);
  assert.throws(() => appendEvent(dir, view([95, 88, 92], { score: 88 })), /90점 이상/);
  assert.throws(() => appendEvent(dir, view([95, 91, 92], { score: 95 })), /최솟값 91/);
  assert.throws(() => appendEvent(dir, view([95, 91, 92])), /최솟값 91/, "a pass without its score");
  assert.throws(() => appendEvent(dir, view([95, 91], { score: 91 })), /판정자 3명/);
  assert.throws(() => appendEvent(dir, view([95, 91, 92, 93], { score: 91 })), /판정자 3명/);
  assert.throws(() => appendEvent(dir, view([], { score: 91 })), /판정자 3명/);
  const revised = view([95, 91, 92], { score: 91 });
  revised.visual[0].judges[1].verdict = "revise";
  assert.throws(() => appendEvent(dir, revised), /모든 판정자가 pass/, "a judge's cut-off revise keeps the view from passing");
  const unscored = view([95, 91, 92], { score: 91 });
  delete unscored.visual[0].judges[2].score;
  assert.throws(() => appendEvent(dir, unscored), /90점 이상/);
  const odd = view([95, 91, 92], { score: 91 });
  odd.visual[0].judges[0].verdict = "great";
  assert.throws(() => appendEvent(dir, odd), /judges\[0\]\.verdict: pass, revise, fail, unverified/);
  assert.throws(() => checkEvent({ ...view([95], { score: 95 }), visual: [{ name: "x", judges: [{ id: "judge#1", verdict: "pass", extra: 1 }] }] }), /모르는 항목 extra/);
  assert.equal(lines(dir), 0);
  const e = appendEvent(dir, view([95, 91, 92], { score: 91 }));
  assert.deepEqual(e.visual[0].judges.map((j) => j.score), [95, 91, 92]);
  appendEvent(dir, { stage: "visual", status: "note", visual: [{ name: "home", verdict: "revise", score: 71,
    judges: [{ id: "judge#1", score: 71, verdict: "revise" }, { id: "judge#2", verdict: "unverified" }] }] });
  appendEvent(dir, { stage: "visual", status: "note", visual: [{ name: "settings", verdict: "unverified", note: "판정자를 띄울 수 없음" }] });
  assert.equal(lines(dir), 3);
});

test("AC5 a run folder from before --agents takes a one-seat critic record and a visual pass without judges", () => {
  const dir = runWith(undefined);
  const meta = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  delete meta.agents;
  delete meta.agentsSource;
  writeFileSync(join(dir, "run.json"), `${JSON.stringify(meta, null, 1)}\n`);
  appendEvent(dir, critic("APPROVE", [seat(1, "APPROVE")]));
  appendEvent(dir, critic("ITERATE", [{ id: "critic", verdict: "ITERATE" }]));
  appendEvent(dir, { stage: "visual", status: "note", visual: [{ name: "home", score: 93, verdict: "pass" }] });
  assert.equal(lines(dir), 3);
});

test("AC6 show gives agents and agentsSource, null for a run from before --agents", () => {
  const show = (dir) => {
    const out = sink();
    assert.equal(main(["show", dir], out, sink()), 0);
    return JSON.parse(out.text);
  };
  const now = show(runWith(5));
  assert.deepEqual([now.agents, now.agentsSource], [5, "flag"]);
  const dflt = show(runWith(undefined));
  assert.deepEqual([dflt.agents, dflt.agentsSource], [3, "default"]);
  const old = runWith(undefined);
  const meta = JSON.parse(readFileSync(join(old, "run.json"), "utf8"));
  delete meta.agents;
  delete meta.agentsSource;
  writeFileSync(join(old, "run.json"), JSON.stringify(meta));
  const o = show(old);
  assert.deepEqual([o.agents, o.agentsSource], [null, null]);
});

// ── stage gates: no stage starts or ends without what the one before it left ─

const SPEC = "# 명세\n\n## 항목과 가정\n- 1. 날짜를 저장함\n\n## 수용 기준\n- AC-1: 날짜가 보임\n\n## 요청 밖에서 정한 것\n- 붙여 쓴 값(--옵션=값): 해당 없음: 새 옵션이 없음\n- 되풀이: 해당 없음: 새 옵션이 없음\n- 자리: 해당 없음: 새 옵션이 없음\n- 모르는 옵션: 해당 없음: 새 옵션이 없음\n";
const put = (dir, name) => writeFileSync(join(dir, name), name === "02-spec.md" ? SPEC : "x\n");
// What ralph-qa's `report` leaves in its own folder <v>, outside the run folder.
const reportText = (word, { round = 1, lens = "plan" } = {}) => ["프로브(관측): 미실행 (외부 플래그 없음)", "좌석(선언): 내부 3 (출처-독립 1 포함) / 외부 0 (사유: no-flag)",
  `            반복 ${round} = {backbone#1(plan) APPROVE, backbone#2(plan) APPROVE, backbone-si#3(${lens}) ${word}}`,
  "저자 시험(신고, 게이트 증거 아님): 계획 검토 단계라 돌리지 않음", `판정: ${word}(모델축 미커버) — 내부 3/3, 외부 0`, `반복: ${round}/5`, ""].join("\n");
const reportAt = (text) => {
  const file = join(fresh("ralph-qa-verdicts"), "report.md");
  writeFileSync(file, text);
  return file;
};
/** An event as the chain records it; a ralph-qa verdict comes with the report it was given in. */
const say = (dir, stage, status, extra = {}) => appendEvent(dir, { stage, status, ...extra }, undefined,
  extra.verdict?.by === "ralph-qa" ? { report: reportAt(reportText(extra.verdict.result)) } : {});
const judged = (by, result = "APPROVE") => ({ verdict: { by, result, ...(by === "critic" ? { seats: [1, 2, 3].map((i) => seat(i, "APPROVE")) } : {}) } });
/** A gated run whose stages up to and including `last` ended as the skill says. */
function runUpTo(last, opts = {}) {
  const { dir } = initRun({ base: "runs", cwd: opts.cwd ?? fresh("gated"), rand: "9999", ...opts });
  const steps = {
    preflight: () => put(dir, "task.md"), research: () => { put(dir, "01-research.md"); writeFileSync(join(dir, "01-masters.md"), "| M-1 | 작게 나눠 배포 | 적용 | 2단계 |\n"); }, interview: () => put(dir, "02-spec.md"),
    plan: () => { put(dir, "03-plan.md"); say(dir, "plan", "note", judged("banker-plan")); say(dir, "plan", "note", judged("ralph-qa")); },
    mock: () => put(dir, "mock/index.html"),
    build: () => { put(dir, "05-baseline.md"); say(dir, "build", "note", judged("ralph-reviewer")); say(dir, "build", "note", judged("critic")); },
    qa: () => say(dir, "qa", "note", judged("ralph-qa")),
    visual: () => say(dir, "visual", "note", { visual: [{ name: "list", verdict: "unverified" }] }), trace: () => put(dir, "index.html"), share: () => {},
  };
  for (const id of STAGE_IDS.slice(0, STAGE_IDS.indexOf(last) + 1)) {
    say(dir, id, "started");
    steps[id]();
    say(dir, id, "done");
  }
  return dir;
}
const showOf = (dir) => ran("show", dir);

// The run of 2026-12-30 on Rocky 8: the request asked for `--due`, and the spec refused it after the title.
test("a spec that refuses the option for its place is sent back twice, then taken, and a person is told", () => {
  const dir = runUpTo("research");
  say(dir, "interview", "started");
  writeFileSync(join(dir, "02-spec.md"), SPEC.replace("- 자리: 해당 없음: 새 옵션이 없음", "- 자리: 제목 앞만 받으며 가운데와 뒤는 오류로 거절(AC-1)"));
  for (const nth of [1, 2]) {
    assert.match(showOf(dir).now, nth === 1 ? /자리 때문에 받지 않음[^\n]*제목 앞만 받으며/ : /자리 때문에 받지 않음/);
    assert.throws(() => say(dir, "interview", "done"), new RegExp(`많아야 2번, 지금 ${nth}번째[^]*자리 때문에 받지 않음[^]*모두 받음`));
  }
  say(dir, "interview", "done");
  assert.ok(ledgerChecklist(dir, readEvents(dir).events).some((c) => /틀을 갖추지 못한 채/.test(c.item) && /자리 때문에 받지 않음/.test(c.why)));
});

// Windows alone broke on a path that was not there (`replaceAll` of null): now every system refuses it.
test("a run outside a repository, and one from before run.json named it, get every stage's now and handoff", () => {
  assert.throws(() => slashed(undefined), TypeError);
  for (const repo of [null, undefined]) for (const runtime of ["claude", "codex", null]) for (const [i, id] of STAGE_IDS.entries()) {
    const dir = i ? runUpTo(STAGE_IDS[i - 1], { runtime }) : initRun({ base: "runs", cwd: fresh("bare"), runtime }).dir;
    const meta = { ...readRun(dir), repo };
    writeFileSync(join(dir, "run.json"), JSON.stringify(meta));
    const begun = startOf(dir, id);
    if (id === "build") put(dir, "05-baseline.md");
    for (const o of [begun, showOf(dir)]) assert.doesNotMatch(JSON.stringify([o.now, o.handoff ?? ""]), /undefined|"null"/, `${runtime} ${id}`);
  }
});

test("a spec without its form is sent back twice with what it lacks; then it is taken, and a person is told", () => {
  const dir = runUpTo("research", { auto: true });
  assert.match(startOf(dir, "interview").handoff, /## 요청 밖에서 정한 것/);
  const stray = `${SPEC.replace("- 자리: 해당 없음: 새 옵션이 없음\n", "")}\n## 추가 범위 결정\n두 번 준 --due 는 거부한다.\n`;
  writeFileSync(join(dir, "02-spec.md"), stray);
  assert.match(showOf(dir).now, /모자란 것: "자리[^"]*" 줄이 없거나 비어 있음\. 틀에 없는 절 "추가 범위 결정": 두 번 준 --due 는 거부한다/);
  for (const nth of [1, 2]) {
    const r = recordOf(dir, "interview", "done");
    assert.equal(r.code, 2);
    assert.match(r.err, new RegExp(`많아야 2번, 지금 ${nth}번째\\)\\.\\n\\[지금 할 일\\] 02-spec\\.md 를 고친 뒤 .*--stage interview --status done`));
  }
  assert.equal(recordOf(dir, "interview", "done").status, "done", "there is an end to it");
  const told = () => ledgerChecklist(dir, readEvents(dir).events).map((c) => `${c.item} | ${c.why}`).join("\n");
  assert.match(told(), /명세의 "추가 범위 결정" 절에 적은 것: 두 번 준 --due 는 거부한다\.[^]*명세가 틀을 갖추지 못한 채 단계가 끝남 \| "자리/);

  const good = runUpTo("research", { auto: true });
  startOf(good, "interview");
  put(good, "02-spec.md");
  const done = recordOf(good, "interview", "done");
  assert.deepEqual([done.status, "specLines" in done], ["done", false], "the hashes are the ledger's own business");
  writeFileSync(join(good, "02-spec.md"), SPEC.replace("- 1. 날짜를 저장함", "- 1. 날짜를 저장함\n- 2. 두 번 준 --due 는 거부함").replace("- AC-1: 날짜가 보임", "- AC-1: 날짜가 보임\n- AC-2: 두 번은 종료 2"));
  assert.equal(recordOf(good, "interview", "done").status, "done", "recorded again: the first end stays the mark");
  const later = ledgerChecklist(good, readEvents(good).events).map((c) => c.item);
  assert.deepEqual(later.slice(1), ["모호성 제거가 끝난 뒤 명세에 더한 것: 2. 두 번 준 --due 는 거부함", "모호성 제거가 끝난 뒤 묻지 않고 정한 수용 기준 AC-2"]);
});

test("a start hands back the rule that the next stage's files wait for its own start, and the ledger keeps no copy", () => {
  const dir = runUpTo("research");
  const recorded = (stage, status) => {
    const out = sink();
    assert.equal(main(["event", dir, "--stage", stage, "--status", status], out, sink()), 0);
    return JSON.parse(out.text);
  };
  assert.match(recorded("interview", "started").order, /이 단계의 산출물만 쓴다\. 다음 단계\(합의 계획\)의 산출물은 [^\n]*started 를 기록한 뒤 따로 낸 명령으로 쓴다$/);
  assert.ok(!("order" in recorded("interview", "note")), "only a start carries it");
  assert.equal(orderLine({ stage: "share", status: "started" }), null, "no stage comes after the last one");
  assert.ok(!readFileSync(join(dir, "events.jsonl"), "utf8").includes('"order"'));
});

const LEDGER = fileURLToPath(new URL("./chain-ledger.mjs", import.meta.url)).replaceAll("\\", "/");
const slash = (p) => (process.platform === "win32" ? p.replaceAll("\\", "/") : p);
const withSession = (id, f) => {
  const before = process.env.CLAUDE_CODE_SESSION_ID;
  process.env.CLAUDE_CODE_SESSION_ID = id;
  try { return f(); } finally { before === undefined ? delete process.env.CLAUDE_CODE_SESSION_ID : (process.env.CLAUDE_CODE_SESSION_ID = before); }
};
const startOf = (dir, stage) => ran("event", dir, "--stage", stage, "--status", "started");

test("a start and show hand back the way back into the chain for the inner skill's args", () => {
  const dir = runUpTo("interview");
  const handoff = withSession("", () => startOf(dir, "plan").handoff);
  assert.equal(handoff, `이 스킬이 끝나면 그 글로 턴을 끝내지 말고, 같은 턴에서 \`node "${LEDGER}" show "${slash(dir)}"\` 를 돌려 출력의 now 를 이어서 한다. build 의 started 를 기록하기 전에는 ralph 를 부르지 않고 제품 코드를 고치지 않는다. 사용자에게 묻고 그 답을 기다리며 턴을 끝낼 때는 먼저 \`node "${LEDGER}" wait "${slash(dir)}" --ask "<물은 것>"\` 를 돌린다.`);
  assert.equal(withSession("", () => showOf(dir).handoff), handoff, "show gives it again");
  for (const [stage, told] of [["plan", true], ["build", true], ["qa", false]]) {
    const line = withSession("s-real-1", () => handoffLine(dir, readRun(dir), stage));
    assert.equal(line.includes(`session_id 는 \`s-real-1\` 다. \`${readRun(dir).id}\` 는 실행 폴더의 번호이지 세션 번호가 아니다.`), told, stage);
  }
  assert.doesNotMatch(withSession("s-real-1", () => handoffLine(dir, { ...readRun(dir), runtime: "codex" }, "build")), /session_id/);
  assert.deepEqual([showOf(dir).run, "id" in showOf(dir)], [readRun(dir).id, false], "the number of a run is not called an id");
  assert.ok(!readFileSync(join(dir, "events.jsonl"), "utf8").includes("handoff"), "the ledger keeps no copy");
  const command = /`node "([^"]+)" show "([^"]+)"`/.exec(handoff);
  const r = spawnSync(process.execPath, [command[1], "show", command[2]], { encoding: "utf8" });
  assert.equal(JSON.parse(r.stdout).next, showOf(dir).next, "the command it names runs as written");
  const later = runUpTo("mock");
  const build = startOf(later, "build").handoff;
  assert.doesNotMatch(build, /ralph 를 부르지 않고/);
  const [, signoff] = /`node "([^"]+ralph-signoff\.mjs)" "[^"]+"` 를 돌리고 그 출력대로 closeout, verify, cancel 을 한다\. cancel 의 정리 글은 답으로 내지 않는다/.exec(build);
  assert.ok(existsSync(signoff), "the sign-off it names is there");
  assert.match(build, /변경이 작아도 코드를 고치기 전에 계획의 이야기와 수용 기준으로 이 세션의 prd\.json 을 쓴다[^]*검토자가 승인하면/, "the PRD comes before the code");
  assert.doesNotMatch(handoffLine(later, { runtime: "codex" }, "build"), /ralph-signoff|cancel|prd\.json/);
  assert.ok(!("handoff" in startOf(runUpTo("plan"), "mock")), "no inner skill in the mock stage");
});

test("with --auto the way back says not to ask but to record a stop; a run without the key is not --auto", () => {
  assert.equal(initCli([]).meta.auto, false);
  assert.equal(initCli(["--auto"]).meta.auto, true);
  const dir = runUpTo("mock");
  const file = join(dir, "run.json");
  const meta = JSON.parse(readFileSync(file, "utf8"));
  assert.doesNotMatch(handoffLine(dir, meta, "build"), /묻지 않는다/);
  writeFileSync(file, JSON.stringify({ ...meta, auto: true }));
  assert.match(startOf(dir, "build").handoff, /사용자에게 묻지 않는다\. [^\n]*event "[^"]+" --stage build --status stopped --reason "<까닭>"` 으로 기록하고, `node "[^"]+chain-final\.mjs" "[^"]+"` 를 돌려 출력의 \[보낼 글\] 을 그대로 마지막 답으로 보낸다\./);
  assert.equal(showOf(dir).auto, true);
  delete meta.auto;
  writeFileSync(file, JSON.stringify(meta));
  assert.doesNotMatch(showOf(dir).handoff, /묻지 않는다/);
  assert.equal(showOf(dir).auto, false);
});

test("with --auto every `now` and the way back say not to stop for the cost; without it neither text changes", () => {
  const dir = runUpTo("interview");
  const file = join(dir, "run.json");
  const meta = JSON.parse(readFileSync(file, "utf8"));
  const as = (auto) => { writeFileSync(file, JSON.stringify({ ...meta, auto })); return showOf(dir); };
  const RULE = "--auto 라 묻거나 비용을 까닭으로 멈추지 않고 이 턴에서 다음 단계까지 이어 함(멈추려면 stopped 와 까닭을 기록하고 chain-final.mjs 를 돌림). ";
  const BACK = "이 실행은 --auto 다. 비용이나 작은 작업이라는 까닭으로 멈추거나 선택지를 내지 않고, 검토자의 답을 받은 턴에서도 다음 단계를 이어 한다.";
  assert.ok(as(true).now.startsWith(`지금은 3/9 합의 계획. ${RULE}`));
  say(dir, "plan", "started");
  const [auto, asked] = [as(true), as(false)];
  assert.equal(auto.now.replace(RULE, ""), asked.now, "nothing else of `now` differs");
  assert.ok(auto.handoff.includes(` 이어서 한다. ${BACK} `), "right after the way back, so that a shortened copy keeps it");
  assert.doesNotMatch(asked.now + asked.handoff, /비용을 까닭|--auto/);
  // the plan is agreed on (the turn one run ended in): the record itself hands back both again
  as(true);
  const agreed = recordOf(dir, "plan", "note", judged("ralplan"));
  assert.ok(agreed.now.includes(RULE) && agreed.handoff.includes(BACK));
});

// ── ralph-qa's report: the ledger copies it, the model writes neither ────────

/** An event through the command line: its output, or the refusal and what it left in the ledger. */
function recordOf(dir, stage, status, extra = {}, flags = []) {
  const file = join(dir, ".event.json");
  writeFileSync(file, JSON.stringify(extra));
  const [out, err, before] = [sink(), sink(), lines(dir)];
  const code = main(["event", dir, "--stage", stage, "--status", status, "--file", file, ...flags], out, err);
  return code ? { code, err: err.text, added: lines(dir) - before } : JSON.parse(out.text);
}
const inPlan = () => {
  const dir = runUpTo("interview");
  say(dir, "plan", "started");
  put(dir, "03-plan.md");
  say(dir, "plan", "note", judged("ralplan"));
  return dir;
};

test("--report copies ralph-qa's report to the stage's place, keeps its text and takes the seats from it", () => {
  const dir = inPlan();
  const text = reportText("APPROVE", { round: 3 });
  const seats = [{ id: "backbone#1", lens: "plan", model: "m", verdict: "APPROVE" }, { id: "backbone#2", lens: "plan", verdict: "APPROVE" }, { id: "backbone-si#3", lens: "critic", verdict: "APPROVE" }];
  const got = recordOf(dir, "plan", "note", { round: 3, verdict: { by: "ralph-qa", result: "APPROVE", note: "끝", seats } }, ["--report", reportAt(text)]);
  assert.equal(got.reportFile, "03-ralph-qa.md");
  assert.ok(!("declared" in got), "the text is not printed again");
  assert.equal(readFileSync(join(dir, "03-ralph-qa.md"), "utf8"), text);
  assert.deepEqual(got.verdict.seats, [{ id: "backbone#1", lens: "plan", verdict: "APPROVE", model: "m" }, { id: "backbone#2", lens: "plan", verdict: "APPROVE" }, { id: "backbone-si#3", lens: "plan", verdict: "APPROVE" }]);
  assert.deepEqual(got.artifacts, [{ label: "ralph-qa 보고", path: "03-ralph-qa.md" }]);
  assert.equal(readEvents(dir).events.at(-1).declared.text, text);
  say(dir, "plan", "done");
  // the qa stage's report goes to its own file and leaves the plan's alone
  say(dir, "mock", "skipped", { reason: '사용자 말: "목업은 빼 줘"' });
  say(dir, "build", "started");
  put(dir, "05-baseline.md");
  say(dir, "build", "note", judged("ralph-reviewer"));
  say(dir, "build", "done", judged("critic"));
  say(dir, "qa", "started");
  const qa = recordOf(dir, "qa", "note", {}, ["--round", "2", "--report", reportAt(reportText("APPROVE", { lens: "critic" }))]);
  assert.deepEqual([qa.reportFile, qa.round, qa.verdict.by, qa.verdict.result, qa.verdict.note], ["qa/ralph-qa-r2.md", 2, "ralph-qa", "APPROVE", "판정: APPROVE(모델축 미커버) — 내부 3/3, 외부 0"], "a report with no verdict of its own is the verdict");
  assert.equal(readFileSync(join(dir, "03-ralph-qa.md"), "utf8"), text);
  say(dir, "qa", "done");
});

test("a report taken before its last round is recorded gets that round, and the note after it is the same verdict", () => {
  const dir = inPlan();
  recordOf(dir, "plan", "note", { round: 1, verdict: { by: "ralph-qa", result: "ITERATE" } });
  assert.equal(recordOf(dir, "plan", "note", {}, ["--report", reportAt(reportText("APPROVE", { round: 2 }))]).round, 2, "the report's own count");
  recordOf(dir, "plan", "note", { round: 2, verdict: { by: "ralph-qa", result: "APPROVE", note: "모두 승인" } });
  assert.equal(recordOf(dir, "plan", "done").status, "done");
  const qa = runUpTo("build");
  recordOf(qa, "qa", "started");
  recordOf(qa, "qa", "note", { round: 1, verdict: { by: "ralph-qa", result: "ITERATE" } });
  recordOf(qa, "qa", "note", { round: 2, summary: "게이트" });
  assert.equal(recordOf(qa, "qa", "note", {}, ["--report", reportAt(reportText("APPROVE", { round: 1 }))]).reportFile, "qa/ralph-qa-r2.md", "a new run of ralph-qa counts from 1");
});

test("a stage of ralph-qa does not end on a file written by hand; `now` gives the command, and a run from before takes the file", () => {
  const dir = inPlan();
  put(dir, "03-ralph-qa.md");
  recordOf(dir, "plan", "note", { round: 2, ...judged("ralph-qa") });
  assert.match(recordOf(dir, "plan", "done").err, /없는 것: 03-ralph-qa\.md$/m);
  assert.match(showOf(dir).now, /지우기 전에 `node "[^"]+" event "[^"]+" --stage plan --status note --report "<v>\/report\.md"` 로 보고 원문을 넣음\. [^\n]*손으로 쓰지 않음\. [^\n]*--no-report "<까닭>"$/);
  recordOf(dir, "plan", "note", {}, ["--report", reportAt(reportText("APPROVE"))]);
  assert.match(showOf(dir).now, /--stage plan --status done --file/);
  recordOf(dir, "plan", "note", { round: 3, ...judged("ralph-qa", "ITERATE") });
  recordOf(dir, "plan", "note", { round: 4, ...judged("ralph-qa") });
  assert.match(recordOf(dir, "plan", "done").err, /없는 것: 03-ralph-qa\.md$/m, "the report of an earlier verdict is not this one's");
  const meta = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  delete meta.reports;
  writeFileSync(join(dir, "run.json"), JSON.stringify(meta));
  assert.equal(recordOf(dir, "plan", "done").status, "done");
});

test("--report refuses what is not ralph-qa's report, and leaves no line; --no-report says why there is none", () => {
  const dir = inPlan();
  const good = reportAt(reportText("APPROVE"));
  writeFileSync(join(dir, "report.md"), reportText("APPROVE"));
  const other = join(fresh("other"), "03-ralph-qa.md");
  writeFileSync(other, reportText("APPROVE"));
  const refused = [
    [{}, ["--report", join(tmp, "none", "report.md")], /파일이 없습니다/], [{}, ["--report", join(dir, "report.md")], /<v>\/report\.md 만 받습니다/],
    [{}, ["--report", other], /<v>\/report\.md 만 받습니다/], [{}, ["--report", reportAt("판정: APPROVE\n")], /선언 블록/],
    [judged("ralph-qa", "ITERATE"), ["--report", good], /verdict\.result 가 ITERATE 인데 report\.md 의 판정 줄은 APPROVE/],
    [judged("ralplan"), ["--report", good], /ralph-qa 기록에만/], [{}, ["--no-report", " "], /까닭이 있어야/], [{}, ["--no-report", "없음"], /까닭이 있어야/], [{ declared: {} }, [], /모르는 항목 declared/],
  ];
  for (const [extra, flags, why] of refused) {
    const r = recordOf(dir, "plan", "note", extra, flags);
    assert.deepEqual([r.code, r.added], [2, 0], String(why));
    assert.match(r.err, why);
  }
  assert.ok(!existsSync(join(dir, "03-ralph-qa.md")));
  recordOf(dir, "plan", "note", judged("ralph-qa"), ["--no-report", "폴더를 먼저 지움"]);
  assert.equal(recordOf(dir, "plan", "done").status, "done", "a report that is gone does not hold the chain");
  assert.deepEqual(ledgerChecklist(dir, readEvents(dir).events).filter((c) => c.ref !== "02-spec.md"), [{ item: "ralph-qa 보고 원문 없음", ref: "03-ralph-qa.md", why: "폴더를 먼저 지움" }]);
  assert.match(readFileSync(join(dir, "03-ralph-qa.md"), "utf8"), /^ralph-qa 보고 원문 없음: 폴더를 먼저 지움\n$/);
});

test("the way back names the report's command once ralph-qa is the next call", () => {
  const dir = runUpTo("interview");
  assert.doesNotMatch(startOf(dir, "plan").handoff, /report\.md/, "ralplan leaves no such report");
  const NAMES = /ralph-qa 의 report 를 낸 뒤 `<v>` 를 지우기 전에 `node "[^"]+" event "[^"]+" --stage (plan|qa) --status note(?: --round <k>)? --report "<v>\/report\.md"` 를 돌린다/;
  assert.match(recordOf(dir, "plan", "note", judged("ralplan")).handoff, NAMES);
  assert.match(showOf(dir).handoff, NAMES);
  assert.match(startOf(runUpTo("build"), "qa").handoff, NAMES);
  assert.doesNotMatch(startOf(runUpTo("mock"), "build").handoff, NAMES);
});

test("the seats are read from the lines ralph-qa's own script writes", () => {
  const value = (iter, seat, verdict) => ({ iter, seat, verdict });
  const { seatLines } = reportLines({ max: 5, values: [value(1, "backbone#1(plan)", "ITERATE"), value(2, "backbone#1(plan)", "APPROVE"), value(2, "backbone#1(plan)", "ITERATE"), value(2, "backbone-si#2(수용 기준)", "APPROVE"), value(2, "external:codex(critic)", "ERROR")] });
  const seats = [{ id: "backbone#1", lens: "plan", verdict: "APPROVE" }, { id: "backbone-si#2", lens: "수용 기준", verdict: "APPROVE" }, { id: "external:codex", lens: "critic", verdict: "ERROR" }];
  const block = seatLines.join("\n");
  assert.deepEqual(seatsOf(block), seats);
  assert.deepEqual(seatDiffs(block, seats.map(({ id, verdict }) => ({ id, verdict }))), []);
  assert.deepEqual(seatDiffs(block, [{ ...seats[0], lens: "critic" }, seats[1]]), ["보고 backbone#1(plan) APPROVE, 장부 backbone#1(critic) APPROVE", "보고 external:codex(critic) ERROR, 장부 없음"]);
  assert.deepEqual(Object.keys(REPORT_FILE), ["plan", "qa"]);
});

test("show says what the open stage still lacks, asks for the start of a stage not begun, and does not send a halted run on", () => {
  const dir = runUpTo("interview");
  assert.match(showOf(dir).next, /^3\/9 합의 계획: .*먼저 plan 의 started 를 기록$/);
  assert.ok(!("handoff" in showOf(dir)), "nothing to call before the start");
  say(dir, "plan", "started");
  say(dir, "plan", "note", judged("ralplan"));
  put(dir, "03-plan.md");
  assert.match(showOf(dir).next, /아직 없는 것: 03-ralph-qa\.md, ralph-qa 의 APPROVE 판정$/, "after ralplan the plan stage is not over");
  say(dir, "plan", "stopped", { reason: "결정 필요" });
  assert.match(showOf(dir).next, /^멈춘 실행: `node "[^"]+chain-final\.mjs" "[^"]+"` 를 돌려 출력의 \[보낼 글\] 을 그대로 마지막 답으로 보냄\. 사용자가 이어 하라고 했을 때만 3\/9 합의 계획/);
  assert.ok(!("handoff" in showOf(dir)));
});

test("the research stage ends only with lfm's rows, a closed web, or the places lfm really opened", () => {
  const dir = runUpTo("preflight");
  const masters = (text) => writeFileSync(join(dir, "01-masters.md"), text);
  const end = () => say(dir, "research", "done");
  say(dir, "research", "started");
  put(dir, "01-research.md");
  assert.throws(end, /없는 것: 01-masters\.md$/m);
  const opened = (n) => Array.from({ length: n }, (_, i) => `- https://g${i}.example/how, 403`).join("\n");
  for (const text of ["전문가 작업 방식 조사 못 함: lfm 을 부르지 않음\n", "lfm 생략\n", `전문가 작업 방식 조사 못 함: 모두 403\n${opened(2)}\n${opened(2)}\n`]) {
    const other = runUpTo("preflight");
    say(other, "research", "started");
    put(other, "01-research.md");
    writeFileSync(join(other, "01-masters.md"), text);
    assert.throws(() => say(other, "research", "done"), /lfm 을 부르지 않았으면 지금 부름/);
  }
  for (const text of [`전문가 작업 방식 조사 못 함: 모두 403\n${opened(3)}\n`, "전문가 작업 방식 조사 못 함: 웹 조사 불가: getaddrinfo ENOTFOUND\n", "| M-1 | 작게 나눠 배포 | 적용 | 2단계 |\n"]) {
    masters(text);
    end();
    assert.ok(!("lfmShort" in readEvents(dir).events.at(-1)), "nothing is short");
    say(dir, "research", "started");
  }
});

// A research stage whose 01-masters.md holds no result of lfm.
const shortResearch = (text) => {
  const dir = runUpTo("preflight", { runtime: "claude" });
  say(dir, "research", "started");
  put(dir, "01-research.md");
  writeFileSync(join(dir, "01-masters.md"), text);
  return dir;
};
const researchEnd = (dir) => {
  const [out, err] = [sink(), sink()];
  return { code: main(["event", dir, "--stage", "research", "--status", "done", "--summary", "조사 끝"], out, err), out: out.text, err: err.text };
};

test("lfm's missing results send the research stage back twice at most, and then it ends with that fact for a person", () => {
  const dir = shortResearch("전문가 작업 방식 조사 못 함: lfm 을 부르지 않음\n- https://a.example/x, 403\n");
  for (const n of [1, 2]) {
    const { code, err } = researchEnd(dir);
    assert.equal(code, 2);
    assert.match(err, /handoff: 이 스킬이 끝나면 [^]*지금 할 일 하나: `Skill\("banker:lfm"\)` 을 부름/);
    assert.match(err, new RegExp(`많아야 2번이고 이번이 ${n}번째임\\. [^\\n]*"사람이 볼 것" 에 적고 단계를 끝냄\\. lfm 이 끝나면 실행: \`node "[^"]+chain-ledger\\.mjs" show "[^"]+"\`\\n$`), "the count and the command stand last");
  }
  assert.equal(researchEnd(dir).code, 0);
  const { events } = readEvents(dir);
  assert.deepEqual(events.at(-1).lfmShort, { places: 1, said: "전문가 작업 방식 조사 못 함: lfm 을 부르지 않음", backs: 2 });
  assert.deepEqual(ledgerChecklist(dir, events), [{ item: "전문가 작업 방식 조사를 마치지 못함", ref: "01-masters.md",
    why: "2번 돌려보냈으나 적용 항목(M-n)이 없고 적힌 주소는 1곳임. lfm 을 불렀는지는 장부가 확인하지 못함. 파일의 첫 줄: 전문가 작업 방식 조사 못 함: lfm 을 부르지 않음" }]);
  assert.equal(showOf(dir).current, "interview", "the chain goes on");
  // the stage done again with lfm's rows is no longer short, and a new pass counts from the start
  say(dir, "research", "started");
  assert.match(showOf(dir).now, /이번이 1번째임/);
  writeFileSync(join(dir, "01-masters.md"), "| M-1 | 작게 | 적용 | 1 |\n");
  assert.equal(researchEnd(dir).code, 0);
  assert.deepEqual(ledgerChecklist(dir, readEvents(dir).events), []);
});

test("a resume goes on counting: every show that sends back to lfm counts, and then `now` is the end of the stage", () => {
  const dir = shortResearch("lfm 생략\n");
  // a process of its own each time, as after a compaction
  const shown = () => JSON.parse(spawnSync(process.execPath, [LEDGER, "show", dir], { encoding: "utf8" }).stdout).now;
  assert.match(shown(), /`Skill\("banker:lfm"\)`[^]*이번이 1번째임/);
  assert.match(shown(), /`Skill\("banker:lfm"\)`[^]*이번이 2번째임/);
  const last = shown();
  assert.match(last, /지금 할 일 하나: lfm 을 더 부르지 않음\. [^]*summary 에는 실제로 한 것만 적고 `node "[^"]+" event "[^"]+" --stage research --status done --file "[^"]+"`\(그 파일은 먼저 이 기록의 내용으로 새로 씀\)$/);
  assert.equal(shown(), last);
  assert.equal(readEvents(dir).events.filter((e) => e.lfmBack).length, 2);
  assert.equal(researchEnd(dir).code, 0);
});

test("the count is lfm's alone: nothing else the stage lacks uses it up, and an event file cannot set it", () => {
  const dir = shortResearch("lfm 생략\n");
  writeFileSync(join(dir, "01-research.md"), "");
  for (let i = 0; i < 3; i++) {
    showOf(dir);
    assert.match(researchEnd(dir).err, /없는 것: 01-research\.md, 01-masters\.md 의 M-n 줄[^\n]*\n\[지금 할 일\] [^\n]*`Skill\("banker:deep-research"\)`[^\n]*\n$/);
  }
  assert.ok(!readEvents(dir).events.some((e) => e.lfmBack));
  assert.throws(() => say(dir, "research", "note", { lfmBack: 2 }), /모르는 항목 lfmBack/);
  assert.throws(() => say(dir, "research", "note", { lfmShort: null }), /모르는 항목 lfmShort/);
});

test("init hands back one to-do line per stage with what it calls and leaves", () => {
  const { todo } = initRun({ base: "runs", cwd: fresh("todo"), rand: "7777" });
  assert.equal(todo.length, STAGE_IDS.length);
  assert.equal(todo[3], "3/9 합의 계획: ralplan, ralph-qa. 남길 것: 03-plan.md, 03-ralph-qa.md, ralplan 또는 banker-plan 의 APPROVE 판정, ralph-qa 의 APPROVE 판정");
});

test("a chain that keeps every stage ends as 완료, and every record says what comes next", () => {
  const dir = runUpTo("share");
  assert.deepEqual([showOf(dir).overall, showOf(dir).headline], ["done", "완료"]);
  const early = runUpTo("interview");
  const out = sink();
  assert.equal(main(["event", early, "--stage", "plan", "--status", "started"], out, sink()), 0);
  assert.match(JSON.parse(out.text).next, /^3\/9 합의 계획: ralplan, ralph-qa\. 아직 없는 것: 03-plan\.md, 03-ralph-qa\.md, ralplan/);
});

test("a plan the chain wrote itself does not end the plan stage, and the build does not start after it", () => {
  const dir = runUpTo("interview");
  say(dir, "plan", "started");
  put(dir, "03-plan.md");
  const before = lines(dir);
  assert.throws(() => say(dir, "plan", "done"), /없는 것: 03-ralph-qa\.md, ralplan 또는 banker-plan 의 APPROVE 판정, ralph-qa 의 APPROVE 판정/);
  assert.throws(() => say(dir, "build", "started"), /앞 단계가 끝나지 않아 build 의 started 를 기록할 수 없습니다\. 먼저 할 것은 3\/9 합의 계획: ralplan, ralph-qa\. 아직 없는 것: 03-ralph-qa\.md/);
  assert.equal(main(["event", dir, "--stage", "build", "--status", "started"], sink(), sink()), 2);
  assert.equal(lines(dir), before, "a refused event leaves no line");
  assert.equal(showOf(dir).headline, "STOPPED(합의 계획, 목업, 구현, OS 시험과 합의 검증, 시각 검토, 과정 시각화, 결과 공유 건너뜀)");
});

test("the latest verdict counts: an ITERATE after an APPROVE keeps the stage open, the done record's own verdict closes it", () => {
  const dir = runUpTo("build");
  say(dir, "qa", "started");
  say(dir, "qa", "note", judged("ralph-qa"));
  say(dir, "qa", "note", judged("ralph-qa", "ITERATE"));
  assert.throws(() => say(dir, "qa", "done"), /없는 것: ralph-qa 의 APPROVE 판정$/m);
  say(dir, "qa", "done", judged("ralph-qa"));
  assert.throws(() => say(dir, "visual", "done"), /없는 것: visual 기록/);
});

test("only research, mock and visual can be skipped; a stop is always taken and names itself in the headline", () => {
  const dir = runUpTo("preflight", { skip: "research" });
  say(dir, "research", "skipped", { reason: "--skip=research" });
  for (const stage of ["interview", "plan", "build", "qa", "trace", "share"]) assert.throws(() => say(dir, stage, "skipped", { reason: "작은 작업" }), /건너뛸 수 없는 단계/, stage);
  say(dir, "plan", "stopped", { reason: "합의\n실패" });
  assert.equal(showOf(dir).headline, "STOPPED(합의 계획: 합의 실패)");
});

// ── a stage skipped that the user did not ask to leave out ───────────────────

// The run of 2026-12-29 on Windows: `done` was refused for "visual 기록" alone, so it wrote the stage down as skipped.
const NOT_ASKED = "CLI 전용: 기계 대조로 갈음";
const skipOf = (dir, stage, reason = NOT_ASKED) => {
  try { say(dir, stage, "skipped", { reason }); return ""; } catch (e) { assert.ok(e instanceof UsageError, e.stack); return e.message; }
};

test("a skip the user did not ask for is sent back twice with the one thing to do; then the run is no 완료", () => {
  const dir = runUpTo("build", { auto: true, skip: "research" });
  assert.match(skipOf(dir, "visual"), /^앞 단계가 끝나지 않아 visual 의 skipped 를 [^\n]*6\/9 [^\n]*\n\[지금 할 일\] /, "not its turn yet, and not counted");
  say(dir, "qa", "done", judged("ralph-qa"));
  say(dir, "visual", "started");
  for (const nth of [1, 2]) {
    const told = skipOf(dir, "visual");
    assert.match(told, /^visual 의 skipped 를 기록하지 않았습니다\. [^\n]*\(받은 --skip: research\)[^\n]*\n\[지금 할 일\] [^\n]*`node "[^"]+capture\.mjs" --out "[^"]+\/visual" [^\n]*\n/);
    assert.match(told, new RegExp(`"unverified" [^\\n]*많아야 2번입니다\\(지금 ${nth}번째\\)`));
    assert.doesNotMatch(told, /사용자 말:/, "--auto has nobody who said so");
  }
  assert.equal(skipOf(dir, "visual"), "", "there is an end to it");
  put(dir, "index.html");
  say(dir, "trace", "done");
  say(dir, "share", "done");
  assert.deepEqual([showOf(dir).overall, showOf(dir).headline], ["done", "STOPPED(시각 검토 건너뜀)"]);
  assert.deepEqual(ledgerChecklist(dir, readEvents(dir).events)[0], { item: "사용자가 빼라고 하지 않은 단계를 건너뜀: 시각 검토", why: `2번 돌려보냈으나 하지 않음. 적은 까닭: ${NOT_ASKED}` });
  assert.throws(() => say(dir, "visual", "note", { unasked: null }), /모르는 항목 unasked/);
  // done after all, the run is whole
  say(dir, "visual", "done", { visual: [{ name: "list", verdict: "unverified" }] });
  assert.equal(statusOf(dir).visual, "done");
  assert.ok(!ledgerChecklist(dir, readEvents(dir).events).some((c) => /건너뜀/.test(c.item)));
});

test("the user's --skip, their own words and a closed web are taken at once, and nothing else is", () => {
  const given = runUpTo("qa", { auto: true, skip: "visual" });
  assert.match(skipOf(given, "visual", "없음"), /이유가 있어야 합니다/);
  assert.equal(skipOf(given, "visual"), "");
  assert.ok(!("unasked" in readEvents(given).events.at(-1)));
  // left out of init, it still stands in the arguments the run kept
  const kept = runUpTo("preflight", { auto: true });
  writeFileSync(join(kept, "task.md"), "--auto --boxes=none --skip=research mock 서버를 더함\n마감일을 더하고 --skip=visual 도 설명함\n");
  assert.match(showOf(kept).now, /--stage research --status skipped --reason "--skip=research"`/);
  assert.equal(skipOf(kept, "research", "사용자 --skip=research"), "");
  for (const stage of ["mock", "visual"]) assert.ok(!showOf(kept).now.includes(`--stage ${stage}`) && skipOf(kept, stage), `${stage} is a word of the task`);
  assert.match(skipOf(runUpTo("preflight", { auto: true }), "research", "사용자 --skip=research"), /받은 --skip: 없음/);
  const web = runUpTo("preflight", { auto: true });
  assert.match(skipOf(web, "research", "작은 작업"), /웹 조사를 정말 할 수 없었으면 까닭에 "웹 조사 불가: <오류>" /);
  assert.match(skipOf(web, "research", "웹 조사 불가: <오류>"), /지금 2번째/, "the form itself is no error");
  assert.equal(skipOf(web, "research", "웹 조사 불가: getaddrinfo ENOTFOUND"), "");
  assert.ok(!("unasked" in readEvents(web).events.at(-1)));
  const asked = runUpTo("plan");
  assert.match(skipOf(asked, "mock"), /--stage mock --status started`\n사용자가 이 단계를 빼라고 했으면 까닭에 사용자 말: "<그 말 그대로>" 를 적음/);
  assert.match(skipOf(asked, "mock", '사용자 말: "<그 말 그대로>"'), /지금 2번째/);
  assert.equal(skipOf(asked, "mock", '사용자 말: "목업은 필요 없어"'), "");
  assert.ok(!("unasked" in readEvents(asked).events.at(-1)));
  const old = runUpTo("plan");
  writeFileSync(join(old, "run.json"), JSON.stringify({ ...readRun(old), gated: undefined }));
  assert.equal(skipOf(old, "mock"), "", "a run from before the gates is not checked");
});

test("a refused end names the one thing to do, with its command: of the stage itself, or of the one still open", () => {
  const dir = runUpTo("build");
  say(dir, "qa", "started");
  assert.match(recordOf(dir, "visual", "done").err, /먼저 할 것은 6\/9 [^\n]*\n\[지금 할 일\] 지금은 6\/9 [^\n]*gate-evidence\.mjs" run /);
  assert.match(recordOf(inPlan(), "plan", "done", judged("ralph-qa")).err, /없는 것: 03-ralph-qa\.md\n\[지금 할 일\] [^\n]*--stage plan --status note --report "<v>\/report\.md"`/, "the verdict it brings is not asked for again");
});

// ── the pictures of the visual stage, one step at a time ─────────────────────

const GAP = /기대 파일 어디에도 없는 글이 목업의 출력 자리에 있음: mock\/list\.html 의 "\[ \] 2 빵"\. 목업에 그대로 보이지 않는 기대 출력: mock\/expected\/bad\.stderr/;
function gapped(auto) {
  const dir = runUpTo("plan", auto ? AUTO_RUN : undefined);
  put(dir, "mock/index.html");
  writeFileSync(join(dir, "mock", "list.html"), "<pre>$ todo list\n[ ] 1 우유\n[ ] 2 빵</pre>");
  expectedFile(dir, "list.stdout", "[ ] 1 우유\n");
  expectedFile(dir, "bad.stderr", "잘못된 날짜\n");
  return dir;
}

test("mock: output no expected file has, or an expected one not shown, is sent back twice, then taken and told to a person", () => {
  for (const auto of [true, false]) {
    const dir = gapped(auto);
    assert.match(startOf(dir, "mock").now, GAP, "before the user is asked");
    for (const nth of [1, 2]) {
      const { err } = recordOf(dir, "mock", "done");
      assert.match(err, GAP);
      assert.match(err, new RegExp(`많아야 2번, 지금 ${nth}번째`));
      assert.equal(/다시 승인받음/.test(err), !auto);
    }
    assert.doesNotMatch(showOf(dir).now, GAP);
    say(dir, "mock", "done");
    const [told] = ledgerChecklist(dir, readEvents(dir).events).filter((c) => /목업과 기대 파일/.test(c.item));
    assert.match(told.why, GAP);
    assert.match(told.why, /실제 출력이 아니고/);
  }
});

test("mock: a mended mock ends at once; the question to the user waits for it as the end does", () => {
  const dir = gapped(false);
  startOf(dir, "mock");
  const err = sink();
  assert.equal(main(["wait", dir, "--ask", "승인할까요?"], sink(), err), 2);
  assert.match(err.text, GAP);
  writeFileSync(join(dir, "mock", "list.html"), "<pre>$ todo list\n[ ] 1 우유\n$ todo add x\n잘못된 날짜</pre>");
  assert.match(ran("wait", dir, "--ask", "승인할까요?").now, /턴을 끝냄/);
  say(dir, "mock", "done");
  assert.ok(!ledgerChecklist(dir, readEvents(dir).events).some((c) => /목업과 기대 파일/.test(c.item)));
});

test("visual: a mock approved with such a gap by an older script is asked to be mended once, then the pictures go on", () => {
  const dir = gapped(false);
  appendFileSync(join(dir, "events.jsonl"), `${JSON.stringify({ t: new Date().toISOString(), stage: "mock", status: "done" })}\n`);
  put(dir, "05-baseline.md");
  say(dir, "build", "note", judged("ralph-reviewer"));
  say(dir, "build", "done", judged("critic"));
  say(dir, "qa", "done", { round: 1, ...judged("ralph-qa") });
  startOf(dir, "visual");
  for (const [name, body] of [["list.stdout", "[ ] 1 우유\n"], ["bad.stderr", "잘못된 날짜\n"]]) writeFileSync(join(dir, "actual", name), body);
  ran("compare", dir);
  const first = ran("frame", dir);
  assert.deepEqual(first.extra, [{ view: "list", line: "[ ] 2 빵" }]);
  assert.match(first.now, GAP);
  assert.match(first.now, /승인 뒤 목업 고침/);
  assert.match(ran("frame", dir).now, /capture\.mjs/);
});

test("visual: compare, the page of the real output, the pictures, the judges, the end; each step hands the next its command", () => {
  const dir = runUpTo("plan");
  put(dir, "mock/index.html");
  writeFileSync(join(dir, "mock", "list.html"), "<pre>$ todo list\n<b>[ ] 1 &lt;우유&gt;</b>\n</pre>");
  for (const [name, body] of [["list.stdout", "[ ] 1 <우유>\n"], ["list.stderr", ""], ["bad.stderr", ""]]) expectedFile(dir, name, body);
  say(dir, "mock", "done");
  put(dir, "05-baseline.md");
  say(dir, "build", "note", judged("ralph-reviewer"));
  say(dir, "build", "done", judged("critic"));
  say(dir, "qa", "done", { round: 1, ...judged("ralph-qa") });
  assert.match(startOf(dir, "visual").now, /compare "/);
  for (const [name, body] of [["list.stdout", "[ ] 1 <두유>\n"], ["list.stderr", ""], ["bad.stderr", "잘못된 날짜\n"]]) writeFileSync(join(dir, "actual", name), body);
  assert.match(ran("compare", dir).now, /DIFF 가 있음[^\n]*chain-ledger\.mjs" frame "[^"]+"` 를 돌림\. [^\n]*\(list\)/);
  assert.match(recordOf(dir, "visual", "done").err, /없는 것: visual 기록\n\[지금 할 일\] [^\n]*chain-ledger\.mjs" frame "/);
  const framed = ran("frame", dir);
  assert.deepEqual([framed.frames, framed.others, framed.notShown], [[{ page: "actual/list.html", shown: ["list.stdout"], changed: ["list.stdout"] }], [], ["bad.stderr"]]);
  assert.equal(readFileSync(join(dir, "actual", "list.html"), "utf8"), "<pre>$ todo list\n<b>[ ] 1 &lt;두유&gt;</b>\n</pre>");
  const run = resolve(dir).replaceAll("\\", "/");
  assert.ok(framed.now.includes(`--out "${run}/visual" --viewport 1280x800 --full mock-list="${run}/mock/list.html" actual-list="${run}/actual/list.html"\` 를 돌려`), framed.now);
  assert.match(framed.now, /종료 코드 3 이면[^\n]*"verdict": "unverified"[^\n]*--stage visual --status done/);
  for (const k of ["mock", "actual"]) writeFileSync(join(dir, "visual", `${k}-list.png`), "PNG");
  const judges = showOf(dir).now;
  assert.match(judges, /새 판정자 3명\(judge#1, judge#2, judge#3\)을 띄움[^\n]*visual\/mock-list\.png, [^\n]*visual\/actual-list\.png\)[^\n]*--stage visual --status note --file "/);
  // one judge of three answered {"name": "judge#3", "score": 100, ...}, was asked again, and the wait for it never ended
  assert.match(judges, /name 은 판정자 번호가 아니라 보기 이름 그대로\. \{"name": "list", "score": <0~100>, "verdict": "<pass\|revise\|fail>", "differences": \[\]\}[^\n]*다시 시키지 않고 받음\(점수나 판정을 지어 채우지 않음\)/);
  say(dir, "visual", "note", { visual: [{ name: "list", verdict: "unverified", note: "판정자 없음" }] });
  assert.match(showOf(dir).now, /--stage visual --status done/);
  // pictures from before the code was worked on again are none of the new pass
  utimesSync(join(dir, "visual", "actual-list.png"), new Date(0), new Date(0));
  assert.match(ran("event", dir, "--stage", "visual", "--status", "started").now, /capture\.mjs|판정자|--status done/);
});

// ── an --auto run that gives a stage up ──────────────────────────────────────

const giveUp = (dir, stage, status = "stopped", extra = {}) => {
  try { say(dir, stage, status, { reason: "lfm 결과 검사가 통과하지 못해 중단", ...extra }); return ""; } catch (e) { assert.ok(e instanceof UsageError, e.stack); return e.message; }
};
const AUTO_RUN = { auto: true };

test("--auto: the interview given up because lfm failed is sent back twice, with the way on inside ultra-interview", () => {
  const dir = runUpTo("research", AUTO_RUN);
  say(dir, "interview", "started");
  const told = giveUp(dir, "interview");
  assert.match(told, /^interview 의 stopped 를 아직 기록하지 않았습니다\.[^\n]*\(02-spec\.md\)[^\n]*멈출 까닭이 아니라/);
  const now = told.split("\n")[1];
  assert.match(now, /^\[지금 할 일\] ultra-interview 를 이미 불렀으면 다시 부르지 않고 이어 함\. [^\n]*masters 에 \{"failed": "<까닭>", "opened": \[[^\n]*아직 부르지 않았으면 지금 할 일 하나: `Skill\("banker:ultra-interview"\)`/);
  const [, script] = /`node "([^"]+)" final "<항목 파일>" --auto --nested`/.exec(now);
  assert.ok(existsSync(script), script);
  assert.match(told, /사용자가 멈추라고 했거나[^\n]*같은 명령을 다시 돌립니다/);
  assert.deepEqual([showOf(dir).overall, showOf(dir).current], ["running", "interview"], "the chain is not over");
  assert.match(told, /돌려보내는 것은 2번까지입니다\(지금 1번째\)/);
  assert.match(giveUp(dir, "interview"), /지금 2번째/);
  assert.equal(giveUp(dir, "interview"), "", "there is an end to it");
  assert.equal(showOf(dir).headline, "STOPPED(모호성 제거: lfm 결과 검사가 통과하지 못해 중단)");
  // the user has it go on: a new try, a new send-back
  say(dir, "interview", "started");
  for (let i = 0; i < 2; i++) assert.match(giveUp(dir, "interview", "failed"), /interview 의 failed 를 아직/);
  assert.equal(giveUp(dir, "interview", "failed"), "");
});

test("--auto: every stage after the preflight is sent back twice for what it has not left, its own next step in hand", () => {
  const cases = { research: /skipped --reason "웹 조사 불가: <오류>"`\. 아니면 [^\n]*deep-research/, plan: /그것부터 마침\. 없으면 [^\n]*oh-my-claudecode:ralplan/, mock: /mock\/index\.html/,
    build: /05-baseline\.md/, qa: /6단계를 1부터 함/, visual: /capture\.mjs" --out "[^"]+\/visual" [^\n]*mock-index="/, trace: /chain-report\.mjs/, share: /미리보기 서버/ };
  for (const [stage, now] of Object.entries(cases)) {
    const dir = runUpTo(STAGE_IDS[STAGE_IDS.indexOf(stage) - 1], AUTO_RUN);
    say(dir, stage, "started");
    for (let i = 0; i < 2; i++) assert.match(giveUp(dir, stage).split("\n")[1], now, stage);
    assert.equal(giveUp(dir, stage), "", stage);
  }
  const unbegun = runUpTo("research", AUTO_RUN);
  assert.match(giveUp(unbegun, "interview"), /\[지금 할 일\] 지금 할 일 하나: `node "[^"]+" event "[^"]+" --stage interview --status started`/);
});

// The run of 2026-12-29 on Windows: rounds 6 to 8 of 5, each fix breaking what the one before had asked for.
test("the critic loop ends with its last round: `now` is the stop, one more is not taken, and a run gone on with counts anew", () => {
  const dir = runUpTo("mock", { ...AUTO_RUN, flags: { max: 2 } });
  const round = (k, result = "ITERATE") => say(dir, "build", "note", { round: k, verdict: { by: "critic", result, seats: [1, 2, 3].map((i) => seat(i, result)) } });
  say(dir, "build", "started");
  put(dir, "05-baseline.md");
  say(dir, "build", "note", judged("ralph-reviewer"));
  round(1);
  assert.match(showOf(dir).now, /`critic#1 2회차`/);
  round(2);
  assert.match(showOf(dir).now, /critic 검토가 최대 2회차를 다 씀\. 더 띄우지 않고[^\n]*--stage build --status stopped --reason[^\n]*chain-final\.mjs/);
  assert.throws(() => round(3), /critic 의 3회차를 기록하지 않았습니다\.\n\[지금 할 일\] critic 검토가 최대 2회차를 다 씀/);
  round(2);
  assert.equal(giveUp(dir, "build"), "");
  say(dir, "build", "started");
  round(3);
  round(4, "APPROVE");
  round(5);
});

test("a stop is taken at once: a loop that came to its end, a stage that left everything, the preflight, a run that asks", () => {
  const at = (last, stage, opts = AUTO_RUN) => { const dir = runUpTo(last, opts); say(dir, stage, "started"); return dir; };
  assert.equal(giveUp(at("mock", "build"), "build", "stopped", { verdict: { by: "critic", result: "STOPPED" } }), "");
  const lost = at("mock", "build");
  say(lost, "build", "note", { verdict: { by: "critic", result: "INCONCLUSIVE" } });
  assert.equal(giveUp(lost, "build"), "");
  assert.equal(giveUp(at("build", "qa"), "qa", "stopped", judged("ralph-qa", "INCONCLUSIVE")), "", "ralph-qa's report is its end");
  const spent = at("build", "qa");
  assert.equal(recordOf(spent, "qa", "stopped", { reason: "한도 소진" }, ["--report", reportAt(reportText("ITERATE", { round: 5 }))]).status, "stopped", "5/5");
  const seen = at("qa", "visual");
  say(seen, "visual", "note", { visual: [{ name: "list", verdict: "revise" }] });
  assert.equal(giveUp(seen, "visual"), "");
  const { dir } = initRun({ base: "runs", cwd: fresh("pre"), rand: "6666", auto: true });
  assert.equal(giveUp(dir, "preflight"), "");
  assert.equal(giveUp(at("research", "interview", {}), "interview"), "", "not --auto");
});

test("--auto: a review with rounds left is not stopped for seats that disagree, whatever report is or is not given", () => {
  const stopped = (dir, stage, flags, extra = {}) => recordOf(dir, stage, "stopped", { reason: "검토자 의견이 앞 회차와 반대. 사용자 결정 필요", ...extra }, flags);
  const at = (last, stage, opts = AUTO_RUN) => { const dir = runUpTo(last, opts); say(dir, stage, "started"); return dir; };
  const plan = (opts) => { const dir = at("interview", "plan", opts); put(dir, "03-plan.md"); say(dir, "plan", "note", judged("banker-plan")); return dir; };
  const rounds = (dir, n) => writeFileSync(join(dir, ".plan-rounds.json"), JSON.stringify(Array.from({ length: n }, (_, i) => ({ out: `/x/ralph-qa.${i + 1}/short.md` }))));
  const none = ["--no-report", "보고를 내기 전에 멈춤"];

  // The run that stopped in round 2 of 5: two rounds prepared, no verdict of either on record.
  const dir = plan();
  rounds(dir, 2);
  const told = stopped(dir, "plan", none);
  assert.equal(told.code, 2);
  assert.match(told.err, /ralph-qa 검토가 2\/5회차라 아직 끝나지 않았습니다\. 검토자끼리 의견이 다르거나/);
  assert.match(told.err, /\n정하는 규칙: 명세의 수용 기준이 먼저임\.[^\n]*가장 좁은 안[^\n]*요청한 것을 덜 받는다는 뜻이 아님[^\n]*모두 받음[^\n]*02-spec\.md 의 "요청 밖에서 정한 것" 절[^\n]*새 번호의 수용 기준/);
  const [, script] = /\[지금 할 일\] [^\n]*`node "([^"]+seat-run\.mjs)" verdicts --max 5 --iter <회차> --from "<d>"`[^\n]*1회차 \/x\/ralph-qa\.1, 2회차 \/x\/ralph-qa\.2[^\n]*3회차를 돎\. short\.md 는 `node "[^"]+chain-plan\.mjs"/.exec(told.err);
  assert.ok(existsSync(script), script);
  assert.doesNotMatch(told.err, /--no-report/, "not the way out it took");
  assert.equal(stopped(dir, "plan", none).code, 2);
  rounds(dir, 3);
  assert.deepEqual([stopped(dir, "plan", none).code, stopped(dir, "plan", none).code], [2, 2], "a new round is counted anew");
  assert.equal(showOf(dir).overall, "running");
  assert.equal(stopped(dir, "plan", none).status, "stopped", "there is an end to it");

  const waiting = reportText("ITERATE", { round: 2 }).replace(/^판정: .*$/m, "판정: ITERATE(사용자 결정 대기) - 검토자끼리 다름");
  assert.match(stopped(plan(), "plan", ["--report", reportAt(waiting)]).err, /2\/5회차라/, "nor by --user-decides");
  const three = plan({ ...AUTO_RUN, flags: { max: 2 } });
  rounds(three, 2);
  assert.match(stopped(three, "plan", none).err, /보고 원문을 넣습니다[^\n]*verdicts/, "--max=2 is used up: the report is asked for once");
  assert.equal(stopped(three, "plan", none).status, "stopped");

  for (const [last, stage, by] of [["mock", "build", "critic"], ["build", "qa", "ralph-qa"]]) {
    const run = at(last, stage);
    say(run, stage, "note", { round: 1, verdict: { by, result: "ITERATE", ...(by === "critic" ? { seats: [1, 2, 3].map((i) => seat(i, "ITERATE")) } : {}) } });
    assert.match(stopped(run, stage).err, new RegExp(`${stage} 의 stopped 를 기록하지 않았습니다[^\\n]*${by} 검토가 1/5회차[^]*정하는 규칙`), stage);
  }
  const asks = plan({});
  rounds(asks, 2);
  assert.equal(stopped(asks, "plan", none).status, "stopped", "a run that asks may end where the user is");
});

// The run of 2026-12-30 on Windows (269w): the seats had approved in round 2, and "the clean-up has not been run yet" was taken
// as the cause of the stop, since round 1 had used up the one send-back.
test("--auto: with the judge's approval in, only commands are left: a stop is sent back twice at that step, whatever the rounds before it used up", () => {
  const at = (last, stage, opts = AUTO_RUN) => { const dir = runUpTo(last, opts); say(dir, stage, "started"); return dir; };
  const round = (dir, k, result) => say(dir, "build", "note", { round: k, verdict: { by: "critic", result, seats: [1, 2, 3].map((i) => seat(i, result)) } });
  const NOT_YET = /남은 것은 지금 이 턴에서 부를 수 있는 명령뿐입니다\. 아직 하지 않았다는 것은 멈출 까닭이 아니라, 지금 할 일입니다/;
  const build = at("mock", "build", { ...AUTO_RUN, flags: { max: 2 } });
  put(build, "05-baseline.md");
  round(build, 1, "ITERATE");
  assert.match(giveUp(build, "build"), /critic 검토가 1\/2회차/);
  round(build, 2, "APPROVE");
  for (const n of [1, 2]) assert.match(giveUp(build, "build"), new RegExp(`${NOT_YET.source}[^]*2번까지입니다\\(지금 ${n}번째\\)`), "approved in the last round");
  say(build, "build", "note", judged("ralph-reviewer"));
  for (let i = 0; i < 2; i++) assert.match(giveUp(build, "build"), /\(done 기록\)[^]*--stage build --status done/, "the next step counts anew");
  assert.equal(giveUp(build, "build"), "", "there is an end to it");

  const opts = { ...AUTO_RUN };
  const ready = {
    interview: () => { const dir = at("research", "interview", opts); put(dir, "02-spec.md"); return dir; },
    plan: () => { const dir = at("interview", "plan", opts); put(dir, "03-plan.md"); say(dir, "plan", "note", judged("banker-plan")); say(dir, "plan", "note", judged("ralph-qa")); return dir; },
    mock: () => { const dir = at("plan", "mock", opts); put(dir, "mock/index.html"); return dir; },
    qa: () => { const dir = at("build", "qa", opts); say(dir, "qa", "note", judged("ralph-qa")); return dir; },
    visual: () => { const dir = at("qa", "visual", opts); say(dir, "visual", "note", { visual: [{ name: "list", verdict: "unverified" }] }); return dir; },
    trace: () => at("visual", "trace", opts), share: () => at("trace", "share", opts),
  };
  for (const runtime of ["claude", "codex"]) for (const [stage, begin] of Object.entries(ready)) {
    opts.runtime = runtime;
    const dir = begin();
    for (let i = 0; i < 2; i++) assert.match(giveUp(dir, stage), new RegExp(`${NOT_YET.source}[^]*--stage ${stage} --status done`), stage);
    assert.equal(giveUp(dir, stage), "", stage);
  }
  const failed = ready.qa();
  say(failed, "qa", "note", { tests: [{ where: "local:tests", os: "linux", status: "fail", tests: 3, pass: 2, fail: 1, log: "x" }] });
  assert.equal(giveUp(failed, "qa"), "", "a failure on record is a cause");
  for (const runtime of ["claude", "codex"]) {
    const seats = at("mock", "build", { ...AUTO_RUN, runtime });
    put(seats, "05-baseline.md");
    say(seats, "build", "note", judged("ralph-reviewer"));
    assert.match(showOf(seats).now, runtime === "codex" ? /기록하기 전에 `followup_task` 로 이어 물어 받은 답은 1회차의 답으로 세어/ : /`SendMessage` 로 이어 물어도 받음\. 이어 물을 때는 그 말의 첫 줄을 `critic#<i> 2회차` 로 씀/, "said before a seat is started");
    const ended = runUpTo("build", { ...AUTO_RUN, runtime });
    for (const n of [1, 2]) assert.match(giveUp(ended, "build"), new RegExp(`build 는 이미 끝난 단계입니다[^]*\\[지금 할 일\\] 지금은 6/9[^]*--stage qa --status started[^]*지금 ${n}번째`), "the next stage, not the ended one again");
    assert.equal(giveUp(ended, "build"), "");
  }
});

test("--auto: ralph-qa's handoff says how to settle seats that disagree", () => {
  const dir = runUpTo("interview", AUTO_RUN);
  say(dir, "plan", "started");
  assert.doesNotMatch(showOf(dir).handoff, /정하는 규칙/, "ralplan has none of it");
  put(dir, "03-plan.md");
  say(dir, "plan", "note", judged("banker-plan"));
  assert.match(showOf(dir).handoff, /묻거나 멈추지 않고, 한도가 남았으면 정해서 다음 회차를 돈다\. 정하는 규칙:/);
});

test("a run folder from before the gates is not checked", () => {
  const { dir } = initRun({ base: "runs", cwd: fresh("ungated"), rand: "8888" });
  const meta = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  delete meta.gated;
  writeFileSync(join(dir, "run.json"), JSON.stringify(meta));
  say(dir, "qa", "done");
  assert.equal(lines(dir), 1);
});

// ── a finished stage opened again: only what came after it counts ────────────

const nextOf = (dir, stage, status) => ran("event", dir, "--stage", stage, "--status", status).next;
const statusOf = (dir) => Object.fromEntries(showOf(dir).stages.map((s) => [s.id, s.status]));
const NO_QA = /없는 것: (?:03-ralph-qa\.md|qa\/ralph-qa-r<k>\.md), ralph-qa 의 APPROVE 판정$/m;

test("a reopened qa ends only on a verdict given after it, which a resume keeps, and the visual review is done again", () => {
  const dir = runUpTo("qa");
  say(dir, "visual", "started");
  say(dir, "visual", "note", { visual: [{ name: "list", verdict: "revise", score: 71 }] });
  assert.match(nextOf(dir, "qa", "started"), /^6\/9 OS 시험과 합의 검증: gate-evidence, 박스, ralph-qa\. 아직 없는 것: qa\/ralph-qa-r<k>\.md, ralph-qa 의 APPROVE 판정$/);
  assert.throws(() => say(dir, "qa", "done"), NO_QA);
  say(dir, "qa", "note", { round: 2, ...judged("ralph-qa") });
  assert.match(nextOf(dir, "qa", "started"), /아직 없는 것: done 기록$/, "a start after compaction keeps the new verdict");
  say(dir, "qa", "done");
  assert.throws(() => say(dir, "visual", "done"), /없는 것: visual 기록$/m, "the pictures of the old code do not count");
  say(dir, "visual", "done", { visual: [{ name: "list", verdict: "unverified" }] });
});

test("a stage that never ended keeps its verdict when a resume starts it again", () => {
  const dir = runUpTo("build");
  say(dir, "qa", "started");
  say(dir, "qa", "note", judged("ralph-qa"));
  say(dir, "qa", "started");
  say(dir, "qa", "done");
  assert.equal(statusOf(dir).qa, "done");
});

test("--from=build takes back the ends after it: the old qa, visual, trace and share do not make the run 완료", () => {
  const dir = runUpTo("share");
  assert.match(nextOf(dir, "build", "started"), /^5\/9 구현: .*아직 없는 것: ralph-reviewer 의 APPROVE 판정, critic 의 APPROVE 판정$/);
  assert.throws(() => say(dir, "build", "done", judged("critic")), /없는 것: ralph-reviewer 의 APPROVE 판정$/m);
  say(dir, "build", "note", judged("ralph-reviewer"));
  say(dir, "build", "done", judged("critic"));
  assert.deepEqual([showOf(dir).current, showOf(dir).overall], ["qa", "running"]);
  assert.equal(showOf(dir).headline, "STOPPED(OS 시험과 합의 검증, 시각 검토, 과정 시각화, 결과 공유 건너뜀)");
  assert.throws(() => say(dir, "share", "done"), /먼저 할 것은 6\/9/);
  assert.throws(() => say(dir, "qa", "done"), NO_QA);
  say(dir, "qa", "done", judged("ralph-qa"));
  assert.throws(() => say(dir, "visual", "done"), /없는 것: visual 기록$/m);
  say(dir, "visual", "done", { visual: [{ name: "list", verdict: "unverified" }] });
  assert.match(nextOf(dir, "trace", "started"), /아직 없는 것: 이 단계를 다시 한 뒤의 done 기록$/);
  say(dir, "trace", "done");
  say(dir, "share", "done");
  assert.equal(showOf(dir).headline, "완료");
});

test("a build ended again without a start is new work too; a new approval of the mock alone is not", () => {
  const dir = runUpTo("share");
  say(dir, "mock", "done");
  assert.equal(showOf(dir).headline, "완료");
  say(dir, "build", "note", judged("ralph-reviewer"));
  say(dir, "build", "done", judged("critic"));
  assert.equal(showOf(dir).current, "qa");
});

test("--from=plan needs both judges again and the mock approved again; a skipped stage stays skipped", () => {
  const dir = runUpTo("plan", { skip: "mock" });
  say(dir, "mock", "skipped", { reason: "--skip=mock" });
  assert.match(nextOf(dir, "plan", "started"), /아직 없는 것: 03-ralph-qa\.md, ralplan 또는 banker-plan 의 APPROVE 판정, ralph-qa 의 APPROVE 판정$/);
  say(dir, "plan", "note", judged("banker-plan"));
  assert.throws(() => say(dir, "plan", "done"), NO_QA);
  say(dir, "plan", "done", judged("ralph-qa"));
  assert.deepEqual([statusOf(dir).mock, showOf(dir).current], ["skipped", "build"]);
  const full = runUpTo("build");
  say(full, "plan", "started");
  say(full, "plan", "note", judged("banker-plan"));
  say(full, "plan", "done", judged("ralph-qa"));
  assert.throws(() => say(full, "build", "started"), /먼저 할 것은 4\/9 목업: 목업과 승인\. 아직 없는 것: 이 단계를 다시 한 뒤의 done 기록$/m);
});

// ── expected output after the mock's approval ────────────────────────────────

const expectedFile = (dir, name, body) => writeFileSync(join(dir, "mock", "expected", name), body);
function approvedRun() {
  const dir = runUpTo("mock");
  mkdirSync(join(dir, "mock", "expected", "web"));
  for (const [name, body] of [["a.stdout", "a\n"], ["a.stderr", "\n"], ["web/home.json", "{}"]]) expectedFile(dir, name, body);
  writeFileSync(join(dir, "mock", "index.html"), "<pre>a</pre>");
  return { dir, approved: say(dir, "mock", "done") };
}
function toVisual(dir) {
  put(dir, "05-baseline.md");
  say(dir, "build", "note", judged("ralph-reviewer"));
  say(dir, "build", "done", judged("critic"));
  say(dir, "qa", "done", judged("ralph-qa"));
  if (readdirSync(join(dir, "mock", "expected")).length) ran("compare", dir);
  return say(dir, "visual", "done", { visual: [{ name: "home", verdict: "unverified" }] });
}
const items = (dir) => expectedChecklist(dir, readEvents(dir).events);

test("the mock's end keeps each expected file's sha256; the visual end names what changed, went or came after it", () => {
  const { dir, approved } = approvedRun();
  assert.deepEqual(approved.expected, { "mock/expected/a.stderr": sha("\n"), "mock/expected/a.stdout": sha("a\n"), "mock/expected/web/home.json": sha("{}") });
  expectedFile(dir, "a.stderr", "");
  rmSync(join(dir, "mock", "expected", "web", "home.json"));
  expectedFile(dir, "b.code", "0");
  const changed = [{ path: "mock/expected/a.stderr", how: "바뀜" }, { path: "mock/expected/web/home.json", how: "지워짐" }, { path: "mock/expected/b.code", how: "더해짐" }];
  assert.deepEqual(toVisual(dir).expectedChanged, changed);
  assert.deepEqual(items(dir).map((c) => c.ref), changed.map((c) => c.path));
  for (const c of items(dir)) assert.match(c.why, /까닭이 기록되지 않음$/);
  say(dir, "visual", "note", { checklist: [{ item: EXPECTED_ITEM, why: "편집 도구가 남긴 줄바꿈", ref: "mock/expected/a.stderr" }] });
  assert.equal(items(dir)[0].why, "mock/expected/a.stderr 바뀜. 의도한 차이: 편집 도구가 남긴 줄바꿈");
  expectedFile(dir, "a.stderr", "\n");
  assert.equal(items(dir).length, 3, "putting a file back after the comparison does not take its line away");
  say(dir, "mock", "done");
  assert.deepEqual(items(dir), [], "a new approval starts over");
});

test("unchanged expected files leave nothing to report, and a change after the visual end is still found", () => {
  const { dir } = approvedRun();
  assert.deepEqual(toVisual(dir).expectedChanged, []);
  assert.deepEqual(items(dir), []);
  expectedFile(dir, "a.stdout", "b\n");
  assert.deepEqual(items(dir).map((c) => c.ref), ["mock/expected/a.stdout"]);
});

test("what a file manager leaves in the folder is no expected file; any other dot file is", () => {
  const { dir } = approvedRun();
  for (const name of [".DS_Store", "web/Thumbs.db", "Desktop.ini", ".env.stdout"]) expectedFile(dir, name, "x");
  assert.deepEqual(toVisual(dir).expectedChanged, [{ path: "mock/expected/.env.stdout", how: "더해짐" }]);
});

test("the state folders of OMC, OMX and git are no expected output, not even when an older record of the approval names them", () => {
  const { dir } = approvedRun();
  for (const name of [".omc", ".omx", ".git"]) {
    mkdirSync(join(dir, "mock", "expected", name, "state"), { recursive: true });
    expectedFile(dir, `${name}/state/agent-replay-1.jsonl`, "{}");
  }
  const log = join(dir, "events.jsonl");
  writeFileSync(log, readEvents(dir).events.map((e) => `${JSON.stringify(e.expected ? { ...e, expected: { ...e.expected, "mock/expected/.omc/state/old.jsonl": "0" } } : e)}\n`).join(""));
  assert.deepEqual(toVisual(dir).expectedChanged, []);
  assert.deepEqual(items(dir), []);
});

test("a run whose mock ended without the hashes is not compared, and an event cannot carry its own", () => {
  const { dir } = approvedRun();
  const log = join(dir, "events.jsonl");
  writeFileSync(log, readEvents(dir).events.map(({ expected, ...e }) => `${JSON.stringify(e)}\n`).join(""));
  expectedFile(dir, "a.stdout", "b\n");
  assert.equal(toVisual(dir).expectedChanged, undefined);
  assert.deepEqual(items(dir), []);
  assert.throws(() => say(dir, "mock", "done", { expected: {} }), UsageError);
});

// ── the comparison of the visual stage ───────────────────────────────────────

test("the ledger compares by itself and takes no other record of it: a difference stands as one", () => {
  const { dir } = approvedRun();
  const refused = recordOf(dir, "visual", "note", { tests: [{ where: "compare:cli", status: "pass", tests: 3, pass: 3, fail: 0 }] });
  assert.deepEqual([refused.code, refused.added], [2, 0]);
  assert.match(refused.err, /손으로 기록하지 않습니다\.\n\[지금 할 일\][^\n]*chain-ledger\.mjs" compare "/);
  put(dir, "05-baseline.md");
  say(dir, "build", "note", judged("ralph-reviewer"));
  say(dir, "build", "done", judged("critic"));
  say(dir, "qa", "done", { round: 2, ...judged("ralph-qa") });
  assert.match(startOf(dir, "visual").now, /7단계 1대로 실제 출력을 `[^`]*\/actual\/`[^\n]*compare "[^"]+"`/);
  assert.throws(() => say(dir, "visual", "done", { visual: [{ name: "home", verdict: "unverified" }] }), /없는 것: compare 기록$/m);
  for (const [name, body] of [["a.stdout", "b\n"], ["a.stderr", "\n"]]) writeFileSync(join(dir, "actual", name), body);
  const first = ran("compare", dir);
  assert.deepEqual(first.tests.map((t) => [t.where, t.status, t.pass, t.fail, t.log]), [["compare:a", "fail", 1, 1, "visual/compare-r2.md"], ["compare:web/home", "fail", 0, 1, "visual/compare-r2.md"]]);
  assert.equal(readFileSync(join(dir, "visual", "compare-r2.md"), "utf8"), `${first.lines.join("\n")}\n`);
  assert.match(first.now, /대조에 DIFF 가 있음\(visual\/compare-r2\.md\)\. 결함이면 고친 뒤 `node "[^"]+" event "[^"]+" --stage qa --status started` [^\n]*chain-ledger\.mjs" frame "/);
  assert.match(ran("frame", dir).now, /대조에 DIFF 가 있음\(visual\/compare-r2\.md\)\. 결함이면 고친 뒤 `node "[^"]+" event "[^"]+" --stage qa --status started` [^\n]*capture\.mjs" --out /);
  mkdirSync(join(dir, "actual", "web"));
  writeFileSync(join(dir, "actual", "web", "home.json"), "{ }");
  writeFileSync(join(dir, "actual", "a.stdout"), "a\n");
  assert.deepEqual(ran("compare", dir).tests.map((t) => t.status), ["pass", "pass"]);
  assert.equal(say(dir, "visual", "done", { visual: [{ name: "home", verdict: "unverified" }] }).status, "done");
});

test("nothing expected is nothing to compare, and a run from before the command is not asked for it", () => {
  const dir = runUpTo("qa");
  const err = sink();
  assert.equal(main(["compare", dir], sink(), err), 2);
  assert.match(err.text, /기대 파일이 없어/);
  const old = approvedRun().dir;
  const meta = readRun(old);
  delete meta.compares;
  writeFileSync(join(old, "run.json"), JSON.stringify(meta));
  assert.equal(recordOf(old, "visual", "note", { tests: [{ where: "compare:cli", status: "pass" }] }).status, "note");
  writeFileSync(join(dir, "mock", "expected", "a.ignore.json"), "[]");
  assert.equal(main(["compare", dir], sink(), sink()), 2, "a list of ignored fields alone is no output");
  assert.equal(say(dir, "visual", "done", { visual: [{ name: "home", verdict: "unverified" }] }).status, "done");
});

// ── mock pages after the mock's approval ─────────────────────────────────────

const page = (dir, name, body) => writeFileSync(join(dir, "mock", name), body);
function approvedPages() {
  const dir = runUpTo("mock");
  page(dir, "cli-due.html", "(저장됨)");
  return { dir, approved: say(dir, "mock", "done") };
}
const mockEntry = (ref, why = "명령 이름을 잘못 적음") => ({ checklist: [{ item: MOCK_ITEM, why, ref }] });
const visualEnd = (dir, extra = {}) => say(dir, "visual", "done", { visual: [{ name: "due", verdict: "unverified" }], ...extra });

test("the mock's end keeps each page's sha256; a page changed, removed or added since stops the visual end until it is explained", () => {
  const { dir, approved } = approvedPages();
  assert.deepEqual(approved.mocks, { "mock/cli-due.html": sha("(저장됨)"), "mock/index.html": sha("x\n") });
  page(dir, "cli-due.html", "");
  assert.throws(() => toVisual(dir), (e) => e instanceof UsageError && /mock\/cli-due\.html\(바뀜\)\. .*되돌리고.*"item": "승인 뒤 목업 고침".*mock 의 done 을 먼저/.test(e.message));
  assert.throws(() => visualEnd(dir, mockEntry("mock/index.html")), /cli-due/, "a reason for another page does not count");
  assert.throws(() => visualEnd(dir, mockEntry("mock/cli-due.html", " ")), /cli-due/, "an empty reason does not count");
  rmSync(join(dir, "mock", "index.html"));
  page(dir, "new.html", "n");
  say(dir, "visual", "note", mockEntry("mock/cli-due.html"));
  assert.throws(() => visualEnd(dir), /목업: mock\/index\.html\(지워짐\), mock\/new\.html\(더해짐\)\. /);
  put(dir, "mock/index.html");
  rmSync(join(dir, "mock", "new.html"));
  assert.deepEqual(visualEnd(dir).mocksChanged, [{ path: "mock/cli-due.html", how: "바뀜" }]);
  assert.deepEqual(items(dir), [{ item: MOCK_ITEM, ref: "mock/cli-due.html", why: "mock/cli-due.html 바뀜. 고친 까닭: 명령 이름을 잘못 적음" }]);
});

test("a page put back, one explained in the end itself and one approved again all let the visual stage end", () => {
  const { dir } = approvedPages();
  page(dir, "cli-due.html", "");
  assert.throws(() => toVisual(dir), UsageError);
  page(dir, "cli-due.html", "(저장됨)");
  assert.deepEqual(visualEnd(dir).mocksChanged, []);
  page(dir, "cli-due.html", "");
  assert.equal(visualEnd(dir, mockEntry("mock\\cli-due.html")).mocksChanged.length, 1);
  say(dir, "mock", "done");
  assert.deepEqual(visualEnd(dir).mocksChanged, []);
  assert.deepEqual(items(dir), []);
});

test("a run whose mock ended before the pages were hashed still ends, and still compares its expected files", () => {
  const { dir } = approvedPages();
  const log = join(dir, "events.jsonl");
  writeFileSync(log, readEvents(dir).events.map(({ mocks, ...e }) => `${JSON.stringify(e)}\n`).join(""));
  page(dir, "cli-due.html", "");
  const end = toVisual(dir);
  assert.deepEqual([end.mocksChanged, end.expectedChanged], [undefined, []]);
  assert.deepEqual(items(dir), []);
  assert.throws(() => say(dir, "mock", "done", { mocks: {} }), UsageError);
});

// ── the first command, the one thing to do now, and code changed before the build ─

const chainRepo = (name) => {
  const cwd = repo(name);
  return { cwd, begin: (...args) => initCli(["--exclude", ...args], cwd, ".omc/ultra-chain") };
};
const eventOf = (dir, stage, status, ...more) => {
  const out = sink(), err = sink();
  const code = main(["event", dir, "--stage", stage, "--status", status, ...more], out, err);
  return { code, err: err.text, json: code === 0 ? JSON.parse(out.text) : null };
};
test("a recorded .event.json is spent: gone after a record, kept after a refusal, and its text goes into no other stage", () => {
  const dir = runUpTo("mock");
  const file = join(dir, ".event.json");
  const body = { summary: "구현 끝", artifacts: [{ path: "05-baseline.md" }] };
  const write = (to = file, what = body) => writeFileSync(to, JSON.stringify(what));
  say(dir, "build", "started");
  write();
  assert.equal(eventOf(dir, "build", "done", "--file", file).code, 2, "the baseline and the verdicts are not there");
  assert.ok(existsSync(file), "a refused file stays to be put right");
  put(dir, "05-baseline.md");
  say(dir, "build", "note", judged("ralph-reviewer"));
  say(dir, "build", "note", judged("critic"));
  const done = eventOf(dir, "build", "done", "--file", file);
  assert.equal(done.code, 0, done.err);
  assert.ok(!existsSync(file));
  assert.ok(!("from" in done.json), "the hash is the ledger's own");
  const none = eventOf(dir, "qa", "note", "--file", file);
  assert.equal(none.code, 1);
  assert.match(none.err, /\.event\.json 이 없습니다\. 기록에 쓴 파일은 스크립트가 지우니, 이번 기록의 내용으로 새로 쓴 뒤/);
  // As if the removal had failed (a file held open on Windows), under the same name or another.
  const other = join(dir, "mine.json");
  for (const to of [file, other]) {
    write(to, { stage: "qa", ...body });
    const again = eventOf(dir, "qa", "note", "--file", to);
    assert.equal(again.code, 2);
    assert.match(again.err, /--file 의 내용은 build 단계에 이미 기록한 것입니다\. qa 단계의 내용으로 새로 써서/);
  }
  write(other, { summary: "시험 끝" });
  assert.equal(eventOf(dir, "qa", "note", "--file", other).code, 0);
  assert.ok(existsSync(other), "a file of another name is the user's");
  const outside = join(fresh("else"), ".event.json");
  write(outside, { summary: "시험 끝 2" });
  assert.equal(eventOf(dir, "qa", "note", "--file", outside).code, 0);
  assert.ok(existsSync(outside), "nor is one outside the run folder removed");
});

test("a stage takes only its own judges, tests and views: the build's critic is no verdict of qa, the views none of trace", () => {
  const dir = runUpTo("visual");
  const refused = (stage, extra) => assert.throws(() => appendEvent(dir, { stage, status: "note", ...extra }), (e) => e instanceof UsageError && /이 단계의 내용으로 새로 써서 기록하십시오$/.test(e.message), `${stage} ${JSON.stringify(extra).slice(0, 60)}`);
  const tests = [{ where: "local", status: "pass" }], visual = [{ name: "list", verdict: "unverified" }];
  for (const [stage, by] of [["qa", "critic"], ["qa", "ralph-reviewer"], ["plan", "critic"], ["visual", "critic"], ["visual", "ralph-qa"], ["mock", "ralplan"], ["trace", "critic"], ["share", "someone"]]) refused(stage, { verdict: { by, result: "INCONCLUSIVE" } });
  for (const stage of ["preflight", "plan", "trace", "share"]) refused(stage, { tests });
  for (const stage of ["qa", "trace", "share"]) refused(stage, { visual });
  say(dir, "trace", "note", { tests: [], visual: [] });
  for (const stage of ["build", "qa", "visual"]) say(dir, stage, "note", { tests });
  say(dir, "visual", "note", { visual, verdict: { by: "판정자", result: "INCONCLUSIVE" } });
});

// The command between backquotes in `now`, run as it is written, by a shell as the model would.
const runNow = (now) => {
  const command = /`(node "[^`]+)`/.exec(now)[1];
  const r = spawnSync(command, { shell: true, encoding: "utf8" });
  assert.equal(r.status, 0, `${command}\n${r.stderr}`);
  return JSON.parse(r.stdout);
};
// `now` at the head, and the same thing in short at the end, for an output cut with head or with tail.
const bothEnds = (json) => {
  const keys = Object.keys(json), short = json.nowAgain.replace(/ \(줄인 글\. 전문은 맨 앞의 now\)$/, "");
  assert.deepEqual([keys[0], keys[keys.length - 1]], ["now", "nowAgain"]);
  assert.ok(short && json.now.includes(short), "a piece of now itself");
  assert.equal(short.includes("`"), json.now.slice(Math.max(0, json.now.indexOf("할 일 하나: "))).includes("`"), "with its command");
  assert.equal((short.split("`").length - 1) % 2, 0, "and the command is whole");
};

test("init is the whole first step: it checks the folder, records the preflight's start and begins with one thing to do", { skip: !hasGit }, () => {
  const { cwd, begin } = chainRepo("first");
  const { json, meta } = begin();
  bothEnds(json);
  assert.match(json.now, /^지금은 0\/9 사전 점검\. 작은 작업이어도 제품 코드는 build 의 started 를 기록한 뒤에만 고침\. 지금 할 일 하나: 파일 도구로 `[^`]+\/task\.md` 를 씀/);
  assert.deepEqual(readEvents(json.dir).events.map((e) => [e.stage, e.status]), [["preflight", "started"]]);
  assert.deepEqual(meta.tree, { commit: meta.baseCommit, files: {} });
  mkdirSync(join(cwd, "sub"));
  for (const [where, why] of [[join(cwd, "sub"), /하위 폴더 sub\//], [fresh("plain"), /not a git repository/]]) {
    const r = initCli([], where, "runs");
    assert.equal(r.code, 2);
    assert.match(r.err, why);
    assert.match(r.err, /코드를 고치지 말고 멈춰/);
    assert.ok(!existsSync(join(where, "runs")), "nothing is made there");
  }
});

// The flag line of three Codex sessions (147r, 195x, 212rx), as each handed it to init.
const SAID = ["init", "--base", ".omx/ultra-chain", "--runtime", "codex", "--exclude", "--auto", "--skip=research", "--boxes=none"];
const cliAt = (cwd, argv) => {
  const out = sink(), err = sink(), prev = process.cwd();
  process.chdir(cwd);
  try {
    const code = main(argv, out, err);
    const json = code === 0 ? JSON.parse(out.text) : null;
    return { code, err: err.text, json, meta: json?.dir ? JSON.parse(readFileSync(join(json.dir, "run.json"), "utf8")) : null };
  } finally {
    process.chdir(prev);
  }
};
const runsIn = (cwd) => (existsSync(join(cwd, ".omx/ultra-chain")) ? readdirSync(join(cwd, ".omx/ultra-chain")) : []);

test("init takes the user's whole flag line, keeps what later stages work by, and those stages say it again", { skip: !hasGit }, () => {
  const { code, err, json, meta } = cliAt(repo("said"), SAID);
  assert.equal(code, 0, err);
  assert.deepEqual([meta.auto, meta.skip, meta.runtime, meta.flags], [true, ["research"], "codex", { boxes: "none" }]);
  assert.match(json.todo[0], /플래그: --auto --skip=research --boxes=none\. 테스트박스 점검\(0단계 6\)은 건너뜀$/);
  assert.match(json.todo[6], /받은 플래그: --boxes=none\(박스 시험은 하지 않고 그 까닭을 기록함\)$/);
  put(json.dir, "task.md");
  assert.match(showOf(json.dir).now, /summary 에 적을 플래그: --auto --skip=research --boxes=none/);
  const seats = { max: 3, codex: true, gemini: "gemini-3-pro" };
  const plan = runUpTo("interview", { flags: seats });
  say(plan, "plan", "started");
  assert.match(showOf(plan).now, /받은 플래그: --codex --gemini=gemini-3-pro --max=3$/);
  say(plan, "plan", "note", judged("ralplan"));
  put(plan, "03-plan.md");
  assert.match(showOf(plan).now, /--lens=plan --agents=3 --max=3 와 /);
  const qa = runUpTo("build", { flags: { boxes: "win,mac" } });
  say(qa, "qa", "started");
  assert.match(showOf(qa).now, /받은 플래그: --boxes=win,mac$/);
});

test("init: every flag of the argument-hint, with `=` or a space, and no flag beside them", { skip: !hasGit }, () => {
  const hint = /^argument-hint: "(.*)"$/m.exec(readFileSync(new URL("../SKILL.md", import.meta.url), "utf8"))[1];
  assert.deepEqual([...new Set(hint.match(/--[a-z-]+/g))].sort(), [...SKILL_FLAGS].sort());
  const cwd = repo("flags"), base = SAID.slice(0, 6);
  const got = (...args) => { const r = cliAt(cwd, [...base, ...args]); assert.equal(r.code, 0, `${args.join(" ")}: ${r.err}`); return r.meta; };
  const whole = { boxes: "win,mac", max: 7, codex: "gpt-6", gemini: true, opencode: "openai/gpt-6" };
  const tight = got("--agents=4", "--codex=gpt-6", "--gemini", "--opencode=openai/gpt-6", "--boxes=win,mac", "--skip=mock,visual", "--auto", "--max=7");
  const loose = got("--agents", "4", "--codex", "gpt-6", "--gemini", "--opencode", "openai/gpt-6", "--boxes", "win, mac", "--skip", "mock,visual", "--auto", "--max", "7");
  for (const meta of [tight, loose]) assert.deepEqual([meta.agents, meta.skip, meta.auto, meta.flags], [4, ["mock", "visual"], true, whole]);
  assert.deepEqual(got("--codex", "할 일 목록에 마감일 더하기").flags, { codex: true }, "the task is no model");
  assert.deepEqual(got("--codex", "todo", "add").flags, { codex: true });
  assert.deepEqual(got("--boxes=None", "--auto=true").flags, { boxes: "none" });
  assert.deepEqual(got().flags, {});
});

test("init: a wrong value says the right form and makes no run; it is the user's to change, so no next command", { skip: !hasGit }, () => {
  const cwd = repo("wrong");
  for (const [args, want] of [[["--boxes=none,win"], /all, none, 또는/], [["--boxes=win mac"], /쉼표로 이은/], [["--boxes="], /--boxes=win,mac/], [["--boxes"], /값이 없습니다.*all, none/], [["--max=0"], /1~99 정수/], [["--max", "x"], /1~99 정수/],
    [["--codex="], /모델 이름 하나/], [["--skip=plan"], /research, mock, visual/], [["--auto=maybe"], /값을 주지 않습니다/], [["--agents", "18"], /--agents/]]) {
    const r = cliAt(cwd, [...SAID.slice(0, 6), ...args]);
    assert.equal(r.code, 2, args.join(" "));
    assert.match(r.err, want, args.join(" "));
    assert.doesNotMatch(r.err, /\[지금 할 일\]/, args.join(" "));
  }
  assert.deepEqual(runsIn(cwd), []);
});

test("init: an option of nobody's comes back with the same command without it, which runs; outside a root there is none", { skip: !hasGit }, () => {
  const cwd = repo("unknown");
  const r = cliAt(cwd, [...SAID, "--codex=gpt-6", "--fast", "--depth", "3", "할 일"]);
  assert.equal(r.code, 2);
  assert.match(r.err, /모르는 옵션 --fast --depth\. 이 스킬이 받는 플래그: [^\n]*--boxes[^\n]*\n\[지금 할 일\] 멈추지 않고/);
  assert.deepEqual(runsIn(cwd), []);
  const [, args] = /`node "[^"]+chain-ledger\.mjs" (init [^`]+)`/.exec(r.err);
  const again = cliAt(cwd, args.split(" ").map((x) => x.replace(/^"|"$/g, "")));
  assert.equal(again.code, 0, again.err);
  assert.deepEqual([again.meta.runtime, again.meta.auto, again.meta.skip, again.meta.flags], ["codex", true, ["research"], { boxes: "none", codex: "gpt-6" }]);
  assert.match(cliAt(cwd, ["init", "--auto"]).err, /--base 가 필요합니다\n\[지금 할 일\]/);
  const outside = cliAt(fresh("outside"), [...SAID, "--fast"]);
  assert.match(outside.err, /코드를 고치지 말고 멈춰/);
  assert.doesNotMatch(outside.err, /\[지금 할 일\]/);
});

test("init: --run and --from make no new run but name the commands of a resume", { skip: !hasGit }, () => {
  const cwd = repo("resume flags");
  const none = cliAt(cwd, [...SAID, "--from=plan"]);
  assert.match(none.err, /--from 에는 --run=<실행 폴더>[^\n]*사용자에게 알리고 멈추십시오\n$/);
  const { json: { dir } } = cliAt(cwd, SAID);
  const both = cliAt(cwd, [...SAID, `--run=${dir}`, "--from", "research"]);
  assert.equal(both.code, 2);
  const cmds = [...both.err.matchAll(/`node "[^"]+chain-ledger\.mjs" (\w+) "([^"]+)"([^`]*)`/g)].map(([, name, run, more]) => [name, resolve(run) === resolve(dir), more]);
  assert.deepEqual(cmds, [["show", true, ""], ["event", true, " --stage research --status started"]]);
  assert.ok(cliAt(cwd, [...SAID, "--from=plan"]).err.includes(slash(dir)), "the runs there are");
  assert.match(cliAt(cwd, [...SAID, "--run=없는 폴더"]).err, /실행 폴더가 아닙니다[^\n]*\n\[지금 할 일\][^\n]*최근 실행: /);
  assert.match(cliAt(cwd, [...SAID, `--run=${dir}`, "--from=계획"]).err, /--from 은 단계 이름입니다\(research, /);
  assert.equal(runsIn(cwd).length, 1);
});

test("the commands `now` gives run as written, and --skip turns a stage's start into its skip", { skip: !hasGit }, () => {
  const { begin } = chainRepo("walk 한글");
  const { json: { dir } } = begin("--auto", "--skip=research");
  put(dir, "task.md");
  writeFileSync(join(dir, ".event.json"), JSON.stringify({ summary: "점검 끝" }));
  let now = showOf(dir).now;
  const steps = [];
  for (let i = 0; i < 3; i++) {
    const json = runNow(now);
    bothEnds(json);
    steps.push(`${json.stage} ${json.status}`);
    now = json.now;
  }
  assert.deepEqual(steps, ["preflight done", "research skipped", "interview started"]);
  assert.match(now, /지금 할 일 하나: `Skill\("banker:ultra-interview"\)` 을 부름\. 인자: --auto --nested .*맨 끝에 `handoff` 를 글자 그대로 붙임$/);
  assert.match(initCli(["--skip=plan"]).err, /--skip 으로 건너뛸 수 있는 단계는 research, mock, visual 뿐입니다\(받은 값 plan\)/);
});

test("each open stage names one call, for the runtime of the run", () => {
  const wanted = {
    preflight: [/task\.md/, /task\.md/], research: [/`Skill\("banker:deep-research"\)`/, /`\$banker:deep-research` 의 SKILL\.md/],
    interview: [/`Skill\("banker:ultra-interview"\)`/, /`\$banker:ultra-interview`/],
    plan: [/`Skill\("oh-my-claudecode:ralplan"\)`.* --deliberate/, /"Codex 의 계획 단계 고르기" 대로/], mock: [/mock\/index\.html/, /mock\/index\.html/],
    build: [/기준선\(--iter 0\)/, /기준선\(--iter 0\)/], qa: [/6단계를 1부터 .*gate-evidence\.mjs" run .*--iter 1 .*chain-ledger\.mjs" gates .*--round 1`/, /6단계를 1부터 /],
    visual: [/판정자 3명/, /판정자 3명/], trace: [/chain-report\.mjs/, /chain-report\.mjs/], share: [/미리보기 서버/, /미리보기 서버/],
  };
  for (const [i, runtime] of ["claude", "codex"].entries()) for (const id of STAGE_IDS) {
    const before = STAGE_IDS[STAGE_IDS.indexOf(id) - 1];
    const dir = before ? runUpTo(before, { runtime }) : initRun({ base: "runs", cwd: fresh("now"), runtime }).dir;
    assert.match(showOf(dir).now, new RegExp("--stage " + id + " --status started`$"), `${id} is not begun yet`);
    const { now } = startOf(dir, id);
    assert.match(now, wanted[id][i], `${runtime} ${id}`);
    assert.equal(/build 의 started 를 기록한 뒤에만 고침/.test(now), STAGE_IDS.indexOf(id) < STAGE_IDS.indexOf("build"), id);
  }
});

test("inside a stage `now` moves on with what is there: lfm, the plan's judges, ralph, the critic seats, the end", () => {
  const nowAt = (dir) => showOf(dir).now;
  const dir = runUpTo("preflight", { runtime: "claude" });
  say(dir, "research", "started");
  put(dir, "01-research.md");
  assert.match(nowAt(dir), /`Skill\("banker:lfm"\)`.*--no-questions --out [^ ]+\/01-masters\.md/);
  // it stands inside double quotes in a shell, so there is none within
  assert.match(nowAt(dir), /--next "ultra-chain 1단계로 돌아가, [^"]*조사 못 함이면 01-masters\.md 를 그 글로 바꿔 쓴 뒤, [^"]*node '[^'"]+\/chain-ledger\.mjs' show '[^'"]+'" 분야: /);
  writeFileSync(join(dir, "01-masters.md"), "| M-1 | 작게 | 적용 | 1 |\n");
  assert.match(nowAt(dir), /--stage research --status done --file/);
  const plan = runUpTo("interview", { runtime: "claude" });
  say(plan, "plan", "started");
  say(plan, "plan", "note", judged("ralplan"));
  assert.match(nowAt(plan), /03-plan\.md 로 복사/);
  put(plan, "03-plan.md");
  assert.match(nowAt(plan), /`Skill\("banker:ralph-qa"\)` 을 부름\. 인자: --lens=plan --agents=3/);
  say(plan, "plan", "note", judged("ralph-qa", "ITERATE"));
  assert.match(nowAt(plan), /앞 판정이 ITERATE 이니 지적을 고친 뒤 다시 판정받음\. 한도를 다 썼으면/);
  const build = runUpTo("mock", { runtime: "claude" });
  say(build, "build", "started");
  put(build, "05-baseline.md");
  assert.match(nowAt(build), /`Skill\("oh-my-claudecode:ralph"\)` 을 부름\. 인자: --critic=critic[^\n]*코드를 고치기 전에 이 세션의 prd\.json 을 계획의 이야기로 씀/);
  say(build, "build", "note", judged("ralph-reviewer"));
  assert.match(nowAt(build), /critic 좌석 3개를 새로 띄워[^\n]*지시의 첫 줄은 글자 그대로 `critic#1 1회차`, `critic#2 1회차`, `critic#3 1회차`/);
  assert.ok(nowAt(build).includes(`이 말을 그대로 넣음: "${JUDGE_BY}"`), "every seat of every round judges by the same words");
  say(build, "build", "note", { round: 1, verdict: { by: "critic", result: "ITERATE", seats: [1, 2, 3].map((i) => ({ id: `critic#${i}`, verdict: "ITERATE" })) } });
  assert.match(nowAt(build), /`critic#1 2회차`/);
  assert.match(nowAt(build), /고칠 때 정하는 규칙: 명세의 수용 기준이 먼저임/);
  const codex = runUpTo("mock", { runtime: "codex" });
  say(codex, "build", "started");
  put(codex, "05-baseline.md");
  say(codex, "build", "note", judged("ralph-reviewer"));
  assert.match(nowAt(codex), /`task_name` 은 글자 그대로 `critic_1_r1`, `critic_2_r1`, `critic_3_r1`/);
  say(build, "build", "stopped", { reason: "x" });
  assert.match(nowAt(build), /^멈춘 실행: /);
  // qa: the gates of a round, then its judge, and the gates again for the round after
  for (const [runtime, call] of [["claude", /`Skill\("banker:ralph-qa"\)`/], ["codex", /`\$banker:ralph-qa`/]]) {
    const qa = runUpTo("build", { runtime });
    say(qa, "qa", "started");
    assert.doesNotMatch(nowAt(qa), call);
    say(qa, "qa", "note", { round: 1, tests: [{ where: "local:tests", status: "pass" }] });
    assert.match(nowAt(qa), call);
    say(qa, "qa", "note", { ...judged("ralph-qa", "ITERATE"), round: 1 });
    assert.match(nowAt(qa), /지적을 고친 뒤[^\n]*gate-evidence\.mjs" run [^\n]*--iter 2 [^\n]*--round 2`/);
  }
});

test("changes the user had before the run are asked about, and with --auto the run records a stop", { skip: !hasGit }, () => {
  const { cwd, begin } = chainRepo("dirty");
  writeFileSync(join(cwd, "a.txt"), "mine\n");
  assert.match(begin().json.now, /커밋하지 않은 변경 1개\(a\.txt\)를 두고 진행할지 사용자에게 물음/);
  const { json } = begin("--auto");
  assert.match(json.now, /--auto 라 묻지 않고 멈춤/);
  assert.equal(runNow(json.now).status, "stopped");
});

test("product code changed before the build is named, the build does not start on it, and the user's own changes are not taken for it", { skip: !hasGit }, () => {
  const { cwd } = chainRepo("early");
  writeFileSync(join(cwd, "user.txt"), "user's\n");
  const dir = runUpTo("mock", { cwd, base: ".omc/ultra-chain" });
  mkdirSync(join(cwd, ".omc", "plans"), { recursive: true });
  writeFileSync(join(cwd, ".omc", "plans", "p.md"), "plan\n");
  mkdirSync(join(cwd, "docs", ".omc", "state"), { recursive: true });
  writeFileSync(join(cwd, "docs", "a.md"), "a\n");
  gitIn(cwd, ["add", "docs/a.md"]);
  gitIn(cwd, ["commit", "-q", "-m", "docs"]);
  writeFileSync(join(cwd, "docs", ".omc", "state", "agent-replay-1.jsonl"), "{}\n");
  assert.doesNotMatch(showOf(dir).now, /\.omc\/(?!ultra-chain)/, "a state folder inside another folder is no early change");
  gitIn(cwd, ["reset", "-q", "--hard", "HEAD~1"]);
  rmSync(join(cwd, "docs"), { recursive: true, force: true });
  assert.match(showOf(dir).now, /지금 할 일 하나: /, "the user's file and the state folder are no early change");

  writeFileSync(join(cwd, "a.txt"), "early\n");
  writeFileSync(join(cwd, "user.txt"), "user's and more\n");
  mkdirSync(join(cwd, "src"));
  writeFileSync(join(cwd, "src", "new.mjs"), "x\n");
  const { now } = showOf(dir);
  assert.match(now, /^지금은 5\/9 구현\. 먼저 할 일 하나: build 의 started 전에 제품 코드가 바뀜\./);
  assert.match(now, /커밋과 같던 파일\([^)]*\): a\.txt\. 새 파일\(지움\): src\/\. 시작할 때 이미 사용자의 변경이 있던 파일\([^)]*\): user\.txt\. 이 세션이 고친 것이면 그것만 되돌림/);
  assert.match(now, /사용자나 승인받은 설치가 바꾼 것\)은 되돌리지 않고/);
  const refused = eventOf(dir, "build", "started");
  assert.equal(refused.code, 2);
  assert.match(refused.err, /제품 코드가 바뀜/);

  gitIn(cwd, ["add", "a.txt"]);
  gitIn(cwd, ["commit", "-q", "-m", "early"]);
  assert.match(showOf(dir).now, /: a\.txt\. /, "a commit does not hide it");
  gitIn(cwd, ["reset", "-q", "--hard", "HEAD~1"]);
  rmSync(join(cwd, "src"), { recursive: true });
  assert.match(showOf(dir).now, /바뀜\. 시작할 때 이미 사용자의 변경이 있던 파일\([^)]*\): user\.txt\. /);

  const file = join(dir, ".event.json");
  writeFileSync(file, JSON.stringify({ checklist: [{ item: EARLY_ITEM, why: "user.txt: 사용자가 그동안 고침" }] }));
  assert.match(eventOf(dir, "build", "note", "--file", file).json.now, /--stage build --status started`$/);
  assert.equal(eventOf(dir, "build", "started").code, 0);
  writeFileSync(join(cwd, "a.txt"), "the build's work\n");
  assert.doesNotMatch(showOf(dir).now, /제품 코드가 바뀜/, "from here on the code is the build's");
  assert.equal(eventOf(dir, "interview", "note").code, 0);
});

test("a repository without a commit is compared too, and a run from before the check is not", { skip: !hasGit }, () => {
  const cwd = fresh("unborn");
  gitIn(cwd, ["init", "-q"]);
  writeFileSync(join(cwd, "a.txt"), "a\n");
  const { dir } = initRun({ base: ".omc/ultra-chain", cwd });
  say(dir, "preflight", "started");
  assert.match(showOf(dir).now, /커밋하지 않은 변경 1개/);
  writeFileSync(join(cwd, "a.txt"), "b\n");
  assert.match(showOf(dir).now, /제품 코드가 바뀜/);
  const file = join(dir, "run.json");
  const { tree, skip, ...old } = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify(old));
  assert.doesNotMatch(showOf(dir).now, /제품 코드가 바뀜/);
});

test("a branch made during the preflight is the run's branch", { skip: !hasGit }, () => {
  const { cwd, begin } = chainRepo("branch");
  const { json: { dir } } = begin();
  put(dir, "task.md");
  gitIn(cwd, ["switch", "-q", "-c", "work"]);
  assert.equal(eventOf(dir, "preflight", "done").code, 0);
  assert.equal(JSON.parse(readFileSync(join(dir, "run.json"), "utf8")).branch, "work");
});

test("every stage's output has the thing to do at both ends, the last line but one within tail, and stays short", () => {
  const states = [null, ...STAGE_IDS.slice(0, -1)];
  for (const runtime of ["claude", "codex"]) for (const before of states) {
    const dir = before ? runUpTo(before, { runtime }) : initRun({ base: "runs", cwd: fresh("ends"), runtime }).dir;
    const next = STAGE_IDS[STAGE_IDS.indexOf(before) + 1];
    const steps = [["show", dir], ["event", dir, "--stage", next, "--status", "started"]];
    // the longest one: the critic seats, with the words they judge by
    if (next === "build") steps.push(() => { put(dir, "05-baseline.md"); say(dir, "build", "note", judged("ralph-reviewer")); });
    for (const args of [...steps, ["show", dir]]) {
      if (typeof args === "function") { args(); continue; }
      const r = spawnSync(process.execPath, [LEDGER, ...args], { encoding: "utf8" });
      assert.equal(r.status, 0, r.stderr);
      const json = JSON.parse(r.stdout), tail = r.stdout.trimEnd().split("\n").slice(-2);
      bothEnds(json);
      assert.equal(tail[0], ` "nowAgain": ${JSON.stringify(json.nowAgain)}`);
      assert.ok(json.nowAgain.length < 1200, `${next}: ${json.nowAgain.length}`);
      assert.ok(Buffer.byteLength(r.stdout) < 16000, `${next}: ${Buffer.byteLength(r.stdout)} bytes`);
    }
  }
});

test("nowAgain cuts at the end of a sentence only, never inside a command, a quote or JSON", () => {
  const long = "가".repeat(500);
  assert.equal(nowAgain("지금은 5/9 구현. 규칙. 지금 할 일 하나: `a` 를 돌림. 끝"), "지금 할 일 하나: `a` 를 돌림. 끝");
  assert.equal(nowAgain(`지금 할 일 하나: 앞말. \`node "a. b" ${long}\` 를 돌림. 뒤 ${long}`), `지금 할 일 하나: 앞말. \`node "a. b" ${long}\` 를 돌림. (줄인 글. 전문은 맨 앞의 now)`);
  assert.equal(nowAgain(`먼저 할 일 하나: \`f\` 에 {"a": "b. c", "d": 1. } 를 씀. ${long}`), '먼저 할 일 하나: `f` 에 {"a": "b. c", "d": 1. } 를 씀. (줄인 글. 전문은 맨 앞의 now)');
  assert.equal(nowAgain(`짝이 없는 " 따옴표. ${long}`), `짝이 없는 " 따옴표. ${long}`, "in doubt the whole of it");
});
