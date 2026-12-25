// 국가판을 확인하고 원천을 정한다: use, verify 와, 다른 명령이 쓰는 editionFor, sample.
import { bundleFiles, findBundle, readBundle } from './bundle.mjs';
import { SourceError } from './hf-parquet.mjs';
import { CERTIFICATE_HELP, openGate, trySystemCertificates } from './net-env.mjs';
import { getEdition, readJson, readSource, sameOrigin, saveRunEdition, saveSource, savedEdition, withSplit } from './registry.mjs';
import { canonicalJson, choose, isFilled, shortageText, tierOf, uuidListSha256 } from './sampler.mjs';
import { nameOf, openSource, usesNetwork, withBundle } from './source.mjs';

const STOPPED = new Set(['network', 'http', 'rate-limited']); // what is already read is kept, then the run ends
// 네트워크나 묶음 하나를 쓸 수 없다는 뜻이라 다음 원천으로 넘어간다. 데이터셋이 등록표와 다른 것(drift)은 넘어가지 않고 알린다.
const NEXT = new Set([...STOPPED, 'certificate', 'unchecked', 'node', 'bundle']);
const TEST_RULE = { workforce: false, occupations: [], excludedOccupations: [], bands: [[20, 34], [35, 49], [50, 64]], size: 30, quota: 'equal', shortageFallback: 'none' };
export const EXPORT_HELP = '네트워크 되는 PC 에서 export 로 묶음을 만들어 옮긴 뒤 import <파일> 로 등록';

export const goesOn = (e) => STOPPED.has(e.code) || e.code === 'budget'; // anything else would stop at the same place again

/* ---------- the hub ---------- */

export async function hubInfo(ctx, edition, sha, options) {
  const { data } = await ctx.client.json(`${ctx.hosts.hub}/api/datasets/${edition.dataset}${sha ? `/revision/${sha}` : ''}`, options);
  return { sha: data.sha, license: data.cardData?.license, closed: Boolean(data.gated || data.disabled) };
}

export function checkHub(edition, info) {
  const out = [];
  if (info.license !== edition.license) out.push(`라이선스 ${edition.license} -> ${info.license}`);
  if (info.closed) out.push('접근 제한이 생김');
  if (out.length) throw new SourceError('drift', `${edition.dataset} 이 등록표와 다름: ${out.join(', ')}`);
}

/* ---------- choosing people ---------- */

// Without this, a sex written in other words would look like a shortage of people.
export function checkSexes(edition, seen) {
  if (edition.sexes.every((s) => seen.has(s))) return;
  throw new SourceError('drift', `${edition.country} ${edition.split} 의 성별 값이 등록표와 다름: ${edition.sexes.join(', ')} -> ${[...seen].join(', ')}`);
}

const sexesOf = (step) => new Set(step.map((p) => p.sex));

/** The people of the rule, read step by step until the first tier fills every cell, or to the end. */
async function gather(source, edition, rule, seed) {
  const got = { people: [], values: new Set(), scannedRows: 0 }; // values: every occupation read, also of people the rule leaves out
  try {
    for await (const step of source.people(seed)) {
      if (usesNetwork(edition)) checkSexes(edition, sexesOf(step)); // a bundle may lack a sex: export has checked the words
      got.scannedRows += step.length;
      for (const p of step) {
        got.values.add(p.occupation);
        const tier = tierOf(p, rule, edition);
        if (tier) got.people.push({ ...p, tier });
      }
      if (isFilled(got.people, rule, edition)) break;
    }
  } catch (e) {
    if (!STOPPED.has(e.code)) throw e;
    got.stopped = e;
  }
  return got;
}

function nobody({ scope }, edition, rule, scannedRows) {
  const help = scope.kind === 'network' ? '' : `. 묶음에 없는 대상이면 네트워크 되는 PC 에서 export --rule <규칙 파일> --out <파일> 로 이 대상의 묶음을 만들어 옮길 것`;
  return new SourceError('empty', `규칙에 맞는 사람이 0명(${scannedRows}/${scope.sourceRows}행 조회). occupations 명령으로 있는 값을 확인할 것${help}`);
}

