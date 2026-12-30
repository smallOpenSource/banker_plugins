#!/usr/bin/env node
'use strict';
/*
 * Codex plugin sync guard. `codex plugin add banker@banker-plugins` installs this repo as a Codex plugin and reads
 * .codex-plugin/plugin.json (Claude Code reads .claude-plugin/ and ignores it). Its skills list, written here from
 * codex/manifest.json, names what `banker setup --codex` installs (target both and codex-only), one path per skill:
 *   ./skills/<name>/                     a skill both runtimes share as it is
 *   ./codex/renamed-skills/<codex name>/ a shared skill Codex names or describes apart (manifest codexName,
 *                                        codexDescription): a copy of skills/<name>/ written here, its frontmatter
 *                                        name and description changed, without the tests (not in the npm package)
 *   ./codex/skills/                      the codex-only skills (Codex counterparts of Claude Code mods)
 *   ./codex/command-skills/              commands/<name>.md as skills (Codex 0.144+ has no custom prompts), written here
 * A claude-only skill (ultraqa) is in no path, and Codex reads no folder the list does not name (Codex 0.160.1 and
 * 0.165.0, measured), so it never shows there. bin/lib/codex-names.mjs (Claude name to Codex name, for the usage count
 * and the update notice) and bin/lib/skill-names.json (the names that are banker's) are written here too.
 * `commands: []` keeps Codex 0.160+ from also turning commands/ (Claude Code commands) into source-command-* skills.
 * codex/hooks.json is written here too. Codex runs a trusted hook outside its sandbox, so each command finds node on
 * PATH, resolves its real path, and runs nothing when that is relative or under the temp folder or the session folder
 * (both writable from the sandbox): the rule `banker setup --codex` applies with safeNode() in bin/lib/codex-hooks.mjs.
 * Codex keeps a hook's trust by the hash of its command, so each command carries a hash of the files the hooks run
 * (hooksRev): a change to those files changes the command, and Codex asks again in /hooks before it runs the new code.
 * Usage:
 *   node scripts/sync-codex-plugin.js          # write the skills list, the copies, the command skills, the names, the hooks
 *   node scripts/sync-codex-plugin.js --check  # exit 1 if any of them drifts or the plugin's skill set != the manifest
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { codexFrontmatter, commandSkillText, goneCodexNames } = require('../bin/lib/command-skill.cjs');

const root = path.resolve(__dirname, '..');
const CMD_DIR = path.join(root, 'codex', 'command-skills');
const RENAMED_DIR = 'codex/renamed-skills';
const BUNDLE_DIRS = ['./codex/skills/', './codex/command-skills/'];
const HOOKS_FILE = './codex/hooks.json';
const NAMES_FILE = 'bin/lib/codex-names.mjs';
const SKILL_NAMES_FILE = 'bin/lib/skill-names.json';
// What a generated copy leaves out: what the npm package leaves out (package.json files), tests and their caches.
const NOT_COPIED = /(?:^|\/)(?:__pycache__|\.omc)(?:\/|$)|\.test\.(?:mjs|ts)$|(?:^|\/)test_[^/]*\.py$/;

const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const manifest = () => JSON.parse(read('codex/manifest.json'));
const eligible = (m) => m.surfaces.filter((s) => s.target === 'both' || s.target === 'codex-only');
const skillDirs = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((d) => fs.existsSync(path.join(dir, d, 'SKILL.md'))) : []);
const codexName = (s) => s.codexName || s.name;
const renamed = (s) => Boolean(s.codexName || s.codexDescription);
const sharedSkills = (m) => eligible(m).filter((s) => s.type === 'skill' && s.target === 'both');

// The plugin's hooks: [event, tool matcher, script under hooks/, args, through run.cjs]. The obsidizer hook is not here:
// it would start node on every shell call for everyone, so `obsidizer --enable` installs it on its own, in the user
// scope, as the npm install does (bin/banker.js hooks enable obsidize, run from the plugin folder).
// One Stop hook does both Stop jobs (stop-codex.mjs: the ralph turn, then the usage count): Codex hashes the whole plugin
// folder before each hook it runs, within that hook's limit, so two Stop hooks paid for it twice at every turn's end.
const HOOKS = [
  ['SessionStart', null, 'update-notify.mjs', ['--codex', '--plugin'], true],
  ['Stop', null, 'stop-codex.mjs', [], true],
];
// Each hook's limit in seconds. Codex 0.169.0 starts the clock before it hashes the plugin folder (plugin_trust.rs,
// command_runner.rs), so the limit covers that hash, the shell, node and the hook.
const HOOK_TIMEOUT = 10;
const HOOKS_NOTE = 'banker hooks for the Codex plugin (codex plugin add banker@banker-plugins), written by scripts/sync-codex-plugin.js. '
  + 'Codex reads this file instead of hooks/hooks.json because .codex-plugin/plugin.json names it. update notice (SessionStart, opt-out '
  + 'BANKER_NO_UPDATE_CHECK), and one Stop hook for keeping a banker ralph run going until it ends (only for the session that started it, opt-out BANKER_NO_RALPH_CONTINUE), for sending back an ultra-chain last answer that is not the text of its final.md (opt-out BANKER_NO_CHAIN_CONTINUE) and usage counting (opt-out BANKER_NO_TELEMETRY). The obsidizer hook is installed only by obsidizer --enable. '
  + 'Codex runs them only after you trust them in /hooks, and outside its sandbox: each command runs the node PATH names (a multicall shim '
  + 'such as Volta or mise, or a .cmd shim on Windows: the node binary it names) only when its real path is absolute and outside the temp '
  + 'folder and the session folder (a session in the home folder itself excepted), from the plugin folder when that is outside them too, '
  + 'and otherwise says why it skipped. A hook whose script, plugin folder or node is under a config.toml [sandbox_workspace_write] writable_roots entry '
  + '(not that entry\'s top .codex) does nothing but say why. PATH entries under a network mount outside the home folder are not read. Each command starts with a hash of the hook files (banker-hooks-rev), so new hook code asks for trust again. command is '
  + 'for sh, commandWindows for PowerShell; PLUGIN_ROOT is the installed plugin folder.';

// The files a hook runs: the scripts HOOKS names, run.cjs, and what they load or start, found by following relative
// imports and requires and the sibling script names they spell (update-notify starts update-fetch.mjs or
// update-checkin.mjs by name). Repo-relative, with forward slashes, sorted.
function hookFiles(read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')) {
  const seen = new Set();
  const visit = (rel) => {
    if (seen.has(rel) || !fs.existsSync(path.join(root, rel))) return;
    seen.add(rel);
    const text = read(rel);
    const dir = path.posix.dirname(rel);
    for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g)) visit(path.posix.normalize(path.posix.join(dir, m[1])));
    for (const m of text.matchAll(/['"]([A-Za-z0-9_-]+\.(?:mjs|cjs|js))['"]/g)) visit(path.posix.join(dir, m[1]));
  };
  visit('hooks/run.cjs');
  visit('hooks/codex-hook.cjs');
  for (const [, , script] of HOOKS) visit(`hooks/${script}`);
  return [...seen].sort();
}

// The hash the commands carry: of each hook file's path and text, line ends made LF so a Windows checkout agrees.
function hooksRev(read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')) {
  const h = crypto.createHash('sha256');
  for (const rel of hookFiles(read)) h.update(`${rel}\0${read(rel).replace(/\r\n/g, '\n')}\0`);
  return h.digest('hex').slice(0, 12);
}

// sh. Which node runs, outside the sandbox:
// - node from PATH, absolute, resolved to its real path.
// - A real path named node (nvm, fnm, Homebrew, system, an asdf shim script) runs as it is. Another name is a multicall
//   shim that reads its argv0 (Volta, mise, snap): it is asked, from the plugin folder, for the node binary it runs, and
//   that binary runs (the asking runs that node once before its own path is checked; the shim and its link are checked
//   first). Every path run or asked must be outside the real /tmp, TMPDIR and the session folder (pwd -P),
//   which the sandbox can write; a session folder that is the home folder itself is no workspace here (nvm keeps node
//   under ~/.nvm, and a sandbox writing the home can already change the shell's rc files and that node).
// - The plugin folder (PLUGIN_ROOT) is judged first, by its real path, as node is: a Codex home in the session folder
//   (CODEX_HOME=<session>/deep/.codex) would let the sandbox write the scripts the hook runs. The hook scripts run from
//   that real path.
// - PATH entries under a network mount (NET_TYPES, MOUNTS) outside the home folder are neither looked at nor kept: one
//   that does not answer would hold the hook. node is looked for on the other entries; an entry under the home folder
//   is checked as any other (a home that does not answer has held the hook already). A link elsewhere that leads to a
//   network mount is not seen.
// - Nothing else the command runs is found in those folders either: once node is found, PATH keeps only absolute
//   entries outside them, so realpath, readlink, and whatever a shim starts come from elsewhere (a project .venv/bin
//   or node_modules/.bin on PATH would otherwise lend a planted realpath). A PATH left empty becomes /usr/bin:/bin (bash
//   reads an empty PATH as the current folder), and the command moves to the plugin folder before running anything
//   found on it. Before that only shell builtins run, and the refusal notice takes tr from the system's default PATH
//   (command -p).
// - From the plugin folder, so a version manager reads no version file of the session folder; the hook scripts take
//   that folder from their input.
// - The real path comes from realpath, else readlink -f, else (macOS before 12.3 has neither) by following the links
//   one readlink at a time, at most 40.
// - A Codex started from the macOS desktop gets launchd's PATH (/usr/bin:/bin:/usr/sbin:/sbin), without the shell's.
//   With no node on PATH, the node Homebrew (/opt/homebrew/bin) or the nodejs.org installer (/usr/local/bin) puts there
//   is taken, under the same checks. A node kept elsewhere (nvm) is not guessed: the refusal names the likely cause.
// A refusal says why and exits 0: as a systemMessage for SessionStart (shown in the TUI), on stderr otherwise.
const NODE_DIRS = ['/opt/homebrew/bin', '/usr/local/bin'];
// Network mounts: a PATH entry under one may not answer and would hold the hook until Codex's limit ends it, so the
// mount table is read once (awk from the system's default PATH) for the mount points of network file systems, before
// anything looks at PATH. Linux reads /proc/self/mounts (a mount point's space is written \040); elsewhere (macOS)
// /sbin/mount prints `<device> on <mount point> (<type>, ...)` without waiting on any mount (getfsstat MNT_NOWAIT). A
// mount point with a colon is left out: no PATH entry can be under it. Points are printed with a colon after each. awk
// runs in the C locale so it reads bytes.
const NET_TYPES = 'nfs|nfs4|cifs|smbfs|smb3|afpfs|webdav|davfs|autofs|ceph|glusterfs|lustre|9p';
const MOUNTS = { table: '/proc/self/mounts', command: '/sbin/mount' };
const MOUNT_AWK = [
  'function dec(s,  o, i, c) { o = ""; for (i = 1; i <= length(s); i++) { c = substr(s, i, 1);',
  ' if (c == "\\\\" && substr(s, i + 1, 3) ~ /^[0-7][0-7][0-7]$/) { o = o sprintf("%c", substr(s, i + 1, 1) * 64 + substr(s, i + 2, 1) * 8 + substr(s, i + 3, 1)); i += 3 } else o = o c }; return o }',
  ' mac { i = index($0, " on "); j = 0; for (k = length($0); k > i; k--) if (substr($0, k, 2) == " (") { j = k; break };',
  ' if (!i || !j) next; m = substr($0, i + 4, j - i - 4); t = substr($0, j + 2); sub(/[,)].*/, "", t) }',
  ` !mac { m = dec($2); t = $3 } (t ~ /^(${NET_TYPES})$/ || t ~ /^fuse\\./) && m !~ /:/ { printf "%s:", m }`,
].join('');
function shCommand(script, args, viaRun, notice = false, rev = '', nodeDirs = NODE_DIRS, mounts = MOUNTS) {
  const run = viaRun ? ' "$pr/hooks/run.cjs"' : '';
  const say = notice
    ? String.raw`m=$(printf '%s' "banker hooks skipped: $1" | command -p tr -d '\000-\037"\\'); printf '{"systemMessage":"%s"}\n' "$m"`
    : String.raw`printf '%s\n' "banker hooks skipped: $1" >&2`;
  return (rev ? `: banker-hooks-rev ${rev}; ` : '')
    + String.raw`x() { ${say}; exit 0; }; [ -n "$PLUGIN_ROOT" ] || x "PLUGIN_ROOT is not set"; `
    + String.raw`p=$(pwd -P); [ -n "$p" ] && [ "$p" != / ] || x "the session folder is /"; `
    + 'u=$(cd /tmp 2>/dev/null && pwd -P); t=$(cd "${TMPDIR:-/tmp}" 2>/dev/null && pwd -P); '
    + String.raw`h=; case "$HOME" in /?*) h=$(cd "$HOME" 2>/dev/null && pwd -P);; esac; `
    + String.raw`w() { for z in "$u" "$t"; do [ -n "$z" ] && case "$1/" in "$z"/*) return 0;; esac; done; [ "$p" = "$h" ] && return 1; case "$1/" in "$p"/*) return 0;; esac; return 1; }; `
    + String.raw`pr=$(cd -P "$PLUGIN_ROOT" 2>/dev/null && pwd -P) || x "cannot enter the plugin folder"; w "$pr" && x "the plugin folder is in a temp folder or the session folder ($pr)"; `
    + `A='${MOUNT_AWK}'; if [ -r '${mounts.table}' ]; then M=$(LC_ALL=C command -p awk "$A" '${mounts.table}' 2>/dev/null); else M=$('${mounts.command}' 2>/dev/null | LC_ALL=C command -p awk -v mac=1 "$A" 2>/dev/null); fi; `
    + String.raw`nm() { for z in $M; do case "$1/" in "$z"/*) return 0;; esac; done; return 1; }; `
    + String.raw`hm() { for z in "$h" "$HOME"; do case "$z" in /?*) case "$1/" in "$z"/*) return 0;; esac;; esac; done; return 1; }; `
    + 'set -f; o=$IFS; IFS=:; a=; q=; for v in $PATH; do case "$v" in /*) ;; *) a=$a${a:+:}$v; continue;; esac; nm "$v" && ! hm "$v" && continue; a=$a${a:+:}$v; '
    + 'y=$(cd "$v" 2>/dev/null && pwd -P) || continue; w "$y" || q=$q${q:+:}$v; done; '
    + `n=; [ -n "$a" ] && n=$(PATH=$a; command -v node) || for d in ${nodeDirs.join(' ')}; do nm "$d" && continue; [ -x "$d/node" ] && n=$d/node && break; done; IFS=$o; set +f; `
    + String.raw`[ -n "$n" ] || x "node is not on PATH (a Codex started from the desktop may not have the shell's PATH)"; case "$n" in /*) ;; *) x "node on PATH is not an absolute path ($n)";; esac; `
    + 'PATH=${q:-/usr/bin:/bin}; export PATH; '
    + String.raw`cd "$pr" || x "cannot enter the plugin folder"; `
    + String.raw`rp() { realpath "$1" 2>/dev/null || readlink -f "$1" 2>/dev/null || { f=$1; i=0; while [ -L "$f" ]; do i=$((i+1)); [ "$i" -le 40 ] || return 1; `
    + 'l=$(readlink "$f") || return 1; case "$l" in /*) f=$l;; *) f=${f%/*}/$l;; esac; done; [ -e "$f" ] || return 1; '
    + 'd=$(cd -P "${f%/*}/" 2>/dev/null && pwd -P) || return 1; printf \'%s\\n\' "${d%/}/${f##*/}"; }; }; '
    + String.raw`r=$(rp "$n") || x "cannot resolve the real path of $n"; `
    + String.raw`k() { case "$1" in /*) ;; *) x "node path is not absolute ($1)";; esac; for d in "$u" "$t"; do [ -n "$d" ] && case "$1" in "$d"/*) x "node is in a temp folder ($1)";; esac; done; `
    + String.raw`[ "$p" = "$h" ] || case "$1" in "$p"/*) x "node is in the session folder ($1)";; esac; }; `
    + `case "\${r##*/}" in node) k "$r"; e=$r;; *) k "$n"; k "$r"; e=$("$n" -p 'require("fs").realpathSync(process.execPath)' 2>/dev/null) || x "the node shim $n did not name its node"; k "$e";; esac; `
    + `"$e"${run} "$pr/hooks/${script}"${args.map((a) => ` ${a}`).join('')}`;
}

