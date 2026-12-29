// setup-sandbox 의 설정(git, Codex, Claude Code)을 SKILL.md 가 시키는 명령대로 임시 홈에 돌린다. 내려받지 않는다.
// 실행: node --test skills/setup-sandbox/setup-sandbox.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { findPython, needPython } from "../../scripts/test-fixtures/find-python.mjs";
import { pwshEnv } from "../../scripts/test-fixtures/pwsh-env.mjs";
import { PS } from "../../scripts/test-fixtures/setup-check-kit.mjs";

const python = findPython("import tomllib", "3.11 이상(tomllib)");
const root = mkdtempSync(join(tmpdir(), "banker-setup-sandbox-"));
after(() => rmSync(root, { recursive: true, force: true }));

const SKILL = readFileSync(fileURLToPath(new URL("SKILL.md", import.meta.url)), "utf8").replace(/\r\n/g, "\n");
const BEFORE = 'model = "m"\nsandbox_mode = "read-only"\n\n[profiles.safe]\nsandbox_mode = "read-only"\n';
const AFTER = 'model = "m"\nsandbox_mode = "workspace-write"\n\n[profiles.safe]\nsandbox_mode = "read-only"\n\n[sandbox_workspace_write]\nnetwork_access = true\n';

const HERE = fileURLToPath(new URL("scripts/", import.meta.url));
function run(home, codexHome, extra = {}, bin = python.bin) {
  const env = { ...process.env, HOME: home, USERPROFILE: home, PYTHONIOENCODING: "utf-8", CODEX_HOME: codexHome, ...extra };
  if (!codexHome) delete env.CODEX_HOME;
  return spawnSync(bin, [join(HERE, "codex-sandbox.py")], { cwd: home, encoding: "utf8", env });
}

const read = (p) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");

test("CODEX_HOME 이 있으면 그 폴더의 config.toml 만 고치고, 두 번 돌려도 같다", (t) => {
  if (!needPython(t, python)) return;
  const home = join(root, "with"), codex = join(root, "코덱스 홈");
  for (const d of [home, codex]) mkdirSync(d, { recursive: true });
  writeFileSync(join(codex, "config.toml"), BEFORE);
  for (const state of ['적음(앞의 sandbox_mode: "read-only")', "이미 적혀 있어 바꾸지 않음"]) {
    const r = run(home, codex, { LC_ALL: "C" });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.startsWith(`답에 그대로 옮길 줄: Codex sandbox 설정: ${state}. 파일: ${join(codex, "config.toml")} (sandbox_mode=workspace-write, network_access=true). 확인: tomllib 로 읽음, Python 3.`), r.stdout);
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

test("비어 있거나 없던 config.toml 도 두 번 돌려 같고, 이미 있는 표와 틀린 TOML 은 바꾸지 않는다", (t) => {
  if (!needPython(t, python)) return;
  const home = join(root, "fresh"), codex = join(home, ".codex"), file = join(codex, "config.toml");
  mkdirSync(home);
  for (let i = 0; i < 2; i += 1) {
    assert.equal(run(home).status, 0);
    assert.equal(read(file), 'sandbox_mode = "workspace-write"\n\n[sandbox_workspace_write]\nnetwork_access = true\n');
  }
  const own = 'sandbox_mode = "workspace-write"\n\n[sandbox_workspace_write]\nnetwork_access = false\n';
  writeFileSync(file, own);
  assert.match(run(home).stdout, /이미 적혀 있어 바꾸지 않음\..*network_access=false\)/);
  assert.equal(read(file), own);
  writeFileSync(file, "a = \n");
  const bad = run(home);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /^답에 그대로 옮길 줄: Codex sandbox 설정: 쓰지 못함: .*config\.toml \(.+\)\r?\n$/);
  assert.equal(read(file), "a = \n");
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
  assert.match(r.stdout, /network_access=true\)\. 확인: `codex mcp list` 종료 0, Python 3\./);
  assert.equal(read(good.file), AFTER);
  assert.equal(read(good.log), `mcp list ${join(root, "old-good", "home")}\n`);
});

