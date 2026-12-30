#!/usr/bin/env node
// The last answer of /banker:ultra-chain, as finished text. Makes the process page once more (chain-report.mjs),
// then builds the final report from the run folder and git: the headline, the stage table, ralph-qa's declaration
// blocks (shortBlock), tests per machine, what a person has to look at, what is left and what changed. The model types
// this text again as its answer, so it holds no long hash (shortHashes) and says nothing twice. The text
// goes between [보낼 글] and [보낼 글 끝], and to <run>/final.md. A fact the run does not hold is written as
// "기록 없음"; only a run folder that cannot be read stops it, and an OMC mode (ralph, ralplan) that is still on: its
// Stop hook turns the answer back. That is said twice with the call that ends it; then this command ends it (ralph-signoff.mjs).
// A finished run whose folder of gate records still stands is sent to remove it first, GATE_BACKS times at most.
//
//   node chain-final.mjs <run>
//
// Exit codes: 0 written, 1 the run folder could not be read, or something is to be ended first (above), 2 usage.
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { STAGES, fenceFor, finalCommand, gateCleanup, git, headline, ledgerChecklist, nowLine, readEvents, readRun, slashed, summarize } from "./chain-ledger.mjs";
import { STATUS_LABEL, agentsText, checklistItems, latestVisual, readTask, writeReport } from "./chain-report.mjs";
import { isRunning, readState, siblingState } from "./preview-lib.mjs";
import { declarationOf, declaredChange, lastDeclared, resultOf, seatDiffs } from "./chain-declare.mjs";
import { modesOn } from "./chain-build.mjs";
import { baselineLine, caughtUp } from "./chain-facts.mjs";
import { finishRalph, openRalph, stopRalph } from "./chain-ralph.mjs";
import { holdAnswer } from "./ralph-signoff.mjs";
import { costLine } from "./run-cost.mjs";
import { readTurn, writeTurn } from "./chain-answer.mjs";
import { flat } from "./chain-spec.mjs";

const NONE = "기록 없음";
const OS_NAME = { linux: "Linux", darwin: "macOS", win32: "Windows" };
const FILES_MAX = 40;
const LEDGER = `node "${slashed(fileURLToPath(new URL("./chain-ledger.mjs", import.meta.url)))}"`;

