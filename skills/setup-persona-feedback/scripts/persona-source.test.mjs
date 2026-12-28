// Tests for persona-source.mjs with canned answers: a small made-up edition is written as real parquet bytes here and
// served by a fake fetch, so no test reaches the network. The people are invented by a counter, not taken from any dataset.
// Run from the repo root: node --test skills/setup-persona-feedback/scripts/*.test.mjs
import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs, { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

import { ENTRY_ENV } from '../../../scripts/test-fixtures/node-version.mjs';
import { parquet } from '../../../scripts/test-fixtures/persona-parquet.mjs';
import { codecOf, createClient, openDataset, readGroup } from './lib/hf-parquet.mjs';
import { loadRegistry, readSource } from './lib/registry.mjs';
import { uuidListSha256 } from './lib/sampler.mjs';
import { countingClient, main } from './lib/commands.mjs';

const root = mkdtempSync(join(tmpdir(), 'persona-source-test-'));
after(() => rmSync(root, { recursive: true, force: true }));
let seq = 0;
const fresh = () => mkdtempSync(join(root, `case-${++seq}-`));
const needsZstd = { skip: !zlib.zstdDecompressSync && 'ZSTD needs Node 22.15 or later' };

/* ---------- a made-up edition and its server ---------- */

const JOBS = ['무직', '경리 사무원', '웹 프로그래머', '전직 경리 사무원, 현재 구직중', '상점 판매원', '건물 청소원', '간호사', '무직', '사무 보조원', '일반 비서'];
const GROUPS = 8; // two files of four groups: more than one reading step of five
const PER_GROUP = 240;
const PEOPLE = Array.from({ length: GROUPS * PER_GROUP }, (_, i) => ({
  uuid: createHash('sha256').update(`person ${i}`).digest('hex').slice(0, 32),
  persona: `가상 인물 ${i} 의 소개`, professional_persona: `가상 인물 ${i} 의 일`,
  skills_and_expertise_list: '문서 정리', career_goals_and_ambitions: '자격 취득',
  sex: i % 2 ? '여자' : '남자', age: 19 + ((i * 7) % 60),
  occupation: i % 200 === 3 ? '약사' : JOBS[(i * 3 + Math.floor(i / 7)) % JOBS.length],
  education_level: '고등학교', province: ['서울', '부산', '전남'][i % 3],
}));
const REGISTRY = loadRegistry();
const { sha: SHA, dataset: DATASET } = REGISTRY.editions.Korea;
// change: gives another version of each person
const filesOf = ({ change = (p) => p, ...options } = {}) => {
  const people = PEOPLE.map(change);
  const groups = Array.from({ length: GROUPS }, (_, g) => people.slice(g * PER_GROUP, (g + 1) * PER_GROUP));
  return [parquet(groups.slice(0, 4), options), parquet(groups.slice(4), options)];
};
const FILES = filesOf();
const PATHS = ['data/train-00000-of-00002.parquet', 'data/train-00001-of-00002.parquet'];

const reply = (status, body = '', headers = {}, url = '') => {
  const bytes = Buffer.from(typeof body === 'object' && !Buffer.isBuffer(body) ? JSON.stringify(body) : body);
  return { status, url, headers: new Headers(headers), body: { cancel: async () => {} }, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
};

function ranged(bytes, range, url) {
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(range);
  const start = from === '' ? Math.max(0, bytes.length - Number(to)) : Number(from);
  const end = from === '' || to === '' ? bytes.length : Number(to) + 1;
  return reply(206, bytes.subarray(start, end), { 'content-range': `bytes ${start}-${end - 1}/${bytes.length}` }, url);
}

const rowsAnswer = (offset, change = {}) => ({ rows: [{ row_idx: offset, truncated_cells: [], ...change.top, row: { ...PEOPLE[offset], ...change.row } }] });

// hooks: files (or a function of how often the dataset was opened), info (hub fields), rows(offset, nth) and range(nth) may return a reply of their own.
function server({ files = FILES, info = {}, rows, range } = {}) {
  const seen = [];
  const counts = { rows: 0, range: 0, opened: 0 };
  const fetchImpl = async (url, { headers }) => {
    seen.push({ url, headers });
    const { host, pathname, searchParams } = new URL(url);
    if (host === 'datasets-server.huggingface.co') {
      const offset = Number(searchParams.get('offset'));
      const nth = ++counts.rows;
      return rows?.(offset, nth) ?? reply(200, rowsAnswer(offset), { 'x-revision': SHA });
    }
    if (pathname.includes('/tree/')) counts.opened++;
    if (pathname.includes('/tree/')) return reply(200, [{ type: 'file', path: 'README.md' }, ...PATHS.map((path) => ({ type: 'file', path }))]);
    if (pathname.startsWith('/api/datasets/')) return reply(200, { sha: SHA, gated: false, disabled: false, cardData: { license: 'cc-by-4.0' }, ...info });
    const file = (typeof files === 'function' ? files(counts.opened) : files)[Math.max(0, PATHS.findIndex((p) => pathname.endsWith(p)))];
    const nth = /^bytes=-/.test(headers.range) ? 0 : ++counts.range; // counted without a hook too
    const own = nth ? range?.(nth, url) : null;
    return own ?? ranged(file, headers.range, `https://files.example/${pathname}`);
  };
  return { fetchImpl, seen, counts };
}

const RULE = { country: 'Korea', audience: '사무직', workforce: true, occupations: [], excludedOccupations: [], bands: [[20, 34], [35, 49], [50, 64]], size: 30, quota: 'equal', shortageFallback: 'tier2-then-tier3' };

// One run of the command: exit code, output, the pauses it asked for.
async function run(argv, { hooks, config = fresh(), env = {}, ...ctx } = {}) {
  const lines = [];
  const sleeps = [];
  const host = server(hooks);
  const client = countingClient({ fetchImpl: host.fetchImpl, sleep: async (ms) => { sleeps.push(ms); } });
  const code = await main(argv, {
    client, env: { XDG_CONFIG_HOME: config, ...env }, nodeVersion: '24.0.0', out: (l) => lines.push(l), err: (l) => lines.push(l),
    attachedDir: join(root, 'no-bundles'), vendorOk: () => true, loadDriver: async () => ({ findBrowser: () => 'browser' }), hasHangulFont: () => true, withSystemCertificates: () => null, ...ctx,
  });
  return { code, text: lines.join('\n'), sleeps, config, host, client };
}

async function planned(rules, options = {}) {
  const dir = options.dir ?? fresh();
  const [rulesFile, out] = [join(dir, 'rules.json'), join(dir, 'panel-candidates.json')];
  writeFileSync(rulesFile, JSON.stringify({ candidates: rules.map((r, i) => ({ id: 'ABC'[i], recommended: !i, seed: r.seed ?? 's1', rule: { ...RULE, ...r.rule } })) }));
  const r = await run(['plan', '--rules', rulesFile, '--out', out], options);
  return { ...r, dir, out, candidates: existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')).candidates : [] };
}
const fetchArgs = (p) => ['fetch', '--candidates', p.out, '--id', 'A', '--out', p.dir];
const good = await planned([{}]); // the plan most tests start from
// A fetch of its own copy of the good plan.
async function fetched(options) {
  const dir = fresh();
  const out = join(dir, 'panel-candidates.json');
  writeFileSync(out, readFileSync(good.out));
  const r = await run(fetchArgs({ out, dir }), options);
  return { ...r, dir, out, panel: existsSync(join(dir, 'panel.json')) ? JSON.parse(readFileSync(join(dir, 'panel.json'), 'utf8')) : null };
}

/* ---------- reading ---------- */

for (const codec of ['SNAPPY', 'UNCOMPRESSED', 'ZSTD']) {
  test(`${codec} 파일에서 같은 값을 읽음`, codec === 'ZSTD' ? needsZstd : {}, async () => {
    const client = createClient({ fetchImpl: server({ files: filesOf({ codec }) }).fetchImpl });
    const data = await openDataset(client, { dataset: DATASET, sha: SHA, files: REGISTRY.editions.Korea.files, split: 'train' });
    assert.equal(data.totalRows, PEOPLE.length);
    assert.equal(codecOf(data.shards[1], ['age', 'occupation']), codec);
    const rows = await readGroup(data.shards[1], 2, ['uuid', 'age', 'occupation']);
    assert.deepEqual(rows.map((r) => [r.uuid, Number(r.age), r.occupation]), PEOPLE.slice(6 * PER_GROUP, 7 * PER_GROUP).map((p) => [p.uuid, p.age, p.occupation]));
  });
}

test('모르는 압축 방식은 멈추고, 아는 방식이라도 등록표와 다르면 알림', async () => {
  const gzip = await run(['use', 'Korea'], { hooks: { files: filesOf({ codec: 'GZIP' }) } });
  assert.equal(gzip.code, 1);
  assert.match(gzip.text, /모르는 압축 방식 GZIP/);
  const other = await run(['use', 'Korea'], { hooks: { files: filesOf({ codec: 'UNCOMPRESSED' }) } });
  assert.equal(other.code, 1);
  assert.match(other.text, /등록표와 다름: SNAPPY -> UNCOMPRESSED/);
});

test('범위 요청을 무시하고 파일 전체를 보내는 서버의 본문은 받지 않음', async () => {
  let cancelled = 0;
  const client = createClient({ fetchImpl: async () => ({ ...reply(200, 'whole file'), body: { cancel: async () => { cancelled++; } }, arrayBuffer: () => assert.fail('read the whole file') }) });
  await assert.rejects(client.get('https://huggingface.co/x', { range: 'bytes=0-3' }), { code: 'http' });
  assert.equal(cancelled, 1);
});

test('이동 주소가 만료되면(403) 고정 주소로 다시 읽음', async () => {
  const r = await planned([{}], { hooks: { range: (n, url) => (n % 2 && url.startsWith('https://files.example/') ? reply(403) : null) } });
  assert.equal(r.code, 0, r.text);
  assert.equal(r.candidates[0].uuidListSha256, good.candidates[0].uuidListSha256);
});

test('부탁한 것보다 짧은 응답은 쓰지 않고 종료 코드 3', async () => {
  const r = await run(['use', 'Korea'], { hooks: { range: (n) => (n === 3 ? reply(206, 'abc') : null) } });
  assert.equal(r.code, 3, r.text);
  assert.match(r.text, /받은 길이가 다름\(3, 기대 \d+\)/);
  assert.deepEqual(readSource({ env: { XDG_CONFIG_HOME: r.config } }).editions, {});
});

test('요청에는 도구 이름만 싣고 토큰을 보내지 않음', async () => {
  const r = await planned([{}], { env: { HF_TOKEN: 'never-send' } });
  assert.equal(r.code, 0, r.text);
  for (const { url, headers } of r.host.seen) {
    assert.deepEqual(Object.keys(headers).filter((k) => k !== 'range'), ['user-agent']);
    assert.equal(headers['user-agent'], 'persona-source/1');
    assert.doesNotMatch(url, /never-send/);
  }
});

/* ---------- request limits ---------- */

test('429 뒤에는 Retry-After 만큼 쉬고 한 번 더 물어 성공', async () => {
  const r = await fetched({ hooks: { rows: (offset, n) => (n === 1 ? reply(429, '', { 'retry-after': '7' }) : null) } });
  assert.equal(r.code, 0, r.text);
  assert.deepEqual(r.sleeps, [7000]);
  assert.equal(r.panel.personas.length, 30);
});

test('기다릴 시간을 다른 머리글로 주거나 주지 않아도 쉬고 다시 물음', async () => {
  const answers = [reply(429, '', { ratelimit: '"api";r=0;t=42' }), reply(429), reply(503)];
  const r = await fetched({ hooks: { rows: () => answers.shift() ?? null } });
  assert.equal(r.code, 0, r.text);
  assert.deepEqual(r.sleeps.sort((a, b) => a - b), [1000, 15000, 42000]);
});

test('429 가 이어지면 4회 뒤 멈추고, 저장한 사람은 다시 묻지 않음', async () => {
  const r = await fetched({ hooks: { rows: (offset, n) => (n > 10 ? reply(429, '', { 'retry-after': '1' }) : null) } });
  assert.equal(r.code, 3);
  assert.match(r.text, /요청 제한\(429\), 4회 시도/);
  const limited = r.host.counts.rows - 10; // every answer after the tenth was a 429
  assert.ok(limited >= 4);
  assert.match(r.text, new RegExp(`전송: 요청 \\d+회, [\\d.]+ MB, 재시도 \\d+회, 429 응답 ${limited}회`));
  assert.equal(r.panel, null);
  const saved = readdirSync(join(r.dir, 'private')).length;
  assert.equal(saved, 10);
  const next = await run(fetchArgs(r));
  assert.equal(next.code, 0, next.text);
  assert.match(next.text, /429 응답 0회/);
  assert.equal(next.host.counts.rows, 30 - saved);
});

test('기다리라는 시간이 1분을 넘으면 일찍 다시 묻지 않고 바로 멈춤', async () => {
  const r = await fetched({ hooks: { rows: () => reply(429, '', { 'retry-after': '300' }) } });
  assert.equal(r.code, 3);
  assert.deepEqual(r.sleeps, []);
  assert.match(r.text, /300초 이상 지난 뒤/);
});

test('닿지 못하면 종료 코드 3, 인증서 문제는 오프라인이라고 하지 않음', async () => {
  const failing = (code) => countingClient({ fetchImpl: async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code } }); }, sleep: async () => {} });
  const off = await run(['doctor'], { client: failing('ENOTFOUND') });
  assert.equal(off.code, 3);
  assert.match(off.text, /오프라인이라 설치하지 않음\(필요한 것: huggingface\.co, 파일 이동 주소, datasets-server\.huggingface\.co\)/);
  const cert = await run(['doctor'], { client: failing('SELF_SIGNED_CERT_IN_CHAIN') });
  assert.equal(cert.code, 3);
  assert.match(cert.text, /인증서 검증 실패/);
  assert.doesNotMatch(cert.text, /오프라인이라 설치하지 않음/);
  const retried = await run(['doctor'], { client: failing('SELF_SIGNED_CERT_IN_CHAIN'), withSystemCertificates: () => 0 });
  assert.equal(retried.code, 0, 'the second start decides');
});