export async function sample(source, edition, rule, seed) {
  const { people, values, scannedRows, stopped } = await gather(source, edition, rule, seed);
  const { sourceRows, totalRows } = source.scope;
  const { members, shortage } = choose(people, { rule, edition, seed, scannedRows, sourceRows, totalRows });
  if (stopped) return { members: [], shortage, stopped };
  if (!members.length) throw nobody(source, edition, rule, scannedRows);
  await source.addUuids(members);
  if (new Set(members.map((m) => m.uuid)).size !== members.length) throw new SourceError('mismatch', '명단에 같은 uuid 가 두 번 있음');
  return {
    members: members.map(({ uuid, globalRow, age, sex, occupation, region, tier }) => ({ uuid, globalRow, age, sex, occupation, region, tier })),
    shortage,
    matched: people.filter((p) => edition.sexes.includes(p.sex)).length,
    unseen: rule.occupations.map((o) => o.value).filter((v) => !people.some((p) => p.occupation === v)),
    notExcluded: rule.excludedOccupations.filter((v) => !values.has(v)),
  };
}

/* ---------- the test panels ---------- */

const rulesOf = ({ bundle }) => (bundle?.rules.length ? bundle.rules : [TEST_RULE]);

// Two test panels, each from its own reading of the data.
async function repeatable(ctx, edition, rule, seed) {
  const runs = [];
  for (let i = 0; i < 2; i++) {
    const source = await openSource(ctx, edition, rule);
    if (!i) source.check();
    const { stopped, ...got } = await sample(source, edition, rule, seed);
    if (stopped) throw stopped;
    if (got.shortage.length && usesNetwork(edition)) throw new SourceError('drift', `시험 추출이 ${rule.size}명을 채우지 못함: ${got.shortage.map(shortageText).join('; ')}`);
    runs.push({ ...got, hash: uuidListSha256(got.members), source, rule });
  }
  if (runs[0].hash !== runs[1].hash) throw new SourceError('drift', `같은 시드의 명단이 다름: ${runs[0].hash}, ${runs[1].hash}`);
  return runs[1];
}

/** 규칙 묶음은 담은 규칙마다, 나머지는 시험 규칙 하나로 두 번 뽑는다. 묶음의 부족은 오류가 아니라 기록이다. */
async function testPanels(ctx, edition, seed) {
  const out = [];
  for (const rule of rulesOf(edition)) out.push(await repeatable(ctx, edition, rule, seed));
  return out;
}

function tellPanels(ctx, panels) {
  for (const { rule, members, shortage, hash } of panels) {
    ctx.out(`시험 추출 2회 같음: ${rule.audience ? `${rule.audience}, ` : ''}${members.length}명, 명단 해시 ${hash}`);
    if (shortage.length) ctx.out(`  묶음에 모자란 칸: ${shortage.map(shortageText).join('; ')}`);
  }
}

/* ---------- use ---------- */

async function byNetwork(ctx, known, { split, update, quick }, saved) {
  openGate(ctx);
  const latest = await hubInfo(ctx, known, undefined, { quick });
  const pinned = saved?.origin.kind === 'network' ? saved.sha : known.sha;
  const edition = { ...withSplit(known, split ?? saved?.split), sha: update ? latest.sha : pinned, origin: { kind: 'network', bundleSha256: null } };
  checkHub(edition, await hubInfo(ctx, edition, edition.sha));
  const panels = await testPanels(ctx, edition, 'use');
  return { edition: { ...edition, origin: panels[0].source.scope }, panels, latest: latest.sha };
}

async function byBundle(ctx, bundle) {
  return { edition: bundle.edition, panels: await testPanels(ctx, bundle.edition, 'use') };
}

const fits = (bundle, known, split) => bundle.country === known.country && (!split || bundle.split === split);

function bundleFor(ctx, known, { split, source, run, makeDefault }) {
  const bundle = findBundle(ctx, source);
  if (!bundle) throw new SourceError('usage', `--source 에 준 묶음이 없음: ${source}. 번호는 list 에 나옴`);
  if (!fits(bundle, known, split)) throw new SourceError('usage', `묶음 ${bundle.id} 는 ${bundle.country} ${bundle.split} 의 묶음임`);
  if (bundle.rules.length && (!run || makeDefault)) throw new SourceError('usage', `묶음 ${bundle.id} 는 정한 대상만 담은 규칙 묶음이라 실행 하나에만 씀. --run <실행 폴더> 를 주고 --default 는 뺄 것`);
  return bundle;
}

