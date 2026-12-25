#!/usr/bin/env node
/**
 * OMC HUD custom formatter (wrapper) — v4
 *
 * Runs the canonical OMC HUD (omc-hud.mjs), then reformats its rendered line
 * into a compact pipe-delimited layout requested by the user:
 *
 *   <model>/<effort>/U|5h:<pct>/<reset>|wk:<pct>/<reset>|<mm>:<pct>/<reset>|think|PL:<mb>M|se:<hours>h|ctx:<pct>%|🤖<agents>|🔧<tools>|⚡<skills>|<cwd>|<account>|<branch>
 *   e.g. Op5.5/high|5h:8%/1h23m|wk:96%/1h23m|Fa:0%/1h23m|think|PL:0.4M|se:0.4h|ctx:12%|🤖1|🔧14|⚡3|...
 *
 * Changes vs v3:
 *   - OMC 5.x wraps at the terminal width; the width is hidden from OMC and the
 *     wrapper wraps the compact line itself at segment boundaries (no "…").
 *   - effort:<level> badge dropped; session -> se:<hours, 1 decimal>h.
 *   - ctx:<pct>% comes right after se, without OMC's " COMPRESS?" / " CRITICAL"
 *     words (the color shows the level).
 *   - OMC's call counts ("🔧14 🤖1 ⚡3") are shown agents, tools, skills, one
 *     segment each: 🤖1|🔧14|⚡3. A count OMC leaves out (zero) stays out.
 *   - per-model usage badge (fable:0%(1h31m)) -> Fa:0%/1h31m, after the rate windows.
 *   - PL:<MB, 1 decimal>M always shown before se. It reads payload-mon's module
 *     copy, payload-mon/payload-size.mjs, from the first of these folders that
 *     holds it as a regular file: this file's (the one a statusLine link points
 *     at), the link's, the config folder's hud/, then the folder import.meta.url
 *     names (the link's under --preserve-symlinks); without it PL is left out.
 *   - OMC's own payload warning line ("[!] payload est ~28 MB / 32 MB - ...")
 *     counts the transcript file's bytes (row metadata, the toolUseResult copy
 *     of every tool output, hook records), about 2.5 to 3 times what is sent.
 *     When PL is known, that line is replaced by one from PL's bytes at PL's
 *     colour steps: "[!] payload ~23.1 MB / 32 MB - consider /compact soon"
 *     from 70% of 32 MiB (yellow), "[!!] ... - compact may fail; consider new
 *     session" from 85% (pink); below 70% neither line shows. Without PL,
 *     OMC's line is kept as it is. With the width known, a warning wider than
 *     it is split at " - ", then at spaces, every row in the same colour.
 *   - cwd group split on "|"; branch shown without "branch:" after the account.
 *   - OMC#X.Y.Z label no longer shown, nor OMC's update hint lines
 *     ("[!] omc X - paste: ! ...", "[!] claude X - paste: ! claude update"), nor
 *     its Claude Code update notice ("[Claude#2.1.300] -> 2.1.302 claude update"):
 *     a claude-update-last block has nothing to move.
 *   - /U after the effort while ultracode is on (see "ultracode" below).
 *   - >=85% is pink (256-color 213) instead of red.
 *   - Blocks added by `payload-mon on` / `claude-update-last on` are not part of
 *     this file; those tools insert them.
 *
 * Why a wrapper: OMC's render.js hardcodes " | " separators, the "[...]" label
 * brackets, the "Model: " prefix ("model:[...]" in newer OMC), the "percent(time)" rate layout and the
 * "session:Nm" label. None are configurable, so we transform the final text.
 * All data (usage %, reset times, tool counts, cwd) still comes from OMC.
 *
 * Defensive: on any parse failure it prints OMC's raw output (without the update
 * messages), so the statusline never breaks if OMC's format changes after an update.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Changes vs v1 (formatting logic below is byte-identical to v1 on purpose):
 *
 *   1. The canonical HUD runs IN THIS PROCESS instead of via spawnSync, so a
 *      statusline refresh costs one node process instead of two. Windows charges
 *      kernel paged pool per process creation (fltmgr FMfn name-cache node), and
 *      on this machine that accumulation is not reclaimable short of a reboot.
 *
 *   2. Every unbounded wait now has a time budget. v1 could block forever in two
 *      places with no timeout: readFileSync(0) waiting for stdin EOF, and
 *      spawnSync waiting on the child. Both are SYNCHRONOUS, so a setTimeout
 *      watchdog cannot fire while they block — the event loop is not running.
 *      A stalled instance never dies, and the next refresh spawns another, so
 *      they accumulate linearly. Both are now async and bounded.
 *
 * Timer discipline comes from a 3-OS reproduction documented in
 * .omc/wiki/bounding-a-hanging-dynamic-import-in-node.md:
 *   - the budget timer stays REF'd: an unref'd timer never fires when Node bails
 *     out of an unsettled top-level await with exit 13,
 *   - the self-exit timer is UNREF'd: it must not hold a healthy process open,
 *     and when something really is hung the loop is alive so it still fires,
 *   - the budget is 10s, not 3s: a tight budget silently discards work that was
 *     merely slow, without saving any time (the hung import holds the loop anyway).
 *
 * 🔴 omc-hud.mjs ends with a bare `main();` — no await. Module evaluation
 *    therefore completes BEFORE any output is produced. Awaiting the import
 *    alone captures nothing (that is why v2 printed "[OMC HUD] no output").
 *    We wait for the first complete line instead.
 */
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  closeSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, renameSync, statSync, unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
// The statusLine command names this file. When that name is a link (dotfiles, say), node runs the
// file it points at: the installer puts omc-hud.mjs beside the link and payload-mon puts its copy
// beside the file, so both folders are looked in. The command's name counts only when it leads to
// this file (another script may have imported this one), and the file's own folder comes from
// realpath: with --preserve-symlinks-main, import.meta.url names the link.
function hereDirs() {
  const dirs = { named: null, real: __dirname, self: __dirname };
  try {
    const real = realpathSync(fileURLToPath(import.meta.url));
    dirs.real = dirname(real);
    const named = process.argv[1] ? resolve(process.argv[1]) : "";
    if (named && realpathSync(named) === real) dirs.named = dirname(named);
  } catch {
    /* keep this file's own folder */
  }
  return dirs;
}
const HERE = hereDirs();
const isFile = (p) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};
// The first of these folders (each once, in this order) that holds the file as a regular file, "" when none
// does: a folder at that name is no module, and opening a FIFO waits for a writer for good.
function findSibling(dirs, ...parts) {
  return [...new Set(dirs.filter(Boolean))].map((d) => join(d, ...parts)).find(isFile) ?? "";
}

