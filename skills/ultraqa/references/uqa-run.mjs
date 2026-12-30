#!/usr/bin/env node
/**
 * uqa-run: the run folder and the machine checks of banker's ultraqa (Claude Code only). The model plans, fixes and
 * writes; this program keeps the state as data and says when COMPLETE may be claimed.
 *
 *   node uqa-run.mjs init --repo <repo> --gates <a,b,...> [--resume]
 *        a new run folder (run-folder.mjs) with state.md, or with --resume the unfinished run of the same repo (by real
 *        path) whose HEAD and work tree fingerprint are still the same
 *   node uqa-run.mjs row --dir <d>            one scenario row (JSON on stdin) into matrix.md, by its id; a passed row whose
 *        command and harness name nothing of the repo (uqa-touch.mjs) is marked `untouched` and holds COMPLETE back; one
 *        whose record shows no signal seen (a UQA-SEEN line) is written as blocked, with `unseen`: why and how many times
 *   node uqa-run.mjs status --dir <d>         same-failure, max-cycles, matrix-incomplete, stale-evidence, gates; `rerun`
 *        and `todo` when only reruns (a flaky gate's, the flaky-test row's) are left: they go under the same cycle and spend
 *        none of the limit; `runs`, the whole command of each rerun wanted, once the gates pass
 *   node uqa-run.mjs finish --dir <d> --end complete|max-cycles|same-failure|blocked|error [--why <text>]
 *        the end line; complete only when status allows it, max-cycles and same-failure only when status says so; then
 *        what to put into notes.md for the report
 *   node uqa-run.mjs report --dir <d>         a draft of the short text (uqa-report.mjs), the gaps in the notes named before it
 *   node uqa-run.mjs cleanup --dir <d>        saves the whole report outside the run folder, then removes that folder
 *        alone; paths the matrix names outside it are reported only. After the JSON the short text to send, which names
 *        the saved file. A report that cannot be saved keeps the folder (a stop)
 *
 * The gate commands run through gate-evidence.mjs (`run --iter <cycle>`), in the same folder. Out: JSON on stdout
 * (report: text; cleanup: JSON, then text); exit 0 done, 1 a check that does not hold, 2 usage or internal error, 3 a stop.
 */
import { readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { CLASSES, gateConjunct, outputText, readEvidence, repeatedFailures } from "./gate-evidence.mjs";
import { Stop, bases, makeRunFolder, removeRunFolder, requireGitTree, runFolder, snapshot } from "./run-folder.mjs";
import { NOTES, buildReport, readNotes, reportPlaces, saveReport, savedReport, treeFiles } from "./uqa-report.mjs";
import { harnessText, touchesRepo, unseenWhy } from "./uqa-touch.mjs";

const KIND = ["ultraqa"];
export const MAX_CYCLES = 5;
const STATUSES = ["pass", "fail", "blocked", "excluded"];
const ROW_KEYS = ["id", "class", "intent", "model", "setup", "command", "expected", "status", "evidenceRef", "excludeReason", "touches", "cleanup"];
// A goal that measures what the code does never leaves these four out: each can be run against any command. A static
// check or a build measures no behaviour, so there any class may be left out with a reason.
const STATIC_GOALS = ["build", "lint", "typecheck"];
const NEEDED = ["normal", "malformed-input", "flaky-test", "misleading-output"];
const neededClasses = (gates) => (gates.some((g) => !STATIC_GOALS.includes(g)) ? NEEDED : []);
const FLAKY_RUNS = 3;
const REASKS = 2; // how often a row is sent back for its signal before it stays blocked
const END_LINES = {
  complete: (n) => `ULTRAQA COMPLETE: Goal met after ${n} cycles`,
  "max-cycles": () => "ULTRAQA STOPPED: Max cycles",
  "same-failure": () => "ULTRAQA STOPPED: Same failure detected 3 times",
  blocked: (_n, why) => `ULTRAQA BLOCKED: ${why}`,
  error: (_n, why) => `ULTRAQA ERROR: ${why}`,
};

// Words in a field for a reason that give none ("없음", "-", "N/A"): read as an empty field. "상태 파일이 없음" is a reason.
const NOTHING = /^(?:(?:해당(?: ?사항)?[이은]? ?)?없(?:음|었음|습니다|다)|none|no|n\/?a|not applicable|null|nothing|false|[-–—]*)$/i;
const isReason = (v) => !NOTHING.test(String(v ?? "").trim().replace(/[\s.!]+$/, ""));

class Usage extends Error {}
const readJson = (p, fallback) => {
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return fallback;
  }
};
const readState = (d) => {
  const s = readJson(join(d, "state.md"), null);
  if (!s) throw new Stop("no-state", `state.md 가 없거나 읽을 수 없다: ${d}`);
  return s;
};
const writeState = (d, s) => writeFileSync(join(d, "state.md"), `${JSON.stringify(s, null, 2)}\n`, { mode: 0o600 });
export function readMatrix(d) {
  let text = "";
  try {
    text = readFileSync(join(d, "matrix.md"), "utf8");
  } catch {
    return [];
  }
  return text.split("\n").filter(Boolean).map((l) => JSON.parse(l));
}
const realRepo = (repo) => {
  try {
    return realpathSync.native(resolve(repo));
  } catch {
    throw new Stop("no-repo", `저장소 폴더가 없다: ${repo}`);
  }
};
const gatesOf = (v) => String(v || "").split(",").map((g) => g.trim()).filter(Boolean);

