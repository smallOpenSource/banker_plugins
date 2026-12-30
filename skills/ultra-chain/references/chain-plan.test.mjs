// Tests for chain-plan.mjs. Run from the repo root: node --test skills/ultra-chain/references/chain-plan.test.mjs
import { test, after } from "node:test";
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { UsageError, appendEvent, handoffLine, initRun, ledgerChecklist, readEvents, readRun } from "./chain-ledger.mjs";
import { criteriaOf, leftBehind, main, planRound, shortText } from "./chain-plan.mjs";
import { headOf, partsOf, seatText } from "../../ralph-qa/references/seat-files.mjs";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "chain-plan-test-")));
after(() => rmSync(tmp, { recursive: true, force: true }));
let seq = 0;
const gitIn = (cwd, args) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@localhost", "-c", "init.defaultBranch=main", ...args], { cwd, encoding: "utf8" });

// The documents of the run that did not agree in five rounds (a 20-line to-do CLI), as they stood round by round.
const README = "# todo\n\n틀린 값을 받으면 표준 오류에 까닭을 쓰고 종료 코드 2 로 끝난다. 자료 파일은 바꾸지 않는다.\n";
const REFUSE = "- AC-5: --due 뒤 값이 없으면 거부: 표준 오류, 종료 코드 2";
const TITLE = "- AC-5: --due 뒤에 토큰이 없으면 옛 동작대로 제목 글자로 둠(기존 입력 결과 불변)";
const specOf = (ac5, row4) => ["# 명세", "", `| 4 | --due 는 제목 앞이나 뒤 어디든. ${row4} | I | 보수적 가정 |`, "", "## 수용 기준",
  "- AC-1: `todo add <제목> --due 2026-06-30` 저장 후 `todo list` 가 날짜를 보임", ac5, "- **AC-6** 저장된 제목에 --due 와 값이 들어가지 않음", "  - 앞에 와도 같음", ""].join("\n");
const planOf = (rule, risk) => ["# 계획", "", `- add: ${rule}`, "- 시험: AC-1, AC-5, AC-6", "", "## 리스크", `- ${risk}`, ""].join("\n");
const ROW = { refuse: "값이 없으면 거부", title: "뒤 토큰이 없으면 AC-5 대로 제목 글자" };
const RULE = { refuse: "`--due` 뒤 값이 없거나 형식이 틀리면 종료 2", title: "`--due` 뒤 토큰이 없으면 제목 글자로 둔다(옛 동작 유지)" };
const RISK = { plain: "윤년 처리가 필요함", title: "뒤 토큰이 없는 `--due` 만 옛 동작을 유지한다(AC-5)" };

function runAt(files, { auto = true } = {}) {
  const repo = join(tmp, `r${++seq}`);
  mkdirSync(repo);
  gitIn(repo, ["init", "-q"]);
  writeFileSync(join(repo, "README.md"), README);
  gitIn(repo, ["add", "README.md"]);
  gitIn(repo, ["commit", "-q", "-m", "first"]);
  const { dir } = initRun({ base: ".omc/ultra-chain", cwd: repo, runtime: "claude", auto });
  put(dir, { "task.md": "--auto 마감일 더하기\n할 일 목록 CLI 에 마감일 더하기\n", ...files });
  return dir;
}
const put = (dir, files) => { for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text); };
const seats = () => { const d = join(tmp, `d${++seq}`); mkdirSync(d); return join(d, "short.md"); };
const FIRST = { "02-spec.md": specOf(REFUSE, ROW.refuse), "03-plan.md": planOf(RULE.refuse, RISK.plain) };

