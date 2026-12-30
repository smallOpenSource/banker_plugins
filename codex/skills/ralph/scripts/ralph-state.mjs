#!/usr/bin/env node
/**
 * ralph-state: the record of one banker ralph run (Codex), and the check that decides when it may end. The record is
 * <g>/ralph.md in the ralph-qa gate folder <g> the run's gates use (gate-evidence.mjs init). It is not kept in the
 * repo: an untracked file there would change the work tree fingerprint every gate record is judged by.
 *
 *   start   --dir <g> --cwd <repo> --task <text> [--plan <path>] (--gates <a,b> | --no-gates <reason>) [--max <n>]
 *           [--no-deslop]                            a new run at iteration 0; baseline "run" when the tree has no change
 *   next    --dir <g>                                the next iteration (1, 2, ...), up to --max; the same one (`held`)
 *                                                    while the tree has not changed and only reruns, a slop pass or a
 *                                                    review are left. `next`, `check`, `verdict` and a refused `done`
 *                                                    hand back `todo`: what to do now, with the commands
 *   diff    --dir <g> --cwd <repo>                   plain text: what changed since the run's start HEAD (the untracked
 *                                                    files too), then a last line `seen: <value>` for this tree
 *   deslop  --dir <g> --cwd <repo> --seen <value> --note <text>
 *                                                    this iteration's slop pass over the changed files, on the tree now;
 *                                                    <value> is from `diff`, so a note cannot be written ahead of the
 *                                                    change it judges. A script that runs `diff` and hands the value on
 *                                                    without anyone reading it gets through: no program can tell
 *   accept-baseline --dir <g> --cwd <repo> --id <gate> --reason <text>
 *                                                    a gate that fails as it did before the change, said not to be this
 *                                                    task's; counts only with a reviewer's APPROVE recorded after it
 *   evidence --dir <g>                               this iteration's gate records and accepted baselines, for a reviewer;
 *                                                    `reviewerLines` go into the reviewer's instructions as they are
 *   verdict --dir <g> --cwd <repo> --by <reviewer-N> --verdict APPROVE|REJECT --fingerprint <fp> --note <text>
 *           [--blockers <n>]                         a fresh reviewer's word on the tree it was shown (<fp> from check)
 *   check   --dir <g> --cwd <repo>                   exit 0 when this iteration may end the run, 1 with what is missing
 *   done    --dir <g> --cwd <repo>                   check, then status complete; exit 1 and no change when check fails
 *   stop    --dir <g> --reason <text>                status stopped: a blocker the user must see
 *   adopt   --dir <g>                                this Codex session (CODEX_THREAD_ID) takes over the run (a resume)
 *   status  --dir <g> [--cwd <repo>]                 the record, and the check when --cwd is given
 *   find    --cwd <repo>                             this repo's runs under the known bases, newest first
 *
 * continueFor() is what the Codex Stop hook (hooks/ralph-continue-codex.mjs) asks: while the session that started a
 * run (CODEX_THREAD_ID at start) still has it active, the turn may not end. Five stops in a row with no change to the
 * record or the gate evidence let it end, so a run that cannot move on never loops for ever.
 *
 * Every change to the record is made under <g>/.ralph.lock, so two calls at once never lose a verdict. Out: one JSON
 * object on stdout; exit 2 for a usage or internal error, 3 for a stop. The gate commands themselves run through
 * gate-evidence.mjs (a byte-identical copy of ralph-qa's), never through this program. No network, no shell.
 */
import { createHash, randomBytes } from "node:crypto";
import { closeSync, existsSync, openSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gateConjunct, readEvidence, repeatedFailures } from "./gate-evidence.mjs";
import { Stop, bases, hashFile, listDir, lstatOr, norm, realOr, requireGitTree, runFolder, snapshot, spawnFiles } from "./run-folder.mjs";

const GATES_KIND = "ralph-qa-gates";
const STATE = "ralph.md";
const LOCK = ".ralph.lock";
const TEXT_MAX = 4000;
const REVIEWER = /^reviewer-[1-9][0-9]?$/;
const STATUSES = new Set(["active", "complete", "stopped"]);
const LOCK_WAIT_MS = 10000;
const LOCK_STALE_MS = 60000;
const CONTINUE = ".ralph-continue.md";
const CONTINUE_LIMIT = 5;
const CONTINUE_TOTAL = 100;
const SAME_STOP_MS = 3000;
const HOOK_LOCK_WAIT_MS = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class Usage extends Error {}

const FLAGS = {
  start: ["dir", "cwd", "task", "plan", "gates", "no-gates", "max", "no-deslop"], next: ["dir"],
  verdict: ["dir", "cwd", "by", "verdict", "fingerprint", "note", "blockers"], diff: ["dir", "cwd"], deslop: ["dir", "cwd", "seen", "note"],
  "accept-baseline": ["dir", "cwd", "id", "reason"], evidence: ["dir"],
  check: ["dir", "cwd"], done: ["dir", "cwd"], stop: ["dir", "reason"], status: ["dir", "cwd"], find: ["cwd"], adopt: ["dir"],
};
const REQUIRED = {
  start: ["dir", "cwd", "task"], next: ["dir"], verdict: ["dir", "cwd", "by", "verdict", "fingerprint", "note"], diff: ["dir", "cwd"], deslop: ["dir", "cwd", "note"],
  "accept-baseline": ["dir", "cwd", "id", "reason"], evidence: ["dir"],
  check: ["dir", "cwd"], done: ["dir", "cwd"], stop: ["dir", "reason"], status: ["dir"], find: ["cwd"], adopt: ["dir"],
};
const BOOLEAN = new Set(["no-deslop"]);

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!Object.prototype.hasOwnProperty.call(FLAGS, command)) throw new Usage(`모르는 명령이다: ${command ?? "(없음)"}`);
  const o = {};
  for (let i = 0; i < rest.length; ) i = readFlag(FLAGS[command], rest, i, o);
  for (const r of REQUIRED[command]) if (!(r in o)) throw new Usage(`--${r} 가 필요하다`);
  return { command, o };
}