const STDIN_TIMEOUT_MS = 2000; // Claude Code pipes the payload immediately
const RENDER_TIMEOUT_MS = 10000; // see timer discipline note above
const SPAWN_TIMEOUT_MS = 8000; // fallback path only
const EXIT_GRACE_MS = 2000;
const HARD_EXIT_MS = 20000;

// Last-resort guard: if any path leaves us alive past this, end voluntarily.
// unref'd so a healthy render is never held open by it.
{
  const g = setTimeout(() => {
    try {
      process.stdout.write("\n");
    } catch {
      /* stdout already gone */
    }
    process.exit(0);
  }, HARD_EXIT_MS);
  if (g && g.unref) g.unref();
}

// Print and terminate. The canonical HUD ran in-process, so its own async work
// may still be pending on the event loop; once our line is out there is nothing
// left to wait for. The write callback is the flush-safe exit point, and the
// unref'd timer covers the case where the callback never arrives.
// Only the first call prints: the fallback path may emit and then fall through
// to the formatter, whose passthrough catch would print a second line.
let emitted = false;
function emit(s) {
  if (emitted) return;
  emitted = true;
  try {
    process.stdout.write(s, () => process.exit(0));
  } catch {
    process.exit(0);
  }
  const k = setTimeout(() => process.exit(0), EXIT_GRACE_MS);
  if (k && k.unref) k.unref();
}

// A JSON file's value, null when it is not a regular file or does not parse.
function readJson(file) {
  try {
    return isFile(file) ? JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")) : null;
  } catch {
    return null;
  }
}

// Currently logged-in Claude account: the part of the email before "@", "" when it
// is not known. Read from <config home>/.claude.json, oauthAccount.emailAddress. The
// file is parsed as a whole (about 10 ms for 300 KB): earlier logins sit in it under
// the same key (knownAccounts), so the first "emailAddress" may be another account's.
// Claude Code keeps that file in $CLAUDE_CONFIG_DIR when set, otherwise in the home folder.
function claudeJsonDir() {
  const v = (process.env.CLAUDE_CONFIG_DIR || "").trim();
  return v ? expandDir(v) : homedir();
}
// Where Claude Code was started (the statusline JSON's workspace.project_dir, else the working
// folder). A relative CLAUDE_CONFIG_DIR is read from there: Claude Code reads it from its own working
// folder, which is the same one until it moves (into a worktree, say).
function startDir() {
  try {
    const d = JSON.parse(input)?.workspace?.project_dir;
    if (typeof d === "string" && isAbsolute(d)) return d;
  } catch {
    /* no or bad stdin JSON */
  }
  return process.cwd();
}
function expandDir(v) {
  if (v === "~") return homedir();
  if (v.startsWith("~/") || v.startsWith("~\\")) return join(homedir(), v.slice(2));
  return resolve(startDir(), v);
}
// Claude Code's config folder. Its hud/ is where the installer puts the loader: the third place
// siblings are looked for, as when another script imported this file through a link. "" when the
// home folder cannot be told (no HOME and no account entry) or the working folder is gone: the
// other places still count.
function configDir() {
  const v = (process.env.CLAUDE_CONFIG_DIR || "").trim();
  return v ? expandDir(v) : join(homedir(), ".claude");
}
function configHud() {
  try {
    return join(configDir(), "hud");
  } catch {
    return "";
  }
}
function loginAccount() {
  try {
    const email = readJson(join(claudeJsonDir(), ".claude.json"))?.oauthAccount?.emailAddress;
    return typeof email === "string" ? (email.match(/^([^@\s\p{Cc}]+)@/u)?.[1] ?? "") : "";
  } catch {
    return "";
  }
}

// Read the statusline JSON Claude Code pipes on stdin, bounded.
// A TTY means a human ran this by hand — there is no EOF coming, so skip it
// entirely rather than hang waiting for one.
function readStdinBounded(ms) {
  if (process.stdin.isTTY) return Promise.resolve("");
  return new Promise((resolve) => {
    let data = "";
    let done = false;
    const onData = (c) => {
      data += c;
    };
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(t);
      process.stdin.removeListener("data", onData);
      process.stdin.removeListener("end", finish);
      process.stdin.removeListener("error", finish);
      try {
        process.stdin.pause();
      } catch {
        /* already closed */
      }
      resolve(data);
    };
    const t = setTimeout(finish, ms); // ref'd on purpose
    try {
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", onData);
      process.stdin.once("end", finish);
      process.stdin.once("error", finish);
    } catch {
      finish();
    }
  });
}

const input = await readStdinBounded(STDIN_TIMEOUT_MS);
const HUD = findSibling([HERE.named, HERE.real, configHud(), HERE.self], "omc-hud.mjs");

// Current reasoning effort level (low/medium/high/xhigh) from the statusline
// payload (effort.level) — shown next to the model. Empty if absent.
let effort = "";
try {
  effort = String(JSON.parse(input)?.effort?.level || "");
} catch {
  /* no/invalid stdin JSON */
}

