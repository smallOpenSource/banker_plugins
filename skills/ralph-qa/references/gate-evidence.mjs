#!/usr/bin/env node
/**
 * gate-evidence: a gate command run by this program, not by the model, and what it saw, as the evidence ralph-qa
 * (--gates), ultraqa, the Codex ralph, all-in-one, ultra-init and ultra-chain judge by. The source of truth is
 * skills/ralph-qa/references/gate-evidence.mjs; skills/ultraqa/references and codex/skills/ralph/scripts hold
 * byte-identical copies (scripts/sync-adapter.js).
 *
 *   node gate-evidence.mjs init [--cwd <repo>]   the gate folder <g> of one ralph-qa run (ralph-qa-gates.<letters and digits>): made
 *        once before the baseline, kept across the iterations, apart from the payload folder seat-run.mjs makes anew
 *        each iteration; seat-run's day rule never takes it (another name, another marker). init and run stop with
 *        not-a-git-tree when the repo (--cwd) is no git work tree: its fingerprint would see no change.
 *   node gate-evidence.mjs cleanup --dir <g>     that gate folder alone, once the run has its end word
 *   node gate-evidence.mjs run --dir <d> --id <id> (--cmd <command> --timeout <s> | --again [<id>:]<seq>) [--iter <n>] [--cwd <repo>]
 *        --again takes the command and the limit of that gate's record <seq>, or of the gate named before it (a
 *        scenario that repeats the goal's own command: --id scenario-9 --again tests:3): PowerShell 5.1 takes each double quote out
 *        of a word it hands to a program, so a command written out again could run as another one.
 *        one command (one gate, never several joined), POSIX `sh -c`, Windows PowerShell 7 (pwsh) when on PATH,
 *        else 5.1, with an exit that keeps the command's code; its output on the descriptor of a new file
 *        <d>/gate-<id>-<iter>-<seq>.md (no Node pipes); past the limit its whole tree ends (POSIX: its process group, TERM then
 *        KILL; Windows: taskkill /T /F); after it ends on its own the group is sent KILL too (POSIX). SIGINT, SIGTERM
 *        or SIGHUP to this program ends that tree the same way, records nothing and exits 130, 143 or 129. One
 *        `observed` line goes to <d>/evidence.md: the command, folder, times, exit or signal, timedOut, the output
 *        file and its sha256, the work tree fingerprint after it, the verdict and the failure signature. Each seq is
 *        claimed with a file of its own (<d>/.seq-<n>.md, made with "wx"), so two runs at once never share one.
 *        Past the limit the JSON printed also holds `next`, what to do and not to do; the recorded line does not.
 *   node gate-evidence.mjs note --dir <d> --id <id> --text <what> [--iter <n>] [--exit <code>]
 *        a `reported` line: what someone said (a model, an OMX report). Never a verdict's evidence.
 *   node gate-evidence.mjs gate --dir <d> --gates <a,b,...> --iter <n> [--cwd <repo>]
 *        gateConjunct over the evidence and the fingerprint now; exit 0 when it holds, 1 when not. `block` is the
 *        report's gate block, finished text line by line, and `blockFile` the file it is in (<d>/gate-block.md, made
 *        anew each time; null when it could not be written).
 *   node gate-evidence.mjs verify --dir <d>     each observed output file against its recorded sha256; 1 on a mismatch
 *   node gate-evidence.mjs fingerprint [--cwd <repo>]
 *
 * <d> is a gate folder (init), an ultraqa run folder, or a ralph-qa folder an older version made with seat-run.mjs init
 * (run-folder.mjs). Iteration 0 is the baseline, before any fix. Out: one
 * JSON object on stdout; exit 2 for a usage or internal error, 3 for a stop. Every file name ends in .md (a closed
 * network's DRM encrypts files by their extension and leaves .md readable).
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join, resolve, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { Stop, hashFile, makeRunFolder, removeRunFolder, requireGitTree, runFolder, snapshot } from "./run-folder.mjs";

const GATES_KIND = "ralph-qa-gates";
const KINDS = [GATES_KIND, "ralph-qa", "ultraqa"];
const EVIDENCE = "evidence.md";
const BLOCK = "gate-block.md";
const GRACE_MS = 2000;
// The output text the verdict and the signature read: whole up to 64 MiB, past that its first and last 32 MiB.
const TEXT_MAX = 64 << 20;
const sha256 = (b) => createHash("sha256").update(b).digest("hex");

// The nine adversarial classes (OMX ultraqa's), the lens of ralph-qa's adversarial seat and the rows of ultraqa's matrix.
export const CLASSES = [
  ["malformed-input", "잘못된 입력"], ["repeated-interruption", "반복 중단"], ["prompt-injection", "프롬프트 주입"],
  ["cancel-resume", "취소와 재개"], ["stale-state", "낡은 상태"], ["dirty-worktree", "더러운 작업 트리"],
  ["hung-command", "멈춘 명령"], ["flaky-test", "흔들리는 시험"], ["misleading-output", "오도하는 성공 출력"],
];

// ---- verdict and signature (pure)

// Exit 0 whose output still says a test failed or was skipped: node:test, TAP, Jest, Vitest, pytest, Go test.
const MISLEADING = [
  ["node:test 실패", /^ℹ (?:fail|cancelled) [1-9]/m], ["node:test 건너뜀", /^ℹ (?:skipped|todo) [1-9]/m],
  ["TAP 실패나 건너뜀", /^# (?:fail|skip|todo|cancelled) [1-9]/m],
  ["Jest/Vitest 실패", /^\s*Tests?:?\s+.*?\b[1-9]\d* failed\b/m], ["Jest/Vitest 건너뜀", /^\s*Tests?:?\s+.*?\b[1-9]\d* (?:skipped|todo|pending)\b/m],
  ["pytest 실패", /^=+ .*?\b[1-9]\d* (?:failed|errors?)\b.*=+\s*$/m], ["pytest 건너뜀", /^=+ .*?\b[1-9]\d* skipped\b.*=+\s*$/m],
  ["Go test 실패", /^(?:--- FAIL: |FAIL\s)/m], ["Go test 건너뜀", /^\s*--- SKIP: /m],
];

export function judge({ exit, signal, timedOut, text }) {
  if (timedOut) return { verdict: "timeout", why: "시간 제한" };
  if (exit !== 0) return { verdict: "fail", why: exit === null ? `신호 ${signal}` : `종료 ${exit}` };
  const hit = MISLEADING.find(([, re]) => re.test(text));
  return hit ? { verdict: "misleading", why: hit[0] } : { verdict: "pass", why: null };
}

const FAILURE_LINE = /(?:^|[\s(])(?:not ok|✖|FAIL(?:ED)?|Error|ERROR|error|[Ff]ailed|AssertionError|panic:|Traceback)\b/;
// What does not tell two failures apart: colours, times, numbers, long hex, temporary folders.
const normalized = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/(?:\/tmp|\/var\/folders|\\Temp|\/private\/var)[^\s'"]*/gi, "<tmp>")
  .replace(/\b[0-9a-f]{8,}\b/gi, "<hex>").replace(/\d+(?:\.\d+)?/g, "#").replace(/\s+/g, " ").trim();

