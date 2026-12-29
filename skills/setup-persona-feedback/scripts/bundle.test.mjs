// 폐쇄망 묶음: 가짜 서버에서 내보내고, 등록하고, 네트워크 없이 끝까지 쓴다. 인물은 시험용으로 만든 것이고 네트워크를 쓰지 않음.
// Run from the repo root: node --test skills/setup-persona-feedback/scripts/bundle.test.mjs
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

import { run } from '../../../scripts/test-fixtures/persona-checks.mjs';
import { childEnv, peopleOf, runCli, startHub } from '../../../scripts/test-fixtures/persona-hub.mjs';
import { ATTACHED_DIR, coveringRule, packBundle, readBundle } from './lib/bundle.mjs';
import { configFile, getEdition, loadRegistry, readSource } from './lib/registry.mjs';

const root = mkdtempSync(join(tmpdir(), 'bundle-test-'));
const registry = loadRegistry();
const { sha: SHA } = registry.editions.Korea;
const NOTHING = join(root, 'no-bundles');
const DEAD = { HF_ENDPOINT: 'http://127.0.0.1:9', PERSONA_SOURCE_ROWS_ENDPOINT: 'http://127.0.0.1:9' }; // 듣는 곳이 없는 포트
const REQUESTS = /전송: 요청 (\d+)회/;
let hub;
let ALL; // 한국판 시험용 인물을 모두 담은 국가 묶음
let ATTACHED; // 동봉 묶음 자리에 그 묶음을 둔 폴더

const fresh = () => mkdtempSync(join(root, 'case-'));
const RULE = { country: 'Korea', audience: '시험용 대상', workforce: false, bands: [[20, 34], [35, 49], [50, 64]], size: 30 };
const rulesFile = (...rules) => {
  const file = join(fresh(), 'rules.json');
  writeFileSync(file, JSON.stringify({ candidates: rules.map((r, i) => ({ id: 'ABC'[i], recommended: !i, seed: 's1', rule: { ...RULE, ...r } })) }));
  return file;
};
/** 새 PC 하나. offline 이면 원천 주소가 닫혀 있다. */
const pc = ({ online = false, attachedDir = NOTHING, ...env } = {}) => {
  const home = fresh();
  const ctx = { root: home, env: childEnv(home, online ? { hub, ...env } : { ...DEAD, ...env }), results: {} };
  return { home, env: ctx.env, run: (...argv) => run(ctx, argv, { attachedDir }), runWith: (more, ...argv) => run(ctx, argv, { attachedDir, ...more }) };
};
async function ok(result) {
  const r = await result;
  assert.equal(r.code, 0, r.text);
  return r;
}
const noRequests = (r) => assert.equal(REQUESTS.exec(r.text)?.[1], '0', r.text);
/** 규칙 파일로 만든 묶음의 파일. */
async function exported(...args) {
  const out = join(fresh(), 'people.json.gz');
  await ok(pc({ online: true }).run('export', ...args, '--out', out));
  return out;
}
const idIn = (file) => readBundle({ registry }, file).id;
const candidatesIn = (file) => JSON.parse(readFileSync(file, 'utf8')).candidates;
/** 등록하고 고른 뒤 뽑고 받아서 확인까지: { panel, candidate, text } */
async function toTheEnd(at, rules, runDir) {
  const out = join(fresh(), 'panel-candidates.json');
  const more = runDir ? ['--run', runDir] : [];
  const planned = await ok(at.run('plan', '--rules', rules, '--out', out, ...more));
  const dir = fresh();
  const got = await ok(at.run('fetch', '--candidates', out, '--id', 'A', '--out', dir, ...more));
  const verified = await ok(at.run('verify', 'Korea', ...more));
  for (const r of [planned, got, verified]) noRequests(r);
  const panel = JSON.parse(readFileSync(join(dir, 'panel.json'), 'utf8'));
  for (const p of panel.personas) {
    const made = peopleOf('Korea', 'train')[p.globalRow]; // 지어낸 사람이 없음
    assert.equal(p.uuid, made.uuid);
    assert.equal(JSON.parse(readFileSync(join(dir, p.rawRef), 'utf8')).row.persona, made.persona);
  }
  return { panel, candidate: candidatesIn(out)[0], text: [planned, got, verified].map((r) => r.text).join('\n') };
}

before(async () => {
  hub = await startHub();
  ALL = await exported('Korea', '--people', '960');
  ATTACHED = join(root, 'attached');
  mkdirSync(ATTACHED);
  copyFileSync(ALL, join(ATTACHED, 'Korea.json.gz'));
});
after(async () => {
  await hub?.close();
  rmSync(root, { recursive: true, force: true });
});

/* ---------- 내보내기 ---------- */

test('내보낸 사람마다 uuid, 전역 행 번호, 파일, 파일 안 행 번호, 열 값이 서버와 같고, 출처와 권리를 함께 담음', async () => {
  const file = await exported('Korea', '--people', '200');
  const { people, files, columns, text, ...head } = readBundle({ registry }, file);
  assert.equal(people.length, 200);
  const names = [...Object.values(columns), ...text];
  for (const [globalRow, at, row, rules, ...values] of people) {
    assert.deepEqual([files[at], row, rules], [`data/train-0000${Math.floor(globalRow / 480)}-of-00009.parquet`, globalRow % 480, []]);
    const made = peopleOf('Korea', 'train')[globalRow];
    assert.deepEqual(Object.fromEntries(names.map((n, i) => [n, values[i]])), Object.fromEntries(names.map((n) => [n, made[n]])));
  }
  assert.deepEqual([head.country, head.dataset, head.sha, head.split, head.license, head.licenseUrl, head.totalRows, head.scannedRows, head.rules],
    ['Korea', 'nvidia/Nemotron-Personas-Korea', SHA, 'train', 'cc-by-4.0', 'https://creativecommons.org/licenses/by/4.0/', 960, 960, []]);
  assert.match(head.url, new RegExp(`/datasets/nvidia/Nemotron-Personas-Korea/tree/${SHA}$`));
  assert.match(head.attribution, /NVIDIA/);
  assert.match(head.changes, /전체 960행의 일부를 읽어 .*200명을 고르고, 열 10개만 담음/);
  assert.match(head.madeBy, /^banker \d+\.\d+\.\d+/);
  assert.equal(head.groups.length, 4);
});

