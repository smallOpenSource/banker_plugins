// Tests for capture.mjs. Run from the repo root: node --test skills/ultra-chain/references/capture.test.mjs
// No browser: a fake Playwright records what the script asks for and writes a dummy PNG.
import { test, after } from "node:test";
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { UsageError, main, parseArgs, toUrl } from "./capture.mjs";
import { plantedNpm } from "../../../scripts/test-fixtures/planted-npm.mjs";

const tmp = mkdtempSync(join(tmpdir(), "capture-test-"));
after(() => rmSync(tmp, { recursive: true, force: true }));
const page = join(tmp, "mock.html");
writeFileSync(page, "<!doctype html><title>mock</title>");
const sink = () => ({ text: "", write(s) { this.text += s; } });

// A fake playwright module. failOn: a URL substring whose goto throws. launchFails: chromium.launch throws (a string: with that message).
function fakePlaywright({ failOn = null, launchFails = false } = {}) {
  const seen = { viewports: [], gotos: [], closed: 0, startedIn: null };
  const newPage = async ({ viewport }) => {
    seen.viewports.push(viewport);
    return {
      goto: async (url) => { seen.gotos.push(url); if (failOn && url.includes(failOn)) throw new Error("net::ERR_CONNECTION_REFUSED\nmore"); },
      waitForTimeout: async () => {},
      screenshot: async ({ path }) => writeFileSync(path, "PNG"),
      close: async () => {},
    };
  };
  const chromium = { launch: async () => {
    seen.startedIn = process.cwd();
    if (launchFails) throw new Error(launchFails === true ? "Executable doesn't exist at /x/chrome\nhint" : launchFails);
    return { newPage, close: async () => { seen.closed++; } };
  } };
  return { seen, load: async () => ({ chromium }) };
}

test("parseArgs reads options and named targets, and refuses what it cannot write safely", () => {
  const o = parseArgs(["--out", "v", "--viewport", "390x844", "--full", "--wait", "0", "mock-home=a.html", "actual-home=http://127.0.0.1:5/"]);
  assert.deepEqual(o.viewport, { width: 390, height: 844 });
  assert.equal(o.full, true);
  assert.equal(o.wait, 0);
  assert.deepEqual(o.targets.map((t) => t.name), ["mock-home", "actual-home"]);
  const bad = [[], ["--out", "v"], ["a=b.html"], ["--out", "v", "../x=b.html"], ["--out", "v", "a/b=c.html"], ["--out", "v", "=c.html"],
    ["--out", "v", "--viewport", "big", "a=b"], ["--out", "v", "--wait", "-1", "a=b"], ["--out", "v", "a=b", "a=c"], ["--out", "v", "--x", "a=b"], ["--out"]];
  for (const argv of bad) assert.throws(() => parseArgs(argv), UsageError, JSON.stringify(argv));
});

test("toUrl takes http(s) URLs and existing local files only", () => {
  assert.equal(toUrl("http://127.0.0.1:8080/mock/"), "http://127.0.0.1:8080/mock/");
  assert.equal(toUrl(page), pathToFileURL(page).href);
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", join(tmp, "missing.html"), tmp]) {
    assert.throws(() => toUrl(bad), UsageError, bad);
  }
});

test("main writes one PNG per target with the viewport asked for, and closes the browser", async () => {
  const out = join(tmp, "shots");
  const fake = fakePlaywright();
  const o = sink();
  const code = await main(["--out", out, "--viewport", "640x480", `mock=${page}`, "app=http://127.0.0.1:9/"], o, sink(), fake.load);
  assert.equal(code, 0);
  const results = JSON.parse(o.text);
  assert.deepEqual(results.map((r) => [r.name, r.ok]), [["mock", true], ["app", true]]);
  assert.ok(existsSync(join(out, "mock.png")) && readFileSync(join(out, "app.png"), "utf8") === "PNG");
  assert.deepEqual(fake.seen.viewports, [{ width: 640, height: 480 }, { width: 640, height: 480 }]);
  assert.equal(fake.seen.gotos[0], pathToFileURL(page).href);
  assert.equal(fake.seen.closed, 1);
});

test("a target that fails is reported and the others still run; exit 1", async () => {
  const fake = fakePlaywright({ failOn: "127.0.0.1:9" });
  const o = sink();
  const code = await main(["--out", join(tmp, "partial"), "down=http://127.0.0.1:9/", `mock=${page}`], o, sink(), fake.load);
  assert.equal(code, 1);
  const [down, mock] = JSON.parse(o.text);
  assert.equal(down.ok, false);
  assert.equal(down.error, "net::ERR_CONNECTION_REFUSED");
  assert.equal(mock.ok, true);
});

test("missing Playwright or browser exits 3 with an install hint; usage errors exit 2", async () => {
  const err = sink();
  const missing = async () => { throw new (await import("./capture.mjs")).NoBrowserError("playwright 패키지가 없습니다."); };
  assert.equal(await main(["--out", join(tmp, "x"), `m=${page}`], sink(), err, missing), 3);
  assert.match(err.text, /playwright/);
  const err2 = sink();
  assert.equal(await main(["--out", join(tmp, "y"), `m=${page}`], sink(), err2, fakePlaywright({ launchFails: true }).load), 3);
  assert.match(err2.text, /npx playwright install chromium/);
  assert.equal(await main(["--out", join(tmp, "z")], sink(), sink(), fakePlaywright().load), 2);
  assert.equal(await main(["--out", join(tmp, "z"), "m=javascript:alert(1)"], sink(), sink(), fakePlaywright().load), 2);
});

