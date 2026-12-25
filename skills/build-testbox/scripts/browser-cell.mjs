#!/usr/bin/env node
// Browser cells of build-testbox. Runs on the host (a child of testbox.mjs) or inside the Playwright image
// (--browser-in-container), so the only file of this skill it imports is remove-tree.mjs, which stageRunner (browsers.mjs)
// puts beside it. Each browser type starts once; each device gets its own context. A cell passes when the response is 2xx or 3xx (a file URL has none) and the page threw nothing.
//
//   node browser-cell.mjs --playwright <playwright entry file> --spec <spec.json>
//
// spec: { url, jobs, timeoutMs, settleMs, outDir, profileDir?, cells: [{ id, device, browser, png }] }
// profileDir: where new profiles go (default: the OS temp folder); the parent removes it when it ends this process.
// Prints one line "BANKER_TESTBOX_RESULT <json>": { cells: [...] } or { fatal, detail }.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { removeTree } from "./remove-tree.mjs";

export const RESULT_TAG = "BANKER_TESTBOX_RESULT ";

const firstLine = (e) => String((e && e.message) || e || "").split(/\r?\n/).map((l) => l.trim()).find(Boolean) || "";

export function classifyLaunchError(message) {
  const m = String(message || "");
  if (/Executable doesn't exist/i.test(m)) return "needs-browser";
  if (/missing dependencies|error while loading shared libraries|cannot open shared object file/i.test(m)) return "host-deps";
  if (/\bEPERM\b|\bEACCES\b|Operation not permitted|Permission denied/i.test(m)) return "sandbox";
  if (/Timeout \d+ms exceeded|timed out/i.test(m)) return "timeout";
  return "launch-failed";
}

// chromium: Playwright's headless shell first, then the full Chromium (channel "chromium"); webkit has one build.
const VARIANTS = {
  chromium: [["headless-shell", {}], ["chromium", { channel: "chromium" }]],
  webkit: [["webkit", {}]],
};

// For an exit listener, which cannot wait for a promise. Tries for 2 seconds: the files of a browser that has just ended
// can still be locked on Windows.
function removeDirNow(dir) {
  for (let i = 0; i < 10; i += 1) {
    try {
      removeTree(dir);
      return;
    } catch {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    }
  }
}

// The full Chromium (153 and later) on Windows tests a fresh profile's account for a blank password with a sign-in that
// fails; ten of them lock the account. A Local State that already holds the answer skips the test, and only a persistent
// context takes a profile. Its browser() is null in an older Playwright, which then launches as before.
export async function launchSeeded(type, options, base = tmpdir()) {
  const profile = mkdtempSync(join(base, "banker-testbox-profile-"));
  // The async rm waits between its tries without holding the event loop: on Windows a file can still be locked (EPERM).
  const removeNow = () => removeDirNow(profile);
  const remove = async () => {
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => { /* the OS cleans its temp folder */ });
    process.off("exit", removeNow);
  };
  process.on("exit", removeNow); // from here on: Ctrl-C can come while the browser is still starting
  try {
    const answer = { password_manager: { os_password_blank: false, os_password_last_changed: "9223372036854775807" } };
    writeFileSync(join(profile, "Local State"), JSON.stringify(answer), { flag: "wx" });
    const context = await type.launchPersistentContext(profile, options);
    const browser = context.browser();
    if (browser) {
      // Not on "disconnected": it comes while the browser is still writing its profile.
      const close = browser.close.bind(browser);
      browser.close = async () => { try { await close(); } finally { await remove(); } };
      // Put last again: at the exit Playwright's own listener, added by the launch, must end the browser first.
      process.off("exit", removeNow);
      process.on("exit", removeNow);
      return browser;
    }
    await context.close();
  } catch (e) {
    await remove();
    throw e;
  }
  await remove();
  return type.launch(options);
}

async function tryLaunch(pw, name, options, timeoutMs, platform = process.platform, profileDir = undefined) {
  const start = platform === "win32" && options.channel ? (type, o) => launchSeeded(type, o, profileDir) : (type, o) => type.launch(o);
  try {
    return { browser: await start(pw[name], { ...options, timeout: timeoutMs }) };
  } catch (e) {
    const message = String((e && e.message) || e);
    return { reason: classifyLaunchError(message), detail: firstLine(message).slice(0, 300) };
  }
}

// The reason to report when no variant starts: a missing executable says less than a missing library.
// No variant at all means the browser name is unknown.
function worstReason(failures, name) {
  if (!failures.length) return { reason: "launch-failed", detail: `모르는 브라우저 ${name}` };
  const telling = failures.find((f) => f.reason !== "needs-browser");
  return telling || failures[0];
}

// { browser, variant } or { reason, detail }.
export async function launchBest(pw, name, timeoutMs = 30000, platform = process.platform, profileDir = undefined) {
  const failures = [];
  for (const [variant, options] of VARIANTS[name] || []) {
    const r = await tryLaunch(pw, name, options, timeoutMs, platform, profileDir);
    if (r.browser) return { browser: r.browser, variant };
    failures.push({ ...r, variant });
  }
  return worstReason(failures, name);
}

