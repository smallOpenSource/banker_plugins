// ralph-qa's own report (<v>/report.md) as the ledger takes it: `event --report` copies it to the stage's place and
// keeps its text in the event, so the model writes neither. One run wrote the plan's report over in the qa stage, typed
// it again by hand with other lenses, and that text went out as ralph-qa's words. Pure Node.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

// The stages ralph-qa judges, and where each one's report stands in the run folder.
// "없음" where a reason belongs says that there is none.
export const NOTHING = /^[\s"'`([]*(없음|없다|없습니다|해당 ?(사항 ?)?없음|none|no|nothing|n\/?a|null|undefined|false|-+)[\s"'`)\].]*$/i;
export const REPORT_FILE = { plan: "03-ralph-qa.md", qa: "qa/ralph-qa-r<k>.md" };
const REPORT_MAX = 200_000;
const sha256 = (text) => createHash("sha256").update(text).digest("hex");

// The last whole block of a report, from its probe line to its round count, word for word.
export function declarationOf(text) {
  const lines = String(text ?? "").split(/\r?\n/);
  const from = lines.map((l) => l.startsWith("프로브(관측):")).lastIndexOf(true);
  const to = from < 0 ? -1 : lines.findIndex((l, i) => i > from && l.startsWith("반복:"));
  return to < 0 ? null : lines.slice(from, to + 1).join("\n");
}

export const resultOf = (block) => /^판정: ([A-Z]+)/m.exec(block ?? "")?.[1] ?? null;

// The seats of the block's last iteration: { id, lens, verdict }.
export function seatsOf(block) {
  const last = (block ?? "").split("\n").filter((l) => /^\s*반복 \d+ = \{/.test(l)).at(-1) ?? "";
  return [...last.matchAll(/((?:backbone(?:-si)?#\d+|external:[a-z]+))\(([^()]*)\) (APPROVE|ITERATE|REJECT|ERROR)/g)]
    .map(([, id, lens, verdict]) => ({ id, lens, verdict }));
}

// What the recorded seats say otherwise than the block, one phrase per seat; a lens the record left out is no difference.
export function seatDiffs(block, recorded) {
  const said = seatsOf(block);
  if (!said.length || !recorded?.length) return [];
  const show = (s) => (s ? `${s.id}(${s.lens ?? "렌즈 없음"}) ${s.verdict}` : "없음");
  const ids = [...new Set([...said, ...recorded].map((s) => s.id))];
  return ids.map((id) => [said, recorded].map((list) => list.find((s) => s.id === id)))
    .filter(([a, b]) => !a || !b || a.verdict !== b.verdict || (b.lens !== undefined && a.lens !== b.lens))
    .map(([a, b]) => `보고 ${show(a)}, 장부 ${show(b)}`);
}

const isQa = (e) => e.verdict?.by === "ralph-qa";
const realOr = (p) => { try { return realpathSync.native(p); } catch { return resolve(p); } };
const within = (dir, file) => {
  const rel = relative(realOr(dir), realOr(dirname(resolve(file))));
  return !rel.startsWith("..") && !isAbsolute(rel);
};

function readReport(dir, file, refuse) {
  const gone = "`<v>` 를 이미 지웠으면 보고를 손으로 짓지 말고 --report 대신 --no-report \"<까닭>\" 을 줌";
  if (basename(file) !== "report.md" || within(dir, file)) refuse(`--report 는 ralph-qa 의 report 명령이 쓴 <v>/report.md 만 받습니다(받은 값 ${file}). ${gone}`);
  if (!existsSync(file)) refuse(`--report 의 파일이 없습니다: ${file}. ${gone}`);
  const text = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  if (!resultOf(declarationOf(text)) || text.length > REPORT_MAX) refuse(`--report 의 파일에 ralph-qa 의 선언 블록("프로브(관측):" 부터 "반복:" 까지)이 없거나 너무 큽니다: ${file}. ${gone}`);
  return text;
}

// The verdict of an event that brings a report, by the report: its seats (a model given for a seat is kept), and when
// the event has no verdict and none like it is on record, the whole verdict.
function verdictBy(event, last, block, refuse) {
  const result = resultOf(block);
  const v = event.verdict;
  if (v && v.result !== result) refuse(`verdict.result 가 ${v.result} 인데 report.md 의 판정 줄은 ${result} 입니다. report.md 대로 고쳐 다시 기록하십시오`);
  if (!v && last?.verdict.result === result) return {};
  const seats = seatsOf(block).map((s) => ({ ...s, ...(v?.seats?.find((x) => x.id === s.id)?.model ? { model: v.seats.find((x) => x.id === s.id).model } : {}) }));
  const line = /^판정: .*$/m.exec(block)[0].slice(0, 1000);
  return { verdict: { ...(v ?? { by: "ralph-qa", result, note: line }), ...(seats.length ? { seats } : {}) } };
}

// The round a report without one belongs to: that of the verdict on record it gives, else (the last round is not on
// record yet) the plan's own count of iterations, or qa's highest round, which the gates of that round opened.
function roundOf(event, last, events, block) {
  if (event.round) return event.round;
  if (last?.round && (!block || last.verdict.result === resultOf(block))) return last.round;
  const count = Number(/^반복: (\d+)/m.exec(block ?? "")?.[1]);
  return event.stage === "plan" && count ? count : Math.max(1, ...events.map((e) => e.round ?? 1));
}

/**
 * What `--report <file>` or `--no-report <why>` adds to an event: { event, body } with `event.declared` ({ file, round,
 * result, sha256, text } or { file, round, result, none }) and the text for `event.declared.file`. `events`: the
 * stage's records of this pass. `refuse` throws the usage error.
 */
export function takeReport(dir, event, { report, none }, events, refuse) {
  if (report === undefined && none === undefined) return { event, body: null };
  if (!REPORT_FILE[event.stage] || (event.verdict && !isQa(event))) refuse("--report 와 --no-report 는 plan, qa 단계의 ralph-qa 기록에만 줍니다");
  const last = events.filter(isQa).at(-1);
  const text = report === undefined ? null : readReport(dir, report, refuse);
  const block = declarationOf(text);
  const round = roundOf(event, last, events, block);
  const file = REPORT_FILE[event.stage].replace("<k>", round);
  const artifacts = [...(event.artifacts ?? []).filter((a) => a.path !== file), { label: "ralph-qa 보고", path: file }];
  if (report === undefined) {
    const why = String(none).replace(/\s+/g, " ").trim().slice(0, 500);
    if (!why || NOTHING.test(why)) refuse("--no-report 에는 원문을 넣지 못한 까닭이 있어야 합니다");
    const result = event.verdict?.result ?? last?.verdict.result ?? null;
    return { event: { ...event, artifacts, declared: { file, round, result, none: why } }, body: `ralph-qa 보고 원문 없음: ${why}\n` };
  }
  const declared = { file, round, result: resultOf(block), sha256: sha256(text), text };
  return { event: { ...event, ...(event.round ? {} : { round }), ...verdictBy(event, last, block, refuse), artifacts, declared }, body: text };
}

// How far ralph-qa's own loop went, by the last report among these records: { used, max }, or null.
export function countOf(mine) {
  const block = declarationOf(mine.filter((e) => e.declared?.text).at(-1)?.declared.text);
  const [, used, max] = /^반복: (\d+)\/(\d+)/m.exec(block ?? "") ?? [];
  return used ? { used: Number(used), max: Number(max) } : null;
}

export const lastDeclared = (events, stage) => events.filter((e) => e.stage === stage && e.declared).at(-1)?.declared ?? null;

// Whether the stage's records hold the report of their last ralph-qa verdict. A verdict recorded again (the note, then
// the end) is the same one; a round left out is not another round.
export function hasReport(mine) {
  const kept = mine.filter((e) => e.declared).at(-1)?.declared;
  const last = mine.filter(isQa).at(-1);
  if (!kept) return false;
  return !last || (last.verdict.result === kept.result && (!last.round || last.round === kept.round));
}

// How the file stands against what was kept: null when it still begins with it.
export function declaredChange(dir, { file, text }) {
  if (text === undefined) return null;
  try {
    return readFileSync(join(dir, file), "utf8").replaceAll("\r\n", "\n").startsWith(text.replaceAll("\r\n", "\n")) ? null : "바뀜";
  } catch {
    return "지워졌거나 읽지 못함";
  }
}

// What a person has to know of the two reports, for the last answer and the page.
export function reportChecklist(dir, events) {
  return Object.keys(REPORT_FILE).flatMap((stage) => {
    const kept = lastDeclared(events, stage);
    if (!kept) return [];
    if (kept.none) return [{ item: "ralph-qa 보고 원문 없음", ref: kept.file, why: kept.none }];
    const how = declaredChange(dir, kept);
    return how ? [{ item: "기록 뒤 달라진 ralph-qa 보고 파일", ref: kept.file, why: `${kept.file} 이 기록 뒤 ${how}. 마지막 글의 선언 블록은 장부가 기록해 둔 원문임` }] : [];
  });
}
