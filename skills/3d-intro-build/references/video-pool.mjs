/*
 * Video provider pool for the 3d-intro skills (build + setup).
 *   Primary : Alibaba Cloud Model Studio WAN (e.g. wan3.0-video-prime) over a POOL of API keys.
 *   Fallback: Azure Sora-2 (via azure-adapter.mjs) once every WAN key is exhausted or unusable.
 *
 * CANONICAL COPY: skills/3d-intro-build/references/video-pool.mjs
 *   skills/3d-intro-setup/references/video-pool.mjs is a byte-identical mirror kept in sync by
 *   scripts/sync-adapter.js (run `node scripts/sync-adapter.js --check` in CI).
 *   Edit the build copy only; never the setup copy.
 *
 * Pool config (KEY=VALUE in the same env file resolveCreds() reads):
 *   WAN_<n>_ENDPOINT / WAN_<n>_API_KEY   one pool entry per n (any count, any gaps)
 *   WAN_<n>_MODEL                        per-entry model override (optional)
 *   WAN_MODEL                            pool-wide model (default wan3.0-video-prime)
 *   WAN_RESOLUTION                       480P | 720P | 1080P (default: derived from size)
 *   WAN_PROMPT_EXTEND                    true | false (default false — keeps chained prompts literal)
 *   WAN_MAX_CONCURRENT                   in-flight tasks per key (default 5, the documented limit)
 *   WAN_EXHAUSTED_TTL_HOURS              how long an exhausted key rests before one retry (default 24)
 *   VIDEO_PROVIDER_ORDER                 comma list of wan,sora (default wan,sora)
 *
 * Billing rule: a leg is submitted to a second key ONLY when the first submission is taken not to
 * have billed (the server rejected it, the connection failed before the request was sent, or the
 * task ended FAILED/CANCELED with a known key, capacity or transient code). That a FAILED/CANCELED
 * task is not billed is an assumption the official docs do not confirm; if it is wrong, one leg can
 * be submitted up to (keys x 4 + 2) times. Every other outcome throws, with the taskId when a task
 * exists, so the caller can resume (resumeClip) instead of paying twice. A config error (every WAN
 * entry malformed, ModelNotFound) never falls back to Sora.
 *
 * Pool state lives in ~/.config/banker/3d-intro/video-pool-state.json (0600). It holds
 * FINGERPRINTS (sha256 of endpoint+key+model), never a key, so a rotated key or a changed model
 * starts with a clean record. A Sora deployment that answered 410 (retired) is recorded under the
 * fingerprint of its endpoint origin and deployment name, and Sora is skipped for 24 h.
 * State is advisory: a failed write is reported, never fatal.
 * Concurrent processes share the file last-write-wins; the per-key in-flight limit is per process.
 *
 * Runtime: Node >=18 builtins only. globalThis.fetch and cp.spawnSync are read at call time so
 * unit tests can stub them. No hardcoded secrets, keys, or endpoints.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import cp from 'node:child_process';
import {
  createVideo, pollVideo, downloadVideo, resolveFfmpeg, redact, removeFile, fetchGuarded, safeForKey, keyHeldBack, probeSoraDeployment, needFetch,
  API_TIMEOUT_MS, DOWNLOAD_TIMEOUT_MS, HELD_KEY, errnoOf, timeLeft, isMp4, isImage, FF_TIMEOUT_MS,
} from './azure-adapter.mjs';

export const WAN_DEFAULT_MODEL = 'wan3.0-video-prime';
const WAN_CREATE_PATH = '/api/v1/services/aigc/video-generation/video-synthesis';
const WAN_TASK_PATH = '/api/v1/tasks/';
const WAN_RATIOS = new Set(['21:9', '16:9', '4:3', '1:1', '3:4', '9:16']);
const SORA_SECONDS = [4, 8, 12];
const SORA_DONE = new Set(['completed', 'succeeded']);
const SORA_FAILED = new Set(['failed', 'cancelled', 'canceled', 'error']);
const PROBE_TASK_ID = '00000000-0000-0000-0000-000000000000';

const RATE_BASE_MS = 30_000;
const RATE_MAX_MS = 10 * 60_000;
// A server Retry-After is held to this range: 0 would retry at once, a huge value rest a key for years.
const RETRY_MIN_MS = 1000;
const QUOTA_STRIKES_TO_EXHAUST = 3;
const QUOTA_STRIKE_TTL_MS = 3_600_000;
const TRANSIENT_BASE_MS = 15_000;
const UNKNOWN_POLLS_TO_FAIL = 5;

// A real wait is at least 1 s: an interval of 0 must not poll a paid API in a busy loop.
const MIN_REAL_WAIT_MS = 1000;
const realSleep = (ms) => new Promise((r) => setTimeout(r, Math.max(MIN_REAL_WAIT_MS, ms)));

// ---------------------------------------------------------------------------
// Error classification
// ---------------------------------------------------------------------------

// Codes from the Model Studio error-code reference, grouped by what the pool does with them.
const DENIED_CODES = new Set(['AccessDenied', 'Model.AccessDenied', 'Workspace.AccessDenied']);
const EXHAUSTED_CODES = new Set(['Arrearage', 'BudgetLimitExceeded', 'PostpaidBillOverdue', 'PrepaidBillOverdue']);
const RATE_CODES = new Set(['Throttling', 'Throttling.RateQuota', 'Throttling.BurstRate']);
const CONTENT_CODES = new Set(['DataInspectionFailed', 'IPInfringementSuspect']);
const TRANSIENT_CODES = new Set([
  'InternalError', 'InternalError.Timeout', 'ServiceUnavailable', 'ModelUnavailable', 'Throttling.ServiceOverloaded',
]);
// Errors that mean the request never left this machine, so resubmitting elsewhere cannot double-bill.
// EINSECURE and EPROXYKEY are fetchGuarded refusing a key over http (or through an env proxy) before
// sending. Its redirect codes are not here: a redirect answers a request that was sent.
const PRE_SEND_ERRORS = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'ERR_INVALID_URL', 'EINSECURE', 'EPROXYKEY']);

/**
 * Map a WAN failure to a pool action.
 *   unusable  key rejected (InvalidApiKey) — retired until the key changes
 *   denied    key/workspace lacks access to the model — rests WAN_EXHAUSTED_TTL_HOURS
 *   exhausted quota or billing stop — rests WAN_EXHAUSTED_TTL_HOURS
 *   quota     Throttling.AllocationQuota (rate OR allocation limit) — cooldown; 3 in a row = 1 h rest
 *   rate      request-rate limit — cooldown only, never retires the key
 *   transient server-side trouble — short cooldown, next key
 *   content / invalid_request — not a key problem; thrown to the caller
 * @returns {'unusable'|'denied'|'exhausted'|'quota'|'rate'|'transient'|'content'|'invalid_request'}
 */
export function classifyWanError({ status, code } = {}) {
  const kind = codeKind(code);
  if (kind) return kind;
  if (status === 403 || status === 401) return 'denied';
  if (status === 429) return 'rate';
  return !status || status >= 500 ? 'transient' : 'invalid_request';
}

const CODE_KIND = new Map([
  ['InvalidApiKey', 'unusable'], ['ModelNotFound', 'invalid_request'], ['Throttling.AllocationQuota', 'quota'],
  ...[...DENIED_CODES].map((c) => [c, 'denied']), ...[...EXHAUSTED_CODES].map((c) => [c, 'exhausted']),
  ...[...RATE_CODES].map((c) => [c, 'rate']), ...[...CONTENT_CODES].map((c) => [c, 'content']),
  ...[...TRANSIENT_CODES].map((c) => [c, 'transient']),
]);

// The pool action a documented code calls for, or null for a code the pool does not know.
function codeKind(code) {
  if (!code) return null;
  if (CODE_KIND.has(code)) return CODE_KIND.get(code);
  if (/^InvalidParameter/.test(code)) return 'invalid_request';
  return /^AllocationQuota/.test(code) ? 'exhausted' : null;
}

// ---------------------------------------------------------------------------
// Pool entries + persisted state
// ---------------------------------------------------------------------------

