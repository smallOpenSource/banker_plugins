#!/usr/bin/env node
'use strict';
/*
 * banker — multi-target installer CLI for the banker plugin.
 * Installs the banker skills/commands into Claude Code and/or Codex CLI from one source of truth.
 * No runtime deps (Node built-ins only). Cross-OS. Idempotent. Never runs as root. Supports --dry-run.
 * Source of truth: this package's skills/ + commands/ + codex/manifest.json. The Claude Code
 * marketplace flow is unchanged; this is an additive layer.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { pathToFileURL } = require('url');
const { codexFrontmatter, commandSkillText, goneCodexNames } = require('./lib/command-skill.cjs');

const PKG_ROOT = path.resolve(__dirname, '..');
const MANIFEST = path.join(PKG_ROOT, 'codex', 'manifest.json');
const PLUGIN_JSON = path.join(PKG_ROOT, '.claude-plugin', 'plugin.json');
const MARKETPLACE = 'banker-plugins';
const PLUGIN_NAME = 'banker';
const REPO_URL = 'https://github.com/smallOpenSource/banker_plugins';
const REPO_SLUG = REPO_URL.replace(/^https:\/\/github\.com\//, ''); // smallOpenSource/banker_plugins (star API 대상)

function version() {
  try { return require(path.join(PKG_ROOT, 'package.json')).version; } catch { return '0.0.0'; }
}
function log(...a) { console.log(...a); }
function warn(...a) { console.error(...a); }
// 캐시에 적힌 밀리초 시각의 ISO 글, 없거나 날짜로 바꿀 수 없으면(깨진 캐시) ''.
function isoTime(t) {
  if (typeof t !== 'number' || !Number.isFinite(t)) return '';
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}

// What banker starts by bare name (gh, claude) runs from the home folder with Windows' search of the current folder off:
// on Windows the program search (cmd, and CreateProcess through libuv) looks in the current folder before PATH, and the
// current folder may be a project with a planted gh.exe or claude.cmd.
function bareSpawnOpts() {
  return { cwd: os.homedir(), env: { ...process.env, NoDefaultCurrentDirectoryInExePath: '1' } };
}

// GitHub 저장소에 별을 단다 (gh CLI 인증 사용). star 는 repo 쓰기 권한이 필요 없어 인증된 어느 계정으로도
// 가능하다. gh 미설치/미인증/실패는 {ok:false, reason} 로 반환해 호출부가 URL 안내로 폴백하게 한다.
// spawn 은 테스트 주입용(기본 cp.spawnSync). 자체 timeout·오류삼킴으로 setup 을 절대 막지 않는다.
// windowsHide 는 주지 않는다: Windows 에서 gh 가 따로 콘솔을 가져 터미널의 Ctrl-C 를 못 받는다(박스에서 잼). 터미널에서만
// 부르므로 gh 는 그 콘솔을 함께 쓰고 창이 새로 뜨지 않는다.
function starRepo(spawn = cp.spawnSync) {
  try {
    const v = spawn('gh', ['--version'], { stdio: 'ignore', timeout: 3000, ...bareSpawnOpts() });
    if (interrupted(v)) return { ok: false, reason: ghFailure(v) };
    if (v.error || v.status !== 0) return { ok: false, reason: 'gh CLI 없음' };
    const r = spawn('gh', ['api', '-X', 'PUT', `/user/starred/${REPO_SLUG}`],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 10000, ...bareSpawnOpts() });
    const reason = ghFailure(r);
    return reason === null ? { ok: true } : { ok: false, reason };
  } catch (e) {
    return { ok: false, reason: (e && e.message) || String(e) };
  }
}
// Ctrl-C 로 끝난 자식. Windows 는 신호 대신 종료 코드 STATUS_CONTROL_C_EXIT 로 온다.
function interrupted(r) {
  return r.signal === 'SIGINT' || r.status === 0xC000013A;
}
// gh 가 실패한 까닭, 성공이면 null.
function ghFailure(r) {
  if (interrupted(r)) return 'Ctrl-C 로 멈춤';
  if (r.error) return r.error.message;
  if (r.status === 0) return null;
  return (`${r.stderr || r.stdout || ''}`).trim().split('\n')[0] || `gh exited ${r.status}`;
}

function parseArgs(argv) {
  const a = { cmd: null, sub: null, claude: false, codex: false, scope: 'user', scopeExplicit: false, dryRun: false, help: false, version: false };
  for (const t of argv) {
    if (t === 'setup' || t === 'doctor' || t === 'uninstall' || t === 'help' || t === 'telemetry' || t === 'hooks' || t === 'gptaku-patch') { if (!a.cmd) a.cmd = t; }
    else if (t === 'on' || t === 'off' || t === 'status' || t === 'enable' || t === 'disable') { if (!a.sub) a.sub = t; } // telemetry, hooks subcommand
    else if (a.cmd === 'hooks' && /^[a-z]+$/.test(t)) (a.hookIds = a.hookIds || []).push(t);
    else if (t === '--claude') a.claude = true;
    else if (t === '--codex') a.codex = true;
    else if (t === '--dry-run' || t === '-n') a.dryRun = true;
    else if (t === '--scope=project' || t === 'project') { a.scope = 'project'; a.scopeExplicit = true; }
    else if (t === '--scope=user') { a.scope = 'user'; a.scopeExplicit = true; }
    else if (t === '--scope') a._wantScope = true;
    else if (a._wantScope) { a.scope = (t === 'project') ? 'project' : 'user'; a.scopeExplicit = true; a._wantScope = false; }
    else if (t === '-h' || t === '--help') a.help = true;
    else if (t === '-v' || t === '--version') a.version = true;
  }
  // If neither target specified for setup/uninstall, default to BOTH.
  if ((a.cmd === 'setup' || a.cmd === 'uninstall') && !a.claude && !a.codex) { a.claude = true; a.codex = true; }
  return a;
}

function assertNotRoot() {
  if (process.platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() === 0) {
    warn('banker: refusing to run as root (would write root-owned files into a user home). Re-run as your normal user.');
    process.exit(2);
  }
}

function readManifest() { return JSON.parse(fs.readFileSync(MANIFEST, 'utf8')); }
// Codex gets every 'both' surface and the 'codex-only' ones (their source lives in codex/skills/, which the Claude
// plugin never loads: Claude Code has its own surface for them, e.g. the /graceful-pause and /progress mods).
function eligible(m) { return m.surfaces.filter(s => s.target === 'both' || s.target === 'codex-only'); }
function skillSource(s) { return s.target === 'codex-only' ? path.join(PKG_ROOT, 'codex', 'skills', s.name) : path.join(PKG_ROOT, 'skills', s.name); }

function homeDir() { return os.homedir(); }
function claudePluginsDir() { return path.join(homeDir(), '.claude', 'plugins'); }
// User scope is where Codex itself reads skills and hooks: $CODEX_HOME when set, else ~/.codex.
function codexBase(scope) {
  if (scope === 'project') return path.join(process.cwd(), '.codex');
  const ch = process.env.CODEX_HOME;
  return ch ? path.resolve(ch) : path.join(homeDir(), '.codex'); // a relative one from here, as Codex reads it
}

function have(bin) {
  // PATH scan — no shell (avoids DEP0190 + injection). Cross-OS.
  const exts = process.platform === 'win32' ? ['.cmd', '.exe', '.bat', ''] : [''];
  for (const d of (process.env.PATH || '').split(path.delimiter)) {
    if (!d) continue;
    for (const e of exts) {
      try { fs.accessSync(path.join(d, bin + e), fs.constants.X_OK); return true; } catch { /* keep scanning */ }
    }
  }
  return false;
}

