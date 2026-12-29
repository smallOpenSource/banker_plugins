// Tests for claude-gate.mjs and claude-gate-run.mjs. Run from the repo root: node --test skills/smart-compact/scripts/*.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync,
  utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { command, main, ownerOf, places, status, turnOff, turnOn } from "./claude-gate.mjs";
import { GUIDE, decide, note, nudge, shellFor } from "./claude-gate-run.mjs";
import { removeTree } from "./remove-tree.mjs";

const CLI = fileURLToPath(new URL("./claude-gate.mjs", import.meta.url));
const SOURCE = fileURLToPath(new URL("./claude-gate-run.mjs", import.meta.url));
const isWin = process.platform === "win32";
const posix = { skip: isWin && "POSIX modes and sh" };
const asRoot = typeof process.getuid === "function" && process.getuid() === 0;
const root = mkdtempSync(join(tmpdir(), "claude-gate-test-"));
after(() => rmSync(root, { recursive: true, force: true }));
let n = 0;

const write = (file, value) => writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
const json = (file) => JSON.parse(readFileSync(file, "utf8"));
// A config folder whose own path names smart-compact, so nothing below may take a path for ours by that alone.
function home(settings) {
  const dir = join(root, `smart-compact ${n++}`);
  mkdirSync(dir);
  const p = places({ CLAUDE_CONFIG_DIR: dir });
  if (settings !== undefined) write(p.settings, settings);
  return p;
}
const mine = { type: "command", command: "node -e 0", timeout: 5 };
const seed = () => ({
  model: "opus",
  statusLine: { type: "command", command: "echo mine", padding: 1 },
  hooks: { UserPromptSubmit: [{ hooks: [mine] }], Stop: [{ hooks: [mine] }] },
});
const prompts = (p) => json(p.settings).hooks.UserPromptSubmit;
const usage = (used, id = "s-1") => ({ session_id: id, context_window: { used_percentage: used } });

test("the config folder is CLAUDE_CONFIG_DIR, else ~/.claude", () => {
  assert.equal(places({ CLAUDE_CONFIG_DIR: root }).settings, join(root, "settings.json"));
  assert.match(places({}).settings, /[\\/]\.claude[\\/]settings\.json$/);
});

test("on wraps the statusline and adds one hook last; off puts back the bytes and leaves no file", () => {
  const p = home(seed());
  const before = readFileSync(p.settings);
  const r = turnOn(p, 40);
  assert.equal(r.code, 0, r.msg);
  const now = json(p.settings);
  assert.deepEqual(now.statusLine, { type: "command", command: command(p.script, "statusline"), padding: 1 });
  assert.deepEqual(now.hooks.UserPromptSubmit, [{ hooks: [mine] }, { hooks: [{ type: "command", command: command(p.script, "hook"), timeout: 5 }] }]);
  assert.deepEqual(readFileSync(p.backup), before);
  assert.deepEqual(readFileSync(p.script), readFileSync(SOURCE));
  assert.equal(status(p).msg, `켜짐(임계 40%, ${p.settings})`);
  assert.equal(turnOff(p).code, 0);
  assert.deepEqual(readFileSync(p.settings), before);
  assert.deepEqual(readdirSync(p.config), ["settings.json"]);
});

test("on again changes only the threshold", () => {
  const p = home(seed());
  turnOn(p, 50);
  const [settings, backup] = [readFileSync(p.settings), readFileSync(p.backup)];
  turnOn(p, 70);
  assert.deepEqual(readFileSync(p.settings), settings);
  assert.deepEqual(readFileSync(p.backup), backup);
  assert.equal(json(p.record).threshold, 70);
  assert.equal(json(p.record).previous.command, "echo mine");
});

test("off keeps what the user changed after on", () => {
  const p = home(seed());
  turnOn(p, 50);
  const doc = json(p.settings);
  doc.model = "sonnet";
  doc.statusLine.padding = 3;
  doc.hooks.UserPromptSubmit.push({ hooks: [{ type: "command", command: "echo later" }] });
  write(p.settings, doc);
  turnOff(p);
  const end = json(p.settings);
  assert.equal(end.model, "sonnet");
  assert.deepEqual(end.statusLine, { type: "command", command: "echo mine", padding: 3 });
  assert.deepEqual(end.hooks.UserPromptSubmit.map((g) => g.hooks[0].command), ["node -e 0", "echo later"]);
});

