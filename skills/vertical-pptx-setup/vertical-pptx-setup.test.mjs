// SKILL.md 0절의 soffice 찾기 줄을 그대로 뽑아 임시 홈에서 돌린다. 내려받지 않는다.
// 실행: node --test skills/vertical-pptx-setup/vertical-pptx-setup.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const WIN = process.platform === "win32";
const root = mkdtempSync(join(tmpdir(), "banker-vps-"));
after(() => rmSync(root, { recursive: true, force: true }));
const SKILL = readFileSync(fileURLToPath(new URL("SKILL.md", import.meta.url)), "utf8").replace(/\r\n/g, "\n");
const BLOCK = /## 0\. 감지[\s\S]*?```bash\n([\s\S]*?)```/.exec(SKILL)[1];
const FIND = /^SOFFICE=[\s\S]*?^echo "soffice=.*$/m.exec(BLOCK);
// Windows 의 bash 이름은 WSL 일 수 있어 Git Bash 의 자리를 쓴다
const BASH = WIN ? [process.env.ProgramFiles, process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Programs")]
  .filter(Boolean).map((d) => join(d, "Git", "bin", "bash.exe")).find(existsSync) : "bash";

function find(home, block = FIND && FIND[0]) {
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  const r = spawnSync(BASH, ["--noprofile", "--norc", "-c", `PATH=/usr/bin:/bin; ${block}`], { encoding: "utf8", env });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}
const install = (home, ...p) => {
  const f = join(home, ...p);
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, "#!/bin/sh\n");
  chmodSync(f, 0o755);
};

test("감지 블록이 이 스킬이 까는 자리의 soffice 를 PATH 밖에서도 찾는다", () => {
  assert.ok(FIND, "0절에 SOFFICE= 줄과 soffice= 를 알리는 줄이 있어야 함");
  // PATH 의 것과 PC 에 깔린 것이 앞서므로, 홈 아래의 자리만 남겨 본다
  const system = [/command -v soffice \|\| command -v libreoffice \|\| /, / \/Applications\/\S+/, / "\/c\/Program Files[^"]*"/];
  for (const place of system) assert.match(FIND[0], place);
  const outside = system.reduce((line, place) => line.replace(place, ""), FIND[0]);
  for (const p of [[".local", "lo-distro", "usr", "lib64", "libreoffice", "program", "soffice"],
    [".local", "lo-upstream", "opt", "libreoffice26.2", "program", "soffice"],
    ["AppData", "Local", "Programs", "LibreOffice", "program", "soffice.com"]]) {
    const home = mkdtempSync(join(root, "h-"));
    install(home, ...p);
    assert.ok(find(home, outside).endsWith(p.join("/")), `${p.join("/")}: ${find(home, outside)}`);
  }
});

test("감지 블록이 soffice 가 없으면 없다고 한다", () => {
  const none = FIND[0].replace(/^SOFFICE=\$\([\s\S]*?\)$/m, "SOFFICE=$(find /nonexistent -name soffice 2>/dev/null | head -1)");
  assert.notEqual(none, FIND[0]);
  assert.equal(find(root, none), "soffice=없음");
  assert.match(find(root), /^soffice=./);
});