// fs.rmSync, and fs.cpSync without a filter, end Node 23, 24.0 to 24.13.0 and 25.0 to 25.3 on Windows without a word when
// the path holds a character outside ASCII (the account's name, say). fs.promises.rm and a filter keep clear of that.
async function copyDir(src, dest, dryRun) {
  if (dryRun) { log(`  [dry-run] copy ${path.relative(PKG_ROOT, src)} -> ${dest}`); return; }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  await fs.promises.rm(dest, { recursive: true, force: true });  // idempotent: replace
  fs.cpSync(src, dest, { recursive: true, filter: () => true }); // COPY (not symlink) — Windows-safe
}
function copyFile(src, dest, dryRun) {
  if (dryRun) { log(`  [dry-run] copy ${path.relative(PKG_ROOT, src)} -> ${dest}`); return; }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

// What banker has put into a Codex home, by folder (skills) and file (prompts) name: the surfaces of this version and the
// names an earlier one used (manifest `formerCodexNames`, `retired`). Any other banker-* is not banker's: a skill of the user's own, say.
function codexArtifactNames(m) {
  const now = eligible(m).map(s => `banker-${codexNameOf(s)}`);
  const retired = goneCodexNames(m).map(n => `banker-${n}`);
  const commands = eligible(m).filter(s => s.type === 'command').map(s => `banker-${s.name}.md`);
  return { skills: new Set([...now, ...retired]), prompts: new Set(commands), retired: new Set(retired) };
}

// The banker-* entries of <base>/skills and <base>/prompts, as { ours: [{ name, path, retired }], others: [path] }.
function codexArtifacts(base, m) {
  const names = codexArtifactNames(m);
  const found = { ours: [], others: [] };
  for (const sub of ['skills', 'prompts']) {
    const dir = path.join(base, sub);
    let entries = [];
    try { entries = fs.readdirSync(dir).filter(d => d.startsWith('banker-')); } catch { /* dir absent */ }
    for (const name of entries) {
      const p = path.join(dir, name);
      if (names[sub].has(name)) found.ours.push({ name, path: p, retired: names.retired.has(name) });
      else found.others.push(p);
    }
  }
  return found;
}

function reportOthers(others) {
  for (const p of others) log(`  left as it is (banker did not install it): ${p}`);
}

// Take out what banker installed before, so a re-run is a clean reinstall and a skill that was dropped or renamed never
// lingers as a stale duplicate. The dropped and renamed ones are named; a banker-* that banker never installed stays.
async function sweepCodexArtifacts(base, dryRun, m) {
  const { ours, others } = codexArtifacts(base, m);
  for (const e of ours) {
    if (dryRun) log(`  [dry-run] sweep ${e.path}`);
    else await fs.promises.rm(e.path, { recursive: true, force: true });
  }
  const old = ours.filter(e => e.retired).map(e => e.name);
  if (old.length) log(`  ${dryRun ? '[dry-run] ' : ''}skills this version no longer has, removed: ${old.join(', ')}`);
  reportOthers(others);
  return dryRun ? 0 : ours.length;
}

// Read a SKILL.md frontmatter `name:` (used by doctor to verify the Codex dir==name rule).
function readSkillName(skillMd) {
  let src;
  try { src = fs.readFileSync(skillMd, 'utf8'); } catch { return null; }
  const fm = src.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fm) return null;
  const m = fm[1].match(/^name:\s*["']?([^"'\n]+?)["']?\s*$/m);
  return m ? m[1] : null;
}

// Codex discovers skills by directory and expects the SKILL.md frontmatter `name:` to equal the
// directory name. Our Codex dir is `banker-<name>` (prefixed to avoid colliding with omx/system
// skills), so rewrite ONLY the first `name:` line inside the YAML frontmatter to match, and the
// `description:` line when the manifest gives the skill a Codex one (codexDescription).
function setCodexSkillName(skillMd, newName, dryRun, description) {
  if (dryRun) { log(`  [dry-run] set frontmatter name: ${newName}${description ? ' and the Codex description' : ''}`); return; }
  let src;
  try { src = fs.readFileSync(skillMd, 'utf8'); } catch { return; }
  const out = codexFrontmatter(src, newName, description);  // no frontmatter: left untouched
  if (out !== src) fs.writeFileSync(skillMd, out);
}

// The name Codex gives a skill (manifest codexName: setup-omc is setup-omx there), and Claude name to Codex name.
function codexNameOf(s) { return s.codexName || s.name; }
function codexRenames(m) { return Object.fromEntries(eligible(m).filter(s => s.codexName).map(s => [s.name, s.codexName])); }

// Installed banker-<old> skill folders of a skill that has another name now (manifest formerCodexNames), as [old, new]
// folder names (found before the sweep).
function renamedInstalls(skillsDir, m) {
  return eligible(m).flatMap(s => (s.formerCodexNames || []).map(old => [`banker-${old}`, `banker-${codexNameOf(s)}`]))
    .filter(([old]) => fs.existsSync(path.join(skillsDir, old, 'SKILL.md')));
}

// A command as a Codex skill (bin/lib/command-skill.cjs, shared with the Codex plugin's codex/command-skills/).
function writeCommandSkill(src, destDir, name, dryRun, codex = {}) {
  if (dryRun) { log(`  [dry-run] write command skill ${path.relative(PKG_ROOT, src)} -> ${destDir}`); return; }
  fs.mkdirSync(destDir, { recursive: true });
  fs.writeFileSync(path.join(destDir, 'SKILL.md'), commandSkillText(fs.readFileSync(src, 'utf8'), name, `$${name}`, codex));
}

/* ---------- Claude Code target ---------- */
async function loadClaudeCli() {
  return import(pathToFileURL(path.join(__dirname, 'lib', 'claude-cli.mjs')).href);
}

