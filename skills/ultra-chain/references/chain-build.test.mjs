// Tests for chain-build.mjs, over a repository and a Claude Code session made here. Run from the repo root:
// node --test skills/ultra-chain/references/chain-build.test.mjs
import { test, after } from "node:test";
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { modesOn, ralphStep, sessionLine, sessionOf } from "./chain-build.mjs";
import { baselineLine, buildFacts } from "./chain-facts.mjs";
import { main as signOff, turnOff } from "./ralph-signoff.mjs";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "chain build 시험-")));
after(() => rmSync(tmp, { recursive: true, force: true }));
let seq = 0;
const ME = "88450f9f-3ac2-4c20-b713-9413b7517c35";
const RUN = "261229-0447-88bc"; // what one run gave OMC's state tools as the session id
const LEDGER = fileURLToPath(new URL("./chain-ledger.mjs", import.meta.url));
const CLEAN = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|CODEX|BANKER|OMC)_/.test(k)));
const put = (file, value) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value)); };
const line = (text) => `${JSON.stringify(text)}\n`;
// On Windows the clock of Node runs up to 10ms behind the time a file gets: what comes after the write is stamped after it only once
// the clock is past that time. Between an edit and its review there are seconds.
const passed = (file) => { const { mtimeMs } = statSync(file); while (Date.now() <= mtimeMs) { /* a few ms */ } };

// A session in a repository of its own: its OMC state, its calls and its reviewers.
function session() {
  const root = join(tmp, `s${++seq}`), repo = join(root, "repo"), config = join(root, "claude");
  mkdirSync(repo, { recursive: true });
  const env = { CLAUDE_CODE_SESSION_ID: ME, CLAUDE_CONFIG_DIR: config };
  const state = join(repo, ".omc", "state", "sessions", ME), kept = join(config, "projects", "-p");
  const now = () => new Date().toISOString();
  return { repo, env, state, meta: { id: RUN, repo, runtime: "claude" },
    ralph: (active = true) => put(join(state, "ralph-state.json"), { active, iteration: 2, started_at: now(), session_id: ME }),
    called: () => put(join(kept, `${ME}.jsonl`), line({ timestamp: now(), type: "assistant", message: { id: "m", content: [{ type: "tool_use", name: "Skill", input: { skill: "oh-my-claudecode:ralph" } }] } })),
    prd: (...passes) => put(join(state, "prd.json"), { project: "p", branchName: "main", description: "d", userStories: passes.map((p, i) => ({ id: `US-${i + 1}`, title: `이야기 ${i + 1}`, acceptanceCriteria: ["a"], priority: i + 1, passes: p })) }),
    reviewer: (id, text) => {
      const file = join(kept, ME, "subagents", `agent-${id}.jsonl`);
      put(file, line({ timestamp: now(), type: "user", message: { content: "보십시오" } }) + line({ timestamp: now(), type: "assistant", message: { id: `r${id}`, content: [{ type: "text", text }] } }));
      put(file.replace(/\.jsonl$/, ".meta.json"), { agentType: "oh-my-claudecode:critic", description: `구현 검토 ${id}` });
    } };
}
const TEXTS = { run: "/r", signoff: "`SIGNOFF`", note: "`NOTE" };
const stepOf = (s, since = Date.now() - 60000) => ralphStep(s.meta, since, TEXTS, s.env);

test("the session is Claude Code's own, never the number of the run", () => {
  const { meta, env } = session();
  assert.equal(sessionOf(meta, env), ME);
  assert.ok(sessionLine(meta, env).includes(`session_id 는 \`${ME}\` 다. \`${RUN}\` 는 실행 폴더의 번호`));
  for (const [m, e] of [[{ ...meta, runtime: "codex" }, env], [meta, {}], [meta, { CLAUDE_CODE_SESSION_ID: "../x" }]]) assert.deepEqual([sessionOf(m, e), sessionLine(m, e), modesOn(m, e)], [null, null, []]);
});

