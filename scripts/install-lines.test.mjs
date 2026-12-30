// 설치 안내의 줄이 빈 Rocky 8 에서 안 되던 것들과, Codex 가 받지 않는 마켓플레이스 주소가 다시 들어오면 실패한다(2026-12-26, 27 실측).
//   python311 이라는 dnf 모듈은 없다. nodejs:22 스트림의 nodejs 에는 npm 이 없다. ffmpeg 는 powertools(el9 는 crb)의 꾸러미를 쓴다.
//   headless shell 은 fontconfig 와 글꼴이 없으면 글자를 그리지 않으면서 종료 0 으로 끝난다.
//   playwright 의 install-deps 와 --with-deps 는 apt-get 만 부른다.
//   nvm 이 까는 Node 26 은 libatomic.so.1 이 없으면 뜨지 않는다.
//   readlink -f 에 준 java-21-openjdk* 는 링크와 판 폴더 두 자리에 맞아, JAVA_HOME 이 두 줄이 되고 alternatives 가 java 를 없앤다.
//   codex exec 0.179.0 은 rm -f, rm -rf 가 든 명령을 권한이 full 이어도 통째로 거절한다. 정리를 본일과 한 블록에 묶으면 본일도 안 된다. Windows 의 Remove-Item -Force 도 같다.
//   hyperframes init 은 현재 폴더에 my-video/ 를 만든다. 스킬셋은 skills update 만으로 깔리고, git 이 없으면 깔리지 않는다. doctor 는 스킬셋이 없어도 통과한다.
//   npm i -g 로 깐 모듈은 이름만 준 require 가 찾지 못한다(Node 가 전역 폴더를 보지 않음).
//   Homebrew 는 Intel Mac 의 묶음을 더 만들지 않는다. brew install graphviz 는 64개를 거의 다 소스부터 빌드해 40분을 넘겼다.
// 실제 세션에서 결과를 틀리게 만든 스킬 글도 끝에서 함께 본다(2026-12-27): 돌릴 수 있는 명령은 돌리고, 나머지는 꼭 있어야 할 말만 찾는다.
// 돌리기: node --test scripts/install-lines.test.mjs
import { strict as assert } from "node:assert";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, chownSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { decide, replyIn } from "../hooks/reply-check.mjs";
import { findPython } from "./test-fixtures/find-python.mjs";
import { pwshEnv } from "./test-fixtures/pwsh-env.mjs";
import { lacks, PS } from "./test-fixtures/setup-check-kit.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// 배포되는 폴더와 CI. 시험 파일은 뺀다.
const textFiles = (dir) => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
  const path = `${dir}/${e.name}`;
  if (e.isDirectory()) return e.name === "node_modules" ? [] : textFiles(path);
  return /\.(md|mjs|js|cjs|py|sh|json|ya?ml)$/.test(e.name) && !/\.test\./.test(e.name) ? [path] : [];
});
const FILES = ["README.md", ...["skills", "commands", "codex", "bin", "hooks", ".github"].flatMap(textFiles)];
const read = (file) => readFileSync(join(ROOT, file), "utf8").replace(/\r\n/g, "\n").replace(/\\\n\s*/g, " ");

