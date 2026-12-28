// Tests for test-floor.mjs: a floor left too low is found by the gate's own count, and no gate is held up for counting in its own way.
// Run: node --test commands/front-qa/test-floor.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { NO_GIT_BASH, gitBash } from "../../scripts/test-fixtures/git-bash.mjs";
import { floorNote, floorOf, main } from "./test-floor.mjs";
import { FILES_ONLY } from "./test-summary.mjs";

const SCRIPT = fileURLToPath(new URL("./test-floor.mjs", import.meta.url));
const base = mkdtempSync(join(tmpdir(), "test-floor-"));
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
const put = (file, text) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
// Claude Code 는 Windows 에서 이 명령을 Git Bash 로 치므로 PATH 에 그 bash 가 먼저 있다. 이 시험이 도는 셸에는 없을 수 있다.
const BASH = gitBash(), skip = BASH ? false : NO_GIT_BASH;
if (BASH && process.platform === "win32") process.env.PATH = `${dirname(BASH)}${delimiter}${process.env.PATH}`;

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
    assert.ok(r.out.trimEnd().endsWith(`되돌리면 완료 보고가 나오지 않는다. 그 검토자에게 ${join(low.plans, "rules-for-review.md")} 의 "TEST_FLOOR 상향" 절을 읽고 지금 코드를 다시 판정하게 한다`), r.out);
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

test("Codex 의 Linux 샌드박스에서 node --test 로 세는 게이트는 맞다고도 낮다고도 하지 않음", { skip }, () => {
  const HEAD_NODE = "TEST_FLOOR=1\n", run = (gate, lost, script = "node --test") => {
    const p = project(HEAD_NODE + gate);
    put(join(p.repo, "package.json"), JSON.stringify({ scripts: { test: script } }));
    put(join(p.repo, "a.test.mjs"), 'import { test } from "node:test";\ntest("a", () => {});\ntest("b", () => {});\n');
    return { ...p, said: main([p.plans], { ...process.env, NODE_TEST_CONTEXT: undefined }, () => lost) };
  };
  const compared = '[ "$n" -ge "$TEST_FLOOR" ]\n', counted = (cmd) => `n=$(${cmd} | sed -n 's/^.* tests \\([0-9]*\\)$/\\1/p')\n${compared}`;
  for (const cmd of ["node --test", "npm test"]) {
    const { said: [text, status], plans, repo, record } = run(counted(cmd), true);
    assert.equal(status, 0, text);
    assert.ok(text.includes(`확인하지 못함: ${FILES_ONLY}. 막지 않음. 명령: node "`) && text.endsWith("TEST_FLOOR 를 이 샌드박스에서 나온 수로 바꾸지 않음"), text);
    assert.deepEqual([record().how, floorNote(repo, plans)], ["unknown", FILES_ONLY]);
  }
  assert.equal(run(counted("node --test"), false).said[1], 1, "그 샌드박스가 아니면 전처럼 낮은 값을 찾음");
  assert.equal(run(`n=$(node -e 'console.log(2)')\n${compared}`, true).said[1], 1, "다른 것으로 세면 그 안에서도 찾음");
});
