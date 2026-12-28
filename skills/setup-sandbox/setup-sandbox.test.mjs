// setup-sandbox 의 설정 블록(Codex, Claude Code)을 SKILL.md 에서 그대로 뽑아 임시 홈에 돌린다. 내려받지 않는다.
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

function run(home, codexHome, extra = {}, bin = python.bin) {
  const env = { ...process.env, HOME: home, USERPROFILE: home, PYTHONIOENCODING: "utf-8", CODEX_HOME: codexHome, ...extra };
  if (!codexHome) delete env.CODEX_HOME;
  return spawnSync(bin, ["-"], { cwd: home, input: patchScript(), encoding: "utf8", env });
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

// Python 3.11 미만처럼 tomllib 가 없는 Python 과, 부른 것을 적는 가짜 codex
function oldPython(name, codexBody) {
  const dir = join(root, name), log = join(dir, "called");
  mkdirSync(join(dir, "lib"), { recursive: true });
  mkdirSync(join(dir, "home"));
  writeFileSync(join(dir, "lib", "tomllib.py"), 'raise ImportError("no tomllib")\n');
  if (codexBody) writeFileSync(join(dir, "codex"), `#!/bin/sh\necho "$* $CODEX_HOME" >> "${log}"\n${codexBody}\n`, { mode: 0o755 });
  const file = join(dir, "home", "config.toml");
  writeFileSync(file, BEFORE);
  const env = { PYTHONPATH: join(dir, "lib"), PATH: codexBody ? `${dir}:/usr/bin:/bin` : dir };
  const bin = spawnSync(anyPython.bin, ["-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).stdout.trim();
  return { file, log, go: () => run(join(dir, "home"), join(dir, "home"), env, bin) };
}
const anyPython = findPython("import re", "3");
const FAKE = { skip: process.platform === "win32" && "가짜 codex 가 sh 스크립트" };

test("tomllib 가 없으면 아무것도 깔지 않고, codex 가 읽는지로 확인한다", FAKE, (t) => {
  if (!needPython(t, anyPython)) return;
  const good = oldPython("old-good", "exit 0"), r = good.go();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /network_access=true \(codex mcp list 종료 0\)/);
  assert.equal(read(good.file), AFTER);
  assert.equal(read(good.log), `mcp list ${join(root, "old-good", "home")}\n`);
});

test("tomllib 가 없고 codex 가 설정을 읽지 못하면 원래 글로 되돌리고 오류를 낸다", FAKE, (t) => {
  if (!needPython(t, anyPython)) return;
  const bad = oldPython("old-bad", "echo 'Error: invalid TOML' >&2; exit 1"), r = bad.go();
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /codex mcp list 종료 1\. 원래 글로 되돌림: [^\n]*\nError: invalid TOML/);
  assert.equal(read(bad.file), BEFORE);
});

test("tomllib 도 codex 도 없으면 확인했다고 하지 않는다", FAKE, (t) => {
  if (!needPython(t, anyPython)) return;
  const none = oldPython("old-none", ""), r = none.go();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /TOML 은 미확인: codex 를 돌리지 못함/);
  assert.equal(read(none.file), AFTER);
});

test("6단계는 있는 python3 를 쓰고 Python 을 깔라고 하지 않는다", () => {
  const part = SKILL.slice(SKILL.indexOf("## 6. "), SKILL.indexOf("## 7. "));
  assert.match(part, /있는 `python3` 를 쓰고 새로 깔지 않는다/);
  assert.doesNotMatch(part, /설치 후 재시도|brew install/);
});