test("the build of a ralph already called: one step at a time, read from the PRD and the reviewers", () => {
  const s = session();
  assert.equal(stepOf(s), null, "not called yet");
  s.called();
  assert.match(stepOf(s), /`[^`]*\/prd\.json` 을 씀[^]*"userStories"[^]*passes 는 모두 false/, "called, though no state came of it");
  s.ralph();
  put(join(s.state, "prd.json"), { stories: [] });
  assert.match(stepOf(s), /^코드를 더 고치기 전에/, "OMC's scaffold is no PRD");
  s.prd(true, false, false);
  assert.match(stepOf(s), /^이야기 US-2\(이야기 2\) 하나를 끝냄[^]*남은 이야기 2개$/);
  s.prd(true, true);
  assert.match(stepOf(s), /^`Agent` 로 subagent_type `oh-my-claudecode:critic` 검토자 하나를 띄워/);
  s.reviewer(1, "1. 시험이 없음\nVERDICT: ITERATE");
  assert.match(stepOf(s), /^앞 검토\(구현 검토 1\(critic\)\)의 판정이 "VERDICT: ITERATE" 이니 지적을 고친 뒤, `Agent`/);
  s.reviewer(1, "VERDICT: APPROVE");
  const off = stepOf(s);
  assert.match(off, /가 승인했으니 `SIGNOFF` 를 돌리고[^]*closeout, verify/);
  assert.ok(off.includes(`state_clear\` 를 {"mode": "ralph", "session_id": "${ME}"} 로 부름`));
  s.ralph(false);
  const kept = JSON.parse(/`\/r\/\.event\.json` 에 (\{.*\}) 를 쓴 뒤 `NOTE --file "\/r\/\.event\.json"`/.exec(stepOf(s))[1]);
  assert.deepEqual([kept.verdict.by, kept.verdict.result, kept.checklist[0].item], ["ralph-reviewer", "APPROVE", "ralph closeout 거부"], "off before the sign-off: said, not hidden");
});

// The session of 2026-12-28 on Claude Code: three critics approved before ralph was called. The ledger took the last of them
// for ralph's reviewer and sent the author to the sign-off, which counts from ralph's start and refused, three times over.
test("an approval from before ralph is not ralph's review: the ledger asks for a new one as the sign-off does, and the two agree on it", async () => {
  const s = session(), pause = () => new Promise((r) => setTimeout(r, 20));
  const git = (...args) => spawnSync("git", ["-C", s.repo, "-c", "user.name=t", "-c", "user.email=t@localhost", ...args], { env: { ...CLEAN, GIT_CONFIG_NOSYSTEM: "1" } });
  git("init", "-q");
  writeFileSync(join(s.repo, ".gitignore"), ".omc/\n");
  writeFileSync(join(s.repo, "a.txt"), "one\n");
  git("add", ".");
  git("commit", "-q", "-m", "first");
  const since = Date.now() - 60000, says = () => signOff([s.repo], s.env);
  for (const i of [1, 2, 3]) s.reviewer(i, "**VERDICT: APPROVE**");
  await pause();
  s.called();
  s.ralph();
  s.prd(true);
  assert.equal(says()[1], 1, says()[0]);
  const step = stepOf(s, since);
  assert.match(step, /^앞의 승인\(구현 검토 \d\(critic\)\)은 ralph 를 부르기 전 것이라 ralph 의 검토로 세지 않음\. `Agent` 로 subagent_type `oh-my-claudecode:critic` 검토자 하나를 띄워/);
  assert.doesNotMatch(step, /SIGNOFF/);
  s.ralph(false);
  assert.match(stepOf(s, since), /^앞의 승인[^]*`Agent`/, "nor once ralph is off");
  await pause();
  s.ralph();
  s.reviewer(4, "**VERDICT: ITERATE**");
  assert.match(stepOf(s, since), /^앞 검토\(구현 검토 4\(critic\)\)의 판정이/);
  assert.equal(says()[1], 1);
  await pause();
  s.reviewer(5, "VERDICT: APPROVE");
  assert.match(stepOf(s, since), /^검토자\(구현 검토 5\(critic\)\)가 승인했으니 `SIGNOFF`/);
  const later = new Date(Date.now() + 5000);
  writeFileSync(join(s.repo, "a.txt"), "two\n");
  utimesSync(join(s.repo, "a.txt"), later, later);
  const [refusal, code] = says();
  assert.equal(code, 1, refusal);
  assert.match(stepOf(s, since), /`Agent` 로/, "a change after the approval: both ask again");
  assert.doesNotMatch(stepOf(s, since), /SIGNOFF/);
  const before = new Date(Date.now() - 30000);
  utimesSync(join(s.repo, "a.txt"), before, before);
  assert.match(stepOf(s, since), /SIGNOFF/);
  assert.equal(says()[1], 0, says()[0]);
});

