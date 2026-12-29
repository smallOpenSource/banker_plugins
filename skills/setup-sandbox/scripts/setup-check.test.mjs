// setup-check.sh 와 setup-check.ps1 을 가짜 도구로 돌려, 돌지 못한 확인을 "없음" 이 아니라 "미확인" 으로 적는지 본다. 내려받지 않는다.
// 실행: node --test skills/setup-sandbox/scripts/setup-check.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { findPython, needPython } from "../../../scripts/test-fixtures/find-python.mjs";
import { has, hasNot, Kit, lacks, RUNNERS, WIN } from "../../../scripts/test-fixtures/setup-check-kit.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const read = (f) => readFileSync(join(HERE, f), "utf8");
const kit = new Kit(HERE, { after: /^\[적을 때\] \[보낼 글\] 에 없는 것은 새 셸에서 확인했다고 적지 않음\r?\n\[마지막 답\] 한국어로 답하고, "새 터미널 확인: [\d-]+ [\d:]+" 로 시작하는 줄부터 "- 이미 열려 있던 터미널은 [^"\n]*" 까지 \d+줄\(빈 줄 포함\)을 글자 그대로 넣음\.[^\n]*\r?\n$/ });
after(() => kit.close());

const CODEX = join(kit.root, "코덱스"), CLAUDE = join(kit.root, "클로드"), TOML = join(CODEX, "config.toml"), JSON_FILE = join(CLAUDE, "settings.json");
for (const d of [CODEX, CLAUDE]) mkdirSync(d);
writeFileSync(TOML, 'sandbox_mode = "workspace-write"\n[profiles.safe]\nsandbox_mode = "read-only"\n[sandbox_workspace_write]\nnetwork_access = true\n[x]\nnetwork_access = false\n');
writeFileSync(JSON_FILE, "{}");
const env = { CODEX_HOME: CODEX, CLAUDE_CONFIG_DIR: CLAUDE };
const NESTED = { out: "sandbox-exec: sandbox_apply: Operation not permitted\n", code: 71 };
const GOOD = {
  "cargo --version": { out: "cargo 1.101.0 (6b5fa4792 2026-12-16)\n" }, "rustc --version": { out: "rustc 1.101.0 (4fe83d837 2026-12-22)\n" },
  "git config --global --get-all safe.directory": { out: "*\n" }, "codex --version": { out: "codex-cli 0.179.0\n" }, "codex sandbox *": { out: "sandbox-ok\n" },
  "bwrap --version": { out: "bubblewrap 0.4.0\n" }, "bwrap --unshare-user *": {}, "socat -V": { out: "socat by Gerhard Rieger\nsocat version 1.8.1.3 on 2026\n" },
  "sandbox-exec *": {}, "python3 -c import json*": { out: "sandbox=null\n" }, "python3.12 -c import tomllib": {}, "python3 -c import tomllib": { code: 1 }, "python3.12 *": { out: "sandbox_mode=workspace-write, network_access=True\n" },
};
const ALL = ["cargo", "rustc", "git", "codex", "bwrap", "socat", "sandbox-exec", "python3", "python3.12"];
const without = (...gone) => ALL.filter((n) => !gone.includes(n));
const os = (name) => kit.bin(["uname"], { "uname *": { out: `${name}\n` } });
const run = (shell, names, answers = {}, system = "Linux") => kit.check(shell, { fresh: [kit.bin(names, { ...GOOD, ...answers })], now: shell === "powershell" ? [] : [os(system)], env });

for (const shell of RUNNERS) {
  test(`${shell}: 되는 것은 판과 돌린 명령을 적음`, lacks(shell), () => {
    const out = run(shell, ALL);
    has(out.ok, /^cargo 1\.101\.0 \(`cargo --version`, 종료 0\)$/);
    has(out.ok, /^rustc 1\.101\.0 \(/);
    has(out.ok, /^git safe\.directory \* \(`git config --global --get-all safe\.directory`, 종료 0\)$/);
    has(out.ok, /^codex 0\.179\.0 \(/);
    has(out.ok, /^Codex 샌드박스 안에서 명령을 돌려 봄 \(`codex sandbox -- .*echo sandbox-ok`, 종료 0\)$/);
    assert.deepEqual([out.if, out.no], [[], []]);
  });

  test(`${shell}: 끝까지 돌지 못한 확인은 미확인, 찾아보고 없는 것만 찾지 못함으로 적음`, lacks(shell), () => {
    const out = run(shell, without("rustc", "codex", "git"), { "cargo --version": { hang: true } });
    has(out.no, /^git safe\.directory: 명령을 찾지 못함\. 칠 명령: 없음\(git 을 먼저 깖\)$/); // git 이 없는데 등록된 것이 없다고 적지 않음
    has(out.no, /^cargo: 미확인\. `cargo --version` \d+초 안에 끝나지 않아 멈춤.*다시 볼 명령: `cargo --version`$/);
    has(out.no, /^rustc: 명령을 찾지 못함\. 칠 명령: `/);
    has(out.note, /^codex 명령을 .*PATH 에서 찾지 못함\. Codex 샌드박스는 돌려 보지 않음$/);
    hasNot(out.ok, /cargo|rustc|[Cc]odex 샌드박스/);
  });

  test(`${shell}: 실패한 것은 종료 코드와 오류를, 빈 safe.directory 는 등록할 명령을 적음`, lacks(shell), () => {
    const out = run(shell, ALL, { "codex sandbox *": { out: "error: landlock denied\n", code: 101 }, "git config --global --get-all safe.directory": { code: 1 } });
    has(out.no, /^Codex 샌드박스 안에서 명령을 돌려 봄: `codex sandbox -- .*` 종료 101, 오류: error: landlock denied/);
    has(out.no, /^git safe\.directory: 등록된 것이 없음\(.*종료 1\)\. .*`git config --global --add safe\.directory '\*'`$/);
    has(out.ok, /^codex 0\.179\.0/);
  });
}

test("powershell: 샌드박스는 Windows 에 내장이고 Claude Code 는 WSL2 안에서만 된다고 알림", lacks("powershell"), () => {
  const out = run("powershell", ALL);
  has(out.note, /AppContainer\)는 Windows 에 내장돼 있어 따로 깔 것이 없음$/);
  has(out.note, /네이티브 Windows 를 지원하지 않아 WSL2 안에서 설정해야 함$/);
});

for (const shell of RUNNERS.filter((r) => r !== "powershell")) {
  test(`${shell}: Linux 는 bwrap 의 userns 격리와 socat 을 실제로 돌려 봄`, lacks(shell), () => {
    const good = run(shell, ALL);
    has(good.ok, /^bubblewrap 0\.4\.0 \(/);
    has(good.ok, /^bwrap 의 userns 격리\(user\.max_user_namespaces=[^)]*\) \(`bwrap --unshare-user --ro-bind \/ \/ true`, 종료 0\)$/);
    has(good.ok, /^socat.* version 1\.8\.1\.3 \(/);
    const bad = run(shell, without("socat"), { "bwrap --unshare-user *": { out: "bwrap: No permissions to create new namespace\n", code: 1 } });
    has(bad.no, /^bwrap 의 userns 격리.*종료 1, 오류: bwrap: No permissions to create new namespace\. 칠 명령: /);
    has(bad.no, /^socat.*: 명령을 찾지 못함\. 칠 명령: `sudo .*socat`$/);
  });

  test(`${shell}: Linux 의 샌드박스 안에서 겹쳐 띄우지 못한 것은 미확인이고, 밖에서 안 되는 것은 그대로 안 되는 것임`, lacks(shell), () => {
    const broken = { "bwrap --unshare-user *": { out: "bwrap: No permissions to creating new namespace\n", code: 1 }, "codex sandbox *": { out: "WARNING: could not create PATH aliases: Read-only file system (os error 30)\n", code: 1 } };
    // seen: awk 가 /proc 에서 읽은 no_new_privs 와, 사용자 하나만 옮긴 userns 인지
    const at = (seen, more = {}, answers = broken) => kit.check(shell, { fresh: [kit.bin(ALL, { ...GOOD, ...answers })], now: [os("Linux"), kit.bin(["awk"], { "awk *": { out: `${seen}\n` } })], env: { ...env, SANDBOX_RUNTIME: "", ...more } });
    for (const out of [at("1 1"), at("1 0", { SANDBOX_RUNTIME: "1" })]) {
      has(out.note, /^bwrap 의 userns 격리: 미확인\(이 세션이 이미 다른 샌드박스 안이라 겹쳐 띄우지 못함\. 여기서는 `bwrap [^`]*` 가 종료 1\)\. 새 터미널에서 칠 명령: `bwrap --unshare-user --ro-bind \/ \/ true`$/);
      has(out.note, /^Codex 샌드박스: 미확인\(.*새 터미널에서 칠 명령: `codex sandbox -- echo sandbox-ok`$/);
      assert.deepEqual(out.no, []);
    }
    // 밖, 권한을 못 늘리게 한 컨테이너, 사용자 하나만 옮긴 컨테이너, 변수만 물려받은 새 터미널
    for (const out of [at("0 0"), at("1 0"), at("0 1"), at("0 0", { SANDBOX_RUNTIME: "1" })]) {
      has(out.no, /^bwrap 의 userns 격리.*종료 1, 오류: bwrap: No permissions/);
      has(out.no, /^Codex 샌드박스 안에서 명령을 돌려 봄: .*종료 1/);
      hasNot(out.note, /미확인\(이 세션이/);
    }
    const good = at("1 1", {}, {});
    has(good.ok, /^bwrap 의 userns 격리/);
    hasNot(good.note, /미확인\(이 세션이/);
  });

  test(`${shell}: 다른 macOS 샌드박스 안이면 codex 를 없다고 하지 않고 미확인으로, 켜면 막힌다고 적음`, lacks(shell), () => {
    const out = run(shell, without("bwrap", "socat"), { "sandbox-exec *": NESTED, "codex sandbox *": NESTED }, "Darwin");
    has(out.ok, /^codex 0\.179\.0/);
    has(out.note, /^Codex 샌드박스: 미확인\(.*겹쳐 띄우지 못함\. 여기서는 `codex sandbox -- echo sandbox-ok` 가 종료 71\)\. 새 터미널에서 칠 명령: `codex sandbox -- echo sandbox-ok`$/);
    has(out.note, /^sandbox-exec\(Seatbelt\) 는 있음\(.*\)\. 격리 실행: 미확인\(.*종료 71\)/);
    assert.deepEqual(out.no, []);
    has(out.note, /이미 다른 macOS 샌드박스 안에서 돎\. .*sandbox 를 켜면 이 세션의 Bash 가 모두 종료 71 로 막힘$/);
    has(out.note, /Seatbelt\)는 macOS 에 내장돼 있어 따로 깔 것이 없음$/);
    assert.doesNotMatch(out.text, /bwrap|socat|timeout/);
    has(run(shell, ALL, {}, "Darwin").ok, /^sandbox-exec\(Seatbelt\), 격리 실행 \(`sandbox-exec /);
  });

  test(`${shell}: 설정 파일은 읽은 대로 적고, 읽을 Python 이 없으면 codex 로, 그것도 없으면 미확인으로 적음`, lacks(shell), () => {
    has(run(shell, ALL).ok, new RegExp(`^Codex 설정 파일의 TOML 이 맞음: ${TOML} \\(sandbox_mode=workspace-write, network_access=True\\)$`));
    const old = run(shell, without("python3.12"), { "codex mcp list": {} });
    has(old.ok, new RegExp(`^Codex 가 설정 파일을 읽음: ${TOML} \\(sandbox_mode = "workspace-write", network_access = true\\) \\(\`codex mcp list\`, 종료 0\\)$`));
    has(run(shell, without("python3.12"), { "codex mcp list": { out: "Error: bad TOML\n", code: 1 } }).no, /^Codex 설정 파일의 TOML\(.*\): 미확인\. `codex mcp list` 종료 1, 오류: Error: bad TOML/);
    // codex 가 새 셸의 PATH 에 없으면 새 터미널에서 되는 것으로 적지 않음(같은 글이 codex 는 새 셸에 없다고 하면서 이것만 된다고 했다)
    const fresh = [kit.bin(without("python3.12", "codex"), GOOD)], codex = kit.bin(["codex"], { ...GOOD, "codex mcp list": {} }), line = /^Codex 가 설정 파일을 읽음: /;
    const now = kit.check(shell, { fresh, now: [os("Linux"), codex], env });
    has(now.if, /^Codex 가 설정 파일을 읽음: .* \(`codex mcp list`, 종료 0\)\. 새 터미널에서 명령을 찾지 못하면 칠 명령: /);
    has(now.if, /^codex 0\.179\.0 /);
    hasNot(now.ok, /[Cc]odex (?:가|0|샌드박스)/);
    const cargo = join(kit.home, ".cargo", "bin");
    mkdirSync(cargo, { recursive: true });
    copyFileSync(join(codex, "codex"), join(cargo, "codex"));
    const off = kit.check(shell, { fresh, now: [os("Linux")], env });
    rmSync(join(kit.home, ".cargo"), { recursive: true });
    has(off.no, /^Codex 가 설정 파일을 읽음: .*깔려 있으나 PATH 에 없어 전체 경로 .*\/\.cargo\/bin\/codex 로만 됨/);
    hasNot([...off.ok, ...off.if], line);
    const none = run(shell, without("python3.12", "python3", "codex"));
    has(none.note, /^Codex 설정 파일의 TOML: 미확인\(.*Python 3\.11 이상도 codex 도 찾지 못함$/);
    // Rocky 8 은 platform-python 으로 읽고, 그것도 없으면 안 되는 것이 아니라 미확인임
    has(none.note, existsSync("/usr/libexec/platform-python") ? /^Claude Code 의 sandbox 설정은 이 확인 때 null / : /^Claude Code 의 sandbox 설정: 미확인\. 파일은 있으나 읽을 Python 을 찾지 못함: /);
    hasNot(none.no, /설정/);
    // [마지막 답] 이 센 줄 수
    const lines = none.text.split("\n"), sent = lines.slice(1, lines.indexOf("[보낼 글 끝]"));
    assert.ok(none.text.includes(` 까지 ${sent.length}줄(빈 줄 포함)을 `) && none.text.includes(` 로 시작하는 줄부터 "${sent.at(-1)}" 까지`), none.text);
    // 켜져 있으면 확인하는 법까지 냄. bwrap 시험으로 알 수 있다고 안내한 세션이 있었다
    const how = /^Claude Code 샌드박스의 격리를 확인하는 법: .*Claude Code 를 새로 띄워.*`touch ~\/sandbox-probe`.*터미널에서 치는 `bwrap` 이나 `codex sandbox` 로는 알 수 없음$/;
    const json = (value) => run(shell, ALL, { "python3 -c import json*": { out: `sandbox=${value}\n` } }).note;
    const on = json('{"enabled": true}');
    has(on, /이 확인 때 \{"enabled": true\} .*실제로 격리되는지는 미확인$/);
    has(on, how);
    for (const off of ["null", '{"enabled": false}']) hasNot(json(off), how);
  });
}

// 전체를 여섯 번 돌리면 느려, 안내를 고르는 함수만 떼어 돌림
test("userns 가 막혔으면 모자란 커널 값을 모두 고치는 한 명령을 적고, AppArmor 도 막으면 그 단계를 더함", { skip: WIN && "Linux 의 커널 값만 봄" }, () => {
  const proc = join(kit.root, "proc-sys"), code = /\nvalue\(\) [\s\S]*?\ncheck_userns\(\) \{[\s\S]*?\n\}\n/.exec(read("setup-check.sh"))[0].replaceAll("/proc/sys/", `${proc}/`);
  assert.ok(code.includes(`${proc}/`));
  const step = (names) => `\`bash "${join(realpathSync(HERE), "configure.sh")}" ${names}\``;
  for (const [max, clone, restrict, want] of [[0, 0, 0, step("userns")], [100, 1, 0, step("userns")], [63922, 0, null, step("userns")], [0, 1, 1, step("userns bwrap-profile")], [63922, 1, 1, step("bwrap-profile")], [63922, null, null, "없음(커널 값은 막고 있지 않음. 컨테이너나 바깥 샌드박스 안인지 관리자에게 물음)"]]) {
    rmSync(proc, { recursive: true, force: true });
    for (const [key, value] of [["user/max_user_namespaces", max], ["kernel/unprivileged_userns_clone", clone], ["kernel/apparmor_restrict_unprivileged_userns", restrict]]) if (value !== null) { mkdirSync(join(proc, key, ".."), { recursive: true }); writeFileSync(join(proc, key), `${value}\n`); }
    const r = spawnSync("bash", ["--noprofile", "--norc", "-c", `ask() { CODE=1; }; nested() { return 1; }; see() { printf '%s' "$6"; }\n${code}\ncheck_userns`, join(HERE, "setup-check.sh")], { encoding: "utf8" });
    assert.deepEqual([r.stdout, r.stderr], [want, ""], `max ${max}, clone ${clone}, apparmor ${restrict}`);
  }
});

test("샌드박스 안인지는 /proc 의 글로 가림", { skip: WIN && "Linux 의 /proc 을 읽는 awk 만 봄" }, () => {
  const program = /awk '([^']+)' \/proc\/self\/status \/proc\/self\/uid_map/.exec(read("setup-check.sh"))[1], dir = join(kit.root, "proc");
  mkdirSync(dir);
  const seen = (nnp, map) => {
    writeFileSync(join(dir, "status"), `Name:\tawk\nNoNewPrivs:\t${nnp}\nSeccomp:\t0\n`);
    writeFileSync(join(dir, "uid_map"), map);
    return spawnSync("awk", [program, join(dir, "status"), join(dir, "uid_map")], { encoding: "utf8" }).stdout.trim();
  };
  assert.equal(seen(0, "         0          0 4294967295\n"), "0 0", "호스트와 root 로 띄운 컨테이너");
  assert.equal(seen(1, "      1001          0          1\n"), "1 1", "bubblewrap 0.4.0 안(Rocky 8.10 에서 잼)");
  assert.equal(seen(1, "         0       1001          1\n         1     100000      65536\n"), "1 0", "권한을 못 늘리게 한 rootless 컨테이너");
});

test("config.toml 을 진짜 Python 으로 읽어, 틀린 TOML 은 오류를 적음", { skip: WIN && "bash 쪽만 봄" }, (t) => {
  const python = findPython("import tomllib", "3.11 이상(tomllib)");
  if (!needPython(t, python)) return;
  const dir = join(kit.root, "real python");
  mkdirSync(dir);
  // 이름만 바꾼 것이 제 설치 폴더를 잃지 않게 절대 경로로 감쌈
  const real = spawnSync(python.bin, ["-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).stdout.trim();
  for (const n of ["python3", "python3.11"]) writeFileSync(join(dir, n), `#!/bin/sh\nexec "${real}" "$@"\n`, { mode: 0o755 });
  const seen = () => kit.check("bash", { fresh: [kit.bin(without("python3", "python3.12"), GOOD), dir], now: [os("Linux")], env });
  has(seen().ok, /TOML 이 맞음: .* \(sandbox_mode=workspace-write, network_access=True\)$/);
  writeFileSync(TOML, "sandbox_mode = \n");
  writeFileSync(JSON_FILE, "{,}");
  const bad = seen();
  has(bad.no, /^Codex 설정 파일의 TOML 이 틀림: .*오류: tomllib\.TOMLDecodeError/);
  has(bad.no, /^Claude Code 의 sandbox 설정: .*settings\.json 의 글이 틀려 읽지 못함\(오류: json\.decoder\.JSONDecodeError: /);
});

test("SKILL.md 7단계는 같은 한 줄을 다시 돌리고 보낼 글을 그대로 보내게 하며, 스크립트의 꼴이 맞음", () => {
  assert.equal(read("setup-check.ps1").codePointAt(0), 0xfeff);
  assert.doesNotMatch(read("setup-check.sh"), /\r|\btimeout /);
  const skill = readFileSync(join(HERE, "..", "SKILL.md"), "utf8").replace(/\r\n/g, "\n"), part = skill.slice(skill.indexOf("## 7. 검증"), skill.indexOf("## 8. "));
  assert.match(part, /뒤의 물음에도 아래 한 줄을 그때 다시 돌린다/);
  assert.match(part, /^bash "<S>\/scripts\/setup-check\.sh"$/m);
  assert.match(part, /powershell\.exe -NoProfile -ExecutionPolicy Bypass -File "<S>\/scripts\/setup-check\.ps1"$/m);
  assert.match(part, /`\[보낼 글\]` 과 `\[보낼 글 끝\]` 사이를 글자 그대로/);
});
