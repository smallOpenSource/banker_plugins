// Tests for chain-final.mjs. Run from the repo root: node --test skills/ultra-chain/references/chain-final.test.mjs
import { test, after } from "node:test";
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { STAGES, headline, readEvents, summarize } from "./chain-ledger.mjs";
import { declarationOf } from "./chain-declare.mjs";
import { clip, main } from "./chain-final.mjs";
import { siblingState } from "./preview-lib.mjs";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "chain-final-test-")));
after(() => rmSync(tmp, { recursive: true, force: true }));
let seq = 0;

const BLOCK = (word, round) => [
  "프로브(관측): 미실행 (외부 플래그 없음)", "좌석(선언): 내부 3 (출처-독립 1 포함) / 외부 0 (사유: no-flag)",
  `            반복 ${round} = {backbone#1(plan) ${word}, backbone-si#3(critic) ${word}}`,
  "게이트(관측): 반복 1, 지문 ff3c(판정 시점과 같음)", "              tests = pass `node --test | tee x` 종료 0, 1.5s", "              연언항 = 참",
  `판정: ${word}(3축) - 내부 3/3, 외부 0, 미해소 blocker 0`, `반복: ${round}/5`].join("\n");

// The block as the answer gives it: without the line that says no outside model was asked.
const SHOWN = (word, round) => BLOCK(word, round).split("\n").slice(1).join("\n");

const FULL = [
  { stage: "preflight", status: "done", summary: "점검 끝" },
  { stage: "research", status: "skipped", reason: "사용자가 --skip=research 지정" },
  { stage: "interview", status: "done", summary: "항목 11개 | 미해결 0", checklist: [{ item: "마감일 표기는 가정", why: "--auto", ref: "02-spec.md" }] },
  { stage: "plan", status: "note", round: 1, verdict: { by: "ralph-qa", result: "ITERATE", note: "좌석을 다시 짬", blockers: ["AC-2 의 거부가 없음"] } },
  { stage: "plan", status: "done", round: 2, verdict: { by: "ralph-qa", result: "APPROVE", blockers: [] } },
  { stage: "mock", status: "done" },
  { stage: "build", status: "done", summary: "마감일을 더함", round: 1, verdict: { by: "critic", result: "APPROVE", blockers: [] } },
  { stage: "qa", status: "note", round: 1, tests: [{ where: "local:tests", os: "linux", status: "fail", tests: 7, pass: 6, fail: 1 }] },
  { stage: "qa", status: "done", round: 2, verdict: { by: "ralph-qa", result: "APPROVE", blockers: [] },
    tests: [{ where: "local:tests", os: "linux", status: "pass", tests: 7, pass: 7, fail: 0, skipped: 0 }, { where: "box:windows", os: "win32", status: "unverified", note: "접속 안 됨" }] },
  { stage: "visual", status: "done", tests: [{ where: "compare:cli", os: "darwin", status: "pass" }],
    visual: [{ name: "home", score: 93, verdict: "pass" }, { name: "list", score: 88, verdict: "revise" }] },
  { stage: "trace", status: "done" },
  { stage: "share", status: "done" },
];

// A run folder of its own, with the events as given (the gates of the ledger are not what is tested here).
function runWith(events, { run = {}, files = {}, base = join(tmp, `c${++seq}`) } = {}) {
  const dir = join(base, "261228-0551-6db2");
  mkdirSync(join(dir, "qa"), { recursive: true });
  writeFileSync(join(dir, "run.json"), JSON.stringify({ id: "261228-0551-6db2", createdAt: "2026-12-28T00:00:00.000Z", runtime: "codex", gated: true, agents: 3, agentsSource: "default", ...run }));
  const line = (e, i) => JSON.stringify({ t: new Date(Date.UTC(2026, 11, 28, 0, i)).toISOString(), ...e });
  writeFileSync(join(dir, "events.jsonl"), events.map((e, i) => `${line(e, i)}\n`).join(""));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}
const REPORTS = { "03-ralph-qa.md": `# 보고\n\n\`\`\`text\n${BLOCK("APPROVE", 2)}\n\`\`\`\n`, "qa/ralph-qa-r1.md": BLOCK("ITERATE", 1), "qa/ralph-qa-r2.md": `${BLOCK("ITERATE", 1)}\n\n${BLOCK("APPROVE", 2)}\n뒤에 붙인 말\n`,
  "task.md": "--auto 마감일 더하기\n마감일 더하기\n" };

