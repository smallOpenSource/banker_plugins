#!/usr/bin/env node
/*
 * 스킬의 스크립트가 낸 "보낼 글" 이 마지막 답에 있는지 보는 Stop 훅(Claude Code). hooks.json 이 아니라 스킬의 SKILL.md
 * 앞머리 hooks: 에서 부르므로, 그 스킬을 부른 세션에서만 돈다. 글자 그대로 보내라고 적어도 모델이 새로 써서 할 말이
 * 빠지거나 거짓이 되는 일이 되풀이돼 둔다.
 *
 *   node reply-check.mjs <스크립트 파일 이름>     예: vbg.mjs. setup-check. 처럼 점으로 끝나면 .sh 와 .ps1 둘 다
 *
 * - 스크립트는 한 줄에 표지만 둔다: `[보낼 글]`, 글, `[보낼 글 끝]`. 이번에는 보낼 글이 없다고 할 때는 `[보낼 글 없음]`.
 *   앞에 낸 글을 거둔다.
 * - 기록(transcript_path)에서 이번 턴의 도구 결과만 본다. 명령에 <스크립트 파일 이름> 이 든 도구와, 그 명령이 뒤에서 돌 때
 *   그 결과를 읽은 도구의 것이다. 마지막 글이 마지막 답에 없으면 막고 그 글을 이유에 넣는다. 막은 뒤의 답에 빠진 줄이 있으면 한 번 더
 *   막는다(한 턴에 두 번까지, 기록에 남은 이 훅의 말을 셈). 이유에 든 글을 이미 보낸 것으로 여겨 "이 글 위에 적힌 항목은" 만 보낸 세션이 있었다.
 * - 글을 내는 명령(EMITTERS)을 다시 불렀으면 앞의 글은 낡은 것이라 요구하지 않는다. 새 글이 출력에 없으면(파일로 돌림, head 나 tail 로
 *   자름) 앞의 글을 요구하지 않고, 그 출력을 돌린 파일을 읽은 도구의 결과에 글이 있으면 그것을 본다. 앞의 실행이 남긴 파일은 보지 않는다.
 *   글을 내지 않는 명령은 앞의 글을 거두지 않는다.
 * - 설치 스킬의 setup-check 는 명령 이름 없이 부르는 것이 곧 글을 내는 실행이다. 한 턴에 여러 스킬의 것을 부르므로 스킬마다 마지막 글을
 *   모아, 답에 빠진 것을 한 번에 돌려준다. 어느 스킬의 것인지는 글 뒤의 `[다음 물음]` 줄에 든 경로로, 없으면 명령으로 안다. 둘 다 모르는
 *   실행이 있으면 그 뒤로는 마지막 글 하나만 본다.
 * - setup-check 는 돌리지 않은 때도 한 번 막고 칠 명령을 준다: 부른 설치 스킬의 것을 그 뒤로 한 번도 돌리지 않았거나, 잰 뒤에 사용자가
 *   새 터미널을 물었는데 다시 재지 않은 턴. 명령을 하나도 돌리지 않은 턴, 뒤에서 도는 일이 있는 턴, 물음으로 끝난 답, 사용자가
 *   그만두라고 한 때, 설치 스킬이 아닌 스킬을 부른 턴(그 턴에 함께 부른 설치 스킬은 빼고)은 막지 않는다. 앞의 것은 한 번 막은 뒤 다시 요구하지 않는다.
 * - 빈칸과 줄바꿈의 차이, 인용 표시(>), 한글의 조합 방식(macOS 파일 이름)은 같은 것으로 본다.
 * - 막지 않는 때: 이미 막은 뒤(stop_hook_active. 글의 줄이 여전히 빠진 때는 위, interview.mjs 는 아래), 하위 에이전트(agent_id), 글을 낸 뒤에 사용자가 새 말을 한 때, 기록이나
 *   마지막 답을 읽지 못한 때. 어떤 오류도 삼키고 항상 exit 0.
 * - interview.mjs(ultra-interview)는 글을 내지 않고 끝낸 턴도 막는다. 조사가 막혔다는 사정을 답으로 보내고 끝낸 세션이 여섯 번
 *   있었다. 시작했거나(new) 돌려보낸 뒤 글이 나오지 않았으면 할 일과 명령을 이유에 넣어 한 턴에 세 번까지, 스크립트를 부르지 않은
 *   뒤 턴에서는 모두 합쳐 한 번만 막는다. 여러 번 막으므로 stop_hook_active 가 아니라 기록에 남은 이 훅의 말을 센다. 뒤에서 도는
 *   일이 있거나 사용자가 그만두라고 했으면 막지 않는다. `[넘길 글]`(다른 스킬이 부른 때)은 글이 나온 것이고 답으로 보내지 않는다.
 * - lfm-report.mjs(lfm)도 같은 횟수로 막는다. 검사가 두 번 돌려보내자 "통과하지 못했다" 는 답으로 끝낸 세션이 있었다. 마지막 검사가
 *   청한 것과 명령은 new 가 만든 폴더의 기록(.start.json)에서 읽는다. 둘째부터는 되풀이하지 않고, 하나도 돌려보내지 않는 finish 하나만 청한다. 돌려보낸 채 폴더가 없어졌고 clean 이 지운 자취가 없으면 한 턴에 한 번 막는다. clean 이 지웠거나, 다른 스킬이 불렀거나(--next),
 *   이번 턴에 다른 스킬도 불렀거나, 글이 이미 나왔으면 막지 않는다. 검사를 한 번도 받지 않은 때는 "웹 조사 불가" 와 물음으로 끝낸 답, 스크립트를 부르지 않은 뒤 턴도 둔다.
 * - research-report.mjs(deep-research)도 lfm 과 같은 횟수로, 같은 까닭으로 막는다. 조사만 하고 "검증 절차를 거치지 않았다" 고 스스로 적은 답으로 끝낸
 *   세션이 있었다. 할 일은 기록에 남은 마지막 check 나 offline 의 출력에서 읽는다. 이 대화에서 스스로 불린 deep-research 만 보므로 다른 스킬이 부른 턴에는
 *   낸 글도 요구하지 않는다. 검증자가 뒤에서 도는 동안, 폴더가 없거나 거기 report.md 가 있는 때, 스크립트를 부르지 않은 뒤 턴(돌려보낸 채가 아니면)도 둔다.
 *   물음으로 끝난 답은 돌려보낸 채일 때만 막는다. check 전의 물음은 범위를 묻는 것일 수 있어 두므로, 손으로 쓴 결론 뒤에 물음을 붙인 답도 그때는 지나간다(한계).
 *   손으로 쓴 "웹 조사 불가" 는 한 번만 막는다. offline 이 정말 막혔는지 재지만, 파일을 쓸 수 없는 세션은 손으로 쓸 수밖에 없다.
 * - interview.mjs 의 글 아래에 덧붙인 말이 그 글이나 기록과 다르면 한 턴에 한 번 막고 다른 줄을 모두 알려 준다(straysIn). 표에 "쓰지 않음" 이라고 한 3년을
 *   "추천으로 정한 값" 이라 하고, 이 세션이 고친 items.json 을 "제가 고친 것이 아니라" 고 한 세션이 있었다. 덧붙인 줄의 수로는 막지 않는다. 지난
 *   세션의 95턴 가운데 34턴이 두 줄을 넘었고 거의 모두 맞는 말이었다.
 * - ultra-chain 이 부른 인터뷰는 연쇄의 글이 마지막 답이다. 연쇄가 --auto 로 도는 동안과 인터뷰를 시작한 뒤에 연쇄가 끝났으면
 *   요구하지 않는다(chain-stop.mjs 의 ownsAnswer). 연쇄가 사용자에게 물을 수 있으면(--auto 아님) 인터뷰의 질문을 그대로 본다.
 *   연쇄가 부른 lfm 이 --next 없이 돌아 `[보낼 글]` 을 냈을 때도 같다. lfm 은 묻지 않으므로 --auto 가 아니어도 요구하지 않는다.
 * - ultra-interview, deep-research, rfp-author 가 부른 lfm 과 deep-research 의 글도 요구하지 않는다(servesOther). lfm 의 "조사 못 함" 을 인터뷰의 답 뒤에
 *   요구해, 조사 표와 물음이 마지막 답에서 사라진 세션이 있었다(278r).
 * - lfm 만 부른 턴이면(명령이나 Skill 로 부른 스킬이 lfm 뿐) 낸 글 말고 다른 글이 더 있어도 막는다. 검사를 지난 글 뒤에 모델이 붙인 "보고"
 *   절이 그 글의 근거를 없다고 한 세션이 있었다. 지우지 못한 파일을 알리는 줄(`지우지 못한 것: `)은 둔다. 다른 스킬도 부른 턴의 말은 막지 않는다.
 * - visual-loop.mjs(visual-ralph)도 낸 글만 보내게 한 턴에 한 번 막는다. 보고 뒤에 "값은 바꾸지 않았다" 고 거짓을 덧붙인 세션이 있었다. 그 스킬과
 *   그것이 부르는 스킬(VISUAL_OWN)만 부른 턴이고, 이 대화에서 앞서 ultra-chain 이나 all-in-one 을 부르지 않았을 때만이다. 안쪽의 OMC ralph 도
 *   Stop 훅으로 막으므로 stop_hook_active 가 아니라 기록에 남은 이 훅의 말을 센다.
 * - vendor-check.mjs(rfp-author)도 그 스킬을 부른 턴에서는 낸 글만 보내게 한 번 막는다. 글은 "고쳐졌는지는 재지 않았다" 고 했는데 "지적은 모두
 *   반영했고 다시 읽어 확인했다" 고 덧붙인 세션이 있었다. 뒤 턴의 물음에 답하며 붙인 말과, 다른 스킬(VENDOR_OWN 밖)도 부른 턴의 말은 막지 않는다.
 * - handoff.mjs(single-mockup)는 명령 이름 없이 부르는 것이 곧 글을 내는 실행이다(--help 는 빼고). 검토가 되풀이되자 할 일을 받고도 "수렴하지 않아
 *   멈춘다" 며 어느 쪽으로 할지 물은 세션이 있어, 이번 턴의 마지막 출력이 할 일이면 lfm 과 같은 횟수로 막는다. 그 할 일이 1묶음 질문이거나, 좌석이나
 *   검사가 뒤에서 돌거나, 이어 보낸 좌석이 끝났다는 알림이 아직 기록에 없거나, 명령을 돌리지 않은 턴은 막지 않는다. 좌석과 검사가 아닌 뒤의 명령(원본 서버)은 기다리는 일로 보지 않는다.
 * - 글을 못 보고 만든 보고도 한 번 막고, 자르지 않고 다시 돌리라고 한다(설치 스킬, 인터뷰, lfm, deep-research, visual-ralph, play-qa 는 빼고). merge 를 tail 로 잘라 새 글을
 *   못 보고는 앞의 글을 고쳐 `[보낼 글]` 로 감싸 보낸 세션이 있었다. 표지로 감싼 글이 도구의 출력(이번 턴에 다시 불렀으면 이번 턴의 것)에 없거나,
 *   이번 턴에 다시 불러 글을 보지 못했는데 답에 앞의 글의 첫 줄이 있는 때다. 이번 턴에 본 낡은 글을 그대로 보낸 것은 막지 않는다.
 * - 표지가 한쪽만 보인 출력(head 나 tail 로 자름)으로 끝낸 답도 한 턴에 한 번 막고, 자르지 않고 다시 돌리라고 한다(play-qa 는 파일을 보므로 빼고). 여는 표지만
 *   보고 "보낼 글도 나오지 않았다" 고 답한 single-mockup 세션이 있었다. 여는 표지는 글이 나온 것이라 할 일로 막지도 않고, 닫는 표지가 없어 요구할 글도 없었다.
 * - play-qa.mjs(play-qa)는 이번 턴에 돌린 게임 폴더의 기록(state.json, plan.json, report.md)을 본다. report 가 돌려보낸 뒤나 run 만 하고
 *   판정표를 손으로 써서 끝낸 세션이 있었다. 보고 글이 없으면 다음 명령을 주며 한 턴에 세 번까지, 나온 글이 답에 없으면 한 번 막는다. 게임이
 *   둘이면 둘 다 보고, 같은 게임을 다시 열었으면 마지막에 돌린 폴더만 본다. 다른 스킬이 불렀거나, 브라우저나 게임이 열리지 않았거나, 물음으로 끝난 답은 막지 않는다.
 * - studio.py(cinetic-studio)는 파이썬으로 부른다(`<파이썬> -B -X utf8 ".../studio.py" report`). 낸 글을 요약으로 새로 써서 "까닭을 적고 넘긴 것" 줄이 빠지고
 *   고치기 전의 초 수가 실린 세션이 있었다(276m). 글 아래에 덧붙인 음원 표기 목록은 막지 않고, 글을 내지 않고 끝낸 턴도 막지 않는다.
 * - 도구 결과는 마지막 답을 청하기 전에 기록에 쓰이므로 기다리지 않는다. 마지막 답은 늦게 쓰일 수 있어 기록이 아니라 훅 입력
 *   (last_assistant_message)에서 읽는다.
 * - 출력은 ASCII JSON 한 줄이다(한글은 \uXXXX): Windows PowerShell 은 자기 코드 페이지로 글을 다시 쓸 수 있다.
 */