test('시간 초과는 숫자가 아니라 이름으로 알림', async () => {
  const client = countingClient({ fetchImpl: async () => { throw new DOMException('too slow', 'TimeoutError'); }, sleep: async () => {} });
  const r = await run(['doctor'], { client });
  assert.equal(r.code, 3);
  assert.match(r.text, /huggingface\.co 에 닿지 못함\(TimeoutError\), 4회 시도/);
});

test('200 이지만 다른 내용(로그인 화면)이면 정상으로 보고하지 않음', async () => {
  const page = countingClient({ fetchImpl: async (_, { headers }) => reply(headers.range ? 206 : 200, '<html>'), sleep: async () => {} });
  const r = await run(['doctor'], { client: page });
  assert.equal(r.code, 3);
  assert.doesNotMatch(r.text, /정상: (huggingface|파일|datasets)/);
  const ok = await run(['doctor']);
  assert.equal(ok.code, 0, ok.text);
  assert.match(ok.text, /정상: huggingface\.co\n정상: 파일 이동 주소\n정상: datasets-server/);
});

const only = (host) => ({ fetchImpl: async (url, options) => (new URL(url).host === host ? reply(403) : server().fetchImpl(url, options)), sleep: async () => {} });

test('use 에 필요 없는 원천만 막히면 계속할 수 있다고 알리고 종료 코드 0', async () => {
  const r = await run(['doctor'], { client: countingClient(only('datasets-server.huggingface.co')) });
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /실패: datasets-server\.huggingface\.co: .*403/);
  assert.match(r.text, /use 는 계속할 수 있음/);
  assert.match(r.text, /한 번에 100 MB 까지 받고, 남으면 fetch 를 다시 실행해 이어받음/);
  assert.doesNotMatch(r.text, /설치하지 않음/);
  const use = await run(['use', 'Korea'], { client: countingClient(only('datasets-server.huggingface.co')) });
  assert.equal(use.code, 0, use.text);
  const noBrowser = await run(['doctor'], { client: countingClient(only('datasets-server.huggingface.co')), loadDriver: async () => ({ findBrowser: () => null }) });
  assert.equal(noBrowser.code, 1, 'another failure keeps its own code');
});

