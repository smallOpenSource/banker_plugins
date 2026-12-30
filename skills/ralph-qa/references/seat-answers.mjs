/**
 * seat-answers: the last answer of an internal seat, word for word, from the record its runtime keeps of the
 * sub-agent (seat-run's `verdicts --answer '<seat>=<id>'`). The author hands over the id and types neither the answer
 * nor the verdict: a summary passed on by hand once stood in for the answer.
 *
 *   Claude Code  <config>/projects/<project>/<session>/subagents/agent-<agentId>.jsonl, and its .meta.json
 *   Codex        $CODEX_HOME/sessions/<y>/<m>/<d>/rollout-<time>-<thread id>.jsonl; spawn_agent gives back a task name
 *                (/root/<name>), found by the parent's thread id (CODEX_THREAD_ID)
 *   a file       the answer saved whole, for a run that keeps no record (codex exec --ephemeral)
 *
 * agentsOf lists the session's sub-agents with the seat file each was given, so the runner finds the ids itself: a
 * Claude Code agent run in the foreground hands its answer back with no id, and an author who had none once made up
 * three files that held the verdict line alone.
 */
import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { isFile, listDir } from "./run-folder.mjs";
import { asGiven, otherSeatIn } from "./seat-files.mjs";

const VERDICT_LINE = /^VERDICT: (APPROVE|ITERATE|REJECT|ERROR)\s*$/;
const DAYS = 3;
const HEAD_BYTES = 1024 * 1024;

// A seat may set the whole line in bold, in italics or as code (`**VERDICT: APPROVE**`): the same line. What stands
// outside the marks, or a mark around a part of it (`**VERDICT:** APPROVE`), leaves it no line of its own.
const WRAPPED = /^(\*{1,3}|_{1,3}|`)([^]+)\1$/;
function verdictOn(line) {
  let text = line.trimEnd();
  if (text.length > 40) return null;
  for (let m = WRAPPED.exec(text); m; m = WRAPPED.exec(text)) text = m[2];
  return VERDICT_LINE.exec(text)?.[1] ?? null;
}

// The standalone verdict lines of an answer. A line inside a code fence (``` or ~~~) is quoted text, not the seat's verdict.
export function verdictLines(out) {
  let fence = null;
  const found = [];
  for (const line of out.split(/\r?\n/)) {
    const mark = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (mark && (!fence || (mark[1][0] === fence[0] && mark[1].length >= fence.length))) { fence = fence ? null : mark[1]; continue; }
    const verdict = !fence && verdictOn(line);
    if (verdict) found.push(verdict);
  }
  return found;
}

function parsed(line) {
  try {
    return JSON.parse(line) || {};
  } catch {
    return {};
  }
}
export const rows = (file) => readFileSync(file, "utf8").split("\n").filter(Boolean).map(parsed);

// The verdict of an answer that gives the same one twice is that one: asked again for its line, a seat that had written
// ITERATE at both ends once said APPROVE, and only that counted. Two different ones stay two.
const saidIn = (text) => [...new Set(verdictLines(text))];

export const bare = (text) => text.split(/\r?\n/).every((l) => !l.trim() || verdictOn(l));

// The seat's answer of this iteration among its finals ({ key, text }, oldest first): those after the last one another
// iteration or seat has used. With several, the first that does not approve, else the first: an author who argued with
// a seat inside its round once got an APPROVE that way, and it was the last answer. A final that holds the verdict line
// alone (the seat was asked again for it) gets the final before it in front.
function pick(finals, used) {
  const from = finals.reduce((n, f, i) => (used.has(f.key) ? i + 1 : n), 0);
  const fresh = finals.slice(from).map((f) => ({ ...f, said: saidIn(f.text) }));
  if (!fresh.length) return { usedUp: true };
  const told = fresh.filter((f) => f.said.length === 1);
  const one = told.find((f) => f.said[0] !== "APPROVE") || told[0] || fresh[fresh.length - 1];
  const before = fresh[fresh.indexOf(one) - 1];
  const text = bare(one.text) && before && before.said.length !== 1 ? `${before.text.trim()}\n\n${one.text.trim()}` : one.text;
  return { text, verdicts: one.said, key: one.key, seen: fresh[fresh.length - 1].key, passed: Math.max(told.length - 1, 0) };
}
// The rows after the last answer another iteration or seat has used: what this iteration was told and did.
const since = (all, used, keyOf) => all.slice(all.reduce((n, r, i) => (used.has(keyOf(r)) ? i + 1 : n), 0));