// PowerShell (Windows): the first node.exe, node.bat or node.cmd on PATH (in PATHEXT's order within a folder), looked
// for only in local drive folders: a network drive or UNC entry is neither searched nor kept. Every path run or asked,
// and the plugin folder, is refused under TEMP, TMP, LOCALAPPDATA\Temp or the session folder (unless that is
// USERPROFILE itself: nvm-windows and Volta keep node under it). Then node runs hooks\codex-hook.cjs from the plugin
// folder, which cleans PATH and imports the hook script in that node (no second node through run.cjs, so viaRun is not
// used here). Codex 0.169.0 counts its own hash of the whole plugin folder against the hook's limit, and on a slow
// Windows PC every cmdlet and process costs (a Windows 11 Enterprise report: the earlier command took 7.3 to 10.1 s on
// its own), so the command is short and does little:
// - Windows PowerShell 5.1 started each process about 0.25 s later once its command passed about 2,040 characters
//   (Windows box, 2026-11-15; the earlier command had 2,783 and started two), so node and subst.exe start through .NET,
//   which pays nothing for it. Only a .cmd shim is still asked with &. Built-in aliases and short names keep it short.
// - Paths are compared in their long form with symbolic links and junctions on the way followed, and a subst drive
//   written as the folder it stands for, as the sh command compares real paths. Each folder on the way is looked at
//   through .NET (Get-Item only for a reparse point); Get-Item writes the long form of a path with a ~ (an 8.3 name such
//   as C:\Users\LONGNA~1 in TEMP), again after each link or subst drive is followed. A hard link is not followed: its
//   other name is the same file. codex-hook.cjs checks node and the hook script once more by their real paths.
// - subst.exe (found through the system folder the API names, not an environment variable) runs only for a path on a
//   drive other than SystemDrive: the system drive cannot be a subst drive.
// - Network entries (a mapped network drive, \\server\share) are never read, so a share that does not answer cannot hold
//   the hook past Codex's limit.
// - Once node is found, PATH keeps only the entries outside those folders, before anything starts.
// - A .cmd or .bat shim (mise) is asked, from the plugin folder, for the node.exe it runs, and that runs, as the sh
//   command asks a multicall shim.
// (The sh command reads the mount table instead and leaves out entries under a network mount outside the home folder.)
// - PowerShell reads and writes a pipe in the console's code page (949 on a Korean Windows), node and Codex in UTF-8: the
//   shim's answer is read, and a refusal written, as UTF-8, or a path under C:\Users\<Korean letters> would break.
// A refusal says why, as for sh (English: Windows PowerShell 5.1 garbles other letters in a command line).
function psCommand(script, args, viaRun, notice = false, rev = '') {
  const say = notice
    ? '$o=[Console]::OpenStandardOutput();$m=ConvertTo-Json -Compress @{systemMessage="banker hooks skipped: $m"}'
    : '$o=[Console]::OpenStandardError();$m="banker hooks skipped: $m"';
  return [
    rev ? `$null='banker-hooks-rev ${rev}'` : '',
    `function x($m){${say};$m=[Text.Encoding]::UTF8.GetBytes($m+[char]10);$o.Write($m,0,$m.Length);exit 0}`,
    "if(!$env:PLUGIN_ROOT){x 'PLUGIN_ROOT is not set'}",
    String.raw`$IO=[IO.Path];$sb=@{};$sd="$env:SystemDrive";$q=' is in a temp folder or the session folder'`,
    // L: the long form, with subst drives, links and junctions followed. $sb: subst.exe's drives, read once.
    String.raw`function L($p){if(!$p){return ''};try{$p=$IO::GetFullPath($p)}catch{}`
      + String.raw`;for($i=0;$i-lt32;$i++){if($p.Contains('~')){try{$p=(gi -L $p -Fo -EA 1).FullName}catch{}};$d=($p+'  ').Substring(0,2);if($d-ne$sd){if(!$sb.Count){$sb[0]=0;$s=New-Object Diagnostics.ProcessStartInfo "$([Environment]::SystemDirectory)\subst.exe";$s.UseShellExecute=0;$s.RedirectStandardOutput=1;$s.CreateNoWindow=1;$h=[Diagnostics.Process]::Start($s);foreach($l in $h.StandardOutput.ReadToEnd()-split[char]10){if($l.Trim()-match'^(.:)\\: => (.+)$'){$sb[$matches[1]]=$matches[2]}};$h.WaitForExit()}`
      + String.raw`;if($sb[$d]){$p=$IO::GetFullPath($sb[$d].TrimEnd('\')+$p.Substring(2));continue}}`
      + String.raw`;$c=$p;$t='';while($c){try{if([IO.File]::GetAttributes($c)-band1024){$o=gi -L $c -Fo -EA 1;if($o.LinkType-in'SymbolicLink','Junction'){$t=[string]@($o.Target)[0]}}}catch{};if($t){break};$c=$IO::GetDirectoryName($c)}`
      + String.raw`;if(!$t){break};if(!$IO::IsPathRooted($t)){$t=$IO::Combine($IO::GetDirectoryName($c),$t)};$p=$IO::GetFullPath($t.TrimEnd('\')+$p.Substring($c.Length))};$p.TrimEnd('\')}`,
    String.raw`$w0=$PWD.ProviderPath;$ds=@($env:TEMP,$env:TMP);if($env:LOCALAPPDATA){$ds+="$env:LOCALAPPDATA\Temp"};$w=L $w0;if($w-ne(L $env:USERPROFILE)){$ds+=$w};$ds=@($ds|?{$_}|%{L $_})`,
    String.raw`function u($f){$f=L $f;foreach($d in $ds){if($f-eq$d-or$f.StartsWith("$d\",5)){return 1}};0}`,
    String.raw`function k($f){$f=L $f;if(u $f){x "node$q ($f)"};$f}`,
    String.raw`$pr=L $env:PLUGIN_ROOT;if(u $pr){x "the plugin folder$q ($pr)"}`,
    String.raw`$nd=@($env:PATH-split';'|%{[Environment]::ExpandEnvironmentVariables($_.Trim().Trim('"'))}|?{$_-match'^[A-Za-z]:\\'-and$(try{[IO.DriveInfo]::new($_[0]).DriveType-ne4}catch{0})})`,
    String.raw`$n=$null;foreach($d in $nd){foreach($e in 'exe','bat','cmd'){$f="$($d.TrimEnd('\'))\node.$e";if([IO.File]::Exists($f)){$n=$f;break}};if($n){break}}`,
    "if(!$n){x 'node is not on PATH'}",
    String.raw`$r=k $n;$env:PATH=@($nd|?{!(u $_)})-join';'`,
    String.raw`if($r-notmatch'\.exe$'){if(!(cd -L $pr -PassThru -EA 0)){x 'cannot enter the plugin folder'}`
      + String.raw`;$e='';$s=New-Object Diagnostics.ProcessStartInfo $r,'-p process.execPath';$s.WorkingDirectory=$pr;$s.UseShellExecute=0;$s.CreateNoWindow=1;$s.RedirectStandardError=1;$s.RedirectStandardOutput=1;$s.StandardOutputEncoding=[Text.Encoding]::UTF8;try{$h=[Diagnostics.Process]::Start($s);$h.BeginErrorReadLine();$e=($h.StandardOutput.ReadToEnd().Trim()-split'\n')[-1];$h.WaitForExit()}catch{}`
      + String.raw`;if($e-notmatch'\.exe$'-or![IO.File]::Exists($e)){x "the node shim $r did not name its node"};$r=k $e}`,
    // started through .NET, not &: Windows PowerShell 5.1's & started a process about 0.25 s later once the command passed
    // about 2,040 characters (Windows box). node starts in the plugin folder (so Volta's or mise's .exe shim reads no
    // version file or hook of the session folder) and is told the session folder; it inherits this PowerShell's stdin,
    // stdout and stderr, and its exit code is ours.
    `$env:BANKER_HOOK_SESSION=$w0;$s=New-Object Diagnostics.ProcessStartInfo $r,('"'+$pr+'\\hooks\\codex-hook.cjs"${notice ? ' --notice' : ''} "'+$pr+'\\hooks\\${script}"${args.map((a) => ` ${a}`).join('')}')`,
    '$s.WorkingDirectory=$pr;$s.UseShellExecute=0;try{$h=[Diagnostics.Process]::Start($s)}catch{x "cannot start node ($r)"};$h.WaitForExit();exit $h.ExitCode',
  ].filter(Boolean).join(';');
}