// claude is not on PATH. With --claude alone nothing was done, so the command fails; with both tools the other goes on.
function noClaude(text, { codex, dryRun }) {
  warn(text);
  if (!codex && !dryRun) process.exitCode = 1;
  return false;
}

async function setupClaude(a) {
  log('• Claude Code:');
  const cc = await loadClaudeCli();
  const exe = cc.findClaude();
  if (!exe) return noClaude('  claude CLI not found on PATH — install Claude Code first. Skipping --claude.', a);
  const id = `${PLUGIN_NAME}@${MARKETPLACE}`;
  // claude ends an install of what is installed with 0, so any other end is a failure. A record of the plugin does not
  // say otherwise: with a settings.json claude cannot read it is there and the plugin is off, and it can be of one project.
  const steps = [                                                     // [arguments, is it in place already?]
    [['plugin', 'marketplace', 'add', PKG_ROOT], () => cc.marketplaceFrom(MARKETPLACE, PKG_ROOT)], // local dir is a marketplace (.claude-plugin/marketplace.json)
    [['plugin', 'install', id], () => false],
  ];
  let failed = false;
  for (const [args, inPlace] of steps) {
    const cmd = `claude ${args.join(' ')}`;
    if (a.dryRun) { log(`  [dry-run] ${cmd}`); continue; }
    const r = cc.runClaude(exe, args, bareSpawnOpts());
    if (r.ok) continue;
    if (inPlace()) { warn(`  step failed (${r.why}), but it was already in place: ${cmd}`); continue; }
    warn(`  step failed (${r.why}): ${cmd}`);
    failed = true;
  }
  if (failed) {
    warn('  ⚠ Claude Code setup did not finish. See the messages above, then run banker setup --claude again.');
    process.exitCode = 1;
    return true;
  }
  log('  → skills/commands available as /banker:* (reload-plugins or restart to apply).');
  log('  → for all-in-one / ultra-chain / ultra-init / front-qa, install OMC too: run /banker:setup and pick oh-my-claudecode (or `omc update`).');
  return true;
}

// Plugins whose skills banker retired (bin/lib/retired-plugins.mjs, now humanize-korean@im-not-ai): the user and local
// scope installs are uninstalled with `claude plugin uninstall <id> --scope <scope>`, a project scope one is reported
// with its command (the project shares it). The marketplace stays. Only local files are read and the uninstall works
// offline; one that does not end in 60 seconds is stopped and reported. Each result is read back from the file.
async function retireClaude(dryRun) {
  const rp = await import(pathToFileURL(path.join(__dirname, 'lib', 'retired-plugins.mjs')).href);
  const installs = rp.retiredInstalls();
  if (!installs.length) return;
  const cc = await loadClaudeCli();
  log('• Retired plugins (their skills did not work; banker\'s humanizer replaces them):');
  for (const inst of installs) {
    const step = rp.uninstallStep(inst);
    const cmd = rp.commandText(step);
    if (!step.run) { warn(`  left as it is: ${inst.id} (scope ${inst.scope}): ${step.why}. To remove it: ${cmd}`); continue; }
    if (dryRun) { log(`  [dry-run] ${cmd}`); continue; }
    const r = cc.runClaude(cc.findClaude(), step.args, { stdio: ['ignore', 'inherit', 'inherit'], timeout: 60000, ...bareSpawnOpts(), cwd: step.cwd });
    if (!r.ok) warn(`  ${cmd} failed (${r.why})`);
    const left = rp.retiredInstalls().some((i) => i.id === inst.id && i.scope === inst.scope && i.projectPath === inst.projectPath);
    log(left ? `  still installed: ${inst.id} (scope ${inst.scope}). To remove it: ${cmd}` : `  uninstalled: ${inst.id} (scope ${inst.scope})`);
  }
}

/* ---------- Codex target ---------- */
async function setupCodex(dryRun, scope) {
  log(`• Codex CLI (scope=${scope}):`);
  const m = readManifest();
  const base = codexBase(scope);
  const skillsDir = path.join(base, 'skills');
  const promptsDir = path.join(base, 'prompts');
  const renames = renamedInstalls(skillsDir, m);
  // Clean reinstall: remove what an earlier banker installed first so an update never leaves a stale duplicate.
  const swept = await sweepCodexArtifacts(base, dryRun, m);
  if (swept) log(`  swept ${swept} prior banker-* artifact(s) before reinstall.`);
  let nSkill = 0, nCmd = 0;
  for (const s of eligible(m)) {
    if (s.type === 'skill') {
      const dest = path.join(skillsDir, `banker-${codexNameOf(s)}`);
      await copyDir(skillSource(s), dest, dryRun);
      setCodexSkillName(path.join(dest, 'SKILL.md'), `banker-${codexNameOf(s)}`, dryRun, s.codexDescription); // dir==name (Codex discovery)
      nSkill++;
    } else if (s.type === 'command') {
      const src = path.join(PKG_ROOT, 'commands', `${s.name}.md`);
      copyFile(src, path.join(promptsDir, `banker-${s.name}.md`), dryRun);
      writeCommandSkill(src, path.join(skillsDir, `banker-${s.name}`), `banker-${s.name}`, dryRun, { description: s.codexDescription, rename: codexRenames(m) });
      for (const f of s.supportingFiles || []) copyFile(path.join(PKG_ROOT, 'commands', s.name, f), path.join(skillsDir, `banker-${s.name}`, f), dryRun);
      nCmd++;
    }
  }
  log(`  → ${nSkill} skills -> ${path.join(base, 'skills', 'banker-*')}, ${nCmd} commands -> skills banker-* and prompts ${path.join(base, 'prompts', 'banker-*.md')}`);
  reportRenames(renames);
  log('  → Codex 0.144+ has no custom prompts, so each command is also a skill: invoke it as $banker-<name>.');
  log('  → skills are invoked as `banker-<name>` (frontmatter name rewritten to match the dir).');
  log('  → ~/.codex/AGENTS.md is NOT modified (omx regenerates it); skills auto-discovered from ~/.codex/skills/.');
  return true;
}

// The skills an update installed under their new Codex name, and what a user who turned an old name off must do.
function reportRenames(renames) {
  for (const [from, to] of renames) log(`  이름 바뀜: ${from} 에서 ${to} (부를 때는 $${to})`);
  if (renames.length) log('  옛 이름으로 끈 설정(config.toml 의 [[skills.config]])은 새 이름에 닿지 않으니 새 이름으로 다시 적으십시오.');
}

/* ---------- doctor ---------- */
// The newest Codex session record (rollout) under <base>/sessions/YYYY/MM/DD/, or null.
function newestRollout(base) {
  let at = path.join(base, 'sessions');
  for (let depth = 0; depth < 3; depth++) {
    let names = [];
    try { names = fs.readdirSync(at).filter(n => /^\d+$/.test(n)).sort(); } catch { return null; }
    if (!names.length) return null;
    at = path.join(at, names[names.length - 1]);
  }
  try {
    const files = fs.readdirSync(at).filter(n => /^rollout-.*\.jsonl$/.test(n)).sort();
    return files.length ? path.join(at, files[files.length - 1]) : null;
  } catch { return null; }
}

