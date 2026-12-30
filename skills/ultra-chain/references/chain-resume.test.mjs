// Tests for chain-resume.mjs: how a stage goes on whose skill has been called, over a record made here and the
// real scripts of ultra-interview and lfm. Run from the repo root: node --test skills/ultra-chain/references/chain-resume.test.mjs
import { test, after } from "node:test";
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readHand } from "./chain-resume.mjs";

const at = (name) => fileURLToPath(new URL(name, import.meta.url));
const [LEDGER, FINAL, STOP] = ["./chain-ledger.mjs", "./chain-final.mjs", "./chain-stop.mjs"].map(at);
const [INTERVIEW, LFM] = [at("../../ultra-interview/references/interview.mjs"), at("../../lfm/scripts/lfm-report.mjs")];
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "chain resume 시험-")));
after(() => rmSync(tmp, { recursive: true, force: true }));
const ME = "9f8b5925-a82c-40e3-9934-af4ced8ff034";
const CLEAN = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|CODEX|BANKER|OMC)_/.test(k)));
const slash = (p) => (process.platform === "win32" ? p.replaceAll("\\", "/") : p);
let seq = 0;

/** A chain in a repository of its own, up to `stage`, and the record of its session. */
function chain(stage, { codex = false, auto = true, tracked = false, skip = false } = {}) {
  const root = join(tmp, `c${++seq}`), repo = join(root, "repo"), temp = join(root, "t m p");
  for (const d of [repo, temp]) mkdirSync(d, { recursive: true });
  spawnSync("git", ["init", "-q", repo]);
  if (tracked) for (const args of [["add", "."], ["commit", "-q", "--allow-empty", "-m", "first"]]) spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@localhost", ...args]);
  const record = codex ? join(root, "codex", "sessions", "2026", "12", "29", `rollout-2026-12-29T06-08-39-${ME}.jsonl`) : join(root, "claude", "projects", "-p", `${ME}.jsonl`);
  mkdirSync(join(record, ".."), { recursive: true });
  const timestamp = new Date().toISOString(), args = `${auto ? "--auto " : ""}${skip ? "--skip=research " : ""}마감일 더하기`, typed = `$banker-ultra-chain ${args}`;
  const asked = codex ? [{ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: typed }] } }, { type: "event_msg", payload: { type: "item_completed", item: { type: "UserMessage", content: [{ type: "text", text: typed }] } } }]
    : [{ type: "user", message: { role: "user", content: `<command-name>/banker:ultra-chain</command-name>\n<command-args>${args}</command-args>` } }];
  writeFileSync(record, asked.map((r) => `${JSON.stringify({ timestamp, ...r })}\n`).join(""));
  const env = { ...CLEAN, TMPDIR: temp, TEMP: temp, TMP: temp, ...(codex ? { CODEX_THREAD_ID: ME, CODEX_HOME: join(root, "codex") } : { CLAUDE_CODE_SESSION_ID: ME, CLAUDE_CONFIG_DIR: join(root, "claude") }) };
  const node = (file, args, input = "") => spawnSync(process.execPath, [file, ...args], { cwd: repo, encoding: "utf8", env, input });
  const c = { repo, record, env, codex, node, temp };
  c.ledger = (...args) => { const r = node(LEDGER, args); return { code: r.status, err: r.stderr, json: r.status === 0 ? JSON.parse(r.stdout) : null }; };
  c.dir = c.ledger("init", "--base", codex ? ".omx/ultra-chain" : ".omc/ultra-chain", "--runtime", codex ? "codex" : "claude", "--exclude", ...(auto ? ["--auto"] : []), ...(skip ? ["--skip=research"] : [])).json.dir;
  const all = ["preflight", "research", "interview", "plan", "mock", "build", "qa", "visual", "trace", "share"];
  appendFileSync(join(c.dir, "events.jsonl"), all.slice(0, all.indexOf(stage)).map((id) => `${JSON.stringify({ t: new Date().toISOString(), stage: id, status: skip && id === "research" ? "skipped" : "done", summary: "x", reason: "--skip=research" })}\n`).join(""));
  const begun = c.ledger("event", c.dir, "--stage", stage, "--status", "started");
  assert.equal(begun.code, 0, begun.err);
  c.begun = begun.json;
  c.stop = (more = {}) => { const r = node(STOP, [], JSON.stringify({ session_id: ME, cwd: repo, prompt_id: "p", transcript_path: record, ...more })); return r.stdout ? JSON.parse(r.stdout).reason : null; };
  c.giveUp = () => c.ledger("event", c.dir, "--stage", stage, "--status", "stopped", "--reason", "검사 15개를 고치지 못함");
  c.now = () => c.ledger("show", c.dir).json.now;
  return c;
}
const add = (c, ...rows) => appendFileSync(c.record, rows.map((r) => `${JSON.stringify({ timestamp: new Date().toISOString(), ...r })}\n`).join(""));
/** A call of the session with what came back, in the shape its runtime writes. */
function told(c, name, input, out) {
  const id = `t${++seq}`;
  if (c.codex) return add(c, { type: "response_item", payload: { type: "function_call", name: "exec_command", call_id: id, arguments: JSON.stringify({ cmd: input.command }) } }, { type: "response_item", payload: { type: "function_call_output", call_id: id, output: `Process exited with code 0\nOutput:\n${out}` } });
  return add(c, { type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } }, { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: out }] } });
}
/** A sub-agent of the session (Claude Code) with the record the runtime keeps of it. */
function agent(c, type, description, text, input = {}) {
  const dir = join(c.record.replace(/\.jsonl$/, ""), "subagents"), id = `agent-${++seq}`, row = (type, content) => `${JSON.stringify({ timestamp: new Date().toISOString(), type, message: { id, role: type, content: [{ type: "text", text: content }] } })}\n`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${id}.meta.json`), JSON.stringify({ agentType: type, description }));
  writeFileSync(join(dir, `${id}.jsonl`), row("user", "x") + row("assistant", text));
  told(c, "Agent", { subagent_type: type, description, prompt: "x", ...input }, text);
}
/** The arguments of the calls a text gives, read as the JSON they are. */
const callsIn = (text, tool = "Agent") => [...text.matchAll(new RegExp(`${tool}\\((\\{.*?\\})\\)`, "g"))].map((m) => JSON.parse(m[1]));
/** A sub-agent of Codex, started or refused, as `out` says it. */
function spawned(c, name, out = JSON.stringify({ task_name: `/root/${name}` })) {
  const id = `s${++seq}`;
  add(c, { type: "response_item", payload: { type: "function_call", name: "spawn_agent", call_id: id, arguments: JSON.stringify({ task_name: name, fork_turns: "none", message: "x" }) } }, { type: "response_item", payload: { type: "function_call_output", call_id: id, output: out } });
}
const skill = (c, name) => (c.codex ? told(c, "", { command: `cat /x/skills/banker-${name}/SKILL.md` }, "# x") : told(c, "Skill", { skill: `banker:${name}` }, `Launching skill: banker:${name}`));
/** Runs a script of a skill for real and puts the call into the record. */
function runs(c, script, ...args) {
  const r = c.node(script, args);
  told(c, "Bash", { command: `node "${script}" ${args.map((a) => `"${a}"`).join(" ").replace(/^"(\w+)"/, "$1")}` }, `${r.stdout}${r.stderr}`);
  return r.stdout.split(/\r?\n/)[0];
}
const TABLE = "# 전문가 작업 방식: 옵션 처리\n\n- 분야: CLI\n";
/** The interview as the session of 2026-12-29 left it: lfm's check sent the table back, and nothing was put right. */
function stuckInLfm(c, stage = "interview") {
  if (stage === "interview") skill(c, "ultra-interview");
  const items = stage === "interview" ? runs(c, INTERVIEW, "new", "--auto", "--nested") : null;
  skill(c, "lfm");
  const folder = runs(c, LFM, "new", "입력 검증", "--next", "이어 감"), file = join(folder, "lfm.md");
  writeFileSync(file, TABLE);
  runs(c, LFM, "check", file, folder);
  return { items, folder, file };
}

test("the interview already called: the table of lfm to put right, never the call again; then the way round it, then the stop", () => {
  const c = chain("interview");
  assert.match(c.begun.now, /지금 할 일 하나: `Skill\("banker:ultra-interview"\)` 을 부름/, "not called yet");
  const { items, folder, file } = stuckInLfm(c);
  assert.ok(existsSync(join(folder, ".start.json")) && items.endsWith("items.json"));
  const refused = c.giveUp();
  assert.equal(refused.code, 2);
  const first = /\[지금 할 일\] (.*)/.exec(refused.err)[1];
  assert.match(first, /ultra-interview 는 이미 불렀으니 다시 부르지 않고 이어 함\. lfm 은 이미 불렀으니 다시 부르지 않음\. 마지막 검사가 돌려보낸 것\(고칠 것 \d+개\)/);
  assert.ok(first.includes(`\`${file}\` 에서 고치고`) && first.includes(`check "${file}" "${folder}"`), first);
  assert.ok(c.now().endsWith(first), "`show` says the same");
  const second = c.stop();
  assert.match(second, /1\/5\)$/);
  assert.ok(second.includes(`clean "${folder}" "${file}"`) && second.includes(`\`${items}\` 의 masters 에 적음`), second);
  assert.ok(second.includes(`final "${items}" --auto --nested`), "the command as it is run");
  const third = c.stop();
  assert.match(third, /\{"failed": "lfm 의 검사를 마치지 못함\(고칠 것 \d+개\)", "opened": \[/);
  assert.match(third, /확인하지 못한 조사는 못 한 조사로 적음/);
  const again = c.stop();
  assert.match(again, /lfm 을 두고 이어 감[^\n]*앞에서도 이 일을 청했음[^\n]*3\/5\)$/);
  const other = c.stop();
  assert.match(other, /lfm 을 더 고치지 않고[^\n]*앞에서도 이 일을 청했음[^\n]*4\/5\)$/);
  for (const text of [second, third, again, other]) assert.doesNotMatch(text, /멈추려면|SKILL\.md 의 "멈추는 조건"/, "no way out is told that the ledger would refuse");
  const fourth = c.stop();
  assert.match(fourth, /^[^\n]*지금은 2\/9 모호성 제거\. 지금 할 일 하나: 여기서 멈춤을 기록함\. `node "[^"]+" event "[^"]+" --stage interview --status stopped --reason "<까닭>"`[^\n]*산출물을 지어내지 않음[^\n]*chain-final\.mjs/);
  for (const text of [first, second, third, again, other, fourth]) assert.doesNotMatch(text, /Skill\("banker:/, "no skill is called again");
  assert.equal(new Set([first, second, third, again, other, fourth]).size, 6);
  assert.match(fourth, /5\/5\)$/);
  assert.equal(c.giveUp().code, 0, "the stop the hook asks for is taken");
  const answer = c.node(FINAL, [c.dir]).stdout;
  assert.match(answer, /\[보낼 글\]\nSTOPPED\(모호성 제거: 검사 15개를 고치지 못함\)/);
  assert.match(c.stop({ last_assistant_message: "손으로 쓴 글" }), /마지막 답이 아직 아님/);
  assert.equal(c.stop({ last_assistant_message: readFileSync(join(c.dir, "final.md"), "utf8") }), null);
});

