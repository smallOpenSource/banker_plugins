// headed-check.sh 를 가짜 npx, python, conda 로 돌려, 뜬 것만 OK 로 적고 재지 못한 것은 "재지 않음" 으로 적는지 본다. 브라우저를 띄우거나 내려받지 않는다.
// 실행: node --test skills/setup-playwright/scripts/headed-check.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const SKILL = readFileSync(join(HERE, "..", "SKILL.md"), "utf8").replace(/\r\n/g, "\n");
const skip = process.platform === "win32" && "Linux 의 화면만 재는 bash 스크립트";
const root = mkdtempSync(join(tmpdir(), "banker-headed-"));
after(() => rmSync(root, { recursive: true, force: true }));

let made = 0;
/** 가짜 도구가 든 폴더. body 는 도구 이름마다 sh 줄 */
function fakes(body) {
  const dir = join(root, `b${++made}`);
  mkdirSync(dir);
  for (const [name, sh] of Object.entries({ uname: "echo Linux", ...body })) writeFileSync(join(dir, name), `#!/bin/sh\n${sh}\n`, { mode: 0o755 });
  return dir;
}
function run(dir, args, env = {}) {
  const r = spawnSync("bash", [join(HERE, "headed-check.sh"), ...args], { encoding: "utf8", env: { HOME: root, PATH: `${dir}:/usr/bin:/bin`, DISPLAY: ":99", ...env } });
  return [r.status, r.stdout];
}
const LAUNCH = {
  up: "echo 'PW_HEADED_UP 145.0.1'",
  noScreen: "echo 'browserType.launch: Target page, context or browser has been closed'; echo '[pid=7][err] [7:7:1229/1.2:ERROR:ui/ozone.cc:256] Missing X server or $DISPLAY'; exit 1",
  silent: ":", // 종료 0 이지만 떴다는 줄이 없음
};
/** 설치 길 셋: 부르는 말과, 띄우는 단계가 launch 인 가짜 도구 */
const WAYS = {
  npx: (launch) => [fakes({ npx: `case "$*" in *--version*) exit 0 ;; esac\n${launch}` }), ["npx", "--no", "playwright"]],
  venv: (launch) => { const dir = fakes({ python: launch, playwright: "exit 0" }); return [dir, [join(dir, "playwright")]]; },
  conda: (launch) => [fakes({ conda: `case "$*" in *"import playwright") exit 0 ;; esac\n${launch}` }), ["conda", "run", "-n", "playwright", "playwright"]],
};

for (const [way, made] of Object.entries(WAYS)) test(`${way}: 뜬 것만 OK. 띄우지 못했거나 떴다는 줄이 없으면 실패`, { skip }, () => {
  assert.deepEqual(run(...made(LAUNCH.up)), [0, "headed launch OK: Chromium 145.0.1, DISPLAY=:99\n"]);
  assert.deepEqual(run(...made(LAUNCH.noScreen)), [1, "headed launch 실패, 종료 1, DISPLAY=:99: browserType.launch: Target page, context or browser has been closed / Missing X server or $DISPLAY\n"]);
  assert.deepEqual(run(...made(LAUNCH.silent)), [1, "headed launch 실패, 종료 0, DISPLAY=:99: \n"]);
});

test("재지 못하면 재지 않음과 종료 3: 뒤에 붙인 && echo OK 가 돌지 않음", { skip }, () => {
  const up = WAYS.npx(LAUNCH.up), none = fakes({ npx: "exit 1", conda: "exit 1" });
  const cases = [
    [run(...up, { DISPLAY: "" }), "이 셸에 DISPLAY 가 없음"],
    [run(fakes({ uname: "echo Darwin" }), up[1]), "이 확인은 Linux 에서만 함"],
    [run(none, up[1]), "npx --no playwright 가 돌지 않음"],
    [run(...WAYS.npx("exit 3")), "부른 Playwright 의 꾸러미를 찾지 못함"],
    [run(none, ["conda", "run", "-n", "x", "playwright"]), "그 conda 환경에 Python Playwright 가 없음"],
    [run(none, []), "이 확인이 다루지 않는 실행 방법: 없음"],
  ];
  for (const [got, why] of cases) assert.deepEqual(got, [3, `headed: 재지 않음(${why})\n`]);
  const [status, out] = run(none, [join(none, "playwright")]);
  assert.equal(status, 3);
  assert.match(out, /^headed: 재지 않음\(\S+\/python 이 없음\)\n$/);
});

test("SKILL 의 검증 절: screenshot 은 headless 로만 말하고, headed 는 이 스크립트가 낸 줄로만 보고함", () => {
  const check = SKILL.slice(SKILL.indexOf("\n## 4. 검증"), SKILL.indexOf("\n## 함정"));
  const shots = check.split("\n").filter((l) => /screenshot .*echo "/.test(l));
  assert.equal(shots.length, 4);
  for (const l of shots) assert.match(l, /echo "headless launch OK"/);
  assert.doesNotMatch(check, /(?<!headless |headed )launch (?:OK|실패)/);
  assert.equal(check.match(/headed-check\.sh/g).length, 2, "이 셸과 새 셸");
  assert.match(check, /^검증 headless: [^\n]*\n검증 headed: [^\n]*"재지 않음"/m);
});
