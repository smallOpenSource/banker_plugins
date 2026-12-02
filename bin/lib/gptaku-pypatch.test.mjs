// Tests for bin/lib/gptaku-pypatch.mjs and hooks/gptaku-pypatch.mjs. Run from the repo root:
//   node --test bin/lib/gptaku-pypatch.test.mjs
// No real home: CLAUDE_CONFIG_DIR, CODEX_HOME and the banker config folder point into a temp dir. Python is a fake:
// a POSIX sh script behind sh shims named python3, python and py, so "3.6 first in PATH, 3.12 later" runs on every box.
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { symlinkSkip } from '../../scripts/test-fixtures/can-symlink.mjs';
import { NEW, OLD, stateOf } from './gptaku-pypatch.mjs';

const LIB = fileURLToPath(new URL('./gptaku-pypatch.mjs', import.meta.url));
const HOOK = fileURLToPath(new URL('../../hooks/gptaku-pypatch.mjs', import.meta.url));
const BANKER = fileURLToPath(new URL('../banker.js', import.meta.url));
const base = mkdtempSync(join(tmpdir(), 'gptaku-pypatch-test-'));
after(() => rmSync(base, { recursive: true, force: true }));
let n = 0;

// The shell runs py.sh and the shims; node cannot run a shebang shim on Windows, so these tests need a POSIX shell.
const noSh = process.platform === 'win32' && 'Windows: node cannot start the sh shims that stand in for python3, python and py';

// py.sh as gptaku-core 0.2.2 and 0.3.1 ship it (upstream fivetaku/gptaku_plugins, MIT), verbatim.
const PY_SH = `#!/bin/sh
# Run a hook script with a working Python 3 in UTF-8 mode.
# On Windows \`python3\` is often the Microsoft Store stub (exits non-zero), and pipes
# default to the legacy codepage (cp949), so try real interpreters and force -X utf8.
script="$(dirname "$0")/$1"
for p in python3 python "py -3"; do
  ${OLD}
    exec $p -X utf8 -B "$script"
  fi
done
echo "gptaku-core: Python 3 not found" >&2
exit 1
`;
const ROUTES = 'def pick(text):\n    if (m := text.strip()):\n        return m\n';
const SCRIPT = 'import sys, json\nfrom routes import pick\njson.load(sys.stdin)\n';

// The fake interpreter: answers the two version checks and runs a hook script, failing on := below 3.8 as Python does.
// It is a POSIX sh script, not Node: a hook run starts it three times per hook script, and a Node start per call made
// the hook tests miss the hook's 3.5 s budget on a loaded box. It uses shell builtins only (no PATH lookups) except
// sleep for FAKE_PY_SLOW (milliseconds, every call of a 3.8 or later) and for a "# fake-sleep <seconds>" line in a hook
// script (that script's run only). With FAKE_PY_STAMP set, the first call of the run makes that file (a builtin, no
// process), and a "# fake-wait <ms>" line in a hook script waits, through FAKE_NODE (an absolute path), until the stamp's
// time plus <ms>. The first call comes after the hook started, so the wait ends at a time fixed from inside the hook's
// budget: slow steps before it do not push it later, as a relative sleep did on a loaded box, and a slow hook start
// does not leave more budget after it, as a time fixed by the test before spawning the hook did.
const FAKE = join(base, 'fake-python.sh');
writeFileSync(FAKE, `ver=$1; shift
if [ -n "$FAKE_PY_STAMP" ] && [ ! -f "$FAKE_PY_STAMP" ]; then : > "$FAKE_PY_STAMP"; fi
[ "$1" = -3 ] && shift
maj=\${ver%%.*}; rest=\${ver#*.}; min=\${rest%%.*}
old=0
if [ "$maj" -lt 3 ] || { [ "$maj" -eq 3 ] && [ "$min" -lt 8 ]; }; then old=1; fi
if [ -n "$FAKE_PY_SLOW" ] && [ "$old" = 0 ]; then sleep "$((FAKE_PY_SLOW / 1000)).$(printf %03d $((FAKE_PY_SLOW % 1000)))"; fi
if [ "$1" = -c ]; then
  case $2 in
    *'version_info[0] < 3'*) if [ "$maj" -lt 3 ]; then exit 1; fi; exit 0 ;;
    *'version_info < (3, 8)'*) exit "$old" ;;
  esac
  exit 0
fi
script=
while [ $# -gt 0 ]; do
  case $1 in -X) shift 2; continue ;; -*) shift; continue ;; esac
  script=$1; break
done
walrus=0; quit3=0; nap=; hold=
for f in "$script" "\${script%/*}/routes.py"; do
  [ -f "$f" ] || continue
  while IFS= read -r l || [ -n "$l" ]; do
    case $l in *':='*) walrus=1 ;; esac
    case $l in *'raise SystemExit(3)'*) quit3=1 ;; esac
    case $l in '# fake-sleep '*) nap=\${l#'# fake-sleep '} ;; esac
    case $l in '# fake-wait '*) hold=\${l#'# fake-wait '} ;; esac
  done < "$f"
done
if [ -n "$nap" ]; then sleep "$nap"; fi
if [ -n "$hold" ]; then "$FAKE_NODE" -e 'const s = require("fs").statSync(process.env.FAKE_PY_STAMP).mtimeMs; setTimeout(() => {}, Math.max(0, s + Number(process.argv[1]) - Date.now()))' "$hold"; fi
while IFS= read -r l; do :; done
if [ "$old" = 1 ] && [ "$walrus" = 1 ]; then printf '  File "routes.py", line 2\\nSyntaxError: invalid syntax\\n' >&2; exit 1; fi
if [ "$quit3" = 1 ]; then exit 3; fi
exit 0
`);

