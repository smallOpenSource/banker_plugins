// detect --json against values this test finds on its own: the Playwright package.json, a real headless start, the
// engine rule, `<engine> image inspect`. The local image list is the same before and after (nothing downloaded).
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import { launchSeeded } from "./browser-cell.mjs";
import { parseOsRelease, renderDetect } from "./detect.mjs";
import { which } from "./proc.mjs";
import { fakeBin, fakeEnv, fakePlaywrightDir, pickyPlaywrightDir, tempDir } from "../../../scripts/test-fixtures/testbox-fakes.mjs";
import { plantedNpm } from "../../../scripts/test-fixtures/planted-npm.mjs";

const TESTBOX = fileURLToPath(new URL("./testbox.mjs", import.meta.url));

function npmRoot() {
  const opts = { encoding: "utf8", cwd: homedir() };
  const r = process.platform === "win32" ? spawnSync("npm.cmd root -g", { ...opts, shell: true }) : spawnSync("npm", ["root", "-g"], opts);
  return String(r.stdout || "").trim();
}

// BUILD_TESTBOX_PLAYWRIGHT_DIR (a test box's tool folder) comes before the global npm root, as in detect.
function ownPlaywright() {
  const given = process.env.BUILD_TESTBOX_PLAYWRIGHT_DIR;
  const dir = given ? join(given, "node_modules", "playwright") : join(npmRoot(), "playwright");
  try {
    return { dir, version: JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version };
  } catch {
    return null;
  }
}

async function startsHeadless(dir, name) {
  const mod = await import(pathToFileURL(join(dir, "index.mjs")).href);
  const pw = mod.chromium ? mod : mod.default;
  for (const opts of name === "chromium" ? [{}, { channel: "chromium" }] : [{}]) {
    try {
      const o = { ...opts, timeout: 30000 };
      const b = await (process.platform === "win32" && opts.channel ? launchSeeded(pw[name], o) : pw[name].launch(o));
      await b.close();
      return true;
    } catch { /* next build */ }
  }
  return false;
}

function ownEngine() {
  const docker = which("docker");
  const podman = which("podman");
  const emu = docker ? /podman/i.test(`${spawnSync(docker, ["--version"], { encoding: "utf8" }).stdout}`) : false;
  if (docker && !emu) return { name: "docker", bin: docker };
  if (podman) return { name: "podman", bin: podman };
  return docker ? { name: "docker", bin: docker } : null;
}

const imageList = (engine) => (engine ? spawnSync(engine.bin, ["images", "-q", "--no-trunc"], { encoding: "utf8" }).stdout.split("\n").filter(Boolean).sort() : []);

test("detect --json matches independently found values and downloads nothing", async () => {
  const engine = ownEngine();
  const before = imageList(engine);
  const r = spawnSync(process.execPath, [TESTBOX, "detect", "--json"], { encoding: "utf8", cwd: homedir() });
  assert.equal(r.status, 0, r.stderr);
  const d = JSON.parse(r.stdout);
  const pw = ownPlaywright();
  assert.equal(d.playwright.found, Boolean(pw));
  if (pw) assert.equal(d.playwright.version, pw.version);
  for (const name of ["chromium", "webkit"]) {
    const expected = pw ? await startsHeadless(pw.dir, name) : false;
    assert.equal(d.browsers[name].runnable, expected, `${name}: ${d.browsers[name].reason || ""}`);
    if (!expected) assert.match(d.browsers[name].reason, /^(needs-playwright|needs-browser|host-deps|launch-failed|sandbox|timeout)$/);
  }
  assert.equal(d.engine ? d.engine.name : null, engine ? engine.name : null);
  for (const [key, img] of Object.entries(d.images)) {
    const present = engine ? spawnSync(engine.bin, ["image", "inspect", img.image], { stdio: "ignore" }).status === 0 : false;
    assert.equal(img.present, present, `${key} ${img.image}`);
  }
  assert.deepEqual(Object.keys(d.host), ["platform", "arch", "release", "node", "os", "el8"]);
  assert.deepEqual(imageList(engine), before, "no image was pulled");
});

test("the os-release text tells the name to show and whether the host is EL8", () => {
  const rocky = (v) => `NAME="Rocky Linux"\nID="rocky"\nID_LIKE="rhel centos fedora"\nVERSION_ID="${v}"\nPRETTY_NAME="Rocky Linux ${v} (x)"\n`;
  assert.deepEqual(parseOsRelease(rocky("8.10")), { os: "Rocky Linux 8.10 (x)", el8: true });
  assert.deepEqual(parseOsRelease(rocky("9.4")), { os: "Rocky Linux 9.4 (x)", el8: false });
  assert.equal(parseOsRelease('ID="rhel"\nID_LIKE="fedora"\nVERSION_ID="8.6"\n').el8, true);
  assert.equal(parseOsRelease('ID="ol"\nID_LIKE="fedora"\nVERSION_ID="8.9"\n').el8, true, "Oracle Linux names no rhel");
  assert.equal(parseOsRelease("ID='centos'\r\nVERSION_ID='8'\r\n").el8, true);
  assert.equal(parseOsRelease('ID=debian\nVERSION_ID="8"\n').el8, false, "another system's 8");
  assert.equal(parseOsRelease('ID="rocky"\nVERSION_ID="80"\n').el8, false);
  assert.deepEqual(parseOsRelease(""), { os: null, el8: false });
});