// What lineage, progress and the usage-count hook look for in a rollout. Codex does not promise its record shape,
// so after a Codex update this tells whether banker still reads it (a miss would otherwise leave empty results).
function codexShapeReport(file) {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0));
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return null;
    const read = (start, len) => { const b = Buffer.alloc(len); fs.readSync(fd, b, 0, len, start); return b.toString('utf8'); };
    const first = read(0, Math.min(st.size, 8 << 20)); // session_meta carries the instructions and can be large
    const head = first.split('\n')[0];
    if (!first.includes('\n') && st.size > (8 << 20)) return { version: '', tooLong: true }; // the first line is past 8 MB (bytes)
    if (!first.slice(head.length).trim()) return { version: 'new', fresh: true };
    const body = read(Math.max(0, st.size - (32 << 20)), Math.min(st.size, 32 << 20));
    let version = '';
    try { const m = JSON.parse(head); version = m.type === 'session_meta' ? String((m.payload || {}).cli_version || '?') : ''; } catch {}
    return {
      version,
      turnStart: /"task_started"[^\n]*"turn_id"|"turn_id"[^\n]*"task_started"/.test(body),
      userText: /"(user_message|UserMessage)"/.test(body),
      toolCall: /"type":"[a-z_]+_call"/.test(body),
    };
  } catch { return null; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
}

function doctorCodexShape(base) {
  const file = newestRollout(base);
  if (!file) { log('  Codex record shape: no session record yet (run one Codex session, then doctor again)'); return; }
  const r = codexShapeReport(file);
  const early = shapeEarlyNote(r, path.basename(file));
  if (early) { log(early); return; }
  const mark = (ok) => (ok ? 'ok' : 'MISSING');
  log(`  Codex record shape (Codex ${r.version}, ${path.basename(file)}): turn start ${mark(r.turnStart)}, user text ${mark(r.userText)}, tool calls ${mark(r.toolCall)}`);
  doctorShapeVerdict(r);
}

// What doctor says before the three checks: the first line is too long, no turn yet, or not a Codex record. Lines after
// session_meta of which banker reads none (no turn start, user text or tool call) are what a Codex update that changed
// the whole record shape leaves, so they are flagged, not taken for a session with no turn yet.
function shapeEarlyNote(r, name) {
  const unread = `  ⚠ Codex record shape: ${name} does not open with session_meta - lineage, progress and usage counting cannot read it`;
  if (!r) return unread;
  if (r.tooLong) return `  Codex record shape: ${name} opens with a line over 8 MB, not checked`;
  if (r.fresh) return `  Codex record shape: ${name} holds no turn yet (run one Codex turn, then doctor again)`;
  if (r.version && !(r.turnStart || r.userText || r.toolCall)) {
    return `  ⚠ Codex record shape (Codex ${r.version}, ${name}): it has lines after session_meta but no turn start, user text or tool call banker reads - `
      + 'the record shape may have changed (lineage stops, progress warns, usage counting misses); update banker. If this session has run no turn yet, run one and doctor again';
  }
  return r.version ? '' : unread;
}

// A turn opens with task_started, then the user's text. Text or tool calls with no turn start, or a turn start with no
// text, is a record shape banker does not know. Neither one is a session whose first turn has not begun.
function doctorShapeVerdict(r) {
  if (!r.turnStart || !r.userText) log('  ⚠ banker may not read this Codex version\'s records (lineage stops, progress warns, usage counting misses); update banker');
  else if (!r.toolCall) log('    (no tool calls: fine for a session that used no tools)');
}

// bin/lib/codex-routes.mjs is ESM: the two ways banker gets into Codex (this npm install, and the Codex plugin).
async function loadCodexRoutes() {
  return import(pathToFileURL(path.join(__dirname, 'lib', 'codex-routes.mjs')).href);
}
// Codex plugin installs of banker in <base> as 'banker@<marketplace> (<versions in the plugin cache>)'.
async function codexPluginInstalls(base) {
  const r = await loadCodexRoutes();
  return r.pluginRoutes(base).map((id) => {
    let vers = [];
    try { vers = fs.readdirSync(path.join(base, 'plugins', 'cache', id.slice(id.indexOf('@') + 1), PLUGIN_NAME)); } catch {}
    return `${id}${vers.length ? ` (${vers.join(', ')})` : ''}`;
  });
}
// Beside the Codex plugin, this npm install shows every skill twice and runs every hook twice. Say so; remove nothing.
async function warnCodexPlugin(base) {
  const ids = await codexPluginInstalls(base);
  if (!ids.length) return;
  warn(`  ⚠ banker is also installed as a Codex plugin here: ${ids.join(', ')}. Skills show twice ($banker-<name> and $banker:<name>) and the hooks run twice.`);
  warn(`    Keep one: codex plugin remove ${ids[0].split(' ')[0]}, or banker uninstall --codex.`);
}

// The plugin's per-skill list was measured on Codex 0.160.1 and later; below that the banker skills may not show.
async function warnOldCodex(plugins) {
  if (!plugins.length) return;
  const r = await loadCodexRoutes();
  const note = r.pluginVersionNote(r.codexCliVersion(cp.spawnSync));
  if (note) log(`  ⚠ ${note}`);
}

// A Codex home inside the folder doctor runs in (not its top .codex, which Codex's sandbox keeps read-only) is one a
// Codex session opened here can change from the sandbox: its config, the hook copies, the plugins.
async function warnCodexHomeHere(base) {
  if (!(await loadCodexRoutes()).homeInSession(base, process.cwd())) return;
  log(`  ⚠ the Codex home ${base} is inside this folder (not its top .codex): a Codex session opened here can change its config and hooks from the sandbox; use a Codex home outside the folders you open Codex in`);
}

