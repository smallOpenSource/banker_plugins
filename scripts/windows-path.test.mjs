// docs-setup(windows-setup.mjs)과 setup-java(SKILL.md)가 사용자 PATH 에 더하는 PowerShell 블록을 그대로 돌린다.
// 실행: node --test scripts/windows-path.test.mjs
// Windows 는 5.1 로 임시 레지스트리 키에, 다른 OS 는 pwsh 로 레지스트리를 흉내 낸 객체에 쓴다. 진짜 사용자 PATH 와 JAVA_HOME 은 건드리지 않는다.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ADD_PATH } from "../skills/docs-setup/scripts/windows-setup.mjs";
import { pwshEnv } from "./test-fixtures/pwsh-env.mjs";

const WIN = process.platform === "win32";
const PS = WIN ? join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
  : (process.env.PATH ?? "").split(delimiter).map((d) => join(d, "pwsh")).find(existsSync);
const root = mkdtempSync(join(tmpdir(), "banker-win-path-"));
const { home, env } = pwshEnv();
after(() => { for (const d of [root, home]) rmSync(d, { recursive: true, force: true }); });

const SEAT = "[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)";
const MACHINE = "[Environment]::GetEnvironmentVariable('Path', 'Machine')";
const SETS = /^ *\[Environment\]::SetEnvironmentVariable\([^\n]*$/gm;
const ADMIN_SEAT = "[Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment', $true)";
/** SKILL.md 에서 레지스트리의 그 자리에 쓰는 & { } 하나 */
function blockWith(skill, seat) {
  const text = readFileSync(fileURLToPath(new URL(`../skills/${skill}/SKILL.md`, import.meta.url)), "utf8").replace(/\r\n/g, "\n");
  const block = [...text.matchAll(/^& \{[^\n]*\n[\s\S]*?^\}$/gm)].map((m) => m[0]).find((b) => b.includes(seat));
  assert.ok(block, `${skill}: ${seat} 에 쓰는 블록이 있어야 함`);
  return block;
}
const userJavaHome = (block) => block.replaceAll("[Environment]::GetEnvironmentVariable('JAVA_HOME', 'User')", "$global:userJh").replace(/\[Environment\]::SetEnvironmentVariable\('JAVA_HOME', (\$\w+), 'User'\)/, (_, v) => `$global:userJh = ${v}`);
/** 사용자 PATH 에 쓰는 블록. 시스템 PATH 를 machine 으로 바꾸고, 사용자 JAVA_HOME 은 $global:userJh 에서 읽고 씀(docs-setup 의 쓰는 줄은 뺌) */
function writer(skill, machine) {
  const block = skill === "docs-setup" ? ADD_PATH : blockWith(skill, SEAT);
  assert.ok(block.includes(MACHINE) && block.match(SETS)?.length === 1, `${skill}: 시험이 바꿔 끼울 자리가 달라짐`);
  return userJavaHome(block.replace(MACHINE, () => quote(machine))).replace(SETS, "");
}
const KEY = `Software\\banker-test-${process.pid}`;
const FAKE = `$fake = [pscustomobject]@{ v = $null; kind = '' }
$fake | Add-Member ScriptMethod GetValue { param($n, $d, $o) if ($null -eq $this.v) { $d } else { $this.v } }
$fake | Add-Member ScriptMethod SetValue { param($n, $x, $k) $this.v = $x; $this.kind = $k }
$fake | Add-Member ScriptMethod Close { }`;
const REAL = `$fake = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('${KEY}')`;
const quote = (s) => `'${s.replaceAll("'", "''")}'`;
/** seat 의 PATH 가 start 일 때 블록을 두 번 돌린 뒤의 { path, kind, said } */
function twice(source, seat, programs, start) {
  const block = source.replace(seat, () => WIN ? `[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('${KEY}', $true)` : "$fake");
  const script = [
    "$ErrorActionPreference = 'Stop'", `$env:ProgramFiles = ${quote(programs)}`, "$env:BANKER_T = 'C:\\풀린 자리'; $global:userJh = 'C:\\옛 jdk'", WIN ? REAL : FAKE,
    start === null ? "" : `$fake.SetValue('Path', ${quote(start)}, 'ExpandString')`,
    `$said = @(${block}\n${block})`,
    "$kind = if ($fake -is [Microsoft.Win32.RegistryKey]) { [string]$fake.GetValueKind('Path') } else { $fake.kind }",
    "$path = $fake.GetValue('Path', '', 'DoNotExpandEnvironmentNames')",
    WIN ? `$fake.Close(); [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKey('${KEY}')` : "",
    `[IO.File]::WriteAllText(${quote(join(root, "out.json"))}, (@{ path = $path; kind = $kind; said = $said } | ConvertTo-Json))`,
  ].join("\n");
  const file = join(root, "t.ps1");
  writeFileSync(file, `\ufeff${script}`); // 5.1 은 BOM 이 없으면 한글을 ANSI 로 읽는다
  const r = spawnSync(PS, ["-NoProfile", "-NonInteractive", ...(WIN ? ["-ExecutionPolicy", "Bypass"] : []), "-File", file], { encoding: "utf8", env });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return JSON.parse(readFileSync(join(root, "out.json"), "utf8"));
}
const CASES = {
  "docs-setup": { made: ["Graphviz", "bin"], exe: "dot.exe", join: (old, dir) => `${old};${dir}`, said: () => ["ADDED 0", "HAVE 0"] },
  "setup-java": { made: ["Microsoft", "jdk-21.0.1-hotspot", "bin"], exe: "java.exe", join: (old, dir) => `${dir};${old}`, said: (dir) => { const jdk = dir.slice(0, -4), say = "답에 그대로 옮길 줄: "; return [`${say}이번에 사용자 PATH 에 더함: ${dir}`, `${say}사용자 JAVA_HOME: C:\\옛 jdk 에서 ${jdk} 로 바꿈. 되돌리는 명령: [Environment]::SetEnvironmentVariable('JAVA_HOME', 'C:\\옛 jdk', 'User')`, `${say}이 명령 전에 이미 PATH 에 있음: ${dir}`, `${say}사용자 JAVA_HOME: 이 명령 전에 이미 ${jdk} 이라 그대로 둠`]; } },
};
for (const [skill, c] of Object.entries(CASES)) {
  test(`${skill}: 사용자 PATH 의 있던 값을 그대로 두고 한 번만 더함`, { skip: PS ? false : "pwsh 가 없음" }, () => {
    const programs = join(root, skill);
    mkdirSync(join(programs, ...c.made), { recursive: true });
    writeFileSync(join(programs, ...c.made, c.exe), "");
    const dir = `${WIN ? join(programs, ...c.made.slice(0, -1)) : [programs, ...c.made.slice(0, -1)].join(skill === "docs-setup" ? "\\" : "/")}\\bin`;
    env.BANKER_DIRS = dir;
    const old = "%BANKER_T%\\bin;C:\\내 도구";
    const add = (user, machine = "C:\\Windows") => twice(writer(skill, machine), SEAT, programs, user);
    const got = add(old);
    assert.deepEqual([got.path, got.kind], [c.join(old, dir), "ExpandString"], "%...% 를 풀지 않음");
    assert.deepEqual(got.said, c.said(dir));
    assert.equal(add(`${old};`).path, c.join(old, dir), "끝의 ; 가 겹치지 않음");
    assert.equal(add(null).path, dir, "사용자 PATH 가 없던 PC");
    assert.equal(add(old, `C:\\Windows;${dir}\\`).path, old, "시스템 PATH 에 있으면 더하지 않음");
  });
}
test("setup-java: JDK 폴더가 없으면 하지 못했다는 줄과 까닭을 냄", { skip: PS ? false : "pwsh 가 없음" }, () => {
  const r = spawnSync(PS, ["-NoProfile", "-NonInteractive", "-Command", `[Console]::OutputEncoding = [Text.Encoding]::UTF8; $env:ProgramFiles = ${quote(join(root, "none"))}\n${writer("setup-java", "")}`], { encoding: "utf8", env });
  assert.match(r.stdout, /^답에 그대로 옮길 줄: 사용자 PATH 와 JAVA_HOME: 끝까지 하지 못함\. 오류: /m, r.stderr);
  assert.doesNotMatch(r.stdout, /더함|바꿈|정함/);
});
test("setup-java: JAVA_HOME 만 맞추는 줄은 앞의 값과 되돌리는 명령을 찍고, 그 명령으로 되돌아감", { skip: PS ? false : "pwsh 가 없음" }, () => {
  const text = readFileSync(fileURLToPath(new URL("../skills/setup-java/SKILL.md", import.meta.url)), "utf8").replace(/\r\n/g, "\n");
  const block = userJavaHome(text.split("\n## JAVA_HOME 만 맞추기")[1].match(/```powershell\n([\s\S]*?)```/)[1]).replace(/^\$jh = java [^\n]*$/m, "$jh = 'C:\\new jdk'");
  assert.equal(block.match(/\$global:userJh/g).length, 2, "읽고 쓰는 자리 하나씩");
  const go = (before, javac = true) => {
    const file = join(root, "jh.ps1"), out = join(root, "jh.json");
    writeFileSync(file, `\ufeff$ErrorActionPreference = 'Stop'\nfunction Get-Command { ${javac ? "'있음'" : ""} }\n$global:userJh = ${before}\n$said = @(${block})\n$now = $global:userJh\n[IO.File]::WriteAllText(${quote(out)}, (@{ said = $said; now = $now } | ConvertTo-Json))`);
    const r = spawnSync(PS, ["-NoProfile", "-NonInteractive", ...(WIN ? ["-ExecutionPolicy", "Bypass"] : []), "-File", file], { encoding: "utf8", env });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    const { said, now } = JSON.parse(readFileSync(out, "utf8"));
    assert.equal(said.length, 1);
    return [said[0].replace("답에 그대로 옮길 줄: 사용자 JAVA_HOME: ", ""), now];
  };
  // 되돌리는 명령은 이 프로세스의 변수로 돌려 봄. PowerShell 7.5 부터 $null 이나 '' 는 지우지 않고 빈 값을 남김
  const undone = ([said]) => spawnSync(PS, ["-NoProfile", "-NonInteractive", "-Command", `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${said.split("되돌리는 명령: ")[1].replace("'User'", "'Process'")}; (Test-Path Env:JAVA_HOME); $env:JAVA_HOME`], { encoding: "utf8", env: { ...env, JAVA_HOME: "now" } }).stdout.trim().split(/\r?\n/);
  assert.deepEqual(undone(go("'C:\\old'")), ["True", "C:\\old"]);
  assert.deepEqual(undone(go("$null")), ["False"]);
  const undo = (v) => `되돌리는 명령: [Environment]::SetEnvironmentVariable('JAVA_HOME', ${v}, 'User')`;
  assert.deepEqual(go("'C:\\old'"), [`C:\\old 에서 C:\\new jdk 로 바꿈. ${undo("'C:\\old'")}`, "C:\\new jdk"]);
  assert.deepEqual(go("$null"), [`이번에 C:\\new jdk 로 정함(전에는 없음). ${undo("[NullString]::Value")}`, "C:\\new jdk"]);
  assert.deepEqual(go("'C:\\new jdk'"), ["이 명령 전에 이미 C:\\new jdk 이라 그대로 둠", "C:\\new jdk"]);
  assert.deepEqual(go("'C:\\old'", false), ["JDK 가 아니라 적지 않음: C:\\new jdk", "C:\\old"]);
});
test("setup-java: 관리자 명령은 시스템 PATH 의 맨 앞에 JDK 21 을 한 번만 둠", { skip: PS ? false : "pwsh 가 없음" }, () => {
  const programs = join(root, "admin");
  mkdirSync(join(programs, "Microsoft", "jdk-21.0.1-hotspot"), { recursive: true });
  const dir = `${WIN ? join(programs, "Microsoft", "jdk-21.0.1-hotspot") : `${programs}/Microsoft/jdk-21.0.1-hotspot`}\\bin`;
  const put = (start) => twice(blockWith("setup-java", ADMIN_SEAT), ADMIN_SEAT, programs, start);
  const old = "C:\\java8\\bin;%BANKER_T%\\bin";
  const got = put(old);
  assert.deepEqual([got.path, got.kind], [`${dir};${old}`, "ExpandString"], "%...% 를 풀지 않음");
  assert.ok(got.said[0].endsWith(old), "되돌릴 값을 찍음");
  assert.equal(put(`C:\\java8\\bin;${dir}\\;%BANKER_T%\\bin`).path, `${dir};${old}`, "뒤에 있던 것을 앞으로 옮김");
});
const FRESH = {
  "docs-setup": ["python --version", "java -version", "dot -V", "plantuml -version"],
};
// Windows 가 아니면 cmd 를 흉내 내, 부른 명령을 그대로 찍고 준 종료 코드를 남긴다.
const fakeCmd = (code) => `function cmd { $global:LASTEXITCODE = ${code}; "불림: $($args[1])" }`;
function freshRun(skill, code) {
  const file = join(root, "fresh.ps1"), out = join(root, "fresh.json");
  writeFileSync(file, ["\ufeff$ErrorActionPreference = 'Stop'", WIN ? "" : fakeCmd(code), "$path = $env:Path; $here = (Get-Location).Path",
    `$said = @(${blockWith(skill, "새 터미널에서 ${c}")})`, "$back = ($env:Path -eq $path) -and ((Get-Location).Path -eq $here)",
    `[IO.File]::WriteAllText(${quote(out)}, (@{ said = $said; back = $back } | ConvertTo-Json))`].join("\n"));
  const r = spawnSync(PS, ["-NoProfile", "-NonInteractive", ...(WIN ? ["-ExecutionPolicy", "Bypass"] : []), "-File", file], { encoding: "utf8", env });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return JSON.parse(readFileSync(out, "utf8"));
}
for (const [skill, commands] of Object.entries(FRESH)) {
  test(`${skill}: 새 터미널 확인은 명령마다 종료 코드를 찍고 PATH 와 자리를 되돌림`, { skip: PS ? false : "pwsh 가 없음" }, () => {
    for (const code of WIN ? [null] : [3, 0]) {
      const { said, back } = freshRun(skill, code);
      assert.equal(back, true, "PATH 와 자리를 되돌림");
      if (WIN) said.forEach((line, i) => assert.match(line, new RegExp(`^새 터미널에서 ${commands[i]}: 종료 -?\\d+, `)));
      else assert.deepEqual(said, commands.map((c) => `새 터미널에서 ${c}: 종료 ${code}, 불림: ${c} 2>&1`));
      assert.equal(said.length, commands.length);
    }
  });
}
