#!/usr/bin/env node
/*
 * banker wiki fallback: OMC's seven wiki tools (wiki_ingest, wiki_add, wiki_query, wiki_list, wiki_read, wiki_delete,
 * wiki_lint; 5.8.4's, with the page names of 5.29.1 too) without OMC, for a session whose OMC MCP server does not
 * load. Zero deps, node >= 16.7.
 *
 * It writes the same .omc/wiki an OMC session writes, so the two can share it, even at the same time:
 *  - the folder OMC picks (src/lib/worktree-paths.ts: the session's git toplevel, OMC_STATE_DIR/<projectId>,
 *    a .omc-workspace marker, the outermost superproject, $HOME/.omc for a folder outside git), and the same refusals
 *    of a workingDirectory in another repository;
 *  - the page format, append-on-same-title merge, index.md and log.md (src/hooks/wiki/storage.ts, ingest.ts);
 *  - the file OMC has for a title. OMC up to 5.8 names a page by the ASCII part of its title ("JWT 정책" is jwt.md); newer
 *    ones (seen in 5.27.0, 5.29.1) add a hash when that part does not tell the title (jwt-<16 hex>.md) and still find the
 *    old name. pickPage finds a page under either name;
 *  - OMC's lock (<wiki>/.wiki-lock.lock, O_EXCL, {"pid","timestamp"}, 5 s wait at 50 ms, a lock over 30 s old whose
 *    pid is dead is reaped) and its atomic write (.<name>.tmp.<uuid>, mode 0600, fsync, rename, folder fsync);
 *  - the response text of src/tools/wiki-tools.ts, byte for byte, so a reader of OMC's answers reads these too.
 * Input limits are the tools' declared zod schema (title <= 200, content <= 50,000, tags <= 20 of <= 50, ...).
 * A new page gets the old name, which every OMC finds, and the hashed one only when another title has the old name.
 * It differs from OMC on purpose in four more places, each a stop with an error and no file changed:
 *  - a page in the wiki has schemaVersion > 1 (a newer OMC format): ingest, add and delete do not write;
 *  - the page a title maps to exists but does not parse: OMC overwrites it (its body is lost), this does not;
 *  - that page is not UTF-8: OMC writes it back with the bytes it could not read replaced, this does not;
 *  - wiki_delete of index.md, log.md or environment.md: OMC deletes it, this refuses.
 * After an ingest or add, when <wiki>/.obsidizer exists, each changed page goes through skills/obsidizer/obsidize.mjs
 * as hooks/obsidize-hook.mjs runs it (the hook watches MCP tool calls and `omx wiki` commands, never this script).
 *
 * --profile=omx is OMX 0.20.2's wiki instead, for a Codex session without the `omx` CLI (dist/wiki/*.js, the tool
 * handler of dist/mcp/wiki-server.js and `omx wiki` of dist/cli/mcp-parity.js): omx_wiki/ in the session cwd or the
 * workingDirectory (resolveWorkingDirectoryForState, with OMX_MCP_WORKDIR_ROOTS), read from .omx/wiki while only
 * that exists; slugs that keep letters of any script (NFC); a lock folder <wiki>/.wiki-lock.lock (mkdir, 5 s at 50 ms,
 * never reaped); a temporary file beside the target, then rename; OMX's simpler frontmatter reading (no BOM
 * removal, tags split on every comma); OMX's answers, which are JSON (pretty, or one line with --json, as
 * `omx wiki` prints them). No git, no .gitignore. The same inputs are checked against the same schema (OMX checks
 * none), and the same stops hold (OMX itself refuses to delete its reserved files); wiki_refresh, OMX's eighth
 * tool, is not here.
 *
 * Usage: node wiki.mjs <tool> [--input '<json>' | --input-file <path>] [--json] [--profile=omc|omx]
 *                      [--report=mcp|omx|wiki.mjs [--page=<file> ...]]
 *   <tool>   wiki_ingest | wiki_add | wiki_query | wiki_list | wiki_read | wiki_delete | wiki_lint (or without wiki_)
 *   --json   print the result as OMX's `omx wiki ... --json` does ({"created":[..],...}; {"error":".."} on an error)
 *   --report after the answer, the lines append_wiki's report takes as they are: the way the page was written, the
 *            page, what git says of it, and every number of the lint. With wiki_ingest and wiki_add it lints then; with
 *            wiki_lint it names the pages of --page (written by OMC's MCP tools or `omx wiki`). A session left the
 *            lint out, and another wrote "1 orphan, 5 stale" down as one orphan.
 *   exit     0 done, 1 the tool reported an error (the text says why), 2 a usage error
 */
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RESERVED = new Set(['index.md', 'log.md', 'environment.md']);
const CATEGORIES = ['architecture', 'decision', 'pattern', 'debugging', 'environment', 'session-log', 'reference', 'convention'];
const CONFIDENCES = ['high', 'medium', 'low'];
const SCHEMA_VERSION = 1;
const WORKSPACE_MARKER = '.omc-workspace';
const LOCK_TIMEOUT_MS = 5000;
const LOCK_RETRY_MS = 50;
const STALE_LOCK_MS = 30000;
const STALE_DAYS = 30;
const MAX_PAGE_SIZE = 10240;
const DAY_MS = 24 * 60 * 60 * 1000;
const OBSIDIZE_TIMEOUT_MS = 4000;
// The canonicalizer beside this skill: Claude Code plugin and npm package (skills/), the Codex npm copy
// (~/.codex/skills/banker-<name>/), the Codex plugin's renamed copy (codex/renamed-skills/append_wiki/).
const CANONICALIZERS = [
  path.join(HERE, '..', 'obsidizer', 'obsidize.mjs'),
  path.join(HERE, '..', 'banker-obsidizer', 'obsidize.mjs'),
  path.join(HERE, '..', '..', '..', 'skills', 'obsidizer', 'obsidize.mjs'),
];

// ============================================================================
// git probes (src/lib/worktree-paths.ts)
// ============================================================================

// The folder goes to git as -C, and git itself starts in this script's own folder: on Windows a bare "git" is looked
// up in the current folder first, so starting it in the project would let a git.exe there run (as in banker 0.16.2).
// The script's folder always exists (the home folder may not). git -C <dir> behaves as if started in <dir>, so the
// answers are the same as OMC's cwd: <dir>.
// stdin is ignored, not a pipe: in the Codex Linux sandbox execFileSync throws EPERM for a stdin pipe though the program ran.
const GIT_START = path.dirname(fileURLToPath(import.meta.url));
function git(args, cwd, english = false) {
  return execFileSync('git', ['-C', path.resolve(cwd), ...args], {
    cwd: GIT_START,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    timeout: 5000,
    ...(english ? { env: { ...process.env, LC_ALL: 'C' } } : {}),
  });
}

function gitErrorStderr(err) {
  if (Buffer.isBuffer(err.stderr)) return err.stderr.toString('utf8');
  if (typeof err.stderr === 'string') return err.stderr;
  return typeof err.message === 'string' ? err.message : '';
}

function isGitCommandPath(p) {
  if (typeof p !== 'string' || p.length === 0) return false;
  return ['git', 'git.exe', 'git.cmd', 'git.bat'].includes(path.basename(p));
}

function hasSignal(err) {
  return typeof err.signal === 'string' && err.signal.length > 0;
}

function isSpawnOfGit(err) {
  const syscall = typeof err.syscall === 'string' ? err.syscall.toLowerCase() : '';
  if (!syscall.includes('spawn')) return false;
  return syscall.includes('git') || isGitCommandPath(err.path);
}

// The git executable is not there (spawn ENOENT), as opposed to git failing.
function isGitMissing(err) {
  if (!err || typeof err !== 'object' || err.code !== 'ENOENT') return false;
  if (err.killed === true || typeof err.status === 'number' || hasSignal(err)) return false;
  return isSpawnOfGit(err);
}

function isNotARepository(err) {
  if (!err || typeof err !== 'object') return false;
  if (['ENOENT', 'ETIMEDOUT', 'EACCES'].includes(err.code) || hasSignal(err)) return false;
  return err.status === 128 && /(?:not a git repository|must be run in a work tree)/i.test(gitErrorStderr(err));
}

function realOrNull(p) {
  try {
    return fs.realpathSync(path.resolve(p));
  } catch {
    return null;
  }
}

function realOrSelf(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
}

function expandForCompare(p) {
  const normalized = path.resolve(p);
  try {
    return fs.realpathSync.native(normalized);
  } catch {
    return realOrNull(normalized);
  }
}

function sameCanonicalPath(left, right) {
  const a = expandForCompare(left);
  const b = expandForCompare(right);
  if (!a || !b) return false;
  if (a === b) return true;
  if (process.platform !== 'win32') return false;
  const fold = (v) => v.replaceAll('/', '\\').toLowerCase();
  return fold(a) === fold(b);
}

