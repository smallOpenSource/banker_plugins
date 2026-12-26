// What the Codex Linux sandbox does to the pipes of a child started synchronously, as a --require of the program under
// test (measured with codex 0.179.0 on Node 20 and 24): with a stdin pipe the child runs without its input and the call
// reports EPERM, and what a node program (npm too) writes to a pipe is lost. Each start is noted in SANDBOX_PIPES_LOG
// as one JSON line { file, stdin }.
const cp = require("node:child_process");
const { appendFileSync } = require("node:fs");
const { basename } = require("node:path");
const { syncBuiltinESMExports } = require("node:module");

const start = cp.spawnSync;
const kinds = (stdio) => [0, 1, 2].map((i) => (typeof stdio === "string" ? stdio : stdio?.[i]) ?? "pipe");
const nodeProgram = (file) => /^(node|npm)(\.\w+)?$/.test(basename(String(file).trim().split(/\s/)[0]));

function spawnSync(file, args, options) {
  const [argv, opts] = Array.isArray(args) ? [args, options ?? {}] : [[], args ?? {}];
  const { input, ...rest } = opts;
  const [stdin, stdout, stderr] = kinds(opts.stdio);
  if (process.env.SANDBOX_PIPES_LOG) appendFileSync(process.env.SANDBOX_PIPES_LOG, `${JSON.stringify({ file: String(file), stdin })}\n`);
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

Object.assign(cp, { spawnSync, execFileSync });
syncBuiltinESMExports();