test("each way on is one the scripts take: the clean ends with a text, and the interview takes the failed search", () => {
  const c = chain("interview"), { items, folder, file } = stuckInLfm(c);
  let out = "";
  for (let i = 0; i < 3 && !/\[(?:넘길|보낼) 글\]/.test(out); i++) out = c.node(LFM, ["clean", folder, file]).stdout;
  assert.match(out, /\[넘길 글\]\n전문가 작업 방식 조사 못 함: /);
  assert.ok(!existsSync(folder));
  assert.match(c.now(), /항목의 1차 출처를 열고 `[^`]*items\.json` 을 쓴 뒤 `node "[^"]+interview\.mjs" final /, "lfm is over: the items come next");
  writeFileSync(items, JSON.stringify({ items: [{ n: 1, kind: "I", text: "날짜의 꼴 = YYYY-MM-DD", basis: "요청에 적혀 있음" }], research: [{ query: "README", tool: "파일 읽기", opened: ["README.md"], result: "옵션을 다루는 말이 없음", items: [1] }],
    masters: { failed: "lfm 의 검사를 마치지 못함(고칠 것 15개)", opened: [{ url: "https://clig.dev/", result: "본문을 받음" }] } }));
  assert.match(c.now(), /마지막 출력이 청한 것을 `[^`]*items\.json` 에서 고치고/);
  for (let i = 0; i < 6 && !out.includes("[넘길 글]\n#"); i++) out = c.node(INTERVIEW, ["final", items, "--auto", "--nested"]).stdout;
  assert.match(out, /^\[넘길 글\]\n#[^]*전문가 작업 방식[^]*조사는? ?(?:를 )?마치지 못함/, "a text comes, and says that it was not done");
  const made = items.replace(/\.json$/, ".final.md");
  assert.ok(c.now().includes(`마지막 글은 \`${made}\` 에 이미 나와 있음. 그 글로 \`${slash(c.dir)}/02-spec.md\` 를 씀`));
});

test("a step further on begins anew: work done between two stops gets its own first word", () => {
  const c = chain("interview"), { items } = stuckInLfm(c);
  assert.match(c.stop(), /마지막 검사가 돌려보낸 것/);
  assert.match(c.stop(), /lfm 을 더 고치지 않고/);
  writeFileSync(items, JSON.stringify({ items: [], masters: { failed: "x", opened: [] } }));
  assert.match(c.stop(), /마지막 출력이 청한 것을[^\n]*3\/5\)$/);
  assert.equal(c.giveUp().code, 2, "and there the ledger still sends a stop back");
});

test("a search among the things to put right: whether the tool is there is said as the record has it", () => {
  const say = (more) => {
    const c = chain("interview"), { folder } = stuckInLfm(c), state = join(folder, ".start.json");
    writeFileSync(state, JSON.stringify({ ...JSON.parse(readFileSync(state, "utf8")), brief: "- 한계: 이 대화의 기록에 웹 검색이 한 번도 없음. 지금" }));
    if (more) add(c, more);
    return c.now();
  };
  assert.match(say(), /검색 도구\([^)]*\)가 있으면 지금 부르고, 없으면 그 사실을 한계에 적음/);
  for (const more of [{ type: "attachment", attachment: { type: "deferred_tools_delta", addedNames: ["WebFetch", "WebSearch"] } }, { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "x", content: [{ type: "tool_reference", tool_name: "WebSearch" }] }] } }]) {
    assert.match(say(more), /검색 도구\([^)]*\)는 이 세션에 있으니 지금 부름/);
  }
  assert.ok(readFileSync(LFM, "utf8").includes("웹 검색이 한 번도 없음"), "the words lfm's check says it with");
});

test("Codex has no Stop hook: `show` and the refused stops alone give the same ways, one after the other", () => {
  const c = chain("interview", { codex: true }), { folder, items } = stuckInLfm(c);
  assert.match(c.now(), /ultra-interview 는 이미 불렀으니 다시 부르지 않고 이어 함\. lfm 은 이미 불렀으니/);
  const [first, second, third] = [c.giveUp(), c.giveUp(), c.giveUp()];
  assert.deepEqual([first.code, second.code, third.code], [2, 2, 2]);
  assert.match(first.err, /마지막 검사가 돌려보낸 것/);
  assert.ok(second.err.includes(`clean "${folder}"`) && second.err.includes(`final "${items}" --auto --nested`), second.err);
  assert.match(third.err, /lfm 을 두고 이어 감/);
});

test("the research stage: an lfm that stands still is gone on with and ended the same way", () => {
  const c = chain("research");
  skill(c, "deep-research");
  assert.match(c.now(), /deep-research 는 이미 불렀으니 다시 부르지 않고 이어 함/);
  writeFileSync(join(c.dir, "01-research.md"), "x");
  assert.match(c.now(), /Skill\("banker:lfm"\)/);
  stuckInLfm(c, "research");
  assert.match(c.now(), /lfm 은 이미 불렀으니[^\n]*check "/);
  assert.match(c.stop(), /마지막 검사가 돌려보낸 것/);
  assert.match(c.stop(), /그 글을 `[^`]*\/01-masters\.md` 에 그대로 씀/);
  assert.match(c.stop(), /`[^`]*\/01-masters\.md` 을 "전문가 작업 방식 조사 못 함: lfm 의 검사를 마치지 못함/);
  assert.match(c.stop(), /앞에서도 이 일을 청했음[^\n]*4\/5\)$/);
  assert.match(c.stop(), /--stage research --status stopped[^\n]*5\/5\)$/);
});

