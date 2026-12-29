// 설치 스킬의 setup-check.sh 와 setup-check.ps1 을 가짜 도구로 돌리는 틀. 내려받지 않고, 진짜 홈과 레지스트리를 건드리지 않는다.
// 스크립트는 임시 폴더에 복사하고, 이 PC 의 자리(홈브루, 응용 프로그램 폴더, 레지스트리)와 시간 제한만 시험의 것으로 바꿔 끼운다.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { pwshEnv } from "./pwsh-env.mjs";

export const WIN = process.platform === "win32";
const onPath = (name) => (process.env.PATH ?? "").split(delimiter).map((d) => join(d, name)).find(existsSync);
export const PS = WIN ? join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe") : onPath("pwsh");
/** 이 OS 에서 시험할 셸: Windows 는 PowerShell 5.1, 다른 OS 는 bash, zsh, pwsh. 이 PC 에 없는 것도 두고 lacks 로 건너뜀 */
export const RUNNERS = WIN ? ["powershell"] : ["bash", "zsh", "powershell"];
/** 셸(이름이나 전체 경로)이 이 PC 에 없으면 까닭을 남기고 건너뛰는 시험 옵션. 목록에서 빼면 시험의 이름이 사라져, 어디서도 돌지 않은 것을 모름 */
export const lacks = (shell) => {
  const has = shell === "powershell" ? PS : shell.startsWith("/") ? existsSync(shell) : onPath(shell);
  return { skip: !has && `${shell === "powershell" ? "pwsh" : shell} 가 없음` };
};
const LIMIT = 8;
const CORE = ["sh", "bash", "env", "mktemp", "uname", "sed", "tail", "head", "tr", "sleep", "rm", "grep", "cut", "date", "ls", "cat", "cp", "dirname", "awk", "find", "perl", "setsid"];

// 가짜 도구. answers 의 열쇠는 `이름 인자...`(끝이 * 이면 앞부분만 견줌), 값은 { out, code, hang, die, real, deck, pdf, beside }
// real 은 진짜 Node 로 돌림, deck 은 마지막 인자에 덱을 씀, pdf 는 마지막 인자의 덱 옆에 PDF 를 씀, beside 는 마지막 인자의 파일 옆에 { 확장자: 내용 } 을 씀
const FAKE = `import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
const [table, name, ...args] = process.argv.slice(2), ran = [name, ...args].join(" ");
appendFileSync(table + ".log", ran + "\\n");
const answers = JSON.parse(readFileSync(table, "utf8")), key = Object.keys(answers).find((k) => ran === k || (k.endsWith("*") && ran.startsWith(k.slice(0, -1))));
const a = answers[key] ?? { out: "unknown " + ran, code: 9 };
if (a.deck) writeFileSync(args.at(-1), "deck");
if (a.pdf && existsSync(args.at(-1))) writeFileSync(args.at(-1).replace(/pptx$/, "pdf"), "%PDF-1.7");
for (const [ext, body] of Object.entries(a.beside ?? {})) writeFileSync(args.at(-1).replace(/\\.\\w+$/, "." + ext), body);
process.stdout.write(a.out ?? "");
if (a.real) process.exitCode = spawnSync(process.execPath, args, { stdio: "inherit" }).status;
else if (a.die) process.kill(process.pid, "SIGKILL");
else if (a.hang) setTimeout(() => {}, 60_000); // Windows 밖의 pwsh 는 손자까지 끄지 못해, 남아도 스스로 끝남
else process.exitCode = a.code ?? 0;
`;

