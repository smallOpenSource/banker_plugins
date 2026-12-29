// HAR 를 응답 표(JSON)로 바꾸는 도구. Node 내장 모듈만 사용(Node 16.7 이상).
// 사용: node har-to-mock.mjs <입력.har>... --out <응답표.json> [옵션]. --help 는 사용법을 표준 출력에 내고 종료 0
// 종료 코드: 0 통과, 1 실패(쓸 경로가 하나도 없음, 페이지를 옮겨 본문을 잃은 녹화), 2 판정 불가(인자 오류, 입력 못 읽음, 깨진 HAR, --out 이 입력을 덮어씀, 쓰기 실패)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { outputConflict, printResult, reportFailure, writeJson } from "./common.mjs";

const MASK = "***";
const BASE_STRIP = ["authorization", "cookie", "set-cookie", "proxy-authorization"];
const STATIC_TYPES = ["document", "stylesheet", "script", "image", "font", "media", "manifest", "texttrack"];

class UsageError extends Error {}

const USAGE = [
  "쓰기: node har-to-mock.mjs <입력.har> --out <응답표.json>",
  "  [--api <경로 접두사>]...          기본: xhr, fetch 자원과 JSON, 글 응답 전부. 앞 슬래시는 빼도 됨(api). api 는 /api 와 /api/... 에만 맞음",
  "  [--origin <origin>]...            기본: 첫 문서 요청의 origin",
  "  [--strip-headers a,b]             기본 제거 4종(Authorization, Cookie, Set-Cookie, Proxy-Authorization)에 더함",
  "  [--redact-keys k1,k2] [--redact-file <키 목록 파일>]",
  "  [--keep-headers content-type,...] 기본: content-type 만",
  "  [--max-body-kb N] [--allow-lost] [--help]",
  "입력 .har 을 여럿 주면 시간순으로 합침. 같은 요청이 여러 파일에 있으면 하나만 남기고 본문이 있는 쪽을 씀",
  "--allow-lost: 개발자 도구가 페이지를 옮긴 뒤 본문을 잃은 녹화도 응답 표로 씀. 잃은 요청은 빈 본문이나 뒤의 답이 됨",
  "종료: 0 통과, 1 쓸 경로가 하나도 없거나 페이지를 옮겨 본문을 잃은 녹화, 2 인자 오류, 입력 못 읽음, 깨진 HAR, --out 이 입력을 덮어씀, 쓰기 실패",
].join("\n");

const splitList = (s) => String(s).split(",").map((x) => x.trim()).filter(Boolean);

// 인자 해석(직접 구현). 값을 받는 옵션과 되풀이 가능한 옵션을 표로 둠
const OPTION_DEFS = {
  "--out": { key: "out" },
  "--api": { key: "api", multi: true },
  "--origin": { key: "origin", multi: true },
  "--strip-headers": { key: "strip" },
  "--redact-keys": { key: "redactKeys" },
  "--redact-file": { key: "redactFile" },
  "--keep-headers": { key: "keep" },
  "--max-body-kb": { key: "maxBodyKb" },
};

export function parseCli(argv) {
  const opts = { inputs: [], api: [], origin: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help") return { help: true };
    if (a === "--allow-lost") {
      opts.allowLost = true;
      continue;
    }
    if (!a.startsWith("--")) {
      opts.inputs.push(a);
      continue;
    }
    const def = OPTION_DEFS[a];
    if (!def) throw new UsageError("알 수 없는 옵션: " + a);
    if (i + 1 >= argv.length) throw new UsageError("값이 없습니다: " + a);
    const v = argv[++i];
    if (def.multi) opts[def.key].push(v);
    else opts[def.key] = v;
  }
  if (!opts.inputs.length) throw new UsageError("입력 .har 경로가 없습니다");
  if (!opts.out) throw new UsageError("--out 경로가 없습니다");
  return checkValues(opts);
}

function checkValues(opts) {
  opts.api = opts.api.map(apiPrefix);
  const kb = opts.maxBodyKb;
  if (kb !== undefined && !(kb.trim() && Number.isFinite(Number(kb)) && Number(kb) >= 0)) {
    throw new UsageError("--max-body-kb 는 0 이상 숫자여야 합니다: " + kb);
  }
  return opts;
}

// Git Bash(MSYS)는 / 로 시작하는 인자를 C:/Program Files/Git/api 꼴로 바꿔 넘김. 그대로 쓰면 맞는 경로가 0개
function apiPrefix(v) {
  if (/^[a-z]:([\\/]|$)/i.test(v)) {
    throw new UsageError("--api 값이 Windows 경로입니다: " + v +
      ". Git Bash 가 /api 를 바꾼 것이면 앞 슬래시 없이 --api api 로 주거나 명령 앞에 MSYS_NO_PATHCONV=1 을 두세요");
  }
  return v.startsWith("/") ? v : "/" + v;
}