async function doctor() {
  log(`banker v${version()}  (pkg: ${PKG_ROOT})`);
  log(`plugin.json version: ${(() => { try { return require(PLUGIN_JSON).version; } catch { return '?'; } })()}`);
  log('Claude Code:');
  log(`  claude CLI: ${have('claude') ? 'found' : 'NOT found'}`);
  log('Codex CLI:');
  const base = codexBase('user');
  const sdir = path.join(base, 'skills');
  let installed = [];
  const m = readManifest();
  const names = codexArtifactNames(m).skills;
  try { installed = fs.readdirSync(sdir).filter(d => names.has(d)); } catch {}
  log(`  codex CLI: ${have('codex') ? 'found' : 'NOT found'}`);
  log(`  installed banker skills in ${sdir}: ${installed.length}`);
  await warnCodexHomeHere(base);
  doctorCodexShape(base);
  // Codex only discovers a skill when its dir name equals the SKILL.md `name:` — flag any mismatch.
  const mismatched = installed
    .map(d => ({ d, name: readSkillName(path.join(sdir, d, 'SKILL.md')) }))
    .filter(x => x.name && x.name !== x.d);
  if (mismatched.length) {
    log(`  ⚠ dir/name mismatch (Codex will NOT list these) — reinstall with this version:`);
    for (const x of mismatched) log(`      ${x.d}/  has  name: ${x.name}`);
  }
  const plugins = await codexPluginInstalls(base);
  log(`  Codex plugin (codex plugin add): ${plugins.length ? plugins.join(', ') : 'not installed'}`);
  await warnOldCodex(plugins);
  doctorTeamwork(base);
  // A project-scope npm install (banker setup --codex --scope project) in this folder doubles the skills here too.
  const projectNpm = (await loadCodexRoutes()).projectNpmRoot(process.cwd());
  if (plugins.length && (installed.length || projectNpm)) log(`  ⚠ banker is installed both ways${projectNpm && !installed.length ? ` (npm in ${path.join(projectNpm, '.codex')})` : ''}: skills show twice ($banker-<name> and $banker:<name>). Keep one: banker uninstall --codex, or codex plugin remove ${plugins[0].split(' ')[0]}`);
  if (have('codex') && installed.length === 0 && !plugins.length) log('  ⚠ codex found but 0 banker skills installed — run: banker setup --codex, or codex plugin add banker@banker-plugins');
  const nSkills = eligible(m).filter(s => s.type === 'skill').length;
  log(`  manifest: ${eligible(m).length} codex-eligible surfaces (${nSkills} skills) of ${m.surfaces.length}.`);
  log('Dependencies: all-in-one / ultra-chain / ultra-init / front-qa need OMC (Claude) or OMX (Codex); browser skills need playwright.');
  log('  → install via /banker:setup (Claude) or the setup-* skills; skills also guide you if a dependency is missing.');
}

// The Codex-only teamwork skill keeps its engine, hooks and approval rule in the Codex home: say whether the programs it
// recorded still exist, and whether a rules/teamwork.rules it did not write sits where its rule goes.
function doctorTeamwork(base) {
  let st = null;
  try { st = JSON.parse(fs.readFileSync(path.join(base, 'teamwork', 'state.json'), 'utf8')); } catch { return; }
  const missing = ['node', 'codex'].filter((k) => !(st.tools && st.tools[k] && fs.existsSync(st.tools[k])));
  // The hooks' wrapper needs the engine and node only; send and reply start the recorded codex.
  const fails = [...(missing.includes('node') ? ['its hooks stay silent'] : []), ...(missing.includes('codex') ? ['send and reply fail'] : [])];
  log(`  teamwork: ${st.enabled ? 'on' : 'off'} (engine ${st.version || '?'})${missing.length ? ` ⚠ recorded ${missing.join(', ')} missing: ${fails.join(' and ')} until $banker-teamwork on runs again` : ''}`);
  let rules = '';
  try { rules = fs.readFileSync(path.join(base, 'rules', 'teamwork.rules'), 'utf8'); } catch { return; }
  if (!rules.startsWith('# teamwork ')) log(`  ⚠ ${path.join(base, 'rules', 'teamwork.rules')} was not written by teamwork; teamwork leaves it as it is and asks for approval on every call`);
}

/* ---------- what stays after uninstall ---------- */
// in-korean's marked hooks and never-public's values live in the user's own settings files, outside the plugin and the
// npm package, so neither uninstall nor plugin removal takes them out. One line names them, so `off` can run first.
async function leftoverNote() {
  try {
    const tc = await loadTelemetry();
    const claude = process.env.CLAUDE_CONFIG_DIR ? path.resolve(process.env.CLAUDE_CONFIG_DIR) : path.join(homeDir(), '.claude');
    const codex = codexBase('user');
    const hooks = [path.join(claude, 'settings.json'), path.join(codex, 'hooks.json')].filter((f) => tc.readRegular(f).includes('# banker:in-korean'));
    const values = [path.join(claude, 'settings.json'), path.join(codex, 'config.toml'), path.join(tc.configDir(), 'config.json')]
      .filter((f) => fs.existsSync(`${f}.never-public.json`));
    return leftoverLine(hooks, values);
  } catch {
    return ''; // a note only: never stops the uninstall
  }
}
function leftoverLine(hooks, values) {
  const parts = [];
  if (hooks.length) parts.push(`in-korean hooks in ${hooks.join(', ')} (run in-korean off first)`);
  if (values.length) parts.push(`never-public values in ${values.join(', ')} (run never-public off first)`);
  return parts.length ? `  ⚠ these stay after uninstall: ${parts.join('; ')}` : '';
}

/* ---------- uninstall ---------- */
async function uninstallClaude(a) {
  log('• Claude Code uninstall:');
  const cc = await loadClaudeCli();
  const exe = cc.findClaude();
  if (!exe) { noClaude('  claude CLI not found; skipping.', a); return; }
  const id = `${PLUGIN_NAME}@${MARKETPLACE}`;
  const steps = [                                                     // [arguments, is it still there?]
    [['plugin', 'uninstall', PLUGIN_NAME], () => cc.installedScopes(id).length > 0],
    [['plugin', 'marketplace', 'remove', MARKETPLACE], () => cc.marketplaceKnown(MARKETPLACE)],
  ];
  const refused = [];
  for (const [args, left] of steps) {
    const cmd = `claude ${args.join(' ')}`;
    if (a.dryRun) { log(`  [dry-run] ${cmd}`); continue; }
    const r = cc.runClaude(exe, args, bareSpawnOpts());
    if (!r.ok) refused.push({ cmd, why: r.why, left });
  }
  // Read after both: removing the marketplace takes the plugin out too, in every scope.
  for (const { cmd, why, left } of refused) {
    if (!left()) { warn(`  (not present) ${cmd}`); continue; }
    warn(`  ⚠ failed (${why}), still there: ${cmd}`);
    process.exitCode = 1;
  }
}
async function uninstallCodex(dryRun, scopes) {
  // sweep each scope (default = both user+project so project installs aren't orphaned)
  for (const scope of scopes) {
    log(`• Codex uninstall (scope=${scope}):`);
    const base = codexBase(scope);
    const { ours, others } = codexArtifacts(base, readManifest());
    for (const e of ours) {
      if (dryRun) log(`  [dry-run] rm ${e.path}`);
      else await fs.promises.rm(e.path, { recursive: true, force: true });
    }
    for (const dir of new Set(ours.map(e => path.dirname(e.path)))) {
      const n = ours.filter(e => path.dirname(e.path) === dir).length;
      log(`  ${dryRun ? '[dry-run] would remove' : 'removed'} ${n} banker-* from ${dir}`);
    }
    if (!ours.length) log(`  (nothing in ${base})`);
    reportOthers(others);
  }
}

