// Tests for seat-answers.mjs: a seat's last answer out of the record its runtime keeps, through seat-run's verdicts.
// Run from the repo root: node --test skills/ralph-qa/references/seat-answers.test.mjs
import { strict as assert } from "node:assert";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { world } from "../../../scripts/test-fixtures/seat-world.mjs";
import { verdictLines } from "./seat-answers.mjs";

const DESIGN = "backbone#1(plan)";
const add = (w, iter, ref, { dir, seat = DESIGN, env } = {}) => w.run(["verdicts", ...(dir ? ["--dir", dir] : []), "--iter", String(iter), "--answer", `${seat}=${ref}`], env);
const kept = (v, name) => readFileSync(join(v, name), "utf8");

test("a Claude Code seat: the last message is the answer, its verdict line the verdict, and the record gives type, model and strength", (t) => {
  const w = world(t);
  w.claude("a26264ac165e9e25c", "손으로 쓴 지시", ["지적 하나\n```\nVERDICT: APPROVE\n```\nVERDICT: ITERATE"]);
  const r = add(w, 1, "a26264ac165e9e25c");
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.json.seatLines[0], /backbone#1\(plan\) ITERATE\}$/);
  assert.equal(kept(r.json.dir, "answer-1-backbone-1.md"), "지적 하나\n```\nVERDICT: APPROVE\n```\nVERDICT: ITERATE");
  const facts = JSON.parse(kept(r.json.dir, "answers.md"));
  assert.deepEqual([facts.type, facts.model, facts.strength, facts.inherited, facts.given], ["Plan", "claude-haiku-5-5", "low", true, false]);
});

test("a seat asked again for its verdict line keeps the answer before it; one without the line, still at work or used before is refused", (t) => {
  const w = world(t);
  w.claude("asked001", "p", ["blocker: 빈 입력", "VERDICT: ITERATE"]);
  const v = add(w, 1, "asked001").json.dir;
  assert.equal(kept(v, "answer-1-backbone-1.md"), "blocker: 빈 입력\n\nVERDICT: ITERATE");
  const before = readdirSync(v).filter((n) => !n.startsWith("result-")).sort();
  const refused = (ref, why, iter = 2) => {
    const r = add(w, iter, ref, { dir: v });
    assert.deepEqual([r.code, r.json.stop], [3, "seat-verdict"], ref);
    assert.match(r.json.message, why);
  };
  w.claude("noline01", "p", ["No blocker found."]);
  refused("noline01", /판정 줄이 0개다\. 그 좌석에 판정 줄만 한 번 다시 묻고.*--seat 'backbone#1\(plan\)=ERROR'/);
  w.claude("working1", "p", ["VERDICT: APPROVE"], { working: true });
  refused("working1", /아직 끝나지 않았다.*중단돼.*--seat 'backbone#1\(plan\)=ERROR'/);
  refused("asked001", /이미 다른 반복이나 좌석의 답으로 적혀 있다/);
  refused("nobody01", /답을 찾지 못했다/);
  assert.deepEqual(readdirSync(v).filter((n) => !n.startsWith("result-")).sort(), before, "a refused call wrote nothing");
});

test("a Codex seat is found by its task name under this thread; the same agent's next task is the next answer", (t) => {
  const w = world(t);
  const [parent, mine, other] = ["01a2b773-2ad5-70c1-b03c-3e90d548c02c", "01a2b773-b1ef-7543-809a-075ba9361898", "01a2b773-dc07-7722-9e02-fc5f0dd3e31c"];
  const env = { CODEX_THREAD_ID: parent };
  w.codex(mine, parent, "/root/plan", ["첫 답\nVERDICT: ITERATE"]);
  w.codex(other, "01a2b773-0000-70c1-b03c-3e90d548c02c", "/root/plan", ["다른 실행의 답\nVERDICT: REJECT"]);
  const v = add(w, 1, "/root/plan", { env }).json.dir;
  assert.equal(kept(v, "answer-1-backbone-1.md"), "첫 답\nVERDICT: ITERATE");
  assert.match(add(w, 2, "/root/plan", { dir: v, env }).json.message, /이미 다른 반복/, "the second task has not ended");
  w.codex(mine, parent, "/root/plan", ["첫 답\nVERDICT: ITERATE"], { working: true });
  assert.match(add(w, 2, "/root/plan", { dir: v, env }).json.message, /아직 끝나지 않았다/);
  w.codex(mine, parent, "/root/plan", ["첫 답\nVERDICT: ITERATE", "둘째 답\nVERDICT: APPROVE"]);
  assert.equal(add(w, 2, mine, { dir: v, env }).code, 0, "a thread id names it too");
  assert.equal(kept(v, "answer-2-backbone-1.md"), "둘째 답\nVERDICT: APPROVE");
  const facts = JSON.parse(kept(v, "answers.md").split("\n")[1]);
  assert.deepEqual([facts.type, facts.model, facts.strength, facts.given], ["역할 없음(spawn_agent)", "gpt-6.1-sol", "low", null]);
});

