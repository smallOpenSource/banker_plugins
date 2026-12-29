// Tests for chain-build.mjs, over a repository and a Claude Code session made here. Run from the repo root:
// node --test skills/ultra-chain/references/chain-build.test.mjs
import { test, after } from "node:test";
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { modesOn, ralphStep, sessionLine, sessionOf } from "./chain-build.mjs";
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