test('use 에 필요한 원천이 막히면 그 원천을 알리고 종료 코드 3', async () => {
  const r = await run(['doctor'], { client: countingClient(only('huggingface.co')) });
  assert.equal(r.code, 3);
  assert.match(r.text, /서버가 요청을 거절해 설치하지 않음\(필요한 것: huggingface\.co, 파일 이동 주소\)/);
  assert.doesNotMatch(r.text, /오프라인/, 'an answer of 403 is no missing network');
  assert.doesNotMatch(r.text, /계속할 수 있음/);
});

test('받는 쪽이 먼저 닫혀도 list 는 오류 없이 종료 코드 0', async () => {
  const child = spawn(process.execPath, [fileURLToPath(new URL('./persona-source.mjs', import.meta.url)), 'list'], { env: { ...process.env, ...ENTRY_ENV, XDG_CONFIG_HOME: fresh() }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  child.stdout.destroy(); // long before the program writes its first line
  let err = '';
  child.stderr.setEncoding('utf8').on('data', (s) => { err += s; });
  const code = await new Promise((done) => { child.on('close', done); });
  assert.deepEqual([code, err], [0, '']);
});

/* ---------- choosing ---------- */

test('같은 시드는 같은 명단, 다른 시드는 다른 명단', async () => {
  const [a] = good.candidates;
  const again = await planned([{}, { seed: 's2' }]);
  assert.equal(again.code, 0, again.text);
  assert.equal(again.candidates[0].uuidListSha256, a.uuidListSha256);
  assert.notEqual(again.candidates[1].uuidListSha256, a.uuidListSha256);
  assert.equal(new Set(a.members.map((m) => m.uuid)).size, 30);
  for (const m of a.members) assert.deepEqual({ ...m, tier: 1 }, { uuid: PEOPLE[m.globalRow].uuid, globalRow: m.globalRow, age: PEOPLE[m.globalRow].age, sex: PEOPLE[m.globalRow].sex, occupation: PEOPLE[m.globalRow].occupation, region: PEOPLE[m.globalRow].province, tier: 1 });
});

test('직장용은 비근로자를 빼고, 소비자용은 넣음', async () => {
  const idle = /무직|전직/;
  assert.ok(good.candidates[0].members.every((m) => !idle.test(m.occupation)));
  assert.match(good.text, /비근로자 0명, /);
  const everyone = await planned([{ rule: { workforce: false } }, { rule: { workforce: false } }]);
  const [{ members }, second] = everyone.candidates;
  const count = members.filter((m) => idle.test(m.occupation)).length;
  assert.ok(count >= 7 && count <= 12, `three of ten people in the data do not work: ${count} of 30`);
  assert.match(everyone.text, new RegExp(`후보안 A: Korea 30/30명, .*비근로자 ${count}명, `));
  assert.deepEqual(second.members, members, 'the same seed gives the same people');
});

test('전체를 읽은 뒤의 부족은 데이터의 부족으로, 중간에 멈춘 부족은 일부만 조회로 구분', async () => {
  const rare = { rule: { occupations: [{ value: '약사', tier: 1 }], shortageFallback: 'none' } };
  const real = await planned([rare]);
  assert.equal(real.code, 0, real.text);
  assert.match(real.text, /전체 1920행 조회 뒤 부족/);
  assert.doesNotMatch(real.text, /일부만 조회/);
  assert.ok(real.candidates[0].shortage.every((s) => s.scannedRows === s.totalRows && s.got < s.want));

  const cut = await planned([rare], { config: real.config, hooks: { range: (n) => (n > 5 ? reply(429, '', { 'retry-after': '1' }) : null) } });
  assert.equal(cut.code, 3);
  assert.match(cut.text, /일부만 조회 1200\/1920행/);
  assert.doesNotMatch(cut.text, /조회 뒤 부족/);
  assert.deepEqual(cut.candidates[0].members, []);
  const refused = await run(fetchArgs(cut));
  assert.equal(refused.code, 1);
  assert.match(refused.text, /일부만 조회한 상태/);
  const [half] = real.candidates; // 사람은 있지만 다 읽지 않은 후보안
  writeFileSync(cut.out, JSON.stringify({ schemaVersion: 1, candidates: [{ ...half, shortage: half.shortage.map((s) => ({ ...s, scannedRows: 1200 })) }] }));
  const partial = await run(fetchArgs(cut));
  assert.ok(half.members.length > 0);
  assert.deepEqual([partial.code, /일부만 조회한 상태/.test(partial.text)], [1, true], partial.text);
  const resumed = await planned([rare], { dir: cut.dir });
  assert.equal(resumed.candidates[0].uuidListSha256, real.candidates[0].uuidListSha256);
});

test('1단계가 부족하면 전체를 읽은 뒤 2단계로 채움', async () => {
  const r = await planned([{ rule: { occupations: [{ value: '약사', tier: 1 }, { value: '간호사', tier: 2 }] } }]);
  const [c] = r.candidates;
  assert.equal(c.members.length, 30);
  assert.deepEqual(c.shortage, []);
  assert.deepEqual([...new Set(c.members.map((m) => `${m.occupation} ${m.tier}`))].sort(), ['간호사 2', '약사 1']);
});

test('같은 uuid 가 두 행에 있으면 명단을 쓰지 않음', async () => {
  const [one, two] = good.candidates[0].members;
  const r = await planned([{}], { config: good.config, hooks: { files: filesOf({ change: (p) => (p.uuid === two.uuid ? { ...p, uuid: one.uuid } : p) }) } });
  assert.equal(r.code, 1);
  assert.match(r.text, /같은 uuid 가 두 번 있음/);
  assert.equal(existsSync(r.out), false);
});

test('일치하는 사람이 없으면 종료 코드 1이고 후보안을 쓰지 않음', async () => {
  const r = await planned([{ rule: { occupations: [{ value: '우주 비행사', tier: 1 }] } }]);
  assert.equal(r.code, 1);
  assert.match(r.text, /0명\(1920\/1920행 조회\)/);
  assert.equal(existsSync(r.out), false);
});

test('아무도 못 뽑은 직업 값을 알리되, 데이터에 있는 값을 없다고 하지 않음', async () => {
  const jobs = ['간호사', '무직', '우주 비행사'].map((value) => ({ value, tier: 1 })); // 무직 is in the data, but the workplace rule leaves it out
  const r = await planned([{ rule: { occupations: jobs } }]);
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /조회한 행에서 규칙에 맞는 사람이 없던 직업 값: 무직, 우주 비행사$/m);
  assert.doesNotMatch(good.text, /직업 값:/);
});

test('뺄 직업 값이 데이터에 없으면 알리고, 있으면 알리지 않고 뺌', async () => {
  const jobsOf = (r) => new Set(r.candidates[0].members.map((m) => m.occupation));
  const wrong = await planned([{ rule: { workforce: false, excludedOccupations: ['무직자', '간호사'] } }]);
  assert.equal(wrong.code, 0, wrong.text);
  assert.match(wrong.text, /아무도 빼지 못한 excludedOccupations 값: 무직자\. /);
  assert.ok(jobsOf(wrong).has('무직') && !jobsOf(wrong).has('간호사'));
  const right = await planned([{ rule: { workforce: false, excludedOccupations: ['무직'] } }]);
  assert.doesNotMatch(right.text, /빼지 못한/);
  assert.ok(!jobsOf(right).has('무직'));
});

test('규칙에 모르는 칸이 있으면 읽기 전에 종료 코드 2', async () => {
  const r = await planned([{ rule: { excludeOccupations: ['무직'] } }], { config: good.config });
  assert.equal(r.code, 2);
  assert.match(r.text, /모르는 칸 excludeOccupations /);
  assert.equal(r.host.seen.length, 0);
  assert.equal(existsSync(r.out), false);
});

test('끝난 후보안은 다시 읽지 않고, 규칙이 바뀐 후보안만 새로 뽑음', async () => {
  const p = await planned([{}]);
  const same = await planned([{}], { dir: p.dir, config: p.config });
  assert.equal(same.host.seen.length, 0);
  assert.deepEqual(same.candidates, p.candidates);
  const changed = await planned([{ rule: { size: 25 } }], { dir: p.dir, config: p.config });
  assert.equal(changed.candidates[0].members.length, 25);
});

test('커밋을 바꾼 뒤의 plan 은 이전 커밋의 명단을 다시 쓰지 않음', async () => {
  const hooks = { info: { sha: 'a'.repeat(40) } };
  const p = await planned([{}]);
  assert.equal((await run(['use', 'Korea', '--update'], { config: p.config, hooks })).code, 0);
  const next = await planned([{}], { dir: p.dir, config: p.config, hooks });
  assert.equal(next.code, 0, next.text);
  assert.equal(next.candidates[0].sha, hooks.info.sha);
  assert.ok(next.host.counts.range > 0, 'read again');
});

/* ---------- body text ---------- */

test('본문은 고른 사람만 받고 사실, 출처, 규칙 해시와 함께 저장', async () => {
  const r = await fetched();
  assert.equal(r.code, 0, r.text);
  assert.equal(r.host.counts.rows, 30);
  const [c] = good.candidates;
  assert.deepEqual(r.panel.personas.map((p) => p.uuid), c.members.map((m) => m.uuid));
  const [p] = r.panel.personas;
  const person = PEOPLE[p.globalRow];
  assert.deepEqual(p.facts, { age: person.age, sex: person.sex, occupation: person.occupation, education: person.education_level, region: person.province });
  assert.deepEqual([p.id, p.rawRef, p.nameCheck, p.summary, p.assumptions], ['P01', 'private/P01.json', null, '', []]);
  assert.deepEqual([p.file, p.row], [PATHS[Math.floor(p.globalRow / 960)], p.globalRow % 960]);
  assert.deepEqual([r.panel.source.revision, r.panel.source.license, r.panel.excludedGroups], [SHA, 'cc-by-4.0', ['무직, 구직 중']]);
  assert.doesNotMatch(JSON.stringify(r.panel), /가상 인물/, 'the original text stays in private/');
  assert.equal(JSON.parse(readFileSync(join(r.dir, p.rawRef), 'utf8')).row.persona, person.persona);
});

test('다른 커밋(x-revision)의 답은 쓰지 않고 고정한 커밋의 파일에서 읽음', async () => {
  const r = await fetched({ hooks: { rows: (offset) => reply(200, rowsAnswer(offset, { row: { persona: '다른 판의 글' } }), { 'x-revision': 'f'.repeat(40) }) } });
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /다른 커밋을 돌려줌/);
  const { personas } = r.panel;
  for (const p of personas) assert.equal(JSON.parse(readFileSync(join(r.dir, p.rawRef), 'utf8')).row.persona, PEOPLE[p.globalRow].persona);
});

