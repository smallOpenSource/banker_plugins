// Tests for chain-stop.mjs, the Stop hook of ultra-chain. Run from the repo root:
// node --test skills/ultra-chain/references/chain-stop.test.mjs
import { test, after } from "node:test";
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const at = (name) => fileURLToPath(new URL(name, import.meta.url));
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "chain stop 시험-")));
after(() => rmSync(tmp, { recursive: true, force: true }));
let seq = 0;
const ME = "11111111-2222-4333-8444-555555555555";
const CLEAN = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|CODEX|BANKER|OMC)_/.test(k)));
const run = (file, args, { cwd, input = "", env = {} }) => spawnSync(process.execPath, [at(file), ...args], { cwd, input, encoding: "utf8", env: { ...CLEAN, CLAUDE_CODE_SESSION_ID: ME, ...env } });
const gitIn = (cwd, args) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@localhost", "-c", "init.defaultBranch=main", ...args], { cwd, encoding: "utf8" });

function repoAt() {
  const repo = join(tmp, `r ${++seq}`);
  mkdirSync(repo);
  gitIn(repo, ["init", "-q"]);
  writeFileSync(join(repo, "a.txt"), "a\n");
  gitIn(repo, ["add", "a.txt"]);
  gitIn(repo, ["commit", "-q", "-m", "first"]);
  return repo;
}
const ledger = (repo, args, env) => {
  const r = run("./chain-ledger.mjs", args, { cwd: repo, env });
  return { code: r.status, err: r.stderr, json: r.status === 0 ? JSON.parse(r.stdout) : null };
};
function chain({ auto = true, env, runtime = "claude" } = {}) {
  const repo = repoAt();
  const { json } = ledger(repo, ["init", "--base", runtime === "codex" ? ".omx/ultra-chain" : ".omc/ultra-chain", "--runtime", runtime, "--exclude", ...(auto ? ["--auto"] : [])], env);
  return { repo, dir: json.dir };
}
// Writes events past the gates, for the stages before the one under test.
const pass = ({ dir }, ...rows) => appendFileSync(join(dir, "events.jsonl"), rows.map(([stage, status, more]) => `${JSON.stringify({ t: new Date().toISOString(), stage, status, ...more })}\n`).join(""));
const upTo = (c, last) => {
  const all = ["preflight", "research", "interview", "plan", "mock", "build", "qa", "visual", "trace", "share"];
  pass(c, ...all.slice(0, all.indexOf(last) + 1).map((id) => [id, "done", { summary: "x" }]));
  return c;
};
const stopAt = (c, input = {}, env = {}) => {
  const payload = { session_id: ME, cwd: c.repo, prompt_id: "p1", hook_event_name: "Stop", stop_hook_active: false, background_tasks: [], session_crons: [], ...input };
  const r = run("./chain-stop.mjs", [], { cwd: c.repo, input: JSON.stringify(payload), env });
  assert.equal(r.status, 0);
  assert.equal(r.stderr, "");
  return r.stdout ? JSON.parse(r.stdout) : null;
};