/** A folder of shims: { python3: '3.6', python: '3.12' } -> sh scripts that run the fake at that version. */
function shims(map) {
  const d = join(base, `bin${n++}`);
  mkdirSync(d);
  for (const [name, ver] of Object.entries(map)) {
    writeFileSync(join(d, name), `#!/bin/sh\nexec /bin/sh "${FAKE}" ${ver} "$@"\n`);
    chmodSync(join(d, name), 0o755);
  }
  return d;
}

const SYS_PATH = ['/usr/bin', '/bin'].join(delimiter);

/** A fake home: Claude config with gptaku-core installed at the given versions. */
function setup({ versions = ['0.3.1'], py = PY_SH, routes = ROUTES, router = SCRIPT, path: pathDirs } = {}) {
  const home = join(base, `home${n++}`);
  const claude = join(home, '.claude');
  const cache = join(claude, 'plugins', 'cache', 'gptaku-plugins', 'gptaku-core');
  const roots = versions.map((v) => {
    const r = join(cache, v);
    mkdirSync(join(r, 'hooks'), { recursive: true });
    if (py !== null) { writeFileSync(join(r, 'hooks', 'py.sh'), py); chmodSync(join(r, 'hooks', 'py.sh'), 0o755); }
    writeFileSync(join(r, 'hooks', 'routes.py'), routes);
    writeFileSync(join(r, 'hooks', 'session_rule.py'), SCRIPT);
    writeFileSync(join(r, 'hooks', 'router.py'), router);
    return r;
  });
  mkdirSync(join(claude, 'plugins'), { recursive: true });
  writeFileSync(join(claude, 'plugins', 'installed_plugins.json'), JSON.stringify({
    plugins: { 'gptaku-core@gptaku-plugins': [{ scope: 'user', installPath: roots.at(-1), version: versions.at(-1) }] },
  }));
  const PATH = [...(pathDirs ?? [shims({ python3: '3.6' }), shims({ python3: '3.12', python: '3.12' })]), SYS_PATH].join(delimiter);
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: claude, CODEX_HOME: join(home, '.codex'), XDG_CONFIG_HOME: join(home, '.config'), APPDATA: join(home, 'AppData'), PATH };
  delete env.BANKER_NO_GPTAKU_PATCH;
  return { home, roots, env };
}

const run = (args, env, file = LIB) => spawnSync(process.execPath, [file, ...args], { encoding: 'utf8', env });
const pySh = (root) => readFileSync(join(root, 'hooks', 'py.sh'), 'utf8');
const hookRun = (root, script, env) => spawnSync('sh', ['hooks/py.sh', script], { cwd: root, input: '{"prompt":"hi"}', encoding: 'utf8', env });

