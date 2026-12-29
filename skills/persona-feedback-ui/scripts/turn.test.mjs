// turn.mjs and run-stop.mjs: the turn of a session does not end between the checkpoints. A session wrote "tell me to go
// on" after checkpoint 1, although each command had said not to ask.
// node --test skills/persona-feedback-ui/scripts/turn.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { answer, openDraft, pf, proposalRun } from './checkpoint-fixtures.mjs';
import { readJson, updateRun, writeJson } from './lib/run-state.mjs';
import { noteToSend } from './lib/to-send.mjs';
import { decide, noteTurn, sessionsOf } from './lib/turn.mjs';
import { removeTree } from './remove-tree.mjs';

const ID = '11111111-2222-3333-4444-555555555555', HERE = dirname(fileURLToPath(import.meta.url));
const projectOf = (dir) => dirname(dirname(dir)), ENV = { CLAUDE_CODE_SESSION_ID: ID };
const stopAt = (dir, more = {}, env = {}) => decide({ session_id: ID, cwd: projectOf(dir), ...more }, env);
/** The run after checkpoint 1, on which this session just ran a command. */
function working(t, code = 0, options) {
  const dir = proposalRun(t, () => {}, options);
  noteTurn(dir, code, ENV);
  return dir;
}
/** Runs `work` as this session, whose record says `said`. */
async function asSession(t, said, work) {
  const home = mkdtempSync(join(tmpdir(), 'pf-turn-')), was = process.env.CLAUDE_CONFIG_DIR;
  t.after(() => removeTree(home));
  mkdirSync(join(home, 'projects/p'), { recursive: true });
  writeFileSync(join(home, 'projects/p', `${ID}.jsonl`), said.map((text) => `${JSON.stringify({ type: 'user', timestamp: '2099-01-01T00:00:00.000Z', message: { content: text } })}\n`).join(''));
  Object.assign(process.env, { CLAUDE_CONFIG_DIR: home, ...ENV });
  try { return await work(); } finally { delete process.env.CLAUDE_CODE_SESSION_ID; if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = was; }
}