// One `--name value`, `--name=value` or boolean `--name` at rest[i] into o; gives the index of the next one. A value
// that starts with -- is taken only in the `--name=value` form: `--task --gates` is a missing value, not a task.
function readFlag(spec, rest, i, o) {
  const m = /^--([a-z][a-z-]*)(?:=([\s\S]*))?$/.exec(rest[i]);
  if (!m || !spec.includes(m[1])) throw new Usage(`모르는 인자다: ${String(rest[i]).slice(0, 80)}`);
  if (m[1] in o) throw new Usage(`--${m[1]} 를 두 번 줬다`);
  if (BOOLEAN.has(m[1])) {
    if (m[2] !== undefined) throw new Usage(`--${m[1]} 는 값을 받지 않는다`);
    o[m[1]] = true;
    return i + 1;
  }
  const inline = m[2] !== undefined;
  const value = inline ? m[2] : nextValue(rest[i + 1]);
  if (value === undefined) throw new Usage(`--${m[1]} 에 값이 없다`);
  o[m[1]] = value;
  return inline ? i + 1 : i + 2;
}
const nextValue = (v) => (v === undefined || v.startsWith("--") ? undefined : v);

const whole = (v, name, min, max) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new Usage(`--${name} 는 ${min}~${max} 정수다: ${String(v).slice(0, 20)}`);
  return n;
};
const text = (v, name) => {
  const s = String(v).trim();
  if (!s) throw new Usage(`--${name} 가 비었다`);
  return s.slice(0, TEXT_MAX);
};
// 까닭 칸에 적어도 까닭이 아닌 말("없음", "-", "N/A"). 빈 칸과 같게 봄. 뜻이 있는 글("상태 파일이 없음")은 까닭임
const NOTHING = /^(?:(?:해당(?: ?사항)?[이은]? ?)?없(?:음|었음|습니다|다)|none|no|n\/?a|not applicable|null|nothing|false|[-–—]*)$/i;
const isReason = (v) => !NOTHING.test(String(v ?? "").trim().replace(/[\s.!]+$/, ""));
const reasonOf = (v, name, what) => {
  const s = text(v, name);
  if (!isReason(s)) throw new Usage(`--${name} 의 "${s}" 는 까닭이 아니다. ${what} 적고 같은 명령을 다시 부른다`);
  return s;
};
const GATE_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const gateIds = (v) => {
  const ids = String(v).split(",").map((g) => g.trim()).filter(Boolean);
  const bad = ids.find((g) => !GATE_ID.test(g));
  if (bad !== undefined) throw new Usage(`게이트 id 는 영소문자, 숫자, - 로 48자까지다: ${bad.slice(0, 60)}`);
  if (!ids.length) throw new Usage("--gates 가 비었다");
  return [...new Set(ids)];
};

// ---- the record and its lock

const statePath = (d) => join(d, STATE);
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// The shape every command relies on; anything else is a record this program did not write.
function validState(s) {
  const arrays = ["gates", "verdicts", "deslops", "accepts"].every((k) => Array.isArray(s?.[k]));
  const strings = ["repo", "task", "startFingerprint", "baseline"].every((k) => typeof s?.[k] === "string");
  const numbers = ["iter", "max", "seq"].every((k) => Number.isInteger(s?.[k]));
  return s?.kind === "banker-ralph" && s.v === 1 && STATUSES.has(s.status) && arrays && strings && numbers;
}

function readState(d) {
  let raw;
  try {
    raw = readFileSync(statePath(d), "utf8");
  } catch {
    throw new Stop("not-started", `이 게이트 폴더에 ralph 기록이 없다(start 를 먼저): ${d}`);
  }
  let s = null;
  try {
    s = JSON.parse(raw);
  } catch {
    /* below */
  }
  if (!validState(s)) throw new Stop("bad-state", `ralph 기록을 읽을 수 없다: ${statePath(d)}`);
  return s;
}

// Windows may refuse the move for a moment while a scanner holds the file: a few short retries.
function moveOver(tmp, file) {
  for (let i = 0; ; i += 1) {
    try {
      renameSync(tmp, file);
      return;
    } catch (e) {
      if (i >= 4 || !["EPERM", "EBUSY", "EACCES"].includes(e.code)) throw e;
      sleep(100);
    }
  }
}

