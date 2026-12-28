// SKILL.md 의 프로필 쓰기(2절)와 확인 블록을 그대로 뽑아 임시 자리에서 돌린다. 내려받지 않고, 진짜 프로필은 건드리지 않는다.
// 실행: node --test skills/setup-pwsh/setup-pwsh.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { pwshEnv } from "../../scripts/test-fixtures/pwsh-env.mjs";

const WIN = process.platform === "win32";
const onPath = (name) => (process.env.PATH ?? "").split(delimiter).map((d) => join(d, name)).find(existsSync);
const PWSH = onPath(WIN ? "pwsh.exe" : "pwsh");
const PS51 = WIN ? join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe") : null;
const root = mkdtempSync(join(tmpdir(), "banker-setup-pwsh-"));
after(() => rmSync(root, { recursive: true, force: true }));
const SKILL = readFileSync(fileURLToPath(new URL("SKILL.md", import.meta.url)), "utf8").replace(/\r\n/g, "\n");
const blocks = (heading) => {
  const section = SKILL.slice(SKILL.indexOf(heading)).split("\n## ").slice(0, 1).join("");
  return [...section.matchAll(/```powershell\n([\s\S]*?)```/g)].map((m) => m[1]);
};
const WRITE = blocks("## 2. `$PROFILE` 작성")[0];
const CHECK = blocks("## 검증")[0].split("\n").filter((l) => /^pwsh .*profile-load-ok/.test(l));
const BOM = "\ufeff";

function run(exe, script, env) {
  const file = join(mkdtempSync(join(root, "s-")), "t.ps1");
  writeFileSync(file, BOM + script);   // 5.1 은 BOM 이 없으면 한글을 ANSI 로 읽는다
  return spawnSync(exe, ["-NoProfile", "-NonInteractive", ...(WIN ? ["-ExecutionPolicy", "Bypass"] : []), "-File", file], { encoding: "utf8", env });
}
// 블록이 보는 $PROFILE 을 임시 폴더의 5.1 자리로 바꿔 돌린다. 쓰는 곳은 그 옆 PowerShell 폴더(pwsh 7 의 자리)여야 한다
function writeTwice(exe) {
  const { home, env } = pwshEnv();
  after(() => rmSync(home, { recursive: true, force: true }));
  const sep = WIN ? "\\" : "/";
  const at = (dir) => [home, "문서 폴더", dir, "Microsoft.PowerShell_profile.ps1"].join(sep);
  const script = `[Console]::OutputEncoding = [Text.Encoding]::UTF8\n$PROFILE = '${at("WindowsPowerShell")}'\n${WRITE}`;
  const target = WIN ? at("PowerShell") : at("WindowsPowerShell");   // 백슬래시 경로는 Windows 에만 있다
  const first = run(exe, script, env);
  assert.equal(first.status, 0, first.stderr);
  assert.equal(first.stderr.trim(), "");
  assert.ok(existsSync(target), `${target} 이 없음`);
  const once = readFileSync(target);
  const second = run(exe, script, env);
  assert.equal(second.status, 0);
  assert.deepEqual(readFileSync(target), once);
  assert.equal(first.stdout.trim(), `답에 그대로 옮길 줄: ${target}: 이번에 PATH 를 정하는 블록을 더함. 되돌리려면 그 파일에서 BANKER_PWSH_BEGIN 줄부터 BANKER_PWSH_END 줄까지 지움`);
  assert.equal(second.stdout.trim(), `답에 그대로 옮길 줄: ${target}: 이 명령 전에 이미 BANKER_PWSH 블록이 있어 바꾸지 않음`);
  writeFileSync(target, "");
  chmodSync(target, 0o444);   // Windows 에서는 읽기 전용이 됨
  if (WIN || process.getuid() !== 0) assert.match(run(exe, script, env).stdout, /: 블록을 쓰지 못함\. 오류: /);
  chmodSync(target, 0o644);   // 읽기 전용이면 Windows 에서 지워지지 않음
  assert.ok(once.includes("# BANKER_PWSH_BEGIN") && once.includes("# BANKER_PWSH_END"));
  assert.notEqual(once.subarray(0, 3).toString("hex"), "efbbbf");
  if (WIN) assert.ok(!existsSync(at("WindowsPowerShell")), "5.1 의 프로필에 쓰면 안 됨");
}

