// Tests for test-floor.mjs: a floor left too low is found by the gate's own count, and no gate is held up for counting in its own way.
// Run: node --test commands/front-qa/test-floor.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { countsThere, testCounts } from "./test-counts.mjs";
import { floorOf } from "./test-floor.mjs";

const SCRIPT = fileURLToPath(new URL("./test-floor.mjs", import.meta.url));
const base = mkdtempSync(join(tmpdir(), "test-floor-"));
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
const put = (file, text) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
const skip = spawnSync("bash", ["-c", "exit 0"]).status === 0 ? false : "bash 가 없음";

let count = 0;
function project(gate, codex = false) {
  const repo = join(base, `저장소 ${count++}`), plans = join(repo, codex ? ".omx" : ".omc", "plans");
  mkdirSync(plans, { recursive: true });
  if (gate !== null) put(join(repo, "scripts/parity-gate.sh"), gate);
  put(join(repo, "tests.txt"), "a\nb\nc\nd\ne\n");
  const run = (...args) => { const r = spawnSync(process.execPath, [SCRIPT, ...(args.length ? args : [plans])], { encoding: "utf8", cwd: base }); return { rc: r.status, out: r.stdout + r.stderr }; };
  return { repo, plans, run, record: () => JSON.parse(readFileSync(join(plans, "test-floor/result.json"), "utf8")) };
}
// 시험 다섯 개를 세는 게이트들. 첫째가 실제 세션의 꼴
const HEAD = 'set -euo pipefail\ncd "$(dirname "${BASH_SOURCE[0]}")/.."\n';
const GATES = {
  "맨 위에서 견줌": (n) => `#!/usr/bin/env bash\n${HEAD}TEST_FLOOR=${n}\npass=$(grep -c . tests.txt)\n[ "$pass" -ge "$TEST_FLOOR" ] || { echo "시험이 줄었음: $pass < $TEST_FLOOR"; exit 1; }\necho "PARITY GATE PASS ($pass >= $TEST_FLOOR)"\n`,
  "함수 안에서 견줌": (n) => `${HEAD}gate() {\n  local pass\n  TEST_FLOOR=${n} # 실측\n  pass=$(grep -c . tests.txt)\n  if (( pass < TEST_FLOOR )); then return 1; fi\n  echo "pass $pass"\n}\ngate\n`,
  "환경 변수로 바꿀 수 있음": (n) => `${HEAD}export TEST_FLOOR="\${TEST_FLOOR:-${n}}"\npass=$(grep -c . tests.txt)\nif [[ $pass -lt $TEST_FLOOR ]]; then exit 1; fi\necho "pass $pass"\n`,
};

