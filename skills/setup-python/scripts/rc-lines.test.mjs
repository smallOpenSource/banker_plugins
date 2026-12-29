// rc-lines.sh 가 설치 앞뒤의 셸 설정 파일을 견줘 더해진 줄만 내고, 있던 줄의 비밀을 내지 않는지 본다. 설치 스크립트는 가짜이고 홈은 임시 폴더다.
// 실행: node --test skills/setup-python/scripts/rc-lines.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { has, hasNot, Kit, lacks, PS, RUNNERS, WIN } from "../../../scripts/test-fixtures/setup-check-kit.mjs";
import { pwshEnv } from "../../../scripts/test-fixtures/pwsh-env.mjs";

const SKILLS = fileURLToPath(new URL("../../", import.meta.url)), LIB = join(SKILLS, "setup-python/scripts/rc-lines.sh");
const read = (...parts) => readFileSync(join(SKILLS, ...parts), "utf8").replace(/\r\n/g, "\n");
const root = mkdtempSync(join(tmpdir(), "banker rc lines-"));
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
const SHELLS = WIN ? [] : ["/bin/bash", "/bin/zsh"];
const SECRET = "export TOKEN=s3cret\n", SAID = "답에 그대로 옮길 줄: ", UNDO = ". 되돌리려면 이 파일에서 이것을 모두 지움";
const UNREAD = "셸 설정 파일: 설치가 더한 줄이 있는지 재지 못함(오류는 이 명령 출력의 앞줄). 바뀐 것이 없다는 뜻이 아님. ~/.profile, ~/.bashrc, ~/.zshrc 등을 직접 봐야 함";
// 진짜 sudo, dnf, python, node 에 닿지 않게, 이 도구들만 든 폴더를 PATH 로 씀
const CORE = join(root, "core");
mkdirSync(CORE);
if (!WIN) for (const n of ["sh", "bash", "awk", "cat", "chmod", "grep", "mkdir", "mktemp", "sed", "tee"]) symlinkSync(["/bin", "/usr/bin"].map((d) => join(d, n)).find(existsSync), join(CORE, n));
let made = 0;
/** 파일들을 둔 새 홈 */
function newHome(files = {}) {
  const home = join(root, `home${++made}`);
  mkdirSync(home);
  for (const [name, text] of Object.entries(files)) { mkdirSync(dirname(join(home, name)), { recursive: true }); writeFileSync(join(home, name), text, { mode: 0o755 }); }
  return home;
}
/** PATH 가 홈의 가짜와 CORE 뿐인 새 셸. 표준 입력을 닫아 bash 가 설정 파일을 읽지 않게 함 */
function run(sh, home, script, env = {}) {
  const r = spawnSync(sh, [...(sh.endsWith("zsh") ? ["-f"] : ["--noprofile", "--norc"]), "-c", script], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { HOME: home, SHELL: sh, TMPDIR: root, PATH: `${home}/bin:${CORE}`, ...env } });
  assert.doesNotMatch(r.stdout + r.stderr, /s3cret/);
  return { ...r, said: r.stdout.split("\n").filter((l) => l.startsWith(SAID)).map((l) => l.slice(SAID.length).replaceAll(home, "~")) };
}
const compare = (sh, files, change, env) => { const home = newHome(files), r = run(sh, home, `. "${LIB}"\nrc_save\n${change}\nrc_added`, env); assert.deepEqual([r.status, r.stderr], [0, ""]); return r.said; };

