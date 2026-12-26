// Starts a program whose output this one reads while it runs. The functions below are also in init-dir's templates
// (tests/run.mjs, scripts/lib/service.mjs), which must stand alone; init-dir's templates.test.mjs compares them.
import { spawn, spawnSync } from "node:child_process";
import { closeSync, constants, mkdtempSync, openSync, rmdirSync, unlinkSync } from "node:fs";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// ---- spawnPiped
let pipesLose = null;

// Whether what a node program (npm too) writes to the pipes Node makes is lost without an error, as in the Codex Linux
// sandbox: they are socket pairs. Asked once. There a program that ran to its end (status 0) still reports EPERM for its
// stdin pipe; one that may not run at all has no status.
function losesOutput() {
  if (pipesLose === null) {
    const r = process.platform === "linux" ? spawnSync("/bin/sh", ["-c", ":"], { stdio: ["pipe", "ignore", "ignore"] }) : {};
    pipesLose = r.status === 0 && r.error?.code === "EPERM";
  }
  return pipesLose;
}

// Two kernel pipes (stdout, stderr) as { read, write } file descriptors and their size in KiB, or null when mkfifo cannot
// make them in the folder. Their names are gone when this returns. The programs run in the new folder, so one of the same
// name in the project never runs, and one that does not end is stopped.
function fifoPair(folder) {
  const names = [];
  const fds = [];
  let dir = null;
  const limit = { timeout: 5000, killSignal: "SIGKILL" };
  const open = (name, flags) => fds[fds.push(openSync(name, flags)) - 1];
  try {
    dir = mkdtempSync(join(resolve(folder), ".spawn-piped-"));
    names.push(join(dir, "out"), join(dir, "err"));
    if (spawnSync("mkfifo", ["-m", "600", ...names], { ...limit, cwd: dir, stdio: "ignore" }).status !== 0) return null;
    // The reading ends first and without waiting: opening a writing end waits for a reader.
    const read = names.map((name) => open(name, constants.O_RDONLY | constants.O_NONBLOCK));
    const write = names.map((name) => open(name, constants.O_WRONLY));
    // From 64 KiB to 1 MiB (F_SETPIPE_SZ), where there is a perl: what a node program has written past that when it calls
    // process.exit is lost, as on any pipe. It gets the reading ends: a writing end it kept would hold back the close.
    const grow = "exit !(fcntl(STDIN, 1031, 1048576) && fcntl(STDOUT, 1031, 1048576))";
    const grown = spawnSync("perl", ["-e", grow], { ...limit, cwd: dir, stdio: [...read, "ignore"] }).status === 0;
    return { read, write, size: grown ? 1024 : 64 };
  } catch {
    for (const fd of fds) closeSync(fd);
    return null;
  } finally {
    for (const name of names) try { unlinkSync(name); } catch { /* not made */ }
    if (dir) try { rmdirSync(dir); } catch { /* empty, and nothing uses it */ }
  }
}

// spawn with no stdin and with child.stdout and child.stderr to read; onClose(code, signal) once the program has ended
// and both are closed. Where Node's own pipes lose output they are kernel pipes, made in the temporary folder, else in one
// of `folders`, else in the working folder; where none takes them child.outputWarning says what may be missing. Read at the
// end, child.outputNote says so of an output large enough to have been cut. A pipe may be full when half its size is
// written, as a page is not always filled.
function spawnPiped(cmd, args, opts, onClose, folders = []) {
  const lossy = losesOutput();
  let pipes = null;
  for (const folder of lossy ? [tmpdir(), ...folders, opts.cwd ?? process.cwd()] : []) pipes ??= fifoPair(folder);
  if (!pipes) {
    const plain = spawn(cmd, args, { ...opts, stdio: ["ignore", "pipe", "pipe"] }).on("close", onClose);
    if (lossy) plain.outputWarning = "이 샌드박스에서는 node 프로그램의 출력이 빠질 수 있음(mkfifo 가 없거나 쓸 수 있는 폴더가 없음)";
    return plain;
  }
  let child;
  try {
    child = spawn(cmd, args, { ...opts, stdio: ["ignore", ...pipes.write] });
  } catch (e) {
    for (const fd of pipes.read) closeSync(fd);
    throw e;
  } finally {
    for (const fd of pipes.write) closeSync(fd);
  }
  [child.stdout, child.stderr] = pipes.read.map((fd) => new Socket({ fd, readable: true, writable: false }));
  const full = () => [child.stdout, child.stderr].some((stream) => stream.bytesRead >= pipes.size * 512);
  const note = `출력이 ${pipes.size / 2}KiB 이상이라, 한 번에 쓰고 process.exit() 하는 node 프로그램이면 끝이 잘렸을 수 있음(이 샌드박스의 pipe 는 ${pipes.size}KiB)`;
  Object.defineProperty(child, "outputNote", { get: () => (full() ? note : undefined) });
  let left = 3;
  let ended = [];
  const closed = () => { if (--left === 0) onClose(...ended); };
  child.on("close", (...how) => { ended = how; closed(); });
  for (const stream of [child.stdout, child.stderr]) stream.on("close", closed);
  return child;
}

export { spawnPiped };