// Where the command ran, as <repo>: the same failure in the repo and in a clean worktree copy of it (the baseline of a
// tree with changes) names two folders. Each root (never a file system root) in its own form and with / (a Windows
// file URL), longest first, as one pattern.
function rootsOut(roots) {
  const forms = [...new Set(roots.filter((r) => r && dirname(r) !== r).flatMap((r) => [r, r.replace(/\\/g, "/")]))].sort((x, y) => y.length - x.length);
  if (!forms.length) return (line) => line;
  const re = new RegExp(forms.map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "gi");
  return (line) => line.replace(re, "<repo>");
}

// The id with the sha256 (16 hex) of the normalized failure lines, or of the last 20 lines when none reads as one.
// `roots` are the folders the command ran in (its cwd, the repo root): written as <repo>.
export function signatureOf(id, verdict, text, roots = []) {
  const lines = String(text).split(/\r?\n/);
  const failing = lines.filter((l) => FAILURE_LINE.test(l));
  const out = rootsOut(roots);
  const picked = (failing.length ? failing : lines.filter((l) => l.trim()).slice(-20)).map((l) => normalized(out(l)));
  return `${id}:${sha256(`${verdict}\n${[...new Set(picked)].slice(0, 200).join("\n")}`).slice(0, 16)}`;
}

// ---- the gate conjunct (pure)

