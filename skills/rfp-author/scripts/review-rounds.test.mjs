// 검수를 맡기고(review), 답의 원문을 하위 에이전트의 기록에서 읽고(findings), 지적마다의 자리를 재어 보낼 글을 내는지(final) 본다. 배포에는 들지 않는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { decide, replyIn } from "../../../hooks/reply-check.mjs";
import { findingsIn, isSame, placesOf, unfoundedIn } from "./review-places.mjs";

const SCRIPT = fileURLToPath(new URL("./vendor-check.mjs", import.meta.url));
// 2026-12-28 세션의 원고와 검수 답을 줄인 것. 지적 1 의 자리가 셋인데 하나만 고치고 "고쳤다" 고 답한 세션이다
const DOC = [
  "# 제안요청서", "", "## 1. 프로젝트 개요", "- 발주자: 〈OPEN: 발주자 확인〉", "", "## 2. 요구 기능", "### 2.3 핵심 영역과 KPI", "- 근거 표시 100%", "", "### 2.6 데이터", "- 사용 기록은 감사와 품질 개선을 위해 남긴다.",
  "", "### 2.9 요구사항", "| 분류 | 번호 | 내용 | 확인 방법 | 관련 |", "|---|---|---|---|---|", "| SFR | SFR-001 | 질의응답 | 기대 답과 비교 | TER-001 |", "| TER | TER-001 | 시험 | 리포트 확인 | SFR-001 |",
  "", "## 3. 기술 요구사항", "| ECR | ECR-001 | 이중화 구성을 포함한다 | 구성도 확인 | SFR-001 |", "", "## 4. 보안 요구사항", "- 접속 기록을 남긴다.", "", "## 5. 비기능 요구사항", "- 응답 5초", "", "## 6. 납품 범위", "- 소스 코드", "",
  "## 7. 일정 및 예산", "- 예산: 제안받음", "", "## 8. 제안 평가 기준", "- 합 100", "", "## 9. 계약 조건", "- 사용권은 별도 명시한다.", "", "| 산출물 | 검수 방법 | 합격 조건 |", "|---|---|---|", "| 소스 코드 | 새 환경에서 빌드 | 빌드 성공 |", "", "## 10. 행정 사항", "- 문의처: 〈OPEN: 발주자 확인〉", "",
].join("\n");
const ANSWER = [
  '지적 1.\n자리: §2.3 KPI, §2.6 사용 기록 목적("감사와 품질 개선을 위해"), §3 ECR-001 "이중화 구성을 포함한다"\n문제: 메모에 없는 요구를 발주자의 요구처럼 씀\n고칠 방향: §9 에 적거나 〈OPEN〉으로 표시',
  "지적 2.\n자리: §2.9 SFR-001, TER-001\n문제: 확인 방법으로 합격을 가를 수 없음\n고칠 방향: 합격 기준을 적음",
  '지적 3.\n자리: §9\n문제: "사용권은 별도 명시한다" 는 내용 없이 미룬 말\n고칠 방향: 범위를 적음', "지적 3건",
].join("\n\n");
const FIXED = DOC.replace("이중화 구성을 포함한다", "구성을 제안사가 제시한다").replace("기대 답과 비교", "정답 비율 〈OPEN: 발주자 확인〉% 이상").replace("리포트 확인", "시험 전부 통과").replace("사용권은 별도 명시한다.", "사용권은 기간 제한 없이 준다.");

