// Tests that every PowerShell block in the skills and commands parses in Windows PowerShell 5.1.
// Run from anywhere: node --test <repo>/scripts/powershell-syntax.test.mjs
//
// The maintainer writes these blocks on Linux with pwsh 7, which takes syntax 5.1 refuses (&&, ||, the ternary,
// ?.), and setup-pwsh's blocks run in 5.1 by design. pwsh 7 takes more than 5.1, so only Windows PowerShell 5.1
// can judge them: elsewhere that test is skipped, and the box suite runs it on the Windows box.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { pwshEnv } from "./test-fixtures/pwsh-env.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const FENCE = /^(\s*)```(powershell|pwsh|ps1)\s*$/;
const CLOSE = /^\s*```\s*$/;
const BOM = String.fromCharCode(0xfeff);

// The PowerShell blocks of a markdown text: { line, code }, with the fence's indent taken off each line.
function psBlocks(text) {
  const lines = text.split(/\r?\n/);
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const m = FENCE.exec(lines[i]);
    if (!m) continue;
    const body = [];
    let j = i + 1;
    for (; j < lines.length && !CLOSE.test(lines[j]); j++) {
      const lead = lines[j].length - lines[j].trimStart().length;
      body.push(lines[j].slice(Math.min(m[1].length, lead)));
    }
    blocks.push({ line: i + 1, code: body.join("\n") });
    i = j;
  }
  return blocks;
}

// A placeholder a person fills in (<설치된 버전>, <경로>) becomes a word, so only real syntax is judged. It has no
// space just inside its brackets: `< in.txt >` is a redirection 5.1 refuses, and it must stay to be found.
const withoutPlaceholders = (code) => code.replace(/<(?=\S)[^<>\n]*\S>/g, "PLACEHOLDER");

// Whether a block names a module or an assembly to load, which PowerShell does while it parses: such a block is
// named and not parsed, so the test never runs code from a document.
const loadsCodeAtParse = (code) => /^\s*using\s+(module|assembly)\b/im.test(code);

// A double-quoted string that holds a placeholder for free text: PowerShell would read the backticks and $ of the text.
const FREE_TEXT = /"[^"\n]*<[^<>"\n]*(?:본문|내용|글|제목|근거|문제점)[^<>"\n]*>[^"\n]*"/;

// The markdown files under skills/ and commands/.
function docs() {
  const out = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory() && e.name !== "node_modules") walk(p);
      else if (e.isFile() && e.name.endsWith(".md")) out.push(p);
    }
  };
  for (const top of ["skills", "commands"]) walk(join(ROOT, top));
  return out.sort();
}

// Windows PowerShell 5.1 by its own path: a bare name would be looked up in the current folder first on Windows.
const POWERSHELL = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const TIMEOUT_MS = 120_000;
// PowerShell runs with a temp home and the opt-outs (test-fixtures/pwsh-env.mjs), as every pwsh a test starts does.
const PSE = pwshEnv();
// The PowerShell that runs a block: 5.1 on Windows, or another (pwsh 7) named by BANKER_TEST_PS, as in sync-codex-plugin.test.mjs.
const RUNS = process.env.BANKER_TEST_PS || (process.platform === "win32" ? POWERSHELL : "");
after(() => rmSync(PSE.home, { recursive: true, force: true }));

// ASCII only: Windows PowerShell 5.1 reads a script without a BOM in the ANSI code page. The results go to a UTF-8
// file, since 5.1 writes the console code page (949 on Korean Windows) into a pipe. Stop makes a failure exit 1.
const PARSE = [
  "param([string]$Dir)",
  "$ErrorActionPreference = 'Stop'",
  "$out = New-Object 'System.Collections.Generic.List[string]'",
  "Get-ChildItem -LiteralPath $Dir -Filter 'b*.ps1' | Sort-Object Name | ForEach-Object {",
  "  $name = $_.BaseName; $tokens = $null; $errs = $null",
  "  [void][System.Management.Automation.Language.Parser]::ParseFile($_.FullName, [ref]$tokens, [ref]$errs)",
  "  foreach ($e in $errs) { $out.Add($name + \"`t\" + $e.Extent.StartLineNumber + \"`t\" + ($e.Message -replace '\\s+', ' ')) }",
  "}",
  "[System.IO.File]::WriteAllLines((Join-Path $Dir 'result.tsv'), [string[]]$out, (New-Object System.Text.UTF8Encoding $false))",
].join("\r\n");