test("without settings.json, and without a statusline or hooks, off leaves what was there", () => {
  const none = home();
  turnOn(none, 50);
  assert.equal(status(none).msg, `켜짐(임계 50%, ${none.settings})`);
  turnOff(none);
  assert.deepEqual(readdirSync(none.config), []);
  for (const doc of [{ model: "opus" }, { hooks: {} }, {}]) {
    const p = home(doc);
    turnOn(p, 50);
    turnOff(p);
    assert.deepEqual(json(p.settings), doc);
  }
});

test("a statusline another tool put in place is left alone by off and wrapped by the next on", () => {
  const p = home(seed());
  turnOn(p, 50);
  const doc = json(p.settings);
  doc.statusLine.command = 'node "/x/hud/omc-hud-custom.mjs"';
  write(p.settings, doc);
  assert.match(status(p).msg, /온전하지 않음[\s\S]*statusLine 이 다른 명령임/);
  turnOn(p, 50);
  assert.equal(json(p.record).previous.command, 'node "/x/hud/omc-hud-custom.mjs"');
  assert.equal(prompts(p).length, 2);
  write(p.settings, { ...json(p.settings), statusLine: { type: "command", command: "echo newer" } });
  assert.match(turnOff(p).msg, /그대로 두었습니다/);
  assert.equal(json(p.settings).statusLine.command, "echo newer");
  assert.equal(prompts(p).length, 1);
  assert.deepEqual(readdirSync(p.config), ["settings.json"]);
});

test("off finds the earlier statusline in the backup when the folder is gone, and says so when nothing tells", () => {
  const p = home(seed());
  turnOn(p, 50);
  rmSync(p.dir, { recursive: true });
  assert.match(status(p).msg, /훅 사본이 없거나[\s\S]*임계값 기록이 없음/);
  turnOff(p);
  assert.deepEqual(json(p.settings), seed());
  const q = home(seed());
  turnOn(q, 50);
  rmSync(q.dir, { recursive: true });
  write(q.backup, "{ broken");
  const r = turnOff(q);
  assert.match(r.msg, /원래 상태표시줄 명령을 찾지 못함[\s\S]*백업은 남겼습니다/);
  assert.equal(json(q.settings).statusLine, undefined);
  assert.equal(prompts(q).length, 1);
  assert.ok(existsSync(q.backup));
});

// What the skill's text up to 0.35.0 made the model write: names differ from one session to the next.
function byHand(p, { statusline = "smart-compact/statusline.mjs", hook = "smart-compact/hook.mjs", backup = seed(), event = "UserPromptSubmit" } = {}) {
  const at = (rel) => join(p.config, ...rel.split("/"));
  mkdirSync(at("smart-compact"));
  for (const rel of [statusline, hook]) write(at(rel), `// reads ${".smart-compact"}-signal\n`);
  write(at(".smart-compact-signal-1008"), "{}");
  if (backup) write(p.backup, backup);
  const doc = seed();
  doc.model = "haiku";
  doc.statusLine.command = `node "${at(statusline)}"`;
  doc.hooks[event] = [...(doc.hooks[event] || []), { hooks: [{ type: "command", command: `node "${at(hook)}"` }] }];
  write(p.settings, doc);
}

test("off takes out what an earlier version put in by hand, whatever its files are called", () => {
  for (const names of [{}, { statusline: "sl-wrap.mjs", hook: "ctx-hook.mjs" }, { event: "PreToolUse" }]) {
    const p = home();
    byHand(p, names);
    assert.match(status(p).msg, /손으로 넣은 것임/);
    const r = turnOff(p);
    assert.equal(r.code, 0, r.msg);
    assert.deepEqual(json(p.settings), { ...seed(), model: "haiku" });
    assert.deepEqual(readdirSync(p.config), ["settings.json"]);
  }
});