import { closeSync, existsSync, openSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ownsAnswer } from '../skills/ultra-chain/references/chain-stop.mjs';

const TAIL = 32 << 20; // 연 그림이 든 기록은 큼
const OPEN = '[보낼 글]';
const CLOSE = '[보낼 글 끝]';
const NONE = '[보낼 글 없음]';
const HANDED = '[넘길 글]'; // 부른 스킬에 넘긴 글. 답으로 보내지 않음. 앞만 잘라 본 출력(head)도 있어 여는 표지를 봄
const SETUP = 'setup-check.'; // 부르는 것 자체가 글을 냄
const EMITTERS = { 'vbg.mjs': 'page|merge', 'interview.mjs': 'ask|final', 'lfm-report.mjs': 'check|finish', 'research-report.mjs': 'check|offline', 'visual-loop.mjs': 'report', 'vendor-check.mjs': 'final', 'play-qa.mjs': 'report', 'studio.py': 'report' }; // 스크립트마다 보낼 글을 내는 명령
const INTERVIEW = 'interview.mjs';
const LFM = 'lfm-report.mjs';
const RESEARCH = 'research-report.mjs';
const VISUAL = 'visual-loop.mjs';
const PLAY = 'play-qa.mjs';
const VENDOR = 'vendor-check.mjs';
const STUDIO = 'studio.py'; // cinetic-studio. 파이썬으로 부름
const MOCKUP = 'handoff.mjs'; // 명령 이름이 없음
export const FED = 'Stop hook feedback:'; // 막은 이유가 기록에 남는 꼴(Claude Code 2.1.353)
const UNSENT_REPLY = '마지막 답에 스크립트가 낸 보낼 글이 없습니다.';
const EXTRA_REPLY = '마지막 답에 스크립트가 낸 보낼 글 말고 다른 글이 더 있습니다.';
const CUT_REPLY = '스크립트가 낸 보낼 글이 잘려 일부만 보였습니다.';
const STRAY_REPLY = '마지막 답에 덧붙인 말이 스크립트가 낸 글이나 이 대화의 기록과 다릅니다.';
const MADE_REPLY = '마지막 답의 보낼 글이 스크립트의 출력에 없습니다.';

export function readTail(file) {
  const size = statSync(file).size;
  const start = Math.max(0, size - TAIL);
  const buf = Buffer.alloc(size - start);
  const fd = openSync(file, 'r');
  try {
    readSync(fd, buf, 0, buf.length, start);
  } finally {
    closeSync(fd);
  }
  return buf.toString('utf8');
}

export function parsed(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null; // 잘린 첫 줄이나 아직 덜 쓴 끝 줄
  }
}

export const itemsOf = (e, type) => (Array.isArray(e.message?.content) ? e.message.content.filter((c) => c?.type === type) : []);

/** 사용자가 새로 한 말인지. 도구 결과, 스킬 글과 훅의 말(isMeta), 줄인 대화의 요약은 아님. 도는 동안 넣은 말은 queued_command 로 남음. */
export function isNewWord(e) {
  if (e.type === 'attachment') return e.attachment?.type === 'queued_command' && e.attachment.commandMode !== 'task-notification';
  return e.type === 'user' && !e.isMeta && !e.isCompactSummary && !itemsOf(e, 'tool_result').length;
}

export const isNotice = (e) => textOf(e.message?.content).startsWith('<task-notification>'); // 뒤에서 끝난 일의 알림

export const textOf = (content) => (typeof content === 'string' ? content : (Array.isArray(content) ? content : []).filter((c) => c?.type === 'text').map((c) => c.text).join('\n'));

/** 도구 결과 하나가 정한 것: 보낼 글, 없음(''), 또는 정한 것이 없음(null). 표지는 줄 하나를 다 차지한 것만. 파일로 읽은 것은 줄 번호를 뗌. */
export function replyIn(text) {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/^\s*\d+[\t→]/, ''));
  const marks = lines.map((l) => l.trim());
  const end = marks.lastIndexOf(CLOSE);
  if (Math.max(marks.lastIndexOf(NONE), marks.lastIndexOf(HANDED)) > end) return '';
  const start = end < 0 ? -1 : marks.lastIndexOf(OPEN, end);
  return start < 0 ? null : lines.slice(start + 1, end).join('\n');
}

/** 보낼 글의 표지가 한쪽만 보이는 출력인지. */
function isHalf(text) {
  const marks = text.split(/\r?\n/).map((l) => l.replace(/^\s*\d+[\t→]/, '').trim()), open = marks.lastIndexOf(OPEN), close = marks.lastIndexOf(CLOSE);
  if (Math.max(marks.lastIndexOf(NONE), marks.lastIndexOf(HANDED)) > Math.max(open, close)) return false;
  return open > close || (close >= 0 && open < 0);
}