test("늘어난 시험 수로 올리지 않은 값을 찾고, 맞게 올린 값과 줄여서 낮춘 값은 통과시킴", { skip }, () => {
  for (const [name, gate] of Object.entries(GATES)) for (const codex of [false, true]) {
    const low = project(gate(2), codex), before = readFileSync(join(low.repo, "scripts/parity-gate.sh"), "utf8"), r = low.run();
    assert.equal(r.rc, 1, `${name}: ${r.out}`);
    assert.match(r.out, /^TEST_FLOOR=2 이 낮음: 3 로 높여도 게이트가 통과함\.[^\n]*\n\| [^\n]*(?:PASS \(5|pass 5)[^]*\n다음 할 일: 검토자를 부르기 전에 [^\n]*test-floor\.mjs"/);
    assert.equal(low.record().how, "low");
    assert.equal(readFileSync(join(low.repo, "scripts/parity-gate.sh"), "utf8"), before, "게이트 파일은 그대로");
    const right = project(gate(5), codex);
    assert.equal(right.run().rc, 0);
    assert.deepEqual([right.record().floor, right.record().how], [5, "right"]);
  }
});

test("그 파일이나 줄이 없거나, 값과 견주지 않거나, 읽을 수 없는 게이트는 막지 않음", { skip }, () => {
  for (const gate of [null, "npm test\n", "# TEST_FLOOR=2\nnpm test\n", 'TEST_FLOOR=$(cat floor.txt)\n']) {
    const p = project(gate), r = p.run();
    assert.deepEqual([r.rc, floorOf(p.repo)], [0, null], r.out);
    assert.match(r.out, /TEST_FLOOR=<수> 줄이 없음/);
  }
  for (const [gate, why] of [["TEST_FLOOR=2\necho 5\n", /센 수를 TEST_FLOOR 와 견주지 않음/], ["TEST_FLOOR=2\nif then\n", /읽지 못함/]]) {
    const p = project(gate), r = p.run();
    assert.equal(r.rc, 0, r.out);
    assert.match(r.out, why);
    assert.equal(p.record().how, "unknown");
  }
});

test("확인 기록은 git 이 보지 못해 Codex ralph 의 게이트 기록을 낡게 하지 않음", { skip }, () => {
  const p = project(GATES["맨 위에서 견줌"](5), true), git = (...args) => spawnSync("git", ["-C", p.repo, ...args], { encoding: "utf8" });
  git("init", "-q");
  const status = () => git("status", "--porcelain", "--untracked-files=all").stdout, before = status();
  assert.match(before, /parity-gate/);
  assert.equal(p.run().rc, 0);
  assert.equal(status(), before);
});

test("잘못 부르면 아무것도 돌리지 않음", () => {
  const p = project(null);
  for (const args of [[p.repo], [join(p.repo, "없는/plans")], [p.plans, "더"], [p.plans, "--before"], [p.plans, "--before", " "], [p.plans, "--after", "npm test"]]) assert.equal(p.run(...args).rc, 2);
});

test("시험 수는 고치기 전과 고친 뒤에 같은 명령의 출력에서 읽음", async () => {
  const p = project(null), git = (...args) => assert.equal(spawnSync("git", ["-C", p.repo, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { env: { ...process.env, GIT_AUTHOR_DATE: "2026-01-02T00:00:00Z", GIT_COMMITTER_DATE: "2026-01-02T00:00:00Z" } }).status, 0);
  // a pipe of Node's loses this in the Codex Linux sandbox, so it says its count to files only; the line stdout leaves open is not joined to it
  put(join(p.repo, "count.mjs"), 'import { fstatSync, readFileSync } from "node:fs";\nconst n = readFileSync("tests.txt", "utf8").trim().split("\\n").length;\nprocess.stdout.write("도는 중");\nif (fstatSync(1).isFile() && fstatSync(2).isFile()) console.error(`# tests ${n}\\n# pass ${n}`);\n');
  const file = join(p.plans, "test-floor/counts.json"), before = (cmd = "node count.mjs") => p.run(p.plans, "--before", cmd), kept = () => JSON.parse(readFileSync(file, "utf8"));
  git("init", "-q");
  git("add", ".");
  git("commit", "-q", "--no-verify", "-m", "앞");
  assert.match(before().out, /검토 기준\(rules-for-review\.md\)을 먼저 씀/);
  assert.ok(!existsSync(file));
  assert.doesNotMatch(p.run().out, /시험 수/, "받은 명령이 없으면 세지 않음");
  await new Promise((done) => { setTimeout(done, 30); });
  put(join(p.plans, "rules-for-review.md"), "기준\n");
  assert.match(before("node -e 0").out, /고치기 전 시험 수: 읽지 못함\(출력에서 시험 수를 적은 요약을 찾지 못함\)/);
  assert.match(before().out, /^고치기 전 시험 수: 5개\(node count\.mjs\)/, "고치기 전이면 다른 명령으로 다시 셀 수 있음");
  await new Promise((done) => { setTimeout(done, 30); });
  put(join(p.repo, "tests.txt"), "a\n".repeat(7));
  assert.match(before().out, /이미 셈: 5개/);
  assert.match(p.run().out, /TEST_FLOOR=<수> 줄이 없음[^\n]*\n지금 시험 수: 7개\(node count\.mjs\)/, "게이트가 없어도 셈");
  assert.deepEqual([kept().before.counts, kept().now.counts], [[5], [7]]);
  assert.deepEqual(readdirSync(dirname(file)).sort(), [".gitignore", "counts.json"], "시험 출력은 남지 않음");
  rmSync(file);
  assert.match(before().out, /고치기 전 시험 수: 읽지 못함\(코드를 고친 뒤에 처음 셈: tests\.txt\)/, "작업 도중의 수를 고치기 전의 수로 적지 않음");
  assert.match(p.run().out, /지금 시험 수: 7개/);
});

test("시험 실행기마다 그 요약의 전체 수만 읽음", () => {
  for (const [text, counts] of [
    ["ℹ tests 12\nℹ suites 2\nℹ pass 11\nℹ fail 1", [12]],
    ["\x1b[34mℹ tests 3\x1b[39m\r\n\x1b[34mℹ suites 0\x1b[39m\r\n\x1b[34mℹ pass 3\x1b[39m\r\n", [3]],
    ["# tests 5\n# pass 5\n# fail 0", [5]],
    ["Test Suites: 2 passed, 2 total\nTests:       1 failed, 2 skipped, 8 passed, 11 total\n", [11]],
    [" Test Files  2 passed (2)\n      Tests  1 failed | 8 passed (9)\n", [9]],
    ["==== 1 failed, 4 passed, 2 skipped, 1 xfailed, 3 warnings in 0.12s ====", [8]],
    ["2 passed, 1 deselected in 0.01s\n", [2]], ["==== no tests ran in 0.01s ====", [0]],
    ["Ran 6 tests in 0.003s\n\nOK\n", [6]],
    ["test result: ok. 3 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out\ntest result: FAILED. 1 passed; 1 failed; 0 ignored;", [4, 2]],
  ]) assert.deepEqual(testCounts(text), { counts }, text);
  for (const text of ["", "....", "tests 12", "ℹ tests 12", "we ran tests 5 times\nall pass 5", "ok  \texample.com/x\t0.01s", "  5 passing (3ms)"]) assert.match(testCounts(text).why, /요약을 찾지 못함/, text);
  assert.match(testCounts("==== 3 passed, 1 error in 0.10s ====").why, /전체 수가 없음/);
  // Codex 의 Linux 샌드박스: node --test 가 시험 5개를 파일 수 2 로 냄(실측). 제 프로세스에서 세는 실행기의 수는 맞음
  const node = "ℹ tests 2\nℹ suites 0\nℹ pass 2", jest = "Tests:       4 passed, 4 total\n";
  assert.match(countsThere(node, () => true).why, /파일 수를 냄[^\n]*승인/);
  assert.match(countsThere(`${jest}${node}`, () => true).why, /파일 수를 냄/);
  assert.deepEqual([countsThere(node, () => false), countsThere(jest, () => true)], [{ counts: [2] }, { counts: [4] }]);
});
