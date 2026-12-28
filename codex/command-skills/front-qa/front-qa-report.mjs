#!/usr/bin/env node
/**
 * front-qa-report: checks what the model knows of a front-qa run and writes the finished report from it.
 *
 *   node front-qa-report.mjs <repo>/.omc/plans/front-qa-report.json      (Codex: <repo>/.omx/plans/front-qa-report.json)
 *
 * No such file, or one an earlier run left: writes the form to fill in. Else each evidence must name a real line of a
 * real file, no field may be left as the form has it, and the reviewers' verdicts are read from the runtime's records
 * (review-records.mjs) or, when there are none, from the file. Nothing wrong: the report between [보낼 글] and
 * [보낼 글 끝]. A run that cannot be finished says why in `stopped` and gets a report that lists what is missing.
 * Exit: 0 a report, 1 something to fill in or fix, 2 a wrong call.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { approved, readReviews } from "./review-records.mjs";

export const RULES = "rules-for-review.md";
const NONE = "없음", SAME = "같음", NOT_HERE = "해당 없음", UNTOLD = "적지 않음", MET = "충족", PARTLY = "충족(일부 자동 확인 못 함)";
const STATUSES = [MET, "미충족", "범위 한정", "후속 분리"];
// What a screen and its reference differ in without the spec saying so. A report that was asked only for "differences"
// told of the missing table the spec names, and not of the order of the rows.
export const COMPARED = ["목록의 차례", "거르는 조건과 계산 범위", "글과 표시 꼴", "빈 값과 잘못된 값", "처음 상태와 기본값"];

const FORM = {
  spec: "<스펙 파일 경로>",
  items: [{ item: "<번호와 스펙 항목. 스펙의 항목마다 하나씩>", status: `<${STATUSES.join(" | ")}>`, evidence: ["<파일:줄. 저장소 루트부터. 예: src/pages/login/LoginPage.tsx:42-64>"], why: "<충족이 아닐 때만 까닭>" }],
  reference: COMPARED.map((what) => ({ what, reference: `<레퍼런스의 동작. 이 화면에 없는 것이면 ${NOT_HERE}>`, before: `<고치기 전 이 저장소의 동작. 레퍼런스와 같았으면 ${SAME}>`, spec: `<스펙이 이것을 따로 정하면 그 문장, 정하지 않거나 나머지는 레퍼런스와 같게 하라는 말뿐이면 ${NONE}>`, now: `<맞춘 방법이나 맞추지 않은 까닭. ${NOT_HERE}이면 그 까닭>`, referenceAt: "<레퍼런스의 파일:줄>", beforeAt: `<고치기 전 커밋의 파일:줄. 그 커밋에 화면 파일이 없었으면 ${NONE}>`, nowAt: "<지금 코드의 파일:줄>" })),
  dependencies: [{ name: "<이름과 판. 더한 것이 없으면 이 목록을 []>", why: "<까닭>" }],
  unverified: [{ item: `<items 의 item 을 그대로. 어느 항목도 아니면 ${NONE}. 자동 시험으로 못 본 것이 없으면 이 목록을 []>`, what: "<무엇>", why: "<못 한 까닭>", evidence: ["<대신 본 근거 파일:줄>"], check: "<사용자가 확인할 방법 한 문장>" }],
  tests: { before: "<고치기 전 시험 수>", after: "<지금 시험 수>", gates: [{ command: "<직접 돌린 게이트 명령>", result: "<결과>" }] },
  left: ["<남은 것, 사용자가 정할 것, 더 알릴 것. 없으면 이 목록을 []>"],
  stopped: "<끝까지 하지 못했을 때만 멈춘 단계와 까닭>",
};
const PLAN_FORM = { rounds: "<Critic 의 판정까지 받은 회차 수>", architect: "<Architect 의 마지막 판정 줄 그대로. 없으면 판정 줄 없음>", critic: "<Critic 의 마지막 판정 줄 그대로>" };
const REVIEW_FORM = [{ by: "<구현을 검토시킨 하위 에이전트의 이름>", verdict: "<그 답의 판정 줄 그대로>" }];
const CLOSEOUT_FORM = "<`omc ralph closeout` 이 끝내 거부했을 때만 그 오류 줄 그대로>";
const RALPH_FORM = "<ralph 가 낸 RALPH COMPLETE 줄 그대로>";
const AGREED_FORM = "<합의하지 못한 계획으로 가자고 사용자가 답했을 때만 그 답>";

// ---- the file

// One line of text. A field as the form has it ("<...>") is empty.
function text(v) {
  const s = (typeof v === "string" ? v : v === undefined || v === null ? "" : JSON.stringify(v)).replace(/\s*\r?\n\s*/g, " ").trim();
  return /^<[^>]*>$/.test(s) ? "" : s;
}
const given = (v) => (Array.isArray(v) ? v : null);
const list = (v) => given(v) ?? (v === undefined || v === null || v === "" ? [] : [v]);
const record = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const code = (v) => (String(v).includes("`") ? `\`\` ${v} \`\`` : `\`${v}\``);
const cell = (v) => String(v).replace(/\|/g, "\\|");

