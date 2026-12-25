// 127.0.0.1 의 가짜 데이터셋 서버와 가짜 프록시로 원천을 끝까지 읽음. 인물은 시험용으로 만든 것이고 네트워크를 쓰지 않음.
// 실제 서버로 같은 확인을 하는 명령: node scripts/persona-live-check.mjs
// Run from the repo root: node --test skills/setup-persona-feedback/scripts/local-server.test.mjs
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';

import { asNode } from '../../../scripts/test-fixtures/node-version.mjs';
import { CHECKS, panel, run } from '../../../scripts/test-fixtures/persona-checks.mjs';
import { bareSkill, childEnv, runCli, startHub, startProxy } from '../../../scripts/test-fixtures/persona-hub.mjs';
import { supportsEnvProxy } from './lib/net-env.mjs';
import { configFile, readSource } from './lib/registry.mjs';

const root = mkdtempSync(join(tmpdir(), 'local-server-test-'));
after(() => rmSync(root, { recursive: true, force: true }));
const fresh = () => mkdtempSync(join(root, 'case-'));
const BARE = bareSkill(root);
const bareCli = (args, env) => runCli(args, env, { script: BARE });
const NO_PROXY_NODE = { skip: !supportsEnvProxy(process.versions.node) && 'this Node has no NODE_USE_ENV_PROXY' };
const STACK = /\n\s+at |node:internal/;

async function hubFor(t, options) {
  const hub = await startHub(options);
  t.after(hub.close);
  return hub;
}
async function proxyFor(t, how) {
  const proxy = await startProxy(how);
  t.after(proxy.close);
  return proxy;
}
const ctxFor = (hub, more) => {
  const home = fresh();
  return { root: home, env: childEnv(home, { hub, ...more }), results: {} };
};

/* ---------- 원천에서 끝까지 ---------- */

for (const [name, check] of CHECKS) {
  test(name, name.includes('프록시') ? NO_PROXY_NODE : {}, async (t) => check(ctxFor(await hubFor(t))));
}

test('데이터셋에 새 커밋이 생겨 행 조회가 그 커밋으로만 답해도 고정한 커밋의 파일에서 같은 본문을 읽음', async (t) => {
  const [, olderCommit] = CHECKS.find(([name]) => name.startsWith('옛 커밋'));
  await olderCommit(ctxFor(await hubFor(t, { newest: () => 'a'.repeat(40) })));
});

/* ---------- 서버의 고장 ---------- */

for (const [name, answer] of [
  ['500', ({ n }) => (n === 1 ? { status: 500 } : undefined)],
  ['429', ({ n }) => (n === 1 ? { status: 429, headers: { 'retry-after': '0' } } : undefined)],
  ['보내다 끊음', ({ kind, n }) => (kind === 'file' && n === 1 ? 'cut' : undefined)],
  ['답하지 않음', ({ kind, n }) => (kind === 'info' && n === 1 ? 'hang' : undefined)],
]) {
  test(`한 번의 고장(${name}) 뒤에는 다시 물어 성공하고, 다시 묻는 것을 stderr 로 알림`, async (t) => {
    const hub = await hubFor(t, { answer });
    const r = await runCli(['use', 'Korea', '--source', 'network'], childEnv(fresh(), { hub, CHROME: join(root, 'no-browser') }));
    assert.equal(r.code, 0, r.text);
    assert.match(r.err, /^다시 시도: 127\.0\.0\.1:\d+ .+\. \d+초 뒤 2회째$/m);
    assert.doesNotMatch(r.out, /다시 시도/);
  });
}

test('요청 제한, 로그인 화면, 서버 오류는 오프라인이라고 하지 않고 서로 다르게 알림', async (t) => {
  const last = {};
  for (const [name, answer] of [
    ['429', { status: 429, headers: { 'retry-after': '0' } }],
    ['로그인 화면', { status: 200, headers: { 'content-type': 'text/html' }, body: '<html>login</html>' }],
    ['500', { status: 503, headers: { 'retry-after': '0' } }],
    ['403', { status: 403 }],
  ]) {
    const hub = await hubFor(t, { answer: () => answer });
    const r = await bareCli(['doctor'], childEnv(fresh(), { hub }));
    assert.equal(r.code, 3, r.text);
    assert.doesNotMatch(r.text, /오프라인/, name);
    last[name] = r.out.trim().split('\n').filter((l) => !l.startsWith('전송: ')).at(-1).replace(/:\d+/g, '');
    assert.match(last[name], /필요한 것: 127\.0\.0\.1, 파일 이동 주소/);
  }
  assert.equal(new Set(Object.values(last)).size, 4, JSON.stringify(last));
});

/* ---------- 프록시 ---------- */

