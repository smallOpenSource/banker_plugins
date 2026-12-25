#!/usr/bin/env node
// theme-selection 테마 갤러리. `/theme-selection widget` 이 부릅니다.
//
//   node gallery.mjs [--design-md PATH]... [--only SLUGS] [--default SLUG] [--minutes N]
//       묶음(assets/gallery)을 풀고 엔진이 테마 JSON 을 넣어, 127.0.0.1 의 남는 포트에 갤러리 서버를
//       백그라운드로 띄웁니다. 주소와 id 를 내고 곧 끝납니다.
//   node gallery.mjs --wait ID [--seconds N]
//       사용자가 갤러리에서 테마를 정할 때까지 기다렸다가 그 slug 를 냅니다(기본 600초).
//   node gallery.mjs --stop ID
//       상태 폴더에 끝냄 요청(stop.json)을 쓰고 서버가 닫힌 것을 확인합니다. 네트워크를 쓰지 않아
//       Codex 샌드박스 안에서도 됩니다.
//
// 🔴 서버는 127.0.0.1 에만 붙고, 주소에 무작위 토큰을 넣고, Host 와 Origin 을 확인하고, 목록에 있는
// slug 만 받습니다. 인터넷에 나가는 줄은 없습니다(엔진 themes.mjs 의 네트워크 금지 사양은 그대로이고,
// 이 파일만 로컬 서버와 하위 프로세스를 씁니다).
//
// 종료 코드: 0 됨, 2 사용법이나 입력, 3 기다린 시간 안에 고르지 않음(--wait 를 다시), 4 서버가 끝남이나 시작 실패,
// 5 --stop 뒤에도 서버가 닫히지 않음.

import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  mkdirSync, writeFileSync, readFileSync, renameSync, lstatSync, readdirSync, statSync, realpathSync,
  existsSync, chmodSync,
} from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { dirname, join, resolve, win32, posix } from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseArgs, resolveThemes, renderJson, byLabel, groupOf, GROUPS,
} from "./themes.mjs";
import { unpackGallery, PackError } from "./gallery-pack.mjs";
import { removeFile, removeTree } from "./remove-tree.mjs";

const SELF = fileURLToPath(import.meta.url);
export const EXIT = { ok: 0, usage: 2, notYet: 3, ended: 4, notStopped: 5 };
const ID = /^[0-9a-f]{16}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const STOP_POLL_MS = 500;
const STOP_WAIT_MS = 8000;
// 🔴 STOP_WAIT_MS 보다 길어야 합니다. 파일 시각의 해상도(FAT 2초)와 잠깐 멈춘 서버를 꺼진 것으로 보지 않게 넉넉히 둡니다.
const BEAT_STALE_MS = 10000;
const BEAT = "beat";
const BEAT_MISS_LIMIT = 6;

export class GalleryError extends Error {
  constructor(message, code = EXIT.usage) {
    super(message);
    this.code = code;
  }
}

/* ------------------------------------------------------------ 인자 */

// 엔진의 옵션 가운데 갤러리에 뜻이 있는 것만 받습니다. 값 검사는 엔진의 parseArgs 에 맡깁니다.
const ENGINE_FLAGS = new Set(["--design-md", "--only", "--default"]);

function intArg(flag, text, max) {
  if (!/^\d+$/.test(text || "") || Number(text) < 1 || Number(text) > max) {
    throw new GalleryError(`${flag} 는 1~${max} 의 정수입니다`);
  }
  return Number(text);
}

function idArg(opts, flag, rest) {
  opts.mode = flag.slice(2);
  opts.id = rest.shift() || "";
  if (!ID.test(opts.id)) throw new GalleryError(`${flag} 의 id 는 16자리 16진수입니다`);
}

// 갤러리 자신의 옵션. 엔진 옵션은 ENGINE_FLAGS 로 따로 모읍니다.
const OWN_FLAGS = new Map([
  ["--wait", idArg],
  ["--stop", idArg],
  ["--seconds", (opts, flag, rest) => { opts.seconds = intArg(flag, rest.shift(), 3600); }],
  ["--minutes", (opts, flag, rest) => { opts.minutes = intArg(flag, rest.shift(), 240); }],
  ["--serve", (opts, flag, rest) => { opts.mode = "serve"; opts.serveDir = rest.shift() || ""; }],
  ["--no-open", (opts) => { opts.open = false; }],
  ["-h", (opts) => { opts.mode = "help"; }],
  ["--help", (opts) => { opts.mode = "help"; }],
]);

