/**
 * seat-payload: the review payload the ralph-qa runner (seat-run.mjs) sends to an external seat,
 * built from the repository as step 2 of the skill's "외부 좌석 전송" says, and its checks.
 *
 * The author writes two files in the payload folder <d> (with a file tool, or `seat-run put`):
 *   short.md  the user's request and the acceptance criteria. The fixed preamble and the opening marker
 *             <review-data id="<id>"> go in front of them here; a short.md that holds the marker is taken as it is
 *   spec.md   one line each, in the order the parts go out:
 *               new <file>                a new file of the change (its exact name, from the repo root). One the
 *                                         diff already holds (staged, or tracked and changed) is only noted
 *               range <start> <end> <file>  lines of a tracked or listed file the verdict needs
 *               file <path>               a base or rule file; gate <path> a saved gate output
 *               review <path>             what to review outside the diff (an ignored folder, a file
 *                                         outside the repo); with one, an empty diff is no stop, and every
 *                                         seat is told that it judges a document (DOC_ONLY in seat-files.mjs)
 *             A relative path is from the repo root. Blank lines and # lines are skipped.
 * buildPayload writes, removing the last try's first:
 *   prompt.md  short.md, the diff with the listed new files, each part of spec.md under its own
 *              `=== ` line, and the closing marker
 *   raw.md     the diff and the parts alone (the source-independent seat's input)
 *   unsent.md  the new files left out, one per line as git lists them
 *   seat-<i>.md, si-seat.md  the whole instruction of each internal seat (seat-files.mjs)
 *   asked.md   the answers of the rounds before that asked for a change; none in the first round
 *   seen.md    what the seats are shown, for the report (seat-seen.mjs)
 *   run.md     the id, base, repo and short part's byte length of this prepare (send refuses a folder without
 *              it; split cuts only after the short part)
 * The diff comes from a copy of the real index (its staging, sparse checkout and racy entries as
 * they are, its time kept so racily clean entries stay suspect) with only the listed new files
 * added as intent-to-add. textconv, external drivers, color, submodule contents and dirt, the
 * user's context settings, fsmonitor, the repo's hooks and filter drivers and every transport are
 * off; attributes are followed, and a diff with a NUL byte stops. A git folder that is not this
 * repo's own (another repo's through a .git file or link, commondir, core.worktree, alternates or
 * links in refs and objects) stops. git runs by its absolute path from <d>, never from the repo. A
 * stop is a Stop with the 0.20.4 wording. The secret scan and the size are reported, not stopped
 * on: the author masks prompt.md and runs check. The repo root's README, manifests, CLAUDE.md and
 * AGENTS.md that neither the diff nor spec.md holds are named (missingRuleFiles, todo), never added:
 * what is added goes to the external seats' providers too.
 */
import { closeSync, constants, copyFileSync, existsSync, fstatSync, lstatSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { scan } from "./payload-scan.mjs";
import { Stop as RunStop, isFile, spawnFiles } from "./run-folder.mjs";
import { sessionStart } from "./seat-answers.mjs";
import { citedLines } from "./seat-cited.mjs";
import { ASKED, MIN_AGENTS, SI_WHY, askedText, headOf, isSeatFile, layout, partsOf, promptOf, rawOf, seatText, withDocOnly } from "./seat-files.mjs";
import { SEEN, authorIn, authorParts, authorTodo, treeOf, withoutNotes, writtenBy } from "./seat-seen.mjs";
import { which } from "./seat-spawn.mjs";
import { removeFile } from "./remove-tree.mjs";

export const MAX_BYTES = 524288;
const GIT_TIMEOUT_MS = 120000;
const FILE_CAP = 64 * 1024 * 1024;
const FOLD_PAST = 100;
const NEW_SHOWN = 5;
const WIN = process.platform === "win32";
const OUTPUTS = ["prompt.md", "raw.md", "unsent.md", ASKED, SEEN, "run.md"];

export class Stop extends RunStop {
  constructor(code, message, detail = []) {
    super(code, `ralph-qa: ${message}`, detail);
  }
}

const SAFE_ID = /^[A-Za-z0-9]{4,64}$/;
export function checkId(id) {
  if (!SAFE_ID.test(String(id))) throw new Stop("spec", `id 는 영문자와 숫자 4~64자다: ${String(id).slice(0, 80)}`);
}

// What the author wrote: a UTF-8 BOM dropped, UTF-16 with its BOM read as text.
function authorBytes(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return Buffer.from(buf.slice(2).toString("utf16le"), "utf8");
  if (buf[0] === 0xfe && buf[1] === 0xff) return Buffer.from(Buffer.from(buf.slice(2)).swap16().toString("utf16le"), "utf8");
  return buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf ? buf.slice(3) : buf;
}

const withNewline = (buf) => (buf.length && buf[buf.length - 1] !== 10 ? Buffer.concat([buf, Buffer.from("\n")]) : buf);

function readAuthor(dir, name) {
  try {
    return authorBytes(readFileSync(join(dir, name)));
  } catch (e) {
    throw new Stop(name === "spec.md" ? "spec" : "markers", `${name} 를 읽을 수 없다(${e.code || e.message})`);
  }
}

// Lines of `buf` holding the marker text of `id`, as grep -c counts them.
export function markerCount(buf, id) {
  const needle = Buffer.from(`review-data id="${id}"`);
  let n = 0;
  for (let start = 0; start <= buf.length; ) {
    const end = buf.indexOf(10, start);
    const stop = end === -1 ? buf.length : end;
    if (buf.slice(start, stop).includes(needle)) n += 1;
    if (end === -1) break;
    start = end + 1;
  }
  return n;
}

function readShort(dir, id, adversarial) {
  const given = withNewline(readAuthor(dir, "short.md"));
  const short = markerCount(given, id) ? given : Buffer.concat([Buffer.from(headOf(id, adversarial)), given]);
  const count = markerCount(short, id);
  if (count !== 1 || !short.includes(Buffer.from(`<review-data id="${id}">`))) {
    throw new Stop("markers", `short.md 에 여는 표지 <review-data id="${id}"> 가 한 줄에 한 번만 있어야 한다(지금 표지 ${count}줄). 표지와 원문은 실행기가 붙이므로 short.md 에는 사용자 요청 문장과 수용 기준만 둔다`);
  }
  return short;
}

// A path from the repo root as spec.md gives it: ./ dropped, no absolute path, no .. part.
function repoPath(raw, n) {
  let p = WIN ? raw.replace(/\\/g, "/") : raw;
  while (p.startsWith("./")) p = p.slice(2);
  const bad = !p || p.includes("\0") || p.includes("\r") || isAbsolute(p) || /^[A-Za-z]:/.test(p) || p.split("/").includes("..");
  if (bad) throw new Stop("spec", `spec ${n}: 저장소 루트 기준 경로가 아니다(절대 경로, .., 빈 경로): ${raw.slice(0, 200)}`);
  return p;
}

function specLine(line, n) {
  const m = /^(new|range|file|gate|review) (.+)$/.exec(line);
  if (!m) throw new Stop("spec", `spec ${n}: new, range, file, gate, review 로 시작하는 줄이 아니다: ${line.slice(0, 200)}. 요청 문장과 수용 기준은 spec.md 가 아니라 short.md 에 쓴다`);
  if (m[1] === "new") return { kind: "new", path: repoPath(m[2], n), line: n };
  if (m[1] !== "range") {
    if (m[2].includes("\0")) throw new Stop("spec", `spec ${n}: 경로에 NUL 이 있다`);
    return { kind: m[1], path: m[2], line: n };
  }
  const r = /^(\d{1,9}) (\d{1,9}) (.+)$/.exec(m[2]);
  if (!r) throw new Stop("spec", `spec ${n}: range <시작> <끝> <파일> 꼴이 아니다: ${line.slice(0, 200)}`);
  return { kind: "range", from: Number(r[1]), to: Number(r[2]), path: repoPath(r[3], n), line: n };
}

export function readSpec(buf) {
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(authorBytes(buf));
  } catch {
    throw new Stop("spec", "spec.md 가 UTF-8 이 아니다");
  }
  const out = [];
  text.split("\n").forEach((raw, i) => {
    const line = raw.replace(/\r$/, "");
    if (line.trim() && !line.startsWith("#")) out.push(specLine(line, i + 1));
  });
  return out;
}