function findGitMetadataDir(start) {
  let current = start;
  for (;;) {
    if (fs.existsSync(path.join(current, '.git'))) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function isCredibleRoot(root) {
  try {
    if (!fs.statSync(root).isDirectory()) return false;
  } catch {
    return false;
  }
  const rootReal = realOrNull(root);
  const meta = rootReal && findGitMetadataDir(rootReal);
  return Boolean(meta) && sameCanonicalPath(meta, rootReal);
}

function classifyTopLevel(stdout, cwd) {
  const failed = { status: 'probe_failed' };
  const root = stdout.trim();
  if (root.length === 0 || !path.isAbsolute(root) || !isCredibleRoot(root)) return failed;
  const cwdReal = realOrNull(cwd);
  const meta = cwdReal && findGitMetadataDir(cwdReal);
  if (!meta || !sameCanonicalPath(meta, root)) return failed;
  return { status: 'ok', root: realOrNull(meta) ?? meta };
}

// `git rev-parse --show-toplevel`, judged as OMC's probeGitTopLevel judges it.
function probeTopLevel(cwd) {
  let stdout;
  try {
    stdout = git(['rev-parse', '--show-toplevel'], cwd, true);
  } catch (err) {
    if (isNotARepository(err)) return { status: 'not_a_repository' };
    return { status: isGitMissing(err) ? 'git_missing' : 'probe_failed' };
  }
  return classifyTopLevel(stdout, cwd);
}

function gitTopLevel(cwd) {
  const probe = probeTopLevel(cwd);
  return probe.status === 'ok' ? probe.root : null;
}

function isBareRepository(cwd) {
  try {
    return git(['rev-parse', '--is-bare-repository'], cwd, true).trim() === 'true';
  } catch {
    return false;
  }
}

function gitCommonDir(cwd) {
  try {
    return fs.realpathSync(git(['rev-parse', '--path-format=absolute', '--git-common-dir'], cwd).trim());
  } catch {
    return null;
  }
}

// ============================================================================
// The project root a tool call works on (resolveWorkingDirectoryOrLinkedWorktree)
// ============================================================================

const probeFailedMessage = (wd) => `workingDirectory '${wd}' git probe failed and was not used. `
  + 'Cross-repository access is not permitted; pass a path inside the current repository or start the session there.';
const trustedLabel = (root) => path.basename(root) || 'current repository';
const outsideMessage = (wd, trusted) => `workingDirectory '${wd}' is outside the trusted worktree root '${trustedLabel(trusted)}'.`;
const foreignMessage = (wd, trusted) => `workingDirectory '${wd}' belongs to a different repository than '${trustedLabel(trusted)}' and was not used. `
  + 'Cross-repository access is not permitted; pass a path inside the current repository or start the session there.';
const missingMessage = (wd) => `workingDirectory '${wd}' does not exist or is not accessible.`;

// The session's own root: its git toplevel, or the folder itself outside git.
function trustedRootOf(label) {
  const cwd = process.cwd();
  const probe = probeTopLevel(cwd);
  if (probe.status === 'probe_failed' || probe.status === 'git_missing') throw new Error(probeFailedMessage(label));
  if (probe.status === 'ok') return probe.root;
  const cwdReal = realOrSelf(cwd);
  if (fs.existsSync(path.join(cwdReal, '.git')) && !isBareRepository(cwdReal)) throw new Error(probeFailedMessage(label));
  return cwd;
}

// A workingDirectory inside a repository: the session's own, or a linked worktree of it.
function repositoryRoot(root, trusted, trustedReal, wd) {
  let rootReal;
  try {
    rootReal = fs.realpathSync(root);
  } catch {
    throw new Error(missingMessage(wd));
  }
  if (sameCanonicalPath(rootReal, trustedReal)) return root;
  const trustedCommon = gitCommonDir(trusted);
  const providedCommon = gitCommonDir(root);
  if (trustedCommon && providedCommon && sameCanonicalPath(providedCommon, trustedCommon)) return root;
  throw new Error(foreignMessage(wd, trustedReal));
}

// A workingDirectory outside any repository: only a folder under the trusted root, which it then stands for.
function plainRoot(resolved, trusted, trustedReal, wd) {
  let real;
  try {
    real = fs.realpathSync(resolved);
  } catch {
    throw new Error(missingMessage(wd));
  }
  if (fs.existsSync(path.join(real, '.git')) && !isBareRepository(real)) throw new Error(probeFailedMessage(wd));
  const meta = findGitMetadataDir(real);
  if (meta && !sameCanonicalPath(realOrSelf(meta), trustedReal)) throw new Error(probeFailedMessage(wd));
  const rel = path.relative(trustedReal, real);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(outsideMessage(wd, trusted));
  return trusted;
}

export function resolveRoot(workingDirectory) {
  const label = workingDirectory && workingDirectory.length > 0 ? workingDirectory : 'session cwd';
  const trusted = trustedRootOf(label);
  if (!workingDirectory) return trusted;
  const resolved = path.resolve(workingDirectory);
  const trustedReal = realOrSelf(trusted);
  const probe = probeTopLevel(resolved);
  if (probe.status === 'ok') return repositoryRoot(probe.root, trusted, trustedReal, workingDirectory);
  if (probe.status !== 'not_a_repository') throw new Error(probeFailedMessage(workingDirectory));
  return plainRoot(resolved, trusted, trustedReal, workingDirectory);
}

// ============================================================================
// Where .omc is (getOmcRoot)
// ============================================================================

const SENSITIVE_NAMES = new Set([
  '.ssh', '.gnupg', '.aws', '.azure', '.gcloud', '.kube', 'ssh', '.pki',
  '.config', '.claude', '.claude.json', '.codex', '.gemini', '.cursor',
  '.vscode', '.ollama', '.docker', '.npm', '.cache', '.local',
  'desktop', 'documents', 'downloads', 'pictures', 'photos', 'music',
  'movies', 'videos', 'public', 'library',
]);
const isFsRoot = (dir) => path.dirname(dir) === dir;

function homeOrNull() {
  try {
    return path.resolve(os.homedir());
  } catch {
    return null;
  }
}

function findWorkspaceRoot(start) {
  if (process.env.OMC_DISABLE_MULTIREPO === '1') return null;
  let cursor;
  try {
    cursor = path.resolve(start || process.cwd());
  } catch {
    return null;
  }
  const home = homeOrNull();
  for (;;) {
    if (home && cursor === home) return null;
    if (fs.existsSync(path.join(cursor, WORKSPACE_MARKER))) return cursor;
    const parent = path.dirname(cursor);
    if (parent === cursor) return null;
    cursor = parent;
  }
}

function readMarkerConfig(workspaceRoot) {
  try {
    const raw = fs.readFileSync(path.join(workspaceRoot, WORKSPACE_MARKER), 'utf-8').trim();
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function sensitiveRoots() {
  const roots = [];
  const temp = (() => { try { return path.resolve(os.tmpdir()); } catch { return null; } })();
  if (temp) roots.push(temp);
  if (process.platform !== 'win32') return [...roots, '/var', '/usr', '/etc', '/opt', '/private/var'];
  roots.push('C:\\Windows', 'C:\\Program Files', 'C:\\Program Files (x86)', 'C:\\ProgramData');
  const drive = (/^[a-zA-Z]:/.exec(homeOrNull() || '') || [])[0];
  if (drive) roots.push(`${drive}\\Windows`, `${drive}\\Program Files`, `${drive}\\Program Files (x86)`, `${drive}\\ProgramData`);
  return roots;
}

function isWithinPath(ancestor, candidate) {
  const rel = path.relative(ancestor, candidate);
  return rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel));
}

function underSensitiveRoot(candidate) {
  const fold = (v) => (process.platform === 'win32' ? v.toLowerCase() : v);
  return sensitiveRoots().some((root) => {
    const r = fold(realOrSelf(root));
    const c = fold(candidate);
    return c === r || isWithinPath(r, c);
  });
}

function isHome(candidate) {
  const home = homeOrNull();
  if (!home) return false;
  const real = realOrSelf(home);
  return candidate === real || (process.platform === 'win32' && candidate.toLowerCase() === real.toLowerCase());
}

function hasSensitiveAncestor(candidate) {
  for (let cursor = candidate; ; cursor = path.dirname(cursor)) {
    const name = path.basename(cursor);
    if (name.startsWith('.') && name !== '.omc') return true;
    if (SENSITIVE_NAMES.has(name.toLowerCase())) return true;
    if (isFsRoot(cursor)) return false;
  }
}

// OMC keeps no state at the home folder itself, a dot folder, a known personal folder, the temp or a system folder.
function isSensitiveLocation(dir) {
  let candidate;
  try {
    candidate = realOrSelf(path.resolve(dir));
  } catch {
    return true;
  }
  if (isHome(candidate) || hasSensitiveAncestor(candidate)) return true;
  if (candidate === '/tmp' || candidate === '/private/tmp' || isFsRoot(candidate)) return true;
  return underSensitiveRoot(candidate);
}

function safeHome() {
  const home = path.resolve(os.homedir());
  if (isFsRoot(home)) throw new Error('Cannot resolve a safe non-git OMC state root: home resolves to the filesystem root.');
  return home;
}

function nonGitAnchor(start) {
  try {
    const workspace = findWorkspaceRoot(path.resolve(start || process.cwd()));
    if (workspace && !isSensitiveLocation(workspace)) return workspace;
  } catch {
    // fall back to the home folder
  }
  return safeHome();
}

// The outermost superproject of a submodule, or null.
function superprojectRoot(cwd) {
  let anchor = null;
  let probe = path.resolve(cwd);
  for (let depth = 0; depth < 32; depth++) {
    let up;
    try {
      up = git(['rev-parse', '--show-superproject-working-tree'], probe, true).trim();
    } catch {
      break;
    }
    if (!up) break;
    anchor = up;
    probe = up;
  }
  return anchor;
}

const sha16 = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
const safeName = (text) => text.replace(/[^a-zA-Z0-9_-]/g, '_');

function workspaceIdentifier(workspaceRoot) {
  const cfg = readMarkerConfig(workspaceRoot);
  if (cfg.id && typeof cfg.id === 'string' && cfg.id.trim()) {
    const safeId = safeName(cfg.id.trim());
    return `${safeId}-${sha16(safeId)}`;
  }
  return `${safeName(path.basename(workspaceRoot))}-${sha16(workspaceRoot)}`;
}

// A linked worktree's main repository root, so every worktree of a repository shares one identifier.
function primaryRootOf(root) {
  try {
    const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], root).trim();
    const isGitDir = path.basename(common) === '.git';
    const isSubmodule = common.includes(`${path.sep}.git${path.sep}modules`);
    const up = path.dirname(common);
    if (isGitDir && !isSubmodule && up && up !== root) return up;
  } catch {
    // not a repository: the root itself
  }
  return root;
}

function projectIdentifier(root) {
  const workspace = findWorkspaceRoot(root);
  if (workspace) return workspaceIdentifier(workspace);
  let remote = '';
  try {
    remote = git(['remote', 'get-url', 'origin'], root).trim();
  } catch {
    // no origin: the repository path names it
  }
  const primary = primaryRootOf(root);
  return `${safeName(path.basename(primary))}-${sha16(remote || primary)}`;
}

export function omcRootOf(root) {
  const stateDir = process.env.OMC_STATE_DIR;
  if (stateDir) {
    const id = !gitTopLevel(root) && !findWorkspaceRoot(root) ? 'non-git' : projectIdentifier(root);
    return path.join(stateDir, id);
  }
  const anchor = findWorkspaceRoot(root);
  if (anchor && !isSensitiveLocation(anchor)) return path.join(anchor, '.omc');
  const stateRoot = superprojectRoot(root) || root;
  if (!gitTopLevel(stateRoot)) return path.join(nonGitAnchor(stateRoot), '.omc');
  return path.join(stateRoot, '.omc');
}

/** The wiki folder a call with this workingDirectory (undefined: the session's) reads and writes. */
export function resolveWikiDir(workingDirectory) {
  return path.join(omcRootOf(resolveRoot(workingDirectory)), 'wiki');
}

// ============================================================================
// Atomic write (src/lib/atomic-write.ts) and the wiki lock (src/lib/file-lock.ts)
// ============================================================================

