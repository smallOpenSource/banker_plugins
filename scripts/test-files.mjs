#!/usr/bin/env node
// 저장소의 시험 파일(*.test.mjs)을 두 묶음으로 나눈다. 느린 묶음은 slow-tests.txt 에 적힌 파일, 빠른 묶음은 나머지 전부.
// 새 시험 파일은 저절로 빠른 묶음에 들어가므로 어느 묶음에서도 빠지지 않는다.
// RELEASING.md 7번, CI, 저장소 밖의 박스 시험 도구가 모두 이 답을 쓴다.
//   node scripts/test-files.mjs fast|slow [저장소 폴더]    한 줄에 파일 하나
// 목록에 틀린 줄이 있으면 아무것도 내지 않고 종료 2. 부르는 쪽은 빈 답으로 node --test 를 부르지 말 것(스스로 찾은 파일을 돌림).
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const LIST = "scripts/slow-tests.txt";
// 다른 스킬의 시험은 망 끊은 시험에서도 돌아야 하므로 느린 목록에 넣을 수 없다. 망 끊은 시험은 빠른 묶음만 돌린다.
const SLOW_SKILLS = ["skills/persona-feedback-ui/", "skills/setup-persona-feedback/"];
const TEST = ".test.mjs";

function fromGit(repo) {
  const args = ["ls-files", "-z", "--cached", "--others", "--exclude-standard", `*${TEST}`];
  const r = spawnSync("git", args, { cwd: repo, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ls-files 실패: ${r.error ? r.error.message : r.stderr.trim()}`);
  return r.stdout.split("\0").filter(Boolean);
}

// git archive 를 풀어 놓은 사본(박스의 망 끊은 시험)에는 .git 이 없다.
function fromDisk(repo, dir = "") {
  return readdirSync(join(repo, dir), { withFileTypes: true }).flatMap((e) => {
    const path = dir + e.name;
    if (e.isDirectory()) return e.name === "node_modules" ? [] : fromDisk(repo, `${path}/`);
    return e.name.endsWith(TEST) ? [path] : [];
  });
}

function problemOf(file, i, { list, all }) {
  if (list.indexOf(file) !== i) return "두 번 적힘";
  if (!SLOW_SKILLS.some((s) => file.startsWith(s))) return `느린 목록에는 ${SLOW_SKILLS.join(", ")} 의 파일만 적을 수 있음`;
  return all.has(file) ? "" : "저장소에 없는 시험 파일";
}

/** { fast, slow }: 저장소 기준 경로의 목록. 느린 목록이 틀렸으면 던진다. */
export function testFiles(repo) {
  const all = new Set((existsSync(join(repo, ".git")) ? fromGit(repo) : fromDisk(repo)).sort());
  const path = join(repo, LIST);
  if (!existsSync(path)) throw new Error(`${LIST} 가 없음: ${repo}`);
  const list = readFileSync(path, "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  if (!list.length) throw new Error(`${LIST}: 적힌 파일이 없음`);
  const bad = list.map((f, i) => [f, problemOf(f, i, { list, all })]).filter(([, problem]) => problem);
  if (bad.length) throw new Error(bad.map(([f, problem]) => `${LIST}: ${f}: ${problem}`).join("\n"));
  return { fast: [...all].filter((f) => !list.includes(f)), slow: [...list].sort() };
}

function main([group, repo = fileURLToPath(new URL("..", import.meta.url))]) {
  if (group !== "fast" && group !== "slow") {
    console.error("쓰기: node scripts/test-files.mjs fast|slow [저장소 폴더]");
    return 2;
  }
  try {
    console.log(testFiles(resolve(repo))[group].join("\n"));
    return 0;
  } catch (e) {
    console.error(e.message);
    return 2;
  }
}

const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) process.exitCode = main(process.argv.slice(2));
