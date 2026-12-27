// Unit tests: launch error reasons, pass rule, result merge, --browser-in-container steps with a fake engine.
import { strict as assert } from "node:assert";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { classifyLaunchError, judge, launchBest, pool, probeBrowser } from "./browser-cell.mjs";
import { containerUrl, copySteps, groupLimit, mergeResults, parseResult, runBrowserGroup } from "./browsers.mjs";
import { locatePlaywright } from "./detect.mjs";
import { calls, fakeBin, fakeEnv, fakePlaywrightDir, tempDir } from "../../../scripts/test-fixtures/testbox-fakes.mjs";

const TESTBOX = fileURLToPath(new URL("./testbox.mjs", import.meta.url));

test("launch error reasons", () => {
  assert.equal(classifyLaunchError("browserType.launch: Executable doesn't exist at /x/webkit-2248/pw_run.sh"), "needs-browser");
  assert.equal(classifyLaunchError("browserType.launch: Host system is missing dependencies to run browsers."), "host-deps");
  assert.equal(classifyLaunchError("error while loading shared libraries: libgstreamer-1.0.so.0: cannot open shared object file"), "host-deps");
  assert.equal(classifyLaunchError("spawn /x/chrome EACCES"), "sandbox");
  assert.equal(classifyLaunchError("browserType.launch: Timeout 30000ms exceeded."), "timeout");
  assert.equal(classifyLaunchError("Target page, context or browser has been closed"), "launch-failed");
});

test("pass rule: 2xx or 3xx (or a file URL without response) and no page error", () => {
  assert.deepEqual(judge(200, 0), ["pass", ""]);
  assert.deepEqual(judge(304, 0), ["pass", ""]);
  assert.deepEqual(judge(null, 0), ["pass", ""]);
  assert.deepEqual(judge(404, 0), ["fail", "http-404"]);
  assert.deepEqual(judge(500, 2), ["fail", "http-500"]);
  assert.deepEqual(judge(200, 1), ["fail", "page-error"]);
});

test("pool runs at most jobs at once and keeps order", async () => {
  let live = 0;
  let peak = 0;
  const out = await pool([1, 2, 3, 4, 5], 2, async (n) => {
    live += 1; peak = Math.max(peak, live);
    await new Promise((r) => setTimeout(r, 20));
    live -= 1;
    return n * 10;
  });
  assert.deepEqual(out, [10, 20, 30, 40, 50]);
  assert.equal(peak, 2);
});

test("result merge: a cell the child never reported is timeout or launch-failed", () => {
  const cells = [{ id: "browser:A", group: "browser", target: "A", device: "A", browser: "chromium", png: "a.png" }, { id: "browser:B", group: "browser", target: "B", device: "B", browser: "chromium", png: "b.png" }];
  const now = new Date().toISOString();
  const stdout = `noise\nBANKER_TESTBOX_RESULT ${JSON.stringify({ cells: [{ id: "browser:A", status: "pass", reason: "", startedAt: now, endedAt: now, screenshot: "a.png" }] })}\n`;
  assert.ok(parseResult(stdout).cells);
  const merged = mergeResults(cells, { stdout, timedOut: true }, { out: "/o", log: "/o/browser.log" });
  assert.deepEqual(merged.map((c) => [c.status, c.reason]), [["pass", ""], ["unverified", "timeout"]]);
  assert.equal(merged[0].screenshot, join("/o", "a.png"));
  const crashed = mergeResults(cells, { stdout: "", stderr: "boom", timedOut: false }, { out: "/o" });
  assert.ok(crashed.every((c) => c.reason === "launch-failed"));
  const fatal = mergeResults(cells, { stdout: `BANKER_TESTBOX_RESULT ${JSON.stringify({ fatal: "needs-playwright", detail: "x" })}` }, { out: "/o" });
  assert.ok(fatal.every((c) => c.reason === "needs-playwright"));
});

test("container URL: Linux keeps loopback (--network host), others use the engine's host name", () => {
  assert.equal(containerUrl("http://127.0.0.1:8080/a", { kind: "podman" }, "linux"), "http://127.0.0.1:8080/a");
  assert.equal(containerUrl("http://127.0.0.1:8080/a", { kind: "podman" }, "darwin"), "http://host.containers.internal:8080/a");
  assert.equal(containerUrl("http://localhost:8080/a", { kind: "docker" }, "win32"), "http://host.docker.internal:8080/a");
  assert.equal(containerUrl("https://example.com/", { kind: "docker" }, "darwin"), "https://example.com/");
});

