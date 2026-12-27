// Tests for seat-report.mjs: the finished head of the report and the end word of the quorum rules.
// Run from the repo root: node --test skills/ralph-qa/references/seat-report.test.mjs
import { strict as assert } from "node:assert";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { mkdirSync } from "node:fs";
import { test } from "node:test";
import { world } from "../../../scripts/test-fixtures/seat-world.mjs";
import { exhausted } from "./gate-evidence.mjs";
import { endOf, tally } from "./seat-report.mjs";

const INNER = ["backbone#1(plan)", "backbone#2(critic)", "backbone-si#3(critic)"];
const CODEX = "external:codex(critic)";
const [A, I, E] = ["APPROVE", "ITERATE", "ERROR"];
const values = (...rounds) => rounds.flatMap((r, k) => r.map((verdict, i) => ({ iter: k + 1, seat: [...INNER, CODEX][i], verdict })).filter((v) => v.verdict));
const end = (rounds, o = {}, x = {}) => endOf(tally(values(...rounds), x), { max: 5, ...o }).end;

test("the end word follows the quorum block", () => {
  assert.equal(end([[A, A, A]]), "APPROVE(모델축 미커버 — 저자 요청)");
  assert.equal(end([[A, A, A]], { reasons: ["cli-absent"] }), "APPROVE(모델축 미커버 — 환경)");
  assert.equal(end([[A, A, A, A]]), "APPROVE(3축)");
  assert.equal(end([[I, A, A], [A, A, A]]), "APPROVE(모델축 미커버 — 저자 요청)", "the seat's own later APPROVE lifts its dissent");
  assert.equal(end([[A, I, A]]), "ITERATE", "a majority with one blocker left");
  assert.equal(end([[A, A, E]]), "ITERATE");
  assert.equal(end([[A, A, A, I]]), "ITERATE");
  assert.equal(end([[A, A, A, I]], {}, { weak: [CODEX] }), "APPROVE(3축)", "an unproven external dissent does not block");
  assert.equal(end([[A, A, A]], {}, { blockers: 1 }), "ITERATE", "the author names a blocker still open");
  assert.equal(end([[A, A, A]], { gateOk: false }), "ITERATE");
});

test("what ends as INCONCLUSIVE, and the limit", () => {
  for (const [rounds, o, x] of [
    [[[A, A, A, A], [A, A, A]]], [[[A, A, E], [A, A, E]]], [[[A, A]]], [[]], [[[A, A, A]], {}, { foreign: [INNER[0]] }], [[[A, A, A]], { again: "x" }], [[[A, I, A]], { max: 1 }],
    [[[A, A, A, I], [A, A, A, E], [A, A, A, A]].slice(0, 2), { max: 2 }],
  ]) assert.equal(end(rounds, o, x), "INCONCLUSIVE", JSON.stringify([rounds, o, x]));
  const spent = (gateOk, quorumWithoutGate) => exhausted({ blockers: 0, quorumWithoutGate, gateOk });
  assert.equal(end([[A, A, A]], { max: 1, gateOk: false }), spent(false, true));
  assert.equal(end([[A, A, E]], { max: 1, gateOk: false }), spent(false, false));
  assert.equal(end([[A, A, E]], { max: 1 }), spent(null, false));
});

function judged(w, rounds, prompts = null) {
  let dir = null;
  rounds.forEach((r, k) => {
    const p = w.prepare(dir ? ["--verdicts", dir] : [], { id: `a1b2c3d${k}` }).json;
    const ids = r.map((v, i) => w.claude(`it${k}seat${i}`, prompts?.[i] ?? p.seats[i].prompt, [`답\nVERDICT: ${v}`]));
    dir = w.run(["verdicts", ...(dir ? ["--dir", dir] : []), "--iter", String(k + 1), ...ids.flatMap((id, i) => ["--answer", `${INNER[i]}=${id}`])]).json.dir;
  });
  return dir;
}

test("a run with no external flag: the whole template, in its order, on stdout and in report.md", (t) => {
  const w = world(t);
  const v = judged(w, [[A, I, I], [A, A, A]]);
  const r = w.run(["report", "--dir", v, "--runtime", "claude", "--no-gates", "문서 검토"]);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.json.text, [
    "프로브(관측): 미실행 (외부 플래그 없음)",
    "선택(관측): 없음",
    "좌석(선언): 내부 3 (출처-독립 1 포함) / 외부 0 (사유: no-flag) — authorFamily=claude(runtime)",
    "            반복 1 = {backbone#1(plan) APPROVE, backbone#2(critic) ITERATE, backbone-si#3(critic) ITERATE}",
    "            반복 2 = {backbone#1(plan) APPROVE, backbone#2(critic) APPROVE, backbone-si#3(critic) APPROVE}",
    "외부 전송(선언): 없음",
    "백본(선언): type=Plan · model=claude-haiku-5-5(상속) · strength=세션 상속(low)",
    "독립성 축: 컨텍스트 ◐ / 프레이밍 ✅ / 모델 ⬜",
    "게이트: 선언 없음(문서 검토)",
    "판정: APPROVE(모델축 미커버 — 저자 요청) — 내부 3/3, 외부 0, 미해소 blocker 0, ERROR 0, 좌석 상실 0",
    "반복: 2/5",
  ]);
  assert.equal(r.json.end, "APPROVE(모델축 미커버 — 저자 요청)");
  assert.equal(readFileSync(r.json.file, "utf8"), `${r.json.text.join("\n")}\n`);
});

