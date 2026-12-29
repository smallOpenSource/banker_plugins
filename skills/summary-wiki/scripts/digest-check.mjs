#!/usr/bin/env node
// summary-wiki: 위키를 직접 열거해 지문을 내고, 만든 digest 를 원본 페이지와 견준다. 의존성 없음, Node 16.7 이상.
//
//   node digest-check.mjs [--dir <위키>] [--pages <slug,...>]                             열거, 크기, 지문(0단계)
//   node digest-check.mjs <digest> --before <지문> [--dir <위키>] [--pages <slug,...>] [--lint <omc|omx>:<수>]
//                                                                                         검증(4단계)
//
// 틀린 것이 없으면 "[보낼 글]" 줄 아래에 사용자에게 보낼 답을 완성해 낸다. 수와 "그대로", "덧붙음" 은 0단계와 견준 결과다.
// 원본에서 비밀값으로 보인 글은 어느 줄에도 찍지 않는다. --lint 는 wiki_lint 를 따로 돌렸을 때 그 수를 받는다.
// 페이지에는 쓰지 않는다. wiki_lint 는 append_wiki 의 wiki.mjs 로 돌리므로 log.md 에 한 항목이 덧붙는다.
// 종료 코드: 0 틀린 것 없음, 1 틀린 것 있음, 2 인자가 잘못됨. "다시 볼 항목" 은 낱말로 짐작한 것이라 0 이다.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const RESERVED = new Set(["index.md", "log.md", "environment.md"]);
const COMPARING = ["동일", "같음", "같은", "마찬가지", "중복", "참조", "참고", "대체", "낡", "최신", "구 기록", "옛 기록", "same as", "see also", "superseded", "outdated", "deprecated"];
const HERE = dirname(fileURLToPath(import.meta.url));

const listPages = (dir) => readdirSync(dir).filter((f) => f.endsWith(".md") && !RESERVED.has(f)).sort();

export function fingerprint(dir) {
  const h = createHash("sha256");
  for (const f of listPages(dir)) h.update(`${f}\0`).update(readFileSync(join(dir, f))).update("\0");
  return h.digest("hex").slice(0, 16);
}

const logOf = (dir) => (existsSync(join(dir, "log.md")) ? readFileSync(join(dir, "log.md")) : Buffer.alloc(0));
const logHash = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 8);

// 0단계의 상태: 페이지 지문, log.md 의 크기, log.md 의 지문
function stateOf(dir) {
  const log = logOf(dir);
  return `${fingerprint(dir)}-${log.length}-${logHash(log)}`;
}

// 0단계 뒤에 log.md 가 어떻게 됐는지. 덧붙은 항목은 종류마다 센다.
export function logChange(log, size, hash) {
  if (log.length < size || logHash(log.subarray(0, size)) !== hash) return "log.md 는 0단계에 있던 내용이 바뀜";
  const added = log.subarray(size).toString("utf8"), kinds = new Map();
  if (!added.trim()) return "log.md 도 그대로임";
  for (const [, kind] of added.matchAll(/^## \[[^\]\n]*\] (\S+)/gm)) kinds.set(kind, (kinds.get(kind) || 0) + 1);
  if (!kinds.size) return "log.md 에 항목이 아닌 글이 덧붙음";
  return `log.md 에 ${[...kinds].map(([kind, n]) => `${kind} 항목 ${n}개`).join(", ")}가 덧붙음`;
}

// 1,200 은 1200, 14:00 은 14, 08 은 8 로 본다.
const numbers = (s) => (s.replace(/(\d),(?=\d{3})/g, "$1").replace(/:00\b/g, "").match(/\d+(?:\.\d+)*/g) || []).map((x) => x.replace(/^0+(?=\d)/, ""));
const slugIn = (text, slug) => new RegExp(`(?<![A-Za-z0-9-])${slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9-])`, "i").test(text);
// "관련: [[a]], [[b]]" 처럼 풀이 없이 슬러그만 늘어놓은 줄
const isRelatedLine = (line) => /^\s*(?:[-*]\s+)?(?:관련|연관|related|see also)(?:\s+(?:페이지|문서|슬러그|pages?))*\s*:?\s+[^\s,·]+(?:\s*[,·]\s*[^\s,·]+)*\s*$/i.test(line);

// 다른 페이지와 견준 말로 보이는 까닭. 원본에 같은 말이 있으면 그 페이지의 사실이므로 찍지 않는다.
export function comparison(item, source, otherSlugs) {
  if (isRelatedLine(item)) return "";
  const text = item.replace(/원본[^,.()]*(?:참조|참고)/g, "");
  const prose = source.replace(/^---\n[^]*?\n---\n/, "").split("\n").filter((l) => !isRelatedLine(l)).join("\n");
  const found = [...otherSlugs.filter((s) => s.includes("-")), ...COMPARING].filter((w) => slugIn(text, w) && !slugIn(prose, w));
  return found.join(", ");
}

// "30초, 2분" 이나 "화요일, 목요일" 처럼 같은 꼴이 이어진 나열인지 본다.
function sameShape(left, right) {
  const kind = (w) => (/^\d[\d.,]*$/.test(w) ? "수" : /^\d/.test(w) ? "수와 단위" : /^[\x21-\x7e]+$/.test(w) ? "영문" : `한글 ${w.slice(-1)}`);
  return kind(left) === kind(right);
}

// 항목 끝에 붙은 "; 출처 `<경로>`", "(원본 참조)" 를 뗀다. 출처 표기는 사실이 아니다.
const withoutSource = (item) => item.replace(/[\s;,.(]*(?:출처|원본)\s*(?:경로|파일)?\s*:?\s*(?:(?:`[^`]*`|[^\s`]+\.md)\s*(?:참조|참고|확인)?|참조|참고|확인)[\s).]*$/, "");

