// setup-sandbox 의 설정 블록(Codex, Claude Code)과 검증 블록을 SKILL.md 에서 그대로 뽑아 임시 홈에 돌린다. 내려받지 않는다.
// 실행: node --test skills/setup-sandbox/setup-sandbox.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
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

// 제목 다음의 첫 bash 블록을 SKILL.md 에서 그대로 뽑아 돌린다. 리눅스와 macOS 의 스킬이라 bash 가 있다.
const NOT_WINDOWS = { skip: process.platform === "win32" && "리눅스와 macOS 에서 도는 블록" };
function blockAfter(heading) {
  const from = SKILL.indexOf(heading);
  assert.ok(from >= 0, heading);
  return SKILL.slice(from).match(/^```bash\n([\s\S]*?)^```$/m)[1];
}
const detectLine = SKILL.split("\n").find((l) => l.startsWith('S="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json"; [ -f '));
const WRITE = blockAfter("이 블록으로 쓴다."), CHECK = blockAfter("## 검증 (보고 의무)");

function bash(script, home, configDir, extra = {}) {
  const env = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: configDir, ...extra };
  if (configDir === undefined) delete env.CLAUDE_CONFIG_DIR;
  return spawnSync("bash", ["-c", script], { cwd: home, encoding: "utf8", env });
}
const newDir = (...parts) => {
  const dir = join(root, ...parts);
  mkdirSync(dir, { recursive: true });
  return realpathSync(dir);
};

test("Claude Code 설정은 CLAUDE_CONFIG_DIR 의 것을 보고, 비었거나 없으면 ~/.claude 의 것을 본다", NOT_WINDOWS, () => {
  assert.doesNotMatch(SKILL, /(?:^|[\s"])~\/\.claude\/settings\.json(?!`)/m, "고정 경로를 읽는 명령이 없음");
  const home = newDir("claude home"), moved = newDir("설정 폴더");
  for (const [dir, mode] of [[join(home, ".claude"), "old"], [moved, "new"]]) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "settings.json"), `{\n "sandbox": {\n  "mark": "${mode}"\n }\n}\n`);
  }
  const showBlock = CHECK.slice(CHECK.indexOf('S="${CLAUDE_CONFIG_DIR'));
  const check = `${CHECK.split("\n")[0]}\n${showBlock}`;
  for (const [value, mark, dir] of [[moved, "new", moved], [`${moved}/`, "new", `${moved}/`], ["", "old", join(home, ".claude")], [undefined, "old", join(home, ".claude")]]) {
    assert.match(bash(detectLine, home, value).stdout, new RegExp(`"mark": "${mark}"`), String(value));
    const out = bash(check, home, value).stdout;
    assert.ok(out.startsWith(`sandbox = {'mark': '${mark}'}\n종료 0: settings.json 의 sandbox 설정: ${dir}/settings.json\n`), out);
  }
  assert.equal(bash(detectLine, home, join(root, "none")).stdout, "", "그 폴더에 없으면 ~/.claude 의 것을 대신 보이지 않음");
});

test("쓰는 블록은 CLAUDE_CONFIG_DIR 의 settings.json 에 sandbox 의 두 키만 합치고, 쓴 절대 경로를 낸다", NOT_WINDOWS, () => {
  const home = newDir("write home"), moved = newDir("옮긴 설정"), file = join(moved, "settings.json");
  const said = (state, path, fail = "false") => `답에 그대로 옮길 줄: Claude Code sandbox 설정: ${state}. 파일: ${path} (enabled=true, failIfUnavailable=${fail}). 실제로 격리되는지는 이 블록이 확인하지 않음\n`;
  writeFileSync(file, '\uFEFF{"model": "모델", "sandbox": {"enabled": false, "failIfUnavailable": true, "network": {"a": 1}}, "z": [1]}', { mode: 0o600 });
  let r = bash(WRITE, home, moved, { LC_ALL: "C" });
  assert.equal(r.stdout, said("켬", file, "true"), r.stderr);
  const want = { model: "모델", sandbox: { enabled: true, failIfUnavailable: true, network: { a: 1 } }, z: [1] };
  assert.equal(readFileSync(file, "utf8"), `${JSON.stringify(want, null, 2).replace(/\[\s+1\s+\]/, "[\n    1\n  ]")}\n`);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(existsSync(join(home, ".claude")), false, "기본 폴더를 만들지 않음");
  const before = statSync(file).mtimeMs;
  assert.equal(bash(WRITE, home, moved).stdout, said("이미 켜져 있어 바꾸지 않음", file, "true"));
  assert.equal(statSync(file).mtimeMs, before);
  // 없으면 ~/.claude 에 만들고, 상대 경로도 절대 경로로, 링크는 가리키는 파일에 쓴다
  assert.equal(bash(WRITE, home, undefined).stdout, said("켬", join(home, ".claude", "settings.json")));
  assert.equal(bash(WRITE, home, "rel").stdout, said("켬", join(home, "rel", "settings.json")));
  const linked = newDir("링크 설정"), real = join(newDir("dotfiles"), "claude.json");
  writeFileSync(real, "{}");
  symlinkSync(real, join(linked, "settings.json"));
  assert.equal(bash(WRITE, home, linked).stdout, said("켬", real));
  assert.ok(lstatSync(join(linked, "settings.json")).isSymbolicLink());
  assert.deepEqual(readdirSync(moved), ["settings.json"], "임시 파일을 남기지 않음");
});

