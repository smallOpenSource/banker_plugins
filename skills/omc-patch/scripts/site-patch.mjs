/**
 * 자리 패치 엔진. OMC 판 폴더의 정해진 파일에서 정해진 글 한 자리를 바꿔 기능 하나를 끈다.
 * hud-payload.mjs 와 ctx-guard.mjs 가 이 모듈에 무엇을 바꿀지(spec)만 넘긴다.
 *
 * 규칙(drm-progress.mjs 와 같음)
 *   - 바꿀 자리가 파일마다 정확히 하나일 때만 고친다. 0개나 2개 이상이면 고치지 않고 알린다.
 *   - 원본은 같은 자리에 spec.backupSuffix(.omcbak 등) 로 남긴다.
 *   - 고친 코드가 node --check 를 통과하지 못하면 이번에 고친 파일을 모두 원본으로 되돌린다.
 *   - 여러 번 실행해도 결과가 같다. 이미 바뀐 자리는 건너뛴다.
 *   - 링크로 플러그인 폴더 밖을 가리키거나 일반 파일이 아닌 대상에는 쓰지 않는다. 백업 자리가 링크여도 쓰지 않는다.
 *   - 판정은 출력의 "결과:" 줄과 "완료. 실패 N건." 줄로 한다.
 *   - 처음 보는 판(spec.knownVersions 밖)은 --accept-version <그 판> 을 줄 때만 고친다. --check 가 바꿀 자리 줄을 보인다.
 *   - 고칠 파일이 없으면 고치지 않는다. 다만 spec 의 그 파일에 caller(그 파일을 부르는 파일)가 적혀 있고, caller 가 그 판에
 *     있으면서 그 파일을 부르지 않으면 OMC 가 없앤 것이라 "해당 없음" 으로 넘기고 나머지를 고친다.
 * 되돌리기는 백업을 덮지 않고 바꾼 글을 원래 글로 되바꾼다. 같은 파일을 다른 패치(훅 패치의 import 시간 제한)가 함께 고쳐도
 * 그 패치는 남는다.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync,
  renameSync, statSync, unlinkSync, writeSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

const PLUGIN_KEY = "oh-my-claudecode@omc";
const OMC_NAMES = [[".claude-plugin/plugin.json", "oh-my-claudecode"], ["package.json", "oh-my-claude-sisyphus"]];
export const claudeDir = () => join(homedir(), ".claude");
const cacheDir = () => join(claudeDir(), "plugins", "cache", "omc", "oh-my-claudecode");
const installedFile = () => join(claudeDir(), "plugins", "installed_plugins.json");
const recordFile = (spec) => join(claudeDir(), "omc-local-patches", `${spec.id}.json`);

export const log = (s = "") => console.log(s);
export const bad = (s) => console.log(`  [!] ${s}`);
export const ok = (s) => console.log(`  ok  ${s}`);
export const count = (src, s) => src.split(s).length - 1;
const isCode = (rel) => /\.[cm]?js$/.test(rel);

// ── 글 바꾸기 ─────────────────────────────────────────────────────────────
/** 지금 글의 상태: { state: original | patched | unknown, sites, marks } (바꿀 자리 수, 바꾼 자리 수). */
export function stateOf(src, f) {
  const sites = count(src, f.find);
  const marks = count(src, f.repl);
  if (sites === 1 && marks === 0) return { state: "original", sites, marks };
  if (sites === 0 && marks === 1) return { state: "patched", sites, marks };
  return { state: "unknown", sites, marks };
}

/** 판마다 모양이 다른 자리(otherForms)에서 이 글에 있는 모양과 그 상태. 두 모양이 섞였으면 모르는 모양이다. */
export function formState(src, f) {
  const seen = [f, ...(f.otherForms ?? [])].map(({ find, repl }) => ({ find, repl, ...stateOf(src, { find, repl }) })).filter((x) => x.sites + x.marks > 0);
  if (seen.length < 2) return seen[0] ?? { state: "unknown", sites: 0, marks: 0 };
  const sum = (k) => seen.reduce((n, x) => n + x[k], 0);
  return { state: "unknown", sites: sum("sites"), marks: sum("marks") };
}

