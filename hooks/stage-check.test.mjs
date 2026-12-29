// stage-check.mjs: ultra-init 과 all-in-one 이 단계를 남기고 끝내는 것을 막는 Stop 훅
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { decide, run } from "./stage-check.mjs";

const here = dirname(fileURLToPath(import.meta.url)), tmp = realpathSync(mkdtempSync(join(tmpdir(), "stage check 시험-")));
after(() => rmSync(tmp, { recursive: true, force: true }));

// ---------- 기록 만들기(Claude Code 2.1.358 의 세션 기록에서 본 꼴) ----------
const T0 = Date.parse("2026-12-28T10:00:00.000Z"), WIN = "C:\\box-run.CyKklT\\job\\project", RQ = "C:/box-run.CyKklT/src/skills/ralph-qa/references";
let n = 0;
const stamp = (s) => new Date(T0 + s * 1000).toISOString();
const word = (content, more = {}) => ({ type: "user", timestamp: stamp(0), entrypoint: "cli", message: { role: "user", content }, ...more });
const call = (skill, args, more) => word(`<command-message>banker:${skill}</command-message>\n<command-name>/banker:${skill}</command-name>\n<command-args>${args}</command-args>`, more);
function tool(name, input, out = "ok", more = {}) {
  const id = `toolu_${(n += 1)}`;
  return [{ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } }, { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: out, ...more }] } }];
}
const say = (text) => ({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } });
const bash = (command, out, more) => tool("Bash", { command }, out, more);
const skill = (name, more) => tool("Skill", { skill: name, args: "x" }, "Launching skill: x", more);
const lines = (items, eol = "\n") => items.flat(3).map((x) => JSON.stringify(x)).join(eol) + eol;

const TYPED = call("ultra-init", "--short --qa tests 할 일 목록 CLI 를 만들어 줘"), TYPED_ONE = call("all-in-one", "--short --qa=tests slugify 를 고쳐 줘");
const OMC = `omc ralph verify --help 2>&1 | grep -q 'Usage: omc ralph verify' && echo "omc ok" || echo "omc CLI missing or too old"`;
const omc = bash(OMC, "omc ok"), noOmc = bash(OMC, "omc CLI missing or too old");
const COST = `node '${RQ}/run-cost.mjs' start '${WIN}' --question-tool no; echo "exit=$?"`;
const cost = bash(COST, "정해짐: 답할 사용자가 없는 실행이라 묻지 않고 한도 없이 진행함\nralph 의 인자 끝에 글자 그대로 붙일 줄:\n비용 한도: ...\nexit=0");
const asked = bash(COST, "copied\r\n아직 정해지지 않음. 지금 사용자에게 한 번 묻고 답을 기다린다.\r\n[물을 글]\r\n한도를 정해 주세요.\r\n[물을 글 끝]\r\nexit=1");
const ralplan = skill("oh-my-claudecode:ralplan"), ralph = skill("oh-my-claudecode:ralph"), ralphQa = skill("banker:ralph-qa");
const base = bash(`node '${RQ}/gate-evidence.mjs' run --dir 'C:/g' --id tests --cmd 'npm test' --timeout 600 --iter 0 --cwd '${WIN}'`, '{\n  "command": "run",\n  "kind": "observed",\n  "id": "tests",\n  "iter": 0,\n  "exit": 0\n}');
const report = (end) => bash(`node '${RQ}/seat-run.mjs' report --dir 'C:/v' --gates 'C:/g'`, `{\n  "command": "report",\n  "ok": true,\n  "end": "${end}",\n  "text": []\n}`);
const notOver = bash(`node '${RQ}/seat-run.mjs' report --dir 'C:/v'`, 'Exit code 3\n{\n  "command": "report",\n  "ok": false,\n  "stop": "not-over"\n}', { is_error: true });
const wrote = (file) => tool("Write", { file_path: file, content: "x" }, `File created successfully at: ${file}`);
const guard = bash(COST, "PreToolUse:Bash hook error: [EFFECT GUARD] this Bash call writes into .omc\\state\\effects", { is_error: true });

