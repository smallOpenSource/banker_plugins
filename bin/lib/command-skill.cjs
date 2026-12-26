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
// The line every SKILL.md has right after its frontmatter (scripts/smoke-test.js checks it). Windows PowerShell 5.1 reads a
// UTF-8 file without a BOM in the system code page, so on Korean Windows a skill the model reads itself comes out garbled.
// ASCII, so the line stays readable then. A BOM instead would hide the frontmatter from parsers that want `---` first.
const PS_UTF8_NOTE = "Windows PowerShell: read UTF-8 text files (this skill's and most of the user's) with `Get-Content -Encoding UTF8` and write them with your file tool. The defaults of `Get-Content`, `Set-Content` and `>` break Korean text in them. A user's file that comes out garbled that way is likely in the system code page (CP949 on Korean Windows): read it with `-Encoding Default`.";
// The line with the exit code part. Codex on Windows runs `powershell.exe -Command '<command>'`, which turns every failing exit code of a
// native command into 1 (measured, PowerShell 7 too), so a step that tells 2 from 3 takes the wrong branch.
const PS_EXIT_NOTE = `${PS_UTF8_NOTE} PowerShell here can report any failing exit code as 1. When a step below depends on the exit code, end the command with \`; exit $LASTEXITCODE\`. That is the code of the last native command only, so run such a command on its own.`;
// The line as it is now. A model that read the file garbled went on with what it could read (a session on Windows), so the line
// starts with reading it again. scripts/verification.mjs still knows the two lines before it.
const PS_NOTE = `If the Korean in this file looks garbled, read this file again with \`Get-Content -Encoding UTF8\` before you go on. ${PS_EXIT_NOTE}`;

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
  return `---\nname: ${name}\ndescription: ${line}\n---\n\n${PS_NOTE}\n\n${note}${body}`;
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

module.exports = { PS_UTF8_NOTE, PS_EXIT_NOTE, PS_NOTE, commandSkillText, codexNames, codexFrontmatter, goneCodexNames, CODEX_PHRASES };
