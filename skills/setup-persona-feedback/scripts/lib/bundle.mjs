// 폐쇄망 묶음: 고른 사람만 담은 gzip 파일 하나. export 가 만들고 import 가 등록한다. 한국판 하나는 스킬에 들어 있다(assets/bundles/).
//   첫 줄   {"format", "formatVersion", "sha256"}. sha256 은 나머지 글 전체의 해시라 출처나 권리를 고쳐도 드러남
//   나머지  { madeBy, country, dataset, sha, split, url, license, licenseUrl, attribution, notices, changes,
//             totalRows, scannedRows, files, groups: [[파일 순번, row group]], seed, rules, columns, text,
//             people: [[전역 행 번호, 파일 순번, 파일 안 행 번호, [규칙 순번], 열 값...]] }
// rules 가 비어 있으면 국가 묶음, 아니면 그 규칙들에 맞는 사람만 담은 규칙 묶음이다. 열 값의 순서는 columns 의 값, text 순.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

import { SourceError } from './hf-parquet.mjs';
import { matchPerson } from './hf-rows.mjs';
import { bundlesDir, getEdition, isCommit, isObject, withSplit, writeFile } from './registry.mjs';
import { canonicalJson, checkRule } from './sampler.mjs';

export const ATTACHED_DIR = fileURLToPath(new URL('../../assets/bundles/', import.meta.url));
const FORMAT = 'banker-persona-bundle';
const VERSION = 1;
export const MAX_BYTES = 256 * 1024 * 1024; // 압축을 푼 크기
const NAME = /^(\d{8}T\d{9}Z)_([A-Za-z-]+)_([0-9a-f]{12})\.json\.gz$/;

const broken = (file, why) => new SourceError('bundle', `묶음을 쓸 수 없음: ${file}. ${why}`);
export const idOf = (sha256) => sha256.slice(0, 12);
export const columnsOf = ({ columns, text }) => [...Object.values(columns), ...text];

/* ---------- 쓰기와 읽기 ---------- */

/** { bytes, sha256 } */
export function packBundle(content, limit = MAX_BYTES) {
  const body = Buffer.from(JSON.stringify(content));
  if (body.length > limit) throw new SourceError('usage', `묶음이 너무 큼(${body.length}바이트, 상한 ${limit}). --people 을 줄일 것`);
  const sha256 = createHash('sha256').update(body).digest('hex');
  const head = Buffer.from(`${JSON.stringify({ format: FORMAT, formatVersion: VERSION, sha256 })}\n`);
  return { bytes: zlib.gzipSync(Buffer.concat([head, body]), { level: 9 }), sha256 };
}

function unpack(file, limit) {
  let packed;
  try {
    if (statSync(file).size > limit) throw broken(file, `크기가 상한 ${limit}바이트를 넘음`);
    packed = readFileSync(file);
  } catch (e) {
    throw e instanceof SourceError ? e : new SourceError('file', `파일을 읽을 수 없음: ${file} (${e.code})`);
  }
  try {
    return zlib.gunzipSync(packed, { maxOutputLength: limit + 1024 });
  } catch (e) {
    throw broken(file, e.code === 'ERR_BUFFER_TOO_LARGE' ? `압축을 푼 크기가 상한 ${limit}바이트를 넘음` : `압축을 풀 수 없음(${e.code})`);
  }
}

const parsed = (bytes) => { try { return JSON.parse(bytes.toString('utf8')); } catch { return null; } };

function contentOf(file, limit) {
  const bytes = unpack(file, limit);
  const line = bytes.indexOf(10);
  const head = line > 0 && line < 1024 ? parsed(bytes.subarray(0, line)) : null;
  if (head?.format !== FORMAT) throw broken(file, 'export 로 만든 묶음이 아님');
  if (head.formatVersion !== VERSION) throw broken(file, `모르는 형식 판 ${head.formatVersion}. banker 를 갱신할 것(update-banker)`);
  const body = bytes.subarray(line + 1);
  if (createHash('sha256').update(body).digest('hex') !== head.sha256) throw broken(file, '해시가 다름. 옮기다가 깨졌거나 고친 파일');
  const content = parsed(body);
  if (!isObject(content)) throw broken(file, '내용이 JSON 객체가 아님');
  return { sha256: head.sha256, content };
}

const isTexts = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string');
const isIndex = (v, n) => Number.isInteger(v) && v >= 0 && v < n;

const isFilledList = (v) => Array.isArray(v) && v.length > 0;
const hasExtent = (c) => Number.isInteger(c.totalRows) && Number.isInteger(c.scannedRows);
const hasLists = (c) => isTexts(c.files) && c.files.length > 0 && Array.isArray(c.rules) && isFilledList(c.people);