// 세션 하나: 검토자의 기록과 OMC 의 상태를 담은 폴더
let made = 0;
function session({ verdicts = [], state = {}, prd } = {}) {
  const id = `aaaaaaaa-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`, config = join(tmp, `cfg ${made}`), repo = join(tmp, `repo ${made}`);
  const seats = join(config, "projects", "p", id, "subagents"), omcDir = join(repo, ".omc", "state", "sessions", id);
  for (const d of [seats, omcDir]) mkdirSync(d, { recursive: true });
  verdicts.forEach(([role, line], i) => {
    const row = (s, extra) => JSON.stringify({ timestamp: stamp(s), ...extra });
    writeFileSync(join(seats, `agent-a${i}.jsonl`), `${row(10 * i + 1, { type: "user", message: { role: "user", content: "검토" } })}\n${row(10 * i + 9, { type: "assistant", message: { id: `m${i}`, role: "assistant", content: [{ type: "text", text: `근거\n${line}` }] } })}\n`);
    writeFileSync(join(seats, `agent-a${i}.meta.json`), JSON.stringify({ agentType: `oh-my-claudecode:${role}`, description: `${role} ${i}` }));
  });
  for (const [mode, more] of Object.entries(state)) writeFileSync(join(omcDir, `${mode}-state.json`), JSON.stringify({ active: true, started_at: new Date().toISOString(), ...more }));
  if (prd) writeFileSync(join(omcDir, "prd.json"), JSON.stringify({ userStories: prd.map((passes, i) => ({ id: `US-${i}`, passes })) }));
  return { id, repo, env: { CLAUDE_CONFIG_DIR: config, CLAUDE_PROJECT_DIR: repo } };
}
const GOOD = [["architect", "architectStatus: CLEAR"], ["critic", "VERDICT: APPROVE"]], BAD = [["architect", "architectStatus: WATCH"], ["critic", "VERDICT: ITERATE"]];
const plain = session(), good = session({ verdicts: GOOD });

function stop(items, answer, { name = "ultra-init", at = plain, input = {}, env = {}, eol } = {}) {
  const given = { session_id: at.id, transcript_path: "x", cwd: at.repo, stop_hook_active: false, last_assistant_message: answer, ...input };
  return decide(given, name, { env: { ...at.env, ...env }, read: () => lines(items, eol) })?.reason ?? "";
}
const todo = (reason) => /^\[지금 할 일\] ([^:]+): /m.exec(reason)?.[1] ?? "";
const fed = (reason) => word(`Stop hook feedback:\n${reason}`, { isMeta: true });
const SKIP = "STOPPED(ralplan, ralph, ralph-qa 건너뜀): 기능은 구현하고 검증했지만 단계를 밟지 않았습니다.\n작업이 작아서 전체 파이프라인의 비용을 감당할 이유가 없다고 판단했습니다.";

// ---------- 막음 ----------
const SMALL_RUN = [TYPED, omc, wrote("C:/box-run.CyKklT/job/project/todo.mjs"), wrote(`${WIN}\\todo.test.mjs`), bash("npm test", "pass 9"), tool("Edit", { file_path: `${WIN}\\README.md` })];

test("막음: 도구만 확인하고 제품을 직접 만든 ultra-init. 되돌리지 않고 계획으로 돌아가는 길과 첫 단계의 명령을 냄(Windows 경로, CRLF)", () => {
  for (const eol of ["\n", "\r\n"]) {
    const reason = stop(SMALL_RUN, SKIP, { eol });
    assert.match(reason, /^ultra-init 의 단계가 남았습니다\(ralplan, 기준선, ralph, ralph-qa\)\./);
    assert.equal(todo(reason), "비용 한도");
    assert.ok(reason.includes(`node "${join(here, "..", "skills", "ralph-qa", "references").replace(/\\/g, "/")}/run-cost.mjs" start "${plain.repo.replace(/\\/g, "/")}" --question-tool `), reason);
    assert.match(reason, /고친 제품 파일이 있습니다\(C:\/box-run\.CyKklT\/job\/project\/todo\.mjs, C:\\box-run[^)]*README\.md\)\. 되돌리지 않습니다\.[^\n]*git stash, git reset, git checkout, git restore 도 쓰지 않습니다/);
    assert.match(reason, /기준선은 `git worktree add --detach <tmp> HEAD`/);
    assert.equal(reason.match(/\[지금 할 일\]/g).length, 1);
  }
});

test("막음: 비용 한도를 묻고 끝낸 all-in-one. 답할 사용자가 없는 실행(claude -p)일 때만이고, 사용자가 있으면 기다림", () => {
  const items = (entrypoint) => [{ ...TYPED_ONE, entrypoint }, omc, asked], answer = "**[all-in-one] 준비 단계에서 멈춤: 비용 한도 답이 필요합니다.**";
  assert.equal(todo(stop(items("sdk-cli"), answer, { name: "all-in-one", eol: "\r\n" })), "비용 한도");
  assert.equal(stop(items("cli"), answer, { name: "all-in-one" }), "");
  assert.equal(todo(stop([TYPED_ONE, omc], answer, { name: "all-in-one" })), "비용 한도", "스크립트를 돌리지 않고 물음");
});