// ---- the checks (pure)

// A passed row rests on a scenario record of this cycle that passed and is that scenario's last record of the cycle:
// observed, its id scenario-*, verdict pass. A goal gate's record, a failed one, one of an earlier cycle or a pass a
// rerun of the same scenario has since failed is no ground for it (staleCheck adds the tree).
function restsOn(r, observed, cycle) {
  const rec = Number.isInteger(r.evidenceRef) ? observed.find((x) => x.seq === r.evidenceRef) : null;
  if (!rec || !String(rec.id).startsWith("scenario-") || rec.verdict !== "pass" || rec.iter !== cycle) return false;
  return observed.filter((x) => x.id === rec.id && x.iter === cycle).pop() === rec;
}

// The record numbers two or more passed rows cite: one scenario run covers one row, never several classes at once.
const sharedRefs = (rows) => {
  const seen = new Map();
  for (const r of rows.filter((x) => x.status === "pass")) seen.set(r.evidenceRef, (seen.get(r.evidenceRef) || 0) + 1);
  return new Set([...seen].filter(([, n]) => n > 1).map(([ref]) => ref));
};

// The last record of each goal gate whose command measures behaviour (`interactive` has no command of its own).
const goalRuns = (observed, gates) => gates.filter((g) => !STATIC_GOALS.includes(g)).map((g) => observed.filter((r) => r.id === g).pop()).filter(Boolean);

// The runs a flaky-test row rests on: its scenario's last records of this cycle in a row with one command, one tree and
// one result, the cited one among them. The result is a pass, or the `misleading` the goal gate itself has with that
// command (a suite with skipped tests never reads as a pass).
function streakOf(r, observed, cycle, goals) {
  const cited = observed.find((x) => x.seq === r.evidenceRef);
  if (!cited || !String(cited.id).startsWith("scenario-")) return [];
  const runs = observed.filter((x) => x.id === cited.id && x.iter === cycle).reverse();
  const last = runs[0];
  if (!last || (last.verdict !== "pass" && !goals.some((g) => g.verdict === "misleading" && last.verdict === "misleading" && g.cmd === last.cmd))) return [];
  const end = runs.findIndex((x) => x.cmd !== last.cmd || x.fingerprint !== last.fingerprint || x.verdict !== last.verdict);
  const streak = end === -1 ? runs : runs.slice(0, end);
  return streak.includes(cited) ? streak : [];
}

// The command of a record to run again: named by its gate and number, never written out (a shell may change it).
const sameAs = (r) => ({ cmd: r.cmd, timeout: r.timeout, again: `${r.id}:${r.seq}` });

// The runs the flaky-test class still needs: one row whose streak is long enough, with the goal's own command, is enough.
function repeatsLeft(rows, observed, cycle, goals) {
  const left = rows.map((r) => {
    const streak = streakOf(r, observed, cycle, goals);
    const own = !goals.length || goals.some((g) => g.cmd === streak[0].cmd);
    const from = own ? streak[0] : goals[0];
    return { row: r.id, id: streak[0].id, need: Math.max(0, FLAKY_RUNS - (own ? streak.length : 0)), iter: cycle, ...sameAs(from) };
  }).sort((a, b) => a.need - b.need);
  return left.slice(0, 1).filter((x) => x.need > 0);
}

