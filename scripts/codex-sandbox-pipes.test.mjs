// The shipped tools that start programs and read their output, run where a child's pipes work as in the Codex Linux
// sandbox (test-fixtures/codex-sandbox-pipes.cjs): each still gets its answer, and starts nothing with a stdin pipe.
// class-guards.test.mjs reads every shipped file for the same shapes; this runs the ones that were broken.
// Run: node --test scripts/codex-sandbox-pipes.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PRELOAD = join(ROOT, "scripts", "test-fixtures", "codex-sandbox-pipes.cjs");
const skip = process.platform === "win32" && "the sandbox measured is the Linux one, and the programs here are sh scripts";
const base = realpathSync(mkdtempSync(join(tmpdir(), "sandbox-pipes-")));
after(() => rmSync(base, { recursive: true, force: true }));

const put = (file, text, mode = 0o644) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text, { mode });
  return file;
};
// A folder of its own for one test: home, and bin (first on PATH) with the given sh scripts.
function place(name, programs = {}) {
  const dir = join(base, name);
  mkdirSync(join(dir, "home"), { recursive: true });
  mkdirSync(join(dir, "bin"));
  for (const [n, body] of Object.entries(programs)) put(join(dir, "bin", n), `#!/bin/sh\n${body}\n`, 0o755);
  return dir;
}
// Runs node as in the sandbox: { r, out (its last stdout line as JSON, if it is), starts }. No start may have a stdin pipe,
// but for the question spawn-piped.mjs asks with /bin/sh.
function sandboxed(dir, args, env = {}, cwd = dir) {
  const log = join(dir, "starts.log");
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GIT_|OMC_|NODE_OPTIONS$)/i.test(k)));
  const r = spawnSync(process.execPath, ["--require", PRELOAD, ...args], {
    cwd, encoding: "utf8",
    env: { ...clean, HOME: join(dir, "home"), PATH: [join(dir, "bin"), process.env.PATH].join(delimiter), SANDBOX_PIPES_LOG: log, ...env },
  });
  const starts = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
  assert.ok(starts.length > 0, `nothing was started: ${r.stdout}${r.stderr}`);
  assert.deepEqual(starts.filter((s) => s.stdin === "pipe" && s.file !== "/bin/sh"), []);
  return { r, starts };
}
// The value of an expression over a shipped module (m), read from a file: stdout stays the tool's.
function evaluated(dir, file, expression, env, cwd) {
  const result = join(dir, "result.json");
  const code = `const m = await import(${JSON.stringify(pathToFileURL(join(ROOT, file)).href)});
    const value = await (${expression});
    (await import("node:fs")).writeFileSync(${JSON.stringify(result)}, JSON.stringify(value ?? null));`;
  const { r } = sandboxed(dir, ["--input-type=module", "-e", code], env, cwd);
  assert.equal(r.status, 0, r.stderr);
  return { value: JSON.parse(readFileSync(result, "utf8")), stderr: r.stderr };
}
function repo(dir) {
  const top = join(dir, "repo");
  mkdirSync(join(top, "sub"), { recursive: true });
  const r = spawnSync("git", ["init", "-q", top], { env: { ...process.env, HOME: join(dir, "home") }, stdio: "ignore" });
  assert.equal(r.status, 0);
  return top;
}

test("transfer-string finds a Python that runs", { skip }, () => {
  const dir = place("transfer", { python3: 'echo "$0"' });
  const python = join(dir, "bin", "python3");
  assert.deepEqual(evaluated(dir, "skills/transfer-string/scripts/transfer-string.mjs", "m.findPython()", { TRANSFER_STRING_PYTHON: python }).value, { exe: python });
});

test("theme-selection reads what transfer-string unpacked", { skip }, () => {
  const dir = place("gallery", { python: 'cp "$4" "$(dirname "$4")/out"; echo "TSTR_RESULT op=decompress file=$(dirname "$4")/out"' });
  const got = evaluated(dir, "skills/theme-selection/scripts/gallery-pack.mjs", `String(m.unpackWithTransferString("packed", "a", { exe: ${JSON.stringify(join(dir, "bin", "python"))}, script: "x.py" }))`);
  assert.equal(got.value, "packed");
});

