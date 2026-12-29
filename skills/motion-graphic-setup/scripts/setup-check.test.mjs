// setup-check.sh 와 setup-check.ps1 을 가짜 도구로 돌려, 새 터미널에서 되는 것과 안 되는 것을 사실대로 적는지 본다. 내려받지 않는다.
// 실행: node --test skills/motion-graphic-setup/scripts/setup-check.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { readFileSync, utimesSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { has, hasNot, Kit, lacks, PS, RUNNERS, WIN } from "../../../scripts/test-fixtures/setup-check-kit.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const read = (f) => readFileSync(join(HERE, f), "utf8");
// 모든 시험에서, 다시 돌리라는 지시가 돌린 스크립트의 경로와 함께 출력의 맨 끝에 한 줄로 있어야 함
const kit = new Kit(HERE);
after(() => kit.close());

const DOCTOR = "\n  \u2717 Version          0.8.216 \u2192 0.10.72 available\n  \u2713 Node.js          v24.13.1\n  \u2717 TTS (Kokoro)     Not installed (optional)\n  \u2713 Chrome           cache: /x/chrome-headless-shell/linux-152.0.7977.30/chrome-headless-shell\n";
const GOOD = {
  "node -v": { out: "v24.13.1\n" }, "npm prefix -g": { out: "/nonexistent\n" }, "git --version": { out: "git version 2.43.7\n" },
  "ffmpeg -version": { out: "ffmpeg version 7.0.2-static Copyright\nbuilt with gcc\n" }, "ffprobe -version": { out: "ffprobe version 7.0.2-static Copyright\n" },
  "hyperframes --version": { out: "0.8.216\n" }, "hyperframes doctor": { out: DOCTOR }, "hyperframes skills check": { out: "up to date\n" },
  "fc-list *": { out: "/usr/share/fonts/NotoSansCJK.ttc: \n" },
};
const NAMES = ["node", "npm", "npx", "git", "ffmpeg", "ffprobe", "hyperframes", "fc-list"];
const without = (...gone) => NAMES.filter((n) => !gone.includes(n));

// winget 이 사용자 PATH 를 고쳤는데 "사용자의 PATH 는 건드리지 않았다" 고 답한 세션이 있었다. 진짜 레지스트리는 읽지 않는다(시험 틀이 바꿔 끼움)
test("PowerShell: 찾은 도구의 폴더가 사용자 PATH 에 있으면 그 자리와 도구를 적고, 시스템 PATH 에만 있으면 적지 않음", lacks("powershell"), () => {
  const ff = kit.bin(["ffmpeg", "ffprobe"], GOOD), rest = kit.bin(without("ffmpeg", "ffprobe"), GOOD);
  const lines = (fresh, machine) => kit.check("powershell", { fresh, env: { T_MACHINE: machine } }).note.filter((l) => l.startsWith("사용자 PATH"));
  assert.deepEqual(lines([ff], rest), [`사용자 PATH 에 적혀 있는 자리: ${ff} (ffmpeg, ffprobe). 설치 도구가 적는 자리라, 이번에 깔았으면 사용자 PATH 도 이번에 바뀐 것임`]);
  assert.deepEqual(lines([], [ff, rest].join(delimiter)), []);
});

