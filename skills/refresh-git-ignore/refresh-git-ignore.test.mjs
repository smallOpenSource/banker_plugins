// refresh-git-ignore 의 안전 가드: SKILL.md 에 적힌 check-ignore 의 옵션으로 진짜 git 을 돌려, 추적 파일을 잡는 패턴을 알아보는지 봄
// 실행: node --test skills/refresh-git-ignore/refresh-git-ignore.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const skill = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "SKILL.md"), "utf8");
// 빈 설정 파일은 저장소 밖에 둠. Windows 의 git 은 os.devNull(\\.\nul)을 열지 못함
const base = mkdtempSync(join(tmpdir(), "refresh-ignore-")), dir = join(base, "repo"), config = join(base, "gitconfig");
mkdirSync(dir);
writeFileSync(config, "");
after(() => rmSync(base, { recursive: true, force: true }));
const env = { ...process.env, GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: "1" };
for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete env[k];

test("안전 가드: 적힌 명령이 추적 파일을 잡는 넓은 패턴을 알아보고, 걸리지 않은 파일은 지나감", () => {
  const guards = [...skill.matchAll(/git check-ignore (-q[ \w-]*?) (?:-- )?(?:<의도적-tracked>|…)/g)].map((m) => m[1].split(" "));
  assert.equal(guards.length, 2, "4절의 가드와 함정 절의 반복문");
  const git = (...args) => spawnSync("git", args, { cwd: dir, encoding: "utf8", env });
  git("init", "-q");
  for (const f of [".env.staging", ".env.example", "app.js"]) writeFileSync(join(dir, f), "x\n");
  assert.equal(git("add", ".").status, 0);
  writeFileSync(join(dir, ".gitignore"), ".env*\n!.env.example\n");
  for (const options of guards) {
    const ignored = (file) => git("check-ignore", ...options, "--", file).status === 0;
    assert.deepEqual([".env.staging", ".env.example", "app.js"].map(ignored), [true, false, false], options.join(" "));
  }
});
