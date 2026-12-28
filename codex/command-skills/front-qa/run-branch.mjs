#!/usr/bin/env node
/**
 * run-branch: keeps the commits of a front-qa run off the branch the user works from.
 *
 *   node run-branch.mjs <repo>/.omc/plans                              (Codex: <repo>/.omx/plans)  where the run stands
 *   node run-branch.mjs <repo>/.omc/plans --keep '<words of the user>'  the user does not want a new branch
 *
 * The command says to work on a new branch in the middle of a long paragraph. A run read past it and committed to `main`.
 * review-rules.mjs, which every run starts with, notes the branch here and gives the command for a new one.
 * test-floor.mjs (before the change and before each review) and front-qa-report.mjs send the run back while it is still
 * on that branch: three times in all, then the report says it. A commit that is already there is told, never undone.
 * No new branch is asked for on a branch of the user's own, without a commit or without git. On no branch at all
 * (detached HEAD) it is offered once. Kept in <plans>/test-floor/branch.json.
 * Exit: 0 nothing to do, 1 still on the branch of the start, 2 a wrong call.
 */
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { git } from "./ralph-signoff.mjs";
import { ownFolder } from "./test-counts.mjs";

const SHARED = ["main", "master", "trunk", "develop", "development", "dev"], TIMES = 3;
const SELF = fileURLToPath(import.meta.url);
const repoOf = (plans) => dirname(dirname(plans));
const isPlans = (plans) => basename(plans) === "plans" && /^\.om[cx]$/.test(basename(dirname(plans)));
const ask = (repo, ...args) => (git(repo, ...args) || "").trim();
const recordOf = (plans) => join(plans, "test-floor", "branch.json");
const keep = (plans, record) => writeFileSync(join(ownFolder(plans), "branch.json"), `${JSON.stringify(record, null, 2)}\n`);
function kept(plans) {
  try { return JSON.parse(readFileSync(recordOf(plans), "utf8")); } catch { return null; }
}

const branchOf = (repo) => ask(repo, "symbolic-ref", "--short", "-q", "HEAD");
const added = (repo, from, to) => Number(ask(repo, "rev-list", "--count", `${from}..${to}`)) || 0;