test("the plan and the qa: a ralplan or ralph-qa already called is gone on with, by the command its script gave last", () => {
  const plan = chain("plan");
  told(plan, "Skill", { skill: "oh-my-claudecode:ralplan" }, "ok");
  agent(plan, "oh-my-claudecode:critic", "Critic 계획 검토 1회차", "VERDICT: ITERATE");
  assert.match(plan.stop(), /계획 합의\([^)]*\)는 이미 시작했으니 다시 부르지 않음\. 마지막 판정은 Critic 계획 검토 1회차\(critic\) 의 "VERDICT: ITERATE" 임/);
  assert.match(plan.stop(), /정하는 규칙: /);
  assert.match(plan.stop(), /이 일을 정말 할 수 없으면 여기서 멈춤을 기록함[^\n]*3\/5\)$/);
  assert.equal(plan.giveUp().code, 0, "said and taken");
  const qa = chain("qa");
  appendFileSync(join(qa.dir, "events.jsonl"), `${JSON.stringify({ t: new Date().toISOString(), stage: "qa", status: "note", round: 1, tests: [{ where: "local:unit", os: "linux", status: "pass", log: "x" }] })}\n`);
  assert.match(qa.now(), /`Skill\("banker:ralph-qa"\)` 을 부름/);
  skill(qa, "ralph-qa");
  assert.match(qa.now(), /그 스크립트를 아직 돌리지 않았음\. 지금 `node "[^"]+seat-run\.mjs" init` 을 돌리고 그 출력의 next 를 차례로 함/);
  const seats = (name, out) => told(qa, "Bash", { command: `node "/x/ralph-qa/references/seat-run.mjs" ${name}` }, `앞의 글\n${JSON.stringify(out, null, 1)}\nexit 0`);
  seats("verdicts --iter 1", { ok: true, next: ["고친 뒤 차례로", "node /x/seat-run.mjs cleanup --dir /t/ralph-qa.1", "node /x/seat-run.mjs init"] });
  assert.match(qa.now(), /ralph-qa 는 이미 불렀으니 다시 부르지 않고 그 기록을 이어 씀\. 그 스크립트가 마지막에 준 차례에서 아직 돌리지 않은 것부터 돌림: `node \/x\/seat-run\.mjs cleanup --dir \/t\/ralph-qa\.1`, `node \/x\/seat-run\.mjs init`/);
  seats("report --dir /t/v", { ok: true });
  assert.match(qa.now(), /보고까지 냈으니 다시 부르지 않음\.[^\n]*--stage qa --status note --round <k> --report "<v>\/report\.md"`/);
});

// The plan was agreed on; the seats of ralph-qa, run in a sub-agent, say nothing of that agreement.
test("Codex: a verdict given to a sub-agent does not change what the plan stage says next", () => {
  const c = chain("plan", { codex: true }), later = (s) => new Date(Date.now() + s * 1000).toISOString();
  const seat = (name, parent, s, line) => writeFileSync(join(c.record, "..", `rollout-${name.replace("/", "-")}.jsonl`), [{ type: "session_meta", timestamp: later(s), payload: { id: name, session_id: ME, parent_thread_id: parent, agent_path: `/root/${name}` } },
    { type: "event_msg", timestamp: later(s + 1), payload: { type: "task_complete", last_agent_message: `VERDICT: ${line}` } }].map((r) => `${JSON.stringify(r)}\n`).join(""));
  told(c, "", { command: "cat /x/ultra-chain/SKILL.md /x/ralph-qa/references/codex-plan.md" }, "# x");
  seat("plan_architect_r1", ME, 1, "APPROVE");
  seat("plan_critic_r1", ME, 3, "APPROVE");
  const now = c.now();
  assert.match(now, /Critic 이 승인했음\(plan_critic_r1\)/);
  seat("plan_qa/seat1", "child", 6, "ITERATE");
  assert.equal(c.now(), now);
});

test("a call before the stage began, of a sub-agent, or in a record nobody can read is no call of this stage", () => {
  const c = chain("interview");
  const call = { type: "assistant", message: { content: [{ type: "tool_use", id: "a", name: "Skill", input: { skill: "banker:ultra-interview" } }] } };
  add(c, { ...call, timestamp: "2026-01-01T00:00:00.000Z" }, { ...call, isSidechain: true });
  assert.match(c.stop(), /`Skill\("banker:ultra-interview"\)` 을 부름/);
  assert.doesNotMatch(c.stop(), /이미 불렀으면/, "the record says that it was not");
  assert.equal(readHand(0, { env: { CLAUDE_CODE_SESSION_ID: ME, CLAUDE_CONFIG_DIR: join(tmp, "none") } }), null);
  writeFileSync(c.record, '{"timestamp": "cut');
  assert.match(c.stop(), /`Skill\("banker:ultra-interview"\)` 을 부름/);
});

// ── the interview that can still go on ───────────────────────────────────────

const todo = (err) => /\[지금 할 일\] (.*)/.exec(err)[1];
const REPO = { items: [1, 2], opened: ["README.md", "bin/todo.mjs"], result: "저장소 내부만 읽음. 자료는 JSON 배열" };
const ITEMS = [{ n: 1, kind: "I", text: "옵션 이름 = --due", basis: "요청 문장" }, { n: 2, kind: "I", text: "값 형식 = YYYY-MM-DD", basis: "요청 문장" }];
const UNCALLED = [{ failed: "전문가 작업 방식 조사 생략: 저장소 내부 CLI 기능. --skip=research 와 맞춰 lfm 을 부르지 않음", opened: [] }];
/** An interview called, its item file written as `draft`, and its `final` run once. */
function interviewed(draft, opts) {
  const c = chain("interview", opts);
  skill(c, "ultra-interview");
  const items = runs(c, INTERVIEW, "new", "--auto", "--nested");
  const final = (more) => { writeFileSync(items, JSON.stringify({ ...draft, ...more })); return runs(c, INTERVIEW, "final", items, "--auto", "--nested"); };
  return { c, items, final, said: final({}) };
}

test("the run of 2026-12-29 (235w): lfm never called, a stop asked for again and again: refused each time with another way, down to one that ends", () => {
  const { c, items, final, said } = interviewed({ research: [REPO], masters: UNCALLED, items: ITEMS });
  assert.match(said, /^고칠 것 1건/);
  assert.match(final({ noWeb: "조사 안 함: 외부 관행이 답할 항목이 없는 기능" }), /^고칠 것 1건/);
  const first = c.giveUp();
  assert.equal(first.code, 2);
  assert.match(todo(first.err), /다음 차례는 lfm 임\. `Skill\("banker:lfm"\)` 을 부름\. 인자: 요청의 분야 --no-questions --next "[^"]*interview\.mjs' final '[^']*items\.json' --auto --nested"$/);
  const held = c.stop();
  assert.match(held, /lfm 을 아직 한 번도 부르지 않았음[^\n]*1\/5\)$/);
  assert.doesNotMatch(held, /멈추려면|SKILL\.md 의 "멈추는 조건"/);
  assert.match(final({ noWeb: undefined }), /^고칠 것 1건/);
  assert.match(c.ledger("wait", c.dir, "--ask", "어느 쪽으로 할까요").err, /--auto 실행은 사용자의 답을 기다리지 않습니다/);
  told(c, "Bash", { command: "curl -sS https://nodejs.org/api/test.html" }, `<h1>Test runner</h1><p>${"The node:test module facilitates the creation of JavaScript tests. ".repeat(20)}</p>`);
  assert.match(final({ research: [{ ...REPO, opened: [...REPO.opened, "https://nodejs.org/api/test.html"] }] }), /^항목은 모두 맞고 전문가 작업 방식만 모자람/);
  const [second, third] = [c.giveUp(), c.giveUp()];
  assert.deepEqual([second.code, third.code], [2, 2], "the third was taken, and the chain ended there");
  assert.match(todo(second.err), /lfm 을 두고 이어 감\. [^\n]*"failed": "lfm 을 부르지 않아 전문가 작업 방식을 조사하지 않음"[^\n]*많아야 1번 더 돌려보냄/);
  assert.match(third.err, /멈춤을 받지 않고 돌려보냅니다\(지금 3번째\)/);
  assert.doesNotMatch(c.stop(), /여기서 멈춤을 기록함/);
  const words = [first.err, second.err, third.err].map(todo);
  assert.equal(new Set(words).size, 3, "never the same words twice");
  // the last way, done to the letter, ends: with a text that says the search was not made
  let out = "";
  for (let i = 0; i < 6 && !out.startsWith("[넘길 글]"); i++) out = c.node(INTERVIEW, ["final", items, "--auto", "--nested"]).stdout;
  assert.match(out, /^\[넘길 글\]\n[^]*전문가 작업 방식[^]*조사는 마치지 못함/);
  assert.match(todo(c.giveUp().err), /마지막 글은 `[^`]*items\.final\.md` 에 이미 나와 있음\. 그 글로 `[^`]*02-spec\.md` 를 씀/);
});

test("the second way on is a command lfm's script takes", () => {
  const { c } = interviewed({ research: [REPO], masters: UNCALLED, items: ITEMS });
  c.giveUp();
  const way = todo(c.giveUp().err);
  assert.ok(existsSync(/`([^`]+SKILL\.md)`/.exec(way)[1]), way);
  const [, script, args] = /`node "([^"]+lfm-report\.mjs)" (new [^`]+)`/.exec(way);
  const made = c.node(script, [...args.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]));
  assert.match(made.stdout, /banker-lfm-\w+/, made.stderr);
});

test("there is an end: a run that only asks to stop is let go after eight, and the last answer says it need not have been", () => {
  const { c } = interviewed({ research: [REPO], masters: UNCALLED, items: ITEMS });
  for (let i = 0; i < 8; i++) assert.equal(c.giveUp().code, 2, `${i + 1}`);
  assert.equal(c.giveUp().code, 0);
  const text = c.node(FINAL, [c.dir]).stdout;
  assert.match(text, /\[보낼 글\]\nSTOPPED\(모호성 제거: [^\n]*\)\. 사람이 볼 것 1건/);
  assert.match(text, /이어 갈 수 있는 단계를 멈춤: 모호성 제거[^\n]*부르지 않은 스킬: lfm\. 장부가 8번 돌려보냈으나/);
});

test("a stop with cause is taken as before, after two: the user's word, the web out of reach, a script that fell over, no safe side", () => {
  const draft = { research: [REPO], masters: UNCALLED, items: ITEMS };
  const taken = (c, why) => {
    assert.deepEqual([c.giveUp().code, c.giveUp().code, c.giveUp().code], [2, 2, 0], why);
    assert.ok(!readFileSync(join(c.dir, "events.jsonl"), "utf8").includes("couldGo"), why);
  };
  const user = interviewed(draft).c;
  add(user, { type: "user", isMeta: true, message: { role: "user", content: "Stop hook feedback:\n이어 함" } });
  assert.equal(readHand(Date.parse(user.begun.t), { file: user.record }).said, false, "a hook's words are not the user's");
  add(user, { type: "user", message: { role: "user", content: "그만해 주세요" } });
  taken(user, "the user");
  const codex = interviewed(draft, { codex: true }).c;
  add(codex, { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>x</environment_context>" }] } });
  assert.equal(readHand(Date.parse(codex.begun.t), { file: codex.record, codex: true }).said, false);
  add(codex, { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "그만해 주세요" }] } });
  taken(codex, "the user, Codex");
  const shut = interviewed(draft);
  told(shut.c, "Bash", { command: "curl -sS https://nodejs.org/" }, "curl: (6) Could not resolve host: nodejs.org");
  shut.final({ noWeb: "웹 조사 불가: curl: (6) Could not resolve host: nodejs.org" });
  taken(shut.c, "the web");
  const fell = interviewed(draft).c;
  told(fell, "Bash", { command: `node "${INTERVIEW}" final "x"` }, "Error: EACCES: permission denied, open 'x'");
  taken(fell, "the script");
  const stuck = interviewed(draft);
  stuck.final({ items: [...ITEMS, { n: 3, kind: "P", text: "지난 자료를 지움", stuck: "어느 쪽도 되돌릴 수 없음" }] });
  taken(stuck.c, "no safe side");
  const claimed = interviewed({ ...draft, noWeb: "웹 조사 불가: 필요 없음" }).c;
  for (let i = 0; i < 3; i++) assert.equal(claimed.giveUp().code, 2, "a web that nobody tried is not out of reach");
});

// ── --skip=research, read as the interview's own search too (267wa) ───────────

const WHY = "상위 실행의 --skip=research 로 전문가 작업 방식 조사를 생략함";
const LOCAL = { items: [1, 2], opened: ["README.md", "bin/todo.mjs"], result: "저장소 사실만 확인" };
const LAWFUL = [...ITEMS, { n: 3, kind: "I", text: "휴가 기록의 보존 기간 = 근로기준법의 서류 보존 기간이 정하는 값을 따름", basis: "본문 확인 못 함. 근로기준법의 서류 보존 조문에서 확인" }, { n: 4, kind: "I", text: "시각 표기 = ISO 8601", basis: "README 의 보기" }];
const UNSEEN = "웹 조사를 하지 않음: 사용자가 --skip=research 를 줌";
const NO_OPTION = "해당 없음: 새 옵션이 없음";
const SPEC = `# 명세\n\n## 항목과 가정\n- 1. 날짜를 저장함\n\n## 수용 기준\n- AC-1: 날짜가 보임\n\n## 요청 밖에서 정한 것\n- 붙여 쓴 값(--옵션=값): ${NO_OPTION}\n- 되풀이: ${NO_OPTION}\n- 자리: ${NO_OPTION}\n- 모르는 옵션: ${NO_OPTION}\n`;
/** An interview of a chain whose user gave --skip=research, by the arguments the ledger wrote out, or `args`. */
function skipped(args, opts) {
  const c = chain("interview", { skip: true, ...opts });
  const own = /`Skill\("banker:ultra-interview"\)` 을 부름[^`]* 인자: (.*?) 요청 원문과/.exec(c.begun.now)?.[1] ?? "";
  if (!c.codex) assert.equal(own, `--auto --nested --chain "${slash(c.dir)}"`, c.begun.now);
  skill(c, "ultra-interview");
  const made = c.node(INTERVIEW, ["new", ...(args ?? ["--auto", "--nested", "--chain", c.dir])]), items = made.stdout.trim();
  assert.equal(made.status, 0, made.stderr);
  told(c, "Bash", { command: `node "${INTERVIEW}" new` }, made.stdout);
  const final = (draft, { cwd = c.repo } = {}) => { writeFileSync(items, JSON.stringify(draft)); return spawnSync(process.execPath, [INTERVIEW, "final", items, "--auto", "--nested"], { cwd, encoding: "utf8", env: c.env }).stdout; };
  return { c, items, made, final };
}
/** The interview's end taken by the ledger, and what it puts before a person. */
function ended(c) {
  writeFileSync(join(c.dir, "02-spec.md"), SPEC);
  const done = c.ledger("event", c.dir, "--stage", "interview", "--status", "done", "--summary", "명세를 씀");
  assert.equal(done.code, 0, done.err);
  return c.node(FINAL, [c.dir]).stdout.split("## 사람이 볼 것")[1];
}

test("no web page opened after --skip=research: the text comes, says so and is not short, and the interview ends", () => {
  for (const noWeb of [undefined, UNSEEN, "조사 안 함(`--no-research`)", "웹 조사 불가: 사용자가 --skip=research 로 조사 단계를 뺌", "웹 조사 생략: 상위 ultra-chain 의 --skip=research"]) {
    const { c, made, final } = skipped();
    assert.match(made.stderr, /--skip=research 는 앞 단계만 뺀 말이라 이 조사는 함\. 그래도 웹을 열지 않았으면 멈추지 않고/);
    const out = final({ noWeb, research: [LOCAL], masters: { failed: WHY }, items: LAWFUL });
    assert.match(out, /^\[넘길 글\]\n/, `${noWeb}: ${out}`);
    assert.doesNotMatch(out, /미달|확인하지 못한 것\n/);
    assert.ok(out.includes(`\n- ${UNSEEN}\n- 출처를 확인하지 못한 가정(법이나 표준이 정할 수 있음): #3, #4\n`), out);
    assert.match(out, /\| 3 \|[^\n]*\| I \(확인 못 함\) \|[^\n]*\n\| 4 \|[^\n]*\| I \(확인 못 함\) \|/);
    const look = ended(c);
    assert.ok(look.includes(`요구사항을 정하며 웹 조사를 하지 않음. 까닭: ${UNSEEN}`), look);
    assert.match(look, /출처를 확인하지 못한 가정: 휴가 기록의 보존 기간[^\n]*\n\d+\. 출처를 확인하지 못한 가정: 시각 표기 = ISO 8601/);
  }
});

test("the arguments left out, --no-research in their place, another folder to stand in, Codex: the run is found all the same", () => {
  const draft = { research: [LOCAL], items: ITEMS };
  for (const args of [[], ["--no-research"], ["--auto", "--nested", "--no-research"]]) {
    const { c, made, final } = skipped(args);
    assert.doesNotMatch(made.stderr, /--no-research 를 받아/);
    const out = final(draft, { cwd: c.temp });
    assert.match(out, /^\[넘길 글\]\n[^]*전문가 작업 방식 조사를 하지 않음: 사용자가 --skip=research 를 줌[^]*- 웹 조사를 하지 않음: /, out);
    assert.doesNotMatch(out, /미달/);
  }
  assert.match(skipped(undefined, { codex: true }).final(draft), /^\[넘길 글\]\n[^]*- 웹 조사를 하지 않음: /);
});