test("short.md holds the request and every criterion word for word, and ralph-qa can tell the request from the criteria", () => {
  const dir = runAt({ ...FIRST, "task.md": "--auto 마감일\n수용 기준: 날짜가 보일 것\n## 수용 기준\n", "02-spec.md": `${FIRST["02-spec.md"]}\n## 사용자 답변 원문\n\n줄 끝에 보이게\n\n## 가정\n- 없음\n`, "01-masters.md": "| M-1 | 관행 |\n" });
  const out = seats();
  assert.equal(planRound(dir, { out }).ok, true);
  const text = readFileSync(out, "utf8");
  for (const ac of criteriaOf(readFileSync(join(dir, "02-spec.md"), "utf8")).values()) assert.ok(text.includes(`\n${ac}\n`), ac);
  assert.match(text, /\n- \*\*AC-6\*\* [^\n]+\n {2}- 앞에 와도 같음\n/, "the lines under a criterion go with it");
  assert.match(text, /사전 부검과 확장 시험 계획이 있음\n- [^\n]+\/01-masters\.md 의 M-n 이 모두/);
  const { request } = partsOf(headOf("x1") + text, "x1");
  assert.match(request, /--auto 마감일\n> 수용 기준: 날짜가 보일 것\n> ## 수용 기준\n사용자 답변:\n줄 끝에 보이게/);
  assert.doesNotMatch(request, /AC-1|가정|계획 검토/, "the source-independent seat gets no criteria");
  assert.equal(shortText(dir, readFileSync(join(dir, "02-spec.md"), "utf8")), text, "the same text every round");
});

test("criteria are read in the shapes real specs have", () => {
  const ids = (spec) => [...criteriaOf(spec).keys()];
  assert.deepEqual(ids("- **AC-1:** a\n- **AC-2** b\nAC-3 c\n### AC-4: d\n| AC-5 | e |\n- AC-carry-1: f\n본문의 AC-9 는 아님\n"), ["AC-1", "AC-2", "AC-3", "AC-4", "AC-5", "AC-carry-1"]);
  assert.equal(criteriaOf("- AC-1: a\n  이어짐\n\n다른 글\n").get("AC-1"), "- AC-1: a\n  이어짐");
});

test("the sentences that sank rounds 2 and 5 are shown before the seats are called again", () => {
  const left = (a, b, ids) => leftBehind({ s: a[0], p: a[1] }, { s: b[0], p: b[1] }, ids).map((l) => `${l.file}:${l.no}`);
  const one = [specOf(REFUSE, ROW.refuse), planOf(RULE.refuse, RISK.plain)];
  // Only the criterion was turned: the row above it and the plan's rule still refuse.
  assert.deepEqual(left(one, [specOf(TITLE, ROW.refuse), one[1]], ["AC-5"]).sort(), ["p:3", "s:3"]);
  const four = [specOf(TITLE, ROW.title), planOf(RULE.title, RISK.title)];
  assert.deepEqual(left(four, [specOf(REFUSE, ROW.title), planOf(RULE.refuse, RISK.title)], ["AC-5"]).sort(), ["p:7", "s:3"]);
  assert.deepEqual(left(four, [specOf(REFUSE, ROW.refuse), planOf(RULE.refuse, RISK.plain)], ["AC-5"]), [], "nothing left once all four agree");
});

test("a spec amended after a review: the next round's seats get the new criteria, what they were and why, the source-independent seat neither", () => {
  const dir = runAt(FIRST);
  const [one, two, three] = [seats(), seats(), seats()];
  planRound(dir, { out: one });
  assert.doesNotMatch(readFileSync(one, "utf8"), /앞 회차/, "nothing to compare in the first round");
  put(dir, { "02-spec.md": FIRST["02-spec.md"].replace(REFUSE, `${REFUSE}, 자료 파일 불변\n- AC-7: \`--due=값\` 은 거부`) });
  assert.equal(planRound(dir, { out: two, why: { "AC-5": "자료 파일을 확인할 말이 없었음", "AC-7": "말없이 제목이 되면 마감일이 사라짐" }, read: true }).ok, true);
  const parts = partsOf(headOf("x1") + readFileSync(two, "utf8"), "x1");
  const seat = (view) => seatText({ seat: view === "si" ? "backbone-si#3" : "backbone#1", view }, { dir: tmp, id: "x1", top: tmp, rules: [], authorFiles: [], gateLine: null, prior: null, ...parts });
  assert.ok(seat("criteria").includes(`\n${REFUSE}, 자료 파일 불변\n- AC-7: \`--due=값\` 은 거부\n`), "the amended text");
  assert.ok(seat("criteria").includes(`\n앞 회차와 달라진 기준:\n- AC-5 고침. 앞 회차의 글: ${REFUSE.slice(2)}. 적어 둔 까닭: 자료 파일을 확인할 말이 없었음\n- AC-7 새로 더함. 적어 둔 까닭: 말없이 제목이 되면 마감일이 사라짐\n`), "and what changed");
  assert.doesNotMatch(seat("si"), /AC-5|달라진 기준/);
  planRound(dir, { out: three });
  const third = readFileSync(three, "utf8");
  assert.doesNotMatch(third, /앞 회차와 달라진/, "unchanged since");
  assert.match(third, /\n그보다 앞에서 달라진 기준:\n- AC-5 고침\.[^\n]*\(2회차\)\n- AC-7 새로 더함\. 적어 둔 까닭: 말없이 제목이 되면 마감일이 사라짐 \(2회차\)\n$/, "what was settled stays in sight");
  const list = ledgerChecklist(dir, readEvents(dir).events);
  assert.deepEqual(list.map((c) => c.item), ["계획 검토 중에 1번 고친 수용 기준 AC-5", "계획 검토 중에 묻지 않고 새로 정한 수용 기준 AC-7"]);
  assert.match(list[1].why, /^2회차에 더함: - AC-7: [^\n]*거부\. 까닭: 말없이/);
});

test("a fix that goes against a settled criterion is seen: the plan alone turned, and a line with every round's output", () => {
  const dir = runAt(FIRST);
  assert.match(planRound(dir, { out: seats() }).text, /\n좌석끼리 의견이 다르거나[^\n]*정하는 규칙:[^\n]*--why "AC-n=<까닭>"[^\n]*\n판정이 오면 계획을 고치기 전에, 그 고침이 02-spec\.md 의 수용 기준과 어긋나는지 지적마다 봄\.[^\n]*계획에 적음$/);
  put(dir, { "03-plan.md": planOf(RULE.title, RISK.plain) });
  assert.match(planRound(dir, { out: seats() }).text, /\n- 02-spec\.md:7 - AC-5: --due 뒤 값이 없으면 거부/, "the criterion the plan now breaks");
  put(dir, { "02-spec.md": specOf(TITLE, ROW.title) });
  assert.match(planRound(dir, { out: seats(), why: { "AC-5": "좌석의 지적" }, read: true }).text, /\(이미 한 번 고친 기준: AC-5\)$/);
});

test("a round is held until the old sentences are read and the change of a criterion has its reason", () => {
  const dir = runAt(FIRST);
  assert.equal(planRound(dir, { out: seats() }).ok, true);
  put(dir, { "02-spec.md": specOf(TITLE, ROW.refuse) });
  const out = seats();
  const held = planRound(dir, { out });
  assert.equal(held.ok, false);
  assert.equal(existsSync(out), false, "no short.md, so no seats");
  assert.match(held.text, /AC-5 의 글이 앞 회차와 다름\n {2}앞: - AC-5: --due 뒤 값이 없으면 거부[^\n]*\n {2}지금: [^\n]*제목 글자/);
  assert.match(held.text, /03-plan\.md:3 [^\n]*뒤 값이 없거나/);
  assert.match(held.text, /다시 돌림: `node "[^"]+chain-plan\.mjs" "[^"]+" --out "[^"]+short\.md" --read`/);
  assert.equal(planRound(dir, { out, read: true }).ok, false, "--read is no reason for the change");
  put(dir, { "02-spec.md": specOf(TITLE, ROW.title), "03-plan.md": planOf(RULE.title, RISK.title) });
  assert.equal(planRound(dir, { out, why: { "AC-5": "좌석의 지적" }, read: true }).ok, true);
  const [note] = ledgerChecklist(dir, readEvents(dir).events);
  assert.equal(note.item, "계획 검토 중에 1번 고친 수용 기준 AC-5");
  assert.match(note.why, /^처음: - AC-5: [^\n]*거부[^\n]*지금: [^\n]*제목 글자[^\n]*까닭: 2회차 좌석의 지적$/);
});

test("the same criterion is turned a second time only with a sentence of the request or the repository", () => {
  const dir = runAt(FIRST);
  planRound(dir, { out: seats() });
  put(dir, { "02-spec.md": specOf(TITLE, ROW.title), "03-plan.md": planOf(RULE.title, RISK.title) });
  planRound(dir, { out: seats(), why: { "AC-5": "좌석의 지적" }, read: true });
  put(dir, FIRST);
  const [out, why] = [seats(), { "AC-5": "다른 좌석의 지적" }];
  assert.match(planRound(dir, { out, why, read: true }).text, /AC-5 는 앞 회차에서도 고쳤음\(좌석의 지적\)[^\n]*--basis "AC-5=/);
  assert.match(planRound(dir, { out, why, basis: { "AC-5": "마감일은 조용히 빠지면 안 된다" }, read: true }).text, /--basis 의 글은 요청에도 저장소 문서에도 없음/);
  assert.equal(planRound(dir, { out, why, basis: { "AC-5": "종료" }, read: true }).ok, false, "a word is no sentence");
  assert.equal(planRound(dir, { out, why, basis: { "AC-5": "틀린 값을 받으면 `표준 오류`에  까닭을 쓰고 종료 코드 2 로 끝난다" }, read: true }).ok, true);
  assert.equal(planRound(dir, { out, why, basis: { "AC-5": "틀린 값을 받으면 표준 오류에 까닭을 쓰고" }, read: true }).ok, true, "the same <d> again is the same round");
  const { events } = readEvents(dir);
  assert.equal(events.filter((e) => e.criteria).at(-1).round, 3);
  const told = ledgerChecklist(dir, events);
  assert.deepEqual(told.map((c) => c.item), ["계획 검토 중에 2번 고친 수용 기준 AC-5"], "one entry, a round run twice counted once");
});

test("the user's own answer settles a criterion too, and a new number needs no reason", () => {
  const dir = runAt(FIRST);
  planRound(dir, { out: seats() });
  put(dir, { "02-spec.md": specOf(TITLE, ROW.title), "03-plan.md": planOf(RULE.title, RISK.title) });
  planRound(dir, { out: seats(), why: { "AC-5": "좌석의 지적" }, read: true });
  put(dir, { ...FIRST, "02-spec.md": `${FIRST["02-spec.md"]}- AC-7: 중복은 거부\n\n## 사용자 답변 원문\n값이 없으면 막아 주세요\n` });
  assert.equal(planRound(dir, { out: seats(), why: { "AC-5": "사용자가 정함" }, basis: { "AC-5": "값이 없으면 막아 주세요" }, read: true }).ok, true);
});

const words = (command) => [...command.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
const prepareIn = (text) => /\[지금 할 일\] 이어서 돌림: `node ("[^"]+seat-run\.mjs" prepare [^`]+)`/.exec(text)[1];
const slash = (p) => (process.platform === "win32" ? p.replaceAll("\\", "/") : p);

test("the plan goes into spec.md as what is judged, next to what is there, and the prepare it gives runs as it is", () => {
  const dir = runAt(FIRST), repo = readRun(dir).repo;
  gitIn(repo, ["config", "core.excludesFile", join(tmp, "ignore")]);
  writeFileSync(join(tmp, "ignore"), ".omc/\n");
  const home = join(tmp, `집 ${++seq}`), base = process.platform === "win32" ? join(home, "Temp") : join(home, "run");
  mkdirSync(base, { recursive: true, mode: 0o700 });
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|CODEX|GIT)_/.test(k))), HOME: home, USERPROFILE: home, TEMP: base, TMP: base, TMPDIR: base, XDG_RUNTIME_DIR: base };
  const node = (args) => spawnSync(process.execPath, args, { encoding: "utf8", env });
  const d = JSON.parse(node([fileURLToPath(new URL("../../ralph-qa/references/seat-run.mjs", import.meta.url)), "init"]).stdout).dir;
  const { text } = planRound(dir, { out: join(d, "short.md") });
  const line = `review ${slash(join(dir, "03-plan.md"))}\n`;
  assert.equal(readFileSync(join(d, "spec.md"), "utf8"), line);
  const args = words(prepareIn(text));
  assert.equal(args[args.indexOf("--id") + 1], d.split(".").at(-1));
  const ran = node(args);
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  assert.equal(JSON.parse(ran.stdout).seats.length, 3);
  assert.match(readFileSync(join(d, "raw.md"), "utf8"), /# 계획/);
  assert.doesNotMatch(readFileSync(join(d, "raw.md"), "utf8"), /# 명세/);
  planRound(dir, { out: join(d, "short.md") });
  assert.equal(readFileSync(join(d, "spec.md"), "utf8"), line, "the same round again adds nothing");
});

test("a spec.md the author wrote keeps its lines; the later rounds and a tree with changes of the user's are told what else the command takes", () => {
  const dir = runAt(FIRST);
  const written = (had) => { const out = seats(), file = join(out, "..", "spec.md"); writeFileSync(file, had); const { text } = planRound(dir, { out, read: true }); return { spec: readFileSync(file, "utf8"), text }; };
  const line = `review ${slash(join(dir, "03-plan.md"))}`;
  assert.equal(written("file README.md").spec, `file README.md\n${line}\n`);
  const relative = `# 메모\nreview .omc/ultra-chain/${dir.split(/[\\/]/).at(-1)}/03-plan.md\n`;
  const second = written(relative);
  assert.equal(second.spec, relative, "the same file by its path in the repo");
  assert.match(second.text, /--base auto [^\n]*--verdicts "<v>"/);
  assert.equal(written("\ufeff").spec, `${line}\n`);
  put(dir, { "run.json": JSON.stringify({ ...readRun(dir), tree: { files: { "a.txt": "x" } } }) });
  assert.match(written("").text, /--base "<base>" [^\n]*<base> 는 0단계에서 기록한 snapshot 의 sha/);
});

