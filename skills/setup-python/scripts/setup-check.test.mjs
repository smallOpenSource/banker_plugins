// setup-check.sh 와 setup-check.ps1 을 가짜 도구로 돌려, 설치 뒤의 python3 을 잰 대로만 적는지 본다. 내려받지 않는다.
// 실행: node --test skills/setup-python/scripts/setup-check.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { has, hasNot, Kit, lacks, PS, RUNNERS, WIN } from "../../../scripts/test-fixtures/setup-check-kit.mjs";
import { pwshEnv } from "../../../scripts/test-fixtures/pwsh-env.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const SKILL = readFileSync(join(HERE, "..", "SKILL.md"), "utf8").replace(/\r\n/g, "\n");
const kit = new Kit(HERE);
after(() => kit.close());
const TOOLS = { "pipx --version": { out: "1.22.0\n" }, "uv --version": { out: "uv 0.14.0 (x86_64-unknown-linux-gnu)\n" } };
/** 판을 붙여 부르는 python 3.11 */
const versioned = (shell) => shell === "powershell" ? { name: "py", call: "py -3.11 --version" } : { name: "python3.11", call: "python3.11 --version" };
/** python 3.11 과 pipx, uv 가 있고 python3 이 answer 대로 답하는 폴더. answer 가 없으면 python3 도 없음 */
function bin(shell, answer) {
  const { name, call } = versioned(shell);
  return kit.bin([name, "pipx", "uv", ...(answer ? ["python3"] : [])], { ...TOOLS, [call]: { out: "Python 3.11.13\n" }, ...(answer && { "python3 --version": answer }) });
}

for (const shell of RUNNERS.filter((r) => r !== "powershell")) test(`${shell}: uv 로 깔았어도 brew 로 깔지 않은 까닭을 알아 둘 것에 적음`, lacks(shell), () => {
  has(kit.check(shell, { fresh: [bin(shell)], env: { XDG_CACHE_HOME: kit.noBottle("python@3.11") } }).note, /^python@3\.11 를 brew 로 깔지 않음\(.*\)\. 까닭: .*2개를 소스로 빌드해야 함\(종료 3\)\. 소스로 깔 명령: `bash "[^"]+brew-bottle\.sh" --build \S+`$/);
});