// One line of at most `max` characters; a cut one says so.
export function clip(v, max) {
  const line = String(v ?? "").replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max).trimEnd()} (줄임)` : line;
}
const cell = (v) => String(v).replaceAll("|", "\\|");
const table = (head, rows) => [head, head.map(() => "---"), ...rows].map((r) => `| ${r.map(cell).join(" | ")} |`);
// The last entry per key, in the order the keys first came.
const lastBy = (list, key) => [...new Map(list.map((x) => [key(x), x])).values()];
const word = (status) => STATUS_LABEL[status] ?? status;
const bullets = (list, none) => (list.length ? list.map((x) => `- ${x}`) : [`- ${none}`]);

// ── stages, tests and what is left ───────────────────────────────────────────

const testsOf = (events) => lastBy(events.flatMap((e) => (e.tests ?? []).map((t) => ({ ...t, round: e.round }))), (t) => t.where);
const testWord = (t) => `${t.where} ${word(t.status)}${Number.isInteger(t.pass) && Number.isInteger(t.tests) ? ` ${t.pass}/${t.tests}` : ""}`;

function testsText(tests) {
  if (tests.length <= 3) return tests.map(testWord).join(", ");
  const count = (s) => tests.filter((t) => t.status === s).length;
  return `시험 ${tests.length}곳: 통과 ${count("pass")}, 실패 ${count("fail")}, 미검증 ${count("unverified")}`;
}

function visualText(events) {
  const views = latestVisual(events);
  const scores = views.map((v) => v.score).filter(Number.isFinite);
  return views.length ? `화면 ${views.length}개, 최저 점수 ${scores.length ? Math.min(...scores) : NONE}` : "";
}

// What stands behind a stage: its verdicts, tests and scores, else its own words, else that nothing was recorded.
function evidenceOf(stage, events) {
  const mine = events.filter((e) => e.stage === stage.id);
  const verdicts = lastBy(mine.filter((e) => e.verdict), (e) => e.verdict.by)
    .map((e) => `${e.verdict.by} ${e.verdict.result}${e.round ? `(${e.round}회차)` : ""}`);
  const facts = [...verdicts, testsText(testsOf(mine)), visualText(mine)].filter(Boolean);
  return facts.join(". ") || clip(stage.summary, 160) || NONE;
}

const stageTable = (sum, events) => table(["단계", "결과", "근거"],
  sum.stages.map((s, i) => [`${i} ${s.label}`, word(s.status), evidenceOf(s, events)]));

function machineTable(events) {
  const rows = testsOf(events).map((t) => [t.where, OS_NAME[t.os] ?? t.os ?? NONE, word(t.status),
    [t.pass, t.fail, t.skipped].map((n) => n ?? "-").join(" / "), t.round ? `${t.round}회차` : "-", clip(t.note, 120) || "-"]);
  return rows.length ? table(["위치", "OS", "결과", "통과 / 실패 / 건너뜀", "회차", "비고"], rows) : [`- 시험: ${NONE}`];
}

// An OS counts as looked at when tests ran on it; comparing output files (compare:) is no such test.
function untestedOs(events) {
  const ran = new Set(testsOf(events).filter((t) => t.status !== "unverified" && !t.where.startsWith("compare:")).map((t) => t.os));
  return Object.keys(OS_NAME).filter((os) => !ran.has(os)).map((os) => OS_NAME[os]);
}

// Why the stage stopped, whole: the headline cuts it, and the stage table shows its verdicts instead.
const stoppedWhy = (s, events) => (["stopped", "failed"].includes(s.status) ? events.filter((e) => e.stage === s.id && e.status === s.status).at(-1)?.reason : null);

function leftOver(sum, events, bad) {
  const os = untestedOs(events);
  const why = (s) => (stoppedWhy(s, events) ? `. 까닭: ${clip(stoppedWhy(s, events), 1000)}${s.spawned ? `. ${s.spawned}` : ""}` : "");
  return [
    ...sum.stages.filter((s) => !["done", "skipped"].includes(s.status)).map((s) => `${s.label}: ${word(s.status)}${why(s)}`),
    ...sum.stages.filter((s) => !["APPROVE", "PASS"].includes(s.lastVerdict?.result) && !s.lastVerdict?.onlyOutside)
      .flatMap((s) => (s.lastVerdict?.blockers ?? []).map((b) => `${s.label}의 풀리지 않은 blocker(${s.lastVerdict.by}): ${clip(b, 500)}`)),
    ...testsOf(events).filter((t) => t.status !== "pass").map((t) => `시험 ${t.where}: ${word(t.status)}${t.note ? `. ${clip(t.note, 300)}` : ""}`),
    ...latestVisual(events).filter((v) => v.verdict !== "pass").map((v) => `화면 ${v.name}: ${v.verdict ? word(v.verdict) : `판정 ${NONE}`}`),
    ...(os.length ? [`시험을 돌린 기록이 없는 OS: ${os.join(", ")}`] : []),
    ...(bad.length ? [`장부에서 읽지 못한 줄: ${bad.join(", ")}`] : []),
  ];
}

// ── ralph-qa's declarations ──────────────────────────────────────────────────

const readOr = (file) => (existsSync(file) ? readFileSync(file, "utf8") : null);

// The report of the highest round.
function lastQaReport(dir) {
  const rounds = existsSync(join(dir, "qa")) ? readdirSync(join(dir, "qa")).map((f) => /^ralph-qa-r(\d+)\.md$/.exec(f)?.[1]).filter(Boolean) : [];
  return `qa/ralph-qa-r${rounds.length ? Math.max(...rounds.map(Number)) : "<k>"}.md`;
}

// Its verdicts' notes, a verdict recorded twice told once, and no sentence the block already holds.
function verdictNotes(seen, block) {
  const held = flat(block ?? "");
  const rest = (note) => flat(note).split(/(?<=\.)\s+/).filter((s) => !held.includes(s.replace(/\.$/, ""))).join(" ");
  return [...new Set(seen.map((e) => [e.verdict, e.round]).filter(([v]) => v.note && rest(v.note))
    .map(([v, round]) => `- ${round ? `${round}회차 ` : ""}${v.result}: ${clip(rest(v.note), 500)}`))];
}

// The block as the answer gives it, the whole of it standing in its file: without the lines that say nothing was used, the
// seats of the rounds before the last, and the folder of the gate records, which has a line of its own below.
function shortBlock(block) {
  const lines = block.split("\n"), last = lines.map((l) => /^\s*반복 \d+ = \{/.test(l)).lastIndexOf(true);
  return lines.filter((l, i) => !/^(?:프로브\(관측\): 미실행|(?:선택\(관측\)|외부 전송\(선언\)|게이트\(신고\)): 없음\s*$|정리\(관측\): )/.test(l)
    && !(i < last && /^\s*반복 \d+ = \{/.test(l))).join("\n");
}

// A long hash by its first 12 characters: typed again whole, one came out as a value that stood nowhere. A part of a path
// or of a name stays, for it is there to be used.
const LONG_HASH = /(?<![\w/\\.-])([0-9a-f]{12})[0-9a-f]{20,}(?![\w/\\-]|\.\w)/g;
const shortHashes = (text) => text.replace(LONG_HASH, "$1");

// How the block stands against the ledger's last verdict of that stage.
function againstLedger(block, last) {
  const said = resultOf(block);
  if (!said || !last) return [];
  if (said !== last.result) return [`- 장부의 마지막 판정은 ${last.result} 로, 이 글의 판정 줄과 다름`];
  const diffs = seatDiffs(block, last.seats);
  return diffs.length ? [`- 장부의 좌석 기록과 다름: ${diffs.join(". ")}`] : [];
}

// The block is the text the ledger kept when it took ralph-qa's report; the file, which anyone may have written since,
// speaks only for a run that has none.
function declaration(dir, id, plain, events) {
  const label = STAGES.find((s) => s.id === id).label;
  const seen = events.filter((e) => e.stage === id && e.verdict?.by === "ralph-qa");
  const kept = lastDeclared(events, id) ?? { file: plain, text: readOr(join(dir, plain)), plain: true };
  const block = declarationOf(kept.text);
  const changed = kept.plain ? null : declaredChange(dir, kept);
  const shown = shortBlock(block ?? ""), fence = fenceFor(shown);
  return [`**${label}** (전문: 실행 폴더의 \`${kept.file}\`)`, "",
    ...(block ? [`${fence}text`, shown, fence] : [`- ralph-qa 선언 블록: ${kept.none ? `원문 없음(${clip(kept.none, 300)})` : NONE}`]),
    ...(changed ? [`- \`${kept.file}\` 은 기록 뒤 ${changed}. 위 글은 장부가 기록해 둔 원문임`] : []),
    ...againstLedger(block, seen.at(-1)?.verdict), ...verdictNotes(seen, block), ""];
}

