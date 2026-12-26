// Tests for in-korean.mjs. Run: node --test skills/in-korean/scripts/in-korean.test.mjs
// Every case works in its own temp Claude Code and Codex folders: the real ~/.claude and ~/.codex are never touched.
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';

import { symlinkSkip } from '../../../scripts/test-fixtures/can-symlink.mjs';
import { pwshEnv } from '../../../scripts/test-fixtures/pwsh-env.mjs';
import { LIVE_LOCKS, withSlowPauses } from '../../../scripts/test-fixtures/slow-pause.mjs';
import { CHECK_FILE, CHECKS, checkOf, checkSource, defaults, liveNode, EVENTS, hookEntry, hookJson, hookState, main, MARK, parseArgs, pathWhy, revOf, shellCommand, TEXT, TEXT_EVENTS, withHooks } from './in-korean.mjs';
import { serialize } from './settings-json.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'in-korean.mjs');
const root = mkdtempSync(join(tmpdir(), 'in-korean-'));
after(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
function place({ claude = true, codex = true, platform = process.platform, name = 'p' } = {}) {
  const d = join(root, `${name}${n++}`);
  const o = { claudeDir: join(d, 'claude'), codexDir: join(d, 'codex'), platform };
  if (claude) mkdirSync(o.claudeDir, { recursive: true });
  if (codex) mkdirSync(o.codexDir, { recursive: true });
  return { d, o, settings: join(o.claudeDir, 'settings.json'), hooks: join(o.codexDir, 'hooks.json') };
}
const read = (f) => readFileSync(f, 'utf8');
const json = (f) => JSON.parse(read(f));
const ours = (doc, ev) => doc.hooks[ev].flatMap((g) => g.hooks).filter((h) => h.command.includes(MARK));
const OTHER = { type: 'command', command: 'node /opt/tool/other-hook.js' };

test('the hook output is one ASCII JSON line that gives the model the Korean instruction', () => {
  assert.ok(!TEXT.includes("'"), 'no single quote: the commands keep the JSON inside single quotes');
  assert.ok(TEXT.length < 200, `short, as it goes into every prompt (${TEXT.length} chars)`);
  assert.match(TEXT, /한국어/);
  assert.match(TEXT, /서브에이전트/);
  for (const ev of TEXT_EVENTS) {
    const line = hookJson(ev);
    assert.ok(/^[\x20-\x7e]+$/.test(line), 'ASCII only');
    assert.deepEqual(JSON.parse(line), { hookSpecificOutput: { hookEventName: ev, additionalContext: TEXT } });
  }
});

// Runs a hook command in a shell and parses what it prints. A missing shell fails the test (spawn error).
function runIn(shell, args, command, env = process.env) {
  const r = spawnSync(shell, [...args, command], { encoding: 'utf8', timeout: 30000, windowsHide: true, env });
  assert.equal(r.error, undefined, `${shell}: ${r.error?.message}`);
  assert.equal(r.status, 0, `${shell}: ${r.stderr}`);
  return JSON.parse(r.stdout.trim());
}
const want = (ev) => ({ hookSpecificOutput: { hookEventName: ev, additionalContext: TEXT } });
const isWin = process.platform === 'win32';
const PSE = isWin ? pwshEnv() : null; // a temp home and the telemetry opt-outs for every PowerShell started here
after(() => PSE && rmSync(PSE.home, { recursive: true, force: true }));
// Git for Windows' bash, which Claude Code uses on Windows (not System32\bash.exe, the WSL launcher).
const GIT_BASH = isWin ? [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean).map((d) => join(d, 'Git', 'bin', 'bash.exe')).find(existsSync) : null;

test('the POSIX command prints the JSON in sh and bash', { skip: isWin && 'Windows has no POSIX sh by default' }, () => {
  for (const ev of TEXT_EVENTS) {
    assert.deepEqual(runIn('sh', ['-c'], shellCommand(ev, 'posix')), want(ev));
    assert.deepEqual(runIn('bash', ['-c'], shellCommand(ev, 'both')), want(ev), 'the Windows Claude Code command under bash');
  }
});

test('the PowerShell command prints the JSON (Codex on Windows, Claude Code on Windows without Git Bash)', { skip: !isWin && 'Windows PowerShell is a Windows program' }, () => {
  for (const ev of TEXT_EVENTS) {
    for (const shell of ['powershell', 'both']) {
      assert.deepEqual(runIn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command'], shellCommand(ev, shell), PSE.env), want(ev), shell);
    }
  }
});

test('the Windows Claude Code command prints the JSON in Git Bash', { skip: (!isWin && 'Git Bash is the Windows shell of Claude Code') || (!GIT_BASH && 'Git for Windows is not installed') }, () => {
  for (const ev of TEXT_EVENTS) assert.deepEqual(runIn(GIT_BASH, ['-c'], shellCommand(ev, 'both')), want(ev));
});

test('hook entries: Claude Code picks the command by OS, Codex carries both command and commandWindows', () => {
  assert.match(hookEntry('SessionStart', 'claude', 'linux').command, /^printf '%s\\n' '\{/);
  assert.match(hookEntry('SessionStart', 'claude', 'win32').command, /^echo '\{/);
  const cx = hookEntry('UserPromptSubmit', 'codex', 'linux');
  assert.deepEqual(cx, hookEntry('UserPromptSubmit', 'codex', 'win32'), 'the same file on every OS');
  assert.match(cx.commandWindows, /^Write-Output '\{/);
  assert.equal(cx.timeout, 10);
  for (const e of [hookEntry('SessionStart', 'claude', 'linux'), cx]) assert.ok(e.command.endsWith(`# ${MARK}`));
});

test('Claude Code: on adds both hooks at the end and language, off takes back exactly what on added', () => {
  const { o, settings } = place({ codex: false, platform: 'linux' });
  const before = serialize({ model: 'opus', hooks: { UserPromptSubmit: [{ hooks: [OTHER] }], Stop: [{ hooks: [OTHER] }] } });
  writeFileSync(settings, before);
  const on = main(['on', '--runtime', 'claude'], o);
  assert.equal(on.code, 0, on.message);
  assert.match(on.message, /language 가 없어 "korean" 을 넣음/);
  const s = json(settings);
  assert.deepEqual(s.hooks.UserPromptSubmit[0], { hooks: [OTHER] }, 'the other hook keeps its place');
  assert.deepEqual(s.hooks.UserPromptSubmit[1], { hooks: [hookEntry('UserPromptSubmit', 'claude', 'linux')] });
  assert.equal(s.hooks.SessionStart[0].matcher, undefined, 'no matcher: startup, resume, clear and compact all get it');
  assert.equal(s.language, 'korean');
  assert.equal(read(`${settings}.in-korean.bak`), before);
  assert.equal(hookState(s, 'claude', 'linux', checkOf('claude', o)), 'on');
  assert.match(main(['on', '--runtime', 'claude'], o).message, /이미 켜져 있음/);
  const off = main(['off', '--runtime', 'claude'], o);
  assert.equal(off.code, 0);
  assert.match(off.message, /language 도 뺌/);
  assert.equal(read(settings), before);
  assert.ok(!existsSync(`${settings}.in-korean.json`));
  assert.match(main(['off', '--runtime', 'claude'], o).message, /이미 꺼져 있음/);
});

test('Claude Code: a language already set stays, a non-Korean one is reported, and a missing file comes and goes', () => {
  const { o, settings } = place({ codex: false });
  writeFileSync(settings, serialize({ language: 'english' }));
  const on = main(['on', '--runtime', 'claude'], o);
  assert.match(on.message, /language 가 "english" 임. 바꾸지 않았고/);
  main(['off', '--runtime', 'claude'], o);
  assert.deepEqual(json(settings), { language: 'english' });
  const fresh = place({ codex: false });
  main(['on', '--runtime', 'claude'], fresh.o);
  assert.equal(json(fresh.settings).language, 'korean');
  main(['off', '--runtime', 'claude'], fresh.o);
  assert.ok(!existsSync(fresh.settings), 'the settings.json on created is gone again');
});

test('a stale hook (older text or timeout) is fixed in place, and duplicates are dropped', () => {
  const { o, settings } = place({ codex: false, platform: 'linux' });
  const old = { type: 'command', command: `printf '%s\\n' '{}' # ${MARK}`, timeout: 3 };
  writeFileSync(settings, serialize({ hooks: { SessionStart: [{ hooks: [old] }, { hooks: [OTHER] }, { hooks: [old] }] } }));
  assert.equal(hookState(json(settings), 'claude', 'linux'), 'stale');
  assert.match(main(['status'], o).message, /이 판과 다름/);
  main(['on', '--runtime', 'claude'], o);
  const s = json(settings);
  assert.equal(s.hooks.SessionStart.length, 2);
  assert.deepEqual(s.hooks.SessionStart[0].hooks[0], hookEntry('SessionStart', 'claude', 'linux'));
  assert.deepEqual(s.hooks.SessionStart[1], { hooks: [OTHER] });
});

test('refusals leave the file as it was: broken JSON, hooks not an object, an event not an array', () => {
  for (const body of ['{"hooks": ', '{"hooks": []}', '{"hooks": {"SessionStart": {}}}', '[]']) {
    const { o, settings } = place({ codex: false });
    writeFileSync(settings, body);
    const r = main(['on', '--runtime', 'claude'], o);
    assert.equal(r.code, 1, body);
    assert.match(r.message, /거부: .*아무것도 바꾸지 않음/);
    assert.equal(read(settings), body);
  }
  const { o } = place({ claude: false, codex: false });
  assert.match(main(['on', '--runtime', 'claude'], o).message, /Claude Code 설정 폴더가 없음/);
});

test('Codex: hooks go at the end of each event so earlier groups keep their trust, off removes them and the file it made', () => {
  const { o, hooks } = place({ claude: false });
  assert.equal(main(['on', '--runtime', 'codex'], o).code, 0);
  assert.deepEqual(Object.keys(json(hooks).hooks).sort(), [...EVENTS].sort());
  main(['off', '--runtime', 'codex'], o);
  assert.ok(!existsSync(hooks), 'the hooks.json on created is gone again');
  const before = serialize({ hooks: { SessionStart: [{ matcher: 'startup|resume|clear', hooks: [OTHER] }] } });
  writeFileSync(hooks, before);
  const on = main(['on', '--runtime', 'codex'], o);
  assert.match(on.message, /\/hooks 에서 banker in-korean 훅 4개를 신뢰/);
  const doc = json(hooks);
  assert.deepEqual(doc.hooks.SessionStart[0], { matcher: 'startup|resume|clear', hooks: [OTHER] });
  assert.deepEqual(ours(doc, 'SessionStart'), [hookEntry('SessionStart', 'codex')]);
  assert.equal(doc.language, undefined, 'Codex has no language key');
  assert.equal(hookState(doc, 'codex', process.platform, checkOf('codex', o)), 'on');
  main(['off', '--runtime', 'codex'], o);
  assert.equal(read(hooks), before);
});

test('Codex: a linked hooks.json is refused', { skip: symlinkSkip }, () => {
  const { d, o, hooks } = place({ claude: false });
  writeFileSync(join(d, 'real.json'), '{}');
  symlinkSync(join(d, 'real.json'), hooks);
  assert.match(main(['on', '--runtime', 'codex'], o).message, /링크임/);
  assert.equal(read(join(d, 'real.json')), '{}');
});

test('Codex: a stale lock is cleared, a live one makes on give up without changes', () => {
  const { o, hooks } = place({ claude: false });
  mkdirSync(`${hooks}.lock`);
  const old = new Date(Date.now() - 60000);
  utimesSync(`${hooks}.lock`, old, old);
  assert.equal(main(['on', '--runtime', 'codex'], o).code, 0);
  assert.ok(!existsSync(`${hooks}.lock`));
  const before = read(hooks);
  mkdirSync(`${hooks}.lock`);
  const busy = main(['off', '--runtime', 'codex'], o);
  assert.equal(busy.code, 1);
  assert.match(busy.message, /잠금/);
  assert.equal(read(hooks), before);
  rmSync(`${hooks}.lock`, { recursive: true });
});

// A PC whose 25 ms rests take far longer: the wait still ends at 5 seconds and the lock another run holds stays.
test('Codex: a live lock stays and on gives up at 5 seconds even when every rest is slow', () => {
  for (const { name, age, wallMs } of LIVE_LOCKS) {
    const { o, hooks } = place({ claude: false });
    const lock = `${hooks}.lock`;
    mkdirSync(lock);
    const at = new Date(Date.now() - age);
    utimesSync(lock, at, at);
    const r = withSlowPauses(500, () => main(['on', '--runtime', 'codex'], o), wallMs);
    assert.equal(r.error, undefined, name);
    assert.equal(r.value.code, 1, name);
    assert.match(r.value.message, /의 잠금\(.*hooks\.json\.lock\)을 얻지 못함/, name);
    assert.equal(r.waited, 5000, name);
    assert.ok(existsSync(lock) && !existsSync(hooks), `${name}: the lock stays and nothing is written`);
  }
});

test('withHooks removes the hooks object it made but keeps one that was there', () => {
  const on = withHooks({}, 'claude', 'linux', false, true, { script: '/c/x.mjs', node: '/n', rev: 'r' });
  assert.deepEqual(withHooks(on, 'claude', 'linux', true, false), {});
  assert.deepEqual(withHooks(on, 'claude', 'linux', true, true), { hooks: {} });
});

test('command line: on is the default, a runtime is needed outside Claude Code, status needs none', () => {
  assert.deepEqual(parseArgs([], { CLAUDECODE: '1' }), { command: 'on', runtime: 'claude' });
  assert.match(parseArgs(['on'], {}).error, /런타임을 정할 수 없음/);
  assert.deepEqual(parseArgs(['STATUS'], {}), { command: 'status', runtime: null });
  assert.deepEqual(parseArgs(['off', '--runtime=codex'], {}), { command: 'off', runtime: 'codex' });
  for (const a of [['bogus'], ['on', 'x'], ['on', '--runtime', 'gemini']]) assert.ok(parseArgs(a, {}).error, a.join(' '));
  const { d } = place({ claude: true, codex: true });
  const env = { ...process.env, CLAUDE_CONFIG_DIR: join(d, 'claude'), CODEX_HOME: join(d, 'codex') };
  delete env.CLAUDECODE;
  const run = (...a) => spawnSync(process.execPath, [SCRIPT, ...a], { encoding: 'utf8', env });
  assert.equal(run('on').status, 1);
  const on = run('on', '--runtime', 'codex');
  assert.equal(on.status, 0, on.stdout + on.stderr);
  assert.match(run('status').stdout, /Claude Code: 꺼짐[\s\S]*Codex: 켜짐/);
  assert.equal(run('off', '--runtime', 'codex').status, 0);
});

test('SKILL.md quotes the instruction the hooks add, word for word', () => {
  const doc = readFileSync(join(dirname(SCRIPT), '..', 'SKILL.md'), 'utf8');
  assert.ok(doc.includes(`> ${TEXT}\n`), 'the quoted instruction in SKILL.md matches TEXT');
});

test('the first backup survives a second on, and off removes the backup and the record', () => {
  const { o, settings } = place({ codex: false, platform: 'linux' });
  const before = serialize({ model: 'opus' });
  writeFileSync(settings, before);
  main(['on', '--runtime', 'claude'], o);
  writeFileSync(settings, serialize({ ...json(settings), hooks: { ...json(settings).hooks, SessionStart: [] } }));
  main(['on', '--runtime', 'claude'], o);
  assert.equal(read(`${settings}.in-korean.bak`), before);
  main(['off', '--runtime', 'claude'], o);
  assert.ok(!existsSync(`${settings}.in-korean.bak`));
  assert.ok(!existsSync(`${settings}.in-korean.json`));
});

test('CRLF and four-space settings come back byte for byte', () => {
  const { o, settings } = place({ codex: false, platform: 'linux' });
  const before = '{\r\n    "model": "opus",\r\n    "language": "korean"\r\n}\r\n';
  writeFileSync(settings, before);
  main(['on', '--runtime', 'claude'], o);
  assert.ok(read(settings).includes('\r\n    "hooks": {'));
  main(['off', '--runtime', 'claude'], o);
  assert.equal(read(settings), before);
});

test('Codex off warns about re-trusting only when other groups came after ours', () => {
  const { o, hooks } = place({ claude: false });
  writeFileSync(hooks, serialize({ hooks: { Stop: [{ hooks: [OTHER] }] } }));
  main(['on', '--runtime', 'codex'], o);
  assert.doesNotMatch(main(['off', '--runtime', 'codex'], o).message, /다시 신뢰/);
  main(['on', '--runtime', 'codex'], o);
  const doc = json(hooks);
  doc.hooks.UserPromptSubmit.push({ hooks: [OTHER] });
  writeFileSync(hooks, serialize(doc));
  assert.match(main(['off', '--runtime', 'codex'], o).message, /다시 신뢰/);
});

test('a failed off write keeps the record, so the next off still takes out the language on added', { skip: (process.platform === 'win32' && 'Windows ignores folder modes') || (process.getuid?.() === 0 && 'root writes anyway') }, () => {
  const { o, settings } = place({ codex: false, platform: 'linux' });
  main(['on', '--runtime', 'claude'], o);
  chmodSync(o.claudeDir, 0o555);
  try {
    assert.equal(main(['off', '--runtime', 'claude'], o).code, 3);
  } finally {
    chmodSync(o.claudeDir, 0o755);
  }
  assert.ok(existsSync(`${settings}.in-korean.json`));
  assert.match(main(['off', '--runtime', 'claude'], o).message, /language 도 뺌/);
});

test('a relative CLAUDE_CONFIG_DIR is resolved like CODEX_HOME', () => {
  assert.equal(defaults({ CLAUDE_CONFIG_DIR: 'rel-claude' }).claudeDir, join(process.cwd(), 'rel-claude'));
});

/* ---------- the language check hooks (Stop, PreToolUse) ---------- */

const ENGLISH_ANSWER = 'The gate passed on all three boxes and the push went through without any trouble at all.';
const STOP_IN = JSON.stringify({ last_assistant_message: ENGLISH_ANSWER, stop_hook_active: false });
const PRE_IN = (t) => JSON.stringify({ transcript_path: t, tool_name: 'Bash' });

test('on puts a copy of the check in the config folder, status shows a changed copy as stale, on repairs it, off removes it', () => {
  for (const rt of ['claude', 'codex']) {
    const { o } = place({ platform: 'linux' });
    const copy = join(rt === 'claude' ? o.claudeDir : o.codexDir, CHECK_FILE);
    const on = main(['on', '--runtime', rt], o);
    assert.equal(on.code, 0, on.message);
    assert.ok(on.message.includes(copy), 'the report names the copy');
    assert.deepEqual(readFileSync(copy), checkSource());
    const doc = json(rt === 'claude' ? join(o.claudeDir, 'settings.json') : join(o.codexDir, 'hooks.json'));
    for (const ev of Object.keys(CHECKS)) {
      const [h] = ours(doc, ev);
      assert.ok(h.command.includes(copy) && h.command.includes(CHECKS[ev]), `${rt} ${ev}: ${h.command}`);
      assert.ok(h.command.endsWith(`# ${MARK} rev=${revOf(checkSource())}`), 'the rev is the hash of the check, so a new check asks Codex for trust again');
      assert.equal(doc.hooks[ev].at(-1).matcher, undefined, 'no matcher: every tool');
    }
    assert.match(main(['status'], o).message, rt === 'claude' ? /Claude Code: 켜짐 / : /Codex: 켜짐 /);
    writeFileSync(copy, '// changed\n');
    assert.match(main(['status'], o).message, /이 판과 다름/);
    assert.doesNotMatch(main(['on', '--runtime', rt], o).message, /이미 켜져 있음/);
    assert.deepEqual(readFileSync(copy), checkSource(), 'on put the current check back');
    assert.equal(main(['off', '--runtime', rt], o).code, 0);
    assert.ok(!existsSync(copy), 'off removed the copy');
    writeFileSync(copy, 'left over');
    assert.match(main(['off', '--runtime', rt], o).message, /남아 있던 검사 사본을 지움/);
    assert.ok(!existsSync(copy));
  }
});

test('Claude Code calls node from PATH (on Windows in a form Git Bash and PowerShell both run); Codex calls the node that ran on, by its full path', () => {
  const check = { script: '/home/u/.claude/banker-in-korean-check.mjs', node: '/opt/node/bin/node', rev: 'abc' };
  assert.equal(hookEntry('Stop', 'claude', 'win32', check).command, `node '${check.script}' --stop # ${MARK} rev=abc`);
  for (const os of ['linux', 'darwin']) {
    assert.equal(hookEntry('Stop', 'claude', os, check).command, `[ -f '${check.script}' ] || exit 0; node '${check.script}' --stop # ${MARK} rev=abc`);
  }
  const cx = hookEntry('PreToolUse', 'codex', 'linux', check);
  assert.equal(cx.command, `[ -f '${check.script}' ] || exit 0; '/opt/node/bin/node' '${check.script}' --pre-tool # ${MARK} rev=abc`);
  assert.equal(cx.commandWindows, `if (Test-Path -LiteralPath '${check.script}') { & '/opt/node/bin/node' '${check.script}' --pre-tool } # ${MARK} rev=abc`);
  assert.throws(() => hookEntry('Stop', 'claude', 'linux'), /검사 사본/);
});

test('a path with a single quote or a control character is refused before anything is written', () => {
  assert.equal(pathWhy({ script: '/a/b.mjs', node: "/x'y/node" }, 'claude'), '', 'Claude Code does not put the node path in the command');
  assert.match(pathWhy({ script: '/a/b.mjs', node: "/x'y/node" }, 'codex'), /작은따옴표/);
  assert.match(pathWhy({ script: '/a/’b.mjs', node: '/n' }, 'claude'), /작은따옴표/);
  assert.match(pathWhy({ script: '/a/\nb.mjs', node: '/n' }, 'claude'), /제어 문자/);
  const d = join(root, `quote'${n++}`);
  const o = { claudeDir: join(d, 'claude'), codexDir: join(d, 'codex'), platform: 'linux' };
  mkdirSync(o.claudeDir, { recursive: true });
  const r = main(['on', '--runtime', 'claude'], o);
  assert.equal(r.code, 1, r.message);
  assert.ok(!existsSync(join(o.claudeDir, 'settings.json')));
  assert.ok(!existsSync(join(o.claudeDir, CHECK_FILE)));
});

// An env with node's folder first on PATH (Claude Code's check command calls node from PATH). Windows keeps one Path key.
function withNode(env) {
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  return { ...env, [key]: `${dirname(process.execPath)}${delimiter}${env[key] ?? ''}` };
}
function runCheck(shell, args, command, input, env) {
  const r = spawnSync(shell, [...args, command], { input, encoding: 'utf8', timeout: 30000, windowsHide: true, env });
  assert.equal(r.error, undefined, `${shell}: ${r.error?.message}`);
  assert.equal(r.status, 0, `${shell}: ${r.stderr}`);
  return r.stdout.trim();
}
// Turns both runtimes on in a temp place and returns their check commands, the shells and a transcript with English narration.
// The folder name has Korean and a space, as a Windows user folder can: the check commands carry the full path.
function checkCommands(platform) {
  const { d, o, settings, hooks } = place({ platform, name: '홍 길동 ' });
  assert.equal(main(['on', '--runtime', 'claude'], o).code, 0);
  assert.equal(main(['on', '--runtime', 'codex'], o).code, 0);
  const t = join(d, 'transcript.jsonl');
  writeFileSync(t, `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: ENGLISH_ANSWER }] } })}\n`);
  const of = (file, ev) => ours(json(file), ev)[0];
  return { t, copy: join(o.codexDir, CHECK_FILE), claudeCopy: join(o.claudeDir, CHECK_FILE), claude: (ev) => of(settings, ev).command, codex: (ev) => of(hooks, ev) };
}
function assertChecks(go) {
  const out = JSON.parse(go('Stop', STOP_IN));
  assert.equal(out.decision, 'block');
  assert.match(out.reason, /한국어로 다시 써서/, 'the Korean came through the shell whole');
  const mixed = '박스 세 대에서 전체 시험을 다시 돌려 모두 통과했습니다. Rocky Windows macOS release gate result PASS all';
  assert.equal(go('Stop', JSON.stringify({ last_assistant_message: mixed })), '', 'the Korean went in through the shell whole');
  assert.equal(go('Stop', JSON.stringify({ last_assistant_message: ENGLISH_ANSWER, stop_hook_active: true })), '', 'never twice');
  assert.equal(go('Stop', JSON.stringify({ last_assistant_message: '모든 박스에서 통과했습니다.' })), '');
}

test('the check commands run the copy in sh and bash (Codex and Claude Code on Linux and macOS)', { skip: isWin && 'Windows has no POSIX sh by default' }, () => {
  const c = checkCommands('linux');
  const env = withNode(process.env);
  assertChecks((ev, input) => runCheck('sh', ['-c'], c.codex(ev).command, input, process.env));
  assertChecks((ev, input) => runCheck('bash', ['-c'], c.claude(ev), input, env));
  // Without its copy a command ends before it reads its input, so these calls send none: a write to it could meet EPIPE.
  rmSync(c.copy);
  assert.equal(runCheck('sh', ['-c'], c.codex('Stop').command, '', process.env), '', 'a Codex session still holding the hook after off: no copy, no output, exit 0');
  rmSync(c.claudeCopy);
  for (const sh of ['sh', 'bash']) assert.equal(runCheck(sh, ['-c'], c.claude('Stop'), '', env), '', 'a settings.json shared with a PC that has no copy');
  writeFileSync(c.claudeCopy, checkSource());
  writeFileSync(c.copy, checkSource());
  const pre = JSON.parse(runCheck('sh', ['-c'], c.codex('PreToolUse').command, PRE_IN(c.t), process.env));
  assert.equal(pre.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(JSON.parse(runCheck('bash', ['-c'], c.claude('PreToolUse'), PRE_IN(c.t), env)).hookSpecificOutput.hookEventName, 'PreToolUse');
});

test('the check commands run the copy in PowerShell (Codex on Windows, Claude Code on Windows without Git Bash)', { skip: !isWin && 'Windows PowerShell is a Windows program' }, () => {
  const c = checkCommands('win32');
  const ps = (command, input, env) => runCheck('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command'], command, input, env);
  assertChecks((ev, input) => ps(c.codex(ev).commandWindows, input, PSE.env));
  assertChecks((ev, input) => ps(c.claude(ev), input, withNode(PSE.env)));
  assert.equal(JSON.parse(ps(c.codex('PreToolUse').commandWindows, PRE_IN(c.t), PSE.env)).hookSpecificOutput.hookEventName, 'PreToolUse');
  rmSync(c.copy);
  assert.equal(ps(c.codex('Stop').commandWindows, '', PSE.env), '', 'no copy, no output, exit 0');
});

test('the Claude Code check commands run the copy in Git Bash', { skip: (!isWin && 'Git Bash is the Windows shell of Claude Code') || (!GIT_BASH && 'Git for Windows is not installed') }, () => {
  const c = checkCommands('win32');
  const env = withNode(process.env);
  assertChecks((ev, input) => runCheck(GIT_BASH, ['-c'], c.claude(ev), input, env));
  assert.equal(JSON.parse(runCheck(GIT_BASH, ['-c'], c.claude('PreToolUse'), PRE_IN(c.t), env)).hookSpecificOutput.hookEventName, 'PreToolUse');
});

test('Codex keeps the node already in its commands while that node exists, so another node running on or status changes nothing', () => {
  const { d, o, hooks } = place({ claude: false, platform: 'linux' });
  const other = join(d, 'node-a');
  writeFileSync(other, '');
  assert.equal(main(['on', '--runtime', 'codex'], { ...o, node: other }).code, 0);
  assert.equal(liveNode(json(hooks)), other);
  assert.match(main(['status'], o).message, /Codex: 켜짐 /, 'status from another node is not stale');
  assert.match(main(['on', '--runtime', 'codex'], o).message, /이미 켜져 있음/, 'and on keeps the trusted command');
  rmSync(other);
  assert.equal(liveNode(json(hooks)), null);
  assert.match(main(['status'], o).message, /이 판과 다름/, 'a node that is gone needs on again');
  main(['on', '--runtime', 'codex'], o);
  assert.equal(liveNode(json(hooks)), process.execPath, 'on put the node that ran it');
});

test('a failed copy write leaves no record, so the next on still backs up the first original; off never says it removed a folder', () => {
  const { o, settings } = place({ codex: false, platform: 'linux' });
  const before = serialize({ model: 'opus' });
  writeFileSync(settings, before);
  const copy = join(o.claudeDir, CHECK_FILE);
  mkdirSync(copy);
  assert.equal(main(['on', '--runtime', 'claude'], o).code, 2);
  assert.ok(!existsSync(`${settings}.in-korean.json`), 'no record');
  assert.equal(read(settings), before, 'settings untouched');
  assert.equal(main(['off', '--runtime', 'claude'], o).message, `이미 꺼져 있음 (${settings})`, 'the folder is not reported as removed');
  assert.ok(existsSync(copy), 'and it stays');
  rmSync(copy, { recursive: true });
  assert.equal(main(['on', '--runtime', 'claude'], o).code, 0);
  assert.equal(read(`${settings}.in-korean.bak`), before);
});

test('upgrading from the two instruction hooks: status says stale, on adds the check hooks and the copy, off leaves the original bytes', () => {
  const { o, settings } = place({ codex: false, platform: 'linux' });
  const before = serialize({ model: 'opus' });
  writeFileSync(settings, before);
  main(['on', '--runtime', 'claude'], o);
  const doc = json(settings);
  for (const ev of Object.keys(CHECKS)) delete doc.hooks[ev];
  writeFileSync(settings, serialize(doc));
  rmSync(join(o.claudeDir, CHECK_FILE));
  assert.match(main(['status'], o).message, /이 판과 다름/);
  assert.equal(main(['on', '--runtime', 'claude'], o).code, 0);
  assert.equal(hookState(json(settings), 'claude', 'linux', checkOf('claude', o)), 'on');
  assert.ok(existsSync(join(o.claudeDir, CHECK_FILE)));
  main(['off', '--runtime', 'claude'], o);
  assert.equal(read(settings), before);
  assert.ok(!existsSync(join(o.claudeDir, CHECK_FILE)));
});
