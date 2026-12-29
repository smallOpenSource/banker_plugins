#!/usr/bin/env node
/*
 * ultra-init 과 all-in-one 이 단계를 건너뛰거나 도중에 턴을 끝내는 것을 막는 Stop 훅(Claude Code). hooks.json 이 아니라 두 스킬의
 * SKILL.md 앞머리 hooks: 에서 부르므로, 그 스킬을 부른 세션에서만 돈다. "작업이 작아서" 계획과 구현과 QA 를 모두 건너뛴 세션이 있었고,
 * 스킬의 글은 이미 그것을 금하고 있었다.
 *
 *   node stage-check.mjs <ultra-init|all-in-one>
 *
 * - 기록(transcript_path)에서 그 스킬을 부른 뒤에 실제로 한 것만 센다: 비용 한도(run-cost.mjs), ralplan 과 그 검토자의 판정, 반복 0 의
 *   게이트 기록, ralph, ralph-qa 와 그 report. 답이 했다고 적은 것은 세지 않는다. 남은 첫 단계 하나와 그 호출만 이유에 넣는다.
 * - ralph 앞에 제품 파일을 고쳤으면 되돌리지 않고 초안으로 두고 계획으로 돌아가게 한다. 사용자의 변경이 섞여 있을 수 있다.
 * - 막지 않는 때: ralph-qa 의 report 가 나옴(ITERATE, INCONCLUSIVE 도), 도구 확인이 떨어짐, 비용 한도를 묻는 중(답할 사용자가 없는 claude -p 는 빼고), --gated 와 --checkpoint 의
 *   승인을 기다림, 검토 5회에 합의 없음, 훅 가드나 Skill 도구의 오류가 되풀이됨, 사용자가 그만두라고 함, 뒤에서 도는 일이나 예약이 있음,
 *   하위 에이전트, 스킬을 부르지 않은 뒤 턴(끝나지 않은 실행의 단계를 그 턴에 다시 부른 때는 빼고).
 * - `STOPPED(<까닭>)` 은 ralph 를 부른 뒤에는 바로, 그 앞에서는 한 번 막은 뒤에 받는다. 단계를 건너뛰었다는 말은 까닭이 아니고, ralph 앞에서는
 *   작업의 크기나 드는 비용도 아니다. 다음에 부를 스킬(ralplan, ralph, ralph-qa)을 한 번도 부르지 않았으면 사용자만 풀 수 있는 것을 댄 까닭만 받는다(ralph-qa 앞에서는
 *   ralph 가 막힌 것도). 그 밖의 까닭은 같은 단계의 세 번까지 막고, 부르지 않은 스킬을 답에 적게 한다. ralph 뒤라도 ralph-qa 의 report 없이 그 판정이나 반복을 까닭으로 대면 한 번은 막고, seat-run.mjs 가 마지막에 낸 다음 명령을 준다.
 * - 한 턴에 같은 단계로 세 번, 모두 열 번까지 막는다. 기록에 남은 이 훅의 말을 세고, 셀 수 없으면 더 막지 않는다.
 * - OMC 의 ralph 나 ralplan 이 켜져 있으면 OMC 의 Stop 훅도 막는다. 그때는 그 지시가 먼저라고 적는다.
 * - BANKER_NO_STAGE_CONTINUE 가 있으면 아무것도 하지 않는다. 어떤 오류도 삼키고 항상 exit 0.
 */
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { modesOn } from '../skills/ralph-qa/references/ralph-signoff.mjs';
import { approved, blocked, readReviews } from '../skills/ralph-qa/references/review-records.mjs';
import { ASKING, FED, QUIT, ascii, isNewWord, isNotice, itemsOf, parsed, readStdin, readTail, running, skillsIn, textOf } from './reply-check.mjs';

