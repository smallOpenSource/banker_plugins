#!/usr/bin/env node
/**
 * smart-compact for Claude Code: a statusline wrapper that sees the context use and a UserPromptSubmit hook that tells
 * the session when it passes a threshold. Both run claude-gate-run.mjs; codex-gate.mjs does this for Codex.
 *
 *   node claude-gate.mjs on [--threshold N]   arm: wrap the statusline and add the hook (N from 1 to 95; the one in use, else 50)
 *   node claude-gate.mjs off                  disarm: put the earlier statusline command back and take the hook out
 *   node claude-gate.mjs status               say whether it is armed and every part is in place and current
 *
 * Everything is in the config folder, $CLAUDE_CONFIG_DIR or ~/.claude:
 *   settings.json                       statusLine.command (its other fields stay) and one UserPromptSubmit group, last
 *   .smart-compact-prev.json            the bytes of settings.json from before the first `on`
 *   banker-smart-compact/gate.mjs       the copy of claude-gate-run.mjs that settings.json runs
 *   banker-smart-compact/config.json    { threshold, previous (the earlier statusLine or null), existed, hadHooks }
 *   banker-smart-compact/sessions/      what the statusline noted for the hook
 * `off` edits the settings as they are now, so what the user changed after `on` stays; the backup only gives the
 * earlier statusline when config.json is lost. A statusline that another tool put in place of ours is left alone.
 * Up to 0.35.0 there was no script: the model wrote the wrapper and the hook itself, under names of its choosing, with
 * the backup .smart-compact-prev.json and the signal file .smart-compact-signal. `on` and `off` know those by a path
 * that names smart-compact or by a script that names the signal file, and `on` takes them over.
 * Exit status: 0 done or already so, 1 refused (nothing changed), 2 an unexpected error, 3 no permission to write.
 */
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { denied, isObject, readJson, readRecord, sameValue, writeFresh, writeJson } from "./settings-json.mjs";
import { removeFile, removeTree } from "./remove-tree.mjs";

