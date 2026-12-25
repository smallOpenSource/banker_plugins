// Reads single columns of a Hugging Face dataset's parquet files over HTTP range requests, at one pinned commit.
// No token and no package install: the parquet reader is the attached copy of hyparquet (vendor/hyparquet).
import zlib from 'node:zlib';

import { parquetMetadataAsync, parquetReadObjects } from '../../vendor/hyparquet/src/index.js';

export const HUB = 'https://huggingface.co';
export const KNOWN_CODECS = ['UNCOMPRESSED', 'SNAPPY', 'ZSTD'];
const USER_AGENT = 'persona-source/1'; // names the tool only: nothing about the user or the project
const TRIES = 4;
const TIMEOUT_MS = 45000;
const FIRST_MS = 10000; // for the first word of a host that has not answered yet
const FIRST_TOTAL_MS = 15000; // such a host is asked no more after this long
const MAX_WAIT_MS = 60000; // a server that asks for a longer pause ends the run instead of being asked early
const FOOTER_BYTES = 131072;
const MERGE_GAP = 262144; // two wanted chunks closer than this are read in one request
const RETRY = new Set([408, 425, 429, 500, 502, 503, 504]);
const CERT_CODES = new Set(['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT',
  'UNABLE_TO_GET_ISSUER_CERT', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'CERT_HAS_EXPIRED', 'ERR_TLS_CERT_ALTNAME_INVALID']);

/** code says what went wrong; persona-source.mjs turns it into an exit code. */
export class SourceError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    Object.assign(this, extra);
  }
}

export async function pool(items, size, fn) {
  const out = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }));
  return out;
}