test("detect names the distribution on the host line", () => {
  const gone = { runnable: false, reason: "needs-playwright" };
  const base = { playwright: { found: false, error: "x" }, browsers: { chromium: gone, webkit: gone }, engines: { docker: { present: false } }, engine: null, images: {} };
  const first = (os) => renderDetect({ ...base, host: { platform: "linux", arch: "x64", os } }).split("\n")[0];
  assert.equal(first("Rocky Linux 8.10 (x)"), "호스트: linux x64, Rocky Linux 8.10 (x)");
  assert.equal(first(null), "호스트: linux x64");
});

test("detect text output and --help first line", () => {
  const help = spawnSync(process.execPath, [TESTBOX, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout.split("\n")[0], /^build-testbox: /);
  const none = spawnSync(process.execPath, [TESTBOX], { encoding: "utf8" });
  assert.equal(none.status, 2);
  const bad = spawnSync(process.execPath, [TESTBOX, "run", "--jobs", "0"], { encoding: "utf8" });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--jobs/);
  const text = spawnSync(process.execPath, [TESTBOX, "detect"], { encoding: "utf8", cwd: homedir() });
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^호스트: /);
  assert.match(text.stdout, /- chromium: /);
  assert.match(text.stdout, /엔진: /);
});

test("Playwright location: --playwright-dir before BUILD_TESTBOX_PLAYWRIGHT_DIR; a given folder without it is not found (no fallback)", () => {
  const fake = fakeBin(["podman"]);
  const fromEnv = fakePlaywrightDir("1.0.0-env");
  const fromFlag = fakePlaywrightDir("2.0.0-flag");
  const detectWith = (args, extra) => {
    const r = spawnSync(process.execPath, [TESTBOX, "detect", "--json", "--os", "none", ...args], { encoding: "utf8", cwd: homedir(), env: fakeEnv(fake, extra) });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const env = detectWith([], { BUILD_TESTBOX_PLAYWRIGHT_DIR: fromEnv });
  assert.equal(env.playwright.found, true, env.playwright.error);
  assert.deepEqual([env.playwright.version, env.playwright.from, env.playwright.base], ["1.0.0-env", "dir", fromEnv]);
  assert.equal(env.browsers.chromium.runnable, true, "the fake package starts every browser");
  const flag = detectWith(["--playwright-dir", fromFlag], { BUILD_TESTBOX_PLAYWRIGHT_DIR: fromEnv });
  assert.deepEqual([flag.playwright.version, flag.playwright.base], ["2.0.0-flag", fromFlag]);
  const empty = tempDir("banker-testbox-nopw-");
  const none = detectWith([], { BUILD_TESTBOX_PLAYWRIGHT_DIR: empty });
  assert.equal(none.playwright.found, false);
  assert.ok(none.playwright.error.includes(empty), none.playwright.error);
  assert.equal(none.browsers.chromium.reason, "needs-playwright");
  const blank = spawnSync(process.execPath, [TESTBOX, "detect", "--playwright-dir", " "], { encoding: "utf8" });
  assert.equal(blank.status, 2);
  assert.match(blank.stderr, /--playwright-dir/);
});

test("a Playwright that needs a newer Node is not loaded: detect and run go on and say which Node it needs", () => {
  const fake = fakeBin(["podman"]);
  const dir = pickyPlaywrightDir("9.9.9");
  const pkg = join(dir, "node_modules", "playwright");
  const page = join(dir, "page.html");
  writeFileSync(page, "<!doctype html><title>t</title>");
  const out = join(dir, "out");
  const testbox = (...args) => spawnSync(process.execPath, [TESTBOX, ...args, "--playwright-dir", dir], { encoding: "utf8", cwd: homedir(), env: fakeEnv(fake) });
  const needs = `playwright 9.9.9 에는 Node 99 이상이 필요합니다(지금 ${process.versions.node}): `;
  const d = testbox("detect", "--json", "--os", "none");
  assert.equal(d.status, 0, d.stderr);
  const { playwright, browsers } = JSON.parse(d.stdout);
  assert.deepEqual([playwright.found, playwright.version, realpathSync(playwright.dir)], [false, "9.9.9", realpathSync(pkg)]);
  assert.ok(playwright.error.startsWith(needs) && playwright.error.includes(playwright.entry), playwright.error);
  assert.equal(browsers.chromium.reason, "needs-playwright");
  const r = testbox("run", "--url", page, "--os", "none", "--devices", "Desktop Chrome", "--out", out);
  assert.equal(r.status, 4, r.stderr);
  const [cell] = JSON.parse(readFileSync(join(out, "results.json"), "utf8")).cells;
  assert.deepEqual([cell.status, cell.reason], ["unverified", "needs-playwright"]);
  assert.ok(cell.detail.startsWith(needs), cell.detail);
  assert.match(r.stdout, /\| needs-playwright \| [\d.]+ \| Playwright 가 요구하는 Node 99 이상으로 다시 실행 \|/, "the table does not send the user to install Playwright");
});

// npm runs from the home folder; on Windows cmd.exe would take an npm.cmd lying there before the one on PATH.
test("the global npm root comes from the npm on PATH, not from one in the home folder", () => {
  const npm = plantedNpm();
  try {
    const code = `import { locatePlaywright } from ${JSON.stringify(new URL("./detect.mjs", import.meta.url).href)}; console.log(locatePlaywright(false, process.cwd(), null, {}).info?.version);`;
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", env: npm.env });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(npm.result(), { seen: "1", planted: false });
    assert.equal(r.stdout.trim(), "0.0.0-global");
  } finally {
    npm.remove();
  }
});
