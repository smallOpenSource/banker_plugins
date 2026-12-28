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
  for (const args of [[], ['--by', 'user'], ['--by', 'me', '--why', 'x'], ['--by', 'user', '--why', ' '], ['--by', 'error', '--why', '가\n나']]) assert.equal((await stop(...args)).code, 2, args.join(' '));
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