test('나이와 성별을 맞추지 않고 고르게 뽑으며, 뽑을 수 없는 나이는 담지 않음', async () => {
  const people = readBundle({ registry }, ALL).people;
  assert.equal(people.length, 960);
  const file = await exported('Mexico', '--people', '960');
  const { minAge, columns } = getEdition(registry, 'Mexico');
  const old = peopleOf('Mexico', 'train').filter((p) => p[columns.age] >= minAge);
  assert.ok(old.length < 960, '원본에는 뽑을 수 없는 나이의 사람이 있음');
  const bundle = readBundle({ registry }, file);
  assert.deepEqual(bundle.people.map((r) => r[4]).sort(), old.map((p) => p[columns.uuid]).sort());
  assert.ok(bundle.people.every((r) => r[6] >= minAge));
  assert.deepEqual(bundle.notices, registry.editions.Mexico.notices);
});

test('같은 인자로 내보낸 묶음은 같은 묶음이고, 있는 파일은 덮어쓰지 않음', async () => {
  const [a, b] = [await exported('Korea', '--people', '150'), await exported('Korea', '--people', '150')];
  assert.equal(idIn(a), idIn(b));
  const again = await pc({ online: true }).run('export', 'Korea', '--out', a);
  assert.equal(again.code, 2);
  assert.match(again.text, /이미 있는 파일/);
  for (const args of [['export', '--out', 'x'], ['export', 'Korea', '--rule', 'y', '--out', 'x'], ['export', 'Korea', '--people', '5', '--out', 'x'], ['export', 'Korea']]) {
    assert.equal((await pc({ online: true }).run(...args)).code, 2, args.join(' '));
  }
  const mixed = await pc({ online: true }).run('export', '--rule', rulesFile({}, { country: 'Japan' }), '--out', 'x');
  assert.match(mixed.text, /같은 국가와 분할이어야 함/);
  assert.equal(mixed.code, 2);
});

test('상한을 넘는 export 는 본문을 받기 전에 양과 실행 횟수를 알리고, 다음 실행이 이어받아 완성함', async () => {
  const at = pc({ online: true });
  const rules = rulesFile({ occupations: [{ value: '웹 프로그래머', tier: 1 }] });
  const out = join(at.home, 'people.json.gz');
  const small = { fileLimit: 1 }; // 실행마다 row group 하나
  const first = await at.runWith(small, 'export', '--rule', rules, '--out', out);
  assert.equal(first.code, 3, first.text);
  const told = Number(/row group \d+개, 약 [\d.]+ MB\. .*이 명령을 (\d+)번 실행하면 끝남\. 줄이려면 --people/.exec(first.text)?.[1]);
  assert.ok(told > 1, first.text);
  assert.ok(first.text.indexOf('본문: ') < first.text.indexOf('저장하고 멈춤'));
  assert.equal(existsSync(out), false);
  const from = hub.seen.length;
  for (let i = 2; i <= told; i++) assert.equal((await at.runWith(small, 'export', '--rule', rules, '--out', out)).code, i < told ? 3 : 0);
  const asked = hub.seen.slice(from).filter((s) => s.kind === 'file' && !s.range.startsWith('bytes=-')).map((s) => `${s.path} ${s.range}`);
  assert.equal(new Set(asked).size, asked.length, '고른 명단과 받은 본문을 다시 받지 않음');
  assert.equal(hub.seen.slice(from).filter((s) => s.kind === 'rows').length, 0);
  assert.equal(existsSync(`${out}.part`), false);
  assert.equal(idIn(out), idIn(await exported('--rule', rules)), '한 번에 받은 것과 같음');
});

test('다른 인자로 받다 만 것은 이어받지 않음', async () => {
  const at = pc({ online: true });
  const out = join(at.home, 'people.json.gz');
  assert.equal((await at.runWith({ fileLimit: 1 }, 'export', 'Korea', '--people', '120', '--out', out)).code, 3);
  await ok(at.run('export', 'Korea', '--people', '130', '--out', out));
  assert.equal(idIn(out), idIn(await exported('Korea', '--people', '130')));
});

test('규칙 묶음은 칸마다 필요한 수의 두 배까지, 규칙마다 뽑은 사람을 가려 담음', async () => {
  const job = { occupations: [{ value: '간호사', tier: 1 }] };
  const { people, rules } = readBundle({ registry }, await exported('--rule', rulesFile({}, job)));
  assert.equal(rules.length, 2);
  const of = (i) => people.filter((r) => r[3].includes(i));
  assert.equal(of(0).length, 60);
  assert.ok(of(1).length > 0 && of(1).every((r) => r[7] === '간호사'));
  const fewer = readBundle({ registry }, await exported('--rule', rulesFile({}), '--people', '36')).people;
  assert.equal(fewer.length, 36);
});

/* ---------- 네트워크 없이 끝까지 ---------- */

test('새 PC 에서 네트워크 없이 동봉 묶음으로 doctor, use, occupations, plan, fetch, verify 를 마침', async () => {
  const at = pc({ attachedDir: ATTACHED });
  const doctor = await ok(at.runWith({ loadDriver: async () => null }, 'doctor'));
  assert.match(doctor.text, /정상: 동봉 묶음 [0-9a-f]{12}: Korea train, 960명/);
  assert.match(doctor.text, /알림: 127\.0\.0\.1:9: /);
  assert.match(doctor.text, /오프라인이라 네트워크를 쓰지 않음/);
  assert.doesNotMatch(doctor.text, /설치하지 않음|실패:/);
  const used = await ok(at.run('use', 'Korea'));
  assert.match(used.text, /네트워크 쓰지 않음: /);
  assert.match(used.text, /원천: 동봉 한국판 묶음 [0-9a-f]{12}, 960명\(전체 960행\)/);
  assert.match(used.text, /전체 데이터를 쓰려면 use Korea --source network/);
  const saved = readSource({ env: at.env });
  assert.deepEqual([saved.defaultCountry, saved.editions.Korea.origin.kind, saved.editions.Korea.sha], ['Korea', 'attached', SHA]);
  noRequests(await ok(at.run('occupations', 'Korea')));
  const { panel } = await toTheEnd(at, rulesFile({}));
  assert.equal(panel.personas.length, 30);
  assert.deepEqual(panel.source.origin, { kind: 'attached', bundleSha256: readBundle({ registry }, ALL).sha256, sourceRows: 960, totalRows: 960 });
  assert.match((await ok(at.run('list'))).text, /Korea \(한국, ko\): 기본, 확인함 ada0f5b .*원천 동봉 한국판 묶음/);
});