test("a seat told something other than prepare's line is named, and the source-independent one costs the framing mark", (t) => {
  const w = world(t);
  const text = w.run(["report", "--dir", judged(w, [[A, A, A]], [undefined, undefined, "이 diff 를 보라"]), "--runtime", "claude", "--no-gates", "x"]).json.text.join("\n");
  assert.match(text, /프레이밍 ⬜\(backbone-si#3\(critic\) 의 지시가 prepare 의 것이 아님\)/);
  assert.match(text, /\n알림: prepare 가 낸 한 줄이 아닌 지시를 받은 좌석: 반복 1 backbone-si#3\(critic\)$/);
});

test("external seats and gates: the contract's lines from the flags and the gate block as it was written", (t) => {
  const w = world(t);
  const v = judged(w, [[A, A, A]]);
  w.run(["verdicts", "--dir", v, "--iter", "1", "--seat", `${CODEX}=APPROVE`]);
  const g = join(dirname(v), "ralph-qa-gates.abc123");
  mkdirSync(g, { mode: 0o700 });
  writeFileSync(join(g, ".ralph-qa-gates"), "");
  const args = ["report", "--dir", v, "--runtime", "codex", "--gates", g, "--external", "codex=gpt-5.6-sol", "--probe", "runtime=claude codex=ask(a|b)", "--choice", "codex → gpt-5.6-sol (사용자 선택)",
    "--sent", "외부 전송(선언): codex 는 config.toml 의 프로바이더, 페이로드 10B, 비밀 검사 0건, 보내지 않은 새 파일 0", "--cleaned", "게이트 기록 폴더는 호출자가 지움(<g>)"];
  assert.equal(w.run(args).json.stop, "seat-verdict", "no gate text yet");
  const block = ["게이트(관측): 반복 1, 지문 f(판정 시점과 같음)", "              tests = pass `npm test` 종료 0", "              연언항 = 참"];
  writeFileSync(join(g, "gate-block.md"), `${block.join("\n")}\n`);
  const text = w.run(args).json.text;
  assert.deepEqual(text.slice(0, 4), ["프로브(관측): runtime=claude codex=ask(a|b)", "선택(관측): codex → gpt-5.6-sol (사용자 선택)", "좌석(선언): 내부 3 (출처-독립 1 포함) / 외부 1 = codex(gpt-5.6-sol)", "            — authorFamily=gpt(runtime)"]);
  assert.equal(text[5], "외부 전송(선언): codex 는 config.toml 의 프로바이더, 페이로드 10B, 비밀 검사 0건, 보내지 않은 새 파일 0");
  assert.deepEqual(text.slice(8), [...block, "게이트(신고): 없음", "시나리오 커버리지(선언): 미상", "정리(관측): 게이트 기록 폴더는 호출자가 지움(<g>)",
    "판정: APPROVE(3축) — 내부 3/3, 외부 1/1, 미해소 blocker 0, ERROR 0, 좌석 상실 0", "반복: 1/5"]);
  writeFileSync(join(g, "gate-block.md"), block.join("\n").replace("참", "거짓"));
  assert.equal(w.run(args).json.end, "ITERATE");
  assert.ok(basename(g).startsWith("ralph-qa-gates."));
});

test("no seat could start: a report without a record; flags that do not fit stop", (t) => {
  const w = world(t);
  const none = w.run(["report", "--runtime", "codex", "--no-gates", "x"]).json.text;
  assert.match(none.join("\n"), /\n판정: INCONCLUSIVE — 좌석 총합 0 — 내부 0\/0, 외부 0, [^\n]*\n {6}다음 행동: 백본을 띄울 수 있는 세션에서 재실행\n반복: 0\/5$/);
  for (const args of [[], ["--no-gates", "x", "--gates", "/x"], ["--no-gates", "x", "--reason", "lazy"], ["--no-gates", "a\nb"]]) assert.equal(w.run(["report", "--runtime", "claude", ...args]).json.stop, "seat-verdict", args.join(" "));
  assert.equal(w.run(["report", "--runtime", "gpt", "--no-gates", "x"]).json.stop, "seat-verdict");
});