test("the web opened after --skip=research: taken as any other search, and the note of an earlier end is gone", () => {
  const url = "https://nodejs.org/api/util.html", { c, final } = skipped();
  assert.match(final({ research: [LOCAL], items: LAWFUL }), /^\[넘길 글\]/);
  assert.ok(existsSync(join(c.dir, ".interview.json")));
  told(c, "Bash", { command: `curl -sS ${url}` }, `<h1>Util</h1><p>${"The util module supports the needs of Node.js internal APIs. ".repeat(20)}</p>`);
  assert.match(final({ noWeb: UNSEEN, research: [LOCAL], items: ITEMS }), /웹을 연 기록이 있음: https:\/\/nodejs\.org\/api\/util\.html\. 읽은 것을 research 에 적고 noWeb 은 지움/);
  let out = "";
  for (let i = 0; i < 6 && !out.startsWith("[넘길 글]"); i++) out = final({ noWeb: UNSEEN, research: [LOCAL, { items: [1], opened: [url], result: "본문을 읽음. parseArgs 가 옵션을 읽음" }], masters: { failed: WHY, opened: [] }, items: ITEMS });
  assert.match(out, /^\[넘길 글\]\n/);
  assert.doesNotMatch(out, /미달|웹 조사를 하지 않음/);
  assert.ok(!existsSync(join(c.dir, ".interview.json")));
  assert.doesNotMatch(ended(c), /웹 조사를 하지 않음/);
});

test("--skip=research lets in no source that was not opened, and no other lack", () => {
  const url = "https://www.iso.org/iso-8601-date-and-time-format.html", quote = "3항 “날짜는 네 자리 해와 두 자리 달과 날로 적는다”";
  const { final } = skipped();
  assert.match(final({ noWeb: UNSEEN, research: [LOCAL, { items: [1], opened: [url], result: "날짜 꼴을 읽음" }], items: ITEMS }), /https:\/\/www\.iso\.org\/\S+ 은\(는\) 세션 기록에 연 자취가 없음/);
  const cited = { research: [{ ...LOCAL, items: [1] }], items: [{ n: 1, kind: "E", text: "날짜의 꼴 = YYYY-MM-DD", url, basis: quote }] };
  assert.match(skipped().final(cited), /^고칠 것 1건[^\n]*\n- #1 E 인데 연 웹 주소가 없음\./);
  const claimed = skipped().final({ research: [LOCAL], masters: { failed: WHY, opened: [{ url, result: "본문을 받음" }] }, items: ITEMS });
  assert.match(claimed, /^\[넘길 글\]/);
  assert.ok(!claimed.includes("iso.org"), "an address the record does not know");
  const kept = skipped();
  let out = "";
  for (let i = 0; i < 7 && !out.startsWith("[넘길 글]"); i++) out = kept.final({ ...cited, items: [...cited.items, { n: 2, kind: "I", text: `옵션 이름 = --due${i}`, basis: "요청 문장" }] });
  assert.match(out, /판정: 미달/, "a source that was never opened stays a lack");
});

test("the way is open in that run alone: no --skip, a --skip that is not the user's, a stage over, an interview by itself", () => {
  const draft = { research: [LOCAL], masters: { failed: WHY }, items: ITEMS }, shut = /^고칠 것 1건[^\n]*\n- 조사에 연 웹 주소가 하나도 없음/;
  const plain = chain("interview");
  assert.doesNotMatch(plain.begun.now, /--chain/);
  const alone = (c, ...args) => { const items = c.node(INTERVIEW, ["new", "--auto", ...args]).stdout.trim(); writeFileSync(items, JSON.stringify(draft)); return c.node(INTERVIEW, ["final", items, "--auto"]).stdout; };
  assert.match(alone(plain, "--chain", plain.dir), shut);
  const change = (edit) => { const s = skipped(); edit(s.c.dir); return s.final(draft); };
  const run = (dir, more) => { const file = join(dir, "run.json"); writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), ...more })); };
  const event = (dir, e) => appendFileSync(join(dir, "events.jsonl"), `${JSON.stringify({ t: new Date().toISOString(), ...e })}\n`);
  assert.match(change((dir) => run(dir, { asked: { loose: [{ flag: "--skip=research", given: "작은 일" }] } })), shut);
  assert.match(change((dir) => run(dir, { skip: ["visual"] })), shut);
  assert.match(change((dir) => event(dir, { stage: "research", status: "skipped", unasked: true })), shut);
  const over = skipped().c;
  event(over.dir, { stage: "interview", status: "done", summary: "x" });
  assert.match(alone(over), shut, "asked for by itself once the chain is past it");
  assert.match(plain.node(INTERVIEW, ["new", "--chain", plain.temp]).stderr, /--chain 은 ultra-chain 의 실행 폴더[^]*\[지금 할 일\][^\n]*interview\.mjs" new\n/);
});

test("the ways the ledger gives a run with --skip=research carry --chain, and never send back for lfm once the items are written", () => {
  const { c, items } = skipped();
  writeFileSync(items, JSON.stringify({ research: [LOCAL], masters: { failed: WHY }, items: ITEMS }));
  const back = c.giveUp();
  assert.equal(back.code, 2);
  assert.ok(back.err.includes(`final "${items}" --auto --nested --chain "${slash(c.dir)}"`), back.err);
  assert.match(back.err, /웹을 열지 않았어도 그대로 final 을 돌립니다/);
  assert.doesNotMatch(back.err, /lfm/);
  const [, args] = /interview\.mjs" (final [^`]+)`/.exec(back.err);
  assert.match(c.node(INTERVIEW, [...args.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2])).stdout, /^\[넘길 글\]/);
});

// ── the research, and a stage of which nothing was begun ─────────────────────

const event = (c, ...args) => c.ledger("event", c.dir, ...args);
const human = (c) => c.node(FINAL, [c.dir]).stdout;

test("the research: nothing called, a stop asked for again and again: refused with another way, and the last way ends the stage as not done", () => {
  const c = chain("research");
  const words = [c.giveUp(), c.giveUp(), c.giveUp()].map((r) => { assert.equal(r.code, 2, r.err); return todo(r.err); });
  assert.match(words[0], /`Skill\("banker:deep-research"\)` 을 부름/);
  const [, script] = /첫 명령: `node "([^"]+research-report\.mjs)" new`/.exec(words[1]);
  assert.match(c.node(script, ["new"]).stdout, /research\.json/, "a command its script takes");
  assert.ok(existsSync(/`([^`]+SKILL\.md)`/.exec(words[1])[1]));
  assert.match(words[2], /`[^`]*01-research\.md` 의 첫 줄에 "공개 자료 조사 못 함: deep-research 를 부르지 않음"/);
  writeFileSync(join(c.dir, "01-research.md"), "공개 자료 조사 못 함: deep-research 를 부르지 않음\n\n## 저장소 사실\n\nx\n");
  const lfm = [c.giveUp(), c.giveUp(), c.giveUp()].map((r) => { assert.equal(r.code, 2, r.err); return todo(r.err); });
  assert.match(lfm[0], /`Skill\("banker:lfm"\)` 을 부름/);
  assert.match(lfm[1], /첫 명령: `node "[^"]+lfm-report\.mjs" new "<조사할 방법>" --no-questions --out "[^"]*01-masters\.md" --next "/);
  assert.match(lfm[2], /01-masters\.md` 에 "전문가 작업 방식 조사 못 함: lfm 을 부르지 않음"/);
  assert.equal(new Set([...words, ...lfm]).size, 6);
  writeFileSync(join(c.dir, "01-masters.md"), "전문가 작업 방식 조사 못 함: lfm 을 부르지 않음\n");
  const done = () => event(c, "--stage", "research", "--status", "done", "--summary", "조사하지 못함").code;
  assert.deepEqual([done(), done(), done()], [2, 2, 0], "lfm is asked for as often as before, and then the stage ends");
  assert.equal(event(c, "--stage", "interview", "--status", "started").code, 0);
  const text = human(c);
  assert.match(text, /공개 자료 조사를 하지 않음[^\n]*deep-research 를 부르지 않음/);
  assert.match(text, /전문가 작업 방식 조사를 마치지 못함/);
});

test("the research: a stop is not taken where only the `done` is left, and a web out of reach is taken as before", () => {
  const c = chain("research");
  writeFileSync(join(c.dir, "01-research.md"), "x\n");
  writeFileSync(join(c.dir, "01-masters.md"), "전문가 작업 방식 조사 못 함: lfm 을 부르지 않음\n");
  for (let i = 0; i < 2; i++) assert.equal(event(c, "--stage", "research", "--status", "done", "--summary", "x").code, 2);
  for (let i = 0; i < 3; i++) assert.match(todo(c.giveUp().err), /--stage research --status done/);
  const shut = chain("research");
  skill(shut, "deep-research");
  told(shut, "Bash", { command: 'node "/x/research-report.mjs" offline "/t/offline.json"' }, "[보낼 글]\n웹 조사 불가: curl: (6) Could not resolve host: nodejs.org");
  assert.deepEqual([1, 2, 3].map(() => shut.giveUp().code), [2, 2, 0]);
});