async function finalOf(dir) {
  const io = () => ({ text: "", write(s) { this.text += s; } });
  const [out, err] = [io(), io()];
  const code = await main([dir], out, err);
  const [, before, sent, tail] = /^([^]*)\[보낼 글\]\n([^]*)\n\[보낼 글 끝\]\n([^]*)$/.exec(out.text) ?? [];
  return { code, before, sent, tail, err: err.text };
}
const section = (text, name) => text.split(`\n## ${name}\n`)[1].split("\n## ")[0];

test("a finished chain: the ledger's headline first, a row per stage, both declaration blocks as their reports have them", async () => {
  const agreed = { stage: "plan", status: "note", verdict: { by: "banker-plan", result: "APPROVE", note: "계획: banker 대체 절차(spawn_agent 에 agent_type 없음), 2회차 합의, prd-due.md, test-spec-due.md", blockers: [] } };
  const dir = runWith(FULL, { files: REPORTS });
  const { code, before, sent, tail } = await finalOf(dir);
  assert.equal(code, 0);
  assert.match((await finalOf(runWith([...FULL.slice(0, 3), agreed, ...FULL.slice(3)], { files: { ...REPORTS, "03-plan.md": "# 계획\n" } }))).sent, /\n- 계획: `[^`\n]*\/261228-0551-6db2\/03-plan\.md`\. banker 대체 절차\([^\n]*2회차 합의, prd-due\.md, test-spec-due\.md\. ralph-qa APPROVE\(2회차\)\n/, "the plan's path stands on a line of its own");
  assert.equal(sent.split("\n")[0], "완료(건너뜀: 자료 조사). 사람이 볼 것 1건");
  assert.ok(sent.startsWith(headline(summarize(readEvents(dir).events))));
  assert.match(sent, /\n- 요청: 마감일 더하기\n- 계획: 기록 없음\n- 구현: 마감일을 더함\n- 검토자 수: 3\(기본\)\n/);
  STAGES.forEach((s, i) => assert.match(section(sent, "단계"), new RegExp(`\\n\\| ${i} ${s.label} \\| (완료|건너뜀) \\| [^\\n]+ \\|`)));
  assert.match(sent, /\| 1 자료 조사 \| 건너뜀 \| 사용자가 --skip=research 지정 \|/);
  assert.match(sent, /항목 11개 \\\| 미해결 0/, "a bar inside a cell does not open another cell");
  assert.match(sent, /\| 3 합의 계획 \| 완료 \| ralph-qa APPROVE\(2회차\) \|/);
  assert.match(sent, /\| 4 목업 \| 완료 \| 기록 없음 \|/);
  assert.match(sent, /\| 7 시각 검토 \| 완료 \| compare:cli 통과\. 화면 2개, 최저 점수 88 \|/);
  assert.equal(sent.split(`\n\`\`\`text\n${SHOWN("APPROVE", 2)}\n\`\`\`\n`).length, 3, "stage 3's block and the last block of the highest round");
  assert.doesNotMatch(sent, /판정: ITERATE|뒤에 붙인 말/);
  assert.match(sent, /\n- 1회차 ITERATE: 좌석을 다시 짬\n/);
  assert.match(sent, /\n다음 행동을 고르십시오: 여기서 끝냄[^\n]*$/);
  assert.doesNotMatch(sent, /banker:lineage/, "lineage cannot read a Codex session");
  assert.doesNotMatch(before, /다음 차례/);
  assert.match(before, /final\.md 에 있음/);
  assert.equal(readFileSync(join(dir, "final.md"), "utf8"), `${sent}\n`);
  assert.match(tail, /^\[지금 할 일\] 사용자는 이 출력을 보지 못함[^\n]*글자 그대로 마지막 답으로 보냄[^\n]*\n마지막 답의 첫 줄은 [^\n]*\n$/);
  assert.equal(tail.split("\n").at(-2), `마지막 답의 첫 줄은 "${sent.split("\n")[0]}", 끝 줄은 "${sent.split("\n").at(-1)}" 이고 그 사이까지 모두 ${sent.split("\n").length}줄임. 새로 쓴 요약은 마지막 답이 아님`);
  assert.ok(existsSync(join(dir, "index.html")) && tail.includes("index.html 과 final.md 는 이 명령이 이미 만들었음"), "the page is there, and the output says so");
  assert.match(readFileSync(join(dir, "index.html"), "utf8"), /<h1>ultra-chain 과정<\/h1>/, "the page is made again");
});