test("no step is made up: an earlier build's PRD, a state kept elsewhere, Codex", () => {
  const s = session();
  s.ralph();
  s.prd(true);
  utimesSync(join(s.state, "prd.json"), 1, 1);
  assert.match(stepOf(s), /^코드를 더 고치기 전에/);
  assert.equal(ralphStep(s.meta, 0, TEXTS, { ...s.env, OMC_STATE_DIR: "/elsewhere" }), null);
  assert.equal(ralphStep({ ...s.meta, runtime: "codex" }, 0, TEXTS, s.env), null);
});

test("a mode is on while its state is live, and turning it off keeps the rest of the state", () => {
  const s = session();
  const file = join(s.state, "ralplan-state.json");
  s.ralph();
  put(file, { active: true, current_phase: "critic" });
  assert.deepEqual(modesOn(s.meta, s.env).map((m) => m.mode), ["ralph", "ralplan"]);
  utimesSync(file, 1, 1);
  assert.deepEqual(modesOn(s.meta, s.env).map((m) => m.mode), ["ralph"], "OMC lets go of one nobody touched for two hours");
  const [ralph] = modesOn(s.meta, s.env);
  assert.equal(turnOff(ralph), true);
  assert.deepEqual([JSON.parse(readFileSync(ralph.file, "utf8")).iteration, modesOn(s.meta, s.env)], [2, []]);
  assert.equal(turnOff({ file: join(s.state, "none", "ralph-state.json") }), false, "said as it is when it cannot be written");
});

// The run of 2026-12-29: all of it built, twelve tests green, and stopped before any reviewer had seen it.
test("--auto: a build is not stopped before its reviewer; each step is sent back twice, and the next one counts anew", () => {
  const s = session();
  spawnSync("git", ["init", "-q", s.repo]);
  const ledger = (...args) => {
    const r = spawnSync(process.execPath, [LEDGER, ...args], { cwd: s.repo, encoding: "utf8", env: { ...CLEAN, ...s.env } });
    return { code: r.status, err: r.stderr, json: r.status === 0 ? JSON.parse(r.stdout) : null };
  };
  const { dir, run } = ledger("init", "--base", ".omc/ultra-chain", "--runtime", "claude", "--exclude", "--auto").json;
  assert.ok(existsSync(dir) && dir.replaceAll("\\", "/").endsWith(run));
  const at = new Date(Date.now() - 60000).toISOString();
  writeFileSync(join(dir, "events.jsonl"), ["preflight", "research", "interview", "plan", "mock"].map((stage) => line({ t: at, stage, status: "done" })).join("") + line({ t: at, stage: "build", status: "started" }));
  writeFileSync(join(dir, "05-baseline.md"), "x");
  const stop = (reason) => ledger("event", dir, "--stage", "build", "--status", "stopped", "--reason", reason);
  const back = (reason, now, nth) => {
    const r = stop(reason);
    assert.equal(r.code, 2, r.err);
    assert.match(r.err, /이 턴에서 끝내지 못했다는 것은 멈출 까닭이 아니라/);
    assert.match(r.err.split("\n")[1], now);
    assert.match(r.err, new RegExp(`지금 ${nth}번째`));
  };
  s.called();
  s.ralph();
  back("이 턴에서 끝내지 못함", /지금 할 일 하나: ralph 는 이미 불렀으니 다시 부르지 않음\. 코드를 더 고치기 전에/, 1);
  back("critic 검토를 이 턴에서 하지 못함", /코드를 더 고치기 전에/, 2);
  s.prd(true);
  back("이 턴에서 끝내지 못함", /`Agent` 로 subagent_type `oh-my-claudecode:critic`/, 1);
  back("다른 말로 같은 까닭", /`Agent`/, 2);
  assert.equal(stop("검토자를 띄우는 도구가 없음").code, 0, "there is an end to it");
});