export function parseGalleryArgs(argv) {
  const rest = [...argv];
  const opts = { mode: "start", id: null, seconds: 600, minutes: 30, engine: [], serveDir: null, open: true };
  while (rest.length) {
    const flag = rest.shift();
    if (ENGINE_FLAGS.has(flag)) {
      if (!rest.length) throw new GalleryError(`${flag} 에 값이 없습니다`);
      opts.engine.push(flag, rest.shift());
    } else if (OWN_FLAGS.has(flag)) {
      OWN_FLAGS.get(flag)(opts, flag, rest);
    } else {
      throw new GalleryError(`모르는 인자: ${flag}`);
    }
  }
  return opts;
}

const USAGE = `사용법:
  node gallery.mjs [--design-md PATH]... [--only SLUGS] [--default SLUG] [--minutes N] [--no-open]
                                              갤러리 띄우고 기본 브라우저로 열기(--no-open 이면 주소만)
  node gallery.mjs --wait ID [--seconds N]    고른 테마 받기
  node gallery.mjs --stop ID                  서버 끝내기`;

/* ------------------------------------------------------------ 상태 폴더 */

/**
 * 바탕 폴더 이름에 붙일 사용자 표지. POSIX 는 uid, Windows 는 USERNAME 입니다.
 * 🔴 Codex Windows elevated 샌드박스는 명령을 다른 계정(CodexSandboxOffline)으로 돌리고, 그 안에서 userInfo() 가
 * ENOMEM 을 던집니다(0.160.1, 0.165.0 실측 2026-12-08). USERNAME 은 바깥 사용자 그대로라 샌드박스 안팎이 같은 폴더를 씁니다.
 */
export function userTag(getuid = process.getuid, env = process.env, info = userInfo) {
  if (typeof getuid === "function") return String(getuid());
  let name = env.USERNAME || "";
  if (!name) {
    try { name = info().username || ""; } catch { name = ""; }
  }
  return name.replace(/[^A-Za-z0-9_-]/g, "_") || "user";
}

// 사용자마다 하나인 바탕 폴더 아래 id 마다 폴더 하나. 🔴 바탕 폴더가 링크이거나 남의 것이면 쓰지 않습니다.
// create 가 거짓이면(--wait, --stop) 만들지 않고, 없으면 종료 4 입니다.
export function baseDir(root = tmpdir(), create = true) {
  const dir = join(root, `banker-theme-gallery-${userTag()}`);
  if (create) mkdirSync(dir, { recursive: true, mode: 0o700 });
  else if (!existsSync(dir)) throw new GalleryError("띄운 갤러리가 없습니다", EXIT.ended);
  checkOwnFolder(dir);
  return dir;
}

function checkOwnFolder(dir) {
  const st = lstatSync(dir);
  if (st.isSymbolicLink() || !st.isDirectory()) throw new GalleryError(`${dir} 가 폴더가 아닙니다(링크 포함). 지우고 다시 실행하십시오`, EXIT.ended);
  if (typeof process.getuid !== "function") return;
  if (st.uid !== process.getuid()) throw new GalleryError(`${dir} 가 이 사용자의 폴더가 아닙니다`, EXIT.ended);
  if (st.mode & 0o077) chmodSync(dir, 0o700);
}

export function stateDir(id, root = tmpdir(), create = true) {
  return join(baseDir(root, create), id);
}

