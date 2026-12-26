// detect: host, Playwright, browsers (a real headless start, not a file check), container engines and local
// images. Downloads nothing.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, release } from "node:os";
import { dirname, join } from "node:path";
import { BROWSERS, DEFAULT_IMAGES, imageFor } from "./args.mjs";
import { importPlaywright, probeBrowser } from "./browser-cell.mjs";
import { detectEngines, imageState, selectEngine } from "./containers.mjs";
import { nodeNeeded } from "./playwright-node.mjs";
import { firstLine } from "./proc.mjs";

const EL_IDS = ["rhel", "centos", "rocky", "almalinux", "ol"];

// { os, el8 } from the text of /etc/os-release. el8: Rocky 8, RHEL 8 and the like, whose glibc (2.28) is too old for
// the WebKit build Playwright downloads. os is the name to show, null when the text names none.
export function parseOsRelease(text) {
  const get = (key) => (new RegExp(`^${key}=(["']?)(.*)\\1\\s*$`, "m").exec(text) || [])[2] || "";
  const ids = `${get("ID")} ${get("ID_LIKE")}`.split(/\s+/);
  return { os: get("PRETTY_NAME") || null, el8: /^8(\.|$)/.test(get("VERSION_ID")) && ids.some((id) => EL_IDS.includes(id)) };
}

function osRelease() {
  try { return process.platform === "linux" ? readFileSync("/etc/os-release", "utf8") : ""; } catch { return ""; }
}

export const hostInfo = () => ({ platform: process.platform, arch: process.arch, release: release(), node: process.version, ...parseOsRelease(osRelease()) });

function resolveFrom(base) {
  try { return createRequire(join(base, "noop.js")).resolve("playwright"); } catch { return null; }
}

// npm's global root, asked from the home folder so a project's npm.cmd or .npmrc is not used; the variable keeps cmd.exe
// on Windows from taking an npm.cmd in the home folder before the one on PATH.
// In the Codex Linux sandbox what a node program (npm) writes to Node's own pipe is lost, and a stdin pipe is reported as
// EPERM: npm writes to the shell's pipe, and the shell's printf passes it on. The first line
// is npm's PID: a time limit ends only the shell, so npm is ended here.
function globalRoot() {
  const opts = { encoding: "utf8", cwd: homedir(), timeout: 30000, env: { ...process.env, NoDefaultCurrentDirectoryInExePath: "1" } };
  const win = process.platform === "win32";
  const r = win ? spawnSync("npm.cmd root -g", { ...opts, shell: true })
    : spawnSync('exec 3>&1; r=$(/bin/sh -c \'echo $$ >&3; exec npm root -g 3>&-\') && printf "%s\\n" "$r"', { ...opts, shell: true, stdio: ["ignore", "pipe", "ignore"] });
  const out = String(r.stdout || "");
  if (!win && r.status === null && parseInt(out, 10) > 0) try { process.kill(parseInt(out, 10)); } catch { /* already gone */ }
  return (win ? out : out.slice(out.indexOf("\n") + 1)).trim();
}

function packageDir(entry, name) {
  let dir = dirname(entry);
  while (dir !== dirname(dir)) {
    const pj = join(dir, "package.json");
    if (existsSync(pj) && JSON.parse(readFileSync(pj, "utf8")).name === name) return dir;
    dir = dirname(dir);
  }
  return null;
}

function coreDirOf(pwDir) {
  try { return dirname(createRequire(join(pwDir, "package.json")).resolve("playwright-core/package.json")); } catch { return null; }
}

const PLAYWRIGHT_DIR_ENV = "BUILD_TESTBOX_PLAYWRIGHT_DIR";

// A folder given by --playwright-dir or BUILD_TESTBOX_PLAYWRIGHT_DIR (the folder that holds node_modules), or null.
const givenDir = (dir, env) => dir || env[PLAYWRIGHT_DIR_ENV] || null;

// { entry, from, base } or { missing } (where it looked). Order: a given folder (--playwright-dir, then
// BUILD_TESTBOX_PLAYWRIGHT_DIR; no fallback when it lacks Playwright), the project only with --playwright-from-project
// (loading it runs that project's code), then the global npm root. A bare import is not used.
function findEntry(fromProject, cwd, dir, env) {
  const base = givenDir(dir, env);
  if (base) {
    const entry = resolveFrom(base);
    return entry ? { entry, from: "dir", base } : { missing: `--playwright-dir 또는 ${PLAYWRIGHT_DIR_ENV}: ${base}` };
  }
  const projectEntry = fromProject ? resolveFrom(cwd) : null;
  if (projectEntry) return { entry: projectEntry, from: "project", base: cwd };
  const root = globalRoot();
  const entry = root ? resolveFrom(root) : null;
  return entry ? { entry, from: "global", base: null } : { missing: `${fromProject ? "프로젝트, " : ""}전역 npm root` };
}

