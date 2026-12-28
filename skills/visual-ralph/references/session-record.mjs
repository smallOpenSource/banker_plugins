/**
 * session-record: what this Claude Code session said and what its judges answered, read from the record the runtime keeps
 * (<config>/projects/<project>/<session>.jsonl and <session>/subagents/agent-<id>.jsonl). approval.md called a question a
 * run had asked in its own words "none", and a judge's answer was shortened on its way into verdict-<n>.json.
 *
 *   textBefore(said, env)  the last text the session sent before the user's words: "" when there was none, null when the
 *                          record or the words are not found (Codex always)
 *   judgeAnswers(env, since)  [{ asked, start, v }] in the order they were given: a sub-agent's instruction, when it began
 *                          (ms) and the JSON verdict it ended with. Records untouched since then, or without a shot's name,
 *                          are not read through: a long session has hundreds of them
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const listDir = (dir) => { try { return readdirSync(dir); } catch { return []; } };
const parsed = (line) => { try { return JSON.parse(line) || {}; } catch { return {}; } };
const read = (file) => { try { return readFileSync(file, "utf8"); } catch { return ""; } };
const rows = (text) => text.split("\n").filter(Boolean).map(parsed);
const textOf = (content) => (typeof content === "string" ? content : (content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n"));
export const plain = (s) => s.replace(/\s+/g, " ").trim();

function homes(env) {
  const id = env.CLAUDE_CODE_SESSION_ID;
  if (!/^[\w-]{4,100}$/.test(id || "")) return [];
  const root = join(env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects");
  return listDir(root).map((p) => join(root, p, id));
}

export function textBefore(said, env) {
  const words = said.map(plain);
  let [sent, found] = ["", null];
  for (const r of homes(env).flatMap((h) => rows(read(`${h}.jsonl`)))) {
    if (r.isMeta || r.isCompactSummary || r.isSidechain) continue;
    const text = textOf(r.message?.content).trim();
    if (r.type === "assistant" && text) sent = text;
    if (r.type === "user" && words.some((w) => plain(text).includes(w))) found = sent;
  }
  return found;
}

function verdictIn(text) {
  const v = parsed(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  return Number.isInteger(v.score) && Array.isArray(v.differences) ? v : null;
}

function answerIn(file) {
  const text = read(file);
  const all = text.includes("shot-") ? rows(text) : [];
  const last = all.filter((r) => r.type === "assistant" && textOf(r.message?.content).trim()).pop();
  const v = last && verdictIn(all.filter((r) => r.type === "assistant" && r.message?.id === last.message.id).map((r) => textOf(r.message.content)).join("\n"));
  return v ? [{ asked: textOf(all.find((r) => r.type === "user")?.message?.content), start: Date.parse(all[0].timestamp) || 0, v }] : [];
}

const touched = (file) => { try { return statSync(file).mtimeMs; } catch { return 0; } };

export function judgeAnswers(env, since) {
  const files = homes(env).flatMap((h) => listDir(join(h, "subagents")).filter((n) => /^agent-.*\.jsonl$/.test(n)).map((n) => join(h, "subagents", n)));
  return files.filter((f) => touched(f) >= since).flatMap(answerIn).sort((a, b) => a.start - b.start);
}