test('등록한 국가 묶음은 네트워크보다 먼저 쓰고 요청하지 않음. 늦게 등록한 것이 먼저', async () => {
  const at = pc({ online: true, attachedDir: ATTACHED });
  const [first, second] = [await exported('Korea', '--people', '300'), await exported('Korea', '--people', '400')];
  for (const f of [first, second]) await ok(at.run('import', f));
  const from = hub.seen.length;
  assert.match((await ok(at.run('use', 'Korea'))).text, new RegExp(`원천: 등록한 묶음 ${idIn(second)}, 400명`));
  await toTheEnd(at, rulesFile({ size: 6 }));
  assert.equal(hub.seen.length, from);
  await ok(at.run('import', first)); // 다시 등록한 것이 가장 늦은 것. 저장한 원천은 그대로
  assert.match((await ok(at.run('use', 'Korea'))).text, new RegExp(`원천: 등록한 묶음 ${idIn(second)}`));
  const other = await ok(at.run('use', 'Korea', '--source', idIn(first)));
  assert.match(other.text, new RegExp(`원천이 바뀜: 전에는 등록한 묶음 ${idIn(second)}`));
  assert.equal(readdirSync(join(at.home, 'banker', 'persona-feedback', 'bundles')).length, 2);
});

test('서버의 모든 행을 담은 묶음은 네트워크와 같은 명단을 뽑음', async () => {
  const rules = rulesFile({ workforce: true });
  const online = pc({ online: true });
  const out = join(online.home, 'panel-candidates.json');
  await ok(online.run('plan', '--rules', rules, '--out', out));
  const offline = pc({ attachedDir: ATTACHED });
  await ok(offline.run('use', 'Korea'));
  const { candidate } = await toTheEnd(offline, rules);
  assert.equal(candidate.uuidListSha256, candidatesIn(out)[0].uuidListSha256);
});

test('답하지 않는 서버에서는 30초 안에 동봉 묶음으로 넘어가고, 다음 명령은 묻지 않음', async (t) => {
  const silent = await startHub({ answer: () => 'hang' });
  t.after(silent.close);
  const at = pc({ attachedDir: ATTACHED, HF_ENDPOINT: silent.url });
  const started = Date.now();
  await ok(at.run('use', 'Korea'));
  assert.ok(Date.now() - started < 30000);
  assert.equal(silent.seen.length, 1, '첫 확인은 요청 1회');
  noRequests(await ok(at.run('occupations', 'Korea')));
  assert.equal(silent.seen.length, 1);
});

test('정보는 답하지만 파일이 막힌 망에서도 묶음으로 넘어가고, --source network 는 넘어가지 않고 실패함', async (t) => {
  const half = await startHub({ answer: ({ kind }) => (kind === 'tree' ? { status: 403 } : undefined) });
  t.after(half.close);
  const at = pc({ attachedDir: ATTACHED, HF_ENDPOINT: half.url });
  assert.match((await ok(at.run('use', 'Korea'))).text, /네트워크 쓰지 않음: .*403[^]*원천: 동봉 한국판 묶음/);
  const strict = await at.run('use', 'Korea', '--source', 'network');
  assert.equal(strict.code, 3, strict.text);
  assert.equal(readSource({ env: at.env }).editions.Korea.origin.kind, 'attached', '실패하면 저장한 원천을 바꾸지 않음');
});

test('저장한 원천이 네트워크인데 닿지 않으면 use 만 다른 원천으로 바꾸고 알림', async () => {
  const at = pc({ online: true, attachedDir: ATTACHED });
  assert.match((await ok(at.run('use', 'Korea'))).text, /원천: 네트워크, 전체 960행/);
  Object.assign(at.env, DEAD);
  const planned = await at.run('plan', '--rules', rulesFile({}), '--out', join(at.home, 'c.json'));
  assert.equal(planned.code, 3, '다른 명령은 스스로 바꾸지 않음');
  assert.match((await ok(at.run('use', 'Korea'))).text, /원천이 바뀜: 전에는 네트워크/);
});

test('데이터셋이 등록표와 다르면 묶음으로 넘어가지 않고 멈춤', async (t) => {
  const drift = await startHub({ answer: ({ kind }) => (kind === 'info' ? { status: 200, body: JSON.stringify({ sha: SHA, cardData: { license: 'cc-by-nc-4.0' } }) } : undefined) });
  t.after(drift.close);
  const r = await pc({ attachedDir: ATTACHED, HF_ENDPOINT: drift.url }).run('use', 'Korea');
  assert.equal(r.code, 1, r.text);
  assert.match(r.text, /라이선스 cc-by-4\.0 -> cc-by-nc-4\.0/);
});

test('프록시 변수가 있는 낮은 Node, 인증서 검증을 끈 환경, 인증서 오류에서도 묶음으로 끝까지 감', async () => {
  const failing = { client: Object.assign({ stats: { requests: 0, bytes: 0, retries: 0, limited: 0 } }, { json: async () => { throw Object.assign(new (await import('./lib/hf-parquet.mjs')).SourceError('certificate', '인증서 검증 실패')); } }), withSystemCertificates: () => null };
  for (const [env, more, words] of [
    [{ HTTPS_PROXY: 'http://127.0.0.1:9' }, { nodeVersion: '22.10.0' }, /Node 22\.10\.0 의 fetch 는 읽지 못함/],
    [{ NODE_TLS_REJECT_UNAUTHORIZED: '0' }, {}, /NODE_TLS_REJECT_UNAUTHORIZED=0/],
    [{}, failing, /인증서 검증 실패.*NODE_EXTRA_CA_CERTS/],
  ]) {
    const at = pc({ attachedDir: ATTACHED, ...env });
    const call = (...argv) => at.runWith(more, ...argv);
    assert.match((await ok(call('use', 'Korea'))).text, words);
    const out = join(at.home, 'panel-candidates.json');
    await ok(call('plan', '--rules', rulesFile({}), '--out', out));
    await ok(call('fetch', '--candidates', out, '--id', 'A', '--out', at.home));
  }
});

test('묶음이 하나도 없고 네트워크도 없으면 30초 안에 종료 코드 3, 까닭과 export 를 안내', async () => {
  const at = pc();
  for (const argv of [['doctor'], ['use', 'Korea']]) {
    const started = Date.now();
    const r = await at.run(...argv);
    assert.equal(r.code, 3, r.text);
    assert.ok(Date.now() - started < 30000);
    assert.match(r.text, /127\.0\.0\.1:9/);
    assert.match(r.text, /네트워크 되는 PC 에서 export 로 묶음을 만들어 옮긴 뒤 import <파일> 로 등록/);
  }
  assert.deepEqual(readSource({ env: at.env }).editions, {});
});

