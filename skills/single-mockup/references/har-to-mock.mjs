// HAR 를 응답 표(JSON)로 바꾸는 도구. Node 내장 모듈만 사용(Node 16.7 이상).
// 사용: node har-to-mock.mjs <입력.har> --out <응답표.json> [옵션]. --help 는 사용법을 표준 출력에 내고 종료 0
// 종료 코드: 0 통과, 1 실패(쓸 경로가 하나도 없음), 2 판정 불가(인자 오류, 입력 못 읽음, 깨진 HAR, --out 이 입력을 덮어씀, 쓰기 실패)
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
  "  [--max-body-kb N] [--help]",
  "종료: 0 통과, 1 쓸 경로가 하나도 없음, 2 인자 오류, 입력 못 읽음, 깨진 HAR, --out 이 입력을 덮어씀, 쓰기 실패",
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
  const opts = { input: null, api: [], origin: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help") return { help: true };
    if (!a.startsWith("--")) {
      if (opts.input) throw new UsageError("입력 파일이 둘 이상입니다: " + a);
      opts.input = a;
      continue;
    }
    const def = OPTION_DEFS[a];
    if (!def) throw new UsageError("알 수 없는 옵션: " + a);
    if (i + 1 >= argv.length) throw new UsageError("값이 없습니다: " + a);
    const v = argv[++i];
    if (def.multi) opts[def.key].push(v);
    else opts[def.key] = v;
  }
  if (!opts.input) throw new UsageError("입력 .har 경로가 없습니다");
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

// 페이지의 origin = 첫 문서 요청의 origin
function pageOriginOf(entries) {
  const doc = entries.find((e) => e._resourceType === "document") || entries[0];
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

// 건너뛸 사유를 돌려줌. 없으면 null
function skipReason(entry, url, origins, opts) {
  const { content } = entry.response;
  if (isWebsocket(entry, url)) return "websocket";
  if (!origins.has(url.origin)) return "otherOrigin";
  if (entry.request.method.toUpperCase() === "OPTIONS") return "preflight";
  if (!isApi(entry, url, content, opts)) return "static";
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

function firstStartMs(entries) {
  if (!entries.length) return 0;
  return entries.reduce((m, e) => Math.min(m, Date.parse(e.startedDateTime)), Infinity);
}

function addRoute(routes, entry, url, ctx) {
  const { keys, strip, keep, totals, startMs } = ctx;
  countStripped(entry.request.headers, strip, totals.headers);
  const query = normalizeQuery(url.search, keys, totals.keys);
  const method = entry.request.method.toUpperCase();
  const id = method + " " + url.origin + url.pathname + "?" + query;
  if (!routes.has(id)) routes.set(id, { origin: url.origin, route: { method, path: url.pathname, query, seq: [] } });
  routes.get(id).route.seq.push(Object.assign(
    { status: statusOf(entry), headers: filterHeaders(headersOf(entry), strip, keep, totals.headers) },
    buildBody(entry.response.content, keys, totals.keys),
    { t: Date.parse(entry.startedDateTime) - startMs },
    isBodyMissing(entry) ? { bodyMissing: true } : null,
  ));
}

// 같은 경로에 본문이 있는 2xx 녹화가 있으면 본문 없는 항목은 빼고, 뺀 것이 있을 때만 그 수를 skipped 에 적음
function dropMissingBodies(found, skipped) {
  for (const { route } of found) {
    if (!route.seq.some((s) => s.body && isOk(s.status))) continue;
    const kept = route.seq.filter((s) => !s.bodyMissing);
    const dropped = route.seq.length - kept.length;
    if (dropped) skipped.bodyMissing = (skipped.bodyMissing || 0) + dropped;
    route.seq = kept;
  }
}

// origin 이 둘 이상이면 경로마다 origin 을 적고 페이지의 origin 을 함께 돌려줌. 하나면 적지 않음
function originFields(found, entries) {
  if (new Set(found.map((f) => f.origin)).size < 2) return { list: found.map((f) => f.route), page: null };
  return { list: found.map((f) => Object.assign({ origin: f.origin }, f.route)), page: { pageOrigin: pageOriginOf(entries) } };
}

export function convert(har, opts, harName) {
  const entries = har && har.log && har.log.entries;
  if (!Array.isArray(entries)) throw new UsageError("HAR 에 log.entries 배열이 없습니다");
  entries.forEach(validateEntry);
  const keys = loadRedactKeys(opts);
  const strip = new Set(BASE_STRIP.concat(splitList(opts.strip || "").map((s) => s.toLowerCase())));
  const keep = new Set(splitList(opts.keep || "content-type").map((s) => s.toLowerCase()));
  const totals = newTotals();
  const routes = new Map();
  const startMs = firstStartMs(entries);
  const origins = entries.length ? pickOrigins(entries, opts) : new Set();
  for (const entry of entries) {
    const url = new URL(entry.request.url);
    const reason = skipReason(entry, url, origins, opts);
    if (reason) {
      totals.skipped[reason]++;
      continue;
    }
    addRoute(routes, entry, url, { keys, strip, keep, totals, startMs });
  }
  const found = Array.from(routes.values());
  dropMissingBodies(found, totals.skipped);
  const { list, page } = originFields(found, entries);
  const first = startMs ? new Date(startMs).toISOString() : "";
  return Object.assign({
    version: 1,
    source: { har: harName, entries: entries.length, firstRequestAt: first },
    clock: { recorded: first },
    apiPrefixes: collectPrefixes(list, opts.api),
  }, page, {
    routes: list,
    skipped: totals.skipped,
    redacted: { headers: totals.headers.n, keys: totals.keys.n },
  });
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

// 응답 표에 남은 본문 없는 항목의 수와 경로
function missingBodies(routes) {
  const hit = routes.filter((r) => r.seq.some((s) => s.bodyMissing));
  return {
    count: hit.reduce((n, r) => n + r.seq.filter((s) => s.bodyMissing).length, 0),
    paths: hit.map((r) => r.method + " " + (r.origin || "") + r.path + (r.query ? "?" + r.query : "")),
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

function warnMissing(missing) {
  if (!missing.count) return;
  console.error("경고 bodyMissing " + missing.count + "건: 본문이 녹화되지 않은 2xx 응답입니다. 빈 본문으로 넣었습니다. " +
    "그 화면이 다 뜬 뒤 옮기도록 다시 녹화하거나(recordHar 의 content 는 embed) 장부에 사유를 적으세요");
  missing.paths.slice(0, 20).forEach((p) => console.error("  " + p));
}

function run(argv, t0) {
  const opts = parseCli(argv);
  if (opts.help) {
    process.stdout.write(USAGE + "\n");
    return 0;
  }
  const clash = outputConflict([{ flag: "--out", file: opts.out }],
    [{ flag: "입력 HAR", file: opts.input }, { flag: "--redact-file", file: opts.redactFile }]);
  if (clash) throw new UsageError(clash);
  const result = convert(readHar(opts.input), opts, path.basename(opts.input));
  const summary = { tool: "har-to-mock", ok: result.routes.length > 0, exit: result.routes.length ? 0 : 1 };
  if (!summary.ok) {
    console.error("응답 표에 넣을 경로가 하나도 없습니다. --api, --origin 을 확인하세요.");
  } else {
    writeJson(opts.out, result);
  }
  const bodyMissing = missingBodies(result.routes);
  warnMissing(bodyMissing);
  printResult(Object.assign(summary, {
    ms: Date.now() - t0, routes: result.routes.length, bodyMissing, recordedAt: recordedAt(result.source.firstRequestAt),
    skipped: result.skipped, redacted: result.redacted, out: opts.out,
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
