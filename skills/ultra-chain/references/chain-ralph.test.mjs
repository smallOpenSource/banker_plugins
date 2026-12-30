// Tests for the hold on an open ralph (chain-ralph.mjs, checkRalph of the ledger, chain-final.mjs), over real runs of
// ralph-state.mjs. Run from the repo root: node --test skills/ultra-chain/references/chain-ralph.test.mjs
import { test, after } from "node:test";
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const at = (name) => fileURLToPath(new URL(name, import.meta.url));
const [CHAIN, RALPH] = [at("../"), at("../../../codex/skills/ralph/")];
const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "chain ralph 시험-")));
after(() => rmSync(tmp, { recursive: true, force: true }));
const [ME, OTHER] = ["9f8b5925-a82c-40e3-9934-af4ced8ff034", "9f8b5925-a82c-40e3-9934-af4ced8ff035"];
const WIN = process.platform === "win32";
const CLEAN = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|CODEX|BANKER|OMC|XDG)_/.test(k)));
const NOW = () => new Date().toISOString();
const SEATS = [1, 2, 3].map((i) => ({ id: `critic#${i}`, verdict: "APPROVE" }));
const BEFORE = { build: ["preflight", "research", "interview", "plan", "mock"], qa: ["preflight", "research", "interview", "plan", "mock", "build"], end: ["preflight", "research", "interview", "plan", "mock", "build", "qa", "visual", "trace", "share"] };
let seq = 0;

