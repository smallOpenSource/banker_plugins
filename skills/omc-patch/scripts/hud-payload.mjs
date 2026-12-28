#!/usr/bin/env node
/**
 * OMC HUD payload 추정 끄기.
 *
 *   node hud-payload.mjs --check                     진단만 (hud-config.json 의 숨김 상태도 봄)
 *   node hud-payload.mjs [--accept-version <판>]     상태표시줄이 불러오는 판에 적용
 *   node hud-payload.mjs --revert                    설치된 모든 판을 되돌림
 *   node hud-payload.mjs --root <플러그인 폴더> [--check | --revert | --accept-version <판>]
 *   node hud-payload.mjs --render [<세션 기록>]       상태표시줄이 불러오는 HUD 를 실제 세션 기록으로 그려 확인
 *   node hud-payload.mjs --restore-config <백업>     hud-config.json 의 layout 을 그 백업(hud-config.json.bak-*)대로 되돌림
 *
 * OMC 5.x HUD 는 상태표시줄을 그릴 때마다 dist/hud/index.js 에서 estimatePayloadFromTranscriptPath() 로 세션 기록 파일을
 * 읽어 "[!] payload est ~N MB / 32 MB" 경고를 만든다. 이 값은 기록 파일 바이트라 실제 요청의 2.5~3배로 나온다.
 * hud-config.json 의 layout.detail 에서 payloadWarning 을 빼도 표시만 숨고 파일 읽기는 계속된다.
 * 이 패치는 그 호출을 null 로 바꿔 계산 자체를 멈춘다. 경고 줄 함수는 null 이면 아무것도 그리지 않는다.
 */