test('Codex sandbox 가 망을 막은 때는 승인 뒤 전체 데이터를 쓰는 방법도 알림', async () => {
  const r = await ok(pc({ attachedDir: ATTACHED, CODEX_SANDBOX_NETWORK_DISABLED: '1' }).run('use', 'Korea'));
  assert.match(r.text, /Codex sandbox 가 네트워크를 막음\(오프라인이 아님\)/);
  assert.match(r.text, /승인을 받아 sandbox 밖에서 use Korea --source network/);
});

test('한국판이 없는 국가를 동봉 한국판으로 대신하지 않음', async () => {
  const r = await pc({ attachedDir: ATTACHED }).run('use', 'Japan');
  assert.equal(r.code, 3, r.text);
  assert.doesNotMatch(r.text, /원천: /);
});

/* ---------- 등록 ---------- */

const contentOf = (file) => JSON.parse(zlib.gunzipSync(readFileSync(file)).toString('utf8').split('\n')[1]);
/** 내용을 바꿔 해시까지 맞춘 묶음. */
function remade(change, limit) {
  const [content, file] = [contentOf(ALL), join(fresh(), 'changed.json.gz')];
  change(content);
  writeFileSync(file, packBundle(content, limit).bytes);
  return file;
}

test('고쳤거나 깨진 묶음은 거부하고 등록 상태를 바꾸지 않음', async () => {
  const at = pc();
  const text = zlib.gunzipSync(readFileSync(ALL)).toString('utf8');
  const odd = join(at.home, 'odd.json.gz');
  const cases = [
    [zlib.gzipSync(text.replace('NVIDIA', 'NVIDIa')), /해시가 다름/], // 출처의 한 글자
    [zlib.gzipSync(text.replace('시험용 인물', '시험용 인믈')), /해시가 다름/],
    [readFileSync(ALL).subarray(0, 900), /압축을 풀 수 없음/], [Buffer.from('hello'), /압축을 풀 수 없음/],
    [zlib.gzipSync('{"a":1}'), /export 로 만든 묶음이 아님/], [zlib.gzipSync(text.replace('"formatVersion":1', '"formatVersion":2')), /모르는 형식 판 2/],
  ];
  for (const [bytes, words] of cases) {
    writeFileSync(odd, bytes);
    const r = await at.run('import', odd);
    assert.notEqual(r.code, 0, r.text);
    assert.match(r.text, words);
  }
  assert.equal((await at.run('import', join(at.home, 'none.gz'))).code, 2);
  assert.equal(existsSync(join(at.home, 'banker')), false);
});

test('등록표와 다른 데이터셋, 라이선스, 열, 모양의 묶음은 거부', async () => {
  const at = pc();
  for (const [change, words] of [
    [(c) => { c.country = 'Atlantis'; }, /등록표에 없는 국가/], [(c) => { c.dataset = 'other/people'; }, /데이터셋/], [(c) => { c.license = 'cc-by-nc-4.0'; }, /라이선스/],
    [(c) => { c.columns.region = 'city'; }, /열 이름/], [(c) => { c.sha = 'main'; }, /커밋/], [(c) => { c.people = []; }, /명단의 형식/],
    [(c) => { c.people[3].pop(); }, /4번째 사람: 칸의 수/], [(c) => { c.people[3][0] = 1e9; }, /4번째 사람: 행 번호/], [(c) => { c.people[3][3] = [0]; }, /규칙 번호/],
    [(c) => { c.people[3][4] = c.people[2][4]; }, /같은 사람이 두 번/], [(c) => { for (const p of c.people) p[5] = 'M'; }, /성별 값\(남자, 여자\)이 하나도 없음/],
    [(c) => { c.rules = [{ bands: [] }]; for (const p of c.people) p[3] = [0]; }, /추출 규칙 오류/],
  ]) {
    const r = await at.run('import', remade(change));
    assert.equal(r.code, 1, r.text);
    assert.match(r.text, words);
  }
  assert.equal(existsSync(join(at.home, 'banker')), false);
});

test('압축을 푼 크기의 상한은 쓸 때와 읽을 때 모두 지킴', async () => {
  const limit = { bundleLimit: 5000 };
  const read = await pc().runWith(limit, 'import', ALL);
  assert.equal(read.code, 1, read.text);
  assert.match(read.text, /상한 5000바이트를 넘음/);
  const at = pc({ online: true });
  const wrote = await at.runWith(limit, 'export', 'Korea', '--out', join(at.home, 'x.gz'));
  assert.equal(wrote.code, 2, wrote.text);
  assert.match(wrote.text, /--people 을 줄일 것/);
});

test('성별 하나가 빠진 묶음은 등록하고, 빠진 성별은 부족으로 적음', async () => {
  const at = pc();
  const file = remade((c) => { c.people = c.people.filter((p) => p[5] === '여자'); });
  await ok(at.run('import', file));
  assert.match((await ok(at.run('use', 'Korea'))).text, /묶음에 모자란 칸: 20-34세 남자: 0\/5명 \(후보 0명, 묶음 480명을 모두 읽은 뒤 부족, 전체 960행\)/);
  const { panel, text } = await toTheEnd(at, rulesFile({}));
  assert.equal(panel.personas.length, 15);
  assert.equal(panel.shortage.length, 3);
  assert.doesNotMatch(text, /일부만 조회 \d/);
});

test('등록표와 다른 커밋의 묶음은 두 커밋을 알리고 묶음의 커밋으로 끝까지 감', async () => {
  for (const sha of ['a'.repeat(40), 'f'.repeat(40)]) {
    const at = pc();
    const r = await ok(at.run('import', remade((c) => { c.sha = sha; })));
    assert.match(r.text, new RegExp(`묶음의 커밋 ${sha} 가 등록표의 커밋 ${SHA} 와 다름`));
    await ok(at.run('use', 'Korea'));
    const { panel } = await toTheEnd(at, rulesFile({}));
    assert.equal(panel.source.revision, sha);
  }
});