/** A chain in a repository of its own that has all it needs for the end of `stage`. */
function chain(stage, { runtime = "codex", skill = CHAIN, ralph = RALPH } = {}) {
  const root = join(tmp, `c${++seq}`), [repo, home, temp] = ["repo", "home", "temp"].map((d) => join(root, d));
  for (const d of [repo, home, temp]) mkdirSync(d, { recursive: true, mode: 0o700 });
  const env = { ...CLEAN, HOME: home, USERPROFILE: home, TMPDIR: temp, TEMP: temp, TMP: temp, GIT_CONFIG_NOSYSTEM: "1",
    ...(runtime === "codex" ? { CODEX_THREAD_ID: ME, CODEX_HOME: join(root, "codex") } : { CLAUDE_CODE_SESSION_ID: ME, CLAUDE_CONFIG_DIR: join(root, "claude") }) };
  const git = (...args) => spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@localhost", ...args], { env });
  git("init", "-q");
  writeFileSync(join(repo, "a.txt"), "one\n");
  git("add", ".");
  git("commit", "-q", "-m", "first");
  const c = { root, repo, env, skill, ralph };
  c.node = (file, args, more = {}) => spawnSync(process.execPath, [file, ...args], { cwd: repo, encoding: "utf8", env: { ...env, ...more } });
  c.ledger = (...args) => c.node(join(skill, "references", "chain-ledger.mjs"), args);
  c.final = () => c.node(join(skill, "references", "chain-final.mjs"), [c.dir]);
  const made = c.ledger("init", "--base", runtime === "codex" ? ".omx/ultra-chain" : ".omc/ultra-chain", "--runtime", runtime, "--exclude", "--auto");
  assert.equal(made.status, 0, made.stderr);
  c.dir = JSON.parse(made.stdout).dir;
  c.events = () => readFileSync(join(c.dir, "events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  c.write = (...events) => appendFileSync(join(c.dir, "events.jsonl"), events.map((e) => `${JSON.stringify({ t: NOW(), ...e })}\n`).join(""));
  c.done = (id = stage) => c.ledger("event", c.dir, "--stage", id, "--status", "done", "--summary", "x");
  c.write(...BEFORE[stage].flatMap((id) => [{ stage: id, status: "started" }, { stage: id, status: "done", summary: "x" }]));
  if (stage === "build") {
    writeFileSync(join(c.dir, "05-baseline.md"), "x\n");
    c.write({ stage, status: "started" }, { stage, status: "note", verdict: { by: "ralph-reviewer", result: "APPROVE" } }, { stage, status: "note", round: 1, verdict: { by: "critic", result: "APPROVE", seats: SEATS } });
  }
  if (stage === "qa") {
    mkdirSync(join(c.dir, "qa"), { recursive: true });
    writeFileSync(join(c.dir, "qa", "ralph-qa-r1.md"), "x\n");
    c.write({ stage, status: "started" }, { stage, status: "note", round: 1, verdict: { by: "ralph-qa", result: "APPROVE", seats: SEATS.map((s, i) => ({ ...s, id: `claude#${i + 1}` })) }, tests: [{ where: "local:tests", os: "linux", status: "pass", tests: 1, pass: 1, fail: 0 }] , declared: { file: "qa/ralph-qa-r1.md", round: 1, result: "APPROVE", text: "x" } });
  }
  return c;
}

/** ralph opened again to put right what a critic found, and left before its reviewer's word: `state` runs its commands. */
function reopened(c, { session = ME, repo = c.repo } = {}) {
  const script = (name) => join(c.ralph, "scripts", name), as = { CODEX_THREAD_ID: session };
  const folder = JSON.parse(c.node(script("gate-evidence.mjs"), ["init", "--cwd", repo], as).stdout).dir;
  const state = (command, ...args) => { const r = c.node(script("ralph-state.mjs"), [command, "--dir", folder, ...args], as); return { code: r.status, json: r.stdout ? JSON.parse(r.stdout) : null, err: r.stderr }; };
  const begun = state("start", "--cwd", repo, "--task", "오류 문구를 목업에 맞춤", "--no-gates", "시험이 없는 문서 저장소", "--no-deslop");
  assert.equal(begun.code, 0, begun.err);
  writeFileSync(join(repo, "a.txt"), "two\n");
  assert.equal(state("next").code, 0);
  const approve = () => state("verdict", "--cwd", repo, "--by", "reviewer-1", "--verdict", "APPROVE", "--fingerprint", state("check", "--cwd", repo).json.fingerprint, "--note", "고친 문구를 확인함");
  return { folder, state, finish: () => { approve(); return state("done", "--cwd", repo); } };
}
const slash = (p) => (WIN ? p.replaceAll("\\", "/") : p);
/** The command `name` as the text gives it, run as it stands. */
function typed(c, text, name) {
  const line = new RegExp(`\`node "([^"]+)" ${name} ([^\`]+)\``).exec(text);
  assert.ok(line, `${name} in: ${text}`);
  return c.node(line[1], [name, ...[...line[2].matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2])]);
}

for (const stage of ["build", "qa"]) {
  test(`${stage}: with the ralph opened again and no word of its reviewer, done is not taken; after ralph's own done it is`, () => {
    const c = chain(stage), ralph = reopened(c), count = c.events().length;
    const r = c.done();
    assert.equal(r.status, 2, r.stdout);
    assert.match(r.stderr, new RegExp(`${stage} 의 done 을 기록할 수 없습니다\\. ralph 를 끝내지 않았습니다`));
    assert.ok(r.stderr.includes(slash(ralph.folder)), r.stderr);
    assert.equal(c.events().length, count, "nothing is written");
    assert.match(JSON.parse(c.ledger("show", c.dir).stdout).now, /banker ralph 가 아직 active 임[^]* verdict [^]* done /, "show says it before the record is tried");
    assert.equal(JSON.parse(typed(c, r.stderr, "check").stdout).ok, false, "the command runs as it is given");
    assert.equal(typed(c, r.stderr, "done").status, 1, "ralph itself wants the reviewer");
    assert.equal(ralph.finish().code, 0);
    assert.equal(c.done().status, 0);
  });
}

test("build: an open ralph comes before the next round of the critics", () => {
  const c = chain("build");
  c.write({ stage: "build", status: "note", round: 2, verdict: { by: "critic", result: "ITERATE", seats: SEATS.map((s) => ({ ...s, verdict: "ITERATE" })) } });
  const now = () => JSON.parse(c.ledger("show", c.dir).stdout).now;
  assert.match(now(), /critic 좌석 3개를 새로 띄워/);
  const ralph = reopened(c);
  assert.match(now(), /banker ralph 가 아직 active 임/);
  assert.doesNotMatch(now(), /critic 좌석/);
  ralph.finish();
  assert.match(now(), /critic 좌석 3개를 새로 띄워/);
});

test("build: a ralph that has ended is recorded, not begun again; begun anew only for what changed or was turned down after it", () => {
  const c = chain("build"), kept = c.events().filter((e) => !e.verdict), now = () => JSON.parse(c.ledger("show", c.dir).stdout).now;
  writeFileSync(join(c.dir, "events.jsonl"), kept.map((e) => `${JSON.stringify(e)}\n`).join(""));
  const sessions = join(c.root, "codex", "sessions", "2026", "12", "30"), begins = /ralph-state\.mjs" start --dir "<g>"/;
  mkdirSync(sessions, { recursive: true });
  writeFileSync(join(sessions, `rollout-2026-12-30T13-19-29-${ME}.jsonl`), `${JSON.stringify({ timestamp: NOW(), type: "response_item", payload: { type: "function_call", name: "exec_command", call_id: "r", arguments: JSON.stringify({ cmd: "cat /x/skills/banker-ralph/SKILL.md" }) } })}\n`);
  assert.match(now(), begins, "none was begun");
  const ralph = reopened(c);
  assert.match(now(), /banker ralph 가 아직 active 임/);
  assert.equal(ralph.finish().code, 0);
  const text = now();
  assert.ok(text.includes(`done 으로 끝났음(게이트 폴더 ${slash(ralph.folder)}, 반복 1). 새로 시작하지 않고`), text);
  assert.doesNotMatch(text, begins);
  writeFileSync(join(c.repo, "a.txt"), "three\n");
  assert.match(now(), /그 뒤 작업 트리가 바뀜\. 커밋이나 git add 만 했으면 새로 시작하지 않고 [^\n]*\. 파일의 내용을 고쳤으면 [^\n]*start --dir "<g>"/);
  writeFileSync(join(c.repo, "a.txt"), "two\n");
  const [, file, event] = /파일 도구로 `([^`]+)` 에 (\{.*\}) 를 쓴 뒤/.exec(text);
  assert.deepEqual(JSON.parse(event).verdict, { by: "ralph-reviewer", result: "APPROVE", note: "reviewer-1(반복 1): 고친 문구를 확인함" });
  c.write({ stage: "build", status: "note", verdict: { by: "ralph-reviewer", result: "ITERATE" } });
  assert.match(now(), begins, "turned down after it had ended");
  writeFileSync(join(c.dir, "events.jsonl"), kept.map((e) => `${JSON.stringify(e)}\n`).join(""));
  writeFileSync(file, event);
  const line = /`node "([^"]+)" event ([^`]+)`/.exec(text), r = c.node(line[1], ["event", ...[...line[2].matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2])]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(JSON.parse(r.stdout).now, /critic 좌석 3개를 새로 띄워/);
});