// The first line of 05-baseline.md is the folder of the gate records.
function gateFolder(dir) {
  const at = (readOr(join(dir, "05-baseline.md")) ?? "").split(/\r?\n/)[0].replaceAll("`", "").trim();
  if (!isAbsolute(at)) return NONE;
  return existsSync(at) ? `남아 있음(${at})` : "남아 있지 않음";
}

// ── what changed ─────────────────────────────────────────────────────────────

function fileLine(name, root, args) {
  const out = git(root, ["-c", "core.quotePath=false", ...args]);
  if (out === null) return `${name}: ${NONE}`;
  const files = out.split("\n").filter(Boolean);
  if (!files.length) return `${name}: 없음`;
  const more = files.length > FILES_MAX ? ` 외 ${files.length - FILES_MAX}개` : "";
  return `${name} ${files.length}개: ${files.slice(0, FILES_MAX).map((f) => `\`${f}\``).join(", ")}${more}`;
}

function excludeLine(root) {
  const at = git(root, ["rev-parse", "--git-path", "info/exclude"]);
  const lines = ((at && readOr(resolve(root, at))) ?? "").split(/\r?\n/);
  const put = lines.filter((_, i) => lines[i - 1] === "# banker ultra-chain runs");
  return `로컬 제외 파일(\`.git/info/exclude\`)에 ultra-chain 이 넣은 줄: ${put.map((l) => `\`${l}\``).join(", ") || "없음"}`;
}

function changes(run) {
  const branch = run.repo && existsSync(run.repo) ? git(run.repo, ["rev-parse", "--abbrev-ref", "HEAD"]) : null;
  if (!branch) return [`- 바꾼 파일과 브랜치: ${NONE}(git 저장소를 읽지 못함)`];
  const commits = run.baseCommit ? git(run.repo, ["rev-list", "--count", `${run.baseCommit}..HEAD`]) : null;
  return bullets([
    fileLine("스테이징한 파일", run.repo, ["diff", "--cached", "--name-only"]),
    fileLine("스테이징하지 않은 변경", run.repo, ["diff", "--name-only"]),
    fileLine("git 이 추적하지 않는 파일", run.repo, ["ls-files", "--others", "--exclude-standard"]),
    `시작한 뒤의 커밋: ${commits === null ? NONE : `${commits}개`}`,
    `브랜치: ${branch}${run.branch && run.branch !== branch ? `(시작할 때 ${run.branch})` : ""}`,
    excludeLine(run.repo),
  ]);
}

// ── page, preview and what comes next ────────────────────────────────────────

function pageLine(dir) {
  try {
    return `과정 보고서: ${writeReport(dir)}`;
  } catch (e) {
    return `과정 보고서: 만들지 못함(${e.message})`;
  }
}

async function previewLines(dir) {
  const state = readState(siblingState(dir));
  const serve = `node "${slashed(fileURLToPath(new URL("./serve.mjs", import.meta.url)))}"`;
  const run = `"${slashed(dir)}"`;
  const again = `다시 띄우기: \`${serve} ${run}\``;
  if (!state?.url) return ["미리보기: 떠 있지 않음", again];
  return [`미리보기: ${state.url}${(await isRunning(siblingState(dir))) ? "" : " (지금 응답은 확인하지 못함)"}`,
    `끄기: \`${serve} --stop ${run}\`. 마지막 요청 뒤 12시간에 스스로 꺼짐`, again];
}

