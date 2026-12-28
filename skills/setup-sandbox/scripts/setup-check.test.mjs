// setup-check.sh 와 setup-check.ps1 을 가짜 도구로 돌려, 돌지 못한 확인을 "없음" 이 아니라 "미확인" 으로 적는지 본다. 내려받지 않는다.
// 실행: node --test skills/setup-sandbox/scripts/setup-check.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { findPython, needPython } from "../../../scripts/test-fixtures/find-python.mjs";
import { has, hasNot, Kit, PS, RUNNERS, WIN } from "../../../scripts/test-fixtures/setup-check-kit.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const read = (f) => readFileSync(join(HERE, f), "utf8");
const kit = new Kit(HERE);
after(() => kit.close());

const CODEX = join(kit.root, "코덱스"), CLAUDE = join(kit.root, "클로드"), TOML = join(CODEX, "config.toml"), JSON_FILE = join(CLAUDE, "settings.json");
for (const d of [CODEX, CLAUDE]) mkdirSync(d);
writeFileSync(TOML, 'sandbox_mode = "workspace-write"\n');
writeFileSync(JSON_FILE, "{}");
const env = { CODEX_HOME: CODEX, CLAUDE_CONFIG_DIR: CLAUDE };
const NESTED = { out: "sandbox-exec: sandbox_apply: Operation not permitted\n", code: 71 };
const GOOD = {
  "cargo --version": { out: "cargo 1.101.0 (6b5fa4792 2026-12-16)\n" }, "rustc --version": { out: "rustc 1.101.0 (4fe83d837 2026-12-22)\n" },
  "git config --global --get-all safe.directory": { out: "*\n" }, "codex --version": { out: "codex-cli 0.179.0\n" }, "codex sandbox *": { out: "sandbox-ok\n" },
  "bwrap --version": { out: "bubblewrap 0.4.0\n" }, "bwrap --unshare-user *": {}, "socat -V": { out: "socat by Gerhard Rieger\nsocat version 1.8.1.3 on 2026\n" },
  "sandbox-exec *": {}, "python3 -c import json*": { out: "sandbox=null\n" }, "python3.12 -c import tomllib": {}, "python3.12 *": { out: "sandbox_mode=workspace-write, network_access=True\n" },
};
const ALL = ["cargo", "rustc", "git", "codex", "bwrap", "socat", "sandbox-exec", "python3", "python3.12"];
const without = (...gone) => ALL.filter((n) => !gone.includes(n));
const os = (name) => kit.bin(["uname"], { "uname *": { out: `${name}\n` } });
const run = (shell, names, answers = {}, system = "Linux") => kit.check(shell, { fresh: [kit.bin(names, { ...GOOD, ...answers })], now: shell === "powershell" ? [] : [os(system)], env });