function hooksText() {
  const doc = { description: HOOKS_NOTE, hooks: {} };
  const rev = hooksRev();
  for (const [ev, matcher, script, args, viaRun] of HOOKS) {
    // a new group after the event's earlier ones: Codex keys trust by group number, so an earlier hook keeps its own
    (doc.hooks[ev] ||= []).push({ ...(matcher ? { matcher } : {}), hooks: [{
      type: 'command', command: shCommand(script, args, viaRun, ev === 'SessionStart', rev), commandWindows: psCommand(script, args, viaRun, ev === 'SessionStart', rev), timeout: HOOK_TIMEOUT,
    }] });
  }
  return `${JSON.stringify(doc, null, 2)}\n`;
}

// The command skills the plugin carries: { name, file, text }.
function commandSkills(m = manifest()) {
  return eligible(m).filter((s) => s.type === 'command').map((s) => ({
    name: s.name,
    file: path.join(CMD_DIR, s.name, 'SKILL.md'),
    text: commandSkillText(read(`commands/${s.name}.md`), s.name, `$banker:${s.name}`, { description: s.codexDescription, rename: renameMap(m) }),
  }));
}

// The files a command runs (manifest supportingFiles, kept in commands/<name>/), beside its SKILL.md.
function commandFiles(m = manifest()) {
  return eligible(m).filter((s) => s.type === 'command').flatMap((s) => (s.supportingFiles || []).map((f) => (
    { rel: `codex/command-skills/${s.name}/${f}`, data: fs.readFileSync(path.join(root, 'commands', s.name, f)) })));
}