function choices(dir, run, sum) {
  if (sum.overall === "done") {
    const talk = run.runtime === "codex" ? "" : ", 대화 기록 HTML(`banker:lineage`, 비용이 큼)";
    return `다음 행동을 고르십시오: 여기서 끝냄(기본, 로컬에만 둠), 커밋 메시지와 PR 본문 초안 만들기${talk}, 커밋이나 push 나 PR 생성.`;
  }
  const skill = run.runtime === "codex" ? "$banker-ultra-chain" : "/banker:ultra-chain";
  return `다음 행동을 고르십시오: 남은 것을 정해 이어 하기(\`${skill} --run="${slashed(dir)}" --from=${sum.current}\`), 여기서 끝냄.`;
}

// ── the whole text ───────────────────────────────────────────────────────────

// task.md's first line is the arguments as given, flags included; the task itself follows, or stands in that line.
function taskLine(dir) {
  const file = join(dir, "task.md");
  try {
    const [args, ...rest] = (existsSync(file) ? readTask(file) : "").split(/\r?\n/);
    return clip(rest.join(" "), 400) || clip(args, 400) || NONE;
  } catch (e) {
    return `${NONE}(${e.message})`;
  }
}

// The cost limit of the build, as run-cost.mjs kept it since this run began. Codex's ralph has none.
function costOf(run, events) {
  const built = events.some((e) => e.stage === "build" && e.status !== "skipped");
  return run.runtime !== "codex" && run.repo && built ? [`- ${costLine(run.repo, process.env, Date.parse(run.createdAt))}`] : [];
}

