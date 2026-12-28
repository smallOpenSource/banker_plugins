// Tests for test-floor.mjs: a floor left too low is found by the gate's own count, and no gate is held up for counting in its own way.
// Run: node --test commands/front-qa/test-floor.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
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
  for (const args of [[p.repo], [join(p.repo, "없는/plans")], [p.plans, "더"]]) assert.equal(p.run(...args).rc, 2);
});
