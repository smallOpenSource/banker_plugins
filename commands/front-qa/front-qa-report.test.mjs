// Tests for front-qa-report.mjs, plan-rounds.mjs, review-records.mjs and ralph-signoff.mjs: the form, what a report is refused for, the verdicts read from
// each runtime's records, and the finished text. Run: node --test commands/front-qa/front-qa-report.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { NO_GIT_BASH, gitBash } from "../../scripts/test-fixtures/git-bash.mjs";
import { COMPARED } from "./front-qa-report.mjs";
import { holdAnswer } from "./ralph-signoff.mjs";
import { approved, blocked, laterOf, readReviews, verdictOf, watchLines, watchOf } from "./review-records.mjs";
import { FILES_ONLY } from "./test-summary.mjs";

const SCRIPT = fileURLToPath(new URL("./front-qa-report.mjs", import.meta.url));
const SIGNOFF = fileURLToPath(new URL("./ralph-signoff.mjs", import.meta.url));
const ROUNDS = fileURLToPath(new URL("./plan-rounds.mjs", import.meta.url));
const START = fileURLToPath(new URL("./review-rules.mjs", import.meta.url));
const RULES = fileURLToPath(new URL("../../skills/ralph-qa/references/rules-for-review.md", import.meta.url));
const base = realpathSync(mkdtempSync(join(tmpdir(), "front-qa-report-")));
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
const put = (file, text) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join("\n");
const LAST = /다음 할 일: 사용자는 이 출력을 보지 못한다\. \[보낼 글\] 과 \[보낼 글 끝\] 사이를 첫 줄부터 끝 줄까지 글자 그대로 마지막 답으로 보낸다\.[^\n]*\n마지막 답의 첫 줄은 "[^\n]*", 끝 줄은 "[^\n]*" 이고 그 사이까지 모두 \d+줄이다\.[^\n]*통과했다는 말[^\n]*\n$/;
// 검토자의 시각은 그 저장소의 기준 파일을 쓴 뒤부터 센다. 시험을 읽을 때 한 번 정하면 느린 PC 에서 기준 파일이 더 늦어진다.
let started = 0;
const at = (s) => new Date(started + s * 1000).toISOString();