test("the plan, the build, the qa with nothing begun: sent back until the eighth, the first call to the letter, and told to a person at the end", () => {
  const first = { plan: /rules-for-review\.md"` 로 검토 기준을 복사하고 `Skill\("oh-my-claudecode:ralplan"\)` 을 부름\. 인자: --deliberate 요청 원문: [^\n]*task\.md/,
    build: /`node "[^"]+gate-evidence\.mjs" init --cwd "[^"]+"` 를 돌리고/, qa: /gate-evidence\.mjs" run / };
  for (const [stage, call] of Object.entries(first)) {
    const c = chain(stage, { tracked: true }), said = c.giveUp();
    assert.equal(said.code, 2);
    assert.match(todo(said.err), call, stage);
    assert.match(said.err, /필요한 것을 한 번도 부르지 않아 멈춤을 받지 않고 돌려보냅니다\(지금 1번째\)/);
    assert.doesNotMatch(c.stop(), /멈추려면|SKILL\.md 의 "멈추는 조건"/, stage);
    let last = todo(said.err);
    for (let i = 2; i <= 8; i++) {
      const next = c.giveUp();
      assert.equal(next.code, 2, `${stage} ${i}`);
      if (i > 2) assert.notEqual(todo(next.err), last, `${stage} ${i}`);
      last = todo(next.err);
    }
    assert.equal(c.giveUp().code, 0, stage);
    assert.match(human(c), /이어 갈 수 있는 단계를 멈춤: [^\n]*부르지 않은 스킬: [^\n]*ralph[^\n]*장부가 8번, Stop 훅이 1번 돌려보냈으나/, stage);
  }
});

test("the first calls run as they are written: the copy of the rules, the folder of the gates", () => {
  const plan = chain("plan", { tracked: true });
  const [, code, from, to] = /`node -e "([^"]+)" "([^"]+)" "([^"]+)"`/.exec(plan.now());
  assert.equal(plan.node("-e", [code, from, to]).status, 0);
  assert.equal(readFileSync(to, "utf8"), readFileSync(from, "utf8"));
  const build = chain("build", { tracked: true });
  const [, script, cwd] = /`node "([^"]+)" init --cwd "([^"]+)"`/.exec(build.now());
  const made = build.node(script, ["init", "--cwd", cwd]);
  assert.equal(made.status, 0, made.stderr);
  build.node(script, ["cleanup", "--dir", JSON.parse(made.stdout).dir]);
});

test("codex-plan.md read and nothing else: the plan is gone on with, not begun again", () => {
  const c = chain("plan", { codex: true, tracked: true });
  assert.match(c.now(), /codex-plan\.md 로 계획함/);
  told(c, "", { command: "cat /x/skills/banker-ralph-qa/references/codex-plan.md" }, "# x");
  assert.match(c.now(), /계획 합의\(ralplan 이나 codex-plan\.md\)는 이미 시작했으니 다시 부르지 않음/);
  assert.ok(c.now().includes(`\`${slash(c.repo)}/.omx/plans/prd-ultra-chain-${c.dir.split(/[\\/]/).at(-1)}.md\``), c.now());
});

test("no call is lost before the checks see it, whatever its name: every kind of row of both runtimes", () => {
  const texts = ["cat /x/references/codex-plan.md", 'node "/x/interview.mjs" new', 'node "/x/lfm-report.mjs" new', 'node "/x/research-report.mjs" new', 'node "/x/seat-run.mjs" init', 'node "/x/gate-evidence.mjs" run', 'node "/x/ralph-state.mjs" on',
    'node "/x/chain-ledger.mjs" compare "/r"', 'node "/x/chain-report.mjs" "/r"', 'node "/x/chain-final.mjs" "/r"', 'node "/x/capture.mjs" --out', 'node "/x/serve.mjs" "/r"', "/r/mock/index.html", "critic#1", "a-name-no-check-has-yet"];
  const row = (more) => `${JSON.stringify({ timestamp: new Date().toISOString(), ...more })}\n`;
  const claude = (name, input) => row({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "t", name, input }] } });
  const codex = (payload) => row({ type: "response_item", payload: { call_id: "t", ...payload } });
  const kinds = {
    "Claude, a shell": [false, (t) => claude("Bash", { command: t })],
    "Claude, a file": [false, (t) => claude("Write", { file_path: t, content: "x" })],
    "Claude, a sub-agent": [false, (t) => claude("Agent", { description: t, prompt: "x" })],
    "Codex, a function": [true, (t) => codex({ type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd: t }) })],
    "Codex, a custom tool": [true, (t) => codex({ type: "custom_tool_call", name: "exec", input: t })],
  };
  const file = join(tmp, "kinds.jsonl");
  for (const [kind, [isCodex, make]] of Object.entries(kinds)) for (const text of texts) {
    writeFileSync(file, make(text));
    const hand = readHand(0, { file, codex: isCodex });
    assert.ok(hand.ran(new RegExp(text.replace(/[^\w ]/g, "\\$&"))), `${kind}: ${text}`);
    assert.equal(hand.called("codex-plan"), /codex-plan/.test(text), kind);
  }
  writeFileSync(file, claude("Skill", { skill: "banker:no-check-has-yet" }));
  assert.ok(readHand(0, { file }).called("no-check-has-yet"));
  writeFileSync(file, codex({ type: "web_search_call", status: "completed" }));
  assert.equal(readHand(0, { file, codex: true }).search, true);
  writeFileSync(file, row({ type: "attachment", attachment: { type: "deferred_tools_delta", addedNames: ["WebSearch"] } }));
  assert.equal(readHand(0, { file }).search, true);
});

// Two that count, and two more that do not: nothing was done after them.
const IDLE = [2, 2, 2, 2, 0], stops = (c, n = 5) => Array.from({ length: n }, () => c.giveUp().code);
test("the plan, the build, the qa with their next skill called, or a cause on record: the older rule, two and then taken", () => {
  const cases = {
    "a skill called": ["plan", (c) => told(c, "Skill", { skill: "oh-my-claudecode:ralplan" }, "<tool_use_error>Unknown skill</tool_use_error>")],
    "ralph called": ["build", (c) => told(c, "Skill", { skill: "oh-my-claudecode:ralph" }, "ok"), IDLE],
    "the seats of ralph-qa started": ["qa", (c) => { skill(c, "ralph-qa"); told(c, "Agent", { description: "backbone#1", prompt: "x" }, "x"); }, IDLE],
    "ralph-qa's script fell over": ["qa", (c) => { skill(c, "ralph-qa"); told(c, "Bash", { command: 'node "/x/seat-run.mjs" init' }, "Error: EACCES: permission denied"); }],
    "a gate run": ["build", (c) => told(c, "Bash", { command: 'node "/x/gate-evidence.mjs" init --cwd "/r"' }, '{"error":"not-a-git-tree"}')],
    "the user": ["qa", (c) => add(c, { type: "user", message: { role: "user", content: "그만해 주세요" } })],
    "no such skill in the runtime": ["plan", (c) => add(c, { type: "attachment", attachment: { type: "skill_listing", names: ["banker:ralph-qa"] } })],
    "a record that begins later": ["plan", (c) => writeFileSync(c.record, `${JSON.stringify({ timestamp: new Date().toISOString(), type: "assistant", message: { content: [] } })}\n`)],
    "no record": ["plan", (c) => rmSync(c.record)],
  };
  for (const [why, [stage, act, codes = [2, 2, 0]]] of Object.entries(cases)) {
    const c = chain(stage, { tracked: true });
    act(c);
    assert.deepEqual(stops(c, codes.length), codes, why);
    assert.ok(!readFileSync(join(c.dir, "events.jsonl"), "utf8").includes("couldGo"), why);
  }
  const listed = chain("plan", { tracked: true });
  add(listed, { type: "attachment", attachment: { type: "skill_listing", names: ["oh-my-claudecode:ralplan"] } });
  assert.deepEqual([1, 2, 3].map(() => listed.giveUp().code), [2, 2, 2]);
  const codex = chain("plan", { codex: true, tracked: true });
  assert.deepEqual([1, 2, 3].map(() => codex.giveUp().code), [2, 2, 2]);
  const planned = chain("plan", { codex: true, tracked: true });
  told(planned, "", { command: "cat /x/skills/banker-ralph-qa/references/codex-plan.md" }, "# x");
  spawned(planned, "plan_architect_r1");
  assert.deepEqual(stops(planned), IDLE);
});

// ── a stage that needs more than one: what comes next was never called ───────

const note = (c, stage, more) => appendFileSync(join(c.dir, "events.jsonl"), `${JSON.stringify({ t: new Date().toISOString(), stage, status: "note", ...more })}\n`);
const verdict = (by, result = "APPROVE", more = {}) => ({ verdict: { by, result, note: "x" }, ...more });
const left = (c, name) => { const r = c.giveUp(); assert.equal(r.code, 2, `${name}: ${r.err}`); assert.ok(r.err.includes(name), `${name}: ${r.err}`); };
const COST = "ralph-qa 검토(3명, 최대 5회)는 여러 에이전트를 띄우는 큰 비용이라 사용자가 진행 방식을 고른 뒤에 하기로 함";
/** The plan as the session of 2026-12-30 (254w) left it: ralplan called, its two reviewers agreed, ralph-qa never called. */
function agreed(opts) {
  const c = chain("plan", { tracked: true, ...opts });
  if (c.codex) told(c, "", { command: "cat /x/skills/banker-ralph-qa/references/codex-plan.md" }, "# x");
  else told(c, "Skill", { skill: "oh-my-claudecode:ralplan" }, "Launching skill: ralplan");
  if (c.codex) add(c, { type: "response_item", payload: { type: "function_call", name: "spawn_agent", call_id: "s", arguments: '{"task_name": "architect_r1"}' } });
  else for (const who of ["Architect", "Critic"]) told(c, "Agent", { description: `Round-2 ${who} review of ralplan`, subagent_type: "Plan", prompt: "x" }, "VERDICT: APPROVE");
  writeFileSync(join(c.dir, "03-plan.md"), "x\n");
  note(c, "plan", verdict(c.codex ? "banker-plan" : "ralplan"));
  c.stopFor = (reason) => event(c, "--stage", "plan", "--status", "stopped", "--reason", reason);
  return c;
}

test("the run of 2026-12-30 (254w): ralplan agreed, ralph-qa never called: no stop for its cost, by the ledger or the hook, and the end of it is told as it is", () => {
  const c = agreed();
  assert.match(c.stop(), /지금 할 일 하나: `Skill\("banker:ralph-qa"\)` 을 부름[^\n]*1\/5\)$/);
  const first = c.stopFor(COST);
  assert.equal(first.code, 2);
  assert.match(first.err, /한 번도 부르지 않아 멈춤을 받지 않고 돌려보냅니다\(지금 1번째\)\. 부르지 않은 스킬: ralph-qa\./);
  assert.match(human(c), /끝나지 않은 단계에 부르지 않은 것이 있음: 합의 계획\. 까닭: 부르지 않은 스킬: ralph-qa\. 장부가 1번, Stop 훅이 1번 돌려보냈으나/, "the report of a run still open");
  assert.doesNotMatch(c.stop(), /여기서 멈춤을 기록함|멈추려면/);
  assert.equal(c.stopFor(COST).code, 2, "this one was taken, and the chain ended at stage 3 of 9");
  assert.doesNotMatch(c.stop() + c.stop(), /여기서 멈춤을 기록함/);
  assert.equal(c.stopFor(COST).code, 2);
  assert.match(c.stop(), /여기서 멈춤을 기록함[^\n]*이번에는 장부가 받음[^\n]*5\/5\)$/, "the last turn that is held");
  const last = c.stopFor(COST);
  assert.equal(last.code, 0, `what the hook says is so: ${last.err}`);
  const text = human(c);
  assert.match(text, /\[보낼 글\]\nSTOPPED\(합의 계획: 부르지 않은 스킬: ralph-qa\. 적은 까닭: ralph-qa 검토/);
  assert.match(text, /이어 갈 수 있는 단계를 멈춤: 합의 계획\. 까닭: 부르지 않은 스킬: ralph-qa\. 장부가 3번, Stop 훅이 5번 돌려보냈으나/);
});

