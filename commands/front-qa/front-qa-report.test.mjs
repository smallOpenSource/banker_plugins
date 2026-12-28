// Tests for front-qa-report.mjs and review-records.mjs: the form, what a report is refused for, the verdicts read from
// each runtime's records, and the finished text. Run: node --test commands/front-qa/front-qa-report.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { COMPARED } from "./front-qa-report.mjs";
import { approved, verdictOf } from "./review-records.mjs";

const SCRIPT = fileURLToPath(new URL("./front-qa-report.mjs", import.meta.url));
const base = mkdtempSync(join(tmpdir(), "front-qa-report-"));
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
const put = (file, text) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join("\n");
const LAST = /다음 할 일: 사용자는 이 출력을 보지 못한다\. \[보낼 글\] 과 \[보낼 글 끝\] 사이를 첫 줄부터 끝 줄까지 글자 그대로 마지막 답으로 보낸다\.[^\n]*\n$/;
const NOW = Date.now() + 60000;
const at = (s) => new Date(NOW + s * 1000).toISOString();

let count = 0;
/** 화면 하나가 든 저장소. 검토자는 [역할, 시작 초, [끝 초, 답]...] 이고, 런타임이 남기는 꼴로 기록한다. */
function project({ codex = false, seats = [], session = "session-1" } = {}) {
  const home = join(base, `p${count++}`), repo = join(home, "저장소"), plans = join(repo, codex ? ".omx" : ".omc", "plans");
  put(join(repo, "src/Page.ts"), "import x;\n\nconst sum = 1;\nconst rows = sort();\nonChange();\n");
  put(join(repo, "reference/old.mjs"), "const a = 1;\nrows.sort(newest);\n");
  put(join(repo, "scripts/parity-gate.sh"), "TEST_FLOOR=8\n");
  put(join(plans, "rules-for-review.md"), "기준\n");
  put(join(plans, "page-plan.md"), "계획\n");
  seats.forEach(([role, start, ...finals], i) => (codex ? codexSeat : claudeSeat)(home, session, i, role, start, finals));
  const env = { ...process.env, CLAUDE_CONFIG_DIR: join(home, "claude"), CODEX_HOME: join(home, "codex"), CLAUDE_CODE_SESSION_ID: session, CODEX_THREAD_ID: session };
  const file = join(plans, "front-qa-report.json");
  const run = (...args) => { const r = spawnSync(process.execPath, [SCRIPT, ...(args.length ? args : [file])], { encoding: "utf8", env, cwd: base }); return { rc: r.status, out: r.stdout, err: r.stderr }; };
  return { repo, plans, file, run, fill: (change) => { const d = filled(); change?.(d); put(file, JSON.stringify(d)); return run(); } };
}
function claudeSeat(home, session, i, role, start, finals) {
  const file = join(home, "claude/projects/p", session, "subagents", `agent-a${i}.jsonl`);
  const say = (id, s, content) => ({ type: "assistant", timestamp: at(s), message: { id, content } });
  put(file, jsonl([{ type: "user", timestamp: at(start), message: { content: "검토하라. VERDICT: APPROVE" } }, say("t", start, [{ type: "text", text: "VERDICT: REJECT" }, { type: "tool_use" }]), ...finals.map(([s, text], n) => say(`m${n}`, s, [{ type: "text", text }]))]));
  put(file.replace(".jsonl", ".meta.json"), JSON.stringify({ agentType: `oh-my-claudecode:${role}`, description: `${role} ${i}` }));
}
function codexSeat(home, session, i, name, start, finals) {
  const head = { type: "session_meta", timestamp: at(start), payload: { parent_thread_id: session, agent_path: `/root/${name}`, source: { subagent: { thread_spawn: { agent_role: null } } } } };
  put(join(home, "codex/sessions/2026/12/28", `rollout-${i}.jsonl`), jsonl([head, ...finals.map(([s, text]) => ({ type: "event_msg", timestamp: at(s), payload: { type: "task_complete", last_agent_message: text } }))]));
}
const filled = () => ({
  spec: "docs/note.md",
  items: [{ item: "1. 표", status: "충족", evidence: ["src/Page.ts:3-4"] }, { item: "2. 검색", status: "충족", evidence: ["src/Page.ts:5"] }],
  reference: COMPARED.map((what, i) => (i ? { what, reference: "같은 글", before: "같음", spec: "없음", evidence: ["reference/old.mjs:1"] }
    : { what, reference: "최신이 위", before: "받은 차례", spec: "없음", now: "정렬을 더함", evidence: ["reference/old.mjs:2", "src/Page.ts:4"] })),
  dependencies: [], unverified: [], tests: { before: "2", after: 8, gates: [{ command: "npm test", result: "pass 8" }] }, left: [],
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
  for (const field of ["spec", "items[0].item", "reference[0](목록의 차례).before", "dependencies[0].name", "unverified[0].what", "tests.before", "left[0]"]) assert.ok(again.out.includes(`- ${field}: 비어 있음`), field);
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
  for (const line of ["| 1. 표 | 충족 | `src/Page.ts:3-4` |", "| 2. 검색 | 충족(일부 자동 확인 못 함) | `src/Page.ts:5` |",
    "## 계획 검토(실제로 돌린 회차 2)\n- Architect 의 마지막 판정 줄: `ARCHITECT VERDICT: APPROVE (참고 1건)`\n- Critic 의 마지막 판정 줄: `CRITIC VERDICT: APPROVE`\n- 계획 파일: `.omc/plans/page-plan.md`",
    "## 스펙에 없지만 레퍼런스와 달랐던 점\n- 목록의 차례: 고치기 전 받은 차례, 레퍼런스 최신이 위. 스펙에 없어 레퍼런스를 기준으로 봄. 정렬을 더함 (`reference/old.mjs:2`, `src/Page.ts:4`)\n- 견줬고 스펙에 없는 차이가 없던 것: ",
    "## 더한 의존성\n- a@1: a|b", "- 타이핑: DOM 이 없음. 대신 본 근거 `src/Page.ts:5`. 확인할 방법: 입력해 봄",
    "- 시험 수: 2개에서 8개, 지금 `TEST_FLOOR=8`\n- `npm test`: pass 8\n- 구현 검토 critic 5: `VERDICT: ITERATE`\n- 구현 검토 critic 5: `VERDICT: APPROVE`\n- 구현 검토 critic 6: `VERDICT: APPROVE`", "## 남은 것\n- 없음"]) assert.ok(sent.includes(line), line);
  assert.ok(r.out.indexOf("- src/Page.ts:5 | onChange();") < r.out.indexOf("[보낼 글]\n"), "근거의 줄은 보낼 글 밖에 보임");
});