test("a run going on in this session holds the turn, with the ledger's own next step", () => {
  const c = upTo(chain(), "mock");
  const begun = ledger(c.repo, ["event", c.dir, "--stage", "build", "--status", "started"]);
  assert.equal(begun.code, 0, begun.err);
  const { decision, reason } = stopAt(c);
  assert.equal(decision, "block");
  assert.ok(reason.includes(begun.json.now), "the step the ledger gave");
  assert.match(reason, /지금은 5\/9 구현\..*기준선\(--iter 0\)/);
  assert.match(reason, /--stage build --status stopped --reason "<까닭>"` 로 기록/);
  assert.doesNotMatch(reason, / wait "/, "an --auto run waits for nobody");
  assert.match(reason, /1\/5\)$/);
});

test("the turn is held although the count file is refused twice: on Windows the other Stop hook reads it at that moment", () => {
  const c = chain();
  const refuse = new URL("../../../scripts/test-fixtures/refuse-rename.mjs", import.meta.url).href;
  const env = (times) => ({ NODE_OPTIONS: `--import ${refuse}`, REFUSE_RENAME_TO: ".turn.json", REFUSE_RENAME_TIMES: String(times) });
  assert.match(stopAt(c, {}, env(2))?.reason ?? "", /1\/5\)$/);
  assert.match(stopAt(c)?.reason ?? "", /2\/5\)$/, "the refused stop was counted");
  assert.equal(stopAt(c, {}, env(99)), null, "refused to the end: the turn ends, the hook does not hang");
});

test("the run is found from a folder below the repository and from the project folder of the session", () => {
  const c = chain();
  assert.equal(stopAt(c, { cwd: c.dir })?.decision, "block", "one session stood in the run folder");
  assert.equal(stopAt(c, { cwd: tmp }), null);
  assert.equal(stopAt(c, { cwd: tmp }, { CLAUDE_PROJECT_DIR: c.repo })?.decision, "block");
  assert.equal(stopAt(c, { cwd: undefined }, { CLAUDE_PROJECT_DIR: c.repo })?.decision, "block");
});

test("not held: another session, a sub-agent, background work, the switch", () => {
  const c = chain();
  assert.equal(stopAt(c, { session_id: "99999999-2222-4333-8444-555555555555" }), null);
  assert.equal(stopAt(c, { agent_id: "a1" }), null);
  assert.equal(stopAt(c, { background_tasks: [{ id: "t", type: "subagent", status: "running" }] }), null);
  assert.equal(stopAt(c, { session_crons: [{ id: "c", schedule: "* * * * *" }] }), null);
  assert.equal(stopAt(c, {}, { BANKER_NO_CHAIN_CONTINUE: "1" }), null);
  assert.equal(stopAt(c)?.decision, "block", "none of those counted or bound anything");
  assert.equal(stopAt(chain({ env: { CLAUDE_CODE_SESSION_ID: "" } })), null, "a run no session is known of");
  assert.equal(stopAt(chain({ runtime: "codex" })), null, "a run of Codex started from this session's shell");
});

test("not held: a run that is done, stopped or failed", () => {
  assert.equal(stopAt(upTo(chain(), "share")), null);
  for (const status of ["stopped", "failed"]) {
    const c = chain();
    pass(c, ["preflight", status, { reason: "x" }]);
    assert.equal(stopAt(c), null, status);
  }
});

/** The text of chain-final.mjs for this run. */
const finalOf = (c) => {
  assert.equal(run("./chain-final.mjs", [c.dir], { cwd: c.repo }).status, 0);
  return readFileSync(join(c.dir, "final.md"), "utf8").trim();
};
const stoppedRun = () => {
  const c = chain();
  pass(c, ["preflight", "stopped", { reason: "까닭" }]);
  return c;
};

// The run of 2026-12-29 on Windows read a part of the text and wrote its own answer.
test("a run that ended: its last answer is the finished text, asked for twice at most", () => {
  const own = { last_assistant_message: "구현은 되어 있지만 멈췄습니다." };
  const c = stoppedRun();
  assert.match(stopAt(c, own).reason, /마지막 답이 아직 아님.*chain-final\.mjs.*final\.md.*첫 줄부터 글자 그대로.*지금 1번째/, "not made yet");
  const text = finalOf(c);
  assert.equal(stopAt(c, { last_assistant_message: text }), null);
  assert.equal(stopAt(c, own), null, "given: what comes later is another matter");
  const cut = stoppedRun();
  const [first] = finalOf(cut).split("\n");
  assert.match(stopAt(cut, { last_assistant_message: `${first}\n\n요약` }).reason, /지금 1번째/, "the first line alone is not the text");
  assert.match(stopAt(cut, { last_assistant_message: `덧붙임\n${finalOf(cut)}` }).reason, /지금 2번째/);
  assert.equal(stopAt(cut, own), null, "asked for often enough");
  const old = chain();
  pass(old, ["preflight", "stopped", { reason: "까닭", t: new Date(Date.now() - 3600_000).toISOString() }]);
  assert.equal(stopAt(old, own), null, "an end of an hour ago");
  assert.equal(stopAt(stoppedRun()), null, "a Claude Code that does not hand over the answer");
  assert.equal(stopAt(stoppedRun(), own, { BANKER_NO_CHAIN_CONTINUE: "1" }), null);
});

// The run of 2026-12-30 on Windows (271w): the text was made, then the folder was removed, and the answer that said so was sent back.
test("a folder of gate records removed after the text was made: the answer that says so is taken, and the text is put right", () => {
  const begun = () => {
    const c = chain(), gates = join(tmp, `ralph-qa-gates.g${++seq}`);
    mkdirSync(gates);
    writeFileSync(join(c.dir, "05-baseline.md"), `${gates}\n`);
    pass(c, ["preflight", "stopped", { reason: "까닭" }]);
    return { c, gates, text: finalOf(c), left: `- 게이트 기록 폴더: 남아 있음(${gates})` };
  };
  const now = "- 게이트 기록 폴더: 남아 있지 않음";
  const right = begun();
  assert.ok(right.text.includes(right.left));
  assert.match(stopAt(right.c, { last_assistant_message: right.text.replace(right.left, `- 게이트 기록 폴더: 정리함(${right.gates})`) }).reason, /최종 보고와 다름/, "it is still there");
  const gone = begun();
  rmSync(gone.gates, { recursive: true });
  assert.equal(stopAt(gone.c, { last_assistant_message: gone.text.replace(gone.left, `- 게이트 기록 폴더: 정리함(${gone.gates})`) }), null);
  assert.equal(readFileSync(join(gone.c.dir, "final.md"), "utf8").trim(), gone.text.replace(gone.left, now));
  const old = begun();
  rmSync(old.gates, { recursive: true });
  const { reason } = stopAt(old.c, { last_assistant_message: old.text });
  assert.ok(reason.includes(`\n- ${now}\n`) && !reason.includes("남아 있음("), reason);
  assert.equal(stopAt(old.c, { last_assistant_message: old.text.replace(old.left, now) }), null);
});

// The run of 2026-12-30: the whole text, with a hash and a seat's lens typed as others.
test("a last answer with another value in it is shown the line and asked for once; spaces, marks and a full stop are no difference", () => {
  const c = stoppedRun(), text = finalOf(c);
  const line = text.split("\n").find((l) => l.startsWith("- 실행 폴더: "));
  const wrong = { last_assistant_message: text.replace(line, `${line}x`).replace("- 검토자 수: 3", "- 검토자 수: 5") };
  const { reason } = stopAt(c, wrong);
  assert.match(reason, /최종 보고와 다름[^\n]*final\.md[^\n]*\n- - 검토자 수: 3[^\n]*\n그 파일을[^\n]*끝까지 다시 읽고[^\n]*많아야 1번/, "the line as the file has it; one that only goes on is in the answer");
  assert.equal(stopAt(c, wrong), null, "once");
  const same = stoppedRun(), told = finalOf(same);
  assert.equal(stopAt(same, { last_assistant_message: told.replaceAll("`", "").replaceAll("| --- |", "|---|").replace(/\.$/, "").replaceAll("\n", "\r\n") }), null);
  const late = stoppedRun(), full = finalOf(late);
  assert.match(stopAt(late, { last_assistant_message: full.replace("- 검토자 수: 3", "- 검토자 수: 5") }).reason, /최종 보고와 다름/);
  assert.match(stopAt(late, { last_assistant_message: "고쳤습니다." }).reason, /마지막 답이 아직 아님.*지금 2번째/, "the line alone is no answer");
  assert.equal(stopAt(late, { last_assistant_message: "고쳤습니다." }), null);
});

test("five stops with nothing new let the turn end; a new record begins the count again", () => {
  const c = chain();
  for (let i = 1; i <= 5; i++) assert.match(stopAt(c, { stop_hook_active: i > 1 }).reason, new RegExp(`${i}/5\\)$`));
  assert.equal(stopAt(c), null);
  assert.equal(stopAt(c, { prompt_id: "p2" }), null, "the user's next words do not begin it again");
  ledger(c.repo, ["event", c.dir, "--stage", "preflight", "--status", "note", "--summary", "x"]);
  assert.match(stopAt(c).reason, /1\/5\)$/);
});

