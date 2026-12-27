#!/usr/bin/env node
/*
 * compact-wiki helper: takes the snapshot, and finds what the compacted wiki lost against it.
 *
 *   node compact.mjs snapshot [--profile=omx] [--wiki=<folder>]
 *   node compact.mjs check --snapshot=<folder> [--without=<slug,...>] [--approved=<id,...>] [--profile=omx] [--wiki=<folder>]
 *
 * snapshot copies the wiki, compares the copy byte for byte, and lists the sentences two or more pages share.
 * check reads every sentence, tag and source of the snapshot and looks for it in the wiki as it is now. --without counts
 * pages as already deleted, so the check can run before wiki_delete; sentences still on two pages are then only shown,
 * for a merge goes one group of pages at a time. A sentence counts as kept when it stands word for
 * word on some page, or when one line holds all of its words and numbers (then it is listed for a person to compare).
 * Headings and links are not sentences: a merge changes both. A heading that is gone is listed for a person to read, and
 * does not change the exit code. A page that is not UTF-8 is copied but not read.
 * When --without finds nothing left, it prints the body of every page that differs from the snapshot, for a person to read
 * before the deletion: a fact can be kept and still stand in the wrong place. A page past the output limit is never cut:
 * it is named as not shown, and the last line asks for it to be read first.
 *
 * Exit: 0 nothing left to settle, 1 something is lost, repeated or linked to a removed page, 2 usage error or no wiki.
 * Reads the wiki and writes only the snapshot folder. Node built-ins only.
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const RESERVED = new Set(["index.md", "log.md", "environment.md"]);
const WIKILINK = /\[\[([^\]]+)\]\]/g;
// Words that carry no fact of their own, so a reworded sentence may drop them.
const EMPTY = new Set(["이다", "이며", "이고", "한다", "하며", "하고", "했다", "된다", "됐다", "있다", "그리고", "또는", "및", "은", "는", "이", "가", "을", "를", "의", "에", "로", "와", "과", "도", "그", "a", "an", "the", "is", "are", "was", "of", "to", "in", "and", "or"]);
const PARTICLE = /^(.)[은는이가을를의에로와과도]$/u;
// A number and the unit written onto it are one word: "4개" is not "4시간".
const WORD = /\d+(?:\.\d+)*(?:(?![은는이가을를의에로와과도])[\uac00-\ud7a3])?|[a-z0-9_]+|[\uac00-\ud7a3]+|\p{L}+/gu;
// What stands before the words of a line: a quote mark, a list mark or number, a checkbox. "2025. " and "12. 27. " open a date, not a list.
const LEAD = /^[\s>]*(?:[-*+]\s+|(?!\d{1,2}\.\s+\d{1,2}\.(?!\d))\d{1,3}[.)]\s+)?(?:\[[ xX]\]\s+)?/;
// Where a sentence ends. Not inside or right after a date: cut there, "2025. 12. 27. 회의" would pass once each number stands anywhere.
const SENTENCE_END = /(?<=[.!?。])(?<!\d\.(?=\s+\d{1,2}\.))(?<!\d\.\s+\d{1,2}\.|\d{4}\.\d{1,2}\.\d{1,2}\.)\s+/u;
// Bytes of page bodies one check prints. Claude Code cuts a command's output at 30,000 characters, Codex far earlier.
const BODY_LIMIT = { omc: 24000, omx: 8000 };
const LINK_LABEL = /^(?:관련|참고|같이 보기|see also|related|links?)?$/;

const fail = (why) => { throw new Error(why); };
const slugOf = (target) => `${target.split(/[#|]/)[0].trim().replace(/\.md$/, "")}.md`;
const idOf = (...parts) => createHash("sha256").update(parts.join("\0")).digest("hex").slice(0, 8);
const listed = (value) => new Set((value || "").split(",").map((s) => s.trim()).filter(Boolean));
const shown = (path) => relative(process.cwd(), path).split("\\").join("/") || ".";

/** One line or sentence without markdown marks, links and closing punctuation, so that only its words are compared. */
function plain(text) {
  return text.normalize("NFC").replace(WIKILINK, (_, inner) => ` ${inner.includes("|") ? inner.split("|").pop() : ""} `)
    .replace(LEAD, "").replace(/\*\*|__|`|~~/g, "")
    .replace(/\s+/g, " ").trim().replace(/[\s.。!?;:,]+$/u, "").toLowerCase();
}

const wordsOf = (text) => (text.match(WORD) || []).filter((w) => !EMPTY.has(w));

/** The frontmatter lists, the headings and the other body lines ({ text, prose }) of one page. */
function parse(name, raw) {
  const text = raw.replace(/^\ufeff/, "").replace(/\r\n/g, "\n"), front = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] || "";
  const list = (key) => [...(new RegExp(`^${key}:\\s*\\[(.*)\\]\\s*$`, "m").exec(front)?.[1] || "").matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|([^,\s][^,]*)/g)].map((m) => (m[1] ?? m[2] ?? m[3]).trim());
  const lines = [], headings = [], links = new Set(list("links").map(slugOf)), body = text.slice(front ? front.length + 9 : 0).trim();
  let fence = "";
  for (const line of body.split("\n")) {
    const mark = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1][0];
    if (mark && (!fence || fence === mark)) { fence = fence ? "" : mark; continue; }
    if (!fence) for (const [, inner] of line.matchAll(WIKILINK)) links.add(slugOf(inner));
    if (!fence && /^#{1,6}\s/.test(line)) headings.push(line.replace(/^#+\s+/, "").trim());
    else lines.push({ text: line, prose: !fence && !/^\s*\|/.test(line) });
  }
  return { name, body, lines, headings, links, tags: list("tags"), sources: list("sources"), bytes: Buffer.byteLength(raw), log: /^session-log/.test(name) };
}

/** Every page of a wiki folder but the reserved ones. A page that is not UTF-8 has no lines, and `unread` set. */
function pagesOf(dir, without = new Set()) {
  const names = readdirSync(dir).filter((n) => n.endsWith(".md") && !RESERVED.has(n) && !without.has(n)).sort();
  return names.map((name) => {
    const bytes = readFileSync(join(dir, name));
    try { return parse(name, new TextDecoder("utf-8", { fatal: true }).decode(bytes)); } catch { return { ...parse(name, ""), bytes: bytes.length, unread: true }; }
  });
}

/** The sentences of a page: { page, text (as written), key (plain), prose }. A line that only holds links has none. */
function sentences(page) {
  return page.lines.flatMap(({ text, prose }) => {
    // With no label beside the links, their display text is all the line says: "- [[b|예산은 4억 원으로 확정]]" is a sentence.
    const label = plain(text.replace(WIKILINK, " ")).replace(/[\s·,|:]+$/u, "");
    if ((/\[\[/.test(text) && LINK_LABEL.test(label || plain(text).replace(/[\s·,|:]+$/u, ""))) || /^\s*\|?[\s:|-]*$/.test(text)) return [];
    // The list number goes first: split with it, "1. 문을 연다." would be the two sentences "1." and "문을 연다."
    return (prose ? text.replace(LEAD, "").split(SENTENCE_END) : [text]).map((s) => ({ page: page.name, text: s.trim(), key: plain(s), prose })).filter((s) => wordsOf(s.key).length);
  });
}

/** Sentences of four or more words that stand on two or more pages. Session logs repeat by nature and are left out. */
function repeats(pages) {
  const seen = new Map();
  for (const s of pages.filter((p) => !p.log).flatMap(sentences)) {
    if (!s.prose || wordsOf(s.key).length < 4) continue;
    if (!seen.has(s.key)) seen.set(s.key, { id: idOf("repeat", s.key), text: s.text, pages: new Set() });
    seen.get(s.key).pages.add(s.page);
  }
  return [...seen.values()].filter((r) => r.pages.size > 1);
}

/** True when `key` stands in `text` as whole words: "1월 2일" is not in "11월 2일". */
function holds(text, key) {
  for (let at = text.indexOf(key); at !== -1; at = text.indexOf(key, at + 1)) {
    if (!/[\p{L}\p{N}.]$/u.test(text.slice(Math.max(0, at - 2), at)) && !/^(?:[\p{L}\p{N}]|\.\d)/u.test(text.slice(at + key.length, at + key.length + 2))) return true;
  }
  return false;
}

/** The words of a sentence a line (the set of its words) does not have. Korean endings may differ; numbers, Latin words and a closing "만" may not. */
function lacking(words, have) {
  return words.filter((w) => {
    if (have.has(w)) return false;
    if (!/^[\uac00-\ud7a3]+$/.test(w)) return true;
    const stem = PARTICLE.exec(w)?.[1] || w.slice(0, 2);
    return ![...have].some((h) => h.startsWith(stem) && (w.length < 3 || !w.endsWith("만") || h.endsWith("만")));
  });
}

/** Sentences of the snapshot the wiki lost, and those it only says in other words. */
function compare(before, now) {
  const joined = new Map(now.map((p) => [p.name, p.lines.map((l) => plain(l.text)).filter(Boolean).join(" ")])), all = [...joined.values()].join("\n"), known = new Set(wordsOf(all));
  const lines = now.flatMap((p) => p.lines.map((l) => ({ page: p.name, text: l.text.trim(), have: new Set(wordsOf(plain(l.text))) })).filter((l) => l.have.size));
  const lost = [], reworded = [], asked = new Set();
  for (const s of before.flatMap(sentences)) {
    if (asked.has(s.key) || holds(joined.get(s.page) || "", s.key) || holds(all, s.key)) continue;
    asked.add(s.key);
    const words = wordsOf(s.key);
    let near = { missing: words, line: null };
    for (const line of lines) {
      const missing = lacking(words, line.have);
      if (missing.length < near.missing.length) near = { missing, line };
      if (!missing.length) break;
    }
    (near.missing.length ? lost : reworded).push({ id: idOf(s.page, s.key), ...s, line: near.line, missing: lacking(words, known) });
  }
  return { lost, reworded };
}

/** Headings of the snapshot that stand nowhere now, as a heading or in a line. */
function lostHeadings(before, now) {
  const all = now.flatMap((p) => [...p.headings, ...p.lines.map((l) => l.text)]).map(plain).join("\n"), gone = new Map();
  for (const p of before) for (const text of p.headings) if (wordsOf(plain(text)).length && !holds(all, plain(text)) && !gone.has(plain(text))) gone.set(plain(text), { page: p.name, text });
  return [...gone.values()];
}

/** Tags and sources of the snapshot that no page has now, and pages gone that could not be read. */
function lostFields(before, now) {
  const names = new Set(now.map((p) => p.name)), unread = before.filter((p) => p.unread && !names.has(p.name));
  return ["tags", "sources"].flatMap((field) => {
    const have = new Set(now.flatMap((p) => p[field])), gone = new Map();
    for (const p of before) for (const v of p[field]) if (!have.has(v) && !gone.has(v)) gone.set(v, p.name);
    return [...gone].map(([value, page]) => ({ id: idOf(field, value), page, text: `${field}: ${value}` }));
  }).concat(unread.map((p) => ({ id: idOf("unread", p.name), page: p.name, text: "UTF-8 이 아니라 읽지 못한 쪽이 없어짐. 스냅샷에서 되돌림" })));
}

function copyTree(from, to) {
  mkdirSync(to);
  let files = 0;
  for (const name of readdirSync(from)) {
    const [a, b] = [join(from, name), join(to, name)], st = statSync(a);
    if (st.isDirectory()) files += copyTree(a, b);
    else if (st.isFile()) {
      copyFileSync(a, b);
      if (!readFileSync(a).equals(readFileSync(b))) fail(`사본이 원본과 다름: ${shown(b)}. 다른 프로그램이 위키를 쓰는지 본 뒤 다시 실행`);
      files += 1;
    }
  }
  return files;
}

const printRepeats = (list) => { for (const r of list) console.log(`  [${r.id}] ${r.text}\n      ${[...r.pages].join(", ")}`); };

function snapshot(wiki, profile) {
  const pages = pagesOf(wiki), now = new Date(), two = (n) => String(n).padStart(2, "0");
  if (!pages.length) fail(`정리할 쪽이 없음: ${shown(wiki)}`);
  const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  // OMX commits omx_wiki/, so a copy beside it would be committed with it: it goes under .omx/.
  const home = basename(wiki) === "omx_wiki" ? join(dirname(wiki), ".omx") : dirname(wiki), first = join(home, `${basename(wiki) === "omx_wiki" ? "wiki" : basename(wiki)}.bak-${stamp}`);
  mkdirSync(home, { recursive: true });
  let to = first;
  for (let n = 2; existsSync(to); n += 1) to = `${first}-${n}`;
  const files = copyTree(wiki, to), shared = repeats(pages);
  console.log(`스냅샷: ${shown(to)} (파일 ${files}개, 원본과 같음)\n쪽: ${pages.length}개, ${pages.reduce((n, p) => n + p.bytes, 0)}바이트`);
  console.log(shared.length ? `두 쪽 이상에 있는 문장 ${shared.length}개. 하나씩 어느 쪽에 남길지 계획에 적음:` : "두 쪽 이상에 똑같이 있는 문장: 없음. 말이 다른 겹침은 읽어서 찾음");
  printRepeats(shared);
  for (const p of pages.filter((q) => q.unread)) console.log(`UTF-8 이 아니라 읽지 못한 쪽, 고치거나 지우지 않음: ${p.name}`);
  const where = profile ? ` --profile=${profile}` : ` "--wiki=${shown(wiki)}"`;
  // Each argument is quoted whole: PowerShell cuts a bare one at a comma or a dot.
  console.log(`지우기 전에 돌릴 명령: node "${fileURLToPath(import.meta.url)}" check "--snapshot=${shown(to)}"${where} "--without=<지울 슬러그,...>"`);
  return 0;
}

function report({ lost, reworded, headings, shared, dangling, passed, later }) {
  if (lost.length) console.log(`빠진 것 ${lost.length}개. 원래 문장을 새 쪽에 그대로 넣음:`);
  for (const s of lost) console.log(`  [${s.id}] ${s.page}: ${s.text}${s.missing?.length ? `\n      새 위키에 없는 말: ${s.missing.join(", ")}` : ""}`);
  if (dangling.length) console.log(`없어질 쪽을 가리키는 링크 ${dangling.length}개. 새 쪽으로 바꾸거나 뺌:`);
  for (const d of dangling) console.log(`  ${d.from}: [[${d.to.replace(/\.md$/, "")}]]`);
  if (shared.length) console.log(`두 쪽 이상에 남은 문장 ${shared.length}개. ${later ? "맨 끝 check 전까지 " : ""}한 쪽에만 남김:`);
  printRepeats(shared);
  if (reworded.length) console.log(`말이 바뀐 문장 ${reworded.length}개. 뜻이 같은지 읽어 봄:`);
  for (const s of reworded) console.log(`  ${s.page}: ${s.text}\n      지금 ${s.line.page}: ${s.line.text}`);
  if (headings.length) console.log(`없어진 제목 ${headings.length}개. 제목에만 있던 날짜, 판 번호, 결정이 있으면 새 쪽에 넣음:`);
  for (const h of headings) console.log(`  ${h.page}: ${h.text}`);
  if (passed.length) console.log(`--approved 로 넘긴 것 ${passed.length}개. 보고에 적음:`);
  for (const s of passed) console.log(`  [${s.id}] ${s.text}`);
}

/** Prints the pages whose body is not the snapshot's, the last written first. Returns how many did not fit and are only named. */
function printBodies(wiki, before, now, profile) {
  const was = new Map(before.map((p) => [p.name, p.body])), at = (p) => statSync(join(wiki, p.name)).mtimeMs;
  const changed = now.filter((p) => was.get(p.name) !== p.body).sort((a, b) => at(b) - at(a)), hidden = [];
  let left = BODY_LIMIT[profile === "omx" || basename(wiki) === "omx_wiki" ? "omx" : "omc"];
  if (changed.length) console.log(`본문이 스냅샷과 다른 쪽 ${changed.length}개. 끝까지 읽고, 지울 쪽의 사실이 맞는 자리에 있는지 봄. "과거 경위" 절에는 새 값과 부딪치는 옛 값만 둠:`);
  for (const p of changed) {
    const size = Buffer.byteLength(p.body);
    if (p.unread || size > left) { hidden.push(p); continue; }
    left -= size;
    console.log(`==== ${p.name} 시작 ====\n${p.body}\n==== ${p.name} 끝 ====`);
  }
  if (hidden.length) console.log(`본문을 보이지 않은 쪽 ${hidden.length}개(길거나 UTF-8 이 아님). wiki_read 로 끝까지 읽음:`);
  for (const p of hidden) console.log(`  ${p.name} (${p.bytes}바이트)`);
  return hidden.length;
}

/** The last line of a check: what is left, and what to do before the pages of --without go. */
function verdict(count, before, hidden) {
  if (count) return `남은 것 ${count}개: 아직 지우지 않고, 끝났다고 하지 않음`;
  if (!before) return "남은 것 0개";
  return `남은 것 0개: ${hidden ? `본문을 보이지 않은 쪽 ${hidden}개까지` : "위에 나온 본문을"} 읽고 맞으면 --without 의 쪽을 지워도 됨`;
}

function check(wiki, opts) {
  if (!opts.snapshot) fail("--snapshot=<스냅샷 폴더> 가 필요함");
  const from = resolve(opts.snapshot), without = new Set([...listed(opts.without)].map(slugOf)), approved = listed(opts.approved);
  if (!existsSync(from) || !statSync(from).isDirectory()) fail(`스냅샷이 없음: ${opts.snapshot}`);
  const before = pagesOf(from), now = pagesOf(wiki, without), names = new Set(now.map((p) => p.name));
  if (!before.length) fail(`스냅샷에 쪽이 없음: ${opts.snapshot}`);
  for (const n of without) if (!existsSync(join(wiki, n)) && !before.some((p) => p.name === n)) fail(`--without 의 쪽이 없음: ${n}`);
  const { lost, reworded } = compare(before, now), items = [...lost, ...lostFields(before, now)], shared = repeats(now);
  const removed = new Set(before.map((p) => p.name).filter((n) => !names.has(n)));
  const dangling = now.flatMap((p) => [...p.links].filter((to) => removed.has(to)).map((to) => ({ from: p.name, to })));
  const open = (list) => list.filter((x) => !approved.has(x.id)), left = { lost: open(items), shared: open(shared), dangling };
  report({ ...left, reworded, headings: lostHeadings(before, now), later: without.size > 0, passed: [...items, ...shared].filter((x) => approved.has(x.id)) });
  const size = (list) => `${list.length}쪽 ${list.reduce((n, p) => n + p.bytes, 0)}바이트`, count = left.lost.length + dangling.length + (without.size ? 0 : left.shared.length);
  const hidden = without.size && !count ? printBodies(wiki, before, now, opts.profile) : 0;
  console.log(`스냅샷 ${size(before)}, 지금 ${size(now)}${without.size ? " (--without 의 쪽을 뺀 값)" : ""}`);
  console.log(verdict(count, without.size > 0, hidden));
  return count ? 1 : 0;
}

function main([command, ...rest]) {
  const opts = {};
  for (const arg of rest) {
    const m = /^--(profile|wiki|snapshot|without|approved)=(.*)$/s.exec(arg);
    if (!m) fail(`모르는 인자: ${arg}`);
    opts[m[1]] = m[2];
  }
  if (!["snapshot", "check"].includes(command)) fail("쓰는 법: node compact.mjs snapshot | check --snapshot=<폴더> [--without=<슬러그,...>] [--approved=<id,...>] [--profile=omx] [--wiki=<폴더>]");
  if (opts.profile && !["omc", "omx"].includes(opts.profile)) fail(`모르는 --profile: ${opts.profile}`);
  const wiki = resolve(opts.wiki || (opts.profile === "omx" ? "omx_wiki" : join(".omc", "wiki")));
  if (!existsSync(wiki) || !statSync(wiki).isDirectory()) fail(`위키가 없음: ${wiki}. 프로젝트 폴더에서 실행하거나 --wiki=<폴더> 를 줌`);
  return command === "snapshot" ? snapshot(wiki, opts.wiki ? "" : opts.profile || "omc") : check(wiki, opts);
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(`compact: ${error.message}`);
  process.exitCode = 2;
}