const firstLine = (buf) => String(buf || "").split("\n").find((l) => l.trim()) || "";
const withoutKeys = (env, re) => Object.fromEntries(Object.entries(env).filter(([k]) => !re.test(k)));

// A folder under a file: no hook can be there on any system, so core.hooksPath at it leaves the repo's hooks out.
const NO_HOOKS = join(fileURLToPath(import.meta.url), "no-hooks");
// The repo may be an archive that came with its .git: git never runs its fsmonitor or hooks and never reaches the
// network (a partial clone's lazy fetch, a transport's own command such as ext::). The repo's own
// protocol.<name>.allow outranks -c protocol.allow=never, so the environment also gives git an allow list of no
// protocol (GIT_ALLOW_PROTOCOL wins over all config) and turns lazy fetching off where git knows the switch.
const SAFE = ["-c", "core.fsmonitor=false", "-c", `core.hooksPath=${NO_HOOKS}`, "-c", "protocol.allow=never"];
const NO_FETCH = { GIT_ALLOW_PROTOCOL: "ralph-qa-no-protocol", GIT_NO_LAZY_FETCH: "1" };

// git by its absolute path, from `cwd`, on `repo`, with the C locale and no context settings; `extra` are more -c
// settings (the repo's filter drivers left out). `index` runs it on an index copy, which git then writes whole (no
// split index in the repo's .git).
export function gitAt(repo, env = process.env, cwd = homedir(), extra = []) {
  const exe = which("git", { env });
  if (!exe) throw new Stop("git-failed", "git 을 PATH 의 절대 경로에서 찾지 못했다");
  const base = { ...withoutKeys(env, /^(GIT_DIFF_OPTS|LC_ALL|GIT_ALLOW_PROTOCOL|GIT_NO_LAZY_FETCH)$/i), LC_ALL: "C", ...NO_FETCH };
  const onCopy = (index) => ({ ...withoutKeys(base, /^GIT_INDEX_FILE$/i), GIT_INDEX_FILE: index });
  return (args, { index, input, ok = [0] } = {}) => {
    const pre = ["-C", repo, ...SAFE, ...extra, ...(index ? ["-c", "core.splitIndex=false"] : [])];
    const r = spawnFiles(exe, [...pre, ...args], {
      cwd, env: index ? onCopy(index) : base, input, maxBuffer: 1 << 30, timeout: GIT_TIMEOUT_MS, windowsHide: true,
    });
    const what = `git ${args.filter((a) => a.startsWith("-") || /^[a-z-]+$/.test(a)).slice(0, 4).join(" ")}`;
    if (r.error && r.error.code === "ETIMEDOUT") throw new Stop("git-timeout", `${what} 가 ${GIT_TIMEOUT_MS / 1000}초 안에 끝나지 않았다`);
    if (r.error) throw new Stop("git-failed", `${what} 를 띄우지 못했다(${r.error.code})`);
    if (!ok.includes(r.status)) throw new Stop("git-failed", `${what} 가 실패했다(종료 ${r.status}): ${firstLine(r.stderr)}`);
    return r;
  };
}

const zList = (buf) => String(buf).split("\0").filter(Boolean);
// `git config --list -z` entries as [key, value]; a key without a value (a boolean true) has null.
const zEntries = (buf) => zList(buf).map((e) => (e.includes("\n") ? [e.slice(0, e.indexOf("\n")), e.slice(e.indexOf("\n") + 1)] : [e, null]));

// The filter driver keys the repo's own config sets (its config file, its worktree's, what they include).
function repoFilterKeys(git) {
  const keys = new Set();
  for (const scope of ["--local", "--worktree"]) {
    const r = git(["config", scope, "--includes", "--list", "-z", "--name-only"], { ok: scope === "--local" ? [0] : [0, 1, 128, 129] });
    if (r.status !== 0) continue;
    for (const key of zList(r.stdout)) if (/^filter\.[\s\S]+\.(?:clean|smudge|process|required)$/.test(key)) keys.add(key);
  }
  return [...keys];
}

// The user's and the system's values for filter drivers: what git uses with the repo's own config left out.
function userFilterValues(git, env) {
  const values = new Map();
  const scopes = /^(1|true|yes|on)$/i.test(env.GIT_CONFIG_NOSYSTEM || "") ? ["--global"] : ["--system", "--global"];
  for (const scope of scopes) {
    const r = git(["config", scope, "--includes", "--list", "-z"], { ok: [0, 1, 128] });
    if (r.status === 0) for (const [k, v] of zEntries(r.stdout)) if (k.startsWith("filter.")) values.set(k, v);
  }
  return values;
}