function writeAll(fd, content) {
  const bytes = Buffer.from(content, 'utf-8');
  let offset = 0;
  while (offset < bytes.length) {
    const written = fs.writeSync(fd, bytes, offset, bytes.length - offset);
    if (!Number.isInteger(written) || written <= 0) throw new Error('atomic write made no progress');
    offset += written;
  }
  if (fs.fstatSync(fd).size !== bytes.length) throw new Error('atomic write size verification failed');
}

function sameIdentity(a, b) {
  if (a.ino !== b.ino) return false;
  if (process.platform === 'win32' && (a.dev === 0n || b.dev === 0n)) return true;
  return a.dev === b.dev;
}

function isPrivateSingleLink(st) {
  if (process.platform === 'win32') return st.isFile() && Number(st.nlink) <= 1;
  return st.isFile() && Number(st.nlink) === 1 && (Number(st.mode) & 0o777) === 0o600;
}

// The temporary file is the one opened (not swapped for a link or another file) before it is published.
function checkTemp(fd, tempPath) {
  const own = fs.fstatSync(fd, { bigint: true });
  let named;
  try {
    named = fs.lstatSync(tempPath, { bigint: true });
  } catch {
    throw new Error('atomic write temporary file was replaced before rename');
  }
  if (!isPrivateSingleLink(own) || !isPrivateSingleLink(named)) {
    throw new Error('atomic write temporary file must be a private regular single-link file');
  }
  if (!sameIdentity(own, named)) throw new Error('atomic write temporary file was replaced before rename');
}

function checkPublished(fd, filePath) {
  let named;
  try {
    named = fs.lstatSync(filePath, { bigint: true });
  } catch {
    throw new Error('atomic write target was replaced at publication');
  }
  if (!named.isFile() || !sameIdentity(fs.fstatSync(fd, { bigint: true }), named)) {
    throw new Error('atomic write target was replaced at publication');
  }
}

function syncDir(dir) {
  try {
    const fd = fs.openSync(dir, 'r');
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // some platforms cannot fsync a folder
  }
}

function atomicWrite(filePath, content) {
  const dir = path.dirname(filePath);
  const tempPath = path.join(dir, `.${path.basename(filePath)}.tmp.${crypto.randomUUID()}`);
  fs.mkdirSync(dir, { recursive: true });
  const fd = fs.openSync(tempPath, 'wx', 0o600);
  let published = false;
  try {
    writeAll(fd, content);
    fs.fsyncSync(fd);
    checkTemp(fd, tempPath);
    renameRetry(tempPath, filePath);
    checkPublished(fd, filePath);
    published = true;
  } finally {
    fs.closeSync(fd);
    if (!published) unlinkQuiet(tempPath);
  }
  syncDir(dir);
}

// Windows refuses a rename onto a file another process has open or is replacing at that moment (EPERM, EBUSY,
// EACCES); measured on the Windows test box with two writers creating .omc/.gitignore together. It clears within
// milliseconds, so the rename is tried again for up to about two seconds there. Other systems rename atomically.
const RENAME_BUSY = new Set(['EPERM', 'EBUSY', 'EACCES']);
const PAUSE = new Int32Array(new SharedArrayBuffer(4));
function renameRetry(from, to) {
  for (let attempt = 1; ; attempt++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (err) {
      if (process.platform !== 'win32' || !RENAME_BUSY.has(err.code) || attempt >= 20) throw err;
      Atomics.wait(PAUSE, 0, 0, 10 * attempt);
    }
  }
}

function unlinkQuiet(p) {
  try {
    fs.unlinkSync(p);
  } catch {
    // already gone
  }
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return Boolean(err && err.code === 'EPERM');
  }
}

// Older than 30 s and its owner (the pid inside) dead or unknown.
function isLockStale(lockPath) {
  try {
    if (Date.now() - fs.statSync(lockPath).mtimeMs < STALE_LOCK_MS) return false;
  } catch {
    return false;
  }
  try {
    const payload = JSON.parse(fs.readFileSync(lockPath, 'utf-8'));
    if (payload.pid && isProcessAlive(payload.pid)) return false;
  } catch {
    // unreadable: stale when old enough
  }
  return true;
}

function openLock(lockPath) {
  let fd;
  try {
    fd = fs.openSync(lockPath, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY, 0o600);
  } catch (err) {
    if (err && err.code === 'EEXIST') return null;
    throw err;
  }
  try {
    fs.writeSync(fd, JSON.stringify({ pid: process.pid, timestamp: Date.now() }), null, 'utf-8');
  } catch (err) {
    try { fs.closeSync(fd); } catch { /* already closed */ }
    unlinkQuiet(lockPath);
    throw err;
  }
  return { fd, path: lockPath };
}

function tryLock(lockPath) {
  const handle = openLock(lockPath);
  if (handle || !isLockStale(lockPath)) return handle;
  unlinkQuiet(lockPath);
  try {
    return openLock(lockPath);
  } catch {
    return null;
  }
}

function acquireLock(lockPath) {
  const first = tryLock(lockPath);
  if (first) return first;
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  const cell = new Int32Array(new SharedArrayBuffer(4));
  while (Date.now() < deadline) {
    Atomics.wait(cell, 0, 0, Math.min(LOCK_RETRY_MS, deadline - Date.now()));
    const handle = tryLock(lockPath);
    if (handle) return handle;
  }
  return null;
}

// ============================================================================
// Storage (src/hooks/wiki/storage.ts)
// ============================================================================

/** Create the wiki folder and keep wiki/ in <omc root>/.gitignore. */
function ensureWikiDir(ctx) {
  if (!fs.existsSync(ctx.wikiDir)) fs.mkdirSync(ctx.wikiDir, { recursive: true });
  const ignore = path.join(ctx.omcRoot, '.gitignore');
  // latin1 keeps every byte: a .gitignore in another encoding (a cp949 comment) comes back as it was.
  const has = () => fs.existsSync(ignore) && fs.readFileSync(ignore, 'latin1').includes('wiki/');
  try {
    if (!fs.existsSync(ignore)) return atomicWrite(ignore, 'wiki/\n');
    const content = fs.readFileSync(ignore, 'latin1');
    if (!content.includes('wiki/')) atomicWrite(ignore, Buffer.from(`${content.replace(/[ \t\r\n\v\f]+$/, '')}\nwiki/\n`, 'latin1'));
  } catch (err) {
    // This runs before the lock, as in OMC: another writer may be making the same file. Its result is what is wanted.
    if (!has()) throw err;
  }
}

function withOmcLock(ctx, fn) {
  ensureWikiDir(ctx);
  const lockPath = path.join(ctx.wikiDir, '.wiki-lock.lock');
  const handle = acquireLock(lockPath);
  if (!handle) throw new Error(`Failed to acquire file lock: ${lockPath}`);
  try {
    return fn();
  } finally {
    try { fs.closeSync(handle.fd); } catch { /* already closed */ }
    unlinkQuiet(handle.path);
  }
}

// How the omc profile reads, names, writes and locks; the omx profile's is OMX_STORE.
const OMC_STORE = {
  owner: 'OMC', parse: parseFrontmatter, pick: pickPage, write: atomicWrite, ensure: ensureWikiDir, lock: withOmcLock,
  stopsBeforeLock: true,
};

const unquote = (v) => {
  if (v.startsWith('"') && v.endsWith('"')) return v.slice(1, -1);
  if (v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return v;
};
const escapeYaml = (v) => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r');
const unescapeYaml = (v) => v.replace(/\\(\\|"|n|r)/g, (_, ch) => (ch === 'n' ? '\n' : ch === 'r' ? '\r' : ch));

function parseSimpleYaml(yaml) {
  const result = {};
  for (const line of yaml.split('\n')) {
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim();
    let value = line.slice(colon + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) value = unescapeYaml(unquote(value));
    else if (value.startsWith("'") && value.endsWith("'")) value = unquote(value);
    if (key) result[key] = value;
  }
  return result;
}

// One character inside a quoted item: returns how many more characters it took (an escape or a doubled quote).
function quotedChar(st, inner, i) {
  const ch = inner[i];
  st.current += ch;
  const escaped = st.quote === '"' && ch === '\\' && i + 1 < inner.length;
  const doubled = st.quote === "'" && ch === "'" && inner[i + 1] === "'";
  if (escaped || doubled) {
    st.current += inner[i + 1];
    return 1;
  }
  if (ch === st.quote) st.quote = null;
  return 0;
}

// The inside of `[a, "b, c"]` split on commas outside quotes; a quote opens only at the start of an item.
function splitFlowItems(inner) {
  const st = { items: [], current: '', quote: null };
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (st.quote) {
      i += quotedChar(st, inner, i);
    } else if ((ch === '"' || ch === "'") && st.current.trim() === '') {
      st.quote = ch;
      st.current += ch;
    } else if (ch === ',') {
      st.items.push(st.current);
      st.current = '';
    } else {
      st.current += ch;
    }
  }
  st.items.push(st.current);
  return st.items;
}

function parseYamlArray(value) {
  if (!value) return [];
  const trimmed = value.trim();
  if (!(trimmed.startsWith('[') && trimmed.endsWith(']'))) return trimmed ? [trimmed] : [];
  return splitFlowItems(trimmed.slice(1, -1)).map((item) => {
    const scalar = item.trim();
    const bare = unquote(scalar);
    return scalar.startsWith('"') && scalar.endsWith('"') ? unescapeYaml(bare) : bare;
  }).filter(Boolean);
}

// A page's frontmatter and body, its YAML read with yamlOf and its flow arrays with arrayOf (OMC and OMX differ there).
function readFrontmatter(normalized, yamlOf, arrayOf) {
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) return null;
  const fm = yamlOf(match[1]);
  return {
    frontmatter: {
      title: String(fm.title || ''),
      tags: arrayOf(fm.tags),
      created: String(fm.created || new Date().toISOString()),
      updated: String(fm.updated || new Date().toISOString()),
      sources: arrayOf(fm.sources),
      links: arrayOf(fm.links),
      category: fm.category || 'reference',
      confidence: fm.confidence || 'medium',
      schemaVersion: Number(fm.schemaVersion) || SCHEMA_VERSION,
    },
    content: match[2],
  };
}

export function parseFrontmatter(raw) {
  return readFrontmatter((raw.startsWith('\uFEFF') ? raw.slice(1) : raw).replace(/\r\n/g, '\n'), parseSimpleYaml, parseYamlArray);
}

export function serializePage(page) {
  const fm = page.frontmatter;
  const list = (items) => `[${items.map((x) => `"${escapeYaml(x)}"`).join(', ')}]`;
  const yaml = [
    `title: "${escapeYaml(fm.title)}"`,
    `tags: ${list(fm.tags)}`,
    `created: ${fm.created}`,
    `updated: ${fm.updated}`,
    `sources: ${list(fm.sources)}`,
    `links: ${list(fm.links)}`,
    `category: ${fm.category}`,
    `confidence: ${fm.confidence}`,
    `schemaVersion: ${fm.schemaVersion}`,
  ].join('\n');
  return `---\n${yaml}\n---\n${page.content}`;
}

const MAX_SLUG = 64;
const TITLE_HASH = 16;
const asciiBase = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const titleHash = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, TITLE_HASH);