/** 원본 글을 패치한 글. 자리가 정확히 하나인 원본이 아니면 null. */
export function transform(src, f) {
  return stateOf(src, f).state === "original" ? src.replace(f.find, () => f.repl) : null;
}

/** 패치한 글을 원본 글로. 이 패치의 자리가 정확히 하나가 아니면 null. */
export function untransform(src, f) {
  return stateOf(src, f).state === "patched" ? src.replace(f.repl, () => f.find) : null;
}

// ── 파일 확인과 쓰기 ──────────────────────────────────────────────────────
function insideRoot(root, p) {
  const rel = relative(realpathSync(root), realpathSync(p));
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

const readWhy = (e) => `읽지 못함 (${e.code || e.message})`;

/** 링크를 받지 않는 까닭, 받으면 null. 고칠 파일의 링크는 플러그인 폴더 안을 가리킬 때만 받는다. */
function linkWhy(root, p, backup) {
  if (backup) return "백업 자리가 링크임";
  if (!root) return "링크임";
  try { return insideRoot(root, p) ? null : "링크가 플러그인 폴더 밖을 가리킴"; } catch { return "링크가 가리키는 파일이 없음"; }
}

/** 쓸 수 없는 까닭, 쓸 수 있거나 없는 파일이면 null. 백업 자리는 링크면 받지 않는다. root 가 null 이면 링크를 받지 않는다. */
export function whyNot(root, p, { backup = false } = {}) {
  let l;
  try { l = lstatSync(p, { throwIfNoEntry: false }); } catch (e) { return readWhy(e); }
  if (!l) return null;
  const link = l.isSymbolicLink() ? linkWhy(root, p, backup) : null;
  if (link) return link;
  try { return statSync(p).isFile() ? null : "일반 파일이 아님"; } catch (e) { return readWhy(e); }
}

/** 새 임시 파일을 디스크까지 내린 뒤 rename 으로 바꾼다. 링크면 링크가 가리키는 파일을 바꾼다(호출부가 폴더 안임을 확인함). */
export function writeAtomic(p, data, mode = 0o644) {
  const target = lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink() ? realpathSync(p) : p;
  const tmp = join(dirname(target), `.${randomBytes(6).toString("hex")}.omc-patch.tmp`);
  const fd = openSync(tmp, "wx", existsSync(target) ? statSync(target).mode & 0o777 : mode);
  try {
    writeSync(fd, data);
    try { fsyncSync(fd); } catch (e) { if (!["EINVAL", "ENOTSUP"].includes(e.code)) throw e; }
  } finally { closeSync(fd); }
  try { renameSync(tmp, target); } catch (e) { try { unlinkSync(tmp); } catch { /* 이미 없음 */ } throw e; }
}

// stdin 은 pipe 가 아님: Codex 의 Linux 샌드박스에서는 stdin 이 pipe 면 프로그램이 돌았는데도 execFileSync 가 EPERM 을 던진다.
function syntaxOk(p) {
  try { execFileSync(process.execPath, ["--check", p], { stdio: "ignore", windowsHide: true }); return true; }
  catch { return false; }
}

const realOr = (p) => { try { return realpathSync(p); } catch { return p; } };

// ── 판 폴더 하나 살피기 ───────────────────────────────────────────────────
/** 판 이름. 플러그인 이름표(plugin.json), 없으면 package.json 의 version. 없으면 null. */
export function pluginVersion(root) {
  for (const [rel] of OMC_NAMES) {
    try {
      const v = JSON.parse(readFileSync(join(root, rel), "utf8")).version;
      if (typeof v === "string" && v) return v;
    } catch { /* 다음 이름표 */ }
  }
  return null;
}

/** 없는 파일이 OMC 가 없앤 것인지: 부르는 파일이 있고 그 안에 이 파일 이름이 없음. 읽지 못하면 거짓(깨진 설치로 봄). */
function droppedByOmc(root, f) {
  if (!f.caller) return false;
  try { return !readFileSync(join(root, f.caller), "utf8").includes(basename(f.rel)); } catch { return false; }
}

function surveyFile(spec, root, f) {
  const path = join(root, f.rel);
  const item = { ...f, path, bak: `${path}${spec.backupSuffix}` };
  const why = whyNot(root, path) || whyNot(root, item.bak, { backup: true });
  if (why) return { ...item, state: "unsafe", why };
  if (!existsSync(path)) return { ...item, state: droppedByOmc(root, f) ? "dropped" : "missing" };
  try { item.src = readFileSync(path, "utf8"); } catch (e) { return { ...item, state: "unreadable", why: e.code || e.message }; }
  return { ...item, ...formState(item.src, f) };
}

/** 모양을 확인할 줄. OMC 가 없앤 파일의 줄은 뺀다. */
function guardsFor(spec, items) {
  const dropped = new Set(items.filter((x) => x.state === "dropped").map((x) => x.rel));
  return (spec.guards || []).filter((g) => !dropped.has(g.rel));
}

/** 바꿀 코드 둘레가 아는 모양인지. 읽지 못하거나 글이 없으면 그 줄. */
function guardMisses(root, guards) {
  return guards.filter((g) => {
    try { return !readFileSync(join(root, g.rel), "utf8").includes(g.text); } catch { return true; }
  });
}

/** { items, guards, misses, version, sum } */
export function survey(spec, root) {
  const items = spec.files.map((f) => surveyFile(spec, root, f));
  const guards = guardsFor(spec, items);
  const misses = guardMisses(root, guards);
  return { items, guards, misses, version: pluginVersion(root), sum: summarize(items, misses) };
}

function summarize(all, misses) {
  const items = all.filter((x) => x.state !== "dropped");
  const present = items.filter((x) => x.state !== "missing");
  if (!present.length) return "none";
  if (present.some((x) => ["unsafe", "unreadable", "unknown"].includes(x.state))) return "blocked";
  if (present.length < items.length) return "partial";
  if (present.every((x) => x.state === "patched")) return "patched";
  return misses.length ? "blocked" : "needs";
}

function describe(x) {
  const word = {
    missing: "없음", dropped: "이 판에는 해당 없음 (OMC 가 없앤 파일)", original: "패치 필요", patched: "적용됨", unsafe: `쓰지 않음 (${x.why})`, unreadable: `읽지 못함 (${x.why})`,
    unknown: `처음 보는 모양 (바꿀 자리 ${x.sites}개, 바꾼 자리 ${x.marks}개. 고치지 않음)`,
  }[x.state];
  return `${x.rel}: ${word}`;
}

const known = (spec, v) => spec.knownVersions.includes(v);

// ── 적용 ─────────────────────────────────────────────────────────────────
const missLine = (g) => bad(`모양 확인 실패: ${g.rel} 에 \`${g.text}\` 가 없음 (${g.why})`);

/** 적용하지 않고 끝낼 상태면 { fail } (fail 은 실패 건수), 적용할 상태면 null. */
const STOP = {
  none: () => { ok("이 판에는 바꿀 코드가 없음. 할 일 없음"); return 0; },
  partial: () => { bad("파일 중 일부가 없어 고치지 않음"); return 1; },
  blocked: () => { bad("고칠 수 없는 파일이 있어 하나도 고치지 않음"); return 1; },
};

/** 처음 보는 판을 고치지 않는 까닭, 고쳐도 되면 null. */
function versionWhy(spec, version, accept) {
  if (known(spec, version)) return null;
  if (!version) return "판 이름표(plugin.json, package.json 의 version)가 없어 고치지 않음";
  return accept === version ? null : `처음 보는 판 ${version} 이라 고치지 않음. --check 의 자리 줄을 확인한 뒤 --accept-version ${version} 으로 다시 실행`;
}

/**
 * 바꿀 파일을 모두 바꾸거나 하나도 바꾸지 않는다. 실패 건수를 돌려준다.
 * record: 활성 판에 적용할 때만 참. --root 로 준 다른 폴더(사본, 전역 npm 패키지)는 적용 기록에 남기지 않는다.
 */
export function applyRoot(spec, root, accept, record = true) {
  const s = survey(spec, root);
  for (const x of s.items) log(`  ${describe(x)}`);
  if (s.sum !== "none") s.misses.forEach(missLine);
  if (STOP[s.sum]) return STOP[s.sum]();
  let fail = 0;
  if (s.sum === "patched") ok("이미 적용됨");
  else {
    const why = versionWhy(spec, s.version, accept);
    if (why) { bad(why); return 1; }
    fail = writeAll(s.items.filter((x) => x.state === "original"));
  }
  if (!fail && record) writeRecord(spec, s.version);
  return fail;
}

function writeAll(todo) {
  const done = [];
  const made = [];
  try {
    for (const x of todo) {
      if (keepBackup(x)) made.push(x.bak);
      writeAtomic(x.path, transform(x.src, x));
      done.push(x);
      if (isCode(x.rel) && !syntaxOk(x.path)) throw new Error(`${x.rel}: 고친 뒤 문법 오류`);
    }
  } catch (e) {
    return undoWrites(e, done, made);
  }
  for (const x of todo) ok(`패치: ${x.rel}`);
  return 0;
}

/** 이번에 고친 파일을 원본으로, 다 되돌렸으면 이번에 만든 백업도 지운다. 실패 건수를 돌려준다. */
function undoWrites(e, done, made) {
  bad(`${e.code ? `${e.code}: ` : ""}${e.message || e} - 이번에 고친 파일을 원본으로 되돌림`);
  const stuck = rollBack(done, (x) => x.src);
  if (!stuck) for (const b of made) { try { unlinkSync(b); } catch { /* 남아도 원본과 같은 글 */ } }
  return 1 + stuck;
}

/** 백업이 없으면 만들고(참), 지금 원본과 다른 옛 백업이면 지금 원본으로 바꾼다. */
function keepBackup(x) {
  const had = existsSync(x.bak);
  if (had && readFileSync(x.bak, "utf8") === x.src) return false;
  if (had) ok(`옛 백업을 지금 원본으로 바꿈: ${x.rel}`);
  writeAtomic(x.bak, x.src);
  return !had;
}

function rollBack(done, textOf) {
  let stuck = 0;
  for (const x of done) {
    try { writeAtomic(x.path, textOf(x)); } catch (e) { bad(`되돌려 놓지 못함: ${x.rel} (${e.code || e.message}). 이 파일만 바뀐 채 남음`); stuck++; }
  }
  return stuck;
}

// ── 되돌리기 ─────────────────────────────────────────────────────────────
/** 파일 하나를 어떻게 되돌릴지: { act: restore | drop | keep, text?, note? } 또는 { block }. */
function revertPlan(x) {
  if (x.state === "unsafe" || x.state === "unreadable") return { block: x.why };
  if (x.state === "missing" || x.state === "dropped") return { act: "keep" };
  if (x.state === "patched") return { act: "restore", text: untransform(x.src, x) };
  const hasBak = existsSync(x.bak);
  if (x.state === "original") return hasBak ? { act: "drop", note: "이미 원본. 백업 정리" } : { act: "keep" };
  return hasBak ? { block: `처음 보는 모양이라 되돌리지 않음. 원본 백업: ${x.bak}` } : { act: "keep", note: "처음 보는 모양. 이 도구가 바꾼 흔적 없음" };
}

/** 실패 건수를 돌려준다. 판 하나의 파일을 모두 되돌리거나 하나도 되돌리지 않는다. */
export function revertRoot(spec, root) {
  const items = survey(spec, root).items.map((x) => ({ ...x, plan: revertPlan(x) }));
  for (const x of items) if (x.plan.note) log(`  ${x.rel}: ${x.plan.note}`);
  const blocked = items.filter((x) => x.plan.block);
  if (blocked.length) {
    for (const x of blocked) bad(`되돌리지 않음: ${x.rel} (${x.plan.block})`);
    return blocked.length;
  }
  const restore = items.filter((x) => x.plan.act === "restore");
  const stuck = restoreAll(restore);
  if (stuck) return stuck;
  return dropBackups(items.filter((x) => x.plan.act === "restore" || x.plan.act === "drop"));
}

function restoreAll(restore) {
  const done = [];
  try {
    for (const x of restore) {
      writeAtomic(x.path, x.plan.text);
      done.push(x);
      if (isCode(x.rel) && !syntaxOk(x.path)) throw new Error(`${x.rel}: 되돌린 뒤 문법 오류`);
    }
  } catch (e) {
    bad(`되돌리지 못함 (${e.code || e.message}). 이번에 되돌린 파일을 패치본으로 다시 씀`);
    return 1 + rollBack(done, (x) => x.src);
  }
  return 0;
}

function dropBackups(list) {
  let fail = 0;
  for (const x of list) {
    if (existsSync(x.bak)) {
      try { unlinkSync(x.bak); } catch (e) { bad(`백업을 지우지 못함: ${x.rel} (${e.code || e.message})`); fail++; continue; }
    }
    ok(x.plan.act === "restore" ? `되돌림: ${x.rel}` : `백업 정리: ${x.rel}`);
  }
  return fail;
}

// ── 적용 기록 (OMC 판이 바뀌어 패치가 사라졌는지 알리려고) ───────────────
export function readRecord(spec) {
  const p = recordFile(spec);
  if (whyNot(null, p)) return null;
  try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; }
}

