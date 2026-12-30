// Tests for seat-report.mjs: the finished head of the report and the end word of the quorum rules.
// Run from the repo root: node --test skills/ralph-qa/references/seat-report.test.mjs
import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { world } from "../../../scripts/test-fixtures/seat-world.mjs";
import { exhausted } from "./gate-evidence.mjs";
import { endOf, nextStep, report as reportOf, tally } from "./seat-report.mjs";
import { FILES_ONLY } from "./test-summary.mjs";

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
  assert.equal(end([[A, A, A, I]], {}, { weak: [`1=${CODEX}`] }), "APPROVE(3축)", "an unproven external dissent does not block");
  assert.equal(end([[A, A, A, I], [A, A, A, I]], {}, { weak: [`2=${CODEX}`] }), "ITERATE", "the proven dissent of the iteration before still stands");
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
    dir = w.run(["verdicts", ...(dir ? ["--dir", dir] : []), "--iter", String(k + 1), "--from", p.dir, ...ids.flatMap((id, i) => ["--answer", `${INNER[i]}=${id}`])]).json.dir;
  });
  return dir;
}

test("a run with no external flag: the whole template, in its order, on stdout and in report.md", (t) => {
  const w = world(t);
  w.session("claude-haiku-5-5");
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
    "백본(선언): type=Plan · model=claude-haiku-5-5(상속) · strength=세션 상속(low) · 세션 모델(claude-haiku-5-5, 전사에서 잼)과 같음(정족수에 셈)",
    "독립성 축: 컨텍스트 ◐ / 프레이밍 ✅ / 모델 ⬜",
    "게이트: 선언 없음(문서 검토)",
    "저자 시험(신고, 게이트 증거 아님): 미상",
    "판정: APPROVE(모델축 미커버 — 저자 요청) — 내부 3/3, 외부 0, 미해소 blocker 0, ERROR 0, 좌석 상실 0",
    "반복: 2/5",
  ]);
  assert.equal(r.json.end, "APPROVE(모델축 미커버 — 저자 요청)");
  assert.equal(Object.keys(r.json).pop(), "note", "the last thing the output says");
  assert.match(r.json.note, /모델 이름은 세션의 전사에서 잰 값이다\. 자기가 아는 이름과 달라도 고치거나 말을 덧붙이지 않는다/);
  assert.equal(readFileSync(r.json.file, "utf8"), `${r.json.text.join("\n")}\n`);
});