// Endpoints are origins: a pasted console URL with a path would otherwise 404 every call. A value
// new URL() rejects (a bare host, a value with spaces, a key pasted into the wrong field) gives
// null. The raw value is never echoed, because it may be a key. The key goes only over https: an
// http:// endpoint (one typo) would send it in the clear, so it counts as malformed too, except on
// this machine (a local mock or proxy). safeForKey is the same rule fetchGuarded enforces.
function originOf(url) {
  try {
    const u = new URL(String(url).trim());
    return safeForKey(u) && u.host ? `${u.protocol}//${u.host}` : null;
  } catch { return null; }
}
const fingerprint = (endpoint, key, model) => crypto.createHash('sha256').update(`${endpoint}\n${key}\n${model}`).digest('hex').slice(0, 16);
// A model id is one token (wan3.0-video-prime). A space fails every call, and an sk- value is a
// key pasted into the wrong field, so neither counts as a model.
const MODEL_RE = /^[A-Za-z0-9][\w.-]*$/;
const isModelId = (model) => MODEL_RE.test(model) && !/^sk-/i.test(model);
const hostOf = (endpoint) => (endpoint ? new URL(endpoint).host : '(invalid endpoint)');
const shownModel = (e) => (e.badModel ? '(invalid model)' : e.model);
// What a report may show about an entry: no raw value of a field that failed validation.
const shownEntry = (e) => ({ label: e.label, host: hostOf(e.endpoint), model: shownModel(e) });
// The field that makes an entry unusable, or null.
const malformedField = (e) => (e.badEndpoint ? 'endpoint' : e.badModel ? 'model' : null);

/**
 * Build the WAN pool from creds: every WAN_<n>_ENDPOINT with a matching WAN_<n>_API_KEY, by n.
 * An entry whose endpoint is not an https URL (`badEndpoint`; http only to this machine) or whose
 * model is not one model id (`badModel`) is kept so the preflight can report it; generateClip skips it.
 */
export function loadWanPool(creds = {}) {
  const pool = [];
  for (const k of Object.keys(creds)) {
    const m = k.match(/^WAN_(\d+)_ENDPOINT$/);
    if (m && creds[k] && creds[`WAN_${m[1]}_API_KEY`]) pool.push(poolEntry(creds, m[1]));
  }
  return pool.sort((a, b) => a.n - b.n || a.label.localeCompare(b.label));
}

// id keeps the literal digits so WAN_01_* never pairs with WAN_1_*
function poolEntry(creds, id) {
  const endpoint = originOf(creds[`WAN_${id}_ENDPOINT`]);
  const key = creds[`WAN_${id}_API_KEY`];
  const model = String(creds[`WAN_${id}_MODEL`] || creds.WAN_MODEL || WAN_DEFAULT_MODEL).trim();
  return {
    n: Number(id), label: `WAN_${id}`, endpoint, key, model, fp: fingerprint(endpoint, key, model),
    badEndpoint: !endpoint, badModel: !isModelId(model),
  };
}

export function defaultStatePath() {
  return path.join(os.homedir(), '.config', 'banker', '3d-intro', 'video-pool-state.json');
}

export function loadPoolState(file = defaultStatePath()) {
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (s && typeof s === 'object' && s.entries && typeof s.entries === 'object') return s;
  } catch { /* missing or corrupt — start clean */ }
  return { version: 1, entries: {} };
}