// 제목 다음의 첫 bash 블록을 SKILL.md 에서 그대로 뽑아 돌린다. 리눅스와 macOS 의 스킬이라 bash 가 있다.
const NOT_WINDOWS = { skip: process.platform === "win32" && "리눅스와 macOS 에서 도는 블록" };
function blockAfter(heading) {
  const from = SKILL.indexOf(heading);
  assert.ok(from >= 0, heading);
  return SKILL.slice(from).match(/^```bash\n([\s\S]*?)^```$/m)[1];
}
const detectLine = SKILL.split("\n").find((l) => l.startsWith('S="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json"; [ -f '));
const WRITE = blockAfter("아래로 쓴다.").replaceAll("<S>", fileURLToPath(new URL(".", import.meta.url)).replace(/\/$/, ""));
// 이 PC 의 진짜 sandbox-exec 대신 부르는 것. body 가 없으면 되는 것으로 답함
function seatbelt(name, body = "exit 0") {
  const dir = newDir(name);
  writeFileSync(join(dir, "sandbox-exec"), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return { PATH: `${dir}:${process.env.PATH}` };
}
const MAC = ". 이 뒤로 Bash 가 sandbox_apply 오류(종료 71)로 막히면 이 설정이 방아쇠임";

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
  for (const [value, mark] of [[moved, "new"], [`${moved}/`, "new"], ["", "old"], [undefined, "old"]]) assert.match(bash(detectLine, home, value).stdout, new RegExp(`"mark": "${mark}"`), String(value));
  assert.equal(bash(detectLine, home, join(root, "none")).stdout, "", "그 폴더에 없으면 ~/.claude 의 것을 대신 보이지 않음");
});

test("쓰는 명령은 CLAUDE_CONFIG_DIR 의 settings.json 에 sandbox 의 두 키만 합치고, 쓴 절대 경로를 낸다", NOT_WINDOWS, () => {
  const home = newDir("write home"), moved = newDir("옮긴 설정"), file = join(moved, "settings.json");
  const said = (state, path, fail = "false") => `답에 그대로 옮길 줄: Claude Code sandbox 설정: ${state}. 파일: ${path} (enabled=true, failIfUnavailable=${fail}). 실제로 격리되는지는 미확인. 되돌리려면 이 파일의 sandbox.enabled 를 false 로 바꿈${MAC}\n`, ok = seatbelt("seatbelt ok");
  writeFileSync(file, '\uFEFF{"model": "모델", "sandbox": {"enabled": false, "failIfUnavailable": true, "network": {"a": 1}}, "z": [1]}', { mode: 0o600 });
  let r = bash(WRITE, home, moved, { LC_ALL: "C", ...ok });
  assert.equal(r.stdout, said("켬", file, "true"), r.stderr);
  const want = { model: "모델", sandbox: { enabled: true, failIfUnavailable: true, network: { a: 1 } }, z: [1] };
  assert.equal(readFileSync(file, "utf8"), `${JSON.stringify(want, null, 2).replace(/\[\s+1\s+\]/, "[\n    1\n  ]")}\n`);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(existsSync(join(home, ".claude")), false, "기본 폴더를 만들지 않음");
  const before = statSync(file).mtimeMs;
  assert.equal(bash(WRITE, home, moved, ok).stdout, said("이미 켜져 있어 바꾸지 않음", file, "true"));
  assert.equal(statSync(file).mtimeMs, before);
  // 없으면 ~/.claude 에 만들고, 상대 경로도 절대 경로로, 링크는 가리키는 파일에 쓴다
  assert.equal(bash(WRITE, home, undefined, ok).stdout, said("켬", join(home, ".claude", "settings.json")));
  assert.equal(bash(WRITE, home, "rel", ok).stdout, said("켬", join(home, "rel", "settings.json")));
  const linked = newDir("링크 설정"), real = join(newDir("dotfiles"), "claude.json");
  writeFileSync(real, "{}");
  symlinkSync(real, join(linked, "settings.json"));
  assert.equal(bash(WRITE, home, linked, ok).stdout, said("켬", real));
  assert.ok(lstatSync(join(linked, "settings.json")).isSymbolicLink());
  assert.deepEqual(readdirSync(moved), ["settings.json"], "임시 파일을 남기지 않음");
});

test("쓰는 명령은 읽지 못하는 설정을 바꾸지 않고, 까닭과 종료 1 을 낸다", NOT_WINDOWS, () => {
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

test("쓰는 명령은 이 세션이 이미 다른 macOS 샌드박스 안이면 쓰지 않고, 까닭과 밖에서 칠 명령을 낸다", NOT_WINDOWS, () => {
  const home = newDir("nested home"), dir = newDir("겹친 설정"), file = join(dir, "settings.json");
  const nested = seatbelt("seatbelt nested", 'echo "sandbox-exec: sandbox_apply: Operation not permitted" >&2; exit 71');
  const r = bash(WRITE, home, dir, nested);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^답에 그대로 옮길 줄: Claude Code sandbox 설정을 쓰지 않음: [^\n]*\(종료 71, 오류: sandbox-exec: sandbox_apply: Operation not permitted\)[^\n]*칠 명령: python3 /);
  assert.equal(existsSync(file), false);
  // 알려 준 명령을 바깥 샌드박스가 없는 곳에서 치면 켜진다
  const typed = r.stdout.trim().split("칠 명령: ")[1];
  assert.match(bash(typed, home, undefined, seatbelt("seatbelt later")).stdout, /sandbox 설정: 켬\. /);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { sandbox: { enabled: true, failIfUnavailable: false } });
  assert.match(bash(WRITE, home, dir, nested).stdout, /이미 켜져 있어 바꾸지 않음/);
});

