// 원천에서 끝까지 읽어 보는 확인 7가지. 시험(local-server.test.mjs)은 가짜 서버로 늘 돌리고, scripts/persona-live-check.mjs 는 실제 서버로 돌린다.
// 실제 서버에서 받은 인물은 임시 폴더(root)에만 두고 부르는 쪽이 지운다.
//   확인마다 받는 것: { root, env, results }. env 의 HF_ENDPOINT 와 PERSONA_SOURCE_ROWS_ENDPOINT 가 원천 주소를 정한다.
import { strict as assert } from 'node:assert';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import zlib from 'node:zlib';

import { countingClient, main } from '../../skills/setup-persona-feedback/scripts/lib/commands.mjs';
import { createClient, openDataset, readGroup } from '../../skills/setup-persona-feedback/scripts/lib/hf-parquet.mjs';
import { fetchRow } from '../../skills/setup-persona-feedback/scripts/lib/hf-rows.mjs';
import { endpoints } from '../../skills/setup-persona-feedback/scripts/lib/net-env.mjs';
import { configFile, getEdition, loadRegistry, withSplit } from '../../skills/setup-persona-feedback/scripts/lib/registry.mjs';
import { uuidListSha256 } from '../../skills/setup-persona-feedback/scripts/lib/sampler.mjs';
import { runCli, startProxy } from './persona-hub.mjs';

const registry = loadRegistry();
const OLDER_KOREA = 'd0a9272116a2ebf139b964ca72b8b8f604616689'; // 등록표의 커밋과 데이터 파일이 같고 README 만 다름

export async function run({ env }, argv, more = {}) {
  const lines = [];
  const client = countingClient();
  const started = Date.now();
  const say = (l) => lines.push(l);
  const code = await main(argv, { client, env, out: say, err: say, ...more });
  return { code, text: lines.join('\n'), stats: { ...client.stats, seconds: (Date.now() - started) / 1000 } };
}

/** 패널 하나를 뽑고(따로 정하지 않으면 30명) 본문을 읽는다. */
export async function panel(ctx, name, rule) {
  const dir = join(ctx.root, name);
  const out = join(dir, 'panel-candidates.json');
  const rules = join(ctx.root, `${name}-rules.json`);
  writeFileSync(rules, JSON.stringify({ candidates: [{ id: 'A', recommended: true, seed: 'live-1', rule: { audience: name, bands: [[20, 34], [35, 49], [50, 64]], size: 30, ...rule } }] }));
  const planned = await run(ctx, ['plan', '--rules', rules, '--out', out]);
  assert.equal(planned.code, 0, planned.text);
  const fetchArgs = ['fetch', '--candidates', out, '--id', 'A', '--out', dir];
  let read = await run(ctx, fetchArgs);
  for (let i = 0; i < 9 && /상한 .* 까지 받고 멈춤/.test(read.text); i++) read = await run(ctx, fetchArgs); // 한 번에 받는 양을 넘으면 이어받음
  assert.equal(read.code, 0, read.text);
  const { personas, shortage } = JSON.parse(readFileSync(join(dir, 'panel.json'), 'utf8'));
  assert.equal(new Set(personas.map((p) => p.uuid)).size, rule.size ?? 30);
  assert.deepEqual(shortage, []);
  return { personas, text: read.text, kept: { people: personas.length, uuidListSha256: uuidListSha256(personas), plan: planned.stats, fetch: read.stats } };
}

async function koreaSeeds(ctx) {
  const used = await run(ctx, ['use', 'Korea', '--source', 'network']); // 묶음으로 넘어가면 원천을 확인한 것이 아님
  assert.equal(used.code, 0, used.text);
  const r = await run(ctx, ['verify', 'Korea']);
  assert.equal(r.code, 0, r.text);
  const hashes = [...r.text.matchAll(/명단 해시 ([0-9a-f]{64})/g)].map((m) => m[1]);
  assert.equal(new Set(hashes).size, 2);
  ctx.results.koreaSeeds = { sameSeedTwice: hashes[0], otherSeed: hashes[1], use: used.stats, verify: r.stats };
}

async function rareJobs(ctx) {
  ctx.results.rareJobs = {};
  for (const [name, value] of [['pharmacist', '약사'], ['web-programmer', '웹 프로그래머']]) {
    const { personas, kept } = await panel(ctx, name, { country: 'Korea', workforce: true, occupations: [{ value, tier: 1 }] });
    assert.ok(personas.every((p) => p.facts.occupation === value && p.facts.age >= 20));
    ctx.results.rareJobs[name] = kept;
  }
}

