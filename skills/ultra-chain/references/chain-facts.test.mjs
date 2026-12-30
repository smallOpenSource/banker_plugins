// Tests for chain-facts.mjs: what the report says of ralph and of the baseline, over real runs of the ledger and
// chain-final.mjs. Run from the repo root: node --test skills/ultra-chain/references/chain-facts.test.mjs
import { test, after } from "node:test";
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { caughtUp, notYet, settled, settledWords } from "./chain-facts.mjs";

const at = (name) => fileURLToPath(new URL(name, import.meta.url));
const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "chain facts 시험-")));
after(() => rmSync(tmp, { recursive: true, force: true }));
const ME = "9f8b5925-a82c-40e3-9934-af4ced8ff036";
const CLEAN = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|CODEX|BANKER|OMC|XDG)_/.test(k)));
const T0 = Date.now() - 600_000, when = (s) => new Date(T0 + s * 1000).toISOString();
const SEATS = [1, 2, 3].map((i) => ({ id: `critic#${i}`, verdict: "APPROVE" }));
const STALE = { item: "ralph 를 부르지 않고 제가 직접 구현함", why: "구현 단계의 ralph 호출을 생략. 변경은 a.txt 한 파일이고 시험 9/9 로 확인함", ref: "05-baseline.md" };
const NO_BASE = "구현 완료(a.txt). 시험 9/9 통과. 기준선은 구현 뒤에 기록되어 구현 전후 회귀 비교는 하지 못함.";
const NOW_SAID = "구현은 세션이 직접 했고, 완료 검토는 ralph 의 검토자가 승인함";
let seq = 0;

// The rows of a session record, at `s` seconds after the build began.
const claude = {
  edit: (s, path, more = {}) => [{ timestamp: when(s), message: { content: [{ type: "tool_use", id: `e${s}`, name: "Write", input: { file_path: path, content: "x" } }] } },
    { timestamp: when(s), message: { content: [{ type: "tool_result", tool_use_id: `e${s}`, content: "x", ...more }] } }],
  ralph: (s) => [{ timestamp: when(s), message: { content: [{ type: "tool_use", id: "r", name: "Skill", input: { skill: "oh-my-claudecode:ralph" } }] } }],
};
const codex = {
  edit: (s, path) => [{ timestamp: when(s), type: "response_item", payload: { type: "custom_tool_call", name: "exec", call_id: `e${s}`, input: `await tools.apply_patch(${JSON.stringify(`*** Begin Patch\n*** Update File: ${path}\n@@\n-one\n+two\n*** End Patch`)})` } }],
  ralph: (s) => [{ timestamp: when(s), type: "response_item", payload: { type: "function_call", name: "shell", call_id: "r", arguments: JSON.stringify({ command: 'node "/x/banker-ralph/scripts/ralph-state.mjs" start --dir "/g"' }) } }],
};