// detect: each variant started and closed. { runnable, variant, reason, detail, variants: { <v>: { ok, reason?, detail? } } }
export async function probeBrowser(pw, name, timeoutMs = 30000, platform = process.platform) {
  const variants = {};
  for (const [variant, options] of VARIANTS[name] || []) {
    const r = await tryLaunch(pw, name, options, timeoutMs, platform);
    if (r.browser) await r.browser.close().catch(() => {});
    variants[variant] = r.browser ? { ok: true } : { ok: false, reason: r.reason, detail: r.detail };
  }
  const ok = Object.entries(variants).find(([, v]) => v.ok);
  if (ok) return { runnable: true, variant: ok[0], variants };
  const worst = worstReason(Object.values(variants), name);
  return { runnable: false, reason: worst.reason, detail: worst.detail, variants };
}

export function judge(httpStatus, pageErrors) {
  if (httpStatus !== null && (httpStatus < 200 || httpStatus >= 400)) return ["fail", `http-${httpStatus}`];
  if (pageErrors > 0) return ["fail", "page-error"];
  return ["pass", ""];
}

async function visit(browser, pw, cell, spec) {
  const context = await browser.newContext({ ...pw.devices[cell.device] });
  const pageErrors = [];
  const consoleErrors = [];
  try {
    const page = await context.newPage();
    page.on("pageerror", (e) => pageErrors.push(firstLine(e).slice(0, 300)));
    page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 300)); });
    const response = await page.goto(spec.url, { waitUntil: "load", timeout: spec.timeoutMs });
    if (spec.settleMs) await page.waitForTimeout(spec.settleMs);
    const title = await page.title();
    await page.screenshot({ path: join(spec.outDir, cell.png) });
    const httpStatus = response ? response.status() : null;
    const [status, reason] = judge(httpStatus, pageErrors.length);
    return { status, reason, httpStatus, title, pageErrors, consoleErrors, screenshot: cell.png };
  } finally {
    await context.close().catch(() => {});
  }
}

async function runCell(browser, pw, cell, spec, variant) {
  const startedAt = new Date().toISOString();
  let timer;
  const limit = new Promise((r) => { timer = setTimeout(() => r({ status: "unverified", reason: "timeout" }), spec.timeoutMs + 5000); });
  let result;
  try {
    result = await Promise.race([visit(browser, pw, cell, spec), limit]);
  } catch (e) {
    const timeout = /Timeout \d+ms exceeded/i.test(String(e && e.message));
    result = { status: timeout ? "unverified" : "fail", reason: timeout ? "timeout" : "page-error", detail: firstLine(e).slice(0, 300) };
  } finally {
    clearTimeout(timer);
  }
  return { id: cell.id, variant, ...result, startedAt, endedAt: new Date().toISOString() };
}

export async function pool(items, jobs, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(jobs, items.length)) }, worker));
  return results;
}

async function runBrowser(pw, name, cells, spec) {
  const startedAt = new Date().toISOString();
  const launched = await launchBest(pw, name, Math.min(spec.timeoutMs, 60000), process.platform, spec.profileDir);
  if (!launched.browser) {
    const endedAt = new Date().toISOString();
    return cells.map((c) => ({ id: c.id, status: "unverified", reason: launched.reason, detail: launched.detail, startedAt, endedAt }));
  }
  try {
    return await pool(cells, spec.jobs || 1, (c) => runCell(launched.browser, pw, c, spec, launched.variant));
  } finally {
    await launched.browser.close().catch(() => {});
  }
}

// All browser types at once; the cells of one type share its jobs.
async function runGroup(pw, spec) {
  mkdirSync(spec.outDir, { recursive: true });
  const byBrowser = new Map();
  for (const c of spec.cells) byBrowser.set(c.browser, [...(byBrowser.get(c.browser) || []), c]);
  const groups = await Promise.all([...byBrowser].map(([name, cells]) => runBrowser(pw, name, cells, spec)));
  return groups.flat();
}

export async function importPlaywright(entry) {
  const mod = await import(pathToFileURL(entry).href);
  return mod.chromium ? mod : mod.default;
}

function argOf(argv, flag) {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

async function main(argv) {
  const entry = argOf(argv, "--playwright");
  const specFile = argOf(argv, "--spec");
  let pw;
  try {
    pw = await importPlaywright(entry);
  } catch (e) {
    return { fatal: "needs-playwright", detail: firstLine(e) };
  }
  const spec = JSON.parse(readFileSync(specFile, "utf8"));
  return { cells: await runGroup(pw, spec) };
}

// Run directly, also through a linked path or another spelling: both sides as real paths.
const realOr = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};
const isMain = process.argv[1] && realOr(process.argv[1]) === realOr(fileURLToPath(import.meta.url));
if (isMain) {
  main(process.argv.slice(2))
    .then((r) => { process.stdout.write(`${RESULT_TAG}${JSON.stringify(r)}\n`); process.exit(0); })
    .catch((e) => { process.stdout.write(`${RESULT_TAG}${JSON.stringify({ fatal: "launch-failed", detail: firstLine(e) })}\n`); process.exit(0); });
}