test('닿지 못하는 프록시는 30초 안에 프록시라고 알리고 끝남', NO_PROXY_NODE, async (t) => {
  const hub = await hubFor(t);
  for (const name of ['HTTPS_PROXY', 'HTTP_PROXY']) { // https 주소와 http 주소가 저마다 쓰는 변수
    const env = childEnv(fresh(), name === 'HTTP_PROXY' ? { hub } : { HF_ENDPOINT: 'https://hub.invalid', PERSONA_SOURCE_ROWS_ENDPOINT: 'https://rows.invalid' });
    const r = await bareCli(['doctor'], { ...env, [name]: '127.0.0.1:9' });
    assert.equal(r.code, 3, r.text);
    assert.ok(r.ms < 30000, `${r.ms} ms`);
    assert.match(r.out, /실패: .*프록시 127\.0\.0\.1:9 에 닿지 못함/);
    assert.match(r.out, /프록시에 닿지 못해 설치하지 않음/);
    assert.doesNotMatch(r.text, STACK);
    assert.doesNotMatch(r.text, /오프라인/);
  }
  assert.equal(hub.seen.length, 0);
});

test('http:// 없이 적은 프록시 값도 씀', NO_PROXY_NODE, async (t) => {
  const [hub, proxy] = [await hubFor(t), await proxyFor(t, 'pass')];
  const r = await runCli(['doctor'], childEnv(fresh(), { hub, HTTP_PROXY: new URL(proxy.url).host }));
  assert.equal(r.out.match(/^정상: (127\.0\.0\.1:\d+|파일 이동 주소)$/gm)?.length, 3, r.text);
  assert.ok(proxy.asked.length > 0);
});

test('인증을 요구하는 프록시(407)와 쓸 수 없는 프록시 값은 까닭을 알리고 종료 코드 3', NO_PROXY_NODE, async (t) => {
  const [hub, proxy] = [await hubFor(t), await proxyFor(t, 407)];
  const asks = await bareCli(['doctor'], childEnv(fresh(), { hub, HTTP_PROXY: proxy.url }));
  assert.equal(asks.code, 3, asks.text);
  assert.match(asks.out, /실패: .*프록시가 계정을 요구함\(407\)/);
  assert.match(asks.out, /프록시 인증이 안 되어 설치하지 않음/);
  assert.doesNotMatch(asks.err, /다시 시도/, '같은 답이 돌아올 뿐이라 다시 묻지 않음');
  for (const [value, words] of [['socks5://user:secret@127.0.0.1:9', /HTTPS_PROXY 의 socks5:\/\/ 는 지원하지 않음/], ['http://user:secret@', /HTTPS_PROXY 의 값이 주소가 아님/], ['http://us%er:secret@127.0.0.1:9', /HTTPS_PROXY 의 값이 주소가 아님/]]) {
    const r = await bareCli(['use', 'Korea'], childEnv(fresh(), { hub, HTTPS_PROXY: value }));
    assert.equal(r.code, 3, r.text);
    assert.match(r.err, words);
    assert.doesNotMatch(r.text, /secret/);
    assert.doesNotMatch(r.text, STACK);
  }
  assert.equal(hub.seen.length, 0);
});

test('연결만 받고 답하지 않는 프록시에서도 60초 안에 끝나고, 기다리는 동안 다시 시도를 알림', NO_PROXY_NODE, async (t) => {
  const [hub, proxy] = [await hubFor(t), await proxyFor(t, 'hang')];
  const all = await Promise.all([['doctor'], ['use', 'Korea', '--source', 'network']].map((args) => bareCli(args, childEnv(fresh(), { hub, HTTP_PROXY: proxy.url }))));
  for (const r of all) {
    assert.equal(r.code, 3, r.text);
    assert.ok(r.ms < 60000, `${r.ms} ms`);
    assert.match(r.err, /다시 시도: .*TimeoutError/);
  }
  assert.ok(proxy.asked.length > 0);
});

/* ---------- 미러 ---------- */

test('HF_ENDPOINT 만 바꾸면 행 조회를 묻지 않고 그 주소의 파일에서 읽음. 토큰은 보내지 않음', async (t) => {
  const hub = await hubFor(t);
  const ctx = ctxFor(hub, { PERSONA_SOURCE_ROWS_ENDPOINT: undefined, HF_TOKEN: 'never-send' });
  const { text } = await panel(ctx, 'mirror', { country: 'Korea', workforce: true, size: 6 });
  assert.match(text, /6명은 고정한 커밋의 파일에서 읽음/);
  const doctor = await run(ctx, ['doctor'], { loadDriver: async () => null, nodeVersion: '24.0.0' });
  assert.equal(doctor.code, 0, doctor.text);
  assert.match(doctor.text, /확인 안 함: 행 조회/);
  assert.deepEqual([hub.count('rows'), hub.count('file') > 0], [0, true]);
  assert.ok(hub.seen.every(({ headers }) => !JSON.stringify(headers).includes('never-send')));
});

test('파일 목록에 답하지 않는 미러는 그 주소와 import 를 알리고 저장하지 않음', async (t) => {
  const hub = await hubFor(t, { answer: ({ kind }) => (kind === 'tree' ? { status: 404 } : undefined) });
  const home = fresh();
  const r = await runCli(['use', 'Korea', '--source', 'network'], childEnv(home, { hub }));
  assert.notEqual(r.code, 0, r.text);
  assert.match(r.err, new RegExp(`답하지 않은 주소: ${hub.url}/api/datasets/nvidia/Nemotron-Personas-Korea/tree/[0-9a-f]{40}`));
  assert.match(r.err, /import/);
  assert.deepEqual(readSource({ env: { XDG_CONFIG_HOME: home } }).editions, {});
});