// Seconds or an HTTP date in Retry-After, else the reset time in the hub's RateLimit header, else a growing pause.
function waitMs(headers, status, attempt) {
  const after = headers.get('retry-after');
  if (after) {
    const ms = /^\d+$/.test(after.trim()) ? Number(after) * 1000 : Date.parse(after) - Date.now();
    if (Number.isFinite(ms)) return Math.max(0, ms);
  }
  const reset = /;\s*t=(\d+)/.exec(headers.get('ratelimit') ?? '');
  if (status === 429 && reset) return Number(reset[1]) * 1000;
  return (status === 429 ? 15000 : 1000) * 2 ** attempt; // the row service lifts its limit after a minute or two and does not say when
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// An answer that is of no use. Without `wait` the same request would get the same answer.
function badAnswer({ host, url }, { status, headers }, tries) {
  const extra = { status, url };
  if (status === 407) return proxyRefusal(url, status, tries);
  if (status === 200) return { error: new SourceError('http', `${host} 가 범위 요청을 지원하지 않음`, extra) };
  if (!RETRY.has(status)) return { error: new SourceError('http', `${host} 응답 ${status}`, extra) };
  const wait = waitMs(headers, status, tries - 1);
  const error = status === 429
    ? new SourceError('rate-limited', `${host} 요청 제한(429), ${tries}회 시도. ${Math.ceil(wait / 1000)}초 이상 지난 뒤 다시 실행`, { ...extra, waitMs: wait })
    : new SourceError('network', `${host} 응답 ${status}, ${tries}회 시도`, extra);
  return { error, wait, why: `${host} 응답 ${status}` };
}

// The proxy itself said no, before the host was asked.
function proxyRefusal(url, status, tries) {
  if (status === 407) return { error: new SourceError('network', '프록시가 계정을 요구함(407). 프록시 변수를 http://<계정>:<암호>@<프록시 주소> 로 지정', { url, proxy: 'account' }) };
  const why = `프록시가 ${new URL(url).host} 로 가는 연결을 거절함(${status})`;
  return { error: new SourceError('network', `${why}, ${tries}회 시도`, { url, proxy: 'refused' }), why, ...(RETRY.has(status) && { wait: 1000 * 2 ** (tries - 1) }) };
}

const causesOf = (e) => (e ? [e, ...(e.errors ?? []), ...causesOf(e.cause)] : []);

const portOf = (url) => new URL(url).port || (url.startsWith('https:') ? '443' : '80');
/** The proxy that could not be reached, among those of the environment. An error names an address, not the host it came from. */
const failedProxy = (causes, proxies, url) => proxies.find((p) => causes.some((c) => c.hostname === p.hostname
  || (String(c.port) === p.port && (c.address === p.hostname || p.port !== portOf(url)))));

// No answer at all: a certificate, a proxy or the network.
function noAnswer({ host, url }, e, tries, proxies) {
  const causes = causesOf(e);
  const refused = causes.map((c) => /Proxy response \((\d+)\)/.exec(c.message)?.[1]).find(Boolean);
  if (refused) return proxyRefusal(url, Number(refused), tries);
  const cause = causes.map((c) => c.code).find((c) => typeof c === 'string') ?? e.name; // a timeout's code is the number 23
  if (CERT_CODES.has(cause)) return { error: new SourceError('certificate', `${host} 인증서 검증 실패(${cause})`, { cause: e }) };
  const proxy = failedProxy(causes, proxies, url);
  const why = `${proxy ? `프록시 ${proxy.hostname}:${proxy.port}` : host} 에 닿지 못함(${cause})`;
  return { error: new SourceError('network', `${why}, ${tries}회 시도`, { cause: e, url, ...(proxy && { proxy: 'unreachable' }) }), wait: 1000 * 2 ** (tries - 1), why };
}

// Files apart from lists: a file moves to another host, which may be the one that is blocked.
const placeOf = (url, range) => `${new URL(url).host}${range ? ' files' : ''}`;

// One request and its answer: {res}, with `body` when the status is the wanted one. The time limit starts over at the
// headers, except for a quick question.
async function exchange(fetchImpl, url, { range, want, firstMs, quick, onHeaders }) {
  const stop = new AbortController();
  const over = () => stop.abort(new DOMException('no answer in time', 'TimeoutError'));
  let timer = setTimeout(over, firstMs);
  try {
    const res = await fetchImpl(url, { headers: { 'user-agent': USER_AGENT, ...(range ? { range } : {}) }, signal: stop.signal });
    onHeaders();
    if (!quick) {
      clearTimeout(timer);
      timer = setTimeout(over, TIMEOUT_MS);
    }
    if (res.status === want) return { res, body: await res.arrayBuffer() };
    await res.body?.cancel(); // a server that ignores the range would send the whole file
    return { res };
  } finally {
    clearTimeout(timer);
  }
}

function jsonOf(url, { body, headers }) {
  let data;
  try {
    data = JSON.parse(Buffer.from(body).toString('utf8'));
  } catch { /* reported below */ }
  if (!data || typeof data !== 'object') throw new SourceError('http', `${new URL(url).host} 가 JSON 이 아닌 응답을 보냄`, { url: url.split('?')[0] });
  return { data, headers };
}

/** proxies: the addresses the environment names (net-env.mjs). onRetry: gets one line before each further try. */
export function createClient({ fetchImpl = fetch, sleep = pause, proxies = [], onRetry = () => {} } = {}) {
  const stats = { requests: 0, bytes: 0, retries: 0 };
  const answered = new Set();

  async function ask({ full, place, quick }, range, want) {
    stats.requests++;
    const got = await exchange(fetchImpl, full, { range, want, quick, firstMs: answered.has(place) && !quick ? TIMEOUT_MS : FIRST_MS, onHeaders: () => answered.add(place) });
    stats.bytes += got.body?.byteLength ?? 0;
    return got;
  }

  // One request: {answer}, or {error} with `wait` when it is worth another try.
  async function attempt(at, range, tries) {
    try {
      const { res, body } = await ask(at, range, range ? 206 : 200);
      if (!body) return badAnswer(at, res, tries);
      if (res.url) answered.add(placeOf(res.url, range));
      return { answer: { body, headers: res.headers, url: res.url || at.full } };
    } catch (e) {
      return noAnswer(at, e, tries, proxies);
    }
  }

  /** quick: one try of ten seconds, to see whether the network is there at all. */
  async function get(url, { range, quick = false } = {}) {
    const { host, origin, pathname } = new URL(url);
    const at = { full: url, host, url: origin + pathname, place: placeOf(url, range), quick }; // at.url: without the signature of a moved file
    const started = Date.now();
    for (let tries = 1; ; tries++) {
      const { answer, error, wait, why } = await attempt(at, range, tries);
      if (answer) return answer;
      const silent = !answered.has(at.place) && Date.now() - started > FIRST_TOTAL_MS;
      if (wait === undefined || wait > MAX_WAIT_MS || quick || tries >= TRIES || silent) throw error;
      onRetry(`다시 시도: ${why}. ${Math.ceil(wait / 1000)}초 뒤 ${tries + 1}회째`);
      stats.retries++;
      await sleep(wait);
    }
  }

  const json = async (url, options) => jsonOf(url, await get(url, options));
  return { get, json, stats };
}

/* ---------- one parquet file ---------- */

const toArrayBuffer = (b) => (b instanceof ArrayBuffer ? b : b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));

