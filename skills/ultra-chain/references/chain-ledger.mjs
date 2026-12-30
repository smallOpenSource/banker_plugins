#!/usr/bin/env node
// Run ledger for /banker:ultra-chain. A run is one folder that holds the chain's artifacts and two files:
// run.json (when, where and from which commit the run started) and events.jsonl (one JSON line per stage
// event). The time of every event is taken here, never written by the model. Pure Node, no dependencies.
//
//   node chain-ledger.mjs init --base <folder> [--runtime claude|codex] [--agents N] [--auto] [--skip <stage,...>] [--exclude]
//                               [--boxes all|none|<name,...>] [--max N] [--codex|--gemini|--opencode[=<model>]]
//                               (from the root of a repository; records the preflight's start too. Takes every flag of
//                               the skill as the user gave it; what init has no use for comes back in the later stages.
//                               A flag that is not in the user's own words is sent back: chain-said.mjs, --said "<quote>")
//   node chain-ledger.mjs event <run> --stage <id> --status <status> [--file <event.json>] [--round <n>]
//                               [--summary <text>] [--reason <text>] [--report <v>/report.md | --no-report <why>]
//                               (ralph-qa's report, copied to 03-ralph-qa.md or qa/ralph-qa-r<k>.md: chain-declare.mjs)
//   node chain-ledger.mjs boxes <run> --file <boxes.mjs report> [--stage <id>] [--round <n>]
//                               [--unverified <box,...> --why <text>]
//   node chain-ledger.mjs gates <run> --file <g>/evidence.md --round <k> [--stage <id>]
//                               (ralph-qa's gate-evidence.mjs records of iteration <k>; observed only)
//   node chain-ledger.mjs compare <run>
//                               (mock/expected against actual/, written to visual/compare-r<k>.md: chain-compare.mjs)
//   node chain-ledger.mjs frame <run>
//                               (actual/<view>.html, the mock's page with the real output in it: chain-frame.mjs)
//   node chain-ledger.mjs wait <run> --ask <the question>
//                               (before a turn that ends on a question to the user: chain-stop.mjs then lets it end)
//   node chain-ledger.mjs show <run>
//
// Exit codes: 0 done, 1 a file could not be read or written (a missing or broken --file included),
// 2 a usage error or a rejected event (a stage started or ended before the one ahead of it is done, or ended without
// what it must leave since it was last reopened; GATES below. Missing results of lfm send the research stage back twice
// at most; then it ends with that fact in the last answer. The build does not start while product files changed since
// `init` have no reason on the checklist: chain-early.mjs. The visual stage also does not end while a mock page
// changed after its approval has no reason on the checklist. The interview is sent back twice at most for a spec that does
// not have its form: chain-spec.mjs. The mock is sent back twice at most for output lines no expected file has, or an
// expected output it does not show: chain-frame.mjs. A record that puts down a later work as not done yet is sent back twice at
// most (chain-facts.mjs), and so is a consent on a plan that only the Critic saw again (chain-resume.mjs). A critic round of the build stage takes its seats' verdicts
// from their sub-agents' own answers: critic-seats.mjs; a round whose seats it cannot tell apart is sent back four
// times at most, with what to do next. An --auto run that stops a stage with nothing of it done is sent back twice
// a step at most, each time with another way on (stepOf), and never once a stop has been offered; a stage that can still
// go on to its end, or of which nothing at all was begun, or whose skill was called and started no sub-agent, is sent back
// until GO_BACKS (goesOn). A stop asked for again with nothing done in between does not use up the two, IDLE_BACKS times a
// stage. One whose sub-agent tool is not there is taken at once. A stage
// skipped without the user's --skip is sent back twice at most; then the run ends as STOPPED, not as done).
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { homedir, tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { changedSinceStart, inStateFolder, treeState } from "./chain-early.mjs";
import { NOTHING, REPORT_FILE, countOf, hasReport, reportChecklist, takeReport } from "./chain-declare.mjs";
import { recentAgents, settleCritic } from "./critic-seats.mjs";
import { freeHand, interviewOpen, interviewWays, planLeft, readHand, researchWays, seatCalls, workMark } from "./chain-resume.mjs";
import { closeStep, draftText, modesOn, ralphBaselined, ralphStep, sessionLine, sessionOf, slashed } from "./chain-build.mjs";
import { beginRalph, endedRalph, finishRalph, openRalph, recordRalph } from "./chain-ralph.mjs";
import { baselineStands, buildFacts, notYet, settledWords } from "./chain-facts.mjs";
import { saidSo, skipsIn, unsaid, userWords } from "./chain-said.mjs";
import { clearCall } from "./ralph-signoff.mjs";
import { compareExpected, isOutput } from "./chain-compare.mjs";
import { framesOf, gapWords, viewsOf, writeFrames } from "./chain-frame.mjs";
import { readTurn, writeTurn } from "./chain-answer.mjs";
import { ANYWHERE, DECIDED, SPEC_FORM, specChecklist, specGap, specLines } from "./chain-spec.mjs";

// The folder programs start in: the home folder (Windows looks for a program in the working folder first, so a
// program planted in the folder worked on never runs), or the temp folder when there is no home folder.
const startDir = () => (existsSync(homedir()) ? homedir() : tmpdir());

export const STAGES = [
  { id: "preflight", label: "사전 점검" },
  { id: "research", label: "자료 조사" },
  { id: "interview", label: "모호성 제거" },
  { id: "plan", label: "합의 계획" },
  { id: "mock", label: "목업" },
  { id: "build", label: "구현" },
  { id: "qa", label: "OS 시험과 합의 검증" },
  { id: "visual", label: "시각 검토" },
  { id: "trace", label: "과정 시각화" },
  { id: "share", label: "결과 공유" },
];
export const STAGE_IDS = STAGES.map((s) => s.id);
export const STATUSES = ["started", "done", "failed", "skipped", "stopped", "note"];
const TERMINAL = new Set(["done", "failed", "skipped", "stopped"]);
const NEEDS_REASON = new Set(["failed", "skipped", "stopped"]);
const VERDICTS = ["APPROVE", "ITERATE", "REJECT", "INCONCLUSIVE", "PASS", "FAIL", "STOPPED"];
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export class UsageError extends Error {}

// ── values ───────────────────────────────────────────────────────────────────

// A path the report may link to: relative to the run folder, forward slashes, no `..`, no drive or scheme.
export function runPath(p) {
  if (typeof p !== "string" || !p || p.length > 300 || /[\u0000-\u001F]/.test(p)) return null;
  const s = p.replace(/\\/g, "/");
  if (s.startsWith("/") || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(s)) return null;
  const parts = s.split("/").filter((x) => x !== ".");
  if (!parts.length || parts.some((x) => x === ".." || x === "")) return null;
  return parts.join("/");
}

const text = (max) => (v) => (typeof v === "string" && v.length <= max ? v.replace(CONTROL, "") : undefined);
const int = (lo, hi) => (v) => (Number.isInteger(v) && v >= lo && v <= hi ? v : undefined);
const num = (lo, hi) => (v) => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : undefined);
const oneOf = (...xs) => (v) => (xs.includes(v) ? v : undefined);
const bool = () => (v) => (typeof v === "boolean" ? v : undefined);
const path = () => (v) => runPath(v) ?? undefined;
const COUNT = int(0, 10_000_000);

// The judges of one visual view (stage 7): every judge's score and its verdict after the score rule.
const JUDGES = { max: 20, fields: {
  id: [text(60), true, "60자 이하 글"], score: [num(0, 100), false, "0~100 수"],
  verdict: [oneOf("pass", "revise", "fail", "unverified"), true, "pass, revise, fail, unverified"] } };

// Each field: [check, required, what the check wants]. A check returns the cleaned value or undefined. `lists` are
// arrays of records inside one record.
const RECORDS = {
  artifacts: { max: 50, fields: { label: [text(200), false, "200자 이하 글"], path: [path(), true, "실행 폴더 기준 상대 경로"] } },
  tests: { max: 60, fields: {
    where: [text(100), true, "100자 이하 글"], os: [oneOf("linux", "darwin", "win32", "other"), false, "linux, darwin, win32, other"],
    status: [oneOf("pass", "fail", "unverified"), true, "pass, fail, unverified"], tests: [COUNT, false, "0 이상 정수"],
    pass: [COUNT, false, "0 이상 정수"], fail: [COUNT, false, "0 이상 정수"], skipped: [COUNT, false, "0 이상 정수"],
    note: [text(500), false, "500자 이하 글"], log: [path(), false, "실행 폴더 기준 상대 경로"] } },
  visual: { max: 100, fields: {
    name: [text(100), true, "100자 이하 글"], mock: [path(), false, "실행 폴더 기준 상대 경로"],
    actual: [path(), false, "실행 폴더 기준 상대 경로"], score: [num(0, 100), false, "0~100 수"],
    verdict: [oneOf("pass", "revise", "fail", "unverified"), false, "pass, revise, fail, unverified"], intended: [bool(), false, "true, false"],
    note: [text(500), false, "500자 이하 글"] }, lists: { judges: JUDGES } },
  checklist: { max: 60, fields: {
    item: [text(300), true, "300자 이하 글"], why: [text(500), false, "500자 이하 글"], ref: [path(), false, "실행 폴더 기준 상대 경로"] } },
  seats: { max: 20, fields: {
    id: [text(60), true, "60자 이하 글"], lens: [text(30), false, "30자 이하 글"], model: [text(100), false, "100자 이하 글"],
    verdict: [oneOf("APPROVE", "ITERATE", "REJECT", "ERROR"), true, "APPROVE, ITERATE, REJECT, ERROR"],
    agent: [text(1000), false, "1000자 이하 글"], seen: [text(8000), false, "8000자 이하 글"], sha: [text(64), false, "64자 이하 글"] } },
};
const EVENT_FIELDS = {
  stage: [oneOf(...STAGE_IDS), true, STAGE_IDS.join(", ")], status: [oneOf(...STATUSES), true, STATUSES.join(", ")],
  summary: [text(4000), false, "4000자 이하 글"], reason: [text(1000), false, "1000자 이하 글"], round: [int(1, 99), false, "1~99 정수"],
};
const VERDICT_FIELDS = {
  by: [text(100), true, "100자 이하 글"], result: [oneOf(...VERDICTS), true, VERDICTS.join(", ")], note: [text(1000), false, "1000자 이하 글"],
};
const EVENT_LISTS = ["artifacts", "tests", "visual", "checklist"];

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// Checks the plain fields of one record; unknown keys are refused so a typo does not vanish silently.
function checkFields(obj, fields, where, extra = []) {
  if (!isObject(obj)) throw new UsageError(`${where}: 객체가 아닙니다`);
  const unknown = Object.keys(obj).filter((k) => !Object.prototype.hasOwnProperty.call(fields, k) && !extra.includes(k));
  if (unknown.length) throw new UsageError(`${where}: 모르는 항목 ${unknown.join(", ")}`);
  const out = {};
  for (const [key, [check, required, want]] of Object.entries(fields)) {
    if (obj[key] === undefined) {
      if (required) throw new UsageError(`${where}.${key}: 꼭 있어야 합니다(${want})`);
      continue;
    }
    const value = check(obj[key]);
    if (value === undefined) throw new UsageError(`${where}.${key}: ${want} 이어야 합니다`);
    out[key] = value;
  }
  return out;
}

function checkItem(item, spec, where) {
  const lists = spec.lists ?? {};
  const out = checkFields(item, spec.fields, where, Object.keys(lists));
  for (const [key, sub] of Object.entries(lists)) if (item[key] !== undefined) out[key] = checkList(item[key], sub, `${where}.${key}`);
  return out;
}

function checkList(list, spec, where) {
  if (!Array.isArray(list) || list.length > spec.max) throw new UsageError(`${where}: ${spec.max}개 이하 배열이어야 합니다`);
  return list.map((item, i) => checkItem(item, spec, `${where}[${i}]`));
}

const BLOCKERS = { max: 50, fields: { item: [text(1000), true, "1000자 이하 글"] } };

function checkVerdict(v) {
  const out = checkFields(v, VERDICT_FIELDS, "verdict", ["seats", "blockers"]);
  if (v.seats !== undefined) out.seats = checkList(v.seats, RECORDS.seats, "verdict.seats");
  if (v.blockers !== undefined) {
    if (!Array.isArray(v.blockers)) throw new UsageError("verdict.blockers: 글의 배열이어야 합니다");
    out.blockers = checkList(v.blockers.map((b) => ({ item: b })), BLOCKERS, "verdict.blockers").map((b) => b.item);
  }
  return out;
}

// Validates one event and returns its cleaned copy (paths normalized, control characters removed).
export function checkEvent(raw) {
  const event = checkFields(raw, EVENT_FIELDS, "event", [...EVENT_LISTS, "verdict"]);
  if (NEEDS_REASON.has(event.status) && (!event.reason || NOTHING.test(event.reason))) throw new UsageError(`event.reason: status 가 ${event.status} 이면 이유가 있어야 합니다`);
  for (const key of EVENT_LISTS) {
    if (raw[key] !== undefined) event[key] = checkList(raw[key], RECORDS[key], key);
  }
  if (raw.verdict !== undefined) event.verdict = checkVerdict(raw.verdict);
  return event;
}

// ── reviewer count (--agents) ────────────────────────────────────────────────

// One count for every independent verdict of the chain: the ralph-qa seats of stages 3 and 6, the critic seats of
// stage 5 and the judges of stage 7. Under 3 is raised to 3 as ralph-qa does; over 17 is refused (the seat record
// holds 20, less the three outside seats).
const AGENTS_DEFAULT = 3;
const AGENTS_MAX = 17;

function agentsOf(value) {
  if (value === undefined || value === null) return { agents: AGENTS_DEFAULT, agentsSource: "default" };
  const n = typeof value === "number" ? value : /^\d+$/.test(String(value)) ? Number(value) : Number.NaN;
  if (!Number.isInteger(n) || n < 0 || n > AGENTS_MAX) throw new UsageError(`--agents 는 0~${AGENTS_MAX} 정수입니다(좌석 기록 20 에서 외부 좌석 3 을 뺀 상한)`);
  if (n < AGENTS_DEFAULT) return { agents: AGENTS_DEFAULT, agentsSource: "raised", agentsAsked: n };
  return { agents: n, agentsSource: "flag" };
}

// ── the skill's other flags ──────────────────────────────────────────────────