function loadRedactKeys(opts) {
  const keys = splitList(opts.redactKeys || "");
  if (opts.redactFile) {
    let text;
    try {
      text = fs.readFileSync(opts.redactFile, "utf8");
    } catch (e) {
      throw new UsageError("키 목록 파일을 읽지 못했습니다: " + opts.redactFile);
    }
    text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).forEach((l) => keys.push(l));
  }
  return new Set(keys.map((k) => k.toLowerCase()));
}

// 깊은 JSON 의 가릴 키 값을 "***" 로 바꿈. 바꾼 수를 돌려줌
function maskDeep(node, keys, counter) {
  if (Array.isArray(node)) {
    node.forEach((v, i) => {
      node[i] = maskDeep(v, keys, counter);
    });
  } else if (node && typeof node === "object") {
    for (const k of Object.keys(node)) {
      if (keys.has(k.toLowerCase())) {
        node[k] = MASK;
        counter.n++;
      } else {
        node[k] = maskDeep(node[k], keys, counter);
      }
    }
  }
  return node;
}

// query 문자열: 키 값 모두 가림 대상 적용 후 정렬
function normalizeQuery(search, keys, counter) {
  const parts = search.replace(/^\?/, "").split("&").filter(Boolean).map((p) => {
    const eq = p.indexOf("=");
    const name = eq < 0 ? p : p.slice(0, eq);
    let dec = name;
    try {
      dec = decodeURIComponent(name.replace(/\+/g, " "));
    } catch (e) {
      // 풀 수 없는 이름은 적힌 그대로 견줌
    }
    if (!keys.has(dec.toLowerCase())) return p;
    counter.n++;
    return name + "=" + MASK;
  });
  return parts.sort().join("&");
}

// 비밀 머리 제거 수를 세고, 남길 머리만 소문자 이름으로 돌려줌
function filterHeaders(list, strip, keep, counter) {
  const out = {};
  for (const h of list || []) {
    const name = String(h.name).toLowerCase();
    if (strip.has(name)) counter.n++;
    else if (keep.has(name)) out[name] = h.value;
  }
  return out;
}

function countStripped(list, strip, counter) {
  for (const h of list || []) if (strip.has(String(h.name).toLowerCase())) counter.n++;
}

const headerOf = (list, name) => {
  const hit = (list || []).find((h) => String(h.name).toLowerCase() === name);
  return hit ? String(hit.value) : "";
};

function isWebsocket(entry, url) {
  return url.protocol === "ws:" || url.protocol === "wss:" || entry._resourceType === "websocket";
}

// 접두사와 같거나 그 아래 경로인지. /api 는 /apiary.js 에 맞지 않음
function underPrefix(pathname, prefix) {
  const p = prefix.replace(/\/+$/, "");
  return pathname === p || pathname.startsWith(p + "/");
}

function isApi(entry, url, content, opts) {
  if (opts.api.length) return opts.api.some((p) => underPrefix(url.pathname, p));
  const type = entry._resourceType;
  if (type === "xhr" || type === "fetch") return true;
  if (type && STATIC_TYPES.includes(type)) return false;
  const mime = String(content.mimeType || "").toLowerCase();
  return mime.includes("json") || (mime.startsWith("text/") && !/html|css|javascript/.test(mime));
}

// 글(JSON, text/*, javascript, xml) 응답인지
const isTextMime = (mime) => /json|^text\/|javascript|xml/i.test(mime || "");

// 본문을 응답 표 형식으로. 글 응답은 base64 여도 풀어서 가릴 키를 찾고,
// 가린 것이 있으면 공백 없이 다시 직렬화해 utf8 글로 저장. 가릴 것이 없으면 원문 그대로 둠
function buildBody(content, keys, counter) {
  const raw = content.text || "";
  const isB64 = content.encoding === "base64";
  const original = { body: raw, enc: isB64 ? "base64" : "utf8" };
  if (!keys.size || !isTextMime(content.mimeType)) return original;
  try {
    const text = isB64 ? Buffer.from(raw, "base64").toString("utf8") : raw;
    const before = counter.n;
    const masked = maskDeep(JSON.parse(text), keys, counter);
    if (counter.n > before) return { body: JSON.stringify(masked), enc: "utf8" };
  } catch (e) {
    // JSON 이 아니면 원문 그대로 둠
  }
  return original;
}

// 접두사 = --api 값과 응답 표 경로들의 서로 다른 첫 마디의 합집합
function collectPrefixes(routes, api) {
  const set = new Set(api);
  for (const r of routes) {
    const first = "/" + r.path.split("/")[1];
    if (first !== "/") set.add(first);
  }
  return Array.from(set);
}

function newTotals() {
  return {
    skipped: { static: 0, websocket: 0, noContent: 0, tooLarge: 0, otherOrigin: 0, preflight: 0 },
    headers: { n: 0 },
    keys: { n: 0 },
  };
}

