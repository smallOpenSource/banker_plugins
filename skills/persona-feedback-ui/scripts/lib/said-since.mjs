// said-since.mjs: did the user say anything after a moment? Read from the record that the runtime keeps of the session.
//   saidSince(env, since)   true: yes. false: no. null: the record cannot be found or read, so nobody can tell.
//   codexModel(env)         the model that this Codex session runs on now, '' when its record does not tell
//   codexRanOn(env, model)  whether it ever ran on this model. null: nobody can tell
// A session took words that came before the proposal was opened for the answer to it. The record holds the time of every
// word of the user, and what tools, agents and the runtime itself write there in the name of the user is not one.
import { closeSync, constants, fstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const ID = /^[0-9A-Za-z-]{8,64}$/;
const FIRST_READ = 4 * 1024 * 1024;

const names = (dir) => { try { return readdirSync(dir); } catch { return []; } };
const below = (dirs) => dirs.flatMap((dir) => names(dir).map((name) => join(dir, name)));

export function claudeRecord(id, env) {
  const projects = below([join(env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects')]);
  return projects.flatMap((dir) => names(dir).filter((name) => name === `${id}.jsonl`).map((name) => join(dir, name)));
}
function codexRecord(id, env) {
  const days = below(below(below([join(env.CODEX_HOME || join(homedir(), '.codex'), 'sessions')])));
  return days.flatMap((dir) => names(dir).filter((name) => name.startsWith('rollout-') && name.endsWith(`-${id}.jsonl`)).map((name) => join(dir, name)));
}

// ---------- what counts as a word of the user ----------

const NOT_SAID = /^\s*(?:<(?:task-notification|local-command-|command-|teammate-message|cross-session-message|system-reminder|bash-)|\[Request interrupted)/;
const isPerson = (origin) => !origin || origin.kind === 'human';
const textOf = (content) => (typeof content === 'string' ? content : (Array.isArray(content) ? content : []).filter((c) => c?.type === 'text').map((c) => c.text).join('\n'));
const isWord = (text) => Boolean(text.trim()) && !NOT_SAID.test(text);
const filled = (answers) => Boolean(answers && Object.values(answers).some((a) => (a?.answers ?? [a]).some((v) => String(v ?? '').trim())));

function saidToClaude(entries) {
  return entries.some(({ type, isMeta, isSidechain, isCompactSummary, origin, message, toolUseResult, attachment }) => {
    if (isMeta || isSidechain || isCompactSummary) return false;
    if (type === 'user') return filled(toolUseResult?.questions && toolUseResult.answers) || (isPerson(origin) && isWord(textOf(message?.content)));
    // a message typed while the session worked
    return attachment?.type === 'queued_command' && attachment.commandMode === 'prompt' && !attachment.isMeta && isPerson(attachment.origin) && isWord(textOf(attachment.prompt));
  });
}

const answersIn = (output) => { try { return JSON.parse(typeof output === 'string' ? output : output.content).answers; } catch { return null; } };
function saidToCodex(entries) {
  const payloads = entries.map((e) => e.payload ?? {}), asked = new Set(payloads.filter((p) => p.type === 'function_call' && p.name === 'request_user_input').map((p) => p.call_id));
  // the answer to a question that does not wait (request_user_input_async) is written as a message of the user
  return payloads.some((p) => ['user_message', 'verified_answer'].includes(p.type) || (p.type === 'item_completed' && p.item?.type === 'UserMessage') || (p.type === 'function_call_output' && asked.has(p.call_id) && filled(answersIn(p.output))));
}

// ---------- the record ----------

const parsed = (line) => { try { return JSON.parse(line); } catch { return null; } };

/** Asks `said` about the entries after `since`, from the end of the file on in growing parts: a record can be hundreds of MB. */
function ask(file, since, said) {
  // opened without waiting, so a pipe under that name does not hold the command
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const { size } = fstatSync(fd);
    for (let length = Math.min(size, FIRST_READ); ; length = Math.min(size, length * 4)) {
      const buf = Buffer.alloc(length), read = readSync(fd, buf, 0, length, size - length);
      const lines = buf.toString('utf8', 0, read).split('\n').slice(length < size ? 1 : 0);
      const entries = lines.map(parsed).filter((e) => Date.parse(e?.timestamp) > since), answer = said(entries);
      if (answer || length === size) return answer;
    }
  } finally {
    closeSync(fd);
  }
}

function saidIn(files, since, said) {
  try { return files.length ? ask(files.sort().at(-1), since, said) : null; } catch { return null; }
}

const modelOf = (e) => (e.type === 'turn_context' && e.payload?.model) || '';
const codexFiles = ({ CODEX_THREAD_ID: id, ...env }) => (ID.test(id ?? '') ? codexRecord(id, env) : []);
export const codexModel = (env) => saidIn(codexFiles(env), 0, (entries) => entries.map(modelOf).findLast(Boolean) ?? '') || '';
export const codexRanOn = (env, model) => saidIn(codexFiles(env), 0, (entries) => entries.some((e) => modelOf(e) === model));

export function saidSince(env, since) {
  const { CLAUDE_CODE_SESSION_ID: claude, CODEX_THREAD_ID: codex } = env, found = [];
  // one runtime can be started inside the other, and then both names are there
  if (ID.test(claude ?? '')) found.push(saidIn(claudeRecord(claude, env), since, saidToClaude));
  if (ID.test(codex ?? '')) found.push(saidIn(codexRecord(codex, env), since, saidToCodex));
  if (found.includes(true)) return true;
  return found.length && !found.includes(null) ? false : null;
}
