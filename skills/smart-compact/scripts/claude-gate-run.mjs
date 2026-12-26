#!/usr/bin/env node
/**
 * smart-compact for Claude Code, the part Claude Code runs. claude-gate.mjs `on` copies this file to
 * <config folder>/banker-smart-compact/gate.mjs and points settings.json at the copy: a plugin sits in a folder named
 * after its version, which the next update takes away.
 *
 *   node gate.mjs statusline   run the statusline command that was there, pass its output on, note the context use
 *   node gate.mjs hook         UserPromptSubmit: tell the session once when its use is at or over the threshold
 *
 * Claude Code gives the context use (context_window.used_percentage) to the statusline only, never to a hook, so the
 * statusline leaves it in sessions/<session id> while it is at or over the threshold, and the hook reads it there.
 * sessions/<session id>.told marks a session that was told. Both go when the use drops below the threshold (after
 * /compact), so the session is told again at the next crossing.
 * Beside this file: config.json { threshold, previous }, previous being the statusLine object from before `on`.
 * An error never blocks a prompt and never hides the statusline that was there.
 */
import { spawnSync } from "node:child_process";
import {
  existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, unlinkSync, writeFileSync,
} from "node:fs";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const SESSION_ID = /^[\w-]{1,128}$/;
const KEEP_MS = 30 * 24 * 3600 * 1000;
const PREVIOUS_LIMIT_MS = 10000;

// What the person has to do, shown on screen by the hook itself (systemMessage): asked to write it, small models left it out.
// Claude Code 2.1.358 shows it as "UserPromptSubmit says: ...".
export const GUIDE = "smart-compact: 이번 응답의 마지막 메시지가 이어갈 프롬프트입니다. 나온 뒤 /copy, /compact, 붙여 넣기를 차례로 직접 해 주세요.";

export function nudge(pct, threshold) {
  return `smart-compact: 컨텍스트 사용률 ${pct}% (임계 ${threshold}%). 이번 응답에서 위생 체인을 차례로 실행한다. `
    + "(1) /banker:append_wiki 로 이번 작업의 비자명한 지식을 위키에 적재한다. "
    + "이 프로젝트에 적용되는 규칙과 결정을 사용자가 이번 대화에서 정했으면, 메모리에 적었어도 위키에 적재한다. CLAUDE.md 에 이미 같은 내용이 있으면 뺀다. "
    + "(2) /banker:ready-compact 를 실행한다. 마지막 메시지는 그 프롬프트뿐이고, 뒤에 아무것도 붙이지 않는다.";
}

function parse(text) {
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

function readText(file) {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

function remove(file) {
  try {
    unlinkSync(file);
  } catch {
    /* not there */
  }
}

const readConfig = (dir) => parse(readText(join(dir, "config.json")));
const sessionFile = (dir, { session_id: id }) => (typeof id === "string" && SESSION_ID.test(id) ? join(dir, "sessions", id) : null);

// Notes a session over the threshold. Files of sessions untouched for 30 days go when a new one is made.
function writeNote(file, pct) {
  if (readText(file) === String(pct)) return;
  const folder = dirname(file);
  if (!existsSync(file)) {
    if (!existsSync(folder)) mkdirSync(folder, { mode: 0o700 }); // its parent only `on` makes: after `off` nothing comes back
    for (const name of readdirSync(folder)) {
      const old = join(folder, name);
      if (Date.now() - statSync(old).mtimeMs > KEEP_MS) remove(old);
    }
  }
  writeFileSync(file, String(pct), { mode: 0o600 });
}

// Records what one statusline input says; the percentage while it is at or over the threshold, else null. The value is
// null right after /compact until the next request: the old number goes, so the hook does not act on it.
export function note(dir, input, threshold) {
  const file = sessionFile(dir, input);
  if (!file || !input.context_window || !Number.isInteger(threshold)) return null;
  const used = input.context_window.used_percentage;
  if (Number.isFinite(used) && used >= threshold) {
    writeNote(file, Math.floor(used));
    return Math.floor(used);
  }
  remove(file);
  if (Number.isFinite(used)) remove(`${file}.told`);
  return null;
}

// The text for one prompt, "" for none. The marker is made with "wx", so two prompts at once get one text; when it
// cannot be made the hook stays silent, since it would otherwise speak at every prompt.
export function decide(dir, input) {
  const { threshold } = readConfig(dir);
  const file = sessionFile(dir, input);
  const pct = file ? Number.parseInt(readText(file), 10) : NaN;
  if (!(pct >= threshold)) return "";
  try {
    writeFileSync(`${file}.told`, "", { flag: "wx", mode: 0o600 });
  } catch {
    return "";
  }
  return nudge(pct, threshold);
}

// The shell Claude Code runs a statusline command with, and its arguments: sh, and on Windows Git Bash (it sets MSYSTEM,
// which tells that this file was started from it) or PowerShell. Full paths there: a bare name could be found in the
// session's folder first.
export function shellFor(command, env = process.env, win = process.platform === "win32") {
  if (!win) return ["/bin/sh", ["-c", command]];
  const path = env.PATH || env.Path || "";
  const bash = [env.CLAUDE_CODE_GIT_BASH_PATH, ...path.split(delimiter).filter(isAbsolute).map((d) => join(d, "bash.exe"))];
  const found = env.MSYSTEM ? bash.find((f) => f && existsSync(f)) : null;
  if (found) return [found, ["-c", command]];
  const ps = join(env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return [ps, ["-NoProfile", "-NonInteractive", "-Command", command]];
}

// What the earlier command prints, given the same input. Nothing when it fails, as Claude Code shows nothing then.
function runPrevious(previous, raw) {
  if (!previous || typeof previous.command !== "string") return Buffer.alloc(0);
  const [shell, args] = shellFor(previous.command);
  const r = spawnSync(shell, args, {
    input: raw, stdio: ["pipe", "pipe", "inherit"], timeout: PREVIOUS_LIMIT_MS, maxBuffer: 4 << 20, windowsHide: true,
  });
  return r.status === 0 && r.stdout ? r.stdout : Buffer.alloc(0);
}

// The note comes first: Claude Code stops a statusline that is still running when the next one is due.
function statusline(dir, raw) {
  const { threshold, previous } = readConfig(dir);
  let pct = null;
  try {
    pct = note(dir, parse(raw.toString("utf8")), threshold);
  } catch {
    /* the folder cannot be written: the earlier statusline still shows */
  }
  const out = runPrevious(previous, raw);
  if (pct === null) return process.stdout.write(out);
  const above = out.toString("utf8").trimEnd();
  return process.stdout.write(`${above}${above ? "\n" : ""}⚠ smart-compact ARMED (${pct}%)\n`);
}

function hook(dir, raw) {
  const additionalContext = decide(dir, parse(raw.toString("utf8")));
  if (!additionalContext) return;
  process.stdout.write(JSON.stringify({ systemMessage: GUIDE, hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext } }));
}

function main(mode) {
  const run = { statusline, hook }[mode];
  if (!run) {
    process.stderr.write("usage: claude-gate-run.mjs statusline | hook (Claude Code runs it; use claude-gate.mjs)\n");
    return 1;
  }
  try {
    run(dirname(SELF), readFileSync(0));
  } catch {
    /* a hook never blocks the prompt, and a statusline error shows nothing */
  }
  return 0;
}

const invoked = (() => {
  // a path realpath cannot read is compared as given (resolve): answering false made the command exit 0 doing nothing.
  const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
  return Boolean(process.argv[1]) && ranAs(process.argv[1]) === ranAs(SELF);
})();
if (invoked) process.exitCode = main(process.argv[2]);