// 2026-12-29 Codex 세션에서 0건으로 세어진 답 넷. 지적은 send_message 로 보냈거나 번호 없는 목록으로 적었다
const UNREAD = [
  "검수 결과와 지적 후보를 상위 에이전트에 전달했습니다. 원고와 자료는 수정하지 않았습니다.",
  "검수에서 확인한 결함은 다음과 같습니다.\n\n- §7 일정표의 “착수 후 1개월 이내”, “2~3개월차”는 입력 자료에 근거가 없습니다.\n- §2.5, QUR-001, §9 성능·품질 검수 행의 합격 조건은 현재 문안만으로 합격 여부를 판단할 수 없습니다.\n- §6의 “편집 가능한 형식” 납품 조건은 §9 검수표에 확인 방법과 합격 조건이 없습니다.\n- §10의 “적용 여부와 조문 발주자 확정”은 업체에 공개하면 안 되는 내부 확정 지시입니다.",
  "검수 결과를 부모 에이전트에게 전달했습니다. 현행 소프트웨어 진흥법 근거 누락과 설정 예시의 기밀 누출 관련 지적은 취소했고, 나머지 지적을 검토용으로 보냈습니다.",
  "검수에서 확인한 지적을 전달했습니다. 파일은 수정하지 않았습니다.",
];

const named = (answer, doc) => findingsIn(answer).items.map((f) => placesOf(f, doc).map((p) => p.name));

test("지적의 원문에서 자리를 절, 요구사항 번호, 줄, 인용한 말로 뽑는다", () => {
  assert.deepEqual(named(ANSWER, DOC), [["ECR-001", '"감사와 품질 개선을 위해"', "§2.3 핵심 영역과 KPI"], ["SFR-001", "TER-001"], ['"사용권은 별도 명시한다"']]);
  // 요청한 꼴을 지키지 않은 실제 답들의 꼴
  const loose = [
    '검토 결과 통과한 항목: 1, 2, 3', 'no. 1 | §2.6 사용 기록, §3 ECR-001 "이중화 구성을 포함한다" | 메모에 없음 | §9 로 옮김', '2. **인용:** “기대 답과 비교”  \n   **문제:** 판정할 수 없음\n   **수정 방향:** §9 와 맞춤', "3. 9절 검수 표 1행(42행): 기준이 없다",
    "4. 위치(2.9 요구사항, SFR-001~003) - 확인 방법이 없음", '5. Item 3 (leak), line 11: "감사와 ... 위해". Not in the memo', "6. 4절 「접속 기록」 전체에 근거가 없다", "지적 6건",
  ].join("\n");
  assert.deepEqual(named(loose, DOC), [["ECR-001", "§2.6 데이터"], ['"기대 답과 비교"'], ["42행"], ["SFR-001"], ["11행"], ['"접속 기록"']]);
  assert.deepEqual(named("1. 검토 사정이 드러남(4, 10~11행)\n2. lines 22, 26-27: vague\n3. §9, 42행: 기준이 없다\n4. 표 1행의 기준이 없다(25행)\n지적 4건", DOC), [["4행", "10~11행"], ["22행", "26~27행"], ["42행"], ["25행"]], "줄 번호를 여럿 적으면 모두 자리다");
  assert.deepEqual([findingsIn("지적 0건"), findingsIn("1. 가\n2. 나").total], [{ total: 0, items: [] }, 2]);
  assert.deepEqual([findingsIn("1. 가\n지적 3건").total, findingsIn("1. 가\n지적 3건").items.length], [3, 1], "답이 적은 수를 줄이지 않는다");
});

test("세지 못한 답은 0건이 아니다. 0건은 답이 정한 꼴로 그렇게 말한 때만이다", () => {
  const total = (answer) => findingsIn(answer).total;
  for (const answer of [...UNREAD, "", "지적 4건을 전달했습니다.", "- §7 근거 없음\n- §9 합격 조건 없음\n\n지적 2건", "기밀 지적 0건이고 나머지 지적은 전달했습니다.", "## 보안\n지적 없음\n## 일정\n- §7 근거 없음", "- 보안: 지적 없음"]) assert.equal(total(answer), null, answer);
  for (const answer of ["지적 0건", "검수를 마쳤습니다.\n\n**지적 0건**", "총 지적 사항: 0건", "지적 0건입니다.", "지적 없음", "원고를 끝까지 읽었습니다.\n지적 사항 없습니다."]) assert.equal(total(answer), 0, answer);
});