function writeRecord(spec, version) {
  const p = recordFile(spec);
  try {
    mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
    const why = whyNot(null, p);
    if (why) { log(`  참고: 적용 기록을 쓰지 않음 (${why}): ${p}`); return; }
    writeAtomic(p, `${JSON.stringify({ version, appliedAt: new Date().toISOString() })}\n`, 0o600);
  } catch (e) { log(`  참고: 적용 기록을 쓰지 못함 (${e.code || e.message}): ${p}`); }
}

function dropRecord(spec) {
  const p = recordFile(spec);
  if (!existsSync(p) || whyNot(null, p)) return;
  try { unlinkSync(p); } catch (e) { log(`  참고: 적용 기록을 지우지 못함 (${e.code || e.message}): ${p}`); }
}

// ── 대상 판 ──────────────────────────────────────────────────────────────
/** 고칠 판: spec 이 정하면 그것(HUD 는 상태표시줄이 불러오는 판), 아니면 installed_plugins.json 의 활성 판. */
const targetRoot = (spec) => (spec.targetRoot ? spec.targetRoot() : activeRoot());

export function activeRoot() {
  try {
    const e = JSON.parse(readFileSync(installedFile(), "utf8")).plugins?.[PLUGIN_KEY]?.[0];
    return e?.installPath && existsSync(e.installPath) ? e.installPath : null;
  } catch { return null; }
}