// 쉼표나 마침표 뒤에 다른 사실이 이어진 것으로 보이는지. 나열은 아니다.
export function hasTwoFacts(item) {
  if (isRelatedLine(item)) return false;
  const text = withoutSource(item).replace(/^\s*[-*]\s+/, "").replace(/\([^)]*\)|`[^`]*`/g, "x").trim();
  if (/;\s|[^\s.]{2,}\.\s+\S/.test(text)) return true;
  const parts = text.split(/[,，]\s+/).map((p) => p.split(/\s+/));
  return parts.slice(1).some((words, i) => {
    const before = parts[i];
    const inList = i > 0 && before.length === 1;
    return words.length > 1 && !inList && !sameShape(before[before.length - 1], words[0]);
  });
}

// "비밀번호: 값" 꼴에서 값으로 보이는 것. 글자와 숫자가 섞인 8자 이상만 보고, <자리 표시> 와 $변수는 뺀다.
function secretsIn(source) {
  const shape = /(?:비밀번호|암호|토큰|시크릿|자격증명|password|passwd|token|secret|api[ _-]?key)\s*[:=]\s*[`"']?(?![<$[{*])(?=[^\s`"'|]*\d)(?=[^\s`"'|]*[A-Za-z])([^\s`"'|]{8,})/gi;
  return source.split("\n").flatMap((line, i) => [...line.matchAll(shape)].map((m) => ({ line: i + 1, value: m[1] })));
}

// 찍을 글에서 가릴 값. 위와 달리 숫자가 없는 값도 넣는다. 틀렸다고 하는 근거로는 쓰지 않는다.
function maskerOf(source) {
  const shape = /(?:비밀번호|암호|토큰|시크릿|자격증명|password|passwd|token|secret|api[ _-]?key)[`"'*]*\s*[:=]\s*[`"'*]*(?![<$[{])([^\s`"'|*가-힣]{6,})/gi;
  const values = [...source.matchAll(shape)].map((m) => m[1]).sort((a, b) => b.length - a.length);
  return (text) => values.reduce((s, value) => s.split(value).join("<가림>"), text);
}

const MARK = /^\s*[-*]\s+비밀값 뺌:/;
// "비밀값 뺌: <종류>" 항목의 종류. 비었거나 값으로 보이는 글이 든 것은 세기만 하고 내지 않는다.
export function hiddenKinds(items) {
  const kinds = items.filter((i) => MARK.test(i)).map((i) => withoutSource(i.replace(MARK, "")).trim());
  const good = kinds.filter((k) => k && !k.split(/\s+/).some((w) => w.length >= 8 && /\d/.test(w)));
  return { good, bad: kinds.length - good.length };
}
const looksHidden = (item) => /비밀번호|암호|토큰|시크릿|자격|비밀값|민감|password|token|secret|api[ _-]?key/i.test(item) && /비공개|제외|제거|가림|가렸|뺌|뺐|비움|미기재|생략|redact/i.test(item);

