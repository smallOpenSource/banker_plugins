// Tests for seat-verdicts.mjs, run through seat-run.mjs as the skill does. Every run gets a temp home and base folder.
// Run from the repo root: node --test skills/ralph-qa/references/seat-verdicts.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { reportLines } from "./seat-verdicts.mjs";

// git alone on PATH: cleanup asks an opencode it finds there for its sessions.
const WIN = process.platform === "win32";
const GIT = spawnSync(WIN ? "where" : "sh", WIN ? ["git"] : ["-c", "command -v git"], { encoding: "utf8" }).stdout.split(/\r?\n/)[0].trim();
const RUNNER = fileURLToPath(new URL("./seat-run.mjs", import.meta.url));

function world(t) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "rq-verdicts-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = join(dir, "home");
  const base = WIN ? join(home, "Temp") : join(dir, "run");
  mkdirSync(base, { recursive: true, mode: 0o700 });
  const env = { PATH: GIT ? dirname(GIT) : "", HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot || "", TEMP: base, TMP: base, TMPDIR: base, XDG_RUNTIME_DIR: base };
  const run = (...args) => {
    const r = spawnSync(process.execPath, [RUNNER, ...args], { encoding: "utf8", env, timeout: 60000 });
    return { code: r.status, stderr: r.stderr, json: r.stdout ? JSON.parse(r.stdout) : null };
  };
  const folders = () => [base, join(home, ".cache")].flatMap((b) => (existsSync(b) ? readdirSync(b) : []));
  // an internal seat's verdict comes from its answer, saved here as a file of its own
  let n = 0;
  const say = (seat, verdict) => {
    n += 1;
    writeFileSync(join(dir, `answer ${n}.md`), `답 ${n}\nVERDICT: ${verdict}\n`);
    return ["--answer", `${seat}=${join(dir, `answer ${n}.md`)}`];
  };
  const seats = (...v) => INNER.flatMap((s, i) => say(s, v[i]));
  return { base, run, folders, say, seats };
}
const INNER = ["backbone#1(plan)", "backbone#2(critic)", "backbone-si#3(critic)"];

test("the report lines are the verdicts as they were given, over every iteration, with the limit 5 when none was given", (t) => {
  const w = world(t);
  const one = w.run("verdicts", "--iter", "1", ...w.seats("ITERATE", "APPROVE", "ITERATE"));
  assert.equal(one.code, 0, one.stderr);
  const v = one.json.dir;
  w.run("verdicts", "--dir", v, "--iter", "2", ...w.seats("APPROVE", "APPROVE", "APPROVE"));
  const last = w.run("verdicts", "--dir", v);
  const { next, ...rest } = last.json;
  assert.match(next[0], /차례로 부른다/);
  assert.deepEqual(rest, {
    command: "verdicts", ok: true, dir: v,
    seatLines: ["            반복 1 = {backbone#1(plan) ITERATE, backbone#2(critic) APPROVE, backbone-si#3(critic) ITERATE}",
      "            반복 2 = {backbone#1(plan) APPROVE, backbone#2(critic) APPROVE, backbone-si#3(critic) APPROVE}"],
    countLine: "반복: 2/5", problems: [],
  });
  assert.deepEqual(JSON.parse(readFileSync(join(v, "result-verdicts.md"), "utf8")), last.json, "a console that garbles Korean has the file");
});

test("the record outlives the payload folder of each iteration, a day too, and goes with its own cleanup", (t) => {
  const w = world(t);
  const v = w.run("verdicts", "--max", "3", "--iter", "1", ...w.seats("APPROVE", "APPROVE", "APPROVE")).json.dir;
  const old = (Date.now() - 2 * 86400 * 1000) / 1000;
  utimesSync(v, old, old);
  assert.equal(w.run("cleanup", "--dir", w.run("init").json.dir).code, 0);
  assert.equal(w.run("verdicts", "--dir", v).json.countLine, "반복: 1/3");
  assert.equal(w.run("report", "--dir", v, "--runtime", "claude", "--no-gates", "x").code, 0);
  assert.deepEqual(w.run("cleanup", "--dir", v).json, { command: "cleanup", ok: true, removed: v });
  assert.deepEqual(w.folders(), []);
});

