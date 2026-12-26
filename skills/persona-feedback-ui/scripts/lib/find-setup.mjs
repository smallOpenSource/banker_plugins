// find-setup.mjs: the setup-persona-feedback skill beside this one, and its persona-source.mjs as a child process.
// The Codex adapter puts every skill in a folder named banker-<skill>, so two names are looked for.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PfError } from './run-state.mjs';
import { spawnPiped } from './spawn-piped.mjs';

const SKILLS = fileURLToPath(new URL('../../../', import.meta.url));
const NAMES = ['setup-persona-feedback', 'banker-setup-persona-feedback'];

/** The path of persona-source.mjs in the first of the two folders that has it. */
export function findSetup(skills = SKILLS) {
  const found = NAMES.map((n) => join(skills, n, 'scripts', 'persona-source.mjs')).find((f) => existsSync(f));
  if (!found) throw new PfError(`setup-persona-feedback 스킬을 찾지 못함. 찾은 폴더: ${skills}, 이름: ${NAMES.join(', ')}. banker 를 다시 설치`, 2);
  return found;
}

/** Runs persona-source.mjs with its output passed on. Resolves to its exit code: 0, 1, 2 or 3 as in pf.mjs. */
export function runSetup(args, { cwd, stdout, stderr, script = findSetup() }) {
  return new Promise((done, fail) => {
    // A null code: ended by a signal.
    const child = spawnPiped(process.execPath, [script, ...args], { cwd, windowsHide: true }, (code) => {
      if (child.outputNote) stderr.write(`${child.outputNote}\n`);
      done(code ?? 2);
    });
    if (child.outputWarning) stderr.write(`${child.outputWarning}\n`);
    for (const [from, to] of [[child.stdout, stdout], [child.stderr, stderr]]) from.setEncoding('utf8').on('data', (s) => to.write(s));
    child.on('error', (e) => fail(new PfError(`persona-source.mjs 를 실행하지 못함(${e.code})`, 2)));
  });
}
