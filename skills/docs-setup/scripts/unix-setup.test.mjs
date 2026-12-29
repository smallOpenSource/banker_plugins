// Run: node --test skills/docs-setup/scripts/unix-setup.test.mjs
// Every program that installs, asks or downloads is a stand-in of this file and PATH holds nothing else, so nothing is
// installed on the PC and nothing leaves it. What works in a new terminal is setup-check.test.mjs.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./unix-setup.sh", import.meta.url));
const SKILL = readFileSync(new URL("../SKILL.md", import.meta.url), "utf8");
const skip = process.platform === "win32" && "Windows 는 windows-setup.mjs 가 함";
const at = (name) => ["/bin", "/usr/bin", "/usr/local/bin"].map((d) => join(d, name)).find((f) => existsSync(f));
const REAL = ["bash", "sh", "cat", "chmod", "date", "dirname", "env", "find", "grep", "head", "mkdir", "mktemp", "mv", "rm", "sed", "sleep", "tail", "tr"];

// A python that knows whether the two libraries were installed; a venv made by it holds the same python.
const PYTHON = `case "$*" in
  *"-m venv "*) mkdir -p "$3/bin"; cp "$0" "$3/bin/python"; exit 0 ;;
  *"-m pip install"*python-pptx*) [ -z "$PIP_FAIL" ] || { echo "ERROR: No matching distribution found for pymupdf"; echo "[notice] more"; exit 1; }; touch "$ROOT/libs"; exit 0 ;;
  *"import sys, pptx"*) [ -f "$ROOT/libs" ] || exit 1; echo "python-pptx 1.0.2, pymupdf 1.26.5, Python 3.11.9" ;;
  *--version*) echo "Python 3.11.9" ;;
esac`;
const JAVA = `[ -f "$ROOT/java" ] || { echo "The operation couldn't be completed. Unable to locate a Java Runtime." >&2; exit 1; }
case "$*" in *plantuml.jar*) [ -f "$HOME/bin/plantuml.jar" ] || exit 1; echo "PlantUML version 1.2026.10" ;; *) echo 'openjdk version "26.0.2.1"' >&2 ;; esac`;
const CURL = `case "$*" in *-sSI*) exit \${FAKE_NET:-0} ;; esac
while [ $# -gt 1 ]; do [ "$1" = -o ] && echo jar > "$2"; shift; done`;
// The first line comes on every Intel Mac, with or without a bottle.
const BREW = `echo "Existing bottles may still work, but updated formulae may build from source." >&2
case "$*" in
  "install --dry-run graphviz") [ -z "$SOURCE" ] || printf '%s\\n' '==> 2 homebrew/core formulae that would build from source' graphviz cairo ;;
  "install graphviz") cp "$ROOT/dot" "$ROOT/tools/dot" ;;
  "install --cask temurin") touch "$ROOT/java" ;;
  "install openjdk") [ -z "$BREW_FAIL" ] || { printf '%s\\n' 'openjdk: The arm64 architecture is required for this software.' 'Error: Unsatisfied requirements failed this build.' '' 'https://github.com/orgs/Homebrew/discussions' >&2; exit 1; }; touch "$ROOT/java" ;;
esac`;
const APT = `case "$*" in *python3-venv*) cp "$ROOT/python" "$ROOT/tools/python3" ;; *ca-certificates*) cp "$ROOT/curl" "$ROOT/tools/curl" ;; *default-jre*) touch "$ROOT/java" ;; *graphviz*) cp "$ROOT/dot" "$ROOT/tools/dot" ;; esac`;
const DNF = `case "$*" in *java*) touch "$ROOT/java" ;; *graphviz*) cp "$ROOT/dot" "$ROOT/tools/dot" ;; *python3.11*) cp "$ROOT/python" "$ROOT/tools/python3.11" ;; esac`;