import { spawnSync } from "node:child_process";
import {
  closeSync, existsSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync, writeSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { activeRoot, bad, claudeDir, log, main, ok, whyNot, writeAtomic } from "./site-patch.mjs";
import { removeTree } from "./remove-tree.mjs";

const HUD = join("dist", "hud", "index.js");

// 바꿀 자리 모양을 확인한 판(설치본과 말뭉치에서 자리가 정확히 하나).
export const KNOWN_VERSIONS = ["5.6.1", "5.7.0", "5.7.1", "5.7.4", "5.7.5", "5.7.21", "5.7.31", "5.8.4", "5.8.6", "5.8.8", "5.8.9", "5.8.10", "5.27.0", "5.29.1", "5.30.0"];

export const SPEC = {
  id: "hud-payload",
  title: "OMC HUD payload 추정 끄기",
  backupSuffix: ".omcbak",
  knownVersions: KNOWN_VERSIONS,
  files: [{
    rel: "dist/hud/index.js",
    find: "estimatePayloadFromTranscriptPath(resolvedTranscriptPath)",
    repl: "null /* omc-patch: hud-payload off */",
  }],
  guards: [{ rel: "dist/hud/elements/context-warning.js", text: "if (!payloadEstimate", why: "경고 줄 함수가 null 을 받으면 줄을 그리지 않음" }],
  targetRoot: () => hudRoot() ?? activeRoot(),
  targetLabel: "상태표시줄",
  applyTarget: "상태표시줄이 불러오는 판",
  targetMissing: "상태표시줄이 불러올 OMC 판을 찾지 못함 (OMC_PLUGIN_ROOT, 플러그인 캐시, 마켓플레이스 사본, installed_plugins.json)",
  targetNote: (target, mode) => hudNote(target, mode),
  applyBlock: (root) => (isMarketClone(root) ? MARKET_BLOCK(root) : null),
  extraUsage: [
    "  node hud-payload.mjs --render [<세션 기록>]       상태표시줄이 불러오는 HUD 를 실제 세션 기록으로 그려 확인",
    "  node hud-payload.mjs --restore-config <백업>     hud-config.json 의 layout 을 그 백업대로 되돌림",
  ],
};

// ── 상태표시줄이 불러오는 판 ─────────────────────────────────────────────
// 상태표시줄 로더(~/.claude/hud/omc-hud.mjs)는 installed_plugins.json 을 보지 않는다. OMC_PLUGIN_ROOT, 플러그인 캐시에서
// dist/hud/index.js 가 있는 가장 높은 판, 마켓플레이스 사본 순서로 HUD 를 불러온다. 활성 판과 다를 수 있다
// (활성 판에 빌드가 없거나, 캐시에 더 높은 판이 남음). 그래서 고칠 판도 같은 규칙으로 고른다.
const SEMVER_DIR = /^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/;

function semverParts(v) {
  const [core, pre = ""] = String(v).split("-", 2);
  return { parts: core.split(".").map((x) => (Number.isFinite(Number(x)) ? Number(x) : x)), pre };
}

/** 마디 하나의 내림차순 비교. */
function comparePart(x, y) {
  if (x === undefined || y === undefined) return x === undefined ? 1 : -1;
  return typeof x === "number" && typeof y === "number" ? y - x : String(y).localeCompare(String(x), undefined, { numeric: true });
}

/** 로더와 같은 내림차순 비교. 같은 판이면 꼬리표 없는 판이 앞. */
export function compareSemverDesc(a, b) {
  const pa = semverParts(a);
  const pb = semverParts(b);
  for (let i = 0; i < Math.max(pa.parts.length, pb.parts.length); i++) {
    if (pa.parts[i] !== pb.parts[i]) return comparePart(pa.parts[i], pb.parts[i]);
  }
  if (pa.pre === pb.pre) return 0;
  if (!pa.pre || !pb.pre) return pa.pre ? 1 : -1;
  return pb.pre.localeCompare(pa.pre, undefined, { numeric: true });
}

const listDir = (dir) => { try { return readdirSync(dir); } catch { return []; } };

/** 상태표시줄이 HUD 를 불러올 판 폴더. 찾지 못하면 null. */
export function hudRoot() {
  const env = process.env.OMC_PLUGIN_ROOT;
  if (env && env.trim() && existsSync(join(env, HUD))) return env;
  const cache = join(claudeDir(), "plugins", "cache", "omc", "oh-my-claudecode");
  const built = listDir(cache).filter((v) => SEMVER_DIR.test(v)).sort(compareSemverDesc).find((v) => existsSync(join(cache, v, HUD)));
  if (built) return join(cache, built);
  const market = join(claudeDir(), "plugins", "marketplaces", "omc");
  return existsSync(join(market, HUD)) ? market : null;
}

const realOr = (p) => { try { return realpathSync(p); } catch { return p; } };
const samePath = (a, b) => Boolean(a && b) && realOr(a) === realOr(b);

/** 마켓플레이스 git 사본인지. 그 사본을 고치면 작업 트리가 바뀌어 마켓플레이스 갱신(git)을 막을 수 있다. */
export function isMarketClone(root) {
  // 경로로만 본다. 캐시의 판 폴더에도 .git 이 있을 수 있다(다른 플러그인에서 실측).
  return samePath(root, join(claudeDir(), "plugins", "marketplaces", "omc"));
}
const MARKET_BLOCK = (root) => `상태표시줄이 마켓플레이스 git 사본(${root})에서 HUD 를 불러옴. 고치면 그 사본의 작업 트리가 바뀌어 마켓플레이스 갱신을 막을 수 있어 고치지 않음. 플러그인 캐시에 빌드된 판이 생기면 다시 실행`;

/** 대상 판 줄과 [!] 줄. 적용 모드의 마켓플레이스 사본 줄은 applyBlock 이 찍는다(두 번 찍지 않게). */
function hudNote(target, mode) {
  log(`  상태표시줄이 HUD 를 불러오는 판: ${target ?? "찾지 못함"}`);
  if (!target) return;
  const active = activeRoot();
  const env = process.env.OMC_PLUGIN_ROOT;
  if (samePath(target, env)) bad(`OMC_PLUGIN_ROOT(${env}) 를 따름. 이 셸의 값이라 상태표시줄을 띄운 Claude Code 의 값과 다를 수 있음`);
  if (mode !== "apply" && isMarketClone(target)) bad(MARKET_BLOCK(target));
  if (active && !samePath(target, active)) bad(`활성 판(${active})과 다름. 상태표시줄이 쓰는 판을 고침`);
}

// ── hud-config.json 의 숨김 ───────────────────────────────────────────────
const hudConfig = () => join(claudeDir(), ".omc", "hud-config.json");
// hud-config.json.bak-* 와 setup-hud 가 만드는 hud-config.json.backup.<시각>.
const BACKUP_PREFIXES = ["hud-config.json.bak-", "hud-config.json.backup."];
const isBackupName = (n) => BACKUP_PREFIXES.some((x) => n.startsWith(x));

/** JSON 파일 읽기. 쓸 파일은 링크를 받지 않고(allowLink 거짓), 읽기만 하는 파일은 링크도 받는다. */
function readJson(p, allowLink = false) {
  const why = allowLink ? null : whyNot(null, p);
  if (why) throw new Error(why);
  // 다른 인코딩이면 던진다. 그냥 읽으면 못 읽은 글자가 U+FFFD 로 바뀐 채 되돌리기가 다시 쓴다(디코더가 BOM 은 뗀다).
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(p)));
}