test("a report file written over after it was taken: the kept text goes out, and the change is told", async () => {
  const seats = (lens) => [{ id: "backbone#1", lens: "plan", verdict: "APPROVE" }, { id: "backbone-si#3", lens, verdict: "APPROVE" }];
  const text = `${BLOCK("APPROVE", 2)}\n`;
  const kept = (file, extra = {}) => ({ declared: { file, round: 2, result: "APPROVE", text, ...extra } });
  const verdict = (lens, note) => ({ verdict: { by: "ralph-qa", result: "APPROVE", note, seats: seats(lens), blockers: [] } });
  const with_ = (plan, qa) => FULL.flatMap((e) => (e.stage === "plan" && e.status === "done" ? [{ ...e, status: "note", ...plan }, { ...e, ...plan, declared: undefined }] : e.stage === "qa" && e.status === "done" ? [{ ...e, ...qa }] : [e]));
  const events = with_({ ...verdict("critic", "모두 승인"), ...kept("03-ralph-qa.md") }, { ...verdict("critic", "판정: APPROVE(3축)"), ...kept("qa/ralph-qa-r2.md") });
  const byHand = text.replace("backbone-si#3(critic)", "backbone-si#3(plan)");
  const { sent } = await finalOf(runWith(events, { files: { "03-ralph-qa.md": byHand, "qa/ralph-qa-r2.md": `${text}뒤에 붙인 말\n` } }));
  const [plan, qa] = section(sent, "검증 선언").split("**OS 시험과 합의 검증**");
  assert.ok(plan.includes(SHOWN("APPROVE", 2)) && !sent.includes("backbone-si#3(plan)"));
  assert.match(plan, /\n- `03-ralph-qa\.md` 은 기록 뒤 바뀜\. 위 글은 장부가 기록해 둔 원문임\n/);
  assert.equal(plan.match(/2회차 APPROVE: 모두 승인/g).length, 1, "the same verdict recorded twice is told once");
  assert.match(section(sent, "사람이 볼 것"), /기록 뒤 달라진 ralph-qa 보고 파일\. 까닭: 03-ralph-qa\.md 이 기록 뒤 바뀜/);
  assert.doesNotMatch(qa, /기록 뒤|2회차 APPROVE:/, "words added below it are no change, and the block's own line is not told again");
  // a run whose reports the ledger did not take: the file speaks, and its seats are held against the ledger's
  const old = await finalOf(runWith(with_(verdict("critic", ""), {}), { files: { ...REPORTS, "03-ralph-qa.md": byHand } }));
  assert.match(old.sent, /\n- 장부의 좌석 기록과 다름: 보고 backbone-si#3\(plan\) APPROVE, 장부 backbone-si#3\(critic\) APPROVE\n/);
  const none = await finalOf(runWith(with_(kept("03-ralph-qa.md", { text: undefined, none: "폴더를 먼저 지움" }), {}), { files: REPORTS }));
  assert.match(none.sent, /\n- ralph-qa 선언 블록: 원문 없음\(폴더를 먼저 지움\)\n/);
});

// The run of 2026-12-30 on Rocky 8: the model typed this text again, and a hash and a seat's lens came out as others.
test("what is easy to type wrong is not in the text: no long hash, no seats of earlier rounds, no reason twice", async () => {
  const [hash, tree] = ["64b070ad6d497cbb9599c37ad5e79576eae03c1b0f5385b6985449a91bd30c42", "37334e560a1ff92455235d817d164bbaa02d6e807cd8377d97161f38bcc1cc4e"];
  const block = ["프로브(관측): 미실행 (외부 플래그 없음)", "선택(관측): 없음", "좌석(선언): 내부 3 (출처-독립 1 포함) / 외부 0 (사유: no-flag)", "            반복 1 = {backbone#1(plan) ITERATE, backbone-si#3(critic) APPROVE}",
    "            반복 2 = {backbone#1(plan) APPROVE, backbone-si#3(critic) APPROVE}", "외부 전송(선언): 없음", `게이트(관측): 반복 2, 지문 ${tree}(판정 시점과 같음)`, `              tests = pass \`npm test\` 종료 0, 1.7s, 출력 sha256 ${hash}, verify 같음`,
    "              연언항 = 참", "시험: 고치기 전 2개, 지금 6개", "게이트(신고): 없음", "시나리오 커버리지(선언): 미상", "정리(관측): 게이트 기록 폴더는 호출자가 지움(/x/ralph-qa-gates.a)", "판정: APPROVE(모델축 미커버) — 내부 3/3, 외부 0", "반복: 2/5"].join("\n");
  const why = `AC-5: 옵션은 제목 앞이나 뒤에 한 번만 쓰고, 값이 빠지거나 두 번 주면 오류로 거부하며 자료를 바꾸지 않음`;
  const checklist = [{ item: "되풀이는 거절", why }, { item: "빠진 값은 거절", why }, { item: "짧은 까닭", why: "--auto" }, { item: "또 짧은 까닭", why: "--auto" }];
  const events = [...FULL.filter((e) => e.stage !== "plan" && !(e.stage === "qa" && e.status === "done") && e.stage !== "share"),
    { stage: "qa", status: "done", round: 2, declared: { file: "qa/ralph-qa-r2.md", round: 2, result: "APPROVE", text: block }, verdict: { by: "ralph-qa", result: "APPROVE", note: "판정: APPROVE(모델축 미커버) — 내부 3/3, 외부 0. 접속하지 못한 박스가 있음.", blockers: [] } }, { stage: "share", status: "done", checklist }];
  const dir = runWith(events, { base: join(tmp, hash), files: { "qa/ralph-qa-r2.md": block } });
  const { sent } = await finalOf(dir);
  const told = section(sent, "검증 선언");
  for (const kept of ["반복 2 = {backbone#1(plan) APPROVE, backbone-si#3(critic) APPROVE}", "지문 37334e560a1f(판정 시점과 같음)", "출력 sha256 64b070ad6d49, verify 같음", "시험: 고치기 전 2개, 지금 6개", "시나리오 커버리지(선언): 미상", "판정: APPROVE(모델축 미커버)", "반복: 2/5", "- 2회차 APPROVE: 접속하지 못한 박스가 있음.\n", "전체 값은 실행 폴더의 같은 기록에 있음"]) assert.ok(told.includes(kept), kept);
  assert.doesNotMatch(told, /반복 1 = |프로브|: 없음|정리\(관측\)/);
  assert.ok(sent.includes(`- 실행 폴더: ${dir}`), "a hash that is a part of a path stays");
  assert.doesNotMatch(sent.replaceAll(tmp, "").replaceAll(`/${hash}/`, "").replaceAll(`\\${hash}\\`, ""), /[0-9a-f]{32}/);
  const look = section(sent, "사람이 볼 것");
  assert.equal(look.split(why).length, 2, "the reason once");
  assert.match(look, /빠진 값은 거절\. 까닭: \d+번과 같음\n/);
  assert.equal(look.match(/까닭: --auto/g).length, 3);
});

test("tests keep the last result per place, and what was not verified is listed", async () => {
  const { sent } = await finalOf(runWith(FULL, { files: REPORTS }));
  assert.match(section(sent, "시험"), /\| local:tests \| Linux \| 통과 \| 7 \/ 0 \/ 0 \| 2회차 \| - \|/);
  assert.doesNotMatch(section(sent, "시험"), /6 \/ 1/);
  const left = section(sent, "미검증과 남은 일");
  assert.match(left, /- 시험 box:windows: 미검증\. 접속 안 됨\n/);
  assert.match(left, /- 화면 list: 고칠 것\n/);
  assert.match(left, /- 시험을 돌린 기록이 없는 OS: macOS, Windows\n/, "comparing files or an unverified box is no test on that OS");
  assert.doesNotMatch(left, /AC-2/, "an approved stage has no open blocker");
  assert.match(section(sent, "사람이 볼 것"), /\n1\. 마감일 표기는 가정\. 까닭: --auto \(`02-spec\.md`\)\n/);
});

test("a stopped chain: STOPPED headline, its open blockers and the way to go on", async () => {
  const events = [...FULL.slice(0, 4), { stage: "plan", status: "stopped", reason: "한도 소진" }];
  const dir = runWith(events, { run: { runtime: "claude" }, files: { "03-ralph-qa.md": BLOCK("APPROVE", 1) } });
  const { code, before, sent } = await finalOf(dir);
  assert.equal(code, 0);
  assert.match(sent, /^STOPPED\(합의 계획: 한도 소진\)\. 사람이 볼 것 1건\n/);
  assert.match(sent, /- 합의 계획의 풀리지 않은 blocker\(ralph-qa\): AC-2 의 거부가 없음\n/);
  assert.match(sent, /- 구현: 대기\n/);
  assert.match(sent, /장부의 마지막 판정은 ITERATE 로, 이 글의 판정 줄과 다름/);
  assert.match(sent, /이어 하기\(`\/banker:ultra-chain --run="[^"]+261228-0551-6db2" --from=plan`\), 여기서 끝냄\.$/);
  assert.doesNotMatch(before, /다음 차례/);
});

test("a plan review that stopped: ralph-qa's own block, the whole reason, and where to put what is missing", async () => {
  const reason = `ralph-qa 계획 검토가 5회 안에 합의하지 못함. ${"가".repeat(300)} 끝`;
  const text = BLOCK("INCONCLUSIVE", 5);
  const declared = { file: "03-ralph-qa.md", round: 5, result: "INCONCLUSIVE", text };
  const { sent, tail } = await finalOf(runWith([...FULL.slice(0, 3), { stage: "plan", status: "stopped", round: 5, reason, declared, verdict: { by: "ralph-qa", result: "INCONCLUSIVE", blockers: ["옛 문장이 남음"] } }],
    { run: { reports: true }, files: { "03-ralph-qa.md": text } }));
  assert.ok(section(sent, "검증 선언").includes(SHOWN("INCONCLUSIVE", 5)));
  assert.ok(section(sent, "미검증과 남은 일").includes(`- 합의 계획: 멈춤. 까닭: ${reason}`), "the headline cuts it at 200");
  assert.match(tail, / 멈춘 실행도 같음\. [^\n]*chain-ledger\.mjs" event "[^"]+" --stage plan --status note --file/);
});

test("an unfinished chain is told what comes next and still gets its text", async () => {
  const { code, before, sent } = await finalOf(runWith([...FULL.slice(0, 3), { stage: "plan", status: "started" }]));
  assert.equal(code, 0);
  assert.match(before, /^\[다음 차례\] 끝나지 않은 단계가 있음\. 지금은 3\/9 합의 계획\. [^]*stopped 를 까닭과 함께 기록/);
  assert.match(sent, /^STOPPED\(합의 계획, [^\n]*건너뜀\)/);
});

test("facts the run does not hold are written as such, never a stop", async () => {
  const dir = runWith([], { run: { agents: undefined, repo: join(tmp, "gone") }, files: { "task.md": Buffer.from([0xc7, 0xd2, 0xc0, 0xcf]) } });
  const { code, sent } = await finalOf(dir);
  assert.equal(code, 0);
  assert.match(sent, /- 요청: 기록 없음\([^\n]*UTF-8/);
  assert.match(sent, /- 구현: 기록 없음\n- 검토자 수: 기록 없음\(옛 실행\)/);
  assert.equal(sent.match(/- ralph-qa 선언 블록: 기록 없음/g).length, 2);
  assert.match(sent, /- 게이트 기록 폴더: 기록 없음\n/);
  assert.match(sent, /- 시험: 기록 없음\n/);
  assert.match(sent, /- 바꾼 파일과 브랜치: 기록 없음\(git 저장소를 읽지 못함\)/);
  assert.match(sent, /- 과정 보고서: 만들지 못함\([^\n]*UTF-8/);
  assert.match(sent, /- 미리보기: 떠 있지 않음\n- 다시 띄우기: `node "[^"]+serve\.mjs" "[^"]+"`/);
});

test("what changed comes from git: staged, unstaged and new files, commits, branch and the exclude line", async () => {
  const repo = join(tmp, "repo");
  mkdirSync(repo);
  const git = (...args) => { const r = spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  git("init", "-q", "-b", "main");
  writeFileSync(join(repo, "a.txt"), "1\n");
  git("add", "."); git("commit", "-q", "--no-verify", "-m", "첫 커밋");
  const baseCommit = git("rev-parse", "HEAD");
  git("checkout", "-q", "-b", "일");
  writeFileSync(join(repo, "나.txt"), "1\n");
  git("add", ".");
  writeFileSync(join(repo, "a.txt"), "2\n");
  writeFileSync(join(repo, "new.txt"), "3\n");
  mkdirSync(join(repo, ".git", "info"), { recursive: true });
  writeFileSync(join(repo, ".git", "info", "exclude"), "# mine\n/x/\n# banker ultra-chain runs\n/.omc/ultra-chain/\n");
  const gates = join(tmp, "ralph-qa-gates.abc");
  mkdirSync(gates);
  const dir = runWith(FULL, { base: join(repo, ".omc", "ultra-chain"), run: { repo, baseCommit, branch: "main" }, files: { "05-baseline.md": `${gates}\n\n# 기준선\n` } });
  for (const nth of [1, 2]) {
    const out = { text: "", write(s) { this.text += s; } };
    assert.equal(await main([dir], out, out), 1);
    assert.match(out.text, new RegExp(`^아직 보내지 않음: 게이트 기록 폴더가 남아 있어[^\\n]*\\n\\[지금 할 일\\] \`node "[^"]*/gate-evidence\\.mjs" cleanup --dir "[^"]*/ralph-qa-gates\\.abc"\`[^\\n]*chain-final\\.mjs[^\\n]*지금 ${nth}번째\\)\\n$`));
    assert.ok(!existsSync(join(dir, "final.md")), "no text that says it is still there");
  }
  const { sent } = await finalOf(dir);
  const changed = section(sent, "바꾼 것");
  assert.match(changed, /- 스테이징한 파일 1개: `나\.txt`\n- 스테이징하지 않은 변경 1개: `a\.txt`\n- git 이 추적하지 않는 파일 1개: `new\.txt`\n/);
  assert.match(changed, /- 시작한 뒤의 커밋: 0개\n- 브랜치: 일\(시작할 때 main\)\n[^\n]*넣은 줄: `\/\.omc\/ultra-chain\/`\n/);
  assert.ok(sent.includes(`- 게이트 기록 폴더: 남아 있음(${gates})\n`));
  rmSync(gates, { recursive: true });
  assert.match((await finalOf(dir)).sent, /- 게이트 기록 폴더: 남아 있지 않음\n/);
});

test("a research stage that ended without lfm's results is put before a person, in the last answer and on the page", async () => {
  const short = { places: 0, said: "lfm 생략", backs: 2 };
  const events = [FULL[0], { stage: "research", status: "note", lfmBack: 1 }, { stage: "research", status: "note", lfmBack: 2 }, { stage: "research", status: "done", summary: "조사 끝", lfmShort: short }, ...FULL.slice(2)];
  const dir = runWith(events, { files: { ...REPORTS, "01-masters.md": "lfm 생략\n" } });
  const { sent } = await finalOf(dir);
  assert.equal(sent.split("\n")[0], "완료. 사람이 볼 것 2건");
  assert.match(section(sent, "사람이 볼 것"), /^\n1\. 전문가 작업 방식 조사를 마치지 못함\. 까닭: 2번 돌려보냈으나 [^\n]*적힌 주소는 0곳임\. lfm 을 불렀는지는 장부가 확인하지 못함\. 파일의 첫 줄: lfm 생략 \(`01-masters\.md`\)\n/);
  assert.match(readFileSync(join(dir, "index.html"), "utf8"), /전문가 작업 방식 조사를 마치지 못함/);
});

test("a preview on record gives its address and the command that ends it", async () => {
  const dir = runWith(FULL);
  writeFileSync(siblingState(dir), JSON.stringify({ url: "http://localhost:1/", port: 1, pid: 2, host: "127.0.0.1" }));
  assert.match((await finalOf(dir)).sent, /- 미리보기: http:\/\/localhost:1\/ \(지금 응답은 확인하지 못함\)\n- 끄기: `node "[^"]+serve\.mjs" --stop "[^"]+261228-0551-6db2"`/);
});

test("an OMC mode still on: twice the call that ends it in this session, then ended here and the text given", async () => {
  const repo = join(tmp, "ralph-on");
  const at = (mode) => join(repo, ".omc", "state", "sessions", "sess-1", `${mode}-state.json`);
  mkdirSync(resolve(at("ralph"), ".."), { recursive: true });
  const state = (mode, s) => writeFileSync(at(mode), JSON.stringify({ active: true, iteration: 3, started_at: new Date().toISOString(), ...s }));
  const read = (mode) => JSON.parse(readFileSync(at(mode), "utf8"));
  const text = async (dir) => {
    const out = { text: "", write(s) { this.text += s; } };
    return { code: await main([dir], out, out), text: out.text };
  };
  const before = process.env.CLAUDE_CODE_SESSION_ID;
  process.env.CLAUDE_CODE_SESSION_ID = "sess-1";
  try {
    const run = { repo, runtime: "claude" };
    const halted = [...FULL.slice(0, 6), { stage: "build", status: "stopped", reason: "결정 필요" }];
    for (const [events, mode, signs] of [[FULL, "ralph", true], [halted, "ralph", false], [halted, "ralplan", false]]) {
      for (const m of ["ralph", "ralplan"]) state(m, { active: m === mode });
      const dir = runWith(events, { run });
      for (const nth of [1, 2]) {
        const r = await text(dir);
        assert.equal(r.code, 1);
        assert.match(r.text, new RegExp(`이 세션\\(sess-1\\)의 OMC ${mode} 가 켜져 있어[^\\n]*본 파일: [^\\n]*/sessions/sess-1/${mode}-state\\.json\\n`));
        assert.ok(r.text.includes(`state_clear\` 를 {"mode": "${mode}", "session_id": "sess-1"} 로 부름`), r.text);
        assert.match(r.text, /261228-0551-6db2 는 실행 폴더의 번호라 그것으로 찾으면 없다고 나옴/);
        assert.ok(r.text.includes(`지금 ${nth}번째`));
        assert.match(r.text, /\n`node "[^"]*chain-final\.mjs" "[^"]*"`\n$/, "the command to run after it stands last");
        assert.equal(/closeout 이 남았으면/.test(r.text), signs);
        assert.doesNotMatch(r.text, /\[보낼 글\]/);
        assert.ok(!existsSync(join(dir, "final.md")));
        assert.equal(read(mode).active, true, "not touched while it is asked for");
      }
      const last = await text(dir);
      assert.equal(last.code, 0);
      assert.match(last.text, new RegExp(`^켜져 있던 OMC 의 ${mode} 를 이 명령이 껐음[^]*\\[보낼 글\\]`));
      assert.doesNotMatch(/\[보낼 글\]\n([^]*)\n\[보낼 글 끝\]/.exec(last.text)[1], /이 명령이 껐음/);
      assert.deepEqual([read(mode).active, read(mode).iteration], [false, 3], "the rest of the state stays");
    }

    state("ralph");
    const going = runWith(FULL.slice(0, 6), { run });
    for (let i = 0; i < 4; i++) {
      const r = await text(going);
      assert.equal(r.code, 1);
      assert.match(r.text, /^\[다음 차례\] 끝나지 않은 단계가 있음/);
      assert.doesNotMatch(r.text, /state_clear|cancel|아래 글/, "ralph is what builds there");
    }
    assert.equal(read("ralph").active, true);
    assert.equal((await text(runWith(FULL, { run: { repo, runtime: "codex" } }))).code, 0, "Codex keeps no such state");
    assert.equal((await text(runWith(FULL, { run: { runtime: "claude" } }))).code, 0, "an old run without the repo");
    process.env.CLAUDE_CODE_SESSION_ID = "sess-2";
    assert.equal((await text(runWith(FULL, { run }))).code, 0, "another session's ralph holds nothing here");
    assert.equal(read("ralph").active, true, "and is not touched");
  } finally {
    before === undefined ? delete process.env.CLAUDE_CODE_SESSION_ID : (process.env.CLAUDE_CODE_SESSION_ID = before);
  }
});

test("the cost limit of the build is the script's line: settled since the run began, also in another session", async () => {
  const repo = join(tmp, "cost"), file = join(repo, ".omc", "plans", "run-cost.json");
  mkdirSync(resolve(file, ".."), { recursive: true });
  const line = async (events, run) => /^- 비용 한도: .*$/m.exec((await finalOf(runWith(events, { run: { repo, runtime: "claude", ...run } }))).sent)?.[0];
  const settled = (at) => writeFileSync(file, JSON.stringify({ session: "an-earlier-session", how: "free", said: "한도 없이", at }));
  settled("2026-12-28T00:10:00.000Z");
  assert.equal(await line(FULL), '- 비용 한도: 사용자의 답("한도 없이")대로 한도 없이 진행함');
  settled("2026-12-27T00:00:00.000Z");
  assert.equal(await line(FULL), "- 비용 한도: 사용자의 답 없이 한도 없이 진행함", "an answer from before this run is not its own");
  assert.equal(await line(FULL, { runtime: "codex" }), undefined);
  assert.equal(await line([{ stage: "preflight", status: "done" }, { stage: "research", status: "stopped", reason: "까닭" }]), undefined, "nothing was built");
});

test("declarationOf and clip", () => {
  assert.equal(declarationOf(`앞\r\n${BLOCK("APPROVE", 1).replaceAll("\n", "\r\n")}\r\n뒤`), BLOCK("APPROVE", 1));
  for (const none of [null, "", "반복: 1/5", "프로브(관측): 없음\n판정: APPROVE"]) assert.equal(declarationOf(none), null);
  assert.equal(clip(" a\n b ", 10), "a b");
  assert.equal(clip("가".repeat(11), 10), `${"가".repeat(10)} (줄임)`);
});

test("command line: usage 2, no run folder 1, and the ledger's next names this very command", async () => {
  const script = resolve(fileURLToPath(new URL("./chain-final.mjs", import.meta.url)));
  const node = (...args) => spawnSync(process.execPath, args, { encoding: "utf8" });
  assert.equal(node(script).status, 2);
  assert.equal(node(script, tmp).status, 1);
  const dir = runWith(FULL, { files: REPORTS });
  const next = JSON.parse(node(fileURLToPath(new URL("./chain-ledger.mjs", import.meta.url)), "show", dir).stdout).now;
  const [, file, run] = /^모든 단계가 끝남\. `node "([^"]+)" "([^"]+)"` 를 돌려 출력의 \[보낼 글\] 을 그대로 마지막 답으로 보냄$/.exec(next);
  assert.ok(existsSync(file));
  const r = node(file, run);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\[보낼 글\]\n완료\(건너뜀: 자료 조사\)/);
});

// The run of 2026-12-30 (268w), whose stages were all done, told "ralph-qa 계획 검토는 미실행" and two more of the kind.
const WROTE = { stage: "plan", status: "note", summary: "합의 계획. ralph-qa 계획 검토(3명 이상)는 아직 하지 않음.",
  verdict: { by: "ralplan", result: "APPROVE", note: "Architect 1회차 CLEAR, Critic 2회차 APPROVE(1회차 ITERATE 후 수정). ralph-qa 계획 검토는 미실행" },
  checklist: [{ item: "ralph-qa 계획 검토 미실행", why: "3명 이상 독립 검토가 남아 있음", ref: "03-plan.md" }, { item: "목업과 구현, 수용 시험 미실행", why: "이번 턴에서 아직 도달하지 않음", ref: "03-plan.md" }] };
const agreedFirst = (events) => [...events.slice(0, 3), WROTE, ...events.slice(3)];

test("words of the plan stage that later work was not done: the last answer and the page tell the record instead", async () => {
  const dir = runWith(agreedFirst(FULL), { files: { ...REPORTS, "03-plan.md": "# 계획\n" } }), { sent } = await finalOf(dir);
  assert.match(sent, /\n- 계획: `[^`\n]*03-plan\.md`\. Architect 1회차 CLEAR, Critic 2회차 APPROVE\(1회차 ITERATE 후 수정\)\. ralph-qa APPROVE\(2회차\)\n/);
  assert.doesNotMatch(sent.replace(/```text[^]*?```/g, ""), /미실행|아직/);
  assert.match(section(sent, "사람이 볼 것"), /^\n1\. 마감일 표기는 가정[^\n]*\n$/, "the entry that is true stays");
  assert.match(sent, /^완료\(건너뜀: 자료 조사\)\. 사람이 볼 것 1건\n/);
  const [page, log] = readFileSync(join(dir, "index.html"), "utf8").split("<details>");
  assert.doesNotMatch(page, /계획 검토는 미실행|수용 시험 미실행|아직 하지 않음/);
  assert.match(log, /ralph-qa 계획 검토\(3명 이상\)는 아직 하지 않음/, "the log keeps each line as it was written");
});

test("a chain that stopped before that work: the same words are true, and stay", async () => {
  const stopped = [...agreedFirst(FULL).slice(0, 4), { stage: "plan", status: "stopped", reason: "사용자가 멈추라고 함" }];
  const { sent } = await finalOf(runWith(stopped, { files: { "03-plan.md": "# 계획\n" } }));
  assert.match(sent, /\n- 계획: [^\n]*후 수정\)\. ralph-qa 계획 검토는 미실행\n/);
  assert.match(section(sent, "사람이 볼 것"), /ralph-qa 계획 검토 미실행\.[^]*목업과 구현, 수용 시험 미실행\./);
});

test("the folder of the gate records: only a finished run is asked to remove it, by the script that made it", async () => {
  const at = (name) => { const d = join(tmp, name); mkdirSync(d); return d; };
  const stopped = [...FULL.slice(0, 3), { stage: "plan", status: "stopped", reason: "까닭" }], first = (gates) => ({ files: { "05-baseline.md": `${gates}\n` } });
  const kept = at("ralph-qa-gates.kept");
  assert.ok((await finalOf(runWith(stopped, first(kept)))).sent.includes(`- 게이트 기록 폴더: 남아 있음(${kept})\n`), "a stopped run goes on with it");
  const own = at("내 기록");
  assert.ok((await finalOf(runWith(FULL, first(own)))).sent.includes(`남아 있음(${own})`), "a folder of another name is no matter of these scripts");
  const out = { text: "", write(s) { this.text += s; } };
  await main([runWith(FULL, first(at("ralph-qa.old1")))], out, out);
  assert.match(out.text, /seat-run\.mjs" cleanup --dir "[^"]*ralph-qa\.old1"/);
});

// The run of 2026-12-30 on Windows (271w): written at stage 0, and the interview then called lfm and opened two pages.
test("a search that was said not to be made and was made: the last answer tells the ledger's fact", async () => {
  const early = { ...FULL[0], checklist: [...(FULL[0].checklist ?? []), { item: "웹 조사 생략", why: "--skip=research 라 deep-research 와 lfm 은 하지 않고 인터뷰에서 저장소 사실만 확인", ref: "task.md" }] };
  const rows = (did) => [early, ...FULL.slice(1).map((e) => (e.stage === "interview" && e.status === "done" ? { ...e, ...did } : e))];
  const { sent } = await finalOf(runWith(rows({ searched: { lfm: true, web: true } })));
  assert.match(section(sent, "사람이 볼 것"), /하지 않는다고 적었으나 나중에 한 조사: lfm, 웹 조사\. 하지 않은 것: deep-research\. 까닭: [^\n]*세션 기록/);
  assert.doesNotMatch(sent, /lfm 은 하지 않고/);
  assert.match((await finalOf(runWith(rows({})))).sent, /웹 조사 생략\. 까닭: --skip=research 라 deep-research 와 lfm 은 하지 않고/, "no such fact: the words stay");
});