/** 가짜 프로그램만 있는 PC. fakes 는 그 가운데 있는 것, 값이 null 이면 없음 */
function pc(t, { os = "Linux", arch = "x86_64", uid = 0, sudo = false, shell = "bash", apt = false, ...fakes } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "banker-unix-"))), home = join(root, "home"), tools = join(root, "tools"), log = join(root, "log");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const d of [home, tools]) mkdirSync(d);
  const put = (file, body) => { writeFileSync(file, `#!/bin/bash\nROOT="${root}"\nPATH="$PATH:/usr/bin:/bin"\n${body}\n`); chmodSync(file, 0o755); };
  for (const name of REAL) symlinkSync(at(name), join(tools, name));
  put(join(root, "python"), PYTHON);
  put(join(root, "curl"), CURL);
  put(join(root, "dot"), "echo 'dot - graphviz version 12.2.1' >&2");
  const logged = (name, body) => `echo "${name} $*" >> "${log}"\n${body}`;
  const all = { uname: `[ "$1" = -m ] && echo ${arch} || echo ${os}`, id: `[ "$1" = -un ] && echo me || echo ${uid}`, python3: PYTHON, java: JAVA, curl: CURL,
    sudo: logged("sudo", sudo ? 'while [ "${1#-}" != "$1" ]; do shift; done; [ "$1" = true ] || exec "$@"' : "echo 'sudo: a password is required' >&2; exit 1"),
    ...(apt ? { "apt-get": logged("apt-get", APT) } : os === "Linux" ? { dnf: logged("dnf", DNF) } : { brew: logged("brew", BREW) }), ...fakes };
  for (const [name, body] of Object.entries(all)) if (body !== null) put(join(tools, name), body);
  writeFileSync(join(home, ".bash_profile"), "# mine\n");
  const notes = join(home, ".cache/banker/docs-setup.md");
  return { root, home, notes, run: (env = {}, args = []) => {
    if (existsSync(log)) rmSync(log);
    const r = spawnSync("/bin/bash", [SCRIPT, ...args], { encoding: "utf8", cwd: root, env: { HOME: home, PATH: tools, SHELL: at(shell), ...env } });
    const [shown, rest = ""] = r.stdout.split("한 일(확인 글에 함께 나옴):\n"), [lines, next = ""] = rest.split("[지금 할 일] ");
    if (r.status !== 2) assert.ok(next.endsWith(`: bash "${join(SCRIPT, "..", "setup-check.sh")}"\n`), r.stdout + r.stderr);
    return { code: r.status, shown, lines: lines.trimEnd().split("\n"), err: r.stderr, did: existsSync(log) ? readFileSync(log, "utf8") : "" };
  } };
}
const has = (r, line) => assert.ok(r.lines.includes(line), `없는 줄: ${line}\n${r.lines.join("\n")}\n${r.err}`);

test("Intel Mac: 처음부터 temurin 만 깔고, 친 명령마다 종료 코드를 줄로 내고 확인 글에 넣게 남김", { skip }, (t) => {
  const { home, notes, run } = pc(t, { os: "Darwin", sudo: true }), venv = `${home}/.venvs/banker-docs`, r = run({ SOURCE: "1" });
  assert.deepEqual([r.code, r.err], [0, ""]);
  assert.deepEqual(r.did.split("\n").filter((l) => /^brew/.test(l)), ["brew install --cask temurin", "brew install --dry-run graphviz"], "openjdk 와 소스 빌드는 치지 않음");
  for (const line of [`- 변경: ${home.replace("/home", "/tools")}/python3 -m venv ${venv} (종료 0)`, `- 변경: ${venv}/bin/python -m pip install -U pip (종료 0)`,
    `- 변경: ${venv}/bin/python -m pip install -U python-pptx pymupdf (종료 0)`, "- 변경: brew install --cask temurin (종료 0)", `- 변경: 파일을 받음: ${home}/bin/plantuml.jar`, `- 변경: 파일을 만듦: ${home}/bin/plantuml`,
    `- 변경: PATH: ${home}/.bash_profile 에 새 줄을 붙임(새 터미널부터 적용)`,
    "- 하지 않음: graphviz 를 깔지 않음. brew install --dry-run graphviz 가 소스 빌드를 예고함(꾸러미 2개)"]) has(r, line);
  const STAMP = /^- 설치 스크립트를 \d{4}-\d\d-\d\d \d\d:\d\d 에 돌림\. 한 일은 아래와 같음$/, kept = () => readFileSync(notes, "utf8").trimEnd().split("\n");
  const first = kept();
  assert.deepEqual([first[0], first.slice(2)], [`python=${venv}/bin/python`, r.lines]);
  assert.match(first[1], STAMP);
  assert.match(r.shown, /^명령: brew install --cask temurin\n종료: 0$/m);
  const again = run({ SOURCE: "1" });
  assert.deepEqual([again.code, again.did, again.lines.filter((l) => l.startsWith("- 변경"))], [0, "brew install --dry-run graphviz\n", []], "다시 돌리면 아무것도 깔지 않음");
  const both = kept(), changed = first.slice(1, 3).concat(first.slice(3).filter((l) => /^- 변경/.test(l)));
  assert.deepEqual([both.slice(1, changed.length + 1), both.slice(changed.length + 2)], [changed, again.lines], "앞에 돌린 것의 변경도 남음");
  utimesSync(notes, new Date(Date.now() - 13 * 3600e3), new Date(Date.now() - 13 * 3600e3));
  run({ SOURCE: "1" });
  assert.deepEqual(kept().slice(2), again.lines, "오래된 것은 잇지 않음");
});