// 새 문서를 연 요청인지. 자원 종류는 개발자 도구만 적고 iframe 도 document 로 적으므로 요청 머리를 먼저 봄
function isDocument(entry) {
  const { method, headers } = entry.request;
  const dest = headerOf(headers, "sec-fetch-dest");
  if (dest) return dest === "document";
  if (entry._resourceType) return entry._resourceType === "document";
  return method.toUpperCase() === "GET" && /^text\/html/i.test(headerOf(headers, "accept"));
}

// 페이지의 origin = 첫 문서 요청의 origin
function pageOriginOf(entries) {
  const doc = entries.find(isDocument) || entries[0];
  return new URL(doc.request.url).origin;
}

function pickOrigins(entries, opts) {
  if (opts.origin.length) return new Set(opts.origin.map((o) => o.replace(/\/+$/, "")));
  return new Set([pageOriginOf(entries)]);
}

const isOk = (status) => status >= 200 && status < 300;

// 개발자 도구는 재검증된 조회를 304 와 캐시의 본문으로 적음. 앱은 그 응답을 200 으로 받음
const isRevalidated = (entry) => entry.response.status === 304 && Boolean(entry.response.content.text);
const statusOf = (entry) => (isRevalidated(entry) ? 200 : entry.response.status);

// 녹화한 상태 글. HTTP/2 는 빈 글. 재검증된 조회는 앱이 처음 받은 200 의 글로
function statusTextOf(entry) {
  const text = entry.response.statusText;
  if (typeof text !== "string") return null;
  return { statusText: isRevalidated(entry) && text ? "OK" : text };
}

// 304 에는 content-type 이 없을 수 있어 그때만 content.mimeType 을 씀
function headersOf(entry) {
  const { headers, content } = entry.response;
  const list = headers || [];
  if (!isRevalidated(entry) || !content.mimeType || list.some((h) => String(h.name).toLowerCase() === "content-type")) return headers;
  return list.concat({ name: "Content-Type", value: content.mimeType });
}

// 본문이 있어야 하는데 녹화되지 않은 2xx. playwright 는 앱이 읽지 않은 본문의 text 를 적지 않음
function isBodyMissing(entry) {
  const { content } = entry.response;
  const status = statusOf(entry);
  if (typeof content.text === "string" || content.size === 0) return false;
  return isOk(status) && status !== 204 && status !== 205 && entry.request.method.toUpperCase() !== "HEAD";
}

// 서버가 계속 보내는 응답(SSE) 가운데 재생할 수 없는 것. EventSource 는 단일 파일에서 늘 막힘. fetch 로 끝까지 받은 것은 보통 응답처럼 넣음
function isEventStream(entry) {
  const { content } = entry.response;
  if (!/^text\/event-stream/i.test(content.mimeType || headerOf(entry.response.headers, "content-type"))) return false;
  return !content.text || entry._resourceType === "eventsource";
}

// 건너뛸 사유를 돌려줌. 없으면 null
function skipReason(entry, url, origins, opts) {
  const { content } = entry.response;
  if (isWebsocket(entry, url)) return "websocket";
  if (!origins.has(url.origin)) return "otherOrigin";
  if (entry.request.method.toUpperCase() === "OPTIONS") return "preflight";
  if (!isApi(entry, url, content, opts)) return "static";
  if (isEventStream(entry)) return "eventStream";
  // 2xx 의 빈 본문(DELETE 204 등)은 상태와 빈 본문으로 넣음. 그 밖의 빈 본문만 건너뜀
  if (!content.text && !isOk(statusOf(entry))) return "noContent";
  return isTooLarge(content, opts) ? "tooLarge" : null;
}

function isTooLarge(content, opts) {
  const kb = (Buffer.byteLength(content.text || "", content.encoding === "base64" ? "base64" : "utf8")) / 1024;
  return Boolean(opts.maxBodyKb) && kb > Number(opts.maxBodyKb);
}

// 항목 하나의 형식 검사. 틀리면 사용자 오류(스택 없이 종료 2)
function validateEntry(e, i) {
  const found = ENTRY_CHECKS.find(([isBad]) => isBad(e));
  if (found) throw new UsageError("HAR entries[" + i + "] 형식이 틀렸습니다: " + found[1]);
}

function isBadUrl(u) {
  try {
    new URL(u);
    return false;
  } catch (err) {
    return true;
  }
}

// [틀림 판정, 사유]. 위에서부터 차례로 검사
const ENTRY_CHECKS = [
  [(e) => !e || typeof e !== "object", "항목이 객체가 아닙니다"],
  [(e) => Number.isNaN(Date.parse(e.startedDateTime)), "startedDateTime 이 없거나 날짜가 아닙니다"],
  [(e) => !e.request || typeof e.request.method !== "string", "request.method 가 없습니다"],
  [(e) => isBadUrl(e.request.url), "request.url 이 올바른 주소가 아닙니다"],
  [(e) => !e.response || typeof e.response.status !== "number", "response.status 가 없습니다"],
  [(e) => !e.response.content || typeof e.response.content !== "object", "response.content 가 없습니다"],
];