// Three Codex sessions of three handed init the user's whole flag line, and one, refused for `--boxes=none`, ended there.
// So init takes them all: these it has no use for itself, but keeps in run.json (`flags`) and says again in the stages
// that do (FLAGS_OF). `read` gives the value to keep, or undefined for one that is not of the form in `want`.
const SEAT_FLAGS = ["codex", "gemini", "opencode"];
const BOX_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const boxesOf = (v) => {
  const names = v.split(",").map((x) => x.trim()).filter(Boolean);
  const word = names.find((x) => /^(?:all|none)$/i.test(x));
  if (word) return names.length === 1 ? word.toLowerCase() : undefined;
  return names.length && names.every((x) => BOX_NAME.test(x)) ? names.join(",") : undefined;
};
const KEPT = {
  boxes: { want: "all, none, 또는 등록된 박스 이름을 쉼표로 이은 것(--boxes=none, --boxes=win,mac)", read: boxesOf },
  max: { want: "1~99 정수(--max=5)", read: (v) => (/^[1-9]\d?$/.test(v) ? Number(v) : undefined) },
  ...Object.fromEntries(SEAT_FLAGS.map((k) => [k, { want: `값 없이 --${k}, 또는 모델 이름 하나(--${k}=<모델>)`, read: (v) => (v === true || /^[^\s"'`]+$/.test(v) ? v : undefined) }])),
};
const word = (key, value) => (value === true ? `--${key}` : `--${key}=${value}`);
const FLAGS_OF = { plan: [...SEAT_FLAGS, "max"], build: ["max"], qa: ["boxes", ...SEAT_FLAGS, "max"] };

// The end of a stage's `now` and of its to-do line: the flags given that this stage works by.
function flagsNote(meta, id) {
  const flags = meta.flags ?? {};
  const kept = (keys) => keys.filter((k) => flags[k] !== undefined).map((k) => word(k, flags[k]));
  const none = flags.boxes === "none";
  if (id === "preflight") {
    const all = [...(meta.auto ? ["--auto"] : []), ...(meta.skip?.length ? [`--skip=${meta.skip}`] : []), ...(meta.agentsSource === "default" ? [] : [`--agents=${meta.agentsAsked ?? meta.agents}`]), ...kept(Object.keys(KEPT))];
    return meta.flags && all.length ? `. 끝 기록의 summary 에 적을 플래그: ${all.join(" ")}${none ? ". 테스트박스 점검(0단계 6)은 건너뜀" : ""}` : "";
  }
  const given = kept(FLAGS_OF[id] ?? []);
  return given.length ? `. 받은 플래그: ${given.join(" ")}${id === "qa" && none ? "(박스 시험은 하지 않고 그 까닭을 기록함)" : ""}` : "";
}

const seatIds = (prefix, n) => Array.from({ length: n }, (_, i) => `${prefix}#${i + 1}`);
const sameIds = (ids, prefix, n) => ids.length === n && [...ids].sort().join("\n") === seatIds(prefix, n).sort().join("\n");

// Stage 5's critic seat loop: an APPROVE or ITERATE round has exactly <agents> seats critic#1..critic#N, and APPROVE
// only when every seat approves. INCONCLUSIVE (a lost seat) and ralph's own verdict (by "ralph-reviewer") are not counted.
// A critic record takes only the results the loop can end in, so PASS or REJECT cannot slip past the seat count.
const CRITIC_RESULTS = ["APPROVE", "ITERATE", "INCONCLUSIVE", "STOPPED"];
function checkCriticSeats(event, n) {
  const v = event.verdict;
  if (event.stage !== "build" || !v || v.by !== "critic") return;
  if (!CRITIC_RESULTS.includes(v.result)) throw new UsageError(`verdict.result: build 단계 critic 기록은 ${CRITIC_RESULTS.join(", ")} 만 됩니다(받은 값 ${v.result})`);
  if (!["APPROVE", "ITERATE"].includes(v.result)) return;
  const seats = v.seats ?? [];
  if (!sameIds(seats.map((s) => s.id), "critic", n)) {
    throw new UsageError(`verdict.seats: critic ${v.result} 기록은 좌석 ${n}개(${seatIds("critic", n).join(", ")})여야 합니다`);
  }
  if (v.result === "APPROVE" && seats.some((s) => s.verdict !== "APPROVE")) {
    throw new UsageError("verdict.result: 모든 critic 좌석이 APPROVE 일 때만 APPROVE 입니다");
  }
}

// The environment without the other runtime's session id. A Codex started from Claude Code's shell inherits
// CLAUDE_CODE_SESSION_ID (and a Claude Code from Codex's, CODEX_THREAD_ID): the outer session's sub-agents are not this run's.
const OUTER_ID = { claude: "CODEX_THREAD_ID", codex: "CLAUDE_CODE_SESSION_ID" };
const ownEnv = (runtime) => Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== OUTER_ID[runtime]));

// The critic round as its seats' answers have it (critic-seats.mjs), before the checks above. Run folders made before
// that (no `criticAnswers` in run.json) are not checked, so an old run can still be resumed; a record with the wrong
// seats goes on as it is, for checkCriticSeats to refuse. `file`: the --file it came in.
function settled(dir, raw, file) {
  const { agents, criticAnswers, runtime } = readRun(dir);
  const v = raw.verdict;
  if (!criticAnswers || raw.stage !== "build" || v?.by !== "critic" || !["APPROVE", "ITERATE"].includes(v.result)) return { event: raw, notes: [] };
  const event = checkEvent(raw);
  if (!sameIds((event.verdict.seats ?? []).map((s) => s.id), "critic", agents)) return { event, notes: [] };
  const { events } = readEvents(dir);
  const from = freshFrom("build", events);
  if (event.status === "done" && beyondOnly(dir, events)) {
    const { verdict, ...rest } = event;
    return { event: rest, notes: [`critic 의 ${verdict.result} 는 이미 기록돼 있어 done 에 다시 넣지 않았다`] };
  }
  const before = events.flatMap((e, i) => (e.stage === "build" && e.verdict?.by === "critic" ? (e.verdict.seats ?? []).map((s) => ({ ...s, round: e.round, now: i >= from })) : []));
  // Answers count from the start of this pass, or from the last loop that was given up (`INCONCLUSIVE`): the late answer
  // of a seat cut off by a compaction is no verdict of the new loop.
  const pass = events.slice(from).filter((e) => e.stage === "build");
  const begun = pass.filter((e) => e.verdict?.by === "critic" && e.verdict.result === "INCONCLUSIVE").at(-1) ?? pass[0];
  const marks = pass.filter((e) => e.verdict).map((e) => ({ t: Date.parse(e.t), by: e.verdict.by, round: e.round }));
  const refuse = (why, lost) => { throw new UsageError(lost ? `${why}\n${seatsLost(dir, { event, file, pass, ...lost })}` : why); };
  return settleCritic(event, { before, marks, since: begun ? Date.parse(begun.t) : 0, there: begun?.agentsThere ?? null, env: ownEnv(runtime), refuse, nameOf: (id, round) => seatName(runtime === "codex", id, round),
    isLast: (round) => roundsOf(dir, "build", [...sinceHalt("build", events), { ...event, round }], readRun(dir)).left === 0 });
}

// What a seat's agent is told first, so that its answer is found by name: Claude Code's prompt line, Codex's task name.
const seatName = (codex, id, round) => (codex ? `\`${id.replace("#", "_")}_r${round}\`` : `\`${id} ${round}회차\``);
const NAMED_BY = { true: "`task_name` 은 글자 그대로", false: "지시의 첫 줄은 글자 그대로" };
// A seat asked on in its own agent: said before any seat is started. One run asked all three on ahead of the record, and was told
// only when their answers were in that round 2 wanted new seats.
const ASK_ON = {
  true: (round) => `기록하기 전에 \`followup_task\` 로 이어 물어 받은 답은 ${round}회차의 답으로 세어 다음 회차에 쓰지 못함. 기록한 뒤에는 같은 좌석에 이어 물어도 새로 띄운 것과 같게 받음`,
  false: (round) => `다음 회차는 새로 띄워도, 같은 좌석에 \`SendMessage\` 로 이어 물어도 받음. 이어 물을 때는 그 말의 첫 줄을 \`critic#<i> ${round + 1}회차\` 로 씀(회차가 없으면 ${round}회차의 답으로 셈)`,
};
const isCritic = (e) => e.verdict?.by === "critic";

// A round refused because a seat's agent is not to be told is sent back SEAT_BACKS times at most; each is a line of the
// ledger (`seatBack`), counted from the last round on record. One run got the ids of seven agents whose prompts opened
// alike, could not choose, and ended the build it had finished as `stopped`.
const SEAT_BACKS = 4;
const candidate = (k) => `- ${k.ref}(${oneLine(k.line, 160)})${k.description ? ` 설명 "${oneLine(k.description, 80)}",` : ""} ${k.working ? "아직 끝나지 않음" : `${k.verdict ? `VERDICT: ${k.verdict}` : "판정 줄 없음"}, 끝난 때 ${new Date(k.at).toISOString()}`}`;
const oneLine = (s, max) => s.replace(CONTROL, "").replace(/\s+/g, " ").trim().slice(0, max);

function seatsLost(dir, { event, file, pass, open, free }) {
  const codex = readRun(dir).runtime === "codex";
  const round = event.round ?? Math.max(1, ...pass.filter(isCritic).map((e) => e.round ?? 1));
  const n = pass.slice(pass.map(isCritic).lastIndexOf(true) + 1).filter((e) => e.seatBack).length + 1;
  const list = `이번 build 에서 시작했고 아직 좌석이 정해지지 않은 에이전트:\n${free.slice(0, 20).map(candidate).join("\n") || "- 없음"}`;
  const again = `${ledgerCommand(dir, "build", event.status)}${event.round ? ` --round ${event.round}` : ""}${file ? ` --file "${slashed(resolve(file))}"` : ""}\``;
  if (n > SEAT_BACKS) {
    return `${list}\n[지금 할 일] 이 까닭으로 ${SEAT_BACKS}번 돌려보냈으므로 더 고르지 않음. 파일의 verdict.result 를 INCONCLUSIVE 로, ${open.map((s) => s.id).join(", ")} 의 verdict 를 ERROR 로 바꾸고(agent 는 뺌) ${again} 를 돌린 뒤, 그 까닭으로 build 의 stopped 를 기록함`;
  }
  if (pass.length) appendLine(dir, { t: new Date().toISOString(), stage: "build", status: "note", seatBack: n });
  const only = open.length === 1 && free.length === 1 ? free[0].ref : "<위의 id>";
  return `${list}\n[지금 할 일] 구현은 끝난 것이 아니고 멈출 까닭도 아님. build 를 stopped 로 적지 않고 이 판정을 다시 기록함(이 까닭으로 돌려보내는 것은 많아야 ${SEAT_BACKS}번이고 이번이 ${n}번째)\n`
    + `1. 위에 그 좌석이 있으면 파일의 verdict.seats 에서 그 좌석의 줄을 바꿈: ${open.map((s) => JSON.stringify({ id: s.id, verdict: s.verdict, agent: only })).join(", ")}. ITERATE 로 답한 좌석을 빼지 않음. ralph 의 검토자로 띄운 에이전트는 좌석이 아님\n`
    + `2. 없으면 그 좌석만 띄워 답을 받음. ${NAMED_BY[codex]} ${open.map((s) => seatName(codex, s.id, round)).join(", ")}\n`
    + `3. 다시 기록함: ${again}`;
}

// The sub-agents on record when a critic loop begins (the stage's start, or a loop given up): none of this loop's seats.
const beginsLoop = (e) => e.stage === "build" && (e.status === "started" || (e.verdict?.by === "critic" && e.verdict.result === "INCONCLUSIVE"));
const loopFacts = (event, meta) => (beginsLoop(event) ? { agentsThere: recentAgents(ownEnv(meta?.runtime), Date.parse(event.t)) } : {});

// Who judges in which stage. The build's file handed in again as the end of `qa` put three critic seats and their APPROVE
// where nobody of that name had judged, and the last answer said so; any other `by` in the build would slip past the seat
// count above. The visual stage has no judge of a fixed name (a lost round is recorded INCONCLUSIVE), only none of these.
const JUDGES_OF = { plan: ["ralplan", "banker-plan", "ralph-qa"], build: ["critic", "ralph-reviewer"], qa: ["ralph-qa"] };
const NAMED_JUDGES = new Set(Object.values(JUDGES_OF).flat());
const TAKES = { tests: ["build", "qa", "visual"], visual: ["visual"] };
const ANEW = "다른 단계의 파일을 다시 넘긴 것이면 이 단계의 내용으로 새로 써서 기록하십시오";
function checkOwn(event) {
  const { stage, verdict } = event;
  const judges = JUDGES_OF[stage];
  if (verdict && judges && !judges.includes(verdict.by)) throw new UsageError(`verdict.by: ${stage} 단계 판정은 ${judges.join(", ")} 만 기록합니다(받은 값 ${verdict.by}). ${ANEW}`);
  if (verdict && !judges && (stage !== "visual" || NAMED_JUDGES.has(verdict.by))) throw new UsageError(`verdict: ${stage} 단계에는 ${verdict.by} 의 판정이 없습니다. ${ANEW}`);
  for (const [key, stages] of Object.entries(TAKES)) {
    if (event[key]?.length && !stages.includes(stage)) throw new UsageError(`${key}: ${stages.join(", ")} 단계에만 기록합니다(받은 단계 ${stage}). ${ANEW}`);
  }
}

// Stage 7: a view passes only when all <agents> judges judge#1..judge#N pass with 90 or more, and its score is the
// lowest judge score.
function checkVisualJudges(event, n) {
  (event.visual ?? []).forEach((v, i) => {
    if (v.verdict !== "pass") return;
    const where = `visual[${i}]`;
    const judges = v.judges ?? [];
    if (!sameIds(judges.map((j) => j.id), "judge", n)) throw new UsageError(`${where}.judges: pass 는 판정자 ${n}명(${seatIds("judge", n).join(", ")})이 있어야 합니다`);
    if (judges.some((j) => j.verdict !== "pass" || !(j.score >= 90))) throw new UsageError(`${where}.judges: pass 는 모든 판정자가 pass 이고 90점 이상일 때만입니다`);
    const low = Math.min(...judges.map((j) => j.score));
    if (v.score !== low) throw new UsageError(`${where}.score: 판정자 점수의 최솟값 ${low} 이어야 합니다`);
  });
}

// Run folders made before --agents (no `agents` in run.json) are not checked, so an old run can still be resumed.
function checkQuorum(event, meta) {
  if (!isObject(meta) || !Number.isInteger(meta.agents)) return;
  checkOwn(event);
  checkCriticSeats(event, meta.agents);
  checkVisualJudges(event, meta.agents);
}

// ── stage gates ──────────────────────────────────────────────────────────────

// What a stage calls and what it must leave before it may end: files in the run folder (`<k>` is any round) and, per
// entry of `approvals`, one of the named judges whose latest verdict in that stage is APPROVE. A chain that writes the
// plan or the code itself has none of these, so the ledger refuses the stage's end and the start of the next one.
const GATES = {
  preflight: { calls: "점검", files: ["task.md"] },
  research: { calls: "deep-research, lfm", files: ["01-research.md", "01-masters.md"], lfm: true },
  interview: { calls: "ultra-interview", files: ["02-spec.md"] },
  plan: { calls: "ralplan, ralph-qa", files: ["03-plan.md", "03-ralph-qa.md"], approvals: [["ralplan", "banker-plan"], ["ralph-qa"]] },
  mock: { calls: "목업과 승인", files: ["mock/index.html"] },
  build: { calls: "기준선, ralph, critic 좌석", files: ["05-baseline.md"], approvals: [["ralph-reviewer"], ["critic"]] },
  qa: { calls: "gate-evidence, 박스, ralph-qa", files: ["qa/ralph-qa-r<k>.md"], approvals: [["ralph-qa"]] },
  visual: { calls: "기계 대조, 캡처, 판정자", views: true },
  trace: { calls: "chain-report.mjs", files: ["index.html"] },
  share: { calls: "미리보기 서버, 최종 보고" },
};
const CAN_SKIP = ["research", "mock", "visual"];
const approvalName = (names) => `${names.join(" 또는 ")} 의 APPROVE 판정`;
const leavesOf = ({ files = [], approvals = [], views }) => [...files, ...approvals.map(approvalName), ...(views ? ["visual 기록"] : [])];

const stageNo = (id) => `${STAGE_IDS.indexOf(id)}/${STAGES.length - 1} ${STAGES[STAGE_IDS.indexOf(id)].label}`;
const todoLine = (id, meta) => `${stageNo(id)}: ${GATES[id].calls}. 남길 것: ${leavesOf(GATES[id]).join(", ") || "없음"}${flagsNote(meta, id)}`;

function hasFile(dir, name) {
  const at = join(dir, name);
  if (!name.includes("<k>")) return existsSync(at) && statSync(at).size > 0;
  const [head, tail] = basename(name).split("<k>");
  return existsSync(dirname(at)) && readdirSync(dirname(at)).some((f) => f.startsWith(head) && f.endsWith(tail));
}

const approved = (mine, names) => mine.filter((e) => names.includes(e.verdict?.by)).at(-1)?.verdict.result === "APPROVE";

// Where the records that count for a stage begin: after its own last end, and after an earlier stage was worked on
// again (`--from`, a fix loop), since verdicts from before that judged older work. A stage that only starts again,
// as a resume after compaction does, keeps its verdicts. A repeated `done` of a stage with verdicts is new work; of
// the mock it is only a new approval. The preflight changes nothing a later stage judges.
const reworks = (e) => e.status === "started" || (e.status === "done" && Boolean(GATES[e.stage].approvals));
function freshFrom(id, events) {
  const before = STAGE_IDS.slice(1, STAGE_IDS.indexOf(id));
  return events.map((e) => (e.stage === id ? e.status === "done" : before.includes(e.stage) && reworks(e))).lastIndexOf(true) + 1;
}

// 01-masters.md without one `M-n` row: lfm gave no result. That ends the stage only when the web was closed, or with the
// places lfm really opened (three at least, as its web gate does before it gives up). "lfm was not called" is neither.
// Null when there is nothing short, else what the file holds instead.
function lfmShort(dir) {
  if (!hasFile(dir, "01-masters.md")) return null;
  const text = readFileSync(join(dir, "01-masters.md"), "utf8");
  const opened = new Set(text.match(/https?:\/\/[^\s|)>,]+/g));
  if (/\bM-\d+\b/.test(text) || /웹 조사 불가: \S|웹 도구가 꺼짐/.test(text) || opened.size >= 3) return null;
  return { places: opened.size, said: (text.split(/\r?\n/).find((l) => l.trim()) ?? "").replace(CONTROL, "").trim().slice(0, 200) };
}

// The stage is sent back for it LFM_BACKS times at most, by `show` or by a refused `done`. Each one is a line of the
// ledger (`lfmBack`), so a resume goes on counting. After that the stage ends with `lfmShort` in its record.
const LFM_BACKS = 2;
const LFM_LACK = "01-masters.md 의 M-n 줄(lfm 을 부르지 않았으면 지금 부름. 부르고도 결과를 내지 못했으면 lfm 이 실제로 연 주소마다의 결과)";
const lfmBacks = (events) => events.slice(freshFrom("research", events)).filter((e) => e.lfmBack).length;
const lfmGap = (dir, events) => (lfmShort(dir) && lfmBacks(events) < LFM_BACKS ? [LFM_LACK] : []);
const onlyLfm = (missing) => missing.length === 1 && missing[0] === LFM_LACK;
const countBack = (dir, events) => appendLine(dir, { t: new Date().toISOString(), stage: "research", status: "note", lfmBack: lfmBacks(events) + 1 });

// The checklist entry of a research stage that ended so. It does not say that lfm was called: the ledger cannot tell.
function lfmChecklist(events) {
  const short = events.filter((e) => e.stage === "research" && FINISHED.has(e.status)).at(-1)?.lfmShort;
  if (!short) return [];
  return [{ item: "전문가 작업 방식 조사를 마치지 못함", ref: "01-masters.md",
    why: `${short.backs}번 돌려보냈으나 적용 항목(M-n)이 없고 적힌 주소는 ${short.places}곳임. lfm 을 불렀는지는 장부가 확인하지 못함. 파일의 첫 줄: ${short.said || "없음"}` }];
}

// An ended stage whose end came before such work on an earlier stage: it has to be done again.
const outdated = (id, events) => events[freshFrom(id, events) - 1]?.stage !== id;

const COMPARE_LACK = "compare 기록";
const isCompare = (t) => t.where.startsWith("compare:");
const toCompare = (dir) => expectedHashes(dir).map(([path]) => path).filter(isOutput);
const compared = (dir, mine) => !readRun(dir).compares || mine.some((e) => e.tests?.some(isCompare)) || !toCompare(dir).length;

// `ending` is the `done` about to be recorded: its own verdict counts too.
function missingOf(dir, id, events, ending = []) {
  const { files = [], approvals = [], views, lfm } = GATES[id];
  const mine = [...events.slice(freshFrom(id, events)), ...ending].filter((e) => e.stage === id);
  // A run begun before the ledger took ralph-qa's report itself (no `reports` in run.json) is asked for the file only.
  const there = (f) => (f === REPORT_FILE[id] && readRun(dir).reports ? hasReport(mine) : hasFile(dir, f));
  return [...files.filter((f) => !there(f)), ...approvals.filter((names) => !approved(mine, names) && !(names[0] === "critic" && beyondOnly(dir, events, ending))).map(approvalName),
    ...(views && !compared(dir, mine) ? [COMPARE_LACK] : []), ...(views && !mine.some((e) => e.visual?.length) ? ["visual 기록"] : []), ...(lfm ? lfmGap(dir, events) : [])];
}

// A stage still open, for a refusal and for `next`: what to call and what is not there yet. A reopened stage that
// leaves only files still has the old ones, so the line says to do it again.
function openLine(dir, id, events) {
  const { approvals, views } = GATES[id];
  const again = !approvals && !views && events.some((e) => e.stage === id && e.status === "done");
  return `${stageNo(id)}: ${GATES[id].calls}. 아직 없는 것: ${missingOf(dir, id, events).join(", ") || (again ? "이 단계를 다시 한 뒤의 done 기록" : "done 기록")}`;
}

function checkOrder(dir, { stage, status }, events) {
  const open = summarize(events).stages.slice(0, STAGE_IDS.indexOf(stage)).find((s) => !FINISHED.has(s.status));
  if (open) throw new UsageError(`앞 단계가 끝나지 않아 ${stage} 의 ${status} 를 기록할 수 없습니다. 먼저 할 것은 ${openLine(dir, open.id, events)}\n[지금 할 일] ${nowLine(dir)}`);
}

// Run folders made before the gates (no `gated` in run.json) are not checked, so an old run can still be resumed.
function checkGate(dir, event, meta) {
  if (!meta?.gated || !["started", "done", "skipped"].includes(event.status)) return;
  if (event.status === "skipped") return checkSkip(dir, event, meta);
  const { events } = readEvents(dir);
  checkOrder(dir, event, events);
  const missing = event.status === "done" ? missingOf(dir, event.stage, events, [event]) : [];
  if (!missing.length) return;
  // What this record itself brings is not asked for again.
  const now = stageNow(dir, event.stage, meta, [...events, { ...event, status: "note" }]);
  const lfm = onlyLfm(missing);
  if (lfm) countBack(dir, events);
  throw new UsageError(`${event.stage} 의 done 을 기록할 수 없습니다. 없는 것: ${missing.join(", ")}${lfm ? `. handoff: ${handoffLine(dir, meta, event.stage)}` : ""}\n[지금 할 일] ${now}`);
}

// A stage the user did not ask to leave out: one run found "visual 기록" missing, wrote the stage down as skipped since a
// CLI has no screen, and ended as 완료 with no picture taken. Taken at once are the user's own --skip, a closed web for the
// research (stage 1), and, where the user is there to be asked, their words. Any other is sent back SKIP_BACKS times in
// a run; then it is taken with `unasked`, and the run does not end as 완료 (headline, skipChecklist).
const SKIP_BACKS = 2;
const NO_WEB = /웹 조사 불가: (?!<오류>)\S|웹 도구가 꺼짐/;
const USER_SAID = /사용자 말: ["“'](?!<)[^"”']*[^\s"”'][^"”']*["”']/;
// The user's --skip: as init got it, and as it stands in the first line of task.md (the arguments as given), since some
// runs left it out of init. The model writes that file: a stage there that the user's words do not name is not theirs.
function skipsOf(dir, meta) {
  const [args] = hasFile(dir, "task.md") ? decodeText(readFileSync(join(dir, "task.md"))).split(/\r?\n/) : [""];
  const words = wordsOf(meta);
  return [...new Set([...(meta.skip ?? []), ...skipsIn(args).filter((s) => CAN_SKIP.includes(s) && (!words || skipsIn(words.call).includes(s)))])];
}
// The user's words of the call that began this run, or null when they cannot be told: no record, another skill's call, or a
// session that goes on with a run of an earlier one.
function wordsOf(meta) {
  const words = userWords(isCodex(meta?.runtime), ownEnv(meta?.runtime));
  return words?.call && !/--run\b/.test(words.call) ? words : null;
}
const isCodex = (runtime) => (runtime ? runtime === "codex" : !process.env.CLAUDE_CODE_SESSION_ID);
function userSaid(said, meta) {
  const [quote] = USER_SAID.exec(said) ?? [], words = quote && wordsOf(meta);
  return Boolean(quote) && (!words || saidSo(words, quote.replace(/^[^"“']*["“']|["”']$/g, "")));
}
function maySkip(dir, { stage, reason = "", summary = "" }, meta) {
  const said = `${reason}\n${summary}`;
  if (skipsOf(dir, meta).includes(stage) || (meta.auto !== true && userSaid(said, meta))) return true;
  return stage === "research" && NO_WEB.test(`${said}\n${hasFile(dir, "01-research.md") ? readFileSync(join(dir, "01-research.md"), "utf8") : ""}`);
}
const skipBacks = (events, stage) => events.filter((e) => e.stage === stage && e.skipBack).length;
const SKIP_WAYS = {
  research: '웹 조사를 정말 할 수 없었으면 까닭에 "웹 조사 불가: <오류>" 를 그대로 적음',
  visual: '브라우저나 판정자가 없어도 건너뜀이 아니라 보기마다 verdict "unverified" 와 까닭으로 적고 done 으로 끝냄',
};
function checkSkip(dir, event, meta) {
  const { stage } = event;
  if (!CAN_SKIP.includes(stage)) throw new UsageError(`${stage} 는 건너뛸 수 없는 단계입니다(건너뛸 수 있는 단계: ${CAN_SKIP.join(", ")}). 하지 않을 거면 --status stopped 와 --reason 으로 멈추십시오`);
  if (maySkip(dir, event, meta)) return;
  const { events } = readEvents(dir);
  checkOrder(dir, event, events);
  const nth = skipBacks(events, stage) + 1;
  if (nth > SKIP_BACKS) return;
  const now = nowLine(dir);
  if (summarize(events).current === "research" && onlyLfm(missingOf(dir, "research", events))) countBack(dir, events);
  appendLine(dir, { t: new Date().toISOString(), stage, status: "note", skipBack: nth });
  throw new UsageError(`${stage} 의 skipped 를 기록하지 않았습니다. 사용자가 --skip 으로 빼라고 한 단계가 아닙니다(받은 --skip: ${skipsOf(dir, meta).join(", ") || "없음"}). `
    + "작은 작업이라는 것, CLI 라는 것, 기계 대조가 같다는 것은 건너뛸 까닭이 아닙니다.\n"
    + `[지금 할 일] ${now}\n`
    + `${[SKIP_WAYS[stage], meta.auto === true ? "" : '사용자가 이 단계를 빼라고 했으면 까닭에 사용자 말: "<그 말 그대로>" 를 적음'].filter(Boolean).map((s) => `${s}. `).join("")}`
    + `이 까닭으로 돌려보내는 것은 많아야 ${SKIP_BACKS}번입니다(지금 ${nth}번째). 그 뒤에는 받지만 실행은 완료가 아니라 STOPPED 로 끝납니다`);
}
const skipFacts = (dir, event, meta) => (meta?.gated && event.status === "skipped" && !maySkip(dir, event, meta) ? { unasked: true } : {});
const skipChecklist = (events) => summarize(events).stages.filter((s) => s.unasked)
  .map((s) => ({ item: `사용자가 빼라고 하지 않은 단계를 건너뜀: ${s.label}`, why: `${skipBacks(events, s.id)}번 돌려보냈으나 하지 않음. 적은 까닭: ${oneLine(s.unasked, 300)}` }));

// What is told of the flags that init could not find in the user's words (checkSaid), and of those it could not look for.
const UNREAD = "세션 기록에서 이 스킬을 부른 사용자의 말을 찾지 못함(기록이 없거나, 다른 스킬이 불렀거나, 다른 세션에서 이어 함)";
function flagChecklist(dir, events) {
  const meta = hasFile(dir, "run.json") ? readRun(dir) : {}, { loose = [], unread = "" } = meta.asked ?? {};
  const skipped = summarize(events).stages.filter((s) => s.status === "skipped").map((s) => s.id);
  const later = meta.asked && !wordsOf(meta) ? skipsOf(dir, meta).filter((s) => skipped.includes(s) && !meta.skip.includes(s)) : [];
  const blind = [unread, later.length ? `--skip=${later}` : ""].filter(Boolean).join(" ");
  return [...loose.map(({ flag, said, given }) => (said ? { item: `플래그가 아니라 말로 청한 것으로 보고 진행함: ${flag}`, ref: "run.json", why: `사용자의 말: "${said}"` }
    : { item: `사용자의 말에서 찾지 못한 플래그로 진행함: ${flag}`, ref: "run.json", why: `사용자의 말이라며 준 "${given}" 이 세션 기록의 사용자 말에 그대로 있지 않음` })),
  ...(blind ? [{ item: `플래그가 사용자의 것인지 대조하지 못함: ${blind}`, ref: "run.json", why: UNREAD }] : [])];
}

// The interview's end waits for a spec of the form (chain-spec.mjs), SPEC_BACKS times at most. Then it is taken as it is,
// and what is missing or stands elsewhere goes before a person.
const SPEC_BACKS = 2;
const specOf = (dir) => (hasFile(dir, "02-spec.md") ? readFileSync(join(dir, "02-spec.md"), "utf8").replace(/^\uFEFF/, "").replaceAll("\r\n", "\n") : "");
const gapOf = (dir) => specGap(specOf(dir), hasFile(dir, "task.md") ? readFileSync(join(dir, "task.md"), "utf8") : "");
const specBacks = (events) => events.slice(freshFrom("interview", events)).filter((e) => e.specBack).length;
const specTodo = (dir, gap) => `02-spec.md 를 고친 뒤 ${doneCommand({ dir, id: "interview" })}. 모자란 것: ${gap.join(". ")}. 틀에 없는 절의 줄은 정한 것이면 "${DECIDED}" 절로, 아니면 맞는 절로 옮김. 틀: ${SPEC_FORM}`;
function checkSpec(dir, event, meta) {
  if (!meta?.specForm || event.stage !== "interview" || event.status !== "done") return;
  const [gap, nth] = [gapOf(dir), specBacks(readEvents(dir).events) + 1];
  if (!gap.length || nth > SPEC_BACKS) return;
  appendLine(dir, { t: new Date().toISOString(), stage: "interview", status: "note", specBack: nth });
  throw new UsageError(`interview 의 done 을 아직 기록하지 않았습니다. 명세가 틀과 다릅니다(이 까닭으로 돌려보내는 것은 많아야 ${SPEC_BACKS}번, 지금 ${nth}번째).\n[지금 할 일] ${specTodo(dir, gap)}`);
}

// The mock's end, and the question to the user before it, wait for a mock that shows the expected files and nothing else as
// output, MOCK_BACKS times at most. Then it is taken as it is, and what is left goes before a person (mockChecklist).
const MOCK_BACKS = 2;
const mockGap = (dir) => {
  const seen = hasFile(dir, "mock/index.html") ? framesOf(dir, toCompare(dir), decodeText) : null;
  return seen && gapWords(seen) ? seen : null;
};
const mockBacks = (events) => events.slice(freshFrom("mock", events)).filter((e) => e.mockBack).length;
const SHOW_IT = "보이지 않는 기대 출력은 CLI 보기의 그 명령 아래에 파일의 글 그대로 넣음(CLI 보기가 없으면 mock/<view>.html 을 하나 더 만듦)";
const mockTodo = (gap) => [`목업을 고침. ${gapWords(gap)}`, ...(gap.extra.length ? ["명령이 정말 내는 글이면 그 명령의 기대 파일(mock/expected/)에 넣고, 아니면 목업에서 지우고, 출력이 아닌 설명이면 <p> 로 옮김"] : []), ...(gap.hidden.length ? [SHOW_IT] : [])].join(". ");
function checkMock(dir, stage) {
  if (stage !== "mock") return;
  const [gap, nth] = [mockGap(dir), mockBacks(readEvents(dir).events) + 1];
  if (!gap || nth > MOCK_BACKS) return;
  appendLine(dir, { t: new Date().toISOString(), stage, status: "note", mockBack: nth });
  const meta = readRun(dir), again = meta.auto ? "" : ". 사용자가 이미 승인했으면 고친 목업을 보이고 다시 승인받음";
  throw new UsageError(`mock 의 목업과 기대 파일이 어긋나 아직 기록하지 않았습니다(이 까닭으로 돌려보내는 것은 많아야 ${MOCK_BACKS}번, 지금 ${nth}번째).\n[지금 할 일] ${mockTodo(gap)}. 그 뒤 같은 명령을 다시 돌림${again}`);
}
function mockChecklist(dir, events) {
  const gap = events.some((e) => e.stage === "mock" && e.status === "done") ? mockGap(dir) : null;
  return gap ? [{ item: "목업과 기대 파일이 어긋난 채 남음", ref: "mock/", why: `${oneLine(gapWords(gap), 600)}. 이 글은 실제 출력으로 바뀌지 않으므로 "실제" 그림에 있어도 실제 출력이 아니고, 시각 판정이 가리지 못함` }] : [];
}

// Work whose turn has not come is no matter for a person: "ralph-qa 계획 검토 미실행" stood in a last answer long after its APPROVE.
// So it is sent back while the chain goes on, WAIT_BACKS times a stage; a stop may say it, and so may a run that skips the work.
const WAIT_BACKS = 2;
const WORK_NAME = { planQa: "ralph-qa 의 계획 검토", qa: "ralph-qa 의 검토", critic: "critic 좌석", visual: "시각 검토", tests: "시험", mock: "목업", build: "구현" };
function checkWaiting(dir, event, meta) {
  if (!meta?.gated || halts(event) || event.status === "skipped") return;
  const { stage } = event, skips = skipsOf(dir, meta), works = notYet(event).filter((w) => !skips.includes(w));
  const { events } = readEvents(dir), nth = events.slice(freshFrom(stage, events)).filter((e) => e.stage === stage && e.waitBack).length + 1;
  if (!works.length || nth > WAIT_BACKS) return;
  appendLine(dir, { t: new Date().toISOString(), stage, status: "note", waitBack: nth });
  throw new UsageError(`${stage} 의 ${event.status} 를 기록하지 않았습니다. 아직 차례가 오지 않은 일을 checklist 나 verdict.note 에 하지 않은 일로 적었습니다(${works.map((w) => WORK_NAME[w]).join(", ")}). 그 일을 마친 뒤의 최종 보고에 하지 않은 일로 남을 수 있습니다.\n`
    + `[지금 할 일] 파일에서 그 항목과 문장만 빼고 같은 명령을 다시 돌림. 정말 하지 않을 일이면 남기고 why 에 하지 못하는 까닭을 적음(이 까닭으로 돌려보내는 것은 많아야 ${WAIT_BACKS}번, 지금 ${nth}번째)`);
}

// A plan mended after ITERATE goes back to both reviewers. One run showed it to the Critic alone, wrote so in its note, and the
// consent was taken. By the reviewers' own answers, PLAN_BACKS times; then it is taken, and a person is told (aloneChecklist).
const PLAN_BACKS = 2;
const planBacks = (events) => events.slice(freshFrom("plan", events)).filter((e) => e.planBack).length;
function seenAlone(dir, event, meta) {
  if (!meta?.gated || event.stage !== "plan" || event.verdict?.result !== "APPROVE" || !GATES.plan.approvals[0].includes(event.verdict.by)) return null;
  const { events } = readEvents(dir), hand = waysOf(dir, "plan", meta, events).seen();
  if (!hand || !["ralplan", "codex-plan"].some((name) => hand.called(name))) return null;
  const begun = sinceHalt("plan", events).find((e) => e.status === "started");
  return begun ? planLeftOf({ dir, meta, codex: meta.runtime === "codex", since: Date.parse(begun.t), hand: () => hand }) : null;
}
// What the event then says of it: the session's record is read once, it can be large.
function checkAlone(dir, event, meta) {
  const left = seenAlone(dir, event, meta), nth = planBacks(readEvents(dir).events) + 1;
  if (!left?.alone) return {};
  if (nth > PLAN_BACKS) return { alone: left.alone };
  appendLine(dir, { t: new Date().toISOString(), stage: "plan", status: "note", planBack: nth });
  throw new UsageError(`plan 의 합의를 기록하지 않았습니다. 고친 계획은 Architect 와 Critic 이 모두 다시 봐야 합니다(이 까닭으로 돌려보내는 것은 많아야 ${PLAN_BACKS}번, 지금 ${nth}번째).\n[지금 할 일] ${left.text}`);
}
function aloneChecklist(events) {
  const last = events.filter((e) => e.stage === "plan" && GATES.plan.approvals[0].includes(e.verdict?.by)).at(-1);
  return last?.alone ? [{ item: "고친 계획을 Architect 에게 다시 보이지 않고 합의로 적음", ref: "03-plan.md", why: `검토자의 기록에 ${oneLine(last.alone, 100)} 의 반대 뒤 Critic 의 승인만 있고 Architect 의 답이 없음` }] : [];
}

// A stage that ralph-qa judged and that stops: the last answer has its declaration only when the report came in. One run
// stopped without it, found no word of the five rounds in the finished text, and wrote an answer of its own. With --auto
// the first stop that says there is no report is sent back too: that word was the easy way past this.
function checkStopped(dir, event, meta) {
  if (!meta?.reports || event.status !== "stopped" || !REPORT_FILE[event.stage]) return;
  const { events } = readEvents(dir);
  const mine = [...events.slice(freshFrom(event.stage, events)), event].filter((e) => e.stage === event.stage);
  const judged = mine.some((e) => e.verdict?.by === "ralph-qa") || (event.stage === "plan" && existsSync(join(dir, ".plan-rounds.json")));
  const first = meta.gated && meta.auto === true && !sinceHalt(event.stage, events).some((e) => e.stopBack && !e.at); // `at`: sent back before the judge had begun
  if (!judged || (hasReport(mine) && !(first && event.declared?.none))) return;
  if (first) sendBack(dir, event.stage);
  const seat = first ? waysOf(dir, event.stage, meta, events).unseated() : null;
  if (seat) throw new UsageError(`${event.stage} 의 stopped 를 아직 기록하지 않았습니다. ralph-qa 의 좌석이 하나도 뜨지 않았습니다. 손으로 적은 판정은 ralph-qa 의 판정이 아닙니다.\n[지금 할 일] ${seat}\n그렇게 하고도 좌석을 띄울 수 없으면 같은 명령에 --no-report "<까닭>" 을 더해 다시 돌립니다. 그때는 받습니다`);
  throw new UsageError(`${event.stage} 단계를 멈추기 전에 ralph-qa 의 보고 원문을 넣습니다. ralph-qa 의 report 를 낸 뒤 같은 명령에 --report "<v>/report.md" 를 더해 다시 기록하십시오(좌석의 답을 verdicts 로 적지 않았으면 그것부터 함. \`<v>\` 가 지워져 없을 때만 --no-report "<까닭>")`);
}

// An --auto run that gives up a stage before it left what it must is sent back: one recorded the interview as `stopped`
// two minutes in because lfm's quotes had not passed, which ultra-interview itself goes on from; another built all of it
// and stopped before any reviewer had seen it, with the same reason in other words the second time. Judged by what the
// ledger knows (what is missing, a loop that came to its own end, earlier send-backs), never by the words of the reason.
// Each send-back is a line of the ledger (`stopBack`) with the step it was at: STEP_BACKS a step, then the stop is taken,
// and a step further on counts anew. The preflight stops for what only the user can settle.
const STEP_BACKS = 2;
// A stage that can still go on to its end, or whose next skill or reviewer was never called (goesOn), is not let go by asking three times. GO_BACKS, or the
// last turn chain-stop.mjs holds, only keeps a run that does nothing else from being asked for ever; the stop then taken is told to a person as such.
const GO_BACKS = 8;
// The same stop asked for again with nothing done since (workMark) is not counted, or three asks in a row were the way out: two that
// count and two that do not make four, below the five turns of the Stop hook and the eight above, so a cause the record cannot
// show (an approval, a secret) is still taken at the fifth.
const IDLE_BACKS = 2;
const backsOf = (since) => since.filter((e) => e.stopBack).length;
const halts = (e) => e.status === "stopped" || e.status === "failed";
const sinceHalt = (stage, events) => {
  const pass = events.slice(freshFrom(stage, events)).filter((e) => e.stage === stage);
  return pass.slice(pass.map(halts).lastIndexOf(true) + 1);
};
function openFacts(dir, event, meta) {
  if (!meta?.gated || meta.auto !== true || !NEEDS[event.stage] || !halts(event)) return {};
  const { events } = readEvents(dir), since = sinceHalt(event.stage, events);
  if (!["pending", "started"].includes(summarize(events).stages.find((s) => s.id === event.stage).status)) return {};
  if (!lackingIn(dir, event, events).length || loopEnded(dir, event.stage, [...since, event], meta)) return {};
  const { open, uncalled } = waysOf(dir, event.stage, meta, events);
  return open ? { couldGo: { backs: backsOf(since), held: heldNow(dir, events), uncalled } } : {};
}
// A stop of a stage that works by sub-agents and started none says so, by the record: "could not carry the review through" was
// read as tried and failed, and nothing had been tried. A skill never called is told as that already.
const BY_AGENTS = ["plan", "build", "qa", "visual"];
function spawnFacts(dir, event, meta, { couldGo } = {}) {
  if (!meta?.gated || !halts(event) || !BY_AGENTS.includes(event.stage) || SKILL_NAMES.includes(couldGo?.uncalled[0])) return {};
  const { events } = readEvents(dir), missing = missingOf(dir, event.stage, events, [event]);
  if (stageSummary(STAGES[STAGE_IDS.indexOf(event.stage)], events).status !== "started" || !missing.length || missing.includes("05-baseline.md")) return {};
  const hand = waysOf(dir, event.stage, meta, events).seen();
  return hand?.whole && !hand.started.length ? { spawned: { count: 0, error: oneLine(hand.launchError, 200) } } : {};
}
const spawnedText = ({ count, error }) => `스크립트가 센 사실: 이 단계에서 띄운 하위 에이전트 ${count}(${error ? `띄우려다 받은 오류: ${error}` : "띄우려 한 기록도 없음"})`;
// The names of `uncalled` in words: the skills, then what is no skill (a script, the reviewers, a file).
function uncalledText(names = []) {
  const [skills, others] = [names.filter((n) => SKILL_NAMES.includes(n)), names.filter((n) => !SKILL_NAMES.includes(n))];
  return [skills.length ? `부르지 않은 스킬: ${skills.join(", ")}` : "", others.length ? `하지 않은 것: ${others.join(", ")}` : ""].filter(Boolean).join(". ");
}
const sentBack = ({ backs, held }) => `장부가 ${backs}번${held ? `, Stop 훅이 ${held}번` : ""} 돌려보냈으나`;
const openChecklist = (events) => STAGES.map((s) => [s, events.filter((e) => e.stage === s.id && e.status !== "note").at(-1)]).filter(([, e]) => e?.couldGo)
  .map(([s, { couldGo, reason }]) => ({ item: `이어 갈 수 있는 단계를 멈춤: ${s.label}`, why: `${[uncalledText(couldGo.uncalled), `${sentBack(couldGo)} 이어 하지 않음`].filter(Boolean).join(". ")}. 세션 기록에 사용자가 멈추라고 한 말이나 스크립트의 오류가 없음. 적은 까닭: ${oneLine(reason, 300)}` }));
// The same of a stage still open after it was sent back: a turn may end there with no stop on record.
function standingChecklist(dir, events) {
  const meta = hasFile(dir, "run.json") ? readRun(dir) : {}, { overall, current, stages } = summarize(events), at = stages.find((s) => s.id === current);
  if (!meta.gated || meta.auto !== true || overall !== "running" || at?.status !== "started") return [];
  const told = { backs: backsOf(sinceHalt(current, events)), held: heldNow(dir, events) };
  if (!told.backs && !told.held) return [];
  const { open, uncalled } = waysOf(dir, current, meta, events);
  return open && uncalled.length ? [{ item: `끝나지 않은 단계에 부르지 않은 것이 있음: ${at.label}`, why: `${uncalledText(uncalled)}. ${sentBack(told)} 세션 기록에 부른 자리가 없음` }] : [];
}

const sendBack = (dir, stage, more = {}) => appendLine(dir, { t: new Date().toISOString(), stage, status: "note", stopBack: true, ...more });
const ENDS = ["INCONCLUSIVE", "REJECT", "FAIL", "STOPPED"];
// The stage's own judge has approved. A loop that ended so is no cause to stop, in its last round or with its report in.
const judgedWell = (stage, mine) => Boolean(LOOP[stage]) && approved(mine, [LOOP[stage]]);
const loopEnded = (dir, stage, mine, meta) => ENDS.includes(mine.filter((e) => e.verdict).at(-1)?.verdict.result)
  || (!judgedWell(stage, mine) && ((hasReport(mine) && !mine.filter((e) => e.declared).at(-1).declared.none) || roundsOf(dir, stage, mine, meta).left === 0));
// A stage that lacks nothing is recorded done, not stopped, unless its record holds a failure: a test, a picture not passed.
const DONE_LACK = "done 기록";
const foundWrong = (mine) => mine.some((e) => e.tests?.some((t) => t.status === "fail") || e.visual?.some((v) => ["revise", "fail"].includes(v.verdict)));
const lackingIn = (dir, event, events) => {
  const missing = missingOf(dir, event.stage, events, [event]);
  return missing.length || foundWrong([...sinceHalt(event.stage, events), event]) ? missing : [DONE_LACK];
};
// Whether all that is left are commands the chain can run by itself: its judge has approved, nothing but the `done` is missing, or
// ralph waits for its closing (chain-build.mjs, closeStep). One run was told four of them after the approval, did none, and stopped
// "because the clean-up has not been run yet"; the stop was taken, since the send-back of round 1 had used up the only one there was.
// Such a stop is taken when the user spoke, when the very command `now` gives was run and failed (the last two stages have nothing but
// that command, and are asked for it again as before), or when its send-backs are used up.
const CLOSING = /ai-slop-cleaner|ralph closeout --deslop|ralph verify --session/;
const BY_COMMANDS = ["trace", "share"];
const commandsOnly = (stage, mine, missing, text) => BY_COMMANDS.includes(stage) || judgedWell(stage, mine) || missing[0] === DONE_LACK || CLOSING.test(text);
const namesIn = (text) => (text.match(/[\w-]+\.mjs|ralph (?:closeout|verify)|ai-slop-cleaner/g) ?? []).filter((name) => !/^(?:ralph-signoff|chain-ledger|chain-final)\./.test(name));
// { rest: only such commands are left, cause: and the record holds one of those causes }
function restOf(dir, event, events, { text }, hand) {
  const mine = [...sinceHalt(event.stage, events), event], rest = commandsOnly(event.stage, mine, lackingIn(dir, event, events), text);
  return { rest, cause: rest && Boolean(hand) && (hand.said || (!BY_COMMANDS.includes(event.stage) && hand.failedAt(namesIn(text)))) };
}
const REST = "남은 것은 지금 이 턴에서 부를 수 있는 명령뿐입니다. 아직 하지 않았다는 것은 멈출 까닭이 아니라, 지금 할 일입니다";
// What the stage lacks and which send-back this is, or null when the stop is taken. A loop already begun had its own
// send-backs (checkRounds); once its judge has approved they are no longer counted. `at`: the step, by the text of what to do.
function givenUp(dir, event, events, meta, { mark: at, open, spent }, idle) {
  const { stage } = event;
  const since = sinceHalt(stage, events);
  const missing = lackingIn(dir, event, events);
  if (!missing.length || loopEnded(dir, stage, [...since, event], meta)) return null;
  if (open) return backsOf(since) < GO_BACKS && !spent ? { missing, nth: backsOf(since) + 1, open } : null;
  const begun = !judgedWell(stage, [...since, event]) && (roundsOf(dir, stage, [...since, event], meta).left !== null || (stage === "plan" && planFolders(dir).length > 0));
  const backs = since.filter((e) => e.stopBack && !e.idle && (begun || e.at === at)).length;
  const most = begun ? 1 : STEP_BACKS;
  if (idle) return { missing, nth: idle, idle };
  return backs < most ? { missing, nth: backs + 1, most } : null;
}

// What stands on record of the work at this stop: { work: its mark, idle: which send-back this is with nothing done since the last }.
// No mark when the record gives a cause to stop (freeHand, a skill of the chain the runtime does not list, the last thing done came back
// as an error), nor for the research and the interview, which GO_ON sends on unless there is one.
function workAt(dir, stage, meta, events, hand) {
  if (GO_ON[stage] || !freeHand(hand) || hand.tripped || SKILL_NAMES.some((name) => unlisted(hand, name))) return {};
  const since = sinceHalt(stage, events), work = workMark(dir, meta, hand), idle = since.filter((e) => e.idle).length;
  return since.filter((e) => e.stopBack).at(-1)?.work === work && idle < IDLE_BACKS && backsOf(since) < GO_BACKS ? { work, idle: idle + 1 } : { work };
}
const IDLE_NOTE = (nth) => `앞에서 돌려보낸 뒤 한 일이 없어(하위 에이전트도 산출물도 늘지 않음) 정한 횟수에 넣지 않고 다시 돌려보냄(이렇게는 ${IDLE_BACKS}번까지, 지금 ${nth}번째)`;

// Two seats that say the opposite of each other, or of the round before, leave the chain a choice to make, not a stop: one
// --auto run gave up in round 2 of 5 for that, with the answer both seats would take already in its last words.
export const DECIDE = "정하는 규칙: 명세의 수용 기준이 먼저임. 명세에 없으면 요청을 어기지 않는 가장 좁은 안(지적이 든 입력까지만 바꾸고 나머지는 지금 동작대로)으로 정함. "
  + `가장 좁은 안은 요청이 말하지 않은 동작을 바꾸지 않는다는 뜻이지 요청한 것을 덜 받는다는 뜻이 아님. ${ANYWHERE}. `
  + `정한 것은 02-spec.md 의 "${DECIDED}" 절에 까닭과 함께 한 줄로 적고 새 번호의 수용 기준으로 더함(사람이 볼 것에는 장부가 넣음)`;
// What the critic seats judge by. Told only to look for input that is stored without a word, they found one more shape every
// round, each fix broke a criterion, and the run ended after eight rounds of five: a principle of the plan stood against a
// criterion of the spec. So the order is said, and each point carries the mark critic-seats.mjs (pointsOf) reads.
export const JUDGE_BY = "판정의 기준은 사용자 요청, 02-spec.md 의 수용 기준('" + DECIDED + "' 절 포함), 계획의 원칙 차례임. 뒤의 것으로 앞의 것을 막지 않고, 앞의 것이 정한 모양은 정한 대로 되면 결함이 아님. "
  + "사용자가 요청의 글대로 칠 만한 것 두세 가지를 임시 데이터 폴더나 임시 HOME 에서 실제로 돌려 봄. 이 변경의 옵션이나 인자를 쓰려던 것으로 보이지 않는 입력이 전과 같게 되는 것은 결함이 아님. "
  + "지적은 하나에 번호 줄 하나로 쓰고, 번호 바로 뒤에 표지 하나를 붙임. [AC-<번호>]: 그 수용 기준을 어김(그 기준을 단언하는 시험이 없는 것 포함). [요청]: 요청의 문장을 어김(요청에 적힌 꼴로 친 입력이 말없이 다른 뜻으로 저장되거나 버려지는 것, 요청한 옵션을 뜻이 하나인데도 자리 때문에 거절하는 것 포함). "
  + "[동작]: 요청에도 수용 기준에도 없는데 전에 되던 동작이 깨지거나, 자료 유실이나 보안 문제나 크래시가 남. [밖]: 그 밖의 모두(계획의 원칙만 어긴 것, 요청과 수용 기준이 정하지 않은 모양, 더 촘촘한 규칙, 고치면 수용 기준을 어기게 되는 것). "
  + "[밖] 이 아닌 지적이 하나라도 있으면 VERDICT: ITERATE, 없으면 VERDICT: APPROVE. 요청이나 수용 기준을 어긴 것을 [밖] 으로 낮추지 않음.";
const LOOP = { plan: "ralph-qa", build: "critic", qa: "ralph-qa" };
const ROUND_BACKS = 2;

// The rounds chain-plan.mjs made a short.md for, by its <d>: the only trace of a round whose verdicts nobody wrote down.
function planFolders(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, ".plan-rounds.json"), "utf8")).map((r) => dirname(r.out));
  } catch {
    return [];
  }
}