// The file name for a slug base, or a hash of the title when nothing is left of it.
function slugFile(base, title) {
  if (base) return `${base}.md`;
  let hash = 0;
  for (let i = 0; i < title.length; i++) hash = ((hash << 5) - hash + title.charCodeAt(i)) | 0;
  return `page-${Math.abs(hash).toString(16).padStart(8, '0')}.md`;
}

/** The name OMC up to 5.8 gives a title: its ASCII part. Different titles can share it. */
export function titleToSlug(title) {
  return slugFile(asciiBase(title).slice(0, MAX_SLUG), title);
}

const hashedName = (key) => `${asciiBase(key).slice(0, MAX_SLUG - TITLE_HASH - 1).replace(/-$/, '') || 'page'}-${titleHash(key)}.md`;

/**
 * The name newer OMC gives a title (titleToSlug of 5.27.0 and 5.29.1, src/hooks/wiki/storage.ts, MIT): the ASCII part
 * when it says it all, else that part with a hash of all the words. Two titles with one name are the same title to it
 * ("JWT" and "jwt!").
 */
export function titleKeyName(title) {
  const base = asciiBase(title);
  if (!base) return `page-${titleHash(title)}.md`;
  const words = title.replace(/(?:[^\p{L}\p{M}\p{N}]\p{M}*)+/gu, '-').replace(/^-|-$/g, '').toLowerCase().normalize('NFC');
  const mixed = /(?![a-z0-9])[\p{L}\p{N}]/u.test(words);
  return !mixed && base.length <= MAX_SLUG ? `${base}.md` : hashedName(mixed ? words : base);
}

/** The names a page of this title can have: old (what every OMC finds) and hashed (when another title has the old one). */
export function pageNames(title) {
  const old = titleToSlug(title);
  const key = titleKeyName(title);
  return { old, key, hashed: key === old ? hashedName(asciiBase(title)) : key };
}

/**
 * The file of a title, whether or not it is there yet. In this order:
 *  - a reserved old name, or a Windows device name with no such page: the newer name (refused later if it is one too);
 *  - the page under the old name, when it is of this title, or has no title and the title has only that name (as OMC);
 *  - the page under the hashed name;
 *  - no page: the old name. Also when the old name is taken by a page that does not parse (it may be this title's, so the
 *    caller stops there); taken by another title, the hashed name.
 */
function pickPage(ctx, title, look = pageLook(ctx, ctx.wikiDir)) {
  const { old, key, hashed } = pageNames(title);
  if (RESERVED.has(old)) return key;
  const there = process.platform === 'win32' && DEVICE_RE.test(old) ? null : look(old);
  if (!there && DEVICE_RE.test(old)) return key;
  if ((there?.title === '' && key === old) || (there?.title !== undefined && titleKeyName(there.title) === key)) return old;
  if (look(hashed)) return hashed;
  return there?.title !== undefined ? hashed : old;
}

// What is under a page name in dir: null for nothing, { title } for a page, {} for a file that does not parse.
function pageLook(ctx, dir) {
  return (filename) => {
    const filePath = safeWikiPath(dir, filename);
    if (!filePath || !fs.existsSync(filePath)) return null;
    const page = readPage(ctx, filename, dir);
    return page ? { title: page.frontmatter.title } : {};
  };
}

// A Windows device name, alone or before an extension (con.md, nul.md, com1.md, lpt9.md): on Windows such a file opens
// the device, so a write goes nowhere and a read waits on the console. The slugs keep OMC's and OMX's shape. A new page
// with such a name is refused on every OS (a wiki is often shared with a Windows PC). An existing one (the real OMC and
// OMX write con.md on Linux) is read, updated and deleted where it is an ordinary file; on Windows the name is refused
// before anything is read.
const DEVICE_RE = /^(?:con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])\s*(?:\..*)?$/iu;
export function refuseDeviceName(filename, { creating = true, platform = process.platform } = {}) {
  if ((creating || platform === 'win32') && DEVICE_RE.test(filename)) {
    throw new Error(`Wiki page ${filename} would be a Windows device name (CON, PRN, AUX, NUL, COM1-9, LPT1-9); give it another title`);
  }
  return filename;
}

function safeWikiPath(wikiDir, filename) {
  if (filename.includes('/') || filename.includes('\\') || filename.includes('..')) return null;
  const filePath = path.join(wikiDir, filename);
  return path.resolve(filePath).startsWith(path.resolve(wikiDir) + path.sep) ? filePath : null;
}

// Reads go to ctx.readDir (OMX's old .omx/wiki while only that exists), writes and their checks to ctx.wikiDir.
function readPage(ctx, filename, dir = ctx.readDir) {
  const filePath = safeWikiPath(dir, filename);
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    const parsed = ctx.p.parse(fs.readFileSync(filePath, 'utf-8'));
    return parsed ? { filename, frontmatter: parsed.frontmatter, content: parsed.content } : null;
  } catch {
    return null;
  }
}

function listPages(ctx, dir = ctx.readDir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.md') && !RESERVED.has(f)).sort();
}

function readAllPages(ctx, dir = ctx.readDir) {
  return listPages(ctx, dir).map((f) => readPage(ctx, f, dir)).filter((p) => p !== null);
}

function readWikiFile(ctx, name) {
  const p = path.join(ctx.readDir, name);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf-8') : null;
}

function writePageUnsafe(ctx, page) {
  if (RESERVED.has(page.filename)) throw new Error(`Cannot write to reserved wiki file: ${page.filename}`);
  ctx.p.ensure(ctx);
  const filePath = safeWikiPath(ctx.wikiDir, page.filename);
  if (!filePath) throw new Error(`Invalid wiki page filename: ${page.filename}`);
  ctx.p.write(filePath, serializePage(page));
}

function indexLine(page) {
  const summary = page.content.split('\n').find((l) => l.trim().length > 0)?.trim() || '';
  const truncated = summary.length > 80 ? `${summary.slice(0, 77)}...` : summary;
  return `- [${page.frontmatter.title}](${page.filename}) \u2014 ${truncated}`;
}

function updateIndexUnsafe(ctx) {
  const pages = readAllPages(ctx, ctx.wikiDir);
  const byCategory = new Map();
  for (const page of pages) {
    const cat = page.frontmatter.category;
    if (!byCategory.has(cat)) byCategory.set(cat, []);
    byCategory.get(cat).push(page);
  }
  const lines = ['# Wiki Index', '', `> ${pages.length} pages | Last updated: ${new Date().toISOString()}`, ''];
  for (const cat of [...byCategory.keys()].sort()) {
    lines.push(`## ${cat}`, '', ...byCategory.get(cat).map(indexLine), '');
  }
  ctx.p.ensure(ctx);
  ctx.p.write(path.join(ctx.wikiDir, 'index.md'), lines.join('\n'));
}

function appendLogUnsafe(ctx, entry) {
  ctx.p.ensure(ctx);
  const logPath = path.join(ctx.wikiDir, 'log.md');
  const line = `## [${entry.timestamp}] ${entry.operation}\n`
    + `- **Pages:** ${entry.pagesAffected.join(', ') || 'none'}\n`
    + `- **Summary:** ${entry.summary}\n\n`;
  // Bytes, not text: a log saved in another encoding keeps what it had.
  const existing = fs.existsSync(logPath) ? fs.readFileSync(logPath) : Buffer.from('# Wiki Log\n\n');
  ctx.p.write(logPath, Buffer.concat([existing, Buffer.from(line)]));
}

function withWikiLock(ctx, fn) {
  return ctx.p.lock(ctx, fn);
}

function appendLog(ctx, entry) {
  withWikiLock(ctx, () => appendLogUnsafe(ctx, entry));
}

// The log entry of a query or lint; OMX writes none while it reads the old .omx/wiki (so a read makes no omx_wiki/).
function appendReadLog(ctx, entry) {
  if (!ctx.legacy) appendLog(ctx, entry);
}

// Deliberate difference: a page in a newer format stops every write that rewrites pages or the index.
function refuseNewerSchema(ctx) {
  const newer = readAllPages(ctx, ctx.wikiDir).find((p) => p.frontmatter.schemaVersion > SCHEMA_VERSION);
  if (newer) {
    throw new Error(`Wiki page ${newer.filename} has schemaVersion ${newer.frontmatter.schemaVersion}, newer than the `
      + `${SCHEMA_VERSION} this fallback writes; nothing was changed. Use the ${ctx.p.owner} wiki tools of that version.`);
  }
}

// ============================================================================
// Operations (src/hooks/wiki/ingest.ts, query.ts, lint.ts)
// ============================================================================

const linkNames = (content) => [...new Set((content.match(/\[\[([^\]]+)\]\]/g) || []).map((m) => m.slice(2, -2).trim()))];

// The file a [[name]] leads to. A name can also be a page's file name (page-43a9c84c): its title is another one then, so
// with no page of that title the file by that name is taken.
function linkTarget(ctx, name, look) {
  const picked = ctx.p.pick(ctx, name, look);
  if (ctx.p !== OMC_STORE || look(picked)) return picked;
  const { old, key } = pageNames(name);
  return key === old && look(old) ? old : picked;
}

function extractWikiLinks(ctx, content) {
  const look = pageLook(ctx, ctx.wikiDir);
  return [...new Set(linkNames(content).map((name) => linkTarget(ctx, name, look)))];
}

/**
 * The links of a page as the files they lead to now. Links are stored as file names, so [[JWT 정책]] saved as one of the
 * title's names may have its page under the other; the names in the text tell which title a stored link was. A stored
 * link is left out only when it has no page and every title behind it has one (resolveStoredLinks of OMC 5.29.1, which
 * looks from the old name only).
 */
function currentLinks(ctx, page, look) {
  if (ctx.p !== OMC_STORE) return page.frontmatter.links;
  const behind = new Map();
  for (const name of linkNames(page.content)) {
    const { old, key, hashed } = pageNames(name);
    for (const file of new Set([old, key, hashed, ...(asciiBase(name) ? [] : ['.md'])])) behind.set(file, [...(behind.get(file) || []), name]);
  }
  return [...new Set(page.frontmatter.links.flatMap((link) => {
    const names = behind.get(link) || [];
    const moved = names.map((name) => linkTarget(ctx, name, look)).filter((file) => file !== link && look(file));
    return names.length > 0 && moved.length === names.length && !look(link) ? moved : [link, ...moved];
  }))];
}

