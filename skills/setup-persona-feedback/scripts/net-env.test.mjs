// Run from the repo root: node --test skills/setup-persona-feedback/scripts/net-env.test.mjs
import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { bareSkill } from '../../../scripts/test-fixtures/persona-hub.mjs';
import { certificatePlan, checksAreOff, endpoints, proxiesOf, proxyPlan, supportsEnvProxy } from './lib/net-env.mjs';

const root = mkdtempSync(join(tmpdir(), 'net-env-test-'));
after(() => rmSync(root, { recursive: true, force: true }));
const HTTPS_PROXY = 'http://127.0.0.1:9';

test('프록시 변수를 읽는 Node 판: 22.21 이상과 24 이상', () => {
  assert.deepEqual(['22.21.0', '22.22.1', '24.0.0', '25.1.0'].map(supportsEnvProxy), [true, true, true, true]);
  assert.deepEqual(['20.18.0', '22.20.0', '23.11.0'].map(supportsEnvProxy), [false, false, false]);
});

test('프록시 변수가 있으면 한 번만 다시 시작하고, 지원하지 않는 Node 는 까닭을 알림', () => {
  assert.equal(proxyPlan({ env: {}, version: '24.1.0' }), null);
  assert.deepEqual(proxyPlan({ env: { HTTPS_PROXY }, version: '24.1.0' }), { args: [], env: { NODE_USE_ENV_PROXY: '1' } });
  assert.deepEqual(proxyPlan({ env: { https_proxy: HTTPS_PROXY }, version: '22.21.0' })?.env, { NODE_USE_ENV_PROXY: '1' });
  assert.equal(proxyPlan({ env: { HTTPS_PROXY, NODE_USE_ENV_PROXY: '1' }, version: '24.1.0' }), null);
  assert.match(proxyPlan({ env: { HTTPS_PROXY }, version: '22.4.0' }).problem, /HTTPS_PROXY/);
});

test('http:// 없는 프록시 값에는 붙이고, 쓸 수 없는 값은 암호를 보이지 않고 까닭을 알림', () => {
  const plan = (env) => proxyPlan({ env, version: '24.1.0' });
  assert.deepEqual(plan({ HTTPS_PROXY: 'proxy.corp:8080', http_proxy: HTTPS_PROXY }).env, { NODE_USE_ENV_PROXY: '1', HTTPS_PROXY: 'http://proxy.corp:8080' });
  assert.deepEqual(plan({ HTTPS_PROXY: ' HTTP://proxy.corp:8080 ' }).env, { NODE_USE_ENV_PROXY: '1', HTTPS_PROXY: 'HTTP://proxy.corp:8080' });
  assert.match(plan({ HTTP_PROXY: 'socks5h://user:secret@proxy.corp:1080' }).problem, /^프록시 변수 HTTP_PROXY 의 socks5h:\/\/ 는 지원하지 않음/);
  for (const value of ['http://', 'user:secret@:80:80', 'http://us%er:secret@proxy.corp:8080']) {
    const { problem } = plan({ HTTPS_PROXY: value });
    assert.match(problem, /^프록시 변수 HTTPS_PROXY 의 값이 주소가 아님/, value);
    assert.doesNotMatch(problem, /secret/);
  }
});

test('이 프로세스가 쓰는 프록시의 주소와 포트', () => {
  assert.deepEqual(proxiesOf({ HTTPS_PROXY }), [], '다시 시작하기 전에는 쓰지 않음');
  assert.deepEqual(proxiesOf({ NODE_USE_ENV_PROXY: '1', HTTPS_PROXY, HTTP_PROXY: 'https://[::1]' }), [{ hostname: '127.0.0.1', port: '9' }, { hostname: '::1', port: '443' }]);
});

test('원천 주소: 파일 미러만 정하면 행 조회를 쓰지 않음', () => {
  const [hub, rows] = ['https://huggingface.co', 'https://datasets-server.huggingface.co'];
  assert.deepEqual(endpoints({}), { hub, rows });
  assert.deepEqual(endpoints({ HF_ENDPOINT: '  ' }), { hub, rows });
  assert.deepEqual(endpoints({ HF_ENDPOINT: 'http://mirror.corp/hf/' }), { hub: 'http://mirror.corp/hf', rows: null });
  assert.deepEqual(endpoints({ HF_ENDPOINT: 'http://mirror.corp', PERSONA_SOURCE_ROWS_ENDPOINT: 'http://rows.corp/' }), { hub: 'http://mirror.corp', rows: 'http://rows.corp' });
  assert.deepEqual(endpoints({ PERSONA_SOURCE_ROWS_ENDPOINT: 'http://rows.corp' }), { hub, rows: 'http://rows.corp' });
  for (const value of ['mirror.corp', 'ftp://mirror.corp', 'http://user:secret@mirror.corp']) assert.throws(() => endpoints({ HF_ENDPOINT: value }), (e) => e.code === 'usage' && !e.message.includes('secret'), value);
});

test('인증서 실패 뒤 시스템 인증서로 한 번만 다시 시작', () => {
  const flags = new Set(['--use-system-ca']);
  const plan = (o) => certificatePlan({ env: {}, flags, execArgv: [], ...o });
  assert.deepEqual(plan({}), { args: ['--use-system-ca'], env: {} });
  assert.equal(plan({ flags: new Set() }), null);
  assert.equal(plan({ execArgv: ['--use-system-ca'] }), null);
  assert.equal(plan({ env: { NODE_OPTIONS: '--use-system-ca' } }), null);
  assert.equal(plan({ env: { NODE_USE_SYSTEM_CA: '1' } }), null);
});

test('인증서 검증을 끈 환경을 알아봄', () => {
  assert.equal(checksAreOff({ NODE_TLS_REJECT_UNAUTHORIZED: '0' }), true);
  assert.equal(checksAreOff({}), false);
});

test('doctor 는 프록시를 거치고, 연결을 거절하는 프록시를 성공으로 보고하지 않음', { skip: !supportsEnvProxy(process.versions.node) && 'this Node has no NODE_USE_ENV_PROXY' }, async () => {
  const asked = new Set();
  const proxy = createServer().on('connect', (req, socket) => {
    asked.add(req.url);
    socket.on('error', () => {});
    socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
  });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  try {
    const env = { ...process.env, HTTPS_PROXY: `http://127.0.0.1:${proxy.address().port}`, XDG_CONFIG_HOME: root };
    for (const k of Object.keys(env)) if (/^(no_proxy|https_proxy|http_proxy|node_use_env_proxy|hf_endpoint|persona_source_rows_endpoint)$/i.test(k) && k !== 'HTTPS_PROXY') delete env[k];
    const child = spawn(process.execPath, [bareSkill(root), 'doctor'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { text += d; });
    const code = await new Promise((r) => child.on('close', r));
    assert.equal(code, 3, text);
    assert.deepEqual([...asked].sort(), ['datasets-server.huggingface.co:443', 'huggingface.co:443']);
    assert.match(text, /실패: huggingface\.co/);
    assert.doesNotMatch(text, /정상: (huggingface|파일|datasets)/);
  } finally {
    proxy.closeAllConnections();
    proxy.close();
  }
});
