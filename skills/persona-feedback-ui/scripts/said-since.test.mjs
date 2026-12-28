// When the user last spoke, read from made-up records of both runtimes, and checkpoint 2, which takes no earlier word.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { commands } from './lib/checkpoint.mjs';
import { readJson, readRun, writeJson } from './lib/run-state.mjs';
import { saidSince } from './lib/said-since.mjs';
import { change, openDraft, pf, proposalRun } from './checkpoint-fixtures.mjs';
import { removeTree } from './remove-tree.mjs';

const ID = '01a2b74e-12fa-7aa2-b2e0-09408e07dd77', SINCE = Date.parse('2026-01-01T00:00:00Z');
const at = (minutes) => new Date(SINCE + minutes * 60000).toISOString();
/** The environment of a session of one runtime whose record holds the entries. */
function session(t, runtime, entries) {
  const home = mkdtempSync(join(tmpdir(), 'pf-said-')), claude = runtime === 'claude';
  t.after(() => removeTree(home));
  const dir = claude ? join(home, 'projects', '-work') : join(home, 'sessions', '2026', '01', '01');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, claude ? `${ID}.jsonl` : `rollout-2026-01-01T00-00-00-${ID}.jsonl`), entries.map((e) => `${typeof e === 'string' ? e : JSON.stringify(e)}\n`).join(''));
  return claude ? { CLAUDE_CONFIG_DIR: home, CLAUDE_CODE_SESSION_ID: ID } : { CODEX_HOME: home, CODEX_THREAD_ID: ID };
}
const user = (content, more = {}, minutes = 1) => ({ type: 'user', timestamp: at(minutes), message: { role: 'user', content }, ...more });
const result = (toolUseResult) => user([{ type: 'tool_result', tool_use_id: 't', content: 'x' }], { toolUseResult });
const queued = (more) => ({ type: 'attachment', timestamp: at(1), attachment: { type: 'queued_command', commandMode: 'prompt', prompt: '승인', ...more } });
const codex = (payload, minutes = 1) => ({ timestamp: at(minutes), type: 'event_msg', payload });
const asked = (output) => [codex({ type: 'function_call', name: 'request_user_input', call_id: 'c' }), codex({ type: 'function_call_output', call_id: 'c', output })];

test('Claude Code: only what a person typed or chose after the moment counts', (t) => {
  const said = (...entries) => saidSince(session(t, 'claude', entries), SINCE);
  for (const [what, entry] of [['a message', user('권고대로 승인')], ['a message in parts', user([{ type: 'text', text: '승인' }])], ['a message with its origin', user('승인', { origin: { kind: 'human' } })],
    ['a chosen answer', result({ questions: [{}], answers: { 승인: '권고대로 승인' } })], ['a message typed during the work', queued()]]) assert.equal(said(entry), true, what);
  for (const [what, entry] of [['an earlier message', user('제시본을 봤어요', {}, -1)], ['the output of a tool', result({ stdout: 'x' })], ['a question without an answer', result({ questions: [{}], answers: {} })],
    ['the text of a skill', user('글', { isMeta: true })], ['a message to an agent', user('글', { isSidechain: true })], ['a summary', user('글', { isCompactSummary: true })], ['the end of a task', user('<task-notification>끝</task-notification>')],
    ['a message of another agent', user('글', { origin: { kind: 'peer' } })], ['a command', user('<command-name>/model</command-name>')], ['a stop', user([{ type: 'text', text: '[Request interrupted by user]' }])],
    ['a queued notice', queued({ commandMode: 'task-notification' })], ['the assistant', { type: 'assistant', timestamp: at(1), message: { content: '승인할까요?' } }]]) assert.equal(said(user('시작', {}, -9), entry), false, what);
});