/** 저장한 원천, 등록한 국가 묶음, 네트워크, 동봉 묶음 순. 규칙 묶음은 이미 고른 실행에서만 나온다. */
function choicesOf(ctx, known, options, saved) {
  const network = { name: '네트워크', open: () => byNetwork(ctx, known, { ...options, quick: true }, saved) };
  const country = (kind) => bundleFiles(ctx).filter((f) => f.kind === kind && f.country === known.country).map((f) => ({
    name: `${kind === 'attached' ? `동봉 ${known.name}판` : '등록한'} 묶음${f.id ? ` ${f.id}` : ''}`,
    open() {
      const bundle = readBundle(ctx, f.file, f.kind);
      return bundle.rules.length || !fits(bundle, known, options.split) ? null : byBundle(ctx, bundle);
    },
  }));
  const first = !saved || (options.split && options.split !== saved.split) ? [] : [usesNetwork(saved) ? network
    : { name: nameOf(saved.origin, known), open: () => byBundle(ctx, withBundle(ctx, { ...withSplit(known, saved.split), sha: saved.sha, origin: saved.origin }).bundle) }];
  return [...first, ...country('import'), ...(first.includes(network) ? [] : [network]), ...country('attached')];
}

const sandboxed = (ctx) => ctx.env.CODEX_SANDBOX_NETWORK_DISABLED === '1';
function whyNot(ctx, name, e) {
  if (e.code === 'certificate') return `${name} 쓰지 않음: ${e.message}. ${CERTIFICATE_HELP}`;
  return `${name} 쓰지 않음: ${e.message}${name === '네트워크' && sandboxed(ctx) ? '. Codex sandbox 가 네트워크를 막음(오프라인이 아님)' : ''}`;
}

async function firstUsable(ctx, known, options, saved) {
  const notes = [];
  const errors = [];
  for (const { name, open } of choicesOf(ctx, known, options, saved)) {
    try {
      const got = await open();
      if (got) return { ...got, notes };
    } catch (e) {
      trySystemCertificates(ctx, e);
      if (!NEXT.has(e.code)) throw e;
      notes.push(whyNot(ctx, name, e));
      errors.push(e);
    }
  }
  const main = errors.find((e) => e.code !== 'bundle') ?? errors.at(-1); // report() of commands.mjs tells this one
  for (const line of notes.filter((_, i) => errors[i] !== main)) ctx.out(line);
  throw Object.assign(main, { help: `쓸 수 있는 원천이 없음. ${EXPORT_HELP}` });
}

function pickSource(ctx, known, options, saved) {
  if (options.split) withSplit(known, options.split); // 없는 분할은 어느 원천도 열기 전에 알림
  if (options.source === 'network' || options.update) return byNetwork(ctx, known, options, saved);
  if (options.source) return byBundle(ctx, bundleFor(ctx, known, { ...options, run: ctx.run }));
  return firstUsable(ctx, known, options, saved);
}

const recordOf = ({ dataset, sha, license, split, columns, codec, origin }) => ({ dataset, sha, verifiedAt: new Date().toISOString(), license, split, columns, codec, origin });

async function saveUse(ctx, edition, makeDefault) {
  if (edition.bundle?.rules.length) {
    const file = saveRunEdition(ctx.run, edition.country, recordOf(edition));
    return `저장: ${file} (이 실행에만 씀)`;
  }
  const source = readSource(ctx); // read just before it is written: another `use` may have saved its edition meanwhile
  source.editions[edition.country] = recordOf(edition);
  if (makeDefault || !source.defaultCountry) source.defaultCountry = edition.country;
  const { file, moved } = saveSource(source, ctx);
  if (canonicalJson(readJson(file).editions) !== canonicalJson(source.editions)) throw new SourceError('file', `저장한 설정을 다시 읽으니 다름: ${file}`);
  if (ctx.run) saveRunEdition(ctx.run, edition.country, null);
  return `저장: ${file}${moved ? ' (설정 폴더에 쓸 수 없어 실행 폴더에 저장)' : ''}`;
}

/** 결과물에 함께 적거나 먼저 알릴 것. use 와 plan 의 끝에 보인다. */
export function tellCautions(ctx, edition) {
  for (const line of [...edition.notices, ...edition.caveats]) ctx.out(`주의: ${line}`);
}