function createPage(ctx, slug, input, now) {
  return {
    filename: slug,
    frontmatter: {
      title: input.title,
      tags: [...new Set(input.tags)],
      created: now,
      updated: now,
      sources: input.sources || [],
      links: extractWikiLinks(ctx, input.content),
      category: input.category,
      confidence: input.confidence || 'medium',
      schemaVersion: SCHEMA_VERSION,
    },
    content: `\n# ${input.title}\n\n${input.content}\n`,
  };
}

function mergePage(ctx, existing, input, now) {
  const rank = { high: 3, medium: 2, low: 1 };
  const fm = existing.frontmatter;
  const keepNew = (rank[input.confidence || 'medium'] || 2) >= (rank[fm.confidence] || 2);
  return {
    filename: existing.filename,
    frontmatter: {
      ...fm,
      tags: [...new Set([...fm.tags, ...input.tags])],
      updated: now,
      sources: [...new Set([...fm.sources, ...(input.sources || [])])],
      links: [...new Set([...fm.links, ...extractWikiLinks(ctx, input.content)])],
      confidence: keepNew ? (input.confidence || 'medium') : fm.confidence,
    },
    content: `${existing.content.trimEnd()}\n\n---\n\n## Update (${now})\n\n${input.content}\n`,
  };
}

// Deliberate differences: OMC takes a page it cannot parse for no page and writes a new one over it, and writes a page
// that is not UTF-8 (saved as cp949 by an editor) back with U+FFFD for what it could not read.
function refuseUnparsable(ctx, slug, existing) {
  const filePath = safeWikiPath(ctx.wikiDir, slug);
  if (existing && !isUtf8(fs.readFileSync(filePath))) {
    throw new Error(`Existing wiki page ${slug} is not UTF-8, so it was not overwritten; save it as UTF-8 first.`);
  }
  if (!existing && filePath && fs.existsSync(filePath)) {
    throw new Error(`Existing wiki page ${slug} has no readable frontmatter, so it was not overwritten; `
      + 'fix or remove it first.');
  }
}

function isUtf8(bytes) {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

// The page an ingest would merge into, after the stops; for OMC run once before the lock too (so a stop changes no
// file, not even the .gitignore the lock's setup writes). OMX makes omx_wiki/ before it stops, and so does omx.
function ingestTarget(ctx, slug) {
  if (RESERVED.has(slug)) throw new Error(`Cannot write to reserved wiki file: ${slug}`);
  refuseNewerSchema(ctx);
  const filePath = safeWikiPath(ctx.wikiDir, slug);
  // Seen before the read: before the lock another session may publish this page right after it, and that one is not unparsable.
  const wasThere = Boolean(filePath) && fs.existsSync(filePath);
  const existing = readPage(ctx, slug, ctx.wikiDir);
  if (existing || wasThere) refuseUnparsable(ctx, slug, existing);
  if (!existing) refuseDeviceName(slug);
  return existing;
}

function ingestKnowledge(ctx, input) {
  const pick = () => refuseDeviceName(ctx.p.pick(ctx, input.title), { creating: false });
  const now = new Date().toISOString();
  const result = { created: [], updated: [], totalAffected: 0 };
  if (ctx.p.stopsBeforeLock) ingestTarget(ctx, pick());
  else pick();
  withWikiLock(ctx, () => {
    const slug = pick(); // in the lock: another session may have made a page of this title, or taken its name, since
    const existing = ingestTarget(ctx, slug);
    writePageUnsafe(ctx, existing ? mergePage(ctx, existing, input, now) : createPage(ctx, slug, input, now));
    (existing ? result.updated : result.created).push(slug);
    updateIndexUnsafe(ctx);
    appendLogUnsafe(ctx, {
      timestamp: now,
      operation: 'ingest',
      pagesAffected: [...result.created, ...result.updated],
      summary: existing ? `Updated "${input.title}" with new content` : `Created new page "${input.title}"`,
    });
  });
  result.totalAffected = result.created.length + result.updated.length;
  return result;
}

export function tokenize(text) {
  const lower = text.toLowerCase();
  const latin = /[a-z0-9\u00C0-\u024F]+/g;
  const cjk = /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]+/g;
  const tokens = [...(lower.match(latin) || [])];
  for (const segment of lower.match(cjk) || []) {
    for (let i = 0; i < segment.length; i++) tokens.push(segment[i]);
    for (let i = 0; i < segment.length - 1; i++) tokens.push(segment.slice(i, i + 2));
  }
  const rest = lower.replace(latin, ' ').replace(cjk, ' ').split(/\s+/).filter((t) => t.length > 0 && /\p{L}/u.test(t));
  return [...tokens, ...rest];
}

function tagScore(page, filterTags, terms) {
  const tags = page.frontmatter.tags;
  let score = 0;
  if (filterTags && filterTags.length > 0) {
    score += filterTags.filter((t) => tags.some((pt) => pt.toLowerCase() === t.toLowerCase())).length * 3;
  }
  for (const term of terms) if (tags.some((t) => t.toLowerCase().includes(term))) score += 2;
  return score;
}

function titleScore(page, queryLower, terms) {
  const title = page.frontmatter.title.toLowerCase();
  if (title.includes(queryLower)) return 5;
  return terms.filter((term) => title.includes(term)).length * 2;
}

function contentScore(page, terms) {
  const lower = page.content.toLowerCase();
  let score = 0;
  let snippet = '';
  for (const term of terms) {
    const idx = lower.indexOf(term);
    if (idx === -1) continue;
    score += 1;
    if (snippet) continue;
    const start = Math.max(0, idx - 40);
    const end = Math.min(lower.length, idx + term.length + 80);
    const raw = page.content.slice(start, end).replace(/\n+/g, ' ').trim();
    snippet = (start > 0 ? '...' : '') + raw + (end < lower.length ? '...' : '');
  }
  return { score, snippet };
}

function defaultSnippet(page) {
  const line = page.content.split('\n').find((l) => l.trim().length > 0)?.trim() || '';
  return line.length > 120 ? `${line.slice(0, 117)}...` : line;
}

function queryWiki(ctx, queryText, options) {
  const { tags: filterTags, category, limit = 20 } = options;
  const queryLower = queryText.toLowerCase();
  const terms = tokenize(queryText);
  const matches = [];
  for (const page of readAllPages(ctx)) {
    if (category && page.frontmatter.category !== category) continue;
    const found = contentScore(page, terms);
    const score = tagScore(page, filterTags, terms) + titleScore(page, queryLower, terms) + found.score;
    if (score > 0) matches.push({ page, snippet: found.snippet || defaultSnippet(page), score });
  }
  matches.sort((a, b) => b.score - a.score);
  const limited = matches.slice(0, limit);
  appendReadLog(ctx, {
    timestamp: new Date().toISOString(),
    operation: 'query',
    pagesAffected: limited.map((m) => m.page.filename),
    summary: `Query "${queryText}" \u2192 ${limited.length} results (of ${matches.length} total)`,
  });
  return limited;
}

function pageIssues(page, links, incoming, filenames, now) {
  const { title, updated, confidence } = page.frontmatter;
  const issue = (severity, type, message) => ({ page: page.filename, severity, type, message });
  const issues = [];
  if (!incoming.has(page.filename) || incoming.get(page.filename).size === 0) {
    issues.push(issue('info', 'orphan', `No other pages link to "${title}"`));
  }
  const updatedAt = new Date(updated).getTime();
  if (now - updatedAt > STALE_DAYS * DAY_MS) {
    issues.push(issue('warning', 'stale', `"${title}" not updated in ${Math.floor((now - updatedAt) / DAY_MS)} days`));
  }
  for (const link of links.filter((l) => !filenames.has(l))) {
    issues.push(issue('error', 'broken-ref', `Broken link to "${link}" from "${title}"`));
  }
  if (confidence === 'low') issues.push(issue('info', 'low-confidence', `"${title}" has low confidence \u2014 consider verifying or removing`));
  const size = Buffer.byteLength(page.content, 'utf-8');
  if (size > MAX_PAGE_SIZE) {
    issues.push(issue('warning', 'oversized', `"${title}" is ${(size / 1024).toFixed(1)}KB \u2014 consider splitting into smaller pages`));
  }
  return issues;
}

function groupContradictions(group) {
  const out = [];
  const contradiction = (severity, message) => ({ page: group[0].filename, severity, type: 'structural-contradiction', message });
  const confidences = new Set(group.map((p) => p.frontmatter.confidence));
  if (confidences.size > 1 && confidences.has('high') && confidences.has('low')) {
    out.push(contradiction('warning', `Conflicting confidence levels for related pages: ${group.map((p) => `"${p.frontmatter.title}"`).join(', ')}`));
  }
  const tagCategories = new Map();
  for (const page of group) {
    for (const tag of page.frontmatter.tags) {
      if (!tagCategories.has(tag)) tagCategories.set(tag, new Set());
      tagCategories.get(tag).add(page.frontmatter.category);
    }
  }
  const mixed = [...tagCategories].find(([, cats]) => cats.size > 1);
  if (mixed) out.push(contradiction('info', `Tag "${mixed[0]}" appears in pages with different categories: ${[...mixed[1]].join(', ')}`));
  return out;
}

function structuralContradictions(pages) {
  const groups = new Map();
  for (const page of pages) {
    const prefix = page.filename.split('-').slice(0, 2).join('-');
    if (!groups.has(prefix)) groups.set(prefix, []);
    groups.get(prefix).push(page);
  }
  return [...groups.values()].filter((g) => g.length >= 2).flatMap(groupContradictions);
}

function lintWiki(ctx) {
  const pages = readAllPages(ctx);
  const filenames = new Set(pages.map((p) => p.filename));
  const titles = new Map(pages.map((p) => [p.filename, { title: p.frontmatter.title }]));
  const linksOf = new Map(pages.map((p) => [p.filename, currentLinks(ctx, p, (f) => titles.get(f) ?? null)]));
  const incoming = new Map();
  for (const page of pages) {
    for (const link of linksOf.get(page.filename)) {
      if (!incoming.has(link)) incoming.set(link, new Set());
      incoming.get(link).add(page.filename);
    }
  }
  const now = Date.now();
  const issues = [...pages.flatMap((p) => pageIssues(p, linksOf.get(p.filename), incoming, filenames, now)), ...structuralContradictions(pages)];
  const count = (type) => issues.filter((i) => i.type === type).length;
  const stats = {
    totalPages: pages.length, orphanCount: count('orphan'), staleCount: count('stale'), brokenRefCount: count('broken-ref'),
    lowConfidenceCount: count('low-confidence'), oversizedCount: count('oversized'), contradictionCount: count('structural-contradiction'),
  };
  appendReadLog(ctx, {
    timestamp: new Date().toISOString(),
    operation: 'lint',
    pagesAffected: [...new Set(issues.map((i) => i.page))],
    summary: `Lint: ${issues.length} issues (${stats.orphanCount} orphan, ${stats.staleCount} stale, ${stats.brokenRefCount} broken, ${stats.contradictionCount} contradictions)`,
  });
  return { issues, stats };
}