const OK_STATES = new Set(["pass", "baseline", "misleading"]);
const PASSES_AFTER_FAIL = 3;

// `scenarios` stands for every scenario-* gate the evidence holds.
function expand(gates, observed) {
  const scenarioIds = [...new Set(observed.map((r) => r.id).filter((id) => id.startsWith("scenario-")))];
  return gates.flatMap((g) => (g !== "scenarios" ? [g] : scenarioIds.length ? scenarioIds : ["scenarios"]));
}

// A pass right after a failure counts once it has two more passes on the same tree.
function afterFailure(recs, last, fingerprint) {
  const lastBad = recs.reduce((at, r, i) => (r.verdict !== "pass" ? i : at), -1);
  if (lastBad === -1) return { state: "pass", seq: last.seq };
  const passes = recs.slice(lastBad + 1).filter((r) => r.fingerprint === fingerprint).length;
  return passes >= PASSES_AFTER_FAIL ? { state: "pass", seq: last.seq } : { state: "flaky", seq: last.seq, need: PASSES_AFTER_FAIL - passes };
}

// The baseline record (iteration 0 of the gate) failed the same way: the same command and failure signature.
const sameAsBaseline = (base, r) => Boolean(base) && base.verdict !== "pass" && base.cmd === r.cmd && base.signature === r.signature;

// A failure the baseline (iteration 0, the same command) had with the same signature is not this change's.
function failed(recs, last) {
  const same = sameAsBaseline(recs.find((r) => r.iter === 0), last);
  return same ? { state: "baseline", seq: last.seq, signature: last.signature } : { state: last.verdict, seq: last.seq, signature: last.signature };
}

function gateState(recs, id, fingerprint, iter) {
  const now = recs.filter((r) => r.iter === iter);
  if (!now.length) return { id, state: "missing" };
  const last = now[now.length - 1];
  // A tree with no git has one fingerprint whatever changes: no record of it shows the tree it was judged on.
  if (last.git === false) return { id, state: "unverifiable", seq: last.seq, why: "git 저장소가 아니라 작업 트리 변경을 볼 수 없다" };
  if (last.fingerprint !== fingerprint) return { id, state: "stale", seq: last.seq };
  if (last.verdict === "misleading") return { id, state: "misleading", seq: last.seq, why: last.why };
  return { id, ...(last.verdict === "pass" ? afterFailure(recs, last, fingerprint) : failed(recs, last)) };
}

// The quorum's gate conjunct: every declared gate has an observed record of this iteration on the tree as it is now,
// and passes (a pass after a failure: two more), or fails as the baseline did. `reported` lines never count.
export function gateConjunct(evidence, gates, fingerprint, iter) {
  const observed = evidence.filter((r) => r && r.kind === "observed");
  const results = expand(gates, observed).map((g) => gateState(observed.filter((r) => r.id === g), g, fingerprint, iter));
  return { ok: results.length > 0 && results.every((x) => OK_STATES.has(x.state)), gates: results };
}

// Keys seen in `n` or more different iterations: the same failure (a gate's signature) or the same issue.
export function repeated(items, n = 3) {
  const iters = new Map();
  for (const { key, iter } of items) iters.set(key, (iters.get(key) || new Set()).add(iter));
  return [...iters].filter(([, s]) => s.size >= n).map(([key]) => key);
}
// A gate's same failure, from iteration 1 on: the baseline (iteration 0) is no review iteration, and a failure the
// baseline had (same command, same signature; `baseline` in the conjunct, never this change's to fix) is not counted.
export function repeatedFailures(evidence, n = 3) {
  const observed = evidence.filter((r) => r?.kind === "observed");
  const own = observed.filter((r) => r.signature && r.iter !== 0 && !sameAsBaseline(observed.find((b) => b.id === r.id && b.iter === 0), r));
  return repeated(own.map((r) => ({ key: r.signature, iter: r.iter })), n);
}

// ralph-qa's same issue: (seat id, the path or criterion ID it cites, its title normalized).
export const issueKey = (seat, cite, title) => [seat, cite, String(title).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()].join("\u0000");