// The loop of a stage's own judge, by what is on record: { by, used, max, left }. `left` is null when none was begun.
function roundsOf(dir, stage, mine, meta) {
  const by = LOOP[stage];
  const said = new Set(mine.filter((e) => by && e.verdict?.by === by).map((e) => e.round ?? 1)).size;
  const begun = stage === "plan" && approved(mine, GATES.plan.approvals[0]) ? planFolders(dir).length : 0;
  const told = by === "ralph-qa" ? countOf(mine) : null;
  const [used, max] = [Math.max(said, begun, told?.used ?? 0), told?.max ?? meta.flags?.max ?? 5];
  return { by, used, max, left: used ? Math.max(0, max - used) : null };
}

// An --auto run does not stop a loop that still has rounds: sent back ROUND_BACKS times a round, then taken, since only
// the chain can know of a user who said stop or a tool that is gone.
function checkRounds(dir, event, meta) {
  const { stage } = event;
  if (!meta?.gated || meta.auto !== true || !halts(event) || !LOOP[stage]) return;
  const { events } = readEvents(dir);
  const mine = [...sinceHalt(stage, events), event];
  const { by, used, max, left } = roundsOf(dir, stage, mine, meta);
  const last = mine.filter((e) => e.verdict?.by === by).at(-1)?.verdict.result;
  if (!left || !["ITERATE", "REJECT", undefined].includes(last)) return;
  const backs = mine.filter((e) => e.stopBack && !e.idle && e.rounds === used).length, hand = waysOf(dir, stage, meta, events).seen(), at = workAt(dir, stage, meta, events, hand);
  if (hand?.noAgents || (backs >= ROUND_BACKS && !at.idle)) return;
  sendBack(dir, stage, { rounds: used, ...at });
  throw new UsageError(`${stage} 의 ${event.status} 를 기록하지 않았습니다. --auto 실행이고 ${by} 검토가 ${used}/${max}회차라 아직 끝나지 않았습니다. `
    + "검토자끼리 의견이 다르거나 앞 회차와 반대인 것, 사용자가 정해야 할 것처럼 보이는 것은 멈출 까닭이 아닙니다.\n"
    + `${DECIDE}\n[지금 할 일] ${stage === "plan" ? waysOf(dir, stage, meta, events).unseated() ?? planRoundNow(dir, used, max) : `마지막 회차의 판정을 note 로 적지 않았으면 그것부터 적음. ${stageNow(dir, stage, meta, events)}`}\n`
    + "사용자가 멈추라고 했거나, 승인이나 권한이나 도구가 정말 없거나, 되돌릴 수 없는 동작을 정해야 할 때만 같은 명령을 다시 돌립니다"
    + `(${at.idle ? IDLE_NOTE(at.idle) : `이 회차에서는 ${ROUND_BACKS}번까지 돌려보내고 그다음에 받음. 지금 ${backs + 1}번째`})`);
}

// The critic seats have no script that counts their rounds, so the ledger does: no round after the last one.
function checkSpentRounds(dir, event, meta) {
  if (!meta?.gated || event.stage !== "build" || !isCritic(event)) return;
  const mine = sinceHalt("build", readEvents(dir).events);
  if (!spentRounds(dir, mine, meta) || mine.some((e) => isCritic(e) && (e.round ?? 1) === (event.round ?? 1))) return;
  throw new UsageError(`critic 의 ${event.round ?? 1}회차를 기록하지 않았습니다.\n[지금 할 일] ${spentText(dir, mine, meta)}`);
}
const spentRounds = (dir, mine, meta) => roundsOf(dir, "build", mine, meta).left === 0 && !approved(mine, GATES.build.approvals[1]);
// The last round is over and every point still held against the build is marked as outside the request and the criteria: the
// build ends, and those points go before a person (outsideChecklist). A run stopped there with nothing of the task undone.
function beyondOnly(dir, events, ending = []) {
  const [mine, meta] = [[...sinceHalt("build", events), ...ending], readRun(dir)];
  return meta.gated === true && spentRounds(dir, mine, meta) && mine.filter(isCritic).at(-1)?.onlyOutside === true;
}
const spentText = (dir, mine, meta) => (beyondOnly(dir, readEvents(dir).events) ? `critic 검토의 마지막 회차가 끝났고, 남은 반대는 모두 [밖](요청과 수용 기준 밖) 표지뿐임. 더 띄우지 않고 코드도 더 고치지 않음. 그 지적은 장부가 사람이 볼 것에 넣음. 파일에 critic 판정은 다시 넣지 않고 ${doneCommand({ dir, id: "build" })}` : stopSpent(dir, mine, meta));
const stopSpent = (dir, mine, meta) => `critic 검토가 최대 ${roundsOf(dir, "build", mine, meta).max}회차를 다 씀. 더 띄우지 않고 코드도 더 고치지 않음. ${stopCommand(dir, "build")} 로 기록하고(까닭에 풀리지 않은 지적) `
  + `${finalCommand(dir)} 를 돌려 출력의 [보낼 글] 을 그대로 마지막 답으로 보냄`;

const planRoundNow = (dir, used, max) => {
  const folders = planFolders(dir).map((d, i) => `${i + 1}회차 ${d}`).join(", ");
  return `ralph-qa 를 처음부터 다시 부르지 않고 이어 함. 좌석의 답을 아직 적지 않은 회차가 있으면 1회차부터 차례로 \`node "${scriptOf("ralph-qa", "seat-run.mjs")}" verdicts --max ${max} --iter <회차> --from "<d>"\` 로 적음(둘째부터 --dir "<v>" 를 더함${folders ? `. <d>: ${folders}` : ""}). `
    + `위의 규칙으로 계획과 명세를 고쳐 03-plan.md 로 다시 복사하고, \`verdicts\` 출력의 \`next\` 대로 ${used + 1}회차를 돎. short.md 는 ${roundCommand(dir)} 로 만듦`;
};
const NO_REASON = (stage) => (["research", "interview"].includes(stage) ? "조사 하나가 실패한 것은 멈출 까닭이 아니라, 못 한 조사로 적고 이어 할 일입니다"
  : "이 턴에서 끝내지 못했다는 것은 멈출 까닭이 아니라, 이 턴에서 이어 할 일입니다");
const NO_BASELINE = "ralph 의 기준선을 구현 뒤에 잡게 된다는 것은 멈출 까닭도 사용자가 정할 일도 아니라, 아래의 차례로 이 턴에서 이어 할 일입니다";
const CAUSE = "--auto 는 비용이나 진행 방식을 묻지 않고 끝까지 하라는 사용자의 선택입니다. 합의 없음이나 한도 소진은 부른 뒤에만 까닭이 됩니다. 부른 스킬이나 명령이 오류를 냈으면 그 오류를 까닭으로 적어 같은 명령을 다시 돌립니다";
const CAN_GO = "이 단계는 끝까지 갈 수 있어 멈춤을 받지 않고 돌려보냅니다";
const GO_ON = {
  research: [CAN_GO, '웹이 정말 막혔으면 받은 오류를 그대로 적어 --status skipped --reason "웹 조사 불가: <오류>" 로 기록하고 다음 단계로 갑니다'],
  interview: [CAN_GO, '웹이나 도구가 정말 막혔으면 받은 오류를 그대로 항목 파일의 noWeb 에 "웹 조사 불가: <오류>" 로 적고 final 을 돌립니다. 그러면 못 한 조사를 적은 글이 나옵니다'],
};
const UNOPENED = "사용자가 --skip=research 를 주었으므로, 웹을 열지 않았어도 그대로 final 을 돌립니다. 웹 조사를 하지 않은 사실을 적은 글이 나오고, 그 까닭만으로는 미달이 아닙니다";
function goOnText(stage, nth, uncalled, skipped) {
  const [why, how] = (stage === "interview" && skipped ? [CAN_GO, UNOPENED] : GO_ON[stage]) ?? ["이 단계에 필요한 것을 한 번도 부르지 않아 멈춤을 받지 않고 돌려보냅니다", CAUSE];
  return `${why}(지금 ${nth}번째). ${uncalled.length ? `${uncalledText(uncalled)}. ` : ""}사용자가 정하지 않은 것은 보수적인 쪽으로 정합니다. ${how}`;
}
// The stop of a stage that has ended, because the one after it was not begun: what comes next is that one, not the ended one again.
function checkEnded(dir, event, meta) {
  const { events } = readEvents(dir), { current, stages } = summarize(events), { stage, status } = event;
  const nth = sinceHalt(stage, events).filter((e) => e.stopBack).length + 1;
  if (!endedAt(stages, stage) || !current || nth > STEP_BACKS || !meta?.gated || meta.auto !== true) return;
  const now = nowLine(dir);
  if (waysOf(dir, current, meta, events).seen()?.said) return;
  sendBack(dir, stage);
  throw new UsageError(`${stage} 의 ${status} 를 아직 기록하지 않았습니다. --auto 실행이고 ${stage} 는 이미 끝난 단계입니다. 다음 단계를 아직 시작하지 않았다는 것은 멈출 까닭이 아니라, 지금 할 일입니다.\n[지금 할 일] ${now}\n`
    + `이렇게 돌려보내는 것은 ${STEP_BACKS}번까지입니다(지금 ${nth}번째). 사용자가 멈추라고 했거나, 권한이나 도구가 정말 없으면 같은 명령을 다시 돌립니다`);
}
const endedAt = (stages, id) => FINISHED.has(stages.find((s) => s.id === id).status);
function checkGivenUp(dir, event, meta) {
  const { stage, status } = event;
  if (!meta?.gated || meta.auto !== true || stage === "preflight" || !halts(event)) return;
  const { events } = readEvents(dir);
  if (endedAt(summarize(events).stages, stage)) return;
  const begun = stageSummary(STAGES[STAGE_IDS.indexOf(stage)], events).status === "started";
  const step = begun ? stageStep(dir, stage, meta, events, { refused: true }) : beginStep(dir, stage, meta, events, { refused: true });
  const hand = step.seen(), at = step.open ? {} : workAt(dir, stage, meta, events, hand);
  const { rest, cause } = restOf(dir, event, events, step, hand);
  if (cause) return;
  const back = hand?.noAgents && BY_AGENTS.includes(stage) && !rest ? null : givenUp(dir, event, events, meta, step, at.idle);
  if (!back) return;
  if (begun && !back.open && onlyLfm(back.missing)) countBack(dir, events);
  sendBack(dir, stage, { at: step.mark, ...at });
  throw new UsageError(`${stage} 의 ${status} 를 아직 기록하지 않았습니다. --auto 실행이고 이 단계가 남겨야 할 것이 아직 없습니다(${back.missing.join(", ")}). ${step.drafted && /기준선|baseline/i.test(event.reason ?? "") ? NO_BASELINE : rest ? REST : NO_REASON(stage)}.\n`
    + `[지금 할 일] ${step.text}\n${back.open ? goOnText(stage, back.nth, step.uncalled, skipRun(dir, meta)) : `${back.idle ? `${IDLE_NOTE(back.idle)}.` : `이 자리에서 돌려보내는 것은 ${back.most}번까지입니다(지금 ${back.nth}번째).`} 위의 일을 하고도 이어 갈 수 없거나, 사용자가 멈추라고 했거나, 권한이나 도구가 정말 없거나, 그 스킬이 정한 횟수나 비용의 한도를 다 썼거나, 보수적 가정으로 정할 수 없는 결정(승인, 비밀값, 되돌릴 수 없는 동작)이 남았으면 같은 명령을 다시 돌립니다. 그 횟수가 지나면 받습니다`}`);
}