test("on takes over what an earlier version put in by hand; off then gives the first statusline back", () => {
  const p = home();
  byHand(p);
  assert.match(turnOn(p, 50).msg, /옛 판이 넣은/);
  assert.equal(json(p.record).previous.command, "echo mine");
  assert.equal(prompts(p).length, 2);
  assert.deepEqual(json(p.backup), seed());
  assert.equal(status(p).msg, `켜짐(임계 50%, ${p.settings})`);
  turnOff(p);
  assert.deepEqual(json(p.settings), { ...seed(), model: "haiku" });
  assert.deepEqual(readdirSync(p.config), ["settings.json"]);
});

test("a hand-made wrapper whose earlier statusline is unknown keeps its script and an odd backup", () => {
  for (const backup of [null, { previousStatusLine: { command: "echo mine" } }]) {
    const p = home();
    byHand(p, { backup });
    const r = turnOff(p);
    assert.match(r.msg, /찾지 못함[\s\S]*남아 있습니다: smart-compact/);
    assert.ok(existsSync(join(p.config, "smart-compact", "statusline.mjs")));
    assert.equal(existsSync(p.backup), backup !== null);
    assert.equal(json(p.settings).statusLine, undefined);
  }
});

// The model could also put the signal code in the user's own statusline script: the backup then names the same command.
test("a statusline script of the user's that got the signal code stays, through off, on and off again", () => {
  const p = home();
  byHand(p, { statusline: "my-line.mjs" });
  const line = json(p.settings).statusLine;
  write(p.backup, { ...seed(), statusLine: line });
  const script = join(p.config, "my-line.mjs");
  const mineStays = () => {
    assert.deepEqual(json(p.settings).statusLine, line);
    assert.ok(existsSync(script));
    assert.ok(existsSync(p.backup), "only the backup tells whose it is");
  };
  assert.match(turnOff(p).msg, /껐습니다[\s\S]*그대로 두었습니다\. 그 스크립트에/);
  mineStays();
  assert.equal(prompts(p).length, 1);
  assert.match(status(p).msg, /^꺼짐/);
  assert.match(turnOff(p).msg, /^켜져 있지 않습니다/);
  mineStays();
  turnOn(p, 50);
  assert.deepEqual(json(p.record).previous, line);
  for (let i = 0; i < 2; i++) {
    turnOff(p);
    mineStays();
  }
});

test("off keeps a script that both the hand-made hook and the statusline it leaves run", () => {
  const p = home();
  byHand(p, { statusline: "both.mjs", hook: "both.mjs" });
  write(p.backup, { ...seed(), statusLine: json(p.settings).statusLine });
  turnOff(p);
  assert.ok(existsSync(join(p.config, "both.mjs")));
});

test("a backup that names our own copy never becomes the earlier statusline", () => {
  const p = home(seed());
  turnOn(p, 50);
  write(p.backup, json(p.settings));
  rmSync(p.record);
  turnOn(p, 50);
  assert.equal(json(p.record).previous, null);
});

test("off lists the folder again when a session writes into it, and says so when it stays", () => {
  const failing = (times, code) => (dir, options) => {
    if (times-- > 0) throw Object.assign(new Error(code), { code });
    removeTree(dir, options);
  };
  const p = home(seed());
  turnOn(p, 50);
  assert.doesNotMatch(turnOff(p, failing(2, "ENOTEMPTY")).msg, /주의/);
  assert.deepEqual(readdirSync(p.config), ["settings.json"]);
  for (const code of ["ENOTEMPTY", "EBUSY"]) {
    turnOn(p, 50);
    const r = turnOff(p, failing(Infinity, code));
    assert.equal(r.code, 0);
    assert.match(r.msg, new RegExp(`껐습니다[\\s\\S]*다 지우지 못했습니다\\(${code}\\)`));
    assert.deepEqual(json(p.settings), seed());
    assert.match(turnOff(p).msg, /켜져 있지 않았습니다[\s\S]*남은 파일만/);
    assert.deepEqual(readdirSync(p.config), ["settings.json"]);
  }
});

test("off with nothing there says so and changes nothing; a backup that differs from the statusline stays", () => {
  const p = home(seed());
  const before = readFileSync(p.settings);
  assert.match(turnOff(p).msg, /켜져 있지 않습니다/);
  write(p.backup, { statusLine: { type: "command", command: "echo first" } });
  assert.match(turnOff(p).msg, /백업은 남겼습니다/);
  assert.ok(existsSync(p.backup));
  write(p.backup, seed());
  assert.match(turnOff(p).msg, /남은 파일만/);
  assert.ok(!existsSync(p.backup));
  assert.deepEqual(readFileSync(p.settings), before);
});

