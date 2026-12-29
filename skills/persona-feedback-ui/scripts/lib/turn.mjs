// turn.mjs: which session works on a run, so that its turn does not end in the middle. For Claude Code only.
//   noteTurn(runDir, code)      after every command: this session, now, and how the command ended (turn.json)
//   sessionsOf(runDir, env)     the sessions that worked on the run, this one too
//   decide(input, env)          run-stop.mjs: the reason to keep the turn going, or null
//   pf.mjs stop                 the user told the session to stop, or an error cannot be mended: the turn may end
// After the answer of checkpoint 1 a session wrote "I could not finish in this turn, tell me to go on" although every
// command had said not to. The next step is that of goOn: '' while a checkpoint waits, after a stop or a failed phase,
// and when all is done. There it is only asked, once, whether the last message has the text that the user has to get
// (to-send.mjs). A run that no command of this session wrote to is never looked at.
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PfError, filledIn, goOn, readJson, readRun, resolveRun, writeJson } from './run-state.mjs';
import { saidSince } from './said-since.mjs';
import { unsent } from './to-send.mjs';

const TURN = 'turn.json', RUNS = 'persona-feedback', ID = /^[0-9A-Za-z-]{8,64}$/;
const LIMIT = 5; // stops in a row without a command between them
const TOTAL = 40; // all the stops of one run

function turnOf(runDir) {
  try { return readJson(join(runDir, TURN)); } catch { return null; }
}
const idOf = (env) => (ID.test(env.CLAUDE_CODE_SESSION_ID ?? '') ? env.CLAUDE_CODE_SESSION_ID : '');

export function noteTurn(runDir, code, env = process.env) {
  const session = idOf(env), { sessions = [], total = 0 } = turnOf(runDir) ?? {};
  if (session) writeJson(join(runDir, TURN), { schemaVersion: 1, session, sessions: [...new Set([...sessions, session])], at: Date.now(), code, count: 0, total });
}
export const sessionsOf = (runDir, env = process.env) => [...new Set([...turnOf(runDir)?.sessions ?? [], idOf(env)].filter((id) => ID.test(id)))];

// ---------- the Stop hook ----------

/** The run this session wrote to last, below the folder it stands in, one above it, or the project. */
function runOf(session, cwd, env) {
  const up = [];
  for (let d = cwd && resolve(cwd); d && d !== up[up.length - 1]; d = dirname(d)) up.push(d);
  const bases = [...new Set([...up, env.CLAUDE_PROJECT_DIR].filter(Boolean).map((d) => join(d, RUNS)))].filter((d) => existsSync(d));
  const mine = bases.flatMap((base) => readdirSync(base).map((name) => join(base, name))).map((dir) => ({ dir, turn: turnOf(dir) })).filter(({ turn }) => turn?.session === session);
  return mine.sort((a, b) => b.turn.at - a.turn.at)[0] ?? null;
}

const PF = join(dirname(dirname(fileURLToPath(import.meta.url))), 'pf.mjs');
const some = (list) => Array.isArray(list) && list.length > 0;

/** A finished run stays finished here, also when somebody changes one of its files later. */
const finished = (runDir) => readRun(runDir).phases.finish.status === 'done';

export function decide(input, env = process.env) {
  if (env.BANKER_NO_PERSONA_CONTINUE || !input?.session_id || input.agent_id) return null;
  const run = runOf(input.session_id, input.cwd, env), again = run && !run.turn.stopped ? unsent(run.dir, input) : null;
  if (again) return again;
  if (some(input.background_tasks) || some(input.session_crons)) return null; // they wake the session by themselves
  const next = run && !run.turn.stopped && !finished(run.dir) ? goOn(run.dir) : '';
  if (!next) return null;
  const turn = { ...run.turn, count: run.turn.count + 1, total: run.turn.total + 1 };
  writeJson(join(run.dir, TURN), turn);
  if (turn.count > LIMIT || turn.total > TOTAL) return null;
  return `persona-feedback-ui 실행이 아직 끝나지 않았으니 턴을 끝내지 않고 이어 함. 실행 폴더: ${run.dir}\n${next}`
    + `사용자가 멈추라고 했거나 이 세션이 고칠 수 없는 오류로 막혔을 때만 node "${PF}" stop --by <user|error> --why "<까닭>" --run "${run.dir}" 로 적고 그 까닭을 사용자에게 알린 뒤 끝냄. 비용, 시간, 남은 일의 크기는 까닭이 아님\n(명령 없이 멈추려 한 횟수 ${turn.count}/${LIMIT})`;
}

// ---------- pf.mjs stop ----------

/** Refuses a stop that nobody asked for: no word of the user since the last answer, or no command that failed. */
function refuse(runDir, by, env) {
  const { checkpoints } = readRun(runDir), since = Math.max(0, ...checkpoints.map((c) => Date.parse(c.closedAt) || 0));
  if (by === 'user' && saidSince(env, since) === false) throw new PfError('마지막 확인의 답 뒤에 사용자가 한 말이 없음. 멈추지 않고 이어 감');
  if (by === 'error' && turnOf(runDir)?.code === 0) throw new PfError('이 실행의 마지막 명령은 실패하지 않음. 막힌 명령을 다시 실행해 오류를 확인하고, 실패하지 않으면 이어 감');
}

export const commands = {
  stop: {
    usage: '--by <user|error> --why <까닭> [--run <실행 폴더>]', options: { by: { type: 'string' }, why: { type: 'string' }, run: { type: 'string' } },
    async run({ positionals, options, cwd, stdout, env = process.env }) {
      const { by, why = '' } = options;
      if (positionals.length || !['user', 'error'].includes(by) || !filledIn(why) || /[\r\n]/.test(why)) throw new PfError("--by 는 user 나 error, --why 는 한 줄의 까닭(사용자가 한 말이나 막힌 오류). '없음' 은 까닭이 아님. 멈출 까닭이 없으면 멈추지 않고 이어 감", 2);
      const runDir = resolveRun({ options, cwd });
      refuse(runDir, by, env);
      const turn = turnOf(runDir);
      if (turn) writeJson(join(runDir, TURN), { ...turn, stopped: { by, why: why.trim(), at: new Date().toISOString() } });
      stdout.write(`멈춤: ${by === 'user' ? '사용자의 말' : '오류'}. ${why.trim()}\n사용자에게 이 까닭과 실행 폴더를 알리고 턴을 끝냄. 이어 하려면 start --resume "${runDir}"\n`);
      return 0;
    },
  },
};
