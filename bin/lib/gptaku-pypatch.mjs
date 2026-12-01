#!/usr/bin/env node
/**
 * gptaku-core 의 hooks/py.sh 가 Python 3.8 이상을 고르게 하는 패치.
 *
 *   banker gptaku-patch            설치된 gptaku-core 판마다 적용하고 검증
 *   banker gptaku-patch --check    진단만 (아무것도 바꾸지 않음)
 *   banker gptaku-patch --revert   되돌림
 *   (같은 일: node bin/lib/gptaku-pypatch.mjs [--check | --revert])
 *
 * gptaku-core 0.2.2 부터 훅은 `sh "${CLAUDE_PLUGIN_ROOT}/hooks/py.sh" <script>` 로 돈다. py.sh 는 python3, python, py -3
 * 순서로 major 버전이 3 이상인지만 본다. RHEL8, Rocky8 의 /usr/bin/python3 는 3.6 이라 PATH 에서 먼저 잡히고,
 * hooks/routes.py 의 := 때문에 SessionStart, UserPromptSubmit 훅이 SyntaxError 로 실패한다.
 * 이 패치는 그 검사를 `sys.version_info < (3, 8)` 로 바꿔 3.8 이상인 첫 후보를 고르게 한다.
 *
 * 대상: Claude Code(installed_plugins.json 의 gptaku-core@* 설치 폴더와 같은 gptaku-core 폴더 아래의 다른 판),
 * Codex(<CODEX_HOME>/plugins/cache/<마켓>/gptaku-core/<판>. gptaku-core 0.3.0 부터 같은 hooks.json 과 py.sh 로 Codex 에
 * 설치된다). Codex 의 훅 명령 글은 바뀌지 않아 /hooks 신뢰도 그대로다.
 *
 * 규칙
 *   - 바꿀 글이 정확히 한 번 있을 때만 고친다. 이미 (3, 8) 이상을 검사하면 "적용됨", 그 밖은 "모양 다름" 으로 알리기만 한다.
 *   - py.sh 는 일반 파일이어야 한다(링크면 고치지 않는다). 백업 자리와 임시 파일 자리도 링크면 쓰지 않는다.
 *   - 같은 후보(python3, python, py -3) 가운데 3.8 이상이 없거나, 검증할 sh 나 훅 스크립트가 없으면 고치지 않는다.
 *   - 새 글을 같은 폴더의 py.sh.banker-new 에 쓰고 `sh hooks/py.sh.banker-new session_rule.py`, `router.py` 로 검증한다
 *     (py.sh 는 자기 폴더에서 스크립트를 찾는다). 종료 0 이고 stderr 에 SyntaxError 가 없을 때만 py.sh 로 rename 한다.
 *     그래서 어느 순간에 끊겨도 py.sh 는 원본이거나 검증된 글이다. 실패하면 py.sh 는 원본 그대로 실패로 알린다.
 *   - 원본은 py.sh.bankerbak(같은 권한). 이미 있으면 덮지 않는다. 글자 바꾸기만 하고 줄 끝과 실행 권한은 그대로다.
 *   - 되돌리기는 바꾼 글만 원래 글로 되바꾸고, 그 결과가 백업과 같으면 백업을 지운다.
 * 로컬 파일만 읽고 쓴다. 네트워크는 쓰지 않는다.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { randomHex } from './telemetry-config.mjs';

export const OLD = 'if $p -c "import sys; sys.exit(sys.version_info[0] < 3)" </dev/null >/dev/null 2>&1; then';
export const NEW = 'if $p -c "import sys; sys.exit(sys.version_info < (3, 8))" </dev/null >/dev/null 2>&1; then';
const HAS_NEW_CHECK = /sys\.version_info\s*<\s*\(\s*3\s*,\s*(?:[89]|[1-9]\d)\s*\)/;
const BAK = '.bankerbak';
const TMP = '.banker-new';
const CANDIDATES = [['python3'], ['python'], ['py', '-3']];
const SCRIPTS = ['session_rule.py', 'router.py'];
// 한 번의 실행 상한. 훅(기한 있음)은 짧게, 명령(기한 없음)은 느린 PC 를 생각해 길게.
const CAP = { hook: { probe: 1500, verify: 3000, sh: 1500 }, cli: { probe: 5000, verify: 15000, sh: 5000 } };
const caps = (deadline) => (deadline ? CAP.hook : CAP.cli);
const TIMED_OUT = '시간 초과';

// ── 시간 ─────────────────────────────────────────────────────────────────
/** 남은 시간 안의 timeout. deadline(절대 시각 ms)이 없으면 cap 그대로. */
const within = (deadline, cap) => (deadline ? Math.max(1, Math.min(cap, deadline - Date.now())) : cap);
const late = (deadline, need) => Boolean(deadline) && deadline - Date.now() < need;