test('파일에서 읽다가 멈추면 읽은 row group 의 사람을 저장하고 이어서 함', async () => {
  const rows = () => reply(404);
  const cut = await fetched({ hooks: { rows, range: (n) => (n > 2 ? reply(403) : null) } });
  assert.equal(cut.code, 3, cut.text);
  assert.equal(cut.panel, null);
  const saved = readdirSync(join(cut.dir, 'private')).length;
  assert.ok(saved > 0 && saved < 30, `${saved} saved`);
  assert.match(cut.text, new RegExp(`본문 ${saved}/30명을 저장하고 멈춤`));
  const whole = await fetched({ hooks: { rows } });
  const next = await run(fetchArgs(cut), { hooks: { rows } });
  assert.equal(next.code, 0, next.text);
  assert.equal(next.host.counts.range, whole.host.counts.range - 2);
  assert.deepEqual(JSON.parse(readFileSync(join(cut.dir, 'panel.json'), 'utf8')), whole.panel);
});

test('본문 파일은 이 사용자만 읽을 수 있음', async (t) => {
  const asked = []; // Windows keeps no such mode, so the one asked for is looked at too
  const write = fs.writeFileSync;
  const spy = t.mock.method(fs, 'writeFileSync', (file, text, options) => {
    if (/[\\/]private[\\/]P\d+\.json\./.test(file)) asked.push(options.mode);
    return write(file, text, options);
  });
  syncBuiltinESMExports();
  let r;
  try {
    r = await fetched();
  } finally {
    spy.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(r.code, 0, r.text);
  assert.deepEqual(asked, Array(30).fill(0o600));
  if (process.platform !== 'win32') assert.equal(statSync(join(r.dir, 'private', 'P01.json')).mode & 0o777, 0o600);
});

test('잘렸거나 모양이 다른 행 응답은 쓰지 않고 파일에서 읽음', async () => {
  const target = good.candidates[0].members[0];
  const cut = rowsAnswer(target.globalRow, { top: { truncated_cells: ['persona'] }, row: { persona: '가상' } });
  for (const [answer, words] of [
    [cut, /본문이 잘려서 옴/],
    [{ rows: [{ row_idx: target.globalRow }] }, /응답에 없음/],
    [{ rows: {} }, /응답에 없음/],
    [null, /응답에 없음|JSON 이 아닌 응답/],
  ]) {
    const r = await fetched({ hooks: { rows: (offset) => (offset === target.globalRow ? reply(200, JSON.stringify(answer), { 'x-revision': SHA }) : null) } });
    assert.equal(r.code, 0, r.text);
    assert.match(r.text, words);
    assert.equal(JSON.parse(readFileSync(join(r.dir, 'private', 'P01.json'), 'utf8')).row.persona, PEOPLE[target.globalRow].persona);
  }
});

test('같은 패널을 다시 받으면 채운 칸을 지키고, 다른 패널이면 비우고 남은 본문을 지움', async () => {
  const r = await fetched();
  const file = join(r.dir, 'panel.json');
  const read = () => JSON.parse(readFileSync(file, 'utf8')).personas;
  const mine = { summary: '채운 요약', nameCheck: 'replaced', assumptions: [{ field: 'digital_literacy', value: '낮음', reason: '시험', label: '가정' }] };
  const panel = JSON.parse(readFileSync(file, 'utf8'));
  Object.assign(panel.personas[1], mine);
  writeFileSync(file, JSON.stringify(panel));
  writeFileSync(join(r.dir, 'private', 'notes.json'), '{}');
  const again = await run(fetchArgs(r));
  assert.equal(again.code, 0, again.text);
  const { summary, nameCheck, assumptions } = read()[1];
  assert.deepEqual({ summary, nameCheck, assumptions }, mine);
  assert.equal(read()[0].summary, '');

  const smaller = await planned([{ rule: { size: 6 } }], { dir: r.dir, config: good.config });
  assert.equal((await run(fetchArgs(smaller))).code, 0);
  assert.ok(read().length === 6 && read().every((p) => p.summary === '' && p.nameCheck === null && !p.assumptions.length));
  assert.deepEqual(readdirSync(join(r.dir, 'private')).sort(), ['P01.json', 'P02.json', 'P03.json', 'P04.json', 'P05.json', 'P06.json', 'notes.json']);
});

test('다른 패널을 받다가 멈추면 이전 panel.json 이 새 사람의 본문을 가리키지 않음', async () => {
  const limited = (from) => ({ rows: (offset, n) => (n >= from ? reply(429, '', { 'retry-after': '1' }) : null) });
  const r = await fetched();
  const file = join(r.dir, 'panel.json');
  const before = readFileSync(file, 'utf8');
  const other = await planned([{ seed: 's2' }], { dir: r.dir, config: good.config });
  assert.equal((await run(fetchArgs(other), { hooks: limited(1) })).code, 3);
  assert.equal(readFileSync(file, 'utf8'), before, 'no text was replaced yet, so the earlier panel still holds');
  assert.equal((await run(fetchArgs(other), { hooks: limited(11) })).code, 3);
  assert.equal(existsSync(file), false);
  const done = await run(fetchArgs(other));
  assert.equal(done.code, 0, done.text);
  for (const p of JSON.parse(readFileSync(file, 'utf8')).personas) assert.equal(JSON.parse(readFileSync(join(r.dir, p.rawRef), 'utf8')).uuid, p.uuid);

  for (const id of ['P02', 'P03']) rmSync(join(r.dir, 'private', `${id}.json`)); // the same panel keeps its panel.json while a text is saved again
  assert.equal((await run(fetchArgs(other), { hooks: limited(2) })).code, 3);
  assert.equal(existsSync(file), true);
});

test('plan 은 본문의 양과 fetch 를 몇 번 실행할지 미리 알림', async () => {
  const p = await planned([{}], { hooks: { files: filesOf({ claim: 5e6 }) } }); // about 20 MB of texts in each row group
  assert.equal(p.code, 0, p.text);
  const [, all, runs] = /본문: 행 조회가 되면 30회 요청, 안 되면 파일에서 약 ([\d.]+) MB\(한 번에 100\.00 MB 까지, fetch 실행 (\d+)번\)/.exec(p.text) ?? [];
  assert.ok(Number(all) > 100 && Number(runs) > 1, p.text);
  const again = await planned([{}], { dir: p.dir, config: p.config });
  assert.equal(again.host.seen.length, 0, 'a finished candidate is not opened again for this line');
});

test('명단과 다른 값으로 멈추면 다시 실행하라고 하지 않음', async () => {
  const target = good.candidates[0].members[0].globalRow;
  const r = await fetched({ hooks: { rows: (offset) => (offset === target ? reply(200, rowsAnswer(offset, { row: { uuid: 'x' } }), { 'x-revision': SHA }) : null) } });
  assert.equal(r.code, 1);
  assert.match(r.text, /명을 저장하고 멈춤$/m);
  assert.doesNotMatch(r.text, /이어서 함/);
});

for (const [name, change, words] of [
  ['행 번호', { top: { row_idx: 1e9 } }, /행 번호가 다름/],
  ['uuid', { row: { uuid: '0'.repeat(32) } }, /명단과 다름: uuid/],
  ['인구 열', { row: { age: 20, province: '제주' } }, /명단과 다름: .*province/],
]) {
  test(`명단과 다른 값(${name})이면 종료 코드 1이고 패널을 쓰지 않음`, async () => {
    const target = good.candidates[0].members.find((m) => m.age !== 20).globalRow;
    const r = await fetched({ hooks: { rows: (offset) => (offset === target ? reply(200, rowsAnswer(offset, change), { 'x-revision': SHA }) : null) } });
    assert.equal(r.code, 1);
    assert.match(r.text, words);
    assert.equal(r.panel, null);
  });
}

test('파일에서 읽은 행도 명단과 다르면 종료 코드 1이고 패널을 쓰지 않음', async () => {
  for (const [change, words] of [[{ uuid: '0'.repeat(32) }, /명단과 다름: uuid/], [{ region: '제주' }, /명단과 다름: province/]]) {
    const dir = fresh();
    const out = join(dir, 'panel-candidates.json');
    const data = JSON.parse(readFileSync(good.out, 'utf8'));
    const [c] = data.candidates;
    Object.assign(c.members[0], change);
    c.uuidListSha256 = uuidListSha256(c.members); // the list agrees with itself, only the file can tell
    writeFileSync(out, JSON.stringify(data));
    const r = await run(fetchArgs({ out, dir }), { hooks: { rows: () => reply(404) } });
    assert.equal(r.code, 1, r.text);
    assert.match(r.text, words);
    assert.equal(existsSync(join(dir, 'panel.json')), false);
  }
});

test('JSON 이지만 모양이 다른 파일은 메시지와 종료 코드 2', async () => {
  const dir = fresh();
  const [file, rules] = [join(dir, 'odd.json'), join(dir, 'rules.json')];
  writeFileSync(rules, JSON.stringify({ candidates: [{ id: 'A', seed: 's1', rule: RULE }] }));
  const [whole] = JSON.parse(readFileSync(good.out, 'utf8')).candidates;
  const odd = [null, {}, [], { candidates: [null] }, { candidates: [{ id: 'A' }] },
    ...['rule', 'members', 'shortage'].map((k) => ({ candidates: [{ ...whole, [k]: undefined }] })),
    { candidates: [{ ...whole, members: [null] }] }, { candidates: [{ ...whole, shortage: [null] }] }, { candidates: [{ ...whole, sha: 'main' }] }];
  for (const value of odd) {
    writeFileSync(file, JSON.stringify(value));
    for (const argv of [['plan', '--rules', file, '--out', join(dir, 'new.json')], ['plan', '--rules', rules, '--out', file], ['fetch', '--candidates', file, '--id', 'A', '--out', dir]]) {
      if (argv[2] === file && argv[0] === 'plan' && value?.candidates?.[0]?.rule) continue; // a whole rule: nothing odd for plan
      const r = await run(argv, { config: good.config });
      assert.equal(r.code, 2, `${argv[0]} ${argv[1]} ${argv[2] === file} ${JSON.stringify(value).slice(0, 60)}: ${r.text}`);
      assert.match(r.text, /persona-source: ./);
    }
  }
  writeFileSync(file, JSON.stringify({ candidates: [{ ...whole, rule: { country: 'Korea' } }] }));
  const thin = await run(['fetch', '--candidates', file, '--id', 'A', '--out', dir]);
  assert.equal(thin.code, 2, thin.text);
});

test('JSON 이지만 모양이 다른 응답은 메시지와 종료 코드 3', async () => {
  for (const body of ['null', '3', '{}']) {
    const client = createClient({ fetchImpl: async () => reply(200, body), sleep: async () => {} });
    await assert.rejects(openDataset(client, { dataset: DATASET, sha: SHA, files: 'x', split: 'train' }), { code: 'http' }, body);
  }
  const r = await run(['use', 'Korea'], { client: countingClient({ fetchImpl: async () => reply(200, 'null'), sleep: async () => {} }) });
  assert.equal(r.code, 3, r.text);
});

test('명단을 고친 후보안은 거부', async () => {
  const dir = fresh();
  const out = join(dir, 'panel-candidates.json');
  const data = JSON.parse(readFileSync(good.out, 'utf8'));
  data.candidates[0].members.reverse();
  writeFileSync(out, JSON.stringify(data));
  const r = await run(fetchArgs({ out, dir }));
  assert.equal(r.code, 1);
  assert.match(r.text, /기록된 해시와 다름/);
});

test('명단을 고친 뒤 plan 을 다시 실행하면 고친 명단을 받아들이지 않고 새로 뽑음', async () => {
  const p = await planned([{}]);
  const data = JSON.parse(readFileSync(p.out, 'utf8'));
  const globalRow = PEOPLE.findIndex((x) => x.occupation === '무직');
  const { uuid, age, sex, occupation, province: region } = PEOPLE[globalRow];
  data.candidates[0].members[0] = { uuid, globalRow, age, sex, occupation, region, tier: 1 };
  writeFileSync(p.out, JSON.stringify(data));
  const again = await planned([{}], { dir: p.dir, config: p.config });
  assert.equal(again.code, 0, again.text);
  assert.deepEqual(again.candidates, p.candidates);
});

/* ---------- checking an edition, settings, arguments ---------- */

test('use 는 고정한 커밋, 열, 압축 방식을 저장하고 두 번째 실행도 같은 결과', async () => {
  const r = await run(['use', 'korea']);
  assert.equal(r.code, 0, r.text);
  const saved = readSource({ env: { XDG_CONFIG_HOME: r.config } });
  assert.deepEqual([saved.defaultCountry, saved.editions.Korea.sha, saved.editions.Korea.codec, saved.editions.Korea.columns.region], ['Korea', SHA, 'SNAPPY', 'province']);
  assert.deepEqual(Object.keys(saved.editions.Korea).sort(), ['codec', 'columns', 'dataset', 'license', 'origin', 'sha', 'split', 'verifiedAt']); // the agreed fields only
  assert.match(saved.editions.Korea.verifiedAt, /^\d{4}-\d\d-\d\dT/);
  assert.equal((await run(['use', 'Korea'], { config: r.config })).code, 0);
  const listed = await run(['list'], { config: r.config });
  assert.match(listed.text, /Korea \(한국, ko\): 기본, 확인함 ada0f5b/);
});

test('분할마다 그 분할의 성별 값으로 뽑고, 등록표와 다르면 0명이 아니라 다르다고 알림', async () => {
  const words = { 여자: 'Frau', 남자: 'Mann' };
  const hooks = { files: filesOf({ change: (p) => ({ ...p, sex: words[p.sex] }) }) };
  const registryWith = (translated) => ({ ...REGISTRY, editions: { Korea: { ...REGISTRY.editions.Korea, files: '^data/train-', splits: ['train', 'translated'], sexesBySplit: { translated } } } });
  const registry = registryWith(['Frau', 'Mann']);
  const used = await run(['use', 'Korea', '--split', 'translated'], { hooks, registry });
  assert.equal(used.code, 0, used.text);
  const rule = { split: 'translated' };
  const p = await planned([{ rule }], { hooks, registry, config: used.config });
  assert.deepEqual([...new Set(p.candidates[0].members.map((m) => m.sex))].sort(), ['Frau', 'Mann']);
  assert.equal((await run(fetchArgs(p), { registry, hooks: { ...hooks, rows: (offset) => reply(200, rowsAnswer(offset, { row: { sex: words[PEOPLE[offset].sex] } }), { 'x-revision': SHA }) } })).code, 0);

  for (const wrong of [['여자', '남자'], ['Frau', '남자']]) { // both words wrong, and one of them
    const r = await run(['use', 'Korea', '--split', 'translated'], { hooks, registry: registryWith(wrong) });
    assert.equal(r.code, 1);
    assert.match(r.text, new RegExp(`성별 값이 등록표와 다름: ${wrong.join(', ')} -> `));
    assert.doesNotMatch(r.text, /0명|부족/);
  }
});

test('같은 시드로 두 번 읽은 명단이 다르면 저장하지 않음', async () => {
  const changed = filesOf({ change: (p) => ({ ...p, uuid: `${p.uuid.slice(0, -1)}-` }) });
  const r = await run(['use', 'Korea'], { hooks: { files: (opened) => (opened === 2 ? changed : FILES) } });
  assert.equal(r.code, 1);
  assert.match(r.text, /같은 시드의 명단이 다름/);
  assert.deepEqual(readSource({ env: { XDG_CONFIG_HOME: r.config } }).editions, {});
});

test('use 두 개를 함께 실행해도 두 국가가 모두 저장됨', async () => {
  const { Korea } = REGISTRY.editions;
  const registry = { ...REGISTRY, editions: { Korea, Twin: Korea } };
  const config = fresh();
  const both = await Promise.all(['Korea', 'Twin'].map((c) => run(['use', c], { config, registry })));
  for (const r of both) assert.equal(r.code, 0, r.text);
  assert.deepEqual(Object.keys(readSource({ env: { XDG_CONFIG_HOME: config } }).editions).sort(), ['Korea', 'Twin']);
});

test('라이선스, 접근 제한, 없는 열은 등록표와 다르다고 알리고 저장하지 않음', async () => {
  const noColumn = parquet([PEOPLE.slice(0, 50).map(({ occupation, ...p }) => p)]);
  for (const [hooks, words] of [
    [{ info: { cardData: { license: 'cc-by-nc-4.0' } } }, /라이선스 cc-by-4\.0 -> cc-by-nc-4\.0/],
    [{ info: { gated: 'auto' } }, /접근 제한이 생김/],
    [{ files: [noColumn, noColumn] }, /없는 열: occupation/],
  ]) {
    const r = await run(['use', 'Korea'], { hooks });
    assert.equal(r.code, 1);
    assert.match(r.text, words);
    assert.deepEqual(readSource({ env: { XDG_CONFIG_HOME: r.config } }).editions, {});
  }
});

test('새 커밋은 알리기만 하고 --update 때만 바꿈', async () => {
  const next = 'a'.repeat(40);
  const kept = await run(['use', 'Korea'], { hooks: { info: { sha: next } } });
  assert.match(kept.text, new RegExp(`새 커밋 ${next}`));
  assert.equal(readSource({ env: { XDG_CONFIG_HOME: kept.config } }).editions.Korea.sha, SHA);
  const moved = await run(['use', 'Korea', '--update'], { config: kept.config, hooks: { info: { sha: next } } });
  assert.equal(moved.code, 0, moved.text);
  assert.equal(readSource({ env: { XDG_CONFIG_HOME: kept.config } }).editions.Korea.sha, next);
});

test('use 중의 요청 제한은 사람 부족이 아니라 종료 코드 3', async () => {
  const r = await run(['use', 'Korea'], { hooks: { range: (n) => (n > 2 ? reply(429, '', { 'retry-after': '1' }) : null) } });
  assert.equal(r.code, 3, r.text);
  assert.match(r.text, /요청 제한\(429\)/);
  assert.doesNotMatch(r.text, /채우지 못함/);
});

test('설정 폴더에 쓸 수 없으면 실행 폴더에 저장하고, 실행 폴더도 없으면 종료 코드 2', async () => {
  const blocked = join(fresh(), 'a-file');
  writeFileSync(blocked, '');
  const none = await run(['use', 'Korea'], { config: blocked });
  assert.equal(none.code, 2);
  const folder = fresh();
  const r = await run(['use', 'Korea', '--run', folder], { config: blocked });
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /실행 폴더에 저장/);
  assert.equal(readSource({ env: { XDG_CONFIG_HOME: blocked }, run: folder }).editions.Korea.sha, SHA);
});

