// 설치 스킬 앞머리의 Stop 훅 한 줄과 with-node.sh: node 를 이 세션에서 방금 깔아 PATH 에 없어도 훅이 돌고, 끝내 없으면 조용히 끝남.
// 진짜 홈을 쓰지 않고, 내려받지 않는다. 실행: node --test hooks/with-node.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { pwshEnv } from "../scripts/test-fixtures/pwsh-env.mjs";
import { lacks } from "../scripts/test-fixtures/setup-check-kit.mjs";

const HERE = dirname(fileURLToPath(import.meta.url)), WIN = process.platform === "win32";
const COMMAND = /\n {10}command: '([^'\n]+)'\n/.exec(readFileSync(join(HERE, "../skills/setup-node/SKILL.md"), "utf8").replace(/\r\n/g, "\n"))[1];
const root = mkdtempSync(join(tmpdir(), "banker with node-")); // 빈칸이 든 자리
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

const onPath = (name) => (process.env.PATH ?? "").split(delimiter).map((d) => join(d, name)).find(existsSync);
const PS = WIN ? join(process.env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe") : onPath("pwsh");
const GIT_BASH = WIN && [process.env.ProgramFiles, process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Programs")].filter(Boolean).map((d) => join(d, "Git/bin/bash.exe")).find(existsSync);
/** 훅의 한 줄을 돌리는 셸: Claude Code 는 sh 나 Git Bash. 다른 sh 도 봄 */
const SH = ["/bin/sh", "/bin/bash", "/bin/dash", "/bin/zsh"];

const PLUGIN = join(root, "plug in");
mkdirSync(join(PLUGIN, "hooks"), { recursive: true });
for (const f of ["run.cjs", "with-node.sh"]) copyFileSync(join(HERE, f), join(PLUGIN, "hooks", f));
// 받은 것을 되돌려 줌: 어느 node 로, 어떤 인자와 입력으로 돌았는지
writeFileSync(join(PLUGIN, "hooks/reply-check.mjs"), `import { readFileSync } from "node:fs";\nconsole.log(JSON.stringify([process.env.T_NODE ?? "", process.argv.slice(2), readFileSync(0, "utf8")]));\n`);

/** 도구만 있고 node 는 없는 PATH */
const CORE = join(root, "core");
mkdirSync(CORE);
if (!WIN) for (const n of ["sh", "ls", "sed", "sort"]) symlinkSync(["/bin", "/usr/bin"].map((d) => join(d, n)).find(existsSync), join(CORE, n));
/** 판을 v 라고 하고, 돌면 T_NODE 로 이름을 남기는 가짜 node */
function fakeNode(dir, v) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "node"), `#!/bin/sh\n[ "$1" != -v ] || { echo ${v}; exit 0; }\nT_NODE=${v} exec "${process.execPath}" "$@"\n`, { mode: 0o755 });
  return dir;
}
let made = 0;
const newHome = () => { const dir = join(root, `home${++made}`); mkdirSync(dir); return dir; };
function hook(sh, env, plugin = PLUGIN) {
  const r = spawnSync(sh, ["-c", COMMAND], { encoding: "utf8", input: '{"a":"글"}', env: { PATH: CORE, CLAUDE_PLUGIN_ROOT: plugin, ...env } });
  return [r.status, r.stderr, r.stdout];
}
const ranBy = (v) => [0, "", `${JSON.stringify([v, ["setup-check."], '{"a":"글"}'])}\n`];
const noSh = !GIT_BASH && "Git Bash 가 없음";
const posix = WIN && "가짜 node 는 sh 파일";
/** Windows 의 process.env 는 펼치면 이름이 Path 라, PATH 를 더하면 둘이 남아 어느 것이 쓰일지 모름. 하나로 합침 */
const winEnv = (path) => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^path$/i.test(k))), PATH: path });
/** 이 기기의 brew 나 배포판 자리에 진짜 node 가 있으면 "끝내 없음" 을 만들지 못함 */
const CLEAN = readFileSync(join(HERE, "with-node.sh"), "utf8").replace(/^for n in .*; do #$/m, 'for n in "$T_BREW/node"; do #');
assert.match(CLEAN, /T_BREW/);
writeFileSync(join(PLUGIN, "hooks/with-node.sh"), CLEAN);

test("node 가 PATH 에 있으면 그것으로 돌고, 인자와 입력을 그대로 넘김", { skip: posix }, async (t) => {
  const bin = fakeNode(join(root, "bin24"), "v24.1.0");
  for (const sh of SH) await t.test(`${t.name}(${sh})`, lacks(sh), () => assert.deepEqual(hook(sh, { HOME: newHome(), PATH: `${bin}:${CORE}` }), ranBy("v24.1.0")));
});

test("방금 깐 node: nvm 의 가장 새 판, NVM_DIR 이 가리키는 자리, brew 의 자리", { skip: posix }, async (t) => {
  for (const sh of SH) await t.test(`${t.name}(${sh})`, lacks(sh), () => {
    const home = newHome(), brew = join(root, `brew${made}`);
    fakeNode(brew, "v25.0.0");
    assert.deepEqual(hook(sh, { HOME: home, T_BREW: brew }), ranBy("v25.0.0"), sh);
    for (const v of ["v8.17.0", "v22.9.0", "v22.20.0"]) fakeNode(join(home, `.nvm/versions/node/${v}/bin`), v);
    assert.deepEqual(hook(sh, { HOME: home, T_BREW: brew }), ranBy("v22.20.0"), sh);
    fakeNode(join(home, "other/versions/node/v26.0.0/bin"), "v26.0.0");
    assert.deepEqual(hook(sh, { HOME: home, NVM_DIR: join(home, "other") }), ranBy("v26.0.0"), sh);
  });
});

test("PATH 의 node 가 16 미만이거나 뜨지 않으면 다음 것을 씀", { skip: posix }, async (t) => {
  const old = fakeNode(join(root, "bin10"), "v10.24.0"), dead = join(root, "dead");
  mkdirSync(dead);
  writeFileSync(join(dead, "node"), "#!/bin/sh\necho 'libatomic.so.1: cannot open shared object file' >&2\nexit 127\n", { mode: 0o755 });
  for (const sh of SH) await t.test(`${t.name}(${sh})`, lacks(sh), () => {
    for (const bin of [old, dead]) {
      const home = newHome();
      assert.deepEqual(hook(sh, { HOME: home, PATH: `${bin}:${CORE}` }), [0, "", ""], `${sh} ${bin}`);
      fakeNode(join(home, ".nvm/versions/node/v24.2.0/bin"), "v24.2.0");
      assert.deepEqual(hook(sh, { HOME: home, PATH: `${bin}:${CORE}` }), ranBy("v24.2.0"), `${sh} ${bin}`);
    }
  });
});

test("node 가 끝내 없으면 아무 말 없이 종료 0", { skip: posix }, async (t) => {
  for (const sh of SH) await t.test(`${t.name}(${sh})`, lacks(sh), () => assert.deepEqual(hook(sh, { HOME: newHome() }), [0, "", ""]));
});

test("줄 끝이 CRLF 로 바뀐 with-node.sh 도 같이 돎", { skip: posix }, async (t) => {
  const plugin = join(root, "crlf");
  mkdirSync(join(plugin, "hooks"), { recursive: true });
  for (const f of ["run.cjs", "reply-check.mjs"]) copyFileSync(join(PLUGIN, "hooks", f), join(plugin, "hooks", f));
  writeFileSync(join(plugin, "hooks/with-node.sh"), CLEAN.replace(/\n/g, "\r\n"));
  for (const sh of SH) await t.test(`${t.name}(${sh})`, lacks(sh), () => {
    const home = newHome();
    assert.deepEqual(hook(sh, { HOME: home }, plugin), [0, "", ""], sh);
    fakeNode(join(home, ".nvm/versions/node/v24.2.0/bin"), "v24.2.0");
    assert.deepEqual(hook(sh, { HOME: home }, plugin), ranBy("v24.2.0"), sh);
  });
});

test("Windows 의 Git Bash 에서도 한 줄이 훅을 부름", { skip: !WIN ? "Windows 의 셸" : noSh }, () => {
  assert.deepEqual(hook(GIT_BASH, winEnv(dirname(process.execPath))), ranBy(""));
});

const DEFAULT = WIN && join(process.env.ProgramFiles, "nodejs/node.exe");
test("Windows 의 Git Bash 에서 PATH 에 node 가 없으면 기본 설치 자리의 것으로 돎", { skip: !WIN ? "Windows 의 셸" : noSh || (!existsSync(DEFAULT) && `${DEFAULT} 가 없음`) }, () => {
  const plugin = join(root, "real");
  mkdirSync(join(plugin, "hooks"), { recursive: true });
  for (const f of ["run.cjs", "reply-check.mjs"]) copyFileSync(join(PLUGIN, "hooks", f), join(plugin, "hooks", f));
  copyFileSync(join(HERE, "with-node.sh"), join(plugin, "hooks/with-node.sh"));
  const env = { ...winEnv(join(process.env.SystemRoot, "System32")), HOME: newHome(), NVM_DIR: "", XDG_CONFIG_HOME: "" };
  assert.notEqual(spawnSync(GIT_BASH, ["--noprofile", "--norc", "-c", "command -v node"], { env }).status, 0, "PATH 에 node 가 없어야 함");
  assert.deepEqual(hook(GIT_BASH, env, plugin), ranBy(""));
});

test("PowerShell 은 같은 한 줄의 뒤만 돌림: node 가 있으면 훅을 부르고, 없으면 조용히 끝남", { skip: !PS && "PowerShell 이 없음" }, () => {
  const run = (command, more) => {
    const { home, env } = pwshEnv({ ...process.env, HOME: newHome(), CLAUDE_PLUGIN_ROOT: PLUGIN, ...more });
    try {
      const r = spawnSync(PS, ["-NoProfile", "-NonInteractive", "-Command", command], { encoding: "utf8", input: '{"a":1}', env });
      return [r.status, r.stderr, r.stdout.trim()];
    } finally { rmSync(home, { recursive: true, force: true, maxRetries: 5 }); }
  };
  assert.deepEqual(run(COMMAND), [0, "", JSON.stringify(["", ["setup-check."], '{"a":1}'])]);
  // 이 세션의 PATH 에는 없고 기본 설치 자리에만 있는 때. 기본 자리 둘을 다른 폴더로 바꿈
  const at = (path) => COMMAND.replace('$env:Path += ";$env:ProgramFiles\\nodejs;C:\\nvm4w\\nodejs"', `${WIN ? "$env:Path" : "$env:PATH"} += '${delimiter}${path.replaceAll("'", "''")}'`);
  const fresh = at(dirname(process.execPath));
  assert.notEqual(fresh, COMMAND);
  assert.deepEqual(run(fresh, { [Object.keys(process.env).find((k) => /^path$/i.test(k))]: WIN ? join(process.env.SystemRoot, "System32") : CORE }), [0, "", JSON.stringify(["", ["setup-check."], '{"a":1}'])]);
  assert.deepEqual(run(at("none").replaceAll("gcm node", "gcm banker-no-such-node")), [0, "", ""], "기본 자리에도 없음");
});