test('등록을 지우면 다른 명령은 멈추고 use 를 안내하며, use 는 다음 원천을 고르고 바뀐 것을 알림', async () => {
  const at = pc({ attachedDir: ATTACHED });
  const file = await exported('Korea', '--people', '300');
  await ok(at.run('import', file));
  await ok(at.run('use', 'Korea'));
  assert.match((await ok(at.run('list'))).text, new RegExp(`등록한 묶음 ${idIn(file)}: Korea train, 300명\\(전체 960행\\), 커밋 ada0f5b, 국가 묶음`));
  await ok(at.run('import', '--remove', idIn(file)));
  assert.equal((await at.run('import', '--remove', idIn(file))).code, 2);
  const stopped = await at.run('occupations', 'Korea');
  assert.notEqual(stopped.code, 0);
  assert.match(stopped.text, /use Korea 를 다시 실행해 원천을 정할 것/);
  assert.match((await ok(at.run('use', 'Korea'))).text, new RegExp(`원천이 바뀜: 전에는 등록한 묶음 ${idIn(file)}`));
  for (const argv of [['import'], ['import', file, '--remove', idIn(file)], ['use', 'Korea', '--source', '0'.repeat(12)], ['use', 'Korea', '--update', '--source', idIn(ALL)]]) assert.equal((await at.run(...argv)).code, 2, argv.join(' '));
});

/* ---------- 규칙 묶음 ---------- */

const COVER = { country: 'Korea', split: 'train', audience: 'a', workforce: false, occupations: [], excludedOccupations: [], bands: [[20, 49]], size: 30 };
const tier = (value, n = 1) => ({ value, tier: n });

test('묶음 규칙이 새 규칙을 덮는지의 판정', () => {
  const picks = (had, rule) => coveringRule({ rules: [].concat(had).map((h) => ({ ...COVER, ...h })) }, { ...COVER, ...rule });
  assert.equal(picks({}, { size: 50, audience: 'b', shortageFallback: 'none' }), 0, '인원, 설명, 부족할 때의 처리는 보지 않음');
  assert.equal(picks({}, { bands: [[20, 34], [35, 49]] }), 0);
  assert.equal(picks({ bands: [[20, 34], [35, 49]] }, { bands: [[30, 40]] }), -1, '구간 하나 안에 들어야 함');
  assert.equal(picks({}, { bands: [[20, 50]] }), -1);
  assert.equal(picks({}, { occupations: [tier('약사')] }), 0);
  assert.equal(picks({ occupations: [tier('약사'), tier('간호사', 2)] }, { occupations: [tier('약사')] }), 0);
  assert.equal(picks({ occupations: [tier('약사')] }, { occupations: [tier('약사', 2)] }), -1, '같은 단계여야 함');
  assert.equal(picks({ occupations: [tier('약사')] }, {}), -1, '직업을 가리지 않는 대상은 덮지 못함');
  assert.equal(picks({ excludedOccupations: ['의사'] }, {}), -1);
  assert.equal(picks({ excludedOccupations: ['의사'] }, { excludedOccupations: ['의사', '약사'] }), 0);
  assert.equal(picks({}, { workforce: true }), 0);
  assert.equal(picks({ workforce: true }, {}), -1);
  assert.equal(picks([{ size: 40 }, {}], {}), 1, '똑같은 규칙이 먼저');
  assert.equal(picks([{ bands: [[20, 60]] }, { size: 40 }], {}), 0, '그다음은 먼저 적힌 규칙');
});

test('규칙 묶음 3개로 고르고, 뽑고, 받고, 확인함. 모자란 칸은 부족으로 적음', async () => {
  const women = remade((c) => { // 한 성별만 맞는 대상을 흉내 낸 규칙 묶음
    c.rules = [{ ...RULE, split: 'train', occupations: [], excludedOccupations: [], quota: 'equal', shortageFallback: 'tier2-then-tier3', assumptionFields: [] }];
    c.people = c.people.filter((p) => p[5] === '여자').map((p) => p.with(3, [0]));
  });
  for (const [rule, file] of [
    [{ bands: [[60, 78]] }, null], [{}, women], [{ bands: [[20, 34]], occupations: [tier('간호사')] }, null],
  ]) {
    const at = pc();
    const rules = rulesFile(rule);
    const bundle = file ?? await exported('--rule', rules);
    const runDir = fresh();
    await ok(at.run('import', bundle));
    const used = await ok(at.run('use', 'Korea', '--source', idIn(bundle), '--run', runDir));
    assert.match(used.text, /이 실행에만 씀/);
    const { panel, candidate } = await toTheEnd(at, rules, runDir);
    assert.equal(panel.personas.length + panel.shortage.reduce((n, s) => n + s.want - s.got, 0), 30);
    if (file) assert.equal(panel.shortage.length, 3);
    assert.equal(candidate.origin.kind, 'import');
    assert.equal(existsSync(configFile(at.env)), false, '설정 폴더에는 남기지 않음');
  }
});

test('규칙 묶음은 스스로 고르지 않고, --run 이 있을 때만, 그 실행에서만 씀', async () => {
  const at = pc({ attachedDir: ATTACHED });
  const rules = rulesFile({ bands: [[60, 78]] });
  const file = await exported('--rule', rules);
  await ok(at.run('import', file));
  assert.match((await ok(at.run('use', 'Korea'))).text, /원천: 동봉 한국판 묶음/);
  for (const more of [[], ['--run', fresh(), '--default']]) assert.equal((await at.run('use', 'Korea', '--source', idIn(file), ...more)).code, 2);
  const [a, b] = [fresh(), fresh()];
  await ok(at.run('use', 'Korea', '--source', idIn(file), '--run', a));
  await ok(at.run('use', 'Korea', '--run', b));
  const originOf = async (dir) => { const out = join(dir, 'c.json'); await ok(at.run('plan', '--rules', rules, '--out', out, '--run', dir)); return candidatesIn(out)[0].origin.kind; };
  assert.deepEqual([await originOf(a), await originOf(b)], ['import', 'attached']);
  await ok(at.run('use', 'Korea', '--source', readBundle({ registry }, ALL).id, '--run', a)); // 국가 묶음을 고르면 이 실행의 원천을 지움
  assert.equal(await originOf(a), 'attached');
});

test('덮지 않는 대상은 거부하고, 묶음을 바꾸면 되쓰지 않고 새 묶음에서 뽑음', async () => {
  const at = pc();
  const rules = rulesFile({ bands: [[60, 78]] });
  const [first, second] = [await exported('--rule', rules), await exported('--rule', rules, '--people', '40')];
  for (const f of [first, second]) await ok(at.run('import', f));
  const [dir, out] = [fresh(), join(fresh(), 'c.json')];
  const plan = (file) => at.run('plan', '--rules', file, '--out', out, '--run', dir);
  await ok(at.run('use', 'Korea', '--source', idIn(first), '--run', dir));
  const wide = await plan(rulesFile({}));
  assert.equal(wide.code, 2, wide.text);
  assert.match(wide.text, /이 대상을 덮지 않음[^]*use Korea --source/);
  assert.equal(existsSync(out), false);
  await ok(plan(rules));
  const before = candidatesIn(out)[0];
  await ok(at.run('use', 'Korea', '--source', idIn(second), '--run', dir));
  await ok(plan(rules));
  const now = candidatesIn(out)[0];
  assert.deepEqual([before.origin.sourceRows, now.origin.sourceRows], [60, 40]);
  const inSecond = new Set(readBundle({ registry }, second).people.map((p) => p[4]));
  assert.ok(now.members.every((m) => inSecond.has(m.uuid)));
});

