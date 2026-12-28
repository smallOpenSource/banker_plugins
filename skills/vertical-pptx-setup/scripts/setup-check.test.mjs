// setup-check.sh 와 setup-check.ps1 을 가짜 도구로 돌려, 표본 덱과 PDF 까지 실제로 본 것만 된다고 적는지 본다. 내려받지 않는다.
// 실행: node --test skills/vertical-pptx-setup/scripts/setup-check.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { findPython } from "../../../scripts/test-fixtures/find-python.mjs";
import { has, hasNot, Kit, RUNNERS, WIN } from "../../../scripts/test-fixtures/setup-check-kit.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const read = (f) => readFileSync(join(HERE, f), "utf8");
const kit = new Kit(HERE);
after(() => kit.close());
const OPTIONAL = /^LibreOffice 는 선택이다\. 없어도 덱을 만들고 verify_a4p\.mjs 로 검증할 수 있고, PDF 와 그림으로 보는 확인만 못 한다\.$/;

/** pptxgenjs 흉내가 든 node_modules 폴더 */
function modules(root, body = "module.exports = class { addSlide() { return { addText() {} } } async writeFile({ fileName }) { require('fs').writeFileSync(fileName, 'deck') } }") {
  mkdirSync(join(root, "pptxgenjs"), { recursive: true });
  writeFileSync(join(root, "pptxgenjs", "package.json"), JSON.stringify({ name: "pptxgenjs", version: "4.0.1", main: "index.js", exports: "./index.js" }));
  writeFileSync(join(root, "pptxgenjs", "index.js"), body);
  return root;
}
const GLOBAL = modules(join(kit.root, "global", "node_modules")), EMPTY = join(kit.root, "empty", "node_modules");
const PY = ["python", "python3.11"]; // PowerShell 쪽은 앞의 이름, bash 쪽은 뒤의 이름을 봄
const OFFICE = { "soffice --version": { out: "LibreOffice 26.2.1.2 620(Build:2)\n" }, "soffice -env*": { out: "convert a.pptx\n", pdf: true } };
const tools = (root) => ({ "node -v": { out: "v24.13.1\n" }, "node *": { real: true }, "npm root -g": { out: `${root}\n` }, ...Object.fromEntries(PY.map((p) => [`${p} *`, { out: "python-pptx 1.0.2\n", deck: true }])), ...OFFICE });
/** soffice 를 이 스킬이 까는 자리에 둠. answers 가 없으면 판만 답하는 진짜 실행 파일(Node 의 사본). 끝나면 지울 폴더를 냄 */
function office(shell, answers) {
  const ps = shell === "powershell";
  const at = ps ? join(kit.root, "local", "Programs", "LibreOffice", "program", "soffice.com") : join(kit.home, ".local", "lo-distro", "usr", "lib64", "libreoffice", "program", "soffice");
  mkdirSync(dirname(at), { recursive: true });
  copyFileSync(answers ? join(kit.bin(["soffice"], answers), "soffice") : process.execPath, at);
  chmodSync(at, 0o755);
  return ps ? join(kit.root, "local") : join(kit.home, ".local");
}