const hidesPayload = (cfg) => Array.isArray(cfg?.layout?.detail) && !cfg.layout.detail.includes("payloadWarning");

/** 되돌릴 수 있는 백업: payloadWarning 을 숨기지 않은 hud-config.json.bak-*. 새것부터. */
export function configBackups(file = hudConfig()) {
  let names;
  try { names = readdirSync(dirname(file)).filter(isBackupName); } catch { return []; }
  return names.map((n) => join(dirname(file), n)).filter((p) => {
    try { return !hidesPayload(readJson(p)); } catch { return false; }
  }).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
}

/** settings.json 의 omcHud 가 payloadWarning 을 숨기는지. OMC 는 이 값을 hud-config.json 보다 먼저 본다. */
function settingsHides() {
  try { return hidesPayload(readJson(join(claudeDir(), "settings.json"), true).omcHud); } catch { return false; }
}

/** payloadWarning 을 어디서든 숨기는지(가짜 기록 그리기로 패치를 확인할 수 없는 상태). */
const hiddenAnywhere = (file = hudConfig()) => settingsHides() || (() => { try { return hidesPayload(readJson(file, true)); } catch { return false; } })();

/** 진단 끝에 붙는 줄. "hud-config: ..." 줄로 SKILL 이 판정한다. */
export function configLines(file = hudConfig()) {
  if (settingsHides()) log("  hud-config: settings.json 의 omcHud.layout.detail 이 payloadWarning 을 숨김 (이 도구는 settings.json 을 고치지 않음)");
  if (!existsSync(file)) { log("  hud-config: 설정 없음"); return; }
  let cfg;
  try { cfg = readJson(file, true); } catch (e) { log(`  hud-config: 읽지 못함 (${e.code || e.message}): ${file}`); return; }
  if (!hidesPayload(cfg)) { log("  hud-config: 숨김 없음"); return; }
  log(`  hud-config: payloadWarning 숨김 (layout.detail 에서 뺌. 표시만 숨고 계산은 계속됨): ${file}`);
  const list = configBackups(file);
  if (!list.length) log(`    되돌릴 백업 없음 (${BACKUP_PREFIXES.map((x) => `${x}*`).join(", ")})`);
  for (const p of list) log(`    되돌릴 백업: ${p}`);
}

/** 백업과 지금 설정을 읽는다. { old, cur } 또는 { why }. */
function readPair(bak, file) {
  if (dirname(bak) !== dirname(file) || !isBackupName(basename(bak))) return { why: `${dirname(file)} 의 ${BACKUP_PREFIXES.map((x) => `${x}*`).join(", ")} 가 아님: ${bak}` };
  const pair = {};
  for (const [key, p, name] of [["old", bak, "백업을"], ["cur", file, "hud-config.json 을"]]) {
    try { pair[key] = readJson(p); } catch (e) { return { why: `${name} 읽지 못함 (${e.code || e.message}): ${p}` }; }
  }
  return pair;
}

const done = (line) => { log(); log(line); return 0; };

