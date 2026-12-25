// Run from the repo root: node --test skills/setup-persona-feedback/scripts/vendor-hash.test.mjs
import { strict as assert } from 'node:assert';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { VENDOR_DIR, vendorIntact } from './lib/vendor-hash.mjs';

const root = mkdtempSync(join(tmpdir(), 'vendor-hash-test-'));
after(() => rmSync(root, { recursive: true, force: true }));

function copy(name) {
  const dir = join(root, name);
  cpSync(VENDOR_DIR, dir, { recursive: true });
  return dir;
}
const files = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath ?? e.path, e.name));

test('동봉한 그대로와 줄바꿈이 CRLF 로 바뀐 사본은 통과', () => {
  assert.equal(vendorIntact(), true);
  const dir = copy('crlf');
  for (const f of files(dir)) writeFileSync(f, readFileSync(f, 'latin1').replace(/\r?\n/g, '\r\n'), 'latin1');
  assert.match(readFileSync(join(dir, 'src', 'read.js'), 'latin1'), /\r\n/);
  assert.equal(vendorIntact(dir), true);
});

test('한 글자가 바뀌거나, 파일이 늘거나, 빠지면 다름', () => {
  const changed = copy('changed');
  const read = join(changed, 'src', 'read.js');
  writeFileSync(read, `${readFileSync(read, 'latin1')} `, 'latin1');
  assert.equal(vendorIntact(changed), false);
  const added = copy('added');
  writeFileSync(join(added, 'src', 'extra.js'), '');
  assert.equal(vendorIntact(added), false);
  const missing = copy('missing');
  rmSync(join(missing, 'LICENSE'));
  assert.equal(vendorIntact(missing), false);
});
