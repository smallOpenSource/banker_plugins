/**
 * seat-cited: the lines a seat named in its last answer (`test/a.test.mjs:24`), as the files hold them now, for its next
 * instruction (seat-files.mjs). A seat on Windows read "Café" as "Cafe" through PowerShell and blocked on it. The bytes
 * were right, nothing was there to fix, and the run stopped to ask the user. The author may not turn a blocker away and
 * their word would sway the seat, so the runner copies the very lines the seat chose: no word of the author's is in it.
 */
import { readFileSync, realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { scan } from "./payload-scan.mjs";

const MOST = { lines: 60, each: 20, chars: 400, bytes: 1 << 20 };
// `path:24`, `path:14-16`, `path:24:7`, and `:24` alone, which goes with the path before it.
const CITED = /([^\s`'"*()[\]<>|,:]{0,300}):(\d{1,7})(?:-(\d{1,7})|:\d+)?/g;

// The lines of a file of the repo, or null: outside it, a tool's folder (the author's plans), no text, or with a secret.
function linesOf(path, top, relOf) {
  try {
    const file = realpathSync(resolve(top, path)), rel = relOf(top, file); // a link may lead out of the repo
    if (!rel || /^\.(?:git|om[cx])(?:\/|$)/i.test(rel) || statSync(file).size > MOST.bytes) return null;
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(file));
    return text.includes("\0") || scan(text).count ? null : text.split(/\r?\n/);
  } catch {
    return null;
  }
}

const escaped = (line) => line.replace(/[^\t\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
const shown = (n, line) => [`${n}: ${line}`, ...(escaped(line) === line ? [] : [`${n}= ${escaped(line)}`])];

/** The text of the lines `answer` cites, by file, or null when it cites none. `relOf`: a path under a folder, or null. */
export function citedLines(answer, top, relOf) {
  const files = new Map(), wanted = new Map();
  let at = null, left = MOST.lines;
  const told = [`${top}/`, `${top}\\`, `${top.replace(/\\/g, "/")}/`].reduce((text, root) => text.split(root).join(""), answer); // the root may hold a space
  for (const [, path, from, to] of told.matchAll(CITED)) {
    if (path && !files.has(path)) files.set(path, linesOf(path, top, relOf));
    if (path) at = files.get(path) ? path : null;
    if (!at) continue;
    const last = Math.min(Number(to || from), Number(from) + MOST.each - 1, files.get(at).length);
    for (let n = Math.max(Number(from), 1); n <= last && left > 0; n += 1) {
      const got = wanted.get(at) || new Set();
      if (!got.has(n)) left -= 1;
      wanted.set(at, got.add(n));
    }
  }
  const text = [...wanted].flatMap(([path, ns]) => [`=== ${path}`, ...[...ns].sort((a, b) => a - b).flatMap((n) => shown(n, files.get(path)[n - 1].slice(0, MOST.chars)))]);
  return text.length ? text.join("\n") : null;
}
