// setup-check.sh 와 setup-check.ps1 을 가짜 도구로 돌려, plantuml 을 종료 코드가 아니라 그린 그림으로 판정하는지 본다. 내려받지 않는다.
// 실행: node --test skills/docs-setup/scripts/setup-check.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { findPython, needPython } from "../../../scripts/test-fixtures/find-python.mjs";
import { has, hasNot, Kit, lacks, RUNNERS, WIN } from "../../../scripts/test-fixtures/setup-check-kit.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const read = (f) => readFileSync(join(HERE, f), "utf8");
const kit = new Kit(HERE, { skip: ["unix-setup.sh"] });
after(() => kit.close());

const PY = { out: "python-pptx 1.0.2, pymupdf 1.26.5, Python 3.11.9\n" };
const LIBS = "-W ignore -c *";
const svg = (...texts) => `<svg>${texts.map((x) => `<text x="1" y="2">${x}</text>`).join("")}</svg>`;
// 오류 그림에는 소스의 줄이 통째로 들어 있음(1.2026.6 실측)
const ERROR = svg("Dot Executable: /none/dot", "Dot executable does not exist", "@startuml", "component banker_a", "component banker_b", "banker_a --&gt; banker_b");
const PNG = "\u0089PNG IHDR IDAT IEND";
const VERSION = "PlantUML version 1.2026.10 / abc [2026-10-01]\n(GPL source distribution)\n";
const NO_DOT = { out: `${VERSION}\nError: Dot executable does not exist\n`, code: 16 };
const GOOD = {
  "java -version": { out: 'openjdk version "26.0.2.1" 2026-07-21\n' }, "dot -V": { out: "dot - graphviz version 12.2.1 (2024)\n" }, "python3 --version": { out: "Python 3.9.6\n" }, "python --version": { out: "Python 3.9.6\n" },
  "plantuml -version": { out: VERSION }, "plantuml -tsvg *": { beside: { svg: svg("banker_a", "banker_b") } }, "plantuml -tpng *": { beside: { png: PNG } }, [`py ${LIBS}`]: PY,
};
const ALL = ["java", "dot", "plantuml", "python3", "python", "py"];
const exe = (dir, name) => join(dir, WIN ? `${name}.cmd` : name);
/** tools 만 있는 새 터미널에서 돌린 글. 라이브러리가 든 python 은 인자로 줌 */
function check(shell, tools = ALL, answers = {}, more = {}) {
  const dir = kit.bin(tools, { ...GOOD, ...answers }), py = exe(kit.bin(["py"], { ...GOOD, ...answers }), "py");
  return { dir, py, ...kit.check(shell, { fresh: [dir], args: [py], ...more }) };
}
const without = (...names) => ALL.filter((n) => !names.includes(n));