test('주소가 아닌 원천 변수와 모르는 --source 값은 요청 전에 종료 코드 2', async (t) => {
  const hub = await hubFor(t);
  for (const [more, args, words] of [
    [{ HF_ENDPOINT: 'mirror.corp' }, ['doctor'], /HF_ENDPOINT/], [{ HF_ENDPOINT: 'http://u:secret@127.0.0.1:9' }, ['doctor'], /HF_ENDPOINT/],
    [{ PERSONA_SOURCE_ROWS_ENDPOINT: 'ftp://x' }, ['doctor'], /PERSONA_SOURCE_ROWS_ENDPOINT/], [{}, ['use', 'Korea', '--source', 'nope'], /--source/],
  ]) {
    const r = await run(ctxFor(hub, more), args);
    assert.equal(r.code, 2, r.text);
    assert.match(r.text, words);
    assert.doesNotMatch(r.text, /secret/);
  }
  assert.equal(hub.seen.length, 0);
});

/* ---------- 받는 양과 이어받기 ---------- */

test('plan 은 본문의 양을 미리 알리고, fetch 는 한 번에 상한까지만 받아 다음 실행이 이어받음', async (t) => {
  const hub = await hubFor(t, { newest: () => 'a'.repeat(40) }); // 행 조회가 다른 커밋으로만 답함
  const ctx = ctxFor(hub);
  const [rules, out] = [join(ctx.root, 'rules.json'), join(ctx.root, 'panel-candidates.json')];
  writeFileSync(rules, JSON.stringify({ candidates: [{ id: 'A', recommended: true, seed: 's1', rule: { country: 'Korea', audience: '시험용 대상', workforce: true, bands: [[20, 34], [35, 49], [50, 64]], size: 30 } }] }));
  const small = { fileLimit: 1 }; // 실행마다 row group 하나
  const planned = await run(ctx, ['plan', '--rules', rules, '--out', out], small);
  assert.equal(planned.code, 0, planned.text);
  const told = Number(/본문: .*파일에서 약 [\d.]+ MB.*실행 (\d+)번/.exec(planned.text)?.[1]);
  assert.ok(told > 1, planned.text);

  const args = ['fetch', '--candidates', out, '--id', 'A', '--out', ctx.root];
  const saved = () => readdirSync(join(ctx.root, 'private')).length;
  const asked = [];
  let before = 0;
  for (let i = 1; i <= told; i++) {
    const from = hub.seen.length;
    const r = await run(ctx, args, small);
    asked.push(...hub.seen.slice(from).filter((s) => s.kind === 'file' && !s.range.startsWith('bytes=-')).map((s) => `${s.path} ${s.range}`));
    assert.equal(r.code, i < told ? 3 : 0, r.text);
    assert.ok(saved() > before, '실행마다 더 받음');
    before = saved();
    if (i < told) assert.match(r.text, new RegExp(`${before}/30명을 저장하고 멈춤\\. 같은 명령을 다시 실행하면 이어서 함[^]*상한 .* 까지 받고 멈춤`));
  }
  assert.equal(before, 30);
  assert.equal(new Set(asked).size, asked.length, '이미 받은 본문은 다시 요청하지 않음');
  const whole = join(ctx.root, 'whole');
  assert.equal((await run(ctx, [...args.slice(0, -1), whole])).code, 0);
  assert.deepEqual(readFileSync(join(ctx.root, 'panel.json'), 'utf8'), readFileSync(join(whole, 'panel.json'), 'utf8'));
});

/* ---------- 설정 파일과 낮은 Node ---------- */

test('깨진 source.json 은 doctor 와 list 가 경로와 고치는 길을 알림', async (t) => {
  const hub = await hubFor(t);
  const home = fresh();
  const file = configFile({ XDG_CONFIG_HOME: home });
  mkdirSync(dirname(file), { recursive: true });
  for (const content of ['{ bad', '{"editions":[]}']) {
    writeFileSync(file, content);
    for (const command of ['doctor', 'list']) {
      const r = await runCli([command], childEnv(home, { hub }));
      assert.equal(r.code, 2, r.text);
      assert.ok(r.text.includes(file), r.text);
      assert.match(r.text, /이 파일을 옮기거나 지운 뒤 use <국가> --default/);
    }
  }
});

test('낮은 Node 에서는 필요한 판을 알리고 끝남', async () => {
  for (const args of [['list'], ['--help'], ['doctor']]) {
    const r = await runCli(args, { ...childEnv(fresh()), ...asNode('20.18.0') });
    assert.deepEqual([r.code, r.out], [1, ''], r.text);
    assert.match(r.err, /^persona-source: Node 22 이상 필요\(지금 20\.18\.0\)\. setup-node 로 설치\n$/);
  }
});