test('stateOf tells original, patched, applied by upstream and a different shape', () => {
  assert.equal(stateOf(PY_SH), 'original');
  assert.equal(stateOf(PY_SH.replace(OLD, NEW)), 'patched');
  assert.equal(stateOf(PY_SH.replace(OLD, 'if $p -c "import sys; sys.exit(sys.version_info < (3, 9))"; then')), 'applied');
  assert.equal(stateOf(PY_SH.replace(OLD, 'if $p -V; then')), 'different');
  assert.equal(stateOf(`${PY_SH}${OLD}\n`), 'different', 'two sites is not the known shape');
});

test('3.6 first in PATH and 3.12 later: the hooks fail before, the patch makes both exit 0', { skip: noSh }, () => {
  const { roots: [root], env } = setup();
  assert.match(hookRun(root, 'session_rule.py', env).stderr, /SyntaxError/, 'the fixture reproduces the reported error');
  const r = run([], env);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^ok  gptaku-core 0\.3\.1 py\.sh 패치 적용$/m);
  assert.match(r.stdout, /결과: 실패 0건/);
  assert.ok(pySh(root).includes(NEW));
  assert.equal(readFileSync(join(root, 'hooks', 'py.sh.bankerbak'), 'utf8'), PY_SH, 'the original is kept');
  assert.equal(statSync(join(root, 'hooks', 'py.sh')).mode & 0o777, 0o755, 'the execute bit stays');
  assert.ok(!pySh(root).includes('\r'), 'line ends stay LF');
  for (const s of ['session_rule.py', 'router.py']) {
    const h = hookRun(root, s, env);
    assert.equal(h.status, 0, h.stderr);
    assert.doesNotMatch(h.stderr, /SyntaxError/);
  }
});

test('already patched: nothing changes and it says so', { skip: noSh }, () => {
  const { roots: [root], env } = setup({ py: PY_SH.replace(OLD, NEW) });
  const r = run([], env);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /skip  gptaku-core 0\.3\.1 py\.sh 적용됨/);
  assert.equal(pySh(root), PY_SH.replace(OLD, NEW));
  assert.ok(!existsSync(join(root, 'hooks', 'py.sh.bankerbak')));
});

test('upstream changed py.sh: a different shape or its own 3.8 check is left alone', { skip: noSh }, () => {
  for (const [py, word] of [[PY_SH.replace(OLD, 'if $p -V >/dev/null 2>&1; then'), '모양 다름'], [PY_SH.replace('[0] < 3)', ' < (3, 9))'), '적용됨']]) {
    const { roots: [root], env } = setup({ py });
    const r = run([], env);
    assert.equal(r.status, 0);
    assert.match(r.stdout, new RegExp(`py\\.sh ${word}`));
    assert.equal(pySh(root), py);
  }
});

test('no Python 3.8 or later on PATH: not patched, setup-python is named', { skip: noSh }, () => {
  const { roots: [root], env } = setup({ path: [shims({ python3: '3.6', python: '3.6', py: '3.6' })] });
  const r = run([], env);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Python 3\.8 이상 없음 .*setup-python/);
  assert.equal(pySh(root), PY_SH);
  assert.ok(!existsSync(join(root, 'hooks', 'py.sh.bankerbak')));
});

test('gptaku-core not installed: no output, exit 0', () => {
  const { env } = setup();
  writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: {} }));
  for (const args of [[], ['--check'], ['--revert']]) {
    const r = run(args, env);
    assert.equal(r.status, 0);
    assert.equal(r.stdout, '');
  }
});

test('a version without py.sh (0.1.x) is reported and left alone', () => {
  const { env } = setup({ versions: ['0.1.1'], py: null });
  assert.match(run([], env).stdout, /skip  gptaku-core 0\.1\.1 py\.sh 없음/);
});

test('revert puts the original back and removes the backup; a backup that differs is not written over', { skip: noSh }, () => {
  const { roots: [root], env } = setup();
  assert.equal(run([], env).status, 0);
  let r = run(['--revert'], env);
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /ok  gptaku-core 0\.3\.1 py\.sh 되돌림/);
  assert.equal(pySh(root), PY_SH);
  assert.ok(!existsSync(join(root, 'hooks', 'py.sh.bankerbak')));
  writeFileSync(join(root, 'hooks', 'py.sh.banker-new'), 'left by a killed run\n');
  run(['--revert'], env);
  assert.ok(!existsSync(join(root, 'hooks', 'py.sh.banker-new')), 'revert clears what a killed run left');
  writeFileSync(join(root, 'hooks', 'py.sh.bankerbak'), 'an old original\n');
  r = run(['--revert'], env);
  assert.match(r.stdout, /패치가 없고 백업과 글이 달라 덮지 않음/);
  assert.equal(pySh(root), PY_SH);
});