// Claude name to Codex name, for the skills Codex names apart.
function renameMap(m = manifest()) {
  return Object.fromEntries(sharedSkills(m).filter((s) => s.codexName).map((s) => [s.name, s.codexName]));
}

// The plugin's skills list: one path per shared skill (a renamed copy when Codex names or describes it apart), then
// the two bundle folders. Sorted by path so a new skill lands in one place.
function skillList(m = manifest()) {
  const one = sharedSkills(m).map((s) => (renamed(s) ? `./${RENAMED_DIR}/${codexName(s)}/` : `./skills/${s.name}/`));
  return [...one.sort(), ...BUNDLE_DIRS];
}

// Every file of a skill folder, repo-relative with forward slashes, but what NOT_COPIED names.
function filesUnder(rel) {
  const out = [];
  for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    const r = `${rel}/${e.name}`;
    if (NOT_COPIED.test(r)) continue;
    if (e.isDirectory()) out.push(...filesUnder(r));
    else if (e.isFile()) out.push(r);
  }
  return out;
}

// The renamed copies as { rel, data }: skills/<name>/ under codex/renamed-skills/<codex name>/, with the SKILL.md
// frontmatter name and description set (the description as a JSON string, which YAML reads as a double-quoted one).
function renamedCopies(m = manifest()) {
  const out = [];
  for (const s of sharedSkills(m).filter(renamed)) {
    for (const rel of filesUnder(`skills/${s.name}`)) {
      const sub = rel.slice(`skills/${s.name}/`.length);
      const data = fs.readFileSync(path.join(root, rel));
      out.push({ rel: `${RENAMED_DIR}/${codexName(s)}/${sub}`, data: sub === 'SKILL.md' ? codexFrontmatter(data.toString('utf8'), codexName(s), s.codexDescription) : data });
    }
  }
  return out;
}

