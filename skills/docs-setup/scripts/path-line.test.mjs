// Run: node --test skills/docs-setup/scripts/path-line.test.mjs
// Every home is a temporary folder; uname is a stand-in, so the macOS files are picked on Linux too.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./path-line.sh", import.meta.url));
const LINE = 'export PATH="$HOME/bin:$PATH"\n';
const skip = process.platform === "win32" && "Windows 는 windows-setup.mjs 가 함";

/** 빈 홈과, 그 홈에서 스크립트를 돌리는 함수. os 는 uname 이 내는 이름, first 는 PATH 의 맨 앞에 더할 폴더(가짜 uname 은 늘 남음) */
function pc(t, os, env = {}) {
  const root = mkdtempSync(join(tmpdir(), "banker-path-")), home = join(root, "home"), tools = join(root, "tools");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const d of [home, tools]) mkdirSync(d);
  writeFileSync(join(tools, "uname"), `#!/bin/sh\necho ${os}\n`);
  chmodSync(join(tools, "uname"), 0o755);
  const run = (more = {}, first = "") => {
    const r = spawnSync("/bin/bash", [SCRIPT], { encoding: "utf8", env: { HOME: home, PATH: `${first && `${first}:`}${tools}:/usr/bin:/bin`, ...env, ...more } });
    return [r.status, r.stdout, r.stderr];
  };
  return { home, run, read: (f) => readFileSync(join(home, f), "utf8") };
}

test("로그인 셸과 OS 에 맞는 파일에 한 줄만 붙이고, 그 파일 이름을 말함", { skip }, (t) => {
  for (const [os, shell, rc] of [["Linux", "/bin/bash", ".bashrc"], ["Linux", "/usr/bin/zsh", ".zshrc"], ["Darwin", "/bin/zsh", ".zshrc"], ["Darwin", "", ".zshrc"],
    ["Darwin", "/bin/bash", ".bash_profile"], ["Darwin", "/opt/homebrew/bin/bash", ".bash_profile"], ["Linux", "", ".bashrc"]]) {
    const { home, run, read } = pc(t, os, { SHELL: shell });
    assert.deepEqual(run(), [0, `PATH: ${join(home, rc)} 에 새 줄을 붙임(새 터미널부터 적용)\n`, ""], `${os} ${shell}`);
    assert.deepEqual(run(), [0, `PATH: ${join(home, rc)} 에 이미 있던 줄이라 바꾸지 않음\n`, ""]);
    assert.equal(read(rc), LINE, "다시 돌려도 한 줄");
    assert.deepEqual(readdirSync(home), [rc], "다른 설정 파일은 만들지 않음");
  }
});

test("zsh 는 ZDOTDIR 의 .zshrc 에, macOS 의 bash 는 있는 로그인 설정 파일에 붙임", { skip }, (t) => {
  const zsh = pc(t, "Darwin", { SHELL: "/bin/zsh" }), dots = join(zsh.home, "dot files");
  mkdirSync(dots);
  assert.match(zsh.run({ ZDOTDIR: dots })[1], /dot files\/\.zshrc 에 새 줄을 붙임/);
  assert.deepEqual([readFileSync(join(dots, ".zshrc"), "utf8"), existsSync(join(zsh.home, ".zshrc"))], [LINE, false]);
  const bash = pc(t, "Darwin", { SHELL: "/bin/bash" });
  writeFileSync(join(bash.home, ".profile"), "export A=1\n");
  assert.match(bash.run()[1], /\/\.profile 에 새 줄을 붙임/);
  assert.deepEqual([bash.read(".profile"), readdirSync(bash.home)], [`export A=1\n${LINE}`, [".profile"]], ".bash_profile 을 만들면 .profile 이 읽히지 않게 됨");
});

test("PATH 에 있으면 두고, 비슷한 줄은 있는 것으로 보지 않고, 마지막 줄에 이어 붙이지 않고, 못 쓰면 1", { skip }, (t) => {
  const { home, run, read } = pc(t, "Linux", { SHELL: "/bin/bash" });
  assert.deepEqual(run({}, `${home}/bin`), [0, "PATH: ~/bin 이 이미 PATH 에 있어 설정 파일을 바꾸지 않음\n", ""]);
  assert.deepEqual(readdirSync(home), []);
  writeFileSync(join(home, ".bashrc"), `# ${LINE}alias a=b`);
  assert.equal(run({}, `${home}/bin2`)[0], 0);
  assert.equal(read(".bashrc"), `# ${LINE}alias a=b\n${LINE}`);
  rmSync(join(home, ".bashrc"));
  mkdirSync(join(home, ".bashrc"));
  assert.deepEqual(run().slice(0, 2), [1, `PATH: ${home}/.bashrc 에 붙이지 못함\n`]);
});

for (const shell of ["bash", "zsh"]) {
  test(`새로 연 ${shell} 에서 ~/bin 의 명령이 이름으로 잡힘`, { skip }, (t) => {
    const at = ["/bin", "/usr/bin", "/usr/local/bin"].map((d) => join(d, shell)).find((f) => existsSync(f));
    if (!at) return void t.skip(`${shell} 이 없음`);
    const mac = process.platform === "darwin", { home, run } = pc(t, mac ? "Darwin" : "Linux", { SHELL: at });
    mkdirSync(join(home, "bin"));
    writeFileSync(join(home, "bin", "banker-probe"), "#!/bin/sh\necho probe-ok\n");
    chmodSync(join(home, "bin", "banker-probe"), 0o755);
    const open = () => spawnSync(at, [mac ? "-lic" : "-ic", "banker-probe"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { HOME: home, PATH: "/usr/bin:/bin", TERM: "dumb" } }).stdout;
    assert.doesNotMatch(open(), /probe-ok/);
    assert.equal(run()[0], 0);
    assert.match(open(), /probe-ok/);
  });
}