for (const sh of SHELLS) {
  test(`${sh}: 더해진 줄만 파일마다 한 줄로 내고, 있던 줄과 주석은 내지 않음`, lacks(sh), () => {
    assert.deepEqual(compare(sh, { ".bashrc": SECRET }, ":"), [], "바뀐 것이 없으면 내지 않음");
    assert.deepEqual(compare(sh, { ".bashrc": SECRET, ".profile": "umask 022\n" }, `printf '\\n# Created by \`pipx\`\\nexport PATH="$PATH:/root/.local/bin"\\n' >> ~/.bashrc; printf '. "$HOME/.cargo/env"\\n' | tee -a ~/.profile > ~/.zshenv`), [
      `~/.profile: 이번에 더해진 줄: \`. "$HOME/.cargo/env"\`${UNDO}`,
      `~/.bashrc: 이번에 더해진 줄: \`export PATH="$PATH:/root/.local/bin"\`${UNDO}`,
      `~/.zshenv: 이번에 새로 생긴 파일. 이번에 더해진 줄: \`. "$HOME/.cargo/env"\`${UNDO}`,
    ]);
    // 이미 있던 줄과 같은 줄이 또 더해진 것도 냄
    assert.deepEqual(compare(sh, { ".bashrc": ". x\n" }, "echo '. x' >> ~/.bashrc"), [`~/.bashrc: 이번에 더해진 줄: \`. x\`${UNDO}`]);
    assert.deepEqual(compare(sh, {}, "mkdir -p ~/z ~/.config/fish/conf.d; echo '. a' > ~/z/.zshrc; echo 'source b' > ~/.config/fish/conf.d/rustup.fish", { ZDOTDIR: join(root, `home${made + 1}`, "z") }).map((l) => l.split(":")[0]), ["~/.config/fish/conf.d/rustup.fish", "~/z/.zshrc"]);
  });
  test(`${sh}: 있던 줄이 고쳐졌거나 앞의 것을 저장하지 못했으면 내용을 내지 않음`, lacks(sh), () => {
    assert.deepEqual(compare(sh, { ".bashrc": SECRET.trimEnd() }, "printf '. x\\n' >> ~/.bashrc"), ["~/.bashrc: 이번에 있던 줄 1개가 고쳐지거나 없어지고 1개가 더해짐(비밀이 들 수 있어 내용은 적지 않음)"]);
    assert.deepEqual(run(sh, newHome({ ".bashrc": SECRET }), `. "${LIB}"; rc_added`).said, [UNREAD]);
  });
  // macOS 의 awk 가 견주는 프로그램을 읽지 못해, 더해진 줄이 있는데도 아무 말이 없었다(2026-12-29)
  test(`${sh}: awk 가 실패하면 조용히 넘어가지 않고 재지 못했다고 냄`, lacks(sh), () => {
    const awk = realpathSync(join(CORE, "awk")), add = "echo '. x' >> ~/.bashrc";
    for (const [name, body] of [["늘 실패", "exit 2"], ["견줄 때만 실패", `case "$*" in *@now*) exit 2 ;; esac\nexec ${awk} "$@"`]])
      assert.deepEqual(compare(sh, { ".bashrc": SECRET, "bin/awk": `#!/bin/sh\n${body}\n` }, add), [UNREAD], name);
    assert.deepEqual(compare(sh, { ".bashrc": SECRET }, `${add}; printf '#!/bin/sh\\nexit 2\\n' > ~/awk; chmod +x ~/awk; PATH=~:$PATH`), [UNREAD], "설치 뒤에만 실패");
  });

  // banker 블록은 그 셸의 파일에, 설치 스크립트의 줄은 가짜가 늘 .bashrc 에 더함. zsh 면 두 파일로 나뉨
  const rc = sh.endsWith("zsh") ? "~/.zshrc" : "~/.bashrc", NEW = "이번에 새로 생긴 파일. ";
  const added = (line, block) => (rc === "~/.bashrc" ? [`${rc}: 이번에 더해진 줄: \`${line}\`, ${block}${UNDO}`] : [`~/.bashrc: 이번에 더해진 줄: \`${line}\`${UNDO}`, `${rc}: ${NEW}이번에 더해진 줄: ${block}${UNDO}`]);
  // 실제 세션이 ensurepath 와 설치 스크립트가 더한 줄을 빼고 "마커 사이 줄을 지우면 되돌려진다" 고 보고했다(2026-12-29)
  const FAKES = { "bin/sudo": "#!/bin/sh\nexit 1\n", "bin/uname": "#!/bin/sh\necho Linux\n", ".bashrc": SECRET };
  const curl = (body) => `#!/bin/sh\nwhile [ $# -gt 0 ]; do [ "$1" = -o ] && out=$2; shift; done\n[ -n "$out" ] || { echo '"tag_name": "v9.9.9"'; exit; }\ncat > "$out" <<'END'\n${body}\nEND\n`;
  const block = (skill, heading) => /```bash\n([\s\S]*?)```/.exec(read(skill, "SKILL.md").split(`\n${heading}`)[1])[1].replaceAll("<S>", join(SKILLS, skill));
  test(`${sh}: setup-python 의 공통 설치가 pipx 와 uv 의 설치가 더한 줄을 블록과 함께 냄`, lacks(sh), () => {
    const python = `#!/bin/sh\ncase "$*" in *ensurepath*) echo 'export PATH="$PATH:/h/.local/bin"' >> "$HOME/.profile" ;; esac\n`;
    const home = newHome({ ...FAKES, "bin/python3.11": python, "bin/python3": python, "bin/pipx": "#!/bin/sh\nexit 1\n", "bin/uv": "#!/bin/sh\nexit 1\n", "bin/curl": curl(`echo '. "$HOME/.local/bin/env"' >> "$HOME/.bashrc"`) });
    writeFileSync(join(home, "bin/pipx"), `#!/bin/sh\n[ "$1" = ensurepath ] && exec "$HOME/bin/python3.11" -m pipx ensurepath\nexit 1\n`, { mode: 0o755 });
    assert.deepEqual(run(sh, home, block("setup-python", "## pipx·uv 공통 설치")).said, ["pipx: 못 깖", "uv: 못 깖", `${rc}: 이번에 ~/.local/bin 을 PATH 에 넣는 블록을 더함`,
      `~/.profile: 이번에 새로 생긴 파일. 이번에 더해진 줄: \`export PATH="$PATH:/h/.local/bin"\`${UNDO}`,
      ...added('. "$HOME/.local/bin/env"', "BANKER_PYTHON_BEGIN 줄부터 BANKER_PYTHON_END 줄까지")]);
    // 관리자 권한이 없을 때의 uv 블록. PATH 의 uv 를 지워 받게 함
    const plain = newHome({ ...FAKES, "bin/curl": curl(`mkdir -p "$HOME/.local/bin"; printf '#!/bin/sh\\n' > "$HOME/.local/bin/uv"; chmod +x "$HOME/.local/bin/uv"; echo '. "$HOME/.local/bin/env"' >> "$HOME/.bashrc"`) });
    assert.deepEqual(run(sh, plain, `command() { [ "$2" != uv ] && builtin command "$@"; }\n${block("setup-python", "## sudo 를 쓸 수 없을 때").replace(/^\(cd ~ && uv [^\n]*$/gm, ":")}`).said, [`~/.bashrc: 이번에 더해진 줄: \`. "$HOME/.local/bin/env"\`${UNDO}`]);
  });
  test(`${sh}: setup-node 의 공통 설치가 nvm 의 설치 스크립트가 더한 줄을 블록과 함께 냄`, lacks(sh), () => {
    const add = `mkdir -p "$HOME/.nvm"; echo 'nvm() { :; }' > "$HOME/.nvm/nvm.sh"; printf '\\nexport NVM_DIR="$HOME/.nvm"\\n' >> "$HOME/.bashrc"`;
    const home = newHome({ ...FAKES, "bin/curl": curl(add), "bin/node": "#!/bin/sh\necho v24.0.0\n", "bin/npm": "#!/bin/sh\necho 11.0.0\n" });
    assert.deepEqual(run(sh, home, block("setup-node", "## nvm 공통 설치")).said, [`${rc}: 이번에 nvm 을 읽는 블록을 더함`, ...added('export NVM_DIR="$HOME/.nvm"', "BANKER_NODE_BEGIN 줄부터 BANKER_NODE_END 줄까지")]);
  });
}

