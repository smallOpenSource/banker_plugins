// spawnPiped: what the program printed, how it ended, and nothing left behind, with Node's own pipes and with the kernel
// pipes it makes where those lose output (the Codex Linux sandbox; here its answer to the one question asked is given).
// Run: node --test skills/make-evidence/scripts/spawn-piped.test.mjs
import { strict as assert } from "node:assert";
import cp from "node:child_process";
import { existsSync, fstatSync, mkdirSync, mkdtempSync, readdirSync, readlinkSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, test } from "node:test";
import { spawnPiped } from "./spawn-piped.mjs";

const LINUX = process.platform === "linux";
const linuxOnly = !LINUX && "the kernel pipes are Linux's";
const base = mkdtempSync(join(tmpdir(), "spawn-piped-test-"));
const [temp, work] = ["tmp", "work"].map((name) => join(base, name));
for (const dir of [temp, work]) mkdirSync(dir);
const saved = { ...process.env };
process.env.TMPDIR = temp;
afterEach(() => { Object.assign(process.env, { PATH: saved.PATH, TMPDIR: temp }); });
after(() => {
  if (saved.TMPDIR === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved.TMPDIR;
  rmSync(base, { recursive: true, force: true });
});

// A copy of the module that was told `answer` when it asked /bin/sh whether this is that sandbox.
let copies = 0;
async function asked(answer) {
  copies += 1;
  const { spawnSync } = cp;
  const questions = [];
  cp.spawnSync = (file, ...rest) => (file === "/bin/sh" ? (questions.push(file), answer) : spawnSync(file, ...rest));
  syncBuiltinESMExports();
  try {
    const m = await import(`./spawn-piped.mjs?${copies}`);
    for (let i = 0; i < 2; i += 1) await run("/bin/echo", [], {}, m.spawnPiped);
    assert.equal(questions.length, 1, "asked once");
    return m.spawnPiped;
  } finally {
    cp.spawnSync = spawnSync;
    syncBuiltinESMExports();
  }
}
const EPERM = { code: "EPERM" };
const inSandbox = () => asked({ status: 0, error: EPERM });

// Runs it to the end: { code, signal, out, err, error, kind, mode and from (its stdout, and where that was made), warning, note }.
function run(cmd, args, opts = {}, start = spawnPiped, folders = undefined) {
  return new Promise((done) => {
    const got = { out: "", err: "", error: null };
    const child = start(cmd, args, opts, (code, signal) => done({ ...got, code, signal, note: child.outputNote }), folders);
    const fd = LINUX ? child.stdout._handle?.fd : 0;
    if (fd > 0) Object.assign(got, { from: readlinkSync(`/proc/self/fd/${fd}`), mode: fstatSync(fd).mode & 0o777 });
    if (got.from) got.kind = got.from.startsWith("socket:") ? "socket" : "pipe";
    got.warning = child.outputWarning;
    child.stdout.setEncoding("utf8").on("data", (s) => { got.out += s; });
    child.stderr.setEncoding("utf8").on("data", (s) => { got.err += s; });
    child.on("error", (e) => { got.error = e.code; });
    if (opts.kill) child.kill(opts.kill);
  });
}
const TALK = "console.log('가'.repeat(100000)); console.error('warned'); process.exitCode = 3";
const openFds = () => readdirSync("/proc/self/fd").length;
const leftovers = () => [temp, work].flatMap((dir) => readdirSync(dir));
const program = (dir, name, body) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
};

// What every start must do, whichever pipes it has.
async function asSpawnDoes(start) {
  const r = await run(process.execPath, ["-e", TALK], {}, start);
  assert.deepEqual([r.code, r.signal, r.err, r.out.length, r.error, r.warning], [3, null, "warned\n", 100001, null, undefined]);
  const killed = await run(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { kill: "SIGKILL" }, start);
  assert.deepEqual([killed.code, killed.signal], [null, "SIGKILL"]);
  assert.equal((await run("no-such-program-here", [], {}, start)).error, "ENOENT");
  return r;
}

