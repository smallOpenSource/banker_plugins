// Tests for test-summary.mjs, the source of ralph-qa's copy too.
// Run: node --test commands/front-qa/test-summary.test.mjs
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { pipesLose as recorded } from "../../skills/ralph-qa/references/gate-evidence.mjs";
import { FILES_ONLY, pipesLose, testCounts } from "./test-summary.mjs";

test("시험 실행기마다 그 요약의 전체 수만 읽음", () => {
  for (const [text, counts] of [
    ["ℹ tests 12\nℹ suites 2\nℹ pass 11\nℹ fail 1", [12]],
    ["\x1b[34mℹ tests 3\x1b[39m\r\n\x1b[34mℹ suites 0\x1b[39m\r\n\x1b[34mℹ pass 3\x1b[39m\r\n", [3]],
    ["# tests 5\n# pass 5\n# fail 0", [5]],
    ["Test Suites: 2 passed, 2 total\nTests:       1 failed, 2 skipped, 8 passed, 11 total\n", [11]],
    [" Test Files  2 passed (2)\n      Tests  1 failed | 8 passed (9)\n", [9]],
    ["==== 1 failed, 4 passed, 2 skipped, 1 xfailed, 3 warnings in 0.12s ====", [8]],
    ["2 passed, 1 deselected in 0.01s\n", [2]], ["==== no tests ran in 0.01s ====", [0]],
    ["Ran 6 tests in 0.003s\n\nOK\n", [6]],
    ["test result: ok. 3 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out\ntest result: FAILED. 1 passed; 1 failed; 0 ignored;", [4, 2]],
  ]) assert.deepEqual(testCounts(text), { counts }, text);
  for (const text of ["", "....", "tests 12", "ℹ tests 12", "we ran tests 5 times\nall pass 5", "ok  \texample.com/x\t0.01s", "  5 passing (3ms)"]) assert.match(testCounts(text).why, /요약을 찾지 못함/, text);
  assert.match(testCounts("==== 3 passed, 1 error in 0.10s ====").why, /전체 수가 없음/);
  // Codex 의 Linux 샌드박스: node --test 가 시험 5개를 파일 수 2 로 냄(실측). 제 프로세스에서 세는 실행기의 수는 맞음
  const node = "ℹ tests 2\nℹ suites 0\nℹ pass 2", jest = "Tests:       4 passed, 4 total\n";
  for (const text of [node, `${jest}${node}`]) assert.deepEqual(testCounts(text, true), { why: FILES_ONLY });
  assert.deepEqual([testCounts(node), testCounts(jest, true)], [{ counts: [2] }, { counts: [4] }]);
});

test("샌드박스인지 묻는 함수는 게이트 기록을 쓰는 gate-evidence.mjs 의 것과 같음", () => {
  assert.equal(String(pipesLose), String(recorded));
  assert.equal(typeof pipesLose(), "boolean");
});