// How a run that spent --max ends: blockers left are INCONCLUSIVE; a run that only the gates kept from APPROVE says so.
export function exhausted({ blockers, quorumWithoutGate, gateOk }) {
  if (blockers > 0) return "INCONCLUSIVE";
  return quorumWithoutGate && gateOk === false ? "ITERATE(한도 소진, 원인 gate)" : "ITERATE(한도 소진)";
}

// ---- the report's gate block (pure)

// The lines a report pastes as they are, `게이트(관측):` to `연언항 =`: a model that wrote them from the JSON left out the
// fingerprint, the seconds and the sha256. `checked` is checkedOutputs() of the same evidence.
const VERIFIED = { same: "같음", changed: "다름(출력 파일이 기록 뒤에 바뀜)", missing: "못 함(출력 파일 없음)" };
const INDENT = " ".repeat(14);
const quoted = (cmd) => {
  const line = String(cmd).replace(/\r?\n/g, "\\n");
  return line.includes("`") ? `\`\` ${line} \`\`` : `\`${line}\``;
};

function endOf(r) {
  if (r.timedOut) return `시간 제한 ${r.timeout}s 초과`;
  return r.exit === null ? r.why : `종료 ${r.exit}`;
}

function againstBaseline(base, r) {
  if (!base) return "기준선 기록 없음";
  if (base.verdict === "pass") return "기준선은 통과";
  return sameAsBaseline(base, r) ? "기준선과 같음" : "기준선과 다름";
}

function stateNote(x, r, base) {
  if (x.state === "pass") return null;
  if (x.state === "stale") return `기록의 판정 ${r.verdict}, 기록 지문 ${r.fingerprint}(지금과 다름)`;
  if (x.state === "flaky") return `실패 뒤 통과라 같은 지문에서 ${x.need}회 더 통과해야 함`;
  if (x.why) return `까닭: ${x.why}`;
  return `서명 ${r.signature}(${againstBaseline(base, r)})`;
}

function gateRow(x, mine, iter, checked) {
  const r = mine.find((m) => m.seq === x.seq);
  if (!r) return "이번 반복의 기록 없음";
  const now = mine.filter((m) => m.iter === iter);
  const bad = now.filter((m) => m.verdict !== "pass").length;
  return [`${quoted(r.cmd)} ${endOf(r)}`, `${r.secs}s`, `출력 sha256 ${r.outputSha256}`, `verify ${VERIFIED[checked.find((c) => c.seq === r.seq)?.state] ?? "안 함"}`,
    stateNote(x, r, mine.find((m) => m.iter === 0)), now.length > 1 ? `이번 반복 실행 ${now.length}회(통과 아님 ${bad}회)` : null].filter(Boolean).join(", ");
}

// `(판정 시점과 같음)` only when every declared gate's record was made on the tree as it is now.
function treeNote(gates, observed, snap) {
  if (!snap.git) return "git 저장소가 아니라 변경을 볼 수 없음";
  if (!gates.length) return "선언한 게이트 없음";
  const off = gates.filter((x) => observed.find((r) => r.seq === x.seq)?.fingerprint !== snap.fingerprint).map((x) => x.id);
  return off.length ? `지금 작업 트리에서 돈 기록이 없는 게이트: ${off.join(", ")}` : "판정 시점과 같음";
}

export function gateBlock({ ok, gates }, evidence, { iter, snap, checked }) {
  const observed = evidence.filter((r) => r?.kind === "observed");
  const wide = (key) => Math.max(0, ...gates.map((x) => x[key].length));
  const rows = gates.map((x) => `${x.id.padEnd(wide("id"))} = ${x.state.padEnd(wide("state"))} ${gateRow(x, observed.filter((r) => r.id === x.id), iter, checked)}`);
  const others = checked.filter((c) => c.state !== "same" && !gates.some((x) => x.seq === c.seq)).map((c) => `기록 ${c.seq}(${c.id}) ${VERIFIED[c.state]}`);
  return [`게이트(관측): 반복 ${iter}, 지문 ${snap.fingerprint}(${treeNote(gates, observed, snap)})`,
    ...[...rows, ...(others.length ? [`그 밖의 기록 verify: ${others.join(", ")}`] : []), `연언항 = ${ok ? "참" : "거짓"}`].map((l) => INDENT + l)];
}

// ---- running one command