// { info: { entry, dir, coreDir, version, from, base } } or { error }. from is dir, project or global; base is the
// folder npx runs in for that Playwright (null for global).
export function locatePlaywright(fromProject = false, cwd = process.cwd(), dir = null, env = process.env) {
  const found = findEntry(fromProject, cwd, dir, env);
  if (found.missing) return { error: `playwright 패키지가 없습니다(${found.missing})` };
  const pkg = packageDir(found.entry, "playwright");
  const at = { from: found.from, base: found.base };
  if (!pkg) return { info: { entry: found.entry, dir: null, coreDir: null, version: null, ...at } };
  const version = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8")).version;
  const entry = existsSync(join(pkg, "index.mjs")) ? join(pkg, "index.mjs") : found.entry;
  return { info: { entry, dir: pkg, coreDir: coreDirOf(pkg), version, ...at } };
}

// { info, pw }, or { info?, error }. oldNode is the hint for a Playwright that asks for a newer Node: it is not loaded
// (loading it would end this process).
export async function loadPlaywright(fromProject = false, dir = null) {
  const loc = locatePlaywright(fromProject, process.cwd(), dir);
  if (loc.error) return loc;
  const old = nodeNeeded(loc.info.entry);
  if (old) {
    return { info: loc.info, oldNode: `Playwright 가 요구하는 Node ${old.need} 이상으로 다시 실행`,
      error: `playwright ${old.version} 에는 Node ${old.need} 이상이 필요합니다(지금 ${process.versions.node}): ${loc.info.entry}` };
  }
  try {
    return { ...loc, pw: await importPlaywright(loc.info.entry) };
  } catch (e) {
    return { info: loc.info, error: `playwright 를 불러오지 못했습니다: ${firstLine(e.message)}` };
  }
}

async function browsersOf(pw) {
  const out = {};
  for (const name of BROWSERS) out[name] = pw ? await probeBrowser(pw, name) : { runnable: false, reason: "needs-playwright", variants: {} };
  return out;
}

async function imagesOf(o, engine, pwVersion) {
  const names = [...new Set([...Object.keys(DEFAULT_IMAGES), ...(o.os || [])])];
  const targets = names.map((os) => [os, imageFor(o, os)]).filter(([, img]) => img);
  if (pwVersion) targets.push(["playwright", o.images.playwright || playwrightImage(pwVersion)]);
  const images = {};
  for (const [key, image] of targets) images[key] = engine ? { image, ...(await imageState(engine, image)) } : { image, present: false, reason: "needs-engine" };
  return images;
}

export const playwrightImage = (version) => `mcr.microsoft.com/playwright:v${version}-noble`;

export async function detect(o) {
  const loaded = await loadPlaywright(o.fromProject, o.playwrightDir);
  const engines = await detectEngines();
  const engine = selectEngine(o.engine, engines);
  const playwright = loaded.info ? { found: !loaded.error, ...loaded.info, error: loaded.error } : { found: false, error: loaded.error };
  return {
    tool: "build-testbox",
    host: hostInfo(),
    playwright,
    browsers: await browsersOf(loaded.pw),
    engines,
    engine: engine ? { name: engine.name, kind: engine.kind, path: engine.bin } : null,
    images: await imagesOf(o, engine, loaded.pw ? loaded.info.version : null),
  };
}

function browserLine(name, b) {
  if (b.runnable) return `- ${name}: 실행 가능(${b.variant})`;
  return `- ${name}: 실행 불가(${b.reason})${b.detail ? ` ${b.detail.slice(0, 160)}` : ""}`;
}

function playwrightLine(p) {
  return p.found ? `Playwright: ${p.version} (${p.from}, ${p.dir})` : `Playwright: 없음 (${p.error})`;
}

export function renderDetect(d) {
  const lines = [`호스트: ${d.host.platform} ${d.host.arch}${d.host.os ? `, ${d.host.os}` : ""}`, playwrightLine(d.playwright)];
  for (const name of BROWSERS) lines.push(browserLine(name, d.browsers[name]));
  const emu = d.engines.docker.present && d.engines.docker.podmanEmulation ? ", docker 는 podman 에뮬레이션" : "";
  lines.push(`엔진: ${d.engine ? `${d.engine.name}${emu}` : "없음"}`);
  for (const [key, img] of Object.entries(d.images)) lines.push(`- 이미지 ${key}: ${img.image} ${img.present ? "있음" : `없음(${img.reason})`}`);
  return `${lines.join("\n")}\n`;
}