test("settings that cannot be read or have an unknown shape are not changed", () => {
  const bad = ["{ broken", "[]", { hooks: [] }, { hooks: { UserPromptSubmit: {} } }, Buffer.from([0x7b, 0xb0, 0xa1, 0x7d])];
  for (const content of bad) {
    const p = home();
    if (Buffer.isBuffer(content)) writeFileSync(p.settings, content);
    else write(p.settings, content);
    const before = readFileSync(p.settings);
    for (const r of [turnOn(p, 50), turnOff(p)]) {
      assert.equal(r.code, 1);
      assert.match(r.msg, /거부: .*아무것도 바꾸지 않음/s);
    }
    assert.match(status(p).msg, /알 수 없음/);
    assert.deepEqual(readFileSync(p.settings), before);
    assert.deepEqual(readdirSync(p.config), ["settings.json"]);
  }
  const odd = home({ statusLine: "echo x" });
  assert.equal(turnOn(odd, 50).code, 1);
  assert.equal(turnOn(places({ CLAUDE_CONFIG_DIR: join(root, "absent") }), 50).code, 1);
});

test("a command built around ours is not taken apart", () => {
  const p = home(seed());
  turnOn(p, 50);
  const doc = json(p.settings);
  doc.statusLine.command += " | cut -c1-80";
  write(p.settings, doc);
  const before = readFileSync(p.settings);
  for (const r of [turnOn(p, 50), turnOff(p)]) assert.match(r.msg, /거부: .*부르는 다른 명령임/);
  assert.deepEqual(readFileSync(p.settings), before);
  assert.ok(existsSync(p.script));
});

test("other commands are not taken for ours by a word in their path", () => {
  const p = home();
  for (const cmd of [`node "${join(p.config, "hud", "omc-hud-custom.mjs")}"`, "node /home/u/smart-compact-dev/line.mjs", "echo smart-compact"]) {
    assert.equal(ownerOf({ command: cmd }, p), "", cmd);
  }
  assert.equal(ownerOf({ command: "bash ~/.claude/smart-compact-line.sh" }, p), "old");
  assert.equal(ownerOf({ command: '"$CLAUDE_CONFIG_DIR"/x' }, p), "");
});

test("a config folder with $& in its name is still the folder a command names", () => {
  const p = places({ CLAUDE_CONFIG_DIR: join(root, "a$&b") });
  mkdirSync(p.config);
  write(join(p.config, "mark.sh"), "touch .smart-compact-signal\n");
  assert.equal(ownerOf({ command: 'bash "$CLAUDE_CONFIG_DIR/mark.sh"' }, p), "old");
});

test("a linked settings.json stays a link and keeps its mode; a linked folder of ours is refused", posix, () => {
  const p = home();
  const real = join(root, `dotfiles-${n++}.json`);
  write(real, seed());
  chmodSync(real, 0o640);
  symlinkSync(real, p.settings);
  turnOn(p, 50);
  assert.ok(lstatSync(p.settings).isSymbolicLink());
  assert.equal(statSync(real).mode & 0o777, 0o640);
  turnOff(p);
  assert.deepEqual(json(real), seed());
  const target = join(root, `elsewhere-${n++}`);
  mkdirSync(target);
  symlinkSync(target, p.dir);
  assert.match(turnOn(p, 50).msg, /링크임/);
  assert.deepEqual(readdirSync(target), []);
});

test("a folder that cannot be written answers 3 and leaves settings.json", { skip: (isWin || asRoot) && "needs POSIX modes and no root" }, () => {
  const p = home(seed());
  const before = readFileSync(p.settings);
  chmodSync(p.config, 0o500);
  try {
    assert.equal(main(["on"], p).code, 3);
  } finally {
    chmodSync(p.config, 0o700);
  }
  assert.deepEqual(readFileSync(p.settings), before);
});

