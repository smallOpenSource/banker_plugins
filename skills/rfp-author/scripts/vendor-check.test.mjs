// vendor-check.mjs: 발송본에 빠진 절, 남은 내부 말, 빈 검수 표를 잡고, 비슷한 정상 말은 잡지 않는지 본다. 배포에는 들지 않는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { figureLines, unseenFigures } from "./input-figures.mjs";
import { decisionLines, openItems } from "./open-items.mjs";
import { scaleCells, scaleReport } from "./scale-table.mjs";
import { budgetLine, judge, privacyLine, problemsOf, skippedReport } from "./vendor-check.mjs";

// 이 시험을 돌리는 세션의 기록을 원고를 쓴 세션의 것으로 보지 않게 함
for (const name of ["CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID"]) delete process.env[name];
const SCRIPT = fileURLToPath(new URL("./vendor-check.mjs", import.meta.url));
const TABLE = "| 산출물 | 검수 방법 | 합격 조건 |\n|---|---|---|\n| 질의응답 기능 | 합의한 질문 묶음으로 시험 | 정답 비율 〈OPEN: 발주자 확인〉 이상 |\n";
// references/vendor-rfp-structure.md §1 의 10절
const DIRECT = ["프로젝트 개요", "요구 기능 (Scope)", "기술 요구사항", "보안 요구사항", "비기능 요구사항", "납품 범위", "일정 및 예산", "제안 평가 기준", "계약 조건", "행정 사항"];
const PUBLIC = ["사업 개요", "과업 내용 (To-Be)", "제안서 작성 요령", "제안서 평가", "입찰 유의사항 / 계약 조건", "산출물 및 추진일정", "하자보수 / 유지관리", "보안 및 규제 준수", "별첨"];
const chapters = (names) => names.map((name, i) => `## ${i + 1}. ${name}\n`).join("\n");
const missing = (text, kind) => problemsOf(text, kind).flatMap((p) => /^"(.+)" 절이 없음/.exec(p.why)?.[1] ?? []);
const ALL = `\n${chapters(DIRECT)}`; // 줄 번호가 밀리지 않게 본문 뒤에 붙임
const whys = (text) => problemsOf(`${text}\n\n${TABLE}${ALL}`).map((p) => p.why);

test("실제 세션의 발송본에 남았던 내부 말을 줄마다 잡는다", () => {
  for (const line of [
    "| 기능 | SFR-001 | 화면 | DAR-001 | 메모의 사업 목적 |",
    "| 관리 | PMR-001 | 진척 보고 | 전체 요구사항 | 사용자 지정 6개월 |",
    "- 예산: 〈OPEN: 발주자 확인〉 (결재 전)",
    "| 예산 | 〈OPEN: 발주자 확인 - 예산 미승인〉 |",
    "- 개인정보: 〈OPEN: 법무팀 검토 중, 조항 확정 후 반영〉",
    "개인정보 조항은 법무팀이 보는 중이다.",
    "- 비밀유지, 손해배상. 〈OPEN: 법무 확인〉", "조항은 〈OPEN: 발주자 법무·구매 확인〉", "계약 전 법무 및 개인정보 담당자의 검토 후 확정한다.",
    "| 예산 | 〈OPEN: 발주자 예산 승인 후 공지〉 |", "예산은 아직 승인되지 않았다.", "- 예산: 발주자 내부 결재 진행 중", "- 예산 및 가격 상한 공개 여부",
    "〈OPEN〉 은 발주 전 확정 항목이다.", "## 발주 전 확인 항목", "## 부록. 확정 예정 항목", "## 별첨 A. 착수 초기에 확정할 사항", "### 10.1 미확정 항목", "**부록 B. OPEN 목록**", "## 부록 A. 사업 조건",
    "근거: docs/spec.md:120", "서버 10.0.0.12 에 배포", "출처: compliance §1", "〔`<핵심 기능 1>`〕", "사업 개요 — 챗봇",
  ]) assert.equal(whys(line).length, 1, line);
});

test("비슷하지만 요건인 말은 잡지 않는다", () => {
  for (const line of [
    "메모리 사용량을 기록한다.", "사용자 지정 대시보드를 제공한다.", "사용자 요청을 기록한다.", "미승인 사용자의 접근을 막는다.",
    "전자결재 전송 이력을 남긴다.", "검토 중복을 막는다.", "OpenAPI 3.1 명세, TLS 1.3", "응답 5초 이내, 09:00 부터 18:00 까지",
    "개인정보 보호법 등 관련 법을 준수한다.", "준거법은 한국법으로 한다.", "법무팀 사용자는 계약 문서를 검색한다.", "법무 검토 요청 화면을 제공한다.", "전자결재 진행 상태를 보여 준다.", "예산 승인 절차를 화면에서 처리한다.",
    "미승인 접근 0건", "〈OPEN: 발주자 확정〉", "발주자 승인을 받아 확정한다.", "### 10.2 제안사가 확인할 사항", "### 3.3 사내 환경 확인", "발주자가 확정한 부하 조건에서 시험한다.",
  ]) assert.deepEqual(whys(line), [], line);
});