function onPath(name, env) {
  const key = Object.keys(env).find((k) => k.toUpperCase() === "PATH");
  for (const dir of String(key ? env[key] : "").split(delimiter).filter((x) => win32.isAbsolute(x))) {
    const p = win32.join(dir, name);
    if (existsSync(p) && statSync(p).isFile()) return p;
  }
  return null;
}

// The shell: POSIX sh, or PowerShell with an exit that keeps a native command's code (5.1 makes any failure 1) and
// turns a failed cmdlet into 1. A newline before it, so a trailing comment in the command cannot swallow it.
export function shellFor(cmd, ctx) {
  if (ctx.platform !== "win32") return { name: "sh", exe: "/bin/sh", args: ["-c", cmd] };
  const pwsh = onPath("pwsh.exe", ctx.env);
  const exe = pwsh || win32.join(ctx.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const tail = "\n$rqOk = $?; if ($null -ne $LASTEXITCODE -and $LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; if (-not $rqOk) { exit 1 }; exit 0";
  return { name: pwsh ? "pwsh" : "powershell", exe, args: ["-NoProfile", "-NonInteractive", "-Command", `${cmd}${tail}`] };
}

const killGroup = (pid, sig) => {
  try {
    process.kill(-pid, sig);
  } catch {
    /* the group is gone */
  }
};
const taskkill = (ctx, pid) => spawnSync(win32.join(ctx.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe"), ["/T", "/F", "/PID", String(pid)], { stdio: "ignore", windowsHide: true });

function endTree(ctx, child) {
  if (ctx.platform === "win32") return void taskkill(ctx, child.pid);
  killGroup(child.pid, "SIGTERM");
  setTimeout(() => killGroup(child.pid, "SIGKILL"), GRACE_MS).unref();
}

const STOP_SIGNALS = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };

// SIGINT, SIGTERM and SIGHUP to this runner end the command's tree with `end`, as its limit does (the command leads its
// own process group, so Ctrl-C does not reach it); execute() then exits with `code`, 128 + the signal's number, and
// writes no record. A tree that does not end holds the exit back no longer than twice the grace time.
function watchSignals(end) {
  const signals = { code: 0, off: () => handlers.forEach(([sig, h]) => process.off(sig, h)) };
  const stop = (code) => {
    if (signals.code) return;
    signals.code = code;
    setTimeout(() => process.exit(code), 2 * GRACE_MS).unref();
    end();
  };
  const handlers = Object.entries(STOP_SIGNALS).map(([sig, code]) => [sig, () => stop(code)]);
  handlers.forEach(([sig, h]) => process.on(sig, h));
  return signals;
}

// Runs `cmd` with its output on `fd` (a new output file, closed here); resolves { exit, signal, timedOut, secs, shell }.
// The child writes to the output file's descriptor itself, not through Node's pipes: those are AF_UNIX socket pairs,
// and in the Codex Linux sandbox their output can be lost (zero bytes recorded for a command that printed).
export function execute({ cmd, cwd, limitMs, fd }, ctx) {
  const sh = shellFor(cmd, ctx);
  const t0 = Date.now();
  return new Promise((done) => {
    const signals = watchSignals(() => endTree(ctx, child));
    const child = spawn(sh.exe, sh.args, { cwd, env: ctx.env, stdio: ["ignore", fd, fd], detached: ctx.platform !== "win32", windowsHide: true });
    let timedOut = false;
    let settled = false;
    const finish = (status, error) => {
      if (settled) return;
      settled = true;
      clearTimeout(limit);
      signals.off();
      closeSync(fd);
      const { code = null, signal = null } = status || {};
      done({ exit: error ? null : code, signal, timedOut, secs: Math.round((Date.now() - t0) / 100) / 10, shell: sh.name, error: error || null });
    };
    const limit = setTimeout(() => {
      timedOut = true;
      endTree(ctx, child);
    }, limitMs);
    child.on("error", (e) => (child.pid === undefined ? finish(null, e.code || "spawn") : null));
    // After the shell ends, what it left in its group ends too (POSIX).
    child.on("exit", (code, signal) => {
      if (ctx.platform !== "win32") killGroup(child.pid, "SIGKILL");
      if (signals.code) process.exit(signals.code);
      finish({ code, signal });
    });
  });
}

// A new file (never one already there): its descriptor, or null when one is there; a folder the sandbox does not let
// it write is a stop with what to do.
function openNew(p) {
  try {
    return openSync(p, "wx", 0o600);
  } catch (e) {
    if (e.code === "EEXIST") return null;
    if (!["EACCES", "EPERM", "EROFS"].includes(e.code)) throw e;
    throw new Stop("no-write", `게이트 기록 파일을 만들지 못했다(${e.code}): ${p}. 실행 폴더가 샌드박스 쓰기 범위 밖이면 이 명령을 승인으로 다시 실행한다`, [p]);
  }
}

// The next seq: past every recorded one (a record cut short leaves no line) and claimed by its own file made with
// "wx", so two runs in one folder at once never share one.
function claimSeq(d) {
  const recorded = readEvidence(d).map((r) => (Number.isInteger(r?.seq) ? r.seq : 0));
  for (let seq = Math.max(recorded.length, ...recorded) + 1; ; seq += 1) {
    const fd = openNew(join(d, `.seq-${seq}.md`));
    if (fd !== null) return (closeSync(fd), seq);
  }
}

// A claimed seq whose output file is new (one a run of an older version left behind takes the next seq).
function newOutput(d, id, iter) {
  for (;;) {
    const seq = claimSeq(d);
    const output = join(d, `gate-${id}-${iter}-${seq}.md`);
    const fd = openNew(output);
    if (fd !== null) return { seq, output, fd };
  }
}

// What the verdict and the signature read: the whole output up to TEXT_MAX, past it the first and last half (a
// test runner's counts are at its end) with `cut`.
export function outputText(p, max = TEXT_MAX) {
  const fd = openSync(p, "r");
  try {
    const size = fstatSync(fd).size;
    if (size <= max) return { text: readFileSync(fd).toString("utf8"), size, cut: false };
    const part = (at, n) => {
      const b = Buffer.alloc(n);
      return b.subarray(0, readSync(fd, b, 0, n, at));
    };
    return { text: Buffer.concat([part(0, max / 2), Buffer.from("\n"), part(size - max / 2, max / 2)]).toString("utf8"), size, cut: true };
  } finally {
    closeSync(fd);
  }
}

// Whether what a node program writes to the pipes Node makes is lost without an error, as in the Codex Linux sandbox
// (make-evidence's spawn-piped.mjs). There `node --test` counts its files, not their tests, and a summary read later has
// to know. commands/front-qa/test-summary.mjs has the same function.
export function pipesLose() {
  const r = process.platform === "linux" ? spawnSync("/bin/sh", ["-c", ":"], { stdio: ["pipe", "ignore", "ignore"] }) : {};
  return r.status === 0 && r.error?.code === "EPERM";
}

// The verdict of one run; a pass whose output was too large to read whole is misleading (the seats judge it).
function verdictOf(r, out) {
  if (r.error) return { verdict: "fail", why: `시작 실패(${r.error})` };
  const v = judge({ ...r, text: out.text });
  return v.verdict === "pass" && out.cut ? { verdict: "misleading", why: `출력 ${out.size} 바이트가 ${TEXT_MAX} 바이트를 넘어 앞뒤만 봄` } : v;
}

// ---- commands

class Usage extends Error {}
const FLAGS = {
  init: ["cwd"], cleanup: ["dir"], run: ["dir", "id", "cmd", "timeout", "again", "iter", "cwd"], note: ["dir", "id", "text", "iter", "exit"],
  gate: ["dir", "gates", "iter", "cwd"], verify: ["dir"], fingerprint: ["cwd"],
};
const REQUIRED = { init: [], cleanup: ["dir"], run: ["dir", "id", "cmd", "timeout"], note: ["dir", "id", "text"], gate: ["dir", "gates", "iter"], verify: ["dir"], fingerprint: [] };

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!Object.prototype.hasOwnProperty.call(FLAGS, command)) throw new Usage(`모르는 명령이다: ${command ?? "(없음)"}`);
  const o = {};
  for (let i = 0; i < rest.length; ) i = readFlag(FLAGS[command], rest, i, o);
  if ("again" in o && ("cmd" in o || "timeout" in o)) throw new Usage("--again 은 --cmd, --timeout 과 함께 쓰지 않는다");
  for (const r of "again" in o ? ["dir", "id"] : REQUIRED[command]) if (!(r in o)) throw new Usage(`--${r} 가 필요하다`);
  return { command, o };
}