test("the command refuses a path the shell would read into", () => {
  for (const c of ['"', "`", "$", "\\"]) assert.equal(command(`/a/${c}b/gate.mjs`, "hook", false), null, c);
  for (const c of ['"', "`", "$", "%", "\u201C"]) assert.equal(command(`C:\\a\\${c}b\\gate.mjs`, "hook", true), null, c);
  assert.equal(command("C:\\Users\\홍 길동\\gate.mjs", "hook", true), 'node "C:/Users/홍 길동/gate.mjs" hook');
  assert.equal(command("/h/it's/gate.mjs", "hook", false), `[ -f "/h/it's/gate.mjs" ] || exit 0; node "/h/it's/gate.mjs" hook`);
});

test("the hook speaks once per crossing, and not from a number older than /compact", () => {
  const p = home({});
  turnOn(p, 50);
  assert.equal(note(p.dir, usage(49.9), 50), null);
  assert.equal(decide(p.dir, usage(0)), "");
  assert.equal(note(p.dir, usage(50.4), 50), 50);
  assert.equal(decide(p.dir, usage(0)), nudge(50, 50));
  assert.equal(decide(p.dir, usage(0)), "", "told once");
  assert.equal(note(p.dir, usage(80), 50), 80);
  assert.equal(decide(p.dir, usage(0)), "", "still over");
  note(p.dir, usage(10), 50);
  note(p.dir, usage(60), 50);
  note(p.dir, usage(null), 50);
  assert.equal(decide(p.dir, usage(0)), "", "no number after /compact");
  note(p.dir, usage(60), 50);
  assert.notEqual(decide(p.dir, usage(0)), "");
  assert.equal(decide(p.dir, usage(0, "other")), "", "another session is not told");
});

test("a higher threshold holds back a number noted under the lower one; odd session names write nothing", () => {
  const p = home({});
  turnOn(p, 10);
  note(p.dir, usage(20), 10);
  turnOn(p, 50);
  assert.equal(decide(p.dir, usage(0)), "");
  for (const id of ["../x", "", undefined, 7]) assert.equal(note(p.dir, { ...usage(90), session_id: id }, 10), null);
  assert.deepEqual(readdirSync(join(p.dir, "sessions")), ["s-1"]);
});

test("notes of sessions untouched for 30 days go; after off none comes back", () => {
  const p = home({});
  turnOn(p, 10);
  note(p.dir, usage(20, "old"), 10);
  const past = new Date(Date.now() - 31 * 24 * 3600 * 1000);
  utimesSync(join(p.dir, "sessions", "old"), past, past);
  note(p.dir, usage(20, "new"), 10);
  assert.deepEqual(readdirSync(join(p.dir, "sessions")), ["new"]);
  turnOff(p);
  assert.throws(() => note(p.dir, usage(20, "late"), 10));
  assert.ok(!existsSync(p.dir));
});

test("the injected text names the chain and the wiki rule, and leaves the guide to the hook", () => {
  const text = nudge(60, 50);
  assert.match(text, /사용률 60% \(임계 50%\)/);
  const [wiki, ready] = [text.indexOf("(1) /banker:append_wiki"), text.indexOf("(2) /banker:ready-compact")];
  assert.ok(wiki > 0 && wiki < ready);
  assert.doesNotMatch(text, /\/copy|붙여 넣기/, "the model is not asked to write the guide");
  assert.match(GUIDE, /마지막 메시지가 이어갈 프롬프트.*\/copy, \/compact, 붙여 넣기/);
  assert.match(text, /메모리에 적었어도 위키에/);
});