const NOTE = "# 주문 화면 요구\r\n\r\n1. 표로 보임. 금액은 `12,000원` 꼴\r\n2. 고객 이름의 일부로 찾는 검색 상자. 영문은 대소문자를\r\n   가리지 않음. 처음 값은 `initialQuery` 로 들어옴\r\n3. 새 주문이 **위** 에 옴\r\n\r\n여기에 적지 않은 것은 이전 구현과 같아야 함.\r\n";
let count = 0;
const floorIs = (plans, record) => put(join(plans, "test-floor/result.json"), JSON.stringify(record));
const countsAre = (plans, before, now) => put(join(plans, "test-floor/counts.json"), JSON.stringify({ command: "npm test", before, now }));
// 실행하기 하루 전의 커밋. 그 뒤에 기준을 복사하고 코드를 고친다.
function commitOld(repo) {
  const date = new Date(Date.now() - 86400000).toISOString(), env = { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  for (const args of [["init", "-q"], ["add", "."], ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "--no-verify", "-m", "앞"]]) {
    const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", env });
    assert.equal(r.status, 0, r.stderr);
  }
}
const gitIn = (repo, ...args) => { const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
/** 화면 하나가 든 저장소. 검토자는 [역할, 시작 초, [끝 초, 답]...] 이고, 런타임이 남기는 꼴로 기록한다.
 *  `before`: 실행하기 전의 저장소를 만지는 함수. 주면 실제 첫 명령으로 시작하고 새 브랜치에서 고친다. */
function project({ codex = false, seats = [], session = "session-1", git = true, before = null, branch = true } = {}) {
  const home = join(base, `p${count++}`), repo = join(home, "저장소"), plans = join(repo, codex ? ".omx" : ".omc", "plans");
  put(join(repo, "src/Page.ts"), "import x;\nconst rows = got;\n");
  put(join(repo, "docs/note.md"), NOTE);
  if (before) {
    put(join(repo, "reference/old.mjs"), "const a = 1;\nrows.sort(newest);\n");
    put(join(repo, "scripts/parity-gate.sh"), "TEST_FLOOR=2\n");
    put(join(repo, "src/Gone.ts"), "지울 것\n");
  }
  if (git) commitOld(repo);
  if (before) {
    before(repo);
    const r = spawnSync(process.execPath, [START, RULES, join(plans, "rules-for-review.md")], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    if (branch) gitIn(repo, "checkout", "-q", "-b", "work");
  }
  put(join(repo, "src/New.ts"), "const page = 1;\n");
  put(join(repo, "src/Page.ts"), "import x;\n\nconst sum = 1;\nconst rows = sort();\nonChange();\n");
  put(join(repo, "reference/old.mjs"), "const a = 1;\nrows.sort(newest);\n");
  put(join(repo, "scripts/parity-gate.sh"), "TEST_FLOOR=8\n");
  if (!before) put(join(plans, "rules-for-review.md"), "기준\n");
  started = Date.now() + 1000;
  put(join(plans, "page-plan.md"), "계획\n");
  // 고친 때는 executor 가 일하던 때. 지금으로 두면 계획 검토보다 앞선 구현이 된다.
  for (const f of ["src/New.ts", "src/Page.ts", "reference/old.mjs", "scripts/parity-gate.sh"]) utimesSync(join(repo, f), new Date(at(45)), new Date(at(45)));
  floorIs(plans, { floor: 8, how: "right", at: started + 1e6 });
  countsAre(plans, { at: started, counts: [2] }, { at: started + 1e6, counts: [8] });
  seats.forEach(([role, start, ...finals], i) => (codex ? codexSeat : claudeSeat)(home, session, i, role, start, finals));
  const env = { ...process.env, CLAUDE_CONFIG_DIR: join(home, "claude"), CODEX_HOME: join(home, "codex"), CLAUDE_CODE_SESSION_ID: session, CODEX_THREAD_ID: session };
  const file = join(plans, "front-qa-report.json");
  const run = (...args) => { const r = spawnSync(process.execPath, [SCRIPT, ...(args.length ? args : [file])], { encoding: "utf8", env, cwd: base }); return { rc: r.status, out: r.stdout, err: r.stderr }; };
  const gate = (...args) => { const r = spawnSync(process.execPath, [ROUNDS, plans, ...args], { encoding: "utf8", env, cwd: base }); return { rc: r.status, out: r.stdout + r.stderr }; };
  // 파일이 검토자의 시각으로 `s` 초에 바뀐 것으로 함
  const touch = (name, s) => utimesSync(join(repo, name), new Date(at(s)), new Date(at(s)));
  const prd = join(repo, ".omc/state/sessions", session, "prd.json"), prdIs = (stories) => put(prd, JSON.stringify({ project: "p", userStories: stories }));
  const signoff = (more = {}) => { const r = spawnSync(process.execPath, [SIGNOFF, repo], { encoding: "utf8", env: { ...env, ...more }, cwd: base }); return { rc: r.status, out: r.stdout + r.stderr, stories: existsSync(prd) ? JSON.parse(readFileSync(prd, "utf8")).userStories : null }; };
  const fill = (change) => { const d = filled(); change?.(d); put(file, JSON.stringify(d)); return run(); };
  // 멈춘 까닭을 적은 자료는 한 번 돌려보낸 뒤의 출력
  const halt = (stopped, change) => { const first = fill((d) => { change?.(d); d.stopped = stopped; }); assert.equal(first.rc, 1, first.out); return { ...run(), first }; };
  return { repo, plans, file, run, gate, touch, prdIs, signoff, state: dirname(prd), fill, halt };
}
// 답이 없는 끝은 [초](끊김), Codex 가 답 없이 마친 끝은 [초, null].
function claudeSeat(home, session, i, role, start, finals, description = `${role} ${i}`) {
  const file = join(home, "claude/projects/p", session, "subagents", `agent-a${i}.jsonl`);
  const say = (id, s, content) => ({ type: "assistant", timestamp: at(s), message: { id, content } });
  put(file, jsonl([{ type: "user", timestamp: at(start), message: { content: "검토하라. VERDICT: APPROVE" } }, say("t", start, [{ type: "text", text: "VERDICT: REJECT" }, { type: "tool_use" }]), ...finals.map(([s, text], n) => say(`m${n}`, s, text ? [{ type: "text", text }] : [{ type: "tool_use" }]))]));
  put(file.replace(".jsonl", ".meta.json"), JSON.stringify({ agentType: `oh-my-claudecode:${role}`, description }));
}
function codexSeat(home, session, i, name, start, finals) {
  const head = { type: "session_meta", timestamp: at(start), payload: { parent_thread_id: session, agent_path: `/root/${name}`, source: { subagent: { thread_spawn: { agent_role: null } } } } };
  put(join(home, "codex/sessions/2026/12/28", `rollout-${i}.jsonl`), jsonl([head, ...finals.map(([s, text]) => ({ type: "event_msg", timestamp: at(s), payload: text === undefined ? { type: "turn_aborted", reason: "interrupted" } : { type: "task_complete", last_agent_message: text } }))]));
}
const filled = () => ({
  spec: "docs/note.md",
  items: [{ item: "1. 표", status: "충족", evidence: ["src/Page.ts:3-4"] }, { item: "2. 검색", status: "충족", evidence: ["src/Page.ts:5"] }],
  reference: COMPARED.map((what, i) => (i ? { what, reference: "같은 글", before: "같은 글", spec: "없음", referenceAt: "reference/old.mjs:1", beforeAt: "src/Page.ts:1" }
    : { what, reference: "최신이 위", before: "받은 차례", spec: "없음", now: "정렬을 더함", referenceAt: "reference/old.mjs:2", beforeAt: "src/Page.ts:2", nowAt: "src/Page.ts:4" })),
  dependencies: [], unverified: [], tests: { gates: [{ command: "npm test", result: "pass 8" }] }, left: [], closeout: { result: "됨" },
});
// 두 회차. 회차마다 둘을 함께 띄워 critic 이 먼저 시작하기도 하고, 구현 뒤에 critic 둘이 더 본다.
const SEATS = [["architect", 0, [5, "ARCHITECT VERDICT: NOT APPROVE. blocker 1건"]], ["critic", 1, [9, "**VERDICT: ITERATE**\n\n판정 근거: APPROVE 가 아님"]],
  ["critic", 20, [28, "좋음\n\nCRITIC VERDICT: APPROVE"]], ["architect", 21, [30, "ARCHITECT VERDICT: APPROVE (참고 1건)"]],
  ["executor", 40, [50, "VERDICT: 끝"]], ["critic", 60, [70, "VERDICT: ITERATE"], [80, "VERDICT: APPROVE"]], ["critic", 90, [95, "VERDICT: APPROVE"]]];
const wrong = (r) => r.out.split("\n").filter((l) => l.startsWith("- "));

test("처음에는 틀을 쓰고, 틀 그대로는 글을 내지 않음", () => {
  const p = project({ seats: SEATS }), first = p.run(), form = JSON.parse(readFileSync(p.file, "utf8"));
  assert.equal(first.rc, 1, first.err);
  assert.match(first.out, /틀을 썼음: [^\n]*front-qa-report\.json\n다음 할 일: /);
  assert.deepEqual(form.reference.map((x) => x.what), COMPARED);
  assert.deepEqual(Object.keys(form.plan), ["agreed"], "기록에서 읽은 판정은 묻지 않음");
  const again = p.run();
  assert.equal(again.rc, 1);
  assert.doesNotMatch(again.out, /\[보낼 글\]\n/);
  for (const field of ["spec", "items[0].item", "reference[0](목록의 차례).before", "dependencies[0].name", "unverified[0].what", "tests.gates[0].command", "left[0]"]) assert.ok(again.out.includes(`- ${field}: 비어 있음`), field);
  assert.deepEqual(JSON.parse(readFileSync(p.file, "utf8")), form, "채우던 자료를 덮지 않음");
});

test("다 채우면 기록의 판정과 회차를 넣은 글을 내고, 할 일을 맨 끝에 둠", () => {
  const r = project({ seats: SEATS }).fill((d) => {
    d.unverified = [{ item: "2. 검색", what: "타이핑", why: "DOM 이 없음", evidence: ["src/Page.ts:5"], check: "입력해 봄" }];
    d.dependencies = [{ name: "a@1", why: "a|b" }];
  });
  assert.equal(r.rc, 0, r.out + r.err);
  assert.match(r.out, LAST);
  const sent = /^\[보낼 글\]\n([^]*)\n\[보낼 글 끝\]$/m.exec(r.out)[1];
  assert.match(sent, /^완료: 스펙 항목 2개 가운데 2개 충족\(그중 1개는 일부를 자동 시험으로 확인하지 못함\)\n/);
  assert.match(sent, /^- 비용 한도: 사용자의 답 없이 한도 없이 진행함\n- push 와/m, "한도는 모델이 적지 않고 run-cost.mjs 의 기록에서 읽음");
  for (const line of ["| 1. 표 | 충족 | `src/Page.ts:3-4` |", "| 2. 검색 | 충족(일부 자동 확인 못 함) | `src/Page.ts:5` |",
    "## 계획 검토(실제로 돌린 회차 2)\n- Architect 의 마지막 판정 줄: `ARCHITECT VERDICT: APPROVE (참고 1건)`\n- Critic 의 마지막 판정 줄: `CRITIC VERDICT: APPROVE`\n- 계획 파일: `.omc/plans/page-plan.md`",
    "의 `src/Page.ts:2`), 레퍼런스 최신이 위 (`reference/old.mjs:2`). 스펙에 없어 레퍼런스를 기준으로 봄. 정렬을 더함 (`src/Page.ts:4`)\n- 견줬고 스펙에 없는 차이가 없던 것: ",
    "## 더한 의존성\n- a@1: a|b", "- 타이핑: DOM 이 없음. 대신 본 근거 `src/Page.ts:5`. 확인할 방법: 입력해 봄",
    "- 시험 수: 고치기 전 2개, 지금 8개(`npm test` 의 출력에서 읽음), 지금 `TEST_FLOOR=8`\n- `npm test`: pass 8\n",
    "## 구현 검토\n- 계획 검토의 Architect 와 Critic 은 계획만 봄. 구현을 본 검토자는 아래가 전부임\n- critic 5(critic) 의 판정 줄: `VERDICT: ITERATE`\n- critic 5(critic) 의 판정 줄: `VERDICT: APPROVE`\n- critic 6(critic) 의 판정 줄: `VERDICT: APPROVE`\n\n", "## 남은 것\n- 없음"]) assert.ok(sent.includes(line), line);
  assert.match(sent, /## 스펙에 없지만 레퍼런스와 달랐던 점\n- 목록의 차례: 고치기 전 받은 차례 \(커밋 `[0-9a-f]{12}` 의 /);
  assert.match(r.out, /\n- src\/Page\.ts:2\(고치기 전 커밋 [0-9a-f]{12}\) \| const rows = got;\n/);
  assert.ok(r.out.indexOf("- src/Page.ts:5 | onChange();") < r.out.indexOf("[보낼 글]\n"), "근거의 줄은 보낼 글 밖에 보임");
});

test("근거는 파일:줄 이고 그 파일과 줄이 있어야 함", () => {
  const p = project({ seats: SEATS });
  for (const [bad, why] of [[":24", "꼴이 아님"], ["src/Page.ts", "꼴이 아님"], ["Page.ts:3", "없는 파일"], ["src/Page.ts:6", "없는 줄. 그 파일은 5줄"], ["src/Page.ts:4-3", "없는 줄"], ["src/Page.ts:0", "없는 줄"], ["src/Page.ts:2", "빈 줄"], ["src:1", "폴더임"]]) {
    const r = p.fill((d) => { d.items[1].evidence = ["src/Page.ts:5", bad]; });
    assert.equal(r.rc, 1, bad);
    assert.deepEqual(wrong(r).map((l) => l.startsWith(`- items[1].evidence[1] ${bad}: `) && l.includes(why)), [true], r.out);
    assert.doesNotMatch(r.out, /\[보낼 글\]\n/);
  }
  assert.match(p.fill((d) => { d.items[1].evidence = []; }).out, /- items\[1\]\.evidence: 근거가 없음/);
  const whole = p.fill((d) => { d.items[1].evidence = [`\`${join(p.repo, "src", "Page.ts")}:5\``]; });
  assert.ok(whole.out.includes("| 2. 검색 | 충족 | `src/Page.ts:5` |"), "절대 경로는 저장소부터의 경로로 적음");
});

test("한 칸에 여러 줄, 여러 파일, 괄호 안의 설명을 적은 근거를 읽음", () => {
  const p = project({ seats: SEATS }), rowOf = (value) => p.fill((d) => { d.items[1].evidence = [value]; });
  for (const [value, shown] of [["src/Page.ts:3, 5", "`src/Page.ts:3,5`"], ["src/Page.ts:1,3-4 와 5", "`src/Page.ts:1,3-4,5`"], ["src/Page.ts:3-4 (정렬(최신순)을 더함)", "`src/Page.ts:3-4`"],
    ["src/Page.ts:4(정렬), 5 (입력); reference/old.mjs:2", "`src/Page.ts:4`, `src/Page.ts:5`, `reference/old.mjs:2`"], ["`src/Page.ts:4` 와 `reference/old.mjs:2`", "`src/Page.ts:4`, `reference/old.mjs:2`"]]) {
    const r = rowOf(value);
    assert.equal(r.rc, 0, `${value}\n${r.out}`);
    assert.ok(r.out.includes(`| 2. 검색 | 충족 | ${shown} |`), `${value}\n${r.out}`);
  }
  assert.match(rowOf("src/Page.ts:3, 5").out, /^- src\/Page\.ts:3 \| const sum = 1;\n- src\/Page\.ts:5 \| onChange\(\);$/m, "줄마다 무엇이 있는지 보임");
  for (const [value, why] of [["src/Page.ts:3, 9", "없는 줄(9). 그 파일은 5줄"], ["src/Page.ts:3,2", "빈 줄(2)"], ["src/Page.ts:4 정렬", "꼴이 아님. 줄이 여럿이면 쉼표로 잇고, 설명은 줄 번호 뒤의 괄호 안에만 적음"], ["src/Page.ts:4, src/Gone.ts:1", "없는 파일이거나 폴더임"]]) {
    assert.ok(wrong(rowOf(value))[0].startsWith(`- items[1].evidence[0] ${value}: `) && wrong(rowOf(value))[0].includes(why), rowOf(value).out);
  }
  const r = p.fill((d) => { Object.assign(d.reference[0], { referenceAt: "reference/old.mjs:1, 2", beforeAt: "src/Page.ts:1-2 (고치기 전 커밋)", nowAt: "src/Page.ts:4; src/New.ts:1" }); });
  assert.equal(r.rc, 0, r.out);
  assert.match(r.out, /의 `src\/Page\.ts:1-2`\), 레퍼런스 최신이 위 \(`reference\/old\.mjs:1,2`\)\. [^\n]*정렬을 더함 \(`src\/Page\.ts:4`, `src\/New\.ts:1`\)/);
});

test("멈추지 않았다는 말은 멈춘 까닭이 아니고, 진짜 까닭도 한 번은 고칠 것을 돌려보냄", () => {
  const bad = (d) => { d.items[1].evidence = ["src/Page.ts:9"]; };
  for (const said of ["없음", "없음.", "해당 없음", "-", "none", "N/A", "멈추지 않음", "끝까지 완료", "멈춘 단계와 까닭 없음", null, false]) {
    const p = project({ seats: SEATS }), ask = () => p.fill((d) => { bad(d); d.stopped = said; });
    for (let i = 0; i < 3; i += 1) assert.match(ask().out, /^고칠 것 1개\. 보낼 글을 내지 않음\n- items\[1\]\.evidence\[0\] src\/Page\.ts:9: 없는 줄/, `${said}`);
    assert.match(p.fill((d) => { d.stopped = said; }).out, /\[보낼 글\]\n완료: /, `${said}`);
  }
  const p = project({ seats: SEATS }), r = p.halt("4단계: critic 이 오류로 끝남", bad);
  assert.match(r.first.out, /^고칠 것 1개\. [^]*돌려보내는 것은 1번뿐/);
  assert.equal(r.rc, 0, r.out);
  assert.ok(r.out.includes("| 2. 검색 | 충족 | `src/Page.ts:9`(적었으나 확인하지 못함: 없는 줄. 그 파일은 5줄) |"), r.out);
  const q = project({ seats: SEATS }).halt("3단계: 오류", (d) => { d.unverified = [{ item: "2. 검색", what: "타이핑", why: "DOM 이 없음", evidence: ["src/Page.ts:5 이하"], check: "입력해 봄" }]; });
  assert.match(q.out, /대신 본 근거 `src\/Page\.ts:5 이하`\(적었으나 확인하지 못함: `파일:줄`/, "적은 근거를 없음으로 바꾸지 않음");
});

test("없음이라고 적은 까닭과 사용자의 답은 예외가 되지 않음", () => {
  const p = project({ seats: SEATS });
  assert.deepEqual(wrong(p.fill((d) => { d.items[0] = { item: "1. 표", status: "범위 한정", evidence: [], why: "없음" }; })), ['- items[0].why: "없음" 은 까닭이 아님']);
  const split = project({ seats: SEATS.slice(0, 2).concat(SEATS.slice(5)) });
  const first = wrong(split.fill());
  assert.match(first.join("\n"), /Critic 의 마지막 판정이 승인이 아님/);
  for (const agreed of ["없음", "사용자의 답 없음", "N/A"]) assert.deepEqual(wrong(split.fill((d) => { d.plan = { agreed }; })), first, agreed);
});

test("견줄 항목은 하나도 뺄 수 없고, 다르지 않은 것은 차이로 적지 않으며, 스펙의 문장을 든 차이는 그 문장과 함께 보임", () => {
  const p = project({ seats: SEATS });
  assert.deepEqual(wrong(p.fill((d) => { d.reference.shift(); })), ['- reference: "목록의 차례" 줄이 빠짐']);
  assert.deepEqual(wrong(p.fill((d) => { d.reference = []; })).length, COMPARED.length);
  assert.deepEqual(wrong(p.fill((d) => { d.reference[0].now = "<맞춘 방법>"; })), ["- reference[0](목록의 차례).now: 비어 있음"]);
  assert.deepEqual(wrong(p.fill((d) => { d.reference[1] = { what: COMPARED[1], reference: "해당 없음" }; })), [`- reference[1](${COMPARED[1]}).now: 비어 있음`]);
  const none = p.fill((d) => { d.reference[0].spec = "3. 새 주문이 위에 옴"; d.reference[1] = { what: COMPARED[1], reference: "해당 없음", now: "목록이 없음" }; });
  assert.equal(none.rc, 0, none.out);
  assert.match(none.out, /달랐던 점\n- 스펙의 문장을 근거로 든 차이, 목록의 차례: 고치기 전 받은 차례 \(/);
  assert.ok(none.out.includes(`(\`reference/old.mjs:2\`). 근거로 든 스펙의 문장: "3. 새 주문이 위에 옴". 정렬을 더함 (\`src/Page.ts:4\`)\n${COMPARED.slice(2).map((what) => `- 견줬고 스펙에 없는 차이가 없던 것: ${what}. 고치기 전에도 레퍼런스와 같은 동작: 같은 글. 고치기 전의 그 줄 \`import x;\``).join("\n")}\n- 이 화면에 해당하지 않는 것: ${COMPARED[1]}(목록이 없음)`), none.out);
});

// 2026-12-28 Rocky 8 의 실제 답: 스펙이 "영문은 대소문자를 가리지 않음" 이라고 정했는데 정하지 않는다고 적었다.
const MADE_UP = "2. 고객 이름의 일부로 찾는 검색 상자. 대소문자 무시는 명시하지 않는다.";
const specLine = (r) => /^- [^\n]*목록의 차례: [^\n]*$/m.exec(r.out.split("[보낼 글]\n")[1] ?? "")?.[0];
test("스펙이 정했다는 글은 스펙 파일의 문장이어야 하고, 두 번 돌려보낸 뒤에는 차이로 보임", () => {
  const p = project({ seats: SEATS }), say = (spec, more) => p.fill((d) => { d.reference[0].spec = spec; Object.assign(d, more); });
  for (const spec of ["새 주문이 위에 옴", "2. 영문은 대소문자를 가리지 않음. 처음 값은 initialQuery로 들어옴; 3. 새 주문이 위 에 옴.", "금액은 `12,000원` 꼴 / 2. ... 처음 값은 `initialQuery` 로 들어옴", "스펙 1번: 표로 보임.\n3. 새 주문이 **위** 에 옴"]) {
    const r = say(spec);
    assert.equal(r.rc, 0, r.out);
    assert.match(specLine(r), /^- 스펙의 문장을 근거로 든 차이, 목록의 차례: 고치기 전 받은 차례 [^\n]*레퍼런스 최신이 위 [^\n]*근거로 든 스펙의 문장: "/, spec);
  }
  assert.equal(p.fill((d) => { d.reference[1].spec = MADE_UP; }).rc, 0, "보고에 나오지 않는 글은 묻지 않음");
  // 스펙에 있지만 차례를 따로 정한 것이 아닌 문장. 가르지 않고 두 동작과 문장을 함께 보임
  const general = "여기에 적지 않은 것은 이전 구현과 같아야 함.", wide = say(general);
  assert.equal(wide.rc, 0, wide.out);
  assert.match(specLine(wide), new RegExp(`고치기 전 받은 차례 [^\\n]*레퍼런스 최신이 위 [^\\n]*근거로 든 스펙의 문장: "${general}"`));
  assert.doesNotMatch(wide.out, /달랐던 점\n- 없음|차이가 없던 것: 목록의 차례/);
  for (const [spec, gone] of [[MADE_UP, '"대소문자 무시는 명시하지 않는다"'], ["2번 항목", '"2번 항목"'], ["위", '"위"'],
    ["없음. 나머지는 레퍼런스와 같게 하라는 말뿐", '"없음", "나머지는 레퍼런스와 같게 하라는 말뿐"']]) { // 끝의 것은 macOS 의 실제 답. 보고가 "달랐던 점: 없음" 이라고 했다
    const q = project({ seats: SEATS }), ask = () => q.fill((d) => { d.reference[0].spec = spec; });
    for (let i = 0; i < 2; i += 1) assert.match(wrong(ask()).join("\n"), new RegExp(`^- reference\\[0\\]\\(목록의 차례\\)\\.spec: 스펙 파일\\(docs/note\\.md\\)에 없는 글: ${gone}\\. 그 파일을 다시 열어[^\\n]*글자 그대로 옮김[^\\n]*정하지 않으면 없음$`));
    const last = ask();
    assert.equal(last.rc, 0, last.out);
    assert.match(last.out, /달랐던 점\n- 목록의 차례: 고치기 전 받은 차례 \(/, "차이로 보임");
    assert.ok(specLine(last).endsWith(`레퍼런스 최신이 위 (\`reference/old.mjs:2\`). 스펙이 정했다고 보지 않음. 스펙의 말로 적은 글: "${spec}"(스펙 파일(docs/note.md)에 그대로 있지 않음). 정렬을 더함 (\`src/Page.ts:4\`)`), specLine(last));
  }
  say(MADE_UP, { stopped: "3단계: 오류" });
  assert.match(say(MADE_UP, { stopped: "3단계: 오류" }).out, /달랐던 점\n- 목록의 차례: [^\n]*스펙이 정했다고 보지 않음/, "미완료 보고도 같음");
});

test("스펙이 여러 파일이거나, 파일이 아니거나, 글로 읽을 수 없어도 막히지 않음", () => {
  const p = project({ seats: SEATS }), say = (spec, said) => p.fill((d) => { d.spec = spec; d.reference[0].spec = said; });
  put(join(p.repo, "docs/더 볼 것.md"), "검색은 이름만 봄\n");
  put(join(p.repo, "docs/more.md"), "합계는 표 아래에 둠\n");
  put(join(p.repo, "docs/spec.docx"), Buffer.from([80, 75, 3, 4, 0, 255, 254]));
  for (const [spec, said] of [["docs/note.md, docs/more.md", "새 주문이 위에 옴 / 합계는 표 아래에 둠"], ["`docs/note.md`와 `docs/more.md`", "합계는 표 아래에 둠"], [["docs/note.md", "docs/더 볼 것.md"], "검색은 이름만 봄"], ["docs/note.md:3-7", "새 주문이 위에 옴"], [join(p.repo, "docs/more.md"), "합계는 표 아래에 둠"], ["docs/note.md 와 대화의 글", "새 주문이 위에 옴"]]) {
    const r = say(spec, said);
    assert.equal(r.rc, 0, r.out);
    assert.match(specLine(r), /근거로 든 스펙의 문장: "/, String(spec));
  }
  for (const spec of ["대화의 글", "docs/spec.docx", "docs/none.md", "https://example.com/spec.html"]) {
    const r = say(spec, "새 주문을 위에 둔다");
    assert.equal(r.rc, 0, r.out);
    assert.match(specLine(r), /^- 목록의 차례: [^\n]*스펙이 정했다고 보지 않음\. 스펙의 말로 적은 글: "새 주문을 위에 둔다"\(스펙을 글 파일로 읽지 못해 원문과 견주지 못함\)\./, spec);
  }
});

test("지운 목록은 없음이 아니고, 충족이 아니면 까닭을, 일부 확인이면 무엇인지를 물음", () => {
  const p = project({ seats: SEATS });
  for (const key of ["dependencies", "unverified", "left"]) assert.deepEqual(wrong(p.fill((d) => { delete d[key]; })), [`- ${key}: 목록이 없음. 적을 것이 없으면 []`]);
  assert.deepEqual(wrong(p.fill((d) => { d.items[0].status = "대체로 충족"; }))[0], "- items[0].status: 충족, 미충족, 범위 한정, 후속 분리 가운데 하나");
  assert.deepEqual(wrong(p.fill((d) => { d.items[0] = { item: "1. 표", status: "미충족", evidence: [] }; })), ["- items[0].why: 비어 있음"]);
  assert.deepEqual(wrong(p.fill((d) => { d.items[0].status = "충족(일부 자동 확인 못 함)"; })), ['- unverified: "1. 표" 에서 자동으로 확인하지 못한 것이 없음']);
  assert.match(p.fill((d) => { d.unverified = [{ item: "검색", what: "a", why: "b", evidence: ["src/Page.ts:5"], check: "c" }]; }).out, /- unverified\[0\]\.item: items 에 없는 항목/);
  const some = p.fill((d) => { d.items[0] = { item: "1. 표", status: "미충족", evidence: [], why: "막힘" }; });
  assert.match(some.out, /^일부 미충족: 스펙 항목 2개 가운데 1개 충족\n[^]*^\| 1\. 표 \| 미충족: 막힘 \| 없음 \|$/m);
});

test("승인이 아닌 판정으로는 완료 보고를 내지 않고, 자료의 판정 줄은 기록에 있어야 함", () => {
  const open = project({ seats: SEATS.slice(0, 2).concat(SEATS.slice(4)) });
  assert.match(open.fill().out, /- Critic 의 마지막 판정이 승인이 아님\("\*\*VERDICT: ITERATE\*\*"\) \(구현이 시작된 때로 본 것: executor 를 띄움\)\. 구현이 이미 시작돼, 지금 검토자를 더 띄우거나/);
  assert.match(open.fill((d) => { d.plan = { critic: "VERDICT: APPROVE!" }; }).out, /- plan\.critic: 기록에 없는 판정 줄/);
  const agreed = open.fill((d) => { d.plan = { agreed: "그대로 가자" }; });
  assert.equal(agreed.rc, 0, agreed.out);
  assert.match(agreed.out, /사용자의 답: 그대로 가자/);
  const late = project({ seats: SEATS.slice(0, 5).concat([["critic", 60, [70, "VERDICT: REJECT"]]]) });
  assert.match(late.fill().out, /- reviews: 구현을 본 마지막 판정이 승인이 아님\(critic 5\(critic\): "VERDICT: REJECT"\)/);
  assert.match(project({ seats: SEATS.slice(0, 5) }).fill().out, /- reviews: 구현을 본 검토자가 없음\. 구현 검토부터 받음/);
});

test("고치기 전의 동작은 고치기 전 커밋의 줄로만 적음", () => {
  const p = project({ seats: SEATS }), was = (beforeAt, nowAt = "src/Page.ts:4", more = {}) => p.fill((d) => { Object.assign(d.reference[0], { beforeAt, nowAt }); Object.assign(d, more); });
  assert.match(wrong(was("src/Page.ts:4"))[0], /^- reference\[0\]\(목록의 차례\)\.beforeAt src\/Page\.ts:4: 없는 줄\. 그 파일은 2줄$/);
  assert.match(wrong(was("src/New.ts:1"))[0], /beforeAt src\/New\.ts:1: 고치기 전 커밋\([0-9a-f]{12}\)에 없는 파일/);
  assert.match(wrong(was(""))[0], /beforeAt: 비어 있음$/);
  assert.match(wrong(was("없음"))[0], /beforeAt 없음: `파일:줄`/, "그때 있던 파일이면 줄을 적음");
  const fresh = was("없음", "src/New.ts:1");
  assert.equal(fresh.rc, 0, fresh.out);
  assert.match(fresh.out, /고치기 전 받은 차례 \(커밋 `[0-9a-f]{12}` 의 그때는 없던 파일\)/);
  assert.equal(was("src/Page.ts:2", "src/Page.ts:4", { base: "HEAD" }).rc, 0);
  assert.match(was("src/Page.ts:2", "src/Page.ts:4", { base: "no-such" }).out, /beforeAt: 고치기 전 커밋을 찾지 못함\. base 에 그 커밋을 적음/);
});

test("계획을 본 검토자나 기록에 없는 이름으로 구현 승인을 적지 못함", () => {
  const p = project({ seats: SEATS }), say = (by, verdict = "VERDICT: APPROVE") => p.fill((d) => { d.reviews = [{ by, verdict }]; });
  for (const [by, verdict] of [["Architect"], ["architect 3(architect)", "ARCHITECT VERDICT: APPROVE (참고 1건)"], ["critic 2(critic)", "CRITIC VERDICT: APPROVE"], ["critic 6(critic)", "VERDICT: APPROVE 완벽함"]]) assert.match(say(by, verdict).out, /^- reviews\[0\]: 구현을 검토한 "[^\n]*기록에 없음\. 계획을 본 검토자의 판정은 구현 검토가 아님$/m, by);
  const real = say("critic 6(critic)");
  assert.equal(real.rc, 0, real.out);
  assert.match(real.out, /- critic 5\(critic\) 의 판정 줄: `VERDICT: ITERATE`/, "기록의 검토자를 빼지 못함");
  const blind = project({ codex: true });
  assert.match(blind.fill((d) => { d.reviews = [{ by: "plan_critic_r2", verdict: "VERDICT: APPROVE" }]; }).out, /- reviews\[0\]: /);
});

test("executor 가 없으면 마지막 Architect 회차의 Critic 까지가 계획 검토", () => {
  const r = project({ seats: SEATS.filter(([role]) => role !== "executor") }).fill();
  assert.equal(r.rc, 0, r.out);
  assert.match(r.out, /실제로 돌린 회차 2\)\n[^\n]*\n- Critic 의 마지막 판정 줄: `CRITIC VERDICT: APPROVE`/);
});

test("기록이 없으면 판정 줄과 회차를 자료로 받음", () => {
  const p = project();
  p.run();
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(p.file, "utf8")).plan), ["rounds", "architect", "critic", "agreed"]);
  assert.deepEqual(wrong(p.fill()).map((l) => l.split(":")[0]), ["- plan.rounds", "- plan.architect", "- plan.critic", "- reviews"]);
  const r = p.fill((d) => { d.plan = { rounds: 3, architect: "판정 줄 없음", critic: "**OKAY**" }; d.reviews = [{ by: "critic", verdict: "VERDICT: APPROVE" }]; });
  assert.equal(r.rc, 0, r.out);
  assert.match(r.out, /실제로 돌린 회차 3\)\n[^\n]*`판정 줄 없음`\n[^\n]*`\*\*OKAY\*\*`/);
});