// 함께 붙여 넣는 단위: 코드 블록 하나, 블록 밖에서는 한 줄. 주석 줄은 뺀다.
const unitsOf = (text) => {
  const blocks = [...text.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map((m) => m[1].split("\n").filter((l) => !/^\s*#/.test(l)).join("\n"));
  return [...blocks, ...text.replace(/```[^\n]*\n[\s\S]*?```/g, "").split("\n")];
};
const UNITS = FILES.flatMap((file) => unitsOf(read(file)).map((text) => ({ file, text })));
// 설치 명령 하나(다음 명령이나 주석, 따옴표 앞까지)와 그 단위 안의 자리
const installs = (text) => [...text.matchAll(/\b(?:dnf|apt|apt-get) (?:-y )?install\b[^\n;&|`#']*/g)].map((m) => ({ line: m[0], at: m.index }));
const names = (line) => line.split(/\s+/);
const where = ({ file, text }) => `${file}: ${text.trim().slice(0, 80)}`;
const section = (file, heading) => read(file).split(/\n(?=#{2,3} )/).find((s) => s.startsWith(heading)) || "";

test("찾는 방법이 안내의 줄을 실제로 봄", () => {
  const found = UNITS.flatMap(({ text }) => installs(text));
  assert.ok(found.length >= 25, `설치 명령 ${found.length}개`);
  assert.ok(found.some(({ line }) => names(line).includes("ffmpeg")) && found.some(({ line }) => names(line).includes("nss")));
});

test("Codex 에 마켓플레이스가 아닌 insane-search 저장소나 없어진 이름을 안내하지 않음", () => {
  assert.deepEqual(UNITS.filter(({ text }) => /marketplace add \S*fivetaku\/insane-search|\bgptaku-codex\b|\binsane-research-codex\b/.test(text)).map(where), []);
  assert.match(section("skills/setup-insane-search/SKILL.md", "## Codex CLI"), /^codex plugin marketplace add https:\/\/github\.com\/fivetaku\/gptaku_plugins\.git\ncodex plugin add insane-search@gptaku-plugins$/m);
});

// 세션이 한 줄로 묶은 import 가 첫 모듈에서 멈춘 것을 셋 다 없다고 답했고, 설정과 대화 기록에 닿는 일을 알리지 않았다(2026-12-28).
const INSANE = "skills/setup-insane-search/SKILL.md";
const blockWith = (lang, text) => [...read(INSANE).matchAll(/^( *)```(\w+)\n([\s\S]*?)^ *```$/gm)]
  .filter((m) => m[2] === lang && m[3].includes(text)).map((m) => m[3].replaceAll(`\n${m[1]}`, "\n").trimStart())[0] ?? "";

test("setup-insane-search 의 0단계 명령이 설치 전에 알릴 것을 출력하고, 그 글이 두 셸에서 같음", { skip: process.platform === "win32" && "bash 블록" }, () => {
  const bin = mkdtempSync(join(tmpdir(), "insane-notice-"));
  try {
    writeFileSync(join(bin, "curl"), "#!/bin/sh\nexit 28\n", { mode: 0o755 });
    const r = spawnSync("bash", ["-c", blockWith("bash", "GPTAKU_ROUTER")], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    assert.match(r.stdout, /^curl 종료 28$/m);
    const notice = r.stdout.trimEnd().split("\n").at(-1);
    for (const w of ["답에 그대로 옮길 줄(설치 명령보다 먼저, 마지막 보고에 다시): ", "gptaku-core", "세션 시작 때와 요청마다", "WebFetch 가 막히면", "GPTAKU_ROUTER=off", "settings.json", "SessionStart 훅", "지난 대화 기록을 읽"]) assert.ok(notice.includes(w), w);
    assert.ok(blockWith("powershell", "GPTAKU_ROUTER").includes(`\n'${notice}'\n`));
  } finally { rmSync(bin, { recursive: true, force: true }); }
});

test("setup-insane-search 의 Python 확인이 모듈마다 재고, python3 가 없거나 돌지 않으면 그렇다고 함", { skip: process.platform === "win32" && "bash 블록" }, () => {
  const bin = mkdtempSync(join(tmpdir(), "insane-py-"));
  const bash = spawnSync("bash", ["-c", "command -v bash"], { encoding: "utf8" }).stdout.trim();
  const say = (python3) => {
    rmSync(join(bin, "python3"), { force: true });
    if (python3) writeFileSync(join(bin, "python3"), `#!${bash}\ncase "$2" in\n${python3}\nesac\n`, { mode: 0o755 });
    return spawnSync(bash, ["-c", blockWith("bash", "for m in curl_cffi")], { encoding: "utf8", env: { PATH: bin, HOME: bin } }).stdout;
  };
  const none = "답에 그대로 옮길 줄: python3 가 PATH 에 없거나 실행되지 않음. 모듈은 확인하지 못함\n";
  try {
    assert.equal(say('*sys.version*) printf 3.6.8;;\n*"import yaml"*) printf 5.4;;\n*) exit 1;;'), "답에 그대로 옮길 줄: python3 3.6.8. import 됨: yaml 5.4. import 안 됨: curl_cffi, bs4\n");
    assert.equal(say("*sys.version*) printf 3.12.1;;\n*) printf 1.0;;"), "답에 그대로 옮길 줄: python3 3.12.1. import 됨: curl_cffi 1.0, yaml 1.0, bs4 1.0. import 안 됨: 없음\n");
    assert.equal(say("*sys.version*) printf 3.9.6;;\n*) exit 1;;"), "답에 그대로 옮길 줄: python3 3.9.6. import 됨: 없음. import 안 됨: curl_cffi, yaml, bs4\n");
    assert.equal(say(""), none);
    assert.equal(say("*) echo Python was not found; exit 49;;"), none, "Windows 의 Store 자리 표시 python3");
  } finally { rmSync(bin, { recursive: true, force: true }); }
});

test("Rocky 8 에 없는 python311 모듈을 켜거나 깔지 않음", () => {
  assert.deepEqual(UNITS.filter(({ text }) => /\bdnf\b[^\n]*\bmodule\b[^\n]*\b(?:python31\d|\S+\/common)\b/.test(text)).map(where), []);
  assert.match(section("skills/setup-python/SKILL.md", "## 1. Rocky Linux 8"), /^sudo dnf install -y python3\.11 python3\.11-pip$/m);
});

test("readlink 에 글롭을 주지 않음(두 자리에 맞으면 경로가 두 줄이 됨)", () => {
  assert.deepEqual(UNITS.filter(({ text }) => /\breadlink -f [^\s)]*\*/.test(text)).map(where), []);
  assert.match(section("skills/setup-java/SKILL.md", "## 1. Rocky Linux 8"), /^JAVA21_HOME=\$\(readlink -f \/usr\/lib\/jvm\/java-21-openjdk\)/m);
});

test("Rocky 8 의 java 는 꾸러미가 등록한 두 그룹을 고르기만 함(다시 등록하면 keytool 이 사라짐)", () => {
  assert.deepEqual(UNITS.filter(({ text }) => /\balternatives\s+--install\s+\S*\/java\s/.test(text)).map(where), []);
  const block = section("skills/setup-java/SKILL.md", "## 1. Rocky Linux 8");
  for (const c of ["java", "javac"]) assert.ok(block.includes(`\nsudo alternatives --set ${c} "$JAVA21_HOME/bin/${c}"`), c);
  assert.match(block, /^for c in java javac keytool; do \[ "\$\(readlink -f \/usr\/bin\/\$c\)" = "\$JAVA21_HOME\/bin\/\$c" \]/m);
  // headless 만 다시 깔면 javac 와 jar 가 사라진다(Rocky 8, 9 실측)
  assert.match(block, /`family` 가 없을 때만 한다[^\n]*사용자의 확인을 받은 뒤 돌린다/);
  assert.match(block, /^sudo alternatives --remove java [^\n]* && sudo dnf reinstall -y java-21-openjdk-headless java-21-openjdk-devel$/m);
});

test("setup-java 의 Ubuntu 와 Debian 블록은 java, javac, keytool 을 묻지 않고 함께 21 로 고름", { skip: process.platform === "win32" && "bash 블록" }, (t) => {
  assert.deepEqual(UNITS.filter(({ text }) => /\balternatives --config\b/.test(text)).map(where), [], "--config 는 답을 기다려 물을 수 없는 실행에서 멈춤");
  const dir = mkdtempSync(join(tmpdir(), "banker-alternatives-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, body] of [["sudo", 'exec "$@"'], ["dpkg", "echo amd64"], ["update-alternatives", 'echo "$*"']]) {
    writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
  }
  for (const [heading, home] of [["## 2. Ubuntu", "/usr/lib/jvm/java-21-openjdk-amd64"], ["## 3. Debian", "/usr/lib/jvm/temurin-21-jdk-amd64"]]) {
    const lines = section("skills/setup-java/SKILL.md", heading).split("\n").filter((l) => /^export JAVA_HOME=|update-alternatives/.test(l)).join("\n");
    const r = spawnSync("/bin/bash", ["--norc", "-c", lines], { encoding: "utf8", env: { PATH: `${dir}:/usr/bin:/bin` } });
    assert.equal(r.stdout, ["java", "javac", "keytool"].map((c) => `--set ${c} ${home}/bin/${c}\n`).join(""), heading);
  }
});

test("setup-java 는 판이 바뀌어도 남는 JAVA_HOME 을 적고, 다시 돌리면 rc 의 옛 값을 고침", { skip: process.platform === "win32" && "bash 블록" }, (t) => {
  assert.match(section("skills/setup-java/SKILL.md", "## 1. Rocky Linux 8"), /^export JAVA_HOME=\/usr\/lib\/jvm\/java-21-openjdk(?: |$)/m);
  const home = mkdtempSync(join(tmpdir(), "banker-java-rc-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const jdk = join(home, "java-21-openjdk");
  mkdirSync(join(jdk, "bin"), { recursive: true });
  writeFileSync(join(jdk, "bin/javac"), "#!/bin/sh\n");
  chmodSync(join(jdk, "bin/javac"), 0o755);
  const block = readFileSync(join(ROOT, "skills/setup-java/SKILL.md"), "utf8").match(/## rc 마커 공통[\s\S]*?```bash\n([\s\S]*?)```/)[1];
  const real = join(home, "dotfiles-bashrc");
  symlinkSync(real, join(home, ".bashrc"));
  writeFileSync(join(home, "uname"), "#!/bin/sh\necho Linux\n");
  chmodSync(join(home, "uname"), 0o755);
  const run = (value) => spawnSync("/bin/bash", ["--norc", "-c", block], { encoding: "utf8", env: { HOME: home, PATH: `${home}:/usr/bin:/bin`, SHELL: "/bin/bash", JAVA_HOME: value } });
  const rc = (value) => `# 내 설정\nexport JAVA_HOME="/mine"\n\n### BANKER_JAVA_BEGIN ###\nexport JAVA_HOME="${value}"\nexport PATH="$JAVA_HOME/bin:$PATH"\n### BANKER_JAVA_END ###\n`;
  writeFileSync(real, '# 내 설정\nexport JAVA_HOME="/mine"\n');
  assert.match(run("/usr/lib/jvm/gone").stdout, /^답에 그대로 옮길 줄: [^\n]*적지 않음\(JAVA_HOME 이 JDK 가 아님/);
  assert.equal(readFileSync(real, "utf8"), '# 내 설정\nexport JAVA_HOME="/mine"\n', "JDK 가 아닌 값은 적지 않음");
  for (let i = 0; i < 2; i++) {
    run(jdk);
    assert.equal(readFileSync(real, "utf8"), rc(jdk), "한 번만 적음");
  }
  writeFileSync(real, `${rc("/usr/lib/jvm/java-21-openjdk-21.0.11.0.10-1.el8_10.x86_64")}alias ll='ls -l'\n`);
  run(jdk);
  assert.equal(readFileSync(real, "utf8"), `${rc(jdk)}alias ll='ls -l'\n`, "블록 안의 값만 고치고 링크와 나머지는 그대로");
});

// 블록이 어느 쪽이었는지 찍지 않으면, 이번에 더하고도 이미 있던 것이라고 보고한다(setup-tmux 의 safe.directory 에서 실제로 있었음, 2026-12-29)
const RC_CASES = {
  "setup-node": [/^RC_FILE=[\s\S]*?^printf [^\n]*$/m, "nvm 을 읽는 블록"], "setup-python": [/^RC_FILE=[\s\S]*?^printf [^\n]*$/m, "~/.local/bin 을 PATH 에 넣는 블록"],
  "setup-java": [/^RC_FILE=[\s\S]*?^printf [^\n]*$/m, "JAVA_HOME="], "setup-playwright": [/^export PLAYWRIGHT_BROWSERS_PATH=[\s\S]*?^printf [^\n]*$/m, "PLAYWRIGHT_BROWSERS_PATH 줄"],
};
for (const [name, [cut, what]] of Object.entries(RC_CASES)) for (const sh of ["/bin/bash", "/bin/zsh"]) {
  test(`${name}(${sh}): 셸 설정 파일에 더했는지, 전부터 있었는지, 쓰지 못했는지를 나눠 냄`, { skip: process.platform === "win32" ? "bash 블록" : !existsSync(sh) && `${sh} 가 없음` }, (t) => {
    const script = cut.exec(readFileSync(join(ROOT, `skills/${name}/SKILL.md`), "utf8"))[0];
    const home = mkdtempSync(join(tmpdir(), "banker rc-")), rc = join(home, ".bashrc");
    t.after(() => rmSync(home, { recursive: true, force: true }));
    for (const f of [".nvm/nvm.sh", "jdk/bin/javac", "jdk2/bin/javac"]) { mkdirSync(dirname(join(home, f)), { recursive: true }); writeFileSync(join(home, f), "#!/bin/sh\n", { mode: 0o755 }); }
    writeFileSync(join(home, "uname"), "#!/bin/sh\necho Linux\n", { mode: 0o755 });
    const go = (jdk = "jdk") => {
      const r = spawnSync(sh, [sh.endsWith("zsh") ? "-f" : "--norc", "-c", script], { encoding: "utf8", env: { HOME: home, PATH: `${home}:/usr/bin:/bin`, SHELL: "/bin/bash", JAVA_HOME: join(home, jdk) } });
      const said = r.stdout.trimEnd().split("\n");
      assert.deepEqual([r.status, said.length], [0, 1], r.stdout + r.stderr);
      assert.ok(said[0].startsWith(`답에 그대로 옮길 줄: ${rc}: `), said[0]);
      return said[0].slice(`답에 그대로 옮길 줄: ${rc}: `.length);
    };
    const first = go(), once = readFileSync(rc, "utf8");
    // setup-node 와 setup-python 은 설치 스크립트가 더한 줄까지 rc_added 가 모아 되돌리는 법과 함께 냄
    assert.ok(first.startsWith("이번에 ") && first.includes(what) && (/^setup-(?:node|python)$/.test(name) ? first.endsWith("더함") : first.includes("더함. 되돌리려면 ")), first);
    assert.match(go(), /^이 명령 전에 이미 .*바꾸지 않음$/);
    assert.equal(readFileSync(rc, "utf8"), once, "두 번 더하지 않음");
    if (name === "setup-java") {
      assert.equal(go("jdk2"), `전부터 있던 블록의 JAVA_HOME 값만 "${join(home, "jdk2")}" 로 고침. 앞의 값: "${join(home, "jdk")}"`);
      assert.equal(go("none"), `적지 않음(JAVA_HOME 이 JDK 가 아님: '${join(home, "none")}')`);
      writeFileSync(rc, "### BANKER_JAVA_BEGIN ###\n### BANKER_JAVA_END ###\n");
      assert.match(go(), /^전부터 있던 블록의 JAVA_HOME 을 고치지 못함\(앞의 값: 없음\)$/);
    }
    if (name === "setup-playwright") {
      const own = `export A=secret PLAYWRIGHT_BROWSERS_PATH="/srv/own"; export B=secret\n`;
      writeFileSync(rc, own);
      const other = go();
      assert.equal(other, `이 명령 전에 이미 다른 자리(/srv/own)가 적혀 있어 바꾸지 않음. 새 터미널은 그 자리를 보고, 이번에 받는 자리는 ${home}/.cache/ms-playwright`);
      assert.equal(readFileSync(rc, "utf8"), own);
      for (const same of [`'${home}/.cache/ms-playwright'`, '"${HOME}/.cache/ms-playwright"   # 내 자리', "~/.cache/ms-playwright"]) { writeFileSync(rc, `export PLAYWRIGHT_BROWSERS_PATH=${same}\n`); assert.match(go(), /^이 명령 전에 이미 같은 자리/, same); }
      writeFileSync(rc, "# PLAYWRIGHT_BROWSERS_PATH=/old\n");
      assert.match(go(), /^이번에 /, "주석은 적힌 자리가 아님");
    }
    if (name === "setup-node") { rmSync(join(home, ".nvm"), { recursive: true }); assert.equal(go(), "적지 않음(nvm 이 깔리지 않음)"); mkdirSync(join(home, ".nvm")); writeFileSync(join(home, ".nvm/nvm.sh"), "\n"); }
    rmSync(rc); mkdirSync(rc); // 쓸 수 없는 자리
    assert.match(go(), /쓰지 못함\(오류는 이 명령 출력의 앞줄\)$/);
  });
}

test("설정 파일은 셸과 OS 를 보고 고르고, 세 스킬이 같은 줄을 씀", { skip: process.platform === "win32" && "bash 블록" }, async (t) => {
  const pick = (name) => /^RC_FILE=[^\n]*\ncase [\s\S]*?\nesac$/m.exec(readFileSync(join(ROOT, `skills/${name}/SKILL.md`), "utf8").replace(/\r\n/g, "\n"))?.[0];
  const script = pick("setup-node");
  assert.ok(script);
  for (const name of ["setup-python", "setup-java"]) assert.equal(pick(name), script, name);
  const dir = mkdtempSync(join(tmpdir(), "banker-rc-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let made = 0;
  const chosen = (sh, os, shell, files = [], zdotdir = "") => {
    const home = join(dir, `h${++made}`);
    mkdirSync(home);
    writeFileSync(join(home, "uname"), `#!/bin/sh\necho ${os}\n`);
    chmodSync(join(home, "uname"), 0o755);
    for (const f of files) writeFileSync(join(home, f), "");
    const r = spawnSync(sh, [...(sh.endsWith("zsh") ? ["-f"] : ["--norc"]), "-c", `${script}\nprintf %s "$RC_FILE"`], { encoding: "utf8", env: { HOME: home, PATH: `${home}:/usr/bin:/bin`, SHELL: shell, ...(zdotdir && { ZDOTDIR: zdotdir }) } });
    return r.stdout.replace(`${home}/`, "") + r.stderr;
  };
  for (const sh of ["/bin/bash", "/bin/zsh"]) await t.test(`${t.name}(${sh})`, lacks(sh), () => {
    assert.equal(chosen(sh, "Darwin", "/bin/zsh"), ".zshrc");
    assert.equal(chosen(sh, "Darwin", ""), ".zshrc", "SHELL 이 비면 macOS 의 기본 셸");
    assert.equal(chosen(sh, "Darwin", "/bin/zsh", [], "/z"), "/z/.zshrc");
    assert.equal(chosen(sh, "Darwin", "/bin/bash"), ".bash_profile");
    assert.equal(chosen(sh, "Darwin", "/bin/bash", [".profile"]), ".profile", "새 .bash_profile 이 .profile 을 가리지 않음");
    assert.equal(chosen(sh, "Darwin", "/bin/bash", [".profile", ".bash_profile"]), ".bash_profile");
    assert.equal(chosen(sh, "Linux", "/bin/bash"), ".bashrc");
    assert.equal(chosen(sh, "Linux", ""), ".bashrc");
    assert.equal(chosen(sh, "Linux", "/usr/bin/zsh"), ".zshrc");
  });
  // 대화형 셸이 아니면 앞에서 끝나는 .bashrc(Ubuntu 의 기본)로는 nvm 이 잡히지 않음
  const nvm = unitsOf(read("skills/setup-node/SKILL.md")).find((u) => u.includes("nvm install --lts"));
  assert.match(nvm.split("nvm install --lts")[0], /\. "\$HOME\/\.nvm\/nvm\.sh"[^\n]*\n\s*$/);
});

test("nvm 으로 Node 를 깔기 전에 libatomic 을 보고, 끝에 node 를 실제로 띄움", () => {
  const file = "skills/setup-node/SKILL.md";
  for (const [heading, install] of [["## 1. Rocky Linux 8", "dnf install -y libatomic"], ["## 2. Ubuntu", "apt install -y libatomic1"], ["## 3. Debian", "apt install -y libatomic1"]]) {
    const [, sudo, name] = /^(.* -y) (\S+)$/.exec(install), text = section(file, heading);
    assert.ok(text.includes(`for p in curl git ${name}; do`) && text.includes("libatomic*) /sbin/ldconfig -p | grep -q 'libatomic\\.so\\.1' ;;") && text.includes(`sudo ${sudo} "$p"`), heading);
  }
  assert.match(unitsOf(read(file)).find((unit) => unit.includes("nvm install --lts")).trim().split("\n").at(-1), /^node -v && npm -v \|\| \{ echo "[^"]+"; false; \}$/);
  // 다른 스킬이 nvm 줄을 바로 적으면 같은 줄에서 그 확인으로 잇는다. commands 와 Codex 는 setup-node 를 부른다
  const others = linesWith(/\bnvm install --lts\b/).filter((line) => line.file.startsWith("skills/") && line.file !== file);
  assert.ok(others.length >= 2, `다른 스킬의 nvm 줄 ${others.length}개`);
  assert.deepEqual(others.filter(({ text }) => !/setup-node[^\n]*libatomic/.test(text)).map(where), []);
});

// 이번에 dnf 로 깐 libatomic 을 "이미 있었습니다" 라고 답한 세션이 있었다. 딸린 꾸러미를 까는 줄은 셋 가운데 무엇인지 스스로 찍는다
const KINDS = [["skills/setup-node/SKILL.md", "## 1. Rocky Linux 8"], ["skills/setup-node/SKILL.md", "## 2. Ubuntu"], ["skills/setup-node/SKILL.md", "## 3. Debian"], ["skills/setup-java/SKILL.md", "## 3. Debian 12"],
  ["skills/setup-sandbox/SKILL.md", "### Rocky Linux 8"], ["skills/setup-sandbox/SKILL.md", "### Ubuntu"], ["skills/setup-sandbox/SKILL.md", "### Debian 12"]];
test("딸린 꾸러미를 까는 줄은 이번에 깖, 이미 있었음, 못 깖을 이름마다 찍음", { skip: process.platform !== "linux" && "dnf, apt 의 줄" }, async (t) => {
  for (const [file, heading] of KINDS) {
    const block = /^for p in ([^;]+); do[^]*?\ndone$/m.exec(section(file, heading)), names = block[1].split(" ");
    const dir = mkdtempSync(join(tmpdir(), "banker-kinds-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    // 첫 이름은 있던 것, 둘째는 깔리는 것, 셋째는 깔리지 않는 것. has 는 깔린 이름의 파일을 봄
    const has = `[ -e "${dir}/has-$n" ]`;
    const fakes = { sudo: `for n; do :; done; case $n in ${names[1]}) : > "${dir}/has-$n" ;; *) exit 1 ;; esac`, rpm: `n=$2; ${has}`, dpkg: `n=$2; ${has} && echo "Status: install ok installed"`, grep: 'exec /usr/bin/grep "$@"' };
    for (const [name, sh] of Object.entries(fakes)) writeFileSync(join(dir, name), `#!/bin/sh\n${sh}\n`, { mode: 0o755 });
    writeFileSync(join(dir, `has-${names[0]}`), "");
    // command -v 와 ldconfig 로 보는 줄(setup-node)도 같은 파일을 보게 함
    const text = block[0].replace("/sbin/ldconfig -p | grep -q 'libatomic\\.so\\.1'", `[ -e "${dir}/has-$p" ]`).replace('command -v "$p" >/dev/null', `[ -e "${dir}/has-$p" ]`);
    for (const sh of SHELLS) await t.test(`${t.name}(${sh}, ${file} ${heading})`, lacks(sh), () => {
      // 진짜 sudo 에 닿지 않게: PATH 는 가짜 폴더뿐이고, 설정 파일을 읽지 않음(bash 는 표준 입력이 소켓이면 .bashrc 를 읽음)
      const r = spawnSync(sh, [sh.endsWith("zsh") ? "-f" : "--norc", "-c", text], { encoding: "utf8", env: { HOME: dir, PATH: dir } });
      assert.equal(r.stdout, names.map((n, i) => `답에 그대로 옮길 줄: ${n}: ${["이미 있었음", "이번에 깖", "못 깖"][i]}\n`).join(""), `${file} ${heading} ${sh}\n${r.stderr}`);
      rmSync(join(dir, `has-${names[1]}`), { force: true });
    });
  }
  assert.match(section("skills/setup-node/SKILL.md", "## 1. Rocky Linux 8"), /찍힌 세 줄을 보고에 글자 그대로 넣는다/);
  for (const name of ["pipx", "uv"]) assert.match(read("skills/setup-python/SKILL.md"), new RegExp(`if has ${name}; then L="이미 있었음"; else\\n[^]*?\\nhas ${name} && L="이번에 깖" \\|\\| L="못 깖"\\nfi\\necho "답에 그대로 옮길 줄: ${name}: \\$L"\\n`));
  assert.match(read("skills/motion-graphic-setup/SKILL.md"), /if command -v npm >\/dev\/null; then L="nodejs 에 딸려 옴"; elif sudo dnf install -y npm; then L="이번에 깖"; else L="못 깖"; fi && echo "답에 그대로 옮길 줄: npm: \$L"/);
});

// 22 이상의 node 와 npm 이 있는데 nvm 이 없다고 nvm 과 새 LTS 를 깔아 기본 버전과 rc 파일을 바꾼 세션이 있었다(2026-12-28).
// 설치 스킬의 0절 명령을 가짜 도구만 든 폴더에서 돌려, 찍힌 판정 줄을 본다. 내려받지 않는다.
const WINDOWS = process.platform === "win32";
const SHELLS = WINDOWS ? ["powershell"] : ["/bin/bash", "/bin/zsh"];
const firstBlock = (text) => new RegExp(`\`\`\`${WINDOWS ? "powershell" : "bash"}\\n([\\s\\S]*?)\`\`\``).exec(text)[1];
/** 0절의 감지. Windows 에서는 0절이 부르는 detect.ps1 의 글 */
const detection = (file) => (WINDOWS ? read(file.replace("SKILL.md", "scripts/detect.ps1")).replace(/^\uFEFF/, "") : firstBlock(section(file, "## 0. 감지")));
const branches = (file) => read(file).split("### 네트워크 확인")[0]; // 판정 뒤의 갈래는 네트워크 확인보다 앞에 있어야 함
/** tools: { "폴더/이름": 내는 글 | null(실행되지 않음) }. env 의 HOME 은 가짜 폴더로 풀림. 판정 줄만, 가짜 폴더를 뗀 채로 돌려줌 */
function judge(t, shell, block, tools, env = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "banker-judge-")));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const put = (name, says) => {
    const at = join(home, WINDOWS ? `${name}.cmd` : name);
    mkdirSync(dirname(at), { recursive: true });
    if (WINDOWS) writeFileSync(at, says === null ? "@exit /b 1\r\n" : `@echo ${says}\r\n`);
    else writeFileSync(at, says === null ? "#!/bin/sh\necho 'no runtime' >&2\nexit 1\n" : `#!/bin/sh\necho '${says}'\n`, { mode: 0o755 });
  };
  for (const [name, says] of Object.entries({ ...(WINDOWS ? {} : { uname: "Darwin" }), ...tools })) put(name, says);
  const more = Object.fromEntries(Object.entries(env).map(([k, v]) => [k, v.replaceAll("HOME", home)]));
  let r;
  if (WINDOWS) {
    const sys = `${process.env.SystemRoot}\\System32`, path = `${home};${sys}`;
    const code = `[Console]::OutputEncoding = [Text.Encoding]::UTF8\nSet-Variable HOME $env:T_HOME -Force\n${block}`;
    r = spawnSync(`${sys}\\WindowsPowerShell\\v1.0\\powershell.exe`, ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(code, "utf16le").toString("base64")],
      { encoding: "utf8", env: { ...process.env, Path: path, PATH: path, T_HOME: home, ...more } });
  } else r = spawnSync(shell, [shell.endsWith("zsh") ? "-f" : "--norc", "-c", block], { encoding: "utf8", env: { HOME: home, PATH: home, ...more } });
  const lines = r.stdout.split(/\r?\n/).filter((l) => l.startsWith("판정: ")).map((l) => l.replaceAll(`${home}${WINDOWS ? "\\" : "/"}`, "").replaceAll(".cmd", "").replaceAll("\\", "/"));
  assert.ok(lines.length, `판정 줄이 없음\n${r.stdout}\n${r.stderr}`);
  return lines.join("\n");
}

test("setup-node 의 감지가 node 22 이상과 npm 이 돌면 깔지 않음으로, 아니면 설치 필요로 판정함", async (t) => {
  const file = "skills/setup-node/SKILL.md";
  const block = firstBlock(section(file, "## 0. 감지"));
  const need = (node, npm) => `판정: 설치 필요 - node ${node}, npm ${npm} (node 22 이상과 npm 이 함께 있어야 함)`;
  for (const sh of SHELLS) await t.test(`${t.name}(${sh})`, lacks(sh), () => {
    const say = (node, npm) => judge(t, sh, block, { ...(node && { node }), ...(npm && { npm }) });
    for (const v of ["v22.23.3", "v26.15.1", "v100.0.0"]) assert.equal(say(v, "10.9.9"), `판정: 이미 있음 - 아무것도 깔지 않음. node ${v} (node), npm 10.9.9 (npm)`);
    for (const v of ["v21.7.3", "v18.20.8", "v8.17.0", "v2.5.0"]) assert.equal(say(v, "10.9.9"), need(v, "10.9.9"));
    assert.equal(say("v22.23.3", ""), need("v22.23.3", "없음"), "npm 이 없음");
    assert.equal(say("", ""), need("없음", "없음"));
  });
  assert.match(branches(file), /\n- \*\*`판정: 이미 있음` 이면 깔지 않고 바로 검증 절의 한 줄을 돌려 그 글을 보낸다\.\*\* nvm 이 없어도[^\n]*rc 파일을 바꾸지 않는다/);
});

// nvm-windows 만 있는 기기의 Git Bash 에서 nvm=미설치 로 찍어, 함께 깔지 말라는 winget 의 Node 를 깔 수 있었다
test("setup-node 의 감지가 nvm-windows 만 있으면 winget 으로 깔지 말고 nvm 으로 깔라고 두 셸에서 같게 판정함", async (t) => {
  const part = section("skills/setup-node/SKILL.md", "## 0. 감지"), code = (lang) => new RegExp(`\`\`\`${lang}\\n([\\s\\S]*?)\`\`\``).exec(part)[1];
  const need = "판정: 설치 필요 - node 없음, npm 없음 (node 22 이상과 npm 이 함께 있어야 함)", want = `${need}. nvm-windows 가 있으니 winget 으로 깔지 않고, 네트워크 확인 뒤 5절의 nvm 명령 둘(install lts, use)만 침`;
  const have = "판정: 이미 있음 - 아무것도 깔지 않음. node v22.23.3 (node), npm 10.9.9 (npm)", node = { node: "v22.23.3", npm: "10.9.9" };
  if (!WINDOWS) for (const sh of SHELLS) await t.test(`${t.name}(${sh})`, lacks(sh), () => {
    const say = (tools) => judge(t, sh, code("bash"), tools);
    for (const uname of ["MINGW64_NT-10.0-19045", "MSYS_NT-10.0-19045"]) assert.deepEqual([say({ uname, nvm: "1.2.2" }), say({ uname }), say({ uname, nvm: "1.2.2", ...node })], [want, need, have], uname);
    assert.equal(say({ uname: "Linux", nvm: "1.2.2" }), need, "Windows 가 아니면 nvm-windows 라고 하지 않음");
    assert.equal(judge(t, sh, `nvm() { :; }\n${code("bash")}`, { uname: "MINGW64_NT-10.0-19045" }), need, "nvm.sh 의 함수는 nvm-windows 가 아님");
  });
  await t.test(`${t.name}(powershell)`, lacks("powershell"), () => {
    const { home, env } = pwshEnv(), file = join(home, "node.ps1");
    t.after(() => rmSync(home, { recursive: true, force: true }));
    for (const [tools, says] of [[["nvm"], want], [[], need], [["nvm", "node", "npm.cmd"], have.replace("(npm)", "(npm.cmd)")]]) {
      const fake = `function Get-Command([string]$Name) { if ($Name -in @(${tools.map((n) => `'${n}'`).join(", ")})) { [pscustomobject]@{ Source = $Name } } }\nfunction winget { }\nfunction nvm { '1.2.2' }\nfunction node { 'v22.23.3' }\nfunction npm.cmd { '10.9.9' }`;
      writeFileSync(file, `\ufeff[Console]::OutputEncoding = [Text.Encoding]::UTF8\n${fake}\n${code("powershell")}\n`);
      const r = spawnSync(PS, ["-NoProfile", "-NonInteractive", ...(WINDOWS ? ["-ExecutionPolicy", "Bypass"] : []), "-File", file], { encoding: "utf8", env });
      assert.deepEqual([r.stdout.split(/\r?\n/).filter((l) => l.startsWith("판정: ")), r.stderr], [[says], ""]);
    }
  });
  assert.match(section("skills/setup-node/SKILL.md", "## 5. Windows"), /\nnvm-windows 가 이미 있으면[^\n]*winget 줄은 치지 않고/);
});

// 설치 줄이 curl 과 git 을 묶어 깔아, 이미 있던 curl 을 이번에 깔았다고 적은 보고가 있었다
test("setup-node 의 감지가 curl 과 git 을 설치 전에 있던 것과 없던 것으로 나눠 찍고, 없는 것만 깖", { skip: WINDOWS && "bash 블록" }, async (t) => {
  const file = "skills/setup-node/SKILL.md", block = firstBlock(section(file, "## 0. 감지"));
  for (const sh of SHELLS) await t.test(`${t.name}(${sh})`, lacks(sh), () => {
    for (const [have, want] of [[["curl"], " curl. 없던 것: git"], [["curl", "git"], " curl git. 없던 것: 없음"], [[], " 없음. 없던 것: curl git"]]) {
      const home = mkdtempSync(join(tmpdir(), "banker-had-"));
      t.after(() => rmSync(home, { recursive: true, force: true }));
      for (const n of ["uname", ...have]) writeFileSync(join(home, n), "#!/bin/sh\necho Darwin\n", { mode: 0o755 });
      const r = spawnSync(sh, [sh.endsWith("zsh") ? "-f" : "--norc", "-c", block], { encoding: "utf8", env: { HOME: home, PATH: home } });
      assert.ok(r.stdout.includes(`\n답에 그대로 옮길 줄: 설치 전에 PATH 에 있던 것:${want}\n`), r.stdout + r.stderr);
    }
  });
  // 없는 것만 까는지는 "딸린 꾸러미를 까는 줄" 시험이 돌려 본다
  assert.equal(read(file).match(/^for p in curl git libatomic1?; do/gm).length, 3);
});

test("motion-graphic-setup 의 감지가 Node, ffmpeg, git 을 따로 판정함", async (t) => {
  const file = "skills/motion-graphic-setup/SKILL.md";
  const block = firstBlock(section(file, "## 0. 감지"));
  const all = { node: "v22.23.3", npm: "10.9.9", ffmpeg: "ffmpeg version 7.1", ffprobe: "ffprobe version 7.1", git: "git version 2.43.0" };
  const node = "판정: 이미 있음 - Node(1절을 하지 않음). node v22.23.3, npm 10.9.9", ff = "판정: 이미 있음 - ffmpeg, ffprobe(2절을 하지 않음)", git = "판정: 이미 있음 - git";
  for (const sh of SHELLS) await t.test(`${t.name}(${sh})`, lacks(sh), () => {
    const say = (tools, env) => judge(t, sh, block, tools, env).split("\n");
    assert.deepEqual(say(all), [node, ff, git]);
    const { ffmpeg, ffprobe, ...noFf } = all; // ffmpeg 이 없다고 Node 까지 깔지 않음
    assert.deepEqual(say(noFf), [node, "판정: 설치 필요 - ffmpeg(2절). 돌지 않는 것: ffmpeg ffprobe", git]);
    assert.deepEqual(say({ ...noFf, ffmpeg }), [node, "판정: 설치 필요 - ffmpeg(2절). 돌지 않는 것: ffprobe", git]);
    assert.deepEqual(say({ ...noFf, "own/ffmpeg": ffmpeg, "own/ffprobe": ffprobe }, { HYPERFRAMES_FFMPEG_PATH: "HOME/own/ffmpeg", HYPERFRAMES_FFPROBE_PATH: "HOME/own/ffprobe" }), [node, ff, git]);
    assert.deepEqual(say({ ...all, node: "v20.19.0", git: null }), ["판정: 설치 필요 - Node(1절). node v20.19.0, npm 10.9.9 (node 22 이상과 npm 이 함께 있어야 함)", ff, "판정: 설치 필요 - git(3절의 표)"]);
  });
  assert.match(branches(file), /\*\*판정은 도구마다 따로다\.\*\* `이미 있음` 인 도구의 설치 절은 하지 않고/);
  assert.match(section(file, "## 1. Node"), /`설치 필요 - Node` 일 때만 이 절을 한다\. 22 이상의 Node 가 이미 돌면 새 판을 깔거나 기본 버전을 바꾸지 않는다/);
});

const JAVA = "skills/setup-java/SKILL.md";
test("setup-java 의 감지가 21 이상의 JDK 가 있으면 깔지 않고, JAVA_HOME 만 틀린 것을 따로 판정함", async (t) => {
  // 이 PC 의 레지스트리가 아니라 시험이 준 값을 보게 함
  const block = detection(JAVA).replace("[Environment]::GetEnvironmentVariable('JAVA_HOME', 'User')", "$env:JAVA_HOME").replace("[Environment]::GetEnvironmentVariable('JAVA_HOME', 'Machine')", "$null");
  const jdk = (v, at = "") => ({ [`${at}java`]: `openjdk version "${v}" 2026-10-20`, [`${at}javac`]: `javac ${v}` });
  for (const sh of SHELLS) await t.test(`${t.name}(${sh})`, lacks(sh), () => {
    const say = (tools, JAVA_HOME = "") => judge(t, sh, block, tools, { JAVA_HOME });
    for (const v of ["21.0.11", "25", "25.0.1"]) assert.match(say({ ...jdk(v), ...jdk(v, "jdk/bin/") }, "HOME/jdk"), new RegExp(`^판정: 이미 있음 - 아무것도 깔지 않음\\. java ${v} \\(java\\), javac ${v} \\(javac\\), JAVA_HOME \\S*jdk \\(그 안의 javac ${v}\\)$`));
    const only = /^판정: 이미 있음 - JDK 는 깔지 않고 JAVA_HOME 만 맞춤\(바꾸는 것은 [^)]+ 하나\)\. java 21\.0\.11 /;
    assert.match(say(jdk("21.0.11")), only, "JAVA_HOME 이 없음");
    assert.match(say(jdk("21.0.11"), "HOME/gone"), only, "JAVA_HOME 이 없는 폴더");
    assert.match(say({ ...jdk("21.0.11"), ...jdk("1.8.0_482", "old/bin/") }, "HOME/old"), only, "JAVA_HOME 이 옛 JDK");
    if (!WINDOWS) {
      const at = "jvm/java-21-openjdk-21.0.11.0.10-1.el8.x86_64";
      assert.match(say({ ...jdk("21.0.11"), ...jdk("21.0.11", `${at}/bin/`) }, `HOME/${at}`), only, "dnf update 뒤에 없어지는 폴더");
      assert.match(say({ ...jdk("21.0.11"), ...jdk("21.0.11", "jvm/java-21-openjdk-amd64/bin/") }, "HOME/jvm/java-21-openjdk-amd64"), /^판정: 이미 있음 - 아무것도/, "Debian 의 폴더");
    }
    const need = /^판정: 설치 필요 - /;
    for (const v of ["1.8.0_482", "17.0.9"]) assert.match(say({ ...jdk(v), ...jdk(v, "jdk/bin/") }, "HOME/jdk"), need, v);
    assert.match(say({ java: jdk("21.0.11").java }), /^판정: 설치 필요 - java 21\.0\.11 \(java\), javac 없음, /, "JRE 만 있음");
    assert.match(say({ java: jdk("21.0.11").java, javac: "javac 1.8.0_482" }), need, "java 와 javac 의 판이 다름");
    assert.match(say({ java: null, javac: null }), /^판정: 설치 필요 - java 없음, javac 없음, JAVA_HOME 미설정/, "macOS 의 스텁");
    assert.match(say({}), need);
  });
  assert.match(branches(JAVA), /\n- \*\*`판정: 이미 있음 - 아무것도 깔지 않음` 이면 깔지 않고 바로 검증 절의 한 줄을 돌려 그 글을 보낸다\.\*\*[^\n]*\n- \*\*`판정: 이미 있음 - JDK 는 깔지 않고 JAVA_HOME 만 맞춤` 이면\*\* 1~5절을 하지 않고/);
});

// Claude Code 의 Windows 세션은 Bash 도구만 있어, Git Bash 로 bash 블록을 쳐 py 로만 부르는 Python 을 "없음" 으로 읽고 깔 수 있었다(2026-12-28).
test("setup-python, setup-java 의 bash 감지 블록은 Windows 의 Git Bash 에서 스스로 판정하지 않고 detect.ps1 의 판정을 냄", { skip: WINDOWS && "가짜 uname 이 sh 스크립트" }, async (t) => {
  for (const skill of ["setup-python", "setup-java"]) {
    const file = `skills/${skill}/SKILL.md`, call = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<S>/scripts/detect.ps1"', part = section(file, "## 0. 감지");
    assert.ok(part.includes(`\n\`\`\`powershell\n[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${call}\n\`\`\`\n`), file);
    assert.ok(existsSync(join(ROOT, "skills", skill, "scripts/detect.ps1")));
    for (const sh of SHELLS) await t.test(`${t.name}(${sh}, ${skill})`, lacks(sh), () => {
      for (const os of ["MINGW64_NT-10.0-19045", "MSYS_NT-10.0-19045"]) {
        const home = realpathSync(mkdtempSync(join(tmpdir(), "banker-gitbash-")));
        t.after(() => rmSync(home, { recursive: true, force: true }));
        for (const [name, body] of [["uname", `echo ${os}`], ["powershell.exe", 'echo "ps1: $*"']]) writeFileSync(join(home, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
        const r = spawnSync(sh, [sh.endsWith("zsh") ? "-f" : "--norc", "-c", firstBlock(part).replaceAll("<S>", "/s k")], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { HOME: home, PATH: home } });
        assert.deepEqual([r.status, r.stdout, r.stderr], [0, "ps1: -NoProfile -ExecutionPolicy Bypass -File /s k/scripts/detect.ps1\n", ""], `${skill} ${os}`);
      }
    });
  }
});

test("docs-setup 의 감지가 Windows 의 Git Bash 에서 python3 이 아닌 이름의 Python 과 venv 도 냄", { skip: WINDOWS && "가짜 uname 이 sh 스크립트" }, async (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "banker docs-"))), bin = join(home, "bin"), venv = join(home, ".venvs/banker-docs/Scripts");
  t.after(() => rmSync(home, { recursive: true, force: true }));
  for (const d of [bin, venv]) mkdirSync(d, { recursive: true });
  const put = (at, body) => writeFileSync(at, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  symlinkSync(["/usr/bin/tr", "/bin/tr"].find(existsSync), join(bin, "tr"));
  put(join(bin, "find"), "");
  put(join(bin, "python"), "exit 49"); put(join(bin, "py"), `[ "$1 $PYTHON_MANAGER_AUTOMATIC_INSTALL" = "-3 false" ] && printf '3.12.4\\r\\n'; exit 1`);
  put(join(venv, "python.exe"), "printf '3.11.9\\r\\npython-pptx, pymupdf 있음\\r\\n'");
  const block = firstBlock(section("skills/docs-setup/SKILL.md", "## 0. 감지"));
  const go = (sh) => spawnSync(sh, [sh.endsWith("zsh") ? "-f" : "--norc", "-c", block], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { HOME: home, PATH: bin } }).stdout.replace(/ +$/gm, "").split("\n").filter((l) => /py/.test(l) && !/=no$/.test(l));
  for (const sh of SHELLS) await t.test(`${t.name}(${sh})`, lacks(sh), () => {
    put(join(bin, "uname"), "echo MINGW64_NT-10.0-19045");
    assert.deepEqual(go(sh), [`${venv}/python.exe: 3.11.9  python-pptx, pymupdf 있음`, "py -3: 3.12.4"]);
    put(join(bin, "uname"), "echo Linux");
    assert.deepEqual(go(sh), [], "Linux 와 macOS 에서는 부르지 않음");
  });
});

test("setup-java 의 JAVA_HOME 만 맞추는 블록이 지금 도는 JDK 를, 있으면 남는 링크로 고름", { skip: WINDOWS && "bash 블록" }, async (t) => {
  const block = firstBlock(section(JAVA, "## JAVA_HOME 만 맞추기"));
  const home = realpathSync(mkdtempSync(join(tmpdir(), "banker-javahome-")));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const real = join(home, ".sdkman/candidates/java/21.0.11-tem");
  mkdirSync(real, { recursive: true });
  writeFileSync(join(home, "java"), `#!/bin/sh\nprintf 'Property settings:\\n    java.home = ${real}\\n    java.specification.version = 21\\n' >&2\n`, { mode: 0o755 });
  const run = (sh) => spawnSync(sh, [sh.endsWith("zsh") ? "-f" : "--norc", "-c", block], { encoding: "utf8", env: { HOME: home, PATH: `${home}:/usr/bin:/bin` } }).stdout.trim();
  const current = join(home, ".sdkman/candidates/java/current");
  for (const sh of SHELLS) await t.test(`${t.name}(${sh})`, lacks(sh), () => {
    rmSync(current, { force: true });
    assert.equal(run(sh), `맞출 JAVA_HOME: ${real}`);
    symlinkSync(real, current);
    assert.equal(run(sh), `맞출 JAVA_HOME: ${current}`);
  });
});

const PYTHON = "skills/setup-python/SKILL.md";
test("setup-python 의 감지가 Python, pipx, uv 가운데 모자란 것만 적음", async (t) => {
  const block = detection(PYTHON);
  const tools = { pipx: "1.7.1", uv: "uv 0.13.6 (a1b2c3 2026-12-01)" }, both = "pipx 1.7.1 (pipx), uv 0.13.6 (uv)";
  const none = "판정: 이미 있음 - 아무것도 깔지 않고 rc 파일도 바꾸지 않음.";
  for (const sh of SHELLS) await t.test(`${t.name}(${sh})`, lacks(sh), () => {
    const say = (more, env) => judge(t, sh, block, more, env);
    for (const v of ["3.11.2", "3.12.3", "3.14.0"]) assert.equal(say({ python3: `Python ${v}`, ...tools }), `${none} Python ${v} (python3), ${both}`);
    if (!WINDOWS) assert.equal(say({ python3: "Python 3.6.8", "python3.13": "Python 3.13.1", ...tools }), `${none} Python 3.13.1 (python3.13), ${both}`);
    for (const v of ["3.6.8", "3.10.12", "3.1.4", "2.7.18"]) assert.equal(say({ python3: `Python ${v}`, ...tools }), `판정: 설치 필요 - 모자란 것만: Python. Python 없음, ${both}`);
    assert.equal(say({ python3: null, ...tools }), `판정: 설치 필요 - 모자란 것만: Python. Python 없음, ${both}`, "뜨지 않는 python3");
    assert.equal(say({ python3: "Python 3.12.3", uv: tools.uv }), "판정: 설치 필요 - 모자란 것만: pipx. Python 3.12.3 (python3), pipx 없음, uv 0.13.6 (uv)");
    assert.equal(say({}), "판정: 설치 필요 - 모자란 것만: Python pipx uv. Python 없음, pipx 없음, uv 없음");
    if (WINDOWS) return;
    const off = { python3: "Python 3.12.3", pipx: "1.7.1", ".local/bin/uv": tools.uv }, seen = "Python 3.12.3 (python3), pipx 1.7.1 (pipx), uv 0.13.6 (.local/bin/uv)";
    assert.equal(say(off), `판정: 설치 필요 - 모자란 것만: PATH. ${seen}`);
    assert.equal(say(off, { PATH: "HOME:HOME/.local/bin" }), `${none} ${seen}`);
  });
  assert.match(branches(PYTHON), /\n- \*\*`판정: 이미 있음` 이면 깔지 않고 바로 검증 절의 한 줄을 돌려 그 글을 보낸다\.\*\*[^\n]*rc 파일과 기본 `python3` 을 바꾸지 않고/);
});

test("setup-python 의 공통 설치가 이미 도는 pipx 와 uv 를 다시 받지 않음", { skip: WINDOWS && "bash 블록" }, async (t) => {
  const block = firstBlock(read(PYTHON).split("\n## pipx·uv 공통 설치")[1]).replaceAll("<S>", join(ROOT, "skills/setup-python"));
  const run = (sh, have) => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), "banker-pycommon-")));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const bin = join(home, "bin"), log = join(home, "log");
    mkdirSync(bin);
    const fake = (name, body) => writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    // 설치에 쓰는 것은 불린 이름만 적고 실패함
    for (const name of ["sudo", "curl", "python3.11", "python3"]) fake(name, `echo "${name} $*" >> "${log}"; exit 1`);
    for (const name of ["pipx", "uv"]) fake(name, have.includes(name) ? `[ "$1" = --version ] || echo "${name} $*" >> "${log}"` : "exit 1");
    spawnSync(sh, [sh.endsWith("zsh") ? "-f" : "--norc", "-c", block], { encoding: "utf8", env: { HOME: home, SHELL: sh, TMPDIR: home, PATH: `${bin}:/usr/bin:/bin` } });
    return existsSync(log) ? readFileSync(log, "utf8") : "";
  };
  for (const sh of SHELLS) await t.test(`${t.name}(${sh})`, lacks(sh), () => {
    assert.doesNotMatch(run(sh, ["pipx", "uv"]), /sudo|curl|pip install|ensurepath/);
    assert.match(run(sh, ["uv"]), /pipx/);
    assert.doesNotMatch(run(sh, ["uv"]), /curl/);
    const uvOnly = run(sh, ["pipx"]);
    assert.match(uvOnly, /^curl [^\n]*uv\/install\.sh$/m);
    assert.doesNotMatch(uvOnly, /sudo|pip install|ensurepath/);
  });
});

