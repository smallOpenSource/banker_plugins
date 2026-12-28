// Tests for run-cost.mjs: who is asked for the cost limit, what is handed to ralph, and the report's line.
// Run: node --test commands/front-qa/run-cost.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./run-cost.mjs", import.meta.url));
const base = mkdtempSync(join(tmpdir(), "run-cost-"));
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
const put = (file, text) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };

// 가짜 omc. 명령이 없는 판은 5.30.0 배포본처럼 --help 에 전체 도움말을 내고, 없으면 Claude 를 띄운다(여기서는 표시만 남김).
const OMC = `const a = process.argv.slice(2), fs = require("fs"), has = process.env.HAS_BUDGET === "1", help = a.includes("--help");
if (!has) { if (help) console.log("Usage: omc [options] [command]"); else fs.writeFileSync(process.env.LAUNCHED, a.join(" ")); }
else if (help) console.log("Usage: omc budget usd [options] <amount>");
else if (!fs.existsSync(".omc/state/on")) { console.error("omc budget: no active unattended run in session s: start ralph, autopilot, team, ultragoal or graph first"); process.exitCode = 2; }
else console.log(JSON.stringify({ ok: true, usd: Number(a[2]) }, null, 2));
`;
let count = 0;
/** 저장소 하나와 그 세션이 보는 OMC. asks: ralph 가 한도를 묻는 판인지, budget: omc 에 그 명령이 있는지. */
function session({ asks = true, budget = true, entry = "cli" } = {}) {
  const home = join(base, `p${count++}`), repo = join(home, "저장소"), plugin = join(home, "omc"), bin = join(plugin, "bin"), launched = join(home, "launched");
  mkdirSync(repo, { recursive: true });
  put(join(bin, "omc.js"), OMC);
  put(join(bin, "omc"), `#!/bin/sh\nexec "${process.execPath}" "${join(bin, "omc.js")}" "$@"\n`);
  put(join(bin, "omc.cmd"), `@"${process.execPath}" "%~dp0omc.js" %*\r\n`);
  chmodSync(join(bin, "omc"), 0o755);
  if (asks !== null) put(join(plugin, "skills/ralph/SKILL.md"), asks ? "<Run_Cost_Limit>\nask\n</Run_Cost_Limit>\n" : "ralph\n");
  // 이 PC 에 깔린 다른 omc 가 끼지 않게 시스템 폴더만 둠
  const system = process.platform === "win32" ? [join(process.env.SystemRoot, "System32")] : ["/usr/bin", "/bin"];
  const { Path, PATH, ...rest } = process.env, env = { ...rest, PATH: [bin, ...system].join(delimiter), HAS_BUDGET: budget ? "1" : "0", LAUNCHED: launched, CLAUDE_CONFIG_DIR: join(home, "claude"), CLAUDE_CODE_SESSION_ID: "session-1", CLAUDE_CODE_ENTRYPOINT: entry };
  const run = (command, args = [], more = {}) => { const r = spawnSync(process.execPath, [SCRIPT, command, repo, ...args], { encoding: "utf8", env: { ...env, ...more }, cwd: base }); return { rc: r.status, out: r.stdout + r.stderr }; };
  const start = (tool, ...more) => run("start", ["--question-tool", tool, ...more]);
  return { run, start, line: (more) => run("line", [], more).out.trim(), on: () => put(join(repo, ".omc/state/on"), ""), launched: () => existsSync(launched) && readFileSync(launched, "utf8") };
}
const ASKED = /^아직 정해지지 않음\.[^\n]*\n\[물을 글\]\n[^\n]*USD 로[^\n]*한도에 닿으면 새 작업을 멈춥니다\. 계획과 QA 단계에는 걸리지 않습니다\.\n/;
const HANDED = /ralph 의 인자 끝에 글자 그대로 붙일 줄:\n(비용 한도: [^\n]+)\n$/;

