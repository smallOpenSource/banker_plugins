// 설치 안내의 줄이 빈 Rocky 8 에서 안 되던 것들과, Codex 가 받지 않는 마켓플레이스 주소가 다시 들어오면 실패한다(2026-12-26, 27 실측).
//   python311 이라는 dnf 모듈은 없다. nodejs:22 스트림의 nodejs 에는 npm 이 없다. ffmpeg 는 powertools(el9 는 crb)의 꾸러미를 쓴다.
//   headless shell 은 fontconfig 와 글꼴이 없으면 글자를 그리지 않으면서 종료 0 으로 끝난다.
//   playwright 의 install-deps 와 --with-deps 는 apt-get 만 부른다.
//   nvm 이 까는 Node 26 은 libatomic.so.1 이 없으면 뜨지 않는다.
//   readlink -f 에 준 java-21-openjdk* 는 링크와 판 폴더 두 자리에 맞아, JAVA_HOME 이 두 줄이 되고 alternatives 가 java 를 없앤다.
//   codex exec 0.179.0 은 rm -f, rm -rf 가 든 명령을 권한이 full 이어도 통째로 거절한다. 정리를 본일과 한 블록에 묶으면 본일도 안 된다. Windows 의 Remove-Item -Force 도 같다.
//   hyperframes init 은 현재 폴더에 my-video/ 를 만든다. 스킬셋은 skills update 만으로 깔리고, git 이 없으면 깔리지 않는다. doctor 는 스킬셋이 없어도 통과한다.
//   npm i -g 로 깐 모듈은 이름만 준 require 가 찾지 못한다(Node 가 전역 폴더를 보지 않음).
// 돌리기: node --test scripts/install-lines.test.mjs
import { strict as assert } from "node:assert";
import { readdirSync, readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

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

test("Rocky 8 에 없는 python311 모듈을 켜거나 깔지 않음", () => {
  assert.deepEqual(UNITS.filter(({ text }) => /\bdnf\b[^\n]*\bmodule\b[^\n]*\b(?:python31\d|\S+\/common)\b/.test(text)).map(where), []);
  assert.match(section("skills/setup-python/SKILL.md", "## 1. Rocky Linux 8"), /^sudo dnf install -y python3\.11 python3\.11-pip$/m);
});

test("readlink 에 글롭을 주지 않음(두 자리에 맞으면 경로가 두 줄이 됨)", () => {
  assert.deepEqual(UNITS.filter(({ text }) => /\breadlink -f [^\s)]*\*/.test(text)).map(where), []);
  assert.match(section("skills/setup-java/SKILL.md", "## 1. Rocky Linux 8"), /^JAVA21_HOME=\$\(readlink -f \/usr\/lib\/jvm\/java-21-openjdk\)/m);
});