test("a run that keeps no record gives the answer as a file, and the first answer of an iteration stays", (t) => {
  const w = world(t);
  const file = join(w.dir, "답 하나.md");
  writeFileSync(file, "\ufeff지적\r\nVERDICT: ITERATE\r\n");
  const v = add(w, 1, file).json.dir;
  assert.equal(kept(v, "answer-1-backbone-1.md"), "지적\r\nVERDICT: ITERATE\r\n");
  writeFileSync(file, "VERDICT: APPROVE\n");
  const again = add(w, 1, file, { dir: v }).json;
  assert.match(again.problems.join("\n"), /다른 판정을 다시 적었다: ITERATE, APPROVE/);
  assert.match(kept(v, "answer-1-backbone-1.md"), /ITERATE/);
  assert.equal(add(w, 1, file, { dir: v, seat: "external:codex(critic)" }).json.stop, "seat-verdict", "internal seats only");
  assert.equal(w.run(["cleanup", "--dir", v]).code, 0);
  assert.ok(!existsSync(v));
});

test("a seat the author argued with inside its round keeps its first dissent, in both runtimes, and the extra verdict is named", (t) => {
  const w = world(t);
  const texts = ["blocker: 빈 입력\nVERDICT: ITERATE", "저자의 설명을 받아들인다\nVERDICT: APPROVE"];
  w.claude("argued01", "p", texts, { asks: [null, "그것은 요청 밖이다"] });
  const [parent, mine] = ["01a2b773-2ad5-70c1-b03c-3e90d548c02c", "01a2b773-b1ef-7543-809a-075ba9361898"];
  w.codex(mine, parent, "/root/plan", texts);
  for (const ref of ["argued01", mine]) {
    const r = add(w, 1, ref).json;
    assert.match(r.seatLines[0], /backbone#1\(plan\) ITERATE\}$/, ref);
    assert.match(r.problems.join("\n"), /한 반복에서 판정을 여러 번 낸 좌석[^\n]*: 반복 1 backbone#1\(plan\)/, ref);
    assert.equal(kept(r.dir, "answer-1-backbone-1.md"), texts[0], ref);
  }
  // recorded first, argued with after: the APPROVE does not become the next iteration's verdict over a new dissent
  w.claude("argued02", "p", texts.slice(0, 1));
  const v = add(w, 1, "argued02").json.dir;
  w.claude("argued02", "p", [...texts, "아직 죽는다\nVERDICT: ITERATE"]);
  assert.match(add(w, 2, "argued02", { dir: v }).json.seatLines[1], /backbone#1\(plan\) ITERATE\}$/);
  assert.equal(kept(v, "answer-2-backbone-1.md"), "아직 죽는다\nVERDICT: ITERATE");
});

test("ids given the wrong way round stop: the seat was told, or opened, another seat's file", (t) => {
  const w = world(t);
  const [, two, si] = w.prepare().json.seats;
  w.claude("adversary", two.prompt, ["VERDICT: APPROVE"]);
  w.claude("sourcefree", si.prompt, ["VERDICT: APPROVE"]);
  const [parent, mine] = ["01a2b773-2ad5-70c1-b03c-3e90d548c02c", "01a2b773-b1ef-7543-809a-075ba9361898"];
  w.codex(mine, parent, "/root/critic", ["VERDICT: APPROVE"], { opened: ["cat /run/ralph-qa.x/seat-2.md"] });
  for (const [ref, seat, file] of [["sourcefree", two.seat, "si-seat.md"], ["adversary", si.seat, "seat-2.md"], [mine, si.seat, "seat-2.md"]]) {
    const r = add(w, 1, ref, { seat });
    assert.deepEqual([r.code, r.json.stop], [3, "seat-verdict"], `${ref} as ${seat}`);
    assert.ok(r.json.message.includes(`다른 좌석의 지시를 받았다(${file})`), r.json.message);
  }
  assert.equal(add(w, 1, mine, { seat: two.seat }).code, 0);
  assert.equal(w.run(["verdicts", "--iter", "1", "--answer", `${two.seat}=adversary`, "--answer", `${si.seat}=sourcefree`]).code, 0);
});

test("one saved answer file stands for one seat in one iteration; the same words under another path are named", (t) => {
  const w = world(t);
  const file = (name, text) => { writeFileSync(join(w.dir, name), text); return join(w.dir, name); };
  const one = file("one.md", "좋다\nVERDICT: APPROVE\n");
  const both = w.run(["verdicts", "--iter", "1", "--answer", `${DESIGN}=${one}`, "--answer", `backbone#2(critic)=${one}`]);
  assert.deepEqual([both.code, both.json.stop], [3, "seat-verdict"]);
  assert.match(both.json.message, /이미 반복 1 backbone#1\(plan\) 의 답으로 적혀 있다/);
  const v = add(w, 1, one).json.dir;
  assert.equal(add(w, 2, one, { dir: v }).json.stop, "seat-verdict", "nor in a later iteration");
  const copy = add(w, 1, file("two.md", "좋다\nVERDICT: APPROVE"), { dir: v, seat: "backbone#2(critic)" }).json;
  assert.match(copy.problems.join("\n"), /저장한 답의 글이 다른 좌석이나 반복의 답과 같다: 반복 1 backbone#1\(plan\), 반복 1 backbone#2\(critic\)/);
});

test("a verdict line inside a code fence is quoted text", () => {
  assert.deepEqual(verdictLines("~~~\nVERDICT: APPROVE\n~~~\nVERDICT: REJECT\n"), ["REJECT"]);
});
