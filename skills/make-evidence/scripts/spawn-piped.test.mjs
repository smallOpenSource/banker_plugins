// spawnPiped: what the program printed, how it ended, and nothing left behind.
// Run: node --test skills/make-evidence/scripts/spawn-piped.test.mjs
import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, test } from "node:test";
import { spawnPiped } from "./spawn-piped.mjs";

const base = mkdtempSync(join(tmpdir(), "spawn-piped-test-"));
const temp = join(base, "tmp");
mkdirSync(temp);
const saved = { ...process.env };
Object.assign(process.env, { TMPDIR: temp });
afterEach(() => { Object.assign(process.env, { PATH: saved.PATH, TMPDIR: temp }); });
after(() => {
  if (saved.TMPDIR === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved.TMPDIR;
  rmSync(base, { recursive: true, force: true });
});
const linuxOnly = process.platform !== "linux" && "the kernel pipes are Linux's";
const TALK = "console.log('가'.repeat(100000)); console.error('warned'); process.exitCode = 3";

const kindOf = (fd) => (readlinkSync(`/proc/self/fd/${fd}`).startsWith("socket:") ? "socket" : "pipe");

// Runs it to the end: { code, signal, out, err, error, kind (what its stdout is) }.
function run(cmd, args, opts = {}) {
  return new Promise((done) => {
    const got = { out: "", err: "", error: null };
    const child = spawnPiped(cmd, args, opts, (code, signal) => done({ ...got, code, signal }));
    got.kind = child.stdout._handle?.fd > 0 && existsSync("/proc/self/fd") ? kindOf(child.stdout._handle.fd) : null;
    child.stdout.setEncoding("utf8").on("data", (s) => { got.out += s; });
    child.stderr.setEncoding("utf8").on("data", (s) => { got.err += s; });
    child.on("error", (e) => { got.error = e.code; });
    if (opts.kill) child.kill(opts.kill);
  });
}
const openFds = () => readdirSync("/proc/self/fd").length;

test("all of both outputs comes before the end, which has the exit code", async () => {
  const r = await run(process.execPath, ["-e", TALK]);
  assert.deepEqual([r.code, r.signal, r.err, r.out.length, r.error], [3, null, "warned\n", 100001, null]);
  assert.deepEqual(readdirSync(temp), []);
});

test("a signal and a missing program are told as spawn tells them", async () => {
  const killed = await run(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { kill: "SIGKILL" });
  assert.deepEqual([killed.code, killed.signal], [null, "SIGKILL"]);
  assert.equal((await run("no-such-program-here", [])).error, "ENOENT");
});

test("the end waits for a program below that still holds the output", { skip: linuxOnly }, async () => {
  const r = await run("/bin/sh", ["-c", "(sleep 0.5; echo late) & echo early"]);
  assert.deepEqual([r.code, r.out], [0, "early\nlate\n"]);
});

test("Linux: kernel pipes, and no file descriptor stays open, a start that throws among them", { skip: linuxOnly }, async () => {
  assert.equal((await run(process.execPath, ["-e", TALK])).kind, "pipe");
  const before = openFds();
  for (let i = 0; i < 5; i += 1) await run("/bin/echo", ["a"]);
  assert.throws(() => spawnPiped("a\0b", [], {}, () => {}), { code: "ERR_INVALID_ARG_VALUE" });
  assert.ok(openFds() <= before, `${before} -> ${openFds()}`);
  assert.deepEqual(readdirSync(temp), []);
});

test("Linux: Node's own pipes where mkfifo or the temporary folder is missing or refuses", { skip: linuxOnly }, async () => {
  const bin = join(base, "bin");
  mkdirSync(bin);
  process.env.PATH = bin;
  const plain = async () => {
    const r = await run(process.execPath, ["-e", TALK]);
    assert.deepEqual([r.kind, r.code, r.err, r.out.length], ["socket", 3, "warned\n", 100001]);
  };
  await plain();
  writeFileSync(join(bin, "mkfifo"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  await plain();
  writeFileSync(join(bin, "mkfifo"), "#!/bin/sh\nexit 0\n", { mode: 0o755 }); // says it made them
  await plain();
  process.env.TMPDIR = join(base, "none");
  await plain();
  assert.deepEqual([readdirSync(temp), existsSync(process.env.TMPDIR)], [[], false]);
});
