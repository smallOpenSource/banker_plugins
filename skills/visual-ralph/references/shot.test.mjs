// Tests for shot.mjs: runs started chrome.exe once per picture, which on Windows locks the user's account.
// Run from the repo root: node --test skills/visual-ralph/references/shot.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { decodePng } from "./png.mjs";
import { browserPath, headlessShell, parse } from "./shot.mjs";

const SCRIPT = fileURLToPath(new URL("./shot.mjs", import.meta.url));
const NONE = !browserPath() && "Chrome, Edge, Chromium 이 없음";
const PAGE = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#ffffff}@media (prefers-color-scheme:dark){body{background:#000000}}body.on{background:#ff0000}</style>
<button id="go" onclick="document.body.classList.add('on');localStorage.setItem('on','예');alert('켬')">가기</button><script>if (localStorage.getItem('on')) document.body.classList.add('on');</script>`;

function setup(t) {
  const home = mkdtempSync(join(tmpdir(), "vr 찍기-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const page = join(home, "화면.html");
  writeFileSync(page, PAGE);
  const out = join(home, "그림", "shot-1.png");
  const run = (args, env = {}) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: { ...process.env, ...env } });
  return { home, page, out, run };
}
const fake = (file) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, ""); return file; };
function corner(file) {
  const { width, height, data } = decodePng(readFileSync(file));
  return [width, height, ...data.subarray(data.length - 4, data.length - 1)];
}

test("a headless shell comes before a full browser, the newest build first, in the folders of all three OSes", (t) => {
  const { home } = setup(t);
  for (const [platform, cache, part, name] of [["win32", "AppData/Local", "chrome-headless-shell-win64", "chrome-headless-shell.exe"],
    ["darwin", "Library/Caches", "chrome-headless-shell-mac-arm64", "chrome-headless-shell"], ["linux", ".cache", "chrome-linux", "headless_shell"]]) {
    const at = join(home, ...cache.split("/"), "ms-playwright");
    fake(join(at, "chromium-1300", "chrome-win64", "chrome.exe"));
    assert.equal(headlessShell({ env: {}, platform, home }), null, platform);
    fake(join(at, "chromium_headless_shell-999", part, name));
    const newest = fake(join(at, "chromium_headless_shell-1228", part, name));
    assert.equal(headlessShell({ env: {}, platform, home }), newest);
    assert.equal(browserPath({ env: {}, platform, home }), newest);
    const own = fake(join(home, `own-${platform}`, "chromium_headless_shell-7", part, name));
    assert.equal(headlessShell({ env: { PLAYWRIGHT_BROWSERS_PATH: join(home, `own-${platform}`) }, platform, home }), own);
  }
});

test("wrong arguments end with 2 before a browser starts", (t) => {
  const { page, out, run } = setup(t);
  for (const [args, why] of [[[page, out], /usage/], [[page, out, "--viewport", "800"], /800x600 꼴/], [[`${page}x`, out, "--viewport", "80x60"], /페이지가 없음/],
    [[page, `${out}.jpg`, "--viewport", "80x60"], /\.png/], [[page, out, "--viewport", "80x60", "--do"], /값이 없음: --do/], [[page, out, "--viewport", "80x60", "--full"], /모르는 옵션: --full/],
    [[page, out, "--viewport", "80x60", "--do", "없음.js"], /파일이 없음/]]) {
    const r = run(args);
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, why);
  }
  assert.deepEqual(parse([page, out, "--do", "a", "--reload", "--do", "b", "--viewport", "80x60"]).steps, ["a", null, "b"]);
});

test("no browser: exit 3 with where it looked, and no picture", (t) => {
  const { home, page, out, run } = setup(t);
  const r = run([page, out, "--viewport", "80x60"], { CHROME: join(home, "없음") });
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stderr, /^브라우저가 없음\. .*Playwright 폴더/);
  assert.ok(!existsSync(out));
});

test("the picture has the viewport's size, and --dark, --do and --reload change the page before it", { skip: NONE }, (t) => {
  const { home, page, out, run } = setup(t);
  const shot = (...args) => {
    const r = run([page, out, "--viewport", "320x200", ...args]);
    assert.equal(r.status, 0, r.stderr);
    return [corner(out), r.stdout];
  };
  assert.deepEqual(shot()[0], [320, 200, 255, 255, 255]);
  assert.deepEqual(shot("--dark")[0], [320, 200, 0, 0, 0]);
  const js = join(home, "누름.js");
  writeFileSync(js, "document.getElementById(\"go\").click(); document.body.className");
  const [seen, said] = shot("--do", js, "--reload", "--do", "localStorage.getItem('on') + document.body.className");
  assert.deepEqual(seen, [320, 200, 255, 0, 0]);
  assert.match(said, /^1: on\n2: 새로고침\n3: 예on\n그림: .*shot-1\.png \(320x200\)\n브라우저: /);
});

test("a page that does not open and a step that throws end with 1", { skip: NONE }, (t) => {
  const { page, out, run } = setup(t);
  const closed = run(["http://127.0.0.1:9/", out, "--viewport", "320x200"]);
  assert.equal(closed.status, 1, closed.stderr);
  assert.match(closed.stderr, /페이지를 열지 못함: http:\/\/127\.0\.0\.1:9\/ \(net::ERR_/);
  const threw = run([page, out, "--viewport", "320x200", "--do", "없는것.click()"]);
  assert.equal(threw.status, 1, threw.stderr);
  assert.match(threw.stderr, /ReferenceError/);
  assert.ok(!existsSync(out));
});