test("Apple 칩: openjdk 를 깔고, 묶음이 있는 graphviz 도 깖", { skip }, (t) => {
  const r = pc(t, { os: "Darwin", arch: "arm64" }).run();
  assert.equal(r.code, 0);
  assert.equal(r.did, "brew install openjdk\nbrew install --dry-run graphviz\nbrew install graphviz\n");
  has(r, "- 변경: brew install graphviz (종료 0)");
});

test("실패한 명령은 종료 코드와 오류의 마지막 줄까지 줄로 내고, 뒤의 것은 이어서 함", { skip }, (t) => {
  const r = pc(t, { os: "Darwin", arch: "arm64" }).run({ BREW_FAIL: "1", PIP_FAIL: "1" });
  assert.equal(r.code, 1);
  has(r, "- 실패: brew install openjdk (종료 1, 오류의 마지막 줄: Error: Unsatisfied requirements failed this build.)");
  assert.ok(r.lines.some((l) => /^- 실패: .*pip install -U python-pptx pymupdf \(종료 1, 오류의 마지막 줄: ERROR: No matching distribution found for pymupdf\)$/.test(l)), r.lines.join("\n"));
  assert.match(r.shown, /The arm64 architecture is required for this software\./, "오류의 앞 줄도 보임");
});

test("비밀번호가 있어야 하는 것은 하지 않고 사용자가 칠 명령을 냄", { skip }, (t) => {
  const mac = pc(t, { os: "Darwin" }).run({ SOURCE: "1" });
  assert.equal(mac.code, 1);
  assert.doesNotMatch(mac.did, /cask/);
  has(mac, "- 사용자가 할 것: 관리자 비밀번호가 있어야 해 java 를 설치하지 않음. 칠 명령: brew install --cask temurin");
  const linux = pc(t, { uid: 1000 }).run();
  assert.equal(linux.code, 1);
  assert.doesNotMatch(linux.did, /^dnf/m);
  has(linux, "- 사용자가 할 것: 관리자 권한이 없어 설치하지 않음: java. 칠 명령: sudo dnf install -y java-21-openjdk");
  has(linux, "- 하지 않음: 관리자 권한이 없어 설치하지 않음: graphviz(dot). 칠 명령: sudo dnf install -y graphviz");
});

test("Linux: python 이 없으면 dnf 로 깔고, 비밀번호 없는 sudo 는 -n 으로만 부름", { skip }, (t) => {
  const r = pc(t, { uid: 1000, sudo: true, python3: null }).run();
  assert.equal(r.code, 0, r.lines.join("\n"));
  for (const p of ["python3.11", "java-21-openjdk", "graphviz"]) has(r, `- 변경: sudo -n dnf install -y ${p} (종료 0)`);
  assert.doesNotMatch(r.did, /^sudo (?!-)/m);
});

test("새 Debian: curl 과 python 이 없으면 apt-get 으로 먼저 깔고, 권한이 없으면 칠 명령을 한 번에 모두 내며, 오프라인이라 하지 않음", { skip }, (t) => {
  const r = pc(t, { apt: true, curl: null, python3: null }).run();
  assert.equal(r.code, 0, r.lines.join("\n"));
  assert.equal(r.did, ["update", "install -y curl ca-certificates", "install -y python3 python3-venv", "install -y default-jre", "install -y graphviz"].map((a) => `apt-get ${a}\n`).join(""));
  const user = pc(t, { apt: true, curl: null, python3: null, uid: 1000 }).run();
  assert.equal(user.code, 1);
  assert.doesNotMatch(user.did, /^apt-get/m);
  for (const p of ["curl ca-certificates", "python3 python3-venv", "default-jre", "graphviz"]) {
    assert.ok(user.lines.some((l) => l.endsWith(`칠 명령: sudo apt-get update && sudo apt-get install -y ${p}`)), p);
  }
  has(user, "- 실패: plantuml.jar 를 받지 않음. github.com(plantuml.jar): 확인하지 못함(curl 없음)");
  assert.doesNotMatch(user.lines.join("\n"), /닿지 않음|종료 127\)/);
});

