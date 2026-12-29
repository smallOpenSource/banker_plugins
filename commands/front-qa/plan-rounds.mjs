#!/usr/bin/env node
/**
 * plan-rounds: which reviewers saw the plan before anything was built, and whether they agreed on it.
 *
 *   node plan-rounds.mjs <repo>/.omc/plans      before the first change to the code (Codex: <repo>/.omx/plans)
 *
 * A run whose first round had no Critic noticed that after its commit. It wrote the old plan again from memory, had two
 * more Critics judge it beside the finished code, and its report counted them as the plan's review. So a reviewer of the
 * plan that was started after the work began is told of on its own, and is in neither the rounds nor the last verdicts.
 * The work began at the earliest of what can be seen (signsOf). Until then every Architect and Critic reviewed the plan,
 * whatever it is called. Codex's own plan procedure names its seats; on Claude Code a reviewer of the plan that was
 * started after the work began is known by its description only.
 * It does not hold a run for good over what it cannot read. When the reviewers called anew approve and the records still
 * say no, or the session gives the verdict lines the records lack (--unread), the run goes on and the report says so. A
 * verdict that holds the plan back is not passed over like that.
 * Exit: 0 agreed, or not to be read, 1 not agreed (what to call next, or what to do when the work has begun), 2 a wrong call.
 */
import { existsSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { RULES, baseOf, changedAt, git } from "./ralph-signoff.mjs";
import { approved, blocked, readReviews } from "./review-records.mjs";
import { names } from "./run-branch.mjs";
import { ownFolder } from "./test-counts.mjs";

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
export function planProblem({ architect, critic, own, unseen, unread }) {
  if (critic === null) return "계획을 본 Critic 의 판정이 없음";
  if (critic && !approved(critic)) return `Critic 의 마지막 판정이 승인이 아님("${critic}")`;
  if (own && architect && !approved(architect)) return `Architect 의 마지막 판정이 승인이 아님("${architect}"). codex-plan.md 의 합의는 Architect 와 Critic 이 모두 APPROVE 인 것`;
  if (unseen) return "Architect 와 Critic 이 모두 승인한 회차가 없음. codex-plan.md 의 합의는 같은 회차에서 둘 다 APPROVE 인 것";
  if (blocked(architect) && unread) return `마지막 Architect(${unread})의 답에서 판정 줄을 읽지 못함. 그 앞의 판정은 막음임("${architect}")`;
  return blocked(architect) ? `Architect 의 마지막 판정이 막음임("${architect}")` : "";
}

const textOf = (file) => { try { return readFileSync(file, "utf8"); } catch { return ""; } };
const mtimeOf = (file) => { try { return statSync(file).mtimeMs; } catch { return 0; } };

// What this command kept of the run: { refusedAt, passedAt, unread, draft }.
const checkFile = (dir) => join(dir, "test-floor", "plan-check.json");
function keptCheck(dir, since) {
  try { const r = JSON.parse(readFileSync(checkFile(dir), "utf8")); return r.startedAt >= since ? r : {}; } catch { return {}; }
}
function keep(dir, record) {
  ownFolder(dir);
  writeFileSync(checkFile(dir), `${JSON.stringify({ startedAt: Date.now(), ...record }, null, 2)}\n`);
}

/**
 * What shows that the work began, oldest first: { at (ms), why, sure }. Never earlier than it did: a file has the time of
 * its last change. `sure`: a commit, a reviewer of the build or an executor. A changed file alone may be a draft or the user's.
 */
function signsOf({ repo, base, since, dir, gate }, seats, work) {
  const found = [];
  if (work) found.push({ at: work, why: "executor 를 띄움", sure: true });
  if (base) {
    const list = (...args) => (git(repo, ...args) || "").split("\0").filter(Boolean);
    const plan = planFiles(dir, repo, since).map((f) => textOf(join(repo, f))).join("\n").replace(/\\+/g, "/");
    const files = [...new Set([...list("diff", "--name-only", "--relative", "-z", base), ...list("ls-files", "--others", "--exclude-standard", "-z")])].filter((f) => !/^\.om[cx]\//.test(f) && plan.includes(basename(f)) && names(plan, f)); // basename first: a node_modules git does not ignore has tens of thousands
    found.push(...files.map((f) => ({ at: mtimeOf(join(repo, f)), why: `${f} 수정`, sure: false })));
    const commits = files.length ? (git(repo, "--literal-pathspecs", "log", "--format=%ct %h", `${base}..HEAD`, "--", ...files) || "").split("\n").filter(Boolean) : [];
    found.push(...commits.map((l) => l.split(" ")).map(([s, hash]) => ({ at: Number(s) * 1000, why: `커밋 ${hash}`, sure: true })));
  }
  // Before the work a name proves nothing: only beside a changed file is a reviewer called one of the build taken for it.
  if (!gate || found.length) found.push(...seats.filter((x) => !OWN.test(x.label) && BUILD.test(x.label) && !PLAN.test(x.label)).map((x) => ({ at: x.start, why: `구현 검토자 ${x.label} 을 띄움`, sure: true })));
  return found.filter((x) => x.at >= since).sort((a, b) => a.at - b.at);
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

const judges = (x) => x.role === "architect" || x.role === "critic";
const isOwn = (x) => OWN.test(x.label);

/** The seats by what they saw: { plan, late, after, sign }. `built`: whether a seat was started after the work began. */
function cut(seats, { own, built, others, sign }) {
  const named = own ? isOwn : (x) => judges(x) && PLAN.test(x.label) && !BUILD.test(x.label), found = { plan: [], late: [], after: [], sign };
  for (const x of seats) {
    if ((own ? isOwn(x) : judges(x)) && !built(x)) found.plan.push(x);
    else if (named(x)) found.late.push({ ...x, built: Boolean(sign) && x.start >= sign.at });
    else if (built(x) || others(x)) found.after.push(x);
  }
  return found;
}

/**
 * The ways to tell the plan's reviewers from the build's, the best one first. What a seat is called decides nothing before
 * the work began: a run named its later rounds "Critic round 2 review", and they were taken for reviews of the build.
 */
function waysOf(run, seats, own, usual, check) {
  const { passedAt } = check, among = new Set((usual?.after ?? seats.filter((x) => x.line && !isOwn(x))).map((x) => `${x.at} ${x.file}`)), others = (x) => among.has(`${x.at} ${x.file}`);
  const work = run.gate ? null : readReviews({ codex: run.codex, env: run.env, since: passedAt || run.since, planned: false }).work;
  const signs = signsOf(run, seats, work).filter((x) => x.at >= (passedAt || 0)), [first] = signs, sure = signs.find((x) => x.sure);
  const since = (sign) => (x) => Boolean(sign) && x.start >= sign.at;
  // Once this command has let the run go on, a seat that is not called a plan's reviewer is one of the build.
  const gone = (x) => Boolean(passedAt) && !own && x.start >= passedAt && !(PLAN.test(x.label) && !BUILD.test(x.label));
  const by = (sign) => cut(seats, { own, others, sign, built: (x) => since(sign)(x) || gone(x) }), ways = [];
  if (run.gate) return { ways: [by(sure)], signs, sure }; // a changed file alone is a draft here
  if (first || passedAt) ways.push(by(first));
  if (!own && usual) ways.push(cut(seats, { own, others, sign: sure, built: (x) => since(sure)(x) || others(x) || (!x.line && !judges(x)) }));
  if (sure || !ways.length) ways.push(by(sure));
  return { ways, signs, sure };
}

function verdictsOf({ plan, late, after, sign }, own) {
  const roleOf = (x) => (own ? OWN.exec(x.label)[1] : x.role), read = plan.filter((x) => x.line), last = (role, among = read) => among.filter((x) => roleOf(x) === role).pop() ?? null;
  const architect = last("architect"), newest = last("architect", plan), critics = new Map(after.filter((x) => x.role === "critic").map((x) => [x.file, x.line]));
  return { ...roundsOf(read, own), own, architect: architect?.line ?? null, critic: last("critic")?.line ?? null, architectAt: architect?.at ?? 0, unread: newest && !newest.line ? newest.label : "",
    lines: read.map((x) => ({ role: roleOf(x), line: x.line })), plan, late, after, sign, critics: [...critics.values()].filter(approved).length };
}

/**
 * The reviews of the plan before the work and those of the build, or null when the records hold no review of a plan:
 * the fields of readReviews with `gaps` (rounds that lack one of the two), `late` (other reviewers of the plan; `built`:
 * started after the work began), `began` ({ at, why } or null), `building` (that, or somebody has reviewed the build),
 * `draft` (a file the plan names that was changed before the plan was agreed on) and `check` (what this command let pass).
 * `run`: { codex, since, env, repo, base, dir, gate }. `gate`: asked before the work, so without a trace of it all is plan.
 */
export function readPlanReviews(run) {
  const ask = { codex: run.codex, env: run.env, since: run.since }, found = readReviews({ ...ask, planned: false }), seats = [...found.after, ...found.mute].sort((a, b) => a.at - b.at), own = seats.some(isOwn);
  const usual = readReviews(ask), check = keptCheck(run.dir, run.since);
  if (!own && !(run.gate || check.passedAt ? seats.some(judges) : usual)) return null;
  const { ways, signs, sure } = waysOf(run, seats, own, usual, check), all = ways.map((x) => verdictsOf(x, own)), best = all.find((x) => !planProblem(x)) ?? all[0];
  const [first] = signs, draft = first && best.plan.some((x) => x.start >= first.at) ? first.why : check.draft || "";
  return { ...best, draft, check, began: (run.gate ? sure : best.sign ?? first) ?? null, building: signs.length > 0 || best.after.length > 0 };
}

/** The rounds in words: "2. 1회차는 Architect 만, Critic 판정 없음". */
export const roundsText = ({ rounds, gaps = [] }) => [rounds, ...gaps].join(". ");

// ---- the command

const askedOf = (role) => (role === "critic" ? ". Architect 의 답 전문도 넣음" : "");
const claudeCall = (role, n, rules) => `Agent(subagent_type="oh-my-claudecode:${role}", description="${role === "critic" ? "Critic" : "Architect"} review of plan round ${n}", prompt="먼저 ${rules} 를 끝까지 읽고 그 파일의 \`검토자\` 절로 판정하라. ... ") - "..." 는 2단계의 "그 줄 뒤에 넣을 것"${askedOf(role)}`;
const codexCall = (role, n) => `spawn_agent {"task_name": "plan_${role}_r${n}", "fork_turns": "none", "message": "..."} - "..." 는 codex-plan.md 의 "지시" 를 채운 글${askedOf(role)}`;
const both = (call) => `- ${call("architect")}\n- 그 답을 받은 뒤: ${call("critic")}`;

// The reviewers to call now. A Critic alone only for the plan its Architect has seen: one changed since then is a new round.
function nextCall({ codex, dir, repo, since }, found) {
  const rules = join(dir, RULES), changed = Math.max(0, ...planFiles(dir, repo, since).map((f) => mtimeOf(join(repo, f))));
  if (!codex) return `계획을 고칠 것이 있으면 먼저 고치고, 둘을 새로 부른다. Architect 의 답을 받은 뒤로 계획을 고치지 않았고 Critic 만 부르지 않았으면 Critic 만 부른다.\n${both((role) => claudeCall(role, (found?.rounds ?? 0) + 1, rules))}`;
  if (found && !found.own) return "OMX `$ralplan` 의 절차로 고친 계획을 Architect 와 Critic 에게 다시 판정받는다";
  const [read, seats] = found?.last ?? [0, {}], called = (found?.plan ?? []).map((x) => OWN.exec(x.label)), n = Math.max(read, ...called.map((x) => Number(x[2])));
  if (n === read && seats.architect && !called.some((x) => x[1] === "critic" && Number(x[2]) === n) && changed <= found.architectAt) return `${n}회차의 Critic 을 부르지 않았음. 계획을 고치기 전에 지금 부른다.\n- ${codexCall("critic", n)}`;
  if (n >= ROUNDS) return `${ROUNDS}회를 다 씀. 2단계의 "${ROUNDS}회 안에 합의하지 못하면" 대로 한다`;
  return `${n ? "막는 지적대로 계획을 고친 뒤 새 회차로 둘을 부른다" : "둘을 차례로 부른다"}. Architect 가 ITERATE 여도 Critic 을 부른다.\n${both((role) => codexCall(role, n + 1))}`;
}

const seenLines = (found) => `기록에서 본 검토자:\n${(found ? [...found.plan, ...found.late, ...found.after] : []).sort((a, b) => a.at - b.at).map((x) => `- ${x.label}: ${x.line ?? "판정 줄 없음"}`).join("\n") || "- 없음"}`;
const HOLDS = /ITERATE|REJECT|REVISE|BLOCK|\bNOT\b|FAIL|DENY/;

// The last Architect and the last Critic asked about the plan.
const newestOf = (found) => ["architect", "critic"].map((role) => found?.plan.filter((x) => (found.own ? OWN.exec(x.label)[1] : x.role) === role).pop());

// Whether the reviewers called since the last refusal approved, and the records still do not come out as agreed.
function approvedAnew(found, refusedAt) {
  if (!found || !refusedAt) return false;
  const [architect, critic] = newestOf(found), anew = (x) => x?.at > refusedAt;
  return anew(critic) && approved(critic.line) && Boolean(architect) && !HOLDS.test(architect.line ?? "") && (!found.own || (anew(architect) && approved(architect.line)));
}

// The session may give a verdict line only where the records lack one: not when either last answer is there and holds the plan back.
const mayTell = (found) => !newestOf(found).some((x) => HOLDS.test(x?.line ?? ""));

const GO = "다음 할 일: 3단계로 간다.";
const goOn = (dir, check, problem, why) => {
  keep(dir, { ...check, passedAt: Date.now(), unread: `${problem}. ${why}` });
  return `합의를 기록에서 읽지 못함: ${problem}\n${why}\n${GO} 사용자에게 묻거나 여기서 끝내지 않는다. 확인하지 못했다는 것은 보고가 적는다.`;
};

function refusal(run, found, problem, check) {
  const again = `node "${fileURLToPath(import.meta.url)}" "${run.dir}"`;
  keep(run.dir, { ...check, refusedAt: Date.now() });
  return `아직 합의가 아님: ${problem}\n${seenLines(found)}\n다음 할 일: 코드를 고치지 않는다. ${nextCall(run, found)}\n그다음 이것을 다시 실행한다: ${again}
- 합의하지 못한 계획으로 가자고 사용자가 답했으면 이 명령을 되풀이하지 않고 3단계로 간다${check.refusedAt && mayTell(found) ? `
- 두 검토자가 마지막 회차에서 승인했는데 그 답이 위의 "기록에서 본 검토자" 에 없거나 "판정 줄 없음" 일 때만, 더 부르거나 멈추지 않고 두 답의 판정 줄을 글자 그대로 대고 이어 간다: ${again} --unread '<Architect 의 판정 줄>' '<Critic 의 판정 줄>'` : ""}`;
}

export function main(argv, env) {
  const dir = argv[0] && resolve(argv[0]), [, flag, ...told] = argv, unread = flag === "--unread" && told.length === 2 && told.every((x) => x.trim() && !/^<.*>$/.test(x.trim()));
  if ((argv.length !== 1 && !unread) || basename(dir) !== "plans" || !existsSync(dir)) return ["사용법: node plan-rounds.mjs <저장소>/.omc/plans [--unread '<Architect 의 판정 줄>' '<Critic 의 판정 줄>'] (Codex 는 .omx/plans). 계획 폴더가 있어야 함", 2];
  const repo = dirname(dirname(dir)), codex = basename(dirname(dir)) === ".omx", since = changedAt(join(dir, RULES));
  if (!since) return [`검토 기준(${RULES})이 없음. 2단계의 review-rules.mjs 를 먼저 실행함`, 2];
  const run = { codex, since, env, repo, base: baseOf(repo, "", since), dir, gate: true }, found = readPlanReviews(run), check = keptCheck(dir, since);
  const problem = found ? planProblem(found) : "Architect 와 Critic 의 판정을 기록에서 찾지 못함";
  if (!problem) {
    if (!check.passedAt) keep(dir, { ...check, passedAt: Date.now(), draft: found.draft });
    return [`계획 합의 확인: 실제로 돌린 회차 ${roundsText(found)}\n${GO}${found.gaps.length ? " 빠진 판정은 보고가 그대로 적는다. 채우려고 지난 계획을 다시 쓰거나 검토자를 띄우지 않는다." : ""}`, 0];
  }
  if (check.unread) return [`합의를 기록에서 읽지 못한 것으로 이미 적음: ${check.unread}\n${GO}`, 0];
  if (found?.began) return [`${problem}${tooLate(found.began)}`, 1];
  if (approvedAnew(found, check.refusedAt)) return [goOn(dir, check, problem, `새로 부른 검토자가 승인했는데도 기록의 판정이 그대로임. ${seenLines(found).replace(/\n- /g, " / ")}`), 0];
  if (unread && check.refusedAt && mayTell(found) && approved(told[1]) && !HOLDS.test(told[0])) return [goOn(dir, check, problem, `세션이 적은 판정 줄(기록에서 확인하지 못함): Architect "${told[0].trim()}", Critic "${told[1].trim()}"`), 0];
  return [refusal(run, found, problem, check), 1];
}

const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url))) {
  const [out, status] = main(process.argv.slice(2), process.env);
  console.log(out);
  process.exitCode = status;
}