test("ralph-qa called and then stuck: the stop is taken after two, as before; Codex, which has no hook, has the same two rules", () => {
  const c = agreed();
  told(c, "Skill", { skill: "banker:ralph-qa" }, "<tool_use_error>Unknown skill: banker:ralph-qa</tool_use_error>");
  assert.deepEqual([1, 2, 3].map(() => c.stopFor("Skill 도구의 오류: Unknown skill").code), [2, 2, 0]);
  assert.doesNotMatch(human(c), /부르지 않은 스킬/);
  const codex = agreed({ codex: true });
  for (let i = 0; i < 8; i++) left(codex, "부르지 않은 스킬: ralph-qa");
  assert.equal(codex.stopFor(COST).code, 0, "there is an end to it");
  assert.match(human(codex), /STOPPED\(합의 계획: 부르지 않은 스킬: ralph-qa\./);
  const called = agreed({ codex: true });
  skill(called, "ralph-qa");
  spawned(called, "backbone_1_r1");
  assert.deepEqual([1, 2, 3, 4, 5].map(() => called.stopFor("spawn_agent 의 오류").code), IDLE);
  const blind = agreed();
  rmSync(blind.record);
  assert.deepEqual([1, 2, 3].map(() => blind.stopFor(COST).code), [2, 2, 0], "no record: the older rule");
});

// The run of 2026-12-30 (270w): prepare stopped with no diff, the folder was cleaned up and the plan stage stopped, then a
// verdict typed by hand with no seat, then --no-report.
const RQ = at("../../ralph-qa/references/seat-run.mjs");
function noSeat(opts) {
  const c = agreed(opts);
  for (const [name, text] of [["02-spec.md", "# 명세\n\n## 수용 기준\n- AC-1: 날짜가 보임\n"], ["task.md", "--auto 마감일\n마감일 더하기\n"]]) writeFileSync(join(c.dir, name), text);
  writeFileSync(join(c.repo, ".git", "info", "exclude"), ".omc/\n.omx/\n");
  skill(c, "ralph-qa");
  const home = join(c.temp, "집");
  mkdirSync(home, { recursive: true });
  c.env.HOME = c.env.USERPROFILE = home;
  Object.assign(c.env, { XDG_RUNTIME_DIR: "" });
  const init = c.node(RQ, ["init"]);
  c.d = JSON.parse(init.stdout).dir;
  for (const [name, text] of [["short.md", "사용자 요청: 마감일\n수용 기준:\n- AC-1\n"], ["spec.md", ""]]) writeFileSync(join(c.d, name), text);
  const args = ["prepare", "--dir", c.d, "--repo", c.repo, "--base", "auto", "--id", "kiOmLH", "--no-gates", "계획 검토", "--author-file", join(c.dir, "03-plan.md"), "--author-file", join(c.dir, "02-spec.md"), "--lens", "plan", "--agents", "3"];
  c.prepared = c.node(RQ, args);
  told(c, "Bash", { command: `node "${RQ}" ${args.join(" ")}` }, `Exit code 3\n${c.prepared.stdout}${c.prepared.stderr}`);
  return c;
}
const COMMANDS = /chain-plan\.mjs" "[^"]+" --out "([^"]+)\/short\.md"` 을 돌림[^\n]*seat-run\.mjs" prepare --dir "([^"]+)" [^\n`]*--author-file "[^"]+\/02-spec\.md" --lens plan --agents 3`/;

for (const codex of [false, true]) test(`a plan review with no seat, stopped for no diff: the stop is sent back with the very commands, as often as before (${codex ? "Codex" : "Claude Code"})`, () => {
  const c = noSeat({ codex });
  assert.equal(JSON.parse(c.prepared.stdout).stop, "no-diff", c.prepared.stderr);
  const reason = "prepare 가 no-diff 로 멈춤. review 줄은 author-text 로 막힘";
  const first = c.stopFor(reason);
  assert.equal(first.code, 2);
  assert.deepEqual(COMMANDS.exec(first.err)?.slice(1), [slash(c.d), slash(c.d)], first.err);
  assert.match(first.err, /저자가 썼어도 review 줄로 넣음/);
  assert.equal(c.node(RQ, ["cleanup", "--dir", c.d]).status, 0);
  note(c, "plan", verdict("ralph-qa", "INCONCLUSIVE"));
  assert.match(c.now(), /seat-run\.mjs" init` 을 돌려 그 출력의 dir 를 <d> 로 하고/, "the folder is gone");
  assert.match(c.now(), COMMANDS);
  const second = c.stopFor(reason);
  assert.equal(second.code, 2);
  assert.match(second.err, /좌석이 하나도 뜨지 않았습니다[^\n]*\n\[지금 할 일\]/);
  assert.match(second.err, COMMANDS);
  const last = c.ledger("event", c.dir, "--stage", "plan", "--status", "stopped", "--reason", reason, "--no-report", "좌석을 띄우지 못함");
  assert.equal(last.code, 0, last.err);
});

test("the same stop asked for again and again is taken after as many as before, the folder there or gone", () => {
  const c = noSeat();
  const codes = [c.stopFor("x").code];
  c.node(RQ, ["cleanup", "--dir", c.d]);
  codes.push(c.stopFor("x").code, c.stopFor("x").code);
  assert.deepEqual(codes, [2, 2, 0], "one step, whatever folder its text names");
});

test("seats that were started, a report of no seat and an agent tool that is not there are not told so", () => {
  const seated = noSeat();
  told(seated, "Agent", { description: "backbone#1", prompt: "x" }, "VERDICT: ITERATE");
  assert.doesNotMatch(seated.now(), COMMANDS);
  const reported = noSeat();
  told(reported, "Bash", { command: `node "${RQ}" report --runtime claude --no-gates x` }, "{}");
  assert.doesNotMatch(reported.now(), COMMANDS);
  const none = noSeat({ codex: true });
  spawned(none, "backbone_1", "unsupported call: spawn_agent");
  assert.doesNotMatch(none.now(), COMMANDS);
});

test("work of a stage done without its skill is no call of it", () => {
  const cases = [["plan", (c) => told(c, "Agent", { description: "Architect", prompt: "x" }, "ok"), "ralplan"], ["plan", (c) => writeFileSync(join(c.dir, "03-plan.md"), "x"), "ralplan"], ["build", (c) => writeFileSync(join(c.repo, "new.mjs"), "x"), "gate-evidence"]];
  for (const [stage, act, name] of cases) {
    const c = chain(stage, { tracked: true });
    act(c);
    for (let i = 0; i < 3; i++) left(c, name);
  }
});

test("every stage: each thing it needs, in its order, uncalled and then called", () => {
  const both = (stage, name, prepare, call, codes = [2, 2, 0]) => {
    const never = chain(stage, { tracked: true }), once = chain(stage, { tracked: true });
    for (const c of [never, once]) prepare(c);
    for (let i = 0; i < 3; i++) left(never, name);
    call(once);
    assert.deepEqual(stops(once, codes.length), codes, `${stage}: ${name}`);
  };
  const baseline = (c) => { told(c, "Bash", { command: 'node "/x/gate-evidence.mjs" run --iter 0' }, "{}"); writeFileSync(join(c.dir, "05-baseline.md"), "x\n"); };
  const reviewed = (c) => { baseline(c); told(c, "Skill", { skill: "oh-my-claudecode:ralph" }, "ok"); told(c, "Agent", { description: "구현 검토", prompt: "x" }, "VERDICT: APPROVE"); note(c, "build", verdict("ralph-reviewer")); };
  const gated = (c) => note(c, "qa", { round: 1, tests: [{ where: "local:unit", os: "linux", status: "pass", log: "x" }] });
  both("build", "부르지 않은 스킬: ralph", baseline, (c) => told(c, "Skill", { skill: "oh-my-claudecode:ralph" }, "ok"), IDLE);
  both("build", "하지 않은 것: critic 좌석", reviewed, (c) => told(c, "Agent", { description: "critic#1 1회차", prompt: "x" }, "x"), IDLE);
  both("qa", "부르지 않은 스킬: ralph-qa", gated, (c) => { skill(c, "ralph-qa"); told(c, "Agent", { description: "backbone#1", prompt: "x" }, "x"); }, IDLE);
  both("qa", "하지 않은 것: ralph-qa 의 좌석(하위 에이전트)", (c) => { gated(c); skill(c, "ralph-qa"); }, (c) => told(c, "Agent", { description: "backbone#1", prompt: "x" }, "x"), IDLE);
  both("research", "부르지 않은 스킬: lfm", (c) => { skill(c, "deep-research"); writeFileSync(join(c.dir, "01-research.md"), "x\n"); }, (c) => { skill(c, "lfm"); told(c, "Bash", { command: 'node "/x/lfm-report.mjs" check' }, "Error: EACCES: permission denied"); });
  both("mock", "하지 않은 것: 목업 파일", () => {}, (c) => told(c, "Write", { file_path: join(c.dir, "mock", "cli.html"), content: "x" }, "EPERM"));
  both("trace", "과정 보고서(chain-report.mjs)", () => {}, (c) => told(c, "Bash", { command: 'node "/x/chain-report.mjs" "/r"' }, "Error"));
  both("share", "미리보기 서버(serve.mjs)", () => {}, (c) => told(c, "Bash", { command: 'node "/x/serve.mjs" "/r"' }, "Error: EADDRINUSE"));
});

test("the visual stage: the comparison, the pictures of framed output, the judges", () => {
  const viewed = () => {
    const c = chain("visual", { tracked: true });
    writeFileSync(join(c.dir, "mock", "index.html"), "x");
    writeFileSync(join(c.dir, "mock", "cli.html"), "<pre>x</pre>");
    return c;
  };
  const shot = (c) => { for (const k of ["mock", "actual"]) writeFileSync(join(c.dir, "visual", `${k}-cli.png`), "x"); };
  const judged = viewed();
  shot(judged);
  for (let i = 0; i < 3; i++) left(judged, "하지 않은 것: 판정자");
  told(judged, "Agent", { description: "judge#1", prompt: "x" }, "x");
  assert.equal(judged.giveUp().code, 0, "asked for often enough already");
  assert.deepEqual([1, 2, 3].map(() => viewed().giveUp().code), [2, 2, 2]);
  const app = viewed();
  assert.deepEqual(stops(app), IDLE, "an app that does not come up is no camera never called");
});

test("a stage not begun: stopped before its first call it is held to the same needs", () => {
  const c = chain("plan", { tracked: true }), to = (status, stage) => event(c, "--stage", stage, "--status", status, "--reason", "사용자가 고른 뒤에 함");
  note(c, "plan", { status: "done" });
  for (let i = 0; i < 3; i++) assert.match(to("stopped", "build").err ?? "", /부르지 않은 스킬: ralph/);
  assert.match(c.ledger("show", c.dir).json.now, /--stage mock --status started/);
  add(c, { type: "user", message: { role: "user", content: "여기서 그만" } });
  assert.equal(to("stopped", "build").code, 0, "the user's word");
});

// ── a skill called, and none of the sub-agents it works by ───────────────────

const TRIED = "이 실행 환경에서 하위 에이전트 합의 루프를 끝까지 돌리지 못함";
const kinds = (c, ...names) => add(c, { type: "attachment", attachment: { type: "agent_listing_delta", addedTypes: names, removedTypes: [] } });
const OMC = ["oh-my-claudecode:planner", "oh-my-claudecode:architect", "oh-my-claudecode:critic", "Plan", "general-purpose"];
/** The plan as the session of 2026-12-30 (263w) left it: ralplan called, and no sub-agent. */
function idlePlan(...names) {
  const c = chain("plan", { tracked: true });
  if (names.length) kinds(c, ...names);
  told(c, "Skill", { skill: "oh-my-claudecode:ralplan", args: "--deliberate" }, "Launching skill: oh-my-claudecode:ralplan");
  c.stopFor = (reason) => event(c, "--stage", "plan", "--status", "stopped", "--reason", reason);
  c.plan = `${slash(c.repo)}/.omc/plans/ultra-chain-${c.dir.split(/[\\/]/).at(-1)}.md`;
  c.write = () => { mkdirSync(join(c.repo, ".omc", "plans"), { recursive: true }); writeFileSync(c.plan, "# 계획\n"); };
  return c;
}