// The parse errors Windows PowerShell 5.1 finds in each code: [{ index, line, message }].
function parse51(codes) {
  const dir = mkdtempSync(join(tmpdir(), "ps51-syntax-"));
  try {
    codes.forEach((c, i) => writeFileSync(join(dir, `b${String(i).padStart(4, "0")}.ps1`), `${BOM}${c.replace(/\n/g, "\r\n")}\r\n`));
    writeFileSync(join(dir, "parse.ps1"), PARSE);
    const r = spawnSync(POWERSHELL, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File",
      join(dir, "parse.ps1"), dir], { encoding: "utf8", timeout: TIMEOUT_MS, env: PSE.env });
    const result = join(dir, "result.tsv");
    assert.ok(r.status === 0 && existsSync(result), `the parse did not finish (status ${r.status}): ${r.stdout}${r.stderr}`);
    return readFileSync(result, "utf8").split(/\r?\n/).filter(Boolean).map((l) => {
      const [name, line, message] = l.split("\t");
      return { index: Number(name.slice(1)), line: Number(line), message };
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("PowerShell blocks are found in fences, indented ones too, with their line numbers", () => {
  const text = ["# t", "```powershell", "Get-Item .", "```", "- step", "   ```powershell", "   $a = 1", "   ```", ""].join("\n");
  assert.deepEqual(psBlocks(text), [{ line: 2, code: "Get-Item ." }, { line: 6, code: "$a = 1" }]);
});

test("placeholders become a word, and operators and redirections stay", () => {
  assert.equal(withoutPlaceholders("nvm use <설치된 버전>"), "nvm use PLACEHOLDER");
  assert.equal(withoutPlaceholders("<x> and <java21-bin>"), "PLACEHOLDER and PLACEHOLDER");
  const plain = "git status 2>&1 > out.txt; if ($a -lt 3) { 'x' }";
  assert.equal(withoutPlaceholders(plain), plain);
  const redirect = "Get-Content < in.txt > out.txt";       // a real 5.1 error (no < operator) must stay to be found
  assert.equal(withoutPlaceholders(redirect), redirect);
});

test("a block that would load code while it is parsed is named, so the parse never runs it", () => {
  assert.equal(loadsCodeAtParse("using module ./Helpers.psm1\nGet-Item ."), true);
  assert.equal(loadsCodeAtParse("  USING Assembly System.Windows.Forms"), true);
  assert.equal(loadsCodeAtParse("# using module in a comment\n$using:x"), false);
});

test("the skills and commands hold PowerShell blocks to check", () => {
  const n = docs().reduce((sum, f) => sum + psBlocks(readFileSync(f, "utf8")).length, 0);
  assert.ok(n >= 20, `${n} blocks`);
});

// Windows always has 5.1, so there a missing one is a failure, not a skip.
test("every PowerShell block parses in Windows PowerShell 5.1", { skip: process.platform !== "win32" && "Windows PowerShell 5.1 is only on Windows (only it can judge 5.1 syntax)" }, () => {
  const v = spawnSync(POWERSHELL, ["-NoProfile", "-Command", "$PSVersionTable.PSVersion.Major"], { encoding: "utf8", timeout: TIMEOUT_MS, env: PSE.env });
  assert.equal(String(v.stdout).trim(), "5", `Windows PowerShell 5.1 at ${POWERSHELL}: ${v.stdout}${v.stderr}${v.error ?? ""}`);
  const blocks = docs().flatMap((f) => psBlocks(readFileSync(f, "utf8")).map((b) => ({ ...b, file: relative(ROOT, f) })));
  assert.deepEqual(blocks.filter((b) => loadsCodeAtParse(b.code)).map((b) => `${b.file}:${b.line}`), [],
    "blocks that load a module or an assembly while parsed are not parsed here");
  const controls = ["Write-Output 1 && Write-Output 2", withoutPlaceholders("Get-Content < in.txt > out.txt")];
  const errors = parse51([...blocks.map((b) => withoutPlaceholders(b.code)), ...controls]);
  for (let k = 0; k < controls.length; k++) {
    assert.ok(errors.some((e) => e.index === blocks.length + k), `the known 5.1 error ${controls[k]} is found, so a pass means something`);
  }
  const found = errors.filter((e) => e.index < blocks.length).map((e) => `${blocks[e.index].file}:${blocks[e.index].line + e.line}: ${e.message}`);
  assert.deepEqual(found, []);
});

test("no PowerShell block puts free text in a double-quoted string", () => {
  assert.match('$j = @{ title = "<영문 제목>" }', FREE_TEXT);
  const found = docs().flatMap((f) => psBlocks(readFileSync(f, "utf8")).filter((b) => FREE_TEXT.test(b.code)).map((b) => `${relative(ROOT, f)}:${b.line}`));
  assert.deepEqual(found, []);
});

// What a Windows program gets for an argument written as \" and doubled backslashes (CommandLineToArgvW).
const received = (arg) => arg.replace(/(\\*)"/g, (_, b) => `${"\\".repeat((b.length - 1) / 2)}"`);

// The block of append_wiki and compact-wiki, run with `omx` as a function that keeps the argument it was given.
test("the wiki block hands over a body with backticks, $ and Korean as it was written", { skip: !RUNS && "no PowerShell here (BANKER_TEST_PS names one)" }, () => {
  const body = ["### 원인 `toISOString()`", "```sh", "npm test", "```", "`formatToParts` 와 $env:PATH, $(1+1), ${x}, \"따옴표\", 'one', C:\\dir\\ & 100%"].join("\n");
  const dir = mkdtempSync(join(tmpdir(), "ps-wiki-"));
  try {
    for (const skill of ["append_wiki", "compact-wiki"]) {
      const { code } = psBlocks(readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8")).find((b) => b.code.includes("wiki_ingest"));
      const out = join(dir, `${skill}.out`), script = join(dir, `${skill}.ps1`);
      const omx = `function omx { if ($args[1] -eq 'wiki_ingest') { [System.IO.File]::WriteAllText('${out.replaceAll("'", "''")}', $args[3]) } }`;
      writeFileSync(script, `${BOM}${omx}\n${code.replace("<본문>", () => body).replace("<영문 제목>", "A `t` $b")}\n`);
      const r = spawnSync(RUNS, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script], { encoding: "utf8", timeout: TIMEOUT_MS, env: PSE.env });
      assert.equal(r.status, 0, `${r.stdout}${r.stderr}${r.error ?? ""}`);
      const sent = readFileSync(out, "utf8");
      assert.match(sent, /^[\x21-\x7e]+$/, "one ASCII word, so 5.1 neither splits it nor breaks the Korean");
      const { title, content } = JSON.parse(received(sent));
      assert.equal(title, "A `t` $b", skill);
      assert.equal(content.replace(/\r\n/g, "\n"), body, skill);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
