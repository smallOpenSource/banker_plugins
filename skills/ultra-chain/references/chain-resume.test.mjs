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
function chain(stage, { codex = false, auto = true } = {}) {
  const root = join(tmp, `c${++seq}`), repo = join(root, "repo"), temp = join(root, "t m p");
  for (const d of [repo, temp]) mkdirSync(d, { recursive: true });
  spawnSync("git", ["init", "-q", repo]);
  const record = codex ? join(root, "codex", "sessions", "2026", "12", "29", `rollout-2026-12-29T06-08-39-${ME}.jsonl`) : join(root, "claude", "projects", "-p", `${ME}.jsonl`);
  mkdirSync(join(record, ".."), { recursive: true });
  writeFileSync(record, "");
  const env = { ...CLEAN, TMPDIR: temp, TEMP: temp, TMP: temp, ...(codex ? { CODEX_THREAD_ID: ME, CODEX_HOME: join(root, "codex") } : { CLAUDE_CODE_SESSION_ID: ME, CLAUDE_CONFIG_DIR: join(root, "claude") }) };
  const node = (file, args, input = "") => spawnSync(process.execPath, [file, ...args], { cwd: repo, encoding: "utf8", env, input });
  const c = { repo, record, env, codex, node, temp };
  c.ledger = (...args) => { const r = node(LEDGER, args); return { code: r.status, err: r.stderr, json: r.status === 0 ? JSON.parse(r.stdout) : null }; };
  c.dir = c.ledger("init", "--base", codex ? ".omx/ultra-chain" : ".omc/ultra-chain", "--runtime", codex ? "codex" : "claude", "--exclude", ...(auto ? ["--auto"] : [])).json.dir;
  const all = ["preflight", "research", "interview", "plan", "mock", "build", "qa"];
  appendFileSync(join(c.dir, "events.jsonl"), all.slice(0, all.indexOf(stage)).map((id) => `${JSON.stringify({ t: new Date().toISOString(), stage: id, status: "done", summary: "x" })}\n`).join(""));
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
  const fourth = c.stop();
  assert.match(fourth, /^[^\n]*지금은 2\/9 모호성 제거\. 지금 할 일 하나: 여기서 멈춤을 기록함\. `node "[^"]+" event "[^"]+" --stage interview --status stopped --reason "<까닭>"`[^\n]*산출물을 지어내지 않음[^\n]*chain-final\.mjs/);
  for (const text of [first, second, third, fourth]) assert.doesNotMatch(text, /Skill\("banker:/, "no skill is called again");
  assert.equal(new Set([first, second, third, fourth]).size, 4);
  assert.match(c.stop(), /4\/5\)$/);
  assert.match(c.stop(), /여기서 멈춤을 기록함[^\n]*5\/5\)$/);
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

test("Codex has no Stop hook: `show` and the refused stops alone give the same ways, and the third stop is taken", () => {
  const c = chain("interview", { codex: true }), { folder, items } = stuckInLfm(c);
  assert.match(c.now(), /ultra-interview 는 이미 불렀으니 다시 부르지 않고 이어 함\. lfm 은 이미 불렀으니/);
  const [first, second] = [c.giveUp(), c.giveUp()];
  assert.deepEqual([first.code, second.code], [2, 2]);
  assert.match(first.err, /마지막 검사가 돌려보낸 것/);
  assert.ok(second.err.includes(`clean "${folder}"`) && second.err.includes(`final "${items}" --auto --nested`), second.err);
  assert.equal(c.giveUp().code, 0);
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
  assert.match(c.stop(), /--stage research --status stopped/);
});

test("the plan and the qa: a ralplan or ralph-qa already called is gone on with, by the command its script gave last", () => {
  const plan = chain("plan");
  told(plan, "Skill", { skill: "oh-my-claudecode:ralplan" }, "ok");
  assert.match(plan.stop(), /계획 합의\([^)]*\)는 이미 시작했으니 다시 부르지 않음\. 남은 차례/);
  assert.match(plan.stop(), /정하는 규칙: /);
  assert.match(plan.stop(), /이 일을 정말 할 수 없으면 여기서 멈춤을 기록함[^\n]*3\/5\)$/);
  assert.equal(plan.giveUp().code, 0, "said and taken");
  const qa = chain("qa");
  appendFileSync(join(qa.dir, "events.jsonl"), `${JSON.stringify({ t: new Date().toISOString(), stage: "qa", status: "note", round: 1, tests: [{ where: "local:unit", os: "linux", status: "pass", log: "x" }] })}\n`);
  assert.match(qa.now(), /`Skill\("banker:ralph-qa"\)` 을 부름/);
  skill(qa, "ralph-qa");
  assert.match(qa.now(), /그 출력이 보이지 않으면 `node "[^"]+seat-run\.mjs" init` 부터/);
  const seats = (name, out) => told(qa, "Bash", { command: `node "/x/ralph-qa/references/seat-run.mjs" ${name}` }, `앞의 글\n${JSON.stringify(out, null, 1)}\nexit 0`);
  seats("verdicts --iter 1", { ok: true, next: ["고친 뒤 차례로", "node /x/seat-run.mjs cleanup --dir /t/ralph-qa.1", "node /x/seat-run.mjs init"] });
  assert.match(qa.now(), /ralph-qa 는 이미 불렀으니 다시 부르지 않고 그 기록을 이어 씀\. 그 스크립트가 마지막에 준 차례에서 아직 돌리지 않은 것부터 돌림: `node \/x\/seat-run\.mjs cleanup --dir \/t\/ralph-qa\.1`, `node \/x\/seat-run\.mjs init`/);
  seats("report --dir /t/v", { ok: true });
  assert.match(qa.now(), /보고까지 냈으니 다시 부르지 않음\.[^\n]*--stage qa --status note --round <k> --report "<v>\/report\.md"`/);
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