export class Kit {
  /** after 는 보낼 글과 [다음 물음] 줄 뒤에 더 나오는 글. 주지 않으면 아무것도 없어야 함. skip 은 복사하지 않을 설치 스크립트(이 PC 의 진짜 자리를 씀) */
  constructor(scripts, { after = /^$/, skip = [] } = {}) {
    this.after = after;
    this.root = mkdtempSync(join(tmpdir(), "banker-setup-check-"));
    this.scripts = join(this.root, "scripts");
    this.home = join(this.root, "home");
    this.made = 0;
    for (const d of [this.scripts, this.home, join(this.root, "core"), join(this.root, "tmp"), join(this.root, "work")]) mkdirSync(d);
    writeFileSync(join(this.root, "fake.mjs"), FAKE);
    if (!WIN) for (const n of CORE) { const at = ["/bin", "/usr/bin"].map((d) => join(d, n)).find(existsSync); if (at) symlinkSync(at, join(this.root, "core", n)); }
    for (const f of readdirSync(scripts).filter((n) => /\.(?:sh|ps1)$/.test(n) && !skip.includes(n))) writeFileSync(join(this.scripts, f), this.own(f, patch(readFileSync(join(scripts, f), "utf8"))));
    for (const f of readdirSync(scripts).filter((n) => /^sample-/.test(n))) copyFileSync(join(scripts, f), join(this.scripts, f));
    if (!WIN) this.fakeCmd();
  }
  close() { rmSync(this.root, { recursive: true, force: true, maxRetries: 5 }); }
  /** 이 PC 에 진짜로 깔린 프로그램을 찾지 않게 함. Windows 는 자식 프로세스의 ProgramFiles 를 되돌려 놓으므로 스크립트 안에서 바꿈 */
  own(name, text) {
    assert.doesNotMatch(text, /\/Applications\/|\/opt\/homebrew/, `${name}: 진짜 자리가 남음`);
    if (name !== "setup-check.ps1") return text;
    const at = (d) => `'${join(this.root, d).replaceAll("'", "''")}'`;
    return `\ufeff$env:ProgramFiles = ${at("programs")}; $env:LOCALAPPDATA = ${at("local")}\n${text.replace(/^\ufeff/, "")}`;
  }
  /** Windows 밖의 pwsh 가 cmd 대신 부르는 것 */
  fakeCmd() {
    writeFileSync(join(this.root, "cmd"), '#!/bin/sh\nshift 3\nexec /bin/sh -c "$*"\n');
    chmodSync(join(this.root, "cmd"), 0o755);
  }
  /** 가짜 도구가 든 새 폴더. names 의 이름마다 실행 파일을 둠 */
  bin(names, answers) {
    const dir = join(this.root, `bin${++this.made}`), table = join(dir, "answers.json");
    mkdirSync(dir);
    writeFileSync(table, JSON.stringify(answers));
    for (const n of names) {
      const file = join(dir, WIN ? `${n}.cmd` : n);
      writeFileSync(file, WIN ? `@"${process.execPath}" "${join(this.root, "fake.mjs")}" "${table}" ${n} %*\r\n`
        : `#!/bin/sh\nexec "${process.execPath}" "${join(this.root, "fake.mjs")}" "${table}" ${n} "$@"\n`);
      chmodSync(file, 0o755);
    }
    return dir;
  }
  ran(dir) { const log = join(dir, "answers.json.log"); return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []; }
  /** 새 셸이 fresh 폴더만 PATH 에 두는 홈에서 setup-check 를 돌린 글. now 는 이 세션의 PATH 에만 있는 폴더, args 는 스크립트의 인자 */
  check(runner, { fresh, now = [], rc = "", env = {}, args = [] }) {
    const lines = `export PATH="${fresh.join(":")}"\n${rc}\n`;
    for (const f of [".bash_profile", ".zshrc"]) writeFileSync(join(this.home, f), lines);
    const base = { ...process.env, HOME: this.home, USERPROFILE: this.home, TMPDIR: join(this.root, "tmp"), TEMP: join(this.root, "tmp"), TMP: join(this.root, "tmp"), ...env };
    for (const k of Object.keys(base)) if (/^(?:HYPERFRAMES_|NODE_PATH$|LD_LIBRARY_PATH$|path$)/i.test(k) && !(k in env)) delete base[k];
    const r = runner === "powershell" ? this.powershell(base, fresh, now, args) : spawnSync(`/bin/bash`, [join(this.scripts, "setup-check.sh"), ...args],
      { encoding: "utf8", cwd: join(this.root, "work"), env: { ...base, SHELL: onPath(runner), PATH: [...now, join(this.root, "core")].join(":") } });
    assert.equal(r.status, 0, `${runner}: ${r.stderr}${r.stdout}`);
    const sent = /^\[보낼 글\]\r?\n[\s\S]*\n\[보낼 글 끝\]\r?\n/.exec(r.stdout);
    assert.ok(sent, r.stderr + r.stdout);
    const next = /^\[다음 물음\] [^\n]*뒤의 물음에는 이 글을 기억으로 옮기지 말고 같은 명령을 그때 다시 돌려 새 글을 보냄: `([^\n]*)`\r?\n/.exec(r.stdout.slice(sent[0].length));
    assert.ok(next, r.stdout);
    assert.ok(next[1].endsWith(`setup-check.${runner === "powershell" ? "ps1" : "sh"}"${args.map((a) => ` ${a}`).join("")}`), next[1]);
    assert.match(r.stdout.slice(sent[0].length + next[0].length), this.after);
    assert.deepEqual(readdirSync(join(this.root, "tmp")).filter((n) => n.startsWith("banker-check")), [], "임시 폴더가 남음");
    return parse(r.stdout);
  }
  /** 소스로 빌드해야 한다고 답하는 가짜 brew 로 brew-bottle.sh 를 돌려, 깔지 않은 까닭을 시험의 홈에 남김. 까닭이 남은 폴더를 냄 */
  noBottle(formula) {
    const dir = mkdtempSync(join(this.root, "brew-")), cache = join(this.home, ".cache");
    writeFileSync(join(dir, "brew"), "#!/bin/sh\necho '==> 2 homebrew/core formulae that would build from source'\necho a\necho b\n", { mode: 0o755 });
    const r = spawnSync("/bin/bash", [join(this.scripts, "brew-bottle.sh"), formula], { encoding: "utf8", env: { HOME: this.home, XDG_CACHE_HOME: cache, PATH: `${dir}:/usr/bin:/bin` } });
    assert.equal(r.status, 3, r.stderr + r.stdout);
    return cache;
  }
  powershell(base, fresh, now, args) {
    const { home, env } = pwshEnv(base);
    try {
      return spawnSync(PS, ["-NoProfile", "-NonInteractive", ...(WIN ? ["-ExecutionPolicy", "Bypass"] : []), "-File", join(this.scripts, "setup-check.ps1"), ...args], { encoding: "utf8", cwd: join(this.root, "work"),
        env: { ...env, HOME: this.home, USERPROFILE: this.home, ComSpec: WIN ? process.env.ComSpec : join(this.root, "cmd"), T_FRESH: fresh.join(delimiter), PATH: [...now, WIN ? join(process.env.SystemRoot, "System32") : join(this.root, "core")].join(delimiter) } });
    } finally { rmSync(home, { recursive: true, force: true, maxRetries: 5 }); }
  }
}

