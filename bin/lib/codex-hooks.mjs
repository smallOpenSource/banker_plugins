/*
 * banker 의 Codex 훅 설치. Claude Code 는 플러그인의 hooks/hooks.json 을 바로 읽지만 Codex 는
 * <CODEX_HOME>/hooks.json 만 읽고, 새 훅은 사용자가 신뢰해야 돈다("Hooks need review", /hooks).
 *
 * - 훅 스크립트와 그 의존 파일을 <CODEX_HOME>/hooks-custom/banker/ 에 패키지와 같은 배치로 복사하고, 훅은 그 사본을
 *   돌린다. Codex 는 신뢰한 훅을 샌드박스 밖에서 돌리므로, 작업 폴더 안의 파일을 가리키지 않게 하기 위해서다.
 * - 묶음은 각 이벤트의 맨 뒤에 더한다. Codex 는 신뢰를 <hooks.json>:<이벤트>:<묶음 번호>:<항목 번호> 로 기록해, 앞에
 *   끼우면 OMX 훅의 번호가 밀려 다시 신뢰해야 한다. 빼기는 우리 항목만, 낡은 명령은 같은 자리에서 고친다.
 * - Windows 의 Codex 는 훅 명령을 PowerShell 로 돌린다(Codex 0.160.1 실측): `& '<node>' -e '<검사>' '<스크립트>' 인자`.
 *   검사(hookGuard)는 스크립트의 실제 경로가 임시 폴더나 세션 폴더 아래면 돌리지 않는다.
 * - hooks.json 이 링크이거나 JSON 객체가 아니거나 "없음" 말고 다른 이유로 확인할 수 없으면 바꾸지 않는다. 바꿀 때마다
 *   직전 내용을 hooks.json.banker.bak 에 둔다. smart-compact 의 codex-gate.mjs 와 같은 규칙이다.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { removeFile, removeTree } from './remove-tree.mjs';

// 훅마다 이벤트, 스크립트(패키지 기준 경로), 인자, 도구 이름 matcher(있으면 그 도구 호출 뒤에만 돈다).
export const HOOKS = {
  update: { event: 'SessionStart', script: 'hooks/update-notify.mjs', args: ['--codex'] },
  count: { event: 'Stop', script: 'hooks/telemetry-count-codex.mjs', args: [] },
  ralph: { event: 'Stop', script: 'hooks/ralph-continue-codex.mjs', args: [] },
  obsidize: { event: 'PostToolUse', script: 'hooks/obsidize-hook.mjs', args: ['--codex'], matcher: 'Bash' },
};
// 사본으로 옮길 파일(훅 스크립트와 그 의존 파일). 상대 경로를 그대로 둬 '../bin/lib/...' 가져오기가 맞는다.
export const PAYLOAD = [
  '.claude-plugin/plugin.json',
  'bin/lib/telemetry-config.mjs',
  'bin/lib/codex-routes.mjs',
  'bin/lib/codex-names.mjs',
  'bin/lib/skill-names.json',
  'bin/lib/remove-tree.mjs',
  'hooks/update-notify.mjs',
  'hooks/update-fetch.mjs',
  'hooks/update-checkin.mjs',
  'hooks/telemetry-count-codex.mjs',
  'hooks/obsidize-hook.mjs',
  'skills/obsidizer/obsidize.mjs',
  'hooks/ralph-continue-codex.mjs',
  'codex/skills/ralph/scripts/ralph-state.mjs',
  'codex/skills/ralph/scripts/gate-evidence.mjs',
  'codex/skills/ralph/scripts/remove-tree.mjs',
  'codex/skills/ralph/scripts/run-folder.mjs',
  'skills/ultra-chain/references/chain-answer.mjs',
];
// ralph: the Codex ralph keeps its turn going until its run ends (as the OMC ralph's Stop hook does in Claude Code), and
// holds ultra-chain's last answer against its final.md.
export const DEFAULT_HOOKS = ['update', 'count', 'ralph'];

// Codex 처럼 상대 경로 CODEX_HOME 은 지금 폴더 기준으로 푼다.
export function codexPaths(env = process.env) {
  const home = env.CODEX_HOME ? path.resolve(env.CODEX_HOME) : path.join(os.homedir(), '.codex');
  return { home, hooks: path.join(home, 'hooks.json'), backup: path.join(home, 'hooks.json.banker.bak'), dir: path.join(home, 'hooks-custom', 'banker') };
}

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

// 임시 파일은 난수 이름과 wx: 남이 미리 심은 같은 이름의 파일이나 링크를 따라가지 않는다.
function writeAtomic(file, data) {
  const tmp = `${file}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, data, { flag: 'wx' });
    const mode = modeOf(file);
    if (mode !== null) fs.chmodSync(tmp, mode);
    fs.renameSync(tmp, file);
  } catch (e) {
    removeFile(tmp);
    throw e;
  }
}

function modeOf(file) {
  try {
    const st = fs.lstatSync(file);
    return st.isFile() ? st.mode & 0o7777 : null;
  } catch {
    return null;
  }
}

// 명령 글. POSIX 는 큰따옴표, 셸이 그 안에서 읽는 글자는 거부. Windows 는 PowerShell 호출 연산자와 작은따옴표.
// guard 가 있으면 node -e <guard> <스크립트> 인자 꼴(guard 는 큰따옴표, $, 백틱, 백슬래시가 없는 고정 글).
export function formatCommand(node, script, args, win = process.platform === 'win32', guard = '') {
  const all = [node, script, ...args].join('');
  if (/[\r\n\0]/.test(all)) return null;
  const pre = guard ? ['-e'] : [];
  if (win) {
    const q = (s) => `'${s.replace(/['‘-‛]/g, '$&$&')}'`;
    return ['&', q(node), ...pre, ...(guard ? [q(guard)] : []), q(script), ...args].join(' ');
  }
  if (/["$`\\]/.test(all)) return null;
  return [`"${node}"`, ...pre, ...(guard ? [`"${guard}"`] : []), `"${script}"`, ...args].join(' ');
}

// npm 길 훅 명령이 스크립트를 부르기 전에 하는 검사(Codex 플러그인 훅의 래퍼와 같은 규칙): 스크립트의 실제 경로가 임시
// 폴더나 세션 폴더(Codex 가 훅을 도는 폴더) 아래면 돌리지 않고 까닭을 알린다. 세션 폴더가 홈 폴더 자체면 세션 폴더
// 규칙은 쓰지 않는다. Codex 홈이 세션 폴더 깊은 곳(CODEX_HOME=<세션>/deep/.codex)이면 샌드박스가 그 사본을 고칠 수
// 있기 때문이다. 검사는 신뢰 해시에 묶인 명령 글에 있다. 세션 시작 훅은 systemMessage 로, 다른 훅은 stderr 로 알린다.
// 실제 경로는 realpathSync.native 로 푼다: Windows 의 JS 판은 8.3 짧은 이름의 임시 폴더(TEMP=C:\Users\LONGNA~1\...)를
// 긴 이름으로 풀지 않아 임시 폴더 규칙이 빗나간다(Windows 박스 실측).
export function hookGuard(notice) {
  const say = notice
    ? 'process.stdout.write(JSON.stringify({systemMessage:m}))'
    : 'process.stderr.write(m+String.fromCharCode(10))';
  return [
    "const f=require('fs'),p=require('path'),o=require('os');",
    'const r=(x)=>{try{return f.realpathSync.native(x)}catch{try{return f.realpathSync(x)}catch{return x}}};',
    'const s=r(process.argv[1]),w=r(process.cwd()),h=r(o.homedir());',
    "const u=(d)=>{const q=p.relative(d,s);return q===''||!(q.startsWith('..')||p.isAbsolute(q))};",
    "if([o.tmpdir()].concat(process.platform==='win32'?[]:['/tmp']).map(r).some(u)||(w!==h&&u(w))){",
    "const m='banker hooks skipped: the hook script is in a temp folder or the session folder ('+s+')';",
    `${say};process.exit(0)}`,
    "import(require('url').pathToFileURL(s).href)",
  ].join('');
}

const hookCommand = (p, id, node, win = process.platform === 'win32') => formatCommand(node, scriptOf(p, id), HOOKS[id].args, win, hookGuard(HOOKS[id].event === 'SessionStart'));

// 임시 폴더의 node 는 거부한다. Codex 안에서 돌 때는 작업 폴더 안의 node 도(샌드박스 안 세션이 고칠 수 있다).
export function safeNode(node, { win = process.platform === 'win32', cwd = process.cwd(), codex = Boolean(process.env.CODEX_THREAD_ID), home = os.homedir() } = {}) {
  const P = win ? path.win32 : path.posix;
  const under = (f, dir) => {
    const r = P.relative(dir, f);
    return r === '' || (!r.startsWith('..') && !P.isAbsolute(r));
  };
  // A link elsewhere is judged where it leads too, so a link in a safe place cannot pin a node from the temp folder.
  const places = [node, real(node)];
  // A session in the home folder is no workspace to judge by (as homeInWorkspace): nvm keeps node under ~/.nvm. Only an
  // absolute home names one (HOME=. would make every folder the home); path.relative compares as the OS does (case on Windows).
  const isHome = P.isAbsolute(home) && P.relative(real(home), real(cwd)) === '';
  const inWork = codex && !isHome;
  // Both sides as given and as the file system spells them (as hookGuard): node comes from process.execPath, which is
  // the real path (/private/var on macOS, the long name on Windows), while TMPDIR or TEMP may be a link or an 8.3 name.
  const temps = [os.tmpdir(), ...(win ? [] : ['/tmp'])].flatMap((d) => [d, real(d)]);
  const works = [cwd, real(cwd)];
  return !places.some((f) => temps.some((d) => under(f, d)) || (inWork && works.some((d) => under(f, d))));
}

// 실제 경로. 아직 없는 절대 경로는 있는 조상까지만 풀고 나머지를 붙인다(macOS 의 /var 는 /private/var 로 가는 링크라,
// 풀지 않으면 링크 아래의 없는 Codex 홈이 풀린 작업 폴더 밖으로 보인다). native 먼저: Windows 의 8.3 짧은 이름을 푼다.
function real(file) {
  try {
    return fs.realpathSync.native(file);
  } catch {
    try {
      return fs.realpathSync(file);
    } catch {
      const up = path.dirname(file);
      return path.isAbsolute(file) && up !== file ? path.join(real(up), path.basename(file)) : file;
    }
  }
}

const scriptOf = (p, id) => path.join(p.dir, ...HOOKS[id].script.split('/'));
const markOf = (id) => `/hooks-custom/banker/${HOOKS[id].script}`;
const isOurs = (h, id) => isObject(h) && typeof h.command === 'string' && h.command.replace(/\\/g, '/').includes(markOf(id));

function fileKind(file) {
  try {
    const st = fs.lstatSync(file);
    return st.isSymbolicLink() || !st.isFile() ? `${file} 이 일반 파일이 아님(링크나 폴더)` : '';
  } catch (e) {
    return e && e.code === 'ENOENT' ? 'missing' : `${file} 을 확인하지 못함(${e && e.code})`;
  }
}

// hooks.json 을 객체로, 또는 바꿀 수 없는 까닭. 쓰는 이벤트의 값이 배열이 아니면 거부한다.
export function loadHooks(file, events) {
  const kind = fileKind(file);
  if (kind === 'missing') return { doc: { hooks: {} } };
  if (kind) return { why: kind };
  const bytes = fs.readFileSync(file);
  let doc;
  try {
    doc = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch (e) {
    // 다른 인코딩(cp949 등)을 그냥 읽으면 못 읽은 글자가 U+FFFD 로 바뀐 채 다시 쓰인다.
    if (!(e instanceof SyntaxError)) return { why: `${file} 이 UTF-8 이 아님` };
    doc = null;
  }
  if (!isObject(doc)) return { why: `${file} 이 JSON 객체가 아님` };
  if (doc.hooks === undefined) doc.hooks = {};
  if (!isObject(doc.hooks)) return { why: `${file} 의 hooks 가 객체가 아님` };
  const bad = events.find((e) => doc.hooks[e] !== undefined && !Array.isArray(doc.hooks[e]));
  return bad ? { why: `${file} 의 ${bad} 가 배열이 아님` } : { doc };
}

function findOurs(groups, id) {
  for (let g = 0; g < groups.length; g++) {
    const hs = isObject(groups[g]) && Array.isArray(groups[g].hooks) ? groups[g].hooks : [];
    const h = hs.findIndex((x) => isOurs(x, id));
    if (h >= 0) return [g, h];
  }
  return null;
}

function saveHooks(p, doc) {
  if (fs.existsSync(p.hooks)) writeAtomic(p.backup, fs.readFileSync(p.hooks));
  writeAtomic(p.hooks, `${JSON.stringify(doc, null, 2)}\n`);
}

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// hooks.json 을 고치는 쪽(banker 와 Codex 전용 스킬 teamwork 의 엔진)이 함께 쓰는 잠금: hooks.json 옆의 폴더
// hooks.json.lock. 기다리기 시작할 때 이미 10초 넘은 잠금은 죽은 쓰기로 보고 치우고, 5초 안에 못 얻으면 바꾸지 않는다
// (까닭을 돌려줌). 5초는 횟수가 아니라 시계로 잰다: 쉬기가 길어지는 느린 PC 에서 기다림이 10초를 넘으면 살아 있는 잠금을
// 치우게 된다. 치우지 못한 낡은 잠금(일반 파일, 비지 않은 폴더, 권한)도 이 5초에 들어, 끝없이 돌지 않고 그 까닭으로 끝난다.
export function withHooksLock(file, fn, onBusy) {
  const lock = `${file}.lock`;
  const since = Date.now();
  const until = performance.now() + 5000;
  let stuck = '';
  for (;;) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch (e) {
      // Codex 홈이 아직 없으면 다툴 파일도 없다. 그 밖에 잠금을 만들 수 없으면 바꾸지 않는다.
      if (e.code === 'ENOENT') return fn();
      if (e.code !== 'EEXIST') return onBusy(`잠금 ${lock} 을 확인하지 못함(${e.code})`);
      if (performance.now() >= until) return onBusy(stuck ? `${file} 의 낡은 잠금 ${lock} 을 지우지 못함(${stuck}). 다른 banker 나 teamwork 가 돌고 있지 않으면 직접 지우십시오` : `${file} 의 잠금(${lock})을 얻지 못함`);
      stuck = clearStale(lock, since);
      if (stuck !== '') pause(25);
    }
  }
  try {
    return fn();
  } finally {
    removeTree(lock);
  }
}

// 낡은 잠금 치우기: 치웠거나 그사이 풀렸으면 ''(바로 다시 잡음), since 에 10초가 안 된 잠금이면 null(기다림), 10초 넘었는데
// 지우지 못했으면 그 오류 코드(기다림, 마지막에 까닭으로 알림).
function clearStale(lock, since) {
  try {
    if (since - fs.statSync(lock).mtimeMs <= 10000) return null;
    fs.rmdirSync(lock);
    return '';
  } catch (e) {
    // Windows 의 rmdir 은 파일인 잠금에 ENOENT 를 내므로, 정말 없어졌는지는 다시 보고 정한다.
    let st;
    try { st = fs.lstatSync(lock); } catch { return ''; }
    return st.isDirectory() ? String((e && e.code) || e) : 'ENOTDIR';
  }
}

// 사본 폴더. 링크인 폴더는 거부하고, 파일은 내용이 다를 때만 새로 쓴다.
export function installPayload(p, pkgRoot) {
  fs.mkdirSync(p.dir, { recursive: true });
  if (fs.lstatSync(p.dir).isSymbolicLink()) return `${p.dir} 이 링크임`;
  for (const rel of PAYLOAD) {
    const dest = path.join(p.dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (fs.existsSync(dest) && !fs.lstatSync(dest).isFile()) return `${dest} 이 일반 파일이 아님`;
    const data = fs.readFileSync(path.join(pkgRoot, ...rel.split('/')));
    if (!fs.existsSync(dest) || !fs.readFileSync(dest).equals(data)) writeAtomic(dest, data);
  }
  return '';
}

// 훅 하나의 시간 제한(초). Codex 는 신뢰 확인부터 이 시간에 넣고, 느린 Windows PC 에서는 PowerShell 과 node 를 띄우는
// 데만 몇 초가 든다(5초를 넘긴 보고). Codex 플러그인 훅(scripts/sync-codex-plugin.js 의 HOOK_TIMEOUT)과 같다.
// 이보다 짧은 값만 낡은 것으로 본다: 사용자가 손으로 더 늘린 값은 그대로 둔다.
export const HOOK_TIMEOUT = 10;
const timeoutOk = (t) => typeof t === 'number' && t >= HOOK_TIMEOUT;

// 한 훅을 제자리에 두기: 없으면 이벤트 맨 뒤 묶음으로, 명령이나 시간 제한이 낡았으면 같은 자리에서 고친다. 바뀌었으면 true.
function place(doc, id, command) {
  const ev = HOOKS[id].event;
  const groups = doc.hooks[ev] || [];
  const at = findOurs(groups, id);
  const old = at && groups[at[0]].hooks[at[1]];
  if (old && old.command === command && timeoutOk(old.timeout)) return false;
  if (old) groups[at[0]].hooks[at[1]] = { ...old, command, timeout: timeoutOk(old.timeout) ? old.timeout : HOOK_TIMEOUT };
  else groups.push({ ...(HOOKS[id].matcher ? { matcher: HOOKS[id].matcher } : {}), hooks: [{ type: 'command', command, timeout: HOOK_TIMEOUT }] });
  doc.hooks[ev] = groups;
  return true;
}

// Codex 홈이 지금 폴더 안이면(예: 폴더의 .envrc 가 CODEX_HOME=./.codex) 훅 사본도 작업 폴더 안에 놓여, 샌드박스 안의
// 세션이 샌드박스 밖에서 도는 훅을 고칠 수 있다. 홈 폴더와 파일 시스템 루트는 작업 폴더로 보지 않는다.
export function homeInWorkspace(home, cwd = process.cwd()) {
  const r = real(cwd);
  if (r === real(os.homedir()) || r === path.parse(r).root) return false;
  const h = real(home);
  return h === r || h.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
}

// Codex 홈에서 위로 올라가며 .git(폴더나 파일)이 있는 첫 폴더, 없으면 ''. git 을 실행하지 않는다. 사용자 홈 폴더 자체의
// .git(dotfiles 저장소)은 보지 않는다.
export function repoAbove(home, userHome = os.homedir()) {
  const skip = real(userHome);
  for (let d = real(home); ; d = path.dirname(d)) {
    if (d !== skip && fs.existsSync(path.join(d, '.git'))) return d;
    if (path.dirname(d) === d) return '';
  }
}

// ids 를 켠다. { code, changed:[id], msg, note }. code 1 이면 아무것도 바꾸지 않았다. note 는 알릴 것(Codex 홈 위의 저장소).
export function enableHooks(p, ids, pkgRoot, node = process.execPath, cwd = process.cwd()) {
  return withHooksLock(p.hooks, () => enableLocked(p, ids, pkgRoot, node, cwd), (msg) => ({ code: 1, changed: [], msg }));
}

function enableLocked(p, ids, pkgRoot, node, cwd) {
  if (!safeNode(node)) return { code: 1, changed: [], msg: `node 가 안전하지 않은 곳에 있음(${node})` };
  if (homeInWorkspace(p.home, cwd)) return { code: 1, changed: [], msg: `Codex 홈(${p.home})이 작업 폴더 안이라 훅을 설치하지 않음. 샌드박스가 고칠 수 있는 곳임` };
  const { doc, why } = loadHooks(p.hooks, ids.map((id) => HOOKS[id].event));
  if (why) return { code: 1, changed: [], msg: why };
  const cmds = ids.map((id) => [id, hookCommand(p, id, node)]);
  if (cmds.some(([, c]) => !c)) return { code: 1, changed: [], msg: '경로에 셸이 읽는 글자가 있음' };
  const bad = installPayload(p, pkgRoot);
  if (bad) return { code: 1, changed: [], msg: bad };
  const changed = cmds.filter(([id, c]) => place(doc, id, c)).map(([id]) => id);
  if (changed.length) saveHooks(p, doc);
  const repo = repoAbove(p.home);
  const note = repo ? `Codex 홈(${p.home})이 git 저장소(${repo}) 안에 있음. Codex 홈을 품은 폴더에서 Codex 를 열면 banker 훅은 돌지 않고 세션 시작 때 까닭을 알림` : '';
  return { code: 0, changed, msg: '', note };
}

// ids 를 끈다: 우리 항목만 빼고, 비는 묶음과 이벤트를 지운다. 뒤 묶음의 번호가 밀리면 shifted 에 이벤트를 적는다.
export function disableHooks(p, ids) {
  return withHooksLock(p.hooks, () => disableLocked(p, ids), (msg) => ({ code: 1, changed: [], shifted: [], msg }));
}

function disableLocked(p, ids) {
  const { doc, why } = loadHooks(p.hooks, ids.map((id) => HOOKS[id].event));
  if (why) return { code: 1, changed: [], shifted: [], msg: why };
  const changed = [];
  const shifted = [];
  for (const id of ids) {
    const ev = HOOKS[id].event;
    const groups = doc.hooks[ev] || [];
    const at = findOurs(groups, id);
    if (!at) continue;
    const hs = groups[at[0]].hooks.filter((h) => !isOurs(h, id));
    if (hs.length) groups[at[0]].hooks = hs;
    else {
      if (at[0] < groups.length - 1) shifted.push(ev);
      groups.splice(at[0], 1);
    }
    if (groups.length) doc.hooks[ev] = groups;
    else delete doc.hooks[ev];
    changed.push(id);
  }
  if (changed.length) saveHooks(p, doc);
  return { code: 0, changed, shifted, msg: '' };
}

// 훅마다 'on' | 'off' | 'stale'(명령이 이 node 와 사본을 가리키지 않거나 사본이 이 판과 다름). 읽지 못하면 why.
export function hookStatus(p, ids, pkgRoot, node = process.execPath) {
  const { doc, why } = loadHooks(p.hooks, ids.map((id) => HOOKS[id].event));
  if (why) return { why };
  const out = {};
  for (const id of ids) {
    const groups = doc.hooks[HOOKS[id].event] || [];
    const at = findOurs(groups, id);
    if (!at) out[id] = 'off';
    else {
      const h = groups[at[0]].hooks[at[1]];
      out[id] = h.command === hookCommand(p, id, node) && timeoutOk(h.timeout) && copyCurrent(p, pkgRoot) ? 'on' : 'stale';
    }
  }
  return { status: out };
}

function copyCurrent(p, pkgRoot) {
  try {
    return PAYLOAD.every((rel) => fs.readFileSync(path.join(p.dir, ...rel.split('/'))).equals(fs.readFileSync(path.join(pkgRoot, ...rel.split('/')))));
  } catch {
    return false;
  }
}

// 모든 banker 훅을 빼고 사본 폴더를 지운다(banker uninstall --codex).
export function removeAll(p) {
  const r = disableHooks(p, Object.keys(HOOKS));
  if (r.code === 0) removeTree(p.dir);
  return r;
}

export const TRUST_NOTE = 'Codex 를 다시 열면 뜨는 Hooks need review 창이나 /hooks 에서 banker 훅을 신뢰하십시오. 신뢰 전에는 돌지 않습니다.';