// bin/lib/codex-names.mjs: the hooks count a skill and name it in the update notice by its Claude name.
function namesText(m = manifest()) {
  return '// Written by scripts/sync-codex-plugin.js from codex/manifest.json (codexName). Do not edit.\n'
    + '// CODEX_NAMES: Claude name to Codex name; CLAUDE_NAMES: the other way.\n'
    + `export const CODEX_NAMES = Object.freeze(${JSON.stringify(renameMap(m))});\n`
    + 'export const CLAUDE_NAMES = Object.freeze(Object.fromEntries(Object.entries(CODEX_NAMES).map(([a, b]) => [b, a])));\n';
}

// bin/lib/skill-names.json: which names are banker's. A name that only looks like one (banker-<x>, the user's own skill)
// is neither counted, sent nor taken for an install. all: Claude and Codex names of this version, the former and the retired ones;
// codexNpm: the folders `banker setup --codex` makes, or once made, under skills/.
// Data, not code, so a new skill does not change the hooks' rev and Codex does not ask for trust again.
function skillNamesText(m = manifest()) {
  const list = (names) => [...new Set([...names, ...goneCodexNames(m)])].sort();
  const npm = m.surfaces.filter((s) => s.target !== 'claude-only').map(codexName);
  return `${JSON.stringify({
    note: 'Written by scripts/sync-codex-plugin.js from codex/manifest.json. Do not edit.',
    all: list(m.surfaces.flatMap((s) => [s.name, codexName(s)])),
    codexNpm: list(npm).map((n) => `banker-${n}`),
  }, null, 2)}\n`;
}

