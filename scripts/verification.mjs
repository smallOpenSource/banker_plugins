#!/usr/bin/env node
// 구성요소마다 실제로 돌려 본 근거가 verification.md 에 있는지 본다. 릴리스 게이트가 부른다(RELEASING.md 7번).
//   node scripts/verification.mjs [저장소 폴더]    TAP 을 냄. 종료 0 모두 있음, 1 근거 없는 구성요소가 있음, 2 볼 수 없음
// 구성요소의 이름은 저장소의 경로다: skills/<이름>, codex/{skills,command-skills,renamed-skills}/<이름>, commands/<파일>, hooks/<파일>,
// codex/hooks.json, codex/manifest.json, .claude-plugin, .codex-plugin, bin. 글만 담은 문서(codex/transform-matrix.md)는 돌려 볼 것이 없어 넣지 않는다.
// 근거의 커밋 뒤에 그 경로의 배포되는 파일이 바뀌었으면(커밋 전 변경도) 근거가 없는 것으로 본다. 시험 파일의 변경은 보지 않는다.
// 훅은 import 로 불러 쓰는 파일(bin/lib 등)이 바뀌어도 그렇게 본다.
// SKILL.md 의 안내 줄(없음, 옛 줄 PS_UTF8_NOTE 와 PS_EXIT_NOTE, 지금 줄 PS_NOTE)만 다른 것은 바뀌지 않은 것으로 본다. Windows PowerShell 에서 파일을 읽고 종료 코드를 받는 법만 말해 다른 곳의 행동은 같다.
// 근거 줄에 Windows 와 Codex 가 함께 있으면 이 줄이 행동을 바꾸므로 그대로 바뀐 것으로 본다.
// 지원하는 OS 마다 근거가 있어야 하고, 시험 파일이 없는 스킬, 명령, 매니페스트는 지원하는 런타임마다 세션으로 돌린 근거가 있어야 한다.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import commandSkill from "../bin/lib/command-skill.cjs";

const TABLE = "scripts/verification.md";
const COLUMNS = ["구성요소", "무엇을", "커밋", "OS", "런타임", "기록"];
const PARTIAL = ["구성요소", "지원 OS", "지원 런타임", "까닭"]; // 일부 OS 나 런타임만 지원하는 구성요소의 표
const OSES = ["macOS", "Windows", "Rocky 8"], SESSIONS = ["Claude Code", "Codex"];
const RUNTIME = /^(Claude Code|Codex|Node|Python|PowerShell) \d+(\.\d+)*$/;
const UNKNOWN = /미확인|미실측|\?/;
// package.json 의 files 가 배포에서 빼는 시험 파일
const TEST_FILE = /(\.test\.(mjs|ts)|(^|\/)test_[^/]*\.py)$/;

