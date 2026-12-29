// Tests for review-rules.mjs: ralph-qa's rules stay whole, front-qa's two sections are where their readers look, and a
// wrong call writes nothing. Run: node --test commands/front-qa/review-rules.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { AUTHOR_RULES, REVIEWER_RULES, withFrontQa } from "./review-rules.mjs";

const SCRIPT = fileURLToPath(new URL("./review-rules.mjs", import.meta.url));
const RULES = fileURLToPath(new URL("../../skills/ralph-qa/references/rules-for-review.md", import.meta.url));
const base = mkdtempSync(join(tmpdir(), "front-qa-rules-"));
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", cwd: base });

test("원본의 줄은 모두 남고, 검토자의 절과 계획을 쓰는 쪽의 절 끝에 하나씩 더함", () => {
  const own = readFileSync(RULES, "utf8"), to = join(base, "저장소", ".omc", "plans", "rules-for-review.md");
  for (let i = 0; i < 2; i += 1) assert.equal(run(RULES, to).status, 0);
  const text = readFileSync(to, "utf8");
  assert.equal(text.replace(REVIEWER_RULES, "").replace(AUTHOR_RULES, "").replace(/\s+/g, "\n").trim(), own.replace(/\s+/g, "\n").trim());
  const places = ["\n## 검토자\n", `\n${REVIEWER_RULES}`, "\n## 계획을 쓰고 고치는 쪽\n", `\n${AUTHOR_RULES}`].map((s) => text.indexOf(s));
  assert.ok(places[0] >= 0 && places.every((p, i) => !i || p > places[i - 1]), places.join(" "));
  assert.equal(withFrontQa(own.replace(/\n/g, "\r\n")), text, "CRLF 로 받은 원본도 같음");
});

// 2026-12-28 Rocky 8 의 실제 세션: 계획이 "모든 변경은 OrdersPage.ts 와 시험 파일 안에서 끝낸다" 라 해서, test-floor.mjs 가 시킨 상향을 critic 이 막았다.
test("TEST_FLOOR 상향은 계획에 처음부터 넣고, 값만 올린 변경은 계획에 없어도 막지 않음", () => {
  for (const said of [/scripts\/parity-gate\.sh.*게이트가 센 시험 수로 올리는 것은[^\n]*front-qa 가 정한 변경/, /그 값만 올린 변경은 계획에 없거나[^\n]*blocker 로 내지 않는다/, /위 기준대로 본다: 값을 낮춘 것[^\n]*그 파일의 다른 줄을 바꾼 것/]) assert.match(REVIEWER_RULES, said);
  for (const said of [/1회차 계획부터 그것을 넣는다/, /바꿀 파일 목록과 [^\n]*`scripts\/parity-gate\.sh`\(`TEST_FLOOR` 값만 올림\)/, /게이트 기준은 지금 값[^\n]*이 아니라/]) assert.match(AUTHOR_RULES, said);
  const command = readFileSync(new URL("../front-qa.md", import.meta.url), "utf8"), added = /```text\n([^]*?)```/.exec(command.slice(command.indexOf("인자 끝에 아래 글을")))[1];
  assert.match(added, /계획을 쓰고 고치는 쪽:[^\n]*TEST_FLOOR 가 있으면 그 값의 상향을 바꿀 파일 목록과 게이트 기준에 처음부터 넣는다/);
});

test("잘못 부르거나 읽을 수 없으면 쓰지 않고 2 로 끝남", () => {
  const to = join(base, "x", "rules-for-review.md"), other = join(base, "other.md");
  writeFileSync(other, "# 다른 글\n");
  for (const args of [[], [RULES], [RULES, to, "더"], [join(base, "없음.md"), to], [other, to]]) {
    const r = run(...args);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.ok(!existsSync(to));
  }
});
