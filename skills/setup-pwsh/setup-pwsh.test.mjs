// SKILL.md 의 블록과 scripts/profile.ps1 을 임시 자리에서 돌린다. 내려받지 않고, 진짜 프로필은 건드리지 않는다.
// 실행: node --test skills/setup-pwsh/setup-pwsh.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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
const BOM = "\ufeff";

function run(exe, script, env) {
  const file = join(mkdtempSync(join(root, "s-")), "t.ps1");
  writeFileSync(file, BOM + script);   // 5.1 은 BOM 이 없으면 한글을 ANSI 로 읽는다
  return spawnSync(exe, ["-NoProfile", "-NonInteractive", ...(WIN ? ["-ExecutionPolicy", "Bypass"] : []), "-File", file], { encoding: "utf8", env });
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

// profile.ps1 은 임시 폴더의 사본으로 돌린다. 레지스트리, Program Files, 진짜 프로필의 자리만 시험의 것으로 바꿔 끼운다
const PROFILE = readFileSync(fileURLToPath(new URL("scripts/profile.ps1", import.meta.url)), "utf8").replace(/^\ufeff/, "").replace(/\r\n/g, "\n");
const swap = (text, from, to) => { assert.equal(text.split(from).length, 2, from); return text.replace(from, () => to); };
const FROM_PWSH = "$file = Get-ProfilePath $pwsh", IS7 = "$PSVersionTable.PSVersion.Major -ge 6";
class Profile {
  constructor(exe) {
    const { home, env } = pwshEnv();
    after(() => rmSync(home, { recursive: true, force: true }));
    Object.assign(this, { exe, home, env, file: join(home, "문서 폴더", "PowerShell", "Microsoft.PowerShell_profile.ps1"), path: [], javaHome: "" });
    const q = (s) => "'" + s.replaceAll("'", "''") + "'";
    this.text = "$env:ProgramFiles = " + q(join(home, "programs")) + "; $env:LOCALAPPDATA = " + q(join(home, "local")) + "\n"
      + swap(PROFILE, "return [Environment]::GetEnvironmentVariable($Name, $Scope)", "if ($Scope -eq 'User') { if ($Name -eq 'Path') { return $env:T_PATH }; return $env:T_JAVA_HOME }").replaceAll(":\\Software\\Python\\", ":\\Software\\BankerNone\\");
    // param 은 맨 앞에 있어야 함
    this.text = "param([switch]$Check)\n" + swap(this.text, "param([switch]$Check)\n", "");
  }
  /** 폴더에 판을 말하는 가짜 명령을 둠 */
  tool(dir, name, said, code = 0) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name + (WIN ? ".cmd" : "")), WIN ? "@echo " + said + "\r\n@exit /b " + code + "\r\n" : "#!/bin/sh\necho '" + said + "'\nexit " + code + "\n", { mode: 0o755 });
    return dir;
  }
  /** 답하지 않고 남는 가짜 명령. 셸의 자식이 제 pid 를 적음 */
  stuck(dir, name) {
    const js = join(this.home, "stuck.mjs"), pids = join(this.home, "pids");
    writeFileSync(js, 'import { appendFileSync } from "node:fs"; appendFileSync(process.argv[2], process.pid + "\\n"); setTimeout(() => {}, 120_000);');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name + (WIN ? ".cmd" : "")), WIN ? '@"' + process.execPath + '" "' + js + '" "' + pids + '"\r\n' : '#!/bin/sh\n"' + process.execPath + '" "' + js + '" "' + pids + '"\necho end\n', { mode: 0o755 });
    return dir;
  }
  /** 띄운 답하지 않는 명령의 수. 하나라도 살아 있으면 실패 */
  stuckRuns() {
    const pids = existsSync(join(this.home, "pids")) ? readFileSync(join(this.home, "pids"), "utf8").trim().split("\n") : [];
    for (const pid of pids) assert.throws(() => process.kill(Number(pid), 0), { code: "ESRCH" }, "자식 프로세스가 남음: " + pid);
    return pids.length;
  }
  go({ text = swap(this.text, FROM_PWSH, "$file = $env:T_PROFILE"), args = [], env = {} } = {}) {
    const file = join(mkdtempSync(join(root, "p-")), "profile.ps1");
    writeFileSync(file, BOM + text);
    const r = spawnSync(this.exe, ["-NoProfile", "-NonInteractive", ...(WIN ? ["-ExecutionPolicy", "Bypass"] : []), "-File", file, ...args], { encoding: "utf8", env: { ...this.env, T_PROFILE: this.file, T_PATH: this.path.join(delimiter), T_JAVA_HOME: this.javaHome, ...env } });
    assert.equal(r.stderr.trim(), "", r.stdout);
    const lines = r.stdout.trim().split(/\r?\n/);
    return { status: r.status, lines, did: lines[0].split(this.file + ": ")[1], put: lines[1]?.replace("답에 그대로 옮길 줄: ", "") };
  }
  now() { return readFileSync(this.file, "utf8"); }
  /** 프로필을 읽은 뒤의 PATH. 앞의 값은 START */
  loaded() {
    const r = run(this.exe, "[Console]::OutputEncoding = [Text.Encoding]::UTF8\n$env:PATH = 'START'\n" + this.now() + "\n$env:PATH", this.env);
    assert.equal(r.stderr.trim(), "");
    return r.stdout.trim();
  }
}
const END = (home) => ";" + home + "\\.local\\bin;" + home + "\\.local\\jdtls\\bin";
for (const [name, exe] of [["pwsh 7", PWSH], ["Windows PowerShell 5.1", PS51]]) {
  const on = { skip: exe ? false : name + " 이 없음" };
  // 260wd: Java 21 도 Python 도 없는 기기(python 은 스토어 별칭)에서 프로필을 아예 만들지 않았다
  test("프로필: Java 21 과 Python 이 없어도 나머지 줄로 만들고, 뺀 것과 까는 스킬을 알림(" + name + ")", on, () => {
    const p = new Profile(exe);
    p.path = [p.tool(join(p.home, "WindowsApps"), "python", "Python 3.12.1"), p.tool(join(p.home, "old"), "java", 'openjdk version "17.0.1"')];
    const r = p.go();
    assert.equal(r.status, 0);
    assert.equal(r.did, "이번에 PATH 를 정하는 블록을 더함. 되돌리려면 그 파일에서 BANKER_PWSH_BEGIN 줄부터 BANKER_PWSH_END 줄까지 지움");
    assert.equal(r.put, "프로필 블록에 넣은 것: ~/.local/bin, ~/.local/jdtls/bin. 없어서 뺀 것: Java 21(까는 스킬: setup-java), Python(스토어 별칭은 세지 않음. 까는 스킬: setup-python). 깐 뒤 setup-pwsh 의 2절을 다시 하면 블록이 맞춰짐");
    assert.match(p.now(), /^# BANKER_PWSH_BEGIN sum=\w{16}\n[^]*\n# BANKER_PWSH_END\n$/, "빈 줄과 BOM 없이 시작");
    assert.equal(p.loaded(), "START" + END(p.home));
    const once = p.now();
    assert.equal(p.go().did, "이 명령 전에 이미 같은 BANKER_PWSH 블록이 있어 바꾸지 않음");
    assert.equal(p.now(), once);
  });

  test("프로필: 나중에 깐 것에 맞춰 다시 쓰고, 한글 경로도 ASCII 로 적으며, 블록 밖의 글은 그대로 둠(" + name + ")", on, () => {
    const p = new Profile(exe);
    mkdirSync(dirname(p.file), { recursive: true });
    writeFileSync(p.file, "$mine = '내 글'\r\n");
    p.go();
    writeFileSync(p.file, p.now().replaceAll("\n", "\r\n").replaceAll("\r\r", "\r") + "$after = 1\r\n"); // 편집기가 줄 끝을 바꾼 것은 고친 것이 아님
    const java = p.tool(join(p.home, "programs", "Microsoft", "jdk-21.0.5 it's $x"), "nothing", "") && p.tool(join(p.home, "programs", "Microsoft", "jdk-21.0.5 it's $x", "bin"), "java", 'openjdk version "21.0.5"');
    const python = p.tool(join(p.home, "사용자", "Python312"), "python", "Python 3.12.1");
    p.path = [python];
    const r = p.go();
    assert.match(r.did, /^있던 BANKER_PWSH 블록을 지금 깔린 것에 맞춰 다시 씀\. 되돌리려면 /);
    assert.equal(r.put, "프로필 블록에 넣은 것: Java 21(" + java + "), Python(" + python + "), ~/.local/bin, ~/.local/jdtls/bin. 없어서 뺀 것: 없음");
    assert.equal(p.loaded(), java + ";START;" + python + END(p.home));
    const text = p.now(), block = /# BANKER_PWSH_BEGIN[^]*# BANKER_PWSH_END/.exec(text);
    assert.match(block[0], /^[\x00-\x7e]+$/);
    assert.equal(text.slice(0, block.index), "$mine = '내 글'\r\n\n".replaceAll("\n", "\r\n").replaceAll("\r\r", "\r"));
    assert.ok(text.endsWith("$after = 1\r\n"));
    rmSync(join(p.home, "programs"), { recursive: true });
    assert.match(p.go().put, /없어서 뺀 것: Java 21\(/, "지운 것은 다시 빠짐");
    p.javaHome = dirname(p.tool(join(p.home, "jh", "bin"), "java", 'openjdk version "21.0.1"'));
    assert.match(p.go().put, /넣은 것: Java 21\(\S*jh.bin\)/);
  });

  test("프로필: 사람이 고친 블록, 옛 판의 블록, 끝이 없는 블록, UTF-8 이 아닌 글은 한 바이트도 바꾸지 않고 알림(" + name + ")", on, () => {
    const p = new Profile(exe);
    p.go();
    const mine = p.now();
    const kept = (body) => { writeFileSync(p.file, body); const r = p.go(); assert.deepEqual(readFileSync(p.file), Buffer.from(body)); return r; };
    for (const body of [mine.replace("jdtls\\bin", "other\\bin"), "# BANKER_PWSH_BEGIN\n$env:PATH = \"C:\\jdk;$env:PATH\"\n# BANKER_PWSH_END\n", mine.replace("# BANKER_PWSH_END", ""), mine + mine]) {
      const r = kept(body);
      assert.equal(r.status, 0);
      assert.match(r.did, /^있던 BANKER_PWSH 블록을 사람이 고쳤거나 옛 판이 쓴 것이라 덮지 않음\. 새로 쓰려면 /);
      assert.match(r.put, /^프로필 블록에 새로 쓰면 넣을 것: /);
    }
    const r = kept(Buffer.from([0x23, 0x20, 0xb0, 0xa1, 0x0a])); // CP949 의 "가"
    assert.equal(r.status, 1);
    assert.match(r.did, /^블록을 쓰지 못함\. 있던 글이 UTF-8 이 아님/);
    writeFileSync(p.file, "");
    assert.match(p.go().did, /^이번에 /);
    assert.equal(p.now(), mine, "빈 파일에도 빈 줄을 더하지 않음");
    writeFileSync(p.file, "");
    chmodSync(p.file, 0o444); // Windows 에서는 읽기 전용이 됨
    if (WIN || process.getuid() !== 0) { const locked = p.go(); assert.equal(locked.status, 1); assert.match(locked.did, /^블록을 쓰지 못함\. 오류: /); }
    chmodSync(p.file, 0o644);
  });

  test("프로필 확인: 없으면 프로필 없음, BOM 이 있으면 재작성 필요를 냄(" + name + ")", on, () => {
    const p = new Profile(exe), none = p.go({ args: ["-Check"] });
    assert.deepEqual([none.status, none.lines], [1, ["프로필 없음: " + p.file]]);
    assert.ok(!existsSync(dirname(p.file)), "확인은 아무것도 만들지 않음");
    mkdirSync(dirname(p.file), { recursive: true });
    writeFileSync(p.file, BOM + "$x = 1\n");
    const bom = p.go({ args: ["-Check"] });
    assert.deepEqual([bom.status, bom.lines[0]], [1, "BOM 있음 - 재작성 필요: " + p.file]);
  });

  test("프로필 자리: 5.1 에서는 pwsh 7 에게 묻고, 물을 수 없으면 5.1 의 자리를 바꾸며, 둘 다 없으면 쓰지 못했다고 알림(" + name + ")", on, () => {
    const p = new Profile(exe), as51 = swap(p.text.replaceAll(IS7, "$false"), "param([switch]$Check)\n", "param([switch]$Check)\n$env:PATH = $env:T_TOOLS\n"); // pwsh 는 뜰 때 제 폴더를 PATH 앞에 넣음
    const at = (mine, dir) => p.go({ text: swap(as51, FROM_PWSH, "$PROFILE = '" + mine + "'\n" + FROM_PWSH + "\n\"자리:$file\"; exit 0"), env: { T_TOOLS: dir } }).lines[0];
    const none = join(p.home, "none"), told = "C:\\사용자\\문서\\PowerShell\\p.ps1", sys = WIN ? delimiter + join(process.env.SystemRoot, "System32") : "";
    assert.equal(at("", p.tool(join(p.home, "pw"), "pwsh", Buffer.from(told).toString("base64")) + sys), "자리:" + told);
    const old = "C:\\Users\\WindowsPowerShell\\Documents\\WindowsPowerShell\\p.ps1", want = "자리:C:\\Users\\WindowsPowerShell\\Documents\\PowerShell\\p.ps1";
    assert.equal(at(old, none + sys), want);
    assert.equal(at(old, p.tool(join(p.home, "bad"), "pwsh", "broken", 3) + sys), want);
    const lost = p.go({ text: swap(as51, FROM_PWSH, "$PROFILE = ''\n" + FROM_PWSH), env: { T_TOOLS: none + sys } });
    assert.equal(lost.status, 1);
    assert.match(lost.lines[0], /^답에 그대로 옮길 줄: pwsh 7 의 프로필: 쓰지 못함\. 자리를 알 수 없음/);
  });
}

for (const [name, exe] of [["pwsh 7", PWSH], ["Windows PowerShell 5.1", PS51]]) {
  const on = { skip: exe ? false : name + " 이 없음" };
  const quick = (text) => swap(swap(swap(text, "$script:Each = 10 ", "$script:Each = 4 "), "$script:All = 30 ", "$script:All = 9 "), "$script:Slow = 60 ", "$script:Slow = 4 ");
  test("프로필: 답하지 않는 java, python 은 건너뛰어 다음 것을 보고, 없다고 적지 않으며, 자식을 남기지 않음(" + name + ")", on, () => {
    const p = new Profile(exe), text = quick(swap(p.text, FROM_PWSH, "$file = $env:T_PROFILE")), ext = WIN ? ".cmd" : "";
    const bad = p.stuck(join(p.home, "jh", "bin"), "java"), good = p.tool(join(p.home, "j21"), "java", 'openjdk version "21.0.1"'), py = p.stuck(join(p.home, "py"), "python");
    p.javaHome = dirname(bad);
    p.path = [good, py];
    const r = p.go({ text });
    assert.equal(r.status, 0);
    assert.equal(r.put, "프로필 블록에 넣은 것: Java 21(" + good + "), ~/.local/bin, ~/.local/jdtls/bin. 없어서 뺀 것: 없음");
    assert.equal(r.lines[2], "답에 그대로 옮길 줄: 제한 시간 안에 답하지 않아 건너뛴 후보: " + join(bad, "java" + ext) + ", " + join(py, "python" + ext) + ". 그래서 Python 은 있는지 없는지 확인하지 못함");
    assert.equal(p.stuckRuns(), 2);
    // 넣어 둔 Java 가 이번에만 답하지 않으면 그 줄을 빼지 않음
    const was = p.now();
    p.path = [py];
    assert.match(p.go({ text }).did, /^답하지 않은 후보가 있어, 있던 BANKER_PWSH 블록의 줄을 빼지 않고 그대로 둠/);
    assert.equal(p.now(), was);
    p.stuckRuns();
  });

  test("프로필: 답하지 않는 후보가 많아도 전체 시간에 끝이 있고, 보지 못한 자리가 있다고 알림(" + name + ")", on, () => {
    const p = new Profile(exe), text = quick(swap(p.text, FROM_PWSH, "$file = $env:T_PROFILE"));
    p.path = Array.from({ length: 12 }, (_, i) => p.stuck(join(p.home, "p" + i), "python"));
    const r = p.go({ text });
    assert.match(r.put, /없어서 뺀 것: Java 21\([^)]*\)\. 깐 뒤/);
    assert.match(r.lines[2], /, 그 뒤의 자리\(모두 9초까지만 봄\)\. 그래서 Python 은 있는지 없는지 확인하지 못함$/);
    assert.ok(p.stuckRuns() <= 3, "4초씩 9초까지");
    assert.equal(p.loaded(), "START" + END(p.home));
  });

  test("프로필: pwsh 7 이 답하지 않아도 끝나고, 찾지 못했다고 적지 않음(" + name + ")", on, () => {
    const p = new Profile(exe), as51 = quick(swap(p.text.replaceAll(IS7, "$false"), "param([switch]$Check)\n", "param([switch]$Check)\n$env:PATH = $env:T_TOOLS\n"));
    const env = { T_TOOLS: p.stuck(join(p.home, "pw"), "pwsh") + (WIN ? delimiter + join(process.env.SystemRoot, "System32") : "") };
    const lost = p.go({ text: swap(as51, FROM_PWSH, "$PROFILE = ''\n" + FROM_PWSH), env });
    assert.equal(lost.status, 1);
    assert.match(lost.lines[0], /쓰지 못함\. 자리를 알 수 없음\(pwsh 7 이 4초 안에 답하지 않음\)/);
    p.go();
    const check = p.go({ text: swap(as51, FROM_PWSH, "$file = $env:T_PROFILE"), args: ["-Check"], env });
    assert.deepEqual([check.status, check.lines.at(-1)], [1, "프로필이 읽히는지 확인하지 못함: pwsh 7 이 4초 안에 끝나지 않음"]);
    assert.equal(p.stuckRuns(), 2);
  });
}

// 263wx: Codex 가 %APPDATA%\Claude(Claude Desktop 의 폴더)에 settings.json 을 만들고 "Claude Code Git Bash 경로 설정 완료" 라고 했다
const GIT_BASH = readFileSync(fileURLToPath(new URL("scripts/git-bash-path.ps1", import.meta.url)), "utf8").replace(/^\ufeff/, "").replace(/\r\n/g, "\n");
/** git-bash-path.ps1 의 사본을 임시 홈에서 돌림. 레지스트리와 Program Files 만 시험의 것 */
class GitBash {
  constructor(exe) {
    const made = pwshEnv(), env = made.env, home = realpathSync.native(made.home); // 5.1 은 짧은 이름(KAYDAS~1)을 긴 이름으로 폄
    after(() => rmSync(home, { recursive: true, force: true }));
    Object.assign(this, { exe, home, dir: join(home, ".claude"), bash: join(home, "Git 한글", "bin", "bash.exe") });
    this.file = join(this.dir, "settings.json");
    const tools = join(home, "tools"), name = join(tools, WIN ? "git.cmd" : "git"), code = "process.stdout.write(process.env.T_EXEC)";
    for (const d of [tools, dirname(this.bash)]) mkdirSync(d, { recursive: true });
    writeFileSync(name, WIN ? `@"%T_NODE%" -e "${code}"\r\n` : `#!/bin/sh\n"$T_NODE" -e '${code}'\n`, { mode: 0o755 });
    writeFileSync(this.bash, "");
    this.env = { ...env, USERPROFILE: home, CLAUDE_CONFIG_DIR: "", T_NODE: process.execPath, T_EXEC: join(home, "Git 한글", "mingw64", "libexec", "git-core").replaceAll("\\", "/"), T_TOOLS: tools + (WIN ? delimiter + join(process.env.SystemRoot, "System32") : "") };
    this.text = "$env:PATH = $env:T_TOOLS; $env:ProgramFiles = $env:LOCALAPPDATA = $env:T_NONE\n" + GIT_BASH.replaceAll(":\\Software\\GitForWindows", ":\\Software\\BankerNone");
  }
  go(more = {}) {
    const file = join(mkdtempSync(join(root, "g-")), "git-bash-path.ps1");
    writeFileSync(file, BOM + this.text);
    const r = spawnSync(this.exe, ["-NoProfile", "-NonInteractive", ...(WIN ? ["-ExecutionPolicy", "Bypass"] : []), "-File", file], { encoding: "utf8", env: { ...this.env, T_NONE: join(this.home, "none"), ...more } });
    assert.equal(r.stderr.trim(), "", r.stdout);
    const said = /^답에 그대로 옮길 줄: Claude Code 의 Git Bash 경로\((.*?settings\.json)\): ([^\r\n]*)\r?\n$/.exec(r.stdout) ?? assert.fail(r.stdout);
    return { status: r.status, file: said[1], said: said[2] };
  }
  /** 그 글로 두고 돌린 뒤의 글 */
  merge(body) {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(this.file, body);
    const r = this.go();
    assert.deepEqual(readdirSync(this.dir), ["settings.json"], "임시 파일을 남기지 않음");
    return { ...r, now: readFileSync(this.file) };
  }
}
const KEY = "CLAUDE_CODE_GIT_BASH_PATH";
for (const [name, exe] of [["pwsh 7", PWSH], ["Windows PowerShell 5.1", PS51]]) {
  const on = { skip: exe ? false : name + " 이 없음" };
  test("Git Bash 경로: 그 키만 끼워 넣고 있던 글은 한 글자도 바꾸지 않으며, 두 번째는 바꾸지 않음(" + name + ")", on, () => {
    const g = new GitBash(exe), at = JSON.stringify(g.bash);
    const deep = '"a<&\'>": {"b": {"c": {"d": {"e": [1.0, 1e3, "\\u003c\\/", []]}}}}, "PATH": 1,\r\n\t"path": "한글 {,}"';
    for (const [had, want] of [
      ["", `{\n  "env": {\n    "${KEY}": ${at}\n  }\n}\n`],
      ["{}\r\n", `{\r\n  "env": {\r\n    "${KEY}": ${at}\r\n  }\r\n}\r\n`],
      [`${BOM}{\r\n\t${deep}\r\n}`, `${BOM}{\r\n\t${deep},\r\n\t"env": {\r\n\t\t"${KEY}": ${at}\r\n\t}\r\n}`],
      [`{\n    "env": {},\n    "z": [\n        1\n    ]\n}\n`, `{\n    "env": {\n        "${KEY}": ${at}\n    },\n    "z": [\n        1\n    ]\n}\n`],
      [`{\n  "env": {\n    "A": "1",\n    "B": "}"\n  },\n  "Env": 1\n}`, `{\n  "env": {\n    "A": "1",\n    "B": "}",\n    "${KEY}": ${at}\n  },\n  "Env": 1\n}`],
      [`{"model":"x"}`, `{"model":"x", "env": { "${KEY}": ${at} }}`],
      [`{"\\u0065nv":{"A":"1"}}`, `{"\\u0065nv":{"A":"1", "${KEY}": ${at}}}`],
    ]) {
      const r = g.merge(had);
      assert.equal(r.now.toString(), want);
      assert.equal(JSON.parse(want.replace(BOM, "")).env[KEY], g.bash);
      assert.deepEqual([r.status, r.file], [0, g.file]);
      assert.ok(r.said.startsWith(`env.${KEY} = ${g.bash} 를 이번에 더함. 다시 읽어 값을 확인함. `), r.said);
      assert.equal(g.go().said, `이 명령 전에 이미 같은 값(${g.bash})이 있어 바꾸지 않음`);
      assert.equal(readFileSync(g.file, "utf8"), want);
    }
  });

  test("Git Bash 경로: 다른 값은 덮지 않고, 깨진 JSON 과 UTF-8 이 아닌 글은 한 바이트도 바꾸지 않고 알림(" + name + ")", on, () => {
    const g = new GitBash(exe);
    const kept = (body) => { const r = g.merge(body); assert.deepEqual(r.now, Buffer.from(body), r.said); return r; };
    for (const [value, said] of [['"D:\\\\Git\\\\bin\\\\bash.exe"', /^이 명령 전에 이미 다른 값\(D:\\Git\\bin\\bash\.exe, 그 파일은 없음\)이 있어 덮지 않음\. .*바꿀지는 사용자가 정함$/], ['""', /다른 값\(/], ["3", /다른 값\(글이 아닌 값/]]) {
      const r = kept(`{"env": {"${KEY}": ${value}}}`);
      assert.equal(r.status, 0);
      assert.match(r.said, said);
    }
    for (const [body, line] of [["{\n  // 주석\n}", 2], ['{\n"a": 1,\n}', 3], ['{"a": [1,]}', 1], ["{'a': 1}", 1], ['{"a": 1', 1], ['{"a": 01}', 1], ['{"a": True}', 1], ['{"a" 1}', 1], ['{"a": 1}\n{}', 2], ['{"a": "\t"}', 1], ['{"a": 1} x', 1], ["{,}", 1]]) {
      const r = kept(body);
      assert.equal(r.status, 1, body);
      assert.ok(r.said.startsWith(`고치지 않고 그대로 둠. 올바른 JSON 이 아님(${line}번째 줄. `), body + r.said);
      assert.throws(() => JSON.parse(body));
    }
    for (const [body, said] of [["[]", "맨 위가 JSON 객체가 아님"], ['"env"', "맨 위가"], ['{"env": "x"}', "env 가 객체가 아님"], [Buffer.from([0x7b, 0x22, 0xb0, 0xa1, 0x22, 0x3a, 0x31, 0x7d]), "UTF-8 이 아님"], [Buffer.from("\ufeff{}", "utf16le"), "UTF-8 이 아님"]]) {
      const r = kept(body);
      assert.equal(r.status, 1);
      assert.ok(r.said.startsWith("고치지 않고 그대로 둠. " + said), r.said);
    }
  });

  test("Git Bash 경로: 자리는 CLAUDE_CONFIG_DIR, 없으면 홈의 .claude 이고, Claude Code 도 bash.exe 도 없으면 만들지 않음(" + name + ")", on, () => {
    const g = new GitBash(exe), none = g.go();
    assert.deepEqual([none.status, none.file, existsSync(g.dir)], [0, g.file, false]);
    assert.match(none.said, /^설정하지 않음\(이 폴더도 claude 명령도 없어/);
    writeFileSync(join(g.home, "tools", WIN ? "claude.cmd" : "claude"), "", { mode: 0o755 });
    const made = g.go();
    assert.deepEqual([made.status, JSON.parse(readFileSync(g.file, "utf8"))], [0, { env: { [KEY]: g.bash } }]);
    assert.match(made.said, /^파일이 없어 새로 만들고 .* 되돌리려면 그 파일을 지움$/);
    const other = join(g.home, "설정 폴더"), moved = g.go({ CLAUDE_CONFIG_DIR: other });
    assert.deepEqual([moved.status, moved.file, existsSync(moved.file)], [0, join(other, "settings.json"), true]);
    rmSync(g.bash);
    rmSync(g.file);
    const lost = g.go();
    assert.deepEqual([lost.status, existsSync(g.file)], [1, false]);
    assert.match(lost.said, /^설정하지 못함\. Git for Windows 의 bash\.exe 를 찾지 못함/);
    mkdirSync(g.file); // 쓸 자리에 폴더가 있음
    writeFileSync(g.bash, "");
    const stuck = g.go();
    assert.equal(stuck.status, 1);
    assert.match(stuck.said, /^쓰지 못함\. 오류: /);
    assert.deepEqual(readdirSync(g.dir), ["settings.json"]);
  });
}

// 5.1 은 Windows 의 오류 글 끝에 붙은 줄바꿈을 그대로 줘, 답에 옮길 줄이 둘로 갈라졌다
for (const [name, exe] of [["pwsh 7", PWSH], ["Windows PowerShell 5.1", PS51]]) test("오류 글에 줄바꿈이 있어도 답에 옮길 줄은 하나임(" + name + ")", { skip: exe ? false : name + " 이 없음" }, () => {
  const fail = 'throw [IO.IOException]"못 씀.`r`n 까닭`r`n"', want = /오류: 못 씀\. 까닭$/;
  const g = new GitBash(exe);
  mkdirSync(g.dir);
  g.text = swap(g.text, "[IO.File]::Move($new, $File)", fail);
  const bash = g.go(); // 두 줄이면 여기서 실패함
  assert.equal(bash.status, 1);
  assert.match(bash.said, want);
  const p = new Profile(exe), r = p.go({ text: swap(swap(p.text, FROM_PWSH, "$file = $env:T_PROFILE"), "[IO.File]::WriteAllText($File, $new.Text, $utf8)", fail) });
  assert.deepEqual([r.status, r.lines.length], [1, 1], r.lines.join("\n"));
  assert.match(r.did, want);
});

test("SKILL.md 는 Git Bash 경로를 스크립트 한 줄로만 쓰게 하고, Windows Terminal 이 실패했을 때 적을 줄을 정해 둠", () => {
  assert.equal(blocks("## 3. 런타임 배선 적용")[0].trim(), '[Console]::OutputEncoding = [Text.Encoding]::UTF8; powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<S>/scripts/git-bash-path.ps1"');
  assert.doesNotMatch(SKILL, /```json/);
  assert.match(SKILL, /^ *\| `0x80073d19`[^\n]*\| `[^`\n]*Windows 화면에 로그인해[^\n]*\n *\| 그 밖의 오류 \| `[^`\n]*다시 칠 명령은 없음[^`\n]*` \|$/m);
});

// 그 셸이 말하는 진짜 $PROFILE 의 자리. 아무것도 쓰지 않음
const placeOf = (p) => p.go({ text: swap(p.text, FROM_PWSH, FROM_PWSH + "\n$file; exit 0") }).lines[0];
const missing = [!PWSH && "pwsh 7", !PS51 && "Windows PowerShell 5.1"].filter((x) => x).join(", ");
test("Windows PowerShell 5.1 과 pwsh 7 이 같은 프로필 자리를 냄", { skip: missing ? missing + " 이 없음" : false }, () => {
  const p = new Profile(PS51), five = placeOf(p); // 자리는 홈 아래라 한 홈에서 견줌
  p.exe = PWSH;
  const seven = placeOf(p);
  assert.match(seven, /\\PowerShell\\Microsoft\.PowerShell_profile\.ps1$/);
  assert.equal(five, seven);
});

// 새 pwsh 가 제 $PROFILE 을 읽는지 본다. 그 자리가 임시 홈 밖이면(문서 폴더를 옮긴 Windows) 진짜 프로필이라 쓰지 않는다
test("프로필 확인: 블록이 오류 없이 읽힐 때만 profile-load-ok 와 종료 0 을 냄", { skip: !PWSH && "pwsh 7 이 없음" }, (t) => {
  for (const [text, ok] of [["$x = 1\n", false], ["# BANKER_PWSH_BEGIN\n$x = 1\n", true], ["# BANKER_PWSH_BEGIN\nno-such-command-x\n", false], ["# BANKER_PWSH_BEGIN\nif ({\n", false]]) {
    const p = new Profile(PWSH);
    p.file = placeOf(p);
    if (!p.file.startsWith(p.home)) return t.skip("이 PC 의 프로필 자리가 임시 홈 밖임: " + p.file);
    mkdirSync(dirname(p.file), { recursive: true });
    writeFileSync(p.file, text);
    const r = p.go({ text: p.text, args: ["-Check"] });
    assert.deepEqual([r.lines.includes("profile-load-ok"), r.status], [ok, ok ? 0 : 1], JSON.stringify(text) + r.lines);
    assert.equal(r.lines[0], "무BOM 확인: " + p.file);
  }
});

test("SKILL.md 는 프로필을 스크립트 한 줄로만 쓰고 확인하게 하며, 채울 경로를 남기지 않음", () => {
  assert.deepEqual(blocks("## 2. `$PROFILE` 작성").map((b) => b.trim()), ['[Console]::OutputEncoding = [Text.Encoding]::UTF8; powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<S>/scripts/profile.ps1"']);
  assert.match(blocks("## 검증")[0], /^powershell\.exe -NoProfile -ExecutionPolicy Bypass -File "<S>\/scripts\/profile\.ps1" -Check /m);
  assert.doesNotMatch(SKILL, /<java21-bin>|<python-dir>|ReadAllBytes/);
});