/** layout 만 백업대로 되돌린다. 다른 키는 지금 값 그대로. 종료 코드를 돌려준다. */
export function restoreConfig(arg, file = hudConfig()) {
  log("hud-config.json 의 layout 되돌리기");
  const fail = (why) => { bad(why); log(); log("결과: hud-config.json 을 되돌리지 못했습니다."); return 1; };
  const { old, cur, why } = readPair(resolve(arg), file);
  if (why) return fail(why);
  if (JSON.stringify(cur.layout) === JSON.stringify(old.layout)) { ok("layout 이 이미 백업과 같음"); return done("결과: hud-config.json 의 layout 이 이미 백업과 같습니다."); }
  const keep = `${file}.bak-omc-patch-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  const next = { ...cur };
  if ("layout" in old) next.layout = old.layout; else delete next.layout;
  try {
    writeAtomic(keep, readFileSync(file));
    writeAtomic(file, `${JSON.stringify(next, null, 2)}\n`);
  } catch (e) { return fail(`쓰지 못함 (${e.code || e.message}): ${file}`); }
  ok(`바꾸기 전 파일을 남김: ${keep}`);
  ok(`layout 을 백업대로 바꿈: ${JSON.stringify(old.layout ?? null)}`);
  return done("결과: hud-config.json 의 layout 을 백업대로 되돌렸습니다.");
}

// ── HUD 그려 보기 ─────────────────────────────────────────────────────────
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const FAKE_BYTES = 23_000_000; // OMC 의 경고 기준(22MB)을 넘는 크기
const TIMEOUT_MS = 30_000;

const list = (dir) => { try { return readdirSync(dir); } catch { return []; } };
const mtime = (p) => { try { return statSync(p).mtimeMs; } catch { return -1; } };

/** 가장 최근 세션 기록(~/.claude/projects/<프로젝트>/<세션>.jsonl). 없으면 null. */
export function newestTranscript(projects = join(claudeDir(), "projects")) {
  const all = list(projects).flatMap((d) => list(join(projects, d)).filter((n) => n.endsWith(".jsonl")).map((n) => join(projects, d, n)));
  let best = null;
  for (const p of all) {
    const m = mtime(p);
    if (m >= 0 && (!best || m > best.m)) best = { p, m };
  }
  return best?.p ?? null;
}

function hudInput(transcript, cwd) {
  return JSON.stringify({
    session_id: "omc-patch-render-check", transcript_path: transcript, cwd, workspace: { current_dir: cwd },
    model: { id: "claude", display_name: "Claude" },
    context_window: { context_window_size: 200000, current_usage: { input_tokens: 1000, cache_read_input_tokens: 90000, cache_creation_input_tokens: 0, output_tokens: 100 } },
  });
}

/**
 * 입력과 출력을 cwd(임시 폴더)의 파일로 주고받는 spawnSync. Codex 의 Linux 샌드박스에서는 Node 의 pipe 로 준 입력이 자식에게
 * 가지 않고, node 자식이 pipe 에 쓴 출력도 사라진다. 출력 파일이 .md 인 까닭: 망분리 PC 의 DRM 이 평문 확장자를 암호화한다.
 */
function spawnWithFiles(cmd, args, input, opts) {
  const [inFile, outFile] = ["hud-in.json", "hud-out.md"].map((n) => join(opts.cwd, n));
  writeFileSync(inFile, input);
  const fds = [openSync(inFile, "r"), openSync(outFile, "w")];
  let r;
  try { r = spawnSync(cmd, args, { ...opts, stdio: [...fds, "ignore"] }); } finally { fds.forEach((fd) => closeSync(fd)); }
  return { ...r, stdout: readFileSync(outFile, "utf8") };
}

/** 한 번 그린 결과: { status, payload, ctx, pl, text } */
function draw(cmd, args, transcript, cwd, shell = false) {
  const r = spawnWithFiles(cmd, args, hudInput(transcript, cwd), {
    cwd, timeout: TIMEOUT_MS, shell, windowsHide: true,
    // OMC 가 남기는 상태(hud-stdin-cache 등)는 임시 폴더에. 사용자의 .omc 에 남기지 않는다.
    env: { ...process.env, COLUMNS: "200", OMC_NOTIFY: "0", OMC_STATE_DIR: join(cwd, ".omc-state") },
  });
  const text = String(r.stdout || "").replace(ANSI, "");
  const lines = text.split(/\r?\n/);
  return {
    status: r.status, timedOut: r.error?.code === "ETIMEDOUT" || r.signal === "SIGTERM",
    payload: lines.filter((l) => /payload est/.test(l)).length,
    ctx: /\bctx[:\s]/.test(text), pl: /\bPL:/.test(text),
  };
}

/** needPl: setup-hud 래퍼(omc-hud-custom)면 PL 칸도 나와야 통과. */
function report(label, r, withPl, needPl = false) {
  const exit = r.timedOut ? `${TIMEOUT_MS / 1000}초 안에 끝나지 않음` : `종료 ${r.status}`;
  log(`      ${label}: ${exit}, payload est 줄 ${r.payload}, ctx ${r.ctx ? "있음" : "없음"}${withPl ? `, PL ${r.pl ? "있음" : "없음"}` : ""}`);
  return r.status === 0 && r.payload === 0 && r.ctx && (!needPl || r.pl);
}

/**
 * setup-hud 래퍼가 PL 칸을 그릴 수 있는지. 래퍼는 payload-mon 의 모듈 사본(payload-mon/payload-size.mjs)이
 * 래퍼 곁(링크면 링크 너머도)이나 설정 폴더의 hud/ 에 있을 때만 PL 칸을 그린다. 그때만 PL 을 통과 조건에 넣는다.
 */
export function wrapperDrawsPl(cmd) {
  const m = /"([^"]*omc-hud-custom\.mjs)"|(\S*omc-hud-custom\.mjs)/.exec(cmd || "");
  if (!m) return false;
  const file = expandHome(m[1] || m[2]);
  const dirs = [dirname(file), dirname(realOr(file)), join(claudeDir(), "hud")];
  return dirs.some((d) => { try { return statSync(join(d, "payload-mon", "payload-size.mjs")).isFile(); } catch { return false; } });
}

/** 셸이 풀어 주는 맨 앞의 ~, $HOME, ${HOME}. */
function expandHome(p) {
  const home = process.env.HOME || homedir();
  return p.replace(/^(?:~|\$HOME|\$\{HOME\})(?=[\\/]|$)/, () => home);
}

function statusLineCommand() {
  try {
    const cmd = readJson(join(claudeDir(), "settings.json"), true).statusLine?.command;
    return typeof cmd === "string" && cmd.trim() ? cmd : null;
  } catch { return null; }
}

function fakeTranscript(dir) {
  const p = join(dir, "fake-session.jsonl");
  const line = `${JSON.stringify({ type: "user", message: { role: "user", content: "x".repeat(9990) } })}\n`;
  const fd = openSync(p, "w");
  try { for (let n = 0; n < FAKE_BYTES; n += Buffer.byteLength(line)) writeSync(fd, line); } finally { closeSync(fd); }
  return p;
}

function drawAll(hud, real, work) {
  let good = true;
  log(`    실제 기록: ${real} (${(statSync(real).size / 1e6).toFixed(1)} MB)`);
  good = report(hud.label, draw(process.execPath, [hud.file], real, work), false) && good;
  const cmd = statusLineCommand();
  if (cmd) good = drawCommand(cmd, real, work) && good;
  else log("      상태표시줄 명령: settings.json 에 없음 (건너뜀)");
  log(`    가짜 기록: ${FAKE_BYTES / 1e6} MB (OMC 경고 기준 22 MB 를 넘음)`);
  good = report(hud.label, draw(process.execPath, [hud.file], fakeTranscript(work), work), false) && good;
  if (hiddenAnywhere()) log("    참고: settings.json 이나 hud-config.json 이 payloadWarning 을 숨겨, 가짜 기록 줄만으로는 패치를 확인하지 못함. --check 의 결과 줄로 판정");
  return good;
}

/** 상태표시줄 명령을 그린다. 통과면 참. */
function drawCommand(cmd, real, work) {
  const needPl = wrapperDrawsPl(cmd);
  const good = report("상태표시줄 명령", draw(cmd, [], real, work, true), true, needPl);
  if (/omc-hud-custom/.test(cmd) && !needPl) log("      참고: payload-mon 모듈 사본이 없어 래퍼가 PL 칸을 그리지 않음 (PL 은 판정에 넣지 않음)");
  return good;
}

/** 그릴 HUD. 상태표시줄 로더(~/.claude/hud/omc-hud.mjs)가 있으면 그것으로 그려 실제로 불러오는 판을 탄다. */
function hudToDraw(root) {
  const loader = join(claudeDir(), "hud", "omc-hud.mjs");
  if (existsSync(loader)) return { file: loader, label: "OMC HUD (로더)" };
  const index = root && join(root, HUD);
  return index && existsSync(index) ? { file: index, label: "OMC HUD" } : null;
}

/** 종료 코드를 돌려준다. */
export function render(arg) {
  log("OMC HUD 그려 보기");
  const root = SPEC.targetRoot();
  const hud = hudToDraw(root);
  const real = arg ? resolve(arg) : newestTranscript();
  const fail = (why) => { bad(why); log(); log("결과: HUD 를 그려 보지 못했습니다."); return 1; };
  if (!hud) return fail("상태표시줄 로더(~/.claude/hud/omc-hud.mjs)도, HUD 를 불러올 판의 dist/hud/index.js 도 찾지 못함");
  if (!real || !existsSync(real)) return fail(arg ? `세션 기록이 없음: ${real}` : "세션 기록(~/.claude/projects/*/*.jsonl)을 찾지 못함");
  log(`  HUD 를 불러오는 판: ${root ?? "찾지 못함"}`);
  log(`  그리는 파일: ${hud.file}`);
  const work = mkdtempSync(join(tmpdir(), "omc-hud-render-"));
  let good;
  try { good = drawAll(hud, real, work); } finally { removeTree(work); }
  log();
  log(good ? "결과: payload est 줄이 없고 HUD 가 그려집니다." : "결과: payload est 줄이 남았거나 HUD 가 제대로 그려지지 않았습니다.");
  return good ? 0 : 1;
}

// ── 명령 ─────────────────────────────────────────────────────────────────
function cli(argv) {
  if (argv[0] === "--render" && argv.length <= 2 && !(argv[1] || "").startsWith("--")) return render(argv[1]);
  if (argv[0] === "--restore-config" && argv.length === 2 && !argv[1].startsWith("--")) return restoreConfig(argv[1]);
  return main(SPEC, argv, { onCheck: () => configLines() });
}

const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url))) process.exitCode = cli(process.argv.slice(2));
