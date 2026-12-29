// The feedback commands the skills hand to OMC's ralph, run as they stand in the texts over a test that passes and one
// that fails. `omc ralph verify` calls exit 0 a pass and reads no output then: a test filtered through `grep -Ev` ended
// with 0 when it failed. Run from the repo root: node --test scripts/feedback-commands.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { keepsCode } from "../commands/front-qa/ralph-signoff.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const WIN = process.platform === "win32";
const SKILLS = ["ultra-init", "all-in-one", "ultra-chain"];
const text = (skill) => readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8").replaceAll("\r\n", "\n");
const tmp = mkdtempSync(join(tmpdir(), "banker feedback-"));
after(() => rmSync(tmp, { recursive: true, force: true }));

const env = { ...process.env, PATH: `${join(tmp, "bin")}${delimiter}${dirname(process.execPath)}${delimiter}${process.env.PATH}` };
delete env.NODE_TEST_CONTEXT; // a node --test inside one reports to the outer
function folder(name, body) {
  const dir = join(tmp, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "a.test.mjs"), `import { test } from "node:test";\nimport { strict as assert } from "node:assert";\ntest("되는 것", () => {});\ntest("지켜볼 시험", () => assert.equal(1, ${body}));\n`);
  return dir;
}
const [GOOD, BAD] = [folder("good", 1), folder("bad", 2)];
// vitest is not in this repo: its place is taken by a program with its summary lines and its exit code.
mkdirSync(join(tmp, "bin"));
writeFileSync(join(tmp, "bin", "npx"), `#!/bin/sh\ncase "$PWD" in *bad) echo ' FAIL  a.test.mjs > 지켜볼 시험'; rc=1;; *) rc=0;; esac\necho '   Start at  00:09:56'\necho '   Duration  151ms'\nexit $rc\n`);
chmodSync(join(tmp, "bin", "npx"), 0o755);
/** As OMC runs it: spawnSync with a shell, sh or cmd. */
const run = (command, cwd) => { const r = spawnSync(command, { shell: true, cwd, encoding: "utf8", env }); return { code: r.status, out: `${r.stdout}${r.stderr}`.trim() }; };

const POSIX = SKILLS.flatMap((skill) => [...text(skill).matchAll(/`(o=\$\([^`]*)`/g)].map((m) => [skill, m[1]]));
const PLAIN = SKILLS.flatMap((skill) => [...text(skill).matchAll(/`(node --test --test-reporter=dot)`/g)].map((m) => [skill, m[1]]));

test("each skill gives a node:test command for sh and one for cmd", () => {
  for (const skill of SKILLS) {
    assert.ok(POSIX.some(([s, c]) => s === skill && /node --test /.test(c)), `${skill}: sh`);
    assert.ok(PLAIN.some(([s]) => s === skill), `${skill}: cmd`);
  }
  assert.ok(POSIX.some(([, c]) => /vitest/.test(c)));
});

test("the commands end with the exit code of the test: 0 when it passes, 1 with its name when it fails", () => {
  // The sh forms are never handed to cmd: on Windows the plain ones are what a run gets.
  for (const [skill, command] of WIN ? PLAIN : [...POSIX, ...PLAIN]) {
    const [good, bad] = [run(command, GOOD), run(command, BAD)];
    assert.deepEqual([good.code, bad.code], [0, 1], `${skill}: ${command}\n${good.out}\n${bad.out}`);
    assert.match(bad.out, /지켜볼 시험/, `${skill}: ${command}`);
    if (!command.startsWith("o=")) continue;
    assert.equal(good.out, "", `${skill}: nothing is printed on success`);
    assert.doesNotMatch(bad.out, /^[.X]+$|Start at|Duration/m, `${skill}: only the failure is printed`);
  }
});

const LOST = {
  "FORCE_COLOR=0 node --test --test-reporter=dot 2>&1 | grep -Ev '^[.X]+$'": "node --test --test-reporter=dot",
  "FORCE_COLOR=0 node --test --test-reporter=dot 2>&1 | grep -Ev '^[.X]+$' || true": "node --test --test-reporter=dot",
  "node --test || true": "node --test",
  "node --test; echo done": "node --test",
  "cd . && node --test 2>&1 | tail -20": "cd . && node --test",
  "node --test 2>&1 | grep -E 'not ok|✖'": "node --test",
  'node --test 2>&1 | findstr /v /r "^[.X]*$"': "node --test",
  "powershell -NoProfile -Command \"node --test | Select-String -NotMatch '^[.X]+$'\"": "node --test",
};
test("a command that loses the code is found, and the one given for it fails with the test", () => {
  for (const [command, plain] of Object.entries(LOST)) {
    assert.equal(keepsCode(command, "win32"), plain, command);
    const kept = keepsCode(command, "linux");
    assert.ok(kept, command);
    assert.equal(keepsCode(kept, "linux"), null, `not sent back again: ${kept}`);
    const here = WIN ? plain : kept;
    if (/findstr/.test(here)) continue; // the filter of cmd is not on this system
    assert.deepEqual([run(here, GOOD).code, run(here, BAD).code], [0, 1], here);
  }
});

test("a command whose exit code says something is left alone", () => {
  const fine = ["npm test", "npm run build && npm test", "npx tsc --noEmit", "npm test | grep -q 'fail 0'", "node cli.mjs --help | grep -q -- --due", "! npm test 2>&1 | grep -q FAIL",
    "(rm -r dist || true) && npm test", "rm -r dist || true; npm test", "bash -c 'set -o pipefail; npm test | grep -v x'", "git diff --name-only | grep -v docs", "echo '| tail' && npm test", "npm test || exit 1",
    'pwsh -Command "npm test | Select-String FAIL; exit $LASTEXITCODE"', "grep -rL 'use strict' src | wc -l | grep -qx 0", "true", "", ...POSIX.map(([, c]) => c), ...PLAIN.map(([, c]) => c)];
  for (const command of fine) for (const platform of ["linux", "win32"]) assert.equal(keepsCode(command, platform), null, command);
});

test("no text of a skill or a command gives a test command that loses its exit code", () => {
  const files = (dir) => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.name === "node_modules" ? [] : e.isDirectory() ? files(`${dir}/${e.name}`) : e.name.endsWith(".md") ? [`${dir}/${e.name}`] : []));
  const all = ["skills", "commands", "codex"].flatMap(files), bad = [];
  assert.ok(all.length > 100);
  for (const file of all) {
    const body = readFileSync(join(ROOT, file), "utf8").replaceAll("\r\n", "\n");
    const fenced = [...body.matchAll(/^ *```(?:bash|sh|powershell|cmd)?\n([^]*?)^ *```/gm)].flatMap((m) => m[1].split("\n"));
    const inline = [...body.replace(/^ *```[^]*?^ *```/gm, "").matchAll(/`([^`\n]+)`/g)].map((m) => m[1]);
    bad.push(...[...fenced, ...inline].filter((c) => /--test\b|\b(npm|pnpm|yarn) (run )?test\b|\b(pytest|vitest|jest)\b/.test(c) && keepsCode(c, "linux")).map((c) => `${file}: ${c}`));
  }
  assert.deepEqual(bad, []);
});