test("자료에 없는 요건의 목록을 지적과 가르고, 적지 않은 것을 없다고 하지 않는다", () => {
  const list = (head, ...items) => unfoundedIn([head, ...items, "", ANSWER].join("\n")).list, two = ["SFR-006 개인 휴가 조회: 바란다는 말이 없음", "§2.6 인사 정보"];
  for (const items of [["자료에 없는 요건", `- ${two[0]}`, `- ${two[1]}`], ["**자료에 없는 요건:**", "", `1. ${two[0]}`, `2. **${two[1]}**`], ["```text", "자료에 없는 요건", ...two, "```"]]) {
    const answer = [...items, "", ANSWER].join("\n");
    assert.deepEqual(unfoundedIn(answer).list, two, answer);
    assert.deepEqual(named(answer, DOC), named(ANSWER, DOC), "지적의 자리는 그대로임");
  }
  assert.deepEqual([list("자료에 없는 요건: 없음"), list("자료에 없는 요건", "- 없음"), list("자료에 없는 요건"), unfoundedIn(ANSWER).list], [[], [], null, null]);
  assert.deepEqual(findingsIn("자료에 없는 요건\n- SFR-006 조회\n\n지적 0건"), { total: 0, items: [] });
  assert.equal(findingsIn("자료에 없는 요건\n- SFR-006 조회\n\n1. §9 기준 없음\n2. §3 근거 없음").total, 2);
});

test("자리의 글이 바뀌었는지 잰다. 다른 자리의 고침이나 제목만 바꾼 것은 바뀐 것이 아니다", () => {
  const at = (where, now, doc = DOC) => placesOf({ where, rest: "" }, doc).map((p) => isSame(p, doc, now));
  assert.deepEqual(at('§2.3, §2.6 "감사와 품질 개선을 위해", ECR-001', FIXED), [false, true, true]);
  assert.deepEqual(at("§9", DOC.replace("| 소스 코드 | 새", "| 설계서 | 대조 | 일치 |\n| 소스 코드 | 새")), [false], "표에 줄을 더한 절은 바뀐 것");
  const appendix = `${DOC}\n## 부록. 발주 전 확정 항목\n- 예산\n`;
  assert.deepEqual(at("「부록. 발주 전 확정 항목」", appendix.replace("발주 전 확정 항목", "참고"), appendix), [true]);
  assert.deepEqual(at("「부록. 발주 전 확정 항목」", DOC, appendix), [false]);
  assert.deepEqual(at("§2.3, SFR-001", DOC.replace(/\n/g, "\r\n")), [true, true], "줄바꿈만 다른 것은 같다");
});