test('권고안과 대안은 저마다 자기 규칙이 뽑은 사람만 씀', async () => {
  const at = pc();
  const rules = rulesFile({}, { workforce: true, occupations: [tier('경리 사무원'), tier('간호사')] });
  const file = await exported('--rule', rules);
  await ok(at.run('import', file));
  const [dir, out] = [fresh(), join(fresh(), 'c.json')];
  await ok(at.run('use', 'Korea', '--source', idIn(file), '--run', dir));
  await ok(at.run('plan', '--rules', rules, '--out', out, '--run', dir));
  const { people } = readBundle({ registry }, file);
  for (const [i, c] of candidatesIn(out).entries()) {
    const own = new Set(people.filter((p) => p[3].includes(i)).map((p) => p[4]));
    assert.ok(c.members.length > 0 && c.members.every((m) => own.has(m.uuid)));
    assert.equal(c.origin.sourceRows, own.size);
  }
});

test('묶음에 맞는 사람이 0명이면 후보안을 쓰지 않고 export --rule 을 안내', async () => {
  const at = pc({ attachedDir: ATTACHED });
  await ok(at.run('use', 'Korea'));
  const out = join(at.home, 'c.json');
  const r = await at.run('plan', '--rules', rulesFile({ occupations: [tier('우주 비행사')] }), '--out', out);
  assert.equal(r.code, 1, r.text);
  assert.match(r.text, /0명\(960\/960행 조회\)[^]*export --rule/);
  assert.equal(existsSync(out), false);
});

test('승인한 원천의 묶음이 없으면 fetch 가 다른 원천으로 바꾸지 않고 멈춤', async () => {
  const at = pc({ online: true, attachedDir: ATTACHED });
  const file = await exported('Korea', '--people', '300');
  await ok(at.run('import', file));
  const out = join(at.home, 'c.json');
  await ok(at.run('plan', '--rules', rulesFile({}), '--out', out));
  await ok(at.run('import', '--remove', idIn(file)));
  await ok(at.run('use', 'Korea'));
  const r = await at.run('fetch', '--candidates', out, '--id', 'A', '--out', at.home);
  assert.notEqual(r.code, 0);
  assert.match(r.text, new RegExp(`등록한 묶음 ${idIn(file)} 이 없음`));
  assert.equal(existsSync(join(at.home, 'panel.json')), false);
});

/** 한국판 하나를 원천으로 정한 PC 와 거기서 뽑은 후보안 파일. */
async function planned(source, rules = rulesFile({})) {
  const at = pc();
  const out = join(at.home, 'c.json');
  await ok(at.run('import', source));
  await ok(at.run('use', 'Korea', '--source', idIn(source)));
  await ok(at.run('plan', '--rules', rules, '--out', out));
  return { at, out, fetch: () => at.run('fetch', '--candidates', out, '--id', 'A', '--out', at.home), file: join(at.home, 'panel.json') };
}
const rewrite = (file, change) => {
  const value = JSON.parse(readFileSync(file, 'utf8'));
  change(value);
  writeFileSync(file, JSON.stringify(value));
};

test('맞는 사람이 뽑을 인원의 2배보다 적은 묶음의 verify 는 다른 시드를 확인 못 했다고 알리고 종료 코드 0', async () => {
  const { at } = await planned(remade((c) => { // 칸마다 꼭 필요한 수만 있어 어느 시드로도 같은 사람들
    const left = new Map();
    c.people = c.people.filter((p) => {
      const cell = `${p[5]} ${[34, 49, 64].findIndex((to) => p[6] >= 20 && p[6] <= to)}`;
      left.set(cell, (left.get(cell) ?? 5) - 1);
      return !cell.endsWith('-1') && left.get(cell) >= 0;
    });
  }));
  const r = await ok(at.run('verify', 'Korea'));
  assert.match(r.text, /확인 못 함: 다른 시드의 명단\. 맞는 사람이 30명으로 뽑을 인원 30명의 2배보다 적음/);
  assert.doesNotMatch(r.text, /다른 시드는 다름/);
});

test('명단의 나이가 묶음과 다르면 fetch 가 그 칸을 알리고 패널을 쓰지 않음', async () => {
  const { out, fetch, file } = await planned(ALL);
  rewrite(out, (v) => { v.candidates[0].members[3].age += 1; });
  const r = await fetch();
  assert.equal(r.code, 1, r.text);
  assert.match(r.text, /의 값이 명단과 다름: age/);
  assert.equal(existsSync(file), false);
});

test('사람은 같아도 원천의 묶음이 다르면 전에 채운 칸을 새 패널로 옮기지 않음', async () => {
  const { at, out, fetch, file } = await planned(ALL);
  const other = remade((c) => { c.madeBy = 'banker 0.0.1 시험용'; });
  await ok(fetch());
  rewrite(file, (v) => { v.personas[0].summary = '채운 요약'; });
  await ok(fetch());
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).personas[0].summary, '채운 요약', '같은 원천이면 지킴');
  const before = candidatesIn(out)[0];
  await ok(at.run('import', other));
  await ok(at.run('use', 'Korea', '--source', idIn(other)));
  await ok(at.run('plan', '--rules', rulesFile({}), '--out', out));
  assert.equal(candidatesIn(out)[0].uuidListSha256, before.uuidListSha256);
  await ok(fetch());
  const panel = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual([panel.personas[0].summary, panel.source.origin.bundleSha256], ['', readBundle({ registry }, other).sha256]);
});

test('묶음과 다른 분할을 쓰는 규칙은 묶음의 사람으로 뽑지 않고 멈춤', async () => {
  const at = pc();
  const file = await exported('India', '--people', '200');
  const out = join(at.home, 'c.json');
  await ok(at.run('import', file));
  await ok(at.run('use', 'India'));
  await ok(at.run('plan', '--rules', rulesFile({ country: 'India', split: 'en_IN', size: 6 }), '--out', out));
  rmSync(out);
  const r = await at.run('plan', '--rules', rulesFile({ country: 'India', split: 'hi_Deva_IN', size: 6 }), '--out', out);
  assert.equal(r.code, 2, r.text);
  assert.match(r.text, new RegExp(`묶음 ${idIn(file)} 의 분할은 en_IN\\. 다른 분할은 use India --split hi_Deva_IN --source network`));
  assert.equal(existsSync(out), false);
});

