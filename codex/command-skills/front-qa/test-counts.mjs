/**
 * test-counts: how many tests the repo had before the run and has now, read from what its own test command printed.
 * test-floor.mjs calls it: with --before while the code is still as it was, and then at each check of the floor.
 *
 * The report used to take both numbers from the model. A run of all-in-one gave the 7 tests of the middle of its work as
 * the number before it, which was 1. Now the time and the tree are looked at here, and a number that cannot be read is said to be unread.
 * The reading of the summaries is ralph-qa's (seat-report.mjs).
 * Kept in <plans>/test-floor/counts.json: { command, before, now }, each { at, counts } or { at, why }.
 */
import { spawnSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RULES, baseOf, changedAt, lastChange } from "./ralph-signoff.mjs";

const LIMIT = 30 * 60 * 1000;

const sum = (list) => list.reduce((n, x) => n + Number(x), 0);
const PYTEST = "(?:passed|failed|skipped|xfailed|xpassed|deselected|warnings?|errors?)";
// Each runner's summary and the total it states. null: the summary states none (tests that pytest could not collect).
const SUMMARIES = [
  [/^(\S{1,4}[ \t])tests (\d+)\r?\n(?:\1suites \d+\r?\n)?\1pass[ \t]+\d/gm, (m) => Number(m[2])], // node:test, TAP
  [/^Tests:[ \t]+(?:\d+ [a-z]+, )*(\d+) total[ \t]*\r?$/gm, (m) => Number(m[1])], // Jest
  [/^[ \t]*Tests[ \t]{2,}\d+ [a-z][^\n]*\((\d+)\)[ \t]*\r?$/gm, (m) => Number(m[1])], // Vitest
  [new RegExp(`^(?:=+ )?(\\d+ ${PYTEST}(?:, \\d+ ${PYTEST})*|no tests ran) in \\d[\\d.]*s\\b`, "gm"),
    (m) => (/ errors?\b/.test(m[1]) ? null : sum([...m[1].matchAll(/(\d+) (?:passed|failed|skipped|xfailed|xpassed)/g)].map((x) => x[1])))],
  [/^Ran (\d+) tests? in [\d.]+s\r?$/gm, (m) => Number(m[1])], // unittest
  [/^test result: \w+\. (\d+) passed; (\d+) failed; (\d+) ignored;/gm, (m) => sum(m.slice(1, 4))], // cargo
];

// { counts } or { why } of one output text. Several summaries (workspaces, cargo) are several counts.
export function testCounts(text, summaries = SUMMARIES) {
  const plain = String(text).replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
  const counts = summaries.flatMap(([re, total]) => [...plain.matchAll(re)].map(total));
  if (!counts.length) return { why: "출력에서 시험 수를 적은 요약을 찾지 못함" };
  return counts.includes(null) ? { why: "읽지 못한 시험 파일이 있어 요약에 전체 수가 없음" } : { counts };
}
const countText = ({ counts, why }) => (why ? `읽지 못함(${why})` : `${sum(counts)}개${counts.length > 1 ? `(요약 ${counts.length}개의 합: ${counts.join(", ")})` : ""}`);

/** The folder of the records. Git ignores it by its own .gitignore: a file git sees would make the gate records of Codex's ralph stale. */
export function ownFolder(plans) {
  const dir = join(plans, "test-floor");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, ".gitignore"), "*\n");
  return dir;
}

const startOf = (plans) => changedAt(join(plans, RULES)); // the run began when it copied its review rules
function kept(plans) {
  try {
    const r = JSON.parse(readFileSync(join(plans, "test-floor", "counts.json"), "utf8"));
    return r.before.at >= startOf(plans) ? r : null;
  } catch { return null; }
}
const keep = (plans, record) => writeFileSync(join(ownFolder(plans), "counts.json"), `${JSON.stringify(record, null, 2)}\n`);