test("ralph-qa's handoff names the command, and only in the plan stage", () => {
  const dir = runAt(FIRST);
  const id = (stage) => handoffLine(dir, readRun(dir), stage);
  assert.doesNotMatch(id("plan"), /chain-plan\.mjs/, "ralplan's handoff stays as it was");
  put(dir, { "events.jsonl": `${JSON.stringify({ t: "2026-12-28T00:00:00.000Z", stage: "plan", status: "note", verdict: { by: "ralplan", result: "APPROVE" } })}\n` });
  assert.match(id("plan"), /회차마다 `<d>\/short\.md` 는 손으로 쓰지 않는다\([^`]*`node "[^"]+chain-plan\.mjs" "[^"]+" --out "<d>\/short\.md"`/);
  assert.doesNotMatch(id("qa"), /chain-plan\.mjs/);
});

test("a plan under review does not stop without ralph-qa's report, or the reason there is none", () => {
  const dir = runAt(FIRST);
  const stop = { stage: "plan", status: "stopped", reason: "5회 안에 합의하지 못함" };
  planRound(dir, { out: seats() });
  assert.throws(() => appendEvent(dir, stop), (e) => e instanceof UsageError && /--report "<v>\/report\.md"[^\n]*--no-report/.test(e.message));
  assert.deepEqual(readEvents(dir).events.map((e) => [e.status, e.stopBack]), [["note", true]], "the send-back alone");
  assert.equal(appendEvent(dir, stop, new Date(), { none: "지움" }).declared.none, "지움");
  const unagreed = runAt(FIRST);
  for (let i = 0; i < 2; i++) assert.throws(() => appendEvent(unagreed, stop), (e) => /아직 기록하지 않았습니다/.test(e.message) && !/--report/.test(e.message), "--auto: sent back, not for a report");
  assert.equal(appendEvent(unagreed, stop).status, "stopped", "ralplan that did not agree has no such report");
});

test("the command line: 0 written, 2 something to settle or a usage error", () => {
  const dir = runAt(FIRST);
  const run = (...args) => { const io = () => ({ text: "", write(s) { this.text += s; } }); const [o, e] = [io(), io()]; return { code: main(args, o, e), out: o.text, err: e.text }; };
  const out = seats();
  assert.equal(run(dir, "--out", out).code, 0);
  put(dir, { "02-spec.md": specOf(TITLE, ROW.refuse) });
  assert.equal(run(dir, "--out", seats()).code, 2);
  assert.equal(run(dir, "--out", seats(), "--why", "AC-5=까닭=있음", "--read").code, 0);
  for (const bad of [[], [dir], [dir, "--out", join(dir, "other.md")], [dir, "--out", out, "--why", "까닭"], [dir, "--out", out, "--no"]]) assert.equal(run(...bad).code, 2, bad.join(" "));
  put(dir, { "02-spec.md": "# 명세\n번호 없음\n" });
  assert.match(run(dir, "--out", out).err, /AC-1 처럼 번호로 시작하는 수용 기준 줄이 없습니다/);
  const asProgram = spawnSync(process.execPath, [fileURLToPath(new URL("./chain-plan.mjs", import.meta.url))], { encoding: "utf8" });
  assert.equal(asProgram.status, 2);
  assert.match(asProgram.stderr, /usage: node chain-plan\.mjs/);
});
