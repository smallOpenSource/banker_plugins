// Tests for playwright-node.mjs. Run from the repo root: node --test skills/3d-intro-build/references/playwright-node.test.mjs
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { nodeNeeded } from './playwright-node.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-node-'));
after(() => fs.promises.rm(root, { recursive: true, force: true }));
let made = 0;
// A package whose package.json is `pkg` (a string is written as it stands); the answer is a file inside it.
function entryOf(pkg) {
  const dir = path.join(root, `p${made += 1}`, 'node_modules', 'playwright');
  fs.mkdirSync(path.join(dir, 'lib'), { recursive: true });
  if (pkg !== null) fs.writeFileSync(path.join(dir, 'package.json'), typeof pkg === 'string' ? pkg : JSON.stringify(pkg));
  return path.join(dir, 'lib', 'index.mjs');
}
const asking = (node) => nodeNeeded(entryOf({ name: 'playwright', version: '9.9.9', engines: { node } }));
const [major, minor, patch] = process.versions.node.split('.').map((n) => parseInt(n, 10));

test('a playwright that asks for a newer Node than this one names itself and the Node it needs', () => {
  for (const need of [`${major + 1}`, `${major}.${minor + 1}`, `${major}.${minor}.${patch + 1}`, `${major + 1}.0.0`]) {
    assert.deepEqual(asking(`>=${need}`), { version: '9.9.9', need });
    assert.deepEqual(asking(` >= ${need} `), { version: '9.9.9', need });
  }
});

test('this Node, an older one, and a package that does not say are no objection', () => {
  for (const node of [`>=${major}`, `>=${major}.${minor}`, `>=${major}.${minor}.${patch}`, '>=16.99', `^${major + 1}`, '*']) assert.equal(asking(node), null, node);
  for (const pkg of [{ name: 'playwright', version: '9.9.9' }, '{ not json', '[]', null]) assert.equal(nodeNeeded(entryOf(pkg)), null);
});