test("nvm 으로 Node 를 깔기 전에 libatomic 을 보고, 끝에 node 를 실제로 띄움", () => {
  const file = "skills/setup-node/SKILL.md";
  for (const [heading, install] of [["## 1. Rocky Linux 8", "dnf install -y libatomic"], ["## 2. Ubuntu", "apt install -y libatomic1"], ["## 3. Debian", "apt install -y libatomic1"]]) {
    assert.ok(section(file, heading).includes(`/sbin/ldconfig -p | grep -q 'libatomic\\.so\\.1' || sudo ${install} || echo `), heading);
  }
  assert.match(unitsOf(read(file)).find((unit) => unit.includes("nvm install --lts")).trim().split("\n").at(-1), /^node -v && npm -v \|\| \{ echo "[^"]+"; false; \}$/);
  // 다른 스킬이 nvm 줄을 바로 적으면 같은 줄에서 그 확인으로 잇는다. commands 와 Codex 는 setup-node 를 부른다
  const others = linesWith(/\bnvm install --lts\b/).filter((line) => line.file.startsWith("skills/") && line.file !== file);
  assert.ok(others.length >= 2, `다른 스킬의 nvm 줄 ${others.length}개`);
  assert.deepEqual(others.filter(({ text }) => !/setup-node[^\n]*libatomic/.test(text)).map(where), []);
});

test("nodejs 의 22 스트림을 켜는 블록은 npm 이 없으면 따로 깖", () => {
  const units = UNITS.filter(({ text }) => /\bdnf module enable [^\n]*\bnodejs:\d+/.test(text));
  assert.ok(units.length >= 1);
  assert.deepEqual(units.filter(({ text }) => !/dnf install -y nodejs && \{ command -v npm >\/dev\/null \|\| sudo dnf install -y npm; \}/.test(text)).map(where), []);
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
  for (const file of ["skills/motion-graphic-setup/SKILL.md", "skills/setup-playwright/SKILL.md"]) {
    const check = section(file, "## 4. 검증");
    assert.match(check, /^\[ "\$\(uname -s\)" = Linux \] && \{ fc-list ':charset=ac00' file 2>\/dev\/null \| grep -q \. && echo "[^"]+" \|\| echo "[^"]+"; \}/m, file);
    // 마지막 줄이면 macOS 와 Windows 에서 블록이 늘 종료 1 이고, Linux 에서는 앞 명령의 실패를 가린다
    const last = unitsOf(check).find((unit) => unit.includes("fc-list")).trim().split("\n").at(-1);
    assert.doesNotMatch(last, /fc-list/, file);
  }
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

test("임시 폴더를 만드는 설치 명령은 만들자마자 경로를 찍고, 그 문서에 따로 지우는 명령이 있음", () => {
  const made = COMMANDS.filter(({ text }) => /\n|&&/.test(text))
    .flatMap(({ file, text }) => [...text.matchAll(/\b([A-Z]+)=\$\(mktemp -d[^)]*\)([^\n]*)/g)].map(([, name, rest]) => ({ file, text, name, rest })));
  assert.ok(made.length >= 20, `임시 폴더 ${made.length}개`);
  assert.deepEqual(made.filter(({ name, rest }) => !/^(?:;| &&) echo "임시 폴더: \$([A-Z]+)"/.exec(rest)?.[1].startsWith(name)).map(where), []);
  assert.deepEqual([...new Set(made.map(({ file }) => file))].filter((file) => !read(file).includes('`rm -rf "<찍힌 경로>"`')), []);
  const windows = COMMANDS.filter(({ text }) => /\n|;/.test(text) && /NewGuid\(\)|GetRandomFileName\(\)/.test(text));
  assert.ok(windows.length >= 2, `PowerShell 의 임시 폴더 ${windows.length}개`);
  assert.deepEqual(windows.filter(({ text }) => !/"임시 폴더: \$[A-Z]"/.test(text)).map(where), []);
  assert.deepEqual(windows.filter(({ file }) => !read(file).includes('`Remove-Item -Recurse -Force "<찍힌 경로>"`')).map(where), []);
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
  for (const line of ["brew install git", "sudo apt-get install -y git", "sudo dnf install -y git", "winget install --id Git.Git -e"]) {
    const at = setup.indexOf(`\`${line}\``);
    assert.ok(at > 0 && at < update, line);
  }

  const check = section(file, "## 4. 검증");
  assert.match(check, /then hyperframes doctor; hyperframes skills check; else npx hyperframes doctor; npx hyperframes skills check; fi/);
  assert.match(check, /판을 보고에 적는다: node\([^\n]*ffmpeg\([^\n]*hyperframes\(/);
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
  for (const heading of ["## 1. 빌더 설치", "## 4. 검증"]) {
    const lines = section(file, heading).split("\n");
    assert.ok(lines.some((l) => l.startsWith(check)) && lines.some((l) => l.startsWith("npm ls -g pptxgenjs --depth=0")), heading);
  }
  assert.match(section(file, "## 1. 빌더 설치"), /`NODE_PATH` 를 걸지 않는다/);
  assert.match(section(file, "## 4. 검증"), /깔린 정확한 판을 적는다: node\([^\n]*pptxgenjs\([^\n]*LibreOffice\(/);
});