// The matrix: every class has a row or is excluded with a reason, but for the four a goal that measures behaviour never
// leaves out; a row's status is one of four; a passed row names the passing scenario record of this cycle it rests on,
// a record no other passed row cites, and runs the repo (row() marks the ones that do not); the flaky-test class rests
// on repeated runs; a failed or blocked row is still open.
export function matrixCheck(rows, evidence = [], cycle = 0, gates = []) {
  const observed = evidence.filter((r) => r?.kind === "observed");
  const needed = neededClasses(gates);
  const goals = goalRuns(observed, gates);
  const covers = (r, c) => r.class === c && (r.status !== "excluded" || (!needed.includes(c) && isReason(r.excludeReason)));
  const missing = [...new Set([...CLASSES.map(([id]) => id), ...needed])].filter((c) => !rows.some((r) => covers(r, c)));
  const shared = sharedRefs(rows);
  const grounded = (r) => !shared.has(r.evidenceRef) && (r.class === "flaky-test" ? streakOf(r, observed, cycle, goals).length > 0 : restsOn(r, observed, cycle));
  const bad = rows.filter((r) => !STATUSES.includes(r.status) || (r.status === "pass" && !grounded(r))).map((r) => r.id);
  const open = rows.filter((r) => r.status === "fail" || r.status === "blocked").map((r) => r.id);
  const untouched = rows.filter((r) => r.status === "pass" && r.untouched).map((r) => r.id);
  const repeat = needed.length ? repeatsLeft(rows.filter((r) => r.class === "flaky-test" && r.status === "pass" && grounded(r)), observed, cycle, goals) : [];
  return { ok: rows.length > 0 && ![missing, bad, open, repeat, untouched].some((x) => x.length), missing, bad, open, repeat, untouched };
}

// Each goal gate's last observed record, and each record a passed row rests on, was made on the tree as it is now.
export function staleCheck(evidence, gates, rows, fingerprint) {
  const observed = evidence.filter((r) => r.kind === "observed");
  const last = gates.map((g) => observed.filter((r) => r.id === g).pop()).filter(Boolean);
  const cited = rows.filter((r) => r.status === "pass").map((r) => observed.find((x) => x.seq === r.evidenceRef) || { seq: r.evidenceRef, fingerprint: null });
  const stale = [...last, ...cited].filter((r) => r.fingerprint !== fingerprint).map((r) => r.seq);
  return { ok: stale.length === 0 && last.length === gates.length, stale, unrun: gates.filter((g) => !observed.some((r) => r.id === g)) };
}

// The goal gates as records: `interactive` is the drive scripts' scenario-* records (references/tmux-drive.md), as
// ralph-qa's `scenarios` is; with none it stays `interactive` (never run).
export function goalGates(gates, evidence) {
  const scenarios = [...new Set(evidence.filter((r) => r?.kind === "observed" && String(r.id).startsWith("scenario-")).map((r) => r.id))];
  return gates.flatMap((g) => (g !== "interactive" ? [g] : scenarios.length ? scenarios : [g]));
}

// The goal gates whose reruns are all a cycle still needs (a pass after a failure: two more on the same tree); none when
// another gate failed, was not run or ran on another tree.
function flakyOnly(gates) {
  const flaky = gates.filter((g) => g.state === "flaky");
  return gates.every((g) => ["pass", "misleading", "baseline", "flaky"].includes(g.state)) ? flaky : [];
}

// A cycle that only ran again what a flaky gate of the cycle before asked for: nothing failed in either, on one tree.
function rerunCycle(observed, gates, before, cycle) {
  const mine = observed.filter((r) => r.iter === cycle);
  const past = observed.filter((r) => r.iter <= before);
  const last = new Map(past.filter((r) => r.iter === before).map((r) => [r.id, r]));
  const tree = mine[0].fingerprint;
  return mine.every((r) => r.verdict === "pass" && r.fingerprint === tree)
    && [...last.values()].every((r) => r.verdict !== "fail" && r.verdict !== "timeout" && r.fingerprint === tree)
    && flakyOnly(gateConjunct(past, goalGates(gates, past), tree, before).gates).length > 0;
}

// The cycles the limit counts: the number the records reached, less the cycles that were reruns alone.
function spentCycles(observed, gates, cycle) {
  const seen = [...new Set(observed.map((r) => r.iter))].filter((n) => n > 0).sort((a, b) => a - b);
  return cycle - seen.filter((n, i) => i > 0 && rerunCycle(observed, gates, seen[i - 1], n)).length;
}

// The reruns a run wants once nothing in its gates is to be fixed: a flaky gate's, the flaky-test row's, and with no
// such row its three runs, under a scenario number no record has.
function rerunsWanted({ gates, matrix }, observed, cycle, names) {
  const flaky = flakyOnly(gates.gates);
  if (!gates.ok && !flaky.length) return [];
  const again = flaky.map((g) => ({ id: g.id, need: g.need, iter: cycle, ...sameAs(observed.filter((r) => r.id === g.id).pop()) }));
  const goal = matrix.missing.includes("flaky-test") && goalRuns(observed, names)[0];
  const next = Math.max(0, ...observed.map((r) => Number(/^scenario-(\d+)$/.exec(r.id)?.[1] || 0))) + 1;
  const first = goal ? [{ id: `scenario-${next}`, need: FLAKY_RUNS, iter: cycle, ...sameAs(goal) }] : [];
  return [...again, ...matrix.repeat.filter((r) => !again.some((g) => g.id === r.id)), ...first];
}