for (const shell of RUNNERS) {
  test(`${shell}: 모두 되면 판과 소비 스킬이 쓸 python 을 적음`, lacks(shell), () => {
    const out = check(shell);
    assert.deepEqual([out.if, out.no], [[], []]);
    assert.ok(out.ok[0].startsWith(`python-pptx 1.0.2, pymupdf 1.26.5, Python 3.11.9. arch-diagram 과 pdf-vision-extract 가 쓸 python: ${out.py} (`), out.ok[0]);
    assert.deepEqual(out.ok.slice(1), ["java 26.0.2.1 (`java -version`, 종료 0)", "Graphviz 12.2.1 (`dot -V`, 종료 0)", "PlantUML 1.2026.10, 컴포넌트 그림을 SVG 와 PNG 로 그려 봄 (`plantuml -tpng a.puml`, 종료 0)"]);
    hasNot(out.note, /Graphviz/);
  });

  test(`${shell}: dot 이 없어 -version 이 16 으로 끝나도, 그림이 되면 된다고 적고 Smetana 로 그렸다고 알림`, lacks(shell), () => {
    const out = check(shell, without("dot"), { "plantuml -version": NO_DOT });
    assert.deepEqual(out.no, []);
    has(out.ok, /^PlantUML 1\.2026\.10, 컴포넌트 그림을 SVG 와 PNG 로 그려 봄\. Graphviz 가 없어 Smetana 로 그림\(그래서 `plantuml -version` 은 판을 낸 뒤 종료 16\) \(`plantuml -tpng a\.puml`, 종료 0\)$/);
    has(out.note, /^Graphviz\(dot, 선택\): 새 터미널에서 찾지 못함\. 없어도 그림은 위처럼 됨\. dot 이 꼭 필요하면 칠 명령: ./);
  });

  test(`${shell}: 종료 0 이어도 오류 글만 든 그림은 안 되는 것으로 적음`, lacks(shell), () => {
    const out = check(shell, without("dot"), { "plantuml -version": NO_DOT, "plantuml -tsvg *": { beside: { svg: ERROR } } });
    has(out.no, /^PlantUML 1\.2026\.10: `plantuml -tsvg a\.puml` 이 컴포넌트 그림을 그리지 못함\(종료 0, 그림에 든 글: Dot executable does not exist\)\. 칠 명령: .*plantuml -Playout=smetana/);
    hasNot(out.ok, /PlantUML/);
    hasNot(out.note, /그림은 위처럼 됨/);
  });

  test(`${shell}: dot 이 있는데 깨졌으면 dot 과 그림이 모두 안 되는 것`, lacks(shell), () => {
    const crash = svg("An error has occurred : java.lang.IllegalStateException: Timeout4", "PlantUML (1.2026.10) has crashed.");
    const broken = { "dot -V": { out: "dot: error while loading shared libraries: libgvc.so.6\n", code: 127 }, "plantuml -version": { out: `${VERSION}Warning : cannot determine dot version\n`, code: 12 }, "plantuml -tsvg *": { beside: { svg: crash } } };
    const out = check(shell, ALL, broken);
    has(out.no, /^Graphviz\(dot\): `dot -V` 종료 127, 오류: dot: error while loading shared libraries.*칠 명령: ./);
    has(out.no, /^PlantUML 1\.2026\.10: .*그리지 못함\(종료 0, 그림에 든 글: An error has occurred : java\.lang\.IllegalStateException: Timeout4\)\. 칠 명령: ./);
    // 판은 내지만 그리지는 못하는 dot
    has(check(shell, ALL, { "plantuml -tsvg *": { beside: { svg: crash } } }).no, /^PlantUML 1\.2026\.10: .*그리지 못함/);
  });

  test(`${shell}: java 가 없거나 돌지 않으면 PlantUML 도 안 되는 것`, lacks(shell), () => {
    const none = check(shell, without("java"), { "plantuml -version": { out: "plantuml: line 9: exec: java: not found\n", code: 127 } });
    has(none.no, /^java: 명령을 찾지 못함\. 칠 명령: ./);
    has(none.no, /^PlantUML: `plantuml -version` 종료 127, 오류: .*java: not found\. 칠 명령: ./);
    const stub = "The operation couldn't be completed. Unable to locate a Java Runtime.\n";
    has(check(shell, ALL, { "java -version": { out: stub, code: 1 }, "plantuml -version": { out: stub, code: 1 } }).no, /^PlantUML: `plantuml -version` 종료 1, 오류: .*Unable to locate a Java Runtime/);
  });

  test(`${shell}: SVG 는 되고 PNG 가 비거나, 멈추거나, plantuml 이 없으면 되는 것으로 적지 않음`, lacks(shell), () => {
    const png = check(shell, ALL, { "plantuml -tpng *": { out: "javax.imageio.IIOException: Can't create cache file!\n", beside: { png: "" } } });
    has(png.no, /^PlantUML 1\.2026\.10: SVG 는 그리나 PNG 를 만들지 못함\(`plantuml -tpng a\.puml`, 종료 0, 오류: javax\.imageio\.IIOException/);
    has(check(shell, ALL, { "plantuml -tsvg *": { hang: true } }).no, /^PlantUML 1\.2026\.10: .*그리지 못함\(\d+초 안에 끝나지 않아 멈춤/);
    has(check(shell, without("plantuml")).no, /^PlantUML: 명령을 찾지 못함\. 칠 명령: .*(?:unix-setup\.sh|windows-setup\.mjs)"`$/);
  });

  test(`${shell}: ~/bin 이 새 터미널의 PATH 에 없으면 그 폴더를 더할 명령을 줌`, lacks(shell), () => {
    const at = join(kit.home, "bin");
    cpSync(kit.bin(["plantuml"], GOOD), at, { recursive: true });
    try { has(check(shell, without("plantuml")).no, /^PlantUML 1\.2026\.10, .*깔려 있으나 PATH 에 없어 전체 경로 .*plantuml\S* 로만 됨\. 칠 명령: ./); }
    finally { rmSync(at, { recursive: true, force: true, maxRetries: 5 }); }
  });

  test(`${shell}: 라이브러리가 없으면 그 python 과 칠 명령을 적음`, lacks(shell), () => {
    const out = check(shell, ALL, { [`py ${LIBS}`]: { out: "ModuleNotFoundError: No module named 'fitz'\n", code: 1 } });
    assert.ok(out.no[0].startsWith(`python-pptx, pymupdf(${out.py}): \`import pptx, fitz\` 종료 1, 오류: ModuleNotFoundError: No module named 'fitz'. 칠 명령: `) && out.no[0].split(out.py).length === 3, out.no[0]);
  });

  if (shell === "powershell") test("powershell: 받은 python 에 없으면 banker-docs venv 를 보고, 칠 명령은 venv 에 까는 것만 줌", lacks(shell), (t) => {
    const own = join(kit.home, ".venvs", "banker-docs", "Scripts", "python.exe"), missing = { [`py ${LIBS}`]: { out: "ModuleNotFoundError: No module named 'pptx'\n", code: 1 } };
    const out = check(shell, ALL, missing);
    has(out.no, /칠 명령: \(PowerShell 에서\) `& "[^"]+" -m venv "[^"]+banker-docs"`, 그다음 `& "[^"]+python\.exe" -m pip install -U python-pptx pymupdf`$/);
    if (WIN) { // 가짜 도구는 .exe 가 될 수 없어, 진짜 venv 에 이름만 같은 모듈을 둠
      const found = findPython("import sys, venv; sys.exit(sys.version_info < (3, 8))", "venv");
      if (!needPython(t, found)) return;
      const venv = join(kit.home, ".venvs", "banker-docs"), lib = join(venv, "Lib", "site-packages");
      assert.equal(spawnSync(found.bin, ["-m", "venv", "--without-pip", venv]).status, 0);
      writeFileSync(join(lib, "pptx.py"), "__version__ = '1.0.2'\n");
      writeFileSync(join(lib, "fitz.py"), "VersionBind = '1.26.5'\n");
    } else {
      mkdirSync(dirname(own), { recursive: true });
      copyFileSync(exe(kit.bin(["py"], GOOD), "py"), own);
    }
    try { has(check(shell, ALL, missing).ok, /가 쓸 python: .*banker-docs.*python\.exe /); }
    finally { rmSync(join(kit.home, ".venvs"), { recursive: true, force: true }); }
  });

  test(`${shell}: 설치 스크립트가 남긴 줄을 그대로 넣고, 인자가 없으면 정한 python 을 봄`, lacks(shell), () => {
    const cache = join(kit.root, "cache"), ps = shell === "powershell", file = join(ps ? join(kit.root, "local") : cache, "banker", "docs-setup.md");
    const own = join(kit.home, ".venvs", "banker-docs", ...(ps ? ["Scripts", "python.exe"] : ["bin", "python"])), saved = exe(kit.bin(["py"], GOOD), "py");
    const lines = ["설치 스크립트를 2026-12-29 13:15 에 돌림. 한 일은 아래와 같음", "변경: brew install --cask temurin (종료 0)", "하지 않음: graphviz 를 깔지 않음"];
    mkdirSync(dirname(file), { recursive: true });
    const go = () => kit.check(shell, { fresh: [kit.bin(ALL, GOOD)], env: { XDG_CACHE_HOME: cache } });
    writeFileSync(file, `${ps ? "" : `python=${saved}\n`}${lines.map((l) => `- ${l}\n`).join("")}`);
    const out = go();
    assert.deepEqual(out.note.slice(0, 3), lines);
    if (ps) has(out.no, /Scripts[\\/]python\.exe\): 이 python 이 없음\. 칠 명령: .*python -m venv .*pip install -U python-pptx pymupdf/);
    else {
      has(out.ok, new RegExp(`가 쓸 python: ${saved} `));
      // 설치 때 준 --python 을 함께 넘겨도, 실제로 깐 적어 둔 것을 잼
      const bare = exe(kit.bin(["py"], { [`py ${LIBS}`]: { out: "ModuleNotFoundError: No module named 'pptx'\n", code: 1 } }), "py");
      for (const args of [[bare], ["--python", bare]]) {
        const r = spawnSync("/bin/bash", [join(kit.scripts, "setup-check.sh"), ...args], { encoding: "utf8", env: { ...process.env, HOME: kit.home, XDG_CACHE_HOME: cache, TMPDIR: join(kit.root, "tmp"), SHELL: "/bin/bash", PATH: join(kit.root, "core") } });
        assert.ok(r.stdout.includes(`가 쓸 python: ${saved} (`) && !/^- python-pptx, pymupdf\(/m.test(r.stdout), r.stdout + r.stderr);
      }
      writeFileSync(file, "");
      const none = go();
      assert.ok(none.no[0].startsWith(`python-pptx, pymupdf(${own}): `) && none.no[0].endsWith("unix-setup.sh\"`"), none.no[0]);
    }
    rmSync(file);
  });
}

test("OS 와 칩에 맞는 칠 명령을 줌", { skip: WIN && "bash 함수" }, () => {
  const how = /^how\(\) \{\n[\s\S]*?^\}$/m.exec(read("setup-check.sh"))[0];
  const dir = mkdtempSync(join(kit.root, "how-"));
  const put = (at, body = "") => { mkdirSync(dirname(at), { recursive: true }); writeFileSync(at, `#!/bin/sh\n${body}\n`); chmodSync(at, 0o755); };
  const said = (os, arch, tools, ...args) => {
    const at = mkdtempSync(join(dir, "pc-"));
    put(join(at, "bin/uname"), `[ "$1" = -m ] && echo ${arch} || echo ${os}`);
    for (const x of tools) put(join(at, x));
    const own = how.replace(":/opt/homebrew/bin:/usr/local/bin", "");
    assert.notEqual(own, how);
    const r = spawnSync("/bin/bash", ["--norc", "-c", `${own}\nhow ${args.join(" ")}`], { encoding: "utf8", env: { PATH: join(at, "bin") } });
    assert.equal(r.stderr, "");
    return r.stdout.trim().replaceAll(at, "<P>");
  };
  assert.equal(said("Darwin", "x86_64", ["bin/brew"], "java"), "`brew install --cask temurin`");
  assert.equal(said("Darwin", "arm64", ["bin/brew"], "java"), "`brew install openjdk`");
  assert.match(said("Darwin", "arm64", ["bin/brew", "opt/openjdk/bin/java"], "java"), /^`sudo ln -sfn <P>\/opt\/openjdk\/libexec\/openjdk\.jdk \/Library\/Java\/JavaVirtualMachines\/openjdk\.jdk`/);
  assert.match(said("Darwin", "x86_64", ["bin/brew"], "graphviz"), /^`brew install graphviz`\(Intel Mac 은 소스 빌드라/);
  assert.equal(said("Darwin", "arm64", ["bin/brew"], "graphviz", "reinstall"), "`brew reinstall graphviz`");
  assert.equal(said("Linux", "x86_64", ["bin/dnf"], "java"), "`sudo dnf install -y java-21-openjdk`");
  assert.equal(said("Linux", "x86_64", ["bin/dnf"], "graphviz", "reinstall"), "`sudo dnf reinstall -y graphviz`");
  assert.equal(said("Linux", "x86_64", ["bin/apt-get"], "java"), "`sudo apt-get update && sudo apt-get install -y default-jre`");
  assert.equal(said("Linux", "x86_64", ["bin/apt-get"], "graphviz", "reinstall"), "`sudo apt-get update && sudo apt-get install --reinstall -y graphviz`");
});

test("PowerShell 파일은 BOM 으로 시작하고, setx 를 주지 않으며, SKILL.md 5절이 같은 한 줄을 다시 돌리게 함", () => {
  assert.equal(read("setup-check.ps1").codePointAt(0), 0xfeff);
  for (const f of ["setup-check.ps1", "setup-check.sh"]) assert.doesNotMatch(read(f), /setx/i, f);
  const skill = read("../SKILL.md").replace(/\r\n/g, "\n"), part = skill.slice(skill.indexOf("## 5. 검증"), skill.indexOf("## 함정"));
  assert.match(part, /뒤의 물음에도 아래 한 줄을 그때 다시 돌린다/);
  assert.match(part, /^bash "<S>\/scripts\/setup-check\.sh"$/m);
  assert.match(part, /powershell\.exe -NoProfile -ExecutionPolicy Bypass -File "<S>\/scripts\/setup-check\.ps1"$/m);
  assert.match(part, /`setx PATH` 는 주지 않는다/);
});