/** 기록을 남기는 실행 하나. runtime 마다 하위 에이전트의 기록을 그 꼴로 쓴다. */
function session(runtime, body) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "rfp review 검수-"))), doc = join(dir, "제안요청서.md"), memo = join(dir, "메모.md"), sid = "11111111-2222-4333-8444-555555555555";
  const env = { ...process.env, CLAUDE_CONFIG_DIR: join(dir, ".claude"), CODEX_HOME: join(dir, ".codex"), CLAUDE_CODE_SESSION_ID: "", CODEX_THREAD_ID: "", CLAUDECODE: "" };
  if (runtime === "claude") env.CLAUDE_CODE_SESSION_ID = sid;
  if (runtime === "codex") env.CODEX_THREAD_ID = sid;
  const lines = (file, all) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, all.map((x) => JSON.stringify(x)).join("\n")); return file; };
  const run = (...args) => { const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] }); assert.equal(r.stderr, ""); return { status: r.status, out: r.stdout }; };
  const agents = {
    claude: (told, answer, n) => lines(join(dir, ".claude", "projects", "p", sid, "subagents", `agent-a${n}bcdef.jsonl`), [{ type: "user", message: { role: "user", content: told } }, { type: "assistant", message: { id: `m${n}`, model: "m", content: [{ type: "text", text: answer }] } }]),
    // Codex 는 부모가 준 지시를 암호화해 남기므로, 하위가 연 파일로 안다
    codex: (told, answer, n) => lines(join(dir, ".codex", "sessions", "2026", "12", "29", `rollout-2026-12-29T00-00-0${n}-aaaaaaaa-bbbb-4ccc-8ddd-00000000000${n}.jsonl`), [
      { type: "session_meta", payload: { parent_thread_id: sid, agent_path: `/root/r${n}` } }, { type: "event_msg", payload: { type: "task_started" } },
      { type: "response_item", payload: { type: "agent_message", content: [{ type: "input_text", text: `Message Type: NEW_TASK\nTask name: /root/r${n}` }, { type: "encrypted_content", encrypted_content: "gAAAAA" }] } },
      { type: "response_item", payload: { type: "custom_tool_call", name: "exec", input: `const r = await tools.exec_command({cmd:${JSON.stringify(`cat '${told.replace(/ 를 끝까지.*/, "")}'`)},max_output_tokens:12000}); text(r.output)` } }, { type: "event_msg", payload: { type: "task_complete", turn_id: `t${n}`, last_agent_message: answer } }]),
  };
  const agent = (told, answer, n = 1) => { const f = agents[runtime](told, answer, n), at = new Date(2026, 11, 29, 0, n); utimesSync(f, at, at); };
  // 원고를 쓴 세션 자신의 기록
  const own = () => (runtime === "claude" ? lines(join(dir, ".claude", "projects", "p", `${sid}.jsonl`), [{ type: "user", timestamp: "2026-12-29T00:00:00Z" }])
    : lines(join(dir, ".codex", "sessions", "2026", "12", "29", `rollout-2026-12-29T00-00-00-${sid}.jsonl`), [{ type: "session_meta", timestamp: "2026-12-29T00:00:00Z", payload: {} }]));
  const review = () => { const r = run("review", doc, memo); assert.equal(r.status, 0, r.out); return /^.*request-\w+\.md 를 끝까지 읽고 그대로 하라\.$/m.exec(r.out)[0]; };
  const round = () => join(dir, "references", readdirSync(join(dir, "references")).find((n) => n.startsWith("review-")));
  const fill = (change) => { const f = join(round(), "findings.json"), all = JSON.parse(readFileSync(f, "utf8").replace(/^\ufeff/, "")); all.items.forEach(change); writeFileSync(f, `\ufeff${JSON.stringify(all)}`); };
  writeFileSync(doc, `\ufeff${DOC}`);
  writeFileSync(memo, "메모\n");
  mkdirSync(join(dir, "references"));
  writeFileSync(join(dir, "references", "expert-practices.md"), "# 0단계의 결과\n");
  try { body({ dir, doc, memo, run, agent, own, review, round, fill }); } finally { rmSync(dir, { recursive: true, force: true }); }
}