test("copy steps put both playwright and playwright-core", () => {
  const steps = copySteps("/stage", { dir: "/g/playwright", coreDir: "/g/playwright/node_modules/playwright-core" }, "n");
  assert.deepEqual(steps.map((s) => s[2]), ["n:/tb", "n:/tb/node_modules/playwright", "n:/tb/node_modules/playwright-core"]);
});

function runInFakeContainer(mode) {
  const fake = fakeBin(["podman"]);
  const out = tempDir();
  const argv = [TESTBOX, "run", "--url", "http://127.0.0.1:9/", "--browser-in-container", "--os", "none", "--engine", "podman", "--image", "playwright=localhost/fake-playwright:1", "--out", out];
  const r = spawnSync(process.execPath, argv, { env: fakeEnv(fake, { FAKE_MODE: mode }), encoding: "utf8" });
  return { fake, out, r, res: JSON.parse(readFileSync(join(out, "results.json"), "utf8")) };
}

test("--browser-in-container (fake engine): cp puts playwright and playwright-core, cells run in the container", (t) => {
  const loc = locatePlaywright();
  const { fake, r, res } = runInFakeContainer("ok");
  if (loc.error) {
    assert.ok(res.cells.every((c) => c.reason === "needs-playwright"), "no Playwright here: every cell needs-playwright");
    return t.skip("Playwright 없음. needs-playwright 사유만 확인");
  }
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const log = calls(fake).filter((c) => c.tool === "podman");
  const cps = log.filter((c) => c.args[0] === "cp" && c.args[2] && c.args[2].includes(":/tb"));
  assert.ok(cps.some((c) => c.args[1] === loc.info.dir && c.args[2].endsWith(":/tb/node_modules/playwright")));
  assert.ok(cps.some((c) => c.args[1] === loc.info.coreDir && c.args[2].endsWith(":/tb/node_modules/playwright-core")));
  const create = log.find((c) => c.args[0] === "create").args;
  assert.ok(create.includes("localhost/fake-playwright:1"));
  if (process.platform === "linux") assert.deepEqual(create.slice(create.indexOf("--network"), create.indexOf("--network") + 2), ["--network", "host"]);
  assert.ok(log.some((c) => c.args[0] === "rm"), "the container is removed");
  assert.ok(res.cells.length >= 1 && res.cells.every((c) => c.status === "pass" && c.where === "container"));
});

test("--browser-in-container (fake engine): missing image is needs-image with the setup --playwright-image hint", (t) => {
  const { fake, r, res } = runInFakeContainer("missing");
  if (locatePlaywright().error) {
    assert.ok(res.cells.every((c) => c.reason === "needs-playwright"));
    return t.skip("Playwright 없음. needs-playwright 사유만 확인");
  }
  assert.equal(r.status, 4);
  assert.ok(res.cells.every((c) => c.reason === "needs-image" && /--playwright-image/.test(c.hint)));
  assert.ok(!calls(fake).some((c) => ["pull", "create"].includes(c.args[0])));
});

// A browser type that records how it was started; persistentBrowser null is an older Playwright's context.browser().
function fakeType(calls, persistentBrowser) {
  return {
    launch: async (o) => {
      calls.push(["launch", o.channel || "shell"]);
      if (!o.channel) throw new Error("Executable doesn't exist at x");
      return { close: async () => {} };
    },
    launchPersistentContext: async (dir, o) => {
      if (persistentBrowser) persistentBrowser.dir = dir;
      calls.push(["persistent", o.channel, dir, JSON.parse(readFileSync(join(dir, "Local State"), "utf8")).password_manager.os_password_blank]);
      return { browser: () => persistentBrowser, close: async () => {} };
    },
  };
}