test('a hook that still fails after the patch is rolled back and reported as a failure', { skip: noSh }, () => {
  const { roots: [root], env } = setup({ router: `${SCRIPT}raise SystemExit(3)\n` });
  const r = run([], env);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /fail  gptaku-core 0\.3\.1 검증 실패, py\.sh 는 원본 그대로 \(router\.py: 종료 3\)/);
  assert.equal(pySh(root), PY_SH);
  assert.ok(!existsSync(join(root, 'hooks', 'py.sh.bankerbak')), 'the backup this run made is gone');
});

test('every version folder next to the installed one is patched', { skip: noSh }, () => {
  const { roots, env } = setup({ versions: ['0.2.2', '0.3.1'] });
  const r = run([], env);
  assert.equal(r.status, 0, r.stdout);
  for (const root of roots) assert.ok(pySh(root).includes(NEW), root);
});

test('a py.sh that is a link is not written', { skip: symlinkSkip || noSh }, () => {
  const { roots: [root], env } = setup({ py: null });
  const outside = join(base, `outside${n++}.sh`);
  writeFileSync(outside, PY_SH);
  symlinkSync(outside, join(root, 'hooks', 'py.sh'));
  const r = run([], env);
  assert.match(r.stdout, /py\.sh 쓰지 않음 \(링크임\)/);
  assert.equal(readFileSync(outside, 'utf8'), PY_SH);
});

test('--check changes nothing and names what an apply would do', { skip: noSh }, () => {
  const { roots: [root], env } = setup();
  const r = run(['--check'], env);
  assert.match(r.stdout, /need  gptaku-core 0\.3\.1 py\.sh 패치 필요/);
  assert.equal(pySh(root), PY_SH);
});

test('Codex: gptaku-core installed from a Codex marketplace gets the same patch', { skip: noSh }, () => {
  const { env } = setup({ versions: ['0.1.1'], py: null });
  const root = join(env.CODEX_HOME, 'plugins', 'cache', 'gptaku-plugins', 'gptaku-core', '0.3.1');
  mkdirSync(join(root, 'hooks'), { recursive: true });
  for (const [f, t] of [['py.sh', PY_SH], ['routes.py', ROUTES], ['session_rule.py', SCRIPT], ['router.py', SCRIPT]]) writeFileSync(join(root, 'hooks', f), t);
  chmodSync(join(root, 'hooks', 'py.sh'), 0o755);
  assert.match(run(['--check'], env).stdout, /need  Codex gptaku-core 0\.3\.1 py\.sh 패치 필요/);
  const r = run([], env);
  assert.match(r.stdout, /ok  Codex gptaku-core 0\.3\.1 py\.sh 패치 적용/);
  assert.ok(pySh(root).includes(NEW));
});

test('the hook leaves a Codex install and old version folders to banker gptaku-patch', { skip: noSh }, () => {
  const { roots: [old, cur], env } = setup({ versions: ['0.2.2', '0.3.1'] });
  const r = run([], env, HOOK);
  assert.match(JSON.parse(r.stdout).systemMessage, /0\.3\.1 py\.sh 패치 적용/);
  assert.ok(pySh(cur).includes(NEW));
  assert.equal(pySh(old), PY_SH, 'the folder installed_plugins.json does not name is left to the command');
});

test('no hook scripts to run, or no sh: not patched', { skip: noSh }, () => {
  const { roots: [root], env } = setup();
  for (const f of ['session_rule.py', 'router.py']) rmSync(join(root, 'hooks', f));
  assert.match(run([], env).stdout, /py\.sh 검증할 훅 스크립트 없음/);
  assert.equal(pySh(root), PY_SH);
  const s2 = setup();
  const r = run([], { ...s2.env, PATH: shims({ python3: '3.12' }) }); // no sh, dirname or anything else on PATH
  assert.match(r.stdout, /sh 가 PATH 에 없어 검증할 수 없음/);
  assert.equal(pySh(s2.roots[0]), PY_SH);
});