test("setup-tmux 의 감지가 3.2 이상이면 자리와 관계없이 깔지 않음으로 판정함", async (t) => {
  for (const file of ["skills/setup-tmux/SKILL.md", "codex/renamed-skills/setup-tmux/SKILL.md"]) {
    const block = firstBlock(section(file, "## 0. 감지"));
    for (const sh of SHELLS) await t.test(`${t.name}(${sh}, ${file})`, lacks(sh), () => {
      const say = (tmux) => judge(t, sh, block, tmux === undefined ? {} : { tmux });
      for (const v of ["3.2", "3.2a", "3.4", "3.6a", "3.10", "next-3.7", "4.0", "10.1"]) assert.equal(say(`tmux ${v}`), `판정: 이미 있음 - tmux 를 깔지 않음. tmux ${v} (tmux)`);
      for (const v of ["2.7", "3.1c", "3.0a", "1.8", "next-3.1"]) assert.equal(say(`tmux ${v}`), `판정: 설치 필요 - tmux ${v} (tmux) (3.2 이상이어야 함)`);
      assert.equal(say(undefined), "판정: 설치 필요 - tmux 없음 (3.2 이상이어야 함)");
    });
    assert.match(branches(file), /\n- \*\*`판정: 이미 있음` 이면 네트워크 확인과 §1 을 건너뛰고 §2 와 검증만 한다\.\*\*/);
    // /usr/local/bin 에 있는 것을 다시 빌드하지 않는 기준도 3.2
    const re = new RegExp(/\/usr\/local\/bin\/tmux -V 2>\/dev\/null \| grep -qE '([^']+)'/.exec(read(file))[1]);
    assert.deepEqual(["2.7", "3.1c", "3.2a", "3.6a", "3.10", "next-3.7", "4.0", "10.1"].filter((v) => re.test(`tmux ${v}`)), ["3.2a", "3.6a", "3.10", "next-3.7", "4.0", "10.1"]);
  }
});

