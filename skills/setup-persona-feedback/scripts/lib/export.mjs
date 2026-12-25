// export: 네트워크 되는 PC 에서, 고른 사람만 담은 묶음(lib/bundle.mjs)을 만든다.
//   국가 묶음  시드 순서로 읽은 row group 의 행에서 시드로 고르게 뽑는다. 나이와 성별을 맞추지 않는다
//   규칙 묶음  규칙마다 나이와 성별 칸, 직업 단계별로 뽑는다. 칸 안의 비근로자 비율이 유지된다
// 본문은 행 조회 서비스가 아니라 파일에서 row group 마다 받아 <파일>.part/ 에 둔다. 상한에서 멈추면 같은 명령이 이어받는다.
import { existsSync, readdirSync, readFileSync, rmdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { columnsOf, idOf, packBundle } from './bundle.mjs';
import { checkHub, checkSexes, goesOn, hubInfo, tellCautions } from './editions.mjs';
import { SourceError } from './hf-parquet.mjs';
import { openGate } from './net-env.mjs';
import { getEdition, licenseUrlOf, readJson, readSource, savedEdition, urlOf, withSplit, writeFile, writeJson } from './registry.mjs';
import { byRank, canonicalJson, cellsOf, checkRule, inCell, isFilled, readRules, sha256, tierOf, withDefaults } from './sampler.mjs';
import { openSource } from './source.mjs';
import { megabytes } from './source-network.mjs';

const SEED = 'export-1';
const PEOPLE = 3000; // 국가 묶음의 기본 인원
const [FEWEST, MOST] = [100, 20000];
const SPARE = 2; // 규칙 묶음은 칸마다 필요한 수의 두 배. 드문 직업을 더 늘리면 전체를 읽어도 모자람

/* ---------- 무엇을 담을지 ---------- */

function peopleCount(value, forRules) {
  if (value === undefined) return forRules ? null : PEOPLE;
  const [from, count] = [forRules ? 1 : FEWEST, Number(value)];
  if (!Number.isInteger(count) || count < from || count > MOST) throw new SourceError('usage', `export: --people 은 ${from}~${MOST}`);
  return count;
}

function editionFor(ctx, country, split) {
  const known = getEdition(ctx.registry, country);
  const saved = savedEdition(readSource(ctx), known.country);
  const sha = saved?.origin.kind === 'network' ? saved.sha : known.sha;
  return { ...withSplit(known, split ?? saved?.split), sha, origin: { kind: 'network', bundleSha256: null } };
}

/** { edition, rules: [{ seed, rule }], count, key }. key 가 같은 것만 이어받는다. */
function wantedOf(ctx, country, { rule: file, split, people }) {
  if (Boolean(country) === Boolean(file)) throw new SourceError('usage', 'export: <국가> 나 --rule <규칙 파일> 가운데 하나가 필요함');
  if (file && split) throw new SourceError('usage', 'export: --split 은 <국가> 와 함께 씀. 규칙의 분할은 규칙 파일의 split 에 적음');
  const candidates = file ? readRules(readJson(file)) : [];
  const edition = editionFor(ctx, country ?? candidates[0].rule.country, split ?? candidates[0]?.rule.split);
  const rules = candidates.map(({ id, seed, rule }) => {
    const other = getEdition(ctx.registry, rule.country).country !== edition.country || (rule.split && rule.split !== edition.split);
    if (other) throw new SourceError('usage', `export: 규칙은 모두 같은 국가와 분할이어야 함. 다른 후보안: ${id}`);
    return { id, seed, rule: withDefaults(rule, edition) };
  });
  for (const { rule } of rules) checkRule(rule, edition);
  const count = peopleCount(people, rules.length > 0);
  const { dataset, sha, split: from } = edition;
  return { edition, rules, count, key: sha256(canonicalJson({ dataset, sha, split: from, rules, count, seed: SEED, columns: columnsOf(edition) })) };
}

/* ---------- 뽑기 ---------- */

async function pickCountry(source, { edition, count }) {
  const people = [];
  let scannedRows = 0;
  for await (const step of source.people(SEED)) {
    checkSexes(edition, new Set(step.map((p) => p.sex)));
    scannedRows += step.length;
    people.push(...step.filter((p) => p.age >= edition.minAge));
    if (people.length >= count) break;
  }
  return { scannedRows, members: byRank(SEED, people, (p) => p.globalRow).slice(0, count).map((p) => ({ ...p, rules: [] })) };
}

function pickCell(people, cell, { seed, rule }) {
  const here = byRank(seed, people.filter(inCell(cell)), (p) => p.globalRow);
  const got = [];
  for (const tier of rule.shortageFallback === 'none' ? [1] : [1, 2, 3]) got.push(...here.filter((p) => p.tier === tier).slice(0, cell.want - got.length));
  return got;
}

function cellsToFill(rule, edition, count) {
  if (count) return cellsOf({ ...rule, size: count }, edition.sexes);
  return cellsOf(rule, edition.sexes).map((c) => ({ ...c, want: c.want * SPARE }));
}

function takeTiered(job, step, edition) {
  for (const p of step) {
    const tier = tierOf(p, job.rule, edition);
    if (tier) job.people.push({ ...p, tier });
  }
}

async function pickRules(source, { edition, rules, count }) {
  const jobs = rules.map((r) => ({ ...r, people: [], cells: cellsToFill(r.rule, edition, count) }));
  let scannedRows = 0;
  for await (const step of source.people(rules[0].seed)) {
    checkSexes(edition, new Set(step.map((p) => p.sex)));
    scannedRows += step.length;
    for (const j of jobs) takeTiered(j, step, edition);
    if (jobs.every((j) => isFilled(j.people, j.rule, edition, j.cells))) break;
  }
  const members = new Map();
  for (const [i, job] of jobs.entries()) {
    const picked = job.cells.flatMap((cell) => pickCell(job.people, cell, job));
    if (!picked.length) throw new SourceError('empty', `후보안 ${job.id} 의 규칙에 맞는 사람이 0명(${scannedRows}행 조회). occupations 명령으로 있는 값을 확인할 것`);
    for (const { tier, ...p } of picked) members.set(p.globalRow, { ...p, rules: [...(members.get(p.globalRow)?.rules ?? []), i] });
  }
  return { scannedRows, members: [...members.values()] };
}

/* ---------- 이어받기 ---------- */

const PART = /^(pick|rows-\d+)\.json$/;
const partFiles = (dir) => (existsSync(dir) ? readdirSync(dir).filter((n) => PART.test(n)).map((n) => join(dir, n)) : []);

// 이 명령이 만들어 둔 것만 읽는다. 다른 인자로 만든 것과 쓰다 만 것은 없는 것으로 본다.
function readPart(file, key) {
  try {
    const part = JSON.parse(readFileSync(file, 'utf8'));
    return part.key === key ? part : null;
  } catch {
    return null;
  }
}

function clearParts(dir) {
  try {
    for (const file of partFiles(dir)) rmSync(file, { force: true });
    if (existsSync(dir) && !readdirSync(dir).length) rmdirSync(dir);
  } catch (e) {
    throw new SourceError('file', `이어받기 폴더를 지울 수 없음: ${dir} (${e.code})`);
  }
}

async function pickOnce(ctx, source, wanted, dir) {
  const before = readPart(join(dir, 'pick.json'), wanted.key);
  if (before) return before;
  clearParts(dir);
  source.check();
  checkHub(wanted.edition, await hubInfo(ctx, wanted.edition, wanted.edition.sha));
  const { members, scannedRows } = await (wanted.rules.length ? pickRules : pickCountry)(source, wanted);
  members.sort((a, b) => a.globalRow - b.globalRow);
  const picked = { key: wanted.key, scannedRows, groups: source.scanned.map(([file, group]) => [source.files.indexOf(file), group]), members };
  writeJson(join(dir, 'pick.json'), picked, 0o600);
  return picked;
}

function tellCost(ctx, source, waiting, all) {
  const { bytes, groups, runs } = source.fileCost(waiting);
  ctx.out(`본문: ${all}명${waiting.length < all ? ` 가운데 남은 ${waiting.length}명` : ''}, row group ${groups}개, 약 ${megabytes(bytes)} MB. 한 번에 ${megabytes(ctx.fileLimit)} MB 까지 받으므로 이 명령을 ${runs}번 실행하면 끝남. 줄이려면 --people`);
}

const plain = (v) => (typeof v === 'bigint' ? Number(v) : v ?? null);

/** 뽑은 사람 모두의 열 값: 전역 행 번호 -> [값]. 받은 row group 은 멈춰도 남는다. */
async function readRows(ctx, source, { edition, key }, members, dir) {
  const names = columnsOf(edition);
  const rows = new Map(partFiles(dir).flatMap((f) => readPart(f, key)?.rows ?? []));
  const waiting = members.filter((m) => !rows.has(m.globalRow));
  if (!waiting.length) return rows;
  tellCost(ctx, source, waiting, members.length);
  try {
    await source.readFiles(waiting.map((member) => ({ member })), (got) => {
      const part = got.map(([{ member }, row]) => [member.globalRow, names.map((c) => (c === edition.columns.age ? member.age : plain(row[c])))]);
      writeFile(join(dir, `rows-${part[0][0]}.json`), JSON.stringify({ key, rows: part }), 0o600);
      for (const [globalRow, values] of part) rows.set(globalRow, values);
    });
  } catch (e) {
    ctx.out(`본문 ${rows.size}/${members.length}명을 ${dir} 에 저장하고 멈춤${goesOn(e) ? '. 같은 명령을 다시 실행하면 이어서 함' : ''}`);
    throw e;
  }
  return rows;
}

/* ---------- 묶음 쓰기 ---------- */

function madeBy() {
  try {
    const { name, version } = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../package.json', import.meta.url)), 'utf8'));
    if (name.endsWith('/banker-plugins')) return `banker ${version}`;
  } catch { /* Codex 의 스킬 폴더에는 판을 적은 파일이 없음 */ }
  return 'banker(판 모름)';
}

function contentOf(ctx, source, { edition, rules }, { members, scannedRows, groups }, rows) {
  const { country, dataset, sha, split, license, attribution, notices, columns, text } = edition;
  const { totalRows } = source.scope;
  const how = rules.length ? '정한 대상에 맞는 사람 가운데' : '시드로 고르게';
  return {
    madeBy: madeBy(), country, dataset, sha, split, url: urlOf(edition),
    license, licenseUrl: licenseUrlOf(ctx.registry, edition), attribution, notices,
    changes: `전체 ${totalRows}행의 일부를 읽어 ${how} ${members.length}명을 고르고, 열 ${columnsOf(edition).length}개만 담음. 값은 고치지 않음`,
    totalRows, scannedRows, files: source.files, groups, seed: rules.length ? rules.map((r) => r.seed) : SEED, rules: rules.map((r) => r.rule), columns, text,
    people: members.map((m) => {
      const { file, row } = source.place(m.globalRow);
      return [m.globalRow, source.files.indexOf(file), row, m.rules, ...rows.get(m.globalRow)];
    }),
  };
}

function tellNewCommit(ctx, { country, sha }, latest) {
  const { sha: known } = getEdition(ctx.registry, country);
  if (sha !== known) ctx.out(`이 PC 에서 확인한 커밋 ${sha} 로 만듦. 등록표의 커밋은 ${known}`);
  if (latest !== sha) ctx.out(`새 커밋 ${latest} 가 있음. 그것으로 만들려면 use ${country} --update 뒤에 다시 실행`);
}

export async function exportBundle(ctx, [country], options) {
  const wanted = wantedOf(ctx, country, options);
  const { edition } = wanted;
  const { out } = options;
  if (existsSync(out)) throw new SourceError('usage', `export: 이미 있는 파일: ${out}. 다른 이름을 주거나 그 파일을 옮길 것`);
  openGate(ctx);
  tellNewCommit(ctx, edition, (await hubInfo(ctx, edition)).sha);
  const dir = `${out}.part`;
  const source = await openSource(ctx, edition);
  const picked = await pickOnce(ctx, source, wanted, dir);
  const rows = await readRows(ctx, source, wanted, picked.members, dir);
  const { bytes, sha256: hash } = packBundle(contentOf(ctx, source, wanted, picked, rows), ctx.bundleLimit);
  writeFile(out, bytes, 0o600);
  clearParts(dir);
  ctx.out(`묶음 ${idOf(hash)}: ${edition.country} ${edition.split}, ${picked.members.length}명(${picked.scannedRows}/${source.scope.totalRows}행 조회), 커밋 ${edition.sha}, ${megabytes(bytes.length)} MB`);
  ctx.out(`저장: ${out}. 쓸 PC 로 옮긴 뒤 import <파일> 로 등록`);
  ctx.out(`출처: ${edition.attribution}. ${urlOf(edition)}. 묶음을 남에게 줄 때 이 출처와 라이선스를 함께 알림`);
  tellCautions(ctx, edition);
  return 0;
}