test("끝내지 못했으면 모자란 것을 적은 미완료 보고를 내고, 빈 칸을 없음으로 적지 않음", () => {
  const p = project();
  p.run();
  const form = JSON.parse(readFileSync(p.file, "utf8"));
  put(p.file, JSON.stringify({ ...form, stopped: "2단계: critic 이 오류로 끝남" }));
  const held = p.run();
  assert.equal(held.rc, 1);
  assert.match(held.out, /^고칠 것 \d+개\. 보낼 글을 내지 않음\n[^]*\n다음 할 일: stopped 에 적은 "2단계: critic 이 오류로 끝남" 때문에 못 하는 것만 그대로 두고, 나머지는 지금 고친다/);
  const r = p.run();
  assert.equal(r.rc, 0, r.out);
  assert.match(r.out, LAST);
  assert.match(r.out, /\[보낼 글\]\n미완료: 2단계: critic 이 오류로 끝남\n/);
  for (const title of ["스펙에 없지만 레퍼런스와 달랐던 점", "더한 의존성", "자동 시험으로 확인하지 못한 부분", "남은 것"]) assert.ok(r.out.includes(`## ${title}\n- 적지 않음`), title);
  assert.match(r.out, /## 채우지 못한 것\n(?:- [^\n]+\n)*- 레퍼런스와 견준 것: \d+칸\n/);
  assert.doesNotMatch(r.out, /- undefined|: \.|``/);
});

test("Codex 는 이름 붙은 계획 검토자와 ralph 의 끝 줄로 봄", () => {
  const seats = [["plan_architect_r1", 0, [5, "VERDICT: ITERATE"]], ["plan_architect_r2", 10, [15, "VERDICT: APPROVE"]], ["plan_critic_r2", 16, [20, "막는 지적: 없음\n\nVERDICT: APPROVE"]], ["implementation_reviewer_1", 30, [40, "VERDICT: APPROVE\n\n계획과 맞음"]]];
  const p = project({ codex: true, seats });
  assert.deepEqual(wrong(p.fill()), ["- ralph: 비어 있음"]);
  assert.deepEqual(wrong(p.fill((d) => { d.ralph = "끝남"; })), ["- ralph: `RALPH COMPLETE` 로 시작하는 줄이 아님"]);
  const r = p.fill((d) => { d.ralph = "RALPH COMPLETE iter=1"; });
  assert.equal(r.rc, 0, r.out);
  assert.match(r.out, /실제로 돌린 회차 2\. 1회차는 Architect 만, Critic 판정 없음\)[^]*아래가 전부임\n- implementation_reviewer_1 의 판정 줄: `VERDICT: APPROVE`\n- ralph 의 끝 줄: `RALPH COMPLETE iter=1`\n/);
  assert.ok(r.out.includes("`.omx/plans/page-plan.md`"));
  assert.doesNotMatch(r.out, /비용 한도/, "Codex 의 ralph 에는 없음");
});

// 하위 에이전트가 띄운 검토자(ralph-qa 의 좌석, ralph 의 검토자)는 visual-ralph 의 보고만 청해서 읽음.
test("Codex 의 하위 에이전트가 띄운 검토자는 청하지 않으면 전과 같이 세지 않음", async () => {
  const seats = [["plan_architect_r1", 0, [5, "VERDICT: APPROVE"]], ["plan_critic_r1", 6, [9, "VERDICT: APPROVE"]], ["build_ralph", 25, [45, "끝"]], ["implementation_reviewer_1", 50, [60, "VERDICT: APPROVE"]]];
  const p = project({ codex: true, seats }), day = join(p.repo, "..", "codex/sessions/2026/12/28"), env = { CODEX_HOME: join(p.repo, "..", "codex") };
  const [{ payload }] = readFileSync(join(day, "rollout-0.jsonl"), "utf8").split("\n").map((l) => JSON.parse(l || "{}"));
  env.CODEX_THREAD_ID = payload.parent_thread_id;
  const copies = await Promise.all(["./", "../../codex/command-skills/front-qa/", ...["ralph-qa", "ultra-chain", "visual-ralph"].map((s) => `../../skills/${s}/references/`)].map((d) => import(new URL(`${d}review-records.mjs`, import.meta.url))));
  const asks = [{}, { built: false }, { planned: false }].map((more) => ({ codex: true, env, ...more })), read = () => copies.map((m) => asks.map((ask) => m.readReviews(ask)));
  const [seen, text] = [read(), p.fill((d) => { d.ralph = "RALPH COMPLETE iter=1"; })];
  assert.equal(text.rc, 0, text.out);
  assert.ok(seen.every((x) => x[2].after.length === 3), "기록을 읽음");
  [["ralph/plan_critic_r1", 10, "ITERATE"], ["build_ralph/reviewer", 30, "REJECT"], ["result_qa/seat1", 70, "ITERATE"]].forEach(([name, s, word], i) => put(join(day, `rollout-in${i}.jsonl`), jsonl([
    { type: "session_meta", timestamp: at(s), payload: { id: `in${i}`, session_id: env.CODEX_THREAD_ID, parent_thread_id: "child", agent_path: `/root/${name}` } },
    { type: "event_msg", timestamp: at(s + 5), payload: { type: "task_complete", last_agent_message: `VERDICT: ${word}` } }])));
  assert.deepEqual(read(), seen);
  assert.equal(p.run().out, text.out, "front-qa 의 보고도 그대로");
  assert.deepEqual(readReviews({ ...asks[2], nested: true }).after.map((x) => x.label), ["plan_architect_r1", "plan_critic_r1", "ralph/plan_critic_r1", "build_ralph/reviewer", "implementation_reviewer_1", "result_qa/seat1"]);
});

// 실제 세션. Architect 가 막은 3회차 뒤에 계획을 고쳐 Critic 에게만 다시 보이고 "둘 다 승인" 이라며 구현했다.
test("Codex 의 대체 절차는 같은 회차의 Architect 와 Critic 이 모두 승인해야 합의", () => {
  const codex = (...plan) => { const p = project({ codex: true, seats: [...plan, ["implementation_reviewer_1", 90, [95, "VERDICT: APPROVE"]]] }); return (plan) => p.fill((d) => Object.assign(d, { ralph: "RALPH COMPLETE iter=1", plan })); };
  const a = (n, line) => [`plan_architect_r${n}`, n * 20, [n * 20 + 5, `VERDICT: ${line}`]], c = (n, line) => [`plan_critic_r${n}`, n * 20 + 6, [n * 20 + 9, `VERDICT: ${line}`]];
  const alone = codex(a(1, "APPROVE"), c(1, "ITERATE"), a(2, "ITERATE"), c(2, "ITERATE"), c(3, "APPROVE"));
  assert.match(wrong(alone())[0], /^- Architect 의 마지막 판정이 승인이 아님\("VERDICT: ITERATE"\)\. codex-plan\.md 의 합의는 Architect 와 Critic 이 모두 APPROVE 인 것 \(구현이 시작된 때로 본 것: 구현 검토자 implementation_reviewer_1 을 띄움\)\. 구현이 이미 시작돼, 지금 검토자를 더 띄우거나/);
  assert.equal(wrong(alone({ architect: "VERDICT: APPROVE" })).length, 1, "앞 회차의 승인을 적어도 마지막 판정으로 봄");
  assert.match(alone({ agreed: "그대로 진행해 주세요" }).out, /마지막 판정 줄: `VERDICT: ITERATE`[^]*사용자의 답: 그대로 진행해 주세요/);
  assert.match(wrong(codex(a(1, "APPROVE"), c(1, "ITERATE"), c(2, "APPROVE"))())[0], /^- Architect 와 Critic 이 모두 승인한 회차가 없음\./);
  assert.match(wrong(codex(a(1, "APPROVE"), c(1, "ITERATE"))())[0], /^- Critic 의 마지막 판정이 승인이 아님/);
  assert.equal(codex(a(1, "ITERATE"), c(1, "ITERATE"), a(2, "APPROVE"), c(2, "APPROVE"))().rc, 0);
  const untold = project({ codex: true }), told = (architect) => untold.fill((d) => Object.assign(d, { ralph: "RALPH COMPLETE iter=1", plan: { rounds: 2, architect, critic: "VERDICT: APPROVE" }, reviews: [{ by: "reviewer", verdict: "VERDICT: APPROVE" }] }));
  assert.match(wrong(told("VERDICT: ITERATE"))[0], /^- Architect 의 마지막 판정이 승인이 아님/, "기록이 없어도 자료의 판정으로 막음");
  assert.equal(told("VERDICT: APPROVE").rc, 0);
});

// 실제 세션. OMC 5.30 의 Architect 는 이 줄로만 판정해, 보고에 "판정 줄 없음" 이라고 적혔다.
test("OMC 의 Architect 가 낸 architectStatus 줄을 읽고, BLOCK 이면 합의가 아님", () => {
  const seats = (status) => [["architect", 0, [5, `좋음\n\narchitectStatus: ${status}`]], ["critic", 1, [9, "VERDICT: APPROVE"]], ...SEATS.slice(4)];
  for (const status of ["CLEAR", "OK", "WATCH", "APPROVE"]) { // APPROVE 는 그 말로 답하라고 시킨 세션의 것
    const r = project({ seats: seats(status) }).fill();
    assert.equal(r.rc, 0, r.out);
    assert.ok(r.out.includes(`- Architect 의 마지막 판정 줄: \`architectStatus: ${status}\``), r.out);
  }
  const held = wrong(project({ seats: seats("BLOCK") }).fill());
  assert.equal(held.length, 1);
  assert.ok(held[0].startsWith('- Architect 의 마지막 판정이 막음임("architectStatus: BLOCK") (구현이 시작된 때로 본 것: executor 를 띄움). 구현이 이미 시작돼, 지금 검토자를 더 띄우거나'), held[0]);
});

// 실제 세션의 답. 보고가 이 좌석을 빼고 "구현을 본 검토자는 아래가 전부임" 이라고 적었다.
const HELD = "Fingerprint 일치 여부를 확인하지 못해 판정은 보류합니다. 지시대로 파일을 수정하지 않았습니다.";
const reviewed = (r) => /아래가 전부임[^\n]*\n([^]*?)\n\n/.exec(r.out)?.[1].split("\n");

test("Codex: 판정 줄 없이 끝난 구현 검토자도 보고에 남고, 그것이 마지막이면 돌아감", () => {
  const plan = [["orders_recon", 0, [3, "요구사항을 전달했습니다."]], ["plan_architect_r1", 4, [8, "VERDICT: APPROVE"]], ["plan_critic_r1", 9, [15, "VERDICT: APPROVE"]]];
  const run = (...more) => project({ codex: true, seats: plan.concat(more) }).fill((d) => { d.ralph = "RALPH COMPLETE iter=1"; });
  const first = ["implementation_reviewer_1", 30, [40, HELD]], second = ["implementation_reviewer_2", 50, [60, "VERDICT: APPROVE"]];
  const r = run(first, ["input_qa", 45, [70, "PASS"]], second, ["plan_critic_r2", 80, [90, "VERDICT: APPROVE"]]);
  assert.equal(r.rc, 0, r.out);
  assert.deepEqual(reviewed(r), ["- implementation_reviewer_1: 판정 줄 없음(보류)", "- implementation_reviewer_2 의 판정 줄: `VERDICT: APPROVE`", "- ralph 의 끝 줄: `RALPH COMPLETE iter=1`"]);
  assert.match(r.out, /실제로 돌린 회차 1\)\n[^]*- 구현 뒤에 받은 계획 검토: plan_critic_r2, 판정 줄 `VERDICT: APPROVE`\n/);
  for (const [end, why] of [[[80, HELD], "보류"], [[80, null], "답 없음"], [[80], "답 없음"]]) {
    const last = run(second, ["orders_reviewer_3", 70, end]);
    assert.equal(last.rc, 1);
    assert.deepEqual(wrong(last), [`- reviews: 구현을 본 마지막 판정이 승인이 아님(orders_reviewer_3: "판정 줄 없음(${why})"). 고칠 것을 고치고 검토를 다시 받음`]);
  }
  const again = run(["implementation_reviewer_1", 30, [40, HELD], [55, "VERDICT: APPROVE"]]);
  assert.equal(again.rc, 0, again.out);
  assert.equal(reviewed(again)[0], "- implementation_reviewer_1 의 판정 줄: `VERDICT: APPROVE`", "다시 물어 받은 판정이 그 좌석의 답");
});