// A branch others build on, or the only one of a repo that has no remote. Any other is the user's own for some work.
function isShared(repo, branch) {
  const main = ask(repo, "symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD").replace(/^origin\//, "");
  if ([...SHARED, main, ask(repo, "config", "init.defaultBranch")].includes(branch)) return true;
  return !ask(repo, "remote") && ask(repo, "for-each-ref", "--format=%(refname)", "refs/heads").split("\n").length === 1;
}

function newBranch(plans) {
  const now = new Date(), name = `front-qa-${new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-")}`;
  const blocked = basename(dirname(plans)) === ".omx" ? "\n- `.git` 에 쓰지 못한다는 오류가 나면 그 명령만 샌드박스 밖 실행 승인을 요청한다. 승인을 받을 수 없으면 그 오류를 보고의 남은 것에 적고 이어 간다" : "";
  return `git -C "${repoOf(plans)}" checkout -b ${name}
- 바꾼 파일은 그대로 따라온다. 저장소에 브랜치 이름의 규칙이 있으면 이름만 그것에 맞춘다${blocked}`;
}
const orKeep = (plans) => `\n- 사용자가 새 브랜치를 만들지 말라고 했을 때만 위 명령 대신: node "${SELF}" "${plans}" --keep '<그 말 원문>'`;

/** Notes where the run starts. The text to add to the output, or "". */
export function noteStart(plans) {
  const repo = repoOf(plans);
  if (!isPlans(plans)) return "";
  const branch = branchOf(repo), head = ask(repo, "rev-parse", "--verify", "-q", "HEAD"), shared = Boolean(head && branch) && isShared(repo, branch);
  keep(plans, { branch, head, shared, sent: 0 });
  if (shared) return `다음 할 일: 지금은 \`${branch}\` 브랜치다. 여기에 커밋하지 않도록 파일을 고치기 전에 이것을 실행한다.\n${newBranch(plans)}${orKeep(plans)}`;
  return head && !branch ? `다음 할 일: 지금은 어느 브랜치도 아니다(detached HEAD). 커밋이 이름 없이 남지 않도록 파일을 고치기 전에 이것을 실행한다.\n${newBranch(plans)}` : "";
}

// Where the run stands: what was noted, and the commits since then on the branch it started on.
function look(plans) {
  const start = kept(plans), repo = repoOf(plans);
  if (!start?.head) return null;
  const now = branchOf(repo), commits = added(repo, start.head, start.branch ? `refs/heads/${start.branch}` : "HEAD");
  return { ...start, repo, now, commits, still: now === start.branch };
}

/** Why the run has to make its branch first, or "". */
export function branchProblem(plans) {
  const at = look(plans);
  if (!at?.shared || at.said || !at.still || at.commits) return "";
  return `아직 시작할 때의 브랜치 \`${at.branch}\` 임. 이 작업은 새 브랜치에서 함\n다음 할 일: 이것을 실행하고 이어 간다.\n${newBranch(plans)}${orKeep(plans)}`;
}

/** The same, but no more than TIMES in a run: a branch that cannot be made does not hold the work up for good. */
export function sendBack(plans) {
  const problem = branchProblem(plans), record = problem && kept(plans);
  if (!problem || record.sent >= TIMES) return "";
  keep(plans, { ...record, sent: record.sent + 1 });
  return problem;
}

const changed = (repo) => ask(repo, "status", "--porcelain", "--", ".", ":(exclude).omc", ":(exclude).omx") !== "";
function onShared({ branch, commits, repo }, from) {
  if (commits) return `새 브랜치를 만들지 않고 쓰던 브랜치 \`${branch}\` 에 바로 커밋함. 시작한 뒤의 커밋 ${commits}개(${from}). 기록은 고쳐 쓰지 않고 그대로 둠`;
  return changed(repo) ? `새 브랜치를 만들지 않음. 바꾼 것은 \`${branch}\` 에 커밋하지 않은 채로 있음` : "";
}

/** What the report has to say of the branch, or "". */
export function branchNote(plans) {
  const at = look(plans);
  if (!at) return "";
  const { branch, commits, head, now, repo, said, shared, still } = at, from = `시작할 때의 커밋 \`${head.slice(0, 8)}\``;
  if (!branch) return still && commits ? `브랜치 없이(detached HEAD) 커밋 ${commits}개를 함. 다른 브랜치로 옮기기 전에 \`git branch <이름>\` 으로 이름을 붙여야 남음` : "";
  if (said) return still ? `새 브랜치를 만들지 말라는 사용자의 말("${said}")대로 \`${branch}\` 에서 함. 시작한 뒤의 커밋 ${commits}개(${from})` : "";
  if (!shared) return "";
  if (still) return onShared(at, from);
  const both = commits && git(repo, "merge-base", "--is-ancestor", `refs/heads/${branch}`, "HEAD") !== null;
  return both ? `새 브랜치 \`${now}\` 를 만들기 전에 쓰던 브랜치 \`${branch}\` 에도 커밋 ${commits}개가 올라감(${from}). 기록은 고쳐 쓰지 않고 그대로 둠` : "";
}

export function main(argv) {
  const plans = argv[0] && resolve(argv[0]), [, flag, words] = argv, said = (words || "").replace(/\s+/g, " ").trim();
  const keeps = argv.length === 3 && flag === "--keep" && said && !/^<.*>$/.test(said);
  if ((argv.length !== 1 && !keeps) || !isPlans(plans) || !existsSync(plans)) return ["사용법: node run-branch.mjs <저장소>/.omc/plans [--keep '<새 브랜치를 만들지 말라는 사용자의 말 원문>'] (Codex 는 .omx/plans). 계획 폴더가 있어야 함", 2];
  const record = kept(plans);
  if (!record) return ["시작할 때의 브랜치를 적은 기록이 없음. review-rules.mjs 를 먼저 실행함", 2];
  if (keeps) {
    keep(plans, { ...record, said });
    return [`새 브랜치를 만들지 않음. 보고가 그 말을 싣는다: "${said}"`, 0];
  }
  const problem = branchProblem(plans);
  return [problem || branchNote(plans) || `브랜치: ${branchOf(repoOf(plans)) || "없음"}. 할 일이 없음`, problem ? 1 : 0];
}

const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(SELF)) {
  const [out, status] = main(process.argv.slice(2));
  console.log(out);
  process.exitCode = status;
}