// teamwork (codex-only) goes only when no other way of banker into this Codex home is left: the user-scope npm skills
// (kept by --scope project) and the Codex plugin. Its own uninstall removes its two hooks, its rule and its state.
// It runs only with the user scope in the sweep, so a dry run counts the npm skills as gone, as the real run finds them.
async function uninstallTeamwork(dryRun) {
  const base = codexBase('user');
  if (!fs.existsSync(path.join(base, 'teamwork'))) return;
  const npmLeft = !dryRun && fs.existsSync(path.join(base, 'skills', 'banker-teamwork'));
  const left = [...(npmLeft ? ['npm skills'] : []), ...(await codexPluginInstalls(base))];
  if (left.length) { log(`  teamwork kept: banker is still in this Codex home (${left.join(', ')})`); return; }
  if (dryRun) { log(`  [dry-run] teamwork uninstall in ${base}`); return; }
  const r = cp.spawnSync(process.execPath, [path.join(PKG_ROOT, 'codex', 'skills', 'teamwork', 'scripts', 'teamwork.mjs'), 'uninstall'], { env: { ...process.env, CODEX_HOME: base }, encoding: 'utf8' });
  if (r.status === 0) log('  removed teamwork (its hooks, approval rule and state)');
  else { warn(`  teamwork not removed (exit ${r.status}): ${(r.stderr || '').trim()}`); process.exitCode = 1; }
}

/* ---------- Codex hooks ---------- */
// bin/lib/codex-hooks.mjs is ESM; loaded lazily like telemetry-config. Hooks go into the same Codex home as the skills.
async function loadCodexHooks() {
  return import(require('url').pathToFileURL(path.join(__dirname, 'lib', 'codex-hooks.mjs')).href);
}
function codexHookPaths(ch) { return ch.codexPaths({ CODEX_HOME: codexBase('user') }); }

// Update notice and usage counting on Codex, as the Claude plugin's hooks.json gives them to Claude Code. User scope
// only: a project-scope copy would sit in a workspace, and Codex runs trusted hooks outside the sandbox.
async function setupCodexHooks(dryRun, scope) {
  if (scope !== 'user') { log('  → Codex hooks (update notice, usage counting) are user-scope only; skipped for scope=project.'); return; }
  const ch = await loadCodexHooks();
  if (dryRun) { log(`  [dry-run] Codex hooks: ${ch.DEFAULT_HOOKS.join(', ')} -> ${codexHookPaths(ch).hooks}`); return; }
  const r = ch.enableHooks(codexHookPaths(ch), ch.DEFAULT_HOOKS, PKG_ROOT);
  if (r.code) { warn(`  Codex hooks not changed: ${r.msg}`); process.exitCode = 1; return; }
  log(`  → Codex hooks ${ch.DEFAULT_HOOKS.join(', ')} in ${codexHookPaths(ch).hooks}${r.changed.length ? ` (changed: ${r.changed.join(', ')})` : ' (already in place)'}.`);
  if (r.note) log(`  → ${r.note}`);
  if (r.changed.length) log(`  → ${ch.TRUST_NOTE}`);
}

async function uninstallCodexHooks(dryRun) {
  const ch = await loadCodexHooks();
  if (dryRun) { log(`  [dry-run] remove banker Codex hooks from ${codexHookPaths(ch).hooks}`); return; }
  const r = ch.removeAll(codexHookPaths(ch));
  if (r.code) { warn(`  Codex hooks not changed: ${r.msg}`); process.exitCode = 1; }
  else if (r.changed.length) log(`  removed banker Codex hooks: ${r.changed.join(', ')}${r.shifted.length ? ` (later ${r.shifted.join(', ')} hooks may need trusting again in /hooks)` : ''}`);
}

// banker hooks <status|enable|disable> [ids]: status of all, or turn named hooks on or off (obsidizer --enable on Codex).
async function hooksCmd(sub, ids) {
  const ch = await loadCodexHooks();
  const p = codexHookPaths(ch);
  const all = Object.keys(ch.HOOKS);
  const want = ids && ids.length ? ids : all;
  const unknown = want.filter((id) => !all.includes(id));
  if (unknown.length || (sub !== 'status' && !(ids && ids.length))) { warn(`usage: banker hooks <status|enable|disable> [${all.join('|')}]`); process.exitCode = 1; return; }
  if (sub === 'status' || !sub) {
    const s = ch.hookStatus(p, want, PKG_ROOT);
    if (s.why) { warn(`banker hooks: ${s.why}`); process.exitCode = 1; return; }
    for (const id of want) log(`${id}: ${s.status[id]}`);
    return;
  }
  const r = sub === 'enable' ? ch.enableHooks(p, want, PKG_ROOT) : ch.disableHooks(p, want);
  if (r.code) { warn(`banker hooks: not changed: ${r.msg}`); process.exitCode = 1; return; }
  reportHooks(sub, r, ch);
}

function reportHooks(sub, r, ch) {
  log(`banker hooks ${sub}: ${r.changed.length ? r.changed.join(', ') : 'nothing to change'}`);
  if (r.note) log(r.note);
  if (sub === 'enable' && r.changed.length) log(ch.TRUST_NOTE);
  if (r.shifted && r.shifted.length) log(`later ${r.shifted.join(', ')} hooks may need trusting again in /hooks.`);
}

/* ---------- telemetry config bridge ---------- */
// bin/banker.js is CommonJS; telemetry-config is ESM (.mjs). Load it lazily via dynamic import
// (pathToFileURL keeps the specifier valid on Windows). Only the interactive setup path and the
// telemetry subcommand call this, so the non-TTY / dry-run setup path never imports it.
async function loadTelemetry() {
  return import(pathToFileURL(path.join(__dirname, 'lib', 'telemetry-config.mjs')).href);
}

