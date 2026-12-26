// What the Codex Linux sandbox does to the pipes Node makes for a child, as a --require of the program under test
// (measured with codex 0.179.0 on Node 20 and 24): with a stdin pipe a child started synchronously runs without its input
// and the call reports EPERM, and what a node program (npm too) writes to a pipe is lost, started either way. Each start
// is noted in SANDBOX_PIPES_LOG as one JSON line { file, stdin }. SANDBOX_PIPES_TIMEOUT shortens a time limit.
const cp = require("node:child_process");
const { appendFileSync } = require("node:fs");
const { basename } = require("node:path");
const { syncBuiltinESMExports } = require("node:module");
const { PassThrough } = require("node:stream");

const start = cp.spawnSync;
const startAsync = cp.spawn;
const kinds = (stdio) => [0, 1, 2].map((i) => (typeof stdio === "string" ? stdio : stdio?.[i]) ?? "pipe");
const nodeProgram = (file) => /^(node|npm)(\.\w+)?$/.test(basename(String(file).trim().split(/\s/)[0]));

const note = (file, stdin) => {
  if (process.env.SANDBOX_PIPES_LOG) appendFileSync(process.env.SANDBOX_PIPES_LOG, `${JSON.stringify({ file: String(file), stdin })}\n`);
};

function spawnSync(file, args, options) {
  const [argv, opts] = Array.isArray(args) ? [args, options ?? {}] : [[], args ?? {}];
  const { input, ...rest } = opts;
  const [stdin, stdout, stderr] = kinds(opts.stdio);
  note(file, stdin);
  if (rest.timeout && process.env.SANDBOX_PIPES_TIMEOUT) rest.timeout = Number(process.env.SANDBOX_PIPES_TIMEOUT);
  const r = start(file, argv, rest);
  const none = opts.encoding && opts.encoding !== "buffer" ? "" : Buffer.alloc(0);
  if (nodeProgram(file) && stdout === "pipe") r.stdout = none;
  if (nodeProgram(file) && stderr === "pipe") r.stderr = none;
  if (stdin === "pipe") r.error ??= Object.assign(new Error(`spawnSync ${file} EPERM`), { code: "EPERM", syscall: `spawnSync ${file}` });
  return r;
}

function execFileSync(file, args, options) {
  const r = spawnSync(file, args, options);
  if (r.error || r.status !== 0) throw Object.assign(r.error ?? new Error(`Command failed: ${file}`), { ...r, error: undefined });
  return r.stdout;
}

// A node program's piped output ends empty.
function spawn(file, args, options) {
  const [argv, opts] = Array.isArray(args) ? [args, options ?? {}] : [[], args ?? {}];
  const stdio = kinds(opts.stdio);
  note(file, stdio[0]);
  const lost = [1, 2].filter((i) => nodeProgram(file) && stdio[i] === "pipe");
  if (!lost.length) return startAsync(file, argv, opts);
  const child = startAsync(file, argv, { ...opts, stdio: stdio.map((kind, i) => (lost.includes(i) ? "ignore" : kind)) });
  for (const i of lost) child[["stdin", "stdout", "stderr"][i]] = new PassThrough().end();
  return child;
}

Object.assign(cp, { spawnSync, execFileSync, spawn });
syncBuiltinESMExports();