test("a question to the user: `wait` lets that prompt's turns end, and the answer brings the chain back", () => {
  const c = upTo(chain({ auto: false }), "research");
  const held = stopAt(c).reason;
  assert.match(held, /답을 대신 정하지 말고 `node "[^"]+chain-ledger\.mjs" wait "[^"]+" --ask "<물은 것>"` 를 돌린 뒤 같은 물음을 마지막 글로 다시 보냄/);
  const w = ledger(c.repo, ["wait", c.dir, "--ask", "날짜 꼴은 어느 쪽?"]);
  assert.equal(w.code, 0, w.err);
  assert.match(w.json.now, /턴을 끝냄/);
  assert.equal(stopAt(c), null);
  assert.equal(stopAt(c), null, "the same prompt, woken again");
  assert.equal(stopAt(c, { prompt_id: "p2" })?.decision, "block", "after the answer");
  assert.equal(ledger(c.repo, ["show", c.dir]).json.current, "interview", "a wait ends no stage");
  const auto = ledger(chain().repo, ["wait", chain().dir, "--ask", "x"]);
  assert.equal(auto.code, 2);
  assert.match(auto.err, /--auto 실행은 사용자의 답을 기다리지 않습니다/);
  assert.equal(ledger(c.repo, ["wait", c.dir]).code, 2, "no question");
});