for (const runtime of ["claude", "codex"]) {
  test(`${runtime}: 답의 원문을 기록에서 읽고, 그대로인 자리를 알리고, 까닭이 있으면 받는다`, () => session(runtime, ({ doc, run, agent, review, round, fill }) => {
    const told = review();
    assert.match(readFileSync(told.replace(" 를 끝까지 읽고 그대로 하라.", ""), "utf8"), /메모\.md\r?\n[^]*vendor-rfp-structure\.md[^]*지적 <수>건/);
    assert.equal(run("findings", doc).status, 2, "답을 받기 전");
    agent("다른 일", "지적 0건", 2);
    agent(told, ANSWER);
    assert.match(run("findings", doc).out, /지적 1: 메모에 없는 요구를 발주자의 요구처럼 씀\n {2}자리: ECR-001, "감사와 품질 개선을 위해", §2\.3 핵심 영역과 KPI\n/);
    assert.equal(readFileSync(join(round(), "answer.md"), "utf8"), ANSWER);
    // 저자가 지적을 줄이거나 원문을 고쳐 적어도 기록의 원문으로 잰다
    writeFileSync(join(round(), "answer.md"), "지적 0건");
    writeFileSync(doc, FIXED);
    fill((i) => { i.done = true; i.said = "이중화 요구만"; });
    const first = run("final", doc);
    assert.equal(first.status, 1);
    assert.match(first.out, /^검수 지적 1: 검수 때와 글이 같은 자리 "감사와 품질 개선을 위해", §2\.3 핵심 영역과 KPI\./m);
    assert.match(replyIn(first.out), /별도 검수: 지적 3건\. [^\n]*재지 않았습니다[^\n]*\n- 지적한 자리의 글이 모두 바뀐 지적 2건: 2, 3\n- 지적 1 「메모에 없는 요구를 발주자의 요구처럼 씀」: 바뀐 자리 ECR-001\. 그대로인 자리 "감사와 품질 개선을 위해", §2\.3 핵심 영역과 KPI\(까닭: 적지 않음\)/);
    fill((i) => { for (const name of Object.keys(i.kept)) i.kept[name] = "메모에 있는 말"; });
    const second = run("final", doc);
    assert.equal(second.status, 0, second.out);
    assert.match(replyIn(second.out), /그대로인 자리 "감사와 품질 개선을 위해", §2\.3 핵심 영역과 KPI\(까닭: 메모에 있는 말\)/);
    assert.doesNotMatch(replyIn(second.out), /고쳤습니다|반영했습니다/);
    // 고치며 자료에 없는 수를 새로 적으면 돌려보내지 않고 보낼 글에 알린다. DOC 의 "응답 5초" 도 이 메모에는 없다
    assert.match(replyIn(second.out), /입력 자료에서 찾지 못한 수치\(견준 자료: 메모\.md\)[^\n]*\n- 5초: 5\. 비기능 요구사항\r?\n\r?\n별도 검수/);
    writeFileSync(doc, FIXED.replace("- 응답 5초", "- 응답 5초, 24시간 동안 시험"));
    const added = run("final", doc);
    assert.deepEqual([added.status, /^- 24시간: 5\. 비기능 요구사항\r?$/m.test(replyIn(added.out))], [0, true], added.out);
    // 둘째 턴에 원고를 되돌리면 글도 바뀐다
    writeFileSync(doc, DOC);
    assert.match(replyIn(run("final", doc).out), /지적 2 「[^」]+」: 그대로인 자리 SFR-001/);
  }));
}

