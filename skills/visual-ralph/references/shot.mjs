#!/usr/bin/env node
/**
 * shot: a PNG of one page at one viewport, taken with a browser this PC already has. Nothing is downloaded.
 *
 *   node shot.mjs <address or html file> <out.png> --viewport 800x600 [--dark] [--do <js>]... [--reload] [--wait <ms>]
 *
 * --do: JavaScript to run in the page before the picture (a click, a state); its value is printed. A value that ends in
 * .js is a file with it. --reload loads the page again. Both may come more than once and run in the order given, in one
 * browser, so what the page stored is still there after a reload. --dark: the OS asks for dark. --wait: after the load
 * and after every step (300).
 * A run took its pictures by starting chrome.exe itself, once per picture. On Windows a full Chrome or Edge (153 and
 * later) tries a blank-password sign-in for every new profile, and ten of those lock the user's account. The headless
 * shell does not, so it comes first here; a full browser starts through cdp.mjs, which writes the answer into its profile.
 * Exit 0 the picture is there, 1 the page did not open or a step failed, 2 a usage error, 3 no browser, or it did not start.
 */
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findBrowser, launch, notYet, sleep } from "./cdp.mjs";

const USAGE = "usage: node shot.mjs <주소나 html 파일> <나올 그림.png> --viewport 800x600 [--dark] [--do <JS 나 그 글이 든 .js 파일>]... [--reload] [--wait <ms>]";
const LOAD_MS = 30000;
const SHELL = /^chromium_headless_shell-(\d+)$/;
const SHELL_NAMES = ["chrome-headless-shell", "chrome-headless-shell.exe", "headless_shell", "headless_shell.exe"];

class Bad extends Error {}
class NoBrowser extends Error {}

function playwrightFolders(env, platform, home) {
  const cache = { win32: env.LOCALAPPDATA || join(home, "AppData", "Local"), darwin: join(home, "Library", "Caches") }[platform] ?? (env.XDG_CACHE_HOME || join(home, ".cache"));
  return [env.PLAYWRIGHT_BROWSERS_PATH, join(cache, "ms-playwright")].filter((d) => d && existsSync(d));
}

/** The newest headless shell in Playwright's folders, or null. */
export function headlessShell({ env = process.env, platform = process.platform, home = homedir() } = {}) {
  for (const root of playwrightFolders(env, platform, home)) {
    const builds = readdirSync(root).filter((d) => SHELL.test(d)).sort((a, b) => SHELL.exec(b)[1] - SHELL.exec(a)[1]);
    const files = builds.flatMap((d) => readdirSync(join(root, d)).flatMap((part) => SHELL_NAMES.map((name) => join(root, d, part, name))));
    const found = files.find((f) => existsSync(f));
    if (found) return found;
  }
  return null;
}

/** The user's CHROME, a headless shell, then what cdp.mjs finds: Chrome, Edge, Chromium, Playwright's Chromium. */
export const browserPath = (o = {}) => ((o.env ?? process.env).CHROME ? null : headlessShell(o)) ?? findBrowser();

function addressOf(target) {
  if (/^(https?|file):\/\//i.test(target)) return target;
  if (!existsSync(target)) throw new Bad(`페이지가 없음: ${target}`);
  return pathToFileURL(resolve(target)).href;
}

const TAKES = {
  "--viewport": (o, v) => {
    if (!/^[1-9]\d*x[1-9]\d*$/.test(v)) throw new Bad(`--viewport 는 800x600 꼴: ${v}`);
    [o.width, o.height] = v.split("x").map(Number);
  },
  "--wait": (o, v) => {
    if (!/^\d+$/.test(v)) throw new Bad(`--wait 는 밀리초: ${v}`);
    o.wait = Number(v);
  },
  "--do": (o, v) => {
    if (extname(v) === ".js" && !existsSync(v)) throw new Bad(`--do 의 파일이 없음: ${v}`);
    o.steps.push(extname(v) === ".js" ? readFileSync(v, "utf8") : v);
  },
};

const isOption = (a) => Object.prototype.hasOwnProperty.call(TAKES, a);

export function parse(argv) {
  const [o, places] = [{ steps: [], wait: 300, dark: false }, []];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--dark") o.dark = true;
    else if (a === "--reload") o.steps.push(null);
    else if (isOption(a) && argv[i + 1] !== undefined) TAKES[a](o, argv[i += 1]);
    else if (a.startsWith("--")) throw new Bad(`${isOption(a) ? "값이 없음" : "모르는 옵션"}: ${a}\n${USAGE}`);
    else places.push(a);
  }
  if (places.length !== 2 || !o.width) throw new Bad(USAGE);
  if (extname(places[1]).toLowerCase() !== ".png") throw new Bad(`나올 그림은 .png: ${places[1]}`);
  return { ...o, url: addressOf(places[0]), out: resolve(places[1]) };
}

async function loaded(page, wait) {
  const end = Date.now() + LOAD_MS;
  const done = () => page.eval("!window.__shotOld && document.readyState === 'complete' && document.fonts.status === 'loaded'").catch(notYet);
  while (!(await done())) {
    if (Date.now() > end) return process.stderr.write(`shot: ${LOAD_MS / 1000}초가 지나도 다 읽지 못한 것이 있어 지금 화면으로 이어 감\n`);
    await sleep(100);
  }
  return sleep(wait);
}

// The mark is on the page that goes away: while it is there, the new one has not come.
async function step(b, page, js) {
  if (js !== null) return page.eval(js);
  await page.eval("window.__shotOld = true");
  await b.send("Page.reload", {}, page.sessionId);
  return "새로고침";
}

async function take(b, o) {
  const page = await b.open(null, { width: o.width, height: o.height, media: [{ name: "prefers-color-scheme", value: o.dark ? "dark" : "light" }] });
  const went = await b.send("Page.navigate", { url: o.url }, page.sessionId);
  if (went.errorText) throw new Error(`페이지를 열지 못함: ${o.url} (${went.errorText})`);
  await loaded(page, o.wait);
  for (const [i, js] of o.steps.entries()) {
    const got = await step(b, page, js);
    await loaded(page, o.wait);
    process.stdout.write(`${i + 1}: ${typeof got === "string" ? got : JSON.stringify(got)}\n`);
  }
  await page.shot(o.out);
}

// A page that opens an alert answers nothing until it is closed.
async function start(browser) {
  const onEvent = (method, _, session) => { if (method === "Page.javascriptDialogOpening") b.send("Page.handleJavaScriptDialog", { accept: true }, session).catch(() => {}); };
  const b = await launch({ browser, onEvent }).catch((e) => { throw new NoBrowser(`브라우저가 뜨지 않음: ${e.message}`); });
  return b;
}

async function main(argv) {
  if (argv.includes("--help")) return process.stdout.write(`${USAGE}\n`), 0;
  try {
    const o = parse(argv);
    const browser = browserPath();
    if (!browser) throw new NoBrowser("브라우저가 없음. CHROME, Playwright 폴더, 시스템의 Chrome, Edge, Chromium 을 모두 봄");
    const b = await start(browser);
    try { await take(b, o); } finally { b.close(); }
    process.stdout.write(`그림: ${o.out} (${o.width}x${o.height}${o.dark ? ", 다크" : ""})\n브라우저: ${browser}\n`);
    return 0;
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    return e instanceof NoBrowser ? 3 : e instanceof Bad ? 2 : 1;
  }
}

const real = (p) => {
  try {
    return realpathSync.native(p);
  } catch {
    return p;
  }
};
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
