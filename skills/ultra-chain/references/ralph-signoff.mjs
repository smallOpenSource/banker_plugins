#!/usr/bin/env node
/**
 * ralph-signoff: writes a reviewer's approval into the PRD of OMC's ralph (Claude Code), from the record of that reviewer.
 *
 *   node ralph-signoff.mjs <repo>
 *
 * `omc ralph closeout` wants `architectVerified` on every story. OMC sets it from a Stop hook, one story per stop, and
 * only for an Architect that answered the hook's own request, so a reviewer a skill asks itself never counts. This sets
 * it when the last reviewer since ralph started approved (review-records.mjs) and no file of the run changed after that
 * answer. Nothing else sets it: without that record the PRD stays as it is, and the skill's report says so.
 * Exit: 0 signed, 1 not signed and why, 2 a wrong call.
 *
 * The other exports are what a report asks about the run: the files changed since a commit, whether the last approval
 * still holds, and whether ralph is still on (its Stop hook then turns every last answer back).
 * front-qa's copy is the source; skills/ralph-qa and skills/visual-ralph hold copies (scripts/sync-adapter.js).
 */
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { approved, readReviews, watchLines } from "./review-records.mjs";

export const RULES = "rules-for-review.md";
const STALE = 2 * 60 * 60 * 1000; // OMC's Stop hook lets a state go that nobody touched for this long

// git's answer in the repo, or null. No stdin: the Codex sandbox on Linux gives a child none it can read.
export function git(repo, ...args) {
  const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", windowsHide: true, maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "ignore"] });
  return r.status === 0 ? r.stdout : null;
}

export const changedAt = (file) => { try { const s = statSync(file); return Math.max(s.ctimeMs, s.mtimeMs); } catch { return 0; } };

// The commit the run started from: the last one before `since` (ms), unless `told` names it.
export function baseOf(repo, told, since) {
  const commit = told ? git(repo, "rev-parse", "--verify", "--quiet", `${told}^{commit}`) : since && git(repo, "rev-list", "-1", `--before=${Math.floor(since / 1000)}`, "HEAD");
  return commit?.trim().slice(0, 12) || null;
}

/**
 * The newest change to a file of the run, from the commit `base` to the work tree: { file, at (ms) } or null. A file that
 * is gone has the time of its folder. `fresh` adds the files git does not track yet; a gate may write such files too.
 */
