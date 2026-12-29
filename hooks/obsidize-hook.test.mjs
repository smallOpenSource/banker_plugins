#!/usr/bin/env node
/*
 * Tests for the obsidizer PostToolUse hook. Run: `node --test hooks/`.
 *
 * Each test builds a throwaway plugin tree (hook + a stub canonicalizer) and a throwaway
 * vault under the OS temp dir. The live .omc/wiki/ is never touched.
 *
 * Scope: this exercises the hook's own contract — gating, path resolution, dispatch,
 * fail-safe, observability. The canonicalizer is a stub implementing the documented CLI,
 * so real canonicalization is covered by the canonicalizer's own tests, not here.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { statements } from './obsidize-hook.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REAL_HOOK = join(HERE, 'obsidize-hook.mjs');
const REAL_CANONICALIZER = join(HERE, '..', 'skills', 'obsidizer', 'obsidize.mjs');

const UPDATE_MARKER = '## Update (';

// Verbatim shape of what wiki_ingest returns (OMC src/tools/wiki-tools.ts).
const INGEST_RESPONSE = 'Wiki ingest complete.\n- Created: none\n- Updated: test-page.md\n- Total affected: 1';
const INGEST_RESPONSE_NO_PATH = 'Wiki ingest complete.\n- Created: none\n- Updated: none\n- Total affected: 0';

const PAGE_BEFORE = [
  '---',
  'title: Test Page',
  'tags: [alpha]',
  '---',
  '',
  '# Test Page',
  '',
  '',
  '',
  'Body text sitting under too many blank lines.',
  '',
  '---',
  '',
  `${UPDATE_MARKER}2026-07-15T10:00:00.000Z)`,
  '',
  '',
  '',
  'Merged content that must keep its exact spacing.',
  '',
].join('\n');

// Reserved, and rewritten by every ingest — so it is always the freshest file in the vault.
// Deliberately messy: if the hook ever hands it to the canonicalizer, these bytes change.
const INDEX_BEFORE = ['# Index', '', '', '', '- [[test-page]]', ''].join('\n');

const STUB_CANONICALIZER = `#!/usr/bin/env node
// Test double for skills/obsidizer/obsidize.mjs. Implements only the CLI contract the hook
// depends on: node obsidize.mjs <path> [--profile=auto|omc|generic] [--dry-run] [--json].
// Its transform is a miniature of the real ruleset: collapse blank-line runs, leave any
// '## Update (<ts>)' section byte-identical, and be a fixed point on a second run.
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';

const args = process.argv.slice(2);
appendFileSync(process.env.STUB_ARGV_LOG, JSON.stringify(args) + '\\n');
if (process.env.STUB_FAIL === '1') {
  process.stderr.write('stub canonicalizer failure\\n');
  process.exit(1);
}
const target = args.find((a) => !a.startsWith('--'));
const before = readFileSync(target, 'utf8');
const [head, ...rest] = before.split(/(?=^## Update \\()/m);
const after = head.replace(/\\n{3,}/g, '\\n\\n') + rest.join('');
if (after !== before) writeFileSync(target, after);
if (args.includes('--json')) process.stdout.write(JSON.stringify({ path: target, changed: after !== before }));
`;

// A structurally valid OMC page: the 9-key frontmatter serializePage emits, plus an
// appended Update section. Used only by the real-canonicalizer integration test.
const OMC_PAGE = [
  '---',
  'title: "Test Page"',
  'tags: ["#Beta", "alpha", "alpha"]',
  'created: 2026-07-01T00:00:00.000Z',
  'updated: 2026-07-01T00:00:00.000Z',
  'sources: ["s1"]',
  'links: ["zeta-page", "alpha-page"]',
  'category: reference',
  'confidence: high',
  'schemaVersion: 1',
  '---',
  '',
  '# Test Page',
  '',
  '',
  '',
  'Body text sitting under too many blank lines.',
  '',
  '---',
  '',
  `${UPDATE_MARKER}2026-07-15T10:00:00.000Z)`,
  '',
  '',
  '',
  'Merged content that must keep its exact spacing.',
  '',
].join('\n');

const trees = [];
after(() => { for (const tree of trees) rmSync(tree.tmp, { recursive: true, force: true }); });

function makeTree({ realCanonicalizer = false } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'obsidize-hook-'));
  const pluginRoot = join(tmp, 'plugin');
  mkdirSync(join(pluginRoot, 'hooks'), { recursive: true });
  mkdirSync(join(pluginRoot, 'skills', 'obsidizer'), { recursive: true });
  copyFileSync(REAL_HOOK, join(pluginRoot, 'hooks', 'obsidize-hook.mjs'));
  const canonicalizer = join(pluginRoot, 'skills', 'obsidizer', 'obsidize.mjs');
  if (realCanonicalizer) copyFileSync(REAL_CANONICALIZER, canonicalizer);
  else writeFileSync(canonicalizer, STUB_CANONICALIZER);

  const project = join(tmp, 'project');
  const wikiDir = join(project, '.omc', 'wiki');
  mkdirSync(wikiDir, { recursive: true });
  writeFileSync(join(wikiDir, 'test-page.md'), realCanonicalizer ? OMC_PAGE : PAGE_BEFORE);
  writeFileSync(join(wikiDir, 'index.md'), INDEX_BEFORE);
  if (realCanonicalizer) writeFileSync(join(wikiDir, 'log.md'), '# Log\n');

  const argvLog = join(tmp, 'stub-argv.log');
  writeFileSync(argvLog, '');

  const tree = { tmp, pluginRoot, project, wikiDir, argvLog };
  trees.push(tree);
  return tree;
}

const arm = (tree) => writeFileSync(join(tree.wikiDir, '.obsidizer'), '');

function runHook(tree, payload, { stubFail = false, cwd = tree.project, env: extraEnv = {} } = {}) {
  const env = { ...process.env, STUB_ARGV_LOG: tree.argvLog, STUB_FAIL: stubFail ? '1' : '0' };
  delete env.OMC_STATE_DIR; // never let the real environment redirect the fixture vault
  return spawnSync(process.execPath, [join(tree.pluginRoot, 'hooks', 'obsidize-hook.mjs')], {
    input: typeof payload === 'string' ? payload : JSON.stringify(payload),
    encoding: 'utf8',
    cwd,
    env: { ...env, ...extraEnv },
  });
}

const payloadFor = (tree, text) => ({
  session_id: 'test-session',
  cwd: tree.project,
  tool_name: 'mcp__plugin_oh-my-claudecode_t__wiki_ingest',
  tool_input: { title: 'Test Page' },
  tool_response: { content: [{ type: 'text', text }] },
  effort: 'medium',
});

const readArgv = (tree) => readFileSync(tree.argvLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const page = (tree) => readFileSync(join(tree.wikiDir, 'test-page.md'), 'utf8');
const updateSection = (text) => text.slice(text.indexOf(UPDATE_MARKER));

function logLines(tree) {
  const path = join(tree.wikiDir, '.obsidizer-hook.log');
  return existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean) : [];
}

const snapshot = (dir) => Object.fromEntries(readdirSync(dir).sort().map((f) => [f, readFileSync(join(dir, f), 'utf8')]));

test('fires-when-armed: the touched page is canonicalized', () => {
  const tree = makeTree();
  arm(tree);

  const res = runHook(tree, payloadFor(tree, INGEST_RESPONSE));

  assert.equal(res.status, 0);
  assert.notEqual(page(tree), PAGE_BEFORE, 'page should have been rewritten');
  assert.ok(!/\n{3,}/.test(page(tree).split(UPDATE_MARKER)[0]), 'blank-line runs collapsed');
  assert.deepEqual(readArgv(tree), [[join(tree.wikiDir, 'test-page.md'), '--profile=omc', '--json']],
    'canonicalizer invoked once, on the touched page, under the OMC profile with a json report');
});

test('no-op-when-flag-absent: exit 0, zero bytes changed anywhere', () => {
  const tree = makeTree();
  const before = snapshot(tree.wikiDir);

  const res = runHook(tree, payloadFor(tree, INGEST_RESPONSE));

  assert.equal(res.status, 0);
  assert.deepEqual(snapshot(tree.wikiDir), before, 'vault is byte-identical');
  assert.equal(readArgv(tree).length, 0, 'canonicalizer never invoked');
  assert.ok(!existsSync(join(tree.wikiDir, '.obsidizer-hook.log')), 'a disarmed hook writes no log either');
});

test('idempotent: a second fire changes nothing further', () => {
  const tree = makeTree();
  arm(tree);

  runHook(tree, payloadFor(tree, INGEST_RESPONSE));
  const afterFirst = snapshot(tree.wikiDir);
  runHook(tree, payloadFor(tree, INGEST_RESPONSE));

  assert.deepEqual(snapshot(tree.wikiDir), afterFirst, 'second run is a byte-level no-op');
});

test('never-re-enters: the hook source names no MCP tool', () => {
  const src = readFileSync(REAL_HOOK, 'utf8');
  for (const token of ['mcp__', 'wiki_ingest', 'wiki_add', 'wiki_delete', 'wiki_read', 'wiki_list', 'wiki_query', 'wiki_lint']) {
    assert.ok(!src.includes(token), `hook must not reference ${token} — calling one would re-enter this hook`);
  }
});

test('no LLM injection, no coupling to OMC internals', () => {
  const src = readFileSync(REAL_HOOK, 'utf8');
  assert.ok(!src.includes('additionalContext'), 'the hook must not inject context into the LLM');
  assert.ok(!src.includes('.wiki-lock'), "the hook must not depend on OMC's internal lock file");
});

test('preserve-only: the ## Update section is not reformatted', () => {
  const tree = makeTree();
  arm(tree);

  runHook(tree, payloadFor(tree, INGEST_RESPONSE));

  assert.equal(updateSection(page(tree)), updateSection(PAGE_BEFORE),
    'the section mergePage just appended survives byte-for-byte');
});

test('fail-safe: a malformed payload exits 0 and logs one line', () => {
  const tree = makeTree();
  arm(tree);

  const res = runHook(tree, '{not json');

  assert.equal(res.status, 0);
  const lines = logLines(tree);
  assert.equal(lines.length, 1, 'exactly one log line');
  assert.match(lines[0], /^\d{4}-\d{2}-\d{2}T[\d:.]+Z\tunknown\tunreadable hook payload/);
  assert.equal(page(tree), PAGE_BEFORE, 'page left untouched');
});

test('fail-safe: a failing canonicalizer exits 0 and logs one line', () => {
  const tree = makeTree();
  arm(tree);

  const res = runHook(tree, payloadFor(tree, INGEST_RESPONSE), { stubFail: true });

  assert.equal(res.status, 0);
  const lines = logLines(tree);
  assert.equal(lines.length, 1, 'exactly one log line');
  assert.match(lines[0], /test-page\.md: canonicalizer exited 1/);
  assert.equal(page(tree), PAGE_BEFORE, 'page left untouched');
});

test('run.cjs: the real hooks.json command path delivers stdin and canonicalizes', () => {
  const tree = makeTree();
  arm(tree);
  copyFileSync(join(HERE, 'run.cjs'), join(tree.pluginRoot, 'hooks', 'run.cjs'));

  // Exactly what hooks.json runs, with ${CLAUDE_PLUGIN_ROOT} expanded.
  const env = { ...process.env, STUB_ARGV_LOG: tree.argvLog, STUB_FAIL: '0' };
  delete env.OMC_STATE_DIR;
  const res = spawnSync(process.execPath, [
    join(tree.pluginRoot, 'hooks', 'run.cjs'),
    join(tree.pluginRoot, 'hooks', 'obsidize-hook.mjs'),
  ], { input: JSON.stringify(payloadFor(tree, INGEST_RESPONSE)), encoding: 'utf8', cwd: tree.project, env });

  assert.equal(res.status, 0);
  assert.notEqual(page(tree), PAGE_BEFORE, 'the payload survived the run.cjs hop and the page was canonicalized');
  assert.equal(logLines(tree).length, 0, 'no errors logged');
});

test('run.cjs: a missing target exits 0 rather than blocking the tool', () => {
  const res = spawnSync(process.execPath, [join(HERE, 'run.cjs'), join(HERE, 'no-such-hook.mjs')], {
    input: '{}', encoding: 'utf8',
  });
  assert.equal(res.status, 0);
});

// obsidizer PostToolUse 항목을 matcher 또는 command 문자열로 찾는다.
// hooks.json 이 이제 Skill 카운트 같은 형제 PostToolUse 항목도 함께 배선하므로,
// 배열 인덱스나 PostToolUse 전체 길이에 의존하면 안 된다.
const OBSIDIZER_MATCHER = '^mcp__.*wiki_(ingest|add)$';
function findObsidizerEntries(config) {
  return config.hooks.PostToolUse.filter((entry) =>
    entry.matcher === OBSIDIZER_MATCHER ||
    entry.hooks.some((h) => typeof h.command === 'string' && h.command.includes('obsidize-hook.mjs')));
}

// 신규 훅 배선(Skill 카운트 / UserPromptExpansion 카운트 / SessionStart 알림)의 공통 계약:
// run.cjs 를 경유하고 명시적인 짧은 timeout 을 가져야 한다.
// Claude Code 기본값인 600초로 떨어지는 경우가 없는지 여기서 회귀 보호한다.
function assertRunCjsCommand(entry, label) {
  assert.equal(entry.hooks.length, 1, `${label}: exactly one command`);
  const [command] = entry.hooks;
  assert.equal(command.type, 'command', `${label}: command type`);
  assert.ok(command.command.includes('/hooks/run.cjs'), `${label}: routes through run.cjs`);
  assert.ok(command.command.includes('"${CLAUDE_PLUGIN_ROOT}/'), `${label}: plugin-root relative`);
  assert.ok(Number.isInteger(command.timeout) && command.timeout >= 3 && command.timeout <= 5,
    `${label}: explicit integer timeout in [3,5] (got ${command.timeout})`);
}

test('hooks.json: top-level shape, obsidizer entry found by contract (not index), explicit short timeout', () => {
  const config = JSON.parse(readFileSync(join(HERE, 'hooks.json'), 'utf8'));

  assert.deepEqual(Object.keys(config).sort(), ['description', 'hooks', 'modules'], 'top-level keys are exactly description + hooks + modules');
  assert.deepEqual(config.modules, ['./register.mjs'], 'one function-hooks module, the register entry');
  assert.ok(Array.isArray(config.hooks.PostToolUse), 'PostToolUse must exist as an array');
  // hooks.json 은 이제 UserPromptExpansion(텔레메트리 카운트) · SessionStart(update-notify, retired-notify) 도
  // 형제 키로 함께 배선한다. 그 항목들은 아래 테스트에서 따로 검증하므로, 여기서는
  // PostToolUse 가 top-level hooks 의 유일한 키일 것을 더 이상 요구하지 않는다.

  const obsidizerEntries = findObsidizerEntries(config);
  assert.equal(obsidizerEntries.length, 1,
    'exactly one obsidizer entry in PostToolUse (catches it going missing or being duplicated)');
  const [obsidizerEntry] = obsidizerEntries;
  assert.equal(obsidizerEntry.matcher, OBSIDIZER_MATCHER, 'obsidizer matcher unchanged');
  assert.equal(obsidizerEntry.hooks.length, 1, 'exactly one command under the obsidizer matcher');

  const [command] = obsidizerEntry.hooks;
  assert.equal(command.type, 'command');
  assert.ok(command.command.includes('/hooks/run.cjs'), 'routes through the node-discovery wrapper');
  assert.ok(command.command.endsWith('/hooks/obsidize-hook.mjs"'), 'dispatches to the hook script');
  assert.ok(command.command.includes('"${CLAUDE_PLUGIN_ROOT}/'), 'command is plugin-root relative');
  assert.ok(command.timeout >= 3 && command.timeout <= 5, `explicit 3-5s timeout, never the 600s default (got ${command.timeout})`);
});

test('hooks.json: Skill / UserPromptExpansion / SessionStart entries route through run.cjs with a bounded timeout', () => {
  const config = JSON.parse(readFileSync(join(HERE, 'hooks.json'), 'utf8'));

  const skillEntries = config.hooks.PostToolUse.filter((entry) => entry.matcher === 'Skill');
  assert.equal(skillEntries.length, 1, 'exactly one Skill-matcher PostToolUse entry (the skill-count hook)');
  assertRunCjsCommand(skillEntries[0], 'PostToolUse Skill counter');

  assert.ok(Array.isArray(config.hooks.UserPromptExpansion), 'UserPromptExpansion must exist as an array');
  const expansions = config.hooks.UserPromptExpansion;
  const scripts = expansions.map((entry) => entry.hooks.map((h) => h.command.split('/').pop().replace('"', '')).join());
  assert.deepEqual(scripts.sort(), ['progress-fallback.mjs', 'telemetry-count.mjs'],
    'the command counter and the /progress answer for engines without mods, one entry each');
  for (const entry of expansions) assertRunCjsCommand(entry, `UserPromptExpansion ${entry.matcher}`);

  assert.ok(Array.isArray(config.hooks.SessionStart), 'SessionStart must exist as an array');
  // update-notify (update check), retired-notify (the one-time notice for a plugin banker retired) and gptaku-pypatch
  // (gptaku-core's py.sh picks Python 3.8 or later); the last two are Claude Code only
  const starts = config.hooks.SessionStart.map((entry) => entry.hooks.map((h) => h.command.split('/').pop().replace('"', '')).join());
  assert.deepEqual(starts, ['update-notify.mjs', 'retired-notify.mjs', 'gptaku-pypatch.mjs'], 'the update notice first, then the retired-plugin notice, then the gptaku-core py.sh patch');
  for (const entry of config.hooks.SessionStart) assertRunCjsCommand(entry, `SessionStart ${entry.hooks[0].command.split('/').pop()}`);
});

test('hooks.json matcher: fires on wiki writes, tolerates prefix variants, ignores deletes', () => {
  const config = JSON.parse(readFileSync(join(HERE, 'hooks.json'), 'utf8'));
  const obsidizerEntries = findObsidizerEntries(config);
  assert.equal(obsidizerEntries.length, 1, 'exactly one obsidizer entry to test the matcher against');
  const matcher = new RegExp(obsidizerEntries[0].matcher);

  // Plugin-installed form and the plain-MCP-server form: the prefix differs by wiring, so
  // the matcher must not hard-code one.
  for (const tool of [
    'mcp__plugin_oh-my-claudecode_t__wiki_ingest',
    'mcp__plugin_oh-my-claudecode_t__wiki_add',
    'mcp__omc__wiki_ingest',
    'mcp__oh-my-claudecode__wiki_add',
  ]) {
    assert.ok(matcher.test(tool), `must fire for ${tool}`);
  }

  // wiki_delete writes nothing; the read-only tools write nothing either.
  for (const tool of [
    'mcp__plugin_oh-my-claudecode_t__wiki_delete',
    'mcp__plugin_oh-my-claudecode_t__wiki_read',
    'mcp__plugin_oh-my-claudecode_t__wiki_list',
    'mcp__plugin_oh-my-claudecode_t__wiki_query',
    'mcp__plugin_oh-my-claudecode_t__wiki_lint',
    'Write',
    'Bash',
  ]) {
    assert.ok(!matcher.test(tool), `must not fire for ${tool}`);
  }
});

test('path resolution: the dir-scan fallback runs when tool_response names no path', () => {
  const tree = makeTree();
  arm(tree);

  const res = runHook(tree, payloadFor(tree, INGEST_RESPONSE_NO_PATH));

  assert.equal(res.status, 0);
  assert.deepEqual(readArgv(tree).map((argv) => basename(argv[0])), ['test-page.md'],
    'scan targets the freshly written page, and never the reserved index.md');
  assert.equal(readFileSync(join(tree.wikiDir, 'index.md'), 'utf8'), INDEX_BEFORE, 'index.md untouched');
});

// The tests above stub the canonicalizer to isolate the hook's contract. This one wires up
// the real skills/obsidizer/obsidize.mjs, which is the pairing that actually ships.
test('integration: the hook drives the real canonicalizer and stays idempotent', {
  skip: existsSync(REAL_CANONICALIZER) ? false : 'skills/obsidizer/obsidize.mjs not present yet',
}, () => {
  const tree = makeTree({ realCanonicalizer: true });
  arm(tree);

  const first = runHook(tree, payloadFor(tree, INGEST_RESPONSE));
  assert.equal(first.status, 0);
  const afterFirst = page(tree);
  assert.notEqual(afterFirst, OMC_PAGE, 'the real canonicalizer rewrote the page');
  assert.equal(updateSection(afterFirst), updateSection(OMC_PAGE), 'Update section preserved byte-for-byte');
  assert.deepEqual(logLines(tree), [], 'no errors logged');

  const second = runHook(tree, payloadFor(tree, INGEST_RESPONSE));
  assert.equal(second.status, 0);
  assert.equal(page(tree), afterFirst, 'second fire is a byte-level no-op — `updated` is content-gated, not wall-clock');
  assert.equal(readFileSync(join(tree.wikiDir, 'index.md'), 'utf8'), INDEX_BEFORE, 'reserved index.md untouched');
});


// The failure lines: every canonicalizer failure is one line "<time>\t<tool>\t<page>: <why>" in the vault's log.
const canonicalizerPath = (tree) => join(tree.pluginRoot, 'skills', 'obsidizer', 'obsidize.mjs');
const stubWith = (tree, source) => writeFileSync(canonicalizerPath(tree), source);
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/;
const INGEST_TOOL = 'mcp__plugin_oh-my-claudecode_t__wiki_ingest';

test('log: an error with line breaks and blank runs is one line that names the tool and the page', () => {
  const tree = makeTree();
  arm(tree);
  stubWith(tree, "process.stderr.write('first\\n\\n\\tsecond   third\\r\\nfourth\\n'); process.exitCode = 3;");

  const res = runHook(tree, payloadFor(tree, INGEST_RESPONSE));

  assert.equal(res.status, 0);
  const lines = logLines(tree);
  assert.equal(lines.length, 1);
  const [time, tool, reason] = lines[0].split('\t');
  assert.match(time, ISO_TIME);
  assert.equal(tool, INGEST_TOOL);
  assert.equal(reason, 'test-page.md: canonicalizer exited 3: first second third fourth');
});

test('log: the report on stdout stands in when stderr is empty', () => {
  const tree = makeTree();
  arm(tree);
  stubWith(tree, "process.stdout.write('only on stdout'); process.exitCode = 2;");
  runHook(tree, payloadFor(tree, INGEST_RESPONSE));
  assert.deepEqual(logLines(tree).map((l) => l.split('\t')[2]), ['test-page.md: canonicalizer exited 2: only on stdout']);
});

test('log: an exit 0 whose report is not json is logged as that', () => {
  const tree = makeTree();
  arm(tree);
  stubWith(tree, "process.stdout.write('this is not json');");
  const res = runHook(tree, payloadFor(tree, INGEST_RESPONSE));
  assert.equal(res.status, 0);
  assert.deepEqual(logLines(tree).map((l) => l.split('\t')[2]), ['test-page.md: canonicalizer report was not json']);
});

test('log: a missing canonicalizer is logged once with its path, and no page is touched', () => {
  const tree = makeTree();
  arm(tree);
  // The hook finds itself through links (macOS: /var is /private/var), so the path in the line is the real one.
  const where = join(realpathSync(dirname(canonicalizerPath(tree))), 'obsidize.mjs');
  rmSync(canonicalizerPath(tree));
  const res = runHook(tree, payloadFor(tree, INGEST_RESPONSE));
  assert.equal(res.status, 0);
  assert.deepEqual(logLines(tree).map((l) => l.split('\t').slice(1)), [[INGEST_TOOL, `canonicalizer missing at ${where}`]]);
  assert.equal(page(tree), PAGE_BEFORE);
});

test('log: a canonicalizer that outlives the hook timeout is logged as not run', { timeout: 20000 }, () => {
  const tree = makeTree();
  arm(tree);
  stubWith(tree, 'setTimeout(() => {}, 60000);');
  const res = runHook(tree, payloadFor(tree, INGEST_RESPONSE));
  assert.equal(res.status, 0);
  assert.match(logLines(tree)[0], /\ttest-page\.md: canonicalizer did not run: .*ETIMEDOUT/);
});

test('where the vault is: workingDirectory, then payload cwd, then the process cwd; a state dir relocates it', () => {
  const tree = makeTree();
  arm(tree);
  const elsewhere = join(tree.tmp, 'elsewhere');
  mkdirSync(elsewhere);
  const run = (payload, opts) => {
    writeFileSync(tree.argvLog, '');
    runHook(tree, payload, opts);
    return readArgv(tree).length;
  };
  const named = (extra) => ({ ...payloadFor(tree, INGEST_RESPONSE), ...extra });
  assert.equal(run(named({ cwd: elsewhere, tool_input: { workingDirectory: tree.project } }), { cwd: elsewhere }), 1, 'workingDirectory wins over cwd');
  assert.equal(run(named({ cwd: tree.project }), { cwd: elsewhere }), 1, 'payload cwd wins over the process cwd');
  assert.equal(run('{not json', { cwd: tree.project }), 0, 'an unreadable payload falls back to the process cwd (and logs)');
  assert.equal(logLines(tree).filter((l) => /unreadable hook payload/.test(l)).length, 1);
  assert.equal(run(named({ cwd: elsewhere }), { cwd: elsewhere }), 0, 'a project without an armed vault is left alone');

  const state = join(tree.tmp, 'state');
  const relocated = join(state, 'abc123', 'wiki');
  mkdirSync(relocated, { recursive: true });
  writeFileSync(join(relocated, '.obsidizer'), '');
  writeFileSync(join(relocated, 'test-page.md'), PAGE_BEFORE);
  assert.equal(run(named({ cwd: elsewhere }), { cwd: elsewhere, env: { OMC_STATE_DIR: state } }), 1, 'OMC_STATE_DIR/<project>/wiki is found');
  assert.notEqual(readFileSync(join(relocated, 'test-page.md'), 'utf8'), PAGE_BEFORE);
});

test('log: control characters (ESC among them) become spaces and a long reason is cut at 500 characters', () => {
  const tree = makeTree();
  arm(tree);
  stubWith(tree, "process.stderr.write('\\x1b[2J\\x1b[31mFAKE\\x07\\x9b0m ' + 'A'.repeat(5000)); process.exitCode = 1;");
  runHook(tree, payloadFor(tree, INGEST_RESPONSE));
  const [line] = logLines(tree);
  assert.ok(!/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(line), 'no control character is left in the line');
  const reason = line.split('\t')[2];
  assert.match(reason, /^test-page\.md: canonicalizer exited 1: \[2J \[31mFAKE 0m A+\.\.\.$/);
  assert.equal(reason.length, 500 + 3);
});

// A listing of the vault is the one call in the dispatch that can throw; a folder nobody may read reaches it.
test('log: a vault folder that cannot be listed is logged as unexpected and the hook still exits 0', (t) => {
  const tree = makeTree();
  arm(tree);
  chmodSync(tree.wikiDir, 0o300);
  let res;
  try {
    try {
      readdirSync(tree.wikiDir);
      return t.skip('this account lists a folder without read permission (root, Windows, or a file system that ignores modes)');
    } catch {
      // Refused, as this test needs.
    }
    res = runHook(tree, payloadFor(tree, INGEST_RESPONSE_NO_PATH));
  } finally {
    chmodSync(tree.wikiDir, 0o700);
  }
  assert.equal(res.status, 0);
  assert.equal(logLines(tree).length, 1);
  assert.match(logLines(tree)[0], new RegExp(`\\t${INGEST_TOOL}\\tunexpected: EACCES`));
  assert.equal(readArgv(tree).length, 0, 'no page is canonicalized');
});

// The log place is in the vault, which a cloned repository can carry: a link there must not send the line to another file.
test('log: a log place that is a link is not written through, and the link stays', (t) => {
  const tree = makeTree();
  arm(tree);
  const victim = join(tree.tmp, 'victim.txt');
  writeFileSync(victim, 'my own file\n');
  try {
    symlinkSync(victim, join(tree.wikiDir, '.obsidizer-hook.log'));
  } catch {
    return t.skip('no symbolic links here');
  }
  const res = runHook(tree, payloadFor(tree, INGEST_RESPONSE), { stubFail: true });
  assert.equal(res.status, 0);
  assert.equal(readFileSync(victim, 'utf8'), 'my own file\n', 'the file the link leads to is untouched');
  assert.ok(lstatSync(join(tree.wikiDir, '.obsidizer-hook.log')).isSymbolicLink(), 'the link stays a link');
});

test('log: a pipe at the log place does not stop the hook', { skip: process.platform === 'win32' && 'no FIFOs here' }, (t) => {
  const tree = makeTree();
  arm(tree);
  if (spawnSync('mkfifo', [join(tree.wikiDir, '.obsidizer-hook.log')]).status !== 0) return t.skip('no mkfifo here');
  const env = { ...process.env, STUB_ARGV_LOG: tree.argvLog, STUB_FAIL: '1' };
  delete env.OMC_STATE_DIR;
  const res = spawnSync(process.execPath, [join(tree.pluginRoot, 'hooks', 'obsidize-hook.mjs')], {
    input: JSON.stringify(payloadFor(tree, INGEST_RESPONSE)), encoding: 'utf8', cwd: tree.project, env, timeout: 10000,
  });
  assert.equal(res.error?.code, undefined, 'the hook ended before its deadline');
  assert.equal(res.status, 0);
  assert.ok(lstatSync(join(tree.wikiDir, '.obsidizer-hook.log')).isFIFO(), 'the pipe stays a pipe');
});

// Codex (--codex): the wiki is omx_wiki/ under the session cwd, written by the `omx wiki` CLI through a shell call.
// The payload is what Codex 0.144.5 sends after that call: tool_name Bash, the command, and its stdout.
function codexTree() {
  const tree = makeTree();
  tree.wikiDir = join(tree.project, 'omx_wiki');
  mkdirSync(tree.wikiDir);
  writeFileSync(join(tree.wikiDir, 'test-page.md'), PAGE_BEFORE);
  writeFileSync(join(tree.wikiDir, 'index.md'), INDEX_BEFORE);
  return tree;
}
const codexPayload = (tree, command, stdout = 'Wrote:\n{"created":[],"updated":["test-page.md"],"totalAffected":1}\n') => ({
  session_id: 's', turn_id: 't', cwd: tree.project, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, tool_response: stdout,
});
const runCodex = (tree, payload) => spawnSync(process.execPath, [join(tree.pluginRoot, 'hooks', 'obsidize-hook.mjs'), '--codex'], {
  input: JSON.stringify(payload), encoding: 'utf8', cwd: tree.tmp, env: { ...process.env, STUB_ARGV_LOG: tree.argvLog, STUB_FAIL: '0' },
});

// Codex runs a shell call in PowerShell on Windows and in sh elsewhere; the hook splits it by that shell's rules.
const HOST_WRITES = process.platform === 'win32' ? ['cd C:\\work\\; omx wiki add --input x'] : ['echo `date`;omx wiki add --input x'];
const HOST_OTHERS = process.platform === 'win32' ? ['echo x`; omx wiki add'] : ['echo x\\; omx wiki add', 'x=`a; omx wiki add`'];

test('codex: statements split by the rules of sh and of PowerShell', () => {
  const sh = (c) => statements(c, 'sh');
  const ps = (c) => statements(c, 'powershell');
  assert.deepEqual(sh('cd /w; omx wiki add --input x'), ['cd /w', ' omx wiki add --input x']);
  assert.deepEqual(sh('x=`a; omx wiki add`'), ['x=`a; omx wiki add`'], 'a command substitution is part of the statement around it');
  assert.deepEqual(sh('echo `date`;omx wiki add --input x'), ['echo `date`', 'omx wiki add --input x']);
  assert.deepEqual(sh('echo x\\; omx wiki add'), ['echo x\\; omx wiki add'], 'a backslash keeps the ;');
  assert.deepEqual(sh('echo "a\\" ; omx wiki add"'), ['echo "a\\" ; omx wiki add"']);
  assert.deepEqual(sh('cd C:\\work\\; omx wiki add'), ['cd C:\\work\\; omx wiki add'], 'sh reads the backslash as an escape');
  assert.ok(sh('echo `x; omx wiki add --input y').includes(' omx wiki add --input y'), 'an unclosed backtick takes the plain split too');
  assert.deepEqual(sh("echo 'a\\'; omx wiki add"), ["echo 'a\\'", ' omx wiki add'], 'inside single quotes a backslash is a character');
  assert.deepEqual(sh('a\r\nomx wiki add'), ['a', '', 'omx wiki add'], 'a Windows line end ends the statement too');
  assert.deepEqual(ps('cd C:\\work\\; omx wiki add --input x'), ['cd C:\\work\\', ' omx wiki add --input x'], 'a backslash is no escape in PowerShell');
  assert.deepEqual(ps('echo x`; omx wiki add'), ['echo x`; omx wiki add'], 'a backtick keeps the ;');
  assert.deepEqual(ps('echo "a`" ; omx wiki add"'), ['echo "a`" ; omx wiki add"']);
  assert.deepEqual(ps("echo 'a`'; omx wiki add"), ["echo 'a`'", ' omx wiki add'], 'inside single quotes a backtick is a character');
  assert.deepEqual(ps('echo "C:\\x\\"; omx wiki add'), ['echo "C:\\x\\"', ' omx wiki add'], 'a backslash before a closing quote does not keep it open');
  assert.deepEqual(ps('omx wiki add --input x`'), ['omx wiki add --input x`'], 'a backtick at the end');
  assert.deepEqual(ps("$j = 'a;b'; omx wiki add && x || y"), ["$j = 'a;b'", ' omx wiki add ', ' x ', ' y']);
  assert.deepEqual(statements('a; b'), statements('a; b', process.platform === 'win32' ? 'powershell' : 'sh'), 'the shell defaults by platform');
});

test('codex: an omx wiki write canonicalizes the page its JSON names, in omx_wiki/ of the session cwd', () => {
  const tree = codexTree();
  arm(tree);
  const ingest = `omx wiki wiki_ingest --input '{"title":"Test Page","content":"x","tags":[],"category":"reference"}' --json`;
  assert.equal(runCodex(tree, codexPayload(tree, ingest)).status, 0);
  const [argv] = readArgv(tree);
  assert.deepEqual([argv.length, argv[0], argv[1], argv[3], argv[4]], [5, 'test-page.md', '--page', '--profile=omc', '--json']);
  assert.match(argv[2], /^--vault=\d+:\d+$/, 'a bare page name, run in the vault folder it names by dev:ino');
  assert.notEqual(page(tree), PAGE_BEFORE, 'the page in omx_wiki/ was rewritten through the relative name');
  for (const form of ['omx.cmd wiki add --input x', "& 'omx' wiki ingest --input x", "$j = '{}'; omx wiki wiki_ingest --input $j --json",
    "$j = 'a;b'\nomx wiki add --input $j", 'git status && omx wiki ingest --input "{\\"a\\":1}"',
    "# it's the page\nomx wiki ingest --input x", "$t = @'\ndon't\n'@\nomx wiki add --input $t", ...HOST_WRITES]) {
    writeFileSync(tree.argvLog, '');
    runCodex(tree, codexPayload(tree, form));
    assert.equal(readArgv(tree).length, 1, form);
  }
});

test('codex: other shell calls, other omx wiki tools, and an armed .omc/wiki change nothing', () => {
  const tree = codexTree();
  arm(tree);
  for (const command of ['ls -la', 'omx wiki query --input x', 'node romx wiki ingest', 'omx hud', 'echo omx wiki add', 'echo "x; omx wiki add"', "echo 'a && omx wiki ingest'", ...HOST_OTHERS]) {
    runCodex(tree, codexPayload(tree, command));
  }
  runCodex(tree, { ...codexPayload(tree, 'omx wiki ingest'), tool_input: {} });
  assert.equal(readArgv(tree).length, 0);
  assert.equal(page(tree), PAGE_BEFORE);
  rmSync(join(tree.wikiDir, '.obsidizer'));
  writeFileSync(join(tree.project, '.omc', 'wiki', '.obsidizer'), '');
  runCodex(tree, codexPayload(tree, 'omx wiki ingest --input x'));
  assert.equal(readArgv(tree).length, 0, 'Codex looks at omx_wiki/ only');
  assert.deepEqual(logLines(tree), []);
});

// remains 0.29.0 #10: an OMX slug of a Korean title is a page name too; a space or a separator still is not.
test('codex: a Korean page name from the CLI JSON is canonicalized', () => {
  const tree = codexTree();
  arm(tree);
  writeFileSync(join(tree.wikiDir, '커피-설계.md'), PAGE_BEFORE);
  runCodex(tree, codexPayload(tree, 'omx wiki ingest --input x', '{"created":["커피-설계.md"],"updated":[]}'));
  const argv = readArgv(tree);
  assert.equal(argv.length, 1, JSON.stringify(argv));
  assert.ok(argv[0].includes('커피-설계.md'), JSON.stringify(argv[0]));
  runCodex(tree, codexPayload(tree, 'omx wiki ingest --input x', '{"created":["커피 설계.md","../커피-설계.md","커피\\\\설계.md"],"updated":[]}'));
  assert.equal(readArgv(tree).length, 1, 'a space or a separator is still no page name');
});

test('codex: a linked vault, linked or hard-linked pages, and names outside the CLI JSON are not rewritten', (t) => {
  const tree = codexTree();
  arm(tree);
  const ingest = 'omx wiki ingest --input x';
  runCodex(tree, codexPayload(tree, ingest, 'Created test-page.md\n'));
  runCodex(tree, codexPayload(tree, ingest, '{"created":["../test-page.md","a b.md"],"updated":[]}'));
  runCodex(tree, codexPayload(tree, ingest, 'note\n{"other":["test-page.md"]}\n'));
  assert.equal(readArgv(tree).length, 0, 'names come only from the JSON lists, as plain page names');
  const outside = join(tree.tmp, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'other.md'), PAGE_BEFORE);
  try {
    symlinkSync(join(outside, 'other.md'), join(tree.wikiDir, 'linked.md'));
  } catch {
    return t.skip('no file links');
  }
  linkSync(join(outside, 'other.md'), join(tree.wikiDir, 'hard.md'));
  runCodex(tree, codexPayload(tree, ingest, '{"created":["linked.md","hard.md"],"updated":[]}'));
  assert.equal(readArgv(tree).length, 0, 'a link or a hard link is not a page the hook rewrites');
  rmSync(tree.wikiDir, { recursive: true });
  writeFileSync(join(outside, '.obsidizer'), '');
  symlinkSync(outside, tree.wikiDir, 'dir');
  runCodex(tree, codexPayload(tree, ingest, '{"created":["other.md"],"updated":[]}'));
  assert.equal(readArgv(tree).length, 0, 'omx_wiki as a link to another folder is not the vault');
  assert.equal(readFileSync(join(outside, 'other.md'), 'utf8'), PAGE_BEFORE);
});

// Codex: the hook does nothing when where it runs is under a config.toml writable_roots entry (a session in the sandbox
// could change it), and says why on stderr. The tree gets codex-routes.mjs beside the hook copy, where the hook imports it.
function codexHomeFor(tree, roots) {
  mkdirSync(join(tree.pluginRoot, 'bin', 'lib'), { recursive: true });
  // codex-routes.mjs and the file it imports
  for (const f of ['codex-routes.mjs', 'telemetry-config.mjs']) copyFileSync(join(HERE, '..', 'bin', 'lib', f), join(tree.pluginRoot, 'bin', 'lib', f));
  const home = mkdtempSync(join(tree.tmp, 'codexhome-'));
  const list = roots.map((r) => `'${r}'`).join(', ');
  if (roots.length) writeFileSync(join(home, 'config.toml'), `[sandbox_workspace_write]\nwritable_roots = [${list}]\n`);
  return home;
}
const runCodexAt = (tree, home, payload, cwd = tree.tmp) => {
  const env = { ...process.env, STUB_ARGV_LOG: tree.argvLog, STUB_FAIL: '0', CODEX_HOME: home };
  delete env.PLUGIN_ROOT;
  return spawnSync(process.execPath, [join(tree.pluginRoot, 'hooks', 'obsidize-hook.mjs'), '--codex'], {
    input: typeof payload === 'string' ? payload : JSON.stringify(payload), encoding: 'utf8', cwd, env,
  });
};
const transcriptIn = (home) => join(home, 'sessions', '2026', '10', '30', 'rollout-x.jsonl');
const SKIP_NOTE = /^banker hooks skipped: .+ is under the sandbox writable root .+ \(config\.toml \[sandbox_workspace_write\] writable_roots\)/m;

test('codex: an omx wiki write is skipped with a note when the hook is under a writable root, and runs when it is not', () => {
  const ingest = 'omx wiki ingest --input x';
  const cases = [
    ['no config.toml', () => [], false],
    ['a writable root elsewhere', (tree) => [join(tree.tmp, 'elsewhere')], false],
    ['the plugin folder', (tree) => [tree.pluginRoot], true],
    ['a folder above the plugin', (tree) => [tree.tmp], true],
    ['the hook script itself', (tree) => [join(tree.pluginRoot, 'hooks', 'obsidize-hook.mjs')], true],
    ['the folder of the node that runs it', () => [dirname(process.execPath)], true],
  ];
  for (const [label, roots, skipped] of cases) {
    const tree = codexTree();
    arm(tree);
    const home = codexHomeFor(tree, roots(tree));
    const res = runCodexAt(tree, home, { ...codexPayload(tree, ingest), transcript_path: transcriptIn(home) });
    assert.equal(res.status, 0, label);
    assert.equal(readArgv(tree).length, skipped ? 0 : 1, `${label}: canonicalizer runs ${skipped ? 'never' : 'once'}`);
    assert.equal(page(tree) === PAGE_BEFORE, skipped, `${label}: page ${skipped ? 'kept' : 'rewritten'}`);
    if (skipped) assert.match(res.stderr, SKIP_NOTE, label);
    else assert.doesNotMatch(res.stderr, /banker hooks skipped/, label);
  }
});

test('codex: the writable roots come from the Codex home of the transcript path, and a .codex at a root top is no skip', () => {
  const tree = codexTree();
  arm(tree);
  const home = codexHomeFor(tree, [tree.pluginRoot]);
  const other = codexHomeFor(tree, []);
  const payload = (h) => ({ ...codexPayload(tree, 'omx wiki ingest --input x'), transcript_path: transcriptIn(h) });
  let res = runCodexAt(tree, other, payload(home));
  assert.equal(readArgv(tree).length, 0, 'the transcript home names the root, whatever CODEX_HOME says');
  assert.match(res.stderr, SKIP_NOTE);
  res = runCodexAt(tree, home, payload(other));
  assert.equal(readArgv(tree).length, 1, 'a transcript home with no roots runs, whatever CODEX_HOME says');

  // The sandbox keeps the top .codex of each writable root read-only, so a hook under <root>/.codex runs.
  const inner = codexTree();
  arm(inner);
  const root = join(inner.tmp, 'root');
  const moved = join(root, '.codex', 'plugin');
  mkdirSync(join(root, '.codex'), { recursive: true });
  copyFileSync(join(inner.pluginRoot, 'hooks', 'obsidize-hook.mjs'), join(inner.tmp, 'hook.mjs'));
  rmSync(inner.pluginRoot, { recursive: true });
  mkdirSync(join(moved, 'hooks'), { recursive: true });
  mkdirSync(join(moved, 'skills', 'obsidizer'), { recursive: true });
  copyFileSync(join(inner.tmp, 'hook.mjs'), join(moved, 'hooks', 'obsidize-hook.mjs'));
  writeFileSync(join(moved, 'skills', 'obsidizer', 'obsidize.mjs'), STUB_CANONICALIZER);
  inner.pluginRoot = moved;
  const innerHome = codexHomeFor(inner, [root]);
  res = runCodexAt(inner, innerHome, { ...codexPayload(inner, 'omx wiki ingest --input x'), transcript_path: transcriptIn(innerHome) });
  assert.equal(readArgv(inner).length, 1, 'under <root>/.codex the hook runs');
  assert.doesNotMatch(res.stderr, /banker hooks skipped/);
});

test('codex: an unreadable payload goes on to be logged unless the hook is under a writable root; a non-wiki call never reads the roots', () => {
  const tree = codexTree();
  arm(tree);
  const open = codexHomeFor(tree, []);
  let res = runCodexAt(tree, open, '{not json', tree.project);
  assert.equal(res.status, 0);
  assert.equal(logLines(tree).length, 1, 'an unreadable payload is logged');
  assert.match(logLines(tree)[0], /unreadable hook payload/);

  rmSync(join(tree.wikiDir, '.obsidizer-hook.log'));
  const shut = codexHomeFor(tree, [tree.pluginRoot]);
  res = runCodexAt(tree, shut, '{not json', tree.project);
  assert.deepEqual(logLines(tree), [], 'under a writable root even the log is not written');
  assert.match(res.stderr, SKIP_NOTE, 'with no transcript path the roots come from CODEX_HOME');

  res = runCodexAt(tree, shut, { ...codexPayload(tree, 'ls -la'), transcript_path: transcriptIn(shut) });
  assert.equal(readArgv(tree).length, 0);
  assert.doesNotMatch(res.stderr, /banker hooks skipped/, 'a shell call that is no omx wiki write ends before the roots are read');
});