/** 도구에 준 것. lfm 의 --next 에 적어 넘긴 명령은 실행한 것이 아니므로 뺌. */
const askedOf = (input) => (typeof input?.command === 'string' ? input.command.replace(/--next\s+(?:"(?:[^"\\]|\\.)*"|'[^']*')/g, '') : JSON.stringify(input ?? {}));

const quoted = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const MOCKUP_RUN = /\bnode(?:\.exe)?["']?\s+(?:"[^"\n]*handoff\.mjs"|'[^'\n]*handoff\.mjs'|[^\s"'`;|&]*handoff\.mjs|"?\$\{?\w+\}?"?)(?=\s)(?!\s+["']?(?:--help|-h)\b)/g;

/** 명령에서 글을 내는 실행(마지막 것). 스크립트의 경로나 그것을 담은 변수 바로 뒤에 명령 이름이 옴. */
function emitsIn(asked, script) {
  if (!EMITTERS[script] && script !== MOCKUP) return [];
  const run = script === MOCKUP ? MOCKUP_RUN : new RegExp(`(?:${quoted(script)}|\\$\\{?\\w+(?:\\[@\\])?\\}?)["']*[\\s\\\\\`]+["']?(?:${EMITTERS[script]})(?![\\w.-])`, 'g');
  return [...asked.matchAll(run)].slice(-1).map((m) => ({ start: m.index, end: m.index + m[0].length, place: '' }));
}

const WORD = /(?:"(?:\\"|[^"\n])*"|'[^'\n]*'|[^\s"'`;|&()<>])+|[\n`;|&()<>]/g;
const SHELL = /^(?:.*[\\/])?(?:bash|sh|zsh|dash|pwsh|powershell)(?:\.exe)?$/i;
const AHEAD = /^(?:[A-Za-z_]\w*=.*|\$\w+|=|\{|!|-.+|[\d.]+[smh]?|if|then|else|do|exec|time|env|sudo|nohup|command|timeout|source|\.|wsl(?:\.exe)?)$/;
const INLINE = /(\b(?:bash|sh|zsh|pwsh|powershell)(?:\.exe)?["']?(?:\s+[\w-]+){0,8}?\s+-(?:\w*c|command))\s(["'])([^]*?)(?<!\\)\2/gi;

/** 자리를 바꾸지 않고 읽기 쉽게 고침: here-doc 의 글은 지우고, 이은 줄은 붙이고, bash -c "..." 와 "$(...)" 의 안쪽은 따옴표에서 꺼냄. */
const opened = (command) => command
  .replace(/(<<-?\s*["']?(\w+)["']?[^\n]*\n)([^]*?\n)(?=\s*\2\s*(?:\n|$))/g, (m, head, _, body) => head + body.replace(/[^\n]/g, ' '))
  .replace(/[\\`]\n/g, '  ')
  .replace(INLINE, (m, head, q, body) => `${head} ;${body.replace(/\\"/g, ' "')};`)
  .replace(/"\$\(/g, ' $(').replace(/\)"/g, ') ');

/** 앞에 온 낱말들로 보아 다음 낱말의 스크립트가 도는지. cat, ls, [ -f ] 에 준 경로와 변수에 넣은 경로는 아님. */
function runsNext(before) {
  const at = before.findIndex((w) => !AHEAD.test(w));
  if (at < 0) return before[before.length - 1] !== '=';
  const args = before.slice(at + 1);
  return SHELL.test(before[at]) && !args.includes('-n') && args.every((w, i) => w.startsWith('-') || (i > 0 && args[i - 1].startsWith('-')));
}

/** 변수에 넣는 낱말이면 [이름, 값]: S=/a, $s = "C:\a" */
function assignedIn(word, before) {
  const sh = /^([A-Za-z_]\w*)=(.+)$/.exec(word);
  if (sh) return sh.slice(1);
  const name = before[before.length - 1] === '=' && /^\$(\w+)$/.exec(before[before.length - 2]);
  return name ? [name[1], word] : null;
}

/** 명령에서 setup-check 를 실행한 것들. place 는 그 스킬의 폴더 이름이고, 같은 명령에서 알 수 없으면 ''. */
function setupRuns(asked) {
  const found = [], vars = new Map();
  let before = [];
  for (const m of opened(asked).matchAll(WORD)) {
    if (/^[\n`;|&()<>]$/.test(m[0])) { before = /[<>]/.test(m[0]) ? [m[0]] : []; continue; }
    const word = m[0].replace(/["']/g, '').trim().replace(/\$\{?(\w+)\}?/g, (all, name) => vars.get(name) ?? all);
    const set = assignedIn(word, before);
    if (set) vars.set(...set);
    else if (/setup-check\.(?:sh|ps1)$/.test(word) && runsNext(before)) found.push({ start: m.index, end: m.index + m[0].length, place: /(?:^|[\\/])([^\\/$]+)[\\/]+scripts[\\/]+setup-check\.\w+$/.exec(word)?.[1] ?? '' });
    before.push(word);
  }
  return found;
}

/** 도구에 준 것에서 script 가 글을 내는 실행들: {start, end, place}. */
function runsIn(input, script) {
  if (typeof input?.command !== 'string') return [];
  return script === SETUP ? setupRuns(askedOf(input)) : emitsIn(askedOf(input), script);
}

const REDIRECT = /(?:^|[^\d&=>-])[1&*]?>{1,2}\|?\s*("[^"]+"|'[^']+'|[^\s;|&()<>"']+)/g; // 2> 와 >&1 은 아님
const WRITER = /\b(?:tee|Tee-Object|Out-File|Set-Content)\b([^|;&\n)]*)/gi;
/** tee 와 PowerShell 의 쓰는 명령이 받은 파일. -Encoding 과 -Width 는 값이 따로 옴. */
const written = (args) => (args.replace(/\s-(?:enc\w*|width)\s+\S+/gi, ' ').match(/"[^"]*"|'[^']*'|\S+/g) ?? []).find((t) => !t.startsWith('-')) ?? '';

/** 명령의 표준 출력을 받은 파일의 이름들. 뒤에 다른 꼴의 경로로 읽을 수 있어 마지막 이름만 봄. */
function filesOf(command) {
  const paths = [...command.matchAll(REDIRECT)].map((m) => m[1]).concat([...command.matchAll(WRITER)].map((m) => written(m[1])));
  return paths.map((x) => x.replace(/["']/g, '').split(/[\\/]/).pop()).filter((name) => /\p{L}/u.test(name) && !/^(?:null|\$null|nul)$/i.test(name));
}

/** place 의 앞의 것을 value 로 바꿈. 자리를 모르면('') 무엇이 낡았는지 알 수 없어 모두 거두고, 알면 자리를 모르던 것도 거둠. */
function renew(byPlace, place, value) {
  if (!place) byPlace.clear();
  for (const old of ['', place]) byPlace.delete(old);
  byPlace.set(place, value);
}

/** script 를 부른 도구 호출을 모음. sources 는 뒤에 다른 도구로 읽을 출력(뒤에서 도는 일의 번호, 파일 이름)과 그것을 낸 실행들. */
function callsOf(script) {
  const calls = new Map();
  const sources = new Map();
  const latest = new Map(); // 자리마다 글을 내는 마지막 실행
  let newest = null; // 자리를 가리지 않은 마지막 실행
  const isStale = (run) => ('after' in run ? run.after !== newest : latest.get(run.place) !== run);
  const seen = (asked) => [...sources.values()].map((x) => ({ at: x.at(asked), runs: x.runs })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at).flatMap((x) => x.runs);
  return {
    add(id, input) {
      const asked = askedOf(input), from = seen(asked);
      if (calls.has(id) || !(asked.includes(script) || from.length)) return;
      const runs = runsIn(input, script);
      const mixed = script === LFM && runsIn(input, INTERVIEW).length > 0; // 출력의 보낼 글은 인터뷰의 것
      runs.forEach((run, i) => {
        renew(latest, run.place, run);
        newest = run;
        for (const name of mixed ? [] : filesOf(asked.slice(run.end, runs[i + 1]?.start))) {
          const whole = new RegExp(`(?<![\\p{L}\\p{N}_.-])${quoted(name)}(?![\\p{L}\\p{N}_-]|\\.\\w)`, 'u');
          sources.set(name, { runs: [run], at: (text) => text.search(whole) });
        }
      });
      calls.set(id, { asked, mixed, emits: runs.length > 0, runs: runs.length ? runs : from, after: newest });
    },
    /** 결과 하나. 앞의 실행이 남긴 출력만 읽은 것이면 null. runs 는 이 결과의 글을 낸 실행들이고, 알 수 없으면 빔. */
    result(id, text) {
      const call = calls.get(id), job = /(?:background[^\n]*\bID: |^Output too large[^\n]*[\\/])(\w+)/m.exec(text)?.[1]; // 뒤의 것은 길어서 파일로 간 출력
      if (!call) return null;
      if (call.mixed) return call.emits ? { ...call, text: '' } : null;
      if (job) sources.set(job, { runs: call.runs.length ? call.runs : [{ place: '', after: call.after }], at: (asked) => asked.indexOf(job) });
      const runs = call.runs.map((run) => ({ place: run.place, stale: isStale(run) }));
      return !call.emits && runs.length && runs.every((x) => x.stale) ? null : { asked: call.asked, text, emits: call.emits, runs };
    },
  };
}

/** 기록에서 차례대로: 사용자의 새 말 {word}, Stop 훅이 막은 이유 {fed}, script 를 부른 도구의 결과 {asked, text, emits, runs, at}. at 은 줄 번호. */
function* eventsOf(jsonl, script) {
  const calls = callsOf(script);
  for (const [at, line] of jsonl.split('\n').entries()) {
    const e = parsed(line);
    if (!e || e.isSidechain) continue;
    if (isNewWord(e)) yield { word: textOf(e.attachment ? e.attachment.prompt : e.message?.content) };
    if (e.type === 'assistant') for (const c of itemsOf(e, 'tool_use')) calls.add(c.id, c.input);
    if (e.isMeta && textOf(e.message?.content).startsWith(FED)) yield { fed: textOf(e.message.content) };
    if (e.type === 'user') yield* itemsOf(e, 'tool_result').map((c) => calls.result(c.tool_use_id, textOf(c.content))).filter(Boolean).map((x) => ({ ...x, at }));
  }
}

const OWNER = /^[ \t]*(?:\d+[\t→])?\[다음 물음\][^\n]*?[\\/]([^\\/\n]+)[\\/]+scripts[\\/]+setup-check\.\w/m;

/** 결과 하나에서 자리마다 새로 정해진 글 [자리, 글]. 글이 여럿인데 어느 실행의 것인지 가를 수 없으면 자리를 모르는 마지막 글 하나. */
function placedIn({ text, emits, runs }) {
  const last = replyIn(text), places = new Set(runs.map((x) => x.place));
  if (last === null) return emits ? runs.map((x) => [x.place, '']) : [];
  const parts = text.split(/^(?=[ \t]*(?:\d+[\t→])?\[보낼 글\]\s*$)/m).filter((x) => replyIn(x) !== null);
  const each = parts.map(replyIn), owners = parts.map((x) => OWNER.exec(x)?.[1]);
  if (owners.every(Boolean)) return owners.map((owner, i) => [owner, each[i]]).filter(([owner]) => !runs.some((x) => x.stale && x.place === owner));
  if (places.size === 1) return [[runs[0].place, last]];
  if (places.has('') || each.length !== runs.length) return [['', last]];
  return runs.map((x, i) => [x.place, each[i], x.stale]).filter((x) => !x[2]);
}

/** 이번 턴에 script 가 낸 보낼 글. replies 는 자리마다 마지막 실행의 것이고 없거나 보지 못한 것은 빠짐. shown 은 낡은 것까지 쳐서 마지막에 본 것. */
export function repliesOf(jsonl, script) {
  const byPlace = new Map();
  let shown = '';
  for (const e of eventsOf(jsonl, script)) {
    if (e.word !== undefined) { byPlace.clear(); shown = ''; }
    if (e.text === undefined) continue;
    shown = replyIn(e.text) ?? shown;
    for (const [place, reply] of placedIn(e)) renew(byPlace, place, reply);
  }
  return { replies: [...byPlace.values()].filter((x) => plain(x)), shown };
}
export const replyOf = (jsonl, script) => repliesOf(jsonl, script).replies.pop() ?? '';

// ---------- 글을 내지 않고 끝낸 인터뷰, lfm, deep-research ----------
const MOCKUP_UNFINISHED = 'single-mockup 의 넘김이 아직 끝나지 않았습니다.';
const UNFINISHED = '인터뷰의 글이 아직 나오지 않았습니다.', LFM_UNFINISHED = 'lfm 의 글이 아직 나오지 않았습니다.', LFM_GONE = '검사가 남은 채 임시 폴더가 지워졌습니다.', RESEARCH_UNFINISHED = 'deep-research 의 보고서가 아직 나오지 않았습니다.';
const BLOCKS = 3;
const EMITTED = /^\s*(?:\d+[\t→])?\[(?:보낼 글|넘길 글|보낼 글 없음)\]\s*$/m;
const STARTED = /^\s*(\S.*banker-interview-[^\\/\n]+[\\/]items\.json)\s*$/m; // new 의 첫 줄
const REFUSED = /^(?:고칠 것 \d+건\. 보낼 글을|꼴은 모두 맞음\. 보낼 글은|항목은 모두 맞고 [^\n]*보낼 글은)/m;
const GO_ON = /^\[다음 할 일\] /m; // 끝만 잘라 본 출력(tail)
const COMMAND = /node "[^"\n]*interview\.mjs" (?:ask|final)(?: (?:"[^"\n]*"|--[\w-]+|[\d.]+%?))+/g;
export const QUIT = /^\s*(?:그만|멈춰|중단|취소|stop\b|cancel\b|\[Request interrupted)|(?:그만(?:\s*(?:해|하자|할래|두자|둘래|둬))?|멈춰|(?:중단|취소)(?:해|하자)?)\s*(?:줘|주세요|요)?\s*[.!]*\s*$/im;

/**
 * 스크립트마다 다른 것. mark 는 이 훅이 막은 말의 첫 문장, started 는 new 가 낸 자리(1번 묶음), refused 와 command 는 돌려보낸 출력의 첫머리와
 * 거기 든 명령, ended 는 글 없이 끝냈다는 출력, first 는 출력에 명령이 없을 때의 명령, reason 은 막을 이유.
 */
const KINDS = {
  [INTERVIEW]: { mark: UNFINISHED, started: STARTED, refused: REFUSED, command: COMMAND, first: (asked, file) => commandFor(/\bfinal\b/.test(asked) ? 'final' : 'ask', file), reason: unfinishedInterview },
  [LFM]: {
    mark: LFM_UNFINISHED,
    started: /^\s*((?:[A-Za-z]:|[\\/])[^\n]*banker-lfm-\w+)\s*$/m,
    refused: /^(?:고칠 것 \d+개\. 고친 뒤|폴더를 아직 지우지 않음\.)/m,
    command: /node "[^"\n]*lfm-report\.mjs" check(?: (?:"[^"\n]*"|--full))+/g,
    ended: /^(?:임시 폴더를 지움|이미 없음): /m,
    first: (asked, dir) => lfmCommand('check', join(dir, 'lfm.md'), dir),
    reason: unfinishedLfm,
  },
  [RESEARCH]: {
    mark: RESEARCH_UNFINISHED,
    started: /주장을 ([^\n]+?banker-research-\w+[\\/]research\.json) 에 /,
    refused: /^(?:아직 답을 보낼 때가 아님\.[^\n]*|\[다음 할 일\])\s*\n(?!\s*(?:\[다음 할 일\]\s*)?검색하고 쪽을 열어)/m, // new 도 같은 꼴로 냄
    command: /node "[^"\n]*research-report\.mjs" check "[^"\n]*"/g,
    first: (asked, file) => (/\boffline\b/.test(asked) ? researchCommand('offline', join(dirname(file), 'offline.json')) : researchCommand('check', file)),
    reason: unfinishedResearch,
  },
  [MOCKUP]: {
    mark: MOCKUP_UNFINISHED,
    started: /(?!)/, // 새 폴더를 내는 명령이 없음
    refused: /^\s*(?:\d+[\t→])?(?:\[다음 할 일\] |\{"tool":"handoff","ok":false,"exit":1,)/m, // 뒤의 것은 끝만 잘라 본 출력(tail)
    command: /(?!)/g, // 출력에 명령이 없어 앞에서 돌린 것을 씀
    ended: /^\s*(?:\d+[\t→])?(?:\[다음 할 일\] 사용자에게 1묶음|\{"tool":"handoff",(?:"ok":\w+,"exit":0,|[^\n]*"next":"사용자에게 1묶음))/m,
    first: (asked, file, from) => mockupCommand(from),
    reason: unfinishedMockup,
  },
};

const commandFor = (name, file) => `node "${fileURLToPath(new URL(`../skills/ultra-interview/references/${INTERVIEW}`, import.meta.url))}" ${name} "${file || '<항목 파일>'}"`;

/** 돌려보낸 출력이면 거기 든 명령(없으면 ''), 아니면 null. */
function refusalIn(text, kind) {
  const command = (text.match(kind.command) ?? []).pop() ?? '';
  return kind.refused.test(text) || (command && GO_ON.test(text)) ? command : null;
}

/** 도구 결과 하나를 본 뒤의 상태. open 은 글을 받으려면 돌릴 명령, 글이 나왔으면 ''. refused 는 돌려보낸 채인지, brief 는 그 출력, mute 는 묻지 말라고 받았는지. */
function afterRun(before, { asked, text, emits }, kind) {
  const state = { ...before, from: emits ? asked : before.from };
  if (EMITTED.test(text) || kind.ended?.test(text)) return { ...state, open: '', refused: false, past: 0 };
  const begun = kind.started.exec(text)?.[1], file = begun ?? state.file, command = refusalIn(text, kind);
  if (command !== null) return { ...state, file, touched: true, refused: true, brief: text, open: command || kind.first(asked, file, state.from) };
  if (begun) return { ...state, file, touched: true, refused: false, open: kind.first('', file), mute: asked.includes('--no-questions') };
  return { ...state, touched: true, refused: state.refused && !emits }; // 글을 내는 명령이 돌려보낸 표시를 남기지 않음
}

/** 인터뷰, lfm, deep-research 가 어디까지 왔는지. blocks, resent 는 이번 턴에, past 는 글을 낸 뒤로 이 훅이 막은 횟수. fed 는 이번 턴에 어느 훅이든 막았는지. */
export function progressOf(jsonl, script = INTERVIEW) {
  const turn = { touched: false, blocks: 0, gone: 0, resent: 0, strays: 0, fed: false };
  const kind = KINDS[script];
  let state = { file: '', open: '', from: '', refused: false, mute: false, past: 0, ...turn };
  for (const e of eventsOf(jsonl, script)) {
    if (e.text !== undefined) state = afterRun(state, e, kind);
    else if (e.fed !== undefined) {
      const mine = Number(e.fed.includes(kind.mark)), resent = Number([UNSENT_REPLY, EXTRA_REPLY].some((x) => e.fed.includes(x)));
      state = { ...state, fed: true, blocks: state.blocks + mine, gone: state.gone + Number(e.fed.includes(LFM_GONE)), past: state.past + mine, resent: state.resent + resent, strays: state.strays + Number(e.fed.includes(STRAY_REPLY)) };
    } else if (!e.word.startsWith('<task-notification>')) state = { ...state, ...turn, open: QUIT.test(e.word) ? '' : state.open };
  }
  return state;
}

const unfinished = (command) => [
  `${UNFINISHED} 조사가 모자라거나 lfm 이 막혀도 여기서 끝내지 않고, 어느 쪽으로 할지 사용자에게 묻지 않습니다. 같은 턴에서 아래를 차례로 합니다.`,
  '1. 명령에 든 항목 파일에 항목을 씁니다(이미 썼으면 둡니다). 못 한 조사는 한 것만 사실대로 적습니다.',
  '   - lfm 이 결과를 내지 못했으면 "masters": {"failed": "<까닭>", "opened": [{"url": "<lfm 이 연 주소>", "result": "<받은 것>"}]}',
  '   - 웹이 아예 열리지 않았으면 "noWeb": "웹 조사 불가: <오류 그대로>"',
  `2. 실행합니다: ${command}`,
  `3. [다음 할 일] 이 나오면 그대로 하고 다시 실행합니다. 되풀이하면 모자란 것을 적은 글이 반드시 나옵니다. ${OPEN} 이 나오면 그 글을 글자 그대로 마지막 답으로 보냅니다.`,
  '사용자가 그만두라고 직접 말했을 때만 그 말에 맞는 답을 다시 보내고 끝냅니다. 이 확인이 있었다는 말은 하지 않습니다.',
].join('\n');

/** 글이 파일로는 나왔고 답에도 있는지. 출력이 깨지거나 다른 파일로 돌려져 표지를 못 본 때를 가림. */
function sentFromFile(command, answer) {
  const file = /" (?:ask|final) "([^"]+)\.json"/.exec(command)?.[1];
  return ['ask', 'final'].some((name) => {
    try { return plain(answer).includes(plain(readFileSync(`${file}.${name}.md`, 'utf8'))); } catch { return false; }
  });
}

export const running = (input) => (Array.isArray(input.background_tasks) ? input.background_tasks : []).some((t) => t?.status === 'running');

function unfinishedInterview(answer, state) {
  return sentFromFile(state.open, answer) ? '' : unfinished(state.open);
}

const lfmCommand = (name, ...paths) => `node "${fileURLToPath(new URL(`../skills/lfm/scripts/${LFM}`, import.meta.url))}" ${name} ${paths.map((p) => `"${p}"`).join(' ')}`;

const NO_WEB = /^[\s#*]*웹 조사 불가/;
/** 검사를 한 번도 받지 않은 lfm 이 글 없이 끝나도 되는 때: 웹이 막힘, 분야를 좁히는 물음, 스크립트를 부르지 않은 뒤 턴. */
const mayStop = (answer, state) => !state.touched || NO_WEB.test(answer) || (!state.mute && /\?\s*$/.test(answer));

function unfinishedLfm(answer, state, jsonl) {
  const [, file, dir = dirname(file)] = [...state.open.matchAll(/ "([^"]*)"/g)].map((m) => m[1]);
  let start;
  try { start = JSON.parse(readFileSync(join(dir, '.start.json'), 'utf8')); } catch { return existsSync(dir) ? '' : goneReport(state, file, jsonl); }
  if (start.next || (start.sent && !state.refused) || !lfmCalls(jsonl).alone) return '';
  if (!start.again && mayStop(answer, state)) return '';
  return state.blocks > state.gone && start.again && start.file ? closingReport(start, dir, jsonl) : unfinishedReport(start, file, dir);
}

const OUT_ARG = /--out(?:=|\s+)(?:"([^"\n]+)"|'([^'\n]+)'|([^\s<"']+))/;
/** 마지막으로 부른 lfm 이 받은 --out. new 에 넘기지 않아 스크립트가 모를 때 씀. 셸이 풀 글자가 든 것은 버림. */
function outOf(jsonl) {
  const calls = jsonl.split('\n').filter((l) => /lfm/.test(l)).map(parsed).filter((e) => e && !e.isSidechain).flatMap(skillsIn).filter(isLfm);
  const [, ...found] = OUT_ARG.exec(calls.pop()?.args ?? '') ?? [], out = found.find(Boolean) ?? '';
  return /["`$]/.test(out) ? '' : out;
}

/** 한 번 막은 뒤에도 멈췄을 때의 이유. 같은 일을 되풀이해 청하자 세 번 다 멈춘 세션이 있어(272r), 돌려보내지 않는 명령 하나만 청함. */
function closingReport(start, dir, jsonl) {
  const out = start.out ? '' : outOf(jsonl);
  return [
    `${LFM_UNFINISHED} 검사가 청한 것은 더 하지 않아도 됩니다. 사용자에게 묻지 않고, 같은 턴에서 이 명령 하나만 실행합니다: ${lfmCommand('finish', dir)}${out ? ` --out "${resolve(start.cwd ?? '', out)}"` : ''}`,
    `이 명령은 다시 돌려보내지 않습니다. 확인하지 못한 줄은 빼고, 무엇을 왜 뺐고 무엇이 남았는지 한계에 적은 글과 결과 파일을 냅니다. 빈 곳을 지어내 채우지 않습니다.`,
    `${OPEN} 이 나오면 그 출력의 [지금 할 일] 을 하고, 그 글을 글자 그대로 마지막 답으로 보냅니다. 사용자가 그만두라고 직접 말했을 때만 그 말에 맞는 답을 다시 보내고 끝냅니다. 이 확인이 있었다는 말은 하지 않습니다.`,
  ].join('\n');
}

/** 검사가 돌려보낸 채 폴더가 없어졌고 clean 이 지웠다는 출력도 없을 때의 이유. 폴더를 직접 지우고 글 없이 끝낸 세션이 있었다(275w). 한 턴에 한 번만. 없는 폴더를 붙인 check 는 새 폴더를 만들어 이어 간다. */
function goneReport(state, file, jsonl) {
  if (!state.refused || !state.touched || state.gone || !lfmCalls(jsonl).alone) return '';
  const kept = existsSync(file);
  return [
    `${LFM_UNFINISHED} ${LFM_GONE} 사용자에게 묻지 않고, 같은 턴에서 이어 갑니다.`,
    kept ? `결과 파일 ${file} 은 그대로 두고 실행합니다: ${state.open}` : `결과 파일도 없으므로 ${lfmCommand('new', '<중심 방법>')} 을 다시 실행하고, 조사한 것으로 결과를 다시 써서 그 출력에 보인 check 를 실행합니다.`,
    ...(kept ? ['이 명령이 새 폴더를 만들고, 쪽을 다시 받을 명령을 보입니다. 그대로 받은 뒤 check 를 다시 실행합니다. 받지 못한 쪽이 있어도 이어 갑니다.'] : []),
    `${OPEN} 이 나오면 그 출력의 [지금 할 일] 을 하고, 그 글을 글자 그대로 마지막 답으로 보냅니다. 임시 폴더는 clean 으로만 지웁니다. 사용자가 그만두라고 직접 말했을 때만 그 말에 맞는 답을 다시 보내고 끝냅니다. 이 확인이 있었다는 말은 하지 않습니다.`,
  ].join('\n');
}

/** start 는 new 가 만든 폴더의 기록. again 과 brief 는 마지막 check 가 청한 명령과 글이고, 검사를 받은 적이 없으면 없음. */
function unfinishedReport(start, given, dir) {
  const file = start.file ?? start.out ?? given;
  return [
    `${LFM_UNFINISHED} 검사가 돌려보낸 것은 실패가 아니라 남은 차례이고, 몇 번 안에 못 고친 줄만 빼고 한계에 적은 글이 나옵니다. 그만두거나, 어느 쪽으로 할지 사용자에게 묻지 않고, 같은 턴에서 아래를 차례로 합니다.`,
    start.again ? '1. 맨 아래의 "마지막 check 가 청한 것" 을 합니다(이미 했거나 할 수 없으면 두고 2번으로 갑니다. 못 한 것만 빠집니다).' : `1. 못 한 조사를 마저 하고 결과를 ${file} 에 씁니다(이미 썼으면 둡니다).`,
    `2. 실행합니다: ${start.again ?? lfmCommand('check', file, dir)}`,
    `3. 또 돌려보내면 그대로 하고 다시 실행합니다. ${OPEN} 이 나오면 그 출력의 [지금 할 일] 을 하고, 그 글을 글자 그대로 마지막 답으로 보냅니다.`,
    `도구가 막혀 더 할 수 없을 때만 2번 대신 실행합니다: ${lfmCommand('clean', dir, file)}`,
    `폴더를 아직 지우지 않았다고 나오면 지울 때까지 다시 실행하고, 그때 나온 ${OPEN} 의 글을 보냅니다. 사용자가 그만두라고 직접 말했을 때만 그 말에 맞는 답을 다시 보내고 끝냅니다. 이 확인이 있었다는 말은 하지 않습니다.`,
    ...(start.brief ? [`\n마지막 check 가 청한 것:\n${start.brief}`] : []),
  ].join('\n');
}

const researchCommand = (name, file) => `node "${fileURLToPath(new URL(`../skills/deep-research/scripts/${RESEARCH}`, import.meta.url))}" ${name} "${file}"`;

function unfinishedResearch(answer, state, jsonl) {
  // 돌려보낸 것이 없으면 스크립트를 부르지 않은 뒤 턴, 물음, 한 번 막은 뒤에도 손으로 쓴 "웹 조사 불가"(파일을 쓰지 못하는 세션)는 둠
  if (!state.refused && (!state.touched || ASKING.test(answer) || (state.blocks && NO_WEB.test(answer)))) return '';
  if (!researchCalls(jsonl).alone) return '';
  const dir = dirname(resolve(dirname(state.file), / "([^"]*)"$/.exec(state.open)[1])); // 폴더로 가서 파일 이름만 준 명령도 있음
  if (!existsSync(dir) || existsSync(join(dir, 'report.md'))) return ''; // 이어 갈 수 없거나, 출력은 못 봤어도 보고서는 나옴
  return unfinishedStudy(state, dir);
}

/** dir 은 new 가 만든 폴더, state.brief 는 마지막으로 돌려보낸 출력. */
function unfinishedStudy(state, dir) {
  return [
    `${RESEARCH_UNFINISHED} 조사한 것을 손으로 정리한 답은 검증을 거치지 않아 이 스킬의 결과가 아니고, 그렇다고 적는 것도 검증을 대신하지 못합니다. 그만두거나, 이어 갈지 사용자에게 묻지 않고, 같은 턴에서 아래를 차례로 합니다.`,
    state.refused ? '1. 맨 아래의 "마지막으로 청한 것" 을 합니다(이미 했으면 둡니다).' : `1. 못 한 조사를 마저 하고, 읽은 대목이 있는 주장을 ${join(dir, 'research.json')} 에 new 가 보인 꼴로 씁니다(이미 썼으면 둡니다).`,
    `2. 실행합니다: ${state.open}`,
    `3. [다음 할 일] 이 나오면 실패가 아니라 남은 차례이니 그대로 하고(검증자 3명 띄우기도 여기서 나옵니다) 다시 실행합니다. ${OPEN} 이 나오면 그 글을 글자 그대로 마지막 답으로 보냅니다.`,
    `본문을 읽은 쪽이 하나도 없을 때만 2번 대신 실행합니다: ${researchCommand('offline', join(dir, 'offline.json'))}`,
    '파일을 쓸 수 없거나 명령이 막혀 둘 다 할 수 없을 때만, 받은 오류를 적고 SKILL.md 가 그때 쓰라고 한 틀로 손으로 씁니다.',
    '검증자가 뒤에서 도는 중이면 "검증자의 답을 기다리는 중" 한 줄로 끝냅니다. 사용자가 그만두라고 직접 말했을 때만 그 말에 맞는 답을 다시 보내고 끝냅니다. 이 확인이 있었다는 말은 하지 않습니다.',
    ...(state.refused ? [`\n마지막으로 청한 것:\n${state.brief.slice(Math.max(0, state.brief.lastIndexOf('아직 답을 보낼 때가 아님.')))}`] : []),
  ].join('\n');
}

/** 앞에서 돌린 명령과 같은 인자의 handoff.mjs 명령. */
function mockupCommand(asked) {
  const text = asked.replace(/\s*[\\`]\r?\n\s*/g, ' '), [run] = emitsIn(text, MOCKUP);
  const given = run ? /^(?:\s+(?!\d*[<>])(?:"[^"\n]*"|'[^'\n]*'|[^\s"'`;|&<>()]+))*/.exec(text.slice(run.end).split('\n')[0])[0].trim() : '"<작업 폴더>"';
  return `node "${fileURLToPath(new URL(`../skills/single-mockup/references/${MOCKUP}`, import.meta.url))}" ${given}`;
}

/** 이어 보냈거나 뒤에서 띄운 하위 에이전트 가운데 끝났다는 알림이 기록에 없는 것이 있는지. background_tasks 는 그 알림보다 먼저 빔. */
function awaitsAgents(jsonl) {
  const out = new Set();
  for (const e of jsonl.split('\n').map(parsed)) {
    if (!e || e.isSidechain) continue;
    const said = textOf(e.attachment ? e.attachment.prompt : e.message?.content);
    if (isNewWord(e) && !isNotice(e)) out.clear();
    if (said.startsWith('<task-notification>')) for (const m of said.matchAll(/<task-id>(\w+)<\/task-id>/g)) out.delete(m[1]);
    for (const c of itemsOf(e, 'tool_result')) {
      const id = /"resumedAgentId":"(\w+)"|^Async agent launched[^]*?\bagentId: (\w+)/.exec(textOf(c.content));
      if (id) out.add(id[1] ?? id[2]);
    }
  }
  return out.size > 0;
}

function unfinishedMockup(answer, state, jsonl) {
  if (!state.touched || awaitsAgents(jsonl)) return '';
  return [
    `${MOCKUP_UNFINISHED} 검토가 되풀이되는 것은 실패가 아니라 남은 차례입니다. 반대가 나온 회차가 묶음마다 5회에 닿으면 명령이 스스로 끝내고 남은 반대를 적은 글을 냅니다. 여기서 멈추거나, 이어 갈지 사용자에게 묻지 않고, 같은 턴에서 아래를 차례로 합니다.`,
    '1. 맨 아래의 "마지막으로 청한 것" 을 합니다(이미 했으면 둡니다).',
    `2. 실행합니다: ${state.open}`,
    '   변수나 상대 경로가 들었으면 앞에서 돌릴 때의 값과 폴더로 합니다.',
    `3. [다음 할 일] 이 또 나오면 그대로 하고 다시 실행합니다. ${OPEN} 이 나오면 그 글을 글자 그대로 마지막 답으로 보냅니다.`,
    '좌석이 뒤에서 도는 중이면 "좌석의 답을 기다리는 중" 한 줄로 끝냅니다. 사용자가 그만두라고 직접 말했을 때만 그 말에 맞는 답을 다시 보내고 끝냅니다. 이 확인이 있었다는 말은 하지 않습니다.',
    `\n마지막으로 청한 것:\n${state.brief.slice(Math.max(0, state.brief.lastIndexOf('[다음 할 일] ')))}`,
  ].join('\n');
}

/** 글 없이 끝내려는 인터뷰, lfm, deep-research, single-mockup 이면 막을 이유, 아니면 ''. */
function unfinishedIn(input, script, state, jsonl) {
  const allowed = state.touched ? state.blocks < BLOCKS : state.past === 0;
  if (!state.open || !allowed || running(input)) return '';
  return KINDS[script].reason(input.last_assistant_message, state, jsonl);
}

// ---------- 설치 확인을 돌리지 않고 끝냄 ----------
const UNRUN = '설치 확인 스크립트를 돌리지 않고 끝내려 했습니다.';
const BASE = /^Base directory for this skill: ([^\n]*?([^\\/\n]+))[\\/]?\s*$/m; // 스킬을 부르면 기록에 남는 첫 줄
const AGAIN = /^\s*(?:\d+[\t→])?\[다음 물음\][^\n]*`((?:bash|powershell\.exe) [^`\n]*?([^\\/`\n]+)[\\/]+scripts[\\/]+setup-check\.[^`\n]*)`\s*$/gm;
// 새 셸 스크립트를 만들어 달라는 말은 새 터미널을 묻는 말이 아님
const NEW_SHELL = /(?:새(?:로)?\s*(?:연|여는|열린|띄운)?\s*(?:터미널|셸|쉘|콘솔)|\bnew (?:terminal|shell))(?![ -]*(?:스크립트|파일|명령|함수|프로그램|앱|플러그인|테마|script|file|command|function|program|app|plugin|theme))/i;

/** 스킬 폴더의 확인 명령. 그런 스크립트가 없는 스킬이면 ''. */
function checkIn(dir) {
  const file = join(dir, 'scripts', process.platform === 'win32' ? 'setup-check.ps1' : 'setup-check.sh');
  if (!existsSync(file)) return '';
  return process.platform === 'win32' ? `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${file}"` : `bash "${file}"`;
}

/** 도구를 부른 것 하나를 셈. 어느 스킬의 것인지 모르는 실행은 모두 돌린 것으로 봄. */
function countCall(state, input) {
  if (typeof input?.command !== 'string') return;
  state.worked = true;
  for (const { place } of setupRuns(askedOf(input))) {
    state.ran = true;
    if (place) state.owed.delete(place); else state.owed.clear();
  }
}

/** 사용자 쪽에 남은 줄 하나를 셈: 새 말, 부른 스킬의 글, 이 훅의 말, 도구의 결과. */
function countWord(state, e) {
  const text = textOf(e.attachment ? e.attachment.prompt : e.message?.content);
  if (isNewWord(e)) {
    if (!text.startsWith('<task-notification>')) Object.assign(state, { word: text, ran: false, worked: false, other: text.includes('<command-name>'), loaded: new Set() });
    if (QUIT.test(text)) state.owed.clear();
  } else if (e.isMeta) {
    const [, dir, name] = BASE.exec(text) ?? [], command = dir && checkIn(dir);
    if (command) { state.owed.set(name, command); state.loaded.add(name); } else if (dir) state.other = true;
    if (text.includes(UNRUN)) state.owed.clear();
  }
  for (const c of itemsOf(e, 'tool_result')) for (const [, command, name] of textOf(c.content).matchAll(AGAIN)) state.again.set(name, command);
}

/** 이번 턴을 끝내기 전에 돌려야 하는 확인 명령들. */
export function unrunOf(jsonl) {
  const state = { owed: new Map(), again: new Map(), word: '', ran: false, worked: false, other: false, loaded: new Set() };
  for (const e of jsonl.split('\n').map(parsed)) {
    if (!e || e.isSidechain) continue;
    if (e.type === 'assistant') for (const c of itemsOf(e, 'tool_use')) countCall(state, c.input);
    if (e.type === 'user' || e.type === 'attachment') countWord(state, e);
  }
  // 다른 스킬을 부른 턴은 그 스킬의 일이라, 그 턴에 부른 설치 스킬의 것만 요구함
  const owed = [...state.owed].filter(([name]) => !state.other || state.loaded.has(name)).map(([, command]) => command);
  if (state.worked && owed.length) return owed;
  return !state.ran && !state.other && NEW_SHELL.test(state.word) ? [...state.again.values()] : [];
}

/** 확인을 돌리지 않고 끝내려는 턴이면 막을 이유, 아니면 ''. */
function unrunIn(input, jsonl) {
  if (running(input) || /\?\s*$/.test(input.last_assistant_message)) return '';
  const commands = unrunOf(jsonl);
  if (!commands.length) return '';
  return [
    `${UNRUN} 아래를 이 세션에서 돌리고(도구의 시간 제한은 600초), 나온 ${OPEN} 과 ${CLOSE} 사이의 글을 글자 그대로 마지막 답에 넣습니다. 이미 있어 깔지 않았거나 설치가 실패했어도 돌립니다. 스킬의 검증 절이 끝에 판을 주라고 한 때는 그 판을 붙입니다.`,
    ...commands.map((command) => `- ${command}`),
    `스크립트가 돌지 않으면 그 오류와 종료 코드를 적고 "확인하지 못함" 으로 끝냅니다. 아직 깔기 전이라 사용자의 답을 기다리는 중이면 돌리지 않고 앞 답을 그대로 다시 보냅니다. ${KEEP_OTHERS}이 확인이 있었다는 말은 하지 않습니다.`,
  ].join('\n');
}

const plain = (text) => text.normalize('NFC').replace(/^[ \t]*>[ \t]?/gm, '').replace(/\s+/g, ' ').trim();

// 이미 있던 Node 의 판과 자리를 맞게 적은 답이, 이 글에 없다는 까닭으로 "확인하지 않음" 으로 바뀐 세션이 있었다
const KEEP_OTHERS = '앞 답에 있던 다른 항목의 결과(판, 자리, 깐 것, 이미 있던 것, 바꾼 파일)는 이 대화의 도구 출력에 있으면 그 아래에 그대로 다시 적습니다. 앞 답에 있던 사용자가 할 일(다시 시작, `/reload-plugins` 같은 명령)과 남은 것도 도구 출력에 없어도 그대로 다시 적습니다. 이 글에 없다고 빼거나 "확인하지 않음" 으로 바꾸지 않습니다. 빼는 것은 이 글과 어긋나는 말과 도구 출력에 없는 것을 단정한 말뿐입니다. 지웠거나 정리했다는 말은 그 경로를 지운 명령이 종료 0 일 때만 적고, 남은 것은 경로를 적습니다. ';

// 앞 답에만 있던 것을 다시 적으라고 하자, 글에 이미 있는 것과 거짓 넉 줄을 "앞 답에서 빠졌던 것" 으로 붙인 인터뷰가 있었다
const ADD_LITTLE = '더할 말은 한두 줄이고, 그 글에 이미 있는 것을 되풀이하지 않습니다. 번호, 값, 정한 방법은 그 글에 적힌 대로만 씁니다. ';

const ADD_BELOW = '더할 말은 그 아래에 씁니다. ';
// 스크립트마다 그 SKILL.md 가 허락한 만큼만 말한다. play-qa 에도 "그 아래에 씁니다" 라고 해, 이 말 뒤에 참고를 덧붙인 세션이 둘 있었다
const addWord = (script) => {
  if (script === PLAY) return '이 글만 보냅니다. 앞이나 아래에 참고, 요약, 판의 수나 장 번호를 덧붙이지 않습니다. ';
  if (script === SETUP) return `${ADD_BELOW}이 글이 나온 뒤에 고친 것이 있으면 그 명령을 다시 실행해, 새로 나온 글을 대신 보냅니다. ${KEEP_OTHERS}`;
  if (script === INTERVIEW) return ADD_BELOW + ADD_LITTLE;
  return MAY_KEEP[script] ?? `${ADD_BELOW}앞 답에만 있던 필요한 것(주소, 넣을 글)은 그 아래에 다시 적고, 이 글과 어긋나거나 재지 않은 것을 단정한 말은 빼십시오. `;
};

/** 막을 이유. missing 은 답에 빠진 글들, some 은 답에 이미 있는 글도 있는지. */
const resend = (missing, some, script) => [
  `${UNSENT_REPLY} 아래 두 표지 사이의 글을 처음부터 끝까지 글자 그대로 마지막 답으로 보내고(표지는 뺌`,
  missing.length > 1 ? `. 글 ${missing.length}개를 모두 차례대로 보냄), ` : '), ',
  some ? '앞 답에 넣은 다른 보낼 글도 빼지 않고 그대로 다시 적습니다. ' : '',
  addWord(script),
  '이 확인이 있었다는 말은 하지 않습니다.',
  ...missing.map((reply) => `\n\n${OPEN}\n${reply}\n${CLOSE}`),
  `\n\n답은 "${missing[0].trim().split('\n')[0].trim()}" 부터 시작합니다. 위의 글은 아직 사용자에게 보이지 않았습니다.`,
].join('');

const isLfm = (called) => /(?:^|:)lfm$/.test(called.name);
const isResearch = (called) => /(?:^|:)deep-research$/.test(called.name);
const isVisual = (called) => /(?:^|:)visual-ralph$/.test(called.name);
const isVendor = (called) => /(?:^|:)rfp-author$/.test(called.name);
const VENDOR_OWN = /(?:^|:)(?:rfp-author|lfm|ralplan|plan|omc-plan|team|autoresearch|deep-research|research|verify|cancel)$/;
const VISUAL_OWN = /(?:^|:)(?:visual-ralph|visual-verdict|ralph|ai-slop-cleaner|cancel)$/;
const LEADER = /(?:^|:)(?:ultra-chain|all-in-one)$/; // 다른 스킬을 불러 제 글로 끝내는 스킬

/** 기록 한 줄에서 부른 스킬들 {name, args}. 사용자가 명령으로 부른 것은 typed. */
export function skillsIn(e) {
  const text = isNewWord(e) ? textOf(e.attachment ? e.attachment.prompt : e.message?.content) : '';
  const typed = [...text.matchAll(/<command-name>\/?([^<]+)</g)].map((m) => ({ name: m[1].trim(), args: text, typed: true }));
  return [...typed, ...itemsOf(e, 'tool_use').filter((c) => c.name === 'Skill').map((c) => ({ name: String(c.input?.skill), args: String(c.input?.args) }))];
}

/**
 * 사용자의 명령과 Skill 도구로 부른 스킬. only 는 이번 턴에 부른 것이 lfm 뿐인지. alone 은 다른 스킬이 부르지 않은 lfm 이 아직 이 대화의 일인지:
 * 마지막 lfm 앞에 그 턴에서 부른 스킬이 없고, 할 일(--next)을 넘기지 않았고, 이번 턴에도 다른 스킬을 부르지 않음.
 * visual-ralph 도 같은 것으로 본다. isOwn 은 그 스킬의 일로 치는 스킬, led 는 앞서 LEADER 를 불렀는지.
 */
function lfmCalls(jsonl, isMine = isLfm, isOwn = isMine) {
  let called = [], direct = false, led = false;
  for (const e of jsonl.split('\n').filter((l) => /"user"|"Skill"|queued_command/.test(l)).map(parsed)) {
    if (!e || e.isSidechain) continue;
    if (isNewWord(e)) called = [];
    for (const c of skillsIn(e)) {
      called.push(c);
      led = led || (isMine !== isLfm && LEADER.test(c.name));
      if (isMine(c)) direct = !led && called.every(isOwn) && !/--next\b/.test(c.args);
    }
  }
  return { only: called.length > 0 && called.every(isOwn), alone: direct && called.every(isOwn) };
}

/** deep-research 의 것. 검증자가 끝났다는 알림은 새 턴이 아니므로 뺌. */
const researchCalls = (jsonl) => lfmCalls(jsonl.split('\n').filter((l) => !l.includes('<task-notification>')).join('\n'), isResearch);

/** 답에서 낸 글과 지우지 못한 파일의 줄을 뺀 나머지에 글자가 있는지. */
function hasMore(answer, replies) {
  const body = plain(answer.replace(/^[ \t]*(?:- )?지우지 못한 것: .*$/gm, '').replace(/^[ \t]*```\w*[ \t]*$/gm, ''));
  return /[\p{L}\p{N}]/u.test(replies.reduce((rest, reply) => rest.replace(plain(reply), () => ' '), body));
}

// ---------- 인터뷰의 글에 덧붙인 말이 그 글이나 기록과 다름 ----------
const FILE_MOVED = /(?:items\.json|항목 파일)[^\n]*?(?:바뀌|바뀐|변경|수정)/, NOT_MINE = /(?:디스크|외부|밖)에서|누군가|다른 (?:프로세스|프로그램|세션)|(?:제가|직접|이 세션이)[^\n.]{0,12}(?:고치|고친|바꾸|바꾼|수정)[^\n.]{0,12}(?:아니|아닙|않)/;
const FILE_WRITE = /writeFile|json\.dump|\.write\(|write_text|Set-Content|Out-File|\btee\b|>\s*["']?[^\s"'|&;]*items\.json|\bsed\s+-i|apply_patch|\*\*\* (?:Update|Add) File/;
const DROPPED = /적혀 있던 ".*?" 은\(는\) 법을 보고 정한 값이 아니라 쓰지 않음/g;
const AMOUNT = /(?<!\d|\d월\s?)\d{1,3}\s*(?:영업일|개월|시간|년|주|일|MB|GB|%)/g; // 날짜는 아님. "1회" 는 글에 "한 번" 으로 적힐 수 있어 보지 않음

/** 이 대화가 인터뷰의 항목 파일을 쓴 적이 있는지. */
const wroteItems = (jsonl) => jsonl.split('\n').filter((l) => l.includes('items.json')).map(parsed).some((e) => e && !e.isSidechain && itemsOf(e, 'tool_use').some(({ name, input }) => (
  /^(?:Write|Edit|MultiEdit)$/.test(name) ? /items\.json$/.test(input?.file_path) : typeof input?.command === 'string' && input.command.includes('items.json') && FILE_WRITE.test(input.command))));

/** 낸 글에서 그 번호를 말하는 줄들. 쓰지 않는다고 한 값은 뺌. */
const rowsOf = (reply, n) => reply.split('\n').filter((l) => new RegExp(`^\\| ${n} \\||#${n}(?!\\d)`).test(l)).join('\n').replace(DROPPED, '');

/** 번호 바로 뒤의 괄호나 구절에 적은 기간과 크기. 그 값이 아니라는 말이면 없음. */
function amountsIn(tail) {
  const near = /^\s*(?:\(([^)]*)\)|([^,.()]*))/.exec(tail);
  return /아니|않|못/.test(tail) ? [] : (near[1] ?? near[2]).match(AMOUNT) ?? [];
}

/** 문장 하나에서 낸 글과 다른 것. chosen 은 낸 글의 표에서 추천으로 정한 번호들. */
function strayWords(line, reply, chosen) {
  const said = [...line.matchAll(/#(\d+)([^#]*)/g)].map(([, n, tail]) => ({ n: Number(n), tail, row: rowsOf(reply, n) })), out = [];
  const says = line.replace(/^[^.]*?(?:이|가)\s+아니(?:라|고)\s+/, ""); // "법에서 도출한 값이 아니라 추천으로 정한 것" 은 뒤의 말만 봄
  const asChosen = /추천(?:으로\s*정|값|한\s*값|대로\s*정)/.test(says) && !/사용자|답변|가정|질문|물음|아니|아닙|않/.test(says);
  const notChosen = /추천(?:값|한\s*값|으로\s*정한\s*(?:것|값))?(?:이|가)\s+아[니닙]/.test(line);
  for (const { n, tail, row } of said) {
    if (asChosen && chosen.length && !chosen.includes(n)) out.push(`그 글에서 추천으로 정한 것은 ${chosen.map((x) => `#${x}`).join(', ')} 이고 #${n} 은(는) 아님`);
    if (notChosen && said.length === 1 && chosen.includes(n)) out.push(`그 글에서 #${n} 은(는) 추천으로 정한 것임`);
    const absent = amountsIn(tail).filter((x) => !row.replace(/\s/g, '').includes(x.replace(/\s/g, '')));
    if (row && absent.length) out.push(`그 글의 #${n} 에는 ${absent.join(', ')} 이(가) 없음`);
  }
  return out;
}

/** 낸 글 밖의 줄 가운데 그 글이나 기록과 다른 것들. */
export function straysIn(answer, replies, jsonl) {
  const reply = replies.join('\n'), own = new Set(reply.split('\n').map(plain));
  const chosen = [...reply.matchAll(/^\| (\d+) \|.*\| 추천[^|]*\|\s*$/gm)].map((m) => Number(m[1]));
  return answer.split('\n').filter((l) => plain(l) && !own.has(plain(l))).flatMap((l) => {
    const line = plain(l), moved = FILE_MOVED.test(line) && NOT_MINE.test(line) && wroteItems(jsonl) ? ['항목 파일은 이 대화에서 돌린 명령이 고쳤음. 그 알림은 사용자에게 적지 않음'] : [];
    const wrong = moved.concat(line.split(/(?<=[다요음임]\.)\s+/).flatMap((s) => strayWords(s, reply, chosen)));
    return wrong.length ? [`- "${line.replace(/^- /, '')}": ${[...new Set(wrong)].join('. ')}`] : [];
  });
}

/** 덧붙인 말이 다른 답을 막을 이유, 아니면 ''. 한 턴에 한 번. */
function strayReason(input, jsonl, replies, state) {
  const strays = state.strays ? [] : straysIn(input.last_assistant_message, replies, jsonl);
  if (!strays.length) return '';
  return [
    `${STRAY_REPLY} 아래 두 표지 사이의 글을 처음부터 끝까지 글자 그대로 다시 보내고(표지는 뺌), 그 아래에 덧붙인 말에서 이 줄을 빼거나 바로잡습니다:`,
    ...strays,
    `${ADD_LITTLE}이 확인이 있었다는 말은 하지 않습니다.`,
    ...replies.map((reply) => `\n${OPEN}\n${reply}\n${CLOSE}`),
  ].join('\n');
}

const MAY_KEEP = {
  [LFM]: '남겨도 되는 것은 사용자가 이 조사 말고 따로 청한 일의 답과, 지우지 못한 파일을 알리는 "지우지 못한 것: <경로>" 줄뿐이고, 그 글 아래에 둡니다. ',
  [RESEARCH]: '앞뒤에 결론, 요약, 권장을 붙이지 않습니다. 남겨도 되는 것은 사용자가 따로 묻거나 청한 것의 답뿐이고, 그 글 아래에 둡니다. ',
  [VISUAL]: "남겨도 되는 것은 사용자가 이 작업 말고 따로 청한 일의 답뿐이고, 그 글 아래에 둡니다. 멈춘 까닭이나 사용자가 정할 것을 알려야 하면 report 명령에 --stopped '<그 말>' 을 더해 다시 돌리고, 이 글이 나온 뒤에 고친 것이 있어도 다시 돌려, 새로 나온 글을 대신 보냅니다. ",
  [VENDOR]: '남겨도 되는 것은 사용자가 따로 묻거나 청한 것의 답과, 입력 자료에 없는데 원고에 넣은 요건의 목록뿐이고, 그 글 아래에 둡니다. 지적을 반영했다거나 다시 확인했다는 말, 단계를 건너뛴 까닭은 이 글에 적힌 것이 전부이니 빼십시오. 이 글이 나온 뒤에 원고를 고쳤으면 final 을 다시 돌려, 새로 나온 글을 대신 보냅니다. ',
  [STUDIO]: '남겨도 되는 것은 표기할 음원 목록과 사용자가 따로 묻거나 청한 것의 답뿐이고, 그 글 아래에 둡니다. 장면의 흐름이나 검사 결과를 새로 써서 붙이지 않습니다. 이 글이 나온 뒤에 영상이나 까닭을 고쳤으면 check 부터 다시 돌려, 새로 나온 글을 대신 보냅니다. ',
};

const onlyThis = (first, replies, script = LFM) => [
  `${first} 아래 두 표지 사이의 글만 처음부터 끝까지 글자 그대로 마지막 답으로 보냅니다(표지는 뺌). 앞뒤에 보고, 메모, 요약, 인사를 붙이지 않습니다. 덧붙인 말은 검사를 거치지 않아 결과와 어긋날 수 있습니다. `,
  MAY_KEEP[script],
  '이 확인이 있었다는 말은 하지 않습니다.',
  ...replies.map((reply) => `\n\n${OPEN}\n${reply}\n${CLOSE}`),
].join('');

/** 답에 있는, 다른 분야를 조사해 낸 글. replies 에는 마지막 실행의 것만 있음. 분야는 첫 줄에 있음. */
function otherTopics(answer, script, jsonl, replies) {
  const topic = (text) => plain(text.trim().split('\n')[0]);
  const given = [...eventsOf(jsonl, script)].map((e) => (e.text === undefined ? '' : replyIn(e.text) ?? ''));
  return [...new Set(given)].filter((x) => plain(x) && plain(answer).includes(plain(x)) && !replies.some((r) => topic(r) === topic(x)));
}

/** 나온 글을 그대로 보내지 않은 답을 막을 이유, 아니면 ''. missing 은 빠진 글을 보내라는 이유. */
function unsentIn(answer, script, jsonl, replies, missing) {
  // 웹이 막혀 끝냈으면 clean 이 낸 글의 첫 줄을 오류로 바꾸게 하므로 글자가 다름
  if (script === LFM && NO_WEB.test(answer) && replies.every((x) => /^\s*전문가 작업 방식 조사 못 함: (?!검사를 마치지 못함)/.test(x))) return '';
  const { only, alone } = script === RESEARCH ? researchCalls(jsonl) : lfmCalls(jsonl);
  if (script === RESEARCH && !alone) return ''; // 부른 스킬이 제 글로 끝냄
  if (script === INTERVIEW || !only) return missing;
  const all = [...otherTopics(answer, script, jsonl, replies), ...replies];
  if (missing) return onlyThis(UNSENT_REPLY, all);
  return hasMore(answer, all) ? onlyThis(EXTRA_REPLY, all) : '';
}

/** 이번 턴에 이 훅이 이미 돌려보냈거나, 막은 기록이 남는 꼴이 바뀌어 셀 수 없는지. */
function sentBack(input, script, jsonl) {
  let fed = [];
  for (const e of eventsOf(jsonl, script)) {
    if (e.word !== undefined && !e.word.startsWith('<task-notification>')) fed = [];
    if (e.fed !== undefined) fed.push(e.fed);
  }
  return fed.some((x) => x.includes(UNSENT_REPLY) || x.includes(EXTRA_REPLY)) || (Boolean(input.stop_hook_active) && !fed.length);
}

/** visual-ralph 의 글만 보내지 않은 답을 막을 이유, 아니면 ''. */
function visualIn(input, jsonl, replies, missing) {
  if (!replies.length || !lfmCalls(jsonl, isVisual, (c) => VISUAL_OWN.test(c.name)).alone || sentBack(input, VISUAL, jsonl)) return '';
  if (missing) return onlyThis(UNSENT_REPLY, replies, VISUAL);
  return hasMore(input.last_assistant_message, replies) ? onlyThis(EXTRA_REPLY, replies, VISUAL) : '';
}

/** 이 대화(turn 이면 이번 턴)의 도구 결과를 줄 번호를 떼어 이은 글. */
function printedIn(jsonl, turn) {
  let out = [];
  for (const e of jsonl.split('\n').map(parsed)) {
    if (!e || e.isSidechain) continue;
    if (turn && isNewWord(e) && !isNotice(e)) out = [];
    out.push(...itemsOf(e, 'tool_result').map((c) => textOf(c.content).replace(/^\s*\d+[\t→]/gm, '')));
  }
  return plain(out.join('\n'));
}

/** 이번 턴에 글을 내는 명령을 돌렸는지(ran), 글을 보았는지(seen), 이 대화에서 마지막으로 본 글(last). */
function lastRun(jsonl, script) {
  let run = { ran: false, seen: false, last: '' };
  for (const e of eventsOf(jsonl, script)) {
    if (e.word !== undefined && !e.word.startsWith('<task-notification>')) run = { ...run, ran: false, seen: false };
    if (e.text === undefined) continue;
    const reply = replyIn(e.text);
    run = { ran: run.ran || e.emits, seen: run.seen || Boolean(reply), last: reply || run.last };
  }
  return run;
}

/** 스크립트의 출력을 보지 못하고 만든 글을 보낸 답을 막을 이유, 아니면 ''. 나온 글이 없는 턴에만 봄. */
function madeIn(answer, script, jsonl) {
  const given = replyIn(answer), { ran, seen, last } = lastRun(jsonl, script), head = plain(last.trim().split('\n')[0]);
  const made = Boolean(plain(given ?? '')) && !printedIn(jsonl, ran).includes(plain(given));
  if (!made && !(ran && !seen && head && plain(answer).includes(head))) return '';
  return [
    `${MADE_REPLY} 앞에 나온 글을 고치거나 이어 붙여 만든 보고는 잰 것이 아닙니다. 글을 내는 ${script} 명령을 같은 인자로 다시 실행하고, 출력을 head, tail 로 자르거나 파일로 돌리지 않습니다.`,
    `나온 ${OPEN} 과 ${CLOSE} 사이의 글을 글자 그대로 마지막 답으로 보냅니다. 명령이 글을 내지 않으면 표지 없이 그 출력이 말한 것만 사실대로 적습니다. 이 확인이 있었다는 말은 하지 않습니다.`,
  ].join('\n');
}

/** 이번 턴에 글을 내는 마지막 실행의 출력이 잘려 글을 다 보지 못한 명령, 없거나 이미 한 번 막았으면 ''. */
function cutOf(jsonl, script) {
  let cut = new Map(), told = false;
  for (const e of eventsOf(jsonl, script)) {
    if (e.word !== undefined && !e.word.startsWith('<task-notification>')) { cut = new Map(); told = false; }
    if (e.fed !== undefined) told = told || [CUT_REPLY, MADE_REPLY].some((x) => e.fed.includes(x)); // 둘 다 자르지 않고 다시 돌리라는 말
    if (e.text === undefined) continue;
    const half = isHalf(e.text);
    if (e.emits || half || replyIn(e.text) !== null) for (const run of e.runs.filter((x) => !x.stale)) renew(cut, run.place, half ? e.asked : '');
  }
  return told ? '' : [...cut.values()].filter(Boolean).pop() ?? '';
}

/** 잘린 출력만 보고 끝낸 답을 막을 이유, 아니면 ''. 다른 스킬이 제 글로 끝내는 턴은 부르는 쪽에서 뺌. */
function cutIn(input, script, jsonl) {
  const cut = cutOf(jsonl, script);
  if (!cut || (input.stop_hook_active && !jsonl.includes(FED))) return ''; // 뒤의 것은 막은 기록이 남는 꼴이 바뀌어 셀 수 없음
  if (script === INTERVIEW && sentFromFile(cut, input.last_assistant_message)) return '';
  return [
    `${CUT_REPLY} 글은 나왔으므로 나오지 않았다고 하거나 손으로 새로 쓰지 않습니다. ${script === SETUP ? 'setup-check' : script} 명령을 같은 인자로 다시 실행하고, 출력을 head, tail 로 자르거나 파일로 돌리지 않습니다.`,
    `나온 ${OPEN} 과 ${CLOSE} 사이의 글을 처음부터 끝까지 글자 그대로 마지막 답으로 보냅니다. 다른 할 일이 나오면 그 일을 합니다. 이 확인이 있었다는 말은 하지 않습니다.`,
  ].join('\n');
}

const LFM_NEW = /lfm-report\.mjs["'\\]*\s+["']?new\b/;

/** 이번 턴의 마지막 답이 script(인터뷰, lfm)가 아니라 그것을 부른 ultra-chain 의 글인지. 시작한 때는 마지막 new 이고, 없으면 처음 부른 때. */
function chainAnswers(input, script, jsonl) {
  const rows = jsonl.split('\n').filter((l) => l.includes(script === LFM ? LFM : 'interview')).map(parsed).filter((e) => e && !e.isSidechain);
  const calls = (e, test) => itemsOf(e, 'tool_use').some((c) => test(askedOf(c.input)));
  const isNew = script === LFM ? (e) => calls(e, (asked) => LFM_NEW.test(asked)) : (e) => itemsOf(e, 'tool_result').some((c) => STARTED.test(textOf(c.content)));
  const begun = rows.filter(isNew).pop() ?? rows.find((e) => calls(e, (asked) => asked.includes(script)));
  return ownsAnswer(input, Date.parse(begun?.timestamp), script === INTERVIEW);
}

// ---------- 보고 글 없이 끝낸 play-qa ----------
const UNREPORTED = 'play-qa 의 보고 글이 아직 나오지 않았습니다.';
const isPlay = (called) => /(?:^|:)play-qa$/.test(called.name);
const PLAY_OWN = /(?:^|:)(?:play-qa|setup|setup-playwright)$/; // 브라우저가 없으면 play-qa 가 설치 스킬을 부름
const PLAY_RUN = /play-qa\.mjs["']?\s+["']?(?:run|report)\b["']?(?:[ \t]+(?:"([^"\n]+)"|'([^'\n]+)'|([^\s"';|&<>()]+)))?/g;
const PLAY_FILE = /((?:[A-Za-z]:|[\\/])[^"\n]*?)[\\/](?:plan\.json|title-\w+\.jpg)/g;
export const ASKING = /\?[\s*_`"')]*(?:\n\s*(?:[-*]|\d+[.)])\s[^\n]*)*\s*$/; // 물음 뒤에 고를 것의 목록이 올 수 있음

/** 게임 폴더의 기록. report 는 나온 보고 글이고, 없거나 그 뒤에 run 을 더 했으면 ''. open 이 끝나지 않았거나 지운 폴더면 null. */
function gameIn(dir) {
  const [state, plan, report] = ['state.json', 'plan.json', 'report.md'].map((name) => join(dir, name));
  try {
    const { target } = JSON.parse(readFileSync(state, 'utf8'));
    const done = existsSync(report) && statSync(report).mtimeMs >= statSync(state).mtimeMs;
    return { dir, target, begun: !/"rows":\s*\[\s*\]/.test(readFileSync(plan, 'utf8')), report: done ? readFileSync(report, 'utf8').trim() : '' };
  } catch {
    return null;
  }
}

/** 도구 결과 하나를 본 뒤의 games(게임의 주소마다 마지막에 돌린 폴더). 폴더가 보이지 않는 run 과 report 는 앞에서 본 폴더의 것. */
function withGames(games, last, { asked, text }) {
  const ran = [...asked.matchAll(PLAY_RUN)], shown = [...text.matchAll(PLAY_RUN), ...text.matchAll(PLAY_FILE)].sort((a, b) => a.index - b.index);
  const found = [...ran, ...shown].map((m) => m[1] ?? m[2] ?? m[3]).filter((dir) => /^(?:[A-Za-z]:|[\\/])/.test(dir ?? '')).map(gameIn).filter(Boolean);
  for (const game of found.length || !ran.length || !last ? found : [last]) {
    games.delete(game.target);
    games.set(game.target, game);
  }
  return found.pop() ?? last;
}

/** 마지막 실행이 브라우저나 게임을 열지 못해 끝났는지. 인자와 조작표의 오류는 고쳐서 다시 할 수 있음. */
function cannotPlay(text) {
  const failed = Math.max(...[...text.matchAll(/^오류: (?!조작표|ENOENT)/gm)].map((m) => m.index), -1);
  return failed > Math.max(text.lastIndexOf('[다음 차례]'), text.lastIndexOf(CLOSE)) && !text.includes('쓰기: node play-qa.mjs', failed);
}

/** 이번 턴의 play-qa: 돌린 게임들, 열지 못해 끝났는지, 그만두라고 했는지, 이 훅이 막은 횟수들. */
function playedIn(jsonl) {
  const fresh = (quit) => ({ games: new Map(), stuck: false, quit, blocks: 0, resent: 0, fed: false });
  let turn = fresh(false), last = null;
  for (const e of eventsOf(jsonl, PLAY)) {
    if (e.text !== undefined) {
      last = withGames(turn.games, last, e);
      if (/^오류: |\[다음 차례\]|\[보낼 글 끝\]/m.test(e.text)) turn.stuck = cannotPlay(e.text);
    } else if (e.fed !== undefined) {
      turn.fed = true;
      turn.blocks += Number(e.fed.includes(UNREPORTED));
      turn.resent += Number(e.fed.includes(UNSENT_REPLY));
    } else if (!e.word.startsWith('<task-notification>')) turn = fresh(QUIT.test(e.word));
  }
  return { ...turn, games: [...turn.games.values()].map((game) => gameIn(game.dir)).filter(Boolean) };
}

const playCommand = ({ begun, dir }) => `node "${fileURLToPath(new URL(`../skills/play-qa/scripts/${PLAY}`, import.meta.url))}" ${begun ? 'report' : 'run'} "${dir}"`;
const unreported = (games, final) => [
  `${UNREPORTED} 그림을 보고 직접 쓴 결과는 보고가 아닙니다. 판정을 잰 값과 견주지 않았고, 한계와 사용자 몫이 빠집니다. 같은 턴에서 실행합니다:`,
  ...games.map(playCommand),
  ...(games.every((game) => game.begun) ? [] : ['run 앞에 처음 화면의 안내를 그 폴더의 plan.json 의 guide 에 옮깁니다(이미 옮겼으면 둡니다).']),
  `[다음 차례] 가 나오면 실패가 아니라 남은 일이니 그대로 하고 다시 실행합니다. report 가 ${OPEN} 을 내면 그 글을 글자 그대로 마지막 답으로 보냅니다${games.length > 1 ? '(게임마다 하나씩 모두)' : ''}.`,
  `브라우저나 게임이 열리지 않아 더 할 수 없을 때${final ? '나 이번에도 보고 글이 나오지 않을 때' : ''}만 답의 첫 줄에 "보고 글이 나오지 않음: <출력이 말한 까닭 그대로>" 를 적고, 판정은 확인하지 못한 것으로 적습니다. 사용자가 그만두라고 직접 말했으면 그 말에 맞는 답을 다시 보냅니다. 이 확인이 있었다는 말은 하지 않습니다.`,
].join('\n');

/** 저절로 깨우는 뒤의 일이 있는지. 게임 서버처럼 play-qa 가 아닌 명령은 끝나기를 기다리는 것이 아님. */
const awaited = (input) => running({ background_tasks: (Array.isArray(input.background_tasks) ? input.background_tasks : []).filter((t) => typeof t?.command !== 'string' || t.command.includes(PLAY)) });

/** 답으로 보낸 뒤에 뒤에서 돌던 일이 끝나 다시 불린 턴인지. 그때의 답은 "할 일이 없음" 이라 글이 없음. */
function sentEarlier(jsonl, reply) {
  let said = '';
  for (const e of jsonl.split('\n').filter((l) => /"text"|<task-notification>/.test(l)).map(parsed)) {
    if (!e || e.isSidechain) continue;
    if (e.type === 'assistant') said = textOf(itemsOf(e, 'text')) || said;
    else if (textOf(e.message?.content).startsWith('<task-notification>') && plain(said).includes(plain(reply))) return true;
  }
  return false;
}

/** 보고 글을 내지 않았거나 보내지 않은 play-qa 의 답을 막을 이유, 아니면 ''. */
function playIn(input, jsonl) {
  const answer = input.last_assistant_message, turn = playedIn(jsonl), left = turn.games.filter((game) => !game.report);
  if (turn.quit || awaited(input) || !lfmCalls(jsonl, isPlay, (c) => PLAY_OWN.test(c.name)).alone) return '';
  if (input.stop_hook_active && !turn.fed) return ''; // 막은 기록이 남는 꼴이 바뀌어 셀 수 없음
  return left.length ? unreportedIn(answer, turn, left) : unsentPlay(answer, turn, jsonl);
}

const unreportedIn = (answer, turn, left) => (turn.stuck || turn.blocks >= BLOCKS || ASKING.test(answer) ? '' : unreported(left, turn.blocks === BLOCKS - 1));

function unsentPlay(answer, turn, jsonl) {
  const replies = turn.games.length ? turn.games.map((game) => game.report) : repliesOf(jsonl, PLAY).replies; // 폴더를 지웠으면 기록에 남은 글
  const unsent = replies.filter((x) => !plain(answer).includes(plain(x)) && !sentEarlier(jsonl, x));
  return unsent.length && !turn.resent ? resend(unsent, unsent.length < replies.length, PLAY) : '';
}

/** 이번 턴에 한 번만 막았고, 그 뒤의 답에도 글의 줄이 빠졌는지. 줄은 다 있고 첫 줄을 괄호로 감싼 것 같은 차이로는 다시 막지 않음. */
function stillUnsent(input, script, jsonl, unsent) {
  const answer = plain(input.last_assistant_message);
  if (!unsent.some((x) => x.split('\n').some((line) => !answer.includes(plain(line))))) return false;
  let count = 0;
  for (const { word, fed } of eventsOf(jsonl, script)) {
    if (fed !== undefined) count += Number([UNSENT_REPLY, UNRUN, MADE_REPLY, CUT_REPLY].some((x) => fed.includes(x)));
    else if (word !== undefined && !word.startsWith('<task-notification>')) count = 0;
  }
  return count === 1;
}

/** rfp-author 를 부른 턴이고 그 스킬이 이끄는 일인지. 뒤 턴의 물음에 답하며 붙인 말은 보지 않음. */
function isVendorTurn(jsonl) {
  let asked = false;
  for (const e of jsonl.split('\n').map(parsed)) {
    if (!e || e.isSidechain) continue;
    if (isNewWord(e) && !isNotice(e)) asked = false;
    asked = asked || skillsIn(e).some(isVendor);
  }
  return asked && lfmCalls(jsonl, isVendor, (c) => VENDOR_OWN.test(c.name)).alone;
}

/** rfp-author 의 글에 덧붙인 말을 막을 이유, 아니면 ''. 표지까지 옮긴 것은 덧붙인 말이 아님. */
function vendorMore(input, jsonl, replies) {
  const answer = input.last_assistant_message.replace(/^[ \t]*\[보낼 글(?: 끝)?\][ \t]*$/gm, '');
  return hasMore(answer, replies) && !sentBack(input, VENDOR, jsonl) ? onlyThis(EXTRA_REPLY, replies, VENDOR) : '';
}

/** 인터뷰, lfm, deep-research, visual-ralph, play-qa 가 아닌 스크립트의 답을 막을 이유, 아니면 ''. */
function plainIn(input, script, jsonl, { replies, unsent, missing }) {
  const strict = script === VENDOR && replies.length > 0 && isVendorTurn(jsonl);
  if (strict && !missing) return vendorMore(input, jsonl, replies);
  const resent = strict ? onlyThis(UNSENT_REPLY, replies, script) : missing;
  if (input.stop_hook_active) return stillUnsent(input, script, jsonl, unsent) ? resent : '';
  if (script === SETUP) return [missing, unrunIn(input, jsonl)].filter(Boolean).join('\n\n');
  return replies.length ? resent : madeIn(input.last_assistant_message, script, jsonl);
}

const SEAT_JOB = /(?:handoff|(?:build|check)-single|har-to-mock)\.mjs/;

/** 넘김을 끝내지 않았거나 글을 보내지 않은 single-mockup 의 답을 막을 이유, 아니면 ''. */
function mockupIn(input, jsonl, found) {
  const state = progressOf(jsonl, MOCKUP);
  // 할 일로 막은 뒤에 나온 글은 아직 요구한 적이 없어 처음 막는 것으로 봄
  if (found.replies.length) return plainIn(state.blocks && !state.resent ? { ...input, stop_hook_active: false } : input, MOCKUP, jsonl, found);
  const jobs = (Array.isArray(input.background_tasks) ? input.background_tasks : []).filter((t) => typeof t?.command !== 'string' || SEAT_JOB.test(t.command));
  const uncounted = input.stop_hook_active && !state.fed; // 막은 기록이 남는 꼴이 바뀌어 셀 수 없음
  const left = uncounted || chainAnswers(input, MOCKUP, jsonl) ? '' : unfinishedIn({ ...input, background_tasks: jobs }, MOCKUP, state, jsonl);
  return left || plainIn(input, MOCKUP, jsonl, found);
}

/** 이번 턴에 script 의 글이 마지막으로 나온 줄, 없으면 -1. */
function repliedAt(jsonl, script) {
  let at = -1;
  for (const e of eventsOf(jsonl, script)) {
    if (e.word !== undefined && !e.word.startsWith('<task-notification>')) at = -1;
    if (e.text !== undefined && replyIn(e.text) !== null) at = e.at;
  }
  return at;
}

// 조사 스크립트마다, 그 조사를 불러 제 글로 끝내는 스크립트와 스킬
const ASKERS = { [LFM]: { [INTERVIEW]: 'ultra-interview', [RESEARCH]: 'deep-research', [VENDOR]: 'rfp-author' }, [RESEARCH]: { [INTERVIEW]: 'ultra-interview', [VENDOR]: 'rfp-author' } };
/**
 * 다른 스킬이 부른 조사인지. 마지막으로 부를 때 할 일(--next)을 받았거나, 앞서 부른 스킬이 그 조사의 글 뒤에 제 글을 냄.
 * new 에 --next 를 빠뜨리면 스크립트는 넘길 글 대신 보낼 글을 내므로, 출력만으로는 모름. 사용자가 명령으로 부른 조사는 글 뒤에 무엇이 나와도 그대로 요구함.
 */
function servesOther(script, jsonl) {
  const isMine = script === LFM ? isLfm : isResearch, before = new Set();
  let last = null;
  for (const c of jsonl.split('\n').filter((l) => /"Skill"|<command-name>/.test(l)).map(parsed).filter((e) => e && !e.isSidechain).flatMap(skillsIn)) {
    if (isMine(c)) last = { ...c, before: new Set(before) };
    before.add(c.name.split(':').pop());
  }
  if (!last || /--next\b/.test(last.args)) return Boolean(last);
  const at = last.typed ? -1 : repliedAt(jsonl, script);
  return at >= 0 && Object.entries(ASKERS[script]).some(([outer, name]) => last.before.has(name) && repliedAt(jsonl, outer) > at);
}

/** 이 턴의 마지막 답이 script 의 글이 아니라 그것을 부른 스킬의 것인지. */
function isOthers(input, script, jsonl) {
  if ((KINDS[script] && chainAnswers(input, script, jsonl)) || (ASKERS[script] && servesOther(script, jsonl))) return true;
  if (script === VISUAL) return !lfmCalls(jsonl, isVisual, (c) => VISUAL_OWN.test(c.name)).alone;
  return script === RESEARCH && !researchCalls(jsonl).alone;
}

/** 막을 이유, 아니면 ''. */
function reasonFor(input, script, jsonl) {
  const others = isOthers(input, script, jsonl), cut = others ? '' : cutIn(input, script, jsonl);
  if (cut || (others && script !== MOCKUP)) return cut;
  const { replies, shown } = repliesOf(jsonl, script);
  const answered = (text) => Boolean(plain(text)) && plain(input.last_assistant_message).includes(plain(text));
  const unsent = replies.filter((x) => !answered(x));
  const missing = unsent.length ? resend(unsent, unsent.length < replies.length, script) : '';
  if (script === VISUAL) return visualIn(input, jsonl, replies, missing);
  if (script === MOCKUP) return mockupIn(input, jsonl, { replies, unsent, missing });
  if (!KINDS[script]) return plainIn(input, script, jsonl, { replies, unsent, missing });
  const state = progressOf(jsonl, script);
  // 막은 기록이 남는 꼴이 바뀌어 셀 수 없으면 더 막지 않음
  if (input.stop_hook_active && !state.fed) return '';
  if (replies.length) return (state.resent ? '' : unsentIn(input.last_assistant_message, script, jsonl, replies, missing)) || (script === INTERVIEW ? strayReason(input, jsonl, replies, state) : '');
  return answered(shown) ? '' : unfinishedIn(input, script, state, jsonl);
}

/** 막을 출력, 아니면 null. */
export function decide(input, script, read = readTail) {
  if (!script || !input || input.agent_id) return null;
  if (!input.transcript_path || typeof input.last_assistant_message !== 'string') return null;
  const jsonl = read(input.transcript_path);
  const reason = script === PLAY ? playIn(input, jsonl) : reasonFor(input, script, jsonl);
  return reason ? { decision: 'block', reason } : null;
}

export const ascii = (json) => json.replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** 훅 입력 글로 낼 출력 줄. 막지 않거나 오류면 ''. */
export function run(script, raw, read) {
  try {
    const out = decide(JSON.parse(raw.replace(/^\uFEFF/, '')), script, read);
    return out ? `${ascii(JSON.stringify(out))}\n` : '';
  } catch {
    return '';
  }
}

const invokedDirectly = () => {
  const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
  return Boolean(process.argv[1]) && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url));
};

export async function readStdin() {
  let raw = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) raw += chunk;
  return raw;
}

if (invokedDirectly()) readStdin().catch(() => '').then((raw) => process.stdout.write(run(process.argv[2], raw)));
