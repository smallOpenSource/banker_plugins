// Guards against defect classes coming back anywhere in the shipped code (not only where they were fixed):
// a temporary or lock file named from the pid or the clock alone can be guessed, so a link can be planted at that
// name first, and Windows opens "wx" (O_EXCL) through a link to nothing and makes the file it leads to. Such names
// take random bytes (crypto.randomBytes, randomUUID, mkstemp) or are checked before and after the open.
// Run: node --test scripts/class-guards.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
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

test("no file starts a Chromium-family browser on its own profile without first answering the blank-password test", () => {
  const files = repoFiles().filter((f) => f !== "scripts/class-guards.test.mjs" && !/(^|\/)node_modules\//.test(f));
  const code = files.filter((f) => /\.(mjs|js|cjs|ts|py)$/.test(f));
  const docs = files.filter((f) => /^skills\/.*\.md$/.test(f));
  assert.ok(code.length > 100 && docs.length > 50, `found ${code.length} code files and ${docs.length} skill docs`);
  const hits = [];
  for (const [list, pattern, answer] of [[code, BROWSER_PROFILE, SEEDED], [docs, DOC_PROFILE, /Local State/]]) {
    for (const f of list) {
      const text = readFileSync(join(ROOT, f), "utf8");
      if (pattern.test(text) && !answer.test(text)) hits.push(f);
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
