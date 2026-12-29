#!/usr/bin/env node
/**
 * plan-rounds: which reviewers saw the plan before anything was built, and whether they agreed on it.
 *
 *   node plan-rounds.mjs <repo>/.omc/plans      before the first change to the code (Codex: <repo>/.omx/plans)
 *
 * A run whose first round had no Critic noticed that after its commit. It wrote the old plan again from memory, had two
 * more Critics judge it beside the finished code, and its report counted them as the plan's review. So a reviewer of the
 * plan that was started after the work began is told of on its own, and is in neither the rounds nor the last verdicts.
 * The work began at the earliest of what can be seen: a commit of a file the plan names, the change to such a file that
 * has the oldest time (its first change, or a later one), the first answer of a reviewer of the build. Nothing here says
 * when an executor started; review-records.mjs ends the plan's review there by itself.
 * Codex's own plan procedure names its seats. On Claude Code a late reviewer of the plan is known by its description only.
 * Exit: 0 agreed, 1 not agreed (what to call next, or what to do when the work has begun), 2 a wrong call.
 */
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { RULES, baseOf, changedAt, git } from "./ralph-signoff.mjs";
import { approved, blocked, readReviews } from "./review-records.mjs";
import { names } from "./run-branch.mjs";

const ROUNDS = 5;
const OWN = /^plan_(architect|critic)_r(\d+)/, PLAN = /\b(?:ral)?plan\b|계획/i;
const BUILD = /(?:^|[^a-z])(?:impl|implement\w*|ralph|holistic|stages?|code|diff|deslop|parity|us-\d+)(?:[^a-z]|$)|구현|스테이지|코드|홀리스틱/i;

const TOO_LATE = ". 구현이 이미 시작돼, 지금 검토자를 더 띄우거나 계획을 다시 써도 구현 전의 합의가 되지 않음. 사용자에게 이대로 둘지 물어 그 답의 원문을 plan.agreed 에 적음. 물을 수 없으면 stopped 에 \"2단계: 합의한 계획 없이 구현함\" 을 적어 미완료로 보고함";
/** What a run is told when its plan was not agreed on and the work has begun. bareProblem takes that off again. */
export const tooLate = (began) => `${began ? ` (구현이 시작된 때로 본 것: ${began.why})` : ""}${TOO_LATE}`;
export const bareProblem = (said) => said.split(TOO_LATE)[0];

/** The plan files of this run: written after the review rules were copied beside them (step 2), else the newest one. */
export function planFiles(dir, repo, since) {
  const all = readdirSync(dir).filter((n) => n.endsWith(".md") && n !== RULES && !n.startsWith("front-qa-report")).map((n) => ({ n, at: changedAt(join(dir, n)) })).sort((a, b) => b.at - a.at);
  const mine = all.filter((x) => x.at >= since);
  return (mine.length ? mine : all.slice(0, 1)).map((x) => relative(repo, join(dir, x.n)).replace(/\\/g, "/")).sort();
}

/**
 * Why the plan is not agreed on, or "". OMC and OMX: the Critic approved and the Architect did not block. Codex's own
 * procedure: both approved the same round. A run sent the plan it had changed for the Architect to the Critic alone,
 * and told the user that both had approved.
 */
export function planProblem({ architect, critic, own, unseen }) {
  if (critic === null) return "계획을 본 Critic 의 판정이 없음";
  if (critic && !approved(critic)) return `Critic 의 마지막 판정이 승인이 아님("${critic}")`;
  if (own && architect && !approved(architect)) return `Architect 의 마지막 판정이 승인이 아님("${architect}"). codex-plan.md 의 합의는 Architect 와 Critic 이 모두 APPROVE 인 것`;
  if (unseen) return "Architect 와 Critic 이 모두 승인한 회차가 없음. codex-plan.md 의 합의는 같은 회차에서 둘 다 APPROVE 인 것";
  return blocked(architect) ? `Architect 의 마지막 판정이 막음임("${architect}")` : "";
}

// Every reviewer started since then, with its role. The records give the roles in `lines`, in the order of the verdicts.
function seatsSince(ask, since) {
  const { after, lines, critics } = readReviews({ ...ask, since, planned: false }), roles = lines.filter((x) => x.role !== "executor").map((x) => x.role);
  return { critics, seats: after.map((x) => ({ ...x, role: x.line ? roles.shift() : /\((\w+)\)$/.exec(x.label)?.[1] ?? "" })) };
}

const textOf = (file) => { try { return readFileSync(file, "utf8"); } catch { return ""; } };
const mtimeOf = (file) => { try { return statSync(file).mtimeMs; } catch { return 0; } };