// `NOPASSWD: ALL` 과 암호를 묻는 줄을 함께 가진 계정에서 `sudo -n true` 는 되고 `sudo -n -v` 는 실패한다. 세션이 뒤의 것으로 재고 설치를 그만뒀다(2026-12-28).
const ADMIN = /^case "\$\(uname -s\)" in MINGW\*[^\n]*sudo -n true[^\n]*\n[^\n]*관리자 권한: \$A[^\n]*$/m;
test("sudo 를 치는 설치 스킬이 sudo -n true 로 재고, 감지의 줄이 다섯 스킬에서 같음", () => {
  const using = [...new Set(UNITS.filter(({ file, text }) => /(?:^|\/)(?:setup-[\w-]+|[\w-]+-setup)\/SKILL\.md$/.test(file) && /^(?:[^#`\n]*\s)?sudo [a-z-]/m.test(text)).map(({ file }) => file))];
  assert.ok(using.length >= 7, using.join(", "));
  assert.deepEqual(using.filter((file) => !/sudo -n true/.test(read(file))), []);
  assert.deepEqual(COMMANDS.filter(({ text }) => /^[^#]*\bsudo (?:-n -v|-nv|-vn|-v)\b/m.test(text)).map(where), []);
  const lines = using.filter((file) => /(?:motion-graphic-setup|setup-java|setup-node|setup-sandbox|setup-tmux)\//.test(file)).map((file) => ADMIN.exec(section(file, "## 0. 감지"))?.[0]);
  assert.ok(lines.length === 6 && lines[0] && lines.every((l) => l === lines[0]), JSON.stringify(lines));
});

test("관리자 권한 줄이 root, sudo 없음, 암호 없이 됨, 암호 필요를 가림", { skip: WINDOWS && "bash 블록" }, async (t) => {
  const line = ADMIN.exec(section("skills/setup-java/SKILL.md", "## 0. 감지"))[0];
  const say = (sh, { sudo, uid = 1000, os = "Linux" }) => {
    const dir = mkdtempSync(join(tmpdir(), "banker-sudo-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const [name, body] of Object.entries({ uname: `echo ${os}`, id: `echo ${uid}`, ...(sudo && { sudo }) })) writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return spawnSync(sh, [sh.endsWith("zsh") ? "-f" : "--norc", "-c", line], { encoding: "utf8", env: { HOME: dir, PATH: dir } }).stdout.trim();
  };
  const yes = "exit 0", no = "echo 'sudo: a password is required' >&2; exit 1";
  for (const sh of SHELLS) await t.test(`${t.name}(${sh})`, lacks(sh), () => {
    assert.equal(say(sh, { sudo: yes }), "관리자 권한: 암호 없이 됨");
    assert.equal(say(sh, { sudo: `[ "$2" = true ] || { ${no}; }` }), "관리자 권한: 암호 없이 됨", "sudo -n -v 만 실패하는 계정");
    assert.equal(say(sh, { sudo: no, os: "Darwin" }), "관리자 권한: 암호가 필요함(sudo 줄은 사용자가 직접 돌려야 함)");
    assert.equal(say(sh, {}), "관리자 권한: sudo 없음");
    for (const sudo of [yes, undefined]) assert.equal(say(sh, { sudo, uid: 0 }), "관리자 권한: 이미 root(sudo 가 없으면 떼고 돌림)");
    assert.equal(say(sh, { sudo: yes, os: "MINGW64_NT-10.0" }), "", "Windows 는 재지 않음");
  });
});

test("setup-node 의 검증이 corepack 을 켜지 않고, 선택 단계는 nvm 을 읽은 뒤에 함", () => {
  const file = "skills/setup-node/SKILL.md";
  assert.doesNotMatch(section(file, "## 검증"), /corepack/);
  assert.match(section(file, "## 선택: corepack"), /^\. "\$HOME\/\.nvm\/nvm\.sh"; case "\$\(command -v node\)" in "\$HOME"\/\.nvm\/\*\) [^\n]*corepack enable[^\n]*; false ;; esac/m);
  assert.equal(read(file).match(/corepack enable/g).length, 1);
});

test("nodejs 의 22 스트림을 켜는 블록은 npm 이 없으면 따로 깖", () => {
  const units = UNITS.filter(({ text }) => /\bdnf module enable [^\n]*\bnodejs:\d+/.test(text));
  assert.ok(units.length >= 1);
  assert.deepEqual(units.filter(({ text }) => !/dnf install -y nodejs && (?:\{ command -v npm >\/dev\/null \|\| sudo dnf install -y npm; \}|if command -v npm >\/dev\/null; then [^\n]*?; elif sudo dnf install -y npm; then )/.test(text)).map(where), []);
  // NodeSource 의 nodejs 는 npm 을 품고 있어, 한 명령에 둘을 적으면 배포판의 옛 npm 과 부딪혀 아무것도 깔리지 않는다
  assert.deepEqual(units.filter(({ text }) => /rpm\.nodesource\.com/.test(text) && installs(text).some(({ line }) => names(line).includes("nodejs") && names(line).includes("npm"))).map(where), []);
});

test("dnf 로 ffmpeg 를 까는 줄 앞에서 powertools 나 crb 를 켬", () => {
  const units = UNITS.filter(({ text }) => installs(text).some(({ line }) => line.startsWith("dnf") && names(line).includes("ffmpeg")));
  assert.ok(units.length >= 2, `ffmpeg 를 까는 곳 ${units.length}개`);
  const early = units.filter(({ text }) => {
    const on = text.search(/dnf config-manager --set-enabled (?:powertools|crb)\b/);
    return on < 0 || installs(text).some(({ line, at }) => names(line).includes("ffmpeg") && at < on);
  });
  assert.deepEqual(early.map(where), []);
});

test("브라우저 라이브러리를 까는 줄에 fontconfig 와 한글 글꼴이 있음", () => {
  const lines = UNITS.flatMap(({ file, text }) => installs(text).filter(({ line }) => names(line).some((n) => /^(?:nss|libnss3|mesa-libgbm|libgbm1)$/.test(n))).map(({ line }) => ({ file, text: line })));
  // 예외 하나: 이 스킬은 글꼴 파일을 싣지 않은 화면을 막고, 글꼴이 0개인 PC 에서는 빈 글자 대신 종료 2 로 멈춘다.
  // 빈 Rocky 8 에서 DejaVu 글꼴 하나만 깔고 한글까지 나오는 것을 그림으로 보았다(2026-12-26).
  const carriesFonts = "skills/editable-motion-graphic/references/install.md";
  assert.deepEqual([...new Set(lines.map(({ file }) => file))].sort(), [carriesFonts, "skills/motion-graphic-setup/SKILL.md", "skills/setup-playwright/SKILL.md"]);
  assert.deepEqual(lines.filter(({ file, text }) => file === carriesFonts && !/\b(?:dejavu-sans-fonts|fonts-dejavu-core)\b/.test(text)).map(where), []);
  assert.deepEqual(lines.filter(({ file }) => file !== carriesFonts).filter(({ text }) => !names(text).includes("fontconfig") || !/\b(?:google-noto-sans-cjk-ttc-fonts|fonts-noto-cjk)\b/.test(text)).map(where), []);
});

test("headless shell 을 마련하는 두 스킬의 검증 절이 Linux 의 한글 글꼴을 봄", () => {
  // motion-graphic-setup 은 4절이 부르는 스크립트가 본다(setup-check.test.mjs 가 돌려 봄)
  assert.match(read("skills/motion-graphic-setup/scripts/setup-check.sh"), /\[ "\$\(uname -s\)" = Linux \] \|\| return 0\n[^\n]*"fc-list ':charset=ac00' file"/);
  const file = "skills/setup-playwright/SKILL.md";
  const check = section(file, "## 4. 검증");
  assert.match(check, /^\[ "\$\(uname -s\)" = Linux \] && \{ fc-list ':charset=ac00' file 2>\/dev\/null \| grep -q \. && echo "[^"]+" \|\| echo "[^"]+"; \}/m, file);
  // 마지막 줄이면 macOS 와 Windows 에서 블록이 늘 종료 1 이고, Linux 에서는 앞 명령의 실패를 가린다
  const last = unitsOf(check).find((unit) => unit.includes("fc-list")).trim().split("\n").at(-1);
  assert.doesNotMatch(last, /fc-list/, file);
});

// 없는 이름으로 바꿔 돌린다. 이 PC 에 Xvfb 가 떠 있어도 답이 같다.
test("setup-playwright 의 Xvfb 확인이 자기 명령 줄을 Xvfb 로 보지 않음", { skip: process.platform !== "linux" && "Linux 에서만 도는 줄" }, (t) => {
  const line = section("skills/setup-playwright/SKILL.md", "## 4. 검증").split("\n").find((l) => l.includes("Xvfb :99 up")).replaceAll("Xvfb", "Qqfb");
  const check = () => spawnSync("bash", ["-c", `${line}\necho "Qqfb :99"`], { encoding: "utf8" }).stdout;
  assert.match(check(), /^Qqfb down/);
  const dir = mkdtempSync(join(tmpdir(), "banker-xvfb-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  symlinkSync("/bin/bash", join(dir, "Qqfb"));
  const up = spawn(join(dir, "Qqfb"), ["-c", "echo ready; read x", ":99"], { stdio: ["pipe", "pipe", "ignore"] });
  t.after(() => up.kill());
  return new Promise((done) => up.stdout.once("data", done)).then(() => assert.match(check(), /^Qqfb :99 up/));
});

// 재지 않은 셸을 두고 "로그인 셸이 아니면 /etc/profile.d 를 안 읽음" 이라고 틀리게 답한 일이 있었다
test("setup-playwright 의 새 터미널 줄은 새 셸마다 그 셸의 자리, 실행 결과, 판을 냄", { skip: WINDOWS && "bash 블록" }, async (t) => {
  const block = [...section("skills/setup-playwright/SKILL.md", "## 4. 검증").matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]).find((b) => b.includes("새 셸(")).replaceAll("<S>", join(ROOT, "skills/setup-playwright"));
  const home = realpathSync(mkdtempSync(join(tmpdir(), "banker-pw-")));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, "bin"));
  writeFileSync(join(home, "bin/npx"), `#!/bin/sh\necho "$*" >> "${home}/ran"\ncase "$*" in *--dry-run*) printf 'Chrome Headless Shell 145.0.1 (playwright chromium-headless-shell v1208)\\n  Install location:    /b/chromium_headless_shell-1208\\n  Download url:        https://cdn.test/chrome.zip\\nFFmpeg (playwright ffmpeg v1011)\\n' ;; '--no -p playwright -c '*) echo 'PW_HEADED_UP 145.0.2' ;; *) [ "$PLAYWRIGHT_BROWSERS_PATH" != /rc ] || exit 7 ;; esac\n`, { mode: 0o755 });
  for (const [f, at] of [[".bash_profile", "/login"], [".bashrc", "/rc"], [".zshrc", "/z"]]) writeFileSync(join(home, f), `export PATH="${home}/bin:$PATH" PLAYWRIGHT_BROWSERS_PATH=${at}\n${at === "/rc" ? "" : "export DISPLAY=:77\n"}`);
  const seen = "Chrome Headless Shell 145.0.1 (playwright chromium-headless-shell v1208)\n  Install location:    /b/chromium_headless_shell-1208\n";
  // 이 세션의 DISPLAY 가 아니라 새 셸이 정한 것으로 잼
  const headed = (at) => (process.platform !== "linux" ? "headed: 재지 않음(이 확인은 Linux 에서만 함)" : at === "/rc" ? "headed: 재지 않음(이 셸에 DISPLAY 가 없음)" : "headed launch OK: Chromium 145.0.2, DISPLAY=:77");
  const said = (name, mode, at) => `새 셸(${name} ${mode})\nPLAYWRIGHT_BROWSERS_PATH=${at}\n${at === "/rc" ? "headless launch 실패, 종료 7" : "headless launch OK"}\n${headed(at)}\n${seen}`;
  for (const sh of SHELLS) await t.test(`${t.name}(${sh})`, lacks(sh), () => {
    const r = spawnSync(sh, [sh.endsWith("zsh") ? "-f" : "--norc", "-c", block], { encoding: "utf8", env: { HOME: home, SHELL: sh, PATH: "/usr/bin:/bin", TMPDIR: home, PLAYWRIGHT_BROWSERS_PATH: "/session", DISPLAY: ":5" } });
    const name = sh.split("/").at(-1), want = [said(name, "-lic", name === "zsh" ? "/z" : "/login"), ...(process.platform === "darwin" ? [] : [said(name, "-ic", name === "zsh" ? "/z" : "/rc")])];
    assert.equal(r.stdout.replace(/^임시 폴더: .*\n/, ""), want.join(""), r.stderr);
  });
  // 재기만 함: npx 가 없는 꾸러미를 받지 않고, 브라우저도 받지 않음
  for (const l of readFileSync(join(home, "ran"), "utf8").trim().split("\n")) assert.match(l, /^--no (?:playwright (?:screenshot about:blank \S+|install --dry-run chromium)|-- playwright --version|-p playwright -c node -e "\$JS")$/);
});

// 줄마다 앞뒤 한 줄과 그 줄이 든 절의 제목을 붙여 줌
const linesWith = (pattern) => FILES.flatMap((file) => read(file).split("\n").flatMap((text, i, all) => (pattern.test(text)
  ? [{ file, text, near: all.slice(Math.max(0, i - 1), i + 2).join("\n"), heading: all.slice(0, i).filter((l) => /^#{2,4} /.test(l)).at(-1) || "" }] : [])));

test("apt-get 만 부르는 playwright 의 install-deps, --with-deps 옆에 Rocky, RHEL 의 dnf 길이 있음", () => {
  const lines = linesWith(/\bplaywright (?:install-deps|install\b[^\n]*--with-deps)/);
  assert.deepEqual([...new Set(lines.map(({ file }) => file))].sort(), ["skills/motion-sites/SKILL.md", "skills/setup-playwright/SKILL.md"]);
  const onlyDebian = (heading) => /Debian|Ubuntu/.test(heading) && !/Rocky|RHEL/.test(heading);
  assert.deepEqual(lines.filter(({ near, heading }) => !onlyDebian(heading) && !/\bdnf\b/.test(near)).map(where), []);
});

test("Chromium 을 받으라는 안내에 Linux 의 라이브러리와 글꼴이 함께 적힘", () => {
  // 설치 절차를 다 적은 setup-playwright 와, 명령이 아니라 설명인 주석은 뺀다
  const lines = linesWith(/npx playwright install chromium/).filter(({ file, text }) => file !== "skills/setup-playwright/SKILL.md" && !/^\s*(?:\*|\/\/)/.test(text));
  assert.ok(lines.length >= 8, `안내 ${lines.length}개`);
  assert.deepEqual(lines.filter(({ text }) => !/Linux[^\n]*setup-playwright[^\n]*(?:라이브러리와 글꼴|libraries and fonts)/.test(text)).map(where), []);
});

// 한 명령으로 도는 것: 코드 블록 하나, 블록 밖에서는 백틱 하나. 주석은 뺀다
const FENCE = /```[^\n]*\n([\s\S]*?)```/g;
const commandsOf = (text) => [...[...text.matchAll(FENCE)].map((m) => m[1]), ...[...text.replace(FENCE, "").matchAll(/`([^`\n]+)`/g)].map((m) => m[1])]
  .map((c) => c.split("\n").map((l) => l.replace(/(?:^|\s)#\s.*$/, "")).join("\n").trim());
const FORCED = /(?:^|[^\w-])rm\s+(?:-\S+\s+)*(?:-[a-zA-Z]*f|--force\b)|\bRemove-Item\b[^\n;|]*\s-Force\b/i;
const alone = (c) => /^(?:(?:sudo )?rm (?:-\S+ ?)+|Remove-Item )[^\n;&|{}]*$/i.test(c);
const COMMANDS = FILES.filter((file) => file.endsWith(".md")).flatMap((file) => commandsOf(read(file)).map((text) => ({ file, text })));

test("강제 지우기(rm -f, rm -rf, Remove-Item -Force)는 다른 명령과 묶지 않음(codex exec 가 명령 전체를 거절함)", () => {
  assert.ok(["T=1; rm -rf \"$T\"", "trap 'rm -rf \"$T\"' EXIT", "a && rm -f b", "x\n  rm -fr y", "try { x } finally { Remove-Item -Recurse -Force $D }", "x; Remove-Item $T -Force"].every((c) => FORCED.test(c) && !alone(c)));
  assert.ok(["rm -rf \"<찍힌 경로>\"", "rm -f ~/a.part", "Remove-Item -Recurse -Force \"<찍힌 경로>\""].every((c) => FORCED.test(c) && alone(c)));
  const forced = COMMANDS.filter(({ text }) => FORCED.test(text));
  assert.ok(forced.length >= 20, `강제 지우기 ${forced.length}개`);
  assert.deepEqual(forced.filter(({ text }) => !alone(text)).map(where), []);
});

// 지우는 명령을 아예 두지 않는 문서: 남긴 경로를 보고하게 한다
const KEPT = /^- 받은 임시 폴더는 [^\n]*지우지 않는다[^]*남긴 임시 폴더의 경로도 적는다/m;
test("임시 폴더를 만드는 설치 명령은 만들자마자 경로를 찍고, 그 문서에 따로 지우는 명령이나 지우지 않는다는 말이 있음", () => {
  const made = COMMANDS.filter(({ text }) => /\n|&&/.test(text))
    .flatMap(({ file, text }) => [...text.matchAll(/\b([A-Z]+)=\$\(mktemp -d[^)]*\)([^\n]*)/g)].map(([, name, rest]) => ({ file, text, name, rest })));
  assert.ok(made.length >= 20, `임시 폴더 ${made.length}개`);
  assert.deepEqual(made.filter(({ name, rest }) => !/^(?:;| &&) echo "임시 폴더: \$([A-Z]+)"/.exec(rest)?.[1].startsWith(name)).map(where), []);
  assert.deepEqual([...new Set(made.map(({ file }) => file))].filter((file) => !read(file).includes('`rm -rf "<찍힌 경로>"`') && !KEPT.test(read(file))), []);
  const windows = COMMANDS.filter(({ text }) => /\n|;/.test(text) && /NewGuid\(\)|GetRandomFileName\(\)/.test(text));
  assert.ok(windows.length >= 2, `PowerShell 의 임시 폴더 ${windows.length}개`);
  assert.deepEqual(windows.filter(({ text }) => !/"임시 폴더: \$[A-Z]"/.test(text)).map(where), []);
  assert.deepEqual(windows.filter(({ file }) => !read(file).includes('`Remove-Item -Recurse -Force "<찍힌 경로>"`') && !KEPT.test(read(file))).map(where), []);
});

test("motion-graphic-setup 은 사용자 폴더에 프로젝트를 만들지 않고, git 을 먼저 갖추고, 스킬셋과 판을 확인함", () => {
  const file = "skills/motion-graphic-setup/SKILL.md";
  const init = /\b(?:hf|hyperframes(?:@\S+)?) init\b/;
  assert.ok(init.test("hf init") && init.test("npx --yes hyperframes@0.8.216 init my-video"));
  assert.deepEqual(COMMANDS.filter((c) => c.file === file && init.test(c.text)).map(where), []);
  assert.doesNotMatch(read(file).match(/^description: .*$/m)[0], /`init`/);
  assert.doesNotMatch(read("codex/manifest.json"), init);

  const detect = section(file, "## 0. 감지");
  assert.match(detect, /^git --version 2>\/dev\/null \|\| echo /m);
  assert.match(detect, /^if \(Get-Command git -ErrorAction SilentlyContinue\)/m);
  const setup = section(file, "## 3. hyperframes 설치");
  const update = setup.search(/^hf skills update$/m);
  assert.ok(update > 0);
  for (const line of ["xcode-select --install", "sudo apt-get install -y git", "sudo dnf install -y git", "winget install --id Git.Git -e"]) {
    const at = setup.indexOf(`\`${line}\``);
    assert.ok(at > 0 && at < update, line);
  }

  const check = section(file, "## 4. 검증");
  // 확인은 스크립트가 하고 글까지 완성해 냄(무엇을 재는지는 그 스킬의 setup-check.test.mjs 가 봄)
  assert.match(check, /^bash "<S>\/scripts\/setup-check\.sh"$/m);
  // Claude Code 가 macOS 의 bash 3.2 에서 백틱이 든 명령을 거절한다
  assert.doesNotMatch(check.match(/^```bash\n([\s\S]*?)^```$/m)[1], /`/);
  // npx 로만 쓴 것을 설치했다고 보고하지 않게 함
  assert.match(check, /"설치했다" 고 적지 않는다/);
});

test("hyperframes 에서 없어진 스킬에 일을 맡기지 않음", () => {
  // hyperframes 0.8.216 의 RETIRED_SKILLS. 내용은 /hyperframes 와 그 references 로 옮겨졌다
  const retired = /(?:^|[^\w./-])\/?(?:hyperframes-(?:animation|audio|core|creative|keyframes|studio)|embedded-captions|faceless-explainer|general-video|motion-graphics|music-to-video|pr-to-video|product-launch-video|talking-head-recut)(?![\w/-])/;
  assert.ok(retired.test("`/motion-graphics` 워크플로") && retired.test("hyperframes /general-video") && !retired.test("`hyperframes-registry`"));
  const make = "skills/motion-graphic-make/SKILL.md";
  // 옛 판에 있으면 써도 된다는 한 줄만 이름을 댄다
  const found = linesWith(retired);
  assert.deepEqual(found.filter(({ file, text }) => file !== make || !/`\/motion-graphics` 가 없다/.test(text)).map(where), []);
  assert.ok(found.length <= 1);
  assert.doesNotMatch(read(make), /director|asset_needs/);
  assert.match(section(make, "## 흐름"), /^1\. \*\*계획\*\* - `\/hyperframes` 스킬/m);
  assert.match(section(make, "## 흐름"), /승인 전에는 build 로 가지 않는다[\s\S]*모든 장면의 승인이 있어야 렌더로 간다[\s\S]*명시적 렌더 승인 이후에만/);
  assert.match(read(make), /계정이나 키를 쓰는 기능은 부르지 않는다/);
});

// 스킬에서 mac 이 brew 로 까는 명령. 예고를 보는 것과 까는 것을 brew-bottle.sh 하나가 한다. 한 줄로 이어 두었을 때 세션이 `||` 를 `;` 로 바꿔 쳐 소스 빌드가 돌았다(2026-12-28)
const BREW = [["motion-graphic-setup", "node"], ["motion-graphic-setup", "ffmpeg"], ["3d-intro-setup", "ffmpeg"], ["setup-java", "openjdk@21"], ["setup-tmux", "tmux"], ["setup-python", "python@3.11"]];

test("brew-bottle.sh 는 묶음이 있으면 깔고, 소스 빌드가 예고되거나 예고가 실패하면 깔지 않음", { skip: WINDOWS && "macOS 의 bash 스크립트" }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "banker-brew-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = join(dir, "log"), home = join(dir, "집"), spaced = join(dir, "빈 칸"), script = join(spaced, "brew-bottle.sh");
  mkdirSync(spaced);
  writeFileSync(script, readFileSync(join(ROOT, "skills/motion-graphic-setup/scripts/brew-bottle.sh")));
  // Homebrew 7.0.22 의 출력(2026-12-28 Intel Mac 실측). "may build from source." 안내는 묶음이 있어도 나온다
  const tier3 = "echo 'Existing bottles may still work, but updated formulae may build from source.' >&2; echo '==> Would install 1 formula:'; echo tmux";
  const run = ({ dry = `${tier3}; exit 0`, real = "exit 0", args = "tmux", path = `${dir}:/usr/bin:/bin`, sh = SHELLS[0] }) => {
    writeFileSync(log, "");
    writeFileSync(join(dir, "brew"), `#!/bin/sh\necho "$*" >> "${log}"\nif [ "$2" = --dry-run ]; then ${dry}; fi\n${real}\n`, { mode: 0o755 });
    // --norc: Node 가 준 stdin 은 소켓이라, bash 가 원격 접속으로 보고 ~/.bashrc 를 읽음(느리고 PATH 가 바뀜)
    const r = spawnSync(sh, [sh.endsWith("zsh") ? "-f" : "--norc", "-c", `bash "${script}" ${args}`], { encoding: "utf8", env: { PATH: path, HOME: home } });
    return { code: r.status, out: r.stdout.replace(/\(\d{4}-\d\d-\d\d \d\d:\d\d\)/g, "(때)"), err: r.stderr, ran: readFileSync(log, "utf8").trim().split("\n") };
  };
  const dryOnly = ["install --dry-run tmux"], why = () => run({ args: "--why node tmux" }), left = (text) => `답에 그대로 옮길 줄: tmux 를 brew 로 깔지 않음(때). 까닭: ${text}\n`;
  for (const sh of SHELLS) await t.test(`${t.name}(${sh})`, lacks(sh), () => {
    const poured = run({ sh });
    assert.deepEqual([poured.code, poured.ran, poured.out], [0, [...dryOnly, "install tmux"], "결과: tmux 를 깖(brew install tmux 종료 0)\n"], "묶음 있음");

    const built = run({ sh, dry: `${tier3}; echo '==> 2 homebrew/core formulae that would build from source'; echo tmux; echo cmake; echo; echo '==> Would install 1 dependency:'; echo libevent; exit 0` });
    assert.deepEqual([built.code, built.ran], [3, dryOnly], "소스 빌드");
    const [title, first, second, result, next, answer, end] = built.out.split("\n");
    assert.deepEqual([title, first, second, result, end], ["==> 2 homebrew/core formulae that would build from source", "tmux", "cmake", "결과: tmux 를 깔지 않음. 묶음이 없어 위 2개를 소스로 빌드해야 함(종료 3)", ""]);
    assert.equal(`${answer}\n`, left("이 Mac 에 맞는 묶음이 없어 2개를 소스로 빌드해야 함(종료 3). 소스로 깔 명령: `" + `bash "${script}" --build tmux` + "`"));
    // 남긴 까닭은 이 계정만 읽고, 다시 물으면 그대로 냄. 깔고 나면 없어짐
    assert.deepEqual([why().code, why().ran, `답에 그대로 옮길 줄: ${why().out}`], [0, ["--prefix"], `${answer}\n`]);
    mkdirSync(join(dir, "opt/tmux"), { recursive: true });
    assert.equal(run({ sh, args: "--why tmux", real: `echo "${dir}"` }).out, "", "그 뒤에 brew 로 깔렸으면 내지 않음");
    rmSync(join(dir, "opt"), { recursive: true });
    assert.deepEqual(["", "/tmux"].map((f) => statSync(join(home, ".cache/banker/brew-bottle") + f).mode & 0o77), [0, 0]);
    assert.equal(next, "[지금 할 일] 소스로 빌드하지 않고, 스킬에 적힌 종료 3 의 길로 감");
    // 예고가 목록을 찍고 실패해도 소스 빌드로 봄
    assert.equal(run({ sh, dry: "echo '==> 1 homebrew/core formula that would build from source'; echo tmux; exit 1" }).code, 3);

    const chosen = run({ sh, args: "--build tmux", dry: "exit 9" });
    assert.deepEqual([chosen.code, chosen.ran], [0, ["install tmux"]], "소스 빌드를 고름");
    assert.equal(why().out, "", "깔았으면 까닭을 지움");

    const blind = run({ sh, dry: "echo 'Error: An unsatisfied requirement failed this build.' >&2; exit 1" });
    assert.deepEqual([blind.code, blind.ran, blind.out], [1, dryOnly, "Error: An unsatisfied requirement failed this build.\n결과: tmux 를 깔지 않음. 예고(brew install --dry-run tmux)가 실패함(종료 1). 오류는 위와 같음\n" + left("예고(brew install --dry-run tmux)가 실패함(종료 1), 오류: Error: An unsatisfied requirement failed this build.")], "예고 실패");

    const failed = run({ sh, real: "echo 'Error: No space left on device' >&2; exit 5" });
    assert.deepEqual([failed.code, failed.err, failed.out], [5, "Error: No space left on device\n", "결과: tmux 를 깔지 못함(brew install tmux 종료 5). 오류는 위와 같음\n" + left("설치(brew install tmux)가 실패함(종료 5)")], "설치 실패");

    const none = run({ sh, path: "/usr/bin:/bin" });
    assert.deepEqual([none.code, none.ran, none.out], [127, [""], "결과: tmux 를 깔지 않음. brew 명령이 없음(종료 127)\n" + left("brew 명령이 없음(종료 127)")]);
    for (const args of ["", "--build", "--slow", "--slow cmake", "--cask", "tmux node", "--dry-run tmux"]) assert.deepEqual([run({ sh, args }).code, run({ sh, args }).ran], [2, [""]], `인자: ${args}`);
  });
});

// 목록에 cmake 와 openssl 이 없으면 빌드하라는 글을 "이 Mac 에 깔려 있는지" 로 읽고, 목록이 tmux 와 pkgconf 뿐인데 깔지 않은 세션이 있었다(216mdx)
test("brew-bottle.sh --slow 는 오래 걸리는 것이 빌드할 목록에 있는지를 스스로 보고, 할 일 하나만 냄", { skip: WINDOWS && "macOS 의 bash 스크립트" }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "banker-slow-")), script = join(ROOT, "skills/setup-tmux/scripts/brew-bottle.sh");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const args = /^bash "<S>\/scripts\/brew-bottle\.sh" (--slow [^\n]+)$/m.exec(section("skills/setup-tmux/SKILL.md", "### macOS"))[1];
  const run = (list) => {
    // cmake 와 openssl 이 이 Mac 에 깔려 있어도(list --versions) 답이 바뀌지 않음
    writeFileSync(join(dir, "brew"), `#!/bin/sh\nif [ "$1" = list ]; then echo 'cmake 4.1.0'; exit 0; fi\necho '==> ${list.length} homebrew/core formulae that would build from source'\nprintf '%s\\n' ${list.join(" ")}\necho '==> Would install 3 dependencies:'\necho cmake openssl@3\necho cmake\n`, { mode: 0o755 });
    const r = spawnSync("/bin/bash", ["--norc", "-c", `bash "${script}" ${args}`], { encoding: "utf8", env: { PATH: `${dir}:/usr/bin:/bin`, HOME: dir } });
    assert.equal(r.status, 3, r.stderr);
    return r.stdout.split("\n").filter((l) => /^\[지금 할 일\]|^답에 그대로/.test(l));
  };
  for (const list of [["tmux", "pkgconf"], ["tmux", "cmake-docs", "libopenssl"]]) {
    assert.deepEqual(run(list), [`[지금 할 일] 묻지 않고 이 명령으로 빌드함(오래 걸리는 것이 목록에 없음): bash "${script}" --build tmux`]);
  }
  for (const [list, long] of [[["tmux", "cmake"], "cmake"], [["openssl@3", "tmux"], "openssl@3"], [["homebrew/core/openssl@3", "cmake", "tmux"], "homebrew/core/openssl@3, cmake"]]) {
    const [todo, answer, ...rest] = run(list);
    assert.equal(todo, `[지금 할 일] 빌드하지 않고, 오래 걸리는 것(${long})을 빌드해야 한다고 알리고 깔지 사용자에게 물음. 물을 수 없으면 깔지 않고 끝냄`);
    assert.ok(answer.endsWith(`소스로 깔 명령: \`bash "${script}" --build tmux\``), answer);
    assert.deepEqual(rest, []);
  }
});

test("mac 의 brew 설치는 그 스킬의 brew-bottle.sh 로만 하고, 묶음이 없을 때의 길이 적혀 있음", () => {
  const call = /bash "<S>\/scripts\/brew-bottle\.sh" (?:--build |--slow "[^"]+" )?([\w@.-]+)/g;
  const manifest = JSON.parse(readFileSync(join(ROOT, "codex/manifest.json"), "utf8"));
  const seen = FILES.filter((file) => /^skills\/[^/]+\/SKILL\.md$/.test(file)).flatMap((file) => [...new Set([...read(file).matchAll(call)].map(([, name]) => `${file.split("/")[1]} ${name}`))]);
  assert.deepEqual(seen.sort(), BREW.map((pair) => pair.join(" ")).sort());
  for (const skill of new Set(BREW.map(([name]) => name))) {
    assert.ok(existsSync(join(ROOT, "skills", skill, "scripts/brew-bottle.sh")), skill);
    assert.ok(JSON.stringify(manifest).includes(`"name":"${skill}"`) && Object.values(manifest).flat().find((s) => s?.name === skill).supportingFiles.includes("scripts/brew-bottle.sh"), skill);
    assert.match(read(`skills/${skill}/SKILL.md`), /`<S>` 는 이 스킬 폴더의 절대 경로다\. 이 명령이 [^\n]*`brew install` 을 따로 치지 않는다\. [^\n]*깔지 않고 종료 3 으로 끝난다/, skill);
  }
  // CI 의 mac 러너는 Apple 칩이라 뺀다. git 은 Homebrew 가 요구하는 Command Line Tools 에 이미 있다. Apple 칩 줄과, Intel 의 길을 같은 줄에 적은 것은 뺀다
  const bare = linesWith(/brew install (?!--)[a-z]/).filter(({ file, text }) => !file.startsWith(".github/") && !/apple|Intel (?:Mac )?은/i.test(text)
    && [...text.matchAll(/brew install ([a-z][\w@.-]*)/g)].some(([, name]) => name !== "git" && !read(file).includes(`brew install --dry-run ${name} 2>&1 | grep`)));
  assert.deepEqual(bare.map(({ file, text }) => `${file}: ${text.trim().slice(0, 80)}`), []);
  for (const [skill, way] of [["docs-setup", /Smetana 로 쓴다/], ["motion-graphic-setup", /종료 3 이면[^\n]*`setup-node` 로 위임한다[\s\S]*종료 3 이면[^\n]*아래 폴백\(`ffmpeg-static`\)을 쓴다/], ["3d-intro-setup", /종료 3 이면 아래 `ffmpeg-static` 을 쓴다/], ["setup-java", /종료 3 이거나[^\n]*\n```zsh\nbrew install --cask temurin@21 && export JAVA_HOME=/], ["setup-tmux", /물을 수 없으면 깔지 않고/], ["setup-python", /종료 3 이면[^\n]*의 uv 블록으로 깐다/]]) {
    assert.match(read(`skills/${skill}/SKILL.md`), way, skill);
  }
});

test("setup-check.sh 가 mac 에서 내는 칠 명령이 곁의 brew-bottle.sh 를 가리킴", { skip: WINDOWS && "bash 스크립트" }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "banker-how-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "uname"), "#!/bin/sh\necho Darwin\n", { mode: 0o755 });
  const said = (skill, code) => {
    const at = join(ROOT, "skills", skill, "scripts");
    const out = spawnSync("/bin/bash", ["--norc", "-c", `HERE="${at}"; ${code}`, join(at, "setup-check.sh")], { encoding: "utf8", env: { PATH: `${dir}:/usr/bin:/bin` } }).stdout.trim();
    const [, path, name, rest] = /^`bash "([^"]+)" (\w+)`(.*)$/.exec(out) || assert.fail(`${skill}: ${out}`);
    assert.equal(path, join(at, "brew-bottle.sh"));
    assert.ok(existsSync(path));
    return [name, rest];
  };
  const text = (skill) => readFileSync(join(ROOT, "skills", skill, "scripts/setup-check.sh"), "utf8");
  const how = /^how\(\) \{\n[\s\S]*?^\}$/m.exec(text("motion-graphic-setup"))[0];
  for (const name of ["node", "ffmpeg"]) assert.deepEqual(said("motion-graphic-setup", `${how}\nhow ${name}`), [name, ""]);
  const line = /\$\((if \[ "\$\(uname -s\)" = Darwin \]; then echo "[^\n]*?brew-bottle[^\n]*?; fi)\)/.exec(text("vertical-pptx-setup"))[1];
  assert.deepEqual(said("vertical-pptx-setup", line), ["node", " (종료 3 이면 깔지 않은 것이니 setup-node 스킬을 부름)"]);
});

test("docs-setup 의 plantuml 래퍼는 dot 이 없을 때만 Smetana 로 그리게 함", { skip: process.platform === "win32" && "bash 래퍼" }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "banker-plantuml-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const body = readFileSync(join(ROOT, "skills/docs-setup/scripts/unix-setup.sh"), "utf8").match(/cat <<'EOF'\n([\s\S]*?)\nEOF\n/)[1];
  // 이 PC 에 깔린 dot 이 결과를 바꾸지 않게 정해 둔 자리는 임시 폴더로 돌림
  const wrapper = body.replace(/ \/(?:opt|usr)\/\S*\/(?:dot|openjdk\/bin\/java)\b/g, (m) => ` ${dir}${m.trim()}`);
  assert.equal(wrapper.split(dir).length, 7);
  const put = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, `#!/bin/bash\n${text}\n`); chmodSync(path, 0o755); };
  put(join(dir, "bin/java"), 'printf "%s|" "$@"');
  const run = (env = {}) => spawnSync("/bin/bash", ["--norc", "-c", wrapper, "plantuml", "-tpng", "a b.puml"], { encoding: "utf8", env: { HOME: "/h", PATH: join(dir, "bin"), ...env } }).stdout;
  const plain = "-jar|/h/bin/plantuml.jar|-tpng|a b.puml|";
  assert.equal(run(), "-jar|/h/bin/plantuml.jar|-Playout=smetana|-tpng|a b.puml|");
  put(join(dir, "own/dot"), "");
  assert.equal(run({ GRAPHVIZ_DOT: join(dir, "own/dot") }), plain);
  assert.equal(run({ PATH: `${join(dir, "bin")}:${join(dir, "own")}` }), plain);
  put(join(dir, "opt/homebrew/bin/dot"), "");
  assert.equal(run(), plain);
  // PATH 에 java 가 있으면 그것을, 없으면 Homebrew 의 openjdk 를 부름
  put(join(dir, "opt/homebrew/opt/openjdk/bin/java"), "echo keg");
  assert.equal(run(), plain);
  assert.equal(run({ PATH: join(dir, "own") }), "keg\n");
});

test("전역으로 깐 모듈은 전역 폴더의 경로로 확인하고, 셸 설정에 NODE_PATH 를 넣게 하지 않음", () => {
  // 이름만 준 require 는 같은 명령에서 프로젝트에 깔았을 때만 된다
  const bare = ({ text }) => [...text.matchAll(/\bnode (?:-e|-p|--eval|--print) [^\n]*?\brequire\('([^'./][^']*)'\)/g)].some(([, name]) => !isBuiltin(name));
  const local = ({ text }) => /\bnpm (?:i|install) (?!-g\b|--global\b)/.test(text);
  assert.ok(bare({ text: "node -e \"require('pptxgenjs')\"" }) && !bare({ text: "node -p \"require('fs')\"" }) && !local({ text: "npm i -g pptxgenjs@4" }));
  const found = COMMANDS.filter(bare);
  assert.ok(found.length >= 1);
  assert.deepEqual(found.filter((c) => !local(c)).map(where), []);

  const file = "skills/vertical-pptx-setup/SKILL.md";
  const check = `node -e "require(process.argv[1] + '/pptxgenjs'); console.log('pptxgenjs ok')" "$(npm root -g)"`;
  const lines = section(file, "## 1. 빌더 설치").split("\n");
  assert.ok(lines.some((l) => l.startsWith(check)) && lines.some((l) => l.startsWith("npm ls -g pptxgenjs --depth=0")));
  assert.match(section(file, "## 1. 빌더 설치"), /`NODE_PATH` 를 걸지 않는다/);
  // 판과 표본 덱은 스크립트가 잼(그 스킬의 setup-check.test.mjs 가 봄)
  assert.match(section(file, "## 4. 검증"), /^bash "<S>\/scripts\/setup-check\.sh"$/m);
});

test("setup-python 은 없는 python3 를 3.6 이라고 적지 않고, setup 은 깐 것과 있던 것을 나눠 보고함", () => {
  const file = "skills/setup-python/SKILL.md";
  assert.doesNotMatch(read(file), /RHEL8 기본 `python3`/);
  assert.match(section(file, "## 1. Rocky Linux 8"), /`설치 전 python3: 없음` 이었으면 3\.6 은 없다/);
  // 설치만 돌려도 기본 python3 의 판이 찍힘
  const seen = /^command -v python3 [^\n]*\|\| echo "python3=미설치"(?: +#[^\n]*)?$/m;
  assert.match(section(file, "## 1. Rocky Linux 8"), seen);
  // 설치 전은 0절의 줄이, 설치 뒤는 스크립트가 냄(그 스킬의 setup-check.test.mjs 가 봄)
  assert.match(section(file, "## 0. 감지"), /^echo "답에 그대로 옮길 줄: 설치 전 python3: \$V"$/m);
  assert.match(UNITS.find((u) => u.file === file && u.text.includes('source "$RC_FILE"')).text.split('source "$RC_FILE"')[1], seen);
  for (const setup of ["commands/setup.md", "codex/command-skills/setup/SKILL.md"]) {
    assert.match(read(setup), /이번에 깐 것, 이미 있던 것, 못 깐 것/, setup);
    // 2026-12-28 Rocky 8 세션: 명령을 묶어 다시 쓰면서 확인 줄이 빠지고, 새로 생긴 python3 을 없다고 답함
    assert.match(read(setup), /한 덩어리로 묶어 돌려도, 각 스킬의 검증 절에 있는 명령은 설치가 모두 끝난 뒤 적힌 그대로 돌린다/, setup);
    assert.match(read(setup), /`설치 전 python3:` 줄과 `설치 뒤 python3:` 줄을 나란히[^\n]*두 줄의 판과 자리가 같을 때만[^\n]*설치 뒤의 줄이 없으면 `setup-python` 의 검증 절을 먼저 돌린다/, setup);
  }
});

test("motion-graphic-make 는 정지 화면과 계획을 검증 주체에게 넘기고, 화면, 실제 길이, 계획 일치가 없는 APPROVE 를 받지 않음", () => {
  const flow = section("skills/motion-graphic-make/SKILL.md", "## 흐름");
  const verify = flow.slice(flow.indexOf("6. **독립 검증**"), flow.indexOf("7. **정리**"));
  assert.match(verify, /^\s*ffmpeg -v error -ss <초> -i "<렌더 파일>" -frames:v 1 /m);
  assert.match(verify, /`<APPROVE\|REJECT> - 정지 화면 <n>장 직접 봄, 실제 길이 <초>초\(<직접 잼\|넘겨받은 값>, 계획 <초>초\), 계획과 <일치\|다른 점>`/);
  assert.match(verify, /직접 봤다는 말과 실제 길이와 계획 일치가 모두 적혀야 완료로 간다/);
  // 2026-12-31 macOS 세션 둘: 계획에 전할 메시지가 없었고, 요청이 자세하다고 승인을 받지 않고 만듦
  assert.match(flow, /^1\. \*\*계획\*\*[^]*?첫 턴은 여기서 멈춘다\. 자세한 요청은 계획 승인이 아니다[^]*?^ +```text\n +전할 메시지: [^]*?^ +길이와 크기: [^]*?^ +장면: [^]*?^ +색: [^]*?^ +글꼴: <이름>\n +승인 뒤: [^\n]*node "<S>\/references\/gate\.mjs" snapshot [^]*?^2\. \*\*build/m);
});

test("audit-mock 의 ruff 규칙에 비밀번호 규칙(S)이 없고, 자격증명 판정을 보고서에 적지 않음", () => {
  const text = read("skills/audit-mock/SKILL.md");
  assert.deepEqual(text.match(/ruff\(py\): `([^`]+)`/)[1].split(",").filter((r) => !/^[A-Z]+\d*$/.test(r) || /^S\d/.test(r)), []);
  assert.match(text, /보고서에도 자격증명의 유무나 판정을 적지 않는다/);
});

test("refresh-git-ignore 는 무시된 경로의 목록을 규칙의 목록으로 읽지 않게 함", () => {
  const text = read("skills/refresh-git-ignore/SKILL.md");
  assert.doesNotMatch(text, /중복 추가 방지/);
  assert.equal(text.match(/grep -nxF/g).length, 2);
});

test("refresh-git-ignore 는 추적 여부를 규칙이 가리킬 가장 좁은 경로로 보고, 덧붙일 때 기존 줄을 바꾸지 않게 함", () => {
  const text = read("skills/refresh-git-ignore/SKILL.md");
  assert.doesNotMatch(text, /git ls-files <dir>|tracked 서브트리 밖/);
  assert.match(text, /`git ls-files -- 'tools\/__pycache__'` 가 0줄이면 상위 `tools\/` 가 추적 중이어도/);
  assert.match(text, /기존 줄 끝\(LF, CRLF\)을 따르고[^\n]*`git diff -- \.gitignore` 에 이번에 생긴 `-` 줄이 없는지/);
});

test("rfp-author 는 입력에 없는 규모를 OPEN 으로 두고, 양도를 단정하고, 못 한 검수를 알림", () => {
  const text = read("skills/rfp-author/SKILL.md");
  const review = text.slice(text.indexOf("5. **검수(별도 lane)**"), text.indexOf("6. **산출물 변환**"));
  for (const word of [/`spawn_agent`/, /`--no-review "<까닭>"`/, /변환 전에 반드시 한다/, /도구가 없거나 부름이 실패한 때만 건너뛴다/]) assert.match(review, word);
  for (const word of [/입력 자료에 있음\. 없는 것은 〈OPEN〉/, /양도한다는 단정 문장/]) assert.match(read("skills/rfp-author/references/review-request.md"), word);
  assert.match(section("skills/rfp-author/references/vendor-rfp-structure.md", "## 3."), /없는 수치는 그 칸에 `〈OPEN: 발주자 확인〉`/);
  for (const name of ["rfp-skeleton", "rfp-skeleton-public"]) assert.match(read(`skills/rfp-author/templates/${name}.md`), /\*\*전부를 발주자에게 양도한다\*\*/);
});

test("interval-report 는 READ-BACK 이 지금 시각을 찍고, 보고서를 heredoc 으로 쓰지 않게 함", () => {
  const file = "skills/interval-report/SKILL.md";
  assert.match(section(file, "### READ-BACK 불변 규칙"), /^printf 'now=%s [^\n]*date '\+%Y-%m-%d %H:%M %Z'/m);
  assert.match(section(file, "### 2. 보고서 렌더"), /셸 heredoc 으로 쓰지 않는다/);
});

test("깔린 Chromium 을 찾는 줄이 세 OS 의 기본 폴더와 PLAYWRIGHT_BROWSERS_PATH 를 봄(세 셸에서 같은 줄)", () => {
  const found = FILES.flatMap((file) => read(file).split("\n").filter((l) => /^\s*node -e .*ms-playwright/.test(l)).map((l) => ({ file, line: l.trim() })));
  assert.deepEqual(found.map(({ file }) => file).sort(), ["play-qa", "setup-playwright", "ultra-ui-qa"].map((s) => `skills/${s}/SKILL.md`));
  assert.equal(new Set(found.map(({ line }) => line)).size, 1);
  assert.deepEqual(UNITS.filter(({ text }) => /\bls "?\$\{PLAYWRIGHT_BROWSERS_PATH/.test(text)).map(where), []);
  const [{ line }] = found, body = line.slice('node -e "'.length, -1);
  // 큰따옴표 안에서 bash 와 PowerShell 이 바꾸는 글자가 없음
  assert.doesNotMatch(body, /["$`!\\]/);
  const home = mkdtempSync(join(tmpdir(), "banker-pw-")), set = join(home, "set");
  const env = { ...process.env, HOME: home, USERPROFILE: home, LOCALAPPDATA: "", XDG_CACHE_HOME: "", PLAYWRIGHT_BROWSERS_PATH: "" };
  const say = (r) => { assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  const shell = (more) => say(process.platform === "win32"
    ? spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(line, "utf16le").toString("base64")], { env: { ...env, ...more }, encoding: "utf8" })
    : spawnSync("sh", ["-c", line], { env: { ...env, ...more }, encoding: "utf8" }));
  const as = (platform) => say(spawnSync(process.execPath, ["-e", `Object.defineProperty(process,'platform',{value:'${platform}'});${body}`], { env, encoding: "utf8" }));
  try {
    for (const [platform, ...dir] of [["linux", ".cache"], ["darwin", "Library", "Caches"], ["win32", "AppData", "Local"]]) {
      const base = join(home, ...dir, "ms-playwright");
      assert.equal(as(platform), `${base}: NONE`);
      mkdirSync(join(base, "chromium-1200"), { recursive: true });
      mkdirSync(join(base, "ffmpeg-1011"));
      assert.equal(as(platform), `${base}: chromium-1200`);
    }
    assert.match(shell({}), /ms-playwright: chromium-1200$/);
    assert.equal(shell({ PLAYWRIGHT_BROWSERS_PATH: set }), `${set}: NONE`);
    mkdirSync(join(set, "chromium_headless_shell-1201"), { recursive: true });
    assert.equal(shell({ PLAYWRIGHT_BROWSERS_PATH: set }), `${set}: chromium_headless_shell-1201`);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// /app 이 없고 umask 가 077 이면 sudo mkdir -p 가 /app 을 root 만 들어가는 폴더로 만들어, 그 안의 777 폴더에도 설치하지 못했다.
test("RHEL 8 의 브라우저 자리는 /opt 이고, 전에 정한 자리는 쓸 수 있을 때만 그대로 씀", { skip: process.platform === "win32" && "RHEL 8 의 bash 블록" }, () => {
  const text = readFileSync(join(ROOT, "skills/setup-playwright/SKILL.md"), "utf8").replace(/\r\n/g, "\n");
  const block = /```bash\n( {2}F=\/etc\/profile\.d\/playwright\.sh\n[^]*?)\n {2}# X11/.exec(text)[1];
  const root = process.getuid() === 0;
  const dir = mkdtempSync(join(tmpdir(), "pw-place-"));
  const mk = (...parts) => { const d = join(dir, ...parts); mkdirSync(d, { recursive: true }); if (root) chownSync(d, 65534, 65534); return d; };
  const [bin, etc, opt, app] = ["bin", "etc", "opt", "app"].map((d) => mk(d));
  const file = join(etc, "playwright.sh"), fresh = join(opt, "playwright-browsers"), old = mk("app", "playwright-browsers");
  if (root) chownSync(dir, 65534, 65534);
  writeFileSync(join(bin, "sudo"), '#!/bin/sh\nexec "$@"\n', { mode: 0o755 });
  // 블록은 RHEL 8 의 GNU stat 을 부름. macOS 의 stat 에는 -c 가 없어 같은 값을 내는 것으로 바꿈
  if (process.platform === "darwin") writeFileSync(join(bin, "stat"), '#!/bin/sh\n[ "$1 $2" = "-c %a" ] && exec /usr/bin/stat -f %Lp "$3"\nexit 9\n', { mode: 0o755 });
  const script = block.replaceAll("/etc/profile.d/", `${etc}/`).replaceAll("/opt/", `${opt}/`);
  assert.ok(!/(?<![\w}])\/(?:etc|opt)\//.test(script.replaceAll(dir, "T")), "진짜 /etc, /opt 는 건드리지 않음");
  const run = () => {
    const r = spawnSync("bash", ["-c", `umask 077\n${script}`], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, PLAYWRIGHT_BROWSERS_PATH: "/home/me/own" }, ...(root ? { uid: 65534, gid: 65534 } : {}) });
    return [r.stdout.trim(), existsSync(file) ? readFileSync(file, "utf8") : ""];
  };
  const opened = (was) => `답에 그대로 옮길 줄: ${fresh}: 안의 것까지 권한을 777 로 바꿈(누구나 쓸 수 있음. 전: ${was}). 되돌리는 명령: \`sudo chmod -R go-w ${fresh}\`\n`;
  const expected = (place, was) => [`${was ? opened(was) : ""}브라우저 자리: ${place}`, `export PLAYWRIGHT_BROWSERS_PATH=${place}\nexport DISPLAY=:99\n`];
  try {
    assert.deepEqual(run(), expected(fresh, "폴더가 없었음"), "처음이면 /opt. 이 셸의 변수는 따르지 않음");
    assert.deepEqual(run(), expected(fresh), "다시 돌려도 같음");
    writeFileSync(file, `export PLAYWRIGHT_BROWSERS_PATH=${old}\n`);
    if (root) chownSync(file, 65534, 65534);
    assert.deepEqual(run(), expected(old), "전에 /app 에 깔았으면 그대로");
    chmodSync(app, 0);
    assert.deepEqual(run(), expected(fresh, "777"), "/app 에 들어가지 못하면 /opt");
    writeFileSync(join(bin, "stat"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    writeFileSync(file, "");
    chmodSync(fresh, 0o555);
    assert.deepEqual(run(), expected(fresh, "재지 못함"), "있던 폴더의 권한을 읽지 못하면 없었다고 하지 않음");
    rmSync(file);
    rmSync(fresh, { recursive: true });
    chmodSync(opt, 0);
    const [said, env] = run();
    assert.match(said, /에 일반 사용자로 쓸 수 없음\. 멈추고/);
    assert.equal(env, "", "쓸 수 없는 자리는 환경 파일에 적지 않음");
  } finally {
    chmodSync(app, 0o755);
    chmodSync(opt, 0o755);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("summary-wiki 는 비밀값이 든 부분만 빼고, 찾은 값을 답에도 적지 않게 함", () => {
  const check = section("skills/summary-wiki/SKILL.md", "### 4. 검증");
  assert.match(check, /\*\*그 값이 든 부분만\*\* 지우고[^\n]*페이지 전체를 빼지 않는다/);
  assert.match(check, /\*\*답과 보고에도 적지 않는다\.\*\*/);
});

test("update-banker 는 묻는 단계를 dry-run 과 실행 사이의 문장으로 두고, 두 명령을 한 블록에 두지 않음", () => {
  const step = section("skills/update-banker/SKILL.md", "### 3. Codex 채널");
  const plan = step.search(/^banker setup --codex --dry-run$/m), ask = step.indexOf("답을 받기 전에는 3을 하지 않는다"), run = step.search(/^banker setup --codex$/m);
  assert.ok(plan > 0 && plan < ask && ask < run, `${plan} ${ask} ${run}`);
  assert.match(step, /확인 없이 하라고 했으면, 묻지 않고/);
});

test("마지막 보고가 넘쳤던 자리, 다시 읽기, 원본에 없는 판단을 숨기지 않게 함", () => {
  assert.match(section("skills/vertical-pptx/SKILL.md", "## verify-before-claim"), /`TEXT_OVERFLOW` 가 나왔으면 마지막 보고에 넘친 자리와 고친 `rows` 의 앞뒤 값/);
  assert.match(section("skills/setup-lsp/SKILL.md", "### 7-Claude"), /반드시 적는다: [^\n]*`\/reload-plugins`[^\n]*"서버 인식 미확인"/);
  assert.match(read("skills/summary-wiki/SKILL.md"), /^- 나쁜 예: [^\n]*으로 대체/m);
  assert.match(section("skills/summary-wiki/SKILL.md", "### 4. 검증"), /node "<S>\/scripts\/digest-check\.mjs" docs\/wiki-digest\.md --before /);
});

// 203wd 의 motion-graphic-setup 은 "오프라인이면 되지 않을 수 있음" 을 빼고 다시 썼다. 여덟 스킬의 확인 스크립트는 이름이 같아 훅의 인자도 같다
const CHECKED = FILES.filter((file) => /^skills\/[^/]+\/scripts\/setup-check\.sh$/.test(file)).map((file) => file.split("/")[1]);
const HOOK = /\nhooks:\n  Stop:\n    - hooks:\n        - type: command\n          command: '([^'\n]+)'\n          timeout: 10$/;
/** 도구 호출과 그 결과로 만든 한 턴에서, 답이 answer 일 때 훅이 돌려주는 이유. 막지 않으면 "" */
function stopped(answer, runs, more = {}) {
  const turn = runs.flatMap(([command, out], i) => [{ type: "assistant", message: { content: [{ type: "tool_use", id: `t${i}`, name: "Bash", input: { command } }] } }, { type: "user", message: { content: [{ type: "tool_result", tool_use_id: `t${i}`, content: out }] } }]);
  const log = [{ type: "user", message: { content: "설치해 줘" } }, ...turn].map((x) => JSON.stringify(x)).join("\n");
  return decide({ transcript_path: "x", last_assistant_message: answer, ...more }, "setup-check.", () => log)?.reason ?? "";
}
const checkRun = (skill, text, ext = "sh") => [`bash "/p/skills/${skill}/scripts/setup-check.${ext}"`, `[보낼 글]\n${text}\n[보낼 글 끝]\n[다음 물음] 다시 돌림\n`];

test("보낼 글을 내는 설치 스킬은 모두 같은 Stop 훅을 달고, 인자는 .sh 와 .ps1 에 모두 걸림", () => {
  assert.deepEqual(CHECKED.toSorted(), ["docs-setup", "motion-graphic-setup", "setup-java", "setup-node", "setup-python", "setup-sandbox", "setup-tmux", "vertical-pptx-setup"]);
  for (const skill of CHECKED) {
    // 한 줄이 셸마다 어떻게 도는지는 hooks/with-node.test.mjs 가 본다
    assert.equal(HOOK.exec(read(`skills/${skill}/SKILL.md`).split("\n---\n")[0])?.[1], HOOK.exec(read("skills/setup-node/SKILL.md").split("\n---\n")[0])[1], skill);
    for (const ext of ["sh", "ps1"]) {
      assert.ok(existsSync(join(ROOT, "skills", skill, "scripts", `setup-check.${ext}`)));
      assert.ok(stopped("다 됩니다", [checkRun(skill, "- 오프라인이면 되지 않을 수 있음", ext)]).includes("\n- 오프라인이면 되지 않을 수 있음\n"), `${skill} ${ext}`);
    }
  }
});

test("설치 스킬의 훅은 스크립트와 스킬 글을 읽기만 한 결과를 보낼 글로 잡지 않음", () => {
  for (const skill of CHECKED) for (const name of ["SKILL.md", ...["setup-check.sh", "setup-check.ps1", "new-shell.sh", "new-shell.ps1"].map((n) => `scripts/${n}`)]) {
    const text = readFileSync(join(ROOT, "skills", skill, name), "utf8");
    assert.equal(replyIn(text), null, `${skill}/${name}`);
    assert.equal(stopped("끝", [[`cat /p/${name} /p/setup-check.sh; ls /p/setup-check.ps1`, text]]), "");
  }
});

test("설치 스킬 여럿을 한 턴에 부르면 훅은 스킬마다 마지막 글을 한 번에 요구하고, configure 가 낸 줄은 요구하지 않음", () => {
  const turn = [checkRun("setup-java", "- java 17"), checkRun("setup-java", "- java 21"), checkRun("setup-sandbox", "- bwrap 0.4"), ['bash "/p/skills/setup-sandbox/scripts/configure.sh" claude', "답에 그대로 옮길 줄: 켬\n[마지막 답] 7단계의 setup-check 가 낸 [보낼 글] 과 [보낼 글 끝] 사이의 줄을 넣음\n"]];
  const reason = stopped("끝", turn);
  assert.ok(["\n- java 21\n", "\n- bwrap 0.4\n"].every((x) => reason.includes(x)) && !reason.includes("java 17") && !reason.includes("켬"), reason);
  const rest = stopped("- bwrap 0.4", turn);
  assert.ok(rest.includes("\n- java 21\n") && !rest.includes("- bwrap 0.4"), "답에 빠진 것만");
  assert.match(reason, /더할 말은 그 아래에/);
  assert.equal(stopped("- java 21\n\n- bwrap 0.4\n켬", turn), "");
  assert.equal(stopped("끝", turn, { stop_hook_active: true }), "", "다섯 훅이 되풀이해 막지 않음");
});

test("setup 의 목록은 순서의 조건을 setup-playwright 가 필요한 조건으로 읽히게 하지 않고, 보고는 스크립트가 낸 글을 먼저 붙이게 함", () => {
  for (const file of ["commands/setup.md", "codex/command-skills/setup/SKILL.md"]) {
    const text = read(file), item = (name) => text.split("\n").find((l) => l.includes(`- **${name}** `));
    assert.match(item("setup-playwright"), /`ultra-ui-qa`·`audit-web-page`·`ultra-chain` 은 PC 에 Chrome 이 있어도 필요/, file);
    assert.doesNotMatch(item("setup-persona-feedback"), /playwright/, file);
    assert.match(text, /모두 없으면 그 전에 setup-playwright 도 실행한다\([^)]*필요한지를 정하는 조건이 아님\)/, file);
    assert.match(text, /^3\. \*\*마무리 보고\(한글\)\*\*: [^\n]*`\[보낼 글\]` 과 `답에 그대로 옮길 줄:` 뒤의 글을 스킬마다 글자 그대로 먼저 붙인다\. 고른 항목마다 한 묶음이고, 이미 있어 깔지 않은 항목도 빼지 않는다\./m, file);
    assert.match(text, /검증 절에 있는 명령은 설치가 모두 끝난 뒤 적힌 그대로 돌린다\. 이미 있어 깔지 않은 항목의 것도 돌린다\./, file);
  }
});

// Rocky 8 과 Intel macOS 에서 pip 이 맞는 wheel 이 없는 새 semgrep 의 sdist 를 골라, 핵심 실행 파일 없이 종료 0 으로 끝났다.
// RHEL 8 의 python3(3.6)은 0.81.0 을 깔았다. semgrep 이 안 돌자 cat 으로 읽고 5행을 6행이라 적었다(2026-12-28).
const AUDIT = "skills/audit-security/SKILL.md";
const auditBlock = (lang) => [...read(AUDIT).matchAll(/```(\w*)\n([\s\S]*?)```/g)].find((m) => m[1] === lang && m[2].includes("--only-binary semgrep"))?.[2] ?? "";
const NO_CORE = "Failed to find semgrep-core in PATH or in the semgrep package.";
const SEMGREP = (core) => `#!/bin/sh
[ "$1" = --version ] && { ${core ? "echo 1.157.0" : `echo '${NO_CORE}' >&2; exit 2`}; exit; }
${core ? "" : `echo '${NO_CORE}' >&2; exit 2`}
[ -s probe.yml ] || exit 7
n=$(grep -n 'eval(' probe.py | cut -d: -f1); echo '{"results":[{"start":{"col":1,"line":'"$n"',"offset":1}}]}'
`;
// 가짜 Python: 판 확인은 문서의 식을 그대로 읽어 견주고, pip 은 맞는 wheel 이 없으면 --only-binary 가 있을 때만 실패함
const fakePython = (minor, { wheel, core, log, dir }) => `#!/bin/sh
echo "$*" >> "${log}"
case "$1 $2" in
  "-c "*) min=$(printf %s "$2" | sed -n 's/.*sys\\.version_info < (3, \\([0-9]*\\)).*/\\1/p'); [ ${minor} -ge "\${min:-0}" ]; exit;;
  "-m venv") mkdir -p "$4/bin" "$4/Scripts"; rm -rf "$4/${dir === "bin" ? "Scripts" : "bin"}"; cp "$0" "$4/${dir === "bin" ? "bin/python" : "Scripts/python.exe"}"; exit;;
  "-m pip") at="$(dirname "$0")/${dir === "bin" ? "semgrep" : "semgrep.exe"}"
    case "$*" in *"--only-binary semgrep "*) ${wheel ? "" : "echo 'ERROR: No matching distribution found for semgrep' >&2; exit 1"};; *) cp "${log}.nocore" "$at"; exit;; esac
    cp "${log}.${core ? "core" : "nocore"}" "$at"; exit;;
esac
exit 9
`;
// pwsh 의 시작 캐시는 한 폴더를 같이 씀(새 폴더마다 몇 초씩 더 걸림)
const AUDIT_ENV = pwshEnv();
after(() => rmSync(AUDIT_ENV.home, { recursive: true, force: true }));
const runAudit = (t, sh, { pythons = {}, path, wheel = true, core = true }) => {
  const ps = sh === "powershell", home = realpathSync(mkdtempSync(join(tmpdir(), "banker-audit-")));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const bin = join(home, "fakebin"), log = join(home, "log"), exe = (file, text) => writeFileSync(file, text, { mode: 0o755 });
  mkdirSync(bin);
  for (const n of ["mktemp", "grep", "sed", "ls", "head", "cat", "cut", "cp", "rm", "mkdir", "dirname"]) symlinkSync(["/usr/bin", "/bin"].map((d) => join(d, n)).find(existsSync), join(bin, n));
  exe(`${log}.core`, SEMGREP(true));
  exe(`${log}.nocore`, SEMGREP(false));
  if (path !== undefined) exe(join(bin, "semgrep"), SEMGREP(path));
  for (const [name, minor] of Object.entries(pythons)) exe(join(bin, name), fakePython(minor, { wheel, core, log, dir: ps ? "Scripts" : "bin" }));
  const file = join(home, "audit.ps1");
  if (ps) writeFileSync(file, `\ufeff${auditBlock("powershell")}`);
  const run = () => {
    writeFileSync(log, "");
    const [cmd, args] = ps ? [PS, ["-NoProfile", "-NonInteractive", "-File", file]] : [sh, [...(sh.endsWith("zsh") ? ["-f"] : ["--noprofile", "--norc"]), "-c", auditBlock("bash")]];
    const r = spawnSync(cmd, args, { encoding: "utf8", cwd: home, env: { ...AUDIT_ENV.env, HOME: home, PATH: bin, TMPDIR: home } });
    return { says: r.stdout.split("\n").filter((l) => l.startsWith("판정: ")).join("\n"), err: r.stderr, log: readFileSync(log, "utf8") };
  };
  return { run, home, bin };
};
const AUDIT_SHELLS = [...SHELLS, "powershell"];

test("audit-security 의 semgrep 블록이 wheel 만 받아 깔고, 핵심 실행 파일까지 도는 것만 있다고 함", { skip: WINDOWS && "가짜 도구가 sh 스크립트" }, async (t) => {
  for (const sh of AUDIT_SHELLS) await t.test(`${t.name}(${sh})`, lacks(sh), () => {
    const ps = sh === "powershell", py = ps ? "py" : "python3.12", at = ps ? "Scripts/semgrep.exe" : "bin/semgrep";
    const fresh = runAudit(t, sh, { pythons: { [py]: 12 } }), ok = `판정: semgrep 은 ${fresh.home}/.local/share/banker-semgrep/${at} (1.157.0)`;
    const first = fresh.run();
    assert.equal(first.says, ok, `${sh}: ${first.err}`);
    assert.match(first.log, /^-m pip install -q --disable-pip-version-check --only-binary semgrep semgrep>=1\.76$/m, sh);
    const again = fresh.run();
    assert.deepEqual([again.says, again.log], [ok, ""], `${sh}: 두 번째는 Python 도 부르지 않음`);
    writeFileSync(join(fresh.home, ".local/share/banker-semgrep", at), SEMGREP(false));
    assert.equal(fresh.run().says, ok, `${sh}: 깨진 venv 는 다시 만듦`);

    const own = runAudit(t, sh, { path: true }), had = own.run();
    assert.deepEqual([had.says, had.log], [`판정: semgrep 은 ${own.bin}/semgrep (1.157.0)`, ""], sh);
    assert.match(runAudit(t, sh, { path: false, pythons: { [py]: 12 } }).run().says, /banker-semgrep/, `${sh}: PATH 의 것이 핵심 실행 파일 없이 깔려 있음`);
  });
});

test("audit-security 의 semgrep 블록이 옛 Python, Python 없음, 맞는 wheel 없음, 핵심 실행 파일 없음을 미커버로 적음", { skip: WINDOWS && "가짜 도구가 sh 스크립트" }, async (t) => {
  for (const sh of AUDIT_SHELLS) await t.test(`${t.name}(${sh})`, lacks(sh), () => {
    const ps = sh === "powershell", name = ps ? "python" : "python3", noPython = "판정: SAST 미커버 - venv 를 만들 수 있는 Python 3.9 이상이 없음. setup-python 스킬을 권함";
    assert.equal(runAudit(t, sh, {}).run().says, noPython, sh);
    const old = runAudit(t, sh, { pythons: { [name]: 6 } }).run();
    assert.equal(old.says, noPython, sh);
    assert.doesNotMatch(old.log, /-m (?:venv|pip)/, sh);
    assert.match(runAudit(t, sh, { pythons: { [name]: 6, [ps ? "python3" : "python3.9"]: 9 } }).run().says, /^판정: semgrep 은 /, `${sh}: 3.6 옆의 3.9`);
    const none = runAudit(t, sh, { pythons: { [name]: 12 }, wheel: false }).run();
    assert.equal(none.says, `판정: SAST 미커버 - semgrep 을 깔지 못함. 위의 오류가 No matching distribution found 면 이 기기와 ${name} 에 맞는 wheel 이 없음`, sh);
    assert.match(none.err, /No matching distribution found for semgrep/, sh);
    assert.equal(runAudit(t, sh, { pythons: { [name]: 12 }, core: false }).run().says, `판정: SAST 미커버 - semgrep 이 깔렸으나 핵심 실행 파일이 돌지 않음: ${NO_CORE}`, sh);
  });
});

test("audit-security 가 소스를 직접 읽을 때 쓰는 명령이 줄 번호를 찍음", { skip: WINDOWS && "bash 블록" }, (t) => {
  const lines = section(AUDIT, "### SAST").split("\n").filter((l) => l.startsWith("git -C "));
  assert.equal(lines.length, 2);
  const root = mkdtempSync(join(tmpdir(), "banker-audit-src-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src/list.js"), "const cp = require('child_process');\n\nmodule.exports = (dir) => {\n  // 목록\n  return cp.execSync('ls ' + dir);\n};\n");
  const run = (line, repo) => spawnSync("/bin/bash", ["--noprofile", "--norc", "-c", (repo ? line : line.replace("--untracked", "--no-index")).replace("<소스 경로들>", "src").replace("<더 읽을 파일>", "src/list.js")],
    { encoding: "utf8", env: { PATH: process.env.PATH, HOME: root, ROOT: root, GIT_CEILING_DIRECTORIES: dirname(root) } }).stdout;
  const seen = (repo) => { for (const line of lines) assert.match(run(line, repo), /^src\/list\.js:5: {2}return cp\.execSync\(/m, `${repo ? "저장소" : "저장소 아님"}: ${line}`); };
  seen(false);
  spawnSync("git", ["init", "-q", root]);
  seen(true);
  assert.match(run(lines[1], true), /^src\/list\.js:1:[\s\S]*^src\/list\.js:6:/m);
  assert.match(section(AUDIT, "## 불변 원칙"), /`LINE` 은 도구의 JSON 이나 `-n` 출력에 찍힌 번호를 옮긴다/);
});

// 한 도구만 찾은 HIGH 가 심각도 절에 들어가 needs-review 절이 비자 "모든 finding 이 2개 이상 도구로 합의" 라고 적었다(2026-12-30)
test("audit-security 의 지적 표가 심각도와 찾은 도구를 다른 칸에 두고, 직접 읽은 것은 도구로 세지 않음", () => {
  const report = section(AUDIT, "## 산출물"), matrix = section(AUDIT, "## 교차검증 매트릭스");
  const [head, , row] = report.split("\n").filter((l) => l.startsWith("  |")).map((l) => l.split("|").slice(1, -1).map((c) => c.trim()));
  assert.deepEqual(head, ["심각도", "지적(CVE-ID/RuleID)", "위치", "찾은 도구", "판정"]);
  assert.deepEqual([row[0], row[3], row[4]], ["HIGH", "semgrep", "`needs-review`"]);
  assert.doesNotMatch(report, /→ 🟡 needs-review/);
  assert.match(report, /리포트와 마지막 답에 같은 칸[^\n]*하나라도 있으면 "모두 합의" 류의 문장을 쓰지 않는다/);
  assert.match(matrix, /JSON 에 낸 도구만 세고, 소스를 직접 읽어 확인한 것과 그 도구의 JSON 에서 ID 를 읽지 않은 것은 세지 않는다/);
});

// 판 확인과 사용 통계는 기본으로 켜져 있다. detect-secrets 의 --no-verify 는 class-guards 가 저장소 전체에서 본다
test("audit-security 의 semgrep, trivy 명령이 사용 통계와 판 확인을 끔", () => {
  assert.match(section(AUDIT, "### SAST"), /scan --config [^`]*--metrics off --disable-version-check --json/);
  assert.match(read(AUDIT), /^\| \*\*trivy\*\* \| `fs [^`]*--disable-telemetry --skip-version-check` \|/m);
  assert.match(read(AUDIT), /`GRYPE_CHECK_FOR_APP_UPDATE=false`/);
});

// 남의 저장소를 읽기만 한다는 약속: pip-audit -r 은 setup.py 를 돌렸고, 저장소 안에서 돌린 Python 도구는 저장소의 모듈을 불러왔다(2026-12-30 실측)
test("audit-security 의 도구가 감사 대상 저장소의 코드를 돌리지 않음", () => {
  const scan = section(AUDIT, "## 2단계");
  assert.match(scan, /도구는 작업 폴더에서\(`cd "\$OUT"`\) 돌리고 저장소는 절대 경로로 준다/);
  assert.match(section(AUDIT, "### SCA"), /^\| \*\*osv-scanner\*\* \| `[^`]*--no-call-analysis=go /m);
  assert.match(read(AUDIT), /`\(cd "\$OUT" && detect-secrets -C \$ROOT scan --no-verify\)`/);
  const runs = read(AUDIT).match(/^\| \*\*pip-audit\*\* \| `[^`]*-r [^`]*`/gm);
  assert.equal(runs.length, 1);
  assert.match(runs[0], /`--no-deps --disable-pip -f json -r \$ROOT\//);
  assert.match(read(AUDIT), /플래그를 빼고 다시 돌리지 않는다\. "미커버: pip-audit/);
  assert.doesNotMatch(read(AUDIT), /\(cd \$ROOT && |`mvn /);
});

test("audit-security 의 .npmrc 확인이 환경 변수를 쓰는 파일만, 값 없이 이름으로 찍음", { skip: WINDOWS && "bash 블록" }, (t) => {
  const line = read(AUDIT).split("\n").find((l) => l.startsWith("git -C ") && l.includes(".npmrc"));
  const root = mkdtempSync(join(tmpdir(), "banker-audit-npmrc-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "app")); mkdirSync(join(root, "web"));
  writeFileSync(join(root, "app/.npmrc"), "registry=https://example.invalid/${HOME}/\n");
  writeFileSync(join(root, "web/.npmrc"), "registry=https://example.invalid/\n");
  writeFileSync(join(root, ".gitignore"), ".npmrc\n");
  const run = (l) => spawnSync("/bin/bash", ["--noprofile", "--norc", "-c", l], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: root, ROOT: root, GIT_CEILING_DIRECTORIES: dirname(root) } }).stdout;
  assert.equal(run(line.replace("--untracked --no-exclude-standard", "--no-index")), "app/.npmrc\n");
  spawnSync("git", ["init", "-q", root]);
  assert.equal(run(line), "app/.npmrc\n");
});

// "키 값은 기록하지 않았습니다" 라고 답하면서 결과 JSON 에 키를 평문으로 남겼다(2026-12-30). 가짜 키는 조각을 이어 만든다
const LEFTOVERS = join(ROOT, "skills/audit-security/scripts/key-leftovers.mjs");
const FAKE = { stripe: ["sk", "live", "Zq8Rt2Lm5Vx9Kd3Wn7Pb4Hs6"].join("_"), message: ["gh" + "p", "Ab3".repeat(12)].join("_"), password: "Vq7-tulip-93" };
function auditRepo(t) {
  const base = mkdtempSync(join(tmpdir(), "banker-audit-keys-")), root = join(base, "repo"), out = join(base, "out");
  t.after(() => rmSync(base, { recursive: true, force: true }));
  mkdirSync(join(root, "config"), { recursive: true }); mkdirSync(out);
  const git = (...a) => { const r = spawnSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", "-c", "core.hooksPath=/dev/null", ...a], { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  writeFileSync(join(root, "config/pay.js"), `// pay\nconst key = "${FAKE.stripe}";\n`);
  git("init", "-q"); git("add", "."); git("commit", "-q", "-m", "one");
  const commit = git("rev-parse", "HEAD");
  // the key is now only in the history, and the password only in the working tree
  writeFileSync(join(root, "config/pay.js"), `// pay\nconst password = "${FAKE.password}";\n`);
  const leak = (Secret, extra) => ({ RuleID: "stripe-access-token", StartLine: 2, EndLine: 2, StartColumn: 15, EndColumn: 48, Match: Secret, Secret, File: "config/pay.js", ...extra });
  const save = (name, v, enc) => writeFileSync(join(out, name), typeof v === "string" ? Buffer.from(v, enc) : JSON.stringify(v));
  const check = (...more) => {
    const r = spawnSync(process.execPath, [LEFTOVERS, root, out, ...(more.length ? more : ["--no-report"])], { encoding: "utf8" });
    for (const v of Object.values(FAKE)) assert.ok(!(r.stdout + r.stderr).includes(v), "값을 찍음");
    return { status: r.status, text: r.stdout, last: r.stdout.trim().split("\n").at(-1) };
  };
  return { base, root, out, commit, leak, save, check };
}

test("audit-security 의 확인 스크립트가 결과 폴더에 남은 키를 파일 이름으로만 알림", (t) => {
  const { base, commit, leak, save, check } = auditRepo(t);
  assert.deepEqual([check().status, check().last], [2, "판정: 재지 못함 - 결과 폴더에 시크릿 도구의 JSON 이 없음. 리포트는 만들지 않음"]);
  save("gitleaks-git.json", [leak("REDACTED", { Commit: commit, Message: "one" })]);
  assert.deepEqual([check().status, check().last], [0, "판정: 도구가 찾은 키 값 1개가 결과 폴더의 파일 1개에 없음. 리포트는 만들지 않음"]);
  // the value comes from the commit, so a copy in any other file is found, also in UTF-16 (PowerShell 5.1 `>`)
  save("semgrep.json", "\ufeff" + JSON.stringify({ note: `"${FAKE.stripe}"` }), "utf16le");
  assert.match(check().text, /^키가 남은 파일: "semgrep\.json"\(찾은 값 1개\)$/m);
  assert.equal(check().status, 1);
  save("semgrep.json", "{}");
  // without --redact
  save("gitleaks-git.json", [leak(FAKE.stripe, { Commit: commit, Message: "one" })]);
  assert.match(check().text, /^키가 남은 파일: "gitleaks-git\.json"/m);
  // --redact leaves a key in the commit message
  save("gitleaks-git.json", [leak("REDACTED", { Commit: commit, Message: `key ${FAKE.message}` })]);
  assert.match(check().text, /^키가 남은 파일: "gitleaks-git\.json"\(키 모양의 글\)$/m);
  // a report outside the result folder
  save("gitleaks-git.json", [leak("REDACTED", { Commit: commit, Message: "one" })]);
  writeFileSync(join(base, "report.md"), FAKE.stripe);
  assert.equal(check().status, 0);
  assert.equal(check(join(base, "report.md")).status, 1);
});

test("audit-security 의 확인 스크립트가 detect-secrets 의 값을 SHA-1 로 찾고, 못 꺼낸 값이 있으면 다 쟀다고 하지 않음", (t) => {
  const { save, check } = auditRepo(t), sha1 = (s) => createHash("sha1").update(s).digest("hex");
  const ds = (hashed_secret, line_number = 2) => ({ version: "1.5.0", plugins_used: [{}], results: { "config/pay.js": [{ type: "Secret Keyword", hashed_secret, line_number }] } });
  save("detect-secrets.json", ds(sha1(FAKE.password)));
  assert.equal(check().status, 0, check().text);
  assert.match(check().text, /^값의 SHA-1 이 있는 파일: "detect-secrets\.json"/m);
  save("rerun.sh", `X='${FAKE.password}'\n`);
  assert.match(check().text, /^키가 남은 파일: "rerun\.sh"/m);
  save("rerun.sh", "");
  save("detect-secrets.json", ds(sha1("다른 값")));
  assert.deepEqual([check().status, /^판정: 일부만 잼 /.test(check().last)], [2, true]);
  assert.match(check().text, /^값을 꺼내지 못한 지적: 1건$/m);
  // without the SHA-1 the value is unknown: no crash, and not "none is there"
  save("detect-secrets.json", ds(undefined));
  assert.deepEqual([check().status, /^판정: 일부만 잼 /.test(check().last)], [2, true], check().text);
  assert.match(check().text, /^읽은 시크릿 결과: "detect-secrets\.json" 1건/m);
  assert.match(check().text, /^값을 꺼내지 못한 지적: 1건$/m);
});

// 두 세션이 리포트를 쓰기 전에 돌리고 다시 돌리지 않았다(2026-12-30)
test("audit-security 의 확인 스크립트가 리포트를 보기 전에는 판정을 내지 않고, 찍은 명령을 그대로 돌리면 끝남", (t) => {
  const { base, out, commit, leak, save, check } = auditRepo(t);
  save("gitleaks-git.json", [leak("REDACTED", { Commit: commit, Message: "one" })]);
  save("README.md", "도구에 든 글이나 앞 감사의 리포트");
  const early = (...a) => {
    const r = check(...a);
    assert.equal(r.status, 3);
    assert.doesNotMatch(r.text, /^판정:|마지막 답에 아래 줄/m);
    assert.match(r.text, /^지금까지: 도구가 찾은 키 값 1개가 결과 폴더의 파일 \d개에 없음\n아직 끝나지 않음: 리포트를 보지 않았음/m);
    return r;
  };
  early(join(out, "gitleaks-git.json")); // a file, but no report
  assert.match(early(join(base, "later.md")).text, /^없는 파일: .*later\.md"$/m);
  const args = [...early("").last.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.equal(args[0], LEFTOVERS);
  assert.equal(args[3], join(out, "audit-report.md"));
  const again = () => { const r = spawnSync(process.execPath, args, { encoding: "utf8" }); return [r.status, r.stdout.trim().split("\n").slice(-2)]; };
  const copy = "마지막 답에 아래 줄을 그대로 옮김(파일을 더 쓰거나 고치면 다시 돌림)";
  assert.equal(again()[0], 3);
  save("audit-report.md", "x");
  assert.deepEqual(again(), [0, [copy, "판정: 도구가 찾은 키 값 1개가 결과 폴더와 리포트의 파일 3개에 없음"]]);
  save("audit-report.md", FAKE.stripe);
  assert.equal(again()[0], 1);
  save("audit-report.md", "x");
  // outside the result folder
  const outside = join(base, "it's a report.md");
  writeFileSync(outside, "x");
  assert.deepEqual([check(outside).status, check(outside).last], [0, "판정: 도구가 찾은 키 값 1개가 결과 폴더와 리포트의 파일 4개에 없음"]);
  // packed: its text is not seen
  writeFileSync(join(base, "report.docx"), "PK\x03\x04");
  assert.deepEqual([check(join(base, "report.docx")).status, check(join(base, "report.docx")).last], [2, "판정: 일부만 잼 - 도구가 찾은 키 값 1개가 결과 폴더와 리포트의 파일 3개에 없음"]);
  // no report is made: done at once
  assert.deepEqual([check("--no-report").status, check("--no-report").last], [0, "판정: 도구가 찾은 키 값 1개가 결과 폴더의 파일 3개에 없음. 리포트는 만들지 않음"]);
});

// Codex 의 Linux 샌드박스는 자식이 파이프에 쓴 것을 종료 0 으로 잃을 수 있다(0.179.0 은 node 자식만, git 은 온전)
test("audit-security 의 확인 스크립트가 git 의 출력을 잃으면, 그 커밋과 같은 작업 파일에서만 값을 꺼냄", { skip: WINDOWS && "sh 로 쓴 가짜 git" }, (t) => {
  const { base, root, out, commit, leak, save } = auditRepo(t), bin = join(base, "bin");
  const real = spawnSync("/bin/sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
  mkdirSync(bin);
  writeFileSync(join(bin, "git"), `#!/bin/sh\ncase " $* " in *" cat-file "*) exit 0 ;; esac\nexec "${real}" "$@"\n`, { mode: 0o755 });
  const last = () => { const r = spawnSync(process.execPath, [LEFTOVERS, root, out, join(out, "report.md")], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } }); return [r.status, r.stdout.trim().split("\n").at(-1)]; };
  save("gitleaks-git.json", [leak("REDACTED", { Commit: commit, Message: "one" })]);
  save("report.md", "x");
  // line 2 of the working file holds another value
  assert.deepEqual(last(), [2, "판정: 일부만 잼 - 도구가 찾은 키 값 0개가 결과 폴더와 리포트의 파일 2개에 없음"]);
  for (const eol of ["\n", "\r\n"]) {
    writeFileSync(join(root, "config/pay.js"), ["// pay", `const key = "${FAKE.stripe}";`, ""].join(eol));
    save("report.md", "x");
    assert.deepEqual(last(), [0, "판정: 도구가 찾은 키 값 1개가 결과 폴더와 리포트의 파일 2개에 없음"]);
    save("report.md", FAKE.stripe);
    assert.deepEqual(last(), [1, "판정: 키가 남은 파일 1개(결과 폴더와 리포트의 파일 2개 가운데)"]);
  }
});

test("audit-security 가 키를 가리고, 남았는지는 스크립트의 판정으로만 말하게 함", () => {
  const all = read(AUDIT), runs = all.match(/`gitleaks (?:git|dir) [^`]*`/g);
  assert.equal(runs.length, 2);
  for (const r of runs) assert.match(r, /^`gitleaks (?:git|dir) "\$ROOT" --redact --report-format json --report-path "\$OUT\/[\w-]+\.json"`$/);
  const check = section(AUDIT, "### 결과 폴더에 키가 남았는지 확인");
  assert.match(check, /^node "<스킬 폴더>\/scripts\/key-leftovers\.mjs" "\$ROOT" "\$OUT" "<리포트 파일>"$/m);
  assert.match(check, /러너, 리포트 차례로 다 쓴 뒤, 마지막 답 바로 앞에 돌린다/);
  assert.match(check, /`판정` 까지 모두 마지막 답에 글자 그대로 옮긴다[^\n]*리포트에는 적지 않는다/);
  assert.ok(readFileSync(LEFTOVERS, "utf8").includes(check.match(/"(마지막 답에[^"]*)"/)[1]), "스킬이 말하는 줄을 스크립트가 찍음");
  assert.match(all, /\`\$OUT\/<도구>\.rc\` 로 남긴다/);
  assert.match(all, /\*\*npm audit\*\* [^\n]*via\[\]\.url/);
  assert.match(section(AUDIT, "## 산출물"), /축\(SCA, SAST, Secrets\)마다 본 범위를 적는다[\s\S]*`--version` 으로 찍은 값만/);
  assert.doesNotMatch(all, /deps\.dev 전이의존성/);
});

// 도구를 돌리기 전에 프로젝트를 훑으며 키가 든 설정 파일을 cat 했다(2026-12-30)
test("audit-security 는 본문을 Secrets 축 뒤에, 걸리지 않은 파일만 읽음", () => {
  assert.match(section(AUDIT, "## 불변 원칙"), /먼저 파일 이름만 보고, 본문은 Secrets 축을 돌린 뒤 걸리지 않은 파일만 읽는다/);
  assert.match(section(AUDIT, "### SAST"), /시크릿이 걸린 파일은 경로에서 뺀다/);
  assert.match(section(AUDIT, "## 교차검증 매트릭스"), /직접 read 보강\(시크릿 지적은 제외\)/);
});

// Rocky 8 의 python3(3.6)에서 pymupdf 는 소스 빌드로 실패하고, pymupdf4llm 은 빈 2.0 이 종료 0 으로 깔렸다(2026-12-30 실측).
const PDF = "skills/pdf-vision-extract/SKILL.md", PDF_PY = join(ROOT, "skills/pdf-vision-extract/scripts/pdf_pages.py");
const { bin: ANY_PYTHON, skip: NO_PYTHON } = findPython("import sys; sys.exit(sys.version_info < (3, 6))", "3.6 이상", ["py"]);

test("pdf-vision-extract 의 글이 pip 이나 python -c 를 따로 부르지 않고, 못 하면 4절로 보냄", () => {
  const text = read(PDF), calls = [...text.matchAll(/^python3 .*$/gm)].map((m) => m[0]);
  assert.equal(calls.length, 3);
  assert.ok(calls.every((c) => c.startsWith('python3 "<S>/scripts/pdf_pages.py" "<pdf-path>"')), calls.join("\n"));
  assert.doesNotMatch(text, /pip install|python3? -c|import fitz/);
  assert.match(text, /`NOT RENDERED: <reason>` \(exit 3\)[^\n]*section 4[^\n]*setup-python/);
  assert.match(text, /On Windows write `py` or `python` for `python3`/);
  assert.match(text, /^\| ImageMagick \| `magick -density 190 in\.pdf -scene 1 out\/page-%03d\.png` \| [^|]*without `magick`[^|]*`convert`\. Not on Windows/m);
});

// 가짜 기기: 이름마다 판과 되는 일을 정하고, 부른 명령을 적음. 진짜 pip 은 부르지 않음
const PDF_FAKE = `
import json, runpy, sys
m = runpy.run_path(sys.argv[1]); g = m["find_python"].__globals__; out = []
def machine(have, wheel=True, empty=False, text=False, may=True, own=None):
    state = {"own": own}; log = []
    own_path = g["venv_python"](g["OWN"]); docs = g["venv_python"](g["DOCS"])
    def run(cmd, timeout=0):
        exe, rest = cmd[0], " ".join(cmd[1:])
        if exe == own_path:
            if state["own"] is None: return 1, "no such file"
            if "pip install" in rest:
                log.append(rest)
                if rest.endswith(" pip"): return 0, ""
                if not wheel: return 1, "Looking\\nERROR: No matching distribution found for pymupdf\\nhint"
                state["own"] = "" if empty else ("render text" if "pymupdf4llm" in rest else "render"); return 0, ""
            can = state["own"]
        elif exe in have: can = have[exe][1]
        else: return 1, "no such file"
        if "-m venv" in rest: log.append(exe + " venv"); state["own"] = ""; return 0, ""
        if "version_info" in rest: return (0 if have[exe][0] >= 9 else 1), ""
        need = "text" if "pymupdf4llm" in rest else "render"
        return (0, "") if need in can.split() else (1, "Traceback\\nModuleNotFoundError: No module named " + need)
    if "docs" in have: have[docs] = have.pop("docs")
    g["run"] = run; g["shutil"] = type("S", (), {"which": staticmethod(lambda n: n if n in have else None)})
    g["sys"] = type("Y", (), {"executable": "python3"})
    check, pk = (g["TEXT"], g["TEXT_PKGS"]) if text else (g["RENDER"], g["RENDER_PKGS"])
    py, why = m["find_python"](check, pk, may)
    out.append({"py": {own_path: "OWN", docs: "DOCS"}.get(py, py), "why": why, "log": log})
machine({"python3": (6, ""), "python3.12": (12, "render")})
machine({"python3": (6, ""), "docs": (12, "render")})
machine({"python3": (6, ""), "python3.9": (9, "")})
machine({"python3": (6, "")})
machine({"python3": (12, "")}, wheel=False)
machine({"python3": (12, "")}, text=True, empty=True)
machine({"python3": (12, "render")}, text=True)
machine({"python3": (12, "")}, may=False)
machine({"python3": (12, "")}, text=True, own="render")
machine({"py": (12, ""), "python": (8, "")})
print(json.dumps(out))
`;
test("pdf_pages.py 가 실제로 그려지는 Python 을 고르고, 깔 때는 wheel 만 받아 다시 확인하며, 못 하면 까닭을 냄", () => {
  assert.ok(ANY_PYTHON, NO_PYTHON);
  const r = spawnSync(ANY_PYTHON, ["-B", "-c", PDF_FAKE, PDF_PY], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const [other, docs, old39, only36, noWheel, empty, text, offline, keep, windows] = JSON.parse(r.stdout);
  const pip = "-m pip install -q --timeout 15 --retries 1 --only-binary :all:", up = `${pip} -U pip`, pkg = "pymupdf>=1.24.3,<2";
  assert.deepEqual(other, { py: "python3.12", why: null, log: [] });
  assert.deepEqual(docs, { py: "DOCS", why: null, log: [] });
  assert.deepEqual(old39, { py: "OWN", why: null, log: ["python3.9 venv", up, `${pip} ${pkg}`] });
  assert.deepEqual([only36.py, only36.log], [null, []]);
  assert.match(only36.why, /^no Python 3\.9 or later .*setup-python/);
  assert.equal(noWheel.py, null);
  assert.match(noWheel.why, /ended with 1: ERROR: No matching distribution found for pymupdf$/);
  assert.equal(empty.py, null);
  assert.match(empty.why, /^pip ended with 0, but the import still fails: ModuleNotFoundError/);
  assert.deepEqual(text, { py: "OWN", why: null, log: ["python3 venv", up, `${pip} ${pkg} pymupdf4llm<2`] });
  assert.deepEqual([offline.py, offline.log, offline.why], [null, [], "no Python here has a working pymupdf, and --no-install was given"]);
  assert.deepEqual(keep.log, [up, `${pip} ${pkg} pymupdf4llm<2`], "그려지는 환경은 지우지 않음");
  assert.deepEqual([windows.py, windows.log[0]], ["OWN", "py venv"]);
});

test("pdf_pages.py 가 쪽마다 한도에 맞는 PNG 를 내고 쪽수를 찍으며, 못 하면 종료 3", (t) => {
  assert.ok(ANY_PYTHON, NO_PYTHON);
  const root = realpathSync(mkdtempSync(join(tmpdir(), "banker-pdf-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const kit = join(root, "kit"), pdf = join(root, "한글 표본.pdf");
  mkdirSync(kit);
  writeFileSync(pdf, "");
  // PyMuPDF 대신 쓰는 모듈: A4 와 16:9 두 쪽. 크기는 진짜처럼 올림
  writeFileSync(join(kit, "pymupdf.py"), `import builtins, math
class Matrix:
    def __init__(self, x, y): self.x = x
class Pix:
    def __init__(self, w, h): self.width, self.height = w, h
    def save(self, path): builtins.open(path, "w").close()
class Page:
    def __init__(self, w, h): self.rect = type("R", (), {"width": w, "height": h})
    def get_pixmap(self, matrix=Matrix(1, 1), alpha=False): return Pix(math.ceil(self.rect.width * matrix.x), math.ceil(self.rect.height * matrix.x))
class Doc(list):
    page_count = property(len)
    def new_page(self): return Page(595, 842)
def open(path=None): return Doc([Page(595, 842), Page(960, 540)])
`);
  writeFileSync(join(kit, "pymupdf4llm.py"), "def to_markdown(path): return '# 제목'\n");
  const run = (args, env) => spawnSync(ANY_PYTHON, ["-B", PDF_PY, ...args], { encoding: "utf8", cwd: root, env: { ...process.env, HOME: root, USERPROFILE: root, PYTHONPATH: kit, PIP_NO_INDEX: "1", PYTHONDONTWRITEBYTECODE: "1", ...env } });
  const lines = (r) => r.stdout.trim().split(/\r?\n/);
  const r = run([pdf, "출력", "--markdown", "글.md"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(lines(r), ["[1/2] page-001.png 1622x2295", "[2/2] page-002.png 2575x1449", "markdown: 글.md", "pages: 2"]);
  assert.deepEqual(readdirSync(join(root, "출력")).toSorted(), ["page-001.png", "page-002.png"]);
  assert.equal(readFileSync(join(root, "글.md"), "utf8"), "# 제목");
  assert.deepEqual(lines(run([pdf])), ["pages: 2"]);
  const sizes = lines(run([pdf, "old", "--older-models"])).slice(0, 2).map((l) => l.split(" ").at(-1).split("x").map(Number));
  assert.ok(sizes.every(([w, h]) => Math.max(w, h) <= 1568 && Math.ceil(w / 28) * Math.ceil(h / 28) <= 1568), JSON.stringify(sizes));
  writeFileSync(join(kit, "pymupdf.py"), "raise ImportError('broken')\n");
  const none = run([pdf, "none", "--no-install"]);
  assert.equal(none.status, 3, none.stderr);
  assert.match(none.stdout, /^NOT RENDERED: no Python here has a working pymupdf, and --no-install was given\r?\n$/);
  assert.ok(!existsSync(join(root, "none")));
});

// 스킬 이름만 치자 한국어 물음에도 영어로 답했다(2026-12-30). 언어를 정하는 줄은 첫 절보다 앞에 있어야 함
test("audit-security, pdf-vision-extract 는 첫 절 앞에서 답의 언어를 정하고, PDF 의 글은 원래 언어로 둠", () => {
  const head = (file) => read(file).split("\n## ")[0];
  assert.match(head(AUDIT), /^답변과 리포트는 한글/m);
  assert.match(head(PDF), /^\*\*Answer language:\*\* write every message to the user in Korean [^\n]*Text taken from the PDF keeps its own language/m);
});