/** A build that has all it needs to end. `rows(kind, file)`: the session's record, null for none; `gate`: when the gates of iteration 0 ended, `cwd(root)`: where they ran. */
function build({ runtime = "claude", rows = () => [], whole = true, gate = -5, cwd, changed = 10, checklist, summary = "구현함" } = {}) {
  const root = join(tmp, `c${++seq}`), [repo, home, gates] = ["repo", "home", "gates"].map((d) => join(root, d));
  for (const d of [repo, home, gates]) mkdirSync(d, { recursive: true });
  const env = { ...CLEAN, HOME: home, USERPROFILE: home, GIT_CONFIG_NOSYSTEM: "1", ...(runtime === "codex" ? { CODEX_THREAD_ID: ME, CODEX_HOME: join(root, "codex") } : { CLAUDE_CODE_SESSION_ID: ME, CLAUDE_CONFIG_DIR: join(root, "claude") }) };
  const git = (...args) => spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@localhost", ...args], { env });
  const file = join(repo, "a.txt");
  git("init", "-q");
  writeFileSync(file, "one\n");
  git("add", ".");
  git("commit", "-q", "-m", "first");
  const node = (name, ...args) => spawnSync(process.execPath, [at(name), ...args], { cwd: repo, encoding: "utf8", env });
  const made = node("chain-ledger.mjs", "init", "--base", runtime === "codex" ? ".omx/ultra-chain" : ".omc/ultra-chain", "--runtime", runtime, "--exclude", "--auto");
  assert.equal(made.status, 0, made.stderr);
  const { dir } = JSON.parse(made.stdout);
  if (changed !== null) {
    writeFileSync(file, "two\n");
    utimesSync(file, new Date(when(changed)), new Date(when(changed)));
  }
  const said = rows(runtime === "codex" ? codex : claude, file);
  if (said) {
    const folder = runtime === "codex" ? join(root, "codex", "sessions", "2026", "12", "29") : join(root, "claude", "projects", "p");
    mkdirSync(folder, { recursive: true });
    const first = whole ? [{ timestamp: when(-60), type: "x" }] : [];
    writeFileSync(join(folder, runtime === "codex" ? `rollout-1-${ME}.jsonl` : `${ME}.jsonl`), [...first, ...said].map((r) => `${JSON.stringify(r)}\n`).join(""));
  }
  writeFileSync(join(dir, "05-baseline.md"), `${gates}\n`);
  if (gate !== null) writeFileSync(join(gates, "evidence.md"), `${JSON.stringify({ kind: "observed", id: "tests", iter: 0, verdict: "pass", cmd: "npm test", ...(cwd ? { cwd: cwd(root) } : {}), endedAt: when(gate) })}\n`);
  const events = [...["preflight", "research", "interview", "plan", "mock"].flatMap((stage) => [{ t: when(-60), stage, status: "started" }, { t: when(-50), stage, status: "done", summary: "x" }]),
    { t: when(0), stage: "build", status: "started" },
    { t: when(20), stage: "build", status: "note", round: 1, verdict: { by: "critic", result: "APPROVE", seats: SEATS }, ...(checklist ? { checklist } : {}) },
    { t: when(40), stage: "build", status: "note", verdict: { by: "ralph-reviewer", result: "APPROVE" } }];
  writeFileSync(join(dir, "events.jsonl"), events.map((e) => `${JSON.stringify(e)}\n`).join(""));
  const done = node("chain-ledger.mjs", "event", dir, "--stage", "build", "--status", "done", "--summary", summary);
  assert.equal(done.status, 0, done.stderr);
  node("chain-ledger.mjs", "event", dir, "--stage", "qa", "--status", "started");
  const read = () => readFileSync(join(dir, "events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const text = node("chain-final.mjs", dir).stdout;
  return { dir, text, built: read().find((e) => e.built)?.built, events: read(), page: () => readFileSync(join(dir, "index.html"), "utf8") };
}
const lookAt = (text) => text.split("## 사람이 볼 것")[1].split("## 미검증")[0];

for (const runtime of ["claude", "codex"]) {
  test(`${runtime}: written by the session, ralph called afterwards: the entry and the sentence written before say what is so now`, () => {
    const c = build({ runtime, rows: (k, file) => [...k.edit(10, file), ...k.ralph(30)], checklist: [STALE, { item: "ralph closeout 거부", why: "승인 기록이 없음" }], summary: NO_BASE });
    assert.deepEqual(c.built, { called: true, direct: ["a.txt"], all: true, byHand: true, baseline: { early: true, gates: [{ id: "tests", verdict: "pass" }] } });
    const look = lookAt(c.text);
    assert.ok(look.includes(`${NOW_SAID}. 까닭: ralph 를 부르기 전에 바뀐 파일: a.txt. 변경은 a.txt 한 파일이고 시험 9/9 로 확인함`), look);
    assert.doesNotMatch(look, /부르지 않고|호출을 생략/);
    assert.match(look, /ralph closeout 거부/);
    assert.match(c.text, /- 구현: 구현 완료\(a\.txt\)\. 시험 9\/9 통과\.\n- 기준선: 5단계 게이트\(`05-baseline\.md`\)를 구현 전에 돌림\. tests 통과/);
    assert.equal(c.text.includes("omc ralph verify"), runtime === "claude");
    assert.doesNotMatch(c.text, /비교는 하지 못함/);
    assert.ok(c.page().includes(NOW_SAID));
    assert.ok(c.events.some((e) => e.checklist?.[0].item === STALE.item) && c.events.some((e) => e.summary === NO_BASE), "the ledger keeps the words as they were written");
  });
}

test("written by the session and not a word of it recorded: the report says it", () => {
  const c = build({ rows: (k, file) => [...k.edit(10, file), ...k.ralph(30)] });
  assert.ok(lookAt(c.text).includes(NOW_SAID));
});

test("a file changed by a command before ralph is seen by its time; ralph called first leaves no entry", () => {
  assert.match(lookAt(build({ rows: (k) => k.ralph(30) }).text), /ralph 를 부르기 전에 제품 파일이 바뀌었고, 완료 검토는 ralph 의 검토자가 승인함/);
  const c = build({ rows: (k, file) => [...k.ralph(5), ...k.edit(10, file)] });
  assert.deepEqual([c.built.called, c.built.direct], [true, []]);
  assert.doesNotMatch(lookAt(c.text), /ralph/);
});

test("ralph never called: the approval on record is told as the session's own word", () => {
  const look = lookAt(build({ rows: (k, file) => k.edit(10, file), checklist: [STALE] }).text);
  assert.match(look, /ralph 를 부르지 않고 구현함\. 까닭: 세션 기록에 ralph 를 부른 자리가 없음\. 장부의 ralph-reviewer 승인은 세션이 적은 것/);
  assert.match(look, /세션이 적은 까닭: 구현 단계의 ralph 호출을 생략/);
  assert.equal(look.match(/부르지 않고/g).length, 1, "one entry, not two");
});

test("a record that cannot be read, or begins after the build: nothing is claimed of ralph or of the order", () => {
  for (const more of [{ rows: () => null }, { whole: false, rows: (k, file) => k.edit(10, file) }]) {
    const c = build({ ...more, summary: NO_BASE });
    assert.deepEqual([c.built.called, c.built.direct, c.built.baseline.early], [null, [], null]);
    assert.doesNotMatch(lookAt(c.text), /ralph/);
    assert.match(c.text, /비교는 하지 못함\.\n- 기준선: .*구현 전에 돌았는지는 확인하지 못함/);
  }
});

test("gates that ran after the first change are no baseline: the words stand, and the line says so; no record, no line", () => {
  const late = build({ gate: 15, rows: (k, file) => [...k.ralph(5), ...k.edit(10, file)], summary: NO_BASE });
  assert.equal(late.built.baseline.early, false);
  assert.match(late.text, /비교는 하지 못함\.\n- 기준선: .*첫 변경 뒤에 돌아 구현 전 상태가 아님/);
  const none = build({ gate: null, rows: (k, file) => [...k.ralph(5), ...k.edit(10, file)], summary: NO_BASE });
  assert.match(none.text, /비교는 하지 못함\./);
  assert.doesNotMatch(none.text, /\n- 기준선:/);
});

// One run took its baseline after the change, from the commit before it in a worktree: that is one, and no time shows it.
test("gates that ran after the first change in another folder: the line says where, and claims neither", () => {
  const rows = (k, file) => [...k.ralph(5), ...k.edit(10, file)], line = (c) => /\n(- 기준선:.*)/.exec(c.text)[1];
  const apart = build({ gate: 15, cwd: (root) => join(root, "base-tree"), rows });
  assert.deepEqual([apart.built.baseline.apart, apart.built.baseline.early], [true, null]);
  assert.match(line(apart), /첫 변경 뒤에 저장소가 아닌 다른 폴더에서 돌림\(그 폴더가 구현 전 상태였는지는 확인하지 못함\)\. tests 통과/);
  assert.match(line(build({ gate: 15, cwd: (root) => join(root, "repo"), rows })), /구현 전 상태가 아님/);
});

test("an edit that was turned down is not a change made then", () => {
  const c = build({ changed: 35, rows: (k, file) => [...k.edit(10, file, { is_error: true }), ...k.ralph(30), ...k.edit(35, file)] });
  assert.deepEqual(c.built.direct, []);
});

test("Windows paths of the session's record match the repository's", async () => {
  const { slashes, codexEdits } = await import("./chain-facts.mjs");
  assert.equal(slashes("C:\\Work\\Repo\\a.txt"), slashes("c:/work/repo/a.txt"));
  const input = `apply(${JSON.stringify("*** Begin Patch\n*** Update File: C:\\new\\repo\\a.txt\n@@\n*** Add File: C:\\new\\repo\\b c.txt\n+x")})`;
  assert.deepEqual(codexEdits(input), ["c:/new/repo/a.txt", "c:/new/repo/b c.txt"]);
});

const early = { stage: "build", status: "done", built: { called: null, direct: [], baseline: { early: true, gates: [] } } };
test("true sentences on the baseline stay; of a sentence with more in it only the wrong part goes", () => {
  for (const s of ["기준선과 같은 실패 0", "기준선: HEAD(깨끗한 작업 트리)", "반복 0 기준선 2/2 통과", "구현 뒤 게이트를 돌려 기준선과 비교함", "macOS 는 박스가 없어 비교하지 못함", "omc ralph verify 의 기준선은 구현 뒤에 기록함"]) {
    assert.equal(settledWords(s, [early]), s);
  }
  assert.equal(settledWords("두 파일을 고침, 기준선은 구현 뒤에 기록함. 시험 통과.", [early]), "두 파일을 고침. 시험 통과.");
  assert.equal(settledWords(NO_BASE, []), NO_BASE, "without the fact the words stand");
  const again = { ...early, built: { ...early.built, baseline: { early: null, gates: [] } } };
  assert.doesNotMatch(settledWords(NO_BASE, [early, again]), /기준선/, "a build done again in another session keeps what the first could tell");
});

test("entries on ralph: only one that says it was not called is written again, and only with an approval after it", () => {
  const approval = { stage: "build", status: "note", verdict: { by: "ralph-reviewer", result: "APPROVE" } };
  const shown = (item, ...later) => settled([{ stage: "build", status: "note", checklist: [{ item, why: "까닭" }] }, ...later])[0].checklist[0].item;
  for (const item of ["ralph 를 부르지 않고 직접 구현", "`ralph` 호출 생략", "ralph 없이 구현함", "oh-my-claudecode:ralph 를 호출하지 않음"]) {
    assert.equal(shown(item, approval), NOW_SAID, item);
    assert.equal(shown(item), item, "no approval came");
  }
  for (const item of ["ralph 비용 한도 없음", "ralph closeout 거부", "ralph-signoff 가 승인을 적지 못함", "ralph-qa 를 부르지 않음", "ralph 검토 루프 미완료: 정리 단계 생략"]) assert.equal(shown(item, approval), item);
});

test("code written before ralph took its baseline: the note of it and the line of the gates both stand", () => {
  const note = "ralph 의 기준선은 구현 뒤 트리에서 기록함. 새 실패의 판정은 05-baseline.md 기준";
  const { text, events } = build({ rows: (r, file) => [...r.edit(10, file), ...r.ralph(15)], summary: `구현함. ${note}` });
  assert.equal(settledWords(note, events), note);
  assert.match(text, /기준선: 5단계 게이트\(`05-baseline\.md`\)를 구현 전에 돌림\. tests 통과\. `omc ralph verify` 의 기준선은 이것과 다른 기록임/);
  assert.doesNotMatch(text, /구현 전 상태가 아님/);
});

// ── work whose turn had not come ─────────────────────────────────────────────

const SOON = "이번 턴에서 아직 도달하지 않음";
const LATER = [{ stage: "plan", status: "note", round: 1, verdict: { by: "ralph-qa", result: "APPROVE" } }, { stage: "mock", status: "done" },
  { stage: "build", status: "note", round: 1, verdict: { by: "critic", result: "APPROVE" } }, { stage: "build", status: "done" },
  { stage: "qa", status: "note", tests: [{ where: "local:tests", status: "pass" }] }, { stage: "qa", status: "done", verdict: { by: "ralph-qa", result: "APPROVE" } },
  { stage: "visual", status: "done", visual: [{ name: "index", verdict: "revise" }] }];
const stays = (item, why, later = LATER, stage = "plan") => caughtUp([{ stage, status: "note", checklist: [{ item, ...(why ? { why } : {}) }] }, ...later])[0].checklist.length === 1;

test("an entry that a later work is not done yet goes once the record has that work done, and only then", () => {
  const all = [["ralph-qa 계획 검토 미실행", "3명 이상 독립 검토가 남아 있음"], ["목업과 구현, 수용 시험 미실행", SOON], ["`ralph-qa` 검토는 아직 하지 않음"], ["미실행: 목업, 구현, 시험", "뒤 단계에서 함"], ["critic 좌석 검토가 남아 있음"], ["시각 검토 예정"]];
  for (const [item, why] of all) {
    assert.equal(stays(item, why), false, item);
    assert.equal(stays(item, why, []), true, `not done: ${item}`);
  }
  const less = (drop) => LATER.filter((e) => !drop(e));
  assert.ok(stays("목업과 구현, 수용 시험 미실행", SOON, [...less((e) => e.stage === "mock"), { stage: "mock", status: "skipped", reason: "--skip=mock" }]), "one of the three was skipped");
  assert.ok(stays("목업과 구현, 수용 시험 미실행", SOON, less((e) => e.tests)), "no test on record");
  assert.ok(stays("구현 미실행", SOON, [{ stage: "build", status: "stopped", reason: "x" }]));
  assert.ok(stays("ralph-qa 계획 검토 미실행", SOON, [{ ...LATER[0], verdict: { by: "ralph-qa", result: "INCONCLUSIVE" } }]), "no verdict came of it");
  assert.ok(stays("ralph-qa 미실행", SOON, LATER.slice(0, 1), "build"), "the plan's review is not the one of stage 6");
  const before = caughtUp([...LATER, { stage: "qa", status: "note", checklist: [{ item: "목업 미실행" }] }]);
  assert.equal(before.at(-1).checklist.length, 1, "written after it: something else is meant");
});

test("what was really not done stays, whatever was done later", () => {
  for (const [item, why] of [["웹 조사와 lfm 을 하지 않음", "--skip=research"], ["OS 시험 미검증: linux", "--boxes=none 이라 박스에서 시험하지 않음"], ["OS 박스 시험 미실행(--boxes=none)", "Linux, macOS 는 미검증"], ["OS 시험 미실행", SOON], ["테스트박스 시험 안 함"],
    ["목업과 수용 기준을 사람이 승인하지 않음", "--auto"], ["목업을 사람이 확인하지 않음"], ["목업 검토하지 않음"], ["[밖] 계획의 unit 시험 계층 미구현"], ["단위 시험 미실행", SOON], ["ralph-qa 외부 좌석 미실행", SOON], ["ralph-qa 2회차 미실행", SOON],
    ["PNG 시각 판정 미실행(CLI 기계 대조로 갈음)", "웹 화면이 없음"], ["시각 검토 미실행", "아직 브라우저가 없어 못 함"], ["수용 시험 미실행", "사용자가 직접 돌림"], ["구현 미실행", "아직 도달하지 않음. 사용자가 범위에서 제외함"], ["Architect 재검토 미실행", SOON], ["시험하지 않음: 옛 자료 파일", SOON]]) {
    assert.ok(stays(item, why), item);
    assert.deepEqual(notYet({ stage: "plan", status: "note", checklist: [{ item, why }] }), [], `nor is it sent back: ${item}`);
  }
});

test("a verdict's note and a summary lose only the words that were overtaken", () => {
  const cut = (note, later = LATER) => {
    const [e] = caughtUp([{ stage: "plan", status: "note", summary: note, verdict: { by: "ralplan", result: "APPROVE", note } }, ...later]);
    assert.equal(e.summary, e.verdict.note);
    return e.summary;
  };
  assert.equal(cut("Critic 2회차 APPROVE(1회차 ITERATE 후 수정). ralph-qa 계획 검토는 미실행"), "Critic 2회차 APPROVE(1회차 ITERATE 후 수정).");
  assert.equal(cut("Critic APPROVE. Architect 재검토는 하지 않음(1회차 CLEAR). ralph-qa 계획 검토(3명 이상)는 아직 하지 않음."), "Critic APPROVE. Architect 재검토는 하지 않음(1회차 CLEAR).");
  assert.equal(cut("합의만 기록. 3단계 5의 ralph-qa APPROVE 는 아직 없음."), "합의만 기록.");
  assert.equal(cut("Critic APPROVE, ralph-qa 계획 검토는 미실행."), "Critic APPROVE.");
  const list = "합의함. 목업, 구현, 시험 미실행.", some = LATER.filter((e) => e.stage !== "mock");
  assert.equal(cut(list), "합의함.");
  assert.equal(cut(list, some), list, "a list is not cut in two");
  for (const s of ["줄 하나\n줄 둘  그대로. 끝", "프로브(관측): 미실행 (외부 플래그 없음)", "Architect(2회차 APPROVE, 3회차 미실행)"]) assert.equal(cut(s), s);
});

test("a search said not to be made is told as the record of the session has it, once; what may be true stays", () => {
  const told = (item, why, did, more = []) => caughtUp([{ stage: "preflight", status: "done", checklist: [{ item, ...(why ? { why } : {}) }, ...more] }, { stage: "interview", status: "done", ...(did ? { searched: did } : {}) }])[0].checklist.map((c) => c.item);
  const both = { lfm: true, web: true }, DID = "하지 않는다고 적었으나 나중에 한 조사: ";
  for (const [item, why, did, now] of [["웹 조사와 lfm 을 하지 않음", "--skip=research", both, "lfm, 웹 조사"], ["`lfm` 과 웹 조사를 하지 않음", "", { web: true }, "웹 조사. 하지 않은 것: lfm"],
    ["웹과 lfm 조사 안 함", "", { lfm: true }, "lfm. 하지 않은 것: 웹 조사"], ["전문가 작업 방식 조사 안 함", "`lfm` 을 건너뜀", both, "lfm"], ["웹 조사 생략", "deep-research 와 lfm 은 하지 않고 저장소만 봄", both, "lfm, 웹 조사. 하지 않은 것: deep-research"]]) {
    assert.deepEqual(told(item, why, did), [`${DID}${now}`], item);
    assert.deepEqual(told(item, why, null), [item], "no fact, no change");
  }
  assert.deepEqual(told("lfm 을 부르지 않음", "", both, [{ item: "lfm 미실행" }, { item: "다른 일" }]), [`${DID}lfm`, "다른 일"]);
  for (const [item, why] of [["웹 조사 건너뜀 (--skip=research)", "2단계 ultra-interview 가 자기 조사를 함"], ["자료 조사 생략"], ["lfm 결과 검사 미완"], ["lfm 그룹 3곳 미달"], ["lfm 을 다시 부르지 않음"], ["lfm 결과를 검사하지 않음"], ["CLI 목업만 만듦(웹 화면 없음)"], ["전문가 작업 방식 조사 못 함"]]) {
    assert.deepEqual(told(item, why, both), [item], item);
  }
  const after = caughtUp([{ stage: "interview", status: "done", searched: both }, { stage: "build", status: "note", checklist: [{ item: "lfm 을 부르지 않음" }] }]);
  assert.equal(after[1].checklist[0].item, "lfm 을 부르지 않음", "written after it: something else is meant");
});