const SAME = 3, TOTAL = 10, ROUNDS = 5;
const SKILLS = {
  'ultra-init': { hold: '--gated', start: '시작', plan: 'Phase 1', base: 'Before Phase 2', build: 'Phase 2', qa: 'Phase 3', done: 'Phase 4' },
  'all-in-one': { hold: '--checkpoint', start: 'Start here', plan: 'Stage 1', base: 'Before Stage 2', build: 'Stage 2', qa: 'Stage 3', done: 'Final report' },
};
const STEP = { ralplan: 'plan', plan: 'plan', 'omc-plan': 'plan', ralph: 'build', 'ralph-qa': 'qa' };
const LABEL = { cost: '비용 한도', plan: 'ralplan', review: '계획의 검토', base: '기준선', build: 'ralph', finish: 'ralph 의 마무리', qa: 'ralph-qa', report: 'ralph-qa 의 report' };
const LEFT = [['ralplan', ['cost', 'plan', 'review']], ['기준선', ['cost', 'plan', 'review', 'base']], ['ralph', ['cost', 'plan', 'review', 'base', 'build', 'finish']], ['ralph-qa', Object.keys(LABEL)]];
const EARLY = ['cost', 'plan', 'review', 'base', 'build']; // ralph 를 부르기 전
const UNCALLED = ['cost', 'plan', 'build', 'qa']; // 다음에 부를 스킬을 아직 부르지 않은 단계
const CHOICE = /ralph-qa|사용자[^\n]*(?:고르|고른|골라|선택|정하|정할|정한|결정|확인|승인)/; // ralph 가 막힌 것이 아니라 ralph-qa 를 부를지 묻는 말