const sectionsOf = (digest) => digest.replace(/\r\n/g, "\n").split(/^## /m).slice(1).map((s) => ({
  title: s.split("\n")[0].trim(),
  path: (s.match(/`([^`\n]+\.md)`/) || [])[1],
  items: s.split("\n").filter((l) => /^\s*[-*] /.test(l)),
}));

function reviewSection(section, file, dir) {
  const source = readFileSync(join(dir, file), "utf8").replace(/\r\n/g, "\n");
  const have = new Set(numbers(source));
  const others = listPages(dir).filter((f) => f !== file).map((f) => f.slice(0, -3));
  const secrets = secretsIn(source), masked = maskerOf(source);
  const review = section.items.filter((item) => !MARK.test(item)).flatMap((item) => {
    const missing = [...new Set(numbers(withoutSource(item)))].filter((n) => !have.has(n));
    const compared = comparison(item, source, others);
    const why = [missing.length && `원본에 없는 숫자 ${missing.join(" ")}`, compared && `견줌 ${compared}`, hasTwoFacts(item) && "사실 둘", looksHidden(item) && '비밀값을 뺀 줄이면 "비밀값 뺌: <종류>" 로 적음'].filter(Boolean);
    return why.length ? [`  ${masked(item.trim())}\n    까닭: ${why.join(" / ")}`] : [];
  });
  const marks = hiddenKinds(section.items);
  const leaked = secrets.filter(({ value }) => section.items.some((item) => item.includes(value)));
  const wrong = leaked.map(({ line }) => `비밀값이 digest 에 있음: ${file}(원본 ${line}번째 줄)`);
  if (marks.bad) wrong.push(`"비밀값 뺌:" 뒤가 비었거나 값으로 보이는 글이 있음. 종류만 적음: ${file}`);
  if (secrets.length && !leaked.length && !section.items.some((item) => MARK.test(item) || looksHidden(item))) {
    review.push(`  (표시 없음)\n    까닭: 원본 ${secrets[0].line}번째 줄이 비밀값으로 보임. 뺐으면 "- 비밀값 뺌: <종류>" 를 이 절에 더함`);
  }
  const unmarked = secrets.length && !section.items.some((item) => MARK.test(item)) ? [`비밀값 표시 없음: ${section.path} (원본 ${secrets[0].line}번째 줄이 비밀값으로 보임)`] : [];
  return { review, wrong, hidden: [...marks.good.map((kind) => `비밀값 뺌: ${section.path} (${masked(kind)})`), ...unmarked] };
}

// 절과 페이지가 하나씩 맞는지 보고, 맞는 절의 항목을 원본과 견준다.
export function compare(digest, dir, pages) {
  const fileAt = new Map(pages.map((f) => [resolve(dir, f), f]));
  const sections = sectionsOf(digest);
  const seen = new Set(), wrong = [], review = [], hidden = [];
  for (const s of sections) {
    const file = s.path && fileAt.get(resolve(s.path));
    if (!file) { wrong.push(`출처 경로가 없거나 열거에 없음: ## ${s.title}`); continue; }
    if (seen.has(file)) wrong.push(`절이 둘: ${file}`);
    seen.add(file);
    const found = reviewSection(s, file, dir);
    if (found.review.length) review.push({ path: s.path, items: found.review });
    wrong.push(...found.wrong);
    hidden.push(...found.hidden);
  }
  wrong.push(...pages.filter((f) => !seen.has(f)).map((f) => `절이 없는 페이지: ${f}`));
  return { count: sections.length, wrong, review, hidden };
}

// wiki.mjs 가 다른 위키를 볼 자리면 돌리지 않는다. 그 위키의 log.md 에 쓰게 된다.
async function lintCount(dir) {
  const lib = ["append_wiki", "banker-append_wiki"].map((d) => join(HERE, "..", "..", d, "wiki.mjs")).find((p) => existsSync(p));
  if (!lib) return { why: "append_wiki 의 wiki.mjs 가 없음" };
  try {
    const wiki = await import(pathToFileURL(lib).href);
    const omx = basename(resolve(dir)) === "omx_wiki";
    const target = omx ? join(wiki.omxRootOf(), "omx_wiki") : wiki.resolveWikiDir();
    if (!existsSync(target) || realpathSync.native(target) !== realpathSync.native(dir)) return { why: `wiki.mjs 가 보는 위키가 다름: ${target}` };
    const r = wiki.runTool("wiki_lint", {}, omx ? "omx" : "omc");
    return r.isError ? { why: r.text } : { pages: r.data.stats.totalPages };
  } catch (e) {
    return { why: e.message };
  }
}

function lintLine(lint, all) {
  if (lint.why) return `wiki_lint: 세지 못함(${lint.why})`;
  const less = lint.pages < all ? `, 프론트매터를 읽지 못한 페이지 ${all - lint.pages}` : "";
  return `wiki_lint: ${lint.pages}(경로: ${lint.by || "banker 대체 wiki.mjs"}${less})`;
}

// git 이 digest 를 커밋에 넣을 수 있는지. 저장소가 아니거나 git 이 없으면 줄을 내지 않는다.
function gitLine(digest) {
  const { status } = spawnSync("git", ["check-ignore", "-q", "--", digest], { stdio: "ignore", windowsHide: true });
  if (status === 0) return ["git: 무시되는 자리라 커밋에 들어가지 않음"];
  return status === 1 ? ["git: 무시되지 않아 커밋에 들어갈 수 있음"] : [];
}