test("on Windows the full Chromium starts on a profile that already answers the blank-password test", async () => {
  const run = async (platform, browser) => {
    const calls = [];
    const r = await probeBrowser({ chromium: fakeType(calls, browser) }, "chromium", 1000, platform);
    return [r.variant, calls];
  };
  // Like a real one, it still writes to its profile while it closes.
  const running = () => {
    const b = { close: async () => { await new Promise((r) => setTimeout(r, 20)); b.wrote = existsSync(b.dir); } };
    return b;
  };
  const browser = running();
  const [variant, calls] = await run("win32", browser);
  assert.equal(variant, "chromium");
  assert.deepEqual(calls.map((c) => [c[0], c[1], c[3]]), [["launch", "shell", undefined], ["persistent", "chromium", false]]);
  assert.equal(existsSync(calls[1][2]), false, "the profile is removed when the browser closes");
  assert.equal(browser.wrote, true, "and not before it has closed");
  const cells = [];
  const best = await launchBest({ chromium: fakeType(cells, running()) }, "chromium", 1000, "win32");
  assert.deepEqual([best.variant, cells.map((c) => c[0])], ["chromium", ["launch", "persistent"]]);
  await best.browser.close();
  assert.equal(existsSync(cells[1][2]), false);
  const old = (await run("win32", null))[1];
  assert.deepEqual(old.map((c) => c[0]), ["launch", "persistent", "launch"]);
  assert.equal(existsSync(old[1][2]), false);
  assert.deepEqual((await run("linux", browser))[1], [["launch", "shell"], ["launch", "chromium"]]);
});

// A folder with a fake Playwright whose browser writes into the profile folder the parent named (as the full Chromium
// on Windows does) and then ends without cleaning ("crash") or never answers ("hang").
function stuckPlaywright(how) {
  const dir = fakePlaywrightDir();
  writeFileSync(join(dir, "node_modules", "playwright", "index.mjs"), `import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const type = { launch: () => {
  const spec = JSON.parse(readFileSync(process.argv[process.argv.indexOf("--spec") + 1], "utf8"));
  mkdirSync(join(spec.profileDir, "p", "Default"), { recursive: true });
  writeFileSync(join(spec.profileDir, "p", "Local State"), "{}");
  if (${JSON.stringify(how)} === "crash") process.exit(1);
  setInterval(() => {}, 1000);
  return new Promise(() => {});
} };
export const devices = { "Desktop Chrome": { defaultBrowserType: "chromium" } };
export const chromium = type;
export const webkit = type;
`);
  return dir;
}

test("the profiles of a child that ended without cleaning up go with the folder the parent made for them", async () => {
  const pw = stuckPlaywright("crash");
  const added = [];
  const temps = new Set();
  temps.add = (dir) => { added.push(dir); return Set.prototype.add.call(temps, dir); };
  const o = { devices: ["Desktop Chrome"], browsers: ["chromium"], jobs: 1, timeout: 30, launchTimeout: 30, url: "http://127.0.0.1:9/", browserInContainer: false };
  const cells = await runBrowserGroup({ o, out: tempDir(), engine: null, tracker: { containers: new Set(), temps },
    pw: { devices: { "Desktop Chrome": { defaultBrowserType: "chromium" } } }, pwInfo: { entry: join(pw, "node_modules", "playwright", "index.mjs") } });
  assert.deepEqual(cells.map((c) => [c.status, c.reason]), [["unverified", "launch-failed"]]);
  assert.equal(added.length, 1, "the folder is in tracker.temps, so an interrupted run removes it too");
  assert.equal(existsSync(added[0]), false);
  assert.equal(temps.size, 0);
});

test("--timeout is also the limit for starting a browser, and the hint names the limit that ran out", () => {
  const dir = fakePlaywrightDir();
  writeFileSync(join(dir, "node_modules", "playwright", "index.mjs"), `const type = { launch: async (o) => { throw new Error("browserType.launch: Timeout " + o.timeout + "ms exceeded."); } };
export const devices = { "Desktop Safari": { defaultBrowserType: "webkit" } };
export const chromium = type;
export const webkit = type;
`);
  const launch = (...more) => {
    const argv = [TESTBOX, "run", "--url", "http://127.0.0.1:9/", "--os", "none", "--devices", "Desktop Safari", "--playwright-dir", dir, "--out", tempDir(), "--json", ...more];
    const [cell] = JSON.parse(spawnSync(process.execPath, argv, { encoding: "utf8" }).stdout).cells;
    return [cell.reason, cell.detail, cell.hint];
  };
  assert.deepEqual(launch(), ["timeout", "browserType.launch: Timeout 60000ms exceeded.", "브라우저를 띄우다 60초를 넘김. --timeout 을 그보다 늘림"]);
  assert.deepEqual(launch("--timeout", "90"), ["timeout", "browserType.launch: Timeout 90000ms exceeded.", "브라우저를 띄우다 90초를 넘김. --timeout 을 그보다 늘림"]);
  assert.ok(groupLimit({ timeout: 90, launchTimeout: 90, jobs: 1 }, 1) > 3 * 90000, "both chromium builds and the cell fit in the time of the child");
});