test('after the answer of checkpoint 1 the turn does not end, and the reason is the next step', async (t) => {
  const dir = working(t), reason = stopAt(dir);
  assert.match(reason, /턴을 끝내지 않고 이어 함\. 실행 폴더: [^\n]*memo-[^\n]*\n(?:다음|하던) 단계: [^]*묻지 않고 같은 턴에서 이어 감[^]*pf\.mjs" stop --by <user\|error>[^]*비용, 시간, 남은 일의 크기는 까닭이 아님[^]*1\/5/);
  assert.ok(stopAt(dir, { cwd: join(dir, 'previews') }), 'from inside the run folder');
  assert.ok(stopAt(dir, { cwd: tmpdir() }, { CLAUDE_PROJECT_DIR: projectOf(dir) }), 'from the project');
});

test('a checkpoint that waits for its answer lets the turn end; its answer does not', async (t) => {
  const first = working(t, 0, { until: 1 });
  assert.equal(stopAt(first), null, 'checkpoint 1 is not open yet');
  await pf(first, 'checkpoint', 'open', '1');
  assert.equal(stopAt(first), null);
  const dir = working(t);
  await openDraft(dir);
  assert.equal((await pf(dir, 'checkpoint', 'open', '2')).code, 0);
  assert.equal(stopAt(dir), null);
  assert.equal((await answer(dir, 2, { answer: 'approved' })).code, 0);
  assert.match(stopAt(dir), /finish 를 마치고 결과 보고를 보낼 때까지/);
});

test('a run that the user stopped, that failed or that is done lets the turn end', async (t) => {
  const dir = working(t);
  await openDraft(dir);
  await pf(dir, 'checkpoint', 'open', '2');
  assert.equal((await answer(dir, 2, { answer: 'stopped' })).code, 0);
  assert.equal(stopAt(dir), null);
  const done = working(t);
  updateRun(done, (r) => { r.phases.finish.status = 'done'; });
  assert.equal(stopAt(done), null, 'also when a file was changed after it');
  const failed = working(t);
  assert.ok(stopAt(failed));
  updateRun(failed, (r) => { for (const p of Object.values(r.phases)) p.status = 'failed'; });
  assert.equal(stopAt(failed), null);
  updateRun(failed, (r) => { for (const p of Object.values(r.phases)) p.status = 'skipped'; });
  assert.equal(stopAt(failed), null);
});

test('another session, an agent, work in the background, the switch and other folders are never held', (t) => {
  const dir = working(t);
  for (const more of [{ session_id: 'another-session' }, { session_id: undefined }, { agent_id: 'a1' }, { background_tasks: [{}] }, { session_crons: [{}] }, { cwd: tmpdir() }]) assert.equal(stopAt(dir, more), null, JSON.stringify(more));
  assert.equal(stopAt(dir, {}, { BANKER_NO_PERSONA_CONTINUE: '1' }), null);
  assert.equal(readJson(join(dir, 'turn.json')).count, 0, 'none of these counted');
  noteTurn(dir, 0, { CLAUDE_CODE_SESSION_ID: 'the-next-session' });
  assert.equal(stopAt(dir), null, 'the run went on in another session');
  assert.deepEqual(sessionsOf(dir, {}), [ID, 'the-next-session']);
});

test('five stops without a command are held, then the turn ends; a command starts the count again, up to a total', (t) => {
  const dir = working(t);
  for (let i = 1; i <= 5; i++) assert.match(stopAt(dir), new RegExp(`${i}/5`));
  assert.equal(stopAt(dir), null);
  noteTurn(dir, 0, ENV);
  assert.match(stopAt(dir), /1\/5/);
  writeJson(join(dir, 'turn.json'), { ...readJson(join(dir, 'turn.json')), total: 40 });
  assert.equal(stopAt(dir), null);
});

test('every command of a run notes the session, also one that fails, and only in Claude Code', async (t) => {
  const dir = proposalRun(t);
  await pf(dir, 'items', 'check');
  assert.equal(stopAt(dir), null);
  await asSession(t, [], async () => {
    assert.equal((await pf(dir, 'items', 'check')).code, 0);
    const { session, code } = readJson(join(dir, 'turn.json'));
    assert.deepEqual([session, code], [ID, 0]);
    assert.equal((await pf(dir, 'checkpoint', 'open', '3')).code > 0, true);
    assert.notEqual(readJson(join(dir, 'turn.json')).code, 0);
    assert.equal((await pf(projectOf(dir), 'start', '--resume', dir)).code, 0);
    assert.equal(readJson(join(dir, 'turn.json')).code, 0);
  });
});

test('stop is taken when the user spoke or a command failed, and lasts until the next command', async (t) => {
  const dir = working(t), stop = (...more) => pf(dir, 'stop', ...more);
  for (const args of [[], ['--by', 'user'], ['--by', 'me', '--why', 'x'], ['--by', 'user', '--why', ' '], ['--by', 'error', '--why', '없음'], ['--by', 'error', '--why', '가\n나']]) assert.equal((await stop(...args)).code, 2, args.join(' '));
  await asSession(t, [], async () => {
    assert.match((await stop('--by', 'user', '--why', '오래 걸림')).err, /답 뒤에 사용자가 한 말이 없음/);
    assert.match((await stop('--by', 'error', '--why', '오래 걸림')).err, /마지막 명령은 실패하지 않음/);
  });
  assert.ok(stopAt(dir), 'a refused stop is no stop');
  await asSession(t, ['그만해 주세요'], async () => {
    const r = await stop('--by', 'user', '--why', '사용자가 그만하라고 함');
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /멈춤: 사용자의 말\. 사용자가 그만하라고 함\n[^]*start --resume/);
    assert.equal(stopAt(dir), null);
    await pf(dir, 'items', 'check');
    assert.ok(stopAt(dir), 'the run goes on');
  });
  noteTurn(dir, 3, ENV);
  assert.equal((await stop('--by', 'error', '--why', '브라우저가 죽음')).code, 0);
  assert.equal(stopAt(dir), null);
  const codex = proposalRun(t);
  assert.equal((await pf(codex, 'stop', '--by', 'error', '--why', '오류')).code, 0, 'without a record of the session nothing is held or refused');
});

test('the hook itself: one JSON line that blocks, and silence for anything it cannot use', (t) => {
  const dir = working(t), env = { ...process.env, CLAUDE_PROJECT_DIR: '' };
  const hook = (input) => { const r = spawnSync(process.execPath, [join(HERE, 'run-stop.mjs')], { input, env, encoding: 'utf8' }); return [r.status, r.stdout, r.stderr]; };
  const [status, out, err] = hook(JSON.stringify({ session_id: ID, cwd: dir }));
  assert.deepEqual([status, err, JSON.parse(out).decision], [0, '', 'block']);
  writeFileSync(join(dir, 'turn.json'), '{');
  for (const input of ['', '{', 'null', '[]', '\uFEFF{}', JSON.stringify({ session_id: ID, cwd: dir })]) assert.deepEqual(hook(input), [0, '', ''], input);
  writeJson(join(dir, 'turn.json'), { session: ID, at: 1, count: 0, total: 0 });
  writeFileSync(join(dir, 'run.json'), '{');
  assert.deepEqual(hook(JSON.stringify({ session_id: ID, cwd: dir })), [0, '', '']);
});

test('SKILL.md hangs the hook on Stop, by a path the plugin fills in', () => {
  const head = readFileSync(join(HERE, '../SKILL.md'), 'utf8').split(/\r?\n---/)[0];
  assert.match(head, /\nhooks:\n {2}Stop:\n {4}- hooks:\n {8}- type: command\n {10}command: node\n {10}args: \["\$\{CLAUDE_PLUGIN_ROOT\}\/skills\/persona-feedback-ui\/scripts\/run-stop\.mjs"\]\n {10}timeout: 30$/);
});

