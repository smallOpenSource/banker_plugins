// Tests for seat-answers.mjs: a seat's last answer out of the record its runtime keeps, through seat-run's verdicts.
// Run from the repo root: node --test skills/ralph-qa/references/seat-answers.test.mjs
import { strict as assert } from "node:assert";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { world } from "../../../scripts/test-fixtures/seat-world.mjs";
import { bare, verdictLines } from "./seat-answers.mjs";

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
  assert.equal(w.run(["cleanup", "--dir", v, "--force"]).code, 0);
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

test("an answer that opens and ends with the same verdict line has that verdict, and a later APPROVE of the round does not lift it", (t) => {
  const w = world(t);
  const twice = "VERDICT: ITERATE\n\n1. [todo.mjs](/p/todo.mjs:28): 끝 줄바꿈이 붙은 날짜를 받는다. blocker 다.\n\nVERDICT: ITERATE";
  const yes = "VERDICT: APPROVE\n\n1. blocker 없음.\n\nVERDICT: APPROVE";
  const [parent, mine] = ["01a2b773-2ad5-70c1-b03c-3e90d548c02c", "01a2b773-b1ef-7543-809a-075ba9361898"];
  w.claude("twice001", "p", [twice, yes], { asks: [null, "다시 보라"] });
  w.codex(mine, parent, "/root/plan", [twice, yes]);
  for (const ref of ["twice001", mine]) {
    const r = add(w, 1, ref).json;
    assert.match(r.seatLines[0], /backbone#1\(plan\) ITERATE\}$/, ref);
    assert.match(r.problems.join("\n"), /판정을 여러 번 낸 좌석/, ref);
    assert.equal(kept(r.dir, "answer-1-backbone-1.md"), twice, ref);
  }
  const file = join(w.dir, "twice.md");
  writeFileSync(file, twice);
  assert.match(add(w, 1, file).json.seatLines[0], /ITERATE\}$/, "a saved answer too");
});

test("an answer with two different verdicts still has none: it is asked again, and the one line that comes back counts", (t) => {
  const w = world(t);
  const mixed = "VERDICT: ITERATE\n고치면 된다\nVERDICT: APPROVE";
  w.claude("mixed001", "p", [mixed]);
  const r = add(w, 1, "mixed001");
  assert.deepEqual([r.code, r.json.stop], [3, "seat-verdict"]);
  assert.match(r.json.message, /판정 줄이 2개다\. 그 좌석에 판정 줄만 한 번 다시 묻고/);
  w.claude("mixed001", "p", [mixed, "VERDICT: ITERATE"], { asks: [null, "판정 줄만 다시"] });
  assert.match(add(w, 1, "mixed001").json.seatLines[0], /ITERATE\}$/);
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

test("a whole line set in bold, in italics or as code is the same line; a part of one, a quote, a sentence or a condition is not", () => {
  for (const line of ["**VERDICT: APPROVE**", "*VERDICT: APPROVE*", "***VERDICT: APPROVE***", "__VERDICT: APPROVE__", "_VERDICT: APPROVE_", "`VERDICT: APPROVE`", "**`VERDICT: APPROVE`**  "]) {
    assert.deepEqual([verdictLines(`지적 없음\n\n${line}\n`), bare(line)], [["APPROVE"], true], line);
  }
  for (const line of ["**VERDICT:** APPROVE", "**VERDICT: APPROVE", "VERDICT: APPROVE**", "**VERDICT: APPROVE*", "> **VERDICT: APPROVE**", "- **VERDICT: APPROVE**", "판정은 **VERDICT: APPROVE** 다", "**VERDICT: APPROVE** (지적 1을 고치면)",
    "**VERDICT: APPROVE, 지적 1을 고치면**", "**VERDICT: APPROVE** **VERDICT: ITERATE**", "**VERDICT: PASS**", `${"*".repeat(200000)}VERDICT: APPROVE${"*".repeat(200000)}`]) {
    assert.deepEqual([verdictLines(line), bare(line)], [[], false], line.slice(0, 60));
  }
  assert.deepEqual(verdictLines("```\n**VERDICT: APPROVE**\n```\n"), []);
  assert.deepEqual(verdictLines("**VERDICT: ITERATE**\nVERDICT: APPROVE"), ["ITERATE", "APPROVE"], "two values stay two");
});

test("a refused answer comes with the call that asks its seat again, in the runtime's own tool; a saved file has none", (t) => {
  const w = world(t), said = (r) => r.json.message;
  w.claude("bold0001", "p", ["좋다\n\n**VERDICT: APPROVE**"]);
  assert.match(add(w, 1, "bold0001").json.seatLines[0], /APPROVE\}$/);
  w.claude("part0001", "p", ["좋다\n\n**VERDICT:** APPROVE"]);
  const call = JSON.parse(/`SendMessage` 를 (\{.*?\}) 로 부름/.exec(said(add(w, 1, "part0001")))[1]);
  assert.equal(call.to, "part0001");
  assert.match(call.message, /VERDICT: APPROVE 또는 VERDICT: ITERATE 또는 VERDICT: REJECT$/);
  const [parent, mine] = ["01a2b773-2ad5-70c1-b03c-3e90d548c02c", "01a2b773-b1ef-7543-809a-075ba9361898"];
  w.codex(mine, parent, "/root/plan", ["좋다"]);
  assert.match(said(add(w, 1, "/root/plan", { env: { CODEX_THREAD_ID: parent } })), /`followup_task` 를 \{"target":"\/root\/plan",[^}]*\} 로 부르고 `wait_agent`/);
  writeFileSync(join(w.dir, "none.md"), "좋다\n");
  assert.doesNotMatch(said(add(w, 1, join(w.dir, "none.md"))), /SendMessage|followup_task/);
});