// -c settings over each filter key the repo's own config sets: the user's value where the user's config gives one,
// else empty (no command) or false (not required). Only those keys: an empty process would also turn off the user's
// clean and smudge of the same driver. A key -c cannot carry (= or a line break in the name) stops.
function filterOverrides(git, env) {
  const keys = repoFilterKeys(git);
  const bad = keys.find((k) => /[=\r\n]/.test(k));
  if (bad !== undefined) throw new Stop("git-failed", `저장소 설정의 filter 이름을 끌 수 없다(= 나 줄바꿈): ${JSON.stringify(bad).slice(0, 80)}`);
  const user = keys.length ? userFilterValues(git, env) : new Map();
  return keys.flatMap((key) => {
    if (user.has(key)) return ["-c", user.get(key) === null ? key : `${key}=${user.get(key)}`];
    return ["-c", `${key}=${key.endsWith(".required") ? "false" : ""}`];
  });
}

const norm = (p) => (WIN ? p.toLowerCase() : p);
const realOr = (p) => {
  try {
    return realpathSync.native(p);
  } catch {
    return resolve(p);
  }
};
function kindAt(p) {
  let st;
  try {
    st = lstatSync(p);
  } catch {
    return null;
  }
  return st.isDirectory() ? "dir" : st.isFile() ? "file" : "other";
}

// Where a linked worktree's git folder says its worktree's .git file is.
function backPointer(gitDir) {
  try {
    return realOr(resolve(gitDir, readFileSync(join(gitDir, "gitdir"), "utf8").trim()));
  } catch {
    return null;
  }
}

// The git folders of the repo at `top` as git reads them: its own, the common one (refs, objects) and core.worktree.
function gitFolders(git, top) {
  return {
    gitDir: realOr(String(git(["rev-parse", "--absolute-git-dir"]).stdout).trim()),
    common: realOr(resolve(top, String(git(["rev-parse", "--git-common-dir"]).stdout).trim())),
    tree: String(git(["config", "--get", "core.worktree"], { ok: [0, 1] }).stdout).trim(),
  };
}

// git's own layouts: <top>/.git, a linked worktree's folder (its gitdir file names <top>/.git) or a submodule's (its
// core.worktree is <top>).
function ownLayout(realTop, { gitDir, common, tree }) {
  const dotGit = join(realTop, ".git");
  const kind = kindAt(dotGit);
  if (kind === "dir") return norm(gitDir) === norm(dotGit) && norm(common) === norm(gitDir);
  if (kind !== "file") return false;
  if (norm(dirname(gitDir)) === norm(join(common, "worktrees"))) return norm(backPointer(gitDir) || "") === norm(dotGit);
  return norm(common) === norm(gitDir) && Boolean(tree) && norm(realOr(resolve(gitDir, tree))) === norm(realTop);
}

// The first link at or below `root`: git would read another repo's objects or refs through it. A whole walk of a
// git folder with 100,000 loose objects and 10,000 refs (objects and refs, 21 runs, 2026-10-29) took p95 206 ms on
// Linux (Rocky 8, Node 24.13) and 76 ms on the Windows test box (Node 24.19): well under the 1 s that would call for streaming.
function linkUnder(root) {
  const folders = [root];
  while (folders.length) {
    const dir = folders.pop();
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.isSymbolicLink()) return join(dir, e.name);
      if (e.isDirectory()) folders.push(join(dir, e.name));
    }
  }
  return null;
}

// What makes git read another repo's HEAD, refs or objects: a link at HEAD, refs (the shared ones and a worktree's
// own), packed-refs or objects or anywhere below refs and objects, and objects/info/alternates (another object store,
// whose tip a linked ref or a known sha names).
function borrowed(f) {
  const tops = [join(f.gitDir, "HEAD"), join(f.gitDir, "refs"), ...["refs", "packed-refs", "objects"].map((n) => join(f.common, n))].filter((p) => kindAt(p) === "other");
  const below = [join(f.common, "refs"), join(f.common, "objects"), join(f.gitDir, "refs")].map(linkUnder).filter(Boolean);
  const alternates = join(f.common, "objects", "info", "alternates");
  return [...tops, ...below, ...(kindAt(alternates) ? [alternates] : [])];
}

// The repo's git folder must be its own (ownLayout) and read its HEAD, refs and objects from itself (borrowed). A .git
// file or link to another repo, a commondir file, core.worktree set to another folder, a link in refs or objects or
// an alternates file would make the diff carry another repo's files: it stops.
function ownGitDir(git, top) {
  const realTop = realOr(top);
  const f = gitFolders(git, top);
  const found = borrowed(f);
  if (!ownLayout(realTop, f) || found.length) {
    throw new Stop("not-a-repo", `git 폴더가 이 저장소의 것이 아니다(.git 파일이나 링크, core.worktree, refs 나 objects 의 링크, alternates 가 다른 곳을 가리킴): ${f.gitDir}`, found);
  }
}

// The repo's top and a git on it. git from the top must find the repo git found from --repo: core.worktree pointing
// elsewhere would have it find another repo there (or none).
export function topLevel(repo, env, cwd) {
  const first = gitAt(repo, env, cwd);
  const r = first(["rev-parse", "--show-toplevel", "--absolute-git-dir"], { ok: [0, 128] });
  if (r.status !== 0) throw new Stop("not-a-repo", `git 저장소가 아니다: ${repo}`, [firstLine(r.stderr)]);
  const [topLine, dirLine] = String(r.stdout).trim().split("\n");
  const top = resolve(topLine);
  const git = gitAt(top, env, cwd);
  const again = git(["rev-parse", "--absolute-git-dir"], { ok: [0, 128] });
  if (again.status !== 0 || norm(realOr(String(again.stdout).trim())) !== norm(realOr(dirLine || ""))) {
    throw new Stop("not-a-repo", `git 이 저장소의 맨 위(${top})에서 같은 저장소를 찾지 못한다(core.worktree 가 다른 곳을 가리킴)`);
  }
  ownGitDir(git, top);
  return { top, git: gitAt(top, env, cwd, filterOverrides(git, env)) };
}

export function untracked({ repo, env = process.env, folder = null, cwd = homedir() }) {
  const { git } = topLevel(repo, env, cwd);
  const args = ["--literal-pathspecs", "ls-files", "-z", "--others", "--exclude-standard"];
  if (folder) return { files: zList(git([...args, "--", `${folder.replace(/\/+$/, "")}/`]).stdout), folded: false };
  const files = zList(git(args).stdout);
  if (files.length <= FOLD_PAST) return { files, count: files.length, folded: false };
  return { files: zList(git([...args, "--directory"]).stdout), count: files.length, folded: true };
}