// ---------- the text that the user has to get ----------

const between = (reason) => /\n\[보낼 글\]\n([^]*)\n\[보낼 글 끝\]$/.exec(reason)[1];
const LINES = ['항목의 근거가 된 의견 20건, 지적했으나 항목으로 만들지 않은 의견 4건', '  항목으로 만들지 않음: O17(화면에서 확인한 의견). 업무 규칙이 화면에 없음', '시안의 그림 검토에서 나왔으나 고치지 않은 점 4건', '합성 인물의 이름: 하위 에이전트가 찾음', '데이터셋 커밋 a1a1', '공공누리 1유형, 표준직업분류'];
/** A run that is done, whose `finish` gave these lines to this session. */
function done(t) {
  const dir = working(t);
  updateRun(dir, (r) => { r.phases.finish.status = 'done'; });
  noteToSend(dir, 'finish', LINES.join('\n'), ENV);
  return dir;
}

test('a last report that shortened or left out lines is sent back once, with the whole text', (t) => {
  const dir = done(t), reply = `개선을 마쳤습니다.\n${LINES.slice(0, 1).join('\n')}\n데이터셋은 공개 자료입니다.`, reason = stopAt(dir, { last_assistant_message: reply });
  assert.match(reason, /finish 가 낸 '결과 보고에 그대로 옮길 줄' 가운데 5줄이 빠지거나 바뀜\(예: 항목으로 만들지 않음: O17[^\n]*그 아래에 결과 파일의 경로와 나머지 보고를 적어 지금 다시 보냄/);
  assert.equal(between(reason), LINES.join('\n'));
  assert.equal(stopAt(dir, { last_assistant_message: '다 끝났습니다' }), null, 'a later answer is no report');
});

test('a report with every line passes in any markup, and what comes after it is not looked at', (t) => {
  const told = [LINES.join('\n'), LINES.map((l) => `- **${l.trim()}**`).join('\n'), LINES.map((l) => `> ${l.trim()}`).join('\n').normalize('NFD')];
  for (const text of told) {
    const dir = done(t);
    assert.equal(stopAt(dir, { last_assistant_message: `보고\n${text}\n\n경로: out/reviews.html` }), null);
    assert.equal(stopAt(dir, { last_assistant_message: '네, 끝났습니다' }), null);
  }
});

test('nothing is asked of another session, without a message, or before finish passed', (t) => {
  const dir = done(t), short = { last_assistant_message: '끝' };
  assert.equal(stopAt(dir), null, 'an older Claude Code gives no message');
  assert.equal(stopAt(dir, { ...short, session_id: 'another-session' }), null);
  updateRun(dir, (r) => { r.phases.finish.status = 'failed'; });
  assert.doesNotMatch(stopAt(dir, short) ?? '', /보낼 글/);
  updateRun(dir, (r) => { r.phases.finish.status = 'done'; });
  assert.ok(stopAt(dir, { ...short, background_tasks: [{}] }), 'none of these used it up');
  const codex = working(t);
  noteToSend(codex, 'finish', 'x', {});
  assert.throws(() => readJson(join(codex, 'to-send.json')));
});

test('the text of a checkpoint is held to what checkpoint open printed, until it is answered', async (t) => {
  for (const n of [1, 2]) {
    const dir = working(t, 0, { until: n }), open = async () => { let r; await asSession(t, [], async () => { r = await pf(dir, 'checkpoint', 'open', String(n)); }); assert.equal(r.code, 0, r.err); return r.out; };
    if (n === 2) await openDraft(dir);
    const out = await open(), shown = out.split('\n물을 것\n')[0].split('\n').slice(1), short = shown.filter((l) => !l.includes('확신의 근거')).join('\n');
    const reason = stopAt(dir, { last_assistant_message: `${short}\n1. 권고대로 승인` });
    assert.match(reason, new RegExp(`마지막 답에 확인 ${n}의 글 가운데 \\d+줄이 빠지거나 바뀜\\(예: 확신 0\\.9[^\\n]*물음을 번호 목록으로 적어`));
    assert.equal(between(reason), shown.join('\n'));
    assert.equal(stopAt(dir, { last_assistant_message: '1번을 고르면 됩니다' }), null);
    const again = (await open()).split('\n물을 것\n')[0];
    assert.equal(stopAt(dir, { last_assistant_message: `${again}\n1. 권고대로 승인` }), null);
    await open();
    assert.equal((await answer(dir, n, { answer: 'approved' })).code, 0);
    assert.match(stopAt(dir, { last_assistant_message: '승인하셨습니다' }) ?? '턴을 끝내지 않고', /턴을 끝내지 않고/);
  }
});