function git(repo, args) {
  const r = spawnSync("git", args, { cwd: repo, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { ok: r.status === 0, out: r.stdout || "" };
}

const list = (repo, dir) => (existsSync(join(repo, dir)) ? readdirSync(join(repo, dir)).filter((n) => !n.startsWith(".")).map((n) => `${dir}/${n}`) : []);
const surfaces = (repo) => JSON.parse(readFileSync(join(repo, "codex/manifest.json"), "utf8")).surfaces;
const items = (cell) => cell.split(",").map((s) => s.trim());

/** 배포되는 구성요소의 경로(정렬됨). 매니페스트와 폴더 둘 다에서 모은다. */
export function components(repo) {
  const all = surfaces(repo);
  const skills = all.filter((s) => s.type === "skill").map((s) => `${s.target === "codex-only" ? "codex/skills" : "skills"}/${s.name}`);
  const commands = all.filter((s) => s.type === "command").flatMap((s) => [`commands/${s.name}.md`, `codex/command-skills/${s.name}`]);
  // commands/<이름>/ 은 commands/<이름>.md 가 실행하는 파일의 폴더라 따로 세지 않는다.
  const found = ["commands", "hooks", "codex/skills", "codex/command-skills", "codex/renamed-skills"].flatMap((d) => list(repo, d)).filter((p) => !p.startsWith("commands/") || p.endsWith(".md"));
  const whole = ["codex/hooks.json", "codex/manifest.json", ".claude-plugin", ".codex-plugin"].filter((p) => existsSync(join(repo, p)));
  return [...new Set(["bin", ...skills, ...commands, ...found, ...whole])].filter((p) => !TEST_FILE.test(p)).sort();
}

/** 표 둘의 줄: { evidence, partial }, 줄마다 { id, line, cells }. 머리줄이 없거나 칸 수가 틀리면 던진다. */
export function readTables(repo) {
  const tables = { evidence: [], partial: [] };
  let head = null;
  readFileSync(join(repo, TABLE), "utf8").split(/\r?\n/).forEach((text, i) => {
    if (!text.startsWith("|")) { head = null; return; }
    const cells = text.split("|").slice(1, -1).map((c) => c.trim());
    if (!head) {
      head = [COLUMNS, PARTIAL].find((h) => h.join() === cells.join());
      if (!head) throw new Error(`${TABLE}:${i + 1}: 모르는 표의 머리줄`);
    } else if (cells.length !== head.length) throw new Error(`${TABLE}:${i + 1}: 칸이 ${head.length}개가 아님`);
    else if (!cells.every((c) => /^:?-+:?$/.test(c))) tables[head === COLUMNS ? "evidence" : "partial"].push({ id: cells[0], line: i + 1, cells });
  });
  return tables;
}

const IMPORT = /\b(?:from|import|(?:import|require)\s*\()\s*["'](\.{1,2}\/[^"']+)["']/g;
/** 훅과, 그 훅이 import 를 따라가며 불러 쓰는 파일. 지금 없는 파일도 넣는다(지운 것도 바뀐 것). */
function loadedBy(repo, id, seen = new Set()) {
  if (seen.has(id)) return seen;
  seen.add(id);
  const text = existsSync(join(repo, id)) ? readFileSync(join(repo, id), "utf8") : "";
  for (const [, path] of text.matchAll(IMPORT)) loadedBy(repo, posix.join(posix.dirname(id), path), seen);
  return seen;
}

/** SKILL.md 앞머리 바로 뒤의 안내 줄(옛 PS_UTF8_NOTE, PS_EXIT_NOTE 나 지금 PS_NOTE)과 빈 줄을 뺀 글. 앞머리가 없으면 null. */
function withoutNote(text) {
  const head = /^---(\r?\n)[\s\S]*?\r?\n---\r?\n/.exec(text);
  if (!head) return null;
  const [top, eol] = head, { PS_UTF8_NOTE, PS_EXIT_NOTE, PS_NOTE } = commandSkill;
  const note = [PS_UTF8_NOTE, PS_EXIT_NOTE, PS_NOTE].map((n) => `${eol}${n}${eol}`).find((n) => text.startsWith(n, top.length));
  return note ? top + text.slice(top.length + note.length) : text;
}

/** 커밋의 SKILL.md 와 지금 글이 안내 줄만 다른가. 나머지는 바이트까지 같아야 한다. latin1 은 바이트를 그대로 견준다. */
function onlyNoteDiffers(repo, commit, file) {
  if (posix.basename(file) !== "SKILL.md" || !existsSync(join(repo, file))) return false;
  const old = spawnSync("git", ["cat-file", "blob", `${commit}:${file}`], { cwd: repo, encoding: "latin1", maxBuffer: 64 * 1024 * 1024 });
  const before = old.status === 0 ? withoutNote(old.stdout) : null;
  return before !== null && withoutNote(readFileSync(join(repo, file), "latin1")) === before;
}

function changedSince(repo, commit, id, noteMatters) {
  const paths = id.startsWith("hooks/") ? [...loadedBy(repo, id)] : id.startsWith("commands/") ? [id, id.slice(0, -".md".length)] : [id];
  const diff = git(repo, ["diff", "--name-only", "-z", commit, "--", ...paths]);
  const fresh = git(repo, ["ls-files", "--others", "--exclude-standard", "-z", "--", ...paths]);
  if (!diff.ok || !fresh.ok) throw new Error(`git 이 ${id} 의 변경을 답하지 못함`);
  return `${diff.out}${fresh.out}`.split("\0").filter((f) => f && !TEST_FILE.test(f) && (noteMatters || !onlyNoteDiffers(repo, commit, f)));
}

/** 빈 칸, 모른다고 적은 칸, 정한 이름이 아닌 OS 와 런타임. */
function cellProblem({ line, cells }, columns, names) {
  const blank = columns.filter((_, i) => cells[i] === "" || cells[i] === "-");
  if (blank.length) return `${line}번째 줄에 빈 칸(${blank.join(", ")})`;
  const unknown = columns.filter((_, i) => UNKNOWN.test(cells[i]));
  if (unknown.length) return `${line}번째 줄에 모른다고 적은 칸(${unknown.join(", ")})`;
  const strange = names.flatMap(([i, ok]) => items(cells[i]).filter((v) => !ok(v)));
  return strange.length ? `${line}번째 줄에 정한 이름이 아닌 값(${strange.join(", ")})` : "";
}
const isOs = (v) => OSES.includes(v);

function commitProblem(repo, { id, cells }, commit) {
  if (!commit) return "커밋 칸에 커밋 번호가 없음";
  if (!git(repo, ["rev-parse", "--verify", "--quiet", `${commit}^{commit}`]).ok) return `커밋 ${commit} 이 저장소에 없음`;
  const noteMatters = items(cells[3]).includes("Windows") && items(cells[4]).some((v) => v.startsWith("Codex "));
  const changed = changedSince(repo, commit, id, noteMatters);
  return changed.length ? `${commit} 뒤에 바뀜(${changed.slice(0, 3).join(", ")}${changed.length > 3 ? ` 외 ${changed.length - 3}개` : ""})` : "";
}

/** 기록 칸의 경로(쉼표로 여럿, ~ 는 홈)가 모두 있는지, 박스 도구가 남긴 what.txt 가 옆에 있으면 거기에 이 커밋이 적혀 있는지. */
function recordProblem(repo, cell, commit) {
  const paths = items(cell).map((p) => p.replace(/^`|`$/g, "")).map((name) => ({ name, at: resolve(repo, name.replace(/^~(?=\/)/, homedir())) }));
  const gone = paths.filter((p) => !existsSync(p.at)).map((p) => p.name);
  if (gone.length) return `기록이 없음(${gone.join(", ")})`;
  const what = (at) => [at, dirname(at)].map((d) => join(d, "what.txt")).find(existsSync);
  const other = paths.filter((p) => what(p.at) && !readFileSync(what(p.at), "utf8").includes(commit)).map((p) => p.name);
  return other.length ? `기록이 ${commit} 을 잰 것이 아님(${other.join(", ")})` : "";
}

function rowProblem(repo, row) {
  const commit = (/\b[0-9a-f]{7,40}\b/.exec(row.cells[2]) || [])[0];
  return cellProblem(row, COLUMNS, [[3, isOs], [4, (v) => RUNTIME.test(v)]]) || commitProblem(repo, row, commit) || recordProblem(repo, row.cells[5], commit);
}

/** 스킬, 명령, 플러그인 매니페스트를 부르는 런타임. 훅과 bin, bin 이 읽는 codex/manifest.json 은 스크립트로 돌린 것으로 충분해 빈 목록이다. */
function sessionsOf(id, claudeOnly) {
  if (["bin", "codex/hooks.json", "codex/manifest.json"].includes(id) || id.startsWith("hooks/")) return [];
  if (id === ".codex-plugin" || id.startsWith("codex/")) return ["Codex"];
  return id === ".claude-plugin" || id.startsWith("commands/") || claudeOnly.includes(id) ? ["Claude Code"] : SESSIONS;
}

/** 구성요소가 지원하는 OS 와 런타임. 기본은 전부이고, 일부만이면 표의 줄이 정한다. */
function scopes(repo, all, partial) {
  const claudeOnly = surfaces(repo).filter((s) => s.target === "claude-only").map((s) => `skills/${s.name}`);
  return new Map(all.map((id) => {
    const row = partial.find((r) => r.id === id), sessions = sessionsOf(id, claudeOnly);
    return [id, row ? { os: items(row.cells[1]), sessions: sessions.filter((s) => items(row.cells[2]).includes(s)) } : { os: OSES, sessions }];
  }));
}

/** 줄은 모두 맞는데 덮지 못한 OS 와 런타임. */
function coverage(repo, id, rows, scope) {
  const have = (i) => rows.flatMap((r) => items(r.cells[i]));
  const os = scope.os.filter((o) => !have(3).includes(o));
  const sessions = scope.sessions.filter((s) => !have(4).some((v) => v.startsWith(`${s} `)));
  const tested = git(repo, ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", id]).out.split("\0").some((f) => TEST_FILE.test(f));
  const problem = [os.length ? `근거 없는 OS(${os.join(", ")})` : "", sessions.length && !tested ? `시험 파일이 없는데 세션으로 돌린 근거도 없는 런타임(${sessions.join(", ")})` : ""];
  return { problem: problem.filter(Boolean).join(" / "), sessions };
}

function partialProblems(all, partial) {
  const seen = new Set();
  return partial.map((r) => {
    const twice = seen.has(r.id);
    seen.add(r.id);
    if (!all.includes(r.id)) return { id: r.id, problem: "저장소에 없는 구성요소" };
    return { id: r.id, problem: twice ? `${r.line}번째 줄이 겹침` : cellProblem(r, PARTIAL, [[1, isOs], [2, (v) => SESSIONS.includes(v)]]) };
  }).filter((r) => r.problem);
}

/** [{ id, problem, sessions }]: 구성요소마다 한 줄. 근거가 있으면 problem 이 빈 글, sessions 는 세션으로 돌리지 않은 런타임. */
export function check(repo) {
  const { evidence, partial } = readTables(repo), all = components(repo), scope = scopes(repo, all, partial);
  const results = all.map((id) => {
    const mine = evidence.filter((r) => r.id === id);
    if (!mine.length) return { id, problem: "표에 없음" };
    const problem = mine.map((r) => rowProblem(repo, r)).filter(Boolean).join(" / ");
    return problem ? { id, problem } : { id, ...coverage(repo, id, mine, scope.get(id)) };
  });
  const gone = evidence.filter((r) => !all.includes(r.id)).map((r) => ({ id: r.id, problem: "저장소에 없는 구성요소" }));
  return [...results, ...gone, ...partialProblems(all, partial)];
}

function main([repo = fileURLToPath(new URL("..", import.meta.url))]) {
  try {
    const results = check(resolve(repo));
    const bad = results.filter((r) => r.problem).length;
    console.log("TAP version 13");
    results.forEach((r, i) => console.log(`${r.problem ? "not ok" : "ok"} ${i + 1} - 검증 근거: ${r.id}${r.problem ? `: ${r.problem}` : ""}`));
    results.filter((r) => !r.problem && r.sessions.length).forEach((r) => console.log(`# 시험 실행기로만 돌림(세션 근거 없음): ${r.id}(${r.sessions.join(", ")})`));
    console.log(`1..${results.length}\n# tests ${results.length}\n# pass ${results.length - bad}\n# fail ${bad}`);
    return bad ? 1 : 0;
  } catch (e) {
    console.error(e.message);
    return 2;
  }
}

const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) process.exitCode = main(process.argv.slice(2));