for (const runtime of ["claude", "codex"]) {
  test(`${runtime}: 자료에 없는 규모는 검수 전에 돌려보내고, 검수자가 찾은 자료에 없는 요건을 보낼 글에 적는다`, () => session(runtime, ({ doc, memo, run, agent, review, round, fill }) => {
    const row = "| 대화 화면 수 | 1개 | 사용자용 |", table = `### 2.2 구축 규모 (물량)\n| 항목 | 규모 | 비고 |\n|---|---|---|\n${row}\n\n`, put = (text) => writeFileSync(doc, text.replace("### 2.3", `${table}### 2.3`));
    put(DOC);
    const held = run("review", doc, memo);
    assert.equal(held.status, 1, held.out);
    assert.match(held.out, /^10행: [^\n]*"대화 화면 수: 1개"[^\n]*\n {2}\| 대화 화면 수 \| 〈OPEN: 발주자 확인〉 \| 사용자용 \|\n[^]*아직 검수를 맡기지 않았음/m);
    assert.ok(!readdirSync(dirname(doc)).includes("references") || !readdirSync(join(dirname(doc), "references")).some((n) => n.startsWith("review-")));
    // 근거를 대면 맡기고, 검수자에게도 알린다
    assert.equal(run("review", doc, memo, "--scale", "대화 화면 수: 화면을 하나로 봄").status, 0);
    const told = `${join(round(), readdirSync(round()).find((n) => n.startsWith("request-")))} 를 끝까지 읽고 그대로 하라.`;
    assert.match(readFileSync(told.replace(" 를 끝까지 읽고 그대로 하라.", ""), "utf8"), /10행: 입력 자료에서 찾지 못한 규모 "대화 화면 수: 1개"\. 자료에서 확인하지 못한 저자의 말: 화면을 하나로 봄/);
    agent(told, `자료에 없는 요건\n- SFR-001 질의응답: 근거가 없음\n- INR-009 인사 연계: 근거가 없음\n- §2.6 사용 기록\n\n${ANSWER}`);
    assert.match(run("findings", doc).out, /^지적 3건\./m);
    put(FIXED);
    fill((i) => { i.done = true; for (const name of Object.keys(i.kept)) i.kept[name] = "메모에 있는 말"; });
    const end = run("final", doc), sent = replyIn(end.out);
    assert.equal(end.status, 0, end.out);
    assert.match(sent, /\n- 대화 화면 수: 1개 \(10행\. 자료에서 확인하지 못한 저자의 말: 화면을 하나로 봄\)\r?\n/);
    assert.match(sent, /입력 자료에 없는데 원고에 넣은 요건\([^\n]*\):\r?\n- SFR-001 질의응답: 근거가 없음\r?\n- §2\.6 사용 기록/, "원고에서 뺀 INR-009 는 적지 않음");
    // 근거를 지우면 다시 걸리고, 점검도 알린다. 〈OPEN〉 으로 바꾸면 말하지 않는다
    const bare = run("final", doc, "--scale", "없음");
    assert.deepEqual([bare.status, /근거를 적지 않음/.test(replyIn(bare.out)), run(doc).status], [1, true, 1]);
    writeFileSync(doc, readFileSync(doc, "utf8").replace("1개", "〈OPEN: 발주자 확인〉"));
    const open = run("final", doc);
    assert.deepEqual([open.status, /대화 화면 수: 1개/.test(open.out)], [0, false], open.out);
  }));
}

const ASK = /^.*request-\w+\.md 를 끝까지 읽고 그대로 하라\. 앞의 답은 지적을 셀 수 없었다\..*$/gm;
for (const runtime of ["claude", "codex"]) {
  test(`${runtime}: 지적을 세지 못한 답은 0건으로 지나가지 않고, 두 번까지 다시 받는다`, () => session(runtime, ({ doc, memo, run, agent, review, round, fill }) => {
    const told = review(), asked = (r) => { assert.doesNotMatch(r.out, /지적 0건/); return (r.out.match(ASK) ?? []).length; };
    agent(told, UNREAD[0]);
    for (const [name, status] of [["findings", 2], ["final", 1]]) { const r = run(name, doc); assert.deepEqual([r.status, asked(r)], [status, 1], r.out); }
    assert.ok(!existsSync(join(round(), "findings.json")));
    const held = run("review", doc, memo);
    assert.deepEqual([held.status, asked(held), readdirSync(dirname(round())).filter((n) => n.startsWith("review-")).length], [2, 1, 1], "앞 답을 읽기 전에는 새로 맡기지 않음");
    assert.match(replyIn(run("final", doc).out), /별도 검수: 지적 수를 읽지 못함\. [^\n]*답 1개가[^\n]*지적이 없다는 뜻이 아니고, 지적한 자리가 바뀌었는지도 재지 못했습니다/);
    agent(told, UNREAD[1], 2);
    assert.equal(asked(run("findings", doc)), 1);
    // 끝내 받지 못하면 더 묻지 않고, 보낼 글에 그렇게 적는다
    agent(told, UNREAD[3], 3);
    const last = run("findings", doc), end = run("final", doc);
    assert.deepEqual([last.status, asked(last), end.status, asked(end)], [2, 0, 0, 0], end.out);
    assert.match(last.out, /더 묻지 않음\. 0건이 아니므로 [^\n]*answer\.md 를 읽고/);
    assert.match(replyIn(end.out), /지적 수를 읽지 못함\. [^\n]*답 3개가/);
    assert.ok(UNREAD.filter((_, i) => i !== 2).every((a) => readFileSync(join(round(), "answer.md"), "utf8").includes(a)), "세지 못한 답도 원문을 모두 남김");
    // 다시 받은 답은 다른 에이전트의 것이어도 그것으로 재고, 고치지 않은 자리를 알린다
    agent(told, ANSWER, 4);
    assert.match(run("findings", doc).out, /^지적 3건\. 원문/m);
    fill((i) => { i.done = true; });
    const now = run("final", doc);
    assert.equal(now.status, 1);
    assert.match(replyIn(now.out), /별도 검수: 지적 3건\. [^\n]*\n- 이보다 먼저 온 답 3개는 지적을 셀 수 없어 견주지 않았습니다\.\r?\n- 지적 1 [^\n]*그대로인 자리 ECR-001/);
  }));
}