// The tree to diff against: `auto` is HEAD, or the empty tree in a repo without a commit.
function baseTree(git, base) {
  const value = String(base);
  if (value === "auto") {
    if (git(["rev-parse", "-q", "--verify", "HEAD^{commit}"], { ok: [0, 1] }).status === 0) return baseTree(git, "HEAD");
    return String(git(["hash-object", "-t", "tree", "--stdin"], { input: "" }).stdout).trim();
  }
  if (!/^[^\s-][^\s]{0,255}$/.test(value)) throw new Stop("base-invalid", `기준이 아니다: ${value.slice(0, 80)}`);
  const r = git(["rev-parse", "-q", "--verify", `${value}^{tree}`], { ok: [0, 1, 128] });
  if (r.status !== 0) throw new Stop("base-invalid", `기준을 찾지 못했다: ${value}`, [firstLine(r.stderr)]);
  return String(r.stdout).trim();
}

// The real index copied with its times, so entries as new as it stay suspect to git.
function copyIndex(git, top, idx) {
  const out = String(git(["rev-parse", "--git-path", "index"]).stdout).trim();
  const real = isAbsolute(out) ? out : join(top, out);
  removeFile(idx);
  if (existsSync(real)) {
    copyFileSync(real, idx);
    const st = statSync(real);
    utimesSync(idx, st.atime, st.mtime);
    return;
  }
  if (git(["rev-parse", "-q", "--verify", "HEAD"], { ok: [0, 1] }).status === 0) throw new Stop("index-missing", `커밋이 있는데 인덱스 파일이 없다: ${real}`);
}

const isDir = (p) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

// C-style quoting as git lists a name with ", \ or a control character.
function unquoted(p) {
  if (!/^".*"$/.test(p)) return null;
  try {
    return JSON.parse(p.replace(/\\([0-7]{3})/g, (_, o) => `\\u00${Number.parseInt(o, 8).toString(16).padStart(2, "0")}`).replace(/\\a/g, "\\u0007").replace(/\\v/g, "\\u000b"));
  } catch {
    return null;
  }
}

const UNDER_LIMIT = 5;
function folderReason(p, all) {
  const prefix = p === "." ? "" : `${p.replace(/\/+$/, "")}/`;
  const under = all.filter((f) => f.startsWith(prefix));
  const shown = under.slice(0, UNDER_LIMIT).join(", ") + (under.length > UNDER_LIMIT ? " 등" : "");
  return `폴더 줄이다. 그 아래 새 파일을 한 줄에 하나씩 적는다(${shown || "새 파일 없음"})`;
}

// The reasons a `new` line is no new file that need no git: a quoted name, a nested repo.
function quotedOrNested(p, all) {
  const set = new Set(all);
  const plain = unquoted(p);
  if (plain !== null && set.has(plain)) return `따옴표를 풀지 않은 줄이다. new ${plain} 로 적는다`;
  if (set.has(`${p}/`)) return "하위 저장소다. 그 안의 파일은 실리지 않는다";
  if (all.some((f) => f.endsWith("/") && p.startsWith(f))) return "하위 저장소 안이다. 필요하면 file 줄로 붙인다";
  return null;
}

// Why a `new` line names no new file of the repo, in the words the author fixes it by.
function whyNotNew(p, { git, idx, top, all }) {
  const early = quotedOrNested(p, all);
  if (early) return early;
  if (p === "." || p.endsWith("/") || isDir(join(top, p))) return folderReason(p, all);
  const has = (args) => zList(git(["--literal-pathspecs", "ls-files", "-z", ...args, "--", p], { index: idx }).stdout).includes(p);
  if (has(["--others", "--ignored", "--exclude-standard"])) return "무시되는 파일이다. 검토 대상이면 review 줄로 적는다";
  if (has([])) return "추적하는 파일이고 기준과 같아 diff 에 없다. 판정에 필요하면 range 나 file 줄로 적는다";
  return existsSync(join(top, p)) ? "추적하지 않는 새 파일이 아니다" : "없다";
}

// Which of these paths the diff holds without any help: a new file that is staged (ultra-chain has new files staged before
// this skill runs), a tracked file that was changed. A `new` line for one asks for what is already so.
function inDiff(ctx, tree, paths) {
  const got = [];
  for (let i = 0; i < paths.length; i += 100) {
    got.push(...zList(ctx.git(["--literal-pathspecs", "diff", "--name-only", "--no-renames", "-z", "--no-ext-diff", "--ignore-submodules=dirty", tree, "--", ...paths.slice(i, i + 100)], { index: ctx.idx }).stdout));
  }
  return new Set(got);
}

// The listed new files, each one exactly a new file of the repo or a file the diff already holds (`there`); any other line
// stops with `list`.
function listedNew(ctx, spec, tree) {
  const named = [...new Set(spec.filter((u) => u.kind === "new").map((u) => u.path))];
  const all = zList(ctx.git(["ls-files", "-z", "--others", "--exclude-standard"], { index: ctx.idx }).stdout);
  const set = new Set(all);
  const others = named.filter((p) => !set.has(p));
  const held = inDiff(ctx, tree, others);
  const bad = others.filter((p) => !held.has(p)).map((p) => `${p}: ${whyNotNew(p, { ...ctx, all })}`);
  if (bad.length) throw new Stop("list", "목록의 줄이 새 파일 하나가 아니다", bad);
  return { wanted: named.filter((p) => set.has(p)), all, there: others };
}

function addIntent(ctx, { wanted, all }) {
  for (let i = 0; i < wanted.length; i += 100) {
    ctx.git(["--literal-pathspecs", "add", "-N", "--", ...wanted.slice(i, i + 100)], { index: ctx.idx });
  }
  const left = zList(ctx.git(["ls-files", "-z", "--others", "--exclude-standard"], { index: ctx.idx }).stdout);
  const [want, still] = [new Set(wanted), new Set(left)];
  const extra = all.filter((f) => !want.has(f) && !still.has(f));
  if (left.length !== all.length - wanted.length || extra.length) {
    throw new Stop("list", "목록에 없는 새 파일이 올라간다", extra.slice(0, 20));
  }
}

