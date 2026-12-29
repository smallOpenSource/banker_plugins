// The CLI entry: it finds the module of a command, refuses what it does not know, and always gives an exit code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { asNode, ENTRY_ENV } from '../../../scripts/test-fixtures/node-version.mjs';
import { closeCheckpoint, createRun, openCheckpoint } from './lib/run-state.mjs';
import { COMMANDS, main } from './pf.mjs';

const PF = fileURLToPath(new URL('pf.mjs', import.meta.url)), LIB = fileURLToPath(new URL('lib/', import.meta.url));
const temp = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pf-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
async function call(argv, more = {}) {
  let out = '', err = '';
  const code = await main(argv, { stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } }, ...more });
  return { code, out, err };
}
/** A run folder where checkpoint 1 has its answer. */
function approvedRun(t) {
  const root = temp(t);
  writeFileSync(join(root, 'mock.html'), '<!doctype html><title>x</title>');
  const dir = createRun({ mock: 'mock.html', cwd: root });
  openCheckpoint(dir, 1);
  closeCheckpoint(dir, 1);
  return dir;
}
/** A lib folder with one module that offers `preview check`, `preview build` and `compare`. */
function fakeLib(t) {
  const dir = temp(t);
  writeFileSync(join(dir, 'preview.mjs'), `
export const commands = {
  'preview check': { usage: '<file> [--set <name>]', options: { set: { type: 'string' } }, run: async (c) => { c.stdout.write(JSON.stringify([c.positionals, c.options, c.cwd])); return c.options.set === 'bad' ? 1 : 0; } },
  'preview build': { usage: '', options: {}, run: async () => {} },
  'preview status': { usage: '', options: {}, run: async () => { throw Object.assign(new Error('network'), { exitCode: 3 }); } },
  'preview candidates': { usage: '', options: {}, run: async () => { throw new TypeError('defect'); } },
};`);
  writeFileSync(join(dir, 'gates.mjs'), "import './none.mjs';");
  return dir;
}

test('a command gets its arguments and gives its exit code', async (t) => {
  const libDir = fakeLib(t);
  const ok = await call(['preview', 'check', 'a.json', '--set', 'x'], { libDir, cwd: '/w' });
  assert.equal(ok.code, 0);
  assert.deepEqual(JSON.parse(ok.out), [['a.json'], { set: 'x' }, '/w']);
  assert.equal((await call(['preview', 'check', '--set=bad'], { libDir })).code, 1);
});
test('an argument the command does not list is refused before it runs', async (t) => {
  const libDir = fakeLib(t);
  for (const argv of [['--nope'], ['--set'], ['-x']]) {
    const r = await call(['preview', 'check', ...argv], { libDir });
    assert.equal(r.code, 2);
    assert.equal(r.out, '');
    assert.match(r.err, /인자: -.*\n사용법: node pf\.mjs preview check <file>/);
  }
});
test('errors and a missing exit code never end as success', async (t) => {
  const libDir = fakeLib(t);
  assert.equal((await call(['preview', 'status'], { libDir })).code, 3);
  assert.equal((await call(['preview', 'candidates'], { libDir })).code, 2);
  const silent = await call(['preview', 'build'], { libDir });
  assert.equal(silent.code, 2);
  assert.match(silent.err, /종료 코드를 돌려주지 않음/);
});
test('a command without its module, or a module without the command, is reported', async (t) => {
  const libDir = fakeLib(t);
  const noModule = await call(['compare'], { libDir });
  assert.equal(noModule.code, 2);
  assert.match(noModule.err, /lib\/compare\.mjs 파일이 없음/);
  const noCommand = await call(['preview', 'combine'], { libDir });
  assert.equal(noCommand.code, 2);
  assert.match(noCommand.err, /이 명령이 없음/);
  assert.equal((await call(['finish'], { libDir })).code, 2, 'a module that fails to load');
});
test('unknown commands fail, help succeeds and lists every command', async () => {
  for (const argv of [['--no-such-flag-x'], ['nothing'], ['preview'], ['preview', 'nothing'], ['briefing'], ['briefing', 'nothing'], ['toString'], []]) {
    const r = await call(argv);
    assert.equal(r.code, 2, argv.join(' '));
    assert.notEqual(r.err, '');
  }
  assert.match((await call(['briefing'])).err, /모르는 명령/);
  assert.deepEqual(['briefing shoot', 'briefing build'].filter((c) => !Object.hasOwn(COMMANDS, c)), []);
  const help = await call(['--help']);
  assert.equal(help.code, 0);
  for (const c of Object.keys(COMMANDS)) assert.ok(help.out.includes(`\n  ${c}\n`), c);
  assert.match((await call(['start', '--help'])).out, /사용법: node pf\.mjs start <mock\.html>/);
});
test('modules that exist follow the interface and stay inside the table', async () => {
  let seen = 0;
  for (const file of new Set(Object.values(COMMANDS))) {
    if (!existsSync(join(LIB, file))) continue;
    const { commands } = await import(pathToFileURL(join(LIB, file)).href);
    for (const [name, c] of Object.entries(commands ?? {})) {
      assert.equal(COMMANDS[name], file, `${file} offers ${name}`);
      assert.deepEqual([typeof c.usage, typeof c.options, typeof c.run], ['string', 'object', 'function'], name);
      seen += 1;
    }
  }
  assert.ok(seen >= 3);
});
test('a command that ran in a run folder ends with what comes next; a refused one and one outside a run folder do not', async (t) => {
  const dir = approvedRun(t), libDir = fakeLib(t), next = /\n?다음 단계: [^\n]*\n기다릴 때: [^\n]*걸지 않음[^\n]*\n묻지 않고 같은 턴에서 이어 감\. 다음에 묻는 자리는 확인 2\.[^\n]*\n$/;
  for (const [argv, code, tells] of [[['preview', 'check'], 0, true], [['preview', 'check', '--set', 'bad'], 1, true], [['preview', 'status'], 3, false]]) {
    const r = await call(argv, { libDir, cwd: dir });
    assert.deepEqual([r.code, next.test(r.out)], [code, tells], r.out);
  }
  assert.doesNotMatch((await call(['preview', 'check'], { libDir, cwd: temp(t) })).out, /이어 감/);
});
test('the entry runs as a process and importing it runs nothing', (t) => {
  const cwd = temp(t);
  const run = (...args) => spawnSync(process.execPath, args, { cwd, encoding: 'utf8', env: { ...process.env, ...ENTRY_ENV } });
  const bad = run(PF, '--no-such-flag-x');
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /모르는 명령/);
  writeFileSync(join(cwd, 'a.html'), '<p>a</p>');
  const ok = run(PF, 'start', 'a.html');
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(existsSync(join(/실행 폴더: (.+)/.exec(ok.stdout)[1].trim(), 'run.json')));
  const imported = run('--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(PF).href)})`);
  assert.deepEqual([imported.status, imported.stdout, imported.stderr], [0, '', '']);
});
test('on an old Node the entry names the version it needs and stops', (t) => {
  for (const args of [['help'], ['--help'], ['start', 'a.html']]) {
    const r = spawnSync(process.execPath, [PF, ...args], { cwd: temp(t), encoding: 'utf8', env: { ...process.env, ...asNode('20.18.0') } });
    assert.deepEqual([r.status, r.stdout, r.stderr], [1, '', '오류: Node 22 이상 필요(지금 20.18.0). setup-node 로 설치\n']);
  }
});