for (const shell of RUNNERS) {
  test(`${shell}: 되는 것은 판과 돌린 명령을 적음`, () => {
    const out = run(shell, ALL);
    has(out.ok, /^cargo 1\.101\.0 \(`cargo --version`, 종료 0\)$/);
    has(out.ok, /^rustc 1\.101\.0 \(/);
    has(out.ok, /^git safe\.directory \* \(`git config --global --get-all safe\.directory`, 종료 0\)$/);
    has(out.ok, /^codex 0\.179\.0 \(/);
    has(out.ok, /^Codex 샌드박스 안에서 명령을 돌려 봄 \(`codex sandbox -- .*echo sandbox-ok`, 종료 0\)$/);
    assert.deepEqual([out.if, out.no], [[], []]);
  });

  test(`${shell}: 끝까지 돌지 못한 확인은 미확인, 찾아보고 없는 것만 찾지 못함으로 적음`, () => {
    const out = run(shell, without("rustc", "codex"), { "cargo --version": { hang: true } });
    has(out.no, /^cargo: 미확인\. `cargo --version` \d+초 안에 끝나지 않아 멈춤.*다시 볼 명령: `cargo --version`$/);
    has(out.no, /^rustc: 명령을 찾지 못함\. 칠 명령: `/);
    has(out.note, /^codex 명령을 .*PATH 에서 찾지 못함\. Codex 샌드박스는 돌려 보지 않음$/);
    hasNot(out.ok, /cargo|rustc|[Cc]odex 샌드박스/);
  });

  test(`${shell}: 실패한 것은 종료 코드와 오류를, 빈 safe.directory 는 등록할 명령을 적음`, () => {
    const out = run(shell, ALL, { "codex sandbox *": { out: "error: landlock denied\n", code: 101 }, "git config --global --get-all safe.directory": { code: 1 } });
    has(out.no, /^Codex 샌드박스 안에서 명령을 돌려 봄: `codex sandbox -- .*` 종료 101, 오류: error: landlock denied/);
    has(out.no, /^git safe\.directory: 등록된 것이 없음\(.*종료 1\)\. .*`git config --global --add safe\.directory '\*'`$/);
    has(out.ok, /^codex 0\.179\.0/);
  });
}

if (PS) test("powershell: 샌드박스는 Windows 에 내장이고 Claude Code 는 WSL2 안에서만 된다고 알림", () => {
  const out = run("powershell", ALL);
  has(out.note, /AppContainer\)는 Windows 에 내장돼 있어 따로 깔 것이 없음$/);
  has(out.note, /네이티브 Windows 를 지원하지 않아 WSL2 안에서 설정해야 함$/);
});

for (const shell of RUNNERS.filter((r) => r !== "powershell")) {
  test(`${shell}: Linux 는 bwrap 의 userns 격리와 socat 을 실제로 돌려 봄`, () => {
    const good = run(shell, ALL);
    has(good.ok, /^bubblewrap 0\.4\.0 \(/);
    has(good.ok, /^bwrap 의 userns 격리\(user\.max_user_namespaces=[^)]*\) \(`bwrap --unshare-user --ro-bind \/ \/ true`, 종료 0\)$/);
    has(good.ok, /^socat.* version 1\.8\.1\.3 \(/);
    const bad = run(shell, without("socat"), { "bwrap --unshare-user *": { out: "bwrap: No permissions to create new namespace\n", code: 1 } });
    has(bad.no, /^bwrap 의 userns 격리.*종료 1, 오류: bwrap: No permissions to create new namespace\. 칠 명령: /);
    has(bad.no, /^socat.*: 명령을 찾지 못함\. 칠 명령: `sudo .*socat`$/);
  });

  test(`${shell}: 다른 macOS 샌드박스 안이면 codex 를 없다고 하지 않고 미확인으로, 켜면 막힌다고 적음`, () => {
    const out = run(shell, without("bwrap", "socat"), { "sandbox-exec *": NESTED, "codex sandbox *": NESTED }, "Darwin");
    has(out.ok, /^codex 0\.179\.0/);
    has(out.no, /^Codex 샌드박스\(.*겹쳐 띄우지 못함.*\): 미확인\. `codex sandbox -- echo sandbox-ok` 종료 71, 오류: sandbox-exec: sandbox_apply/);
    has(out.no, /^sandbox-exec\(Seatbelt\) 는 있음\(.*\)\. 격리 실행은: 미확인\. .*종료 71/);
    has(out.note, /이미 다른 macOS 샌드박스 안에서 돎\. .*sandbox 를 켜면 이 세션의 Bash 가 모두 종료 71 로 막힘$/);
    has(out.note, /Seatbelt\)는 macOS 에 내장돼 있어 따로 깔 것이 없음$/);
    assert.doesNotMatch(out.text, /bwrap|socat|timeout/);
    has(run(shell, ALL, {}, "Darwin").ok, /^sandbox-exec\(Seatbelt\), 격리 실행 \(`sandbox-exec /);
  });

  test(`${shell}: 설정 파일은 읽은 대로 적고, 읽을 Python 이 없으면 미확인으로 적음`, () => {
    has(run(shell, ALL).ok, new RegExp(`^Codex 설정 파일의 TOML 이 맞음: ${TOML} \\(sandbox_mode=workspace-write, network_access=True\\)$`));
    const none = run(shell, without("python3.12", "python3"));
    has(none.no, /^Codex 설정 파일의 TOML: 미확인\(.*Python 3\.11 이상을 찾지 못함/);
    has(none.no, /^Claude Code 의 sandbox 설정: 미확인\. .*읽지 못함\(종료 127/);
    has(run(shell, ALL, { "python3 -c import json*": { out: 'sandbox={"enabled": true}\n' } }).note, /이 확인 때 \{"enabled": true\} .*실제로 격리되는지는 미확인$/);
  });
}

test("config.toml 을 진짜 Python 으로 읽어, 틀린 TOML 은 오류를 적음", { skip: WIN && "bash 쪽만 봄" }, (t) => {
  const python = findPython("import tomllib", "3.11 이상(tomllib)");
  if (!needPython(t, python)) return;
  const dir = join(kit.root, "real python");
  mkdirSync(dir);
  // 이름만 바꾼 것이 제 설치 폴더를 잃지 않게 절대 경로로 감쌈
  const real = spawnSync(python.bin, ["-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).stdout.trim();
  for (const n of ["python3", "python3.11"]) writeFileSync(join(dir, n), `#!/bin/sh\nexec "${real}" "$@"\n`, { mode: 0o755 });
  const seen = () => kit.check("bash", { fresh: [kit.bin(without("python3", "python3.12"), GOOD), dir], now: [os("Linux")], env });
  has(seen().ok, /TOML 이 맞음: .* \(sandbox_mode=workspace-write, network_access=None\)$/);
  writeFileSync(TOML, "sandbox_mode = \n");
  writeFileSync(JSON_FILE, "{,}");
  const bad = seen();
  has(bad.no, /^Codex 설정 파일의 TOML 이 틀림: .*오류: tomllib\.TOMLDecodeError/);
  has(bad.no, /^Claude Code 의 sandbox 설정: 미확인\. /);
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