function diffOf(ctx, tree) {
  // --ignore-submodules=dirty: a submodule's dirt would take a git status inside it, with its own hooks and filters
  const diff = ctx.git(["-c", "core.quotePath=false", "diff", "--no-ext-diff", "--no-textconv", "--no-color", "--submodule=short", "--ignore-submodules=dirty",
    "-U3", "--inter-hunk-context=0", tree, "--"], { index: ctx.idx }).stdout;
  const nul = diff.indexOf(0);
  if (nul === -1) return diff;
  const head = diff.lastIndexOf(Buffer.from("diff --git "), nul);
  const name = head === -1 ? "" : firstLine(diff.slice(head, diff.indexOf(10, head)));
  throw new Stop("binary-diff", "diff 에 바이너리 바이트가 있다(attributes 의 diff 속성이 바이너리 파일을 글로 펼침)", [name]);
}

// A regular file's bytes, opened without following a link and without blocking on a FIFO; null when it is not one.
function readRegular(full) {
  const fd = openSync(full, constants.O_RDONLY | (constants.O_NONBLOCK || 0) | (constants.O_NOFOLLOW || 0));
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return null;
    if (st.size > FILE_CAP) throw new Stop("file", `파일이 64 MiB 를 넘는다: ${full}`);
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

// Whether `rel` (from the repo root) passes through a link: each folder and the file itself.
function throughLink(top, rel) {
  const parts = rel.split("/");
  for (let i = 1; i <= parts.length; i += 1) {
    try {
      if (lstatSync(join(top, ...parts.slice(0, i))).isSymbolicLink()) return true;
    } catch {
      return false;
    }
  }
  const norm = (p) => (WIN ? p.toLowerCase() : p);
  try {
    return norm(realpathSync.native(join(top, rel))) !== norm(join(realpathSync.native(top), ...parts));
  } catch {
    return false;
  }
}

function lineStarts(buf) {
  const starts = [0];
  for (let i = buf.indexOf(10); i !== -1; i = buf.indexOf(10, i + 1)) starts.push(i + 1);
  const count = starts[starts.length - 1] === buf.length ? starts.length - 1 : starts.length;
  return { starts, count };
}

// The bytes of a part's file; `fail(why)` makes the stop for one that cannot be read (why) or is
// not a regular file (null).
function readPart(full, fail) {
  let buf;
  try {
    buf = readRegular(full);
  } catch (e) {
    if (e instanceof Stop) throw e;
    throw fail(e.code || e.message);
  }
  if (buf === null) throw fail(null);
  return buf;
}

function rangeUnit(ctx, u) {
  const tracked = zList(ctx.git(["--literal-pathspecs", "ls-files", "-z", "--", u.path], { index: ctx.idx }).stdout).includes(u.path);
  if (!tracked) throw new Stop("range-source", `관련 범위의 파일이 추적 파일도 목록의 새 파일도 아니다: ${u.path}`);
  const link = (why) => new Stop("range-link", `관련 범위의 파일이 링크이거나 링크 폴더 아래에 있다(저장소 밖을 읽을 수 있다): ${u.path}`, why ? [why] : []);
  if (throughLink(ctx.top, u.path)) throw link(null);
  const buf = readPart(join(ctx.top, u.path), link);
  const { starts, count } = lineStarts(buf);
  if (u.from < 1 || u.to < u.from || u.from > count) throw new Stop("range-outside", `관련 범위가 파일 밖이다: ${u.path}:${u.from}-${u.to}`);
  const last = Math.min(u.to, count);
  const body = buf.slice(starts[u.from - 1], last < count ? starts[last] : buf.length);
  return Buffer.concat([Buffer.from(`=== ${u.path}:${u.from}-${u.to}\n`), withNewline(body)]);
}

// The path of `full` from the repo root, or null outside the repo. A folder above `full` that is the
// repo by another spelling (a link above the repo, as /var and /private/var on macOS) counts too.
function repoRel(top, full) {
  const from = (base) => {
    const rel = relative(base, full).split(sep).join("/");
    return rel !== "" && rel !== ".." && !rel.startsWith("../") && !isAbsolute(rel) ? rel : null;
  };
  const direct = from(top);
  if (direct !== null) return direct;
  const norm = (p) => (WIN ? p.toLowerCase() : p);
  let real;
  try {
    real = norm(realpathSync.native(top));
  } catch {
    return null;
  }
  for (let base = dirname(full); base !== dirname(base); base = dirname(base)) {
    try {
      if (norm(realpathSync.native(base)) === real) return from(base);
    } catch {
      // a folder that is not there: look higher
    }
  }
  return null;
}

// A file, gate or review part under its `=== <kind> <name>` line: the path from the repo root
// when it is inside the repo, else its file name alone. The author's word in a gate record stays out, and the line says so.
function fileUnit(ctx, u) {
  const full = resolve(ctx.top, u.path);
  const rel = repoRel(ctx.top, full);
  const inside = rel !== null;
  if (inside && throughLink(ctx.top, rel)) throw new Stop("file", `${u.kind} 의 파일이 링크이거나 링크 폴더 아래에 있다: ${u.path}`);
  const buf = readPart(full, (why) => new Stop("file", why ? `${u.kind} 의 파일을 읽을 수 없다(${why}): ${u.path}` : `${u.kind} 의 파일이 일반 파일이 아니다: ${u.path}`));
  if (buf.includes(0)) throw new Stop("file", `${u.kind} 의 파일이 바이너리다: ${u.path}`);
  const { body, notes } = withoutNotes(buf);
  return Buffer.concat([Buffer.from(`=== ${u.kind} ${inside ? rel : basename(full)}${notes ? `(저자가 적은 reported 줄 ${notes}개는 싣지 않음)` : ""}\n`), withNewline(body)]);
}

const unitOf = (ctx, u) => (u.kind === "range" ? rangeUnit(ctx, u) : fileUnit(ctx, u));

function writeOutputs(dir, { prompt, raw, unsent, seen, run }) {
  writeFileSync(join(dir, "raw.md"), raw, { mode: 0o600 });
  writeFileSync(join(dir, "unsent.md"), unsent, { mode: 0o600 });
  writeFileSync(join(dir, SEEN), JSON.stringify(seen), { mode: 0o600 });
  const tmp = join(dir, `.prompt-${process.pid}.md`);
  writeFileSync(tmp, prompt, { mode: 0o600 });
  renameSync(tmp, join(dir, "prompt.md"));
  writeFileSync(join(dir, "run.md"), run, { mode: 0o600 });
}

// What an empty diff may mean, for the author to tell which: seat-run.mjs adds the lines and the command to go on with.
function noDiff(unsent) {
  const files = String(unsent).split("\n").filter((f) => f && !/^"?\.om[cx]\//.test(f));
  const shown = files.slice(0, NEW_SHOWN).map((f) => `new ${f}`).join(", ");
  return new Stop("no-diff", "보낼 diff 가 없다", ["구현 전의 계획이나 문서를 검토하면 그 파일을 spec.md 에 `review <경로>` 줄로 적는다. 저자가 쓴 계획이어도 된다",
    "이미 커밋한 작업이면 --base 를 작업 전 커밋으로 준다",
    ...(files.length ? [`새 파일이 변경이면 spec.md 에 한 줄에 하나씩 적는다: ${shown}${files.length > NEW_SHOWN ? ` 외 ${files.length - NEW_SHOWN}개` : ""}`] : [])]);
}

// The parts of the payload, from the repo and spec.md: the diff, then each part in spec order.
function assemble(ctx, spec, tree) {
  const listed = listedNew(ctx, spec, tree);
  if (listed.wanted.length) addIntent(ctx, listed);
  const unsent = ctx.git(["-c", "core.quotePath=false", "ls-files", "--others", "--exclude-standard"], { index: ctx.idx }).stdout;
  const diff = diffOf(ctx, tree);
  if (!diff.length && !spec.some((u) => u.kind === "review")) throw noDiff(unsent);
  const raw = Buffer.concat([diff, ...spec.filter((u) => u.kind !== "new").map((u) => unitOf(ctx, u))]);
  return { raw, unsent, there: listed.there, docOnly: !diff.length }; // an empty diff got here by a review line alone
}

// ---- the rule files the author left out: a run whose spec.md held package.json alone was approved by three seats, and
// nobody had opened the README with the repo's four rules.
const RULE_NAMES = new Set(["claude.md", "agents.md", "skill.md", "package.json", "pyproject.toml", "setup.py", "cargo.toml", "go.mod", "pom.xml",
  "build.gradle", "build.gradle.kts", "gemfile", "composer.json"]);
const README = /^readme(?:[._-][a-z0-9_-]+)?\.(?:md|mdx|markdown|txt|rst|adoc|asciidoc|org)$|^readme$/;
const LARGE_FILE = 64 * 1024;

// Of several READMEs (translations) the one to read first: README.md, README, another plain one, then by name.
function mainReadme(names) {
  const rank = (n) => ["readme.md", "readme"].indexOf(n) + 1 || (/^readme\.[a-z]+$/.test(n) ? 3 : 4);
  const low = (n) => n.toLowerCase();
  return names.filter((n) => README.test(low(n))).sort((x, y) => rank(low(x)) - rank(low(y)) || (x < y ? -1 : 1)).slice(0, 1);
}

// A root name as { file, bytes }: a link by the file in the repo it leads to (a `file` line stops at a link), null for
// a folder, a dead link or one that leads out of the repo. Nothing is read, only its size.
function ruleFile(top, name) {
  try {
    const linked = lstatSync(join(top, name)).isSymbolicLink();
    const file = linked ? repoRel(top, realpathSync.native(join(top, name))) : name;
    const st = file === null || file.startsWith(".git/") ? null : statSync(join(top, file));
    return st?.isFile() ? { file, bytes: st.size } : null;
  } catch {
    return null;
  }
}

function rootRuleFiles(top) {
  const names = readdirSync(top);
  const found = [...mainReadme(names), ...names.filter((n) => RULE_NAMES.has(n.toLowerCase())).sort()].map((n) => ruleFile(top, n)).filter(Boolean);
  return found.filter((f, i) => found.findIndex((x) => x.file === f.file) === i);
}

const diffNames = (ctx, tree) => zList(ctx.git(["diff", "--name-only", "-z", "--no-ext-diff", "--no-textconv", "--ignore-submodules=dirty", tree, "--"], { index: ctx.idx }).stdout);

function missingRuleFiles(ctx, spec, inDiff, found) {
  if (!found.length) return [];
  const listed = spec.map((u) => repoRel(ctx.top, resolve(ctx.top, u.path))).filter(Boolean);
  // 128: a linked name that leads into a submodule. Naming files never stops prepare.
  const ignored = zList(ctx.git(["check-ignore", "-z", "--stdin"], { index: ctx.idx, input: `${found.map((f) => f.file).join("\0")}\0`, ok: [0, 1, 128] }).stdout);
  const there = new Set([...inDiff, ...listed, ...ignored].map((p) => p.toLowerCase()));
  return found.filter((f) => !there.has(f.file.toLowerCase()));
}

function ruleFilesTodo(files) {
  const shown = files.map((f) => (f.bytes > LARGE_FILE ? `${f.file}(${f.bytes} 바이트, 큰 파일)` : f.file)).join(", ");
  return `저장소의 기준 파일이 검토 입력에 없다: ${shown}. 먼저 직접 읽는다(내부 좌석의 지시 파일에는 그 경로가 들어 있다). raw.md 에도 실으려면 spec.md 에 \`file <이름>\` 줄을 더하고(큰 파일은 필요한 줄만 \`range <시작> <끝> <이름>\`) prepare 를 다시 한다. 외부 좌석이 있으면 실은 내용이 그 프로바이더로도 나간다`;
}

// ---- the internal seats' instructions (seat-files.mjs)

// Paths of the author's own files for the seats that judge with the author's criteria: files, never a sentence.
function authorPaths(top, list) {
  return list.map((p) => {
    const full = resolve(top, p);
    if (!isFile(full)) throw new Stop("file", `--author-file 은 있는 파일의 경로다: ${String(p).slice(0, 120)}`);
    return full;
  });
}

// The work tree the seats are to judge, for the report; null when it cannot be read, which stops nothing.
function treeNow(ctx, spec) {
  try {
    return treeOf({ ...ctx, index: ctx.idx }, baseTree(ctx.git, "auto"), spec.filter((u) => u.kind === "review").map((u) => u.path));
  } catch {
    return null;
  }
}

// spec.md's parts that are the author's text. The first prepare of a folder that finds any sends the author back once: a
// todo beside a finished payload was passed over. The next one lets them through, and the report tells of them.
const RETURNED = "author-text.md";
function authorOf(ctx, spec, names, { dir, short, id, env, lens }) {
  const request = (partsOf(short, id).request || "").toLowerCase();
  const parts = authorParts(spec, names, writtenBy({ top: ctx.top, request, start: sessionStart(env), relOf: repoRel }));
  const loose = parts.filter((p) => !names.includes(p) && !request.includes(basename(p).toLowerCase()));
  if (!loose.length || existsSync(join(dir, RETURNED))) return parts;
  writeFileSync(join(dir, RETURNED), `${loose.join("\n")}\n`, { mode: 0o600 });
  throw new Stop("author-text", `spec.md 의 줄이 이번 실행에서 저자가 쓴 글을 싣는다: ${loose.join(", ")}. 출처-독립 좌석이 raw.md 로 읽게 된다. 그 줄을 빼고, 다른 좌석에 보일 것이면 경로를 --author-file 로 준 뒤 prepare 를 다시 한다. 사용자가 준 문서거나 요청이 만들라고 한 문서${lens === "plan" ? "거나 이번에 검토할 계획 자체" : ""}면 그대로 두고 다시 부른다. 그때는 싣고, report 가 프레이밍 축을 ⬜ 로 적는다`, loose);
}

// A seat of the last iteration that this layout has no place for would be a lost seat.
function seatsFor(o) {
  const seats = layout(o.agents ?? MIN_AGENTS, o.lens || "both");
  const gone = (o.prior?.seats || []).filter((s) => !seats.some((x) => x.seat === s));
  if (gone.length) throw new Stop("seat-verdict", `앞 반복의 좌석이 이번 구성에 없다: ${gone.join(", ")}. --agents 와 --lens 를 앞 반복과 같게 준다`);
  return seats;
}

// What the rounds before leave in <d>: the diff each seat saw last, and ASKED. A marker of this run in an answer would
// close its block early.
function writePrior({ answers, asked }, { dir, id, top }) {
  for (const answer of answers.values()) answer.cited = answer.verdict === "APPROVE" ? null : citedLines(answer.text, top, repoRel);
  for (const { seat, text, cited } of [...answers.values(), ...asked]) {
    if (markerCount(Buffer.from(`${text}\n${cited || ""}`), id)) throw new Stop("markers", `${seat} 의 앞 반복 답에 이번 id 의 표지가 있다. 새 id 로 prepare 를 다시 한다`);
  }
  if (asked.length) writeFileSync(join(dir, ASKED), askedText(asked, id), { mode: 0o600 });
  for (const { iter, raw } of answers.values()) if (raw) writeFileSync(join(dir, rawOf(iter)), readFileSync(raw), { mode: 0o600 });
}

function writeSeats(o, { dir, id, top, short, rules, gated, docOnly }) {
  const seats = seatsFor(o);
  const { body, request } = partsOf(short, id);
  if (!request) return { seats: [], siSeat: null, siSeatWhy: SI_WHY };
  if (o.prior) writePrior(o.prior, { dir, id, top });
  const x = { dir, id, top, rules, body, request, adversarial: o.adversarial, authorFiles: authorPaths(top, o.authorFiles || []), prior: o.prior, docOnly,
    gateLine: gated ? null : o.noGates ? `게이트: 선언 없음(${o.noGates})` : "게이트: 이 입력에 게이트 출력이 없고, 없는 까닭도 받지 않았다" };
  for (const s of seats) writeFileSync(join(dir, s.file), seatText(s, x), { mode: 0o600 });
  return { seats: seats.map((s) => ({ seat: s.seat, prompt: promptOf(join(dir, s.file), WIN) })), siSeat: join(dir, "si-seat.md") };
}

// The seats of the last iteration whose answer was not kept: their files would open the next round with no word of it.
function answersTodo(prior) {
  const none = (prior?.seats || []).filter((s) => !prior.answers.has(s) && !prior.lost.has(s));
  return none.length ? `앞 반복의 답 원문이 없는 좌석: ${none.join(", ")}. verdicts --dir '<v>' --iter ${prior.iter} --answer '<좌석>=<에이전트 id>'(그 반복의 <d> 가 남아 있으면 --from '<d>') 로 더하고 prepare 를 다시 한다` : null;
}

// `o` also holds what the seats' files need: agents, lens, adversarial, authorFiles, noGates, prior (seat-verdicts.mjs).
export function buildPayload(o) {
  const { dir, repo, base, id, env = process.env } = o;
  checkId(id);
  for (const f of [...OUTPUTS, ...readdirSync(dir).filter((n) => isSeatFile(n) || /^raw-\d+\.md$/.test(n))]) removeFile(join(dir, f));
  const given = readShort(dir, id, o.adversarial);
  const spec = readSpec(readAuthor(dir, "spec.md"));
  const { top, git } = topLevel(repo, env, dir);
  const tree = baseTree(git, base);
  const ctx = { git, top, idx: join(dir, "idx.md") };
  try {
    copyIndex(git, top, ctx.idx);
    const { raw, unsent, there, docOnly } = assemble(ctx, spec, tree);
    const short = docOnly ? withDocOnly(given, id) : given;
    const found = rootRuleFiles(top);
    const names = diffNames(ctx, tree);
    const rules = missingRuleFiles(ctx, spec, names, found);
    const author = authorIn(authorOf(ctx, spec, names, { dir, short, id, env, lens: o.lens }), names, raw);
    const prompt = Buffer.concat([short, raw, Buffer.from(`</review-data id="${id}">\n`)]);
    const markers = markerCount(prompt, id);
    if (markers !== 2) throw new Stop("markers", `표지가 두 줄이 아니다(${markers}줄). id 를 바꿔 short.md 를 다시 쓴다`);
    const seats = writeSeats(o, { dir, id, top, short, rules: found, gated: spec.some((u) => u.kind === "gate"), docOnly });
    writeOutputs(dir, { prompt, raw, unsent, seen: { author, tree: treeNow(ctx, spec) }, run: `id ${id}\nbase ${base}\ntree ${tree}\nrepo ${top}\nshort ${short.length}\nshortsha ${sha256(short)}\nsession ${sessionOf(env)}\n${o.noGates ? `nogates ${o.noGates}\n` : ""}` });
    const todo = [rules.length ? ruleFilesTodo(rules) : null, author.length ? authorTodo(author) : null, answersTodo(o.prior)].filter(Boolean).join("\n");
    return { bytes: prompt.length, markers, scan: scan(prompt.toString("utf8")), unsent: String(unsent).split("\n").filter(Boolean).length,
      ...seats, ...(there.length ? { note: `이미 추적해 diff 에 실린 파일이라 new 줄이 없어도 된다: ${there.join(", ")}` } : {}), missingRuleFiles: rules.map((f) => f.file), ...(todo ? { todo } : {}) };
  } finally {
    removeFile(ctx.idx);
    removeFile(`${ctx.idx}.lock`);
  }
}
// The session a command runs in, as run.md holds it: verdicts tells this session's payload folders from the others' by it.
export const sessionOf = (env) => `${env.CLAUDE_CODE_SESSION_ID || "-"} ${env.CODEX_THREAD_ID || "-"}`;

// What run.md says of the last prepare in `dir`: its id, base, tree, repo and session. A folder without one was never prepared
// (or its prepare stopped): nothing in it goes out.
export function readRun(dir) {
  let text;
  try {
    text = readFileSync(join(dir, "run.md"), "utf8");
  } catch {
    throw new Stop("not-prepared", `prepare 가 끝난 폴더가 아니다(run.md 없음): ${dir}`);
  }
  const run = Object.fromEntries(text.split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf(" ")), l.slice(l.indexOf(" ") + 1)]));
  checkId(run.id);
  return run;
}

