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
import { join, resolve } from "node:path";
import { isFile, listDir } from "./run-folder.mjs";
import { asGiven } from "./seat-files.mjs";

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
const rows = (file) => readFileSync(file, "utf8").split("\n").filter(Boolean).map(parsed);

// The seat asked again for its verdict line alone answers with that line: the answer before it goes in front.
function whole(finals) {
  const last = finals[finals.length - 1];
  const bare = last.split(/\r?\n/).every((l) => !l.trim() || VERDICT_LINE.test(l));
  return bare && finals.length > 1 ? `${finals[finals.length - 2].trim()}\n\n${last.trim()}` : last;
}
const answer = (finals, rest) => ({ text: whole(finals), verdicts: verdictLines(finals[finals.length - 1]), ...rest });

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
function claudeAnswer(file, seat) {
  const all = rows(file);
  const turns = new Map();
  for (const { type, message, effort } of all) {
    if (type !== "assistant" || !message) continue;
    const t = turns.get(message.id) || { key: message.id, text: "", tool: false };
    t.text += textOf(message.content);
    t.tool = t.tool || (Array.isArray(message.content) && message.content.some((c) => c.type === "tool_use"));
    turns.set(message.id, Object.assign(t, { model: message.model, effort }));
  }
  const list = [...turns.values()];
  const finals = list.filter((t) => !t.tool && t.text.trim());
  const last = list[list.length - 1];
  if (!finals.length || last.tool) return { unfinished: true };
  const metaFile = file.replace(/\.jsonl$/, ".meta.json");
  const meta = isFile(metaFile) ? parsed(readFileSync(metaFile, "utf8")) : {};
  const told = all.find((r) => r.type === "user" && r.message && textOf(r.message.content).trim());
  return answer(finals.map((t) => t.text), {
    key: finals[finals.length - 1].key, type: meta.agentType || null, model: last.model || null, strength: last.effort || null,
    inherited: meta.modelNotNamed === true, given: told ? asGiven(textOf(told.message.content), seat) : null,
  });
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

// What the parent told a Codex seat is encrypted in the record, so `given` is not known there.
function codexAnswer(file) {
  const all = rows(file);
  const at = (type) => all.reduce((n, r, i) => (r.payload?.type === type ? i : n), -1);
  const done = all.filter((r) => r.payload?.type === "task_complete" && r.payload.last_agent_message);
  if (!done.length || at("task_started") > at("task_complete")) return { unfinished: true };
  const turn = [...all].reverse().find((r) => r.type === "turn_context")?.payload || {};
  const meta = all[0].payload || {};
  const role = meta.agent_role || meta.source?.subagent?.thread_spawn?.agent_role || null;
  return answer(done.map((r) => r.payload.last_agent_message), {
    key: done[done.length - 1].payload.turn_id || null, type: role || "역할 없음(spawn_agent)", model: turn.model || null, strength: turn.effort || null, inherited: !role, given: null,
  });
}

// The answer `ref` names: { text, verdicts, key, type, model, strength, inherited, given }, { unfinished: true } while
// the seat still works, or null when nothing has that name.
export function findAnswer(ref, seat, env) {
  const claude = claudeFile(ref, env);
  if (claude) return claudeAnswer(claude, seat);
  const codex = codexFile(ref, env);
  if (codex) return codexAnswer(codex);
  if (!isFile(resolve(ref))) return null;
  const text = readFileSync(resolve(ref), "utf8").replace(/^\ufeff/, "");
  return { text, verdicts: verdictLines(text), key: null, type: null, model: null, strength: null, inherited: false, given: null, saved: true };
}