/** 캐시의 판 폴더. 링크로 같은 폴더를 가리키는 판은 한 번만 센다. */
function allRoots() {
  const cache = cacheDir();
  if (!existsSync(cache)) return [];
  const seen = new Set();
  return readdirSync(cache).map((v) => join(cache, v)).filter((p) => {
    let real;
    try { real = realpathSync(p); if (seen.has(real) || !statSync(real).isDirectory()) return false; } catch { return false; }
    seen.add(real);
    return true;
  });
}

const othersThan = (active) => allRoots().filter((p) => realOr(p) !== realOr(active));

function otherPluginName(root) {
  for (const [rel, want] of OMC_NAMES) {
    try {
      const name = JSON.parse(readFileSync(join(root, rel), "utf8")).name;
      if (typeof name === "string") return name === want ? null : name;
    } catch { /* 다음 이름표 */ }
  }
  return null;
}

// ── 진단 ─────────────────────────────────────────────────────────────────
const RESULT = {
  blocked: "결과: 고칠 수 없는 파일이 있습니다. 위의 줄을 확인하십시오.",
  partial: "결과: 파일 중 일부가 없어 고치지 않습니다. OMC 설치가 온전한지 확인하십시오.",
  needs: "결과: 적용되지 않았습니다.",
  unverified: "결과: 처음 보는 판이라 적용 전에 위의 자리 줄을 확인해야 합니다.",
  patched: "결과: 적용된 상태입니다.",
  none: "결과: 이 판에는 바꿀 코드가 없어 할 일이 없습니다.",
};

