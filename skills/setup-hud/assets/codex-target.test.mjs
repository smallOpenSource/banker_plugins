// Tests for codex-target.mjs and the command that uses it. Run: node --test skills/setup-hud/assets/codex-target.test.mjs
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { named } from './codex-target.mjs';

const root = mkdtempSync(join(tmpdir(), 'codex-target-'));
after(() => rmSync(root, { recursive: true, force: true }));
const SCRIPT = fileURLToPath(new URL('./codex-status-line.mjs', import.meta.url));
const ID = '0199aaaa-bbbb-7ccc-8ddd-eeeeffff0000';
const BASE = 'model = "x"\n';
const user = (text) => ({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } });
let n = 0;

function home(entries) {
  const dir = join(root, `h${n++}`), day = join(dir, 'sessions', '2026', '12', '28');
  mkdirSync(day, { recursive: true });
  writeFileSync(join(dir, 'config.toml'), BASE);
  if (entries) writeFileSync(join(day, `rollout-2026-12-28T10-00-00-${ID}.jsonl`), entries.map((e) => JSON.stringify(e)).join('\n'));
  return { CODEX_HOME: dir, CODEX_THREAD_ID: ID };
}
function cli(env, ...args) {
  const { CLAUDE_CODE_SESSION_ID: _claude, CODEX_THREAD_ID: _codex, ...rest } = process.env;
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { ...rest, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  return { code: r.status, out: r.stdout, config: readFileSync(join(env.CODEX_HOME, 'config.toml'), 'utf8') };
}

test('on and off with no word of the user change nothing and give the finished question', () => {
  const env = home([user('[$banker-setup-hud](/home/u/.codex/skills/setup-hud/SKILL.md)')]);
  for (const args of [['on'], ['off'], ['on', '--preset', 'minimal'], ['on', '--said'], ['on', '--said', '상태표시줄 켜 줘']]) {
    const { code, out, config } = cli(env, ...args);
    assert.equal(code, 1, args.join(' '));
    assert.equal(config, BASE);
    assert.ok(!existsSync(join(env.CODEX_HOME, 'config.toml.banker-hud.bak')));
    const letter = out.split('[보낼 글]\n')[1].split('[보낼 글 끝]')[0];
    for (const part of ['1. Codex', '2. 같은 머신의 Claude Code', 'config.toml', 'settings.json', '아직 아무것도 바꾸지 않았습니다']) assert.ok(letter.includes(part), part);
  }
  assert.match(cli(env, 'on', '--preset', 'minimal').out, /on --preset minimal --said/);
  assert.match(cli(env, 'off').out, /끌까요/);
});

test('ask writes nothing and ends well', () => {
  const env = home();
  for (const [verb, word] of [['on', '켤까요'], ['off', '끌까요'], ['status', '볼까요']]) {
    const { code, out, config } = cli(env, 'ask', verb);
    assert.equal(code, 0);
    assert.ok(out.startsWith('[보낼 글]\n') && out.includes(word));
    assert.equal(config, BASE);
  }
});

test('on with the words of the user, then off with the same words from an earlier turn', () => {
  const env = home([user('$banker-setup-hud'), user('Codex 쪽으로 켜 줘'), user('써 보니 정신없네. 다시 꺼 줘')]);
  const on = cli(env, 'on', '--said', 'Codex 쪽으로 켜 줘');
  assert.equal(on.code, 0);
  assert.match(on.config, /status_line = /);
  const off = cli(env, 'off', '--said', 'Codex 쪽으로 켜 줘');
  assert.equal(off.code, 0);
  assert.doesNotMatch(off.config, /status_line/);
});

test('words the user did not say do not count, and what the runtime wrote is not the user', () => {
  const env = home([user('# AGENTS.md instructions for /w\nCodex 는'), user('<environment_context>Codex</environment_context>'), user('$banker-setup-hud 10분 안에')]);
  assert.match(named('Codex', env), /사용자 말에 없음/);
  assert.match(named('1', env), /사용자 말에 없음/);
  assert.equal(named('1', home([user('$banker-setup-hud'), user('1\n')])), '');
  const asked = [{ payload: { type: 'function_call', name: 'request_user_input', call_id: 'c1' } }, { payload: { type: 'function_call_output', call_id: 'c1', output: '{"answers":{"q":{"answers":["Codex 자신의 상태표시줄"]}}}' } }];
  assert.equal(named('Codex 자신의 상태표시줄', home([user('$banker-setup-hud'), ...asked])), '');
});

test('with no record to read, the words alone decide', () => {
  for (const env of [{}, home(), { ...home([user('안녕')]), CLAUDE_CODE_SESSION_ID: 'x' }]) {
    for (const said of ['코덱스 쪽으로', '1', '1번', '첫 번째 것', '둘 다']) assert.equal(named(said, env), '', said);
    for (const said of ['2', '10분 뒤에', 'Claude 쪽으로', 'Codex 말고 Claude 로', '/home/u/.codex/config.toml']) assert.notEqual(named(said, env), '', said);
  }
});
