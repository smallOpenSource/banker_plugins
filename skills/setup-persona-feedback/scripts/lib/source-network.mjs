// The network source: people and texts from the dataset's own files at one pinned commit, and single texts from the row
// service when it answers for that commit. See lib/source.mjs for what a source offers.
import { codecOf, columnNames, costOf, locate, openDataset, pool, readGroup, SourceError } from './hf-parquet.mjs';
import { fetchRow, matchPerson } from './hf-rows.mjs';
import { missingColumns } from './registry.mjs';
import { byRank } from './sampler.mjs';

const GROUPS_PER_STEP = 5; // about 100,000 people of a large edition
export const FILE_LIMIT = 100e6; // of texts from the files in one run; the next run goes on

export const megabytes = (bytes) => (bytes / 1e6).toFixed(2);
const allColumns = (edition) => [...Object.values(edition.columns), ...edition.text];
const keyOf = (p) => `${p.shard.path} ${p.group}`;

/** Throws when the files are not as the registry says: a missing column, another compression. */
function checkFiles(data, edition) {
  for (const shard of data.shards) {
    const missing = missingColumns(edition, columnNames(shard));
    if (missing.length) throw new SourceError('drift', `${shard.path} 에 없는 열: ${missing.join(', ')}`);
    const codec = codecOf(shard, allColumns(edition));
    if (codec !== edition.codec) throw new SourceError('drift', `${shard.path} 의 압축 방식이 등록표와 다름: ${edition.codec} -> ${codec}`);
  }
}

async function readPeople({ shard, group }, edition) {
  const { sex, age, occupation, region } = edition.columns;
  const rows = await readGroup(shard, group, [sex, age, occupation, region]);
  return rows.map((r, i) => ({ globalRow: shard.firstRow + shard.groups[group].start + i, age: Number(r[age]), sex: r[sex], occupation: r[occupation] ?? '', region: r[region] ?? '' }));
}

/** Row groups in the seed's order, some at a time, so a reader can stop as soon as it has enough people. */
async function* people(data, edition, seed, scanned) {
  const groups = byRank(seed, data.shards.flatMap((shard) => shard.groups.map((_, group) => ({ shard, group }))), keyOf);
  for (let i = 0; i < groups.length; i += GROUPS_PER_STEP) {
    const step = groups.slice(i, i + GROUPS_PER_STEP);
    const rows = (await pool(step, GROUPS_PER_STEP, (g) => readPeople(g, edition))).flat();
    scanned.push(...step.map((g) => [g.shard.path, g.group]));
    yield rows;
  }
}

/** The occupations of the first rows of the first file. */
async function occupations(data, edition) {
  const [shard] = data.shards;
  const { occupation } = edition.columns;
  const groups = shard.groups.map((_, g) => g).slice(0, GROUPS_PER_STEP);
  return (await pool(groups, GROUPS_PER_STEP, (g) => readGroup(shard, g, [occupation]))).flat().map((r) => r[occupation]);
}

async function addUuids(data, edition, members) {
  const places = members.map((m) => ({ m, ...locate(data, m.globalRow) }));
  const groups = [...new Map(places.map((p) => [keyOf(p), p])).values()];
  await pool(groups, 5, async (g) => {
    const rows = await readGroup(g.shard, g.group, [edition.columns.uuid]);
    for (const p of places) if (keyOf(p) === keyOf(g)) p.m.uuid = rows[p.row - g.shard.groups[g.group].start][edition.columns.uuid];
  });
}

/* ---------- texts ---------- */

/** The row groups these people are in, in runs of at most `limit` bytes: [{bytes, groups: [{shard, group, people}]}]. */
function fileRuns(data, edition, waiting, limit) {
  const groups = new Map();
  for (const w of waiting) {
    const p = locate(data, w.member.globalRow);
    if (!groups.has(keyOf(p))) groups.set(keyOf(p), { ...p, people: [] });
    groups.get(keyOf(p)).people.push({ w, row: p.row });
  }
  const runs = [];
  for (const g of groups.values()) {
    const bytes = costOf(g.shard, [g.group], allColumns(edition));
    if (!runs.length || runs.at(-1).bytes + bytes > limit) runs.push({ bytes: 0, groups: [] });
    runs.at(-1).bytes += bytes;
    runs.at(-1).groups.push(g);
  }
  return runs;
}