// 훅이 답에 넣게 하는 글에도 파일과 줄이 들어감. 비밀이 함께 든 줄은 내지 않음
const LINES = {
  "setup-python": ['export PATH="$PATH:/root/.local/bin"', '. "$HOME/.local/bin/env"', "~/.local/bin 을 PATH 에 넣는", "PYTHON", 'export PATH="$HOME/.local/bin:$PATH"'],
  "setup-node": ['export NVM_DIR="$HOME/.nvm"', '[ -s "$NVM_DIR/nvm.sh" ] && \\. "$NVM_DIR/nvm.sh"  # This loads nvm', "nvm 을 읽는", "NODE", 'export NVM_DIR="$HOME/.nvm"'],
  "setup-java": ['export JAVA_HOME="/opt/jdk"', null, "JAVA_HOME 을 정하는", "JAVA", 'export JAVA_HOME="/opt/jdk"\nexport PATH="$JAVA_HOME/bin:$PATH"'],
  "setup-sandbox": ['. "$HOME/.cargo/env"', null, "cargo 를 PATH 에 넣는"],
};
for (const [skill, [one, two, what, mark, inner]] of Object.entries(LINES)) for (const shell of RUNNERS.filter((r) => r !== "powershell")) test(`${skill}(${shell}): 새 터미널 확인의 글이 설정 파일에 든 줄을 적음`, lacks(shell), () => {
  const kit = new Kit(join(SKILLS, skill, "scripts"), { after: /[\s\S]*/ });
  try {
    const seen = (rc) => kit.check(shell, { fresh: [kit.bin([], {})], rc });
    const out = seen(`export TOKEN=s3cret PATH="$PATH:/x/.local/bin"\n${one}\n${two ?? ""}\n${one}\n${mark ? `### BANKER_${mark}_BEGIN ###\n${inner}\n### BANKER_${mark}_END ###` : ""}`);
    has(out.note, new RegExp(`^${what.replaceAll(".", "\\.")} 셸 설정 파일의 줄: `));
    const line = out.note.find((l) => l.startsWith(what)), rows = [...[one, two].filter(Boolean).map((l) => `\`${l}\``), ...(mark ? [`BANKER_${mark}_BEGIN 줄부터 BANKER_${mark}_END 줄까지`] : [])].join(", ");
    for (const f of [".bash_profile", ".zshrc"]) assert.ok(line.includes(`${join(kit.home, f)}(${rows})`), line);
    assert.match(line, /되돌리려면 이것을 모두 지움$/);
    assert.doesNotMatch(out.text, /s3cret/);
    hasNot(seen("").note, /셸 설정 파일의 줄/);
    const broken = kit.check(shell, { fresh: [kit.bin([], {})], now: [kit.bin(["awk"], { "awk *": { code: 2 } })], rc: one });
    has(broken.note, new RegExp(`^${what.replaceAll(".", "\\.")} 셸 설정 파일의 줄: 재지 못함\\. 없다는 뜻이 아님`));
  } finally { kit.close(); }
});

// Windows 의 설치는 사용자 PATH 를 고친다. 레지스트리 대신 파일을 읽게 바꿔 돌림
const REGISTRY = "[Environment]::GetEnvironmentVariable('Path', 'User')";
test("PowerShell 의 설치 줄은 사용자 PATH 에 이번에 더해진 자리를 냄", { skip: PS ? false : "pwsh 가 없음" }, () => {
  const blocks = [...read("setup-python/SKILL.md").split("\n## pipx·uv 공통 설치")[1].matchAll(/```powershell\n([\s\S]*?)```/g)].map((m) => m[1]).slice(0, 2);
  const rust = /^function Get-UserPath [^\n]*$/m.exec(read("setup-sandbox/scripts/configure.ps1"))[0], cut = /^ {2}\$before = [\s\S]*?^ {2}if \(\$added\)[^\n]*$/m.exec(read("setup-sandbox/scripts/configure.ps1"))[0];
  const cases = [[blocks[0], /^Push-Location[^\n]*$/m], [blocks[1], /^\$D = [\s\S]*?^\} catch [^\n]*$/m], [`function Say([string]$Text) { "답에 그대로 옮길 줄: $Text" }\n${rust}\n${cut}`, /^ {2}Invoke-Timed[^\n]*$/m]];
  const { home, env } = pwshEnv(), file = join(root, "path"), script = join(root, "t.ps1");
  try {
    for (const [text, install] of cases) {
      assert.ok(text.includes(REGISTRY) && install.test(text), text);
      for (const [after, want] of [["C:\\a;C:\\Users\\b\\.local\\bin;C:\\c", "답에 그대로 옮길 줄: 사용자 PATH: 이번에 더해진 자리: C:\\Users\\b\\.local\\bin, C:\\c. 되돌리려면 이 자리를 지움"], ["C:\\a", ""]]) {
        writeFileSync(file, "C:\\a");
        writeFileSync(script, `\ufeff[Console]::OutputEncoding = [Text.Encoding]::UTF8\n${text.replace(install, () => `[IO.File]::WriteAllText('${file}', '${after}')`).replaceAll(REGISTRY, `[IO.File]::ReadAllText('${file}')`)}\n`);
        const r = spawnSync(PS, ["-NoProfile", "-NonInteractive", ...(WIN ? ["-ExecutionPolicy", "Bypass"] : []), "-File", script], { encoding: "utf8", env });
        assert.deepEqual([r.stdout.trim(), r.stderr], [want, ""]);
      }
    }
  } finally { rmSync(home, { recursive: true, force: true }); }
});