test('Codex: messages and answers after the moment count, what the runtime writes does not', (t) => {
  const said = (...entries) => saidSince(session(t, 'codex', entries), SINCE), message = { type: 'item_completed', item: { type: 'UserMessage' } };
  for (const [what, ...entries] of [['a message', codex(message)], ['a message of an older version', codex({ type: 'user_message', message: '승인' })], ['an answer', ...asked('{"answers":{"q":{"answers":["권고대로 승인"]}}}')], ['a verified answer', codex({ type: 'verified_answer', questions: [{}] })]]) assert.equal(said(...entries), true, what);
  for (const [what, ...entries] of [['an earlier message', codex(message, -1)], ['no answer', ...asked('{"answers":{}}')], ['an empty answer', ...asked('{"answers":{"q":{"answers":[]}}}')], ['a cancelled question', ...asked('cancelled')],
    ['an instruction file', { timestamp: at(1), type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>' }] } }], ['the agent', codex({ type: 'item_completed', item: { type: 'AgentMessage' } })]]) assert.equal(said(...entries), false, what);
});

test('a long record is read back to the moment, a broken line is passed over, and no record is not a no', (t) => {
  const long = Array.from({ length: 6 }, () => ({ type: 'assistant', timestamp: at(2), message: { content: 'x'.repeat(1024 * 1024) } }));
  assert.equal(saidSince(session(t, 'claude', [user('승인'), ...long]), SINCE), true, 'before 6 MB of later entries');
  assert.equal(saidSince(session(t, 'claude', [user('승인', {}, -1), '{"broken', ...long]), SINCE), false);
  for (const env of [{}, { CLAUDE_CODE_SESSION_ID: ID, CLAUDE_CONFIG_DIR: tmpdir() }, { CODEX_THREAD_ID: '../../x' }]) assert.equal(saidSince(env, SINCE), null);
  const claude = session(t, 'claude', [user('승인')]), silent = session(t, 'codex', []), quiet = session(t, 'claude', []);
  assert.deepEqual([{ ...claude, ...silent }, { ...quiet, ...silent }, { ...quiet, CODEX_THREAD_ID: ID, CODEX_HOME: tmpdir() }].map((env) => saidSince(env, SINCE)), [true, false, null], 'one runtime inside the other');
});

test('checkpoint 2 takes no answer that came before the proposal was opened and shown', async (t) => {
  const dir = proposalRun(t);
  await openDraft(dir);
  await pf(dir, 'checkpoint', 'open', '2');
  const { at: opened } = readJson(join(dir, 'checkpoint-2/manifest.json')).opened, [, entry] = readRun(dir).checkpoints, shown = Date.parse(entry.shownAt);
  assert.ok(Date.parse(opened) <= shown);
  await openDraft(dir);
  await pf(dir, 'checkpoint', 'open', '2');
  assert.deepEqual([readJson(join(dir, 'checkpoint-2/manifest.json')).opened.at, readRun(dir).checkpoints[1].shownAt], [opened, entry.shownAt], 'the same proposal shown again keeps its time');
  const give = async (value, env) => {
    const out = [], io = { write: (s) => out.push(s) };
    writeJson(join(dir, 'answer.json'), { userText: '제시본을 봤어요', ...value });
    const code = await commands['checkpoint answer'].run({ positionals: ['2'], options: { run: dir, answer: join(dir, 'answer.json') }, cwd: dir, stdout: io, stderr: io, env }).catch((e) => { out.push(e.message); return e.exitCode; });
    return { code, out: out.join('') };
  };
  const spoke = (ms) => session(t, 'claude', [user('제시본을 봤어요', { timestamp: new Date(ms).toISOString() })]), early = spoke(shown - 1);
  for (const value of [{ answer: 'approved', answeredBy: 'user' }, { answer: 'changed', answeredBy: 'user', changes: [] }]) {
    const r = await give(value, early);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /온 사용자의 말이 없음[^]*할 일: [^]*'물을 것' 을 물음[^]*\n물은 뒤: [^\n]*턴을 끝냄/);
  }
  assert.deepEqual([existsSync(join(dir, 'approval-2.json')), readRun(dir).checkpoints[1].closedAt, readRun(dir).checkpoints[1].inputFollowUps], [false, '', 0]);
  change(dir, 'checkpoint-2/manifest.json', (m) => { m.opened.at = new Date(shown + 5000).toISOString(); });
  assert.equal((await give({ answer: 'approved', answeredBy: 'user' }, spoke(shown + 1000))).code, 1, 'shown first and opened later');
  const done = await give({ answer: 'approved', answeredBy: 'user' }, spoke(shown + 6000));
  assert.equal(done.code, 0, done.out);
  assert.match(done.out, /\n다음: [^\n]*modify compose\n[^\n]*턴을 끝내지 않고 다음 단계로 이어 감\n$/);
  assert.doesNotMatch(done.out, /확인하지 못함/);
});

test('without a record the answer is taken and said to be unproven; a test answer and a stop need none', async (t) => {
  for (const [value, env, code, unproven] of [[{ answer: 'approved', answeredBy: 'user' }, {}, 0, true], [{ answer: 'approved', answeredBy: 'test' }, null, 0, false], [{ answer: 'stopped', answeredBy: 'user' }, null, 0, false]]) {
    const dir = proposalRun(t), out = [], io = { write: (s) => out.push(s) };
    await openDraft(dir);
    await pf(dir, 'checkpoint', 'open', '2');
    writeJson(join(dir, 'answer.json'), { userText: '말', ...value });
    const got = await commands['checkpoint answer'].run({ positionals: ['2'], options: { run: dir, answer: join(dir, 'answer.json') }, cwd: dir, stdout: io, stderr: io, env: env ?? session(t, 'claude', []) });
    assert.deepEqual([got, /세션 기록으로 확인하지 못함/.test(out.join(''))], [code, unproven], out.join(''));
  }
});