// How a stage goes on when something in it failed, ahead of its own `now`, where the session's record cannot say whether
// the skill it calls has been called (chain-resume.mjs).
const scriptOf = (name, file) => {
  const skill = dirname(dirname(fileURLToPath(import.meta.url)));
  return slashed(join(dirname(skill), basename(skill).replace(/ultra-chain$/, name), "references", file));
};
const goOnWith = () => "이미 부른 안쪽 스킬이 있으면 다시 부르지 않고 그것부터 마침. 없으면 ";
// interview.mjs reads there that the user's --skip=research stands, and then goes on to its end though no web page was opened.
const skipRun = (dir, meta) => (meta.skip?.includes("research") ? slashed(resolve(dir)) : null);
const chainFlag = (dir, meta) => (skipRun(dir, meta) ? ` --chain "${skipRun(dir, meta)}"` : "");
const IN_HAND = {
  build: (_dir, meta) => (sessionOf(meta) ? "" : goOnWith()),
  research: (dir) => `deep-research 가 "웹 조사 불가" 로 끝났으면 저장소 사실만 01-research.md 에 쓰고 ${ledgerCommand(dir, "research", "skipped")} --reason "웹 조사 불가: <오류>"\`. 아니면 `,
  interview: (dir, meta) => "ultra-interview 를 이미 불렀으면 다시 부르지 않고 이어 함. lfm 이 결과를 내지 못했으면 항목 파일(`new` 가 낸 경로)의 masters 에 "
    + '{"failed": "<까닭>", "opened": [{"url": "<lfm 이 연 주소>", "result": "<받은 것>"}]} 를 적고, '
    + `항목을 마저 써서 \`node "${scriptOf("ultra-interview", "interview.mjs")}" final "<항목 파일>" --auto --nested${chainFlag(dir, meta)}\` 를 돌림. 나온 글로 02-spec.md 를 씀. 아직 부르지 않았으면 `,
};

// What the chain does next, handed back with every record: the stage to go on with and what it still lacks.
// A halted run goes on only when the user says so, and a stage not begun yet needs its `started` first.
export function nextStep(dir) {
  const { events } = readEvents(dir);
  const { current, overall, stages } = summarize(events);
  if (!current) return `모든 단계가 끝남. ${finalCommand(dir)} 를 돌려 출력의 [보낼 글] 을 그대로 마지막 답으로 보냄`;
  const line = openLine(dir, current, events);
  if (overall !== "running") return `멈춘 실행: ${finalCommand(dir)} 를 돌려 출력의 [보낼 글] 을 그대로 마지막 답으로 보냄. 사용자가 이어 하라고 했을 때만 ${line}`;
  return stages.find((s) => s.id === current).status === "started" ? line : `${line}. 먼저 ${current} 의 started 를 기록`;
}

// The way back into the chain, to put as it is at the end of an inner skill's args: after ralplan's long text one run
// forgot the chain, called ralph with no build stage open, and asked the user in spite of --auto.
const INNER_SKILLS = ["research", "interview", "plan", "build", "qa"];
export { slashed };
// The command that makes the page again and hands back the last answer: a run that wrote its own left out the headline,
// the stage table and the verdict lines.
export const finalCommand = (dir) => `\`node "${slashed(fileURLToPath(new URL("./chain-final.mjs", import.meta.url)))}" "${slashed(resolve(dir))}"\``;
export function handoffLine(dir, meta, id) {
  if (!INNER_SKILLS.includes(id)) return null;
  const ledger = `node "${slashed(fileURLToPath(import.meta.url))}"`;
  const run = `"${slashed(resolve(dir))}"`;
  const early = STAGE_IDS.indexOf(id) < STAGE_IDS.indexOf("build");
  return [`이 스킬이 끝나면 그 글로 턴을 끝내지 말고, 같은 턴에서 \`${ledger} show ${run}\` 를 돌려 출력의 now 를 이어서 한다.`,
    ...(meta.auto === true ? ["이 실행은 --auto 다. 비용이나 작은 작업이라는 까닭으로 멈추거나 선택지를 내지 않고, 검토자의 답을 받은 턴에서도 다음 단계를 이어 한다."] : []),
    ...(id === "interview" && meta.specForm ? [`${SPEC_FORM}.`] : []),
    ...(["plan", "build"].includes(id) && sessionLine(meta) ? [sessionLine(meta)] : []),
    ...(id === "plan" && reportDue(dir, meta, id) ? [`회차마다 \`<d>/short.md\` 는 손으로 쓰지 않는다(ralph-qa 의 init 이 쓰라고 해도 같다). 고친 계획을 03-plan.md 로 복사한 뒤 ${roundCommand(dir)} 로 만들고, 출력이 먼저 하라는 것을 한다. \`<d>/spec.md\` 의 계획 review 줄도 이 명령이 쓰고, 이어서 돌릴 prepare 명령을 출력에 낸다.`] : []),
    ...(reportDue(dir, meta, id) ? [`ralph-qa 의 report 를 낸 뒤 \`<v>\` 를 지우기 전에 ${reportCommand(dir, id)} 를 돌린다. 보고 파일은 이 명령이 만들므로 손으로 쓰지 않는다.`] : []),
    ...(meta.auto === true && reportDue(dir, meta, id) ? [`검토자끼리 의견이 다르거나 앞 회차와 반대여도 묻거나 멈추지 않고, 한도가 남았으면 정해서 다음 회차를 돈다. ${DECIDE}.`] : []),
    ...(early ? ["build 의 started 를 기록하기 전에는 ralph 를 부르지 않고 제품 코드를 고치지 않는다."] : []),
    ...(id === "build" && meta.runtime !== "codex" ? [`변경이 작아도 코드를 고치기 전에 계획의 이야기와 수용 기준으로 이 세션의 prd.json 을 쓴다(ultra-chain 5단계 2. OMC 가 만든 처음 틀은 PRD 가 아니다). 검토자가 승인하면 \`node "${slashed(fileURLToPath(new URL("./ralph-signoff.mjs", import.meta.url)))}" "${slashed(meta.repo ?? ".")}"\` 를 돌리고 그 출력대로 closeout, verify, cancel 을 한다. cancel 의 정리 글은 답으로 내지 않는다.`] : []),
    ...(meta.auto === true ? [`사용자에게 묻지 않는다. 조사 하나가 실패하면 못 한 조사로 적고 이어 간다. 보수적 가정으로 정할 수 없는 결정(승인, 비밀값, 되돌릴 수 없는 동작)이 필요하면 \`${ledger} event ${run} --stage ${id} --status stopped --reason "<까닭>"\` 으로 기록하고, ${finalCommand(dir)} 를 돌려 출력의 [보낼 글] 을 그대로 마지막 답으로 보낸다.`] : []),
    ...(meta.auto !== true && meta.runtime !== "codex" ? [`사용자에게 묻고 그 답을 기다리며 턴을 끝낼 때는 먼저 ${waitCommand(dir)} 를 돌린다.`] : []),
    ...(id === "build" ? ["그 승인을 ralph-reviewer 판정으로 기록하면 출력의 now 가 critic 좌석마다 붙일 이름을 낸다. 좌석은 그 뒤에 띄운다."] : []),
  ].join(" ");
}

// ralph-qa is the stage's next call: in the plan stage only after the plan is agreed on, so ralplan's args stay as they were.
function reportDue(dir, meta, id) {
  if (!meta.reports || !REPORT_FILE[id]) return false;
  const { events } = readEvents(dir);
  return id !== "plan" || approved(events.slice(freshFrom(id, events)).filter((e) => e.stage === id), GATES.plan.approvals[0]);
}
const roundCommand = (dir) => `\`node "${slashed(fileURLToPath(new URL("./chain-plan.mjs", import.meta.url)))}" "${slashed(resolve(dir))}" --out "<d>/short.md"\``;
// ralph-qa's prepare for a plan review, whole: chain-plan.mjs gives it once it has written <d>/short.md and <d>/spec.md.
// Where the user's own changes were there at the start, the base is the snapshot of them: else the seats would judge those.
export const planPrepare = (dir, meta, d) => {
  const id = /^ralph-qa\.([A-Za-z0-9]+)$/.exec(basename(d))?.[1] ?? "<id>", run = slashed(resolve(dir)), dirty = Object.keys(meta.tree?.files ?? {}).length > 0;
  return `\`node "${scriptOf("ralph-qa", "seat-run.mjs")}" prepare --dir "${slashed(d)}" --repo "${slashed(meta.repo ?? "<저장소>")}" --base ${dirty ? '"<base>"' : "auto"} --id ${id} --no-gates "계획 검토" --adversarial --author-file "${run}/02-spec.md" --lens plan --agents ${meta.agents ?? AGENTS_DEFAULT}\`${dirty ? "(<base> 는 0단계에서 기록한 snapshot 의 sha. 처음부터 있던 변경이 검토에 실리지 않게 함)" : ""}`;
};
const reportCommand = (dir, id, round) => `${ledgerCommand(dir, id, "note")}${id === "qa" ? ` --round ${round ?? "<k>"}` : ""} --report "<v>/report.md"\``;

// ── the one thing to do now ──────────────────────────────────────────────────

// Three sessions of six read the rules, saw that the task was small and went on to edit the code: a list of stages is
// easy to pass over. So every output begins with `now`: one action, with its command or skill call filled in. It was the last key until a run
// cut the output with head and never saw it; others cut it with tail, so it ends with the same thing in short (nowAgain).
const ledgerCommand = (dir, id, status) => `\`node "${slashed(fileURLToPath(import.meta.url))}" event "${slashed(resolve(dir))}" --stage ${id} --status ${status}`;
export const stopCommand = (dir, id) => `${ledgerCommand(dir, id, "stopped")} --reason "<까닭>"\``;
export const waitCommand = (dir) => `\`node "${slashed(fileURLToPath(import.meta.url))}" wait "${slashed(resolve(dir))}" --ask "<물은 것>"\``;
const doneCommand = ({ dir, id }) => `${ledgerCommand(dir, id, "done")} --file "${slashed(resolve(dir))}/.event.json"\`(그 파일은 먼저 이 기록의 내용으로 새로 씀)`;

// How the runtime calls a skill. Codex reads the SKILL.md of `$name`: `banker-<name>` from npm, `banker:<name>` as a plugin.
const CODEX_PREFIX = basename(dirname(dirname(fileURLToPath(import.meta.url)))).startsWith("banker-") ? "$banker-" : "$banker:";
const bankerCall = ({ codex }, name) => (codex ? `\`${CODEX_PREFIX}${name}\` 의 SKILL.md 를 읽고 따름.` : `\`Skill("banker:${name}")\` 을 부름.`);
const withArgs = (c, call, args) => `${call} 인자: ${args} 맨 끝에 \`handoff\` 를 글자 그대로 붙임`;

// A judge that has already spoken in this pass wants its points settled, not a first call.
const reportNow = (c) => `ralph-qa 의 \`<v>\` 를 지우기 전에 ${reportCommand(c.dir, c.id, c.mine.filter((e) => e.verdict?.by === "ralph-qa").at(-1)?.round)} 로 보고 원문을 넣음. 보고 파일은 이 명령이 만드니 손으로 쓰지 않음. \`<v>\` 를 이미 지웠으면 --report 대신 --no-report "<까닭>"`;
const lackOf = (c, names) => {
  if (approved(c.mine, names)) return null;
  const last = c.mine.filter((e) => names.includes(e.verdict?.by)).at(-1)?.verdict.result;
  return { again: last ? ` 앞 판정이 ${last} 이니 지적을 고친 뒤 다시 판정받음. 한도를 다 썼으면 SKILL.md 의 그 절대로 멈춤.` : "" };
};

function preflightNow(c) {
  const dirty = Object.keys(c.meta.tree?.files ?? {});
  const some = `커밋하지 않은 변경 ${dirty.length}개(${dirty.slice(0, 5).join(", ")}${dirty.length > 5 ? " 등" : ""})`;
  if (dirty.length && c.meta.auto) return `${some}가 있고 --auto 라 묻지 않고 멈춤. ${ledgerCommand(c.dir, c.id, "stopped")} --reason "커밋하지 않은 변경 ${dirty.length}개"\` 를 돌리고, ${finalCommand(c.dir)} 를 돌려 출력의 [보낼 글] 을 그대로 마지막 답으로 보냄`;
  const ask = dirty.length ? `${some}를 두고 진행할지 사용자에게 물음. 진행하면 ` : "";
  if (c.lacks("task.md")) return `${ask}파일 도구로 \`${slashed(resolve(c.dir))}/task.md\` 를 씀. 첫 줄은 받은 인자 줄 그대로, 다음 줄부터 작업 설명`;
  const limit = c.codex ? "" : `(ralph 비용 한도는 ${c.meta.auto ? "0단계 8의 명령에 --auto 를 붙여 묻지 않고 정함" : "0단계 8의 명령으로 한 번 정함"})`;
  return `0단계의 남은 점검을 마치고${limit}, 결과를 .event.json 의 summary 에 적어 ${doneCommand(c)}${flagsNote(c.meta, "preflight")}`;
}

// lfm's own script prints this line last, whether its check passed or not. Only single quotes: it stands inside double quotes in a
// shell. A table that failed the check may still lie at --out, and the ledger would take its M-n rows, so it is replaced first.
const afterLfm = ({ dir }) => `ultra-chain 1단계로 돌아가, 넘길 글이 조사 못 함이면 01-masters.md 를 그 글로 바꿔 쓴 뒤, 실행해 출력의 now 를 이어서 함: node '${slashed(fileURLToPath(import.meta.url))}' show '${slashed(resolve(dir))}'`;

function lfmNow(c) {
  const call = withArgs(c, bankerCall(c, "lfm"), `--no-questions --out ${slashed(resolve(c.dir))}/01-masters.md --next "${afterLfm(c)}" 분야: 요청의 분야.`);
  if (!onlyLfm(c.missing)) return call;
  return `${call}. 이 까닭으로 돌려보내는 것은 많아야 ${LFM_BACKS}번이고 이번이 ${lfmBacks(c.events) + 1}번째임. 그 뒤에도 모자라면 장부가 그 사실을 마지막 답의 "사람이 볼 것" 에 적고 단계를 끝냄. `
    + `lfm 이 끝나면 실행: \`node "${slashed(fileURLToPath(import.meta.url))}" show "${slashed(resolve(c.dir))}"\``;
}

// ── a skill the stage has called already: how it goes on (chain-resume.mjs), one way for each time the chain stood still ──

const inRun = (c, name) => `${slashed(resolve(c.dir))}/${name}`;
const lfmScript = () => scriptOf("lfm", "x").replace(/references\/x$/, "scripts/lfm-report.mjs");
const deepScript = () => scriptOf("deep-research", "x").replace(/references\/x$/, "scripts/research-report.mjs");
// The first call of a skill of the research, then for an --auto run that stands still there: the same work by the skill's own
// file, and the file of the stage that says it was not done.
const NOT_READ = "공개 자료 조사 못 함: ";
function firstCall(c, first, script, args, last) {
  if (c.meta.auto !== true || !c.hand()) return first;
  const doc = join(dirname(dirname(script)), "SKILL.md");
  return [first, `아직 한 번도 부르지 않았음. 작은 기능이라는 것, 사용자가 정하지 않았다는 것은 까닭이 아님. 스킬로 열리지 않으면 \`${slashed(doc)}\` 를 읽고 그 절차를 함. 첫 명령: \`node "${script}" new${args}\``,
    `이 조사를 두고 이어 감. ${last}. 하지 않은 조사를 한 것으로 적지 않음. 그다음 ${showCommand(c.dir)}`];
}
const unread = (c) => `\`${inRun(c, "01-research.md")}\` 의 첫 줄에 "${NOT_READ}deep-research 를 부르지 않음" 을 쓰고, 그 아래에 "## 저장소 사실" 절만 씀`;
const unlearned = (c) => `\`${inRun(c, "01-masters.md")}\` 에 "전문가 작업 방식 조사 못 함: lfm 을 부르지 않음" 한 줄만 씀. 이 사실은 장부가 "사람이 볼 것" 에 적음`;
function readChecklist(dir) {
  const said = hasFile(dir, "01-research.md") ? readFileSync(join(dir, "01-research.md"), "utf8").split(/\r?\n/).find((l) => l.includes(NOT_READ)) : null;
  return said ? [{ item: "공개 자료 조사를 하지 않음", ref: "01-research.md", why: oneLine(said, 200) }] : [];
}
const deepWays = (c) => {
  const [file, shut] = [inRun(c, "01-research.md"), `웹을 하나도 열지 못했으면 저장소 사실만 쓰고 ${ledgerCommand(c.dir, c.id, "skipped")} --reason "웹 조사 불가: <오류>"\``];
  return [`deep-research 는 이미 불렀으니 다시 부르지 않고 이어 함. 확인한 사실과 출처를 \`${file}\` 에 씀. ${shut}`,
    `조사를 더 넓히지 않음. 지금까지 연 쪽에서 확인한 것만 \`${file}\` 에 쓰고, 답을 찾지 못한 물음은 "확인하지 못함" 으로 적음. ${shut}`];
};
function lfmLeft(c) {
  const [hand, file] = [c.hand(), inRun(c, "01-masters.md")];
  const open = researchWays(hand, { lfm: lfmScript(), file, done: showCommand(c.dir) });
  return open ?? (hand?.called("lfm") && c.lacks("01-masters.md") ? `lfm 은 이미 불렀으니 다시 부르지 않음. 그 "[넘길 글]" 을 \`${file}\` 에 그대로 쓰고(조사 못 함도 그대로) ${showCommand(c.dir)} 로 다음 하나를 받음` : null);
}
const interviewLeft = (c) => interviewWays(c.hand(), { interview: scriptOf("ultra-interview", "interview.mjs"), lfm: lfmScript(), auto: c.meta.auto === true, skipped: skipRun(c.dir, c.meta),
  spec: `\`${inRun(c, "02-spec.md")}\` 를 씀`, masters: hasFile(c.dir, "01-masters.md"),
  callLfm: (end) => `${bankerCall(c, "lfm")} 인자: 요청의 분야 --no-questions --next "ultra-interview 로 돌아가 M-n 이나 failed 를 masters 에 적고, 남은 항목의 1차 출처를 연 뒤 실행함: ${end}"` });

// The plan of a ralplan already called: the one call that comes next (chain-resume.mjs), or the record of what was agreed on.
const rqFile = (name) => scriptOf("ralph-qa", name);
const planLeftOf = (c) => planLeft(c, { env: ownEnv(c.meta.runtime), ref: rqFile, show: showCommand(c.dir), skillDoc: slashed(join(dirname(dirname(fileURLToPath(import.meta.url))), "SKILL.md")), clip: (line) => oneLine(line, 120) });
function planWays(c) {
  const { agreed, text, judged } = planLeftOf(c);
  const left = agreed ? `Critic 이 승인했음(${agreed.label}). 같은 회차의 Architect 도 막지 않았으면 합의를 ${inRun(c, ".event.json")} 에 {"verdict": {"by": "${c.hand().called("codex-plan") ? "banker-plan" : "ralplan"}", "result": "APPROVE", "note": "<회차와 두 검토자의 판정 줄>"}} 로 쓰고 ${ledgerCommand(c.dir, c.id, "note")} --file "${inRun(c, ".event.json")}"\` 로 기록함` : text;
  const first = `계획 합의(ralplan 이나 codex-plan.md)는 이미 시작했으니 다시 부르지 않음. ${left}`;
  return agreed || judged ? [first, `${first}. 의견이 갈려 멈췄으면 ${DECIDE}`] : [first];
}
// A plan review whose prepare stopped before it had a seat, by the script's last output: the commands to go on with, or null.
// One run read "no-diff", took the author's plan for text that may not be reviewed, and stopped the chain with no seat at all.
function unseatedPlan(c) {
  const hand = c.id === "plan" && c.meta.reports ? c.hand() : null;
  if (!hand || !["no-diff", "author-text"].includes(hand.seatStop) || hand.noAgents || hand.startedAfter("ralph-qa") || hand.ran(SEATED)) return null;
  const d = hand.seatFolder && existsSync(join(hand.seatFolder, ".ralph-qa")) ? hand.seatFolder : null;
  const make = d ? roundCommand(c.dir).replace("<d>", slashed(d)) : roundCommand(c.dir);
  const begin = d ? "" : `\`node "${scriptOf("ralph-qa", "seat-run.mjs")}" init\` 을 돌려 그 출력의 dir 를 <d> 로 하고, `;
  return `ralph-qa 는 이미 불렀으니 다시 부르지 않음. 좌석이 하나도 뜨지 않았고 prepare 가 ${hand.seatStop} 로 멈췄을 뿐임. 구현 전 계획 검토라 diff 가 없는 것은 정상이고, 계획은 검토 대상 자체라 저자가 썼어도 review 줄로 넣음. `
    + `${begin}${make} 을 돌림(short.md 와, spec.md 의 계획 review 줄을 씀). 이어서 ${planPrepare(c.dir, c.meta, d ?? "<d>")} 을 돌리고 그 출력의 seats 를 모두 띄움. 02-spec.md 는 spec.md 에 적지 않고 --author-file 로만 줌`;
}
// ralph-qa's own record goes on from the `next` its script gave last; once verdicts are recorded, as checkRounds says it.
function judgeWays(c, again, typed) {
  const { used, max, left } = roundsOf(c.dir, c.id, sinceHalt(c.id, c.events), c.meta), { next, reported, seatStep } = c.hand(), script = `node "${scriptOf("ralph-qa", "seat-run.mjs")}"`;
  if (reported && c.meta.reports && !c.mine.some((e) => e.declared)) return `ralph-qa 는 보고까지 냈으니 다시 부르지 않음. \`<v>\` 를 지우기 전에 ${reportCommand(c.dir, c.id)} 로 보고 원문을 넣음. 판정은 장부가 보고에서 읽음`;
  const calls = seatCalls(c);
  if (calls) return `ralph-qa 는 이미 불렀으니 다시 부르지 않음. 좌석의 지시는 만들었고 좌석은 아직 띄우지 않았음. 지금 이대로 한 메시지에서 모두 부름: ${calls}. 답을 모두 받으면 바로 ${next.map((s) => `\`${s}\``).join(", ")} 를 돌림`;
  const seat = unseatedPlan(c);
  if (seat) return seat;
  if (!seatStep) return `ralph-qa 는 이미 불렀으니 다시 부르지 않음.${again} 그 스크립트를 아직 돌리지 않았음. 지금 \`${script} init\` 을 돌리고 그 출력의 next 를 차례로 함(prepare 가 좌석마다 부를 글을 냄)${typed}`;
  const go = c.id === "plan" && used && left ? planRoundNow(c.dir, used, max)
    : `ralph-qa 는 이미 불렀으니 다시 부르지 않고 그 기록을 이어 씀.${again} ${next.length ? `그 스크립트가 마지막에 준 차례에서 아직 돌리지 않은 것부터 돌림: ${next.map((s) => `\`${s}\``).join(", ")}` : `그 스크립트의 마지막 출력에 있는 next 를 이어 함. 그 출력이 보이지 않으면 \`${script} init\` 부터 이 회차를 돎`}${typed}`;
  return [go, `${go}. 의견이 갈려 멈췄으면 ${DECIDE}. 좌석을 정말 띄울 수 없으면 \`${script} report\` 에 --runtime 과 --no-gates "<까닭>" 을 주어 INCONCLUSIVE 보고를 내고 그 판정을 기록함`];
}

// The build of a ralph already called, one step at a time (chain-build.mjs): one run called it, left its PRD as it was made
// and went on to the critic seats by itself; another was told all the steps at once and did none.
const signoffCommand = (c) => `\`node "${slashed(fileURLToPath(new URL("./ralph-signoff.mjs", import.meta.url)))}" "${slashed(c.meta.repo ?? ".")}"\``;
const thisCommand = (name, dir) => `\`node "${slashed(fileURLToPath(import.meta.url))}" ${name} "${slashed(resolve(dir))}"\``;
const compareCommand = (dir) => thisCommand("compare", dir);
const showCommand = (dir) => thisCommand("show", dir);
function ralphNow(c) {
  const begun = c.mine.find((e) => e.status === "started"); // the first: a resume starts the stage again
  const step = begun && ralphStep(c.meta, Date.parse(begun.t), { run: slashed(resolve(c.dir)), signoff: signoffCommand(c), note: ledgerCommand(c.dir, "build", "note"), close: closeStep(c.meta, c.hand(), c.changed()) });
  return step ? `ralph 는 이미 불렀으니 다시 부르지 않음. ${step}. 끝나면 ${showCommand(c.dir)} 로 다음 하나를 받음` : null;
}

