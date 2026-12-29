#!/usr/bin/env node
// chain-stop: Claude Code's Stop hook of /banker:ultra-chain (the `hooks:` of its SKILL.md, so it runs only in a session
// that called the skill). Runs ended in the middle of a stage with "next I will ..." as their last words, whatever the
// text said: while a run this session records is going on, the turn does not end, and the reason is the ledger's `now`. A run
// that stands still gets another way on each time, and in the end the way to stop with its headline (chain-ledger.mjs, stepOf).
//
// Once a run has ended, the last answer is chain-final.mjs's text: a session that stopped its run read a part of that text
// and wrote an answer of its own, without the headline. It is asked for ANSWER_BACKS times at most.
//
// Let through: a question recorded with `chain-ledger.mjs wait` (or one the ledger knows is due), background work that
// wakes the session by itself, a sub-agent, another session's run, a run whose last answer is given, and LIMIT stops
// with nothing new in the ledger. Claude Code runs no Stop hook on a user's interrupt.
// BANKER_NO_CHAIN_CONTINUE turns it off. Any error lets the turn end: exit 0, nothing printed.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { STOP_LIMIT as LIMIT, asksUser, finalCommand, readEvents, readRun, readTurn, standing, stopCommand, summarize, turnKey, waitCommand, writeTurn } from "./chain-ledger.mjs";
import { flat } from "./chain-spec.mjs";

const TOTAL = 100; // all the stops of one run
const ANSWER_BACKS = 2;
const ANSWER_DUE = 30 * 60 * 1000; // an end older than this belongs to an earlier turn
const BASE = join(".omc", "ultra-chain");
const RUN_ID = /^\d{6}-\d{4}-[0-9a-f]+$/;

// The folders the run may be under: the session may have gone into a subfolder (one stood in the run folder itself).
function basesOf(cwd, env) {
  const up = [];
  for (let d = cwd && resolve(cwd); d && d !== up.at(-1); d = dirname(d)) up.push(d);
  return [...new Set([env.CLAUDE_PROJECT_DIR, ...up].filter(Boolean).map((d) => join(d, BASE)))].filter((d) => existsSync(d));
}

// The run this session wrote to last, or null.
function runOf(session, cwd, env) {
  const mine = basesOf(cwd, env).flatMap((base) => readdirSync(base).filter((name) => RUN_ID.test(name)).map((name) => join(base, name)))
    .map((dir) => ({ dir, turn: readTurn(dir) })).filter(({ turn }) => turn.session === session);
  return mine.sort((a, b) => (b.turn.at ?? 0) - (a.turn.at ?? 0))[0] ?? null;
}

// A recorded question lets the turns of one prompt end; the user's answer comes as a new prompt, and the chain goes on.
function waits({ dir, turn }, last, prompt) {
  if (!last.wait) return false;
  if (turn.wait?.t === last.t) return turn.wait.prompt === prompt;
  writeTurn(dir, { ...turn, wait: { t: last.t, prompt } });
  return true;
}

// This stop counted: { count (since the last new record; a stop the ledger sent back is none), here (at this step), total }.
function countStop({ dir, turn }, events, step) {
  const key = turnKey(events), same = turn.key === key;
  const next = { ...turn, key, step, count: same ? (turn.count ?? 0) + 1 : 1, here: same && turn.step === step ? (turn.here ?? 0) + 1 : 1, total: (turn.total ?? 0) + 1 };
  writeTurn(dir, next);
  return next;
}

function reasonFor(dir, meta, stage, count, { text, offers, open }) {
  return [`ultra-chain 실행이 아직 끝나지 않았으니 턴을 끝내지 않고 이어 함. ${text}.`,
    ...(["plan", "build"].includes(stage) ? ["OMC 의 Stop 훅이 ralplan 이나 ralph 를 이으라고 했으면 그 지시가 먼저임."] : []),
    ...(meta.auto ? [] : [`사용자의 답을 기다리는 것이면 답을 대신 정하지 말고 ${waitCommand(dir)} 를 돌린 뒤 같은 물음을 마지막 글로 다시 보냄.`]),
    ...(offers ? [] : [`${open ? "사용자가 이 실행 중에 그만두라고 했을 때만" : '사용자가 그만두라고 했거나 SKILL.md 의 "멈추는 조건" 이면'} ${stopCommand(dir, stage)} 로 기록하고 ${finalCommand(dir)} 를 돌려 출력의 [보낼 글] 을 보냄.`]),
    `(새 기록 없이 멈추려 한 횟수 ${count}/${LIMIT})`].join(" ");
}