// A session whose sub-agents are on record: an id in the environment, as both runtimes give their shell.
const CLAUDE = { CLAUDE_CODE_SESSION_ID: "s1" };
const PARENT = "01a2b773-2ad5-70c1-b03c-3e90d548c02c";
const THREADS = ["01a2b773-b1ef-7543-809a-075ba9361898", "01a2b773-dc07-7722-9e02-fc5f0dd3e31c", "01a2b773-ee07-7722-9e02-fc5f0dd3e31c"];
const lines = (v) => readFileSync(join(v, "verdicts.md"), "utf8").split("\n").filter((l) => l.includes("\t"));
const commandIn = (message) => message.split("\n").pop();
// Calls a command the runner handed back, as a shell would split it.
const recall = (w, command, env) => w.run([...command.matchAll(/'([^']*)'|"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]).slice(2), env);
const save = (w, name, text) => { writeFileSync(join(w.dir, name), text); return join(w.dir, name); };

test("--from finds every seat by the file prepare gave it, and prepare hands over the command: Claude Code, no id anywhere", (t) => {
  const w = world(t);
  const { d, json } = w.prepare();
  w.claude("planner1", "계획을 검토하라", ["VERDICT: APPROVE"]);
  json.seats.forEach((s, i) => w.claude(`seat000${i}`, s.prompt, [`근거 ${i}\nVERDICT: ${i === 1 ? "ITERATE" : "APPROVE"}`]));
  assert.match(json.next.join("\n"), /^seats 의 좌석을 [^\n]*다 끝난 뒤[^\n]*--max <n>[^\n]*\nnode '[^']+seat-run\.mjs' verdicts --iter 1 --from '[^']+'$/);
  const r = recall(w, json.next[1]);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.json.seatLines[0], /\{backbone#1\(plan\) APPROVE, backbone#2\(critic\) ITERATE, backbone-si#3\(critic\) APPROVE\}$/);
  assert.equal(kept(r.json.dir, "answer-1-backbone-si-3.md"), "근거 2\nVERDICT: APPROVE");
  assert.deepEqual(r.json.problems, []);
  // the next iteration: a new folder, the same agent asked again or a new one, and the command knows <v> and the number
  w.run(["cleanup", "--dir", d]);
  const two = w.prepare(["--verdicts", r.json.dir]);
  assert.ok(two.json.next[1].includes(`verdicts --dir '${r.json.dir.replace(/\\/g, "/")}' --iter 2 --from '`) && !two.json.next[0].includes("--max"), two.json.next);
  w.claude("seat0000", json.seats[0].prompt, ["근거 0\nVERDICT: APPROVE", "다시\nVERDICT: APPROVE"], { asks: [null, two.json.seats[0].prompt] });
  w.claude("newseat1", readFileSync(join(two.d, "seat-2.md"), "utf8"), ["고침\nVERDICT: APPROVE"]);
  w.claude("newseat2", two.json.seats[2].prompt, ["VERDICT: APPROVE"], { working: true });
  const from = ["verdicts", "--dir", r.json.dir, "--iter", "2", "--from", two.d];
  assert.match(w.run(from).json.message, /backbone-si#3\(critic\) 의 좌석이 아직 끝나지 않았다/);
  assert.equal(lines(r.json.dir).length, 3, "a refused call wrote nothing");
  assert.equal(w.run([...from, "--seat", "backbone-si#3(critic)=ERROR"]).code, 0, "a seat the call names itself is left out of --from");
  assert.equal(kept(r.json.dir, "answer-2-backbone-1.md"), "다시\nVERDICT: APPROVE");
  assert.equal(kept(r.json.dir, "answer-2-backbone-2.md"), "고침\nVERDICT: APPROVE", "a seat given the whole text of its file");
});

test("--from finds a Codex seat by the file it opened, names a seat with no record, and keeps the first dissent of two agents", (t) => {
  const w = world(t);
  const { d } = w.prepare();
  const env = { CODEX_THREAD_ID: PARENT };
  const opened = (name) => [`const r = await tools.exec_command({cmd:"cat ${join(d, name).replace(/\\/g, "\\\\")}"})`];
  w.claude("elsewhere", "다른 세션의 일", ["VERDICT: APPROVE"]);
  assert.match(w.run(["verdicts", "--iter", "1", "--from", d], env).json.message, /기록이 없는 실행이다[^\n]*--answer '<좌석>=<파일>'/);
  w.codex(THREADS[0], PARENT, "/root/one", ["하나\nVERDICT: APPROVE"], { opened: opened("seat-1.md") });
  w.codex(THREADS[1], PARENT, "/root/two", ["둘\nVERDICT: APPROVE"], { opened: opened("seat-2.md") });
  const short = w.run(["verdicts", "--iter", "1", "--from", d], env);
  assert.equal(short.json.stop, "seat-verdict");
  assert.ok(short.json.message.includes("backbone-si#3(critic) 의 지시 파일을 받은 하위 에이전트가 기록에 없다") && short.json.message.includes(`${THREADS[0]}(/root/one)`), short.json.message);
  w.codex(THREADS[2], PARENT, "/root/three", ["셋\nVERDICT: APPROVE"], { opened: opened("si-seat.md") });
  w.codex("01a2b773-ff07-7722-9e02-fc5f0dd3e31c", PARENT, "/root/again", ["반대\nVERDICT: ITERATE"], { opened: opened("seat-1.md") });
  const r = w.run(["verdicts", "--iter", "1", "--from", d], env).json;
  assert.match(r.seatLines[0], /\{backbone#1\(plan\) ITERATE, backbone#2\(critic\) APPROVE, backbone-si#3\(critic\) APPROVE\}$/);
  assert.match(r.problems.join("\n"), /판정을 여러 번 낸 좌석[^\n]*backbone#1\(plan\)/);
  assert.equal(w.run(["verdicts", "--iter", "1", "--from", w.run(["init"]).json.dir], env).json.stop, "seat-verdict", "a folder prepare never finished");
});

test("where the sub-agents are on record a made-up answer file is refused, and the command handed back works as it is", (t) => {
  const w = world(t);
  const { d, json } = w.prepare([], { env: CLAUDE });
  const files = json.seats.map((s, i) => `${s.seat}=${save(w, `a${i}.txt`, "VERDICT: APPROVE\n")}`);
  const call = (list) => ["verdicts", "--max", "4", "--iter", "1", ...list.flatMap((a) => ["--answer", a]), "--seat", "external:codex(critic)=ITERATE"];
  json.seats.forEach((s, i) => w.claude(`seat000${i}`, s.prompt, [`근거 ${i}\nVERDICT: ${i ? "APPROVE" : "REJECT"}`]));
  for (const list of [files, json.seats.map((s) => s.seat), json.seats.map((s, i) => `${s.seat}=backbone${i}`)]) {
    const r = w.run(call(list), CLAUDE);
    assert.deepEqual([r.code, r.json.stop], [3, "seat-verdict"]);
    assert.match(r.json.message, /파일이나 이름으로 준 답을 받지 않는다[^\n]*아무것도 적지 않았다\. 그대로 부를 명령:\nnode [^\n]*$/);
    assert.ok(commandIn(r.json.message).endsWith(`verdicts --max 4 --iter 1 --from '${d.replace(/\\/g, "/")}' --seat 'external:codex(critic)=ITERATE'`), r.json.message);
    const done = recall(w, commandIn(r.json.message), CLAUDE).json;
    assert.match(done.seatLines[0], /backbone#1\(plan\) REJECT, backbone#2\(critic\) APPROVE, backbone-si#3\(critic\) APPROVE, external:codex\(critic\) ITERATE\}$/);
    assert.equal(done.countLine, "반복: 1/4");
    // each round of this loop is a run of its own: the folder is this record's from here on
    writeFileSync(join(d, "run.md"), readFileSync(join(d, "run.md"), "utf8").replace(/^record .*\n/m, ""));
  }
});

test("a seat that no record pairs with its file is named with the session's agents; a session with none takes the file", (t) => {
  const w = world(t);
  const file = save(w, "one.md", "근거\nVERDICT: APPROVE\n");
  assert.equal(add(w, 1, file, { env: CLAUDE }).code, 0, "no sub-agent on record in this session");
  assert.equal(add(w, 1, file, { env: { CODEX_THREAD_ID: PARENT } }).code, 0);
  w.claude("handmade1", "손으로 쓴 지시로 검토하라", ["VERDICT: APPROVE"]);
  assert.equal(add(w, 1, file, { env: { CLAUDE_CODE_SESSION_ID: "s2" } }).code, 0, "another session's agents say nothing of this one");
  const r = add(w, 1, file, { env: CLAUDE }).json;
  assert.match(r.message, /prepare 출력의 next 에 있는 명령\(--from '<d>'\)을 부른다\.[^\n]*backbone#1\(plan\) 이 있을 때[^\n]*handmade1\(손으로 쓴 지시로 검토하라\)[^\n]*--seat '<좌석>=ERROR'/);
  assert.doesNotMatch(r.message, /그대로 부를 명령/, "there is no command to hand back");
  assert.equal(add(w, 1, "handmade1", { env: CLAUDE }).code, 0);
});

test("with no records, the same bare verdict line for two seats is refused before anything is written", (t) => {
  const w = world(t);
  const bare = (n) => save(w, `bare${n}.md`, `VERDICT: APPROVE${n === 2 ? "\r" : ""}\n`);
  const r = w.run(["verdicts", "--iter", "1", "--answer", `${DESIGN}=${bare(1)}`, "--answer", `backbone#2(critic)=${bare(2)}`]);
  assert.deepEqual([r.code, r.json.stop], [3, "seat-verdict"]);
  assert.match(r.json.message, /backbone#2\(critic\) 의 답 파일은 판정 줄뿐이고 반복 1 backbone#1\(plan\) 의 답 파일과 글이 같다\.[^\n]*답 전문[^\n]*저장해[^\n]*--seat 'backbone#2\(critic\)=ERROR'/);
  assert.ok(!readdirSync(w.base).some((n) => n.startsWith("ralph-qa-verdicts.")), "no record was made");
  const v = add(w, 1, bare(1)).json.dir;
  assert.equal(add(w, 2, bare(3), { dir: v }).json.stop, "seat-verdict", "nor in a later iteration");
});

test("a wrong saved approval gives way to the seat's real answer; a dissent never turns into an approval", (t) => {
  const w = world(t);
  const say = (text) => save(w, `f${text.length}.md`, text);
  const verdict = (v) => w.run(["verdicts", "--dir", v]).json;
  const v = add(w, 1, say("VERDICT: APPROVE")).json.dir;
  const full = add(w, 1, say("전문: 문제없음\nVERDICT: APPROVE"), { dir: v }).json;
  assert.match(full.problems.join("\n"), /파일로 잘못 준 답을 바로잡았다: 반복 1 backbone#1\(plan\)/);
  assert.equal(kept(v, "answer-1-backbone-1.md"), "전문: 문제없음\nVERDICT: APPROVE");
  add(w, 1, say("사실은 blocker 가 있음\nVERDICT: ITERATE"), { dir: v });
  assert.match(verdict(v).seatLines[0], /\{backbone#1\(plan\) ITERATE\}$/, "from an approval to a dissent");
  const back = add(w, 1, say("다시 보니 괜찮음, 승인한다고 함\nVERDICT: APPROVE"), { dir: v }).json;
  assert.match(back.seatLines[0], /ITERATE\(다시 적은 APPROVE 는 쓰지 않음\)/);
  w.claude("real0001", "p", ["정말로 낸 승인\nVERDICT: APPROVE"]);
  assert.match(add(w, 1, "real0001", { dir: v }).json.seatLines[0], /backbone#1\(plan\) ITERATE\(/, "not by the record either");
  assert.match(kept(v, "answer-1-backbone-1.md"), /사실은 blocker/);
  w.claude("real0002", "p", ["정말로 낸 반대\nVERDICT: REJECT"]);
  add(w, 1, "real0002", { dir: v });
  assert.match(verdict(v).seatLines[0], /\{backbone#1\(plan\) REJECT\}$/, "a dissent out of the record is the seat's own words");
  add(w, 1, say("파일로 다시 준 다른 글과 승인\nVERDICT: APPROVE"), { dir: v });
  assert.match(kept(v, "answer-1-backbone-1.md"), /정말로 낸 반대/, "an answer out of the record stays");
  const report = w.run(["report", "--dir", v, "--runtime", "claude", "--no-gates", "계획 검토"]).json.text.join("\n");
  assert.match(report, /미해소 blocker 1 이상\(backbone#1\(plan\)\)[^]*바로잡았다: 반복 1 backbone#1\(plan\)\n/);
});

// The rows as Claude Code 2.1.358 wrote them for a seat run in the foreground (run_in_background: false): the answer
// comes back to the author with no id in its text, which only the row beside it (toolUseResult) and the file name hold.
function foreground(w, seat, id, text) {
  const project = join(w.home, ".claude", "projects", "-p");
  const about = { isSidechain: true, agentId: id, sessionId: "s1", version: "2.1.358", timestamp: new Date().toISOString() };
  const row = (o) => `${JSON.stringify({ ...about, ...o })}\n`;
  const said = (content, stop) => row({ type: "assistant", effort: "low", message: { id: `${id}-1`, model: "claude-haiku-5-5", role: "assistant", content, stop_reason: stop } });
  mkdirSync(join(project, "s1", "subagents"), { recursive: true });
  writeFileSync(join(project, "s1", "subagents", `agent-${id}.jsonl`), row({ type: "user", message: { role: "user", content: seat.prompt } }) + said([{ type: "text", text }], "end_turn"));
  writeFileSync(join(project, "s1", "subagents", `agent-${id}.meta.json`), JSON.stringify({ agentType: "Plan", modelNotNamed: true }));
  const result = [{ type: "text", text }];
  appendFileSync(join(project, "s1.jsonl"), `${JSON.stringify({ type: "user", sessionId: "s1", message: { role: "user", content: [{ type: "tool_result", tool_use_id: `t-${id}`, content: result }] }, toolUseResult: { status: "completed", agentId: id, agentType: "Plan", prompt: seat.prompt, content: result } })}\n`);
}

test("foreground Plan seats whose results show no id: from prepare to the report by the commands each call hands over", (t) => {
  const w = world(t);
  const env = { CLAUDE_CODE_SESSION_ID: "s1" };
  const one = w.prepare(["--no-gates", "문서 '검토'"], { env });
  const say = (json, round, texts) => json.seats.forEach((s, i) => foreground(w, s, `a${round}b${i}c0de`, texts[i]));
  say(one.json, 1, ["좋다\nVERDICT: APPROVE", "좋다\nVERDICT: APPROVE", "a.txt:1 시험이 없다\nVERDICT: ITERATE"]);
  // what the author who saw no id once called
  const none = w.run(["verdicts", "--max", "5", "--iter", "1", ...one.json.seats.flatMap((s) => ["--answer", `${s.seat}=none`])], env);
  assert.deepEqual([none.code, none.json.stop], [3, "seat-verdict"]);
  assert.match(none.json.message, /그대로 부를 명령:\nnode [^\n]* verdicts --max 5 --iter 1 --from '[^']+'$/);
  const first = recall(w, one.json.next[1], env).json;
  assert.match(first.next[0], /blocker 만 고치고 다음 반복\(2\)을 돈다\. [^\n]*코드나 시험을 고쳤으면 prepare 앞에 [^\n]*시험 명령을 시간 제한을 두고 한 번 돌린다[^\n]*spec\.md 에 review <경로> 줄로/);
  assert.deepEqual(first.next.slice(1).map((c) => /seat-run\.mjs' ([a-z]+)/.exec(c)[1]), ["cleanup", "init", "prepare"]);
  assert.ok(first.next[3].includes(`--base 'HEAD' --id '<새 id>' --verdicts '${first.dir.replace(/\\/g, "/")}' --no-gates "문서 '검토'"`), first.next[3]);
  assert.equal(recall(w, first.next[1], env).code, 0);
  const two = w.prepare(["--no-gates", "문서 '검토'", "--verdicts", first.dir], { id: "b1b2c3d4" });
  say(two.json, 2, ["좋다\nVERDICT: APPROVE", "좋다\nVERDICT: APPROVE", "고쳤다\n- **시험 약점(참고):** t.mjs:3 은 종료 코드만 본다\nVERDICT: APPROVE"]);
  const second = recall(w, two.json.next[1], env).json;
  assert.match(second.next[0], /고칠 것이 없거나 한도다\. 파일을 더 고치지 않고 남은 blocker 는 보고에 적는다[^\n]*report 에 --author-tests '/);
  assert.deepEqual(second.next.slice(1).map((c) => /seat-run\.mjs' ([a-z]+)/.exec(c)[1]), ["cleanup", "report", "cleanup"]);
  assert.equal(recall(w, second.next[1], env).code, 0, "<d> goes first");
  const head = recall(w, second.next[2], env).json.text;
  assert.ok(head.some((l) => l.includes("반복 1 = {backbone#1(plan) APPROVE, backbone#2(critic) APPROVE, backbone-si#3(critic) ITERATE}")));
  assert.ok(head.includes("게이트: 선언 없음(문서 '검토')") && head.some((l) => l.startsWith("판정: APPROVE(")), head.join("\n"));
  assert.ok(head.includes("알림: 시험 약점(참고), 반복 2 backbone-si#3(critic): t.mjs:3 은 종료 코드만 본다"), head.join("\n"));
  assert.equal(recall(w, second.next[3], env).code, 0);
  assert.equal(existsSync(second.dir), false);
});

test("verdicts names the next step: a seat still missing, and the report at the limit with a blocker left", (t) => {
  const w = world(t);
  const { json } = w.prepare();
  json.seats.forEach((s, i) => w.claude(`seat000${i}`, s.prompt, [`근거 ${i}\nVERDICT: ${i ? "APPROVE" : "REJECT"}`]));
  const some = w.run(["verdicts", "--max", "1", "--iter", "1", "--answer", "backbone#1(plan)=seat0000"]).json;
  assert.match(some.next[0], /^problems 의 좌석에 답이 있으면 같은 --iter 로 마저 적는다/);
  const all = w.run(["verdicts", "--dir", some.dir, "--iter", "1", "--answer", "backbone#2(critic)=seat0001", "--answer", "backbone-si#3(critic)=seat0002"], { CODEX_THREAD_ID: "x" }).json;
  assert.match(all.next[0], /한도다/);
  assert.match(all.next[2], / report --dir '[^']+' --runtime 'codex' \(--no-gates '<까닭>' 이나 --gates '<g>' --cleaned/, "no <d> was named, so no reason is made up");
});

// An earlier ralph-qa of the same session: its seats approved something else.
function earlier(w, env, give) {
  const p = w.prepare([], { id: "e1e2e3e4", env });
  p.json.seats.forEach((s, i) => give(i, s, p.d));
  return { ...p, v: w.run(["verdicts", "--iter", "1", "--from", p.d], env).json.dir };
}

test("the seats of an earlier run in the session never stand in for this run's, and are not offered: Claude Code", (t) => {
  const w = world(t);
  const run = (args) => w.run(args, CLAUDE);
  const old = earlier(w, CLAUDE, (i, s, d) => w.claude(`old0000${i}`, i === 1 ? readFileSync(join(d, "seat-2.md"), "utf8") : s.prompt, ["전에 본 것\nVERDICT: APPROVE"]));
  assert.ok(old.v);
  const saved = (seats) => seats.flatMap((s, i) => ["--answer", `${s.seat}=${save(w, `now${i}.md`, `지금 ${i}\nVERDICT: APPROVE\n`)}`]);
  const bare = run(["verdicts", "--iter", "1", ...saved(old.json.seats)]).json;
  assert.equal(bare.stop, "seat-verdict");
  assert.doesNotMatch(bare.message, /그대로 부를 명령|old0000/, "that folder's answers are taken, and this run prepared none");
  const now = w.prepare([], { id: "f1f2f3f4", env: CLAUDE });
  w.claude("byhand01", "손으로 쓴 지시로 검토하라", ["blocker\nVERDICT: ITERATE"]);
  for (const cleaned of [false, true]) {
    if (cleaned) assert.equal(run(["cleanup", "--dir", old.d]).code, 0);
    const r = run(["verdicts", "--iter", "1", ...saved(now.json.seats)]).json;
    assert.ok(commandIn(r.message).endsWith(`verdicts --iter 1 --from '${now.d.replace(/\\/g, "/")}'`), r.message);
    const none = recall(w, commandIn(r.message), CLAUDE).json;
    assert.match(none.message, /backbone#1\(plan\), backbone#2\(critic\), backbone-si#3\(critic\) 의 지시 파일을 받은 하위 에이전트가 기록에 없다[^\n]*byhand01\(/);
    assert.doesNotMatch(none.message, /old0000/, `cleaned: ${cleaned}`);
  }
});

test("the seats of an earlier run in the session never stand in for this run's, and are not offered: Codex", (t) => {
  const w = world(t);
  const env = { CODEX_THREAD_ID: PARENT };
  const cat = (d, seat) => [`cat ${join(d, seat.prompt.replace(/\\/g, "/").split("/").pop())}`];
  earlier(w, env, (i, s, d) => w.codex(THREADS[i], PARENT, `/root/old_${i}`, ["전에 본 것\nVERDICT: APPROVE"], { opened: cat(d, s) }));
  const now = w.prepare([], { id: "f1f2f3f4", env });
  w.codex("01a2b773-ff07-7722-9e02-fc5f0dd3e31c", PARENT, "/root/by_hand", ["blocker\nVERDICT: ITERATE"]);
  const r = w.run(["verdicts", "--iter", "1", "--answer", `${DESIGN}=${save(w, "now.md", "지금\nVERDICT: APPROVE\n")}`], env).json;
  const none = recall(w, commandIn(r.message), env).json;
  assert.match(none.message, /기록에 없다[^\n]*\/root\/by_hand/);
  assert.doesNotMatch(none.message, /old_\d/);
  assert.equal(now.code, 0);
});

test("with the ids of both runtimes, the outer session's agents are no record of this run until one is told of its folder", (t) => {
  const both = { ...CLAUDE, CODEX_THREAD_ID: PARENT };
  const sides = {
    "Claude Code started codex exec --ephemeral": [(w) => w.claude("outer001", "바깥 세션의 다른 일", ["끝"]), (w, p) => w.claude("inner001", p.json.seats[0].prompt, ["VERDICT: APPROVE"])],
    "Codex started Claude Code": [(w) => w.codex(THREADS[0], PARENT, "/root/outer", ["끝"]), (w, p) => w.codex(THREADS[1], PARENT, "/root/inner", ["VERDICT: APPROVE"], { opened: [`cat ${join(p.d, "seat-1.md")}`] })],
  };
  for (const [name, [outer, inner]] of Object.entries(sides)) {
    const w = world(t);
    outer(w);
    const p = w.prepare([], { env: both });
    assert.match(w.run(["verdicts", "--iter", "1", "--from", p.d], both).json.message, /하위 에이전트의 기록이 없는 실행이다/, name);
    const files = p.json.seats.flatMap((s, i) => ["--answer", `${s.seat}=${save(w, `b${i}.md`, `근거 ${i}\nVERDICT: APPROVE\n`)}`]);
    const r = w.run(["verdicts", "--iter", "1", ...files], both);
    assert.equal(r.code, 0, `${name}: ${r.json.message}`);
    assert.match(r.json.next[2], /--runtime '<지금 도는 런타임: claude 나 codex>'/, name);
    inner(w, p);
    assert.match(w.run(["verdicts", "--iter", "1", ...files], both).json.message, /파일이나 이름으로 준 답을 받지 않는다/, name);
  }
});

test("an approval waits while another agent with the same seat file is at work; a dissent does not, and one that stopped is passed by name", (t) => {
  const w = world(t);
  const { d, json } = w.prepare();
  json.seats.forEach((s, i) => w.claude(`seat000${i}`, s.prompt, [`근거 ${i}\nVERDICT: APPROVE`]));
  w.claude("second01", json.seats[0].prompt, ["읽는 중"], { working: true });
  const from = ["verdicts", "--iter", "1", "--from", d];
  const r = w.run(from);
  assert.deepEqual([r.code, r.json.stop], [3, "seat-verdict"]);
  assert.match(r.json.message, /backbone#1\(plan\) 의 지시를 받은 다른 에이전트가 아직 끝나지 않았다: second01\.[^\n]*--answer 'backbone#1\(plan\)=seat0000' 를 더한다/);
  assert.equal(w.run([...from, "--answer", `${DESIGN}=seat0000`]).code, 0);
  w.claude("seat0000", json.seats[0].prompt, ["blocker\nVERDICT: ITERATE"]);
  assert.match(w.run(from).json.seatLines[0], /backbone#1\(plan\) ITERATE,/);
});

// A run called init, read nothing of what comes next, fixed what it saw itself, removed the empty folder and ended.
test("init ends with what to write and a prepare command that runs as it is, for the repo it is called in", (t) => {
  const w = world(t);
  const j = w.run(["init"], CLAUDE, w.repo).json;
  assert.equal(Object.keys(j).pop(), "next");
  for (const has of [join(j.dir, "short.md"), join(j.dir, "spec.md"), "좌석을 띄운다", "--verdicts"]) assert.ok(j.next[0].includes(has), has);
  // A skill that has a command for short.md is told to use it; a direct call reads the same step as before after "아니면".
  assert.ok(j.next[0].startsWith(`부른 스킬이 short.md 를 만드는 명령을 주었으면 그 명령으로 만들고 손으로 쓰지 않는다. 아니면 지금 ${join(j.dir, "short.md")} 에 '사용자 요청:' 으로 시작해 요청 문장을 그대로 쓰고, 그 아래 '수용 기준:' 줄 하나와 기준을 쓴다. `));
  writeFileSync(join(j.dir, "short.md"), "사용자 요청: 할 일을 고쳐 줘.\n수용 기준:\n1. a\n");
  writeFileSync(join(j.dir, "spec.md"), "");
  const p = recall(w, j.next[1], CLAUDE);
  assert.equal(p.code, 0, p.stderr);
  assert.equal(p.json.seats.length, 3);
  assert.match(readFileSync(p.json.raw, "utf8"), /^\+two$/m, "the change of that repo");
  const again = w.run(["init"], CLAUDE, w.repo).json;
  assert.notEqual(/--id (\S+)/.exec(again.next[1])[1], /--id (\S+)/.exec(j.next[1])[1], "a new id each round");
  assert.match(w.run(["init"], CLAUDE, w.dir).json.next[1], / --repo '<저장소>' /, "no repo here: none is made up");
});

test("cleanup of a folder no seat has judged from says that the skill does not end so, and what to call; it stops nothing", (t) => {
  const w = world(t);
  w.session("claude-haiku-5-5"); // the session is on record, so no agent there means that none was started
  const cleanup = (d, env = CLAUDE) => {
    const r = w.run(["cleanup", "--dir", d], env);
    assert.deepEqual([r.code, r.json.ok, existsSync(d)], [0, true, false], r.stderr);
    return r;
  };
  const told = (d) => {
    const r = cleanup(d);
    assert.match(r.json.message, /좌석이 판정한 것이 없다\. 이 스킬은 좌석의 판정 없이 끝나지 않는다/);
    assert.ok(r.stderr.includes(r.json.message));
    assert.match(r.json.next[0], /INCONCLUSIVE/, "a run that can seat nobody still ends");
    assert.ok(existsSync(recall(w, r.json.next[1], CLAUDE).json.dir), "the command starts it again");
  };
  told(w.run(["init"], CLAUDE).json.dir);
  told(w.prepare([], { env: CLAUDE }).d);
});

test("cleanup says nothing of it once a seat has judged, for another session's folder, or for an older gate folder", (t) => {
  const w = world(t);
  const quiet = (d, why) => {
    const r = w.run(["cleanup", "--dir", d], CLAUDE);
    assert.deepEqual([r.code, r.json.message, r.json.next, existsSync(d)], [0, undefined, undefined, false], why);
  };
  const old = w.prepare([], { env: { CLAUDE_CODE_SESSION_ID: "gone" } }).d;
  quiet(old, "a run cut short");
  const gates = w.run(["init"], CLAUDE).json.dir;
  writeFileSync(join(gates, "evidence.md"), "{}\n");
  quiet(gates, "a gate folder of an older version");
  const p = w.prepare([], { env: CLAUDE });
  p.json.seats.forEach((s, i) => w.claude(`seat000${i}`, s.prompt, ["a\nVERDICT: ITERATE"]));
  const v = recall(w, p.json.next[1], CLAUDE).json.dir;
  w.run(["cleanup", "--dir", v, "--force"], CLAUDE);
  quiet(p.d, "judged by --from, the record gone first");
  const saved = w.prepare([], { env: CLAUDE });
  const seats = saved.json.seats.flatMap((s) => ["--seat", `${s.seat}=ERROR`]);
  assert.equal(w.run(["verdicts", "--iter", "1", ...seats], CLAUDE).code, 0);
  quiet(saved.d, "a round given up seat by seat, no --from");
  const next = w.run(["init"], CLAUDE).json.dir;
  assert.ok(w.run(["cleanup", "--dir", next], CLAUDE).json.message, "that record is older than this folder");
});