// Written through a fresh random name opened exclusively ('wx'), so a link someone planted at a
// guessable name is never followed; the folder is private when this creates it. A failed write or
// rename removes the temp file.
export function savePoolState(state, file = defaultStatePath()) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${crypto.randomBytes(8).toString('hex')}.tmp`;
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    try { fs.writeFileSync(fd, `${JSON.stringify(state, null, 2)}\n`); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
  } catch (e) {
    removeFile(tmp);
    throw e;
  }
  try { fs.chmodSync(file, 0o600); } catch { /* chmod unsupported (e.g. Windows) — best effort */ }
  return file;
}

// Read-modify-write one entry so updates from other runs since our last read are kept. State is
// advisory: a write failure (read-only HOME, a Windows rename lock) is reported, never thrown —
// a clip that is already paid for must still reach the caller.
function updateEntry(file, entry, fn, emit) {
  try {
    const state = loadPoolState(file);
    const cur = state.entries[entry.fp] || { label: entry.label, status: 'ok', okCount: 0 };
    state.entries[entry.fp] = { ...fn({ ...cur }), label: entry.label };
    savePoolState(state, file);
  } catch (e) {
    if (typeof emit === 'function') emit({ type: 'state-error', label: entry.label, message: e.message });
  }
}

/**
 * Clear recorded state for all entries, or only for the given labels (e.g. ['WAN_2']). 'AZURE_SORA'
 * clears the Sora retirement record (every Sora deployment's, so creds are not needed for it).
 */
export function resetPoolState({ statePath = defaultStatePath(), creds, labels } = {}) {
  const state = loadPoolState(statePath);
  if (!labels) state.entries = {};
  else {
    const fps = new Set(loadWanPool(creds).filter((e) => labels.includes(e.label)).map((e) => e.fp));
    const sora = labels.includes(SORA_LABEL);
    for (const [fp, st] of Object.entries(state.entries)) if (fps.has(fp) || (sora && st?.label === SORA_LABEL)) delete state.entries[fp];
  }
  return savePoolState(state, statePath);
}

const exhaustedTtlMs = (creds) => (Number(creds.WAN_EXHAUSTED_TTL_HOURS) || 24) * 3_600_000;

// One entry's effective availability at time t.
function entryStatus(st, t) {
  if (!st) return { status: 'ok' };
  if (st.status === 'invalid') return { status: 'invalid', reason: st.reason };
  if (st.status === 'exhausted' && (!st.until || t < st.until)) return { status: 'exhausted', reason: st.reason, until: st.until };
  if (st.cooldownUntil && t < st.cooldownUntil) return { status: 'cooldown', reason: st.reason, until: st.cooldownUntil };
  return { status: 'ok' };
}

/**
 * Per-entry availability for reporting: one row per WAN entry (provider 'wan'), then one Sora row
 * (label AZURE_SORA, provider 'sora', status ok | retired | unset | malformed). Never includes a key,
 * nor a malformed endpoint or model.
 */
export function poolSummary({ creds = {}, statePath = defaultStatePath(), now = Date.now() } = {}) {
  const state = loadPoolState(statePath);
  const wan = loadWanPool(creds).map((e) => {
    const st = state.entries[e.fp];
    const field = malformedField(e);
    return { ...shownEntry(e), provider: 'wan', okCount: st?.okCount || 0, ...(field ? { status: 'malformed', reason: field } : entryStatus(st, now)) };
  });
  return [...wan, soraSummary(creds, state, now)];
}

// The Sora row of poolSummary.
function soraSummary(creds, state, t) {
  const conn = soraConn(creds);
  const base = { label: SORA_LABEL, provider: 'sora', model: isModelId(conn.model) ? conn.model : '(invalid model)' };
  if (!conn.endpoint || !conn.key) return { ...base, host: null, status: 'unset' };
  if (!originOf(conn.endpoint)) return { ...base, host: '(invalid endpoint)', status: 'malformed', reason: 'endpoint' };
  const rec = retiredIn(state, conn, t);
  const status = rec ? { status: 'retired', reason: rec.reason, retiredAt: rec.retiredAt, until: rec.retiredAt + SORA_RETIRED_TTL_MS } : { status: 'ok' };
  return { ...base, host: hostOf(originOf(conn.endpoint)), ...status };
}

/**
 * The CLIP_MODE a run starts with (FREE, nothing is sent): dive without exits on any provider (the user
 * found it the most natural of the three on the sora-2 comparison page). Returns { mode, exit, provider,
 * measured, reason }: provider is the first one generateClip would really use (VIDEO_PROVIDER_ORDER), and
 * measured is false on WAN (dive on WAN is not measured; say so when the user picks). mode is null when
 * no leg could be made: every WAN entry refused (generateClip stops there and does not use Sora), a Sora
 * endpoint that is not https, or nothing set up (no WAN entry, Sora unset or recorded retired).
 */
export function defaultClipMode(creds = {}, { statePath = defaultStatePath(), now = Date.now() } = {}) {
  for (const p of parseProviderOrder(creds.VIDEO_PROVIDER_ORDER)) {
    const r = p === 'wan' ? wanMode(creds) : soraMode(creds, loadPoolState(statePath), now);
    if (r) return r;
  }
  return { mode: null, provider: null, reason: 'no video provider: no WAN entry, and Sora is unset or recorded retired' };
}

function wanMode(creds) {
  const pool = loadWanPool(creds);
  if (!pool.length) return null;
  if (pool.every((e) => entryRefusal(e))) return { mode: null, provider: 'wan', reason: 'every WAN entry is malformed or held back: generateClip stops there and does not use Sora' };
  return { mode: 'dive', exit: false, provider: 'wan', measured: false, reason: 'the video runs on WAN: dive without exits (dive on WAN is not measured)' };
}

function soraMode(creds, state, t) {
  const conn = soraConn(creds);
  if (!conn.endpoint || !conn.key) return null;
  const origin = originOf(conn.endpoint);
  if (!origin || proxyHolds(origin)) return { mode: null, provider: 'sora', reason: 'AZURE_SORA_ENDPOINT is not an https URL (or the env proxy holds the key back): the leg stops before sending' };
  if (retiredIn(state, conn, t)) return null;
  return { mode: 'dive', exit: false, provider: 'sora', measured: true, reason: 'the video runs on Sora: dive without exits (measured on sora-2 2025-12-08)' };
}

// In-process in-flight counter per fingerprint (the documented limit is per key).
const inflight = new Map();

function pickEntry(pool, state, t, limit) {
  const { ready, soonest, busy } = scanPool(pool, state, t, limit);
  if (ready.length) {
    // least recently used first: spreads requests over the pool, so no single key takes every rate hit
    ready.sort((a, b) => (state.entries[a.fp]?.lastUsedAt || 0) - (state.entries[b.fp]?.lastUsedAt || 0) || a.n - b.n);
    return { entry: ready[0] };
  }
  // a busy key frees up as soon as one of our own tasks finishes — always worth waiting for
  if (busy) return { entry: null, waitMs: 1000, busy: true };
  if (soonest != null) return { entry: null, waitMs: Math.max(0, soonest - t) };
  return { entry: null, waitMs: null };
}

// The pool at time t: the entries that can take a task now, the soonest end of a cooldown, and
// whether a usable key is only at its in-flight limit.
function scanPool(pool, state, t, limit) {
  const ready = [];
  let soonest = null;
  let busy = false;
  for (const e of pool) {
    const s = entryStatus(state.entries[e.fp], t);
    if (s.status === 'invalid' || s.status === 'exhausted') continue;
    if (s.status === 'cooldown') { soonest = soonest == null ? s.until : Math.min(soonest, s.until); continue; }
    if ((inflight.get(e.fp) || 0) >= limit) { busy = true; continue; }
    ready.push(e);
  }
  return { ready, soonest, busy };
}

// ---------------------------------------------------------------------------
// WAN HTTP
// ---------------------------------------------------------------------------

function parseRetryAfter(h) {
  if (!h) return null;
  const sec = Number(h);
  const at = Date.parse(h);
  const ms = Number.isFinite(sec) ? sec * 1000 : Number.isFinite(at) ? at - Date.now() : null;
  return ms === null ? null : Math.min(RATE_MAX_MS, Math.max(RETRY_MIN_MS, ms));
}

const WAN_FETCH_DEFAULTS = { method: 'GET', binary: false, timeoutMs: API_TIMEOUT_MS };

// The body is read inside the try: a connection that drops mid-body is a network failure, which
// the caller's retry sees, not a throw past it.
async function wanFetch(url, opts = {}) {
  needFetch();
  const o = { ...WAN_FETCH_DEFAULTS, ...defined(opts) };
  try {
    const r = await fetchGuarded(url, {
      method: o.method, headers: wanHeaders(o), body: o.body === undefined ? undefined : JSON.stringify(o.body), signal: AbortSignal.timeout(o.timeoutMs),
    });
    const retryAfterMs = parseRetryAfter(r.headers.get('retry-after'));
    if (o.binary) return { status: r.status, ok: r.ok, body: Buffer.from(await r.arrayBuffer()), code: null, message: null, retryAfterMs };
    return { status: r.status, ok: r.ok, ...(await parsedBody(r)), retryAfterMs };
  } catch (e) {
    return networkFailure(e);
  }
}


function wanHeaders({ key, body }) {
  const headers = {};
  if (key) headers.Authorization = `Bearer ${key}`;
  if (body !== undefined) Object.assign(headers, { 'Content-Type': 'application/json', 'X-DashScope-Async': 'enable' });
  return headers;
}


// A fetch that threw. Its message can quote a request header in full (undici names an invalid
// header value, Authorization included), so only the error code travels on, never the text.
function networkFailure(e) {
  const errno = errnoOf(e);
  return { status: 0, ok: false, body: null, code: null, message: errno || e?.name || 'network error', retryAfterMs: null, preSend: PRE_SEND_ERRORS.has(errno), errno };
}

// A read cut short throws: wanFetch's catch makes it a network failure, as for a binary body.
async function parsedBody(r) {
  const text = await r.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { body: parsed, code: parsed?.code || null, message: parsed?.message || null };
}

// PNG color type 4/6 or a tRNS chunk means transparency; WAN rejects PNGs with an alpha channel.
function pngHasAlpha(buf) {
  if (buf.length < 26 || buf.readUInt32BE(0) !== 0x89504e47) return false;
  const colorType = buf[25];
  return colorType === 4 || colorType === 6 || buf.includes(Buffer.from('tRNS'));
}

async function stripAlpha(buf) {
  const bin = await resolveFfmpeg();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'video-pool-'));
  try {
    const src = path.join(dir, 'in.png');
    const out = path.join(dir, 'out.png');
    fs.writeFileSync(src, buf);
    const r = cp.spawnSync(bin, ['-y', '-i', src, '-vf', 'format=rgb24', '-frames:v', '1', out], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: FF_TIMEOUT_MS, killSignal: 'SIGKILL' });
    // only a run that ended by itself with 0: a killed ffmpeg's partial PNG would go to WAN as the frame
    const png = r.status === 0 && fs.existsSync(out) ? fs.readFileSync(out) : null;
    if (!png || !isImage(png)) throw new Error(`stripAlpha failed: ${r.error ? r.error.code : r.signal ? `killed by ${r.signal}` : String(r.stderr || '').slice(-400)}`);
    return png;
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

/** Encode a PNG/JPEG frame as the data URI WAN accepts, dropping any PNG alpha channel first. */
export async function frameDataUri(buf) {
  const b = Buffer.isBuffer(buf) ? buf : fs.readFileSync(buf);
  // an empty or non-image seed would be sent with a paid task and answered with a clip that does not start from it
  if (!isImage(b)) throw new Error(`frameDataUri: the frame is not a PNG, JPEG or WebP image (${b.length} bytes)`);
  if (b[0] === 0xff && b[1] === 0xd8) return `data:image/jpeg;base64,${b.toString('base64')}`;
  const png = pngHasAlpha(b) ? await stripAlpha(b) : b;
  return `data:image/png;base64,${png.toString('base64')}`;
}

/** WAN generation parameters for an output size like '720x1280'. */
export function wanParams({ size = '720x1280', seconds = 5, hasFrame = false, creds = {}, overrides = {} } = {}) {
  const { w, h } = sizeOf(size);
  const resolution = wanResolution(creds, Math.min(w, h));
  const ratio = wanRatio(w, h, hasFrame);
  const duration = Math.min(30, Math.max(2, Math.round(Number(seconds) || 5)));
  const promptExtend = String(creds.WAN_PROMPT_EXTEND || '').toLowerCase() === 'true';
  return { resolution, ratio, duration, audio: false, watermark: false, prompt_extend: promptExtend, ...overrides };
}

// An output size like '720x1280' as numbers; 720x1280 when it is not one.
function sizeOf(size) {
  const m = String(size).match(/^(\d+)x(\d+)$/);
  return m ? { w: +m[1], h: +m[2] } : { w: 720, h: 1280 };
}

const wanResolution = (creds, short) => creds.WAN_RESOLUTION || (short >= 1080 ? '1080P' : short >= 720 ? '720P' : '480P');

// with a first frame, 'adaptive' follows the frame's own aspect, so nothing gets cropped
function wanRatio(w, h, hasFrame) {
  if (hasFrame) return 'adaptive';
  const g = (a, b) => (b ? g(b, a % b) : a);
  const d = g(w, h);
  const exact = `${w / d}:${h / d}`;
  return WAN_RATIOS.has(exact) ? exact : 'adaptive';
}

/** Submit one WAN task. Returns the wanFetch result plus taskId when accepted. PAID CALL. */
export async function wanCreateTask({ entry, prompt, firstFramePng, lastFramePng, parameters } = {}) {
  const input = { prompt, ...(await wanMedia(firstFramePng, lastFramePng)) };
  const r = await wanFetch(`${entry.endpoint}${WAN_CREATE_PATH}`, {
    key: entry.key, method: 'POST', body: { model: entry.model, input, parameters },
  });
  return { ...r, taskId: r.ok ? r.body?.output?.task_id || null : null };
}

// The frames a task starts (and ends) on, as WAN's input.media; nothing without frames.
async function wanMedia(firstFramePng, lastFramePng) {
  if (lastFramePng && !firstFramePng) throw new Error('wanCreateTask: lastFramePng needs firstFramePng');
  const media = [];
  if (firstFramePng) media.push({ type: 'first_frame', url: await frameDataUri(firstFramePng) });
  if (lastFramePng) media.push({ type: 'last_frame', url: await frameDataUri(lastFramePng) });
  return media.length ? { media } : {};
}

/**
 * Poll a WAN task to a terminal state. Returns {state, output} where state is
 * SUCCEEDED | FAILED | CANCELED | UNKNOWN | TIMEOUT | HTTP (a 4xx other than 429 on the poll itself, or
 * status 0 with code EINSECURE or EPROXYKEY: the key was held back and nothing was sent).
 * The poll ends after `timeoutMs` of wall time on the `now` clock: each request is limited to the
 * time left, so a server that stops answering cannot stretch the wait. TIMEOUT carries `elapsedMs`.
 */
export async function wanPollTask({ entry, taskId, intervalMs = 15_000, timeoutMs = 30 * 60_000, sleep = realSleep, now = Date.now, onTick } = {}) {
  const url = `${entry.endpoint}${WAN_TASK_PATH}${encodeURIComponent(taskId)}`;
  const ticks = Math.max(1, Math.ceil(timeoutMs / Math.max(1, intervalMs)));
  const start = now();
  const end = start + timeoutMs;
  const seen = { unknown: 0 };
  for (let i = 0; i < ticks; i++) {
    const r = await wanFetch(url, { key: entry.key, timeoutMs: timeLeft(end, now()) });
    const outcome = pollOutcome(r, seen, onTick, i);
    if (outcome) return outcome;
    await sleep(intervalMs);
    if (now() >= end) break;
  }
  return { state: 'TIMEOUT', output: {}, elapsedMs: now() - start };
}

const WAN_TERMINAL = new Set(['SUCCEEDED', 'FAILED', 'CANCELED']);
const pollOutcome = (r, seen, onTick, i) => (r.ok ? answerOutcome(r.body, seen, onTick, i) : refusedPoll(r));

// What a poll's answer ends the poll with, or null to keep polling (a task still on its way).
function answerOutcome(body, seen, onTick, i) {
  const out = body?.output || {};
  if (typeof onTick === 'function') onTick(out.task_status, i);
  if (WAN_TERMINAL.has(out.task_status)) return { state: out.task_status, output: out, usage: body?.usage || null };
  if (out.task_status === 'UNKNOWN' && ++seen.unknown >= UNKNOWN_POLLS_TO_FAIL) return { state: 'UNKNOWN', output: out };
  return null;
}

// A 4xx other than 429 on the poll itself ends it; 429/5xx/network keep polling — the task is still running.
// So does a key held back before sending (EINSECURE, EPROXYKEY): no later poll could send it either.
function refusedPoll(r) {
  if (r.status >= 400 && r.status < 500 && r.status !== 429) return { state: 'HTTP', output: { code: r.code, message: r.message }, status: r.status };
  if (r.status === 0 && HELD_KEY.has(r.errno)) return { state: 'HTTP', output: { code: r.errno, message: r.message }, status: 0 };
  return null;
}

/** Download a finished WAN video (signed URL, no auth header). Returns an mp4 Buffer. */
// The video URL comes from the provider's answer: only https is fetched.
function httpsOnly(url) {
  if (!/^https:\/\//i.test(String(url))) throw new Error('WAN video download refused: the video_url is not https');
}

export async function downloadWanVideo(url, { sleep = realSleep, tries = 3 } = {}) {
  httpsOnly(url);
  let last;
  for (let i = 0; i < tries; i++) {
    last = await wanFetch(url, { binary: true, timeoutMs: DOWNLOAD_TIMEOUT_MS });
    // a 200 that is an HTML or JSON page (an expired or refused signed URL) is not the video: try again, then fail
    if (last.status === 200 && isMp4(last.body)) return last.body;
    if (i < tries - 1) await sleep(2000 * (i + 1));
  }
  throw new Error(`WAN video download failed: HTTP ${last?.status}${last?.status === 200 ? ` but the body is not an mp4 (${last.body?.length ?? 0} bytes)` : ''}`);
}

/**
 * FREE auth check for every pool entry: GET a nonexistent task. 200 (task_status UNKNOWN) means
 * the key and workspace endpoint authenticate; 401 InvalidApiKey means they do not. Remaining
 * quota is NOT visible this way — Model Studio has no documented quota API.
 */
export async function probeWanPool({ creds = {} } = {}) {
  const results = [];
  for (const e of loadWanPool(creds)) results.push(await probeEntry(e));
  return results;
}

async function probeEntry(e) {
  const base = { ...shownEntry(e), key: redact(e.key) };
  const field = malformedField(e);
  if (field) return { ...base, status: 0, code: field === 'endpoint' ? 'BadEndpoint' : 'BadModel', authOk: false };
  const r = await wanFetch(`${e.endpoint}${WAN_TASK_PATH}${PROBE_TASK_ID}`, { key: e.key });
  return { ...base, status: r.status, code: r.code, authOk: r.status === 200 };
}

// ---------------------------------------------------------------------------
// Orchestration: WAN pool -> Sora fallback
// ---------------------------------------------------------------------------

/** Error for a prompt/frame that content moderation rejected; switching keys cannot fix it. */
export class ContentRejectedError extends Error {
  constructor(provider, code, message) {
    super(`${provider} rejected the content (${code}): ${message || ''}`.trim());
    this.kind = 'content';
    this.provider = provider;
    this.code = code;
  }
}

// An error that must NOT be retried by resubmitting the leg: the task may exist and bill.
// kind: timeout | submit_unknown | download | no_video | task_lost. Carries taskId/label when known.
// A stop the caller can act on. `props` are plain properties (they show in logs); `hidden` ones (a
// signed download URL) read as err.<name> but stay out of JSON.stringify and console.error.
function stopError(kind, message, props = {}, hidden = {}) {
  const err = new Error(message);
  Object.assign(err, { kind, ...props });
  for (const [k, v] of Object.entries(hidden)) Object.defineProperty(err, k, { value: v, enumerable: false });
  return err;
}

export function parseProviderOrder(s) {
  const list = String(s || '').split(',').map((x) => x.trim().toLowerCase()).filter((x) => x === 'wan' || x === 'sora');
  return list.length ? [...new Set(list)] : ['wan', 'sora'];
}

export function snapSoraSeconds(sec) {
  const s = Number(sec) || 4;
  return SORA_SECONDS.reduce((best, v) => (Math.abs(v - s) < Math.abs(best - s) ? v : best), SORA_SECONDS[0]);
}

function applyFailure(file, entry, kind, { code, status, retryAfterMs, message }, t, creds, emit) {
  const reason = code || (status ? `HTTP ${status}` : 'network');
  updateEntry(file, entry, (st) => failedState(st, kind, { reason, retryAfterMs, message, t, creds }), emit);
}

// An entry's state after a failure of this kind at time f.t. Strikes count CONSECUTIVE hits: anything
// older than the window they guard is forgotten.
function failedState(st, kind, f) {
  const fresh = Boolean(st.lastFailAt && f.t - st.lastFailAt < RATE_MAX_MS * 2);
  const base = { ...st, reason: f.reason, lastFailAt: f.t };
  if (kind === 'unusable') return { ...base, status: 'invalid', at: f.t };
  if (kind === 'denied' || kind === 'exhausted') return { ...base, status: 'exhausted', at: f.t, until: f.t + exhaustedTtlMs(f.creds), quotaStrikes: 0 };
  if (kind === 'quota') return quotaState(base, strikesAfter(fresh, st.quotaStrikes), f);
  if (kind === 'rate') return rateState(base, strikesAfter(fresh, st.rateStrikes), f);
  return transientState(base, strikesAfter(fresh, st.transientStrikes), f);
}

const strikesAfter = (fresh, n) => (fresh ? n || 0 : 0) + 1;

function quotaState(base, strikes, { reason, retryAfterMs, t }) {
  if (strikes >= QUOTA_STRIKES_TO_EXHAUST) {
    return { ...base, status: 'exhausted', reason: `${reason} x${strikes}`, quotaStrikes: 0, at: t, until: t + QUOTA_STRIKE_TTL_MS };
  }
  return { ...base, quotaStrikes: strikes, cooldownUntil: t + (retryAfterMs ?? RATE_BASE_MS * 2 ** (strikes - 1)) };
}

function rateState(base, strikes, { retryAfterMs, t }) {
  return { ...base, rateStrikes: strikes, cooldownUntil: t + (retryAfterMs ?? Math.min(RATE_MAX_MS, RATE_BASE_MS * 2 ** (strikes - 1))) };
}

function transientState(base, n, { reason, message, t }) {
  return {
    ...base, transientStrikes: n, cooldownUntil: t + Math.min(RATE_MAX_MS, TRANSIENT_BASE_MS * n),
    reason: message ? `${reason}: ${String(message).slice(0, 120)}` : reason,
  };
}

// Idempotent per task: resuming a task whose download failed must not count it twice.
function recordSuccess(file, entry, t, taskId, emit) {
  updateEntry(file, entry, (st) => ({
    ...st, status: 'ok', reason: null, rateStrikes: 0, quotaStrikes: 0, transientStrikes: 0, cooldownUntil: null, until: null,
    okCount: (st.okCount || 0) + (st.lastOkTaskId === taskId ? 0 : 1), lastOkAt: t, lastOkTaskId: taskId,
  }), emit);
}

// Poll an accepted WAN task to a downloaded clip. Throws stopError for every outcome where the
// task may have billed; returns {fail} only when the task ended without output for a known reason.
async function finishWanTask(ctx, e, taskId, parameters) {
  const p = await wanPollTask({
    entry: e, taskId, intervalMs: ctx.pollIntervalMs, timeoutMs: ctx.pollTimeoutMs, sleep: ctx.sleep, now: ctx.now,
    onTick: (s, i) => ctx.emit({ type: 'poll', provider: 'wan', label: e.label, taskId, status: s, tick: i }),
  });
  if (p.state === 'SUCCEEDED') return { clip: await succeededClip(ctx, e, taskId, p, parameters.duration) };
  if (p.state === 'FAILED' || p.state === 'CANCELED') return { fail: failedTask(e, taskId, p) };
  throw lostTask(ctx, e, taskId, p, parameters.duration);
}

// A FAILED or CANCELED task is resubmitted only when its code says why nothing came out: a key or
// capacity problem, or a known transient server error. An unknown or missing code may be the
// input's fault, or a failure that billed, so the leg stops with the taskId instead of trying every key.
function failedTask(e, taskId, p) {
  const code = p.output.code || null;
  if (codeKind(code)) return { code, status: null, message: p.output.message };
  throw stopError('failed', `WAN task ${taskId} (${e.label}) ended ${p.state}${code ? ` (${code})` : ''} for a reason the pool does not know: ${p.output.message || 'no message'}; check the task in the Model Studio console before generating the leg again`, { provider: 'wan', taskId, label: e.label, code: code || p.state });
}

// The poll could not tell how the task ended: keep the taskId so nothing is submitted twice.
function lostTask(ctx, e, taskId, p, seconds) {
  if (p.state === 'TIMEOUT') {
    return stopError('timeout', `WAN task ${taskId} (${e.label}) still running after polling for ${p.elapsedMs} ms; resume with resumeClip`, { provider: 'wan', taskId, label: e.label, seconds });
  }
  if (p.state === 'HTTP') {
    if (p.status === 401) applyFailure(ctx.statePath, e, classifyWanError({ status: 401, code: p.output.code }), { code: p.output.code, status: p.status }, ctx.now(), ctx.creds, ctx.emit);
    return stopError('task_lost', `WAN poll for task ${taskId} (${e.label}) failed: HTTP ${p.status} ${p.output.code || ''}; check the Model Studio console before resubmitting`, { provider: 'wan', taskId, label: e.label, status: p.status, code: p.output.code });
  }
  return stopError('task_lost', `WAN task ${taskId} (${e.label}) reports UNKNOWN (expired or not found); check the console before resubmitting`, { provider: 'wan', taskId, label: e.label });
}

// SUCCEEDED: the clip is paid for from here on — record it before touching the network again
async function succeededClip(ctx, e, taskId, p, seconds) {
  recordSuccess(ctx.statePath, e, ctx.now(), taskId, ctx.emit);
  const videoUrl = p.output.video_url;
  if (!videoUrl) throw stopError('no_video', `WAN task ${taskId} (${e.label}) succeeded without a video_url`, { provider: 'wan', taskId, label: e.label });
  let mp4;
  try {
    mp4 = await downloadWanVideo(videoUrl, { sleep: ctx.sleep });
  } catch (err) {
    // videoUrl is a signed URL (valid 24 h): readable as err.videoUrl for recovery, never in the message or a log
    throw stopError('download', `${err.message} for WAN task ${taskId} (${e.label}); resume with resumeClip within 24 h`, { provider: 'wan', taskId, label: e.label, seconds }, { videoUrl });
  }
  ctx.emit({ type: 'done', provider: 'wan', label: e.label, taskId });
  return { mp4, provider: 'wan', label: e.label, model: shownModel(e), seconds: seconds ?? p.usage?.duration ?? null, taskId, usage: p.usage };
}

async function runWan(ctx) {
  const pool = usablePool(ctx);
  if (!pool.length) return null;
  const limit = Math.max(1, Math.floor(Number(ctx.creds.WAN_MAX_CONCURRENT) || 5));
  const parameters = wanParams({ size: ctx.size, seconds: ctx.seconds, hasFrame: !!ctx.firstFramePng, creds: ctx.creds, overrides: ctx.wanOverrides });
  const maxAttempts = pool.length * (QUOTA_STRIKES_TO_EXHAUST + 1) + 2;
  let attempts = 0;
  while (attempts < maxAttempts) {
    const pick = pickEntry(pool, loadPoolState(ctx.statePath), ctx.now(), limit);
    if (!pick.entry) {
      if (await waitForKey(ctx, pick)) continue;
      return poolUnavailable(ctx);
    }
    attempts++;
    const out = await attemptOnKey(ctx, pick.entry, parameters, attempts);
    if (out.clip) return out.clip;
    recordFailure(ctx, pick.entry, out.fail);
  }
  return poolUnavailable(ctx, `gave up after ${attempts} attempts`);
}

// The usable part of the WAN pool. Malformed entries, and those whose key an env proxy would carry, are
// skipped with an event. When every configured entry is one of these the leg stops: a config error must
// not turn into a paid Sora clip.
function usablePool(ctx) {
  const all = loadWanPool(ctx.creds);
  const refusals = all.map((e) => [e, entryRefusal(e)]).filter(([, r]) => r);
  for (const [e, r] of refusals) ctx.emit({ type: 'skip', provider: 'wan', label: e.label, reason: r.reason });
  if (all.length && refusals.length === all.length) throw everyEntryRefused(refusals);
  const refused = new Set(refusals.map(([e]) => e));
  const pool = all.filter((e) => !refused.has(e));
  if (!pool.length) ctx.emit({ type: 'skip', provider: 'wan', reason: 'no usable WAN_<n>_ENDPOINT + WAN_<n>_API_KEY entries' });
  return pool;
}

// fetchGuarded would hold the key back from this origin (EPROXYKEY): http that an env proxy carries.
const proxyHolds = (origin) => Boolean(origin) && keyHeldBack(new URL(origin));
const HELD_BACK = 'the endpoint is http and the environment sends http through a proxy, so the key is held back (EPROXYKEY); name the host in NO_PROXY or use https';

// Why an entry cannot take a leg here, or null: a malformed field, or a key the env proxy would carry.
function entryRefusal(e) {
  const field = malformedField(e);
  if (field) return { tag: field, reason: `${field} is malformed (not an https URL / not one model id)` };
  return proxyHolds(e.endpoint) ? { tag: 'EPROXYKEY', reason: HELD_BACK } : null;
}

function everyEntryRefused(refusals) {
  const held = refusals.some(([, r]) => r.tag === 'EPROXYKEY');
  const list = refusals.map(([e, r]) => `${e.label} ${r.tag}`).join(', ');
  return stopError('invalid_request', `every WAN entry is ${held ? 'malformed or held back' : 'malformed'} (${list}); fix the env file${held ? ' or the proxy setting' : ''} — nothing was sent, and Sora was not used`, { provider: 'wan' });
}

// Wait when a key frees up soon: an in-flight slot always, a cooldown only within maxRateWaitMs.
async function waitForKey(ctx, pick) {
  if (!pick.busy && (pick.waitMs == null || pick.waitMs > ctx.maxRateWaitMs)) return false;
  ctx.emit({ type: 'wait', provider: 'wan', ms: pick.waitMs, reason: pick.busy ? 'every usable key is at its in-flight limit' : 'every usable key is cooling down' });
  await ctx.sleep(pick.waitMs);
  return true;
}

function poolUnavailable(ctx, reason) {
  const summary = poolSummary({ creds: ctx.creds, statePath: ctx.statePath, now: ctx.now() });
  ctx.emit(reason ? { type: 'pool-unavailable', provider: 'wan', reason, summary } : { type: 'pool-unavailable', provider: 'wan', summary });
  return null;
}

// One paid submission on one key. Returns {clip} or {fail} (the task provably produced nothing);
// throws when resubmitting could bill the leg twice.
async function attemptOnKey(ctx, e, parameters, attempt) {
  updateEntry(ctx.statePath, e, (st) => ({ ...st, lastUsedAt: ctx.now() }), ctx.emit);
  inflight.set(e.fp, (inflight.get(e.fp) || 0) + 1);
  try {
    ctx.emit({ type: 'submit', provider: 'wan', label: e.label, model: e.model, attempt });
    const c = await wanCreateTask({ entry: e, prompt: ctx.prompt, firstFramePng: ctx.firstFramePng, lastFramePng: ctx.lastFramePng, parameters });
    assertSubmitSettled(e, c);
    if (c.taskId) return await finishWanTask(ctx, e, c.taskId, parameters);
    return { fail: { code: c.code, status: c.status, retryAfterMs: c.retryAfterMs, message: c.message } };
  } finally {
    inflight.set(e.fp, Math.max(0, (inflight.get(e.fp) || 1) - 1));
  }
}

// A submission whose fate is unknown must not go to another key: the request may have reached the
// server, and a second key would bill the same leg twice.
function assertSubmitSettled(e, c) {
  if (c.status === 0 && !c.preSend) {
    throw stopError('submit_unknown', `WAN submit to ${e.label} got no usable answer (${c.message || 'network error'}); the task may exist — check the Model Studio console before resubmitting`, { provider: 'wan', label: e.label });
  }
  if (!c.taskId && (c.ok || (c.status >= 500 && !codeKind(c.code)))) {
    // a 2xx without task_id, or a 5xx without a code the pool knows (a bare gateway 5xx, a new
    // server code): the backend may have accepted the task
    throw stopError('submit_unknown', `WAN submit to ${e.label} got an ambiguous answer (HTTP ${c.status}, no task_id); the task may exist — check the Model Studio console before resubmitting`, { provider: 'wan', label: e.label, status: c.status });
  }
}

// A provable non-start: moderation and request errors end the leg; key problems are recorded so
// the next pick avoids that key.
function recordFailure(ctx, e, fail) {
  const kind = classifyWanError(fail);
  ctx.emit({ type: 'fail', provider: 'wan', label: e.label, kind, code: fail.code, status: fail.status });
  if (kind === 'content') throw new ContentRejectedError('wan', fail.code, fail.message);
  if (kind === 'invalid_request') {
    throw stopError('invalid_request', `WAN rejected the request (${fail.code || `HTTP ${fail.status}`}): ${fail.message || ''}`, { provider: 'wan', code: fail.code, label: e.label });
  }
  applyFailure(ctx.statePath, e, kind, fail, ctx.now(), ctx.creds, ctx.emit);
}

function soraConn(creds) {
  return {
    endpoint: creds.AZURE_SORA_ENDPOINT, key: creds.AZURE_SORA_API_KEY,
    apiVersion: creds.AZURE_SORA_API_VERSION || 'preview', model: creds.AZURE_SORA_DEPLOYMENT || 'sora-2',
  };
}

// ---------------------------------------------------------------------------
// Sora retirement (HTTP 410). A 410 on the submit is the model's retirement at once. A 410 on a poll
// or a download may also be a job that expired, so it counts only when the free deployment probe says
// retired. The record keeps Sora from being sent the next legs for 24 h.
// ---------------------------------------------------------------------------

const SORA_LABEL = 'AZURE_SORA';
const SORA_RETIRED_TTL_MS = 24 * 3_600_000;
// The Sora record's name in the state file: endpoint origin and deployment, never the key.
const soraFp = (conn) => `sora:${crypto.createHash('sha256').update(`${originOf(conn.endpoint)}\n${conn.model}`).digest('hex').slice(0, 16)}`;

function retiredIn(state, conn, t) {
  const st = state.entries[soraFp(conn)];
  return st?.status === 'retired' && t - st.retiredAt < SORA_RETIRED_TTL_MS ? st : null;
}

function recordSoraRetired(ctx, conn, stage) {
  const t = ctx.now();
  updateEntry(ctx.statePath, { fp: soraFp(conn), label: SORA_LABEL }, (st) => ({ ...st, status: 'retired', retiredAt: t, reason: `HTTP 410 (${stage})` }), ctx.emit);
  ctx.emit({ type: 'fail', provider: 'sora', label: SORA_LABEL, kind: 'retired', status: 410, stage });
}

const soraWhere = (conn) => `Sora deployment ${isModelId(conn.model) ? conn.model : '(invalid model)'} on ${hostOf(originOf(conn.endpoint))}`;
const SORA_RETIRED_NEXT = "add a WAN key (3d-intro-setup), or deploy a newer Sora model and clear the record with resetPoolState({ labels: ['AZURE_SORA'] })";

function soraRetiredStop(conn, stage, taskId) {
  const job = taskId ? `job ${taskId} may have billed` : 'no job was made';
  return stopError('retired', `${soraWhere(conn)} is retired (HTTP 410 on the ${stage}); ${job}; Sora is skipped for 24 h — ${SORA_RETIRED_NEXT}`, { provider: 'sora', label: SORA_LABEL, status: 410, ...(taskId ? { taskId } : {}) });
}

// Sora was skipped for its record, and no other provider took the leg.
function soraSkippedStop(conn, rec) {
  return stopError('retired', `${soraWhere(conn)} was recorded retired (${rec.reason}) at ${new Date(rec.retiredAt).toISOString()}, and no WAN key could take the leg; nothing was sent — ${SORA_RETIRED_NEXT}`, { provider: 'sora', label: SORA_LABEL, retiredAt: rec.retiredAt });
}

// One free probe per process and deployment.
const soraProbes = new Map();
function probeSoraOnce(conn, now) {
  const fp = soraFp(conn);
  if (!soraProbes.has(fp)) {
    soraProbes.set(fp, probeSoraDeployment({ endpoint: conn.endpoint, key: conn.key, deployment: conn.model, now }).catch(() => ({ state: 'unknown', status: null })));
  }
  return soraProbes.get(fp);
}

// The retired stop for a 410 on a poll or a download when the probe confirms it, else null.
async function confirmRetired(ctx, conn, stage, jobId) {
  const p = await probeSoraOnce(conn, ctx.now);
  ctx.emit({ type: 'probe', provider: 'sora', label: SORA_LABEL, stage, state: p.state, status: p.status ?? null });
  if (p.state !== 'retired') return null;
  recordSoraRetired(ctx, conn, stage);
  return soraRetiredStop(conn, stage, jobId);
}

// Poll an accepted Sora job to a downloaded clip; same stop rules as finishWanTask.
async function finishSoraJob(ctx, jobId, secs) {
  const conn = soraConn(ctx.creds);
  const t0 = ctx.now();
  const st = await pollSoraJob(ctx, conn, jobId);
  if (st && SORA_FAILED.has(st.status)) throw soraFailure(st, jobId);
  if (!st || !SORA_DONE.has(st.status)) {
    throw stopError('timeout', `Sora job ${jobId} still ${st?.status ?? 'unknown'} after polling for ${ctx.now() - t0} ms; resume with resumeClip`, { provider: 'sora', taskId: jobId, label: 'AZURE_SORA', seconds: secs });
  }
  const mp4 = await downloadSoraClip(ctx, conn, jobId, secs);
  ctx.emit({ type: 'done', provider: 'sora', label: 'AZURE_SORA', taskId: jobId });
  return { mp4, provider: 'sora', label: 'AZURE_SORA', model: conn.model, seconds: secs, taskId: jobId, usage: null };
}

// pollVideo throws on a 4xx other than 408/429 (the job is gone, or the key is refused): such a job
// never turns terminal, so the leg ends at once as task_lost instead of polling to the deadline. A 410
// the deployment probe calls retired ends it as retired.
async function pollSoraJob(ctx, conn, jobId) {
  const interval = Math.max(0, ctx.pollIntervalMs);
  try {
    return await pollVideo({
      endpoint: conn.endpoint, key: conn.key, id: jobId, apiVersion: conn.apiVersion, sleep: ctx.sleep, now: ctx.now,
      intervalMs: interval, maxTicks: Math.max(1, Math.ceil(ctx.pollTimeoutMs / Math.max(1, interval))), timeoutMs: ctx.pollTimeoutMs,
      onTick: (s, i) => ctx.emit({ type: 'poll', provider: 'sora', taskId: jobId, status: s?.status, tick: i }),
    });
  } catch (e) {
    if (!e.status) throw e;
    const retired = e.status === 410 && await confirmRetired(ctx, conn, 'poll', jobId);
    if (retired) throw retired;
    throw stopError('task_lost', `Sora poll for job ${jobId} failed: HTTP ${e.status}${e.code ? ` ${e.code}` : ''}; check the job in Azure before resubmitting`, { provider: 'sora', taskId: jobId, label: 'AZURE_SORA', status: e.status, code: e.code });
  }
}

function soraFailure(st, jobId) {
  const code = st.error?.code || st.status;
  if (/moderation|content_policy|safety/i.test(`${code} ${st.error?.message || ''}`)) return new ContentRejectedError('sora', code, st.error?.message);
  return stopError('failed', `Sora job ${jobId} ended ${st.status}: ${JSON.stringify(st.error || '')}`, { provider: 'sora', taskId: jobId, code });
}

async function downloadSoraClip(ctx, conn, jobId, secs) {
  try {
    return await downloadVideo({ endpoint: conn.endpoint, key: conn.key, id: jobId, apiVersion: conn.apiVersion });
  } catch (err) {
    const retired = err.status === 410 && await confirmRetired(ctx, conn, 'download', jobId);
    if (retired) throw retired;
    throw stopError('download', `${err.message} for Sora job ${jobId}; resume with resumeClip`, { provider: 'sora', taskId: jobId, label: 'AZURE_SORA', seconds: secs });
  }
}

async function runSora(ctx) {
  const conn = soraConn(ctx.creds);
  const secs = snapSoraSeconds(ctx.seconds);
  if (ctx.lastFramePng) ctx.emit({ type: 'note', provider: 'sora', message: 'Sora takes one input_reference; the last frame is ignored (forward-chaining)' });
  const job = await submitSora(ctx, conn, secs);
  return finishSoraJob(ctx, job.id, secs);
}

const SORA_SUBMIT_TRIES = 5;

// A 429 is a refusal, so retrying it cannot double-bill; a lost connection or a bare 5xx can. Each
// wait is the server's Retry-After, else 30 s doubling, from 1 s to 10 min. A Retry-After longer
// than maxRateWaitMs is not waited out: the leg stops as `rate` at once, as WAN's waits do. A 410 is
// the deployment's retirement: recorded, and the leg stops as `retired`.
async function submitSora(ctx, conn, secs) {
  for (let i = 0; ; i++) {
    try {
      ctx.emit({ type: 'submit', provider: 'sora', label: 'AZURE_SORA', model: conn.model, attempt: i + 1 });
      return await createVideo({
        endpoint: conn.endpoint, key: conn.key, model: conn.model, prompt: ctx.prompt, size: ctx.size, seconds: secs, inputReferencePng: ctx.firstFramePng, apiVersion: conn.apiVersion,
      });
    } catch (e) {
      if (e.status === 410) { recordSoraRetired(ctx, conn, 'submit'); throw soraRetiredStop(conn, 'submit'); }
      if (e.status !== 429 || i >= SORA_SUBMIT_TRIES - 1) throw soraSubmitError(e);
      const want = e.retryAfterMs ?? RATE_BASE_MS * 2 ** i;
      if (want > ctx.maxRateWaitMs) throw soraRateStop(want, ctx.maxRateWaitMs, e.retryAfterMs != null);
      const ms = Math.min(RATE_MAX_MS, Math.max(RETRY_MIN_MS, want));
      ctx.emit({ type: 'wait', provider: 'sora', ms, reason: 'HTTP 429' });
      await ctx.sleep(ms);
    }
  }
}

// The stop for a Sora 429 that asks for a longer wait than the caller allows; no job was made.
function soraRateStop(waitMs, maxRateWaitMs, asked) {
  const wait = asked ? `with a Retry-After of ${Math.ceil(waitMs / 1000)} s` : `again, and its next wait (${Math.ceil(waitMs / 1000)} s) is`;
  return stopError('rate', `Sora answered HTTP 429 ${wait}, past maxRateWaitMs (${maxRateWaitMs} ms); no job was made; wait, then generate the leg again`, { provider: 'sora', status: 429, retryAfterMs: asked ? waitMs : null });
}

// The stop for a Sora submit that made no job, or may have made one.
function soraSubmitError(e) {
  if (/moderation|content_policy|safety/i.test(e.message)) return new ContentRejectedError('sora', 'moderation', e.message);
  if (e.status === 429) {
    return stopError('rate', `Sora still answered HTTP 429 after ${SORA_SUBMIT_TRIES} tries; no job was made — wait, then generate the leg again`, { provider: 'sora', status: 429 });
  }
  if (e.status === 404) {
    // only the status and the code field are read: a message is no contract
    return stopError('invalid_request', `${e.message}; the deployment name may be wrong, or the deployment was removed after its model retired — check AZURE_SORA_DEPLOYMENT (3d-intro-setup §4 checks it for free)`, { provider: 'sora', status: 404, code: e.code || null });
  }
  if (soraMayHaveJob(e)) {
    const answer = e.status === 0 ? e.errno || 'network' : `HTTP ${e.status}`;
    return stopError('submit_unknown', `Sora submit got no usable answer (${answer}); the job may exist — check Azure before resubmitting`, { provider: 'sora', status: e.status });
  }
  return stopError(e.status === 0 ? 'unreachable' : 'invalid_request', e.message, { provider: 'sora', status: e.status });
}

// A lost connection, a 5xx, or a 2xx without an id: the request may have reached Sora.
const soraMayHaveJob = (e) => (e.status === 0 && !PRE_SEND_ERRORS.has(e.errno)) || e.status >= 500 || (e.status >= 200 && e.status < 300);

// Explicit `undefined`/`null` options fall back to the defaults instead of overriding them.
const defined = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null));

function makeCtx(opts) {
  const emit = (e) => { if (typeof opts.onEvent === 'function') opts.onEvent(e); };
  return { ...opts, emit };
}

const DEFAULTS = { size: '720x1280', seconds: 5, pollIntervalMs: 15_000, pollTimeoutMs: 30 * 60_000, maxRateWaitMs: 120_000 };

/**
 * Generate ONE clip: try providers in VIDEO_PROVIDER_ORDER (default wan, sora). WAN rotates its
 * key pool and records exhaustion; when no WAN key is usable, the next provider (Sora) runs.
 * PAID CALL. firstFramePng seeds the clip (forward-chaining); lastFramePng (WAN only) pins the end.
 *
 * Throws (never resubmitting the leg) when retrying could pay twice or cannot help:
 *   ContentRejectedError                moderation — change the prompt/frame
 *   kind 'invalid_request'              malformed request, ModelNotFound, every WAN entry malformed, a
 *                                       Sora endpoint that is not https, or creds from a project key file
 *                                       git tracks (config; nothing is sent)
 *   kind 'timeout' | 'download'         the task exists — call resumeClip({ ..., provider, label, taskId })
 *   kind 'submit_unknown' | 'task_lost' | 'no_video' | 'failed'  outcome unknown — check the console
 *                                       ('failed': the task ended for a reason the pool does not know)
 *   kind 'unreachable'                  Sora host refused the connection (nothing was sent)
 *   kind 'rate'                         Sora kept answering 429, or asked (Retry-After, err.retryAfterMs) for a
 *                                       wait past maxRateWaitMs (no job was made); wait, then call again
 *   kind 'retired'                      the Sora deployment answered 410 (on the submit, or on a poll or a
 *                                       download the free deployment probe confirmed), or was recorded so in
 *                                       the last 24 h and no WAN key could take the leg; add a WAN key, or
 *                                       deploy a newer model and resetPoolState({ labels: ['AZURE_SORA'] })
 * @returns {Promise<{mp4:Buffer, provider:'wan'|'sora', label:string, model:string, seconds:number, taskId:string, usage:object|null}>}
 */
export async function generateClip(opts = {}) {
  const o = { ...DEFAULTS, statePath: defaultStatePath(), sleep: realSleep, now: Date.now, ...defined(opts) };
  if (!o.creds) throw new Error('generateClip: creds required (resolveCreds())');
  // a project key file git tracks may have come with the repository: its endpoint would get the prompt and the frames
  if (o.creds._tracked) {
    throw stopError('invalid_request', `generateClip: the project key file is tracked by git (${o.creds._source}); untrack it (git rm --cached) or use the home key file`);
  }
  if (!o.prompt) throw new Error('generateClip: prompt required');
  const ctx = makeCtx(o);
  const tried = [];
  for (const p of o.order || parseProviderOrder(o.creds.VIDEO_PROVIDER_ORDER)) {
    const clip = await tryProvider(ctx, p, tried);
    if (clip) return clip;
  }
  if (ctx.soraRetired) throw soraSkippedStop(soraConn(o.creds), ctx.soraRetired);
  throw new Error(`generateClip: no video provider available (tried: ${tried.join(', ') || 'none'})`);
}

// One provider's go at the leg: the clip, or null to go on to the next. Sora, once it runs, ends the
// leg (with a clip or a throw). A Sora deployment recorded retired is skipped before anything is sent.
async function tryProvider(ctx, p, tried) {
  if (p === 'wan') {
    tried.push('wan');
    return runWan(ctx);
  }
  if (p !== 'sora' || !soraReady(ctx)) return null;
  const rec = retiredIn(loadPoolState(ctx.statePath), soraConn(ctx.creds), ctx.now());
  if (rec) {
    ctx.emit({ type: 'skip', provider: 'sora', label: SORA_LABEL, reason: 'retired', retiredAt: rec.retiredAt });
    ctx.soraRetired = rec;
    return null;
  }
  tried.push('sora');
  ctx.emit({ type: 'fallback', provider: 'sora', from: tried.slice(0, -1) });
  return runSora(ctx);
}

// Whether Sora can take the leg. Not set up: skipped with an event. An endpoint that is set but not
// https (http only to this machine) stops the leg before the key is sent in the clear.
function soraReady(ctx) {
  const { AZURE_SORA_ENDPOINT: endpoint, AZURE_SORA_API_KEY: key } = ctx.creds;
  if (!endpoint || !key) {
    ctx.emit({ type: 'skip', provider: 'sora', reason: 'AZURE_SORA_ENDPOINT/API_KEY missing' });
    return false;
  }
  if (!originOf(endpoint)) throw stopError('invalid_request', 'AZURE_SORA_ENDPOINT is not an https URL; fix the env file — nothing was sent', { provider: 'sora' });
  if (proxyHolds(originOf(endpoint))) throw stopError('invalid_request', `AZURE_SORA_ENDPOINT: ${HELD_BACK} — nothing was sent`, { provider: 'sora' });
  return true;
}

/**
 * Finish a clip whose task already exists (after a 'timeout' or 'download' error) without
 * submitting anything new. FREE except for the work already billed. Same return shape as
 * generateClip. Pass the error's `seconds` (or the leg's) to have it echoed back in the result.
 */
export async function resumeClip(opts = {}) {
  // no default seconds here: an unknown length is reported from the task's usage, not invented
  const { seconds: _unused, ...defaults } = DEFAULTS;
  const o = { ...defaults, statePath: defaultStatePath(), sleep: realSleep, now: Date.now, ...defined(opts) };
  if (!o.creds || !o.taskId) throw new Error('resumeClip: creds and taskId required');
  const ctx = makeCtx(o);
  if (o.provider !== 'sora') return resumeWan(ctx, o);
  if (!originOf(o.creds.AZURE_SORA_ENDPOINT) || !o.creds.AZURE_SORA_API_KEY) {
    throw stopError('invalid_request', 'resumeClip: resuming a Sora job needs AZURE_SORA_ENDPOINT as an https URL and AZURE_SORA_API_KEY (run 3d-intro-setup); nothing was sent', { provider: 'sora', taskId: o.taskId });
  }
  if (proxyHolds(originOf(o.creds.AZURE_SORA_ENDPOINT))) {
    throw stopError('invalid_request', `resumeClip: AZURE_SORA_ENDPOINT: ${HELD_BACK} — nothing was sent`, { provider: 'sora', taskId: o.taskId });
  }
  return finishSoraJob(ctx, o.taskId, o.seconds == null ? null : snapSoraSeconds(o.seconds));
}

async function resumeWan(ctx, o) {
  const e = loadWanPool(o.creds).find((x) => x.label === o.label);
  if (!e) throw new Error(`resumeClip: ${o.label} is not in the WAN pool (was the key removed?)`);
  if (e.badEndpoint) {
    throw stopError('invalid_request', `resumeClip: ${o.label} endpoint is not an https URL; fix the env file — nothing was sent`, { provider: 'wan', label: o.label, taskId: o.taskId });
  }
  if (proxyHolds(e.endpoint)) {
    throw stopError('invalid_request', `resumeClip: ${o.label}: ${HELD_BACK} — nothing was sent`, { provider: 'wan', label: o.label, taskId: o.taskId });
  }
  const out = await finishWanTask(ctx, e, o.taskId, { duration: Math.round(Number(o.seconds) || 0) || null });
  if (out.clip) return out.clip;
  throw stopError('failed', `WAN task ${o.taskId} (${o.label}) ended ${out.fail.code}: ${out.fail.message || ''}; it produced no clip — generate the leg again`, { provider: 'wan', taskId: o.taskId, label: o.label, code: out.fail.code });
}