test("run --os none on the host never starts a container engine (a slow or broken docker cannot hold it up)", () => {
  const fake = fakeBin(["docker", "podman"]);
  const argv = [TESTBOX, "run", "--url", "http://127.0.0.1:9/", "--os", "none", "--devices", "Desktop Chrome", "--playwright-dir", stuckPlaywright("crash"), "--out", tempDir(), "--json"];
  const r = spawnSync(process.execPath, argv, { env: fakeEnv(fake), encoding: "utf8" });
  assert.equal(r.status, 4, r.stderr);
  assert.deepEqual(calls(fake), []);
  assert.ok(JSON.parse(r.stdout).notes.includes("컨테이너 묶음 요청 안 됨(--os none)"));
});

test("SIGTERM during a run removes the profiles of its browser child", { skip: process.platform === "win32" && "Windows: 프로세스에 SIGTERM 을 보낼 수 없음(OS 고유)", timeout: 60000 }, async () => {
  const temp = tempDir();
  const argv = [TESTBOX, "run", "--url", "http://127.0.0.1:9/", "--os", "none", "--devices", "Desktop Chrome", "--playwright-dir", stuckPlaywright("hang"), "--out", tempDir()];
  const child = spawn(process.execPath, argv, { env: { ...process.env, TMPDIR: temp }, stdio: "ignore" });
  const ended = new Promise((done) => child.on("exit", (code) => done(code)));
  const seen = () => readdirSync(temp).some((n) => existsSync(join(temp, n, "p", "Local State")));
  for (const until = Date.now() + 30000; !seen() && child.exitCode === null && Date.now() < until;) await new Promise((r) => setTimeout(r, 50));
  assert.ok(seen(), "the browser wrote its profile");
  child.kill("SIGTERM");
  assert.equal(await ended, 143);
  assert.deepEqual(readdirSync(temp), []);
});

test("a seeded profile goes into the folder it is given, and goes away when the process exits before the browser closed", async () => {
  const dir = tempDir();
  const made = [];
  const best = await launchBest({ chromium: fakeType(made, { close: async () => {} }) }, "chromium", 1000, "win32", dir);
  assert.equal(dirname(made[1][2]), dir);
  await best.browser.close();
  assert.deepEqual(readdirSync(dir), []);
  // detect starts browsers in its own process: Playwright ends them on Ctrl-C, then the process exits.
  assert.deepEqual(exitWithProfile(dir, OPENED), { status: 5, locked: 0 });
  assert.deepEqual(readdirSync(dir), []);
});

const OPENED = "async () => ({ browser: () => ({ close: async () => {} }) })";

// Runs launchSeeded with this launchPersistentContext in a process that then exits with 5; the first `locks` unlinkSync calls
// throw EPERM, as Windows does while the ended browser's files are still locked. locked: how many did.
function exitWithProfile(dir, launchPersistentContext, locks = 0) {
  const cell = new URL("./browser-cell.mjs", import.meta.url).href;
  const code = `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const real = fs.unlinkSync;
let locked = 0;
fs.unlinkSync = (...a) => { if (locked < ${locks}) { locked += 1; throw Object.assign(new Error("EPERM"), { code: "EPERM" }); } return real(...a); };
syncBuiltinESMExports();
const { launchSeeded } = await import(${JSON.stringify(cell)});
await launchSeeded({ launchPersistentContext: ${launchPersistentContext} }, {}, process.env.PROFILES);
process.on("exit", () => fs.writeSync(1, String(locked)));
process.exit(5);`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", env: { ...process.env, PROFILES: dir }, timeout: 20000 });
  assert.equal(r.stderr, "");
  return { status: r.status, locked: Number(r.stdout) };
}

test("a seeded profile still locked when the process exits is tried again for up to 2 seconds", () => {
  const dir = tempDir();
  assert.deepEqual(exitWithProfile(dir, OPENED, 3), { status: 5, locked: 3 });
  assert.deepEqual(readdirSync(dir), []);
  const start = Date.now();
  assert.equal(exitWithProfile(dir, OPENED, 1e9).status, 5, "one that stays locked does not hold the exit for long");
  assert.ok(Date.now() - start < 6000, `${Date.now() - start} ms`);
});

test("a seeded profile goes away when the process exits while the browser is still starting", () => {
  const dir = tempDir();
  assert.equal(exitWithProfile(dir, "async () => process.exit(5)").status, 5);
  assert.deepEqual(readdirSync(dir), []);
});
