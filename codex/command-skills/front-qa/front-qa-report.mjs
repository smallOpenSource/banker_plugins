#!/usr/bin/env node
/**
 * front-qa-report: checks what the model knows of a front-qa run and writes the finished report from it.
 *
 *   node front-qa-report.mjs <repo>/.omc/plans/front-qa-report.json      (Codex: <repo>/.omx/plans/front-qa-report.json)
 *
 * No such file, or one an earlier run left: writes the form to fill in. Else each evidence must name a real line of a
 * real file, no field may be left as the form has it, and the reviewers' verdicts are read from the runtime's records
 * (review-records.mjs) or, when there are none, from the file. Nothing wrong: the report between [보낼 글] and
 * [보낼 글 끝]. A run that cannot be finished says why in `stopped`, is sent back once all the same, and then gets a
 * report that lists what is missing.
 * A finished run that has not committed its own files gets the commands for that first (run-branch.mjs).
 * Exit: 0 a report, 1 something to fill in or fix, 2 a wrong call.
 */
import { existsSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bareProblem, planFiles, planProblem, readPlanReviews, roundsText, tooLate } from "./plan-rounds.mjs";
import { RULES, baseOf, changedAt, git, holdAnswer, lastChange, lastProblem } from "./ralph-signoff.mjs";
import { ralphCalled, watchLines } from "./review-records.mjs";
import { branchNote, commitDue, commitNotes, commitSteps, leftOver, sendBack } from "./run-branch.mjs";
import { costLine } from "./run-cost.mjs";
import { countLine } from "./test-counts.mjs";
import { floorNote, floorOf, floorProblem } from "./test-floor.mjs";
import { isTestFile, testsAt, testsIn } from "./test-spans.mjs";

const NONE = "없음", SAME = "같음", NOT_HERE = "해당 없음", UNTOLD = "적지 않음", MET = "충족", PARTLY = "충족(일부 자동 확인 못 함)";
// `before` was once SAME for what had been the same all along. A run wrote it of a list that had not been sorted, and the
// report said there was no difference. Now it takes the words of both sides, and equal words are the same.
const SAME_ASKS = 2; // how often SAME is sent back; after that the report says that the old side was not told
// How often a sentence that is not in the spec is sent back; after that the report says so in place of "스펙이 정함". A run
// wrote there that the spec leaves the case of letters open, and the spec had it in so many words.
const SPEC_ASKS = 2;
// How often a finished run is given the commit it still has to make. A hook of the repo may refuse it, or the user may
// have said not to commit; after that the report says at its head what is not committed.
const COMMIT_ASKS = 2;
// How often proof that has only a part of a test is sent back; after that the report says which tests the lines are of.
const TEST_ASKS = 2;
// How often a run that gives a reason to stop is sent back. A finished run wrote "없음" there: the check of every field was
// left out, and what it would have mended in a minute went to the user as missing.
const STOP_ASKS = 1;
// A field that is filled in to say there is nothing to put there, and words in `stopped` for a run that did not stop.
const NOTHING = /^(?:(?:(?:해당|(?:사용자의? ?)?답)[이은]? ?)?없(?:음|었음|습니다|다)|none|no|n\/?a|not applicable|null|nothing|false|[-–—]*)$/i;
const NOT_STOPPED = /^(?:(?:멈춤|중단|멈춘 (?:단계|까닭|곳|것|단계와 까닭))[이은]? ?없(?:음|습니다)|(?:멈추|중단하)지 않(?:음|았음|았습니다)|(?:끝까지 )?(?:마침|완료(?:함|했음)?)|끝까지 (?:함|했음))$/;
const DONE = "됨", REFUSED = "거부됨", NOT_RUN = "실행하지 않음";
const STATUSES = [MET, "미충족", "범위 한정", "후속 분리"];
// What a screen and its reference differ in without the spec saying so. A report that was asked only for "differences"
// told of the missing table the spec names, and not of the order of the rows.
export const COMPARED = ["목록의 차례", "거르는 조건과 계산 범위", "글과 표시 꼴", "빈 값과 잘못된 값", "처음 상태와 기본값"];