test("답할 수 있는 사용자가 있으면 묻고, 질문 도구가 없어도 SDK 실행이 아니면 글로 묻게 함", () => {
  for (const [entry, tool] of [["cli", "yes"], ["sdk-ts", "yes"], ["cli", "no"], ["claude-vscode", "no"], ["", "no"]]) {
    const r = session({ entry }).start(tool);
    assert.equal(r.rc, 1, `${entry} ${tool}`);
    assert.match(r.out, ASKED);
    assert.match(r.out, /`AskUserQuestion` 이 없으면 글로 묻는다/);
  }
  const s = session();
  s.start("yes");
  assert.equal(s.line(), "비용 한도: 사용자의 답 없이 한도 없이 진행함", "묻고 답을 받지 않았으면 그렇게 적음");
});

test("claude -p 처럼 답할 사용자가 없으면 묻지 않고, 그 사실을 ralph 와 보고에 적음", () => {
  const s = session({ entry: "sdk-cli" }), r = s.start("no");
  assert.equal(r.rc, 0, r.out);
  assert.match(HANDED.exec(r.out)[1], /headless run, no user can answer[^\n]*건너뛰고 한도 없이 진행한다/);
  assert.equal(s.line(), "비용 한도: 답할 사용자가 없는 실행이라 묻지 않고 한도 없이 진행함");
  assert.equal(s.line({ CLAUDE_CODE_SESSION_ID: "session-2" }), "비용 한도: 사용자의 답 없이 한도 없이 진행함", "다른 세션의 답은 쓰지 않음");
  const auto = session();
  assert.equal(auto.run("start", ["--auto"]).rc, 0);
  assert.match(auto.line(), /--auto 라 묻지 않고/);
});