// A chain in its build stage over a real repository. `gate(iter, cwd)` runs the gate runner of ralph-qa; `edit` is the session's own Write.
const GATES = fileURLToPath(new URL("../../ralph-qa/references/gate-evidence.mjs", import.meta.url));
function chain({ base = true } = {}) {
  const s = session(), env = { ...CLEAN, ...s.env, HOME: s.repo, USERPROFILE: s.repo, XDG_CACHE_HOME: join(dirname(s.repo), "cache"), GIT_CONFIG_NOSYSTEM: "1" };
  const git = (...args) => spawnSync("git", ["-C", s.repo, "-c", "user.name=t", "-c", "user.email=t@localhost", ...args], { env, encoding: "utf8" });
  const node = (...args) => spawnSync(process.execPath, args, { cwd: s.repo, encoding: "utf8", env });
  git("init", "-q");
  writeFileSync(join(s.repo, ".gitignore"), ".omc/\n.cache/\n");
  writeFileSync(join(s.repo, "a.txt"), "one\n");
  git("add", ".");
  git("commit", "-q", "-m", "first");
  const rows = [{ timestamp: new Date(Date.now() - 60000).toISOString(), type: "x" }];
  const log = (name, input) => {
    rows.push({ timestamp: new Date().toISOString(), type: "assistant", message: { id: `m${rows.length}`, content: [{ type: "tool_use", id: `t${rows.length}`, name, input }] } });
    put(join(s.env.CLAUDE_CONFIG_DIR, "projects", "-p", `${ME}.jsonl`), rows.map(line).join(""));
  };
  const made = node(LEDGER, "init", "--base", ".omc/ultra-chain", "--runtime", "claude", "--exclude", "--auto");
  assert.equal(made.status, 0, made.stderr);
  const { dir } = JSON.parse(made.stdout), at = new Date().toISOString();
  writeFileSync(join(dir, "events.jsonl"), ["preflight", "research", "interview", "plan", "mock"].map((stage) => line({ t: at, stage, status: "done" })).join(""));
  log("Read", { file_path: "x" });
  const g = JSON.parse(node(GATES, "init", "--cwd", s.repo).stdout).dir;
  const gate = (cwd = s.repo) => { const r = node(GATES, "run", "--dir", g, "--id", "tests", "--cmd", "git --version", "--timeout", "60", "--iter", "0", "--cwd", cwd); assert.equal(r.status, 0, r.stderr); };
  if (base) gate();
  const started = node(LEDGER, "event", dir, "--stage", "build", "--status", "started").stdout;
  return { ...s, dir, g, git, gate, started, node, baseline: () => writeFileSync(join(dir, "05-baseline.md"), `${g}\n`),
    edit: (name = "a.txt") => { writeFileSync(join(s.repo, name), "two\n"); passed(join(s.repo, name)); log("Write", { file_path: join(s.repo, name), content: "two" }); },
    ralph: () => { log("Skill", { skill: "oh-my-claudecode:ralph" }); s.ralph(); }, now: () => JSON.parse(node(LEDGER, "show", dir).stdout).now,
    stop: (reason) => { const r = node(LEDGER, "event", dir, "--stage", "build", "--status", "stopped", "--reason", reason); return { code: r.status, err: r.stderr }; } };
}
const bytes = (text, n) => Buffer.from(text).subarray(0, n).toString("utf8");
const LATE = "구현을 ralph 기준선 전에 이미 써서 omc ralph verify --write-baseline 이 변경을 기준선으로 잡음";
const HAS = /구현 전 기준선은 05-baseline\.md 에 이미 있음\(반복 0: tests 통과\)/;
const RECORD = new RegExp(`지금 트리에서 \`omc ralph verify --write-baseline --session ${ME}\` 를 한 번 기록하고 이어 감`);
const NOT_A_CAUSE = /ralph 의 기준선을 구현 뒤에 잡게 된다는 것은 멈출 까닭도 사용자가 정할 일도 아니라/;

