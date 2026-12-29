// setup-check.sh 와 setup-check.ps1 을 가짜 도구로 돌려, 새 터미널의 node, npm, nvm 을 이 세션의 PATH 와 섞지 않고 적는지 본다. 내려받지 않는다.
// 실행: node --test skills/setup-node/scripts/setup-check.test.mjs
import { strict as assert } from "node:assert";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { has, hasNot, Kit, lacks, RUNNERS } from "../../../scripts/test-fixtures/setup-check-kit.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const SKILL = readFileSync(join(HERE, "..", "SKILL.md"), "utf8").replace(/\r\n/g, "\n");
const kit = new Kit(HERE);
after(() => kit.close());
delete process.env.NVM_DIR; // 시험을 돌리는 PC 의 nvm 을 보지 않게
const answers = (v) => ({ "node -v": { out: `${v}\n` }, "npm -v": { out: "11.21.3\n" }, "nvm version": { out: "1.2.2\n" } });
const bin = (v, names = ["node", "npm"]) => kit.bin(names, answers(v));
const quote = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

for (const shell of RUNNERS) {
  const ps = shell === "powershell";
  test(`${shell}: 새 터미널의 node 와 npm 을 판과 자리로 적고, 거기서 띄운 스크립트도 적음`, lacks(shell), () => {
    const dir = bin("v26.15.1"), out = kit.check(shell, { fresh: [dir] });
    has(out.ok, new RegExp(`^node v26\\.15\\.1, 자리 ${quote(join(dir, "node"))}\\S* \\(\`node -v\`, 종료 0\\)$`));
    has(out.ok, /^npm 11\.21\.3 \(`npm -v`, 종료 0\)$/);
    has(out.note, ps ? /^nvm-windows: 없음$/ : /^nvm: 없음$/);
    if (ps) has(out.note, /^새 터미널에서 띄운 스크립트와 프로그램은 같은 PATH 를 물려받음$/);
    else has(out.ok, /^새 터미널에서 띄운 스크립트와 `bash -c`: node v26\.15\.1 \(`bash -c 'node -v'`, 종료 0\)$/);
    assert.deepEqual([out.if, out.no], [[], []]);
  });

  // macOS 의 세션이 제 PATH 를 물려받은 zsh -ilc 로 재고 새 터미널에서 된다고 적었다
  test(`${shell}: 이 세션의 PATH 에만 있는 것을 새 터미널에서 된다고 적지 않음`, lacks(shell), () => {
    const out = kit.check(shell, { fresh: [bin("v26.15.1", ["npm"])], now: [bin("v26.15.1", ["node"])] });
    has(out.if, /^node v26\.15\.1, 자리 .*칠 명령: /);
    hasNot(out.ok, /node v|스크립트/);
    hasNot(out.note, /물려받음/);
  });

  test(`${shell}: 22 미만과 없는 도구를 된다고 적지 않고 끝까지 잼`, lacks(shell), () => {
    const old = kit.check(shell, { fresh: [bin("v18.20.8")] });
    has(old.no, /^node v18\.20\.8: 22 미만이 먼저 잡힘\(자리 .*칠 명령: /);
    has(old.ok, /^npm 11/);
    hasNot(old.ok, /node v/);
    const none = kit.check(shell, { fresh: [kit.bin(["npm"], { "npm -v": { out: "env: node: No such file or directory\n", code: 127 } })] });
    has(none.no, /^node: 명령을 찾지 못함\. 칠 명령: /);
    has(none.no, /^npm: `npm -v` 종료 127, 오류: env: node: No such file or directory\. 칠 명령: /);
    assert.deepEqual(none.ok, []);
  });
}

/** 홈의 ~/.nvm. nvm.sh 는 nvm 함수를 만들고 깔린 node 의 폴더를 PATH 앞에 둠 */
function withNvm(run) {
  const at = join(kit.home, ".nvm"), dir = join(at, "versions", "node", "v26.15.1", "bin"), from = bin("v26.15.1");
  mkdirSync(dir, { recursive: true });
  for (const n of ["node", "npm"]) renameSync(join(from, n), join(dir, n));
  writeFileSync(join(at, "nvm.sh"), `nvm() { echo 0.42.0; }\nexport NVM_DIR="${at}"\nPATH="${dir}:$PATH"\n`);
  try { run({ at, dir, rc: `. "${at}/nvm.sh"` }); } finally { rmSync(at, { recursive: true, force: true }); }
}
for (const shell of RUNNERS.filter((r) => r !== "powershell")) test(`${shell}: nvm 을 읽는 새 터미널과 읽지 않는 새 터미널을 나누고, 읽게 하는 명령을 줌`, lacks(shell), () => withNvm(({ at, dir, rc }) => {
  const core = join(kit.root, "core"), good = kit.check(shell, { fresh: [core], rc });
  has(good.ok, /^nvm 0\.42\.0 \(`nvm --version`, 종료 0\)$/);
  has(good.ok, /^node v26\.15\.1, 자리 /);
  has(good.note, new RegExp(`^cron 이나 서비스처럼 .* 전체 경로 ${quote(join(dir, "node"))} 를 씀\\. 여기서 재지 않음$`));
  assert.deepEqual([good.if, good.no], [[], []]);
  // 이 세션은 nvm 을 읽었고(NVM_DIR, PATH) 설정 파일에는 줄이 없음
  const bad = kit.check(shell, { fresh: [core], now: [dir], env: { NVM_DIR: at } });
  const line = `\`echo '\\. "${quote(at)}/nvm\\.sh"' >> ~/\\.\\w+\``;
  has(bad.no, new RegExp(`^nvm: ${quote(at)} 에 있으나 새 터미널이 읽지 않음\\(.*칠 명령: ${line}$`));
  has(bad.if, new RegExp(`^node v26\\.15\\.1, 자리 .*칠 명령: ${line}$`)); // 판이 든 폴더를 PATH 에 넣으라고 하지 않음
  assert.deepEqual(bad.ok, []);
}));

test("powershell: nvm-windows 가 있으면 판을 적고, node 가 없을 때 winget 이 아니라 nvm 의 명령을 줌", lacks("powershell"), () => {
  const out = kit.check("powershell", { fresh: [bin("", ["nvm"])] });
  has(out.ok, /^nvm-windows 1\.2\.2 \(`nvm version`, 종료 0\)$/);
  has(out.no, /^node: 명령을 찾지 못함\. 칠 명령: `nvm install lts`/);
  assert.doesNotMatch(out.text, /winget/);
});

test("SKILL.md 의 검증 절은 스크립트 한 줄을 설치 뒤와 뒤의 물음에 돌리게 함", () => {
  const part = SKILL.slice(SKILL.indexOf("## 검증"), SKILL.indexOf("## 함정"));
  assert.equal(readFileSync(join(HERE, "setup-check.ps1"), "utf8").codePointAt(0), 0xfeff);
  assert.match(part, /뒤의 물음에도 아래 한 줄을 그때 다시 돌린다/);
  assert.match(part, /^bash "<S>\/scripts\/setup-check\.sh"$/m);
  assert.match(part, /powershell\.exe -NoProfile -ExecutionPolicy Bypass -File "<S>\/scripts\/setup-check\.ps1"$/m);
});
