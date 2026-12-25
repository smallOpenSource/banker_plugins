// Run from the repo root: node --test skills/setup-persona-feedback/scripts/browser.test.mjs
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { hasHangulFont, loadDriver } from './lib/browser.mjs';

const root = mkdtempSync(join(tmpdir(), 'browser-test-'));
after(() => rmSync(root, { recursive: true, force: true }));

test('UI 스킬을 두 설치 이름 모두에서 찾고, 없으면 null', async () => {
  for (const name of ['persona-feedback-ui', 'banker-persona-feedback-ui']) {
    const skills = join(root, name);
    mkdirSync(join(skills, name, 'scripts'), { recursive: true });
    writeFileSync(join(skills, name, 'scripts', 'cdp.mjs'), `export const from = '${name}';\n`);
    assert.equal((await loadDriver(skills)).from, name);
  }
  assert.equal(await loadDriver(join(root, 'none')), null);
});

test('한글 글꼴: 이 PC 에는 있고, 글꼴 설정에서 빼면 없고, fc-list 가 없으면 알 수 없음', () => {
  assert.equal(hasHangulFont(), true);
  for (const platform of ['darwin', 'win32']) assert.equal(hasHangulFont({ platform, env: {} }), true, platform);
  if (process.platform !== 'linux') return;
  const conf = join(root, 'fonts.conf');
  writeFileSync(conf, `<?xml version="1.0"?><fontconfig><include ignore_missing="yes">/etc/fonts/fonts.conf</include><cachedir>${root}/cache</cachedir><selectfont><rejectfont><pattern><patelt name="charset"><charset><int>0xac00</int></charset></patelt></pattern></rejectfont></selectfont></fontconfig>`);
  assert.equal(hasHangulFont({ env: { ...process.env, FONTCONFIG_FILE: conf } }), false);
  assert.equal(hasHangulFont({ env: { PATH: root } }), null);
});
