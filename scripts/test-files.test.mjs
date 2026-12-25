// scripts/test-files.mjs 의 시험: 빠른 묶음과 느린 묶음을 합치면 저장소의 시험 파일 전부이고, 목록에 틀린 줄이 있으면 시작하지 않는다.
// 저장소 뿌리에서: node --test scripts/test-files.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { nodeProblem } from "../skills/presentation-graphic-gen/scripts/node-version.mjs";
import { testFiles } from "./test-files.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CLI = join(ROOT, "scripts", "test-files.mjs");
const UI = "skills/persona-feedback-ui/scripts", SET = "skills/setup-persona-feedback/scripts";
const TREE = ["bin/a.test.mjs", `${UI}/fast.test.mjs`, `${UI}/slow.test.mjs`, `${SET}/slow.test.mjs`];

/** 시험용 작은 저장소. git 이면 git 저장소로 만든다. */
function fakeRepo(t, list, { files = TREE, git = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "banker-test-files-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const put = (file, text) => { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text); };
  for (const f of files) put(f, "");
  if (list !== null) put("scripts/slow-tests.txt", list);
  if (git) {
    put(".gitignore", "work/\n");
    const r = spawnSync("git", ["init", "-q"], { cwd: dir, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  }
  return dir;
}
const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });

test("두 묶음은 겹치지 않고, 합치면 git 이 아는 시험 파일 전부", (t) => {
  const git = spawnSync("git", ["-c", "core.quotepath=false", "ls-files", "--cached", "--others", "--exclude-standard", "*.test.mjs"], { cwd: ROOT, encoding: "utf8" });
  if (git.status !== 0) return t.skip("git 저장소가 아닌 사본(아래 시험이 같은 것을 가짜 저장소로 확인)");
  const { fast, slow } = testFiles(ROOT);
  assert.deepEqual([...fast, ...slow].sort(), git.stdout.split("\n").filter(Boolean).sort());
  assert.deepEqual(fast.filter((f) => slow.includes(f)), []);
});

test("느린 목록은 두 persona 스킬에서 브라우저를 쓰는 시험 파일과 같음", () => {
  const { fast, slow } = testFiles(ROOT);
  const uses = (f) => /from '[./]*scripts\/test-fixtures\/persona-browser\.mjs'/.test(readFileSync(join(ROOT, f), "utf8"));
  assert.deepEqual([...fast, ...slow].filter(uses).sort(), [...slow].sort());
});

test("목록의 빈 줄, # 줄, CRLF 를 받고, git 저장소와 풀어 놓은 사본에서 같은 답을 냄", (t) => {
  const list = `# 까닭\r\n\r\n${UI}/slow.test.mjs\r\n${SET}/slow.test.mjs\r\n`;
  const extra = [...TREE, "node_modules/x/x.test.mjs"];
  const plain = testFiles(fakeRepo(t, list, { files: extra }));
  assert.deepEqual(plain, { fast: ["bin/a.test.mjs", `${UI}/fast.test.mjs`], slow: [`${UI}/slow.test.mjs`, `${SET}/slow.test.mjs`] });
  const git = testFiles(fakeRepo(t, list, { files: [...TREE, "work/copy.test.mjs"], git: true }));
  assert.deepEqual(git, plain);
});

for (const [what, list, message] of [
  ["저장소에 없는 파일", `${UI}/gone.test.mjs\n`, /gone\.test\.mjs/],
  ["두 스킬 밖의 파일", "bin/a.test.mjs\n", /bin\/a\.test\.mjs/],
  ["같은 파일 두 번", `${UI}/slow.test.mjs\n${UI}/slow.test.mjs\n`, /두 번/],
  ["빈 목록", "# 없음\n", /적힌 파일이 없음/],
  ["목록 파일 없음", null, /slow-tests\.txt/],
]) {
  test(`목록이 틀리면 아무 파일도 내지 않고 종료 2: ${what}`, (t) => {
    const dir = fakeRepo(t, list);
    for (const group of ["fast", "slow"]) {
      const r = cli(group, dir);
      assert.equal(r.status, 2, r.stderr);
      assert.equal(r.stdout, "");
      assert.match(r.stderr, message);
    }
  });
}

test("명령은 묶음의 파일을 한 줄에 하나씩 내고, 모르는 묶음은 종료 2", (t) => {
  const dir = fakeRepo(t, `${UI}/slow.test.mjs\n`);
  assert.equal(cli("slow", dir).stdout, `${UI}/slow.test.mjs\n`);
  assert.equal(cli("fast", dir).stdout, `bin/a.test.mjs\n${UI}/fast.test.mjs\n${SET}/slow.test.mjs\n`);
  for (const args of [[], ["all", dir]]) {
    const r = cli(...args);
    assert.deepEqual([r.status, r.stdout], [2, ""]);
  }
});

test("릴리스 절차와 CI 는 시험 파일을 손으로 고르지 않고 이 명령으로 얻음", () => {
  const release = readFileSync(join(ROOT, "RELEASING.md"), "utf8"), ci = readFileSync(join(ROOT, ".github/workflows/harness-setup-ci.yml"), "utf8");
  for (const group of ["fast", "slow"]) assert.ok(release.includes(`node scripts/test-files.mjs ${group}`), group);
  assert.ok(ci.includes("node scripts/test-files.mjs fast"));
  assert.ok(!ci.includes("test-files.mjs slow"), "CI 는 빠른 묶음만 돌린다");
  for (const text of [release, ci]) assert.doesNotMatch(text, /node --test \$\(|\$\(find \. -name '\*\.test\.mjs'/);
});

// presentation-graphic-gen 의 명령은 Node 22 미만에서 종료 2 로 끝난다. CI 가 Node 20 으로 돌려 빠른 묶음이 늘 실패했다.
test("빠른 묶음을 돌리는 CI 잡의 Node 는 그 묶음의 스킬이 요구하는 최저 판 이상", () => {
  const ci = readFileSync(join(ROOT, ".github/workflows/harness-setup-ci.yml"), "utf8");
  const jobs = ci.split(/^ {2}(?=[\w-]+:$)/m).filter((job) => job.includes("test-files.mjs fast"));
  assert.equal(jobs.length, 1);
  const [, version] = /node-version: '(\d+)'/.exec(jobs[0]);
  assert.equal(nodeProblem(`${version}.0.0`), null);
});

test("PERSONA_FEEDBACK_REQUIRE_BROWSER=1 이면 브라우저가 없는 것이 건너뜀이 아니라 실패", () => {
  const run = (required) => {
    const env = { ...process.env, CHROME: join(ROOT, "no-browser-here"), PERSONA_FEEDBACK_REQUIRE_BROWSER: required };
    delete env.NODE_TEST_CONTEXT; // 시험 안에서 시험 실행기를 다시 부름
    return spawnSync(process.execPath, ["--test", "--test-reporter=tap", `${UI}/html-inject.test.mjs`], { cwd: ROOT, env, encoding: "utf8" });
  };
  const skipped = run(""), failed = run("1");
  assert.equal(skipped.status, 0, skipped.stdout);
  assert.match(skipped.stdout, /# SKIP no Chrome, Edge or Chromium found/);
  assert.notEqual(failed.status, 0, failed.stdout);
  assert.match(failed.stdout + failed.stderr, /PERSONA_FEEDBACK_REQUIRE_BROWSER=1/);
});