// Those reruns when they are all that is left; none when anything else is.
function rerunsLeft(checks, wanted) {
  const { matrix } = checks;
  const others = Object.entries(checks).every(([k, c]) => c.ok || k === "gates" || k === "matrix");
  return others && (matrix.ok || (matrix.repeat.length && ![matrix.missing, matrix.bad, matrix.open, matrix.untouched].some((x) => x.length))) ? wanted : [];
}

// Each as a whole command to run `times` times as it is: the number after --iter is the cycle, never the count of runs.
// On Windows the shell is Git Bash or PowerShell, and a path is written as both read it: with /, and with a ' in it in "".
function quoted(p, platform = process.platform) {
  if (platform !== "win32") return `'${p.replaceAll("'", "'\\''")}'`;
  const path = p.replaceAll("\\", "/");
  return path.includes("'") ? `"${path}"` : `'${path}'`;
}
export const runsOf = (wanted, d, repo, platform) => wanted.map((r) => ({
  times: r.need, command: `node ${quoted(join(dirname(fileURLToPath(import.meta.url)), "gate-evidence.mjs"), platform)} run --dir ${quoted(d, platform)} --id ${r.id} --again ${r.again} --iter ${r.iter} --cwd ${quoted(repo, platform)}`,
}));

const todoOf = (rerun, cycle) => (rerun.length ? `고칠 것이 없고 흔들림 재실행만 남음. 순환 번호를 올리지 않고 같은 작업 트리에서 \`gate-evidence.mjs run\` 을 \`--iter ${cycle}\` 로 더 돌림: ${rerun.map((g) => `${g.id} ${g.need}번`).join(", ")}. \`runs\` 의 \`command\` 를 \`times\` 번 글자 그대로 돌림. ${rerun.filter((g) => g.row).map((g) => `${g.row} 행의 evidenceRef 는 ${g.id} 의 마지막 기록 번호로 둠. `).join("")}그 뒤 status 를 다시 봄` : null);

const untouchedTodo = (ids) => (ids.length ? `${ids.join(", ")}: 명령과 하네스에 저장소의 파일도 목표 명령도 없음. 실행기나 sleep 만 재는 행은 근거가 아님. 저장소의 코드나 목표 명령을 실행하게 고쳐 다시 돌리고 행을 다시 씀. 저장소에 해당하는 것이 없으면 까닭을 적어 excluded 로 바꿈. 이미 저장소를 실행하면 실행하는 파일의 경로를 행의 touches 에 적음` : null);

const todos = (...list) => list.filter(Boolean).join("\n") || null;

// A row sent back for its signal: what to do, and after REASKS times that it stays as it is.
const unseenTodo = (rows) => rows.filter((r) => r.unseen).map(({ id, unseen: { why, times } }) => `${id}: pass 로 세지 않고 blocked 로 적음(${why}). ${times > REASKS
  ? "하네스를 더 고치지 않음. 이 행을 blocked 로 두고 나머지를 마친 뒤 finish --end blocked 로 끝냄"
  : "하네스가 expected 의 신호를 재어 그 줄로 찍고, 두 값이 같을 때만 0 으로 끝나게 고침. 다시 돌린 기록 번호로 행을 다시 씀. 잰 값이 기대와 다르면 fail 로 적음"}`).join("\n") || null;

export function statusOf({ evidence, rows, gates, fingerprint }) {
  const observed = evidence.filter((r) => r.kind === "observed");
  const cycle = Math.max(0, ...observed.map((r) => r.iter));
  const same = repeatedFailures(evidence);
  const goal = goalGates(gates, evidence);
  const spent = spentCycles(observed, gates, cycle);
  const checks = {
    sameFailure: { ok: same.length === 0, signatures: same },
    maxCycles: { ok: spent <= MAX_CYCLES, cycle, spent, max: MAX_CYCLES },
    matrix: matrixCheck(rows, evidence, cycle, gates),
    staleEvidence: staleCheck(evidence, goal, rows, fingerprint),
    gates: gateConjunct(evidence, goal, fingerprint, cycle),
  };
  const complete = Object.values(checks).every((c) => c.ok);
  const wanted = complete ? [] : rerunsWanted(checks, observed, cycle, gates);
  const rerun = rerunsLeft(checks, wanted);
  return { complete, cycle, checks, wanted, rerun, todo: todoOf(rerun, cycle) ?? todos(untouchedTodo(checks.matrix.untouched), unseenTodo(rows)), next: nextLine(complete, checks, rerun) };
}

