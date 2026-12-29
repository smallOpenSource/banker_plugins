// Tests for chain-spec.mjs. Run from the repo root: node --test skills/ultra-chain/references/chain-spec.test.mjs
import { test } from "node:test";
import { strict as assert } from "node:assert";
import { SPEC_FORM, specChecklist, specGap, specLines } from "./chain-spec.mjs";

const DUE = [
  "- 붙여 쓴 값(`--due=2026-12-31`): 오류로 거절(AC-2)", "- **되풀이**: `--due` 두 번은 오류로 거절 (AC-3). 요청은 마감일 하나를 정함",
  "- 자리: 제목 앞뒤 모두 받음(AC-1)", "- 모르는 옵션(--du 등): 지금처럼 제목(AC-1)", "- 마감이 지난 항목은 강조하지 않음"];
const spec = ({ decided = DUE, more = "", rows = "| 1 | 날짜를 문자열로 저장 | I | src/store.mjs |" } = {}) => ["# 02 명세", "사람 확인 없음", "", "## 사용자 답변 원문", "없음", "",
  "## 항목과 가정(사람이 확인하지 않음)", "| # | 결정 | 분류 | 근거 |", "|---|---|---|---|", rows, "", "## 전문가 작업 방식 적용", "- M-1 조정", "", "## 수용 기준",
  "- AC-1: `--due` 를 앞이나 뒤에 받음", "- **AC-2:** 붙여 쓴 값은 종료 2", "  자료는 그대로", "- AC-3: 되풀이는 종료 2", "",
  ...(decided ? ["## 요청 밖에서 정한 것", ...decided, ""] : []), "## 모호도 셈", "전체 3, 미해결 0", more].join("\n");
const items = (text, opts = {}) => specChecklist(text, { form: true, before: specLines(text), auto: true, ...opts });

test("a spec of the form has nothing to settle, and every line of the section goes before a person with its criterion", () => {
  assert.deepEqual(specGap(spec()), []);
  const got = items(spec());
  assert.deepEqual(got.map((c) => c.item), ["붙여 쓴 값(--due=2026-12-31): 오류로 거절(AC-2)", "되풀이: --due 두 번은 오류로 거절 (AC-3). 요청은 마감일 하나를 정함", "자리: 제목 앞뒤 모두 받음(AC-1)", "모르는 옵션(--du 등): 지금처럼 제목(AC-1)", "마감이 지난 항목은 강조하지 않음"].map((s) => `요청에 없어 정한 것: ${s}`));
  assert.deepEqual(got.map((c) => c.why), ["- AC-2: 붙여 쓴 값은 종료 2 자료는 그대로", "- AC-3: 되풀이는 종료 2", "- AC-1: --due 를 앞이나 뒤에 받음", "- AC-1: --due 를 앞이나 뒤에 받음", "수용 기준의 번호를 대지 않음"]);
  assert.deepEqual(specGap(spec().replaceAll("\n", "\r\n")), [], "a file of Windows");
  assert.deepEqual(specGap(spec({ more: "\n## 요청 (원문)\n글" })), []);
  assert.equal(specGap(spec({ more: "\n## 요청에 없는 것\n- 거절" })).length, 1);
});

