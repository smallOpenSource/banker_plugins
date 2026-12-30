/**
 * uqa-touch: whether a scenario runs the repo at all. A hung-command row once passed on a harness that only timed
 * `sleep 30` through the evidence runner: it would have passed on any repo. Read from text, so it can only say that
 * nothing of the repo is named; a harness that names a file without running it is SKILL.md's to forbid.
 *
 *   touchesRepo(text, { repo, goals })     the text names a file of the repo, a goal gate's command or a project's runner
 *   harnessText(cmd, d)                    the command with the files of run folder d it leads to; null when it names d
 *                                          but no file is there any more (nothing to judge)
 *
 * And whether it saw what it was to see: a misleading-output row passed on a harness that failed on one sight only and
 * ended every other way, its inner command not even loaded, with exit 0. So a harness prints what it measured,
 *   UQA-SEEN want=<the signal expected> | got=<the value measured>
 *   unseenWhy(output, source)              why the output shows no signal seen, or null; source is harnessText's
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { spawnFiles } from "./run-folder.mjs";

// One form for `npm test`, ["npm", ["test"]], src/a.mjs, join("src", "a.mjs") and src.a: lower-case words with one space around.
const flat = (s) => ` ${String(s).normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu, " ").trim()} `;

// What runs the project in the folder it is started in, with no file named.
const RUNNER = / (?:(?:npm|pnpm|yarn|bun)(?: cmd)? (?:test|t|run|start|exec)|go (?:run|test|build|vet)|node --test|cargo|pytest|unittest|tox|gradlew?|mvnw?|dotnet|rspec|phpunit) /;
const MAX_BYTES = 1 << 20;

// The repo's files as they may be written: with or without the last suffix, a folder two deep or more, a top entry by its whole path.
function formsOf(names, repo) {
  const out = new Set(readdirSync(repo).filter((n) => n !== ".git").map((n) => flat(`${repo}/${n}`)));
  for (const n of names) {
    const parts = n.split("/");
    const stem = n.replace(/(?<=[^/])\.[^./]+$/, "");
    if (/[./]/.test(n)) out.add(flat(n));
    out.add(flat(`${repo}/${stem}`));
    if (parts.length > 1) out.add(flat(stem));
    for (let i = 2; i < parts.length; i += 1) out.add(flat(parts.slice(0, i).join("/")));
  }
  return [...out].filter((f) => f.trim());
}

function filesOf(repo, env) {
  const r = spawnFiles("git", ["-c", "core.fsmonitor=false", "-C", repo, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: existsSync(homedir()) ? homedir() : tmpdir(), env, maxBuffer: 1 << 30, windowsHide: true });
  return r.status === 0 ? String(r.stdout).split("\0").filter(Boolean) : [];
}

// A relative path that is there in the repo, also one git ignores (dist/cli.js, what a build made).
const namesPath = (text, repo) => (String(text).match(/[\p{L}\p{N}_.@-]+(?:[\\/]+[\p{L}\p{N}_.@-]+)+/gu) || []).some((p) => !p.split(/[\\/]/).includes("..") && existsSync(join(repo, p)));

export function touchesRepo(text, { repo, goals = [], env = process.env }) {
  const t = flat(text);
  if (RUNNER.test(t) || goals.some((g) => flat(g).trim() && t.includes(flat(g))) || namesPath(text, repo)) return true;
  return formsOf(filesOf(repo, env), repo).some((f) => t.includes(f));
}

// The runner's own files in the run folder: records, not harnesses.
const OWN = /^(?:gate-.*|state|matrix|evidence|notes|\.seq-\d+)\.md$/;

const isHarness = (p) => {
  const st = statSync(p, { throwIfNoEntry: false });
  return Boolean(st?.isFile()) && st.size <= MAX_BYTES;
};

// Folder by folder: a Node before 18.17 takes readdir's `recursive` without a word and lists the top folder only.
const filesUnder = (d, under = "") => readdirSync(join(d, under)).flatMap((name) => {
  const p = join(under, name);
  if (!statSync(join(d, p), { throwIfNoEntry: false })?.isDirectory()) return [p];
  return /^(?:node_modules|\.git)$/.test(name) ? [] : filesUnder(d, p);
});

export function harnessText(cmd, d) {
  const all = filesUnder(d).filter((p) => !OWN.test(p) && isHarness(join(d, p)));
  const read = new Set();
  let text = String(cmd);
  for (;;) {
    const t = flat(text);
    const next = all.filter((p) => !read.has(p) && t.includes(flat(basename(p))));
    if (!next.length) break;
    for (const p of next) {
      read.add(p);
      text += `\n${readFileSync(join(d, p), "utf8")}`;
    }
  }
  return !read.size && flat(cmd).includes(flat(d).trimEnd()) ? null : text;
}

const SEEN = /^[# \t]*UQA-SEEN want=(.*?) \| got=(.*)$/gm; // node:test's TAP puts "# " before what a test prints

export function unseenWhy(output, source) {
  const lines = [...String(output).matchAll(SEEN)].map(([line, want, got]) => ({ line: line.slice(line.indexOf("UQA-SEEN")).trim(), want: want.trim(), got: got.trim() }));
  if (!lines.length) return "출력에 `UQA-SEEN want=<기대 신호> | got=<잰 값>` 줄이 없음";
  const off = lines.find((l) => !l.want || l.want !== l.got);
  if (off) return `기대와 잰 값이 다름: \`${off.line.slice(0, 200)}\``;
  return lines.every((l) => source?.includes(l.line)) ? `got 이 잰 값이 아니라 하네스에 적힌 글자임: \`${lines[0].line.slice(0, 200)}\`` : null;
}