test('실행 폴더에 저장했던 커밋이 나중에 설정 폴더에 저장한 커밋을 가리지 않음', async () => {
  const [config, folder, next] = [join(fresh(), 'config'), fresh(), 'a'.repeat(40)];
  writeFileSync(config, '');
  assert.equal((await run(['use', 'Korea', '--run', folder], { config })).code, 0);
  rmSync(config);
  mkdirSync(config);
  const moved = await run(['use', 'Korea', '--update', '--run', folder], { config, hooks: { info: { sha: next } } });
  assert.equal(moved.code, 0, moved.text);
  assert.equal(readSource({ env: { XDG_CONFIG_HOME: config }, run: folder }).editions.Korea.sha, next);
});

test('verify 는 같은 시드와 다른 시드, 본문 한 행을 확인', async () => {
  const r = await run(['verify']);
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /같은 시드 2회 같음[\s\S]*다른 시드는 다름[\s\S]*본문 1행 조회와 대조 일치/);
  const wrong = await run(['verify'], { hooks: { rows: (offset) => reply(200, rowsAnswer(offset, { row: { uuid: 'x' } }), { 'x-revision': SHA }) } });
  assert.equal(wrong.code, 1);
  const closed = await run(['verify'], { config: r.config, hooks: { info: { gated: 'auto' } } }); // closed after `use`
  assert.equal(closed.code, 1);
  assert.match(closed.text, /접근 제한이 생김/);
});