test("the run of 2026-12-30 (263w): ralplan called, no sub-agent, the same stop again and again: sent back with the call itself until the eighth, and told as not tried", () => {
  const c = idlePlan(...OMC);
  for (let i = 1; i <= 8; i++) {
    const { code, err } = c.stopFor(TRIED);
    assert.equal(code, 2, `the third was taken: ${i}`);
    assert.ok(err.includes(`(지금 ${i}번째). 하지 않은 것: 계획 검토자(하위 에이전트).`), err);
    const [call] = callsIn(err);
    assert.deepEqual([call.subagent_type, call.description], ["oh-my-claudecode:planner", "계획 초안"]);
    assert.ok(call.prompt.includes(`계획 파일 하나만 쓴다: ${c.plan}.`) && call.prompt.includes(`${slash(c.dir)}/task.md(요청 원문)`), call.prompt);
    assert.doesNotMatch(call.prompt, /<[^>]*>|undefined|null/, "nothing left to fill in");
  }
  assert.equal(c.stopFor(TRIED).code, 0, "there is an end to it");
  const text = human(c);
  assert.match(text, /STOPPED\(합의 계획: 하지 않은 것: 계획 검토자\(하위 에이전트\)\. 스크립트가 센 사실: 이 단계에서 띄운 하위 에이전트 0\(띄우려 한 기록도 없음\)\. 적은 까닭: 이 실행 환경에서/);
  assert.match(text, /합의 계획: [^\n]*까닭: 이 실행 환경에서[^\n]*\. 스크립트가 센 사실: 이 단계에서 띄운 하위 에이전트 0/);
  assert.match(text, /이어 갈 수 있는 단계를 멈춤: 합의 계획\. 까닭: 하지 않은 것: 계획 검토자/);
});

test("the plan, one call after another: the planner, the Architect, the Critic, the record, ralph-qa", () => {
  const c = idlePlan(...OMC);
  writeFileSync(join(c.dir, "02-spec.md"), "x");
  assert.equal(callsIn(c.now())[0].subagent_type, "oh-my-claudecode:planner");
  c.write();
  const [architect] = callsIn(c.now());
  assert.deepEqual([architect.subagent_type, architect.description], ["oh-my-claudecode:architect", "Architect 계획 검토 1회차"]);
  assert.match(architect.prompt, /^먼저 \S.*\/rules-for-review\.md 를 끝까지 읽고 그 파일의 `검토자` 절로 판정하라\./);
  assert.ok(architect.prompt.includes(`계획: ${c.plan}.`) && architect.prompt.includes(`함께 볼 자료: ${slash(c.dir)}/02-spec.md.`), architect.prompt);
  assert.ok(existsSync(/^먼저 (.*?) 를 끝까지/.exec(architect.prompt)[1]), "the rules are there to be read");
  agent(c, architect.subagent_type, architect.description, "architectStatus: WATCH", architect);
  const [critic] = callsIn(c.now());
  assert.deepEqual([critic.subagent_type, critic.description], ["oh-my-claudecode:critic", "Critic 계획 검토 1회차"]);
  assert.doesNotMatch(critic.prompt, /Architect/, "OMC keeps the Architect's answer from the Critic");
  agent(c, critic.subagent_type, critic.description, "1. AC-2 의 시험이 없음\nVERDICT: ITERATE", critic);
  const again = c.now();
  assert.match(again, /마지막 판정은 Critic 계획 검토 1회차\(critic\) 의 "VERDICT: ITERATE" 임\. 지적대로 계획을 고쳐/);
  assert.equal(callsIn(again)[0].description, "Architect 계획 검토 2회차");
  assert.match(callsIn(again)[0].prompt, /앞 회차의 blocker 와 처리: 계획의 `## 앞 회차의 지적과 처리` 절/);
  for (const [type, name, line] of [["architect", "Architect", "architectStatus: CLEAR"], ["critic", "Critic", "VERDICT: APPROVE"]]) agent(c, `oh-my-claudecode:${type}`, `${name} 계획 검토 2회차`, line);
  assert.match(c.now(), /Critic 이 승인했음\(Critic 계획 검토 2회차\(critic\)\)[^\n]*"by": "ralplan", "result": "APPROVE"/);
  writeFileSync(join(c.dir, "03-plan.md"), "x\n");
  note(c, "plan", verdict("ralplan"));
  assert.match(c.now(), /`Skill\("banker:ralph-qa"\)` 을 부름/);
});

test("the kind of a sub-agent is one the runtime listed; with no list, OMC's own name", () => {
  const kind = (c, plan) => { if (plan) c.write(); return callsIn(c.now())[0].subagent_type; };
  assert.equal(kind(idlePlan()), "oh-my-claudecode:planner");
  assert.equal(kind(idlePlan("Plan", "general-purpose")), "general-purpose", "Plan writes no file");
  assert.equal(kind(idlePlan("Plan", "general-purpose"), true), "Plan");
});

test("a sub-agent tool that is not there or not allowed: the stop is taken at once, with the error beside the reason", () => {
  const refused = (c, out) => { const id = `r${++seq}`; add(c, { type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name: "Agent", input: { description: "계획 초안", prompt: "x" } }] } }, { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, is_error: true, content: out }] } }); };
  const gone = idlePlan();
  assert.equal(gone.stopFor(TRIED).code, 2);
  refused(gone, "<tool_use_error>Error: No such tool available: Agent</tool_use_error>");
  assert.equal(gone.stopFor("No such tool available: Agent").code, 0);
  assert.match(human(gone), /이 단계에서 띄운 하위 에이전트 0\(띄우려다 받은 오류: Error: No such tool available: Agent\)/);
  assert.doesNotMatch(human(gone), /이어 갈 수 있는 단계를 멈춤/);
  const kind = idlePlan();
  refused(kind, "Agent type 'oh-my-claudecode:planner' not found. Available agents: Plan, general-purpose");
  assert.deepEqual([1, 2, 3, 4].map(() => kind.stopFor(TRIED).code), [2, 2, 2, 2], "another kind can still be started");
  const codex = chain("plan", { codex: true, tracked: true });
  told(codex, "", { command: "cat /x/ralph-qa/references/codex-plan.md" }, "# x");
  spawned(codex, "plan_architect_r1", "agent thread limit reached (max 6)");
  assert.deepEqual([1, 2, 3].map(() => codex.giveUp().code), [2, 2, 2], "a limit passes");
  spawned(codex, "plan_architect_r1", "unsupported call: spawn_agent");
  assert.equal(codex.giveUp().code, 0);
});

test("nothing done since the last stop was sent back: not counted, twice; a file or a sub-agent makes it count again", () => {
  const begun = () => { const c = idlePlan(); agent(c, "oh-my-claudecode:architect", "Architect 계획 검토 1회차", "architectStatus: BLOCK"); return c; };
  const c = begun();
  assert.match(c.stopFor(TRIED).err, /이 자리에서 돌려보내는 것은 2번까지입니다\(지금 1번째\)/);
  for (const n of [1, 2]) assert.match(c.stopFor(TRIED).err, new RegExp(`한 일이 없어\\(하위 에이전트도 산출물도 늘지 않음\\) 정한 횟수에 넣지 않고 다시 돌려보냄\\(이렇게는 2번까지, 지금 ${n}번째\\)`));
  assert.match(c.stopFor(TRIED).err, /2번까지입니다\(지금 2번째\)/);
  assert.equal(c.stopFor(TRIED).code, 0);
  assert.doesNotMatch(human(c), /띄운 하위 에이전트 0/, "one was started");
  for (const work of [(x) => writeFileSync(join(x.dir, "notes.md"), "x"), (x) => writeFileSync(join(x.repo, "new.mjs"), "x"), (x) => told(x, "Agent", { description: "조사", prompt: "x" }, "x")]) {
    const w = begun();
    assert.equal(w.stopFor(TRIED).code, 2);
    work(w);
    assert.match(w.stopFor(TRIED).err, /지금 2번째/);
    assert.equal(readFileSync(join(w.dir, "events.jsonl"), "utf8").includes('"idle"'), false);
  }
});

test("ralph-qa's seats: the calls of `prepare`, word for word, then the command that takes their answers", () => {
  const seats = [["backbone#1(critic)", "1"], ["backbone-si#3(critic)", "3"]].map(([seat, n]) => ({ seat, prompt: `이 파일을 끝까지 읽고 그대로 하라: /t/ralph-qa.1/seat-${n}.md` }));
  const out = `${JSON.stringify({ command: "prepare", seats, next: ["seats 의 좌석을 모두 띄우고", "node '/x/seat-run.mjs' verdicts --iter 1 --from '/t/ralph-qa.1'"], ok: true }, null, 2)}\nexit=0`;
  for (const codex of [false, true]) {
    const c = chain("qa", { codex, tracked: true });
    note(c, "qa", { round: 1, tests: [{ where: "local:unit", os: "linux", status: "pass", log: "x" }] });
    skill(c, "ralph-qa");
    told(c, "Bash", { command: "node '/x/seat-run.mjs' prepare --dir /t/ralph-qa.1" }, out);
    const text = c.now(), calls = callsIn(text, codex ? "spawn_agent" : "Agent");
    assert.deepEqual(calls, seats.map(({ seat, prompt }, i) => (codex ? { task_name: ["backbone_1_r1", "backbone_si_3_r1"][i], fork_turns: "none", message: prompt } : { subagent_type: "Plan", description: seat, prompt })));
    assert.match(text, /답을 모두 받으면 바로 `node '\/x\/seat-run\.mjs' verdicts --iter 1/);
    if (codex) { for (const { task_name } of calls) spawned(c, task_name); } else for (const call of calls) told(c, "Agent", call, "VERDICT: APPROVE");
    assert.doesNotMatch(c.now(), /spawn_agent\(|Agent\(/);
    assert.match(c.now(), /아직 돌리지 않은 것부터 돌림: `node '\/x\/seat-run\.mjs' verdicts/);
  }
});

test("Codex: the plan written, then the words of codex-plan.md filled in for each reviewer; a ralph called and not begun gets its first command", () => {
  const c = chain("plan", { codex: true, tracked: true }), dir = join(c.repo, ".omx", "plans");
  writeFileSync(join(c.dir, "task.md"), "--auto 마감일 더하기\n값은 $& 와 $1 그대로");
  told(c, "", { command: "cat /x/ralph-qa/references/codex-plan.md" }, "# x");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "prd-due.md"), "x");
  assert.match(c.now(), /계획 파일이 아직 없음/, "the test plan belongs to it");
  writeFileSync(join(dir, "test-spec-due.md"), "x");
  const text = c.now(), [call] = callsIn(text, "spawn_agent");
  assert.deepEqual([call.task_name, call.fork_turns, Object.keys(call).length], ["plan_architect_r1", "none", 3]);
  assert.ok(call.message.includes(`계획: ${slash(dir)}/prd-due.md, ${slash(dir)}/test-spec-due.md. 둘 다`) && call.message.includes("작업 전문:\n--auto 마감일 더하기\n값은 $& 와 $1 그대로\n"), call.message);
  assert.match(call.message, /너는 이 계획을 쓰지 않은 Architect 검토자다[^]*볼 것:\n계획이 말하는 파일[^]*사전 부검 3개가/);
  assert.doesNotMatch(call.message, /<[^>\n]*>|Critic|2회차부터/, "nothing left to fill in");
  spawned(c, "plan_architect_r1");
  const [critic] = callsIn(c.now(), "spawn_agent");
  assert.equal(critic.task_name, "plan_critic_r1");
  assert.match(critic.message, /Architect 의 답 전문:\n<답 그대로>/);
  assert.match(c.now(), /message 의 "<\.\.\.>" 만 실제 글로 바꿈/);
  const build = chain("build", { codex: true, tracked: true });
  writeFileSync(join(build.dir, "05-baseline.md"), "x\n");
  skill(build, "ralph");
  assert.match(build.now(), /ralph 는 이미 불렀으니 다시 부르지 않음\. 이 세션이 시작해 열어 둔 실행이 없음\. 지금 `node "[^"]+gate-evidence\.mjs" init --cwd "[^"]+"` 를 돌리고[^\n]*ralph-state\.mjs" start --dir "<g>"/);
});