test("append_wiki writes to the repository's top from a folder below it, and obsidizer runs on the page", { skip }, () => {
  const dir = place("wiki");
  const top = repo(dir);
  put(join(top, ".omc", "wiki", ".obsidizer"), "");
  const got = evaluated(dir, "skills/append_wiki/wiki.mjs", 'm.runTool("wiki_ingest", { title: "Pipes", content: "text", tags: ["a"], category: "reference" })', {}, join(top, "sub"));
  assert.ok(!got.value.isError, got.value.text);
  assert.equal(got.stderr, "");
  assert.deepEqual([existsSync(join(top, ".omc", "wiki")), existsSync(join(top, "sub", ".omc"))], [true, false]);
});

test("git-init makes the first commit", { skip }, () => {
  const dir = place("git-init");
  put(join(dir, "home", ".gitconfig"), "[user]\n\tname = t\n\temail = t@example.invalid\n");
  const project = join(dir, "project");
  put(join(project, "a.txt"), "a\n");
  const { r } = sandboxed(dir, [join(ROOT, "skills", "git-init", "scripts", "git-init.mjs"), "run"], {}, project);
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.ok(existsSync(join(project, ".git", "refs", "heads")));
});

test("make-evidence reads git", { skip }, () => {
  const dir = place("evidence");
  const top = repo(dir);
  assert.equal(evaluated(dir, "skills/make-evidence/scripts/me-git.mjs", `m.topOf(${JSON.stringify(join(top, "sub"))})`).value, top);
});

test("motion-sites reads what a program answers", { skip }, () => {
  const dir = place("motion", { tool: "echo ready" });
  const { value } = evaluated(dir, "skills/motion-sites/scripts/motion-sites.mjs", 'm.run("tool", [])');
  assert.deepEqual([value.ok, value.stdout, value.why], [true, "ready\n", null]);
});

test("tune-tmux sees the tmux that is installed", { skip }, () => {
  const dir = place("tmux", { tmux: '[ "$1" = -V ] && echo "tmux 3.4" && exit 0; exit 1' });
  const { r } = sandboxed(dir, [join(ROOT, "skills", "tune-tmux", "scripts", "tune-tmux.mjs"), "status"]);
  assert.match(r.stdout, /3\.4/, `${r.stdout}${r.stderr}`);
});

// A global Playwright and the npm that names its folder (npm counts as a node program: its output on a Node pipe is lost).
function withPlaywright(name) {
  const dir = place(name, { npm: `[ "$1 $2" = "root -g" ] && echo "${join(base, name, "node_modules")}"` });
  const pw = join(dir, "node_modules", "playwright");
  put(join(pw, "package.json"), '{"name":"playwright","version":"1.0.0","main":"index.js"}');
  put(join(pw, "index.js"), "module.exports = { chromium: { launch() {}, from: 'global' } };");
  return dir;
}

test("the global Playwright is found through npm: 3d-intro-build, build-testbox, single-mockup, ultra-chain", { skip }, () => {
  const beside = "{ importBeside: () => Promise.reject(new Error('not beside')) }";
  assert.equal(evaluated(withPlaywright("npm-intro"), "skills/3d-intro-build/references/verify-intro.mjs", `m.loadPlaywright(${beside}).then((p) => p.chromium.from)`).value, "global");
  assert.equal(evaluated(withPlaywright("npm-testbox"), "skills/build-testbox/scripts/detect.mjs", "m.locatePlaywright(false, process.cwd(), null, {}).info?.from").value, "global");
  const mockup = withPlaywright("npm-mockup");
  assert.equal(evaluated(mockup, "skills/single-mockup/references/check-single.mjs", "m.npmGlobalRoot()").value, join(mockup, "node_modules"));
  assert.equal(evaluated(withPlaywright("npm-chain"), "skills/ultra-chain/references/capture.mjs", "m.loadPlaywright().then((p) => p.chromium.from)").value, "global");
});