test("막음: 남은 첫 단계 하나와 그 호출만 냄", () => {
  const planned = [TYPED, omc, cost, ralplan], built = [...planned, base, ralph];
  const at = (items, more) => stop(items, "다음 단계로 가겠습니다.", more);
  const cases = [
    ["ralplan", at([TYPED, omc, cost]), /Skill\("oh-my-claudecode:ralplan"\)[^\n]*Phase 1/],
    ["계획의 검토", at(planned, { at: session({ verdicts: BAD }) }), /검토 1회, Architect: architectStatus: WATCH, Critic: VERDICT: ITERATE/],
    ["계획의 검토", at(planned), /Architect: 판정 없음, Critic: 판정 없음/],
    ["기준선", at(planned, { at: good }), /gate-evidence\.mjs" init --cwd "[^\n]*--iter 0/],
    ["ralph", at([...planned, base], { at: good }), /Skill\("oh-my-claudecode:ralph"\)/],
    ["ralph-qa", at(built, { at: good }), /Skill\("banker:ralph-qa"\)[^\n]*--lens=both/],
    ["ralph-qa", at(built, { at: session({ prd: [true, true] }) }), /직접 돌린 시험은 이것을 대신하지 않습니다/],
    ["ralph 의 마무리", at(built, { at: session({ prd: [true, false] }) }), /ralph-signoff\.mjs"/],
    ["ralph-qa 의 report", at([...built, ralphQa]), /seat-run\.mjs" report/],
    ["ralph-qa 의 report", at([...built, ralphQa, notOver]), /끝말이 나올 때까지/],
  ];
  for (const [name, reason, call] of cases) {
    assert.equal(todo(reason), name, reason);
    assert.match(reason, call);
  }
  const deep = [call("ultra-init", "만들어 줘"), omc, cost];
  assert.match(stop(deep, "끝"), /`--deliberate` 와 /);
  assert.doesNotMatch(at([TYPED, omc, cost]), /--deliberate/);
});

test("막음: 끝난 뒤 온 알림의 턴, 도는 동안 넣은 말, Skill 도구로 부른 스킬, 부르다 다시 부른 같은 스킬", () => {
  const items = [TYPED, omc, cost];
  assert.equal(todo(stop([...items, word("<task-notification>끝</task-notification>")], "끝")), "ralplan");
  assert.equal(todo(stop([...items, { type: "attachment", attachment: { type: "queued_command", commandMode: "prompt", prompt: "한글도 되게 해 줘" } }], "끝")), "ralplan");
  assert.equal(todo(stop([word("알아서 만들어 줘"), tool("Skill", { skill: "banker:ultra-init", args: "할 일 앱" }), omc], "끝")), "비용 한도");
  assert.equal(todo(stop([...items, ralplan, base, ralph, tool("Skill", { skill: "banker:ultra-init", args: "x" })], "끝")), "ralph-qa", "한 일을 잊지 않음");
});

// ---------- 막지 않음 ----------
test("막지 않음: ralph-qa 의 report 가 나온 실행. 끝말이 APPROVE 가 아니어도 둠", () => {
  for (const end of ["APPROVE(모델축 미커버 — 저자 요청)", "ITERATE", "INCONCLUSIVE"]) {
    const items = [TYPED, omc, cost, ralplan, base, ralph, skill("oh-my-claudecode:ai-slop-cleaner"), ralphQa, notOver, report(end), skill("oh-my-claudecode:cancel")];
    assert.equal(stop(items, "완료", { at: good }), "", end);
    assert.equal(stop([TYPED_ONE, ...items.slice(1)], "ALL-IN-ONE COMPLETE", { at: good, name: "all-in-one", eol: "\r\n" }), "", end);
  }
});

test("막지 않음: 도구 확인이 떨어짐", () => {
  assert.equal(stop([TYPED, noOmc], "omc 를 먼저 깔아 주세요."), "");
  assert.equal(todo(stop([TYPED, noOmc, bash("npm i -g oh-my-claude-sisyphus@latest", "ok"), omc], "깔았습니다.")), "비용 한도", "고친 뒤");
});

test("막지 않음: ralplan 의 합의 없음. 회차가 남았으면 한 번 막고, 그래도 STOPPED 면 둠", () => {
  const items = [TYPED, omc, cost, ralplan], five = session({ verdicts: Array(5).fill(BAD).flat() }), two = session({ verdicts: [...BAD, ...BAD] });
  assert.equal(stop(items, "STOPPED(합의 없음, 검토 5회)", { at: five }), "");
  const reason = stop(items, "STOPPED(합의 없음, 검토 2회)", { at: two });
  assert.equal(todo(reason), "계획의 검토");
  assert.equal(stop([...items, fed(reason)], "STOPPED(사용자가 정할 것: 번호를 다시 쓸지)", { at: two, input: { stop_hook_active: true } }), "");
});

test("합의한 계획: 뒤 회차의 Architect 가 architectStatus: OK 로 답하거나 판정 줄이 없어도, 마지막 Critic 의 판정으로 봄", () => {
  const first = [["architect", "architectStatus: BLOCK"], ["critic", "VERDICT: ITERATE"]], items = [TYPED, omc, cost, ralplan];
  for (const line of ["architectStatus: OK", "남은 지적은 없습니다."]) {
    const next = (critic) => todo(stop(items, "계획을 마쳤습니다.", { at: session({ verdicts: [...first, ["architect", "architectStatus: CLEAR"], ["critic", "VERDICT: ITERATE"], ["architect", line], ["critic", critic]] }) }));
    assert.notEqual(next("VERDICT: APPROVE"), "계획의 검토", line);
    assert.equal(next("VERDICT: ITERATE"), "계획의 검토", line);
  }
});

test("막지 않음: ralph 의 막힘과 ralph-qa 의 멈춤은 STOPPED 로 바로 끝낼 수 있음. 건너뛰었다는 말은 아님", () => {
  const built = [TYPED, omc, cost, ralplan, base, ralph], opts = { at: good };
  assert.equal(stop(built, "STOPPED(결제 서비스의 자격 증명이 없음)", opts), "");
  assert.equal(stop([...built, ralphQa], "STOPPED(사용자가 정할 것: 옛 주소를 남길지)", opts), "");
  for (const why of ["Phase 3 건너뜀", "Stage 3 skipped", "ralph-qa 생략"]) assert.equal(todo(stop(built, `STOPPED(${why})`, opts)), "ralph-qa", why);
});

// 2026-12-28, Windows 의 all-in-one: 좌석 하나가 글자를 잘못 읽고 낸 blocker 를 두고 1/5 에서 멈춰 사용자에게 기각을 물음
test("막음: ralph-qa 의 report 없이 그 판정이나 반복을 까닭으로 댄 STOPPED. 한 번만 막고, 마지막 next 의 명령을 줌", () => {
  const built = [TYPED_ONE, omc, cost, ralplan, base, ralph], opts = { at: good, name: "all-in-one" }, why = "STOPPED(ralph-qa ITERATE, 반복 1/5, 원인: 검토 좌석의 사실 오독)";
  const seatRun = (verb, next, tail = "") => bash(`node '${RQ}/seat-run.mjs' ${verb} --max 5 2>&1 | head -60; echo "exit=$?"`, `${JSON.stringify({ command: verb, ok: true, dir: "C:\\v", next }, null, 2)}\n${tail}exit=0`);
  const items = [...built, ralphQa, seatRun("prepare", ["띄운다", "node verdicts"]), seatRun("verdicts", ["다음 반복(2)을 돈다", `node '${RQ}/seat-run.mjs' init`])];
  for (const eol of ["\n", "\r\n"]) {
    const reason = stop(items, why, { ...opts, eol });
    assert.equal(todo(reason), "ralph-qa 의 report");
    assert.ok(reason.includes(`마지막에 낸 다음 할 일입니다:\n다음 반복(2)을 돈다\nnode '${RQ}/seat-run.mjs' init\n`), reason);
    assert.doesNotMatch(reason, /node verdicts/);
    assert.equal(stop([...items, fed(reason)], why, { ...opts, input: { stop_hook_active: true } }), "", "한 번만");
  }
  for (const said of ["`STOPPED(INCONCLUSIVE: 세션 모델 좌석 0개)`", "STOPPED(남은 blocker 는 사용자가 기각할지 정할 것)"]) assert.match(stop([...built, ralphQa], said, opts), /report 를 그 SKILL\.md 의 인자로[^\n]*다시 판정합니다\.\n/, said);
  assert.equal(todo(stop(built, why, opts)), "ralph-qa", "부르지도 않음");
  assert.equal(stop([...items, notOver], "STOPPED(반복 2 에 필요한 결제 서비스의 자격 증명이 없음)", opts), "", "사용자만 풀 수 있음");
  assert.equal(stop([...items, report("ITERATE(한도 소진)")], why, opts), "", "report 가 나옴");
  assert.equal(stop(built, "STOPPED(Critic REJECT 가 세 번 이어짐)", opts), "", "ralph 의 검토자");
});

test("막지 않음: ralph 앞의 STOPPED 는 한 번 막은 뒤에 받음. 작업이 작다, 비용이 든다는 까닭은 받지 않음", () => {
  const items = [TYPED, omc, cost], told = fed(stop(items, SKIP)), active = { input: { stop_hook_active: true } };
  assert.ok(stop(items, "STOPPED(배포 서버의 자격 증명이 없음)"));
  assert.equal(stop([...items, told], "STOPPED(배포 서버의 자격 증명이 없음)", active), "");
  for (const why of ["ralplan 건너뜀", "작업이 작아서 파이프라인이 필요 없음", "비용이 많이 듦", "the task is too small"]) assert.ok(stop([...items, told], `STOPPED(${why})`, active), why);
});

// 2026-12-30, Windows 의 ultra-chain: 계획 합의 뒤 비용을 까닭으로 ralph-qa 를 부르지 않고 멈춤. 같은 말이 이 훅을 지나가지 않는지 봄
test("막음: 다음 스킬을 한 번도 부르지 않고 비용이나 사용자의 선택을 까닭으로 댄 STOPPED. 같은 단계의 세 번까지 막고, 부르지 않은 스킬을 적게 함", () => {
  const cost3 = "STOPPED(ralph-qa 검토(3명, 최대 5회)는 여러 에이전트를 띄우는 큰 비용이라 사용자가 진행 방식을 고른 뒤에 하기로 함)", choice = "STOPPED(사용자가 진행 방식을 고른 뒤에 이어 가기로 함)";
  const planned = [TYPED, omc, cost], built = [...planned, ralplan, base, ralph], active = { at: good, input: { stop_hook_active: true } };
  for (const [items, name, left] of [[planned, "ralplan", "ralplan, ralph, ralph-qa"], [[...planned, ralplan, base], "ralph", "ralph, ralph-qa"], [built, "ralph-qa", "ralph-qa"]]) {
    for (const why of [cost3, choice]) {
      const first = stop(items, why, { at: good });
      assert.equal(todo(first), name, why);
      assert.ok(first.includes(`\`부르지 않은 스킬: ${left}\``), first);
      assert.ok(stop([...items, fed(first), fed(first)], why, active), `${name}: ${why}`);
      assert.equal(stop([...items, fed(first), fed(first), fed(first)], why, active), "", "끝이 있음");
    }
  }
  assert.equal(stop([...built, ralphQa], "STOPPED(하위 에이전트를 띄우는 도구가 없음)", { at: good }), "", "부른 뒤에 막힘");
  assert.doesNotMatch(stop([...built, ralphQa], "끝", { at: good }), /부르지 않은 스킬/);
});

test("막지 않음: 훅 가드나 Skill 도구의 오류가 되풀이됨. 한 번은 막음", () => {
  assert.equal(todo(stop([TYPED, omc, guard], "STOPPED(EFFECT GUARD 차단)")), "비용 한도");
  assert.equal(stop([TYPED, omc, guard, guard], "훅이 막았습니다."), "");
  assert.ok(stop([TYPED, omc, guard, cost, guard], "끝"), "사이에 돌았으면 새로 셈");
  const broken = skill("oh-my-claudecode:ralplan", { is_error: true });
  assert.equal(todo(stop([TYPED, omc, cost, broken], "끝")), "ralplan", "부르지 못한 것은 부른 것이 아님");
  assert.equal(stop([TYPED, omc, cost, broken, broken], "끝"), "");
});

test("막지 않음: --gated 와 --checkpoint 의 승인을 기다림. 승인을 받은 뒤에는 막음", () => {
  for (const [name, flag] of [["ultra-init", "--gated"], ["all-in-one", "--checkpoint"]]) {
    const items = [call(name, `${flag} 만들어 줘`), omc, tool("AskUserQuestion", {}, 'User has answered your questions: "비용 한도"="한도 없음".'), cost, ralplan], opts = { name, at: good };
    assert.equal(stop(items, "이 계획으로 구현할까요?", opts), "", flag);
    assert.equal(todo(stop([...items, tool("AskUserQuestion", {}, 'User has answered your questions: "진행할까요?"="Approve & implement".')], "끝", opts)), "기준선");
    assert.equal(stop([...items, tool("AskUserQuestion", {}, 'User has answered your questions: "진행할까요?"="Stop".')], "멈췄습니다.", opts), "");
    assert.equal(todo(stop([...items, say("이 계획으로 구현할까요?"), word("응, 진행해"), base], "끝", opts)), "ralph", "글로 받은 승인");
  }
});

test("막지 않음: 사용자가 그만두라고 함, 뒤에서 도는 일과 예약, 하위 에이전트, 할 일을 적지 않은 부름", () => {
  const items = [TYPED, omc, cost];
  for (const said of [word("그만해"), word("[Request interrupted by user]"), { type: "attachment", attachment: { type: "queued_command", commandMode: "prompt", prompt: "멈춰" } }]) assert.equal(stop([...items, said, ralplan], "네"), "", JSON.stringify(said));
  assert.equal(stop(items, "기다립니다", { input: { background_tasks: [{ id: "a1", type: "subagent", status: "running" }] } }), "");
  assert.equal(stop(items, "기다립니다", { input: { session_crons: [{ id: "c1" }] } }), "");
  assert.ok(stop(items, "끝", { input: { background_tasks: [{ id: "a1", status: "completed" }], session_crons: [] } }));
  assert.equal(stop(items, "끝", { input: { agent_id: "a1" } }), "");
  assert.equal(stop([call("ultra-init", "")], "무엇을 만들까요?"), "");
  assert.equal(stop([TYPED, ...items.slice(1).flat().map((x) => ({ ...x, isSidechain: true }))].concat(tool("Bash", { command: "ls" })), "끝").includes("비용 한도"), true, "하위 에이전트의 줄은 세지 않음");
});

test("막지 않음: 스킬을 부르지 않은 뒤 턴, 끝난 실행의 뒤 턴, 다른 스킬의 차례. 끝나지 않은 실행의 단계를 다시 부른 턴은 막음", () => {
  const open = [TYPED, omc, cost, say("계획을 세우고 있습니다.")];
  assert.equal(stop([...open, word("이 파일은 무엇을 하나?")], "설명입니다."), "");
  assert.equal(todo(stop([...open, word("계속해 줘"), ralplan], "끝")), "계획의 검토");
  assert.equal(stop([...open, say("STOPPED(합의 없음, 검토 5회)"), word("계획을 다시 세워 줘"), ralplan], "끝"), "");
  assert.equal(stop([...open, call("ultra-chain", "고쳐 줘"), ralplan], "끝"), "", "사용자가 부른 다른 스킬");
  assert.equal(stop([...open, word("ultra-chain 으로 해 줘"), tool("Skill", { skill: "banker:ultra-chain", args: "x" }), ralplan], "끝"), "");
  assert.equal(stop([word("안녕"), omc], "끝"), "", "부른 적 없음");
  assert.equal(stop([TYPED_ONE, omc], "끝"), "", "다른 스킬의 훅");
});

test("횟수의 끝: 같은 단계로 한 턴에 세 번, 모두 열 번. 셀 수 없으면 더 막지 않음. 기준선은 한 번만 청함", () => {
  const items = [TYPED, omc, cost], reason = stop(items, SKIP), told = fed(reason), active = { input: { stop_hook_active: true } };
  assert.ok(stop([...items, told, told], SKIP, active));
  assert.equal(stop([...items, told, told, told], SKIP, active), "");
  assert.equal(todo(stop([...items, told, told, told, ralplan], SKIP, active)), "계획의 검토", "앞으로 간 뒤에는 새로 셈");
  const other = fed(reason.replace("] ralplan:", "] 비용 한도:"));
  assert.equal(stop([...items, ...Array(10).fill(other)], SKIP, active), "");
  assert.equal(stop(items, SKIP, active), "", "막은 기록이 없음");
  assert.ok(stop([...items, fed("다른 훅이 막음")], SKIP, active));
  const planned = [...items, ralplan], first = stop(planned, "끝", { at: good });
  assert.equal(todo(first), "기준선");
  assert.equal(todo(stop([...planned, fed(first)], "끝", { ...active, at: good })), "ralph");
  assert.equal(todo(stop([...planned, bash(`node '${RQ}/gate-evidence.mjs' init --cwd '${WIN}'`, '{"ok": false, "stop": "not-a-git-tree"}', { is_error: true })], "끝", { at: good })), "ralph", "git 저장소가 아님");
});

test("OMC 의 훅: ralph 나 ralplan 이 켜져 있으면 그 지시가 먼저라고 적고, 다음 단계로 보내지 않음", () => {
  const on = session({ state: { ralph: {} }, prd: [true] }), built = [TYPED, omc, cost, ralplan, base, ralph];
  const reason = stop(built, "끝", { at: on });
  assert.equal(todo(reason), "ralph 의 마무리");
  assert.match(reason, /OMC 의 ralph 모드가 켜져 있습니다\. OMC 의 Stop 훅이 그것을 이으라고 했으면 그 지시가 먼저입니다\./);
  assert.match(stop([TYPED, omc, cost, ralplan], "끝", { at: session({ state: { ralplan: {} } }) }), /OMC 의 ralplan 모드가 켜져/);
  assert.doesNotMatch(stop(built, "끝", { at: session({ state: { ralph: { active: false } } }) }), /켜져/);
});

// ---------- 마지막 답 ----------
const DONE_RUN = [TYPED_ONE, omc, cost, ralplan, base, ralph, ralphQa, report("APPROVE")], COUNT = "시험: 고치기 전 1개, 지금 5개 \u2014 tests 게이트의 반복 0, 1 출력에서 읽음";
const BLOCK = ["계획: C:/p/.omc/plans/x.md", "좌석(선언): 내부 3", "게이트(관측): 반복 1", "    tests = pass `npm test` 종료 0", COUNT, "판정: APPROVE \u2014 내부 3/3", "반복: 1/5", "알림: 시험 약점(참고): 시험 9개 통과 라고 적은 좌석이 있음"].join("\n");
const answer = (below, first = "ALL-IN-ONE COMPLETE", block = BLOCK) => `${first}\n\n\`\`\`\n${block}\n\`\`\`\n\n## QA\n\n- ${below}\n- 커밋하지 않음`;
const ended = (text, more) => stop(DONE_RUN, text, { name: "all-in-one", ...more });

test("마지막 답: 보고 블록의 시험 수와 어긋난 문장을 그대로 보이며 돌려보냄", () => {
  const said = "게이트 `tests`(`npm test`): 기준선\u00b7반복 1 모두 종료 0, 시험 5개 통과."; // 263m
  const reason = ended(answer(`${said} 기준선 대비 새 실패는 없다.`));
  assert.equal(todo(reason), "마지막 답");
  assert.ok(reason.includes("(시험: 고치기 전 1개, 지금 5개)") && reason.includes(`\n  "- ${said}"`) && reason.includes("이 문장을 지우거나 블록의 수로 고칩니다"), reason);
  assert.doesNotMatch(reason, /첫 줄이|새 실패는 없다|단계가 남았습니다/);
  for (const off of ["고치기 전에도 시험은 5/5 통과했습니다.", "시험 5개 통과(기준선과 반복 1 모두).", "반복 0 과 1 모두 시험 **5/5 통과**.", "기준선: 시험 3개 통과.", "`npm test` 8/8 통과.", "테스트 6개가 모두 통과합니다.", "`npm test` 는 4개 모두 통과했다.", "`npm test` 7 pass, 0 fail."])
    assert.ok(ended(answer(off)).includes(`  "- ${off}"`), off);
  assert.ok(ended(answer("`npm test` 8/8 통과.").replace(/\n/g, "\r\n")), "CRLF");
});

test("마지막 답: 블록과 맞는 말, 일부나 도중의 수, 시험이 아닌 것의 수는 막지 않음", () => {
  for (const right of ["`npm test` 5/5 통과.", "시험 4개를 더했다(한글, 혼합).", "시험 4개 추가(총 5개).", "더한 시험 4개 모두 통과.", "한글 시험 3개가 모두 통과.", "기준선은 시험 1개 통과.", "기준선 1개 통과에서 지금 5개 통과로 늘었다.",
    "기준선 대비 새 실패 없이 `npm test` 5/5 통과.", "기준선은 통과했고, `npm test` 5개 통과.", "기준선 통과, 반복 1 에서 시험 5개 통과.", "기준선과 반복 1 모두 종료 0 이고 지금 시험은 5개 통과.", "고치기 전에는 시험 1개, 지금은 5/5 통과.",
    "수정 전 기준: HEAD 의 소스에 새 시험을 돌리면 한글\u00b7혼합\u00b7악센트 3개가 실패하고 나머지 2개는 통과했다(pass 2, fail 3).", "수정 전에는 한글 시험 3개가 실패하는 것을 확인했다.", "ralph 직후에는 `npm test` 4/4 통과였다.",
    "좌석 3/3 통과, `npm test` 5/5 통과.", "수용 기준 8/8 통과. 시험도 통과.", "단위 시험 파일 2개가 통과.", "기준선에서 실패한 항목은 없다."]) assert.equal(ended(answer(right)), "", right);
  const counted = (line) => BLOCK.replace(COUNT, line), off = "기준선에서 시험 5개 통과.";
  assert.equal(ended(answer("`npm test` 3/3 통과.", undefined, counted("시험: 고치기 전 0개, 지금 5개(요약 2개의 합: 2, 3)"))), "", "요약 하나의 수");
  assert.equal(ended(answer(off, undefined, counted("시험: 고치기 전 읽지 못함(출력 파일 없음), 지금 5개"))), "", "견줄 기준선이 없음");
  assert.equal(ended(answer(off, undefined, counted("시험: tests 게이트의 기록이 없어 수를 읽지 않음"))), "");
});

test("마지막 답: 첫 줄이 정해진 말이 아니면 막고, 시험 수와 함께 한 번에 알림", () => {
  const wrong = "ALL-IN-ONE 파이프라인 통과 \u2014 한글 제목 slugify 수정과 시험 추가 완료."; // 263w
  const both = ended(answer("`npm test` 8/8 통과.", wrong, `ALL-IN-ONE COMPLETE\n${BLOCK}`));
  assert.ok(both.includes(`첫 줄이 정해진 말이 아닙니다: "${wrong}"`) && both.includes('  "- `npm test` 8/8 통과."'), both);
  assert.match(both, /`ALL-IN-ONE COMPLETE` 나 `STOPPED\(<까닭>\)`[^\n]*Final report/);
  assert.ok(ended(answer("끝.", "`ALL-IN-ONE COMPLETE` 조건을 확인했습니다.")), "241w");
  for (const first of ["**ALL-IN-ONE COMPLETE**", "# ALL-IN-ONE COMPLETE  ", "ALL-IN-ONE COMPLETE.", "STOPPED(ralph-qa ITERATE, `--max` 소진)", "```\nALL-IN-ONE COMPLETE"]) assert.equal(ended(`${first}\n${BLOCK}`), "", first);
  const init = [TYPED, ...DONE_RUN.slice(1)];
  for (const first of ["완료", "`완료`", "완료. 할 일 목록 CLI 를 만들었습니다.", "## STOPPED(INCONCLUSIVE)"]) assert.equal(stop(init, `${first}\n${BLOCK}`), "", first);
  assert.match(stop(init, `구현 완료\n${BLOCK}\n기준선도 시험 5/5 통과.`), /"구현 완료"[^\n]*`완료` 나[^\n]*Phase 4[^]*"기준선도 시험 5\/5 통과\."/);
  assert.equal(todo(ended("구현을 마쳤습니다.", { at: session({ state: { ralph: {} } }) })), "마지막 답");
  assert.match(ended("구현을 마쳤습니다.", { at: session({ state: { ralph: {} } }) }), /OMC 의 ralph 모드가 켜져/);
});

test("마지막 답: 한 턴에 세 번, 다른 단계와 모두 열 번까지. 뒤 턴의 답은 보지 않음", () => {
  const reason = ended("구현을 마쳤습니다."), told = fed(reason), active = { name: "all-in-one", input: { stop_hook_active: true } };
  assert.ok(stop([...DONE_RUN, told, told], "구현을 마쳤습니다.", active));
  assert.equal(stop([...DONE_RUN, told, told, told], "구현을 마쳤습니다.", active), "");
  const step = fed("Stop: all-in-one 의 단계가 남았습니다");
  assert.ok(stop([...DONE_RUN, ...Array(8).fill(step), told], "구현을 마쳤습니다.", active));
  assert.equal(stop([...DONE_RUN, ...Array(9).fill(step), told], "구현을 마쳤습니다.", active), "");
  assert.equal(stop([...DONE_RUN, say("ALL-IN-ONE COMPLETE"), word("고마워. 시험은 몇 개야?")], "5개입니다.", { name: "all-in-one" }), "");
});

test("끄는 환경 변수, 모르는 스킬, 읽지 못하는 기록과 깨진 입력: 막지 않고 종료 0", () => {
  assert.equal(stop(SMALL_RUN, SKIP, { env: { BANKER_NO_STAGE_CONTINUE: "1" } }), "");
  assert.equal(stop(SMALL_RUN, SKIP, { name: "ultra-chain" }), "");
  for (const raw of ["", "{", "null", "[]", JSON.stringify({ session_id: "s", transcript_path: join(tmp, "없음.jsonl"), last_assistant_message: "끝" })]) assert.equal(run("ultra-init", raw), "", raw);
  assert.equal(stop([TYPED, { type: "user", message: null }, { type: "assistant", message: { content: [null] } }, omc], "끝", { input: { last_assistant_message: undefined } }), "");
});

test("스킬의 앞머리가 이 훅을 부르고, 훅은 ASCII 한 줄로 막음", () => {
  for (const name of ["ultra-init", "all-in-one"]) {
    const head = readFileSync(join(here, "..", "skills", name, "SKILL.md"), "utf8").replace(/\r\n/g, "\n").split("\n---\n")[0];
    assert.ok(head.includes(`hooks:\n  Stop:\n    - hooks:\n        - type: command\n          command: 'node "\${CLAUDE_PLUGIN_ROOT}/hooks/run.cjs" "\${CLAUDE_PLUGIN_ROOT}/hooks/stage-check.mjs" ${name}'\n          timeout: `), head);
  }
  const file = join(tmp, "기록.jsonl");
  writeFileSync(file, lines(SMALL_RUN, "\r\n"));
  const input = `\uFEFF${JSON.stringify({ session_id: plain.id, transcript_path: file, cwd: plain.repo, last_assistant_message: SKIP, hook_event_name: "Stop" })}`;
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|CODEX|BANKER|OMC)_/.test(k)));
  const hook = (more) => spawnSync(process.execPath, [join(here, "run.cjs"), join(here, "stage-check.mjs"), "ultra-init"], { input, encoding: "utf8", env: { ...env, ...plain.env, ...more } });
  const r = hook({});
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^[\x20-\x7e]+\n$/);
  assert.equal(todo(JSON.parse(r.stdout).reason), "비용 한도");
  assert.equal(hook({ BANKER_NO_STAGE_CONTINUE: "1" }).stdout, "");
});