const startOf = (entry) => Date.parse(entry.startedDateTime);

function firstStartMs(entries) {
  if (!entries.length) return 0;
  return entries.reduce((m, e) => Math.min(m, startOf(e)), Infinity);
}

// 검사한 항목들. where 는 입력이 여럿일 때 오류에 적을 파일 이름
function entriesOf(har, where) {
  const entries = har && har.log && har.log.entries;
  try {
    if (!Array.isArray(entries)) throw new UsageError("HAR 에 log.entries 배열이 없습니다");
    entries.forEach(validateEntry);
  } catch (e) {
    throw where ? new UsageError(where + ": " + e.message) : e;
  }
  return entries;
}

// 답한 뒤에 뒤에서 새로 받는 워커도 있어, 화면의 조회가 끝나고 이만큼 안에 시작한 것까지 그 조회의 것으로 봄
const WORKER_LAG_MS = 1000;

function isWorkerCopy(page, entry) {
  const from = startOf(page);
  const at = startOf(entry);
  return page.request.method === entry.request.method && page.request.url === entry.request.url &&
    at >= from - 100 && at <= from + (page.time || 0) + WORKER_LAG_MS;
}

// 서비스 워커가 스스로 보낸 요청인지 보는 함수. 워커를 거친 조회는 화면이 받은 답과 워커가 서버에서 받은 답이 둘 다 적혀, 그대로 넣으면 답이 한 번씩 밀림.
// playwright 는 워커의 요청에만 pageref 가 없음. 개발자 도구는 전용 Worker 의 요청에도 없어, 워커를 거쳤다고 적힌 같은 조회에 붙은 것만 가림
function workerRequestTest({ creator, entries }) {
  if (/playwright/i.test(creator && creator.name)) {
    const hasPages = entries.some((e) => e.pageref);
    return (e) => hasPages && !e.pageref && !e._apiRequest;
  }
  const via = entries.filter((e) => e.response._fetchedViaServiceWorker === true);
  return (e) => !e.pageref && e.response._fetchedViaServiceWorker === false && via.some((p) => isWorkerCopy(p, e));
}

function withoutWorkerRequests(har, where) {
  const entries = entriesOf(har, where);
  const isWorker = workerRequestTest(har.log);
  return { log: Object.assign({}, har.log, { entries: entries.filter((e) => !isWorker(e)) }) };
}

const hasBody = (entry) => Boolean(entry.response.content.text);

// 항목마다 시각, method, 주소와 그 파일 안의 차례. 다시 저장한 파일의 같은 요청은 같은 글이 됨
function entryIds(entries) {
  const seen = new Map();
  return entries.map((e) => {
    const id = [e.startedDateTime, e.request.method, e.request.url].join(" ");
    seen.set(id, (seen.get(id) || 0) + 1);
    return id + " " + seen.get(id);
  });
}

// HAR 여럿을 시간순 하나로. 같은 요청은 하나만 남기고 본문이 있는 쪽을 씀(로그 보존을 켜고 여러 번 저장하면 앞 페이지의 본문이 뒤 파일에 없음)
function mergeHars(hars, names) {
  const kept = new Map();
  hars.forEach((har, i) => {
    const entries = entriesOf(har, names && names[i]);
    entryIds(entries).forEach((id, k) => {
      if (!kept.has(id) || (!hasBody(kept.get(id)) && hasBody(entries[k]))) kept.set(id, entries[k]);
    });
  });
  return { log: { entries: Array.from(kept.values()).sort((a, b) => startOf(a) - startOf(b)) } };
}

const routeId = (method, url, query) => method + " " + url.origin + url.pathname + "?" + query;

function addRoute(routes, entry, url, ctx) {
  const { keys, strip, keep, totals, startMs } = ctx;
  countStripped(entry.request.headers, strip, totals.headers);
  const query = normalizeQuery(url.search, keys, totals.keys);
  const method = entry.request.method.toUpperCase();
  const id = routeId(method, url, query);
  if (!routes.has(id)) routes.set(id, { origin: url.origin, route: { method, path: url.pathname, query, seq: [] } });
  routes.get(id).route.seq.push(Object.assign(
    { status: statusOf(entry) }, statusTextOf(entry), { headers: filterHeaders(headersOf(entry), strip, keep, totals.headers) },
    buildBody(entry.response.content, keys, totals.keys),
    { t: Date.parse(entry.startedDateTime) - startMs },
    isBodyMissing(entry) ? { bodyMissing: true } : null,
  ));
}