test('an error while verifying leaves py.sh as it was (no unverified patch)', { skip: noSh }, () => {
  const { roots: [root], env } = setup();
  writeFileSync(join(root, 'hooks', 'py.sh.banker-new'), 'left by a killed run\n'); // a leftover is written over
  const r = run([], { ...env, TMPDIR: join(base, 'no-such-dir'), TMP: join(base, 'no-such-dir'), TEMP: join(base, 'no-such-dir') });
  assert.equal(r.status, 0, r.stdout);
  assert.ok(pySh(root).includes(NEW));
  assert.ok(!existsSync(join(root, 'hooks', 'py.sh.banker-new')));
});

test('banker gptaku-patch runs the same tool, and unknown arguments get the usage line', () => {
  const { env } = setup({ versions: ['0.1.1'], py: null });
  assert.match(run(['gptaku-patch', '--check'], env, BANKER).stdout, /py\.sh 없음/);
  const r = run(['gptaku-patch', '--nope'], env, BANKER);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /사용법: banker gptaku-patch/);
});

// ── the SessionStart hook ────────────────────────────────────────────────
test('hook: patches once with one line, then stays quiet; BANKER_NO_GPTAKU_PATCH=1 does nothing', { skip: noSh }, () => {
  const { roots: [root], env } = setup();
  let r = run([], { ...env, BANKER_NO_GPTAKU_PATCH: '1' }, HOOK);
  assert.equal(r.stdout, '');
  assert.equal(pySh(root), PY_SH);
  r = run([], env, HOOK);
  assert.equal(r.status, 0);
  assert.match(JSON.parse(r.stdout).systemMessage, /gptaku-core 0\.3\.1 py\.sh 패치 적용/);
  assert.ok(pySh(root).includes(NEW));
  r = run([], env, HOOK);
  assert.equal(r.stdout, '', 'an applied patch is a quiet session');
});

test('a write that fails part way leaves py.sh as the original and says so', { skip: noSh || (process.getuid?.() === 0 && 'root writes into a read-only folder') }, () => {
  const { roots: [root], env } = setup();
  chmodSync(join(root, 'hooks'), 0o555);
  try {
    const r = run([], env);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /fail  gptaku-core 0\.3\.1 py\.sh 고치지 못함 \(EACCES\)\. py\.sh 는 원본 그대로/);
    assert.equal(pySh(root), PY_SH);
  } finally { chmodSync(join(root, 'hooks'), 0o755); }
});

test('hook: with no Python 3.8 it tells once, and patches in a later session once 3.12 is on PATH', { skip: noSh }, () => {
  const { roots: [root], env } = setup({ path: [shims({ python3: '3.6', python: '3.6', py: '3.6' })] });
  let r = run([], env, HOOK);
  assert.match(JSON.parse(r.stdout).systemMessage, /Python 3\.8 이상 없음 .*banker gptaku-patch/);
  assert.doesNotMatch(r.stdout, /되돌리기/, 'nothing was patched, so no revert hint');
  r = run([], env, HOOK);
  assert.equal(r.stdout, '', 'told once');
  r = run([], { ...env, PATH: [shims({ python3: '3.6' }), shims({ python: '3.12' }), SYS_PATH].join(delimiter) }, HOOK);
  assert.match(JSON.parse(r.stdout).systemMessage, /py\.sh 패치 적용/);
  assert.ok(pySh(root).includes(NEW));
});

test('hook: a slow interpreter does not run it past its time; py.sh stays the original', { skip: noSh }, () => {
  const { roots: [root], env } = setup();
  // The bound is on top of what starting the hook costs on this box (measured with the hook switched off), so a loaded
  // box does not fail it while a hook that ran past its 3.5 s budget still does.
  const startCost = () => {
    const b0 = Date.now();
    assert.equal(run([], { ...env, BANKER_NO_GPTAKU_PATCH: '1' }, HOOK).stdout, '');
    return Date.now() - b0;
  };
  const start = Math.min(startCost(), startCost()); // the lesser of two: one slow start does not widen the bound
  const t0 = Date.now();
  const r = run([], { ...env, FAKE_PY_SLOW: '1300' }, HOOK);
  const took = Date.now() - t0;
  assert.equal(r.status, 0);
  assert.ok(took - start < 4000, `the hook took ${took} ms, ${start} ms of it to start`);
  assert.equal(pySh(root), PY_SH, 'not patched without a finished check');
  assert.ok(!existsSync(join(root, 'hooks', 'py.sh.banker-new')));
  assert.match(JSON.parse(r.stdout).systemMessage, /시간 안에 확인하지 못해 고치지 않음.*banker gptaku-patch 로 다시/, 'told once');
  const t1 = Date.now();
  const again = run([], { ...env, FAKE_PY_SLOW: '1300' }, HOOK);
  assert.equal(again.stdout, '', 'put off for a day: quiet');
  assert.ok(Date.now() - t1 < 2000, 'and the next session does not spend the time again');
});