test("쓰는 블록은 읽지 못하는 설정을 바꾸지 않고, 까닭과 종료 1 을 낸다", NOT_WINDOWS, () => {
  const home = newDir("bad home"), dir = newDir("깨진 설정"), file = join(dir, "settings.json");
  for (const [text, why] of [['{"a": 1,}', /쓰지 못함: /], ["[]", /객체가 아님/], ['{"sandbox": true}', /객체가 아님/]]) {
    writeFileSync(file, text);
    const r = bash(WRITE, home, dir);
    assert.equal(r.status, 1, text);
    assert.match(r.stdout, why);
    assert.ok(r.stdout.startsWith("답에 그대로 옮길 줄: ") && r.stdout.includes(file), r.stdout);
    assert.equal(readFileSync(file, "utf8"), text);
  }
});

test("검증 블록은 timeout 이 없는 PC 에서도 codex sandbox 를 돌리고, 실패한 명령과 종료 코드를 끝줄에 모은다", NOT_WINDOWS, () => {
  const home = newDir("check home"), codexHome = newDir("check home", "codex"), config = newDir("check home", "claude"), bin = newDir("macos bin");
  writeFileSync(join(codexHome, "config.toml"), 'sandbox_mode = "workspace-write"\n');
  writeFileSync(join(config, "settings.json"), '{"sandbox": {"enabled": true}}');
  const real = (name) => spawnSync("bash", ["-c", `command -v ${name}`], { encoding: "utf8" }).stdout.trim();
  for (const name of ["bash", "grep"]) symlinkSync(real(name), join(bin, name));
  const fake = (name, body) => writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  fake("uname", "echo Darwin");
  fake("python3", "echo ok");
  for (const name of ["sandbox-exec", "cargo", "git"]) fake(name, `echo ${name} ok`);
  fake("codex", 'if [ "$*" = "sandbox -- echo sandbox-ok" ]; then echo "sandbox_apply: Operation not permitted" >&2; exit 71; fi');
  const run = () => bash(CHECK, home, config, { PATH: bin, CODEX_HOME: codexHome }).stdout;
  const out = run();
  assert.match(out, /^sandbox_apply: Operation not permitted\n종료 71: codex sandbox -- echo sandbox-ok$/m);
  assert.match(out, /^종료 127: rustc --version$/m);
  assert.doesNotMatch(out, /bwrap|socat|timeout/);
  const tail = ". 설치하다 실패한 명령도 종료 코드와 오류를 함께 적음";
  const mac = "Codex 와 Claude Code 의 샌드박스(Seatbelt)는 macOS 에 내장돼 있어 따로 깔 것이 없음. ";
  const last = (text) => text.trimEnd().split("\n").at(-1);
  assert.equal(last(out), `답에 그대로 옮길 줄: ${mac}확인에서 실패한 명령: [rustc --version: 종료 127] [codex sandbox -- echo sandbox-ok: 종료 71]${tail}`);
  fake("rustc", "echo rustc ok");
  fake("codex", "exit 0");
  assert.equal(last(run()), `답에 그대로 옮길 줄: ${mac}확인에서 실패한 명령: 없음${tail}`);
  fake("uname", "echo MINGW64_NT-10.0-19045");
  assert.equal(last(run()), `답에 그대로 옮길 줄: Codex 샌드박스(AppContainer)는 Windows 에 내장돼 있어 따로 깔 것이 없음. Claude Code 샌드박스는 네이티브 Windows 를 지원하지 않아 WSL2 안에서 설정해야 함. 확인에서 실패한 명령: 없음${tail}`);
  fake("uname", "echo Linux");
  assert.match(last(run()), /^답에 그대로 옮길 줄: 확인에서 실패한 명령: \[bwrap --version: 종료 127\] \[socat 있음[^\]]*: 종료 1\] \[bwrap userns [^\]]*: 종료 127\]/);
});