function nextLine(complete, checks, rerun) {
  const { spent } = checks.maxCycles;
  if (complete) return END_LINES.complete(spent);
  if (!checks.sameFailure.ok) return END_LINES["same-failure"]();
  return spent >= MAX_CYCLES && !rerun.length ? END_LINES["max-cycles"]() : null;
}

// Whether `end` may be claimed with this status: COMPLETE only when every check holds; the two STOPPED lines only
// when status says so; BLOCKED and ERROR need a reason.
const needsWhy = (_st, why) => (isReason(why) ? null : `--why 에 까닭이 없다${String(why || "").trim() && `("${String(why).trim()}" 은 까닭이 아님)`}`);
const END_RULES = {
  complete: (st) => (st.complete ? null : `COMPLETE 를 거부한다: ${Object.entries(st.checks).filter(([, c]) => !c.ok).map(([k]) => k).join(", ")}`),
  "same-failure": (st) => (st.checks.sameFailure.ok ? "같은 실패 3회가 기록에 없다" : null),
  "max-cycles": (st) => {
    if (st.rerun.length) return `한도로 끝낼 실패가 없다. ${st.todo}`;
    return st.checks.maxCycles.spent >= MAX_CYCLES ? null : `순환이 ${st.checks.maxCycles.spent} 번이라 아직 한도가 아니다`;
  },
  blocked: needsWhy,
  error: needsWhy,
};
export function endAllowed(end, st, why) {
  return Object.prototype.hasOwnProperty.call(END_RULES, end) ? END_RULES[end](st, why) : `모르는 종료다: ${end}`;
}

// ---- commands

async function current(d, ctx) {
  const state = readState(d);
  const evidence = readEvidence(d);
  const snap = await snapshot(state.repo, ctx.env);
  return { state, evidence, rows: readMatrix(d), fingerprint: snap.fingerprint, head: snap.head, snap };
}

async function init(o, ctx) {
  const repo = realRepo(o.repo);
  const gates = gatesOf(o.gates);
  if (!gates.length) throw new Usage("--gates 에 목표 게이트를 하나 이상 준다(tests, build, lint, typecheck, custom, interactive)");
  requireGitTree(repo, ctx.env, "--repo");
  if (o.resume) return resume(repo, ctx);
  const snap = await snapshot(repo, ctx.env);
  const { dir } = makeRunFolder(ctx, "ultraqa");
  const state = { repo, gates, head: snap.head, fingerprint: snap.fingerprint, startedAt: new Date().toISOString(), finished: null };
  writeState(dir, { ...state, files: treeFiles(snap, snap.head, ctx.env) }); // the report tells the run's changes from those that were there
  writeFileSync(join(dir, "matrix.md"), "", { mode: 0o600 });
  return [{ ok: true, dir, resumed: false, ...state }, 0];
}

// The unfinished runs of this repo under the known bases, newest first.
function unfinished(repo, ctx) {
  const found = [];
  for (const base of bases(ctx).known) {
    let names = [];
    try {
      names = readdirSync(base).filter((n) => /^ultraqa\.[A-Za-z0-9]+$/.test(n));
    } catch {
      continue;
    }
    for (const n of names) {
      try {
        const { d } = runFolder(join(base, n), ctx, KIND);
        const s = readState(d);
        if (s.repo === repo && !s.finished) found.push({ d, s, at: statSync(join(d, "state.md")).mtimeMs });
      } catch {
        /* not a run folder of this account, or no state */
      }
    }
  }
  return found.sort((a, b) => b.at - a.at);
}

// Resumed only when the repo's HEAD and work tree are what the run last saw (its last observed record, else init).
async function resume(repo, ctx) {
  const runs = unfinished(repo, ctx);
  if (!runs.length) throw new Stop("no-resume", `이어 갈 끝나지 않은 실행이 없다: ${repo}`);
  const { d, s } = runs[0];
  const snap = await snapshot(repo, ctx.env);
  const lastSeen = readEvidence(d).filter((r) => r.kind === "observed").pop()?.fingerprint || s.fingerprint;
  if (snap.head !== s.head || snap.fingerprint !== lastSeen) {
    throw new Stop("no-resume", `HEAD 나 작업 트리가 그 실행이 마지막에 본 것과 다르다. 새로 시작한다: ${d}`);
  }
  const st = statusOf({ evidence: readEvidence(d), rows: readMatrix(d), gates: s.gates, fingerprint: snap.fingerprint });
  const { files: _files, ...shown } = s;
  return [{ ok: true, dir: d, resumed: true, cycle: st.cycle, nextCycle: st.rerun.length ? st.cycle : st.cycle + 1, todo: st.todo, runs: runsOf(st.wanted, d, repo, ctx.platform), ...shown }, 0];
}