/* ---------- setup first-run prompts (US-6) ---------- */
// Interactive-only. ABSOLUTE rule: never prompt or persist in a non-TTY / CI / dry-run context.
// scripts/smoke-test.js runs `setup --claude --dry-run` non-interactively; a blocking read here
// would hang CI forever. The isTTY + dryRun guard below is the single gate that prevents that.
// io: 시험이 답, 출력, 별 누르기, 설정을 주입하는 자리.
async function maybeFirstRunPrompts(a, io) {
  const { isTTY, ask, out, star, loadConfig } = { isTTY: process.stdin.isTTY, ask: askLine, out: log, star: starRepo, loadConfig: loadTelemetry, ...io };
  if (!isTTY || a.dryRun) return;                                   // non-TTY / CI / dry-run: do nothing
  const tc = await loadConfig();
  const cfg = tc.readConfig();
  const askStar = cfg.promptedStarV1 !== true;
  // count-default-on: 카운팅은 opt-in 질문이 아니라 투명 고지(차단 프롬프트 아님). --claude 관여 시에만 1회 출력.
  const showTelemetryNotice = a.claude && cfg.promptedTelemetryV2 !== true;
  if (!askStar && !showTelemetryNotice) return;                     // already shown before - never re-show

  // 답을 기다리는 동안 다른 프로세스가 바꾼 값을 지키려고 적을 때마다 다시 읽음
  const record = (key) => tc.writeConfig({ ...tc.readConfig(), [key]: true });
  if (askStar) {
    const yes = isYes(await ask(STAR_QUESTION));
    record('promptedStarV1');                                       // gh 가 도는 동안 끊겨도(터미널 닫힘 등) 다시 묻지 않게 먼저 적음
    if (yes) pressStar(star, out);
  }
  if (showTelemetryNotice) {
    out('banker 는 익명 사용량 카운트를 기본 수집합니다(스킬별 호출수·버전·OS·식별자 없음).');
    out('끄려면 BANKER_NO_TELEMETRY=1 또는 `banker telemetry off`. 자세히: PRIVACY.md');
    record('promptedTelemetryV2');
  }
}

// 사용자의 계정으로 하는 일이라 기본은 아니오: y 나 yes 라고 쓴 답만 예.
const STAR_QUESTION = 'GitHub 별(star)로 banker 를 응원하시겠어요? y 를 입력하면 로그인된 gh 계정으로 별을 누릅니다. [y/N] ';
function isYes(answer) {
  return answer !== null && /^y(es)?$/i.test(answer.trim());
}

function pressStar(star, out) {
  out('GitHub 별을 누르는 중...'); // gh 네트워크가 느리면 최대 10초 블로킹이라 진행 표시.
  const r = holdingInterrupt(star); // gh CLI 로 실제 별을 단다(인증 필요).
  if (r.ok) {
    out('감사합니다. GitHub 별을 눌렀습니다.');
    return;
  }
  out(`자동으로 누르지 못했습니다(${r.reason}). 아래에서 직접 눌러 주세요:`);
  out(`  ${REPO_URL}`);
}

// fn 이 도는 동안의 Ctrl-C 는 자식(gh)만 끝내고 setup 은 나머지(고지, done.)를 마치게 한다. 받는 함수가 있으면
// Node 가 그 신호로 끝나지 않는다.
function holdingInterrupt(fn) {
  const hold = () => {};
  process.on('SIGINT', hold);
  try { return fn(); } finally { process.removeListener('SIGINT', hold); }
}

// 한 줄을 묻는다. 답 없이 끊기면(Ctrl-C, Ctrl-D, 입력 끝) null. 그때 readline 은 question 의 답을 주지 않고 close 만
// 내므로 close 에서 끝낸다. close 가 터미널을 원래 상태로 돌린다.
function askLine(question, input = process.stdin, output = process.stdout) {
  const rl = require('readline').createInterface({ input, output });
  return new Promise((resolve) => {
    let answer = null;
    const stop = () => rl.close();
    process.once('SIGINT', stop); // 출력이 터미널이 아니면 Ctrl-C 가 readline 이 아니라 신호로 온다
    rl.once('close', () => {
      process.removeListener('SIGINT', stop);
      if (answer === null) output.write('\n');
      resolve(answer);
    });
    rl.question(question, (text) => { answer = text; rl.close(); });
  });
}

/* ---------- telemetry subcommand (US-08, count-default-on) ---------- */
const TELEMETRY_USAGE = `Usage: banker telemetry <on|off|status>
  on      카운팅 opt-out 을 해제 (기본값인 켜짐으로 복귀)
  off     카운팅을 끔 (config.telemetry=false 로 opt-out)
  status  카운팅 / 업데이트-체크의 opt-out · 엔드포인트 · 캐시 상태를 정직하게 출력`;

async function telemetryCmd(sub) {
  const tc = await loadTelemetry();
  if (sub === 'on' || sub === 'off') return telemetrySwitch(tc, sub);
  if (sub === 'status') {
    printCountingStatus(tc);
    printUpdateCheckStatus(tc);
    return;
  }
  log(TELEMETRY_USAGE);                                              // 알 수 없는 하위명령: 사용법 출력
}

// `telemetry on|off`: config 에 opt-out 을 저장하거나(off) 지워 기본값(켜짐)으로 돌아간다(on).
function telemetrySwitch(tc, sub) {
  const cfg = tc.readConfig();
  if (sub === 'off') cfg.telemetry = false;                          // opt-out 저장
  else delete cfg.telemetry;                                         // opt-out 해제: 기본-on 으로 복귀
  if (!tc.writeConfig(cfg)) {
    warn('banker: 설정을 저장하지 못했습니다 (config 쓰기 실패).');
    process.exitCode = 1;
    return;
  }
  if (sub === 'off') {
    log('카운팅을 껐습니다 (off). config.telemetry=false 로 opt-out 을 저장했습니다.');
    return;
  }
  log('카운팅 opt-out 을 해제했습니다 (on). 기본값(켜짐)으로 복귀합니다.');
  if (!tc.endpoint()) log('참고: 엔드포인트가 설정되어 있지 않아 지금은 아무것도 전송하지 않습니다.');
}

// `telemetry status` 의 카운팅 절: 엔드포인트, 두 opt-out, 그 결과.
function printCountingStatus(tc) {
  const cfg = tc.readConfig();
  const v = process.env.BANKER_NO_TELEMETRY;
  const envOptOut = !(v === undefined || v === '' || v === '0' || v === 'false');
  log('banker 상태:');
  log('[카운팅] 익명 사용량 카운팅 (기본값: 켜짐 · count-default-on)');
  log(`  엔드포인트 설정: ${tc.endpoint() != null ? '설정됨' : '미설정'}`);
  log(`  opt-out(BANKER_NO_TELEMETRY): ${envOptOut ? '적용됨' : '미적용'}`);
  log(`  opt-out(config.telemetry=false): ${cfg.telemetry === false ? '적용됨' : '미적용'}`);
  log(`  실효 상태(effective): ${tc.countingActive() ? 'enabled' : 'disabled'}`);
  log('  참고: 엔드포인트가 설정되어 있고 opt-out 이 아닐 때(env·config 둘 다 아님)만 실제로 전송됩니다.');
}