// One `--name value` or `--name=value` at rest[i] into o; gives the index of the next one.
function readFlag(spec, rest, i, o) {
  const m = /^--([a-z]+)(?:=([\s\S]*))?$/.exec(rest[i]);
  if (!m || !spec.includes(m[1])) throw new Usage(`모르는 인자다: ${String(rest[i]).slice(0, 80)}`);
  if (m[1] in o) throw new Usage(`--${m[1]} 를 두 번 줬다`);
  const value = m[2] !== undefined ? m[2] : rest[i + 1];
  if (value === undefined) throw new Usage(`--${m[1]} 에 값이 없다`);
  o[m[1]] = value;
  return m[2] !== undefined ? i + 1 : i + 2;
}

const gateId = (id) => {
  if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(String(id))) throw new Usage(`게이트 id 는 영소문자, 숫자, - 로 48자까지다: ${String(id).slice(0, 60)}`);
  return id;
};
const whole = (v, name, min, max) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new Usage(`--${name} 는 ${min}~${max} 정수다: ${String(v).slice(0, 20)}`);
  return n;
};

export function readEvidence(d) {
  let text = "";
  try {
    text = readFileSync(join(d, EVIDENCE), "utf8");
  } catch {
    return [];
  }
  return text.split("\n").filter(Boolean).map((l) => {
    try {
      return JSON.parse(l);
    } catch {
      return { kind: "unreadable" };
    }
  });
}
const append = (d, record) => appendFileSync(join(d, EVIDENCE), `${JSON.stringify(record)}\n`, { mode: 0o600 });