test("the approvals the ledger itself asks for are never held, --auto aside", () => {
  const mock = (auto) => {
    const c = upTo(chain({ auto }), "plan");
    ledger(c.repo, ["event", c.dir, "--stage", "mock", "--status", "started"]);
    return c;
  };
  const c = mock(false);
  assert.equal(stopAt(c)?.decision, "block", "no mock yet: nothing to approve");
  writeFileSync(join(c.dir, "mock", "index.html"), "x");
  assert.equal(stopAt(c), null);
  const auto = mock(true);
  writeFileSync(join(auto.dir, "mock", "index.html"), "x");
  assert.equal(stopAt(auto)?.decision, "block");
  const repo = repoAt();
  writeFileSync(join(repo, "a.txt"), "the user's change\n");
  const { json } = ledger(repo, ["init", "--base", ".omc/ultra-chain", "--runtime", "claude", "--exclude"]);
  assert.equal(stopAt({ repo, dir: json.dir }), null, "going on over uncommitted changes");
});

test("a ralph already called is gone on with, not called again", () => {
  const c = upTo(chain(), "mock");
  ledger(c.repo, ["event", c.dir, "--stage", "build", "--status", "started"]);
  writeFileSync(join(c.dir, "05-baseline.md"), "x");
  assert.match(stopAt(c).reason, /`Skill\("oh-my-claudecode:ralph"\)` 을 부름/);
  const state = join(c.repo, ".omc", "state", "sessions", ME);
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, "ralph-state.json"), JSON.stringify({ active: true, started_at: new Date().toISOString(), project_path: c.dir }));
  const { reason } = stopAt(c);
  assert.match(reason, /ralph 는 이미 불렀으니 다시 부르지 않음\. 코드를 더 고치기 전에 파일 도구로 `[^`]*\/prd\.json` 을 씀/);
  assert.doesNotMatch(reason, /Skill\("oh-my-claudecode:ralph"\)/);
  pass(c, ["build", "note", { verdict: { by: "ralph-reviewer", result: "APPROVE" } }]);
  assert.match(stopAt(c).reason, new RegExp(`ralph 의 승인은 기록했는데 ralph 가 아직 켜져 있음[^\n]*state_clear\` 를 \\{"mode": "ralph", "session_id": "${ME}"\\}`));
  writeFileSync(join(state, "ralph-state.json"), JSON.stringify({ active: false }));
  assert.match(stopAt(c).reason, /5단계의 critic 좌석 3개를 새로 띄워/);
});

test("the run written last is the session's: an older one left open does not hold it", () => {
  const c = chain();
  const later = ledger(c.repo, ["init", "--base", ".omc/ultra-chain", "--runtime", "claude", "--auto"]).json.dir;
  writeFileSync(join(later, ".turn.json"), JSON.stringify({ session: ME, at: Date.now() + 1000 }));
  assert.ok(stopAt(c).reason.includes(later.replaceAll("\\", "/")));
  pass({ dir: later }, ["preflight", "stopped", { reason: "x" }]);
  assert.equal(stopAt(c), null);
});