// The payload as it would go out now (after the author masked it): its size, the lines with the marker of the id,
// the secret scan, and whether it is past 512 KiB.
export function checkPayload({ dir, id = readRun(dir).id }) {
  let buf;
  try {
    buf = readFileSync(join(dir, "prompt.md"));
  } catch {
    throw new Stop("not-prepared", `prompt.md 가 없다. prepare 를 먼저 한다: ${dir}`);
  }
  return { bytes: buf.length, markers: markerCount(buf, id), scan: scan(buf.toString("utf8")), tooLarge: buf.length > MAX_BYTES };
}

// Where each line of `buf` starts, and the end.
function lineStartsOf(buf) {
  const starts = [0];
  for (let i = buf.indexOf(10); i !== -1 && i + 1 < buf.length; i = buf.indexOf(10, i + 1)) starts.push(i + 1);
  return starts;
}

// Groups of the parts, in order, as even in size as they can be, `n` groups each holding one part at least.
function balanced(units, n) {
  const total = units.reduce((a, u) => a + u.length, 0);
  const groups = [[]];
  let acc = 0;
  units.forEach((u, i) => {
    const left = units.length - i;
    const toOpen = n - groups.length;
    if (groups[groups.length - 1].length && (left <= toOpen || acc >= (total * groups.length) / n)) groups.push([]);
    groups[groups.length - 1].push(u);
    acc += u.length;
  });
  return groups;
}