// The local gates first, then the judge: a round of ralph-qa reads the gates of that round.
const gatesRan = (c) => c.mine.slice(c.mine.map((e) => e.verdict?.by === "ralph-qa").lastIndexOf(true) + 1).some((e) => e.tests?.some(isLocal));
function qaNow(c) {
  const judged = lackOf(c, GATES.qa.approvals[0]);
  const again = judged?.again ?? "";
  const round = Math.max(0, ...c.events.filter((e) => e.stage === "qa" && e.round && e.verdict).map((e) => e.round)) + 1;
  if (gatesRan(c)) {
    if (c.hand()?.called("ralph-qa")) return judgeWays(c, again, "");
    const boxes = c.meta.flags?.boxes === "none" ? "" : "접속된 박스가 있는데 이 회차에 아직 돌리지 않았으면 6단계 3부터 함. ";
    return `${boxes}${withArgs(c, `${bankerCall(c, "ralph-qa")}${again}`, `--lens=both --agents=${c.agents} 와 6단계 4의 목록.`)}`;
  }
  return `6단계를 1부터 함.${again} 새 파일을 스테이징하고, 05-baseline.md 의 게이트마다 ${gateRun(c.dir, c.meta, round)}. 출력의 now 가 그다음 일(ralph-qa)을 냄`;
}
function gateRun(dir, meta, round) {
  const gates = gatesAt(dir) || "<g>";
  return `\`node "${scriptOf("ralph-qa", "gate-evidence.mjs")}" run --dir "${gates}" --id <게이트> --cmd "<명령>" --timeout <초> --iter ${round} --cwd "${slashed(meta.repo ?? "<저장소>")}"\` 를 돌린 뒤 `
    + `\`node "${slashed(fileURLToPath(import.meta.url))}" gates "${slashed(resolve(dir))}" --file "${gates}/evidence.md" --round ${round}\` 로 기록함`;
}

// The pictures and the judges, one step at a time: told as "캡처, 판정자 3명" the step had no command to run.
const captureCommand = (dir, frames, others) => {
  const run = slashed(resolve(dir));
  const pair = (view, real) => `mock-${view}="${run}/mock/${view}.html" actual-${view}="${real}"`;
  return `\`node "${slashed(fileURLToPath(new URL("./capture.mjs", import.meta.url)))}" --out "${run}/visual" --viewport 1280x800 --full `
    + `${[...frames.map((v) => pair(v, `${run}/actual/${v}.html`)), ...others.map((v) => pair(v, "<실제 URL 또는 파일>"))].join(" ")}\``;
};
const viewRecord = (view, more) => JSON.stringify({ name: view, mock: `visual/mock-${view}.png`, actual: `visual/actual-${view}.png`, ...more });
const takenSince = (file, since) => existsSync(file) && statSync(file).mtimeMs >= since;

function visualNow(c) {
  const [run, views] = [slashed(resolve(c.dir)), viewsOf(c.dir)];
  if (!views.length) return `7단계 2대로 실제 결과만 찍고(목업의 보기가 없음), 보기마다 visual 에 {"name": "<보기>", "actual": "visual/actual-<보기>.png", "verdict": "unverified", "note": "목업 없음"} 을 적어 ${doneCommand(c)}`;
  const failed = c.mine.filter((e) => e.tests?.some(isCompare)).at(-1)?.tests.filter((t) => t.status === "fail") ?? [];
  const differs = failed.length ? `대조에 DIFF 가 있음(${failed[0].log}). 결함이면 고친 뒤 ${ledgerCommand(c.dir, "qa", "started")}\` 부터 다시 하고(7단계 4), 의도한 차이면 checklist 에 적고 이어 함. ` : "";
  const since = Date.parse(c.mine[0]?.t ?? 0);
  if (!views.every((v) => ["mock", "actual"].every((k) => takenSince(join(c.dir, "visual", `${k}-${v}.png`), since)))) return `${differs}${pictureNow(c, since)}`;
  return `${differs}구현에 관여하지 않은 새 판정자 ${c.agents}명(${seatIds("judge", c.agents).join(", ")})을 띄움. 저마다 모든 보기를 한 번에 봄: ${views.map((v) => `${v}(${run}/visual/mock-${v}.png, ${run}/visual/actual-${v}.png)`).join(", ")}. `
    + "지시에는 파일을 쓰지 말 것, 보기마다의 수용 기준(02-spec.md), 7단계 3의 잘림 규칙과 이 출력 꼴을 넣음: "
    + `보기마다 JSON 한 줄, name 은 판정자 번호가 아니라 보기 이름 그대로. ${views.map((v) => `{"name": ${JSON.stringify(v)}, "score": <0~100>, "verdict": "<pass|revise|fail>", "differences": []}`).join(" ")}. `
    + "name 만 틀리고 점수와 판정이 온전한 답은 어느 보기인지 분명하면 다시 시키지 않고 받음(점수나 판정을 지어 채우지 않음). "
    + `답을 모아 ${run}/.event.json 에 {"visual": [${viewRecord(views[0], { score: "<최솟값>", verdict: "<pass|revise|fail>", judges: [{ id: "judge#1", score: "<점수>", verdict: "<판정>" }] })}]} 꼴로 보기마다 적고(점수는 숫자, judges 는 ${c.agents}명 모두) `
    + `${ledgerCommand(c.dir, "visual", "note")} --file "${run}/.event.json"\` 로 기록함. 판정자를 띄울 수 없으면 verdict 를 "unverified" 로, note 에 까닭을 적음`;
}

function pictureNow(c, since) {
  const { frames, others } = framesOf(c.dir, toCompare(c.dir), decodeText);
  const names = frames.map((f) => f.view);
  if (names.some((v) => !takenSince(join(c.dir, "actual", `${v}.html`), since))) {
    return `${thisCommand("frame", c.dir)} 를 돌림. 실제 출력(actual/)을 목업과 같은 HTML 틀에 담아 actual/<보기>.html 을 만듦(${names.join(", ")}). 손으로 만들지 않음. 출력의 now 가 그다음 일(캡처, 판정자 ${c.agents}명)을 냄`;
  }
  return `${captureCommand(c.dir, names, others)} 를 돌려 목업과 실제를 찍음${others.length ? `. ${others.join(", ")} 의 실제 자리에는 실제 URL(앱을 시험 데이터로 띄움)이나 실제 결과를 담은 HTML 의 경로를 넣음` : ""}. `
    + `종료 코드 3 이면(브라우저 없음) 찍지 않고 .event.json 의 visual 에 보기마다 {"name": "<보기>", "verdict": "unverified", "note": "<stderr 의 까닭>"} 을 적어 ${doneCommand(c)}. 찍었으면 ${showCommand(c.dir)} 로 다음 하나(판정자 ${c.agents}명)를 받음`;
}

// The skill of a stage: called, or gone on with once it has been called.
const rulesCommand = (c) => `\`node -e "const f=require('fs'),p=require('path'),[,a,b]=process.argv;f.mkdirSync(p.dirname(b),{recursive:true});f.copyFileSync(a,b)" "${scriptOf("ralph-qa", "rules-for-review.md")}" "${inRun(c, "rules-for-review.md")}"\``;
const gateScript = () => `node "${scriptOf("ralph-qa", "gate-evidence.mjs")}"`;
/** The command that removes the folder of the gate records, or "" when it is gone or has a name neither script made. */
export function gateCleanup(dir) {
  const at = gatesAt(dir), kind = /^ralph-qa(-gates)?\.\w+$/.exec(basename(at));
  if (!kind || !existsSync(at)) return "";
  return `\`${kind[1] ? gateScript() : `node "${scriptOf("ralph-qa", "seat-run.mjs")}"`} cleanup --dir "${at}"\``;
}
// Files the build changed since the run began. The tree the run began from is what a baseline taken late is measured on.
const changedIn = (c) => (c.meta.repo && c.meta.tree && c.mine.some((e) => e.status === "started") ? changedSinceStart(c.meta.repo, c.meta.tree).map((f) => f.path) : []);
function cleanCopy(c, gates) {
  const { repo, tree } = c.meta;
  if (!tree.commit) return `모든 실패를 이번 변경의 것으로 보고 ${inRun(c, "05-baseline.md")} 에 그렇게 적음(시작할 때 커밋이 없어 깨끗한 사본을 만들 수 없음)`;
  return `저장소 밖 임시 폴더에 \`git -C "${slashed(repo)}" worktree add --detach "<임시>" ${tree.commit}\` 로 시작 커밋의 깨끗한 사본을 만들고(의존성은 링크하거나 설치), 계획의 게이트마다 `
    + `\`${gateScript()} run --dir "${gates}" --id <게이트> --cmd "<명령>" --timeout <초> --iter 0 --cwd "<임시>"\` 를 돌려 ${inRun(c, "05-baseline.md")} 를 그 결과로 씀(첫 줄은 --dir 의 폴더). 끝나면 만든 사본만 \`git worktree remove --force "<임시>"\` 로 지움`;
}
const baselineNow = (c) => {
  const [script, repo] = [gateScript(), slashed(c.meta.repo ?? "<저장소>")];
  if (c.changed().length) return `코드를 이미 고쳤으니 지금 트리에서 기준선을 재지 않음. 코드는 그대로 둠(되돌리기, git stash, git reset 금지). \`${script} init --cwd "${repo}"\` 를 돌리고, ${cleanCopy(c, "<init 이 낸 dir>")}`;
  return `코드를 바꾸기 전에 기준선(--iter 0)을 돌림(5단계 1). \`${script} init --cwd "${repo}"\` 를 돌리고, 계획의 게이트마다 \`${script} run --dir "<init 이 낸 dir>" --id <게이트> --cmd "<명령>" --timeout <초> --iter 0 --cwd "${repo}"\` 를 돌린 뒤 \`${inRun(c, "05-baseline.md")}\` 를 씀(첫 줄은 그 dir)`;
};
function agreeNow(c, agreed) {
  if (["ralplan", "codex-plan"].some((name) => c.hand()?.called(name))) return planWays(c);
  if (c.codex) return `런타임 대응 절의 "Codex 의 계획 단계 고르기" 대로 \`$ralplan --deliberate\` 나 codex-plan.md 로 계획함.${agreed.again} 넘길 것은 3단계 1의 목록과 맨 끝의 \`handoff\``;
  return withArgs(c, `${rulesCommand(c)} 로 검토 기준을 복사하고 \`Skill("oh-my-claudecode:ralplan")\` 을 부름.${agreed.again}`,
    `--deliberate 요청 원문: ${inRun(c, "task.md")} 명세와 수용 기준: ${inRun(c, "02-spec.md")} 조사(있는 것만): ${inRun(c, "01-research.md")}, ${inRun(c, "01-masters.md")} 검토 기준: ${inRun(c, "rules-for-review.md")} 그리고 3단계 1의 목록에서 남은 글.`);
}
function judgePlanNow(c, judged) {
  const typed = c.meta.reports ? `. 회차마다 \`<d>/short.md\` 는 ralph-qa 의 init 이 쓰라고 해도 손으로 쓰지 않고 ${roundCommand(c.dir)} 로 만듦(\`<d>/spec.md\` 의 계획 review 줄도 쓰고, 이어서 돌릴 prepare 명령을 냄)` : "";
  if (c.hand()?.called("ralph-qa")) return judgeWays(c, judged.again, typed);
  return `${withArgs(c, `${bankerCall(c, "ralph-qa")}${judged.again}`, `--lens=plan --agents=${c.agents} --max=${c.meta.flags ? c.meta.flags.max ?? 5 : "<--max 값, 없으면 5>"} 와 3단계 4의 목록.`)}${typed}`;
}
// What ends a ralph this session still has open, or null.
function ralphLeft({ dir, meta, id, hand, changed }) {
  const next = `끝나면 ${showCommand(dir)} 로 다음 하나를 받음`, open = openRalph(meta);
  if (open) return `${finishRalph(open)}. ${next}`;
  if (!modesOn(meta).some((m) => m.mode === "ralph")) return null;
  const step = id === "build" && hand ? closeStep(meta, hand(), changed()) : null;
  if (step) return `ralph 의 승인은 기록했는데 ralph 가 아직 켜져 있음. ${step}. ${next}`;
  return `ralph 의 승인은 기록했는데 ralph 가 아직 켜져 있음. closeout, verify 가 남았으면 ${signoffCommand({ meta })} 의 출력대로 하고 ralph 를 끔: ${clearCall("ralph", sessionOf(meta))}. ${next}`;
}
// The fingerprint gate-evidence.mjs keeps with each run, of the tree as it is now, or null. Its output goes to a file: a pipe of
// Node's breaks inside the Codex sandbox on Linux.
function printNow({ dir, meta }) {
  const file = join(dir, `.print-${process.pid}.json`);
  let fd;
  try {
    fd = openSync(file, "w");
    spawnSync(process.execPath, [scriptOf("ralph-qa", "gate-evidence.mjs"), "fingerprint", "--cwd", meta.repo], { stdio: ["ignore", fd, "ignore"], windowsHide: true });
    return JSON.parse(readFileSync(file, "utf8")).fingerprint ?? null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      closeSync(fd);
      try { unlinkSync(file); } catch { /* a scanner may hold it on Windows: a small file stays in the run folder */ }
    }
  }
}
const ralphBegun = (c) => Boolean(c.hand()?.called("ralph") || ralphNow(c));
const ralphDue = (c) => c.id === "build" && Boolean(lackOf(c, GATES.build.approvals[0]));
// Ahead of all else in `now`: one run cut the output at 300 bytes, saw no word of ralph and wrote the code by itself.
const ralphFirst = (c) => (ralphDue(c) && !ralphBegun(c) ? `${c.changed().length ? "이미 고친 코드는 그대로 두고" : "제품 코드를 고치기 전에"} ${c.lacks("05-baseline.md") ? "기준선을 재고 " : ""}ralph 를 부름. ` : "");
// Code written before ralph took its baseline: how to go on (chain-build.mjs), or "".
function draftOf(c) {
  if (!ralphDue(c) || c.codex || c.lacks("05-baseline.md")) return "";
  const begun = c.mine.find((e) => e.status === "started"), files = c.changed();
  if (!files.length || (ralphBaselined(c.meta, Date.parse(begun.t)) ?? ralphBegun(c))) return "";
  const gates = gatesAt(c.dir), kept = join(gates || c.dir, "evidence.md");
  const stands = baselineStands(c.meta, c.events, gates && existsSync(kept) ? evidenceLines(decodeText(readFileSync(kept))) : [], printNow(c));
  return draftText(stands, { files, copy: cleanCopy(c, gates || "<05-baseline.md 첫 줄의 폴더>"), note: ledgerCommand(c.dir, "build", "note") }, sessionOf(c.meta));
}
const beginText = (c) => beginRalph(c.meta, inRun(c, "03-plan.md"));
function ralphOpen(c) {
  const open = openRalph(c.meta);
  return open ? finishRalph(open) : beginText(c);
}
// The banker ralph (Codex) that has ended in this build and whose approval is not on record yet, or null. A verdict put down after it
// that is no approval wants the points settled in a new one.
function ralphOver(c) {
  const begun = c.mine.find((e) => e.status === "started");
  const ended = begun && !openRalph(c.meta) ? endedRalph(c.meta, Date.parse(begun.t), c.hand()?.ralphEnd) : null;
  if (!ended || c.mine.some((e) => e.verdict?.by === "ralph-reviewer" && Date.parse(e.t) > ended.at)) return null;
  const text = recordRalph(ended, { file: inRun(c, ".event.json"), note: ledgerCommand(c.dir, "build", "note"), now: ended.fingerprint && printNow(c), begin: beginText(c) });
  return `ralph 는 이미 불렀으니 다시 부르지 않음. ${text}. 출력의 now 가 그다음 일(critic 좌석)을 냄`;
}
function buildNow(c, own) {
  const step = ralphNow(c);
  if (step) return step;
  if (c.hand()?.called("ralph")) return (c.codex && ralphOver(c)) || `ralph 는 이미 불렀으니 다시 부르지 않음. ${c.codex ? ralphOpen(c) : "그 절차의 남은 일(계획의 이야기, 검토자의 판정)을 이어 함"}.${own.again} 검토자가 승인하면 그 판정을 ralph-reviewer 로 기록함(5단계)`;
  return withArgs(c, c.codex ? `${bankerCall(c, "ralph")}${own.again}` : `\`Skill("oh-my-claudecode:ralph")\` 을 부름.${own.again}`, `${c.codex ? "" : "--critic=critic 과 "}5단계의 목록(03-plan.md, 목업, 02-spec.md 의 수용 기준${c.codex ? "" : ", run-cost.mjs 가 낸 비용 한도 줄"}).`)
    + (c.codex ? "" : ". 부른 뒤 코드를 고치기 전에 이 세션의 prd.json 을 계획의 이야기로 씀(5단계 2)");
}

const NOW = {
  preflight: preflightNow,
  research: (c) => {
    if (c.lacks("01-research.md") && c.hand()?.called("deep-research")) return deepWays(c);
    if (c.lacks("01-research.md")) return firstCall(c, withArgs(c, bankerCall(c, "deep-research"), "공개 웹에 물을 좁힌 질문(저장소 코드와 내부 이름은 넣지 않음). 추가 질문 금지. 전문가 작업 방식은 lfm 이 맡음."), deepScript(), "", unread(c));
    if (c.missing.length) return lfmLeft(c) ?? firstCall(c, lfmNow(c), lfmScript(), ` "<조사할 방법>" --no-questions --out "${inRun(c, "01-masters.md")}" --next "${afterLfm(c)}"`, unlearned(c));
    return lfmShort(c.dir) ? `lfm 을 더 부르지 않음. 전문가 조사가 모자란 사실은 장부가 적음. summary 에는 실제로 한 것만 적고 ${doneCommand(c)}` : doneCommand(c);
  },
  interview: (c) => {
    const gap = c.meta.specForm && specBacks(c.events) < SPEC_BACKS ? gapOf(c.dir) : [];
    if (!c.lacks("02-spec.md")) return gap.length ? specTodo(c.dir, gap) : doneCommand(c);
    if (c.hand()?.called("ultra-interview")) return interviewLeft(c);
    return withArgs(c, bankerCall(c, "ultra-interview"), `${c.meta.auto ? "--auto " : ""}--nested${chainFlag(c.dir, c.meta)} 요청 원문과 ${slashed(resolve(c.dir))} 의 01-research.md, 01-masters.md 경로(있는 것만).`);
  },
  plan: (c) => {
    const agreed = lackOf(c, GATES.plan.approvals[0]);
    if (agreed) return agreeNow(c, agreed);
    if (c.lacks("03-plan.md")) return "합의된 계획을 03-plan.md 로 복사(3단계 3)";
    const judged = lackOf(c, GATES.plan.approvals[1]);
    if (judged) return judgePlanNow(c, judged);
    if (!c.missing.length) return doneCommand(c);
    return c.meta.reports ? reportNow(c) : "ralph-qa 의 보고 전문을 03-ralph-qa.md 로 저장(3단계 4)";
  },
  mock: (c) => {
    if (c.lacks("mock/index.html")) return "4단계의 파일 규칙대로 mock/<view>.html, mock/index.html, mock/expected/ 를 씀";
    const gap = mockBacks(c.events) < MOCK_BACKS ? mockGap(c.dir) : null;
    if (gap) return `${mockTodo(gap)}. 그 뒤 ${showCommand(c.dir)} 로 다음 하나를 받음`;
    return c.meta.auto ? `자동 승인으로 적어 ${doneCommand(c)}` : `사용자에게 목업의 승인을 묻고, 승인하면 ${doneCommand(c)}`;
  },
  build: (c) => {
    if (c.lacks("05-baseline.md")) return baselineNow(c);
    const own = lackOf(c, GATES.build.approvals[0]);
    if (own) return buildNow(c, own);
    const seats = lackOf(c, GATES.build.approvals[1]);
    const open = ralphLeft(c);
    if (!seats) return open ?? doneCommand(c);
    const since = sinceHalt("build", c.events);
    if (c.meta.gated && spentRounds(c.dir, since, c.meta)) return spentText(c.dir, since, c.meta);
    const round = Math.max(0, ...c.mine.filter(isCritic).map((e) => e.round ?? 1)) + 1;
    if (open) return open;
    return `5단계의 critic 좌석 ${c.agents}개를 새로 띄워 판정받음.${seats.again} 좌석마다 ${NAMED_BY[c.codex]} ${seatIds("critic", c.agents).map((id) => seatName(c.codex, id, round)).join(", ")}. 이 이름으로 답을 찾음. ${seats.again ? `고칠 때 ${DECIDE}. ` : ""}회차마다 모든 좌석의 지시에 이 말을 그대로 넣음: "${JUDGE_BY}" 답을 받으면 고치거나 같은 좌석에 이어 묻거나 다음 회차를 띄우기 전에 바로 기록함. ${ASK_ON[c.codex](round)}`;
  },
  qa: (c) => {
    const judged = lackOf(c, GATES.qa.approvals[0]);
    if (!judged && c.missing.length && c.meta.reports) return reportNow(c);
    return c.missing.length ? qaNow(c) : ralphLeft(c) ?? doneCommand(c);
  },
  visual: (c) => {
    if (c.lacks(COMPARE_LACK)) return `7단계 1대로 실제 출력을 \`${slashed(resolve(c.dir))}/actual/\` 에 mock/expected/ 와 같은 이름으로 만들고 ${compareCommand(c.dir)} 를 돌림. 대조 기록은 이 명령이 만드니 손으로 쓰지 않음. 출력의 now 가 그다음 일(캡처, 판정자)을 냄`;
    return c.missing.length ? visualNow(c) : doneCommand(c);
  },
  trace: (c) => `\`node "${slashed(fileURLToPath(new URL("./chain-report.mjs", import.meta.url)))}" "${slashed(resolve(c.dir))}"\` 를 돌리고 ${doneCommand(c)}`,
  share: (c) => `9단계대로 미리보기 서버를 띄우고 ${gateCleanup(c.dir) ? `게이트 기록 폴더를 ${gateCleanup(c.dir)} 로 지운 뒤 ` : ""}${doneCommand(c)}`,
};

// The checklist entry that says why a product file changed before the build: the file's path stands in `why`.
export const EARLY_ITEM = "구현 전 바뀐 파일";

function earlyChanges(dir, events, extra = []) {
  const { repo, tree } = readRun(dir);
  if (!repo || !tree || events.some((e) => e.stage === "build" && e.status === "started")) return [];
  const told = [...events, ...extra].flatMap((e) => e.checklist ?? []).filter((c) => c.item === EARLY_ITEM).map((c) => c.why ?? "");
  return changedSinceStart(repo, tree).filter((c) => !told.some((why) => why.includes(c.path)));
}

const PUT_BACK = { clean: "시작할 때 커밋과 같던 파일(`git restore --source=<기준 커밋> -- <파일>`)", new: "새 파일(지움)", dirty: "시작할 때 이미 사용자의 변경이 있던 파일(이 세션이 고친 줄만 손으로 되돌림)" };
function earlyLine(list, tree) {
  const groups = Object.entries(PUT_BACK).map(([was, how]) => [how, list.filter((c) => c.was === was).map((c) => c.path)]).filter(([, paths]) => paths.length);
  return `build 의 started 전에 제품 코드가 바뀜. ${groups.map(([how, paths]) => `${how}: ${paths.slice(0, 20).join(", ")}${paths.length > 20 ? ` 등 ${paths.length}개` : ""}`).join(". ").replaceAll("<기준 커밋>", tree.commit ?? "HEAD")}. `
    + "이 세션이 고친 것이면 그것만 되돌림. 계획과 목업이 끝난 뒤 build 에서 다시 만듦. "
    + `이 세션이 고치지 않은 것(사용자나 승인받은 설치가 바꾼 것)은 되돌리지 않고, 파일마다 checklist 에 {"item": "${EARLY_ITEM}", "why": "<파일 경로>: <누가 왜 바꿨는지>"} 를 note 로 기록함`;
}

// The baseline of the build is taken from the tree as it is, so code written before it would count as already there.
function checkEarly(dir, event, meta) {
  if (!meta?.gated || event.stage !== "build" || event.status !== "started") return;
  const early = earlyChanges(dir, readEvents(dir).events, [event]);
  if (early.length) throw new UsageError(earlyLine(early, meta.tree));
}

// A build or a qa is not done while a ralph of this session is open: what it changed last has no word of its reviewer yet,
// and its Stop hook would go on after the report. The Codex one always ends by its own `done` or `stop`. OMC's is turned
// off by a tool that may miss it, so that one sends the record back RALPH_BACKS times at most (chain-final.mjs then ends it).
const RALPH_BACKS = 2;
function checkRalph(dir, event, meta) {
  if (!meta?.gated || event.status !== "done" || !["build", "qa"].includes(event.stage)) return;
  const left = ralphLeft({ dir, meta });
  if (!left) return;
  if (meta.runtime !== "codex") {
    const { events } = readEvents(dir), nth = events.slice(freshFrom(event.stage, events)).filter((e) => e.stage === event.stage && e.ralphBack).length + 1;
    if (nth > RALPH_BACKS) return;
    appendLine(dir, { t: new Date().toISOString(), stage: event.stage, status: "note", ralphBack: nth });
  }
  throw new UsageError(`${event.stage} 의 done 을 기록할 수 없습니다. ralph 를 끝내지 않았습니다.\n[지금 할 일] ${left}`);
}

// The two questions the ledger itself sends the chain to ask: whether to go on over uncommitted changes, and the mock's
// approval. chain-stop.mjs never holds a turn there, so no run is pushed on past its user.
export function asksUser(dir) {
  const meta = readRun(dir);
  const { events } = readEvents(dir);
  const { current } = summarize(events);
  if (meta.auto) return false;
  if (current === "preflight") return Object.keys(meta.tree?.files ?? {}).length > 0;
  return current === "mock" && events.some((e) => e.stage === "mock") && hasFile(dir, "mock/index.html");
}