// 한 국가판: 분할마다 성별 값이 등록표와 같고, 파일의 한 행과 행 조회의 답이 같음
async function oneEdition(country, { hub, rows }) {
  const edition = getEdition(registry, country);
  const client = createClient();
  const data = await openDataset(client, { ...edition, hub });
  const shard = data.shards.at(-1);
  const { uuid, sex, age, occupation, region } = edition.columns;
  const [r] = await readGroup(shard, 0, [uuid, sex, age, occupation, region]);
  for (const split of edition.splits) {
    const { sexes } = withSplit(edition, split);
    const { shards } = split === edition.split ? data : await openDataset(client, { ...edition, hub, split });
    const seen = new Set((await readGroup(shards.at(-1), 0, [sex])).map((x) => x[sex]));
    assert.deepEqual([...seen].sort(), [...sexes, ...(country === 'Spain' ? ['Other'] : [])].sort(), `${country} ${split}`);
  }
  const member = { globalRow: shard.firstRow, uuid: r[uuid], sex: r[sex], age: Number(r[age]), occupation: r[occupation], region: r[region] };
  const row = await fetchRow(client, { edition, sha: edition.sha, rows }, member);
  assert.ok(edition.text.every((c) => c in row), country);
  return { splitsChecked: edition.splits.length, totalRows: data.totalRows, files: data.shards.length, globalRow: member.globalRow, uuidSha256: uuidListSha256([member]), ...client.stats };
}

async function everyEdition(ctx) {
  const hosts = endpoints(ctx.env);
  const done = ctx.results.editions = {};
  for (const country of Object.keys(registry.editions)) {
    if (registry.editions[country].codec === 'ZSTD' && !zlib.zstdDecompressSync) continue;
    done[country] = await oneEdition(country, hosts);
  }
  assert.equal(Object.keys(done).filter((c) => !registry.editions[c].optional).length, zlib.zstdDecompressSync ? 13 : 12);
}

async function otherSplits(ctx) {
  ctx.results.otherSplits = {};
  for (const country of ['India', 'Belgium']) {
    const { split: usual, splits } = registry.editions[country];
    for (const split of splits.filter((s) => s !== usual)) {
      const r = await run(ctx, ['use', country, '--split', split]);
      assert.equal(r.code, 0, r.text);
      ctx.results.otherSplits[split] = { uuidListSha256: /명단 해시 ([0-9a-f]{64})/.exec(r.text)[1], ...r.stats };
    }
  }
}

async function germany(ctx) {
  const { kept } = await panel(ctx, 'germany', { country: 'Germany', workforce: true, excludedOccupations: ['Nicht zutreffend'] });
  ctx.results.Germany = kept;
}

// 행 조회는 가장 새 커밋으로만 답하므로, 옛 커밋에 고정한 패널은 그 커밋의 파일에서 읽어야 함
async function olderCommit(ctx) {
  const source = configFile(ctx.env);
  const shaNow = () => JSON.parse(readFileSync(source, 'utf8')).editions.Korea.sha;
  assert.equal((await run(ctx, ['use', 'Korea', '--update'])).code, 0);
  const newest = shaNow();
  const older = registry.editions.Korea.sha === newest ? OLDER_KOREA : registry.editions.Korea.sha;
  const rule = { country: 'Korea', workforce: false, size: 2, bands: [[20, 64]] };
  const texts = (name) => ['P01', 'P02'].map((id) => JSON.parse(readFileSync(join(ctx.root, name, 'private', `${id}.json`), 'utf8')).row);
  const fromRows = await panel(ctx, 'newest', rule);

  writeFileSync(source, readFileSync(source, 'utf8').replaceAll(newest, older));
  const fromFiles = await panel(ctx, 'older', rule);
  assert.doesNotMatch(fromRows.text, /파일에서 읽음/);
  assert.match(fromFiles.text, /고정 [0-9a-f]{40}\).*남은 2명은 고정한 커밋의 파일에서 읽음/);
  assert.deepEqual(texts('older'), texts('newest'));
  const kept = await run(ctx, ['use', 'Korea']);
  assert.match(kept.text, new RegExp(`새 커밋 ${newest}`));
  assert.equal(shaNow(), older);
  assert.equal((await run(ctx, ['use', 'Korea', '--update'])).code, 0);
  assert.equal(shaNow(), newest);
  ctx.results.olderCommit = { fromRows: fromRows.kept, fromFiles: fromFiles.kept };
}

async function throughProxy(ctx) {
  const proxy = await startProxy('pass');
  try {
    const r = await runCli(['doctor'], { ...ctx.env, HTTPS_PROXY: proxy.url, HTTP_PROXY: proxy.url });
    const { hub, rows } = endpoints(ctx.env);
    for (const name of [new URL(hub).host, '파일 이동 주소', new URL(rows).host]) assert.ok(r.out.includes(`정상: ${name}\n`), r.text);
    assert.ok(proxy.asked.length >= 1, r.text); // 같은 주소로 가는 요청은 터널 하나를 함께 쓸 수 있음
    ctx.results.proxy = { tunnels: proxy.asked.length };
  } finally {
    await proxy.close();
  }
}

export const CHECKS = [
  ['한국: 같은 시드 2회 같은 명단, 다른 시드는 다른 명단', koreaSeeds],
  ['드문 직업, 한국 약사와 웹 프로그래머 각 30명', rareJobs],
  ['등록표의 국가판마다 한 행을 읽고 두 원천이 일치', everyEdition],
  ['언어가 다른 분할에서도 30명을 뽑음', otherSplits],
  ['독일 30명', germany],
  ['옛 커밋에 고정하면 파일에서 같은 본문을 읽고, use --update 만 새 커밋으로 옮김', olderCommit],
  ['로컬 프록시를 거쳐 세 원천에 닿음', throughProxy],
];