// A file by its path from the repo, or as it is when it lies elsewhere (a reference of an earlier build may).
function pathOf(repo, file) {
  const ways = [[repo, file], [realpathSync(repo), realpathSync(file)]].map(([a, b]) => relative(a, b)).filter((r) => r && !r.startsWith("..") && !isAbsolute(r));
  return (ways[0] || file).replace(/\\/g, "/");
}

// git's answer in the repo, or null. No stdin: the Codex sandbox on Linux gives a child none it can read.
function git(repo, ...args) {
  const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", windowsHide: true, maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "ignore"] });
  return r.status === 0 ? r.stdout : null;
}
const oldText = (repo, base, file) => git(repo, "cat-file", "blob", `${base}:./${relative(repo, resolve(repo, file)).replace(/\\/g, "/")}`);

// The commit the run started from: the last one before the review rules were copied (step 2), unless the file names it.
export function baseOf(repo, told, since) {
  const commit = told ? git(repo, "rev-parse", "--verify", "--quiet", `${told}^{commit}`) : since && git(repo, "rev-list", "-1", `--before=${Math.floor(since / 1000)}`, "HEAD");
  return commit?.trim().slice(0, 12) || null;
}

/**
 * The newest change to a file of the run, from the commit `base` to the work tree: { file, at (ms) } or null. A file that
 * is gone has the time of its folder. `fresh` adds the files git does not track yet; a gate may write such files too.
 */
