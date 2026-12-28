// to-send.mjs: the text that the user has to get as it is, held against the last message of the turn. Claude Code only.
//   noteToSend(runDir, name, text)       `checkpoint open` and `finish` keep what they printed for the user (to-send.json)
//   unsent(runDir, input)                run-stop.mjs: the text to send again, or null. Each text is looked at once
// A session read the output of `finish` from a log and wrote the report in its own words: findings that became no item,
// flaws that were not mended and the license of the data were gone. At checkpoint 2 the options and what the confidence
// rests on were. Only the letters and digits of a line are compared, so a table, a list or bold type is no change.
// hooks/reply-check.mjs does the same from the output of a tool. Here the text is in the run, wherever its output went.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readJson, readRun, writeJson } from './run-state.mjs';

const FILE = 'to-send.json', SHOWN = 3;
/** What is said of each text and what comes below it. */
const TEXTS = {
  1: { called: '확인 1의 글', below: "'물을 것' 의 물음을 번호 목록으로" }, 2: { called: '확인 2의 글', below: "'물을 것' 의 물음을 번호 목록으로" },
  finish: { called: "finish 가 낸 '결과 보고에 그대로 옮길 줄'", below: '결과 파일의 경로와 나머지 보고를' },
};

/** Without a session nothing will ask, so nothing is kept. */
export function noteToSend(runDir, name, text, env = process.env) {
  if (env.CLAUDE_CODE_SESSION_ID) writeJson(join(runDir, FILE), { schemaVersion: 1, name: String(name), session: env.CLAUDE_CODE_SESSION_ID, looked: false, text });
}

/** Whether the turn that ends now is the one that brings the text: the checkpoint waits for its answer, or the run is done. */
function due(runDir, name) {
  const run = readRun(runDir), entry = run.checkpoints.find((c) => String(c.n) === name);
  return name === 'finish' ? run.phases.finish.status === 'done' : Boolean(entry && !entry.closedAt);
}

const bare = (s) => s.normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '');

export function unsent(runDir, { session_id: session, last_assistant_message: reply }) {
  const file = join(runDir, FILE), kept = existsSync(file) ? readJson(file) : null;
  if (!kept || kept.looked || kept.session !== session || typeof reply !== 'string' || !due(runDir, kept.name)) return null;
  writeJson(file, { ...kept, looked: true });
  const got = bare(reply), lost = kept.text.split('\n').filter((l) => !got.includes(bare(l))), { called, below } = TEXTS[kept.name];
  if (!lost.length) return null;
  return `마지막 답에 ${called} 가운데 ${lost.length}줄이 빠지거나 바뀜(예: ${lost.slice(0, SHOWN).map((l) => l.trim()).join(' / ')}). 도구의 출력은 사용자에게 보이지 않음. 아래 [보낼 글] 과 [보낼 글 끝] 사이를 줄이거나 고치지 않고 답의 처음에 그대로 붙이고, 그 아래에 ${below} 적어 지금 다시 보냄. 다른 명령은 실행하지 않음\n[보낼 글]\n${kept.text}\n[보낼 글 끝]`;
}