test("no section, a line left out, empty or as in the form, one without a criterion that is there: each is named", () => {
  assert.match(specGap(spec({ decided: null })).join(), /^`## 요청 밖에서 정한 것` 절이 없음$/);
  assert.deepEqual(specGap(spec({ decided: ["없음"] })).map((g) => /^"([^("]+)/.exec(g)[1]), ["붙여 쓴 값", "되풀이", "자리", "모르는 옵션"]);
  assert.match(specGap(spec({ decided: [DUE[0], "- 되풀이(같은 옵션이나 값을 두 번):", DUE[2], DUE[3]] })).join(), /^"되풀이[^"]*" 줄이 없거나 비어 있음$/);
  assert.match(specGap(spec({ decided: [DUE[0], "- 되풀이: 제목으로 저장", DUE[2], DUE[3]] })).join(), /^"되풀이[^"]*" 줄이 수용 기준의 번호를 대지 않음: 제목으로 저장$/);
  assert.match(specGap(spec({ decided: [DUE[0], "- 되풀이: 거절(AC-9)", DUE[2], DUE[3]] })).join(), /번호를 대지 않음/);
  const copied = [...SPEC_FORM.matchAll(/`(- [^`]+)`/g)].map((m) => m[1]);
  assert.equal(copied.length, 4);
  assert.equal(specGap(spec({ decided: copied })).length, 4, "the form copied as it is says nothing");
});

test("a work without a new option says so in the four lines, and a person sees that in one entry", () => {
  const none = ["붙여 쓴 값", "되풀이", "자리", "모르는 옵션"].map((n) => `- ${n}: 해당 없음: 문서만 고침`);
  assert.deepEqual(specGap(spec({ decided: none })), []);
  const got = items(spec({ decided: none }));
  assert.deepEqual([got.length, got[0].item], [1, "입력의 모양 가운데 해당 없음으로 적은 것"]);
  assert.match(got[0].why, /붙여 쓴 값: 해당 없음: 문서만 고침 \/ 되풀이/);
});

// The run of 2026-12-29 on Rocky 8: the refusal of a second --due stood here and nowhere else.
test("a section the form does not have is named with its lines, and goes before a person if it stays", () => {
  const text = spec({ more: "\n## 추가 범위 결정\n\n`--due`를 두 번 준 경우도 중복 옵션으로 거부한다. 요청은 마감일 하나를 정하므로 마지막 값만 조용히 택하지 않는다.\n- AC-14: 표기\n" });
  assert.deepEqual(specGap(text), ['틀에 없는 절 "추가 범위 결정": --due를 두 번 준 경우도 중복 옵션으로 거부한다. 요청은 마감일 하나를 정하므로 마지막 값만 조용히 택하지 않는다.']);
  assert.match(items(text).at(-1).item, /^명세의 "추가 범위 결정" 절에 적은 것: --due를 두 번 준/);
  assert.equal(items(text, { form: false }).length, 5, "a run that was not told of the form is not held to it");
  assert.deepEqual(specGap(spec({ more: "\n```md\n## 예\n글\n```\n### 셈의 까닭\n글\n" })), [], "a heading in a code block or below a section begins none");
});

test("ultra-interview's own sections are of the form; what it settled without an answer goes before a person with --auto alone", () => {
  const text = spec({ more: "\n## 정한 것\n\n| # | 정한 내용 | 정한 방법 |\n|---|---|---|\n| 4 | 줄 끝에 [due] 를 붙임 | 보수적 가정 |\n\n## 가정 (사람이 확인하지 않음)\n- 숫자는 문자열\n\n## 셈\n- 0/3" });
  assert.deepEqual(specGap(text), []);
  assert.deepEqual(items(text).slice(5).map((c) => c.item), ["요청에 없어 정한 것: 4, 줄 끝에 [due] 를 붙임, 보수적 가정"]);
  assert.equal(items(text, { auto: false }).length, 5, "the user answered them");
});

test("what came after the interview's end outside the criteria is named; a criterion only with --auto, and not one the ledger told", () => {
  const before = specLines(spec());
  const later = spec({ rows: "| 1 | 날짜를 문자열로 저장 | I | src/store.mjs |\n| 16 | 다른 하이픈 토큰은 제목 | I | bin/todo.mjs |" }).replace("- AC-3: 되풀이는 종료 2", "- AC-3: 되풀이는 종료 2\n- AC-4: 하이픈 토큰은 제목");
  const added = (opts) => items(later, { before, ...opts }).slice(5).map((c) => c.item);
  assert.deepEqual(added(), ["모호성 제거가 끝난 뒤 명세에 더한 것: 16, 다른 하이픈 토큰은 제목, I, bin/todo.mjs", "모호성 제거가 끝난 뒤 묻지 않고 정한 수용 기준 AC-4"]);
  assert.equal(added({ told: ["AC-4"] }).length, 1);
  assert.equal(added({ auto: false }).length, 1, "the user approves the criteria");
  assert.equal(added({ before: null }).length, 0, "nothing is known of the end");
});

test("the list has an end, and says how much is left out", () => {
  const got = items(spec({ decided: [...DUE, ...Array.from({ length: 60 }, (_, i) => `- 정함 ${i} ${"가".repeat(400)}`)] }));
  assert.equal(got.length, 41);
  assert.match(got.at(-1).item, /25줄 더 있음/);
  assert.ok(got.every((c) => c.item.length <= 300 && c.why.length <= 500));
});