// ============================================================================
// The seven tools (src/tools/wiki-tools.ts): response text, and the OMX JSON shape for --json
// ============================================================================

const searchedSuffix = (root, pages) => ` (searched ${pages} page${pages === 1 ? '' : 's'} in ${path.basename(root)}/.omc/wiki)`;
const pageFile = (page) => refuseDeviceName(page.endsWith('.md') ? page : `${page}.md`, { creating: false });
const failure = (text) => ({ isError: true, text, data: { error: text } });

function toolIngest(ctx, a) {
  const result = ingestKnowledge(ctx, {
    title: a.title, content: a.content, tags: a.tags, category: a.category, sources: a.sources, confidence: a.confidence,
  });
  const text = `Wiki ingest complete.\n- Created: ${result.created.join(', ') || 'none'}\n`
    + `- Updated: ${result.updated.join(', ') || 'none'}\n- Total affected: ${result.totalAffected}`;
  return { text, data: result };
}

function toolAdd(ctx, a) {
  const slug = refuseDeviceName(pickPage(ctx, a.title), { creating: false });
  if (readPage(ctx, slug)) {
    return failure(`Page "${slug}" already exists. Use wiki_ingest to merge content into it, or wiki_delete to remove it first.`);
  }
  const result = ingestKnowledge(ctx, { title: a.title, content: a.content, tags: a.tags || [], category: a.category || 'reference' });
  return { text: `Wiki page created: ${result.created[0]}\nPath: .omc/wiki/${result.created[0]}`, data: result };
}

function toolQuery(ctx, a) {
  const matches = queryWiki(ctx, a.query, { tags: a.tags, category: a.category, limit: a.limit });
  if (matches.length === 0) {
    return { text: `No wiki pages match "${a.query}".${searchedSuffix(ctx.root, listPages(ctx).length)}`, data: [] };
  }
  const results = matches.map((m, i) => {
    const fm = m.page.frontmatter;
    return `### ${i + 1}. ${fm.title} (${fm.category}, ${fm.confidence})\n`
      + `**File:** ${m.page.filename} | **Tags:** ${fm.tags.join(', ')} | **Score:** ${m.score}\n`
      + `**Snippet:** ${m.snippet}`;
  });
  return { text: `## Wiki Query: "${a.query}"\n\n${matches.length} results:\n\n${results.join('\n\n')}`, data: matches };
}

function toolLint(ctx) {
  const report = lintWiki(ctx);
  const s = report.stats;
  if (report.issues.length === 0) return { text: `Wiki lint: ${s.totalPages} pages, no issues found.`, data: report };
  const lines = report.issues.map((i) => `- [${i.severity.toUpperCase()}] ${i.type}: ${i.message}`);
  const text = `## Wiki Lint Report\n\n**${s.totalPages} pages**, ${report.issues.length} issues:\n\n${lines.join('\n')}`
    + `\n\n**Summary:** ${s.orphanCount} orphan, ${s.staleCount} stale, ${s.brokenRefCount} broken refs, `
    + `${s.contradictionCount} contradictions, ${s.oversizedCount} oversized`;
  return { text, data: report };
}

function toolList(ctx) {
  const index = readWikiFile(ctx, 'index.md');
  const pages = listPages(ctx);
  const data = { pages, index };
  if (index) return { text: index, data };
  if (pages.length === 0) return { text: `Wiki is empty.${searchedSuffix(ctx.root, 0)} Use wiki_add or wiki_ingest to create pages.`, data };
  return { text: `Wiki has ${pages.length} pages but no index. Pages:\n${pages.map((p) => `- ${p}`).join('\n')}`, data };
}

function toolRead(ctx, a) {
  const filename = pageFile(a.page);
  const page = readPage(ctx, filename);
  if (!page) return failure(`Wiki page not found: ${filename}`);
  const fm = page.frontmatter;
  const links = currentLinks(ctx, page, pageLook(ctx, ctx.readDir));
  const header = [
    `## ${fm.title}`,
    `**Category:** ${fm.category} | **Confidence:** ${fm.confidence} | **Updated:** ${fm.updated}`,
    `**Tags:** ${fm.tags.join(', ')}`,
    links.length > 0 ? `**Links:** ${links.join(', ')}` : '',
    fm.sources.length > 0 ? `**Sources:** ${fm.sources.join(', ')}` : '',
    '',
  ].filter(Boolean).join('\n');
  return { text: `${header}\n${page.content}`, data: page };
}

function deletePageLocked(ctx, filename) {
  return withWikiLock(ctx, () => {
    const filePath = safeWikiPath(ctx.wikiDir, filename);
    if (!filePath || !fs.existsSync(filePath)) return false;
    refuseNewerSchema(ctx);
    fs.unlinkSync(filePath);
    updateIndexUnsafe(ctx);
    return true;
  });
}

// index.md, log.md, environment.md, or another spelling of one that names the same file (a case-blind disk).
function isReservedFile(ctx, filename) {
  if (RESERVED.has(filename)) return true;
  if (!RESERVED.has(filename.toLowerCase())) return false;
  try {
    const st = (n) => fs.statSync(path.join(ctx.wikiDir, n), { bigint: true });
    return sameIdentity(st(filename), st(filename.toLowerCase()));
  } catch {
    return false;
  }
}

function toolDelete(ctx, a) {
  const filename = pageFile(a.page);
  // Deliberate difference: OMC deletes its own index.md, log.md and environment.md when asked to.
  if (isReservedFile(ctx, filename)) throw new Error(`Cannot delete reserved wiki file: ${filename}`);
  refuseNewerSchema(ctx);
  if (!deletePageLocked(ctx, filename)) return failure(`Wiki page not found: ${filename}`);
  appendLog(ctx, { timestamp: new Date().toISOString(), operation: 'delete', pagesAffected: [filename], summary: `Deleted page "${filename}"` });
  return { text: `Deleted wiki page: ${filename}`, data: { deleted: true, page: filename } };
}

// ============================================================================
// Input validation: the tools' zod schemas (src/tools/wiki-tools.ts)
// ============================================================================

const str = (max) => ({ type: 'string', max });
const arr = (items, max) => ({ type: 'array', items, max });
const oneOf = (values) => ({ type: 'enum', values });
const optional = (spec) => ({ ...spec, optional: true });
const WD = { workingDirectory: optional(str()) };

const TOOLS = {
  wiki_ingest: {
    run: toolIngest, prefix: 'Error ingesting into wiki: ',
    schema: { title: str(200), content: str(50000), tags: arr(str(50), 20), category: oneOf(CATEGORIES),
      sources: optional(arr(str(100), 10)), confidence: optional(oneOf(CONFIDENCES)), ...WD },
  },
  wiki_query: {
    run: toolQuery, prefix: 'Error querying wiki: ',
    schema: { query: str(), tags: optional(arr(str())), category: optional(oneOf(CATEGORIES)),
      limit: optional({ type: 'int', min: 1, max: 50 }), ...WD },
  },
  wiki_lint: { run: toolLint, prefix: 'Error linting wiki: ', schema: { ...WD } },
  wiki_add: {
    run: toolAdd, prefix: 'Error adding wiki page: ',
    schema: { title: str(200), content: str(50000), tags: optional(arr(str(50), 20)), category: optional(oneOf(CATEGORIES)), ...WD },
  },
  wiki_list: { run: toolList, prefix: 'Error listing wiki: ', schema: { ...WD } },
  wiki_read: { run: toolRead, prefix: 'Error reading wiki page: ', schema: { page: str(), ...WD } },
  wiki_delete: { run: toolDelete, prefix: 'Error deleting wiki page: ', schema: { page: str(), ...WD } },
};
export const TOOL_NAMES = Object.keys(TOOLS);

function checkArray(spec, value, name) {
  if (!Array.isArray(value)) return `${name} must be an array`;
  if (spec.max !== undefined && value.length > spec.max) return `${name} must have at most ${spec.max} items`;
  for (let i = 0; i < value.length; i++) {
    const why = checkValue(spec.items, value[i], `${name}[${i}]`);
    if (why) return why;
  }
  return null;
}

const CHECKS = {
  array: checkArray,
  enum: (spec, value, name) => (spec.values.includes(value) ? null : `${name} must be one of ${spec.values.join(', ')}`),
  int: (spec, value, name) => (Number.isInteger(value) && value >= spec.min && value <= spec.max
    ? null : `${name} must be an integer from ${spec.min} to ${spec.max}`),
  string: (spec, value, name) => {
    if (typeof value !== 'string') return `${name} must be a string`;
    return spec.max !== undefined && value.length > spec.max ? `${name} must be at most ${spec.max} characters` : null;
  },
};

function checkValue(spec, value, name) {
  return CHECKS[spec.type](spec, value, name);
}

/** Why an input breaks the tool's declared schema, or null. Unknown keys are ignored, as zod strips them. */
export function validateInput(tool, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'input must be a JSON object';
  for (const [name, spec] of Object.entries(TOOLS[tool].schema)) {
    if (input[name] === undefined) {
      if (spec.optional) continue;
      return `${name} is required`;
    }
    const why = checkValue(spec, input[name], name);
    if (why) return why;
  }
  return null;
}

// ============================================================================
// Profile omx: OMX 0.20.2's wiki (dist/wiki/storage.js, dist/mcp/state-paths.js, dist/mcp/wiki-server.js)
// ============================================================================

const OMX_ROOTS_ENV = 'OMX_MCP_WORKDIR_ROOTS';

