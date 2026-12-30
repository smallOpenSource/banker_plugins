// Guards against defect classes coming back anywhere in the shipped code (not only where they were fixed):
// a temporary or lock file named from the pid or the clock alone can be guessed, so a link can be planted at that
// name first, and Windows opens "wx" (O_EXCL) through a link to nothing and makes the file it leads to. Such names
// take random bytes (crypto.randomBytes, randomUUID, mkstemp) or are checked before and after the open.
// Run: node --test scripts/class-guards.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// The files git tracks here, or every file when this is no checkout: the boxes get an archive copy of the tracked
// files only (as hidden-chars.test.mjs does). work/ is skipped there too: tests write their fixtures into it while
// this runs. git runs without the caller's GIT_* variables, so it reads this checkout and no other.
const SKIP = new Set([".git", "node_modules", ".omc", "work"]);
function* walk(dir, rel = "") {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) yield* walk(join(dir, e.name), r);
    else if (e.isFile()) yield r;
  }
}
function repoFiles() {
  if (existsSync(join(ROOT, ".git"))) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
    const r = spawnSync("git", ["-C", ROOT, "ls-files", "-z"], { encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 });
    if (r.status === 0) return r.stdout.split("\0").filter(Boolean);
  }
  return [...walk(ROOT)];
}
const shipped = repoFiles()
  .filter((f) => /\.(mjs|js|cjs|py)$/.test(f) && !/\.test\.|(^|\/)test_|^scripts\/|\/test-fixtures\//.test(f));

// Names guarded another way, with the reason. An entry no longer needed fails the test: take it out.
const ALLOWED = new Map([
  ["skills/tone-compact/scripts/instruction-toggle.mjs", "writeFresh removes the name first and openNew compares the opened file with the name"],
  ["skills/anti-drm/scripts/instruction-toggle.mjs", "byte-identical copy of tone-compact's"],
  ["skills/ralph-qa/references/seat-payload.mjs", "writes only inside its run folder, made by mkdtemp under this account's base folder; the runner may not load node:crypto (smoke S25-b)"],
]);

// A line that builds a file name from the pid or the clock (in a template or joined with +) with no random call
// beside it, or that writes a fixed-suffix temporary name without "wx".
const GUESSABLE = /\$\{\s*(process\.pid|Date\.now\(\))|[`'"]\s*\+\s*(process\.pid|Date\.now\(\))|(process\.pid|Date\.now\(\)[\w.()]*)\s*\+\s*[`'"]|os\.getpid\(\)/;
const RANDOM = /random(Bytes|UUID|Hex)\(|mkstemp\(|mkdtemp(Sync)?\(|Math\.random\(\)|\brand\(\)/;
const NAMING = /(tmp|temp|lock|\.bak|\.part|\.new|key\.)/i;
// where a name is made: assigned to a name-like variable, or passed to join() or with_name()
const NAME_BUILT = /(^|\b(const|let|var)\s+)\s*\w*(tmp|temp|lock|bak|part|key|name|path|file)\w*\s*=(?!=)|\bjoin\(|with_name\(/i;
const FIXED_TEMP_WRITE = /writeFileSync\([^,]*[`'"][^`'"]*\.(tmp|part|new)[`'"]/;

test("no shipped file names a temporary or lock file from the pid or the clock alone", () => {
  assert.ok(shipped.length > 100, `found ${shipped.length} shipped files`);
  const hits = [];
  const needed = new Set();
  for (const f of shipped) {
    readFileSync(join(ROOT, f), "utf8").split("\n").forEach((line, i) => {
      if (/^\s*(\/\/|\*|#)/.test(line)) return;
      const guessed = GUESSABLE.test(line) && NAMING.test(line) && NAME_BUILT.test(line) && !RANDOM.test(line);
      const fixed = FIXED_TEMP_WRITE.test(line) && !/flag:\s*['"]wx/.test(line);
      if (!guessed && !fixed) return;
      if (ALLOWED.has(f)) needed.add(f);
      else hits.push(`${f}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(hits, []);
  assert.deepEqual([...ALLOWED.keys()].filter((f) => !needed.has(f)), [], "allowed for nothing");
});

test("the guard's patterns catch the shapes they are for (template, joined, Python, fixed suffix)", () => {
  const caught = (line) => {
    const guessed = GUESSABLE.test(line) && NAMING.test(line) && NAME_BUILT.test(line) && !RANDOM.test(line);
    return guessed || (FIXED_TEMP_WRITE.test(line) && !/flag:\s*['"]wx/.test(line));
  };
  assert.ok(caught("const tmp = `${file}.${process.pid}.tmp`;"));
  assert.ok(caught('const tmp = file + "." + process.pid + ".tmp";'));
  assert.ok(caught('tmp = path.with_name("%s.%d" % (path.name, os.getpid()))  # key.tmp'));
  assert.ok(caught("fs.writeFileSync(`${target}.a4p-tmp`, out);") === false, "a name built in a variable is seen where the variable is made");
  assert.ok(caught("fs.writeFileSync('out.tmp', data);"));
  assert.equal(caught("const tmp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;"), false);
  assert.equal(caught("writeFileSync(lock, `${process.pid} ${iso(Date.now())}\\n`, { flag: 'wx' });"), false, "a lock's contents, not its name");
});


// Windows Chrome and Edge (Chromium 153 and later) test a fresh profile's OS account for a blank password with an
// empty-password sign-in. Windows counts each test as a failed sign-in (event 4625), so a few launches lock the user's
// account (and locked the Windows test box out of SSH). Any start of the full browser on a new profile runs the test: its
// own --user-data-dir, a Playwright persistent context, and Playwright's launch() when executablePath or channel picks the
// full browser (one event per launch on the box; a plain launch() starts the headless shell, which has none). Such a
// launch writes the answer into the profile's Local State first (cdp.mjs seedLocalState, launchSeeded), and a doc that
// tells the agent to start one says so. Test files count too: the boxes run them.
const BROWSER_PROFILE = /\bexecutablePath\b(?!\s*\()|\bexecutable_path['"]?\s*[:=]|\bchannel['"]?\s*[:=]\s*['"`](?:chrom|msedge)|\blaunch\w*\([^)]*\bchannel\b|['"`]--user-data-dir|['"`]--headless|launchPersistentContext\(|launch_persistent_context\(|\buser_data_dir\s*=|\buserDataDir\s*[:=]/;
const DOC_PROFILE = /\bexecutablePath\b|\bexecutable_path\b|\blaunch\w*\([^)]*\bchannel\b|launchPersistentContext|launch_persistent_context|--user-data-dir/;
const SEEDED = /seedLocalState\(|launchSeeded\(|os_password_blank/;
// canvas_movie.py is vendored unchanged and takes --channel. Its skill forbids that option on Windows; without that line it is a hit.
const CHANNEL_FORBIDDEN = { "skills/cinetic-studio/scripts/canvas_movie.py": ["skills/cinetic-studio/SKILL.md", /Windows 에서는 `--channel` 을 주지 않는다/] };
const forbidden = (f) => f in CHANNEL_FORBIDDEN && CHANNEL_FORBIDDEN[f][1].test(readFileSync(join(ROOT, CHANNEL_FORBIDDEN[f][0]), "utf8"));

test("no file starts a Chromium-family browser on its own profile without first answering the blank-password test", () => {
  const files = repoFiles().filter((f) => f !== "scripts/class-guards.test.mjs" && !/(^|\/)node_modules\//.test(f));
  const code = files.filter((f) => /\.(mjs|js|cjs|ts|py)$/.test(f));
  const docs = files.filter((f) => /^skills\/.*\.md$/.test(f));
  assert.ok(code.length > 100 && docs.length > 50, `found ${code.length} code files and ${docs.length} skill docs`);
  const hits = [];
  for (const [list, pattern, answer] of [[code, BROWSER_PROFILE, SEEDED], [docs, DOC_PROFILE, /Local State/]]) {
    for (const f of list) {
      const text = readFileSync(join(ROOT, f), "utf8");
      if (pattern.test(text) && !answer.test(text) && !forbidden(f)) hits.push(f);
    }
  }
  assert.deepEqual(hits, []);
});

test("the browser-profile guard's patterns catch the launch shapes they are for", () => {
  for (const line of ["const args = ['--headless=new', `--user-data-dir=${dir}`];", "await chromium.launchPersistentContext(dir, {});",
    "chromium.launch({ headless: true, executablePath: exe })", "chromium.launch({ executablePath })", "opts.executablePath = exe;", '{"channel": "chrome"}', "chromium.launch({ channel: name })", "chromium: [{ channel: \"chromium\" }],", "p.chromium.launch(channel='chrome')", "launch(executable_path=exe)",
    "ctx = p.chromium.launch_persistent_context(user_data_dir=d)", "puppeteer.launch({ userDataDir: dir })"]) {
    assert.ok(BROWSER_PROFILE.test(line), line);
  }
  for (const line of ["const browser = await chromium.launch();", "browser = p.chromium.launch(headless=True)", "// headless shell", "def = pw.chromium.executablePath();", "print(p.chromium.executable_path)"]) {
    assert.equal(BROWSER_PROFILE.test(line), false, line);
  }
  assert.ok(SEEDED.test("seedLocalState(profile);") && DOC_PROFILE.test("use launchPersistentContext"));
});

// "x | head -1 || y" never runs y: a pipe ends with its last command's status, and these end 0 on empty input. A check
// before it ("command -v x && x -version | head -1 || y") still reaches y, so a line with && ahead of the pipe passes.
const DEAD_FALLBACK = /^(?!.*&&.*\|\|).*[^|]\|\s*(head|tail|tr|cut|sort|uniq|wc|sed|awk)\b[^|;&]*\|\|/;

test("no command in the skill docs hides a failed command behind a pipe that always succeeds", () => {
  const docs = repoFiles().filter((f) => /^(skills|commands|codex)\/.*\.md$/.test(f));
  assert.ok(docs.length > 50, `found ${docs.length} docs`);
  const hits = docs.flatMap((f) => readFileSync(join(ROOT, f), "utf8").split("\n")
    .flatMap((line, i) => (DEAD_FALLBACK.test(line) && !line.startsWith("|") ? [`${f}:${i + 1}: ${line.trim()}`] : [])));
  assert.deepEqual(hits, []);
  assert.ok(DEAD_FALLBACK.test('command -v soffice | head -1 || echo "none"'));
  assert.ok(!DEAD_FALLBACK.test("command -v java >/dev/null && java -version 2>&1 | head -1 || echo none"));
  assert.ok(!DEAD_FALLBACK.test("x --help | grep -q y || echo none"));
});

// The Bash tool runs commands in the user's own shell, which is zsh on a Mac (and Codex there uses /bin/zsh -lc). zsh ends
// a whole command line when an unquoted pattern matches no file ("no matches found"), so docs-setup listed no Python at all
// on a Mac without ~/.venvs. The other shapes are bash only: zsh has pipestatus from 1, no ${!x} or ${x^^}, another read -p,
// and keeps status and path for itself. A .sh file that is run with `bash <file>` may use all of them.
const FENCED = /^[ \t]*(?:> ?)?(`{3,}|~{3,})[ \t]*([\w+-]*)[^\n]*\n([\s\S]*?)^[ \t]*(?:> ?)?\1[ \t]*$/gm;
const COMMAND = /^(?:[A-Z_]+=\S* )*(?:node|npm|npx|git|curl|cd|sudo|brew|python3?|uvx?|ls|rm|cp|mv|cat|echo|export|find|grep|sed|awk|chmod|mkdir|tmux|docker|claude|codex|om[cx]|command|which|\[|for|if|kill|open|tar|unzip|java|jq|gh)\s/;
const blank = (s) => s.replace(/[^\n]/g, "_");
// { at, text }: the shell blocks of a doc, and the commands quoted in its sentences
function shellTexts(doc) {
  const out = [];
  const prose = doc.replace(FENCED, (whole, _fence, lang, body, start) => {
    const at = doc.slice(0, start).split("\n").length + 1;
    if (/^(?:bash|sh|zsh|shell|console)$/.test(lang) || (!lang && body.split("\n").some((l) => COMMAND.test(l.trim())))) out.push({ at, text: body });
    return blank(whole);
  });
  prose.split("\n").forEach((line, i) => {
    for (const m of line.matchAll(/(`+)(.+?)\1(?!`)/g)) if (COMMAND.test(m[2].trim())) out.push({ at: i + 1, text: m[2].trim() });
  });
  return out;
}
// The same text without heredoc bodies, single quotes and comments, and without double quotes too: a pattern is live only bare.
const HEREDOC = /(<<-?[ \t]*(["']?)(\w+)\2[^\n]*\n)([\s\S]*?)(^[ \t]*\3[ \t]*$)/gm;
const live = (text) => text.replace(HEREDOC, (_all, head, _q, _tag, body, end) => head + blank(body) + end)
  .replace(/\\[^\n]|"(?:\\[\s\S]|[^"\\])*"|'[^']*'|(^|[\s;])#[^\n]*/gm, (s, before) => (s[0] === '"' ? s : blank(s).replace(/^_/, before === undefined ? "_" : before || "_")));
const bare = (text) => live(text).replace(/"(?:\\[\s\S]|[^"\\])*"/g, blank);
const BASH_ONLY = /PIPESTATUS|BASH_\w+|\$\{!\w|\$\{\w+(?:\^|,)|\bread\s+-\w*[pa]|\b(?:mapfile|readarray|shopt)\b|\b(?:declare|local|typeset)\s+-A|(?:^|[\s;(])(?:status|path)=|\s=[a-z]\w*/;
// a word with * or ? or [..] in it. Not live as a file pattern: a case arm, the right side of a test, ${x#pat}, arithmetic, a <placeholder>
const GLOB = /(?:^|[\s=(])(?!\[|\$\(\()[^\s;|&()<>]*(?:[*?]|\w\[[^\]\s]+\])[^\s;|&()<>]*/;
const NOT_FILES = /<[^<>\n;|&]+>|\$\{[^}]*\}|\$\(\([^\n]*?\)\)|\[\[[^\n]*?\]\]|\$[?*]|(?:^|\bin\b|;;)[^\n()]*\)(?=\s|$)/gm;
function zshBreaks(text) {
  const plain = live(text).split("\n"), files = bare(text).replace(NOT_FILES, blank).split("\n");
  return text.split("\n").flatMap((line, i) => (BASH_ONLY.test(plain[i]) || GLOB.test(files[i]) ? [{ i, line: line.trim() }] : []));
}
// Left as they are, with the reason. An entry no longer needed fails the test: take it out.
const ZSH_FINE = new Map([
  ["pathToFileURL(process.argv[1])", "JavaScript in double quotes, inside a $(...) that is itself in double quotes"],
  ["-name '*.omcbak')\" ] || for b in \"$R\"/scripts/*.omcbak;", "runs only after find on the same line has seen such a file"],
  ["java -jar tools/plantuml-epl-*.jar", "without the jar both shells fail; with it both run"],
  ["ls -d skills/*/", "an example whose count is 0 in both shells when nothing matches"],
]);

test("no shell command in the skill docs breaks in zsh, the shell of a Mac", () => {
  const docs = repoFiles().filter((f) => /^(skills|commands|codex)\/.*\.md$/.test(f) && !/\/(vendor|test-fixtures)\//.test(f));
  const needed = new Set();
  let seen = 0;
  const hits = docs.flatMap((f) => shellTexts(readFileSync(join(ROOT, f), "utf8").replace(/\r\n/g, "\n")).flatMap(({ at, text }) => {
    seen += 1;
    return zshBreaks(text).filter(({ line }) => {
      const why = [...ZSH_FINE.keys()].find((k) => line.includes(k));
      if (why) needed.add(why);
      return !why;
    }).map(({ i, line }) => `${f}:${at + i}: ${line}`);
  }));
  assert.ok(seen > 600, `found ${seen} shell texts`);
  assert.deepEqual(hits, []);
  assert.deepEqual([...ZSH_FINE.keys()].filter((k) => !needed.has(k)), [], "exceptions no longer needed");
});

test("the zsh guard's patterns catch the shapes they are for, in a block and in a sentence", () => {
  const caught = (text) => zshBreaks(text).length > 0;
  for (const text of ["ls -d ~/.venvs/*/bin/python /usr/bin/python3* 2>/dev/null", 'for b in "$R"/scripts/*.omcbak; do echo "$b"; done', "curl -ks https://x.test/a?b=1", "curl -ks <url>/assets/index-*.js", "pip install pkg[extra]",
    'echo "exit=${PIPESTATUS[0]}"', 'echo "${!name}"', 'echo "${x^^}"', 'read -p "계속? " ans', "declare -A seen", "status=$?", "path=/tmp/x", "echo ok\nrm -f *.log"]) assert.ok(caught(text), text);
  for (const text of ["find . -name '*.log' -delete", 'case "$x" in *debian*) echo d ;; esac', "case x in\n  a|*b)  echo d \\\n    ;;\nesac", '[[ "$x" == *y ]] && echo y', 'echo "$? * ${x%.*}"', "echo $((2 * 3)) $?",
    "ls   # 예: *.log", "cat <<'EOF'\n*.log ${!x}\nEOF", 'if [ -n "$x" ]; then echo a; fi', "rc=$?; echo $rc"]) assert.ok(!caught(text), text);
  const doc = "글\n\n   ```bash\n   ls *.a\n   ```\n그리고 `ls *.b` 와 `*.c` 파일, ``ls *.d``\n```powershell\nls *.e\n```\n";
  assert.deepEqual(shellTexts(doc).map(({ at, text }) => [at, text.trim()]), [[4, "ls *.a"], [6, "ls *.b"], [6, "ls *.d"]]);
});

// The awk of a Mac (the one true awk, version 20200816) takes no bare comparison among the arguments of print and printf:
// `printf "%s", x == "" ? "a" : x` is a syntax error there and runs in GNU awk, so rc-lines.sh told nobody on a Mac which
// lines an installer had added (2026-12-29). In parentheses both read it. A bare > is no error anywhere: it writes to a file
// of that name, so it is caught before a number only. The second pattern is what GNU awk has and that one does not.
const AWK_CALL = /\bawk\s+(?=['"-])/g;
const AWK_PROGRAM = /(?:-[vF]\s*(?:'[^']*'|"(?:\\.|[^"\\])*"|[^\s'"])+\s+)*(?:'([^']*)'|"\$\{?(\w+)\}?"|"((?:\\[^]|[^"\\])*)")/y;
const AWK_TOKEN = /"(?:\\[^]|[^"\\\n])*"|#[^\n]*|\\\n|(?<=(?:^|[(,{};!~&|\n]|\b(?:print|return))[ \t]*)\/(?:\\.|\[\^?\]?[^\]\n]*\]|[^/\\\n])+\//g;
const GNU_AWK = /\b(?:gensub|strftime|systime|mktime|asorti?|patsplit|isarray|typeof|strtonum|PROCINFO|IGNORECASE|BEGINFILE|ENDFILE|RT|FPAT|FIELDWIDTHS|LINT|TEXTDOMAIN)\b|\|&|\bmatch\((?:[^(),]|\([^()]*\))*,(?:[^(),]|\([^()]*\))*,|@(?:include|load)\b|\\\\?[ySsWw<>B`']/;
// The programs of a shell text with the line each starts on. One it cannot read (awk -f, a variable set elsewhere) has no text
function awkPrograms(text) {
  return [...text.matchAll(AWK_CALL)].map((m) => {
    AWK_PROGRAM.lastIndex = m.index + m[0].length;
    const [, single, name, double] = AWK_PROGRAM.exec(text) ?? [];
    const program = single ?? double ?? (name && new RegExp(`(?:^|[\\s;])${name}='([^']*)'`).exec(text)?.[1]);
    return { i: text.slice(0, m.index).split("\n").length - 1, program };
  });
}
// The arguments of each print and printf that are not in parentheses, strings and patterns blanked
function printArgs(program) {
  let code = program.replace(AWK_TOKEN, (s) => (s === "\\\n" ? " " : blank(s)));
  for (let inner = ""; inner !== code;) { inner = code; code = code.replace(/\([^()]*\)|\[[^[\]]*\]/g, (s) => "_".repeat(s.length)); }
  return [...code.matchAll(/\bprintf?\b((?:,\s*\n|&&\s*\n|\|\|\s*\n|[^;}\n])*)/g)].map((m) => m[1]);
}
const awkBreaks = (program) => GNU_AWK.test(program.replace(/(^|[\s;{}])#[^\n]*/g, "$1")) || printArgs(program).some((args) => /[=!<>]=|<|>\s*\d/.test(args));

test("no awk program that ships is one the awk of a Mac cannot read", () => {
  const read = (f) => readFileSync(join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
  const files = repoFiles().filter((f) => /^(skills|commands|codex|hooks|bin)\//.test(f) && !/\/(vendor|test-fixtures)\//.test(f));
  const commands = (v) => (typeof v === "string" ? [{ at: 1, text: v }] : v && typeof v === "object" ? Object.values(v).flatMap(commands) : []);
  const texts = (f) => (f.endsWith(".sh") ? [{ at: 1, text: read(f) }] : f.endsWith(".md") ? shellTexts(read(f)) : /(^|\/)hooks\.json$/.test(f) ? commands(JSON.parse(read(f))) : []);
  const found = files.flatMap((f) => texts(f).flatMap(({ at, text }) => awkPrograms(text).map(({ i, program }) => ({ where: `${f}:${at + i}`, program }))));
  assert.ok(found.length > 40, `found ${found.length} awk programs`);
  assert.deepEqual(found.filter(({ program }) => program === undefined || awkBreaks(program)).map(({ where }) => where), []);
});

test("the awk guard catches the shapes it is for, and reads the program out of a command", () => {
  for (const p of ['END { printf "%s\\n", x == "" ? "a" : x }', "{ print $1 != 2 }", "{ print a, b <= c; next }", "{ print a,\n  b == c }", '{ if (x) print "}" y == 1 }', "{ print a[1] == 2 }", "{ print (a) == (b) }", "{ print n > 0 }",
    '{ print gensub(/a/, "b", 1) }', "{ match($0, /(a)/, m) }", "/\\yfoo/", '$0 ~ "\\\\sx"', "BEGIN { IGNORECASE = 1 }", 'BEGIN { "date" |& getline d }']) assert.ok(awkBreaks(p), p);
  for (const p of ['END { printf "%s\\n", (x == "" ? "a" : x) }', "$1 == 2 { print $2 }", "{ print(a == b) }", '{ if (a == b) print c; else if (d != e) print f }', '{ print "a == b", /x<=y/ ? 1 : 2 }', '{ print $0 > "/dev/stderr" }', "{ print x }\n$1 >= 3 { n++ }",
    'function f(s) { return s == "" }', "{ print a[(b == c)] } # d == e gensub", "{ sub(/[^/]*==/, \"\"); print; x = y == z }", "{ print a in b ? 1 : 2 }"]) assert.ok(!awkBreaks(p), p);
  assert.deepEqual(awkPrograms("# awk 는\nx | LC_ALL=C awk -F'\\t' -v a=\"$b\" '\n  { print }'\nA='{ y }'; awk \"$A\" f; awk -f z.awk; awk \"NR==1\""), [{ i: 1, program: "\n  { print }" }, { i: 3, program: "{ y }" }, { i: 3, program: undefined }, { i: 3, program: "NR==1" }]);
});

// Claude Code puts the words of a skill's or command's argument into its text before the model reads it: $0 is the first word,
// $1 the second. A bash function that said "$1" ran with a word of the user's request instead (setup-lsp printed "✓ 와 initialize",
// setup-python looked for a tool named "설치만"). Measured on 2.1.358: "$1", \\$1, $1$1 and $ARGUMENTS[1] change; ${1}, ${1%% *}, $@, $#,
// awk's $(1) and $2.4 stay. \$1 loses its backslash there and keeps it in Codex, which changes nothing, so it is no way out.
// Write ${1}, and $(1) in awk. $ARGUMENTS is the one form meant to change. Files the model reads by itself (references) are left as they are.
const ARG_WORD = /\$\d+(?!\w|\.\d)|\\\$(?:\d|ARGUMENTS)|\$ARGUMENTS(?=\w|\[)/;

test("no skill or command text holds a shape Claude Code replaces with a word of the argument", () => {
  const docs = repoFiles().filter((f) => /^(?:skills\/[^/]+\/SKILL|commands\/.+)\.md$/.test(f));
  assert.ok(docs.length > 70, `found ${docs.length} docs`);
  const hits = docs.flatMap((f) => readFileSync(join(ROOT, f), "utf8").split("\n").flatMap((line, i) => (ARG_WORD.test(line) ? [`${f}:${i + 1}: ${line.trim()}`] : [])));
  assert.deepEqual(hits, []);
});

test("the argument guard's pattern catches the shapes that were measured to change, and no other", () => {
  for (const s of ["$0", '"$1"', "\\$1", "\\\\$1", "$2$3", "'$1\\u0022'", "$$1", "{print $2}", "$1==", "$0.", "$0한", "$ARGUMENTS[0]", "$ARGUMENTS_X", "\\$ARGUMENTS", "\\$0.10"]) assert.match(s, ARG_WORD);
  for (const s of ["${1}", "${1:-x}", "${1%% *}", "$2.4", "$0.10", "$1_x", "$1a", "$@", "$*", "$#", "$(1)", "$ARGUMENTS", "$name", "\\$HOME"]) assert.doesNotMatch(s, ARG_WORD);
});

// A value that differs by OS, told only in a comment, is run as written: on a Mac a session wrote its PATH lines to ~/.bashrc,
// which zsh never reads, because "# macOS는 $HOME/.zshrc" stood beside the assignment. The code chooses the value: case, if.
// Also the install lines of two package managers in one block with no condition, and a start-up file named without looking at the shell.
const OS_WORD = /(?:macOS|\bMac\b|Darwin|Linux|Windows|Ubuntu|Debian|RHEL|Rocky|Fedora)/;
const OS_VALUE = new RegExp(`\\S.*\\s#.*${OS_WORD.source}\\s?(?:은|는|이면|에서는|에선|:)?\\s+["'\`]?(?:\\$|~|%|[A-Z]:|\\/\\w)`);
const FIXED_RC = />>\s*["']?(?:~|\$HOME|\$\{HOME\})\/\.(?:bashrc|zshrc|bash_profile|profile)\b/;
const RC_CHOSEN = /^RC_FILE="\$HOME\/\.bashrc"[^\n]*\ncase "\$\{SHELL:-\}/m;
function osByComment(text) {
  const lines = text.split("\n").map((l) => l.trim());
  const managers = ["dnf", "apt"].every((m) => lines.some((l) => new RegExp(`^(?:sudo )?${m}(?:-get)? (?:-y )?install`).test(l)));
  const hits = lines.filter((l) => OS_VALUE.test(l) || FIXED_RC.test(l));
  if (managers) hits.push(`dnf and apt in one block: ${lines.find((l) => /\bdnf\b/.test(l))}`);
  if (/^RC_FILE="\$HOME\/\.\w+"/m.test(text) && !RC_CHOSEN.test(text)) hits.push("RC_FILE without a look at $SHELL");
  return hits;
}

test("no shell command in the skill docs leaves the value of another OS to a comment", () => {
  const docs = repoFiles().filter((f) => /^(skills|commands|codex)\/.*\.md$/.test(f) && !/\/(vendor|test-fixtures)\//.test(f));
  assert.deepEqual(docs.flatMap((f) => shellTexts(readFileSync(join(ROOT, f), "utf8").replace(/\r\n/g, "\n"))
    .flatMap(({ at, text }) => osByComment(text).map((line) => `${f}:${at}: ${line}`))), []);
  for (const text of ['RC_FILE="$HOME/.bashrc"    # macOS는 $HOME/.zshrc', "D=/opt/x   # Windows: C:\\x", "echo 'export A=1' >> ~/.bashrc",
    "sudo dnf install -y a     # RHEL/Rocky\nsudo apt-get install -y a # Debian"]) assert.ok(osByComment(text).length > 0, text);
  for (const text of ["curl -sSI https://x.test   # RHEL, Rocky 의 저장소", "tmux -V   # Rocky8 은 3.6a", "if command -v dnf >/dev/null; then sudo dnf install -y a\nelse sudo apt-get install -y a; fi",
    'RC_FILE="$HOME/.bashrc"   # 새 터미널\ncase "${SHELL:-}:$(uname -s)" in *) ;; esac']) assert.deepEqual(osByComment(text), [], text);
});

// In a repository that has OMC effect records its hook refuses to remove or move a path it cannot read, so an install block
// with `mv "$T/new" ...` never ran there. The path is written out (the skill has it printed first), or the file is copied.
const UNREAD_MOVE = /(?:^|[;&|({]|\b(?:then|do|else))\s*(?:sudo )?(?:rm|rmdir|unlink|mv)\s[^;&|\n]*\$(?!(?:HOME|PWD)\b|\{(?:HOME|PWD)\})/m;

test("no shell block of the skill docs removes or moves a path held in a variable, which OMC's effect guard refuses", () => {
  const docs = repoFiles().filter((f) => /^(skills|commands|codex)\/.*\.md$/.test(f));
  assert.deepEqual(docs.flatMap((f) => shellTexts(readFileSync(join(ROOT, f), "utf8").replace(/\r\n/g, "\n"))
    .filter(({ text }) => UNREAD_MOVE.test(live(text))).map(({ at, text }) => `${f}:${at}: ${UNREAD_MOVE.exec(live(text))[0].trim()}`)), []);
  for (const text of ['tar -x && mv "$T/new" ~/.local/x', 'rm -rf "$T"', '[ -e a ] || { mv a "${T}/old"; }']) assert.ok(UNREAD_MOVE.test(live(text)), text);
  for (const text of ['rm -rf "<찍힌 경로>"', "mv new ~/.local/x", 'install -m 755 "$T/a" ~/.local/bin/', 'rm -f "$HOME/a"', 'echo "rm $T"', "git rm $F"]) assert.ok(!UNREAD_MOVE.test(live(text)), text);
});

// Claude Code puts the plugin's folder in place of ${CLAUDE_PLUGIN_ROOT} in a hook's command and args before any shell sees
// them. $CLAUDE_PLUGIN_ROOT it leaves to the shell, and on Windows without Git Bash that is PowerShell, where it is an empty
// variable: node then read the hook's input as code, and no hook of banker ran (2026-12-29). A quote closed before the rest of
// the path ("${...}"/hooks/x) makes two words there, and no quote breaks a folder with a space.
const HOOK_ROOT = /\$CLAUDE_PLUGIN_ROOT|(?<!")\$\{CLAUDE_PLUGIN_ROOT\}|\$\{CLAUDE_PLUGIN_ROOT\}(?!\/[^"\s]+")/;
// The six install skills hold a line for each shell in one: the first is read by sh alone, with no word splitting (IFS=, set -f)
const FOR_SH = /^echo \\" >\/dev\/null; set -f; IFS=; exec sh \$CLAUDE_PLUGIN_ROOT\/hooks\/with-node\.sh [^"]*#\\" \| Out-Null; /;
const hookRootBreaks = (line) => HOOK_ROOT.test(line.replace(FOR_SH, ""));

test("every hook names the plugin's folder in the one shape all shells read", () => {
  const seen = [];
  const strings = (v) => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(strings) : []);
  for (const h of strings(JSON.parse(readFileSync(join(ROOT, "hooks/hooks.json"), "utf8")).hooks)) if (h.includes("PLUGIN_ROOT")) seen.push(["hooks/hooks.json", h]);
  assert.ok(seen.length >= 7, `found ${seen.length} commands in hooks.json`);
  const docs = repoFiles().filter((f) => /^(skills|commands|codex)\/.*\.md$/.test(f) && !/\/(vendor|test-fixtures)\//.test(f)), before = seen.length;
  for (const f of docs) {
    const head = /^---\n([\s\S]*?)\n---\n/.exec(readFileSync(join(ROOT, f), "utf8").replace(/\r\n/g, "\n"))?.[1] ?? "";
    for (const line of (/^hooks:\n((?:[ \t].*\n?)*)/m.exec(head)?.[1] ?? "").split("\n")) if (line.includes("PLUGIN_ROOT")) seen.push([f, line.trim().replace(/^command: '(.*)'$/, "$1")]);
  }
  assert.ok(seen.length - before >= 11, `found ${seen.length - before} hook lines in front matter`);
  assert.deepEqual(seen.filter(([, line]) => hookRootBreaks(line)).map(([f, line]) => `${f}: ${line}`), []);
});

test("the hook guard's pattern catches the shapes that fail in a shell", () => {
  const sh = 'echo \\" >/dev/null; set -f; IFS=; exec sh $CLAUDE_PLUGIN_ROOT/hooks/with-node.sh a.mjs b. #\\" | Out-Null; ';
  for (const line of ['node "$CLAUDE_PLUGIN_ROOT"/hooks/a.mjs', 'node "$CLAUDE_PLUGIN_ROOT/hooks/a.mjs"', 'node "${CLAUDE_PLUGIN_ROOT}"/hooks/a.mjs', "node ${CLAUDE_PLUGIN_ROOT}/hooks/a.mjs", "node '${CLAUDE_PLUGIN_ROOT}/hooks/a.mjs'",
    'node "${CLAUDE_PLUGIN_ROOT}/hooks/run.cjs" "$CLAUDE_PLUGIN_ROOT"/hooks/a.mjs', `${sh}node "$CLAUDE_PLUGIN_ROOT/hooks/a.mjs"`, "exec sh $CLAUDE_PLUGIN_ROOT/hooks/with-node.sh a.mjs"]) assert.ok(hookRootBreaks(line), line);
  for (const line of ['node "${CLAUDE_PLUGIN_ROOT}/hooks/run.cjs" "${CLAUDE_PLUGIN_ROOT}/hooks/a.mjs" b.mjs', 'args: ["${CLAUDE_PLUGIN_ROOT}/skills/x/a.mjs"]', `${sh}node "$env:CLAUDE_PLUGIN_ROOT/hooks/a.mjs"`]) assert.ok(!hookRootBreaks(line), line);
});

// Homebrew has no bottles for some Intel Macs and builds from source there: `brew install python@3.12` ran for more than 20
// minutes and stopped the PC from answering. A skill installs a formula with scripts/brew-bottle.sh, which looks at the
// forecast and installs in one command. The one-liner before it (`brew install --dry-run X ... || brew install X`) was typed
// with `;` in place of `||` in two of three sessions, and the source build started (2026-12-28).
const BREW = /\bbrew install (?!--)/;
const BREW_JOINED = /\bbrew install --dry-run\b.*\bbrew install (?!--dry-run)/;

test("no skill doc has a Mac build a Homebrew formula from source without asking first", () => {
  const docs = repoFiles().filter((f) => /^(skills|commands|codex)\/.*\.md$/.test(f));
  const hits = docs.flatMap((f) => readFileSync(join(ROOT, f), "utf8").split("\n")
    .flatMap((line, i) => (BREW.test(line) && !/Apple/.test(line) ? [`${f}:${i + 1}: ${line.trim()}`] : [])));
  assert.deepEqual(hits, []);
});

test("nothing shipped joins the Homebrew forecast and the install in one line to type", () => {
  const texts = repoFiles().filter((f) => /^(skills|commands|codex|bin|hooks)\/.*\.(md|sh|ps1|mjs|js|cjs|py|json)$/.test(f) && !/\.test\.|(^|\/)test_/.test(f));
  assert.deepEqual(texts.flatMap((f) => readFileSync(join(ROOT, f), "utf8").split("\n")
    .flatMap((line, i) => (BREW_JOINED.test(line) ? [`${f}:${i + 1}`] : []))), []);
  for (const joint of ["||", ";", "&&"]) assert.match(`brew install --dry-run tmux 2>&1 | grep -A 99 'would build from source' ${joint} brew install tmux`, BREW_JOINED);
});

// vertical-pptx-setup was in the README table of what /banker:setup calls, and its own description named the command,
// while the list of the command did not have it.
test("a skill the README or its own description puts under /banker:setup is in the list of that command", () => {
  const text = (f) => readFileSync(join(ROOT, f), "utf8");
  const [, table] = text("README.md").split(/^### 스킬: 설치 \(`\/banker:setup` 가 호출\)\r?\n/m);
  const named = [...table.split(/^#+ /m)[0].matchAll(/^\| `([\w-]+)` \|/gm)].map((m) => m[1]);
  const described = readdirSync(join(ROOT, "skills")).filter((d) => existsSync(join(ROOT, "skills", d, "SKILL.md")) && /^description: .*\/banker:setup`/m.test(text(`skills/${d}/SKILL.md`)));
  assert.ok(named.length > 8 && described.length > 15, `${named.length} in the README, ${described.length} by description`);
  const list = [...text("commands/setup.md").matchAll(/^ {3}- \*\*([\w-]+)\*\* /gm)].map((m) => m[1]);
  assert.deepEqual([...new Set([...named, ...described])].filter((s) => !list.includes(s)), []);
});

// A Codex session listed the names of each group alone: AskUserQuestion shows a description per option, a list in text does not.
// Another gave every item its line but only named the permission item, so that line is there to copy.
test("/banker:setup has Codex show a line of what it is with every item, and the permission item apart at the end", () => {
  for (const f of ["commands/setup.md", "codex/command-skills/setup/SKILL.md"]) {
    const t = readFileSync(join(ROOT, f), "utf8");
    assert.match(t, /Codex 런타임엔 AskUserQuestion 이 없으므로 아래 "Codex 의 목록" 대로/, f);
    assert.match(t, /\*\*Codex 의 목록\*\*:[^\n]*항목마다 한 줄씩 `<이름>: <무엇인지>`[^\n]*이름만 나열하지 않는다\.[^\n]*목록 끝에 따로[^\n]*글자 그대로[^\n]*\r?\n +```text\r?\n +setup-bypass-permissions: 모든 세션의 도구 실행 확인을 끔\. 선택지: 넣지 않음 \(권장\), 넣기 \(위험\)\r?\n +```\r?\n/, f);
    // Claude Code keeps its own question for it
    assert.match(t, /단일 선택 질문 하나로 따로 묻는다\(`multiSelect: false`\)\. 선택지는 `넣지 않음 \(권장\)`, `넣기 \(위험\)` 순서다/, f);
    // every item has the description the line is made from
    assert.deepEqual(t.split(/\r?\n/).filter((l) => /^ {3}- \*\*(?:setup-|[\w-]+-setup)/.test(l) && !/^ {3}- \*\*[\w-]+\*\* — \S.{9,}/.test(l)), [], f);
  }
});

// On Windows, Node 23, 24.0 to 24.13.0 and 25.0 to 25.3 end the whole process, with nothing to catch, inside fs.rmSync,
// and inside fs.cpSync of a folder without a filter, when the path holds a character outside ASCII: with a Korean account
// name `banker setup --codex` left no skill at all. The shipped code uses remove-tree.mjs, unlinkSync, an awaited rm, and
// cpSync with a filter to a place where nothing is yet (over a file that is there it ends the process all the same).
// Any use of rmSync counts. Of the other two a call counts by its own options, so they keep their own names: under
// another name, or handed on as a value, their calls cannot be found.
const NAMED_REMOVE = /\brmSync\b/;
const VALUE = /\b(?:cpSync|rmdirSync)\b(?!\s*\().*/g;
// An import and the taking apart of an object may name them, as long as they give no other name.
const TAKEN = /\bimport\s*\{[^}]*\}\s*from\b|\b(?:const|let|var)\s*\{[^}]*\}\s*=/g;
const withoutTaken = (code) => code.replace(TAKEN, (s) => s.replace(/\b(?:cpSync|rmdirSync)\b(?=\s*[,}])/g, ""));
// Without comments: the lines of a block comment up to its end, and what follows // after a space, unless it is in quotes.
const unslash = (l) => l.replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, (s) => s.replaceAll("//", ""));
const codeLines = (text) => text.split("\n").map((l) => unslash(l).replace(/^(?:\s*(?:(?:\/\*|\*(?!\/)).*?(?:\*\/|$)|\*\/))+/, "").replace(/(^|\s)\/\/.*$/, ""));
// The arguments of each call of `name`, without what stands inside their quotes.
const DEPTH = { "(": 1, "[": 1, "{": 1, ")": -1, "]": -1, "}": -1 };
function argsAt(rest) {
  const args = [""];
  let depth = 1;
  for (const c of rest.replace(/(["'`])(?:\\[^]|(?!\1)[^\\])*\1/g, "$1$1")) {
    depth += DEPTH[c] ?? 0;
    if (depth === 0) break;
    if (c === "," && depth === 1) args.push("");
    else args[args.length - 1] += c;
  }
  return args;
}
const callsOf = (name, text) => [...text.matchAll(new RegExp(`\\b${name}\\s*\\(`, "g"))].map((m) => ({ name, args: argsAt(text.slice(m.index + m[0].length)) }));
// Whether an argument is an options object written there with the option `key`, and not turned off there.
const gives = (arg, key) => new RegExp(`^\\s*\\{(?:[^]*,)?\\s*${key}\\s*(?:[,}(]|:(?!\\s*(?:undefined|null|false|void 0)\\b))`).test(arg ?? "");
function crashingCalls(text) {
  if (!/rmSync|cpSync|rmdirSync/.test(text)) return [];
  const lines = codeLines(text);
  const code = lines.join("\n");
  const calls = [...callsOf("cpSync", code).filter((c) => !gives(c.args[2], "filter")), ...callsOf("rmdirSync", code).filter((c) => gives(c.args[1], "recursive"))];
  return [...lines.filter((l) => NAMED_REMOVE.test(l)).map((l) => l.trim()), ...(withoutTaken(code).match(VALUE) ?? []), ...calls.map((c) => `${c.name}(${c.args.join(",")})`)];
}

test("no shipped file calls fs.rmSync, or fs.cpSync without a filter", () => {
  const docs = repoFiles().filter((f) => /^(skills|commands|codex)\/.*\.md$/.test(f));
  const files = [...shipped, ...docs];
  assert.ok(files.length > 250, `found ${files.length} files`);
  assert.deepEqual(files.flatMap((f) => crashingCalls(readFileSync(join(ROOT, f), "utf8")).map((l) => `${f}: ${l}`)), []);
});

test("the crashing-call guard's patterns catch the shapes they are for", () => {
  for (const line of ["fs.rmSync(dir, { recursive: true, force: true });", 'import { mkdirSync, rmSync } from "node:fs";', "  rmSync,", "const { rmSync: gone } = fs;",
    "fs.rmdirSync(dir, { recursive: true });", "cpSync(join(a, b), join(c, d), { recursive: true });", "fs.cpSync(\n  a,\n  b,\n);", "x(); fs.rmSync(p); // tidy",
    "/* tidy */ fs.rmSync(p);", "/** a */ /* b */ fs.cpSync(a, b);", " * the end */ fs.rmSync(p);", "fs.rmdirSync(\n  dir,\n  { recursive: true },\n);",
    "const { cpSync: copy } = fs;", 'import { cpSync as copy } from "node:fs";', "const copy = fs.cpSync;", "copyWith(fs.cpSync, a, b);", 'fs["cpSync"](a, b);', "const { rmdirSync: gone } = fs;",
    'fs.cpSync(join(a, "filter"), b, { recursive: true });', "cpSync(filter, b, { recursive: true });", "cpSync(list.filter((x) => x)[0], b);", 'cpSync(a, "), { filter: ", { recursive: true });',
    "cpSync(a, b, { recursive: true, dereference: filter });", "run(a, cpSync, b);", "const ops = [cpSync, x];", "const ops = { copy: cpSync };", "use({ cpSync, x });",
    "cpSync(a, b, { recursive: true, filter: undefined });", "cpSync(a, b, { filter: null, recursive: true });", 'const u = " //x"; fs.rmSync(p);', 'go("a //b"); cpSync(a, b);',
    "const { mkdirSync, cpSync: copy } = fs;"]) {
    assert.equal(crashingCalls(line).length, 1, line);
  }
  for (const line of ["const { cpSync, rmdirSync } = await import('node:fs');", 'go("a"); // it is not cpSync, "a" or "b"', "rmdirSync(dir, { recursive: false });", "// fs.rmSync ends the process", " * rmSync(path, { force: true })", "unlinkSync(p); // not rmSync", "rmdirSync(dir);", "removeTree(dir);",
    "fs.cpSync(a, b, { recursive: true, filter: () => true });", "await fs.promises.rm(dir, { recursive: true });",
    "/* fs.rmSync ends the process */", "/* rmSync */ /* cpSync(a, b) */", " * cpSync(a, b) */ go();", 'import { cpSync, rmdirSync } from "node:fs";', "import {\n  mkdirSync,\n  cpSync\n} from 'node:fs';",
    'fs.cpSync(join(a, ")"), b, { filter(from) { return keep(from); }, recursive: true });', "cpSync(a, b, { recursive: true, filter });", "fs.cpSync(\n  a,\n  b,\n  { recursive: true, // whole\n    filter: keep },\n);"]) {
    assert.deepEqual(crashingCalls(line), [], line);
  }
});

// Node gives a child's pipes as socket pairs, and the Codex Linux sandbox refuses some calls on them (measured with codex
// 0.179.0, Node 20 and 24). With a stdin pipe (the default, `input` too) spawnSync reports EPERM and execFileSync throws
// it though the program ran, and the input never arrives. What a node program (npm too) writes with process.stdout or
// console to such a pipe is lost without an error; git, python and the like come through. So a call takes no stdin
// ("ignore", "inherit") or a file, and a node program's output goes to a file or through the shell's own pipe. Started
// asynchronously a node program loses the same output and its stdin too, but which program runs is seldom written in the
// call: every Node pipe there is a hit, and one that starts no node program is allowed by name. spawn-piped.mjs gives
// kernel pipes instead. fork's own channel and a pipe past stderr work.
const STARTERS = ["spawnSync", "execFileSync", "execSync"];
const STARTER_VALUE = /\b(?:spawnSync|execFileSync|execSync)\b(?!\s*\()/g;
const withoutTakenStarters = (code) => code.replace(TAKEN, (s) => s.replace(/\b(?:spawnSync|execFileSync|execSync)\b(?=\s*[,}])/g, ""));
// The arguments of a call as they are written: the quoted text is masked only to find the commas and the end.
function rawArgs(rest) {
  const masked = rest.replace(/(["'`])(?:\\[^]|(?!\1)[^\\])*\1/g, (s) => s[0] + "_".repeat(s.length - 2) + s[0]);
  const args = [];
  let depth = 1;
  let from = 0;
  for (let i = 0; i < masked.length; i += 1) {
    depth += DEPTH[masked[i]] ?? 0;
    if (depth === 0 || (masked[i] === "," && depth === 1)) {
      args.push(rest.slice(from, i).trim());
      from = i + 1;
    }
    if (depth === 0) break;
  }
  return args.filter(Boolean);
}
// The option written in the call, else in an options object it names (the nearest one above it), else null.
function optionOf(key, args, before) {
  const own = args.slice(1).join(", ");
  const at = (s) => s.match(new RegExp(`\\b${key}\\b\\s*(?::\\s*([^]*))?`));
  if (at(own)) return at(own)[1] ?? key;
  for (const [, name] of own.replace(/(["'`])(?:\\[^]|(?!\1)[^\\])*\1/g, "").matchAll(/(?<!\w|(?<!\.\.)\.)([A-Za-z_]\w*)\b(?!\s*[(:.])/g)) {
    const made = [...before.matchAll(new RegExp(`\\b(?:const|let|var)\\s+${name}\\s*=\\s*\\{`, "g"))].pop();
    const found = made && at(rawArgs(before.slice(made.index + made[0].length)).join(", "));
    if (found) return found[1] ?? key;
  }
  return null;
}
const stdioOf = (args, before) => optionOf("stdio", args, before);
// The asynchronous starts a file takes from child_process under their own names, or calls as cp.spawn and the like.
const ASYNC = ["spawn", "fork", "execFile", "exec"];
const TAKES_ASYNC = /(?:import\s*\{([^}]*)\}\s*from|const\s*\{([^}]*)\}\s*=\s*(?:await\s+import|require)\()\s*["'](?:node:)?child_process["']/g;
const TAKES_WHOLE = /(?:import\s+(?:\*\s*as\s+)?(\w+)\s+from\s*|const\s+(\w+)\s*=\s*require\()["'](?:node:)?child_process["']/g;
function asyncStarts(code) {
  const taken = [...code.matchAll(TAKES_ASYNC)].flatMap((m) => (m[1] ?? m[2]).split(",").map((s) => s.trim()));
  const names = ASYNC.filter((n) => taken.includes(n));
  const hits = taken.filter((n) => /^(?:spawn|fork|execFile|exec)(?:\s+as\b|\s*:)/.test(n)).map((n) => `${n}: async`);
  const rest = code.replace(TAKES_ASYNC, "");
  if (names.length) hits.push(...(rest.match(new RegExp(`(?<![\\w."'\`/-])(?:${names.join("|")})\\b(?!\\s*[(:\\-])`, "g")) ?? []).map((n) => `${n} as a value: async`));
  const whole = [...code.matchAll(TAKES_WHOLE)].map((m) => m[1] ?? m[2]); // cp of cp.exec, which must not be a RegExp's
  const call = new RegExp(`(?:\\.(spawn|fork|execFile)${whole.length ? `|\\b(?:${whole.join("|")})\\.(exec)` : ""}${names.length ? `|(?<![\\w.])(${names.join("|")})` : ""})\\s*\\(`, "g");
  for (const m of rest.matchAll(call)) {
    const args = rawArgs(rest.slice(m.index + m[0].length));
    const before = rest.slice(0, m.index);
    if (nodePipes(m.slice(1).find(Boolean), stdioOf(args, before), args, before)) hits.push(`${args[0].split("\n")[0].slice(0, 60)}: async`);
  }
  return hits;
}
// What a name was last given above the call, else null (a parameter, say).
function valueOf(name, before) {
  const made = [...before.matchAll(new RegExp(`\\b(?:const|let|var)\\s+${name}\\s*=\\s*`, "g"))].pop();
  return made ? rawArgs(`${before.slice(made.index + made[0].length).split(";")[0]},`)[0] ?? null : null;
}
const NAME = /^[A-Za-z_]\w*$/;
// Which of stdin, stdout and stderr are pipes Node makes: all with no stdio written, or one that comes from elsewhere.
function pipesOf(stdio, before) {
  const text = stdio === null ? null : rawArgs(`${stdio},`)[0];
  const value = text && NAME.test(text) ? valueOf(text, before) : text;
  if (value === null || value === undefined) return [true, true, true];
  if (NAME.test(value) && value !== text) return pipesOf(value, before);
  if (!value.startsWith("[")) return Array(3).fill(/["'`]pipe/.test(value));
  const given = rawArgs(value.slice(1));
  const spread = given.some((v) => v.startsWith("..."));
  return [0, 1, 2].map((i) => (given[i] === undefined ? !spread : /["'`]pipe/.test(given[i])));
}
// execFile and exec have no other way than pipes; fork's child takes this program's output unless told.
function nodePipes(name, stdio, args, before) {
  if (name === "execFile" || name === "exec") return true;
  if (name === "fork" && stdio === null) return /\bsilent\s*:\s*true/.test(args.join(", "));
  return pipesOf(stdio, before).includes(true);
}
const NODE_PROGRAM = /^(?:process\.execPath|process\.argv\[0\]|process\.argv0|node|realOr\(process\.execPath\)|["'`](?:node|npm|npx)(?![\w-]).*)$/;
const runsNode = (program, before) => NODE_PROGRAM.test(program) || (NAME.test(program) && NODE_PROGRAM.test(valueOf(program, before) ?? ""));
// A shell hands its pipes on to what the command starts. A command not written out there may be npm test (front-qa's
// count of the tests read nothing inside the sandbox).
const WRITTEN = /^(?:(["'])(?:\\[^]|(?!\1)[^\\])*\1|`(?:\\[^]|(?!\$\{)[^`\\])*`)$/;
function shellRunsAny(name, args, before) {
  if (name !== "execSync" && !/^(?!false\b|undefined\b|null\b)/.test(optionOf("shell", args, before) ?? "false")) return false;
  return !WRITTEN.test(args[0]) && !(NAME.test(args[0]) && WRITTEN.test(valueOf(args[0], before) ?? ""));
}
// Each start the sandbox breaks: "<program>: stdin" (a pipe) or "<program>: output" (a node program's, or a shell's with
// any command, piped) for a sync one, "<program>: async".
function pipedStarts(text) {
  if (!/child_process/.test(text) && !STARTERS.some((s) => text.includes(s))) return [];
  const code = codeLines(text).join("\n");
  const hits = (withoutTakenStarters(code).match(STARTER_VALUE) ?? []).map((name) => `${name} as a value: stdin`);
  hits.push(...asyncStarts(code));
  for (const m of code.matchAll(/\b(spawnSync|execFileSync|execSync)\s*\(/g)) {
    const args = rawArgs(code.slice(m.index + m[0].length));
    const before = code.slice(0, m.index);
    const [stdin, stdout, stderr] = pipesOf(stdioOf(args, before), before);
    const program = args[0].split("\n")[0].slice(0, 60);
    if (stdin) hits.push(`${program}: stdin`);
    if ((stdout || stderr) && (runsNode(program, before) || shellRunsAny(m[1], args, before))) hits.push(`${program}: output`);
  }
  return hits;
}
// Calls that keep a pipe, by the reason. An entry no longer needed fails the test: take it out.
const both = (call) => [`${call}: stdin`, `${call}: output`];
const PIPED_FOR = [
  ["only on Windows: the sandbox that breaks them is Linux's", [
    ...both("skills/3d-intro-build/references/verify-intro.mjs: 'npm.cmd'"),
    ...both('skills/build-testbox/scripts/detect.mjs: "npm.cmd root -g"'),
    ...both("skills/single-mockup/references/check-single.mjs: 'npm.cmd root -g'"),
    ...both('skills/ultra-chain/references/capture.mjs: "npm.cmd root -g"'),
    ...both("skills/git-init/scripts/git-init.mjs: process.execPath"),
    "skills/init-dir/templates/scripts/lib/service.mjs: POWERSHELL: stdin",
    "skills/presentation-graphic-gen/scripts/pptx-anim-com.mjs: ps: stdin",
    "skills/presentation-graphic-gen/scripts/pptx.mjs: ps: stdin",
    "skills/transfer-string/scripts/transfer-string.mjs: spawnSync as a value: stdin", // PyManager's list
    'skills/motion-sites/scripts/motion-sites.mjs: [cmd, ...args].join(" "): output',
    'skills/ralph-qa/references/verifier-probe.mjs: viaCmd ? `"${exe}"` : exe: output',
    ...["codex/command-skills/front-qa", "commands/front-qa", ...["ralph-qa", "ultra-chain", "visual-ralph"].map((s) => `skills/${s}/references`)].map((d) => `${d}/run-cost.mjs: ["omc", ...args].join(" "): output`),
  ]],
  ["both commands are written there: npm.cmd on Windows, elsewhere npm writes to the shell's own pipe", [
    String.raw`skills/vertical-pptx/build_a4p.js: win ? 'npm.cmd root -g' : 'r=$(npm root -g) && printf "%s\\n: output`,
  ]],
  ["only where /proc has no answer (macOS)", [
    "codex/skills/teamwork/scripts/teamwork.mjs: ps: stdin",
    'skills/init-dir/templates/scripts/lib/service.mjs: "ps": stdin',
  ]],
  ["a hook: Codex runs hooks outside the sandbox", [
    ...both("hooks/obsidize-hook.mjs: process.execPath"),
    "hooks/update-notify.mjs: spawnSync as a value: stdin",
  ]],
  ["Claude Code's status line runs it", [
    ...both("skills/setup-hud/assets/omc-hud-custom.mjs: process.execPath"),
    ...both("codex/renamed-skills/setup-hud/assets/omc-hud-custom.mjs: process.execPath"),
    "skills/smart-compact/scripts/claude-gate-run.mjs: shell: stdin",
  ]],
  ["runs beside a write to the Claude or Codex settings folder, which the sandbox refuses: only outside it", [
    ...both("bin/banker.js: process.execPath"),
    "bin/lib/gptaku-pypatch.mjs: 'sh': stdin",
    "codex/skills/teamwork/scripts/teamwork.mjs: tools.codex: stdin",
    ...["skills", "codex/renamed-skills"].flatMap((d) => [
      `${d}/setup-hud/assets/apply-hud.mjs: "git": stdin`,
      ...both(`${d}/setup-hud/assets/apply-hud.mjs: node`),
      ...both(`${d}/setup-hud/scripts/claude-update-last.mjs: process.execPath`),
    ]),
    ...both("skills/payload-mon/scripts/payload-mon.mjs: process.execPath"),
    "skills/omc-patch/scripts/omc-patch.mjs: process.execPath: output", // node --check writes past process.stderr, and git writes itself
  ]],
  ["no node program, takes no input, and only its exit status and what it printed count, never r.error", [
    "bin/banker.js: spawnSync as a value: stdin", // gh takes no stdin; codex --version
    "skills/3d-intro-build/references/clip-post.mjs: bin: stdin",
    'skills/build-testbox/scripts/containers.mjs: "git": stdin',
    "skills/setup-persona-feedback/scripts/lib/browser.mjs: 'fc-list': stdin",
    'skills/ultra-chain/references/chain-ledger.mjs: "git": stdin',
  ]],
  ["only codex, and only when the author runs in Claude Code", [
    'skills/ralph-qa/references/verifier-probe.mjs: viaCmd ? `"${exe}"` : exe: stdin',
  ]],
  ["spawnFiles, which gives files: a pipe only when there is no temporary folder", [
    "skills/ralph-qa/references/run-folder.mjs: exe: stdin",
    "skills/ultraqa/references/run-folder.mjs: exe: stdin",
    "codex/skills/ralph/scripts/run-folder.mjs: exe: stdin",
  ]],
  ["the lost output is only shown beside a verdict taken from the exit status or from files", [
    "skills/append_wiki/wiki.mjs: process.execPath: output",
    "codex/renamed-skills/append_wiki/wiki.mjs: process.execPath: output",
    "skills/omc-patch/scripts/probe-pm.mjs: process.execPath: output",
  ]],
  ["spawnPiped's question whether this is that sandbox", [
    ...["commands/front-qa/test-summary", "codex/command-skills/front-qa/test-summary", "skills/ralph-qa/references/test-summary",
      "skills/ralph-qa/references/gate-evidence", "skills/ultraqa/references/gate-evidence", "codex/skills/ralph/scripts/gate-evidence"].map((f) => `${f}.mjs: "/bin/sh": stdin`),
    ...["make-evidence/scripts", "build-testbox/scripts", "persona-feedback-ui/scripts/lib"].map((d) => `skills/${d}/spawn-piped.mjs: "/bin/sh": stdin`),
    'skills/init-dir/templates/scripts/lib/service.mjs: "/bin/sh": stdin',
    'skills/init-dir/templates/tests/run.mjs: "/bin/sh": stdin',
  ]],
  ["spawnPiped, which gives kernel pipes: there: Node's own elsewhere, or where mkfifo makes none, which it says", [
    ...["make-evidence/scripts", "build-testbox/scripts", "persona-feedback-ui/scripts/lib"].map((d) => `skills/${d}/spawn-piped.mjs: cmd: async`),
    "skills/init-dir/templates/scripts/lib/service.mjs: cmd: async",
    "skills/init-dir/templates/tests/run.mjs: cmd: async",
  ]],
  ["starts ssh and scp only, no node program, and gives them no stdin", [
    "skills/remains/scripts/boxes.mjs: file: async",
  ]],
  ["openStdio gives files or \"ignore\"", [
    "skills/ralph-qa/references/seat-spawn.mjs: exe: async",
    'skills/ralph-qa/references/seat-spawn.mjs: system32("cmd.exe"): async',
  ]],
  ["opens the browser with stdio ignored", [
    "skills/theme-selection/scripts/gallery.mjs: spawn as a value: async",
  ]],
  ["starts Blender or ffmpeg only, no node program, and gives it no stdin: measured inside the sandbox", [
    "skills/codebase-video/references/common.mjs: cmd: async",
    "skills/video-build-guide/references/ffmpeg.mjs: bin: async",
  ]],
];
const PIPED = new Set(PIPED_FOR.flatMap(([, calls]) => calls));

test("no shipped file starts a program in a way the Codex Linux sandbox breaks", () => {
  const hits = [...new Set(shipped.filter((f) => /\.(mjs|js|cjs)$/.test(f))
    .flatMap((f) => pipedStarts(readFileSync(join(ROOT, f), "utf8")).map((h) => `${f}: ${h}`)))];
  assert.deepEqual(hits.filter((h) => !PIPED.has(h)), []);
  assert.deepEqual([...PIPED].filter((k) => !hits.includes(k)), [], "allowed for nothing");
});

test("the sandbox guard's patterns catch the shapes they are for", () => {
  for (const [line, ...want] of [
    ['spawnSync("git", ["status"], { encoding: "utf8" });', '"git": stdin'],
    ["execFileSync('git', args);", "'git': stdin"],
    ['execSync("git status");', '"git status": stdin'],
    ['spawnSync(exe, args, { stdio: "pipe" });', "exe: stdin"],
    ["spawnSync(exe, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });", "exe: stdin"],
    ["spawnSync(exe, args, { input: text });", "exe: stdin"],
    ['const o = { encoding: "utf8" };\nspawnSync(exe, args, { ...o, timeout });', "exe: stdin"],
    ["const probe = (spawn = cp.spawnSync) => spawn('x');", "spawnSync as a value: stdin"],
    ['const { spawnSync: go } = require("child_process");', "spawnSync as a value: stdin"],
    ['spawnSync(process.execPath, [f], { stdio: ["ignore", "pipe", "pipe"] });', "process.execPath: output"],
    ['spawnSync("npm", ["root", "-g"], { encoding: "utf8" });', '"npm": stdin', '"npm": output'],
    ['spawnSync("node", [f], { stdio: ["ignore", "pipe", "pipe"] });', '"node": output'],
    ["spawnSync('npx', args, { stdio: ['ignore', 'pipe', 'ignore'] });", "'npx': output"],
    ['spawnSync(process.argv[0], [f], { stdio: ["ignore", "pipe", "pipe"] });', "process.argv[0]: output"],
    ['const exe = process.execPath;\nspawnSync(exe, [f], { stdio: ["ignore", "pipe", "pipe"] });', "exe: output"],
    ['spawnSync(process.execPath, [f], { stdio: ["ignore", "ignore", "pipe"] });', "process.execPath: output"],
    ['spawnSync(command, { cwd: repo, shell: true, stdio: ["ignore", "pipe", "pipe"] });', "command: output"],
    ['const o = { cwd, stdio: ["ignore", "pipe", "pipe"] };\nspawnSync(exe, args, { ...o, shell: true });', "exe: output"],
    ['const o = { shell: true, stdio: ["ignore", "pipe", "ignore"] };\nspawnSync(`${tool} test`, o);', "`${tool} test`: output"],
    ['execSync(command, { stdio: ["ignore", "pipe", "pipe"] });', "command: output"],
    ['spawnSync(process.execPath, [f], { stdio: ["ignore"] });', "process.execPath: output"],
    ['const io = ["pipe", "pipe", "pipe"];\nspawnSync(exe, args, { stdio: io, timeout: 5 });', "exe: stdin"],
    ['const stdio = "pipe";\nspawnSync(exe, args, { stdio });', "exe: stdin"],
    ["function go(exe, stdio) { return spawnSync(exe, [], { stdio }); }", "exe: stdin"],
    ['import * as cp from "node:child_process";\ncp.exec("npm root -g", done);', '"npm root -g": async'],
    ['const cp = require("child_process");\ncp.exec(line, done);', "line: async"],
    ['import { spawn } from "node:child_process";\nspawn(cmd, args);', "cmd: async"],
    ['import { spawn } from "node:child_process";\nspawn(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });', "cmd: async"],
    ['import { spawn } from "node:child_process";\nspawn(line, { shell: true, stdio: ["ignore", "ignore", "pipe"] });', "line: async"],
    ['import { spawn } from "node:child_process";\nconst o = { stdio: "pipe" };\nspawn(cmd, args, o);', "cmd: async"],
    ['import cp from "node:child_process";\ncp.spawn(cmd, args);', "cmd: async"],
    ['import { spawn as go } from "child_process";\ngo(cmd);', "spawn as go: async"],
    ['import { execFile } from "node:child_process";\nconst run = promisify(execFile);', "execFile as a value: async"],
    ['const { exec } = require("child_process");\nexec("npm root -g", done);', '"npm root -g": async'],
    ['import { fork } from "node:child_process";\nfork(file, [], { silent: true });', "file: async"],
  ]) assert.deepEqual(pipedStarts(line), want, line);
  for (const line of ['import { spawn, spawnSync } from "node:child_process";', "// spawnSync(exe, args) keeps a pipe", 'spawnSync("git", args, { stdio: ["ignore", "pipe", "pipe"] });',
    'spawnSync(exe, args, { cwd, stdio: "inherit" });', 'spawnSync(process.execPath, [f], { stdio: "ignore" });', "spawnSync(process.execPath, [f], { stdio: [fd, out, err] });",
    'const o = { cwd, stdio: ["ignore", "pipe", "pipe"] };\nspawnSync(exe, args, o);', 'const o = { cwd, stdio: ["ignore", "pipe", "pipe"] };\nspawnSync(exe, args, { ...o, shell: false });',
    'spawnSync(command, { shell: true, stdio: ["ignore", out, err] });', 'const line = "git status";\nspawnSync(line, { shell: true, stdio: ["ignore", "pipe", "pipe"] });',
    'import { spawn } from "node:child_process";\nspawn(cmd, args, { stdio: ["ignore", fd, fd] });', 'import { spawn } from "node:child_process";\nspawn(cmd, args, { stdio: "ignore", detached: true });',
    'import { spawn } from "node:child_process";\nspawn(browser, args, { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });', 'import { fork } from "node:child_process";\nfork(file, args, { stdio: ["ignore", "ignore", "ignore", "ipc"] });',
    'import { spawnSync } from "node:child_process";\nconst m = /a/.exec(text); exec(bin, ["-V"]);', 'import { spawnPiped } from "./spawn-piped.mjs";\nspawnPiped(cmd, args, { cwd }, done);',
    'const io = ["ignore", "pipe", "pipe"];\nspawnSync(exe, args, { stdio: io });', 'import cp from "node:child_process";\nconst m = /a/.exec(text);',
    'const exe = which("git");\nspawnSync(exe, args, { stdio: ["ignore", "pipe", "pipe"] });', 'spawnSync("node-gyp", args, { stdio: ["ignore", "pipe", "pipe"] });',
    "spawnSync('r=$(npm root -g) && printf \"%s\\\\n\" \"$r\"', { shell: true, stdio: ['ignore', 'pipe', 'ignore'] });"]) {
    assert.deepEqual(pipedStarts(line), [], line);
  }
});

// OMC's PreToolUse hook reads any call that holds the word node and names .omc itself, its state or the effect journal
// as a forged journal record and blocks it. A session looked into .omc and ran run-cost.mjs in one call, and stopped there.
const WITH_OMC = ["commands/front-qa.md", "codex/command-skills/front-qa/SKILL.md", ...["ultra-init", "all-in-one", "ultra-chain", "visual-ralph", "ralph-qa"].map((k) => `skills/${k}/SKILL.md`)];
const namesOmc = (command) => /\bnode\b/.test(command) && command.replaceAll("\\", "/").split(/[\s'"`;&|()<>=]+/).some((w) => /(^|\/)\.omc(\/state(\/effects(\/.*)?)?)?\/*\*?$/.test(w));
// The commands of a document: every fenced shell block as one call, and what stands in backquotes in the text.
function commandsIn(text) {
  const blocks = [], prose = [];
  let block = null;
  for (const line of text.split("\n")) {
    const fence = /^\s*```(\S*)/.exec(line);
    if (fence && block) { if (/^(bash|sh|powershell|)$/.test(block.lang)) blocks.push(block.lines.join("\n")); block = null; }
    else if (fence) block = { lang: fence[1], lines: [] };
    else (block ? block.lines : prose).push(line);
  }
  return [...blocks, ...[...prose.join("\n").matchAll(/`([^`\n]+)`/g)].map((m) => m[1])];
}

test("the skills beside OMC call banker's node commands one at a time, and none names what OMC's effect guard keeps", () => {
  for (const f of WITH_OMC) {
    const text = readFileSync(join(ROOT, f), "utf8");
    assert.match(text, /\*\*banker 의 `node` 명령은 하나씩 따로 부른다\(Claude Code\)\.\*\*[^\n]*묶지 않는다[^\n]*`\[EFFECT GUARD\]`[^\n]*그 명령만 그대로 한 번 다시 부른다\.[^\n]*그래도 막히면[^\n]*멈춘다\. 훅의 상태 파일을 만들거나 훅을 끄지 않는다/, f);
    assert.deepEqual(commandsIn(text).filter(namesOmc), [], f);
  }
  const own = shipped.filter((f) => /^(commands\/front-qa|codex\/command-skills\/front-qa|skills\/(ultra-chain|visual-ralph|ralph-qa))\//.test(f));
  assert.ok(own.length > 30, `found ${own.length} scripts`);
  assert.deepEqual(own.filter((f) => /state[\\/]effects|["'`]effects["'`]|effect-accept/.test(readFileSync(join(ROOT, f), "utf8"))), [], "no script of theirs touches the journal the guard keeps");
});

test("the effect guard's shapes: the call that was blocked, and the same command alone", () => {
  for (const c of ['ls -la .omc; RQ="/r"; node "$RQ/run-cost.mjs" start "/p"', "node a.mjs /p/x.png; ls .omc/a/ .omc/state 2>&1", "node -e 1; grep -rn x . --exclude-dir=.omc", "node a.mjs 'C:\\p\\.omc\\state\\effects\\x.json'"]) assert.ok(namesOmc(c), c);
  for (const c of ["node '/r/run-cost.mjs' start '/p' --question-tool yes", "node a.mjs '/p/.omc/plans/a.json'", "node a.mjs init --base .omc/ultra-chain", "ls -la .omc"]) assert.ok(!namesOmc(c), c);
  assert.deepEqual(commandsIn("a `node x` b\n```bash\nls .omc\nnode y\n```\n```js\nnode z\n```\n"), ["ls .omc\nnode y", "node x"]);
});

// Only the files a surface lists in codex/manifest.json go into its Codex copy. A new file that a listed one imports was
// once left out of the list: every test ran beside the source and passed, and the copy could not have started.
test("every file a listed supporting file imports from its own folder is in the manifest's list too", () => {
  const { surfaces } = JSON.parse(readFileSync(join(ROOT, "codex/manifest.json"), "utf8"));
  const missing = surfaces.filter((s) => s.supportingFiles).flatMap(({ name, supportingFiles }) => supportingFiles.filter((f) => /\.m?js$/.test(f)).flatMap((f) => {
    const text = readFileSync(["commands", "skills", "codex/skills"].map((d) => join(ROOT, d, name, f)).find((x) => existsSync(x)), "utf8");
    return [...text.matchAll(/^(?:import|export)\b(?:[^;"'(]*?\bfrom)?\s*["'](\.\.?\/[^"']+)["']/gm)].map((m) => posix.join(posix.dirname(f), m[1]))
      .filter((x) => !supportingFiles.some((l) => l === x || x.startsWith(`${l.replace(/\/$/, "")}/`))).map((x) => `${name}: ${f} imports ${x}`);
  }));
  assert.deepEqual(missing, []);
});

// A skill is installed alone, so each script that takes a reason has its own copy of the words that are none ("없음",
// "-", "N/A"). A list that lags behind lets "해당 없음" excuse a check again.
const TAKES_A_REASON = ["codex/skills/ralph/scripts/ralph-state.mjs", "skills/audit-web-page/harness.py", "skills/cinetic-studio/banker/studio.py", "skills/deep-research/scripts/research-report.mjs", "skills/play-qa/scripts/plan.mjs",
  "skills/progress-mon/scripts/pm-adr.mjs", "skills/single-mockup/references/common.mjs", "skills/ultraqa/references/uqa-run.mjs"];
test("the scripts that take a reason hold one list of the words that are no reason", () => {
  const lists = TAKES_A_REASON.map((f) => /^const NOTHING = \/(.+)\/i;$|^NOTHING = re\.compile\(\s*r"(.+)",\s*re\.I,\s*\)$/m.exec(readFileSync(join(ROOT, f), "utf8").replace(/\r\n/g, "\n")));
  assert.deepEqual(TAKES_A_REASON.filter((_, i) => !lists[i]), []);
  assert.equal(new Set(lists.map((m) => (m[1] || m[2]).replaceAll("\\/", "/"))).size, 1);
  const word = new RegExp(lists[0][1], "i");
  for (const s of ["", "없음", "해당 없음", "해당사항 없음", "해당이 없습니다", "-", "None", "N/A", "na"]) assert.ok(word.test(s), s);
  for (const s of ["외부 요청 없음을 확인", "상태 파일이 없음", "답 없음", "점수가 없는 게임", "no server", "x"]) assert.ok(!word.test(s), s);
});

// detect-secrets verifies by default: it sends each key it finds to that key's service, and drops a key the service
// refuses. audit-security ran it that way under "egress 0" until 0.35.0.
const DS_RUN = /detect-secrets(?:-hook\b|["'`]?[\s,[]+(?:-C\s+\S+\s+)?["'`]?scan\b)/, DS_LOCAL = /--no-verify(?![\w-])/;
test("every detect-secrets command in the repository turns verification off", () => {
  const files = repoFiles().filter((f) => /\.(md|m?js|cjs|py|sh|ps1|ya?ml|json|toml|cmd|html)$/.test(f) && f !== "CHANGELOG.md" && f !== "scripts/class-guards.test.mjs");
  const runs = files.flatMap((f) => readFileSync(join(ROOT, f), "utf8").split("\n").flatMap((l, i) => (DS_RUN.test(l) ? [{ at: `${f}:${i + 1}: ${l.trim().slice(0, 160)}`, local: DS_LOCAL.test(l) }] : [])));
  assert.ok(runs.some((r) => r.at.startsWith("skills/audit-security/SKILL.md:")), "the command audit-security runs was not found");
  assert.deepEqual(runs.filter((r) => !r.local).map((r) => r.at), []);
  for (const l of ["(cd $ROOT && detect-secrets scan)", 'detect-secrets -C "$ROOT" scan', 'spawnSync("detect-secrets", ["scan"])', "detect-secrets-hook --baseline b", "detect-secrets scan --no-verify-x"]) assert.ok(DS_RUN.test(l) && !DS_LOCAL.test(l), l);
  for (const l of ["pip install 'detect-secrets>=1.5'", "detect-secrets scans a temp file"]) assert.ok(!DS_RUN.test(l), l);
});

// Without --redact gitleaks writes each key it finds into its JSON and on the screen (8.30.1, 2026-12-30).
const GL_RUN = /gitleaks["'`]?[\s,[]+["'`]?(?:git|dir|stdin|detect|protect)\b(?!-)/;
test("every gitleaks command in the repository hides the keys it finds", () => {
  const files = repoFiles().filter((f) => /\.(md|m?js|cjs|py|sh|ps1|ya?ml|json|toml|cmd|html)$/.test(f) && f !== "CHANGELOG.md" && !/^scripts\/(?:class-guards|install-lines)\.test\.mjs$/.test(f));
  const runs = files.flatMap((f) => readFileSync(join(ROOT, f), "utf8").split("\n").flatMap((l, i) => (GL_RUN.test(l) ? [{ at: `${f}:${i + 1}: ${l.trim().slice(0, 160)}`, hidden: /--redact(?![\w-])/.test(l) }] : [])));
  assert.ok(runs.some((r) => r.at.startsWith("skills/audit-security/SKILL.md:")), "the command audit-security runs was not found");
  assert.deepEqual(runs.filter((r) => !r.hidden).map((r) => r.at), []);
});

// A test left out where its shell or tool is missing leaves no name behind, so nobody sees that no box ran it: the pwsh
// tests were missing on Linux and macOS that way. It stays in the list and is skipped with a reason (lacks() in
// setup-check-kit.mjs, t.skip()).
const LEFT_OUT = [
  /\.filter\((?:existsSync|\(?(\w+)\)? => existsSync\(\1\))\)/, // a list of only the shells that are there
  /&& (["'])[\w .-]+\1\]\.filter\(Boolean\)/,
  /\bif \(!(?:PS|PWSH|BASH|GIT_BASH|ZSH|DASH)\) (?:\{ )?(?:return|continue);/i,
  /\bif \((?:PS|PWSH|BASH|GIT_BASH|ZSH|DASH)\) (?:test|it|describe|for)\b/i,
  /\bif \((?:\w+\.)?spawnSync\(.*\)\.status !== 0\) (?:return|continue);/,
];
test("a test whose shell or tool is missing is skipped by name, not left out", () => {
  const tests = repoFiles().filter((f) => (/\.test\.m?js$/.test(f) || f.startsWith("scripts/test-fixtures/")) && f !== "scripts/class-guards.test.mjs" && /\.m?js$/.test(f));
  assert.ok(tests.length > 100, `found ${tests.length} test files`);
  assert.deepEqual(tests.flatMap((f) => readFileSync(join(ROOT, f), "utf8").split("\n").flatMap((l, i) => (LEFT_OUT.some((re) => re.test(l)) ? [`${f}:${i + 1}: ${l.trim().slice(0, 160)}`] : []))), []);
  for (const l of ['["/bin/bash", "/bin/zsh"].filter(existsSync)', "['/bin/sh'].filter((f) => existsSync(f))", '["bash", PS && "powershell"].filter(Boolean)', "  if (!PS) return;", 'if (PS) test("x", () => {', 'if (spawnSync("mkfifo", [f]).status !== 0) return;']) assert.ok(LEFT_OUT.some((re) => re.test(l)), l);
  for (const l of ["RELS.filter((rel) => existsSync(join(root, rel)))", "[env.A, env.B].filter(Boolean)", 'if (spawnSync("mkfifo", [f]).status !== 0) return t.skip("no mkfifo");', "if (!needPython(t, python)) return;"]) assert.ok(!LEFT_OUT.some((re) => re.test(l)), l);
});

// "merge into `settings.json`" named no folder, and Codex made a new one in Claude Desktop's folder and called the
// Claude Code setting done (2026-12-28). A line that has a settings file written says which one.
const WRITES_SETTINGS = /`(?:settings|settings\.local)\.json`[^\n|.]*(?:병합|더한다|더하고|추가한다|추가하|넣는다|기록한다)/;
const NAMES_FOLDER = /<설정 폴더>|CLAUDE_CONFIG_DIR|~\/\.claude\/|USERPROFILE|그 파일|\.claude\/settings/;
test("no skill doc has a settings.json written without saying in which folder", () => {
  const docs = repoFiles().filter((f) => /^(skills|commands|codex)\/.*\.md$/.test(f));
  assert.deepEqual(docs.flatMap((f) => readFileSync(join(ROOT, f), "utf8").split("\n").flatMap((l, i) => (WRITES_SETTINGS.test(l) && !NAMES_FOLDER.test(l) ? [`${f}:${i + 1}: ${l.trim().slice(0, 160)}`] : []))), []);
  for (const l of ["**Claude Code** - `settings.json` 에 기존 키를 보존하며 병합:", "사용자가 원할 때만 `settings.json` 의 `env` 에 병합한다:"]) assert.ok(WRITES_SETTINGS.test(l) && !NAMES_FOLDER.test(l), l);
});