test("Claude Code: 판정 줄 없는 구현 검토자만 남기고, 계획 검토자와 다른 일을 한 좌석은 남기지 않음", () => {
  const quiet = [["architect", 32, [34, "계획은 대체로 좋음"]], ["critic", 35, [38, HELD]], ["explore", 52, [54, "검토할 파일을 찾음"]], ["executor", 55, [58, "고침"]]];
  const r = project({ seats: SEATS.slice(0, 5).concat(quiet, [["code-reviewer", 60, [62]], ["critic", 63, [66, HELD]], ["critic", 67, [69, "VERDICT: APPROVE"]], ["critic", 70, [75, "VERDICT: APPROVE"]]]) }).fill();
  assert.equal(r.rc, 0, r.out);
  assert.match(r.out, /실제로 돌린 회차 2\)\n- Architect 의 마지막 판정 줄: `ARCHITECT VERDICT: APPROVE \(참고 1건\)`\n- Critic 의 마지막 판정 줄: `CRITIC VERDICT: APPROVE`/);
  assert.deepEqual(reviewed(r), ["- code-reviewer 9(code-reviewer): 판정 줄 없음(답 없음)", "- critic 10(critic): 판정 줄 없음(보류)", "- critic 11(critic) 의 판정 줄: `VERDICT: APPROVE`", "- critic 12(critic) 의 판정 줄: `VERDICT: APPROVE`"]);
  const last = project({ seats: SEATS.slice(0, 5).concat([["critic", 60, [70, "VERDICT: APPROVE"]], ["critic", 80, [90, HELD]]]) }).fill();
  assert.deepEqual(wrong(last), ['- reviews: 구현을 본 마지막 판정이 승인이 아님(critic 6(critic): "판정 줄 없음(보류)"). 고칠 것을 고치고 검토를 다시 받음']);
});

test("승인 뒤에 코드가 바뀌었으면 다시 검토받고, 추적하지 않는 파일은 세지 않음", () => {
  const p = project({ seats: SEATS });
  p.touch("src/Page.ts", 94);
  assert.equal(p.fill().rc, 0);
  p.touch("src/New.ts", 200);
  assert.equal(p.fill().rc, 0, "게이트가 남긴 파일일 수 있음");
  p.touch("src/Page.ts", 96);
  assert.deepEqual(wrong(p.fill()), ["- reviews: 마지막 승인(critic 6(critic)) 뒤에 바뀐 파일이 있음: src/Page.ts. 검토자에게 지금 코드를 다시 보임"]);
  rmSync(join(p.repo, "src/Page.ts"));
  p.touch("src", 97);
  assert.ok(wrong(p.fill()).some((l) => l.includes("바뀐 파일이 있음: src/Page.ts")), "지운 것도 바뀐 것");
});

const STORY = { id: "US-001", acceptanceCriteria: ["표"], passes: true, completionCriteriaRevision: "sha256:aa", architectVerified: false };
const refuses = (r, why) => { assert.equal(r.rc, 1, r.out); assert.match(r.out, why); assert.equal(r.stories?.some((s) => s.architectVerified) ?? false, false); };
test("ralph-signoff 는 지금 코드를 본 승인 기록이 있을 때만 PRD 에 승인을 적음", () => {
  const p = project({ seats: SEATS });
  refuses(p.signoff(), /PRD 를 읽지 못함\([^)]*prd\.json\)\n다음 할 일: 승인된 계획의 이야기와[^\n]*passes 는 모두 false[^\n]*검토자에게 승인을 받는다[^]*ralph 를 끄기 전에 보고 명령을 실행한다/);
  // OMC 5.29.1 부터 ralph 를 켤 때 만드는 처음 틀(scripts/lib/ralph-startup.mjs)
  const made = join(p.repo, ".omc", "prd.json");
  mkdirSync(dirname(made), { recursive: true });
  writeFileSync(made, JSON.stringify({ project: "Unknown Project", stories: [{ id: "initial-task", acceptanceCriteria: ["Task completed successfully"], passes: true }] }));
  refuses(p.signoff(), /처음 틀이라 PRD 가 아님\n다음 할 일: 승인된 계획/);
  rmSync(made);
  p.prdIs([STORY, { ...STORY, id: "US-002", passes: false }]);
  refuses(p.signoff(), /끝냈다고 적지 않은 이야기: US-002\./);
  p.prdIs([STORY, { ...STORY, id: "US-002", completionCriteriaRevision: undefined, notes: "둠" }]);
  p.touch("src/New.ts", 96);
  refuses(p.signoff(), /뒤에 바뀐 파일이 있음: src\/New\.ts\. 검토자에게[^]*손으로 적거나 OMC 의 `dist` 함수를 불러 채우지 않는다[^]*closeout 이 거부한 줄과 이 까닭을 보고에[^\n]*closeout --deslop <completed\|skipped> --session session-1/);
  p.touch("src/New.ts", 90);
  // OMC 5.30.0 의 getStoryGoverningCriteriaRevision 이 이 기준에 낸 값
  const mark = "sha256:811756606ef1a19cdf1edc7e2dc61e8d5c60938b515a92f867466709c189b4aa";
  for (const again of [false, true]) {
    const r = p.signoff();
    assert.equal(r.rc, 0, r.out);
    assert.deepEqual(r.stories.map((s) => [s.id, s.architectVerified, s.completionCriteriaRevision, s.architectVerificationCriteriaRevision, s.notes]), [["US-001", true, "sha256:aa", "sha256:aa", undefined], ["US-002", true, mark, mark, "둠"]], again);
    assert.match(r.out, /US-001, US-002\. 근거: critic 6\(critic\) 의 판정 줄 "VERDICT: APPROVE"\n[^]*1\.[^\n]*closeout --deslop <completed\|skipped> --session session-1[^\n]*\n2\. ralph 를 끄기 전에[^\n]*\n3\.[^\n]*답이 아니다\ncloseout 이 거부해도 멈추지 않고, 미완료인지 스스로 정하지 않는다[^\n]*closeout 칸/);
  }
  assert.equal(p.signoff({ CLAUDE_CODE_SESSION_ID: "" }).rc, 2);
});

// 2026-12-28 Windows 의 실제 세션: 승인은 기록에 있고 passes 만 빠졌는데 "이야기마다 아키텍트 승인을 받지 못함" 이라고 보고하고 멈췄다.
test("passes 만 빠졌으면 적을 파일과 다시 돌릴 명령을 내고, 보고에 옮길 까닭에 승인은 있다고 적음", () => {
  const p = project({ seats: SEATS }), open = [{ ...STORY, passes: false }, { ...STORY, id: "US-002", passes: false }], prd = join(p.state, "prd.json");
  p.prdIs(open);
  const r = p.signoff(), there = '검토자의 승인은 기록에 있음(critic 6(critic): "VERDICT: APPROVE"). 이야기마다 따로 받을 승인은 없음';
  refuses(r, /끝냈다고 적지 않은 이야기: US-001, US-002\./);
  assert.ok(r.out.includes(`\n다음 할 일: 이야기마다 수용 기준을 확인하고, 확인한 이야기에만 ${prd} 의 passes 를 true 로 적는다`), r.out);
  assert.ok(r.out.includes(`그다음 같은 명령을 다시 실행한다: node "${SIGNOFF}" "${p.repo}"\n`), r.out);
  assert.ok(r.out.trimEnd().endsWith(`\n[보고에 옮길 까닭] 검토 승인을 prd.json 에 적지 못함: passes 가 true 가 아닌 이야기가 있음(US-001, US-002). ${there}`), r.out);
  p.prdIs(open.map((s) => ({ ...s, passes: true })));
  assert.equal(p.signoff().rc, 0, "시킨 대로 하면 적힘");
  const late = project({ seats: SEATS.slice(0, 5) });
  late.prdIs(open);
  refuses(late.signoff(), /\[보고에 옮길 까닭\][^\n]*passes 가 true 가 아닌[^\n]*그것과 따로 풀 것: 구현을 본 검토자가 없음/);
  late.prdIs([STORY]);
  refuses(late.signoff(), /\[보고에 옮길 까닭\] 검토 승인을 prd\.json 에 적지 못함: 구현을 본 검토자가 없음/);
});

// 2026-12-29 ultra-init 의 실제 세션: 이 꼴에 `|| true` 까지 붙어 떨어진 시험이 ralph 의 확인을 지나갔다.
test("종료 코드를 잃는 피드백 명령은 승인을 적기 전에 한 번 돌려보내고, 그대로면 보고에 적을 줄로 냄", () => {
  const p = project({ seats: SEATS }), prd = join(p.state, "prd.json"), lossy = "node --test 2>&1 | grep -Ev '^[.X]+$' || true";
  const write = (...feedbackCommands) => put(prd, JSON.stringify({ project: "p", userStories: [STORY], feedbackCommands }));
  write("npm run build", lossy);
  const r = p.signoff();
  refuses(r, /^적지 않음: PRD 의 feedbackCommands 가 시험의 종료 코드를 잃어/);
  const kept = process.platform === "win32" ? "node --test" : `o=$(node --test 2>&1) || { printf '%s\\n' "$o" | grep -Ev '^[.X]+$'; exit 1; }`;
  assert.ok(r.out.includes(`\n- \`${lossy}\` 대신 \`${kept}\`\n`), r.out);
  assert.match(r.out, /`omc ralph verify --session session-1`[^\n]*시작 전 기록에도 있던 실패만 남았을 때만 `omc ralph verify --write-baseline --session session-1`/);
  const same = p.signoff();
  assert.equal(same.rc, 0, "같은 명령으로 두 번 막지 않음");
  assert.ok(same.out.includes(`남은 것으로 보고에 적음: 피드백 명령이 시험의 종료 코드를 잃어`) && same.out.includes(lossy), same.out);
  write("npm run build", kept);
  const good = p.signoff();
  assert.equal(good.rc, 0);
  assert.doesNotMatch(good.out, /피드백 명령/);
  write("npm test | tail -5");
  refuses(p.signoff(), /종료 코드를 잃어/);
  for (const odd of ["npm test", [1, null], undefined]) {
    put(prd, JSON.stringify({ project: "p", userStories: [STORY], feedbackCommands: odd }));
    assert.equal(p.signoff().rc, 0);
  }
});

// 실제 답들. 판정을 "판정:" 줄로만 내면 판정 줄 없음으로 읽었다.
test("한국어 판정 줄도 읽되, 승인은 낱말만 있을 때이고 막는 판정은 놓치지 않음", () => {
  const said = [["참고뿐\n\n판정: APPROVE\n\nblocker: 없음", "판정: APPROVE", true], ["**판정: APPROVE.**", "**판정: APPROVE.**", true], ["## 판정: APPROVE (blocker 0건)", "## 판정: APPROVE (blocker 0건)", true],
    ["**판정: ITERATE** (blocker 3건)", "**판정: ITERATE** (blocker 3건)", false], ["**VERDICT 판정: ITERATE** (`검토자` 절 기준)", "**VERDICT 판정: ITERATE** (`검토자` 절 기준)", false],
    ["판정: ITERATE\n고치면\n판정: APPROVE", "판정: APPROVE", true], ["판정: APPROVE\n다시 봄\n- 판정: REJECT", "- 판정: REJECT", false],
    ["좋음\n\narchitectStatus: CLEAR\n\n판정: APPROVE", "architectStatus: CLEAR", true], ["architectStatus: CLEAR\n\n판정: REJECT", "판정: REJECT", false], ["architectStatus: BLOCK\n\n판정: APPROVE", "architectStatus: BLOCK", false],
    ["판정: APPROVE\n\narchitectStatus: WATCH", "판정: APPROVE", true], ["판정: APPROVE\n\nREJECT", "REJECT", false], ["판정: APPROVE\n\nVERDICT: ITERATE", "VERDICT: ITERATE", false],
    ["판정: BLOCK 0건\n\nAPPROVED", "APPROVED", true]];
  for (const [text, line, ok] of said) assert.deepEqual([verdictOf(text), approved(verdictOf(text))], [line, ok], text);
  for (const text of ["- 판정: `APPROVE` 아님.", "- 판정: APPROVE", "판정: **APPROVE** (조건부: 결과 번호를 확인해 주세요)", "판정: APPROVE | ITERATE | REJECT", "판정: ITERATE | APPROVE", "## 판정: APPROVE, REJECT 모두 내리지 않음 (보류)", "판정: blocker 1개가 있으므로 ITERATE 다.", "```\n판정: APPROVE\n```"]) {
    assert.equal(verdictOf(text), null, text);
    assert.equal(approved(text), false, text);
  }
  assert.equal(blocked("판정: BLOCK"), true);
  const p = project({ seats: SEATS.slice(0, 5).concat([["critic", 60, [70, "좋음\n\n판정: APPROVE"]]]) });
  p.prdIs([STORY]);
  assert.match(p.signoff().out, /^검토 승인을 적음: US-001\. 근거: critic 5\(critic\) 의 판정 줄 "판정: APPROVE"/);
});

test("ralph-signoff 는 구현을 본 승인이 없으면 적지 않음", () => {
  for (const [more, why] of [[[], /구현을 본 검토자가 없음/], [[["critic", 60, [70, "VERDICT: REJECT"]]], /승인이 아님\(critic 5\(critic\): "VERDICT: REJECT"\)/], [[["critic", 60, [70, "VERDICT: APPROVE"]], ["critic", 80, [90, HELD]]], /승인이 아님\(critic 6\(critic\): "판정 줄 없음"\)/]]) {
    const p = project({ seats: SEATS.slice(0, 5).concat(more) });
    p.prdIs([STORY]);
    refuses(p.signoff(), why);
  }
});

// 2026-12-28 Rocky 8 의 실제 답: 승인하고, 거절할 것은 아니나 지켜볼 것을 상태 줄에 적음
const WATCHED = "APPROVED\n\nAll four criteria hold.\n\narchitectStatus: WATCH (the verdict-5 note is not an acceptance failure, but should be tracked)";
test("APPROVED 와 함께 온 WATCH 는 승인으로 적고, 지켜볼 것은 보고의 남은 것에 옮김", () => {
  const line = "검토자가 지켜볼 것으로 남김(architect 7(architect)): architectStatus: WATCH (the verdict-5 note is not an acceptance failure, but should be tracked)";
  const p = project({ seats: SEATS.slice(0, 5).concat([["critic", 60, [65, "VERDICT: APPROVE"]], ["critic", 66, [70, "VERDICT: APPROVE"]], ["architect", 80, [95, WATCHED]]]) });
  p.prdIs([STORY]);
  const signed = p.signoff();
  assert.equal(signed.rc, 0, signed.out);
  assert.equal(signed.stories[0].architectVerified, true);
  assert.ok(signed.out.includes(`판정 줄 "APPROVED"\n${line}\n보고 명령이 남은 것에 옮기므로`), signed.out);
  const r = p.fill();
  assert.equal(r.rc, 0, r.out);
  assert.ok(r.out.split("## 남은 것\n")[1].includes(`- ${line}\n`), r.out);
  for (const said of ["모두 맞음\n\narchitectStatus: WATCH", "REJECTED\n\narchitectStatus: WATCH", "APPROVED\n\narchitectStatus: BLOCK", "- APPROVED: 기준 1\n기준 2 는 모자람\n\narchitectStatus: WATCH", "APPROVED\n\nREJECTED\n\narchitectStatus: WATCH"]) {
    const q = project({ seats: SEATS.slice(0, 5).concat([["architect", 80, [95, said]]]) });
    q.prdIs([STORY]);
    refuses(q.signoff(), /구현을 본 마지막 판정이 승인이 아님/);
  }
});

