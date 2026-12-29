// Run: node --test skills/docs-setup/scripts/windows-setup.test.mjs
// The PC is a stand-in (winget, curl, PowerShell and cmd are answers of this file, the folders are temporary ones), so
// it runs on every OS and installs nothing. The registry block runs for real in scripts/windows-path.test.mjs.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { lastLine, setup, WRAPPER } from "./windows-setup.mjs";

const JAVA = "winget install --id Microsoft.OpenJDK.21 -e --source winget";
const DOT = "winget install --id Graphviz.Graphviz -e --source winget";
const put = (...p) => { const f = join(...p); mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, ""); };

/** A PC with nothing installed; winget and curl do what their real ones leave behind. */
function pc(t, { admin = true, winget = null, curl = 0 } = {}) {
  const root = mkdtempSync(join(tmpdir(), "banker-docs-win-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const me = { home: join(root, "home"), programs: join(root, "Program Files"), local: join(root, "local"), said: [], ran: [], path: ["C:\\Windows"] };
  mkdirSync(me.home);
  const ok = (stdout = "") => ({ status: 0, stdout, stderr: "" });
  const answers = {
    "cmd.exe": ([, , c]) => (me.path.some((d) => existsSync(join(d, `${c.split(" ")[0]}.exe`))) ? ok(`${c} 21\r\nmore`) : { status: 1, stdout: "", stderr: "not found" }),
    "powershell.exe": (args, { env }) => {
      if (!env.BANKER_DIRS) return ok(`${Buffer.from(me.path.join(";")).toString("base64")}\r\n${admin ? "True" : "False"}\r\n`);
      return ok(env.BANKER_DIRS.split(";").map((d, i) => (me.path.includes(d) ? `HAVE ${i}` : (me.path.push(d), `ADDED ${i}`))).join("\r\n"));
    },
    winget: (args) => {
      if (winget) return winget;
      if (args.includes("Graphviz.Graphviz")) put(me.programs, "Graphviz", "bin", "dot.exe");
      else for (const v of ["jdk-21.0.9.10-hotspot", "jdk-21.0.12.1-hotspot"]) put(me.programs, "Microsoft", v, "bin", "java.exe");
      return ok("  \\ \r  ████▒▒ 1 MB / 2 MB\r\n설치 성공\r\n");
    },
    "curl.exe": (args) => {
      writeFileSync(args[args.indexOf("-o") + 1], "jar");
      return { status: curl, stdout: "", stderr: curl ? "curl: (28) Connection timed out\n" : "" };
    },
  };
  me.run = (cmd, args, opts) => { me.ran.push([cmd, ...args].join(" ")); return answers[cmd](args, opts); };
  me.say = (x) => me.said.push(x);
  me.report = () => {
    assert.match(me.said.at(-1), /powershell\.exe -NoProfile -ExecutionPolicy Bypass -File ".*setup-check\.ps1"$/);
    assert.equal(me.said.at(-2).split("\n")[1], "한 일(확인 글에 함께 나옴):");
    return me.said.at(-2).split("\n").slice(2);
  };
  me.kept = () => readFileSync(join(me.local, "banker", "docs-setup.md"), "utf8").trimEnd().split("\n");
  return me;
}

test("a PC with nothing: both packages, the jar, the wrapper and the PATH are each one finished line; a second run changes nothing", (t) => {
  const me = pc(t);
  assert.equal(setup(me), 0);
  const java = join(me.programs, "Microsoft", "jdk-21.0.12.1-hotspot", "bin");
  const dot = join(me.programs, "Graphviz", "bin");
  const bin = join(me.home, "bin");
  assert.deepEqual(me.report(), [
    `- 변경: java 설치함(${JAVA}, 종료 0): ${java}`,
    `- 변경: graphviz(dot) 설치함(${DOT}, 종료 0): ${dot}`,
    `- 변경: 파일을 받음: ${join(bin, "plantuml.jar")} (https://github.com/plantuml/plantuml/releases/latest/download/plantuml.jar)`,
    `- 변경: 파일을 만듦: ${join(bin, "plantuml.cmd")}`,
    ...[java, dot, bin].map((d) => `- 변경: 사용자 PATH 에 더함: ${d}`),
  ]);
  assert.ok(me.said.includes(`명령: ${JAVA}`) && me.said.includes("종료: 0"));
  assert.equal(readFileSync(join(bin, "plantuml.cmd"), "utf8"), WRAPPER);
  assert.ok(!existsSync(join(bin, "plantuml.jar.part")));
  const first = me.kept(), before = me.ran.length;
  assert.match(first[0], /^- 설치 스크립트를 \d{4}-\d\d-\d\d \d\d:\d\d 에 돌림\. 한 일은 아래와 같음$/);
  assert.deepEqual(first.slice(1), me.report());
  assert.equal(setup(me), 0);
  assert.ok(me.report().every((l) => l.startsWith("- 그대로 둠: ")), me.report().join("\n"));
  assert.ok(!me.ran.slice(before).some((c) => /^(winget|curl)/.test(c)));
  assert.deepEqual([me.kept().slice(0, first.length), me.kept().slice(first.length + 1)], [first, me.report()], "what the first run changed stays");
  const file = join(me.local, "banker", "docs-setup.md"), old = new Date(Date.now() - 13 * 3600e3);
  utimesSync(file, old, old);
  assert.equal(setup(me), 0);
  assert.deepEqual(me.kept().slice(1), me.report(), "an old run is dropped");
});

test("a failed command is reported as it was run, with its exit code and the last line of its error", (t) => {
  const me = pc(t, { winget: { status: 0x8a150010, stdout: "  - \r설치 관리자를 찾는 중\r\n적용 가능한 설치 관리자를 찾을 수 없습니다.\r\n  / \r\n", stderr: "" }, curl: 28 });
  assert.equal(setup(me), 1);
  const code = "종료 2316632080(0x8A150010), 오류의 마지막 줄: 적용 가능한 설치 관리자를 찾을 수 없습니다.";
  const lines = me.report();
  assert.deepEqual(lines.slice(0, 2), [`- 실패: ${JAVA} (${code})`, `- 실패: ${DOT} (${code})`]);
  assert.match(lines[2], /^- 실패: curl\.exe -fsSL [^\n]* \(종료 28, 오류의 마지막 줄: curl: \(28\) Connection timed out\)$/);
  assert.ok(!existsSync(join(me.home, "bin", "plantuml.jar.part")), "a cut download leaves nothing");
  assert.ok(me.said.includes("오류의 마지막 줄: 적용 가능한 설치 관리자를 찾을 수 없습니다."));
});

test("without administrator rights winget is not run and the user gets the commands", (t) => {
  const me = pc(t, { admin: false });
  assert.equal(setup(me), 1);
  assert.ok(!me.ran.some((c) => c.startsWith("winget")));
  const todo = me.report().filter((l) => l.startsWith("- 사용자가 할 것: "));
  assert.equal(todo.length, 2);
  assert.ok(todo[0].includes(`관리자 PowerShell 에서 칠 명령: ${JAVA} `) && todo[1].includes(`칠 명령: ${DOT} `));
  assert.ok(existsSync(join(me.home, "bin", "plantuml.cmd")), "the rest is still done");
});

test("a plantuml.cmd of the user's own stays, and a package that leaves no program is a failure", (t) => {
  const me = pc(t, { winget: { status: 0, stdout: "", stderr: "" } });
  mkdirSync(join(me.home, "bin"));
  writeFileSync(join(me.home, "bin", "plantuml.cmd"), "@echo mine\r\n");
  assert.equal(setup(me), 1);
  assert.equal(readFileSync(join(me.home, "bin", "plantuml.cmd"), "utf8"), "@echo mine\r\n");
  assert.ok(me.report().some((l) => /만들지 않은 .*plantuml\.cmd 이 있어 바꾸지 않음$/.test(l)));
  assert.ok(me.report().some((l) => l.startsWith(`- 실패: ${JAVA} (종료 0 인데 ${me.programs} 아래에 프로그램이 없음)`)));
});

test("a part that stops does not lose the lines of what was already changed", (t) => {
  const me = pc(t);
  writeFileSync(join(me.home, "bin"), "a file where the folder should be");
  assert.equal(setup(me), 1);
  assert.ok(me.report().some((l) => l.startsWith("- 변경: java 설치함")) && me.report().some((l) => /^- 실패: E(EXIST|NOTDIR)/.test(l)), me.report().join("\n"));
});

test("lines that cannot be kept for the check are to be copied into the report", (t) => {
  const me = pc(t);
  writeFileSync(me.local, "a file where the folder should be");
  assert.equal(setup(me), 0);
  assert.match(me.said.at(-2), /^\n보고에 그대로 옮길 줄\(적어 두지 못해 확인 글에 나오지 않음, E[^\n]*\):\n- 변경: java /);
});

test("lastLine skips spinners and progress bars, and takes standard error first", () => {
  assert.equal(lastLine({ stdout: "a\n", stderr: "one\ntwo\r\n   \n" }), "two");
  assert.equal(lastLine({ stdout: "찾음\r\n  ██▒ 3 MB / 5 MB\r  \\ \r\n", stderr: "" }), "찾음");
  assert.equal(lastLine({ stdout: "", stderr: "" }), "출력 없음");
});

const SCRIPT = fileURLToPath(new URL("./windows-setup.mjs", import.meta.url));
test("an argument stops it, and so does another OS", () => {
  const go = (...a) => spawnSync(process.execPath, [SCRIPT, ...a], { encoding: "utf8" });
  assert.equal(go("--scope", "user").status, 2);
  if (process.platform !== "win32") assert.match(go().stderr, /^Windows 에서만 씀/);
});

test("the wrapper is ASCII with CRLF, so cmd reads it in any code page", () => {
  assert.ok(/^[\x20-\x7e\r\n]+$/.test(WRAPPER) && !/[^\r]\n/.test(WRAPPER));
});

test("the wrapper uses Smetana only when there is no dot, and hands on the arguments and the exit code", { skip: process.platform !== "win32" && "cmd 래퍼" }, (t) => {
  const root = mkdtempSync(join(tmpdir(), "banker-docs-cmd-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, "내 bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "plantuml.cmd"), WRAPPER);
  // java.cmd shows its arguments; `java` in a batch file without call does not come back, so the exit code is java's
  writeFileSync(join(bin, "java.cmd"), "@echo %GRAPHVIZ_DOT%^|%*\r\n@exit /b 7\r\n");
  const go = (env) => spawnSync("cmd.exe", ["/d", "/c", "plantuml.cmd", "-tpng", "a.puml"], {
    encoding: "utf8", cwd: root, env: { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec, PATHEXT: process.env.PATHEXT, Path: `${bin};${join(process.env.SystemRoot, "System32")}`, ProgramFiles: root, ...env },
  });
  const none = go({});
  assert.equal(none.status, 7, none.stderr);
  assert.match(none.stdout, /^\|-jar ".*plantuml\.jar" -Playout=smetana -tpng a\.puml/);
  put(root, "Graphviz", "bin", "dot.exe");
  assert.match(go({}).stdout, /Graphviz\\bin\\dot\.exe\|-jar ".*plantuml\.jar" {2}-tpng a\.puml/);
});