// 진짜 전역 설정 대신 GIT_CONFIG_GLOBAL 의 임시 파일에 쓴다
const AUTOCRLF = blocks("## 1. winget 설치").find((b) => b.includes("core.autocrlf"));
for (const [name, exe] of [["pwsh 7", PWSH], ["Windows PowerShell 5.1", PS51]]) test(`core.autocrlf 는 앞의 값과 되돌리는 명령을 찍고, 그 명령으로 되돌아간다(${name})`, { skip: exe ? false : `${name} 이 없음` }, () => {
  const { home, env: base } = pwshEnv();
  after(() => rmSync(home, { recursive: true, force: true }));
  const file = join(home, "gitconfig"), env = { ...base, GIT_CONFIG_GLOBAL: file };
  const ps = (code, more = {}) => run(exe, `[Console]::OutputEncoding = [Text.Encoding]::UTF8\n${code}`, { ...env, ...more });
  const go = (more) => { const r = ps(AUTOCRLF, more); assert.equal(r.stderr.trim(), "", r.stdout); return /^답에 그대로 옮길 줄: git core\.autocrlf\(전역\): ([^\r\n]*)\r?\n$/.exec(r.stdout)?.[1] ?? assert.fail(r.stdout); };
  const now = () => spawnSync("git", ["config", "--global", "--get", "core.autocrlf"], { encoding: "utf8", env }).stdout.trim();
  for (const [before, want] of [["", /^이번에 input 으로 정함\(전에는 없음\)/], ["[core]\n\tautocrlf = true\n", /^true 에서 input 으로 바꿈/]]) {
    writeFileSync(file, before);
    const was = now(), said = go();
    assert.match(said, want);
    assert.equal(now(), "input");
    assert.equal(go(), "이 명령 전에 이미 input 이라 바꾸지 않음");
    ps(said.split("되돌리는 명령: ")[1]);
    assert.equal(now(), was, "앞의 값으로 되돌아감");
  }
  writeFileSync(`${file}.lock`, "");
  assert.match(go(), /^input 으로 정하지 못함\. 오류: .*could not lock config file/);
  if (!WIN) assert.equal(go({ PATH: home }), "정하지 않음(git 이 PATH 에 없음)");
});

// 사용자 환경 변수는 $global:user 로 바꿔 끼운다. 진짜 값은 읽지도 쓰지도 않는다
const KEYS = blocks("## 3. 런타임 배선 적용").find((b) => b.includes("AZURE_OPENAI_API_KEY"));
for (const [name, exe] of [["pwsh 7", PWSH], ["Windows PowerShell 5.1", PS51]]) test(`있던 키는 덮지 않고 알리며, 값과 길이를 찍지 않는다(${name})`, { skip: exe ? false : `${name} 이 없음` }, () => {
  const { home, env } = pwshEnv();
  after(() => rmSync(home, { recursive: true, force: true }));
  const block = KEYS.replace("[Environment]::GetEnvironmentVariable('AZURE_OPENAI_API_KEY', 'User')", () => "$global:user")
    .replace(/^( +)\[Environment\]::SetEnvironmentVariable\('AZURE_OPENAI_API_KEY', (\$env:\w+), 'User'\)$/m, (_, pad, value) => `${pad}if ($global:broken) { throw 'fakeNEW' }; $global:user = ${value}`);
  assert.equal(block.match(/\$global:user/g).length, 2, "읽고 쓰는 자리 하나씩");
  const go = (had, now, broken = false) => {
    const r = run(exe, `[Console]::OutputEncoding = [Text.Encoding]::UTF8\n$global:user = ${had ? `'${had}'` : "$null"}; $global:broken = $${broken}\n${block}\n"끝:$($global:user)"`, { ...env, AZURE_OPENAI_API_KEY: now });
    assert.equal(r.stderr.trim(), "", r.stdout);
    const [said, last] = r.stdout.trim().split(/\r?\n/), head = "답에 그대로 옮길 줄: 사용자 환경 변수 AZURE_OPENAI_API_KEY: ";
    assert.ok(said.startsWith(head), r.stdout);
    assert.doesNotMatch(said, /fake|\d/, "값과 길이를 찍지 않음");
    return [said.slice(head.length), last.slice(2)];
  };
  const [made, saved] = go("", "fakeNEW");
  assert.match(made, /^이번에 저장함\(전에는 없음\)\. 되돌리는 명령: .*\[NullString\]::Value, 'User'\)$/);
  assert.equal(saved, "fakeNEW");
  const [kept, old] = go("fakeOLD", "fakeNEW");
  assert.match(kept, /^이 명령 전에 이미 다른 값이 있어 덮지 않음\. 덮으면 앞의 값은 되돌릴 수 없음\. .*\$env:AZURE_OPENAI_API_KEY, 'User'\)$/);
  assert.equal(old, "fakeOLD");
  assert.deepEqual(go("fakeOLD", "fakeOLD"), ["이 명령 전에 이미 같은 값이 있어 바꾸지 않음", "fakeOLD"]);
  assert.deepEqual(go("fakeOLD", ""), ["적지 않음(이 세션에 값이 없음)", "fakeOLD"], "빈 값으로 지우지 않음");
  assert.match(go("", "fakeNEW", true)[0], /^저장하지 못함\. 오류: \w+$/);
});