for (const shell of RUNNERS) {
  test(`${shell}: 다 되면 판과 돌린 명령과 종료 0 을 적고 안 되는 것이 없음`, lacks(shell), () => {
    const dir = kit.bin(NAMES, GOOD), out = kit.check(shell, { fresh: [dir] });
    assert.deepEqual(kit.ran(dir).filter((c) => c.startsWith("npx")), [], "전역이 있는데 npx 를 부름");
    for (const re of [/^node v24\.13\.1 \(`node -v`, 종료 0\)$/, /^ffmpeg version 7\.0\.2-static \(/, /^ffprobe version/, /^hyperframes 0\.8\.216 \(`hyperframes --version`/, /진단 \(`hyperframes doctor`/, /스킬셋 \(`hyperframes skills check`/, /^git version 2\.43\.7/]) has(out.ok, re);
    assert.deepEqual([out.if, out.no], [[], []]);
    has(out.note, /chrome-headless-shell.*띄워 보지는 않음/);
    hasNot(out.note, /전역 설치 없이/);
  });

  test(`${shell}: 전역 설치가 없으면 npx 로 쓴다는 줄을 판까지 채워 냄`, lacks(shell), () => {
    const npx = "npx --offline --no-install hyperframes", dir = kit.bin(without("hyperframes"), { ...GOOD, [`${npx} --version`]: { out: "npm warn x\n0.8.216\n" }, [`${npx} doctor`]: { out: DOCTOR }, [`${npx} skills check`]: {} });
    const out = kit.check(shell, { fresh: [dir] });
    has(out.ok, /^hyperframes 0\.8\.216 \(`npx --offline --no-install hyperframes --version`, 종료 0\)$/);
    has(out.note, /^전역 설치 없이 npx hyperframes 로 씀\. npx 캐시가 없거나 오프라인이면 되지 않을 수 있음\. 전역 설치: `npm(?:\.cmd)? i -g hyperframes@0\.8\.216`$/);
    assert.ok(kit.ran(dir).filter((c) => c.startsWith("npx")).every((c) => c.includes("--no-install")), "내려받을 수 있는 npx 를 부름");
  });

  // `npx hyperframes@latest` 로 깔고 진단까지 통과한 Windows 세션의 답에 "npx 캐시로도 되지 않음" 이 함께 실렸다. 글은 npm 11.8.0 이 낸 것
  test(`${shell}: npx hyperframes@latest 로만 되면 그 꼴로 재고, 판 없는 꼴은 다시 깐다고 적음`, lacks(shell), () => {
    const npx = "npx --offline --no-install hyperframes@latest", missing = { out: 'npm error npx canceled due to missing packages and no YES option: ["hyperframes@0.8.216"]\n', code: 1 };
    const run = (plain) => { const dir = kit.bin(without("hyperframes"), { ...GOOD, [`${npx} --version`]: { out: "0.8.216\n" }, [`${npx} doctor`]: { out: DOCTOR }, [`${npx} skills check`]: {}, "npx *": plain }); return { ...kit.check(shell, { fresh: [dir] }), ran: kit.ran(dir).filter((c) => /^npx .*--version$/.test(c)) }; };
    const out = run(missing);
    for (const re of [/^hyperframes 0\.8\.216 \(`npx --offline --no-install hyperframes@latest --version`, 종료 0\)$/, /^hyperframes 진단 \(`npx --offline --no-install hyperframes@latest doctor`/, /스킬셋/]) has(out.ok, re);
    assert.deepEqual(out.no, []);
    has(out.note, /^전역 설치 없이 npx hyperframes@latest 로는 됨\. `npx hyperframes` 는 npx 가 자리를 따로 두어 처음 부를 때 다시 깖\(네트워크 필요\)\. 전역 설치: `npm(?:\.cmd)? i -g hyperframes@0\.8\.216`$/);
    assert.deepEqual(out.ran, ["npx --offline --no-install hyperframes --version", `${npx} --version`], "받아 둔 것이 없다고 답한 꼴을 또 잼");
    has(run({ out: "npm error code ENOTCACHED\n", code: 1 }).note, /로는 됨\. `npx hyperframes` 로는 되지 않음\. 전역 설치/);
  });

  test(`${shell}: npx 로도 안 되면 진단까지 확인하지 못했다고 적음`, lacks(shell), () => {
    const dir = kit.bin(without("hyperframes"), { ...GOOD, "npx *": { out: "npm error code ENOTCACHED\n", code: 1 } }), out = kit.check(shell, { fresh: [dir] });
    const tried = kit.ran(dir).filter((c) => c.startsWith("npx"));
    assert.deepEqual(tried.map((c) => [c.includes(" --offline "), c.includes(" --no-install "), c.split(" ").at(-2)]), [[true, true, "hyperframes"], [false, true, "hyperframes"], [true, true, "hyperframes@latest"], [false, true, "hyperframes@latest"]]);
    has(out.no, /^hyperframes: 전역 설치가 없고 npx 캐시로도 되지 않음\(종료 1\)\. 칠 명령/);
    has(out.no, /doctor\)과 스킬셋: hyperframes 가 없어 확인하지 못함/);
    hasNot(out.ok, /hyperframes/);
  });

  test(`${shell}: npx 가 멈추면 끊고, 없다고 하지 않고 멈췄다고 적음`, lacks(shell), () => {
    const dir = kit.bin(without("hyperframes"), { ...GOOD, "npx *": { hang: true } }), out = kit.check(shell, { fresh: [dir] });
    assert.equal(kit.ran(dir).filter((c) => c.startsWith("npx")).length, 1, "멈춘 npx 를 되풀이해 기다림");
    has(out.no, /^hyperframes: 전역 설치가 없고 npx 캐시로도 되지 않음\(\d+초 안에 끝나지 않아 멈춤\)\. `npx hyperframes@latest` 는 시간이 모자라 재지 못함\. 칠 명령/);
    has(out.ok, /^git version/);
  });

  test(`${shell}: 진단이 종료 0 이어도 ✗ 가 있으면 되는 것에 넣지 않고 이름을 적음`, lacks(shell), () => {
    const bad = `${DOCTOR.replace("\u2713 Chrome           cache: /x/chrome-headless-shell/linux-152.0.7977.30/chrome-headless-shell", "\u2717 Chrome           Not found")}  \u2717 FFmpeg           FFmpeg is required to encode video.\n                     brew install ffmpeg\n  \u2717 FFprobe          needs a newer version\n  \u2717 Archive extractor Not found\n`;
    const out = kit.check(shell, { fresh: [kit.bin(NAMES, { ...GOOD, "hyperframes doctor": { out: bad } })] });
    hasNot(out.ok, /진단/);
    assert.deepEqual(out.no.filter((l) => l.startsWith("hyperframes 진단")), ["hyperframes 진단: `hyperframes doctor` 종료 0 이지만 \u2717 표시가 있음: Chrome, FFmpeg, FFprobe, Archive extractor. 고친 뒤 다시 칠 명령: `hyperframes doctor`"]);
    for (const re of [/^진단이 \u2717 로 표시한 것: FFmpeg FFmpeg is required/, /^진단이 \u2717 로 표시한 것: FFprobe needs a newer version/, /`hyperframes browser ensure`$/]) has(out.no, re);
    hasNot(out.no, /Kokoro|0\.10\.72/);
    has(out.ok, /스킬셋/);
  });

  test(`${shell}: Docker 의 \u2717 는 안 되는 것이 아니라 알아 둘 것에 한 줄로 적음`, lacks(shell), () => {
    const off = "  \u2717 Docker running   Not running\n", none = `  \u2717 Docker           Not found\n                     https://docs.docker.com/get-docker/\n${off}`;
    const run = (more) => kit.check(shell, { fresh: [kit.bin(NAMES, { ...GOOD, "hyperframes doctor": { out: DOCTOR + more } })] });
    const line = (state) => [`Docker: ${state}(진단이 \u2717 로 표시함). \`hyperframes render --docker\` 를 쓸 때만 필요함`], noted = (out) => out.note.filter((l) => l.includes("Docker"));
    const only = run(none);
    has(only.ok, /^hyperframes 진단 \(`hyperframes doctor`, 종료 0\)$/);
    assert.deepEqual([only.no, noted(only)], [[], line("없음")]);
    assert.deepEqual(noted(run(`  \u2713 Docker           Docker version 27.1.1\n${off}`)), line("깔려 있으나 꺼져 있음"));
    const both = run(`  \u2717 FFmpeg           FFmpeg is required to encode video.\n${none}`);
    hasNot(both.ok, /진단/);
    has(both.no, /종료 0 이지만 \u2717 표시가 있음: FFmpeg\. 고친 뒤/);
    hasNot(both.no, /Docker/);
    assert.deepEqual(noted(both), line("없음"));
  });

  test(`${shell}: 진단이 종료 1 이면 \u2717 가 있어도 종료 1 로 적음`, lacks(shell), () => {
    const out = kit.check(shell, { fresh: [kit.bin(NAMES, { ...GOOD, "hyperframes doctor": { out: `${DOCTOR}  \u2717 FFmpeg           FFmpeg is required to encode video.\n`, code: 1 } })] });
    hasNot(out.ok, /진단/);
    has(out.no, /^hyperframes 진단: `hyperframes doctor` 종료 1[,.]/);
    has(out.no, /^진단이 \u2717 로 표시한 것: FFmpeg /);
    assert.doesNotMatch(out.text, /종료 0 이지만/);
  });

  test(`${shell}: 사용 데이터는 첫 실행 뒤의 명령이 보낼 수 있다는 것과 끄는 명령을 적고, 꺼져 있으면 그렇다고만 적음`, lacks(shell), () => {
    const usage = (word, code = 0) => kit.check(shell, { fresh: [kit.bin(NAMES, { ...GOOD, "hyperframes telemetry status": { out: word && `\n  Status:     ${word}\n  Source:     config\n\n  Disable:    hyperframes telemetry disable\n`, code } })] }).note.filter((l) => l.includes("사용 데이터"));
    const told = (state) => [`hyperframes 의 사용 데이터 보내기: ${state}. 첫 실행은 보내지 않는다는 안내가 나와도 그 뒤의 명령은 보낼 수 있어, 이번 설치와 확인에서 돌린 명령도 보냈을 수 있음. 끄는 명령: \`hyperframes telemetry disable\`(환경 변수 \`HYPERFRAMES_NO_TELEMETRY=1\` 로도 꺼짐)`];
    assert.deepEqual(usage("enabled"), told("지금 켜져 있음"));
    assert.deepEqual(usage("disabled"), ["hyperframes 의 사용 데이터 보내기: 꺼져 있음(`hyperframes telemetry status`)"]);
    assert.deepEqual(usage("", 1), told("지금 상태는 읽지 못함"));
  });

  test(`${shell}: 하나가 죽거나 멈춰도 나머지를 끝까지 재고 진짜 종료 코드를 적음`, lacks(shell), () => {
    const out = kit.check(shell, { fresh: [kit.bin(NAMES, { ...GOOD, "npm prefix -g": { out: "FATAL ERROR: JavaScript heap out of memory\n", die: true }, "ffmpeg -version": { out: "FATAL ERROR: heap\n", die: true },
      "hyperframes doctor": { out: "checking\n", hang: true }, "hyperframes skills check": { out: "TypeError: fetch failed\n", code: 1 } })] });
    has(out.no, WIN ? /^ffmpeg: `ffmpeg -version` 종료 1, 오류: FATAL ERROR: heap/ : shell === "powershell" ? /^ffmpeg: `ffmpeg -version` 종료 \d+, 오류: FATAL ERROR: heap/ : /^ffmpeg: `ffmpeg -version` 종료 137, 오류: FATAL ERROR: heap/);
    has(out.no, /^hyperframes 진단: `hyperframes doctor` \d+초 안에 끝나지 않아 멈춤/);
    has(out.no, /스킬셋: GitHub 에 닿지 못해 있는지 확인하지 못함\(`hyperframes skills check` 종료 1\)/);
    has(out.ok, /^git version/);
    hasNot(out.ok, /ffmpeg version|진단|스킬셋/);
  });

  test(`${shell}: 없는 도구, 낮은 판, 이 세션의 PATH 에만 있는 도구를 나눠 적고 칠 명령을 같은 줄에 둠`, lacks(shell), () => {
    const now = kit.bin(["git"], GOOD), fresh = kit.bin(without("ffmpeg", "ffprobe", "git"), { ...GOOD, "node -v": { out: "v18.20.0\n" } });
    const out = kit.check(shell, { fresh: [fresh], now: [now] });
    has(out.no, /^node v18\.20\.0: 22 미만.*칠 명령: /);
    for (const t of ["ffmpeg", "ffprobe"]) has(out.no, new RegExp(`^${t}: 명령을 찾지 못함\\. 칠 명령: `));
    const line = out.if.find((l) => /^git version 2\.43\.7 /.test(l));
    assert.ok(line?.includes("칠 명령: ") && line.includes(now), out.text);
    assert.doesNotMatch(out.text, /setx/i);
  });
}

// 묶음이 없어 폴백으로 넘어간 세션의 마지막 답에 ffmpeg 를 깔지 않은 까닭이 없었다
for (const shell of RUNNERS.filter((r) => r !== "powershell")) test(`${shell}: brew 로 깔지 않은 까닭을 하루 동안 알아 둘 것에 적음`, lacks(shell), () => {
  const fresh = [kit.bin(NAMES, GOOD)], cache = kit.noBottle("ffmpeg"), seen = () => kit.check(shell, { fresh, env: { XDG_CACHE_HOME: cache } }).note;
  const why = /^ffmpeg 를 brew 로 깔지 않음\([\d-]+ [\d:]+\)\. 까닭: 이 Mac 에 맞는 묶음이 없어 2개를 소스로 빌드해야 함\(종료 3\)\. 소스로 깔 명령: `bash "[^"]+brew-bottle\.sh" --build \S+`$/;
  has(seen(), why);
  const note = join(cache, "banker", "brew-bottle", "ffmpeg"), old = new Date(Date.now() - 25 * 3600_000);
  utimesSync(note, old, old);
  hasNot(seen(), /brew 로 깔지 않음/);
});

test("칠 명령을 치면 있던 PATH 를 두고 새 셸에서 됨(bash, zsh)", async (t) => {
  for (const shell of RUNNERS.filter((r) => r !== "powershell")) await t.test(`${t.name}(${shell})`, lacks(shell), () => {
    const now = kit.bin(["git"], GOOD), fresh = kit.bin(without("git"), GOOD);
    const line = kit.check(shell, { fresh: [fresh], now: [now] }).if.find((l) => l.startsWith("git"));
    const typed = /칠 명령: `(.*)`$/.exec(line)[1];
    writeFileSync(join(kit.home, ".bashrc"), "");
    assert.equal(spawnSync("/bin/bash", ["-c", typed], { env: { HOME: kit.home, PATH: "/usr/bin:/bin" } }).status, 0);
    const rc = readFileSync(join(kit.home, shell === "zsh" ? ".zshrc" : process.platform === "darwin" ? ".bash_profile" : ".bashrc"), "utf8");
    const added = rc.trim().split("\n").at(-1);
    const out = kit.check(shell, { fresh: [fresh], rc: added });
    has(out.ok, /^git version/);
    has(out.ok, /^node v24/);
  });
});

test("새 셸이 설정 파일에서 끝나 버리면 된다고 적지 않음", async (t) => {
  for (const shell of RUNNERS.filter((r) => r !== "powershell")) await t.test(`${t.name}(${shell})`, lacks(shell), () => {
    const out = kit.check(shell, { fresh: [kit.bin(NAMES, GOOD)], rc: "exit 3" });
    has(out.no, /^node: `node -v` 셸이 끝까지 돌지 못함, 종료 3/);
    assert.deepEqual(out.ok, []);
  });
});

test("Windows 의 칠 명령은 있던 사용자 PATH 를 글자 그대로 두고 한 번만 더함", { skip: !PS && "PowerShell 이 없음" }, () => {
  const now = kit.bin(["git"], GOOD), line = kit.check("powershell", { fresh: [kit.bin(without("git"), GOOD)], now: [now] }).if.find((l) => l.startsWith("git"));
  const typed = /칠 명령: \(PowerShell 에서\) `(.*)`$/.exec(line)[1];
  const seat = "[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment',$true)", tell = "[Environment]::SetEnvironmentVariable('BANKER_NONE',$null,'User')";
  assert.ok(typed.includes(seat) && typed.endsWith(tell), typed);
  const key = `Software\\banker-test-${process.pid}`, file = join(kit.root, "path.ps1"), start = "%BANKER_T%\\bin;C:\\둘";
  const run = typed.replace(tell, "").replace(seat, () => WIN ? `[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('${key}',$true)` : "$fake");
  const fake = `$fake = [pscustomobject]@{ v = ''; kind = '' }
$fake | Add-Member ScriptMethod GetValue { param($n, $d, $o) $this.v }
$fake | Add-Member ScriptMethod SetValue { param($n, $x, $k) $this.v = $x; $this.kind = $k }
$fake | Add-Member ScriptMethod Close { }`;
  writeFileSync(file, `\ufeff${WIN ? `$fake = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('${key}')` : fake}
$fake.SetValue('Path', '${start}', 'ExpandString')
${run}
${run}
[IO.File]::WriteAllText('${join(kit.root, "path.txt")}', [string]$fake.GetValue('Path', '', 'DoNotExpandEnvironmentNames'))
${WIN ? `$fake.Close(); [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKey('${key}')` : ""}`);
  const r = spawnSync(PS, ["-NoProfile", "-NonInteractive", ...(WIN ? ["-ExecutionPolicy", "Bypass"] : []), "-File", file], { encoding: "utf8", env: { ...process.env, HOME: kit.home } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(join(kit.root, "path.txt"), "utf8"), `${start};${now}`);
});

test("PowerShell 파일은 5.1 이 한글을 읽도록 BOM 으로 시작하고, 어느 파일도 setx 를 주지 않음", () => {
  for (const f of ["new-shell.ps1", "setup-check.ps1"]) assert.equal(read(f).codePointAt(0), 0xfeff, f);
  for (const f of ["new-shell.ps1", "setup-check.ps1", "new-shell.sh", "setup-check.sh"]) assert.doesNotMatch(read(f), /setx/i, f);
  for (const f of ["new-shell.sh", "setup-check.sh"]) assert.ok(!read(f).includes("\r"), f);
});

test("SKILL.md 4절은 같은 확인 한 줄을 첫 답과 뒤의 물음에 다시 돌리고 보낼 글을 그대로 보내게 함", () => {
  const skill = readFileSync(join(HERE, "..", "SKILL.md"), "utf8").replace(/\r\n/g, "\n");
  const part = skill.slice(skill.indexOf("## 4. 검증"), skill.indexOf("## 함정"));
  assert.match(part, /뒤의 물음에도 아래 한 줄을 그때 다시 돌린다/);
  assert.match(part, /앞의 글을 기억으로 옮기지 않는다/);
  assert.match(part, /`\[다음 물음\]` 줄은 에이전트가 따를 지시이니 답에 넣지 않는다/);
  assert.match(part, /^bash "<S>\/scripts\/setup-check\.sh"$/m);
  assert.match(part, /powershell\.exe -NoProfile -ExecutionPolicy Bypass -File "<S>\/scripts\/setup-check\.ps1"$/m);
  assert.match(part, /`\[보낼 글\]` 과 `\[보낼 글 끝\]` 사이를 글자 그대로/);
  assert.match(part, /`setx PATH` 는 주지 않는다/);
  assert.match(part, /0 이 아닌 코드로 끝난 것만 적고[^\n]*설치 전 확인의 오류[^\n]*설치 실패가 아니다[^\n]*"실패한 설치 없음" 이라고 적는다/);
});