function headProblems(c, edition) {
  const same = (a, b) => canonicalJson(a ?? null) === canonicalJson(b);
  return [
    c.dataset !== edition.dataset && `데이터셋 ${edition.dataset} -> ${c.dataset}`,
    c.license !== edition.license && `라이선스 ${edition.license} -> ${c.license}`,
    (!same(c.columns, edition.columns) || !same(c.text, edition.text)) && '열 이름',
    !isCommit(c.sha) && '커밋이 40자리 해시가 아님',
    !(hasExtent(c) && hasLists(c)) && '범위나 명단의 형식',
  ].filter(Boolean);
}

const isPicked = (v, rules) => Array.isArray(v) && v.every((i) => isIndex(i, rules.length)) && Boolean(rules.length) === Boolean(v.length);
const isPerson = ([uuid, sex, age, occupation]) => typeof uuid === 'string' && uuid !== '' && typeof sex === 'string'
  && Number.isInteger(age) && (occupation === null || typeof occupation === 'string');

/** 한 사람의 줄에서 틀린 곳. 없으면 undefined. */
function rowProblem(row, { files, totalRows, rules }, width) {
  if (!Array.isArray(row) || row.length !== width) return '칸의 수가 다름';
  const [globalRow, file, fileRow, picked, ...values] = row;
  if (!isIndex(globalRow, totalRows) || !isIndex(file, files.length) || !isIndex(fileRow, totalRows)) return '행 번호가 범위 밖임';
  if (!isPicked(picked, rules)) return '규칙 번호가 다름';
  if (!isPerson(values)) return '인구 열의 형식이 다름';
}

function peopleProblem(c, edition) {
  const width = 4 + columnsOf(edition).length;
  for (const [i, row] of c.people.entries()) {
    const why = rowProblem(row, c, width);
    if (why) return `${i + 1}번째 사람: ${why}`;
  }
  for (const at of [0, 4]) if (new Set(c.people.map((r) => r[at])).size !== c.people.length) return '같은 사람이 두 번 들어 있음';
  if (!c.people.some((r) => edition.sexes.includes(r[5]))) return `등록표의 성별 값(${edition.sexes.join(', ')})이 하나도 없음`;
}

function editionOf(file, c, registry) {
  let edition;
  try {
    edition = withSplit(getEdition(registry, c.country), c.split);
  } catch (e) {
    throw broken(file, e.message);
  }
  const wrong = headProblems(c, edition);
  if (wrong.length) throw broken(file, `등록표와 다름: ${wrong.join(', ')}`);
  const why = peopleProblem(c, edition);
  if (why) throw broken(file, why);
  try {
    for (const rule of c.rules) checkRule(rule, edition);
  } catch (e) {
    throw broken(file, e.message);
  }
  return edition;
}

/** 대조를 마친 묶음: { file, kind, id, sha256, edition, ...내용 }. 어긋난 곳이 있으면 던진다. */
export function readBundle({ registry, bundleLimit = MAX_BYTES }, file, kind = 'import') {
  const { sha256, content } = contentOf(file, bundleLimit);
  const edition = editionOf(file, content, registry);
  const origin = { kind, bundleSha256: sha256, sourceRows: content.people.length, totalRows: content.totalRows };
  const bundle = { ...content, file, kind, id: idOf(sha256), sha256 };
  return { ...bundle, edition: { ...edition, sha: content.sha, origin, bundle } };
}

/* ---------- 묶음의 자리 ---------- */

const namesIn = (dir) => (existsSync(dir) ? readdirSync(dir) : []);

/** 스킬에 든 묶음과 등록한 묶음의 파일: [{ file, kind, country, id }]. 등록한 것은 늦게 등록한 것부터, 동봉은 맨 뒤. */
export function bundleFiles({ env, attachedDir }) {
  const dir = bundlesDir(env);
  const own = namesIn(dir).map((n) => NAME.exec(n)).filter(Boolean).sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([name, , country, id]) => ({ file: join(dir, name), kind: 'import', country, id }));
  const once = own.filter((f, i) => own.findIndex((g) => g.id === f.id) === i);
  const attached = namesIn(attachedDir).filter((n) => n.endsWith('.json.gz'))
    .map((n) => ({ file: join(attachedDir, n), kind: 'attached', country: n.slice(0, -'.json.gz'.length) }));
  return [...once, ...attached];
}

/** 번호(sha256 의 앞 12자)나 sha256 으로 찾은 묶음. 없으면 null. 읽지 못하는 동봉 묶음은 찾는 것이 아닌 것으로 본다. */
export function findBundle(ctx, ref) {
  for (const f of bundleFiles(ctx)) {
    if (f.id && f.id !== idOf(ref)) continue;
    const bundle = f.id ? readBundle(ctx, f.file, f.kind) : attachedOr(ctx, f);
    if (bundle?.sha256.startsWith(ref)) return bundle;
  }
  return null;
}
function attachedOr(ctx, { file, kind }) {
  try {
    return readBundle(ctx, file, kind);
  } catch (e) {
    if (e.code === 'bundle') return null;
    throw e;
  }
}