// Written whole to a new file, then moved over the old one: a stop part way leaves the old record.
function writeState(d, s) {
  const tmp = join(d, `.${STATE}.${randomBytes(6).toString("hex")}.tmp`);
  writeFileSync(tmp, `${JSON.stringify(s, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  moveOver(tmp, statePath(d));
}

// The lock's content names its holder: only the holder removes it, never a lock someone else took after a stale one.
function takeLock(p) {
  const token = `${process.pid} ${new Date().toISOString()} ${Math.random().toString(36).slice(2)}\n`;
  const fd = openSync(p, "wx", 0o600);
  writeSync(fd, token);
  closeSync(fd);
  return token;
}

function dropLock(p, token) {
  try {
    if (readFileSync(p, "utf8") === token) unlinkSync(p);
  } catch {
    /* gone already */
  }
}

const unlinkGone = (p) => {
  try {
    unlinkSync(p);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
};

// A lock left by a process that died is old: removed after a minute. A live call holds it for milliseconds.
function staleLock(p) {
  try {
    return Date.now() - statSync(p).mtimeMs > LOCK_STALE_MS;
  } catch {
    return false;
  }
}

// fn runs with <g>/.ralph.lock held: the read, the change and the write of the record as one step.
function locked(d, fn, waitMs = LOCK_WAIT_MS) {
  const p = join(d, LOCK);
  let token;
  for (const until = Date.now() + waitMs; !token; ) {
    try {
      token = takeLock(p);
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      if (staleLock(p)) unlinkGone(p);
      else if (Date.now() > until) throw new Stop("busy", `다른 ralph-state 호출이 기록을 쥐고 있다: ${p}`);
      else sleep(50);
    }
  }
  try {
    return fn();
  } finally {
    dropLock(p, token);
  }
}

// read, change, write under the lock; `change` returns the command's result.
const update = (d, change) => locked(d, () => {
  const s = readState(d);
  const result = change(s);
  writeState(d, s);
  return result;
});

const gateFolder = (o, ctx) => runFolder(o.dir, ctx, [GATES_KIND]).d;

// The repo the command names must be the run's: a check against another tree would judge the wrong work.
async function treeOf(o, ctx, repo) {
  const snap = await snapshot(resolve(o.cwd), ctx.env);
  if (!snap.git) throw new Stop("not-a-git-tree", `git 저장소가 아니다: ${resolve(o.cwd)}`);
  if (repo && norm(ctx, realOr(snap.root)) !== norm(ctx, realOr(repo))) throw new Stop("other-repo", `이 실행의 저장소가 아니다: ${snap.root} (실행은 ${repo})`);
  return snap;
}

const active = (s) => {
  if (s.status !== "active") throw new Stop("not-active", `이 실행은 이미 ${s.status} 다`);
};
const iterating = (s, what) => {
  active(s);
  if (s.iter < 1) throw new Stop("no-iteration", `반복 1 전에는 ${what}을 적지 않는다(next 를 먼저)`);
};
const stamp = (s) => ({ seq: (s.seq += 1), at: new Date().toISOString() });

// No change at all: `git status` prints nothing. Its output goes to a file, not a Node pipe (the Codex Linux sandbox
// can lose a pipe's output, and an empty output would read as clean); any error reads as not clean.
function cleanTree(root, env) {
  const cwd = existsSync(homedir()) ? homedir() : tmpdir();
  const r = spawnFiles("git", ["-c", "core.fsmonitor=false", "-C", root, "status", "--porcelain=v1", "-z", "--untracked-files=all"], { cwd, env, windowsHide: true });
  return r.status === 0 && !r.error && Buffer.isBuffer(r.stdout) && r.stdout.length === 0;
}

// `git diff --quiet HEAD` by its exit code alone (1: a change), which no lost output can turn into "clean".
function diffQuiet(root, env) {
  const cwd = existsSync(homedir()) ? homedir() : tmpdir();
  const r = spawnFiles("git", ["-c", "core.fsmonitor=false", "-C", root, "diff", "--quiet", "--no-ext-diff", "HEAD"], { cwd, env, windowsHide: true });
  return r.status === 0 && !r.error;
}

// ---- the check

// Iteration 0 is the baseline only when it ran on the tree the run started from, and that tree had no change.
const usable = (s, evidence) => evidence.filter((r) => r?.kind !== "observed" || r.iter !== 0 || (s.baseline === "run" && r.fingerprint === s.startFingerprint));

// Each observed output of this iteration still has the sha256 its record names.
function changedOutputs(evidence, iter) {
  return evidence.filter((r) => r.kind === "observed" && r.iter === iter).filter((r) => {
    try {
      return hashFile(createHash, r.output) !== r.outputSha256;
    } catch {
      return true;
    }
  }).map((r) => r.seq);
}

const acceptedFor = (s, g, fingerprint) => s.accepts.find((a) => a.id === g.id && a.signature === g.signature && a.iter === s.iter && a.fingerprint === fingerprint);

function gateLine(s, g, fingerprint) {
  if (g.state === "pass" || g.state === "misleading") return null;
  if (g.state === "baseline") {
    return acceptedFor(s, g, fingerprint) ? null
      : `게이트 ${g.id}: 시작 전부터 같은 실패(baseline). 이 작업이 고칠 실패면 고치고, 상관없는 실패면 accept-baseline 으로 까닭을 적은 뒤 검토받음`;
  }
  return `게이트 ${g.id}: ${g.state}${g.need ? `(통과 ${g.need}회 더)` : ""}`;
}

function gateMissing(s, evidence, fingerprint) {
  if (!s.gates.length) return { missing: [], warnings: [`게이트 없음: ${s.noGates}`], baseline: 0, misleading: 0 };
  const conj = gateConjunct(evidence, s.gates, fingerprint, s.iter);
  const missing = conj.gates.map((g) => gateLine(s, g, fingerprint)).filter(Boolean);
  const misleading = conj.gates.filter((g) => g.state === "misleading");
  const baseline = conj.gates.filter((g) => g.state === "baseline" && acceptedFor(s, g, fingerprint));
  const warnings = [...misleading.map((g) => `게이트 ${g.id}: 종료 0 인데 출력에 실패나 건너뜀(${g.why}). 검토자가 판단`),
    ...baseline.map((g) => `게이트 ${g.id}: 시작 전부터 같은 실패를 받아들임(${acceptedFor(s, g, fingerprint).reason})`)];
  const changed = changedOutputs(evidence, s.iter);
  if (changed.length) missing.push(`출력 파일이 기록과 다름: seq ${changed.join(", ")}`);
  return { missing, warnings, baseline: baseline.length, misleading: misleading.length };
}

// A REJECT of this tree stands in any iteration. An APPROVE counts for this iteration and tree, and only when it came
// after every baseline acceptance of that tree (the reviewer must have seen it).
function reviewMissing(s, fingerprint) {
  const rejects = s.verdicts.filter((v) => v.verdict === "REJECT" && v.fingerprint === fingerprint);
  if (rejects.length) return [`이 작업 트리에 검토자 REJECT: ${[...new Set(rejects.map((v) => v.by))].join(", ")}`];
  const lastAccept = Math.max(0, ...s.accepts.filter((a) => a.iter === s.iter && a.fingerprint === fingerprint).map((a) => a.seq));
  const approved = s.verdicts.some((v) => v.verdict === "APPROVE" && v.iter === s.iter && v.fingerprint === fingerprint && v.seq > lastAccept);
  return approved ? [] : [lastAccept ? "accept-baseline 뒤에 받은 검토자 APPROVE 없음" : "지금 작업 트리에 대한 검토자 APPROVE 없음"];
}

// What keeps this iteration from ending the run: the gates on the tree as it is now (a baseline failure only when
// accepted), a fresh reviewer's APPROVE of that tree with no REJECT of it, and this iteration's slop pass on that tree.
export function checkRun(s, rawEvidence, fingerprint) {
  const evidence = usable(s, rawEvidence);
  const missing = [];
  if (s.status !== "active") missing.push(`실행 상태 ${s.status}`);
  if (s.iter < 1) missing.push("반복 1 전(구현 전)");
  const gates = gateMissing(s, evidence, fingerprint);
  missing.push(...gates.missing, ...reviewMissing(s, fingerprint));
  if (s.deslop && !s.deslops.some((x) => x.iter === s.iter && x.fingerprint === fingerprint)) missing.push("지금 작업 트리에 대한 이번 반복의 슬롭 점검 기록 없음");
  return { ok: missing.length === 0, iter: s.iter, missing, warnings: gates.warnings, baseline: gates.baseline, misleading: gates.misleading,
    repeatedFailures: repeatedFailures(evidence) };
}

// ---- what to do now, with the commands

const REDO = new Set(["missing", "stale", "flaky"]);
const SETTLED = new Set(["pass", "misleading"]);
const gatesNow = (s, evidence, fingerprint) => (s.gates.length ? gateConjunct(evidence, s.gates, fingerprint, s.iter).gates : []);
const rejected = (s, fingerprint) => s.verdicts.some((v) => v.verdict === "REJECT" && v.fingerprint === fingerprint);
// Gates that fail on this tree, or fail as before the change with nobody saying so: running them again changes nothing.
const unsettled = (s, evidence, fingerprint) => gatesNow(s, evidence, fingerprint)
  .filter((g) => !SETTLED.has(g.state) && !REDO.has(g.state) && !(g.state === "baseline" && acceptedFor(s, g, fingerprint)));

// Every tree this iteration has a record of.
const treesOf = (s, evidence) => [...s.deslops, ...s.verdicts, ...s.accepts, ...evidence.filter((r) => r.kind === "observed")]
  .filter((r) => r.iter === s.iter).map((r) => r.fingerprint);

// This iteration was turned down, on whatever tree: a reviewer's REJECT, or a gate whose last run failed.
function turnedDown(s, evidence) {
  const last = new Map(evidence.filter((r) => r.kind === "observed" && r.iter === s.iter).map((r) => [r.id, r]));
  return s.verdicts.some((v) => v.verdict === "REJECT" && v.iter === s.iter)
    || [...last.values()].some((r) => unsettled({ ...s, gates: [r.id] }, evidence, r.fingerprint).length > 0);
}

// No new iteration for work that only has to be shown: nothing on this tree needs a fix, the iteration was not turned
// down (a fix after that is what the limit counts), and the tree is one it has records of. At the limit a changed tree
// (a commit made before done) stays too: it only has to be shown again.
function staysIn(s, evidence, fingerprint) {
  const trees = treesOf(s, evidence);
  if (s.iter < 1 || !trees.length || turnedDown(s, evidence)) return false;
  if (rejected(s, fingerprint) || unsettled(s, evidence, fingerprint).length || changedOutputs(evidence, s.iter).length) return false;
  return trees.includes(fingerprint) || s.iter >= s.max;
}

// The commands as text for this system's shell.
function commandsOf(s, d, ctx) {
  const q = (v) => `'${String(v).replaceAll("'", ctx.platform === "win32" ? "''" : "'\\''")}'`;
  const node = (name) => `node ${q(join(dirname(fileURLToPath(import.meta.url)), name))}`;
  const cwd = `--cwd ${q(s.repo)}`;
  const state = (command, rest = cwd) => `${node("ralph-state.mjs")} ${command} --dir ${q(d)}${rest ? ` ${rest}` : ""}`;
  const run = (id, last) => `${node("gate-evidence.mjs")} run --dir ${q(d)} --id ${id} ${last ? `--again ${last.seq}` : "--cmd '<게이트 명령>' --timeout <초>"} --iter ${s.iter} ${cwd}`;
  return { state, run };
}

function fixSteps(s, evidence, fingerprint, c) {
  if (rejected(s, fingerprint)) return [`검토자의 blocker 를 고침. 먼저 새 반복을 받음: ${c.state("next", "")}`];
  if (changedOutputs(evidence, s.iter).length) return [`출력 파일이 기록 뒤에 바뀜. 새 반복을 받아 게이트를 다시 돌림: ${c.state("next", "")}`];
  return unsettled(s, evidence, fingerprint).map((g) => (g.state === "baseline"
    ? `게이트 ${g.id}: 이 작업이 고칠 실패면 고침. 상관없는 실패면 받아들임: ${c.state("accept-baseline")} --id ${g.id} --reason '<상관없는 까닭>'`
    : `게이트 ${g.id}: 실패를 고침. 고친 뒤 같은 반복에서 슬롭 점검부터 다시 함`));
}

function redoSteps(s, evidence, fingerprint, c) {
  const slop = s.deslop && !s.deslops.some((x) => x.iter === s.iter && x.fingerprint === fingerprint);
  const last = (id) => evidence.filter((r) => r.kind === "observed" && r.id === id).pop();
  return [...(slop ? [`슬롭 점검: 바뀐 내용을 이 명령 하나만 불러 읽음: ${c.state("diff")}`, `읽은 뒤 따로 불러 적음: ${c.state("deslop")} --seen '<diff 출력 끝 줄의 seen 값>' --note '<본 파일 수, 고친 것>'`] : []),
    ...gatesNow(s, evidence, fingerprint).filter((g) => REDO.has(g.state)).map((g) => `게이트 ${g.id}: 아래 명령을 ${g.need || 1}번, 하나씩 돌림: ${c.run(g.id, last(g.id))}`),
    ...(reviewMissing(s, fingerprint).length ? [`검토: ${c.state("evidence", "")} 의 출력을 새 맥락 검토자에게 주고, 답을 적음: ${c.state("verdict")} --by reviewer-<번호> --verdict <APPROVE 나 REJECT> --fingerprint ${fingerprint} --note '<요약>'`] : [])];
}

// A model that read only `missing` took a new iteration to run a flaky gate again, and committed before done.
function todoOf(s, evidence, fingerprint, d, ctx) {
  const c = commandsOf(s, d, ctx);
  if (s.status !== "active") return [];
  if (s.iter < 1) return [`반복을 받음: ${c.state("next", "")}`];
  const fixes = fixSteps(s, evidence, fingerprint, c);
  if (fixes.length) return fixes;
  const redo = redoSteps(s, evidence, fingerprint, c);
  if (!redo.length) {
    return [`띄운 검토자의 판정을 모두 적었고 남은 구현이 없으면 바로 끝냄: ${c.state("done")}`,
      "커밋, `git add`, 파일 수정은 done 뒤에 함. 먼저 하면 지문이 바뀌어 슬롭 점검, 게이트, 검토를 모두 다시 해야 함"];
  }
  return [`next 없이 지금 반복 ${s.iter} 에서 아래를 차례로 함. 남은 구현이나 바꿀 값이 있으면 먼저 바꿈(뒤에 바꾸면 모두 다시 해야 함). 커밋은 done 뒤에 함`, ...redo];
}

// ---- commands

// The gates the run must pass, or the reason it has none: one of the two, never both.
function gatesOf(o) {
  const given = o.gates !== undefined;
  const none = o["no-gates"] !== undefined;
  if (given === none) throw new Usage("--gates <a,b> 나 --no-gates <까닭> 중 하나만 준다");
  return given ? { gates: gateIds(o.gates), noGates: null } : { gates: [], noGates: reasonOf(o["no-gates"], "no-gates", "무엇을 보고 돌릴 게이트가 없다고 했는지(예: 시험이 없는 문서 저장소)") };
}

async function start(o, ctx) {
  const d = gateFolder(o, ctx);
  const gates = gatesOf(o);
  const fields = { task: text(o.task, "task"), max: whole(o.max ?? 10, "max", 1, 100) };
  const root = requireGitTree(o.cwd, ctx.env);
  const snap = await snapshot(root, ctx.env);
  const clean = cleanTree(snap.root, ctx.env) && snap.untracked.length === 0 && diffQuiet(snap.root, ctx.env);
  const s = {
    v: 1, kind: "banker-ralph", status: "active", repo: snap.root, ...fields, plan: o.plan ? resolve(o.plan) : null, ...gates,
    deslop: !o["no-deslop"], iter: 0, seq: 0, head: snap.head, startFingerprint: snap.fingerprint, baseline: clean ? "run" : "none-dirty",
    session: UUID.test(String(ctx.env.CODEX_THREAD_ID || "")) ? ctx.env.CODEX_THREAD_ID : null,
    startedAt: new Date().toISOString(), verdicts: [], deslops: [], accepts: [], ended: null,
  };
  locked(d, () => {
    if (existsSync(statePath(d))) throw new Stop("started", `이 게이트 폴더에는 이미 ralph 기록이 있다(status 로 이어 감): ${d}`);
    writeState(d, s);
  });
  const warnings = s.session ? [] : ["CODEX_THREAD_ID 가 없어 Stop 훅이 이 실행을 잇지 않는다(Codex 세션 안에서 adopt 하면 이음)"];
  return [{ ok: true, dir: d, head: s.head, session: s.session, warnings, iter: 0, baseline: s.baseline, startFingerprint: s.startFingerprint, gates: s.gates, max: s.max, deslop: s.deslop }, 0];
}

async function next(o, ctx) {
  const d = gateFolder(o, ctx);
  const { repo } = readState(d);
  const { fingerprint } = await treeOf({ cwd: repo }, ctx, repo);
  let held = null;
  const s = update(d, (st) => {
    active(st);
    const evidence = usable(st, readEvidence(d));
    if (staysIn(st, evidence, fingerprint)) {
      held = { held: true, why: "고칠 것이 없어 새 반복을 주지 않음. 반복 번호는 그대로임", todo: todoOf(st, evidence, fingerprint, d, ctx) };
      return st;
    }
    if (st.iter >= st.max) throw new Stop("max-spent", `반복 한도 ${st.max} 를 다 썼다. stop 으로 끝내고 남은 문제를 보고한다`);
    st.iter += 1;
    return st;
  });
  return [{ ok: true, iter: s.iter, max: s.max, ...held, repeatedFailures: repeatedFailures(usable(s, readEvidence(d))) }, 0];
}

async function verdict(o, ctx) {
  const d = gateFolder(o, ctx);
  if (!REVIEWER.test(String(o.by))) throw new Usage(`--by 는 reviewer-<번호> 다(저자는 판정하지 않는다): ${String(o.by).slice(0, 40)}`);
  const word = String(o.verdict).toUpperCase();
  if (word !== "APPROVE" && word !== "REJECT") throw new Usage("--verdict 는 APPROVE 나 REJECT 다");
  const blockers = whole(o.blockers ?? 0, "blockers", 0, 999);
  if (word === "APPROVE" && blockers > 0) throw new Usage("blocker 가 있는 APPROVE 는 없다(REJECT 로 적는다)");
  const snap = await treeOf(o, ctx, readState(d).repo);
  if (o.fingerprint !== snap.fingerprint) throw new Stop("stale-review", "검토자가 본 작업 트리(--fingerprint)가 지금과 다르다. 지금 트리로 다시 검토받는다");
  const record = update(d, (s) => {
    iterating(s, "판정");
    const r = { by: o.by, verdict: word, blockers, note: text(o.note, "note"), iter: s.iter, fingerprint: snap.fingerprint, ...stamp(s) };
    s.verdicts.push(r);
    return { ...r, todo: todoOf(s, usable(s, readEvidence(d)), snap.fingerprint, d, ctx) };
  });
  return [{ ok: true, ...record }, 0];
}

// The value `deslop` asks for: it follows the tree and the iteration, so it is only known once `diff` printed it.
const seenOf = (iter, fingerprint) => createHash("sha256").update(`deslop\0${iter}\0${fingerprint}`).digest("hex").slice(0, 8);

function gitText(root, env, args) {
  const cwd = existsSync(homedir()) ? homedir() : tmpdir();
  const r = spawnFiles("git", ["-c", "core.fsmonitor=false", "-C", root, ...args], { cwd, env, windowsHide: true });
  if (r.status !== 0 || r.error) throw new Stop("git-failed", `바뀐 내용을 읽지 못했다: ${String(r.stderr || r.error?.code).split("\n")[0]}`);
  return String(r.stdout);
}

// A new file is not in `git diff`: its text is printed here. A large or binary one is only named.
function newFileText(root, path) {
  const st = lstatOr(join(root, path));
  const whole = st?.isFile() && st.size <= READ_WHOLE_MAX ? readFileSync(join(root, path)) : null;
  const body = whole && !whole.includes(0) ? whole.toString("utf8") : "(크거나 글이 아닌 파일. 직접 열어 봄)";
  return `=== 새 파일: ${path}\n${body}`;
}

// The change the slop pass judges, as text, and the value that says it was printed for this tree.
async function diff(o, ctx) {
  const d = gateFolder(o, ctx);
  const s = readState(d);
  active(s);
  const snap = await treeOf(o, ctx, s.repo);
  const ranges = s.head ? [[s.head]] : [["--cached"], []];
  const body = [...ranges.map((r) => gitText(snap.root, ctx.env, ["diff", "--no-ext-diff", "--no-textconv", ...r])),
    ...snap.untracked.map((u) => newFileText(snap.root, u.path))].filter(Boolean).join("\n") || "바뀐 파일 없음";
  const cut = Buffer.byteLength(body) > READ_WHOLE_MAX
    ? `\n출력이 커서 중간이 잘려 보일 수 있다. 잘렸으면 파일마다 \`git diff ${s.head ?? ""} -- <파일>\` 로 나눠 읽는다.` : "";
  return [`${body}${cut}\nseen: ${seenOf(s.iter, snap.fingerprint)}\n`, 0];
}

async function deslop(o, ctx) {
  const d = gateFolder(o, ctx);
  const snap = await treeOf(o, ctx, readState(d).repo);
  const record = update(d, (s) => {
    iterating(s, "슬롭 점검");
    if (o.seen !== seenOf(s.iter, snap.fingerprint)) {
      throw new Stop("unseen", "지금 작업 트리의 바뀐 내용을 본 값(--seen)이 아니다. `diff --dir <g> --cwd <repo>` 를 따로 불러 출력을 읽은 뒤, 끝 줄의 seen 값을 넘긴다");
    }
    const r = { iter: s.iter, fingerprint: snap.fingerprint, note: text(o.note, "note"), ...stamp(s) };
    s.deslops.push(r);
    return r;
  });
  return [{ ok: true, ...record }, 0];
}

async function acceptBaseline(o, ctx) {
  const d = gateFolder(o, ctx);
  if (!GATE_ID.test(String(o.id))) throw new Usage(`게이트 id 가 아니다: ${String(o.id).slice(0, 60)}`);
  const snap = await treeOf(o, ctx, readState(d).repo);
  const record = update(d, (s) => {
    iterating(s, "기준선 수용");
    const g = gateConjunct(usable(s, readEvidence(d)), s.gates, snap.fingerprint, s.iter).gates.find((x) => x.id === o.id);
    if (!g || g.state !== "baseline") throw new Stop("not-baseline", `게이트 ${o.id} 는 지금 트리에서 시작 전과 같은 실패가 아니다(${g ? g.state : "선언 안 됨"})`);
    const r = { id: o.id, signature: g.signature, reason: reasonOf(o.reason, "reason", "그 실패가 이 작업과 왜 상관없는지"), iter: s.iter, fingerprint: snap.fingerprint, ...stamp(s) };
    s.accepts.push(r);
    return r;
  });
  return [{ ok: true, ...record }, 0];
}

// Past this an output file is not read whole: one tool call hands a model about this much before it cuts the middle out.
const READ_WHOLE_MAX = 32 << 10;

// The reviewer's orders on the gate outputs, finished text: a reviewer handed only the paths approved without opening one.
export function reviewerLines(records) {
  if (!records.length) return [];
  const large = (r) => (r.bytes > READ_WHOLE_MAX ? ", 큰 파일" : "");
  return ["판정하기 전에 아래 게이트 출력 파일을 하나도 빠짐없이 직접 연다. 기록의 verdict 와 종료 코드로 대신하지 않는다.",
    ...records.map((r) => `- 반복 ${r.iter} ${r.id}: ${r.output} (${r.bytes} 바이트${large(r)})`),
    "답에 파일마다 한 줄을 적는다: `게이트 출력: <파일 경로> 통과 <수>, 실패 <수>, 건너뜀 <수>`. 시험 수를 찍지 않는 출력(build, lint 등)이면 수 대신 `수 없음, 마지막 줄: <출력의 마지막 줄>` 을 적는다.",
    "`큰 파일` 은 통째로 읽지 않는다. 끝 200줄에서 요약의 수를 읽고, 파일 전체에서 실패와 건너뜀을 뜻하는 줄을 검색해 그 수와 맞는지 본다. 그 줄 끝에 `일부만 읽음(끝 200줄, 검색한 낱말: <낱말>)` 을 붙인다.",
    "열지 못한 파일이나 수를 확인하지 못한 파일이 하나라도 있으면 `VERDICT: APPROVE` 를 쓰지 않는다. `VERDICT: REJECT` 로 답하고 그 파일과 까닭을 blocker 로 적는다."];
}

// What a reviewer is shown of the gates: this iteration's observed records and the accepted baselines.
function evidence(o, ctx) {
  const d = gateFolder(o, ctx);
  const s = readState(d);
  const pick = (r) => ({ id: r.id, iter: r.iter, seq: r.seq, cmd: r.cmd, verdict: r.verdict, why: r.why, exit: r.exit, timedOut: r.timedOut, output: r.output, bytes: r.bytes, outputSha256: r.outputSha256, fingerprint: r.fingerprint });
  const records = usable(s, readEvidence(d)).filter((r) => r.kind === "observed" && (r.iter === s.iter || r.iter === 0)).map(pick);
  return [{ ok: true, iter: s.iter, baseline: s.baseline, records, accepts: s.accepts.filter((a) => a.iter === s.iter), reviewerLines: reviewerLines(records) }, 0];
}

async function check(o, ctx) {
  const d = gateFolder(o, ctx);
  const s = readState(d);
  const snap = await treeOf(o, ctx, s.repo);
  const records = readEvidence(d);
  const r = checkRun(s, records, snap.fingerprint);
  return [{ ...r, fingerprint: snap.fingerprint, todo: todoOf(s, usable(s, records), snap.fingerprint, d, ctx) }, r.ok ? 0 : 1];
}

const completeLine = (s, r, fingerprint) => {
  const approvals = s.verdicts.filter((v) => v.iter === s.iter && v.fingerprint === fingerprint && v.verdict === "APPROVE").length;
  return `RALPH COMPLETE iter=${s.iter} gates=${s.gates.join(",") || "없음"} approvals=${approvals} deslop=${s.deslop ? "done" : "skipped"} baseline=${r.baseline} misleading=${r.misleading}`;
};

async function done(o, ctx) {
  const d = gateFolder(o, ctx);
  const snap = await treeOf(o, ctx, readState(d).repo);
  return locked(d, () => {
    const s = readState(d);
    active(s);
    const records = readEvidence(d);
    const r = checkRun(s, records, snap.fingerprint);
    if (!r.ok) return [{ ...r, status: s.status, fingerprint: snap.fingerprint, todo: todoOf(s, usable(s, records), snap.fingerprint, d, ctx) }, 1];
    s.status = "complete";
    s.ended = { at: new Date().toISOString(), iter: s.iter, fingerprint: snap.fingerprint, head: snap.head };
    writeState(d, s);
    return [{ ...r, status: "complete", line: completeLine(s, r, snap.fingerprint) }, 0];
  });
}

function stop(o, ctx) {
  const d = gateFolder(o, ctx);
  const s = update(d, (st) => {
    active(st);
    st.status = "stopped";
    st.ended = { at: new Date().toISOString(), iter: st.iter, reason: reasonOf(o.reason, "reason", "무엇 때문에 멈추는지") };
    return st;
  });
  return [{ ok: true, status: "stopped", iter: s.iter, reason: s.ended.reason }, 0];
}

// A resume in another Codex session: the Stop hook keeps going only the session the record names.
function adopt(o, ctx) {
  const d = gateFolder(o, ctx);
  const id = String(ctx.env.CODEX_THREAD_ID || "");
  if (!UUID.test(id)) throw new Stop("no-session", "CODEX_THREAD_ID 가 없다. Codex 세션 안에서 부른다");
  const s = update(d, (st) => {
    active(st);
    st.session = id;
    return st;
  });
  return [{ ok: true, session: s.session, iter: s.iter }, 0];
}

async function status(o, ctx) {
  const d = gateFolder(o, ctx);
  const s = readState(d);
  if (o.cwd === undefined) return [{ ok: true, dir: d, state: s }, 0];
  const snap = await treeOf(o, ctx, s.repo);
  return [{ ok: true, dir: d, state: s, fingerprint: snap.fingerprint, check: checkRun(s, readEvidence(d), snap.fingerprint) }, 0];
}

// This repo's runs: gate folders right under a known base whose record names this repo. A folder whose record cannot
// be read is listed apart, never a stop for the rest.
function runsOf(root, ctx) {
  const real = norm(ctx, realOr(root));
  const runs = [];
  const unreadable = [];
  for (const base of bases(ctx).known) {
    for (const name of listDir(base).filter((n) => new RegExp(`^${GATES_KIND}\\.[A-Za-z0-9]+$`).test(n))) {
      const d = join(base, name);
      try {
        runFolder(d, ctx, [GATES_KIND]);
        if (!existsSync(statePath(d))) continue;
        const s = readState(d);
        if (norm(ctx, realOr(s.repo)) === real) runs.push({ dir: d, state: s });
      } catch (e) {
        if (e.code === "bad-state") unreadable.push(d);
      }
    }
  }
  runs.sort((a, b) => String(b.state.startedAt).localeCompare(String(a.state.startedAt)));
  return { runs, unreadable };
}

function find(o, ctx) {
  const root = requireGitTree(o.cwd, ctx.env);
  const { runs, unreadable } = runsOf(root, ctx);
  const brief = ({ dir, state: s }) => ({ dir, status: s.status, iter: s.iter, max: s.max, task: s.task.slice(0, 120), startedAt: s.startedAt });
  return [{ ok: true, repo: root, runs: runs.map(brief), unreadable }, 0];
}

// ---- the Codex Stop hook's question

const evidenceSize = (d) => {
  try {
    return statSync(join(d, "evidence.md")).size;
  } catch {
    return 0;
  }
};

const readJsonOr = (p, fallback) => {
  try {
    return JSON.parse(readFileSync(p, "utf8")) || fallback;
  } catch {
    return fallback;
  }
};

// How many stops in a row this run has seen with nothing new (reset when the record or the gate evidence grew), and
// how many it blocked in all. A continued turn keeps its turn_id, so each stop counts; only a second banker hook at
// the same stop (the npm and the plugin route both installed: same turn, within a few seconds) does not count again.
function stopsWithoutChange(d, s, turnId) {
  const key = `${s.iter}:${s.seq}:${s.status}:${evidenceSize(d)}`;
  const p = join(d, CONTINUE);
  const last = readJsonOr(p, {});
  const now = Date.now();
  if (turnId && last.turn === turnId && now - (last.at || 0) < SAME_STOP_MS) return last;
  const next = { key, count: last.key === key ? (last.count || 0) + 1 : 1, total: (last.total || 0) + 1, turn: turnId || null, at: now };
  const tmp = `${p}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(next)}\n`, { mode: 0o600, flag: "wx" });
  moveOver(tmp, p);
  return next;
}