function tellSource(ctx, edition) {
  const { origin, bundle, country } = edition;
  if (!bundle) return ctx.out(`원천: 네트워크, 전체 ${origin.totalRows}행`);
  ctx.out(`원천: ${nameOf(origin, edition)}, ${origin.sourceRows}명(전체 ${origin.totalRows}행). ${bundle.rules.length ? '정한 대상에 맞는 사람만 있음' : '드문 직업은 부족하거나 없을 수 있음'}`);
  ctx.out(`전체 데이터를 쓰려면 ${sandboxed(ctx) ? '승인을 받아 sandbox 밖에서 ' : ''}use ${country} --source network`);
}

export async function useEdition(ctx, country, options = {}) {
  const known = getEdition(ctx.registry, country);
  const saved = savedEdition(readSource(ctx), known.country);
  const { edition, panels, latest, notes = [] } = await pickSource(ctx, known, options, saved);
  for (const line of notes) ctx.out(line);
  const where = await saveUse(ctx, edition, options.makeDefault);
  ctx.out(`${edition.country} 확인: ${edition.dataset} ${edition.split}, 커밋 ${edition.sha}, ${edition.license}, ${edition.codec}`);
  if (saved && !sameOrigin(saved.origin, edition.origin)) ctx.out(`원천이 바뀜: 전에는 ${nameOf(saved.origin, edition)}. 이미 뽑은 후보안은 plan 부터 다시 함`);
  tellSource(ctx, edition);
  tellPanels(ctx, panels);
  if (edition.sha !== known.sha && edition.bundle) ctx.out(`묶음의 커밋이 등록표의 커밋 ${known.sha} 와 다름. 이후 단계는 묶음의 커밋을 씀`);
  if (latest && latest !== edition.sha) ctx.out(`새 커밋 ${latest} 가 있음. 바꾸려면 use ${edition.country} --update`);
  ctx.out(where);
  tellCautions(ctx, edition);
  return edition;
}

/** The edition as checked on this PC; an unchecked one is checked first, without a question. */
export async function editionFor(ctx, country, split) {
  const known = getEdition(ctx.registry, country);
  const saved = savedEdition(readSource(ctx), known.country);
  if (!saved) return useEdition(ctx, country, { split });
  return withBundle(ctx, { ...withSplit(known, split || saved.split), sha: saved.sha, origin: saved.origin });
}

/* ---------- verify ---------- */

async function otherSeed(ctx, edition, { rule, members, source, matched }) {
  if (!usesNetwork(edition) && matched < 2 * rule.size) {
    ctx.out(`확인 못 함: 다른 시드의 명단. 맞는 사람이 ${matched}명으로 뽑을 인원 ${rule.size}명의 2배보다 적음`);
    return;
  }
  const other = await sample(source, edition, rule, 'verify-2');
  if (other.stopped) throw other.stopped;
  const first = new Set(members.map((m) => m.uuid));
  if (other.members.every((m) => first.has(m.uuid))) throw new SourceError('mismatch', '다른 시드인데 같은 사람들임');
  ctx.out(`다른 시드는 다름: 명단 해시 ${uuidListSha256(other.members)}`);
}

export async function verify(ctx, country) {
  const edition = await editionFor(ctx, country ?? readSource(ctx).defaultCountry ?? 'Korea');
  if (usesNetwork(edition)) {
    openGate(ctx);
    checkHub(edition, await hubInfo(ctx, edition, edition.sha));
  }
  ctx.out(`원천: ${nameOf(edition.origin, edition)}`);
  for (const panel of await testPanels(ctx, edition, 'verify-1')) {
    ctx.out(`같은 시드 2회 같음: ${edition.country} ${panel.members.length}명, 명단 해시 ${panel.hash}`);
    if (panel.shortage.length) ctx.out(`  묶음에 모자란 칸: ${panel.shortage.map(shortageText).join('; ')}`);
    await otherSeed(ctx, edition, panel);
    let checked = 0;
    await panel.source.readTexts([{ member: panel.members[0] }], () => { checked++; });
    ctx.out(`본문 ${checked}행 조회와 대조 일치, 커밋 ${edition.sha}`);
  }
  return 0;
}