test("a seat recorded one at a time counts once all are in; a second value never replaces the first, and both show", (t) => {
  const w = world(t);
  const first = w.run("verdicts", "--iter", "1", ...w.say(INNER[2], "ITERATE")).json;
  assert.match(first.problems.join("\n"), /반복 1 의 내부 좌석이 모자란다\(적은 것 1/);
  w.run("verdicts", "--dir", first.dir, "--iter", "1", ...w.say(INNER[0], "APPROVE"), ...w.say(INNER[1], "APPROVE"));
  const again = w.run("verdicts", "--dir", first.dir, "--iter", "1", ...w.say(INNER[2], "APPROVE")).json;
  assert.match(again.seatLines[0], /backbone-si#3\(critic\) ITERATE\(다시 적은 APPROVE 는 쓰지 않음\)\}$/);
  assert.equal(again.problems.length, 1);
  assert.match(again.problems[0], /다른 판정을 다시 적었다: ITERATE, APPROVE/);
  const same = w.run("verdicts", "--dir", first.dir, "--iter", "1", ...w.say(INNER[0], "APPROVE")).json;
  assert.match(same.seatLines[0], /\{backbone#1\(plan\) APPROVE, /, "the same value again is no conflict");
});

test("a lost seat, a changed lens, an iteration with no record and a run past its limit are named", () => {
  const all = (iter, names) => names.map((seat) => ({ iter, seat, verdict: "APPROVE" }));
  const inner = INNER;
  const lost = reportLines({ max: 5, values: [...all(1, [...inner, "external:codex(critic)"]), ...all(2, inner)] });
  assert.match(lost.seatLines[1], /\} ← 없는 좌석: external:codex\(critic\)$/);
  assert.match(lost.problems.join(), /반복 2 에 앞 반복의 좌석이 없다: external:codex\(critic\)\..*좌석 상실/);
  const lens = reportLines({ max: 5, values: [...all(1, inner), ...all(2, ["backbone#1(critic)", ...inner.slice(1)])] });
  assert.match(lens.seatLines[1], /← 없는 좌석: backbone#1\(plan\)$/);
  const gap = reportLines({ max: 2, values: [...all(1, [...inner, "external:gemini(critic)"]), ...all(3, inner)] });
  assert.deepEqual([gap.seatLines[1].trim(), gap.countLine], ["반복 2 = 기록 없음", "반복: 3/2"]);
  assert.match(gap.problems.join("\n"), /반복 2 의 판정 기록이 없다\n반복 3 에 앞 반복의 좌석이 없다: external:gemini\(critic\)[^\n]*\n돈 횟수\(3\)가 한도\(2\)를 넘었다/);
});

test("an unknown verdict or seat stops with seat-verdict and writes nothing, and a later --max does not move the limit", (t) => {
  const w = world(t);
  for (const seat of ["backbone#1(plan)=PASS", "backbone#1(plan)=approve", "backbone#1(plan)", "critic#1(plan)=APPROVE", "backbone#1=APPROVE", "external:grok(critic)=APPROVE", "backbone#1(a\nb)=APPROVE"]) {
    const r = w.run("verdicts", "--iter", "1", ...w.say(INNER[1], "APPROVE"), "--seat", seat);
    assert.deepEqual([r.code, r.json.stop], [3, "seat-verdict"], seat);
  }
  for (const args of [[], ["--iter", "1"], ["--iter", "0", ...w.seats("APPROVE", "APPROVE", "APPROVE")], w.seats("APPROVE", "APPROVE", "APPROVE")]) {
    assert.equal(w.run("verdicts", ...args).json.stop, "seat-verdict", args.join(" "));
  }
  assert.deepEqual(w.folders(), [], "a refused first call makes no folder");
  const v = w.run("verdicts", "--iter", "1", ...w.seats("APPROVE", "APPROVE", "APPROVE")).json.dir;
  w.run("verdicts", "--dir", v, "--iter", "1", ...w.say("backbone#4(plan)", "ITERATE"), "--seat", "external:codex(critic)=NO");
  const r = w.run("verdicts", "--dir", v, "--max", "1").json;
  assert.doesNotMatch(r.seatLines[0], /backbone#4/, "a refused call wrote none of its seats");
  assert.equal(r.countLine, "반복: 1/5");
  assert.match(r.problems.join(), /--max 1 는 쓰지 않았다/);
  assert.equal(w.run("verdicts", "--dir", w.run("init").json.dir).json.stop, "not-a-run-folder");
});

test("an internal seat's verdict is never typed: --seat takes ERROR for one, and any verdict for an external seat", (t) => {
  const w = world(t);
  for (const verdict of ["APPROVE", "ITERATE", "REJECT"]) {
    const r = w.run("verdicts", "--iter", "1", "--seat", `backbone#2(critic)=${verdict}`);
    assert.deepEqual([r.code, r.json.stop], [3, "seat-verdict"], verdict);
    assert.match(r.json.message, /내부 좌석의 판정은 손으로 적지 않는다\. --answer/);
  }
  const r = w.run("verdicts", "--iter", "1", "--seat", "backbone#2(critic)=ERROR", "--seat", "external:codex(critic)=ITERATE");
  assert.match(r.json.seatLines[0], /backbone#2\(critic\) ERROR, external:codex\(critic\) ITERATE/);
});
