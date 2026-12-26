// Test-only helpers for build-testbox: fake executables (an engine, npx) put first on PATH, and a log of the
// calls they got. Each fake is a Node script behind a POSIX sh wrapper and a Windows .cmd wrapper.
// Not shipped (scripts/ is outside package.json's files), so the npm package, the Codex install copy and the Codex
// plugin's skills/build-testbox/ never carry it.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

// The fake: appends {tool, args, cwd} to FAKE_LOG and answers by FAKE_MODE.
//   ok       image inspect 0, create prints an id, inspect prints FAKE_NET (bridge), cp 0 (a cp of <stage>/. keeps
//            the stage path), start prints passing browser results for the staged spec, pull 0, rm 0
//   missing  image inspect fails with "image not known", the rest as ok
//   denied   every call fails with a permission error (exit 125)
//   hang     start never ends (a container still running when the run is stopped), the rest as ok
// npx: exit 0.
const FAKE_SOURCE = String.raw`
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
const tool = basename(process.argv[2]);
const args = process.argv.slice(3);
const mode = process.env.FAKE_MODE || "ok";
appendFileSync(process.env.FAKE_LOG, JSON.stringify({ tool, args, cwd: process.cwd() }) + "\n");
const state = process.env.FAKE_LOG + ".stage";
const say = (s) => process.stdout.write(s + "\n");
function startStaged() {
  if (!existsSync(state)) return 0;
  const spec = JSON.parse(readFileSync(join(readFileSync(state, "utf8"), "spec.json"), "utf8"));
  const now = new Date().toISOString();
  const cells = spec.cells.map((c) => ({ id: c.id, status: "pass", reason: "", startedAt: now, endedAt: now, variant: "fake", url: spec.url }));
  say("BANKER_TESTBOX_RESULT " + JSON.stringify({ cells }));
  return 0;
}
const ENGINE = {
  "--version": () => (say(tool + " version 9.9.9-fake"), 0),
  image: () => (mode === "missing" ? (process.stderr.write("Error: " + args.at(-1) + ": image not known\n"), 125) : 0),
  inspect: () => (say(process.env.FAKE_NET || "bridge"), 0),
  cp: () => (args[2].endsWith(":/tb") && writeFileSync(state, args[1].slice(0, -1)), 0),
  start: () => (mode === "hang" ? (setInterval(() => {}, 1000), undefined) : startStaged()),
  create: () => (say("fakeid"), 0),
};
function engine() {
  if (mode === "denied") { process.stderr.write("Error: open /run/podman/podman.sock: permission denied\n"); return 125; }
  return (ENGINE[args[0]] || (() => 0))();
}
process.exitCode = tool === "npx" ? 0 : engine();
`;

// Temporary folders made here are removed when the test process exits.
const MADE = [];
process.on("exit", () => { for (const dir of MADE) rmSync(dir, { recursive: true, force: true }); });

function made(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  MADE.push(dir);
  return dir;
}

export function fakeBin(names) {
  const dir = made("banker-testbox-fake-");
  const script = join(dir, "fake.mjs");
  writeFileSync(script, FAKE_SOURCE);
  for (const name of names) {
    const sh = join(dir, name);
    writeFileSync(sh, `#!/bin/sh\nexec "${process.execPath}" "${script}" "${name}" "$@"\n`);
    chmodSync(sh, 0o755);
    // by %~dp0, as npm's shims do: cmd.exe reads the file in the console's code page, so a path with Korean letters breaks
    writeFileSync(`${sh}.cmd`, `@echo off\r\n"${process.execPath}" "%~dp0fake.mjs" "${name}" %*\r\n`);
  }
  const log = join(dir, "calls.jsonl");
  writeFileSync(log, "");
  return { dir, log, script };
}

// PATH with the fake folder first; the rest of PATH stays (git, node).
export function fakeEnv(fake, extra = {}) {
  const key = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") || "PATH";
  return { ...process.env, [key]: `${fake.dir}${delimiter}${process.env[key] || ""}`, FAKE_LOG: fake.log, ...extra };
}

export function calls(fake) {
  if (!existsSync(fake.log)) return [];
  return readFileSync(fake.log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

export const tempDir = (prefix = "banker-testbox-t-") => made(prefix);

// A folder holding node_modules/playwright with a fake package (version as given): every browser type starts and
// closes. For BUILD_TESTBOX_PLAYWRIGHT_DIR or --playwright-dir, so a test does not depend on this host's Playwright.
export function fakePlaywrightDir(version = "9.9.9-fake") {
  const dir = made("banker-testbox-pw-");
  const pkg = join(dir, "node_modules", "playwright");
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "playwright", version, main: "index.js" }));
  const body = "const browser = { close: async () => {} };\nconst type = { launch: async () => browser };\n";
  writeFileSync(join(pkg, "index.js"), `${body}module.exports = { chromium: type, webkit: type };\n`);
  writeFileSync(join(pkg, "index.mjs"), `${body}export const chromium = type;\nexport const webkit = type;\nexport default { chromium, webkit };\n`);
  return dir;
}

// The same folder with a package that needs Node 99 and does what Playwright does when an older Node loads it:
// process.exit(1).
export function pickyPlaywrightDir(version = "9.9.9") {
  const dir = fakePlaywrightDir(version);
  const pkg = join(dir, "node_modules", "playwright");
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "playwright", version, main: "index.js", engines: { node: ">=99" } }));
  for (const f of ["index.js", "index.mjs"]) writeFileSync(join(pkg, f), "console.error('Please update your version of Node.js.'); process.exit(1);\n");
  return dir;
}