function init(o, ctx) {
  requireGitTree(o.cwd || process.cwd(), ctx.env);
  const { dir, base } = makeRunFolder(ctx, GATES_KIND);
  return [{ ok: true, dir, base }, 0];
}

// The gate folder alone (an older ralph-qa.* folder goes with seat-run.mjs cleanup, which knows its answer folder).
function cleanup(o, ctx) {
  return [{ ok: true, ...removeRunFolder(o.dir, ctx, [GATES_KIND]) }, 0];
}

// What to run: the command and limit given, or those of the record --again names: this gate's, or the gate's before the colon.
function commandOf(o, d, id) {
  if (!("again" in o)) return { cmd: o.cmd, limit: whole(o.timeout, "timeout", 1, 86400) };
  const [, from = id, n] = /^(?:([^:]*):)?([^]*)$/.exec(o.again);
  const seq = whole(n, "again", 1, 1e9);
  const r = readEvidence(d).find((x) => x?.kind === "observed" && x.id === gateId(from) && x.seq === seq);
  if (!r) throw new Stop("no-record", `게이트 ${from} 의 실행 기록 ${seq} 이 없다. --cmd 와 --timeout 을 준다`, [d]);
  return { cmd: r.cmd, limit: r.timeout };
}

// A session looked for what a timed-out gate had left with pgrep, tried to kill another user's tests, and made up why it was slow.
const AFTER_TIMEOUT = "실행기가 이 명령의 프로세스를 이미 모두 끝냈다. 남은 프로세스를 찾거나 끄지 않는다(이름이 같아도 다른 작업의 것이다). "
  + "시간 초과의 까닭은 출력 파일(output)에서 본 것만 적고, 거기 없으면 '까닭을 확인하지 못함' 으로 적는다";

async function run(o, ctx) {
  const { d } = runFolder(o.dir, ctx, KINDS);
  const [id, iter] = [gateId(o.id), whole(o.iter ?? 0, "iter", 0, 999)];
  const { cmd, limit } = commandOf(o, d, id);
  const cwd = resolve(o.cwd || process.cwd());
  if (!existsSync(cwd)) throw new Stop("no-cwd", `--cwd 폴더가 없다: ${cwd}`);
  requireGitTree(cwd, ctx.env);
  const { seq, output, fd } = newOutput(d, id, iter);
  const startedAt = new Date().toISOString();
  const r = await execute({ cmd, cwd, limitMs: limit * 1000, fd }, ctx);
  const out = outputText(output);
  const snap = await snapshot(cwd, ctx.env);
  const v = verdictOf(r, out);
  const record = {
    kind: "observed", id, iter, seq, cmd, cwd, shell: r.shell, startedAt, endedAt: new Date().toISOString(), secs: r.secs,
    exit: r.exit, signal: r.signal, timedOut: r.timedOut, timeout: limit, output, outputSha256: hashFile(createHash, output), bytes: out.size, pipesLost: pipesLose(),
    git: snap.git, fingerprint: snap.fingerprint, verdict: v.verdict, why: v.why,
    signature: v.verdict === "pass" ? null : signatureOf(id, v.verdict, out.text, [cwd, snap.root]),
  };
  append(d, record);
  return [r.timedOut ? { ...record, next: AFTER_TIMEOUT } : record, 0];
}