test("empty input, input that is no JSON, and a broken ledger let the turn end without a word", () => {
  const c = chain();
  for (const input of ["", "{", "null", "[]", "\uFEFF{}"]) {
    const r = run("./chain-stop.mjs", [], { cwd: c.repo, input });
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""], JSON.stringify(input));
  }
  appendFileSync(join(c.dir, "events.jsonl"), '{"t":"2026');
  assert.equal(stopAt(c)?.decision, "block", "one cut-off line is not a broken ledger");
  writeFileSync(join(c.dir, "events.jsonl"), "garbage\n");
  assert.equal(stopAt(c), null);
  const d = chain();
  writeFileSync(join(d.dir, "run.json"), "{");
  assert.equal(stopAt(d), null);
  const e = chain();
  writeFileSync(join(e.dir, ".turn.json"), "{");
  assert.equal(stopAt(e), null);
});

test("SKILL.md hangs the hook on Stop, by a path the plugin fills in", () => {
  const head = readFileSync(at("../SKILL.md"), "utf8").split(/\r?\n---/)[0];
  assert.match(head, /\nhooks:\n {2}Stop:\n {4}- hooks:\n {8}- type: command\n {10}command: node\n {10}args: \["\$\{CLAUDE_PLUGIN_ROOT\}\/skills\/ultra-chain\/references\/chain-stop\.mjs"\]\n {10}timeout: 30$/);
});

// ── together with the Stop hook of ultra-interview (hooks/reply-check.mjs) ───

const IVM = "/p/skills/ultra-interview/references/interview.mjs";
const ITEMS = "/tmp/banker-interview-x1/items.json";
const NEW = `${ITEMS}\n[다음 차례]`;
const ASKED = "[보낼 글]\n질문 1\n[보낼 글 끝]";
/** The record of one turn: the user's words, then each call of the script with its output. `ago`: ms before now. */
const recordOf = (c, calls, script = IVM) => {
  const file = join(c.repo, "..", `t ${++seq}.jsonl`);
  const line = (type, content, ago) => JSON.stringify({ type, timestamp: new Date(Date.now() - ago).toISOString(), message: { role: type, content } });
  writeFileSync(file, [line("user", "연쇄를 돌려 줘", 9e6), ...calls.flatMap(([name, out, ago], i) => [
    line("assistant", [{ type: "tool_use", id: `t${i}`, name: "Bash", input: { command: `node "${script}" ${name}` } }], ago),
    line("user", [{ type: "tool_result", tool_use_id: `t${i}`, content: out }], ago)])].join("\n") + "\n");
  return file;
};
/** Both hooks at one stop, as Claude Code runs them: the reasons of [chain-stop, reply-check]. */
const bothAt = (c, calls, answer = "STOPPED(모호성 제거: 까닭)", script = IVM) => {
  const payload = { transcript_path: recordOf(c, calls, script), last_assistant_message: answer };
  const r = run("../../../hooks/reply-check.mjs", [script.split("/").pop()], { cwd: c.repo, input: JSON.stringify({ session_id: ME, cwd: c.repo, prompt_id: "p1", hook_event_name: "Stop", stop_hook_active: false, ...payload }) });
  assert.deepEqual([r.status, r.stderr], [0, ""]);
  return [stopAt(c, payload)?.reason ?? "", r.stdout ? JSON.parse(r.stdout).reason : ""];
};
const MIN = 60_000;
const inInterview = (auto) => {
  const c = upTo(chain({ auto }), "research");
  assert.equal(ledger(c.repo, ["event", c.dir, "--stage", "interview", "--status", "started"]).code, 0);
  return c;
};

test("both hooks, --auto: the chain alone holds the turn, and its answer is the last one once it has stopped", () => {
  const c = inInterview(true);
  for (const calls of [[["new", NEW, MIN]], [["new", NEW, MIN], [`ask "${ITEMS}"`, ASKED, 0]]]) {
    const [chained, interview] = bothAt(c, calls);
    assert.match(chained, /지금은 2\/9/);
    assert.equal(interview, "", "nothing asked for beside the chain's next step");
  }
  pass(c, ["interview", "stopped", { reason: "까닭" }]);
  const text = finalOf(c);
  assert.deepEqual(bothAt(c, [["new", NEW, MIN]], text), ["", ""], "the run of 2026-12-28: the STOPPED answer goes out");
  assert.deepEqual(bothAt(c, [["new", NEW, MIN], [`ask "${ITEMS}"`, ASKED, 0]]), ["", ""], "`ask` run after the stop");
});