test("감지 블록은 설치 전에 있던 것과 없던 것을 완성된 줄로 낸다", NOT_WINDOWS, () => {
  const block = blockAfter("## 0. 감지"), home = newDir("detect home"), bin = newDir("detect bin");
  for (const [name, body] of [["uname", "echo Darwin"], ["cargo", ""]]) writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  const said = () => /^답에 그대로 옮길 줄: .*$/m.exec(spawnSync("/bin/bash", ["-c", block], { cwd: home, encoding: "utf8", env: { HOME: home, PATH: bin } }).stdout)[0];
  assert.equal(said(), "답에 그대로 옮길 줄: 설치 전에 PATH 에 있던 것: cargo. 없던 것: rustc codex");
  writeFileSync(join(bin, "uname"), "#!/bin/sh\necho Linux\n");
  assert.equal(said(), "답에 그대로 옮길 줄: 설치 전에 PATH 에 있던 것: cargo. 없던 것: bwrap socat rustc codex");
});

test("safe.directory 블록은 git 이 있을 때만 적고, 없으면 없다고 말하고 종료 0 으로 끝남", NOT_WINDOWS, () => {
  const block = blockAfter("## 5. 폴드인"), home = newDir("git home"), bin = newDir("git bin");
  assert.ok(readFileSync(new URL("../setup-tmux/SKILL.md", import.meta.url), "utf8").replace(/\r\n/g, "\n").includes(block), "setup-tmux 도 같은 블록을 씀");
  const run = () => spawnSync("/bin/bash", ["-c", block], { cwd: home, encoding: "utf8", env: { HOME: home, PATH: bin } });
  const none = run();
  assert.deepEqual([none.status, none.stderr], [0, ""]);
  assert.match(none.stdout, /^git 이 없어 safe\.directory 를 적지 않음\./);
  writeFileSync(join(bin, "git"), '#!/bin/sh\necho "$*"\n', { mode: 0o755 });
  assert.equal(run().stdout, "config --global --add safe.directory *\nconfig --global --get-all safe.directory\n");
  assert.match(SKILL, /^if \(Get-Command git -ErrorAction SilentlyContinue\) \{ git config --global --add safe\.directory '\*'; /m);
  assert.match(SKILL, /`\[보낼 글\]` 에 없는 명령[^\n]*새 셸에서 확인했다고 적지 않는다/);
});

test("Claude Code 배선은 설치, Codex 배선, 검증이 끝난 뒤의 마지막 단계다", () => {
  const heads = [...SKILL.matchAll(/^## (.*)$/gm)].map((m) => m[1]), at = (re) => heads.findIndex((h) => re.test(h));
  assert.ok(at(/^4\. .*rust/) < at(/^6\. Codex 배선/) && at(/^6\. /) < at(/^7\. 검증/) && at(/^7\. /) < at(/^8\. Claude Code 배선/), heads.join(" / "));
  assert.equal(at(/^8\. /) + 1, at(/^함정$/));
  const last = SKILL.slice(SKILL.indexOf("## 8. "), SKILL.indexOf("## 함정"));
  assert.match(last, /뒤에서 도는 설치도 없을 때만/);
  assert.match(last, /종료 71\)로 막히면 방금 켠 `sandbox\.enabled` 가 방아쇠다[^\n]*되돌리는 법/);
  // 71 로 막혀 돌지 않은 확인에서 "codex 는 설치되어 있지 않다" 를 읽어 낸 세션이 있었다
  assert.match(SKILL, /확인이 실제로 돌아 없다고 낸 것에만 적는다[^\n]*"미확인"/);
  assert.match(SKILL, /macOS 에는 `timeout` 명령이 없다/);
  assert.doesNotMatch(SKILL, /^\s*timeout /m);
});
