#!/usr/bin/env node
/*
 * Did a key the tools found stay in the result folder? Never prints a value.
 *   node key-leftovers.mjs <repository> <result folder> [<report file>...]
 * Takes each secret finding from the JSON files in the result folder (gitleaks, detect-secrets, semgrep), reads the
 * value from the repository at that file and line (at that commit when gitleaks read the history), and looks for it in every file
 * of the folder: raw results, stderr, runners, the report. A value lives only in this process and in a git pipe, so it
 * is in no command line, process list or shell history. It also looks for key shapes no tool reports a line for, such
 * as a token in a commit message (gitleaks and trivy copy the message) or in a URL (pip-audit copies the line).
 * Exit 0: none is there. 1: some file has one (named). 2: not measured, or only in part. Zero deps, node >= 16.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

const SHAPES = [/\b[sr]k_live_[0-9A-Za-z]{16,}/, /\bgh[pousr]_[0-9A-Za-z]{30,}/, /\bgithub_pat_\w{30,}/, /\bglpat-[\w-]{20,}/, /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[abeoprs]-[0-9A-Za-z-]{10,}/, /\bsk-[\w-]{24,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /:\/\/[^\s/@"'`<>{}$*\\]{8,}@/];
// semgrep: only the rules about a key written in the code (CWE-259, 321, 798)
const inCode = (r) => /CWE-(?:259|321|798)\b/.test(JSON.stringify(r.extra?.metadata?.cwe ?? "")) || /\.secrets?\.|hard-?coded/i.test(r.check_id);
const MIN = 6; // a shorter value is in ordinary text by chance

// PowerShell 5.1 writes `>` as UTF-16
const decode = (b) => (b[0] === 0xff && b[1] === 0xfe ? b.toString("utf16le", 2) : b.toString("utf8", b[0] === 0xef && b[1] === 0xbb ? 3 : 0));
const plain = (s) => s.replace(/\\u00([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\(["'\\/])/g, "$1");
const sha1 = (s) => createHash("sha1").update(s).digest("hex");

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.isFile()) yield p;
  }
}

// The secret findings of one tool's JSON, or null when it is not one.
function findings(text) {
  if (!/^\s*[[{]/.test(text)) return null;
  let d;
  try { d = JSON.parse(text); } catch { return null; }
  if (Array.isArray(d)) {
    if (d.length && !d.every((f) => f && f.RuleID && f.File)) return null;
    return d.map((f) => ({ file: f.File, commit: f.Commit, from: f.StartLine, to: f.EndLine, cols: [f.StartColumn, f.EndColumn], value: /^REDACTED$|\.\.\.$/.test(f.Secret || "REDACTED") ? "" : f.Secret }));
  }
  if (d.plugins_used && d.results) {
    return Object.entries(d.results).flatMap(([file, l]) => l.map((f) => ({ file, from: f.line_number, sha1: f.hashed_secret, pem: f.type === "Private Key" })));
  }
  if (d.paths && Array.isArray(d.results)) {
    return d.results.filter(inCode).map((r) => ({ code: true, file: r.path, from: r.start.line, to: r.end.line, cols: [r.start.col, r.end.col] }));
  }
  return null;
}

// The file as it was at that commit. The Codex Linux sandbox can lose what a child writes to a pipe though it exits 0
// (0.179.0: a node program's output, not git's). Without output: the file in the working tree, but only when git says by
// its exit status that it is the same content. Another line taken for the value would make "none is there" false.
function atCommit(root, commit, rel) {
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k))), GIT_NO_LAZY_FETCH: "1" };
  const blob = `${commit}:${rel.replace(/\\/g, "/")}`;
  const git = (args, stdout) => spawnSync("git", ["-C", root, ...args], { env, stdio: ["ignore", stdout, "ignore"], maxBuffer: 1 << 28, windowsHide: true });
  const r = git(["cat-file", "blob", blob], "pipe");
  if (r.status === 0 && r.stdout?.length) return r.stdout;
  const now = readFileSync(resolve(root, rel));
  const id = (b) => createHash(commit.length === 64 ? "sha256" : "sha1").update(`blob ${b.length}\0`).update(b).digest("hex");
  // the second: checked out with CRLF
  const same = [now, Buffer.from(now.toString("latin1").replace(/\r\n/g, "\n"), "latin1")]
    .some((b) => git(["diff", "--quiet", "--no-ext-diff", "--no-textconv", blob, id(b)], "ignore").status === 0);
  return same ? now : null;
}

function reader(root) {
  const seen = new Map();
  const load = (file, commit) => {
    // macOS: a tool may name /tmp as /private/tmp
    const rel = (isAbsolute(file) ? [root, realpathSync(root)].map((r) => relative(r, file)) : [file]).find((r) => !r.startsWith("..") && !isAbsolute(r));
    if (!rel) return null;
    try {
      const bytes = commit ? atCommit(root, commit, rel) : readFileSync(resolve(root, rel));
      return bytes && decode(bytes).split("\n");
    } catch { return null; }
  };
  return (file, commit) => {
    const k = `${commit || ""}:${file}`;
    if (!seen.has(k)) seen.set(k, load(file, commit));
    return seen.get(k);
  };
}

// The words of a match that can be the value: those after the first "=" or ":" when it has one (the name is before it).
function words(match) {
  const s = match.replace(/\\[nrt]/g, " ");
  const at = s.search(/[:=]/);
  return (s.slice(at + 1).match(/[^\s"'`=:,;(){}<>[\]\\@]{6,}/g) || []).filter((w) => !w.includes("-----"));
}

// detect-secrets gives the SHA-1 of the value: the part of the line that has it is the value.
function byHash(line, want) {
  const parts = [...line.matchAll(/(["'`])(.*?)\1/g)].map((m) => m[2]).concat(line.split(/\s+/), line.split(/[\s"'`=:,;(){}<>[\]@]+/));
  const hit = parts.find((p) => p && sha1(p) === want);
  if (hit || line.length > 400) return hit || "";
  for (let i = 0; i < line.length; i++) for (let j = i + 1; j <= line.length; j++) if (sha1(line.slice(i, j)) === want) return line.slice(i, j);
  return "";
}

// For a GitHub token it is the SHA-1 of the prefix alone: take the word that has it.
function hashed(line, want) {
  const part = byHash(line, want);
  return part && part.length < MIN ? words(line).filter((w) => w.includes(part)) : [part];
}

// A private key: from its first line to the END line.
function pemWords(lines) {
  const end = lines.findIndex((l) => l.includes("-----END"));
  return words(lines.slice(0, end < 0 ? 40 : end + 1).join(" "));
}

function valuesOf(f, lines) {
  if (f.value) return [f.value];
  if (!lines || !(f.from >= 1) || f.from > lines.length) return [];
  if (f.pem) return pemWords(lines.slice(f.from - 1));
  const line = lines[f.from - 1].replace(/\r$/, "");
  if (f.sha1) return hashed(line, f.sha1);
  if (f.code) return [...lines.slice(f.from - 1, f.to).join("\n").matchAll(/(["'`])([^\s"'`]+)\1/g)].map((m) => m[2]);
  if (f.to > f.from) return words(lines.slice(f.from - 1, f.to).join(" "));
  // gitleaks counts columns one off from the second line on
  return words(line.slice(Math.max(0, f.cols[0] - 2), f.cols[1] + 1));
}

function collect(root, files) {
  const read = reader(root), values = new Set(), sources = [], hashed = [];
  let missed = 0;
  for (const { name, text } of files) {
    const found = findings(text);
    if (!found) continue;
    sources.push(`${name} ${found.length}건`);
    if (found.some((f) => f.sha1)) hashed.push(name);
    for (const f of found) {
      const got = valuesOf(f, read(f.file, f.commit)).filter((v) => v.length >= MIN);
      if (!got.length) missed++;
      got.forEach((v) => values.add(v));
    }
  }
  return { values: [...values], sources, hashed, missed };
}

// Every file under the given folders and files, as text.
function load(targets) {
  const files = [], unread = [];
  for (const t of targets) {
    const dir = statSync(t).isDirectory();
    for (const p of dir ? walk(resolve(t)) : [t]) {
      const name = JSON.stringify(dir ? relative(resolve(t), p) : t);
      try { files.push({ name, text: decode(readFileSync(p)) }); } catch { unread.push(name); }
    }
  }
  return { files, unread };
}

function leftovers(files, values) {
  return files.map(({ name, text }) => {
    const both = `${text}\n${plain(text)}`;
    return { name, n: values.filter((v) => both.includes(v)).length, shape: SHAPES.some((re) => re.test(both)) };
  }).filter((f) => f.n || f.shape);
}

// [exit code, the last line]
function verdict({ values, sources, missed }, left, { files, unread }) {
  if (left.length) return [1, `키가 남은 파일 ${left.length}개`];
  if (!sources.length) return [2, "재지 못함 - 결과 폴더에 시크릿 도구의 JSON 이 없음"];
  if (missed || unread.length) return [2, `일부만 잼 - 꺼낸 값 ${values.length}개는 파일 ${files.length}개에 없음`];
  return [0, `찾은 값 ${values.length}개가 파일 ${files.length}개에 없음`];
}

function main([root, ...targets]) {
  if (!targets.length || ![root, ...targets].every((p) => p && existsSync(p))) {
    console.log("판정: 재지 못함 - 쓰기: node key-leftovers.mjs <저장소> <결과 폴더> [<리포트 파일>...]");
    return 2;
  }
  const read = load(targets), found = collect(resolve(root), read.files), left = leftovers(read.files, found.values);
  console.log(`읽은 시크릿 결과: ${found.sources.join(", ") || "없음"}`);
  for (const f of left) console.log(`키가 남은 파일: ${f.name}(${f.n ? `찾은 값 ${f.n}개` : "키 모양의 글"})`);
  for (const n of found.hashed) console.log(`값의 SHA-1 이 있는 파일: ${n}(짧은 비밀번호는 되짚을 수 있음)`);
  for (const n of read.unread) console.log(`읽지 못한 파일: ${n}`);
  if (found.missed) console.log(`값을 꺼내지 못한 지적: ${found.missed}건`);
  const [code, line] = verdict(found, left, read);
  console.log(`판정: ${line}`);
  return code;
}

process.exitCode = main(process.argv.slice(2));