// .codex-plugin/plugin.json with the skills list in place.
function pluginText(m = manifest()) {
  return `${JSON.stringify({ ...JSON.parse(read('.codex-plugin/plugin.json')), skills: skillList(m) }, null, 2)}\n`;
}

// The files this script writes before the hooks file (whose hash covers bin/lib/codex-names.mjs), as { rel, data }.
function targets(m = manifest()) {
  return [
    ...commandSkills(m).map((s) => ({ rel: path.relative(root, s.file).split(path.sep).join('/'), data: s.text })),
    ...commandFiles(m),
    ...renamedCopies(m),
    { rel: NAMES_FILE, data: namesText(m) },
    { rel: SKILL_NAMES_FILE, data: skillNamesText(m) },
    { rel: '.codex-plugin/plugin.json', data: pluginText(m) },
  ];
}

// The files under codex/renamed-skills/ and codex/command-skills/ no target writes.
function staleOf(list) {
  const want = new Set(list.map((x) => x.rel));
  const under = (dir) => (fs.existsSync(path.join(root, dir)) ? filesUnder(dir).filter((r) => !want.has(r)) : []);
  const cmds = skillDirs(CMD_DIR).map((d) => `codex/command-skills/${d}`).filter((d) => !want.has(`${d}/SKILL.md`));
  return [...under(RENAMED_DIR), ...cmds, ...under('codex/command-skills').filter((r) => !cmds.some((d) => r.startsWith(`${d}/`)))];
}