// 같은 경로에 본문이 있는 2xx 녹화가 있으면 본문 없는 항목은 빼고, 뺀 것이 있을 때만 그 수를 skipped 에 적음.
// 뺀 경로를 돌려줌. first 는 첫 답을 뺐는지(첫 화면이 뒤의 답으로 그려짐)
function dropMissingBodies(found, skipped) {
  const out = [];
  for (const { route } of found) {
    if (!route.seq.some((s) => s.body && isOk(s.status))) continue;
    const kept = route.seq.filter((s) => !s.bodyMissing);
    const count = route.seq.length - kept.length;
    if (!count) continue;
    skipped.bodyMissing = (skipped.bodyMissing || 0) + count;
    out.push({ route, count, first: Boolean(route.seq[0].bodyMissing) });
    route.seq = kept;
  }
  return out;
}

// origin 이 둘 이상이면 경로마다 origin 을 적고 페이지의 origin 을 함께 돌려줌. 하나면 적지 않음
function originFields(found, entries) {
  if (new Set(found.map((f) => f.origin)).size < 2) return { list: found.map((f) => f.route), page: null };
  return { list: found.map((f) => Object.assign({ origin: f.origin }, f.route)), page: { pageOrigin: pageOriginOf(entries) } };
}

export function convert(har, opts, harName) {
  return convertAll(har, opts, harName).table;
}

// {table: 응답 표, dropped: 본문이 없어 뺀 경로, streams: 재생할 수 없는 SSE 경로}
function convertAll(har, opts, harName) {
  const entries = entriesOf(har);
  const keys = loadRedactKeys(opts);
  const strip = new Set(BASE_STRIP.concat(splitList(opts.strip || "").map((s) => s.toLowerCase())));
  const keep = new Set(splitList(opts.keep || "content-type").map((s) => s.toLowerCase()));
  const totals = newTotals();
  const streams = [];
  const routes = new Map();
  const startMs = firstStartMs(entries);
  const origins = entries.length ? pickOrigins(entries, opts) : new Set();
  for (const entry of entries) {
    const url = new URL(entry.request.url);
    const reason = skipReason(entry, url, origins, opts);
    if (reason === "eventStream") streams.push(entry.request.method.toUpperCase() + " " + url.pathname + url.search);
    if (reason) {
      totals.skipped[reason] = (totals.skipped[reason] || 0) + 1;
      continue;
    }
    addRoute(routes, entry, url, { keys, strip, keep, totals, startMs });
  }
  const found = Array.from(routes.values());
  const dropped = dropMissingBodies(found, totals.skipped);
  const { list, page } = originFields(found, entries);
  const first = startMs ? new Date(startMs).toISOString() : "";
  const table = Object.assign({
    version: 1,
    source: { har: harName, entries: entries.length, firstRequestAt: first },
    clock: { recorded: first },
    apiPrefixes: collectPrefixes(list, opts.api),
  }, page, {
    routes: list,
    skipped: totals.skipped,
    redacted: { headers: totals.headers.n, keys: totals.keys.n },
  });
  return { table, dropped, streams };
}

// ---------- 녹화가 모자란 곳 ----------

// 응답 표에 들어갈 요청인지. 본문 없는 오류 응답도 앱이 부른 API 로 셈
function isTableEntry(entry, origins, opts) {
  const reason = skipReason(entry, new URL(entry.request.url), origins, opts);
  return reason === null || reason === "noContent";
}

// 개발자 도구는 문서가 바뀐 뒤 앞 문서의 응답 본문을 내주지 않음. 크기는 남고 글만 없음(playwright 는 크기도 -1)
function isLostBody(entry, lastDocMs) {
  const { content } = entry.response;
  return typeof content.text !== "string" && content.size > 0 && entry.request.method.toUpperCase() !== "HEAD" && startOf(entry) < lastDocMs;
}

const isWrite = (entry) => !/^(GET|HEAD|OPTIONS)$/i.test(entry.request.method);

// 잃은 조회가 되풀이한 조회인지: 같은 문서에서 이미 본문을 받았고, 그때부터 다음에 받은 본문까지 저장 요청이 없음. 빼도 앞뒤의 답이 같은 상태라
// 화면이 달라지지 않음. 주기적으로 조회하는 앱은 옮기기 전마다 저장해도 저장과 이동 사이의 조회를 잃음
function isRepeat(entry, sameBodies, docs, apis) {
  const at = startOf(entry);
  const latest = (list) => list.map(startOf).filter((t) => t <= at).reduce((a, b) => Math.max(a, b), 0);
  const from = latest(sameBodies);
  const until = sameBodies.map(startOf).filter((t) => t > at).reduce((a, b) => Math.min(a, b), Infinity);
  const end = until === Infinity ? at : until;
  return from > latest(docs) && !apis.some((e) => isWrite(e) && startOf(e) >= from && startOf(e) <= end);
}