test("output, exit code, signal and a missing program are told as spawn tells them", async () => {
  assert.equal((await asSpawnDoes(spawnPiped)).kind, LINUX ? "socket" : undefined);
});

test("in the sandbox they are told the same, over kernel pipes only this account opens", { skip: linuxOnly }, async () => {
  const mask = process.umask(0);
  try {
    const { kind, mode } = await asSpawnDoes(await inSandbox());
    assert.deepEqual([kind, mode], ["pipe", 0o600]);
  } finally {
    process.umask(mask);
  }
  assert.deepEqual(leftovers(), []);
});

test("only a program that ran and still reports EPERM tells the sandbox apart", { skip: linuxOnly }, async () => {
  for (const answer of [{ status: null, error: EPERM }, { status: 0 }, { status: 0, error: { code: "ETIMEDOUT" } }, { status: null, error: { code: "ENOENT" } }]) {
    const r = await run("/bin/echo", ["a"], {}, await asked(answer));
    assert.deepEqual([r.kind, r.out, r.warning], ["socket", "a\n", undefined], JSON.stringify(answer));
  }
});

// Written at once, and the program ends itself before all of it is read.
const long = (n) => `process.stdout.write('x'.repeat(${n}) + 'end\\n'); process.exit()`;

test("the last line of a long output stands though the program calls process.exit", { skip: linuxOnly }, async () => {
  const perl = cp.spawnSync("perl", ["-e", "1"], { stdio: "ignore" }).status === 0; // it makes the kernel pipe larger
  for (const [start, whole] of [[spawnPiped, true], [await inSandbox(), perl]]) {
    for (let i = 0; i < 5; i += 1) {
      const { out } = await run(process.execPath, ["-e", long(104000)], {}, start);
      assert.ok(whole ? out.endsWith("end\n") : out.length >= 65536, `${out.length}`);
    }
  }
});

test("in the sandbox an output that may have been cut is noted, by the size the pipe has", { skip: linuxOnly }, async (t) => {
  assert.equal((await run(process.execPath, ["-e", long(5000000)])).note, undefined, "outside it");
  const start = await inSandbox();
  const bin = join(base, "no-perl");
  program(bin, "perl", "exit 1");
  process.env.PATH = `${bin}:${saved.PATH}`;
  assert.equal((await run(process.execPath, ["-e", long(1000)], {}, start)).note, undefined);
  const cut = await run(process.execPath, ["-e", long(104000)], {}, start);
  assert.match(cut.note, /끝이 잘렸을 수 있음.*64KiB/);
  // Small writes fill it sooner: a page holds one of these.
  const pages = await run(process.execPath, ["-e", "for (let i = 0; i < 40; i++) process.stdout.write('x'.repeat(2049)); process.exit()"], {}, start);
  assert.ok(pages.out.length === 40 * 2049 || pages.note, `${pages.out.length}`);
  process.env.PATH = saved.PATH;
  await t.test(`${t.name} (enlarged by perl)`, { skip: cp.spawnSync("perl", ["-e", "1"], { stdio: "ignore" }).status !== 0 && "no perl here" }, async () => {
    assert.equal((await run(process.execPath, ["-e", long(104000)], {}, start)).note, undefined);
    assert.match((await run(process.execPath, ["-e", long(5000000)], {}, start)).note, /1024KiB/);
  });
});