// Run the canonical HUD in-process, capturing what it writes to stdout.
// Resolves on the first complete line (see the `main();` note in the header),
// or when the budget expires — whichever comes first.
//
// 🔴 The HUD DOES read stdin — dist/hud/stdin.js readStdin() async-iterates
//    process.stdin (it is not readFileSync(0)). We already drained the real fd,
//    so without replaying the payload the HUD sees empty input and prints its
//    "HUD installed / statusLine configured" info screen instead of a
//    statusline. Swapping process.stdin for a stream carrying the same bytes
//    restores identical behaviour to the spawnSync path, which fed the child
//    through its stdin.
// What the HUD writes to stdout is collected instead of printed; `onLine` runs
// once a full line is in.
function captureStdout(onLine) {
  const origWrite = process.stdout.write.bind(process.stdout);
  let captured = "";
  process.stdout.write = (chunk, enc, cb) => {
    captured += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    const done = typeof enc === "function" ? enc : cb;
    if (typeof done === "function") done();
    if (captured.includes("\n")) onLine();
    return true;
  };
  return {
    text: () => captured,
    restore: () => {
      process.stdout.write = origWrite;
    },
  };
}

async function renderInProcess(ms) {
  const origStdin = Object.getOwnPropertyDescriptor(process, "stdin");
  let settleFirstLine;
  const firstLine = new Promise((r) => {
    settleFirstLine = r;
  });

  const replay = Readable.from(input ? [input] : []);
  replay.isTTY = false; // must stay falsy or readStdin() bails out early
  try {
    Object.defineProperty(process, "stdin", { value: replay, configurable: true });
  } catch {
    /* leave the real stdin in place; the fallback path still works */
  }

  const out = captureStdout(settleFirstLine);
  let budgetTimer;
  const budget = new Promise((r) => {
    budgetTimer = setTimeout(r, ms); // ref'd on purpose
  });

  try {
    await Promise.race([
      (async () => {
        await import(pathToFileURL(HUD).href);
        await firstLine;
      })(),
      budget,
    ]);
  } finally {
    clearTimeout(budgetTimer);
    out.restore();
    // Restore the real stdin so the spawnSync fallback below behaves normally.
    if (origStdin) {
      try {
        Object.defineProperty(process, "stdin", origStdin);
      } catch {
        /* not restorable; we exit right after anyway */
      }
    }
  }
  return out.text();
}

// OMC 5.x wraps its line at the terminal width (index.js: stderr/stdout
// columns, then $COLUMNS). Wrapped tails land below the OMC# line, where this
// wrapper passes them through raw ("session:9m | ctx:12% | 🔧12"). The wrapper
// does its own compaction, so hide the width and let OMC emit one line.
// The width is read first: the wrapper wraps the compact line itself at the
// end, so Claude Code does not cut the tail off with "…".
const TERM_COLS =
  process.stderr.columns || process.stdout.columns || parseInt(process.env.COLUMNS ?? "0", 10) || 0;
delete process.env.COLUMNS; // also keeps the spawnSync fallback unwrapped
for (const s of [process.stdout, process.stderr]) {
  try {
    Object.defineProperty(s, "columns", { value: undefined, configurable: true });
  } catch {
    /* not overridable; OMC may wrap and the tail stays below */
  }
}

let raw = "";
if (!HUD) {
  // No regular file at any place looked in: nothing to run. Named where the installer puts it.
  emit(`[OMC HUD] omc-hud.mjs not found: ${join(HERE.named || HERE.real, "omc-hud.mjs")}\n`);
} else {
  try {
    raw = (await renderInProcess(RENDER_TIMEOUT_MS)).replace(/\r/g, "");
  } catch {
    raw = ""; // fall through to the child-process path
  }
}

if (HUD && !raw.trim()) {
  // In-process rendering produced nothing usable. Fall back to the original
  // out-of-process path: it costs an extra node, but a statusline that renders
  // beats one that does not — e.g. if a future OMC version stops being
  // import-safe. Bounded, unlike v1.
  const res = spawnSync(process.execPath, [HUD], {
    input,
    encoding: "utf8",
    timeout: SPAWN_TIMEOUT_MS,
    killSignal: "SIGKILL",
    maxBuffer: 4 * 1024 * 1024,
  });
  raw = (res.stdout || "").replace(/\r/g, "");
  if (!raw.trim()) {
    emit(((res.stderr || "").trim() || "[OMC HUD] no output") + "\n");
  }
}

const stripAnsi = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");

// Terminal columns of a string: ANSI is free, CJK and emoji take two columns,
// variation selectors and ZWJ take none.
const WRAP_MARGIN = 4;
// The widest row the wrapper writes, or 0 when the width is not known (or too narrow to wrap): no wrapping then.
const WRAP_MAX = TERM_COLS > WRAP_MARGIN + 20 ? TERM_COLS - WRAP_MARGIN : 0;
// BMP emoji drawn two columns wide (East Asian Width W), e.g. ⚡ in OMC's call counts.
const WIDE_BMP_EMOJI = [
  [0x231a, 0x231b], [0x23e9, 0x23ec], [0x23f0, 0x23f0], [0x23f3, 0x23f3],
  [0x25fd, 0x25fe], [0x2614, 0x2615], [0x2648, 0x2653], [0x267f, 0x267f],
  [0x2693, 0x2693], [0x26a1, 0x26a1], [0x26aa, 0x26ab], [0x26bd, 0x26be],
  [0x26c4, 0x26c5], [0x26ce, 0x26ce], [0x26d4, 0x26d4], [0x26ea, 0x26ea],
  [0x26f2, 0x26f3], [0x26f5, 0x26f5], [0x26fa, 0x26fa], [0x26fd, 0x26fd],
  [0x2705, 0x2705], [0x270a, 0x270b], [0x2728, 0x2728], [0x274c, 0x274c],
  [0x274e, 0x274e], [0x2753, 0x2755], [0x2757, 0x2757], [0x2795, 0x2797],
  [0x27b0, 0x27b0], [0x27bf, 0x27bf], [0x2b1b, 0x2b1c], [0x2b50, 0x2b50],
  [0x2b55, 0x2b55],
];
// Every two-column range: Hangul Jamo, the emoji above, CJK, Hangul syllables, CJK compatibility and
// forms, fullwidth forms, the emoji planes and the supplementary ideographs.
const WIDE_RANGES = [
  [0x1100, 0x115f], ...WIDE_BMP_EMOJI, [0x2e80, 0xa4cf], [0xac00, 0xd7a3], [0xf900, 0xfaff], [0xfe30, 0xfe4f],
  [0xff00, 0xff60], [0xffe0, 0xffe6], [0x1f300, 0x1faff], [0x20000, 0x10ffff],
];
const isWide = (c) => WIDE_RANGES.some(([lo, hi]) => c >= lo && c <= hi);
const visibleWidth = (s) => {
  let w = 0;
  for (const ch of stripAnsi(s)) {
    const c = ch.codePointAt(0);
    if (c === 0x200d || (c >= 0xfe00 && c <= 0xfe0f)) continue;
    w += isWide(c) ? 2 : 1;
  }
  return w;
};

