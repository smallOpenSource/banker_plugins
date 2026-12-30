#!/usr/bin/env node
/*
 * motion-graphic-make 가 계획 승인이나 검토 페이지를 건너뛰고 턴을 끝내는 것을 막는 Stop 훅(Claude Code). hooks.json 이 아니라 그 스킬의
 * SKILL.md 앞머리 hooks: 에서 부르므로, 그 스킬을 부른 세션에서만 돈다. "요청에 장면과 수치가 충분히 있어서" 계획 승인 없이 만들고, gate.mjs 를
 * 거치지 않고 hyperframes 로 찍고 렌더한 뒤 그림의 경로만 말로 보인 세션이 있었다. 스킬의 글은 이미 그것을 금하고 있었다.
 *
 * - 무엇이 남았는지는 답이나 부른 명령이 아니라 프로젝트의 파일로 안다: gate.mjs 의 reviewLeft(`gate.mjs next` 와 같은 것). 프로젝트는 이
 *   스킬을 부른 뒤의 명령에 든 경로와 그때의 폴더 가운데 hyperframes 의 것이다. 사용자의 판정을 기다리는 때([기다림])는 막지 않는다.
 * - 스킬을 부른 뒤 사용자가 아직 답하지 않았는데 정지 화면이나 렌더를 만들었으면, 만든 것은 초안으로 두고 계획부터 보이게 한다. 계획에
 *   "전할 메시지" 나 "승인 뒤" 의 gate.mjs 명령이 빠졌으면 넣어 다시 보이게 한다. 모두 합해 한 번만 막는다.
 * - 스킬 앞머리의 훅은 --resume 으로 새로 띄운 프로세스에서 돌지 않는다(2.1.358 의 기록). 그 턴은 계획에 남긴 "승인 뒤" 의 명령이 잇는다.
 * - 막지 않는 때: 하위 에이전트, 뒤에서 도는 일이나 예약이 있음, 사용자가 그만두라고 한 턴, 다른 스킬의 명령을 부른 뒤, 이번 턴에 그 프로젝트의 일을
 *   하지 않음. 검토 페이지를 원하지 않는 사용자의 길은 `gate.mjs open --no-page` 가 남기므로 그것도 [기다림] 이다.
 * - 한 턴에 세 번, 같은 할 일로 모두 세 번까지 막는다. 기록에 남은 이 훅의 말을 세고, 셀 수 없으면 더 막지 않는다.
 * - Codex 는 스킬의 훅을 부르지 않는다. 거기서는 스킬 글의 `gate.mjs next` 가 같은 일을 한다.
 * - BANKER_NO_REVIEW_CONTINUE 가 있으면 아무것도 하지 않는다. 어떤 오류도 삼키고 항상 exit 0.
 */