const costOfRuns = (runs) => runs.reduce((sum, r) => sum + r.bytes, 0);

// The texts from the pinned files themselves; `saveGroup([[w, row]])` after each row group. A member may have no uuid yet.
async function readFromFiles({ data, edition, limit }, waiting, saveGroup) {
  const [now, ...later] = fileRuns(data, edition, waiting, limit);
  let broken;
  await pool(now.groups, 2, async (g) => {
    if (broken) return;
    try {
      const rows = await readGroup(g.shard, g.group, allColumns(edition));
      const got = g.people.map((p) => [p.w, rows[p.row - g.shard.groups[g.group].start]]);
      for (const [{ member }, row] of got) matchPerson(edition, { uuid: row[edition.columns.uuid], ...member }, row);
      saveGroup(got);
    } catch (e) {
      broken ??= e;
    }
  });
  if (broken) throw broken;
  if (later.length) throw new SourceError('budget', `한 번에 받는 양의 상한 ${megabytes(limit)} MB 까지 받고 멈춤. 남은 양 약 ${megabytes(costOfRuns(later))} MB, 같은 명령을 ${later.length}번 더 실행하면 끝남`);
}

// The row service, one person at a time. Gives back the people it cannot serve and why.
async function readRows({ client, edition, rows }, waiting, save) {
  let refused;
  let broken;
  const left = [];
  await pool(waiting, 3, async (w) => {
    if (broken) return;
    if (refused) return void left.push(w);
    try {
      save(w, await fetchRow(client, { edition, sha: edition.sha, rows }, w.member));
    } catch (e) {
      if (e.code === 'rows') {
        refused = e;
        left.push(w);
      } else broken ??= e;
    }
  });
  if (broken) throw broken;
  return { left, why: refused?.message };
}

const NO_ROWS = '행 조회 주소가 없음(HF_ENDPOINT 만 지정)';

async function readTexts(at, waiting, save) {
  const { left, why } = at.rows ? await readRows(at, waiting, save) : { left: waiting, why: NO_ROWS };
  if (!left.length) return;
  at.out(`${why}. 남은 ${left.length}명은 고정한 커밋의 파일에서 읽음`);
  await readFromFiles(at, left, (got) => { for (const [w, row] of got) save(w, row); });
}

/** What the texts of these people take from the files: {bytes, groups, runs}. */
function fileCost({ data, edition, limit }, members) {
  const runs = fileRuns(data, edition, members.map((member) => ({ member })), limit);
  return { bytes: costOfRuns(runs), groups: runs.flatMap((r) => r.groups).length, runs: runs.length };
}

/** What the texts will take, for the user to know before the panel is approved. */
function textPlan(at, members) {
  const { limit, rows } = at;
  const { bytes, runs } = fileCost(at, members);
  const files = `파일에서 약 ${megabytes(bytes)} MB(한 번에 ${megabytes(limit)} MB 까지, fetch 실행 ${runs}번)`;
  return rows ? `행 조회가 되면 ${members.length}회 요청, 안 되면 ${files}` : files;
}

/* ---------- the source ---------- */

/**
 * hosts: {hub, rows} of net-env.mjs. limit: bytes of texts from the files in one run.
 * Only for `export` (export.mjs), beside what every source offers: files, scanned [[file, row group]], fileCost, readFiles.
 */
export async function openNetwork({ client, hosts, out, limit = FILE_LIMIT }, edition) {
  const data = await openDataset(client, { ...edition, hub: hosts.hub });
  const scanned = [];
  const at = { client, data, edition, limit, out, rows: hosts.rows };
  return {
    scope: { kind: 'network', bundleSha256: null, sourceRows: data.totalRows, totalRows: data.totalRows },
    check: () => checkFiles(data, edition),
    people: (seed) => people(data, edition, seed, scanned),
    files: data.shards.map((s) => s.path),
    scanned,
    fileCost: (members) => fileCost(at, members),
    readFiles: (waiting, saveGroup) => readFromFiles(at, waiting, saveGroup),
    occupations: () => occupations(data, edition),
    addUuids: (members) => addUuids(data, edition, members),
    textPlan: (members) => textPlan(at, members),
    readTexts: (waiting, save) => readTexts(at, waiting, save),
    place: (globalRow) => {
      const { shard, row } = locate(data, globalRow);
      return { file: shard.path, row };
    },
  };
}