// 잃은 본문. fatal 은 다른 녹화로 메울 수 없는 것: 같은 요청의 본문이 어디에도 없거나, 그 사이에 저장이 있어 뒤의 답이 다른 상태
function lostBodies(apis, docs) {
  const lastDocMs = docs.length ? startOf(docs[docs.length - 1]) : 0;
  const lost = apis.filter((e) => isLostBody(e, lastDocMs));
  if (!lost.length) return null;
  const idOf = (e) => e.request.method.toUpperCase() + " " + e.request.url.split("#")[0];
  const saved = apis.some((e) => isWrite(e) && startOf(e) < lastDocMs);
  const bodies = new Map(lost.map((e) => [idOf(e), []]));
  apis.filter((e) => hasBody(e) && bodies.has(idOf(e))).forEach((e) => bodies.get(idOf(e)).push(e));
  const fatal = lost.some((e) => {
    const same = bodies.get(idOf(e));
    return !same.length || (saved && !isRepeat(e, same, docs, apis));
  });
  return { kind: "lostBodies", fatal, paths: lost.map(shortPath) };
}

function shortPath(entry) {
  const url = new URL(entry.request.url);
  return entry.request.method.toUpperCase() + " " + url.pathname + url.search;
}

// 파일마다 첫 문서가 어느 페이지에서 왔는지(Referer) 보고, 그 페이지가 앞의 녹화에 없으면 그 경로. 앞의 요청들이 적은 Referer 도
// 본 페이지로 셈(pushState 로 바꾼 주소)
function unseenPages(files, entries) {
  const pathOf = (u, origin) => (u && !isBadUrl(u) && new URL(u).origin === origin ? new URL(u).pathname : null);
  const out = files.map((file) => {
    const doc = file.find(isDocument);
    if (!doc) return null;
    const { origin, pathname } = new URL(doc.request.url);
    const from = pathOf(headerOf(doc.request.headers, "referer"), origin);
    if (from === null || from === pathname) return null;
    const before = entries.filter((e) => startOf(e) < startOf(doc));
    const seen = before.some((e) => pathOf(isDocument(e) ? e.request.url : headerOf(e.request.headers, "referer"), origin) === from);
    return seen ? null : from;
  });
  return Array.from(new Set(out.filter((p) => p !== null)));
}

// Chromium 의 개발자 도구는 화면을 붙인 뒤 연 문서를 page_1 부터 셈. 앞 번호가 어느 파일에도 없으면 지워진 기록
function clearedPages(hars) {
  const nums = new Set();
  hars.filter(({ log }) => log.creator && log.creator.name === "WebInspector").forEach(({ log }) => {
    log.entries.forEach((e) => {
      const m = /^page_(\d+)$/.exec(e.pageref);
      if (m) nums.add(Number(m[1]));
    });
  });
  const last = Math.min(Math.max(0, ...nums), 1000);
  return Array.from({ length: last }, (x, i) => i + 1).filter((n) => !nums.has(n)).map((n) => "page_" + n);
}

// 주소가 적힌 페이지인데 요청이 하나도 없는 것. playwright 의 빈 탭은 제목이 주소가 아님
function emptyPages(hars) {
  return hars.flatMap(({ log }) => (Array.isArray(log.pages) ? log.pages : [])
    .filter((p) => p && /^https?:/i.test(p.title) && !log.entries.some((e) => e.pageref === p.id)).map((p) => p.title));
}

const isDocStatus = (status) => status < 300 || status >= 400 || status === 304;

// 연 문서마다 경로와, 다음 문서를 열기 전까지의 API 요청 수
function documentList(docs, apis) {
  return docs.map((d, i) => {
    const until = i + 1 < docs.length ? startOf(docs[i + 1]) : Infinity;
    return { path: new URL(d.request.url).pathname, api: apis.filter((e) => startOf(e) >= startOf(d) && startOf(e) < until).length };
  });
}

// 녹화한 문서와 모자란 곳. 자원 종류도 머리도 없는 HAR 은 문서를 가릴 수 없어 null
function surveyRecording(hars, merged, opts, dropped) {
  const entries = merged.log.entries;
  if (!entries.some((e) => e._resourceType || headerOf(e.request.headers, "accept"))) return null;
  const origins = pickOrigins(entries, opts);
  const origin = pageOriginOf(entries);
  const apis = entries.filter((e) => isTableEntry(e, origins, opts));
  const docs = entries.filter((e) => isDocument(e) && isDocStatus(e.response.status) && new URL(e.request.url).origin === origin);
  const early = apis.filter((e) => !docs.length || startOf(e) < startOf(docs[0]));
  const found = {
    clearedLog: clearedPages(hars),
    startsLater: unseenPages(hars.map((h) => h.log.entries), entries),
    noDocument: early.map(shortPath),
    emptyPages: emptyPages(hars),
    firstDropped: dropped.filter((d) => d.first).map((d) => routeName(d.route)),
  };
  const gaps = Object.keys(found).filter((kind) => found[kind].length).map((kind) => ({ kind, paths: Array.from(new Set(found[kind])) }));
  const lost = lostBodies(apis, docs);
  if (lost) gaps.unshift(lost);
  const startedByReload = docs.length > 0 && /max-age=0|no-cache/i.test(headerOf(docs[0].request.headers, "cache-control"));
  return { documents: documentList(docs, apis), gaps, startedByReload };
}