// 🔴 Windows 는 백신이 막 쓴 파일을 잠시 잡아 rename 이 EPERM, EACCES, EBUSY 로 실패합니다. 짧게 다시 합니다.
const RETRY_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);
function renameRetry(from, to) {
  for (let i = 0; ; i += 1) {
    try {
      renameSync(from, to);
      return;
    } catch (err) {
      if (process.platform !== "win32" || i >= 20 || !RETRY_CODES.has(err.code)) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}

function writeJson(file, value) {
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
  renameRetry(tmp, file);
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

// 정리 실패는 결과를 바꾸지 않습니다. 남은 폴더는 prune 이 지웁니다.
function removeDir(dir) {
  try {
    removeTree(dir, { maxRetries: 5, retryDelay: 100 });
  } catch { /* prune 에 맡김 */ }
}

// 하루 넘은 id 폴더는 지웁니다. 서버는 길어야 --minutes(최대 240분) 뒤에 끝납니다.
function prune(base, now = Date.now()) {
  for (const name of readdirSync(base)) {
    if (!ID.test(name)) continue;
    const dir = join(base, name);
    try {
      if (now - statSync(dir).mtimeMs > DAY_MS) removeDir(dir);
    } catch { /* 이미 지워짐 */ }
  }
}

// 서버는 STOP_POLL_MS 마다 beat 파일을 새로 쓰고, 닫을 때 지웁니다. 프로세스 신호 없이 살았는지 압니다.
function beatAge(dir, now = Date.now()) {
  try {
    return now - statSync(join(dir, BEAT)).mtimeMs;
  } catch {
    return null;
  }
}

/**
 * 서버 상태: "running", "closing"(끝냄 표지를 썼고 아직 닫는 중), "ended"(끝냄 표지를 쓰고 닫음),
 * "gone"(끝냄 표지 없이 beat 가 멈춤. 강제 종료, 재시작, 세션 종료).
 */
function serverState(dir, state) {
  const age = beatAge(dir);
  const beating = age !== null && age <= BEAT_STALE_MS;
  if (state.ok === false || state.ended) return beating ? "closing" : "ended";
  return beating ? "running" : "gone";
}

/* ------------------------------------------------------------ 갤러리 글 */

/** 틀에 넣을 테마 JSON. 팔레트 값은 엔진의 json 출력과 같고, 무리는 groupOf 입니다. */
export function galleryData(resolved, opts) {
  const json = JSON.parse(renderJson(resolved, { ...opts, prefix: "" }));
  const themes = byLabel(resolved.themes).map(([slug, theme]) => ({
    slug, label: theme.label, group: groupOf(theme.light),
    light: json.themes[slug].light, dark: json.themes[slug].dark,
  }));
  return { default: resolved.default, groups: GROUPS.map(({ id, label }) => ({ id, label })), themes };
}

// 🔴 <script type="application/json"> 안에 넣는 글. `<` 를 그대로 두면 테마 이름(DESIGN.md 에서 옴)의
// `</script>` 가 스크립트를 닫습니다.
export function scriptJson(value) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

export function renderGallery(template, data) {
  const at = template.indexOf("__GALLERY_DATA__");
  if (at < 0 || template.indexOf("__GALLERY_DATA__", at + 1) >= 0) throw new PackError("갤러리 틀의 자리 표시가 하나가 아님");
  return template.slice(0, at) + scriptJson(data) + template.slice(at + "__GALLERY_DATA__".length);
}

function engineOptions(engineArgs) {
  try {
    return parseArgs(["json", ...engineArgs]);
  } catch (err) {
    throw new GalleryError(err.message);
  }
}

function resolveFor(engineArgs) {
  const opts = engineOptions(engineArgs);
  let resolved;
  try {
    resolved = resolveThemes(opts);
  } catch (err) {
    throw new GalleryError(err.message);
  }
  if (resolved.default === null) throw new GalleryError("--only 로 걸러 남은 테마가 없습니다");
  return { opts, resolved };
}

/* ------------------------------------------------------------ 서버 */

const HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
};

function send(res, status, type, body, extra = {}) {
  res.writeHead(status, { ...HEADERS, "Content-Type": type, "Content-Length": Buffer.byteLength(body), ...extra });
  res.end(body);
}

const TEXT = "text/plain; charset=utf-8";

// 고른 slug 를 기록합니다. 🔴 첫 고르기만 받습니다. 다른 창이 다른 테마를 보내면 409 와 이미 정한 테마를 돌려줍니다.
function recordPick(res, ctx, slug) {
  let chosen;
  try {
    chosen = ctx.onPick(slug);
  } catch {
    send(res, 500, "application/json", JSON.stringify({ ok: false, error: "고른 테마를 기록하지 못함" }));
    return;
  }
  const status = chosen === slug ? 200 : 409;
  send(res, status, "application/json", JSON.stringify({ ok: status === 200, slug: chosen, label: ctx.labels.get(chosen) }));
}

// POST pick 의 본문을 읽어 slug 를 확인합니다. 🔴 1KB 를 넘으면 끊습니다.
function receivePick(req, res, ctx) {
  let body = "";
  let tooBig = false;
  req.setEncoding("utf8");
  req.on("data", (chunk) => {
    body += chunk;
    if (body.length > 1024) { tooBig = true; req.destroy(); }
  });
  req.on("end", () => {
    if (tooBig) return;
    let slug = null;
    try { slug = JSON.parse(body).slug; } catch { /* 아래에서 거절 */ }
    if (typeof slug !== "string" || !ctx.slugs.has(slug)) {
      send(res, 400, "application/json", JSON.stringify({ ok: false, error: "목록에 없는 테마" }));
      return;
    }
    recordPick(res, ctx, slug);
  });
}

function handlePick(req, res, ctx, hosts) {
  // 🔴 다른 사이트의 페이지가 보내는 POST 를 막습니다. 브라우저는 그런 요청에 Origin 을 붙입니다.
  const origin = req.headers.origin;
  if (origin !== undefined && !hosts.has(origin.replace(/^http:\/\//, ""))) return send(res, 403, TEXT, "다른 출처");
  if (!/^application\/json\b/.test(req.headers["content-type"] || "")) return send(res, 415, TEXT, "JSON 만 받음");
  return receivePick(req, res, ctx);
}

function route(req, res, ctx) {
  const port = ctx.port();
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  // 🔴 Host 를 봅니다. 다른 이름을 127.0.0.1 로 풀어 오는 페이지(DNS 재바인딩)가 응답을 읽지 못하게 합니다.
  if (!hosts.has(req.headers.host || "")) return send(res, 421, TEXT, "잘못된 Host");
  const base = `/${ctx.token}/`;
  const url = (req.url || "").split("?")[0];
  if (!url.startsWith(base)) return send(res, 404, TEXT, "없음");
  const what = `${req.method} ${url.slice(base.length)}`;
  if (what === "GET ") return send(res, 200, "text/html; charset=utf-8", ctx.html);
  if (what === "GET font.ttf") return send(res, 200, "font/ttf", ctx.font);
  if (what === "POST pick") return handlePick(req, res, ctx, hosts);
  return send(res, 405, TEXT, "허용하지 않는 요청");
}

/**
 * 갤러리 요청 처리기. 서버와 시험이 함께 씁니다.
 * ctx: { token, port(), html, font, slugs:Set, labels:Map, onPick(slug) => 정해진 slug }
 */
export function makeHandler(ctx) {
  return (req, res) => {
    try {
      route(req, res, ctx);
    } catch {
      if (!res.headersSent) send(res, 500, TEXT, "서버 오류");
    }
  };
}

// STOP_POLL_MS 마다 끝냄 요청과 상태 폴더를 보고 beat 를 새로 씁니다.
// 🔴 한 번의 실패로 닫지 않습니다. Windows 백신이 파일을 잠깐 잡을 수 있습니다.
// 폴더나 state.json 이 실제로 없을 때만 gone, beat 를 BEAT_MISS_LIMIT 번 잇달아 못 쓰면 beat-failed 로 닫습니다.
function watchFolder(dir, stateFile, beatFile, close) {
  let misses = 0;
  setInterval(() => {
    if (existsSync(join(dir, "stop.json"))) return close("stopped");
    if (!existsSync(stateFile)) return close("gone");
    try {
      writeFileSync(beatFile, String(Date.now()));
      misses = 0;
    } catch {
      misses += 1;
      if (misses >= BEAT_MISS_LIMIT) close("beat-failed");
    }
    return undefined;
  }, STOP_POLL_MS).unref();
}

// 서버를 엽니다. 끝나는 길: 테마를 정함, 시간이 다 됨, stop.json, 상태 폴더 없음, 기록 실패. 포트를 돌려줍니다.
async function listenGallery({ dir, stateFile, minutes, html, font, slugs, labels, token }) {
  let server = null;
  let closing = false;
  let picked = null;
  const beatFile = join(dir, BEAT);
  const exit = () => {
    try { removeFile(beatFile); } catch { /* beat 가 멈추면 꺼진 것으로 봄 */ }
    process.exit(0);
  };
  const close = (reason) => {
    if (closing) return;
    closing = true;
    // 🔴 --wait 가 폴더를 먼저 지울 수 있습니다. 기록을 못 써도 서버는 반드시 닫습니다.
    try {
      writeJson(stateFile, { ...(readJson(stateFile) || {}), ended: reason, endedAt: new Date().toISOString() });
    } catch { /* 폴더가 이미 지워짐 */ }
    server.close(exit);
    setTimeout(exit, 1000).unref();
  };
  const onPick = (slug) => {
    if (picked !== null) return picked;
    try {
      writeJson(join(dir, "pick.json"), { slug, label: labels.get(slug), at: new Date().toISOString() });
    } catch (err) {
      close("pick-failed");
      throw err;
    }
    picked = slug;
    setTimeout(() => close("picked"), 1500).unref();
    return slug;
  };
  server = createServer(makeHandler({ token, html, font, slugs, labels, onPick, port: () => server.address().port }));
  server.keepAliveTimeout = 1000;
  await new Promise((ok, fail) => { server.once("error", fail); server.listen(0, "127.0.0.1", ok); });
  writeFileSync(beatFile, String(Date.now()));
  setTimeout(() => close("timeout"), minutes * 60 * 1000).unref();
  watchFolder(dir, stateFile, beatFile, close);
  return server.address().port;
}

async function serve(opts) {
  const dir = resolve(opts.serveDir || "");
  const id = dir.split(/[\\/]/).pop();
  if (!ID.test(id) || dirname(dir) !== baseDir()) throw new GalleryError("--serve 의 폴더가 맞지 않습니다");
  const stateFile = join(dir, "state.json");
  try {
    const { opts: engineOpts, resolved } = resolveFor(opts.engine);
    const data = galleryData(resolved, engineOpts);
    const unpacked = await unpackGallery();
    const token = randomBytes(16).toString("hex");
    const port = await listenGallery({
      dir, stateFile, minutes: opts.minutes, token,
      html: renderGallery(unpacked.html, data), font: unpacked.font,
      slugs: new Set(data.themes.map((theme) => theme.slug)),
      labels: new Map(data.themes.map((theme) => [theme.slug, theme.label])),
    });
    writeJson(stateFile, {
      ok: true, id, pid: process.pid, port, token, url: `http://127.0.0.1:${port}/${token}/`,
      via: unpacked.via, python: unpacked.python, notes: unpacked.notes, themes: data.themes.length,
      default: data.default, minutes: opts.minutes, startedAt: new Date().toISOString(),
    });
  } catch (err) {
    writeJson(stateFile, { ok: false, error: err.message, endedAt: new Date().toISOString() });
    process.exitCode = EXIT.ended;
  }
}

/* ------------------------------------------------------------ 시작, 기다리기, 끝내기 */

const sleep = (ms) => new Promise((ok) => { setTimeout(ok, ms); });

// 출력하는 다음 명령 줄. 🔴 경로는 작은따옴표로 감쌉니다. 작은따옴표가 든 경로는 명령 줄을 내지 않습니다.
function commandLine(label, args) {
  if (SELF.includes("'")) return `${label}: 경로에 작은따옴표가 있어 명령 줄을 내지 않습니다. SKILL.md 의 경로 규칙을 따르십시오`;
  return `${label}: node '${SELF}' ${args}`;
}

// 엔진 인자의 --design-md 경로를 절대 경로로 바꿉니다. 서버는 바탕 폴더를 작업 폴더로 삼아 프로젝트 폴더를 잡지 않습니다.
function absoluteEngineArgs(engine) {
  return engine.map((value, i) => (engine[i - 1] === "--design-md" ? resolve(value) : value));
}

// 서버를 분리 실행하고 state.json 을 기다립니다. 🔴 일찍 끝나거나 시간이 다 되면 그렇다고 알립니다.
async function launch(dir, opts, base) {
  const args = [SELF, "--serve", dir, "--minutes", String(opts.minutes), ...absoluteEngineArgs(opts.engine)];
  const child = spawn(process.execPath, args, { cwd: base, detached: true, stdio: "ignore", windowsHide: true });
  let early = null;
  child.once("error", (err) => { early = `실행하지 못함 (${err.code || err.message})`; });
  child.once("exit", (code) => { early = early || `시작하자마자 끝남 (종료 ${code})`; });
  child.unref();
  const stateFile = join(dir, "state.json");
  const until = Date.now() + 60000;
  while (Date.now() < until) {
    const state = readJson(stateFile);
    if (state) return state;
    if (early) throw new GalleryError(`갤러리 서버가 ${early}`, EXIT.ended);
    await sleep(150);
  }
  // 늦게 뜬 서버가 아무도 모르는 주소로 남지 않게 끝냄 요청을 남깁니다.
  writeJson(join(dir, "stop.json"), { at: new Date().toISOString(), why: "start-timeout" });
  throw new GalleryError("갤러리 서버가 60초 안에 시작하지 않았습니다. 늦게 뜨면 곧 스스로 끝납니다", EXIT.ended);
}

const ESCALATE = "Codex 면 승인 요청(sandbox_permissions: \"require_escalated\")으로 같은 명령을 다시 실행하십시오";

/**
 * 명령이 끝나면 분리 실행한 서버까지 함께 끝내는 샌드박스 안인지 봅니다. 맞으면 까닭, 아니면 null.
 * 🔴 Codex 0.165 Linux 샌드박스는 PID 이름공간이 따로이고 1번 프로세스가 codex-linux-sandbox 입니다(2026-12-08 실측).
 * 그 안에서 띄운 서버는 주소를 낸 직후 함께 죽어, 사용자에게 열리지 않는 주소를 알리게 됩니다.
 */
export function sandboxReason(readInit = () => readFileSync("/proc/1/cmdline", "latin1"), platform = process.platform) {
  if (platform !== "linux") return null;
  let init = "";
  try { init = readInit(); } catch { return null; }
  const name = init.split("\0")[0].split("/").pop();
  return /^(codex-linux-sandbox|bwrap)$/.test(name) ? `${name} 샌드박스 안이라 명령이 끝나면 서버도 함께 꺼집니다` : null;
}

/**
 * BROWSER 환경 변수가 가리키는 실행 파일. VS Code 원격(SSH)은 여기에 사용자 PC 의 브라우저로 여는 도우미를 넣고
 * 그 주소의 포트를 자동으로 전달합니다. 🔴 셸을 거치지 않도록 절대 경로 하나(공백, %s 없음)만 받고, 나머지는 무시합니다.
 */
export function browserFromEnv(value, platform = process.platform) {
  const first = String(value || "").split(platform === "win32" ? ";" : ":")[0].trim();
  const absolute = platform === "win32" ? win32.isAbsolute(first) : posix.isAbsolute(first);
  return first && absolute && !/\s|%s/.test(first) ? first : null;
}

/**
 * 갤러리 주소를 여는 명령. 열 화면이 없으면 { skip: 까닭 }.
 * 🔴 SSH 로 붙은 셸에서 열면 원격 사용자가 아니라 이 컴퓨터의 화면(또는 아무 데도)에 뜹니다. 그때는 열지 않고 터널 안내를 냅니다.
 * 명령은 셸을 거치지 않는 인자 배열이고, 주소는 서버가 만든 127.0.0.1 주소뿐입니다.
 */
export function browserCommand(url, platform = process.platform, env = process.env) {
  const chosen = browserFromEnv(env.BROWSER, platform);
  if (chosen) return { cmd: chosen, args: [url] };
  if (env.SSH_CONNECTION || env.SSH_TTY) return { skip: "SSH 접속이라 이 컴퓨터의 화면에 열지 않았습니다" };
  if (platform === "win32") return { cmd: win32.join(env.SystemRoot || "C:\\Windows", "System32", "rundll32.exe"), args: ["url.dll,FileProtocolHandler", url] };
  if (platform === "darwin") return { cmd: "/usr/bin/open", args: [url] };
  if (!env.DISPLAY && !env.WAYLAND_DISPLAY) return { skip: "화면이 없습니다(DISPLAY, WAYLAND_DISPLAY 없음)" };
  return { cmd: "xdg-open", args: [url] };
}

// 브라우저를 분리 실행합니다. 🔴 실행 파일이 없거나 실패해도 갤러리는 그대로 두고 까닭만 알립니다.
export function openBrowser(url, run = spawn, plan = browserCommand(url)) {
  if (plan.skip) return Promise.resolve(`브라우저: ${plan.skip}. 주소를 직접 여십시오`);
  return new Promise((done) => {
    let child;
    try {
      child = run(plan.cmd, plan.args, { detached: true, stdio: "ignore", windowsHide: true });
    } catch (err) {
      done(`브라우저: 열지 못했습니다(${err.code || err.message}). 주소를 직접 여십시오`);
      return;
    }
    child.once("error", (err) => done(`브라우저: 열지 못했습니다(${err.code || err.message}). 주소를 직접 여십시오`));
    child.once("spawn", () => { child.unref(); done(`브라우저: 기본 브라우저로 열었습니다(${plan.cmd.split(/[\\/]/).pop()})`); });
  });
}

async function start(opts, out) {
  const { resolved } = resolveFor(opts.engine); // 인자와 테마 오류는 여기서 바로 알립니다.
  const boxed = sandboxReason();
  if (boxed) throw new GalleryError(`갤러리를 띄우지 않았습니다. ${boxed}. ${ESCALATE}`, EXIT.ended);
  const base = baseDir();
  prune(base);
  const id = randomBytes(8).toString("hex");
  const dir = join(base, id);
  mkdirSync(dir, { mode: 0o700 });
  const state = await launch(dir, opts, base);
  if (!state.ok) {
    // macOS seatbelt 처럼 포트 열기 자체를 막는 샌드박스는 listen 이 EPERM, EACCES 로 실패합니다.
    const hint = /\b(EPERM|EACCES)\b/.test(state.error || "") ? `. ${ESCALATE}` : "";
    throw new GalleryError(`갤러리 서버를 시작하지 못했습니다: ${state.error}${hint}`, EXIT.ended);
  }
  const how = state.via === "transfer-string" ? `transfer-string (Python ${state.python})` : "zlib (Node)";
  const lines = [
    `갤러리: ${state.url}`,
    `테마: ${state.themes}개, 처음 보이는 테마 ${resolved.default}`,
    `묶음 풀기: ${how}`,
    ...[...resolved.notes, ...state.notes].map((note) => `참고: ${note}`),
    `서버는 테마를 정하거나 ${state.minutes}분이 지나면 끝납니다.`,
  ];
  lines.push(opts.open ? await openBrowser(state.url) : "브라우저: 열지 않았습니다(--no-open). 주소를 직접 여십시오");
  if (process.env.SSH_CONNECTION) {
    lines.push(`원격 접속이면 내 PC 에서 터널을 연 뒤 같은 주소를 여십시오: ssh -L ${state.port}:127.0.0.1:${state.port} <이 서버>`);
  }
  lines.push(commandLine("고른 테마 받기", `--wait ${id}`), commandLine("서버 끝내기", `--stop ${id}`));
  lines.push(`GALLERY_RESULT id=${id} port=${state.port} via=${state.via} themes=${state.themes} url=${state.url}`);
  out(lines.join("\n"));
  return EXIT.ok;
}

const ENDED_WHY = {
  timeout: "시간이 다 됨",
  stopped: "끝내기 요청",
  gone: "상태 폴더가 지워짐",
  "pick-failed": "고른 테마를 기록하지 못함",
  "beat-failed": "상태 기록을 3초 동안 쓰지 못함",
  "start-timeout": "시작이 늦어 끝냄",
};

function pickLines(pick) {
  return `정한 테마: ${pick.label} (${pick.slug})\nGALLERY_PICK slug=${pick.slug}`;
}

function readPick(dir) {
  const pick = readJson(join(dir, "pick.json"));
  return pick && typeof pick.slug === "string" ? pick : null;
}

// 서버가 끝났거나 꺼졌을 때. 🔴 그 사이에 고르기가 기록됐을 수 있어 한 번 더 봅니다.
function endedWithoutPick(dir, state, now) {
  const why = now === "gone" ? "서버가 응답 없이 꺼짐" : state.error || ENDED_WHY[state.ended] || state.ended;
  removeDir(dir);
  return new GalleryError(`갤러리 서버가 테마를 받지 못하고 끝났습니다(${why})`, EXIT.ended);
}

// 한 번 보기. 결과가 정해지면 { code } 또는 오류, 아니면 null.
async function waitOnce(dir, out) {
  const pick = readPick(dir);
  if (pick) { out(pickLines(pick)); return { code: EXIT.ok }; }
  const state = readJson(join(dir, "state.json"));
  if (!state) throw new GalleryError("이 id 의 갤러리가 없습니다", EXIT.ended);
  let now = serverState(dir, state);
  // 잠든 PC 가 깨어난 직후처럼 beat 가 잠깐 늦을 수 있어 한 번 더 봅니다.
  if (now === "gone") { await sleep(1500); now = serverState(dir, readJson(join(dir, "state.json")) || state); }
  if (now === "running" || now === "closing") return null;
  const late = readPick(dir);
  if (late) { out(pickLines(late)); return { code: EXIT.ok }; }
  throw endedWithoutPick(dir, state, now);
}

// 🔴 받은 고르기는 지우지 않습니다. 겹쳐 돈 --wait 도 같은 slug 를 받습니다. 폴더는 prune 이 지웁니다.
async function wait(opts, out) {
  const dir = stateDir(opts.id, tmpdir(), false);
  const until = Date.now() + opts.seconds * 1000;
  for (;;) {
    const done = await waitOnce(dir, out);
    if (done) return done.code;
    if (Date.now() >= until) {
      const state = readJson(join(dir, "state.json")) || {};
      out(`아직 고르지 않았습니다. 갤러리: ${state.url}\n${commandLine("다시 기다리기", `--wait ${opts.id}`)}\nGALLERY_WAITING id=${opts.id}`);
      return EXIT.notYet;
    }
    await sleep(300);
  }
}

function minutesLeft(state) {
  const end = Date.parse(state.startedAt) + state.minutes * 60000;
  return Number.isFinite(end) ? Math.max(0, Math.ceil((end - Date.now()) / 60000)) : state.minutes;
}

// 🔴 서버가 닫힌 것(끝냄 표지와 beat 없음)을 본 뒤에만 끝냈다고 알립니다. 닫히지 않으면 폴더를 남기고 5 로 끝납니다.
// 🔴 끝내기 전에 사용자가 테마를 정했으면, 아직 --wait 로 받지 않았더라도 폴더와 함께 사라지지 않게 그 결정을 알립니다.
function removeAndReport(dir, line, out) {
  const pick = readPick(dir);
  removeDir(dir);
  out(line);
  if (pick) out(pickLines(pick));
  return EXIT.ok;
}

async function stop(opts, out) {
  const dir = stateDir(opts.id, tmpdir(), false);
  const state = readJson(join(dir, "state.json"));
  if (!state) throw new GalleryError("이 id 의 갤러리가 없습니다", EXIT.ended);
  const before = serverState(dir, state);
  if (before === "ended" || before === "gone") {
    return removeAndReport(dir, before === "ended" ? "이미 끝난 갤러리입니다." : "서버가 이미 꺼져 있었습니다(응답 없음).", out);
  }
  writeJson(join(dir, "stop.json"), { at: new Date().toISOString() });
  const until = Date.now() + STOP_WAIT_MS;
  while (Date.now() < until) {
    const now = serverState(dir, readJson(join(dir, "state.json")) || state);
    if (now === "ended" || now === "gone") {
      return removeAndReport(dir, now === "ended" ? "갤러리 서버를 끝냈습니다." : "갤러리 서버가 꺼졌습니다.", out);
    }
    await sleep(200);
  }
  throw new GalleryError(`갤러리 서버(pid ${state.pid})가 ${STOP_WAIT_MS / 1000}초 안에 닫히지 않았습니다. 서버는 길어야 ${minutesLeft(state)}분 뒤에 스스로 끝납니다`, EXIT.notStopped);
}

// 알린 오류는 종료 코드로 바꿉니다. 그 밖의 오류는 그대로 던집니다.
function exitFor(err) {
  if (err instanceof GalleryError) {
    process.stderr.write(`[theme-gallery] ${err.message}\n${err.code === EXIT.usage ? `\n${USAGE}\n` : ""}`);
    return err.code;
  }
  // 🔴 임시 폴더를 쓰지 못하는 경우(샌드박스, 권한, 디스크)는 문서의 종료 코드 4 로 알립니다.
  if (err && typeof err.code === "string" && /^E[A-Z]+$/.test(err.code)) {
    process.stderr.write(`[theme-gallery] 임시 폴더를 다루지 못했습니다 (${err.code}: ${err.path || err.message})\n`);
    return EXIT.ended;
  }
  throw err;
}

const MODES = { wait, stop, start };

export async function main(argv, out = (text) => process.stdout.write(`${text}\n`)) {
  try {
    const opts = parseGalleryArgs(argv);
    if (opts.mode === "help") { out(USAGE); return EXIT.ok; }
    if (opts.mode === "serve") { await serve(opts); return process.exitCode || EXIT.ok; }
    return await MODES[opts.mode](opts, out);
  } catch (err) {
    return exitFor(err);
  }
}

// 🔴 실제 경로끼리 비교합니다. 플러그인 캐시처럼 링크가 낀 경로로 부르면 한쪽만 푼 비교가 거짓이 됩니다.
function invokedDirectly() {
  const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
  return Boolean(process.argv[1]) && real(process.argv[1]) === real(SELF);
}

if (invokedDirectly()) {
  main(process.argv.slice(2)).then((code) => {
    if (code !== undefined && !(code === EXIT.ok && process.exitCode)) process.exitCode = code;
  });
}