test("in the sandbox a perl or mkfifo that does not end is stopped, and what it left holds nothing back", { skip: linuxOnly }, async () => {
  const start = await inSandbox();
  const bin = join(base, "stuck");
  program(bin, "perl", "sleep 20");
  process.env.PATH = `${bin}:${saved.PATH}`;
  let from = Date.now();
  const small = await run("/bin/echo", ["a"], {}, start);
  assert.deepEqual([small.kind, small.out], ["pipe", "a\n"]);
  assert.ok(Date.now() - from < 12000, `${Date.now() - from}`);
  program(bin, "mkfifo", "sleep 20");
  process.env.TMPDIR = join(base, "none"); // one folder is left to try
  from = Date.now();
  const plain = await run("/bin/echo", ["a"], { cwd: work }, start);
  assert.deepEqual([plain.kind, plain.out], ["socket", "a\n"]);
  assert.match(plain.warning, /출력이 빠질 수 있음/);
  assert.ok(Date.now() - from < 12000, `${Date.now() - from}`);
  assert.deepEqual(leftovers(), []);
});

test("the end waits for a program below that still holds the output", { skip: linuxOnly }, async () => {
  for (const start of [spawnPiped, await inSandbox()]) {
    const r = await run("/bin/sh", ["-c", "(sleep 0.5; echo late) & echo early"], {}, start);
    assert.deepEqual([r.code, r.out], [0, "early\nlate\n"]);
  }
});

test("in the sandbox no file descriptor stays open: ended, thrown, or with one pipe that cannot be opened", { skip: linuxOnly }, async () => {
  const start = await inSandbox();
  const before = openFds();
  for (let i = 0; i < 5; i += 1) await run("/bin/echo", ["a"], {}, start);
  assert.throws(() => start("a\0b", [], {}, () => {}), { code: "ERR_INVALID_ARG_VALUE" });
  assert.ok(openFds() <= before, `${before} -> ${openFds()}`);
  const bin = join(base, "half");
  program(bin, "mkfifo", `PATH=${saved.PATH} exec mkfifo "$3"`); // makes the first, and says it made both
  process.env.PATH = `${bin}:${saved.PATH}`;
  for (let i = 0; i < 5; i += 1) await run("/bin/echo", ["a"], {}, start);
  assert.ok(openFds() <= before, `${before} -> ${openFds()}`);
  assert.deepEqual(leftovers(), []);
});

test("in the sandbox: with no temporary folder a folder given, then the working folder; with none, a warning", { skip: linuxOnly }, async () => {
  const start = await inSandbox();
  const none = join(base, "none");
  process.env.TMPDIR = none;
  for (const [cwd, folders] of [["/", [none, work]], [work, undefined]]) {
    const r = await run(process.execPath, ["-e", TALK], { cwd }, start, folders);
    assert.deepEqual([r.kind, r.out.length, r.warning], ["pipe", 100001, undefined]);
  }
  process.env.TMPDIR = temp;
  for (const body of ["exit 1", "exit 0"]) { // the second says it made them
    program(join(base, "bin"), "mkfifo", body);
    process.env.PATH = join(base, "bin");
    const r = await run(process.execPath, ["-e", TALK], { cwd: work }, start);
    assert.deepEqual([r.kind, r.code, r.out.length], ["socket", 3, 100001]);
    assert.match(r.warning, /출력이 빠질 수 있음/);
  }
  assert.deepEqual([leftovers(), existsSync(none)], [[], false]);
});

test("in the sandbox a mkfifo or perl in the project never runs, though PATH has an empty entry, nor does a relative TMPDIR matter", { skip: linuxOnly }, async () => {
  const start = await inSandbox();
  const project = join(base, "project");
  for (const name of ["mkfifo", "perl"]) program(project, name, `echo ran >> "${join(base, "ran")}"; exit 1`);
  mkdirSync(join(project, "rel"));
  const here = process.cwd();
  process.chdir(project);
  try {
    Object.assign(process.env, { PATH: `:${saved.PATH}`, TMPDIR: "rel" });
    const { from } = await run("/bin/echo", ["a"], {}, start);
    assert.ok(from.startsWith(join(realpathSync(project), "rel", ".spawn-piped-")), from);
  } finally {
    process.chdir(here);
  }
  assert.deepEqual([existsSync(join(base, "ran")), readdirSync(join(project, "rel"))], [false, []]);
});