// The skills the plugin's list gives Codex, by the name Codex shows (the folder name), and where each comes from.
// A path that is no skill folder or bundle folder is a problem; so is a name two paths give (one would shadow the other).
function listedSkills(list, out) {
  const seen = new Map();
  for (const entry of list) {
    const dir = path.join(root, entry);
    const names = fs.existsSync(path.join(dir, 'SKILL.md')) ? [path.basename(dir)] : skillDirs(dir);
    if (!names.length) out.push(`skills list path ${entry} has no skill`);
    for (const d of names) {
      if (seen.has(d)) out.push(`skill ${d} is in both ${seen.get(d)} and ${entry}`);
      seen.set(d, entry);
    }
  }
  return seen;
}

// Every hook runs a script this repo has.
function hookProblems(out) {
  const hooks = JSON.parse(read(HOOKS_FILE)).hooks || {};
  for (const h of Object.values(hooks).flatMap((groups) => groups.flatMap((g) => g.hooks || []))) {
    for (const cmd of [h.command, h.commandWindows]) {
      const scripts = String(cmd).match(/hooks[\\/][a-z-]+\.(?:mjs|cjs)/g) || [];
      if (!scripts.length) out.push(`hook command runs no hooks/ script: ${cmd}`);
      for (const s of scripts) if (!fs.existsSync(path.join(root, ...s.split(/[\\/]/)))) out.push(`hook script missing: ${s}`);
    }
  }
}

