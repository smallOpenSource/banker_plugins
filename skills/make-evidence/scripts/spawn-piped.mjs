// Starts a program whose output this one reads while it runs. The two functions below are also in init-dir's templates
// (tests/run.mjs, scripts/lib/service.mjs), which must stand alone; init-dir's templates.test.mjs compares them.
import { spawn, spawnSync } from "node:child_process";
import { closeSync, constants, mkdtempSync, openSync, rmdirSync, unlinkSync } from "node:fs";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Two kernel pipes (stdout, stderr) as { read, write } file descriptors, or null when mkfifo cannot make them here. Their
// names are gone when this returns.
function fifoPair() {
  const names = [];
  const fds = [];
  let dir = null;
  const open = (name, flags) => fds[fds.push(openSync(name, flags)) - 1];
  try {
    dir = mkdtempSync(join(tmpdir(), "spawn-piped-"));
    names.push(join(dir, "out"), join(dir, "err"));
    if (spawnSync("mkfifo", ["-m", "600", ...names], { stdio: "ignore" }).status !== 0) return null;
    // The reading ends first and without waiting: opening a writing end waits for a reader.
    const read = names.map((name) => open(name, constants.O_RDONLY | constants.O_NONBLOCK));
    return { read, write: names.map((name) => open(name, constants.O_WRONLY)) };
  } catch {
    for (const fd of fds) closeSync(fd);
    return null;
  } finally {
    for (const name of names) try { unlinkSync(name); } catch { /* not made */ }
    if (dir) try { rmdirSync(dir); } catch { /* the OS cleans its temp folder */ }
  }
}

// spawn with no stdin and with child.stdout and child.stderr to read; onClose(code, signal) once the program has ended
// and both are closed. On Linux they are kernel pipes: Node's own "pipe" is a socket pair, and in the Codex sandbox what
// a node program (npm too) writes to one is lost without an error.
function spawnPiped(cmd, args, opts, onClose) {
  const pipes = process.platform === "linux" ? fifoPair() : null;
  if (!pipes) return spawn(cmd, args, { ...opts, stdio: ["ignore", "pipe", "pipe"] }).on("close", onClose);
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
  let left = 3;
  let ended = [];
  const closed = () => { if (--left === 0) onClose(...ended); };
  child.on("close", (...how) => { ended = how; closed(); });
  for (const stream of [child.stdout, child.stderr]) stream.on("close", closed);
  return child;
}

export { spawnPiped };