// The run of 2026-12-28 on Windows: the output of `started` cut at 300 bytes, the code written without ralph, and then three
// stops because ralph's baseline would hold the change.
test("code written before ralph: `now` names ralph in its first 300 bytes, and a stop for the baseline is answered with the one there is", () => {
  const c = chain();
  assert.match(bytes(c.started, 300), /"now": "지금은 5\/9 구현\. 제품 코드를 고치기 전에 기준선을 재고 ralph 를 부름\./);
  c.baseline();
  assert.match(bytes(c.now(), 300), /제품 코드를 고치기 전에 ralph 를 부름\./);
  assert.doesNotMatch(c.now(), /write-baseline/, "nothing changed yet");
  c.edit();
  assert.match(c.now(), /^지금은 5\/9 구현\. 이미 고친 코드는 그대로 두고 ralph 를 부름\./);
  const first = c.stop("ralph 를 쓰지 않고 직접 구현함");
  assert.equal(first.code, 2);
  assert.match(first.err, /`Skill\("oh-my-claudecode:ralph"\)` 을 부름/);
  for (const re of [HAS, RECORD, /이번 변경의 실패이니, 먼저 고치고 기록함/]) assert.match(first.err, re);
  assert.doesNotMatch(first.err, NOT_A_CAUSE, "the reason named no baseline");
  c.ralph();
  assert.doesNotMatch(c.now(), /그대로 두고 ralph 를 부름/, "called already");
  let backs = 0;
  for (let r = c.stop(LATE); r.code === 2; r = c.stop(LATE)) {
    for (const re of [NOT_A_CAUSE, HAS, RECORD, /코드는 그대로 두고\(되돌리기, git stash, git reset 금지\)/]) assert.match(r.err, re);
    assert.doesNotMatch(r.err, /worktree add/);
    assert.ok(++backs < 10, "there is an end to it");
  }
  assert.ok(backs >= 2);
});

test("once ralph has its baseline, or its reviewer has approved, nothing more is said of it", () => {
  const c = chain();
  c.baseline();
  c.edit();
  c.ralph();
  assert.match(c.now(), RECORD);
  put(join(c.state, "feedback-baseline.json"), {});
  assert.doesNotMatch(c.now(), /write-baseline/);
  assert.doesNotMatch(c.stop(LATE).err, NOT_A_CAUSE);
});

test("a baseline that is missing or came after the change is not called one: a clean copy of the first commit is measured, and then it stands", () => {
  const none = chain({ base: false });
  none.edit();
  const { commit } = JSON.parse(readFileSync(join(none.dir, "run.json"), "utf8")).tree;
  assert.match(none.now(), new RegExp(`코드를 이미 고쳤으니 지금 트리에서 기준선을 재지 않음\\.[^\n]* worktree add --detach "<임시>" ${commit}`));
  assert.doesNotMatch(none.now(), /--iter 0 --cwd "[^<]/, "not on the tree that holds the change");
  none.baseline();
  assert.match(none.now(), /구현 전 기준선\(반복 0 기록\)이 없음\. 먼저 저장소 밖 임시 폴더에/);
  const late = chain({ base: false });
  late.edit();
  late.gate();
  late.baseline();
  assert.match(late.now(), /반복 0 은 구현 뒤에 돌아 구현 전 기준선이 아님\. 먼저 저장소 밖 임시 폴더에/);
  assert.doesNotMatch(late.now(), HAS);
  late.edit("b.txt");
  assert.match(late.now(), /구현 뒤에 돌아/, "the tree went on changing: still late");
  const copy = join(dirname(late.repo), "copy");
  assert.equal(late.git("worktree", "add", "-q", "--detach", copy, "HEAD").status, 0);
  late.gate(copy);
  assert.match(late.now(), /반복 0 은 저장소 밖 폴더에서 잰 것임\(tests 통과\)\. 그 폴더가 시작 커밋의 깨끗한 사본이면 그것이 구현 전 기준선임/);
  assert.match(late.now(), RECORD);
  assert.doesNotMatch(late.now(), /worktree add/, "not asked for again");
  const read = (file) => readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const built = buildFacts(JSON.parse(readFileSync(join(late.dir, "run.json"), "utf8")), read(join(late.dir, "events.jsonl")), read(join(late.g, "evidence.md")), late.env);
  assert.match(baselineLine([{ stage: "build", built }], false)[0], /첫 변경 뒤에 저장소가 아닌 다른 폴더에서 돌림/, "nor does the report call it the late one");
});

test("a change that keeps an old file time is seen by the fingerprint: the baseline run on it is late", () => {
  const c = chain({ base: false });
  writeFileSync(join(c.repo, "a.txt"), "two\n");
  utimesSync(join(c.repo, "a.txt"), 1e9, 1e9);
  c.gate();
  c.baseline();
  assert.match(c.now(), /구현 뒤에 돌아 구현 전 기준선이 아님/);
  assert.deepEqual(readdirSync(c.dir).filter((f) => f.startsWith(".print")), [], "its file is gone again");
});

// The run of 2026-12-30 on Windows (269w), from the seats' approval in round 2 on: told of the clean-up, closeout, verify and cancel at
// once, the author did none and wrote that down as the reason of the stop.
function approvedBuild() {
  const c = chain(), rows = [];
  const event = (more) => writeFileSync(join(c.dir, "events.jsonl"), line({ t: new Date().toISOString(), stage: "build", status: "note", ...more }), { flag: "a" });
  const critic = (round, result) => event({ round, verdict: { by: "critic", result, seats: [1, 2, 3].map((i) => ({ id: `critic#${i}`, verdict: result })) } });
  c.baseline();
  c.edit();
  c.ralph();
  put(join(c.state, "feedback-baseline.json"), {});
  c.stories = (architectVerified) => put(join(c.state, "prd.json"), { project: "p", branchName: "main", description: "d", userStories: [{ id: "US-1", title: "t", acceptanceCriteria: ["a"], priority: 1, passes: true, architectVerified }] });
  c.stories(false);
  critic(1, "ITERATE");
  event({ stopBack: true, rounds: 1 });
  critic(2, "APPROVE");
  c.reviewer(1, "VERDICT: APPROVE");
  // a call with what came back, after those the session has made
  c.did = (name, input, out = "ok", is_error = false) => {
    const id = `d${rows.push(name)}`, file = join(c.env.CLAUDE_CONFIG_DIR, "projects", "-p", `${ME}.jsonl`), timestamp = new Date().toISOString();
    writeFileSync(file, line({ timestamp, type: "assistant", message: { id, content: [{ type: "tool_use", id, name, input }] } }) + line({ timestamp, type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: out, is_error }] } }), { flag: "a" });
  };
  c.signed = () => { c.did("Bash", { command: 'node "/x/ralph-signoff.mjs" "/r"' }); c.stories(true); };
  return c;
}
const NOT_RUN = "ai-slop-cleaner 정리 패스를 아직 돌리지 않음. 이 턴에서 정리 패스와 cancel 을 하지 않고 멈춤";