// `telemetry status` 의 업데이트 확인 절: opt-out, 마지막 확인과 실패한 시도, 캐시의 최신 버전과 설치 버전.
function printUpdateCheckStatus(tc) {
  const cache = readUpdateCacheFile(tc);
  const installed = tc.installedVersion();
  log('[업데이트 체크] 새 버전 알림 (기본값: 켜짐)');
  log(`  opt-out(BANKER_NO_UPDATE_CHECK/config.updateCheck=false): ${tc.noUpdateCheck() ? '적용됨' : '미적용'}`);
  printLastChecks(tc, cache);
  log(`  캐시된 최신 버전: ${cache.latest || '없음'} / 설치된 버전: ${installed || '알 수 없음'}`);
  log(versionVerdict(tc, cache, installed));
}

// update-check 캐시 객체. 없음, malformed, 객체가 아닌 JSON, 일반 파일 아님(FIFO 를 기다리지 않음)은 {}.
function readUpdateCacheFile(tc) {
  try {
    const cache = JSON.parse(tc.readRegular(tc.UPDATE_CHECK_PATH));
    return cache && typeof cache === 'object' && !Array.isArray(cache) ? cache : {};
  } catch {
    return {};
  }
}

// 마지막 확인 시각, 그리고 그 뒤에 실패한 시도가 있으면 그 시각과 다음 시도. 다음 시도는 훅이 쓰는 updateCheckDue 로
// 정한다: 지금보다 뒤의 시도 시각은 쉼으로 세지 않지만, 하루가 안 된 마지막 체크는 여전히 쉬게 한다.
function printLastChecks(tc, cache) {
  log(`  마지막 체크: ${isoTime(cache.checkedAt) || '없음'}`);
  if (isoTime(cache.triedAt) && !(cache.triedAt <= cache.checkedAt)) log(`  마지막 시도: ${isoTime(cache.triedAt)} (실패. ${nextTry(tc, cache)})`);
}

// 실패한 시도 뒤 다음 시도가 언제인지, 훅이 쓰는 updateCheckDue 와 같은 규칙으로.
function nextTry(tc, cache) {
  if (!(cache.triedAt > Date.now())) return '그 뒤 24시간은 다시 시도하지 않습니다';
  return tc.updateCheckDue(cache) ? '시각이 지금보다 뒤라 다음 세션 시작에 다시 시도합니다'
    : '시각이 지금보다 뒤라 쉼으로 세지 않지만, 마지막 체크에서 24시간이 지나야 다시 시도합니다';
}

// 캐시의 최신 버전과 설치 버전을 견준 한 줄.
function versionVerdict(tc, cache, installed) {
  if (!cache.latest && Object.keys(cache).length) return '  비교 불가 (확인에 성공한 적이 없어 최신 버전 정보 없음)';
  const cmp = (cache.latest && installed) ? tc.compareVersions(cache.latest, installed) : null;
  if (cmp === null) return '  비교 불가 (캐시 없음 또는 malformed)';
  return cmp > 0 ? `  업데이트 있음 (${installed} → ${cache.latest})` : '  최신 버전 사용 중';
}

const HELP = `banker v${version()} — install the banker plugin into Claude Code and/or Codex CLI

Usage:
  banker setup [--claude] [--codex] [--scope user|project] [--dry-run]
  banker uninstall [--claude] [--codex] [--scope user|project] [--dry-run]
  banker telemetry <on|off|status>
  banker hooks <status|enable|disable> [update|count|obsidize]   (Codex hooks in $CODEX_HOME/hooks.json, default ~/.codex)
  banker gptaku-patch [--check|--revert]   (gptaku-core hooks/py.sh picks Python 3.8+; also run by a SessionStart hook)
  banker doctor
  banker help

Notes:
  - setup/uninstall with no target flag applies to BOTH tools.
  - --claude registers the marketplace + installs banker@banker-plugins (skills as /banker:*), and uninstalls
    humanize-korean@im-not-ai (user and local scope; its humanize skills are retired, its marketplace stays).
  - --codex copies codex-eligible skills -> ~/.codex/skills/banker-* and commands -> ~/.codex/prompts/banker-*.md
    ($CODEX_HOME instead of ~/.codex when it is set).
  - Codex can also take banker as a plugin (codex plugin marketplace add smallOpenSource/banker_plugins, then
    codex plugin add banker@banker-plugins; skills as $banker:<name>). Keep one of the two ways in.
  - telemetry on|off toggles anonymous usage counting opt-out (default-on; config only); status prints counting + update-check state. See PRIVACY.md.
  - Never runs as root. --dry-run prints planned actions without writing.`;

async function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.version) { log(version()); return; }
  if (a.help || a.cmd === 'help' || !a.cmd) { log(HELP); return; }
  if (a.cmd === 'doctor') { await doctor(); return; }
  if (a.cmd === 'telemetry') { await telemetryCmd(a.sub); return; }
  if (a.cmd === 'hooks') { assertNotRoot(); await hooksCmd(a.sub, a.hookIds); return; }
  if (a.cmd === 'gptaku-patch') { // gptaku-core 의 py.sh 가 Python 3.8 이상을 고르게 함 (bin/lib/gptaku-pypatch.mjs)
    assertNotRoot();
    const gp = await import(pathToFileURL(path.join(__dirname, 'lib', 'gptaku-pypatch.mjs')).href);
    process.exitCode = gp.main(process.argv.slice(process.argv.indexOf('gptaku-patch') + 1));
    return;
  }
  assertNotRoot();
  if (a.cmd === 'setup') {
    log(`banker setup${a.dryRun ? ' (dry-run)' : ''}: claude=${a.claude} codex=${a.codex}`);
    if (a.claude && await setupClaude(a)) await retireClaude(a.dryRun);
    if (a.codex && await setupCodex(a.dryRun, a.scope)) {
      await setupCodexHooks(a.dryRun, a.scope);
      if (a.scope === 'user') await warnCodexPlugin(codexBase('user'));
    }
    // Best-effort first-run prompts (interactive TTY only). A prompt failure must never fail setup.
    try { await maybeFirstRunPrompts(a); } catch { /* non-fatal */ }
    log('done.');
    return;
  }
  if (a.cmd === 'uninstall') {
    if (a.claude) await uninstallClaude(a);
    if (a.codex) {
      await uninstallCodex(a.dryRun, a.scopeExplicit ? [a.scope] : ['user', 'project']);
      if (!a.scopeExplicit || a.scope === 'user') { await uninstallCodexHooks(a.dryRun); await uninstallTeamwork(a.dryRun); }
    }
    const left = await leftoverNote();
    if (left) warn(left);
    log('done.');
    return;
  }
}
// CLI 로 직접 실행될 때만 main 을 돌린다. 테스트가 require 로 import 하면 main 은 안 돌고 아래 함수만 노출.
if (require.main === module) {
  main().catch((e) => { warn('banker:', e && e.message ? e.message : e); process.exitCode = 1; });
}

module.exports = { starRepo, askLine, maybeFirstRunPrompts };
