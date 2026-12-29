#!/usr/bin/env node
/**
 * windows-setup.mjs: section 3 of docs-setup on Windows. It installs what is missing of Java, Graphviz and PlantUML,
 * writes the wrapper plantuml.cmd and adds their folders to the user PATH. Node built-ins only.
 *
 *   node windows-setup.mjs
 *
 * - Each command is printed as it is run, with its exit code and, when it failed, the last line of its error. The run
 *   ends with finished report lines (changed, kept, failed, for the user) and keeps them in
 *   %LOCALAPPDATA%\banker\docs-setup.md, where setup-check.ps1 reads them into the text it gives for the answer.
 * - winget installs these two packages for the whole PC, so without administrator rights they are not tried: the
 *   commands are printed for the user.
 * - Running it again only does what is left. A plantuml.cmd that this script did not write is not replaced.
 *
 * Exit status: 0 everything is in place, 1 something failed or is left to the user, 2 usage error or not Windows.
 */
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const JAR_URL = "https://github.com/plantuml/plantuml/releases/latest/download/plantuml.jar";
const MARK = "rem banker docs-setup";
const CHECK = fileURLToPath(new URL("./setup-check.ps1", import.meta.url));
const KEEP_MS = 12 * 3600 * 1000;

// Without dot the jar draws component, class, state and use case diagrams only with Smetana (in the jar). GRAPHVIZ_DOT
// tells PlantUML which dot to run. $PATH: and NoDefaultCurrentDirectoryInExePath keep a dot or java that lies in the
// current folder out.
export const WRAPPER = [
  "@echo off", MARK, "setlocal", 'set "NoDefaultCurrentDirectoryInExePath=1"',
  'if defined GRAPHVIZ_DOT if not exist "%GRAPHVIZ_DOT%" set "GRAPHVIZ_DOT="',
  'if not defined GRAPHVIZ_DOT if exist "%ProgramFiles%\\Graphviz\\bin\\dot.exe" set "GRAPHVIZ_DOT=%ProgramFiles%\\Graphviz\\bin\\dot.exe"',
  'if not defined GRAPHVIZ_DOT for /f "delims=" %%D in (\'where $PATH:dot.exe 2^>nul\') do if not defined GRAPHVIZ_DOT set "GRAPHVIZ_DOT=%%D"',
  'set "LAYOUT="', 'if not defined GRAPHVIZ_DOT set "LAYOUT=-Playout=smetana"',
  'java -jar "%~dp0plantuml.jar" %LAYOUT% %*', "exit /b %ERRORLEVEL%", "",
].join("\r\n");

// Base64, so a folder name outside ASCII comes through whatever the console's code page is.
const PROBE = `$p = ('Machine', 'User' | ForEach-Object { [Environment]::GetEnvironmentVariable('Path', $_) }) -join ';'
[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($p))
([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)`;

// Adds each folder of BANKER_DIRS to the end of the user PATH: the value is read without expanding %...% and only
// added to. The last line removes a variable that does not exist, which makes a running Explorer read PATH again.
export const ADD_PATH = `& {
  $ErrorActionPreference = 'Stop'
  $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
  $i = 0
  foreach ($dir in $env:BANKER_DIRS -split ';') {
    $old = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
    $now = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::ExpandEnvironmentVariables($old)
    if (($now -split ';' | ForEach-Object { $_.Trim('"').TrimEnd('\\') }) -contains $dir) { "HAVE $i" } else {
      $key.SetValue('Path', (($old.TrimEnd(';'), $dir | Where-Object { $_ }) -join ';'), 'ExpandString')
      "ADDED $i"
    }
    $i++
  }
  $key.Close()
  [Environment]::SetEnvironmentVariable('BANKER_NONE', $null, 'User')
}`;

