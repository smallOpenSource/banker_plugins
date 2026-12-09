// Tests for korean-check.mjs. Run: node --test skills/in-korean/scripts/korean-check.test.mjs
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { decidePreTool, decideStop, entryOf, judge, lastAnswer, prose, run, TAG } from './korean-check.mjs';

const HOOK = join(dirname(fileURLToPath(import.meta.url)), 'korean-check.mjs');
const root = mkdtempSync(join(tmpdir(), 'korean-check-'));
after(() => rmSync(root, { recursive: true, force: true }));

// Answers cut from a 2026-12-09 session in which reports went out in English despite the instruction hooks.
const ENGLISH = "The first gate run didn't reach a verdict, so I'm running the whole gate again.\n\n**First run**\n- Windows sign-ins: 0 failed sign-ins and 0 lockouts during the whole run. The new audit ran over SSH.\n- macOS and Windows: all tests passed (macOS 3691, Windows 3686).";
const KOREAN = "릴리스 박스 게이트를 다시 돌리고 있습니다.\n\n| 박스 | 결과 |\n|---|---|\n| Rocky8 | 3691건, 실패 0 |\n| Windows | 3686건, 실패 0 |\n\n- `release-box-gate.sh` 가 `KEEP_WIN` 을 직접 켭니다.";
const KOREAN_HEAVY_CODE = "아래 명령으로 복구합니다.\n\n```powershell\nCopy-Item C:\\ProgramData\\ssh\\sshd_config.bak C:\\ProgramData\\ssh\\sshd_config -Force\nStart-Service sshd\nGet-Service sshd\n```\n\n- `~/.cache/banker-release/boxes/win-guest-exec.sh` 를 씁니다. https://github.com/vercel-labs/agent-browser/pull/2776";
const NARRATION = "Next I'll add a check to the box gate that counts Windows sign-in failures directly and wire it in.";

const line = (o) => JSON.stringify(o);
const claudeText = (text) => line({ type: 'assistant', message: { content: [{ type: 'text', text }, { type: 'tool_use', name: 'Bash' }] } });
const codexText = (text) => line({ type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] } });

test('English reports are English; Korean ones with tables, code, paths and URLs are not; short answers are never judged', () => {
  assert.equal(judge(ENGLISH).english, true);
  assert.equal(judge(NARRATION).english, true);
  assert.equal(judge(KOREAN).english, false);
  assert.equal(judge(KOREAN_HEAVY_CODE).english, false);
  assert.equal(judge('ok').english, false);
  assert.equal(judge('').english, false);
  assert.equal(judge(undefined).english, false);
});

test('long text without slashes or dots is judged in linear time (the hook has 5 to 10 seconds)', () => {
  for (const t of ['a'.repeat(200000), 'ab.'.repeat(70000), 'word '.repeat(40000)]) {
    const s = Date.now();
    judge(t);
    assert.ok(Date.now() - s < 1000, `${t.length} chars took ${Date.now() - s} ms`);
  }
});

test('code, inline code, URLs, paths and dotted names are taken out before counting', () => {
  const p = prose('보기 ```js\nconst longEnglishIdentifier = 1;\n``` `someInlineCode` https://example.com/a/b C:\\Users\\x\\file.txt skills/a/b.mjs cdp.mjs');
  assert.doesNotMatch(p, /longEnglish|someInline|example|Users|skills|cdp/);
  assert.match(p, /보기/);
});

test('Stop blocks an English answer once and never when stop_hook_active is set (no loop)', () => {
  const out = decideStop({ last_assistant_message: ENGLISH });
  assert.equal(out.decision, 'block');
  assert.match(out.reason, /한국어로 다시 써서/);
  assert.ok(out.reason.endsWith(TAG));
  assert.match(out.reason, /다른 언어를 직접 요청한 글/, 'the same exception as the instruction: a translation the user asked for stays');
  assert.equal(decideStop({ last_assistant_message: ENGLISH, stop_hook_active: true }), null);
  assert.equal(decideStop({ last_assistant_message: KOREAN }), null);
  for (const bad of [null, 'x', 3]) assert.equal(decideStop(bad), null);
});