test("a browser that cannot start says what to install: the browser, or the libraries and fonts Linux needs, and names the missing library", async () => {
  const failure = async (launchFails) => { const err = sink(); assert.equal(await main(["--check"], sink(), err, fakePlaywright({ launchFails }).load), 3); return err.text; };
  // Playwright 1.64.1 on a bare Rocky 8: the first line does not name the cause
  const noLibrary = await failure("browserType.launch: Target page, context or browser has been closed\nBrowser logs:\n\n[pid=7][err] /pw/chrome-headless-shell: error while loading shared libraries: libnspr4.so: cannot open shared object file\nCall log:");
  assert.match(noLibrary, /libnspr4\.so: cannot open shared object file/);
  const noBrowser = await failure(true);
  assert.match(noBrowser, /Executable doesn't exist at \/x\/chrome/);
  for (const text of [noLibrary, noBrowser]) assert.match(text, /npx playwright install chromium.*Linux.*setup-playwright.*라이브러리와 글꼴/);
});

test("--check starts and closes the browser without capturing; exit 3 when it cannot", async () => {
  const fake = fakePlaywright();
  const o = sink();
  assert.equal(await main(["--check"], o, sink(), fake.load), 0);
  assert.deepEqual(JSON.parse(o.text), { playwright: true, browser: true });
  assert.equal(fake.seen.closed, 1);
  assert.deepEqual(fake.seen.gotos, []);
  assert.equal(await main(["--check"], sink(), sink(), fakePlaywright({ launchFails: true }).load), 3);
  assert.equal(await main(["--check", "--out", "x"], sink(), sink(), fake.load), 2);
  assert.equal(await main(["--check", `m=${page}`], sink(), sink(), fake.load), 2);
});

test("the browser starts in the temp folder, so what it logs there never lands in the user's repository", async () => {
  const here = process.cwd();
  for (const launchFails of [false, true]) {
    const fake = fakePlaywright({ launchFails });
    await main(["--check"], sink(), sink(), fake.load);
    assert.equal(realpathSync(fake.seen.startedIn), realpathSync(tmpdir()));
    assert.equal(process.cwd(), here);
  }
});

test("URLs are loopback-only unless --allow-remote; network paths, bad URLs and tiny viewports are refused", async () => {
  assert.equal(toUrl("http://localhost:5173/login"), "http://localhost:5173/login");
  assert.equal(toUrl("http://[::1]:8080/"), "http://[::1]:8080/");
  assert.throws(() => toUrl("https://example.com/"), /--allow-remote/);
  assert.equal(toUrl("https://example.com/", process.cwd(), true), "https://example.com/");
  for (const bad of ["\\\\server\\share\\a.html", "//server/share/a.html", "http://"]) assert.throws(() => toUrl(bad), UsageError, bad);
  for (const mixed of [String.raw`\/server/share/a.html`, String.raw`/\server\share\a.html`]) assert.throws(() => toUrl(mixed), /네트워크 경로/, mixed);
  for (const v of ["00x00", "99x800", "1280x10001"]) assert.throws(() => parseArgs(["--out", "o", "--viewport", v, "a=b"]), UsageError, v);
  const fake = fakePlaywright();
  assert.equal(await main(["--out", join(tmp, "r"), "--allow-remote", "app=https://example.com/"], sink(), sink(), fake.load), 0);
  assert.equal(await main(["--out", join(tmp, "r2"), "app=https://example.com/"], sink(), sink(), fake.load), 2);
});

test("--help prints the usage, --full among it, and exits 0 without loading a browser", async () => {
  const out = sink();
  let loaded = false;
  assert.equal(await main(["--help"], out, sink(), async () => { loaded = true; }), 0);
  assert.match(out.text, /^usage:/);
  assert.match(out.text, /--full .*CLI 출력/);
  assert.equal(loaded, false);
  assert.equal(await main(["-h"], sink(), sink()), 0);
});

// Playwright calls process.exit(1) when a Node older than its engines loads it; this package does the same.
test("a playwright that needs a newer Node is not loaded: exit 3 with the Node it needs, not the exit 1 of a failed capture", () => {
  const proj = join(tmp, "old-node");
  const at = join(proj, "node_modules", "playwright");
  mkdirSync(at, { recursive: true });
  writeFileSync(join(at, "package.json"), JSON.stringify({ name: "playwright", version: "9.9.9", main: "index.js", engines: { node: ">=99" } }));
  writeFileSync(join(at, "index.js"), "console.error('Please update your version of Node.js.'); process.exit(1);");
  const script = fileURLToPath(new URL("./capture.mjs", import.meta.url));
  for (const args of [["--check"], ["--out", join(proj, "o"), `m=${page}`]]) {
    const r = spawnSync(process.execPath, [script, "--playwright-from-project", ...args], { cwd: proj, encoding: "utf8" });
    assert.deepEqual([r.status, r.stdout], [3, ""], r.stderr);
    assert.equal(r.stderr.trim(), `capture: playwright 9.9.9 에는 Node 99 이상이 필요합니다(지금 ${process.versions.node}): ${join(realpathSync(at), "index.js")}`);
  }
});

// npm runs from the home folder; on Windows cmd.exe would take an npm.cmd lying there before the one on PATH.
test("the global npm root comes from the npm on PATH, not from one in the home folder", () => {
  const npm = plantedNpm();
  try {
    const code = `import { loadPlaywright } from ${JSON.stringify(new URL("./capture.mjs", import.meta.url).href)}; console.log((await loadPlaywright()).chromium);`;
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", env: npm.env });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(npm.result(), { seen: "1", planted: false });
    assert.equal(r.stdout.trim(), "global");
  } finally {
    npm.remove();
  }
});
