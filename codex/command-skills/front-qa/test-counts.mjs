/**
 * test-counts: how many tests the repo had before the run and has now, read from what its own test command printed.
 * test-floor.mjs calls it: with --before while the code is still as it was, and then at each check of the floor.
 *
 * The report used to take both numbers from the model. A run of all-in-one gave the 7 tests of the middle of its work as
 * the number before it, which was 1. Now the time and the tree are looked at here, and a number that cannot be read is said to be unread.
 * test-summary.mjs reads the summaries.
 * Kept in <plans>/test-floor/counts.json: { command, before, now }, each { at, counts } or { at, why }.
 */
import { spawnSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RULES, baseOf, changedAt, lastChange } from "./ralph-signoff.mjs";
import { countText, pipesLose, testCounts } from "./test-summary.mjs";

const LIMIT = 30 * 60 * 1000;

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

// The output goes to files: in the Codex Linux sandbox a pipe of Node's loses what a node program writes to it (pipesLose). One file each, so that a line of the one never starts in the middle of the other's.
function count(repo, plans, command) {
  const files = ["out.md", "err.md"].map((f) => join(ownFolder(plans), f)), fds = files.map((f) => openSync(f, "w", 0o600));
  try {
    const r = spawnSync(command, { cwd: repo, shell: true, windowsHide: true, timeout: LIMIT, stdio: ["ignore", ...fds] });
    if (r.error) throw r.error;
    return { ...testCounts(files.map((f) => readFileSync(f, "utf8")).join("\n"), pipesLose()), at: Date.now() };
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