test("검수 표가 없거나, 산출물이 없거나, 칸이 비면 잡는다", () => {
  assert.match(problemsOf(`- 검수: 산출물별 검수 기준을 명시하고 단계별 검수를 수행한다.\n${ALL}`)[0].why, /표가 없음/);
  assert.match(problemsOf("| 산출물 | 검수 방법 | 합격 조건 |\n|---|---|---|\n" + ALL)[0].why, /하나도 없음/);
  const found = problemsOf(`${TABLE}| 운영 문서 | 문서대로 설치 | - |\n| 소스 코드 | | 오류 0건 |\n${ALL}`);
  assert.deepEqual(found.map((p) => [p.line, p.why]), [[4, "검수 표의 빈 칸: 합격 조건"], [5, "검수 표의 빈 칸: 검수 방법"]]);
  assert.deepEqual(problemsOf(`| **산출물** | 단계 | **검수 방법** | **합격 조건** |\r\n|---|---|---|---|\r\n| 소스 | M1 | 빌드 | 오류 0건 |\r\n${ALL}`), []);
});

test("기본 모드의 10절에서 빠진 절의 이름을 낸다", () => {
  assert.deepEqual(missing(ALL), []);
  DIRECT.forEach((name, i) => assert.deepEqual(missing(chapters(DIRECT.filter((_, j) => j !== i))), [name.replace(" (Scope)", "")]));
  // 기본 모드의 요청에 공공 입찰의 틀을 따라 쓴 세션의 절
  assert.deepEqual(missing(chapters(["사업 개요", "목적 및 배경", "요구 기능 범위 (Scope)", "제안서 작성 요령", "제안 평가", "입찰 유의사항", "계약 조건", "일정 및 마일스톤 (6개월)", "보안 및 규제 준수", "유지관리 및 이관", "행정 사항"])), ["기술 요구사항", "비기능 요구사항", "납품 범위"]);
});

test("이름이 조금 다른 절은 있는 것으로 보고, 합친 절과 하위 제목과 코드펜스는 그렇게 보지 않는다", () => {
  // 10절을 갖춘 세션들의 제목
  assert.deepEqual(missing(`# 사내 챗봇 구축 용역 제안요청서\n${chapters(["사업 개요", "구축 범위 및 기능 요구사항", "기술 및 연계 요구사항", "보안 및 개인정보 요구사항", "성능·품질·운영 요구사항", "산출물 및 인도", "추진 일정 및 가격 제안", "제안서 평가 기준", "검수 및 계약 조건", "제안서 제출 및 제공 자료"])}`), []);
  const without = (name) => chapters(DIRECT.filter((d) => d !== name));
  assert.deepEqual(missing(without("비기능 요구사항").replace("보안 요구사항", "보안 및 비기능 요구사항")), ["비기능 요구사항"]);
  for (const line of ["### 비기능 요구사항", "## 3.4 비기능 요구사항", "```md\n## 5. 비기능 요구사항\n```", "비기능 요구사항은 협의한다."]) assert.deepEqual(missing(`${without("비기능 요구사항")}\n${line}\n`), ["비기능 요구사항"], line);
  assert.deepEqual(missing(`# 기술 포털 제안요청서\n${without("기술 요구사항")}`), ["기술 요구사항"], "문서 제목은 절이 아니다");
  assert.deepEqual(missing(DIRECT.map((d) => `# ${d}\n`).join("")), [], "`#` 로 쓴 절도 본다");
});

test("공공 입찰은 그 구성의 절을 본다", () => {
  assert.deepEqual(missing(chapters(PUBLIC), "public"), []);
  assert.deepEqual(missing(chapters(PUBLIC.filter((d) => d !== "제안서 작성 요령")), "public"), ["제안서 작성 요령"]);
  assert.ok(missing(chapters(PUBLIC)).includes("비기능 요구사항"), "기본 모드로는 통과하지 않는다");
});

test("두 틀은 저마다 자기 구성의 절과 검수 표와 배점표 하나를 갖고, 그대로 두면 채우지 않은 자리로 잡힌다", () => {
  for (const [file, kind, mine, other] of [["rfp-skeleton.md", "direct", /^\| 보안 \| \*\*30\*\* \|/m, /기술능력평가/], ["rfp-skeleton-public.md", "public", /^\| 기술능력평가 \| \*\*80\*\* \|/m, /^\| 보안 \| \*\*30/m]]) {
    const text = readFileSync(new URL(`../templates/${file}`, import.meta.url), "utf8"), found = problemsOf(text, kind);
    assert.ok(found.some((p) => /채우지 않은 자리/.test(p.why)), file);
    assert.deepEqual(found.filter((p) => /없음|사정|모은 절|부록/.test(p.why)), [], file);
    assert.match(text, mine);
    assert.doesNotMatch(text, other);
  }
});

const labels = (text) => openItems(text).map((i) => [i.name, i.note, i.owner].filter(Boolean).join(" | "));

test("정할 것의 이름은 줄의 머리말이 아니라 비어 있는 것 자체다", () => {
  // 앞의 넷이 220ax 세션에서 "사업 기간" 으로 나오던 꼴. 나머지도 세션들의 원고에 있던 줄
  for (const [line, ...want] of [
    ["- 사업 기간: 6개월(착수일: 〈OPEN: 발주자 확인〉)", "착수일 | 사업 기간"],
    ["- 사업 기간: 6개월 (착수일 〈OPEN: 발주자 확인〉)", "착수일 | 사업 기간"],
    ["- 사업 기간: 6개월, 착수일은 〈OPEN: 발주자 확인〉", "착수일 | 사업 기간"],
    ["- 사업 기간: 6개월 〈OPEN: 착수일 발주자 확인〉", "사업 기간 | 착수일"],
    ["- 발주자: 〈OPEN: 발주자 명칭 확인〉", "발주자 명칭"],
    ["- 하자보수: 검수 후 〈OPEN: 발주자 확인〉개월. 대응 시간은 제안받는다.", "하자보수 | 검수 후 몇 개월"],
    ["- 품질: 정확도를 잰다. 목표 수치는 〈OPEN: 발주자 확인〉.", "목표 수치 | 품질"],
    ["- 감사와 로그: 사용 기록을 남기고 보관 기간은 〈OPEN: 발주자 확인〉.", "보관 기간 | 감사와 로그"],
    ["- 개인정보: 처리 위탁은 법의 기준을 따른다. 〈OPEN: 적용 여부와 조문 법무 확인〉", "적용 여부와 조문 | 개인정보"],
    ["- 〈OPEN: 발주자 확인〉 (개인 업무 조회의 포함 여부)", "개인 업무 조회의 포함 여부"],
    ["- 개인별 인사 정보 조회(예: 개인 휴가 잔여일 조회)의 포함 여부 〈OPEN: 발주자 확인〉", "개인별 인사 정보 조회(예: 개인 휴가 잔여일 조회)의 포함 여부"],
    ["- 갱신 주기: 문서는 〈OPEN: 발주자 확인〉, 인사 데이터는 〈OPEN: 발주자 확인〉", "문서 | 갱신 주기", "인사 데이터 | 갱신 주기"],
    ["〈OPEN: 발주자 확인〉 은 발주 전 발주자가 확정할 항목이다."],
  ]) assert.deepEqual(labels(line), want, line);
});