test('Claude Code transcript: only the text after the last user entry (prompt or tool result) counts', () => {
  const jsonl = [
    claudeText(ENGLISH),
    line({ type: 'user', message: { content: [{ type: 'tool_result', content: 'x' }] } }),
    claudeText('첫 줄입니다.'),
    'not json',
    line({ type: 'assistant', message: { content: [{ type: 'text', text: '둘째 줄입니다.' }] } }),
  ].join('\n');
  assert.equal(lastAnswer(jsonl), '첫 줄입니다.\n둘째 줄입니다.');
  assert.equal(decideStop({ transcript_path: 't' }, () => jsonl), null, 'the English answer belongs to an earlier step');
  assert.equal(decideStop({ transcript_path: 't' }, () => claudeText(ENGLISH)).decision, 'block');
  assert.equal(decideStop({ transcript_path: 'missing' }, () => { throw new Error('ENOENT'); }), null, 'an unreadable transcript never blocks');
});

test('Codex rollout: assistant output_text counts, developer messages are skipped, user messages and tool outputs stop the walk', () => {
  // The shape of a Codex 0.165.0 rollout (measured 2026-12-09).
  const jsonl = [
    line({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Run echo hi' }] } }),
    codexText(NARRATION),
    line({ type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', input: 'x' } }),
    line({ type: 'response_item', payload: { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'hook context' }] } }),
    line({ type: 'response_item', payload: { type: 'custom_tool_call_output', output: 'hi' } }),
    codexText('명령이 hi 를 찍었습니다.'),
    line({ type: 'event_msg', payload: { type: 'token_count' } }),
  ].join('\n');
  assert.equal(lastAnswer(jsonl), '명령이 hi 를 찍었습니다.');
  const beforeTool = jsonl.split('\n').slice(0, 4).join('\n');
  assert.equal(lastAnswer(beforeTool), NARRATION, 'the narration before a tool call');
  assert.equal(entryOf({ type: 'response_item', payload: { type: 'function_call_output' } }), 'stop');
  assert.equal(entryOf({ type: 'session_meta' }), null);
});

test('pre-tool: English narration adds a warning to the context, Korean adds nothing, the tool is never blocked', () => {
  const out = decidePreTool({ transcript_path: 't' }, () => claudeText(NARRATION));
  assert.equal(out.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.match(out.hookSpecificOutput.additionalContext, /한국어로 씁니다/);
  assert.equal(out.decision, undefined);
  assert.equal(decidePreTool({ transcript_path: 't' }, () => codexText(NARRATION)).hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(decidePreTool({ transcript_path: 't' }, () => claudeText('게이트 스크립트에 감사 단계를 연결합니다.')), null);
  assert.equal(decidePreTool({}), null);
  assert.equal(decidePreTool({ transcript_path: 3 }), null);
});

test('run: the mode comes from the command line, bad input gives no output', () => {
  const stop = JSON.stringify({ last_assistant_message: ENGLISH });
  assert.equal(JSON.parse(run(['--stop'], stop)).decision, 'block');
  assert.equal(run([], stop), '', 'no mode, nothing');
  assert.equal(run(['--stop'], 'not json'), '');
  assert.equal(run(['--pre-tool'], '{}'), '');
});

test('the hook as the runtimes start it: stdin JSON in, one line or nothing out, exit 0; it reads only the end of a long transcript', () => {
  const t = join(root, 't.jsonl');
  // Longer than the Stop tail (4 MB) with an English answer at the very start: read whole, that answer would block.
  writeFileSync(t, `${claudeText(ENGLISH)}\n${'x'.repeat(5 << 20)}\n${line({ type: 'assistant', message: { content: [{ type: 'text', text: '마지막 답변은 한국어입니다.' }] } })}\n`);
  const go = (mode, input) => spawnSync(process.execPath, [HOOK, mode], { input, encoding: 'utf8' });
  const r = go('--stop', JSON.stringify({ transcript_path: t, stop_hook_active: false }));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '', 'only the tail was read: the Korean last answer');
  const e = join(root, 'e.jsonl');
  writeFileSync(e, `${'x'.repeat(5 << 20)}\n${claudeText(ENGLISH)}\n`);
  assert.equal(JSON.parse(go('--stop', JSON.stringify({ transcript_path: e, stop_hook_active: false })).stdout).decision, 'block');
  assert.equal(go('--stop', JSON.stringify({ transcript_path: e, stop_hook_active: true })).stdout, '');
  assert.equal(JSON.parse(go('--pre-tool', JSON.stringify({ transcript_path: e })).stdout).hookSpecificOutput.hookEventName, 'PreToolUse');
  const junk = go('--stop', 'not json');
  assert.equal(junk.status, 0);
  assert.equal(junk.stdout, '');
});

test('the copy stands alone: it imports only node built-ins', () => {
  const src = readFileSync(HOOK, 'utf8');
  const imports = [...src.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
  assert.ok(imports.length > 0);
  for (const m of imports) assert.match(m, /^node:/, m);
});