// The real path of p, or of its deepest existing parent with the rest put back on (canonicalizeExistingPath).
function omxCanonical(p) {
  try {
    return fs.realpathSync.native(p);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const suffixes = [];
  for (let current = p; ;) {
    const parent = path.resolve(current, '..');
    if (parent === current) return p;
    suffixes.unshift(current.substring(parent.length).replace(/^[\\/]+/, ''));
    current = parent;
    try {
      return suffixes.reduce((acc, segment) => path.resolve(acc, segment), fs.realpathSync.native(current));
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }
}

function omxAllowedRoots() {
  const raw = process.env[OMX_ROOTS_ENV];
  if (typeof raw !== 'string' || raw.trim() === '') return [];
  const roots = raw.split(path.delimiter).map((part) => part.trim()).filter(Boolean).map((part) => {
    if (part.includes('\0')) throw new Error(`${OMX_ROOTS_ENV} contains an invalid root with a NUL byte`);
    const resolvedRoot = path.resolve(part);
    const realRoot = omxCanonical(resolvedRoot);
    if (realRoot !== resolvedRoot) throw new Error(`${OMX_ROOTS_ENV} root "${resolvedRoot}" resolves through a symlink to "${realRoot}"`);
    return realRoot;
  });
  return [...new Set(roots)];
}

// OMX_MCP_WORKDIR_ROOTS, when set, holds the only folders a wiki may be in.
function omxPolicy(resolved) {
  const roots = omxAllowedRoots();
  if (roots.length === 0) return resolved;
  const canonical = omxCanonical(resolved);
  const inside = (root) => {
    const rel = path.relative(root, canonical);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  };
  if (!roots.some(inside)) throw new Error(`workingDirectory "${canonical}" is outside allowed roots (${OMX_ROOTS_ENV})`);
  return canonical;
}

// A Windows path on WSL as /mnt/<drive>/..; unchanged when it is no such path or the drive is not mounted.
function omxWindowsToWsl(raw) {
  const m = /^([a-zA-Z]):[\\/](.*)$/.exec(raw);
  if (!m) return raw;
  const mount = `/mnt/${m[1].toLowerCase()}`;
  if (!fs.existsSync(mount)) return raw;
  const rest = String(m[2] || '').replace(/\\/g, '/');
  return rest ? `${mount}/${rest}` : mount;
}

function omxWslToWindows(raw) {
  const m = /^\/mnt\/([a-zA-Z])(?:\/(.*))?$/.exec(raw);
  if (!m) return raw;
  return `${m[1].toUpperCase()}:\\${String(m[2] || '').replace(/\//g, '\\')}`;
}

// A workingDirectory in the other system's spelling: /mnt/<drive>/.. on Windows, <drive>:\.. elsewhere (WSL).
function omxHostPath(raw) {
  if (process.platform === 'win32') return raw.startsWith('/mnt/') ? omxWslToWindows(raw) : raw;
  if (!/^[a-zA-Z]:[\\/]/.test(raw)) return raw;
  const converted = omxWindowsToWsl(raw);
  if (converted === raw) throw new Error('workingDirectory Windows path is not available on this host');
  return converted;
}

/** The folder whose omx_wiki/ a call works on: the cwd, or the workingDirectory as given (no git lookup). */
export function omxRootOf(workingDirectory) {
  const raw = typeof workingDirectory === 'string' ? workingDirectory.trim() : '';
  if (raw.includes('\0')) throw new Error('workingDirectory contains a NUL byte');
  if (!raw) return omxPolicy(path.resolve(process.cwd()));
  return omxPolicy(path.resolve(omxHostPath(raw)));
}

function omxContext(workingDirectory) {
  const root = omxRootOf(workingDirectory);
  const wikiDir = path.join(root, 'omx_wiki');
  const legacyDir = path.join(root, '.omx', 'wiki');
  const legacy = !fs.existsSync(wikiDir) && fs.existsSync(legacyDir);
  return { p: OMX_STORE, root, wikiDir, readDir: legacy ? legacyDir : wikiDir, legacy };
}

// OMX's YAML reading: both quote kinds lose their quotes and take the same escapes; a flow array splits on every comma.
function omxSimpleYaml(yaml) {
  const result = {};
  for (const line of yaml.split('\n')) {
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim();
    let value = line.slice(colon + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = unescapeYaml(value.slice(1, -1));
    }
    if (key) result[key] = value;
  }
  return result;
}

function omxYamlArray(value) {
  if (!value) return [];
  const trimmed = value.trim();
  if (!(trimmed.startsWith('[') && trimmed.endsWith(']'))) return trimmed ? [trimmed] : [];
  return trimmed.slice(1, -1).split(',').map((item) => unescapeYaml(item.trim().replace(/^["']|["']$/g, ''))).filter(Boolean);
}

/** A page as OMX reads it: CRLF is LF, but a BOM is kept, so a page that starts with one does not parse. */
export function omxParseFrontmatter(raw) {
  return readFrontmatter(raw.replace(/\r\n/g, '\n'), omxSimpleYaml, omxYamlArray);
}

/** OMX's slug: letters and digits of any script stay (NFC), so a Korean title gives a Korean file name. */
export function omxTitleToSlug(title) {
  return slugFile(title.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 64), title);
}

// OMX's write: a temporary file beside the target, then rename. OMX names it <file>.<pid>.<ms>.tmp; here random
// bytes stand for the clock and the file must be new ('wx'), so a link planted at a name guessed from the pid and the
// clock is never followed (as banker names every temporary file). The name stays short: a 64-letter Korean slug is
// 195 bytes with .md, and a file name may have 255.
function omxAtomicWrite(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tempPath, content, { encoding: 'utf8', flag: 'wx' });
  try {
    renameRetry(tempPath, filePath);
  } catch (err) {
    unlinkQuiet(tempPath);
    throw err;
  }
}

function omxEnsureWikiDir(ctx) {
  fs.mkdirSync(ctx.wikiDir, { recursive: true });
}

// Does what fs.rmSync(at, { recursive: true, force: true }) does; a link goes, never what it leads to. That call ends
// Node 23, 24.0 to 24.13.0 and 25.0 to 25.3 on Windows without a word when the path holds a character outside ASCII.
const unlessGone = (fn) => { try { return fn(); } catch (err) { if (err.code !== 'ENOENT') throw err; return undefined; } };
function removeTree(at) {
  if (!fs.lstatSync(at, { throwIfNoEntry: false })?.isDirectory()) { unlessGone(() => fs.unlinkSync(at)); return; }
  for (const name of unlessGone(() => fs.readdirSync(at)) ?? []) removeTree(path.join(at, name));
  unlessGone(() => fs.rmdirSync(at));
}

// OMX's lock: the folder <wiki>/.wiki-lock.lock, made with mkdir. A folder left by a writer that died stays until
// removed by hand, as in OMX (it has no owner to check), so a write then stops after 5 s.
function withOmxLock(ctx, fn) {
  omxEnsureWikiDir(ctx);
  const lockPath = path.join(ctx.wikiDir, '.wiki-lock.lock');
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  for (;;) {
    try {
      fs.mkdirSync(lockPath);
      break;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      if (Date.now() >= deadline) throw new Error(`Timed out acquiring wiki lock at ${lockPath}`);
      Atomics.wait(PAUSE, 0, 0, LOCK_RETRY_MS);
    }
  }
  try {
    return fn();
  } finally {
    removeTree(lockPath);
  }
}

const OMX_STORE = {
  owner: 'OMX', parse: omxParseFrontmatter, pick: (ctx, title) => omxTitleToSlug(title), write: omxAtomicWrite, ensure: omxEnsureWikiDir, lock: withOmxLock,
};

// The tools' answers: OMX's server puts JSON.stringify(data, null, 2) in its text, and `omx wiki` prints that
// (pretty) or, with --json, JSON.stringify(data) on one line.
const omxAnswer = (data) => ({ text: JSON.stringify(data, null, 2), data });
const omxFailure = (message) => ({ isError: true, text: JSON.stringify({ error: message }, null, 2), data: { error: message } });

function omxIngest(ctx, a) {
  return omxAnswer(ingestKnowledge(ctx, {
    title: a.title, content: a.content, tags: a.tags, category: a.category, sources: a.sources, confidence: a.confidence,
  }));
}

function omxAdd(ctx, a) {
  const slug = refuseDeviceName(omxTitleToSlug(a.title), { creating: false });
  if (readPage(ctx, slug, ctx.wikiDir)) return omxFailure(`Page "${slug}" already exists. Use wiki_ingest to merge into it.`);
  const result = ingestKnowledge(ctx, { title: a.title, content: a.content, tags: a.tags || [], category: a.category || 'reference' });
  appendLog(ctx, { timestamp: new Date().toISOString(), operation: 'add', pagesAffected: result.created, summary: `Created wiki page ${slug}` });
  return omxAnswer(result);
}

function omxRead(ctx, a) {
  const page = readPage(ctx, pageFile(a.page));
  return page ? omxAnswer(page) : omxFailure('Wiki page not found');
}

// OMX deletes only in omx_wiki/ and never its reserved files; isReservedFile also catches another spelling of one on
// a case-blind disk, where OMX would delete it.
function omxDelete(ctx, a) {
  const filename = pageFile(a.page);
  const notFound = omxFailure(`Wiki page not found or reserved: ${filename}`);
  if (!fs.existsSync(ctx.wikiDir) || isReservedFile(ctx, filename)) return notFound;
  if (!deletePageLocked(ctx, filename)) return notFound;
  appendLog(ctx, { timestamp: new Date().toISOString(), operation: 'delete', pagesAffected: [filename], summary: `Deleted wiki page ${filename}` });
  return omxAnswer({ deleted: true, page: filename });
}

const OMX_TOOLS = {
  wiki_ingest: omxIngest,
  wiki_query: (ctx, a) => omxAnswer(queryWiki(ctx, a.query, { tags: a.tags, category: a.category, limit: a.limit })),
  wiki_lint: (ctx) => omxAnswer(lintWiki(ctx)),
  wiki_add: omxAdd,
  wiki_list: (ctx) => omxAnswer({ pages: listPages(ctx), index: readWikiFile(ctx, 'index.md') }),
  wiki_read: omxRead,
  wiki_delete: omxDelete,
};

function runOmxTool(name, input) {
  const tool = OMX_TOOLS[name];
  if (!tool) return omxFailure(`Unknown tool: ${name}`);
  const invalid = validateInput(name, input);
  if (invalid) return omxFailure(`invalid input: ${invalid}`);
  let ctx;
  let out;
  try {
    ctx = omxContext(input.workingDirectory);
    out = tool(ctx, input);
  } catch (err) {
    return omxFailure(err instanceof Error ? err.message : String(err));
  }
  if (!out.isError && (name === 'wiki_ingest' || name === 'wiki_add')) obsidize(ctx.wikiDir, out.data, true);
  return { isError: Boolean(out.isError), text: out.text, data: out.data };
}

// ============================================================================
// obsidizer: the hook's canonicalizer run, for the pages this call wrote
// ============================================================================

// With onlyPlainNames (omx), as the Codex hook does: only pages whose name is letters and digits of any script (an OMX
// slug of a Korean title is 커피-설계.md), "_", dots and dashes; no separator or space.
function obsidize(wikiDir, data, onlyPlainNames = false) {
  if (!fs.existsSync(path.join(wikiDir, '.obsidizer'))) return;
  const canonicalizer = CANONICALIZERS.find((p) => fs.existsSync(p));
  if (!canonicalizer) {
    process.stderr.write(`wiki.mjs: obsidizer is on (${path.join(wikiDir, '.obsidizer')}) but obsidize.mjs is not beside this skill; run obsidizer on the wiki later\n`);
    return;
  }
  const names = [...data.created, ...data.updated].filter((n) => !RESERVED.has(n) && (!onlyPlainNames || /^[\p{L}\p{N}_.-]+\.md$/u.test(n)));
  const pages = names.map((n) => path.join(wikiDir, n));
  for (const page of pages.filter((p) => fs.existsSync(p))) {
    const run = spawnSync(process.execPath, [canonicalizer, page, '--profile=omc', '--json'], {
      stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: OBSIDIZE_TIMEOUT_MS, windowsHide: true,
    });
    const why = run.error ? run.error.message : run.status !== 0 ? `exit ${run.status}: ${run.stderr || run.stdout}` : '';
    if (why) process.stderr.write(`wiki.mjs: obsidizer did not canonicalize ${path.basename(page)}: ${why.trim()}\n`);
  }
}

/**
 * Run one tool as OMC's MCP server would. Returns { isError, text, data }: text is OMC's response text, data the
 * OMX-shaped JSON result ({ error } when isError). The project is the process's cwd, as for OMC's server.
 * With profile 'omx', as `omx wiki` would: text is then OMX's JSON answer, pretty-printed.
 */
export function runTool(name, input = {}, profile = 'omc') {
  if (profile === 'omx') return runOmxTool(name, input);
  const tool = TOOLS[name];
  if (!tool) return failure(`Unknown tool: ${name}`);
  const invalid = validateInput(name, input);
  if (invalid) return failure(`${tool.prefix}invalid input: ${invalid}`);
  let ctx;
  let out;
  try {
    const root = resolveRoot(input.workingDirectory);
    const omcRoot = omcRootOf(root);
    const wikiDir = path.join(omcRoot, 'wiki');
    ctx = { p: OMC_STORE, root, omcRoot, wikiDir, readDir: wikiDir, legacy: false };
    out = tool.run(ctx, input);
  } catch (err) {
    return failure(`${tool.prefix}${err instanceof Error ? err.message : String(err)}`);
  }
  if (!out.isError && (name === 'wiki_ingest' || name === 'wiki_add')) obsidize(ctx.wikiDir, out.data);
  return { isError: Boolean(out.isError), text: out.text, data: out.data };
}

// ============================================================================
// --report: finished lines for append_wiki's report
// ============================================================================

const VIAS = { mcp: 'OMC MCP 도구', omx: '`omx wiki`', 'wiki.mjs': 'banker 대체(`wiki.mjs`)' };

function gitSays(file) {
  try {
    const code = git(['status', '--porcelain', '--ignored', '--', file], path.dirname(file)).slice(0, 2);
    if (code === '!!') return 'git 이 무시함(커밋되지 않음)';
    if (code === '??') return 'git 이 추적하지 않는 새 파일';
    return code ? `git 이 추적함, 커밋하지 않은 변경 있음(${code.trim()})` : 'git 이 추적함, 변경 없음';
  } catch {
    return 'git 상태를 확인하지 못함';
  }
}

function lintLine({ issues, stats: s }) {
  const broken = issues.filter((i) => i.type === 'broken-ref').map((i) => i.message);
  return `- lint: 전체 ${s.totalPages}쪽, 지적 ${issues.length}건(orphan ${s.orphanCount}, stale ${s.staleCount}, broken-ref ${s.brokenRefCount}, `
    + `contradiction ${s.contradictionCount}, oversized ${s.oversizedCount}, low-confidence ${s.lowConfidenceCount})${broken.length ? `. 깨진 링크: ${broken.join('; ')}` : ''}`;
}

// `lint` is wiki_lint's data, `pages` the file names this run wrote.
export function reportLines({ via, wikiDir, pages, lint }) {
  const shown = (file) => { const rel = path.relative(process.cwd(), file); return rel.startsWith('..') || path.isAbsolute(rel) ? file : rel.split(path.sep).join('/'); };
  const page = (name) => {
    const file = path.join(wikiDir, name);
    if (!fs.existsSync(file)) return `- 쪽: ${name} 위키에 없음(${shown(wikiDir)})`;
    const own = [...new Set(lint.issues.filter((i) => i.page === name).map((i) => i.type))];
    return `- 쪽: ${shown(file)} (${gitSays(file)}. 이 쪽의 lint 지적: ${own.join(', ') || '없음'})`;
  };
  return ['답에 그대로 옮길 줄:', `- 쓴 길: ${VIAS[via]}`, ...pages.map(page), lintLine(lint)];
}

function printReport(opts, result) {
  const { workingDirectory } = opts.input;
  const lint = opts.tool === 'wiki_lint' ? result : runTool('wiki_lint', workingDirectory ? { workingDirectory } : {}, opts.profile);
  const wikiDir = opts.profile === 'omx' ? omxContext(workingDirectory).wikiDir : resolveWikiDir(workingDirectory);
  const pages = opts.tool === 'wiki_lint' ? opts.pages.map((p) => pageFile(p)) : [...result.data.created, ...result.data.updated];
  const lines = lint.isError ? [`- lint: 하지 못함(${lint.data.error})`] : reportLines({ via: opts.report, wikiDir, pages, lint: lint.data });
  process.stdout.write(`${lines.join('\n')}\n`);
}

function reportMisuse({ report, pages, tool, profile }) {
  if (report === null) return pages.length ? '--page goes with --report' : null;
  if (!Object.keys(VIAS).includes(report)) return `unknown --report=${report}; ${Object.keys(VIAS).join(', ')}`;
  if (!['wiki_ingest', 'wiki_add', 'wiki_lint'].includes(tool)) return '--report goes with wiki_ingest, wiki_add or wiki_lint';
  if ((tool === 'wiki_lint') !== pages.length > 0) return 'wiki_lint --report takes --page=<file> for each page written; wiki_ingest and wiki_add know theirs';
  return (report === 'omx' && profile !== 'omx') || (report === 'mcp' && profile !== 'omc') ? `--report=${report} does not go with --profile=${profile}` : null;
}

// ============================================================================
// CLI
// ============================================================================

const PROFILES = new Set(['omc', 'omx']);
const USAGE = `usage: node wiki.mjs <tool> [--input '<json>' | --input-file <path>] [--json] [--profile=omc|omx]
       [--report=mcp|omx|wiki.mjs [--page=<file> ...]]
  tools: ${TOOL_NAMES.join(', ')} (the wiki_ prefix may be left out)
  exit: 0 done, 1 the tool reported an error, 2 a usage error`;

// The input file as text: UTF-8 (a BOM is dropped) or UTF-16 with its BOM. Anything else stops with exit 2 instead
// of writing U+FFFD into the wiki: Windows PowerShell 5.1's Set-Content writes the system code page (cp949 on Korean
// Windows) by default.
function decodeInputFile(bytes, file) {
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : null;
  try {
    const text = new TextDecoder(utf16 || 'utf-8', { fatal: true }).decode(bytes);
    return text.startsWith('\uFEFF') ? text.slice(1) : text;
  } catch {
    throw new Error(`--input-file ${file} is not UTF-8 (or UTF-16 with a BOM); write it as UTF-8`);
  }
}

function readInput(flag, value) {
  if (value === undefined) throw new Error(`missing value for ${flag}`);
  let raw = value;
  if (flag === '--input-file') {
    raw = decodeInputFile(fs.readFileSync(value), value);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`invalid ${flag} JSON: ${err.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${flag} must hold a JSON object`);
  return parsed;
}

// One argument into opts; returns how many more it took (the value of --input or --input-file).
function takeArg(opts, arg, next) {
  if (arg === '--json') opts.json = true;
  else if (arg === '--help' || arg === '-h') opts.help = true;
  else if (arg.startsWith('--profile=')) opts.profile = arg.slice('--profile='.length);
  else if (arg.startsWith('--report=')) opts.report = arg.slice('--report='.length);
  else if (arg.startsWith('--page=')) opts.pages.push(arg.slice('--page='.length));
  else if (arg === '--input' || arg === '--input-file') {
    if (opts.inputs++) throw new Error('give --input or --input-file once');
    opts.input = readInput(arg, next);
    return 1;
  } else if (!arg.startsWith('-') && !opts.tool) opts.tool = arg.startsWith('wiki_') ? arg : `wiki_${arg}`;
  else throw new Error(`unknown argument: ${arg}`);
  return 0;
}

export function parseArgs(argv) {
  const opts = { tool: null, input: {}, json: false, profile: 'omc', help: false, inputs: 0, report: null, pages: [] };
  for (let i = 0; i < argv.length; i++) i += takeArg(opts, argv[i], argv[i + 1]);
  return opts;
}

function misuseOf(opts) {
  if (!PROFILES.has(opts.profile)) return `unknown --profile=${opts.profile}; omc (.omc/wiki) or omx (omx_wiki/)`;
  return TOOLS[opts.tool] ? reportMisuse(opts) : `unknown tool: ${opts.tool}`;
}

function main(argv) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`wiki.mjs: ${err.message}\n${USAGE}\n`);
    return 2;
  }
  if (opts.help || !opts.tool) {
    (opts.help ? process.stdout : process.stderr).write(`${USAGE}\n`);
    return opts.help ? 0 : 2;
  }
  const misuse = misuseOf(opts);
  if (misuse) {
    process.stderr.write(`wiki.mjs: ${misuse}\n${USAGE}\n`);
    return 2;
  }
  const result = runTool(opts.tool, opts.input, opts.profile);
  const out = opts.json ? JSON.stringify(result.data) : result.text;
  process.stdout.write(`${out}\n`);
  if (opts.report !== null && !result.isError) printReport(opts, result);
  return result.isError ? 1 : 0;
}

// Run as a command only; a test imports the functions. Node resolves links for import.meta.url, not for argv[1].
function invokedDirectly() {
  // a path realpath cannot read is compared as given (resolve): answering false made the command exit 0 doing nothing.
  const ranAs = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
  return Boolean(process.argv[1]) && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url));
}

if (invokedDirectly()) process.exitCode = main(process.argv.slice(2));