test("after the approval a stop is answered with the one command that comes next, each by its own call, to the end of ralph", () => {
  const c = approvedBuild();
  const back = (now) => { const r = c.stop(NOT_RUN); assert.equal(r.code, 2, r.err); assert.match(r.err, /아직 하지 않았다는 것은 멈출 까닭이 아니라, 지금 할 일입니다/); assert.match(r.err.split("\n")[1], now); assert.ok(r.err.includes(c.now().split("지금 할 일 하나: ")[1].slice(0, 60)), "`show` says the same"); };
  back(/ralph-signoff\.mjs/);
  c.signed();
  back(/`Skill\("oh-my-claudecode:ai-slop-cleaner"\)` 를 부름\. 인자는 이 구현이 바꾼 파일만\(a\.txt\)/);
  c.did("Skill", { skill: "oh-my-claudecode:ai-slop-cleaner", args: "a.txt" });
  const later = new Date(Date.now() + 5000);
  writeFileSync(join(c.repo, "a.txt"), "three\n");
  utimesSync(join(c.repo, "a.txt"), later, later);
  back(new RegExp(`\`omc ralph closeout --deslop completed --session ${ME}\` 를 돌림`));
  c.did("Bash", { command: `omc ralph closeout --deslop completed --session ${ME}` });
  back(new RegExp(`\`omc ralph verify --session ${ME}\` 를 돌림`));
  c.did("Bash", { command: `omc ralph verify --session ${ME}` });
  back(new RegExp(`ralph 를 끔: [^\n]*state_clear\` 를 \\{"mode": "ralph", "session_id": "${ME}"\\}`));
  put(join(c.state, "ralph-state.json"), { active: false });
  back(/\.event\.json` 에 \{"verdict":\{"by":"ralph-reviewer"/);
});

test("after the approval a stop is taken when the command was run and failed, when the user spoke, and when the send-backs are used up", () => {
  const failed = approvedBuild();
  failed.signed();
  failed.did("Bash", { command: `omc ralph closeout --deslop skipped --session ${ME}` }, "Exit code 1\n거부", true);
  assert.equal(failed.stop("closeout 이 거부함").code, 2, "a closeout that is refused is gone past");
  failed.did("Bash", { command: `omc ralph verify --session ${ME}` }, "ok");
  failed.did("Bash", { command: `omc ralph closeout --deslop completed --session ${ME}` }, "ok");
  failed.did("Bash", { command: `omc ralph verify --session ${ME}` }, "Exit code 1\n새 실패 2개", true);
  assert.equal(failed.stop("verify 의 새 실패를 고치지 못함").code, 0);

  const told = approvedBuild();
  told.signed();
  writeFileSync(join(told.env.CLAUDE_CONFIG_DIR, "projects", "-p", `${ME}.jsonl`), line({ timestamp: new Date().toISOString(), type: "user", message: { role: "user", content: "여기서 그만해 주세요" } }), { flag: "a" });
  assert.equal(told.stop("사용자가 멈추라고 함").code, 0);

  const idle = approvedBuild();
  idle.signed();
  assert.deepEqual([1, 2, 3, 4, 5].map(() => idle.stop(NOT_RUN).code), [2, 2, 2, 2, 0], "two that count, two with nothing done since");
});