// Whether what a node program writes to a pipe of Node's is lost without an error, as in the Codex Linux sandbox (spawn-piped.mjs).
function pipesLose() {
  const r = process.platform === "linux" ? spawnSync("/bin/sh", ["-c", ":"], { stdio: ["pipe", "ignore", "ignore"] }) : {};
  return r.status === 0 && r.error?.code === "EPERM";
}
/** testCounts, but not the number node:test gives there: `node --test` hears nothing from its files and takes each for one test. */
export function countsThere(text, lose = pipesLose) {
  const read = testCounts(text), fromNode = read.counts && testCounts(text, SUMMARIES.slice(0, 1)).counts;
  return fromNode && lose() ? { why: "이 샌드박스에서는 node --test 가 시험 수가 아니라 파일 수를 냄. 샌드박스 밖에서 실행하는 승인을 받아 같은 명령을 다시 돌리면 셈" } : read;
}

// The output goes to files, for the pipes of that sandbox. One file each, so that a line of the one never starts in the middle of the other's.
function count(repo, plans, command) {
  const files = ["out.md", "err.md"].map((f) => join(ownFolder(plans), f)), fds = files.map((f) => openSync(f, "w", 0o600));
  try {
    const r = spawnSync(command, { cwd: repo, shell: true, windowsHide: true, timeout: LIMIT, stdio: ["ignore", ...fds] });
    if (r.error) throw r.error;
    return { ...countsThere(files.map((f) => readFileSync(f, "utf8")).join("\n")), at: Date.now() };
  } catch (e) {
    return { why: `시험 명령을 끝까지 돌리지 못함(${e.code || e.message})`, at: Date.now() };
  } finally {
    fds.forEach((fd) => closeSync(fd));
    files.forEach((f) => { try { unlinkSync(f); } catch { /* held by what the command left running: written over next time */ } });
  }
}

// Why the tree is not known to be the one before the run, or "".
function notBefore(repo, since) {
  const base = baseOf(repo, "", since), change = lastChange(repo, base, true);
  if (!base) return "고치기 전 커밋이 없어 고치기 전의 코드인지 알 수 없음";
  return change?.at >= since ? `코드를 고친 뒤에 처음 셈: ${change.file}` : "";
}

/** The count before the run. One that is there is kept: by a second call the code may have changed. */
export function countBefore(repo, plans, command) {
  const since = startOf(plans), old = kept(plans);
  if (!since) return [`검토 기준(${RULES})을 먼저 씀. 그 뒤, 코드를 고치기 전에 셈`, 2];
  if (old?.before.counts) return [`고치기 전 시험 수는 이미 셈: ${countText(old.before)}(${old.command})`, 0];
  const why = notBefore(repo, since), before = why ? { why, at: Date.now() } : count(repo, plans, command);
  keep(plans, { command, before });
  return [`고치기 전 시험 수: ${countText(before)}(${command}). 지금 수는 검토자를 부르기 전에 돌리는 test-floor.mjs 가 같은 명령으로 셈`, 0];
}

/** The count now, by the command given before the run. "" when none was. */
export function countNow(repo, plans) {
  const r = kept(plans);
  if (!r) return "";
  const now = count(repo, plans, r.command);
  keep(plans, { ...r, now });
  return `지금 시험 수: ${countText(now)}(${r.command})`;
}

/** The line of the report. `change`: the newest change to a file of the run, { file, at (ms) }. */
export function countLine(plans, change) {
  const r = kept(plans);
  if (!r) return "시험 수: 읽지 못함(고치기 전에 세지 않음)";
  const now = !r.now ? { why: "고친 뒤에 세지 않음" } : change?.at > r.now.at ? { why: `센 뒤에 바뀐 파일이 있음: ${change.file}` } : r.now;
  return `시험 수: 고치기 전 ${countText(r.before)}, 지금 ${countText(now)}(\`${r.command}\` 의 출력에서 읽음)`;
}
