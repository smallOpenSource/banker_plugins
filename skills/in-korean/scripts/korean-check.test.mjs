// Tests for korean-check.mjs. Run: node --test skills/in-korean/scripts/korean-check.test.mjs
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { decidePreTool, decideStop, entryOf, judge, lastAnswer, prose, readFlushed, run, TAG } from './korean-check.mjs';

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
  for (const t of ['a'.repeat(200000), 'ab.'.repeat(70000), 'word '.repeat(40000), '-.'.repeat(100000)]) {
    const s = Date.now();
    judge(t);
    assert.ok(Date.now() - s < 1000, `${t.length} chars took ${Date.now() - s} ms`);
  }
});

test('code, inline code, URLs, paths and dotted names are taken out before counting', () => {
  const p = prose('보기 ```js\nconst longEnglishIdentifier = 1;\n``` `someInlineCode` https://example.com/a/b C:\\Users\\x\\file.txt skills/a/b.mjs cdp.mjs');
  assert.doesNotMatch(p, /longEnglish|someInline|example|Users|skills|cdp/);
  assert.match(p, /보기/);
  assert.equal(judge('설정은 .claude.json, .eslintrc.json, .prettierrc.yaml, .dockerignore.bak 네 파일에서 읽습니다').latin, 0, 'a dotted name may start with a dot');
});

test('~~~ blocks, indented fences and a fence left open are code too; prose between two blocks is counted', () => {
  const code = 'const settings = loadSettingsFromTheUserFolder(argument);\nreturn settings.filter(Boolean).map(String);';
  for (const t of [`~~~js\n${code}\n~~~`, `- 항목\n  \`\`\`js\n  ${code}\n  \`\`\``, `\`\`\`js\n${code}`, `~~~js\r\n${code}\r\n~~~\r\n`]) {
    assert.equal(judge(`설정은 아래와 같습니다.\n\n${t}`).english, false, t);
  }
  // An opening fence that does not start its line still pairs with the closing one.
  const tail = '이 설정을 적용한 뒤 서버를 다시 시작하고 상태를 확인합니다.';
  assert.equal(judge(`설정은 다음과 같습니다: \`\`\`js\n${code}\n\`\`\`\n${tail}`).english, false);
  assert.equal(judge(`\`\`\`npm i\`\`\` installs the package, and every check passed without any errors.`).english, true);
  assert.equal(judge(`~~~\na\n~~~\nThe configuration was updated and every check passed without errors.\n~~~\nb\n~~~`).english, true);
});

test('the edges of the count: 40 Latin letters at least, under 30% Hangul', () => {
  const counts = (hangul, latin) => judge(`${'가'.repeat(hangul)} ${'a'.repeat(latin)}`);
  assert.deepEqual(counts(0, 39), { english: false, hangul: 0, latin: 39 });
  assert.equal(counts(0, 40).english, true);
  assert.equal(counts(30, 70).english, false, 'exactly 30%');
  assert.equal(counts(29, 71).english, true);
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

test('Stop leaves a whole-JSON answer alone (claude -p, codex exec: blocking replaces the result), and asks to print an exception again', () => {
  const verdict = { verdict: 'APPROVE', summary: 'All of the requirements in the plan are covered by a test that fails without the change.' };
  assert.equal(judge(JSON.stringify(verdict)).english, true, 'English by the count alone');
  for (const t of [JSON.stringify(verdict), `\n${JSON.stringify([verdict], null, 2)}\n`]) assert.equal(decideStop({ last_assistant_message: t }), null);
  assert.equal(decideStop({ last_assistant_message: `{ this is not JSON } ${ENGLISH}` }).decision, 'block');
  assert.match(decideStop({ last_assistant_message: ENGLISH }).reason, /글자 그대로 빠짐없이 다시 출력/);
});

test('pre-tool: a subagent\'s tool call is not judged (its transcript_path is the parent session\'s)', () => {
  assert.equal(decidePreTool({ transcript_path: 't', agent_id: 'a1', agent_type: 'Explore' }, () => claudeText(NARRATION)), null);
});

test('the printed line is ASCII, so no shell code page can change the Korean in it', () => {
  const out = run(['--stop'], JSON.stringify({ last_assistant_message: ENGLISH }));
  assert.ok(/^[\x20-\x7e]+\n$/.test(out), out);
  assert.match(JSON.parse(out).reason, /한국어로 다시 써서/);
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
  // A search or an image made on the server leaves one line and no output line: the text before it is an earlier step.
  for (const type of ['tool_search_output', 'web_search_call', 'image_generation_call']) {
    const step = line({ type: 'response_item', payload: { type } });
    assert.equal(lastAnswer([codexText(NARRATION), step, codexText('한국어 설명입니다.')].join('\n')), '한국어 설명입니다.', type);
  }
  for (const type of ['custom_tool_call', 'tool_search_call', 'reasoning']) assert.equal(entryOf({ type: 'response_item', payload: { type } }), null, type);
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

test('pre-tool waits a moment for Claude Code to write this tool call (and the text before it) into the transcript', () => {
  const user = line({ type: 'user', message: { content: 'go' } });
  const text = line({ type: 'assistant', message: { content: [{ type: 'text', text: NARRATION }] } });
  const call = line({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_01', name: 'Bash' }] } });
  const states = [null, user, `${user}\n${text}`, `${user}\n${text}\n${call}`];
  let reads = 0;
  const late = () => { const s = states[Math.min(reads++, 3)]; if (s === null) throw new Error('ENOENT'); return s; };
  assert.match(decidePreTool({ transcript_path: 't', tool_use_id: 'toolu_01' }, late).hookSpecificOutput.additionalContext, /한국어로 씁니다/);
  assert.equal(reads, 4);
  let slept = 0;
  assert.equal(readFlushed('toolu_never', () => user, (ms) => { slept += ms; })('t', 1), user, 'what is there is read after the wait');
  assert.equal(slept, 300, 'and the wait has an end');
  const read = () => user;
  for (const id of ['call_1', undefined, 3]) assert.equal(readFlushed(id, read), read, 'Codex and unknown ids do not wait');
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
  // Pre-tool reads the last 1 MB only: the English 1.5 MB from the end reaches Stop (4 MB) and not pre-tool.
  const far = join(root, 'far.jsonl');
  writeFileSync(far, `${claudeText(ENGLISH)}\n${'x'.repeat(3 << 19)}\n${line({ type: 'assistant', message: { content: [{ type: 'text', text: '다음 단계입니다.' }] } })}\n`);
  assert.equal(go('--pre-tool', JSON.stringify({ transcript_path: far })).stdout, '');
  assert.equal(JSON.parse(go('--stop', JSON.stringify({ transcript_path: far })).stdout).decision, 'block');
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
