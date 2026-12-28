#!/usr/bin/env node
/**
 * ralph-signoff: writes a reviewer's approval into the PRD of OMC's ralph (Claude Code), from the record of that reviewer.
 *
 *   node ralph-signoff.mjs <repo>
 *
 * `omc ralph closeout` wants `architectVerified` on every story. OMC sets it from a Stop hook, one story per stop, and
 * only for an Architect that answered the hook's own request, so the critic a front-qa run asks never counts. This sets
 * it when the last reviewer of the code approved (review-records.mjs) and no file of the run changed after that answer.
 * Nothing else sets it: without that record the PRD stays as it is.
 * Exit: 0 signed, 1 not signed and why, 2 a wrong call.
 */
import { existsSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { RULES, baseOf, changedAt, lastChange, lastProblem } from "./front-qa-report.mjs";
import { readReviews } from "./review-records.mjs";

function readPrd(file) {
  try {
    const prd = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(prd?.userStories) && prd.userStories.length ? prd : null;
  } catch {
    return null;
  }
}

// Why the stories cannot be signed, or "". A story's completionCriteriaRevision is OMC's mark of the criteria it was done to.
function problemOf(prd, last, change) {
  const open = prd.userStories.filter((s) => s.passes !== true || !s.completionCriteriaRevision).map((s) => s.id);
  if (open.length) return `prd.json: 끝냈다고 적지 않은 이야기(passes 나 completionCriteriaRevision 이 없음): ${open.join(", ")}`;
  return lastProblem(last && { by: last.label, verdict: last.line, held: last.line ? "" : "판정 줄 없음", at: last.at }, change);
}

function sign(file, prd) {
  const userStories = prd.userStories.map((s) => ({ ...s, architectVerified: true, architectVerificationCriteriaRevision: s.completionCriteriaRevision }));
  const next = `${file}.front-qa`;
  writeFileSync(next, `${JSON.stringify({ ...prd, userStories }, null, 2)}\n`);
  renameSync(next, file);
}

const next = (id) => `다음 할 일: \`omc ralph closeout --deslop completed --session ${id}\`, \`omc ralph verify --session ${id}\`, \`/oh-my-claudecode:cancel\` 차례로 하고 완료 보고로 간다. closeout 이 거부해도 멈추거나 미완료로 끝내지 않는다. 그 오류 줄을 완료 보고 자료의 closeout 칸에 적는다.`;

export function main(argv, env) {
  const repo = argv[0] && resolve(argv[0]), since = repo ? changedAt(join(repo, ".omc", "plans", RULES)) : 0, id = env.CLAUDE_CODE_SESSION_ID || "";
  if (argv.length !== 1 || !since || !/^[\w-]{4,100}$/.test(id)) return ["사용법: Claude Code 안에서 node ralph-signoff.mjs <저장소>. 2단계의 .omc/plans/rules-for-review.md 가 있어야 함", 2];
  const file = join(repo, ".omc", "state", "sessions", id, "prd.json"), prd = existsSync(file) ? readPrd(file) : null;
  if (!prd) return [`적지 않음: 이 세션의 PRD 를 읽지 못함(${file})\n${next(id)}`, 1];
  const last = readReviews({ codex: false, since, env })?.after.pop(), problem = problemOf(prd, last, lastChange(repo, baseOf(repo, "", since), true));
  if (problem) return [`적지 않음: ${problem}\n다음 할 일: 그것을 고치고 같은 명령을 다시 실행한다. architectVerified 를 손으로 적지 않는다.`, 1];
  sign(file, prd);
  return [`검토 승인을 적음: ${prd.userStories.map((s) => s.id).join(", ")}. 근거: ${last.label} 의 판정 줄 "${last.line}"\n${next(id)}`, 0];
}

const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url))) {
  const [out, status] = main(process.argv.slice(2), process.env);
  console.log(out);
  process.exitCode = status;
}
