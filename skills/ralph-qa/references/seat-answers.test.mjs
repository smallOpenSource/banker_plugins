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
  refused("working1", /아직 끝나지 않았다/);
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

test("a verdict line inside a code fence is quoted text", () => {
  assert.deepEqual(verdictLines("~~~\nVERDICT: APPROVE\n~~~\nVERDICT: REJECT\n"), ["REJECT"]);
});