async function openFile(client, url) {
  const first = await client.get(url, { range: `bytes=-${FOOTER_BYTES}` });
  const size = Number(first.headers.get('content-range')?.split('/')[1]);
  if (!size) throw new SourceError('http', '파일 크기를 알 수 없는 응답');
  const parts = [{ at: size - first.body.byteLength, bytes: toArrayBuffer(first.body) }];
  let direct = first.url; // the address after the redirect; it expires, so a refusal goes back to the pinned one
  async function read(start, end) {
    const range = `bytes=${start}-${end - 1}`;
    try {
      return await client.get(direct, { range });
    } catch (e) {
      if (e.code !== 'http' || direct === url) throw e;
      const again = await client.get(url, { range });
      direct = again.url;
      return again;
    }
  }
  return {
    byteLength: size,
    async slice(start, end = size) {
      const hit = parts.find((p) => start >= p.at && end <= p.at + p.bytes.byteLength);
      if (hit) return hit.bytes.slice(start - hit.at, end - hit.at);
      const { body } = await read(start, end);
      if (body.byteLength !== end - start) throw new SourceError('network', `받은 길이가 다름(${body.byteLength}, 기대 ${end - start})`);
      parts.push({ at: start, bytes: toArrayBuffer(body) });
      return toArrayBuffer(body);
    },
  };
}

const chunkStart = (m) => Number(m.dictionary_page_offset ?? m.data_page_offset);
const chunksOf = (shard, group, columns) => shard.metadata.row_groups[group].columns
  .map((c) => c.meta_data).filter((m) => columns.includes(m.path_in_schema[0]));

export const columnNames = (shard) => shard.metadata.schema.slice(1).map((s) => s.name);

/** Bytes to download for these columns of these row groups. */
export const costOf = (shard, groups, columns) => groups
  .flatMap((g) => chunksOf(shard, g, columns)).reduce((sum, m) => sum + Number(m.total_compressed_size), 0);

/** The compression of the wanted columns, refused when this copy cannot read it. */
export function codecOf(shard, columns) {
  const used = [...new Set(shard.metadata.row_groups.flatMap((_, g) => chunksOf(shard, g, columns).map((m) => m.codec)))];
  const unknown = used.filter((c) => !KNOWN_CODECS.includes(c));
  if (unknown.length) throw new SourceError('codec', `모르는 압축 방식 ${unknown.join(', ')} (아는 방식: ${KNOWN_CODECS.join(', ')})`);
  if (used.includes('ZSTD') && !zlib.zstdDecompressSync) {
    throw new SourceError('node', `ZSTD 압축을 풀려면 Node 22.15 이상 필요(지금 ${process.versions.node})`);
  }
  return used.find((c) => c !== 'UNCOMPRESSED') ?? used[0];
}

const compressors = { ZSTD: (input) => zlib.zstdDecompressSync(input) };

/** Rows of one row group: one request per run of neighbouring chunks, then plain objects. */
export async function readGroup(shard, group, columns) {
  const spans = chunksOf(shard, group, columns)
    .map((m) => [chunkStart(m), chunkStart(m) + Number(m.total_compressed_size)]).sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [start, end] of spans) {
    const last = merged.at(-1);
    if (last && start - last[1] <= MERGE_GAP) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  await Promise.all(merged.map(([start, end]) => shard.file.slice(start, end)));
  const { start, rows } = shard.groups[group];
  return parquetReadObjects({ file: shard.file, metadata: shard.metadata, columns, compressors, rowStart: start, rowEnd: start + rows });
}

/* ---------- the files of one split ---------- */

/** Opens every file's footer, so each file knows its first global row (the row number the /rows service uses). */
export async function openDataset(client, { dataset, sha, files, split, hub = HUB }) {
  const { data: tree } = await client.json(`${hub}/api/datasets/${dataset}/tree/${sha}?recursive=true`);
  if (!Array.isArray(tree)) throw new SourceError('http', `${dataset} 의 파일 목록이 목록 형식이 아님`);
  const pattern = new RegExp(files.replaceAll('{split}', split));
  const paths = tree.filter((f) => f.type === 'file' && pattern.test(f.path)).map((f) => f.path).sort();
  if (!paths.length) throw new SourceError('drift', `${dataset} 의 분할 ${split} 에 parquet 파일이 없음`);
  const shards = await pool(paths, 4, async (path) => {
    const file = await openFile(client, `${hub}/datasets/${dataset}/resolve/${sha}/${encodeURI(path)}`);
    const metadata = await parquetMetadataAsync(file, { initialFetchSize: Math.min(FOOTER_BYTES, file.byteLength) });
    let start = 0;
    const groups = metadata.row_groups.map((g) => {
      const at = { start, rows: Number(g.num_rows) };
      start += at.rows;
      return at;
    });
    return { path, file, metadata, groups, rows: start };
  });
  let first = 0;
  for (const s of shards) {
    s.firstRow = first;
    first += s.rows;
  }
  return { shards, totalRows: first };
}

/** Which file and row group a global row is in. */
export function locate(data, globalRow) {
  const shard = data.shards.find((s) => globalRow >= s.firstRow && globalRow < s.firstRow + s.rows);
  if (!shard) throw new SourceError('mismatch', `행 ${globalRow} 이 데이터 범위 밖임(전체 ${data.totalRows})`);
  const row = globalRow - shard.firstRow;
  return { shard, row, group: shard.groups.findIndex((g) => row < g.start + g.rows) };
}