// Whether `said` is the text of final.md, by its first line and its headings.
function isFinal(said, text) {
  const [first, ...rest] = text.split(/\r?\n/).map(flat).filter(Boolean);
  const got = flat(said);
  return got.startsWith(first) && rest.filter((line) => line.startsWith("## ")).every((line) => got.includes(line));
}

// The run has ended: the reason to ask for its last answer, or null when it is given, asked for often enough, or not due.
function answerReason({ dir, turn }, events, said) {
  const { t } = events.filter((e) => e.status !== "note").at(-1) ?? {};
  if (typeof said !== "string" || turn.answered === t || !(Date.now() - Date.parse(t) < ANSWER_DUE)) return null;
  const file = join(dir, "final.md");
  const made = existsSync(file) && statSync(file).mtimeMs >= Date.parse(t);
  const nth = (turn.asked?.t === t ? turn.asked.nth : 0) + 1;
  const given = made && isFinal(said, readFileSync(file, "utf8"));
  writeTurn(dir, { ...turn, ...(given || nth >= ANSWER_BACKS ? { answered: t } : {}), asked: { t, nth } });
  return given ? null : `ultra-chain 실행의 마지막 답이 아직 아님. 손으로 쓴 요약은 최종 보고가 아님. ${finalCommand(dir)} 를 돌리고(파일로 돌리거나 자르지 않음), 출력이 잘렸으면 ${file} 을 파일 도구로 끝까지 읽어, `
    + `[보낼 글] 과 [보낼 글 끝] 사이를 첫 줄부터 글자 그대로 마지막 답으로 보냄. 덧붙이지 않음(이 까닭으로 돌려보내는 것은 많아야 ${ANSWER_BACKS}번, 지금 ${nth}번째)`;
}

/**
 * Whether this turn's last words are the chain's, not those of the interview or lfm it called: hooks/reply-check.mjs then
 * asks for nothing (the hooks all run at every stop of the session). So while an --auto run goes on, and once a run has
 * ended after that skill began (`since`, ms). A run that may ask the user leaves the questions to a skill that `asks`.
 */
export function ownsAnswer(input, since, asks = true, env = process.env) {
  const run = input?.session_id ? runOf(input.session_id, input.cwd, env) : null;
  const events = run ? readEvents(run.dir).events : [];
  if (!events.length) return false;
  if (summarize(events).overall === "running") return !asks || readRun(run.dir).auto === true;
  return Date.parse(events.filter((e) => e.status !== "note").at(-1).t) >= since;
}

const some = (list) => Array.isArray(list) && list.length > 0;

/** The reason to keep the turn going for this hook input, or null. */
export function decide(input, env = process.env) {
  if (env.BANKER_NO_CHAIN_CONTINUE || !input?.session_id || input.agent_id) return null;
  if (some(input.background_tasks) || some(input.session_crons)) return null;
  const run = runOf(input.session_id, input.cwd, env);
  if (!run) return null;
  const meta = readRun(run.dir);
  const { events } = readEvents(run.dir);
  const { overall, current } = summarize(events);
  if (!events.length) return null;
  if (overall !== "running") return answerReason(run, events, input.last_assistant_message);
  if (waits(run, events.at(-1), input.prompt_id ?? null) || asksUser(run.dir)) return null;
  const record = { record: input.transcript_path };
  const { count, total } = countStop(run, events, standing(run.dir, record).mark);
  return count > LIMIT || total > TOTAL ? null : reasonFor(run.dir, meta, current, count, standing(run.dir, record));
}

async function main() {
  try {
    const parts = [];
    for await (const part of process.stdin) parts.push(part);
    const reason = decide(JSON.parse(Buffer.concat(parts).toString("utf8").replace(/^\uFEFF/, "")));
    if (reason) process.stdout.write(`${JSON.stringify({ decision: "block", reason })}\n`);
  } catch {
    // never in the way
  }
}

const invokedDirectly = () => {
  // a path realpath cannot read is compared as given (resolve): answering false made the command exit 0 doing nothing.
  const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
  return Boolean(process.argv[1]) && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url));
};

if (invokedDirectly()) await main();