/** 바꿀 자리와 모양 확인 자리의 줄 번호와 글. 처음 보는 판에서 사람이 확인하게 보인다. */
function siteLines(root, s) {
  const at = (rel, text) => {
    try {
      const lines = readFileSync(join(root, rel), "utf8").split("\n");
      const i = lines.findIndex((l) => l.includes(text));
      return i < 0 ? `    ${rel}: 없음` : `    ${rel}:${i + 1}: ${lines[i].trim().slice(0, 200)}`;
    } catch (e) { return `    ${rel}: 읽지 못함 (${e.code || e.message})`; }
  };
  log("  바꿀 자리:");
  for (const x of s.items.filter((y) => y.state === "original")) log(at(x.rel, x.find));
  if (s.guards.length) log("  모양 확인 자리:");
  for (const g of s.guards) log(at(g.rel, g.text));
}

function historyLine(spec, s) {
  const rec = readRecord(spec);
  if (!rec?.version || s.sum === "patched" || s.sum === "none") return;
  if (rec.version !== s.version) bad(`다른 판(${rec.version})에 적용한 이력이 있음. 지금 판(${s.version ?? "이름 없음"})에는 없음. OMC 판이 바뀌어 패치가 사라졌을 수 있음`);
  else bad(`이 판(${rec.version})에 적용한 기록이 있는데 지금은 패치가 없음. 다른 도구가 파일을 원본으로 되돌렸을 수 있음`);
}

