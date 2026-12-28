// vendor-check.mjs: 발송본에 빠진 절, 남은 내부 말, 빈 검수 표를 잡고, 비슷한 정상 말은 잡지 않는지 본다. 배포에는 들지 않는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { budgetLine, decisionLines, findingsOf, openItems, openLine, privacyLine, problemsOf } from "./vendor-check.mjs";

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

test("〈OPEN〉 은 문단과 표의 칸을 모두 센다", () => {
  assert.equal(openLine("기한 〈OPEN: 발주자 확인〉\r\n\r\n| 화면 | 〈OPEN: 발주자 확인〉 | 〈OPEN〉% |\r\n|---|---|---|\r\n- 근거 〈OPEN: 법무 확인〉"), "〈OPEN〉 표시 4곳(그 가운데 표의 칸 2곳)");
  assert.equal(openLine("OPEN 소스"), "〈OPEN〉 표시 0곳(그 가운데 표의 칸 0곳)");
});

test("〈OPEN〉 마다 절과 이름을 뽑고, 발주자만 볼 파일에 써서 그 경로를 낸다", () => {
  assert.deepEqual(openItems("〈OPEN〉 표시는 발주자가 확정할 항목이다.\n| 번호 | 요구사항 |\n|---|---|\n| SFR-004 | 권한을 지킨다. 체계는 〈OPEN: 발주자 확인〉이다. |").map((i) => i.name), ["SFR-004(요구사항)"]);
  const doc = "# RFP\n## 1. 개요\n- 사업명: 챗봇 · 발주자: 〈OPEN: 발주자 확인〉\n- 위탁 조건은 〈OPEN: 적용 여부와 조문 발주자 확정〉이다. 표본 비율은 〈OPEN〉으로 둔다.\n- 비밀유지, 손해배상. 〈OPEN: 발주자 확정〉\n\n## 5. 품질\n| ①분류 | ②고유번호 | ③명칭 | ④상세설명(되어야 할 결과) |\n|---|---|---|---|\n| PER | PER-001 | 성능 | 〈OPEN: 발주자 확인〉초 |\n\n| 항목 | 규모 | 비고 |\n|---|---|---|\n| 화면 수 | 12 | 〈OPEN〉 |\n";
  assert.deepEqual(openItems(doc).map((i) => [i.line, i.section, i.name]), [[3, "1. 개요", "발주자"], [4, "1. 개요", "위탁 조건(적용 여부와 조문)"], [4, "1. 개요", "표본 비율"], [5, "1. 개요", "비밀유지, 손해배상"], [10, "5. 품질", "PER-001 성능(상세설명)"], [14, "5. 품질", "화면 수"]]);
  const dir = mkdtempSync(join(tmpdir(), "vendor-check-"));
  try {
    const file = join(dir, "references", "open-items.md"), rfp = join(dir, "발송본.md"), want = ["보내기 전에 정할 것(원고에 〈OPEN〉 으로 남은 것):", "- 1. 개요: 발주자, 위탁 조건(적용 여부와 조문), 표본 비율, 비밀유지, 손해배상", "- 5. 품질: PER-001 성능(상세설명), 화면 수"];
    for (let i = 0; i < 2; i += 1) assert.deepEqual(decisionLines(doc, file, rfp, ["예산: 정함"]), [...want, `정할 것의 목록 파일(발주자만 봄, 업체에 보내지 않음): ${file}`]);
    const text = readFileSync(file, "utf8");
    assert.match(text, /발주자만 봄\. 업체에 보내지 않음\.\n원고: [^\n]*발송본\.md\n\n- 예산: 정함\n- 1\. 개요 \(3행\): 발주자\n/);
    assert.equal(text.match(/^- /gm).length, 7);
    assert.deepEqual(decisionLines(doc, undefined, rfp), [...want, "정할 것의 목록 파일: 쓰지 않음(`--decisions` 없이 돌림)"]);
    assert.deepEqual(decisionLines("글", undefined, rfp)[0], "보내기 전에 정할 것: 원고에 〈OPEN〉 으로 남은 것이 없음");
    // 원고와 사람이 쓴 파일은 덮어쓰지 않음
    writeFileSync(rfp, doc);
    const run = (to) => spawnSync(process.execPath, [SCRIPT, "--decisions", to, rfp], { encoding: "utf8" }), mine = join(dir, "내 메모.md");
    writeFileSync(mine, "내 글\n");
    for (const to of [rfp, mine]) assert.equal(run(to).status, 2, to);
    assert.deepEqual([readFileSync(rfp, "utf8"), readFileSync(mine, "utf8")], [doc, "내 글\n"]);
    const made = run(join(dir, "새.md"));
    assert.ok(existsSync(join(dir, "새.md")) && made.stdout.includes(`업체에 보내지 않음): ${join(dir, "새.md")}\n예산: `), made.stdout);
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

test("반영했다고 적은 지적을 원고와 견주고, 맞지 않으면 수를 내지 않는다", () => {
  const doc = "- 위탁 조항은 〈OPEN: 발주자 확인〉\n- 저작권: 〈OPEN: 법무 확인〉\n| 번호 | ⑤확인 방법 | ⑥산출정보 |\n- 권리를 발주자에게 양도한다. 오픈소스는 따로 적용한다.\n";
  const check = (...items) => findingsOf({ total: items.length, items: items.map((item, i) => ({ no: i + 1, what: "지적", ...item })) }, doc);
  const bad = (item) => check(item).bad.join("\n");
  // 실제 세션에서 남아 있던 두 지적: 네 곳 가운데 한 곳만 바꾼 표시, 손대지 않은 열 순서
  assert.match(bad({ done: true, before: "〈OPEN: 법무 확인〉", after: "〈OPEN: 발주자 확인〉" }), /검수 지적 1: 고치기 전의 글이 원고에 1곳 남음/);
  assert.match(bad({ done: true, before: "⑤확인 방법 | ⑥산출정보", after: "⑤산출정보 | ⑥관련" }), /고친 글이 원고에 없음[^]*고치기 전의 글이 원고에 1곳 남음/);
  assert.match(bad({ done: true, before: "양도한다", after: "양도한다" }), /고치기 전과 뒤가 같음/);
  assert.match(bad({ done: true }), /있어야 반영을 확인함/);
  // 부록을 빼라는 지적에 제목만 바꾸고 반영했다고 적은 세션
  assert.match(bad({ what: "부록 제목이 내부 확인처럼 읽힘", done: true, before: "## 부록. 발주 전 확정 항목", after: "## 부록. 확정 예정 항목" }), /제목만 바꾼 것은 반영이 아님/);
  assert.match(bad({ what: "이 절을 빼야 함", done: true, before: "## 11. 메모", after: "## 11. 참고" }), /제목만 바꾼 것은 반영이 아님/);
  assert.doesNotMatch(bad({ what: "7절의 이름이 틀과 다름", done: true, before: "## 7. 일정", after: "## 7. 일정 및 예산" }), /제목만/);
  assert.match(bad({ done: false, why: " " }), /까닭\(`why`\)이 없음/);
  assert.match(bad({ done: "예" }), /true 나 false/);
  assert.deepEqual(check({ done: true, before: "〈OPEN: 법무 확인〉", after: "〈OPEN: 발주자 확인〉" }).lines, ["검수 지적의 반영: 기록이 원고와 맞지 않아 세지 않음"]);
  assert.deepEqual(check({ done: true, before: "양도한다.", after: ["양도한다.  오픈소스는 따로 적용한다."] }, { done: true, before: ["착수일 기준"] }, { done: true, after: "오픈소스는" }, { done: false, what: "열 순서", why: "틀의 순서를 지킴" }),
    { bad: [], lines: ["검수 지적 4건: 반영 3건, 반영 안 함 1건", "반영하지 않은 지적 4: 열 순서 (까닭: 틀의 순서를 지킴)"] });
});

test("기록에서 빠지거나 겹치거나 범위 밖인 지적 번호를 알린다", () => {
  const item = (no) => ({ no, what: "지적", done: false, why: "까닭" });
  assert.deepEqual(findingsOf({ total: 3, items: [item(1), item(1), item(4)] }, "글").bad, ["검수 지적 2: 기록이 없음", "검수 지적 3: 기록이 없음", "검수 지적 1: 번호가 겹치거나 1부터 3 사이가 아님", "검수 지적 4: 번호가 겹치거나 1부터 3 사이가 아님"]);
  assert.deepEqual(findingsOf({ total: 0, items: [] }, "글"), { bad: [], lines: ["검수 지적 0건: 반영 0건, 반영 안 함 0건"] });
  assert.throws(() => findingsOf({ items: [] }, "글"), /total/);
});

test("명령: 검수 지적까지 보고, 답에 옮길 줄을 종료 0 과 1 에서 모두 낸다", () => {
  const dir = mkdtempSync(join(tmpdir(), "vendor-check-"));
  try {
    const at = (name, body) => { const f = join(dir, name); writeFileSync(f, body); return f; };
    const run = (...args) => { const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" }); return [r.status, r.stdout]; };
    const doc = at("발송본.md", TABLE + ALL), one = (item) => JSON.stringify({ total: 1, items: [{ no: 1, what: "지적", ...item }] });
    const done = at("반영.json", `\ufeff${one({ done: true, after: "합의한 질문 묶음으로 시험" })}`), left = at("남음.json", one({ done: true, before: "질의응답 기능" }));
    let [status, out] = run(doc);
    assert.equal(status, 0);
    assert.match(out, /\n답에 그대로 옮길 줄:\n〈OPEN〉 표시 1곳\(그 가운데 표의 칸 1곳\)\n보내기 전에 정할 것\(.+\):\n- 머리글: 질의응답 기능\(합격 조건\)\n정할 것의 목록 파일: 쓰지 않음.+\n예산: .+ 보내기 전에 발주자가 .+\n개인정보 처리 위탁: .+\n검수 지적의 반영: 확인하지 않음/);
    [status, out] = run("--findings", done, doc);
    assert.equal(status, 0);
    assert.match(out, /검수 지적 1건: 반영 1건, 반영 안 함 0건\n\n\[마지막 답\] [^\n]*부록[^\n]*\n$/);
    assert.equal(run("--public", "--findings", done, at("공공.md", `${TABLE}\n${chapters(PUBLIC)}`))[0], 0);
    [status, out] = run("--findings", left, doc);
    assert.equal(status, 1);
    assert.match(out, /검수 지적 1: 고치기 전의 글이 원고에 1곳 남음[^]*〈OPEN〉 표시 1곳[^]*맞지 않아 세지 않음\n\n\[마지막 답\] /);
    assert.doesNotMatch(out, /반영 \d+건/);
    for (const body of ["{", "null", "[]"]) assert.equal(run("--findings", at("깨짐.json", body), doc)[0], 2, body);
    for (const args of [["--findings", join(dir, "없음.json"), doc], ["--findings", doc], ["--decisions", doc], ["--findings", "--public", doc], [doc, doc]]) assert.equal(run(...args)[0], 2, args.join(" "));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("명령: 0 걸린 줄 없음, 1 볼 줄 있음, 2 확인하지 못함", () => {
  const dir = mkdtempSync(join(tmpdir(), "vendor-check-"));
  try {
    const run = (name, body, ...options) => { const f = join(dir, name); if (body !== undefined) writeFileSync(f, body); return spawnSync(process.execPath, [SCRIPT, ...options, f], { encoding: "utf8" }); };
    assert.equal(run("맞음.md", TABLE + ALL).status, 0);
    const open = run("공공.md", `${TABLE}\n${chapters(PUBLIC)}`, "--public");
    assert.equal(open.status, 0);
    assert.match(open.stdout, /^예산: .+ 공고하기 전에 발주자가 .+$/m);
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