export function lastChange(repo, base, fresh = false) {
  if (!base) return null;
  const names = (...args) => (git(repo, ...args) || "").split("\0").filter(Boolean);
  const files = names("diff", "--name-only", "--relative", "-z", base).filter((f) => !/^\.om[cx]\//.test(f))
    .concat(fresh ? names("ls-files", "--others", "--exclude-standard", "-z").filter((f) => !/^\.[^/]+\//.test(f)) : []);
  const timeOf = (path) => (existsSync(path) ? statSync(path).mtimeMs : timeOf(dirname(path)));
  return files.map((file) => ({ file, at: timeOf(join(repo, file)) })).sort((a, b) => b.at - a.at)[0] || null;
}

function nowText(file) {
  try { return statSync(file).isFile() ? readFileSync(file, "utf8") : null; } catch { return null; }
}

// `value` ("파일:줄") in the work tree, or in the commit `base`: { at, said } or { problem }.
function linesAt(repo, value, base) {
  const m = /^(.+?):(\d+)(?:-(\d+))?$/.exec(value);
  if (!m) return { problem: "`파일:줄` 이나 `파일:줄-줄` 꼴이 아님" };
  const [, name, from, to = from] = m, file = resolve(repo, name), whole = base ? oldText(repo, base, name) : nowText(file);
  if (whole === null) return { problem: `${base ? `고치기 전 커밋(${base})에 ` : ""}없는 파일이거나 폴더임. 저장소 루트(${repo})부터 적음` };
  const all = whole.replace(/\r?\n$/, "").split(/\r?\n/);
  if (Number(from) < 1 || Number(to) < Number(from) || Number(to) > all.length) return { problem: `없는 줄. 그 파일은 ${all.length}줄` };
  const said = all.slice(Number(from) - 1, Number(to)).find((l) => l.trim());
  if (said === undefined) return { problem: "빈 줄" };
  return { at: `${base ? relative(repo, file).replace(/\\/g, "/") : pathOf(repo, file)}:${from}${to === from ? "" : `-${to}`}`, said: said.trim().slice(0, 100) };
}

/** What is wrong so far, and what each evidence points at. */
function notebook(repo, base) {
  const wrong = [], seen = new Map();
  const need = (v, where) => { const s = text(v); if (!s) wrong.push(`${where}: 비어 있음`); return s; };
  // The rows of a list that may be empty. A list that is not there is no answer, so it is not "none".
  const rows = (data, key, make) => {
    if (!given(data[key])) wrong.push(`${key}: 목록이 없음. 적을 것이 없으면 []`);
    return given(data[key])?.map((x, i) => make(x, `${key}[${i}]`)) ?? null;
  };
  const evidence = (v, where, must = true) => {
    const all = list(v).map((x) => text(x).replace(/^`+|`+$/g, "")).filter(Boolean);
    if (must && !all.length) wrong.push(`${where}: 근거가 없음`);
    return all.map((g, i) => {
      const r = linesAt(repo, g);
      if (r.problem) wrong.push(`${where}[${i}] ${g}: ${r.problem}`);
      else seen.set(r.at, r.said);
      return r.at;
    }).filter(Boolean);
  };
  // One line of the code as it was before the run.
  const before = (v, where) => {
    const value = need(v, where).replace(/^`+|`+$/g, "");
    if (!value) return "";
    if (!base) { wrong.push(`${where}: 고치기 전 커밋을 찾지 못함. base 에 그 커밋을 적음`); return ""; }
    const r = linesAt(repo, value, base);
    if (r.problem) wrong.push(`${where} ${value}: ${r.problem}`);
    else seen.set(`${r.at}(고치기 전 커밋 ${base})`, r.said);
    return r.at || "";
  };
  return { repo, base, wrong, seen, need, rows, evidence, before };
}

function readItems(data, book) {
  const rows = list(data.items).map(record).map((x, i) => {
    const at = `items[${i}]`, status = text(x.status) === PARTLY ? MET : text(x.status), met = status === MET;
    if (!STATUSES.includes(status)) book.wrong.push(`${at}.status: ${STATUSES.join(", ")} 가운데 하나`);
    return { item: book.need(x.item, `${at}.item`), status, evidence: book.evidence(x.evidence, `${at}.evidence`, met), why: met ? "" : book.need(x.why, `${at}.why`), partly: text(x.status) === PARTLY };
  });
  if (!rows.length) book.wrong.push("items: 스펙 항목이 하나도 없음");
  return rows;
}

function readReference(data, book) {
  const rows = list(data.reference).map(record);
  for (const what of COMPARED.filter((w) => !rows.some((x) => text(x.what) === w))) book.wrong.push(`reference: "${what}" 줄이 빠짐`);
  return rows.map((x, i) => {
    const what = book.need(x.what, `reference[${i}].what`), at = `reference[${i}](${what})`, reference = book.need(x.reference, `${at}.reference`);
    if (reference === NOT_HERE) return { what, reference, now: book.need(x.now, `${at}.now`) };
    const before = book.need(x.before, `${at}.before`), spec = book.need(x.spec, `${at}.spec`), told = before !== SAME && spec === NONE;
    return { what, reference, before, spec, told, now: told ? book.need(x.now, `${at}.now`) : text(x.now), ...placesOf(x, at, book, told) };
  });
}

// Where each side of a comparison is: a claim without the line it rests on once said the old screen had not escaped
// its text, and it had. "없음" for the old side only when the file the code is in now was not there.
function placesOf(x, at, book, told) {
  const [referenceAt] = book.evidence(x.referenceAt, `${at}.referenceAt`), [nowAt] = book.evidence(x.nowAt, `${at}.nowAt`, told);
  const isNew = text(x.beforeAt) === NONE && nowAt && book.base && oldText(book.repo, book.base, nowAt.replace(/:[\d-]+$/, "")) === null;
  return { referenceAt, nowAt, beforeAt: isNew ? "" : book.before(x.beforeAt, `${at}.beforeAt`) };
}

function readUnverified(data, book, items) {
  const rows = book.rows(data, "unverified", (v, at) => {
    const x = record(v), item = book.need(x.item, `${at}.item`), row = items.find((y) => y.item === item);
    if (item && !row && item !== NONE) book.wrong.push(`${at}.item: items 에 없는 항목. item 을 글자 그대로 적거나 ${NONE}`);
    if (row) row.open = true;
    return { what: book.need(x.what, `${at}.what`), why: book.need(x.why, `${at}.why`), evidence: book.evidence(x.evidence, `${at}.evidence`), check: book.need(x.check, `${at}.check`) };
  });
  for (const x of items.filter((y) => y.partly && !y.open)) book.wrong.push(`unverified: "${x.item}" 에서 자동으로 확인하지 못한 것이 없음`);
  return rows;
}

function readTests(data, book) {
  const tests = record(data.tests), gates = list(tests.gates).map(record);
  const count = (v, where) => { const s = book.need(v, where); if (s && !/^\d+$/.test(s)) book.wrong.push(`${where}: 수가 아님`); return s; };
  if (!gates.length) book.wrong.push("tests.gates: 이 세션이 직접 돌린 게이트가 없음");
  return { before: count(tests.before, "tests.before"), after: count(tests.after, "tests.after"),
    gates: gates.map((g, i) => ({ command: book.need(g.command, `tests.gates[${i}].command`), result: book.need(g.result, `tests.gates[${i}].result`) })) };
}

/** The plan's review: from the records when they can be read, and what the file says only when it is in them. */
function readPlan(data, book, reviews, files) {
  const told = record(data.plan), agreed = text(told.agreed);
  const line = (role) => {
    const said = text(told[role]);
    if (!reviews) return book.need(told[role], `plan.${role}`);
    if (said && !reviews.lines.some((x) => x.role === role && x.line === said)) book.wrong.push(`plan.${role}: 기록에 없는 판정 줄. 기록의 것은 "${reviews[role] ?? "판정 줄 없음"}"`);
    return said || reviews[role] || "판정 줄 없음";
  };
  const plan = { rounds: reviews ? String(reviews.rounds) : book.need(told.rounds, "plan.rounds"), architect: line("architect"), critic: line("critic"), agreed, files };
  if (!files.length) book.wrong.push("계획 파일이 없음. 2단계로 돌아감");
  if (plan.critic && !approved(plan.critic) && !agreed) book.wrong.push(`Critic 의 마지막 판정이 승인이 아님("${plan.critic}"). 2단계로 돌아가 다시 판정받음. 그대로 가자고 사용자가 답했으면 plan.agreed 에 그 답`);
  return plan;
}

// What is wrong with the last answer of the code's reviewers, or "". An approval is of the code as it was then.
export function lastProblem(last, change) {
  if (!last) return "reviews: 구현을 본 검토자가 없음. 3, 4단계로 돌아감";
  const said = last.held || last.verdict;
  if (said && !approved(said)) return `reviews: 구현을 본 마지막 판정이 승인이 아님(${last.by}: "${said}"). 그 단계로 돌아감`;
  return change && change.at > last.at ? `reviews: 마지막 승인(${last.by}) 뒤에 바뀐 파일이 있음: ${change.file}. 4단계의 critic 에게 지금 코드를 다시 보임` : "";
}

/** The review of the built code: the reviewers the records name, or the file's when there are no records. */
function readAfter(data, book, reviews, codex) {
  const found = reviews?.after.map((x) => ({ by: x.label, verdict: x.line, at: x.at, held: x.line ? "" : `판정 줄 없음(${x.silent ? "답 없음" : "보류"})` })), ralph = codex ? book.need(data.ralph, "ralph") : "";
  const told = list(data.reviews).map(record).map((x, i) => ({ by: book.need(x.by, `reviews[${i}].by`), verdict: book.need(x.verdict, `reviews[${i}].verdict`) }));
  told.forEach((x, i) => {
    if (found ? !found.some((y) => y.by === x.by && y.verdict === x.verdict) : /^plan_(?:architect|critic)/.test(x.by)) book.wrong.push(`reviews[${i}]: 구현을 검토한 "${x.by}" 의 그 판정이 기록에 없음. 계획을 본 검토자의 판정은 구현 검토가 아님`);
  });
  // Codex's ralph holds its approval to the code itself. A verdict told by the file has no time.
  const seats = found || told, problem = lastProblem(seats[seats.length - 1], codex ? null : lastChange(book.repo, book.base));
  if (problem) book.wrong.push(problem);
  if (ralph && !ralph.startsWith("RALPH COMPLETE")) book.wrong.push("ralph: `RALPH COMPLETE` 로 시작하는 줄이 아님");
  return { seats: seats.length ? seats : null, ralph, closeout: codex ? "" : text(data.closeout) };
}

function readRest(data, book) {
  return {
    spec: book.need(data.spec, "spec"),
    dependencies: book.rows(data, "dependencies", (x, at) => { const name = book.need(record(x).name, `${at}.name`), why = book.need(record(x).why, `${at}.why`); return name && `${name}: ${why}`; }),
    left: book.rows(data, "left", (x, at) => book.need(x, at)),
  };
}

// ---- the report

// A list the model gave as empty is "none"; one it did not give, or left as the form has it, is not.
const points = (rows) => { const told = rows?.filter(Boolean); return (told?.length ? told : [rows && !rows.length ? NONE : UNTOLD]).map((r) => `- ${r}`); };
const at = (evidence) => evidence.map(code).join(", ");

function gitLine(repo) {
  const ask = (...args) => (git(repo, ...args) || "").trim();
  const commit = ask("log", "-1", "--format=%h %s"), changed = ask("status", "--porcelain", "--", ".", ":(exclude).omc", ":(exclude).omx").split("\n").filter(Boolean).length;
  return commit ? `브랜치 ${code(ask("rev-parse", "--abbrev-ref", "HEAD"))}, 마지막 커밋 ${code(commit)}, 커밋하지 않은 변경 ${changed ? `${changed}개` : NONE}` : "";
}

function headLines({ items, stopped, rest, repo }) {
  const met = items.filter((x) => x.status === MET), open = met.filter((x) => x.open).length;
  const count = `스펙 항목 ${items.length}개 가운데 ${met.length}개 충족${open ? `(그중 ${open}개는 일부를 자동 시험으로 확인하지 못함)` : ""}`;
  return [stopped ? `미완료: ${stopped}` : met.length === items.length ? `완료: ${count}` : `일부 미충족: ${count}`, "",
    ...[rest.spec && `스펙 ${code(rest.spec)}`, gitLine(repo), "push 와 머지는 사용자가 정할 일로 남김"].filter(Boolean).map((l) => `- ${l}`)];
}

function itemLines(items) {
  const row = (x) => `| ${cell(x.item || UNTOLD)} | ${x.status === MET && x.open ? PARTLY : x.status || UNTOLD}${x.why ? `: ${cell(x.why)}` : ""} | ${cell(at(x.evidence)) || (x.status ? NONE : UNTOLD)} |`;
  return ["| 항목 | 상태 | 근거 |", "|---|---|---|", ...items.map(row)];
}

function referenceLines(rows, base) {
  const told = rows.filter((x) => x.told), rest = rows.filter((x) => x.reference && !x.told && x.reference !== NOT_HERE).map((x) => x.what);
  const gone = rows.filter((x) => x.reference === NOT_HERE).map((x) => `${x.what}(${x.now})`);
  const seat = (v, none = UNTOLD) => (v ? code(v) : none);
  const lines = told.map((x) => `${x.what}: 고치기 전 ${x.before} (${base ? `커밋 ${code(base)} 의 ` : ""}${seat(x.beforeAt, "그때는 없던 파일")}), 레퍼런스 ${x.reference} (${seat(x.referenceAt)}). 스펙에 없어 레퍼런스를 기준으로 봄. ${x.now} (${seat(x.nowAt)})`);
  return [...points(lines.length || rows.every((x) => x.reference) ? lines : null),
    ...(rest.length ? [`- 견줬고 스펙에 없는 차이가 없던 것: ${rest.join(", ")}`] : []), ...(gone.length ? [`- 이 화면에 해당하지 않는 것: ${gone.join(", ")}`] : [])];
}

/** Who read the code that was built. The plan's Architect and Critic did not, and are not named here. */
function reviewLines({ seats, ralph, closeout }) {
  return ["- 계획 검토의 Architect 와 Critic 은 계획만 봄. 구현을 본 검토자는 아래가 전부임", ...points(seats && seats.map((x) => x.by && (x.held ? `${x.by}: ${x.held}` : `${x.by} 의 판정 줄: ${code(x.verdict || UNTOLD)}`))), ...(ralph ? [`- ralph 의 끝 줄: ${code(ralph)}`] : []),
    ...(closeout ? [`- 알림: OMC ralph 의 끝맺음 기록(closeout)은 거부됨(${code(closeout)}). 위 판정은 그것과 따로 검토자의 기록에서 읽음`] : [])];
}

function testLines(tests, repo) {
  let floor;
  try { floor = /^TEST_FLOOR=(\d+)/m.exec(readFileSync(join(repo, "scripts", "parity-gate.sh"), "utf8"))?.[1]; } catch { /* no such gate here */ }
  return [`- 시험 수: ${tests.before && tests.after ? `${tests.before}개에서 ${tests.after}개` : UNTOLD}${floor ? `, 지금 ${code(`TEST_FLOOR=${floor}`)}` : ""}`,
    ...tests.gates.filter((g) => g.command).map((g) => `- ${code(g.command)}: ${g.result || UNTOLD}`)];
}

const FIELDS = { spec: "스펙 경로", items: "스펙 항목표", reference: "레퍼런스와 견준 것", dependencies: "더한 의존성", unverified: "자동 시험으로 확인하지 못한 부분", tests: "시험과 게이트", left: "남은 것", base: "고치기 전 커밋", ralph: "구현 검토", plan: "계획 검토", reviews: "구현 검토" };
// For the user: the part of the report that lacks something and how many fields, not the names of the fields.
function missing(wrong) {
  const parts = wrong.map((w) => FIELDS[/^\w+/.exec(w)?.[0]] || w);
  return [...new Set(parts)].map((p) => (Object.values(FIELDS).includes(p) ? `${p}: ${parts.filter((x) => x === p).length}칸` : p));
}

function render(run) {
  const { items, reference, rest, unverified, plan, tests, after, wrong, stopped, repo, base } = run;
  const open = unverified?.map((x) => x.what && `${x.what}: ${x.why}. 대신 본 근거 ${at(x.evidence) || NONE}. 확인할 방법: ${x.check}`);
  return [...headLines(run), "", "## 스펙 항목", "", ...itemLines(items),
    "", `## 계획 검토(실제로 돌린 회차 ${plan.rounds || UNTOLD})`, `- Architect 의 마지막 판정 줄: ${plan.architect ? code(plan.architect) : UNTOLD}`, `- Critic 의 마지막 판정 줄: ${plan.critic ? code(plan.critic) : UNTOLD}`,
    ...(plan.agreed ? [`- 합의하지 못한 계획으로 가기로 한 사용자의 답: ${plan.agreed}`] : []), `- 계획 파일: ${plan.files.map(code).join(", ") || NONE}`,
    "", "## 스펙에 없지만 레퍼런스와 달랐던 점", ...referenceLines(reference, base),
    "", "## 더한 의존성", ...points(rest.dependencies), "", "## 자동 시험으로 확인하지 못한 부분", ...points(open),
    "", "## 구현 검토", ...reviewLines(after), "", "## 시험과 게이트", ...testLines(tests, repo), "", "## 남은 것", ...points(rest.left),
    ...(stopped && wrong.length ? ["", "## 채우지 못한 것", ...points(missing(wrong))] : [])].join("\n");
}

// ---- the command

export const changedAt = (file) => { try { const s = statSync(file); return Math.max(s.ctimeMs, s.mtimeMs); } catch { return 0; } };

// The plan files of this run: written after the review rules were copied beside them (step 2), else the newest one.
function planFiles(dir, repo, since) {
  const all = readdirSync(dir).filter((n) => n.endsWith(".md") && n !== RULES && !n.startsWith("front-qa-report")).map((n) => ({ n, at: changedAt(join(dir, n)) })).sort((a, b) => b.at - a.at);
  const mine = all.filter((x) => x.at >= since);
  return (mine.length ? mine : all.slice(0, 1)).map((x) => relative(repo, join(dir, x.n)).replace(/\\/g, "/")).sort();
}

function writeForm(file, reviews, codex) {
  const old = existsSync(file);
  if (old) renameSync(file, file.replace(/\.json$/, ".old.json"));
  const form = { ...FORM, ...(reviews ? {} : { reviews: REVIEW_FORM }), ...(codex ? { ralph: RALPH_FORM } : { closeout: CLOSEOUT_FORM }), plan: { ...(reviews ? {} : PLAN_FORM), agreed: AGREED_FORM } };
  writeFileSync(file, `${JSON.stringify(form, null, 2)}\n`);
  return [`${old ? "앞 실행의 자료를 .old.json 으로 옮기고 " : ""}틀을 썼음: ${file}`,
    "다음 할 일: 칸을 모두 채우고 같은 명령을 다시 실행한다. `reference` 는 고치기 전 코드(git 의 앞 커밋), 레퍼런스, 스펙을 다시 열어 줄마다 견주고, 그 줄에 실제로 있는 것만 적는다. beforeAt 의 줄 번호는 고치기 전 커밋의 것이다. 이번에 맞춰서 이제 같아진 것도 before 에는 고치기 전 동작을 적는다."].join("\n");
}

function readData(file) {
  try {
    const data = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    return data && typeof data === "object" && !Array.isArray(data) ? { data } : { why: "객체가 아님" };
  } catch (e) {
    return { why: e.message.split("\n")[0] };
  }
}

function build({ data, repo, dir, since, reviews, codex }) {
  const base = baseOf(repo, text(data.base), since), book = notebook(repo, base), items = readItems(data, book), stopped = text(data.stopped);
  const run = { repo, base, items, stopped, reference: readReference(data, book), unverified: readUnverified(data, book, items), rest: readRest(data, book), tests: readTests(data, book) };
  const plan = readPlan(data, book, reviews, planFiles(dir, repo, since)), after = readAfter(data, book, reviews, codex);
  return { ...run, plan, after, wrong: book.wrong, seen: book.seen };
}

function answer(run, file) {
  if (run.wrong.length && !run.stopped) return [[`고칠 것 ${run.wrong.length}개. 보낼 글을 내지 않음`, ...run.wrong.map((w) => `- ${w}`),
    `다음 할 일: ${file} 을 고치고 같은 명령을 다시 실행한다. 모르는 칸은 지어내지 않고 코드, 기록, 시험에서 다시 확인한다. 끝낼 수 없을 때만 stopped 에 멈춘 단계와 까닭을 적는다. 그러면 모자란 것을 적은 미완료 보고가 나온다.`].join("\n"), 1];
  return [["근거가 가리키는 줄(보고에 넣지 않음)", ...[...run.seen].map(([k, v]) => `- ${k} | ${v}`), "", "[보낼 글]", render(run), "[보낼 글 끝]", "",
    `다음 할 일: 사용자는 이 출력을 보지 못한다. [보낼 글] 과 [보낼 글 끝] 사이를 첫 줄부터 끝 줄까지 글자 그대로 마지막 답으로 보낸다. 줄이거나 다시 쓰거나 덧붙이지 않는다. 위의 줄이 적은 말과 다르거나 더 알릴 것이 있으면 ${file} 을 고치고 다시 실행한다.`].join("\n"), 0];
}

export function main(argv, env) {
  const file = argv[0] && resolve(argv[0]), dir = file && dirname(file);
  if (argv.length !== 1 || !file.endsWith(".json") || basename(dir) !== "plans" || !existsSync(dir)) return ["사용법: node front-qa-report.mjs <저장소>/.omc/plans/front-qa-report.json (Codex 는 .omx/plans). 계획 폴더가 있어야 함", 2];
  const codex = basename(dirname(dir)) === ".omx", since = changedAt(join(dir, RULES)), reviews = readReviews({ codex, since, env });
  if (!existsSync(file) || changedAt(file) < since) return [writeForm(file, reviews, codex), 1];
  const { data, why } = readData(file);
  if (!data) return [`${file} 을 JSON 으로 읽지 못함: ${why}\n다음 할 일: 고치고 같은 명령을 다시 실행한다.`, 1];
  return answer(build({ data, repo: dirname(dirname(dir)), dir, since, reviews, codex }), file);
}

const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url))) {
  const [out, status] = main(process.argv.slice(2), process.env);
  console.log(out);
  process.exitCode = status;
}