function resultOf(spec, s) {
  if (s.sum === "needs" && !known(spec, s.version)) return "unverified";
  return s.sum;
}

/** 판 하나의 줄을 찍고 그 판의 survey 를 돌려준다. */
function printRoot(spec, root, target, label) {
  const r = survey(spec, root);
  const tag = known(spec, r.version) ? "확인한 판" : "처음 보는 판";
  log(`  - ${root}${root === target ? ` (${label})` : ""}  판 ${r.version ?? "이름 없음"} (${tag})`);
  for (const x of r.items) log(`    ${describe(x)}`);
  return r;
}

/** given: --root 로 준 폴더면 참. 그때는 (지정) 으로 적고 적용 기록과 비교하지 않는다. */
export function checkRoots(spec, roots, target, onCheck, given = false) {
  const all = roots.map((root) => printRoot(spec, root, target, given ? "지정" : (spec.targetLabel || "활성")));
  const s = all[roots.indexOf(target)];
  if (s.sum !== "none") s.misses.forEach(missLine);
  const result = resultOf(spec, s);
  if (result === "unverified") siteLines(target, s);
  if (!given) historyLine(spec, s);
  if (onCheck) onCheck(s);
  log();
  log(RESULT[result]);
  return s.sum === "blocked" || s.sum === "partial" ? 1 : 0;
}

// ── 명령 ─────────────────────────────────────────────────────────────────
function usage(spec) {
  return [
    "사용법:",
    `  node ${spec.id}.mjs --check                     진단만`,
    `  node ${spec.id}.mjs [--accept-version <판>]     ${spec.applyTarget || "활성 판"}에 적용`,
    `  node ${spec.id}.mjs --revert                    설치된 모든 판을 되돌림`,
    `  node ${spec.id}.mjs --root <플러그인 폴더> [--check | --revert | --accept-version <판>]`,
    ...(spec.extraUsage || []),
  ].join("\n");
}

// 인자마다: 값이 필요한지, o 에 넣는 일. 넣지 못하면 오류 글을 돌려준다.
const FLAGS = {
  "--check": { set: (o) => setMode(o, "check") },
  "--revert": { set: (o) => setMode(o, "revert") },
  "--root": { value: true, set: (o, v) => (o.root ? "--root 를 두 번 줌" : void (o.root = resolve(v))) },
  "--accept-version": { value: true, set: (o, v) => (o.accept ? "--accept-version 을 두 번 줌" : void (o.accept = v)) },
};