// What the stages need, in order: [name, whether what it leaves is still not there, whether the session has called it, whether it is the
// sub-agents of the skill before it]. Some need two or
// three: one run had its plan agreed on by ralplan, never called ralph-qa, asked twice to stop for the cost, and was let go, since
// "something was called here" counted for the whole stage.
const SKILL_NAMES = ["deep-research", "lfm", "ultra-interview", "ralplan", "ralph", "ralph-qa"];
const skillNeed = (name, lacks, also = /(?!)/) => [name, lacks, (hand, c) => hand.called(name) || hand.ran(also) || modesOn(c.meta).some((m) => m.mode === name)];
const gateNeed = (lacks) => ["게이트 실행(gate-evidence.mjs)", lacks, (hand) => hand.gates];
const ranNeed = (name, lacks, re) => [name, lacks, (hand) => hand.ran(re)];
// The sub-agents a skill works by: asked for once the skill has been called, and not when its call or its script came back as an error.
// A reviewer outside the runtime (another CLI) is one too.
const OTHER_CLI = /\b(?:codex\s+exec|omc\s+ask|opencode\s+run|gemini\s+-)/;
function agentNeed(name, lacks, skill, c, also = /(?!)/) {
  const hand = c.hand(), due = lacks && hand && (hand.called(skill) || (skill === "ralplan" && hand.called("codex-plan"))) && !hand.failed(skill) && !(skill === "ralph-qa" && hand.stuck);
  return [name, Boolean(due), () => hand.startedAfter(skill) || hand.ran(OTHER_CLI) || hand.ran(also), true];
}
const SEATED = /seat-run\.mjs["']?\s+(?:send|verdicts|report)\b/;
const verdictAt = (c, names) => Date.parse(c.mine.filter((e) => names.includes(e.verdict?.by)).at(-1)?.t ?? 0) || 0;
const NEEDS = {
  research: (c) => [skillNeed("deep-research", c.lacks("01-research.md"), /research-report\.mjs/), skillNeed("lfm", c.missing.some((m) => m !== "01-research.md"), /lfm-report\.mjs/)],
  interview: (c) => [skillNeed("ultra-interview", c.lacks("02-spec.md"), /interview\.mjs/), skillNeed("lfm", c.lacks("02-spec.md") && !hasFile(c.dir, "01-masters.md") && !skipRun(c.dir, c.meta), /lfm-report\.mjs/)],
  plan: (c) => [skillNeed("ralplan", Boolean(lackOf(c, GATES.plan.approvals[0])), /codex-plan\.md/), agentNeed("계획 검토자(하위 에이전트)", Boolean(lackOf(c, GATES.plan.approvals[0])), "ralplan", c),
    skillNeed("ralph-qa", c.missing.length > 0, /seat-run\.mjs/), agentNeed("ralph-qa 의 좌석(하위 에이전트)", c.missing.length > 0, "ralph-qa", c, SEATED)],
  mock: (c) => [ranNeed("목업 파일", c.lacks("mock/index.html"), /[\\/]mock[\\/]/)],
  // A ralph still on is ended first, and one that cannot be ended is a cause.
  build: (c) => [gateNeed(c.lacks("05-baseline.md")), skillNeed("ralph", Boolean(lackOf(c, GATES.build.approvals[0])), /ralph-state\.mjs/),
    ["critic 좌석", Boolean(lackOf(c, GATES.build.approvals[1])), (hand) => hand.agentSince(verdictAt(c, GATES.build.approvals[0])) || hand.ran(/critic[#_]\d/) || Boolean(ralphLeft(c))]],
  qa: (c) => [gateNeed(c.missing.length > 0 && !gatesRan(c)), skillNeed("ralph-qa", c.missing.length > 0, /seat-run\.mjs/), agentNeed("ralph-qa 의 좌석(하위 에이전트)", c.missing.length > 0, "ralph-qa", c, SEATED)],
  visual: visualNeeds,
  trace: () => [ranNeed("과정 보고서(chain-report.mjs)", true, /chain-(?:report|final)\.mjs/)],
  share: () => [ranNeed("미리보기 서버(serve.mjs)", true, /serve\.mjs/)],
};
// The pictures of a page or an app may be out of reach before the camera is called, so only those of framed output count.
function visualNeeds(c) {
  const views = viewsOf(c.dir);
  if (!views.length) return [];
  const since = Date.parse(c.mine[0]?.t ?? 0), shot = views.every((v) => ["mock", "actual"].every((k) => takenSince(join(c.dir, "visual", `${k}-${v}.png`), since)));
  const framed = !framesOf(c.dir, toCompare(c.dir), decodeText).others.length;
  return [ranNeed("기계 대조(compare)", c.lacks(COMPARE_LACK), /chain-ledger\.mjs["']?\s+compare\b/),
    ["캡처(capture.mjs)", !shot, (hand) => !framed || hand.ran(/capture\.mjs|chain-ledger\.mjs["']?\s+frame\b/)], ["판정자", c.missing.length > 0, (hand) => hand.agentSince(0)]];
}
// The sub-agents of a skill already called stand alone: what comes after them is not due yet.
const uncalledIn = (c) => {
  const due = c.hand() ? NEEDS[c.id](c).filter(([, lacks, called]) => lacks && !called(c.hand(), c)) : [];
  return (due[0]?.[3] ? due.slice(0, 1) : due).map(([name]) => name);
};

// Whether an --auto run has no cause to stop here, by its record: the research and the interview can always end with what was not
// done put down as such; elsewhere what comes next, the first need still open, was never called, so nothing can have stopped it. The same
// when a skill was called and none of the sub-agents it works by. Once it or one after it was called, for a skill the runtime does not
// list, or where the tool that starts sub-agents is not there, the older rule holds (givenUp).
const unlisted = ({ skills }, name) => SKILL_NAMES.includes(name) && skills !== null && !skills.some((s) => s.replace(/^.*:/, "") === name);
const webShut = (dir, hand) => hand.cutOff && (hand.noWeb || ["01-research.md", "01-masters.md"].some((f) => hasFile(dir, f) && /웹 조사 불가: \S/.test(readFileSync(join(dir, f), "utf8"))));
function goesOn(c) {
  const hand = c.meta.auto === true && NEEDS[c.id] ? c.hand() : null;
  if (!freeHand(hand)) return false;
  if (c.id === "interview") return interviewOpen(hand);
  if (c.id === "research") return !webShut(c.dir, hand);
  const needs = NEEDS[c.id](c), left = needs.slice(needs.findIndex(([, lacks]) => lacks)).filter(([, lacks, , agents]) => lacks || !agents);
  if (hand.noAgents || !needs.some(([, lacks]) => lacks)) return false;
  const last = left.map(([, , called]) => Boolean(called(hand, c))).lastIndexOf(true);
  return last < 0 ? left[0][3] === true || !unlisted(hand, left[0][0]) : left[last + 1]?.[3] === true;
}

// What a stage does next: { ways: the first is what `now` says, the others for when the chain stood still there, lead: what
// goes ahead of them where nobody can tell whether the inner skill has been called }. `record`: the session's own record.
function waysOf(dir, id, meta, events, record) {
  const missing = missingOf(dir, id, events), codex = meta.runtime === "codex";
  const begun = sinceHalt(id, events).find((e) => e.status === "started") ?? events.filter((e) => e.stage !== id && e.status !== "note").at(-1);
  const since = Date.parse(begun?.t ?? 0) || 0;
  let hand, changed;
  const c = { dir, id, meta, events, missing, codex, since, agents: meta.agents ?? AGENTS_DEFAULT, mine: events.slice(freshFrom(id, events)).filter((e) => e.stage === id),
    lacks: (file) => missing.includes(file), changed: () => (changed ??= changedIn(c)), hand: () => (hand === undefined ? (hand = readHand(since, { file: record, codex, env: ownEnv(meta.runtime) })) : hand) };
  const ways = [NOW[id](c)].flat(), open = goesOn(c), uncalled = open ? uncalledIn(c) : [];
  if (open && !GO_ON[id]) ways.push(`${uncalledText(uncalled)}. 작업이 작다는 것, 비용, 어려울 것이라는 짐작은 까닭이 아님. ${ways[0]}. 오류가 나면 받은 글을 그대로 까닭에 적음`);
  // The unseated step is one step whichever payload folder its text names.
  return { ways, open, uncalled, key: ways[0] === unseatedPlan(c) ? "unseated" : ways[0], seen: c.hand, unseated: () => unseatedPlan(c), lead: () => (INNER_SKILLS.includes(id) && c.hand() === null ? (IN_HAND[id] ?? goOnWith)(dir, meta) : ""), flags: id === "preflight" ? "" : flagsNote(meta, id), before: () => ralphFirst(c), draft: () => draftOf(c) };
}

// A run that stands still is not told the same again: five times the same words ended a chain without its headline. Counted are
// the stops the ledger sent back (`stopBack`, `at`: the step) and the turns chain-stop.mjs held, both since the last record.
export const STOP_LIMIT = 5; // the turns held in a row with no new record
const STOP_AT = 4;
const real = (events) => events.filter((e) => !e.stopBack && !e.lfmBack);
export const turnKey = (events) => `${real(events).length} ${real(events).at(-1)?.t}`;
const heldNow = (dir, events) => { const turn = readTurn(dir); return turn.key === turnKey(events) ? turn.count ?? 0 : 0; };
function stoodStill(dir, meta, events, mark, open) {
  const turn = readTurn(dir), live = turn.key === turnKey(events), count = heldNow(dir, events);
  const backs = events.slice(events.lastIndexOf(real(events).at(-1)) + 1).filter((e) => e.stopBack && !e.idle && e.at === mark).length;
  const here = backs + (live && turn.step === mark ? turn.here ?? 0 : 0);
  // A stage that can go on is offered its stop at the last held turn alone.
  if (open) return { nth: here, over: count >= STOP_LIMIT };
  const nth = Math.max(here, count >= STOP_AT ? STOP_AT : 0);
  // OMC's own Stop hook drives a ralph or ralplan that is on: the chain is not to be stopped under it before the last turn.
  return stoodAt(count < STOP_LIMIT && modesOn(meta).length ? Math.min(nth, 2) : nth);
}
const stoodAt = (nth) => ({ nth, over: nth >= STOP_AT });
const AGAIN = "앞에서도 이 일을 청했음. 시간, 비용, 조사할 양은 멈출 까닭이 아님. 이 일의 첫 명령이나 도구를 지금 부름";
const stopText = (dir, id) => `여기서 멈춤을 기록함. ${stopCommand(dir, id)} 를 돌리고(이번에는 장부가 받음. 까닭에는 하지 못한 일과 막힌 것을 사실대로 적고, 산출물을 지어내지 않음${REPORT_FILE[id] ? '. ralph-qa 의 보고가 있으면 --report "<v>/report.md" 를 더함' : ""}) `
  + `${finalCommand(dir)} 를 돌려 출력의 [보낼 글] 을 그대로 마지막 답으로 보냄`;
// Past the last way, that one and the one before it take turns: the same words in a row were read as nothing new.
const wayAt = (ways, nth) => (nth < 2 ? ways[0] : ways[nth - 1] ?? `${ways[ways.length - 1 - ((nth - ways.length + 1) % 2)] ?? ways[0]}. ${AGAIN}`);
/** One step in words: { text, mark, open: the stage can go on to its end, uncalled: what it still needs and never called, spent: no turn is held after this one, offers: the stage whose stop the ledger takes now, or null, seen: the session's record }. `refused`: a stop is being sent back. */
function stepOf(dir, id, meta, events, { ways, key = ways[0], lead = () => "", flags = "", open = false, uncalled = [], seen = () => null, before = () => "", draft = () => "" }, refused = false, first = "지금") {
  const mark = sha256(key).slice(0, 12), stood = stoodStill(dir, meta, events, mark, open), said = `${first} 할 일 하나: `;
  if (stood.over && !refused) return { text: `${said}${stopText(dir, id)}`, mark, open, uncalled, offers: id, over: true, seen };
  const nth = refused ? nextOf(stood.nth, ways, open) : stood.nth, last = !open && nth === 3 && !ways[2], drafted = draft(), more = `${drafted}${flags}`;
  const way = last ? `${ways[1] ?? ways[0]}${more}. 이 일을 정말 할 수 없으면 ${stopText(dir, id)}` : wayAt(ways, nth) + more;
  return { text: `${nth ? lead() : ""}${said}${way}`, mark, open, uncalled, spent: stood.over, offers: last ? id : null, seen, before: before(), drafted: Boolean(drafted) };
}
const nextOf = (nth, ways, open) => (open ? nth + 1 : Math.min(nth + 1, ways.length > 2 ? 3 : 2));
const stageStep = (dir, id, meta, events, { refused, record } = {}) => stepOf(dir, id, meta, events, waysOf(dir, id, meta, events, record), refused);
const stageNow = (dir, id, meta, events) => stageStep(dir, id, meta, events).text;

const beginNow = (dir, id, meta) => (skipsOf(dir, meta).includes(id) ? `${ledgerCommand(dir, id, "skipped")} --reason "--skip=${id}"\`` : `${ledgerCommand(dir, id, "started")}\``);

// A stage not begun yet has called nothing either: the stop of one is judged by the same needs.
const beginStep = (dir, id, meta, events, { refused, record } = {}) => stepOf(dir, id, meta, events, { ...waysOf(dir, id, meta, events, record), ways: [beginNow(dir, id, meta)], key: undefined, lead: () => "", flags: "", before: () => "", draft: () => "" }, refused);

/** Where the run stands: { text (`now`), mark, offers, over }. The one place that words it, for the ledger and for chain-stop.mjs. */
export function standing(dir, { record } = {}) {
  const meta = readRun(dir);
  const { events } = readEvents(dir);
  const { current, overall, stages } = summarize(events);
  if (!current || overall !== "running") return { text: nextStep(dir), mark: "", offers: null };
  const early = earlyChanges(dir, events);
  const auto = ({ open }) => (meta.auto === true ? `--auto 라 묻거나 비용을 까닭으로 멈추지 않고 이 턴에서 다음 단계까지 이어 함${open ? "" : "(멈추려면 stopped 와 까닭을 기록하고 chain-final.mjs 를 돌림)"}. ` : "");
  const at = `지금은 ${stageNo(current)}. `;
  const told = (step, rule = "") => ({ ...step, text: `${at}${step.over ? "" : `${step.before ?? ""}${auto(step)}${rule}`}${step.text}` });
  if (early.length) return told(stepOf(dir, current, meta, events, { ways: [`${earlyLine(early, meta.tree)}. 그다음 ${showCommand(dir)}`] }, false, "먼저"));
  const rule = STAGE_IDS.indexOf(current) < STAGE_IDS.indexOf("build") ? "작은 작업이어도 제품 코드는 build 의 started 를 기록한 뒤에만 고침. " : "";
  if (stages.find((s) => s.id === current).status !== "started") {
    return told(beginStep(dir, current, meta, events, { record }), rule);
  }
  return told(stageStep(dir, current, meta, events, { record }), rule);
}
export const nowLine = (dir) => standing(dir).text;

// The first line of the final report. Anything but a finished chain starts with STOPPED and names the stages.
export function headline({ overall, current, stages }) {
  const labels = (list) => list.map((s) => s.label).join(", ");
  const skipped = stages.filter((s) => s.status === "skipped");
  const unasked = skipped.filter((s) => s.unasked);
  if (overall === "done" && unasked.length) return `STOPPED(${labels(unasked)} 건너뜀)`;
  if (overall === "done") return skipped.length ? `완료(건너뜀: ${labels(skipped)})` : "완료";
  const at = stages.find((s) => s.id === current);
  if (overall !== "running") return `STOPPED(${at.label}: ${[at.uncalled ? uncalledText(at.uncalled) : "", at.spawned].filter(Boolean).map((t) => `${t}. `).join("")}${at.uncalled || at.spawned ? "적은 까닭: " : ""}${String(at.summary).replace(/\s+/g, " ").slice(0, 200)})`;
  return `STOPPED(${labels(stages.filter((s) => !FINISHED.has(s.status)))} 건너뜀)`;
}

// ── approved mock and expected output ────────────────────────────────────────

// The files of mock/expected and the pages mock/*.html are what stage 7 compares with, so the record of the mock's end
// keeps the sha256 of each (`expected`, `mocks`). A file changed, removed or added after that reaches the visual stage's
// end (`expectedChanged`, `mocksChanged`) and the report's checklist; for a page that end is refused until the checklist
// gives the reason. A run whose mock ended without a key (an older script) is not compared on it.
const EXPECTED_DIR = "mock/expected";
// The checklist entry that gives the reason for one such file: this item, the file as `ref`, the reason as `why`.
export const EXPECTED_ITEM = "승인 뒤 기대 파일 고침";
export const MOCK_ITEM = "승인 뒤 목업 고침";
const APPROVED = [
  { key: "expected", changed: "expectedChanged", item: EXPECTED_ITEM, told: "의도한 차이", hashes: (dir) => expectedHashes(dir) },
  { key: "mocks", changed: "mocksChanged", item: MOCK_ITEM, told: "고친 까닭", hashes: (dir) => mockHashes(dir) },
];
const MOCKS = APPROVED[1];

function hashOf(file) {
  try {
    return statSync(file).isFile() ? sha256(readFileSync(file)) : null;
  } catch {
    return "읽지 못함";
  }
}

// Files a file manager (Finder, Explorer) leaves in a folder it opens; nobody's expected output.
const FOLDER_LITTER = [".ds_store", "thumbs.db", "desktop.ini"];

function expectedHashes(dir, rel = EXPECTED_DIR) {
  if (!existsSync(join(dir, rel))) return [];
  return readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((d) => {
    if (FOLDER_LITTER.includes(d.name.toLowerCase())) return [];
    const path = `${rel}/${d.name}`;
    if (d.isDirectory()) return inStateFolder(d.name) ? [] : expectedHashes(dir, path);
    const hash = hashOf(join(dir, path));
    return hash ? [[path, hash]] : [];
  });
}

function mockHashes(dir) {
  if (!existsSync(join(dir, "mock"))) return [];
  const pages = readdirSync(join(dir, "mock")).filter((name) => /\.html$/i.test(name)).map((name) => `mock/${name}`);
  return pages.map((path) => [path, hashOf(join(dir, path))]).filter(([, hash]) => hash);
}

// The latest end of the mock stage and what was recorded after it; null when that end kept no hashes of this kind.
function sinceApproval(events, { key }) {
  const at = events.map((e) => e.stage === "mock" && e.status === "done").lastIndexOf(true);
  return at >= 0 && isObject(events[at][key]) ? { approved: new Map(Object.entries(events[at][key])), later: events.slice(at + 1) } : null;
}

function changedSince(approved, dir, { hashes }) {
  const now = new Map(hashes(dir));
  // An approval recorded before these folders were left out names files of theirs.
  const kept = [...approved.keys()].filter((path) => !inStateFolder(path));
  const how = (path) => (!now.has(path) ? "지워짐" : approved.has(path) ? "바뀜" : "더해짐");
  return [...new Set([...kept, ...now.keys()])].filter((path) => approved.get(path) !== now.get(path)).map((path) => ({ path, how: how(path) }));
}

const reasonsIn = (events, { item }) => new Map(events.flatMap((e) => e.checklist ?? [])
  .filter((c) => c.item === item && c.ref && c.why?.trim()).map((c) => [c.ref, c.why]));

// Facts for the report only: a build that cannot be looked into still ends.
function builtFacts(dir) {
  try {
    const file = join(gatesAt(dir) || dir, "evidence.md");
    const built = buildFacts(readRun(dir), readEvents(dir).events, existsSync(file) ? evidenceLines(decodeText(readFileSync(file))) : []);
    return built ? { built } : {};
  } catch {
    return {};
  }
}

// Whether this session searched since the run began, for words that it did not (chain-facts.mjs, searched). Nothing when its
// record cannot be read or holds neither.
function searchFacts(dir) {
  const { runtime, createdAt } = readRun(dir), hand = readHand(Date.parse(createdAt), { codex: runtime === "codex", env: ownEnv(runtime) });
  const did = { ...(hand?.lfm ? { lfm: true } : {}), ...(hand?.web ? { web: true } : {}) };
  return Object.keys(did).length ? { searched: did } : {};
}

// What the ledger itself adds to a stage's end: nothing the model says can leave it out.
function endFacts(dir, event) {
  if (event.status !== "done") return {};
  if (event.stage === "research") {
    const short = lfmShort(dir);
    return { ...(short ? { lfmShort: { ...short, backs: lfmBacks(readEvents(dir).events) } } : {}), ...searchFacts(dir) };
  }
  if (event.stage === "build") return builtFacts(dir);
  if (event.stage === "qa") return readRun(dir).fillsGates && !localNotes(readEvents(dir).events).length ? { noGates: true } : {};
  if (event.stage === "interview") return { specLines: specLines(specOf(dir)), ...(readRun(dir).specForm && gapOf(dir).length ? { specGap: gapOf(dir) } : {}), ...searchFacts(dir) };
  if (event.stage === "mock") return Object.fromEntries(APPROVED.map((kind) => [kind.key, Object.fromEntries(kind.hashes(dir))]));
  if (event.stage !== "visual") return {};
  const { events } = readEvents(dir);
  return Object.fromEntries(APPROVED.flatMap((kind) => {
    const since = sinceApproval(events, kind);
    return since ? [[kind.changed, changedSince(since.approved, dir, kind)]] : [];
  }));
}

// A mock page rewritten to match what was built makes the visual verdict worthless, so the visual stage does not end
// while such a page has no reason on the checklist (`event` itself may carry it).
function checkMockPages(dir, event) {
  if (event.stage !== "visual" || event.status !== "done") return;
  const since = sinceApproval(readEvents(dir).events, MOCKS);
  if (!since) return;
  const reasons = reasonsIn([...since.later, event], MOCKS);
  const silent = changedSince(since.approved, dir, MOCKS).filter((c) => !reasons.has(c.path));
  if (!silent.length) return;
  throw new UsageError(`visual 의 done 을 기록할 수 없습니다. 승인 뒤 달라졌는데 까닭이 없는 목업: ${silent.map((c) => `${c.path}(${c.how})`).join(", ")}. `
    + "실제 결과에 맞추려고 고쳤으면 승인받은 내용으로 되돌리고 다시 찍어 판정받으십시오(차이는 결함이나 의도한 차이입니다). "
    + `목업 자체가 틀려 고쳤으면 파일마다 checklist 에 {"item": "${MOCK_ITEM}", "why": "<무엇을 왜 고쳤는지>", "ref": "${silent[0].path}"} 를 적어 다시 기록하십시오. `
    + "사용자가 고친 목업을 다시 승인했으면 mock 의 done 을 먼저 기록하십시오");
}

// The pictures' page of a mock approved with such a gap (by an older script, or after MOCK_BACKS): asked for once a pass.
function gapNow(dir, gap) {
  const { events } = readEvents(dir);
  if (!gapWords(gap) || summarize(events).current !== "visual" || events.slice(freshFrom("visual", events)).some((e) => e.stage === "visual" && e.frameBack)) return null;
  appendLine(dir, { t: new Date().toISOString(), stage: "visual", status: "note", frameBack: 1 });
  return `찍기 전에 목업을 고침. ${gapWords(gap)}. ${gap.extra.length ? "없는 글은 목업에서 지움. " : ""}${gap.hidden.length ? `${SHOW_IT}. ` : ""}기대 파일은 고치지 않음. 고친 쪽마다 visual 의 checklist 에 {"item": "${MOCK_ITEM}", "why": "<무엇을 왜 고쳤는지>", "ref": "mock/<view>.html"} 를 적고 ${thisCommand("frame", dir)} 를 다시 돌림. 고칠 수 없으면 그대로 다시 돌림`;
}

// Checklist entries for the report: the files that differed when the visual stage last ended and those that differ now,
// each with its reason or the word that none was given.
export function expectedChecklist(dir, events) {
  return APPROVED.flatMap((kind) => {
    const since = sinceApproval(events, kind);
    if (!since) return [];
    const compared = since.later.filter((e) => Array.isArray(e[kind.changed])).at(-1)?.[kind.changed] ?? [];
    const files = new Map([...compared, ...changedSince(since.approved, dir, kind)].map((c) => [c.path, c.how]));
    const reasons = reasonsIn(since.later, kind);
    return [...files].map(([path, how]) => ({ item: kind.item, ref: path,
      why: `${path} ${how}. ${reasons.has(path) ? `${kind.told}: ${reasons.get(path)}` : "까닭이 기록되지 않음"}` }));
  });
}

// A criterion the chain reworded while the plan was under review (chain-plan.mjs), one entry each however often it was
// turned: with --auto nobody else saw it. `added`: what such a run settled by itself, as a criterion of its own.
export const appendPlanChange = (dir, round, criteria, added = []) => appendLine(dir, { t: new Date().toISOString(), stage: "plan", status: "note", round, criteria, ...(added.length ? { added } : {}) });
const addedChecklist = (events) => [...new Map(events.flatMap((e) => (e.added ?? []).map((c) => [c.id, { ...c, round: e.round }]))).values()]
  .map((c) => ({ item: `계획 검토 중에 묻지 않고 새로 정한 수용 기준 ${c.id}`, ref: "02-spec.md", why: `${c.round}회차에 더함: ${oneLine(c.to, 200)}${c.why ? `. 까닭: ${oneLine(c.why, 150)}` : ""}` }));
function planChecklist(events) {
  const all = events.flatMap((e) => (e.criteria ?? []).map((c) => ({ ...c, round: e.round })));
  return [...new Set(all.map((c) => c.id))].map((id) => {
    const turns = [...new Map(all.filter((c) => c.id === id).map((c) => [c.round, c])).values()];
    const to = turns.at(-1).to;
    return { item: `계획 검토 중에 ${turns.length}번 고친 수용 기준 ${id}`, ref: "02-spec.md",
      why: `처음: ${oneLine(turns[0].from, 130)}. 지금: ${to === null ? "지움" : oneLine(to, 130)}. 까닭: ${turns.slice(-3).map((c) => `${c.round}회차 ${oneLine(c.why, 50)}`).join(", ")}` };
  });
}

// What the spec settled without being asked. The first end since the interview last began is the mark: one recorded again
// after the plan's review would take the lines that came with it for old ones.
function specItems(dir, events) {
  const text = specOf(dir);
  if (!text) return [];
  const [meta, begun] = [readRun(dir), events.map((e) => e.stage === "interview" && e.status === "started").lastIndexOf(true)];
  const end = events.slice(begun + 1).find((e) => e.stage === "interview" && e.status === "done" && e.specLines);
  const told = events.flatMap((e) => [...(e.added ?? []), ...(e.criteria ?? [])].map((c) => c.id));
  const gap = meta.specForm && end ? gapOf(dir) : [];
  return [...specChecklist(text, { form: meta.specForm === true, before: end?.specLines ?? null, told, auto: meta.auto === true }),
    ...(gap.length ? [{ item: "명세가 틀을 갖추지 못한 채 단계가 끝남", ref: "02-spec.md", why: oneLine(gap.join(". "), 480) }] : [])];
}

// What the critic seats marked as outside the request and the criteria, by each seat's latest round that had such a point.
function outsideChecklist(events) {
  const rounds = events.filter((e) => e.stage === "build" && isCritic(e));
  const latest = new Map(rounds.flatMap((e) => (e.outside ?? []).map((o) => [o.seat, e])));
  const said = [...latest].flatMap(([seat, e]) => e.outside.filter((o) => o.seat === seat).map((o) => ({ ...o, round: e.round })));
  const items = [...new Map(said.map((o) => [o.text, o])).values()].map((o) => ({ item: "critic 이 요청과 수용 기준 밖이라고 적은 지적(고치지 않음)", ref: "02-spec.md", why: `${o.seat} ${o.round}회차: ${oneLine(o.text, 300)}` }));
  const last = rounds.at(-1);
  if (!last?.onlyOutside) return items;
  const against = last.verdict.seats.filter((s) => s.verdict === "ITERATE").map((s) => s.id).join(", ");
  return [{ item: "critic 좌석이 모두 승인하지는 않은 채 검토가 끝남", ref: "02-spec.md", why: `${last.round}회차에 ${against} 이 반대함. 남은 지적은 모두 [밖] 표지임` }, ...items];
}

// What interview.mjs left in the run folder when no web page was opened (the user's --skip=research), and the assumptions
// it leaves with no source though a law or a standard may set them.
function unopenedChecklist(dir) {
  let left = {};
  try {
    left = JSON.parse(readFileSync(join(dir, ".interview.json"), "utf8"));
  } catch {
    // the web was opened, or the interview is not done
  }
  const { noWeb, unchecked = [] } = left;
  if (!noWeb) return [];
  return [{ item: "요구사항을 정하며 웹 조사를 하지 않음", ref: "02-spec.md", why: oneLine(noWeb, 200) },
    ...unchecked.map(({ text }) => ({ item: `출처를 확인하지 못한 가정: ${oneLine(text, 300)}`, ref: "02-spec.md", why: "법이나 표준이 정할 수 있는 값인데 웹을 열지 않음" }))];
}

// What the ledger itself puts before a person, ahead of the entries the chain recorded.
export const ledgerChecklist = (dir, events) => [...flagChecklist(dir, events), ...skipChecklist(events), ...openChecklist(events), ...standingChecklist(dir, events), ...readChecklist(dir), ...lfmChecklist(events), ...unopenedChecklist(dir), ...specItems(dir, events), ...aloneChecklist(events), ...planChecklist(events), ...addedChecklist(events), ...outsideChecklist(events), ...gateChecklist(events), ...reportChecklist(dir, events), ...mockChecklist(dir, events), ...expectedChecklist(dir, events)];

// ── run folder ───────────────────────────────────────────────────────────────

// Started from the home folder with git -C: Windows looks for a program in the working folder first, so a git.exe
// inside the folder worked on never runs.
export function git(cwd, args) {
  const r = spawnSync("git", ["-C", resolve(cwd), ...args], { cwd: startDir(), encoding: "utf8", maxBuffer: 1 << 26 });
  return r.status === 0 ? r.stdout.trim() : null;
}

// OMC, OMX and `omc ralph verify` keep their state by the session's folder, so a run begins only at a repository's root.
function needRepoRoot(cwd) {
  const r = spawnSync("git", ["-C", cwd, "rev-parse", "--is-inside-work-tree", "--show-prefix"], { cwd: startDir(), encoding: "utf8" });
  const [inside, prefix] = (r.stdout ?? "").split(/\r?\n/);
  if (r.status === 0 && inside === "true" && !prefix) return;
  const why = r.status === 0 && prefix ? `저장소의 하위 폴더 ${prefix}` : (r.error?.message ?? r.stderr ?? "").trim().split(/\r?\n/)[0] || "작업 트리가 아님";
  throw new UsageError(`세션 폴더가 저장소의 루트가 아니라 시작하지 않음(${why}). 코드를 고치지 말고 멈춰, 대상 저장소의 루트에서 새 세션을 열어 달라고 사용자에게 알리십시오`);
}

const pad = (n) => String(n).padStart(2, "0");

export function runId(now, rand) {
  const d = `${pad(now.getFullYear() % 100)}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  return `${d}-${pad(now.getHours())}${pad(now.getMinutes())}-${rand}`;
}

// Puts the run base into the repo's local exclude file (.git/info/exclude), never into a tracked file.
// Both paths are compared as real paths: git reports the real one (/private/var on macOS) while the base
// may come through a link (/var, a symlinked home, a Windows short name).
function addExclude(root, baseDir) {
  const rel = relative(realpathSync.native(root), realpathSync.native(baseDir)).split("\\").join("/");
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("실행 폴더가 저장소 밖이라 제외 파일에 넣지 않았습니다");
  const gitPath = git(root, ["rev-parse", "--git-path", "info/exclude"]);
  if (!gitPath) return false;
  const file = isAbsolute(gitPath) ? gitPath : join(root, gitPath);
  const line = `/${rel}/`;
  const now = existsSync(file) ? readFileSync(file, "utf8") : "";
  if (now.split(/\r?\n/).includes(line)) return true;
  mkdirSync(join(file, ".."), { recursive: true });
  appendFileSync(file, `${now && !now.endsWith("\n") ? "\n" : ""}# banker ultra-chain runs\n${line}\n`);
  return true;
}

function repoInfo(cwd) {
  const root = git(cwd, ["rev-parse", "--show-toplevel"]);
  if (!root) return { repo: null, baseCommit: null, branch: null };
  return { repo: root, baseCommit: git(root, ["rev-parse", "--verify", "-q", "HEAD"]), branch: git(root, ["rev-parse", "--abbrev-ref", "HEAD"]) };
}

// Whether git ignores the run folder; with `exclude`, a folder it does not ignore goes to .git/info/exclude.
// A failed write (a read-only .git in a sandbox) is reported in excludeError, not thrown: the run folder
// already exists and the chain can go on.
function ignoreState(root, dir, baseDir, exclude) {
  if (!root) return { ignored: null, excluded: false };
  const ignored = git(root, ["check-ignore", "-q", "--", realpathSync.native(dir)]) !== null;
  if (ignored || !exclude) return { ignored, excluded: false };
  try {
    return { ignored, excluded: addExclude(root, baseDir) };
  } catch (e) {
    return { ignored, excluded: false, excludeError: String(e.code || e.message) };
  }
}

// Folders the stages write into, made up front so a shell redirect into them never fails.
export const RUN_FOLDERS = ["mock/expected", "actual", "visual", "qa", "boxes"];

function skipOf(value) {
  const list = String(value ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const bad = list.filter((x) => !CAN_SKIP.includes(x));
  if (bad.length) throw new UsageError(`--skip 으로 건너뛸 수 있는 단계는 ${CAN_SKIP.join(", ")} 뿐입니다(받은 값 ${bad.join(", ")})`);
  return list;
}

// Creates <base>/<id>/ with run.json and an empty events.jsonl. opts: base, cwd, runtime, agents, auto, skip, flags, exclude, now, rand.
export function initRun(opts) {
  const o = { cwd: process.cwd(), runtime: null, exclude: false, now: new Date(), rand: randomBytes(2).toString("hex"), ...opts };
  if (!o.base) throw new UsageError("--base 가 필요합니다");
  if (/[\u0000-\u001F]/.test(o.base)) throw new UsageError("--base 에 제어 문자가 있습니다");
  if (o.runtime !== null && !["claude", "codex"].includes(o.runtime)) throw new UsageError("--runtime 은 claude, codex 중 하나입니다");
  const agents = agentsOf(o.agents);
  const skip = skipOf(o.skip);
  const info = repoInfo(o.cwd);
  const tree = info.repo ? treeState(info.repo, info.baseCommit) : null;
  const baseDir = resolve(o.cwd, o.base);
  const id = runId(o.now, o.rand);
  const dir = join(baseDir, id);
  if (existsSync(dir)) throw new Error(`이미 있는 실행 폴더입니다: ${dir}`);
  mkdirSync(dir, { recursive: true });
  const meta = { schema: 1, id, createdAt: o.now.toISOString(), runtime: o.runtime, gated: true, criticAnswers: true, reports: true, specForm: true, compares: true, fillsGates: true, auto: Boolean(o.auto), skip, flags: o.flags ?? {}, ...(o.asked ? { asked: o.asked } : {}), ...agents, ...info, tree };
  writeFileSync(join(dir, "run.json"), `${JSON.stringify(meta, null, 1)}\n`);
  writeFileSync(join(dir, "events.jsonl"), "");
  for (const f of RUN_FOLDERS) mkdirSync(join(dir, f), { recursive: true });
  return { dir, id, ...ignoreState(info.repo, dir, baseDir, o.exclude), todo: STAGE_IDS.map((id) => todoLine(id, meta)) };
}

export function readRun(dir) {
  const file = join(dir, "run.json");
  if (!existsSync(file)) throw new Error(`실행 폴더가 아닙니다(run.json 없음): ${dir}`);
  return JSON.parse(readFileSync(file, "utf8"));
}

// A cut-off last line (no newline) gets one before the new event, so only the cut line is lost.
function needsNewline(file) {
  if (!existsSync(file)) return false;
  const text = readFileSync(file, "utf8");
  return text.length > 0 && !text.endsWith("\n");
}

// Which session writes this run (chain-answer.mjs, readTurn). Another session's run never holds a turn.
function bindSession(dir) {
  const own = ownEnv(readRun(dir).runtime), session = own.CLAUDE_CODE_SESSION_ID || own.CODEX_THREAD_ID;
  if (!session) return;
  try {
    writeTurn(dir, { ...readTurn(dir), session, at: Date.now() });
  } catch {
    // the record itself is written: only the Stop hook goes without
  }
}

// The body of a --file goes into one stage only: `from`, its hash, stands in the event. The file itself is removed once
// recorded (spent); this also holds where that failed, or the same text came back under another name.
function checkSpent(events, { stage }, from) {
  const before = from && events.find((e) => e.from === from && e.stage !== stage);
  if (before) throw new UsageError(`--file 의 내용은 ${before.stage} 단계에 이미 기록한 것입니다. ${stage} 단계의 내용으로 새로 써서 다시 기록하십시오`);
}
function spent(file, dir) {
  if (!file || basename(file).toLowerCase() !== ".event.json" || !inFolder(file, dir)) return;
  try {
    unlinkSync(file);
  } catch {
    // held open by another program (Windows): checkSpent keeps it out of the other stages
  }
}

// `given`: { report, none, from }, the values of --report and --no-report and the hash of the --file.
export function appendEvent(dir, raw, now = new Date(), given = {}) {
  const meta = readRun(dir);
  const checked = checkEvent(raw);
  const { events } = readEvents(dir);
  const pass = events.slice(freshFrom(checked.stage, events)).filter((e) => e.stage === checked.stage);
  const taken = takeReport(dir, checked, given, pass, (why) => { throw new UsageError(why); });
  const event = { t: now.toISOString(), ...taken.event, ...given.facts };
  checkQuorum(event, meta);
  checkSpent(events, event, given.from);
  checkGate(dir, event, meta);
  checkRalph(dir, event, meta);
  checkSpec(dir, event, meta);
  checkWaiting(dir, event, meta);
  const alone = checkAlone(dir, event, meta);
  checkSpentRounds(dir, event, meta);
  if (halts(event) && !(meta && standing(dir).offers === event.stage)) for (const check of [checkRounds, checkStopped, checkEnded, checkGivenUp]) check(dir, event, meta);
  checkEarly(dir, event, meta);
  checkMockPages(dir, event);
  if (event.status === "done") checkMock(dir, event.stage);
  if (taken.body !== null) {
    mkdirSync(dirname(join(dir, event.declared.file)), { recursive: true });
    writeFileSync(join(dir, event.declared.file), taken.body);
  }
  const open = openFacts(dir, event, meta);
  return appendLine(dir, Object.assign(event, spawnFacts(dir, event, meta, open), given.from ? { from: given.from } : {}, endFacts(dir, event), skipFacts(dir, event, meta), alone, open, loopFacts(event, meta)));
}

function appendLine(dir, event) {
  const file = join(dir, "events.jsonl");
  appendFileSync(file, `${needsNewline(file) ? "\n" : ""}${JSON.stringify(event)}\n`);
  return event;
}

// Every readable line, in order. A line that is not an event (a cut-off write) is reported, not fatal.
export function readEvents(dir) {
  const file = join(dir, "events.jsonl");
  const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n") : [];
  const events = [];
  const bad = [];
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    try {
      const e = JSON.parse(line);
      if (typeof e.t !== "string" || !STAGE_IDS.includes(e.stage) || !STATUSES.includes(e.status)) throw new Error("shape");
      events.push(e);
    } catch {
      bad.push(i + 1);
    }
  });
  return { events, bad };
}

// ── summary ──────────────────────────────────────────────────────────────────

// First start and, when the stage has ended, its last end. A stage entered again (a fix loop) keeps its
// first start; it counts as ended only when its latest mark is an ending one.
function stageTimes(mine, last) {
  const first = mine.find((e) => e.status === "started") || mine.find((e) => e.status !== "note");
  const start = first ? first.t : null;
  const end = last && TERMINAL.has(last.status) ? last.t : null;
  return { start, end, ms: start && end ? Math.max(0, Date.parse(end) - Date.parse(start)) : null };
}

function lastWords(mine) {
  const said = [...mine].reverse().find((e) => e.summary || e.reason);
  if (!said) return null;
  return said.summary || said.reason;
}

// The latest verdict of the stage, with the round it came from: what a resumed run must not lose.
function lastVerdict(mine) {
  const e = [...mine].reverse().find((x) => x.verdict);
  if (!e) return null;
  return { round: e.round ?? null, by: e.verdict.by, result: e.verdict.result, blockers: e.verdict.blockers ?? [], ...(e.onlyOutside ? { onlyOutside: true } : {}) };
}

function stageSummary(stage, events) {
  const mine = events.filter((e) => e.stage === stage.id);
  const mark = mine.filter((e) => e.status !== "note").at(-1);
  // An end an earlier stage's rework has overtaken is no end: the stage is open again.
  const last = mark?.status === "done" && outdated(stage.id, events) ? { ...mark, status: "started" } : mark;
  const numbered = mine.filter((e) => e.round).map((e) => e.round);
  return { id: stage.id, label: stage.label, status: last ? last.status : "pending", ...stageTimes(mine, last),
    rounds: new Set(numbered).size, maxRound: numbered.length ? Math.max(...numbered) : 0, events: mine.length,
    summary: settledWords(lastWords(mine), events), lastVerdict: lastVerdict(mine), ...(last?.unasked ? { unasked: last.reason } : {}), ...(last?.couldGo?.uncalled?.length ? { uncalled: last.couldGo.uncalled } : {}), ...(last?.spawned ? { spawned: spawnedText(last.spawned) } : {}) };
}

const FINISHED = new Set(["done", "skipped"]);

// The run is halted only while its latest mark (not a note) is a stop or a failure: resuming an earlier
// stage afterwards (--from) makes it run again.
function haltedStage(events, stages) {
  const last = events.filter((e) => e.status !== "note").at(-1);
  if (!last || (last.status !== "stopped" && last.status !== "failed")) return null;
  return stages.find((s) => s.id === last.stage);
}

// overall: stopped or failed while the latest mark is one, done when every stage is done or skipped, else
// running. current: the stage to resume from; the halted stage, else the first started stage in chain
// order, else the first stage not done or skipped (one that stopped earlier included).
export function summarize(events) {
  const stages = STAGES.map((s) => stageSummary(s, events));
  const halted = haltedStage(events, stages);
  const current = halted || stages.find((s) => s.status === "started") || stages.find((s) => !FINISHED.has(s.status));
  let overall = "running";
  if (halted) overall = halted.status;
  else if (!current) overall = "done";
  return { overall, current: current ? current.id : null, stages };
}

// ── boxes.mjs report ─────────────────────────────────────────────────────────

const NOT_RUN = new Set([127, 9009, 97]);

function boxStatus(b, s) {
  if (b.stopped) return ["unverified", "중단됨"];
  if (!b.reachable) return ["unverified", b.error ? `접속 실패: ${b.error}` : "접속 실패"];
  if (b.timedOut) return ["fail", "시간 초과"];
  if (NOT_RUN.has(b.exit)) return ["unverified", `시험이 돌지 못함(종료 코드 ${b.exit})`];
  if (b.noTests) return ["unverified", "시험 0건"];
  return tapStatus(b, s);
}

// The TAP count outranks a zero exit: failures are failures, and a run where every test was skipped proved
// nothing on that box.
function tapStatus(b, s) {
  if (s.fail > 0) return ["fail", `시험 실패 ${s.fail}건`];
  if (b.exit !== 0) return ["fail", `종료 코드 ${b.exit}`];
  if (Number.isInteger(s.tests) && s.tests > 0 && s.pass === 0) return ["unverified", "시험이 모두 건너뜀"];
  return ["pass", ""];
}

// The log link survives only when the log lies inside the run folder (boxes.mjs run --out <run>/...).
function boxLog(b, dir) {
  if (typeof b.log !== "string" || !b.log) return null;
  return runPath(relative(dir, resolve(b.log)).split("\\").join("/"));
}

// A box that never answered has nothing to clean up, so only a reachable one can report a failed cleanup.
const cleanupNote = (b) => ((b.reachable || b.stopped) && b.cleaned === false ? "박스 정리 실패" : "");

function boxEntry(b, dir) {
  const s = isObject(b.summary) ? b.summary : {};
  const [status, why] = boxStatus(b, s);
  const failures = Array.isArray(s.failures) ? s.failures.slice(0, 5).map(String) : [];
  const notes = [why, cleanupNote(b), ...failures].filter(Boolean);
  const entry = { where: `box:${String(b.name).slice(0, 90)}`, os: ["linux", "darwin", "win32"].includes(b.os) ? b.os : "other", status };
  for (const k of ["tests", "pass", "fail", "skipped"]) if (Number.isInteger(s[k]) && s[k] >= 0) entry[k] = s[k];
  if (notes.length) entry.note = notes.join("; ").slice(0, 500);
  const log = boxLog(b, dir);
  if (log) entry.log = log;
  return entry;
}

// One tests[] entry per box of a `boxes.mjs run` report.
export function boxesToTests(report, dir) {
  if (!isObject(report) || !Array.isArray(report.boxes)) throw new UsageError("boxes.mjs run 의 출력 JSON 이 아닙니다(boxes 배열 없음)");
  return report.boxes.slice(0, 60).map((b) => boxEntry(isObject(b) ? b : {}, dir));
}

// ── gate-evidence.mjs records ────────────────────────────────────────────────

// ralph-qa's gate-evidence.mjs writes one JSON line per gate run into <g>/evidence.md. Only `observed` lines
// (the runner ran the command and saw its exit) become tests; `reported` lines (what a model said) never do.
const GATE_STATUS = { pass: "pass", fail: "fail", timeout: "fail", misleading: "unverified" };
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const hostOs = () => (["linux", "darwin", "win32"].includes(process.platform) ? process.platform : "other");

function evidenceLines(text) {
  return String(text).split(/\r?\n/).filter((l) => l.trim()).map((l) => {
    try {
      return JSON.parse(l);
    } catch {
      return null;
    }
  }).filter(isObject);
}

// The last observed record of each gate in iteration `iter`, the baseline records (iteration 0) and how many
// reported lines that iteration had.
export function observedOf(text, iter) {
  const recs = evidenceLines(text);
  const last = new Map();
  for (const r of recs) if (r.kind === "observed" && r.iter === iter && typeof r.id === "string") last.set(r.id, r);
  return { records: [...last.values()], base: recs.filter((r) => r.kind === "observed" && r.iter === 0),
    reported: recs.filter((r) => r.kind === "reported" && r.iter === iter).length };
}

// The recorded output file as it is now: its text when its sha256 is the recorded one, else why not. Only a file
// right in the gate folder (the folder of evidence.md, where gate-evidence.mjs writes them), so the shared view never
// carries a file from elsewhere a record names.
const inFolder = (p, dir) => {
  try {
    return realpathSync.native(dirname(resolve(p))) === realpathSync.native(dir);
  } catch {
    return false;
  }
};
function outputOf(rec, gateDir) {
  if (!inFolder(String(rec.output), gateDir)) return { why: "출력 파일이 게이트 기록 폴더 밖" };
  try {
    const buf = readFileSync(String(rec.output));
    return sha256(buf) === rec.outputSha256 ? { text: decodeText(buf) } : { why: "출력 파일 sha256 이 기록과 다름" };
  } catch {
    return { why: "출력 파일을 읽지 못함" };
  }
}

// A failure the baseline had with the same command and signature (gate-evidence.mjs's own rule).
const sameAsBaseline = (rec, base) => base.some((b) => b.id === rec.id && b.verdict !== "pass" && b.cmd === rec.cmd
  && typeof b.signature === "string" && b.signature === rec.signature);

export function gateToTest(rec, out, baseline, log) {
  const status = out.why ? "unverified" : GATE_STATUS[rec.verdict] ?? "unverified";
  const ended = rec.timedOut ? "시간 초과" : rec.exit === null || rec.exit === undefined ? `신호 ${rec.signal}` : `종료 ${rec.exit}`;
  const notes = [`${rec.verdict}${rec.why ? `(${rec.why})` : ""}`, `${String(rec.cmd).slice(0, 200)} ${ended}`,
    baseline ? "기준선과 같은 실패" : "", out.why ?? ""].filter(Boolean);
  return { where: `local:${rec.id}`.slice(0, 100), os: hostOs(), status, ...tallyOf(rec, out), note: notes.join("; ").slice(0, 500), log };
}

// The counts node:test prints at its end (`# pass 5`, `ℹ pass 5`), added up over the runs of one command; none where there
// are none, and none from a Codex sandbox that lost the pipes of the test files and counted the files.
function tallyOf(rec, out) {
  if (!out.text || rec.pipesLost) return {};
  const said = [...out.text.replace(/\u001B\[[\d;]*m/g, "").matchAll(/^(?:#|ℹ) (tests|pass|fail|skipped) (\d{1,7})\s*$/gm)];
  const sums = {};
  for (const [, key, n] of said) sums[key] = (sums[key] ?? 0) + Number(n);
  return ["tests", "pass", "fail"].every((k) => k in sums) ? sums : {};
}

export const fenceFor = (text) => "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));

// The view qa/local-r<k>.md: every record's facts and its output, so the log can be read without the runner.
function gateView(round, entries) {
  const parts = [`# 로컬 게이트 r${round} (gate-evidence.mjs 의 observed 기록, 반복 ${round})`, ""];
  for (const { rec, out, test } of entries) {
    const body = out.text ?? `(${out.why})`;
    const fence = fenceFor(body);
    parts.push(`## ${rec.id}: ${test.status}`, "", `- ${test.note}`, `- 폴더: ${rec.cwd}`, `- 출력: ${rec.output}`,
      `- 출력 sha256: ${rec.outputSha256}`, `- 작업 트리 지문: ${rec.fingerprint}`, "", fence, body.trimEnd(), fence, "");
  }
  return parts.join("\n");
}

// One tests[] entry per gate of iteration `round` from <g>/evidence.md, and the view they link to.
export function gatesToTests(text, round, dir, gateDir) {
  const { records, base, reported } = observedOf(text, round);
  if (!records.length) throw new UsageError(`반복 ${round} 의 observed 기록이 없습니다(reported ${reported}건은 받지 않음)`);
  const log = `qa/local-r${round}.md`;
  const entries = records.slice(0, 60).map((rec) => {
    const out = outputOf(rec, gateDir);
    return { rec, out, test: gateToTest(rec, out, sameAsBaseline(rec, base), log) };
  });
  mkdirSync(join(dir, "qa"), { recursive: true });
  writeFileSync(join(dir, log), gateView(round, entries));
  return { tests: entries.map((e) => e.test), reported, baseline: entries.filter((e) => e.test.note.includes("기준선과 같은 실패")).length };
}

// The record of the gates of one iteration, for the `gates` command and for fillGates.
function gatesNote(dir, stage, file, round) {
  let text;
  try {
    text = decodeText(readFileSync(file));
  } catch (e) {
    throw new Error(`게이트 기록을 읽지 못했습니다(${file}): ${e.message}`);
  }
  const { tests, reported, baseline } = gatesToTests(text, round, dir, dirname(resolve(file)));
  const count = (s) => tests.filter((t) => t.status === s).length;
  const summary = `로컬 게이트 ${tests.length}개: 통과 ${count("pass")}, 실패 ${count("fail")}, 미검증 ${count("unverified")}`
    + `, 기준선과 같은 실패 ${baseline}, 받지 않은 reported ${reported}건`;
  return { stage, status: "note", round, summary, tests, artifacts: [{ label: `로컬 게이트 r${round}`, path: `qa/local-r${round}.md` }] };
}

// The first line of 05-baseline.md: the folder of the gate records, or "".
function gatesAt(dir) {
  const at = hasFile(dir, "05-baseline.md") ? slashed(readFileSync(join(dir, "05-baseline.md"), "utf8").split(/\r?\n/)[0].replaceAll("`", "").trim()) : "";
  return isAbsolute(at) ? at : "";
}
const isLocal = (t) => t.where.startsWith("local:");
const localNotes = (events) => events.slice(freshFrom("qa", events)).filter((e) => e.stage === "qa" && e.tests?.some(isLocal));

// ralph-qa's approval and the stage's end want the gates it read. One run ran them again after a fix and recorded only the
// verdict, so the last answer showed the round before the fix. What the runner kept and the ledger lacks is taken from
// evidence.md; with neither, GATE_BACKS times the one command is asked for, then a person is told (gateChecklist).
const GATE_BACKS = 2;
function lastGates(dir, events) {
  const file = join(gatesAt(dir) || dir, "evidence.md");
  const begun = Date.parse(events.slice(freshFrom("qa", events)).find((e) => e.stage === "qa")?.t);
  if (!gatesAt(dir) || !existsSync(file)) return null;
  const ran = evidenceLines(decodeText(readFileSync(file))).filter((r) => r.kind === "observed" && r.iter >= 1 && r.iter <= 99 && Date.parse(r.endedAt) >= begun);
  const last = ran.at(-1);
  return last ? { file, round: last.iter, at: Date.parse(last.endedAt) } : null;
}
function fillGates(dir, event) {
  const [meta, { events }] = [readRun(dir), readEvents(dir)];
  const approves = event.verdict?.by === "ralph-qa" && event.verdict.result === "APPROVE";
  if (!meta.fillsGates || !(event.status === "done" || approves)) return;
  const [last, noted] = [lastGates(dir, events), localNotes(events).at(-1)];
  if (last && !(Date.parse(noted?.t) >= last.at)) {
    appendEvent(dir, gatesNote(dir, "qa", last.file, last.round));
    return;
  }
  const nth = events.slice(freshFrom("qa", events)).filter((e) => e.gateBack).length + 1;
  if (noted || nth > GATE_BACKS) return;
  appendLine(dir, { t: new Date().toISOString(), stage: "qa", status: "note", gateBack: nth });
  throw new UsageError(`qa 의 ${approves ? "ralph-qa APPROVE" : "done"} 를 아직 기록하지 않았습니다. 이 머신에서 돌린 게이트의 기록이 이 단계에 없습니다(이 까닭으로 돌려보내는 것은 많아야 ${GATE_BACKS}번, 지금 ${nth}번째).\n[지금 할 일] 05-baseline.md 의 게이트마다 ${gateRun(dir, meta, event.round ?? 1)}. 그다음 같은 기록을 다시 함`);
}
const gateChecklist = (events) => (events.filter((e) => e.stage === "qa" && e.status === "done").at(-1)?.noGates
  ? [{ item: "이 머신에서 돌린 시험의 기록이 없음", ref: "05-baseline.md", why: "OS 시험과 합의 검증 단계가 끝날 때까지 로컬 게이트의 기록(evidence.md 의 observed)을 받지 못함" }] : []);

// ── command line ─────────────────────────────────────────────────────────────

const FLAGS = new Set(["--base", "--runtime", "--agents", "--stage", "--status", "--file", "--round", "--summary", "--reason", "--unverified", "--why", "--skip", "--report", "--no-report", "--ask"]);
const SWITCHES = new Set(["--exclude", "--auto"]);

export function parseArgs(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const eq = a.indexOf("=");
    const key = a.startsWith("--") && eq > 0 ? a.slice(0, eq) : a;
    if (SWITCHES.has(a)) o[a.slice(2)] = true;
    else if (FLAGS.has(key)) {
      const value = eq > 0 && a.startsWith("--") ? a.slice(eq + 1) : argv[++i];
      if (value === undefined) throw new UsageError(`${key} 에 값이 없습니다`);
      o[key.slice(2)] = value;
    } else if (a.startsWith("--")) throw new UsageError(`모르는 옵션 ${a}`);
    else o._.push(a);
  }
  return o;
}

// init's own words and every flag of the skill (its argument-hint), as `--key=value` or `--key value`. A seat's model may
// be left out, so the word after `--codex` is one only when it looks like a model (a digit or a slash in it): the task
// may stand there. Words that are no option are the task's and are left alone.
const INIT_VALUES = ["base", "runtime", "agents", "skip", "run", "from", "boxes", "max", "said"];
export const SKILL_FLAGS = ["agents", "skip", "run", "from", "auto", ...Object.keys(KEPT)].map((k) => `--${k}`);
const MODEL_LIKE = /^(?=.*[\d/])[A-Za-z][\w./:-]*$/;

function valueFor(key, given, rest) {
  if (given !== undefined) return given;
  if (SEAT_FLAGS.includes(key)) return MODEL_LIKE.test(rest[0] ?? "") ? rest.shift() : true;
  if (rest[0] === undefined || rest[0].startsWith("--")) throw new UsageError(`--${key} 에 값이 없습니다${KEPT[key] ? `. 맞는 꼴: ${KEPT[key].want}` : ""}`);
  return rest.shift();
}
function switchOn(key, given) {
  if (given === undefined || given === "true") return true;
  if (given === "false") return false;
  throw new UsageError(`--${key} 에는 값을 주지 않습니다(받은 값 ${given})`);
}
function parseInit(argv) {
  const o = { flags: {}, unknown: [] };
  const rest = [...argv];
  while (rest.length) {
    const arg = rest.shift();
    const [, key, given] = /^--([^=]+)(?:=([^]*))?$/.exec(arg) ?? [];
    if (!key) continue;
    if (SWITCHES.has(`--${key}`)) o[key] = switchOn(key, given);
    else if (INIT_VALUES.includes(key) || SEAT_FLAGS.includes(key)) keepValue(o, key, valueFor(key, given, rest));
    else o.unknown.push(arg);
  }
  return o;
}
function keepValue(o, key, value) {
  if (!KEPT[key]) { o[key] = value; return; }
  o.flags[key] = KEPT[key].read(value);
  if (o.flags[key] === undefined) throw new UsageError(`${word(key, value)} 의 값이 맞지 않습니다. 맞는 꼴: ${KEPT[key].want}. 잘못 옮긴 것이면 고쳐 다시 부르고, 사용자가 준 값 그대로면 이 까닭을 알리고 멈추십시오`);
}

// What init cannot do as asked, but the session can put right by itself: the refusal ends with that one thing. A refusal
// without this line (not the root of a repository, a value only the user can change) is the one to stop at.
const redo = (why, todo) => { throw new UsageError(`${why}\n[지금 할 일] ${todo}`); };
const thisScript = () => `node "${slashed(fileURLToPath(import.meta.url))}"`;

function checkInit(o) {
  if (o.run !== undefined || o.from !== undefined) resumeInstead(o);
  if (!o.base) redo("--base 가 필요합니다", '"시작" 절의 명령대로 --base 와 --runtime 을 넣어 다시 부름(Claude Code 는 --base .omc/ultra-chain --runtime claude, Codex 는 --base .omx/ultra-chain --runtime codex)');
  if (!o.unknown.length) return;
  redo(`모르는 옵션 ${o.unknown.join(" ")}. 이 스킬이 받는 플래그: ${SKILL_FLAGS.join(", ")}`,
    `멈추지 않고 그 옵션만 빼고 다시 부름(이 스킬의 플래그를 잘못 적은 것이면 빼지 않고 고침). 뺀 것은 사용자에게 알림: ${initCommand(o)}`);
}
function initCommand(o) {
  const own = ["runtime", "agents", "skip"].filter((k) => o[k] !== undefined && o[k] !== "").map((k) => word(k, o[k]));
  const args = [`--base "${o.base}"`, ...own, ...["exclude", "auto"].filter((k) => o[k]).map((k) => `--${k}`), ...Object.entries(o.flags).map(([k, v]) => word(k, v))];
  return `\`${thisScript()} init ${args.join(" ")}\``;
}

// The flags held against the user's own words (chain-said.mjs): { loose, unread } for run.json. One that is not there is sent
// back with the call as they gave it. The same call with --said, their words for it, is taken, and the report shows them. A
// quote that is not theirs is told as that, but never lets `--auto` in: with it nobody approves anything.
const BY_DEFAULT = { agents: AGENTS_DEFAULT, max: 5, boxes: "all" };
function checkSaid(o) {
  const read = (key, v) => (key === "agents" ? Number(v) : KEPT[key]?.read(v));
  const given = { skip: skipOf(o.skip), auto: o.auto, agents: o.agents === undefined ? undefined : Number(o.agents), ...o.flags };
  const words = wordsOf(o), flagOf = ({ key, value }) => word(key, value);
  if (!words) {
    const all = unsaid({ call: "" }, given, read).map(flagOf).join(" ");
    return all ? { unread: all } : {};
  }
  const loose = unsaid(words, given, read).filter((f) => f.own !== undefined || BY_DEFAULT[f.key] !== f.value);
  if (!loose.length) return {};
  const quoted = o.said && saidSo(words, o.said), said = oneLine(o.said ?? "", 300);
  if (!said || (!quoted && loose.some((f) => f.key === "auto"))) sendFlagsBack(o, loose, { words, said });
  return { loose: loose.map((f) => ({ flag: flagOf(f), ...(quoted ? { said } : { given: said }) })) };
}
function sendFlagsBack(o, loose, { words, said }) {
  const theirs = { ...o, flags: { ...o.flags } };
  for (const { key, own, value } of loose) {
    if (key === "skip") theirs.skip = skipOf(o.skip).filter((s) => !value.split(",").includes(s)).join(",");
    else if (SEAT_FLAGS.includes(key)) theirs.flags[key] = own === undefined || MODEL_LIKE.test(own) ? own : true;
    else (KEPT[key] ? theirs.flags : theirs)[key] = own === true ? undefined : own;
  }
  theirs.flags = Object.fromEntries(Object.entries(theirs.flags).filter(([, v]) => v !== undefined));
  const names = loose.map(({ key, value }) => word(key, value)).join(" ");
  redo(`사용자의 말에 없는 플래그입니다: ${names}${said ? `. --said 의 "${said}" 도 사용자의 말에 그대로 있지 않습니다` : ""}. 이 스킬을 부른 사용자의 말: "${oneLine(words.call, 300)}"`,
    `사용자가 준 플래그로 다시 부름: ${initCommand(theirs)}. task.md 의 첫 줄도 사용자가 준 그대로 씀. 작업이 작거나 CLI 라는 것은 단계를 뺄 까닭이 아님. `
    + `사용자가 플래그가 아니라 말로 ${names} 을 청했을 때만, 처음 명령에 --said "<그 말을 글자 그대로>" 를 더함(보고에 그 말이 실림)`);
}

// --run and --from belong to a resume, which begins with `show`: a second run is not made.
function resumeInstead({ run, from, base }) {
  if (from !== undefined && !STAGE_IDS.slice(1).includes(from)) throw new UsageError(`--from 은 단계 이름입니다(${STAGE_IDS.slice(1).join(", ")}). 받은 값 ${from}`);
  if (run !== undefined && existsSync(join(run, "run.json"))) {
    const begin = from ? ` 다음에 ${ledgerCommand(run, from, "started")}\` 를 돌림.` : "";
    redo("--run 은 이어 하기라 init 으로 새 실행을 만들지 않습니다", `\`${thisScript()} show "${slashed(resolve(run))}"\` 를 돌림.${begin} 마지막 출력의 now 를 이어서 함(SKILL.md 의 "이어 하기" 절)`);
  }
  const why = run === undefined ? "--from 에는 --run=<실행 폴더> 가 함께 있어야 합니다" : `--run 이 실행 폴더가 아닙니다(run.json 없음): ${run}`;
  const known = base && existsSync(base) ? readdirSync(base).filter((name) => existsSync(join(base, name, "run.json"))).sort().slice(-3).reverse() : [];
  if (!known.length) throw new UsageError(`${why}. 이어 할 실행 폴더를 찾지 못했으니 사용자에게 알리고 멈추십시오`);
  redo(why, `이어 하기 메모나 요약에서 실행 폴더를 찾아 \`${thisScript()} show "<실행 폴더>"\` 를 돌림. 최근 실행: ${known.map((name) => slashed(resolve(base, name))).join(", ")}`);
}

// Text of a JSON file whatever wrote it: a UTF-8 BOM is dropped, and UTF-16 (Windows PowerShell 5.1's `>`)
// is decoded.
export function decodeText(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString("utf16le");
  if (buf[0] === 0xfe && buf[1] === 0xff) return Buffer.from(buf.subarray(2)).swap16().toString("utf16le");
  const text = buf.toString("utf8");
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function readJson(file) {
  try {
    return JSON.parse(decodeText(readFileSync(file)));
  } catch (e) {
    if (e.code === "ENOENT" && basename(file) === ".event.json") throw new Error(`${file} 이 없습니다. 기록에 쓴 파일은 스크립트가 지우니, 이번 기록의 내용으로 새로 쓴 뒤 다시 돌리십시오`);
    throw new Error(`JSON 파일을 읽지 못했습니다(${file}): ${e.message}`);
  }
}

// The event file gives the body; flags may add the plain fields but never contradict the file.
function eventFrom(o) {
  const body = o.file ? readJson(o.file) : {};
  if (!isObject(body)) throw new UsageError("--file 의 JSON 은 객체여야 합니다");
  const { stage: _s, status: _t, round: _r, ...said } = body;
  const from = Object.keys(said).length ? sha256(JSON.stringify(said)).slice(0, 16) : undefined;
  const flags = { stage: o.stage, status: o.status, summary: o.summary, reason: o.reason, round: o.round && Number(o.round) };
  for (const [k, v] of Object.entries(flags)) {
    if (v === undefined) continue;
    if (body[k] !== undefined && body[k] !== v) throw new UsageError(`--${k} 와 --file 의 ${k} 가 다릅니다`);
    body[k] = v;
  }
  return { body, from };
}

function runDir(o) {
  if (o._.length !== 2) throw new UsageError("실행 폴더 하나를 주십시오");
  return resolve(o._[1]);
}

// --unverified <box,...>: boxes whose logs show the tests never really ran (no TAP count to tell), recorded as
// unverified with --why from the start, since the ledger only appends.
export function markUnverified(tests, names, why) {
  if (names === undefined) return tests;
  if (!why || NOTHING.test(why)) throw new UsageError("--unverified 에는 --why <이유> 가 함께 필요합니다");
  const wanted = new Set(String(names).split(",").map((x) => x.trim()).filter(Boolean));
  const known = new Set(tests.map((t) => t.where.replace(/^box:/, "")));
  const unknown = [...wanted].filter((n) => !known.has(n));
  if (unknown.length) throw new UsageError(`보고서에 없는 박스: ${unknown.join(", ")}`);
  return tests.map((t) => (wanted.has(t.where.replace(/^box:/, ""))
    ? { ...t, status: "unverified", note: [why, t.note].filter(Boolean).join("; ").slice(0, 500) } : t));
}

// The line the chain says as a stage starts, ends or records a round, and adds to its resume memo:
// `[ultra-chain] 3/9 합의 계획: ralph-qa ITERATE 2회차`. A record command hands it back as `progress`, so
// saying it needs no words of the model's own.
const PROGRESS_WORD = { started: "시작", done: "끝", failed: "실패", skipped: "건너뜀", stopped: "멈춤", note: "기록" };

// A stage it does not know keeps its own name; a verdict on an end that is not a plain note keeps the
// end's word before it; the line stays one line.
export function progressLine(e) {
  const i = STAGES.findIndex((s) => s.id === e.stage);
  const where = i >= 0 ? `${i}/${STAGES.length - 1} ${STAGES[i].label}` : `?/${STAGES.length - 1} ${e.stage}`;
  const word = PROGRESS_WORD[e.status] ?? String(e.status);
  const verdict = e.verdict ? `${e.verdict.by} ${e.verdict.result}` : "";
  const what = !verdict ? word : e.status === "note" ? verdict : `${word}, ${verdict}`;
  const round = Number.isInteger(e.round) ? ` ${e.round}회차` : "";
  return `[ultra-chain] ${where}: ${what}${round}`.replace(/\s+/g, " ");
}

// Handed back as a stage starts: in a long session the rule read at the top is forgotten, and one command wrote the
// whole plan before the interview's end was recorded. The last stage has no stage after it.
export function orderLine(e) {
  const after = e.status === "started" ? STAGES[STAGE_IDS.indexOf(e.stage) + 1] : null;
  return after ? `지금은 이 단계의 산출물만 쓴다. 다음 단계(${after.label})의 산출물은 이 단계의 끝과 다음 단계의 started 를 기록한 뒤 따로 낸 명령으로 쓴다` : null;
}

// A branch made during the preflight, after `init`, is the one the run works on.
function keepBranch(dir) {
  const meta = readRun(dir);
  if (!meta.repo) return;
  const { baseCommit, branch } = repoInfo(meta.repo);
  if (branch && (branch !== meta.branch || baseCommit !== meta.baseCommit)) writeFileSync(join(dir, "run.json"), `${JSON.stringify({ ...meta, baseCommit, branch }, null, 1)}\n`);
}

const record = (dir, raw, file, given) => {
  const { event, notes, facts } = settled(dir, raw, file);
  if (event.stage === "qa") fillGates(dir, event);
  const { declared, from, specLines: _lines, outside: _points, ...e } = appendEvent(dir, event, undefined, { ...given, facts });
  spent(file, dir);
  bindSession(dir);
  if (e.stage === "preflight" && e.status === "done") keepBranch(dir);
  const order = orderLine(e);
  // The plan's agreement changes the way back: the next inner skill is ralph-qa.
  const agreed = e.stage === "plan" && GATES.plan.approvals[0].includes(e.verdict?.by) && e.verdict.result === "APPROVE" && e.status === "note";
  const handoff = e.status === "started" || agreed ? handoffLine(dir, readRun(dir), e.stage) : null;
  return { now: nowLine(dir), ...e, ...(declared ? { reportFile: declared.file } : {}), progress: progressLine(e), ...(notes.length ? { seatNotes: notes } : {}), ...(order ? { order } : {}), next: nextStep(dir), ...(handoff ? { handoff } : {}) };
};

const COMMANDS = {
  init: ({ argv }) => {
    needRepoRoot(process.cwd());
    const o = parseInit(argv);
    checkInit(o);
    const asked = checkSaid(o);
    const made = initRun({ base: o.base, runtime: o.runtime ?? null, agents: o.agents, auto: o.auto, skip: o.skip, flags: o.flags, asked, exclude: Boolean(o.exclude) });
    appendEvent(made.dir, { stage: "preflight", status: "started" });
    bindSession(made.dir);
    const { id: run, ...rest } = made;
    return { now: nowLine(made.dir), run, ...rest };
  },
  event: (o) => {
    const dir = runDir(o);
    const { body, from } = eventFrom(o);
    if (readRun(dir).compares && Array.isArray(body.tests) && body.tests.some((t) => String(t?.where).startsWith("compare:"))) {
      throw new UsageError(`compare: 결과는 손으로 기록하지 않습니다.\n[지금 할 일] 실제 출력을 actual/ 에 둔 뒤 ${compareCommand(dir)} 를 돌리고(이미 돌렸으면 다시 하지 않음), 파일의 tests 에서 compare: 줄을 빼고 같은 명령을 다시 돌림`);
    }
    return record(dir, body, o.file, { report: o.report, none: o["no-report"], from });
  },
  boxes: (o) => {
    const dir = runDir(o);
    if (!o.file) throw new UsageError("--file <boxes.mjs run 출력 JSON> 이 필요합니다");
    const report = readJson(o.file);
    const tests = markUnverified(boxesToTests(report, dir), o.unverified, o.why);
    const count = (s) => tests.filter((t) => t.status === s).length;
    const untracked = Number.isInteger(report.untracked) ? `, 보내지 않은 새 파일 ${report.untracked}개` : "";
    const summary = `박스 ${tests.length}대: 통과 ${count("pass")}, 실패 ${count("fail")}, 미검증 ${count("unverified")}${untracked}`;
    return record(dir, { stage: o.stage ?? "qa", status: "note", summary, tests, ...(o.round ? { round: Number(o.round) } : {}) });
  },
  gates: (o) => {
    const dir = runDir(o);
    if (!o.file || !o.round) throw new UsageError("--file <gate-evidence 의 evidence.md> 와 --round <k> 가 필요합니다");
    const round = Number(o.round);
    if (!Number.isInteger(round) || round < 1 || round > 99) throw new UsageError("--round 는 1~99 정수입니다");
    return record(dir, gatesNote(dir, o.stage ?? "qa", o.file, round));
  },
  compare: (o) => {
    const dir = runDir(o);
    const files = toCompare(dir);
    if (!files.length) throw new UsageError("mock/expected 에 기대 파일이 없어 대조할 것이 없습니다. 캡처와 판정자로 넘어가십시오");
    const { lines, cases } = compareExpected(dir, files);
    const qa = Math.max(0, ...readEvents(dir).events.filter((e) => e.stage === "qa" && e.round).map((e) => e.round));
    const log = `visual/compare-r${qa || 1}.md`;
    mkdirSync(join(dir, "visual"), { recursive: true });
    writeFileSync(join(dir, log), `${lines.join("\n")}\n`);
    const whole = { name: "mock/expected", files: lines.length, same: cases.reduce((n, c) => n + c.same, 0) };
    const tests = (cases.length > RECORDS.tests.max ? [whole] : cases).map((c) => ({ where: `compare:${c.name}`.slice(0, 100), os: hostOs(), status: c.same === c.files ? "pass" : "fail", tests: c.files, pass: c.same, fail: c.files - c.same, log }));
    const summary = `기대 출력 대조 ${whole.files}개: 같음 ${whole.same}, 다름 ${whole.files - whole.same}`;
    return { ...record(dir, { stage: "visual", status: "note", summary, tests, ...(qa ? { round: qa } : {}) }), lines };
  },
  // Made anew each time: after a fix the output differs.
  frame: (o) => {
    const dir = runDir(o);
    const { frames, others, notShown, hidden, extra } = framesOf(dir, toCompare(dir), decodeText);
    if (!frames.length) throw new UsageError(`mock/ 의 어느 쪽에도 mock/expected/ 의 글이 그대로 있지 않아 만들 것이 없습니다.\n[지금 할 일] ${nowLine(dir)}`);
    writeFrames(dir, frames);
    return { now: gapNow(dir, { extra, hidden }) ?? nowLine(dir), frames: frames.map(({ view, shown, changed }) => ({ page: `actual/${view}.html`, shown, changed })), others, notShown, extra };
  },
  wait: (o) => {
    const dir = runDir(o);
    const ask = oneLine(o.ask ?? "", 300);
    const { overall, current } = summarize(readEvents(dir).events);
    if (!ask) throw new UsageError('--ask "<물은 것>" 이 필요합니다');
    if (overall !== "running") throw new UsageError("진행 중인 실행이 아니라 기다림을 기록하지 않습니다");
    if (readRun(dir).auto) throw new UsageError(`--auto 실행은 사용자의 답을 기다리지 않습니다. 보수적 가정으로 정해 이어 합니다.\n[지금 할 일] ${nowLine(dir)}`);
    checkMock(dir, current);
    const event = appendLine(dir, { t: new Date().toISOString(), stage: current, status: "note", wait: ask });
    bindSession(dir);
    return { now: "같은 물음을 마지막 글로 보내고 턴을 끝냄. 답을 받으면 show 의 now 를 이어서 함", ...event };
  },
  // show is the first command of a resume and after an inner skill's end, so it says what comes next. It also re-makes the stage folders an older run may lack.
  show: (o) => {
    const dir = runDir(o);
    const meta = readRun(dir);
    const { id, agents = null, agentsSource = null, auto = false } = meta;
    for (const f of RUN_FOLDERS) mkdirSync(join(dir, f), { recursive: true });
    const { events, bad } = readEvents(dir);
    const sum = summarize(events);
    const open = sum.overall === "running" && sum.stages.some((s) => s.id === sum.current && s.status === "started");
    const handoff = open ? handoffLine(dir, meta, sum.current) : null;
    const shown = { now: nowLine(dir), run: id, dir, agents, agentsSource, auto, headline: headline(sum), next: nextStep(dir), ...(handoff ? { handoff } : {}), ...sum, bad };
    if (open && sum.current === "research" && onlyLfm(missingOf(dir, "research", events))) countBack(dir, events);
    return shown;
  },
};

// `now` in short for the end of the output: its own words from the thing to do on, whole sentences up to AGAIN_MAX characters and
// at least up to its first command. A sentence ends outside backquotes, quotes and braces, so no command or JSON is cut.
const AGAIN_MAX = 400;
export function nowAgain(now) {
  const text = now.slice(Math.max(0, now.search(/(?:지금|먼저) 할 일 하나: /)));
  const ends = [...text.matchAll(/\.(?= )/g)].map((m) => m.index + 1).filter((i) => {
    const before = text.slice(0, i), count = (ch) => before.split(ch).length - 1;
    return count("`") % 2 === 0 && count('"') % 2 === 0 && count("{") === count("}");
  });
  const command = text.includes("`") ? ends.findIndex((i) => text.slice(0, i).includes("`")) : 0;
  if (text.length <= AGAIN_MAX || command < 0 || !ends.length) return text;
  const end = Math.max(ends[command], ...ends.filter((i) => i <= AGAIN_MAX));
  return `${text.slice(0, end)} (줄인 글. 전문은 맨 앞의 now)`;
}

export function main(argv, out = process.stdout, err = process.stderr) {
  try {
    const o = argv[0] === "init" ? { _: ["init"], argv: argv.slice(1) } : parseArgs(argv);
    const run = COMMANDS[o._[0]];
    if (!run) throw new UsageError("명령은 init, event, boxes, gates, compare, frame, wait, show 중 하나입니다");
    const said = run(o);
    out.write(`${JSON.stringify({ ...said, nowAgain: nowAgain(said.now) }, null, 1)}\n`);
    return 0;
  } catch (e) {
    err.write(`chain-ledger: ${e.message}\n`);
    return e instanceof UsageError ? 2 : 1;
  }
}

// Run as a command, also when reached through a symlinked path: Node resolves
// symlinks for import.meta.url but not for process.argv[1].
const invokedDirectly = () => {
  // a path realpath cannot read is compared as given (resolve): answering false made the command exit 0 doing nothing.
  const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
  return Boolean(process.argv[1]) && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url));
};

if (invokedDirectly()) process.exitCode = main(process.argv.slice(2));
