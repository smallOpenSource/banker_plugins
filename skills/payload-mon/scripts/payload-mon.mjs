#!/usr/bin/env node
/**
 * payload-mon: turns the statusline payload segment on or off.
 *
 *   node payload-mon.mjs on       add the payload-mon block to the OMC HUD wrapper
 *   node payload-mon.mjs off      take it out again, with the module copy and the cache
 *   node payload-mon.mjs status   say whether it is on, with this session's estimate
 *
 * The wrapper (<config>/hud/omc-hud-custom.mjs, where <config> is
 * $CLAUDE_CONFIG_DIR or ~/.claude; $PAYLOAD_MON_HUD_FILE overrides the path)
 * gets one marker-delimited block right after the line that adds ctx, which
 * works out the segment and places it there. Blocks other tools add to the same
 * wrapper with their own markers are left alone.
 *
 * Two wrapper layouts take the block. The older one reads stdin into `let input`
 * and runs the OMC HUD through spawnSync; the current omc_hud one reads it into
 * `const input`, runs the HUD in-process and keeps spawnSync for a fallback
 * branch. A block anchored on spawnSync would land in that branch, so the ctx
 * line is the only anchor. Earlier versions that also put a block before
 * spawnSync are converted on the next `on`. Wrapper v4 (setup-omc-hud 0.20.0)
 * shows the size in its own PL segment, so `on` and `status` point there.
 *
 * The block imports a copy of payload-size.mjs kept beside the wrapper
 * (<hud>/payload-mon/payload-size.mjs), not the module in this folder: a plugin
 * install lives under a versioned path that the next update retires, and an
 * import pointing there would go dark without a word. `on` writes the copy and
 * refreshes it when this version's module differs; `status` says when it does.
 * When the wrapper file itself is a symlink, the copy goes beside the file it
 * points at, where wrapper v4 looks first. A copy folder (payload-mon/) that is
 * itself a link is neither written nor emptied through: `on` refuses it, and
 * also refuses (taking its copy back) when the folder changes while it writes.
 *
 * The block takes the ctx line's line ending, so a CRLF wrapper stays CRLF, and
 * a block whose line endings an editor rewrote still counts as on. A wrapper
 * that starts with a BOM is taken as it is.
 *
 * `on` converges on the current block and is a no-op when it is in place. It
 * writes only into the OMC custom HUD (signature-gated); `off` removes only
 * payload-mon's own marker blocks. Both refuse markers that do not pair up, keep
 * the text from before each change in <wrapper>.payload-mon.bak, and write
 * nothing that fails `node --check`.
 * Exit status 1 means nothing was changed; 2 means an unexpected error stopped
 * the command partway, so check `status`.
 */
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CACHE_DIR, clearCache, estimatePayloadBytes, payloadSegment, REQUEST_LIMIT_BYTES, SHOW_FROM_BYTES } from "./payload-size.mjs";
import { removeFile, removeTree } from "./remove-tree.mjs";

