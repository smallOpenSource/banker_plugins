// Tests for settings-diff.mjs. Run: node --test skills/setup-omc/scripts/settings-diff.test.mjs
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = mkdtempSync(join(tmpdir(), 'settings-diff-'));
after(() => rmSync(root, { recursive: true, force: true }));
const SCRIPT = fileURLToPath(new URL('./settings-diff.mjs', import.meta.url));
let n = 0;

function place(files = {}) {
  const base = join(root, `p${n++}`), dir = join(base, 'home'), tmp = join(base, 'tmp');
  mkdirSync(dir, { recursive: true });
  mkdirSync(tmp);
  const put = (more) => Object.entries(more).forEach(([name, text]) => writeFileSync(join(dir, name), text));
  put(files);
  const run = (...args) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CLAUDE_CONFIG_DIR: dir, CODEX_HOME: dir, TMPDIR: tmp, TEMP: tmp, TMP: tmp } });
    const letter = r.stdout.split('[보낼 글]\n')[1]?.split('\n[보낼 글 끝]')[0] ?? '';
    return { code: r.status, out: r.stdout + r.stderr, letter };
  };
  const notes = () => readdirSync(tmp).filter((name) => name.startsWith('banker-settings-'));
  return { dir, tmp, put, run, notes };
}
const CONFIG = '# mine\nmodel = "gpt-5.5"\n\n[tui]\nnotifications = true\n\n[mcp_servers.x.env]\nTOKEN = "sk-secret-1"\n';
const hook = (command, matcher = '') => ({ matcher, hooks: [{ type: 'command', command }] });

test('OMX that only adds: everything stays, and no value is written or shown', () => {
  const p = place({ 'config.toml': CONFIG, 'hooks.json': JSON.stringify({ hooks: { Stop: [hook('mine.sh --key sk-secret-2')] } }) });
  assert.equal(p.run('before', 'omx').code, 0);
  const [folder] = p.notes(), note = join(p.tmp, folder, 'note.json');
  assert.doesNotMatch(readFileSync(note, 'utf8'), /secret|mine\.sh|gpt-5/);
  if (process.platform !== 'win32') assert.deepEqual([statSync(join(p.tmp, folder)).mode & 0o777, statSync(note).mode & 0o777], [0o700, 0o600]);
  p.put({
    'config.toml': `notify = ["omx"]\nmodel = 'gpt-5.5'\n[mcp_servers]\nx = { env = { TOKEN = "sk-secret-1" } }\n[tui]\nstatus_line = ["a"]\nnotifications = true\n`,
    'hooks.json': JSON.stringify({ hooks: { Stop: [hook('omx stop'), hook('mine.sh --key sk-secret-2')], PreToolUse: [hook('omx pre')] } }),
    'AGENTS.md': '<!-- omx:generated:agents-md -->\nx\n',
  });
  const { code, out, letter } = p.run('after', 'omx');
  assert.equal(code, 0);
  assert.ok(letter.startsWith('쓰던 설정은 모두 그대로입니다.\n'), letter);
  assert.match(letter, /그대로인 것: `model`, `tui\.notifications`, `mcp_servers\.x\.env\.TOKEN`\n {2}- 더해진 것: `notify`, `tui\.status_line`/);
  assert.match(letter, /- hooks\.json\n {2}- 그대로인 것: `hooks\.Stop`\n {2}- 더해진 것: `hooks\.Stop`, `hooks\.PreToolUse`/);
  assert.match(letter, /AGENTS\.md: 설치 전에 없던 파일/);
  assert.doesNotMatch(letter, /바뀐 것|없어진 것/);
  assert.doesNotMatch(out, /secret|mine\.sh/);
  assert.equal(p.run('after', 'omx').letter, letter); // it can be asked again
});