/** 파일 하나를 등록한다. 이름의 앞이 등록 시각이라, 다시 등록하면 그 묶음이 가장 늦은 것이 된다. */
export function saveBundle(ctx, file) {
  const bundle = readBundle(ctx, file);
  const before = bundleFiles(ctx).filter((f) => f.id === bundle.id);
  const at = new Date().toISOString().replace(/[-:.]/g, '');
  const target = join(bundlesDir(ctx.env), `${at}_${bundle.country}_${bundle.id}.json.gz`);
  writeFile(target, readFileSync(file), 0o600);
  for (const old of before) if (old.file !== target) remove(old.file);
  return { bundle, target };
}

function remove(file) {
  try {
    rmSync(file, { force: true });
  } catch (e) {
    throw new SourceError('file', `등록한 묶음을 지울 수 없음: ${file} (${e.code})`);
  }
}

/** 등록한 묶음을 지운다. 동봉 묶음은 지우지 않는다. */
export function removeBundle(ctx, id) {
  const found = namesIn(bundlesDir(ctx.env)).filter((n) => NAME.exec(n)?.[3] === id);
  if (!found.length) throw new SourceError('usage', `등록한 묶음이 아님: ${id}. 번호는 list 에 나옴`);
  for (const name of found) remove(join(bundlesDir(ctx.env), name));
}

/* ---------- 규칙 묶음이 덮는 규칙 ---------- */

const jobsIn = (rule, list) => rule.occupations.every((o) => list.some((l) => l.value === o.value && l.tier === o.tier));
function covers(had, rule) {
  return rule.bands.every(([from, to]) => had.bands.some((b) => from >= b[0] && to <= b[1]))
    && (!had.occupations.length || (rule.occupations.length > 0 && jobsIn(rule, had.occupations)))
    && had.excludedOccupations.every((v) => rule.excludedOccupations.includes(v))
    && (had.workforce === rule.workforce || rule.workforce);
}

/** 이 규칙에 쓸 묶음 규칙의 순번. 똑같은 규칙, 그다음 먼저 적힌 규칙. 덮는 것이 없으면 -1. 국가와 분할은 부르는 쪽이 맞춘다. */
export function coveringRule({ rules }, rule) {
  const same = rules.findIndex((r) => canonicalJson(r) === canonicalJson(rule));
  return same >= 0 ? same : rules.findIndex((r) => covers(r, rule));
}

/* ---------- 원천(lib/source.mjs 의 모양) ---------- */

function peopleOf(bundle, rule) {
  if (!bundle.rules.length || !rule) return bundle.people;
  const index = coveringRule(bundle, rule);
  if (index < 0) {
    throw new SourceError('usage', `규칙 묶음 ${bundle.id} 은 이 대상을 덮지 않음(${rule.audience ?? '대상 설명 없음'}). 이 묶음의 사람을 다른 대상처럼 쓸 수 없음. `
      + `use ${bundle.country} --source <network 나 다른 묶음 번호> --run <실행 폴더> 로 원천을 바꾸거나, 네트워크 되는 PC 에서 export --rule 로 이 대상의 묶음을 만들 것`);
  }
  return bundle.people.filter((row) => row[3].includes(index));
}

/** rule 이 있으면 그 규칙을 덮는 묶음 규칙이 뽑은 사람만 낸다. 다른 규칙이 뽑은 사람을 섞으면 표본의 비율이 달라진다. */
export function openBundle(edition, rule) {
  const { bundle, columns } = edition;
  const names = columnsOf(edition);
  const own = peopleOf(bundle, rule);
  const rows = new Map(own.map((r) => [r[0], { file: bundle.files[r[1]], row: r[2], values: Object.fromEntries(names.map((c, i) => [c, r[4 + i]])) }]));
  const people = [...rows].map(([globalRow, { values: v }]) => ({ globalRow, age: v[columns.age], sex: v[columns.sex], occupation: v[columns.occupation] ?? '', region: v[columns.region] ?? '' }));
  const at = (globalRow) => {
    if (!rows.has(globalRow)) throw new SourceError('mismatch', `행 ${globalRow} 이 묶음 ${bundle.id} 에 없음`);
    return rows.get(globalRow);
  };
  return {
    scope: { ...edition.origin, sourceRows: people.length },
    check() {},
    async* people() { yield people; },
    occupations: async () => people.map((p) => p.occupation),
    async addUuids(members) { for (const m of members) m.uuid = at(m.globalRow).values[columns.uuid]; },
    textPlan: () => '묶음에 들어 있어 받지 않음',
    async readTexts(waiting, save) {
      for (const w of waiting) {
        const { values } = at(w.member.globalRow);
        matchPerson(edition, w.member, values);
        save(w, values);
      }
    },
    place: (globalRow) => ({ file: at(globalRow).file, row: at(globalRow).row }),
  };
}
