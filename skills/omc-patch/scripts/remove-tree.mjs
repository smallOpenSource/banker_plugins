/**
 * remove-tree: takes files and folders away without fs.rmSync. On Windows, Node 23, 24.0 to 24.13.0 and 25.0 to 25.3
 * end the whole process inside fs.rmSync (0xC0000409, nothing to catch) when the path holds a character outside ASCII,
 * such as the folder of an account with a Korean name. The source of truth is
 * skills/ralph-qa/references/remove-tree.mjs; the other skills hold byte-identical copies (scripts/sync-adapter.js).
 *
 *   removeFile(path)           rmSync(path, { force: true }): one file or link. Nothing there is no error.
 *   removeTree(path, options)  rmSync(path, { recursive: true, force: true, ...options }): a folder with all it holds
 *                              too. A link or junction goes, never what it leads to. options: maxRetries (0) and
 *                              retryDelay (100 ms), as in rmSync: an entry the system holds is tried again.
 */
import { chmodSync, lstatSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { sep, toNamespacedPath } from "node:path";

const HELD = new Set(["EBUSY", "EMFILE", "ENFILE", "ENOTEMPTY", "EPERM"]);
const SEP = Buffer.from(sep);

export function removeFile(path) {
  try {
    unlinkSync(path);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
}

// One call on one entry: undefined when the entry is gone, again after a rest while the system holds it.
function attempt(call, at, { maxRetries = 0, retryDelay = 100 }) {
  for (let i = 1; ; i += 1) {
    try {
      return call(at);
    } catch (e) {
      if (e.code === "ENOENT") return undefined;
      if (i > maxRetries || !HELD.has(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, i * retryDelay);
    }
  }
}

// Node 16 to 22 on Windows refuses a folder marked read-only (EPERM).
function removeFolder(at) {
  try {
    rmdirSync(at);
  } catch (e) {
    if (e.code !== "EPERM" || process.platform !== "win32") throw e;
    chmodSync(at, 0o666);
    rmdirSync(at);
  }
}

// The names in a folder. One that may not be read goes here when it is empty, else that refusal is what the caller gets.
function namesIn(at, options) {
  try {
    return attempt((p) => readdirSync(p, "buffer"), at, options) ?? [];
  } catch (e) {
    if (e.code !== "EACCES") throw e;
    try {
      rmdirSync(at);
    } catch {
      throw e;
    }
    return [];
  }
}

function removeEntry(at, options) {
  const st = attempt(lstatSync, at, options);
  if (!st) return;
  if (!st.isDirectory()) return void attempt(unlinkSync, at, options);
  for (const name of namesIn(at, options)) removeEntry(Buffer.concat([at, SEP, name]), options);
  attempt(removeFolder, at, options);
}

// Names stay bytes, so one that is no UTF-8 (Linux) goes too. A slash at the end would lead through a link, so it is
// taken off, once the system has said that the name with it is no file (ENOTDIR).
export function removeTree(path, options = {}) {
  const at = toNamespacedPath(path);
  const bare = at.replace(/(?<=[^/])\/+$/, "");
  if (bare !== at) attempt(lstatSync, at, options);
  removeEntry(Buffer.from(bare), options);
}
