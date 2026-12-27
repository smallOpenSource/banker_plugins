// Whether this run has no person to answer a question: `claude -p`, `codex exec`. A question tool can be there all the
// same (Codex gives request_user_input_async to `codex exec`), so the model cannot tell by its tools.
import { closeSync, constants, fstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const THREAD = /^[0-9A-Za-z-]{8,64}$/;
const FIRST_LINE_LIMIT = 4 * 1024 * 1024; // the line holds the base instructions, tens of KB

const names = (dir) => { try { return readdirSync(dir); } catch { return []; } };

/** The record of a Codex session: <CODEX_HOME>/sessions/<year>/<month>/<day>/rollout-<time>-<thread>.jsonl, or null. */
function recordOf(thread, env) {
  if (!THREAD.test(thread)) return null;
  let dirs = [join(env.CODEX_HOME || join(homedir(), '.codex'), 'sessions')];
  for (let depth = 0; depth < 3; depth++) dirs = dirs.flatMap((dir) => names(dir).map((name) => join(dir, name)));
  const isRecord = (name) => name.startsWith('rollout-') && name.endsWith(`-${thread}.jsonl`);
  return dirs.flatMap((dir) => names(dir).filter(isRecord).map((name) => join(dir, name))).sort().at(-1) ?? null;
}

// Opened without waiting, so a pipe under that name does not hold the command.
function firstLine(file) {
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const { size } = fstatSync(fd);
    const buf = Buffer.alloc(Math.min(size, FIRST_LINE_LIMIT));
    return buf.toString('utf8', 0, readSync(fd, buf, 0, buf.length, 0)).split('\n', 1)[0];
  } finally {
    closeSync(fd);
  }
}

/** true: nobody can answer. false: not known to be so. null: a Codex session whose record does not say. */
export function isUnattended(env) {
  if (!env.CODEX_THREAD_ID) return env.CLAUDE_CODE_ENTRYPOINT === 'sdk-cli';
  if (env.CLAUDE_CODE_ENTRYPOINT) return null; // one runtime started inside the other: the variables do not say which asks
  try {
    const { source } = JSON.parse(firstLine(recordOf(env.CODEX_THREAD_ID, env))).payload;
    return source ? source === 'exec' : null;
  } catch {
    return null;
  }
}
