'use strict';
/*
 * A command (commands/<name>.md) as a Codex skill. Codex 0.144+ has no custom prompts, so each command is also a skill.
 * Two installs use it:
 *  - npm (banker setup --codex): writes <CODEX_HOME>/skills/banker-<name>/SKILL.md, invoked as $banker-<name>.
 *  - Codex plugin (codex plugin add banker@banker-plugins): scripts/sync-codex-plugin.js writes
 *    codex/command-skills/<name>/SKILL.md in the repo, invoked as $banker:<name>.
 * The command's description becomes the skill's, or the manifest's codexDescription when it has one. Skills Codex
 * names apart (codex/manifest.json codexName: setup-omc is setup-omx there) take their Codex name in the body: whole
 * names only, so omc-patch, payload-mon and .omc/ paths stay. A phrase that says what the renamed skill installs
 * (CODEX_PHRASES) is written for Codex as a whole first: the name alone would send an OMX skill to install OMC. Codex
 * skills get no $ARGUMENTS substitution, so a note says where the arguments come from.
 */
const fs = require('fs');
const path = require('path');

// The line every SKILL.md has right after its frontmatter (scripts/smoke-test.js checks it). Windows PowerShell 5.1 reads a
// UTF-8 file without a BOM in the system code page, so on Korean Windows a skill the model reads itself comes out garbled.
// ASCII, so the line stays readable then. A BOM instead would hide the frontmatter from parsers that want `---` first.
const PS_UTF8_NOTE = "Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`.";
// Follows PS_UTF8_NOTE on the same line, only in the skills whose documents name an exit code other than 0 and 1
// (skillNamesExitCodes; scripts/smoke-test.js checks both ways). Codex on Windows runs `powershell.exe -Command '<command>'`,
// which turns every failing exit code of a native command into 1 (measured, PowerShell 7 too), so a step that tells 2 from 3
// takes the wrong branch.
const PS_EXIT_NOTE = 'PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with `; exit $LASTEXITCODE`. That is the code of the last native command only, so run such a command on its own.';

// An exit code other than 0 and 1 as the documents write it. A digit with a unit (종료 5종, 3절), a time or a version is not one.
const CODE = String.raw`(?:[2-9]|[1-9]\d{1,3})(?![\w:%-]|\.\d|종|절|단계|개|회|초|분|시|일|월|년|번|명|줄|칸|장|건|가지)`;
const MORE = String.raw`\d+[\x60*]*(?:\s*[,/]\s*|\s*(?:과|와|이나|나|또는|or|and)\s+)[\x60*]*`;
const EXIT_CODE = [
  // 종료 3, 종료 1 또는 2, 종료 코드가 2, 끝 코드 4, exit 3, exit code 2, exit(2), rc 127
  String.raw`(?:종료(?: ?(?:코드|값))?|끝 ?코드|\bexit(?:s|ed)?(?: with)?(?: ?(?:code|status))?|\brc)(?:가|는|은|이)?[\s:=*\x60(]{0,4}(?:/b )?(?:${MORE})*${CODE}`,
  // 종료 코드: 0 완료, 1 거부, 2 오류 / 종료 코드 0 은 완료, 1 은 거부. 2 는 오류
  String.raw`(?:종료|끝|\bexit) ?(?:코드|codes?).*(?:[,.:;(]|과|와) ?[\x60*]*${CODE}[\x60*]* ?[\x60(가-힣]`,
  // 3 으로 끝나면, 2 로 멈춘다
  String.raw`(?<![\w.-])${CODE}[\x60*]* ?(?:으로|로) (?:끝[나난남내낸]|멈)`,
].map((p) => new RegExp(p, 'i'));
const CODE_CELL = new RegExp(String.raw`(?<![\w.-])${CODE}`);
const CODE_ITEM = new RegExp(String.raw`^\s*[-*] [\x60*]*(?:${MORE})*${CODE}`);
const cellsOf = (line) => line.trim().replace(/\\\|/g, '').split('|').slice(1, -1).map((c) => c.trim());

// Does this document name an exit code other than 0 and 1: in a sentence, in the exit code column of a table, or in the
// list under a line that ends with 종료 코드?
function namesExitCodes(text) {
  let column = -1, inTable = false, inList = false;
  return text.split(/\r?\n/).some((line) => {
    if (EXIT_CODE.some((re) => re.test(line))) return true;
    const row = /^\s*\|/.test(line);
    if (row && !inTable) column = cellsOf(line).findIndex((c) => /^(?:(?:종료|끝) ?)?코드$|^exit(?: codes?)?$/i.test(c));
    else if (row && column >= 0 && CODE_CELL.test(cellsOf(line)[column] || '')) return true;
    inTable = row;
    if (inList && CODE_ITEM.test(line)) return true;
    inList = /(?:종료|끝) 코드[^0-9]{0,14}$|\bexit codes?:?$/i.test(line) || (inList && /^\s*(?:[-*] .*)?$/.test(line));
    return false;
  });
}