for (const shell of RUNNERS) {
  test(`${shell}: 표본 덱을 만들고 PDF 로 바꿔 봤을 때만 된다고 적음`, () => {
    const dir = kit.bin(["node", "npm", ...PY, "soffice"], tools(GLOBAL)), out = kit.check(shell, { fresh: [dir] });
    // Windows 밖의 pwsh 는 / 로 시작하는 경로를 주소로 바꾸지 못해 뺌. 제품은 거기서 .sh 를 씀
    if (WIN || shell !== "powershell") has(kit.ran(dir), /^soffice -env:UserInstallation=file:\/\/\/\S+ --headless --convert-to pdf /);
    has(out.ok, /^node v24\.13\.1 \(`node -v`, 종료 0\)$/);
    has(out.ok, /^pptxgenjs 4\.0\.1, 전역\. 표본 덱을 만듦 \(`node sample-deck\.cjs`, 종료 0\)$/);
    has(out.ok, /^python-pptx 1\.0\.2, 표본 덱을 만듦/);
    has(out.ok, /^LibreOffice 26\.2\.1\.2 .*pdf-ok\)$/);
    assert.deepEqual([out.if, out.no], [[], []]);
    has(out.note, OPTIONAL);
  });

  test(`${shell}: 판만 답하고 PDF 를 내지 않는 soffice 는 된다고 적지 않음`, () => {
    const out = kit.check(shell, { fresh: [kit.bin(["node", "npm", "soffice"], { ...tools(GLOBAL), "soffice -env*": { out: "Error: source file could not be loaded\n", code: 1 } })] });
    has(out.no, /^LibreOffice 26\.2\.1\.2 .*판만 확인, PDF 변환 미확인\. PDF 가 나오지 않음\(종료 1, 오류: Error: source file could not be loaded\)/);
    hasNot(out.ok, /LibreOffice/);
  });

  test(`${shell}: 빌더가 없으면 칠 명령을, 하나만 있으면 충분하다고 적고 LibreOffice 는 선택이라고 적음`, () => {
    // 이 PC 에 진짜 LibreOffice 가 있어도(여기서는 ProgramFiles 의 덫) 시험이 그것을 보지 않음
    const trap = join(kit.root, "trap"), at = join(trap, "LibreOffice", "program", "soffice.com");
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, "");
    const none = kit.check(shell, { fresh: [kit.bin(["node", "npm"], tools(EMPTY))], env: { ProgramFiles: trap } });
    has(none.no, /^덱을 만드는 꾸러미: .*칠 명령: `npm(?:\.cmd)? i -g pptxgenjs@4`$/);
    has(none.no, /^LibreOffice\(선택\): 찾지 못함\. PDF 와 그림으로 보는 확인만 못 함\. 칠 명령: /);
    has(none.note, OPTIONAL);
    const python = kit.check(shell, { fresh: [kit.bin(["node", "npm", ...PY, "soffice"], tools(EMPTY))] });
    has(python.ok, /pdf-ok/);
    assert.deepEqual(python.no, []);
    const node = kit.check(shell, { fresh: [kit.bin(["node", "npm"], tools(GLOBAL))] });
    has(node.note, /^python-pptx 는 쓸 수 없음\. 빌더는 둘 중 하나면 충분해/);
  });

  test(`${shell}: 죽은 확인을 통과로 적지 않고 나머지를 끝까지 잼`, () => {
    const out = kit.check(shell, { fresh: [kit.bin(["node", "npm", ...PY, "soffice"], { ...tools(GLOBAL), "npm root -g": { out: "FATAL ERROR: JavaScript heap out of memory\n", die: true }, "soffice -env*": { hang: true } })] });
    has(out.no, /^전역 폴더 확인: `npm root -g` 종료 \d+, 오류: FATAL ERROR: JavaScript heap out of memory\. 전역의 pptxgenjs 는 확인하지 못함/);
    has(out.no, /판만 확인, PDF 변환 미확인\. PDF 가 나오지 않음\(\d+초 안에 끝나지 않아 멈춤/);
    has(out.ok, /^python-pptx 1\.0\.2/);
    hasNot(out.ok, /pptxgenjs|LibreOffice/);
  });

  test(`${shell}: 이 폴더에만 깔린 pptxgenjs 는 그 폴더에서만 된다고 적음`, () => {
    const at = modules(join(kit.root, "work", "node_modules"));
    try { has(kit.check(shell, { fresh: [kit.bin(["node", "npm"], tools(EMPTY))] }).ok, /^pptxgenjs 4\.0\.1, .*work 에만 깔려 그 폴더에서 만들 때만 씀/); }
    finally { rmSync(at, { recursive: true, force: true }); }
  });

  // 가짜 도구는 .com 이 될 수 없어, Windows 에서는 판만 답하는 진짜 실행 파일로 봄
  for (const answers of shell !== "powershell" ? [OFFICE] : WIN ? [null] : [OFFICE, null]) {
    test(`${shell}: PATH 밖의 soffice${answers ? "" : "(판만 답함)"} 를 찾아 전체 경로를 적고 PATH 를 고치라고 하지 않음`, () => {
      const made = office(shell, answers);
      try {
        const out = kit.check(shell, { fresh: [kit.bin(["node", "npm"], tools(GLOBAL))] });
        const whole = /^LibreOffice \d+\.\d+\.\d[\d.]* \(.*[\\/]program[\\/]soffice.* --version`, 종료 0\. PATH 에 넣지 않고 이 전체 경로로 부름\)/;
        has(answers ? out.ok : out.no, whole);
        has(answers ? out.ok : out.no, answers ? /표본 덱을 PDF 로 바꿈\(pdf-ok\)$/ : /판만 확인, PDF 변환 미확인\. PDF 가 나오지 않음\(종료 9, 오류: .*bad option/);
        assert.doesNotMatch(out.text, /setx|export PATH|SetValue/);
      } finally { rmSync(made, { recursive: true, force: true, maxRetries: 5 }); }
    });
  }
}

test("sample-deck.py 는 python-pptx 가 없으면 종료 3, 있으면 판을 찍고 덱을 씀", () => {
  const { bin: python, skip: missing } = findPython("pass", "sample-deck.py", ["py"]); // A4P_PYTHON 이 먼저. 없으면 건너뛰지 않고 실패
  assert.ok(python, missing);
  const lib = join(kit.root, "lib"), deck = join(kit.root, "p.pptx"), run = (env) => spawnSync(python, [...(env ? [] : ["-S"]), join(HERE, "sample-deck.py"), deck], { encoding: "utf8", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONPATH: "", ...env } });
  assert.equal(run().status, 3);
  mkdirSync(join(lib, "pptx"), { recursive: true });
  writeFileSync(join(lib, "pptx", "__init__.py"), "__version__ = '9.9'\nclass T: pass\nclass S:\n    def __init__(self): self.shapes = T(); self.shapes.title = T()\nclass L:\n    def add_slide(self, layout): return S()\nclass Presentation:\n    slide_layouts = [0]\n    slides = L()\n    def save(self, path): open(path, 'w').write('deck')\n");
  const good = run({ PYTHONPATH: lib });
  assert.equal(good.stdout.trim(), "python-pptx 9.9", good.stderr);
  assert.equal(readFileSync(deck, "utf8"), "deck");
});

test("PowerShell 파일은 BOM 으로 시작하고, setx 를 주지 않으며, SKILL.md 4절이 같은 한 줄을 다시 돌리게 함", () => {
  assert.equal(read("setup-check.ps1").codePointAt(0), 0xfeff);
  for (const f of ["setup-check.ps1", "setup-check.sh"]) assert.doesNotMatch(read(f), /setx/i, f);
  const skill = readFileSync(join(HERE, "..", "SKILL.md"), "utf8").replace(/\r\n/g, "\n"), part = skill.slice(skill.indexOf("## 4. 검증"), skill.indexOf("## 함정"));
  assert.match(part, /뒤의 물음에도 아래 한 줄을 그때 다시 돌린다/);
  assert.match(part, /^bash "<S>\/scripts\/setup-check\.sh"$/m);
  assert.match(part, /powershell\.exe -NoProfile -ExecutionPolicy Bypass -File "<S>\/scripts\/setup-check\.ps1"$/m);
  assert.match(part, /`setx PATH` 는 주지 않는다/);
  assert.match(part, /0 이 아닌 코드로 끝난 것만 적고[^\n]*설치 전 확인의 오류[^\n]*설치 실패가 아니다[^\n]*"실패한 설치 없음" 이라고 적는다/);
});

test("감지 블록은 Windows 에서 sudo 줄을 내지 않고, 다른 OS 에서는 잰 대로 냄", () => {
  const skill = readFileSync(join(HERE, "..", "SKILL.md"), "utf8").replace(/\r\n/g, "\n"), lines = skill.split("\n").filter((l) => /echo "sudo=no"/.test(l));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^case "\$\(uname -s\)" in MINGW\*\|MSYS\*\|CYGWIN\*\) ;; \*\) /);
  if (WIN) return; // bash 가 없는 Windows 가 있어 꼴만 봄
  for (const [os, code, want] of [["MINGW64_NT-10.0-19045", 1, ""], ["MSYS_NT-10.0", 0, ""], ["Linux", 1, "sudo=no\n"], ["Darwin", 0, "sudo=yes\n"]]) {
    const r = spawnSync("bash", ["-c", `uname() { echo ${os}; }; sudo() { return ${code}; }\n${lines[0]}`], { encoding: "utf8" });
    assert.deepEqual([r.stdout, r.status], [want, 0], os);
  }
});
