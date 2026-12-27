// setup-sandbox 의 Codex 설정 블록(SKILL.md)을 그대로 뽑아 임시 홈에 돌린다. 내려받지 않는다.
// 실행: node --test skills/setup-sandbox/setup-sandbox.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { findPython, needPython } from "../../scripts/test-fixtures/find-python.mjs";

const python = findPython("import tomllib", "3.11 이상(tomllib)");
const root = mkdtempSync(join(tmpdir(), "banker-setup-sandbox-"));
after(() => rmSync(root, { recursive: true, force: true }));

const SKILL = readFileSync(fileURLToPath(new URL("SKILL.md", import.meta.url)), "utf8").replace(/\r\n/g, "\n");
const BEFORE = 'model = "m"\nsandbox_mode = "read-only"\n\n[profiles.safe]\nsandbox_mode = "read-only"\n';
const AFTER = 'model = "m"\nsandbox_mode = "workspace-write"\n\n[profiles.safe]\nsandbox_mode = "read-only"\n\n[sandbox_workspace_write]\nnetwork_access = true\n';

// 설정을 고치는 파이썬 블록(heredoc 안쪽)
function patchScript() {
  const found = [...SKILL.matchAll(/<<'EOF'[^\n]*\n([\s\S]*?)\nEOF\n/g)].map((m) => m[1]).filter((b) => b.includes("sandbox_workspace_write"));
  assert.equal(found.length, 1, "Codex 설정 블록이 하나 있어야 함");
  return found[0];
}

function run(home, codexHome) {
  const env = { ...process.env, HOME: home, USERPROFILE: home, PYTHONIOENCODING: "utf-8", CODEX_HOME: codexHome };
  if (!codexHome) delete env.CODEX_HOME;
  return spawnSync(python.bin, ["-"], { cwd: home, input: patchScript(), encoding: "utf8", env });
}

const read = (p) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");

test("CODEX_HOME 이 있으면 그 폴더의 config.toml 만 고치고, 두 번 돌려도 같다", (t) => {
  if (!needPython(t, python)) return;
  const home = join(root, "with"), codex = join(root, "코덱스 홈");
  for (const d of [home, codex]) mkdirSync(d, { recursive: true });
  writeFileSync(join(codex, "config.toml"), BEFORE);
  for (let i = 0; i < 2; i += 1) {
    const r = run(home, codex);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(read(join(codex, "config.toml")), AFTER);
  }
  assert.equal(existsSync(join(home, ".codex")), false, "기본 폴더를 만들지 않음");
});

test("CODEX_HOME 이 없으면 ~/.codex/config.toml 을 고친다", (t) => {
  if (!needPython(t, python)) return;
  const home = join(root, "without");
  mkdirSync(join(home, ".codex"), { recursive: true });
  writeFileSync(join(home, ".codex", "config.toml"), BEFORE);
  const r = run(home);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(read(join(home, ".codex", "config.toml")), AFTER);
});

// Claude Code 설정을 보는 두 줄(확인, 검증)을 SKILL.md 에서 그대로 뽑아 돌린다. 리눅스 전용 스킬이라 bash 가 있다.
const claudeLines = SKILL.split("\n").filter((l) => l.startsWith('S="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json"; '));

function bash(line, home, configDir) {
  const env = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: configDir };
  if (configDir === undefined) delete env.CLAUDE_CONFIG_DIR;
  return spawnSync("bash", ["-c", line], { cwd: home, encoding: "utf8", env }).stdout;
}

test("Claude Code 설정은 CLAUDE_CONFIG_DIR 의 것을 보고, 비었거나 없으면 ~/.claude 의 것을 본다", { skip: process.platform === "win32" && "리눅스 전용 스킬" }, () => {
  assert.equal(claudeLines.length, 2);
  assert.doesNotMatch(SKILL, /(?:^|[\s"])~\/\.claude\/settings\.json(?!`)/m, "고정 경로를 읽는 명령이 없음");
  const home = join(root, "claude home"), moved = join(root, "설정 폴더");
  for (const [dir, mode] of [[join(home, ".claude"), "old"], [moved, "new"]]) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "settings.json"), `{\n "sandbox": {\n  "mark": "${mode}"\n }\n}\n`);
  }
  const [show, check] = claudeLines;
  for (const [value, mark, dir] of [[moved, "new", moved], [`${moved}/`, "new", `${moved}/`], ["", "old", join(home, ".claude")], [undefined, "old", join(home, ".claude")]]) {
    assert.match(bash(show, home, value), new RegExp(`"mark": "${mark}"`), String(value));
    assert.equal(bash(check, home, value), `settings.json 유효: ${dir}/settings.json\n`);
  }
  assert.equal(bash(show, home, join(root, "none")), "", "그 폴더에 없으면 ~/.claude 의 것을 대신 보이지 않음");
});