test("both hooks, a chain that asks: the interview's questions go out as they are; a chain that ended asks for none", () => {
  const c = inInterview(false);
  assert.match(bothAt(c, [["new", NEW, MIN]])[1], /^인터뷰의 글이 아직 나오지 않았습니다\./);
  assert.equal(ledger(c.repo, ["wait", c.dir, "--ask", "질문 1"]).code, 0);
  const asked = [["new", NEW, MIN], [`ask "${ITEMS}"`, ASKED, 0]];
  const [chained, interview] = bothAt(c, asked, "답을 기다립니다");
  assert.equal(chained, "");
  assert.ok(interview.includes("[보낼 글]\n질문 1\n[보낼 글 끝]"), interview);
  assert.deepEqual(bothAt(c, asked, "질문 1"), ["", ""]);
  pass(c, ["interview", "stopped", { reason: "사용자가 멈춤" }]);
  assert.deepEqual(bothAt(c, asked, finalOf(c)), ["", ""]);
});

test("both hooks: an interview begun after the chain ended, or in another session, is held as ever", () => {
  const c = inInterview(true);
  pass(c, ["interview", "stopped", { reason: "까닭" }]);
  assert.match(bothAt(c, [["new", NEW, -MIN]])[1], /^인터뷰의 글이/);
  const other = chain({ env: { CLAUDE_CODE_SESSION_ID: "another" } });
  assert.match(bothAt(other, [["new", NEW, MIN]])[1], /^인터뷰의 글이/);
});

test("both hooks, lfm called by the chain: its text never pushes out the chain's answer, handed over (--next) or not", () => {
  const LFM = "/p/skills/lfm/scripts/lfm-report.mjs", TABLE = "그룹 3곳";
  const handed = [["new 예약 --next \"다음 일\"", "/tmp/banker-lfm-x1", MIN], ["check 01-masters.md /tmp/banker-lfm-x1", `[넘길 글]\n${TABLE}\n[넘길 글 끝]\n[지금 할 일] 다음 일`, 0]];
  const forgot = [["new 예약", "/tmp/banker-lfm-x1", MIN], ["check 01-masters.md /tmp/banker-lfm-x1", `[보낼 글]\n${TABLE}\n[보낼 글 끝]`, 0]];
  for (const auto of [true, false]) {
    const c = inInterview(auto);
    for (const calls of [handed, forgot]) assert.deepEqual(bothAt(c, calls, undefined, LFM).map(Boolean), [true, false], `going on, auto ${auto}`);
    if (!auto) {
      assert.equal(ledger(c.repo, ["wait", c.dir, "--ask", "질문 1"]).code, 0);
      for (const calls of [handed, forgot]) assert.deepEqual(bothAt(c, calls, "질문 1", LFM), ["", ""], "the question is the answer");
    }
    pass(c, ["interview", "stopped", { reason: "까닭" }]);
    const text = finalOf(c);
    for (const calls of [handed, forgot]) assert.deepEqual(bothAt(c, calls, text, LFM), ["", ""], `stopped, auto ${auto}`);
    const later = [...forgot, ["new 다른 일", "/tmp/banker-lfm-x2", -MIN], forgot[1]];
    assert.ok(bothAt(c, later, undefined, LFM)[1].includes(`[보낼 글]\n${TABLE}\n[보낼 글 끝]`), "called by the user after the chain ended");
  }
  assert.ok(bothAt({ repo: repoAt() }, forgot, undefined, LFM)[1].includes(TABLE), "no chain");
});

test("two runs of one session: a held turn leaves the newer one chosen, for the time of the last write stays a time", () => {
  const old = upTo(chain(), "preflight");
  const { json } = ledger(old.repo, ["init", "--base", ".omc/ultra-chain", "--runtime", "claude", "--exclude", "--auto"]);
  const late = upTo({ repo: old.repo, dir: json.dir }, "mock");
  assert.equal(ledger(old.repo, ["event", late.dir, "--stage", "build", "--status", "started"]).code, 0);
  for (const _ of [1, 2, 3]) {
    assert.match(stopAt(old).reason, /지금은 5\/9 구현\./);
    assert.equal(typeof JSON.parse(readFileSync(join(late.dir, ".turn.json"), "utf8")).at, "number");
  }
});