/** Runs a command to its end; status is its exit code, or the reason it did not start. */
function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], windowsHide: true, maxBuffer: 64 * 1024 * 1024, ...opts });
  return { status: r.error ? r.error.code ?? r.error.message : r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

/** The last line with words in it; winget's spinner and progress bars are not lines of an error. */
export function lastLine(r) {
  const of = (s) => s.split(/[\r\n]+/).map((l) => l.trim()).filter((l) => /\p{L}/u.test(l) && !/[█▒]/.test(l)).at(-1);
  return of(r.stderr) ?? of(r.stdout) ?? "출력 없음";
}

// winget's codes are HRESULTs, which its documentation lists in hex.
const codeText = (s) => (typeof s === "number" && s > 0xffff ? `${s}(0x${s.toString(16).toUpperCase()})` : String(s));

function removeFile(file) {
  try { unlinkSync(file); } catch (e) { if (e.code !== "ENOENT") throw e; }
}

/** What one run does and says; io holds everything that touches the PC, so a test can stand in for it. */
class Setup {
  constructor(io) {
    this.io = io;
    this.bin = join(io.home, "bin");
    this.lines = [];
    this.dirs = [];
    this.open = 0;
  }

  note(kind, text) {
    if (kind === "실패" || kind === "사용자가 할 것") this.open++;
    this.lines.push(`- ${kind}: ${text}`);
  }

  /** Runs one part; what stops it is a line too, so the lines of the parts before it are not lost. */
  part(f) {
    try { f(); } catch (e) { this.note("실패", e.message); }
  }

  /** Runs one command and prints it as it was run, its exit code and the last line of its error. */
  step(cmd, args) {
    const shown = [cmd, ...args].map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" ");
    this.io.say(`명령: ${shown}`);
    const r = this.io.run(cmd, args, { cwd: this.io.home });
    this.io.say(`종료: ${codeText(r.status)}`);
    if (r.status === 0) return true;
    this.io.say(`오류의 마지막 줄: ${lastLine(r)}`);
    this.note("실패", `${shown} (종료 ${codeText(r.status)}, 오류의 마지막 줄: ${lastLine(r)})`);
    return false;
  }

  powershell(script, env = {}) {
    return this.io.run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { cwd: this.io.home, env: { ...process.env, ...env } });
  }

  /** PATH as a new terminal gets it, and whether this session has administrator rights. */
  probe() {
    const r = this.powershell(PROBE);
    const [path, admin] = r.stdout.trim().split(/\s+/);
    if (r.status !== 0 || !admin) throw new Error(`PATH 와 권한을 읽지 못함(종료 ${codeText(r.status)}, ${lastLine(r)})`);
    this.path = Buffer.from(path, "base64").toString("utf8");
    this.admin = admin === "True";
  }

  /** The first line `command` prints in a new terminal, or null when it does not end with 0 there. */
  works(command) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== "path"));
    const r = this.io.run("cmd.exe", ["/d", "/c", command], { cwd: this.io.home, env: { ...env, Path: this.path } });
    return r.status === 0 ? `${r.stderr}${r.stdout}`.trim().split(/\r?\n/)[0] : null;
  }

  /** name: command to try, the winget package, and find(): the folder of its program once installed. */
  tool(name, { command, id, find }) {
    const said = this.works(command);
    if (said !== null) return this.note("그대로 둠", `이미 있음: ${name} (${said})`);
    if (!find()) {
      const args = ["install", "--id", id, "-e", "--source", "winget"];
      if (!this.admin) return this.note("사용자가 할 것", `관리자 권한이 없어 ${name} 를 설치하지 않음. 관리자 PowerShell 에서 칠 명령: winget ${args.join(" ")} (그 뒤 이 스킬을 다시 실행)`);
      if (!this.step("winget", args)) return undefined;
      if (!find()) return this.note("실패", `winget ${args.join(" ")} (종료 0 인데 ${this.io.programs} 아래에 프로그램이 없음)`);
      this.note("변경", `${name} 설치함(winget ${args.join(" ")}, 종료 0): ${find()}`);
    }
    this.dirs.push(find());
    return undefined;
  }

  jar() {
    const jar = join(this.bin, "plantuml.jar");
    if (existsSync(jar)) return this.note("그대로 둠", `이미 있음: ${jar}`);
    const part = `${jar}.part`;
    if (!this.step("curl.exe", ["-fsSL", "--connect-timeout", "10", "--speed-limit", "1000", "--speed-time", "30", "-o", part, JAR_URL])) return removeFile(part);
    renameSync(part, jar);
    return this.note("변경", `파일을 받음: ${jar} (${JAR_URL})`);
  }

  wrapper() {
    const file = join(this.bin, "plantuml.cmd");
    const old = existsSync(file) ? readFileSync(file, "utf8") : null;
    if (old !== null && !old.includes(MARK)) this.note("그대로 둠", `이 스킬이 만들지 않은 ${file} 이 있어 바꾸지 않음`);
    else if (old === WRAPPER) this.note("그대로 둠", `이미 있음: ${file}`);
    else {
      writeFileSync(file, WRAPPER);
      this.note("변경", `파일을 ${old === null ? "만듦" : "고침"}: ${file}`);
    }
    this.dirs.push(this.bin);
  }

  addPath() {
    const r = this.powershell(ADD_PATH, { BANKER_DIRS: this.dirs.join(";") });
    for (const [, did, i] of r.stdout.matchAll(/^(HAVE|ADDED) (\d+)/gm)) {
      this.note(did === "ADDED" ? "변경" : "그대로 둠", `${did === "ADDED" ? "사용자 PATH 에 더함" : "이미 PATH 에 있음"}: ${this.dirs[i]}`);
    }
    if (r.status !== 0) this.note("실패", `사용자 PATH 에 더하기 (종료 ${codeText(r.status)}, 오류의 마지막 줄: ${lastLine(r)})`);
  }
}

