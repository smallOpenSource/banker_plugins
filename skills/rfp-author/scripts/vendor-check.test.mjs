// vendor-check.mjs: 발송본에 남은 내부 말과 빈 검수 표를 잡고, 비슷한 정상 말은 잡지 않는지 본다. 배포에는 들지 않는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { problemsOf } from "./vendor-check.mjs";

const SCRIPT = fileURLToPath(new URL("./vendor-check.mjs", import.meta.url));
const TABLE = "| 산출물 | 검수 방법 | 합격 조건 |\n|---|---|---|\n| 질의응답 기능 | 합의한 질문 묶음으로 시험 | 정답 비율 〈OPEN: 발주자 확인〉 이상 |\n";
const whys = (text) => problemsOf(`${text}\n\n${TABLE}`).map((p) => p.why);

test("실제 세션의 발송본에 남았던 내부 말을 줄마다 잡는다", () => {
  for (const line of [
    "| 기능 | SFR-001 | 화면 | DAR-001 | 메모의 사업 목적 |",
    "| 관리 | PMR-001 | 진척 보고 | 전체 요구사항 | 사용자 지정 6개월 |",
    "- 예산: 〈OPEN: 발주자 확인〉 (결재 전)",
    "| 예산 | 〈OPEN: 발주자 확인 - 예산 미승인〉 |",
    "- 개인정보: 〈OPEN: 법무팀 검토 중, 조항 확정 후 반영〉",
    "개인정보 조항은 법무팀이 보는 중이다.",
    "근거: docs/spec.md:120", "서버 10.0.0.12 에 배포", "출처: compliance §1", "〔`<핵심 기능 1>`〕", "사업 개요 — 챗봇",
  ]) assert.equal(whys(line).length, 1, line);
});

test("비슷하지만 요건인 말은 잡지 않는다", () => {
  for (const line of [
    "메모리 사용량을 기록한다.", "사용자 지정 대시보드를 제공한다.", "사용자 요청을 기록한다.", "미승인 사용자의 접근을 막는다.",
    "전자결재 전송 이력을 남긴다.", "검토 중복을 막는다.", "OpenAPI 3.1 명세, TLS 1.3", "응답 5초 이내, 09:00 부터 18:00 까지",
  ]) assert.deepEqual(whys(line), [], line);
});

test("검수 표가 없거나, 산출물이 없거나, 칸이 비면 잡는다", () => {
  assert.match(problemsOf("- 검수: 산출물별 검수 기준을 명시하고 단계별 검수를 수행한다.")[0].why, /표가 없음/);
  assert.match(problemsOf("| 산출물 | 검수 방법 | 합격 조건 |\n|---|---|---|\n")[0].why, /하나도 없음/);
  const found = problemsOf(`${TABLE}| 운영 문서 | 문서대로 설치 | - |\n| 소스 코드 | | 오류 0건 |\n`);
  assert.deepEqual(found.map((p) => [p.line, p.why]), [[4, "검수 표의 빈 칸: 합격 조건"], [5, "검수 표의 빈 칸: 검수 방법"]]);
  assert.deepEqual(problemsOf(`| **산출물** | 단계 | **검수 방법** | **합격 조건** |\r\n|---|---|---|---|\r\n| 소스 | M1 | 빌드 | 오류 0건 |\r\n`), []);
});

test("골격의 검수 표를 그대로 두면 채우지 않은 자리로 잡힌다", () => {
  const found = problemsOf(readFileSync(new URL("../templates/rfp-skeleton.md", import.meta.url), "utf8"));
  assert.ok(found.some((p) => /채우지 않은 자리/.test(p.why)));
  assert.ok(!found.some((p) => /표가 없음|하나도 없음/.test(p.why)), "골격에 검수 표가 있어야 한다");
});

test("명령: 0 걸린 줄 없음, 1 볼 줄 있음, 2 확인하지 못함", () => {
  const dir = mkdtempSync(join(tmpdir(), "vendor-check-"));
  try {
    const run = (name, body) => { const f = join(dir, name); if (body !== undefined) writeFileSync(f, body); return spawnSync(process.execPath, [SCRIPT, f], { encoding: "utf8" }); };
    assert.equal(run("맞음.md", TABLE).status, 0);
    const bad = run("남음.md", `예산 (결재 전)\n\n${TABLE}`);
    assert.equal(bad.status, 1);
    assert.match(bad.stdout, /^1행: 발주자의 결재 사정 "결재 전" \| 예산 \(결재 전\)$/m);
    assert.equal(run("없음.md").status, 2);
    assert.equal(run("빈.md", "\n").status, 2);
    assert.equal(run("cp949.md", Buffer.from([0xb0, 0xa1, 0x0a])).status, 2, "UTF-8 이 아니면 걸린 줄 없음이라 하지 않는다");
    assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8" }).status, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