for (const shell of RUNNERS) {
  test(`${shell}: 설치 뒤의 python3 을 판과 자리로 적음`, lacks(shell), () => {
    const dir = bin(shell, { out: "Python 3.11.13\n" }), out = kit.check(shell, { fresh: [dir] });
    has(out.ok, /^설치 뒤 python3: Python 3\.11\.13, 자리 \S*python3\S* \(`python3 --version`, 종료 0\)$/);
    has(out.ok, new RegExp(`^Python 3\\.11\\.13 \\(\`${versioned(shell).call}\`, 종료 0\\)$`));
    has(out.ok, /^pipx 1\.22\.0 \(/);
    has(out.ok, /^uv 0\.14\.0 \(/);
    assert.deepEqual([out.if, out.no], [[], []]);
    hasNot(out.ok, /3\.1[23]/); // 깔리지 않은 판은 말하지 않음
  });

  test(`${shell}: python3 이 없으면 없다고, 이 세션에만 있으면 새 터미널에는 없다고 적음`, lacks(shell), () => {
    const dir = bin(shell), none = kit.check(shell, { fresh: [dir] });
    has(none.note, /^설치 뒤 python3: 없음$/);
    assert.deepEqual(none.no, []);
    const now = kit.check(shell, { fresh: [dir], now: [kit.bin(["python3"], { "python3 --version": { out: "Python 3.13.2\n" } })] });
    has(now.note, /^설치 뒤 python3: 새 터미널에는 없음\. Python 3\.13\.2 는 이 세션에서만 찾음\(/);
    hasNot([...now.ok, ...now.if], /python3:/);
  });

  test(`${shell}: 판을 내지 않는 python3 을 된다고 적지 않고 나머지를 끝까지 잼`, lacks(shell), () => {
    const out = kit.check(shell, { fresh: [bin(shell, { out: "Python \n", code: 49 })] });
    has(out.no, /^설치 뒤 python3: 실행되지 않음\(.*종료 49/);
    hasNot(out.ok, /python3:/);
    has(out.ok, /^uv 0\.14\.0/);
  });

  test(`${shell}: 3.6 만 있으면 3.11 이상이 없다고 적음`, lacks(shell), () => {
    const out = kit.check(shell, { fresh: [kit.bin(["python3"], { "python3 --version": { out: "Python 3.6.8\n" } })] });
    has(out.ok, /^설치 뒤 python3: Python 3\.6\.8, /);
    has(out.no, /^Python 3\.11 이상: 되는 것을 찾지 못함\. 칠 명령: /);
    has(out.no, /^pipx: 명령을 찾지 못함/);
    const good = kit.check(shell, { fresh: [kit.bin(["python3"], { "python3 --version": { out: "Python 3.12.3\n" } })] });
    hasNot(good.no, /^Python 3\.11 이상/); // Ubuntu 24.04 처럼 python3 하나로 충분함
  });
}

// 설치 전에는 pip 이 없어 설정을 읽지 못했는데, 마지막 답이 "사내 미러 설정은 발견되지 않아" 라고 적었다
for (const shell of RUNNERS) test(`${shell}: 설치 뒤의 pip 색인 설정을 다시 읽어, 있음과 없음과 읽지 못함을 나눠 적고 주소의 비밀은 내지 않음`, lacks(shell), () => {
  const seen = (answer) => kit.check(shell, { fresh: [bin(shell), ...(answer ? [kit.bin(["pip"], { "pip config list": answer })] : [])] });
  has(seen().note, /^설치 뒤 pip 설정: 읽지 못함\(종료 \d+\)\. 사내 미러를 정해 두었는지 알 수 없음$/);
  has(seen({ out: "global.timeout='60'\n" }).note, /^설치 뒤 pip 설정: index-url 없음\(정해 둔 미러 없음\) \(`pip config list`, 종료 0\)$/);
  const set = seen({ out: "global.index-url='https://kim:s3cret/x@pypi.corp.example:8443/t0ken/simple?k=t0ken'\nglobal.extra-index-url='https://t0ken@b.example/simple'\nglobal.timeout='60'\n" });
  has(set.note, /^설치 뒤 pip 설정: 색인을 따로 정함\. global\.index-url\(pypi\.corp\.example:8443\),? global\.extra-index-url\(b\.example\) \(`pip config list`, 종료 0\)$/);
  assert.doesNotMatch(set.text, /s3cret|t0ken|kim/);
});

test("powershell: 스토어 스텁은 없음(스토어 스텁)으로 적고, python 이 스텁이어도 py 로 충분함", { skip: PS ? false : "pwsh 가 없음" }, () => {
  const stub = { out: "Python \n", code: 49 }, made = kit.bin(["python", "python3"], { "python --version": stub, "python3 --version": stub });
  const dir = join(kit.root, "WindowsApps");
  // 가짜 도구는 제 폴더의 표를 절대 경로로 부르므로, 실행 파일만 옮김
  mkdirSync(dir);
  for (const n of ["python", "python3"]) renameSync(join(made, WIN ? `${n}.cmd` : n), join(dir, WIN ? `${n}.cmd` : n));
  const out = kit.check("powershell", { fresh: [bin("powershell"), dir] });
  has(out.note, /^설치 뒤 python3: 없음\(스토어 스텁 .*python3\S*, 종료 49\)\. `py -3\.11` 로 부름\. 별칭을 꺼도 python\.org 설치본에는 python3\.exe 가 없어 `python3` 명령은 생기지 않음$/);
  has(out.note, /^python: 없음\(스토어 스텁 .*앱 실행 별칭에서 끔$/);
  assert.deepEqual(out.no, []);
});

/** 0절(PowerShell 은 0절이 부르는 detect.ps1)에서 설치 전 python3 을 찍는 줄. 셸마다 하나 */
const before = (fence) => {
  const part = SKILL.slice(SKILL.indexOf("## 0. 감지"), SKILL.indexOf("### 네트워크 확인"));
  const text = fence === "powershell" ? readFileSync(join(HERE, "detect.ps1"), "utf8").replace(/\r\n/g, "\n") : new RegExp(`\`\`\`${fence}\\n([\\s\\S]*?)\`\`\``).exec(part)[1];
  const block = text.split("\n"), at = block.findIndex((l) => l.includes("설치 전 python3:"));
  return block.slice(at - 1, at + 1).join("\n");
};
const SAID = "답에 그대로 옮길 줄: 설치 전 python3: ";
test("0절의 bash 줄은 설치 전 python3 을 있는 대로 한 줄로 냄", { skip: WIN ? "bash 가 없는 Windows 가 있음" : false }, () => {
  for (const [answer, want] of [[null, /^없음\n$/], [{ out: "Python 3.6.8\n" }, /^Python 3\.6\.8, \S+\/python3\n$/], [{ out: "Python \n", code: 49 }, /^없음\(자리는 있으나 실행되지 않음: \S+\/python3\. [^\n]*스토어 스텁\)\n$/]]) {
    const dir = answer ? kit.bin(["python3"], { "python3 --version": answer }) : join(kit.root, "work");
    // 표준 입력이 소켓이면 bash 가 원격 셸로 보고 ~/.bashrc 를 읽어 PATH 가 바뀜
    const r = spawnSync("/bin/bash", ["-c", before("bash")], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { PATH: `${dir}:${join(kit.root, "core")}` } });
    assert.ok(r.stdout.startsWith(SAID), r.stdout + r.stderr);
    assert.match(r.stdout.slice(SAID.length), want);
  }
});
test("0절의 PowerShell 줄은 설치 전 python3 을 있는 대로 한 줄로 냄", { skip: PS ? false : "pwsh 가 없음" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "banker-py-before-")), { home, env } = pwshEnv();
  try {
    const file = join(dir, "t.ps1"), sep = WIN ? "\\" : "/";
    for (const [source, code, says, want] of [["", 0, "", "없음"], [`C:${sep}Python311${sep}python3.exe`, 0, "Python 3.11.9", `Python 3.11.9, C:${sep}Python311${sep}python3.exe`], ["C:\\Users\\a\\WindowsApps\\python3.exe", 9009, "Python was not found", "없음(스토어 스텁 C:\\Users\\a\\WindowsApps\\python3.exe)"], ["C:\\b\\python3.exe", 5, "x", "실행되지 않음(종료 5, C:\\b\\python3.exe)"]]) {
      const fake = `function Get-Command { ${source ? `[pscustomobject]@{ Source = '${source}' }` : ""} }\nfunction cmd { $global:LASTEXITCODE = ${code}; '${says}' }`;
      writeFileSync(file, `\ufeff[Console]::OutputEncoding = [Text.Encoding]::UTF8\n${fake}\n${before("powershell")}\n`);
      const r = spawnSync(PS, ["-NoProfile", "-NonInteractive", ...(WIN ? ["-ExecutionPolicy", "Bypass"] : []), "-File", file], { encoding: "utf8", env });
      assert.equal(r.stdout.trim(), SAID + want, r.stderr);
    }
  } finally { for (const d of [dir, home]) rmSync(d, { recursive: true, force: true }); }
});

test("SKILL.md 의 검증 절은 스크립트 한 줄을 설치 뒤에 돌리게 하고, 판과 자리가 같을 때만 바꾸지 않았다고 적게 함", () => {
  const part = SKILL.slice(SKILL.indexOf("## 검증"), SKILL.indexOf("## 함정"));
  assert.equal(readFileSync(join(HERE, "setup-check.ps1"), "utf8").codePointAt(0), 0xfeff);
  assert.match(part, /^bash "<S>\/scripts\/setup-check\.sh"$/m);
  assert.match(part, /powershell\.exe -NoProfile -ExecutionPolicy Bypass -File "<S>\/scripts\/setup-check\.ps1"$/m);
  assert.match(part, /다른 스킬의 명령과 한 덩어리로 묶어 설치했어도/);
  assert.match(part, /`설치 전 python3:` 줄[^\n]*`설치 뒤 python3:` 줄[^\n]*두 줄의 판과 자리가 같을 때만/);
});