// SHA-256 (FIPS 180-4) in plain JavaScript: the runner loads no crypto module (a Node built without it still runs the
// send). Only the short part goes through it, a few KiB.
const K256 = Array.from({ length: 64 }, (_, i) => {
  const primes = [];
  for (let n = 2; primes.length < 64; n += 1) if (primes.every((q) => n % q)) primes.push(n);
  return (Math.cbrt(primes[i]) % 1) * 2 ** 32 >>> 0;
});
const rotr = (x, n) => (x >>> n) | (x << (32 - n));
function sha256Block(h, w) {
  for (let t = 16; t < 64; t += 1) {
    const s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
    const s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
    w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
  }
  let [a, b, c, d, e, f, g, k] = h;
  for (let t = 0; t < 64; t += 1) {
    const t1 = (k + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K256[t] + w[t]) >>> 0;
    const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
    [k, g, f, e, d, c, b, a] = [g, f, e, (d + t1) >>> 0, c, b, a, (t1 + t2) >>> 0];
  }
  return h.map((x, i) => (x + [a, b, c, d, e, f, g, k][i]) >>> 0);
}
export function sha256(data) {
  const msg = Buffer.from(data);
  const padded = Buffer.alloc(Math.ceil((msg.length + 9) / 64) * 64);
  msg.copy(padded);
  padded[msg.length] = 0x80;
  padded.writeUInt32BE(Math.floor((msg.length * 8) / 2 ** 32), padded.length - 8);
  padded.writeUInt32BE((msg.length * 8) >>> 0, padded.length - 4);
  let h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  for (let off = 0; off < padded.length; off += 64) {
    const w = new Array(64).fill(0);
    for (let t = 0; t < 16; t += 1) w[t] = padded.readUInt32BE(off + t * 4);
    h = sha256Block(h, w);
  }
  return h.map((x) => x.toString(16).padStart(8, "0")).join("");
}