function setMode(o, mode) {
  if (o.mode !== "apply") return "--check 와 --revert 는 함께 쓸 수 없습니다";
  o.mode = mode;
  return undefined;
}

/** list[i] 의 인자를 o 에 넣는다. 다음 자리 번호, 또는 { error } 를 돌려준다. */
function takeFlag(o, list, i) {
  const a = list[i];
  const flag = FLAGS[a];
  const v = flag?.value ? list[i + 1] : undefined;
  if (!flag || (flag.value && (!v || v.startsWith("--")))) return { error: `알 수 없는 인자: ${JSON.stringify(a)}` };
  const err = flag.set(o, v);
  return err ? { error: err } : i + (flag.value ? 2 : 1);
}

export function parseArgs(list) {
  if (list.includes("--help") || list.includes("-h")) return { help: true };
  const o = { mode: "apply", root: null, accept: null };
  for (let i = 0; i < list.length;) {
    const next = takeFlag(o, list, i);
    if (next.error) return next;
    i = next;
  }
  if (o.accept && o.mode !== "apply") return { error: "--accept-version 은 적용할 때만 씁니다" };
  return o;
}

function rootError(root) {
  if (!existsSync(root) || !statSync(root).isDirectory()) return `폴더가 아님: ${root}`;
  const other = otherPluginName(root);
  return other ? `OMC 플러그인 폴더가 아님 (${other}): ${root}` : null;
}

/** 명령 진입. 종료 코드를 돌려준다. onCheck(survey) 는 진단 끝에 덧붙일 줄을 찍는다. */
export function main(spec, argv, { onCheck } = {}) {
  const o = parseArgs(argv);
  const early = argError(spec, o);
  if (early !== null) return early;
  log(`${spec.title}  모드: ${o.mode}`);
  const active = o.root || targetRoot(spec);
  if (!o.root) spec.targetNote?.(active, o.mode);
  if (!active && o.mode !== "revert") { bad(spec.targetMissing || "활성 OMC 판을 installed_plugins.json 에서 찾지 못함"); return 1; }
  return RUN[o.mode](spec, o, active, onCheck);
}

const RUN = {
  check: (spec, o, active, onCheck) => checkRoots(spec, o.root ? [o.root] : [active, ...othersThan(active)], active, onCheck, !!o.root),
  apply: (spec, o, active) => applyMain(spec, o, active),
  revert: (spec, o, active) => revertMain(spec, o.root, active),
};

/** 인자 때문에 일찍 끝날 때의 종료 코드, 계속하면 null. */
function argError(spec, o) {
  if (o.help) { log(usage(spec)); return 0; }
  if (o.error) { bad(o.error); log(usage(spec)); return 1; }
  const rootWhy = o.root && rootError(o.root);
  if (rootWhy) { bad(rootWhy); return 1; }
  return null;
}

function applyMain(spec, o, active) {
  log(`  대상: ${active}`);
  const block = !o.root && spec.applyBlock?.(active);
  if (block) { bad(block); log(); log("결과: 적용되지 않았습니다."); return 1; }
  const isActive = !o.root || realOr(o.root) === realOr(targetRoot(spec) ?? "");
  const fail = applyRoot(spec, active, o.accept, isActive);
  log();
  log(`완료. 실패 ${fail}건.`);
  return fail ? 1 : 0;
}

function revertMain(spec, only, active) {
  const roots = only ? [only] : allRoots();
  if (!only && active && !roots.some((p) => realOr(p) === realOr(active))) roots.unshift(active);
  let fail = 0;
  for (const root of roots) { log(`  - ${root}`); fail += revertRoot(spec, root); }
  if (!fail && !only) dropRecord(spec);
  log();
  log(fail ? `되돌리기를 끝내지 못했습니다. 실패 ${fail}건.` : "되돌리기 완료.");
  return fail ? 1 : 0;
}