test("근거는 파일:줄 이고 그 파일과 줄이 있어야 함", () => {
  const p = project({ seats: SEATS });
  for (const [bad, why] of [[":24", "꼴이 아님"], ["src/Page.ts", "꼴이 아님"], ["Page.ts:3", "없는 파일"], ["src/Page.ts:6", "없는 줄. 그 파일은 5줄"], ["src/Page.ts:4-3", "없는 줄"], ["src/Page.ts:0", "없는 줄"], ["src/Page.ts:2", "빈 줄"], ["src:1", "파일이 아님"]]) {
    const r = p.fill((d) => { d.items[1].evidence = ["src/Page.ts:5", bad]; });
    assert.equal(r.rc, 1, bad);
    assert.deepEqual(wrong(r).map((l) => l.startsWith(`- items[1].evidence[1] ${bad}: `) && l.includes(why)), [true], r.out);
    assert.doesNotMatch(r.out, /\[보낼 글\]\n/);
  }
  assert.match(p.fill((d) => { d.items[1].evidence = []; }).out, /- items\[1\]\.evidence: 근거가 없음/);
  const whole = p.fill((d) => { d.items[1].evidence = [`\`${join(p.repo, "src", "Page.ts")}:5\``]; });
  assert.ok(whole.out.includes("| 2. 검색 | 충족 | `src/Page.ts:5` |"), "절대 경로는 저장소부터의 경로로 적음");
});

test("견줄 항목은 하나도 뺄 수 없고, 다르지 않은 것과 스펙이 정한 것은 차이로 적지 않음", () => {
  const p = project({ seats: SEATS });
  assert.deepEqual(wrong(p.fill((d) => { d.reference.shift(); })), ['- reference: "목록의 차례" 줄이 빠짐']);
  assert.deepEqual(wrong(p.fill((d) => { d.reference = []; })).length, COMPARED.length);
  assert.deepEqual(wrong(p.fill((d) => { d.reference[0].now = "<맞춘 방법>"; })), ["- reference[0](목록의 차례).now: 비어 있음"]);
  assert.deepEqual(wrong(p.fill((d) => { d.reference[1] = { what: COMPARED[1], reference: "해당 없음" }; })), [`- reference[1](${COMPARED[1]}).now: 비어 있음`]);
  const none = p.fill((d) => { d.reference[0].spec = "1번 항목"; d.reference[1] = { what: COMPARED[1], reference: "해당 없음", now: "목록이 없음" }; });
  assert.equal(none.rc, 0, none.out);
  assert.ok(none.out.includes(`달랐던 점\n- 없음\n- 견줬고 스펙에 없는 차이가 없던 것: 목록의 차례, ${COMPARED.slice(2).join(", ")}\n- 이 화면에 해당하지 않는 것: ${COMPARED[1]}(목록이 없음)`), none.out);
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
  assert.match(open.fill().out, /- Critic 의 마지막 판정이 승인이 아님\("\*\*VERDICT: ITERATE\*\*"\)\. 2단계로 돌아가/);
  assert.match(open.fill((d) => { d.plan = { critic: "VERDICT: APPROVE!" }; }).out, /- plan\.critic: 기록에 없는 판정 줄/);
  const agreed = open.fill((d) => { d.plan = { agreed: "그대로 가자" }; });
  assert.equal(agreed.rc, 0, agreed.out);
  assert.match(agreed.out, /사용자의 답: 그대로 가자/);
  const late = project({ seats: SEATS.slice(0, 5).concat([["critic", 60, [70, "VERDICT: REJECT"]]]) });
  assert.match(late.fill().out, /- 구현을 본 마지막 판정이 승인이 아님\(critic 5: "VERDICT: REJECT"\)/);
  assert.match(project({ seats: SEATS.slice(0, 5) }).fill().out, /- reviews: 스테이지와 홀리스틱 리뷰의 critic 판정이 기록에 없음/);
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
  const r = p.fill((d) => { d.plan = { rounds: 3, architect: "판정 줄 없음", critic: "**OKAY**" }; d.reviews = ["VERDICT: APPROVE"]; });
  assert.equal(r.rc, 0, r.out);
  assert.match(r.out, /실제로 돌린 회차 3\)\n[^\n]*`판정 줄 없음`\n[^\n]*`\*\*OKAY\*\*`/);
});