// The short part as prepare wrote it: its length is a line start and, when run.md holds its sha256, the same bytes (a
// change of the same length inside it, a masked word, moved no line start). A run.md of an older prepare has no hash.
function shortIntact(buf, at, short, shortSha) {
  if (!Number.isInteger(short) || !at.includes(short)) return false;
  return !shortSha || sha256(buf.subarray(0, short)) === shortSha;
}

// The payload cut into `n` parts where a part starts (a file's diff, a `=== ` line), between the short part (its
// first `short` bytes, as prepare wrote it: a `=== ` line of the author's is no cut) and the closing marker. Each part
// holds the short part, a `부분 <k>/<n>` line and the closing marker; the parts in order hold every part of the payload
// once. A line inside a file that starts like a part may become a cut: the parts are still whole together.
export function splitPayload(buf, n, id, short, shortSha = null) {
  if (!Number.isInteger(n) || n < 2) throw new Stop("split", `나눌 수는 2 이상의 정수다: ${n}`);
  const at = lineStartsOf(buf);
  if (!shortIntact(buf, at, short, shortSha)) throw new Stop("split", "prompt.md 의 짧은 부분이 prepare 때와 다르다. 가림은 짧은 부분 밖에서 하거나 prepare 를 다시 한다");
  const lineAt = (k) => buf.slice(at[k], k + 1 < at.length ? at[k + 1] : buf.length).toString("utf8").replace(/\r?\n$/, "");
  const lines = at.map((_, k) => lineAt(k));
  const open = lines.findIndex((l) => l.includes(`<review-data id="${id}">`));
  const close = lines.lastIndexOf(`</review-data id="${id}">`);
  if (open === -1 || close <= open) throw new Stop("split", "여는 표지와 닫는 표지를 찾지 못했다");
  const unitLine = (l, k) => k > open && k < close && at[k] >= short && (l.startsWith("diff --git ") || l.startsWith("=== "));
  const starts = lines.map((l, k) => (unitLine(l, k) ? k : -1)).filter((k) => k !== -1);
  if (starts.length < n) throw new Stop("split", `나눌 수 있는 단위가 ${starts.length}개라 ${n} 부분으로 나눌 수 없다`);
  const units = starts.map((k, j) => buf.slice(at[k], at[j + 1 < starts.length ? starts[j + 1] : close]));
  const prefix = buf.slice(0, at[starts[0]]);
  const closing = buf.slice(at[close]);
  return balanced(units, n).map((g, k) => Buffer.concat([prefix, Buffer.from(`부분 ${k + 1}/${n}\n`), ...g, closing]));
}