// The session that started the run: the hook's session_id; only when the input has none, the rollout file it names
// (rollout-<time>-<thread id>.jsonl). A sub-agent's own session_id is never matched through a rollout path.
const sameSession = (s, sessionId, transcript) => Boolean(s.session)
  && (UUID.test(String(sessionId || "")) ? s.session === sessionId : new RegExp(`${s.session}\\.jsonl$`, "i").test(String(transcript || "")));

// The newest run of this session in the repo at cwd that `fits`, or null.
function sessionRun({ cwd, sessionId, transcript }, ctx, fits) {
  if (!cwd || (!UUID.test(String(sessionId || "")) && !transcript)) return null;
  let root;
  try {
    root = requireGitTree(cwd, ctx.env);
  } catch {
    return null;
  }
  const run = runsOf(root, ctx).runs.find(({ state: s }) => fits(s) && sameSession(s, sessionId, transcript));
  return run ? { ...run, root } : null;
}

// The active one, and the last one whatever became of it. ultra-chain's ledger asks both: they count nothing.
export const activeRun = (input, ctx) => sessionRun(input, ctx, (s) => s.status === "active");
export const lastRun = (input, ctx) => sessionRun(input, ctx, () => true);

// This stop counted under the lock; a lock it cannot take at once (the hook has 5 seconds) is null: the turn may end.
function countStop(run, turnId) {
  try {
    return locked(run.dir, () => stopsWithoutChange(run.dir, run.state, turnId), HOOK_LOCK_WAIT_MS);
  } catch (e) {
    if (e.code === "busy") return null;
    throw e;
  }
}