test("끝내지 못했으면 모자란 것을 적은 미완료 보고를 내고, 빈 칸을 없음으로 적지 않음", () => {
  const p = project();
  p.run();
  const form = JSON.parse(readFileSync(p.file, "utf8"));
  put(p.file, JSON.stringify({ ...form, stopped: "2단계: critic 이 오류로 끝남" }));
  const r = p.run();
  assert.equal(r.rc, 0, r.out);
  assert.match(r.out, LAST);
  assert.match(r.out, /\[보낼 글\]\n미완료: 2단계: critic 이 오류로 끝남\n/);
  for (const title of ["스펙에 없지만 레퍼런스와 달랐던 점", "더한 의존성", "자동 시험으로 확인하지 못한 부분", "남은 것"]) assert.ok(r.out.includes(`## ${title}\n- 적지 않음`), title);
  assert.match(r.out, /## 채우지 못한 것\n(?:- [^\n]+\n)*- 레퍼런스와 견준 것: 20칸\n/);
  assert.doesNotMatch(r.out, /- undefined|: \.|``/);
});

test("Codex 는 이름 붙은 계획 검토자와 ralph 의 끝 줄로 봄", () => {
  const seats = [["plan_architect_r1", 0, [5, "VERDICT: ITERATE"]], ["plan_architect_r2", 10, [15, "VERDICT: APPROVE"]], ["plan_critic_r2", 16, [20, "막는 지적: 없음\n\nVERDICT: APPROVE"]], ["implementation_reviewer_1", 30, [40, "VERDICT: APPROVE\n\n계획과 맞음"]]];
  const p = project({ codex: true, seats });
  assert.deepEqual(wrong(p.fill()), ["- reviews: ralph 의 `RALPH COMPLETE` 줄이 없음. 글자 그대로 적음"]);
  const r = p.fill((d) => { d.reviews = ["RALPH COMPLETE iter=1"]; });
  assert.equal(r.rc, 0, r.out);
  assert.match(r.out, /실제로 돌린 회차 1\)[^]*구현 검토 implementation_reviewer_1: `VERDICT: APPROVE`\n- 구현 검토 `RALPH COMPLETE iter=1`/);
  assert.ok(r.out.includes("`.omx/plans/page-plan.md`"));
});

test("앞 실행의 자료와 판정은 쓰지 않음", async () => {
  const p = project({ seats: SEATS.map(([role, start, ...finals]) => [role, start - 90000, ...finals.map(([s, t]) => [s - 90000, t])]) });
  const old = p.fill();
  assert.match(old.out, /- plan\.critic: 비어 있음/, "기준을 복사하기 전에 시작한 검토자의 판정은 이번 것이 아님");
  await new Promise((done) => { setTimeout(done, 50); });
  put(join(p.plans, "rules-for-review.md"), "기준\n");
  assert.match(p.run().out, /^앞 실행의 자료를 \.old\.json 으로 옮기고 틀을 썼음/);
  assert.equal(JSON.parse(readFileSync(p.file.replace(".json", ".old.json"), "utf8")).spec, "docs/note.md");
  assert.match(readFileSync(p.file, "utf8"), /<스펙 파일 경로>/);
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

test("판정 줄은 마지막 것이고, 인용한 줄과 까닭을 적은 줄은 아님", () => {
  assert.equal(verdictOf("VERDICT: ITERATE\n```\nVERDICT: APPROVE\n```\n**Verdict Justification:** APPROVE"), "VERDICT: ITERATE");
  assert.equal(verdictOf("**[OKAY]**\n\n까닭"), "**[OKAY]**");
  assert.equal(verdictOf("승인합니다"), null);
  for (const [line, ok] of [["CRITIC VERDICT: APPROVE", true], ["**VERDICT: APPROVE (참고 2건)**", true], ["**[OKAY]**", true], ["ARCHITECT VERDICT: NOT APPROVE", false], ["VERDICT: REVISE (ITERATE)", false], [null, false]]) assert.equal(approved(line), ok, String(line));
});