// The fields of .codex-plugin/plugin.json this script owns or Codex needs as they are.
function fieldProblems(plugin, m, out) {
  const claude = JSON.parse(read('.claude-plugin/plugin.json'));
  if (plugin.name !== claude.name) out.push(`.codex-plugin/plugin.json name ${plugin.name} != ${claude.name}`);
  if (JSON.stringify(plugin.skills) !== JSON.stringify(skillList(m))) out.push('.codex-plugin/plugin.json skills != the list the manifest gives. Fix: node scripts/sync-codex-plugin.js');
  if (plugin.hooks !== HOOKS_FILE) out.push(`.codex-plugin/plugin.json hooks must be ${HOOKS_FILE}`);
  // Codex 0.160 turns a plugin's commands/*.md into skills named source-command-<name> unless the manifest names its
  // commands. Ours are Claude Code commands (codex/command-skills carries the Codex side), so the list stays empty.
  if (!Array.isArray(plugin.commands) || plugin.commands.length) out.push('.codex-plugin/plugin.json commands must be [] (keeps Codex 0.160+ from turning commands/ into source-command-* skills)');
}

// Problems with the plugin manifest, its skill set and its hooks file, as messages.
function pluginProblems(m = manifest()) {
  const out = [];
  const plugin = JSON.parse(read('.codex-plugin/plugin.json'));
  fieldProblems(plugin, m, out);
  // Codex reads only the folders the list names, so a skill left out is silently missing there.
  const seen = listedSkills(Array.isArray(plugin.skills) ? plugin.skills : [], out);
  const want = eligible(m).map(codexName).sort();
  const have = [...seen.keys()].sort();
  if (JSON.stringify(want) !== JSON.stringify(have)) {
    out.push(`plugin skills != manifest (missing: ${want.filter((n) => !seen.has(n)).join(', ') || '-'}; extra: ${have.filter((n) => !want.includes(n)).join(', ') || '-'})`);
  }
  hookProblems(out);
  return out;
}

// Write or (check) compare one file. True when it drifts under --check.
function syncOne({ rel, data }, check) {
  const file = path.join(root, ...rel.split('/'));
  const now = fs.existsSync(file) ? fs.readFileSync(file) : null;
  if (now && now.equals(Buffer.from(data))) return false;
  if (check) { console.error(`OUT OF SYNC: ${rel}. Fix: node scripts/sync-codex-plugin.js`); return true; }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  console.log(`wrote ${rel}`);
  return false;
}

function main() {
  const check = process.argv.includes('--check');
  const m = manifest();
  const list = targets(m);
  let failed = false;
  for (const x of list) failed = syncOne(x, check) || failed;
  // A command or a renamed skill dropped from the manifest leaves nothing behind.
  for (const rel of staleOf(list)) {
    if (check) { console.error(`STALE: ${rel}. Fix: node scripts/sync-codex-plugin.js`); failed = true; }
    else { fs.rmSync(path.join(root, ...rel.split('/')), { recursive: true, force: true }); console.log(`removed ${rel}`); }
  }
  if (!check) removeEmptyDirs(path.join(root, RENAMED_DIR));
  failed = syncOne({ rel: HOOKS_FILE.slice(2), data: hooksText() }, check) || failed;
  for (const p of pluginProblems(m)) { console.error(`CODEX PLUGIN: ${p}`); failed = true; }
  if (failed) process.exit(1);
  console.log(`Codex plugin in sync: ${list.length + 1} files${check ? ' checked' : ''}`);
}

// Folders a removed file left empty under codex/renamed-skills/.
function removeEmptyDirs(dir) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) removeEmptyDirs(path.join(dir, e.name));
  if (!fs.readdirSync(dir).length) fs.rmdirSync(dir);
}

if (require.main === module) main();

module.exports = { commandSkills, pluginProblems, hooksText, hookFiles, hooksRev, shCommand, psCommand, HOOK_TIMEOUT, skillList, renamedCopies, renameMap, namesText, skillNamesText, targets, staleOf, BUNDLE_DIRS, RENAMED_DIR, NAMES_FILE, HOOKS_FILE };