test("표에서는 줄의 요구사항이나 산출물의 이름을 함께 낸다", () => {
  const row = (head, cells) => labels(`| ${head.join(" | ")} |\n|${"---|".repeat(head.length)}\n| ${cells.join(" | ")} |`), O = "〈OPEN: 발주자 확인〉";
  assert.deepEqual(row(["번호", "명칭", "검수"], ["SFR-002", "근거 표시", `답 샘플(수는 ${O})마다 합격선 ${O} 이상`]), ["답 샘플 수 | SFR-002", "합격선 | SFR-002"]);
  assert.deepEqual(row(["산출물", "합격 조건"], ["보안점검", `등급 기준(${O})에 따른 취약점 0건, 차단 비율 ${O} 이상`]), ["등급 기준 | 보안점검", "차단 비율 | 보안점검"]);
  // 222w 세션의 원고에서 이미 정한 앞 글과 닫는 괄호가 이름에 딸려 오던 칸
  const cell = (id, text) => row(["번호", "명칭", "상세"], [id, "품질", text]);
  assert.deepEqual(cell("QUR-002", `근거 표시율 100%, 답변 정확도 목표 ${O}% 이상`), ["답변 정확도 목표 몇 % | QUR-002"]);
  assert.deepEqual(cell("QUR-001", `가동률 목표(${O}%)와 복구 시간(${O} 이내), 기록 항목을 제안한다`), ["가동률 목표 몇 % | QUR-001", "복구 시간 | QUR-001"]);
  assert.deepEqual(cell("PER-002", `일 약 2,000건 질문 처리, 피크 동시 처리 수 ${O}`), ["피크 동시 처리 수 | PER-002"]);
  assert.deepEqual(row(["산출물", "합격 조건"], ["운영 가이드", `두 시나리오 모두 수행사 도움 없이 완료, 제한 시간(${O}) 이내`]), ["제한 시간 | 운영 가이드"]);
  assert.deepEqual(cell("QUR-003", `지표 정의, 표본 구성, 합격선은 ${O}`), ["지표 정의, 표본 구성, 합격선 | QUR-003"], "값이 없는 말들은 함께 비어 있음");
  assert.deepEqual(row(["단계", "지급"], ["M1 설계", O]), ["M1 설계 | 지급"]);
  assert.deepEqual(labels(`| 항목 | 내용 |\n|---|---|\n| 고유번호 | MHR-001 |\n| 상세설명 | 지원 기간은 ${O}이다. |`), ["지원 기간 | MHR-001"]);
});