test("the finished text waits for an open ralph: to be finished after the last stage, to be stopped in a stopped chain", () => {
  const c = chain("end"), ralph = reopened(c), r = c.final();
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^아직 보내지 않음: [^]* check [^]*chain-final\.mjs/);
  assert.doesNotMatch(r.stdout, /\[보낼 글\]/);
  assert.ok(!existsSync(join(c.dir, "final.md")));
  assert.equal(ralph.finish().code, 0);
  assert.match(c.final().stdout, /\[보낼 글\]\n완료/);

  const halted = chain("build");
  reopened(halted);
  halted.write({ stage: "build", status: "stopped", reason: "좌석 루프 한도" });
  const told = halted.final();
  assert.equal(told.status, 1);
  assert.match(told.stdout, /연쇄가 멈췄으니 ralph 도 멈춤/);
  assert.doesNotMatch(told.stdout, / (check|verdict|done) --dir/, "no file changes after a stop");
  assert.equal(typed(halted, told.stdout.replace("<연쇄가 멈춘 까닭>", "critic 좌석 루프가 한도까지 승인하지 않음"), "stop").status, 0);
  assert.equal(halted.final().status, 0);
});

test("a running chain asked for its text is told of the open ralph once, with its next step", () => {
  const c = chain("build"), ralph = reopened(c), r = c.final();
  assert.equal(r.status, 1);
  assert.equal(r.stdout.split("banker ralph 가 아직 active 임").length, 2, r.stdout);
  assert.ok(r.stdout.includes(slash(ralph.folder)));
});