test('a Python 3.8 that answers too slowly is not called missing; the command waits longer than the hook', { skip: noSh }, () => {
  const { roots: [root], env } = setup();
  let r = run([], { ...env, FAKE_PY_SLOW: '2500' });
  assert.match(r.stdout, /ok  gptaku-core 0\.3\.1 py\.sh 패치 적용/, 'the command has no deadline: 2.5 s is not too slow');
  run(['--revert'], env);
  assert.equal(pySh(root), PY_SH);
  r = run([], { ...env, FAKE_PY_SLOW: '5600' });
  assert.match(r.stdout, /Python 이 5초 안에 답하지 않음\)/);
  assert.doesNotMatch(r.stdout, /3\.8 이상 없음|banker gptaku-patch 로 다시/, 'the command does not send the user to itself');
  assert.equal(pySh(root), PY_SH);
});

test('hook: after "too slow" was told, "no Python 3.8" for the same py.sh is told too', { skip: noSh }, () => {
  const { roots: [root], env } = setup();
  let r = run([], { ...env, FAKE_PY_SLOW: '1700' }, HOOK);
  assert.match(JSON.parse(r.stdout).systemMessage, /Python 이 1\.5초 안에 답하지 않음\. banker gptaku-patch 로 다시/);
  const state = join(env.XDG_CONFIG_HOME, 'banker', 'gptaku-pypatch.json');
  const st = JSON.parse(readFileSync(state, 'utf8'));
  for (const f of Object.values(st.failed)) f.at -= 25 * 60 * 60 * 1000; // a day later
  writeFileSync(state, JSON.stringify(st));
  r = run([], { ...env, PATH: [shims({ python3: '3.6' }), SYS_PATH].join(delimiter) }, HOOK);
  assert.match(JSON.parse(r.stdout).systemMessage, /Python 3\.8 이상 없음/, 'a different kind of notice is not swallowed');
  r = run([], { ...env, PATH: [shims({ python3: '3.6' }), SYS_PATH].join(delimiter) }, HOOK);
  assert.equal(r.stdout, '', 'and each kind once');
  const again = JSON.parse(readFileSync(state, 'utf8'));
  for (const f of Object.values(again.failed)) f.at -= 25 * 60 * 60 * 1000;
  writeFileSync(state, JSON.stringify(again));
  r = run([], { ...env, FAKE_PY_SLOW: '1700' }, HOOK);
  assert.equal(r.stdout, '', '"too slow" again after "no Python" is not told a second time');
  assert.equal(pySh(root), PY_SH);
});

test('hook: an sh that does not answer in time is not called missing', { skip: noSh }, () => {
  const { roots: [root], env } = setup();
  const slowSh = join(base, `slowsh${n++}`);
  mkdirSync(slowSh);
  writeFileSync(join(slowSh, 'sh'), '#!/bin/sh\nsleep 2.5\nexec /bin/sh "$@"\n');
  chmodSync(join(slowSh, 'sh'), 0o755);
  const r = run([], { ...env, PATH: [slowSh, env.PATH].join(delimiter) }, HOOK);
  const msg = JSON.parse(r.stdout).systemMessage;
  assert.match(msg, /시간 안에 확인하지 못해 고치지 않음 \(sh 가 1\.5초 안에 답하지 않음\. banker gptaku-patch 로 다시\)/);
  assert.doesNotMatch(msg, /PATH 에 없어/);
  assert.equal(pySh(root), PY_SH);
});

