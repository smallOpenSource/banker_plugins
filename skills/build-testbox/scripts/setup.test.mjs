// setup tests with a fake engine and a fake npx. Nothing is downloaded: sources are local servers or closed ports.
import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createTcpServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { calls, fakeBin, fakeEnv, fakePlaywrightDir, pickyPlaywrightDir, tempDir } from "../../../scripts/test-fixtures/testbox-fakes.mjs";
import { downloadHosts, registryUrl, renderPlan, setupExitCode, withNotes } from "./setup.mjs";

const TESTBOX = fileURLToPath(new URL("./testbox.mjs", import.meta.url));

function run(argv, env) {
  return new Promise((resolveRun) => {
    const child = spawn(process.execPath, [TESTBOX, ...argv], { env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("close", (status) => resolveRun({ status, stdout, stderr }));
  });
}

const listen = (server) => new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port)));

test("registry and download source URLs", () => {
  assert.equal(registryUrl("docker.io/rockylinux/rockylinux:9"), "https://registry-1.docker.io/v2/");
  assert.equal(registryUrl("alpine:3"), "https://registry-1.docker.io/v2/");
  assert.equal(registryUrl("mcr.microsoft.com/playwright:v1.58.2-noble"), "https://mcr.microsoft.com/v2/");
  assert.equal(registryUrl("127.0.0.1:5000/r:1"), "http://127.0.0.1:5000/v2/");
  assert.equal(registryUrl("localhost/r:1"), "http://localhost/v2/");
  assert.deepEqual(downloadHosts({}), ["https://cdn.playwright.dev/"]);
  assert.deepEqual(downloadHosts({ PLAYWRIGHT_DOWNLOAD_HOST: "https://user:pw@mirror.example/" }), ["https://mirror.example/"]);
  assert.deepEqual(downloadHosts({ PLAYWRIGHT_CHROMIUM_DOWNLOAD_HOST: "https://c.example", PLAYWRIGHT_DOWNLOAD_HOST: "https://m.example" }), ["https://c.example/", "https://m.example/"]);
  assert.equal(setupExitCode([{ status: "ok" }]), 0);
  assert.equal(setupExitCode([{ status: "ok" }, { status: "needs-network" }]), 4);
  assert.equal(setupExitCode([{ status: "failed" }, { status: "needs-network" }]), 1);
});

test("the plan on an EL8 host: webkit does not run there once got, the Playwright image does it; other lines and hosts are as before", () => {
  const items = [{ kind: "image", key: "rocky8", image: "r:8" }, { kind: "browser", key: "chromium" }, { kind: "browser", key: "webkit" }];
  const plain = renderPlan(items);
  assert.doesNotMatch(plain, /EL8/);
  assert.equal(renderPlan(withNotes(items, false)), plain);
  const el8 = renderPlan(withNotes(items, true)).split("\n");
  assert.match(el8[3], /^- 브라우저 webkit, 약 100MB\. 이 호스트\(EL8\)에서는 받아도 .* 돌지 않음\. 대신 setup --playwright-image\(약 2GB\)를 받고 run 에 --browser-in-container 를 줌$/);
  assert.deepEqual(el8.filter((_, i) => i !== 3), plain.split("\n").filter((_, i) => i !== 3));
});

test("without --yes: plan only, exit 0, nothing pulled or installed", async () => {
  const fake = fakeBin(["podman", "npx"]);
  const named = await run(["setup", "--images", "rocky8,rocky9", "--browsers", "webkit", "--playwright-image", "--engine", "podman"], fakeEnv(fake));
  assert.equal(named.status, 0, named.stderr);
  assert.match(named.stdout, /이미지 rocky8: docker\.io\/rockylinux\/rockylinux:8, 약 200MB/);
  assert.match(named.stdout, /브라우저 webkit/);
  assert.match(named.stdout, /--yes/);
  const auto = await run(["setup", "--engine", "podman"], fakeEnv(fake, { FAKE_MODE: "missing" }));
  assert.equal(auto.status, 0, auto.stderr);
  assert.match(auto.stdout, /이미지 rocky8/);
  const verbs = calls(fake).map((c) => `${c.tool} ${c.args[0]}`);
  assert.ok(!verbs.some((v) => /^podman pull|^npx/.test(v)), verbs.join(","));
});

test("--yes with an unreachable source: exit 4 and 네트워크 필요, nothing pulled", async () => {
  const fake = fakeBin(["podman", "npx"]);
  const r = await run(["setup", "--yes", "--images", "x", "--image", "x=127.0.0.1:1/rocky:8", "--browsers", "chromium", "--engine", "podman"],
    fakeEnv(fake, { PLAYWRIGHT_DOWNLOAD_HOST: "http://127.0.0.1:1" }));
  assert.equal(r.status, 4, r.stdout + r.stderr);
  assert.match(r.stdout, /네트워크 필요/);
  assert.match(r.stdout, /needs-network 2/);
  assert.ok(!calls(fake).some((c) => c.args[0] === "pull" || c.tool === "npx"));
});

test("setup for browsers alone never starts a container engine", async () => {
  const fake = fakeBin(["docker", "podman"]);
  const r = await run(["setup", "--browsers", "chromium", "--json"], fakeEnv(fake));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).plan, [{ kind: "browser", key: "chromium" }]);
  assert.deepEqual(calls(fake), []);
});