const FORM = {
  spec: "<스펙 파일 경로. 여럿이면 쉼표로 이음. 파일이 아니면 대화의 글>",
  items: [{ item: "<번호와 스펙 항목. 스펙의 항목마다 하나씩>", status: `<${STATUSES.join(" | ")}>`, evidence: ["<파일:줄. 저장소 루트부터. 예: src/pages/login/LoginPage.tsx:42-64>"], why: "<충족이 아닐 때만 까닭>" }],
  reference: COMPARED.map((what) => ({ what, reference: `<레퍼런스의 동작. 이 화면에 없는 것이면 ${NOT_HERE}>`, before: `<고치기 전 이 저장소의 동작. beforeAt 의 줄을 열어 보고 적음. 레퍼런스와 같은 동작이면 reference 의 글을 글자 그대로 옮김>`, spec: `<스펙이 이것을 따로 정하면 스펙 파일의 그 문장을 글자 그대로. 요약하거나 설명을 덧붙이지 않음. 여럿이면 " / " 로 이음. 정하지 않거나 나머지는 레퍼런스와 같게 하라는 말뿐이면 ${NONE}>`, now: `<맞춘 방법이나 맞추지 않은 까닭. ${NOT_HERE}이면 그 까닭>`, referenceAt: "<레퍼런스의 파일:줄>", beforeAt: `<고치기 전 커밋의 파일:줄. 그 커밋에 화면 파일이 없었으면 ${NONE}>`, nowAt: "<지금 코드의 파일:줄>" })),
  dependencies: [{ name: "<이름과 판. 더한 것이 없으면 이 목록을 []>", why: "<까닭>" }],
  unverified: [{ item: `<items 의 item 을 그대로. 어느 항목도 아니면 ${NONE}. 자동 시험으로 못 본 것이 없으면 이 목록을 []>`, what: "<무엇>", why: "<못 한 까닭>", evidence: ["<대신 본 근거 파일:줄>"], check: "<사용자가 확인할 방법 한 문장>" }],
  tests: { gates: [{ command: "<직접 돌린 게이트 명령>", result: "<결과>" }] },
  left: ["<남은 것, 사용자가 정할 것, 더 알릴 것. 없으면 이 목록을 []>"],
  stopped: "<끝까지 하지 못했을 때만 멈춘 단계와 까닭. 끝까지 했으면 빈 글 \"\">",
};
const PLAN_FORM = { rounds: "<Critic 의 판정까지 받은 회차 수>", architect: "<Architect 의 마지막 판정 줄 그대로. 없으면 판정 줄 없음>", critic: "<Critic 의 마지막 판정 줄 그대로>" };
const REVIEW_FORM = [{ by: "<구현을 검토시킨 하위 에이전트의 이름>", verdict: "<그 답의 판정 줄 그대로>" }];
const CLOSEOUTS = [DONE, REFUSED, NOT_RUN];
const CLOSEOUT_FORM = { result: `<\`omc ralph closeout\` 의 결과. ${CLOSEOUTS.join(" | ")}>`, line: `<${REFUSED}이면 그 오류 줄 그대로, ${NOT_RUN}이면 그 까닭>` };
const RALPH_FORM = "<ralph 가 낸 RALPH COMPLETE 줄 그대로>";
const AGREED_FORM = "<합의하지 못한 계획으로 가자고 사용자가 답했을 때만 그 답의 원문. 이 세션의 판단이나 처음 시킨 말은 답이 아님>";

// ---- the file

// One line of text. A field as the form has it ("<...>") is empty.
function text(v) {
  const s = (typeof v === "string" ? v : v === undefined || v === null ? "" : JSON.stringify(v)).replace(/\s*\r?\n\s*/g, " ").trim();
  return /^<[^>]*>$/.test(s) ? "" : s;
}
// The same of a field that is there only for an exception: "없음" in it is no exception.
const filledIn = (v) => { const s = text(v); return NOTHING.test(s.replace(/[\s.!]+$/, "")) ? "" : s; };
const stoppedOf = (v) => { const s = filledIn(v); return NOT_STOPPED.test(s.replace(/[\s.!]+$/, "")) ? "" : s; };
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

const oldText = (repo, base, file) => git(repo, "cat-file", "blob", `${base}:./${relative(repo, resolve(repo, file)).replace(/\\/g, "/")}`);

function nowText(file) {
  try { return statSync(file).isFile() ? readFileSync(file, "utf8") : null; } catch { return null; }
}

// What stands for a place: `파일:줄`, several lines of a file (`a.ts:8,12-14`), several files after one another, and a note
// in parentheses behind the lines. A run gave the places of its proof like that, each was refused, and the report said
// that there was no proof.
const SPAN = "\\d+(?:\\s*[-~–]\\s*\\d+)?", JOIN = "\\s*(?:[,;&]|와|과|및|and)\\s*", NOTE = "\\s*\\((?:[^()]|\\([^()]*\\))*\\)";
const LINES = `(${SPAN}(?:${JOIN}${SPAN})*)(?:${NOTE})?(?:${JOIN}(?=\\S)|$)`;
const PLACE = new RegExp(`^(.+?):${LINES}`), MORE = new RegExp(`^${LINES}`);

