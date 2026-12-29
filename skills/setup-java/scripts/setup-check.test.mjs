// setup-check.sh 와 setup-check.ps1 을 가짜 도구로 돌려, 새 터미널과 그 자식 셸의 java 와 JAVA_HOME 을 잰 대로만 적는지 본다. 내려받지 않는다.
// 실행: node --test skills/setup-java/scripts/setup-check.test.mjs
import { strict as assert } from "node:assert";
import { mkdirSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { has, hasNot, Kit, lacks, RUNNERS, WIN } from "../../../scripts/test-fixtures/setup-check-kit.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const SKILL = readFileSync(join(HERE, "..", "SKILL.md"), "utf8").replace(/\r\n/g, "\n");
const kit = new Kit(HERE);
after(() => kit.close());
const NAMES = ["java", "javac", "keytool"];
const answers = (v) => ({ "java -version": { out: `openjdk version "${v}" 2026-10-20\nOpenJDK Runtime Environment\n` }, "javac -version": { out: `javac ${v}\n` }, "keytool -version": { out: `keytool ${v}\n` } });
let made = 0;
/** java, javac, keytool 이 든 bin 폴더와 그것을 품은 JDK 폴더. 가짜 도구는 제 폴더의 표를 절대 경로로 부르므로 실행 파일만 옮김 */
function jdk(v) {
  const from = kit.bin(NAMES, answers(v)), home = join(kit.root, `jdk${++made}`), bin = join(home, "bin");
  mkdirSync(bin, { recursive: true });
  for (const n of NAMES) renameSync(join(from, WIN ? `${n}.cmd` : n), join(bin, WIN ? `${n}.cmd` : n));
  return { home, bin };
}
/** 새 터미널이 받을 JAVA_HOME. bash, zsh 는 설정 파일의 줄, PowerShell 은 레지스트리 흉내 */
const at = (home, line = `export JAVA_HOME="${home}"`) => ({ rc: line, env: { T_JAVA_HOME: home } });
const quote = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

for (const shell of RUNNERS.filter((r) => r !== "powershell")) test(`${shell}: Temurin 으로 깔았어도 brew 로 깔지 않은 까닭을 알아 둘 것에 적음`, lacks(shell), () => {
  const { home, bin } = jdk("21.0.11"), { rc, env } = at(home);
  has(kit.check(shell, { fresh: [bin], rc, env: { ...env, XDG_CACHE_HOME: kit.noBottle("openjdk@21") } }).note, /^openjdk@21 를 brew 로 깔지 않음\(.*\)\. 까닭: .*2개를 소스로 빌드해야 함\(종료 3\)\. 소스로 깔 명령: `bash "[^"]+brew-bottle\.sh" --build \S+`$/);
});

for (const shell of RUNNERS) {
  const ps = shell === "powershell";
  test(`${shell}: 새 터미널의 판, 자리, JAVA_HOME 과 자식이 물려받는 것을 적음`, lacks(shell), () => {
    const { home, bin } = jdk("21.0.11"), out = kit.check(shell, { fresh: [bin], ...at(home) });
    for (const n of NAMES) has(out.ok, new RegExp(`^${n} 21\\.0\\.11, 자리 ${quote(join(bin, n))}\\S* \\(\`${n} -version\`, 종료 0\\)$`));
    has(out.ok, new RegExp(`^새 터미널의 JAVA_HOME: ${quote(home)} \\(.*종료 0, javac 21\\.0\\.11\\)$`));
    assert.deepEqual([out.if, out.no], [[], []]);
    if (ps) has(out.note, /^새 터미널에서 띄운 스크립트와 프로그램은 이 JAVA_HOME 을 그대로 물려받음$/);
    else has(out.ok, new RegExp(`^새 터미널에서 띄운 스크립트와 \`bash -c\`: JAVA_HOME 을 그대로 물려받음\\(.* 가 ${quote(home)}\\)\\. 거기서 \`java -version\` 종료 0, \`javac -version\` 종료 0$`));
  });

  test(`${shell}: 이 세션에만 있는 JAVA_HOME 을 새 터미널에 있다고 적지 않음`, lacks(shell), () => {
    const { home, bin } = jdk("21.0.11"), out = kit.check(shell, { fresh: [bin], env: { JAVA_HOME: home } });
    has(out.no, new RegExp(`^새 터미널의 JAVA_HOME: 비어 있음\\(이 세션에만 ${quote(home)} 로 있음\\)`));
    hasNot(out.ok, /JAVA_HOME/);
    has(out.ok, /^java 21/);
  });

  test(`${shell}: 옛 판이 먼저 잡히면 판과 자리를, JDK 가 아닌 JAVA_HOME 은 아니라고 적음`, lacks(shell), () => {
    const old = jdk("1.8.0_482"), now = jdk("21.0.11"), out = kit.check(shell, { fresh: [old.bin, now.bin], ...at(old.home) });
    has(out.no, new RegExp(`^java: 21 이 아니라 1\\.8\\.0_482 이 먼저 잡힘\\(자리 ${quote(old.bin)}`));
    has(out.no, /^새 터미널의 JAVA_HOME: .* JDK 21 이 아님\(.*javac 1\.8\.0_482\)/);
    assert.deepEqual(out.ok, []);
    const gone = kit.check(shell, { fresh: [now.bin], ...at(join(kit.root, "gone")) });
    has(gone.no, /^새 터미널의 JAVA_HOME: \S*gone 이나 JDK 21 이 아님\(/);
    const eight = kit.check(shell, { fresh: [old.bin], ...at(old.home), args: ["8"] });
    assert.deepEqual(eight.no, []); // 판을 주면 그 판으로 봄
    has(eight.ok, /^java 1\.8\.0_482/);
  });

  test(`${shell}: java 가 없으면 없다고 적고 나머지를 끝까지 잼`, lacks(shell), () => {
    const out = kit.check(shell, { fresh: [kit.bin(["javac"], answers("21.0.11"))], env: { JAVA_HOME: "" } });
    has(out.no, /^java: 명령을 찾지 못함\. 칠 명령: /);
    has(out.no, /^새 터미널의 JAVA_HOME: 비어 있음\. 칠 명령: /);
    has(out.ok, /^javac 21\.0\.11/);
  });
}

for (const shell of RUNNERS.filter((r) => r !== "powershell")) test(`${shell}: export 하지 않은 JAVA_HOME 은 자식이 받지 못한다고 적음`, lacks(shell), () => {
  const { home, bin } = jdk("21.0.11"), out = kit.check(shell, { fresh: [bin], ...at(home, `JAVA_HOME="${home}"`) });
  has(out.no, /^새 터미널의 JAVA_HOME: \S+ 이지만 export 되지 않아 거기서 띄운 스크립트와 `bash -c` 는 받지 못함/);
  has(out.note, /^cron 이나 서비스처럼 터미널에서 띄우지 않는 프로그램은 ~\/\.\w+ 를 읽지 않음/);
  if (process.platform === "linux") has(out.note, /^systemd 서비스에는 유닛의 \[Service\] 에 `Environment=JAVA_HOME=/);
});

test("SKILL.md 의 검증 절은 스크립트 한 줄을 그때마다 돌리게 하고, 환경을 비운 셸을 새 터미널로 읽지 않게 함", () => {
  const part = SKILL.slice(SKILL.indexOf("## 검증"), SKILL.indexOf("## 함정"));
  assert.equal(readFileSync(join(HERE, "setup-check.ps1"), "utf8").codePointAt(0), 0xfeff);
  assert.match(part, /^bash "<S>\/scripts\/setup-check\.sh"$/m);
  assert.match(part, /powershell\.exe -NoProfile -ExecutionPolicy Bypass -File "<S>\/scripts\/setup-check\.ps1"$/m);
  assert.match(part, /물려받는다[^\n]*`env -i \.\.\. bash -c` 의 결과를 새 터미널에서 안 되는 것으로 적지 않는다/);
  assert.match(part, /`\/etc\/environment` 가 아니라 유닛의 `Environment=JAVA_HOME=/);
});