const SKIPPED = /건너|생략|미실행|skip/i;
const SMALL = /작(?:은|아|다|음|고|업이 작)|간단|단순|소규모|비용|시간|토큰|과(?:함|하다|도)|trivial|small|simple|overkill|too much/i;
const JUDGED = /ITERATE|REJECT|INCONCLUSIVE|APPROVE|VERDICT|blocker|반복|판정|좌석/i; // ralph-qa 가 report 로 끝맺을 일
const OUTSIDE = /자격 ?증명|credential|API ?(?:키|key)|로그인|권한|결제|네트워크|오프라인|(?:바깥|외부) 서비스/i; // 사용자만 풀 수 있음
const CLOSED = /STOPPED|ALL-IN-ONE COMPLETE|^[\s*_`#>]*완료/m;
const GUARDED = /^(?:Error: )?PreToolUse:\S+ hook (?:blocking )?error: /;
const REPORTED = /"command": "report",\s*"ok": (true|false)/;
const NEXT = /"next": (\[\r?\n[^]*?\r?\n {2}\])/; // seat-run.mjs 가 낸 다음 할 일
const NO_ANSWER = /="?\s*(?:stop|cancel|abort|중단|그만|멈|취소)/i; // AskUserQuestion 의 결과: "<물음>"="<답>"

const LEADER = /^(?:ultra-chain|ultra-init|all-in-one)$/; // 같은 단계를 제 차례로 부르는 스킬

const short = (name) => String(name).split(':').pop();
const stepOf = (name) => STEP[short(name)];
const mark = (skill) => `${skill} 의 단계가 남았습니다`;

/** 스킬을 부른 때의 상태. nobody 는 답할 사용자가 없는 실행(claude -p)인지, live 는 이번 턴이 이 실행의 것인지, over 는 끝난 실행인지, fed 는 이번 턴에 막은 말들. */
const begin = (e, args) => ({
  since: Date.parse(e.timestamp) || 0, args, nobody: e.entrypoint === 'sdk-cli', typed: isNewWord(e), live: true, over: false, said: '', fed: [], guards: 0, errors: 0,
  omc: null, cost: '', called: {}, base: false, reported: false, next: [], answered: false, edited: new Set(),
});

/** 사용자의 새 말 하나. 도는 동안 넣은 말(attachment)은 새 턴이 아님. */
function hear(run, e) {
  const text = textOf(e.attachment ? e.attachment.prompt : e.message?.content);
  if (QUIT.test(text)) run.over = true;
  if (e.attachment) return;
  if (CLOSED.test(run.said)) run.over = true;
  Object.assign(run, { live: false, answered: true, fed: [], guards: 0, errors: 0 });
}

/** 단계를 하나 부름: 끝나지 않은 실행이면 뒤 턴도 이 실행의 것이 됨. */
function step(run, more) {
  Object.assign(run, more, { live: !run.over, guards: 0, errors: 0 });
}

const RUN_COST = /run-cost\.mjs["'\\]*\s+["']?start\b/, BASELINE = /gate-evidence[^]*\brun\b[^]*--iter[\s=]+["']?0\b/;

/** seat-run.mjs 의 출력에 든 next 의 줄들, 없거나 잘렸으면 []. */
function nextIn(text) {
  try {
    return JSON.parse(NEXT.exec(text)?.[1] ?? '[]').filter((x) => typeof x === 'string');
  } catch {
    return [];
  }
}

/** 명령 하나와 그 결과. */
function ranCommand(run, command, text) {
  if (/\bomc ralph verify --help\b/.test(command)) run.omc = run.omc || /\bomc ok\b|Usage: omc ralph verify/.test(text);
  if (RUN_COST.test(command) || /^정해짐: /m.test(text)) step(run, { cost: /^\[물을 글\]\s*$/m.test(text) ? 'ask' : /^정해짐: /m.test(text) ? 'set' : run.cost });
  if (BASELINE.test(command) || (command.includes('gate-evidence') && text.includes('not-a-git-tree'))) step(run, { base: true });
  if (command.includes('seat-run.mjs') && NEXT.test(text)) run.next = nextIn(text);
  const report = REPORTED.exec(text)?.[1];
  if (report || /seat-run\.mjs["'\\]*\s+["']?report\b/.test(command)) step(run, { reported: run.reported || report !== 'false' });
}

const OWN_FILE = /(?:^|[\\/])\.(?:omc|omx|claude|git)[\\/]/;

/** 도구 하나의 결과. */
function take(run, { name, input = {} }, result) {
  const text = textOf(result.content);
  if (result.is_error && GUARDED.test(text)) run.guards += 1;
  else if (name === 'Skill') {
    const called = stepOf(input.skill);
    if (result.is_error) run.errors += Number(Boolean(called));
    else if (called) step(run, { called: { ...run.called, [called]: true }, ...(called === 'plan' ? { answered: false } : {}) }); // 승인은 계획 뒤의 답
  } else if (typeof input.command === 'string') ranCommand(run, input.command, text);
  else if (name === 'AskUserQuestion') Object.assign(run, { answered: true, over: run.over || NO_ANSWER.test(text) });
  else if (/^(?:Write|Edit|MultiEdit|NotebookEdit)$/.test(name) && !result.is_error && !run.called.build) {
    const file = String(input.file_path ?? input.notebook_path ?? '');
    if (file && !OWN_FILE.test(file)) run.edited.add(file);
  }
}

/** 기록 한 줄이 부르거나 말한 것을 본 뒤의 실행. */
function turned(run, e, skill) {
  const word = isNewWord(e) && !isNotice(e), named = skillsIn(e), again = named.find((s) => short(s.name) === skill);
  if (again && (word || !run?.live)) return begin(e, word ? /<command-args>([^]*?)<\/command-args>/.exec(again.args)?.[1] ?? '' : again.args.replace(/^undefined$/, ''));
  if (run && word) hear(run, e);
  if (run && !again && named.some((s) => (word ? s.name.includes(':') : LEADER.test(short(s.name))))) run.over = true; // 다른 스킬의 차례
  return run;
}

/** 기록에서 본 이 스킬의 마지막 실행, 없으면 null. */
export function runOf(jsonl, skill) {
  const calls = new Map();
  let run = null;
  for (const e of jsonl.split('\n').map(parsed).filter((x) => x && !x.isSidechain)) {
    run = turned(run, e, skill);
    if (!run) continue;
    for (const c of itemsOf(e, 'tool_use')) calls.set(c.id, c);
    for (const r of itemsOf(e, 'tool_result')) if (calls.has(r.tool_use_id)) take(run, calls.get(r.tool_use_id), r);
    const text = textOf(e.message?.content);
    if (e.type === 'assistant' && text) run.said = text;
    if (e.isMeta && text.startsWith(FED)) run.fed.push(text);
  }
  return run;
}

/** 계획의 검토: { rounds, architect, critic, ok }. ralph 를 부르기 전에만 물으므로 Architect 와 Critic 은 모두 계획을 본 것. */
function reviewsOf(run, session, env) {
  const r = readReviews({ codex: false, built: false, since: run.since, env: { ...env, CLAUDE_CODE_SESSION_ID: session } }) ?? { rounds: 0, architect: null, critic: null };
  return { ...r, ok: approved(r.critic) && !blocked(r.architect) };
}

/** ralph 의 PRD 에 끝나지 않은 이야기가 있는지. */
function openStories(repo, session) {
  const file = join(repo, '.omc', 'state', 'sessions', session, 'prd.json');
  const stories = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')).userStories : null;
  return Array.isArray(stories) && stories.some((s) => s?.passes !== true);
}

const askedFor = (run, name) => run.fed.filter((x) => x.includes(`[지금 할 일] ${LABEL[name]}:`)).length;

/** 남은 첫 단계의 이름. 없으면 ''. 기준선은 한 번만 청함: 잴 명령이 없는 저장소가 있음. */
function nextStep(run, { modes, reviews, stories }) {
  if (run.reported) return '';
  if (run.called.qa) return 'report';
  if (run.called.build) return modes.includes('ralph') || stories() ? 'finish' : 'qa';
  if (!run.called.plan) return run.cost === 'set' ? 'plan' : 'cost';
  if (!reviews().ok) return 'review';
  return run.base || askedFor(run, 'base') ? 'build' : 'base';
}

/** 계획을 시작하기 전에 멈출 수 있는 때: 도구가 없음, 비용 한도의 답을 기다림, 할 일을 적지 않고 부름. */
const notBegun = (run, answer) => run.omc === false || (run.cost === 'ask' && !run.nobody) || (!run.args.trim() && (run.typed || ASKING.test(answer)));

/** 답에 적은 STOPPED 의 까닭이 받을 만한지. told 는 이번 턴에 이미 막았는지. */
function goodReason(answer, name, told) {
  const why = /STOPPED\s*\(([^\n]*)/.exec(answer)?.[1];
  if (!why || SKIPPED.test(why)) return false;
  if (name === 'qa') return OUTSIDE.test(why) || !(SMALL.test(why) || CHOICE.test(why));
  return !EARLY.includes(name) || (told && !SMALL.test(why) && (!UNCALLED.includes(name) || OUTSIDE.test(why)));
}

/** ralph-qa 가 끝말을 내지 않았는데 그 판정이나 반복을 STOPPED 의 까닭으로 댐. */
function unjudged(name, answer) {
  const why = /STOPPED\s*\(([^\n]*)/.exec(answer)?.[1] ?? '';
  return (name === 'report' || (!EARLY.includes(name) && why.includes('ralph-qa'))) && JUDGED.test(why) && !OUTSIDE.test(why);
}

/** 남은 단계가 있어도 멈출 수 있는 때. */
function mayStop(run, name, answer, { reviews, skill, told }) {
  if (run.guards >= 2 || run.errors >= 2) return true;
  if (['cost', 'plan'].includes(name) && notBegun(run, answer)) return true;
  if (['base', 'build'].includes(name) && run.args.includes(SKILLS[skill].hold) && !run.answered) return true;
  if (name === 'review' && reviews().rounds >= ROUNDS) return true;
  return goodReason(answer, name, told) && !(unjudged(name, answer) && !askedFor(run, name));
}

// ---------- 막는 이유 ----------
const RQ = fileURLToPath(new URL('../skills/ralph-qa/references/', import.meta.url)).split(sep).join('/').replace(/\/$/, '');
const HEAD_COPY = '`git worktree add --detach <tmp> HEAD` 로 만든 사본에서 `--cwd <tmp>` 로 재고(node_modules 같은 의존성은 먼저 이어 둠) `git worktree remove <tmp>` 로 지웁니다';

/** 단계마다 할 일과 그 호출. */
const CALLS = {
  cost: ({ repo }) => `이 명령만 따로 돌립니다. 답할 사용자가 있는지는 이 명령이 정하니 먼저 묻지 않습니다: node "${RQ}/run-cost.mjs" start "${repo}" --question-tool <도구 목록에 AskUserQuestion 이 있으면 yes, 없으면 no>`,
  plan: ({ at, run }) => `Skill("oh-my-claudecode:ralplan") 을 부릅니다. 인자는 ${run.args.includes('--short') ? '' : '`--deliberate` 와 '}사용자가 맡긴 말 그대로, 그 뒤에 SKILL.md 의 ${at.plan} 이 정한 글과 "${at.start}" 의 \`ralplan:\` 줄입니다.`,
  review: ({ review }) => `계획이 아직 승인되지 않았습니다(기록에서 본 검토 ${review.rounds}회, Architect: ${review.architect ?? '판정 없음'}, Critic: ${review.critic ?? '판정 없음'}). 지적대로 고친 계획을 Agent(subagent_type "oh-my-claudecode:architect") 에게, 그다음 Agent(subagent_type "oh-my-claudecode:critic") 에게 보여 판정 줄을 새로 받습니다. 검토는 ${ROUNDS}회까지입니다.`,
  base: ({ repo, at }) => `node "${RQ}/gate-evidence.mjs" init --cwd "${repo}" 를 돌리고, 그 출력의 dir 을 <g> 로 해 잴 것마다 node "${RQ}/gate-evidence.mjs" run --dir "<g>" --id <tests 등> --cmd "<명령>" --timeout 600 --iter 0 --cwd "${repo}" 를 돌립니다. 작업 트리에 이미 변경이 있으면 ${HEAD_COPY}. 잴 명령이 없으면 그 사실을 적고 ${at.build} 로 갑니다.`,
  build: ({ at }) => `Skill("oh-my-claudecode:ralph") 를 부릅니다. 인자는 승인된 계획 파일의 경로와 SKILL.md 의 ${at.build} 가 정한 글, "${at.start}" 의 \`ralph:\` 줄, run-cost.mjs 가 낸 줄입니다.`,
  finish: ({ repo }) => `부른 ralph 가 아직 끝나지 않았습니다. prd.json 의 남은 이야기를 끝내고 검토자의 승인을 받은 뒤 node "${RQ}/ralph-signoff.mjs" "${repo}" 를 돌려 그 출력이 적은 차례를 따릅니다.`,
  qa: ({ at }) => `Skill("banker:ralph-qa") 를 부릅니다. 인자는 \`--gates=<잰 것들> --lens=both\` 와 SKILL.md 의 ${at.qa} 가 정한 글, "${at.start}" 의 \`ralph-qa:\` 줄입니다. 직접 돌린 시험은 이것을 대신하지 않습니다.`,
  report: ({ at, run }) => `부른 ralph-qa 를 끝까지 합니다. 끝말이 나올 때까지 좌석의 판정과 고침을 되풀이하고 node "${RQ}/seat-run.mjs" report 를 그 SKILL.md 의 인자로 돌립니다. 나온 글을 ${at.done} 의 마지막 답에 그대로 넣습니다. 한도가 남은 ITERATE 와 좌석이 잘못 읽은 blocker 는 멈출 까닭이 아니고, 다음 반복에서 그 좌석이 다시 판정합니다.${run.next.length ? ` seat-run.mjs 가 마지막에 낸 다음 할 일입니다:\n${run.next.join('\n')}` : ''}`,
};