/** The places in `value` as [{ name, spans: [[from, to]] }], or null when it cannot be read as places. */
function placesIn(value) {
  const found = [];
  for (let rest = value.replace(/`/g, "").trim(); rest;) {
    const more = found.length && MORE.exec(rest), m = more || PLACE.exec(rest);
    if (!m) return null;
    const spans = m[more ? 1 : 2].match(new RegExp(SPAN, "g")).map((s) => s.match(/\d+/g).map(Number)).map(([from, to = from]) => [from, to]);
    found.push({ name: more ? found[found.length - 1].name : m[1], spans });
    rest = rest.slice(m[0].length);
  }
  return found.length ? found : null;
}

// One place in the work tree, or in the commit `base`: { at, lines: [[place, what stands there]] }, or { problem, hint }.
function linesAt(repo, { name, spans }, base) {
  const file = resolve(repo, name), whole = base ? oldText(repo, base, name) : nowText(file);
  if (whole === null) return { problem: `${base ? `고치기 전 커밋(${base})에 ` : ""}없는 파일이거나 폴더임`, hint: `저장소 루트(${repo})부터 적음` };
  const all = whole.replace(/\r?\n$/, "").split(/\r?\n/), path = base ? relative(repo, file).replace(/\\/g, "/") : pathOf(repo, file), lines = [];
  for (const [from, to] of spans) {
    const span = `${from}${to === from ? "" : `-${to}`}`, which = spans.length > 1 ? `(${span})` : "";
    if (from < 1 || to < from || to > all.length) return { problem: `없는 줄${which}. 그 파일은 ${all.length}줄` };
    const said = all.slice(from - 1, to).find((l) => l.trim());
    if (said === undefined) return { problem: `빈 줄${which}` };
    lines.push([`${path}:${span}`, said.trim().slice(0, 100)]);
  }
  const tests = isTestFile(path) ? testsIn(whole) : [];
  return { at: `${path}:${lines.map(([l]) => l.slice(path.length + 1)).join(",")}`, lines, ...(tests.length ? { path, tests, held: testsAt(tests, spans) } : {}) };
}

// Every place of one field. What cannot be read stays in it as { raw, problem }: a report is not to say there was none.
function readPlaces(repo, value, base) {
  const places = placesIn(value);
  if (!places) return [{ raw: value, problem: "`파일:줄` 이나 `파일:줄-줄` 꼴이 아님", hint: "줄이 여럿이면 쉼표로 잇고, 설명은 줄 번호 뒤의 괄호 안에만 적음" }];
  return places.map((x) => { const r = linesAt(repo, x, base); return r.problem ? { raw: value, ...r } : r; });
}

// The spec's files that `v` names, one or several and maybe among other words: { names, bare }, or null when none of them
// can be read as text (a spec told in the conversation, a .docx).
function specOf(repo, v) {
  const named = list(v).map((x) => text(x).replace(/^`+|`+$/g, "")).flatMap((s) => (nowText(resolve(repo, s)) !== null ? [s] : s.match(/[^\s,;`"'()[\]]+\.[A-Za-z0-9]{1,5}/g) ?? []));
  const files = [...new Set(named.map((n) => resolve(repo, n)))].map((file) => ({ file, said: nowText(file) })).filter((x) => x.said !== null && !/[\0\uFFFD]/.test(x.said));
  return files.length ? { names: files.map((x) => pathOf(repo, x.file)).join(", "), bare: files.map((x) => bare(x.said)).join("\n") } : null;
}

// Text without what a faithful copy may differ in: white space, quotes and the marks of Markdown.
const bare = (s) => s.normalize("NFC").replace(/[\s`*"'“”‘’|]+/g, "");
const PARTS = /\r?\n|\s\/\s|;|\.{2,}|…|(?<=[.!?。])\s+/;

/** The sentences of `said` that the spec does not have. A single word is no sentence. */
function notIn(spec, said) {
  if (!/\S\s+\S/.test(said) && said.length < 10) return [said];
  if (spec.bare.includes(bare(said))) return [];
  const parts = said.split(PARTS).map((p) => p.trim().replace(/^(?:[-+>#*]+\s*)?(?:(?:스펙\s*)?\d+\s*번?\s*[.):]\s*)?/, "").replace(/[\s.,:。]+$/, "")).filter((p) => bare(p));
  return parts.length ? parts.filter((p) => !spec.bare.includes(bare(p))) : [said];
}

const spanOf = ({ from, to }) => `${from}${to === from ? "" : `-${to}`}`;
const NAME_MAX = 100, LISTED = 100;
const testName = ({ name }) => code(name.length > NAME_MAX ? `${name.slice(0, NAME_MAX)}...` : name);

// The lines are there, and they are not the test they are given for. Widening them to the test they are in now would only
// hide that, so the tests of the file are listed by name, once for each file.
function cutText({ at, path, tests, held }, where, what, first) {
  const now = held.map((t) => `${testName(t)}(${spanOf(t)})${t.cut ? " 의 일부" : ""}`).join(", "), more = tests.length - LISTED;
  return `${where} ${at}: 시험 하나를 온전히 가리키지 않음. 지금 그 줄은 ${now}. ${what ? `"${what}" 항목을 단언하는` : "이 근거에 맞는"} 시험의 줄 전체를 적음`
    + (first ? `. 검토나 고침 앞에서 얻은 줄 번호면 밀린 것이니, 지금 그 줄에 있는 시험으로 넓히지 않고 아래에서 이름이 맞는 시험을 골라 바꿈. 이 파일을 가리킨 다른 근거의 줄 번호도 다시 얻음. ${path} 의 시험: ${tests.slice(0, LISTED).map((t) => `${spanOf(t)} ${testName(t)}`).join(", ")}${more > 0 ? ` 밖에 ${more}개` : ""}` : "");
}

const oldKey = (at, base) => `${at}(고치기 전 커밋 ${base})`;

/** What is wrong so far, and what each evidence points at. */
function notebook(repo, base, patient, spec) {
  const wrong = [], seen = new Map(), lazy = [], unquoted = [], cut = [];
  const need = (v, where) => { const s = text(v); if (!s) wrong.push(`${where}: 비어 있음`); return s; };
  // The rows of a list that may be empty. A list that is not there is no answer, so it is not "none".
  const rows = (data, key, make) => {
    if (!given(data[key])) wrong.push(`${key}: 목록이 없음. 적을 것이 없으면 []`);
    return given(data[key])?.map((x, i) => make(x, `${key}[${i}]`)) ?? null;
  };
  const reason = (v, where) => { const s = need(v, where), none = NOTHING.test(s) && s; if (none) wrong.push(`${where}: "${none}" 은 까닭이 아님`); return s; };
  const places = (value, where, at) => readPlaces(repo, value, at).map((r) => {
    if (r.problem) wrong.push(`${where} ${value}: ${r.problem}${r.hint ? `. ${r.hint}` : ""}`);
    else for (const [place, said] of r.lines) seen.set(at ? oldKey(place, at) : place, said);
    return r;
  });
  const told = (v) => list(v).map((x) => text(x).replace(/^`+|`+$/g, "")).filter(Boolean);
  const evidence = (v, where, must = true, what = "") => {
    const all = told(v);
    if (must && !all.length) wrong.push(`${where}: 근거가 없음`);
    return all.flatMap((g, i) => {
      const found = places(g, `${where}[${i}]`), parts = found.filter((r) => r.held?.some((t) => t.cut));
      for (const r of parts) if (patient.test) wrong.push(cutText(r, `${where}[${i}]`, what, !cut.some((x) => x.path === r.path)));
      cut.push(...parts);
      return found;
    });
  };
  // The code as it was before the run.
  const before = (v, where) => {
    if (!need(v, where)) return [];
    if (base) return told(v).flatMap((g) => places(g, where, base));
    wrong.push(`${where}: 고치기 전 커밋을 찾지 못함. base 에 그 커밋을 적음`);
    return told(v).map((raw) => ({ raw, problem: "고치기 전 커밋을 찾지 못함" }));
  };
  // SAME in the place of what the old code did.
  const isLazy = (value, where) => {
    if (value !== SAME) return false;
    lazy.push(where);
    if (patient.same) wrong.push(`${where}: "${SAME}" 은 받지 않음. beforeAt 의 줄을 고치기 전 커밋에서 다시 열어 그 코드가 하던 동작을 글로 적음(예: 받은 차례대로 그림). 그 동작이 reference 와 정말 같을 때만 reference 의 글을 글자 그대로 옮김`);
    return true;
  };
  // Why what the spec is said to say cannot be held against it, or "".
  const quote = (value, where) => {
    if (!spec) return "스펙을 글 파일로 읽지 못해 원문과 견주지 못함";
    const gone = notIn(spec, value);
    if (!gone.length) return "";
    unquoted.push(where);
    if (patient.spec) wrong.push(`${where}: 스펙 파일(${spec.names})에 없는 글: ${gone.map((g) => `"${g}"`).join(", ")}. 그 파일을 다시 열어 이것을 정한 문장을 글자 그대로 옮김(여럿이면 " / " 로 이음). 요약, 항목 번호만, 설명은 적지 않음. 스펙이 정하지 않으면 ${NONE}`);
    return `스펙 파일(${spec.names})에 그대로 있지 않음`;
  };
  return { repo, base, specNames: spec?.names ?? "", wrong, seen, lazy, unquoted, cut, isLazy, quote, need, reason, rows, evidence, before };
}

function readItems(data, book) {
  const rows = list(data.items).map(record).map((x, i) => {
    const at = `items[${i}]`, status = text(x.status) === PARTLY ? MET : text(x.status), met = status === MET;
    if (!STATUSES.includes(status)) book.wrong.push(`${at}.status: ${STATUSES.join(", ")} 가운데 하나`);
    return { item: book.need(x.item, `${at}.item`), status, evidence: book.evidence(x.evidence, `${at}.evidence`, met, text(x.item)), why: met ? "" : book.reason(x.why, `${at}.why`), partly: text(x.status) === PARTLY };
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
    const before = book.need(x.before, `${at}.before`), spec = book.need(x.spec, `${at}.spec`);
    const untold = book.isLazy(before, `${at}.before`), same = before === reference, differs = !untold && !same;
    const doubt = differs && spec && spec !== NONE ? book.quote(typeof x.spec === "string" ? x.spec : spec, `${at}.spec`) : "", quoted = differs && Boolean(spec) && spec !== NONE && !doubt, told = differs && !quoted;
    return { what, reference, before, spec, doubt, quoted, untold, differs, now: told ? book.need(x.now, `${at}.now`) : text(x.now), ...placesOf(x, at, book, told) };
  });
}

// Where each side of a comparison is: a claim without the line it rests on once said the old screen had not escaped
// its text, and it had. "없음" for the old side only when the file the code is in now was not there.
function placesOf(x, at, book, told) {
  const referenceAt = book.evidence(x.referenceAt, `${at}.referenceAt`), nowAt = book.evidence(x.nowAt, `${at}.nowAt`, told), files = nowAt.filter((y) => y.at);
  const isNew = text(x.beforeAt) === NONE && files.length > 0 && book.base && files.every((y) => oldText(book.repo, book.base, y.at.replace(/:[\d,-]+$/, "")) === null);
  const beforeAt = isNew ? [] : book.before(x.beforeAt, `${at}.beforeAt`);
  return { referenceAt, nowAt, beforeAt, isNew, beforeSaid: beforeAt.find((y) => y.at)?.lines[0][1] };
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
  if (!gates.length) book.wrong.push("tests.gates: 이 세션이 직접 돌린 게이트가 없음");
  return { gates: gates.map((g, i) => ({ command: book.need(g.command, `tests.gates[${i}].command`), result: book.need(g.result, `tests.gates[${i}].result`) })) };
}

/** The plan's review: from the records when they can be read, and what the file says only when it is in them. */
function readPlan(data, book, reviews, files, codex) {
  const told = record(data.plan), agreed = filledIn(told.agreed);
  const line = (role) => {
    const said = text(told[role]);
    if (!reviews) return book.need(told[role], `plan.${role}`);
    if (said && !reviews.lines.some((x) => x.role === role && x.line === said)) book.wrong.push(`plan.${role}: 기록에 없는 판정 줄. 기록의 것은 "${reviews[role] ?? "판정 줄 없음"}"`);
    return (!reviews.own && said) || reviews[role] || "판정 줄 없음";
  };
  const plan = { rounds: reviews ? roundsText(reviews) : book.need(told.rounds, "plan.rounds"), architect: line("architect"), critic: line("critic"), agreed, files, late: reviews?.late ?? [], began: reviews?.began?.why, draft: reviews?.draft, unread: reviews?.check.unread };
  const back = (otherwise) => (reviews?.building ? tooLate(reviews.began) : otherwise);
  if (!files.length && !(agreed && reviews?.building)) book.wrong.push(`계획 파일이 없음${back(". 2단계로 돌아감")}`);
  const { own, unseen } = reviews ?? { own: codex && /VERDICT/.test(plan.architect), unseen: false }, problem = planProblem({ ...plan, critic: reviews ? reviews.critic : plan.critic, own, unseen, unread: reviews?.unread });
  if (problem && !agreed && !plan.unread) book.wrong.push(`${problem}${back(". 2단계로 돌아가 다시 판정받음. 그대로 가자고 사용자가 답했으면 plan.agreed 에 그 답의 원문")}`);
  return plan;
}

// Step 4 wants a Critic of its own for the whole, and the gate of the command goes back to it when there is none. Some runs
// ended with one Critic for both. With several stages their Critics are counted too, so this sees less there.
const wholeProblem = ({ critics }) => (critics > 1 ? "" : `구현을 승인한 critic 이 기록에 ${critics}명임. 3단계의 스테이지 검토와 4단계의 홀리스틱 리뷰는 따로 띄운 critic 이어야 함. 빠진 쪽을 새 critic 에게 검토받음(4단계는 스펙 항목마다의 충족과 레퍼런스 parity 를 전체로 봄)`);

// How OMC's own record of the end came out: { result, line }. "Refused" was once said of a command that had not been run.
function readCloseout(data, book) {
  const told = record(data.closeout), result = text(told.result);
  if (!CLOSEOUTS.includes(result)) book.wrong.push(`closeout.result: ${CLOSEOUTS.join(", ")} 가운데 하나. closeout 은 {"result": "...", "line": "..."} 꼴`);
  return { result, line: result && result !== DONE ? book.need(told.line, "closeout.line") : "" };
}

/** The review of the built code: the reviewers the records name, or the file's when there are no records. */
function readAfter(data, book, reviews, codex) {
  const found = reviews?.after.map((x) => ({ by: x.label, verdict: x.line, at: x.at, held: x.line ? "" : `판정 줄 없음(${x.silent ? "답 없음" : "보류"})` })), ralph = codex ? book.need(data.ralph, "ralph") : "";
  const told = list(data.reviews).map(record).map((x, i) => ({ by: book.need(x.by, `reviews[${i}].by`), verdict: book.need(x.verdict, `reviews[${i}].verdict`) }));
  told.forEach((x, i) => {
    if (found ? !found.some((y) => y.by === x.by && y.verdict === x.verdict) : /^plan_(?:architect|critic)/.test(x.by)) book.wrong.push(`reviews[${i}]: 구현을 검토한 "${x.by}" 의 그 판정이 기록에 없음. 계획을 본 검토자의 판정은 구현 검토가 아님`);
  });
  // Codex's ralph holds its approval to the code itself. A verdict told by the file has no time.
  const seats = found || told, problem = lastProblem(seats[seats.length - 1], codex ? null : lastChange(book.repo, book.base)) || (reviews && !codex ? wholeProblem(reviews) : "");
  if (problem) book.wrong.push(`reviews: ${problem}`);
  if (ralph && !ralph.startsWith("RALPH COMPLETE")) book.wrong.push("ralph: `RALPH COMPLETE` 로 시작하는 줄이 아님");
  return { seats: seats.length ? seats : null, ralph, late: reviews?.late.length ?? 0, draft: reviews?.draft, closeout: codex ? null : readCloseout(data, book), watch: watchLines(reviews?.after[reviews.after.length - 1]) };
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
// A place in a test file goes with the names of the tests that are there: lines of the wrong test look like any others.
const NAMED = 3;
function testNote({ held }) {
  if (!held) return "";
  const names = held.slice(0, NAMED).map((t) => `${testName(t)}${t.cut ? " 의 일부" : ""}`).join(", ");
  return names ? `(시험 ${names}${held.length > NAMED ? ` 밖에 ${held.length - NAMED}개` : ""})` : "(시험 선언 밖의 줄)";
}
const at = (evidence) => evidence.map((x) => (x.problem ? `${code(x.raw)}(적었으나 확인하지 못함: ${x.problem})` : `${code(x.at)}${testNote(x)}`)).join(", ");

function gitLine(repo, left) {
  const ask = (...args) => (git(repo, ...args) || "").trim();
  const commit = ask("log", "-1", "--format=%h %s"), changed = ask("status", "--porcelain", "--", ".", ":(exclude).omc", ":(exclude).omx").split("\n").filter(Boolean).length;
  return commit ? `브랜치 ${code(ask("rev-parse", "--abbrev-ref", "HEAD"))}, 마지막 커밋 ${code(commit)}, 커밋하지 않은 변경 ${changed ? `${left ? Object.values(left).flat().length : changed}개${left?.yours.length ? `(그중 ${left.yours.length}개는 시작 전부터 있던 것)` : ""}` : NONE}` : "";
}

function headLines({ items, stopped, rest, repo, cost, dir, left }) {
  const met = items.filter((x) => x.status === MET), open = met.filter((x) => x.open).length;
  const branch = branchNote(dir), count = `스펙 항목 ${items.length}개 가운데 ${met.length}개 충족${open ? `(그중 ${open}개는 일부를 자동 시험으로 확인하지 못함)` : ""}`;
  return [stopped ? `미완료: ${stopped}` : met.length === items.length ? `완료: ${count}` : `일부 미충족: ${count}`, "",
    ...[branch && `알림: ${branch}`, ...commitNotes(dir, left).map((l) => `알림: ${l}`), rest.spec && `스펙 ${code(rest.spec)}`, gitLine(repo, left), cost, "push 와 머지는 사용자가 정할 일로 남김"].filter(Boolean).map((l) => `- ${l}`)];
}

function itemLines(items) {
  const row = (x) => `| ${cell(x.item || UNTOLD)} | ${x.status === MET && x.open ? PARTLY : x.status || UNTOLD}${x.why ? `: ${cell(x.why)}` : ""} | ${cell(at(x.evidence)) || (x.status ? NONE : UNTOLD)} |`;
  return ["| 항목 | 상태 | 근거 |", "|---|---|---|", ...items.map(row)];
}

// What is no difference of its own, with what each side did: the name alone hid a claim that was not true.
function restLine({ what, reference, untold, beforeSaid }) {
  if (untold) return `- 고치기 전 동작을 적지 않아 레퍼런스와 같았는지 확인하지 못한 것: ${what}. 레퍼런스는 ${reference}`;
  return `- 견줬고 스펙에 없는 차이가 없던 것: ${what}. 고치기 전에도 레퍼런스와 같은 동작: ${reference}${beforeSaid ? `. 고치기 전의 그 줄 ${code(beforeSaid)}` : ""}`;
}

// Where the old code and the reference differ, whatever the spec is said to say of it: the user sees both sides and the
// words. A run gave "없음. 나머지는 레퍼런스와 같게 하라는 말뿐" for the order of the rows, and the report said there was no
// difference. Whether a sentence that is in the spec settles this very thing is not judged here: it may be the general one.
function differenceLine(x, base) {
  const seat = (v, none = UNTOLD) => at(v ?? []) || none;
  const basis = x.spec === NONE ? "스펙에 없어 레퍼런스를 기준으로 봄" : x.doubt ? `스펙이 정했다고 보지 않음. 스펙의 말로 적은 글: "${x.spec}"(${x.doubt})` : x.spec ? `근거로 든 스펙의 문장: "${x.spec}"` : `스펙이 정했는지 ${UNTOLD}`;
  return `${x.quoted ? "스펙의 문장을 근거로 든 차이, " : ""}${x.what}: 고치기 전 ${x.before || UNTOLD} (${base ? `커밋 ${code(base)} 의 ` : ""}${seat(x.beforeAt, x.isNew ? "그때는 없던 파일" : UNTOLD)}), 레퍼런스 ${x.reference || UNTOLD} (${seat(x.referenceAt)}). ${basis}. ${x.now || UNTOLD} (${seat(x.nowAt)})`;
}

function referenceLines(rows, base) {
  const rest = rows.filter((x) => x.reference && !x.differs && x.reference !== NOT_HERE);
  const gone = rows.filter((x) => x.reference === NOT_HERE).map((x) => `${x.what}(${x.now})`);
  const lines = [false, true].flatMap((quoted) => rows.filter((x) => x.differs && x.quoted === quoted)).map((x) => differenceLine(x, base));
  return [...points(lines.length || rows.every((x) => x.reference) ? lines : null),
    ...rest.map(restLine), ...(gone.length ? [`- 이 화면에 해당하지 않는 것: ${gone.join(", ")}`] : [])];
}

// Reviewers of the plan that were started when there was code already: they are no round of it, and may have read the code.
function lateLines({ late, began, draft, unread }) {
  const notes = [draft && `- 알림: 계획에 합의하기 전에 계획이 적은 파일이 이미 바뀌어 있었음(${draft})`, unread && `- 알림: 계획의 합의를 기록에서 확인하지 못하고 구현함: ${unread}`].filter(Boolean);
  const rows = late.map((x) => `- ${x.built ? "구현 뒤에 받은 계획 검토" : "계획 검토가 끝난 뒤에 따로 받은 계획 검토"}: ${x.label}, ${x.line ? `판정 줄 ${code(x.line)}` : "판정 줄 없음"}`);
  return rows.length ? [...notes, ...rows, `- 위의 따로 적은 검토는 회차 수와 마지막 판정에 넣지 않음${late.some((x) => x.built) ? `(구현이 시작된 때로 본 것: ${began})` : ""}`] : notes;
}

/** Who read the code that was built. The plan's Architect and Critic did not, and are not named here. */
const CLOSEOUT_LINE = "위 판정은 그것과 따로 검토자의 기록에서 읽음";
function reviewLines({ seats, ralph, closeout, called, late, draft }) {
  return [draft && !late ? "- 구현을 검토시킨 검토자는 아래가 전부임" : late ? "- 구현을 검토시킨 검토자는 아래가 전부임. 위에 따로 적은 계획 검토는 구현의 승인으로 세지 않음" : "- 계획 검토의 Architect 와 Critic 은 계획만 봄. 구현을 본 검토자는 아래가 전부임", ...points(seats && seats.map((x) => x.by && (x.held ? `${x.by}: ${x.held}` : `${x.by} 의 판정 줄: ${code(x.verdict || UNTOLD)}`))), ...(ralph ? [`- ralph 의 끝 줄: ${code(ralph)}`] : []),
    ...(called === false ? ["- 알림: 3단계의 `ralph` 를 부른 기록이 없음. 구현은 `ralph` 의 반복과 끝맺음 없이 이 세션이 진행함"] : []),
    ...(closeout?.line ? [`- 알림: OMC ralph 의 끝맺음 기록(closeout)은 ${closeout.result}(${closeout.result === REFUSED ? code(closeout.line) : closeout.line}). ${CLOSEOUT_LINE}`] : [])];
}

function testLines(tests, repo, dir) {
  const floor = floorOf(repo), note = floorNote(repo, dir);
  return [`- ${tests.counted}${floor === null ? "" : `, 지금 ${code(`TEST_FLOOR=${floor}`)}${note ? `(시험 수와 맞는지 확인하지 못함: ${note})` : ""}`}`,
    ...tests.gates.filter((g) => g.command).map((g) => `- ${code(g.command)}: ${g.result || UNTOLD}`)];
}

const FIELDS = { spec: "스펙 경로", items: "스펙 항목표", reference: "레퍼런스와 견준 것", dependencies: "더한 의존성", unverified: "자동 시험으로 확인하지 못한 부분", tests: "시험과 게이트", left: "남은 것", base: "고치기 전 커밋", ralph: "구현 검토", closeout: "끝맺음 기록", plan: "계획 검토", reviews: "구현 검토" };
// For the user: the part of the report that lacks something and how many fields, not the names of the fields.
function missing(wrong) {
  const parts = wrong.map((w) => FIELDS[/^\w+/.exec(w)?.[0]] || bareProblem(w));
  return [...new Set(parts)].map((p) => (Object.values(FIELDS).includes(p) ? `${p}: ${parts.filter((x) => x === p).length}칸` : p));
}

function render(run) {
  const { items, reference, rest, unverified, plan, tests, after, wrong, stopped, repo, base, dir } = run;
  const open = unverified?.map((x) => x.what && `${x.what}: ${x.why}. 대신 본 근거 ${at(x.evidence) || UNTOLD}. 확인할 방법: ${x.check}`);
  return [...headLines(run), "", "## 스펙 항목", "", ...itemLines(items),
    "", `## 계획 검토(실제로 돌린 회차 ${plan.rounds || UNTOLD})`, `- Architect 의 마지막 판정 줄: ${plan.architect ? code(plan.architect) : UNTOLD}`, `- Critic 의 마지막 판정 줄: ${plan.critic ? code(plan.critic) : UNTOLD}`, ...lateLines(plan),
    ...(plan.agreed ? [`- 합의하지 못한 계획으로 가기로 한 사용자의 답: ${plan.agreed}`] : []), `- 계획 파일: ${plan.files.map(code).join(", ") || NONE}`,
    "", "## 스펙에 없지만 레퍼런스와 달랐던 점", ...referenceLines(reference, base),
    "", "## 더한 의존성", ...points(rest.dependencies), "", "## 자동 시험으로 확인하지 못한 부분", ...points(open),
    "", "## 구현 검토", ...reviewLines(after), "", "## 시험과 게이트", ...testLines(tests, repo, dir), "", "## 남은 것", ...points(rest.left && [...rest.left, ...after.watch]),
    ...(stopped && wrong.length ? ["", "## 채우지 못한 것", ...points(missing(wrong))] : [])].join("\n");
}

// ---- the command

// How often this run was sent back for SAME ("same"), for a sentence the spec does not have ("spec"), for a part of a test ("test"), to commit ("commit") or for a reason to stop ("stop"), each in a file of its own beside the data.
const asksFile = (file, kind) => file.replace(/\.json$/, `.${kind}-asks`);
const asksOf = (file, kind) => Number(nowText(asksFile(file, kind))) || 0;

function writeForm(file, reviews, codex) {
  const old = existsSync(file);
  for (const asks of ["same", "spec", "test", "commit", "stop", "cancel"].map((kind) => asksFile(file, kind)).filter((f) => existsSync(f))) unlinkSync(asks);
  if (old) renameSync(file, file.replace(/\.json$/, ".old.json"));
  const form = { ...FORM, ...(reviews ? {} : { reviews: REVIEW_FORM }), ...(codex ? { ralph: RALPH_FORM } : { closeout: CLOSEOUT_FORM }), plan: { ...(reviews ? {} : PLAN_FORM), agreed: AGREED_FORM } };
  writeFileSync(file, `${JSON.stringify(form, null, 2)}\n`);
  return [`${old ? "앞 실행의 자료를 .old.json 으로 옮기고 " : ""}틀을 썼음: ${file}`,
    "다음 할 일: 칸을 모두 채우고 같은 명령을 다시 실행한다. `reference` 는 고치기 전 코드(git 의 앞 커밋), 레퍼런스, 스펙을 다시 열어 줄마다 견주고, 그 줄에 실제로 있는 것만 적는다. beforeAt 의 줄 번호는 고치기 전 커밋의 것이다. before 에는 이번에 맞춰서 이제 같아진 것도, 처음부터 같았던 것도 고치기 전 동작을 글로 적는다. 같았는지는 이 명령이 reference 와 before 의 글자로 정한다."].join("\n");
}

function readData(file) {
  try {
    const data = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    return data && typeof data === "object" && !Array.isArray(data) ? { data } : { why: "객체가 아님" };
  } catch (e) {
    return { why: e.message.split("\n")[0] };
  }
}

function build({ data, repo, dir, since, reviews, codex, patient, called }) {
  const base = baseOf(repo, text(data.base), since), book = notebook(repo, base, patient, specOf(repo, data.spec)), items = readItems(data, book), stopped = stoppedOf(data.stopped), held = Boolean(stopped) && patient.stop;
  const run = { repo, dir, base, items, stopped, held, cost: codex ? "" : costLine(repo, process.env), reference: readReference(data, book), unverified: readUnverified(data, book, items), rest: readRest(data, book), tests: readTests(data, book) };
  const plan = readPlan(data, book, reviews, planFiles(dir, repo, since), codex), after = readAfter(data, book, reviews, codex), change = lastChange(repo, base), low = floorProblem(repo, dir, change);
  run.tests.counted = countLine(dir, change);
  const off = stopped && !held ? "" : sendBack(dir);
  if (low) book.wrong.push(low);
  if (off) book.wrong.push(off);
  const left = stopped ? null : leftOver(dir, [...plan.files.map((f) => nowText(join(repo, f))), JSON.stringify(data)].join("\n"));
  // Last of all: a commit before the approval would make the gates and the approval of Codex's ralph stale.
  const due = !book.wrong.length && patient.commit && commitDue(dir, left);
  return { ...run, plan, after: { ...after, called }, building: reviews?.building, left, due, specNames: book.specNames, wrong: book.wrong, seen: book.seen, lazy: book.lazy, unquoted: book.unquoted, cut: book.cut };
}

const again = (file) => `node "${fileURLToPath(import.meta.url)}" "${file}"`;
// A finished report was held back to give the first round the Critic it had lacked: the old plan was written again and judged beside the code.
const NO_REFILL = "계획 검토의 기록을 채우려고 검토자를 띄우거나 지난 계획을 다시 쓰지 않는다.";
// A run that gives a reason to stop: what a tool or the user holds up stays, the rest is done first.
const heldBack = ({ wrong, stopped }, file) => [wrong.length ? `고칠 것 ${wrong.length}개. 보낼 글을 내지 않음` : "빠진 것이 없는데 멈춘 까닭이 적혀 있음. 보낼 글을 내지 않음", ...wrong.map((w) => `- ${w}`),
  `다음 할 일: stopped 에 적은 "${stopped}" 때문에 못 하는 것만 그대로 두고, 나머지는 지금 고친다(칸과 근거 채우기, 위에 적힌 명령 실행, 빠진 구현 검토). 끝까지 했으면 ${file} 의 stopped 를 빈 글 "" 로 바꾼다. 그다음 같은 명령을 다시 실행한다. 이 까닭으로 돌려보내는 것은 ${STOP_ASKS}번뿐이고, 그 뒤에도 stopped 가 있으면 모자란 것을 적은 미완료 보고가 나온다.`].join("\n");

function answer(run, file) {
  if (run.held) return [heldBack(run, file), 1];
  if (run.wrong.length && !run.stopped) return [[`고칠 것 ${run.wrong.length}개. 보낼 글을 내지 않음`, ...run.wrong.map((w) => `- ${w}`),
    `다음 할 일: ${file} 을 고치고 같은 명령을 다시 실행한다. 모르는 칸은 지어내지 않고 코드, 기록, 시험에서 다시 확인한다. 도구가 막혀 끝낼 수 없을 때만 stopped 에 멈춘 단계와 까닭을 적는다.${run.building ? ` ${NO_REFILL}` : ""}`].join("\n"), 1];
  if (run.due) return [commitSteps(run.dir, run.left, run.specNames, again(file)), 1];
  const report = render(run), lines = report.split("\n");
  return [["근거가 가리키는 줄(보고에 넣지 않음)", ...[...run.seen].map(([k, v]) => `- ${k} | ${v}`), "", "[보낼 글]", report, "[보낼 글 끝]", "",
    `다음 할 일: 사용자는 이 출력을 보지 못한다. [보낼 글] 과 [보낼 글 끝] 사이를 첫 줄부터 끝 줄까지 글자 그대로 마지막 답으로 보낸다. 줄이거나 다시 쓰거나 덧붙이지 않는다. 위의 줄이 적은 말과 다르거나 더 알릴 것이 있으면 ${file} 을 고치고 다시 실행한다. 계획 검토의 회차나 판정이 모자라 보여도 이 글이 기록대로다. ${NO_REFILL}`,
    `마지막 답의 첫 줄은 "${lines[0]}", 끝 줄은 "${lines[lines.length - 1]}" 이고 그 사이까지 모두 ${lines.length}줄이다. 그 앞이나 뒤에 이 명령이 통과했다는 말, 종료 코드, 요약, 인사를 적지 않는다.`].join("\n"), 0];
}

export function main(argv, env) {
  const file = argv[0] && resolve(argv[0]), dir = file && dirname(file);
  if (argv.length !== 1 || !file.endsWith(".json") || basename(dir) !== "plans" || !existsSync(dir)) return ["사용법: node front-qa-report.mjs <저장소>/.omc/plans/front-qa-report.json (Codex 는 .omx/plans). 계획 폴더가 있어야 함", 2];
  const codex = basename(dirname(dir)) === ".omx", since = changedAt(join(dir, RULES)), repo = dirname(dirname(dir));
  const reviewsFrom = (base) => readPlanReviews({ codex, since, env, repo, base, dir });
  if (!existsSync(file) || changedAt(file) < since) return [writeForm(file, reviewsFrom(baseOf(repo, "", since)), codex), 1];
  const { data, why } = readData(file);
  if (!data) return [`${file} 을 JSON 으로 읽지 못함: ${why}\n다음 할 일: 고치고 같은 명령을 다시 실행한다.`, 1];
  const reviews = reviewsFrom(baseOf(repo, text(data.base), since)), asks = { same: asksOf(file, "same"), spec: asksOf(file, "spec"), test: asksOf(file, "test"), commit: asksOf(file, "commit"), stop: asksOf(file, "stop") }, called = codex ? null : ralphCalled({ since, env });
  const patient = { same: asks.same < SAME_ASKS, spec: asks.spec < SPEC_ASKS, test: asks.test < TEST_ASKS, commit: asks.commit < COMMIT_ASKS, stop: asks.stop < STOP_ASKS };
  const run = build({ data, repo, dir, since, reviews, codex, patient, called }), [out, rc] = answer(run, file);
  for (const [kind, found] of [["same", run.lazy.length], ["spec", run.unquoted.length], ["test", run.cut.length], ["commit", run.due], ["stop", run.held]]) if (rc && found) writeFileSync(asksFile(file, kind), String(asks[kind] + 1));
  const { stop, note = "" } = rc || codex ? {} : holdAnswer(repo, env, { counter: asksFile(file, "cancel"), command: again(file) });
  return stop ? [stop, 1] : [note + out, rc];
}

const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url))) {
  const [out, status] = main(process.argv.slice(2), process.env);
  console.log(out);
  process.exitCode = status;
}