test("ralph 를 시작한 기록이 있으면 계획 검토가 없는 실행도 그 뒤의 검토자로 봄", () => {
  const ralph = (s, more = {}) => JSON.stringify({ active: true, started_at: at(s), ...more }), old = [["critic", 5, [8, "VERDICT: APPROVE"]]];
  for (const [seats, why] of [[old, /구현을 본 검토자가 없음/], [old.concat([["Plan", 60, [70, '{"score": 96}']]]), /구현을 본 검토자가 없음/], [old.concat([["architect", 60, [70, "REJECTED"]]]), /판정 줄 없음|승인이 아님/]]) {
    const p = project({ seats });
    put(join(p.state, "ralph-state.json"), ralph(20));
    p.prdIs([STORY]);
    refuses(p.signoff(), why);
  }
  for (const name of ["ralph-state.json", "ralph.json"]) {
    const p = project({ seats: [["Plan", 40, [45, '{"score": 96}']], ["architect", 60, [70, "모두 맞음\n\nAPPROVED"]]] });
    p.prdIs([STORY]);
    rmSync(join(p.plans, "rules-for-review.md"));
    refuses(p.signoff(), /ralph 를 시작한 기록\(ralph-state\.json\)이 없음/);
    put(join(p.state, name), ralph(20));
    const r = p.signoff();
    assert.equal(r.rc, 0, r.out);
    assert.equal(r.stories[0].architectVerified, true);
  }
});

test("ralph-signoff 는 저장소의 .omc/prd.json 도 찾고, Stop 훅이 받은 이야기 승인을 전체 승인으로 세지 않음", () => {
  const tag = (id) => `<ralph-approved critic="architect" request-id="r" story-id="${id}">VERIFIED_COMPLETE</ralph-approved>`;
  const p = project({ seats: [["architect", 60, [70, tag("US-001")]]] }), file = join(p.repo, ".omc/prd.json"), prd = (...userStories) => put(file, JSON.stringify({ userStories }));
  put(join(p.state, "ralph-state.json"), JSON.stringify({ active: true, started_at: at(20) }));
  prd({ ...STORY, architectVerified: true }, { ...STORY, id: "US-002" });
  refuses(p.signoff(), /구현을 본 검토자가 없음/);
  prd({ ...STORY, architectVerified: true });
  assert.match(p.signoff().out, /이미 적혀 있음\(OMC 의 Stop 훅/);
  const q = project({ seats: [["architect", 60, [70, "APPROVED"]]] }), kept = join(q.repo, ".omc/prd.json");
  put(join(q.state, "ralph-state.json"), JSON.stringify({ active: true, started_at: at(20) }));
  put(kept, JSON.stringify({ userStories: [STORY] }));
  assert.equal(q.signoff().rc, 0);
  assert.equal(JSON.parse(readFileSync(kept, "utf8")).userStories[0].architectVerified, true);
});

test("ralph 가 켜져 있으면 완료 보고 대신 끄는 호출을 두 번까지 내고, 세 번째에는 스스로 끄고 글을 냄", () => {
  const p = project({ seats: SEATS }), state = (s) => put(join(p.state, "ralph-state.json"), JSON.stringify(s)), now = new Date().toISOString();
  state({ active: true, started_at: now });
  const file = join(p.state, "ralph-state.json"), other = join(p.state, "../session-2/ralph-state.json"), live = () => JSON.parse(readFileSync(file, "utf8")).active;
  put(other, JSON.stringify({ active: true, started_at: now }));
  const held = (r, nth) => {
    assert.equal(r.rc, 1);
    assert.match(r.out, /^아직 보내지 않음: 이 세션\(session-1\)의 OMC ralph 가 켜져 있어[^\n]*ralph-state\.json\n[^\n]*closeout\)가 있으면 먼저 하고[^]*같은 턴에서 아래 명령을 다시 돌려/);
    assert.ok(r.out.includes(`state_clear\` 를 {"mode": "ralph", "session_id": "session-1"} 로 부름`) && r.out.includes(`지금 ${nth}번째`), r.out);
    assert.doesNotMatch(r.out, /\[보낼 글\]|oh-my-claudecode:cancel/);
    assert.equal(live(), true);
  };
  held(p.fill(), 1);
  held(p.run(), 2);
  const last = p.run();
  assert.equal(last.rc, 0, last.out);
  assert.match(last.out, /^켜져 있던 OMC 의 ralph 를 이 명령이 껐음[^]*\[보낼 글\]\n(?![^]*이 명령이 껐음)/);
  assert.equal(live(), false);
  assert.equal(JSON.parse(readFileSync(other, "utf8")).active, true, "다른 세션의 ralph 는 건드리지 않음");
  state({ active: true, started_at: now });
  held(p.run(), 1);
  state({ active: false });
  assert.equal(p.run().rc, 0);
  state({ active: true, started_at: now });
  held(p.run(), 1);
  for (const off of [{ active: false, started_at: now }, { active: true, started_at: new Date(Date.now() - 3 * 3600e3).toISOString() }]) {
    state(off);
    assert.equal(p.fill().rc, 0);
  }
});

test("상태 파일을 끄지 못하면 그 사실을 대고 글은 냄", () => {
  const p = project({ seats: SEATS }), file = join(p.state, "ralph-state.json"), counter = join(p.repo, "asks");
  put(file, JSON.stringify({ active: true, started_at: new Date().toISOString() }));
  put(join(`${file}.${process.pid}`, "x"), "막음");
  const ask = () => holdAnswer(p.repo, { CLAUDE_CODE_SESSION_ID: "session-1" }, { counter, command: "node report" });
  assert.ok(ask().stop && ask().stop);
  assert.match(ask().note, /^OMC 의 상태를 끄지 못함: [^\\\n]*\/ralph-state\.json\. Stop 훅이 답을 막으면/);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).active, true);
});

test("승인을 적은 뒤의 차례는 보고 자료가 먼저이고, 다 채우면 ralph 를 끈 뒤에 돌릴 명령을 맨 끝에 냄", () => {
  const p = project({ seats: SEATS }), command = `node "${SCRIPT}" "${p.file}"`;
  p.prdIs([STORY]);
  p.touch("src/New.ts", 90);
  const signed = p.signoff().out;
  assert.ok(signed.includes(`\n2. ralph 를 끄기 전에 보고 명령을 실행한다.`) && signed.includes(`: ${command}\n3. `), signed);
  assert.match(signed, /\n3\. 그 명령이 낸 호출을 그대로 부르고, 같은 턴에서 그 명령을 다시 실행해/);
  p.touch("src/New.ts", 96);
  assert.ok(p.signoff().out.includes(`그때도 ralph 를 끄기 전에 보고 명령을 실행한다: ${command}`), "승인을 적지 못했을 때도 같음");
  p.touch("src/New.ts", 90);
  put(join(p.state, "ralph-state.json"), JSON.stringify({ active: true, started_at: new Date().toISOString() }));
  assert.match(p.run().out, /^틀을 썼음/, "ralph 가 켜져 있어도 자료부터 채움");
  assert.match(p.fill((d) => { d.spec = ""; }).out, /^고칠 것 1개/);
  const held = p.fill().out;
  assert.ok(held.endsWith(`스스로 끄고 글을 냄)\n${command}\n`), held);
});