test("기록이 없는 실행도 세지 못한 답 파일을 0건으로 세지 않고, 다른 답을 받을 때마다 한 번으로 센다", () => session("none", ({ dir, doc, run, review }) => {
  review();
  const file = join(dir, "답.md"), give = (text) => { writeFileSync(file, text); const r = run("findings", doc, "--answer", file); return [r.status, (r.out.match(ASK) ?? []).length]; };
  assert.deepEqual([give(UNREAD[0]), give(UNREAD[0]), give(UNREAD[1]), give(UNREAD[2])], [[2, 1], [2, 1], [2, 1], [2, 0]]);
  assert.match(replyIn(run("final", doc).out), /지적 수를 읽지 못함\. [^\n]*답 3개가/);
  assert.deepEqual(give("지적 0건"), [0, 0]);
  assert.match(replyIn(run("final", doc).out), /별도 검수: 지적 0건\./);
}));

for (const runtime of ["claude", "codex"]) {
  test(`${runtime}: 2단계의 계획을 검토한 기록이 없으면 그렇게 적고, 있으면 적지 않는다`, () => session(runtime, ({ dir, doc, run, agent, own }) => {
    const step = () => { const r = run("final", doc, "--no-review", "도구 없음"); return [r.status, /^- 구조와 배점의 합의 검토: (.+?)\r?$/m.exec(replyIn(r.out))?.[1]]; }, plans = join(dir, ".omx", "plans"), unsure = "검토한 에이전트의 기록을 찾지 못해, 했는지 확인하지 못함";
    assert.deepEqual(step(), [0, unsure], "기록을 남기지 않는 실행");
    own();
    agent(`${join(dir, "references", "review-0a1b2c3d", "request-0a1b2c3d.md")} 를 끝까지 읽고 그대로 하라.`, "지적 0건", 2);
    assert.deepEqual(step(), [1, "한 기록이 없음(까닭: 적지 않음)"], "원고의 검수는 계획의 검토가 아님");
    mkdirSync(plans, { recursive: true });
    writeFileSync(join(plans, "prd-rfp.md"), "계획\n");
    assert.deepEqual(step(), [0, unsure], "앞 세션에서 한 계획일 수 있음");
    agent(`${join(plans, "rules-for-review.md")} 를 끝까지 읽고 판정하라.`, "VERDICT: APPROVE");
    assert.deepEqual(step(), [0, undefined]);
    rmSync(join(dir, runtime === "claude" ? ".claude" : ".codex"), { recursive: true });
    assert.deepEqual(step(), [0, undefined], "한 번 확인한 것은 다음 세션에서도 남음");
  }));
}

test("더 유리한 답을 다시 받아도 첫 답으로 재고, 뒤의 답이 있었음을 알린다", () => session("claude", ({ doc, run, agent, review }) => {
  const told = review();
  agent(told, ANSWER, 1);
  agent(told, "지적 0건", 2);
  assert.match(replyIn(run("final", doc).out), /별도 검수: 지적 3건[^]*뒤에 더 보낸 답 1개는 견주지 않았습니다/);
}));

