// The critic round of ultra-chain's build stage as the command line records it, over the records Claude Code and Codex
// keep of a sub-agent (scripts/test-fixtures/seat-world.mjs). Nothing here starts a model.
import { test } from "node:test";
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { world } from "../../../scripts/test-fixtures/seat-world.mjs";
import { ledgerChecklist } from "./chain-ledger.mjs";
import { pointsOf } from "./critic-seats.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const NO = "VERDICT: ITERATE\n1. 제목 뒤의 둘째 옵션을 거부하지 않는다";
const YES = "VERDICT: APPROVE\n기준마다 시험이 있다";
const PARENT = "00000000-0000-4000-8000-000000000000";
const thread = (i, round = 1) => `00000000-0000-4000-8000-0000000000${round}${i}`;

// A run at its open build stage, and `record`: one critic round given to `event` in that runtime's environment.
function chain(t, runtime, ledger = join(HERE, "chain-ledger.mjs"), as = null) {
  const w = world(t, "uc 좌석-");
  const ids = typeof runtime === "object" && runtime ? runtime : runtime === "codex" ? { CODEX_THREAD_ID: PARENT } : runtime === "claude" ? { CLAUDE_CODE_SESSION_ID: "s1" } : {};
  const env = { PATH: process.env.PATH, HOME: w.home, USERPROFILE: w.home, SystemRoot: process.env.SystemRoot || "", ...ids };
  const node = (...args) => spawnSync(process.execPath, [ledger, ...args], { cwd: w.repo, env, encoding: "utf8" });
  const dir = JSON.parse(node("init", "--base", join(w.dir, "runs"), ...(as ? ["--runtime", as] : [])).stdout).dir;
  const lines = (list) => writeFileSync(join(dir, "events.jsonl"), list.map((e) => `${JSON.stringify(e)}\n`).join(""));
  lines([{ t: "2026-12-27T00:00:00.000Z", stage: "build", status: "started" }]);
  const rows = () => readFileSync(join(dir, "events.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  // A refused round leaves a line that counts it (`seatBack`) and no verdict.
  const events = () => rows().filter((e) => !e.seatBack);
  const record = (verdicts, { round = 1, status = "note", result, agents = {}, ...rest } = {}) => {
    const seats = verdicts.map((verdict, i) => ({ id: `critic#${i + 1}`, verdict, ...(agents[i + 1] ? { agent: agents[i + 1] } : {}) }));
    const file = join(dir, ".event.json");
    writeFileSync(file, JSON.stringify({ stage: "build", status, ...(round ? { round } : {}), verdict: { by: "critic", result: result ?? (verdicts.every((v) => v === "APPROVE") ? "APPROVE" : "ITERATE"), seats, ...rest } }));
    const r = node("event", dir, "--file", file);
    return { code: r.status, stderr: r.stderr, json: r.stdout ? JSON.parse(r.stdout) : null };
  };
  const codex = (texts, { round = 1, name = (i) => `critic_${i}_r${round}` } = {}) => texts.forEach((said, i) => w.codex(thread(i + 1, round), PARENT, `/root/${name(i + 1)}`, [said].flat()));
  // sets the time of a Claude Code record, as the file system's clock may give it
  const timed = (id, ms) => utimesSync(join(w.home, ".claude", "projects", "-p", "s1", "subagents", `agent-${id}.jsonl`), ms / 1000, ms / 1000);
  return { ...w, dir, node, events, lines, record, codexSeats: codex, timed };
}
const ALL = ["APPROVE", "APPROVE", "APPROVE"];
const verdictsOf = (e) => e.verdict.seats.map((s) => s.verdict);

test("a seat's dissent stays the round's verdict when the author asks again inside the round and records the approval as the stage's end", (t) => {
  const c = chain(t, "codex");
  c.codexSeats([[NO, YES], YES, YES], { name: (i) => `critic_${i}` });
  const r = c.record(ALL, { status: "done", note: "3/3 승인" });
  assert.equal(r.code, 0, r.stderr);
  const kept = c.events().at(-1);
  assert.deepEqual([kept.status, kept.round, kept.verdict.result, ...verdictsOf(kept)], ["note", 1, "ITERATE", "ITERATE", "APPROVE", "APPROVE"]);
  assert.deepEqual(kept.verdict.blockers, ["critic#1: 1. 제목 뒤의 둘째 옵션을 거부하지 않는다"]);
  assert.equal(kept.verdict.note, undefined, "the author's word of an approval does not stay");
  assert.match(r.json.seatNotes.join("\n"), /critic#1 의 1회차 판정은 답에서 읽은 ITERATE[^]*done 은 적지 않고[^]*round 2 로/);
  assert.match(r.json.next, /critic 의 APPROVE 판정/);

  assert.equal(c.record(ALL).json.verdict.result, "ITERATE", "the same round again says the same");
  const next = c.record(ALL, { round: 2 });
  assert.deepEqual([next.code, c.events().length], [2, 3], "the argued approval is no verdict of round 2");
  assert.match(next.stderr, /critic#1: 그 답은 이미 다른 회차나 좌석의 판정/);

  c.codexSeats([YES, YES, YES], { round: 2 });
  const fixed = c.record(ALL, { round: 2 });
  assert.deepEqual([fixed.code, fixed.json?.verdict.result, fixed.json?.seatNotes], [0, "APPROVE", undefined], fixed.stderr);
});

test("the next round may come from the same agent, and an end without a round repeats the latest one", (t) => {
  const c = chain(t, "codex");
  c.codexSeats([NO, YES, YES]);
  assert.equal(c.record(["ITERATE", "APPROVE", "APPROVE"], { blockers: ["critic#1: 옵션 중복"] }).code, 0);
  assert.deepEqual(c.events().at(-1).verdict.blockers, ["critic#1: 옵션 중복"], "a blocker the author wrote is not doubled");
  c.codexSeats([[NO, YES], [YES, YES], [YES, YES]]);
  assert.equal(c.record(ALL, { round: 2 }).json.verdict.result, "APPROVE");
  const end = c.record(ALL, { round: null });
  assert.deepEqual([end.code, end.json?.round, end.json?.verdict.result], [0, 2, "APPROVE"], end.stderr);
});

test("a second agent in the same round does not take a dissent back, whether both are found by name or one is given by hand", (t) => {
  const c = chain(t, "codex");
  c.codexSeats([NO, YES, YES]);
  w2(c, 4, "critic_1b");
  assert.equal(c.record(ALL).json.verdict.result, "ITERATE");
  w2(c, 5, "again");
  const r = c.record(ALL, { agents: { 1: thread(5) } });
  assert.equal(r.json?.verdict.result ?? "refused", "ITERATE", r.stderr);
});
function w2(c, i, name) {
  c.codex(thread(i), PARENT, `/root/${name}`, [YES]);
}

test("a recorded dissent stays when the round is given again with other agents only", (t) => {
  const c = chain(t, "codex");
  c.codexSeats([NO, YES, YES], { name: (i) => `seat_${"abc"[i - 1]}` });
  const by = { 1: thread(1), 2: thread(2), 3: thread(3) };
  assert.equal(c.record(ALL, { agents: by }).json.verdict.result, "ITERATE");
  w2(c, 4, "seat_d");
  const r = c.record(ALL, { agents: { ...by, 1: thread(4) } });
  assert.deepEqual([r.code, c.events().length], [2, 2]);
  assert.match(r.stderr, /critic#1 의 1회차 판정은 ITERATE 로 이미 남아 있고[^]*round 를 다음 번호로/);
  assert.equal(c.record(ALL, { round: 2, agents: { ...by, 1: thread(4) } }).code, 2, "seats 2 and 3 have no answer of round 2 yet");
});

test("where the session has its sub-agents on record, a verdict typed by hand or an answer saved as a file is refused, with the agents to choose from", (t) => {
  const c = chain(t, "codex");
  c.codexSeats([YES, YES, YES], { name: (i) => (i === 3 ? "critic_scope" : `critic_${i}`) });
  const made = join(c.dir, "answer.md");
  writeFileSync(made, YES);
  for (const agents of [{}, { 3: made }, { 3: "nobody" }]) {
    const r = c.record(ALL, { agents });
    assert.deepEqual([r.code, c.events().length], [2, 1], JSON.stringify(agents));
    assert.match(r.stderr, new RegExp(`critic#3 의 하위 에이전트를 기록에서 찾지 못했다[^]*${thread(3)}\\(/root/critic_scope\\)`));
  }
  const twice = c.record(ALL, { agents: { 3: thread(1) } });
  assert.match(twice.stderr, /critic#3: 그 답은 이미 다른 회차나 좌석의 판정/, "one answer is not two seats' verdict");
  assert.equal(c.record(ALL, { agents: { 3: "critic_scope" } }).json.verdict.result, "APPROVE");
});

test("Claude Code: the first prompt line names the seat; a line that names several does not", (t) => {
  const c = chain(t, "claude");
  c.claude("aaaa0001", "critic#1 1회차\n파일을 쓰지 않는다. critic#2 의 목록은 보지 않는다", [NO, YES], { asks: [null, "정말 그런가"] });
  c.claude("aaaa0002", "critic#2 1회차\n파일을 쓰지 않는다", [YES]);
  c.claude("aaaa0003", "critic#1..critic#3 가운데 critic#3", [YES]);
  const r = c.record(ALL);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /critic#3 의 하위 에이전트를[^]*aaaa0003\(critic#1\.\.critic#3 가운데 critic#3\)/);
  const given = c.record(ALL, { agents: { 3: "aaaa0003" } });
  assert.deepEqual([given.json?.verdict.result, given.json?.verdict.seats[0].agent], ["ITERATE", "aaaa0001"], given.stderr);
});

// Prompts that open with the same sentence, as one run gave them to its seats, its planners and ralph's reviewer.
const SAME = "파일을 쓰지 마라. 먼저 C:/p/.omc/ultra-chain/r/rules-for-review.md 를 끝까지 읽고 판정하라";
const T0 = Date.parse("2026-12-28T07:18:50.000Z");
const iso = (s) => new Date(T0 + s * 1000).toISOString();
const START = { t: iso(0), stage: "build", status: "started" };
const RALPH = { t: iso(5), stage: "build", status: "note", verdict: { by: "ralph-reviewer", result: "APPROVE" } };
// An agent of Claude Code that began `s` seconds after the build did, its record last written ten seconds on.
function agent(c, id, s, role, said, more = {}) {
  c.claude(id, `${SAME}\n\n${role}\n출력: 단독 줄 VERDICT`, [said].flat(), { began: iso(s), ...more });
  c.timed(id, T0 + (s + 10) * 1000);
}
const planners = (c) => {
  agent(c, "aaaa1001", -200, "역할: Architect. 계획의 구조", "architectStatus: CLEAR", { description: "Architect review of plan" });
  agent(c, "aaaa1002", -100, "역할: Critic, 2회차. 계획", YES, { description: "Critic round 2 review" });
};

test("seats whose prompts open alike are told apart by the number they were described with; the one left is asked for with what tells it apart, and the stage is not to stop", (t) => {
  const c = chain(t, "claude");
  c.lines([START]);
  planners(c);
  agent(c, "aaaa2001", 13, "역할: Critic, 구현 검토. 저장소", YES, { description: "Critic review of implementation" });
  agent(c, "aaaa2002", 47, "역할: 구현 검토자 2 (적대적 반증)", YES, { description: "Critic seat 2 of build review" });
  agent(c, "aaaa2003", 48, "역할: 구현 검토자 3 (수용 기준 렌즈)", NO);
  const r = c.record(["APPROVE", "APPROVE", "ITERATE"]);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /critic#1 의 하위 에이전트를 기록에서 찾지 못했다\. /, "2 and 3 are found by their numbers");
  assert.match(r.stderr, /\n- aaaa2001\(역할: Critic, 구현 검토\. 저장소\) 설명 "Critic review of implementation", VERDICT: APPROVE, 끝난 때 2026-12-28T07:19:13\.000Z\n/);
  assert.doesNotMatch(r.stderr, /aaaa100|aaaa2002|aaaa2003/, "neither the plan's agents nor the seats already found");
  assert.match(r.stderr, /\[지금 할 일\][^\n]*build 를 stopped 로 적지 않고[^\n]*1번째\)\n1\. [^\n]*\{"id":"critic#1","verdict":"APPROVE","agent":"aaaa2001"\}[^\n]*\n2\. [^\n]*`critic#1 1회차`\n3\. 다시 기록함: `node "[^"]+" event "[^"]+" --stage build --status note --round 1 --file "[^"]+"`\n$/);

  const file = join(c.dir, ".event.json");
  const body = JSON.parse(readFileSync(file, "utf8"));
  body.verdict.seats[0] = JSON.parse(/\{"id"[^}]*\}/.exec(r.stderr)[0]);
  writeFileSync(file, JSON.stringify(body));
  const again = [.../3\. 다시 기록함: `(.*)`/.exec(r.stderr)[1].matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]).slice(2);
  const fixed = c.node(...again);
  assert.equal(fixed.status, 0, fixed.stderr);
  assert.deepEqual(JSON.parse(fixed.stdout).verdict.seats.map((s) => [s.agent, s.verdict]), [["aaaa2001", "APPROVE"], ["aaaa2002", "APPROVE"], ["aaaa2003", "ITERATE"]]);
});

test("the end that repeats a round keeps the agents the round was recorded with", (t) => {
  const c = chain(t, "claude");
  c.lines([START]);
  [1, 2, 3].forEach((i) => agent(c, `aaaa200${i}`, 10 + i, `역할: ${"가나다"[i - 1]}`, YES));
  assert.equal(c.record(ALL, { agents: { 1: "aaaa2001", 2: "aaaa2002", 3: "aaaa2003" } }).code, 0);
  c.lines([...c.events(), RALPH]);
  const missing = c.record(ALL, { status: "done" });
  assert.doesNotMatch(missing.stderr, /찾지 못했다/);
});

test("nameless seats are placed only when count and verdicts leave nothing to guess and ralph's reviewer is on record", (t) => {
  const seats = (said, more = []) => {
    const c = chain(t, "claude");
    planners(c);
    agent(c, "aaaa3000", 2, "역할: 검토. ralph 의 결과", YES, { description: "Critic review" });
    said.forEach((x, i) => agent(c, `aaaa300${i + 1}`, 10 + i, `역할: ${"가나다라"[i]}`, x));
    c.lines([START, ...more]);
    return c;
  };
  const ok = seats([YES, NO, YES], [RALPH]).record(["ITERATE", "APPROVE", "APPROVE"]);
  assert.deepEqual([ok.code, ...(ok.json?.verdict.seats.map((s) => s.agent) ?? [])], [0, "aaaa3002", "aaaa3001", "aaaa3003"], ok.stderr);
  assert.match(ok.json.seatNotes.join("\n"), /critic#1 은 이름이 없어[^\n]*aaaa3002/);
  for (const [why, c, typed] of [
    ["no verdict of ralph's reviewer: one of them may be it", seats([YES, YES, YES]), ALL],
    ["the verdicts differ from what was written", seats([YES, NO, YES], [RALPH]), ALL],
    ["one agent too many", seats([YES, YES, YES, YES], [RALPH]), ALL],
    ["one too few", seats([YES, YES], [RALPH]), ALL],
    ["two dissents cannot be told apart", seats([NO, NO, YES], [RALPH]), ["ITERATE", "ITERATE", "APPROVE"]],
    ["a round of its own agents: those of round 1 are not round 2's", seats([YES, YES, YES], [RALPH, { t: iso(60), stage: "build", status: "note", round: 1, verdict: { by: "critic", result: "INCONCLUSIVE" } }]), ALL],
  ]) assert.match(c.record(typed, { round: 2 }).stderr, /찾지 못했다/, why);
});

test("a count or a round in the description is no seat's number, and two numbers name none", (t) => {
  const c = chain(t, "claude");
  c.lines([START]);
  agent(c, "aaaa4001", 10, "역할: 검토자 3명 가운데 하나", YES, { description: "critic 2회차" });
  agent(c, "aaaa4002", 11, "역할: 검토자 2", YES, { description: "Critic seat 1" });
  assert.match(c.record(ALL).stderr, /critic#1 의 [^\n]*\(critic#2, critic#3 도 찾지 못함\)/);
});

test("a round is sent back for its seats' agents four times at most, counted from the last round on record; then it is INCONCLUSIVE and the stage stops", (t) => {
  const c = chain(t, "claude");
  c.lines([START]);
  agent(c, "aaaa2001", 13, "역할: 하나", YES);
  for (const n of [1, 2, 3, 4]) assert.match(c.record(ALL).stderr, new RegExp(`많아야 4번이고 이번이 ${n}번째`));
  const last = c.record(ALL).stderr;
  assert.match(last, /4번 돌려보냈으므로[^\n]*INCONCLUSIVE 로, critic#1, critic#2, critic#3 의 verdict 를 ERROR 로[^\n]*stopped 를 기록함\n$/);
  assert.doesNotMatch(last, /다시 기록함/);
  assert.equal(c.record(["ERROR", "ERROR", "ERROR"], { result: "INCONCLUSIVE" }).code, 0);
  assert.match(c.record(ALL, { round: 2 }).stderr, /이번이 1번째[^]*`critic#1 2회차`/);
});

// One Windows run asked its seats for three rounds and wrote them down after the last: round 1 took the answers of all
// three, round 2 was refused, and so was round 3 when the seats had been asked for both again. Its times, first prompt
// lines and descriptions.
const wave = (c, n, at, said, line, description) => said.forEach((x, i) => {
  const id = `aaaa${n}00${i + 1}`;
  c.claude(id, `${line(i + 1)}\n${SAME}`, [x], { began: iso(at + i * 2), description: description(i + 1) });
  c.timed(id, T0 + (at + 20) * 1000);
});
const first = (c, said = [YES, YES, NO]) => wave(c, 1, 50, said, (i) => `역할: critic 좌석 critic#${i}. 이 파일을 쓰지 마라. 판정 대상: 구현`, (i) => `Critic seat ${i} review of todo due-date implementation`);
const second = (c, said = [NO, YES, NO]) => wave(c, 2, 119, said, (i) => `역할: critic 좌석 critic#${i}, 2회차. 이 파일을 쓰지 마라. 앞 회차(1회차) 지적: critic#3 이 "시험 없음" 을 냈다`, (i) => `Critic seat ${i} round-2 review`);
const third = (c, said = [YES, YES, YES]) => wave(c, 3, 165, said, (i) => `역할: critic 좌석 critic#${i}, 3회차. 이 파일을 쓰지 마라. 2회차 blocker: 문구 시험이 없었다`, (i) => `Critic seat ${i} round-3 review`);
const agentsIn = (r) => r.json?.verdict.seats.map((s) => s.agent);

test("rounds asked one after the other and recorded together afterwards each take the answers of their own number", (t) => {
  const c = chain(t, "claude");
  c.lines([START]);
  [first, second, third].forEach((ask) => ask(c));
  for (const [round, result, refs] of [[1, "ITERATE", "111"], [2, "ITERATE", "222"], [3, "APPROVE", "333"]]) {
    const r = c.record(ALL, { round });
    assert.deepEqual([r.code, r.json?.verdict.result, agentsIn(r)], [0, result, [...refs].map((n, i) => `aaaa${n}00${i + 1}`)], `round ${round}: ${r.stderr}`);
  }
});

test("a round asked for again under its number keeps the dissent of the first time", (t) => {
  const c = chain(t, "claude");
  c.lines([START]);
  [first, second, third].forEach((ask) => ask(c));
  assert.equal(c.record(["APPROVE", "APPROVE", "ITERATE"]).code, 0);
  wave(c, 4, 256, [YES, NO, YES], (i) => `critic#${i} 2회차 (읽기 전용 검토)`, (i) => `critic seat ${i} review`);
  wave(c, 5, 334, [YES, YES, YES], (i) => `critic#${i} 3회차 (읽기 전용)`, (i) => `critic seat ${i} round 3`);
  const two = c.record(["APPROVE", "ITERATE", "APPROVE"], { round: 2 });
  assert.deepEqual([two.json?.verdict.result, verdictsOf(two.json)], ["ITERATE", ["ITERATE", "ITERATE", "ITERATE"]], two.stderr);
  assert.equal(c.record(ALL, { round: 3 }).json?.verdict.result, "APPROVE");
});

// The Windows run of 2026-12-30 (269w): a point put right, the same three agents asked on for round 2 before round 1 was on record.
const WRAP = "The coordinator sent a message while you were working:\n";
function askedOn(c, said, ask = `${WRAP}2회차 판정(변경분만). 시험을 추가했다`, more = {}) {
  said.forEach((texts, i) => c.claude(`aaaa600${i + 1}`, `critic#${i + 1} 1회차. 읽기 전용`, texts, { began: iso(50 + i), description: `critic seat ${i + 1}`, asks: [undefined, ask], ...more }));
}

test("seats asked on in their own agents before round 1 is on record: each round takes its own answers, and the dissent stays in its round", (t) => {
  const c = chain(t, "claude"), as = ["aaaa6001", "aaaa6002", "aaaa6003"];
  c.lines([START]);
  askedOn(c, [[YES, YES], [YES, YES], [NO, YES]]);
  assert.match(c.record(ALL, { round: 2 }).stderr, /critic#3 의 1회차 반대\(aaaa6003\)가 아직 장부에 없다[^]*round 1 /);
  const one = c.record(ALL);
  assert.deepEqual([one.json?.verdict.result, verdictsOf(one.json), agentsIn(one)], ["ITERATE", ["APPROVE", "APPROVE", "ITERATE"], as], one.stderr);
  assert.match(one.json.seatNotes.join("\n"), /이 회차는 기록했으니 같은 에이전트에 이어 물어도 됨/);
  const two = c.record(ALL, { round: 2 });
  assert.deepEqual([two.code, two.json?.verdict.result, agentsIn(two)], [0, "APPROVE", as], two.stderr);
});

test("asked on in a later round: a dissent there is that round's, a turn still at work holds nothing up, and words that name no later round open none", (t) => {
  const later = chain(t, "claude");
  later.lines([START]);
  askedOn(later, [[YES, YES], [YES, NO], [YES, YES]]);
  assert.match(later.record(ALL).stderr, /critic#2 의 2회차 반대\(aaaa6002\)[^]*round 2 /);
  assert.equal(later.record(ALL, { round: 2 }).json?.verdict.result, "ITERATE");

  const busy = chain(t, "claude");
  busy.lines([START]);
  askedOn(busy, [[NO, "읽는 중"], [YES, "읽는 중"], [YES, "읽는 중"]], undefined, { working: true });
  assert.equal(busy.record(ALL).json?.verdict.result, "ITERATE");
  assert.match(busy.record(ALL, { round: 2 }).stderr, /아직 끝나지 않았다/);

  for (const ask of ["critic#1 1회차 판정을 다시 생각해 줘", `${WRAP}판정 줄만 다시 적어 줘`]) {
    const argued = chain(t, "claude");
    argued.lines([START]);
    askedOn(argued, [[NO, YES], [YES, YES], [YES, YES]], ask);
    assert.equal(argued.record(ALL).json?.verdict.result, "ITERATE", ask);
    assert.match(argued.record(ALL, { round: 2 }).stderr, /이미 다른 회차나 좌석의 판정/, "argued with inside the round");
  }
});

test("Codex: the round stands in the task name, and one without it that came before the next round is the round before", (t) => {
  const c = chain(t, "codex");
  c.lines([START]);
  const id = (s, i) => `${(T0 + s * 1000).toString(16).padStart(12, "0").replace(/^(.{8})/, "$1-")}-7000-8000-00000000000${i}`;
  const ask = (s, said, name) => said.forEach((x, i) => c.codex(id(s + i, i + 1), PARENT, `/root/${name(i + 1)}`, [x]));
  ask(10, [YES, NO, YES], (i) => `critic_${i}`);
  ask(60, [YES, YES, YES], (i) => `critic_${i}_r2`);
  assert.deepEqual([c.record(ALL).json?.verdict.result, c.record(ALL, { round: 2 }).json?.verdict.result], ["ITERATE", "APPROVE"]);
});

test("a new number does not take a dissent away: the round it was given in is recorded first", (t) => {
  const c = chain(t, "claude");
  c.lines([START]);
  [first, second, third].forEach((ask) => ask(c));
  const skipped = c.record(ALL, { round: 3 });
  assert.deepEqual([skipped.code, c.events().length], [2, 1]);
  assert.match(skipped.stderr, /critic#3 의 1회차 반대\(aaaa1003\)가 아직 장부에 없다[^]*\[지금 할 일\][^\n]*round 1 /);
  assert.equal(c.record(ALL).json?.verdict.result, "ITERATE");
  assert.match(c.record(ALL, { round: 3 }).stderr, /critic#1 의 2회차 반대\(aaaa2001\)/);

  // Only one seat was asked in that round, so it cannot be recorded by itself: its dissent counts in this one.
  const lone = chain(t, "claude");
  lone.lines([START]);
  wave(lone, 1, 50, [NO], (i) => `critic#${i} 1회차`, () => "");
  wave(lone, 2, 100, [YES, YES, YES], (i) => `critic#${i} 2회차`, () => "");
  assert.equal(lone.record(ALL, { round: 2 }).json?.verdict.result, "ITERATE");
});

test("an approval given before the seat's dissent of an earlier round does not answer it", (t) => {
  const c = chain(t, "claude");
  c.lines([START]);
  [first, second, third].forEach((ask) => ask(c));
  wave(c, 4, 256, [YES, NO, YES], (i) => `critic#${i} 2회차`, () => "");
  for (const round of [1, 2]) assert.equal(c.record(ALL, { round }).json?.verdict.result, "ITERATE");
  for (const agents of [{}, { 2: "aaaa3002" }]) {
    const r = c.record(ALL, { round: 3, agents });
    assert.equal(r.code, 2);
    assert.match(r.stderr, /critic#2: 에이전트 aaaa3002 의 3회차 승인은 그 좌석의 2회차 반대\(aaaa4002\)보다 먼저 시작한 답이다\n\[지금 할 일\][^\n]*, `critic#2 3회차` 이름으로/);
  }
  c.claude("aaaa5002", "critic#2 3회차", [YES], { began: iso(334) });
  c.timed("aaaa5002", T0 + 350000);
  const r = c.record(ALL, { round: 3 });
  assert.deepEqual([r.json?.verdict.result, agentsIn(r)], ["APPROVE", ["aaaa3001", "aaaa5002", "aaaa3003"]], r.stderr);
});

test("a round is not approved while a seat's dissent under a later number is not on record", (t) => {
  const c = chain(t, "claude");
  c.lines([START]);
  first(c, [YES, YES, YES]);
  second(c, [YES, NO, YES]);
  for (const status of ["note", "done"]) {
    const early = c.record(ALL, { status });
    assert.deepEqual([early.code, c.events().length], [2, 1], status);
    assert.match(early.stderr, /critic#2 의 2회차 반대\(aaaa2002\)[^]*\[지금 할 일\][^\n]*round 2 /);
  }
  assert.equal(c.record(ALL, { round: 2 }).json?.verdict.result, "ITERATE");
  third(c);
  assert.equal(c.record(ALL, { round: 3 }).json?.verdict.result, "APPROVE");
});

test("a refused answer is named with the round it stands in, and one thing to do", (t) => {
  const c = chain(t, "claude");
  c.lines([START]);
  first(c);
  assert.equal(c.record(["APPROVE", "APPROVE", "ITERATE"]).code, 0);
  const none = c.record(ALL, { round: 2 }).stderr;
  assert.match(none, /critic#1: 그 답은 이미 다른 회차나 좌석의 판정으로 적혀 있다\(에이전트 aaaa1001 의 답은 1회차 critic#1 에 씀\)/);
  assert.match(none, /critic#3: [^\n]*aaaa1003 의 답은 1회차 critic#3/);
  assert.match(none, /\[지금 할 일\] [^\n]*stopped 로 적지 않[^\n]*`critic#1 2회차`, `critic#2 2회차`, `critic#3 2회차`[^\n]*다음 회차를 띄우기 전에 바로 round 2 로 기록함\n$/);
  third(c);
  assert.match(c.record(ALL, { round: 2 }).stderr, /이름에 3회차라고 적힌 답은 2회차의 판정이 아니다\n[^]*\[지금 할 일\][^\n]*3회차[^\n]*round 3 /, "the answers that wait for a round are named by its number");
  assert.equal(c.record(ALL, { round: 3 }).json?.verdict.result, "APPROVE");
});

test("a seat still at work or without one verdict is refused; a verdict line said twice is one verdict; a lost seat is ERROR in an INCONCLUSIVE round", (t) => {
  const c = chain(t, "codex");
  c.codexSeats([`${NO}\n\nVERDICT: ITERATE`, YES, "괜찮아 보인다"]);
  assert.match(c.record(ALL).stderr, /critic#3: 답에 단독 판정 줄[^]*판정 줄만 한 번 다시 묻는다/);
  c.codex(thread(3), PARENT, "/root/critic_3_r1", ["괜찮아 보인다"], { working: true });
  assert.match(c.record(ALL).stderr, /critic#3: 좌석이 아직 끝나지 않았다/);
  assert.equal(c.events().length, 1);
  const lost = c.record(["ITERATE", "APPROVE", "ERROR"], { result: "INCONCLUSIVE" });
  assert.deepEqual([lost.code, lost.json?.verdict.result], [0, "INCONCLUSIVE"], lost.stderr);
  c.codexSeats([`${NO}\n\nVERDICT: ITERATE`, YES, YES], { round: 2 });
  assert.equal(c.record(["APPROVE", "APPROVE", "APPROVE"], { round: 2 }).json.verdict.result, "ITERATE");
});

// The session of 2026-12-28 on Claude Code: the seats' only line stood in bold and none of the three was read.
test("a verdict line in bold is read; a seat without one comes back with the call that asks it again, and its answer is taken", (t) => {
  for (const runtime of ["claude", "codex"]) {
    const c = chain(t, runtime), onCodex = runtime === "codex", ids = onCodex ? [1, 2, 3].map((i) => thread(i)) : ["bold0001", "bold0002", "bold0003"];
    const seat = (i, texts) => (onCodex ? c.codex(ids[i], PARENT, `/root/critic_${i + 1}`, texts) : c.claude(ids[i], "보십시오", texts, { description: `critic#${i + 1} 1회차` }));
    const agents = { 1: ids[0], 2: ids[1], 3: ids[2] }, part = "기준마다 시험이 있다\n\n**VERDICT:** APPROVE";
    seat(0, ["기준마다 시험이 있다\n\n**VERDICT: APPROVE**"]);
    seat(1, ["1. 빈 입력에서 멈춤\n\n**VERDICT: ITERATE**"]);
    seat(2, [part]);
    const { code, stderr } = c.record(["APPROVE", "ITERATE", "APPROVE"], { agents });
    assert.equal(code, 2, stderr);
    assert.match(stderr, /critic#3: [^\n]*\n\[지금 할 일\] [^\n]*stopped 로 적지 않/);
    const call = JSON.parse((onCodex ? /`followup_task` 를 (\{.*?\}) 로/ : /`SendMessage` 를 (\{.*?\}) 로/).exec(stderr)[1]);
    assert.equal(call.to ?? call.target, ids[2]);
    assert.match(call.message, /VERDICT: APPROVE 또는 VERDICT: ITERATE$/);
    seat(2, [part, "VERDICT: APPROVE"]);
    const r = c.record(["APPROVE", "ITERATE", "APPROVE"], { agents });
    assert.deepEqual([r.code, r.json?.verdict.result, ...(r.json ? verdictsOf(r.json) : [])], [0, "ITERATE", "APPROVE", "ITERATE", "APPROVE"], r.stderr);
    assert.deepEqual(r.json.verdict.blockers, ["critic#2: 1. 빈 입력에서 멈춤"], "the reason without the marks of the line");
  }
});

test("answers from before this pass of the stage, or from a loop given up, are not this loop's", (t) => {
  const c = chain(t, "claude");
  c.claude("aaaa0001", "critic#1 1회차", [NO]);
  for (const i of [2, 3]) c.claude(`aaaa000${i}`, `critic#${i} 1회차`, [YES]);
  const later = new Date(Date.now() + 60000).toISOString();
  c.lines([{ t: "2026-12-27T00:00:00.000Z", stage: "build", status: "started" }, { t: later, stage: "build", status: "note", round: 1, verdict: { by: "critic", result: "INCONCLUSIVE" } }]);
  assert.match(c.record(ALL, { round: 2 }).stderr, /critic#1 의 하위 에이전트를 기록에서 찾지 못했다/);
  const x = chain(t, "codex");
  const old = `${(Date.parse("2026-12-26T00:00:00Z")).toString(16).padStart(12, "0").replace(/^(.{8})/, "$1-")}-7000-8000-000000000001`;
  x.codex(old, PARENT, "/root/critic_1", [NO]);
  x.codexSeats([YES, YES, YES]);
  assert.equal(x.record(ALL).json.verdict.result, "APPROVE");
});

test("a record whose file time reads a little before the loop's start is this loop's, and one that was there at the start is not", (t) => {
  const starts = {
    started: (c) => {
      c.lines(["preflight", "research", "interview", "plan", "mock"].map((stage) => ({ t: "2026-12-27T00:00:00.000Z", stage, status: "done" })));
      return c.node("event", c.dir, "--stage", "build", "--status", "started");
    },
    "given up": (c) => {
      writeFileSync(join(c.dir, ".event.json"), JSON.stringify({ stage: "build", status: "note", round: 1, verdict: { by: "critic", result: "INCONCLUSIVE" } }));
      return c.node("event", c.dir, "--file", join(c.dir, ".event.json"));
    },
  };
  for (const [name, start] of Object.entries(starts)) {
    const c = chain(t, "claude");
    c.claude("aaaa0001", "critic#1 1회차", [NO]);
    c.timed("aaaa0001", Date.now() + 60000);
    const begun = start(c);
    assert.equal(begun.status, 0, begun.stderr);
    const since = Date.parse(c.events().at(-1).t);
    for (const i of [1, 2, 3]) c.claude(`bbbb000${i}`, `critic#${i} 2회차`, [YES]);
    for (const id of ["aaaa0001", "bbbb0001", "bbbb0002"]) c.timed(id, since - 2);
    c.timed("bbbb0003", since - 60000);
    assert.match(c.record(ALL, { round: 2 }).stderr, /critic#3 의 하위 에이전트를 기록에서 찾지 못했다/, `${name}: a much older record stays out`);
    c.timed("bbbb0003", since - 2);
    const r = c.record(ALL, { round: 2 });
    assert.deepEqual([r.code, r.json?.verdict.result, r.json?.verdict.seats.map((x) => x.agent)], [0, "APPROVE", ["bbbb0001", "bbbb0002", "bbbb0003"]], `${name}: ${r.stderr}`);
    c.timed("aaaa0001", since + 1);
    assert.equal(c.record(ALL, { round: 2 }).json?.verdict.result, "ITERATE", `${name}: an agent that went on after the start counts, as before`);
  }
});

test("a run that keeps no records names a file with the whole answer, one per seat and round", (t) => {
  const c = chain(t, null);
  assert.match(c.record(ALL).stderr, /critic#1: 하위 에이전트의 기록이 없는 실행[^]*답 전문을 파일 도구로/);
  const save = (name, body) => {
    writeFileSync(join(c.dir, name), body);
    return join(c.dir, name);
  };
  const files = { 1: save("a1.md", NO), 2: save("a2.md", YES), 3: save("a3.md", YES) };
  assert.match(c.record(ALL, { agents: { ...files, 3: files[2] } }).stderr, /critic#3 의 답 파일이 critic#2 의/);
  const bare = { 2: save("b2.md", "VERDICT: APPROVE\n"), 3: save("b3.md", "VERDICT: APPROVE\n") };
  assert.match(c.record(ALL, { agents: { ...files, ...bare } }).stderr, /critic#3 의 답 파일이 critic#2 의/);
  assert.equal(c.record(ALL, { agents: files }).json.verdict.result, "ITERATE");
  assert.match(c.record(ALL, { agents: { ...files, 1: save("c1.md", YES) } }).stderr, /ITERATE 로 이미 남아 있고/);
});

test("a run started from the other runtime's shell counts its own runtime's sub-agents only", (t) => {
  for (const [runtime, outer] of [["codex", "claude"], ["claude", "codex"]]) {
    const c = chain(t, { CLAUDE_CODE_SESSION_ID: "s1", CODEX_THREAD_ID: PARENT }, undefined, runtime);
    for (const i of [1, 2, 3]) {
      if (outer === "claude") c.claude(`aaaa000${i}`, `critic#${i} 1회차`, [YES]);
      else c.codex(thread(i), PARENT, `/root/critic_${i}`, [YES]);
    }
    assert.match(c.record(ALL).stderr, /critic#1: 하위 에이전트의 기록이 없는 실행/, `${runtime} in ${outer}`);
    const files = Object.fromEntries([NO, YES, `${YES}.`].map((body, i) => {
      writeFileSync(join(c.dir, `a${i + 1}.md`), body);
      return [i + 1, join(c.dir, `a${i + 1}.md`)];
    }));
    assert.equal(c.record(ALL, { agents: files }).json?.verdict.result, "ITERATE", `${runtime} in ${outer}`);
  }
});

test("a run folder made before this keeps the verdicts as they are typed", (t) => {
  const c = chain(t, "codex");
  c.codexSeats([NO, YES, YES]);
  const file = join(c.dir, "run.json");
  const { criticAnswers, ...meta } = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(criticAnswers, true);
  writeFileSync(file, JSON.stringify(meta));
  assert.deepEqual(c.record(ALL).json.verdict, { by: "critic", result: "APPROVE", seats: ["1", "2", "3"].map((i) => ({ id: `critic#${i}`, verdict: "APPROVE" })) });
});

test("an npm install for Codex finds ralph-qa under its banker- name; without it a critic round is refused and other records are not", (t) => {
  const root = world(t).dir;
  const skill = join(root, "banker-ultra-chain", "references");
  mkdirSync(join(root, "banker-ultra-chain"));
  cpSync(HERE, skill, { recursive: true });
  const alone = chain(t, "codex", join(skill, "chain-ledger.mjs"));
  alone.codexSeats([NO, YES, YES]);
  assert.match(alone.record(ALL).stderr, /ralph-qa 의 seat-answers\.mjs 가 이 스킬 옆에 없어/);
  cpSync(join(HERE, "..", "..", "ralph-qa", "references"), join(root, "banker-ralph-qa", "references"), { recursive: true });
  assert.equal(alone.record(ALL).json.verdict.result, "ITERATE");
});

// The answers of the run of 2026-12-29 that went on to eight rounds of five: each seat's verdict and the point it stood on.
// A principle of the plan ("틀린 입력은 저장 전에 거절한다") stood against AC-2 ("--due 없이 add 하면 지금과 같다").
const REPLAY = [
  [["ITERATE", "AC-5 is not covered by a test."], ["ITERATE", "**AC-5 has no test.**"], ["ITERATE", "**AC-5 증거 없음.**"]],
  [["ITERATE", "`--due=2026-03-15` 가 조용히 제목으로 저장된다."], ["APPROVE", "`--due=2026-03-15` 를 제목으로 저장하는 것은 계획의 보수적 가정이다."], ["APPROVE", "`--due=2026-03-15` 는 제목 낱말로 저장된다. 계획이 고른 해석이 맞다."]],
  [["ITERATE", "**기준 AC-3 과 계획 원칙 (1) 위반: `--due` 에 가까운 오타 옵션이 말없이 제목으로 저장된다.**"], ["APPROVE", "`--DUE` 가 제목이 된다. 명세에 없는 입력 형태라 blocker 로 보지 않는다."], ["ITERATE", "(기준: 계획 원칙 1) `--du`, `--DUE` 를 그대로 제목에 넣는다."]],
  [["ITERATE", "**`--` 로 시작하는 제목을 거절하게 한 것은 요청 범위 밖의 동작 변경이다.**"], ["ITERATE", "`--` 로 시작하는 알 수 없는 낱말을 거절한다. AC-2 를 어긴다."], ["ITERATE", "원본은 `add --foo 우유` 를 저장했지만 지금은 거절한다. AC-2 를 어긴다."]],
  [["ITERATE", "**`/^--du/i` 분기: HEAD 에서 저장되던 제목이 거절된다.** AC-2"], ["ITERATE", "AC-2 위반: `todo add --duck 오리` 가 거절된다."], ["ITERATE", "**기존 동작 회귀: `--du` 로 시작하는 제목이 거절된다.**"]],
  [["ITERATE", "**AC-2 위반: `--due` 없이 add 해도 일부 입력이 거절된다.**"], ["APPROVE", "모든 기준에 시험이 있다."], ["APPROVE", "옵션이 앞에 있어도 같은 결과다."]],
];
const YET = [START, { ...RALPH, t: iso(5) }];
function replayed(t, rounds, more = []) {
  const c = chain(t, "claude", undefined, "claude");
  writeFileSync(join(c.dir, "05-baseline.md"), "x\n");
  c.lines([...more, ...YET]);
  const answer = ([verdict, point], i, k, mark = "") => agentNamed(c, `aaaa${k}00${i + 1}`, 20 * k + i, `critic#${i + 1} ${k}회차`, `VERDICT: ${verdict}\n\n### 고칠 목록\n\n1. ${mark}${point}\n   - 재현: \`add 우유 --Due 2026-03-15\``);
  const round = (seats, k) => {
    seats.forEach((s, i) => answer(s, i, k, s[2] && `[${s[2]}] `));
    return c.record(seats.map(([v]) => v), { round: k });
  };
  return { c, last: rounds.map((seats, i) => round(seats, i + 1)).at(-1), round };
}
function agentNamed(c, id, s, name, said) {
  c.claude(id, `${name}\n파일을 쓰지 않는다`, [said], { began: iso(s) });
  c.timed(id, T0 + (s + 10) * 1000);
}

test("replay: five rounds without an approval of all end with one thing to do, the stop, and no word of a sixth", (t) => {
  const { c, last, round } = replayed(t, REPLAY.slice(0, 5));
  assert.equal(last.code, 0, last.stderr);
  assert.deepEqual([last.json.verdict.result, c.events().at(-1).onlyOutside], ["ITERATE", undefined], "a point without a mark is held for a breach");
  assert.match(last.json.seatNotes.join("\n"), /5회차가 마지막이다\. 좌석을 다시 띄우지 않고 출력의 now 를 한다/);
  assert.doesNotMatch(JSON.stringify(last.json), /round 6|6회차/);
  assert.match(last.json.now, /critic 검토가 최대 5회차를 다 씀[^\n]*--stage build --status stopped --reason/);
  const sixth = round(REPLAY[5], 6);
  assert.deepEqual([sixth.code, c.events().filter((e) => e.verdict?.by === "critic").length], [2, 5]);
  assert.match(sixth.stderr, /critic 의 6회차를 기록하지 않았습니다\.\n\[지금 할 일\][^\n]*--status stopped/);
});

const marked = (...marks) => REPLAY[4].map(([v, point], i) => [v, point, marks[i]]);
test("replay: with every point of the last round marked as outside, the build ends and a person gets the points; one breach among them stops it", (t) => {
  const { c, last } = replayed(t, [...REPLAY.slice(0, 4), marked("밖", "밖", "밖")], ["preflight", "research", "interview", "plan", "mock"].map((stage) => ({ t: iso(-900), stage, status: "done" })));
  assert.equal(last.code, 0, last.stderr);
  assert.deepEqual([last.json.verdict.result, last.json.onlyOutside, last.json.outside], ["ITERATE", true, undefined], "the seats' word stays as it was given");
  assert.match(last.json.now, /남은 반대는 모두 \[밖\][^\n]*코드도 더 고치지 않음[^\n]*critic 판정은 다시 넣지 않고 [^\n]*--stage build --status done/);
  assert.doesNotMatch(last.json.now, /stopped --reason/);
  const end = c.record(["ITERATE", "ITERATE", "ITERATE"], { status: "done", round: 5 });
  assert.deepEqual([end.code, end.json?.status, end.json?.verdict], [0, "done", undefined], end.stderr);
  const look = ledgerChecklist(c.dir, c.events());
  assert.match(look[0].why, /^5회차에 critic#1, critic#2, critic#3 이 반대함/);
  assert.deepEqual(look.slice(1, 4).map((x) => x.why.slice(0, 13)), ["critic#1 5회차:", "critic#2 5회차:", "critic#3 5회차:"]);

  for (const breach of ["AC-2", "요청", "동작", ""]) {
    const other = replayed(t, [...REPLAY.slice(0, 4), marked("밖", breach, "밖")]);
    assert.match(other.last.json.now, /--status stopped --reason/, breach || "no mark");
  }
  const early = replayed(t, [REPLAY[0], marked("밖", "밖", "밖")]).last;
  assert.match(early.json.now, /`critic#1 3회차`/, "rounds are left: the seats judge again");
  assert.match(early.json.seatNotes.join("\n"), /\[밖\] 표지가 붙은 것은 고치지 않는다/);
});

test("the marks of an answer: beside a number, in bold, a list of several; a line that says there is none is none", () => {
  const of = (text) => { const { outside, beyond } = pointsOf(text); return [outside.length, beyond]; };
  assert.deepEqual(of("VERDICT: ITERATE\n1. **[밖] 규칙**: 더 촘촘히\n- [밖] 이름"), [2, true]);
  assert.deepEqual(of("1. [밖] 가\n2. `--due` 를 잃음"), [1, false], "a numbered point with no mark");
  assert.deepEqual(of("1. [밖] 가\n2. [AC-2, AC-3] 나"), [1, false]);
  assert.deepEqual(of("1. [밖] 가\n   1. 재현한 명령"), [1, true], "a number inside a point is part of it");
  assert.deepEqual(of("[밖] 없음.\nVERDICT: ITERATE"), [0, false]);
  assert.deepEqual(of("표지 [밖] 은 붙이지 않았다"), [0, false]);
});

test("a seat's model is the one its record names; one that no record names is marked as the session's word, once", (t) => {
  const given = (c, seats, round = 1) => {
    const file = join(c.dir, ".event.json");
    writeFileSync(file, JSON.stringify({ stage: "build", status: "note", round, verdict: { by: "critic", result: "APPROVE", seats } }));
    const r = c.node("event", c.dir, "--file", file);
    assert.equal(r.status, 0, r.stderr);
    return c.events().at(-1).verdict.seats.map((s) => s.model);
  };
  const seat = (n, more) => ({ id: `critic#${n}`, verdict: "APPROVE", ...more });
  const claude = chain(t, "claude");
  [1, 2, 3].forEach((n) => claude.claude(`aaaa000${n}`, `critic#${n}`, [YES]));
  assert.deepEqual(given(claude, [seat(1, { model: "opus" }), seat(2), seat(3, { model: "inherit" })]), Array(3).fill("claude-haiku-5-5"));
  const codex = chain(t, "codex");
  codex.codexSeats([YES, YES, YES]);
  assert.deepEqual(given(codex, [seat(1, { model: "opus" }), seat(2), seat(3)]), Array(3).fill("gpt-6.1-sol"));
  const none = chain(t, null);
  const files = [1, 2, 3].map((n) => { const f = join(none.dir, `답 ${n}.md`); writeFileSync(f, `${YES} ${n}`); return f; });
  assert.deepEqual(given(none, [seat(1, { model: "opus", agent: files[0] }), seat(2, { model: "opus(세션이 적은 값)", agent: files[1] }), seat(3, { agent: files[2] })]),
    ["opus(세션이 적은 값)", "opus(세션이 적은 값)", undefined]);
});