test("--yes on a Node without fetch: names Node 18 (exit 2), never 네트워크 필요", async () => {
  const fake = fakeBin(["podman", "npx"]);
  const old = join(tempDir("banker-testbox-oldnode-"), "old.cjs");
  writeFileSync(old, "delete globalThis.fetch;\n");
  const env = fakeEnv(fake, { PLAYWRIGHT_DOWNLOAD_HOST: "http://127.0.0.1:1", NODE_OPTIONS: `--require ${JSON.stringify(old)}` });
  const r = await run(["setup", "--yes", "--browsers", "chromium", "--engine", "podman"], env);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /setup --yes 는 Node 18 이상 필요\(지금 \d+\./);
  assert.equal(r.stdout, "");
});

test("--yes with a source that never answers: ends within 15 seconds of checking, exit 4", async () => {
  const sockets = [];
  let asked = 0; // the check starts when it connects: what comes before is Node and the engine starting, slow on a busy PC
  const tcp = createTcpServer((s) => { asked ||= Date.now(); sockets.push(s); });
  const port = await listen(tcp);
  const fake = fakeBin(["podman"]);
  try {
    const r = await run(["setup", "--yes", "--images", "x", "--image", `x=127.0.0.1:${port}/rocky:8`, "--engine", "podman"], fakeEnv(fake));
    assert.equal(r.status, 4, r.stdout + r.stderr);
    assert.match(r.stdout, /15초 안에 답 없음/);
    assert.ok(asked > 0, "the source was asked");
    const ms = Date.now() - asked;
    assert.ok(ms < 20000, `took ${ms} ms from the check's start to the end of the run`);
  } finally {
    for (const s of sockets) s.destroy();
    tcp.close();
  }
});

test("--yes with reachable sources: pull and verify each image in order, then install the browser and verify", async () => {
  const server = createServer((_, s) => s.end());
  const port = await listen(server);
  const fake = fakeBin(["podman", "npx"]);
  // A fake Playwright in a given folder: the run does not depend on whether this host has Playwright.
  const pwDir = fakePlaywrightDir();
  try {
    const argv = ["setup", "--yes", "--images", "a,b", "--image", `a=127.0.0.1:${port}/a:1`, "--image", `b=127.0.0.1:${port}/b:1`, "--browsers", "chromium", "--engine", "podman"];
    const r = await run(argv, fakeEnv(fake, { PLAYWRIGHT_DOWNLOAD_HOST: `http://127.0.0.1:${port}`, BUILD_TESTBOX_PLAYWRIGHT_DIR: pwDir }));
    const log = calls(fake).filter((c) => c.args.at(-1) !== "--version");
    assert.deepEqual(log.map((c) => `${c.tool} ${c.args.join(" ")}`), [
      `podman pull 127.0.0.1:${port}/a:1`, `podman image inspect --format {{.Id}} 127.0.0.1:${port}/a:1`,
      `podman pull 127.0.0.1:${port}/b:1`, `podman image inspect --format {{.Id}} 127.0.0.1:${port}/b:1`,
      "npx --no-install playwright install chromium",
    ]);
    assert.equal(realpathSync(log.at(-1).cwd), realpathSync(pwDir), "npx runs in the folder that holds that Playwright");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /ok 3, failed 0/);
  } finally {
    server.close();
  }
});

test("a Playwright that needs a newer Node: the plan still shows, and --yes fails the browser by the Node it needs, npx never runs", async () => {
  const server = createServer((_, s) => s.end());
  const port = await listen(server);
  const fake = fakeBin(["podman", "npx"]);
  const env = fakeEnv(fake, { PLAYWRIGHT_DOWNLOAD_HOST: `http://127.0.0.1:${port}`, BUILD_TESTBOX_PLAYWRIGHT_DIR: pickyPlaywrightDir() });
  try {
    const plan = await run(["setup", "--browsers", "chromium"], env);
    assert.equal(plan.status, 0, plan.stdout + plan.stderr);
    assert.match(plan.stdout, /브라우저 chromium/);
    const r = await run(["setup", "--yes", "--browsers", "chromium", "--engine", "podman"], env);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /- 브라우저 chromium: failed \(playwright 9\.9\.9 에는 Node 99 이상이 필요합니다\(지금 \d+\./);
    assert.ok(!calls(fake).some((c) => c.tool === "npx"), "npx would run that same Playwright");
  } finally {
    server.close();
  }
});

test("--yes with no Playwright where it was told to look: the browser step fails by name (exit 1), npx never runs", async () => {
  const server = createServer((_, s) => s.end());
  const port = await listen(server);
  const fake = fakeBin(["podman", "npx"]);
  const empty = tempDir("banker-testbox-nopw-");
  try {
    const argv = ["setup", "--yes", "--browsers", "chromium", "--engine", "podman"];
    const r = await run(argv, fakeEnv(fake, { PLAYWRIGHT_DOWNLOAD_HOST: `http://127.0.0.1:${port}`, BUILD_TESTBOX_PLAYWRIGHT_DIR: empty }));
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /failed 1/);
    assert.match(r.stdout, /playwright 패키지가 없습니다\(--playwright-dir 또는 BUILD_TESTBOX_PLAYWRIGHT_DIR: /);
    assert.ok(!calls(fake).some((c) => c.tool === "npx"), "no npx without a Playwright package");
  } finally {
    server.close();
  }
});
