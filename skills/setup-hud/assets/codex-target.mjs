// codex-target.mjs: did the user say that the status line of Codex itself is meant? Used by codex-status-line.mjs.
//   named(said, env)         '' when `said` names Codex and is the user's, else why it does not count.
//   question(verb, tail)     the finished question with both targets, and what to do with the answer.
// A session asked for no target and `on` was run at once, though SKILL.md says to ask. So the command wants the words.
import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { codexConfigFile } from './codex-config.mjs';

const ID = /^[0-9A-Za-z-]{8,64}$/;
// what the runtime itself writes there in the name of the user
const NOT_SAID = /^\s*(?:<[a-z_-]+[\s>]|# AGENTS\.md instructions)/i;
const NAME = /codex|코덱스/i;
const REFUSED = /(?:codex|코덱스)\s*(?:쪽|것|거|꺼)?\s*(?:은|는|이|가)?\s*(?:말고|아니|빼고|제외)/i;
const CHOICE = /^(?:1(?:번|[.)]|\s|$)|첫\s*번째|둘\s*다|양쪽)/;

const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const noPaths = (s) => s.replace(/\S*\.codex[\\/]\S*/gi, ''); // `$skill` is written as a link into ~/.codex
const names = (dir) => { try { return readdirSync(dir); } catch { return []; } };
const below = (dirs) => dirs.flatMap((dir) => names(dir).map((name) => join(dir, name)));
const parsed = (line) => { try { return JSON.parse(line); } catch { return null; } };

function answersOf(p) {
  const out = parsed(typeof p.output === 'string' ? p.output : p.output?.content);
  return Object.values(out?.answers ?? {}).flatMap((a) => a?.answers ?? [a]);
}
function wordsOf(p, asked) {
  if (p.type === 'user_message') return [p.message];
  if (p.type === 'function_call_output') return asked.has(p.call_id) ? answersOf(p) : [];
  const from = p.type === 'message' && p.role === 'user' ? p.content : p.item?.type === 'UserMessage' ? p.item.content : [];
  return (Array.isArray(from) ? from : []).map((c) => c?.text);
}

/** Everything the user said in this Codex session, or null when that cannot be known. */
function userWords(env) {
  // Claude Code started from Codex keeps the name of a session that is not the one the user talks to
  if (env.CLAUDE_CODE_SESSION_ID || !ID.test(env.CODEX_THREAD_ID ?? '')) return null;
  const days = below(below(below([join(env.CODEX_HOME || join(homedir(), '.codex'), 'sessions')])));
  const file = below(days).filter((f) => f.endsWith(`-${env.CODEX_THREAD_ID}.jsonl`)).sort().at(-1);
  try {
    const entries = readFileSync(file, 'utf8').split('\n').map((line) => parsed(line)?.payload).filter(Boolean);
    const asked = new Set(entries.filter((p) => p.type === 'function_call' && p.name === 'request_user_input').map((p) => p.call_id));
    const words = entries.flatMap((p) => wordsOf(p, asked)).map(flat).filter((w) => w && !NOT_SAID.test(w));
    return words.length ? words : null;
  } catch { return null; }
}

export function named(given, env = process.env) {
  const said = flat(given), choice = CHOICE.test(said);
  if (!said) return '대상이 Codex 라고 한 사용자의 말(--said)이 없음';
  if (!choice && (!NAME.test(noPaths(said)) || REFUSED.test(said))) return '--said 의 말이 Codex 를 대상으로 고른 말이 아님';
  const words = userWords(env);
  // a choice is a whole answer: "1" is also in "10분"
  if (words && !words.some((w) => (choice ? w === said : w.includes(said)))) return '--said 의 말이 이 세션의 사용자 말에 없음';
  return '';
}

const DO = { on: '켤까요', off: '끌까요', status: '볼까요' };
export function question(verb, tail = '') {
  const claude = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
  const self = fileURLToPath(new URL('./codex-status-line.mjs', import.meta.url));
  const again = `node "${self}" ${verb}${verb === 'status' ? '' : `${tail} --said '<그 말 그대로>'`}`;
  return `[보낼 글]
어느 쪽 상태표시줄을 ${DO[verb]}? 번호로 답해 주십시오.

1. Codex 자신의 상태표시줄 (파일: ${codexConfigFile()})
2. 같은 머신의 Claude Code 상태표시줄 (파일: ${join(claude, 'settings.json')}, ${join(claude, 'hud')})

아직 아무것도 바꾸지 않았습니다.
[보낼 글 끝]
다음 할 일: 사용자는 이 출력을 보지 못한다. [보낼 글] 과 [보낼 글 끝] 사이를 첫 줄부터 끝 줄까지 글자 그대로 마지막 답으로 보내고 멈춘다. 대상을 대신 고르지 않는다.
- 답이 1이거나 Codex 를 말하면: ${again}
- 답이 2면: SKILL.md 의 Claude Code 절차를 한다.
- 사용자가 이 대화에서 이미 Codex 라고 말했으면 묻지 않고, 그 말을 넣어 위 명령을 돌린다.`;
}