test("프로필 폴더가 없어도 만들어 쓰고, 두 번 돌려도 같다(pwsh 7)", { skip: PWSH ? false : "pwsh 가 없음" }, () => writeTwice(PWSH));

test("Windows PowerShell 5.1 에서 돌려도 pwsh 7 이 읽는 파일에 쓴다", { skip: PS51 ? false : "Windows 에서만 돎" }, () => writeTwice(PS51));

test("5.1 의 프로필 자리를 pwsh 7 의 자리로 바꾸는 식은 다른 자리를 건드리지 않는다", { skip: PWSH ? false : "pwsh 가 없음" }, () => {
  const { home, env } = pwshEnv();
  after(() => rmSync(home, { recursive: true, force: true }));
  const line = WRITE.split("\n").find((l) => l.startsWith("$prof ="));
  assert.ok(line, "2절에 $prof 를 정하는 줄이 있어야 함");
  const cases = [
    ["C:\\Users\\WindowsPowerShell\\Documents\\WindowsPowerShell\\Microsoft.PowerShell_profile.ps1", "C:\\Users\\WindowsPowerShell\\Documents\\PowerShell\\Microsoft.PowerShell_profile.ps1"],
    ["C:\\Users\\a\\Documents\\PowerShell\\Microsoft.PowerShell_profile.ps1", "C:\\Users\\a\\Documents\\PowerShell\\Microsoft.PowerShell_profile.ps1"],
  ];
  for (const [from, to] of cases) {
    const r = run(PWSH, `$PROFILE = '${from}'\n${line}\n$prof`, env);
    assert.equal(r.stdout.trim(), to, r.stderr);
  }
});

// 확인 줄은 새 pwsh 가 제 $PROFILE 을 읽는지 본다. Windows 의 그 자리는 HOME 을 따르지 않아(문서 폴더) 진짜 프로필이라 여기서 바꾸지 않는다
test("확인 줄은 블록이 오류 없이 읽힐 때만 profile-load-ok 를 낸다", { skip: WIN ? "프로필 자리가 임시 홈을 따르지 않음(Linux 에서 돎)" : PWSH ? false : "pwsh 가 없음" }, () => {
  assert.equal(CHECK.length, 1, "검증 절에 profile-load-ok 를 내는 pwsh 줄이 하나 있어야 함");
  for (const [text, ok] of [[null, false], ["$x = 1\n", false], ["# BANKER_PWSH_BEGIN\n$x = 1\n", true], ["# BANKER_PWSH_BEGIN\nno-such-command-x\n", false], ["# BANKER_PWSH_BEGIN\nif ({\n", false]]) {
    const { home, env } = pwshEnv();
    after(() => rmSync(home, { recursive: true, force: true }));
    const prof = join(home, ".config", "powershell", "Microsoft.PowerShell_profile.ps1");
    if (text !== null) {
      mkdirSync(dirname(prof), { recursive: true });
      writeFileSync(prof, text);
    }
    const r = run(PWSH, CHECK[0], env);
    assert.equal(/^profile-load-ok$/m.test(r.stdout), ok, `${JSON.stringify(text)}: ${r.stdout}${r.stderr}`);
  }
});
