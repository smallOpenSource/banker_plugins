// Finding the setup skill under both folder names, and passing its output and exit code on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findSetup, runSetup } from './lib/find-setup.mjs';
import { writeFileAtomic } from './lib/run-state.mjs';
import { ENTRY_ENV } from '../../../scripts/test-fixtures/node-version.mjs';

Object.assign(process.env, ENTRY_ENV); // runSetup passes this environment to the real program

function skills(t, ...names) {
  const dir = mkdtempSync(join(tmpdir(), 'pf-skills-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const n of names) writeFileAtomic(join(dir, n, 'scripts/persona-source.mjs'), "process.stdout.write(`말 ${process.argv.slice(2).join(' ')} ${process.cwd()}`); process.stderr.write('까닭'); process.exitCode = Number(process.argv[2]);");
  return dir;
}
test('the skill is found under both names, the plain one first', (t) => {
  for (const names of [['setup-persona-feedback'], ['banker-setup-persona-feedback'], ['banker-setup-persona-feedback', 'setup-persona-feedback']]) {
    const dir = skills(t, ...names);
    assert.equal(findSetup(dir), join(dir, names.at(-1), 'scripts', 'persona-source.mjs'));
  }
  assert.match(findSetup(), /setup-persona-feedback[\\/]scripts[\\/]persona-source\.mjs$/, 'the one beside this skill');
});
test('neither folder, or a folder without the program, is an error that names both', (t) => {
  const dir = skills(t, 'persona-feedback-ui');
  assert.throws(() => findSetup(dir), { exitCode: 2, message: /setup-persona-feedback, banker-setup-persona-feedback/ });
  writeFileAtomic(join(dir, 'setup-persona-feedback/SKILL.md'), 'x');
  assert.throws(() => findSetup(dir), { exitCode: 2 });
});
test('arguments, folder, output and exit code are passed on', async (t) => {
  const dir = skills(t, 'setup-persona-feedback');
  for (const code of [0, 1, 2, 3]) {
    let out = '', err = '';
    assert.equal(await runSetup([String(code), 'a b'], { cwd: dir, stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } }, script: findSetup(dir) }), code);
    assert.ok(out.startsWith(`말 ${code} a b `) && out.length > 10, out);
    assert.equal(err, '까닭');
  }
});
test('the real program refuses an unknown command with its own exit code', async () => {
  let err = '';
  assert.equal(await runSetup(['nothing'], { cwd: tmpdir(), stdout: { write() {} }, stderr: { write: (s) => { err += s; } } }), 2);
  assert.match(err, /모르는 명령: nothing/);
});
