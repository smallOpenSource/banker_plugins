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

// 4절의 표본 덱을 PDF 로 바꾸는 블록. 빌더와 soffice 는 셸 함수로 바꾸고 나머지는 글 그대로 돌린다
const CHECK = SKILL.slice(SKILL.indexOf("## 4. 검증"));
const fenced = (lang) => [...CHECK.matchAll(new RegExp("```" + lang + "\\n([\\s\\S]*?)```", "g"))].map((m) => m[1]).find((b) => b.includes("--convert-to"));
const modules = join(root, "lib", "node_modules");
mkdirSync(join(modules, "pptxgenjs"), { recursive: true });
mkdirSync(join(root, "empty", "node_modules"), { recursive: true });
writeFileSync(join(modules, "pptxgenjs", "index.js"),
  "module.exports=class{addSlide(){return{addText(){}}}async writeFile({fileName}){require('fs').writeFileSync(fileName,'deck')}}");
const CASES = [
  { name: "pptxgenjs", node: true, office: "ok", pdf: true },
  { name: "python-pptx 만 있음", node: false, office: "ok", pdf: true },
  { name: "판만 답하는 soffice", node: true, office: "broken", pdf: false },
];

function convert(command, args, { node, office }) {
  const env = { ...process.env, HOME: root, USERPROFILE: root, NODE_EXE: process.execPath, OFFICE: office, BASE: root,
    MODULES: node ? modules : join(root, "empty", "node_modules") };
  const r = spawnSync(command, args, { encoding: "utf8", env, cwd: root });
  assert.ok(r.stdout, `${r.error ?? ""}${r.stderr}`);
  return r.stdout;
}

test("표본 덱을 PDF 로 바꿔 보고, PDF 가 나왔을 때만 pdf-ok 를 찍는다(bash)", () => {
  const block = fenced("bash");
  const head = /^SOFFICE="<[^"]*>"; PY="<[^"]*>".*$/m;
  assert.match(block, head);
  const stubs = `PATH=/usr/bin:/bin
B=$(cygpath -u "$BASE" 2>/dev/null || echo "$BASE")
mktemp() { command mktemp -d "$B/t.XXXXXX"; }
npm() { echo "$MODULES"; }
node() { "$NODE_EXE" "$@"; }
snake() { for a; do :; done; echo deck > "$a"; }
office() { echo "$*"; for a; do :; done; [ "$OFFICE" = ok ] && [ -s "$a" ] && echo pdf > "\${a%.pptx}.pdf"; }
`;
  for (const c of CASES) {
    const out = convert(BASH, ["--noprofile", "--norc", "-c", stubs + block.replace(head, "SOFFICE=office; PY=snake")], c);
    assert.equal(/^pdf-ok$/m.test(out), c.pdf, `${c.name}: ${out}`);
    assert.equal(out.includes("PDF 가 나오지 않음"), !c.pdf, `${c.name}: ${out}`);
    assert.match(out, /-env:UserInstallation=file:\/\/\/[^/]/, c.name);
    assert.ok(!out.includes("표본 덱을 만들지 못함"), `${c.name}: ${out}`);
  }
});

test("PowerShell 블록도 같은 표본을 만들고, Windows 에서는 PDF 가 나왔을 때만 pdf-ok 를 찍는다", () => {
  const block = fenced("powershell");
  const scripts = (text) => [...text.matchAll(/ -[ec] "([^"]+)"/g)].map((m) => m[1]);
  assert.equal(scripts(block).length, 2);
  assert.deepEqual(scripts(block), scripts(fenced("bash")));
  if (!WIN) return;
  const powershell = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const stubs = `$env:TEMP = $env:BASE
function npm { $env:MODULES }
function node { & $env:NODE_EXE @args }
function snake { Set-Content -LiteralPath ([string]$args[-1]) 'deck' }
function office { $a = [string]$args[-1]; if ($env:OFFICE -eq 'ok' -and (Test-Path $a)) { Set-Content -LiteralPath ($a -replace 'pptx$', 'pdf') 'pdf' } }
`;
  const code = block.replace(/^\$S = .*$/m, "$S = 'office'").replace(/^\$PY = .*$/m, "$PY = 'snake'");
  for (const c of CASES) {
    const out = convert(powershell, ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(stubs + code, "utf16le").toString("base64")], c);
    assert.equal(/^pdf-ok\r?$/m.test(out), c.pdf, `${c.name}: ${out}`);
  }
});

test("4절의 블록이 모두 LibreOffice 가 선택이라는 문장을 완성해 낸다", () => {
  const line = "답에 그대로 옮길 줄: LibreOffice 는 선택이다. 없어도 덱을 만들고 verify_a4p.mjs 로 검증할 수 있고, PDF 와 그림으로 보는 확인만 못 한다.";
  const blocks = [...CHECK.matchAll(/```(?:bash|powershell)\n([\s\S]*?)```/g)].map((m) => m[1]);
  assert.equal(blocks.length, 3);
  for (const b of blocks) assert.ok(b.includes(line), b);
  const versions = spawnSync(BASH, ["--noprofile", "--norc", "-c", `PATH=/usr/bin:/bin; node() { :; }; npm() { :; }; PY=false; SOFFICE=; ${blocks[0]}`], { encoding: "utf8", cwd: root });
  assert.ok(versions.stdout.trim().endsWith(line), versions.stdout + versions.stderr);
});