/** 이 PC 의 자리와 시간 제한을 시험의 것으로. Windows 밖의 환경 변수 이름은 PATH 만 됨 */
function patch(text) {
  const own = WIN ? text : text.replace(/\$env:Path\b/g, "$env:PATH").replaceAll("['Path']", "['PATH']");
  // Windows 는 Arguments 를 그대로 cmd 에 넘기지만, 다른 OS 의 .NET 은 따옴표를 풀어 낱말로 나눔. 한 덩이로 가게 따옴표를 감춤
  const whole = WIN ? own : own.replace('"/d /s /c `"($Command) > `"$file`" 2>&1`""', () => String.raw`'/d /s /c "' + (('(' + $Command + ') > "' + $file + '" 2>&1') -replace '(\\*)"', '$1$1\"') + '"'`);
  return whole.replace(":/usr/local/bin:$HOME/.local/bin", "").replace("/opt/homebrew/bin", "/nonexistent").replaceAll("/Applications/LibreOffice.app", "/nonexistent")
    .replace("local limit=$1", `local limit=${LIMIT}`).replace("$Limit * 1000", `${LIMIT} * 1000`)
    .replace("return [Environment]::GetEnvironmentVariable($Name, $Scope)", "if ($Scope -eq 'Machine') { return $env:T_MACHINE }; if ($Name -eq 'Path') { return $env:T_FRESH }; return [Environment]::GetEnvironmentVariable(\"T_$Name\")");
}

const HEADS = { ok: "새 터미널에서 되는 것", if: "이 세션의 PATH 에는 있으나", no: "안 되는 것", note: "알아 둘 것" };
/** 보낼 글을 목록 넷으로 나눔 */
function parse(text) {
  const out = { text, ok: [], if: [], no: [], note: [] };
  let at = "";
  for (const line of text.replace(/\r/g, "").split("\n")) {
    const head = Object.keys(HEADS).find((k) => line.startsWith(HEADS[k]));
    if (head) at = head;
    else if (line.startsWith("- ")) out[at].push(line.slice(2));
  }
  return out;
}
export const has = (list, re) => assert.ok(list.some((l) => re.test(l)), `${re}\n${list.join("\n")}`);
export const hasNot = (list, re) => assert.ok(!list.some((l) => re.test(l)), `${re}\n${list.join("\n")}`);