// Whether a passed row's run left the repo alone: its record's command and harness name nothing of it, nor does `touches`.
function leavesRepoAlone(r, d, { repo, gates }, env) {
  const observed = readEvidence(d).filter((x) => x.kind === "observed");
  const rec = observed.find((x) => x.seq === r.evidenceRef);
  if (r.status !== "pass" || !rec) return false;
  const about = { repo, env, goals: observed.filter((x) => gates.includes(x.id)).map((x) => x.cmd) };
  const text = harnessText(rec.cmd, d);
  return text !== null && ![text, r.touches].some((t) => t && touchesRepo(t, about));
}

// Why a passed row's record shows no signal seen, or null. The goal's own command, letter for letter, has no harness: its
// verdict is the signal.
function unseenIn(r, d, gates) {
  const observed = readEvidence(d).filter((x) => x.kind === "observed");
  const rec = observed.find((x) => x.seq === r.evidenceRef);
  if (r.status !== "pass" || rec?.verdict !== "pass" || observed.some((x) => gates.includes(x.id) && x.cmd === rec.cmd)) return null;
  try {
    return unseenWhy(outputText(rec.output).text, harnessText(rec.cmd, d));
  } catch (e) {
    return `기록 ${rec.seq} 의 출력 파일을 읽지 못함(${e.code || e.message})`;
  }
}

// A row that leaves its class out: a class this goal may leave out, and a reason.
function checkExcluded(r, gates, d) {
  if (neededClasses(gates).includes(r.class)) throw new Usage(`${r.class} 는 이 목표(${gates.join(", ")})에서 뺄 수 없다. ${r.class === "flaky-test" ? `목표 명령을 같은 작업 트리에서 scenario-<번호> 로 ${FLAKY_RUNS}번 돌려 근거로 든다` : "실제로 돌린 행을 둔다"}`);
  if (!isReason(r.excludeReason)) throw new Usage(`excludeReason 에 까닭이 없다(적은 값: "${String(r.excludeReason ?? "").slice(0, 40)}"). 이 저장소에서 ${r.class} 를 돌려 볼 수 없는 까닭을 적거나(예: 읽거나 쓰는 상태 파일이 없음) 실제로 돌린 행으로 바꾼다. 고친 행을 표준 입력으로 다시 넣는다: ${command("row", d)}`);
}

function readRow(ctx) {
  const r = JSON.parse(String(ctx.stdin()).trim() || "null");
  if (!r || typeof r !== "object" || !/^[A-Za-z0-9._-]{1,64}$/.test(String(r.id))) throw new Usage("행은 id(영숫자, . _ - 64자까지)가 있는 JSON 객체다");
  if (!CLASSES.some(([c]) => c === r.class) && r.class !== "normal") throw new Usage(`class 는 9분류의 id 나 normal 이다: ${String(r.class).slice(0, 40)}`);
  if (!STATUSES.includes(r.status)) throw new Usage(`status 는 ${STATUSES.join(", ")} 가운데 하나다`);
  return r;
}

function row(o, ctx) {
  const { d } = runFolder(o.dir, ctx, KIND);
  const r = readRow(ctx), state = readState(d), { gates } = state;
  if (r.status === "excluded") checkExcluded(r, gates, d);
  const clean = Object.fromEntries(ROW_KEYS.filter((k) => k in r).map((k) => [k, r[k]]));
  if (leavesRepoAlone(clean, d, state, ctx.env)) clean.untouched = true;
  const before = readMatrix(d), why = unseenIn(clean, d, gates);
  if (why) Object.assign(clean, { status: "blocked", excludeReason: why, unseen: { why, times: (before.find((x) => x.id === clean.id)?.unseen?.times || 0) + 1 } });
  const todo = todos(untouchedTodo(clean.untouched ? [clean.id] : []), unseenTodo([clean]));
  const rows = before.filter((x) => x.id !== clean.id).concat(clean);
  writeFileSync(join(d, "matrix.md"), rows.map((x) => JSON.stringify(x)).join("\n") + "\n", { mode: 0o600 });
  return [{ ok: true, rows: rows.length, row: clean, ...(todo ? { todo } : {}) }, 0];
}

