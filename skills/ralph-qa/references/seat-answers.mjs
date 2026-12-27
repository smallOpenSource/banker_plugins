/**
 * seat-answers: the last answer of an internal seat, word for word, from the record its runtime keeps of the
 * sub-agent (seat-run's `verdicts --answer '<seat>=<id>'`). The author hands over the id and types neither the answer
 * nor the verdict: a summary passed on by hand once stood in for the answer.
 *
 *   Claude Code  <config>/projects/<project>/<session>/subagents/agent-<agentId>.jsonl, and its .meta.json
 *   Codex        $CODEX_HOME/sessions/<y>/<m>/<d>/rollout-<time>-<thread id>.jsonl; spawn_agent gives back a task name
 *                (/root/<name>), found by the parent's thread id (CODEX_THREAD_ID)
 *   a file       the answer saved whole, for a run that keeps no record (codex exec --ephemeral)
 */
import { closeSync, openSync, readFileSync, readSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { isFile, listDir } from "./run-folder.mjs";
import { asGiven, otherSeatIn } from "./seat-files.mjs";

const VERDICT_LINE = /^VERDICT: (APPROVE|ITERATE|REJECT|ERROR)\s*$/;
const DAYS = 3;
const HEAD_BYTES = 1024 * 1024;

// The standalone verdict lines of an answer. A line inside a code fence (``` or ~~~) is quoted text, not the seat's verdict.
export function verdictLines(out) {
  let fence = null;
  const found = [];
  for (const line of out.split(/\r?\n/)) {
    const mark = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (mark && (!fence || (mark[1][0] === fence[0] && mark[1].length >= fence.length))) { fence = fence ? null : mark[1]; continue; }
    const m = !fence && VERDICT_LINE.exec(line);
    if (m) found.push(m[1]);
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

const bare = (text) => text.split(/\r?\n/).every((l) => !l.trim() || VERDICT_LINE.test(l));

// The seat's answer of this iteration among its finals ({ key, text }, oldest first): those after the last one another
// iteration or seat has used. With several, the first that does not approve, else the first: an author who argued with
// a seat inside its round once got an APPROVE that way, and it was the last answer. A final that holds the verdict line
// alone (the seat was asked again for it) gets the final before it in front.
function pick(finals, used) {
  const from = finals.reduce((n, f, i) => (used.has(f.key) ? i + 1 : n), 0);
  const fresh = finals.slice(from).map((f) => ({ ...f, said: verdictLines(f.text) }));
  if (!fresh.length) return { usedUp: true };
  const told = fresh.filter((f) => f.said.length === 1);
  const one = told.find((f) => f.said[0] !== "APPROVE") || told[0] || fresh[fresh.length - 1];
  const before = fresh[fresh.indexOf(one) - 1];
  const text = bare(one.text) && before && before.said.length !== 1 ? `${before.text.trim()}\n\n${one.text.trim()}` : one.text;
  return { text, verdicts: one.said, key: one.key, seen: fresh[fresh.length - 1].key, passed: Math.max(told.length - 1, 0) };
}
// The rows after the last answer another iteration or seat has used: what this iteration was told and did.
const since = (all, used, keyOf) => all.slice(all.reduce((n, r, i) => (used.has(keyOf(r)) ? i + 1 : n), 0));

const textOf = (content) => (typeof content === "string" ? content : (content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n"));

function claudeFile(ref, env) {
  if (!/^[A-Za-z0-9_-]{4,100}$/.test(ref)) return null;
  const root = join(env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects");
  for (const project of listDir(root)) {
    for (const session of listDir(join(root, project))) {
      const file = join(root, project, session, "subagents", `agent-${ref}.jsonl`);
      if (isFile(file)) return file;
    }
  }
  return null;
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

function claudeAnswer(file, seat, used) {
  const all = rows(file);
  const list = claudeTurns(all);
  const finals = list.filter((t) => !t.tool && t.text.trim());
  const last = list[list.length - 1];
  if (!finals.length || last.tool) return { unfinished: true };
  const metaFile = file.replace(/\.jsonl$/, ".meta.json");
  const meta = isFile(metaFile) ? parsed(readFileSync(metaFile, "utf8")) : {};
  const prompts = since(all, used, (r) => r.message?.id).filter((r) => r.type === "user" && r.message).map((r) => textOf(r.message.content)).filter((x) => x.trim());
  return { ...pick(finals, used), other: otherSeatIn(prompts.join("\n"), seat),
    type: meta.agentType || null, model: last.model || null, strength: last.effort || null,
    inherited: meta.modelNotNamed === true, given: prompts.length ? asGiven(prompts[0], seat) : null };
}

function firstRow(file) {
  const fd = openSync(file, "r");
  try {
    const buf = Buffer.alloc(HEAD_BYTES);
    return parsed(buf.slice(0, readSync(fd, buf, 0, HEAD_BYTES, 0)).toString("utf8").split("\n")[0]).payload || {};
  } finally {
    closeSync(fd);
  }
}

const dated = (dir) => listDir(dir).filter((n) => /^\d+$/.test(n)).sort().reverse();

function codexFile(ref, env) {
  const root = join(env.CODEX_HOME || join(homedir(), ".codex"), "sessions");
  const days = dated(root).flatMap((y) => dated(join(root, y)).flatMap((m) => dated(join(root, y, m)).map((d) => join(root, y, m, d))));
  const files = days.slice(0, DAYS).flatMap((d) => listDir(d).filter((n) => /^rollout-.*\.jsonl$/.test(n)).sort().reverse().map((n) => join(d, n)));
  if (/^[0-9a-f-]{36}$/i.test(ref)) return files.find((f) => f.endsWith(`-${ref}.jsonl`)) || null;
  if (!env.CODEX_THREAD_ID) return null;
  return files.find((f) => {
    const p = firstRow(f);
    const spawned = p.source?.subagent?.thread_spawn || {};
    const path = p.agent_path || spawned.agent_path;
    return (p.parent_thread_id || spawned.parent_thread_id) === env.CODEX_THREAD_ID && Boolean(path) && (path === ref || path === `/root/${ref}`);
  }) || null;
}

// What the parent told a Codex seat is encrypted in the record, so `given` is not known there; the seat file it opened
// stands in its tool calls.
function codexAnswer(file, seat, used) {
  const all = rows(file);
  const at = (type) => all.reduce((n, r, i) => (r.payload?.type === type ? i : n), -1);
  const done = all.filter((r) => r.payload?.type === "task_complete" && r.payload.last_agent_message);
  if (!done.length || at("task_started") > at("task_complete")) return { unfinished: true };
  const turn = [...all].reverse().find((r) => r.type === "turn_context")?.payload || {};
  const meta = all[0].payload || {};
  const role = meta.agent_role || meta.source?.subagent?.thread_spawn?.agent_role || null;
  const opened = since(all, used, (r) => (r.payload?.type === "task_complete" ? r.payload.turn_id : undefined)).map((r) => r.payload?.input || r.payload?.arguments).filter((x) => typeof x === "string");
  return { ...pick(done.map((r, i) => ({ key: r.payload.turn_id || `${basename(file)}#${i}`, text: r.payload.last_agent_message })), used),
    other: otherSeatIn(opened.join("\n"), seat), type: role || "역할 없음(spawn_agent)", model: turn.model || null, strength: turn.effort || null, inherited: !role, given: null };
}

// The answer `ref` names: { text, verdicts, key, seen, passed, other, type, model, strength, inherited, given },
// { unfinished: true } while the seat still works, or null when nothing has that name. `used` holds the keys of the
// answers other iterations and seats have; `other` names another seat's file this one was given.
export function findAnswer(ref, seat, env, used = new Set()) {
  const claude = claudeFile(ref, env);
  if (claude) return claudeAnswer(claude, seat, used);
  const codex = codexFile(ref, env);
  if (codex) return codexAnswer(codex, seat, used);
  if (!isFile(resolve(ref))) return null;
  const text = readFileSync(resolve(ref), "utf8").replace(/^\ufeff/, "");
  return { text, verdicts: verdictLines(text), key: null, type: null, model: null, strength: null, inherited: false, given: null, saved: resolve(ref) };
}
