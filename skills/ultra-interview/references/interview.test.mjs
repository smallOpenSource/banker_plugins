// interview.mjs 의 시험. 실제 세션에서 되풀이된 초안의 잘못과, 막히면 안 되는 초안을 함께 봄
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { keep } from './page-text.mjs';
import { addressKey, bodilessPages, lfmPages, openedPages, searchesIn, seenAddresses, unsavedIn, webFetched } from './web-log.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.join(HERE, 'interview.mjs');
const SKILL = fs.readFileSync(path.join(HERE, '..', 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
const FORMS = fs.readFileSync(path.join(HERE, 'forms.md'), 'utf8').replace(/\r\n/g, '\n');
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'interview-test 한글-'));
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

// 시험을 돌리는 세션의 기록을 읽지 않게 함. 세션 기록을 다루는 시험만 채움
const ENV = Object.assign({}, process.env, { CLAUDE_CONFIG_DIR: path.join(ROOT, 'claude'), CODEX_HOME: path.join(ROOT, 'codex') });
delete ENV.CLAUDE_CODE_SESSION_ID;
delete ENV.CODEX_THREAD_ID;

// 저장소 파일을 요구하지 않는 빈 폴더에서 돌림
const run = (...args) => runIn(ROOT, ...args);
function once(cwd, ...args) {
  return onceWith(TOOL, cwd, ...args);
}
function onceWith(tool, cwd, ...args) {
  const r = spawnSync(process.execPath, [tool, ...args], { encoding: 'utf8', cwd, env: ENV });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
// 처음 보는 짝은 한 번 견주라고 돌려보내므로, 그때는 고치지 않고 다시 실행함
function runIn(cwd, ...args) {
  const r = once(cwd, ...args);
  return /^꼴은 모두 맞음/.test(r.out) ? once(cwd, ...args) : r;
}
let seq = 0;
function draftFile(d) {
  const dir = path.join(ROOT, String(++seq));
  fs.mkdirSync(dir);
  const file = path.join(dir, 'items.json');
  save(file, d);
  return file;
}
// masters 를 다루지 않는 시험의 초안에는 lfm 을 마친 줄을 채움. 비운 초안은 { masters: undefined } 로 씀
const MASTERS = [{ m: 'M-1', practice: '작게 나눠 배포한다', verdict: '제외', note: '한 번만 배포함' }];
// 사용자의 말을 다루지 않는 시험의 초안에는 답한 말과 그 번호를 채움. 비운 초안은 { replies: undefined } 로 씀
const HEARD = (items) => {
  const mine = items.filter((i) => i.how === '사용자 답변').map((i) => i.n);
  return { replies: ['정한 대로 해 줘. 나머지는 추천대로 해'], heard: [{ said: '정한 대로 해 줘', items: mine, note: mine.length ? undefined : '맡김' }, { said: '나머지는 추천대로 해', note: '맡김' }] };
};
function save(file, d) {
  const talk = d && d.items && !('replies' in d) && d.items.some((i) => i.how || i.stuck) ? HEARD(d.items) : {};
  const full = d && d.items && !('masters' in d) ? Object.assign({ masters: MASTERS }, talk, d) : d && d.items ? Object.assign(talk, d) : d;
  fs.writeFileSync(file, typeof d === 'string' ? d : JSON.stringify(full, null, 2));
}
const body = (out) => (/^\[(?:보낼|넘길) 글\]\n([^]*)^\[(?:보낼|넘길) 글 끝\]\n/m.exec(out) || [])[1];
const ask = (d, ...more) => run('ask', draftFile(d), ...more);

const WEB = { items: [], opened: 'https://example.com/a', result: '읽음' };
const E = (n, more) => Object.assign({ n, text: '로그인 = OAuth 2.0', kind: 'E', url: 'https://example.com/a', basis: '4.1절 “Sign in with OAuth 2.0.”' }, more);
const I = (n, more) => Object.assign({ n, text: '로그인 = 구글 계정', kind: 'I', basis: 'README.md' }, more);
const P = (n, more) => Object.assign({ n, text: '사유 입력이 필수인가?', kind: 'P' }, more);
const draft = (...items) => ({ items, research: [Object.assign({}, WEB, { items: items.filter((i) => i.kind === 'E').map((i) => i.n) })] });
function refused(d, pattern, ...more) {
  const r = ask(d, ...more);
  assert.equal(r.code, 1, r.out + r.err);
  assert.match(r.out, pattern);
  assert.doesNotMatch(r.out, /\[보낼 글\]/);
}
function passes(d, ...more) {
  const r = ask(d, ...more);
  assert.equal(r.code, 0, r.out + r.err);
  return body(r.out);
}

// ---------- 스킬 글의 예와 틀 ----------

const example = JSON.parse(/```json\n([^]*?)\n```/.exec(SKILL)[1]);
const form = (title) => new RegExp('^## ' + title + '[^]*?```\\n([^]*?)```', 'm').exec(FORMS)[1];
function answered(d) {
  const next = JSON.parse(JSON.stringify(d));
  const at = (n) => next.items.find((i) => i.n === n);
  Object.assign(at(6), { decided: '무료 등급에서도 이 기능을 연다', how: '사용자 답변' });
  Object.assign(at(7), { decided: '이관 중 서비스를 멈추지 않는다', how: '추천' });
  next.items.push({ n: 8, text: '이관을 맡을 팀은 어디인가?', kind: 'P', decided: '이관은 운영팀이 맡는다', how: '사용자 답변' });
  next.items.push({ n: 9, text: '첫 판에 통계 화면을 넣는가?', kind: 'P', decided: '통계 화면은 넣지 않는다', how: '사용자 답변' });
  next.replies = ['답할게. 무료 등급에서도 열어 줘. 이관은 운영팀이 맡아. 첫 판에 통계는 필요 없어. 나머지는 추천대로 정해 줘'];
  next.heard = [
    { said: '답할게', note: '인사' }, { said: '무료 등급에서도 열어 줘', items: [6] }, { said: '이관은 운영팀이 맡아', items: [8] },
    { said: '첫 판에 통계는 필요 없어', items: [9] }, { said: '나머지는 추천대로 정해 줘', note: '맡김' },
  ];
  next.masters = [
    { m: 'M-1', practice: '서비스를 멈출 수 있는 한도를 먼저 정한다', verdict: '적용', items: [7] },
    { m: 'M-2', practice: '이관 전담 조직을 둔다', verdict: '제외', note: '운영팀이 한 팀뿐임' },
  ];
  return next;
}

test('앞머리의 Stop 훅: 플러그인의 reply-check.mjs 를 이 도구의 이름으로 부름', () => {
  assert.match(SKILL.split('\n---\n')[0], /\nhooks:\n  Stop:\n    - hooks:\n        - type: command\n          command: 'node "\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/run\.cjs" "\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/reply-check\.mjs" interview\.mjs'\n          timeout: 10$/);
});

// 훅은 이 글들의 첫머리로 글을 내지 않은 것을 앎
test('글 없이 끝낸 턴을 막는 훅이 new 와 돌려보낸 출력을 알아봄', async () => {
  const { progressOf } = await import(new URL('../../../hooks/reply-check.mjs', import.meta.url));
  const seen = (command, r) => progressOf([
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't', content: r.out + r.err }] } }].map((x) => JSON.stringify(x)).join('\n'));
  const started = run('new'), at = started.out.trim();
  assert.ok(seen('node interview.mjs new', started).open.endsWith(' ask "' + at + '"'));
  fs.writeFileSync(at, JSON.stringify({ items: [{ n: 1, kind: 'E', text: '가' }] }));
  const back = run('ask', at);
  assert.equal(back.code, 1);
  assert.ok(back.out.includes(seen('node interview.mjs ask', back).open) && seen('node interview.mjs ask', back).open);
  fs.readdirSync(path.dirname(at)).forEach((f) => fs.unlinkSync(path.join(path.dirname(at), f)));
  fs.rmdirSync(path.dirname(at));
});

test('SKILL.md 의 예로 forms.md 의 두 틀이 그대로 나오고, 같은 글을 파일로도 씀', () => {
  const file = draftFile(example), asked = run('ask', file);
  assert.equal(asked.code, 0, asked.out + asked.err);
  assert.equal(body(asked.out), form('질문 턴의 글'));
  assert.equal(fs.readFileSync(file.replace(/\.json$/, '.ask.md'), 'utf8'), form('질문 턴의 글'));
  save(file, answered(example));
  const done = run('final', file);
  assert.equal(done.code, 0, done.out + done.err);
  assert.equal(body(done.out), form('마지막 글'));
  assert.equal(run('final', file).out, done.out);
});

// ---------- 되풀이된 잘못 ----------

test('법이 정할 만한 질문은 까닭과 연 자리가 있어야 지나감', () => {
  for (const text of ['휴가 기록을 얼마나 보관할까요?', '기록 보존 기간은 몇 년인가?', '신청 기간에 포함된 공휴일과 주말은 차감에서 제외하는가?', '탈퇴 뒤 언제 파기하는가?']) {
    refused(draft(E(1), P(2, { text })), /#2 법이나 규정이 정할 수 있는 말/);
    refused(draft(E(1), P(2, { text, notLaw: '회사가 정함' })), /research 에 이 번호로 연 자리/);
    const d = draft(E(1), P(2, { text, notLaw: '조문에 기간이 없음' }));
    d.research[0].items.push(2);
    assert.match(passes(d), /^- \*\*#2\*\* .* \[P, 조사에서 답 없음\]$/m);
  }
});

// 2026-12-28 Rocky 8 세션(170r2): "공휴일" 이 걸리자 정한 말에서 "공휴일도 제외" 를 빼고 공휴일의 정의만 새 가정으로 적어, 휴가 일수에서 뺀다는 결정이 사라짐
test('법이 정할 만한 말이 든 결정을 돌려보낼 때 그 말을 지우지 말고 그 줄에 남기라고 함', () => {
  const day = (more) => P(2, { text: '휴가 일수를 셀 때 주말을 빼는가?', decided: '주말을 빼고, 공휴일도 사내 목록으로 제외', how: '추천', ...more });
  const keep = /#2 법이나 규정이[^\n]*이 말을 지우지 않음\(지우면 다시 돌려보냄\)\. /;
  const first = finish(asked(E(1), P(2, { text: '휴가 일수를 셀 때 주말을 빼는가?' })), [E(1), day()]);
  assert.equal(first.code, 1);
  assert.match(first.out, keep);
  assert.match(first.out, /이 줄을 이렇게 바꿈: \{"n":2,[^\n]*공휴일도 사내 목록으로 제외","how":"추천","notLaw":"<[^\n]*"items": \[2\][^\n]*법이 정하는 사실[^\n]*새 번호의 가정으로/);
  const second = finish(asked(E(1), P(2, { text: '휴가 일수를 셀 때 주말을 빼는가?' })), [E(1), day({ notLaw: '휴가 일수에서 뺄지는 회사가 정함' })]);
  assert.equal(second.code, 1);
  assert.match(second.out, keep);
  assert.match(second.out, /research 에 이 번호로 연 자리가 없음\.[^\n]*그 조사 줄의 items 에 이 번호를 더하고/);
  assert.doesNotMatch(second.out, /notLaw 에 그렇게 본 까닭을 적/, '이미 적은 것을 다시 적으라고 하지 않음');
});

// 2026-12-28 Rocky 8 세션(185r)의 항목 파일을 줄여 씀. #19 가 걸리자 바로 다음 명령에서 "주말은 ..." 으로 바꿔 지나갔고, 확정 글에는 공휴일을 어떻게 셀지가 없는데 "미해결 0" 이었음
const WORK_LAW = 'https://www.law.go.kr/LSW/lsLinkProc.do?lsNm=근로기준법&joNo=006000&mode=10', ASKED_19 = '주말과 공휴일은 신청 일수에서 뺄 것인가?';
const holiday = (row, ...more) => Object.assign(draft(), {
  items: [E(2, { text: '1년간 80% 이상 출근한 직원의 연차 = 15일', url: WORK_LAW, basis: '제60조 제1항 “사용자는 1년간 80퍼센트 이상 출근한 근로자에게 15일의 유급휴가를 주어야 한다.”' }), P(16, { text: '신청 시 사유 입력을 필수로 하는가?' })].concat(row || [], more),
  research: [{ items: [2], opened: [WORK_LAW], result: '제60조 본문을 읽음. [시행 2026. 12. 10.]' }]
});
const P19 = (more) => P(19, { text: ASKED_19, ...more }), WEEKEND = P(19, { text: '주말은 신청 일수에서 뺄 것인가?' });
const LOST_19 = /- #19 의 "공휴일" 을\(를\) 정하는 줄이 없음\. 앞의 글은 "주말과 공휴일은 신청 일수에서 뺄 것인가\?"\. [^\n]*이 줄로 되돌림: (\{"n":19,[^\n]*?\})\. 요청 범위 밖이면/;
// 공휴일을 정하는 제55조를 읽지 않고도 물을 수 있는 까닭
const SMALL = '. 상시 4명 이하 사업장이라 휴일 조문은 여기에 들지 않음';
const linked = (d) => { d.research[0].items.push(19); d.research[0].result += '. 공휴일을 뺄지는 이 조문에 없음' + SMALL; return d; };
function told19() {
  const file = draftFile(holiday(P19())), r = run('ask', file);
  assert.equal(r.code, 1);
  assert.match(r.out, /- #19 공휴일을 휴일로 정하는 조문을 아직 읽지 않음\. 이 말을 지우지 않음\(지우면 다시 돌려보냄\)\. [^\n]*fetch "[^"]*items\.json" "https:[^"]*&mode=10" --find "휴일"/);
  return file;
}
const resend = (file, d, name = 'ask') => { save(file, d); return run(name, file); };

test('걸린 낱말을 지우고 다시 내면 사라진 말과 되살릴 줄을 냄. 되돌리거나 범위 밖이라고 적으면 지남', () => {
  const file = told19(), lost = [holiday(WEEKEND), holiday(null), holiday(WEEKEND, I(20, { text: '공휴일 = 관공서의 공휴일에 관한 규정이 정하는 날을 따름', basis: '본문 확인 못 함. law.go.kr 에서 확인' }))];
  for (const d of lost.slice(0, 2)) assert.match(resend(file, d).out, LOST_19);
  const row = JSON.parse(LOST_19.exec(resend(told19(), lost[2]).out)[1]);
  assert.equal(row.text, ASKED_19);
  assert.match(resend(told19(), linked(holiday(row))).out, /#19 법이나 규정이/, '틀의 <까닭> 을 그대로 두면 적은 것이 아님');
  assert.match(body(resend(file, linked(holiday(P19({ notLaw: '뺄지는 법에 없고 회사가 고름' })))).out), /\*\*#19\*\* 주말과 공휴일은/);
  assert.equal(resend(told19(), linked(holiday(WEEKEND, P(20, { text: '공휴일도 신청 일수에서 뺄 것인가?', notLaw: '회사가 고름' })))).out.includes('정하는 줄이 없음'), false, '새 번호로 나눈 것은 지운 것이 아님');
  const out = body(resend(told19(), holiday(WEEKEND, P(20, { text: '공휴일을 신청 일수에서 뺄 것인가?', removed: '첫 판은 주말만 다룸' }))).out);
  assert.match(out, /삭제 1: #20 "공휴일을 신청 일수에서 뺄 것인가\?" 범위 밖\(첫 판은 주말만 다룸\)/);
});

// 2026-12-28 Rocky 8 세션(267ra): "공휴일을 연차 사용 일수에서 뺄지?" 를 "빼지 않음(휴일은 차감하지 않는 방식)" 으로 정해 앞뒤가 반대로 읽힘
test('공휴일을 뺄지 묻는 줄에는 법이 정하면 묻지 않는 것과, 정한 내용을 한 가지로 읽히게 적는 꼴을 알림', () => {
  const out = ask(draft(E(1), P(13, { text: '공휴일을 연차 사용 일수에서 뺄지?' }))).out;
  assert.match(out, /연차로 차감해도 되는지까지 읽은 조문이 정하면 묻지 않고 그 조문의 E[^\n]*"뺄지" 가 두 가지로 읽히므로[^\n]*"공휴일은 연차에서 차감하지 않음"/);
  assert.doesNotMatch(ask(draft(E(1), P(2, { text: '첨부 파일의 최대 크기는?' }))).out, /차감/, '다른 말에는 붙이지 않음');
});

test('"법정 공휴일" 은 공휴일이 남으면 됨', () => {
  const file = draftFile(holiday(P(19, { text: '법정 공휴일과 주말을 휴가 일수에서 뺄지?' })));
  assert.equal(run('ask', file).code, 1);
  assert.match(resend(file, holiday(WEEKEND)).out, /#19 의 "공휴일" 을\(를\) 정하는 줄이 없음/);
  assert.doesNotMatch(resend(file, linked(holiday(P19({ notLaw: '회사가 고름' })))).out, /정하는 줄이 없음/);
});

test('지운 채로 끝까지 가면 정하지 못한 물음으로 글에 올리고, 마지막 글의 미해결로 셈', () => {
  const file = told19(), outs = [1, 2, 3, 4, 5].map(() => resend(file, holiday(WEEKEND))), sent = outs.findIndex((r) => r.code === 0);
  assert.ok(sent > 0, outs[4].out);
  assert.match(body(outs[sent].out), /- \*\*#16\*\* [^\n]*\n- \*\*#19\*\* 주말과 공휴일은 신청 일수에서 뺄 것인가\? \[P\]\n\n/);
  const decided = (text) => { const d = holiday({ ...WEEKEND, ...text, how: '추천' }); d.items[1] = { ...d.items[1], ...DONE }; return d; };
  let last;
  for (let i = 0; i < 6; i++) last = resend(file, decided({ decided: '주말은 신청 일수에서 뺌' }), 'final');
  assert.equal(last.code, 0, last.out);
  assert.match(body(last.out), /- 미해결: 1\n  - #20 주말과 공휴일은 [^\n]*닫히지 않은 까닭: #19 을\(를\) 고치며 "공휴일" 이\(가\) 빠져 정하지 못함\)[^]*- 판정: 미달/);
  const half = linked(decided({ text: ASKED_19, notLaw: '회사가 고름', decided: '주말은 신청 일수에서 뺌' }));
  assert.match(resend(file, half, 'final').out, LOST_19, '물음만 되살리고 주말만 정한 것');
  half.items[2].decided = '주말과 공휴일 모두 신청 일수에서 뺌';
  half.items.push(P(20, { text: ASKED_19, removed: '#19 과 같은 물음' }));
  const done = body(resend(file, half, 'final').out);
  assert.match(done, /\| 주말과 공휴일 모두 신청 일수에서 뺌 \|[^]*- 미해결: 0\n[^]*- 판정: 통과/);
});

// 2026-12-28 Windows 세션(267w)의 항목 파일을 줄여 씀. #14 와 #18 에서 "공휴일" 이 빠지자 스크립트가 #19, #20 을 더해 겹친 물음 셋이 나갔고,
// 다음 턴의 항목 파일에서 #20 은 말없이 사라지고 #19 는 다른 글로 새로 쓰임
const OFF = '공휴일과 주말을 휴가 일수에서 어떻게 뺄까?', OFF_18 = '휴가 일수 계산에서 주말과 공휴일을 뺄까?', ASK_18 = '휴가 일수 계산에서 주말(토·일)을 뺄까?';
const PAID = I(14, { text: '유급 공휴일 = 근로기준법의 대통령령이 정하는 값을 따름', basis: '본문 확인 못 함. 시행령 조문을 확인해야 함' });
const days = (...rows) => { const d = holiday(PAID, ...rows); d.research[0].items.push(14, 20); d.research[0].result += '. 공휴일을 뺄지는 이 조문에 없음' + SMALL; return d; };
const asks = (out) => (body(out).match(/^- \*\*#\d+\*\* .*$/gm) || []).map((s) => s.replace(/ \[P.*$/, ''));
const noted = (out) => JSON.parse('[' + /^\[알림\] 스크립트가 되살리거나 [^\n]*맞춤: (\{.*\})$/m.exec(out)[1] + ']');
const firstOf = (file) => JSON.parse(fs.readFileSync(path.join(path.dirname(file), 'items.first.json'), 'utf8')).first;
function pushed(file, d, name = 'ask') {
  save(file, d);
  return untilSent(file, name).out;
}

test('말이 빠진 물음을 되살릴 때 같은 물음이 열려 있으면 겹친 물음을 더하지 않음', () => {
  const file = draftFile(holiday(P(14, { text: OFF })));
  assert.equal(run('ask', file).code, 1);
  assert.equal(resend(file, days(P(18, { text: OFF_18 }))).code, 1);
  const out = pushed(file, days(P(18, { text: ASK_18 })));
  assert.deepEqual(asks(out).slice(1), ['- **#18** ' + OFF_18]);
  assert.deepEqual(noted(out), [{ n: 18, text: OFF_18, kind: 'P' }]);
  assert.deepEqual(firstOf(file), [2, 16, 14, 18]);
});

test('낱말이 조금 다른 같은 물음에는 빠진 물음을 붙이고, 다른 물음이면 새 번호로 냄', () => {
  const lost = (row) => { const file = draftFile(holiday(P(14, { text: OFF }))); assert.equal(run('ask', file).code, 1); return asks(pushed(file, days(row))).slice(1); };
  assert.deepEqual(lost(P(18, { text: ASK_18 })), ['- **#18** ' + ASK_18 + ' (함께 정할 것: #14 "' + OFF + '")']);
  assert.deepEqual(lost(P(18, { text: '반차를 신청할 수 있는가?' })), ['- **#18** 반차를 신청할 수 있는가?', '- **#19** ' + OFF]);
});

// #14 의 말이 빠진 채 나가 #19 가 더해진 글을 보낸 파일
function sent19() {
  const file = draftFile(holiday(P(14, { text: OFF })));
  assert.equal(run('ask', file).code, 1);
  const out = pushed(file, days(P(18, { text: '반차를 신청할 수 있는가?' })));
  assert.deepEqual(noted(out), [{ n: 19, text: OFF, kind: 'P' }]);
  assert.deepEqual(firstOf(file), [2, 16, 14, 18, 19], '스크립트가 더한 번호도 처음 번호에 듦');
  return file;
}
const HALF = P(18, { text: '반차를 신청할 수 있는가?' }), STATS = P(19, { text: '첫 판에 통계 화면이 필요한가?' });

test('스크립트가 더해 보낸 번호가 다음 턴에 사라지면 되살릴 줄을 내고, 끝까지 없으면 되살려 셈에 적음', () => {
  const file = sent19(), gone = resend(file, days(HALF));
  assert.equal(gone.code, 1);
  const row = JSON.parse(/- 사용자에게 보낸 #19 이\(가\) 사라짐\. 이 줄을 되살림: (\{[^\n]*?\})\. 다른 줄과 같은 물음이면/.exec(gone.out)[1]);
  assert.deepEqual(row, { n: 19, text: OFF, kind: 'P' });
  const out = pushed(file, days(HALF));
  assert.deepEqual(asks(out).slice(1), ['- **#18** ' + HALF.text, '- **#19** ' + OFF]);
  assert.match(body(out), /^항목 5개 \(처음 5, 루프 중 추가 0, 삭제 0, 빠진 것을 되살림 1: #19\)$/m);
  assert.doesNotMatch(body(out), /#19 이\(가\) 사라짐/);
  assert.match(resend(file, days(HALF)).out, /사용자에게 보낸 #19 이\(가\) 사라짐/, '되살려 낸 번호도 이어 기억함');
});

test('같은 물음이라 뺀 번호는 셈에 겹침으로 나오고, 가리킨 번호가 없으면 막음', () => {
  const file = sent19(), twin = P(20, { text: OFF_18, notLaw: '뺄지는 회사가 고름' }), d = (n) => days(HALF, twin, P(19, { text: OFF, removed: '#' + n + ' 과 같은 물음' }));
  assert.match(resend(file, d(30)).out, /- #19 의 removed 가 가리키는 #30 이\(가\) 남은 항목에 없음/);
  assert.match(body(resend(file, d(20)).out), /삭제 1: #19 "공휴일과 주말을 휴가 일수에서 어떻게 뺄까\?" 겹침\(#20 과 같은 물음\)\)$/m);
});

test('보낸 번호를 다른 물음에 쓰면 새 번호로 옮기게 하고, 끝까지 그대로면 스크립트가 옮겨 냄', () => {
  const file = sent19(), d = days(HALF, STATS), back = resend(file, d);
  assert.equal(back.code, 1);
  assert.match(back.out, /- #19 은\(는\) 다른 글로 사용자에게 보낸 번호임\.[^\n]*"첫 판에 통계 화면이 필요한가\?" 은\(는\) #20 \(으\)로 옮기고[^\n]*되살림[^\n]*\{"n":19,"text":"공휴일과 주말을/);
  const out = pushed(file, d);
  assert.deepEqual(asks(out).slice(1).sort(), ['- **#18** ' + HALF.text, '- **#19** ' + OFF, '- **#20** ' + STATS.text]);
  assert.match(body(out), /루프 중 추가 1: #20, 삭제 0, 빠진 것을 되살림 1: #19\)/);
  assert.deepEqual(noted(out).map((i) => i.n), [20, 19]);
  assert.match(resend(file, d).out, /- #19 은\(는\) 다른 글로[^\n]*은\(는\) #20 \(으\)로 옮기고/, '한 번 옮긴 번호로 다시 옮김');
});

test('번호를 한 칸씩 밀어 쓴 것을 알아보고, 옮긴 번호를 사용자의 말에도 맞춤', () => {
  // 2026-12-27 Rocky 8 세션(46): 물음을 하나 끼워 넣으며 #10 부터 한 칸씩 밀림
  const file = asked(E(1), P(2, { text: '신청 시 사유 입력을 필수로 하는가?' }), P(3, { text: '화면에 잔여 연차 일수를 보여 주는가?' }));
  const d = { ...draft(E(1), P(2, { text: '병가 신청 시 증빙 파일을 받는가?', decided: '병가만 증빙 파일을 받음', how: '사용자 답변' }), P(3, { text: '신청 시 사유 입력을 필수로 하는가?', decided: '사유는 선택 입력', how: '추천' })), replies: ['증빙은 병가만 받아'], heard: [{ said: '증빙은 병가만 받아', items: [2] }] };
  assert.match(resend(file, d, 'final').out, /- #2 은\(는\) 다른 글로[^\n]* #4 \(으\)로 옮기고[^]*- #3 은\(는\) 다른 글로[^\n]* #2 \(으\)로 옮기고/);
  const out = body(pushed(file, d, 'final'));
  assert.match(out, /^\| 4 \| 병가 신청 시 증빙 파일을 받는가\? \| 병가만 증빙 파일을 받음 \| 사용자 답변/m);
  assert.match(out, /^\| 2 \| 신청 시 사유 입력을 필수로 하는가\? \| 사유는 선택 입력 \| 추천/m);
  assert.match(out, /- 미해결: 1\n  - #3 화면에 잔여 연차 일수를 보여 주는가\? \(닫히지 않은 까닭: 앞에서 물은 줄이 항목 파일에서 빠져 되살림\)/);
  const more = { ...d, items: d.items.concat(P(4, { text: '화면에 잔여 연차 일수를 보여 주는가?', decided: '보여 줌', how: '추천' })) }, next = asked(E(1), P(2, { text: '신청 시 사유 입력을 필수로 하는가?' }), P(3, { text: '화면에 잔여 연차 일수를 보여 주는가?' }));
  const said = resend(next, more, 'final').out;
  assert.match(said, /- #4 의 글은 #3 으로 사용자에게 보낸 것임\. 지금의 글 [^\n]* #3 \(으\)로 옮기고/);
  assert.doesNotMatch(said, /이 줄로 되살림|사라짐/, '제 번호로 돌아가는 글은 되살릴 줄을 따로 내지 않음');
  const whole = body(pushed(next, more, 'final'));
  assert.deepEqual(whole.match(/^\| \d+ \| [^|]*/gm).map((x) => x.trim()).filter((x) => /[?]$/.test(x)).sort(), ['| 2 | 신청 시 사유 입력을 필수로 하는가?', '| 3 | 화면에 잔여 연차 일수를 보여 주는가?', '| 5 | 병가 신청 시 증빙 파일을 받는가?']);
  assert.match(whole, /- 미해결: 0\n/);
});

test('말을 다듬거나 좁힌 물음과, 사용자가 고쳐 준 가정은 번호를 다시 쓴 것이 아님', () => {
  const file = asked(E(1), P(2, { text: '반차와 시간 단위 신청을 허용할까?' }), I(3));
  const r = finish(file, [E(1), P(2, { text: '반차를 신청할 수 있는가?', decided: '반차 신청 가능', how: '추천' }), P(3, { text: '인증 수단은?', decided: '사번과 비밀번호', how: '사용자 답변', said: '사번으로 들어가' }), P(4, { text: '시간 단위 휴가를 허용하는가?', decided: '없음', how: '추천' })], { replies: ['사번으로 들어가'], heard: [{ said: '사번으로 들어가', items: [3] }] });
  assert.equal(r.code, 0, r.out);
});

test('보낸 줄이 적히지 않은 옛 기록도 읽고, 처음 번호가 사라지면 막음', () => {
  const file = asked(E(1), P(2), P(3, { text: '반차를 신청할 수 있는가?' })), told = path.join(path.dirname(file), 'items.told.json'), old = JSON.parse(fs.readFileSync(told, 'utf8'));
  delete old.sent;
  fs.writeFileSync(told, JSON.stringify(old));
  assert.match(finish(file, [E(1), P(2, DONE)]).out, /처음에 센 #3 이\(가\) 사라짐/);
  assert.equal(finish(file, [E(1), P(2, DONE), P(3, { text: '반차를 신청할 수 있는가?', removed: '첫 판 밖' })]).code, 0);
});

test('사람이 고를 물음의 약한 낱말은 notLaw 한 구절이면 됨을 먼저 알리고, 그대로 붙여 까닭만 채우면 지남', () => {
  const r = ask(draft(E(1), P(2, { text: '첨부 파일의 최대 크기는?' }))), row = JSON.parse(/이렇게 바꿈: (\{[^\n]*?\})\. 이것만 하면 됨\. /.exec(r.out)[1]);
  row.notLaw = '화면의 선택이라 법이 없음';
  assert.match(passes(draft(E(1), row)), /\*\*#2\*\* 첨부 파일의 최대 크기는\?/);
  const two = ask(draft(E(1), P(2, { text: '탈퇴 기록의 보관 기간은?' }), P(3, { text: '신청에서 공휴일을 빼는가?' })));
  assert.equal(two.out.split('lsLinkProc').length, 2, '주소의 꼴은 한 번만 냄');
});

test('다른 검사도 걸린 말이나 줄을 지워서는 지나가지 못함', () => {
  const back = (from, to, want) => { const file = draftFile(from); assert.equal(run('ask', file).code, 1); save(file, to); const r = run('ask', file); assert.equal(r.code, 1); assert.match(r.out, want); return file; };
  const stack = I(3, { text: '구현 스택 = React 19, TypeScript, 서버 Node 22' });
  const file = back(draft(E(1), P(2), stack), draft(E(1), P(2), I(3, { text: '프론트엔드 = React 19' })), /- #3 의 "TypeScript" 이\(가\) 어느 줄에도 없음\.[^]*- #3 의 "서버 Node 22" /);
  assert.equal(resend(file, draft(E(1), P(2), I(3, { text: '프론트엔드 = React 19' }), I(4, { text: '언어 = TypeScript' }), I(5, { text: '서버 = Node 22' }))).code, 0);
  const law = (text, basis) => draft(E(1), P(2), I(3, { text, basis })), full = '연차 사용 시기 = 직원이 청구한 때에 부여하고, 사업에 막대한 지장이 있을 때만 바꿈';
  const follows = draftFile(law(full, '제60조'));
  assert.equal(run('ask', follows).code, 1);
  assert.doesNotMatch(resend(follows, law('연차 사용 시기 = 근로기준법 제60조가 정하는 값을 따름', '본문 확인 못 함. law.go.kr 에서 확인')).out, /어느 줄에도 없음/, '값을 빼고 법을 따른다고 적는 것은 안내한 대로임');
  back(draft(E(1), P(2, { text: '사유는 필수인가? 첨부 파일도 받는가?' })), draft(E(1), P(2, { text: '사유는 필수인가?' })), /- #2 의 "첨부 파일도 받는가" 이\(가\) 어느 줄에도 없음/);
  back(draft(E(1), P(2), I(3, { basis: '' })), draft(E(1), P(2)), /- #3 이\(가\) 사라짐: "로그인 = 구글 계정"/);
  back({ ...draft(E(1), P(2, { was: 'E' })) }, draft(E(1), P(2)), /#2 E 후보인데 조사 줄이 없음/);
  const m = (...rows) => ({ ...draft(E(1), P(2)), masters: [...MASTERS, ...rows] });
  back(m({ m: 'M-2', practice: '플래그로 끈다', verdict: '보류' }), m(), /- masters 에서 M-2 이\(가\) 사라짐/);
  const talk = (replies, ...heard) => ({ ...draft(E(1), P(2, { ...DONE, how: '사용자 답변' })), replies: [replies], heard });
  const said = { said: '사유는 선택으로 해.', items: [2] }, spoke = asked(E(1), P(2));
  assert.match(resend(spoke, talk('사유는 선택으로 해. 첫 판에 통계는 필요 없어.', said), 'final').out, /heard 에 없는 문장 1개/);
  assert.match(resend(spoke, talk('사유는 선택으로 해.', said), 'final').out, /replies 에서 사용자의 말 "첫 판에 통계는 필요 없어\." 이\(가\) 사라짐/);
});

test('법이 정할 만한 말을 돌려보낼 때 한국 법의 조문이 오는 주소를 함께 알림', () => {
  refused(draft(E(1), P(2, { text: '탈퇴 회원의 개인정보를 얼마 동안 보관할까?' })), /#2 법이나 규정이[^\n]*\(한국 법이면[^\n]*lsLinkProc\.do\?lsNm=/);
});

test('법이 정할 수도 있는 말은 까닭만 적으면 지나감', () => {
  const text = '첨부 파일의 최대 크기는?';
  refused(draft(E(1), P(2, { text })), /"최대"/);
  passes(draft(E(1), P(2, { text, notLaw: '화면의 선택이라 법이 없음' })));
});

test('법이 정할 만한 것을 추천으로 닫거나 근거 없이 I 로 옮겨도 잡고, 사용자의 답은 묻지 않음', () => {
  const kept = { text: '휴가 기록을 얼마나 보관하는가?', decided: '3년 보관한다' };
  refused(draft(E(1), P(2, { ...kept, how: '추천' })), /#2 법이나 규정/);
  passes(draft(E(1), P(2, { ...kept, how: '사용자 답변' })));
  refused(draft(E(1), I(2, { text: '휴가 기록 보관 기간 = 3년', basis: '일반 관행' })), /#2 법이나 규정/);
});

test('한 줄에 사실이 여럿이면 막고, 까닭을 적으면 지나감', () => {
  for (const text of ['기술 스택은 React 19 + TypeScript + Node 22', '대상은 한국 법인 1곳, 직원 80명', '3년 이상은 2년마다 1일 가산, 총 25일 한도', '직원이 신청하고 팀장이 승인한다', '승인 전에는 취소할 수 있다. 승인 뒤에는 못 한다', '스택 = React 19.3.1, TypeScript, Node 22', '로그인과 구현 기반 = Google 로그인 및 React 사용']) {
    refused(draft(E(1), I(2, { text })), /#2 한 줄에 사실이 여럿/);
    passes(draft(E(1), I(2, { text, oneFact: '한 문서의 한 줄' })));
  }
});

test('한 사실인 줄은 까닭 없이 지나감', () => {
  for (const text of ['인증 = OAuth 2.0 authorization code + PKCE', '육아휴직, 출산전후휴가 등은 출근으로 간주', '주말을 제외하고 센다', '직원 수 = 1,200명', '새 화면은 src/pages/ 아래 함수 컴포넌트(한 파일, 80줄 안팎)', '파일 이름은 규칙이 정하는 값을 따름',
    '잔여 연차와 신청 후 잔여 일수를 함께 표시', '화면 기술 = React 19 와 TypeScript', '대상 규모와 관할 = 한국 법인 직원 80명', '제출 오류 안내 = 오류 요약과 오류 필드 가까이에 오류 메시지를 제공', '파일 이름과 폴더의 규칙 = 저장소의 README 와 설정 파일이 정하는 값을 따름']) {
    passes(draft(E(1), I(2, { text })));
  }
});

// 2026-12-29 macOS 의 Codex 세션(251mx): 사실 둘을 "와" 와 "및" 으로 이은 줄이 그대로 확정 글에 실림
test('이름 둘에 값 둘을 이은 가정은 짝지은 두 줄을 보이며 나누게 함', () => {
  refused(draft(E(1), I(2, { text: '로그인과 구현 기반 = 기존 사내 포털의 Google 로그인 및 React/TypeScript 사용' })), /#2 한 줄에 사실이 여럿으로 보임\(이름 둘에 값 둘\)[^\n]*\(예: "로그인 = 기존 사내 포털의 Google 로그인", "구현 기반 = React\/TypeScript 사용"\)/);
});

test('가정에 답이 없는 줄이 들면 막음', () => {
  for (const text of ['사유를 받을지 정해야 한다', '알림 채널 미정', '대리 승인을 허용하는가', '메일 발송 여부', '누가 승인하나?']) {
    refused(draft(E(1), I(2, { text })), /#2 답이 없는 줄/);
    passes(draft(E(1), I(2, { text, hasAnswer: '요청에 적힌 문장 그대로임' })));
  }
});

test('E 는 http 주소가 있고, 그 주소가 이 번호의 조사 줄에 있어야 함', () => {
  refused(draft(E(1, { url: '' })), /#1 E 인데 url/);
  refused(draft(E(1, { url: '위 링크' })), /#1 E 인데 url/);
  refused(draft(E(1, { url: 'https://example.com/' })), /#1 이 번호의 조사 줄에 https:\/\/example\.com\/ 가 없음/);
  refused({ items: [E(1)], research: [WEB] }, /#1 이 번호의 조사 줄에/);
  const korean = { items: [E(1, { url: 'https://ko.wikisource.org/wiki/%EB%B2%95#1조' })], research: [{ items: [1], opened: ['https://ko.wikisource.org/wiki/법'], result: '읽음' }] };
  passes(korean);
});

test('E 후보였던 항목은 조사 줄이 있어야 P 나 I 로 내려감', () => {
  refused(draft(E(1), P(2, { was: 'E' })), /#2 E 후보인데 조사 줄이 없음/);
  const law = I(2, { text: '연차 일수 = 근로기준법의 연차 규칙이 정하는 값을 따름', basis: '본문 확인 못 함. https://example.com/law 에서 확인' });
  refused(draft(E(1), law), /#2 E 후보인데 조사 줄이 없음/);
  const d = draft(E(1), law);
  d.research.push({ items: [2], opened: ['https://example.com/law'], result: '200 이나 조문 없음' });
  assert.match(passes(d), /\| 2 \| 연차 일수 = [^|]* \| I \| 본문 확인 못 함/);
});

test('읽지 못한 법에 값을 적거나, 법을 따른다면서 확인 못 했다고 적지 않으면 막음', () => {
  const row = { items: [2], opened: ['https://example.com/law'], result: '조문 없음' };
  const d = (i) => { const v = draft(E(1), i); v.research.push(row); return v; };
  refused(d(I(2, { text: '연차 = 15일', basis: '본문 확인 못 함' })), /#2 본문을 확인하지 못한 법이면/);
  refused(d(I(2, { text: '연차 = 근로기준법이 정하는 값을 따름', basis: 'README.md' })), /#2 법이 정하는 값을 따른다는 줄은/);
});

test('번호가 겹치거나 번호가 아니면 막음', () => {
  refused(draft(E(1), I(2), P(2)), /번호가 겹침: #2/);
  refused(draft(E(1), P('3b')), /n 은 1 이상의 정수/);
});

test('잘못은 한 번에 모두 냄', () => {
  const r = ask(draft(E(1, { url: '' }), I(2, { text: '직원 80명, 법인 1곳' }), P(3, { text: '기록을 얼마나 보관하는가?' })));
  assert.match(r.out, /^고칠 것 3건/);
});

test('모르는 칸, 조사 줄의 잘못을 막음', () => {
  refused(draft(E(1), P(2, { answer: '예' })), /#2 모르는 칸 answer/);
  const d = (research) => ({ items: [E(1), P(2)], research: [{ items: [1], opened: 'https://example.com/a', result: '읽음' }, research] });
  refused(d({ items: [9], opened: 'README.md', result: '읽음' }), /항목에 없는 번호 9/);
  refused(d({ items: [2], opened: 'README.md' }), /result\(결과\)가 비어/);
  refused(d({ items: [2], opened: 'https://a.example, https://b.example', result: '읽음' }), /주소마다 한 칸/);
  refused(d({ items: [2], result: '읽음' }), /opened\(연 주소나 파일\)가 비어/);
});

// ---------- 조사를 못 한 실행 ----------

test('웹을 열지 않은 초안은 까닭이 있어야 지나가고, 그 줄이 조사 자리에 들어감', () => {
  const d = (noWeb) => ({ items: [I(1), P(2, { was: 'E' })], research: [{ items: [1], opened: 'README.md', result: '읽음' }], noWeb });
  refused(d(undefined), /연 웹 주소가 하나도 없음/);
  refused(d('웹 조사 불가: 검색 도구가 없음'), /오류가 아님/);
  refused(d('인터넷이 안 됨'), /가운데 하나여야 함/);
  assert.match(passes(d('웹 조사 불가: curl: (6) Could not resolve host')), /^## 조사 \(질문을 내기 전에 연 것\)\n\n웹 조사 불가: curl: \(6\)[^\n]*\n\n\| 항목 \|/);
  passes(d('웹 도구가 꺼짐'));
  passes(d('조사 안 함(`--no-research`)'), '--no-research');
  passes({ items: [P(1)], noWeb: '조사 안 함(`--no-research`)' }, '--no-research');
});

// ---------- 분모와 마지막 글 ----------

function asked(...items) {
  const file = draftFile(draft(...items)), r = run('ask', file);
  assert.equal(r.code, 0, r.out + r.err);
  return file;
}
const finish = (file, items, more, ...args) => { save(file, Object.assign(draft(...items), more)); return run('final', file, ...args); };
const DONE = { decided: '사유는 선택 입력', how: '추천' }, STATS_ASK = { text: '첫 판에 통계를 넣는가?' };

test('처음에 센 번호가 사라지면 막고, 범위 밖이라고 적으면 삭제로 셈', () => {
  const file = asked(E(1), P(2), P(3, STATS_ASK));
  const gone = finish(file, [E(1), P(2, DONE)]);
  assert.equal(gone.code, 1);
  assert.match(gone.out, /사용자에게 보낸 #3 이\(가\) 사라짐/);
  const said = finish(file, [E(1), P(2, DONE), P(3, { ...STATS_ASK, removed: '통계는 다음 판' }), P(4, { ...DONE, how: '사용자 답변' })]);
  assert.equal(said.code, 0, said.out);
  assert.match(said.out, /^- 전체 항목: 3 \(처음 3, 루프 중 추가 1: #4, 삭제 1: #3 "첫 판에 통계를 넣는가\?" 범위 밖\(통계는 다음 판\)\)$/m);
});

test('질문을 다시 보내도 처음 번호는 그대로이고, 늘어난 번호가 글에 나옴', () => {
  const file = asked(E(1), P(2));
  save(file, draft(E(1), P(2, DONE), P(3, STATS_ASK)));
  const again = run('ask', file);
  assert.match(again.out, /\n## 정한 것\n\n\| # \| 물음 \| 정한 내용 \| 정한 방법 \|\n[^]*\| 2 \| 사유 입력이 필수인가\? \| 사유는 선택 입력 \| 추천 \|[^]*\n## 가정 \(/);
  assert.match(again.out, /^\*\*모호도 1\/3 = 33\.3%\*\*[^\n]*\n\n항목 3개 \(처음 2, 루프 중 추가 1: #3, 삭제 0\)$/m);
  assert.match(finish(file, [E(1), P(2, DONE), P(3, { ...STATS_ASK, decided: '넣지 않음', how: '추천' })]).out, /^- 전체 항목: 3 \(처음 2, 루프 중 추가 1: #3, 삭제 0\)$/m);
});

test('가정이 정한 것으로 옮겨가도 내역의 합이 전체와 같음', () => {
  const file = asked(E(1), I(2), I(3), P(4));
  const r = finish(file, [E(1), I(2), P(3, { decided: '로그인은 사내 계정', how: '사용자 답변', said: '로그인은 사내 계정으로 해' }), P(4, DONE)]);
  assert.match(r.out, /^- 내역: E 1 \(URL 첨부\) \/ I 1 \(추론 표시\) \/ P 2 \(사용자 답변 1: #3, 추천 1: #4\)$/m);
  assert.match(r.out, /^- 모호도: 0\/4 = 0\.0%/m);
  assert.match(r.out, /^- 판정: 통과$/m);
});

test('답과 추천이 섞인 방법, 짝이 없는 칸, 가정에 적은 방법을 막음', () => {
  const file = asked(E(1), P(2));
  assert.match(finish(file, [E(1), P(2, { decided: '반차만', how: '사용자 답변(경조사는 추천)' })]).out, /섞였으면 새 번호로 나눔/);
  assert.match(finish(file, [E(1), P(2, { how: '추천' })]).out, /함께 적음/);
  assert.match(finish(file, [E(1, DONE), P(2, DONE)]).out, /#1 가정\(E, I\)에는 decided 와 how 를 적지 않음/);
});

test('ask 를 거치지 않은 final 은 질문 턴의 글로 내고, 열린 질문과 빠진 전문가 절을 막음', () => {
  const file = draftFile({}), early = finish(file, [E(1), P(2, DONE)]);
  assert.match(early.out, /^\[보낼 글\][^]*\n## 가정 \(틀린 것만 짚어주세요\)[^]*\[다음 차례\] ask 로 낸 글이 없어 마지막 글 대신 질문 턴의 글을 냈음/);
  assert.doesNotMatch(early.out, /판정|\[이어 갈 일\]/);
  assert.ok(fs.existsSync(file.replace(/\.json$/, '.ask.md')) && !fs.existsSync(file.replace(/\.json$/, '.final.md')));
  assert.match(finish(file, [E(1), P(2, DONE)]).out, /\n- 판정: 통과\n/, '한 번 훑은 뒤에는 마지막 글');
  assert.match(finish(draftFile({}), [E(1), P(2, DONE)], {}, '--nested').out, /^\[보낼 글\][^]*지금 답으로 보냄/);
  const open = finish(asked(E(1), P(2)), [E(1), P(2)]);
  assert.match(open.out, /#2 아직 열린 질문임/);
  assert.match(finish(asked(E(1), P(2)), [E(1), P(2, DONE)], { masters: undefined }).out, /^\[보낼 글\][^]*전문가 작업 방식은 조사를 마치지 못함/);
  assert.match(finish(asked(E(1), P(2)), [E(1), P(2, DONE)], { masters: [{ m: 'M-1', verdict: '적용' }] }).out, /masters 의 M-1: items\(반영한 번호\)와 note\(까닭\)가 모두 비어 있음\./);
});

test('진전 없이 멈춘 항목은 미달로 냄', () => {
  const r = finish(asked(E(1), P(2)), [E(1), P(2, { stuck: '결정할 사람이 없음' })]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^- 미해결: 1\n {2}- #2 사유 입력이 필수인가\? \(닫히지 않은 까닭: 결정할 사람이 없음\)$/m);
  assert.match(r.out, /^- 모호도: 1\/2 = 50\.0%/m);
  assert.match(r.out, /^- 판정: 미달 \(남은 항목 #2\)$/m);
  assert.match(r.out, /미해결 1: #2\)$/m);
});

test('임계값: 34개면 미해결 1개까지 통과하고, 바꾼 값은 글에 남음', () => {
  const many = (n) => Array.from({ length: n - 1 }, (_, k) => I(k + 2));
  const stuck = P(1, { stuck: '아직 모름' });
  const with34 = finish(asked(P(1), ...many(34)), [stuck, ...many(34)]);
  assert.match(with34.out, /^- 판정: 통과$/m);
  assert.doesNotMatch(with34.out, /^- 주의/m);
  const with33 = finish(asked(P(1), ...many(33)), [stuck, ...many(33)]);
  assert.match(with33.out, /^- 주의: 항목 33개라[^\n]*\n- 판정: 미달/m);
  assert.match(passes(draft(E(1), P(2)), '--threshold', '50'), /임계값 50%, 기본 3% 에서 바꿈\. 미해결 1개까지 통과/);
});

test('--auto 는 보수적 가정을 받고, 통과가 아니라 사람 확인 없음으로 냄', () => {
  const items = [E(1), P(2, { decided: '사유는 필수', how: '보수적 가정' })];
  const file = draftFile({}), r = finish(file, items, {}, '--auto');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^- 판정: 사람 확인 없음/m);
  assert.match(r.out, /보수적 가정 1: #2\)$/m);
  assert.equal(finish(asked(E(1), P(2)), items).code, 1);
});

// ---------- 가정과 사용자가 정한 것 ----------

// 실제 세션: 가정에 decided 와 how 를 적자 "P 로 바꿈" 이라는 안내만 보고 네 줄을 모두 "사용자 답변" 으로 바꿨다
const moved = (more) => [E(1), P(2, { text: '로그인 = 구글 계정', decided: '로그인은 구글 계정', how: '사용자 답변', ...more }), P(3, DONE)];

test('가정에 적은 decided 와 how 는 지우라는 안내가 먼저 나옴', () => {
  const r = finish(asked(E(1), I(2), P(3)), [E(1), I(2, { decided: '구글 계정', how: '사용자 답변' }), P(3, DONE)]);
  assert.equal(r.code, 1);
  assert.match(r.out, /#2 가정\(E, I\)에는 decided 와 how 를 적지 않음\. 두 칸을 지움\.[^\n]*그대로 마지막 글에 실림\.[^\n]*이 줄에 답하거나 고친 때만 kind 를 P 로/);
});

test('가정이던 줄을 사용자 답변이나 추천으로 바꾸려면 사용자의 말이 있어야 함', () => {
  const file = asked(E(1), I(2), P(3));
  for (const more of [{}, { how: '추천' }, { said: '가정도 다 읽어 봤어. 틀린 것 없으니 마무리해 줘' }, { said: '정정 없음' }]) {
    const r = finish(file, moved(more));
    assert.equal(r.code, 1, JSON.stringify(more));
    assert.match(r.out, /#2 ask 때 가정이던 줄임\.[^\n]*kind 를 E 나 I 로 되돌리고/);
  }
  const r = finish(file, moved({ said: '로그인은 지금 쓰는 구글 계정이야' }));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^\| 2 \| 로그인 = 구글 계정 \| 로그인은 구글 계정 \| 사용자 답변\("로그인은 지금 쓰는 구글 계정이야"\) \|$/m);
  assert.match(r.out, /P 2 \(사용자 답변 1: #2, 추천 1: #3\)$/m);
});

// 2026-12-28 Rocky 8 세션(170r2): 답한 말을 heard 에 이어 두었는데 가정으로 되돌리라고 하자, 마지막 글에서 "사내" 가 빠지고 가정으로 셈
test('가정이던 줄에 답한 말을 heard 에 이었으면 said 가 없어도 그 답이 마지막 글에 남음', () => {
  const file = asked(E(1), I(2), P(3)), answer = '로그인은 지금 쓰는 사내 구글 계정이야';
  const end = (said) => finish(file, moved({ decided: '지금 쓰는 사내 구글 계정으로 로그인' }), { replies: [said + '. 나머지는 추천대로 해'], heard: [{ said, items: [2] }, { said: '나머지는 추천대로 해', note: '맡김' }] });
  const r = end(answer);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^\| 2 \| 로그인 = 구글 계정 \| 지금 쓰는 사내 구글 계정으로 로그인 \| 사용자 답변/m);
  for (const said of ['가정도 다 읽어 봤어. 틀린 것 없어', '로그인은 네가 알아서 정해 줘', '정한 대로 해 줘']) {
    const back = end(said);
    assert.equal(back.code, 1, said);
    assert.match(back.out, /#2 ask 때 가정이던 줄임\.[^\n]*말이 있으면 kind 를 P 로 둔 채 그 문장을 said 에 그대로 적음\. 그런 말이 없을 때만 kind 를 E 나 I 로 되돌리고/);
  }
});

test('둘째 ask 에서 처음 나온 가정도 기억함', () => {
  const file = asked(E(1), P(3));
  save(file, draft(E(1), I(2), P(3)));
  assert.equal(run('ask', file).code, 0);
  assert.match(finish(file, moved()).out, /#2 ask 때 가정이던 줄임/);
});

test('마지막 글의 가정은 확인받았는지를 머리에 적음', () => {
  const file = asked(E(1), P(2)), items = [E(1), P(2, DONE)];
  assert.match(finish(file, items).out, /^## 가정 \(사용자가 고치지 않음\. 확인했다는 말은 없음\)$/m);
  assert.match(finish(file, items, { confirmed: '다 읽어 봤어. 틀린 것 없어' }).out, /^## 가정 \(사용자가 확인함: "다 읽어 봤어\. 틀린 것 없어"\)$/m);
  assert.match(finish(file, items, {}, '--auto').out, /^## 가정 \(사람이 확인하지 않음\)$/m);
});

// ---------- 글을 낸 다음 ----------

const tailOf = (out) => /^\[(?:보낼|넘길) 글 끝\]\n([^]*)$/m.exec(out)[1];
const SEND = /\[지금 할 일\] 사용자는 이 출력을 보지 못함\. 두 표지 사이의 줄을 모두 그대로[^\n]*빼거나 바꾸거나 요약하는 줄이 없음\.[^\n]*items\.\w+\.md\n$/;

// 실제 세션(2026-12-28 Windows): 글 앞의 "그대로 보냄" 을 보고도 근거와 URL 열을 빼고 다시 썼다
test('할 일은 글 뒤에 나오고, 글 앞에는 표지만 있음', () => {
  const file = asked(E(1), P(2));
  for (const out of [run('ask', file).out, finish(file, [E(1), P(2, DONE)]).out]) {
    assert.match(out, /^\[보낼 글\]\n## /);
    assert.match(tailOf(out), SEND);
    assert.doesNotMatch(body(out), /\[(?!P\])[^\]\n]*\]/);
  }
});

test('final 은 확인이나 마무리 차례에 다시 실행하라고 보낼 글 밖에서 알림', () => {
  const file = asked(E(1), P(2)), r = finish(file, [E(1), P(2, DONE)]);
  assert.match(tailOf(r.out), /^\[다음 차례\] [^\n]*마무리하라고 하면[^\n]*confirmed[^\n]*final[^\n]*다시 실행[^\n]*\n\[지금 할 일\] /);
  assert.ok(tailOf(r.out).includes(file));
});

test('다른 스킬이 부른 final 은 보내지 말고 같은 턴에서 이어 가라고 함', () => {
  const file = asked(E(1), P(2)), items = [E(1), P(2, DONE)];
  for (const flags of [['--nested'], ['--auto', '--nested']]) {
    const r = finish(file, items, {}, ...flags);
    assert.equal(r.code, 0, r.out);
    assert.match(tailOf(r.out), /^\[이어 갈 일\] 이 글을 답으로 보내고 턴을 끝내지 않음\.[^\n]*items\.final\.md[^\n]*같은 턴에서[^\n]*다음 단계[^\n]*\n$/);
    assert.doesNotMatch(r.out, /\[보낼 글\]|\[다음 차례\]|\[지금 할 일\]/);
    assert.equal(body(r.out), fs.readFileSync(file.replace(/\.json$/, '.final.md'), 'utf8'));
  }
  assert.match(tailOf(finish(file, items, {}, '--auto').out), /^\[이어 갈 일\] 다른 스킬이 불렀으면 이 글을 답으로 보내고 턴을 끝내지 않음\.[^\n]*\n\[지금 할 일\] /);
  const more = run('ask', file, '--nested');
  assert.match(more.out, /^\[보낼 글\]\n[^]*\n\[다음 차례\] [^\n]* final "[^"\n]*items\.json" --nested\n\[지금 할 일\] [^\n]*지금 답으로 보냄/, '질문은 부른 스킬이 있어도 사용자에게 보냄');
});

// 실제 세션(2026-12-28): final 을 다시 돌려 받은 글 대신 요약을 새로 써, 셈과 추천 표시가 사라졌다
test('확인을 적은 뒤의 final 은 머리와 끝 물음까지 채운 글을 마지막 답으로 냄', () => {
  const who = { text: '승인자는 누구인가?' }, file = asked(E(1), P(2), P(3, who)), items = [E(1), P(2, DONE), P(3, { ...who, decided: '팀장', how: '사용자 답변' })];
  const before = finish(file, items), after = finish(file, items, { confirmed: '틀린 것 없어. 마무리해 줘' });
  assert.match(tailOf(after.out), /^\[지금 할 일\] [^\n]*지금 마지막 답으로 보내고 턴을 끝냄\./);
  assert.match(body(after.out), /^요구사항 확정: 전체 3개 \(사용자 답변 1, 추천 1, 확인받은 가정 1, 미해결 0\)\n\n## 정한 것\n[^]*\n- 내역: [^\n]*\n\n이 요구사항으로 구현할까요\?\n$/);
  assert.doesNotMatch(before.out, /마지막 답으로|요구사항 확정|구현할까요/);
  for (const flag of ['--nested', '--auto']) assert.doesNotMatch(finish(file, items, { confirmed: '틀린 것 없어' }, flag).out, /마지막 답으로|요구사항 확정|구현할까요/, flag);
  const open = finish(asked(E(1), P(2)), [E(1), P(2, { stuck: '정할 사람이 없음' })], { confirmed: '틀린 것 없어' });
  assert.match(body(open.out), /^요구사항 미확정: 전체 2개 [^\n]*미해결 1\)\n/);
  assert.doesNotMatch(open.out, /구현할까요/);
});

test('전문가 작업 방식의 반영 번호 옆에 그 항목의 글을 내고, 없는 번호는 막음', () => {
  const file = asked(E(1), P(2)), items = [E(1), P(2, DONE)];
  const r = finish(file, items, { masters: [{ m: 'M-1', practice: '오류 요약을 위에 둠', verdict: '적용', items: [1, 2] }] });
  assert.match(r.out, /^- M-1 적용: 오류 요약을 위에 둠 \(반영 #1 "로그인 = OAuth 2\.0", #2 "사유 입력이 필수인가\?"\)$/m);
  assert.match(finish(file, items, { masters: [{ m: 'M-1', verdict: '적용', items: [9] }] }).out, /masters 의 M-1: 항목에 없는 번호 9/);
});

// ---------- 저장소를 열지 않고 물음 ----------

test('지금 폴더에 README 나 설정 파일이 있으면 저장소 파일을 하나는 연 뒤에만 질문을 냄', () => {
  const repo = path.join(ROOT, 'repo 저장소');
  fs.mkdirSync(path.join(repo, '.omc'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'src'));
  fs.writeFileSync(path.join(repo, 'src', 'app.ts'), '');
  fs.writeFileSync(path.join(repo, '.omc', 'research.md'), '');
  const at = (opened, more) => {
    const d = Object.assign(draft(E(1), P(2)), more);
    if (opened) d.research.push({ items: [], opened, result: '읽음' });
    return runIn(repo, 'ask', draftFile(d));
  };
  assert.equal(at(null).code, 0, '파일이 없으면 그대로 진행');
  for (const name of ['README.md', 'package.json']) {
    fs.writeFileSync(path.join(repo, name), '로그인은 구글 계정');
    for (const opened of [null, ['.omc/research.md'], ['../1/items.json'], ['없는 파일.md'], ['https://example.com/README.md']]) {
      const r = at(opened);
      assert.equal(r.code, 1, String(opened));
      assert.match(r.out, new RegExp('지금 폴더에 [^\\n]*' + name.replace('.', '\\.') + '[^\\n]*연 저장소 파일이 없음\\.[^\\n]*묻지 않음'));
    }
    for (const opened of [[name], [path.join(repo, name)], ['src/app.ts'], [name + ' (로그인 줄)']]) assert.equal(at(opened).code, 0, String(opened));
  }
  assert.equal(runIn(repo, 'ask', draftFile({ items: [P(1)], noWeb: '조사 안 함(`--no-research`)' }), '--no-research').code, 0);
  const auto = draftFile(draft(E(1), P(2, { decided: '필수', how: '보수적 가정' })));
  assert.match(runIn(repo, 'final', auto, '--auto').out, /연 저장소 파일이 없음/, 'ask 를 거치지 않는 --auto 도 봄');
});

// ---------- 열지 않음과 열었으나 못 읽음 ----------

const LAW_ROW = (basis) => ({ n: 1, text: '연차 일수 = 근로기준법의 연차 규칙이 정하는 값을 따름', kind: 'I', was: 'E', basis });
const lawDraft = (basis, result, ...opened) => ({ items: [LAW_ROW(basis), P(2)], research: [{ items: [1], opened, result }] });

test('본문을 못 읽은 법은 연 곳과 열지 않은 곳을 가려 적음', () => {
  const wiki = 'https://ko.wikisource.org/wiki/근로기준법';
  assert.match(passes(lawDraft('본문 확인 못 함. 현행 판은 국가법령정보센터에서 확인', '사본은 옛 판', wiki)), /본문 확인 못 함\. 현행 판은 국가법령정보센터에서 확인\. 연 곳: ko\.wikisource\.org\. 열지 않은 곳: law\.go\.kr \|/);
  assert.match(passes(lawDraft('본문 확인 못 함. law.go.kr의 제60조 확인', '시행일만 나옴', 'https://www.law.go.kr/법령/근로기준법')), /제60조 확인\. 연 곳: law\.go\.kr \|/);
  assert.doesNotMatch(passes(lawDraft('본문 확인 못 함. README.md 에 적힌 자리에서 확인', '옛 판', wiki)), /열지 않은 곳/);
});

test('연 기록이 없는 곳을 열지 못했다고 적으면 막음', () => {
  const wiki = 'https://ko.wikisource.org/wiki/근로기준법', want = /law\.go\.kr 을\(를\) 열지 못했다고 적었으나 연 기록이 없음/;
  refused(lawDraft('본문 확인 못 함. law.go.kr 에서 확인', '사본은 옛 판. 국가법령정보센터는 열지 못함', wiki), want);
  refused(lawDraft('본문 확인 못 함. law.go.kr 은 접속 실패', '사본은 옛 판', wiki), want);
  passes(lawDraft('본문 확인 못 함. law.go.kr 에서 확인', '사본은 옛 판. law.go.kr 은 열지 않음', wiki));
  passes(lawDraft('본문 확인 못 함. law.go.kr 에서 확인', 'law.go.kr 은 열지 못함. 사본은 옛 판', wiki, 'https://www.law.go.kr/법령/근로기준법'));
});

// ---------- 근거, 이름만 본 파일, 관행의 반영 ----------

// 2026-12-28 두 세션에서 그대로 나간 칸
test('E 의 근거에 원문 구절이 없으면 막고, 구절을 옮기거나 종류를 바꾸면 지나감', () => {
  for (const basis of ['NNG 지침 원문', 'WAI-ARIA APG 원문', '본문에 문장 있음', '4.1절, 인증 요청', '지침 "원문"', '“12조 3항”']) {
    refused(draft(E(1, { basis }), P(2)), /#1 E 인데 basis 에 원문 구절이 없음\.[^\n]*“<본문의 문장 그대로>”[^\n]*지금 그 쪽을 다시 엶\.[^\n]*P 로[^\n]*I 로 바꾸고/);
  }
  for (const basis of ['"Sign in with OAuth 2.0."', '4.1절 “Sign in with OAuth 2.0.”', "'Sign in with OAuth 2.0.'", '60조 「15일의 유급휴가를 주어야 한다」(시행 2026-01-01)']) passes(draft(E(1, { basis }), P(2)));
  const down = draft(E(1), I(2, { was: 'E', basis: '요청 문장' }), P(3));
  down.research[0].items.push(2);
  passes(down);
});

test('같은 잘못은 번호를 묶어 한 줄로 냄', () => {
  const r = ask(draft(E(1, { basis: '원문' }), E(2, { basis: '원문' }), P(3)));
  assert.match(r.out, /^고칠 것 1건[^\n]*\n- #1, #2 E 인데 basis 에/);
});

test('사용자가 볼 수 없는 결과를 가리키거나, 원문을 옮겼다면서 I 로 적으면 막음', () => {
  refused(draft(E(1), I(2, { basis: 'GOV.UK 패턴 원문에서 옮김. 구절은 lfm 결과 참조' })), /#2 basis 가 사용자가 볼 수 없는 결과나 임시 파일을 가리킴/);
  refused(draft(E(1, { basis: '“Sign in with OAuth 2.0.” deep-research 의 결과 파일에 있음' })), /#1 basis 가 사용자가 볼 수 없는/);
  refused(draft(E(1), I(2, { basis: 'GOV.UK 패턴 원문에서 옮김' })), /#2 원문에서 옮겼다면 I 가 아님/);
  const d = draft(E(1), P(2));
  d.research[0].result = '/tmp/banker-lfm-a1B2c3/lfm.md 에 있음';
  refused(d, /research 의 1번째 줄: result 가 사용자가 볼 수 없는/);
  for (const basis of ['lfm M-2 조정. 까닭: 80명 규모', '요청 원문', '요청의 원문', '조사 결과 문서에 제한이 없어 추론함', '설정 파일 참고: package.json']) passes(draft(E(1), I(2, { basis })));
});

test('이름만 본 파일이 든 조사 줄은 막고, 읽은 것을 적으면 지나감', () => {
  const at = (opened, result) => { const d = draft(E(1), I(2)); d.research.push({ items: [2], opened, result }); return d; };
  for (const result of ['로그인은 구글. package.json 과 notice.tsx 목록 확인', '이름만 봄', '있는지 존재만 확인', 'app.ts 는 열지 않음']) {
    refused(at(['README.md', 'src/pages/notice.tsx'], result), /research 의 2번째 줄: 내용을 열지 않은 파일이 든 것으로 보임[^\n]*opened 에서 뺌\.[^\n]*모두 읽었으면 result 를/);
  }
  passes(at(['README.md', 'src/pages/notice.tsx'], '로그인은 구글. notice.tsx 는 함수 컴포넌트'));
  passes(at(['https://example.com/holidays'], '공휴일 목록 확인'));
});

test('서로 다른 관행이 같은 항목에 반영됐다고 하면 막고, 번호를 나누거나 note 를 적으면 지나감', () => {
  const m = (n, more) => ({ m: 'M-' + n, practice: '관행 ' + n, verdict: '적용', items: [1], ...more });
  const of = (...masters) => Object.assign(draft(E(1), I(2), P(3)), { masters });
  refused(of(m(1), m(5)), /masters 의 M-1, M-5 이\(가\) 모두 #1 에 반영됐다고 함\.[^\n]*새 번호로 더해[^\n]*note 에 까닭/);
  passes(of(m(1), m(5, { items: [2] })));
  passes(of(m(1), m(5, { items: undefined, note: '화면 문구는 나중에 정함' })));
  passes(of(m(1), m(5, { note: '뒤쪽 절이 이 관행을 말함' })));
});
// 2026-12-28 Rocky 8 세션(220r): 한 가정의 부분들을 관행 셋에 나눠 적은 note 로 지나가, 사실 여럿인 줄이 그대로 나감
test('관행 여럿이 한 가정의 부분을 나눠 가졌다고 적으면 그 줄을 나누게 하고, oneFact 나 사람이 정한 항목은 지나감', () => {
  const m = (n, more) => ({ m: 'M-' + n, practice: '관행 ' + n, verdict: '적용', items: [1], note: '1번의 ' + n + '째 부분', ...more });
  const of = (first, ...masters) => Object.assign(draft(first, I(2), P(3)), { masters });
  refused(of(E(1), m(1), m(2), m(3)), /- #1 한 줄에 서로 다른 관행 M-1, M-2, M-3 이\(가\) 반영됐다고 함\.[^\n]*사실마다 새 번호로 나누고[^\n]*oneFact/);
  refused(of(E(1), m(1, { note: '' }), m(2, { note: '' })), /모두 #1 에 반영됐다고 함[^\n]*oneFact 에 까닭/);
  passes(of(E(1, { oneFact: '두 관행이 같은 로그인 방식을 말함' }), m(1), m(2, { note: '' }), m(3, { note: '' })));
  passes(of(E(1), m(1), m(2, { items: [2] })));
  passes(of(P(1, { text: '로그인은?', decided: '구글 계정', how: '추천' }), m(1), m(2)));
});
test('마침표로 이은 두 문장은 앞 문장이 이름꼴로 끝나도 사실 둘로 봄', () => {
  for (const text of ['연차 사용 시기는 직원이 청구한 시기에 줌. 막대한 지장이 있을 때만 바꿀 수 있음', '연차 사용 시기 = 근로자가 청구한 시기. 막대한 지장이 있으면 바꿀 수 있음']) refused(draft(E(1), I(2, { text })), /사실이 여럿으로 보임\(문장 둘\)/);
  for (const text of ['스택 = React 19.3.1 과 Node 22', '접근성 = WCAG 2.2 AA 를 따름.']) passes(draft(E(1), I(2, { text })));
});

// ---------- 뜻을 한 번 견줌 ----------

test('처음 보는 짝은 글 하나에 한 번만 견주게 하고, 다음 글에서는 처음 보는 짝만 보임', () => {
  const file = draftFile(Object.assign(draft(E(1), P(2)), { masters: [{ m: 'M-1', practice: '계정 하나로 로그인', verdict: '적용', items: [1] }] }));
  const first = once(ROOT, 'ask', file);
  assert.equal(first.code, 1);
  assert.match(first.out, /^꼴은 모두 맞음[^\n]*한 번 견줌\. 틀렸다는 판정이 아님\n가정과 원문\.[^\n]*\n- #1 "로그인 = OAuth 2\.0" <- 4\.1절 “Sign in with OAuth 2\.0\.”\n관행과 반영한 항목\.[^\n]*\n- M-1 "계정 하나로 로그인" -> #1 "로그인 = OAuth 2\.0"\n\[다음 할 일\] [^\n]*모두 맞으면 고치지 않고\) 다시 실행함/);
  assert.equal(once(ROOT, 'ask', file).code, 0);
  assert.equal(once(ROOT, 'ask', file).code, 0);
  save(file, draft(E(1, { basis: '“Use the authorization code flow.”' }), P(2)));
  const changed = once(ROOT, 'ask', file);
  assert.equal(changed.code, 1);
  assert.match(changed.out, /<- “Use the authorization code flow\.”/);
  assert.doesNotMatch(changed.out, /관행과 반영한 항목/);
  assert.equal(once(ROOT, 'ask', file).code, 0);
});

// 2026-12-28 Rocky 8 세션: #19 의 글을 고칠 때마다 새 짝이 되어 네 번 막혔고, 첫 답부터 마지막 답까지 손으로 쓴 글이 나갔다
test('짝을 고친 다음 실행은 글을 냄. 고칠 때마다 새 짝이라며 돌려보내지 않음', () => {
  const quote = '"so that system operators can disable or degrade that feature quickly in production if needed."';
  const at = (text) => draft(E(1, { text, basis: quote }), P(2));
  const file = draftFile(at('기능 플래그로 문제 시 즉시 끌 수 있음'));
  assert.equal(once(ROOT, 'ask', file).code, 1);
  save(file, at('문제 시 운영 중 기능을 빠르게 끌 수 있음'));
  const r = once(ROOT, 'ask', file);
  assert.equal(r.code, 0, r.out);
  assert.match(body(r.out), /^\| 1 \| 문제 시 운영 중 기능을 빠르게 끌 수 있음 \| E \| https:[^\n]* "so that system operators [^\n]*" \|$/m, '견주지 않은 짝도 원문이 가정 옆에 보임');
});

test('견준 뒤에 고친 사용자의 말은 옮긴 항목 옆에 그대로 보임', () => {
  const file = asked(E(1), P(2)), to = (decided) => Object.assign(draft(E(1), P(2, { decided, how: '사용자 답변' })), { replies: ['사유는 꼭 받아'], heard: [{ said: '사유는 꼭 받아', items: [2] }] });
  save(file, to('선택'));
  assert.match(once(ROOT, 'final', file).out, /"사유는 꼭 받아" -> #2 "선택"/);
  save(file, to('필수'));
  assert.match(body(once(ROOT, 'final', file).out), /^\| 2 \| 사유 입력이 필수인가\? \| 필수 \| 사용자 답변\("사유는 꼭 받아"\) \|$/m);
});

// ---------- 돌려보내는 횟수의 끝 ----------

// 파일은 바꾸었으나 고칠 것은 남아 있음. 바뀐 것 없이 다시 부르면 고칠 것을 더 묻지 않음
const tried = (file) => fs.appendFileSync(file, '\n');
// 고쳐지지 않는 초안을 글이 나올 때까지 다시 실행함
function until(name, file, change = () => tried(file)) {
  for (let back = 0; back < 20; back++) {
    change(back);
    const r = once(ROOT, name, file);
    if (r.code !== 1) return Object.assign(r, { back });
  }
  return assert.fail('스무 번을 돌려보내도 글이 나오지 않음');
}
const BAD = [E(1, { url: '' }), I(2, { text: '직원 80명, 법인 1곳' }), P(3)];

test('잘못이 고쳐지지 않아도 다섯 번 뒤에는 글이 나오고, 남은 잘못과 그 번호가 드러남', () => {
  const file = draftFile(draft(...BAD)), r = until('ask', file);
  assert.deepEqual([r.code, r.back], [0, 5], r.out + r.err);
  assert.match(body(r.out), /^\| 1 \| [^\n]* \| E \(확인 못 함\) \| 4\.1절/m);
  assert.match(body(r.out), /^\| 2 \| [^\n]* \| I \(확인 못 함\) \|/m);
  assert.match(body(r.out), /\n## 확인하지 못한 것\n\n[^\n]*확정이 아님\n\n- #1 E 인데 url 이[^\n]*\n- #2 한 줄에 사실이 여럿[^\n]*\n$/);
  assert.equal(until('ask', file).back, 5, '글을 낸 뒤에는 처음부터 다시 셈');
});

test('돌려보내기를 다 쓴 마지막 글은 통과로 내지 않고 구현을 묻지 않음', () => {
  const file = asked(E(1), I(2), P(3));
  save(file, { ...draft(BAD[0], BAD[1], P(3)), replies: ['틀린 것 없어'], confirmed: '틀린 것 없어', heard: [{ said: '하지 않은 말', items: [77] }] });
  const r = until('final', file);
  assert.deepEqual([r.code, r.back], [0, 5], r.out + r.err);
  assert.match(body(r.out), /^요구사항 미확정: [^]*\n {2}- #3 [^\n]*닫히지 않은 까닭: 적지 않음\)[^]*\n- 판정: 미달 \(남은 항목 #3, 확인하지 못한 것 \d+건\)\n/);
  assert.match(body(r.out), /\n- 답을 문장마다 옮긴 칸 의 "하지 않은 말"/);
  assert.doesNotMatch(r.out, /구현할까요|undefined|NaN/);
  const none = draftFile(draft(E(1, { url: '' }), P(2, { decided: '필수', how: '보수적 가정' })));
  for (let i = 0; i < 5; i++) { tried(none); assert.equal(once(ROOT, 'final', none, '--auto').code, 1); }
  assert.match(once(ROOT, 'final', none, '--auto').out, /\n- 판정: 미달 \(확인하지 못한 것 1건\)\n/);
});

test('꼴, 짝, lfm 이 번갈아 걸려도 모두 합쳐 다섯 번을 넘지 않음', () => {
  const file = draftFile(withMasters(undefined));
  const r = until('ask', file, (n) => save(file, withMasters(n % 2 ? { failed: '까닭 ' + n } : undefined, { items: [E(1, { text: '로그인 = 방식 ' + n, url: n < 2 ? '' : 'https://example.com/a' }), P(2)] })));
  assert.deepEqual([r.code, r.back <= 5], [0, true], r.out + r.err);
});

test('꼴이 크게 틀린 초안도 글을 내다 죽지 않음', () => {
  for (const more of [
    { items: [{ n: 1 }, { n: 1, kind: 'X', text: '' }, { kind: 'P', how: 3 }] }, { items: [E(1, { removed: '범위 밖' })] },
    { masters: [null, '글', { m: 3 }] }, { masters: { failed: 3, opened: [null, 'a', {}] } }, { heard: [{}, '말', { said: 3, items: ['a'] }], replies: ['말. 다른 말'] },
    { research: [{ items: [9], opened: [3] }, {}], noWeb: '모름' },
  ]) {
    for (const [name, ...flags] of [['ask'], ['final', '--auto']]) {
      const file = draftFile(Object.assign(draft(E(1), P(2)), more));
      let r;
      for (let i = 0; i < 6; i++) { tried(file); r = once(ROOT, name, file, ...flags); }
      assert.equal(r.code, 0, name + JSON.stringify(more) + r.out + r.err);
      assert.doesNotMatch(r.out, /undefined|NaN|\[object/, JSON.stringify(more));
    }
  }
});

// ---------- 사용자의 말 ----------

// 2026-12-28 두 세션의 둘째 말. Windows 세션은 통계 문장을 항목에도 답에도 남기지 않았다
const REPLY = '답할게. 신청은 직원 누구나 하고 승인은 팀장 한 명만 해. 첫 판에 통계는 필요 없어. 여기에 없는 것은 네가 추천하는 대로 정하고 정한 것을 알려 줘';
const ANSWER = (n, text, decided) => P(n, { text, decided, how: '사용자 답변' });
const heard = (...rows) => rows.map(([said, to]) => (Array.isArray(to) ? { said, items: to } : { said, note: to }));
const TALK = [['답할게', '인사'], ['신청은 직원 누구나 하고', [4]], ['승인은 팀장 한 명만 해', [2]], ['여기에 없는 것은 네가 추천하는 대로 정하고 정한 것을 알려 줘', '맡김']];
const CLOSED = [E(1), ANSWER(2, '승인은 누가 하는가?', '팀장'), P(3, DONE), ANSWER(4, '누가 신청하는가?', '직원 누구나')];

test('사용자의 말에서 빠진 문장을 알리고, 번호를 달면 마지막 글에 남음', () => {
  const file = asked(E(1), P(2, { text: CLOSED[1].text }), P(3));
  const without = finish(file, CLOSED, { replies: [REPLY], heard: heard(...TALK) });
  assert.equal(without.code, 1);
  assert.match(without.out, /heard 에 없는 문장 1개: "첫 판에 통계는 필요 없어\."\.[^\n]*새 번호의 항목\(kind P, how "사용자 답변"\)/);
  const items = CLOSED.concat(ANSWER(5, '첫 판에 통계를 넣는가?', '넣지 않음'));
  const r = finish(file, items, { replies: [REPLY], heard: heard(...TALK, ['첫 판에 통계는 필요 없어', [5]]) });
  assert.equal(r.code, 0, r.out);
  assert.match(body(r.out), /^\| 5 \| 첫 판에 통계를 넣는가\? \| 넣지 않음 \| 사용자 답변 \|$/m);
  assert.doesNotMatch(body(r.out), /항목으로 옮기지 않은 말|답할게/);
  const noted = finish(asked(...CLOSED.map((i) => ({ ...i, decided: undefined, how: undefined }))), CLOSED, { replies: [REPLY], heard: heard(...TALK, ['첫 판에 통계는 필요 없어', '다음 판에서 다시 정함']) });
  assert.match(body(noted.out), /\n## 항목으로 옮기지 않은 말\n\n- "첫 판에 통계는 필요 없어": 다음 판에서 다시 정함\n/);
});

test('답을 받은 뒤에는 replies 가 있어야 하고, 묻지 않는 실행과 첫 질문은 요구하지 않음', () => {
  const file = asked(E(1), P(2)), items = [E(1), P(2, DONE)], none = { replies: undefined };
  const r = finish(file, items, none);
  assert.equal(r.code, 1);
  assert.match(r.out, /replies 가 비어 있음\. 사용자가 답으로 보낸 글 전체를 줄이지 않고 그대로/);
  assert.equal(run('ask', file).code, 1, 'ask 도 같음');
  assert.equal(finish(file, items, none, '--auto').code, 0);
  const sure = asked(E(1), I(2));
  assert.match(finish(sure, [E(1), I(2)]).out, /replies 가 비어 있음/, '가정만 있어도 사용자의 답을 받은 뒤에 마침');
  assert.equal(finish(sure, [E(1), I(2)], { confirmed: '틀린 것 없어' }).code, 0);
});

test('heard 의 틀린 줄과, 말한 적 없는 "사용자 답변" 을 막음', () => {
  const file = asked(E(1), P(2, { text: CLOSED[1].text }), P(3)), at = (rows, items = CLOSED) => finish(file, items, { replies: ['승인은 팀장이 해. 신청은 누구나 해'], heard: heard(...rows) }).out;
  const good = [['승인은 팀장이 해', [2]], ['신청은 누구나 해', [4]]];
  assert.match(at(good), /^\[보낼 글\]/);
  assert.match(at(good.concat([['메일로 알려 줘', [3]]])), /"메일로 알려 줘": replies 에 없는 말임/);
  assert.match(at([good[0], ['신청은 누구나 해', [9]]]), /항목에 없는 번호 9/);
  assert.match(at([good[0], ['신청은 누구나 해', []]]), /items\(대응하는 번호\)도 note 도 없음/);
  assert.match(at([good[0], ['신청은 누구나 해', [3, 4]]]), /#3 의 how 가 "추천" 임/);
  assert.match(at([good[0], ['신청은 누구나 해', '인사']]), /#4 의 how 가 "사용자 답변" 인데 그렇게 답한 문장이 heard 에 없음/);
});

test('짧은 답도 빠뜨리지 않고, 번호 매긴 답과 확인하는 말에 섞인 새 말도 봄', () => {
  const file = asked(E(1), P(2)), items = [E(1), ANSWER(2, '사유가 필수인가?', '필수')];
  assert.match(finish(file, items, { replies: ['2. 예'], heard: [] }).out, /heard 에 없는 문장 1개: "예"/);
  assert.equal(finish(file, items, { replies: ['2. 예'], heard: heard(['예', [2]]) }).code, 0);
  const talk = { replies: ['2. 예'], heard: heard(['예', [2]]) };
  assert.equal(finish(file, items, { ...talk, confirmed: '가정도 다 읽어 봤어. 틀린 것 없으니 이대로 정리해서 마무리해 줘' }).code, 0);
  assert.match(finish(file, items, { ...talk, confirmed: '틀린 것 없어. 통계는 빼 줘' }).out, /heard 에 없는 문장 1개: "통계는 빼 줘"/);
});

// ---------- 파일과 인자 ----------

test('표의 칸에 든 | 와 줄바꿈이 표를 깨지 않음', () => {
  assert.match(passes(draft(E(1), I(2, { text: '값 = a|b', basis: '첫 줄\n둘째 줄' }))), /^\| 2 \| 값 = a\\\|b \| I \| 첫 줄 둘째 줄 \|$/m);
});

// ---------- 조사가 모자랄 때: 멈추지 않고 이어 감 ----------

test('new 는 표준 출력에 경로만 내고, 조사가 모자라도 멈추지 않는 순서를 표준 오류로 알림', () => {
  const r = run('new');
  assert.equal(r.code, 0);
  assert.match(r.out, /^[^\n]*items\.json\n$/);
  fs.rmSync(path.dirname(r.out.trim()), { recursive: true, force: true });
  assert.match(r.err, /멈추거나 더 조사할지 사용자에게 묻지 않음/);
  assert.match(r.err, /지금 폴더의 README 와 설정 파일을 먼저 엶\.[^\n]*묻지 않음/);
  assert.match(r.err, /\n1\. [^\n]*README[^]*\n2\. lfm 을 부름[^\n]*한꺼번에 부르지 않고[^]*\n3\. 항목의 1차 출처를 엶\. deep-research 는 lfm 을 끝낸 뒤에만[^\n]*웹 도구가 없으면 node "[^"\n]+" fetch "[^"\n]*items\.json" "<주소>"[^\n]*두 곳 더[^\n]*법이 정하면 I[^\n]*아니면 P\n4\. [^\n]*ask/);
  assert.match(r.err, /\n3\. [^\n]*한국 법이면 fetch 로 조문이 오는 주소를 먼저 받음: "https:\/\/www\.law\.go\.kr\/LSW\/lsLinkProc\.do\?lsNm=<법령 이름>&joNo=[^"\n]*&mode=10"[^\n]*004300[^\n]*"\[시행"[^\n]*두 곳 더/);
  // 셸의 큰따옴표 안에 그대로 들어가야 하므로 안쪽은 작은따옴표
  const next = /--no-questions --next "([^"\n]*)"\. 이 이름으로/.exec(r.err)[1];
  assert.ok(next.startsWith('ultra-interview 로 돌아가 M-n 이나 failed 를 masters 에 적고') && next.endsWith("interview.mjs' ask '" + r.out.trim() + "'"), next);
  assert.match(r.err, /Skill\("banker:lfm"\)[^\n]*\$banker-lfm[^\n]*\n[^\n]*턴을 끝내지 않음[^\n]*\n[^\n]*\{"failed": "<까닭>", "opened": /);
});

test('글을 내지 않을 때는 할 일 하나와 다시 실행할 명령만 알림', () => {
  for (const r of [ask({ items: [E(1)], research: [] }, '--threshold', '5'), finish(asked(E(1), P(2)), [E(1), P(2)])]) {
    assert.equal(r.code, 1);
    assert.deepEqual(r.out.match(/^\[[^\]]+\]/gm), ['[다음 할 일]']);
    assert.match(r.out, /\n\[다음 할 일\] [^\n]*손으로 쓰지 않음: node "[^"\n]*interview\.mjs" (?:ask|final) "[^"\n]*items\.json"(?: --threshold 5)?\n$/);
  }
});

test('법 본문을 못 읽고 lfm 도 못 마친 조사로 질문을 보냄. 못 한 까닭이 글에 나옴', () => {
  const why = { failed: '그룹 6곳이 모두 403', opened: ['a', 'b', 'c'].map((s) => ({ url: `https://${s}.example/how`, result: '403' })) };
  const law = { n: 1, text: '연차 일수 = 근로기준법의 연차 규칙이 정하는 값을 따름', kind: 'I', was: 'E', basis: '본문 확인 못 함. https://law.example/act 에서 시행 중인 조항을 확인' };
  const text = passes({ items: [law, P(2)], research: [{ items: [1], opened: ['https://law.example/act', 'https://copy.example/act'], result: '조문 없음. 사본은 옛 판' }], masters: why });
  assert.match(text, /^## 조사 [^]*\n\n## 전문가 작업 방식\n\n- 전문가 작업 방식 조사 못 함: 그룹 6곳이 모두 403\n- 연 곳 3곳: https:\/\/a\.example\/how 403, [^\n]*c\.example\/how 403\n\n## 가정 [^]*## 질문 [^]*#2/);
  assert.doesNotMatch(passes(Object.assign(draft(E(1), P(2)), { masters: [{ m: 'M-1', verdict: '적용', items: [1] }] })), /전문가 작업 방식/);
});

// ---------- lfm 을 부르지 않고 "조사 못 함" 으로 지나가지 못함 ----------

const LAWS = { items: [1], opened: ['https://law.example/act', 'https://copy.example/act'], result: '읽음' };
const lfmAt = (...urls) => urls.map((url) => ({ url, result: '404' }));
const THREE = lfmAt('https://a.example/x', 'https://b.example/x', 'https://b.example/y');
const withMasters = (masters, more) => Object.assign(draft(E(1), P(2)), { masters }, more);

test('웹이 되면 lfm 을 부르지 않은 masters 를 ask 가 돌려보내고, 묻지 않는 final 도 한 번 돌려보냄', () => {
  const steps = /\n\[다음 할 일\] lfm 을 부름[^]*Skill\("banker:lfm"\)[^]*\$banker:lfm[^]*lfm[\\/]SKILL\.md[^]*턴을 끝내지 않음[^]*\{"failed": [^]*실제로 연 주소만[^]*그 사실을 적은 글이 나옴\. 사용자에게 묻거나 턴을 끝내지 않음\.[^\n]*손으로 쓰지 않음: node /;
  for (const masters of [undefined, '', [], '전문가 작업 방식 조사 못 함: 이번 턴에서 lfm 을 부르지 않음', '전문가 작업 방식 조사 못 함: 그룹 6곳이 모두 403']) {
    refused(withMasters(masters), steps);
    const auto = run('final', draftFile(withMasters(masters, { items: [E(1), I(2)] })), '--auto');
    assert.equal(auto.code, 1, String(masters));
    assert.match(auto.out, steps);
  }
});

test('못 마친 lfm 은 연 주소 셋과 저마다의 결과가 있어야 지나감', () => {
  passes(withMasters({ failed: '세 곳 모두 404', opened: THREE }));
  const end = finish(asked(E(1), P(2)), [E(1), P(2, DONE)], { masters: { failed: '세 곳 모두 404', opened: THREE } });
  assert.match(end.out, /\n## 전문가 작업 방식\n\n- 전문가 작업 방식 조사 못 함: 세 곳 모두 404\n- 연 곳 3곳\(서로 다른 사이트 2곳\): https:\/\/a\.example\/x 404, /);
  for (const why of ['lfm 을 부르지 않음', '시간이 부족함', '조사를 생략함', '이번에는 lfm 을 실행하지 않음', '건너뜀']) refused(withMasters({ failed: why, opened: THREE }), /전문가 작업 방식만 모자람/);
  passes(withMasters({ failed: '세 곳 모두 연결 시간 초과', opened: THREE }));
  refused(withMasters({ failed: '', opened: THREE }), /failed\(결과를 내지 못한 까닭\)가 비어/);
  refused(withMasters({ failed: '모두 404' }), /lfm 이 연 곳으로 센 것 0곳/);
  refused(withMasters({ failed: '모두 404', opened: THREE.slice(1).concat(THREE[1]) }), /lfm 이 연 곳으로 센 것 2곳[^]*lfm 으로 돌아가[^\n]* 1곳 더 열어 읽음\. 주소를 지어내지 않음/);
  refused(withMasters({ failed: '모두 404', opened: [{ url: '검색 결과', result: '없음' }].concat(THREE) }), /opened 는 줄마다/);
  refused(withMasters({ failed: '모두 404', opened: [{ url: 'https://d.example' }].concat(THREE) }), /opened 는 줄마다/);
});

test('인터뷰 항목을 조사한 주소는 lfm 이 연 자리로 세지 않음', () => {
  const research = [LAWS, { items: [1], opened: 'https://example.com/a', result: '읽음' }];
  refused(withMasters({ failed: '모두 404', opened: lfmAt('https://law.example/act', 'https://copy.example/act/', 'https://a.example/x') }, { research }), /lfm 이 연 곳으로 센 것 1곳[^\n]*2곳은 인터뷰 항목의 조사에도 쓴 주소이고, 이 실행에는 세션 기록이 없어 lfm 이 연 것인지 가릴 수 없어 세지 않음/);
});

// ---------- 조사가 모자라도 스크립트의 글이 나와, 손으로 쓴 글로 새지 않음 ----------

// 2026-12-28 Windows 세션의 항목 파일에서 masters 만 바꿔 씀. 저장소 파일의 자리는 줄여 적음
const SESSION = {
  research: [
    { items: [1, 3], opened: ['https://lawplayer.com/kr/article/001872/006000'], result: "근로기준법 제60조 요지만 읽음(축약본). 2차 사이트가 '시행예정, 공포 2026-06-09' 로 표시해 현행 여부를 확정 못 함" },
    { items: [2], opened: ['https://www.law.go.kr/LSW/lsInfoP.do?lsiSeq=234501'], result: '관공서 공휴일 규정 페이지는 2021-08-04 판만 보여 현행 판과 시행일을 확정 못 함' },
    { items: [4, 10], opened: ['README.md', 'package.json'], result: '사내 포털, React 19 + TypeScript, Node 22, 로그인은 구글 계정' },
  ],
  items: [
    { n: 1, kind: 'I', text: '연차 발생·가산 일수 = 근로기준법 제60조가 정하는 값을 따름', basis: '본문 확인 못 함. law.go.kr 에서 시행 중인 제60조 조항을 확인해야 함' },
    { n: 2, kind: 'I', text: '공휴일 = 관공서의 공휴일에 관한 규정이 정하는 날을 따름', basis: '본문 확인 못 함. 현행 판 시행일이 출처마다 다름(2026-05-01 / 05-11). law.go.kr 부칙 확인 필요' },
    { n: 3, kind: 'I', text: '연차 소멸 = 근로기준법 제60조가 정하는 값을 따름', basis: '본문 확인 못 함. 2차 출처는 1년 미사용 시 소멸, 사용자 귀책이면 예외라고 함' },
    { n: 4, kind: 'I', text: '대상 사용자 = 이 법인 소속 직원 80명(한국 법인 1곳)', basis: '요청 문장' },
    { n: 5, kind: 'P', text: '승인 경로는 팀장 1단계인가, 팀장 후 HR 2단계인가?', notLaw: '회사 운영 선택' },
    { n: 6, kind: 'P', text: '반차와 시간 단위 휴가를 신청 화면에 넣는가?', oneFact: '반차 포함 여부 한 가지', notLaw: '근로기준법 제60조 제5항은 대통령령 범위만 정하므로 제품 선택' },
    { n: 7, kind: 'P', text: '반차·시간 단위를 넣는다면 최소 단위는 무엇인가? (예: 0.5일, 1시간)', notLaw: '제품 선택' },
    { n: 8, kind: 'P', text: '병가·경조 등 연차 외 휴가도 같은 화면에서 신청하는가?', oneFact: '연차 외 휴가 포함 여부 한 가지', notLaw: '범위 선택' },
    { n: 9, kind: 'P', text: '승인 기한(예: 2영업일)과 미처리 시 상위자 이관을 둘 것인가?', notLaw: '운영 정책' },
    { n: 10, kind: 'I', text: '인증 = 구글 계정 로그인', basis: 'README 에 로그인은 구글 계정이라고 적혀 있음' },
    { n: 11, kind: 'P', text: '잔여일 화면에 연차 일수 계산 근거와 소멸 예정일을 표시하는가?', oneFact: '잔여일 표시 범위 한 가지', notLaw: '표시 범위 선택' },
    { n: 12, kind: 'P', text: '구현 범위는 신청 화면만인가, 승인 화면과 이력 조회까지인가?', notLaw: '범위 선택' },
  ],
};
const FAILED = { failed: 'lfm 절차 미완료. 웹 검색 1회만 실행하고 그룹별 1차 자료를 열지 못함', opened: [{ url: 'https://www.cflowapps.com/leave-request-approval-workflow-best-practices/', result: '검색 요약만 받음. 본문 대목 미확인' }] };
const SHORT = /\n## 전문가 작업 방식\n\n- 조사를 마치지 못함[^\n]*\n- 까닭: lfm 절차 미완료\.[^\n]*\n- 검색 요약만 본 곳: https:\/\/www\.cflowapps\.com\/[^\n]*\n/;

test('막혀서 손글을 보낸 세션의 초안: 두 번까지 돌려보내고, 다시 실행하면 모자란 사실을 적은 글이 나옴', () => {
  for (const masters of [FAILED, [FAILED]]) {
    const file = draftFile(Object.assign({}, SESSION, { masters })), first = run('ask', file), same = run('ask', file), second = run('ask', file);
    assert.deepEqual([first.code, same.code], [1, 1]);
    assert.match(same.out, /^앞의 안내 뒤에 masters 가 그대로임[^]*\n\[다음 할 일\] lfm 으로 돌아가/);
    assert.match(first.out, /^항목은 모두 맞고 전문가 작업 방식만 모자람[^\n]*lfm 이 연 곳으로 센 것 0곳[^\n]*\n\[다음 할 일\] lfm 으로 돌아가[^\n]* 3곳 더/);
    assert.equal(second.code, 0, second.out + second.err);
    assert.match(body(second.out), SHORT);
    assert.match(body(second.out), /요구사항을 마치기 전에 더 조사함\n[^]*\n\n## 가정 [^]*\n\*\*모호도 7\/12 = 58\.3%/);
  }
});

test('그 세션을 끝까지: final 은 막지 않고, 못 마친 사실이 전문가 절과 판정과 확인할 것에 남음', () => {
  const file = draftFile(Object.assign({}, SESSION, { masters: FAILED }));
  for (let i = 0; i < 3; i++) run('ask', file);
  const items = SESSION.items.map((i) => (i.kind === 'P' ? Object.assign({ decided: '정함', how: '추천' }, i) : i));
  const end = (more) => { save(file, Object.assign({}, SESSION, { items, masters: FAILED }, more)); return run('final', file); };
  const second = end();
  assert.equal(second.code, 0, second.out + second.err);
  assert.match(body(second.out), /\n- 조사는 마치지 못함\. 이 요구사항에 반영한 전문가 작업 방식은 없음\n- 까닭: lfm 절차 미완료\.[^]*세션 기록이 없어 확인하지 못함\n/);
  assert.doesNotMatch(body(second.out), /마치기 전에 더 조사함/);
  assert.match(body(second.out), /\n- 판정: 통과 \(전문가 작업 방식은 조사를 마치지 못함\)\n/);
  assert.match(body(end({ confirmed: '틀린 것 없어' }).out), /\n## 구현 전에 확인할 것\n\n- #1, #2, #3: 법의 본문을 확인하지 못함\n- 전문가 작업 방식: 조사를 마치지 못함\n/);
  const done = body(end({ masters: MASTERS }).out);
  assert.match(done, /\n- 판정: 통과\n/);
  assert.doesNotMatch(done, /마치지 못함/);
});

test('조사를 하나도 하지 않은 글에도 그 사실이 남고, 항목이 틀렸으면 돌려보낸 뒤에도 막음', () => {
  const file = draftFile(withMasters(undefined));
  assert.deepEqual([run('ask', file).code, run('ask', file).code], [1, 1]);
  assert.match(body(run('ask', file).out), /\n## 전문가 작업 방식\n\n- 조사를 하지 않음\. 요구사항을 마치기 전에 더 조사함\n/);
  save(file, Object.assign(draft(E(1), P(2, { text: '연차는 법정 며칠인가?' })), { masters: undefined }));
  const wrong = run('ask', file);
  assert.equal(wrong.code, 1);
  assert.match(wrong.out, /#2 법이나 규정이 정할 수 있는 말/);
  assert.doesNotMatch(wrong.out, /전문가 작업 방식/);
});

// 2026-12-28 Windows 세션: 항목이 모두 확정됐는데 final 이 막혀, 두 곳이 404 라며 어느 쪽으로 할지 묻고 끝냄
test('마지막 글은 세션 기록에서 센 주소와 결과를 적고, 모델이 적은 까닭은 싣지 않음. 두 런타임 모두', () => {
  const dir = fs.mkdtempSync(path.join(ROOT, 'banker-interview-')), file = path.join(dir, 'items.json');
  const use = (id, url) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'WebFetch', input: { url } }] } });
  const got = (id, code) => ({ type: 'user', toolUseResult: { code }, message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'x' }] } });
  const lfm = '[받음] https://b.example/how (900자, 9줄): x\n[받지 못함] https://c.example/how?key=비밀: HTTP 403\n[받지 못함] https://d.example/how: curl: (7) Failed to connect to d.example port 443 after 2311 ms: Could not connect to server';
  const saved = {
    CLAUDE_CODE_SESSION_ID: [path.join('claude', 'projects', 'p', 'session-1.jsonl'), [use('t0', 'https://before.example/x'), got('t0', 200), { type: 'user', message: { content: dir + ' 정한 대로 해 줘. 나머지는 추천대로 해. 틀린 것 없어' } },
      use('t1', 'https://example.com/a'), got('t1', 200), use('t2', 'https://a.example/how'), got('t2', 404), { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'b', content: lfm }] } }]],
    CODEX_THREAD_ID: [path.join('codex', 'sessions', '2026', '12', '28', 'rollout-2026-12-28T00-00-00-session-1.jsonl'), [{ payload: { type: 'function_call', arguments: JSON.stringify({ cmd: 'node interview.mjs ask ' + dir }) } },
      { payload: { type: 'function_call', arguments: JSON.stringify({ cmd: 'curl -sL https://a.example/how; curl "https://www.google.com/search?q=x"' }) } }, { payload: { type: 'custom_tool_call_output', output: [{ type: 'input_text', text: JSON.stringify({ output: lfm }) }] } }]]
  };
  const asks = withMasters({ failed: '전문가 그룹을 충분히 조사함', opened: [] });
  save(file, asks);
  for (let i = 0; i < 4; i++) run('ask', file);
  save(file, Object.assign({}, asks, { items: [E(1), P(2, DONE)], confirmed: '틀린 것 없어' }));
  Object.entries(saved).forEach(([name, [log, rows]]) => {
    fs.mkdirSync(path.dirname(path.join(ROOT, log)), { recursive: true });
    fs.writeFileSync(path.join(ROOT, log), rows.map((r) => JSON.stringify(r) + '\n').join(''));
    ENV[name] = 'session-1';
    try {
      const end = run('final', file), text = body(end.out);
      assert.equal(end.code, 0, end.out + end.err);
      const first = name === 'CODEX_THREAD_ID' ? '받은 결과를 기록에서 읽지 못함' : 'HTTP 404';
      assert.ok(text.includes('\n- 조사는 마치지 못함. 이 요구사항에 반영한 전문가 작업 방식은 없음\n- 항목 조사에 쓴 주소 밖에 연 곳 4곳 가운데 쪽을 받은 곳 1곳(찾던 글이 그 쪽에 있었는지는 세지 않음): https://a.example/how (' + first
        + '), https://b.example/how (쪽을 받음), https://c.example/how (HTTP 403), https://d.example/how (curl: (7) Failed to connect to d.example port 443: Could not connect to server)\n'), text);
      assert.doesNotMatch(text, /충분히 조사함|before\.example|비밀|google/);
      assert.match(text, /^요구사항 확정[^]*이 요구사항으로 구현할까요\?\n$/);
    } finally { delete ENV[name]; }
  });
});

test('세션 기록에서 실제로 검색한 글만 읽음. 두 런타임 모두', () => {
  const home = fs.mkdtempSync(path.join(ROOT, 'searched-')), day = path.join('sessions', '2026', '12', '28');
  const put = (name, rows) => { const file = path.join(home, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, rows.map((r) => JSON.stringify(r) + '\n').join('')); };
  const use = (name, input) => ({ message: { content: [{ type: 'tool_use', id: name, name, input }] } });
  put(path.join('projects', 'p', 's.jsonl'), [use('WebSearch', { query: 'one two' }), use('ToolSearch', { query: 'select:WebFetch' }), use('Write', { content: 'curl 뒤의 query: 적기만 한 말' }), use('WebFetch', { url: 'https://s.example/html/?q=nine+ten', prompt: 'query' }), use('WebFetch', { url: 'https://a.example/how', prompt: 'query' })]);
  put(path.join('projects', 'p', 's', 'subagents', 'a.jsonl'), [use('WebSearch', { query: '셋 넷' })]);
  const curl = "curl -sSL 'https://s.example/search?q=five+six'";
  put(path.join(day, 'rollout-2026-12-28T00-00-00-s.jsonl'), [{ payload: { type: 'custom_tool_call', input: curl } }, { payload: { type: 'web_search_call', action: { type: 'search', query: 'seven', queries: ['seven', 'eight'] } } }]);
  assert.deepEqual(searchesIn({ CLAUDE_CONFIG_DIR: home, CLAUDE_CODE_SESSION_ID: 's' }).words, ['one two', 'nine ten', 'https://s.example/html/?q=nine+ten', '셋 넷']);
  assert.deepEqual(searchesIn({ CODEX_HOME: home, CODEX_THREAD_ID: 's' }).words, ['five six', curl, 'seven', 'eight']);
  assert.equal(searchesIn({ CODEX_HOME: home, CODEX_THREAD_ID: 'none' }), null);
});

// 2026-12-29 Rocky 8 의 Codex 세션(215rx): 검색을 -o 로 저장만 하고 열지 않은 채 반대 근거 셋에 "찾지 못함" 이라 적음
test('파일로 받은 검색은 그 파일을 읽은 명령이 뒤에 있을 때만 셈. 이름, 묶음, 폴더, 스크립트로 읽어도 읽은 것임', () => {
  const home = fs.mkdtempSync(path.join(ROOT, 'saved-')), day = path.join(home, 'sessions', '2026', '12', '29'), D = '/w/tmp/banker-lfm-Ab1', OUR = 'node "/h/skills/banker-lfm/scripts/lfm-report.mjs"';
  fs.mkdirSync(day, { recursive: true });
  const exec = (cmd) => ({ payload: { type: 'custom_tool_call', input: `const r = await tools.exec_command({cmd:${JSON.stringify(cmd)},workdir:"/w/p"}); text(r.output);` } });
  const seen = (rows) => { fs.writeFileSync(path.join(day, 'rollout-x-s.jsonl'), rows.map((r) => JSON.stringify(typeof r === 'string' ? exec(r) : r)).join('\n')); return searchesIn({ CODEX_HOME: home, CODEX_THREAD_ID: 's' }); };
  const get = (to) => `curl -sSL --max-time 30 'https://www.google.com/search?q=five+six' ${to}`, saved = get(`-o ${D}/counter-search.html`);
  const patch = (text) => ({ payload: { type: 'custom_tool_call', input: `*** Begin Patch\n*** Add File: ${D}/lfm.md\n+${text}\n*** End Patch` } });
  for (const [why, ...rows] of [
    ['저장만', saved], ['크기만', `${saved} && wc -c ${D}/counter-search.html`, `ls -la ${D}; stat "${D}/counter-search.html"`], ['상태만', get("-o /dev/null -w '%{http_code}'")],
    ['넘겨 쓰기', get(`> ${D}/counter-search.html`)], ['PowerShell', 'iwr "https://www.google.com/search?q=five+six" -OutFile "C:\\w t\\new.html"', 'Get-Item "C:\\w t\\new.html"'],
    ['이 플러그인의 스크립트와 결과 파일', saved, `${OUR} fetch "${D}" "https://a.example/x"`, `${OUR} check "${D}/lfm.md" "${D}"`, patch('**관행** | 찾지 못함(five six)'), `cat ${D}/lfm.md`],
    ['다른 파일', saved, `rg -n x ${D}/{clig,gnu}.html; cat /w/other/counter-search.html`, `python3 - <<'PY'\nfor n in ['clig','gnu']: print(open('${D}/'+n+'.html').read())\nPY`],
    ['한 번에 부른 여러 명령', { payload: { type: 'custom_tool_call', input: `const cmds=[["a",${JSON.stringify(`${OUR} fetch "${D}" "https://a.example/x"`)}],["b",${JSON.stringify(saved)}]];\nfor(const [n,cmd] of cmds) await tools.exec_command({cmd});` } }]
  ]) {
    const got = seen(rows);
    assert.deepEqual([got.words, got.unread.map((u) => u.query)], [[], ['five six']], why);
  }
  assert.equal(seen([saved]).unread[0].file, `${D}/counter-search.html`);
  assert.equal(seen([get('-o /dev/null')]).unread[0].file, '');
  for (const [why, ...rows] of [
    ['같은 명령', `${saved} && head -c 5000 ${D}/counter-search.html`], ['뒤 명령', saved, `sed -n 1,9p "${D}/counter-search.html"`], ['cd 뒤', saved, `cd ${D} && cat counter-search.html`],
    ['묶음', saved, `cat ${D}/*.html`], ['cd 뒤 묶음', saved, `cd ${D}; cat *`], ['괄호 묶음', saved, `rg -n x ${D}/{clig,counter-search}.html`], ['폴더', saved, `rg -n five ${D}`],
    ['변수', saved, `for n in clig counter-search; do cat ${D}/$n.html; done`], ['이어 붙인 이름', saved, `python3 - <<'PY'\nfor n in ['clig','search']: print(open('${D}/counter-'+n+'.html').read())\nPY`],
    ['이름 목록', saved, `python3 - <<'PY'\nfor n in ['a.html','counter-search.html']:\n s=Path('${D}/'+n).read_text()\nPY`], ['폴더를 훑는 코드', saved, `python3 -c "import pathlib;[print(f.read_text()) for f in pathlib.Path('${D}').iterdir()]"`],
    ['폴더를 받는 스크립트', saved, `python3 /w/read.py ${D}`], ['코드로 만든 파일 이름', get('-o "/w/tmp/${f}"')], ['다시 화면으로', saved, get('| head -c 2000')], ['화면으로', get('2>/dev/null | head -c 2000')],
    ['PowerShell', 'iwr "https://www.google.com/search?q=five+six" -OutFile "C:\\w t\\new.html"', 'Get-Content "C:\\w t\\new.html"']
  ]) {
    const got = seen(rows);
    assert.deepEqual([got.words[0], got.unread], ['five six', []], why);
  }
  // lfm 의 read 는 이 플러그인의 스크립트이지만 파일을 읽어 보임
  assert.deepEqual(seen([saved, `node "/h/skills/banker-lfm/scripts/lfm-report.mjs" read "${D}/counter-search.html"`]).unread, []);
  // Claude Code 는 읽기 도구로 읽기도 함
  const project = path.join(home, 'projects', 'p'), use = (name, input) => JSON.stringify({ message: { content: [{ type: 'tool_use', id: name, name, input }] } }), claude = () => searchesIn({ CLAUDE_CONFIG_DIR: home, CLAUDE_CODE_SESSION_ID: 's' });
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(project, 's.jsonl'), use('Bash', { command: saved }));
  assert.equal(claude().unread.length, 1);
  fs.appendFileSync(path.join(project, 's.jsonl'), '\n' + use('Read', { file_path: `${D}/counter-search.html` }));
  assert.deepEqual([claude().words[0], claude().unread], ['five six', []]);
});

// 2026-12-28 macOS 의 Codex 세션(217mx): Google 이 JavaScript 확인 쪽만 냈는데 그 검색어가 "찾지 못함" 의 근거가 됨
test('결과가 보이지 않은 검색은 따로 셈: 확인 쪽, 오류, 앞부분만 받은 것. 쪽을 열기 전의 검색은 반대 근거로 세지 않음', () => {
  const home = fs.mkdtempSync(path.join(ROOT, 'blocked-')), day = path.join(home, 'sessions', '2026', '12', '29'), FEW = '<!DOCTYPE html><html lang="ko"><head><title>Google Search</title>';
  fs.mkdirSync(day, { recursive: true });
  const JS = FEW + '</head><body><noscript><meta content="0;url=/httpservice/retry/enablejs?sei=1" http-equiv="refresh"></noscript><script>var a;</script></body></html>', DUCK = '<!-- <!DOCTYPE HTML PUBLIC "x"> -->\n<html><body>Unfortunately, bots use DuckDuckGo too.<form action="//duckduckgo.com/anomaly.js?sv=html"></form></body></html>';
  const FOUND = JS.replace('</body>', '<h3>five six 사고</h3></body>'), PAGE = '<html><body><p>' + '본문 '.repeat(200) + '</p></body></html>';
  let id = 0;
  const ran = (cmd, out) => { id += 1; return [{ payload: { type: 'custom_tool_call', call_id: 'c' + id, input: `const r = await tools.exec_command({cmd:${JSON.stringify(cmd)}});` } }, { payload: { type: 'custom_tool_call_output', call_id: 'c' + id, output: [{ type: 'input_text', text: 'Script completed\nWall time 0.3 seconds\nOutput:\n' }, { type: 'input_text', text: out }] } }]; };
  const codex = (...rows) => { fs.writeFileSync(path.join(day, 'rollout-x-s.jsonl'), rows.flat().map((r) => JSON.stringify(r)).join('\n')); return searchesIn({ CODEX_HOME: home, CODEX_THREAD_ID: 's' }); };
  const google = "curl -sSL 'https://www.google.com/search?q=five+six'", opened = ran('curl -sSL https://a.example/how', PAGE), few = (list) => list.filter((w) => !/curl/.test(w));
  for (const [why, cmd, out, ...rest] of [
    ['JavaScript 확인', google, JS], ['그림 고르기', "curl -sSL 'https://html.duckduckgo.com/html/?q=five+six'", DUCK], ['앞부분만', google + ' | head -c 90', FEW], ['연결 오류', google, 'curl: (6) Could not resolve host: www.google.com\n'],
    ['JSON 으로 감싼 출력', google, JSON.stringify({ exit_code: 0, output: JS })], ['다른 쪽과 함께', google + '; curl -sSL https://a.example/x', JS + PAGE],
    ['파일로 받아 읽음', google + ' -o /w/s.html', '', ran('head -c 5000 /w/s.html', JS)], ['lfm 의 read', google + ' -o /w/s.html', '', ran('node /h/skills/banker-lfm/scripts/lfm-report.mjs read /w/s.html', '[결과 없는 쪽] 봇 확인')]
  ]) {
    const got = codex(opened, ran(cmd, out), ...rest);
    assert.deepEqual([got.words, few(got.blocked), got.unread], [[], ['five six'], []], why);
  }
  for (const [why, cmd, out, ...rest] of [['결과가 있음', google, FOUND], ['뽑아낸 글', google + ' | sed -n p', 'https://b.example/y five'], ['빈 출력', google + ' | rg five', ''], ['다시 해서 봄', google, JS, ran(google, FOUND)], ['다른 쪽만 막힘', google + '; curl https://a.example/x', FOUND + JS.replace(/retry\/enablejs/, 'x')], ['받은 양이 잘림', google, 'Process running with session ID 3']]) {
    const got = codex(opened, ran(cmd, out), ...rest);
    assert.deepEqual([few(got.counter), few(got.blocked)], [['five six'], []], why);
  }
  // 2026-12-28 macOS 의 Codex 세션(243mx): 한 명령의 검색 둘이 모두 확인 쪽인데, 출력의 가운데가 잘려 <html 이 하나만 남음
  const both = google + " && curl -sSL 'https://www.google.com/search?q=seven+six'", cutOut = (head, tail) => 'Warning: truncated output (original token count: 46963)\nTotal output lines: 37\n\n' + head + '…46463 tokens truncated…' + tail;
  const HEAD = JS.slice(0, JS.indexOf('var a')), TAIL = "r eid='Ha';" + 'if(a<b){c();}'.repeat(60) + '</script><div id="yvlrue" style="display:none">Google 검색에 액세스하는 데 문제가 있으면 <a href="/search?q=seven+six">여기를 클릭</a>하거나 의견을 보내 주세요.</div></body></html>';
  for (const [why, head, tail, blocked] of [['모두 확인 쪽', HEAD, TAIL, true], ['꼬리에 결과', HEAD, '<h3>seven six 사고</h3></body></html>', false], ['꼬리에 다른 글', HEAD, '<div>' + '사고 기록 '.repeat(100) + '</div></body></html>', false], ['머리에 결과', FOUND.replace('</html>', ''), TAIL, false], ['확인 쪽이 아님', FEW + '<script>', TAIL, false]]) {
    const got = codex(opened, ran(both, cutOut(head, tail)));
    assert.deepEqual([few(got.counter), few(got.blocked)], blocked ? [[], ['five six', 'seven six']] : [['five six', 'seven six'], []], why);
  }
  // 2026-12-29 macOS 의 Codex 세션(251mx): 코드 실행이 확인 쪽을 받고 "결과 없음" 이라는 제 글만 내, 검색 일곱이 모두 본 것으로 세어짐. 안에서 돈 명령의 원래 출력은 따로 적혀 있음
  const code = (queries, pages, said) => {
    const [call, out] = ran('curl -sSL https://www.google.com/search?q=${encodeURIComponent(q)}', said);
    call.payload.input = `const qs=${JSON.stringify(queries)}; ` + call.payload.input;
    return [call].concat(queries.slice(0, pages.length).map((q, k) => ({ payload: { type: 'item_completed', item: { type: 'CommandExecution', command: ['/bin/zsh', '-lc', `curl -sSL 'https://www.google.com/search?q=${encodeURIComponent(q)}'`], aggregated_output: pages[k] } } })), out);
  };
  const two = ['five six', 'seven six'], none = 'five six: Search page received; no usable results\nseven six: Search page received; no usable results', plainly = (list) => two.filter((q) => list.some((w) => w.includes(q)));
  for (const [why, pages, out, seen, blocked] of [['모두 확인 쪽', [JS, JS], none, [], two], ['하나만 확인 쪽', [FOUND, JS], 'https://b.example/y five', ['five six'], ['seven six']], ['모두 결과', [FOUND, FOUND], 'https://b.example/y five', two, []], ['가운데가 잘린 원래 출력', [JS.replace('var a;', 'a'.repeat(70000)), JS], 'https://b.example/y five', ['five six'], ['seven six']]]) {
    const got = codex(opened, code(two, pages, out));
    assert.deepEqual([plainly(got.counter), plainly(got.blocked), got.vague.length], [seen, blocked, 0], why);
  }
  // 원래 출력이 없으면 보았다고도 못 보았다고도 단정하지 않음
  const vague = codex(opened, code(two, [], none));
  assert.deepEqual([plainly(vague.counter), plainly(vague.vague), vague.blocked], [two, two, []]);
  assert.deepEqual(few(codex(opened, ran(google + ' | sed -n p', 'https://b.example/y five')).vague), []);
  const early = codex(ran(google, FOUND), opened, ran(google.replace('five', 'seven'), FOUND));
  assert.deepEqual([few(early.words), few(early.counter)], [['five six', 'seven six'], ['seven six']]);
  assert.deepEqual(few(codex(ran(google, FOUND)).counter), ['five six'], '연 쪽이 기록에 없으면 가리지 않음');
  // Claude Code 의 검색 도구가 낸 오류
  const project = path.join(home, 'projects', 'p'), row = (content) => JSON.stringify({ message: { content: [content] } });
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(project, 's.jsonl'), [row({ type: 'tool_use', id: 'w', name: 'WebSearch', input: { query: 'one two' } }), row({ type: 'tool_result', tool_use_id: 'w', is_error: true, content: 'HTTP 429' })].join('\n'));
  const claude = searchesIn({ CLAUDE_CONFIG_DIR: home, CLAUDE_CODE_SESSION_ID: 's' });
  assert.deepEqual([claude.words, claude.blocked], [[], ['one two']]);
});

// 2026-12-28 Windows 세션(156w): lfm 이 연 세 곳을 항목의 조사에도 썼는데 "lfm 이 연 곳 0곳" 으로 돌려보내자, 풀 수 없다고 보고 손으로 쓴 질문을 보내고 턴을 끝냄
const PLACES = ['https://basecamp.com/handbook/benefits-and-perks', 'https://www.leavebalance.com/blog/how-to-track-employee-leave/', 'https://ko.wikisource.org/wiki/근로기준법'];
const LFM_ENDED = {
  research: PLACES.map((url) => ({ items: [1], opened: [url], result: '읽음' })),
  masters: [{ failed: '그룹 2곳뿐이라 공통 관행을 세우지 못함. 검사도 관행 대조까지 끝내지 못함', opened: PLACES.map((url) => ({ url, result: '읽음' })) }]
};
const at = (s) => new Date(Date.UTC(2026, 11, 28, 6, 0, s)).toISOString();
const toolRow = (sec, id, name, input) => ({ timestamp: at(sec), message: { content: [{ type: 'tool_use', id, name, input }] } });
const resultRow = (sec, id, content, code) => ({ timestamp: at(sec), toolUseResult: { code }, message: { content: [{ type: 'tool_result', tool_use_id: id, content }] } });
const visit = (sec, id, url, code = 200) => [toolRow(sec, id, 'WebFetch', { url }), resultRow(sec, id, 'x', code)];
// 초안에 채우는 M-1 은 lfm 의 결과이므로, 기록에도 lfm 이 낸 글을 둠. 그것이 없는 기록은 gave 에 [] 를 줌
const GAVE = '[넘길 글]\n# 전문가 작업 방식: 휴가 신청 화면\n- M-1 적용: 작게 나눠 배포한다\n[넘길 글 끝]';
function logged(rows, sub, fn, gave = [resultRow(0, 'gave', GAVE)]) {
  const home = fs.mkdtempSync(path.join(ROOT, 'lfm-log-')), base = path.join(home, 'projects', 'p');
  const put = (file, list) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, list.map((r) => JSON.stringify(r) + '\n').join('')); };
  put(path.join(base, 's1.jsonl'), gave.concat(rows));
  put(path.join(base, 's1', 'subagents', 'a.jsonl'), sub);
  const env = { CLAUDE_CONFIG_DIR: home, CLAUDE_CODE_SESSION_ID: 's1' }, had = Object.fromEntries(Object.keys(env).map((k) => [k, ENV[k]]));
  Object.assign(ENV, env);
  try { return fn(env); } finally { Object.entries(had).forEach(([k, v]) => { if (v === undefined) delete ENV[k]; else ENV[k] = v; }); }
}
const FOLDER = 'C:\\tmp\\banker-lfm-B0rLHx';
const lfmRun = (urls) => [resultRow(10, 'new', FOLDER)].concat(urls.flatMap((u, i) => visit(11 + i, 'f' + i, u)), resultRow(20, 'clean', '임시 폴더를 지움: ' + FOLDER));

test('lfm 이 정말 연 곳은 항목의 조사에 다시 써도 세고, 모자란 사실을 적은 글이 바로 나옴', () => logged(lfmRun(PLACES), [], () => {
  const text = passes(Object.assign(draft(E(1, { url: PLACES[0] }), P(2)), LFM_ENDED));
  assert.match(text, /\n## 전문가 작업 방식\n\n- 전문가 작업 방식 조사 못 함: 그룹 2곳뿐[^\n]*\n- 연 곳 3곳: https:\/\/basecamp\.com[^]*\n## 질문 /);
  const bare = passes(Object.assign(draft(E(1, { url: PLACES[0] }), P(2)), LFM_ENDED, { masters: { failed: '검사를 마치지 못함' } }));
  assert.match(bare, /\n- 연 곳 3곳: https:\/\/basecamp\.com\/handbook\/benefits-and-perks 쪽을 받음, /, 'opened 를 빠뜨려도 기록에서 채움');
}));

// 2026-12-28 Rocky 8 세션(170r2): lfm 은 두 곳만 열었는데, 그 사이에 항목 때문에 연 법령 쪽까지 세어 돌려보내지 않고 연 곳의 수도 적지 않음
test('lfm 을 하는 동안 항목 때문에 연 법령 쪽은 세지 않고, 끝에는 연 곳의 수가 글에 나옴', () => {
  const law = 'https://www.law.go.kr/LSW/lsLinkProc.do', two = ['https://design-system.service.gov.uk/patterns/dates/', 'https://m3.material.io/components/date-pickers'];
  const file = draftFile(Object.assign(draft(E(1, { url: law + '?lsNm=a&joNo=006000' }), P(2)), {
    research: [{ items: [1], opened: [law + '?lsNm=a&joNo=006000'], result: '제60조를 읽음' }], masters: { failed: '그룹을 3곳 채우지 못함', opened: two.map((url) => ({ url, result: '읽음' })) }
  }));
  const outs = logged(lfmRun(two.concat(law)), [], () => [1, 2, 3, 4].map(() => once(ROOT, 'ask', file))), last = outs.findIndex((r) => r.code === 0);
  assert.ok(outs.slice(0, last).some((r) => /센 것 2곳[^]*1곳 더/.test(r.out)), '한 곳 더 열라고 돌려보냄');
  assert.ok(last > 0, outs.map((r) => r.out).join('\n'));
  assert.match(outs[last].out, /\n- 조사를 마치지 못함[^\n]*\n- 까닭: 그룹을 3곳 채우지 못함\n- 연 곳 2곳: https:\/\/design-system[^\n]*m3\.material\.io[^\n]*\n/);
});

test('기록에 lfm 이 연 것으로 나오지 않는 주소는 세지 않고, 그래도 끝에는 반드시 보낼 글이 나옴', () => {
  const file = draftFile(Object.assign(draft(E(1, { url: PLACES[0] }), P(2)), LFM_ENDED)), tail = / 그 사실을 적은 글이 나옴\. 사용자에게 묻거나 턴을 끝내지 않음\. 답은 이 명령이 내는 글이고 손으로 쓰지 않음: node "[^\n]*items\.json"\n$/;
  const outs = logged(lfmRun([]).concat(PLACES.flatMap((u, i) => visit(30 + i, 'late' + i, u))), PLACES.flatMap((u, i) => visit(40 + i, 'sub' + i, u)), () => [1, 2, 3, 4].map(() => once(ROOT, 'ask', file)));
  assert.deepEqual(outs.map((r) => r.code), [1, 1, 1, 0], outs.map((r) => r.out).join('\n'));
  outs.slice(0, 3).forEach((r) => assert.match(r.out, tail));
  assert.match(outs[1].out, /센 것 0곳[^\n]*3곳은 인터뷰 항목의 조사에도 쓴 주소이고, 세션 기록에 lfm 을 하는 동안 연 것으로 나오지 않아 세지 않음/);
  assert.match(outs[1].out, /그대로면 한 번 더 돌려보낸 뒤에 그 사실을/);
  assert.match(outs[2].out, /조사가 모자라도 다음 실행에서는 그 사실을/);
  assert.match(outs[3].out, /^\[보낼 글\]\n[^]*\n- 조사를 마치지 못함[^]*\n- 항목을 조사하며 이미 연 곳: https:\/\/basecamp/);
});

test('돌려보내는 글이 말한 횟수 안에 보낼 글이 나옴. 꼴이 틀린 채여도 같음', () => {
  const file = draftFile(draft(E(1, { url: '' }), P(2)));
  for (let left = 4; left >= 0; left--, tried(file)) assert.ok(once(ROOT, 'ask', file).out.includes(left ? `많아야 ${left}번 더 돌려보낸 뒤에는 그 사실을 적은 글이 나옴` : '다음 실행에서는 그 사실을 적은 글이 나옴'), String(left));
  assert.equal(once(ROOT, 'ask', file).code, 0);
});

test('lfm 이 연 쪽은 폴더를 만든 줄부터 지운 줄까지, 하위 에이전트는 그 사이 시각만 셈', () => {
  const rows = visit(1, 'a', 'https://before.example/').concat(lfmRun(['https://in.example/a']), visit(30, 'z', 'https://after.example/'));
  const sub = visit(5, 's0', 'https://sub-before.example/').concat(visit(15, 's1', 'https://sub-in.example/', 404), visit(25, 's2', 'https://sub-after.example/'));
  logged(rows, sub, (env) => assert.deepEqual(lfmPages(env).map((p) => [p.url, p.ok]), [['https://in.example/a', true], ['https://sub-in.example/', false]]));
  logged(visit(1, 'a', 'https://a.example/'), sub, (env) => assert.deepEqual(lfmPages(env), []));
  assert.equal(lfmPages({}), null);
});

test('WebFetch 로 연 쪽: 표시가 나온 기록에서 그 줄부터만, 받은 결과를 차례대로 셈', () => {
  const mark = { message: { content: [{ type: 'text', text: '/tmp/banker-research-ab12CD/research.json' }] } }, name = 'banker-research-ab12CD';
  const rows = visit(1, 'a', 'https://before.example/', 404).concat(mark, visit(2, 'b', 'https://in.example/a?x=1', 404), visit(3, 'c', 'https://in.example/a?x=1')), sub = visit(4, 'd', 'https://sub.example/', 403);
  const seen = (list, mine = []) => logged(list, mine.concat(sub), (env) => webFetched(env, name).map((p) => [p.url, p.result]));
  const main = [['https://in.example/a?x=1', 'HTTP 404'], ['https://in.example/a?x=1', '본문을 받음']];
  assert.deepEqual(seen(rows), main);
  assert.deepEqual(seen(rows, [mark]), main.concat([['https://sub.example/', 'HTTP 403']]));
  assert.deepEqual(webFetched({}, name), []);
});

// 2026-12-28 Rocky 8 세션(267ra): 옮긴 주소만 알려 준 답이 "본문을 받음" 으로 세어짐
test('옮긴 주소만 알려 준 답(300번대)은 받은 쪽으로 세지 않고, 옮겨 간 주소를 열었으면 그 주소만 셈', () => {
  const old = 'https://about.gitlab.com/handbook/people-group/time-off-and-absence/', moved = 'https://handbook.gitlab.com/handbook/people-group/time-off-and-absence/';
  const told = 'REDIRECT DETECTED: The URL redirects to a location that was not fetched automatically.\n\n    Original URL: ' + old + '\n    Redirect URL (from the server\'s Location header — server-supplied, not verified): ' + moved + '\n    Status: 301 Moved Permanently';
  const rows = [{ timestamp: at(1), message: { content: [{ type: 'tool_use', id: 'r', name: 'WebFetch', input: { url: old } }] } }, resultRow(2, 'r', told, 301)].concat(visit(3, 'm', moved));
  logged(rows, [], (env) => {
    assert.deepEqual(webFetched(env, 'about.gitlab.com').map((p) => p.result), ['HTTP 301(옮긴 주소만 받음)', '본문을 받음']);
    assert.deepEqual(openedPages(env, '').map((p) => [p.url, p.result, p.ok, p.answered]), [[old, 'HTTP 301(옮긴 주소만 받음)', false, true], [moved, '본문을 받음', true, true]]);
  });
});

// 2026-12-28 macOS Codex 세션: "curl ... | head -c 1500" 으로 <head> 만 받고 "양식 구조 안내 페이지 본문을 열어 확인" 이라고 적었는데 그대로 나감
const FORM = 'https://www.gov.uk/service-manual/design/form-structure', LAW_PAGE = 'https://www.law.go.kr/LSW/lsLinkProc.do?lsNm=%EA%B7%BC%EB%A1%9C&joNo=006000&mode=10';
const HEAD = '\n\n<!DOCTYPE html>\n<html class="govuk-template" lang="en">\n  <head>\n    <meta charset="utf-8">\n    <title lang="en">Structuring forms - Service Manual - GOV.UK</title>\n    <script src="/assets/lux.js" async="async"></script>\n    <script src="/assets/govuk_publi';
const ARTICLE = '사용자는 1년간 80퍼센트 이상 출근한 근로자에게 15일의 유급휴가를 주어야 한다. ';
const curlOf = (url, tail) => 'const r = await tools.exec_command({cmd:"curl -sSL --connect-timeout 10 --max-time 30 \\"' + url + '\\"' + tail + '",max_output_tokens:600});\ntext(r.output);\n';
// 두 런타임의 기록 꼴로 명령과 나온 글을 적고 fn 을 부름
function shellLog(runtime, pairs, fn) {
  const home = fs.mkdtempSync(path.join(ROOT, 'shell-log-')), codex = runtime === 'codex', file = path.join(home, ...(codex ? ['sessions', '2026', '12', '28', 'rollout-x-s1.jsonl'] : ['projects', 'p', 's1.jsonl']));
  const rows = (codex ? [{ payload: { type: 'custom_tool_call_output', call_id: 'gave', output: [{ type: 'input_text', text: GAVE }] } }] : [resultRow(0, 'gave', GAVE)]).concat(pairs.flatMap(([url, tail, out], i) => (codex
    ? [{ payload: { type: 'custom_tool_call', call_id: 'c' + i, input: curlOf(url, tail) } }, { payload: { type: 'custom_tool_call_output', call_id: 'c' + i, output: [{ type: 'input_text', text: 'Script completed\nWall time 0.8 seconds\nOutput:\n' }, { type: 'input_text', text: out }] } }]
    : [toolRow(i, 'c' + i, 'Bash', { command: 'curl -sSL "' + url + '"' + tail }), resultRow(i, 'c' + i, out)])));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r) + '\n').join(''));
  const env = codex ? { CODEX_HOME: home, CODEX_THREAD_ID: 's1' } : { CLAUDE_CONFIG_DIR: home, CLAUDE_CODE_SESSION_ID: 's1' }, had = Object.fromEntries(Object.keys(env).map((k) => [k, ENV[k]]));
  Object.assign(ENV, env);
  try { return fn(env); } finally { Object.entries(had).forEach(([k, v]) => { if (v === undefined) delete ENV[k]; else ENV[k] = v; }); }
}
const formDraft = (result) => ({ items: [I(1), P(10, { was: 'E' })], research: [{ items: [10], opened: [FORM], result }] });

test('머리말만 받은 쪽은 본문을 읽었다고 적어도, 못 받았다고 적어도 받는 명령과 함께 돌려보냄. fetch 로도 못 받았으면 지남. 두 런타임 모두', () => {
  for (const runtime of ['codex', 'claude']) {
    shellLog(runtime, [[FORM, ' | head -c 1500', HEAD]], () => {
      const said = '양식 구조 안내 페이지 본문을 열어 확인';
      refused(formDraft(said), /^고칠 것 1건[^\n]*\n- research 의 1번째 줄: https:\/\/www\.gov\.uk\/service-manual\/design\/form-structure 은\(는\) 받은 글에 본문이 없음[^\n]*interview\.mjs" fetch "[^"]*items\.json" "https:\/\/www\.gov\.uk\/[^"]*" --find "<찾을 말>"[^\n]*"본문 확인 못 함\(<받은 것>\)"/);
      for (const admitted of ['본문 확인 못 함(앞부분의 머리말만 받음)', 'JS 렌더링 페이지라 조문 본문을 받지 못함']) {
        refused(formDraft(admitted), /^고칠 것 1건[^\n]*\n- research 의 1번째 줄: [^\n]*form-structure 은\(는\) 받은 글에 본문이 없음[^\n]*fetch 로 받아 본 뒤에만 됨[^\n]*interview\.mjs" fetch /);
      }
      const file = draftFile(formDraft(said));
      let r = once(ROOT, 'ask', file), times = 1;
      for (; r.code === 1 && times < 9; times++) r = once(ROOT, 'ask', file);
      assert.ok(r.code === 0 && times <= 6, times + r.out);
      assert.match(body(r.out), /본문을 열어 확인 \(본문 확인 못 함: 받은 글에 본문이 없음\) \|[^]*\n## 확인하지 못한 것\n[^]*form-structure 은\(는\) 받은 글에 본문이 없음/);
      const e = { items: [E(1, { url: FORM })], research: [{ items: [1], opened: [FORM], result: '본문 확인 못 함' }] };
      refused(e, /#1 E 인데 연 쪽에서 받은 글에 본문이 없음\. [^\n]*법이 정하는 것은 I 로, 아니면 P 로/);
    });
    for (const out of ['[받지 못함] ' + FORM + ': HTTP 403\n', 'curl: (28) Connection timed out after 10001 milliseconds\n']) shellLog(runtime, [[FORM, ' | head -c 1500', HEAD], [FORM, '', out]], () => passes(formDraft('본문을 받지 못함')));
    shellLog(runtime, [[FORM, ' | head -c 1500', HEAD + '\ncurl: (23) Failed writing body']], () => refused(formDraft('본문을 받지 못함'), /받은 글에 본문이 없음/));
  }
});

test('본문이 온 쪽은 앞부분만 잘랐어도, 걸러 보았어도, 나중에 다시 받았어도 지남', () => {
  const full = HEAD + '</script></head><body><main><p>' + ARTICLE + '</p></main></body></html>', cut = HEAD + '</script></head><body><p>' + ARTICLE.repeat(12);
  const seen = (pairs) => shellLog('codex', pairs, (env) => bodilessPages(env, ''));
  assert.deepEqual(seen([[LAW_PAGE, ' | head -c 5000', cut]]), []);
  assert.deepEqual(seen([[FORM, '', full]]), []);
  assert.deepEqual(seen([[LAW_PAGE, " | rg -o '제23조.*'", '<span class="bl">제23조(민감정보의 처리 제한)\n']]), []);
  assert.deepEqual(seen([[FORM, ' -o form.html', '']]), [], '파일에 받은 것은 가릴 수 없음');
  assert.deepEqual(seen([[FORM, ' | head -c 1500', HEAD], [FORM, '', full]]), []);
  assert.deepEqual(seen([[FORM, ' | head -c 1500', HEAD], ['x', '', '[받음] ' + FORM + ' (900자, 9줄): x']]), []);
  for (const [tail, out] of [[' -I', 'HTTP/2 200 \r\ncontent-type: text/html; charset=utf-8\r\nserver: x\r\n\r\n'], [' -o /dev/null -w \'%{http_code} %{content_type}\'', '200 text/html; charset=utf-8'], [' | head -c 9000', HEAD + '</script></head><body><nav>' + ARTICLE.repeat(20)],
    ['', 'curl: (7) Failed to connect to www.gov.uk port 443\n'], ['', '[받지 못함] ' + FORM + ': HTTP 403']]) assert.deepEqual(seen([[FORM, tail, out]]), [FORM], tail + out.slice(0, 40));
  assert.deepEqual(bodilessPages({}, ''), []);
});

test('웹 도구로 연 쪽과, 기록이 없거나 웹을 열지 못한 인터뷰는 본문을 가리지 않음', () => {
  passes(formDraft('본문을 열어 확인'));
  logged(visit(1, 'w', FORM), [], () => passes(formDraft('본문을 열어 확인')));
  shellLog('codex', [[FORM, '', 'curl: (6) Could not resolve host: www.gov.uk\n']], () => passes(Object.assign(formDraft('curl: (6) Could not resolve host'), { noWeb: '웹 조사 불가: curl: (6) Could not resolve host' })));
});

// 2026-12-28 macOS 의 Codex 세션(222mx): 샌드박스가 /tmp 쓰기를 막았는데, 받은 쪽을 "받은 결과를 기록에서 읽지 못함" 으로 적고 조사를 끝냄
test('받은 것을 저장하지 못한 것과 연결하지 못한 것을 기록에서 가림. 셸과 curl 의 판이 달라도', () => {
  const A = 'https://a.example/how', B = 'https://b.example/x', Q = 'https://www.google.com/search?q=five+six', PASSED = 'curl: (56) Failure writing output to destination, passed 1369 returned 4294967295\n';
  const lost = (why) => '받은 것을 저장하지 못함(' + why + ')', unmade = (why) => '파일에 쓰지 못함(' + why + ')', WRITING = 'curl: (56) Failure writing output to destination', NO_HOST = 'curl: (6) Could not resolve host: b.example', unknown = '받은 결과를 기록에서 읽지 못함';
  const read = (cmd, out) => shellLog('codex', [], (env) => {
    const file = path.join(env.CODEX_HOME, 'sessions', '2026', '12', '29', 'rollout-x-' + env.CODEX_THREAD_ID + '.jsonl');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, [{ type: 'custom_tool_call', call_id: 'c', input: 'const r = await tools.exec_command({cmd:' + JSON.stringify(cmd) + '});' }, { type: 'custom_tool_call_output', call_id: 'c', output: [{ type: 'input_text', text: 'Script completed\nOutput:\n' }, { type: 'input_text', text: out }] }].map((payload) => JSON.stringify({ payload })).join('\n'));
    try { return { pages: openedPages(env, '').map((p) => [p.result, p.answered]), why: unsavedIn(env, '').why, blocked: searchesIn(env).blocked.length > 0 }; } finally { fs.unlinkSync(file); }
  });
  const one = (cmd, out) => read(cmd, out).pages[0], get = (url, to) => 'curl -sSL "' + url + '" -o ' + to;
  for (const [out, why] of [[PASSED, WRITING], ['curl: (23) Failed writing body (0 != 1369)\n', 'curl: (23) Failed writing body (0 != 1369)'], ['curl: (23) Failure writing output to destination\r\n', 'curl: (23) Failure writing output to destination'],
    ['curl.exe : curl: (23) client returned ERROR on write, 0 bytes\r\nAt line:1 char:1\r\n', 'curl: (23) client returned ERROR on write, 0 bytes'], ['curl.exe : curl: (23) client returned ERROR on write of 92 bytes\r\n', 'curl: (23) client returned ERROR on write of 92 bytes'], [JSON.stringify({ output: '\n' + PASSED }), WRITING],
    ['Process exited with code 23\n', 'curl 종료 23']]) assert.deepEqual(one(get(A, '/tmp/x'), out), [lost(why), true], out);
  assert.deepEqual(one('python3 -c "from urllib.request import urlopen; open(\'/tmp/x\', \'wb\').write(urlopen(\'' + A + '\').read())"', "Traceback (most recent call last):\nPermissionError: [Errno 1] Operation not permitted: '/tmp/x'\n"), [unmade("PermissionError: [Errno 1] Operation not permitted: '/tmp/x'"), false]);
  // 셸이 넘겨쓰는 파일을 만들지 못함: curl 은 돌지 않았으므로 응답이 왔다고 하지 않음. macOS 의 zsh 와 bash, PowerShell 5.1 에서 잰 글
  const into = (to) => 'curl -sSL ' + A + ' > ' + to, NONE = 'C:\\bk-none-dir\\x.html', HEREDOC = "zsh:1: can't create temp file for here document: operation not permitted";
  for (const [cmd, line] of [[into('/System/bk-no'), 'zsh:1: operation not permitted: /System/bk-no'], [into('/System/bk-no'), '/bin/bash: /System/bk-no: Operation not permitted'], [into('"$D/a b.html"'), 'bash: line 2: /none/a b.html: No such file or directory'],
    [into('/none/x.html') + '; echo', 'zsh:1: no such file or directory: /none/x.html'], ['f=/none/y; ' + into('"$f"'), 'bash: /none/y: No such file or directory'], [into('/none/x'), 'sh: 1: cannot create /none/x: Directory nonexistent'], [into('"C:\\Windows"'), "out-file : 'C:\\Windows' 경로에 대한 액세스가 거부되었습니다."],
    [into('"' + NONE + '"'), "out-file : '" + NONE + "' 경로의 일부를 찾을 수 없습니다."], ['iwr ' + A + ' -OutFile ' + NONE, "Invoke-WebRequest : Could not find a part of the path '" + NONE + "'."], ["python3 - <<'PY'\nfrom urllib.request import urlopen\nprint(urlopen('" + A + "').read())\nPY", HEREDOC]]) {
    assert.deepEqual(one(cmd, line + '\n'), [unmade(line), false], line);
    assert.deepEqual(one(cmd, JSON.stringify({ exit_code: 1, output: line + '\n' })), [unmade(line), false], 'JSON ' + line);
  }
  // 같은 글이 없는 명령, 실행할 수 없는 스크립트, 다른 명령의 파일에 붙은 것
  for (const [cmd, line] of [[into('/tmp/x') + '; /none/tool', 'zsh:1: no such file or directory: /none/tool'], [into('/tmp/x') + '; ./get.sh', 'bash: ./get.sh: Permission denied'], [into('/tmp/x') + '; echo 1 > /none/y', 'bash: /none/y: No such file or directory'], [into('/tmp/x') + '; cat <<E\n1\nE', HEREDOC],
    [into('/tmp/x') + '; cat /none/y', 'cat: /none/y: No such file or directory'], [into('x.html') + '; gc ' + NONE, "Get-Content : '" + NONE + "' 경로의 일부를 찾을 수 없습니다."]]) assert.deepEqual(one(cmd, line + '\n'), [unknown, false], line);
  // curl 이 낸 것이 있으면 그것이 까닭
  assert.equal(read(into('/none/x') + '; ' + get(B, '/tmp/b'), 'zsh:1: no such file or directory: /none/x\n' + PASSED).why, lost(WRITING));
  // 저장 실패가 아닌 것
  for (const [cmd, out, want] of [['curl -sSL ' + A + ' | head -c 90', '글 curl\ncurl: (23) Failed writing body (0 != 1369)\n', [unknown, true]], [get(A, '/tmp/x'), 'curl: (56) Recv failure: Connection reset by peer\n', ['curl: (56) Recv failure: Connection reset by peer', false]],
    [get(A, '/tmp/x'), 'curl: (6) Could not resolve host: a.example\n', ['curl: (6) Could not resolve host: a.example', false]], [get(A, '/tmp/x'), '', [unknown, true]], ['curl -sL ' + A, '', [unknown, false]], ['curl -sSL ' + A, 'exec_command failed: rejected by user', [unknown, false]],
    ['curl -sSL ' + A, 'zsh: command not found: curl', [unknown, false]]]) assert.deepEqual(one(cmd, out), want, cmd + out);
  // 주소가 여럿: 오류 수가 같으면 차례대로, 다르면 모름
  assert.deepEqual(read(get(A, '/tmp/a') + '; ' + get(B, '/tmp/b'), PASSED + NO_HOST + '\n').pages, [[lost(WRITING), true], [NO_HOST, false]]);
  assert.deepEqual(read(get(A, '/tmp/a') + ' && ' + get(B, '/tmp/b'), PASSED).pages, [A, B].map(() => ['받았는지 모름. 같은 명령이 ' + lost(WRITING), true]));
  assert.deepEqual(read(get(A, '/tmp/a') + ' && ' + get(B, '/tmp/b'), NO_HOST + '\n').pages, [A, B].map(() => [unknown, false]));
  // 저장하지 못한 검색은 쪽에는 없어도 까닭이 남고, 읽은 검색으로 세지 않음
  assert.deepEqual(read(get(Q, '/tmp/s') + '; cat /tmp/s', PASSED + 'cat: /tmp/s: No such file or directory\n'), { pages: [], why: lost(WRITING), blocked: true });
});

test('저장하지 못한 것을 "웹 조사 불가" 로 적으면 fetch 명령과 함께 돌려보내고, 연결하지 못한 것은 지나감', () => {
  const said = (why) => Object.assign(formDraft(why), { noWeb: '웹 조사 불가: ' + why }), WRITING = 'curl: (56) Failure writing output to destination, passed 1369 returned 4294967295', DEAD = 'curl: (6) Could not resolve host: www.gov.uk';
  const back = /- noWeb: 연결 실패가 아니라 받은 것을 저장하지 못함\(curl: [^\n]*데이터는 왔으므로 웹은 열림[^\n]*interview\.mjs" fetch "[^"]*items\.json" "<주소>"/;
  refused(said(WRITING), back);
  for (const runtime of ['codex', 'claude']) {
    shellLog(runtime, [[FORM, ' -o /tmp/x', WRITING + '\n'], ['https://b.example/x', '', DEAD + '\n']], () => refused(said(DEAD), back));
    shellLog(runtime, [[FORM, ' -o /tmp/x', WRITING + '\n'], [FORM, '', '[받지 못함] ' + FORM + ': ' + DEAD + '\n']], () => passes(said(DEAD)));
    shellLog(runtime, [[FORM, ' -o /tmp/x', DEAD + '\n']], () => passes(said(DEAD)));
    shellLog(runtime, [[FORM, ' > /System/bk-no', 'zsh:1: operation not permitted: /System/bk-no\n']], () => refused(said('zsh:1: operation not permitted: /System/bk-no'), /- noWeb: 연결 실패가 아니라 파일에 쓰지 못함\(zsh:1: [^\n]*bk-no\)\. 웹이 열렸는지는 이 오류로 알 수 없음\. 쪽을 [^\n]* fetch /));
  }
});

// ---------- 조사 표의 주소를 정말 열었는가 ----------

// 2026-12-28 Windows Claude 세션(175w)의 항목을 줄여 씀. nintex.com 은 검색 결과에만 나왔는데 "연 주소" 칸에 실리고, 보존 기간(#13)의 근거에 "연 곳: nintex.com" 이 붙음
const ARTICLE_60 = 'https://www.law.go.kr/LSW/lsLinkProc.do?lsNm=근로기준법&joNo=006000&mode=10', SEARCHED = 'https://www.nintex.com/learn/workflow-automation/automate-employee-leave-requests/';
const VISITED = {
  research: [{ items: [1], opened: [ARTICLE_60], result: '제60조 본문을 읽음. [시행 2026. 12. 10.]' }, { items: [3, 13], opened: [SEARCHED], result: '검색 결과 요약만 봄. 1차 자료 아님. 답은 없음' }],
  items: [E(1, { text: '연차 기본 일수 = 15일', url: ARTICLE_60, basis: '제60조 “80퍼센트 이상 출근한 근로자에게 15일의 유급휴가를 주어야 한다.”' }), P(3, { text: '승인은 팀장 1단계로 충분한가?' }),
    I(13, { text: '신청 기록 보존 = 개인정보 보호법의 관련 조항이 정하는 값을 따름', basis: '본문 확인 못 함. 기록 보존 조항 원문에서 확인' })]
};
const withRow = (opened, result) => Object.assign({}, VISITED, { research: [VISITED.research[0], { items: [3, 13], opened: [opened], result }] });
const SEARCH_LOG = [toolRow(1, 'q', 'WebSearch', { query: 'leave request approval workflow' }), resultRow(1, 'q', 'Links: [{"title":"x","url":"' + SEARCHED + '"}]')].concat(
  toolRow(2, 'law', 'Bash', { command: 'curl -sSL "' + ARTICLE_60 + '"' }), resultRow(2, 'law', '제60조(연차 유급휴가) ' + ARTICLE));

test('검색 결과에만 나온 주소를 연 주소로 적으면 여는 명령과 함께 돌려보내고, 끝까지 남으면 연 것으로 싣지 않음', () => logged(SEARCH_LOG, [], () => {
  refused(VISITED, /^고칠 것 1건[^\n]*\n- research 의 2번째 줄: https:\/\/www\.nintex\.com\/[^ ]* 은\(는\) 세션 기록에 연 자취가 없음[^\n]*interview\.mjs" fetch "[^"]*items\.json" "https:\/\/www\.nintex[^"]*" --find [^\n]*opened 에서 빼고/);
  const file = draftFile(VISITED), outs = [1, 2, 3, 4, 5, 6].map(() => once(ROOT, 'ask', file)), sent = outs.find((r) => r.code === 0);
  assert.ok(sent, outs[5].out);
  assert.match(body(sent.out), /^\| 3, 13 \| 연 것 없음 \| 검색 결과 요약만 봄\. [^|]*\(열지 않음: https:\/\/www\.nintex[^|]*\) \|$/m);
  assert.match(body(sent.out), /^\| 1 \| https:\/\/www\.law\.go\.kr\/[^|]* \| 제60조 본문을 읽음[^|(]*\|$/m);
  assert.match(body(sent.out), /조항 원문에서 확인\. 연 곳: 없음 \|/);
  assert.match(body(sent.out), /^- \*\*#3\*\* [^\n]* \[P\]$/m, '연 것이 없으면 조사했다고 적지 않음');
  passes(Object.assign({}, VISITED, { research: VISITED.research.slice(0, 1).concat({ items: [13], opened: [ARTICLE_60], result: '보존 조항 없음' }) }));
}));

test('법 항목의 "연 곳" 에는 정말 열었어도 법과 관계없는 곳을 붙이지 않음', () => logged(SEARCH_LOG.concat(visit(3, 'n', SEARCHED), visit(4, 'm', 'https://www.moel.go.kr/a', 403)), [], () => {
  assert.match(passes(withRow(SEARCHED, '승인 단계의 예를 읽음')), /\| 3, 13 \| https:\/\/www\.nintex[^]*조항 원문에서 확인\. 연 곳: 없음 \|/);
  const alone = withRow('https://www.moel.go.kr/a', 'HTTP 403');
  alone.research[1].items = [13];
  assert.match(passes(alone), /조항 원문에서 확인\. 연 곳: moel\.go\.kr \|/, '그 법 항목만 보고 연 곳은 적음');
}));

const KO = 'https://www.law.go.kr/법령/근로기준법', OK_LINE = (url) => '[받음] ' + url + ' (900자, 9줄): C:\\x\\a.md', NO_LINE = (url) => '[받지 못함] ' + url + ': HTTP 403';
const bash = (command, out) => [toolRow(5, 'b', 'Bash', { command }), resultRow(5, 'b', out)];
const exec = (cmd, out) => [{ payload: { type: 'custom_tool_call', call_id: 'c', input: 'const r = await tools.exec_command({cmd:' + JSON.stringify(cmd) + '});' } }, { payload: { type: 'custom_tool_call_output', call_id: 'c', output: [{ type: 'input_text', text: out }] } }];
// [이름, 기록의 줄, 조사 줄에 적은 주소]
const WAYS = [
  ['WebFetch', visit(5, 'w', encodeURI(KO)), KO], ['WebFetch 로 열려다 404', visit(5, 'w', KO, 404), encodeURI(KO)],
  ['lfm 의 fetch', bash('node lfm/scripts/check.mjs fetch C:/x "' + KO + '"', OK_LINE(KO)), encodeURI(KO)], ['fetch 가 막힘', bash('node interview.mjs fetch items.json "' + KO + '"', NO_LINE(encodeURI(KO))), KO],
  ['셸 curl', bash('curl -sSL "' + KO + '/제60조" | head -c 9000', ARTICLE), encodeURI(KO + '/제60조')], ['셸 curl, 주소를 %XX 로', bash("curl -sSL '" + encodeURI(KO) + "'", ARTICLE), KO + '/'],
  ['괄호가 든 주소', bash('curl -sSL "' + KO + '/(20261210,1)"', ARTICLE), KO + '/(20261210,1)'], ['괄호를 %28 로', bash('curl -sSL "' + KO + '/%2820261210%29"', ARTICLE), KO + '/(20261210)'],
  ['검색어를 따로 준 curl', bash('curl -G https://law.go.kr/LSW/lsLinkProc.do --data-urlencode "lsNm=근로기준법"', ARTICLE), ARTICLE_60], ['curl 이 연결 못 함', bash('curl -sSL ' + KO, 'curl: (7) Failed to connect'), KO],
  ['PowerShell', [toolRow(5, 'b', 'PowerShell', { command: "curl.exe -sSL '" + KO + "'" }), resultRow(5, 'b', ARTICLE)], KO],
  ['Codex 의 curl', exec('curl -sSL "' + KO + '"', ARTICLE), encodeURI(KO)], ['Codex 의 fetch', exec('node interview.mjs fetch items.json "' + KO + '"', OK_LINE(KO)), KO],
  ['Codex 의 옛 셸 도구', [{ payload: { type: 'function_call', call_id: 'c', arguments: JSON.stringify({ cmd: 'curl -sSL "' + encodeURI(KO) + '"' }) } }], KO], ['Codex 의 웹 도구', [{ payload: { type: 'web_search_call', action: { type: 'open_page', url: encodeURI(KO) } } }], KO]
];
function recorded(rows, fn, gave) {
  if (!rows[0].payload) return logged(rows, [], fn, gave);
  const home = fs.mkdtempSync(path.join(ROOT, 'codex-log-')), dir = path.join(home, 'sessions', '2026', '12', '28');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'rollout-x-s1.jsonl'), (gave || exec('node lfm-report.mjs check', GAVE)).concat(rows).map((r) => JSON.stringify(r) + '\n').join(''));
  const had = ENV.CODEX_HOME;
  Object.assign(ENV, { CODEX_HOME: home, CODEX_THREAD_ID: 's1' });
  try { return fn(); } finally { ENV.CODEX_HOME = had; delete ENV.CODEX_THREAD_ID; }
}
const oneRow = (url, result = '답은 없음') => ({ items: [I(1), P(2)], research: [{ items: [2], opened: [url], result }] });

test('도구와 셸로 연 주소는 두 런타임 모두 열린 것으로 세고, 한글 주소의 적는 꼴이 달라도 같음', () => {
  for (const [name, rows, url] of WAYS) recorded(rows, () => {
    const got = /404|막힘|못 함/.test(name) ? '열지 못함' : '답은 없음', r = ask(oneRow(url, got));
    assert.equal(r.code, 0, name + '\n' + r.out);
    assert.ok(r.out.includes('| 2 | ' + decodeURI(url) + ' | ' + got + ' |'), name);
    refused(oneRow('https://other.example/a'), /https:\/\/other\.example\/a 은\(는\) 세션 기록에 연 자취가 없음/);
  });
  logged(SEARCH_LOG, visit(7, 's', KO), () => passes(oneRow(KO)));
});

test('기록 밖에서 연 것도 받음: 받아 둔 쪽, 넘겨받은 조사 파일의 주소, 앞 세션에서 연 것', () => logged(SEARCH_LOG, [], () => {
  const file = draftFile(oneRow(KO)), dir = path.dirname(file);
  assert.equal(run('ask', file).code, 1);
  keep(dir, KO, ARTICLE);
  assert.equal(run('ask', file).code, 0, 'fetch 의 출력이 기록에서 깨져도 받은 쪽이 옆에 있음');
  const handed = path.join(ROOT, 'handed.md'), d = oneRow(KO);
  fs.writeFileSync(handed, '- 근거: [근로기준법](' + encodeURI(KO) + ') 제60조\n');
  d.research[0].opened.push(handed);
  passes(d);
  const moved = draftFile(oneRow(SEARCHED));
  logged(visit(1, 'n', SEARCHED), [], () => assert.equal(run('ask', moved).code, 0));
  assert.equal(run('ask', moved).code, 0, '새 세션의 기록에는 앞에서 연 것이 없음');
}));

test('fetch 는 쪽을 글로 받아 찾은 말의 둘레를 보이고, 받지 못하면 까닭과 종료 1', async () => {
  const server = http.createServer((q, s) => { s.writeHead(q.url === '/no' ? 403 : 200, { 'content-type': 'text/html; charset=utf-8' }); s.end('<html><head><title>x</title><script>var a</script></head><body><p>앞</p><p>' + ARTICLE + '</p></body></html>'); });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const dir = fs.mkdtempSync(path.join(ROOT, 'banker-interview-')), base = 'http://127.0.0.1:' + server.address().port, call = (...args) => new Promise((done) => execFile(process.execPath, [TOOL, 'fetch', path.join(dir, 'items.json'), ...args], { cwd: ROOT, env: ENV, encoding: 'utf8' }, (e, out, err) => done({ code: e ? e.code : 0, out, err })));
  try {
    const ok = await call(base + '/a', '--find', '유급휴가');
    assert.equal(ok.code, 0, ok.out + ok.err);
    assert.match(ok.out, /^\[받음\] http:\/\/127\.0\.0\.1:\d+\/a \(\d+자[^]*사용자는 1년간 80퍼센트/);
    assert.equal(fs.readdirSync(path.join(dir, 'raw')).filter((n) => !n.endsWith('.title')).length, 1, '항목 파일의 폴더에 둠');
    const no = await call(base + '/no');
    assert.equal(no.code, 1);
    assert.match(no.out, /^\[받지 못함\] [^\n]*: HTTP 403\n[^\n]*승인을 한 번 청함/);
    for (const args of [[], ['file:///etc/hosts'], [base + '/a', '--find']]) assert.equal((await call(...args)).code, 2, args.join(' '));
  } finally { server.close(); }
});

test('masters 를 두 번 적었거나 M-n 줄과 failed 를 섞은 파일은 그 까닭을 알림', () => {
  const twice = JSON.stringify(withMasters(MASTERS), null, 2).replace(/\n}$/, ',\n  "masters": []\n}');
  refused(twice, /masters 이\(가\) 파일에 두 번 적혀 있어/);
  passes(withMasters(MASTERS, { confirmed: '파일의 "masters": 는 봤어' }));
  refused(withMasters(MASTERS.concat(FAILED)), /M-n 줄과 failed 를 함께 적지 않음/);
});

test('웹을 열지 못했거나 조사를 끈 인터뷰는 문장 하나로도, ask 는 비워 두고도 지나감', () => {
  for (const noWeb of ['웹 조사 불가: getaddrinfo ENOTFOUND', '웹 도구가 꺼짐', '조사 안 함(`--no-research`)']) {
    for (const masters of [undefined, '전문가 작업 방식 조사 못 함: 웹 조사 불가', { failed: '웹 조사 불가' }]) passes({ items: [I(1), P(2)], noWeb, masters }, ...(/^조사/.test(noWeb) ? ['--no-research'] : []));
  }
});

test('lfm 이 함께 설치돼 있지 않으면 막지 않음', () => {
  const alone = path.join(ROOT, 'alone', 'references', 'interview.mjs');
  fs.mkdirSync(path.dirname(alone), { recursive: true });
  fs.copyFileSync(TOOL, alone);
  for (const name of ['web-log.mjs', 'page-text.mjs', 'session-log.mjs']) fs.copyFileSync(path.join(HERE, name), path.join(path.dirname(alone), name));
  const file = draftFile(withMasters('전문가 작업 방식 조사 못 함: lfm 스킬이 없음'));
  assert.match(onceWith(alone, ROOT, 'ask', file).out, /^꼴은 모두 맞음/);
  const r = onceWith(alone, ROOT, 'ask', file);
  assert.equal(r.code, 0, r.out + r.err);
});

test('조사가 모자라다는 까닭만으로는 지나가지 못함: 연 웹 주소도, 조사 줄도 있어야 함', () => {
  const why = { masters: '전문가 작업 방식 조사 못 함: 시간이 걸림' };
  refused(Object.assign({ items: [P(1, { was: 'E' })], research: [] }, why), /연 웹 주소가 하나도 없음[^]*#1 E 후보인데 조사 줄이 없음/);
});

test('고칠 것이 생기면 앞서 낸 글의 파일을 지움', () => {
  const file = asked(E(1), P(2)), out = file.replace(/\.json$/, '.ask.md');
  assert.ok(fs.existsSync(out));
  save(file, draft(E(1, { url: '' }), P(2)));
  assert.equal(run('ask', file).code, 1);
  assert.ok(!fs.existsSync(out));
});

test('BOM 은 받고, 틀린 JSON 은 줄을, 없는 파일은 경로를 알림', () => {
  assert.equal(ask('\uFEFF' + JSON.stringify(Object.assign({ masters: MASTERS }, draft(E(1), P(2))))).code, 0);
  const bad = ask('{\n "items": [\n  {"n": 1,, }\n]}');
  assert.equal(bad.code, 2);
  assert.match(bad.err, /올바른 JSON 이 아님/);
  assert.equal(run('ask', path.join(ROOT, 'none.json')).code, 2);
  assert.equal(ask({ items: [] }).code, 2);
  assert.equal(ask({ items: ['a'] }).code, 2);
});

test('new 는 빈 새 폴더의 경로를 내고, 틀린 인자는 2 로 끝남', () => {
  const at = run('new').out.trim();
  assert.equal(path.basename(at), 'items.json');
  assert.deepEqual(fs.readdirSync(path.dirname(at)), []);
  fs.rmdirSync(path.dirname(at));
  for (const args of [[], ['go'], ['ask'], ['ask', 'a', 'b'], ['ask', 'a', '--atuo'], ['final', 'a', '--threshold', 'x'], ['final', 'a', '--threshold'], ['new', 'x']]) {
    const r = run(...args);
    assert.equal(r.code, 2, args.join(' '));
    assert.match(r.err, /쓰기: node interview\.mjs/);
  }
  assert.equal(run('--help').code, 0);
});

test('주소를 견줄 꼴: 앵커, 물음표 뒤, 끝의 빗금과 문장 부호, http 와 www, .md 와 .html, GitHub 의 raw 주소를 넘음', () => {
  const same = (...urls) => assert.equal(new Set(urls.map(addressKey)).size, 1, urls.map(addressKey).join('\n'));
  same('https://Docs.example/a/B', 'http://docs.example/a/B/', 'https://www.docs.example/a/B#part', 'https://docs.example/a/B?utm=1', 'https://docs.example/a/B.', 'https://docs.example/a/B.html', 'https://docs.example/a/B.md', 'https://docs.example/a/B/는');
  same('https://github.com/o/r/blob/main/doc/x.md', 'https://raw.githubusercontent.com/o/r/main/doc/x.md', 'https://raw.githubusercontent.com/o/r/refs/heads/main/doc/x.md');
  same('https://ko.example/wiki/%ED%95%9C%EA%B8%80', 'https://ko.example/wiki/한글');
  same('https://s.example/html/?q=gh-ost+cutover%20docs&ia=web', 'https://s.example/html?q=%22gh-ost%22+cutover+docs.');
  assert.notEqual(addressKey('https://s.example/html/?q=gh-ost+cut-over'), addressKey('https://s.example/html/?q=gh-ost+cutover'));
  assert.notEqual(addressKey('https://docs.example/a/b'), addressKey('https://docs.example.jp/a/b'));
  assert.notEqual(addressKey('https://github.com/o/r/blob/main/x.md'), addressKey('https://github.com/o/r/blob/main/x.html'));
});

// 2026-12-28 Windows 세션(210w): 검색 결과의 docs.gitlab.co.jp 를 docs.gitlab.com 으로 바꿔 적음
test('본 주소: 사용자의 말, 검색 결과, 연 쪽과 그 안의 링크만 셈. 결과 파일을 다룬 명령과 검사가 낸 글은 세지 않음', () => {
  const home = fs.mkdtempSync(path.join(ROOT, 'seen-')), JP = 'https://docs.gitlab.co.jp/ee/development/migration_style_guide.html', COM = JP.replace('.co.jp', '.com');
  const uses = (id, name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } }), gave = (id, content) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content }] } });
  const claude = (rows) => { fs.mkdirSync(path.join(home, 'projects', 'p'), { recursive: true }); fs.writeFileSync(path.join(home, 'projects', 'p', 's.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n')); return seenAddresses({ CLAUDE_CONFIG_DIR: home, CLAUDE_CODE_SESSION_ID: 's' }, 'lfm.md', ['See [more](https://raw.example/kept).']); };
  const codex = (rows) => { const day = path.join(home, 'sessions', '2026', '12', '28'); fs.mkdirSync(day, { recursive: true }); fs.writeFileSync(path.join(day, 'rollout-x-s.jsonl'), rows.map((payload) => JSON.stringify({ payload })).join('\n')); return seenAddresses({ CODEX_HOME: home, CODEX_THREAD_ID: 's' }, 'lfm.md'); };
  try {
    const rows = [
      { type: 'user', message: { content: '이 글도 봐 줘 https://user.example/guide' } },
      uses('1', 'WebSearch', { query: 'gitlab' }), gave('1', `Links: [{"title":"t","url":"${JP}"}] www.shown.example/docs/page`),
      uses('2', 'WebFetch', { url: 'https://docs.gitlab.com/development/database/', prompt: 'p' }), gave('2', 'See [style](../deep/links.html) and [root](/development/root/).'),
      uses('8', 'WebFetch', { url: 'http://old.example/moved', prompt: 'p' }), gave('8', 'REDIRECT DETECTED: The URL redirects to a different host.\nRedirect URL: https://new.example/moved/'),
      uses('3', 'Write', { file_path: '/w/lfm.md', content: COM }), gave('3', `wrote ${COM}`),
      uses('4', 'Bash', { command: 'cat /w/lfm.md' }), gave('4', COM),
      uses('5', 'Bash', { command: 'node lfm-report.mjs check /w/other.md' }), gave('5', COM),
      uses('6', 'Bash', { command: 'curl -sSL https://html.duckduckgo.com/html/?q=x' }), gave('6', '<a href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fblog.example%2Fpost%2Done&amp;rut=1">'),
    ];
    const seen = claude(rows);
    assert.equal(seen.has(COM), false);
    assert.equal(seen.near(COM)[0], JP);
    for (const url of ['https://user.example/guide', JP, `${JP}#part`, 'https://docs.gitlab.com/development/database', 'https://docs.gitlab.com/development/deep/links.html', 'https://docs.gitlab.com/development/root', 'https://shown.example/docs/page', 'https://blog.example/post-one', 'https://raw.example/kept', 'https://docs.gitlab.co.jp', 'https://old.example/moved', 'https://new.example/moved']) assert.ok(seen.has(url), url);
    assert.equal(seen.has('https://docs.gitlab.co.jp/ee/development/other.html'), false);
    assert.equal(claude([...rows, uses('7', 'WebSearch', { query: 'no result kept' })]), null, '결과가 기록에 없는 검색이 있으면 가리지 않음');
    assert.equal(seenAddresses({}, 'lfm.md'), null);
    // 2026-12-28 macOS 의 Codex 세션(210mx): cutover 로 검색하고 한계에는 cut-over 로 적음. 파일에 쓰는 글에 든 주소는 본 것이 아님
    const DDG = 'https://html.duckduckgo.com/html/?q=site%3Agithub.com%2Fgithub%2Fgh-ost+cutover+documentation', WRONG = DDG.replace('cutover', 'cut-over');
    const typed = [
      { type: 'custom_tool_call', call_id: 'a', name: 'exec', input: `const r = await tools.exec_command({cmd:"curl -sSL '${DDG}'"});` }, { type: 'custom_tool_call_output', call_id: 'a', output: [{ type: 'input_text', text: 'Script completed' }] },
      { type: 'custom_tool_call', call_id: 'b', name: 'exec', input: `tools.exec_command({cmd:"cat > draft.txt <<'EOF'\\n- ${WRONG}\\n- https://made.example/a\\nEOF\\ncurl https://real.example/b"})` },
      { type: 'item_completed', item: { type: 'CommandExecution', command: ['zsh', '-lc', `cat > draft.txt <<'EOF'\n- ${WRONG}\n- https://made.example/a\nEOF\ncurl https://real.example/b`], aggregated_output: '' } },
      { type: 'item_completed', item: { type: 'CommandExecution', command: ['pwsh', '-c', `@'\nhttps://made.example/a\n'@ | Set-Content draft.txt`], aggregated_output: '' } },
      { type: 'item_completed', item: { type: 'CommandExecution', command: ['zsh', '-lc', "python3 - <<'PY'\nurlopen('https://real.example/c')\nPY"], aggregated_output: '' } },
    ];
    const found = codex(typed);
    assert.deepEqual([DDG, WRONG, 'https://made.example/a', 'https://real.example/b', 'https://real.example/c'].map(found.has), [true, false, false, true, true]);
    assert.deepEqual(found.near(WRONG), [DDG]);
    const shell = [
      { type: 'custom_tool_call', call_id: 'c', name: 'exec', input: 'tools.exec_command({cmd:"node lfm-report.mjs new a"}); tools.exec_command({cmd:"curl https://a.example/one"})' },
      { type: 'item_completed', item: { type: 'CommandExecution', command: ['sh', '-c', 'curl https://b.example/two'], aggregated_output: 'https://b.example/three' } },
      { type: 'custom_tool_call', call_id: 'd', name: 'apply_patch', input: '*** Begin Patch\n+https://made.example/up' }, { type: 'custom_tool_call_output', call_id: 'd', output: 'apply_patch https://made.example/up' },
    ];
    const ran = codex(shell);
    for (const url of ['https://a.example/one', 'https://b.example/two', 'https://b.example/three']) assert.ok(ran.has(url), url);
    assert.equal(ran.has('https://made.example/up'), false);
    assert.equal(codex([...shell, { type: 'web_search_call', action: { type: 'search', query: 'q' } }]), null, 'Codex 의 웹 검색은 결과를 기록에 남기지 않음');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// ---------- 스킬이 받는 인자 ----------

// 2026-12-29: ultra-chain 이 넘긴 --auto --nested 를 new 에 붙이자 종료 2 와 쓰기만 나옴
const freshFolder = (r) => { assert.equal(r.code, 0, r.err); return r.out.trim(); };
const AUTO_DRAFT = draft(E(1), P(2)), AUTO_DONE = draft(E(1), P(2, { decided: '사유는 필수', how: '보수적 가정' }));

test('SKILL.md 의 ARGUMENTS 와 스크립트가 받는 인자가 같고, new 와 ask 와 final 이 모두 받음', () => {
  const flagsIn = (text) => Array.from(new Set(text.match(/--[a-z][a-z-]*/g))).sort();
  const told = flagsIn(/^ARGUMENTS: .*$/m.exec(SKILL)[0]), usage = run('--help').out;
  assert.ok(told.length >= 4, told.join(' '));
  const chained = fs.mkdtempSync(path.join(ROOT, 'run-'));
  fs.writeFileSync(path.join(chained, 'run.json'), '{}');
  assert.deepEqual(flagsIn(/^인자: [^]*?(?=^종료)/m.exec(usage)[0]), told, '쓰기');
  assert.deepEqual(flagsIn(/받는 인자: ([^\n]*?)\n/.exec(run('new', '--none').err)[1]), told, '스크립트');
  for (const flag of told) {
    const words = flag === '--threshold' ? [flag, '5'] : flag === '--chain' ? [flag, chained] : [flag];
    fs.rmSync(path.dirname(freshFolder(run('new', ...words))), { recursive: true, force: true });
    for (const name of ['ask', 'final']) { const r = run(name, draftFile(AUTO_DRAFT), ...words); assert.ok(r.code < 2 && !r.err, name + ' ' + flag + r.err); }
  }
});

test('new 가 받은 인자는 다음 명령에 다시 나오고, 인자를 빼고 부른 ask 와 final 도 이어 씀', () => {
  const r = run('new', '--threshold=50%', '--nested'), file = freshFolder(r);
  assert.match(r.err, /^\[받은 인자\] --threshold 50 --nested\./);
  assert.ok(r.err.includes("' ask '" + file + "' --threshold 50 --nested"), r.err);
  save(file, AUTO_DRAFT);
  const sent = run('ask', file);
  assert.match(body(sent.out), /임계값 50%, 기본 3% 에서 바꿈/);
  assert.match(sent.out, /\n\[다음 차례\] [^\n]* final "[^"\n]*items\.json" --threshold 50 --nested\n/);
  assert.match(finish(file, [E(1), P(2, DONE)]).out, /^\[넘길 글\]\n[^]*임계값 50%/);
  assert.match(run('ask', file, '--threshold', '4').out, /임계값 4%/, '새로 준 값이 앞섬');
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('--auto 를 받은 ask 는 검사를 그대로 하고, 질문을 보내는 대신 final 로 감. 사용자가 답한 뒤에는 이어 쓰지 않음', async () => {
  const { progressOf } = await import(new URL('../../../hooks/reply-check.mjs', import.meta.url));
  const r = run('new', '--auto', '--nested'), file = freshFolder(r);
  assert.match(r.err, /final 의 글까지 냄[^]*\n4\. [^\n]*ask 대신 final 을 --auto 로/);
  save(file, { ...AUTO_DRAFT, research: [] });
  assert.match(run('ask', file).out, /^고칠 것 /, '조사 없는 E 는 --auto 여도 돌려보냄');
  save(file, { ...AUTO_DRAFT, masters: undefined });
  assert.match(run('ask', file).out, /전문가 작업 방식만 모자람|masters/, 'lfm 을 빠뜨린 것도 돌려보냄');
  save(file, AUTO_DRAFT);
  const next = run('ask', file);
  assert.equal(next.code, 1);
  assert.doesNotMatch(next.out, /\[보낼 글\]|\[지금 할 일\]/);
  assert.match(next.out, /\n\[다음 할 일\] #2 에 보수적인 쪽을[^\n]* final "[^"\n]*items\.json" --auto --nested\n$/);
  const log = [{ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'node interview.mjs ask' } }] } }, { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't', content: next.out }] } }];
  assert.match(progressOf(log.map((x) => JSON.stringify(x)).join('\n')).open, / final "[^"]*" --auto --nested$/, '여기서 턴을 끝내면 훅이 막음');
  save(file, AUTO_DONE);
  assert.match(run('final', file).out, /^\[넘길 글\]\n[^]*\n- 판정: 사람 확인 없음/);
  save(file, { ...draft(E(1), P(2, { decided: '사유는 필수', how: '사용자 답변' })), replies: ['사유는 필수로 해'], heard: [{ said: '사유는 필수로 해', items: [2] }] });
  assert.match(run('final', file).out, /\n- 판정: 통과/);
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('--no-research 는 noWeb 에 적으라고 알릴 뿐 조사나 검사를 건너뛰게 하지 않음', () => {
  const r = run('new', '--no-research'), file = freshFolder(r);
  assert.match(r.err, /\n1\. [^\n]*README[^\n]*\n2\. [^\n]*noWeb 에 "조사 안 함\(`--no-research`\)"/);
  assert.doesNotMatch(r.err, /Skill\("banker:lfm"\)|\n3\./);
  save(file, { items: [P(1)] });
  assert.match(run('ask', file).out, /^고칠 것 [^]*--no-research 를 받았으면 noWeb 에/);
  save(file, { items: [E(1), P(2)], research: [], noWeb: '조사 안 함(`--no-research`)' });
  assert.match(run('ask', file).out, /^고칠 것 [^]*#1 /, '연 자리가 없는 E 는 그대로 돌려보냄');
  save(file, { items: [P(1)], noWeb: '조사 안 함(`--no-research`)' });
  assert.equal(run('ask', file).code, 0);
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

// 2026-12-28 Claude Code Windows 세션(72w, 162w, 184w)과 Codex Rocky 8 세션(72r2)
test('--no-research 를 받지 않고 조사하지 않았다고 적으면 돌려보내고, 받으면 지나감', () => {
  for (const noWeb of ['조사 안 함(`--no-research`)', '조사 안 함(ultra-chain --skip=research, 사용자 지정)', '조사하지 않음: 모두 저장소 사실임']) {
    const file = draftFile({ items: [P(1)], noWeb }), back = run('ask', file, '--nested');
    assert.equal(back.code, 1, noWeb);
    assert.match(back.out, /\n- noWeb: 조사하지 않았다고 적었으나 그러라는 지시를 받지 않았음\. [^\n]*웹을 열어[^\n]*"웹 조사 불가: <오류 그대로>"[^\n]*--skip=research 는[^\n]* ask "[^"\n]*items\.json" --no-research --nested\n/, noWeb);
  }
  const said = { items: [P(1)], noWeb: '조사 안 함(`--no-research`)' };
  refused({ ...draft(E(1), P(2)), noWeb: said.noWeb }, /그러라는 지시를 받지 않았음/);
  assert.match(untilSent(draftFile(said)).out, /## 확인하지 못한 것\n[^]*\n- 웹을 열지 못한 까닭: 조사하지 않았다고 적었으나 그러라는 지시를 받지 않았음\n/, '끝내 고치지 않으면 그 사실이 글에 남음');
  const file = draftFile(said);
  assert.equal(run('ask', file).code, 1);
  assert.match(body(run('ask', file, '--no-research').out), /조사 안 함\(`--no-research`\)/, '돌려보낸 글의 명령으로 이어 감');
  const last = finish(file, [P(1, DONE)], { noWeb: said.noWeb });
  assert.equal(last.code, 0, last.out);
});

test('틀린 인자는 까닭과, 그것만 고친 명령을 냄', () => {
  const todo = (...args) => { const r = run(...args); assert.equal(r.code, 2); return r.err.split('\n').slice(-2)[0]; };
  for (const bad of [['--threshold', '100'], ['--threshold=높게'], ['--threshold', ''], ['--threshold']]) {
    assert.match(todo('ask', 'a.json', '--auto', ...bad), /^\[지금 할 일\] [^\n]*기본 3% 로[^\n]*사용자에게 알림: node "[^"\n]+" ask "a\.json" --auto$/, bad.join(' '));
  }
  assert.match(todo('new', '--nested', '--quick'), /^\[지금 할 일\] [^\n]*그것만 빼고[^\n]* new --nested$/);
  assert.match(todo('new', '휴가 신청 화면', '--threshold', '5'), / new --threshold 5$/);
  assert.match(todo('final', '--auto'), / final "<항목 파일>" --auto$/);
});

// ---------- 사용자가 하지 않은 말 ----------

// 2026-12-28 Rocky 8 세션(198r): 확인한 말을 "가정 전부 읽음" 으로 바꿔 쓰고, 지우자 "그대로 되살리라" 는 안내를 따라 replies 에 넣음. 마지막 글은 "확인했다는 말은 없음" 이라고 나감
const SPOKEN = '사유는 선택으로 해. 첫 판에 통계는 필요 없어', WRAP_UP = '가정도 다 읽어 봤어. 틀린 것 없으니 이대로 정리해서 마무리해 줘', MADE = '가정 전부 읽음. 틀린 것 없음(사용자 확인)';
const claudeSaid = (content, more) => ({ type: 'user', message: { content }, ...more }), codexSaid = (text) => ({ payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } });
const TALKS = { claude: [claudeSaid(SPOKEN), claudeSaid([{ type: 'text', text: WRAP_UP }])], codex: [codexSaid('<environment_context>\n가정 전부 읽음\n</environment_context>'), codexSaid(SPOKEN), codexSaid(WRAP_UP)] };
const NO_WEB = { noWeb: '웹 도구가 꺼짐', research: [] };
const talked = (more) => ({ ...draft(I(1), P(2, { ...DONE, how: '사용자 답변', said: '사유는 선택으로 해' }), P(3, { text: '첫 판에 통계를 넣는가?', decided: '넣지 않음', how: '사용자 답변' })), replies: [SPOKEN],
  heard: [{ said: '사유는 선택으로 해', items: [2] }, { said: '첫 판에 통계는 필요 없어', items: [3] }], ...NO_WEB, ...more });
const answeredFile = () => { const file = draftFile({ items: [I(1), P(2), P(3, { text: '첫 판에 통계를 넣는가?' })], ...NO_WEB }); assert.equal(run('ask', file).code, 0); return (d, name = 'final') => resend(file, d, name); };

test('기록에 없는 문장은 사용자의 말로 세지 않고, 되살리라고도 하지 않음. 두 런타임 모두', () => {
  for (const rows of Object.values(TALKS)) {
    const send = answeredFile();
    recorded(rows, () => {
      const back = send(talked({ confirmed: MADE }));
      assert.equal(back.code, 1);
      assert.match(back.out, /사용자가 하지 않은 말이 사용자의 말로 적혀 있음[^\n]*confirmed "가정 전부 읽음\."[^\n]*바꿔 쓰거나 줄이지 말고[^\n]*마지막으로 보낸 글: "가정도 다 읽어 봤어\. 틀린 것 없으니 이대로 정리해서 마무리해 줘"/);
      assert.doesNotMatch(back.out, /heard 에 없는 문장|사라짐/);
      const gone = send(talked());
      assert.equal(gone.code, 0, gone.out);
      assert.match(body(gone.out), /^요구사항 확정[^]*## 가정 \(사용자가 확인함: "틀린 것 없으니 이대로 정리해서 마무리해 줘"\)/, '지우면 기록의 확인을 씀');
      assert.match(body(send(talked({ confirmed: WRAP_UP })).out), /사용자가 확인함: "가정도 다 읽어 봤어\. 틀린 것 없으니/);
    });
  }
});

test('끝까지 고치지 않은 말은 글에 사용자의 말로 실리지 않음', () => recorded(TALKS.claude, () => {
  const send = answeredFile(), wrong = talked({ confirmed: MADE, replies: [SPOKEN + '. 연차는 회계연도로 해'] });
  wrong.items[1].said = '사유는 안 받아도 됨';
  wrong.heard.push({ said: '연차는 회계연도로 해', note: '새 결정' });
  const outs = [1, 2, 3, 4, 5, 6].map((n) => send({ ...wrong, tries: n })), sent = outs.findIndex((r) => r.code === 0), text = body(outs[sent].out);
  assert.ok(sent === 5, sent + outs[5].out);
  assert.match(outs[0].out, /replies "연차는 회계연도로 해", confirmed "가정 전부 읽음\."[^\n]*#2 의 said "사유는 안 받아도 됨"/);
  assert.match(text, /사용자가 확인함: "틀린 것 없으니[^]*## 확인하지 못한 것\n[^]*사용자가 하지 않은 말이/);
  assert.doesNotMatch(text.split('## 확인하지 못한 것')[0], /전부 읽음|회계연도|안 받아도/);
}));

// 2026-12-29 lfm 세션(255w)이 청한 것을 하지 않고 같은 명령만 되풀이하다가 글 없이 끝난 것과 같은 유형
test('고칠 것을 하나도 고치지 않고 다시 부르면 더 묻지 않고 다음 차례로 가고, 고친 자취가 있으면 다시 물음. 두 런타임 모두', () => {
  for (const rows of Object.values(TALKS)) recorded(rows, () => {
    const file = draftFile({ ...draft(...BAD), ...NO_WEB }), outs = [once(ROOT, 'ask', file)];
    tried(file);
    outs.push(once(ROOT, 'ask', file));
    outs.forEach((r) => assert.match(r.out, /^고칠 것 \d+건/));
    const end = [];
    do end.push(once(ROOT, 'ask', file)); while (end[end.length - 1].code === 1 && end.length < 5);
    assert.ok(end.length <= 2, end.length + end[0].out);
    end.forEach((r) => assert.doesNotMatch(r.out, /^고칠 것 /));
    assert.match(body(end[end.length - 1].out), /\n## 확인하지 못한 것\n\n[^]*#2 한 줄에 사실이 여럿/, '못 고친 것은 글에 드러남');
    assert.match(once(ROOT, 'ask', file).out, /^고칠 것 /, '글을 낸 뒤에는 처음부터 셈');
  });
});

test('묻는 도구로 받은 답, 도는 동안 넣은 말, 앞 세션에서 확인한 말은 사용자의 말이고, 훅과 도구의 글은 아님', () => {
  const said = [[{ type: 'attachment', attachment: { type: 'queued_command', prompt: SPOKEN } }],
    [{ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'q', name: 'AskUserQuestion', input: {} }] } }, claudeSaid([{ type: 'tool_result', tool_use_id: 'q', content: '답: "사유"="사유는 선택으로 해", "통계"="첫 판에 통계는 필요 없어"' }]), claudeSaid('응')],
    [claudeSaid('<command-name>/banker:ultra-interview</command-name>\n<command-args>' + SPOKEN + '</command-args>')]];
  for (const rows of said) { const send = answeredFile(); recorded(rows, () => assert.equal(send(talked()).code, 0)); }
  for (const rows of [[claudeSaid(SPOKEN, { isMeta: true })], [claudeSaid([{ type: 'tool_result', tool_use_id: 'x', content: SPOKEN }])], [claudeSaid(SPOKEN, { isSidechain: true })]]) {
    const send = answeredFile();
    recorded(rows.concat(claudeSaid('응')), () => assert.match(send(talked()).out, /사용자가 하지 않은 말이/));
  }
  const send = answeredFile();
  recorded(TALKS.claude, () => assert.equal(send(talked()).code, 0));
  recorded([claudeSaid('이어서 해')], () => assert.equal(send(talked()).code, 0, '새 세션의 기록에는 앞의 답이 없음'));
});

test('기록이 없으면 지운 확인을 되살리라고 하지 않고, replies 에 확인한 말이 있으면 확인으로 셈', () => {
  const send = answeredFile();
  assert.match(send(talked({ confirmed: MADE })).out, /heard 에 없는 문장 1개: "가정 전부 읽음\."/);
  const end = send(talked());
  assert.equal(end.code, 0, end.out);
  assert.match(body(end.out), /가정 \(사용자가 고치지 않음\. 확인했다는 말은 없음\)/);
  assert.match(body(send(talked({ replies: [SPOKEN, '틀린 것 없어'], heard: talked().heard.concat({ said: '틀린 것 없어', note: '마무리' }) })).out), /사용자가 확인함: "틀린 것 없어"/);
  assert.doesNotMatch(body(send(talked({ replies: [SPOKEN, '틀린 것 없으면 넘어가'], heard: talked().heard.concat({ said: '틀린 것 없으면 넘어가', note: '맡김' }) })).out), /사용자가 확인함/);
});

// ---------- 법이 정한 것을 "법에 없음" 이라 하지 않음 ----------

const LAW_URL = (name, jo) => 'https://www.law.go.kr/LSW/lsLinkProc.do?lsNm=' + encodeURIComponent(name) + (jo ? '&joNo=' + jo : '') + '&mode=10';
const KEEPING = '제42조(계약 서류의 보존) 사용자는 근로자 명부와 대통령령으로 정하는 근로계약에 관한 중요한 서류를 3년간 보존하여야 한다.', DAY_OFF = '제55조(휴일)\n② 사용자는 근로자에게 대통령령으로 정하는 휴일을 유급으로 보장하여야 한다.';
const PERIOD = { text: '휴가 신청 기록의 보관 기간은?', notLaw: '제42조는 계약 서류만 정해 사내 정책으로 봄' };
function lawAsk(item, rows, pages = {}, more = []) {
  const file = draftFile({ items: [I(1), P(2, item)].concat(more), research: rows.map(([url, result]) => ({ items: [2].concat(more.map((i) => i.n)), opened: [url], result })) });
  Object.entries(pages).forEach(([url, text]) => keep(path.dirname(file), url, text));
  return run('ask', file);
}

test('읽은 조문이 하위 법령에 맡겼으면 그것을 열거나 확인하지 못했다고 적어야 "법에 없음" 이 됨', () => {
  const act = LAW_URL('근로기준법'), read = '제42조는 계약 서류를 3년 보존. 휴가 기록은 명시 없음', back = lawAsk(PERIOD, [[act, read]], { [act]: KEEPING });
  assert.equal(back.code, 1);
  assert.match(back.out, /#2 읽은 조문이 "보존" 을\(를\) 하위 법령에 맡김: “제42조[^\n]*근로기준법 시행령 에서[^\n]*fetch "[^"]*items\.json" "https:\/\/www\.law\.go\.kr\/LSW\/lsLinkProc\.do\?lsNm=[^"]*&mode=10" --find "보존"/);
  const opened = lawAsk(PERIOD, [[act, read], [LAW_URL('근로기준법 시행령'), '제22조의 보존 대상 서류를 읽음']], { [act]: KEEPING });
  assert.equal(opened.code, 0, opened.out);
  for (const admitted of ['하위 법령을 확인하지 못함', '시행령은 본문 확인 못 함']) assert.equal(lawAsk(PERIOD, [[act, read + '. ' + admitted]], { [act]: KEEPING }).code, 0);
  assert.equal(lawAsk(PERIOD, [[act, read]], { [act]: '제42조(계약 서류의 보존) 사용자는 서류를 3년간 보존하여야 한다.' }).code, 0, '맡기지 않은 조문');
  const rule = LAW_URL('산업안전보건법 시행령'), ministry = lawAsk(PERIOD, [[rule, '보존을 읽음']], { [rule]: '제1조 고용노동부령으로 정하는 서류를 보존한다.' });
  assert.match(ministry.out, /산업안전보건법 시행규칙 에서/);
});

test('공휴일을 뺄지는 사람이 고르므로, 어느 날이 공휴일인지를 다른 줄에 적었으면 지남', () => {
  const act = LAW_URL('근로기준법', '005500'), item = { text: '공휴일을 휴가 일수에서 빼는가?', notLaw: '뺄지는 회사가 고름' };
  assert.match(lawAsk(item, [[act, '제55조를 읽음']], { [act]: DAY_OFF }).out, /"휴일" 을\(를\) 하위 법령에 맡김/);
  const day = I(3, { text: '공휴일 = 근로기준법의 휴일 규칙이 정하는 값을 따름', basis: '본문 확인 못 함. 시행령에서 확인' });
  const split = lawAsk(item, [[act, '제55조를 읽음']], { [act]: DAY_OFF }, [day]);
  assert.equal(split.code, 0, split.out);
});

test('확인하지 못했다는 말은 법이 정하지 않는 까닭이 아니고, 무관한 조문의 줄에 번호만 더한 것은 조사가 아님', () => {
  for (const notLaw of ['보존 기간은 운영 선택이며 근거 조문을 확인하지 못함', '법에서 정하는지 확인 못 함', '근거를 찾지 못했음']) {
    refused(draft(E(1), P(2, { ...PERIOD, notLaw })), /#2 notLaw 의 "[^"]*": 확인하지 못했다는 것은 법이 정하지 않는다는 까닭이 아님/);
  }
  const leave = LAW_URL('근로기준법', '006000'), text = '제60조(연차 유급휴가) ' + ARTICLE;
  assert.match(lawAsk(PERIOD, [[leave, '제60조 본문을 읽음']]).out, /#2 이 번호에 이은 research 줄에 "보관" 에 관해 읽은 것이 없음/);
  assert.match(lawAsk(PERIOD, [[leave, '보존 기간은 조문에 없음']], { [leave]: text }).out, /번호만 더하는 것은 조사가 아님/, '받은 조문이 다른 것을 정함');
  const whole = [1, 2, 3, 4, 5, 6].map((n) => '제' + n + '조(가) 나').join('\n');
  assert.equal(lawAsk(PERIOD, [[leave, '보존 기간은 법 전체에 없음']], { [leave]: whole }).code, 0);
});

test('하위 법령을 확인하지 못한 채 정한 항목은 마지막 글에 그 사실이 남음', () => {
  const file = asked(I(1), P(2, { text: '휴가 신청 기록은 누가 보는가?' })), act = LAW_URL('근로기준법');
  keep(path.dirname(file), act, KEEPING);
  const done = { items: [I(1), P(2, { ...PERIOD, decided: '3년 보관', how: '추천' })], research: [{ items: [2], opened: [act], result: '제42조를 읽음. 하위 법령을 확인하지 못함' }], confirmed: '틀린 것 없어' };
  assert.match(body(resend(file, done, 'final').out), /\| 3년 보관 \| 추천 \(하위 법령은 확인하지 못함\) \|[^]*## 구현 전에 확인할 것\n\n- #2: 하위 법령을 확인하지 못함\n/);
});

// ---------- 조문을 읽지 못한 보관 기간 ----------

// 2026-12-28 Rocky 8 세션(212r): 제21조를 joNo=021000(제210조)으로 열어 제목만 받고, 보관 기간을 사용자에게 물은 뒤 "3년 보관" 을 추천으로 정함
const WRONG_NO = 'https://www.law.go.kr/LSW/lsLinkProc.do?lsNm=개인정보보호법&joNo=021000&mode=10';
const KEEP_ASK = { text: '신청 기록의 보관 기간은 얼마로 할지?', notLaw: '제21조를 열었으나 본문을 받지 못함. 사내 기록 정책으로 고르는 일이라 보고 사람에게 물음' };
const termDraft = (item, result = '조문 본문을 받지 못함(사이트 제목만 옴). 보관 기간은 확인 못 함', opened = [WRONG_NO]) => ({ items: [I(1), P(2, item)], research: [{ items: [2], opened, result }] });
/** 고치지 않고 글이 나올 때까지 다시 실행함 */
function untilSent(file, name = 'ask', ...more) {
  for (let i = 0; i < 6; i++) { const r = once(ROOT, name, file, ...more); if (r.code === 0) return r; }
  return assert.fail('글이 나오지 않음');
}

test('조문을 받지 못한 보관 기간은 조 번호의 잘못과 찾는 길을 알려 돌려보냄', () => {
  for (const notLaw of [KEEP_ASK.notLaw, '사내 기록 정책으로 고름', '정하는 조문을 아직 열지 않았음']) {
    refused(termDraft({ ...KEEP_ASK, notLaw }), /#2 [^\n]*조문을 받아 읽은 것이 없어[^\n]*joNo=021000 은 제210조임\. 제21조면 joNo=002100 로 엶\.[^\n]*fetch "[^"]*" "[^"]*lsNm=개인정보보호법&mode=10" --find "보존"[^\n]*서류 보존 조문이 따로/);
  }
  const act = LAW_URL('근로기준법', '006000'), file = draftFile(termDraft(KEEP_ASK, '제60조는 휴가의 조문임. 보존 기간의 조문은 확인 못 함', [act]));
  keep(path.dirname(file), act, '[시행 2026. 1. 1.] 제60조(연차 유급휴가) 사용자는 유급휴가를 주어야 한다.');
  const out = runIn(ROOT, 'ask', file).out;
  assert.match(out, /#2 [^\n]*조문을 받아 읽은 것이 없어[^\n]*서류 보존 조문이 따로/);
  assert.doesNotMatch(out, /joNo=006000 은/, '제대로 온 조문에는 조 번호의 잘못을 말하지 않음');
});

test('끝내 읽지 못한 보관 기간은 묻지 않고 법을 따르는 가정으로 옮겨 내고, 다음 차례에 추천으로 정해도 그대로 둠', () => {
  const file = draftFile(termDraft(KEEP_ASK)), sent = untilSent(file), row = /^\| 2 \| 신청 기록의 보관 기간 = 법령이 정하는 값을 따름\(정한 법이 없으면 사람이 정함\) \| I \| 본문 확인 못 함\. 연 자리에서 그 조문을 읽지 못해 묻지 않고 가정으로 옮김\.[^\n]*연 곳: law\.go\.kr[^\n]*\|$/m;
  assert.match(body(sent.out), row);
  assert.doesNotMatch(body(sent.out), /\*\*#2\*\*|확인하지 못한 것|\(확인 못 함\)/);
  assert.match(sent.out, /\[보낼 글 끝\]\n\[알림\] #2: 법이 정하는 기간인데/);
  const next = (item, more) => { save(file, { ...termDraft({ ...KEEP_ASK, ...item }), replies: ['틀린 것 없어'], heard: [{ said: '틀린 것 없어', note: '마무리' }], confirmed: '틀린 것 없어', ...more }); return runIn(ROOT, 'final', file); };
  const closed = next({ decided: '3년 보관. 법무 확인 후 조정', how: '추천' });
  assert.equal(closed.code, 0, closed.out);
  assert.match(body(closed.out), /\| I \| [^\n]*적혀 있던 "3년 보관\. 법무 확인 후 조정" 은\(는\) 법을 보고 정한 값이 아니라 쓰지 않음/);
  assert.match(body(closed.out), /## 정한 것\n\n없음\n[^]*본문 확인 못 한 법 1: #2[^]*## 구현 전에 확인할 것\n\n- #2: 법의 본문을 확인하지 못함/);
  const said = next({ decided: '3년 보관', how: '사용자 답변', said: '보관은 3년으로 해' }, { replies: ['보관은 3년으로 해. 틀린 것 없어'], heard: [{ said: '보관은 3년으로 해', items: [2] }, { said: '틀린 것 없어', note: '마무리' }] });
  assert.match(body(said.out), /^\| 2 \| [^\n]* \| 3년 보관 \| 사용자 답변/m, '사용자가 정한 값');
});

test('사람이 고를 것과, 조문을 읽고 법이 정하지 않는다고 본 것은 옮기지 않음', () => {
  const stays = (d) => { const r = untilSent(draftFile(d)); assert.match(body(r.out), /^- \*\*#2\*\* /m, r.out); assert.doesNotMatch(r.out, /\[알림\]/); };
  for (const text of ['지난 신청을 며칠 동안 화면에 보여 준 뒤 삭제할지?', '휴지통의 보관 기간은 며칠로 할지?', '기록의 보관 기간과 삭제 담당자는?', '사유 입력이 필수인가?']) stays(termDraft({ text, notLaw: '회사가 고름' }));
  const act = LAW_URL('근로기준법', '004200'), read = termDraft(PERIOD, '제42조를 읽음. 보존 대상에 휴가 신청 기록이 없음', [act]), file = draftFile(read);
  keep(path.dirname(file), act, '제42조(계약 서류의 보존) 사용자는 서류를 3년간 보존하여야 한다.');
  assert.match(body(runIn(ROOT, 'ask', file).out), /^- \*\*#2\*\* /m);
  const partly = draftFile(termDraft(PERIOD, '제42조를 읽음. 보존 기간은 있으나 휴가 기록은 없음. 하위 법령을 확인하지 못함', [act]));
  keep(path.dirname(partly), act, KEEPING);
  assert.equal(runIn(ROOT, 'ask', partly).code, 0);
});

// 2026-12-28 Rocky 8(228r), Windows(228w) 세션: 제60조만 lfm 과 curl 로 열고 결과에 "보관 기간이 없음" 이라 적어, 근로기준법 제42조와 시행령 제22조가 정한 기간을 사용자에게 물음
const LEAVE_LAW = LAW_URL('근로기준법', '006000'), LEAVE_TEXT = '[시행 2026. 12. 10.]\n제60조(연차 유급휴가) ① 사용자는 1년간 80퍼센트 이상 출근한 근로자에게 15일의 유급휴가를 주어야 한다. <개정 2012.2.1>\n② 사용자는 계속하여 근로한 기간이 1년 미만인 근로자 또는 1년간 80퍼센트 미만 출근한 근로자에게 1개월 개근 시 1일의 유급휴가를 주어야 한다. <개정 2012.2.1>\n③ 삭제 <2017.11.28>';
const HOW_LONG = { text: '휴가 신청 기록은 얼마 동안 보관할까?', notLaw: '기록 보관 기간은 제60조가 정하지 않고 회사 정책으로 정함(다른 조문은 확인하지 않음)' }, NOT_HERE = '제60조에는 공휴일 처리와 기록 보관 기간이 없음. 제61조와 기록 보관 조항은 열지 않음';
const GET_LAW = /#2 [^\n]*조문을 받아 읽은 것이 없어[^\n]*어느 조인지 모르면 법 전체에서 찾음: node "[^"]*interview\.mjs" fetch "[^"]*items\.json" "https:\/\/www\.law\.go\.kr\/LSW\/lsLinkProc\.do\?lsNm=[^"&]*&mode=10" --find "보존"/;

test('다른 조문만 연 줄에 "보관 기간이 없음" 이라고 적은 것은 읽은 것이 아님. 법 전체를 받는 명령을 주고, 끝까지 그대로면 묻지 않음', () => {
  for (const pages of [{}, { [LEAVE_LAW]: LEAVE_TEXT }]) {
    const file = draftFile(termDraft(HOW_LONG, NOT_HERE, [LEAVE_LAW]));
    Object.entries(pages).forEach(([url, text]) => keep(path.dirname(file), url, text));
    const back = once(ROOT, 'ask', file);
    assert.equal(back.code, 1, back.out);
    assert.match(back.out, GET_LAW);
    assert.doesNotMatch(back.out, /그 조가 없음|joNo=006000 은/, 'lfm 이나 curl 로 연 정상 주소');
    const sent = untilSent(file);
    assert.match(body(sent.out), /^\| 2 \| "휴가 신청 기록은 얼마 동안 보관할까" = 법령이 정하는 값을 따름\(정한 법이 없으면 사람이 정함\) \| I \| 본문 확인 못 함\. /m);
    assert.doesNotMatch(body(sent.out), /\*\*#2\*\*/);
  }
});

test('까닭을 아직 적지 않은 보관 기간에는 읽은 줄에 번호를 더하라고 하지 않고 받을 명령을 바로 줌. 값을 적은 가정도 같음', () => {
  const d = termDraft({ text: HOW_LONG.text }, '제60조 본문을 읽음', [LEAVE_LAW]);
  d.research[0].items = [1];
  const out = ask(d).out;
  assert.match(out, GET_LAW);
  assert.match(out, /이 줄을 이렇게 바꿈: \{"n":2,/);
  assert.doesNotMatch(out, /번째 줄\)의 items 에/);
  refused(termDraft(HOW_LONG, NOT_HERE, ['https://casenote.kr/' + encodeURI('법령/근로기준법/제42조')]), GET_LAW);
  const value = { items: [P(1), I(2, { text: '휴가 신청 기록의 보관 기간 = 5년', basis: '사내 관행', notLaw: '제60조에 없음' })], research: [{ items: [2], opened: [LEAVE_LAW], result: NOT_HERE }] };
  refused(value, GET_LAW);
});

test('법 전체를 받아 읽으면 하위 법령까지 잇고, 다 읽은 뒤에는 사람에게 물을 수 있음', () => {
  const act = LAW_URL('근로기준법'), decree = LAW_URL('근로기준법 시행령'), read = [act, '제42조가 서류를 3년 보존하라고 함'];
  assert.match(lawAsk(PERIOD, [read], { [act]: LEAVE_TEXT + '\n' + KEEPING }).out, /"보존" 을\(를\) 하위 법령에 맡김[^\n]*시행령 에서/);
  const both = lawAsk(PERIOD, [read, [decree, '제22조의 보존 대상 서류를 읽음']], { [act]: KEEPING, [decree]: '제22조(보존 대상 서류 등) ① 6. 휴가에 관한 서류' });
  assert.equal(both.code, 0, both.out);
  passes({ items: [I(1), P(2, { ...PERIOD, notLaw: '회사가 정할 일로 봄' })], noWeb: '웹 조사 불가: 연결 시간 초과' });
});

// 2026-12-29 Rocky 8 세션(251r): "보존 기간은 몇 년인지" 가 걸리자 번호를 바꾸고 "제42조의 3년 보존 대상으로 볼지" 로 다시 물어, 시행령 제22조가 정하는 것을 법에 없다고 적음
const DECREE = '제22조(보존 대상 서류 등) ①법 제42조에서 "대통령령으로 정하는 근로계약에 관한 중요한 서류"란 다음 각 호의 서류를 말한다. <개정 2021.3.30>\n\n 1. 근로계약서\n\n 6. 휴가에 관한 서류\n\n 7. 삭제 <2014.12.9>\n\n제27조(임금대장) 1. 법 제43조제1항 단서에 따른 금액';
test('보존을 묻는 문장을 바꿔도 법 검사를 이어 받고, 받아 둔 시행령이 정하면 옮길 줄을 보임', () => {
  const act = LAW_URL('근로기준법'), decree = LAW_URL('근로기준법 시행령'), read = [act, '제42조는 계약 서류를 3년 보존. 휴가 기록은 명시 없음'];
  const again = { text: '신청서 기록을 근로기준법 제42조의 3년 보존 대상으로 볼지?', notLaw: '법이 휴가 기록을 정하지 않아 회사가 고름' }, about = [3, 4, 5].map((n) => P(n, { text: '휴가 화면의 ' + n + '번째 색은?' }));
  const closed = lawAsk(again, [read], { [act]: KEEPING }, about);
  assert.equal(closed.code, 1, closed.out);
  assert.match(closed.out, /#2 읽은 조문이 "보존" 을\(를\) 하위 법령에 맡김[^\n]*근로기준법 시행령 에서 그 대목을 읽음: node [^\n]*--find "보존"/);
  // 시행령을 다른 말로 열어 둔 때: 받아 둔 글에서 그 조와 호를 찾음
  const other = [decree, '제30조의 휴일을 읽음'], shown = lawAsk(again, [read, other], { [act]: KEEPING, [decree]: DECREE }, about);
  assert.equal(shown.code, 1, shown.out);
  assert.match(shown.out, /#2 "법이 정하지 않음" 이 아님\. 제42조 이\(가\) 맡긴 것을 받아 둔 근로기준법 시행령 제22조 이\(가\) 정함: “휴가에 관한 서류”/);
  const row = JSON.parse(/바꾸고 묻지 않음: (\{.*?\})\. 들지 않으면/.exec(shown.out)[1]);
  assert.deepEqual([row.kind, row.text, row.url], ['E', '신청서 기록의 보존 기간 = 3년', act]);
  const moved = lawAsk(row, [read, other], { [act]: KEEPING, [decree]: DECREE }, about);
  assert.doesNotMatch(moved.out, /법이 정하지 않음|하위 법령에 맡김/, '보인 줄은 그대로 지남');
  const told = lawAsk(again, [read, [decree, '제22조의 “휴가에 관한 서류” 는 이 기록이 아님. 화면의 임시 저장본임']], { [act]: KEEPING, [decree]: DECREE }, about);
  assert.equal(told.code, 0, told.out);
});

// 2026-12-30 Rocky 8 세션(268r): 시행령 제22조①6호를 읽어 적고도 "해당하는지는 사내 정책 판단" 이라며 몇 년 보관할지 묻고,
// 시행령에서 "보존" 만 찾아 보고 "그 휴일을 정한 대목은 찾지 못함" 이라며 공휴일을 뺄지 물음. 법의 글은 그 세션과 229mx 세션이 받은 것
const ACT = LAW_URL('근로기준법'), RULES = LAW_URL('근로기준법 시행령');
const ACT_TEXT = ['[시행 2026. 12. 10.] [법률 제21784호, 2026. 6. 9., 일부개정]', '제41조(근로자의 명부) ① 사용자는 각 사업장별로 근로자 명부를 작성하여야 한다.', KEEPING, '제43조(임금 지급) ① 임금은 통화(通貨)로 직접 근로자에게 그 전액을 지급하여야 한다.', '제44조(가) 나', '제45조(가) 나',
  '제55조(휴일) ① 사용자는 근로자에게 1주에 평균 1회 이상의 유급휴일을 보장하여야 한다. <개정 2018.3.20>\n\n ② 사용자는 근로자에게 대통령령으로 정하는 휴일을 유급으로 보장하여야 한다. 다만, 근로자대표와 서면으로 합의한 경우 특정한 근로일로 대체할 수 있다. <신설 2018.3.20>', LEAVE_TEXT.split('\n').slice(1).join('\n\n ')].join('\n\n');
const REST = '② 법 제55조제2항 본문에서 "대통령령으로 정하는 휴일"이란 「관공서의 공휴일에 관한 규정」 제2조 각 호(제1호는 제외한다)에 따른 공휴일 및 같은 영 제3조에 따른 대체공휴일을 말한다. <신설 2018.6.29>';
const RULES_TEXT = ['[시행 2026. 12. 10.]', '제21조(근로자 명부 작성의 예외) 사용기간이 30일 미만인 일용근로자에 대하여는 근로자 명부를 작성하지 아니할 수 있다.', DECREE, '제27조의2(임금명세서의 기재사항) 나', '제28조(가) 나', '제29조(가) 나\n 8. 연장근로, 야간근로 또는 휴일근로를 시킨 경우에는 그 시간수', '제30조(휴일) ① 법 제55조제1항에 따른 유급휴일은 1주 동안의 소정근로일을 개근한 자에게 주어야 한다. <개정 2018.6.29>\n\n ' + REST].join('\n\n');
const NOT_FOUND = "근로기준법 전문: '공휴일' 낱말 없음. 제55조②는 '대통령령으로 정하는 휴일' 을 유급 보장하라고만 하고, 시행령 전문에서 그 휴일을 정한 대목과 연차 일수 계산에서 공휴일을 빼는 규정은 찾지 못함";
const SAID_22 = "시행령 제22조①6호 '휴가에 관한 서류' 를 법 제42조의 중요 서류로 적시. 법 제42조는 3년간 보존";
const ROW_24 = { text: '휴가 신청과 승인 기록을 몇 년 보관할 것인가?', notLaw: "시행령 제22조①6호가 '휴가에 관한 서류' 를 법 제42조의 3년 보존 대상으로 적시함. 신청·승인 기록이 그 서류에 해당하는지와 그 이상의 보관 기간은 사내 정책 판단" };
const ROW_15 = { text: '신청 일수에서 공휴일을 뺄 것인가?', notLaw: "근로기준법 전문에 '공휴일' 낱말 없음. 공휴일 제외는 사내 취업규칙의 운영 선택" };
const LIST_16 = { text: '공휴일 목록은 어디서 가져오는가(수기 관리, 외부 제공, 사내 관리자 화면)?', notLaw: '목록의 출처는 운영 선택' };
const BOTH = { [ACT]: ACT_TEXT, [RULES]: RULES_TEXT };
const actDraft = (rows, research) => ({ items: [I(1)].concat(rows.map(([n, item]) => P(n, item))), research: research.map(([items, opened, result]) => ({ items, opened, result })) });
/** 돌려보낸 글에서 #n 에 바꿔 적으라는 줄 */
const answersIn = (out, n) => JSON.parse('[' + new RegExp('^- (?:#\\d+, )*#' + n + '(?:, #\\d+)* "법이 정하지 않음" 이 아님[^\\n]*묻지 않음: (\\{.*?\\})\\. 들지 않으면', 'm').exec(out)[1] + ']');
function putRows(d, rows) {
  const next = JSON.parse(JSON.stringify(d));
  rows.forEach((row) => { const at = next.items.findIndex((i) => i.n === row.n); if (at < 0) next.items.push(row); else next.items[at] = row; });
  return next;
}

test('읽은 조문이 보관 기간의 대상과 값을 정했으면 "드는지는 사내 판단" 이라고 적어도 묻지 않고, 바꿔 적을 줄을 보임', () => {
  const d = actDraft([[24, ROW_24]], [[[1], [ACT], '제42조를 읽음'], [[24], [RULES], SAID_22]]), file = withPages(d, BOTH), back = once(ROOT, 'ask', file);
  assert.equal(back.code, 1, back.out);
  const [row] = answersIn(back.out, 24);
  assert.deepEqual([row.n, row.kind, row.text, row.url], [24, 'E', '휴가 신청과 승인 기록의 보존 기간 = 3년', RULES], '이 번호의 조사 줄이 연 주소를 씀');
  assert.match(row.basis, /^제42조 “사용자는 근로자 명부와 [^”]*3년간 보존하여야 한다\.” 근로기준법 시행령 제22조 “휴가에 관한 서류”$/);
  save(file, putRows(d, [row]));
  const sent = runIn(ROOT, 'ask', file);
  assert.equal(sent.code, 0, sent.out);
  assert.match(body(sent.out), /^\| 24 \| 휴가 신청과 승인 기록의 보존 기간 = 3년 \| E \|/m);
  assert.doesNotMatch(body(sent.out), /\*\*#24\*\*|확인하지 못한 것/);
});

test('끝까지 고치지 않으면 스크립트가 그 조문의 가정으로 바꿔 내고, 다음 턴에 추천으로 정해도 같음. 사용자가 정한 값은 그대로 둠', () => {
  const d = actDraft([[24, ROW_24], [15, ROW_15]], [[[1, 15], [ACT, RULES], NOT_FOUND], [[24], [RULES], SAID_22]]), file = withPages(d, BOTH), sent = untilSent(file);
  assert.match(body(sent.out), /^\| 24 \| 휴가 신청과 승인 기록의 보존 기간 = 3년 \| E \|[^]*^\| 15 \| 공휴일은 연차에서 차감하지 않음[^|]*\| E \|/m);
  assert.doesNotMatch(body(sent.out), /\*\*#(?:24|15)\*\*|확인하지 못한 것/);
  assert.match(body(sent.out), /규정은 찾지 못함 \(받아 둔 글에 이 문장이 있음: “② 법 제55조제2항 본문에서 /, '고치지 않은 틀린 조사 결과에는 그 문장을 붙임');
  assert.deepEqual(noted(sent.out).map((i) => [i.n, i.kind]), [[24, 'E'], [15, 'E']]);
  const talk = { replies: ['틀린 것 없어'], heard: [{ said: '틀린 것 없어', note: '마무리' }], confirmed: '틀린 것 없어' }, next = JSON.parse(JSON.stringify(d));
  Object.assign(next.items[1], { decided: '5년', how: '추천' });
  save(file, { ...next, ...talk });
  const closed = runIn(ROOT, 'final', file);
  assert.equal(closed.code, 0, closed.out);
  assert.match(body(closed.out), /보존 기간 = 3년 \| E \|/);
  Object.assign(next.items[1], { decided: '5년', how: '사용자 답변', said: '기록은 5년 보관해' });
  save(file, { ...next, ...talk, replies: ['기록은 5년 보관해. 틀린 것 없어'], heard: [{ said: '기록은 5년 보관해', items: [24] }].concat(talk.heard) });
  assert.match(body(runIn(ROOT, 'final', file).out), /^\| 24 \| [^\n]* \| 5년 \| 사용자 답변/m);
});

test('공휴일을 뺄지는 시행령의 그 항까지 따라가, 찾지 못했다는 말 대신 그 구절과 바꿔 적을 줄을 보임', () => {
  const d = actDraft([[15, ROW_15], [16, LIST_16]], [[[1, 15, 16], [ACT, RULES], NOT_FOUND]]), file = withPages(d, BOTH), back = once(ROOT, 'ask', file).out, [row] = answersIn(back, 15);
  assert.deepEqual([row.n, row.kind, row.text], [15, 'E', '공휴일은 연차에서 차감하지 않음(유급휴일이라 그날에는 연차를 쓰지 않음)']);
  assert.ok(row.basis.includes('제55조 “② 사용자는 근로자에게 대통령령으로 정하는 휴일을 유급으로') && row.basis.includes('근로기준법 시행령 제30조 “' + REST), row.basis);
  assert.match(back, /찾지 못했다고 적은 말이 있으면 고침/);
  assert.match(back, /- #16 받아 둔 조문에 "휴일" 을\(를\) 말하는 문장이 있음: “② 법 제55조제2항/, '같은 조사 줄의 틀린 말도 함께 알림');
  const next = putRows(d, [row]);
  next.research[0].result = '근로기준법 제55조②가 유급으로 보장하라는 휴일을 시행령 제30조②가 「관공서의 공휴일에 관한 규정」의 공휴일과 대체공휴일로 정함';
  save(file, next);
  const sent = runIn(ROOT, 'ask', file);
  assert.equal(sent.code, 0, sent.out);
  assert.match(body(sent.out), /^- \*\*#16\*\* 공휴일 목록은 어디서/m, '목록의 출처는 사람이 고름');
  assert.doesNotMatch(body(sent.out), /\*\*#15\*\*/);
});

test('주말과 공휴일을 함께 물으면 공휴일만 새 번호의 가정으로 옮기고 주말은 그대로 물음', () => {
  for (const [text, left] of [['주말과 공휴일은 신청 일수에서 뺄 것인가?', '주말은 신청 일수에서 뺄 것인가?'], ['공휴일과 주말을 휴가 일수에서 어떻게 뺄까?', '주말을 휴가 일수에서 어떻게 뺄까?'], ['주말·공휴일 및 회사 휴무일을 신청 일수에서 어떻게 처리할까?', '주말 및 회사 휴무일을 신청 일수에서 어떻게 처리할까?']]) {
    const d = actDraft([[4, { text, notLaw: '회사가 고름' }]], [[[4], [ACT, RULES], '두 글을 읽음']]), file = withPages(d, BOTH), rows = answersIn(once(ROOT, 'ask', file).out, 4);
    assert.deepEqual(rows.map((r) => [r.n, r.kind, r.kind === 'P' ? r.text : '']), [[4, 'P', left], [5, 'E', '']]);
    const next = putRows(d, rows);
    next.research[0].items.push(5);
    save(file, next);
    const sent = runIn(ROOT, 'ask', file);
    assert.equal(sent.code, 0, sent.out);
    const kept = body(untilSent(withPages(d, BOTH)).out);
    for (const out of [body(sent.out), kept]) assert.ok(/^\| 5 \| 공휴일은 연차에서 차감하지 않음/m.test(out) && out.includes('**#4** ' + left), out);
  }
});

test('보관 기간과 다른 것을 함께 물으면 기간만 새 번호의 가정으로 옮기고 나머지는 그대로 물음', () => {
  for (const [text, left] of [['휴가 기록의 보관 기간과 삭제 담당자는?', '휴가 기록의 삭제 담당자는?'], ['휴가 신청 이력을 얼마 동안 보관하고 누가 조회하는가?', '휴가 신청 이력을 누가 조회하는가?'], ['휴가 기록을 몇 년 보관할까, 누가 지울까?', '휴가 기록을 몇 년 보관할까, 누가 지울까?']]) {
    const sent = body(untilSent(withPages(actDraft([[2, { text, notLaw: '회사가 고름' }]], [[[2], [ACT, RULES], SAID_22]]), BOTH)).out);
    assert.ok(/^\| 3 \| 휴가 (?:신청 이력|기록)의 보존 기간 = 3년 \| E \|/m.test(sent) && sent.includes('**#2** ' + left), sent);
  }
});

test('나눠 옮길 줄이 여럿이어도 새 번호가 겹치지 않음', () => {
  const d = actDraft([[2, { text: '휴가 기록의 보관 기간과 삭제 담당자는?', notLaw: '회사가 고름' }], [3, { text: '주말과 공휴일을 휴가 일수에서 뺄까?', notLaw: '회사가 고름' }]], [[[2, 3], [ACT, RULES], SAID_22]]), file = withPages(d, BOTH), out = once(ROOT, 'ask', file).out;
  assert.deepEqual([answersIn(out, 2), answersIn(out, 3)].map((rows) => rows.map((r) => r.n)), [[2, 4], [3, 5]]);
  const sent = body(untilSent(file).out);
  assert.ok(/^\| 4 \| 휴가 기록의 보존 기간 = 3년/m.test(sent) && /^\| 5 \| 공휴일은 연차에서/m.test(sent) && sent.includes('**#2** 휴가 기록의 삭제 담당자는?') && sent.includes('**#3** 주말을 휴가 일수에서 뺄까?'), sent);
});

test('사람이 고를 것은 두 법을 다 읽은 뒤에도 물을 수 있음', () => {
  const kept = E(8, { text: '휴가 신청 기록의 보존 기간 = 3년', url: ACT, basis: '제42조 “3년간 보존하여야 한다.” 시행령 제22조 “휴가에 관한 서류”' });
  for (const [text, notLaw, result, more] of [
    ['공휴일 목록은 어디서 가져오는가(수기 관리, 외부 제공)?', '목록의 출처는 운영 선택', '제30조②가 공휴일을 정함'],
    ['날짜 선택기에 주말·공휴일 표시나 선택 제한이 필요한가?', '표시 방식은 법이 정하지 않는 제품 선택', '제30조②가 공휴일을 정함'],
    ['취업규칙이 정한 창립기념일 휴일을 휴가 일수에서 뺄 것인가?', '취업규칙이 정하는 회사 휴일이라 회사가 고름', '제30조②의 공휴일은 관공서의 공휴일임. 창립기념일은 여기에 들지 않음'],
    ['공휴일을 휴가 일수에서 뺄지?', '상시 4명 이하 사업장이라 회사가 고름', '제30조②가 공휴일을 정하나 이 사업장은 여기에 들지 않음: 제11조의 상시 4명 이하'],
    ['화면의 임시 신청 기록을 며칠 보관할지?', '화면의 일이라 회사가 고름', '제42조와 제22조를 읽음. “휴가에 관한 서류” 가 아닌 임시 저장본'],
    ['휴가 신청 기록을 법정 보존 기간보다 더 오래 보관할지?', '제42조의 3년은 하한이고 더 둘지는 회사가 고름', '제42조와 제22조를 읽음', [kept]]
  ]) {
    const d = actDraft([[2, { text, notLaw }]], [[[2, 8].slice(0, more ? 2 : 1), [ACT, RULES], result]]), r = runIn(ROOT, 'ask', withPages({ ...d, items: d.items.concat(more || []) }, BOTH));
    assert.equal(r.code, 0, text + '\n' + r.out);
    assert.match(body(r.out), /^- \*\*#2\*\* /m, text);
  }
});

test('까닭에 스스로 적은 조문과 값이 답이면 하위 법령이 없어도 가정으로 바꾸게 하고, 받아 둔 글에 없는 값은 근거로 보이지 않음', () => {
  const trade = LAW_URL('전자상거래 등에서의 소비자보호에 관한 법률 시행령', '000600'), said = { text: '대금결제 기록을 몇 년 보관할까?', notLaw: '제6조는 대금결제 기록을 5년 보존하라고 함. 더 둘지는 회사가 고름' };
  const page = '[시행 2026. 1. 1.]\n제6조(사업자가 보존하는 거래기록의 대상 등) ① 사업자가 보존하여야 할 거래기록의 대상ㆍ범위 및 기간은 다음 각 호와 같다.\n 1. 표시ㆍ광고에 관한 기록: 6개월\n 2. 대금결제 및 재화등의 공급에 관한 기록: 5년 보존';
  const make = (item) => actDraft([[2, item]], [[[2], [trade], '제6조를 읽음']]), [row] = answersIn(once(ROOT, 'ask', withPages(make(said), { [trade]: page })).out, 2);
  assert.deepEqual([row.text, row.url, /제6조 “2\. 대금결제 및 [^”]*: 5년 보존”$/.test(row.basis)], ['대금결제 기록의 보존 기간 = 5년', trade, true]);
  for (const item of [{ ...said, notLaw: said.notLaw.replace('5년', '7년') }, { ...said, notLaw: '제6조는 대금결제 기록을 정하지 않음. 5년 보존은 다른 기록의 값임' }]) assert.doesNotMatch(once(ROOT, 'ask', withPages(make(item), { [trade]: page })).out, /적은 조문이 답을 정함/);
});

test('법을 이미 받았으면 번호를 잇지 않은 첫 안내에서 하위 법령을 받는 명령까지 함께 알림', () => {
  const d = actDraft([[15, ROW_15], [24, { text: ROW_24.text }]], [[[1], [ACT], '제42조와 제55조를 읽음']]), out = once(ROOT, 'ask', withPages(d, { [ACT]: ACT_TEXT })).out;
  assert.match(out, /#15 [^\n]*함께 할 것: 읽은 조문이 "휴일" 을\(를\) 하위 법령에 맡김[^\n]*시행령 에서[^\n]*--find "휴일"/);
  assert.match(out, /#24 [^\n]*함께 할 것: 읽은 조문이 "보존" 을\(를\) 하위 법령에 맡김[^\n]*--find "보존"/);
  assert.doesNotMatch(out, /조문을 받아 읽은 것이 없어/);
});

test('앞에서 걸린 보존 물음은 번호와 문장이 바뀌어도 이어 보고, 끝내 읽지 않으면 묻지 않고 가정으로 옮김', () => {
  const act = LAW_URL('근로기준법'), make = (item, n) => ({ items: [I(1), P(n, item)], research: [{ items: [n], opened: [act], result: '제42조는 계약 서류를 3년 보존. 휴가 기록은 명시 없음' }] });
  const file = draftFile(make({ text: '신청 기록의 보존 기간은 사내 규정으로 몇 년인지? (근로기준법 기록 조항은 아직 확인 못 함)' }, 2));
  keep(path.dirname(file), act, KEEPING);
  assert.match(run('ask', file).out, /#2 /);
  let last = null, backs = 0;
  for (const text of ['신청서 기록을 3년 보존으로 처리할지?', '신청 기록을 보존할지?', '신청 기록의 보존을 회사가 정할지?', '신청 기록의 보존 방침은?', '신청 기록을 보존할지?', '신청 기록을 보존할지?']) {
    save(file, make({ text, notLaw: '법이 정하지 않아 회사가 고름' }, 7));
    last = run('ask', file);
    if (last.code === 0) break;
    backs += 1;
    assert.match(last.out, /#7 읽은 조문이 "보존" 을\(를\) 하위 법령에 맡김/, text);
  }
  assert.equal(last.code, 0, last.out);
  assert.ok(backs >= 1 && backs < 6, String(backs));
  assert.doesNotMatch(last.out, /\*\*#7\*\*/, '묻지 않음');
  assert.match(last.out, /\| 7 \|[^\n]*법령이 정하는 값을 따름[^\n]*시행령에서 이것을 정하는 대목을 확인하지 않아/);
});

test('보존이라는 말이 들어도 화면의 일이거나 앞에서 걸린 적이 없으면 새 검사에 걸리지 않음', () => {
  for (const text of ['임시 저장한 신청서를 보존할지?', '오류가 난 뒤 입력값을 화면에 보존할지?', '첨부 파일의 원본도 보존할지?']) passes(draft(E(1), P(2, { text })));
});

// 2026-12-28 Windows 세션(228w): 인용에서 빠진 '1년 미만 또는 출근율 80% 미만' 을 견준 뒤 가정에서 지워, 조건 없이 "1개월 개근 시 1일" 만 남음
test('원문이 말하는 조건이 인용에 빠졌으면 원문을 보이고, 가정에서 지우면 한 번만 돌려보냄', () => {
  const quote = '제60조 제2항 “1개월 개근 시 1일의 유급휴가를 주어야 한다.”', wide = '제60조 제2항 “계속하여 근로한 기간이 1년 미만인 근로자 또는 1년간 80퍼센트 미만 출근한 근로자에게 1개월 개근 시 1일의 유급휴가를 주어야 한다.”';
  const leave = (text, basis = quote, ...more) => ({ items: [P(1), E(2, { text, basis, url: LEAVE_LAW })].concat(more), research: [{ items: [2], opened: [LEAVE_LAW], result: '제60조를 읽음' }] });
  const full = '입사 1년 미만 또는 출근율 80% 미만자는 1개월 개근 시 1일', cut = '1개월 개근 시 1일 발생';
  const shown = (pages = LEAVE_TEXT) => { const file = draftFile(leave(full)); if (pages) keep(path.dirname(file), LEAVE_LAW, pages); return [file, once(ROOT, 'ask', file).out]; };
  const next = (file, d) => { save(file, d); return once(ROOT, 'ask', file); };
  const [file, pair] = shown();
  assert.match(pair, /^가정과 원문\. 원문이 말하는 대상과 조건은 지우지 않고, [^\n]*인용을 그 대목까지 넓힘/m);
  assert.match(pair, /^- #2 [^\n]*\(인용에 빠진 말 [^\n]*"미만"[^\n]*"80"[^\n]* 이\(가\) 받은 원문에 있음: “② 사용자는 계속하여 근로한 기간이 1년 미만인/m);
  const back = next(file, leave(cut));
  assert.equal(back.code, 1);
  assert.match(back.out, /- #2 에서 원문에도 있는 말 "미만"[^\n]*"80"[^\n]* 이\(가\) 사라짐\. 앞의 글은 "입사 1년 미만/);
  assert.equal(once(ROOT, 'ask', file).code, 0, '한 번만 알림');
  assert.equal(next(shown()[0], leave(full, wide)).code, 0, '인용을 넓힘');
  assert.equal(next(shown()[0], leave(cut, quote, E(3, { text: '이 규칙의 대상 = 1년 미만 근로자 또는 출근율 80% 미만인 근로자', basis: wide, url: LEAVE_LAW }))).out.includes('사라짐'), false, '새 번호로 옮김');
  const [plain, bare] = shown('');
  assert.doesNotMatch(bare, /받은 원문에 있음/);
  assert.equal(next(plain, leave(cut)).code, 0, '받아 둔 원문이 없으면 알 수 없음');
});

test('사용자의 말과 견줄 때, 사용자가 하지 않은 말을 정한 내용에 더하지 않았는지 보게 함', () => {
  const file = asked(E(1), P(2, { text: '증빙 파일은 언제 받는가?' })), said = '증빙 파일은 병가만 받아';
  save(file, { ...draft(E(1), P(2, { text: '증빙 파일은 언제 받는가?', decided: '병가 신청에만 증빙 파일 첨부 필수', how: '사용자 답변' })), replies: [said], heard: [{ said, items: [2] }] });
  assert.match(once(ROOT, 'final', file).out, /^사용자의 말과 항목\. [^\n]*decided 에 더한 말\(필수, 선택, 수, 조건\)을 뺄지는 [^\n]*사용자가 보낸 글 전체로 봄\. 글 어디에도 없는 말만 빼고[^\n]*\n- "증빙 파일은 병가만 받아" -> #2 /m);
});

// 2026-12-28 Rocky 8 세션(267ra)의 글 그대로. final 이 "반차는 있고 ..." -> #9 짝 하나만 보이며 하지 않은 말을 빼라고 하자 모델이 병가를 지웠고, #23 "병가만" 과 어긋난 글이 확정됨
const LEAVES = '답할게. 신청은 직원 누구나 하고 승인은 팀장 한 명만 해. 반차는 있고 시간 단위 휴가는 없어. 증빙 파일은 병가만 받아. 알림은 메일로만 보내. PC 랑 휴대폰 둘 다에서 써야 해. 로그인은 지금 쓰는 사내 구글 계정이야. 팀장이 자리를 비우면 인사팀이 대신 승인해. 첫 판에 통계는 필요 없어. 여기에 없는 것은 네가 추천하는 대로 정하고 정한 것을 알려 줘';
const KINDS = '휴가 종류를 연차, 반차, 기타 중 어디까지 둘지?', NINE = '연차, 반차, 병가. 시간 단위 휴가는 없음';
const leaves = (nine, to = [23], more = []) => ({ ...draft(E(1), ANSWER(2, '인증 = 기존 사내 구글 계정 로그인', '지금 쓰는 사내 구글 계정으로 로그인'), ANSWER(9, KINDS, nine), ANSWER(10, '승인 흐름을 팀장 승인 한 단계로 할지, 다단계로 할지?', '팀장 한 명이 승인하는 한 단계'),
  ANSWER(11, '승인자 부재 시 대리 승인자를 지정하는 기능을 둘지?', '팀장이 자리를 비우면 인사팀이 대신 승인'), ANSWER(23, '증빙 파일을 받을 휴가 종류는?', '병가만 증빙 파일 첨부'), ANSWER(24, '알림 수단은?', '메일로만 알림'), ANSWER(25, '사용 기기는?', 'PC 와 휴대폰 모두에서 사용'),
  ANSWER(26, '첫 판에 통계 화면을 둘지?', '첫 판에는 통계 없음'), ANSWER(27, '신청할 수 있는 사람은?', '직원 누구나 신청'), P(29, { text: '기타 휴가 종류를 둘지?', decided: '기타 휴가 종류는 두지 않음', how: '추천' }), ...more), replies: [LEAVES],
heard: heard(['답할게', '인사'], ['신청은 직원 누구나 하고', [27]], ['승인은 팀장 한 명만 해', [10]], ['반차는 있고 시간 단위 휴가는 없어', [9]], ['증빙 파일은 병가만 받아', to], ['알림은 메일로만 보내', [24]], ['PC 랑 휴대폰 둘 다에서 써야 해', [25]],
  ['로그인은 지금 쓰는 사내 구글 계정이야', [2]], ['팀장이 자리를 비우면 인사팀이 대신 승인해', [11]], ['첫 판에 통계는 필요 없어', [26]], ['여기에 없는 것은 네가 추천하는 대로 정하고 정한 것을 알려 줘', '맡김']) });
const LINK_9 = '{"said":"증빙 파일은 병가만 받아","items":[23,9]}';
// 견주라는 글까지 받은 파일
function compared9(to) {
  const file = draftFile(leaves(NINE, to)), r = once(ROOT, 'ask', file);
  assert.equal(r.code, 1);
  assert.match(r.out, /^꼴은 모두 맞음/, r.out);
  return { file, out: r.out };
}

test('말의 짝을 보일 때 사용자가 보낸 글 전체와, 다른 구절에 있어 빼면 안 되는 말과 이을 줄을 함께 보임', () => {
  const { out } = compared9();
  assert.ok(out.includes('\n사용자가 보낸 글 전체: "' + LEAVES + '"\n'), out);
  assert.ok(out.includes('\n- #9 의 "병가" 은(는) 사용자의 다른 구절 "증빙 파일은 병가만 받아" 에 있으므로 빼지 않음. 그 구절에서 온 말이면 heard 의 그 줄을 이렇게 바꿈: ' + LINK_9 + '\n'), out);
  assert.equal((out.match(/빼지 않음\. 그 구절에서/g) || []).length, 1, '다른 줄에는 걸리지 않음');
  assert.doesNotMatch(compared9([23, 9]).out, /빼지 않음\. 그 구절에서/, '이미 이은 것은 알리지 않음');
});

test('짝을 견준 뒤 정한 내용에서 사용자의 말이 사라지면 한 번 되묻고, 그 뒤에는 막지 않음', () => {
  const cut = '연차와 반차. 시간 단위 휴가는 없음', { file } = compared9(), back = resend(file, leaves(cut));
  assert.equal(back.code, 1);
  assert.match(back.out, /^고칠 것 1건/);
  assert.ok(back.out.includes('- #9 의 정한 내용에서 "병가" 이(가) 사라짐. 앞의 내용은 "' + NINE + '". 그 말이 있는 곳: 사용자의 말 "증빙 파일은 병가만 받아", #23 "병가만 증빙 파일 첨부". 사용자가 한 말이거나 그 항목과 어긋나면 되살림. 그 구절에서 온 말이면 heard 의 그 줄을 이렇게 바꿈: ' + LINK_9), back.out);
  assert.equal(once(ROOT, 'ask', file).code, 0, '한 번만 알림');
  assert.match(body(resend(compared9().file, leaves(NINE, [23, 9])).out), /\| 9 \| [^|]* \| 연차, 반차, 병가\. 시간 단위 휴가는 없음 \|/);
  const moved = resend(compared9().file, leaves(cut, [23, 30], [ANSWER(30, '병가를 이 화면에 두는가?', '병가를 둠')]));
  assert.doesNotMatch(moved.out, /사라짐/, '새 번호로 옮긴 말은 사라진 것이 아님');
  assert.doesNotMatch(resend(compared9().file, leaves('반차와 연차, 병가를 둠. 시간 단위는 없음')).out, /사라짐/, '말만 다듬은 것');
});

// 법령 주소의 꼴을 가짜 서버의 경로에 둠. curl 설정(CURL_HOME)으로 이름을 돌리면, 경로에 한글이 있을 때 Windows 의 curl 이 그것을 읽지 않아 진짜 사이트로 나감
test('fetch 는 법령 주소에서 조문이 오지 않으면 까닭을 알림', async () => {
  const seen = [], server = http.createServer((q, s) => { seen.push(q.url); const has = /joNo=002100/.test(q.url); s.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); s.end('<html><head><title>조문정보</title></head><body><p>조문정보</p>' + (has ? '<p>[시행 2026. 9. 11.]</p><p>제21조(파기) 가</p>' : '') + '</body></html>'); });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const dir = fs.mkdtempSync(path.join(ROOT, 'banker-interview-')), base = 'http://127.0.0.1:' + server.address().port + '/www.law.go.kr/LSW/lsLinkProc.do?lsNm=' + encodeURIComponent('개인정보보호법');
  const call = (...urls) => new Promise((done) => execFile(process.execPath, [TOOL, 'fetch', path.join(dir, 'items.json'), ...urls], { cwd: ROOT, env: ENV, encoding: 'utf8' }, (e, out) => done(out)));
  try {
    const out = await call(base + '&joNo=002100&mode=10', base + '&joNo=021000&mode=10', base + '&joNo=099900&mode=10', base + '&mode=10', base + '&joNo=2100&mode=10');
    const why = out.split('\n').filter((l) => l.startsWith('[조문 없음]')).map((l) => l.replace(/^.*mode=10: /, ''));
    assert.deepEqual(why, ['joNo=021000 은 제210조임. 제21조면 joNo=002100 로 엶', '그 이름의 법에 그 조가 없음. joNo 를 빼고 법 전체를 받아 이름과 조를 봄', '그 이름의 법이 없음. 정식 이름을 찾아 다시 엶', 'joNo 는 여섯 자리임(조 네 자리와 가지 번호 두 자리)'], out);
    assert.equal(seen.length, 5, '모두 가짜 서버로 감');
  } finally { server.close(); }
});

// ---------- 보낼 글의 주소 ----------

// 2026-12-28 macOS Codex 세션(212mx): 스크립트가 낸 긴 주소를 %EA%B근로기준법 으로 옮겨 적어 열리지 않음
test('보낼 글의 주소는 퍼센트 인코딩한 한글만 풀고, 풀면 주소가 끊기거나 뜻이 바뀌는 글자와 풀리지 않는 것은 그대로 둠', () => {
  const act = LAW_URL('근로기준법', '006000'), short = 'https://www.law.go.kr/LSW/lsLinkProc.do?lsNm=근로기준법&joNo=006000&mode=10';
  const odd = [['https://a.example/%EA%B0%80%20%EB%82%98%26%23%3F%25%7C%E3%80%80', 'https://a.example/가%20나%26%23%3F%25%7C%E3%80%80'], ['https://a.example/%EA%B7%BC%EB%A1', 'https://a.example/%EA%B7%BC%EB%A1'], ['https://a.example/' + encodeURIComponent('가'.normalize('NFD')), null], ['https://a.example/%25EA%25B0%2580', null], ['https://a.example/%ea%b0%80', 'https://a.example/가']];
  const law = E(2, { text: '연차 일수 = 15일', url: act, basis: '제60조 “' + ARTICLE.slice(0, 40) + '”' }), masters = { failed: '두 곳만 받음', opened: [{ url: LAW_URL('산업안전보건법'), result: '본문을 읽음' }, { url: 'https://b.example/x', result: '연결 끊김' }, { url: 'https://c.example/x', result: '연결 끊김' }] };
  const d = { items: [I(1), law, P(3)], research: [{ items: [2], opened: [act], result: '제60조를 읽음' }].concat(odd.map(([url]) => ({ items: [3], opened: [url], result: '답은 없음' }))), masters };
  const file = draftFile(d), sent = runIn(ROOT, 'ask', file), text = body(sent.out);
  assert.equal(sent.code, 0, sent.out);
  assert.equal(text.split(short).length - 1, 2, '조사와 가정의 표');
  assert.match(text, /lsNm=산업안전보건법&mode=10 본문을 읽음/, '전문가 작업 방식');
  for (const [url, to] of odd) assert.ok(text.includes('| 3 | ' + (to || url) + ' |'), url);
  assert.equal(fs.readFileSync(path.join(path.dirname(file), 'items.ask.md'), 'utf8'), text, '훅이 견주는 글과 파일이 같음');
});

test('보낼 글에서 푼 주소를 항목 파일에 옮겨도 받아 둔 쪽과 연 기록을 그대로 찾음', () => {
  const act = LAW_URL('근로기준법'), short = decodeURI(act);
  for (const [kept, told] of [[act, short], [short, act]]) assert.match(lawAsk(PERIOD, [[told, '제42조를 읽음']], { [kept]: KEEPING }).out, /"보존" 을\(를\) 하위 법령에 맡김/, told);
  logged(SEARCH_LOG, [], () => {
    const file = draftFile(oneRow(short));
    keep(path.dirname(file), act, ARTICLE);
    assert.equal(runIn(ROOT, 'ask', file).code, 0);
    refused(oneRow('https://other.example/a'), /연 자취가 없음/);
  });
});

// ---------- 조사 표시, 한 줄의 사실, 어긋난 수 ----------

// 2026-12-29 Windows(255w) 세션: 제60조의 앞 44줄만 보고 "소멸 조항 없음" 이라 적어, 제7항이 정한 것을 사용자에게 물음
const LAPSES = LEAVE_TEXT + '\n⑦ 제1항ㆍ제2항 및 제4항에 따른 휴가는 1년간(계속하여 근로한 기간이 1년 미만인 근로자의 제2항에 따른 유급휴가는 최초 1년의 근로가 끝날 때까지의 기간을 말한다) 행사하지 아니하면 소멸된다. 다만, 사용자의 귀책사유로 사용하지 못한 경우에는 그러하지 아니하다.';
const LAPSE_ASK = { was: 'E', text: '미사용 연차의 소멸 기준(1년 등)을 화면에 안내할지, 그 기준을 어디서 가져올지?', notLaw: '제60조 본문에는 소멸 조항이 없어 하위 규정이나 취업규칙을 확인해야 하는 사람의 판단 사항' };
const NO_LAPSE = '제60조 본문에 소멸 조항 없음. 소멸 기준은 하위 규정이나 취업규칙 확인 필요', SHOWN = /- #2 받아 둔 조문에 "소멸" 을\(를\) 말하는 문장이 있음: “⑦ [^\n]*행사하지 아니하면 소멸된다\.”[^\n]*\{"n":2,"kind":"E",[^\n]*joNo=006000/;
function withPages(d, pages) {
  const file = draftFile(d);
  Object.entries(pages).forEach(([url, text]) => keep(path.dirname(file), url, text));
  return file;
}

test('법에 없다고 적은 것이 받아 둔 조문에 있으면 그 문장을 보이며 돌려보내고, 끝까지 그대로면 "답 없음" 이라고 하지 않음', () => {
  const file = withPages(termDraft(LAPSE_ASK, NO_LAPSE, [LEAVE_LAW]), { [LEAVE_LAW]: LAPSES }), back = once(ROOT, 'ask', file);
  assert.equal(back.code, 1, back.out);
  assert.match(back.out, SHOWN);
  const sent = body(untilSent(file).out);
  assert.match(sent, /^- \*\*#2\*\* [^\n]* \[P, 받은 조문에 관련 문장이 있음\]$/m);
  assert.match(sent, /## 확인하지 못한 것\n[^]*- #2 받아 둔 조문에 "소멸"/);
  const all = withPages(termDraft(LAPSE_ASK, '근로기준법에 소멸 조항 없음', [LAW_URL('근로기준법')]), { [LAW_URL('근로기준법')]: ['제36조(금품 청산) 가', '제42조(계약 서류의 보존) 나', '제49조(임금의 시효) 임금채권은 3년간 행사하지 아니하면 시효로 소멸한다.', '제55조(휴일) 다', '제56조(연장 근로) 라', LAPSES.split('\n').slice(1).join('\n')].join('\n') });
  assert.match(runIn(ROOT, 'ask', all).out, /말하는 문장이 있음: “⑦ /, '법 전체에서는 그 물음의 다른 낱말도 든 문장');
  assert.match(runIn(ROOT, 'ask', withPages(termDraft({ text: '미사용 연차의 소멸 기준은?', notLaw: '회사가 고르는 일임' }, '제60조를 읽음', [LEAVE_LAW]), { [LEAVE_LAW]: LAPSES })).out, SHOWN, '없다고 적지 않고 까닭만 적음');
});

test('그 문장을 옮기고 까닭을 적거나 가정으로 바꾸거나 사용자가 답하면 지남', () => {
  const sends = (d) => { const r = runIn(ROOT, 'ask', withPages(d, { [LEAVE_LAW]: LAPSES })); assert.doesNotMatch(r.out, /받아 둔 조문에|관련 문장이 있음/); assert.equal(r.code, 0, r.out); };
  sends(termDraft({ ...LAPSE_ASK, notLaw: '소멸 시점은 법이 정하고, 화면에 안내할지는 정하지 않음' }, '제60조 ⑦ “1년간 행사하지 아니하면 소멸된다.”', [LEAVE_LAW]));
  sends({ items: [I(1), E(2, { text: '행사하지 않은 연차 = 1년 뒤 소멸', url: LEAVE_LAW, basis: '⑦ “1년간 행사하지 아니하면 소멸된다.”' })], research: [{ items: [2], opened: [LEAVE_LAW], result: '제60조를 읽음' }] });
  sends({ ...termDraft({ ...LAPSE_ASK, decided: '안내하지 않음', how: '사용자 답변', said: '안내는 빼' }, NO_LAPSE, [LEAVE_LAW]), replies: ['안내는 빼'], heard: [{ said: '안내는 빼', items: [2] }] });
});

test('받아 둔 조문에 정말 없는 것과, 이미 읽고 가른 것은 막지 않음', () => {
  const holidays = LAW_URL('관공서의 공휴일에 관한 규정', '000200'), privacy = LAW_URL('개인정보 보호법', '002100');
  const pages = { [LEAVE_LAW]: LAPSES, [holidays]: '[시행 2026. 5. 11.]\n제2조(공휴일) 관공서의 공휴일은 다음 각 호와 같다.', [privacy]: '[시행 2026. 9. 11.]\n제21조(개인정보의 파기) ① 개인정보처리자는 보유기간의 경과 등 그 개인정보가 불필요하게 되었을 때에는 지체 없이 그 개인정보를 파기하여야 한다.' };
  for (const [text, notLaw, result, opened] of [
    ['신청 마감 기한(며칠 전까지 신청)을 둘지?', '제60조 본문에 신청 기한 조항이 없음. 회사 운영 선택', '제60조를 읽음', [LEAVE_LAW]],
    ['신청 기간에 공휴일을 차감에서 뺄지?', '제60조 본문에 공휴일 처리 조항이 없음', '제60조 본문에 공휴일 규정 없음. 제2조 목록을 읽음' + SMALL, [LEAVE_LAW, holidays]],
    ['공휴일과 주말을 연차 일수에서 뺄 것인가?', '뺄지는 회사가 고르는 운영 방식이며, 읽은 조문에는 이 계산 규칙이 없음', '연차 일수에서 뺄지는 두 글 어디에도 없어 법이 정하지 않음' + SMALL, [LEAVE_LAW, holidays]],
    ['시간 단위 휴가를 허용할지?', '회사가 고르는 일임', '제60조에 공휴일과 휴가 일수 계산 조항은 없음. 시간 단위 휴가 조항도 없음', [LEAVE_LAW]],
    ['1회 신청 최소·최대 일수 제한을 둘까?', '1회 신청 한도는 법이 정하지 않는 회사 운영 선택이라고 봄', '제60조에는 과거 날짜 신청, 연속 일수 상한이 없음', [LEAVE_LAW]],
    ['휴가 기록의 개인정보 처리 방침(보유 기간, 열람 범위)은?', '제21조는 보유기간 경과 시 파기만 정하고 보유기간 값은 정하지 않음', '제21조: 보유기간 경과 시 지체 없이 파기. 보유기간 자체는 조문에 없음', [privacy]]
  ]) {
    const r = runIn(ROOT, 'ask', withPages(termDraft({ text, notLaw }, result, opened), pages));
    assert.equal(r.code, 0, text + '\n' + r.out);
    assert.doesNotMatch(r.out, /받아 둔|관련 문장이 있음/, text);
  }
});

test('조문을 받아 두지 않았으면 돌려보내지 않아도, 없다고 단정한 글을 내지 않음', () => {
  const item = { text: '신청 마감 기한(며칠 전까지 신청)을 둘지?', notLaw: '회사 운영 선택' }, result = '제60조 본문에 신청 기한 조항이 없음';
  for (const pages of [{}, { [LEAVE_LAW]: '조문정보' }]) {
    const sent = body(untilSent(withPages(termDraft(item, result, [LEAVE_LAW]), pages)).out);
    assert.match(sent, /신청 기한 조항이 없음 \(받아 둔 글이 없어, 없다는 것은 확인하지 못함\) \|/);
    assert.match(sent, /^- \*\*#2\*\* [^\n]* \[P, 조문을 받아 두지 않아 답이 있는지 확인 못 함\]$/m);
  }
  assert.match(body(runIn(ROOT, 'ask', withPages(termDraft(item, result, [LEAVE_LAW]), { [LEAVE_LAW]: LAPSES })).out), /\[P, 조사에서 답 없음\]$/m);
});

test('연차의 소멸과 사용 기한은 조문을 읽어야 물을 수 있고, 끝내 읽지 못하면 법을 따르는 가정으로 옮김', () => {
  for (const text of ['연차의 사용 기한은 언제까지인가?', '미사용 연차의 소멸 시점은?', '남은 휴가를 언제까지 쓸 수 있게 할지?']) {
    const file = draftFile(termDraft({ text, notLaw: '회사가 고름' }, '조문은 열지 않음')), back = once(ROOT, 'ask', file);
    assert.match(back.out, /#2 [^\n]*조문을 받아 읽은 것이 없어[^\n]*--find "소멸"\. 그것을 정한 조문의 뒤쪽 항까지 읽음/, text);
    const sent = body(untilSent(file).out);
    assert.match(sent, /^\| 2 \| [^\n]*= 법령이 정하는 값을 따름[^\n]*\| I \| 본문 확인 못 함\. [^\n]*그것을 정한 법에서 기한을 확인/m, text);
  }
  for (const text of ['휴가 신청 기한은 며칠 전까지로 할지?', '휴가 사용 기간에 주말을 넣어 보일지?', '초대 링크의 유효 기간은?', '잔여일 화면에 연차 일수 계산 근거와 소멸 예정일을 표시하는가?']) assert.doesNotMatch(ask(termDraft({ text }, '사내 정책이라 답 없음')).out, /조문을 받아 읽은 것이 없어|법이나 규정이/, text);
});

test('그 물음을 조사하지 않은 줄에는 "조사에서 답 없음" 을 붙이지 않음', () => {
  const mark = (result) => /^- \*\*#2\*\* .* (\[P[^\]]*\])$/m.exec(passes({ items: [I(1), P(2, { text: '결재선은 몇 단계인가?' })], research: [{ items: [2], opened: ['https://m3.material.io/components/text-fields/guidelines'], result }] }))[1];
  assert.equal(mark('JS 페이지라 제목만 받음. 본문 미확인'), '[P, 조사하지 않음]');
  assert.equal(mark('입력칸의 상태와 도움말 배치 지침을 읽음'), '[P, 조사하지 않음]');
  assert.equal(mark('결재 단계를 다룬 지침을 읽음'), '[P, 조사에서 답 없음]');
  assert.equal(mark('사내 정책이라 공개 자료에 없음'), '[P, 조사에서 답 없음]');
});

test('"=" 이 둘인 줄은 사실 둘로 보고, 하나인 줄과 괄호 안의 것은 그대로 둠', () => {
  refused(draft(E(1), I(2, { text: '적용 법인 = 한국 법인 1곳, 화면 언어 = 한국어', basis: '요청 문장 “한국 법인 하나”' })), /#2 한 줄에 사실이 여럿으로 보임\("=" 이 둘\)/);
  passes(draft(E(1), I(2, { text: '로그인 = 구글 계정, 신청자 식별은 그 계정 (키 = 메일 주소)' })));
});

test('masters 의 failed 가 말하는 곳 수가 opened 보다 적으면 돌려보냄', () => {
  const opened = [['https://a.example/x', 'JS 페이지, 제목만 받음'], ['https://b.example/x', '본문 받음: "x"'], ['https://c.example/x', '본문 받음: "y"'], ['https://d.example/x', '본문을 읽음']].map(([url, result]) => ({ url, result }));
  for (const failed of ['분야마다 3곳의 본문을 얻지 못함. 본문을 읽은 그룹은 OWASP 1곳뿐', '그룹 한 곳만 읽음', '하나도 받지 못함']) refused(withMasters({ failed, opened }), /본문을 읽은 곳이 [01]곳이라 하고 opened 에는 본문을 받은 사이트가 3곳임/);
  passes(withMasters({ failed: '분야마다 3곳의 본문을 얻지 못함', opened }));
  passes(withMasters({ failed: 'GOV.UK 한 곳만 읽음', opened: opened.slice(0, 2).concat({ url: 'https://e.example/', result: '연결 끊김' }) }));
});

// 2026-12-28 Windows 세션(220w): 여러 줄로 나눠 모두 남긴 사실을 어느 줄에도 없다고 세 번 돌려보내자, 모델이 다시 한 줄에 합쳤고 그 줄은 걸리지 않음
const PORTAL = '대상 사용자 = 한국 법인 사내 직원 80명, 사내 포털은 React 19 와 Node 22 와 TypeScript, 로그인 구글 계정';
const SPLIT = [I(5, { text: '대상 사용자 = 한국 법인 사내 직원 80명' }), I(16, { text: '로그인 = 구글 계정' }), I(18, { text: '프론트 = React 19' }), I(21, { text: '프론트 언어 = TypeScript' }), I(22, { text: '서버 런타임 = Node 22' }), I(24, { text: '신청 화면의 자리 = 사내 포털' })];
function afterSplit(rows, ...others) {
  const file = draftFile(draft(E(1), ...others, I(5, { text: PORTAL })));
  assert.match(run('ask', file).out, /#5 한 줄에 사실이 여럿으로 보임/);
  return resend(file, draft(E(1), ...others, ...rows));
}
test('여럿이라고 돌려보낸 사실은 여러 줄에 나눠 모두 남겼으면 지남', () => {
  const r = afterSplit(SPLIT);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /React 19 \|[^]*TypeScript \|[^]*Node 22 \|/);
});
test('나누며 빠진 낱말은 그것만 짚어 돌려보내고, 걸릴 때 이미 있던 줄이나 다른 수에 든 같은 글자는 남은 것으로 세지 않음', () => {
  assert.match(afterSplit(SPLIT.filter((i) => i.n !== 22)).out, /- #5 의 "사내 포털은 React 19 와 Node 22 와 TypeScript" 가운데 "node", "22" 이\(가\) 나눠 적은 줄에 없음\. 나머지는 그대로 두고/);
  assert.match(afterSplit(SPLIT.filter((i) => i.n !== 22), I(7, { text: '배포 = Node 22 서버' })).out, /가운데 "node", "22" 이\(가\) 나눠 적은 줄에 없음/);
  assert.match(afterSplit(SPLIT.filter((i) => i.n !== 18).concat(I(18, { text: '프론트 = React' }), I(25, { text: '도입한 해 = 2019년' }))).out, /가운데 "19" 이\(가\) 나눠 적은 줄에 없음/);
  assert.match(afterSplit([I(5, { text: '대상 = 임직원' })]).out, /"로그인 구글 계정" 이\(가\) 어느 줄에도 없음\. 지우지 않고 새 번호로 나눠 적음/);
});
test('판 번호가 붙은 이름을 빗금으로 이은 줄은 사실 둘로 보고, 경로와 날짜 꼴과 짝말은 그대로 둠', () => {
  for (const text of ['화면 위치 = 사내 포털 React 19/TypeScript', '스택 = TypeScript / React 19.3']) refused(draft(E(1), I(2, { text })), /#2 한 줄에 사실이 여럿으로 보임\(빗금으로 이은 이름\)/);
  for (const text of ['화면 위치 = src/pages 에 페이지로 추가', '날짜 입력 형식 = YYYY-MM-DD(예시 mm/dd/yyyy 를 맞게 조정)', '접근성 = WCAG 2.2/AA', '버튼 = 승인/반려', '지원 기기 = PC/휴대폰', '지원 = Windows 10/11']) passes(draft(E(1), I(2, { text })));
  const file = draftFile(draft(E(1), I(2, { text: '화면 위치 = 사내 포털 React 19/TypeScript' })));
  run('ask', file);
  assert.match(resend(file, draft(E(1), I(2, { text: '화면 위치 = 사내 포털' }), I(3, { text: '프론트 = React 19' }))).out, /- #2 의 "TypeScript" 이\(가\) 어느 줄에도 없음/);
});

// 2026-12-28 Rocky 8 세션: 규칙 둘을 "두고," 로 이은 가정이 세 턴의 글에 나감
test('다른 동사의 "-고", "-며" 로 이은 문장도 사실 둘로 보고, "고" 로 끝나는 이름을 늘어놓은 줄은 그대로 둠', () => {
  for (const text of ['오류 안내 = 오류 요약을 페이지 상단에 두고, 오류 메시지를 해당 입력 칸 옆에 둔다', '요약을 상단에 두며, 메시지로 고칠 길을 알려 준다', '승인 단계로 넘겨지고 검증되고, 승인자는 반려할 수 있음', '취소 기록을 남기고, 원본은 지우지 않는다']) refused(draft(E(1), I(2, { text })), /#2 한 줄에 사실이 여럿으로 보임\(쉼표로 이은 문장\)/);
  for (const text of ['다루는 문서 = 신고, 보고, 재고', '연동 대상 = 자재 창고, 인사 시스템', '취소는 원본 신청을 지우지 않고 취소 기록을 남김']) passes(draft(E(1), I(2, { text })));
});

// 같은 세션(220w): 검색을 한 번도 하지 않고 lfm 의 작업 폴더도 손으로 지웠는데, 까닭에 적은 검색이 세 턴의 글에 나감
const UNTRUE = '웹 검색으로 휴가 신청 관행을 찾지 못함. 1차 자료는 세 곳만 읽음';
const FACT = '웹 검색을 하지 않음(이 대화의 기록에 검색이 없음)';
const READ_ONE = { research: [{ items: [1], opened: [PLACES[0]], result: '읽음' }] };
const untrue = (failed = UNTRUE) => ({ ...draft(E(1, { url: PLACES[0] }), P(2)), ...READ_ONE, masters: { failed, opened: PLACES.map((url) => ({ url, result: '본문을 읽음' })) } });
const codexRun = (urls) => [exec('node lfm-report.mjs new', '/tmp/banker-lfm-B0rLHx')].concat(urls.map((u) => exec('curl -sSL "' + u + '"', ARTICLE)), [exec('node lfm-report.mjs clean x', '임시 폴더를 지움: /tmp/banker-lfm-B0rLHx')])
  .flatMap((pair, i) => pair.map((r) => ({ payload: { ...r.payload, call_id: 'c' + i } })));
test('하지 않은 검색을 까닭으로 적으면 할 일을 내며 돌려보내고, 그대로면 기록의 사실로 바꿔 적음. 두 런타임 모두', () => {
  for (const rows of [lfmRun(PLACES), codexRun(PLACES)]) recorded(rows, () => {
    const file = draftFile(untrue()), outs = [1, 2, 3].map(() => runIn(ROOT, 'ask', file));
    assert.deepEqual(outs.map((r) => r.code), [1, 1, 0], outs.map((r) => r.out).join('\n'));
    assert.match(outs[0].out, /^masters 의 까닭은 검색했다고 하는데 이 대화의 기록에 웹 검색이 한 번도 없음\n[^]*\[다음 할 일\] 검색 도구를 지금 한 번 부름: Claude Code 는 WebSearch\(/);
    assert.ok(outs[2].out.includes('\n- 까닭: ' + FACT + '\n'), outs[2].out);
    assert.doesNotMatch(outs[2].out, /찾지 못함\. 1차/);
    const end = finish(file, [E(1, { url: PLACES[0] }), P(2, DONE)], { ...READ_ONE, masters: untrue().masters });
    assert.equal(end.code, 0, end.out);
    assert.ok(end.out.includes('\n- ' + FACT + '\n'), end.out);
    assert.doesNotMatch(end.out, /관행을 찾지 못함/);
  });
});
test('검색했거나, 검색하다 막혔거나, 도구가 없다고 적은 까닭은 돌려보내지 않음. 기록이 없는 실행도 같음', () => {
  const search = (code, more) => [toolRow(1, 'q', 'WebSearch', { query: 'leave request' }), { ...resultRow(1, 'q', 'x', code), ...more }];
  const failedSearch = [toolRow(1, 'q', 'WebSearch', { query: 'leave request' }), { message: { content: [{ type: 'tool_result', tool_use_id: 'q', is_error: true, content: 'blocked' }] } }];
  for (const rows of [search(200), failedSearch]) logged(rows.concat(lfmRun(PLACES)), [], () => assert.ok(passes(untrue()).includes('조사 못 함: ' + UNTRUE + '\n')));
  for (const why of ['이 런타임에 웹 검색 도구가 없어 관행을 더 찾지 못함', '웹 검색을 하지 않음', '검색이 막혀 세 곳만 읽음']) recorded(codexRun(PLACES), () => assert.ok(passes(untrue(why)).includes('조사 못 함: ' + why + '\n')));
  assert.ok(passes(withMasters({ failed: UNTRUE.replace('세 곳', '두 곳'), opened: THREE })).includes('조사 못 함: 웹 검색으로 휴가 신청 관행을 찾지 못함'));
  logged(lfmRun(PLACES), [], () => assert.match(passes(untrue('그룹 셋의 글이 너무 짧음')), /조사 못 함: 그룹 셋의 글이 너무 짧음\n- 연 곳 3곳[^\n]*\n- 웹 검색을 하지 않음\(이 대화의 기록에 검색이 없음\)\n/));
  logged(lfmRun(PLACES), [], () => assert.ok(passes({ ...draft(I(1), P(2)), noWeb: '웹 도구가 꺼짐', research: [], masters: untrue().masters }).includes('조사 못 함: ' + UNTRUE + '\n')));
});
test('앞 세션에서 한 검색은 새 세션에서 이어 가도 한 것으로 셈', () => {
  const file = draftFile(untrue());
  logged([toolRow(1, 'q', 'WebSearch', { query: 'leave request' }), resultRow(1, 'q', 'x')].concat(lfmRun(PLACES)), [], () => assert.equal(runIn(ROOT, 'ask', file).code, 0));
  logged(lfmRun(PLACES), [], () => assert.match(runIn(ROOT, 'ask', file).out, /조사 못 함: 웹 검색으로 휴가 신청 관행을 찾지 못함/));
});
test('lfm 의 작업 폴더를 clean 없이 지웠으면 lfm 을 다시 부르라고 돌려보내고, 끝에는 마치지 못한 조사로 적음', () => {
  const open = [toolRow(1, 'q', 'WebSearch', { query: 'leave request' }), resultRow(1, 'q', 'x')].concat(lfmRun(PLACES).slice(0, -1)), rm = bash('rm -rf "/c/Users/x/Temp/banker-lfm-B0rLHx"', '');
  logged(open.concat(rm), [], () => {
    const file = draftFile(untrue()), outs = [1, 2, 3].map(() => runIn(ROOT, 'ask', file));
    assert.deepEqual(outs.map((r) => r.code), [1, 1, 0], outs.map((r) => r.out).join('\n'));
    assert.match(outs[0].out, /\[다음 할 일\] lfm 의 clean 을 거치지 않고 작업 폴더를 지워 조사가 끝나지 않았음\. lfm 을 부름: /);
    assert.match(outs[2].out, /\n- 조사를 마치지 못함[^\n]*\n- 까닭: 웹 검색으로 휴가 신청 관행을 찾지 못함/);
  });
  for (const rows of [open.concat(rm, resultRow(20, 'clean', '임시 폴더를 지움: ' + FOLDER)), open.concat(bash('ls "/tmp/banker-lfm-B0rLHx"; rm -f items.md', ''))]) logged(rows, [], () => passes(untrue()));
});
test('나눈 줄 하나에 이름만 남고 자리를 말하는 낱말이 빠졌으면 그 낱말을 짚음', () => {
  const file = draftFile(draft(E(1), I(5, { text: '대상 사용자 = 한국 법인 사내 직원 80명, 사내 포털 React 19/TypeScript, 로그인 구글 계정' })));
  run('ask', file);
  const rows = [I(5, { text: '대상 사용자 = 한국 법인 사내 직원 80명' }), I(17, { text: '로그인 = 구글 계정' }), I(18, { text: '프론트 = React 19' }), I(21, { text: '프론트 언어 = TypeScript' })];
  assert.match(resend(file, draft(E(1), ...rows)).out, /- #5 의 "사내 포털 React 19\/TypeScript" 가운데 "포털" 이\(가\) 나눠 적은 줄에 없음/);
  const r = resend(file, draft(E(1), ...rows, I(24, { text: '사내 포털 화면의 한 부분' })));
  assert.equal(r.code, 0, r.out);
});

// 다른 스킬에서 "없음" 이 까닭으로 읽혀 검사를 건너뛴 일이 있음
const NOTHINGS = ['없음', '없음.', '해당 없음', '-', 'none', 'N/A'];
test('까닭 칸에 "없음" 만 적은 것은 빈 칸으로 읽고, 그렇게 읽었음을 알림', () => {
  const KEEPS = { text: '근무 기록의 보관 기간은?', decided: '3년', how: '추천' };
  for (const no of NOTHINGS) {
    refused(draft(E(1), P(2, { ...KEEPS, notLaw: no })), /법이나 규정이 정할 수 있는 말[^]*\n\[알림\] 까닭 칸에 "없음" 만 적은 것은 비어 있는 것으로 읽음: #2 notLaw "/);
    refused(withMasters({ failed: no, opened: THREE }), /failed\(결과를 내지 못한 까닭\)가 비어/);
    refused(draft(E(1), I(2, { basis: no })), /#2 basis\(읽은 대목이나 추론 근거\)가 비어 있음/);
    refused(draft(E(1), I(2, { text: '대상은 법인 1곳, 직원 80명', oneFact: no })), /#2 한 줄에 사실이 여럿/);
    refused(draft(E(1), I(2, { text: '승인 단계는 미정', hasAnswer: no })), /#2 답이 없는 줄로 보임/);
    refused(withMasters([{ m: 'M-1', practice: '작게 나눠 배포한다', verdict: '제외', note: no }]), /masters 의 M-1: items\(반영한 번호\)와 note\(까닭\)가 모두 비어 있음\./);
  }
  refused({ ...draft(I(1), P(2)), noWeb: '없음', research: [] }, /조사에 연 웹 주소가 하나도 없음/);
});
test('removed 의 "없음" 은 줄을 셈에서 빼지 않고, stuck 의 "없음" 은 열린 질문을 닫지 않음', () => {
  assert.match(passes(draft(E(1), P(2, { removed: '없음' }))), /\*\*모호도 1\/2 = 50\.0%\*\*/);
  const end = finish(asked(E(1), P(2)), [E(1), P(2, { stuck: '-' })], {});
  assert.equal(end.code, 1, end.out);
  assert.match(end.out, /#2 아직 열린 질문임/);
});
test('뜻이 있는 까닭과, 답으로 적은 "없음" 은 그대로 둠', () => {
  assert.equal(finish(asked(E(1), P(2)), [E(1), P(2, { decided: '없음', how: '추천' })], {}).code, 0);
  assert.doesNotMatch(ask(draft(E(1), P(2, { text: '근무 기록의 보관 기간은?', notLaw: '법 근거 없음 확인: 제42조를 읽음' }))).out, /\[알림\] 까닭 칸/);
  const end = (confirmed, replies) => finish(asked(E(1), P(2)), [E(1), P(2, DONE)], { confirmed, replies, heard: replies.map((said) => ({ said, note: '마무리' })) }).out;
  assert.match(end('없음', ['없음']), /가정 \(사용자가 확인함: "없음"\)/);
  assert.match(end('없음', ['나머지는 추천대로 해']), /가정 \(사용자가 고치지 않음\. 확인했다는 말은 없음\)/);
});

// ---------- 번호와 물음과 답의 짝 ----------

// 2026-12-28 Windows 세션(268w)의 항목 파일을 줄여 씀. 첫 초안을 돌려보낸 뒤 번호를 다시 매기자, 스크립트가 보낸 적 없는 #15 와 #16 의 옛 글로 되돌리라고 함.
// 따른 끝에 확정 글의 #15 "승인 이력의 보관 기간은?" 이 "팀장 1명이 승인", #16 "공휴일은 ... 뺄 것인가?" 가 "승인 응답 기한 48시간" 으로 나가고, 맡긴 뒤에도 공휴일을 두 번 더 물음
const KEEP_15 = '승인 이력의 보관 기간은?', DAYS_16 = '공휴일은 휴가 일수에서 뺄 것인가?', STEP = '승인 단계는 직속 팀장 1단계로 시작하는가?', DUE = '승인 응답 기한을 둘 것인가?', REST_20 = '휴가 기간 중 주말 같은 쉬는 날을 휴가 일수에서 뺄 것인가?';
const SAID_268 = '승인은 팀장 한 명만 해. 여기에 없는 것은 네가 추천하는 대로 정하고 정한 것을 알려 줘';
const rows268 = (...rows) => { const d = holiday(null, ...rows); d.items.splice(1, 1); return d; };
const FIRST = [P(12, { text: STEP }), P(15, { text: KEEP_15 }), P(16, { text: DAYS_16 })], SECOND = [P(15, { text: STEP }), P(16, { text: DUE })];
const told268 = (...rows) => ({ ...rows268(...rows), replies: [SAID_268], heard: [{ said: '승인은 팀장 한 명만 해', items: [15] }, { said: '여기에 없는 것은 네가 추천하는 대로 정하고 정한 것을 알려 줘', note: '맡김' }] });
const added = (out) => (out.match(/이 줄을 새로 더함: \{[^\n]*?\}(?=\. 요청 범위)/g) || []).map((s) => JSON.parse(s.slice(s.indexOf('{'))));

test('보내기 전에 번호를 다시 매기면, 빠진 말을 옛 번호로 되돌리라 하지 않고 새 번호로 더하게 함', () => {
  const file = draftFile(rows268(...FIRST));
  assert.equal(run('ask', file).code, 1);
  for (const more of [[], [P(17, { text: '반차를 허용하는가?' })]]) {
    const { out } = resend(file, rows268(...SECOND, ...more));
    assert.doesNotMatch(out, /이 줄로 되돌림/, '고치지 않고 다시 내도 같음');
    assert.match(out, /앞 초안의 물음 "승인 이력의 보관 기간은\?" 이\(가\) 번호를 다시 매기며 빠져[^\n]*#15 은\(는\) 이제 다른 물음이므로 그대로 두고/);
    assert.deepEqual(added(out).map((i) => i.text), [KEEP_15, DAYS_16]);
    assert.equal(new Set(added(out).map((i) => i.n).concat(SECOND.concat(more).map((i) => i.n))).size, 4 + more.length, '있는 번호와도, 서로도 겹치지 않음');
  }
  // 되돌린 뒤 이어 걸릴 것(읽을 조문, 조사 줄)도 같은 글에서 알림
  const { out } = resend(file, rows268(...SECOND));
  assert.match(out, /"승인 이력의 보관 기간은\?"[^\n]*되돌린 줄에 할 일: 조문을 받아 읽은 것이 없어[^\n]*끝내 못 읽었으면 [^\n]*이 줄을 이렇게 바꿈: \{"n":\d+,"kind":"I","text":"승인 이력의 보관 기간 = 법령이 정하는 값을 따름/);
  assert.match(out, /"공휴일은 휴가 일수에서 뺄 것인가\?"[^\n]*research 줄\(예: 1번째 줄\)의 items 에 \d+ 을\(를\) 더하고/);
  // 끝까지 더하지 않아도 조문을 읽지 못한 기간은 묻지 않고 가정으로 냄
  const sent = body(pushed(file, rows268(...SECOND)));
  assert.match(sent, /^\| \d+ \| 승인 이력의 보관 기간 = 법령이 정하는 값을 따름/m);
  assert.doesNotMatch(sent, /^- \*\*#\d+\*\* 승인 이력의 보관/m);
  // 다른 번호로 옮겨 적은 물음은 그 번호를 따라감
  const next = draftFile(rows268(...FIRST));
  assert.equal(run('ask', next).code, 1);
  assert.doesNotMatch(resend(next, rows268(...SECOND, P(20, { text: KEEP_15 }), P(21, { text: DAYS_16 }))).out, /정하는 줄이 없음/);
  assert.match(resend(next, rows268(...SECOND, P(20, { text: '승인 이력을 누가 보는가?' }), P(21, { text: DAYS_16 }))).out, /- #20 의 "보관 기간" 을\(를\) 정하는 줄이 없음\. [^\n]*이 줄로 되돌림: \{"n":20,"text":"승인 이력의 보관 기간은\?"/);
});

test('같은 물음의 두 번호에서 같은 말이 빠지면 하나만 알리고, 앞에서 정한 내용을 그대로 되돌릴 줄에 적음', () => {
  const file = draftFile(rows268(P(16, { text: DAYS_16, decided: '공휴일은 차감하지 않음', how: '추천' }), P(20, { text: REST_20, decided: '주말과 공휴일은 휴가 일수에서 뺌', how: '추천' })));
  assert.equal(run('ask', file).code, 1);
  const lost = resend(file, rows268(P(16, { text: '휴가 일수는 어떻게 세는가?', decided: '달력으로 셈', how: '추천' }), P(20, { text: '휴가 기간 중 주말을 휴가 일수에서 뺄 것인가?', decided: '주말은 휴가 일수에서 뺌', how: '추천' }))).out.split('\n').filter((l) => /정하는 줄이 없음/.test(l));
  assert.equal(lost.length, 1, lost.join('\n'));
  assert.match(lost[0], /이 줄로 되돌림: \{"n":20,[^\n]*"decided":"주말과 공휴일은 휴가 일수에서 뺌","how":"추천","notLaw":"</);
});

test('추천에 맡긴 뒤에는 빠진 물음을 새로 묻지 않고 앞에서 정한 내용으로 닫음. 맡기지 않았으면 물음으로 올림', () => {
  const full = P(20, { text: REST_20, decided: '주말과 공휴일은 휴가 일수에서 뺌', how: '추천' }), half = P(20, { text: '휴가 기간 중 주말을 휴가 일수에서 뺄 것인가?', decided: '주말은 휴가 일수에서 뺌', how: '추천' });
  const step = P(15, { text: STEP, decided: '팀장 1명', how: '사용자 답변' });
  const end = (talk) => { const file = draftFile({ ...told268(step, full), ...talk }); assert.equal(run('ask', file).code, 1); return body(pushed(file, { ...told268(step, half), ...talk })); };
  const out = end({});
  assert.match(out, /^\| 20 \| 휴가 기간 중 주말 같은 쉬는 날을 [^|]* \| 주말과 공휴일은 휴가 일수에서 뺌 \| 추천 \(확인 못 함\) \|$/m);
  assert.doesNotMatch(out, /^- \*\*#/m, '다시 묻지 않음');
  assert.match(out, /- #20 에서 빠진 "공휴일" 을\(를\) 앞에서 정한 내용으로 되살림\(법으로 확인한 것은 아님\)/);
  const open = end({ replies: ['승인은 팀장 한 명만 해'], heard: [{ said: '승인은 팀장 한 명만 해', items: [15] }] });
  assert.match(open, /^- \*\*#21\*\* 휴가 기간 중 주말 같은 [^\n]*\(앞에서 적은 답: "주말과 공휴일은 휴가 일수에서 뺌"\)/m);
});

test('기간을 묻는 줄에 다른 번호의 답이 적히면 돌려보내고, 끝까지 그대로면 확정 글에 싣지 않음', () => {
  const file = draftFile(rows268(P(15, { text: KEEP_15 }), P(24, { text: STEP })));
  const first = body(untilSent(file).out);
  assert.match(first, /^\| 15 \| 승인 이력의 보관 기간 = 법령이 정하는 값을 따름/m);
  const wrong = { ...told268(P(15, { text: KEEP_15, decided: '팀장 1명이 승인', how: '사용자 답변' }), P(24, { text: STEP, decided: '승인 단계는 팀장 1명', how: '사용자 답변' })) };
  wrong.heard[0].items = [15, 24];
  const back = resend(file, wrong, 'final').out;
  assert.match(back, /- #15 정한 내용 "팀장 1명이 승인" 은\(는\) 물음 "승인 이력의 보관 기간은\?" 의 답이 아니고 #24 [^\n]*가정으로 보낸 번호이므로 이 줄로 되돌림: \{"n":15,"text":"승인 이력의 보관 기간 = 법령이/);
  const out = body(pushed(file, wrong, 'final'));
  assert.match(out, /^\| 15 \| 승인 이력의 보관 기간 = 법령이 정하는 값을 따름/m);
  assert.match(out, /^\| 24 \| [^|]* \| 승인 단계는 팀장 1명 \| 사용자 답변/m);
  assert.doesNotMatch(out, /\| 팀장 1명이 승인 \|/);
  for (const decided of ['3년', '퇴사할 때까지', '회사 규정대로', '승인 이력은 지우지 않음', '반년']) {
    const d = told268(P(15, { text: KEEP_15, decided, how: '사용자 답변' }), P(24, { text: STEP, decided: '팀장', how: '추천' }));
    assert.doesNotMatch(ask(d).out, /의 답이 아니고/, decided);
  }
});

test('보낸 번호의 물음만 다른 것으로 바꾸고 답을 그대로 두면 알아보고, 답은 앞의 물음에 남김', () => {
  const due = { decided: '승인 응답 기한 48시간', how: '추천' }, file = asked(E(1), P(16, { text: DUE, ...due }), P(17, { text: '반차를 허용하는가?', decided: '반차 허용', how: '추천' }));
  const d = draft(E(1), P(16, { text: '휴가 신청에 사유를 받는가?', ...due }), P(17, { text: '반차를 허용하는가?', decided: '반차 허용', how: '추천' }));
  assert.match(resend(file, d).out, /- #16 은\(는\) 다른 글로 사용자에게 보낸 번호임\.[^\n]*정한 내용 "승인 응답 기한 48시간" 은\(는\) 앞의 물음의 답이라 옮기지 않고 #16 에 둠/);
  const out = pushed(file, d);
  assert.match(body(out), /^\| 16 \| 승인 응답 기한을 둘 것인가\? \| 승인 응답 기한 48시간 \| 추천/m);
  assert.deepEqual(asks(out), ['- **#18** 휴가 신청에 사유를 받는가?']);
});

test('같은 물음이 두 번호에 있으면 하나로 합치고, 이미 정한 것은 다시 묻지 않음', () => {
  const twice = (more) => draft(E(1), P(2, { text: '신청 화면에 잔여 일수를 보여 주는가?', ...more }), P(3, { text: '잔여 일수를 신청 화면에 보여 주는가?' }));
  refused(twice({}), /- #3 은\(는\) #2 과 같은 물음임\. [^\n]*이렇게 바꿈: \{"n":3,[^\n]*"removed":"#2 과 같은 물음"\}/);
  refused(twice({ decided: '보여 줌', how: '추천' }), /- #3 은\(는\) #2 과 같은 물음임\(이미 "보여 줌" \(으\)로 정함\)/);
  const file = draftFile(twice({ decided: '보여 줌', how: '추천' })), out = body(untilSent(file).out);
  assert.match(out, /\*\*모호도 0\/2 = 0\.0%\*\*[^]*삭제 1: #3 "[^"]*" 겹침\(#2 과 같은 물음\)/);
  passes(draft(E(1), P(2, { text: '병가를 휴가 일수에서 빼는가?' }), P(3, { text: '반차를 휴가 일수에서 빼는가?' })));
});

test('짝을 견줄 때 정한 내용에 물음의 말이 거의 없으면 물음도 보임', () => {
  const d = { ...draft(E(1), P(2, { text: '승인자는 누구인가?', decided: '팀장', how: '사용자 답변' }), P(3, { text: '사용 기기는?', decided: '사용 기기는 PC', how: '사용자 답변' })), replies: ['팀장이 승인하고 기기는 PC 야'], heard: [{ said: '팀장이 승인하고 기기는 PC 야', items: [2, 3] }] };
  assert.match(once(ROOT, 'ask', draftFile(d)).out, /-> #2 "팀장" \(물음은 "승인자는 누구인가\?"\), #3 "사용 기기는 PC"\n/);
});

test('note 가 없는 관행은 보낼 글에도 그 까닭으로 나옴', () => {
  const file = draftFile(withMasters([{ m: 'M-2', practice: '승인자를 한 명으로 둔다', verdict: '적용', items: [] }]));
  assert.match(body(untilSent(file).out), /^- 전문가 작업 방식 의 M-2: items\(반영한 번호\)와 note\(까닭\)가 모두 비어 있음$/m);
});

test('fetch 는 주소의 한글을 인코딩해 보내고, 찾은 말이 든 문장을 둘레 글보다 먼저 모두 냄', async () => {
  const seen = [], filler = '<p>다른 조문</p>'.repeat(1500);
  const server = http.createServer((q, s) => { seen.push(q.url); s.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); s.end('<html><body><p>제55조(휴일) 휴일을 보장한다.</p>' + filler + '<p>앞 문장이다. 제30조(휴일) 법 제55조제2항 본문의 휴일은 공휴일을 말한다. 뒤 문장이다.</p>' + filler + '</body></html>'); });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const dir = fs.mkdtempSync(path.join(ROOT, 'banker-interview-')), url = 'http://127.0.0.1:' + server.address().port + '/법령?lsNm=근로기준법&q=%EB%B2%95#머리';
  try {
    const out = await new Promise((done) => execFile(process.execPath, [TOOL, 'fetch', path.join(dir, 'items.json'), url, '--find', '휴일'], { cwd: ROOT, env: ENV, encoding: 'utf8' }, (e, got) => done(got)));
    assert.deepEqual(seen, [encodeURI('/법령?lsNm=근로기준법') + '&q=%EB%B2%95'], out);
    const top = out.split('\n').slice(0, 6).join('\n');
    assert.match(top, /\n {2}\d+: 제55조\(휴일\) 휴일을 보장한다\.\n {2}\d+: 제30조\(휴일\) 법 제55조제2항 본문의 휴일은 공휴일을 말한다\.\n--- /);
  } finally { server.close(); }
});

// 2026-12-28 Rocky 8 세션(269r): 연 것은 법령뿐인데, "3곳부터 센다" 는 안내를 받고 까닭을 "3곳 열어 읽지 못함" 으로 고쳐 적어 거짓이 글에 나감
const LAW_ONLY = LAW_URL('근로기준법', '006000'), NOT_OPENED = '전문가 그룹의 쪽을 열지 않음(이 대화의 기록에서 셈. 항목 조사에 쓴 법령은 세지 않음)';
const lawOnly = (failed, opened) => ({ ...draft(E(1, { url: LAW_ONLY }), P(2)), research: [{ items: [1], opened: [LAW_ONLY], result: '제60조를 읽음' }], masters: { failed, opened } });
const SEARCHED_ONCE = [toolRow(1, 'q', 'WebSearch', { query: 'leave request approval workflow' }), resultRow(1, 'q', 'x')], LAW_LOG = SEARCHED_ONCE.concat(visit(2, 'w', LAW_ONLY));
test('열지 않은 곳을 열었다거나 읽지 못했다는 까닭은 돌려보내고, 그대로면 기록에서 센 사실로 바꿔 적음', () => logged(LAW_LOG, [], () => {
  for (const lie of ['전문가 그룹 1차 자료를 3곳 열어 읽지 못함', '전문가 그룹의 본문을 읽지 못함', '그룹 세 곳을 열었으나 관행이 없음']) {
    const file = draftFile(lawOnly(lie + '. 검색 결과는 벤더 블로그뿐임')), first = runIn(ROOT, 'ask', file);
    assert.equal(first.code, 1, first.out);
    assert.match(first.out, /masters 의 까닭이 기록과 다름\. 이 대화에서 연 쪽은 법령을 빼고 0곳임[^\n]*failed 를 이 글로 바꿈: "전문가 그룹의 쪽을 열지 않음/, lie);
    const sent = untilSent(file).out;
    assert.ok(body(sent).includes('\n- 까닭: ' + NOT_OPENED + '. 검색 결과는 벤더 블로그뿐임\n'), sent);
    assert.ok(!body(sent).includes(lie), lie);
    assert.match(sent, /^\[알림\] masters 의 failed 가 기록과 달라[^\n]*글 아래에 더하는 말에도/m);
  }
}));
test('까닭의 수만 고쳐 적어도 지나가지 않고, 확정 글에도 센 사실이 나감', () => logged(LAW_LOG, [], () => {
  const file = draftFile(lawOnly('본문을 읽지 못함'));
  assert.equal(runIn(ROOT, 'ask', file).code, 1);
  const out = pushed(file, lawOnly('전문가 그룹 1차 자료를 3곳 열어 읽지 못함'));
  assert.ok(body(out).includes(NOT_OPENED), out);
  assert.doesNotMatch(body(out), /3곳 열어/);
  const d = lawOnly('전문가 그룹 1차 자료를 3곳 열어 읽지 못함');
  Object.assign(d.items[1], DONE);
  Object.assign(d, HEARD(d.items));
  const end = body(pushed(file, d, 'final'));
  assert.match(end, /- 항목 조사에 쓴 주소 밖에 연 곳: 없음\n/);
  assert.doesNotMatch(end, /3곳|못함\. 전문가/);
}));
test('모자란 곳을 여는 명령은 하나만 보이고, 그 명령에 든 자리의 수는 더 열 곳의 수와 같음', () => logged(LAW_LOG.concat(lfmRun(PLACES.slice(0, 1))), [], () => {
  const file = draftFile(lawOnly('그룹을 3곳 채우지 못함', [{ url: PLACES[0], result: '읽음' }])), out = runIn(ROOT, 'ask', file).out;
  const line = out.split('\n').find((l) => l.startsWith('[다음 할 일]'));
  assert.match(line, /다른 그룹이 직접 공개한 글을 2곳 더[^\n]*여는 명령은 이것 하나: node "[^"]*interview\.mjs" fetch "[^"]*items\.json" "<주소 1>" "<주소 2>" --find "<찾을 말>"/);
  assert.equal(line.split(' fetch "').length, 2, line);
}));
test('사실대로 적은 까닭은 돌려보내는 말도 바꿔 적는 일도 없음. 기록이 없는 실행도 같음', () => {
  const read = PLACES.map((url) => ({ url, result: '읽음' })), three = '전문가 그룹의 글을 3곳 열어 읽었으나 관행이 겹치지 않음';
  logged(LAW_LOG.concat(lfmRun(PLACES)), [], () => assert.ok(passes(lawOnly(three, read)).includes('조사 못 함: ' + three)));
  logged(LAW_LOG, [], () => {
    for (const why of ['전문가 그룹의 쪽을 열지 않음', '연 그룹이 3곳이 되지 않음. 전문가 그룹의 글은 열지 않음']) {
      const out = untilSent(draftFile(lawOnly(why))).out;
      assert.ok(body(out).includes('까닭: ' + why + '\n'), out);
      assert.doesNotMatch(out, /기록과 달/);
    }
  });
  assert.doesNotMatch(untilSent(draftFile(lawOnly('그룹 3곳을 열어 읽지 못함'))).out, /기록과 달|기록에서 셈/);
});
test('새 세션에서 이어 가도 앞에서 연 전문가의 쪽을 셈', () => {
  const why = '전문가 그룹의 글을 3곳 열어 읽었으나 관행이 겹치지 않음', file = draftFile(lawOnly(why, PLACES.map((url) => ({ url, result: '읽음' }))));
  logged(LAW_LOG.concat(lfmRun(PLACES)), [], () => assert.equal(runIn(ROOT, 'ask', file).code, 0));
  logged(LAW_LOG, [], () => { const out = untilSent(file).out; assert.ok(body(out).includes(why), out); assert.doesNotMatch(out, /기록과 달/); });
});

test('masters 에 적었으나 연 기록이 없는 주소는 세지 않고 이름을 밝힘. 관행의 출처로 적으면 돌려보냄', () => logged(LAW_LOG.concat(lfmRun(PLACES.slice(0, 2))), [], () => {
  const file = draftFile(lawOnly('관행을 세우지 못함', PLACES.map((url) => ({ url, result: '읽음' })))), out = runIn(ROOT, 'ask', file).out;
  assert.match(out, /센 것 2곳[^\n]*masters 에 적은 https:\/\/ko\.wikisource\.org\/[^ ]* 은\(는\) 세션 기록에 연 자취가 없어 세지 않음/);
  assert.match(body(untilSent(file).out), /\n- 연 곳 2곳: [^\n]*\n(?:- [^\n]*\n)*- 적혀 있으나 연 기록이 없는 곳: https:\/\/ko\.wikisource\.org\//);
  const row = (url) => ({ ...lawOnly(''), masters: [{ m: 'M-1', practice: '승인자를 한 명으로 둔다(' + url + ')', verdict: '적용', items: [2] }] });
  refused(row('https://made-up.example/handbook'), /masters 의 M-1: https:\/\/made-up\.example\/handbook 은\(는\) 세션 기록에 연 자취가 없음/);
  assert.doesNotMatch(ask(row(PLACES[0])).out, /연 자취가 없음/);
}));

test('조사 결과 칸에 연 것보다 많은 수나 하지 않은 웹 검색을 적으면 돌려보냄', () => {
  const said = (result) => ({ ...lawOnly(''), masters: MASTERS, research: [{ items: [1], opened: [LAW_ONLY], result }] });
  logged(visit(2, 'w', LAW_ONLY), [], () => {
    refused(said('다섯 곳을 열어 읽음. 모두 같은 답임'), /research 의 1번째 줄[^\n]*result 는 5곳을 열었다고 하나 이 대화의 기록에서 연 곳은 1곳임/);
    refused(said('웹 검색으로 다른 예외가 없음을 확인함'), /result 는 웹 검색을 했다고 하나 이 대화의 기록에 검색이 없음/);
    for (const result of ['제60조를 읽음. 신청 3곳에서 15일로 같음', '한 곳을 열어 읽음', '웹 검색을 하지 않음. 조문만 읽음']) passes(said(result));
  });
  logged(LAW_LOG, [], () => passes(said('웹 검색으로 다른 예외가 없음을 확인함')));
});

// 지난 기록(212r, 91, 142w): 폴더 목록에서 이름만 본 파일을 "읽음" 으로 적음
test('읽은 자취가 없는 저장소 파일을 연 것으로 적으면 돌려보내고, 끝까지 남으면 열지 않은 것으로 적음', () => {
  const cwd = fs.mkdtempSync(path.join(ROOT, 'repo-')), name = 'src/pages/notice.tsx', line = 'export default function NoticePage() { return null; }';
  const page = () => { const d = oneRow(name, '공지 화면의 꼴을 읽음'); d.research.push({ items: [1], opened: [LAW_ONLY], result: '제60조를 읽음' }); return d; };
  fs.mkdirSync(path.join(cwd, 'src', 'pages'), { recursive: true });
  fs.writeFileSync(path.join(cwd, name), line + '\n');
  const file = draftFile(page()), listed = LAW_LOG.concat(bash('ls src/pages', 'notice.tsx'));
  logged(listed, [], () => {
    const first = runIn(cwd, 'ask', file);
    assert.equal(first.code, 1, first.out);
    assert.match(first.out, /research 의 1번째 줄: src\/pages\/notice\.tsx 은\(는\) 세션 기록에 읽은 자취가 없음/);
    let sent = first;
    for (let i = 0; i < 6 && sent.code; i++) sent = runIn(cwd, 'ask', file);
    assert.match(body(sent.out), /^\| 2 \| 연 것 없음 \| [^\n]*\(열지 않음: src\/pages\/notice\.tsx\)/m);
  });
  for (const rows of [bash('cat ' + name, line), bash('git grep -n Notice', 'a.tsx:1:' + line), [toolRow(5, 'b', 'Read', { file_path: path.join(cwd, name) }), resultRow(5, 'b', line)]]) {
    logged(LAW_LOG.concat(rows), [], () => { const r = runIn(cwd, 'ask', draftFile(page())); assert.equal(r.code, 0, r.out); });
  }
  assert.equal(runIn(cwd, 'ask', draftFile(page())).code, 0, '기록이 없으면 가리지 않음');
});

// 269r: "1년간 … 행사하지" 로 줄여 1년 미만 근로자의 소멸 시점을 정한 괄호가 빠짐
const EXPIRE = '⑦ 제1항ㆍ제2항 및 제4항에 따른 휴가는 1년간(계속하여 근로한 기간이 1년 미만인 근로자의 제2항에 따른 유급휴가는 최초 1년의 근로가 끝날 때까지의 기간을 말한다) 행사하지 아니하면 소멸된다. 다만, 사용자의 귀책사유로 사용하지 못한 경우에는 그러하지 아니하다.';
test('인용에서 줄인 대목에 대상이나 조건이 있으면 견줄 때 알리고, 그대로면 보낼 글에 그 대목을 함께 실음', () => {
  const cut = (basis) => draftFile({ ...draft(E(1, { url: LAW_ONLY, text: '안 쓴 휴가의 소멸 = 1년', basis })), research: [{ items: [1], opened: [LAW_ONLY], result: '제60조를 읽음' }] });
  const send = (basis, page = EXPIRE) => { const file = cut(basis); keep(path.dirname(file), LAW_ONLY, page); return [once(ROOT, 'ask', file).out, body(untilSent(file).out)]; };
  const [told, text] = send('제60조 제7항 “휴가는 1년간 … 행사하지 아니하면 소멸된다”');
  assert.match(told, /인용에서 줄인 대목에 대상이나 조건이 있음: “\(계속하여 근로한 기간이 1년 미만인 근로자의[^\n]*기간을 말한다\)”/);
  assert.match(text, /\(줄인 대목: “\(계속하여 근로한 기간이 1년 미만인 근로자의[^\n]*기간을 말한다\)”\)/);
  const whole = EXPIRE.slice(2, EXPIRE.indexOf(' 다만'));
  for (const [basis, page] of [['제60조 제7항 “' + whole + '”'], ['제60조 제7항 “휴가는 … 소멸된다”', '⑦ 휴가는 그 해의 끝에 모두 소멸된다.']]) send(basis, page).forEach((out) => assert.doesNotMatch(out, /줄인 대목/, basis));
});

// 2026-12-28 Windows 세션(269w): 법 전체를 받아 제42조와 제55조를 읽고도 시행령은 열지 않은 채 "시행령 미확인", "시행령은 확인하지 않음" 이라 적어,
// 시행령이 정한 보관 기간과 공휴일을 사용자에게 물음
const ROW_269 = { text: '신청 기록은 몇 년 보관하는가?', notLaw: '근로기준법 제42조는 근로자 명부와 대통령령으로 정하는 근로계약 서류를 3년 보존하라고 정함. 휴가 신청 기록이 그 서류에 드는지는 시행령과 법적 판단이 필요해 사람에게 넘김' };
const DAY_269 = { text: '공휴일을 연차 일수에서 뺄 것인가?', notLaw: '제60조 본문은 공휴일을 말하지 않음. 차감 여부는 회사의 취업규칙이나 정책이 정하는 사항이라 사람이 고름' };
const SAID_42 = '제42조(계약 서류의 보존): 근로자 명부와 대통령령으로 정하는 근로계약 서류를 3년 보존. 휴가 신청 기록이 이 서류에 드는지는 조문만으로 확정 못 함';
const NO_60 = '근로기준법 제60조 원문을 읽음. 제60조 본문에는 공휴일 언급이 없음';
const TWO_269 = [[24, ROW_269], [21, DAY_269], [17, { text: '휴가 승인은 누가 하는가?' }], [18, { text: '휴가를 반려할 때 사유를 받는가?' }], [19, { text: '휴가 종류는 무엇인가?' }]];
const draft269 = (told24, told21, more = []) => actDraft(TWO_269, [[[1, 21], [LAW_ONLY], NO_60 + told21], [[24], [ACT], SAID_42 + told24]].concat(more));
const LOG_269 = LAW_LOG.concat(visit(3, 'a', ACT)), opens = (n) => new RegExp('^- #' + n + ' 하위 법령을 연 자취가 없음[^\\n]*근로기준법 시행령 에서 그 대목을 읽음: node "[^"]*" fetch "[^"]*items\\.json" "https://www\\.law\\.go\\.kr/LSW/lsLinkProc\\.do\\?lsNm=[^"&]*&mode=10" --find "(?:보존|휴일)"', 'm');

test('시행령을 낱말로만 적고 연 기록이 없으면 사람에게 넘기는 것을 받지 않고 여는 명령을 보임. 열어 읽으면 조문의 가정으로 바꿈', () => {
  for (const [told24, told21] of [['(시행령 미확인)', '. 시행령은 확인하지 않음'], ['. 시행령에서 정함', '. 시행령이 정할 수 있음'], ['. 시행령을 확인하지 못함', '. 시행령은 찾지 못함']]) logged(LOG_269, [], () => {
    const back = once(ROOT, 'ask', withPages(draft269(told24, told21), { [ACT]: ACT_TEXT })).out;
    assert.match(back, opens(24), told24);
    assert.match(back, opens(21), told21);
  });
  logged(LOG_269.concat(visit(4, 'r', RULES)), [], () => {
    const file = withPages(draft269('(시행령 미확인)', '. 시행령은 확인하지 않음'), BOTH), back = once(ROOT, 'ask', file).out;
    assert.equal(answersIn(back, 24)[0].text, '신청 기록의 보존 기간 = 3년');
    assert.match(answersIn(back, 21)[0].text, /^공휴일은 연차에서 차감하지 않음/);
    assert.doesNotMatch(body(untilSent(file).out), /\*\*#2[14]\*\*/, '끝까지 고치지 않아도 묻지 않음');
  });
});
test('기록이 없는 실행도 "미확인" 은 읽은 것으로 보지 않고, 열었으나 받지 못했으면 지나감', () => {
  assert.match(once(ROOT, 'ask', withPages(draft269('(시행령 미확인)', '. 시행령은 확인하지 않음'), { [ACT]: ACT_TEXT })).out, opens(24));
  logged(LOG_269.concat(visit(4, 'r', RULES, 500)), [], () => {
    const file = withPages(draft269('. 시행령은 열었으나 본문을 확인하지 못함', '. 시행령을 확인하지 못함'), { [ACT]: ACT_TEXT }), out = runIn(ROOT, 'ask', file).out;
    assert.doesNotMatch(out, /연 자취가 없음/);
  });
});
test('시행령을 끝까지 열지 않으면 보관 기간은 가정으로 옮기고, 남은 물음에는 하위 법령을 확인하지 못했다고 적음', () => logged(LOG_269, [], () => {
  const file = withPages(draft269('(시행령 미확인)', '. 시행령은 확인하지 않음'), { [ACT]: ACT_TEXT }), out = body(untilSent(file).out);
  assert.match(out, /^\| 24 \| [^|]*보관[^|]*= 법령이 정하는 값을 따름[^|]*\| I[^|]*\| 본문 확인 못 함\. 근로기준법 시행령에서/m);
  assert.match(out, /^- \*\*#21\*\* 공휴일을 [^\n]*\[P, 하위 법령을 확인하지 못함\]$/m);
  assert.doesNotMatch(out, /\*\*#24\*\*/);
}));
test('맡기는 말의 여러 꼴과 고시를 알아보고, 고시는 이름을 찾아 열게 함', () => {
  const rule = LAW_URL('산업안전보건법'), said = (text) => lawAsk(PERIOD, [[rule, '보존을 읽음']], { [rule]: '제1조(서류의 보존) ' + text }).out;
  assert.match(said('서류의 보존 기간은 대통령령으로 정한다.'), /산업안전보건법 시행령 에서/);
  assert.match(said('서류의 보존 기간은 고용노동부령으로 따로 정한다.'), /산업안전보건법 시행규칙 에서/);
  assert.match(said('서류의 보존 기간은 고용노동부장관이 정하여 고시한다.'), /"산업안전보건법 고시 보존" 을\(를\) 검색해 [^\n]*fetch "[^"]*" "<찾은 고시의 주소>" --find "보존"/);
});
test('fetch 는 찾은 말이 든 조문이 하위 법령에 맡겼으면 그 자리에서 여는 명령을 냄', async () => {
  const server = http.createServer((q, s) => { s.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); s.end('<html><body>' + ACT_TEXT.split('\n\n').map((p) => '<p>' + p + '</p>').join('') + '</body></html>'); });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const dir = fs.mkdtempSync(path.join(ROOT, 'banker-interview-')), url = 'http://127.0.0.1:' + server.address().port + '/LSW/lsLinkProc.do?lsNm=근로기준법&mode=10';
  const call = (find) => new Promise((done) => execFile(process.execPath, [TOOL, 'fetch', path.join(dir, 'items.json'), url, '--find', find], { cwd: ROOT, env: ENV, encoding: 'utf8' }, (e, out) => done(out)));
  try {
    const hint = (await call('보존')).split('\n').filter((l) => l.startsWith('[하위 법령에 맡김]'));
    assert.equal(hint.length, 1);
    assert.match(hint[0], /“제42조[^”]*3년간 보존하여야 한다\.”[^\n]*사람에게 묻기 전에 근로기준법 시행령 에서 그 대목을 읽음: node "[^"]*" fetch "[^"]*items\.json" "https:\/\/www\.law\.go\.kr\/[^"]*" --find "보존"$/);
    assert.doesNotMatch(await call('통화'), /하위 법령에 맡김/);
  } finally { server.close(); }
});

test('공휴일을 빼는지가 두 가지로 읽히는 결정은 한쪽으로 적게 함', () => {
  const day = (decided) => { const d = lawDraftOff(decided); return once(ROOT, 'final', d).out; };
  assert.match(day('공휴일은 신청자가 고른 날짜에 포함되지 않으면 차감하지 않음. 신청 날짜 수만 셈'), /#2 정한 내용 "[^"]*" 은\(는\) [^\n]*두 가지로 읽힘/);
  for (const decided of ['공휴일은 연차에서 차감하지 않음', '공휴일도 차감함', '연차 신청 기간에 공휴일이 있으면 그날은 차감하지 않음']) assert.doesNotMatch(day(decided), /두 가지로 읽힘/, decided);
});
function lawDraftOff(decided) {
  const make = (more) => ({ ...draft(E(1), P(2, { ...DAY_269, ...more })), research: [{ items: [1], opened: ['https://example.com/a'], result: '읽음' }, { items: [2], opened: [LAW_ONLY], result: '제60조는 휴일 차감을 정하지 않음' + SMALL }] });
  const file = draftFile(make({}));
  untilSent(file);
  save(file, { ...make({ decided, how: '추천' }), replies: ['추천대로 해'], heard: [{ said: '추천대로 해', note: '맡김' }] });
  return file;
}

// 269w: "단계적으로 확대" 를 #23 에 반영했다고 적었는데 #23 은 "단계적 출시 없이 전 직원 일괄 출시" 로 정함
const STAGED = { m: 'M-1', practice: '부분 배포 후 평가를 거쳐 단계적으로 확대(canarying)', verdict: '조정', items: [2] };
test('반영했다는 번호가 그 관행을 하지 않기로 정했으면 돌려보내고, 끝까지 그대로면 따르지 않았다고 적음', () => {
  const made = (decided, row) => { const d = { ...draft(E(1), P(2, { text: '단계적 출시(일부 직원 먼저 열기)를 할 것인가?', decided, how: '추천' })), masters: [{ ...STAGED, ...row }] }; return { ...d, ...HEARD(d.items) }; };
  const final = (d) => { const file = draftFile(draft(E(1), P(2, { text: '단계적 출시(일부 직원 먼저 열기)를 할 것인가?' }))); untilSent(file); save(file, d); return file; };
  for (const decided of ['80명 규모라 단계적 출시 없이 전 직원 일괄 출시', '단계적 출시는 하지 않음']) {
    const file = final(made(decided)), back = once(ROOT, 'final', file);
    assert.equal(back.code, 1, back.out);
    assert.match(back.out, /masters 의 M-1: "조정" 이고 /, decided);
    const row = JSON.parse(/이렇게 바꿈: (\{"m":"M-1".*?\})\. 고쳐서/.exec(back.out)[1]);
    assert.deepEqual([row.verdict, row.items], ['제외', []]);
    const kept = body(untilSent(file, 'final').out);
    assert.match(kept, /^- M-1 조정: [^\n]* \(#2 은\(는\) "[^"]*" \(으\)로 정해 이 관행을 따르지 않음\)$/m);
    assert.doesNotMatch(kept, /반영 #2/);
    assert.match(body(pushed(file, { ...made(decided), masters: [row] }, 'final')), /^- M-1 제외: [^\n]*#2 에서 /m);
  }
  for (const [decided, row] of [['팀장부터 단계적으로 연다. 첫 주에는 다른 팀에 열지 않음'], ['단계적 출시 없이 일괄 출시', { note: '80명이라 한 번에 열고 첫 주에 평가만 함' }], ['승인 이력은 지우지 않음', { practice: '승인 단계를 하나로 줄인다' }], ['2단계 승인 없이 팀장 1명', { practice: '승인 단계를 줄인다' }], ['오류 메시지는 문제를 가리키고 해결을 제안함', { practice: '오류 메시지는 문제를 가리키고 해결을 제안함' }]]) {
    assert.match(body(untilSent(final(made(decided, row)), 'final').out), /^- M-1 조정: [^\n]*\(반영 #2 /m, decided);
  }
});

// 269mx: "요구사항을 마치기 전에 더 조사함" 이라고 보낸 뒤 더 열지 않고 M-1, M-2 를 적어, 마지막 글에 마치지 못했다는 말이 없음
test('더 조사한다고 보낸 뒤로 연 쪽이 없으면 마지막 글이 그 사실을 적음. 더 열었거나 기록이 없으면 적지 않음', () => {
  const first = lawOnly('관행을 세우지 못함', [{ url: PLACES[0], result: '읽음' }]), done = lawOnly(''), log = LAW_LOG.concat(lfmRun(PLACES.slice(0, 1)));
  Object.assign(done.items[1], DONE);
  Object.assign(done, HEARD(done.items), { masters: MASTERS });
  const file = draftFile(first), end = () => body(pushed(file, done, 'final'));
  logged(log, [], () => {
    assert.match(body(untilSent(file).out), /조사를 마치지 못함\. 요구사항을 마치기 전에 더 조사함/);
    const out = end();
    assert.match(out, /^- M-1 제외: [^\n]*\n- 앞의 글에서 더 조사한다고 했으나 그 뒤로 연 쪽이 없음/m);
    assert.match(out, /- 판정: 통과 \(전문가 작업 방식은 조사를 마치지 못함\)/);
    assert.match(end(), /그 뒤로 연 쪽이 없음/, '다시 내도 같음');
  });
  logged(log.concat(visit(30, 'more', PLACES[1])), [], () => assert.doesNotMatch(end(), /마치지 못함|연 쪽이 없음/));
  const blind = draftFile(first);
  untilSent(blind);
  assert.doesNotMatch(body(pushed(blind, done, 'final')), /연 쪽이 없음/);
});

// 270w: 두 물음이 든 #7 을 나누며 번호를 모두 다시 매기자, #9 와 #10 에 나눠 물은 것을 "둘이면 몇 시간/일 후인가" 가 빠진 것으로 보고
// 합친 물음을 #19 로 또 물으면서 "어느 줄에도 없음" 이라고 함
const HANDOFF = '승인자가 응답하지 않을 때 대리 승인자 지정과 자동 넘김 시한을 둘 것인가? 둘이면 몇 시간/일 후인가?';
const BEFORE_270 = [E(1), P(2, { text: '승인 단계는 직속 관리자 1단계만 두는가?' }), P(3, { text: HANDOFF }), P(4, { text: '신청자는 본인 신청만 하고, 팀장이 승인하는가?' }), P(5, { text: '반차(반일)와 시간 단위 휴가를 이번 범위에 넣는가?' })];
const AFTER_270 = (...split) => [E(1), I(2), P(3, { text: BEFORE_270[1].text }), ...split.map((text, k) => P(4 + k, { text })), P(4 + split.length, { text: '신청자는 본인 것만 신청하고, 팀장이 승인하는가?' }), P(5 + split.length, { text: BEFORE_270[4].text })];
const PROXY = '승인자가 응답하지 않을 때 대리 승인자를 지정하는가?', DELAY = '승인자가 응답하지 않을 때 몇 시간(또는 며칠) 뒤에 다음 사람에게 넘기는가?';
test('물음 하나를 두 번호로 나누고 번호를 다시 매겨도 말이 빠진 것으로 보지 않음. 정말 빠졌으면 한 번만 되살려 묻고, 없다는 말을 함께 내지 않음', () => {
  const file = draftFile(draft(...BEFORE_270)), renamed = draftFile(draft(...BEFORE_270));
  assert.match(run('ask', file).out, /- #3 질문이 둘 이상임/);
  assert.equal(run('ask', renamed).code, 1);
  const good = resend(file, draft(...AFTER_270(PROXY, DELAY)));
  assert.doesNotMatch(good.out, /어느 줄에도 없음|나눠 적은 줄에 없음/);
  assert.deepEqual(asks(untilSent(file).out).filter((s) => s.includes('응답하지')), [`- **#4** ${PROXY}`, `- **#5** ${DELAY}`]);
  assert.match(resend(renamed, draft(...AFTER_270(PROXY))).out, /앞 초안의 "둘이면 몇 시간\/일 후인가" 이\(가\) 어느 줄에도 없음/, '"시간 단위 휴가" 의 시간은 이 물음의 것이 아님');
  const sent = body(untilSent(renamed).out);
  assert.equal(sent.split(HANDOFF).length, 2);
  assert.doesNotMatch(sent, /어느 줄에도 없음/);
});

// 168mx: 여러 줄이 나눠 묻는데 합친 물음을 새 번호로 또 물음. 125mr: 다시 매긴 번호의 "언어 = TypeScript" 를 있던 줄로 보고 나눠 적은 줄에 없다고 함
test('말을 바꿔 여러 줄로 나눠 물은 것은 새로 묻지 않고 그 번호를 한 번만 알림. 다시 매긴 번호의 새 줄도 나눠 적은 줄로 봄', () => {
  const whole = '신청 입력은 어떤 정보가 필요한가? (날짜/시간, 사유, 첨부 등) 사유는 선택/필수/미수집 중 무엇인가?';
  const split = ['신청 시 날짜와 시간 단위를 어떻게 입력해야 하나?', '신청 사유를 수집할까?', '신청 사유를 수집한다면 필수 입력으로 할까?', '신청 시 증빙 파일 첨부를 허용할까?'].map((text, k) => P(2 + k, { text }));
  const file = draftFile(draft(E(1), P(2, { text: whole })));
  assert.equal(run('ask', file).code, 1);
  resend(file, draft(E(1), ...split));
  const sent = body(untilSent(file).out);
  assert.doesNotMatch(sent, /신청 입력은 어떤 정보가 필요한가\?/);
  assert.match(sent, /- 앞 초안의 "첨부 등\) 사유는 선택\/필수\/미수집 중 무엇인가" 은\(는\) #2, #3, #4, #5 에 나눠 물음/);
  assert.doesNotMatch(body(untilSent(file).out), /나눠 물음/, '다음 글에서는 다시 알리지 않음');
  const stack = draftFile(draft(E(1), I(2, { text: '구현 기술 = React 19 및 TypeScript, 서버 Node 22' }), P(3), P(4, { text: '알림은 메일로만 보내는가?' })));
  assert.equal(run('ask', stack).code, 1);
  const rows = ['프론트엔드 = React 19', '언어 = TypeScript', '서버 = Node 22'].map((text, k) => I(2 + k, { text }));
  assert.doesNotMatch(resend(stack, draft(E(1), ...rows, P(5), P(6, { text: '알림은 메일로만 보내는가?' }))).out, /나눠 적은 줄에 없음|어느 줄에도 없음/);
});

// 270r: 두 조문을 다 읽고 "여기에 들지 않음: 차감 여부는 나오지 않음" 이라 적자 검사가 꺼져, 공휴일을 뺄지가 물음으로 나가고 "추천으로 정한 것" 이 됨
test('유급휴일로 정한 날을 연차에서 뺄지는 "여기에 들지 않음" 으로 지나가지 못하고, 끝까지 고치지 않으면 가정으로 바꿔 냄', () => {
  const READ = '법 제55조 ②와 시행령 제30조 ②를 읽음. 시행령이 휴일을 관공서의 공휴일과 대체공휴일로 정함.', NOT_THERE = ' 휴가 일수에서 뺄지는 두 조문 모두 정하지 않음. 여기에 들지 않음: 차감 여부는 제55조 ②와 시행령 제30조 ②에 나오지 않음(19번은 P)';
  const row = { text: '법정 공휴일을 휴가 일수에서 뺄지?', notLaw: '제55조 ②는 유급 보장만 정하고 휴가 일수 차감 방식은 정하지 않음' };
  const file = withPages(actDraft([[19, row]], [[[19], [ACT, RULES], READ + NOT_THERE]]), BOTH), back = once(ROOT, 'ask', file);
  assert.equal(back.code, 1, back.out);
  assert.match(answersIn(back.out, 19)[0].text, /^공휴일은 연차에서 차감하지 않음/);
  assert.match(back.out, /차감할지가 조문에 나오지 않는다는 것은 까닭이 아님\. 주말이나 회사가 정한 휴무일은 이 줄과 따로 물음/);
  const sent = body(untilSent(file).out);
  assert.match(sent, /^\| 19 \| 공휴일은 연차에서 차감하지 않음[^|]*\| E \|[^\n]*제30조 “② 법 제55조제2항/m);
  assert.doesNotMatch(sent, /\*\*#19\*\*|두 조문 모두 정하지 않음|여기에 들지 않음/);
  assert.ok(sent.includes(READ), '읽은 것을 적은 문장은 남김');
  for (const [text, result] of [['주말을 휴가 일수에서 뺄지?', READ + ' 주말은 여기에 들지 않음'], ['병가 기간에서 공휴일을 뺄지?', READ + ' 병가는 여기에 들지 않음'], [row.text, READ + ' 상시 4명 이하 사업장이라 여기에 들지 않음']]) {
    const r = runIn(ROOT, 'ask', withPages(actDraft([[19, { text, notLaw: '회사가 고름' }]], [[[19], [ACT, RULES], result]]), BOTH));
    assert.ok(r.code === 0 && body(r.out).includes('**#19** ' + text), text + '\n' + r.out);
  }
});

// 270r: 보낸 #20 을 지키려고 #18 에 있던 연차 소멸을 #29 로 또 적어 전체 수가 하나 늘어남
const LAPSE = { url: LAW_URL('근로기준법', '006000'), basis: '제60조 ⑦ “… 행사하지 아니하면 소멸된다. 다만, 사용자의 귀책사유로 사용하지 못한 경우에는 그러하지 아니하다.”' };
const LAPSE_18 = E(18, { ...LAPSE, text: '미사용 연차 소멸 = 1년간 행사하지 않으면 소멸(사용자 귀책 사유는 제외)' });
const LAPSE_WHOLE = '“⑦ 제1항ㆍ제2항 및 제4항에 따른 휴가는 1년간(계속하여 근로한 기간이 1년 미만인 근로자의 제2항에 따른 유급휴가는 최초 1년의 근로가 끝날 때까지의 기간을 말한다) 행사하지 아니하면 소멸된다. 다만, 사용자의 귀책사유로 사용하지 못한 경우에는 그러하지 아니하다.”';
const lapseDraft = (...rows) => ({ items: [I(1), LAPSE_18, ...rows], research: [{ items: [LAPSE_18, ...rows].map((i) => i.n), opened: [LAPSE.url], result: '제60조를 읽음' }] });
test('같은 조문의 같은 구절로 같은 사실을 적은 가정은 하나로 합쳐 셈. 한 구절에서 다른 사실을 옮긴 줄은 그대로 둠', () => {
  const again = E(29, { ...LAPSE, basis: LAPSE_WHOLE, text: '1년간 행사하지 않은 연차는 소멸한다(사용자 귀책 제외)' }), third = E(30, { ...LAPSE, basis: LAPSE_WHOLE, text: '제60조 ①·②·④에 따른 휴가는 1년간 행사하지 않으면 소멸한다' });
  const merged = P(20, { text: '미사용 연차를 다음 해로 이월할지?', removed: '#29 과 같은 물음' }), file = draftFile(lapseDraft(again, merged, third)), back = run('ask', file);
  assert.equal(back.code, 1, back.out);
  assert.match(back.out, /- #29 은\(는\) #18 [^\n]*"removed":"#18 과 같은 내용"/);
  assert.match(back.out, /- #30 은\(는\) #18 [^\n]*"removed":"#18 과 같은 내용"/, '빠질 줄을 가리키지 않음');
  const sent = body(untilSent(file).out);
  assert.equal(sent.split('\n').filter((s) => /^\| \d+ \| [^|]*소멸/.test(s)).length, 1);
  assert.match(sent, /모호도 0\/2 = /);
  assert.doesNotMatch(sent, /확인하지 못한 것/, '#29 를 가리키던 #20 도 #18 로 이어짐');
  const rows = [E(18, { ...LAPSE, text: '연차 15일 기준의 근속 기간 = 1년' }), E(29, { ...LAPSE, text: '연차 15일 기준의 출근율 = 80퍼센트 이상' }), E(30, { ...LAPSE, text: '사용자의 귀책사유로 사용하지 못한 연차는 소멸하지 않는다' }), E(31, { ...LAPSE, text: '사용자의 귀책사유로 사용하지 못한 연차 = 소멸' })];
  assert.doesNotMatch(run('ask', draftFile({ items: rows, research: lapseDraft(...rows.slice(1)).research })).out, /같은 사실을 적은 가정임/);
});

test('물음에 답하는 문장이 이미 가정에 있으면 새 가정을 더하게 하지 않고 그 번호를 가리키게 함', () => {
  const d = lapseDraft(P(20, { text: '미사용 연차의 소멸을 막고 이월할지?', notLaw: '이월은 회사 선택' })), file = draftFile(d);
  keep(path.dirname(file), LAPSE.url, LAPSES);
  const out = once(ROOT, 'ask', file).out;
  assert.match(out, /- #20 받아 둔 조문에 "소멸"[^\n]*이미 #18 "미사용 연차 소멸[^\n]*"removed":"#18 과 같은 물음"/);
  assert.doesNotMatch(out, /<이 문장이 정하는 것 하나>/);
  const sent = resend(file, lapseDraft(P(20, { text: d.items[2].text, notLaw: d.items[2].notLaw, removed: '#18 과 같은 물음' })));
  assert.equal(sent.code, 0, sent.out);
  assert.match(body(sent.out), /모호도 0\/2 = /);
});

// 270r: 사용자의 답으로 더한 일곱 줄의 물음 칸이 "사용자 답변 항목 #22" 로 나감
test('사용자의 답으로 더한 줄의 자리 글은 정한 내용에서 뽑은 물음으로 바꿔 내고, 정한 것도 없으면 돌려보냄', () => {
  const say = (n, decided) => P(n, { text: '사용자 답변 항목 #' + n, decided, how: '사용자 답변' });
  const file = draftFile(draft(E(1), say(2, '지원 기기 = PC 와 휴대폰 모두(반응형 화면)'), say(3, '시간 단위 휴가 없음'), say(4, '증빙 파일 첨부는 병가만 받음'))), sent = body(run('ask', file).out);
  for (const line of ['| 2 | 지원 기기 | 지원 기기 = PC', '| 3 | 시간 단위 휴가 | 시간 단위 휴가 없음 |', '| 4 | 증빙 파일 첨부는 병가만 받음 |']) assert.ok(sent.includes(line), line + '\n' + sent);
  assert.doesNotMatch(sent, /답변 항목/);
  refused(draft(E(1), P(2, { text: '사용자 답변 항목 #2' })), /- #2 text "사용자 답변 항목 #2" 은\(는\) 무엇에 관한 것인지 말하지 않음/);
  assert.match(passes(draft(E(1), P(2, { text: '답변 알림을 항목마다 보낼까?' }))), /답변 알림을 항목마다/);
});

// 270r: 사용자가 반차를 정한 뒤에도 "1일 단위" 의 근거가 "요청에 반차 언급 없음" 으로 나감
test('말이 없었다는 근거의 것을 사용자가 그 뒤에 말했으면 알리고, 끝까지 고치지 않으면 그 문장 대신 사용자의 말을 적음', () => {
  const unit = (basis) => ({ ...draft(E(1), I(3, { text: '연차 신청 단위 = 1일 단위', basis }), P(11, { text: '반차 신청을 받는가?', decided: '반차 신청 가능', how: '사용자 답변' })), replies: ['반차는 있어.'], heard: [{ said: '반차는 있어', items: [11] }] });
  const file = draftFile(unit('요청에 반차 언급 없음. 기본값으로 가정'));
  assert.match(run('ask', file).out, /- #3 근거 "요청에 반차 언급 없음\." 은\(는\) 사용자가 "반차는 있어" 라고 답하기 전의 말임/);
  const sent = body(untilSent(file).out);
  assert.match(sent, /^\| 3 \| [^\n]*기본값으로 가정\. 사용자의 말: "반차는 있어"/m);
  assert.doesNotMatch(sent, /반차 언급 없음/);
  for (const basis of ['요청에 시간 단위 언급 없음. 기본값으로 가정', 'Workday 문서는 반차 여부는 말하지 않음. 이쪽 추론']) assert.ok(passes(unit(basis)).includes(basis), basis);
});

// 2026-12-28 Windows 세션(271w): 제60조와 시행령만 받고 "제60조에 공휴일 차감 규정이 없어 회사 정책" 이라 적어 공휴일을 물음. 안내는 무관한 시행령 제11조(구제명령의 이행기한)를 붙이라고 함
const ORDER = '제11조(구제명령의 이행기한) 「노동위원회법」에 따른 노동위원회(이하 "노동위원회"라 한다)는 법 제30조제1항에 따라 사용자에게 구제명령(이하 "구제명령"이라 한다)을 하는 때에는 이행기한을 정하여야 한다.';
const AGREED = '제28조의2(탄력적 근로시간제에 관한 합의사항 등) ①법 제51조제2항 제4호에서 "그 밖에 대통령령으로 정하는 사항"이란 서면 합의의 유효기간을 말한다.';
const RULES_271 = RULES_TEXT.replace('제21조(', ORDER + '\n\n제21조(').replace('제29조(', AGREED + '\n\n제29조('), DAY_ACT = LAW_URL('근로기준법', '005500');
const OFF_271 = { text: '공휴일과 주말은 연차 일수에서 뺄까?', notLaw: '제60조 본문에 공휴일·주말 차감 규정이 없어 회사 정책으로 봄' }, WEEK_271 = '주말은 연차 일수에서 뺄까?', NOT_60 = '제60조 전문에 공휴일·주말 차감 규정 없음. 여기에 들지 않음: 제60조는 연차 일수와 소멸만 정함';
const draft271 = (...more) => actDraft([[15, OFF_271]], [[[15], [LEAVE_LAW], NOT_60], [[1], [RULES], '시행령을 읽음']].concat(more));
const lateRows = (out) => JSON.parse('[' + /- #15 공휴일을 휴일로 [^\n]*끝내 받지 못했으면 이 (?:두 )?줄로 바꾸고[^\n{]*공휴일은 묻지 않음: (\{[^\n]*\})$/m.exec(out)[1] + ']');

test('공휴일을 연차에서 뺄지 물으면서 그날을 정하는 조문을 읽지 않았으면, 받아 둔 시행령이 가리키는 조를 받는 명령을 줌', () => {
  const file = withPages(draft271(), { [LEAVE_LAW]: LAPSES, [RULES]: RULES_271 }), back = once(ROOT, 'ask', file);
  assert.equal(back.code, 1, back.out);
  assert.ok(back.out.includes('fetch "' + file + '" "' + DAY_ACT + '" --find "휴일"'), back.out);
  assert.match(back.out, /- #15 [^\n]*가리킴: “② 법 제55조제2항 본문에서 "대통령령으로 정하는 휴일"이란/);
  assert.doesNotMatch(back.out, /구제명령|제11조|하위 법령에 맡김/);
  const rows = lateRows(back.out);
  assert.deepEqual(rows.map((r) => [r.kind, r.text.split(' = ')[0]]), [['P', WEEK_271], ['I', '공휴일을 연차에서 차감할지']]);
  assert.match(back.out, /items 에 16 을\(를\) 더하고/);
  const late = putRows(draft271(), rows);
  late.research[0].items.push(16);
  const fixed = resend(file, late);
  assert.equal(fixed.code, 0, fixed.out);
  assert.match(body(fixed.out), /^\| 16 \| 공휴일을 연차에서 [^\n]*본문 확인 못 함[^]*^- \*\*#15\*\* 주말은 연차 일수에서 뺄까\?/m);
  const read = draft271([[15], [DAY_ACT], '제55조를 읽음']), next = withPages(read, { [LEAVE_LAW]: LAPSES, [RULES]: RULES_271, [DAY_ACT]: '[시행 2026. 12. 10.]\n' + DAY_OFF });
  const answer = answersIn(once(ROOT, 'ask', next).out, 15);
  assert.deepEqual(answer.map((r) => [r.kind, r.text.split('(')[0]]), [['P', WEEK_271], ['E', '공휴일은 연차에서 차감하지 않음']]);
  const done = putRows(read, answer);
  done.research.forEach((r) => r.items.push(16));
  const last = resend(next, done);
  assert.equal(last.code, 0, last.out);
});

test('공휴일을 정하는 조문을 끝내 읽지 않으면 공휴일은 확인하지 못한 가정으로, 주말은 물음으로 나감', () => {
  const file = withPages(draft271(), { [LEAVE_LAW]: LAPSES, [RULES]: RULES_271 }), out = untilSent(file).out, sent = body(out);
  assert.match(sent, /^\| 16 \| 공휴일을 연차에서 차감할지 = 법령이 정하는 값을 따름[^\n]*\| I[^\n]*본문 확인 못 함/m);
  assert.match(sent, /^- \*\*#15\*\* 주말은 연차 일수에서 뺄까\?/m);
  assert.doesNotMatch(sent, /공휴일과 주말은|#15 "법이 정하지 않음" 이 아님/);
  assert.match(out, /조문의 가정으로 바꾼 줄은 항목 파일에 없음[^\n]*"n":16/);
  // 그 번호를 모르고 다음 턴에 사용자의 답을 #16 에 적어도 답이 덮이지 않음
  const next = draft271(), said = 'PC 와 휴대폰 모두에서 써야 해';
  next.items.push(P(16, { text: '사용 기기는?', decided: 'PC 와 휴대폰 모두', how: '사용자 답변' }));
  save(file, { ...next, replies: [said], heard: [{ said, items: [16] }] });
  const second = body(untilSent(file).out);
  assert.match(second, /\| 사용 기기는\? \| PC 와 휴대폰 모두 \|/);
  assert.match(second, /^\| 16 \| 공휴일을 연차에서 차감할지 = /m);
});

test('가리키는 조가 없으면 연 법의 전체에서 찾게 하고, 법 전체에 없거나 이 법이 미치지 않으면 그대로 물음', () => {
  const only = (opened, result = NOT_60) => actDraft([[15, OFF_271]], [[[15], opened, result]]), list = LAW_URL('관공서의 공휴일에 관한 규정');
  assert.match(once(ROOT, 'ask', withPages(actDraft([[15, { ...OFF_271, text: '공휴일을 휴가 일수에서 뺄 것인가? (공휴일 목록은 23번)' }]], [[[15], [LEAVE_LAW], NOT_60]]), {})).out, /- #15 공휴일을 휴일로 정하는 조문을 아직/, '괄호 안의 "목록" 은 화면의 말이 아님');
  for (const opened of [[LEAVE_LAW], [list, LEAVE_LAW]]) assert.ok(once(ROOT, 'ask', withPages(only(opened), { [LEAVE_LAW]: LAPSES })).out.includes('"' + ACT + '" --find "휴일"'), opened.join());
  const bare = '[시행 2026. 12. 10.]\n' + ['제1조(가) 나', '제2조(가) 나', '제3조(가) 나', '제4조(가) 나', '제5조(가) 나', '제60조(연차 유급휴가) ① 사용자는 유급휴가를 주어야 한다.'].join('\n');
  for (const [d, pages] of [[only([ACT]), { [ACT]: bare }], [only([LEAVE_LAW], NOT_60 + SMALL), { [LEAVE_LAW]: LAPSES }]]) {
    const r = runIn(ROOT, 'ask', withPages(d, pages));
    assert.ok(r.code === 0 && body(r.out).includes('**#15** ' + OFF_271.text), r.out);
  }
});

test('시행령이 옮겨 적은 "대통령령으로 정하는" 을 맡기는 문장으로 읽지 않음', () => {
  const row = { text: '1년 소멸 임박 연차를 알림으로 알릴까?', notLaw: '소멸 시점은 제60조 ⑦이 정하나, 알림을 낼지는 회사 선택' };
  const r = runIn(ROOT, 'ask', withPages(actDraft([[16, row]], [[[16], [LEAVE_LAW, RULES], '제60조 ⑦: 소멸 시점만 정함. 소멸 임박 알림은 법이 정하지 않음']]), { [LEAVE_LAW]: LAPSES, [RULES]: RULES_271 }));
  assert.doesNotMatch(r.out, /하위 법령에 맡김|서면 합의/);
  assert.equal(r.code, 0, r.out);
});

test('읽었다고 적은 조문의 글이 폴더에 없으면 다시 받는 명령을 한 줄로 주고, 받았거나 받지 못한 것은 더 청하지 않음', () => {
  const d = { ...draft(E(1, { text: '1년간 80% 이상 출근한 직원의 연차 = 15일', url: LEAVE_LAW, basis: '제60조 ① “근로자에게 15일의 유급휴가를 주어야 한다.”' }), P(2, { text: '반차를 둘까?' })), research: [{ items: [1], opened: [LEAVE_LAW], result: '제60조를 읽음' }] };
  const place = (name) => { const dir = path.join(ROOT, 'banker-interview-' + name); fs.mkdirSync(dir); save(path.join(dir, 'items.json'), d); return path.join(dir, 'items.json'); };
  const file = place('lost'), back = once(ROOT, 'ask', file);
  assert.equal(back.code, 1, back.out);
  assert.match(back.out, /^고칠 것 1건[^]*근로기준법 joNo=006000[^\n]*lfm 의 clean 이 지움[^\n]*이 명령만 돌림: node "[^\n]* fetch "/);
  assert.ok(back.out.includes('fetch "' + file + '" "' + LEAVE_LAW + '"'), back.out);
  keep(path.dirname(file), LEAVE_LAW, LEAVE_TEXT);
  assert.equal(runIn(ROOT, 'ask', file).code, 0);
  shellLog('claude', [[LEAVE_LAW, '', '[받지 못함] ' + LEAVE_LAW + ': HTTP 403']], () => assert.doesNotMatch(once(ROOT, 'ask', place('barred')).out, /이 명령만 돌림/));
});

test('failed 의 곳 수가 opened 와 다르면 그대로 붙일 까닭을 주고, 나눠 적은 수는 더해 봄', () => {
  const page = (url) => ({ url, result: '읽음. 폼 구성 관행' }), W3 = ['https://www.w3.org/WAI/tutorials/forms/', 'https://www.w3.org/WAI/tutorials/forms/notifications/'].map(page), GOV = page('https://design-system.service.gov.uk/');
  const made = (failed, opened) => withMasters({ failed, opened }), law = made('본문을 읽은 그룹은 W3C WAI 1곳뿐', W3.concat(page(LEAVE_LAW)));
  law.research = (law.research || []).concat({ items: [1], opened: [LEAVE_LAW], result: '제60조를 읽음' });
  assert.doesNotMatch(run('ask', draftFile(law)).out, /masters 의 failed 는/, '항목 조사에 쓴 법령은 그룹으로 세지 않음');
  passes(made('본문을 읽은 자료는 W3C WAI 1개 그룹과 GOV.UK 1곳뿐. 본문을 읽은 자리는 아래 3곳', W3.concat(GOV)));
  const d = made('본문을 읽은 그룹은 W3C WAI 1곳뿐. 휴가 신청 분야의 자료를 찾지 못함', W3.concat(GOV)), file = draftFile(d), back = once(ROOT, 'ask', file).out;
  const failed = JSON.parse(/failed 의 값만 이것으로 바꿈: ("[^\n]*")$/m.exec(back)[1]);
  assert.equal(failed, '본문을 받은 곳은 2곳임(w3.org, design-system.service.gov.uk). 휴가 신청 분야의 자료를 찾지 못함');
  passes(made(failed, d.masters.opened));
  const out = untilSent(file).out;
  assert.match(body(out), /전문가 작업 방식 조사 못 함: 본문을 받은 곳은 2곳임/);
  assert.doesNotMatch(body(out), /1곳뿐|확인하지 못한 것/);
  assert.match(out, /\[알림\] masters 의 failed 가 기록과 달라/);
  assert.match(back, /못 고친 것이 남아도 실패가 아니므로 횟수를 아끼거나 상태를 보고하며 멈추지 않음\. 많아야 4번 더/);
});

// 2026-12-28 Rocky 8 세션(271r): 법 전체와 시행령을 받아 제55조와 제30조를 다 읽고도 "빼는지는 두 조문 모두 말하지 않음" 이라 적어 물음. 물음에 "신청 화면에서" 가 있어 답을 말해 주지 못했음
const OFF_271R = { text: '신청 화면에서 공휴일을 연차 일수에서 뺄지?', notLaw: '법 제55조②와 시행령 제30조②가 공휴일을 유급으로 보장하라고 정하지만, 그 휴일을 연차 일수에서 빼는지는 두 조문 모두 말하지 않아 회사가 고를 일이라고 본 까닭' };
const SAID_271R = '법 제55조②와 시행령 제30조②를 읽음: 대통령령 휴일 = 관공서의 공휴일과 대체공휴일이 유급. 연차 일수에서 빼는지는 두 조문 모두 말하지 않음';
test('받아 둔 조문이 공휴일을 유급휴일로 정했으면, 법 전체로 받았든 조 하나로 받았든 그것이 답이라고 말하고 넣을 줄을 냄', () => {
  for (const [act, text] of [[ACT, ACT_TEXT], [DAY_ACT, '[시행 2026. 12. 10.]\n' + DAY_OFF]]) {
    for (const [asked, left] of [[OFF_271R, 0], [OFF_271, 1]]) {
      const d = actDraft([[15, asked]], [[[15], [act, RULES], SAID_271R]]), file = withPages(d, { [act]: text, [RULES]: RULES_271 }), back = once(ROOT, 'ask', file);
      assert.equal(back.code, 1, back.out);
      assert.match(back.out, /- #15 [^\n]*제55조 이\(가\) 맡긴 것을 받아 둔 근로기준법 시행령 제30조 이\(가\) 정함[^\n]*이 조문이 이 물음의 답임\. 공휴일은 이미 유급휴일이라 휴가를 쓸 근로일이 아니므로 연차에서 빼지 않음\./);
      assert.doesNotMatch(back.out, /구제명령|제11조/);
      const rows = answersIn(back.out, 15), row = rows[left];
      assert.deepEqual([rows.length, row.kind, row.url], [left + 1, 'E', act]);
      assert.match(row.text, /^공휴일은 연차에서 차감하지 않음/);
      assert.match(row.basis, /제55조 “② 사용자는[^”]*유급으로[^”]*” 근로기준법 시행령 제30조 “② 법 제55조제2항[^]*”\. 상시 5명 이상 사업장 기준$/);
      const sent = body(untilSent(file).out);
      assert.match(sent, /^\| \d+ \| 공휴일은 연차에서 차감하지 않음[^\n]*상시 5명 이상 사업장 기준/m);
      assert.equal(/\*\*#15\*\*/.test(sent), left === 1);
      assert.doesNotMatch(sent, /\*\*#\d+\*\* [^\n]*공휴일/);
    }
  }
});
test('공휴일 물음에는 제60조만 잇고 법 전체와 시행령은 다른 번호의 줄에 있어도 답을 말함', () => {
  const d = actDraft([[6, { text: OFF_271R.text, notLaw: '제60조 본문에 공휴일 규정이 없어 회사가 운영상 고를 일' }]], [[[6], [LEAVE_LAW], '제60조 본문을 읽음. 공휴일 언급 없음'], [[1], [ACT, RULES], '제42조와 시행령 제22조를 읽음']]);
  const out = once(ROOT, 'ask', withPages(d, { [LEAVE_LAW]: LAPSES, [ACT]: ACT_TEXT, [RULES]: RULES_271 })).out;
  assert.match(out, /- #6 [^\n]*이 조문이 이 물음의 답임/);
  assert.doesNotMatch(out, /이 문장이 물음에 답하면/);
});
test('공휴일을 뺀 일수를 화면에 보일지 묻는 것은 차감을 묻는 것이 아님', () => {
  for (const text of ['공휴일을 뺀 연차 일수를 신청 화면에 보일까?', '연차 일수에서 뺄 공휴일 목록은 누가 관리할까?']) {
    const out = once(ROOT, 'ask', withPages(actDraft([[15, { text, notLaw: '회사가 고름' }]], [[[15], [ACT, RULES], SAID_271R]]), { [ACT]: ACT_TEXT, [RULES]: RULES_271 })).out;
    assert.doesNotMatch(out, /이 물음의 답임|아직 읽지 않음/, text);
  }
});
test('시행령이 맡긴 것은 시행규칙에서 "영 제N조" 를 받은 조에서만 찾음', () => {
  const NORM = LAW_URL('근로기준법 시행규칙'), decree = '[시행 2026. 12. 10.]\n제20조(서류의 보존) 사용자는 고용노동부령으로 정하는 서류를 3년간 보존하여야 한다.';
  const norm = '[시행 2026. 12. 10.]\n제3조(명부) 법 제20조에서 "고용노동부령으로 정하는 서류"란 다음 각 호의 서류를 말한다.\n 1. 휴가를 적은 명부\n제5조(보존 서류) 영 제20조에서 "고용노동부령으로 정하는 서류"란 다음 각 호의 서류를 말한다.\n 1. 휴가에 관한 서류';
  const d = actDraft([[24, { text: ROW_24.text, notLaw: '회사가 고름' }]], [[[24], [RULES, NORM], '읽음']]), out = once(ROOT, 'ask', withPages(d, { [RULES]: decree, [NORM]: norm })).out;
  assert.match(out, /근로기준법 시행규칙 제5조 이\(가\) 정함: “휴가에 관한 서류”/);
  assert.doesNotMatch(out, /휴가를 적은 명부/);
});
// 2026-12-28 macOS 의 Codex 세션(269mx): 일부만 인코딩한 주소로 받고 항목에는 모두 인코딩한 주소를 적어, 받아 둔 시행령을 받지 않은 것으로 보았음
test('한글과 %XX 가 섞인 주소로 받아도, 항목에 적은 주소로 그 글을 찾음', async () => {
  const seen = [], server = http.createServer((q, s) => { seen.push(q.url); s.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); s.end('<html><body><p>제30조(휴일) 휴일을 보장한다.</p></body></html>'); });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  try {
    const dir = fs.mkdtempSync(path.join(ROOT, 'banker-interview-')), base = 'http://127.0.0.1:' + server.address().port + '/x?lsNm=';
    const names = ['%EA%B7%BC%EB%A1%9C기준법%20시행령', encodeURIComponent('근로기준법 시행령'), '근로기준법%20시행령'].map((name) => base + name + '&joNo=003000');
    for (const url of names) await new Promise((done) => execFile(process.execPath, [TOOL, 'fetch', path.join(dir, 'items.json'), url], { cwd: ROOT, env: ENV, encoding: 'utf8' }, done));
    assert.deepEqual(seen, names.map(() => '/x?lsNm=' + encodeURIComponent('근로기준법 시행령') + '&joNo=003000'), '보내는 주소는 모두 인코딩한 것임');
    assert.equal(fs.readdirSync(path.join(dir, 'raw')).length, 1, '세 꼴이 한 글임');
  } finally { server.close(); }
});

// 2026-12-28 Rocky 8 세션(272r): "증빙 파일은 병가만 받아" 라는 답을 #18 에 적고, 추천으로 정한 #14 는 "경조사·병가·가족돌봄 등은 넣지 않음" 이어서 확정 글이 어긋났음
const KINDS_272 = '경조사·병가·가족돌봄 등 다른 휴가 종류도 이 화면에 넣을지?', AGAINST = /- #14 의 추천 "[^"]*" 은\(는\) 사용자가 말한 "([^"]*)" 을\(를\) 뺌\. 사용자의 말: "([^"]*)"/g;
const with14 = (decided, more = {}) => leaves(NINE, [23, 9], [P(14, { text: KINDS_272, decided, how: '추천', ...more })]);
const against = (d) => Array.from(once(ROOT, 'ask', draftFile(d)).out.matchAll(AGAINST)).map((m) => [m[1], m[2]]);
test('추천으로 정한 것이 사용자가 말한 대상을 빼면 그 말과 함께 알림', () => {
  for (const decided of ['이번 판은 연차와 반차만. 경조사·병가·가족돌봄 등은 제외', '경조사·병가·가족돌봄 등은 이번 판에서 넣지 않음', '경조사·병가·가족돌봄 등은 넣지 않음', '병가는 빼고 연차만 받음', '경조사와 병가는 첫 판에 두지 않음', '연차와 반차만', '넣지 않음', '이번 범위에서 제외']) {
    assert.deepEqual(against(with14(decided)), [['병가', '증빙 파일은 병가만 받아.']], decided);
  }
});
test('사용자도 뺀 것, 빼지 않은 것, 다른 것을 가리키는 말, 사용자의 답은 추천이 어긋났다고 하지 않음', () => {
  for (const decided of ['병가만 더 넣음. 경조사와 가족돌봄은 제외', '통계는 넣지 않음', '시간 단위 휴가는 제외', '문자 알림은 두지 않음', '연차에는 증빙 파일 없음', '병가는 연차 일수에서 제외', '병가는 제외하지 않음', '병가 재신청은 넣지 않음', '연차, 반차, 병가만 받음']) {
    assert.deepEqual(against(with14(decided)), [], decided);
  }
  assert.deepEqual(against(with14('병가는 넣지 않음', { how: '사용자 답변' })), []);
});
test('추천이 어긋난다는 알림은 한 번이고, 짝을 견준 뒤에 어긋나게 고쳐도 알리며, 고치지 않아도 글은 나감', () => {
  const file = draftFile(with14('경조사·가족돌봄은 넣지 않음')), first = once(ROOT, 'ask', file).out;
  assert.match(first, /^꼴은 모두 맞음[^\n]*한 번 견줌/);
  save(file, with14('경조사·병가·가족돌봄 등은 넣지 않음'));
  const { code, out } = once(ROOT, 'ask', file);
  assert.equal(code, 1);
  assert.match(out, /^꼴은 모두 맞음[^\n]*추천값이 사용자가 이미 한 말을 부정하므로 고침\(한 번만 알림\)\n- #14 [^\n]*\n\[다음 할 일\] 위의 추천을 /);
  assert.doesNotMatch(out, /#14 의 "병가" 은\(는\) 사용자의 다른 구절/);
  const sent = once(ROOT, 'ask', file);
  assert.equal(sent.code, 0, sent.out);
  assert.match(body(sent.out), /\| 14 \| /);
});
test('추천은 사용자가 이미 한 말을 부정하지 않는다는 규칙이 SKILL.md 에 있음', () => assert.match(SKILL, /추천값은 사용자가 이미 한 말을 부정하지 않는다/));

// 2026-12-28 Windows 세션(274w): 규칙 넷을 괄호 안에 담은 한 줄과, 검사를 받지 않은 lfm 대신 손으로 적은 M-1~M-4 가 확정 글에 나감
test('괄호 안에 쉼표로 이은 규칙도 사실 여럿으로 보고, 판 번호, 조항, 날짜, 자릿수, 값의 목록은 한 사실로 둠', () => {
  for (const text of ['연차 발생 기준 = 근로기준법 제60조 (1년 80% 이상 출근 시 15일, 1년 미만 또는 80% 미만은 1개월 개근마다 1일, 3년 이상 계속 근로 시 2년마다 1일 가산, 총 25일 한도)', '첨부 규칙(파일 하나에 10MB 이하, 신청마다 5개까지)']) {
    refused(draft(E(1), I(2, { text })), /#2 한 줄에 사실이 여럿으로 보임\(괄호 안에 쉼표로 이은 값\)/);
    passes(draft(E(1), I(2, { text, oneFact: '한 조문의 한 규칙' })));
  }
  for (const text of ['구현 기술 = 사내 포털의 기존 스택(React 19, TypeScript, Node 22 서버)', '보존 대상 = 휴가에 관한 서류(제22조 제1항, 제42조)', '시행일 = 현행 판(2026. 12. 10. 시행, 2025년 10월 23일 개정)', '지원금 = 정액(1,000,000원 한도)', '알림 시점 = 시작 전(7일 전, 3일 전, 1일 전)', '반차 = 반나절(오전 4시간, 오후 4시간)', '연차 = 15일(1년간 80% 이상 출근 시)']) passes(draft(E(1), I(2, { text })));
});
const MADE_274 = [['M-1', '서버에서도 검증한다', [1]], ['M-2', '오류는 필드 옆에 보인다', []]].map(([m, practice, items]) => ({ m, practice, verdict: '적용', items, note: items.length ? undefined : '화면 지침에 둠' }));
const OPEN_A = visit(25, 'a', 'https://example.com/a');
const NOT_GIVEN = '[넘길 글]\n전문가 작업 방식 조사 못 함: 결과를 검사한 기록이 없음\n[넘길 글 끝]';
test('lfm 이 결과를 낸 자취가 없는데 적은 M-n 은 lfm 의 결과로 세지 않고 조사 못 함으로 냄. 두 런타임 모두', () => {
  const claude = lfmRun([]).concat(resultRow(21, 'left', NOT_GIVEN), OPEN_A), codex = codexRun(['https://example.com/a']).concat(exec('node lfm-report.mjs clean x', NOT_GIVEN));
  for (const rows of [claude, codex]) recorded(rows, () => {
    const file = draftFile({ ...draft(E(1), P(2)), masters: MADE_274 }), outs = [1, 2, 3].map(() => runIn(ROOT, 'ask', file)), last = outs[2];
    assert.match(outs[0].out, /^masters 에 M-n 이 적혀 있으나 이 대화의 기록에 lfm 이 결과를 낸 자취가 없음\.[^]*\[다음 할 일\] M-n 줄은 lfm 의 check 가 \[넘길 글\] 을 낸 뒤에만 적음/);
    assert.equal(last.code, 0, last.out);
    assert.match(body(last.out), /\n- 조사를 마치지 못함[^\n]*\n- 전문가 작업 방식 조사 못 함: 조사 결과가 나온 기록이 없음/);
    const end = finish(file, [E(1), P(2, DONE)], { masters: MADE_274 });
    assert.equal(end.code, 0, end.out);
    assert.match(body(end.out), /\n- 전문가 작업 방식 조사 못 함: 조사 결과가 나온 기록이 없음[^]*판정: [^\n]*전문가 작업 방식은 조사를 마치지 못함/);
    assert.doesNotMatch(body(end.out), /M-[12]/);
  }, []);
});
test('lfm 이 낸 글, 앞이 잘린 검사의 출력, 하위 에이전트의 lfm, 다른 대화의 결과 파일은 자취로 보고, 이 대화의 검사 전 결과 파일은 보지 않음', () => {
  const made = () => ({ ...draft(E(1), P(2)), masters: MADE_274 }), shown = (rows, sub = []) => {
    const file = asked(E(1), P(2));
    return logged(rows.concat(OPEN_A), sub, () => /M-1 적용: 서버에서도/.test(finish(file, [E(1), P(2, DONE)], { masters: MADE_274 }).out), []);
  };
  const NAME = '# 전문가 작업 방식: 휴가 신청 화면\n', cat = bash('cat "' + FOLDER + '/lfm.md"', NAME), check = (out) => bash('node "/s/lfm-report.mjs" check "/t/lfm.md" "/t" | tail -5', out);
  const begun = resultRow(1, 'new', FOLDER), gave = resultRow(2, 'x', GAVE);
  for (const [rows, sub] of [[[begun, gave]], [[begun].concat(check('- M-2 적용\n[넘길 글 끝]'))], [[begun], [gave]], [bash('cat docs/01-masters.md', '     1\t' + NAME)]]) assert.equal(shown(rows, sub), true, JSON.stringify(rows));
  for (const rows of [[begun].concat(cat), [begun].concat(check('고칠 것 3개')), lfmRun([])]) assert.equal(shown(rows), false, JSON.stringify(rows));
  const file = draftFile(made());
  logged([begun, gave].concat(OPEN_A), [], () => runIn(ROOT, 'ask', file), []);
  logged(lfmRun([]).concat(OPEN_A), [], () => assert.doesNotMatch(runIn(ROOT, 'ask', file).out, /자취가 없음|조사 못 함/, '앞 세션에서 낸 것'), []);
  assert.doesNotMatch(ask(made()).out, /자취가 없음|조사 못 함/, '기록이 없는 실행');
});
