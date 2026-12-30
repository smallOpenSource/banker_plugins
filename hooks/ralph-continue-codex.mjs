#!/usr/bin/env node
/*
 * banker ralph 계속 훅 (Codex Stop). Claude Code 의 OMC ralph 처럼, banker 의 Codex ralph 실행이 끝나기 전에 턴이
 * 끝나려 하면 계속하라는 이유를 돌려준다(`{"decision":"block","reason":...}`, OMX 의 Stop 훅과 같은 출력).
 *
 * - ralph 를 이을 일이 없고, 이 세션의 ultra-chain 실행이 끝났는데 마지막 답이 그 실행의 final.md 와 다르면, 다른 줄을
 *   보이고 다시 보내게 한다(chain-answer.mjs 의 codexAnswer. 줄이 다른 것은 한 번, 아예 다른 글은 두 번까지).
 *   BANKER_NO_CHAIN_CONTINUE 가 있으면 하지 않는다.
 * - 막는 때: 훅 입력의 session_id 가 그 실행을 시작한 세션(start 때의 CODEX_THREAD_ID)이고, 그 실행이 이 작업 폴더의
 *   저장소에서 active 일 때만. 검토자 같은 하위 에이전트 세션과 다른 세션은 막지 않는다.
 * - 기록이나 게이트 증거가 바뀌지 않은 채 다섯 번 멈추려 하면 놓아준다(같은 턴의 두 번째 훅은 세지 않음).
 *   판정은 codex/skills/ralph/scripts/ralph-state.mjs 의 continueFor() 가 한다.
 * - BANKER_NO_RALPH_CONTINUE 가 있으면 ralph 는 보지 않는다.
 * - 어떤 오류도 삼키고 항상 exit 0. 막지 않을 때 표준 출력은 비운다.
 */
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { continueFor } from '../codex/skills/ralph/scripts/ralph-state.mjs';
import { codexAnswer } from '../skills/ultra-chain/references/chain-answer.mjs';

const MAX_INPUT = 1 << 20;

function readStdin() {
  return new Promise((resolvePromise) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
      if (data.length > MAX_INPUT) process.stdin.destroy();
    });
    process.stdin.on('end', () => resolvePromise(data));
    process.stdin.on('close', () => resolvePromise(data));
    process.stdin.on('error', () => resolvePromise(''));
  });
}

// The reason to keep the turn going for this hook input, or null.
export function decide(input, env = process.env, platform = process.platform) {
  if (!input || typeof input !== 'object') return null;
  const ralph = env.BANKER_NO_RALPH_CONTINUE ? null : continueFor({ cwd: input.cwd, sessionId: input.session_id, turnId: input.turn_id, transcript: input.transcript_path }, { env, platform });
  return ralph || (env.BANKER_NO_CHAIN_CONTINUE ? null : codexAnswer(input));
}

async function main() {
  try {
    const input = JSON.parse(await readStdin());
    const reason = decide(input);
    if (reason) process.stdout.write(`${JSON.stringify({ decision: 'block', reason })}\n`);
  } catch {
    /* never in the way: no output, exit 0 */
  }
}

const invokedDirectly = () => {
  // a path realpath cannot read is compared as given (resolve): answering false made the command exit 0 doing nothing.
  const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
  return Boolean(process.argv[1]) && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url));
};

if (invokedDirectly()) main().then(() => process.exit(0));
