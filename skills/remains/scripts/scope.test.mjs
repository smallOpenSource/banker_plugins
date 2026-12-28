// remains 1절의 범위 명령: SKILL.md 에 적힌 그대로 진짜 git 과 셸로 돌려, 기준점과 HEAD 가 뒤바뀌지 않는지 봄
// 실행: node --test skills/remains/scripts/scope.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const skill = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "SKILL.md"), "utf8").replace(/\r\n/g, "\n");
const env = { ...process.env, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: "1" };
for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete env[k];

// 그 OS 에서 스킬이 쓰는 셸. Windows 는 PowerShell 5.1, 그 밖은 bash
function shell(line, cwd) {
  const ps = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${line}`;
  const [bin, args] = process.platform === "win32" ? ["powershell", ["-NoProfile", "-EncodedCommand", Buffer.from(ps, "utf16le").toString("base64")]] : ["bash", ["-c", line]];
  const r = spawnSync(bin, args, { cwd, encoding: "utf8", env });
  assert.equal(r.error, undefined);
  return r.stdout.trim().split(/\r?\n/);
}

test("범위 명령: 주석 태그여도 기준점은 태그가 가리킨 커밋이고, 뒤의 커밋 수를 셈. 커밋 하나면 0개", () => {
  const command = /^ {2}(echo "기준점 [^\n]*)$/m.exec(skill)?.[1];
  assert.ok(command, "1절에 명령 한 줄이 있음");
  const dir = mkdtempSync(join(tmpdir(), "remains-scope-"));
  const git = (...args) => { const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: dir, encoding: "utf8", env }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  const scope = (base) => shell(command.replaceAll("<기준점>", base), dir);
  try {
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", "first");
    const first = git("rev-parse", "--short", "HEAD");
    assert.deepEqual(scope("HEAD"), [`기준점 HEAD: ${first}`, `HEAD: ${first}`, "기준점 뒤 커밋: 0개"]);
    git("tag", "-a", "v1.0.0", "-m", "v1");
    git("commit", "-q", "--allow-empty", "-m", "second");
    const second = git("rev-parse", "--short", "HEAD");
    assert.notEqual(first, second);
    assert.deepEqual(scope("v1.0.0"), [`기준점 v1.0.0: ${first}`, `HEAD: ${second}`, "기준점 뒤 커밋: 1개"]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  assert.match(skill, /^2\. 확인 범위: 1절 명령이 낸 세 줄\(글자 그대로/m);
});