test("without gates the author's own test run is a line of its own after a fix, asked for when missing, and never evidence", (t) => {
  const w = world(t);
  const report = (dir, ...more) => w.run(["report", "--dir", dir, "--runtime", "claude", ...more]);
  const once = report(judged(w, [[A, A, A]]), "--no-gates", "x").json;
  assert.ok(!once.todo && !once.text.some((l) => l.startsWith("저자 시험")), "nothing was fixed in one round");
  const v = judged(w, [[A, I, A], [A, A, A]]);
  const bare = report(v, "--no-gates", "x").json;
  assert.match(bare.todo, /`저자 시험` 이 미상이다\.[^\n]*--author-tests '/);
  const said = report(v, "--no-gates", "x", "--author-tests", "npm test, 종료 1").json;
  assert.equal(said.todo, undefined);
  const at = said.text.indexOf("게이트: 선언 없음(x)");
  assert.equal(said.text[at + 1], "저자 시험(신고, 게이트 증거 아님): npm test, 종료 1");
  assert.equal(said.end, bare.end, "the quorum does not count it");
  assert.equal(report(v, "--gates", w.dir, "--author-tests", "npm test").json.stop, "seat-verdict", "with gates the record speaks");
});

test("a weak test an earlier round named and the last one does not is marked as not looked at again", (t) => {
  const w = world(t);
  const note = (s) => `시험 약점(참고): ${s}\n`;
  let dir = null;
  [["a.mjs:1 옛것", "b.mjs:2 그대로"], ["b.mjs:2 그대로"]].forEach((weak, k) => {
    const p = w.prepare(dir ? ["--verdicts", dir] : [], { id: `a1b2c3d${k}` });
    p.json.seats.forEach((s, i) => w.claude(`it${k}seat${i}`, s.prompt, [`${i === 2 ? weak.map(note).join("") : "답\n"}VERDICT: ${k ? A : I}`]));
    dir = w.run(["verdicts", ...(dir ? ["--dir", dir] : []), "--iter", String(k + 1), "--from", p.d]).json.dir;
  });
  const lines = w.run(["report", "--dir", dir, "--runtime", "claude", "--no-gates", "x"]).json.text.filter((l) => l.includes("시험 약점"));
  assert.deepEqual(lines, [`알림: 시험 약점(참고), 반복 1 ${INNER[2]}(마지막 반복의 답에 없음. 고쳐졌는지 확인하지 않음): a.mjs:1 옛것`, `알림: 시험 약점(참고), 반복 2 ${INNER[2]}: b.mjs:2 그대로`]);
});

test("a weak test keeps its own code marks, however its label is marked", (t) => {
  const w = world(t);
  const forms = [["시험 약점(참고): `a.mjs:1` 은 종료 코드만 봄", "`a.mjs:1` 은 종료 코드만 봄"], ["- **시험 약점(참고):** `b.mjs:2` 는 x", "`b.mjs:2` 는 x"], ["`시험 약점(참고)`: `c.mjs:3`", "`c.mjs:3`"], ["> * `시험 약점(참고):` `d.mjs:4`", "`d.mjs:4`"],
    ["`시험 약점(참고): e.mjs:5 는 x`", "e.mjs:5 는 x"], ["**시험 약점(참고)**\uff1a **f.mjs:6** 은 x", "**f.mjs:6** 은 x"], ["**시험 약점(참고):**g.mjs:7", "g.mjs:7"], ["**`시험 약점(참고)`:** h.mjs:8 의 `x`", "h.mjs:8 의 `x`"], ["시험 약점(참고): i.mjs:9 와 `y`", "i.mjs:9 와 `y`"]];
  const p = w.prepare();
  p.json.seats.forEach((s, i) => w.claude(`weak${i}x`, s.prompt, [`${i === 2 ? `${forms.map(([l]) => l).join("\n")}\n` : "답\n"}VERDICT: ${A}`]));
  const { dir } = w.run(["verdicts", "--iter", "1", "--from", p.d]).json;
  const said = w.run(["report", "--dir", dir, "--runtime", "claude", "--no-gates", "x"]).json.text.filter((l) => l.includes("시험 약점"));
  assert.deepEqual(said, forms.map(([, what]) => `알림: 시험 약점(참고), 반복 1 ${INNER[2]}: ${what}`));
});

// The round that ended a run INCONCLUSIVE (seat-files.test.mjs) as the seats are now told to answer it.
test("two rules that cannot both be kept are the user's to decide: the report says so, and nothing else in it changes", (t) => {
  const w = world(t);
  const line = "두 기준이 부딪침. 사용자가 정할 것: README 대로 A-Z 만 바꿈 또는 전처럼 ΟΣ 도 바꿈";
  const answers = [[`${line}\n`, "- **두 기준이 부딪침.** 사용자가 정할 것: `ΟΣ` 를 둠 또는 바꿈\n", "`두 기준이 부딪침. 사용자가 정할 것: <이쪽> 또는 <저쪽>` 으로 적을 것이 없다\n두 기준이 부딪침. 사용자가 정할 것: 없음.\n"], ["좋다\n", `참고: \`${line}\`\n`, "좋다\n"]];
  let dir = null;
  const reports = answers.map((said, k) => {
    const p = w.prepare(dir ? ["--verdicts", dir] : [], { id: `a1b2c3d${k}` });
    p.json.seats.forEach((s, i) => w.claude(`it${k}seat${i}`, s.prompt, [`${said[i]}VERDICT: ${A}`]));
    dir = w.run(["verdicts", ...(dir ? ["--dir", dir] : []), "--iter", String(k + 1), "--from", p.d]).json.dir;
    return w.run(["report", "--dir", dir, "--runtime", "claude", "--no-gates", "x"]).json;
  });
  const told = (r) => r.text.filter((l) => l.includes("사용자가 정할 것"));
  const what = line.slice(line.indexOf(": ") + 2);
  assert.deepEqual(told(reports[0]), [`알림: 사용자가 정할 것(두 기준이 부딪침), 반복 1 ${INNER[0]}: ${what}`, `알림: 사용자가 정할 것(두 기준이 부딪침), 반복 1 ${INNER[1]}: \`ΟΣ\` 를 둠 또는 바꿈`]);
  assert.deepEqual(told(reports[1]), [`알림: 사용자가 정할 것(두 기준이 부딪침), 반복 2 ${INNER[1]}: ${what}`, `알림: 사용자가 정할 것(두 기준이 부딪침), 반복 1 ${INNER[1]}(마지막 반복의 답에 없음. 풀렸는지 확인하지 않음): \`ΟΣ\` 를 둠 또는 바꿈`]);
  for (const r of reports) assert.equal(r.end, "APPROVE(모델축 미커버 — 저자 요청)", "a note is no blocker");
});

test("a seat told something other than prepare's line is named, and the source-independent one costs the framing mark", (t) => {
  const w = world(t);
  const text = w.run(["report", "--dir", judged(w, [[A, A, A]], [undefined, undefined, "이 diff 를 보라"]), "--runtime", "claude", "--no-gates", "x"]).json.text.join("\n");
  assert.match(text, /프레이밍 ⬜\(backbone-si#3\(critic\) 의 지시가 prepare 의 것이 아님\)/);
  assert.match(text, /\n알림: prepare 가 낸 한 줄이 아닌 지시를 받은 좌석: 반복 1 backbone-si#3\(critic\)$/);
});

const GATE = fileURLToPath(new URL("./gate-evidence.mjs", import.meta.url));
// A real gate folder: `gate(k)` runs the one gate for iteration k and writes gate-block.md.
function gates(w) {
  const call = (args, cwd = w.repo) => JSON.parse(spawnSync(process.execPath, [GATE, ...args, "--cwd", cwd], { encoding: "utf8", env: { ...process.env, HOME: w.home, USERPROFILE: w.home, TEMP: w.base, TMP: w.base, TMPDIR: w.base, XDG_RUNTIME_DIR: w.base, GIT_CONFIG_NOSYSTEM: "1" }, timeout: 60000 }).stdout);
  const dir = call(["init"]).dir;
  const judge = (k) => call(["gate", "--dir", dir, "--gates", "tests", "--iter", String(k)]);
  return { dir, call, judge, gate: (k, cmd = "git --version") => { call(["run", "--dir", dir, "--id", "tests", "--cmd", cmd, "--timeout", "30", "--iter", String(k)]); return judge(k); } };
}

// A run that had spent --max fixed one more file and ran the gate again: its report said (판정 시점과 같음) of a tree no seat had seen.
test("a file changed after the last verdict is named, and the gate line no longer says it is the judged tree", (t) => {
  const w = world(t);
  const g = gates(w);
  const v = judged(w, [[A, A, A]]);
  g.gate(1);
  const report = (...more) => w.run(["report", "--dir", v, "--runtime", "claude", ...(more.length ? more : ["--gates", g.dir, "--cleaned", "x"])]).json.text;
  const told = (text) => text.filter((l) => l.includes("좌석이 보지 않은 변경"));
  const same = report();
  assert.deepEqual(told(same), []);
  assert.ok(same.some((l) => l.endsWith("(판정 시점과 같음)")));
  // a commit of what the seats saw, and what OMX writes for itself, are no change
  mkdirSync(join(w.repo, ".omx", "state"), { recursive: true });
  writeFileSync(join(w.repo, ".omx", "state", "s.json"), "{}\n");
  w.git("commit", "-qam", "work");
  assert.equal(report("--no-gates", "x"), undefined, "sent back once for the gates on record");
  assert.deepEqual(told(report("--no-gates", "x")), []);
  writeFileSync(join(w.repo, "a.txt"), "three\n");
  writeFileSync(join(w.repo, "새 파일.txt"), "new\n");
  g.gate(2);
  const line = "좌석이 보지 않은 변경 있음: a.txt, 새 파일.txt — 반복 1 의 좌석이 입력을 받은 뒤 바뀜";
  const text = report();
  assert.deepEqual(told(text), [line]);
  assert.equal(text.indexOf(line), text.findIndex((l) => l.startsWith("판정: APPROVE")) - 1, "right before the end word, an APPROVE too");
  assert.ok(text.some((l) => l.startsWith("게이트(관측): 반복 2,") && l.endsWith("(마지막 gate 때와 같음, 좌석이 본 것과 다름)")));
  assert.ok(!text.some((l) => l.includes("판정 시점과 같음")));
  assert.deepEqual(told(report("--no-gates", "x")), [line], "without gates too");
  writeFileSync(join(w.repo, "a.txt"), "one\n");
  rmSync(join(w.repo, "새 파일.txt"));
  assert.deepEqual(told(report("--no-gates", "x")), ["좌석이 보지 않은 변경 있음: a.txt — 반복 1 의 좌석이 입력을 받은 뒤 바뀜"], "taken back to before the work");
  rmSync(join(v, "seen-1.md"));
  const none = report("--no-gates", "x");
  assert.deepEqual([told(none), none[none.length - 1]], [[], "알림: 반복 1 의 좌석이 본 작업 트리의 기록이 없거나 저장소를 읽지 못해(기록은 verdicts --from 이 남김) 그 뒤에 바뀐 파일이 있는지 확인하지 못함"]);
});

test("a file under review outside the diff is held too, and an output of the run that went with its folder is not", (t) => {
  const w = world(t);
  const [doc, out] = ["doc.md", "out.md"].map((n) => join(w.dir, n));
  for (const f of [doc, out]) writeFileSync(f, "x\n");
  const p = w.prepare([], { spec: `review ${doc}\nreview ${out}\n` });
  p.json.seats.forEach((s, i) => w.claude(`doc${i}`, s.prompt, [`답\nVERDICT: ${A}`]));
  const { dir } = w.run(["verdicts", "--iter", "1", "--from", p.d]).json;
  rmSync(out);
  const told = () => w.run(["report", "--dir", dir, "--runtime", "claude", "--no-gates", "x"]).json.text.filter((l) => l.includes("좌석이 보지 않은 변경"));
  assert.deepEqual(told(), []);
  writeFileSync(doc, "y\n");
  assert.deepEqual(told(), [`좌석이 보지 않은 변경 있음: ${doc} — 반복 1 의 좌석이 입력을 받은 뒤 바뀜`]);
});

test("the author's plan in raw.md costs the framing mark by itself, whichever round it was in", (t) => {
  const w = world(t);
  mkdirSync(join(w.repo, ".omx", "plans"), { recursive: true });
  writeFileSync(join(w.repo, ".omx", "plans", "prd-a.md"), "plan\n");
  const round = (k, spec, dir) => {
    const flags = dir ? ["--verdicts", dir] : [];
    const first = w.prepare(flags, { id: `a1b2c3d${k}`, spec });
    const p = first.json.stop === "author-text" ? { d: first.d, ...w.run(["prepare", "--dir", first.d, "--repo", w.repo, "--base", "HEAD", "--id", `a1b2c3d${k}`, ...flags]) } : first;
    p.json.seats.forEach((s, i) => w.claude(`it${k}seat${i}`, s.prompt, [`답\nVERDICT: ${A}`]));
    return w.run(["verdicts", ...(dir ? ["--dir", dir] : []), "--iter", String(k), "--from", p.d]).json.dir;
  };
  const axis = (dir) => w.run(["report", "--dir", dir, "--runtime", "claude", "--no-gates", "x"]).json.text.find((l) => l.startsWith("독립성 축"));
  const dir = round(1, "file README.md\n");
  assert.match(axis(dir), /프레이밍 ✅/);
  round(2, "file .omx/plans/prd-a.md\n", dir);
  round(3, "", dir);
  assert.match(axis(dir), /프레이밍 ⬜\(반복 2 의 raw\.md 에 저자의 글이 실림: \.omx\/plans\/prd-a\.md\) \//);
});

// A run answered a blocker with a note it wrote into the temp folder, `review <the note>`, and reported 프레이밍 ✅.
test("a note the author wrote in this session is sent back once, and costs the framing mark when it goes in all the same", (t) => {
  const w = world(t);
  const env = { CLAUDE_CODE_SESSION_ID: "s1" };
  w.session("claude-haiku-5-5", new Date(Date.now() - 3600000).toISOString());
  const note = join(w.base, "ralph-qa-baseline-note.md");
  writeFileSync(note, "기준선에 관한 사실(저자가 씀)\n");
  const axis = (p) => {
    p.seats.forEach((s, i) => w.claude(`n${i}${basename(p.dir).slice(-6)}`, s.prompt, [`답\nVERDICT: ${A}`]));
    const v = w.run(["verdicts", "--iter", "1", "--from", p.dir], env).json.dir;
    return w.run(["report", "--dir", v, "--runtime", "claude", "--no-gates", "x"], env).json.text.find((l) => l.startsWith("독립성 축"));
  };
  const spec = `file README.md\nreview ${note}\n`;
  const first = w.prepare([], { spec, env });
  assert.deepEqual([first.json.ok, first.json.stop, first.json.detail], [false, "author-text", ["ralph-qa-baseline-note.md"]]);
  const again = (d) => w.run(["prepare", "--dir", d, "--repo", w.repo, "--base", "HEAD", "--id", "a1b2c3d4"], env).json;
  const kept = again(first.d);
  assert.match(kept.todo, /저자의 글이 있다: ralph-qa-baseline-note\.md\./);
  assert.match(axis(kept), /프레이밍 ⬜\(반복 1 의 raw\.md 에 저자의 글이 실림: ralph-qa-baseline-note\.md\) \//);
  const second = w.prepare([], { spec, env, id: "a1b2c3d5" });
  assert.equal(second.json.stop, "author-text", "each folder once");
  writeFileSync(join(second.d, "spec.md"), "file README.md\n");
  assert.match(axis(again(second.d)), /프레이밍 ✅/);
});

test("external seats and gates: the contract's lines from the flags and the gate block as it was written", (t) => {
  const w = world(t);
  const v = judged(w, [[A, A, A]]);
  w.run(["verdicts", "--dir", v, "--iter", "1", "--seat", `${CODEX}=APPROVE`]);
  const g = gates(w);
  const args = ["report", "--dir", v, "--runtime", "codex", "--gates", g.dir, "--external", "codex=gpt-5.6-sol", "--split", "codex=2", "--probe", "runtime=claude codex=ask(a|b)", "--choice", "codex → gpt-5.6-sol (사용자 선택)",
    "--sent", "외부 전송(선언): codex 는 config.toml 의 프로바이더, 페이로드 10B, 비밀 검사 0건, 보내지 않은 새 파일 0", "--cleaned", `게이트 기록 폴더는 호출자가 지움(${g.dir})`];
  assert.equal(w.run(args).json.stop, "seat-verdict", "no gate text yet");
  g.gate(1);
  const block = readFileSync(join(g.dir, "gate-block.md"), "utf8").trimEnd().split("\n");
  assert.match(block[block.length - 1], /연언항 = 참$/);
  assert.match(w.run(args.slice(0, -2)).json.todo, /--cleaned [^\n]*다시 부른다[^\n]*<v> 를 지우면 보고를 다시 만들 수 없다/, "asked for while <v> is still there");
  const made = w.run(args).json;
  assert.match(made.todo, /^all-in-one 이나 ultra-init 이 불렀으면 [^\n]*cleanup 하기 전에 --plan '<계획 파일>'[^\n]*다른 스킬이 불렀으면 그대로 둔다$/, "a caller's gate folder and no plan");
  const text = made.text;
  assert.deepEqual(text.slice(0, 4), ["프로브(관측): runtime=claude codex=ask(a|b)", "선택(관측): codex → gpt-5.6-sol (사용자 선택)", "좌석(선언): 내부 3 (출처-독립 1 포함) / 외부 1 = codex(gpt-5.6-sol, 분할 2)", "            — authorFamily=gpt(runtime)"]);
  assert.equal(text[5], "외부 전송(선언): codex 는 config.toml 의 프로바이더, 페이로드 10B, 비밀 검사 0건, 보내지 않은 새 파일 0");
  assert.deepEqual(text.slice(8), [...block, "시험: 고치기 전 읽지 못함(반복 0 의 기록 없음), 지금 읽지 못함(출력에서 시험 수를 적은 요약을 찾지 못함) — tests 게이트의 반복 0, 1 출력에서 읽음", "게이트(신고): 없음", "시나리오 커버리지(선언): 미상", `정리(관측): 게이트 기록 폴더는 호출자가 지움(${g.dir})`,
    "판정: APPROVE(3축) — 내부 3/3, 외부 1/1, 미해소 blocker 0, ERROR 0, 좌석 상실 0", "반복: 1/5"]);
  g.gate(2, "git no-such-command");
  assert.equal(w.run(args).json.end, "ITERATE");
});

test("the number of tests is read from the outputs of iteration 0 and of the judged one, never one between, or said to be unread", (t) => {
  const w = world(t), v = judged(w, [[A, I, A], [A, A, A]]), g = gates(w);
  const script = join(w.base, "suite.mjs"), cmd = `node "${script.replace(/\\/g, "/")}"`;
  const suite = (k, text, command = cmd) => { writeFileSync(script, `console.log(${JSON.stringify(text)});\n`); return g.gate(k, command); };
  const spec = (n) => `ℹ tests ${n}\nℹ suites 0\nℹ pass ${n}\nℹ fail 0`;
  const line = () => w.run(["report", "--dir", v, "--runtime", "claude", "--gates", g.dir]).json.text.find((l) => l.startsWith("시험:"));
  const from = (k) => ` — tests 게이트의 반복 0, ${k} 출력에서 읽음`;
  suite(0, spec(1));
  suite(1, spec(7));
  suite(2, spec(12));
  assert.equal(line(), `시험: 고치기 전 1개, 지금 12개${from(2)}`);
  suite(3, "ok");
  assert.equal(line(), `시험: 고치기 전 1개, 지금 읽지 못함(출력에서 시험 수를 적은 요약을 찾지 못함)${from(3)}`);
  suite(4, `${spec(3)}\n${spec(4)}`, `${cmd} all`);
  assert.equal(line(), `시험: 고치기 전 1개, 지금 7개(요약 2개의 합: 3, 4)${from(4)}. 두 반복의 명령이 다름`);
  const file = join(g.dir, "evidence.md"), kept = readFileSync(file, "utf8"), records = kept.split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l));
  assert.ok(records.every((r) => typeof r.pipesLost === "boolean"), "run notes whether node --test could count there");
  const rewrite = (change) => writeFileSync(file, records.map((r) => `${JSON.stringify({ ...r, ...change(r) })}\n`).join(""));
  rewrite((r) => ({ pipesLost: r.iter === 0 }));
  assert.equal(line(), `시험: 고치기 전 읽지 못함(${FILES_ONLY}), 지금 7개(요약 2개의 합: 3, 4)${from(4)}. 두 반복의 명령이 다름`);
  assert.match(line(), /^시험: 고치기 전 읽지 못함\([^\n]*건너뛴 시험이 있었는지도 알 수 없음\./, "its summary says skipped 0 there");
  rewrite(() => ({ pipesLost: undefined }));
  assert.match(line(), /^시험: 고치기 전 1개, 지금 7개/, "a record of an older version is read as before");
  writeFileSync(file, kept);
  const base = records.find((r) => r.iter === 0);
  writeFileSync(base.output, spec(9));
  assert.match(line(), /^시험: 고치기 전 읽지 못함\(출력 파일이 기록 뒤에 바뀜\), 지금 7개/);
  rmSync(base.output);
  assert.match(line(), /^시험: 고치기 전 읽지 못함\(출력 파일 없음\), 지금 7개/);
});

test("a placeholder left as it stood stops the report, with the command to call when the folder is known", (t) => {
  const w = world(t), v = judged(w, [[A, A, A]]), g = gates(w);
  g.gate(1);
  const report = (...flags) => w.run(["report", "--dir", v, "--runtime", "claude", ...flags]).json;
  const slash = (p) => p.replace(/\\/g, "/");
  const left = report("--gates", g.dir, "--cleaned", "게이트 기록 폴더는 호출자가 지움(<g>)");
  assert.equal(left.stop, "seat-verdict");
  assert.match(left.message, /--cleaned 의 <g>\. 이 명령으로 다시 부른다: node /);
  assert.ok(slash(left.message).endsWith(`--cleaned '게이트 기록 폴더는 호출자가 지움(${slash(g.dir)})'`), left.message);
  assert.match(report("--gates", g.dir, "--cleaned", "<게이트 기록 폴더의 정리>").message, /<게이트 기록 폴더의 정리> 자리에 실제 값을 넣어 다시 부른다/);
  assert.match(report("--no-gates", "<까닭>").message, /--no-gates 의 <까닭>/);
  assert.match(report("--gates", "<g>").message, /--gates 의 <g>\. <g> 자리에 실제 값을/);
  const typed = () => report("--no-gates", "Map<K> 의 타입만 고침, 3 < 5");
  assert.match(typed().message, /게이트를 돌린 기록이 있다/, "no placeholder: what is asked about is the gate run");
  assert.match(typed().end, /^APPROVE/);
});

test("a caller's plan and its cost limit stand on top of the text, and a plan that is not there stops the report", (t) => {
  const w = world(t), v = judged(w, [[A, A, A]]), plans = join(w.dir, "p 1", ".omc", "plans"), at = (name) => join(plans, name);
  mkdirSync(plans, { recursive: true });
  for (const name of ["prd-a.md", "test-spec-a.md"]) writeFileSync(at(name), "계획\n");
  writeFileSync(at("run-cost.json"), JSON.stringify({ session: "s1", how: "free", said: "한도 없이" }));
  const report = (runtime, ...flags) => w.run(["report", "--dir", v, "--runtime", runtime, "--no-gates", "x", ...flags], { CLAUDE_CODE_SESSION_ID: "s1" }).json;
  const bare = report("claude").text, both = ["--plan", at("prd-a.md"), "--plan", at("test-spec-a.md")];
  assert.deepEqual(report("claude", ...both).text, [`계획: ${at("prd-a.md")}, ${at("test-spec-a.md")}`, '비용 한도: 사용자의 답("한도 없이")대로 한도 없이 진행함', ...bare]);
  const codex = report("codex", ...both, "--plan-by", "계획: banker 대체 절차(spawn_agent 에 agent_type 없음), 2회차 합의,");
  assert.equal(codex.text[0], `계획: banker 대체 절차(spawn_agent 에 agent_type 없음), 2회차 합의, ${at("prd-a.md")}, ${at("test-spec-a.md")}`);
  assert.match(codex.text[1], /^프로브\(관측\)/, "Codex's ralph asks for no limit");
  assert.equal(readFileSync(codex.file, "utf8"), `${codex.text.join("\n")}\n`);
  // a Codex run put both paths into --plan-by as well, and the line named each of them twice
  const line = (by) => report("codex", ...both, "--plan-by", by).text[0];
  assert.equal(line(`계획: banker 대체 절차, 1회차 합의, ${at("prd-a.md")}, ${at("test-spec-a.md")}`), `계획: banker 대체 절차, 1회차 합의, ${at("prd-a.md")}, ${at("test-spec-a.md")}`);
  assert.equal(line(`1회차 합의(${at("prd-a.md")})`), `계획: 1회차 합의(${at("prd-a.md")}), ${at("test-spec-a.md")}`, "only the path already there is left out");
  assert.equal(line(`${at("prd-a.md")}.bak 에서 옮김`), `계획: ${at("prd-a.md")}.bak 에서 옮김, ${at("prd-a.md")}, ${at("test-spec-a.md")}`, "a longer path is another file");
  assert.match(report("claude", "--plan", at("gone.md")).message, /--plan 의 파일이 없다: [^\n]*gone\.md/);
  assert.equal(report("claude", "--plan-by", "x").stop, "seat-verdict");
});

test("a gate text of a tree that has changed since stops the report until the gate is run again", (t) => {
  const w = world(t);
  const v = judged(w, [[I, A, A], [A, A, A]]);
  const g = gates(w);
  const args = ["report", "--dir", v, "--runtime", "claude", "--gates", g.dir];
  g.gate(1);
  assert.match(w.run(args).json.end, /^APPROVE/, "the caller's round number need not be the iteration's");
  writeFileSync(join(w.repo, "a.txt"), "three\n");
  const r = w.run(args);
  assert.deepEqual([r.code, r.json.stop], [3, "seat-verdict"]);
  assert.match(r.json.message, /마지막 gate 뒤에 작업 트리가 바뀌었다/);
  g.gate(2);
  assert.match(w.run(args).json.end, /^APPROVE/);
  writeFileSync(join(g.dir, "evidence.md"), "");
  assert.match(w.run(args).json.message, /돌린 기록이 evidence\.md 에 없다/);
});

test("every gate record the judgement used is held to its own folder, not the last one alone", (t) => {
  const w = world(t);
  const v = judged(w, [[A, A, A]]);
  const g = gates(w);
  const copy = join(w.dir, "copy");
  assert.equal(w.git("worktree", "add", "-q", "--detach", copy).status, 0);
  writeFileSync(join(copy, "a.txt"), "two\n");
  const run = (id, cwd, iter) => g.call(["run", "--dir", g.dir, "--id", id, "--cmd", "git --version", "--timeout", "30", "--iter", iter], cwd);
  const report = () => w.run(["report", "--dir", v, "--runtime", "claude", "--gates", g.dir]).json;
  assert.equal(run("tests", w.repo, "1").fingerprint, run("lint", copy, "1").fingerprint, "the copy starts as the same tree");
  assert.equal(g.call(["gate", "--dir", g.dir, "--gates", "tests,lint", "--iter", "1"]).ok, true);
  assert.match(report().end, /^APPROVE/);
  writeFileSync(join(w.repo, "a.txt"), "three\n");
  assert.match(String(report().message), /마지막 gate 뒤에 작업 트리가 바뀌었다/, "the folder of the first record has changed");
  // a gate that was not declared, and a record of another iteration, are no part of the judgement
  writeFileSync(join(w.repo, "a.txt"), "two\n");
  run("tests", w.repo, "2");
  run("lint", copy, "2");
  assert.equal(g.call(["gate", "--dir", g.dir, "--gates", "tests", "--iter", "2"]).ok, true);
  writeFileSync(join(copy, "a.txt"), "three\n");
  assert.match(String(report().end), /^APPROVE/);
});

test("a quorum that waits only for reruns of a gate that failed once: the same iteration, never the limit or a new one", () => {
  const rerun = { iter: "2", gates: ["tests 2회"], commands: ["node x"] };
  for (const max of [5, 2]) {
    const r = endOf(tally(values([A, I, A], [A, A, A])), { max, gateOk: false, rerun });
    assert.equal(r.end, "ITERATE", `max ${max}`);
    assert.match(r.next[0], /^반복 2 안에서 .*tests 2회/);
    assert.deepEqual(r.next.slice(1), rerun.commands);
    assert.doesNotMatch(r.next.join(), /반복 3/);
  }
  assert.equal(end([[A, I, A]], { max: 1, gateOk: false, rerun }), "INCONCLUSIVE", "a blocker is no rerun's to lift");
  assert.equal(end([[A, A, E]], { max: 1, gateOk: false, rerun }), "ITERATE(한도 소진)");
});

test("the report reads from the gate text whether only reruns are left, and the reruns end in the same iteration", (t) => {
  const w = world(t);
  const v = w.run(["verdicts", "--max", "1", "--iter", "1", ...INNER.flatMap((s, i) => ["--answer", `${s}=${w.claude(`rerun${i}`, "p", ["답\nVERDICT: APPROVE"])}`])]).json.dir;
  const g = gates(w);
  const report = () => w.run(["report", "--dir", v, "--runtime", "claude", "--gates", g.dir]).json;
  const both = () => g.call(["gate", "--dir", g.dir, "--gates", "tests,lint", "--iter", "1"]);
  const lint = (cmd) => g.call(["run", "--dir", g.dir, "--id", "lint", "--cmd", cmd, "--timeout", "30", "--iter", "1"]);
  const SPENT = "ITERATE(한도 소진, 원인 gate)";
  g.gate(1, "git no-such-command");
  assert.equal(report().end, SPENT, "a gate that fails has something to fix");
  g.gate(1);
  const left = report();
  assert.equal(left.end, "ITERATE");
  assert.deepEqual([left.stop, left.text], ["not-over", undefined]);
  assert.match(left.next.join("\n"), /^반복 1 안에서 [^\n]*tests 2회/);
  assert.equal(w.run(["report", "--dir", v, "--runtime", "claude", "--gates", g.dir, "--user-decides", "x"]).json.stop, "not-over", "reruns are the author's to do");
  both();
  assert.equal(report().end, SPENT, "a declared gate that never ran is no rerun");
  lint("git no-such-command");
  both();
  assert.equal(report().end, SPENT, "one gate waits for reruns, another fails");
  for (let i = 0; i < 3; i += 1) lint("git --version");
  both();
  const steps = report().next;
  assert.match(steps[0], /tests 2회/);
  const slash = (p) => `'${p.replace(/\\/g, "/")}'`;
  const seq = JSON.parse(readFileSync(join(g.dir, "evidence.md"), "utf8").split("\n").filter((l) => l.includes('"id":"tests"')).pop()).seq;
  assert.deepEqual(steps.slice(1), [
    `node ${slash(GATE)} run --dir ${slash(g.dir)} --id 'tests' --again ${seq} --iter 1 --cwd ${slash(w.repo)}`,
    `node ${slash(GATE)} gate --dir ${slash(g.dir)} --gates 'tests,lint' --iter 1 --cwd ${slash(w.repo)}`,
  ], "the command by its record, never its text; then the gate check of them all");
  writeFileSync(join(w.repo, "a.txt"), "three\n");
  assert.match(String(report().message), /마지막 gate 뒤에 작업 트리가 바뀌었다/, "reruns are for the tree the seats judged");
  writeFileSync(join(w.repo, "a.txt"), "two\n");
  // g.call puts --cwd on by itself
  const call = (line) => g.call(line.match(/'[^']*'|\S+/g).slice(2, -2).map((x) => x.replace(/^'|'$/g, "")));
  const again = call(steps[1]);
  assert.deepEqual([again.cmd, again.verdict, call(steps[2]).ok], ["git --version", "pass", false]);
  assert.match(report().next.join("\n"), /tests 1회/);
  call(steps[1]);
  assert.equal(call(steps[2]).ok, true, "the commands as they stand end the reruns");
  assert.match(report().end, /^APPROVE/);
});

test("an APPROVE past the limit does not end the run as one", (t) => {
  const w = world(t);
  const ids = (k, r) => r.flatMap((v, i) => ["--answer", `${INNER[i]}=${w.claude(`past${k}s${i}`, "p", [`답\nVERDICT: ${v}`])}`]);
  const v = w.run(["verdicts", "--max", "2", "--iter", "1", ...ids(1, [A, I, A])]).json.dir;
  w.run(["verdicts", "--dir", v, "--iter", "2", ...ids(2, [A, I, A])]);
  w.run(["verdicts", "--dir", v, "--iter", "3", ...ids(3, [A, A, A])]);
  const r = w.run(["report", "--dir", v, "--runtime", "claude", "--no-gates", "x"]).json;
  assert.equal(r.end, "INCONCLUSIVE");
  assert.match(r.text.join("\n"), /반복 3 = \{[^\n]*\n[\s\S]*\n반복: 3\/2\n[\s\S]*한도\(2\)를 넘었다/, "the iteration past the limit still shows");
});

test("--unproven lifts one external dissent of one iteration, and nothing else", (t) => {
  const w = world(t);
  const v = judged(w, [[A, I, A]]);
  w.run(["verdicts", "--dir", v, "--iter", "1", "--seat", `${CODEX}=ITERATE`]);
  const report = (...flags) => w.run(["report", "--dir", v, "--runtime", "claude", "--no-gates", "x", ...flags]).json;
  for (const flags of [["--unproven", INNER[1]], ["--unproven", `1=${INNER[1]}`], ["--unproven", CODEX], ["--unproven", `2=${CODEX}`], ["--unproven", "1=external:gemini(critic)"], ["--not-session", CODEX], ["--not-session", "backbone#9(plan)"], ["--split", "gemini=2"], ["--split", "codex=x"]]) {
    assert.equal(report(...flags).stop, "seat-verdict", flags.join(" "));
  }
  assert.equal(report("--unproven", `1=${CODEX}`).stop, "not-over");
  assert.match(report("--unproven", `1=${CODEX}`, "--user-decides", "권한").text.join("\n"), /\n판정: ITERATE\(사용자 결정 대기\) — 권한 — 내부 2\/3, 외부 0\/1, 미해소 blocker 1 이상\(backbone#2\(critic\)\)/);
});

test("--blockers 0 is a count, and one below the record's own is not used", (t) => {
  const w = world(t);
  const run = (rounds) => w.run(["report", "--dir", judged(w, rounds), "--runtime", "claude", "--no-gates", "x", "--blockers", "0"]);
  assert.match(run([[A, A, A]]).json.end, /^APPROVE/);
  const low = run([[A, I, A]]).json;
  assert.equal(low.end, "ITERATE");
  assert.match(low.notes.join("\n"), /--blockers 0 가 풀지 않은 좌석의 수\(1\)보다 작아 쓰지 않았다/);
});

test("ITERATE with rounds left gives no report but the way on; what only the user can give ends it, and is no pass", (t) => {
  const w = world(t);
  const v = judged(w, [[A, A, I], [A, A, I]]);
  const call = (...flags) => w.run(["report", "--dir", v, "--runtime", "claude", "--no-gates", "x", "--author-tests", "npm test, 종료 0", ...flags]);
  const r = call();
  assert.deepEqual([r.code, r.json.ok, r.json.stop, r.json.end, r.json.text, existsSync(join(v, "report.md"))], [3, false, "not-over", "ITERATE", undefined, false]);
  assert.match(r.json.message, /반복 2\/5\)[^]*backbone-si#3\(critic\)[^]*사용자에게 고르게 하지 않고[^]*요청대로 좁혀 푼다\. 저자가 쓴 계획의 문장은 요청이 아니므로 좁혀도 계획 위반이 아니다[^]*--user-decides/);
  assert.match(r.json.next[0], /다음 반복\(3\)을 돈다/);
  assert.deepEqual(r.json.next.slice(1).map((c) => /seat-run\.mjs' ([a-z]+)/.exec(c)[1]), ["cleanup", "init", "prepare"]);
  assert.ok(r.json.message.includes(join(v, "answer-2-backbone-si-3.md")), "with the answer that holds what is to be mended");
  const text = call("--user-decides", "운영 DB 접근 권한이 필요함").json;
  assert.equal(text.end, "ITERATE(사용자 결정 대기)");
  assert.match(text.text.join("\n"), /\n판정: ITERATE\(사용자 결정 대기\) — 운영 DB 접근 권한이 필요함 — 내부 2\/3[^\n]*\n {6}다음 행동: [^\n]*통과가 아니다\n/);
  assert.match(w.run(["report", "--dir", judged(w, [[A, A, A]]), "--runtime", "claude", "--no-gates", "x", "--user-decides", "y"]).json.end, /^APPROVE/);
});

test("--user-decides is taken only for a round that has been sent back with its blockers", (t) => {
  const w = world(t);
  const v = judged(w, [[A, A, I]]);
  const call = (why) => w.run(["report", "--dir", v, "--runtime", "claude", "--no-gates", "x", "--user-decides", why]).json;
  const first = call("권한이 필요함");
  assert.deepEqual([first.stop, first.text], ["not-over", undefined]);
  assert.match(first.message, /backbone-si#3\(critic\) 의 답 [^\n]*answer-1-backbone-si-3\.md[^\n]*받은 까닭\("권한이 필요함"\)은 blocker 마다 저자가 고칠 수 있는지 본 뒤에만[^\n]*같은 명령을 그대로 다시 부른다$/);
  for (const none of ["없음", "해당 없음", "-", "None", "N/A.", "'없음'"]) assert.equal(call(none).stop, "not-over", none);
  assert.equal(call("권한이 필요함").end, "ITERATE(사용자 결정 대기)");
  const p = w.prepare(["--verdicts", v], { id: "b1b2c3d4" });
  p.json.seats.forEach((s, i) => w.claude(`next${i}`, s.prompt, [`답\nVERDICT: ${i ? A : I}`]));
  w.run(["verdicts", "--dir", v, "--iter", "2", "--from", p.d]);
  assert.equal(call("권한이 필요함").stop, "not-over", "each round once");
});

test("없음 for a reason is a flag not given; words that hold it are kept", (t) => {
  const w = world(t);
  const v = judged(w, [[A, I, A], [A, A, A]]);
  const report = (...flags) => w.run(["report", "--dir", v, "--runtime", "claude", ...flags]).json;
  for (const none of ["없음", "-", "none"]) {
    const r = report("--no-gates", none);
    assert.deepEqual([r.stop, r.text], ["seat-verdict", undefined], none);
    assert.ok(r.message.includes(`--no-gates 의 "${none}" 는 까닭이 아니다`), r.message);
  }
  const bare = report("--no-gates", "x");
  const same = report("--no-gates", "x", "--author-tests", "없음", "--framing-broken", "해당 없음", "--same-issue", "없음.", "--sent", "-");
  assert.deepEqual([same.end, same.text, same.todo], [bare.end, bare.text, bare.todo]);
  assert.match(bare.todo, /`저자 시험` 이 미상이다/);
  const plan = "해당 없음(계획 검토, 실행할 시험 없음)";
  assert.ok(report("--no-gates", "없음을 확인하는 검토", "--author-tests", plan).text.includes(`저자 시험(신고, 게이트 증거 아님): ${plan}`));
  const g = gates(w);
  g.gate(1);
  const gated = (cleaned) => report("--gates", g.dir, "--no-gates", "없음", "--cleaned", cleaned);
  assert.match(gated("없음").todo, /`정리\(관측\)` 이 미상이다/);
  assert.equal(gated("정리할 것 없음").todo, undefined);
  assert.ok(gated("정리할 것 없음").text.includes("정리(관측): 정리할 것 없음"));
});

test("--same-issue is taken only from the third round on record; before it the way on is the next round", (t) => {
  const w = world(t);
  const report = (dir, ...flags) => w.run(["report", "--dir", dir, "--runtime", "claude", "--no-gates", "x", "--same-issue", "a.mjs:1 빈 입력", ...flags]).json;
  const refused = (k) => `--same-issue 를 받지 않았다. 같은 이슈가 서로 다른 반복 3번에 나왔을 때만 쓰는데 판정이 기록된 반복은 ${k}회다`;
  for (const rounds of [[[A, A, I]], [[A, A, I], [A, A, I]]]) {
    const k = rounds.length, r = report(judged(w, rounds));
    assert.deepEqual([r.stop, r.end, r.text], ["not-over", "ITERATE", undefined]);
    assert.ok(r.message.includes(`(반복 ${k}/5). ${refused(k)}. `), r.message);
    assert.match(r.next[0], new RegExp(`다음 반복\\(${k + 1}\\)을 돈다`));
    assert.deepEqual(r.next.slice(1).map((c) => /seat-run\.mjs' ([a-z]+)/.exec(c)[1]), ["cleanup", "init", "prepare"]);
  }
  const third = report(judged(w, [[A, A, I], [A, A, I], [A, A, I]]));
  assert.equal(third.end, "INCONCLUSIVE");
  assert.match(third.text.join("\n"), /\n판정: INCONCLUSIVE — 같은 이슈 3번\(a\.mjs:1 빈 입력\) — /);
  const passed = report(judged(w, [[A, A, A]]));
  assert.match(passed.end, /^APPROVE/);
  assert.ok(passed.text.includes(`알림: ${refused(1)}`), "said in the report too");
});

// PowerShell 5.1 takes a double quote out of a word it hands to a program, and what stood in it may fall apart into words.
test("a command handed back on Windows holds no double quote: the author writes that value again", async (t) => {
  const w = world(t);
  const why = '사용자가 "게이트 없이" 라고 함';
  const p = w.prepare(["--no-gates", why]);
  p.json.seats.forEach((s, i) => w.claude(`quote${i}`, s.prompt, [`답\nVERDICT: ${i ? A : I}`]));
  const v = w.run(["verdicts", "--iter", "1", "--from", p.d]).json.dir;
  const next = (platform) => nextStep({ from: p.d }, { env: {}, platform }, v);
  assert.ok(next("linux")[3].endsWith(`--no-gates '${why}'`), next("linux")[3]);
  const [say, ...commands] = next("win32");
  assert.ok(commands.length === 3 && commands.every((c) => !c.includes('"')), commands.join("\n"));
  assert.ok(commands[2].endsWith("--no-gates '<까닭>'"), commands[2]);
  assert.match(say, /<까닭> 에는 앞에서 준 --no-gates 의 까닭을 따옴표 없이 적는다$/);
  const given = { dir: v, runtime: "claude", gates: "C:\\g\\ralph-qa-gates.abc", cleaned: '<g> 를 "호출자" 가 지움' };
  const back = (platform) => reportOf(given, { env: {}, platform }).then(() => null, (e) => e.message);
  assert.match(await back("linux"), /이 명령으로 다시 부른다: node /);
  const told = await back("win32");
  assert.ok(!told.includes("seat-run.mjs") && told.includes("<g> 는 C:/g/ralph-qa-gates.abc") && told.includes("따옴표 없이"), told);
});

test("--no-gates beside gates run in the same repo is sent back once, then told in the report", (t) => {
  const w = world(t);
  const report = (dir, ...flags) => w.run(["report", "--dir", dir, "--runtime", "claude", ...(flags.length ? flags : ["--no-gates", "문서 검토"])]).json;
  const v = judged(w, [[A, A, A]]);
  const g = gates(w), said = (r) => r.text.filter((l) => l.includes("게이트를 돌린 기록"));
  assert.deepEqual(said(report(v)), [], "a gate folder with no run in it");
  g.gate(1, "git no-such-command");
  const first = report(v);
  assert.equal(first.stop, "seat-verdict");
  assert.ok(first.message.includes(`${g.dir}(tests 반복 1 fail)`) && /--gates '<그 폴더>'[^]*같은 명령을 그대로 다시 부른다$/.test(first.message), first.message);
  assert.deepEqual(said(report(v)), [`알림: 이 저장소에서 게이트를 돌린 기록이 있으나 이 보고에 쓰지 않음(--no-gates): ${basename(g.dir)}(tests 반복 1 fail)`]);
  const other = judged(w, [[A, A, A]]);
  const file = join(g.dir, "evidence.md"), rec = readFileSync(file, "utf8");
  writeFileSync(file, rec.replace(/"startedAt":"[^"]+"/, '"startedAt":"2026-01-01T00:00:00.000Z"'));
  assert.deepEqual(said(report(other)), [], "an old folder left behind");
  writeFileSync(file, rec.replace(/"cwd":"[^"]+"/, `"cwd":${JSON.stringify(w.home)}`));
  assert.deepEqual(said(report(other)), [], "another repo's");
});

test("a record no report tells of stays with the way on, until a report or --force; one with no verdict goes", (t) => {
  const w = world(t);
  const cleanup = (dir, ...flags) => w.run(["cleanup", "--dir", dir, ...flags]);
  const report = (dir) => w.run(["report", "--dir", dir, "--runtime", "claude", "--no-gates", "x"]);
  const v = judged(w, [[A, A, I], [A, I, A]]);
  const said = w.run(["verdicts", "--dir", v]).json.next;
  const held = cleanup(v);
  assert.deepEqual([held.code, held.json.ok, held.json.stop, held.json.next, existsSync(join(v, "verdicts.md"))], [3, false, "not-reported", said, true]);
  assert.match(held.json.message, /반복 2회의 판정이 있는데/);
  assert.ok(said.some((c) => c.includes(" prepare ") && c.includes(v.replace(/\\/g, "/"))), "the next round goes into the same record");
  rmSync(join(v, "result-verdicts.md"));
  assert.match(cleanup(v).json.next[0], /다음 반복\(3\)을 돈다/, "without the last output the way on comes from the record");
  assert.equal(report(v).json.stop, "not-over");
  assert.equal(cleanup(v).json.stop, "not-reported", "a report refused is no report");
  const dropped = cleanup(v, "--force");
  assert.deepEqual([dropped.code, dropped.json.ok, existsSync(v)], [0, true, false]);
  assert.match(dropped.json.message, /반복 2회의 판정 기록을 버렸다/);

  const done = judged(w, [[A, A, A]]);
  assert.equal(report(done).code, 0);
  const past = (Date.now() - 60000) / 1000;
  utimesSync(join(done, "report.md"), past, past);
  assert.equal(cleanup(done).json.stop, "not-reported", "a verdict came after the report");
  assert.equal(report(done).code, 0);
  assert.deepEqual(cleanup(done).json, { command: "cleanup", ok: true, removed: done });

  for (const text of ["max 5\n", null]) {
    const empty = judged(w, [[A, A, A]]);
    if (text) writeFileSync(join(empty, "verdicts.md"), text);
    else rmSync(join(empty, "verdicts.md"));
    assert.deepEqual(cleanup(empty).json, { command: "cleanup", ok: true, removed: empty });
  }
});

test("the seats' models are held to the session's own by the records: the same one counts whatever the environment says", (t) => {
  const w = world(t);
  const env = { CLAUDE_CODE_SUBAGENT_MODEL: "claude-haiku-5-5" };
  const report = (dir, runtime, ...flags) => w.run(["report", "--dir", dir, "--runtime", runtime, "--no-gates", "x", ...flags], env).json;
  const line = (r) => r.text.find((l) => l.startsWith("백본(선언)"));
  const round = (refs) => w.run(["verdicts", "--iter", "1", ...refs.flatMap((ref, i) => ["--answer", `${INNER[i]}=${ref}`])]).json;
  const claude = (models) => round(models.map((model, i) => w.claude(`model${i}x`, "p", ["답\nVERDICT: APPROVE"], { model })));
  const H = "claude-haiku-5-5";
  const unread = report(claude([H, H, H]).dir, "claude");
  assert.match(line(unread), / · model=claude-haiku-5-5\(상속 여부 미상\) · .* · 세션 모델과 같은지 확인하지 못함\(세션 모델 이름을 전사에서 재지 못함\): backbone#1\(plan\), /);
  const saved = round(INNER.map((_, i) => { writeFileSync(join(w.dir, `답-${i}.md`), "답\nVERDICT: APPROVE\n"); return join(w.dir, `답-${i}.md`); })).dir;
  assert.match(line(report(saved, "claude")), / · model=미상\(전사에서 재지 못함\) · .* · 세션 모델과 같은지 확인하지 못함\(좌석의 모델 이름을 전사에서 재지 못함\): backbone#1/);
  const own = report(saved, "claude", "--model", "claude-fable-5");
  assert.equal(line(own), line(report(saved, "claude")), "the name the author takes itself for is no measure");
  assert.match(own.text.join("\n"), /알림: --model claude-fable-5 은 쓰지 않았다/);
  assert.match(unread.end, /^APPROVE/, "not known: the rule as it was");
  assert.equal(report(claude([H, H, H]).dir, "claude", "--not-session", INNER[0]).end, "INCONCLUSIVE");
  w.session(H);
  const same = claude([H, H, H]).dir;
  assert.equal(line(report(same, "claude")), "백본(선언): type=Plan · model=claude-haiku-5-5 · strength=세션 상속(low) · CLAUDE_CODE_SUBAGENT_MODEL=claude-haiku-5-5 · 세션 모델(claude-haiku-5-5, 전사에서 잼)과 같음(정족수에 셈)");
  const told = report(same, "claude", "--not-session", INNER[0]);
  assert.match(told.end, /^APPROVE/);
  assert.match(told.text.join("\n"), /알림: --not-session backbone#1\(plan\) 는 쓰지 않았다/);
  w.session("claude-opus-5-6");
  const other = claude([H, "claude-opus-5-6", "claude-opus-5-6"]);
  assert.match(other.next[0], /backbone#1\(plan\)[^\n]*세션 모델 좌석이 3 미만이다/);
  const r = report(other.dir, "claude");
  assert.equal(r.end, "INCONCLUSIVE");
  assert.match(line(r), / · 세션 모델\(claude-opus-5-6, 전사에서 잼\)과 다름\(정족수에서 뺌\): backbone#1\(plan\) claude-haiku-5-5$/);
  assert.match(r.text.join("\n"), /\n판정: INCONCLUSIVE — 세션 모델 좌석 2\(3 미만\) — 내부 2\/2\(세션 모델 좌석만 셈, 내부 전체 3\)/);
});

test("a Codex seat whose role is held to another model is told from the parent thread's own", (t) => {
  const w = world(t);
  const id = (n) => `01a2b773-${n}ad5-70c1-b03c-3e90d548c02c`;
  w.codex(id(1), null, null, ["끝"], { model: "gpt-6.1-sol" });
  const seats = ["gpt-6.1-sol", "gpt-6.1-sol", "gpt-6.1-sol", "gpt-6-luna"].map((model, i) => { w.codex(id(i + 2), id(1), `/root/s${i}`, ["답\nVERDICT: APPROVE"], { model }); return id(i + 2); });
  const end = (refs) => {
    const v = w.run(["verdicts", "--iter", "1", ...refs.flatMap((ref, i) => ["--answer", `${INNER[i]}=${ref}`])], { CODEX_THREAD_ID: id(1) }).json.dir;
    return w.run(["report", "--dir", v, "--runtime", "codex", "--no-gates", "x"]).json;
  };
  const same = end(seats.slice(0, 3));
  assert.match(same.end, /^APPROVE/);
  assert.match(same.text.join("\n"), /세션 모델\(gpt-6\.1-sol, 전사에서 잼\)과 같음\(정족수에 셈\)\n/);
  const role = end(seats.slice(1));
  assert.equal(role.end, "INCONCLUSIVE");
  assert.match(role.text.join("\n"), /세션 모델\(gpt-6\.1-sol, 전사에서 잼\)과 다름\(정족수에서 뺌\): backbone-si#3\(critic\) gpt-6-luna\n/);
});

test("no seat could start: a report without a record; flags that do not fit stop", (t) => {
  const w = world(t);
  const none = w.run(["report", "--runtime", "codex", "--no-gates", "x"]).json.text;
  assert.match(none.join("\n"), /\n판정: INCONCLUSIVE — 좌석 총합 0 — 내부 0\/0, 외부 0, [^\n]*\n {6}다음 행동: 백본을 띄울 수 있는 세션에서 재실행\n반복: 0\/5$/);
  for (const args of [[], ["--no-gates", "x", "--gates", "/x"], ["--no-gates", "x", "--reason", "lazy"], ["--no-gates", "a\nb"]]) assert.equal(w.run(["report", "--runtime", "claude", ...args]).json.stop, "seat-verdict", args.join(" "));
  assert.equal(w.run(["report", "--runtime", "gpt", "--no-gates", "x"]).json.stop, "seat-verdict");
});