test("사용자가 이미 말했으면 묻지 않고, 그 말을 보고에 남김", () => {
  for (const answer of ["없음", "한도 없음", "none"]) {
    const s = session(), r = s.start("yes", "--answer", answer, "--said", "한도 없이 해 주세요");
    assert.equal(r.rc, 0, r.out);
    assert.match(HANDED.exec(r.out)[1], /한도 없이 하라고 이미 답했다\. Run_Cost_Limit 의 물음을 다시 묻지 않는다/);
    assert.equal(s.line(), '비용 한도: 사용자의 답("한도 없이 해 주세요")대로 한도 없이 진행함');
  }
  const s = session(), r = s.start("yes", "--answer", "$2.5", "--said", "2.5달러까지");
  assert.match(HANDED.exec(r.out)[1], /2\.5 USD 로 이미 답했다\.[^\n]*run-cost\.mjs" set "[^\n]*저장소"` 를 돌린다\. `omc budget usd` 를 직접 부르지 않는다[^\n]*한도에 닿아[^\n]*cancel/);
  assert.match(s.line(), /OMC 에 걸지 못하고 한도 없이 진행함\(걸지 않음\)$/, "걸기 전에는 걸었다고 하지 않음");
});

test("금액은 ralph 가 켜진 뒤에 걸고, 걸렸을 때만 걸었다고 적음", () => {
  const s = session();
  s.start("yes", "--answer", "5", "--said", "5달러");
  const early = s.run("set");
  assert.equal(early.rc, 1);
  assert.match(early.out, /^걸지 못함: omc budget: no active unattended run[^\n]*\n다음 할 일: ralph 의 상태 파일이 켜진 뒤 같은 명령을 다시/);
  assert.match(s.line(), /사용자가 5 USD 로 답했으나\("5달러"\) OMC 에 걸지 못하고 한도 없이 진행함\(omc budget: no active/);
  s.on();
  assert.match(s.run("set").out, /^한도를 걺: 5 USD\n/);
  assert.equal(s.line(), '비용 한도: 사용자의 답("5달러")대로 구현 단계에 5 USD 를 OMC 에 걺');
  const free = session();
  free.start("yes", "--answer", "없음", "--said", "없음");
  assert.deepEqual([free.run("set").rc, free.launched()], [0, false]);
});

test("omc 에 한도 명령이 없으면 부르지 않고 사용자에게 알리며, 묻지 않는 옛 OMC 에서는 묻지 않음", () => {
  const s = session({ budget: false });
  assert.match(s.start("yes").out, /"한도 없음" 으로 답하시면 됩니다\. 다만 지금 깔린 `omc` 에는 한도를 거는 명령이 없어, 금액을 정해도 저절로 멈추지 않습니다\./, "5.30.0 배포본: ralph 는 묻는데 명령이 없음");
  const r = s.start("yes", "--answer", "5", "--said", "5달러");
  assert.equal(r.rc, 0);
  assert.match(r.out, /^정해짐: 5 USD\("5달러"\)\n지금 할 일: 진행 글로 사용자에게 바로 알리고 이어 감: [^\n]*저절로 멈추지 않음\n/);
  assert.equal(s.run("set").rc, 0);
  assert.match(s.line(), /걸지 못하고 한도 없이 진행함\(깔린 `omc` 에 한도를 거는 명령/);
  const old = session({ budget: false, asks: false }), none = old.start("yes");
  assert.equal(none.rc, 0, none.out);
  assert.match(none.out, /ralph 의 인자에 붙일 줄은 없음/);
  assert.equal(old.line(), "비용 한도: 이 OMC 에는 한도가 없어 묻지 않음");
  assert.equal(session({ asks: null, budget: false }).start("yes").rc, 1, "OMC 를 찾지 못하면 물음");
  assert.deepEqual([s.launched(), old.launched()], [false, false], "모르는 명령으로 Claude 를 띄우지 않음");
});

test("처음부터 말한 금액을 걸 수 없으면 구현 전에 한 번 알리고 물음. 답할 사용자가 없거나 --auto 면 묻지 않고 적음", () => {
  const amount = ["--answer", "$5", "--said", "5달러 안에서"], s = session({ budget: false }), first = s.start("yes", ...amount);
  assert.equal(first.rc, 1);
  assert.match(first.out, /\[물을 글\]\n비용 한도로 5 USD 를 말씀하셨지만\("5달러 안에서"\)[^\n]*저절로 멈추지 않습니다\.[^\n]*여기서 멈출까요\?\n\[물을 글 끝\]\n진행하라는 답이면: [^\n]* --answer 5 --said/);
  assert.equal(s.start("yes", "--answer", "5", "--said", "진행").rc, 0, "알린 뒤의 답은 받음");
  assert.match(s.line(), /사용자가 5 USD 로 답했으나\("진행"\) OMC 에 걸지 못하고/);
  assert.equal(session().start("yes", ...amount).rc, 0, "걸 수 있으면 묻지 않음");
  for (const [entry, tool, more] of [["sdk-cli", "no", []], ["cli", "yes", ["--auto"]]]) {
    const quiet = session({ budget: false, entry });
    assert.equal(quiet.start(tool, ...amount, ...more).rc, 0);
    assert.match(quiet.line(), /사용자가 5 USD 로 답했으나\("5달러 안에서"\) OMC 에 걸지 못하고/, "말한 금액을 버리지 않음");
  }
});

test("잘못 부르면 아무것도 정하지 않음", () => {
  const s = session();
  for (const args of [[], ["--question-tool", "maybe"], ["--question-tool", "yes", "--answer", "5"], ["--question-tool", "yes", "--answer", "적당히", "--said", "적당히"], ["--question-tool", "yes", "--said", "5"], ["--question-tool", "yes", "--answer", "5;ls", "--said", "5"]]) assert.equal(s.run("start", args).rc, 2, args.join(" "));
  assert.equal(s.run("start", ["--auto"], { CLAUDE_CODE_SESSION_ID: "" }).rc, 2, "Codex 에서는 쓰지 않음");
  assert.equal(s.line(), "비용 한도: 사용자의 답 없이 한도 없이 진행함");
});