// The same for a skill folder: SKILL.md and its other .md files, but not vendor/ and templates/ (text of others).
function skillNamesExitCodes(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).some((e) => {
    const at = path.join(dir, e.name);
    if (e.isDirectory()) return !['vendor', 'templates', 'node_modules'].includes(e.name) && skillNamesExitCodes(at);
    return e.name.endsWith('.md') && namesExitCodes(fs.readFileSync(at, 'utf8'));
  });
}

// [command text, its Codex text]. scripts/sync-codex-plugin.test.mjs checks that each still occurs in commands/.
const CODEX_PHRASES = [
  ['oh-my-claudecode(또는 `setup-omc` 스킬 / `npm install -g oh-my-claude-sisyphus@latest`)', 'oh-my-codex(OMX)(또는 `setup-omx` 스킬)'],
  ['**setup-omc** — oh-my-claudecode(OMC) 설치/갱신(Codex는 OMX).', '**setup-omx** — oh-my-codex(OMX) 설치/갱신.'],
  ['**setup-hud** — omc_hud 상태표시줄(래퍼 v4, 스킬에 든 파일로 오프라인 설치).', '**setup-hud** — Codex TUI 상태표시줄(`[tui] status_line`)을 OMX 프리셋으로. 같은 머신의 Claude Code omc_hud 래퍼(v4)를 고르면 스킬에 든 파일로 오프라인 설치.'],
];

// The skill names an earlier banker gave Codex and this version does not use, from codex/manifest.json: the ones a surface
// had before (formerCodexNames) and the ones with no surface left (retired).
function goneCodexNames(m) {
  return [...(m.retired || []), ...m.surfaces.flatMap((s) => s.formerCodexNames || [])];
}

function codexNames(text, rename) {
  const keys = Object.keys(rename || {}).sort((a, b) => b.length - a.length);
  if (!keys.length) return text;
  const re = new RegExp(`(?<![A-Za-z0-9_-])(${keys.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![A-Za-z0-9_-])`, 'g');
  return text.replace(re, (k) => rename[k]);
}

function commandSkillText(text, name, invoke, { description, rename } = {}) {
  const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  const desc = fm && fm[1].match(/^description:\s*(.*)$/m);
  const raw = fm ? text.slice(fm[0].length) : text;
  const body = codexNames(rename ? CODEX_PHRASES.reduce((t, [from, to]) => t.split(from).join(to), raw) : raw, rename);
  const note = '> Codex: 이 명령은 스킬로 설치됐다. 본문의 `$ARGUMENTS`, `$1` 은 사용자가 `' + invoke + '` 뒤에 쓴 글이다.\n\n';
  const line = description ? JSON.stringify(description) : (desc ? desc[1] : '""');
  return `---\nname: ${name}\ndescription: ${line}\n---\n\n${PS_UTF8_NOTE}${namesExitCodes(body) ? ` ${PS_EXIT_NOTE}` : ''}\n\n${note}${body}`;
}

// A SKILL.md with its frontmatter name set (added first when missing) and, when given, its description: only those
// two lines change, and the file's line ends stay. The description is written as a JSON string, which YAML reads as a
// double-quoted one. A file without frontmatter comes back as it is.
function codexFrontmatter(src, name, description) {
  const fm = src.match(/^---(\r?\n)([\s\S]*?)(\r?\n)---/);
  if (!fm) return src;
  let block = fm[2];
  block = /^name:.*$/m.test(block) ? block.replace(/^name:.*$/m, () => `name: ${name}`) : `name: ${name}${fm[1]}${block}`;
  if (description) block = block.replace(/^description:.*$/m, () => `description: ${JSON.stringify(description)}`);
  return `${src.slice(0, fm.index)}---${fm[1]}${block}${fm[3]}---${src.slice(fm.index + fm[0].length)}`;
}

module.exports = { PS_UTF8_NOTE, PS_EXIT_NOTE, namesExitCodes, skillNamesExitCodes, commandSkillText, codexNames, codexFrontmatter, goneCodexNames, CODEX_PHRASES };