function note(o, ctx) {
  const { d } = runFolder(o.dir, ctx, KINDS);
  const record = { kind: "reported", id: gateId(o.id), iter: whole(o.iter ?? 0, "iter", 0, 999), exit: o.exit === undefined ? null : Number(o.exit),
    text: String(o.text).slice(0, 4000), at: new Date().toISOString(), seq: claimSeq(d) };
  append(d, record);
  return [record, 0];
}

async function gate(o, ctx) {
  const { d } = runFolder(o.dir, ctx, KINDS);
  const gates = String(o.gates).split(",").map((g) => g.trim()).filter(Boolean).map((g) => gateId(g.replace(/^custom:.*$/s, "custom")));
  const evidence = readEvidence(d);
  const snap = await snapshot(resolve(o.cwd || process.cwd()), ctx.env);
  const iter = whole(o.iter, "iter", 0, 999);
  const result = gateConjunct(evidence, gates, snap.fingerprint, iter);
  const block = gateBlock(result, evidence, { iter, snap, checked: checkedOutputs(evidence) });
  return [{ ...result, fingerprint: snap.fingerprint, repeatedFailures: repeatedFailures(evidence), block, blockFile: writeBlock(d, block) }, result.ok ? 0 : 1];
}

// The block as a file too: read from it, no JSON escape stands between the text and the report. A folder that cannot be
// written (a sandbox) does not stop the gate check.
function writeBlock(d, block) {
  try {
    writeFileSync(join(d, BLOCK), `${block.join("\n")}\n`, { mode: 0o600 });
    return join(d, BLOCK);
  } catch {
    return null;
  }
}

// Whether the output a record names is still the one it was made from: same, changed or missing.
export function outputState(r) {
  try {
    return hashFile(createHash, r.output) === r.outputSha256 ? "same" : "changed";
  } catch {
    return "missing";
  }
}

const checkedOutputs = (evidence) => evidence.filter((r) => r.kind === "observed").map((r) => ({ seq: r.seq, id: r.id, output: r.output, state: outputState(r) }));

function verify(o, ctx) {
  const { d } = runFolder(o.dir, ctx, KINDS);
  const checked = checkedOutputs(readEvidence(d));
  const bad = checked.filter((c) => c.state !== "same");
  return [{ ok: bad.length === 0, checked: checked.length, bad }, bad.length ? 1 : 0];
}

async function fingerprint(o, ctx) {
  const snap = await snapshot(resolve(o.cwd || process.cwd()), ctx.env);
  return [snap, 0];
}

const COMMANDS = { init, cleanup, run, note, gate, verify, fingerprint };

// A stop as JSON: what it is, its line, its paths, and for not-a-git-tree the folder it checked.
const stopJson = (e) => ({ ok: false, stop: e.code, message: `gate-evidence: ${e.message}`, detail: e.detail, ...(e.checked ? { checked: e.checked } : {}) });

// A usage error and an internal one on stderr (2), a stop as JSON on stdout (3).
function failure(e, out, err) {
  if (e instanceof Stop) {
    out.write(`${JSON.stringify(stopJson(e), null, 2)}\n`);
    return 3;
  }
  err.write(e instanceof Usage ? `gate-evidence: ${e.message}\n` : `gate-evidence: 내부 오류(${e?.code || e?.name || "error"}): ${String(e?.message || e).split("\n")[0]}\n`);
  return 2;
}

export async function main(argv, io = {}) {
  const ctx = { env: io.env || process.env, platform: io.platform || process.platform };
  const out = io.stdout || process.stdout;
  try {
    const { command, o } = parseArgs(argv);
    const [result, code] = await COMMANDS[command](o, ctx);
    out.write(`${JSON.stringify({ command, ...result }, null, 2)}\n`);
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
