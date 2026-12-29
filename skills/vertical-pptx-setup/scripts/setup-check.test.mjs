// setup-check.sh 와 setup-check.ps1 을 가짜 도구로 돌려, 표본 덱과 PDF 까지 실제로 본 것만 된다고 적는지 본다. 내려받지 않는다.
// 실행: node --test skills/vertical-pptx-setup/scripts/setup-check.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { findPython } from "../../../scripts/test-fixtures/find-python.mjs";
import { has, hasNot, Kit, lacks, PS, RUNNERS, WIN } from "../../../scripts/test-fixtures/setup-check-kit.mjs";
import { pwshEnv } from "../../../scripts/test-fixtures/pwsh-env.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const read = (f) => readFileSync(join(HERE, f), "utf8");
const kit = new Kit(HERE, { after: /^(?:\[적을 때\] [^\r\n]*\r?\n)+$/ });
const RETRY = /^\[적을 때\] PDF 변환은 [^\n]*이미 새 격리 프로필로 해 봤음\. [^\n]*다시 해 보지 않고/m, WIPED = /^\[적을 때\] 지웠다는 말은 그 경로를 지운 명령이 종료 0 인 것만 적고, [^\n]*남았으면 그 경로를 적음\r?\n$/m;
const GONE = /^이 확인이 쓴 임시 폴더\(표본 덱, 격리 프로필\): 지움\(지운 뒤 없는 것을 봄\)$/;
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
  test(`${shell}: 표본 덱을 만들고 PDF 로 바꿔 봤을 때만 된다고 적음`, lacks(shell), () => {
    const dir = kit.bin(["node", "npm", ...PY, "soffice"], tools(GLOBAL)), out = kit.check(shell, { fresh: [dir] });
    // Windows 밖의 pwsh 는 / 로 시작하는 경로를 주소로 바꾸지 못해 뺌. 제품은 거기서 .sh 를 씀
    if (WIN || shell !== "powershell") has(kit.ran(dir), /^soffice -env:UserInstallation=file:\/\/\/\S+ --headless --convert-to pdf /);
    has(out.ok, /^node v24\.13\.1 \(`node -v`, 종료 0\)$/);
    has(out.ok, /^pptxgenjs 4\.0\.1, 전역\. 표본 덱을 만듦 \(`node sample-deck\.cjs`, 종료 0\)$/);
    has(out.ok, /^python-pptx 1\.0\.2, 표본 덱을 만듦/);
    has(out.ok, /^LibreOffice 26\.2\.1\.2 .*pdf-ok\)$/);
    assert.deepEqual([out.if, out.no], [[], []]);
    has(out.note, OPTIONAL);
    // 임시 폴더가 정말 없는지는 kit.check 가 봄. 글에는 스크립트가 본 결과가 있고, 변환이 됐으면 다시 하지 말라는 줄은 없음
    assert.match(out.note.at(-1), GONE);
    assert.match(out.text, WIPED);
    assert.doesNotMatch(out.text, RETRY);
  });

  test(`${shell}: 판만 답하고 PDF 를 내지 않는 soffice 는 된다고 적지 않음`, lacks(shell), () => {
    const dir = kit.bin(["node", "npm", "soffice"], { ...tools(GLOBAL), "soffice -env*": { out: "Error: source file could not be loaded\n", code: 1 } }), out = kit.check(shell, { fresh: [dir] });
    has(out.no, /^LibreOffice 26\.2\.1\.2 .*판만 확인, PDF 변환 미확인\. PDF 가 나오지 않음\(종료 1, 오류: Error: source file could not be loaded\)\. 새 격리 프로필로 바꿔 본 결과임\. 직접 볼 명령: /);
    hasNot(out.ok, /LibreOffice/);
    // 모델이 변환을 두 번 더 짜서 돌리고 지우지 않은 폴더를 지웠다고 적은 일이 있음. 지시는 보낼 글 밖, 출력의 끝에 둠
    if (WIN || shell !== "powershell") assert.equal(kit.ran(dir).filter((l) => l.startsWith("soffice -env")).length, 1);
    assert.match(out.text.slice(out.text.indexOf("[보낼 글 끝]")), RETRY);
    assert.match(out.text, WIPED);
    assert.match(out.note.at(-1), GONE);
  });

  test(`${shell}: 빌더가 없으면 칠 명령을, 하나만 있으면 충분하다고 적고 LibreOffice 는 선택이라고 적음`, lacks(shell), () => {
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
    has(node.note, /^python-pptx 는 쓸 수 없음\. 까닭: python.* 명령을 찾지 못함\. 빌더는 둘 중 하나면 충분해 pptxgenjs 로 만들면 됨\. 칠 명령은 없음/);
  });

  // 까닭 없이 "쓸 수 없음" 만 냈더니, 3.9.6 이 있는 Mac 에서 모델이 "Python 3.9 이상을 찾지 못함" 이라고 지어 적은 일이 있음
  const py = shell === "powershell" ? "python" : "python3";
  const WHY = [
    ["pptx 모듈이 없음", { out: "@py none 3.9.6 ModuleNotFoundError: No module named 'pptx'\n", code: 3 }, `${py}(Python 3.9.6)에 pptx 모듈이 없음`],
    ["모듈은 있는데 덱을 만들지 못함", { out: "@py deck 3.11.2 ImportError: cannot import name 'Container'\n", code: 1 }, `${py}(Python 3.11.2)에 pptx 모듈은 있으나 표본 덱을 만들지 못함(오류: ImportError: cannot import name 'Container')`],
    ["낮은 판만 있음", { out: "@py low 3.6.8\n", code: 3 }, `${py}(Python 3.6.8)의 판이 3.9 미만`],
    ["python 이 없음", null, shell === "powershell" ? "python, python3, py 명령을 찾지 못함" : "python3 과 python3.9~3.13 명령을 찾지 못함"],
    ["명령은 있으나 돌지 않음", { out: "xcode-select: error: no developer tools\n", code: 1 }, `${py} 이름의 명령은 있으나 Python 이 돌지 않아 판을 모름(종료 1, 오류: xcode-select: error: no developer tools)`],
    ["끝나지 않아 재지 못함", { hang: true }, shell === "powershell" ? "python 이름의 Python 은 재지 못함(60초 안에 끝나지 않아 멈춤)" : "python3 부터는 재지 못함(8초 안에 끝나지 않아 멈춤)"],
  ];
  for (const [name, answer, why] of WHY) test(`${shell}: python-pptx 를 못 쓰는 까닭을 잰 대로 적음: ${name}`, lacks(shell), () => {
    const run = (root) => kit.check(shell, { fresh: [kit.bin(["node", "npm", ...(answer ? [py] : [])], { ...tools(root), [`${py} *`]: answer })] });
    const one = run(GLOBAL).note.find((l) => l.startsWith("python-pptx 는")), none = run(EMPTY).no.find((l) => l.startsWith("덱을 만드는"));
    assert.ok(one?.startsWith(`python-pptx 는 쓸 수 없음. 까닭: ${why}. 빌더는 `), one);
    assert.ok(none?.includes(`. python-pptx: ${why}. 하나면 충분함. 칠 명령: `), none);
    assert.ok(none.startsWith(`덱을 만드는 꾸러미: 되는 것을 찾지 못함. pptxgenjs: ${EMPTY} 에 없음, ${join(realpathSync(kit.root), "work", "node_modules")} 에 없음. `), none);
  });

  test(`${shell}: 3.9 이상이 있으면 낮은 판은 까닭으로 적지 않음`, lacks(shell), () => {
    const [low, high] = shell === "powershell" ? ["python", "python3"] : ["python3", "python3.12"];
    const out = kit.check(shell, { fresh: [kit.bin(["node", "npm", low, high], { ...tools(GLOBAL), [`${low} *`]: { out: "@py low 3.6.8\n", code: 3 }, [`${high} *`]: { out: "@py none 3.12.1 ModuleNotFoundError: No module named 'pptx'\n", code: 3 } })] });
    has(out.note, new RegExp(`^python-pptx 는 쓸 수 없음\\. 까닭: ${high}\\(Python 3\\.12\\.1\\)에 pptx 모듈이 없음\\. 빌더는`));
  });

  if (shell === "powershell") test("powershell: Microsoft Store 의 스텁은 Python 이 있다고 적지 않음", lacks(shell), () => {
    const at = join(kit.root, "WindowsApps");
    cpSync(kit.bin(["python"], { "python *": { out: "Python was not found; run without arguments to install from the Microsoft Store\n", code: 49 } }), at, { recursive: true });
    has(kit.check(shell, { fresh: [kit.bin(["node", "npm"], tools(GLOBAL)), at] }).note, /^python-pptx 는 쓸 수 없음\. 까닭: python 이름은 Microsoft Store 의 스텁뿐임\([^)]*WindowsApps[^)]*\)\. 빌더는/);
  });

  test(`${shell}: 죽은 확인을 통과로 적지 않고 나머지를 끝까지 잼`, lacks(shell), () => {
    const out = kit.check(shell, { fresh: [kit.bin(["node", "npm", ...PY, "soffice"], { ...tools(GLOBAL), "npm root -g": { out: "FATAL ERROR: JavaScript heap out of memory\n", die: true }, "soffice -env*": { hang: true } })] });
    has(out.no, /^전역 폴더 확인: `npm root -g` 종료 \d+, 오류: FATAL ERROR: JavaScript heap out of memory\. 전역의 pptxgenjs 는 확인하지 못함/);
    has(out.no, /판만 확인, PDF 변환 미확인\. PDF 가 나오지 않음\(\d+초 안에 끝나지 않아 멈춤/);
    has(out.ok, /^python-pptx 1\.0\.2/);
    hasNot(out.ok, /pptxgenjs|LibreOffice/);
  });

  test(`${shell}: 이 폴더에만 깔린 pptxgenjs 는 그 폴더에서만 된다고 적음`, lacks(shell), () => {
    const at = modules(join(kit.root, "work", "node_modules"));
    try { has(kit.check(shell, { fresh: [kit.bin(["node", "npm"], tools(EMPTY))] }).ok, /^pptxgenjs 4\.0\.1, .*work 에만 깔려 그 폴더에서 만들 때만 씀/); }
    finally { rmSync(at, { recursive: true, force: true }); }
  });

  // 가짜 도구는 .com 이 될 수 없어, Windows 에서는 판만 답하는 진짜 실행 파일로 봄
  for (const answers of shell !== "powershell" ? [OFFICE] : WIN ? [null] : [OFFICE, null]) {
    test(`${shell}: PATH 밖의 soffice${answers ? "" : "(판만 답함)"} 를 찾아 전체 경로를 적고 PATH 를 고치라고 하지 않음`, lacks(shell), () => {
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

// node 를 setup-node 로 깔았어도 brew 로 깔지 않은 까닭이 마지막 답에 남아야 함
for (const shell of RUNNERS.filter((r) => r !== "powershell")) test(`${shell}: node 를 brew 로 깔지 않은 까닭을 알아 둘 것에 적음`, lacks(shell), () => {
  const fresh = [kit.bin(["node", "npm"], tools(GLOBAL))], cache = kit.noBottle("node");
  const out = kit.check(shell, { fresh, env: { XDG_CACHE_HOME: cache } });
  has(out.ok, /^node v24\.13\.1 /);
  has(out.note, /^node 를 brew 로 깔지 않음\([\d-]+ [\d:]+\)\. 까닭: 이 Mac 에 맞는 묶음이 없어 2개를 소스로 빌드해야 함\(종료 3\)\. 소스로 깔 명령: `bash "[^"]+brew-bottle\.sh" --build node`$/);
  rmSync(join(cache, "banker"), { recursive: true });
  hasNot(kit.check(shell, { fresh, env: { XDG_CACHE_HOME: cache } }).note, /brew 로 깔지 않음/);
});

// 진짜로 못 지우는 폴더는 root 로 돌면 지워지므로, 글을 내는 함수만 떼어 지우기가 안 되는 셸에서 돌림
const LEFT = /^\[보낼 글\]\n알아 둘 것\n- 앞줄\n- 이 확인이 쓴 임시 폴더\(표본 덱, 격리 프로필\): 지우지 못함\. 남은 경로: (.+)\. 칠 명령: (.+)\n\[보낼 글 끝\]\n\[다음 물음\] 다시\n$/;
test("setup-check.sh 는 임시 폴더가 남으면 지웠다고 적지 않고 경로와 지울 명령을 적음", { skip: WIN ? "bash 가 없는 Windows 가 있음" : false }, () => {
  const code = /\nsend_result\(\) \{[\s\S]*?\n\}\n/.exec(read("setup-check.sh"))[0], dir = join(kit.root, "left sh");
  mkdirSync(dir);
  const r = spawnSync("/bin/bash", ["-c", `rm() { return 1; }; sleep() { :; }; finish() { printf '%s\\n' '[보낼 글]' '알아 둘 것' '- 앞줄' '[보낼 글 끝]' '[다음 물음] 다시'; }; NS_DIR=$1\n${code}\nsend_result`, "x", dir], { encoding: "utf8" });
  assert.deepEqual(LEFT.exec(r.stdout)?.slice(1), [dir, `\`rm -rf "${dir}"\``], r.stdout + r.stderr);
});
test("setup-check.ps1 도 임시 폴더가 남으면 지웠다고 적지 않고 경로와 지울 명령을 적음", { skip: PS ? false : "pwsh 가 없음" }, () => {
  const code = /\r?\nfunction Send-Result \{[\s\S]*?\n\}\r?\n/.exec(read("setup-check.ps1"))[0], dir = join(kit.root, "left ps"), file = join(kit.root, "left.ps1"), { home, env } = pwshEnv();
  mkdirSync(dir);
  writeFileSync(file, `\ufeff[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false\n$script:NsDir = '${dir.replaceAll("'", "''")}'\nfunction Write-Result { '[보낼 글]', '알아 둘 것', '- 앞줄', '[보낼 글 끝]', '[다음 물음] 다시' | ForEach-Object { [Console]::Out.WriteLine($_) } }\n${code}\nSend-Result\n`);
  try {
    const r = spawnSync(PS, ["-NoProfile", "-NonInteractive", ...(WIN ? ["-ExecutionPolicy", "Bypass"] : []), "-File", file], { encoding: "utf8", env });
    assert.deepEqual(LEFT.exec(r.stdout.replaceAll("\r", ""))?.slice(1), [dir, `(PowerShell 에서) \`Remove-Item -Recurse -Force -LiteralPath '${dir.replaceAll("'", "''")}'\``], r.stdout + r.stderr);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("sample-deck.py 는 덱을 쓰고 판을 찍거나, 못 쓰는 까닭과 Python 의 판을 한 줄로 냄", () => {
  const { bin: python, skip: missing } = findPython("import sys; sys.exit(sys.version_info < (3, 9))", "sample-deck.py", ["py"]); // A4P_PYTHON 이 먼저. 없으면 건너뛰지 않고 실패
  assert.ok(python, missing);
  const lib = join(kit.root, "lib"), deck = join(kit.root, "p.pptx"), run = (env) => spawnSync(python, [...(env ? [] : ["-S"]), join(HERE, "sample-deck.py"), deck], { encoding: "utf8", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONPATH: "", ...env } });
  const none = run();
  assert.equal(none.status, 3);
  assert.match(none.stdout, /^@py none 3\.\d+\.\d+ ModuleNotFoundError: No module named 'pptx'\r?\n$/, none.stderr);
  mkdirSync(join(lib, "pptx"), { recursive: true });
  writeFileSync(join(lib, "pptx", "__init__.py"), "__version__ = '9.9'\nclass T: pass\nclass S:\n    def __init__(self): self.shapes = T(); self.shapes.title = T()\nclass L:\n    def add_slide(self, layout): return S()\nclass Presentation:\n    slide_layouts = [0]\n    slides = L()\n    def save(self, path): open(path, 'w').write('deck')\n");
  const good = run({ PYTHONPATH: lib });
  assert.equal(good.stdout.trim(), "python-pptx 9.9", good.stderr);
  assert.equal(readFileSync(deck, "utf8"), "deck");
  // 모듈은 있으나 불러오지 못하거나(딸린 꾸러미가 없음) 덱을 쓰지 못한 것은 "모듈이 없음" 이 아님
  for (const [dir, body, want] of [["lib-lxml", "import banker_no_lxml\n", "ModuleNotFoundError: No module named 'banker_no_lxml'"], ["lib-save", "def Presentation(): raise ValueError('깨진\\n틀')\n", "ValueError: "]]) {
    mkdirSync(join(kit.root, dir, "pptx"), { recursive: true });
    writeFileSync(join(kit.root, dir, "pptx", "__init__.py"), body);
    const r = run({ PYTHONPATH: join(kit.root, dir) });
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stdout, /^@py deck 3\.\d+\.\d+ [^\n]+\n$/);
    assert.ok(r.stdout.includes(want), r.stdout);
  }
  // build_a4p.py 가 받지 않는 판. 낮은 파이썬이 없어 판만 바꿔 돌림
  const old = join(kit.root, "old.pptx"), code = `import runpy, sys; sys.version_info = (3, 6, 8, "final", 0); sys.argv = sys.argv[1:]; runpy.run_path(sys.argv[0])`;
  const low = spawnSync(python, ["-c", code, join(HERE, "sample-deck.py"), old], { encoding: "utf8", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONPATH: lib } });
  assert.deepEqual([low.status, low.stdout.trim(), existsSync(old)], [3, "@py low 3.6.8", false], low.stderr);
});

test("PowerShell 파일은 BOM 으로 시작하고, setx 를 주지 않으며, SKILL.md 4절이 같은 한 줄을 다시 돌리게 함", () => {
  assert.equal(read("setup-check.ps1").codePointAt(0), 0xfeff);
  for (const f of ["setup-check.ps1", "setup-check.sh"]) assert.doesNotMatch(read(f), /setx/i, f);
  const skill = readFileSync(join(HERE, "..", "SKILL.md"), "utf8").replace(/\r\n/g, "\n"), part = skill.slice(skill.indexOf("## 4. 검증"), skill.indexOf("## 함정"));
  assert.match(part, /뒤의 물음에도 아래 한 줄을 그때 다시 돌린다/);
  assert.match(part, /^bash "<S>\/scripts\/setup-check\.sh"$/m);
  assert.match(part, /powershell\.exe -NoProfile -ExecutionPolicy Bypass -File "<S>\/scripts\/setup-check\.ps1"$/m);
  assert.match(part, /`setx PATH` 는 주지 않는다/);
  assert.match(part, /PDF 변환이 안 됐어도 덱을 만들어 다시 바꿔 보지 않는다/);
  assert.match(part, /`\[다음 물음\]`, `\[적을 때\]` 줄은 에이전트가 따를 지시이니 답에 넣지 않는다/);
  assert.match(part, /지웠다는 말은 그 경로를 지운 명령이 종료 0 일 때만 적고, 남은 것은 경로를 적는다/);
  assert.match(skill, /^## 3\. PDF 렌더 확인[^\n]*\n\n이 절은 사용자가 준 덱을 PDF 로 볼 때만 쓴다\./m);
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

const SKILL = read("../SKILL.md").replace(/\r\n/g, "\n"), SAID = "답에 그대로 옮길 줄: 설치 전 빌더: ";
/** 0절에서 이미 깔린 빌더를 찾는 자리만. 셸마다 하나 */
const builders = (fence) => {
  const part = SKILL.slice(SKILL.indexOf("## 0. 감지"), SKILL.indexOf("### 네트워크 확인"));
  const block = [...part.matchAll(new RegExp(`\`\`\`${fence}\\n([\\s\\S]*?)\`\`\``, "g"))].map((m) => m[1]).find((b) => b.includes(SAID));
  return fence === "bash" ? block.slice(block.indexOf("B=$(")) : block;
};
/** 전역, 이 폴더, python 에 빌더가 있고 없는 네 경우와 나와야 할 글 */
const CASES = [["", false, false, /^없음$/], [GLOBAL, false, false, /^pptxgenjs@4\.0\.1\(전역\)$/], ["", true, false, /^pptxgenjs@4\.0\.1\(이 폴더\)$/], ["", false, true, /^python-pptx@1\.0\.2\(python[\d.]*\)$/], [GLOBAL, true, true, /^pptxgenjs@4\.0\.1\(전역\) pptxgenjs@4\.0\.1\(이 폴더\) python-pptx@1\.0\.2\(python[\d.]*\)$/]];
function project(name, own) {
  const dir = join(kit.root, name);
  mkdirSync(dir);
  if (own) modules(join(dir, "node_modules"));
  // npm 이 쓰는 꼴(두 칸 들여쓰기)
  if (own) writeFileSync(join(dir, "node_modules", "pptxgenjs", "package.json"), JSON.stringify({ name: "pptxgenjs", version: "4.0.1" }, null, 2));
  return dir;
}
test("0절의 bash 블록은 이름만으로 부르는 python3 의 판도 냄", { skip: WIN ? "bash 가 없는 Windows 가 있음" : false }, () => {
  const line = SKILL.split("\n").filter((l) => /^for p in python3\.13 .*\$p -V/.test(l)), dir = kit.bin(["python3"], { "python3 -V": { out: "Python 3.9.6\n" } });
  assert.equal(line.length, 1);
  const r = spawnSync("/bin/bash", ["-c", line[0]], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { HOME: kit.home, PATH: `${dir}:${join(kit.root, "core")}` } });
  assert.equal(r.stdout, "python3: Python 3.9.6\n", r.stderr);
});
test("0절의 bash 블록은 이미 깔린 빌더를 한 줄로 냄", { skip: WIN ? "bash 가 없는 Windows 가 있음" : false }, () => {
  CASES.forEach(([root, own, py, want], i) => {
    const dir = kit.bin(["npm", ...(py ? ["python3.11"] : [])], { "npm ls -g pptxgenjs --depth=0": { out: root ? "/usr/lib\n└── pptxgenjs@4.0.1\n" : "/usr/lib\n└── (empty)\n", code: root ? 0 : 1 }, "python3.11 -c import sys, pptx; assert sys.version_info >= (3, 9); print('python-pptx@' + pptx.__version__ + '(python3.11)')": { out: "python-pptx@1.0.2(python3.11)\n" } });
    // 표준 입력이 소켓이면 bash 가 원격 셸로 보고 ~/.bashrc 를 읽어 PATH 가 바뀜
    const r = spawnSync("/bin/bash", ["-c", builders("bash")], { cwd: project(`sh${i}`, own), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { HOME: kit.home, PATH: `${dir}:${join(kit.root, "core")}` } });
    assert.ok(r.stdout.startsWith(SAID), r.stdout + r.stderr);
    assert.match(r.stdout.slice(SAID.length).trim(), want);
  });
});
test("0절의 bash 블록은 Windows 의 Git Bash 에서 py 로만 부르는 python-pptx 도 냄", { skip: WIN ? "bash 가 없는 Windows 가 있음" : false }, () => {
  const dir = kit.bin(["py"], { "py -c import sys, pptx; assert sys.version_info >= (3, 9); print('python-pptx@' + pptx.__version__ + '(py)')": { out: "python-pptx@1.0.2(py)\n" } });
  const r = spawnSync("/bin/bash", ["-c", builders("bash")], { cwd: project("sh-py", false), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { HOME: kit.home, PATH: `${dir}:${join(kit.root, "core")}` } });
  assert.equal(r.stdout, `${SAID}python-pptx@1.0.2(py)\n`, r.stderr);
  assert.match(builders("bash"), /PYTHON_MANAGER_AUTOMATIC_INSTALL=false \$p -c/, "py 가 없는 판을 내려받지 않음");
});
test("0절의 PowerShell 블록은 이미 깔린 빌더를 한 줄로 냄", { skip: PS ? false : "pwsh 가 없음" }, () => {
  const { home, env } = pwshEnv(), file = join(kit.root, "builders.ps1");
  try {
    CASES.forEach(([root, own, py, want], i) => {
      // Windows 가 아니면 cmd 와 npm.cmd 가 없어 함수로 흉내 냄
      const fake = `function Get-Command([string]$Name) { ${py ? "$Name" : "if ($Name -eq 'npm.cmd') { $Name }"} }\nfunction npm.cmd { '${root.replaceAll("'", "''")}' }\nfunction cmd { if ($args[1] -like '* -V 2>&1') { 'Python 3.9.6' } elseif ($args[1] -like 'python3 *') { $global:LASTEXITCODE = 0; '1.0.2' } else { $global:LASTEXITCODE = 9009 } }`;
      writeFileSync(file, `\ufeff[Console]::OutputEncoding = [Text.Encoding]::UTF8\n${fake}\n${builders("powershell")}\n`);
      const cwd = project(`ps${i}`, own), r = spawnSync(PS, ["-NoProfile", "-NonInteractive", ...(WIN ? ["-ExecutionPolicy", "Bypass"] : []), "-File", file], { cwd, encoding: "utf8", env });
      const [said, ...pythons] = r.stdout.trim().split(/\r?\n/).reverse();
      assert.ok(said.startsWith(SAID), r.stdout + r.stderr);
      assert.match(said.slice(SAID.length), want);
      assert.deepEqual(pythons.reverse(), py ? ["python", "python3", "py"].map((p) => `${p}: Python 3.9.6`) : []);
      assert.equal(r.stderr, "");
    });
  } finally { rmSync(home, { recursive: true, force: true }); }
});
test("1절은 이미 되는 빌더가 있으면 깔지 않고 검증으로 가라는 말로 시작함", () => {
  assert.match(SKILL, /^## 1\. 빌더 설치[^\n]*\n\n\*\*0절의 `설치 전 빌더:` 줄에 하나라도 있으면 아무 빌더도 깔지 않고 4절의 검증으로 간다\.\*\*/m);
});