test('다른 시드로도 같은 사람들뿐이면 verify 가 실패', async () => {
  const cells = {}; // five people for each age band and sex, the rest too old: every seed gives these 30, in another order
  const change = (p) => {
    const key = `${[34, 49, 64].findIndex((to) => p.age <= to)} ${p.sex}`;
    const wanted = p.age >= 20 && p.age <= 64 && (cells[key] ?? 0) < 5;
    if (wanted) cells[key] = (cells[key] ?? 0) + 1;
    return wanted ? p : { ...p, age: 80 };
  };
  const r = await run(['verify'], { hooks: { files: filesOf({ change }) } });
  assert.equal(r.code, 1, r.text);
  assert.match(r.text, /같은 시드 2회 같음[\s\S]*다른 시드인데 같은 사람들임/);
});

test('occupations 는 있는 값과 인원만 보이고 비근로자를 표시', async () => {
  const r = await run(['occupations', 'Korea', '--find', '경리']);
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /^\d+\t경리 사무원$/m);
  assert.match(r.text, /^\d+\t전직 경리 사무원, 현재 구직중\t비근로자$/m);
  assert.doesNotMatch(r.text, /간호사/);
});

test('occupations 는 일부 행만 조회했을 때만 그렇다고 먼저 알림', async () => {
  const part = await run(['occupations', 'Korea']);
  assert.match(part.text, /일부 행만 조회한 목록.*\nKorea: 960\/1920행 조회/);
  const { Korea } = REGISTRY.editions;
  const registry = { ...REGISTRY, editions: { ...REGISTRY.editions, Korea: { ...Korea, files: '^data/{split}-00000-of-00002\\.parquet$' } } };
  const all = await run(['occupations', 'Korea'], { registry });
  assert.equal(all.code, 0, all.text);
  assert.match(all.text, /Korea: 960\/960행 조회/);
  assert.doesNotMatch(all.text, /일부 행만/);
});