test("Codex: a ralph whose folder is gone is told by the session's record: ended, begun again, refused, or not to be seen", () => {
  const c = chain("build", { codex: true, tracked: true }), ralph = (name, out) => told(c, "", { command: `node '/x/banker-ralph/scripts/ralph-state.mjs' ${name} --dir '/t/g'` }, out);
  writeFileSync(join(c.dir, "05-baseline.md"), "x\n");
  skill(c, "ralph");
  const begins = /ralph-state\.mjs" start --dir "<g>"/;
  ralph("start", '{ "ok": true, "baseline": "run" }');
  assert.match(c.now(), begins);
  ralph("done", '{\n  "ok": false,\n  "status": "active"\n}');
  assert.match(c.now(), begins, "a refused done ended nothing");
  ralph("done", '{\n  "command": "done",\n  "ok": true,\n  "status": "complete",\n  "line": "RALPH COMPLETE iter=2"\n}');
  const text = c.now();
  assert.match(text, /이 세션의 ralph 는 done 으로 끝났음\. 새로 시작하지 않고 그 검토자의 승인을 기록함: [^\n]*"by":"ralph-reviewer","result":"APPROVE"[^\n]*--stage build --status note --file "/);
  assert.doesNotMatch(text, begins);
  ralph("start", '{ "ok": true }');
  assert.match(c.now(), begins);
  ralph("done", "Script running with cell ID 7");
  assert.match(c.now(), /그 결과를 확인하지 못함\. done 이 RALPH COMPLETE 를 냈으면 새로 시작하지 않고 [^\n]*ralph-reviewer[^\n]*\. 내지 않았으면 [^\n]*ralph-state\.mjs" start --dir "<g>"/);
});

// ── what the record of a consent on the plan may not say ─────────────────────

const put = (c, name, body) => { const file = join(c.dir, name); writeFileSync(file, JSON.stringify(body)); return file; };
const consent = (c, more = {}, note = "Architect CLEAR, Critic APPROVE") => event(c, "--stage", "plan", "--status", "note", "--file", put(c, ".event.json", { verdict: { by: c.codex ? "banker-plan" : "ralplan", result: "APPROVE", note }, ...more }));
const WAITING = { checklist: [{ item: "목업과 구현, 수용 시험 미실행", why: "이번 턴에서 아직 도달하지 않음" }] };

for (const codex of [false, true]) {
  test(`work whose turn has not come is sent back twice, then taken (${codex ? "Codex" : "Claude Code"})`, () => {
    const c = chain("plan", { codex });
    const first = consent(c, WAITING, "합의함. ralph-qa 계획 검토는 미실행");
    assert.equal(first.code, 2);
    assert.match(first.err, /하지 않은 일로 적었습니다\(시험, 목업, 구현, ralph-qa 의 계획 검토\)/);
    assert.match(first.err, /그 항목과 문장만 빼고[^\n]*많아야 2번, 지금 1번째/);
    assert.ok(existsSync(join(c.dir, ".event.json")), "the file is there to be put right");
    assert.match(consent(c, WAITING).err, /지금 2번째/);
    assert.equal(consent(c, WAITING).code, 0, "there is an end to it");
  });
}

test("what is really left out, a stop and a skipped stage may say so", () => {
  const c = chain("plan");
  assert.equal(consent(c, { checklist: [{ item: "OS 시험 미검증: linux", why: "--boxes=none" }, { item: "웹 조사를 하지 않음", why: "--skip=research" }] }).code, 0);
  const user = chain("plan", { auto: false });
  assert.equal(event(user, "--stage", "plan", "--status", "stopped", "--file", put(user, ".event.json", { reason: "사용자가 멈추라고 함", ...WAITING })).code, 0);
  const less = chain("plan"), run = join(less.dir, "run.json");
  writeFileSync(run, JSON.stringify({ ...JSON.parse(readFileSync(run, "utf8")), skip: ["mock"] }));
  assert.equal(consent(less, { checklist: [{ item: "목업 미실행" }] }).code, 0);
});

/** The reviewers of a plan, one after the other: [who, line, start, end] in seconds from now. */
function reviewed(c, ...seats) {
  const later = (s) => new Date(Date.now() + s * 1000).toISOString(), write = (file, rows) => writeFileSync(file, rows.map((r) => `${JSON.stringify(r)}\n`).join(""));
  if (c.codex) told(c, "", { command: "cat /x/ralph-qa/references/codex-plan.md" }, "# x");
  else told(c, "Skill", { skill: "oh-my-claudecode:ralplan" }, "ok");
  const dir = c.codex ? join(c.record, "..") : join(c.record.replace(/\.jsonl$/, ""), "subagents");
  mkdirSync(dir, { recursive: true });
  seats.forEach(([who, line, from, to], i) => {
    if (c.codex) {
      const round = 1 + seats.slice(0, i).filter((s) => s[0] === who).length;
      write(join(dir, `rollout-s${i}.jsonl`), [{ type: "session_meta", timestamp: later(from), payload: { id: `s${i}`, session_id: ME, parent_thread_id: ME, agent_path: `/root/plan_${who}_r${round}` } },
        { type: "event_msg", timestamp: later(to), payload: { type: "task_complete", last_agent_message: line } }]);
      return;
    }
    const row = (s, type, text) => ({ timestamp: later(s), type, message: { id: `m${i}`, role: type, content: [{ type: "text", text }] } });
    writeFileSync(join(dir, `agent-r${i}.meta.json`), JSON.stringify({ agentType: `oh-my-claudecode:${who}`, description: `${who} ${i}` }));
    write(join(dir, `agent-r${i}.jsonl`), [row(from, "user", "x"), row(to, "assistant", line)]);
  });
  return c;
}
const [CLEAR, ITERATE, APPROVE] = ["architectStatus: CLEAR", "VERDICT: ITERATE", "VERDICT: APPROVE"];
const ROUND1 = [["architect", CLEAR, 1, 5], ["critic", ITERATE, 2, 6]];

for (const codex of [false, true]) {
  test(`a plan mended after ITERATE and shown to the Critic alone is no consent: twice sent back, then taken and told (${codex ? "Codex" : "Claude Code"})`, () => {
    const c = reviewed(chain("plan", { codex }), ...ROUND1, ["critic", APPROVE, 8, 9]);
    assert.match(c.now(), /뒤에 고친 계획을 Critic 만 다시 봤음\. 같은 계획을 Architect 에게도 보임/);
    for (const nth of [1, 2]) {
      const { code, err } = consent(c);
      assert.equal(code, 2);
      assert.match(err, new RegExp(`모두 다시 봐야 합니다\\([^)]*지금 ${nth}번째\\)[^]*"VERDICT: ITERATE" 뒤에 고친 계획을 Critic 만`));
    }
    assert.equal(consent(c).code, 0);
    assert.match(human(c), /고친 계획을 Architect 에게 다시 보이지 않고 합의로 적음\. 까닭: 검토자의 기록에 /);
    const both = reviewed(chain("plan", { codex }), ...ROUND1, ["architect", CLEAR, 7, 9], ["critic", APPROVE, 8, 10]);
    assert.match(both.now(), /Critic 이 승인했음/);
    assert.equal(consent(both).code, 0, "both saw it");
    assert.doesNotMatch(human(both), /다시 보이지 않고/);
  });
}

test("the call for the Architect comes with it; asked after the Critic counts, and one round with no objection is a consent", () => {
  const c = reviewed(chain("plan"), ...ROUND1, ["critic", APPROVE, 8, 9]), dir = join(c.repo, ".omc", "plans");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `ultra-chain-${c.dir.split(/[\\/]/).at(-1)}.md`), "# 계획\n");
  const [call] = callsIn(consent(c).err);
  assert.deepEqual([call.subagent_type, call.description], ["oh-my-claudecode:architect", "Architect 계획 검토 2회차"]);
  assert.equal(consent(reviewed(chain("plan"), ...ROUND1, ["critic", APPROVE, 8, 9], ["architect", CLEAR, 10, 11])).code, 0);
  assert.equal(consent(reviewed(chain("plan"), ["architect", CLEAR, 1, 5], ["critic", APPROVE, 2, 6])).code, 0);
  assert.equal(consent(reviewed(chain("plan"), ["critic", ITERATE, 1, 3], ["architect", CLEAR, 2, 5], ["critic", APPROVE, 8, 9])).code, 2, "an Architect that was at work already saw the plan of before");
  assert.equal(consent(chain("plan")).code, 0, "no reviewer on record: nothing can be told");
});

// The run of 2026-12-30 on Windows (271w): stage 0 said that lfm and the web were left out, and the interview used both.
test("the interview's end keeps what the session's record holds of lfm and the web, in both runtimes", () => {
  const ended = (c) => {
    writeFileSync(join(c.dir, "02-spec.md"), "# 명세\n\n- 마감일을 받음\n");
    let r;
    for (let i = 0; i < 4 && r?.code !== 0; i++) r = c.ledger("event", c.dir, "--stage", "interview", "--status", "done");
    assert.equal(r.code, 0, r.err);
    return readFileSync(join(c.dir, "events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).findLast((e) => e.stage === "interview" && e.status === "done").searched;
  };
  const fetched = (c, out) => told(c, "Bash", { command: `node "${LFM}" fetch "/t/banker-lfm-x" "https://example.com/a"` }, out);
  for (const codex of [false, true]) {
    const c = chain("interview", { codex, skip: true });
    runs(c, LFM, "new", "입력 검증");
    fetched(c, "[받음] https://example.com/a (120자, 이름)");
    assert.deepEqual(ended(c), { lfm: true, web: true }, `codex ${codex}`);
    const none = chain("interview", { codex, skip: true });
    fetched(none, "[받지 못함] https://example.com/a curl: (6)");
    assert.equal(ended(none), undefined, "a page that was not reached is no search");
  }
  const claude = chain("interview", { skip: true });
  told(claude, "WebSearch", { query: "x" }, "결과");
  assert.deepEqual(ended(claude), { web: true });
  const codex = chain("interview", { codex: true, skip: true });
  add(codex, { type: "response_item", payload: { type: "web_search_call", status: "completed" } });
  assert.deepEqual(ended(codex), { web: true });
});

test("the last stage's next step names the command that removes the folder of the gate records, while there is one", () => {
  const c = chain("share"), gates = join(c.temp, "ralph-qa-gates.a1");
  assert.doesNotMatch(c.now(), /cleanup/);
  mkdirSync(gates);
  writeFileSync(join(c.dir, "05-baseline.md"), `\`${gates}\`\n`);
  assert.match(c.now(), /미리보기 서버를 띄우고 게이트 기록 폴더를 `node "[^"]*ralph-qa\/references\/gate-evidence\.mjs" cleanup --dir "[^"]*ralph-qa-gates\.a1"` 로 지운 뒤 /);
});
