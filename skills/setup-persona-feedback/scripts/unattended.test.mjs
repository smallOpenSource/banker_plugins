// Tests for lib/unattended.mjs and the last line of `list`, with made-up Codex session records.
// Run from the repo root: node --test skills/setup-persona-feedback/scripts/unattended.test.mjs
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { main } from './lib/commands.mjs';
import { isUnattended } from './lib/unattended.mjs';

const root = mkdtempSync(join(tmpdir(), 'persona-unattended-'));
after(() => rmSync(root, { recursive: true, force: true }));
const THREAD = '01a2b503-268c-7003-b863-f4e0ca0f8ff9';

// A Codex home with one session record; its first line is long, as the real one is.
function codex(payload, { thread = THREAD, first } = {}) {
  const home = mkdtempSync(join(root, 'codex-'));
  const day = join(home, 'sessions', '2026', '12', '27');
  mkdirSync(day, { recursive: true });
  const line = first ?? JSON.stringify({ type: 'session_meta', payload: { base_instructions: { text: '가'.repeat(100_000) }, ...payload } });
  writeFileSync(join(day, `rollout-2026-12-27T10-00-12-${thread}.jsonl`), `${line}\n{"payload":{"source":"exec"}}\n`);
  return { CODEX_HOME: home, CODEX_THREAD_ID: THREAD };
}

test('codex exec 와 claude -p 만 물을 수 없는 실행이고, 기록이 말하지 않으면 모름', () => {
  assert.equal(isUnattended(codex({ source: 'exec' })), true);
  assert.equal(isUnattended(codex({ source: 'cli' })), false);
  assert.equal(isUnattended(codex({ source: { subagent: 'review' } })), false);
  assert.equal(isUnattended({ CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }), true);
  assert.equal(isUnattended({ CLAUDE_CODE_ENTRYPOINT: 'cli' }), false);
  assert.equal(isUnattended({}), false);
  for (const env of [codex({}), codex({}, { first: 'not json' }), codex({ source: 'exec' }, { thread: '01a2b503-0000-7003-b863-f4e0ca0f8ff9' }),
    { ...codex({ source: 'exec' }), CODEX_THREAD_ID: '../../x' }, { CODEX_HOME: join(root, 'none'), CODEX_THREAD_ID: THREAD },
    { ...codex({ source: 'exec' }), CLAUDE_CODE_ENTRYPOINT: 'cli' }]) assert.equal(isUnattended(env), null);
});

test('list 는 기본 국가가 없을 때만 마지막 줄에 묻지 않고 저장하라고 알림', async () => {
  const lastLine = async (env, saved) => {
    const config = mkdtempSync(join(root, 'config-'));
    const folder = join(config, 'banker', 'persona-feedback');
    mkdirSync(folder, { recursive: true });
    if (saved) writeFileSync(join(folder, 'source.json'), JSON.stringify({ schemaVersion: 1, defaultCountry: 'Japan', editions: {} }));
    const lines = [];
    assert.equal(await main(['list'], { env: { XDG_CONFIG_HOME: config, ...env }, out: (l) => lines.push(l), err: (l) => lines.push(l) }), 0, lines.join('\n'));
    return lines.at(-1);
  };
  assert.match(await lastLine(codex({ source: 'exec' })), /^물을 수 없는 실행: .*묻지 않음\. .*use Korea --default/);
  assert.match(await lastLine({ CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }), /^물을 수 없는 실행: /);
  assert.match(await lastLine(codex({})), /^물을 수 있는 실행인지 모름: .*한 번만 묻고/);
  for (const [env, saved] of [[codex({ source: 'cli' })], [{}], [codex({ source: 'exec' }), true]]) assert.doesNotMatch(await lastLine(env, saved), /물을 수/);
});