// When the work began, as far as it can be seen: { at (ms), why }, or null. Never earlier than it did: a file has the time of its last change.
function workBegan({ repo, base, since, dir }, seats) {
  const found = seats.filter((x) => !OWN.test(x.label) && BUILD.test(x.label) && !PLAN.test(x.label)).map((x) => ({ at: x.at, why: `구현 검토자 ${x.label} 의 답` }));
  if (base) {
    const list = (...args) => (git(repo, ...args) || "").split("\0").filter(Boolean);
    const plan = planFiles(dir, repo, since).map((f) => textOf(join(repo, f))).join("\n").replace(/\\+/g, "/");
    const files = [...new Set([...list("diff", "--name-only", "--relative", "-z", base), ...list("ls-files", "--others", "--exclude-standard", "-z")])].filter((f) => !/^\.om[cx]\//.test(f) && plan.includes(basename(f)) && names(plan, f)); // basename first: a node_modules git does not ignore has tens of thousands
    found.push(...files.map((f) => ({ at: mtimeOf(join(repo, f)), why: `${f} 수정` })));
    const commits = files.length ? (git(repo, "--literal-pathspecs", "log", "--format=%ct %h", `${base}..HEAD`, "--", ...files) || "").split("\n").filter(Boolean) : [];
    found.push(...commits.map((l) => l.split(" ")).map(([s, hash]) => ({ at: Number(s) * 1000, why: `커밋 ${hash}` })));
  }
  return found.filter((x) => x.at >= since).sort((a, b) => a.at - b.at)[0] || null;
}

// The rounds of Codex's own procedure by the numbers in the names of its seats, and what each of them lacks.
function ownRounds(plan) {
  const rounds = new Map();
  for (const { label, line } of plan) {
    const [, role, n] = OWN.exec(label);
    rounds.set(Number(n), { ...rounds.get(Number(n)), [role]: line });
  }
  const all = [...rounds].sort(([a], [b]) => a - b);
  return { rounds: all.length, last: all[all.length - 1], unseen: !all.some(([, r]) => approved(r.architect) && approved(r.critic)),
    gaps: all.filter(([, r]) => !r.architect || !r.critic).map(([n, r]) => (r.critic ? `${n}회차는 Critic 만, Architect 판정 없음` : `${n}회차는 Architect 만, Critic 판정 없음`)) };
}

function roundsOf(plan, own) {
  if (own) return ownRounds(plan);
  const [a, c] = ["architect", "critic"].map((role) => plan.filter((x) => x.role === role).length);
  return { rounds: c, unseen: false, gaps: a === c ? [] : [`Architect 판정 ${a}개, Critic 판정 ${c}개`] };
}

/**
 * What readReviews says, held to what came before the work: null when the records hold no review of a plan, else the
 * same fields with `gaps` (rounds that lack one of the two), `late` (other reviewers of the plan; `built`: started after the work began),
 * `began` ({ at, why } or null) and `building` (that, or somebody has reviewed the build). `run`: { codex, since, env, repo, base, dir }.
 */
export function readPlanReviews(run) {
  const ask = { codex: run.codex, env: run.env }, { seats } = seatsSince(ask, run.since), own = seats.some((x) => OWN.test(x.label));
  const reviews = readReviews({ ...ask, since: run.since }) ?? (own ? { critics: 0, after: seats.filter((x) => !OWN.test(x.label)), stories: [] } : null);
  if (!reviews) return null;
  const began = workBegan(run, seats), since = began ? seatsSince(ask, began.at) : { seats: [], critics: 0 };
  const among = (all) => { const keys = new Set(all.map((x) => `${x.at} ${x.label}`)); return (x) => keys.has(`${x.at} ${x.label}`); };
  const isAfter = among(reviews.after), isLate = among(since.seats), judges = (x) => x.role === "architect" || x.role === "critic";
  const ofPlan = (x) => (own ? OWN.test(x.label) : judges(x) && PLAN.test(x.label) && !BUILD.test(x.label));
  const late = seats.filter((x) => ofPlan(x) && (isLate(x) || (!own && isAfter(x)))).map((x) => ({ ...x, built: isLate(x) }));
  const isExtra = among(late), plan = seats.filter((x) => x.line && !isLate(x) && !isAfter(x) && (own ? ofPlan(x) : judges(x)));
  const after = seats.filter((x) => !isExtra(x) && (isAfter(x) || (isLate(x) && !ofPlan(x))));
  const last = (role) => plan.filter((x) => (own ? OWN.exec(x.label)[1] : x.role) === role).pop() ?? null;
  const lateCritics = new Map(late.filter((x) => x.role === "critic").map((x) => [x.label, x.line]));
  return { ...reviews, ...roundsOf(plan, own), own, architect: last("architect")?.line ?? null, critic: last("critic")?.line ?? null, architectAt: last("architect")?.at ?? 0,
    lines: plan.map(({ role, label, line }) => ({ role: own ? OWN.exec(label)[1] : role, line })), after, late, began, building: Boolean(began) || after.length > 0,
    critics: Math.max(reviews.critics, since.critics) - [...lateCritics.values()].filter(approved).length };
}

/** The rounds in words: "2. 1회차는 Architect 만, Critic 판정 없음". */
export const roundsText = ({ rounds, gaps = [] }) => [rounds, ...gaps].join(". ");

// ---- the command

const claudeCall = (role, rules) => `Agent(subagent_type="oh-my-claudecode:${role}", description="${role === "critic" ? "Critic" : "Architect"} review of plan", prompt="먼저 ${rules} 를 끝까지 읽고 그 파일의 \`검토자\` 절로 판정하라. ... ") - "..." 는 2단계의 "그 줄 뒤에 넣을 것"${role === "critic" ? ". Architect 의 답 전문도 넣음" : ""}`;
const codexCall = (role, n) => `spawn_agent {"task_name": "plan_${role}_r${n}", "fork_turns": "none", "message": "..."} - "..." 는 codex-plan.md 의 "지시" 를 채운 글${role === "critic" ? ". Architect 의 답 전문도 넣음" : ""}`;
const both = (call) => `- ${call("architect")}\n- 그 답을 받은 뒤: ${call("critic")}`;

// The reviewers to call now. A Critic alone only for the plan its Architect has seen: one changed since then is a new round.
function nextCall({ codex, dir, repo, since }, found) {
  const rules = join(dir, RULES), changed = Math.max(0, ...planFiles(dir, repo, since).map((f) => mtimeOf(join(repo, f))));
  if (!codex) return `계획을 고칠 것이 있으면 먼저 고치고, 둘을 새로 부른다. Architect 의 답을 받은 뒤로 계획을 고치지 않았고 Critic 만 부르지 않았으면 Critic 만 부른다.\n${both((role) => claudeCall(role, rules))}`;
  if (found && !found.own) return "OMX `$ralplan` 의 절차로 고친 계획을 Architect 와 Critic 에게 다시 판정받는다";
  const [n, seats] = found?.last ?? [0, {}];
  if (seats.architect && !seats.critic && changed <= found.architectAt) return `${n}회차의 Critic 을 부르지 않았음. 계획을 고치기 전에 지금 부른다.\n- ${codexCall("critic", n)}`;
  if (n >= ROUNDS) return `${ROUNDS}회를 다 씀. 2단계의 "${ROUNDS}회 안에 합의하지 못하면" 대로 한다`;
  return `${n ? "막는 지적대로 계획을 고친 뒤 새 회차로 둘을 부른다" : "둘을 차례로 부른다"}. Architect 가 ITERATE 여도 Critic 을 부른다.\n${both((role) => codexCall(role, n + 1))}`;
}

export function main(argv, env) {
  const dir = argv[0] && resolve(argv[0]);
  if (argv.length !== 1 || basename(dir) !== "plans" || !existsSync(dir)) return ["사용법: node plan-rounds.mjs <저장소>/.omc/plans (Codex 는 .omx/plans). 계획 폴더가 있어야 함", 2];
  const repo = dirname(dirname(dir)), codex = basename(dirname(dir)) === ".omx", since = changedAt(join(dir, RULES));
  if (!since) return [`검토 기준(${RULES})이 없음. 2단계의 review-rules.mjs 를 먼저 실행함`, 2];
  const run = { codex, since, env, repo, base: baseOf(repo, "", since), dir }, found = readPlanReviews(run);
  const problem = found ? planProblem(found) : "Architect 와 Critic 의 판정을 기록에서 찾지 못함";
  if (!problem) return [`계획 합의 확인: 실제로 돌린 회차 ${roundsText(found)}\n다음 할 일: 3단계로 간다.${found.gaps.length ? " 빠진 판정은 보고가 그대로 적는다. 채우려고 지난 계획을 다시 쓰거나 검토자를 띄우지 않는다." : ""}`, 0];
  if (found?.began) return [`${problem}${tooLate(found.began)}`, 1];
  return [`아직 합의가 아님: ${problem}\n다음 할 일: 코드를 고치지 않는다. ${nextCall(run, found)}\n그다음 이것을 다시 실행한다: node "${fileURLToPath(import.meta.url)}" "${dir}"\n- 합의하지 못한 계획으로 가자고 사용자가 답했으면 이 명령을 되풀이하지 않고 3단계로 간다`, 1];
}

const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url))) {
  const [out, status] = main(process.argv.slice(2), process.env);
  console.log(out);
  process.exitCode = status;
}