// Git for Windows' bash and Windows PowerShell, the two shells Claude Code uses there; sh elsewhere.
const GIT_BASH = isWin ? [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]].filter(Boolean).map((d) => join(d, "Git", "bin", "bash.exe")).find(existsSync) : null;
const PWSH = isWin ? join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe") : null;
const SHELLS = isWin ? [[GIT_BASH, ["-c"]], [PWSH, ["-NoProfile", "-NonInteractive", "-Command"]]] : [["/bin/sh", ["-c"]]];
function runAs([shell, args], cmd, input) {
  const r = spawnSync(shell, [...args, cmd], { input, encoding: "utf8", timeout: 60000, windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.replace(/\r\n/g, "\n");
}

test("the commands in settings.json run in the shell Claude Code uses: the earlier line, the mark, the text once", async (t) => {
  for (const shell of SHELLS) await t.test(`${t.name} (${isWin ? (shell[0] === PWSH ? "PowerShell" : "Git Bash") : "sh"})`, { skip: !shell[0] && "Git for Windows is not installed" }, () => {
    const p = home();
    const line = join(p.config, "line.mjs");
    write(line, 'let s = ""; for await (const c of process.stdin) s += c; console.log(`한글 ${JSON.parse(s).session_id}\\nsecond`);\n');
    write(p.settings, { statusLine: { type: "command", command: `node "${line.replace(/\\/g, "/")}"` } });
    turnOn(p, 50);
    const doc = json(p.settings);
    const [show, hook] = [doc.statusLine.command, doc.hooks.UserPromptSubmit[0].hooks[0].command];
    assert.equal(runAs(shell, show, JSON.stringify(usage(12))), "한글 s-1\nsecond\n");
    assert.equal(runAs(shell, hook, JSON.stringify(usage(0))), "");
    assert.equal(runAs(shell, show, JSON.stringify(usage(61.7))), "한글 s-1\nsecond\n⚠ smart-compact ARMED (61%)\n");
    const said = JSON.parse(runAs(shell, hook, JSON.stringify(usage(0))));
    assert.deepEqual(said, { systemMessage: GUIDE, hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: nudge(61, 50) } });
    assert.equal(runAs(shell, hook, JSON.stringify(usage(0))), "");
    assert.equal(runAs(shell, hook, "not json"), "");
  });
});

test("an earlier command that fails, or never reads its input, does not break the statusline", posix, () => {
  const run = (previous, input) => {
    const p = home({ statusLine: { type: "command", command: previous } });
    turnOn(p, 50);
    return runAs(SHELLS[0], json(p.settings).statusLine.command, input);
  };
  const big = JSON.stringify({ ...usage(70), pad: "x".repeat(300000) });
  assert.equal(run("echo half; exit 3", big), "⚠ smart-compact ARMED (70%)\n");
  assert.equal(run("echo mine", big), "mine\n⚠ smart-compact ARMED (70%)\n");
  assert.equal(run("printf 'a  \\n\\n'", JSON.stringify(usage(1))), "a  \n\n", "untouched below the threshold");
});

test("the commands end quietly where the copy is missing", posix, () => {
  const p = home(seed());
  turnOn(p, 50);
  rmSync(p.script);
  assert.equal(runAs(SHELLS[0], json(p.settings).statusLine.command, "{}"), "");
});

test("the earlier command runs in Git Bash when that started us, else in PowerShell, both by full path", () => {
  const bash = join(root, "bash.exe");
  write(bash, "");
  assert.deepEqual(shellFor("x", {}, false), ["/bin/sh", ["-c", "x"]]);
  assert.deepEqual(shellFor("x", { MSYSTEM: "MINGW64", PATH: root }, true), [bash, ["-c", "x"]]);
  assert.deepEqual(shellFor("x", { MSYSTEM: "MINGW64", CLAUDE_CODE_GIT_BASH_PATH: bash }, true), [bash, ["-c", "x"]]);
  const [ps, args] = shellFor("x", { PATH: root, SystemRoot: "C:\\Windows" }, true);
  assert.match(ps, /powershell\.exe$/);
  assert.equal(args.at(-1), "x");
});

test("the command line: threshold forms, exit codes, disableAllHooks", () => {
  const p = home({ ...seed(), disableAllHooks: true });
  const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env: { ...process.env, CLAUDE_CONFIG_DIR: p.config } });
  for (const bad of [["on", "--threshold", "0"], ["on", "--threshold=96"], ["on", "50"], ["on", "--threshold"], ["off", "x"], ["nope"]]) {
    assert.equal(run(...bad).status, 1, bad.join(" "));
  }
  assert.deepEqual(json(p.settings), { ...seed(), disableAllHooks: true });
  assert.match(run("on", "--threshold=30").stdout, /임계 30%[\s\S]*disableAllHooks/);
  assert.match(run().stdout, /켜짐\(임계 30%/);
  assert.match(run("on").stdout, /임계 30%/, "on without a number keeps the one in use");
  write(p.record, { ...json(p.record), threshold: 500 });
  assert.match(run("on").stdout, /임계 50%/, "a recorded number out of range is not used");
  assert.equal(run("off").status, 0);
  assert.match(run("on").stdout, /임계 50%/, "off forgets it");
});
