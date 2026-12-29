// Whether the flags `init` is given are the user's. One session was asked for `--skip=research` and called init with
// `--skip=research,visual`; it wrote the same into task.md, the ledger handed it the command that leaves the visual stage
// out, and the report said the user had asked for that. The user's own words are in the record the runtime keeps of the
// session: Claude Code a slash command with its arguments, a typed message or an answer to a question, Codex an item
// `UserMessage` (`user_message` before) or an answer. What a tool, an agent or the runtime writes there in the user's
// place is none. No meaning is read into the words: a flag stands in them or not, and a quote stands in them or not.
import { readFileSync } from "node:fs";
import { sessionFiles } from "./chain-resume.mjs";

const parsed = (line) => { try { return JSON.parse(line) || {}; } catch { return {}; } };
const textOf = (content) => (typeof content === "string" ? content : (Array.isArray(content) ? content : []).filter((c) => typeof c?.text === "string").map((c) => c.text).join("\n"));
const filled = (answers) => Object.values(Object(answers)).flatMap((a) => a?.answers ?? [a]).filter((v) => typeof v === "string" && v.trim());
const COMMAND = /<command-name>\s*([^<]*?)\s*<\/command-name>(?:[^]*?<command-args>([^]*?)<\/command-args>)?/;
const INSERTED = /^\s*(?:<[a-z][\w-]*>|\[Request interrupted|# AGENTS\.md)/i;
const isPerson = (origin) => !origin || origin.kind === "human";

function typed(text) {
  const [, name, args = ""] = COMMAND.exec(text) ?? [];
  if (name) return `${name} ${args}`;
  return INSERTED.test(text) ? "" : text;
}
const isQueued = (a) => a?.type === "queued_command" && a.commandMode === "prompt" && !a.isMeta && isPerson(a.origin);
function claudeWords({ type, isMeta, isSidechain, isCompactSummary, origin, message, toolUseResult, attachment }) {
  if (isMeta || isSidechain || isCompactSummary) return [];
  if (type === "user") return [...(toolUseResult?.questions ? filled(toolUseResult.answers) : []), ...(isPerson(origin) ? [typed(textOf(message?.content))] : [])];
  return isQueued(attachment) ? [typed(textOf(attachment.prompt))] : [];
}
function codexWords({ payload: p = {} }, asked) {
  if (p.type === "function_call" && p.name === "request_user_input") asked.add(p.call_id);
  if (p.type === "function_call_output" && asked.has(p.call_id)) return filled(parsed(typeof p.output === "string" ? p.output : p.output?.content).answers);
  if (p.type === "user_message") return [typed(textOf(p.message))];
  return p.type === "item_completed" && p.item?.type === "UserMessage" ? [typed(textOf(p.item.content))] : [];
}

const CALLS = /(?:^|[\s([])[/$](?:banker[:-])?ultra-chain(?![\w-])/, NAMES = /ultra-chain|울트라 ?체인/i;
const kept = new Map();

/**
 * What the user said in this session: { all, call }, or null when its record cannot be read. `all`: every word of theirs,
 * `call`: those from the last call of this skill on, or null when they did not call it (another skill did).
 */
export function userWords(codex, env) {
  const key = `${codex} ${codex ? env.CODEX_THREAD_ID : env.CLAUDE_CODE_SESSION_ID} ${codex ? env.CODEX_HOME : env.CLAUDE_CONFIG_DIR}`;
  if (!kept.has(key)) kept.set(key, readWords(codex, env));
  return kept.get(key);
}
function readWords(codex, env) {
  try {
    const files = sessionFiles(codex, env), asked = new Set();
    if (!files.length) return null;
    const rows = files.flatMap((f) => readFileSync(f, "utf8").split("\n")).filter(Boolean).map(parsed);
    const words = rows.flatMap((r) => (codex ? codexWords(r, asked) : claudeWords(r))).filter((w) => w.trim());
    const last = (re) => words.map((w) => re.test(w)).lastIndexOf(true), from = last(CALLS) < 0 ? last(NAMES) : last(CALLS);
    return { all: words.join("\n"), call: from < 0 ? null : words.slice(from).join("\n") };
  } catch {
    return null;
  }
}

const flat = (s) => String(s).normalize("NFC").replace(/\s+/g, " ").trim();
/** Whether these very words stand in what the user said. Two letters are no quote. */
export const saidSo = (words, quote) => flat(quote).length > 2 && flat(words.all).includes(flat(quote));

/** The stages every `--skip` in a text names. */
export const skipsIn = (text) => [...text.matchAll(/--skip(?:=| +)["']?([a-z]+(?: ?, ?[a-z]+)*)/g)].flatMap((m) => m[1].split(/ ?, ?/));
// What a text gives a flag: `true` for the flag alone, since a word after it may be the task's, the words after it as far as
// commas join them (`--boxes win, mac`), and the first of those.
const valuesIn = (text, key) => [...text.matchAll(new RegExp(`(?<![\\w-])--${key}(?![\\w-])(?:(?:=| +)["']?([^\\s"',]+(?: ?, ?[^\\s"',]+)*))?`, "g"))]
  .flatMap(([, v]) => [true, ...(v ? [v, v.split(/ ?, ?/)[0]] : [])]);

/**
 * The flags of init that the user did not give: [{ key, value, own }], `value` for `skip` the stages that are not theirs, `own` what they gave
 * instead, if anything. `given`: { skip: [stage], auto, agents, ...flags } as init has them, `read(key, value)`: the value as init keeps it.
 */
export function unsaid(words, given, read) {
  const { skip = [], ...others } = given, mine = skipsIn(words.call), extra = skip.filter((s) => !mine.includes(s));
  const loose = Object.entries(others).filter(([, value]) => value !== undefined && value !== false).flatMap(([key, value]) => {
    const theirs = valuesIn(words.call, key).map((v) => (v === true ? v : read(key, v))).filter((v) => v !== undefined && !Number.isNaN(v));
    return theirs.includes(value) ? [] : [{ key, value, own: theirs.find((v) => v !== true) ?? theirs[0] }];
  });
  return [...(extra.length ? [{ key: "skip", value: extra.join(",") }] : []), ...loose];
}