export const textOf = (content) => (typeof content === "string" ? content : (content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n"));

// What `find` gives for the last row of a record that has it, or null: the session's own record may be gone or too long.
function lastIn(file, find) {
  try {
    const lines = readFileSync(file, "utf8").split("\n");
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const got = lines[i] && find(parsed(lines[i]));
      if (got) return got;
    }
  } catch { /* not known */ }
  return null;
}

// The folder of every session's sub-agent records, or of the one session.
function claudeFolders(env, only = null) {
  const root = join(env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects");
  return listDir(root).flatMap((project) => (only ? [only] : listDir(join(root, project))).map((session) => join(root, project, session, "subagents")));
}

function claudeFile(ref, env) {
  if (!/^[A-Za-z0-9_-]{4,100}$/.test(ref)) return null;
  return claudeFolders(env).map((dir) => join(dir, `agent-${ref}.jsonl`)).find(isFile) || null;
}

// Each block of a message is a line of its own with the message's id. A message with no tool call ends a turn.
function claudeTurns(all) {
  const turns = new Map();
  for (const { type, message, effort } of all) {
    if (type !== "assistant" || !message) continue;
    const t = turns.get(message.id) || { key: message.id, text: "", tool: false };
    t.text += textOf(message.content);
    t.tool = t.tool || (Array.isArray(message.content) && message.content.some((c) => c.type === "tool_use"));
    turns.set(message.id, Object.assign(t, { model: message.model, effort }));
  }
  return [...turns.values()];
}

// The model the session that started this agent last answered with: the seats that ran on it are the quorum's.
const claudeSession = (file) => lastIn(`${dirname(dirname(file))}.jsonl`, (r) => r.type === "assistant" && !r.isSidechain && r.message?.model !== "<synthetic>" && r.message?.model);

function claudeAnswer(file, seat, used, upTo) {
  const all = rows(file);
  const list = claudeTurns(all);
  const told = list.filter((t) => !t.tool && t.text.trim()), finals = told.slice(0, upTo ? told.findIndex((t) => t.key === upTo) + 1 : undefined);
  const last = list[list.length - 1];
  if (!finals.length || (last.tool && !upTo)) return { unfinished: true };
  const metaFile = file.replace(/\.jsonl$/, ".meta.json");
  const meta = isFile(metaFile) ? parsed(readFileSync(metaFile, "utf8")) : {};
  const prompts = since(all, used, (r) => r.message?.id).filter((r) => r.type === "user" && r.message).map((r) => textOf(r.message.content)).filter((x) => x.trim());
  return { ...pick(finals, used), other: otherSeatIn(prompts.join("\n"), seat),
    type: meta.agentType || null, model: last.model || null, sessionModel: claudeSession(file), strength: last.effort || null,
    inherited: meta.modelNotNamed === true, given: prompts.length ? asGiven(prompts[0], seat) : null };
}

function openingOf(file) {
  const fd = openSync(file, "r");
  try {
    const buf = Buffer.alloc(HEAD_BYTES);
    return buf.slice(0, readSync(fd, buf, 0, HEAD_BYTES, 0)).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

const firstRow = (file) => parsed(openingOf(file).split("\n")[0]).payload || {};

const dated = (dir) => listDir(dir).filter((n) => /^\d+$/.test(n)).sort().reverse();

function codexFiles(env) {
  const root = join(env.CODEX_HOME || join(homedir(), ".codex"), "sessions");
  const days = dated(root).flatMap((y) => dated(join(root, y)).flatMap((m) => dated(join(root, y, m)).map((d) => join(root, y, m, d))));
  return days.slice(0, DAYS).flatMap((d) => listDir(d).filter((n) => /^rollout-.*\.jsonl$/.test(n)).sort().reverse().map((n) => join(d, n)));
}

// The task name of a rollout this thread spawned, or null.
function codexChild(file, env) {
  const p = firstRow(file);
  const spawned = p.source?.subagent?.thread_spawn || {};
  return (p.parent_thread_id || spawned.parent_thread_id) === env.CODEX_THREAD_ID ? p.agent_path || spawned.agent_path || null : null;
}

function codexFile(ref, env) {
  if (/^[0-9a-f-]{36}$/i.test(ref)) return codexFiles(env).find((f) => f.endsWith(`-${ref}.jsonl`)) || null;
  if (!env.CODEX_THREAD_ID) return null;
  return codexFiles(env).find((f) => [ref, `/root/${ref}`].includes(codexChild(f, env))) || null;
}

const callOf = (r) => [r.payload?.input, r.payload?.arguments].find((x) => typeof x === "string") || "";

function codexSession(meta, env) {
  const parent = meta.parent_thread_id || meta.source?.subagent?.thread_spawn?.parent_thread_id;
  const file = parent && codexFile(parent, env);
  return file ? lastIn(file, (r) => r.type === "turn_context" && r.payload?.model) : null;
}

// The own record of each session the environment names.
function sessionFiles(env) {
  const claude = env.CLAUDE_CODE_SESSION_ID && claudeFolders(env, env.CLAUDE_CODE_SESSION_ID).map((dir) => `${dirname(dir)}.jsonl`).find(isFile);
  const codex = env.CODEX_THREAD_ID && codexFile(env.CODEX_THREAD_ID, env);
  return [claude, codex].filter(Boolean);
}

// When the session a command runs in began (ms): the first time in its own record, or null when that is not known. With
// both runtimes' ids in the environment one of them started the other: the later one is the session that runs.
export function sessionStart(env) {
  // a quote inside a row's text is escaped, so this matches a field alone
  const at = sessionFiles(env).map((file) => Date.parse((/"timestamp":\s*"([^"\\]+)"/.exec(openingOf(file)) || [])[1])).filter(Number.isFinite);
  return at.length ? Math.max(...at) : null;
}

// What the parent told a Codex seat is encrypted in the record, so `given` is not known there; the seat file it opened
// stands in its tool calls.
function codexAnswer(file, seat, used, env) {
  const all = rows(file);
  const at = (type) => all.reduce((n, r, i) => (r.payload?.type === type ? i : n), -1);
  const done = all.filter((r) => r.payload?.type === "task_complete" && r.payload.last_agent_message);
  if (!done.length || at("task_started") > at("task_complete")) return { unfinished: true };
  const turn = [...all].reverse().find((r) => r.type === "turn_context")?.payload || {};
  const meta = all[0].payload || {};
  const role = meta.agent_role || meta.source?.subagent?.thread_spawn?.agent_role || null;
  const opened = since(all, used, (r) => (r.payload?.type === "task_complete" ? r.payload.turn_id : undefined)).map(callOf).filter(Boolean);
  return { ...pick(done.map((r, i) => ({ key: r.payload.turn_id || `${basename(file)}#${i}`, text: r.payload.last_agent_message })), used),
    other: otherSeatIn(opened.join("\n"), seat), type: role || "역할 없음(spawn_agent)", model: turn.model || null, sessionModel: codexSession(meta, env), strength: turn.effort || null, inherited: !role, given: null };
}

// The seat file a sub-agent was given in each payload folder: { "ralph-qa.<x>": { name, at } }, the first one its texts
// (what a Claude Code agent was told, what a Codex agent's tool calls opened) name in that folder.
function filesGiven(texts, mtime) {
  const given = new Map();
  for (const { text, at } of texts) {
    for (const [, run, name] of text.matchAll(/(ralph-qa\.[A-Za-z0-9]+)[\\/]+((?:si-seat|seat)(?:-\d+)?\.md)/g)) {
      if (!given.has(run)) given.set(run, { name, at: at || mtime });
    }
  }
  return given;
}

// Every payload folder those texts name, by a seat's file or by any other: a seat given the whole text of its file is
// told of raw.md there and of no seat file.
const runsIn = (texts) => new Set(texts.flatMap(({ text }) => text.match(/ralph-qa\.[A-Za-z0-9]+/g) || []));

function claudeAgents(env, { run, since: from = 0 }) {
  if (!run && !env.CLAUDE_CODE_SESSION_ID) return [];
  const files = claudeFolders(env, run ? null : env.CLAUDE_CODE_SESSION_ID).flatMap((dir) => listDir(dir).filter((n) => /^agent-.+\.jsonl$/.test(n)).map((n) => join(dir, n)));
  return files.map((file) => ({ file, mtime: statSync(file).mtimeMs })).filter((f) => f.mtime >= from).map(({ file, mtime }) => {
    const told = rows(file).filter((r) => r.type === "user" && r.message).map((r) => ({ text: textOf(r.message.content), at: Date.parse(r.timestamp) })).filter((x) => x.text.trim());
    return { file, ref: basename(file, ".jsonl").slice("agent-".length), told: told.map((x) => x.text), given: filesGiven(told, mtime), runs: runsIn(told) };
  }).filter((a) => !run || basename(dirname(dirname(a.file))) === env.CLAUDE_CODE_SESSION_ID || a.told.some((x) => x.includes(run)));
}

function codexAgents(env) {
  if (!env.CODEX_THREAD_ID) return [];
  return codexFiles(env).filter((file) => codexChild(file, env)).map((file) => {
    const opened = rows(file).map((r) => ({ text: callOf(r), at: Date.parse(r.timestamp) }));
    return { ref: basename(file, ".jsonl").slice(-36), told: [codexChild(file, env)], given: filesGiven(opened, statSync(file).mtimeMs), runs: runsIn(opened) };
  });
}

// The sub-agents this session has records of. With `run` (a payload folder's name, whose random end is in no other
// run's records) the agents of Claude Code's other sessions that were told of it count too: a resumed session has a
// new id. `since`: the records written to after that time (ms).
export const agentsOf = (env, scope = {}) => [...claudeAgents(env, scope), ...codexAgents(env)];

// Whether these agents show that the session keeps records of its own. With the ids of both runtimes in the environment
// (one of them started the other) the agents may be the outer session's: then only one told of the payload folder `run`
// does.
export const keepsRecords = (agents, run, env) => (env.CLAUDE_CODE_SESSION_ID && env.CODEX_THREAD_ID ? agents.some((a) => a.runs.has(run)) : agents.length > 0);

// Whether no agent on record means that none was started: the session is on record itself (codex exec --ephemeral is not),
// and no other runtime's id could make it the outer one's.
export const showsNone = (env) => !(env.CLAUDE_CODE_SESSION_ID && env.CODEX_THREAD_ID) && sessionFiles(env).length > 0;

const toolInputs = (r) => (r.type === "assistant" && Array.isArray(r.message?.content) ? r.message.content.filter((c) => c.type === "tool_use").map((c) => JSON.stringify(c.input)) : []);

function claudeFinals(all) {
  const list = claudeTurns(all);
  const talk = all.filter((r) => r.message && (r.type === "assistant" || r.type === "user"));
  const told = all.filter((r) => r.type === "user" && r.message).map((r) => textOf(r.message.content)).filter((x) => x.trim());
  return { told, spoken: true, finals: list.filter((t) => !t.tool && t.text.trim()).map(({ key, text }) => ({ key, text })), calls: all.flatMap(toolInputs),
    unfinished: !list.length || list[list.length - 1].tool || talk[talk.length - 1].type === "user" };
}

function codexFinals(all) {
  const at = (type) => all.reduce((n, r, i) => (r.payload?.type === type ? i : n), -1);
  return { told: [], spoken: false, finals: all.filter((r) => r.payload?.type === "task_complete" && r.payload.last_agent_message).map((r) => ({ key: r.payload.turn_id, text: r.payload.last_agent_message })),
    calls: all.map(callOf).filter(Boolean), unfinished: at("task_complete") < 0 || at("task_started") > at("task_complete") };
}

// Every final answer the record of `ref` holds, oldest first, for a caller that ties an answer to its round by the
// answer's own words (single-mockup's handoff.mjs): { told (what the agent was told), spoken (false for Codex, whose
// record keeps that encrypted), finals: [{ key, text }], calls (the inputs of its tool calls, as JSON text), unfinished,
// at (when the record was last written, ms) }, or null when no record has that name.
export function finalsOf(ref, env) {
  const claude = claudeFile(ref, env);
  const file = claude || codexFile(ref, env);
  return file && { ...(claude ? claudeFinals : codexFinals)(rows(file)), at: statSync(file).mtimeMs };
}

// Whether `ref` names no record: a saved file, or nothing.
export const unrecorded = (ref, env) => !ref || !(claudeFile(ref, env) || codexFile(ref, env));

/** The call that asks the agent `ref` once more for its verdict line alone, or "" for an answer that is a file. */
export function askAgain(ref, env, values = ["APPROVE", "ITERATE"]) {
  const claude = claudeFile(ref, env);
  if (!claude && !codexFile(ref, env)) return "";
  const message = `앞에서 낸 판정을 바꾸지 말고 판정 줄 하나만 다시 적는다. 답은 그 한 줄뿐이고 굵은 글씨, 인용, 코드펜스, 조건을 붙이지 않는다: ${values.map((v) => `VERDICT: ${v}`).join(" 또는 ")}`;
  return claude ? `\`SendMessage\` 를 ${JSON.stringify({ to: ref, summary: "판정 줄만 다시 받음", message })} 로 부름(목록에 없으면 먼저 \`ToolSearch("select:SendMessage")\`)`
    : `\`followup_task\` 를 ${JSON.stringify({ target: ref, message })} 로 부르고 \`wait_agent\` 로 답을 기다림`;
}

// The answer `ref` names: { text, verdicts, key, seen, passed, other, type, model, sessionModel, strength, inherited, given },
// { unfinished: true } while the seat still works, or null when nothing has that name. `used` holds the keys of the
// answers other iterations and seats have; `other` names another seat's file this one was given. `upTo` (Claude Code): the key
// of the last answer that counts, for an agent that was asked on in a later round.
export function findAnswer(ref, seat, env, used = new Set(), upTo = undefined) {
  const claude = claudeFile(ref, env);
  if (claude) return claudeAnswer(claude, seat, used, upTo);
  const codex = codexFile(ref, env);
  if (codex) return codexAnswer(codex, seat, used, env);
  if (!isFile(resolve(ref))) return null;
  const text = readFileSync(resolve(ref), "utf8").replace(/^\ufeff/, "");
  return { text, verdicts: saidIn(text), key: null, type: null, model: null, sessionModel: null, strength: null, inherited: false, given: null, saved: resolve(ref) };
}