test('--help 는 네트워크를 쓰지 않고 한글 사용법을 보이고 종료 코드 0', async () => {
  for (const [argv, words] of [[['--help'], /occupations: 실제로 있는 직업 값/], [['occupations', '--help'], /^사용법: node persona-source\.mjs occupations <국가> \[--find <글>\] \[--out <파일>\]\n/], [['plan', '-h'], /--rules <파일> --out <파일>/]]) {
    const r = await run(argv);
    assert.equal(r.code, 0, argv.join(' '));
    assert.match(r.text, words);
    assert.equal(r.host.seen.length, 0);
  }
  const wrong = await run(['occupations', 'Korea', '--nope']);
  assert.equal(wrong.code, 2);
  assert.match(wrong.text, /모르는 인자 --nope\n사용법: .* occupations <국가>/);
  assert.doesNotMatch(wrong.text, /Unknown option/);
});

test('모르는 명령, 인자, 국가와 빠진 인자는 메시지와 종료 코드 2', async () => {
  for (const argv of [[], ['nope'], ['--nope'], ['list', '--nope'], ['list', 'extra'], ['use'], ['use', 'Atlantis'], ['use', 'Korea', '--split', 'hi'], ['plan', '--out', 'x.json'], ['fetch', '--id', 'A'], ['constructor']]) {
    const r = await run(argv);
    assert.equal(r.code, 2, argv.join(' '));
    assert.match(r.text, /persona-source: ./, argv.join(' '));
  }
});