// The agreed plan, and how it was agreed on: once ralph-qa has judged the stage, the table shows verdicts alone. What ralph-qa
// said of that plan comes from its own records: the note was written before it was called.
function planLine(dir, events) {
  const agreed = events.map((e) => e.stage === "plan" && ["ralplan", "banker-plan"].includes(e.verdict?.by)).lastIndexOf(true), note = events[agreed]?.verdict.note;
  const judged = events.slice(agreed + 1).filter((e) => e.stage === "plan" && e.verdict?.by === "ralph-qa"), round = judged.filter((e) => e.round).at(-1)?.round;
  const file = join(dir, "03-plan.md");
  return [`- 계획: ${existsSync(file) ? `\`${slashed(file)}\`` : NONE}`, ...(note ? [clip(note.replace(/^계획:\s*/, ""), 400)] : []),
    ...(agreed >= 0 && judged.length ? [`ralph-qa ${judged.at(-1).verdict.result}${round ? `(${round}회차)` : ""}`] : [])].map((s) => s.replace(/\.$/, "")).join(". ");
}

// A long reason that stood above is pointed at.
const lookLines = (look) => look.map((c, i) => {
  const why = clip(c.why, 500), first = look.findIndex((x) => clip(x.why, 500) === why);
  return `${i + 1}. ${clip(c.item, 300).replace(/\.$/, "")}. 까닭: ${first < i && why.length > 40 ? `${first + 1}번과 같음` : why || NONE}${c.ref ? ` (\`${c.ref}\`)` : ""}`;
});

export async function finalText(dir) {
  const run = readRun(dir);
  const { events: told, bad } = readEvents(dir);
  const events = caughtUp(told);
  const sum = summarize(events);
  const page = pageLine(dir);
  const look = checklistItems([{ checklist: ledgerChecklist(dir, told) }, ...events]);
  const built = sum.stages.find((s) => s.id === "build").summary;
  const text = [
    `${headline(sum)}. 사람이 볼 것 ${look.length}건`, "",
    `- 요청: ${taskLine(dir)}`, planLine(dir, events), `- 구현: ${clip(built, 400) || NONE}`, ...baselineLine(events, run.runtime === "codex"), `- 검토자 수: ${agentsText(run)}`, ...costOf(run, events), "",
    "## 단계", "", ...stageTable(sum, events), "",
    "## 검증 선언", "", ...declaration(dir, "plan", "03-ralph-qa.md", events), ...declaration(dir, "qa", lastQaReport(dir), events),
    `- 게이트 기록 폴더: ${gateFolder(dir)}`, "",
    "## 시험", "", ...machineTable(events), "",
    "## 사람이 볼 것", "", ...(look.length ? lookLines(look) : ["- 없음"]), "",
    "## 미검증과 남은 일", "", ...bullets(leftOver(sum, events, bad), "기록에 남은 것 없음"), "",
    "## 바꾼 것", "", ...changes(run), "",
    "## 보고서와 실행 폴더", "", ...bullets([page, ...(await previewLines(dir)), `실행 폴더: ${dir}`]), "",
    choices(dir, run, sum),
  ].join("\n"), short = shortHashes(text);
  return short === text ? text : short.replace("\n## 시험\n", "- 긴 해시는 앞 12자만 적음. 전체 값은 실행 폴더의 같은 기록에 있음\n\n## 시험\n");
}

// ── command line ─────────────────────────────────────────────────────────────

// An unfinished chain is told what comes next, and still gets its text.
function notYet(dir, below = "아래 글을 보내지 않고 ") {
  if (summarize(readEvents(dir).events).overall !== "running") return "";
  return `[다음 차례] 끝나지 않은 단계가 있음. ${nowLine(dir)}\n이어서 할 수 있으면 ${below}그 일을 먼저 함. `
    + `여기서 멈춰야 하면 그 단계의 stopped 를 까닭과 함께 기록하고 ${finalCommand(dir)} 를 다시 돌림\n\n`;
}

// The banker ralph of Codex is still open: its Stop hook would go on after the text, and what follows would stand as the last answer.
function notSent(dir, open, overall) {
  const left = ["running", "done"].includes(overall) ? finishRalph(open) : stopRalph(open), next = notYet(dir, "");
  return `아직 보내지 않음: 지금 답을 내면 banker ralph 의 Stop 훅이 턴을 잇고, 그 뒤의 글이 마지막 답이 됨\n`
    + `${next.includes(left) ? "" : `[지금 할 일] ${left}\n`}${next || `그다음 같은 턴에서 ${finalCommand(dir)} 를 다시 돌려 나온 글을 마지막 답으로 보냄\n`}`;
}

// While a mode of OMC is on: { stop } or { note }, see holdAnswer. A run that goes on is only sent back to its stage: ralph
// is what builds there.
function held(dir) {
  const run = readRun(dir);
  const on = modesOn(run), open = openRalph(run);
  const { overall } = summarize(readEvents(dir).events);
  if (open) return { stop: notSent(dir, open, overall) };
  if (overall === "running") return on.some((m) => m.mode === "ralph") ? { stop: notYet(dir, "") } : {};
  if (run.runtime === "codex" || !run.repo) return {};
  const unsigned = overall === "done" && on.some((m) => m.mode === "ralph");
  const { stop, note } = holdAnswer(run.repo, process.env, { counter: join(dir, ".held"), command: finalCommand(dir),
    first: unsigned ? "ralph 의 closeout 이 남았으면 먼저 하고, " : "", also: `. ${run.id} 는 실행 폴더의 번호라 그것으로 찾으면 없다고 나옴` });
  return { stop: stop && `${stop}\n`, note };
}

// One run made this text and removed the folder after it, so the text said "남아 있음" of a folder that was gone.
const GATE_BACKS = 2;
function gatesLeft(dir) {
  const { events } = readEvents(dir), command = gateCleanup(dir), turn = readTurn(dir);
  if (!command || summarize(events).overall !== "done") return "";
  const t = events.at(-1).t, nth = (turn.gates?.t === t ? turn.gates.nth : 0) + 1;
  if (nth > GATE_BACKS) return "";
  try {
    writeTurn(dir, { ...turn, gates: { t, nth } });
  } catch {
    return ""; // not counted, so not asked: it could go on without end
  }
  return `아직 보내지 않음: 게이트 기록 폴더가 남아 있어 글에 그렇게 적힘\n[지금 할 일] ${command} 로 지운 뒤, 같은 턴에서 ${finalCommand(dir)} 를 다시 돌려 나온 글을 마지막 답으로 보냄. `
    + `지울 수 없으면 그대로 다시 돌림(이 까닭으로 돌려보내는 것은 많아야 ${GATE_BACKS}번, 지금 ${nth}번째)\n`;
}

function keep(file, text) {
  try {
    writeFileSync(file, `${text}\n`);
    return `같은 글이 ${file} 에 있음. 출력이 잘렸거나 한글이 깨져 보이면 그 파일을 파일 도구로 끝까지 읽음`;
  } catch (e) {
    return `${file} 에는 쓰지 못함(${e.code ?? e.message})`;
  }
}

// The end this text was made for, for Codex's Stop hook (chain-answer.mjs, codexAnswer).
function ended(dir) {
  const { events } = readEvents(dir);
  if (summarize(events).overall === "running") return;
  try {
    writeTurn(dir, { ...readTurn(dir), final: events.filter((e) => e.status !== "note").at(-1).t });
  } catch {
    // the text itself is out: only the hook goes without
  }
}

// The last lines of the output. One run had the text, wrote a shorter answer of its own and said the page was not made.
function sendIt(dir, text) {
  const lines = text.split("\n");
  const stage = summarize(readEvents(dir).events).current ?? "share";
  const made = text.includes("- 과정 보고서: 만들지 못함") ? "" : " index.html 과 final.md 는 이 명령이 이미 만들었음.";
  return "[지금 할 일] 사용자는 이 출력을 보지 못함. 두 표지 사이의 글만(표지 줄은 빼고) 글자 그대로 마지막 답으로 보냄. 줄이거나 다시 쓰거나 덧붙이지 않음."
    + ` 멈춘 실행도 같음.${made} 사용자가 정할 것이 글에 빠졌으면 답에 덧붙이지 않고, \`${LEDGER} event "${slashed(dir)}" --stage ${stage} --status note --file <checklist 를 적은 파일>\` 로 넣은 뒤 이 명령을 다시 돌림\n`
    + `마지막 답의 첫 줄은 "${lines[0]}", 끝 줄은 "${lines.at(-1)}" 이고 그 사이까지 모두 ${lines.length}줄임. 새로 쓴 요약은 마지막 답이 아님\n`;
}

export async function main(argv, out = process.stdout, err = process.stderr) {
  if (argv.length !== 1 || argv[0].startsWith("--")) {
    err.write("usage: node chain-final.mjs <run>\n");
    return 2;
  }
  try {
    const dir = resolve(argv[0]);
    const { stop: open, note = "" } = held(dir), left = open ? "" : gatesLeft(dir), stop = open || (left && `${note}${left}`);
    if (stop) {
      out.write(stop);
      return 1;
    }
    const text = await finalText(dir);
    const kept = keep(join(dir, "final.md"), text);
    ended(dir);
    out.write(`${note}${notYet(dir)}${kept}\n\n[보낼 글]\n${text}\n[보낼 글 끝]\n${sendIt(dir, text)}`);
    return 0;
  } catch (e) {
    err.write(`chain-final: ${e.message}\n`);
    return 1;
  }
}

// Run as a command, also when reached through a symlinked path: Node resolves
// symlinks for import.meta.url but not for process.argv[1].
const invokedDirectly = () => {
  // a path realpath cannot read is compared as given (resolve): answering false made the command exit 0 doing nothing.
  const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
  return Boolean(process.argv[1]) && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url));
};

if (invokedDirectly()) process.exitCode = await main(process.argv.slice(2));