test("검수를 맡기지 않았거나 답을 찾지 못하면 그렇게 말한다", () => session("claude", ({ dir, doc, run, agent, review }) => {
  const none = run("final", doc);
  assert.deepEqual([none.status, /검수한 답을 확인하지 못했습니다/.test(replyIn(none.out))], [1, true]);
  assert.match(replyIn(run("final", doc, "--no-review", "하위 에이전트 도구가 없음").out), /별도 검수를 하지 않았습니다\(까닭: 하위 에이전트 도구가 없음\)/);
  review();
  agent("원고를 검수해 줘", ANSWER);
  const summary = join(dir, "요약.md");
  writeFileSync(summary, "지적 1.\n자리: ECR-001\n문제: 이중화\n\n지적 1건");
  assert.equal(run("final", doc).status, 1);
  assert.equal(run("findings", doc, "--answer", summary).status, 0);
  assert.match(replyIn(run("final", doc).out), /지적 1건[^]*저장된 답 파일이 원문 그대로인지 확인하지 못했습니다/);
}));

test("변환본이 없거나 원고보다 오래되면 보낼 파일로 말하지 않는다", () => session("claude", ({ dir, doc, run }) => {
  const docx = join(dir, "제안 요청서.docx"), args = ["final", doc, "--no-review", "도구 없음", "--file", docx];
  assert.match(run(...args).out, /변환본이 없음/);
  writeFileSync(docx, "x");
  utimesSync(doc, new Date(2026, 0, 2), new Date(2026, 0, 2));
  const good = run(...args);
  assert.equal(good.status, 0, good.out);
  assert.ok(replyIn(good.out).startsWith(`업체에 보낼 파일: ${docx} (`));
  assert.ok(existsSync(join(dir, "references", "open-items.md")));
  utimesSync(docx, new Date(2026, 0, 1), new Date(2026, 0, 1));
  assert.match(replyIn(run(...args).out), /다시 변환해야 합니다/);
}));

test("모르는 인자와 없는 입력 자료는 종료 2", () => session("claude", ({ dir, doc, run }) => {
  for (const args of [["review", doc, join(dir, "없음.md")], ["final", doc, doc], ["final", "--file"], ["final", doc, "--findings", doc], ["findings", doc]]) assert.equal(run(...args).status, 2, args.join(" "));
}));

test("Stop 훅은 줄인 답을 돌려보내고, 다시 돌린 뒤에는 새 글만 요구한다", () => session("claude", ({ dir, doc, run }) => {
  const use = (id, command, out) => [{ type: "assistant", message: { content: [{ type: "tool_use", id, name: "Bash", input: { command } }] } }, { type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: out }] } }];
  const word = { type: "user", message: { content: "제안요청서를 써 줘" } }, file = join(dir, "t.jsonl"), cmd = `node "${SCRIPT.replace(/\\/g, "/")}" final 제안요청서.md`;
  const blocked = (answer, ...rows) => { writeFileSync(file, rows.flat().map((r) => JSON.stringify(r)).join("\n")); return decide({ session_id: "s", transcript_path: file, last_assistant_message: answer }, "vendor-check.mjs"); };
  const old = run("final", doc).out;
  writeFileSync(doc, FIXED);
  const now = run("final", doc).out;
  assert.notEqual(replyIn(old), replyIn(now));
  assert.ok(blocked("〈OPEN〉 2곳입니다. 11건을 지적했고 10건을 고쳤습니다.", word, use("a", cmd, old)));
  assert.ok(!blocked(`${replyIn(now)}\n\n덧붙임`, word, use("a", cmd, old), use("b", cmd, now)));
  assert.ok(blocked(replyIn(old), word, use("a", cmd, old), use("b", cmd, now)));
  assert.match(readFileSync(new URL("../SKILL.md", import.meta.url), "utf8").split(/\r?\n---\r?\n/)[0], /node "\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/run\.cjs" "\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/reply-check\.mjs" vendor-check\.mjs'/);
  // 다시 돌린 출력을 파일로 돌리면 앞의 낡은 글을 요구하지 않는다
  assert.ok(!blocked("답", word, use("a", cmd, old), use("b", `${cmd} > 출력.txt`, "")));
}));
