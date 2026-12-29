// setup-lsp 의 브리지 고침 블록(SKILL.md 6절)을 그대로 뽑아 임시 홈의 브리지에 돌린다. 내려받지 않는다.
// 실행: node --test skills/setup-lsp/setup-lsp.test.mjs
// 브리지 자리는 lsp-mcp(커밋 aaa98e7)의 해당 줄만 옮긴 것이다. 실제 언어 서버로 심볼과 진단까지 보는 확인은 여기서 하지 않는다.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { findPython, needPython } from "../../scripts/test-fixtures/find-python.mjs";
import { pwshEnv } from "../../scripts/test-fixtures/pwsh-env.mjs";

const WIN = process.platform === "win32";
const EXT = WIN ? ".cmd" : "";
const python = findPython("import sys; sys.exit(sys.version_info < (3, 6))", "3.6 이상");
const pyBin = python.bin && spawnSync(python.bin, ["-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).stdout.trim();
const root = mkdtempSync(join(tmpdir(), "banker-setup-lsp-"));
after(() => rmSync(root, { recursive: true, force: true }));

const CLIENT = `            "capabilities": {
                "workspace": {
                    "workspaceFolders": True,
                    "configuration": True,
                },
            },
`;
const CONFIG = `[servers.typescript]
command = "typescript-language-server"
args = ["--stdio"]
file_extensions = ["ts", "tsx", "js", "jsx", "mjs", "cjs"]
`;

const SKILL = readFileSync(fileURLToPath(new URL("SKILL.md", import.meta.url)), "utf8").replace(/\r\n/g, "\n");
// 6절의 파이썬 블록(heredoc 안쪽)
function fixScript() {
  const found = [...SKILL.matchAll(/<< 'PY'[^\n]*\n([\s\S]*?)\nPY\n/g)].map((m) => m[1]).filter((b) => b.includes("executeCommand"));
  assert.equal(found.length, 1, "브리지 고침 블록이 하나 있어야 함");
  return found[0];
}

function bridge(name, { client = CLIENT, config = CONFIG, servers = ["vtsls"] } = {}) {
  const home = join(root, name);
  const src = join(home, ".local", "src", "lsp-mcp");
  const bin = join(home, "bin");
  for (const d of [join(src, "src", "codex_lsp_bridge"), join(src, "config"), bin]) mkdirSync(d, { recursive: true });
  const files = { client: join(src, "src", "codex_lsp_bridge", "lsp_client.py"), config: join(src, "config", "default.toml") };
  writeFileSync(files.client, client);
  writeFileSync(files.config, config);
  for (const s of servers) {
    writeFileSync(join(bin, s + EXT), WIN ? "@echo off\r\n" : "#!/bin/sh\n");
    if (!WIN) chmodSync(join(bin, s), 0o755);
  }
  const run = () => spawnSync(pyBin, ["-"], {
    cwd: home, input: fixScript(), encoding: "utf8",
    env: { ...process.env, HOME: home, USERPROFILE: home, PATH: [bin, ...(WIN ? [join(process.env.SystemRoot, "System32")] : [])].join(delimiter) },
  });
  const read = () => ({ client: readFileSync(files.client, "utf8").replace(/\r\n/g, "\n"), config: readFileSync(files.config, "utf8").replace(/\r\n/g, "\n") });
  return { run, read };
}

test("Spring 서버가 보는 executeCommand 를 브리지가 알리고, 두 번 돌려도 같다", (t) => {
  if (!needPython(t, python)) return;
  const b = bridge("spring");
  const first = b.run();
  assert.equal(first.status, 0, first.stderr + first.stdout);
  const once = b.read();
  assert.match(once.client, /"configuration": True,\n {20}"executeCommand": \{"dynamicRegistration": False\},\n {16}\},/);
  const second = b.run(), did = (r, word) => assert.equal(r.stdout.split(/\r?\n/).filter((l) => l.startsWith("답에 그대로 옮길 줄: ") && l.endsWith(`: ${word}`)).length, 2, r.stdout);
  assert.equal(second.status, 0);
  assert.deepEqual(b.read(), once);
  did(first, "이번에 고침");
  did(second, "바꾼 것 없음");
});

// 이번에 더했는지 전부터 있었는지를 찍지 않으면 보고에서 뒤바뀐다
for (const sh of ["bash", "/bin/zsh"]) test(`Java, Spring 서버 등록(${sh})은 이번에 더했는지, 전부터 있었는지, 쓰지 못했는지를 나눠 냄`, { skip: WIN ? "chmod 와 가짜 홈이 POSIX 것" : sh !== "bash" && !existsSync(sh) && "zsh 가 없음(macOS 박스에서 돎)" }, () => {
  const block = [...SKILL.matchAll(/```bash\n([\s\S]*?)\n```/g)].map((m) => m[1]).find((b) => b.includes("cp -n config/default.toml"));
  const name = `append-${sh.split("/").pop()}`, home = join(root, name), file = join(home, ".local", "src", "lsp-mcp", "config", "default.toml");
  const b = bridge(name);
  const go = () => {
    const r = spawnSync(sh, ["-c", block], { cwd: home, encoding: "utf8", env: { ...process.env, HOME: home } });
    const said = r.stdout.split("\n").filter((l) => l.startsWith("답에 그대로 옮길 줄: "));
    assert.equal(said.length, 1, r.stdout + r.stderr);
    return said[0].replace(`답에 그대로 옮길 줄: ${file}: `, "");
  };
  assert.match(go(), /^이번에 \[servers\.java\] 와 .*더함\. 되돌리려면 /);
  const once = b.read().config;
  assert.ok(once.includes(`"${home}/.local/spring-boot-ls/`), once);
  assert.equal(go(), "이 명령 전에 이미 [servers.java] 가 있어 바꾸지 않음");
  assert.equal(b.read().config, once);
  rmSync(file); mkdirSync(file);
  assert.match(go(), /^두 절을 쓰지 못함/);
});

test("스킬이 깐 vtsls 로 바꾸고, 없던 bash 서버를 더한다", (t) => {
  if (!needPython(t, python)) return;
  const b = bridge("servers");
  assert.equal(b.run().status, 0);
  const { config } = b.read();
  assert.ok(config.includes(`command = "vtsls${EXT}"`), config);
  assert.ok(!config.includes("typescript-language-server"));
  assert.ok(config.includes(`[servers.bash]\ncommand = "bash-language-server${EXT}"\nargs = ["start"]\nfile_extensions = ["sh", "bash"]\nlanguage_id = "shellscript"\n`), config);
});

test("6절이 적은 jdtls 는 Windows 에서 뜨는 이름(jdtls.bat)이 되고, 다른 OS 에서는 그대로다", (t) => {
  if (!needPython(t, python)) return;
  const b = bridge("java", { config: `${CONFIG}\n[servers.java]\ncommand = "jdtls"\nargs = []\n` });
  assert.equal(b.run().status, 0);
  const once = b.read();
  assert.ok(once.config.includes(`[servers.java]\ncommand = "jdtls${WIN ? ".bat" : ""}"\n`), once.config);
  assert.equal(b.run().status, 0);
  assert.deepEqual(b.read(), once);
});

test("jdtls 와 Spring 서버는 Java 21 로 뜨는 판을 고정해 받고, 끝나지 않는 jdtls --version 을 부르지 않는다", () => {
  assert.match(SKILL, /jdtls\/milestones\/1\.61\.0\/jdt-language-server-1\.61\.0-\d+\.tar\.gz/);
  assert.match(SKILL, /extension\/vscode-spring-boot\/2\.5\.0\/assetbyname/);
  assert.doesNotMatch(SKILL, /vscode-spring-boot\/latest/);
  assert.doesNotMatch(SKILL, /snapshots\/jdt-language-server-latest/);
  assert.doesNotMatch(SKILL, /^\s*jdtls(\.bat)? --version/m);
});

test("Spring JAR 자리를 깔린 JAR 의 실제 자리로 바꾼다", (t) => {
  if (!needPython(t, python)) return;
  const wrong = "/c/Users/a b/.local/spring-boot-ls/extension/jars/spring-boot-language-server.jar"; // 옛 자리, Git Bash 의 $HOME 을 그대로 적은 꼴
  const b = bridge("spring-jar", { config: `${CONFIG}\n[servers.spring-boot-properties]\ncommand = "java"\nargs = ["-jar", "${wrong}"]\n` });
  assert.equal(b.run().status, 0);
  assert.ok(b.read().config.includes(`"${wrong}"`), "깔린 JAR 가 없으면 그대로 둔다");
  const real = join(root, "spring-jar", ".local", "spring-boot-ls", "extension", "language-server");
  mkdirSync(real, { recursive: true });
  writeFileSync(join(real, "spring-boot-language-server.jar"), "");
  assert.equal(b.run().status, 0);
  const once = b.read();
  assert.ok(once.config.includes(`args = ["-jar", "${join(real, "spring-boot-language-server.jar").replaceAll("\\", "/")}"]\n`), once.config);
  assert.equal(b.run().status, 0);
  assert.deepEqual(b.read(), once);
});

test("typescript-language-server 가 이미 있거나 bash 서버가 이미 적혀 있으면 그대로 둔다", (t) => {
  if (!needPython(t, python)) return;
  const config = `${CONFIG}\n[servers.bash]\ncommand = "my-bash"\n`;
  const b = bridge("kept", { config, servers: ["vtsls", "typescript-language-server"] });
  assert.equal(b.run().status, 0);
  assert.equal(b.read().config, config);
});

test("브리지 코드가 바뀌어 고칠 자리가 없거나 둘이면 실패로 끝나고 파일을 바꾸지 않는다", (t) => {
  if (!needPython(t, python)) return;
  for (const [name, client] of [["moved", "capabilities = build()\n"], ["twice", CLIENT + CLIENT]]) {
    const b = bridge(name, { client });
    const r = b.run();
    assert.equal(r.status, 1, name);
    assert.match(r.stdout + r.stderr, /spring: NOT FIXED/);
    assert.equal(b.read().client, client);
  }
});

// Claude Code 가 Windows 에서 쓰는 Git for Windows 의 bash (System32\bash.exe 는 WSL)
const BASH = WIN ? [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]].filter(Boolean).map((d) => join(d, "Git", "bin", "bash.exe")).find(existsSync) : "bash";
// 원본의 자리: scripts/lsp_smoke_test.py 는 PYTHONPATH 의 codex_lsp_bridge 를 불러 --config 를 읽고 --file 을 연다. 파일 글이 곧 출력
const SMOKE = `import argparse, os
import codex_lsp_bridge
a = argparse.ArgumentParser()
for k in ("--config", "--file"): a.add_argument(k, required=True)
a.add_argument("--timeout", type=float)
o = a.parse_args()
open(o.config, encoding="utf-8").read()
print("language_id=x\\nhover: ok null\\n" + open(o.file, encoding="utf-8").read().replace("CWD", os.path.basename(os.getcwd())))
`;
const BRIDGED = `[servers.python]
command = "basedpyright-langserver"
file_extensions = ["py"]

[servers.typescript]
command = "vtsls${EXT}"
file_extensions = ["ts", "tsx"]

[servers.spring-boot-properties]
command = "java"
args = ["-jar", "/없는 곳/spring-boot-language-server.jar"]
file_extensions = ["yml"]

[servers.bash]
command = "bash-language-server${EXT}"
file_extensions = ["sh", "bash"]
`;
const py311 = findPython("import sys; sys.exit(sys.version_info < (3, 11))", "3.11 이상");
const CHECK = fileURLToPath(new URL("scripts/bridge-check.py", import.meta.url));