import { existsSync, realpathSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { madeAt, reviewLeft } from './gate.mjs';

// 스킬만 따로 깐 Codex 의 사본에는 hooks 폴더가 없다. 거기서는 아무것도 하지 않는다.
const { FED, QUIT, ascii, isNewWord, isNotice, itemsOf, parsed, readStdin, readTail, running, skillsIn, textOf } = await import('../../../hooks/reply-check.mjs').catch(() => ({}));

const LIMIT = 3;
const MINE = /(?:^|:)motion-graphic-make$/;
const UNPLANNED = 'motion-graphic-make 의 계획을 승인받지 않고 만들었습니다.';
const GAPS = 'motion-graphic-make 의 계획에 빠진 행이 있습니다.';
const LEFT = 'motion-graphic-make 의 검토가 남았습니다.';
const TOOL = /hyperframes|(?:gate|curate)\.mjs/;
const NOT_ASKED = /묻지\s*(?:말|않)|(?:승인|확인|계획)(?:은|는|을|를)?\s*없이/; // 물을 수 없거나 묻지 말라는 부탁
const GATE = fileURLToPath(new URL('./gate.mjs', import.meta.url));
const COMMAND = /node(?:\.exe)?["'`]*\s+["'`]*(?:[/~\\]|[A-Za-z]:)[^\n"]*gate\.mjs["'`]*\s+snapshot\b/; // 절대 경로로 풀어 적은 것만
const AFTER = `"승인 뒤: 정지 화면을 찍어 검토 페이지로 보여 드리고, 그것도 승인하시면 영상으로 렌더합니다. 명령: node "${GATE}" snapshot "<프로젝트 폴더의 절대 경로>" --at <초,초,...>, 승인받은 뒤 같은 gate.mjs 의 render"`;
const KEEP = '이 확인이 있었다는 말은 하지 않습니다.';

/** 스킬을 부른 때의 상태. planned 는 그 뒤에 사용자가 답했는지, fed 는 이 훅이 막은 말들, turn 은 이번 턴의 것. */
const begin = (e, args) => ({ since: Date.parse(e.timestamp) || 0, planned: NOT_ASKED.test(args), over: false, fed: [], seen: new Set(), dirs: new Set(), turn: { quit: false, asked: [], fed: [] } });

/** 사용자의 새 말 하나. */
function hear(run, e, named) {
  const text = textOf(e.attachment ? e.attachment.prompt : e.message?.content);
  if (named.some((s) => s.name.includes(':'))) run.over = true; // 다른 스킬의 차례
  run.planned = true;
  if (e.attachment) run.turn.quit = run.turn.quit || QUIT.test(text);
  else run.turn = { quit: QUIT.test(text), asked: [], fed: [] };
}

/** 명령에 든 폴더들. cd 로 옮긴 자리를 따라가고, Git Bash 의 /c/ 는 C:/ 로 읽음. */
function foldersIn(command, cwd) {
  const found = [cwd];
  let base = cwd, before = '';
  for (const [word] of command.matchAll(/(?:"[^"\n]*"|'[^'\n]*'|[^\s"'`;|&()<>])+/g)) {
    const bare = word.replace(/["']/g, '').replace(/^\w+=/, '');
    const dir = bare.length > 400 ? '' : resolve(base, process.platform === 'win32' ? bare.replace(/^\/([a-z])(?=\/)/i, '$1:') : bare);
    if (dir) found.push(dir);
    if (dir && before === 'cd') base = dir;
    before = bare;
  }
  return found;
}

/** 이 폴더가 hyperframes 의 프로젝트면 더함. 폴더마다 한 번만 봄. */
function look(run, dir) {
  if (run.seen.has(dir)) return;
  run.seen.add(dir);
  if (['.hyperframes', 'hyperframes.json'].some((name) => existsSync(join(dir, name)))) run.dirs.add(realpathSync(dir));
}

/** 도구를 부른 것 하나. */
function call(run, { name, input = {} }, cwd) {
  if (name === 'AskUserQuestion') run.planned = true;
  run.turn.asked.push(JSON.stringify(input));
  if (typeof input.command !== 'string' || !TOOL.test(input.command) || !cwd) return;
  for (const dir of foldersIn(input.command, cwd)) look(run, dir);
}

/** 기록에서 본 이 스킬의 마지막 실행, 없으면 null. */
export function runOf(jsonl) {
  let run = null;
  for (const e of jsonl.split('\n').map(parsed)) {
    if (!e || e.isSidechain) continue;
    const word = isNewWord(e) && !isNotice(e), named = skillsIn(e), mine = named.find((s) => MINE.test(s.name));
    if (mine) run = begin(e, mine.args);
    else if (run && word) hear(run, e, named);
    if (!run) continue;
    if (e.cwd) look(run, e.cwd);
    if (e.type === 'assistant') for (const c of itemsOf(e, 'tool_use')) call(run, c, e.cwd);
    const text = textOf(e.message?.content);
    if (e.isMeta && text.startsWith(FED)) for (const list of [run.fed, run.turn.fed]) list.push(text);
  }
  return run;
}

const planFirst = [
  `${UNPLANNED} 요청이 자세한 것은 계획 승인이 아닙니다. 만든 것은 지우지 않고 초안으로 두고, 더 만들거나 찍거나 렌더하지 않습니다.`,
  '[지금 할 일] 계획 승인: SKILL.md 의 흐름 1에 있는 틀을 "전할 메시지:" 행부터 모두 채워 마지막 답으로 보이고 승인을 청합니다. 초안을 이미 만들었다는 것을 한 줄로 알립니다.',
  `승인을 청하는 말 바로 앞의 행: ${AFTER}`,
  `이 대화에서 사용자가 이미 계획을 승인했거나 묻지 말라고 했으면 앞 답을 그대로 다시 보냅니다. ${KEEP}`,
].join('\n');

/** 계획인 답에 빠진 행을 넣으라는 이유, 빠진 것이 없거나 계획이 아니면 ''. */
function gapsReason(answer) {
  if (!/계획/.test(answer) || !/승인/.test(answer)) return '';
  const rows = [
    !/전할\s*메시지/.test(answer) && '- 첫 행: "전할 메시지: <한 문장>". 보는 사람이 알게 될 것이고, 화면의 제목이 아닙니다.',
    !COMMAND.test(answer) && `- 승인을 청하는 말 바로 앞의 행: ${AFTER}`,
  ].filter(Boolean);
  if (!rows.length) return '';
  return [
    `${GAPS} 다음을 넣습니다.`, ...rows,
    `[지금 할 일] SKILL.md 의 흐름 1에 있는 틀의 다른 행도 빠진 것이 없는지 본 뒤 계획 전체를 다시 보냅니다. 앞 답이 계획이 아니면 그대로 다시 보냅니다. ${KEEP}`,
  ].join('\n');
}

const reviewFirst = (dir, text) => [
  `${LEFT} 그림이나 영상의 경로를 답에 적거나 직접 열어 본 것은 검토 페이지를 대신하지 않습니다. 사용자가 이미 대화로 승인했어도 기록이 있어야 합니다. 같은 턴에서 이어 합니다.`,
  `[지금 할 일] ${text}`,
  `그것이 끝나면 실행합니다: node "${GATE}" next "${dir}"`,
  '[지금 할 일] 이 또 나오면 그대로 하고, [기다림] 이나 [검토 끝] 이 나오면 검토 페이지의 주소나 결과를 넣어 답을 다시 씁니다. 승인 명령은 사용자가 승인한 것에만 씁니다.',
  '사용자가 검토 페이지를 원하지 않거나 볼 브라우저가 없다고 말했을 때만 gate.mjs 의 open 에 --no-page "<그 말>" 을 붙입니다.',
  `명령이 실패해 할 수 없으면 그 오류와 빠진 단계를 답에 적고 끝냅니다. ${KEEP}`,
].join('\n');

/** 계획이 빠졌거나 승인받지 않은 첫 턴의 이유, 아니면 ''. */
function planReason(run, dirs, answer) {
  const told = run.turn.fed.some((x) => x.includes(UNPLANNED) || x.includes(GAPS));
  if (told) return '';
  return dirs.length ? planFirst : gapsReason(answer);
}

/** 프로젝트 하나에 남은 검토의 이유, 아니면 ''. */
async function leftReason(run, dir) {
  const { state, text } = await reviewLeft(dir);
  if (state !== 'todo' || run.fed.filter((x) => x.includes(`[지금 할 일] ${text}\n`)).length >= LIMIT) return '';
  return reviewFirst(dir, text);
}

const some = (list) => Array.isArray(list) && list.length > 0;

/** 막을 출력, 아니면 null. */
export async function decide(input, { env = process.env, read = readTail } = {}) {
  if (env.BANKER_NO_REVIEW_CONTINUE || !input?.transcript_path || input.agent_id || typeof input.last_assistant_message !== 'string') return null;
  if (running(input) || some(input.session_crons)) return null;
  const run = runOf(read(input.transcript_path));
  if (!run || run.over || run.turn.quit || run.turn.fed.length >= LIMIT || (input.stop_hook_active && !run.turn.fed.length)) return null;
  const dirs = [...run.dirs].filter((dir) => madeAt(dir) > run.since); // 앞서 있던 프로젝트의 것은 이 실행의 일이 아님
  const block = (reason) => ({ decision: 'block', reason });
  if (!run.planned) {
    const reason = planReason(run, dirs, input.last_assistant_message);
    return reason ? block(reason) : null;
  }
  for (const dir of dirs.filter((d) => run.turn.asked.some((x) => TOOL.test(x) || x.includes(basename(d))))) {
    const reason = await leftReason(run, dir);
    if (reason) return block(reason);
  }
  return null;
}

/** 훅 입력 글로 낼 출력 줄. 막지 않거나 오류면 ''. */
export async function run(raw, more) {
  try {
    const out = await decide(JSON.parse(raw.replace(/^\uFEFF/, '')), more);
    return out ? `${ascii(JSON.stringify(out))}\n` : '';
  } catch {
    return '';
  }
}

const invokedDirectly = () => {
  const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
  return Boolean(process.argv[1]) && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url));
};

if (readStdin && invokedDirectly()) readStdin().catch(() => '').then(run).then((out) => process.stdout.write(out));