// The reason to keep the turn going, or null: an active run this session started in this repo, not yet let go.
export function continueFor(input, ctx = { env: process.env, platform: process.platform }) {
  const run = activeRun(input, ctx);
  const seen = run && countStop(run, input.turnId);
  if (!seen || seen.count > CONTINUE_LIMIT || seen.total > CONTINUE_TOTAL) return null;
  const s = run.state;
  return [`banker ralph 실행이 아직 active 다(게이트 폴더 ${run.dir}, 반복 ${s.iter}/${s.max}). 끝내지 말고 이어 간다.`,
    `node '${fileURLToPath(import.meta.url)}' check --dir '${run.dir}' --cwd '${run.root}' 로 빠진 것을 보고, 출력의 todo 와 banker ralph SKILL.md 절차대로 계속한다.`,
    "모두 맞으면 done 으로 끝낸다. 사용자 결정이 필요하거나 같은 실패가 반복되면 stop --reason 으로 멈추고 보고한다.",
    "이 턴에 완성된 답을 이미 보냈으면, ralph 를 마친 뒤 그 답을 처음부터 끝까지 다시 마지막 답으로 보낸다(그 글을 낸 명령이 있으면, 예: ultra-chain 의 chain-final.mjs, 다시 돌려 나온 글). ralph 를 마쳤다는 글로 대신하지 않는다.",
    `(기록 변화 없이 멈추려 한 횟수 ${seen.count}/${CONTINUE_LIMIT})`].join(" ");
}

const COMMANDS = { start, next, verdict, diff, deslop, "accept-baseline": acceptBaseline, evidence, check, done, stop, adopt, status, find };

const stopJson = (e) => ({ ok: false, stop: e.code, message: `ralph-state: ${e.message}`, detail: e.detail, ...(e.checked ? { checked: e.checked } : {}) });

function failure(e, out, err) {
  if (e instanceof Stop) {
    out.write(`${JSON.stringify(stopJson(e), null, 2)}\n`);
    return 3;
  }
  err.write(e instanceof Usage ? `ralph-state: ${e.message}\n` : `ralph-state: 내부 오류(${e?.code || e?.name || "error"}): ${String(e?.message || e).split("\n")[0]}\n`);
  return 2;
}

export async function main(argv, io = {}) {
  const ctx = { env: io.env || process.env, platform: io.platform || process.platform };
  const out = io.stdout || process.stdout;
  try {
    const { command, o } = parseArgs(argv);
    const [result, code] = await COMMANDS[command](o, ctx);
    out.write(typeof result === "string" ? result : `${JSON.stringify({ command, ...result }, null, 2)}\n`);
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