const OPEN = "// >>> payload-mon >>>";
const CLOSE = "// <<< payload-mon <<<";
export const BLOCKS = /^[ \t]*\/\/ >>> payload-mon >>>[\s\S]*?\/\/ <<< payload-mon <<<[ \t]*\r?\n/gm;
// The closing line. No block reaches past the last one, so the pattern runs only on the text before it:
// otherwise every stray opening line scans to the end again (a 2MB file of them took 28s).
export const CLOSE_LINE = /\/\/ <<< payload-mon <<<[ \t]*\r?\n/g;
// The block goes right after the line that adds ctx.
const CTX_LINE = /^ {2}if \(f\.ctx\) colored\.push\(colorCtx\(f\.ctx\)\);\r?\n/m;
// The statusline JSON the block reads, in either layout.
const INPUT_DECL = /^(?:let|const) input\b/m;
// Wrapper v4 pushes its own PL segment: the size from 0MB on, in place of the block's segment.
const PL_SEGMENT = /colored\.push\(`PL:/;
const MB = 1024 * 1024;

// The same rules as setup-hud's installer (OMC's getClaudeConfigDir): trim, expand a leading "~",
// make it absolute, drop a trailing separator. A value no shell expanded ("~/x" in quotes) still finds
// the wrapper the installer put there.
function configDir() {
  const v = (process.env.CLAUDE_CONFIG_DIR || "").trim();
  if (!v) return join(homedir(), ".claude");
  if (v === "~") return homedir();
  if (v.startsWith("~/") || v.startsWith("~\\")) return join(homedir(), v.slice(2));
  return resolve(v);
}
const CONFIG_DIR = configDir().replace(/[\\/]+$/, "");

const DEFAULTS = {
  hudFile: process.env.PAYLOAD_MON_HUD_FILE || join(CONFIG_DIR, "hud", "omc-hud-custom.mjs"),
  moduleSource: fileURLToPath(new URL("./payload-size.mjs", import.meta.url)),
  cacheDir: CACHE_DIR,
  settingsFile: join(CONFIG_DIR, "settings.json"),
  projectsDir: join(CONFIG_DIR, "projects"),
  sessionId: process.env.CLAUDE_CODE_SESSION_ID,
};

// The file a wrapper that is itself a symlink (dotfiles) points at; any other path as it is. A wrapper
// reached through a linked folder keeps the path as configured.
function linkTarget(hudFile) {
  try {
    return lstatSync(hudFile).isSymbolicLink() ? realpathSync(hudFile) : hudFile;
  } catch {
    return hudFile;
  }
}
// Where the block's module lives: beside the wrapper, outside any versioned path. For a wrapper file
// that is a link, beside the file it points at: wrapper v4 resolves its own path through the link and
// looks there for its PL segment.
const moduleCopy = (hudFile) => join(dirname(linkTarget(hudFile)), "payload-mon", "payload-size.mjs");
// Where 0.20.1 put the copy for such a link; `off` clears it too.
const besideLink = (hudFile) => join(dirname(hudFile), "payload-mon", "payload-size.mjs");
const moduleUrl = (hudFile) => pathToFileURL(moduleCopy(hudFile)).href;

// The ctx line's line ending, which the block takes so that a CRLF wrapper stays CRLF.
const eolOf = (src) => (CTX_LINE.exec(src)?.[0].endsWith("\r\n") ? "\r\n" : "\n");

// Right after ctx, colored like the 5h/wk rates: % on the ctx scale, MB in cyan.
// Its names are block-scoped, so none can clash with the wrapper's own.
const placeBlock = (url, eol = "\n") =>
  [
    "  " + OPEN,
    "  // payload-mon: estimated API request payload against the 32MB request limit, shown",
    "  // like ctx from 8MB (25%) on. `payload-mon off` removes this block; a missing or",
    "  // broken module costs only this segment, never the statusline.",
    "  try {",
    "    const transcript = JSON.parse(input)?.transcript_path;",
    "    if (transcript) {",
    `      const { estimatePayloadBytes, payloadSegment } = await import(${JSON.stringify(url)});`,
    "      const segment = payloadSegment(estimatePayloadBytes(transcript));",
    "      if (segment) colored.push(colorRate(segment));",
    "    }",
    "  } catch {",
    "    /* no stdin JSON, unreadable transcript or module error */",
    "  }",
    "  " + CLOSE,
    "",
  ].join(eol);

const insertBlock = (base, url) => base.replace(CTX_LINE, (line) => line + placeBlock(url, eolOf(line)));

const count = (text, needle) => text.split(needle).length - 1;

// The text without its blocks, the pattern run only up to the last closing line (see CLOSE_LINE).
function withoutBlocks(src) {
  let end = -1;
  for (const m of src.matchAll(CLOSE_LINE)) end = m.index + m[0].length;
  return end < 0 ? src : src.slice(0, end).replace(BLOCKS, "") + src.slice(end);
}

// The wrapper's text, null when there is no such file. Any other read failure
// (permissions, say) is not "missing" and propagates.
const readText = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch (e) {
    if (e.code === "ENOENT" || e.code === "ENOTDIR") return null;
    throw e;
  }
};

const readBytes = (file) => {
  try {
    return readFileSync(file);
  } catch {
    return null;
  }
};

const refusal = (why, hudFile) => ({ ok: false, message: `${why}. 래퍼를 그대로 두었습니다: ${hudFile}` });

// The line ending ("\n" or "\r\n") of the block that sits, exactly as `on` writes it for this URL,
// once, right after the ctx line; "" when it does not. Either ending counts as in place, so a block
// whose line endings an editor rewrote is still on.
function blockEol(src, url) {
  if (count(src, OPEN) !== 1 || count(src, CLOSE) !== 1) return "";
  const ctx = CTX_LINE.exec(src);
  if (ctx === null) return "";
  return ["\n", "\r\n"].find((eol) => src.startsWith(placeBlock(url, eol), ctx.index + ctx[0].length)) ?? "";
}

// Why the block cannot go into this wrapper, or "" when it can. Markers that do
// not pair up would let the block pattern swallow the code between them.
function misfit(src) {
  if (count(src, OPEN) !== count(src, CLOSE)) return "payload-mon 표시(>>> / <<<)의 짝이 맞지 않습니다";
  const base = withoutBlocks(src);
  if (!base.includes("omc-hud.mjs") || !base.includes("const colorRate")) return "OMC 커스텀 HUD 래퍼가 아닙니다";
  if (!INPUT_DECL.test(base)) return "삽입 위치를 찾지 못했습니다(statusline 입력을 담는 input 변수가 없음)";
  if (!CTX_LINE.test(base)) return "삽입 위치를 찾지 못했습니다(ctx를 넣는 줄이 없음)";
  return "";
}

// "current", "stale" (differs from this version's module) or "missing".
function copyState(o) {
  const copy = readBytes(moduleCopy(o.hudFile));
  if (copy === null) return "missing";
  const source = readBytes(o.moduleSource);
  return source !== null && copy.equals(source) ? "current" : "stale";
}

// Whether the folder holding `file` is a link. The copy folder is this tool's, and a link there
// would take the copy, or its removal, to wherever it points.
function linkedFolder(file) {
  try {
    return lstatSync(dirname(file)).isSymbolicLink();
  } catch {
    return false;
  }
}

// Replaces file through a fresh temp file ("wx") and a rename: a link planted at
// either name is replaced rather than written through, and a write that fails
// leaves the old file as it was.
function writeFresh(file, data, mode) {
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  removeFile(tmp);
  try {
    writeFileSync(tmp, data, { flag: "wx", mode });
    const id = fileId(tmp);
    renameSync(tmp, file);
    return id;
  } catch (e) {
    removeFile(tmp);
    throw e;
  }
}

// A file's identity, exact: NTFS file IDs pass 2^53, where a Number loses the low bits.
const fileId = (p) => {
  const s = lstatSync(p, { bigint: true });
  return `${s.dev}:${s.ino}`;
};
// The copy folder's identity, to tell afterwards whether it is still the folder that was written into.
const folderStamp = (dir) => {
  const s = lstatSync(dir, { bigint: true });
  return `${s.dev}:${s.ino}:${s.isSymbolicLink()}`;
};
// After the write: the copy folder must still be the one stamped before, holding these bytes. Another program
// may have swapped it (for a link, say), so the copy went wherever it led, or put it back after the write, so
// the copy is not in it. Then the write is refused, and the copy is taken back from where the folder now leads
// when the file there is the one written (`written`, from writeFresh) and still ours byte for byte: a copy that
// was there before, or one another program wrote over, stays.
// Node has no openat, so a copy that went elsewhere through a swap that was put back stays where it went, and
// a swap after this check goes unseen.
function checkFolder(copy, stamp, data, written) {
  const dir = dirname(copy);
  if (folderStamp(dir) === stamp && readBytes(copy)?.equals(data)) return;
  try {
    const landed = join(realpathSync(dir), basename(copy));
    if (fileId(landed) === written && readFileSync(landed).equals(data)) removeFile(landed);
  } catch {
    /* nothing there to take back */
  }
  throw new Error(`사본 폴더가 쓰는 동안 바뀌었습니다: ${dir}`);
}

// Brings the copy up to this version's module; true when it had to write. The
// statusline imports it on every refresh, so no other account may change it
// (reading it is harmless). When the write fails, a folder made here is taken
// away again: mkdirSync names a folder only when it created it, and rmdir
// leaves one that something else has meanwhile put a file in.
function syncModule(o) {
  const copy = moduleCopy(o.hudFile);
  if (linkedFolder(copy)) throw new Error(`사본 폴더가 링크입니다: ${dirname(copy)}`);
  if (copyState(o) === "current") return false;
  // Read first: a module that cannot be read leaves no folder behind.
  const data = readFileSync(o.moduleSource);
  const made = mkdirSync(dirname(copy), { recursive: true, mode: 0o755 }) !== undefined;
  try {
    const stamp = folderStamp(dirname(copy));
    // From the same lstat: a folder that became a link since the check above is refused before the write.
    if (stamp.endsWith(":true")) throw new Error(`사본 폴더가 링크입니다: ${dirname(copy)}`);
    const written = writeFresh(copy, data, 0o644);
    checkFolder(copy, stamp, data, written);
  } catch (e) {
    if (made) {
      try {
        rmdirSync(dirname(copy));
      } catch {
        /* no longer empty, so not only ours */
      }
    }
    throw e;
  }
  return true;
}

// The first lines of node's complaint about `text` as an ES module, "" if it parses. A leading BOM
// is left out: node runs a wrapper that starts with one, but `node --check` rejects a BOM before a
// shebang (Node 20, 24).
function syntaxError(text) {
  const dir = mkdtempSync(join(tmpdir(), "payload-mon-"));
  try {
    const file = join(dir, "check.mjs");
    writeFileSync(file, text.replace(/^\uFEFF/, ""));
    const r = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
    return r.status === 0 ? "" : String(r.stderr || r.error).trim().split("\n").slice(0, 3).join(" | ");
  } finally {
    removeTree(dir);
  }
}

// Writes `after` over the wrapper if it parses, keeping `before` in the .bak.
// `prepare` runs once the text is known to parse and the wrapper to be writable,
// before the wrapper is touched, so a failure there leaves the wrapper as it was.
function commit(hudFile, before, after, done, prepare = () => {}) {
  const err = syntaxError(after);
  if (err) return { ok: false, message: `node --check 실패로 래퍼를 그대로 두었습니다: ${err}` };
  try {
    accessSync(hudFile, constants.W_OK);
  } catch (e) {
    return refusal(`래퍼에 쓸 권한이 없습니다(${e.code || e.message})`, hudFile);
  }
  try {
    prepare();
  } catch (e) {
    return refusal(`모듈 사본을 쓰지 못했습니다(${e.code || e.message})`, hudFile);
  }
  writeFresh(`${hudFile}.payload-mon.bak`, before);
  writeFileSync(hudFile, after);
  return { ok: true, message: done };
}

// Whether settings.json runs this wrapper as the statusline.
function statusLineUses(settingsFile, hudFile) {
  try {
    const command = JSON.parse(readFileSync(settingsFile, "utf8"))?.statusLine?.command;
    return typeof command === "string" && command.includes(basename(hudFile));
  } catch {
    return false;
  }
}

const notShownNote = (o) =>
  statusLineUses(o.settingsFile, o.hudFile)
    ? ""
    : `\n주의: statusLine 명령에 ${basename(o.hudFile)}가 보이지 않습니다. ` +
      "다른 래퍼(smart-compact 등)가 HUD를 감싸 호출하면 정상 표시되고, 아니면 화면에 나타나지 않습니다.";

// The last line of `on`: an agent that shortens the output keeps only the words quoted here, so they are all of `done`.
const lastAnswer = (done, note) => `\n마지막 답에 적을 것: "${done}"${note && ' 위의 "주의" 도 적습니다.'}`;

const showsPL = (src) => src !== null && PL_SEGMENT.test(src);

// Where this wrapper shows the size, and when.
const shownWhere = (src) => (showsPL(src) ? "PL 칸에 요청 크기가 늘 표시됩니다." : `${SHOW_FROM_BYTES / MB}MB 이상이면 ctx 옆에 payload가 표시됩니다.`);

// The segment as the screen has it for this size, told only while it shows: the block in place and a module
// copy to import. "" otherwise, so status never promises a segment. The limit is not in the PL segment: an
// answer read "0.1MB / 32MB" as the look of the segment and told the user "PL:0.1M/32M".
function onScreen(o, src, bytes) {
  if (src === null || blockEol(src, moduleUrl(o.hudFile)) === "" || copyState(o) === "missing") return "";
  if (showsPL(src)) return `화면 칸: PL:${(bytes / MB).toFixed(1)}M (늘 보임. 한도는 칸에 나오지 않음)`;
  return `화면 칸: ${payloadSegment(bytes) || `지금은 안 보임 (${SHOW_FROM_BYTES / MB}MB부터 ctx 옆에 ${payloadSegment(SHOW_FROM_BYTES)} 꼴로 보임)`}`;
}

export function turnOn(opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const src = readText(o.hudFile);
  if (src === null) return { ok: false, message: `HUD 래퍼가 없습니다: ${o.hudFile}` };
  // In place with the wrapper's own line ending; a block whose ending differs is written again.
  if (blockEol(src, moduleUrl(o.hudFile)) === eolOf(src)) {
    try {
      const refreshed = syncModule(o);
      return { ok: true, message: (refreshed ? "모듈 사본을 이 버전으로 맞췄습니다." : "이미 켜져 있습니다 (변경 없음).") + ` ${shownWhere(src)}` + notShownNote(o) };
    } catch (e) {
      return { ok: false, message: `모듈 사본을 쓰지 못했습니다(${e.code || e.message}): ${moduleCopy(o.hudFile)}` };
    }
  }
  const why = misfit(src);
  if (why) return refusal(why, o.hudFile);
  const done = `켰습니다. 다음 statusline 갱신부터 ${shownWhere(src)} Claude Code 를 다시 시작하지 않아도 됩니다.`;
  const note = notShownNote(o);
  const after = insertBlock(withoutBlocks(src), moduleUrl(o.hudFile));
  return commit(o.hudFile, src, after, done + note + lastAnswer(done, note), () => syncModule(o));
}

function removeBlocks(o, src) {
  if (src === null) return { ok: true, message: `HUD 래퍼가 없어 끌 것이 없습니다: ${o.hudFile}` };
  if (count(src, OPEN) !== count(src, CLOSE)) return refusal("payload-mon 표시(>>> / <<<)의 짝이 맞지 않습니다", o.hudFile);
  const out = withoutBlocks(src);
  if (out === src) return { ok: true, message: "이미 꺼져 있습니다 (래퍼 변경 없음)." };
  return commit(o.hudFile, src, out, "껐습니다. 다음 statusline 갱신부터 payload가 표시되지 않습니다.");
}

// What off leaves behind otherwise: the cache (when this account controls its
// folder), and the module copy with its folder (only when nothing else is in
// it), also the one 0.20.1 left beside a linked wrapper, but nothing through a copy folder that is a link.
// None failing undoes off.
// Returns the copy folders it left alone because they are links.
function removeLeftovers(o) {
  const all = [...new Set([moduleCopy(o.hudFile), besideLink(o.hudFile)])];
  const copies = all.filter((copy) => !linkedFolder(copy));
  for (const remove of [() => clearCache(o.cacheDir), ...copies.map((copy) => () => removeFile(copy))]) {
    try {
      remove();
    } catch {
      /* stale numbers or an unused copy; off stands */
    }
  }
  for (const copy of copies) {
    try {
      rmdirSync(dirname(copy));
    } catch {
      /* absent, or holds something that is not ours */
    }
  }
  return all.filter((copy) => !copies.includes(copy)).map((copy) => dirname(copy));
}

export function turnOff(opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const res = removeBlocks(o, readText(o.hudFile));
  if (!res.ok) return res;
  // A copy kept in a linked folder still feeds wrapper v4's PL segment, so off says so.
  const kept = removeLeftovers(o);
  return kept.length ? { ...res, message: `${res.message} ${KEPT_NOTE}: ${kept.join(", ")}` } : res;
}
const KEPT_NOTE = "사본 폴더가 링크라 모듈 사본은 지우지 않았습니다(래퍼 v4 의 PL 칸이 계속 보일 수 있음)";

// The estimate for the session that runs this, "" if unknown, and under it what the screen shows (onScreen):
//   현재 세션: 0.8MB / 32MB (2%)
//   화면 칸: PL:0.8M (...)              wrapper v4, on
//   화면 칸: 지금은 안 보임 (...)       older wrappers, on. None when off, or with no module copy
function sessionEstimate(o, src) {
  if (!o.sessionId || !existsSync(o.projectsDir)) return "";
  const file = `${o.sessionId}.jsonl`;
  const project = readdirSync(o.projectsDir).find((d) => existsSync(join(o.projectsDir, d, file)));
  if (!project) return "";
  try {
    const bytes = estimatePayloadBytes(join(o.projectsDir, project, file), o.cacheDir);
    const pct = Math.floor((bytes / REQUEST_LIMIT_BYTES) * 100);
    return [`현재 세션: ${(bytes / MB).toFixed(1)}MB / 32MB (${pct}%)`, onScreen(o, src, bytes)].filter(Boolean).join("\n");
  } catch {
    return "";
  }
}

const COPY_NOTE = {
  current: "",
  stale: ", 단 모듈 사본이 이 버전과 다름 (on 으로 갱신)",
  missing: ", 단 모듈 사본이 없어 표시되지 않음 (on 으로 복구)",
};

function stateOf(src, o) {
  if (src === null) return "HUD 래퍼 없음";
  if (count(src, OPEN) + count(src, CLOSE) === 0) return "꺼짐";
  // on and off both refuse this, so pointing at on would be a dead end.
  if (count(src, OPEN) !== count(src, CLOSE)) return "표시(>>> / <<<)의 짝이 맞지 않습니다 (on·off 모두 거부: HUD 재설치 또는 남은 표시 줄 정리)";
  if (blockEol(src, moduleUrl(o.hudFile)) === "") return "켜짐이 불완전하거나 오래됨 (on 으로 복구)";
  return "켜짐" + copyNote(o);
}

// What status adds about the module copy. In a copy folder that is a link, on refuses to write it, so
// pointing at on would be a dead end.
function copyNote(o) {
  const state = copyState(o);
  const copy = moduleCopy(o.hudFile);
  if (state !== "current" && linkedFolder(copy)) return `, 단 사본 폴더가 링크라 모듈 사본을 쓰지 않음 (링크를 일반 폴더로 바꾼 뒤 on): ${dirname(copy)}`;
  return COPY_NOTE[state];
}

// What status says about the wrapper. A wrapper it cannot read is reported, not
// thrown: status is where an exit 2 sends the user to look.
function describe(o) {
  try {
    return stateOf(readText(o.hudFile), o);
  } catch (e) {
    return `HUD 래퍼를 읽을 수 없음 (${e.code || e.message})`;
  }
}

export function status(opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const lines = [`payload-mon: ${describe(o)} (${o.hudFile})`];
  const note = notShownNote(o);
  if (note) lines.push(note.trim());
  // null when the wrapper is missing or unreadable; describe has already said which.
  const src = readBytes(o.hudFile)?.toString("utf8") ?? null;
  const estimate = sessionEstimate(o, src);
  if (estimate) lines.push(estimate);
  return { ok: true, message: lines.join("\n") };
}

const COMMANDS = new Map([
  ["on", turnOn],
  ["off", turnOff],
  ["status", status],
]);

function main(arg) {
  const run = COMMANDS.get(arg);
  if (!run) {
    process.stdout.write("사용법: payload-mon on | off | status\n");
    return 1;
  }
  try {
    const { ok, message } = run();
    process.stdout.write(message + "\n");
    return ok ? 0 : 1;
  } catch (e) {
    process.stdout.write(`예기치 못한 오류로 중단했습니다: ${e.message}\nstatus 로 상태를 확인하세요.\n`);
    return 2;
  }
}

// Run as a command, also when reached through a symlinked path: Node resolves
// symlinks for import.meta.url but not for process.argv[1].
const invokedDirectly = () => {
  // a path realpath cannot read is compared as given (resolve): answering false made the command exit 0 doing nothing.
  const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
  return Boolean(process.argv[1]) && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url));
};

if (invokedDirectly()) process.exitCode = main((process.argv[2] || "status").toLowerCase());