test("vertical-pptx asks fc-match for a font, building and verifying", { skip }, () => {
  const dir = place("fonts", { "fc-match": `printf '%s|%s' "${join(base, "fonts", "f.ttf")}" "Pipe Sans"` });
  const font = put(join(dir, "f.ttf"), "no font");
  assert.equal(evaluated(dir, "skills/vertical-pptx/build_a4p.js", 'm.default.findFontFile("Pipe Sans")').value, font);
  evaluated(dir, "skills/vertical-pptx/verify_a4p.mjs", 'm.resolveFont("Pipe Sans") && null'); // the file is no font: only how it is asked
});

// An OMC folder with a HUD that reads its input and a hook that reads its payload.
function omc(dir) {
  const root = join(dir, "omc");
  put(join(root, ".claude-plugin", "plugin.json"), '{"name":"oh-my-claudecode","version":"5.8.9"}');
  put(join(root, "package.json"), '{"name":"oh-my-claude-sisyphus","type":"module"}');
  put(join(root, "dist", "hud", "index.js"), `import { readFileSync } from "node:fs";
const estimatePayloadFromTranscriptPath = () => null;
const resolvedTranscriptPath = JSON.parse(readFileSync(0, "utf8")).transcript_path;
const payloadEstimate = estimatePayloadFromTranscriptPath(resolvedTranscriptPath);
console.log("[OMC#test] | ctx:46%", payloadEstimate ?? "");
`);
  put(join(root, "dist", "hud", "elements", "context-warning.js"), "export function warn(payloadEstimate) {\n    if (!payloadEstimate || payloadEstimate.pressure === 'normal') {\n        return null;\n    }\n}\n");
  put(join(root, "scripts", "project-memory-session.mjs"), `import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const { cwd } = JSON.parse(readFileSync(0, "utf8"));
mkdirSync(cwd + "/.omc", { recursive: true });
writeFileSync(cwd + "/.omc/project-memory.json", JSON.stringify({ projectRoot: cwd, techStack: { languages: ["js"] }, build: { scripts: { build: "node build.js" } }, lastScanned: 1 }));
`);
  put(join(dir, "home", ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ plugins: { "oh-my-claudecode@omc": [{ scope: "user", installPath: root, version: "5.8.9" }] } }));
  return root;
}
const omcTool = (name) => join(ROOT, "skills", "omc-patch", "scripts", name);

test("omc-patch: the hook probe is green, and the HUD draws", { skip }, () => {
  const dir = place("omc-look");
  const root = omc(dir);
  const probe = sandboxed(dir, [omcTool("probe-pm.mjs"), "--plugin", root]).r;
  assert.match(probe.stdout, /PROBE GREEN/, `${probe.stdout}${probe.stderr}`);
  const session = put(join(dir, "session.jsonl"), "{}\n");
  const render = sandboxed(dir, [omcTool("hud-payload.mjs"), "--render", session], { OMC_PLUGIN_ROOT: root }).r;
  assert.equal(render.status, 0, `${render.stdout}${render.stderr}`);
});

test("omc-patch: a patched file that parses is kept, by both patches that check it", { skip }, () => {
  const dir = place("omc-apply");
  const root = omc(dir);
  const hud = sandboxed(dir, [omcTool("hud-payload.mjs"), "--root", root]).r;
  assert.match(readFileSync(join(root, "dist", "hud", "index.js"), "utf8"), /hud-payload off/, `${hud.stdout}${hud.stderr}`);
  put(join(root, "dist", "hooks", "ralph", "progress.js"), "export const PROGRESS_FILENAME = 'progress.txt';\n");
  put(join(root, "bridge", "cli.cjs"), '"use strict";\nvar PROGRESS_FILENAME;\nPROGRESS_FILENAME = "progress.txt";\n');
  put(join(root, "skills", "ralph", "SKILL.md"), "Track progress in `progress.txt`.\n");
  const drm = sandboxed(dir, [omcTool("drm-progress.mjs"), "--root", root]).r;
  assert.match(readFileSync(join(root, "dist", "hooks", "ralph", "progress.js"), "utf8"), /progress\.md/, `${drm.stdout}${drm.stderr}`);
});