/** ralph 앞에 고친 제품 파일을 어떻게 할지. */
function draftNote(run, name) {
  if (!EARLY.includes(name)) return [];
  if (!run.edited.size) return ['ralph 를 부를 때까지 제품 파일을 고치지 않습니다. 이미 고친 것이 있으면 되돌리지 않고 초안으로 둡니다.'];
  const files = [...run.edited].slice(0, 5).join(', ') + (run.edited.size > 5 ? ` 등 ${run.edited.size}개` : '');
  return [
    `ralph 앞에 고친 제품 파일이 있습니다(${files}). 되돌리지 않습니다. 사용자의 변경이 섞여 있을 수 있으니 git stash, git reset, git checkout, git restore 도 쓰지 않습니다.`,
    `초안으로 두고 이 단계부터 차례대로 합니다. ralplan 과 ralph 의 인자에 그 파일들과 "초안이니 계획에 맞는지 다시 판단" 이라고 적습니다.${name === 'base' ? '' : ` 기준선은 ${HEAD_COPY}.`} ralph 를 부를 때까지 제품 파일을 더 고치지 않습니다.`,
  ];
}

function reasonFor(skill, name, run, modes, more) {
  const left = LEFT.filter(([, until]) => until.includes(name)).map(([label]) => label).join(', ');
  return [
    `${mark(skill)}(${left}). 턴을 끝내지 않고 이어 합니다. 작업이 작다, 시험을 직접 돌렸다, 비용이나 시간이 든다는 것은 단계를 뺄 까닭이 아닙니다. 사용자는 이 명령을 부르며 그 비용을 받아들였습니다. 앞 답에 STOPPED 나 완료라고 적었으면 거둡니다.`,
    `[지금 할 일] ${LABEL[name]}: ${CALLS[name]({ ...more, run, at: SKILLS[skill] })}`,
    ...draftNote(run, name),
    ...(modes.length ? [`OMC 의 ${modes.join(', ')} 모드가 켜져 있습니다. OMC 의 Stop 훅이 그것을 이으라고 했으면 그 지시가 먼저입니다.`] : []),
    ...(UNCALLED.includes(name) ? [`이 세션의 기록에 부른 자리가 없습니다. 그래도 부르지 않고 끝내면 마지막 답의 첫 줄 바로 아래에 \`부르지 않은 스킬: ${left.replace('기준선, ', '')}\` 를 그대로 적습니다.`] : []),
    '그것이 끝나면 같은 턴에서 SKILL.md 의 다음 단계로 갑니다. 사용자만 풀 수 있는 것(자격 증명, 바깥 서비스, 사용자가 정할 것, 그만두거나 빼라는 사용자의 말)이 막고 있을 때만 첫 줄을 `STOPPED(<막는 것>)` 로 해 다시 보냅니다.',
  ].join('\n');
}

