// setup-check.sh 와 setup-check.ps1 을 가짜 도구로 돌려, tmux 와 omc, omx 를 자리만 보고 된다고 적지 않는지 본다. 내려받지 않는다.
// 실행: node --test skills/setup-tmux/scripts/setup-check.test.mjs
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { has, hasNot, Kit, lacks, RUNNERS } from "../../../scripts/test-fixtures/setup-check-kit.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const SKILL = readFileSync(join(HERE, "..", "SKILL.md"), "utf8").replace(/\r\n/g, "\n");
const kit = new Kit(HERE);
after(() => kit.close());
const GOOD = {
  "tmux -V": { out: "tmux 3.3.8\npsmux 3.3.8 (66cf613 2026-08-18)\n" }, "tmux new-session*": {}, "tmux kill-session*": {},
  "omc --version": { out: "5.8.4\n" }, "omx --version": { out: "oh-my-codex v0.22.11\nNode.js v24.13.1\nPlatform: linux x64\n" },
  "git config*": { out: "/srv/a\n*\n" },
};
const ALL = ["tmux", "omc", "omx", "git"];
const bin = (names, answers = {}) => kit.bin(names, { ...GOOD, ...answers });

for (const shell of RUNNERS) {
  test(`${shell}: tmux, omc, omx 를 실제로 돌려 판을 적고, 돌려 보지 않은 team 과 HUD 는 미확인으로 적음`, lacks(shell), () => {
    const dir = bin(ALL), out = kit.check(shell, { fresh: [dir] });
    has(out.ok, /^tmux 3\.3\.8, 자리 \S.* \(`tmux -V`, 종료 0\)$/);
    has(out.ok, /^tmux 세션을 만들고 끔 \(`tmux new-session -d`, `tmux kill-session`, 종료 0\)$/);
    has(out.ok, /^omc 5\.8\.4 \(`omc --version`, 종료 0\)$/);
    has(out.ok, /^omx 0\.22\.11 \(`omx --version`, 종료 0\)$/);
    has(out.note, /^`team`, `\$team`, HUD, `omx --madmax`: 미확인\./);
    has(out.note, /^git safe\.directory: 지금 '\*'\(모든 폴더\)가 전역 설정에 있음$/);
    assert.deepEqual([out.if, out.no], [[], []]);
    const made = kit.ran(dir).map((l) => /^tmux (new|kill)-session .*(banker-check-\d+)$/.exec(l)).filter(Boolean);
    assert.deepEqual(made.map((m) => m[1]), ["new", "kill"]);
    assert.equal(made[0][2], made[1][2], "제가 만든 세션만 끔");
  });

  // 259wd: Get-Command 로 omx.ps1 의 자리만 보고 "가능" 이라고 적었다
  test(`${shell}: 깔려 있어도 돌지 않는 omx 와 멈춘 omc 를 된다고 적지 않고, 종료 코드와 오류를 적음`, lacks(shell), () => {
    const out = kit.check(shell, { fresh: [bin(ALL, { "omx --version": { out: "node:internal/modules\nError: Cannot find module 'x'\n", code: 1 }, "omc --version": { hang: true } })] });
    has(out.no, /^omx: `omx --version` 종료 1, 오류: Error: Cannot find module 'x'\. 칠 명령: .*`\$banker-setup-omx`/);
    has(out.no, /^omc: `omc --version` \d+초 안에 끝나지 않아 멈춤.*칠 명령: .*`\/banker:setup-omc`/);
    hasNot(out.ok, /^om[cx]/);
    has(out.ok, /^tmux 3/);
  });

  test(`${shell}: 없는 omc 와 omx 는 없음과 칠 명령을 알아 둘 것에 적고, git 이 없으면 보지 못했다고 적음`, lacks(shell), () => {
    const out = kit.check(shell, { fresh: [bin(["tmux"])] });
    has(out.note, /^omc: 없음\. .*`\/banker:setup-omc`/);
    has(out.note, /^omx: 없음\. .*`\$banker-setup-omx`.*`\$banker:setup-omx`/);
    has(out.note, /^git safe\.directory: git 이 없어 보지 못함$/);
    assert.deepEqual(out.no, []);
    hasNot(out.ok, /om[cx]/);
  });

  test(`${shell}: 이 세션의 PATH 에만 있는 것을 새 터미널에서 된다고 적지 않음`, lacks(shell), () => {
    const out = kit.check(shell, { fresh: [bin(["git"])], now: [bin(["tmux", "omx"])] });
    has(out.if, /^tmux 3\.3\.8, 자리 .*칠 명령: /);
    has(out.if, /^tmux 세션을 만들고 끔/);
    has(out.if, /^omx 0\.22\.11 .*칠 명령: /);
    assert.deepEqual(out.ok, []);
  });

  // 263md: 설치 전부터 PATH 에 있던 /usr/local/bin 에 깔렸는데 "이미 열려 있던 터미널에서는 새 tmux 를 못 씀" 이라고 적었다
  test(`${shell}: 이 세션의 PATH 로 잡히는 tmux 가 새 셸의 것과 같은지, 다른지, 없는지를 재서 적음`, lacks(shell), () => {
    const dir = bin(ALL), old = bin(["tmux"], { "tmux -V": { out: "tmux 2.7\n" } }), dead = bin(["tmux"], { "tmux -V": { code: 1 } });
    const says = (now, fresh = dir) => kit.check(shell, { fresh: [fresh], now }).note.filter((l) => /옛 PATH 로/.test(l)).map((l) => l.replaceAll(dir, "<새>").replaceAll(old, "<옛>").replaceAll(dead, "<죽음>").replace(/[\\/]tmux(?:\.cmd)?(?=[( )])/g, "/tmux"));
    const who = "PATH 가 이 세션과 같은, 이미 열려 있던 터미널";
    assert.deepEqual(says([dir]), [`tmux 는 옛 PATH 로도 됨: 이 세션의 PATH 에도 그 폴더(<새>)가 있음. ${who}에서는 새로 열지 않아도 같은 tmux 를 씀`]);
    assert.deepEqual(says([old, dir]), [`옛 PATH 로는 다른 자리의 tmux 가 잡힘: 이 세션의 PATH 에서는 <옛>/tmux(tmux 2.7)가 먼저임. ${who}은 새로 열어야 새 셸의 tmux(<새>/tmux)를 씀`]);
    assert.deepEqual(says([dead]), [`옛 PATH 로는 다른 자리의 tmux 가 잡힘: 이 세션의 PATH 에서는 <죽음>/tmux(판을 읽지 못함)가 먼저임. ${who}은 새로 열어야 새 셸의 tmux(<새>/tmux)를 씀`]);
    assert.deepEqual(says([]), [`tmux 는 옛 PATH 로는 안 됨: 이 세션의 PATH 에서 찾지 못함. ${who}은 새로 열어야 tmux 를 씀`]);
    assert.deepEqual(says([dir], old), [], "새 셸의 tmux 를 쓸 수 없으면 적지 않음");
    assert.deepEqual(says([dir], bin(["git"])), [], "이 세션에만 있으면 적지 않음");
  });

  test(`${shell}: 3.2 미만, 없는 tmux, 세션을 못 만드는 tmux 를 가림`, lacks(shell), () => {
    for (const [v, good] of [["2.7", false], ["next-3.1", false], ["3.2a", true], ["3.10", true]]) {
      const dir = bin(ALL, { "tmux -V": { out: `tmux ${v}\n` } }), out = kit.check(shell, { fresh: [dir] });
      if (good) has(out.ok, new RegExp(`^tmux ${v.replace(".", "\\.")}, 자리 `));
      else has(out.no, new RegExp(`^tmux ${v.replace(".", "\\.")}: 3\\.2 미만이 먼저 잡힘\\(자리 .*칠 명령: `));
      assert.equal(kit.ran(dir).some((l) => l.includes("new-session")), good, "낮은 판은 세션을 만들지 않음(2.7 은 멈출 수 있음)");
    }
    has(kit.check(shell, { fresh: [bin(["omc", "omx", "git"])] }).no, /^tmux: 명령을 찾지 못함\. 칠 명령: /);
    const dead = kit.check(shell, { fresh: [bin(ALL, { "tmux new-session*": { out: "error connecting to /tmp/tmux-1000/default (Operation not permitted)\n", code: 1 } })] });
    has(dead.no, /^tmux 세션 만들고 끄기: `tmux new-session -d` 종료 1, 오류: error connecting to \S+ \(Operation not permitted\)/);
    hasNot(dead.ok, /세션을 만들고/);
  });

  test(`${shell}: safe.directory 가 없는 것과 읽지 못한 것을 가림`, lacks(shell), () => {
    const say = (git) => kit.check(shell, { fresh: [bin(ALL, { "git config*": git })] }).note;
    has(say({ code: 1 }), /^git safe\.directory: '\*' 없음\. /);
    has(say({ out: "/srv/a\n" }), /^git safe\.directory: '\*' 없음\. /);
    has(say({ out: "xcrun: error: invalid active developer path\n", code: 1 }), /^git safe\.directory: 확인하지 못함\(종료 1, 오류: xcrun: error/);
  });
}

test("SKILL.md 의 검증 절은 스크립트 한 줄을 설치 뒤와 뒤의 물음에 돌리게 하고, 자리만 보는 명령을 남기지 않음", () => {
  const part = SKILL.slice(SKILL.indexOf("## 검증"), SKILL.indexOf("## 함정"));
  assert.equal(readFileSync(join(HERE, "setup-check.ps1"), "utf8").codePointAt(0), 0xfeff);
  assert.match(part, /뒤의 물음에도 아래 한 줄을 그때 다시 돌린다/);
  assert.match(part, /^bash "<S>\/scripts\/setup-check\.sh"$/m);
  assert.match(part, /powershell\.exe -NoProfile -ExecutionPolicy Bypass -File "<S>\/scripts\/setup-check\.ps1"$/m);
  assert.doesNotMatch(part, /Get-Command|command -v/);
});