test("nothing is held without a ralph, by one that was stopped, by another session's, another repository's, or a record that cannot be read", () => {
  const free = {
    none: () => {},
    stopped: (c) => assert.equal(reopened(c).state("stop", "--reason", "사용자 결정이 필요함").code, 0),
    "another session": (c) => reopened(c, { session: OTHER }),
    "another repository": (c) => {
      const repo = join(c.root, "other");
      cpSync(c.repo, repo, { recursive: true });
      reopened(c, { repo });
    },
    unreadable: (c) => writeFileSync(join(reopened(c).folder, "ralph.md"), "{ 깨진 기록"),
    "no session id": (c) => { reopened(c); delete c.env.CODEX_THREAD_ID; },
  };
  for (const [name, left] of Object.entries(free)) {
    const c = chain("build");
    left(c);
    const r = c.done();
    assert.equal(r.status, 0, `${name}: ${r.stderr}`);
    assert.match(c.final().stdout, /\[보낼 글\]/, `${name}: the text`);
  }
});

test("ralph's file is found as npm and as the plugin install the skills; a broken or absent one holds nothing", () => {
  const layouts = { npm: ["banker-ultra-chain", "banker-ralph"], plugin: ["skills/ultra-chain", "codex/skills/ralph"] };
  for (const [name, [chainAt, ralphAt]] of Object.entries(layouts)) {
    const root = join(tmp, `설치 ${name}`), skill = join(root, chainAt), ralph = join(root, ralphAt);
    cpSync(CHAIN, skill, { recursive: true });
    cpSync(RALPH, ralph, { recursive: true });
    const c = chain("build", { skill, ralph });
    reopened(c);
    const r = c.done();
    assert.equal(r.status, 2, name);
    assert.ok(r.stderr.includes(`"${slash(join(ralph, "scripts", "ralph-state.mjs"))}" check`), r.stderr);
    writeFileSync(join(ralph, "scripts", "ralph-state.mjs"), "export const = broken;\n");
    assert.equal(c.done().status, 0, `${name}: a file that does not load`);
    rmSync(ralph, { recursive: true });
    const bare = chain("build", { skill });
    reopened(bare);
    assert.equal(bare.done().status, 0, `${name}: no such skill`);
  }
});

test("Claude Code: done waits for OMC's ralph to be turned off, twice at most", () => {
  for (const stage of ["build", "qa"]) {
    const c = chain(stage, { runtime: "claude" }), file = join(c.repo, ".omc", "state", "sessions", ME, "ralph-state.json");
    const ralph = (active) => { mkdirSync(join(file, ".."), { recursive: true }); writeFileSync(file, JSON.stringify({ active, started_at: NOW(), session_id: ME })); };
    ralph(true);
    for (let i = 0; i < 2; i++) {
      const r = c.done();
      assert.equal(r.status, 2, stage);
      assert.match(r.stderr, new RegExp(`state_clear\` 를 \\{"mode": "ralph", "session_id": "${ME}"\\}`));
    }
    assert.equal(c.done().status, 0, "a tool that cannot turn it off does not hold the chain for ever");
    const off = chain(stage, { runtime: "claude" });
    assert.equal(off.done().status, 0, "no ralph");
  }
});