const isHtml = (entry) => /^text\/html|xhtml/i.test(entry.response.content.mimeType || headerOf(entry.response.headers, "content-type"));

// 문서를 가릴 수 없는 녹화의 HTML 응답과 API 요청을 시각 순으로. 넘김의 검토자에게 저자의 말 대신 줌. API 의 skipped 는 응답 표에 넣지 않은 까닭.
// 머리와 본문은 넣지 않음. 문서의 query 도 뺌(로그인하고 돌아온 주소에는 인증 코드가 있음)
function requestList(entries, opts) {
  const origins = pickOrigins(entries, opts);
  const keys = loadRedactKeys(opts);
  const startMs = firstStartMs(entries);
  return entries.map((entry) => {
    const url = new URL(entry.request.url);
    const reason = skipReason(entry, url, origins, opts);
    if (["websocket", "otherOrigin", "preflight"].includes(reason) || (reason === "static" && !isHtml(entry))) return null;
    const query = reason === "static" ? "" : normalizeQuery(url.search, keys, { n: 0 });
    const request = entry.request.method.toUpperCase() + " " + url.pathname + (query ? "?" + query : "");
    const seen = { t: startOf(entry) - startMs, kind: reason === "static" ? "html" : "api", request, status: statusOf(entry) };
    return reason && reason !== "static" ? Object.assign(seen, { skipped: reason }) : seen;
  }).filter(Boolean).sort((a, b) => a.t - b.t);
}

function readHar(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    throw new UsageError("입력 파일을 읽지 못했습니다: " + file);
  }
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (e) {
    throw new UsageError("HAR 가 올바른 JSON 이 아닙니다: " + e.message);
  }
}

const routeName = (r) => r.method + " " + (r.origin || "") + r.path + (r.query ? "?" + r.query : "");

// 응답 표에 남은 본문 없는 항목의 수와 경로
function missingBodies(routes) {
  const hit = routes.filter((r) => r.seq.some((s) => s.bodyMissing));
  return {
    count: hit.reduce((n, r) => n + r.seq.filter((s) => s.bodyMissing).length, 0),
    paths: hit.map(routeName),
  };
}

// 녹화 시각을 UTC 와 이 PC 의 현지 시각(시간대 차이 포함)으로
function recordedAt(utc) {
  if (!utc) return null;
  const d = new Date(utc);
  const min = -d.getTimezoneOffset();
  const two = (n) => String(Math.floor(n)).padStart(2, "0");
  const offset = (min < 0 ? "-" : "+") + two(Math.abs(min) / 60) + ":" + two(Math.abs(min) % 60);
  return { utc, local: new Date(d.getTime() + min * 60000).toISOString().replace("Z", offset) };
}

const listPaths = (paths) => paths.slice(0, 20).forEach((p) => console.error("  " + p));

function warnMissing(missing) {
  if (!missing.count) return;
  console.error("경고 bodyMissing " + missing.count + "건: 본문이 녹화되지 않은 2xx 응답입니다. 빈 본문으로 넣었습니다. " +
    "그 화면이 다 뜬 뒤 옮기도록 다시 녹화하거나(recordHar 의 content 는 embed) 장부에 사유를 적으세요");
  listPaths(missing.paths);
}

// 뺀 본문 없는 응답과 재생할 수 없는 SSE
function warnSkipped(dropped, streams) {
  if (dropped.count) {
    console.error("경고 bodyDropped " + dropped.count + "건: 본문이 녹화되지 않아 뺀 응답입니다. 같은 경로의 다른 녹화로 답합니다. " +
      "(첫 답) 은 첫 화면이 뒤의 상태로 보일 수 있는 것입니다");
    listPaths(dropped.paths);
  }
  if (streams.count) {
    console.error("알림 eventStream " + streams.count + "건: 서버가 계속 보내는 응답(SSE)은 재생하지 못합니다. 다시 녹화해도 같습니다. " +
      "그것으로 진행하는 화면은 처음 상태에 멈춥니다");
    listPaths(streams.paths);
  }
}