test("tomllib 가 없고 codex 가 설정을 읽지 못하면 원래 글로 되돌리고 오류를 낸다", FAKE, (t) => {
  if (!needPython(t, anyPython)) return;
  const bad = oldPython("old-bad", "echo 'Error: invalid TOML' >&2; exit 1"), r = bad.go();
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /^답에 그대로 옮길 줄: Codex sandbox 설정: 쓰지 않음\. [^\n]*원래 글로 둠: [^\n]*종료 1, 오류: Error: invalid TOML\)\n$/);
  assert.equal(read(bad.file), BEFORE);
});

test("tomllib 도 codex 도 없으면 확인했다고 하지 않는다", FAKE, (t) => {
  if (!needPython(t, anyPython)) return;
  const none = oldPython("old-none", ""), r = none.go();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /확인: TOML 은 미확인\(codex 를 찾지 못함\)/);
  assert.equal(read(none.file), AFTER);
});

test("6단계는 스크립트 한 줄로 적고, 있는 Python 을 쓰며 Python 을 깔라고 하지 않는다", () => {
  const part = SKILL.slice(SKILL.indexOf("## 6. "), SKILL.indexOf("## 7. "));
  assert.match(part, /있는 Python 을 쓰고 새로 깔지 않는다/);
  assert.match(part, /^bash "<S>\/scripts\/configure\.sh" git codex$/m);
  assert.match(part, /powershell\.exe -NoProfile -ExecutionPolicy Bypass -File "<S>\/scripts\/configure\.ps1" git codex$/m);
  assert.doesNotMatch(SKILL, /<<'EOF'[^\n]*\nimport /, "모델이 옮겨 칠 파이썬 블록이 없음");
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
const LAST = "\n[마지막 답] 확인 명령을 더 치지 않고 이제 한국어로 답함. 7단계의 setup-check 가 낸 [보낼 글] 과 [보낼 글 끝] 사이의 줄을 글자 그대로 넣고, 그 아래에 이번에 나온 `답에 그대로 옮길 줄:` 뒤의 글을 모두 붙임. 찍힌 경로는 자리표시로 바꾸지 않음. 도구가 거절한 명령(거절 글의 첫 줄)과 1단계에서 실패한 설치는 거기 없으니, 0단계부터의 도구 결과를 훑어 있으면 적음. 요약이나 표로 바꾼 글은 마지막 답이 아님\n";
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
  const said = (state, path, fail = "false") => `답에 그대로 옮길 줄: Claude Code sandbox 설정: ${state}. 파일: ${path} (enabled=true, failIfUnavailable=${fail}). 파일을 다시 읽어 확인함(JSON 이 맞고 두 값이 들어 있음). 실제로 격리되는지는 미확인(새로 띄운 Claude Code 에서만 알 수 있음). 되돌리려면 이 파일의 sandbox.enabled 를 false 로 바꿈${MAC}${LAST}`, ok = seatbelt("seatbelt ok");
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

// python3 도 git 도 없는 곳에서 모델이 확인 명령을 지어 실패한 뒤 grep 으로 "JSON 이 유효하다" 고 보고한 세션이 있었다
test("쓰는 명령은 쓴 파일을 다시 읽어, 풀리지 않거나 값이 다르면 종료 1 로 끝난다", NOT_WINDOWS, (t) => {
  if (!needPython(t, anyPython)) return;
  const home = newDir("reread home"), script = join(HERE, "claude-sandbox.py");
  // 바꿔 넣은 직후에 다른 프로그램이 파일을 망친 것을 흉내 냄
  const spoil = "import os, runpy, sys\ntext = sys.argv.pop()\nreal = os.replace\ndef replace(a, b):\n    real(a, b)\n    open(b, 'w').write(text)\nos.replace = replace\nsys.argv = sys.argv[1:]\nrunpy.run_path(sys.argv[0], run_name='__main__')\n";
  for (const [text, why] of [["{", /\(Expecting [^\n]*\)\n$/], ['{"sandbox": {"enabled": false}}', /\(넣은 값과 다름\)\n$/]]) {
    const file = join(home, `${text.length}.json`);
    const r = spawnSync(realPython(), ["-c", spoil, script, file, text], { encoding: "utf8", env: { ...process.env, ...seatbelt("seatbelt reread") } });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.ok(r.stdout.startsWith(`답에 그대로 옮길 줄: Claude Code sandbox 설정: 확인 실패. 파일을 다시 읽었으나 켜졌다고 볼 수 없음: ${file} (`), r.stdout);
    assert.match(r.stdout, why);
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
  const typed = r.stdout.split("\n")[0].split("칠 명령: ")[1];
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

// 블록이 어느 쪽이었는지 찍지 않아, 이번에 더하고도 "이미 있던 설정이라 더하지 않았다" 고 보고한 세션이 있었다
const TMUX_GIT = readFileSync(new URL("../setup-tmux/SKILL.md", import.meta.url), "utf8").replace(/\r\n/g, "\n").split("\n## ").find((s) => s.startsWith("2. "));
const tmuxBlock = (lang) => TMUX_GIT.match(new RegExp(`^\`\`\`${lang}\\n([\\s\\S]*?)^\`\`\`$`, "m"))[1];
const GIT_SHELLS = [["bash", "/bin/bash", ["-c", tmuxBlock("bash")]], ["zsh", ["/bin/zsh", "/usr/bin/zsh"].find(existsSync), ["-c", tmuxBlock("bash")]], ["powershell", PS, ["-NoProfile", "-NonInteractive", "-Command", tmuxBlock("powershell")]]];
for (const [name, bin, args] of GIT_SHELLS) test(`${name}: setup-tmux 의 safe.directory 블록은 전부터 있었는지, 이번에 더했는지, 더하지 못했는지를 나눠 냄`, { skip: !bin ? `${name} 이 없음` : name === "bash" && NOT_WINDOWS.skip }, (t) => {
  const dir = newDir(`tmux git ${name}`), file = join(dir, "gitconfig"), { home, env } = pwshEnv({ ...process.env, GIT_CONFIG_GLOBAL: file });
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const all = () => spawnSync("git", ["config", "--global", "--get-all", "safe.directory"], { encoding: "utf8", env }).stdout;
  const go = (more = {}) => { const r = spawnSync(bin, args, { cwd: dir, encoding: "utf8", env: { ...env, ...more } }); assert.deepEqual([r.status, r.stderr], [0, ""], r.stdout); return /^답에 그대로 옮길 줄: git safe\.directory: ([^\r\n]*)\r?\n$/.exec(r.stdout)?.[1] ?? r.stdout; };
  writeFileSync(file, "[safe]\n\tdirectory = /srv/*\n");
  writeFileSync(`${file}.lock`, "");
  assert.match(go(), /^'\*' 를 더하지 못함\. 오류: .*could not lock config file/);
  rmSync(`${file}.lock`);
  const added = go();
  assert.match(added, /^이번에 '\*'\(모든 폴더를 믿음\)를 전역 설정에 더함\. 되돌리는 명령: git config /);
  assert.equal(all(), "/srv/*\n*\n", "있던 값은 남김");
  assert.equal(go(), "이 명령 전에 이미 '*'(모든 폴더)가 있어 바꾸지 않음");
  assert.equal(all(), "/srv/*\n*\n", "두 번 더하지 않음");
  const undo = added.split("되돌리는 명령: ")[1];
  assert.equal(spawnSync(bin, [...args.slice(0, -1), undo], { encoding: "utf8", env }).status, 0, undo);
  assert.equal(all(), "/srv/*\n", "이번에 더한 것만 되돌림");
  if (process.platform !== "win32") assert.match(go({ PATH: newDir("no git at all") }), /^적지 않음\(git 이 PATH 에 없음\)/);
});

// configure 를 가짜 도구만 있는 PATH 로 돌린다. git 은 받은 값을 파일에 적고, python 은 진짜를 부른다.
const SHELLS = [process.platform !== "win32" && "bash", PS && "powershell"].filter(Boolean);
const realPython = () => spawnSync(anyPython.bin, ["-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).stdout.trim();
const FAKE_GIT = '#!/bin/sh\n[ -z "$GIT_FAIL" ] || { echo "error: could not lock config file" >&2; exit 255; }\ncase "$*" in *--get-all*) cat "$HOME/safe" 2>/dev/null || exit 1 ;; *) for a; do :; done; echo "$a" >> "$HOME/safe" ;; esac\n';
function configure(shell, name, steps, { tools = {}, env = {}, script = join(HERE, "configure.sh") } = {}) {
  const home = newDir(`${name} ${shell}`, "home"), bin = newDir(`${name} ${shell}`, "bin");
  for (const n of ["dirname", "grep", "sed", "tail", "uname", "cat", "head", "mktemp", "rm", "sh", "sleep", "mkdir", "chmod", "awk"]) if (!tools[n] && !existsSync(join(bin, n))) symlinkSync(["/bin", "/usr/bin"].map((d) => join(d, n)).find(existsSync), join(bin, n));
  for (const [n, body] of Object.entries(tools)) writeFileSync(join(bin, n), body, { mode: 0o755 });
  const { home: ps, env: base } = shell === "powershell" ? pwshEnv() : { env: {} };
  const [cmd, args] = shell === "powershell" ? [PS, ["-NoProfile", "-NonInteractive", "-File", join(HERE, "configure.ps1")]] : ["/bin/bash", [script]];
  try { return { home, ...spawnSync(cmd, [...args, ...steps], { cwd: home, encoding: "utf8", env: { ...base, HOME: home, PATH: bin, LC_ALL: "C.UTF-8", ...env } }) }; }
  finally { if (ps) rmSync(ps, { recursive: true, force: true }); }
}
for (const shell of SHELLS) test(`${shell}: configure 는 git 이 없으면 까닭을 적고 넘어가며, 있는 것과 실패한 것을 완성된 줄로 냄`, { skip: process.platform === "win32" && "가짜 도구가 sh 스크립트" }, (t) => {
  if (!needPython(t, anyPython)) return;
  const python3 = `#!/bin/sh\nexec "${realPython()}" "$@"\n`;
  const none = configure(shell, "no git", ["git", "codex"], { tools: { python3 } });
  assert.deepEqual([none.status, none.stderr], [0, ""], none.stdout);
  assert.match(none.stdout, /^답에 그대로 옮길 줄: git safe\.directory: 적지 않음\(git 이 PATH 에 없음\)\. git 을 깐 뒤 칠 명령: `[^\n]*configure\.(?:sh|ps1)" git`\n답에 그대로 옮길 줄: Codex sandbox 설정: 적음[^\n]*\n$/);
  assert.match(read(join(none.home, ".codex", "config.toml")), /^sandbox_mode = "workspace-write"$/m);
  // 두 번 돌려도 한 번만 등록함
  const git = { tools: { git: FAKE_GIT } }, first = configure(shell, "git", ["git"], git), again = configure(shell, "git", ["git"], git);
  assert.match(first.stdout, /모든 폴더\(\*\)를 등록함\(`git config --global --add safe\.directory '\*'`, 종료 0\)\n$/);
  assert.match(again.stdout, /이미 모든 폴더\(\*\)가 등록돼 있어 바꾸지 않음\n$/);
  assert.equal(readFileSync(join(again.home, "safe"), "utf8"), "*\n");
  // 앞 단계가 실패해도 뒤 단계를 하고, 종료 1 과 그 까닭을 냄
  const bad = configure(shell, "bad git", ["git", "codex"], { tools: { git: FAKE_GIT, python3 }, env: { GIT_FAIL: "1" } });
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /git safe\.directory: 적지 못함\(`[^`]*`, 종료 255, 오류: error: could not lock config file\)\n답에 그대로 옮길 줄: Codex sandbox 설정: 적음/);
  // 죽는 python 은 건너뛰고, 하나도 없으면 없다고 적음
  if (!existsSync("/usr/libexec/platform-python") || shell === "powershell") {
    const dead = configure(shell, "no python", ["codex"], { tools: { python3: "#!/bin/sh\nexit 49\n" } });
    assert.deepEqual([dead.status, dead.stdout], [1, "답에 그대로 옮길 줄: Codex sandbox 설정: 쓰지 않음(Python 3.6 이상을 찾지 못함)\n"]);
  }
  assert.equal(configure(shell, "usage", ["nope"]).status, 2);
});

// rust 단계. 진짜로 받지 않게 curl 과 winget 을 가짜로 둔다. 설치 스크립트는 홈의 .cargo/bin 에 가짜 cargo 를 만든다.
const CARGO = 'mkdir -p "$HOME/.cargo/bin"; for t in cargo rustc; do printf \'#!/bin/sh\\necho "%s 1.90.0 (abc 2026-01-01)"\\n\' $t > "$HOME/.cargo/bin/$t"; chmod +x "$HOME/.cargo/bin/$t"; done';
// 멈춘 설치. 자식의 번호를 적어 함께 꺼졌는지 본다
const HANG = 'echo "info: downloading component rust-std"; sleep 60 & echo $! > "$HOME/child"; wait';
const fakeCurl = (body) => `#!/bin/sh\necho "$*" >> "$HOME/curls"\nout=""; while [ $# -gt 0 ]; do [ "$1" = -o ] && out=$2; url=$1; shift; done\n[ "$url" != "$BAD_URL" ] || { echo "curl: (28) Connection timed out after 10001 milliseconds" >&2; exit 28; }\n[ "$out" = /dev/null ] || cat > "$out" <<'END'\n${body}\nEND\n`;
const FAKE_SH = { skip: process.platform === "win32" && "가짜 도구가 sh 스크립트" };
const dead = (pid) => { try { return /^\d+ \(.*\) Z/.test(readFileSync(`/proc/${pid}/stat`, "utf8")); } catch { try { process.kill(pid, 0); return false; } catch { return true; } } };
/** 설치의 자식이 꺼졌는지. 끄는 신호를 받고 사라지기까지의 잠깐은 기다림(자식은 60초를 자므로 스스로 끝난 것이 아님) */
function gone(home) {
  const pid = Number(readFileSync(join(home, "child"), "utf8"));
  for (let n = 0; n < 20 && !dead(pid); n++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  return dead(pid);
}
function rust(name, body, { tools, env, ...rest } = {}) {
  const TMPDIR = newDir(`${name} tmp`), r = configure("bash", name, ["rust"], { tools: { curl: fakeCurl(body), ...tools }, env: { TMPDIR, ...env }, ...rest });
  return { ...r, left: readdirSync(TMPDIR) };
}
const AGAIN = "다시 칠 명령: `bash \"[^\"]*configure\\.sh\" rust`";

test("bash: rust 단계는 cargo 가 없을 때만 받아 깔고, 임시 폴더를 지우고, 깐 판을 냄", FAKE_SH, () => {
  const first = rust("rust", CARGO);
  assert.deepEqual([first.status, first.stderr, first.left], [0, "", []], first.stdout);
  assert.match(first.stdout, /^답에 그대로 옮길 줄: rust: 깖\(https:\/\/sh\.rustup\.rs 의 설치 스크립트, 종료 0\)\. cargo 1\.90\.0 \(abc 2026-01-01\), rustc 1\.90\.0 \(abc 2026-01-01\) \(폴더: [^\n]*\/\.cargo\/bin\)\. 이 세션에서 쓰려면 먼저 칠 명령: `\. "[^\n]*\/\.cargo\/env"`\n$/);
  const calls = read(join(first.home, "curls")), again = rust("rust", CARGO);
  assert.match(calls, /--connect-timeout 10 --max-time 120 [^\n]*https:\/\/sh\.rustup\.rs\n[^\n]*--connect-timeout 10 --max-time 20 https:\/\/static\.rust-lang\.org\/rustup\n$/);
  assert.match(again.stdout, /^답에 그대로 옮길 줄: rust: 이미 있어 깔지 않음\. cargo 1\.90\.0 [^\n]*\n$/);
  assert.equal(read(join(again.home, "curls")), calls, "두 번째는 아무것도 받지 않음");
  const broken = rust("broken", CARGO, { tools: { cargo: '#!/bin/sh\necho "error: rustup could not choose a version of cargo to run" >&2; exit 1\n' } });
  assert.equal(broken.status, 1);
  assert.match(broken.stdout, /이미 있어 깔지 않음\. 그러나 `[^`]*cargo --version` 이 종료 1, 오류: error: rustup could not choose [^\n]*`rustup default stable`\n$/);
});

test("bash: rust 단계는 rustup 이 고친 셸 설정 파일을 깔지 못했을 때도 냄", FAKE_SH, () => {
  const edit = `printf '. "$HOME/.cargo/env"\\n' >> "$HOME/.profile"`, line = /^답에 그대로 옮길 줄: [^\n]*\/\.profile: 이번에 새로 생긴 파일\. 이번에 더해진 줄: `\. "\$HOME\/\.cargo\/env"`\. 되돌리려면 [^\n]*\n답에 그대로 옮길 줄: rust: /;
  const good = rust("rc", `${CARGO}; ${edit}`), bad = rust("rc bad", `${edit}; exit 3`);
  assert.deepEqual([good.status, bad.status], [0, 1]);
  for (const r of [good, bad]) assert.match(r.stdout, line);
});

test("bash: rust 단계는 받지 못하거나 깔지 못하면 까닭과 다시 칠 명령을 내고, 임시 폴더를 남기지 않음", FAKE_SH, () => {
  for (const [name, body, env, why] of [
    ["no script", CARGO, { BAD_URL: "https://sh.rustup.rs" }, "받지 못함\\(`curl https://sh\\.rustup\\.rs`, 종료 28, 오류: curl: \\(28\\) Connection timed out[^\\n]*\\)"],
    ["no server", CARGO, { BAD_URL: "https://u:pw@mirror.example/rustup", RUSTUP_UPDATE_ROOT: "https://u:pw@mirror.example/rustup" }, "받지 못함\\(`curl -I https://mirror\\.example/rustup`, 종료 28, [^\\n]*\\)"],
    ["codex net", CARGO, { BAD_URL: "https://sh.rustup.rs", CODEX_SANDBOX_NETWORK_DISABLED: "1" }, "[^\\n]*\\. 오프라인이 아니라 Codex sandbox 가 네트워크를 막음"],
    ["bad install", 'echo "error: could not download file"; echo "info: bye"; exit 3', {}, "깔지 못함\\(rustup 설치 스크립트가 종료 3, 오류: error: could not download file\\)"],
    ["hang", HANG, { CONFIGURE_RUST_LIMIT: "5" }, "깔지 못함\\(rustup 설치가 5초 안에 끝나지 않아 멈춤\\. 마지막 출력: info: downloading component rust-std\\)"],
  ]) {
    const r = rust(name, body, { env });
    assert.deepEqual([r.status, r.stderr, r.left], [1, "", []], `${name}: ${r.stdout}`);
    assert.match(r.stdout, new RegExp(`^답에 그대로 옮길 줄: rust: ${why}\\. ${AGAIN}\\n$`), name);
    assert.doesNotMatch(r.stdout, /pw@/);
    if (name === "hang") assert.ok(gone(r.home), "설치의 자식도 끔");
  }
  // 도구가 스크립트를 끊어도 남기지 않음. 느린 기기에서 설치가 뜨기 전에 끊기지 않게, 자식의 번호를 적은 뒤 설치가 끊음
  const cut = rust("cut", HANG.replace("; wait", "; sleep 1; kill -TERM $PPID; wait"));
  assert.deepEqual([cut.status, cut.left], [130, []], cut.stderr);
  assert.ok(gone(cut.home));
  // 설치를 띄우고 그 번호를 적기 전에 끊긴 때. 설치가 자식의 번호를 적은 뒤에 끊음
  const dir = newDir("cut early scripts"), source = readFileSync(join(HERE, "configure.sh"), "utf8"), at = "  RUST_PID=$!; set +m;";
  assert.ok(source.includes(at));
  writeFileSync(join(dir, "configure.sh"), source.replace(at, () => `  while [ ! -s "$HOME/child" ]; do sleep 0.1; done; kill -TERM $$\n${at}`));
  copyFileSync(join(HERE, "rc-lines.sh"), join(dir, "rc-lines.sh"));
  const early = rust("cut early", HANG, { script: join(dir, "configure.sh") });
  assert.deepEqual([early.status, early.left], [130, []], early.stderr);
  assert.ok(gone(early.home), "번호를 적기 전에 끊겨도 설치를 끔");
});

test("bash: rust 단계는 임시 폴더를 지우지 못하면 그 경로를, curl 이 없으면 그것을 냄", FAKE_SH, () => {
  const kept = rust("kept", CARGO, { tools: { rm: "#!/bin/sh\nexit 1\n" } });
  assert.equal(kept.status, 0);
  assert.equal(kept.left.length, 1);
  assert.ok(kept.stdout.endsWith(`. 임시 폴더를 지우지 못함: ${join(realpathSync(root), "kept tmp", kept.left[0])}\n`), kept.stdout);
  const none = configure("bash", "no curl", ["rust"]);
  assert.equal(none.status, 1);
  assert.match(none.stdout, new RegExp(`^답에 그대로 옮길 줄: rust: 깔지 않음\\(curl 이 PATH 에 없음\\)\\. curl 을 깐 뒤 ${AGAIN}\\n$`));
});

test("powershell: rust 단계는 cargo 가 없을 때만 winget 을 부르고, 결과를 완성된 줄로 냄", { skip: FAKE_SH.skip || (!PS && "PowerShell 이 없음") }, () => {
  const winget = (body) => ({ tools: { winget: `#!/bin/sh\necho "$*" >> "$HOME/calls"\n${body}\n` } }), go = (name, options) => configure("powershell", name, ["rust"], options);
  const first = go("ps rust", winget(CARGO)), again = go("ps rust", winget(CARGO));
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.match(first.stdout, /^답에 그대로 옮길 줄: rust: 깖\(`winget install --id Rustlang\.Rustup -e`, 종료 0\)\. cargo 1\.90\.0 [^\n]*, rustc 1\.90\.0 [^\n]*\(폴더: [^\n]*bin\)\n$/);
  assert.match(again.stdout, /이미 있어 깔지 않음\. cargo 1\.90\.0/);
  assert.equal(read(join(again.home, "calls")), "install --id Rustlang.Rustup -e\n", "있으면 부르지 않아 업그레이드하지 않음");
  for (const [name, options, why] of [
    ["ps fail", winget('echo "Installer failed with exit code: 5"; exit 7'), /깔지 못함\(`winget install [^`]*`, 종료 7, 마지막 출력: Installer failed with exit code: 5\)\. 다시 칠 명령: `winget install --id Rustlang\.Rustup -e`\n$/],
    ["ps ask", winget('read x || { echo "agreements were not agreed to"; exit 9; }'), /종료 9, 마지막 출력: agreements were not agreed to\)/],
    ["ps hang", { ...winget("exec sleep 60"), env: { CONFIGURE_RUST_LIMIT: "1" } }, /1초 안에 끝나지 않아 멈춤/],
    ["ps empty", winget("exit 0"), /종료 0 이나 [^\n]* 에 cargo 가 없어 깔렸는지 미확인\n$/],
    ["ps none", {}, /깔지 않음\(winget 이 PATH 에 없음\)/],
  ]) {
    const r = go(name, options);
    assert.equal(r.status, 1, name);
    assert.match(r.stdout, why, name);
  }
});

test("4단계는 스크립트 한 줄로 깔고, 답에는 거절된 명령을 찾아 적게 하며 없다는 말을 기본으로 두지 않는다", () => {
  const part = SKILL.slice(SKILL.indexOf("## 4. "), SKILL.indexOf("## 5. ")), report = SKILL.slice(SKILL.indexOf("## 7. "), SKILL.indexOf("## 8. "));
  assert.match(part, /^bash "<S>\/scripts\/configure\.sh" rust$/m);
  assert.match(part, /-File "<S>\/scripts\/configure\.ps1" rust$/m);
  assert.doesNotMatch(SKILL, /mktemp|rm -rf|rustup-init/);
  assert.match(report, /도구가 거절한 명령은 스크립트의 줄에 없으므로 스스로 적는다[^\n]*"실패한 명령: 없음" 이라고 쓰지 않는다/);
});

test("python3 이 없는 Rocky 8 에서는 platform-python 으로 Codex 와 Claude Code 설정을 적음", { skip: !existsSync("/usr/libexec/platform-python") && "platform-python 은 RHEL 계열에만 있음" }, () => {
  const r = configure("bash", "rocky", ["codex", "claude"]);
  assert.deepEqual([r.status, r.stderr], [0, ""], r.stdout);
  assert.match(r.stdout, /Codex sandbox 설정: 적음[^\n]*확인: TOML 은 미확인\(codex 를 찾지 못함\), Python 3\.\d+\n답에 그대로 옮길 줄: Claude Code sandbox 설정: 켬\. /);
  assert.deepEqual(JSON.parse(readFileSync(join(r.home, ".claude", "settings.json"), "utf8")), { sandbox: { enabled: true, failIfUnavailable: false } });
});

test("Claude Code 배선은 설치, Codex 배선, 검증이 끝난 뒤의 마지막 단계다", () => {
  const heads = [...SKILL.matchAll(/^## (.*)$/gm)].map((m) => m[1]), at = (re) => heads.findIndex((h) => re.test(h));
  assert.ok(at(/^4\. .*rust/) < at(/^6\. Codex 배선/) && at(/^6\. /) < at(/^7\. 검증/) && at(/^7\. /) < at(/^8\. Claude Code 배선/), heads.join(" / "));
  assert.equal(at(/^8\. /) + 1, at(/^함정$/));
  const last = SKILL.slice(SKILL.indexOf("## 8. "), SKILL.indexOf("## 함정"));
  assert.match(last, /뒤에서 도는 설치도 없을 때만/);
  assert.match(last, /다시 읽어 JSON 과 두 값을 확인하므로, 확인 명령[^\n]*따로 짓지 않는다/);
  assert.match(last, /찍힌 그대로 두고 `<S>` 같은 자리표시로 바꾸지 않는다/);
  assert.doesNotMatch(SKILL, /눈으로 확인하는 습관/);
  assert.match(last, /종료 71\)로 막히면 방금 켠 `sandbox\.enabled` 가 방아쇠다[^\n]*되돌리는 법/);
  // 71 로 막혀 돌지 않은 확인에서 "codex 는 설치되어 있지 않다" 를 읽어 낸 세션이 있었다
  assert.match(SKILL, /확인이 실제로 돌아 없다고 낸 것에만 적는다[^\n]*"미확인"/);
  assert.match(SKILL, /macOS 에는 `timeout` 명령이 없다/);
  assert.doesNotMatch(SKILL, /^\s*timeout /m);
});
