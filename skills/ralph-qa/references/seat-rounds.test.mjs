// Tests for the rounds no record holds (seat-verdicts.mjs's leftOut, forgotten and dropRound), through seat-run.mjs: a run
// removed its fourth round with nothing written down, and its report told of four rounds and three approvals.
// Run from the repo root: node --test skills/ralph-qa/references/seat-rounds.test.mjs
import { strict as assert } from "node:assert";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { world } from "../../../scripts/test-fixtures/seat-world.mjs";

const PARENT = "01a2c102-1143-7f50-9b0b-0659ac681df3";
const [A, I] = ["APPROVE", "ITERATE"];
const slash = (p) => p.replace(/\\/g, "/");
const words = (command) => [...command.matchAll(/'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2]);

// One runtime's session in a world: its ids, and a seat's record as that runtime keeps it.
const RUNTIMES = {
  claude(t) {
    const w = world(t);
    w.session("claude-haiku-5-5");
    let n = 0;
    return { w, runtime: "claude", env: { CLAUDE_CODE_SESSION_ID: "s1" }, seat: (_d, s, text, more) => w.claude(`round${String((n += 1)).padStart(4, "0")}`, s.prompt, [text], more) };
  },
  codex(t) {
    const w = world(t);
    w.codex(PARENT, null, null, ["세션"]);
    let n = 0;
    return { w, runtime: "codex", env: { CODEX_THREAD_ID: PARENT }, seat: (d, s, text, more) => {
      n += 1;
      w.codex(`01a2c102-${1000 + n}-7f50-9b0b-0659ac681df3`, PARENT, `/root/seat_${n}`, [text], { opened: [`cat ${join(d, slash(s.prompt).split("/").pop().replace(/\.md.*$/s, ".md"))}`], ...more });
    } };
  },
};
const each = (name, body) => Object.entries(RUNTIMES).forEach(([runtime, make]) => test(`${name}: ${runtime}`, (t) => body(make(t))));

const tools = (x) => ({
  run: (...args) => x.w.run(args, x.env),
  call: (command, ...more) => x.w.run([...words(command).slice(2), ...more], x.env),
  // a round up to its seats' answers; no answer for a seat whose verdict is null
  round: (id, verdicts, v) => {
    const p = x.w.prepare(["--no-gates", "x", ...(v ? ["--verdicts", v] : [])], { id, env: x.env });
    if (p.code === 0) p.json.seats.forEach((s, i) => verdicts[i] && x.seat(p.d, s, `${id} 의 답 ${i}\nVERDICT: ${verdicts[i]}`));
    return p;
  },
});

each("five rounds, the fourth not written down: neither cleanup nor the next prepare goes on, and the report has all five", (x) => {
  const { run, call, round } = tools(x);
  let v;
  for (const [k, said] of [[1, [I, A, A]], [2, [A, I, A]], [3, [A, A, I]]]) {
    const p = round(`round000${k}`, said, v);
    v = call(p.json.next[1]).json.dir;
    assert.equal(run("cleanup", "--dir", p.d).code, 0, `round ${k}, in its order`);
  }
  const four = round("round0004", [A, A, I], v);
  const held = run("cleanup", "--dir", four.d);
  assert.deepEqual([held.code, held.json.ok, held.json.stop, existsSync(join(four.d, "raw.md"))], [3, false, "round-not-recorded", true]);
  assert.match(held.json.message, /backbone#1\(plan\) APPROVE, backbone#2\(critic\) APPROVE, backbone-si#3\(critic\) ITERATE/);
  assert.doesNotMatch(held.json.message, /판정한 것이 없다/);
  assert.equal(held.json.next[1], four.json.next[1], "the command prepare gave");
  assert.equal(run("cleanup", "--dir", four.d, "--force").json.stop, "round-not-recorded", "--force is for a send that runs");
  const five = round("round0005", [A, A, A], v);
  assert.deepEqual([five.code, five.json.stop, five.json.next], [3, "round-not-recorded", held.json.next]);
  assert.equal(call(held.json.next[1]).json.countLine, "반복: 4/5");
  assert.equal(run("cleanup", "--dir", four.d).json.message, undefined);
  const last = round("round0006", [A, A, A], v);
  assert.match(readFileSync(join(last.d, "si-seat.md"), "utf8"), /앞 반복\(4\)에 이 좌석이 낸 답의 원문이다/);
  call(last.json.next[1]);
  assert.equal(run("cleanup", "--dir", last.d).code, 0);
  const { text } = run("report", "--dir", v, "--runtime", x.runtime, "--no-gates", "x").json;
  assert.ok(text.includes("반복: 5/5") && text.some((l) => l.includes("반복 4 = {backbone#1(plan) APPROVE, backbone#2(critic) APPROVE, backbone-si#3(critic) ITERATE}")), text.join("\n"));
  assert.ok(!text.some((l) => l.includes("버린 회차")));
});

each("a round given up by --drop is in the report with its verdicts, a first one too, and never counts as a round", (x) => {
  const { run, call, round } = tools(x);
  const first = round("round0001", [A, I, null]);
  for (const why of ["", " ", "없음", "<까닭>", "a\nb"]) assert.equal(run("cleanup", "--dir", first.d, "--drop", why).code, 2, why);
  assert.ok(existsSync(first.d));
  const gone = run("cleanup", "--dir", first.d, "--drop", "기준 커밋이 틀림").json;
  assert.deepEqual([gone.ok, existsSync(first.d)], [true, false]);
  const v = gone.verdicts;
  assert.ok(gone.next[0].includes(`--verdicts '${v}'`));
  assert.equal(run("cleanup", "--dir", v).json.stop, "not-reported", "no report tells of it yet");
  const one = round("round0002", [A, A, A], v);
  assert.ok(one.json.next[1].includes(`--dir '${slash(v)}' --iter 1 `) && one.json.next[0].includes("--max <n>"), one.json.next.join("\n"));
  const noted = call(one.json.next[1], "--max", "3").json;
  assert.equal(noted.countLine, "반복: 1/3", "the limit the user gave still counts");
  assert.equal(run("cleanup", "--dir", one.d, "--drop", "마음에 들지 않음").json.verdicts, undefined, "a round on record stays on it");
  const two = round("round0003", [null, null, null], v);
  assert.equal(run("cleanup", "--dir", two.d, "--drop", "좌석을 띄우지 못함").json.verdicts, v);
  const { text, end } = run("report", "--dir", v, "--runtime", x.runtime, "--no-gates", "x").json;
  assert.match(end, /^APPROVE/);
  assert.ok(text.includes("반복: 1/3"));
  assert.ok(text.includes("알림: 버린 회차 2회(반복 수와 정족수에 세지 않음): 반복 0 뒤 {backbone#1(plan) APPROVE, backbone#2(critic) ITERATE, backbone-si#3(critic) 답 없음} 까닭: 기준 커밋이 틀림"
    + " / 반복 1 뒤 {backbone#1(plan) 답 없음, backbone#2(critic) 답 없음, backbone-si#3(critic) 답 없음} 까닭: 좌석을 띄우지 못함"), text.join("\n"));
  assert.equal(run("cleanup", "--dir", v).code, 0);
});

each("a round without an answer goes as before: no seat started, seats still at work, and agents told of raw.md alone", (x) => {
  const { run, round } = tools(x);
  const none = round("round0001", [null, null, null]);
  assert.match(run("cleanup", "--dir", none.d).json.message, /좌석이 판정한 것이 없다/);
  const busy = round("round0002", [null, null, null]);
  busy.json.seats.forEach((s) => x.seat(busy.d, s, "", { working: true }));
  assert.equal(run("cleanup", "--dir", busy.d).code, 0);
  // ultra-chain's critic seats: raw.md is all they get of this folder, and its ledger holds their verdicts
  const chain = round("round0003", [null, null, null]);
  const raw = join(chain.d, "raw.md");
  if (x.runtime === "claude") x.w.claude("critic01", `critic#1 1회차\n${raw} 를 읽어라`, ["VERDICT: ITERATE"]);
  else x.w.codex("01a2c102-2222-7f50-9b0b-0659ac681df3", PARENT, "/root/critic_1_r1", ["VERDICT: ITERATE"], { opened: [`cat ${raw}`] });
  assert.equal(x.w.prepare([], { id: "round0004", env: x.env }).code, 0, "the next round is not held up");
  const r = run("cleanup", "--dir", chain.d);
  assert.deepEqual([r.code, existsSync(chain.d)], [0, false]);
  assert.match(r.json.message, /판정했는지 확인하지 못했다/, "an agent told of the folder has answered");
});

test("a folder that stayed after its round was given up is not held up again, nor given up twice", (t) => {
  const { run, round } = tools(RUNTIMES.claude(t));
  const { d } = round("round0001", [A, I, A]);
  const copy = `${d}-copy`;
  const back = () => cpSync(copy, d, { recursive: true, preserveTimestamps: true });
  cpSync(d, copy, { recursive: true, preserveTimestamps: true });
  const { verdicts: v } = run("cleanup", "--dir", d, "--drop", "기준 커밋이 틀림").json;
  back();
  assert.equal(round("round0002", [null, null, null]).code, 0);
  assert.equal(run("cleanup", "--dir", d, "--drop", "기준 커밋이 틀림").json.verdicts, v);
  back();
  assert.deepEqual([run("cleanup", "--dir", d).code, existsSync(d)], [0, false]);
  assert.match(run("verdicts", "--dir", v).json.problems[0], /^버린 회차 1회/);
});

test("records that are not there or cannot be read hold nothing up, and nothing is said to be missing", (t) => {
  const w = world(t);
  const cleaned = (d, env) => {
    const r = w.run(["cleanup", "--dir", d], env);
    assert.deepEqual([r.code, existsSync(d)], [0, false], r.stderr);
    return r.json.message;
  };
  const env = { CODEX_THREAD_ID: PARENT };
  assert.match(cleaned(w.prepare([], { env }).d, env), /판정했는지 확인하지 못했다\. 받은 답이 있으면/, "codex exec --ephemeral");
  const s1 = { CLAUDE_CODE_SESSION_ID: "s1" };
  const p = w.prepare([], { env: s1 });
  w.session("claude-haiku-5-5");
  const unreadable = (id) => mkdirSync(join(w.home, ".claude", "projects", "-p", "s1", "subagents", `agent-${id}.jsonl`), { recursive: true });
  unreadable("folder01");
  assert.equal(w.prepare([], { id: "round0002", env: s1 }).code, 0);
  assert.match(cleaned(p.d, s1), /확인하지 못했다/, "a record that is a folder");
  const gone = w.prepare([], { id: "round0003", env: s1 }).d;
  unreadable("folder02");
  const { verdicts: v } = w.run(["cleanup", "--dir", gone, "--drop", "x"], s1).json;
  assert.match(w.run(["verdicts", "--dir", v]).json.problems[0], /^버린 회차 1회[^\n]*\{좌석의 답을 확인하지 못함\} 까닭: x$/);
});

test("an answer written down by its id, an ERROR in its place, and another repo's round hold nothing up", (t) => {
  const x = RUNTIMES.claude(t);
  const { run, round } = tools(x);
  const one = round("round0001", [A, A, A]);
  const ids = readdirSync(join(x.w.home, ".claude", "projects", "-p", "s1", "subagents")).filter((n) => n.endsWith(".jsonl")).sort().map((n) => n.slice(6, -6));
  const v = run("verdicts", "--iter", "1", ...one.json.seats.flatMap((s, i) => ["--answer", `${s.seat}=${ids[i]}`])).json.dir;
  assert.equal(run("cleanup", "--dir", one.d).json.message, undefined);
  const two = x.w.prepare(["--verdicts", v], { id: "round0002", env: x.env });
  two.json.seats.forEach((s) => x.seat(two.d, s, "판정 줄이 없는 답"));
  assert.match(run("cleanup", "--dir", two.d).json.message, /backbone#1\(plan\) 판정 줄 없음/);
  run("verdicts", "--dir", v, "--iter", "2", ...two.json.seats.flatMap((s) => ["--seat", `${s.seat}=ERROR`]));
  assert.equal(run("cleanup", "--dir", two.d).code, 0);
  const three = round("round0003", [I, I, I]);
  const other = join(x.w.dir, "other");
  mkdirSync(other);
  assert.equal(x.w.run(["init"], x.env).code, 0);
  x.w.git("clone", "-q", x.w.repo, other);
  writeFileSync(join(other, "a.txt"), "three\n");
  const d = run("init").json.dir;
  writeFileSync(join(d, "short.md"), "사용자 요청: x\n수용 기준:\n1. a\n");
  writeFileSync(join(d, "spec.md"), "");
  assert.equal(run("prepare", "--dir", d, "--repo", other, "--base", "HEAD", "--id", "round0004").code, 0);
  assert.equal(run("prepare", "--dir", three.d, "--repo", x.w.repo, "--base", "HEAD", "--id", "round0005").json.stop, "round-not-recorded", "the same folder again");
  assert.ok(existsSync(join(three.d, "seat-1.md")), "and its files stay");
});

test("a round with external answers alone is not held up, and is not called unjudged; written down it says nothing", (t) => {
  const x = RUNTIMES.claude(t);
  const { run, round } = tools(x);
  const sent = (id) => {
    const p = round(id, [null, null, null]);
    writeFileSync(join(p.d, "result-send.md"), JSON.stringify({ command: "send", ok: true, seats: [{ seat: "codex", status: "answered", facts: { verdict: I } }, { seat: "gemini", status: "failed", facts: {} }] }));
    return p.d;
  };
  const d = sent("round0001");
  assert.match(run("cleanup", "--dir", d).json.message, /확인하지 못했다[^\n]*--seat\(외부 좌석\)/);
  const { verdicts: v } = run("cleanup", "--dir", sent("round0002"), "--drop", "사용자가 버리라고 함").json;
  assert.match(run("verdicts", "--dir", v).json.problems.join("\n"), /backbone-si#3\(critic\) 답 없음, external:codex ITERATE\} 까닭: 사용자가 버리라고 함/);
  const kept = sent("round0003");
  assert.equal(run("verdicts", "--iter", "1", "--seat", "external:codex(critic)=ITERATE").code, 0);
  assert.equal(run("cleanup", "--dir", kept).json.message, undefined);
});

test("a round over documents alone goes in the same order", (t) => {
  const x = RUNTIMES.claude(t);
  const { run, call } = tools(x);
  x.w.git("checkout", "-q", "--", ".");
  writeFileSync(join(x.w.repo, "plan.md"), "할 일\n");
  const p = x.w.prepare(["--no-gates", "문서 검토"], { spec: "review plan.md\n", env: x.env });
  assert.equal(p.code, 0, p.stderr);
  p.json.seats.forEach((s) => x.seat(p.d, s, "VERDICT: APPROVE"));
  assert.equal(run("cleanup", "--dir", p.d).json.stop, "round-not-recorded");
  const v = call(p.json.next[1]).json;
  assert.deepEqual(v.next.slice(1).map((c) => call(c).code), [0, 0, 0]);
});