const GAP_TEXT = {
  lostBodies: "페이지를 옮기거나 새로 고친 뒤 개발자 도구가 본문을 잃은 응답입니다. playwright recordHar 로 다시 녹화하거나, 페이지를 옮기기 전마다 저장한 .har 을 모두 주세요. " +
    "없어도 되는 화면이면 --allow-lost",
  clearedLog: "개발자 도구가 지운 문서의 기록입니다. 페이지를 옮기거나 새로 고치면 앞 기록이 지워집니다. 그 문서에서 본 화면이나 저장 같은 조작이 있었으면 playwright recordHar 로 다시 녹화하세요",
  startsLater: "녹화가 시작되기 전에 본 페이지입니다. 그 페이지의 요청이 녹화에 없습니다. 필요한 화면이면 그 페이지부터 다시 녹화하세요",
  noDocument: "첫 문서보다 앞에 있는 요청입니다. 화면이 뜬 뒤에 녹화를 시작한 것이라 첫 화면의 요청이 빠졌을 수 있습니다. 새로 고침부터 다시 녹화하세요",
  emptyPages: "페이지 기록은 있는데 요청이 없습니다. 그 페이지를 다시 녹화하세요",
  firstDropped: "첫 답의 본문이 없어 뒤의 답이 첫 답이 됐습니다. 첫 화면을 실제 서비스와 견주세요",
};

function warnRecording(survey) {
  if (!survey) return;
  survey.gaps.forEach((g) => {
    console.error("경고 " + g.kind + " " + g.paths.length + "건: " + GAP_TEXT[g.kind]);
    listPaths(g.paths);
  });
  if (survey.startedByReload) {
    console.error("확인: 녹화가 새로 고침으로 시작합니다. 새로 고치기 전에 저장 같은 조작을 했으면 그 요청은 녹화에 없습니다. " +
      "단일 파일의 첫 화면을 조작하기 전 실제 서비스의 첫 화면과 견주세요");
  }
}

const countOf = (list) => list.reduce((n, d) => n + d.count, 0);

// 쓰지 못할 까닭. 없으면 null
function refusal(table, survey, opts) {
  if (!table.routes.length) return "응답 표에 넣을 경로가 하나도 없습니다. --api, --origin 을 확인하세요.";
  if (opts.allowLost || !survey || !survey.gaps.some((g) => g.fatal)) return null;
  return "본문을 잃은 녹화라 응답 표를 쓰지 않았습니다. 이대로 쓰면 첫 화면이 실제와 다르거나 저장 응답이 빈 채로 검사를 통과합니다.";
}

function run(argv, t0) {
  const opts = parseCli(argv);
  if (opts.help) {
    process.stdout.write(USAGE + "\n");
    return 0;
  }
  const clash = outputConflict([{ flag: "--out", file: opts.out }],
    opts.inputs.map((file) => ({ flag: "입력 HAR", file })).concat({ flag: "--redact-file", file: opts.redactFile }));
  if (clash) throw new UsageError(clash);
  const names = opts.inputs.map((f) => path.basename(f));
  const read = opts.inputs.map(readHar);
  const hars = read.map((har, i) => withoutWorkerRequests(har, read.length > 1 ? names[i] : ""));
  const merged = hars.length > 1 ? mergeHars(hars, names) : hars[0];
  const { table, dropped, streams } = convertAll(merged, opts, names.join(", "));
  const byWorker = read.reduce((n, har, i) => n + har.log.entries.length - hars[i].log.entries.length, 0);
  if (byWorker) table.skipped.serviceWorker = byWorker;
  const survey = surveyRecording(hars, merged, opts, dropped);
  if (survey) table.source.recording = survey;
  else if (table.routes.length) table.source.requests = requestList(merged.log.entries, opts);
  const why = refusal(table, survey, opts);
  const summary = { tool: "har-to-mock", ok: !why, exit: why ? 1 : 0 };
  if (!why) writeJson(opts.out, table);
  const bodyMissing = missingBodies(table.routes);
  const bodyDropped = { count: countOf(dropped), paths: dropped.map((d) => routeName(d.route) + (d.first ? " (첫 답)" : "")) };
  const eventStreams = { count: streams.length, paths: Array.from(new Set(streams)) };
  warnMissing(bodyMissing);
  warnSkipped(bodyDropped, eventStreams);
  warnRecording(survey);
  if (why) console.error(why);
  printResult(Object.assign(summary, {
    ms: Date.now() - t0, routes: table.routes.length, bodyMissing, bodyDropped, eventStreams, recording: survey,
    recordedAt: recordedAt(table.source.firstRequestAt), skipped: table.skipped, redacted: table.redacted, out: opts.out,
  }));
  return summary.exit;
}

function main() {
  const t0 = Date.now();
  try {
    process.exitCode = run(process.argv.slice(2), t0);
  } catch (e) {
    process.exitCode = reportFailure({ tool: "har-to-mock", exit: 2, t0, message: e.message, error: e.message, log: "오류: " + e.message });
  }
}

// realpath 가 읽지 못하는 경로는 resolve 로 견줌. false 로 답하면 아무 일도 안 하고 종료 0 이 됨
function invokedDirectly() {
  const ranAs = (p) => { try { return fs.realpathSync(p); } catch (e) { return path.resolve(p); } };
  return Boolean(process.argv[1]) && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url));
}

if (invokedDirectly()) main();