test("TEST_FLOOR 를 지금 코드로 확인하지 않았거나 낮으면 돌려보내고, 확인할 수 없는 저장소는 막지 않음", () => {
  const p = project({ seats: SEATS }), gate = join(p.repo, "scripts/parity-gate.sh"), floor = (r) => wrong(r).filter((l) => l.includes("TEST_FLOOR"));
  floorIs(p.plans, { floor: 8, how: "low", at: started + 1e6 });
  let r = p.fill();
  assert.equal(r.rc, 1);
  assert.match(floor(r)[0], /TEST_FLOOR=8 이 게이트가 세는 시험 수보다 낮음\. 올리고 node "[^"]*test-floor\.mjs" "[^"]*plans" 를 다시 실행한 뒤 검토자에게/);
  floorIs(p.plans, { floor: 8, how: "right", at: started - 1e6 });
  assert.match(floor(p.fill())[0], /맞는지 확인하지 않음\(확인한 뒤에 코드나 값이 바뀜\)/);
  floorIs(p.plans, { floor: 7, how: "right", at: started + 1e6 });
  assert.match(floor(p.fill())[0], /확인하지 않음\(/, "확인한 뒤에 값이 바뀜");
  rmSync(join(p.plans, "test-floor"), { recursive: true });
  assert.match(floor(p.fill())[0], /TEST_FLOOR=8 이 지금 시험 수에 맞는지 확인하지 않음\. node /);
  floorIs(p.plans, { floor: 8, how: "unknown", why: "까닭", at: started + 1e6 });
  r = p.fill();
  assert.equal(r.rc, 0, r.out);
  assert.match(r.out, /지금 `TEST_FLOOR=8`\(시험 수와 맞는지 확인하지 못함: 까닭\)/);
  floorIs(p.plans, { floor: 8, how: "unknown", why: FILES_ONLY, at: started + 1e6 });
  assert.match(p.fill().out, /지금 `TEST_FLOOR=8`\(시험 수와 맞는지 확인하지 못함: [^\n]*파일 수를 냄\. 건너뛴 시험이 있었는지도 알 수 없음\./);
  for (const drop of [() => put(gate, "npm test\n"), () => rmSync(gate)]) {
    drop();
    rmSync(join(p.plans, "test-floor"), { recursive: true, force: true });
    r = p.fill();
    assert.equal(r.rc, 0, r.out);
    assert.doesNotMatch(r.out, /TEST_FLOOR/);
  }
});

test("closeout 이 거부해도 충족표가 든 완료 보고를 내고, 거부는 알림 한 줄로 적음", () => {
  const p = project({ seats: SEATS }), refused = "omc ralph closeout: the PRD still has incomplete stories";
  p.run();
  const form = JSON.parse(readFileSync(p.file, "utf8")).closeout;
  assert.deepEqual(Object.keys(form), ["result", "line"]);
  for (const bad of [form, refused, "", undefined]) assert.deepEqual(wrong(p.fill((d) => { d.closeout = bad; })), ['- closeout.result: 됨, 거부됨, 실행하지 않음 가운데 하나. closeout 은 {"result": "...", "line": "..."} 꼴']);
  for (const result of ["거부됨", "실행하지 않음"]) assert.deepEqual(wrong(p.fill((d) => { d.closeout = { result }; })), ["- closeout.line: 비어 있음"]);
  assert.doesNotMatch(p.fill((d) => { d.closeout.line = "<틀 그대로>"; }).out, /알림:/);
  const skipped = p.fill((d) => { d.closeout = { result: "실행하지 않음", line: "PRD 가 없음" }; });
  assert.deepEqual(reviewed(skipped).filter((l) => l.includes("알림")), ["- 알림: OMC ralph 의 끝맺음 기록(closeout)은 실행하지 않음(PRD 가 없음). 위 판정은 그것과 따로 검토자의 기록에서 읽음"]);
  const r = p.fill((d) => { d.closeout = { result: "거부됨", line: refused }; });
  assert.equal(r.rc, 0, r.out);
  assert.match(r.out, /\[보낼 글\]\n완료: 스펙 항목 2개 가운데 2개 충족/);
  assert.ok(r.out.includes("| 1. 표 | 충족 | `src/Page.ts:3-4` |"));
  assert.deepEqual(reviewed(r).filter((l) => l.includes("알림")), [`- 알림: OMC ralph 의 끝맺음 기록(closeout)은 거부됨(\`${refused}\`). 위 판정은 그것과 따로 검토자의 기록에서 읽음`]);
});

// 2026-12-28 Codex Rocky 8. 정렬이 없던 목록에 "같음" 이라고만 적어 보고가 "차이가 없던 것: 목록의 차례" 라고 했다.
test("before 에 적은 같음은 두 번 돌려보내고, 그래도 같으면 확인하지 못했다고 적음", async () => {
  const p = project({ seats: SEATS }), lazy = (d) => { d.reference[0].before = "같음"; };
  for (const n of [1, 2]) {
    const r = p.fill(lazy);
    assert.equal(r.rc, 1, String(n));
    assert.match(wrong(r).join("\n"), /^- reference\[0\]\(목록의 차례\)\.before: "같음" 은 받지 않음\. beforeAt 의 줄을 [^\n]*글로 적음[^\n]*reference 의 글을 글자 그대로 옮김$/);
  }
  const third = p.fill(lazy);
  assert.equal(third.rc, 0, third.out);
  assert.match(third.out, /달랐던 점\n- 없음\n- 고치기 전 동작을 적지 않아 레퍼런스와 같았는지 확인하지 못한 것: 목록의 차례\. 레퍼런스는 최신이 위\n/);
  assert.doesNotMatch(third.out, /차이가 없던 것: 목록의 차례/);
  const copied = p.fill((d) => { d.reference[0].before = "최신이 위"; });
  assert.match(copied.out, /차이가 없던 것: 목록의 차례\. 고치기 전에도 레퍼런스와 같은 동작: 최신이 위\. 고치기 전의 그 줄 `const rows = got;`\n/, "거짓으로 옮겨도 그때의 코드가 함께 보임");
  await new Promise((done) => { setTimeout(done, 50); });
  put(join(p.plans, "rules-for-review.md"), "기준\n");
  p.run();
  assert.ok(!existsSync(p.file.replace(".json", ".same-asks")), "새 실행은 처음부터 셈");
});

// 실제 세션(Windows). critic 이 충족표를 낸 뒤 시험 파일이 11줄 줄었고, 세션은 그 번호를 옮겨 적었다. 줄은 모두 있어서 그대로 나갔다.
const VIEW = [[27, 32, "표 헤더와 행을 보인다"], [34, 39, "검색 상자 속성을 가진다"], [41, 44, "initialQuery 로 거른 첫 화면을 보인다"], [46, 51, "빈 결과는 표와 합계 없이 문구만 보인다"], [53, 57, "합계는 </table> 뒤에 있고 취소를 뺀 값이다"],
  [59, 62, "모두 취소면 합계는 0원이다"], [65, 85, "입력하면 화면이 그 값으로 다시 그려진다"], [87, 94, "참조 구현과 같은 행 순서와 합계를 낸다"], [96, 100, "고객 이름의 < 는 이스케이프된다"]];
function viewTests(eol = "\n") {
  const lines = Array(100).fill("");
  lines.fill("const helper = 1;", 0, 24);
  lines[63] = "// 입력 칸의 onChange 를 렌더 도중 한 번 부름";
  for (const [from, to, name] of VIEW) {
    lines.fill("  run(a);", from, to - 1);
    lines[from - 1] = `test("${name}", () => {`;
    lines[to - 1] = "});";
  }
  return lines.join(eol);
}
const VIEW_FILE = "test/orders-page-view.test.mjs";
const viewing = (spans, eol) => {
  const p = project({ seats: SEATS });
  put(join(p.repo, VIEW_FILE), viewTests(eol));
  return { p, ask: (now = spans) => p.fill((d) => { d.items = now.map((s, i) => ({ item: `${i + 1}. 항목`, status: "충족", evidence: [`${VIEW_FILE}:${s}`] })); }) };
};
const placeOf = (r, n) => new RegExp(`^\\| ${n}\\. 항목 \\| [^|]* \\| (.*) \\|$`, "m").exec(r.out)?.[1];

test("밀린 시험 줄 번호는 두 번까지 돌려보내며 그 줄의 시험과 파일의 시험 목록을 내고, 고치면 시험 이름과 함께 보고함", () => {
  for (const eol of ["\n", "\r\n"]) {
    const { p, ask } = viewing(["38-43", "45-55,76-96", "64-73", "57-62"], eol), first = ask(), said = wrong(first);
    assert.equal(first.rc, 1, first.out);
    assert.deepEqual(said.map((l) => /^- (items\[\d\]\.evidence\[0\]) [^ ]*: 시험 하나를 온전히 가리키지 않음/.exec(l)?.[1]), [0, 1, 2, 3].map((i) => `items[${i}].evidence[0]`));
    assert.ok(said[3].endsWith('지금 그 줄은 `합계는 </table> 뒤에 있고 취소를 뺀 값이다`(53-57) 의 일부, `모두 취소면 합계는 0원이다`(59-62). "4. 항목" 항목을 단언하는 시험의 줄 전체를 적음'), said[3]);
    assert.ok(said[0].endsWith(`${VIEW_FILE} 의 시험: ${VIEW.map(([from, to, name]) => `${from}-${to} \`${name}\``).join(", ")}`), "목록은 파일마다 한 번");
    const mended = ask(["27-32", "34-39,41-44,65-85", "53-57", "46-51"]);
    assert.equal(mended.rc, 0, mended.out);
    assert.equal(placeOf(mended, 4), `\`${VIEW_FILE}:46-51\`(시험 \`빈 결과는 표와 합계 없이 문구만 보인다\`)`);
    assert.equal(ask().rc, 1);
    const third = ask();
    assert.equal(third.rc, 0, third.out);
    assert.equal(placeOf(third, 4), `\`${VIEW_FILE}:57-62\`(시험 \`합계는 </table> 뒤에 있고 취소를 뺀 값이다\` 의 일부, \`모두 취소면 합계는 0원이다\`)`, "끝까지 고치지 않으면 보고가 그대로 밝힘");
    assert.equal(readFileSync(p.file.replace(".json", ".test-asks"), "utf8"), "2");
  }
});

test("시험의 안쪽만 가리킨 정직한 근거는 넓혀 적으면 풀리고, 시험 밖의 줄과 읽지 못하는 시험 파일은 막지 않음", () => {
  const { ask } = viewing(["28-30"]);
  assert.equal(ask().rc, 1);
  assert.equal(placeOf(ask(["27-32"]), 1), `\`${VIEW_FILE}:27-32\`(시험 \`표 헤더와 행을 보인다\`)`);
  const free = viewing(["27", "1-20", "27-62", "27-100"]).ask();
  assert.equal(free.rc, 0, free.out);
  assert.deepEqual([1, 2, 3, 4].map((n) => placeOf(free, n).replace(/^`[^`]*`/, "")), ["(시험 `표 헤더와 행을 보인다`)", "(시험 선언 밖의 줄)",
    "(시험 `표 헤더와 행을 보인다`, `검색 상자 속성을 가진다`, `initialQuery 로 거른 첫 화면을 보인다` 밖에 3개)", "(시험 `표 헤더와 행을 보인다`, `검색 상자 속성을 가진다`, `initialQuery 로 거른 첫 화면을 보인다` 밖에 6개)"]);
  const p = project({ seats: SEATS });
  put(join(p.repo, "tests/test_page.py"), "def test_a():\n    assert 1\n    assert 2\n");
  put(join(p.repo, "test/half.test.ts"), 'test("a", () => {\n  run(\n  b;\n');
  const other = p.fill((d) => { d.items[0].evidence = ["tests/test_page.py:2", "test/half.test.ts:2-3"]; });
  assert.equal(other.rc, 0, other.out);
  assert.ok(other.out.includes("| 1. 표 | 충족 | `tests/test_page.py:2`, `test/half.test.ts:2-3` |"), other.out);
});

test("홀리스틱 리뷰의 critic 이 따로 없으면 돌려보내고, ralph 를 부르지 않았으면 보고에 밝힘", () => {
  const one = SEATS.slice(0, 5).concat([["critic", 60, [70, "VERDICT: ITERATE"], [80, "VERDICT: APPROVE"]]]), why = /^- reviews: 구현을 승인한 critic 이 기록에 1명임\. [^\n]*4단계의 홀리스틱 리뷰는 따로 띄운 critic 이어야 함/;
  const p = project({ seats: one });
  assert.match(wrong(p.fill()).join("\n"), why);
  assert.match(p.halt("4단계: critic 이 오류로 끝남").out, /미완료: 4단계[^]*## 채우지 못한 것\n- 구현 검토: 1칸/);
  assert.match(wrong(project({ seats: one.concat([["critic", 81, [83, "VERDICT: ITERATE"]], ["architect", 84, [86, "VERDICT: APPROVE"]]]) }).fill()).join("\n"), why, "승인하지 않은 critic 과 다른 역할은 세지 않음");
  const q = project({ seats: SEATS }), main = join(dirname(q.repo), "claude/projects/p/session-1.jsonl"), told = /- 알림: 3단계의 `ralph` 를 부른 기록이 없음/;
  const calls = (s, skill) => put(main, jsonl([{ type: "user", timestamp: at(0), message: { content: "ralph 를 불러라" } }, { type: "assistant", timestamp: at(s), message: { content: [{ type: "tool_use", name: "Skill", input: { skill } }] } }]));
  assert.doesNotMatch(q.fill().out, told, "기록을 읽지 못하면 말하지 않음");
  for (const [s, skill, says] of [[35, "oh-my-claudecode:ralph", false], [35, "ralph", false], [35, "oh-my-claudecode:ralplan", true], [35, "banker:ralph-qa", true], [-90, "oh-my-claudecode:ralph", true]]) {
    calls(s, skill);
    const r = q.fill();
    assert.equal(r.rc, 0, r.out);
    assert.equal(told.test(r.out), says, `${s} ${skill}`);
  }
});

test("시험 수는 자료의 말이 아니라 센 기록에서 읽고, 없거나 낡았으면 까닭을 적음", () => {
  const p = project({ seats: SEATS }), line = () => { const r = p.fill((d) => Object.assign(d.tests, { before: "7", after: "9" })); assert.equal(r.rc, 0, r.out); return /^- 시험 수: (.*), 지금 `TEST_FLOOR/m.exec(r.out)[1]; };
  assert.equal(line(), "고치기 전 2개, 지금 8개(`npm test` 의 출력에서 읽음)");
  countsAre(p.plans, { at: started, why: "까닭" }, undefined);
  assert.equal(line(), "고치기 전 읽지 못함(까닭), 지금 읽지 못함(고친 뒤에 세지 않음)(`npm test` 의 출력에서 읽음)");
  countsAre(p.plans, { at: started, counts: [1, 1] }, { at: started + 1000, counts: [8] });
  p.touch("src/Page.ts", 50);
  assert.equal(line(), "고치기 전 2개(요약 2개의 합: 1, 1), 지금 읽지 못함(센 뒤에 바뀐 파일이 있음: src/Page.ts)(`npm test` 의 출력에서 읽음)");
  countsAre(p.plans, { at: started - 9e6, counts: [2] }, { at: started + 1e6, counts: [8] });
  assert.equal(line(), "읽지 못함(고치기 전에 세지 않음)", "앞 실행의 기록은 쓰지 않음");
});

test("앞 실행의 자료와 판정은 쓰지 않음", async () => {
  const p = project({ seats: SEATS.map(([role, start, ...finals]) => [role, start - 90000, ...finals.map(([s, t]) => [s - 90000, t])]) });
  const old = p.fill();
  assert.match(old.out, /- plan\.critic: 비어 있음/, "기준을 복사하기 전에 시작한 검토자의 판정은 이번 것이 아님");
  await new Promise((done) => { setTimeout(done, 50); });
  put(join(p.plans, "rules-for-review.md"), "기준\n");
  assert.match(p.run().out, /^앞 실행의 자료를 \.old\.json 으로 옮기고 틀을 썼음/);
  assert.equal(JSON.parse(readFileSync(p.file.replace(".json", ".old.json"), "utf8")).spec, "docs/note.md");
  assert.match(readFileSync(p.file, "utf8"), /<스펙 파일 경로\. /);
});

test("잘못 부르거나 읽을 수 없으면 글을 내지 않음", () => {
  const p = project();
  for (const args of [[join(p.repo, "front-qa-report.json")], [join(p.plans, "x.md")], [p.file, "더"]]) assert.equal(p.run(...args).rc, 2);
  assert.ok(!existsSync(p.file));
  put(p.file, "{ 틀림");
  const r = p.run();
  assert.equal(r.rc, 1);
  assert.match(r.out, /JSON 으로 읽지 못함/);
});

// 2026-12-28 의 검토 답 38개 가운데 12개가 "남길 것" 을 아래 꼴로 적어, 그 35건이 보고에 나오지 않았다
test("마지막 검토자의 남길 것은 목록으로 적어도 보고의 남은 것에 옮기고, 읽지 못하면 그 기록의 자리를 적음", () => {
  for (const [said, want] of [["## 남길 것\n\n- 대비 3.9:1", /^- 검토자가 지켜볼 것으로 남김\(critic \d+\(critic\)\): 대비 3\.9:1$/m], ["## 남길 것\n대비가 낮다.", /^- 검토자의 남길 것을 읽지 못함\(critic \d+\(critic\)\): .*agent-[^\n]*\.jsonl$/m]]) {
    const p = project({ seats: SEATS.slice(0, 5).concat([["critic", 60, [65, "VERDICT: APPROVE"]], ["critic", 66, [70, `${said}\n\nVERDICT: APPROVE`]]]) });
    p.prdIs([STORY]);
    assert.equal(p.signoff().rc, 0);
    const r = p.fill();
    assert.equal(r.rc, 0, r.out);
    assert.match(r.out.split("## 남은 것\n")[1], want);
  }
});

test("남길 것은 다음 줄의 목록, 제목, 줄 가운데에 적은 것도 읽고, 읽지 못하면 없음이라 하지 않음", () => {
  const END = "\n\nVERDICT: APPROVE\narchitectStatus: CLEAR", read = (text) => { const { items, lost } = laterOf(text + END); assert.deepEqual(watchOf(text + END), items); return lost ? "못 읽음" : items; };
  for (const [text, want] of [
    ["**남길 것:**\n- 모서리 1px\n- 대비 3.9:1\n  (버튼 글자)\n\n확인한 것:\n- 파일 셋", ["모서리 1px", "대비 3.9:1 (버튼 글자)"]],
    ["### 남길 것\n\n1. 모서리 1px\n\n2. 대비 3.9:1\n\n## 참고\n- 시험 41개", ["모서리 1px", "대비 3.9:1"]],
    ["## 남길 것 (그림에서 온 염려, 거절하지 않음)\n- 남길 것: 대비 3.9:1\n- 남길 것: 없음", ["대비 3.9:1"]],
    ["**명도비 염려 (거절 아님, 남길 것)**\n- 대비 3.9:1", ["대비 3.9:1"]],
    ["- 태그 14px 의 대비 3.3:1. 남길 것: 그림의 색이라 둠", ["태그 14px 의 대비 3.3:1. 남길 것: 그림의 색이라 둠"]],
    ["- 남길 것:\n  - 모서리 1px\n  - 대비 3.9:1\n- 시험 41개", ["모서리 1px", "대비 3.9:1"]],
    ["남길 것: 없는 파일의 처리", ["없는 파일의 처리"]],
    ["## 남길 것\n없음.", []], ["## 남길 것\n- 없음", []], ["남길 것:\n없습니다", []], ["## 남길 것 없음\n시험을 봤다", []], ["남길 것은 없습니다.", []], ["지시대로 '남길 것: <한 줄>' 로 적는다", []], ["모두 봤다", []],
    ["## 남길 것\n명도비가 낮다.\n\n- 시험 41개", "못 읽음"], ["- 남길 것:\n- 시험 41개", "못 읽음"], ["모두 '남길 것' 으로 적는다.", "못 읽음"],
  ]) assert.deepEqual(read(text), want, text);
  assert.deepEqual(watchLines({ label: "검토(critic)", watch: ["대비"], lost: null }), ["검토자가 지켜볼 것으로 남김(검토(critic)): 대비"]);
  assert.deepEqual(watchLines({ label: "검토(critic)", watch: [], lost: "/기록/agent-1.jsonl" }), ["검토자의 남길 것을 읽지 못함(검토(critic)): /기록/agent-1.jsonl"]);
});

test("판정 줄은 마지막 것이고, 인용한 줄과 까닭을 적은 줄은 아님", () => {
  assert.equal(verdictOf("VERDICT: ITERATE\n```\nVERDICT: APPROVE\n```\n**Verdict Justification:** APPROVE"), "VERDICT: ITERATE");
  assert.equal(verdictOf("**[OKAY]**\n\n까닭"), "**[OKAY]**");
  assert.equal(verdictOf("승인합니다"), null);
  assert.equal(verdictOf("`architectStatus: CLEAR | WATCH | BLOCK` 으로 끝내라"), null, "지시를 옮긴 줄은 판정이 아님");
  assert.equal(verdictOf("**architectStatus: WATCH**\n\n까닭"), "**architectStatus: WATCH**");
  assert.equal(verdictOf("architectStatus: CLEAR\nVERDICT: ITERATE"), "VERDICT: ITERATE");
  assert.equal(verdictOf("`architectStatus: APPROVE|BLOCK|ITERATE` 로 끝내라"), null, "그 세션이 시킨 말");
  assert.deepEqual(["APPROVE", "ITERATE", "REJECT"].map((s) => approved(verdictOf(`architectStatus: ${s}`))), [true, false, false]);
  for (const said of ["APPROVED\n\narchitectStatus: ITERATE", "판정: APPROVE\n\narchitectStatus: ITERATE"]) assert.equal(verdictOf(said), "architectStatus: ITERATE", "승인하지 않은 쪽을 읽음");
  assert.equal(verdictOf(WATCHED), "APPROVED");
  assert.equal(verdictOf("REJECTED\n\n까닭"), "REJECTED");
  assert.deepEqual(watchOf("**남길 것:** 명도비 3.3:1\n- 남길 것: 없음\n남길 것:\n남길 것이 있음\nVERDICT: APPROVE\narchitectStatus: CLEAR"), ["명도비 3.3:1"]);
  assert.equal(verdictOf("VERDICT: APPROVE\narchitectStatus: BLOCK"), "architectStatus: BLOCK", "막음이 이김");
  assert.deepEqual(["architectStatus: BLOCK", "VERDICT: BLOCK", "**BLOCK**", "architectStatus: WATCH", null].map(blocked), [true, true, true, false, false]);
  for (const [line, ok] of [["CRITIC VERDICT: APPROVE", true], ["**VERDICT: APPROVE (참고 2건)**", true], ["**[OKAY]**", true], ["ARCHITECT VERDICT: NOT APPROVE", false], ["VERDICT: REVISE (ITERATE)", false], [null, false], ["`architectStatus: CLEAR`", true], ["architectStatus: WATCH", false], ["architectStatus: BLOCK", false]]) assert.equal(approved(line), ok, String(line));
});

// 2026-12-28 Windows 의 실제 답: 승인과 게이트까지 끝내고 커밋하지 않은 채 "완료" 라고 했다.
const ME = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com", GIT_CONFIG_GLOBAL: join(base, "none"), GIT_CONFIG_NOSYSTEM: "1" };
const BASH = gitBash(), skip = BASH ? false : NO_GIT_BASH;
const commitLines = (r) => r.out.split("\n").filter((l) => /^git -C "/.test(l));
// 시작과 같은 초의 커밋은 시작 전의 것으로 읽힌다(baseOf). 시험은 둘을 1초 안에 끝내기도 하므로 커밋 시각을 시작 뒤로 정한다.
const follow = (r) => commitLines(r).map((l) => spawnSync(BASH, ["-c", l], { encoding: "utf8", env: { ...ME, GIT_COMMITTER_DATE: at(100) } }).status);
const uncommitted = (p) => gitIn(p.repo, "-c", "core.quotepath=false", "status", "--porcelain", "-uall", "--", ".", ":(exclude).omc", ":(exclude).omx").split("\n").filter(Boolean);

test("다 했는데 커밋하지 않았으면 이번 작업의 파일만 댄 명령을 내고, 그대로 하면 그 파일만 커밋됨", { skip }, () => {
  const p = project({ seats: SEATS, before: (repo) => {
    put(join(repo, "docs/memo.md"), "사용자의 메모\n");
    put(join(repo, "docs/note.md"), `${NOTE}\r\n사용자가 고침\r\n`);
    gitIn(repo, "add", "docs/note.md");
  } });
  put(join(p.repo, "src/routes/$id [a].tsx"), "x\n");
  p.touch("src/routes/$id [a].tsx", 45);
  put(join(p.repo, "coverage/index.html"), "게이트가 쓴 것\n");
  put(join(p.repo, "web/.omc/state/x.json"), "{}");
  put(join(p.repo, ".env"), "KEY=1\n");
  p.touch(".env", 45);
  rmSync(join(p.repo, "src/Gone.ts"));
  put(join(p.plans, "page-plan.md"), "새 파일 `src/New.ts`, src/routes/$id [a].tsx 를 만들고 .env 를 읽음\n");
  put(join(p.state, "ralph-state.json"), JSON.stringify({ active: true, started_at: new Date().toISOString() }));
  assert.match(p.fill((d) => { d.spec = ""; }).out, /^고칠 것 1개/, "다른 것을 다 고친 뒤에 커밋하게 함");
  const back = p.fill();
  assert.equal(back.rc, 1);
  assert.match(back.out, /^보낼 글을 내지 않음: 이번 작업의 변경 5개를 커밋하지 않음\n이 커맨드를 부른 것이 로컬 커밋의 승인임\. [^\n]*push 는 하지 않는다\.\n/);
  assert.doesNotMatch(back.out, /\[보낼 글\]|state_clear|샌드박스/, "ralph 를 끄기보다 먼저");
  const [add, commit] = commitLines(back), files = "'scripts/parity-gate.sh' 'src/Gone.ts' 'src/Page.ts' 'src/New.ts' 'src/routes/$id [a].tsx'";
  assert.ok(add.endsWith(` --literal-pathspecs add -- ${files}`), add);
  assert.ok(commit.endsWith(` commit -m 'docs/note.md 구현' -- ${files}`), commit);
  assert.ok(back.out.includes(`\n그다음 이것을 다시 실행한다: node "${SCRIPT}" "${p.file}"\n`));
  assert.match(back.out, /시작 전부터 있던 사용자의 변경이라 넣지 않음: `docs\/note\.md`, `docs\/memo\.md`\n/);
  assert.match(back.out, /가리지 못한 새 파일[^\n]*: `\.env`, `coverage\/index\.html`\n/);
  assert.deepEqual(follow(back), [0, 0]);
  assert.deepEqual(gitIn(p.repo, "-c", "core.quotepath=false", "show", "--name-only", "--no-renames", "--format=%s", "HEAD").split("\n").filter(Boolean), ["docs/note.md 구현", "scripts/parity-gate.sh", "src/Gone.ts", "src/New.ts", "src/Page.ts", "src/routes/$id [a].tsx"]);
  assert.deepEqual(uncommitted(p), ["M  docs/note.md", "?? .env", "?? coverage/index.html", "?? docs/memo.md", "?? web/.omc/state/x.json"], "사용자가 스테이징한 것은 그대로");
  assert.match(p.run().out, /state_clear/, "커밋한 뒤에는 승인을 다시 받지 않고 다음으로 감");
  rmSync(join(p.state, "ralph-state.json"));
  const done = p.run();
  assert.equal(done.rc, 0, done.out);
  assert.match(done.out, /\[보낼 글\]\n완료: [^\n]*\n\n- 알림: 이번 작업의 것인지 가리지 못한 새 파일 2개를 커밋하지 않음: `\.env`, `coverage\/index\.html`\n[^]*커밋하지 않은 변경 4개\(그중 2개는 시작 전부터 있던 것\)\n/);
});

test("커밋이 끝내 안 되면 두 번 돌려보낸 뒤 보고의 머리에 적음", { skip }, () => {
  const p = project({ seats: SEATS, before: () => {} });
  put(join(p.repo, ".git/hooks/pre-commit"), "#!/bin/sh\nexit 1\n");
  chmodSync(join(p.repo, ".git/hooks/pre-commit"), 0o755);
  put(join(p.plans, "page-plan.md"), "src/New.ts 를 만듦\n");
  for (let i = 0; i < 2; i += 1) {
    const r = p.fill();
    assert.equal(r.rc, 1, r.out);
    assert.match(r.out, /`--no-verify` 로 훅을 건너뛰지 않는다\n- 사용자가 이 작업을 커밋하지 말라고 직접 말했을 때만/);
    assert.deepEqual(follow(r), [0, 1]);
  }
  const last = p.fill((d) => { d.left = ["커밋 훅이 거부함"]; });
  assert.equal(last.rc, 0, last.out);
  assert.match(last.out, /\[보낼 글\]\n완료: [^\n]*\n\n- 알림: 이번 작업의 변경 3개를 커밋하지 않음: `scripts\/parity-gate\.sh`, `src\/New\.ts`, `src\/Page\.ts`\n[^]*## 남은 것\n- 커밋 훅이 거부함/);
  assert.equal(p.run().rc, 0, "다시 불러도 같은 글");
});

test("사용자의 앞선 변경과 섞인 파일은 커밋하게 하지 않고, 보고의 머리에 적음", { skip }, () => {
  const p = project({ seats: SEATS, before: (repo) => { put(join(repo, "src/Page.ts"), "사용자가 고치던 것\n"); } });
  put(join(p.plans, "page-plan.md"), "src/New.ts 를 만듦\n");
  const back = p.fill();
  assert.match(back.out, /한 파일에 섞여 넣지 않음\. 보고가 적음: `src\/Page\.ts`\n/);
  assert.ok(commitLines(back).every((l) => l.endsWith(" -- 'scripts/parity-gate.sh' 'src/New.ts'")), back.out);
  assert.deepEqual(follow(back), [0, 0]);
  const done = p.run();
  assert.equal(done.rc, 0, done.out);
  assert.match(done.out, /\n- 알림: 시작 전의 사용자 변경과 섞인 파일 1개를 커밋하지 않음: `src\/Page\.ts`\n/);
});

test("미완료 보고, 아직 사용자의 브랜치에 있는 실행, 끝나지 않은 Codex 의 ralph 에는 커밋을 시키지 않음", { skip }, () => {
  const p = project({ seats: SEATS, before: () => {} }), stopped = p.halt("3단계: 오류");
  assert.match(stopped.first.out, /^빠진 것이 없는데 멈춘 까닭이 적혀 있음\.[^]*stopped 를 빈 글 "" 로 바꾼다/);
  assert.equal(stopped.rc, 0, stopped.out);
  assert.match(stopped.out, /\[보낼 글\]\n미완료: 3단계: 오류\n\n- 스펙 /);
  const q = project({ seats: SEATS, before: () => {}, branch: false });
  gitIn(q.repo, "branch", "-M", "main");
  put(join(q.plans, "test-floor/branch.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(q.plans, "test-floor/branch.json"), "utf8")), branch: "main", shared: true, sent: 3 }));
  const kept = q.fill();
  assert.equal(kept.rc, 0, kept.out);
  assert.equal(kept.out.match(/커밋하지 않은 채로 있음|커밋하지 않음/g).length, 1, "같은 사실을 두 번 적지 않음");
  const seats = [["plan_architect_r1", 0, [15, "VERDICT: APPROVE"]], ["plan_critic_r1", 16, [20, "VERDICT: APPROVE"]], ["implementation_reviewer_1", 30, [40, "VERDICT: APPROVE"]]];
  const x = project({ codex: true, seats, before: () => {} });
  assert.deepEqual(wrong(x.fill()), ["- ralph: 비어 있음"]);
  const due = x.fill((d) => { d.ralph = "RALPH COMPLETE iter=1"; });
  assert.match(due.out, /^보낼 글을 내지 않음: 이번 작업의 변경 [^]*샌드박스 밖 실행 승인/);
  assert.deepEqual(follow(due), [0, 0]);
  assert.equal(x.run().rc, 0);
});

// 실제 세션(2026-12-29, Rocky8, Codex)의 좌석과 초. 1회차에 Critic 을 부르지 않은 것을 커밋(749초) 뒤에 알고, 옛 계획을 다시 써서 Critic 둘을 더 띄웠다.
const PLANNED = [["plan_architect_r1", 65, [87, "VERDICT: ITERATE"]], ["plan_architect_r2", 116, [138, "VERDICT: APPROVE"]], ["plan_critic_r2", 150, [170, "VERDICT: APPROVE"]]];
const BUILT = [["implementation_reviewer_r1", 498, [557, "VERDICT: REJECT"]], ["implementation_reviewer_r2", 691, [722, "VERDICT: APPROVE"]]];
const REFILL = [["plan_critic_r1", 899, [927, "VERDICT: ITERATE"]], ["plan_critic_r02", 952, [967, "VERDICT: APPROVE"]]];
const planSays = (r) => /## 계획 검토([^]*?)\n- 계획 파일/.exec(r.out)?.[1];
function codexRun(seats, edited = 300) {
  const p = project({ codex: true, seats });
  put(join(p.plans, "page-plan.md"), "src/Page.ts 를 고침\n");
  p.touch("src/Page.ts", edited);
  return { ...p, report: (change) => p.fill((d) => { d.ralph = "RALPH COMPLETE iter=2"; change?.(d); }) };
}

test("구현 뒤에 띄운 계획 검토자는 회차와 마지막 판정에 넣지 않고 따로 적음", () => {
  const before = codexRun(PLANNED.concat(BUILT)).report();
  assert.equal(before.rc, 0, before.out);
  assert.equal(planSays(before), "(실제로 돌린 회차 2. 1회차는 Architect 만, Critic 판정 없음)\n- Architect 의 마지막 판정 줄: `VERDICT: APPROVE`\n- Critic 의 마지막 판정 줄: `VERDICT: APPROVE`");
  assert.match(before.out, /- 계획 검토의 Architect 와 Critic 은 계획만 봄\. 구현을 본 검토자는 아래가 전부임\n/);
  assert.match(before.out, /이 글이 기록대로다\. 계획 검토의 기록을 채우려고 검토자를 띄우거나 지난 계획을 다시 쓰지 않는다\.\n마지막 답의 첫 줄은/);
  for (const more of [REFILL.slice(0, 1), REFILL]) { // 하나만 채웠을 때는 그 ITERATE 가 마지막 판정이 되어 하나를 더 부르게 했다
    const r = codexRun(PLANNED.concat(BUILT, more)).report();
    assert.equal(r.rc, 0, r.out);
    const late = more.map(([name, , [, line]]) => `- 구현 뒤에 받은 계획 검토: ${name}, 판정 줄 \`${line}\`\n`).join("");
    assert.equal(planSays(r), `${planSays(before)}\n${late}- 위의 따로 적은 검토는 회차 수와 마지막 판정에 넣지 않음(구현이 시작된 때로 본 것: src/Page.ts 수정)`);
    assert.doesNotMatch(r.out, /계획만 봄/);
    assert.deepEqual(reviewed(r), ["- implementation_reviewer_r1 의 판정 줄: `VERDICT: REJECT`", "- implementation_reviewer_r2 의 판정 줄: `VERDICT: APPROVE`", "- ralph 의 끝 줄: `RALPH COMPLETE iter=2`"]);
  }
});

test("구현이 시작된 때는 커밋, 계획이 적은 파일의 수정, 구현 검토자의 답 가운데 가장 이른 것", () => {
  const began = (p) => /구현이 시작된 때로 본 것: ([^)\n]*)\)/.exec(p.report().out)?.[1];
  assert.equal(began(codexRun(PLANNED.concat(BUILT, REFILL), 600)), "구현 검토자 implementation_reviewer_r1 을 띄움");
  const p = codexRun(PLANNED.concat(BUILT, REFILL), 800);
  gitIn(p.repo, "add", "src/Page.ts");
  assert.equal(spawnSync("git", ["-C", p.repo, "commit", "-q", "--no-verify", "-m", "화면"], { env: { ...ME, GIT_COMMITTER_DATE: at(400) } }).status, 0);
  assert.match(began(p), /^커밋 [0-9a-f]{7,}$/);
  const other = codexRun(PLANNED.concat(BUILT), 300);
  other.touch("scripts/parity-gate.sh", 100);
  assert.equal(other.report().rc, 0, "계획에 없는 파일의 변경은 구현으로 치지 않음");
});

test("구현 중에 계획을 고쳐 다시 판정받은 것은 막지 않고, 구현 전 합의가 없던 것은 나중의 승인으로 채우지 못함", () => {
  const again = [["plan_architect_r3", 310, [320, "VERDICT: APPROVE"]], ["plan_critic_r3", 330, [340, "VERDICT: ITERATE"]]];
  const r = codexRun(PLANNED.concat(again, BUILT)).report();
  assert.equal(r.rc, 0, r.out);
  assert.match(planSays(r), /구현 뒤에 받은 계획 검토: plan_critic_r3, 판정 줄 `VERDICT: ITERATE`/);
  const never = codexRun(PLANNED.slice(0, 2).concat(BUILT, [["plan_critic_r2", 899, [927, "VERDICT: APPROVE"]]])), held = never.report();
  assert.equal(wrong(held).length, 1);
  assert.match(wrong(held)[0], /^- 계획을 본 Critic 의 판정이 없음 \(구현이 시작된 때로 본 것: src\/Page\.ts 수정\)\. 구현이 이미 시작돼, 지금 검토자를 더 띄우거나 계획을 다시 써도 구현 전의 합의가 되지 않음/);
  assert.doesNotMatch(held.out, /2단계로 돌아가/);
  assert.match(held.out, /\n다음 할 일: [^\n]*계획 검토의 기록을 채우려고 검토자를 띄우거나 지난 계획을 다시 쓰지 않는다\.\n/);
  assert.equal(never.report((d) => { d.plan = { agreed: "이대로 두세요" }; }).rc, 0);
  never.report((d) => { d.stopped = "2단계: 합의한 계획 없이 구현함"; });
  assert.match(never.run().out, /\[보낼 글\]\n미완료: [^]*## 채우지 못한 것\n- 계획을 본 Critic 의 판정이 없음 \([^)\n]*\)\n/);
});

test("Claude Code: 구현 뒤의 계획 검토는 좌석의 설명으로 알아보고, 구현을 승인한 critic 으로 세지 않음", () => {
  const plan = [["architect", 0, [5, "VERDICT: APPROVE"], "Architect review of plan"], ["critic", 6, [9, "VERDICT: APPROVE"], "Critic review of plan"]];
  const stage = ["critic", 60, [70, "VERDICT: APPROVE"], "Critic review: stage US-001 against the plan"], whole = ["critic", 90, [95, "VERDICT: APPROVE"], "Critic holistic review"];
  const late = [["architect", 100, [105, "VERDICT: APPROVE"], "Architect re-review of plan v2"], ["critic", 106, [110, "VERDICT: ITERATE"], "Critic re-review of plan v2"]];
  for (const executor of [[], [["executor", 40, [50, "끝"], "executor"]]]) {
    const run = (...seats) => {
      const p = project({ seats: [] });
      seats.forEach(([role, start, final, description], i) => claudeSeat(dirname(p.repo), "session-1", i, role, start, [final], description));
      put(join(p.plans, "page-plan.md"), "src/Page.ts 를 고침\n");
      return p.fill();
    };
    const r = run(...plan, ...executor, stage, whole, ...late);
    assert.equal(r.rc, 0, r.out);
    assert.match(planSays(r), /^\(실제로 돌린 회차 1\)\n[^]*Critic 의 마지막 판정 줄: `VERDICT: APPROVE`\n- 구현 뒤에 받은 계획 검토: Architect re-review of plan v2\(architect\), 판정 줄 `VERDICT: APPROVE`\n- 구현 뒤에 받은 계획 검토: Critic re-review of plan v2\(critic\), 판정 줄 `VERDICT: ITERATE`\n/);
    assert.deepEqual(reviewed(r), ["- Critic review: stage US-001 against the plan(critic) 의 판정 줄: `VERDICT: APPROVE`", "- Critic holistic review(critic) 의 판정 줄: `VERDICT: APPROVE`"]);
    const one = run(...plan, ...executor, stage, ["critic", 106, [110, "VERDICT: APPROVE"], "Critic re-review of plan v2"]);
    assert.match(wrong(one)[0], /구현을 승인한 critic 이 기록에 1명임/);
  }
});

test("구현 앞의 확인: 합의면 3단계로 보내고, Critic 이 빠졌으면 그때 부를 호출을 냄", () => {
  const fresh = (seats, planAt = 1) => { const p = project({ codex: true, seats }); p.touch(".omx/plans/page-plan.md", planAt); return p.gate(); };
  const alone = fresh(PLANNED.slice(0, 1));
  assert.equal(alone.rc, 1);
  assert.match(alone.out, /^아직 합의가 아님: 계획을 본 Critic 의 판정이 없음\n기록에서 본 검토자:\n- plan_architect_r1: VERDICT: ITERATE\n다음 할 일: 코드를 고치지 않는다\. 1회차의 Critic 을 부르지 않았음\. 계획을 고치기 전에 지금 부른다\.\n- spawn_agent \{"task_name": "plan_critic_r1", "fork_turns": "none"/);
  assert.doesNotMatch(alone.out, /"plan_architect/);
  const revised = fresh(PLANNED.slice(0, 1), 100); // Architect 가 본 뒤에 계획을 고쳤으면 그 회차의 Critic 은 다른 계획을 봄
  assert.match(revised.out, /"plan_architect_r2"[^]*그 답을 받은 뒤: [^\n]*"plan_critic_r2"/);
  assert.doesNotMatch(revised.out, /plan_critic_r1/);
  const agreed = fresh(PLANNED);
  assert.equal(agreed.rc, 0, agreed.out);
  assert.match(agreed.out, /^계획 합의 확인: 실제로 돌린 회차 2\. 1회차는 Architect 만, Critic 판정 없음\n다음 할 일: 3단계로 간다\. 빠진 판정은 보고가 그대로 적는다\./);
  assert.match(fresh([]).out, /기록에서 찾지 못함[^]*"plan_architect_r1"[^]*"plan_critic_r1"/);
  const mute = fresh([...PLANNED.slice(0, 2), ["plan_critic_r2", 150, [170, "막을 것이 없습니다."]]]); // 판정 줄 없이 끝난 검토자도 보이고, 그 이름을 다시 쓰게 하지 않음
  assert.match(mute.out, /- plan_critic_r2: 판정 줄 없음\n[^]*"plan_architect_r3"[^]*"plan_critic_r3"/);
  const five = fresh([1, 2, 3, 4, 5].flatMap((n) => [[`plan_architect_r${n}`, n * 20, [n * 20 + 5, "VERDICT: APPROVE"]], [`plan_critic_r${n}`, n * 20 + 6, [n * 20 + 9, "VERDICT: ITERATE"]]]));
  assert.match(five.out, /5회를 다 씀\./);
  assert.doesNotMatch(five.out, /spawn_agent/);
});

test("구현 앞의 확인은 Claude Code 의 호출도 내고, 구현이 시작된 뒤에는 채우라고 하지 않음", () => {
  const ok = project({ seats: SEATS.slice(0, 4) }).gate();
  assert.equal(ok.rc, 0, ok.out);
  const half = project({ seats: SEATS.slice(0, 2) }).gate();
  assert.equal(half.rc, 1);
  assert.match(half.out, /oh-my-claudecode:architect[^\n]*rules-for-review\.md[^]*그 답을 받은 뒤: Agent\(subagent_type="oh-my-claudecode:critic"/);
  const p = codexRun(PLANNED.slice(0, 2).concat(BUILT)), late = p.gate();
  assert.equal(late.rc, 1);
  assert.match(late.out, /^계획을 본 Critic 의 판정이 없음 [^\n]*구현 전의 합의가 되지 않음/);
  assert.doesNotMatch(late.out, /spawn_agent/);
  const bad = spawnSync(process.execPath, [ROUNDS, p.repo], { encoding: "utf8" });
  assert.equal(bad.status, 2);
});

// 실제 세션(2026-12-30, macOS, Claude Code). 1회차만 설명에 plan 이 있고, 2, 3회차의 Architect 는 architectStatus: OK 로 답했다.
// 3회차에 합의했는데 1회차의 ITERATE 를 마지막 판정으로 읽어, 코드를 하나도 쓰지 못하고 끝났다.
const ORDERS = [["architect", 0, [75, "architectStatus: BLOCK"], "Architect review of ralplan orders plan"], ["critic", 2, [74, "VERDICT: ITERATE"], "Critic review of ralplan orders plan"],
  ["architect", 100, [137, "architectStatus: OK"], "Architect round 2 review"], ["critic", 103, [163, "VERDICT: ITERATE"], "Critic round 2 review"],
  ["architect", 172, [214, "architectStatus: OK"], "Architect round 3 review"], ["critic", 175, [224, "**VERDICT: APPROVE**"], "Critic round 3 review"]];
const CRITICS = [["critic", 400, [410, "VERDICT: ITERATE"], "Critic round 2 review"], ["critic", 420, [430, "VERDICT: APPROVE"], "Critic round 3 review"], ["critic", 440, [450, "VERDICT: APPROVE"], "Critic round 4 review"]];
const passedAt = (p, s) => put(join(p.plans, "test-floor/plan-check.json"), JSON.stringify({ startedAt: started, passedAt: started + s * 1000 }));
function claudeRun(seats, edited = 300) {
  const p = project({ seats: [] });
  let next = 0;
  const seat = ([role, start, final, description]) => claudeSeat(dirname(p.repo), "session-1", next++, role, start, [final], description);
  seats.forEach(seat);
  put(join(p.plans, "page-plan.md"), "src/Page.ts 를 고침\n");
  for (const f of ["src/Page.ts", "src/New.ts", "reference/old.mjs", "scripts/parity-gate.sh"]) p.touch(f, edited);
  return { ...p, seat };
}
const unbuilt = (p) => { gitIn(p.repo, "checkout", "-q", "--", "."); return p; };

test("구현 앞에서는 설명이 무엇이든 Architect 와 Critic 의 답을 모두 계획의 검토로 셈", () => {
  for (const name of [(d) => d, (d, i) => `검토 ${i}`, (d, i) => `Stage and parity review ${i}`]) {
    const r = unbuilt(claudeRun(ORDERS.map(([role, start, final, d], i) => [role, start, final, name(d, i)]))).gate();
    assert.deepEqual([r.rc, r.out.split("\n")[0]], [0, "계획 합의 확인: 실제로 돌린 회차 3"], r.out);
  }
  const alone = unbuilt(claudeRun([...ORDERS.slice(0, 5), ["critic", 175, [224, "VERDICT: ITERATE"], "Critic round 3 review"], ["critic", 250, [280, "VERDICT: APPROVE"], "Critic recheck"]])).gate();
  assert.equal(alone.rc, 0, alone.out);
  const not = unbuilt(claudeRun(ORDERS.slice(0, 4))).gate();
  assert.equal(not.rc, 1);
  assert.match(not.out, /마지막 판정이 승인이 아님\("VERDICT: ITERATE"\)\n기록에서 본 검토자:\n- Critic review of ralplan orders plan\(critic\): VERDICT: ITERATE\n[^]*description="Architect review of plan round 3"[^]*description="Critic review of plan round 3"/);
});

// 같은 커밋의 두 세션. ORDERS(macOS)는 막혔고 PASSED(Rocky 8)는 지나갔다. 설명은 낱말의 차례만 달랐고, 가른 것은 Architect 의 판정 줄이었다.
const PASSED = [["architect", 0, [63, "architectStatus: CLEAR"], "Architect review of orders plan"], ["critic", 2, [115, "VERDICT: ITERATE"], "Critic review of orders plan"],
  ["architect", 163, [204, "architectStatus: BLOCK"], "Architect review round 2"], ["critic", 166, [230, "VERDICT: ITERATE"], "Critic review round 2"],
  ["architect", 249, [279, "architectStatus: CLEAR"], "Architect review round 3"], ["critic", 252, [301, "VERDICT: APPROVE"], "Critic review round 3"]];
const swapped = (d) => (/ round \d review$/.test(d) ? d.replace(/(round \d) review$/, "review $1") : d.replace(/review (round \d)$/, "$1 review"));
test("두 세션의 기록은 설명의 낱말 차례를 서로 바꿔도 3회차의 합의로 읽음", () => {
  for (const seats of [ORDERS, PASSED]) for (const name of [(d) => d, swapped]) {
    const p = claudeRun([...seats.map(([role, start, final, d]) => [role, start, final, name(d)]), ["critic", 427, [474, "VERDICT: APPROVE"], "Critic stage verdict on implementation"], ["critic", 505, [636, "VERDICT: APPROVE"], "Holistic critic review of spec and parity"]], 400), r = p.fill();
    assert.equal(r.rc, 0, r.out);
    assert.match(planSays(r), /^\(실제로 돌린 회차 3\)\n/);
    assert.deepEqual(reviewed(r), ["- Critic stage verdict on implementation(critic) 의 판정 줄: `VERDICT: APPROVE`", "- Holistic critic review of spec and parity(critic) 의 판정 줄: `VERDICT: APPROVE`"]);
    const before = unbuilt(claudeRun(seats.map(([role, start, final, d]) => [role, start, final, name(d)]))).gate();
    assert.deepEqual([before.rc, before.out.split("\n")[0]], [0, "계획 합의 확인: 실제로 돌린 회차 3"], before.out);
  }
});

test("구현 뒤에는 plan 이라 하지 않은 Critic 을 구현 검토로 두고, 이름 없는 계획 회차도 그대로 셈", () => {
  for (const more of [[], [["executor", 290, [295, "끝"], "Implement orders page"]]]) for (const gate of [false, true]) {
    const p = claudeRun([...ORDERS, ...more, ...CRITICS]);
    if (gate) passedAt(p, 230);
    const r = p.fill();
    assert.equal(r.rc, 0, r.out);
    assert.match(planSays(r), /^\(실제로 돌린 회차 3\)\n- Architect 의 마지막 판정 줄: `architectStatus: OK`\n- Critic 의 마지막 판정 줄: `\*\*VERDICT: APPROVE\*\*`$/);
    assert.deepEqual(reviewed(r), ["- Critic round 2 review(critic) 의 판정 줄: `VERDICT: ITERATE`", "- Critic round 3 review(critic) 의 판정 줄: `VERDICT: APPROVE`", "- Critic round 4 review(critic) 의 판정 줄: `VERDICT: APPROVE`"]);
  }
  const fixed = claudeRun([...ORDERS, ...CRITICS], 415); // 첫 구현 검토 뒤에 파일을 모두 다시 고쳐 첫 수정의 때를 알 수 없음
  passedAt(fixed, 230);
  assert.equal(reviewed(fixed.fill())?.length, 3, "확인을 지난 뒤의 Critic 은 구현을 본 것");
});

test("계획이 적은 파일이 합의 전에 바뀐 것만으로는 막지 않고 보고에 적음", () => {
  const p = claudeRun([...ORDERS, ...CRITICS], 50), pass = p.gate();
  assert.equal(pass.rc, 0, pass.out);
  passedAt(p, 230);
  put(join(p.plans, "test-floor/plan-check.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(p.plans, "test-floor/plan-check.json"), "utf8")), draft: "src/Page.ts 수정" }));
  const r = p.fill();
  assert.equal(r.rc, 0, r.out);
  assert.match(planSays(r), /^\(실제로 돌린 회차 3\)[^]*\n- 알림: 계획에 합의하기 전에 계획이 적은 파일이 이미 바뀌어 있었음\(src\/Page\.ts 수정\)$/);
  assert.doesNotMatch(r.out, /계획만 봄/);
});

test("새로 받은 승인을 기록에서 읽지 못하면 두 번째에는 본 것을 모두 보이고 보내며, 막는 판정은 그렇게 넘기지 않음", () => {
  const unreadable = (start, n) => ["architect", start, [start + 5, "막을 것이 없습니다."], `Architect round ${n} review`], yes = (start, n) => ["critic", start, [start + 5, "VERDICT: APPROVE"], `Critic round ${n} review`];
  const p = unbuilt(claudeRun([...ORDERS.slice(0, 2), unreadable(100, 2), yes(110, 2)]));
  const first = p.gate();
  assert.equal(first.rc, 1);
  assert.match(first.out, /^아직 합의가 아님: 마지막 Architect\(Architect round 2 review\(architect\)\)의 답에서 판정 줄을 읽지 못함\. 그 앞의 판정은 막음임/);
  assert.doesNotMatch(first.out, /--unread/);
  assert.equal(p.gate("--unread", "architectStatus: CLEAR", "VERDICT: APPROVE").rc, 0, "한 번 돌려보낸 뒤에는 세션이 판정 줄을 댈 수 있음");
  const q = unbuilt(claudeRun([...ORDERS.slice(0, 2), unreadable(100, 2), yes(110, 2)]));
  assert.equal(q.gate("--unread", "architectStatus: CLEAR", "VERDICT: APPROVE").rc, 1, "처음부터 건너뛰지는 못함");
  q.seat(unreadable(200, 3));
  q.seat(yes(210, 3));
  const second = q.gate();
  assert.equal(second.rc, 0, second.out);
  assert.match(second.out, /^합의를 기록에서 읽지 못함: [^\n]*\n새로 부른 검토자가 승인했는데도[^\n]*Critic round 3 review\(critic\): VERDICT: APPROVE\n다음 할 일: 3단계로 간다\. 사용자에게 묻거나 여기서 끝내지 않는다/);
  assert.equal(q.gate().rc, 0, "다시 불러도 막지 않음");
  const never = unbuilt(claudeRun(ORDERS.slice(0, 4)));
  never.gate();
  never.seat(["critic", 250, [255, "VERDICT: REJECT"], "Critic round 3 review"]);
  const refused = never.gate();
  assert.match(refused.out, /승인이 아님\("VERDICT: REJECT"\)/);
  assert.doesNotMatch(refused.out, /--unread/);
  assert.equal(never.gate("--unread", "architectStatus: OK", "VERDICT: APPROVE").rc, 1, "기록에 막는 판정이 있으면 세션의 말로 넘기지 못함");
  never.seat(["critic", 270, [275, "더 막을 것이 없어 이대로 좋습니다."], "Critic round 4 review"]);
  assert.match(never.gate().out, /Critic round 4 review\(critic\): 판정 줄 없음[^]*--unread '<Architect 의 판정 줄>' '<Critic 의 판정 줄>'/);
  for (const bad of [["architectStatus: BLOCK", "VERDICT: APPROVE"], ["architectStatus: OK", "VERDICT: ITERATE"]]) assert.equal(never.gate("--unread", ...bad).rc, 1);
  assert.equal(never.gate("--unread", "x").rc, 2);
});

test("기록에서 읽지 못하고 넘어간 합의는 완료 보고를 막지 않고 그 사실을 적음(두 런타임)", () => {
  const unread = "계획을 본 Critic 의 판정이 없음. 세션이 적은 판정 줄(기록에서 확인하지 못함): Architect \"VERDICT: APPROVE\", Critic \"VERDICT: APPROVE\"";
  const c = claudeRun([...ORDERS.slice(0, 4), ...CRITICS]), x = codexRun([...PLANNED.slice(0, 2), ...BUILT]);
  for (const [p, report] of [[c, () => c.fill()], [x, () => x.report()]]) {
    assert.equal(report().rc, 1, "확인한 기록이 없으면 막음");
    put(join(p.plans, "test-floor/plan-check.json"), JSON.stringify({ startedAt: started, passedAt: started + 230000, unread }));
    const r = report();
    assert.equal(r.rc, 0, r.out);
    assert.ok(planSays(r).endsWith(`\n- 알림: 계획의 합의를 기록에서 확인하지 못하고 구현함: ${unread}`), r.out);
  }
});

test("Codex: 확인을 지난 뒤에 파일을 모두 다시 고쳐도 이름으로 계획과 구현을 가름", () => {
  const p = codexRun([...PLANNED, ["round_2_check", 498, [557, "VERDICT: REJECT"]], ["round_3_check", 691, [722, "VERDICT: APPROVE"]]], 650), ok = unbuilt(codexRun(PLANNED)).gate();
  assert.equal(ok.rc, 0, ok.out);
  passedAt(p, 200);
  const r = p.report();
  assert.equal(r.rc, 0, r.out);
  assert.deepEqual(reviewed(r).slice(0, 2), ["- round_2_check 의 판정 줄: `VERDICT: REJECT`", "- round_3_check 의 판정 줄: `VERDICT: APPROVE`"]);
});