async function status(o, ctx) {
  const { d } = runFolder(o.dir, ctx, KIND);
  const c = await current(d, ctx);
  const st = statusOf({ evidence: c.evidence, rows: c.rows, gates: c.state.gates, fingerprint: c.fingerprint });
  const { wanted, ...shown } = st;
  return [{ ok: true, ...shown, runs: runsOf(wanted, d, c.state.repo, ctx.platform), finished: c.state.finished }, st.complete ? 0 : 1];
}

async function finish(o, ctx) {
  const { d } = runFolder(o.dir, ctx, KIND);
  const c = await current(d, ctx);
  const st = statusOf({ evidence: c.evidence, rows: c.rows, gates: c.state.gates, fingerprint: c.fingerprint });
  const refused = endAllowed(o.end, st, o.why);
  const again = END_RULES[o.end] === needsWhy ? `무엇에 막혔는지(본 오류나 모순과 그 자리)를 적어 다시 실행함: ${command("finish", d)} --end ${o.end} --why '<까닭>'` : st.todo;
  if (refused) return [{ ok: false, refused, next: st.next, todo: again, runs: runsOf(st.wanted, d, c.state.repo, ctx.platform), checks: st.checks }, 1];
  const line = END_LINES[o.end](st.checks.maxCycles.spent, String(o.why || "").trim());
  writeState(d, { ...c.state, finished: { end: o.end, line, at: new Date().toISOString() } });
  return [{ ok: true, line, todo: `${join(d, "notes.md")} 에 아래 notes 의 꼴로 아는 것만, 항목마다 한 문장으로 적은 뒤 실행함: ${command("report", d)}`, notes: NOTES }, 0];
}

const command = (name, d) => `node ${quoted(fileURLToPath(import.meta.url))} ${name} --dir ${quoted(d)}`;
const outsideOf = (d, rows) => rows.map((r) => r.cleanup).filter((p) => typeof p === "string" && p.trim() && !resolve(d, p).startsWith(d + sep));

async function reportFor(d, ctx) {
  const c = await current(d, ctx);
  const st = statusOf({ evidence: c.evidence, rows: c.rows, gates: c.state.gates, fingerprint: c.fingerprint });
  const { notes, problem, saidNone } = readNotes(d);
  const built = buildReport({ ...c, d, st, notes, saidNone, files: treeFiles(c.snap, c.state.head, ctx.env), outside: outsideOf(d, c.rows), max: MAX_CYCLES });
  return { ...built, problem, finished: Boolean(c.state.finished) };
}

async function report(o, ctx) {
  const { d } = runFolder(o.dir, ctx, KIND);
  const { short, missing, blank, problem, finished } = await reportFor(d, ctx);
  const gaps = missing.length ? `"기록 없음" 으로 남은 칸: ${missing.join(", ")}. 아는 것이 있으면 ${join(d, "notes.md")} 에 아래 꼴로 더하고 report 를 다시 실행함${blank.length ? `. 적을 것이 없었으면 [] 로 적는 칸: ${blank.join(", ")}` : ""}\n${JSON.stringify(Object.fromEntries(missing.map((k) => [k, NOTES[k]])))}` : null;
  const lines = [problem, finished ? null : "아직 finish 를 거치지 않음. 끝낼 것이면 finish 를 먼저 실행함", gaps].filter(Boolean);
  const draft = short("온전한 보고서: cleanup 이 파일로 남기고 경로를 적음");
  return [{ text: `${lines.map((l) => `${l}\n`).join("")}\n[초안]\n${draft}\n[초안 끝]\n다음: 아직 보내지 않고 ${command("cleanup", d)} 를 실행함. 보낼 글은 그 명령이 냄\n` }, 0];
}

// What to do comes after the text, as the output's last line. Room for the model's own words below it: with none, it
// wrote the whole text anew.
const SEND = "사용자는 이 출력을 보지 못함. 두 표지 사이의 줄을 모두 그대로, 언어도 그대로 지금 마지막 답으로 보냄. 빼거나 바꾸는 줄이 없음. 더할 말은 그 아래에 한두 줄만 쓰고, 행 수와 기록 수와 횟수는 적지 않음(위 줄이 이미 말함). COMPLETE, STOPPED, BLOCKED, ERROR 모두 같음";
const sendText = (text) => `\n[보낼 글]\n${text}\n[보낼 글 끝]\n다음: ${SEND}\n`;
const paths = (list) => list.map((x) => `\`${x}\``).join(", ");