// ── 대상 ─────────────────────────────────────────────────────────────────
export function claudeConfigDir(env = process.env) {
  return env.CLAUDE_CONFIG_DIR ? path.resolve(env.CLAUDE_CONFIG_DIR) : path.join(os.homedir(), '.claude');
}
const codexHome = (env) => (env.CODEX_HOME ? path.resolve(env.CODEX_HOME) : path.join(os.homedir(), '.codex'));

const readText = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const listDir = (p) => { try { return fs.readdirSync(p); } catch { return []; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const subDirs = (p) => listDir(p).map((v) => path.join(p, v)).filter(isDir);

/** installed_plugins.json 의 gptaku-core@* 항목들의 설치 폴더(있는 폴더만). */
export function installPaths(env = process.env) {
  let j;
  try { j = JSON.parse(readText(path.join(claudeConfigDir(env), 'plugins', 'installed_plugins.json'))); } catch { return []; }
  const plugins = j?.plugins && typeof j.plugins === 'object' ? j.plugins : {};
  return Object.entries(plugins).filter(([id, list]) => /^gptaku-core@/.test(id) && Array.isArray(list))
    .flatMap(([, list]) => list.map((e) => e?.installPath).filter((p) => typeof p === 'string' && isDir(p)).map((p) => path.resolve(p)));
}

/**
 * 고칠 판 폴더들: [{ root, host }]. host 는 claude | codex.
 * installedOnly 면 installed_plugins.json 의 설치 폴더만(SessionStart 훅). 아니면 같은 gptaku-core 폴더 아래의 다른 판과
 * Codex 설치본도.
 */
export function targets(env = process.env, { installedOnly = false } = {}) {
  const claude = new Set(installPaths(env));
  if (!installedOnly) {
    for (const r of [...claude]) if (path.basename(path.dirname(r)) === 'gptaku-core') for (const d of subDirs(path.dirname(r))) claude.add(d);
  }
  const codexCache = path.join(codexHome(env), 'plugins', 'cache');
  const codex = installedOnly ? [] : subDirs(codexCache).flatMap((m) => subDirs(path.join(m, 'gptaku-core')));
  return [...[...claude].sort().map((root) => ({ root, host: 'claude' })), ...codex.sort().map((root) => ({ root, host: 'codex' }))];
}

// ── 파일 상태 ─────────────────────────────────────────────────────────────
const count = (s, x) => s.split(x).length - 1;

/** 글의 상태: original | patched | applied(다른 글로 3.8 이상을 이미 검사) | different */
export function stateOf(src) {
  const o = count(src, OLD);
  const n = count(src, NEW);
  if (o === 1 && n === 0) return 'original';
  if (o === 0 && n === 1) return 'patched';
  return o === 0 && HAS_NEW_CHECK.test(src) ? 'applied' : 'different';
}

/** 쓸 수 없는 까닭, 쓸 수 있거나 없는 파일이면 null. 링크는 받지 않는다. */
export function whyNot(p) {
  let l;
  try { l = fs.lstatSync(p, { throwIfNoEntry: false }); } catch (e) { return `읽지 못함 (${e.code})`; }
  if (!l) return null;
  if (l.isSymbolicLink()) return '링크임';
  return l.isFile() ? null : '일반 파일이 아님';
}

/** { root, host, ver, file, bak, tmp, state, src, why } state: missing | unsafe | original | patched | applied | different */
export function survey({ root, host = 'claude' }) {
  const file = path.join(root, 'hooks', 'py.sh');
  const x = { root, host, ver: path.basename(root), file, bak: file + BAK, tmp: file + TMP };
  const bad = [file, x.bak, x.tmp].map(whyNot).find(Boolean);
  if (bad) return { ...x, state: 'unsafe', why: bad };
  const src = readText(file);
  if (src === null) return { ...x, state: 'missing' };
  return { ...x, src, state: stateOf(src) };
}

// ── 쓰기 ─────────────────────────────────────────────────────────────────
/** 같은 폴더의 새 임시 파일에 쓰고 rename. 권한은 mode(없으면 원래 파일의 권한). */
export function writeKeepMode(p, data, mode = fs.existsSync(p) ? fs.statSync(p).mode & 0o7777 : 0o644) {
  // 이름에 난수: Windows 의 wx 는 끊어진 링크를 따라가므로 미리 알 수 있는 이름이면 링크를 심어 둘 수 있다.
  const tmp = `${p}.${process.pid}.${randomHex()}.tmp`;
  const fd = fs.openSync(tmp, 'wx', mode);
  try { fs.writeFileSync(fd, data); } finally { fs.closeSync(fd); }
  try { fs.chmodSync(tmp, mode); fs.renameSync(tmp, p); } catch (e) { try { fs.unlinkSync(tmp); } catch { /* 없음 */ } throw e; }
}

// ── Python, sh, 검증 ──────────────────────────────────────────────────────
/** py.sh 와 같은 후보 가운데 3.8 이상: ok(있음) | slow(없는데 시간 안에 답하지 않은 후보가 있음) | none */
export function pythonState(env = process.env, deadline = 0) {
  let slow = false;
  for (const [cmd, ...pre] of CANDIDATES) {
    const r = spawnSync(cmd, [...pre, '-c', 'import sys; sys.exit(sys.version_info < (3, 8))'],
      { env, stdio: 'ignore', timeout: within(deadline, caps(deadline).probe), windowsHide: true });
    if (!r.error && r.status === 0) return 'ok';
    if (r.error?.code === 'ETIMEDOUT') slow = true;
  }
  return slow ? 'slow' : 'none';
}

export const hasPython38 = (env = process.env, deadline = 0) => pythonState(env, deadline) === 'ok';

/** sh 를 띄울 수 있는지: ok | slow(시간 안에 답하지 않음) | none. Windows 의 cmd, PowerShell 에서는 PATH 에 없을 수 있다. */
export function shState(env = process.env, deadline = 0) {
  const r = spawnSync('sh', ['-c', 'exit 0'], { env, stdio: 'ignore', timeout: within(deadline, caps(deadline).sh), windowsHide: true });
  if (r.error?.code === 'ETIMEDOUT') return 'slow';
  return !r.error && r.status === 0 ? 'ok' : 'none';
}

export const hasSh = (env = process.env, deadline = 0) => shState(env, deadline) === 'ok';

/** 판 폴더에서 훅 스크립트를 sh <shRel> 로 돌린다. 실패한 까닭들, 통과면 []. */
export function verify(root, env = process.env, shRel = 'hooks/py.sh', deadline = 0) {
  const input = JSON.stringify({ hook_event_name: 'x', prompt: 'hello', session_id: 't', cwd: os.tmpdir() });
  return SCRIPTS.filter((s) => fs.existsSync(path.join(root, 'hooks', s))).flatMap((s) => {
    const r = spawnSync('sh', [shRel, s], {
      cwd: root, input, encoding: 'utf8', timeout: within(deadline, caps(deadline).verify), windowsHide: true, env: { ...env, CLAUDE_PLUGIN_ROOT: root },
    });
    // 시간 제한에 걸린 것만 시간 초과다. 다른 신호(SIGSEGV 등)로 죽은 것은 실패다.
    if (r.error?.code === 'ETIMEDOUT') return [`${s}: ${TIMED_OUT}`];
    if (r.error) return [`${s}: 실행하지 못함 (${r.error.code || r.error.message})`];
    if (r.signal) return [`${s}: 신호 ${r.signal} 로 끝남`];
    if (r.status !== 0) return [`${s}: 종료 ${r.status}`];
    return /SyntaxError/.test(r.stderr || '') ? [`${s}: SyntaxError`] : [];
  });
}

// ── 적용 ─────────────────────────────────────────────────────────────────
const line = (kind, x, what) => `${kind}  ${x.host === 'codex' ? 'Codex ' : ''}gptaku-core ${x.ver} ${what}`;

// 고치지 않고 알리기만 하는 상태의 문구.
const SKIP_WORD = (x) => ({
  missing: 'py.sh 없음', unsafe: `py.sh 쓰지 않음 (${x.why})`, patched: 'py.sh 적용됨', applied: 'py.sh 적용됨', different: 'py.sh 모양 다름',
}[x.state]);

const NO_PYTHON = 'py.sh Python 3.8 이상 없음 (python3, python, py -3 에서 찾지 못함. setup-python 으로 설치한 뒤 banker gptaku-patch)';
// 시간 안에 끝내지 못한 경우. 훅은 이 문구로 시작하는 결과를 하루 미루고 한 번 알린다.
export const DEFERRED = 'py.sh 시간 안에 확인하지 못해 고치지 않음';
// 훅에서는 시간 제한 없는 명령으로 다시 하라고 안내한다. 명령에서는 그 명령 자신이라 안내하지 않는다.
const again = (deadline) => (deadline ? '. banker gptaku-patch 로 다시' : '');
const slowPython = (deadline) => `${DEFERRED} (Python 이 ${caps(deadline).probe / 1000}초 안에 답하지 않음${again(deadline)})`;
// 훅의 남은 시간이 모자라 시작하지 않은 경우. 앞 판이 검증에 시간을 썼으면 훅은 미루지 않고 다음 세션에 바로 다시
// 하고, 그 밖(이 판의 확인만으로 시간이 갔음)은 느린 PC 로 보고 하루 미룬다.
export const SHORT_OF_TIME = '훅 시간이 모자람';

/** 고칠 수 없는 환경이면 그 문구, 고칠 수 있으면 null. 훅 스크립트, sh, Python 순서로 본다. */
function blocker(x, probe, sh, deadline = 0) {
  if (!SCRIPTS.some((s) => fs.existsSync(path.join(x.root, 'hooks', s)))) return 'py.sh 검증할 훅 스크립트 없음 (session_rule.py, router.py)';
  const s = sh();
  if (s === 'slow') return `${DEFERRED} (sh 가 ${caps(deadline).sh / 1000}초 안에 답하지 않음${again(deadline)})`;
  if (s !== 'ok') return 'py.sh sh 가 PATH 에 없어 검증할 수 없음';
  return { ok: null, slow: slowPython(deadline), none: NO_PYTHON }[probe()];
}

/** 지금 고치지 않을 까닭(알릴 문구), 고칠 수 있으면 null. */
function notNow(x, env, opts, deadline) {
  const probe = opts.probe || (() => pythonState(env, deadline));
  const sh = opts.sh || (() => shState(env, deadline));
  const why = SKIP_WORD(x) || blocker(x, probe, sh, deadline);
  if (why) return why;
  return late(deadline, 1500) ? `${DEFERRED} (${SHORT_OF_TIME}${again(deadline)})` : null;
}

/**
 * 판 하나. { kind: ok | skip | fail, text, noPython?, tried? }. tried: 새 글을 써서 검증까지 갔음(시간을 썼음).
 * probe, sh: 한 번만 재도록 호출부가 넘기는 함수. deadline: 이 시각까지 끝내야 함(0 이면 제한 없음).
 */
export function applyOne(x, env = process.env, opts = {}) {
  const say = (kind, what, extra = {}) => ({ kind, text: line(kind, x, what), ...extra });
  const deadline = opts.deadline || 0;
  const stop = notNow(x, env, opts, deadline);
  if (stop) return say('skip', stop, { noPython: stop === NO_PYTHON });
  try { return { ...swapIn(x, env, deadline, say), tried: true }; } catch (e) {
    try { fs.unlinkSync(x.tmp); } catch { /* 없음 */ }
    return say('fail', `py.sh 고치지 못함 (${e.code || e.message}). py.sh 는 원본 그대로`, { tried: true });
  }
}

/** 새 글을 py.sh.banker-new 에 쓰고 검증한 뒤에만 py.sh 로 바꾼다. */
function swapIn(x, env, deadline, say) {
  const mode = fs.statSync(x.file).mode & 0o7777;
  writeKeepMode(x.tmp, x.src.replace(OLD, () => NEW), mode);
  const bad = verify(x.root, env, `hooks/py.sh${TMP}`, deadline);
  if (bad.some((b) => b.endsWith(TIMED_OUT))) { fs.unlinkSync(x.tmp); return say('skip', `${DEFERRED} (${bad.join(', ')}${again(deadline)})`); }
  if (bad.length) { fs.unlinkSync(x.tmp); return say('fail', `검증 실패, py.sh 는 원본 그대로 (${bad.join(', ')})`); }
  if (readText(x.file) !== x.src) { fs.unlinkSync(x.tmp); return say('skip', 'py.sh 가 그 사이 바뀜. 다음에 다시 봄'); }
  if (!fs.existsSync(x.bak)) writeKeepMode(x.bak, x.src, mode);
  fs.renameSync(x.tmp, x.file);
  return say('ok', 'py.sh 패치 적용');
}

function checkOne(x, env, probe, sh) {
  if (SKIP_WORD(x)) return line('skip', x, SKIP_WORD(x));
  const why = blocker(x, probe, sh);
  return line('need', x, why ? `py.sh 패치 필요, 지금은 고칠 수 없음: ${why.replace(/^py\.sh /, '')}` : 'py.sh 패치 필요');
}

// ── 되돌리기 ─────────────────────────────────────────────────────────────
export function revertOne(x) {
  const say = (kind, what) => ({ kind, text: line(kind, x, what) });
  if (x.state === 'unsafe') return say('fail', `되돌리지 않음 (${x.why})`);
  // 끊긴 실행이 남긴 임시 파일. survey 가 링크와 일반 파일 아닌 것을 이미 걸렀다.
  if (fs.existsSync(x.tmp)) fs.unlinkSync(x.tmp);
  const bak = fs.existsSync(x.bak) ? readText(x.bak) : null;
  if (x.state === 'patched') {
    const orig = x.src.replace(NEW, () => OLD);
    writeKeepMode(x.file, orig);
    if (bak === orig) fs.unlinkSync(x.bak);
    return say('ok', bak === null || bak === orig ? 'py.sh 되돌림' : `py.sh 되돌림. 백업은 지금 글과 달라 남김: ${x.bak}`);
  }
  if (bak === null) return say('none', 'py.sh 되돌릴 것 없음');
  if (bak === x.src) { fs.unlinkSync(x.bak); return say('ok', 'py.sh 이미 원본. 백업 정리'); }
  return say('skip', `py.sh 에 패치가 없고 백업과 글이 달라 덮지 않음: ${x.bak}`);
}

function safeRevert(x) {
  try { return revertOne(x); } catch (e) { return { kind: 'fail', text: line('fail', x, `되돌리지 못함 (${e.code || e.message})`) }; }
}

// ── 명령 ─────────────────────────────────────────────────────────────────
const USAGE = '사용법: banker gptaku-patch [--check | --revert]';

/** 한 번만 재는 함수. */
const once = (f) => { let v; let done = false; return () => (done ? v : ((done = true), (v = f()))); };

/** mode: apply | check | revert. { results: [{ kind, text }], fail } */
export function runAll(mode, env = process.env, opts = {}) {
  const items = targets(env, opts).map(survey);
  const probe = once(() => pythonState(env, opts.deadline));
  const sh = once(() => shState(env, opts.deadline));
  const one = {
    check: (x) => ({ kind: 'check', text: checkOne(x, env, probe, sh) }),
    revert: safeRevert,
    apply: (x) => applyOne(x, env, { probe, sh, deadline: opts.deadline }),
  }[mode];
  const results = items.map(one);
  return { results, fail: results.filter((r) => r.kind === 'fail').length };
}

const MODES = new Map([[undefined, 'apply'], ['--check', 'check'], ['--revert', 'revert']]);

/** 종료 코드를 돌려준다. gptaku-core 가 없으면 아무것도 찍지 않고 0. */
export function main(argv = process.argv.slice(2), env = process.env) {
  const mode = argv.length <= 1 ? MODES.get(argv[0]) : undefined;
  if (!mode) { console.log(USAGE); return argv[0] === '--help' ? 0 : 1; }
  const { results, fail } = runAll(mode, env);
  for (const r of results) console.log(r.text);
  if (results.length) console.log(`결과: 실패 ${fail}건`);
  return fail ? 1 : 0;
}

const ranAs = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url))) process.exitCode = main();