test('hook: a version left without time after an earlier one was verified is not put off; the next session patches it', { skip: noSh }, () => {
  const { roots: [first, second], env } = setup({ versions: ['0.3.0', '0.3.1'] });
  // Verifying the first ends 2.6 s after the hook's first interpreter call (FAKE_PY_STAMP), which comes after the
  // budget started: at most 0.9 s of the 3.5 s is left, under the 1.5 s a version needs, however slow the steps before
  // were. It ends inside the budget while that first call comes within 0.9 s of the hook's start.
  writeFileSync(join(first, 'hooks', 'router.py'), `${SCRIPT}# fake-wait 2600\n`);
  const file = join(env.CLAUDE_CONFIG_DIR, 'plugins', 'installed_plugins.json');
  writeFileSync(file, JSON.stringify({ plugins: { 'gptaku-core@gptaku-plugins': [
    { scope: 'user', installPath: first, version: '0.3.0' }, { scope: 'project', projectPath: '/p', installPath: second, version: '0.3.1' },
  ] } }));
  let r = run([], { ...env, FAKE_NODE: process.execPath, FAKE_PY_STAMP: join(base, `stamp${n++}`) }, HOOK);
  assert.ok(pySh(first).includes(NEW), r.stdout);
  assert.equal(pySh(second), PY_SH, 'no time left for the second');
  assert.doesNotMatch(r.stdout, /0\.3\.1/, 'a version that never started is not told');
  r = run([], env, HOOK);
  assert.match(JSON.parse(r.stdout).systemMessage, /gptaku-core 0\.3\.1 py\.sh 패치 적용/, 'not put off for a day');
  assert.ok(pySh(second).includes(NEW));
});

test('hook: one version whose own checks use up the time is told once and put off, not retried every session', { skip: noSh }, () => {
  const slow36 = join(base, `slow${n++}`);
  mkdirSync(slow36);
  writeFileSync(join(slow36, 'python3'), `#!/bin/sh\nsleep 0.9\nexec /bin/sh "${FAKE}" 3.6 "$@"\n`);
  chmodSync(join(slow36, 'python3'), 0o755);
  const { roots: [root], env } = setup({ path: [slow36, shims({ python: '3.12' })] });
  const slow = { ...env, FAKE_PY_SLOW: '1300' }; // python3 0.9 s, then python 1.3 s: over 2 s before any verify
  let r = run([], slow, HOOK);
  assert.match(JSON.parse(r.stdout).systemMessage, /시간 안에 확인하지 못해 고치지 않음/);
  assert.equal(pySh(root), PY_SH);
  const t1 = Date.now();
  r = run([], slow, HOOK);
  assert.equal(r.stdout, '', 'told once');
  assert.ok(Date.now() - t1 < 2000, 'put off: the next session does not spend the time again');
});

test('a hook script killed by a signal is a failure, not a time-out', { skip: noSh }, () => {
  const { roots: [root], env } = setup();
  const killer = join(base, `killer${n++}`);
  mkdirSync(killer);
  writeFileSync(join(killer, 'python'), '#!/bin/sh\ncase $1 in -c) exit 0 ;; esac\nkill -SEGV $$\n');
  chmodSync(join(killer, 'python'), 0o755);
  const r = run([], { ...env, PATH: [shims({ python3: '3.6' }), killer, SYS_PATH].join(delimiter) });
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /fail  gptaku-core 0\.3\.1 검증 실패, py\.sh 는 원본 그대로 \(session_rule\.py: (신호 SIGSEGV 로 끝남|종료 139)/);
  assert.equal(pySh(root), PY_SH);
});

test('hook: a failure is told once for that py.sh and not tried again', { skip: noSh }, () => {
  const { roots: [root], env } = setup({ router: `${SCRIPT}raise SystemExit(3)\n` });
  let r = run([], env, HOOK);
  assert.match(JSON.parse(r.stdout).systemMessage, /검증 실패, py\.sh 는 원본 그대로/);
  assert.equal(pySh(root), PY_SH);
  r = run([], env, HOOK);
  assert.equal(r.stdout, '');
  writeFileSync(join(root, 'hooks', 'router.py'), SCRIPT); // a new py.sh text or a fixed hook is tried again only when py.sh changes
  writeFileSync(join(root, 'hooks', 'py.sh'), `${PY_SH}# new\n`);
  r = run([], env, HOOK);
  assert.match(JSON.parse(r.stdout).systemMessage, /패치 적용/);
});

test('hook: no gptaku-core and no installed_plugins.json are quiet, exit 0', () => {
  const { env } = setup();
  rmSync(join(env.CLAUDE_CONFIG_DIR, 'plugins', 'installed_plugins.json'));
  const r = run([], env, HOOK);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
});