test("닿지 않는 망에서는 받지 않고 까닭을 적으며, 이미 있는 것은 그대로 둠", { skip }, (t) => {
  const { home, run } = pc(t), r = run({ FAKE_NET: "28" });
  assert.equal(r.code, 1);
  has(r, "- 실패: python-pptx, pymupdf 를 설치하지 않음. pip 색인(python-pptx, pymupdf): 닿지 않음(curl 종료 28)");
  has(r, "- 실패: plantuml.jar 를 받지 않음. github.com(plantuml.jar): 닿지 않음(curl 종료 28)");
  assert.deepEqual([existsSync(`${home}/.venvs`), existsSync(`${home}/bin/plantuml.jar`)], [false, false]);
  assert.ok(run({ FAKE_NET: "7", CODEX_SANDBOX_NETWORK_DISABLED: "1" }).lines.some((l) => /닿지 않음\(curl 종료 7\), Codex sandbox 가 네트워크를 막음$/.test(l)));
  assert.equal(run().code, 0, "망이 열리면 남은 것을 함");
  assert.equal(run({ FAKE_NET: "28" }).code, 0, "다 있으면 망이 없어도 됨");
});

test("--python 은 그 python 에 깔고, 이 스킬의 것이 아닌 plantuml 은 바꾸지 않고, 틀린 인자는 2", { skip }, (t) => {
  const { root, home, run } = pc(t);
  mkdirSync(`${home}/bin`);
  writeFileSync(`${home}/bin/plantuml`, "#!/bin/sh\necho mine\n");
  const r = run({}, ["--python", "./python"]);
  has(r, `- 변경: ${root}/./python -m pip install -U python-pptx pymupdf (종료 0)`);
  has(r, `- 그대로 둠: 이 스킬이 만들지 않은 ${home}/bin/plantuml 이 있어 바꾸지 않음`);
  assert.equal(readFileSync(`${home}/bin/plantuml`, "utf8"), "#!/bin/sh\necho mine\n");
  assert.equal(existsSync(`${home}/.venvs`), false);
  assert.deepEqual([run({}, ["--python", "no-such"]).code, run({}, ["--ask"]).code, run({}, ["--python"]).code], [2, 2, 2]);
  assert.equal(pc(t, { os: "MINGW64_NT-10.0" }).run().code, 2);
});

test("남길 자리에 쓰지 못하면 그 줄을 보고에 옮기라고 하고, 남길 때 주소의 사용자 정보는 가림", { skip }, (t) => {
  const { home, notes, run } = pc(t);
  mkdirSync(`${home}/.venvs/banker-docs/bin`, { recursive: true });
  writeFileSync(`${home}/.venvs/banker-docs/bin/python`, "#!/bin/sh\ncase \"$*\" in *pptx,*) exit 1 ;; *python-pptx*) echo 'ERROR: https://me:s3cret@mirror/simple 403'; exit 1 ;; esac\n", { mode: 0o755 });
  run();
  assert.match(readFileSync(notes, "utf8"), /오류의 마지막 줄: ERROR: https:\/\/mirror\/simple 403/);
  const other = pc(t);
  writeFileSync(`${other.home}/.cache`, "a file where the folder should be");
  const r = spawnSync("/bin/bash", [SCRIPT], { encoding: "utf8", cwd: other.root, env: { HOME: other.home, PATH: join(other.root, "tools") } });
  assert.match(r.stdout, /^보고에 그대로 옮길 줄\(적어 두지 못해 확인 글에 나오지 않음\):\n- 변경: /m);
  assert.equal(r.stderr, "");
});

test("SKILL.md 는 Linux 와 macOS 의 설치를 이 스크립트 한 줄로 하고, 확인은 setup-check.sh 가 낸 글을 그대로 보내게 함", () => {
  const mine = SKILL.split(/^## /m).find((s) => s.startsWith("2. 설치 (Linux, macOS)")) ?? "";
  assert.match(mine, /^bash "<S>\/scripts\/unix-setup\.sh"/m);
  assert.match(mine, /`timeout` 을 붙이지 않는다/);
  assert.match(mine, /종료 1 은 [^\n]*그때도 5절로 간다/);
  const blocks = [...SKILL.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map((m) => m[1]).join("\n");
  assert.doesNotMatch(blocks, /\btimeout \d|\bbrew |\bdnf |\bcurl /, "따로 칠 설치 명령이 남지 않음");
});