/** 검증 절의 브리지 확인. servers 는 깔린 실행 파일, files 는 확인용 파일의 이름과 가짜 브리지가 낼 글 */
function checkBridge(name, { servers, files = {}, installed = true, run }) {
  const home = join(root, name), src = join(home, ".local", "src", "lsp-mcp"), work = join(home, "한글 폴더");
  bridge(name, { config: BRIDGED, servers });
  for (const d of [join(src, "scripts"), work]) mkdirSync(d, { recursive: true });
  if (installed) writeFileSync(join(src, "scripts", "lsp_smoke_test.py"), SMOKE);
  writeFileSync(join(src, "src", "codex_lsp_bridge", "__init__.py"), "");
  for (const [f, text] of Object.entries(files)) if (text !== null) writeFileSync(join(work, f), text);
  const exe = spawnSync(py311.bin, ["-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).stdout.trim();
  const env = { ...process.env, HOME: home, USERPROFILE: home, PATH: [join(home, "bin"), ...(WIN ? [join(process.env.SystemRoot, "System32")] : [])].join(delimiter) };
  const paths = Object.keys(files).map((f) => join(work, f));
  const r = run ? run({ home, exe, env, paths }) : spawnSync(exe, ["-B", CHECK, ...paths], { cwd: home, encoding: "utf8", env });
  const lines = r.stdout.split(/\r?\n/).filter(Boolean), said = lines.map((l) => l.replace("답에 그대로 옮길 줄: ", ""));
  assert.ok(lines.length && lines.every((l) => l.startsWith("답에 그대로 옮길 줄: ")), r.stdout + r.stderr);
  return { status: r.status, said, home, work };
}
const OK = "document_symbols: ok list(len=1)\n";
const RUFF = "ruff 는 lsp_bridge 에 연결되지 않음. 바이너리만 있고 브리지 설정의 어느 서버도 부르지 않음";
const RUFF_ONLY = (by) => `ruff 는 lsp_bridge 에 연결되지 않아 .py 는 브리지로 쓰지 못함. 브리지는 .py 에 basedpyright 를 부르는데 깔려 있지 않음. 원하면 사용자가 칠 명령: ${by} install basedpyright`;
const ABSENT = "서버가 없어 lsp_bridge 에 연결되지 않음: ";

// 216ml: ruff 와 bash 만 깐 세션이 run.sh 하나만 돌리고 "두 서버를 연결하는 브리지" 라고 알림
test("브리지 확인: ruff 와 bash 만 깔면 답한 것은 bash 뿐이고, ruff 와 .py 는 연결되지 않음으로 나옴", (t) => {
  if (!needPython(t, py311)) return;
  const servers = ["ruff", "bash-language-server"];
  const one = checkBridge("bridge-ruff", { servers, files: { "run.sh": OK } });
  const rest = [`${ABSENT}python(basedpyright-langserver), typescript(vtsls${EXT}), spring-boot-properties(java)`, RUFF_ONLY("pipx")];
  assert.deepEqual([one.status, one.said], [0, ["lsp_bridge bash(.sh .bash): 브리지로 답함. run.sh 에서 document_symbols: ok list(len=1)", ...rest]]);
  // .py 를 함께 주면 브리지를 돌리지 않고 실패로 끝남
  const both = checkBridge("bridge-ruff-py", { servers, files: { "app.py": OK, "run.sh": OK } });
  assert.deepEqual([both.status, both.said], [1, one.said]);
  // 263mx: 고르지 않은 basedpyright 를 빠진 것으로 보고 깔았다. 칠 명령은 그 PC 에 있는 도구의 것
  assert.equal(checkBridge("bridge-ruff-uv", { servers: [...servers, "uv"] }).said.at(-1), RUFF_ONLY("uv tool"));
  assert.equal(checkBridge("bridge-ruff-both", { servers: [...servers, "basedpyright-langserver"] }).said.at(-1), RUFF);
});

test("브리지 확인: 돌리지 않은 종류는 확인 안 함이고, 파일을 주지 않으면 성공이 아님", (t) => {
  if (!needPython(t, py311)) return;
  const r = checkBridge("bridge-none", { servers: ["basedpyright-langserver", "bash-language-server", "java"] });
  assert.deepEqual([r.status, r.said], [1, [
    "lsp_bridge python(.py): 확인 안 함. basedpyright-langserver 는 있으나 이 종류의 파일로 돌리지 않음",
    `lsp_bridge bash(.sh .bash): 확인 안 함. bash-language-server${EXT} 는 있으나 이 종류의 파일로 돌리지 않음`,
    `${ABSENT}typescript(vtsls${EXT}), spring-boot-properties(spring-boot-language-server.jar)`,
  ]]);
});

test("브리지 확인: 오류로 답하거나, 답이 없거나, 맡은 서버나 파일이 없으면 답한 것으로 세지 않음", (t) => {
  if (!needPython(t, py311)) return;
  const files = { "app.py": "document_symbols: error LSPError: 못 함\n", "a.TSX": "LSPError: 죽음 cwd=CWD\n", "run.sh": OK, "a.rs": OK, "없음.sh": null };
  const r = checkBridge("bridge-bad", { servers: ["basedpyright-langserver", "vtsls", "bash-language-server"], files });
  assert.equal(r.status, 1);
  assert.deepEqual(r.said.slice(0, 4), [
    "lsp_bridge python(.py): 브리지로 답하지 않음. app.py 에서 document_symbols: error LSPError: 못 함",
    "lsp_bridge typescript(.ts .tsx): 브리지로 답하지 않음. a.TSX 에서 LSPError: 죽음 cwd=한글 폴더",
    "lsp_bridge bash(.sh .bash): 브리지로 답함. run.sh 에서 document_symbols: ok list(len=1)",
    "a.rs: 이 파일 종류를 맡은 서버가 브리지 설정에 없어 lsp_bridge 에 연결되지 않음",
  ]);
  assert.match(r.said[4], /없음\.sh: 파일이 없어 재지 못함$/);
});

test("브리지 확인: 브리지가 없으면 확인 안 함과 종료 2", (t) => {
  if (!needPython(t, py311)) return;
  const r = checkBridge("bridge-gone", { servers: ["ruff"], files: { "run.sh": OK }, installed: false });
  assert.equal(r.status, 2);
  assert.match(r.said.join("\n"), /^브리지 연결은 확인 안 함\. .*에 브리지가 없음$/);
});

test("검증 절의 브리지 확인 블록이 적힌 그대로 돎", { skip: BASH ? false : "Git Bash 가 없음" }, (t) => {
  if (!needPython(t, py311)) return;
  const blocks = [...SKILL.matchAll(/```bash\n([\s\S]*?)\n```/g)].map((m) => m[1]).filter((b) => b.includes("bridge-check.py"));
  assert.equal(blocks.length, 1, "브리지 확인 블록이 하나 있어야 함");
  const slash = (p) => p.replaceAll("\\", "/");
  const r = checkBridge("bridge-doc", { servers: ["bash-language-server"], files: { "run.sh": OK }, run: ({ home, exe, env, paths }) => {
    writeFileSync(join(home, "bin", "python3.12"), `#!/bin/sh\nexec "${slash(exe)}" "$@"\n`, { mode: 0o755 });
    const block = blocks[0].replace("<S>/scripts/bridge-check.py", slash(CHECK)).replace("<절대 경로의 파일들>", paths.map((p) => `"${slash(p)}"`).join(" "));
    return spawnSync(BASH, ["-c", `PATH="$HOME/bin:$PATH"\n${block}\n`], { cwd: home, encoding: "utf8", env: { ...env, HOME: slash(home), PATH: process.env.PATH } });
  } });
  assert.equal(r.status, 0);
  assert.equal(r.said[0], "lsp_bridge bash(.sh .bash): 브리지로 답함. run.sh 에서 document_symbols: ok list(len=1)");
});

// 7절의 Codex 설정 블록(heredoc 안쪽)
function registerScript() {
  const found = [...SKILL.matchAll(/<< 'PY'[^\n]*\n([\s\S]*?)\nPY\n/g)].map((m) => m[1]).filter((b) => b.includes("[mcp_servers.lsp_bridge]"));
  assert.equal(found.length, 1, "브리지 등록 블록이 하나 있어야 함");
  return found[0];
}
const registered = (home, exe) => `[mcp_servers.lsp_bridge]
command = "${home}/.local/bin/codex-lsp-bridge${exe}"
args = ["serve", "--transport", "stdio", "--config", "${home}/.local/src/lsp-mcp/config/default.toml"]
startup_timeout_sec = 300
`;

// CODEX_HOME 을 쓰는 사용자의 Codex 는 ~/.codex 를 읽지 않는다
test("브리지 등록은 CODEX_HOME 이 있으면 그 폴더의, 없으면 ~/.codex 의 config.toml 만 고치고 그 경로를 찍는다", (t) => {
  if (!needPython(t, python)) return;
  const kept = '[mcp_servers.other]\ncommand = "x"\n';
  for (const [name, set] of [["codex-home", true], ["codex-default", false]]) {
    const home = join(root, name), std = join(home, ".codex"), codex = set ? join(home, "코덱스 홈") : std;
    mkdirSync(codex, { recursive: true });
    writeFileSync(join(codex, "config.toml"), kept);
    const env = { ...process.env, HOME: home, USERPROFILE: home, PYTHONIOENCODING: "utf-8", CODEX_HOME: codex };
    if (!set) delete env.CODEX_HOME;
    for (let i = 0; i < 2; i += 1) {
      const r = spawnSync(pyBin, ["-"], { cwd: home, input: registerScript(), encoding: "utf8", env });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stdout.trimEnd(), `답에 그대로 옮길 줄: patched: ${join(codex, "config.toml")}: ${i ? "이 명령 전에 이미 같은 [mcp_servers.lsp_bridge] 가 있어 바꾸지 않음" : "이번에 [mcp_servers.lsp_bridge] 를 더함. 되돌리려면 그 절을 지움"}`);
      const text = readFileSync(join(codex, "config.toml"), "utf8").replace(/\r\n/g, "\n");
      assert.equal(text, `${kept}\n${registered(home.replaceAll("\\", "/"), WIN ? ".exe" : "")}`, `${i + 1}번째`);
    }
    if (set) assert.equal(existsSync(std), false, "기본 폴더를 만들지 않음");
  }
});

// TOML 의 "..." 와 re.sub 의 치환 글은 둘 다 \U 를 읽지 못한다. Windows 의 홈을 흉내 내 다른 OS 에서도 본다
test("브리지 등록은 Windows 의 홈(C:\\Users\\...)에서도 슬래시 경로와 .exe 를 쓰고, 두 번 돌려도 같다", (t) => {
  if (!needPython(t, python)) return;
  const nt = 'os.name == "nt"', script = registerScript();
  assert.equal(script.split(nt).length, 2, "OS 를 정하는 자리가 하나 있어야 함");
  const input = `import pathlib\npathlib.Path.home = classmethod(lambda c: pathlib.PureWindowsPath(r"C:\\Users\\a b"))\n${script.replace(nt, "True")}`;
  const codex = join(root, "codex-win"), file = join(codex, "config.toml");
  mkdirSync(codex);
  writeFileSync(file, '[mcp_servers.lsp_bridge]\ncommand = "old"\n\n[mcp_servers.other]\ncommand = "x"\n');
  for (let i = 0; i < 2; i += 1) {
    const r = spawnSync(pyBin, ["-"], { cwd: root, input, encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8", CODEX_HOME: codex } });
    assert.equal(r.status, 0, r.stderr);
    if (!i) assert.match(r.stdout, /전부터 있던 \[mcp_servers\.lsp_bridge\] 를 새 값으로 바꿈/);
    assert.equal(readFileSync(file, "utf8").replace(/\r\n/g, "\n"), `${registered("C:/Users/a b", ".exe")}\n[mcp_servers.other]\ncommand = "x"\n`, `${i + 1}번째`);
  }
});

// 0절의 감지. 언어의 표시 파일이 하나만 있어도 찾아야 한다
const LANGS = {
  ts: ["tsconfig.json", "package.json"], py: ["pyproject.toml", "setup.py", "main.py"], bash: ["run.sh"],
  java: ["pom.xml", "build.gradle", "build.gradle.kts"], spring: ["src/main/resources/application.yml", "src/main/resources/application.properties"],
};
function checkLangs(kind, run) {
  const dir = (files) => {
    const d = mkdtempSync(join(root, `lang-${kind}-`));
    for (const f of files) { mkdirSync(join(d, f, ".."), { recursive: true }); writeFileSync(join(d, f), ""); }
    return d;
  };
  const langs = (files) => {
    const r = run(dir(files));
    assert.equal(r.error, undefined);
    assert.equal(r.stderr, "", files.join(", "));
    return [...r.stdout.matchAll(/^lang: (\w+)\r?$/gm)].map((m) => m[1]);
  };
  for (const [lang, files] of Object.entries(LANGS)) for (const f of files) assert.deepEqual(langs([f]), [lang], `${f} 하나`);
  assert.deepEqual(langs(Object.values(LANGS).flat()), Object.keys(LANGS), "모두 있음");
  assert.deepEqual(langs(["README.md", "sub/main.py", "sub/pom.xml"]), [], "하위 폴더의 파일은 세지 않음");
}

const PWSH = WIN ? join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe") : (process.env.PATH ?? "").split(delimiter).map((d) => join(d, "pwsh")).find(existsSync);
// 263r: 모델이 감지 블록을 줄여 돌려, 보지 않은 jdtls 를 없다고 하고 Codex 브리지를 할지 물었다. 블록 대신 스크립트를 부름
const DETECT = ["sh", "ps1"].map((ext) => fileURLToPath(new URL(`scripts/detect.${ext}`, import.meta.url)));
/** 가짜 도구만 있는 PATH 와 임시 홈에서 감지를 돌림. tools 는 이름마다 낼 글 */
function detector(t, kind, tools) {
  const ps = pwshEnv(), bin = join(ps.home, "bin");
  t.after(() => rmSync(ps.home, { recursive: true, force: true }));
  mkdirSync(bin);
  for (const [name, said] of Object.entries(tools)) writeFileSync(join(bin, name + (WIN ? ".cmd" : "")), WIN ? `@echo noise 1>&2\r\n@echo ${said}\r\n` : `#!/bin/sh\necho noise >&2\necho '${said}'\n`, { mode: 0o755 });
  const sys = WIN ? [join(process.env.SystemRoot, "System32"), join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0")] : [];
  if (!WIN) for (const c of ["uname", "find", "head", "dirname"]) symlinkSync((process.env.PATH ?? "").split(delimiter).map((d) => join(d, c)).find(existsSync), join(bin, c));
  const [sh, ps1] = DETECT, [cmd, args] = kind === "ps1" ? [PWSH, ["-NoProfile", "-NonInteractive", ...(WIN ? ["-ExecutionPolicy", "Bypass"] : []), "-File", ps1]] : [WIN ? BASH : "/bin/bash", [sh.replaceAll("\\", "/")]];
  return { home: ps.home, go: (cwd) => spawnSync(cmd, args, { cwd, encoding: "utf8", env: { ...ps.env, HOME: ps.home, USERPROFILE: ps.home, PATH: [bin, ...sys].join(delimiter) } }) };
}
const SKIPS = { sh: BASH ? false : "Git Bash 가 없음", ps1: PWSH ? false : "PowerShell 이 없음(Windows 박스에서 돎)" };
for (const [kind, skip] of Object.entries(SKIPS)) {
  test(`감지(${kind}): 표시 파일이 하나만 있어도 그 언어를 찾는다`, { skip }, (t) => checkLangs(kind, detector(t, kind, {}).go));

  test(`감지(${kind}): 있는 것과 없는 것을 빠짐없이 내고, 런타임에 맞는 할 일을 냄`, { skip }, (t) => {
    const says = (tools, before = () => {}) => { const d = detector(t, kind, tools); before(d.home); const r = d.go(d.home); assert.equal(r.status, 0, r.stderr); return r.stdout.trim().split(/\r?\n/); };
    const both = says({ claude: "", codex: "", npm: "11.0.1", ruff: "", jdtls: "" }, (home) => { const d = join(home, ".local", "spring-boot-ls", "language-server"); mkdirSync(d, { recursive: true }); writeFileSync(join(d, "spring-boot-language-server.jar"), ""); });
    for (const line of ["runtime: claude(OMC)", "runtime: codex(OMX)", "npm=11.0.1", "pipx 없음. ruff, basedpyright, 브리지를 깔 때만 먼저 setup-python", "java 없음. jdtls, Spring Boot LS 를 깔 때만 먼저 setup-java"]) assert.ok(both.includes(line), line + "\n" + both.join("\n"));
    assert.deepEqual(both.slice(-3), [
      "답에 그대로 옮길 줄: 설치 전에 PATH 에 있던 것: ruff, jdtls, Spring Boot LS. PATH 에 없던 것: vtsls, bash-language-server, basedpyright-langserver, codex-lsp-bridge(Spring Boot LS 는 ~/.local/spring-boot-ls 를 봄)",
      "할 일: 1~5절(2절에서 고른 서버와 거기 필요한 것만), 6절과 7-Codex(브리지를 깔고 등록), 7-Claude, 검증까지 이 차례로 모두",
      "브리지도 이 스킬의 일이라 할지 답에서 묻지 않고 함(도구의 승인 창은 그대로 따름). 사용자가 브리지를 빼라고 직접 말했을 때만 뺌"]);
    assert.equal(says({ claude: "" }).at(-1), "할 일: 1~5절(2절에서 고른 서버와 거기 필요한 것만), 7-Claude, 검증까지 이 차례로 모두");
    assert.equal(says({ codex: "" }).at(-2), "할 일: 1~5절(2절에서 고른 서버와 거기 필요한 것만), 6절과 7-Codex(브리지를 깔고 등록), 검증까지 이 차례로 모두");
    assert.match(says({}).at(-1), /^할 일: claude 와 codex 를 PATH 에서 찾지 못함\./);
  });
}

test("0절은 감지를 스크립트 한 줄로만 부르고, 두 스크립트가 보는 서버가 같음", () => {
  const part = SKILL.slice(SKILL.indexOf("## 0. 감지"), SKILL.indexOf("### 네트워크 확인"));
  assert.deepEqual([...part.matchAll(/```\w+\n([\s\S]*?)\n```/g)].map((m) => m[1]), ['bash "<S>/scripts/detect.sh"', '[Console]::OutputEncoding = [Text.Encoding]::UTF8; powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<S>/scripts/detect.ps1"']);
  const [sh, ps1] = DETECT.map((f) => readFileSync(f, "utf8"));
  assert.ok(ps1.startsWith("\ufeff"), "PowerShell 5.1 은 BOM 이 없으면 한글을 깨뜨림");
  assert.deepEqual([...(/^foreach \(\$c in (.*?)\) \{/m.exec(ps1)[1]).matchAll(/'([\w-]+)'/g)].map((m) => m[1]), /^for c in (.*?);/m.exec(sh)[1].split(" "));
});

// 5절의 jdtls 블록을 임시 홈에서 가짜 curl, sha256sum, mv 로 돌린다. 내려받지 않는다
function jdtls(name, { before = () => {}, download = true, failNew = false } = {}) {
  const dir = join(root, name), home = join(dir, "home"), bin = join(dir, "bin"), src = join(dir, "src"), at = join(home, ".local", "jdtls");
  for (const d of [join(home, ".local"), bin, join(src, "bin")]) mkdirSync(d, { recursive: true });
  const tool = (file, body) => writeFileSync(join(bin, file), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  writeFileSync(join(src, "bin", "jdtls"), "새 판");
  assert.equal(spawnSync("tar", ["-czf", join(dir, "j.tgz"), "-C", src, "bin"]).status, 0);
  const blocks = [...SKILL.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]), block = blocks.find((b) => b.includes("jdtls.tar.gz")), swap = blocks.find((b) => b.includes("mv new "));
  tool("curl", download ? `while [ "$1" != -o ]; do shift; done; cp '${join(dir, "j.tgz")}' "$2"` : "exit 22");
  tool("sha256sum", `echo ${/grep -q ([0-9a-f]{64})/.exec(block)[1]}`);
  if (failNew) tool("mv", 'case "$1" in new) echo "mv: 못 옮김" >&2; exit 1;; esac; exec /bin/mv "$@"');
  before(at);
  const bash = (script) => spawnSync("bash", ["-c", script], { encoding: "utf8", env: { ...process.env, HOME: home, PATH: `${bin}${delimiter}${process.env.PATH}` } }).stdout;
  const got = bash(block), made = /임시 폴더: (.+)/.exec(got)[1], file = join(at, "bin", "jdtls");
  // 받지 못했어도 둘째 블록까지 돌린 경우를 함께 봄. 두 번 돌려도 자리가 그대로여야 함
  const out = got + bash(swap.replace("<찍힌 경로>", made)); bash(swap.replace("<찍힌 경로>", made));
  return { failed: out.includes("✗ jdtls 를 깔지 못함"), now: existsSync(file) ? readFileSync(file, "utf8") : null, left: readdirSync(made).sort(), made };
}
const old = (at) => { mkdirSync(join(at, "bin"), { recursive: true }); writeFileSync(join(at, "bin", "jdtls"), "옛 판"); };
const POSIX = { skip: WIN && "POSIX 셸의 블록(Linux, macOS 에서 돎)" };

test("jdtls: 처음 깔 때와 옛 판을 바꿀 때 새 판이 자리에 있고, 옛 판은 임시 폴더에 남음", POSIX, () => {
  const first = jdtls("jd-first");
  assert.deepEqual([first.failed, first.now, first.left], [false, "새 판", ["jdtls.tar.gz"]]);
  const swap = jdtls("jd-swap", { before: old });
  assert.deepEqual([swap.failed, swap.now, swap.left], [false, "새 판", ["jdtls.tar.gz", "old"]]);
});

test("jdtls: 받기나 새 판을 옮기기가 실패하면 옛 판이 그 자리에 있고, 지울 임시 폴더에는 없음", POSIX, () => {
  const offline = jdtls("jd-offline", { before: old, download: false });
  assert.deepEqual([offline.failed, offline.now, offline.left], [true, "옛 판", []]);
  const stuck = jdtls("jd-stuck", { before: old, failNew: true });
  assert.deepEqual([stuck.failed, stuck.now, stuck.left], [true, "옛 판", ["jdtls.tar.gz", "new"]]);
});

test("jdtls: 그 자리가 끊긴 링크여도 깔림", POSIX, () => {
  const r = jdtls("jd-link", { before: (at) => symlinkSync(join(root, "없는 곳"), at) });
  assert.deepEqual([r.failed, r.now, r.left], [false, "새 판", ["jdtls.tar.gz", "old"]]);
});

// jdtls 는 파일이 있는지만 보고 끝났는데, Java 가 21 미만이면 아무 말 없이 죽는다. 표준 입력이 닫혀도 끝나지 않는다(실측).
// Windows 의 Claude Code 에서 Git Bash 가 없으면 bash 함수로는 재지 못했다(2026-12-30)
const SERVER_CHECK = ["sh", "ps1"].map((ext) => fileURLToPath(new URL(`scripts/server-check.${ext}`, import.meta.url)));
// 가짜 서버. 띄운 것과 그 자식의 번호를 적어, 끝난 뒤 남았는지 봄
const SERVER = `const fs = require("node:fs"), { spawn } = require("node:child_process");
const [log, mode, ...args] = process.argv.slice(2);
const note = (pid) => fs.appendFileSync(log, pid + "\\n");
note(process.pid);
if (mode === "dead") { console.error("TypeError: 못 뜸\\n\\nNode.js v0"); process.exit(13); }
const child = spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"], { stdio: "ignore" });
note(child.pid);
process.on("SIGTERM", () => {});
setInterval(() => {}, 1000);
let got = "";
process.stdin.on("end", () => { if (mode === "early") process.exit(0); });
process.stdin.on("data", (d) => {
  got += d;
  const m = /^Content-Length: (\\d+)\\r\\n\\r\\n(.*)$/s.exec(got);   // BOM 이 앞에 붙으면 맞지 않음
  if (!m || m[2].length !== Number(m[1])) return;
  const { id, method } = JSON.parse(m[2]);
  if (method !== "initialize" || mode === "mute") return;
  const send = (o) => { const b = JSON.stringify({ jsonrpc: "2.0", ...o }); process.stdout.write("Content-Length: " + Buffer.byteLength(b) + "\\r\\n\\r\\n" + b); };
  if (mode === "error") return send({ id, error: { code: 1, message: "capabilities" } });
  setTimeout(() => { process.stderr.write("x".repeat(200000)); send({ id, result: { args, capabilities: {} } }); }, 500);
});
`;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

function checkServers(t, name, kind, modes, names = []) {
  const dir = join(root, `server-${name}-${kind}`, "빈 칸"), bin = join(dir, "bin"), tmp = join(dir, "tmp"), log = join(dir, "pids"), ps = pwshEnv();
  t.after(() => rmSync(ps.home, { recursive: true, force: true }));
  for (const d of [bin, tmp]) mkdirSync(d, { recursive: true });
  writeFileSync(log, "");
  writeFileSync(join(dir, "server.cjs"), SERVER);
  for (const [s, mode] of Object.entries(modes)) {
    // 진짜 npm 의 .cmd 처럼 자기 폴더(%~dp0)를 기준으로 부름. 한국어 Windows 의 cmd 는 파일에 UTF-8 로 적은 한글 경로를 CP949 로 읽어 깨뜨림
    if (WIN) { writeFileSync(join(bin, `${s}.${s === "jdtls" ? "bat" : "cmd"}`), `@"%FAKE_NODE%" "%~dp0..\\server.cjs" "%~dp0..\\pids" ${mode} %*\r\n`); writeFileSync(join(bin, s), "#!/bin/sh\nexit 9\n"); }   // npm 은 sh 파일도 함께 둠
    else writeFileSync(join(bin, s), `#!/bin/sh\n"${process.execPath}" "${join(dir, "server.cjs")}" "${log}" ${mode} "$@"\n`, { mode: 0o755 });
  }
  const [sh, ps1] = SERVER_CHECK, start = Date.now();
  const sys = WIN ? [join(process.env.SystemRoot, "System32"), join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0"), join(process.env.SystemRoot)] : ["/usr/bin", "/bin"];
  const [cmd, args] = kind === "ps1" ? [PWSH, ["-NoProfile", "-NonInteractive", ...(WIN ? ["-ExecutionPolicy", "Bypass"] : []), "-File", ps1]] : [BASH, [...(WIN ? [] : ["--noprofile", "--norc"]), sh.replaceAll("\\", "/")]];
  const r = spawnSync(cmd, [...args, ...names], { cwd: dir, encoding: "utf8", timeout: 120_000, env: { ...ps.env, PATH: [bin, ...sys].join(delimiter), TMPDIR: tmp, TEMP: tmp, TMP: tmp, LSP_CHECK_LIMIT: "6", FAKE_NODE: process.execPath } });
  assert.equal(r.error, undefined, "끝나지 않음");
  const pids = readFileSync(log, "utf8").split("\n").filter(Boolean).map(Number);
  for (let n = 0; n < 30 && pids.some(alive); n += 1) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);   // 끝낸 직후 OS 가 거두는 동안
  const left = pids.filter(alive);
  for (const pid of left) process.kill(pid, "SIGKILL");
  assert.deepEqual(left, [], "남은 프로세스");
  assert.deepEqual(readdirSync(tmp).filter((f) => /^(?:tmp\.|banker-lsp-)/.test(f)), [], "남은 임시 폴더");
  return { status: r.status, said: r.stdout.split(/\r?\n/).filter(Boolean), started: pids.length, took: Date.now() - start, err: r.stderr };
}
const SERVER_KINDS = [["sh", BASH ? false : "Git Bash 가 없음"], ["ps1", PWSH ? false : "PowerShell 이 없음(Windows 박스에서 돎)"]];

for (const [kind, skip] of SERVER_KINDS) {
  test(`서버 확인(${kind}): 깔린 것만 띄워 initialize 의 답을 받고, 답한 뒤에도 끝나지 않는 서버와 그 자식을 남기지 않음`, { skip }, (t) => {
    const r = checkServers(t, "ok", kind, { vtsls: "early", ruff: "ok", jdtls: "ok" });
    assert.equal(r.status, 0, r.said.join("\n") + r.err);
    assert.deepEqual(r.said.map((l) => l.replace(/\(.*[\\/]bin[\\/].*\)$/, "(자리)")), [
      "✓ vtsls: initialize 에 답함(자리)", "✓ ruff: initialize 에 답함(자리)", "✓ jdtls: initialize 에 답함(자리)",
      "PATH 에 없어 보지 않음: bash-language-server basedpyright-langserver"]);
    assert.equal(r.started, 6);
  });

  test(`서버 확인(${kind}): 죽은 서버, 답하지 않는 서버, 오류로 답한 서버는 까닭과 함께 ✗ 이고 제한 시간에 끝냄`, { skip }, (t) => {
    const r = checkServers(t, "bad", kind, { vtsls: "dead", "bash-language-server": "mute", ruff: "error", "basedpyright-langserver": "ok" });
    assert.equal(r.status, 1);
    assert.match(r.said[0], /^✗ vtsls: 답하기 전에 끝남\(종료 13, TypeError: 못 뜸\)\. 자리 /);
    assert.match(r.said[1], /^✗ bash-language-server: 6초 안에 답하지 않아 끝냄\. 자리 /);
    assert.match(r.said[2], /^✓ basedpyright-langserver: /);
    assert.match(r.said[3], /^✗ ruff: 6초 안에 답하지 않아 끝냄\. 자리 /);
    assert.ok(r.took < 60_000, `${r.took}ms`);
  });

  test(`서버 확인(${kind}): 이름을 주면 그것만 보고, 이름을 준 서버가 없거나 본 서버가 없으면 성공이 아님`, { skip }, (t) => {
    const one = checkServers(t, "one", kind, { vtsls: "ok", ruff: "ok" }, ["ruff"]);
    assert.deepEqual([one.status, one.said.length, one.started], [0, 1, 2], one.said.join("\n") + one.err);
    const gone = checkServers(t, "gone", kind, { ruff: "ok" }, ["ruff", "jdtls"]);
    assert.deepEqual([gone.status, gone.said.at(-1)], [1, "PATH 에 없어 보지 않음: jdtls"]);
    assert.equal(checkServers(t, "none", kind, {}).status, 1);
    assert.deepEqual([checkServers(t, "typo", kind, { ruff: "ok" }, ["pyright"])].map((r) => [r.status, r.started]), [[1, 0]]);
  });
}

// 263mx: "ruff 와 bash 서버" 만 말했는데 basedpyright 까지 깔았다. 블록이 언어의 서버를 한꺼번에 깔았음
test("설치 절은 서버마다 줄을 나누고, 이름으로 고른 서버를 언어로 넓히지 않음", () => {
  const block = (head) => /```bash\n([\s\S]*?)```/.exec(SKILL.slice(SKILL.indexOf(head)))[1].trim().split("\n").map((l) => l.replace(/\s+#.*/, ""));
  assert.deepEqual(block("## 3. npm 서버"), ["bash-language-server", "@vtsls/language-server", "vscode-langservers-extracted"].map((p) => `npm install -g ${p}`));
  assert.deepEqual(block("## 4. pipx 서버"), ["pipx install ruff", "pipx install basedpyright"]);
  assert.match(SKILL, /^\| 서버 이름[^\n]*\| 말한 그 서버만\./m);
  assert.doesNotMatch(SKILL, /언어를 고른 것이다/);
});

test("검증 절이 서버 확인을 두 셸의 명령으로 적고, 보는 서버가 스킬이 까는 다섯과 같음", () => {
  const part = SKILL.split("\n## ").find((s) => s.startsWith("검증"));
  assert.match(part, /^bash "<S>\/scripts\/server-check\.sh" <고른 서버들>/m);
  assert.match(part, /```powershell\n\[Console\]::OutputEncoding = \[Text\.Encoding\]::UTF8; powershell\.exe -NoProfile -ExecutionPolicy Bypass -File "<S>\/scripts\/server-check\.ps1" <고른 서버들>\n```/);
  assert.doesNotMatch(SKILL, /lsp_ok/);
  const [sh, ps1] = SERVER_CHECK.map((f) => readFileSync(f, "utf8"));
  const names = ["vtsls", "bash-language-server", "basedpyright-langserver", "ruff", "jdtls"];
  assert.ok(ps1.startsWith("\ufeff"), "PowerShell 5.1 은 BOM 이 없으면 한글을 깨뜨림");
  assert.equal(/^ALL="(.*)"$/m.exec(sh)[1], names.join(" "));
  assert.deepEqual([...ps1.matchAll(/'([\w-]+)' = @\(/g)].map((m) => m[1]), names);
});