test("a failed ffmpeg is told by its exit code and its own words: 3d-intro-build", { skip }, () => {
  const dir = place("ffmpeg", { ffmpeg: 'echo "Unknown encoder" >&2; exit 1' });
  const ffmpeg = join(dir, "bin", "ffmpeg");
  const why = (file, call) => evaluated(dir, `skills/3d-intro-build/references/${file}.mjs`, `${call}.then(() => "made", (e) => e.message)`, { FFMPEG_PATH: ffmpeg }).value;
  assert.match(why("azure-adapter", `m.extractLastFrame("in.mp4", ${JSON.stringify(join(dir, "out.png"))})`), /exit 1: Unknown encoder/);
  assert.match(why("video-pool", "m.frameDataUri(Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex'))"), /stripAlpha failed: Unknown encoder/);
});

test("an npm that does not answer is ended at the time limit: build-testbox, single-mockup", { skip }, () => {
  const ended = (name, file, expression) => {
    const dir = place(name, { npm: `echo $$ > "${join(base, name, "pid")}"; exec sleep 60` });
    assert.ok(!evaluated(dir, file, expression, { SANDBOX_PIPES_TIMEOUT: "5000" }).value); // 바쁜 macOS 에서는 새 스크립트가 뜨는 데 1초를 넘김
    const pid = Number(readFileSync(join(dir, "pid"), "utf8"));
    for (let i = 0; i < 50; i += 1) {
      try { process.kill(pid, 0); } catch { return true; }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
    process.kill(pid, "SIGKILL");
    return false;
  };
  assert.ok(ended("npm-stuck-testbox", "skills/build-testbox/scripts/detect.mjs", "m.locatePlaywright(false, process.cwd(), null, {}).info?.from"));
  assert.ok(ended("npm-stuck-mockup", "skills/single-mockup/references/check-single.mjs", "m.npmGlobalRoot()"));
});

// The ones below read the output while the program runs, over kernel pipes (spawn-piped.mjs) that only Linux needs.
const linuxOnly = process.platform !== "linux" && "kernel pipes are made for the Linux sandbox only";
// A node program that writes to both, and has another node program write to them too.
const TALKER = `const { spawnSync } = require("node:child_process");
console.log("said"); console.error("warned");
if (process.argv[2]) spawnSync(process.execPath, ["-e", "console.log('below said'); console.error('below warned')"], { stdio: "inherit" });
process.exitCode = 3;
`;

test("make-evidence logs what a node command and the node below it print", { skip: linuxOnly }, () => {
  const dir = place("evidence-run");
  const talker = put(join(dir, "talker.cjs"), TALKER);
  const log = join(dir, "run.log");
  const { value } = evaluated(dir, "skills/make-evidence/scripts/me-run.mjs", `m.runLogged(${JSON.stringify({ log, argv: [process.execPath, talker, "deep"], cwd: dir })})`);
  assert.equal(value.code, 3);
  const text = readFileSync(log, "utf8");
  for (const line of ["said", "warned", "below said", "below warned"]) assert.match(text, new RegExp(`^${line}$`, "m"), text);
});

test("persona-feedback-ui passes on what the setup program prints", { skip: linuxOnly }, () => {
  const dir = place("persona");
  const script = put(join(dir, "talker.cjs"), TALKER);
  const { value } = evaluated(dir, "skills/persona-feedback-ui/scripts/lib/find-setup.mjs", `(async () => {
    const got = { out: "", err: "" };
    const code = await m.runSetup([], { stdout: { write(s) { got.out += s; } }, stderr: { write(s) { got.err += s; } }, script: ${JSON.stringify(script)} });
    return { code, ...got };
  })()`);
  assert.deepEqual(value, { code: 3, out: "said\n", err: "warned\n" });
});

test("build-testbox reads what a node program prints", { skip: linuxOnly }, () => {
  const dir = place("testbox");
  const talker = put(join(dir, "talker.cjs"), TALKER);
  const { value } = evaluated(dir, "skills/build-testbox/scripts/proc.mjs", `m.runProc(process.execPath, [${JSON.stringify(talker)}])`);
  assert.deepEqual([value.code, value.stdout, value.stderr], [3, "said\n", "warned\n"]);
});

// A project with one init-dir folder in it.
function project(name, folder) {
  const dir = place(name);
  cpSync(join(ROOT, "skills", "init-dir", "templates", folder), join(dir, folder), { recursive: true, filter: () => true });
  return { dir, command: `"${process.execPath}" "${put(join(dir, "talker.cjs"), TALKER)}" deep` };
}

test("init-dir's test runner shows the end of a failed suite's output", { skip: linuxOnly }, () => {
  const { dir, command } = project("suite", "tests");
  put(join(dir, "tests", "tests.conf"), `unit=${command.replaceAll('"', "")}\n`);
  const { r } = sandboxed(dir, [join(dir, "tests", "run.mjs")]);
  assert.equal(r.status, 1, r.stderr);
  for (const line of ["said", "warned", "below said", "below warned"]) assert.match(r.stdout, new RegExp(`^  ${line}$`, "m"), r.stdout);
});

test("init-dir's service supervisor logs what the service prints", { skip: linuxOnly }, () => {
  const { dir, command } = project("service", "scripts");
  put(join(dir, "scripts", "service.conf"), `name=app\ncommand=${command.replaceAll('"', "")}\n`);
  mkdirSync(join(dir, "logs"));
  const { r } = sandboxed(dir, [join(dir, "scripts", "lib", "service.mjs"), "__supervise"]);
  assert.equal(r.status, 3, `${r.stdout}${r.stderr}`);
  assert.equal(readFileSync(join(dir, "logs", "app.out.log"), "utf8"), "said\nbelow said\n");
  assert.equal(readFileSync(join(dir, "logs", "app.err.log"), "utf8"), "warned\nbelow warned\n");
});

// Where no folder takes a kernel pipe, or there is no mkfifo, the output of a node program is lost: it is said, and is no evidence.
const NO_MKFIFO = { mkfifo: "exit 1" };
const MISSING = /출력이 빠질 수 있음/;

test("make-evidence: with no temporary folder the log's own folder serves", { skip: linuxOnly }, () => {
  const dir = place("evidence-no-tmp");
  const log = join(dir, "logs", "run.log");
  const argv = [process.execPath, put(join(dir, "talker.cjs"), TALKER), "deep"];
  const { value } = evaluated(dir, "skills/make-evidence/scripts/me-run.mjs", `m.runLogged(${JSON.stringify({ log, argv, cwd: "/" })})`, { TMPDIR: join(dir, "none") });
  assert.deepEqual([value.code, value.exit, readdirSync(join(dir, "logs"))], [3, "3", ["run.log"]]);
  assert.match(readFileSync(log, "utf8"), /^said$[^]*^below said$/m);
});

test("make-evidence: a log that may miss output fails, is refused as evidence, and judges no bug", { skip: linuxOnly }, () => {
  const dir = place("evidence-lost", NO_MKFIFO);
  const top = repo(dir);
  const logs = join(top, "docs", "evidence", "logs");
  const tool = join(ROOT, "skills", "make-evidence", "scripts", "evidence.mjs");
  const { r } = sandboxed(dir, [tool, "run", "--log", join(logs, "a.log"), "--", process.execPath, "-e", "console.log('x')"], {}, top);
  assert.equal(r.status, 1, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, MISSING);
  assert.match(readFileSync(join(logs, "a.log"), "utf8"), /^# output-may-be-lost=yes .*종료 코드 0$[^]*^exit=unverified\(output\)$[^]*^METRIC run\.exit=unverified\(output\)$/m);
  put(join(top, "docs", "evidence", "report.md"), "- `run.exit=unverified(output)` logs/a.log\n");
  const check = sandboxed(dir, [tool, "check"], {}, top).r;
  assert.equal(check.status, 1, `${check.stdout}${check.stderr}`);
  assert.match(`${check.stdout}${check.stderr}`, /출력이 빠졌을 수 있는 로그/);
  const commit = spawnSync("git", ["-C", top, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "a", "--allow-empty"], { stdio: "ignore" });
  assert.equal(commit.status, 0);
  const bug = `m.runBug({ wt: m.addWorktree(${JSON.stringify(top)}, []), name: "baseline", argv: [process.execPath, "-e", "1"] }).then(() => "judged", (e) => e.message)`;
  assert.match(evaluated(dir, "skills/make-evidence/scripts/me-oracle.mjs", bug, {}, top).value, /판정하지 않음/);
});

test("persona-feedback-ui, build-testbox and init-dir say that output may be missing", { skip: linuxOnly }, () => {
  const dir = place("lost", NO_MKFIFO);
  const script = JSON.stringify(put(join(dir, "talker.cjs"), TALKER));
  assert.match(evaluated(dir, "skills/persona-feedback-ui/scripts/lib/find-setup.mjs", `(async () => {
    let err = "";
    await m.runSetup([], { stdout: { write() {} }, stderr: { write(s) { err += s; } }, script: ${script} });
    return err;
  })()`).value, MISSING);
  const box = evaluated(dir, "skills/build-testbox/scripts/proc.mjs", `m.runProc(process.execPath, [${script}])`);
  assert.match(box.value.out, MISSING);
  assert.match(box.stderr, MISSING);
  for (const folder of ["tests", "scripts"]) cpSync(join(ROOT, "skills", "init-dir", "templates", folder), join(dir, folder), { recursive: true, filter: () => true });
  const command = `${process.execPath} ${join(dir, "talker.cjs")}`;
  put(join(dir, "tests", "tests.conf"), `unit=${command}\n`);
  put(join(dir, "scripts", "service.conf"), `name=app\ncommand=${command}\n`);
  mkdirSync(join(dir, "logs"));
  assert.match(sandboxed(dir, [join(dir, "tests", "run.mjs")]).r.stdout, MISSING);
  sandboxed(dir, [join(dir, "scripts", "lib", "service.mjs"), "__supervise"]);
  assert.match(readFileSync(join(dir, "logs", "app.err.log"), "utf8"), MISSING);
});

test("a long output's end that may be cut is noted by each that reads it, and the run still counts", { skip: linuxOnly }, () => {
  const dir = place("cut", { perl: "exit 1" });
  const CUT = /끝이 잘렸을 수 있음/;
  const talker = put(join(dir, "long.cjs"), "process.stdout.write('x'.repeat(104000)); process.exit()");
  const script = JSON.stringify(talker);
  const log = join(dir, "run.log");
  const { value } = evaluated(dir, "skills/make-evidence/scripts/me-run.mjs", `m.runLogged(${JSON.stringify({ log, argv: [process.execPath, talker], cwd: dir })})`);
  assert.deepEqual([value.code, value.exit], [0, "0"]);
  assert.match(readFileSync(log, "utf8"), /^# output-tail-may-be-cut=yes .*64KiB/m);
  assert.match(evaluated(dir, "skills/persona-feedback-ui/scripts/lib/find-setup.mjs", `(async () => {
    let err = "";
    await m.runSetup([], { stdout: { write() {} }, stderr: { write(s) { err += s; } }, script: ${script} });
    return err;
  })()`).value, CUT);
  assert.match(evaluated(dir, "skills/build-testbox/scripts/proc.mjs", `m.runProc(process.execPath, [${script}])`).value.out, CUT);
  for (const folder of ["tests", "scripts"]) cpSync(join(ROOT, "skills", "init-dir", "templates", folder), join(dir, folder), { recursive: true, filter: () => true });
  put(join(dir, "tests", "tests.conf"), `unit=${process.execPath} ${talker} && exit 1\n`);
  put(join(dir, "scripts", "service.conf"), `name=app\ncommand=${process.execPath} ${talker}\n`);
  mkdirSync(join(dir, "logs"));
  assert.match(sandboxed(dir, [join(dir, "tests", "run.mjs")]).r.stdout, CUT);
  sandboxed(dir, [join(dir, "scripts", "lib", "service.mjs"), "__supervise"]);
  assert.match(readFileSync(join(dir, "logs", "app.err.log"), "utf8"), CUT);
});
