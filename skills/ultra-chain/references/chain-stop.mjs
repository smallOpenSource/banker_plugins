#!/usr/bin/env node
// chain-stop: Claude Code's Stop hook of /banker:ultra-chain (the `hooks:` of its SKILL.md, so it runs only in a session
// that called the skill). Runs ended in the middle of a stage with "next I will ..." as their last words, whatever the
// text said: while a run this session records is going on, the turn does not end, and the reason is the ledger's `now`.
//
// Let through: a question recorded with `chain-ledger.mjs wait` (or one the ledger knows is due), background work that
// wakes the session by itself, a sub-agent, another session's run, a run that is done, stopped or failed, and LIMIT
// stops with nothing new in the ledger. Claude Code runs no Stop hook on a user's interrupt.
// BANKER_NO_CHAIN_CONTINUE turns it off. Any error lets the turn end: exit 0, nothing printed.
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { asksUser, finalCommand, nowLine, readEvents, readRun, readTurn, stopCommand, summarize, waitCommand, writeTurn } from "./chain-ledger.mjs";

const LIMIT = 5; // stops in a row with no new record
const TOTAL = 100; // all the stops of one run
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

// This stop counted: { count (since the last new record), total }.
function countStop({ dir, turn }, events) {
  const key = `${events.length} ${events.at(-1).t}`;
  const next = { ...turn, key, count: turn.key === key ? (turn.count ?? 0) + 1 : 1, total: (turn.total ?? 0) + 1 };
  writeTurn(dir, next);
  return next;
}

function reasonFor(dir, meta, stage, count) {
  return [`ultra-chain 실행이 아직 끝나지 않았으니 턴을 끝내지 않고 이어 함. ${nowLine(dir)}.`,
    "이미 불러 진행 중인 안쪽 스킬(ralplan, ralph, ralph-qa)이 있으면 다시 부르지 않고 그것부터 마침. OMC 의 Stop 훅이 그 스킬을 이으라고 했으면 그 지시가 먼저임.",
    ...(meta.auto ? [] : [`사용자의 답을 기다리는 것이면 답을 대신 정하지 말고 ${waitCommand(dir)} 를 돌린 뒤 같은 물음을 마지막 글로 다시 보냄.`]),
    `사용자가 그만두라고 했거나 SKILL.md 의 "멈추는 조건" 이면 ${stopCommand(dir, stage)} 로 기록하고 ${finalCommand(dir)} 를 돌려 출력의 [보낼 글] 을 보냄.`,
    `(새 기록 없이 멈추려 한 횟수 ${count}/${LIMIT})`].join(" ");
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
  if (!events.length || overall !== "running") return null;
  if (waits(run, events.at(-1), input.prompt_id ?? null) || asksUser(run.dir)) return null;
  const { count, total } = countStop(run, events);
  return count > LIMIT || total > TOTAL ? null : reasonFor(run.dir, meta, current, count);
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