test('동봉 코드가 다르거나 인증서 검증을 껐거나 옛 Node 에 프록시가 있으면 실행하지 않음', async () => {
  const vendor = await run(['doctor'], { vendorOk: () => false });
  assert.equal(vendor.code, 3);
  const off = await run(['doctor'], { env: { NODE_TLS_REJECT_UNAUTHORIZED: '0' } });
  assert.equal(off.code, 2);
  const proxy = await run(['doctor'], { env: { HTTPS_PROXY: 'http://127.0.0.1:9' }, nodeVersion: '22.4.0' });
  assert.equal(proxy.code, 3);
  assert.match(proxy.text, /22\.21 이상/);
  for (const r of [vendor, off, proxy]) assert.equal(r.host.seen.length, 0);
});

test('Node 22 미만과 브라우저 없음은 실패로, 확인하지 못한 브라우저는 확인 못 함으로 보고', async () => {
  const old = await run(['doctor'], { nodeVersion: '20.18.0', loadDriver: async () => ({ findBrowser: () => null }) });
  assert.equal(old.code, 1);
  assert.match(old.text, /실패: Node 22 이상 필요[\s\S]*실패: 브라우저 없음/);
  const unknown = await run(['doctor'], { loadDriver: async () => null });
  assert.equal(unknown.code, 0);
  assert.match(unknown.text, /확인 못 함: 브라우저/);
});

test('한글 글꼴이 없으면 설치 명령을 알리고, 알 수 없으면 확인 못 함으로 보고. 둘 다 자료 준비를 막지 않음', async () => {
  const none = await run(['doctor'], { hasHangulFont: () => false });
  assert.equal(none.code, 0, none.text);
  assert.match(none.text, /알림: 한글 글꼴 없음.*dnf install -y google-noto-sans-cjk-ttc-fonts.*apt-get install -y fonts-noto-cjk/);
  assert.match((await run(['doctor'], { hasHangulFont: () => null })).text, /확인 못 함: 한글 글꼴/);
  assert.doesNotMatch((await run(['doctor'])).text, /글꼴/);
});