// Color helpers — we strip OMC's ANSI to parse, then re-apply our own so the
// statusline is highlighted. Threshold scale (usage/context %): green<70,
// yellow<85, pink>=85 (pink replaces red on request). Pipes and path are
// dimmed; model name cyan, effort yellow.
const A = (c, s) => `\x1b[${c}m${s}\x1b[0m`;
const SEP = "\x1b[2m|\x1b[0m";
const PINK = "38;5;213";
const pc = (n) => (n >= 85 ? PINK : n >= 70 ? "33" : "32");
const colorRate = (seg) => {
  const m = seg.match(/^(\w+):(\d+)%\/(.+)$/);
  return m ? `${m[1]}:${A(pc(+m[2]), m[2] + "%")}\x1b[2m/\x1b[0m${A("36", m[3])}` : seg;
};
const colorCtx = (seg) => {
  const m = seg.match(/^ctx:(\d+)%$/);
  return m ? `ctx:${A(pc(+m[1]), m[1] + "%")}` : seg;
};
const colorModel = (seg) => {
  const m = seg.match(/^(.+?)\/(\w+)$/);
  return m ? `${A("36", m[1])}\x1b[2m/\x1b[0m${A("33", m[2])}` : A("36", seg);
};
const colorSe = (seg) => {
  const m = seg.match(/^se:(.+)$/);
  return m ? `se:${A("33", m[1])}` : seg;
};
// Per-model usage badge ("fable:0%") rides along in the rate group and has no
// dedicated field. Shorten the model name to two letters so it matches the
// model token's own convention (Opus 4.8 -> Op4.8): fable:0% -> Fa:0%.
// OMC appends a stale marker and/or a reset time to scoped weekly buckets
// (renderRateLimits in dist/hud/elements/limits.js), so the pattern must not
// anchor at "%": keep that tail intact -> fable:0%(3d3h) -> Fa:0%(3d3h).
const shortModelPct = (seg) => {
  const m = seg.match(/^([A-Za-z][A-Za-z0-9.-]*):(\d+%\*?(?:\([^)]*\))?)$/);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1, 2).toLowerCase()}:${m[2]}` : seg;
};

// ultracode: the statusline JSON does not say whether it is on, so the transcript does (Claude Code 2.1.358,
// measured). Two things are kept apart:
//   - told: what the conversation last told the model, its newest ultra_effort_enter / ultra_effort_exit
//     attachment. Each message brings the one that is missing, and none when the model knows already, so when a
//     message has been answered, ultracode is on exactly when told says so.
//   - on: whether it is on now, as far as the lines read so far say. /effort turns it on and off ("Ultracode on
//     (this session only): ...", "Ultracode off. ..."; its panel, when the effort changes too, ends what it says
//     about that with " · Ultracode on" or " · Ultracode off"), and /model to a model without ultracode off ("Set
//     model to ... · Ultracode off for this model"; changing back leaves no such words). These are user records
//     Claude Code wrote itself (rowSource "local"; the same words typed by the user have none).
// A session opened again starts with ultracode off, and only its next message may say so:
//   - a cost-state record, written when a session is left, turns it off (one that was killed has none);
//   - "Ultracode on" counts up to the next message: with no ultra_effort_enter by then it was said before;
//   - the statusline JSON has no prompt_id until the first input, so without one nothing is shown.
// /compact tells the model again what it was told, on or not. /rewind leaves the messages it takes back in the
// file: the next record's parentUuid then names one further up, and what was told after that one does not count.
//
// A transcript can pass 100 MB. It is read from the start, once: where that ended and the state there are kept in
// $TMPDIR/omc-hud-ultracode-<uid>/ under payload-size.mjs's rules (a folder only this account writes to), and
// the next render reads only what was added. One render reads for ULTRA_BUDGET_MS; the next goes on from there,
// and until the end is reached the answer is "not known", shown as off.
const ULTRA_CHUNK = 4 * 1024 * 1024; // a longer line is no mark: it is not collected, only looked at for a prompt
const ULTRA_BUDGET_MS = 300;
const ULTRA_CACHE_VERSION = 5; // bump when the state, ultraKind or ULTRA_STEPS changes
const ULTRA_MARKS = 50; // how many of them are kept; /rewind past all of these counts as told nothing
const ULTRA_STDOUT = new RegExp("^<local-command-stdout>(?:Ultracode (on|off)\\b" +
  "|Set model to [^\\n]* \u00b7 Ultracode off for this model\\b|[^\\n]* \u00b7 Ultracode (on|off)</local-command-stdout>$)");
const PROMPT_NEEDLE = Buffer.from('"promptSource":"');
const NL = 0x0a;
const UID = typeof process.getuid === "function" ? process.getuid() : null; // null on Windows

// The state: end (where to read on), long (end is inside a line longer than a chunk), on, prompted (a message was
// sent since on last changed), compacted (nothing sent since the conversation was compacted), linked (the
// records' parents are in the file), marks (the newest ultra_effort_* records, [offset, true for enter]) and at (where
// the newest line starts that is a command's output or a cost-state record, and turned on or off).
const ultraStart = () => ({ end: 0, long: false, on: false, prompted: false, compacted: false, linked: true, marks: [], at: 0 });
const told = (s) => s.marks.at(-1)?.[1] ?? false;

// What a line that can change the state holds, as JSON writes it, and when it can. The line is then parsed:
// quoted text can hold these too.
const always = () => true;
const known = (s) => s.on || s.compacted || s.marks.length > 0;
const ULTRA_NEEDLES = [
  [Buffer.from('"ultra_effort_e'), always],
  [Buffer.from('"content":"<'), always], // <local-command-stdout>, <command-name>, <bash-input> and the like
  [Buffer.from('"type":"cost-state"'), (s) => s.on],
  [Buffer.from('"subtype":"compact_boundary"'), known],
  [PROMPT_NEEDLE, known],
  [Buffer.from('"type":"assistant"'), (s) => s.prompted && s.on !== told(s)],
];

const turned = (on) => (s, at) => Object.assign(s, { on, at, prompted: false });
const marked = (enter) => (s, at) => {
  s.marks = [...s.marks, [at, enter]].slice(-ULTRA_MARKS);
  if (!s.compacted) s.on = enter;
};
// What each kind of record (ultraKind) does to the state.
const ULTRA_STEPS = {
  enter: marked(true),
  exit: marked(false),
  on: turned(true),
  off: turned(false),
  pause: turned(false),
  leave: turned(false),
  compact: (s) => { s.compacted = true; },
  prompt: (s) => Object.assign(s, { on: s.on && told(s), prompted: true, compacted: false }),
  reply: (s) => { if (s.prompted) s.on = told(s); },
};

// The record a line holds, null when it is broken or a subagent's.
function mainRecord(line) {
  try {
    const e = JSON.parse(line);
    return e && !e.isSidechain ? e : null;
  } catch {
    return null;
  }
}

function userKind(e) {
  const text = typeof e.message?.content === "string" ? e.message.content : "";
  if (e.rowSource === "local") {
    if (text.startsWith("<bash-input>")) return "prompt"; // "! ls": the model answers it
    const m = text.match(ULTRA_STDOUT);
    return m && (m[1] ?? m[2] ?? "pause");
  }
  // A skill or custom command the user typed has no promptSource; one the model started is isMeta.
  return typeof e.promptSource === "string" || (!e.isMeta && text.includes("<command-name>")) ? "prompt" : null;
}

const ULTRA_TOLD = new Map([["ultra_effort_enter", "enter"], ["ultra_effort_exit", "exit"]]);
function ultraKind(e) {
  switch (e.type) {
    case "user": return userKind(e);
    case "attachment": return ULTRA_TOLD.get(e.attachment?.type) ?? null;
    case "assistant": return e.message?.model === "<synthetic>" ? null : "reply"; // an error Claude Code wrote itself
    case "cost-state": return "leave";
    case "system": return e.subtype === "compact_boundary" ? "compact" : null;
    default: return null;
  }
}

// The bytes [from, to) of the transcript, read into buf (a new one when none is given).
function readRange(fd, from, to, buf = Buffer.allocUnsafe(to - from)) {
  const part = buf.subarray(0, to - from);
  for (let n = 0; n < part.length; ) {
    const got = readSync(fd, part, n, part.length - n, from + n);
    if (got === 0) throw new Error("the transcript shrank while it was read");
    n += got;
  }
  return part;
}

// Where the record with this uuid is, looked for from the line at `start` up, first in buf (which holds the file from
// `base` on): null when it is nowhere, 0 (it may be anywhere further up) once `until` has passed, but not before the
// nearest ULTRA_CHUNK has been looked through. The parent of a new message is nearly always right before it.
function findUuid(fd, uuid, buf, start, base, until) {
  const needle = Buffer.from(`"uuid":"${uuid}"`);
  const near = buf.lastIndexOf(needle, start);
  if (near !== -1) return base + near;
  const high = base + Math.min(start, 64); // a uuid may lie across two reads
  const part = Buffer.allocUnsafe(Math.min(high, 65536));
  for (let to = high; to > 0; ) {
    const from = Math.max(0, to - part.length);
    const k = readRange(fd, from, to, part).lastIndexOf(needle);
    if (k !== -1) return from + k;
    if (from > 0 && high - from >= ULTRA_CHUNK && Date.now() > until) return 0;
    to = from && from + 64;
  }
  return null;
}

// Takes away the marks of messages /rewind took back: those after the record that e, the line at `start` in buf,
// follows. A compacted conversation starts anew (no parentUuid) and names what it follows in logicalParentUuid. In a
// file that does not hold that record, every mark counts from then on.
function dropMarks(fd, e, buf, start, s, until) {
  const uuid = e.logicalParentUuid ?? e.parentUuid;
  if (uuid === undefined) return;
  const parent = uuid === null ? -1 : findUuid(fd, uuid, buf, start, s.end, until);
  if (parent === null) s.linked = false;
  else s.marks = s.marks.filter(([mark]) => mark <= parent);
}

// Where in buf, from `at` on, the next line that can change the state holds a needle; -1 without one. `next` keeps
// where each needle was found, so that a rare one is looked for only once.
function nextNeedle(buf, at, s, next) {
  let k = -1;
  for (const [needle, wanted] of ULTRA_NEEDLES) {
    if (!wanted(s)) continue;
    let found = next.get(needle);
    if (found === undefined || (found !== -1 && found < at)) next.set(needle, (found = buf.indexOf(needle, at)));
    if (found !== -1 && (k === -1 || found < k)) k = found;
  }
  return k;
}

// Applies the complete lines in buf, from `at` on, to the state; buf starts at s.end.
function ultraLines(fd, buf, at, s, until) {
  const next = new Map();
  for (let k; (k = nextNeedle(buf, at, s, next)) !== -1; ) {
    const start = buf.lastIndexOf(NL, k) + 1;
    at = buf.indexOf(NL, k) + 1;
    const e = mainRecord(buf.toString("utf8", start, at));
    if (!e) continue;
    if (s.linked && s.marks.length) dropMarks(fd, e, buf, start, s, until);
    const kind = ultraKind(e);
    if (kind) ULTRA_STEPS[kind](s, s.end + start);
  }
}

// Applies what was read, buf from s.end on, to the state. How much of it is done with: the complete lines, or
// nearly all of a full buffer in which no line ends.
function ultraRead(fd, buf, s, until) {
  const whole = buf.lastIndexOf(NL) + 1;
  const full = whole === 0 && buf.length === ULTRA_CHUNK;
  let first = 0; // where the first line starts that is not the rest of a long one
  if (s.long || full) {
    first = buf.indexOf(NL) + 1;
    if (buf.subarray(0, first || buf.length).includes(PROMPT_NEEDLE)) ULTRA_STEPS.prompt(s);
    s.long = first === 0;
  }
  if (whole > first) ultraLines(fd, buf.subarray(0, whole), first, s, until);
  return full ? buf.length - PROMPT_NEEDLE.length : whole;
}

// Reads [s.end, size) into the state. Whether it got to the end before `until`. One buffer serves every read: with a
// new one each time, node did not always exit after a line of 100 MB.
function ultraScan(fd, size, s, until) {
  const buf = Buffer.allocUnsafe(Math.min(ULTRA_CHUNK, size - s.end));
  for (let held = 0; s.end + held < size; ) { // held: the bytes of an unfinished line at the start of buf
    const got = readSync(fd, buf, held, buf.length - held, s.end + held);
    if (got === 0) throw new Error("the transcript shrank while it was read");
    const have = held + got;
    const done = ultraRead(fd, buf.subarray(0, have), s, until);
    buf.copyWithin(0, done, have);
    held = have - done;
    s.end += done;
    if (Date.now() > until) return s.end + held >= size;
  }
  return true;
}

// Whether dir is a real folder that this account owns and no other can write to (payload-size.mjs ownedDir).
function ownedDir(dir) {
  try {
    const st = lstatSync(dir);
    return st.isDirectory() && (UID === null || (st.uid === UID && (st.mode & 0o022) === 0));
  } catch {
    return false;
  }
}

// The cache only saves time: a folder this account does not control, or a failed write, leaves none.
function saveState(dir, file, state) {
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!ownedDir(dir)) return;
    writeFileSync(tmp, JSON.stringify(state), { flag: "wx", mode: 0o600 });
    renameSync(tmp, file);
  } catch {
    try {
      unlinkSync(tmp); // renameSync fails on Windows while another process has the file open
    } catch {
      /* not written; scanned again next time */
    }
  }
}

// The bytes right before where c ended and at the lines its answer comes from, hashed: they differ once the file was
// written over.
function ultraSeal(fd, c) {
  const hash = createHash("sha1").update(readRange(fd, Math.max(0, c.end - 256), c.end));
  for (const line of [c.at, c.marks.at(-1)?.[0] ?? 0]) hash.update(readRange(fd, line, Math.min(line + 512, c.end)));
  return hash.digest("hex");
}

// Whether c is what an earlier render kept for this very file, which has only grown since.
function resumes(c, id, fd, size) {
  return Boolean(c) && Object.keys(id).every((k) => c[k] === id[k])
    && Object.entries(ultraStart()).every(([k, v]) => typeof c[k] === typeof v) && Array.isArray(c.marks)
    && [c.end, c.at, ...c.marks.map((m) => m?.[0])].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= c.end)
    && c.end <= size && c.seal === ultraSeal(fd, c);
}

function ultracodeOn(transcript) {
  const fd = openSync(transcript, "r");
  try {
    const st = fstatSync(fd, { bigint: true });
    const size = Number(st.size);
    const id = { v: ULTRA_CACHE_VERSION, path: transcript, ino: String(st.ino) }; // ino: see payload-size.mjs
    const dir = join(tmpdir(), UID === null ? "omc-hud-ultracode" : `omc-hud-ultracode-${UID}`);
    const file = join(dir, createHash("sha1").update(transcript).digest("hex").slice(0, 16) + ".json");
    const kept = ownedDir(dir) ? readJson(file) : null;
    const s = resumes(kept, id, fd, size) ? kept : ultraStart();
    const from = s.end;
    const done = ultraScan(fd, size, s, Date.now() + ULTRA_BUDGET_MS);
    if (s.end !== from) saveState(dir, file, { ...s, ...id, seal: ultraSeal(fd, s) });
    return done && s.on;
  } finally {
    closeSync(fd);
  }
}

// "/U", the slash dim as in colorModel and U in Claude Code's ultracode color (its theme's effortUltra), ""
// when ultracode is off or not known.
function ultraBadge() {
  try {
    const s = JSON.parse(input);
    if (!s?.prompt_id || !isFile(s.transcript_path) || !ultracodeOn(s.transcript_path)) return "";
    const light = /^light/.test(readJson(join(configDir(), "settings.json"))?.theme);
    return A("2", "/") + A(light ? "38;5;93" : "38;5;141", "U");
  } catch {
    return "";
  }
}

// OMC's update messages are not shown: the notice on its main line ("[Claude#2.1.300] -> 2.1.302 claude
// update", render.js claudeLabel) and the hint lines below ("[!] omc 5.7.5 - paste: ! claude plugin ...",
// "[!] claude 2.1.302 - paste: ! claude update"). \s: with safeMode off OMC writes no-break spaces.
const UPDATE_NOTICE = /^\[Claude(?:#[^\]]*)?\]\s*->\s*\S+\s+claude\s+update\b/;
const UPDATE_HINT = /^\[!\]\s(?:omc|claude)\s\S+\s-\spaste:\s/;
// OMC's raw output without them, everything else as it is: for output this wrapper cannot lay out.
const withoutUpdates = (text) => text
  .split("\n")
  .filter((l) => !UPDATE_HINT.test(stripAnsi(l).trim()))
  .map((l) => l.split("|").filter((s) => !UPDATE_NOTICE.test(stripAnsi(s).trim())).join("|"))
  .join("\n");

// OMC 5.8 and older write a label as "Model: Opus 5.6", "repo:o/r", "branch:x (wt:y)"; newer ones (seen in 5.27.0,
// 5.29.1) as "model:[Opus 5.6]", "repo:[o/r]", "branch:[x] wt:[y]". Both are read, and shown the old way.
const unlabel = (s, label) => s.replace(new RegExp(`^${label}:\\s*`, "i"), "").replace(/^\[(.*)\]$/, "$1");
const plainGit = (s) => s
  .replace(/^branch:\[(.*)\] wt:\[(.*)\]$/, "branch:$1 (wt:$2)")
  .replace(/^(repo|branch):\[(.*)\]$/, "$1:$2");

// OMC's payload warning ("[!] payload est ~28 MB / 32 MB - consider /compact soon", "[!!] ... - compact may fail;
// consider new session") measures the transcript file, about 2.5 to 3 times the request. With PL's bytes the line
// is taken out and, from 70% of the 32 MiB limit on, the same warning is put in its place from PL (85%: [!!]).
const OMC_PAYLOAD_WARNING = /^\[!!?\] payload est ~/;
// A warning wider than max (0: the width is not known, one line) is split where " - " is, then a row still
// too wide at its spaces; a single word wider than max stays whole.
function fitRows(text, max) {
  if (!max || visibleWidth(text) <= max) return [text];
  const cut = text.indexOf(" - ");
  const parts = cut > 0 ? [text.slice(0, cut), text.slice(cut + 3)] : [text];
  const rows = [];
  for (const part of parts) {
    let row = "";
    for (const word of part.split(" ")) {
      if (row && visibleWidth(row) + 1 + visibleWidth(word) > max) {
        rows.push(row);
        row = word;
      } else {
        row = row ? `${row} ${word}` : word;
      }
    }
    if (row) rows.push(row);
  }
  return rows;
}

function payloadWarning(below, bytes, limit, max) {
  const at = below.findIndex((l) => OMC_PAYLOAD_WARNING.test(l.trim()));
  const kept = below.filter((l) => !OMC_PAYLOAD_WARNING.test(l.trim()));
  const pct = Math.floor((bytes / limit) * 100); // the same pct as PL's colour
  if (pct < 70) return kept;
  const mb = (bytes / (1024 * 1024)).toFixed(1);
  const [color, text] = pct >= 85
    ? [`1;${PINK}`, `[!!] payload ~${mb} MB / 32 MB - compact may fail; consider new session`]
    : ["1;33", `[!] payload ~${mb} MB / 32 MB - consider /compact soon`];
  const rows = fitRows(text, max).map((r) => A(color, r)); // every row in the warning's colour
  kept.splice(at === -1 ? kept.length : Math.min(at, kept.length), 0, ...rows);
  return kept;
}

try {
  const lines = raw.split("\n").map(stripAnsi).filter((l) => l.length);
  const mainIdx = lines.findIndex((l) => l.includes("OMC#"));
  if (mainIdx === -1) throw new Error("no OMC line");

  const main = lines[mainIdx];
  const pathLine = lines.slice(0, mainIdx).join(" ").trim(); // cwd (+git) group above
  // Detail lines (agent tree, warnings) are kept as-is, except OMC's update hints.
  const below = lines.slice(mainIdx + 1).filter((l) => !UPDATE_HINT.test(l.trim()));
  let plBytes = NaN; // PL's estimate; when known it also decides the payload warning line (payloadWarning)
  let plLimit = NaN;

  // Collapse " | " -> "|", then split into segments.
  const rawSegs = main
    .replace(/\s*\|\s*/g, "|")
    .split("|")
    .map((s) => s.trim())
    .filter(Boolean);

  // The 5h/wk/sn rate windows live in one space-separated segment; expand them.
  // The per-model usage badge ("fable:0%") arrives inside that same segment, so
  // remember which pieces came from there. Only those get abbreviated later —
  // unrelated badges that also land in `extra` must be left alone.
  const segs = [];
  const rateGroup = new Set();
  for (const s of rawSegs) {
    // Kept out of segs too, so a claude-update-last block (which looks for the notice there) finds nothing
    // to move. claude-update-last.mjs knows this wrapper by the next line.
    if (UPDATE_NOTICE.test(s)) continue;
    if (/\b(5h|wk|sn):/.test(s) && /\s/.test(s)) {
      for (const p of s.split(/\s+/)) {
        if (!p) continue;
        segs.push(p);
        if (!/^(5h|wk|sn):/.test(p)) rateGroup.add(p);
      }
    } else {
      segs.push(s);
    }
  }

  // Without effort.level on stdin, take the level from OMC's effort badge.
  if (!effort) {
    const badge = segs.find((s) => /^effort:\S/.test(s));
    if (badge) effort = badge.slice("effort:".length).trim();
  }

  const f = { label: "", model: "", r5: "", rwk: "", rsn: "", think: "", ctx: "", se: "", counts: "" };
  let ctxShown = ""; // the ctx segment shown after se; f.ctx stays empty (see the ctx line below)
  const extra = [];
  const modelRates = []; // per-model usage badges, shown right after the rate windows
  const slash = (s) => s.replace(/%\(([^)]+)\)/, "%/$1"); // 6%(3h56m) -> 6%/3h56m

  for (const s of segs) {
    if (/^\[?OMC#/.test(s)) {
      const m = s.match(/OMC#([0-9][0-9.]*)/);
      f.label = m ? `OMC#${m[1]}` : s; // drop brackets + trailing "L"
    } else if (/^model:/i.test(s) || /^(Opus|Sonnet|Haiku)\b/.test(s)) {
      const body = unlabel(s, "model");
      const m = body.match(/^([A-Za-z]+)\s*([0-9][0-9.]*)/);
      // Opus 4.8 -> Op4.8/high; an unknown id (Model: claude-x-5) keeps its name.
      const name = m ? `${m[1].slice(0, 2)}${m[2]}` : body;
      f.model = `${name}${effort ? "/" + effort : ""}`;
    } else if (/^5h:/.test(s)) {
      f.r5 = slash(s);
    } else if (/^wk:/.test(s)) {
      f.rwk = slash(s);
    } else if (/^sn:/.test(s)) {
      f.rsn = slash(s);
    } else if (/^think/i.test(s)) {
      f.think = "think";
    } else if (/^effort:/.test(s)) {
      // OMC 5.x effort badge; the level already rides on the model (Op5.5/high).
    } else if (/^ctx:/.test(s)) {
      // "ctx:82% COMPRESS?" -> "ctx:82%": the color already says how full it is.
      const m = s.match(/^ctx:(\d+)%/);
      ctxShown = m ? `ctx:${m[1]}%` : s;
    } else if (/^session:/.test(s)) {
      const m = s.match(/session:(\d+)m/);
      f.se = m ? `se:${(parseInt(m[1], 10) / 60).toFixed(1)}h` : s.replace(/^session:/, "se:");
    } else if (/🔧|🤖|⚡/.test(s) || /^[TAS]:\d/.test(s)) {
      f.counts = s;
    } else {
      if (rateGroup.has(s)) modelRates.push(slash(shortModelPct(s))); // fable:0%(1h31m) -> Fa:0%/1h31m
      else extra.push(s); // dynamic badges: todos, ralph, autopilot, bg, skill, etc.
    }
  }

  const colored = [];
  if (f.model) colored.push(colorModel(f.model) + ultraBadge());
  if (f.r5) colored.push(colorRate(f.r5));
  if (f.rwk) colored.push(colorRate(f.rwk));
  if (f.rsn) colored.push(colorRate(f.rsn));
  for (const r of modelRates) colored.push(colorRate(r));
  if (f.think) colored.push(A("36", f.think));
  // Keep the next line: f.ctx is always empty now (ctx is shown after se), but
  // `payload-mon on` inserts its block right after this exact line, ahead of PL.
  if (f.ctx) colored.push(colorCtx(f.ctx));
  // PL: payload size always shown before se, as "PL:0.3M" (MB, one decimal),
  // colored by its share of the 32MB limit. Replaces the payload-mon segment,
  // which only appears from 8MB on. Reuses payload-mon's module copy and cache;
  // without it (payload-mon off) or without a transcript, PL is left out.
  try {
    const transcript = JSON.parse(input)?.transcript_path;
    const copy = transcript ? findSibling([HERE.real, HERE.named, configHud(), HERE.self], "payload-mon", "payload-size.mjs") : "";
    if (copy) {
      const { estimatePayloadBytes, REQUEST_LIMIT_BYTES } = await import(pathToFileURL(copy).href);
      const bytes = estimatePayloadBytes(transcript);
      if (Number.isFinite(bytes)) {
        for (let i = colored.length - 1; i >= 0; i--) if (/^payload:/.test(stripAnsi(colored[i]))) colored.splice(i, 1);
        const pct = Math.floor((bytes / REQUEST_LIMIT_BYTES) * 100);
        colored.push(`PL:${A(pc(pct), (bytes / (1024 * 1024)).toFixed(1) + "M")}`);
        plBytes = bytes;
        plLimit = REQUEST_LIMIT_BYTES;
      }
    }
  } catch {
    /* no stdin JSON, unreadable transcript or module missing */
  }
  if (f.se) colored.push(colorSe(f.se));
  if (ctxShown) colored.push(colorCtx(ctxShown));
  // OMC prints "🔧14 🤖1 ⚡3" ("T:14 A:1 S:3" in ASCII) and leaves out a zero count.
  // Show agents, tools, skills, one segment each; anything else keeps its place after them.
  if (f.counts) {
    const rank = (p) => (/^(?:🤖|A:)/u.test(p) ? 0 : /^(?:🔧|T:)/u.test(p) ? 1 : /^(?:⚡|S:)/u.test(p) ? 2 : 3);
    colored.push(...f.counts.trim().split(/\s+/).sort((a, b) => rank(a) - rank(b)));
  }
  for (const e of extra) colored.push(A("2", e));
  // OMC's cwd group is "cwd | branch:x | ...": keep the cwd parts here with "|",
  // and move the branch (without its "branch:" label) right before OMC#.
  let branch = "";
  const pathParts = pathLine
    .split(/\s*\|\s*/)
    .map((p) => plainGit(p.trim()))
    .filter((p) => {
      const m = p.match(/^branch:\s*(.+)$/);
      if (m) branch = m[1];
      return p && !m;
    });
  for (const p of pathParts) colored.push(A("36", p));
  const acct = loginAccount();
  if (acct) colored.push(A("92", acct));
  if (branch) colored.push(A("36", branch));
  // The OMC#X.Y.Z label is parsed (it marks OMC's main line) but not shown.

  let result = colored.join(SEP);
  // Wrap at segment boundaries instead of letting Claude Code truncate the tail.
  // WRAP_MARGIN leaves room for the indent Claude Code puts before the line.
  if (WRAP_MAX) {
    const max = WRAP_MAX;
    const rows = [];
    let row = "";
    for (const seg of colored) {
      if (row && visibleWidth(row) + 1 + visibleWidth(seg) > max) {
        rows.push(row);
        row = seg;
      } else {
        row = row ? row + SEP + seg : seg;
      }
    }
    if (row) rows.push(row);
    result = rows.join("\n");
  }
  const shownBelow = Number.isFinite(plBytes) && plLimit > 0 ? payloadWarning(below, plBytes, plLimit, WRAP_MAX) : below;
  if (shownBelow.length) result += "\n" + shownBelow.join("\n");
  emit(result + "\n");
} catch {
  const text = withoutUpdates(raw);
  emit(text.endsWith("\n") ? text : text + "\n"); // safe passthrough
}
