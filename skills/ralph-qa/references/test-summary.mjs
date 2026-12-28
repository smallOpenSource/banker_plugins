/**
 * test-summary: how many tests a run had, read from what its runner printed. test-counts.mjs reads the outputs of front-qa's
 * test command with it, ralph-qa's seat-report.mjs those of the gate `tests` on record.
 * commands/front-qa is the source; skills/ralph-qa holds a copy (scripts/sync-adapter.js).
 */
import { spawnSync } from "node:child_process";

const sum = (list) => list.reduce((n, x) => n + Number(x), 0);
const PYTEST = "(?:passed|failed|skipped|xfailed|xpassed|deselected|warnings?|errors?)";
// Each runner's summary and the total it states. null: the summary states none (tests that pytest could not collect).
const SUMMARIES = [
  [/^(\S{1,4}[ \t])tests (\d+)\r?\n(?:\1suites \d+\r?\n)?\1pass[ \t]+\d/gm, (m) => Number(m[2])], // node:test, TAP: the first, see testCounts
  [/^Tests:[ \t]+(?:\d+ [a-z]+, )*(\d+) total[ \t]*\r?$/gm, (m) => Number(m[1])], // Jest
  [/^[ \t]*Tests[ \t]{2,}\d+ [a-z][^\n]*\((\d+)\)[ \t]*\r?$/gm, (m) => Number(m[1])], // Vitest
  [new RegExp(`^(?:=+ )?(\\d+ ${PYTEST}(?:, \\d+ ${PYTEST})*|no tests ran) in \\d[\\d.]*s\\b`, "gm"),
    (m) => (/ errors?\b/.test(m[1]) ? null : sum([...m[1].matchAll(/(\d+) (?:passed|failed|skipped|xfailed|xpassed)/g)].map((x) => x[1])))],
  [/^Ran (\d+) tests? in [\d.]+s\r?$/gm, (m) => Number(m[1])], // unittest
  [/^test result: \w+\. (\d+) passed; (\d+) failed; (\d+) ignored;/gm, (m) => sum(m.slice(1, 4))], // cargo
];

// Whether what a node program writes to the pipes Node makes is lost without an error, as in the Codex Linux sandbox
// (make-evidence's spawn-piped.mjs). gate-evidence.mjs has the same function.
export function pipesLose() {
  const r = process.platform === "linux" ? spawnSync("/bin/sh", ["-c", ":"], { stdio: ["pipe", "ignore", "ignore"] }) : {};
  return r.status === 0 && r.error?.code === "EPERM";
}
// There `node --test` hears nothing from its files and takes each file for one test: 5 tests in 2 files were "tests 2", and
// a skipped one is "skipped 0". A test that fails, a file that does not load and a time out still end it with 1 (measured).
export const FILES_ONLY = "Codex 의 Linux 샌드박스 안에서 돌려 node --test 가 시험 수가 아니라 파일 수를 냄. 건너뛴 시험이 있었는지도 알 수 없음. 샌드박스 밖에서 실행하는 승인을 받아 돌리면 셈";

/** { counts } or { why } of one output text. Several summaries (workspaces, cargo) are several counts. `lost`: what pipesLose() said where it was printed. */
export function testCounts(text, lost = false) {
  const plain = String(text).replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
  const found = SUMMARIES.map(([re, total]) => [...plain.matchAll(re)].map(total)), counts = found.flat();
  if (!counts.length) return { why: "출력에서 시험 수를 적은 요약을 찾지 못함" };
  if (lost && found[0].length) return { why: FILES_ONLY };
  return counts.includes(null) ? { why: "읽지 못한 시험 파일이 있어 요약에 전체 수가 없음" } : { counts };
}

export const countText = ({ counts, why }) => (why ? `읽지 못함(${why})` : `${sum(counts)}개${counts.length > 1 ? `(요약 ${counts.length}개의 합: ${counts.join(", ")})` : ""}`);