/* ---------- 고지와 파일 ---------- */

test('국가별 고지와 주의점을 use 와 plan 의 끝에 알리고 panel.json 에 적음', async () => {
  const at = pc({ online: true });
  const { notices, caveats } = registry.editions.Mexico;
  const out = join(at.home, 'c.json');
  const used = await ok(at.run('use', 'Mexico'));
  const planned = await ok(at.run('plan', '--rules', rulesFile({ country: 'Mexico', size: 6 }), '--out', out));
  for (const r of [used, planned]) for (const line of [...notices, ...caveats]) assert.ok(r.text.includes(`주의: ${line}`), line);
  await ok(at.run('fetch', '--candidates', out, '--id', 'A', '--out', at.home));
  const { source } = JSON.parse(readFileSync(join(at.home, 'panel.json'), 'utf8'));
  assert.deepEqual([source.notices, source.caveats, source.license, source.licenseUrl], [notices, caveats, 'cc-by-sa-4.0', 'https://creativecommons.org/licenses/by-sa/4.0/']);
  assert.match(source.url, /^https:\/\/huggingface\.co\/datasets\/Danielbrdz\/Barcenas-Personas-Mexico\/tree\/[0-9a-f]{40}$/);
  assert.match(source.changes, /전체 960행에서 6명을 고르고/);
  assert.ok(notices.length && registry.editions.UK.notices.length);
});

test('occupations --out 은 화면과 같은 값을 UTF-8 파일로 씀', async () => {
  const at = pc({ attachedDir: ATTACHED });
  await ok(at.run('use', 'Korea'));
  const [out, values] = [join(at.home, '직업 목록.md'), (s) => s.split('\n').filter((l) => /^\d+\t/.test(l))];
  const shown = await ok(at.run('occupations', 'Korea'));
  const saved = await ok(at.run('occupations', 'Korea', '--out', out));
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(out));
  assert.deepEqual(values(text), values(shown.text));
  assert.ok(values(text).length > 5);
  assert.notEqual(text.charCodeAt(0), 0xfeff);
  assert.deepEqual(values(saved.text), []);
  assert.ok(saved.text.includes(`저장: ${out}`));
});

/* ---------- 출처 글 ---------- */

// 네트워크를 쓰면서 동봉 묶음의 설명을 출처로 적은 세션이 있음(2026-12-28 macOS)
const creditIn = (text) => {
  const found = [...text.matchAll(/^\[출처 글: ([^\]\n]+)\]\n([^]*?)\n\[출처 글 끝\]$/gm)];
  assert.equal(found.length, 1, text);
  assert.match(text.trimEnd().split('\n').at(-1), /^\[지금 할 일\] [^\n]*글자 그대로 옮김/, '지시가 맨 끝에 있음');
  return { title: found[0][1], body: found[0][2] };
};
/** use 가 낸 출처 글. list 도 같은 글을 낸다. */
async function creditOf(at, ...args) {
  const run = args.includes('--run') ? args.slice(args.indexOf('--run')) : [];
  const used = creditIn((await ok(at.run('use', ...args))).text);
  assert.deepEqual(creditIn((await ok(at.run('list', ...run))).text), used);
  return used;
}
const KOREA_URL = `https://huggingface.co/datasets/nvidia/Nemotron-Personas-Korea/tree/${SHA}`;