export function lastChange(repo, base, fresh = false) {
  if (!base) return null;
  const names = (...args) => (git(repo, ...args) || "").split("\0").filter(Boolean);
  const files = names("diff", "--name-only", "--relative", "-z", base).filter((f) => !/^\.om[cx]\//.test(f))
    .concat(fresh ? names("ls-files", "--others", "--exclude-standard", "-z").filter((f) => !/^\.[^/]+\//.test(f)) : []);
  const timeOf = (path) => (existsSync(path) ? statSync(path).mtimeMs : timeOf(dirname(path)));
  return files.map((file) => ({ file, at: timeOf(join(repo, file)) })).sort((a, b) => b.at - a.at)[0] || null;
}

// What is wrong with the last answer of the code's reviewers, or "". An approval is of the code as it was then.
export function lastProblem(last, change) {
  if (!last) return "구현을 본 검토자가 없음. 구현 검토부터 받음";
  const said = last.held || last.verdict;
  if (said && !approved(said)) return `구현을 본 마지막 판정이 승인이 아님(${last.by}: "${said}"). 고칠 것을 고치고 검토를 다시 받음`;
  return change && change.at > last.at ? `마지막 승인(${last.by}) 뒤에 바뀐 파일이 있음: ${change.file}. 검토자에게 지금 코드를 다시 보임` : "";
}

const readJson = (file) => { try { return JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")); } catch { return null; } };
const sessionDir = (repo, env) => (/^[\w-]{4,100}$/.test(env.CLAUDE_CODE_SESSION_ID || "") ? join(repo, ".omc", "state", "sessions", env.CLAUDE_CODE_SESSION_ID) : "");

/** Whether OMC's ralph is still on in this session, so that its Stop hook would turn the last answer back. */
export function ralphOn(repo, env) {
  const dir = sessionDir(repo, env), s = dir && readJson(join(dir, "ralph-state.json"));
  const touched = s ? Math.max(...[s.last_checked_at, s.updated_at, s.started_at].map((t) => Date.parse(t) || 0)) : 0;
  return s?.active === true && Date.now() - touched < STALE;
}

// Why cancel gets no arguments: its text holds a shell function with "$1". Claude Code puts the second word of the
// arguments there, which breaks the function, and then does not add the arguments at the end of the text.
const BARE = "인자 없이(인자는 cancel 본문의 `$1` 자리에 들어가 그 명령을 깨뜨리고, 끝에 남지도 않는다)";

/** What a report says instead of its text while ralph is on. `command`: what gives that text once ralph is off. */
export const cancelFirst = (command) => `아직 보내지 않음: ralph 가 켜져 있어 지금 답을 내면 OMC 의 Stop 훅이 막고, 그 뒤의 정리 글이 마지막 답이 된다.
다음 할 일: ralph 의 남은 마무리(검토 승인 기록, closeout)가 있으면 먼저 하고, \`/oh-my-claudecode:cancel\` 을 ${BARE} 부른다(안 되면 \`--force\` 만 준다).
cancel 의 본문은 길지만 그것이 할 일은 이 세션의 ralph 상태를 지우는 것뿐이다. 지운 다음에 남은 일은 아래 하나다. 보고를 손으로 쓰거나 정리 글을 답으로 내지 않고, 같은 턴에서 실행해 나온 글을 마지막 답으로 보낸다.
${command}`;

// When ralph started in this session (ms), or 0. An OMC before 5.29 wrote another name.
function startOf(dir) {
  return ["ralph-state.json", "ralph.json"].map((n) => Date.parse(readJson(join(dir, n))?.started_at) || 0).find(Boolean) || 0;
}

// Where OMC looks for the PRD, in its order.
function prdOf(repo, dir) {
  const file = [join(dir, "prd.json"), join(repo, "prd.json"), join(repo, ".omc", "prd.json")].find((f) => existsSync(f)), prd = file && readJson(file);
  return Array.isArray(prd?.userStories) && prd.userStories.length ? { file, prd } : null;
}

// Without a PRD there is nothing to sign, and no closeout to go on with. One run built straight from the plan and was
// told of the closeout here; all it had was the `stories` that OMC 5.29.1 and later puts in .omc/prd.json as a ralph starts.
function noPrd(repo, dir) {
  const file = join(dir, "prd.json"), made = join(repo, ".omc", "prd.json"), scaffold = Array.isArray(readJson(made)?.stories) ? `. ${made} 은 OMC 가 만든 처음 틀이라 PRD 가 아님` : "";
  return { why: `이 세션의 PRD 를 읽지 못함(${file})${scaffold}`, said: "ralph 의 PRD 를 쓰지 않아 승인을 적을 이야기가 없음",
    todo: `승인된 계획의 이야기와 수용 기준을 그대로 옮겨 ${file} 을 쓴다(project, branchName, description, userStories. 이야기의 passes 는 모두 false). 이야기마다 수용 기준을 지금 코드에서 확인해 확인한 이야기만 true 로 바꾸고, 그 PRD 를 주어 ralph 의 검토자에게 승인을 받는다. 계획에 없는 이야기나 기준을 지어 넣지 않는다.` };
}

// OMC's mark of the criteria a story was done to. A story that is done but has no mark gets the one of its criteria now.
function criteriaOf({ acceptanceCriteria = [], criterionAmendments }) {
  return `sha256:${createHash("sha256").update(JSON.stringify({ acceptanceCriteria, criterionAmendments: criterionAmendments || [] })).digest("hex")}`;
}

function sign({ file, prd }) {
  const userStories = prd.userStories.map((s) => {
    const mark = s.completionCriteriaRevision || criteriaOf(s);
    return { ...s, completionCriteriaRevision: mark, architectVerified: true, architectVerificationCriteriaRevision: mark };
  });
  const fresh = `${file}.${randomBytes(6).toString("hex")}.new`;
  writeFileSync(fresh, `${JSON.stringify({ ...prd, userStories }, null, 2)}\n`, { flag: "wx" });
  renameSync(fresh, file);
}

const NO_HANDS = "`architectVerified` 를 손으로 적거나 OMC 의 `dist` 함수를 불러 채우지 않는다.";
// The report's command of the skill whose copy this is, or "". It checks what it is given while ralph is still on, so that
// after cancel's long text one command is left. A run that had cancel first never made the report, and wrote its own.
function reportCommand(repo) {
  const beside = (name) => { const file = join(dirname(fileURLToPath(import.meta.url)), name); return existsSync(file) ? file : ""; };
  const front = beside("front-qa-report.mjs"), visual = beside("visual-loop.mjs");
  return front ? `node "${front}" "${join(repo, ".omc", "plans", "front-qa-report.json")}"` : visual ? `node "${visual}" report '<아티팩트 경로>' 에 \`visual-loop.mjs next\` 가 알린 인자를 붙인 명령` : "";
}
const steps = (report) => (report ? `2. cancel 보다 먼저 보고 명령을 실행한다. ralph 가 켜진 동안에는 글 대신 채울 것이나 cancel 을 부르라는 말을 낸다: ${report}
3. 그 명령이 부르라고 할 때 \`/oh-my-claudecode:cancel\` 을 인자 없이 부르고, 같은 턴에서 그 명령을 다시 실행해 나온 글을 마지막 답으로 보낸다. cancel 의 정리 글이나 손으로 쓴 요약은 답이 아니다`
  : `2. \`/oh-my-claudecode:cancel\` 을 ${BARE} 부른다. 그 전에 답을 내면 Stop 훅이 막는다. cancel 의 정리 글은 답으로 내지 않는다
3. 같은 턴에서 부른 스킬의 다음 단계나 보고로 간다. 마지막 답은 그 스킬의 보고다`);
const closeout = (id) => `\`omc ralph closeout --deslop <completed|skipped> --session ${id}\``;
// The report command reads these itself. Any other skill writes its own report.
function watched(last, repo) {
  const lines = watchLines(last);
  return lines.length ? `${lines.join("\n")}\n${reportCommand(repo) ? "보고 명령이 남은 것에 옮기므로 따로 적지 않는다" : "부른 스킬의 보고에 남은 것으로 한 줄씩 적는다"}\n` : "";
}
const next = (id, repo) => `다음 할 일은 이 차례다.
1. 슬롭 정리가 남았으면 하고 ${closeout(id)}, \`omc ralph verify --session ${id}\`
${steps(reportCommand(repo))}
closeout 이 거부해도 멈추지 않고, 미완료인지 스스로 정하지 않는다. 그 오류 줄을 보고에 적는다(front-qa 는 자료의 closeout 칸, visual-ralph 는 report 의 --closeout). ${NO_HANDS}`;
// `todo`: what clears it. `said`: the reason as the report gives it. A run told the user another one, "no approval of each
// story", when only `passes` was missing.
const refused = ({ why, todo = "그것을 푼다.", said = why }, repo, id) => `적지 않음: ${why}
다음 할 일: ${todo} 그다음 같은 명령을 다시 실행한다: node "${fileURLToPath(import.meta.url)}" "${repo}"
${NO_HANDS} 끝내 풀 수 없으면 그대로 두고, closeout 이 거부한 줄과 이 까닭을 보고에 적는다(명령은 ${closeout(id)}). 까닭은 아래 줄을 글자 그대로 옮기고 다른 까닭을 붙이지 않는다.${reportCommand(repo) && ` 그때도 cancel 보다 먼저 보고 명령을 실행한다: ${reportCommand(repo)}`}
[보고에 옮길 까닭] 검토 승인을 prd.json 에 적지 못함: ${said}`;

// The stories the PRD does not call done, or null. `review`: what is wrong with the last review, or "".
function openStories({ file, prd }, review, seat) {
  const open = prd.userStories.filter((s) => s.passes !== true).map((s) => s.id).join(", ");
  if (!open) return null;
  const rest = review ? `그것과 따로 풀 것: ${review}` : `검토자의 승인은 기록에 있음(${seat.by}: "${seat.verdict}"). 이야기마다 따로 받을 승인은 없음`;
  return { why: `prd.json 에 끝냈다고 적지 않은 이야기: ${open}. ${rest}`, said: `passes 가 true 가 아닌 이야기가 있음(${open}). ${rest}`,
    todo: `이야기마다 수용 기준을 확인하고, 확인한 이야기에만 ${file} 의 passes 를 true 로 적는다(completionCriteriaRevision 은 이 명령이 채움).` };
}

export function main(argv, env) {
  const repo = argv[0] && resolve(argv[0]), dir = repo ? sessionDir(repo, env) : "", id = env.CLAUDE_CODE_SESSION_ID;
  if (argv.length !== 1 || !dir) return ["사용법: Claude Code 안에서 node ralph-signoff.mjs <저장소>", 2];
  const found = prdOf(repo, dir);
  if (!found) return [refused(noPrd(repo, dir), repo, id), 1];
  // Without ralph's own start, a front-qa run began when it copied its review rules, and its plan was reviewed after that.
  const started = startOf(dir), since = started || changedAt(join(repo, ".omc", "plans", RULES));
  if (!since) return [refused({ why: "이 세션에서 ralph 를 시작한 기록(ralph-state.json)이 없음. cancel 을 먼저 불렀으면 남지 않음" }, repo, id), 1];
  const reviews = readReviews({ codex: false, since, env, planned: !started }), last = reviews?.after.pop();
  if (found.prd.userStories.every((s) => s.architectVerified === true && reviews?.stories.includes(s.id))) return [`검토 승인이 이미 적혀 있음(OMC 의 Stop 훅이 이야기마다 받음)\n${next(id, repo)}`, 0];
  const seat = last && { by: last.label, verdict: last.line, held: last.line ? "" : "판정 줄 없음", at: last.at };
  const review = lastProblem(seat, lastChange(repo, baseOf(repo, "", since), true)), problem = openStories(found, review, seat) || (review && { why: review });
  if (problem) return [refused(problem, repo, id), 1];
  sign(found);
  return [`검토 승인을 적음: ${found.prd.userStories.map((s) => s.id).join(", ")}. 근거: ${last.label} 의 판정 줄 "${last.line}"\n${watched(last, repo)}${next(id, repo)}`, 0];
}

const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url))) {
  const [out, status] = main(process.argv.slice(2), process.env);
  console.log(out);
  process.exitCode = status;
}