/** 볼 것이 있는 멈춤인지: 이 세션의 끝난 답이고, 뒤에서 도는 일이나 예약이 없음. */
const isEnd = (input) => Boolean(input?.session_id && input.transcript_path) && !input.agent_id && typeof input.last_assistant_message === 'string'
  && !running(input) && !(Array.isArray(input.session_crons) && input.session_crons.length);

/** 막을 출력, 아니면 null. */
export function decide(input, skill, { env = process.env, read = readTail } = {}) {
  if (env.BANKER_NO_STAGE_CONTINUE || !SKILLS[skill] || !isEnd(input)) return null;
  const run = runOf(read(input.transcript_path), skill);
  if (!run || !run.live || run.over || (input.stop_hook_active && !run.fed.length)) return null;
  const session = input.session_id, repo = env.CLAUDE_PROJECT_DIR || input.cwd || '.';
  let review = null;
  const reviews = () => (review ??= reviewsOf(run, session, env));
  const modes = modesOn(repo, { ...env, CLAUDE_CODE_SESSION_ID: session }).map((m) => m.mode);
  const name = nextStep(run, { modes, reviews, stories: () => openStories(repo, session) });
  const mine = run.fed.filter((x) => x.includes(mark(skill))).length;
  if (!name || askedFor(run, name) >= SAME || mine >= TOTAL || mayStop(run, name, input.last_assistant_message, { reviews, skill, told: mine > 0 })) return null;
  return { decision: 'block', reason: reasonFor(skill, name, run, modes, { repo: repo.split(sep).join('/'), review }) };
}

/** 훅 입력 글로 낼 출력 줄. 막지 않거나 오류면 ''. */
export function run(skill, raw, more) {
  try {
    const out = decide(JSON.parse(raw.replace(/^\uFEFF/, '')), skill, more);
    return out ? `${ascii(JSON.stringify(out))}\n` : '';
  } catch {
    return '';
  }
}

const invokedDirectly = () => {
  const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
  return Boolean(process.argv[1]) && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url));
};

if (invokedDirectly()) readStdin().catch(() => '').then((raw) => process.stdout.write(run(process.argv[2], raw)));