// The report first, then the run folder alone. A path a row's cleanup names outside it is reported, never removed. A
// report that cannot be written keeps the folder; a run none can be made for (no readable state) is still removed, and
// one whose removal stopped part way keeps the report made from all its records.
async function cleanup(o, ctx) {
  const { d } = runFolder(o.dir, ctx, KIND);
  const outside = outsideOf(d, readMatrix(d));
  const places = reportPlaces(d, ctx);
  let saved = savedReport(places);
  if (!saved) {
    const made = await reportFor(d, ctx).catch((e) => ({ why: `보고 글을 만들지 못함: ${e.message}` }));
    try {
      saved = made.why ? { why: made.why } : saveReport(places, made, ctx);
    } catch (e) {
      if (!(e instanceof Stop)) throw e;
      return [{ ...stopJson(e), kept: d, text: sendText(made.short(`온전한 보고서: 쓰지 못함(${paths(e.detail)}). 그래서 실행 폴더를 지우지 않음: \`${d}\``)) }, 3];
    }
  }
  return removeAfter(d, saved, outside, ctx);
}

function removeAfter(d, { file, short, why }, outside, ctx) {
  const about = { outside, ...(why ? { noReport: why } : { report: file }) };
  try {
    return [{ ok: true, ...removeRunFolder(d, ctx, KIND), ...about, ...(why ? {} : { text: sendText(short) }) }, 0];
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    return [{ ...stopJson(e), ...about, ...(why ? {} : { text: sendText(`${short}\n- 실행 폴더를 다 지우지 못함: ${paths(e.detail)}`) }) }, 3];
  }
}

const FLAGS = { init: ["repo", "gates", "resume!"], row: ["dir"], status: ["dir"], finish: ["dir", "end", "why"], report: ["dir"], cleanup: ["dir"] };
const REQUIRED = { init: ["repo", "gates"], row: ["dir"], status: ["dir"], finish: ["dir", "end"], report: ["dir"], cleanup: ["dir"] };

function readFlag(spec, rest, i, o) {
  const m = /^--([a-z]+)(?:=([\s\S]*))?$/.exec(rest[i]);
  const flag = m && spec.find((f) => f.replace(/!$/, "") === m[1]);
  if (!flag) throw new Usage(`모르는 인자다: ${String(rest[i]).slice(0, 80)}`);
  if (m[1] in o) throw new Usage(`--${m[1]} 를 두 번 줬다`);
  if (flag.endsWith("!")) return (o[m[1]] = true) && i + 1;
  const value = m[2] !== undefined ? m[2] : rest[i + 1];
  if (value === undefined) throw new Usage(`--${m[1]} 에 값이 없다`);
  o[m[1]] = value;
  return m[2] !== undefined ? i + 1 : i + 2;
}

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!Object.prototype.hasOwnProperty.call(FLAGS, command)) throw new Usage(`모르는 명령이다: ${command ?? "(없음)"}`);
  const o = {};
  for (let i = 0; i < rest.length; ) i = readFlag(FLAGS[command], rest, i, o);
  for (const r of REQUIRED[command]) if (!(r in o)) throw new Usage(`--${r} 가 필요하다`);
  return { command, o };
}

const COMMANDS = { init, row, status, finish, report, cleanup };

// A stop as JSON: what it is, its line, its paths, and for not-a-git-tree the folder it checked.
const stopJson = (e) => ({ ok: false, stop: e.code, message: `ultraqa: ${e.message}`, detail: e.detail, ...(e.checked ? { checked: e.checked } : {}) });

function failure(e, out, err) {
  if (e instanceof Stop) {
    out.write(`${JSON.stringify(stopJson(e), null, 2)}\n`);
    return 3;
  }
  err.write(e instanceof Usage || e instanceof SyntaxError ? `ultraqa: ${e.message}\n` : `ultraqa: 내부 오류(${e?.code || e?.name || "error"}): ${String(e?.message || e).split("\n")[0]}\n`);
  return 2;
}

export async function main(argv, io = {}) {
  const ctx = { env: io.env || process.env, platform: io.platform || process.platform, stdin: io.stdin || (() => readFileSync(0, "utf8")) };
  const out = io.stdout || process.stdout;
  try {
    const { command, o } = parseArgs(argv);
    const [result, code] = await COMMANDS[command](o, ctx);
    const { text = "", ...json } = result;
    out.write((Object.keys(json).length ? `${JSON.stringify({ command, ...json }, null, 2)}\n` : "") + text);
    return code;
  } catch (e) {
    return failure(e, out, io.stderr || process.stderr);
  }
}

const invokedDirectly = () => {
  // a path realpath cannot read is compared as given (resolve): answering false made the command exit 0 doing nothing.
  const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
  return Boolean(process.argv[1]) && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url));
};

if (invokedDirectly()) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