/** Keeps the lines for setup-check.ps1, after what an earlier run of the last 12 hours changed or failed at. */
function keep(file, lines) {
  const recent = existsSync(file) && Date.now() - statSync(file).mtimeMs < KEEP_MS;
  const old = recent ? readFileSync(file, "utf8").split("\n").filter((l) => /^- (?:설치 스크립트|변경:|실패:)/.test(l)) : [];
  const d = new Date(), two = (n) => String(n).padStart(2, "0");
  const when = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
  mkdirSync(join(file, ".."), { recursive: true });
  const fresh = `${file}.${randomUUID()}`;
  writeFileSync(fresh, `${[...old, `- 설치 스크립트를 ${when} 에 돌림. 한 일은 아래와 같음`, ...lines].join("\n").replace(/:\/\/[^/@ \n]*@/g, "://")}\n`, { flag: "wx" });
  renameSync(fresh, file);
}

/** The newest jdk-21 folder's bin that winget's Microsoft.OpenJDK.21 made, or undefined. */
function jdkBin(programs) {
  const root = join(programs, "Microsoft");
  const names = existsSync(root) ? readdirSync(root).filter((n) => /^jdk-21/.test(n)).sort((a, b) => b.localeCompare(a, "en", { numeric: true })) : [];
  return names.map((n) => join(root, n, "bin")).find((d) => existsSync(join(d, "java.exe")));
}

export function setup(io) {
  const s = new Setup(io);
  const dot = join(io.programs, "Graphviz", "bin");
  s.probe();
  s.part(() => s.tool("java", { command: "java -version", id: "Microsoft.OpenJDK.21", find: () => jdkBin(io.programs) }));
  s.part(() => s.tool("graphviz(dot)", { command: "dot -V", id: "Graphviz.Graphviz", find: () => (existsSync(join(dot, "dot.exe")) ? dot : undefined) }));
  s.part(() => mkdirSync(s.bin, { recursive: true }));
  s.part(() => s.jar());
  s.part(() => s.wrapper());
  s.part(() => s.addPath());
  let head = "한 일(확인 글에 함께 나옴):";
  try { keep(join(io.local, "banker", "docs-setup.md"), s.lines); } catch (e) { head = `보고에 그대로 옮길 줄(적어 두지 못해 확인 글에 나오지 않음, ${e.message}):`; }
  io.say(["", head, ...s.lines].join("\n"));
  io.say(`[지금 할 일] 이어서 이 확인을 돌리고, 나온 [보낼 글] 을 답으로 보냄: powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${CHECK}"`);
  return s.open ? 1 : 0;
}

const real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};
function main(argv) {
  const say = (x) => process.stdout.write(`${x}\n`);
  if (argv.length || process.platform !== "win32") {
    process.stderr.write(argv.length ? "인자를 받지 않음\n" : "Windows 에서만 씀. 다른 OS 는 SKILL.md 3절의 bash 블록\n");
    return 2;
  }
  return setup({ run, say, home: homedir(), programs: process.env.ProgramFiles, local: process.env.LOCALAPPDATA });
}
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`멈춤: ${e.message}\n`);
    process.exitCode = 1;
  }
}