test('출처 글은 고른 원천마다 다르고, 네트워크의 글에 묶음의 설명이 없음', async () => {
  const at = pc({ online: true, attachedDir: ATTACHED_DIR });
  const network = await creditOf(at, 'Korea');
  assert.equal(network.title, '한국판, 원천 네트워크');
  assert.match(network.body, /^쓴 자료: 공개 데이터셋 전체 960행\(분할 train\)에서 필요한 행과 열만 네트워크로 읽어 씀$/m);
  assert.doesNotMatch(network.body, /묶음|3,?000|시드|10개/);

  const attached = await creditOf(at, 'Korea', '--source', readBundle({ registry }, join(ATTACHED_DIR, 'Korea.json.gz')).id);
  assert.match(attached.title, /^한국판, 원천 동봉 한국판 묶음 [0-9a-f]{12}$/);
  assert.match(attached.body, /^쓴 자료: 스킬에 든 한국판 묶음 [0-9a-f]{12}, 분할 train\. 전체 1,000,000행의 일부를 읽어 시드로 고르게 3,000명을 고르고, 열 10개만 담음\. 값은 고치지 않음$/m);

  const file = await exported('Korea', '--people', '300');
  await ok(at.run('import', file));
  const own = await creditOf(at, 'Korea', '--source', idIn(file));
  assert.match(own.body, new RegExp(`^쓴 자료: 다른 PC 에서 만들어 등록한 묶음 ${idIn(file)}, 분할 train\\. 전체 960행의 일부를 읽어 시드로 고르게 300명을`, 'm'));
  for (const { body } of [network, attached, own]) {
    for (const s of [`인물 데이터: NVIDIA, Nemotron-Personas-Korea, CC BY 4.0. ${KOREA_URL}\n`, '라이선스: https://creativecommons.org/licenses/by/4.0/\n', ...registry.editions.Korea.notices, '모두 합성']) assert.ok(body.includes(s), s);
  }

  await ok(at.run('import', '--remove', idIn(file)));
  const gone = (await ok(at.run('list'))).text;
  assert.match(gone, /^Korea 의 출처 글을 내지 못함: 등록한 묶음 [0-9a-f]{12} 이 없음\. use Korea /m);
  assert.doesNotMatch(gone, /\[출처 글: /);
});

test('출처 글의 쉼표는 행과 명 앞의 수에만 넣고, 묶음에 적힌 연도, 시드, 커밋은 그대로 둠', async () => {
  const at = pc();
  const file = remade((c) => { c.changes = `2026년 12월에 시드 20261228, 커밋 ${SHA}, 묶음 0c2dc17663ea 로 1000000행에서 3000명을 고르고 999명을 뺌`; });
  await ok(at.run('import', file));
  const { body } = await creditOf(at, 'Korea');
  assert.ok(body.includes(`. 2026년 12월에 시드 20261228, 커밋 ${SHA}, 묶음 0c2dc17663ea 로 1,000,000행에서 3,000명을 고르고 999명을 뺌\n`), body);
});

test('출처 글의 이름, 주소, 라이선스, 고지는 그 국가의 것이고, 규칙 묶음은 그 실행의 글에만 나옴', async () => {
  const mexico = await creditOf(pc({ online: true }), 'Mexico');
  assert.match(mexico.body, /^인물 데이터: Danielbrdz, Barcenas-Personas-Mexico, CC BY-SA 4\.0\. https:\/\/huggingface\.co\/datasets\/Danielbrdz\/Barcenas-Personas-Mexico\/tree\/[0-9a-f]{40}\n라이선스: https:\/\/creativecommons\.org\/licenses\/by-sa\/4\.0\/$/m);
  assert.ok(mexico.body.includes(`고지: ${registry.editions.Mexico.notices[0]}`));
  assert.doesNotMatch(mexico.body, /NVIDIA|Korea/);

  const at = pc({ attachedDir: ATTACHED });
  const file = await exported('--rule', rulesFile({}));
  await ok(at.run('import', file));
  const ruled = await creditOf(at, 'Korea', '--source', idIn(file), '--run', fresh());
  assert.match(ruled.body, /^쓴 자료: 다른 PC [^\n]*정한 대상에 맞는 사람 가운데 \d+명을 고르고/m);
  assert.match((await creditOf(at, 'Korea')).title, /동봉 한국판 묶음/);
  assert.doesNotMatch((await ok(pc().run('list'))).text, /출처 글/, '확인한 국가가 없으면 내지 않음');
});

test('패널의 바꾼 것 줄은 묶음에서 골랐으면 묶음의 인원을 적고, 보고서의 출처 줄이 그대로 옮김. 옛 panel.json 도 읽음', async () => {
  const { sourceLines } = await import('../../persona-feedback-ui/scripts/lib/report-kit.mjs');
  const { validate } = await import('../../persona-feedback-ui/scripts/lib/schema.mjs');
  const [country, ruled] = [await exported('Korea', '--people', '300'), await exported('--rule', rulesFile({ size: 6 }))];
  const inRule = readBundle({ registry }, ruled).people.length;
  const cases = [
    [{ online: true }, null, /^전체 960행에서 6명을 고르고 필요한 열만 씀$/],
    [{ attachedDir: ATTACHED_DIR }, null, /^묶음을 만들 때 전체 1000000행의 일부를 읽어 시드로 고르게 3000명을 고르고, 열 10개만 담음\. 값은 고치지 않음\. 그 묶음의 3000명에서 6명을 고르고 필요한 열만 씀$/],
    [{}, country, /^묶음을 만들 때 전체 960행의 일부를 읽어 시드로 고르게 300명을 [^]*\. 그 묶음의 300명에서 6명을 고르고 필요한 열만 씀$/],
    [{}, ruled, new RegExp(`^묶음을 만들 때 [^]*정한 대상에 맞는 사람 가운데 ${inRule}명을 [^]*\\. 그 묶음의 ${inRule}명에서 6명을 고르고 필요한 열만 씀$`)],
  ];
  for (const [options, file, words] of cases) {
    const at = pc(options), dir = fresh(), out = join(dir, 'c.json'), panelFile = join(dir, 'panel.json');
    if (file) await ok(at.run('import', file));
    await ok(at.run('use', 'Korea', ...(file ? ['--source', idIn(file), '--run', dir] : [])));
    await ok(at.run('plan', '--rules', rulesFile({ size: 6 }), '--out', out, '--run', dir));
    const fetchAgain = async () => {
      await ok(at.run('fetch', '--candidates', out, '--id', 'A', '--out', dir, '--run', dir));
      return JSON.parse(readFileSync(panelFile, 'utf8'));
    };
    const panel = await fetchAgain();
    assert.match(panel.source.changes, words);
    assert.ok(sourceLines(panel.source).some((l) => l.startsWith(`바꾼 것: ${panel.source.changes}. `)));

    for (const p of panel.personas) Object.assign(p, { summary: '요약', nameCheck: 'none-confirmed' });
    assert.deepEqual(validate('panel', panel), []);
    const changes = '전체 1000000행에서 6명을 고르고 필요한 열만 씀'; // 이 고침 앞의 글
    const old = { ...panel, source: { ...panel.source, changes } };
    assert.deepEqual(validate('panel', old), []);
    assert.ok(sourceLines(old.source).some((l) => l.startsWith(`바꾼 것: ${changes}. `)));
    writeFileSync(panelFile, JSON.stringify(old));
    const renewed = await fetchAgain();
    assert.match(renewed.source.changes, words);
    assert.ok(renewed.personas.every((p) => p.summary === '요약'), '채운 요약을 지킴');
  }
});

/* ---------- 스킬에 든 한국판 ---------- */

test('동봉 한국판은 3 MB 이하이고, 등록표와 고지 파일에 적은 것과 같음', () => {
  assert.deepEqual(readdirSync(ATTACHED_DIR), ['Korea.json.gz']);
  const file = join(ATTACHED_DIR, 'Korea.json.gz');
  const bytes = readFileSync(file);
  const { sha, license, licenseUrl, people, sha256, notices, changes, url } = readBundle({ registry }, file, 'attached');
  assert.ok(bytes.length <= 3e6, `${bytes.length}`);
  assert.deepEqual([sha, license, people.length, notices], [SHA, 'cc-by-4.0', 3000, registry.editions.Korea.notices]);
  const readme = readFileSync(join(ATTACHED_DIR, '..', 'README.md'), 'utf8');
  for (const told of [sha256, createHash('sha256').update(bytes).digest('hex'), url, licenseUrl, changes, ...notices]) assert.ok(readme.includes(told), told);
});

test('대상 10종: 직업을 가리지 않는 5종은 동봉 한국판에서 모자라지 않고, 직업을 정한 5종은 모자란 칸을 적음', async () => {
  const at = pc({ attachedDir: ATTACHED_DIR });
  await ok(at.run('use', 'Korea'));
  const out = join(at.home, 'c.json');
  noRequests(await ok(at.run('plan', '--rules', fileURLToPath(new URL('./target-rules-fixture.json', import.meta.url)), '--out', out)));
  assert.deepEqual(candidatesIn(out).map((c) => [c.id, c.shortage.length]),
    [['T01', 0], ['T02', 0], ['T03', 0], ['T04', 0], ['T05', 0], ['T06', 6], ['T07', 0], ['T08', 5], ['T09', 6], ['T10', 6]]);
});