test("〈OPEN〉 마다 절과 이름을 뽑고, 발주자만 볼 파일에 써서 그 경로를 낸다", () => {
  assert.deepEqual(openItems("〈OPEN〉 표시는 발주자가 확정할 항목이다.\n| 번호 | 요구사항 |\n|---|---|\n| SFR-004 | 권한을 지킨다. 체계는 〈OPEN: 발주자 확인〉이다. |").map((i) => i.name), ["체계"]);
  const doc = "# RFP\n## 1. 개요\n- 사업명: 챗봇 · 발주자: 〈OPEN: 발주자 확인〉\n- 위탁 조건은 〈OPEN: 적용 여부와 조문 발주자 확정〉이다. 표본 비율은 〈OPEN〉으로 둔다.\n- 비밀유지, 손해배상. 〈OPEN: 발주자 확정〉\n\n## 5. 품질\n| ①분류 | ②고유번호 | ③명칭 | ④상세설명(되어야 할 결과) |\n|---|---|---|---|\n| PER | PER-001 | 성능 | 〈OPEN: 발주자 확인〉초 |\n\n| 항목 | 규모 | 비고 |\n|---|---|---|\n| 화면 수 | 12 | 〈OPEN〉 |\n";
  assert.deepEqual(openItems(doc).map((i) => [i.line, i.section, i.name, i.note]), [[3, "1. 개요", "발주자", ""], [4, "1. 개요", "위탁 조건", "적용 여부와 조문"], [4, "1. 개요", "표본 비율", ""], [5, "1. 개요", "비밀유지, 손해배상", ""], [10, "5. 품질", "PER-001 성능", "상세설명"], [14, "5. 품질", "화면 수", ""]]);
  const dir = mkdtempSync(join(tmpdir(), "vendor-check-"));
  try {
    const file = join(dir, "references", "open-items.md"), rfp = join(dir, "발송본.md"), want = ["보내기 전에 정할 것(원고에 〈OPEN〉 으로 남은 6곳):", "- 1. 개요: 발주자 / 위탁 조건(적용 여부와 조문) / 표본 비율 / 비밀유지, 손해배상", "- 5. 품질: PER-001 성능(상세설명) / 화면 수"];
    for (let i = 0; i < 2; i += 1) assert.deepEqual(decisionLines(doc, file, rfp, ["예산: 정함"]), [...want, `줄 번호가 있는 목록(발주자만 봄, 업체에 보내지 않음): ${file}`]);
    const text = readFileSync(file, "utf8");
    assert.match(text, /발주자만 봄\. 업체에 보내지 않음\.\n원고: [^\n]*발송본\.md\n\n- 예산: 정함\n- 1\. 개요 \(3행\): 발주자\n/);
    assert.equal(text.match(/^- /gm).length, 7);
    assert.deepEqual(decisionLines("글", file, rfp)[0], "보내기 전에 정할 것: 원고에 〈OPEN〉 으로 남은 것이 없음");
    const same = [1, 2, 3, 4, 5, 6].map((n) => `| M${n} | 착수일은 〈OPEN〉 |`).join("\n"), few = "| SFR-004 | 합격선은 〈OPEN〉 |\n| SER-003 | 합격선은 〈OPEN〉 |";
    assert.equal(decisionLines(`## 7. 일정\n${same}\n${few}`, file, rfp)[1], "- 7. 일정: 착수일(6곳) / 합격선(SFR-004, SER-003)", "이름이 같은 것은 한 번만 적음");
    // 원고와 사람이 쓴 파일은 덮어쓰지 않음
    writeFileSync(rfp, doc);
    const run = (to) => spawnSync(process.execPath, [SCRIPT, "final", rfp, "--decisions", to], { encoding: "utf8" }), mine = join(dir, "내 메모.md");
    writeFileSync(mine, "내 글\n");
    for (const to of [rfp, mine]) assert.equal(run(to).status, 2, to);
    assert.deepEqual([readFileSync(rfp, "utf8"), readFileSync(mine, "utf8")], [doc, "내 글\n"]);
    const made = run(join(dir, "새.md"));
    assert.ok(existsSync(join(dir, "새.md")) && made.stdout.includes(`업체에 보내지 않음): ${join(dir, "새.md")}\n\n예산: `), made.stdout);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("금액이 없는 예산은 원고의 말을 그대로 보이고, 발주자가 정할 것을 알린다", () => {
  // 앞의 것은 세션들의 원고에 있던 줄, 뒤의 것은 보여 줄 말
  for (const [line, shown] of [
    ["- 사업 기간: 6개월 · 예산: 제안받음 (가격과 세부 일정은 제안사가 제시한다)", "예산: 제안받음 (가격과 세부 일정은 제안사가 제시한다)"],
    ["- 사업 기간: 6개월. 예산은 제안받는다.", "예산은 제안받는다"],
    ["| 예산 | 〈OPEN: 예산 결재 전. 제안사 가격 제시 후 확정〉 |", "예산 | 〈OPEN: 예산 결재 전. 제안사 가격 제시 후 확정〉"],
    ["**예산:** 미확정. 제안사는 제안 금액과 산출 내역을 제출한다.  ", "예산: 미확정"],
    ["- 예산 상한 및 재원: 협의\r\n- 사업 예산: 추후 협의", "사업 예산: 추후 협의"],
    ["- 예산: 〈OPEN: 3억 원 안팎〉. 가격은 1,000원 단위로 낸다.", "예산: 〈OPEN: 3억 원 안팎〉"],
    ["### 7.2 예산\n\n- 가격은 제안사가 제시한다.", "예산: 가격은 제안사가 제시한다"],
  ]) assert.equal(budgetLine(line), `예산: 원고에 "${shown}"라고 적혀 있고 정해진 금액은 없습니다. 업체에 금액을 밝힐지와 상한을 얼마로 할지를 보내기 전에 발주자가 정해야 합니다.`, line);
});

test("예산이 아닌 글은 예산으로 읽지 않는다", () => {
  for (const line of ["", "## 7. 일정 및 예산", "- 예산 및 비용 지급 조건", "| 가격 | 20 | 제안 가격 |", "- 최근 3년 안에 사업비 3억 원 이상을 수행한 실적", "| 단계 | 사업비 | 비고 |\n|---|---|---|\n| M1 | 30% | - |"])
    assert.match(budgetLine(line), /^예산: 원고에서 예산을 적은 글을 찾지 못했습니다\. .+정해야 합니다\.$/, line);
});

test("금액이 있는 예산은 그 금액을 보이고, 공공 입찰은 공고에 맞춰 말한다", () => {
  for (const line of ["예산: 3억 5천만 원(부가세 포함, 구축 3억 · 운영 5천만)", "추정가격: 318,181,818원", "예산: ₩350,000,000", "사업비는 3.5억 이내로 한다", "예산: 금 삼억 원", "예산 3억 원 이내", "| 사업 예산 | 350백만 원 |"])
    assert.equal(budgetLine(`- 예산: 제안받음\n${line}`), `예산: 원고에 "${line.replace(/^\| | \|$/g, "")}"라고 적혀 있습니다. 입력 자료에 있는 금액인지, 업체에 밝혀도 되는지 보내기 전에 발주자가 확인해야 합니다.`, line);
  assert.match(budgetLine("예산: 3억 원\n\n## 7\n예산: 5억 원"), /"예산: 3억 원", "예산: 5억 원"/, "서로 다른 금액은 모두 보인다");
  assert.equal(budgetLine("- 예산: 3억 원 · 계약방식: 협상에 의한 계약", "public"), '예산: 원고에 "예산: 3억 원"라고 적혀 있습니다. 입력 자료에 있는 금액인지, 공고에 적을 금액과 같은지 공고하기 전에 발주자가 확인해야 합니다.');
  assert.match(budgetLine("- 예산: 제안", "public"), /정해진 금액은 없습니다\. 사업 금액을 적을지와 얼마로 적을지를 공고하기 전에 발주자가 정해야 합니다\.$/);
});

test("개인정보 처리 위탁은 〈OPEN〉 으로 남음, 적혀 있음, 없음을 가른다", () => {
  assert.match(privacyLine("- 개인정보를 기록한다.\n- 개인정보 처리 조항: 〈OPEN: 발주자 확인〉\n- 위탁 조건: 개인정보 재위탁 금지"), /원고 2행에 〈OPEN〉 으로 남은 것이 있습니다\..+정해야 합니다\.$/);
  assert.match(privacyLine("- 위탁 조건: 개인정보 재위탁 금지"), /원고 1행에 적혀 있습니다\./);
  assert.match(privacyLine("- 개인정보 포함 여부: 〈OPEN〉"), /찾지 못했습니다\./);
});

test("고쳤다고 적은 지적은 자리와 적은 글을 원고와 견주고, 잰 것만 말한다", () => {
  const doc = "- 위탁 조항은 〈OPEN: 발주자 확인〉 - 저작권: 〈OPEN: 법무 확인〉 | 번호 | ⑤확인 방법 | ⑥산출정보 | - 권리를 발주자에게 양도한다. 오픈소스는 따로 적용한다.";
  const run = (item, places = [], brief = "지적") => judge({ no: 1, brief, places, item }, doc), bad = (...args) => run(...args).bad.join("\n");
  // 실제 세션에서 남아 있던 두 지적: 네 곳 가운데 한 곳만 바꾼 표시, 손대지 않은 열 순서
  assert.match(bad({ done: true, before: "〈OPEN: 법무 확인〉", after: "〈OPEN: 발주자 확인〉" }), /고치기 전의 글이 원고에 1곳 남음/);
  assert.match(bad({ done: true, before: "⑤확인 방법 | ⑥산출정보", after: "⑤산출정보 | ⑥관련" }), /고친 글이 원고에 없음[^]*고치기 전의 글이 원고에 1곳 남음/);
  assert.match(bad({ done: true, before: "양도한다", after: "양도한다" }), /고치기 전과 뒤가 같음/);
  // 부록을 빼라는 지적에 제목만 바꾸고 반영했다고 적은 세션
  assert.match(bad({ done: true, before: "## 부록. 발주 전 확정 항목", after: "## 부록. 확정 예정 항목" }), /제목만 바꾼 것은 반영이 아님/);
  assert.match(bad({ done: true, before: "## 11. 메모", after: "## 11. 참고" }, [], "이 절을 빼야 함"), /제목만 바꾼 것은 반영이 아님/);
  assert.doesNotMatch(bad({ done: true, before: "## 7. 일정", after: "## 7. 일정 및 예산" }), /제목만/);
  assert.match(bad({ done: true }), /가리지 못함/);
  assert.match(bad({ done: false, why: " " }), /까닭\(`why`\)이 없음/);
  for (const item of [undefined, { done: null }, { done: "예" }]) assert.match(bad(item), /true 나 false/);
  assert.deepEqual(run({ done: true, before: "착수일 기준", after: "양도한다.  오픈소스는" }), { bad: [], line: '- 지적 1 「지적」: 자리를 가리지 못해, 고쳤다고 적은 글이 원고와 맞는 것만 확인함' });
  const [a, b] = [{ name: "ECR-001", same: false }, { name: "§2.3 KPI", same: true }];
  assert.deepEqual(run({ done: true }, [a]), { bad: [], line: "" }, "모두 바뀐 지적은 번호만 센다");
  assert.match(bad({ done: true }, [a, b]), /^검수 때와 글이 같은 자리 §2\.3 KPI\./);
  assert.match(run({ done: true }, [a, b]).line, /바뀐 자리 ECR-001\. 그대로인 자리 §2\.3 KPI\(까닭: 적지 않음\)$/);
  // 다른 자리에서 풀었거나 두기로 한 것은 까닭을 적으면 받고, 그 까닭을 사용자에게 보인다
  for (const kept of [{ "§2.3 KPI": "§9 에서 풀었음" }, "§9 에서 풀었음"]) assert.deepEqual(run({ done: true, kept }, [a, b]), { bad: [], line: '- 지적 1 「지적」: 바뀐 자리 ECR-001. 그대로인 자리 §2.3 KPI(까닭: §9 에서 풀었음)' });
  assert.deepEqual(run({ done: false, why: "틀의 순서를 지킴" }, [b]), { bad: [], line: '- 지적 1 「지적」: 반영하지 않음(까닭: 틀의 순서를 지킴).' });
});

test("웹 조사를 빼 달라는 말은 웹 조사가 아닌 단계의 까닭이 되지 못한다", () => {
  const ok = skippedReport(["0: 사용자가 웹 조사를 빼 달라고 함", "2단계: 발주 방식이 정해져 결정할 것이 없음"]);
  assert.deepEqual(ok, { bad: [], lines: ["건너뛴 단계:", "- 전문가 작업 방식 조사: 사용자가 웹 조사를 빼 달라고 함", "- 구조와 배점의 합의 검토: 발주 방식이 정해져 결정할 것이 없음"] });
  const no = skippedReport(["2: 웹 조사를 빼 달라고 하셔서", "9: 까닭", "그냥"]);
  assert.equal(no.bad.length, 3);
  assert.deepEqual(no.lines, ["건너뛴 단계:", "- 구조와 배점의 합의 검토: 까닭을 확인하지 못함"]);
  assert.deepEqual(skippedReport([]).lines, []);
  // 2단계의 검토자를 띄우지 않고 0, 4단계만 건너뛰었다고 답한 세션이 있음
  const none = skippedReport(["4: 웹 조사를 빼 달라고 함"], undefined, "없음"), unsure = skippedReport([], undefined, "모름");
  assert.deepEqual([none.bad.length, none.lines], [1, ["건너뛴 단계:", "- 구조와 배점의 합의 검토: 한 기록이 없음(까닭: 적지 않음)", "- 미검증 항목의 추가 조사: 웹 조사를 빼 달라고 함"]]);
  assert.deepEqual([unsure.bad, unsure.lines[1]], [[], "- 구조와 배점의 합의 검토: 검토한 에이전트의 기록을 찾지 못해, 했는지 확인하지 못함"]);
  assert.deepEqual(skippedReport(["2: 결정할 것이 없음"], undefined, "없음"), { bad: [], lines: ["건너뛴 단계:", "- 구조와 배점의 합의 검토: 결정할 것이 없음"] });
});

test("입력 자료에 없는 수치를 자리와 함께 뽑고, 자료의 수와 정당한 수는 뽑지 않는다", () => {
  const memo = "- 직원 300명, 문서 1,200건\n- 하루 질문은 2,000건쯤. 답은 5초 안에\n- 기간은 6개월\n| 동시 사용자 | 40 |\n";
  const unseen = (...lines) => unseenFigures(lines.join("\n"), memo).map((f) => `${f.text}: ${f.places.join(", ")}`);
  // 검수 지적을 고치며 자료에 없는 시험 시간을 확정으로 적고 알리지 않은 세션의 글
  assert.deepEqual(unseen("## 5. 비기능 요구사항", "| PER | PER-001 | 응답 성능 | 시험 질문 2,000건을 24시간 동안 처리하고 5초 이내를 목표로 한다. |", "## 9. 계약 조건", "| 성능 시험 | 2,000건을 24시간 동안 처리 | 5초 이내 |"), ["24시간: PER-001, 9. 계약 조건"]);
  assert.deepEqual(unseen("## 7. 일정 및 예산", "| M1 | 설계서 | 30% |", "- 하자보수는 1년", "- 가용률 99.9% 이상, 서버 3대", "- 예산은 2억 원"), ["30%: 7. 일정 및 예산", "1년: 7. 일정 및 예산", "99.9%: 7. 일정 및 예산", "3대: 7. 일정 및 예산", "2억 원: 7. 일정 및 예산"]);
  assert.deepEqual(unseen("## 2. 요구 기능", "### 2.3 주요 기능", "### 9.5 개인정보", "직원 300 명이 하루 2천 건, 동시 40명. 결함 0건, 표시율 100%, 질문 1건마다 근거를 표시", "제3자 라이선스와 제26조, 2020년 제정, 1. 원고", "시험은 〈OPEN: 예시 24시간〉, 목표는 95%(〈OPEN: 발주자 확인〉)",
    "| M1 | 3~4개월 차 |", "## 7. 일정", "| M2 | 5개월 | 시험 |", "| M1 일정 | PER-001 건 |", "## 8. 제안 평가 기준", "- 기술 40, 보안 30, 일정 20. 보통이면 50%"), []);
});

const MEMO = "- 직원 300명이 인사 규정과 휴가, 경비 처리를 묻는 챗봇\n- 문서 1,200건. 하루 질문은 2,000건쯤. 답은 5초 안에\n- 기간은 6개월\n- 앞단 보안 제품: SentryWall 7\n| 동시 사용자 | 40 |\n";
const scaleTable = (...rows) => ["## 2. 요구 기능 (Scope)", "", "### 2.2 구축 규모 (물량)", "", "| 항목 | 규모 | 비고 |", "|---|---:|---|", ...rows, "", "### 2.3 핵심 영역"].join("\n");

test("규모 표의 수는 값이 1 이어도, 단위가 무엇이어도 자료에 없으면 바꿀 줄과 함께 낸다", () => {
  const rows = (...lines) => scaleCells(scaleTable(...lines), MEMO).map((c) => [c.line, c.name, c.row]);
  // 2026-12-29 의 두 세션이 확정으로 적고 알리지 않은 칸
  assert.deepEqual(rows("| 사용자 | 약 300명 | 직원 |", "| 대화 화면 수 | 1개 | 사용자용 대화 화면 |", "| 외부 연계 | 2종 | 사내 문서 서버, 인사 정보 원천 |"), [
    [8, "대화 화면 수", "| 대화 화면 수 | 〈OPEN: 발주자 확인〉 | 사용자용 대화 화면 |"], [9, "외부 연계", "| 외부 연계 | 〈OPEN: 발주자 확인〉 | 사내 문서 서버, 인사 정보 원천 |"]]);
  assert.deepEqual(scaleCells(scaleTable("| 화면 | 2종 | |", "| 연계 | 두 곳 | |", "| 질문 | 3개 | |"), "화면은 두 가지, 질문은 세 갈래").map((c) => c.name), ["질문"], "말로 적은 수도 읽음");
  const changed = (cell) => rows(`| 것 | ${cell} | |`).map((r) => r[2].split("|")[2].trim())[0], open = "〈OPEN: 발주자 확인〉";
  for (const [cell, now] of [["1식", open], ["약 3종", open], ["**4**", `**${open}**`], ["7개", open], ["6개", open], ["한 곳", open], ["3~5개", open], ["300명, 관리자 3명", `300명, 관리자 ${open}`], ["문서 저장소 1종, 계정 체계 1종", `문서 저장소 ${open}, 계정 체계 ${open}`], ["24시간 운영", `${open} 운영`]]) assert.equal(changed(cell), now, cell);
  for (const cell of ["300명", "직원 300 명", "2천 건/일", "2,000건/일", "5초 이내", "6개월", "40명", "1,200", "〈OPEN: 1개인지 확인〉", "3종(〈OPEN: 발주자 확인〉)", "질의 1건당 5초 이내", "인사 규정, 휴가", "문서 저장소. 5절 참조, PER-001"]) assert.deepEqual(rows(`| 것 | ${cell} | 1개 |`), [], cell);
});

test("규모 표는 제목의 단계와 상관없이 바로 위 제목이나 머리 칸으로 알고, 다른 표는 보지 않는다", () => {
  const found = (...lines) => scaleCells(lines.join("\r\n"), MEMO).map((c) => c.row);
  assert.deepEqual(found("## 물량", "| 구분 | 기준 |", "|---|---|", "| 화면 | 9개 |"), ["| 화면 | 〈OPEN: 발주자 확인〉 |"]);
  assert.deepEqual(found("### 2.1 개요", "| 번호 | 항목 | 기준 규모 | 산정 |", "|---|---|---|---|", "| 1 | 화면 | 9개 | 8개 |"), ["| 1 | 화면 | 〈OPEN: 발주자 확인〉 | 8개 |"]);
  assert.deepEqual(found("### 2.2 구축 규모", "", "### 2.3 지표", "| 항목 | 값 |", "|---|---|", "| 화면 | 9개 |", "## 8. 평가 기준", "| 항목 | 사업 규모 | 배점 |", "|---|---|---|", "| 실적 | 3건 | 10 |"), []);
});

test("규모 칸을 두려면 근거를 받고, 자료의 글인지 저자의 말인지 가려 보낼 글에 적는다", () => {
  const dir = mkdtempSync(join(tmpdir(), "rfp 규모-")), memo = join(dir, "메모.md"), docx = join(dir, "자료.docx"), doc = scaleTable("| 주제 영역 | 3개 | |", "| 화면 | 1개 | |");
  try {
    writeFileSync(memo, MEMO);
    writeFileSync(docx, Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 0xff, 0xfe]));
    const none = scaleReport(doc, [memo], ["화면: <근거가 되는 자료의 글 그대로. 자료에 없으면 넣은 까닭>"]);
    assert.equal(none.bad.length, 2);
    assert.match(none.bad[1], /^8행: [^\n]*"화면: 1개"[^\n]*\n {2}\| 화면 \| 〈OPEN: 발주자 확인〉 \| \|\n[^\n]*--scale "화면: </);
    assert.match(none.lines.join("\n"), /\n- 화면: 1개 \(8행\. 근거를 적지 않음\)$/);
    assert.deepEqual(figureLines(none.rest, [memo]), [], "같은 수를 두 번 알리지 않음");
    const both = scaleReport(doc, [memo], ["주제영역: 인사 규정과 휴가, 경비 처리를 묻는 챗봇", "화면 : 대화에서 정하심"]);
    assert.deepEqual([both.bad, both.lines.slice(1)], [[], ["- 주제 영역: 3개 (7행. 저자가 근거로 든 자료의 글 인사 규정과 휴가, 경비 처리를 묻는 챗봇)", "- 화면: 1개 (8행. 자료에서 확인하지 못한 저자의 말: 대화에서 정하심)"]]);
    const lost = scaleReport(doc, [memo, docx], []);
    assert.deepEqual([lost.bad, lost.lines.length, scaleReport(doc, [docx], []).lines, scaleReport(doc, [], []).lines], [[], 3, [], []], "읽지 못한 자료가 있으면 알리기만 함");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("견주지 못한 자료는 그렇게 말하고, 받은 자료가 없거나 수치가 다 있으면 말하지 않는다", () => {
  const dir = mkdtempSync(join(tmpdir(), "rfp 수치-")), put = (name, body) => { writeFileSync(join(dir, name), body); return join(dir, name); };
  try {
    const memo = put("메모.md", "답은 5초 안에"), old = put("옛 메모.txt", Buffer.from([0xb1, 0xe2, 0xb0, 0xa3, 0x20, 0x36, 0xb0, 0xb3, 0xbf, 0xf9])), docx = put("자료.docx", Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 0xff, 0xfe])); // 옛 메모는 CP949 로 적은 "기간 6개월"
    assert.deepEqual([figureLines("기간 24시간", []), figureLines("5초, 6개월", [memo, old])], [[], []]);
    assert.deepEqual(figureLines("5초, 24시간", [memo, docx]), ["입력 자료에서 찾지 못한 수치(견준 자료: 메모.md. 읽지 못한 자료: 자료.docx). 대화에서 정하신 값이 아니면 보내기 전에 확인해 주십시오:", "- 24시간: 머리글"]);
    assert.match(figureLines("24시간", [docx, dir]).join("\n"), /^원고의 수치가 입력 자료에 있는지는 견주지 못했습니다\(글로 읽지 못한 자료: 자료\.docx, [^\n]+\)\.$/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("final 에 준 사실은 남아, 뒤의 턴에서 빼고 돌려도 같은 글이 나온다", () => {
  const dir = mkdtempSync(join(tmpdir(), "vendor-check-"));
  try {
    const rfp = join(dir, "발송본.md"), docx = join(dir, "발송본.docx"), research = join(dir, "references", "expert-practices.md");
    writeFileSync(rfp, TABLE + ALL);
    writeFileSync(docx, "x");
    const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
    const sent = (r) => /\[보낼 글\]\r?\n([^]*)\[보낼 글 끝\]/.exec(r.stdout)[1];
    // 0단계의 결과도 까닭도 없으면 걸린 줄로 알리고, 글에도 그대로 적음
    const bare = run("final", rfp, "--file", docx, "--no-review", "맡길 도구가 없음");
    assert.equal(bare.status, 1, bare.stdout);
    assert.match(bare.stdout, /^0단계의 결과 .+ 가 없음/m);
    assert.match(sent(bare), /- 전문가 작업 방식 조사: 한 기록이 없음\(까닭: 적지 않음\)/);
    const full = run("final", rfp, "--skipped", "0: 사용자가 웹 조사를 빼 달라고 함", "--skipped", "3: 절이 짧음");
    assert.equal(full.status, 0, full.stdout);
    assert.match(readFileSync(research, "utf8"), /하지 않음\. 까닭: 사용자가 웹 조사를 빼 달라고 함/);
    const again = /^\[다음 물음\].*: node "([^"]+)" final "([^"]+)"\r?$/m.exec(full.stdout);
    assert.deepEqual(again?.slice(1), [SCRIPT, rfp]);
    assert.equal(sent(run("final", again[2])), sent(full));
    for (const part of [docx, "맡길 도구가 없음", "사용자가 웹 조사를", "절이 짧음"]) assert.ok(sent(full).includes(part), part);
    // 단계 하나의 까닭을 바꿔도 다른 단계의 까닭은 남음
    const changed = sent(run("final", rfp, "--skipped", "3: 절이 셋뿐임"));
    assert.ok(changed.includes("절이 셋뿐임") && !changed.includes("절이 짧음") && changed.includes("사용자가 웹 조사를"), changed);
    // 스크립트가 적은 까닭은 조사 결과가 아니라서, 까닭을 지우면 다시 걸림. 실제 결과는 건드리지 않음
    assert.equal(run("final", rfp, "--skipped", "없음").status, 1);
    writeFileSync(research, "# 전문가 작업 방식\n결과\n");
    assert.equal(run("final", rfp).status, 0);
    assert.equal(readFileSync(research, "utf8"), "# 전문가 작업 방식\n결과\n");
    writeFileSync(research, "전문가 작업 방식 조사 못 함: 호스트 3곳이 모두 연결되지 않음\n");
    assert.match(sent(run("final", rfp)), /- 전문가 작업 방식 조사: 하지 못함\(까닭: 호스트 3곳이 모두 연결되지 않음\)/);
    writeFileSync(join(dir, "references", "vendor-check.json"), "{");
    assert.equal(run("final", rfp).status, 1, "깨진 기록은 없는 것으로 봄");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("명령 이름은 첫 인자일 때만 받고, 옛 꼴의 호출은 표지 없는 도중의 점검으로 남는다", () => {
  const dir = mkdtempSync(join(tmpdir(), "vendor-check-"));
  try {
    const rfp = join(dir, "발송본.md"), list = join(dir, "정할 것.md"), run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
    writeFileSync(rfp, TABLE + ALL);
    const late = run("--public", "final", rfp);
    assert.equal(late.status, 2);
    assert.ok(late.stdout.includes(`node "${SCRIPT}" final "--public" "${rfp}"`) || late.stdout.includes(`node "${SCRIPT}" final --public "${rfp}"`), late.stdout);
    const old = run("--findings", join(dir, "없는.json"), "--decisions", list, rfp);
    assert.equal(old.status, 0, old.stdout);
    assert.match(old.stdout, /보내기 전에 정할 것[^]*`--findings` 는 보지 않음[^]*걸린 줄 없음/);
    assert.doesNotMatch(old.stdout, /\[보낼 글/);
    assert.ok(existsSync(list));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("명령: 0 걸린 줄 없음, 1 볼 줄 있음, 2 확인하지 못함", () => {
  const dir = mkdtempSync(join(tmpdir(), "vendor-check-"));
  try {
    const run = (name, body, ...options) => { const f = join(dir, name); if (body !== undefined) writeFileSync(f, body); return spawnSync(process.execPath, [SCRIPT, ...options, f], { encoding: "utf8" }); };
    assert.equal(run("맞음.md", TABLE + ALL).status, 0);
    const open = run("공공.md", `${TABLE}\n${chapters(PUBLIC)}`, "--public");
    assert.equal(open.status, 0);
    assert.match(run("공공.md", undefined, "final", "--public").stdout, /^예산: .+ 공고하기 전에 발주자가 .+$/m);
    assert.match(run("절.md", TABLE + ALL.replace("## 3. 기술 요구사항", "")).stdout, /^문서: "기술 요구사항" 절이 없음/m);
    assert.equal(run("맞음.md", undefined, "--publc").status, 2, "모르는 옵션을 파일로 읽지 않는다");
    const bad = run("남음.md", `예산 (결재 전)\n\n${TABLE}${ALL}`);
    assert.equal(bad.status, 1);
    assert.match(bad.stdout, /^1행: 발주자의 결재 사정 "결재 전" \| 예산 \(결재 전\)$/m);
    assert.equal(run("없음.md").status, 2);
    assert.equal(run("빈.md", "\n").status, 2);
    assert.equal(run("cp949.md", Buffer.from([0xb0, 0xa1, 0x0a])).status, 2, "UTF-8 이 아니면 걸린 줄 없음이라 하지 않는다");
    assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8" }).status, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