test('a changed value, a lost hook and lost lines are said first', () => {
  const p = place({ 'settings.json': JSON.stringify({ model: 'opus', permissions: { allow: ['Bash(ls)', 'Read'] }, hooks: { Stop: [hook('mine.sh')] } }), 'CLAUDE.md': '# mine\nrule one\n<!-- OMC:START -->\nold\n<!-- OMC:END -->\n' });
  p.run('before', 'omc');
  p.put({ 'settings.json': JSON.stringify({ model: 'sonnet', permissions: { allow: ['Read', 'Edit'] }, hooks: { Stop: [hook('omc')] , Start: [] } }), 'CLAUDE.md': '# mine\n<!-- OMC:START -->\nnew\n<!-- OMC:END -->\n' });
  const { letter } = p.run('after', 'omc');
  assert.ok(letter.startsWith('쓰던 설정 가운데 바뀌었거나 없어진 것이 있습니다.\n'), letter);
  assert.match(letter, /바뀐 것: `model`, `hooks\.Stop`/);
  assert.match(letter, /그대로인 것: `permissions\.allow`/);
  assert.match(letter, /없어진 것: `permissions\.allow`/);
  assert.match(letter, /바뀐 것: 표지로 묶인 OMC, OMX 의 글\n {2}- 없어진 것: 글 1줄/);
});

test('only the text between the markers of OMC changed: the settings of the user stay', () => {
  const p = place({ 'CLAUDE.md': 'mine\n<!-- OMC:START -->\nold\n<!-- OMC:END -->\n' });
  p.run('before', 'omc');
  p.put({ 'CLAUDE.md': '<!-- OMC:START -->\nnew\n<!-- OMC:END -->\n\nmine\n' });
  assert.ok(p.run('after', 'omc').letter.startsWith('쓰던 설정은 모두 그대로입니다.'));
});

test('what cannot be read is not guessed, and the same bytes are the same', () => {
  const p = place({ 'config.toml': 'a = what\n' });
  p.run('before', 'omx');
  assert.match(p.run('after', 'omx').letter, /config\.toml: 파일 전체가 그대로/);
  p.put({ 'config.toml': 'a = what\nb = 1\n' });
  assert.ok(p.run('after', 'omx').letter.startsWith('읽지 못해 바뀌었는지 알 수 없는 파일이 있습니다.'));
  unlinkSync(join(p.dir, 'config.toml'));
  assert.match(p.run('after', 'omx').letter, /^쓰던 설정 가운데 바뀌었거나[\s\S]*config\.toml: 파일이 없어졌습니다/);
});

test('no note: it says so and does not say that anything stayed', () => {
  const { code, letter } = place({ 'config.toml': CONFIG }).run('after', 'omx');
  assert.equal(code, 1);
  assert.match(letter, /알 수 없습니다.*기록이 없어/);
  assert.doesNotMatch(letter, /그대로|유지|남아/);
});

test('a second before keeps the first note, --new takes a new one, and a note of another target or folder is not used', () => {
  const p = place({ 'config.toml': CONFIG });
  p.run('before', 'omx');
  const first = p.notes();
  p.put({ 'config.toml': 'model = "other"\n' });
  assert.match(p.run('before', 'omx').out, /이미 있어/);
  assert.deepEqual(p.notes(), first);
  assert.match(p.run('after', 'omx').letter, /^쓰던 설정 가운데/);
  assert.equal(p.run('after', 'omc').code, 1);
  p.run('before', 'omx', '--new');
  assert.equal(p.notes().length, 1);
  assert.notDeepEqual(p.notes(), first);
  assert.match(p.run('after', 'omx').letter, /^쓰던 설정은 모두 그대로/);
});

test('nothing was there before, and wrong use', () => {
  const p = place();
  p.run('before', 'omx');
  p.put({ 'config.toml': 'a = 1\n' });
  assert.ok(p.run('after', 'omx').letter.startsWith('설치 전에 쓰던 설정 파일이 없었습니다.'));
  for (const args of [[], ['before'], ['after', '__proto__'], ['--no-such-flag-x']]) assert.equal(p.run(...args).code, 2);
});