const SELF = fileURLToPath(import.meta.url);
const RUN_SOURCE = join(dirname(SELF), "claude-gate-run.mjs");
const HOOK_EVENT = "UserPromptSubmit";
const EVENTS = [HOOK_EVENT, "PreToolUse"]; // the skill's text up to 0.35.0 let the model use either
const SIGNAL = ".smart-compact-signal";
const OURS = /[\\/]banker-smart-compact[\\/]gate\.mjs"? (?:statusline|hook)\b/;
const OURS_ALONE = /^(?:\[ -f "[^"]+" \] \|\| exit 0; )?node "[^"]+[\\/]banker-smart-compact[\\/]gate\.mjs" (?:statusline|hook)$/;
const OLD_PATH = /[\\/]\.claude[\\/][^\s"']*smart-compact/i;

export function places(env = process.env) {
  const config = env.CLAUDE_CONFIG_DIR ? resolve(env.CLAUDE_CONFIG_DIR) : join(homedir(), ".claude");
  const dir = join(config, "banker-smart-compact");
  return {
    config, dir,
    settings: join(config, "settings.json"),
    backup: join(config, ".smart-compact-prev.json"),
    script: join(dir, "gate.mjs"),
    record: join(dir, "config.json"),
  };
}

const inRange = (n) => Number.isInteger(n) && n >= 1 && n <= 95;
const refuse = (why) => ({ code: 1, msg: `거부: ${why}. 아무것도 바꾸지 않음` });

// The command for one mode, or null for a path the shell would still read into. Windows runs it with Git Bash or
// PowerShell, and both take a double-quoted path with forward slashes. Elsewhere a missing copy ends it quietly: a
// settings.json shared between machines (dotfiles) would show an error at every prompt on one without the copy.
export function command(script, mode, win = process.platform === "win32") {
  if (win) {
    const path = script.replace(/\\/g, "/");
    return /["`$%\u201C-\u201E\r\n]/.test(path) ? null : `node "${path}" ${mode}`;
  }
  return /["`$\\\r\n]/.test(script) ? null : `[ -f "${script}" ] || exit 0; node "${script}" ${mode}`;
}

/* ---------- whose command it is ---------- */

// The files a command names, "~" and the two folder variables expanded, for the ones that exist.
function filesIn(text, p) {
  const words = [...text.matchAll(/"([^"]+)"|'([^']+)'|([^\s"']+)/g)].map((m) => m[1] || m[2] || m[3]);
  const full = words.map((w) => w.replace(/^~(?=[\\/])/, () => homedir())
    .replace(/\$(?:\{HOME\}|HOME\b)/, () => homedir()).replace(/\$(?:\{CLAUDE_CONFIG_DIR\}|CLAUDE_CONFIG_DIR\b)/, () => p.config));
  return full.filter((f) => isAbsolute(f) && isFile(f));
}

function isFile(file) {
  try {
    const st = statSync(file);
    return st.isFile() && st.size <= 1 << 20;
  } catch {
    return false;
  }
}

function namesSignal(file) {
  try {
    return readFileSync(file, "utf8").includes(SIGNAL);
  } catch {
    return false;
  }
}

// "ours", "around" (another command built around ours), "old" (made by hand up to 0.35.0) or "" for anyone else's.
export function ownerOf(entry, p) {
  const text = isObject(entry) && typeof entry.command === "string" ? entry.command : "";
  if (OURS.test(text)) return OURS_ALONE.test(text) ? "ours" : "around";
  // The config folder reads as "/.claude" here, whatever its name: the path above it may name smart-compact too.
  const short = text.split(p.config).join("/.claude").split(p.config.replace(/\\/g, "/")).join("/.claude").replace(/\$(?:\{CLAUDE_CONFIG_DIR\}|CLAUDE_CONFIG_DIR\b)/g, "/.claude");
  return OLD_PATH.test(short) || filesIn(text, p).some(namesSignal) ? "old" : "";
}

/* ---------- settings.json without smart-compact ---------- */

// The statusLine the backup holds: { line } (null when there was none), or null when the backup cannot tell. One of ours
// tells only when it is the very command in use: the model then put its code in the user's own statusline script.
function lineInBackup(p, current) {
  const { why, exists, raw, data } = readJson(p.backup);
  if (why || !exists) return null;
  const line = data.statusLine;
  if (typeof line?.command === "string") {
    const owner = ownerOf(line, p);
    return !owner || (owner === "old" && line.command === current?.command) ? { line } : null;
  }
  // Without that key, a backup that names a statusline in another way was written in a shape this does not know.
  return line === null || !/status.?line/i.test(raw.toString("utf8")) ? { line: null } : null;
}

// The earlier statusline: { line, unknown }. `line` keeps the fields of the present one (padding and so on).
function earlierLine(data, record, owner, p) {
  const known = owner === "ours" && record && record.previous !== undefined ? { line: record.previous } : lineInBackup(p, data.statusLine);
  if (!known) return { line: undefined, unknown: true };
  if (!known.line) return { line: undefined, unknown: false };
  const fields = owner === "old" ? { ...known.line, ...data.statusLine } : data.statusLine;
  return { line: { ...fields, command: known.line.command }, unknown: false };
}

// The groups with our handlers replaced by `entry` (the first one; the rest go), or taken out when it is null. A group
// left empty goes, and without a handler of ours `entry` becomes the last group.
function editGroups(groups, entry, p) {
  let placed = !entry;
  const swap = (h) => {
    if (!ownerOf(h, p)) return [h];
    if (placed) return [];
    placed = true;
    return [entry];
  };
  const next = groups.flatMap((g) => {
    if (!isObject(g) || !Array.isArray(g.hooks) || !g.hooks.some((h) => ownerOf(h, p))) return [g];
    const hooks = g.hooks.flatMap(swap);
    return hooks.length ? [{ ...g, hooks }] : [];
  });
  return placed ? next : [...next, { hooks: [entry] }];
}

// `data` with our hook set to `entry`, or without it. An event or a hooks object that only we had goes too.
function withHook(data, entry, p, hadHooks) {
  const hooks = { ...data.hooks };
  for (const event of EVENTS) {
    const was = hooks[event] || [];
    const next = editGroups(was, event === HOOK_EVENT ? entry : null, p);
    if (next.length) hooks[event] = next;
    else if (was.length) delete hooks[event];
  }
  const next = { ...data, hooks };
  if (!Object.keys(hooks).length && !hadHooks) delete next.hooks;
  return next;
}

const handlers = (data) => EVENTS.flatMap((event) => (data.hooks?.[event] || []).flatMap((g) => (Array.isArray(g?.hooks) ? g.hooks : [])));

// The settings as they would be without smart-compact, and what was found on the way.
export function strip(data, record, p) {
  const owner = ownerOf(data.statusLine, p);
  const hooks = handlers(data).map((h) => [ownerOf(h, p), h]).filter(([o]) => o);
  const armed = owner === "ours" || hooks.some(([o]) => o !== "old");
  const empty = isObject(data.hooks) && !Object.keys(data.hooks).length;
  const next = withHook(data, null, p, empty || (armed && record?.hadHooks === true));
  let unknown = false;
  if (owner) {
    const earlier = earlierLine(data, record, owner, p);
    unknown = earlier.unknown;
    if (earlier.line) next.statusLine = earlier.line;
    else delete next.statusLine;
  }
  const kept = owner === "old" && next.statusLine?.command === data.statusLine.command;
  const old = [owner === "old" && !kept ? data.statusLine : null, ...hooks.filter(([o]) => o === "old").map(([, h]) => h)].filter(Boolean);
  return { next, owner, hooks: hooks.length, armed, unknown, kept, old: old.map((e) => e.command) };
}

/* ---------- on and off ---------- */

function shapeWhy(p, data) {
  if (data.hooks !== undefined && !isObject(data.hooks)) return `${p.settings} 의 hooks 가 객체가 아님`;
  const bad = EVENTS.find((event) => data.hooks?.[event] !== undefined && !Array.isArray(data.hooks[event]));
  if (bad) return `${p.settings} 의 hooks.${bad} 가 배열이 아님`;
  if (ownerOf(data.statusLine, p) === "around") return `${p.settings} 의 statusLine 이 smart-compact 를 부르는 다른 명령임. 그 명령에서 smart-compact 를 직접 뺀 뒤 다시 실행`;
  return "";
}

// { doc, record } or { why }.
function load(p) {
  if (!existsSync(p.config)) return { why: `Claude Code 설정 폴더가 없음(${p.config})` };
  const doc = readJson(p.settings);
  const why = doc.why || shapeWhy(p, doc.data);
  return why ? { why } : { doc, record: readRecord(p.record) };
}

const isLink = (path) => Boolean(lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink());

function copyIsCurrent(p) {
  try {
    return readFileSync(p.script).equals(readFileSync(RUN_SOURCE));
  } catch {
    return false;
  }
}

const UNKNOWN = "원래 상태표시줄 명령을 찾지 못함(기록과 백업이 없거나 읽히지 않음)";
const OFF_BY_USER = "\n- 주의: settings.json 의 disableAllHooks 가 true 라 상태표시줄과 훅이 돌지 않음";
const notes = (data) => (data.disableAllHooks === true ? OFF_BY_USER : "");

function lineWhy(line) {
  const usable = line === undefined || line === null || (isObject(line) && typeof line.command === "string");
  return usable ? "" : "settings.json 의 statusLine 이 모르는 꼴이라 감쌀 수 없음";
}

// What `on` would write, or { bad }.
function planOn(p, threshold) {
  const show = command(p.script, "statusline");
  if (!show) return { bad: `설정 폴더 경로에 셸이 해석하는 글자가 있음(${p.config})` };
  const { doc, record, why } = load(p);
  const bad = why || lineWhy(doc.data.statusLine) || (isLink(p.dir) ? `${p.dir} 이 링크임` : "");
  if (bad) return { bad };
  const found = strip(doc.data, record, p);
  const previous = found.next.statusLine || null;
  const next = withHook(doc.data, { type: "command", command: command(p.script, "hook"), timeout: 5 }, p, true);
  next.statusLine = previous ? { ...previous, command: show } : { type: "command", command: show };
  const { existed, hadHooks } = found.armed && record ? record : { existed: doc.exists, hadHooks: found.next.hooks !== undefined };
  return { doc, found, next, record: { threshold, previous, existed, hadHooks } };
}

export function turnOn(p, threshold) {
  if (!inRange(threshold)) return refuse("임계값은 1~95 정수");
  const { bad, doc, found, next, record } = planOn(p, threshold);
  if (bad) return refuse(bad);
  mkdirSync(p.dir, { recursive: true, mode: 0o700 });
  // What settings.json will run is there before settings.json names it.
  if (!copyIsCurrent(p)) writeFresh(p.script, readFileSync(RUN_SOURCE), 0o600);
  writeFresh(p.record, `${JSON.stringify(record, null, 2)}\n`);
  const backup = found.armed || found.old.length ? null : p.backup;
  if (!sameValue(next, doc.data)) writeJson(p.settings, next, { bom: doc.bom, style: doc.style, raw: doc.raw, backup });
  const left = found.old.length ? removeOld(p, found) : [];
  return { code: 0, msg: onLines(p, record, found, left).join("\n") + notes(doc.data) };
}

function onLines(p, { threshold, previous }, { unknown, old }, left) {
  return [
    `켰습니다(임계 ${threshold}%, ${p.settings})`,
    `- 상태표시줄: ${previous ? "쓰던 명령을 감쌌습니다" : "쓰던 명령이 없어 임계를 넘을 때만 글이 나옵니다"}`,
    ...(unknown ? [`- 주의: ${UNKNOWN}. 쓰던 상태표시줄이 있었으면 다시 설정한 뒤 on 을 다시 실행하십시오`] : []),
    ...(old.length ? ["- 옛 판이 넣은 상태표시줄과 훅을 이 판의 것으로 바꿨습니다"] : []),
    ...leftLine(left),
  ];
}

const leftLine = (left) => (left.length ? [`- 이름에 smart-compact 가 든 것이 설정 폴더에 남아 있습니다: ${left.join(", ")}`] : []);

const inside = (dir, file) => {
  const r = relative(dir, file);
  return r !== "" && !r.startsWith("..") && !isAbsolute(r);
};

// Takes away what was made by hand up to 0.35.0: the scripts the removed commands ran, the signal files, and the folder
// `smart-compact` once empty. The scripts stay when the earlier statusline is unknown, since the wrapper may hold it, and
// so does one the earlier statusline runs. Returns the names left in the config folder.
function removeOld(p, { old, unknown, next }) {
  const needed = filesIn(next.statusLine?.command || "", p);
  const mine = (f) => inside(p.config, f) && !needed.includes(f) && (/smart-compact/i.test(relative(p.config, f)) || namesSignal(f));
  const scripts = unknown ? [] : old.flatMap((c) => filesIn(c, p)).filter(mine);
  const signals = readdirSync(p.config).filter((n) => n.startsWith(SIGNAL)).map((n) => join(p.config, n));
  for (const f of [...scripts, ...signals]) if (!statSync(f, { throwIfNoEntry: false })?.isDirectory()) removeFile(f);
  try {
    rmdirSync(join(p.config, "smart-compact"));
  } catch {
    /* absent, or it holds something else */
  }
  return readdirSync(p.config).filter((n) => /smart-compact/i.test(n) && ![basename(p.dir), basename(p.backup)].includes(n));
}

// The backup stays when it may be the only copy of a statusline: it could not be read, or nothing of ours was in
// settings.json to tell that its statusline is back in place. It also stays beside a statusline that reads as ours by
// its script: only the backup tells the next `on` or `off` that it is the user's own.
function backupStays(p, data, { unknown, armed, owner, next }) {
  if (unknown || ownerOf(next.statusLine, p)) return true;
  const line = armed || owner ? null : lineInBackup(p, data.statusLine)?.line;
  return Boolean(line) && line.command !== data.statusLine?.command;
}

function writeOff(p, doc, next, record) {
  if (record?.existed === false && !Object.keys(next).length) removeFile(p.settings); // `on` made the file
  else writeJson(p.settings, next, { bom: doc.bom, style: doc.style });
}

// Takes our folder away; "" or why it is still there. A statusline running at this moment may write into sessions/ after
// it was listed (ENOTEMPTY), so the folder is listed again. Once config.json is gone, no statusline writes any more.
function clearDir(dir, remove) {
  for (let i = 1; ; i += 1) {
    try {
      remove(dir, { maxRetries: 2 });
      return "";
    } catch (e) {
      if (e.code !== "ENOTEMPTY" || i === 5) return e.code || e.message;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, i * 50);
    }
  }
}

export function turnOff(p, remove = removeTree) {
  const { doc, record, why } = load(p);
  if (why) return refuse(why);
  const found = strip(doc.data, record, p);
  const had = Boolean(found.owner && !found.kept) || found.hooks > 0;
  const stays = backupStays(p, doc.data, found);
  if (had) writeOff(p, doc, found.next, record);
  // After settings.json: when that write fails, the next `off` still has the record and the backup.
  const there = (f) => Boolean(lstatSync(f, { throwIfNoEntry: false }));
  const [hadDir, hadBackup] = [there(p.dir), there(p.backup)];
  const held = clearDir(p.dir, remove);
  if (!stays) removeFile(p.backup);
  const left = removeOld(p, found);
  return { code: 0, msg: [offLine(p, had, (hadDir && !held) || (hadBackup && !stays)),
    ...lineNotes(doc.data, had, found),
    ...(held ? [`- 주의: 폴더를 다 지우지 못했습니다(${held}): ${p.dir}. 설정에는 smart-compact 가 없어 돌지 않습니다. off 를 다시 실행하면 지웁니다`] : []),
    ...(stays && hadBackup ? [`- 백업은 남겼습니다(원래 상태표시줄을 확인할 때 봄): ${p.backup}`] : []),
    ...leftLine(left)].join("\n") };
}

// What `off` did with the statusline when it did not simply put the earlier one back.
function lineNotes(data, had, { owner, unknown, kept }) {
  if (kept) return [`- 상태표시줄 명령이 백업의 것과 같아 그대로 두었습니다. 그 스크립트에 옛 판의 신호 코드가 남아 있습니다: ${data.statusLine.command}`];
  if (unknown) return [`- 주의: ${UNKNOWN}. statusLine 을 비웠으니 쓰던 것이 있었으면 다시 설정하십시오`];
  return had && !owner ? ["- 상태표시줄은 그 사이 다른 명령으로 바뀌어 있어 그대로 두었습니다"] : [];
}

function offLine(p, found, files) {
  if (found) return `껐습니다. 상태표시줄과 훅을 되돌렸습니다(${p.settings})`;
  if (files) return `켜져 있지 않았습니다(${p.settings} 에 smart-compact 가 없음). 남은 파일만 지웠습니다`;
  return `켜져 있지 않습니다(${p.settings} 의 statusLine 과 훅을 확인함)`;
}

/* ---------- status and the command line ---------- */

function problems(p, data, record) {
  const same = (entry, mode) => isObject(entry) && entry.command === command(p.script, mode);
  return [
    same(data.statusLine, "statusline") ? "" : "statusLine 이 다른 명령임(setup-hud 같은 도구가 바꿨을 수 있음)",
    handlers(data).filter((h) => ownerOf(h, p)).length === 1 && handlers(data).some((h) => same(h, "hook")) ? "" : "훅이 없거나 이 판과 다름",
    copyIsCurrent(p) ? "" : "훅 사본이 없거나 이 판과 다름",
    Number.isInteger(record?.threshold) ? "" : "임계값 기록이 없음",
  ].filter(Boolean);
}

export function status(p) {
  const { doc, record, why } = load(p);
  if (why) return { code: 0, msg: `알 수 없음: ${why}` };
  const { owner, hooks, old, kept } = strip(doc.data, record, p);
  if (old.length) return { code: 0, msg: `켜짐, 단 0.35.0 까지의 판이 손으로 넣은 것임(${p.settings}). on 으로 바꾸거나 off 로 끔` };
  if ((!owner || kept) && !hooks) return { code: 0, msg: `꺼짐(${p.settings})` };
  const found = problems(p, doc.data, record);
  const state = found.length ? `켜짐이 온전하지 않음. on 을 다시 실행\n- ${found.join("\n- ")}` : `켜짐(임계 ${record.threshold}%, ${p.settings})`;
  return { code: 0, msg: state + notes(doc.data) };
}

// The threshold for an `on` that names none: the recorded one, so that `on` after an update keeps it, else 50.
function thresholdInUse(p) {
  const n = readRecord(p.record)?.threshold;
  return inRange(n) ? n : 50;
}

// on's arguments: --threshold N or --threshold=N, nothing else; null for none.
function parseOn(args) {
  if (args.length === 0) return null;
  const one = args.length === 1 && /^--threshold=(\d+)$/.exec(args[0]);
  if (one) return Number(one[1]);
  return args.length === 2 && args[0] === "--threshold" && /^\d+$/.test(args[1]) ? Number(args[1]) : NaN;
}

const COMMANDS = {
  on: (p, rest) => turnOn(p, parseOn(rest) ?? thresholdInUse(p)),
  off: (p, rest) => (rest.length ? null : turnOff(p)),
  status: (p, rest) => (rest.length ? null : status(p)),
};

export function main([cmd = "status", ...rest], p = places()) {
  const run = Object.prototype.hasOwnProperty.call(COMMANDS, cmd) ? COMMANDS[cmd] : null;
  try {
    return (run && run(p, rest)) || { code: 1, msg: "사용법: claude-gate.mjs on [--threshold N] | off | status" };
  } catch (e) {
    if (denied(e)) return { code: 3, msg: `읽거나 쓸 권한이 없음(${e.code}): ${e.path || p.config}` };
    return { code: 2, msg: `예기치 못한 오류로 멈춤: ${e.message}. status 로 상태를 확인` };
  }
}

const invoked = (() => {
  // a path realpath cannot read is compared as given (resolve): answering false made the command exit 0 doing nothing.
  const ranAs = (f) => { try { return realpathSync(f); } catch { return resolve(f); } };
  return Boolean(process.argv[1]) && ranAs(process.argv[1]) === ranAs(SELF);
})();
if (invoked) {
  const { code, msg } = main(process.argv.slice(2));
  (code ? process.stderr : process.stdout).write(`smart-compact: ${msg}\n`);
  process.exitCode = code;
}