function answer({ digest, count, pages, all, lint, hidden, log }) {
  const part = pages < all ? `전체 ${all} 페이지 가운데 ${pages} 페이지만` : `${pages} 페이지 전부`;
  return [
    `위키 요약: ${digest}`,
    ...[
      `범위: ${part}(예약파일 3종 제외, 파일 직접 열거)`,
      `대조: 페이지 ${pages}, 절 ${count}, ${lintLine(lint, all)}, 지문 일치`,
      ...(hidden.length ? hidden : ["비밀값 뺌: 없음"]),
      `위키: 페이지 파일은 그대로이고, ${log}`,
      ...gitLine(digest),
    ].map((line) => `- ${line}`),
  ].join("\n");
}

async function check(opts, dir, pages) {
  const all = listPages(dir).length, [before, size, hash] = opts.before.split("-");
  const { count, wrong, review, hidden } = compare(readFileSync(opts.digest, "utf8"), dir, pages);
  const lint = opts.lint || await lintCount(dir);
  if (lint.pages > all) wrong.push(`wiki_lint 가 열거보다 많음: ${lint.pages}, ${all}`);
  const now = fingerprint(dir);
  if (now !== before) wrong.push(`지문이 0단계와 다름: ${before}, ${now}`);
  if (wrong.length) console.log(`틀린 것 ${wrong.length}개. 고친 뒤 다시 돌림. 보낼 글은 그때 나옴\n${wrong.map((w) => `  ${w}`).join("\n")}`);
  const n = review.reduce((sum, r) => sum + r.items.length, 0);
  if (n) console.log(`다시 볼 항목 ${n}개(원본을 다시 열어 봄. 맞으면 그대로 두고, 고쳤으면 다시 돌림)\n${review.map((r) => `${r.path}\n${r.items.join("\n")}`).join("\n")}`);
  if (wrong.length) return 1;
  if (lint.why) console.log("wiki_lint 를 세지 못함. 직접 돌린 뒤 --lint omc:<수>(OMC MCP) 나 --lint omx:<수>(omx wiki) 를 붙여 다시 돌림");
  console.log(`[보낼 글]\n${answer({ digest: opts.digest, count, pages: pages.length, all, lint, hidden, log: logChange(logOf(dir), Number(size), hash) })}`);
  return 0;
}

function list(dir, pages) {
  const bytes = pages.reduce((sum, f) => sum + readFileSync(join(dir, f)).length, 0);
  console.log(`위키: ${dir}\n${pages.map((f) => `${dir}/${f}`).join("\n")}\n페이지: ${pages.length}\n크기: ${Math.ceil(bytes / 1024)}KB\n지문: ${stateOf(dir)}`);
  return 0;
}

function lintArg(value) {
  const [, by, pages] = /^(omc|omx):(\d+)$/.exec(value) || [];
  if (!by) throw new Error(`--lint 는 omc:<수> 나 omx:<수> 임: ${value}`);
  return { pages: Number(pages), by: by === "omc" ? "OMC MCP" : "omx wiki" };
}

export function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = /^--(dir|pages|before|lint)$/.exec(argv[i]);
    if (flag && argv[i + 1]) opts[flag[1]] = argv[++i];
    else if (!argv[i].startsWith("-") && !opts.digest) opts.digest = argv[i];
    else throw new Error(`알 수 없거나 값이 없는 인자: ${argv[i]}`);
  }
  if (opts.digest && !/^[0-9a-f]{16}-\d+-[0-9a-f]{8}$/.test(opts.before || "")) throw new Error("--before 에 0단계의 `지문:` 뒤 글을 통째로 넘김");
  if (opts.lint) opts.lint = lintArg(opts.lint);
  return opts;
}

function pick(dir, names) {
  const all = listPages(dir);
  if (!names) return all;
  const wanted = names.split(",").map((s) => `${s.trim().replace(/\.md$/, "")}.md`);
  const none = wanted.filter((f) => !all.includes(f));
  if (none.length) throw new Error(`위키에 없는 페이지: ${none.join(", ")}`);
  return all.filter((f) => wanted.includes(f));
}

async function main(argv) {
  try {
    const opts = parseArgs(argv);
    const dir = (opts.dir || [".omc/wiki", "omx_wiki"].find((d) => existsSync(d)) || "").replace(/[\\/]+$/, "");
    if (!dir || !existsSync(dir)) { console.log("위키 없음"); return 1; }
    const pages = pick(dir, opts.pages);
    return opts.digest ? await check(opts, dir, pages) : list(dir, pages);
  } catch (e) {
    console.error(`digest-check: ${e.message}`);
    return 2;
  }
}

const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
