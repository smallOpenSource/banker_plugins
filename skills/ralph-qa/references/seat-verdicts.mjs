/**
 * seat-verdicts: the seats' verdicts of one ralph-qa run, written down iteration by iteration, and the report lines
 * made from them (seat-run.mjs's `verdicts` command). A run once wrote its report from memory and turned a plan
 * seat's ITERATE into APPROVE.
 *
 *   verdicts [--dir <v>] [--max <n>] [--iter <k> --answer '<seat>=<agent id>' ... --seat '<kind>(<lens>)=<verdict>' ...]
 *
 * The first call takes no --dir and makes <v>, a folder of its own: the payload folder <d> goes at the end of every
 * iteration and a run without --gates has no gate folder. The record only grows, so a second value for a seat of an
 * iteration never replaces the first: both show. --answer takes the seat's verdict from the answer itself and keeps the
 * answer word for word (seat-answers.mjs), which the next prepare puts into that seat's file. `seatLines` and `countLine` go into the report as they are, and
 * `problems` names what does not add up. Nothing here decides the quorum.
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Stop, isFile, makeRunFolder, runFolder } from "./run-folder.mjs";
import { findAnswer } from "./seat-answers.mjs";
import { sha256 } from "./seat-payload.mjs";

export const VERDICTS_KIND = "ralph-qa-verdicts";
const FILE = "verdicts.md";
const ANSWERS = "answers.md";
const DEFAULT_MAX = 5;
const SEAT = /^(backbone#[1-9]\d?|backbone-si#[1-9]\d?|external:(?:codex|gemini|opencode))\(([^(){}=,\p{C}]{1,40})\)$/u;
const VERDICTS = ["APPROVE", "ITERATE", "REJECT", "ERROR"];
const bad = (message) => new Stop("seat-verdict", `${message}. 이번 호출은 아무것도 적지 않았다`);

export function numberOf(name, value, least = 1) {
  if (value === undefined) return null;
  if (!/^(?:0|[1-9]\d{0,2})$/.test(value) || Number(value) < least) throw bad(`--${name} 는 ${least}~999 의 정수다: ${String(value).slice(0, 40)}`);
  return Number(value);
}

function seatOf(arg) {
  const at = arg.lastIndexOf("=");
  const m = SEAT.exec(arg.slice(0, Math.max(at, 0)).trim());
  if (!m || !m[2].trim()) throw bad(`--seat 는 '<종류>(<렌즈>)=<판정>' 꼴이다(종류: backbone#i, backbone-si#i, external:codex, external:gemini, external:opencode): ${arg.slice(0, 80)}`);
  const verdict = arg.slice(at + 1).trim();
  if (!VERDICTS.includes(verdict)) throw bad(`모르는 판정 값이다(${VERDICTS.join(", ")} 가운데 하나): ${arg.slice(0, 80)}`);
  if (arg.startsWith("backbone") && verdict !== "ERROR") throw bad(`내부 좌석의 판정은 손으로 적지 않는다. --answer '<좌석>=<하위 에이전트 id>' 로 답에서 읽게 하고, --seat 는 답이 없는 좌석의 ERROR 에만 쓴다: ${arg.slice(0, 80)}`);
  return { seat: `${m[1]}(${m[2].trim()})`, verdict };
}

// The record: `max <n>`, then one `<iteration><tab><seat><tab><verdict>` line per value, in the order they were given.
export function readRecord(dir) {
  const rec = { max: DEFAULT_MAX, values: [], unread: 0 };
  for (const line of readFileSync(join(dir, FILE), "utf8").split("\n").filter(Boolean)) {
    const [iter, seat, verdict] = line.split("\t");
    if (/^max [1-9]\d{0,2}$/.test(line)) rec.max = Number(line.slice(4));
    else if (/^[1-9]\d{0,2}$/.test(iter) && SEAT.test(seat) && VERDICTS.includes(verdict)) rec.values.push({ iter: Number(iter), seat, verdict });
    else rec.unread += 1;
  }
  return rec;
}

const rank = (seat) => Number((/#(\d+)/.exec(seat) || [0, 100])[1]);
const bySeat = (x, y) => rank(x) - rank(y) || (x < y ? -1 : 1);

// One iteration's line and what is wrong with it; `before` holds every seat of the iterations ahead of it.
function iteration(k, values, before) {
  if (!values.length) return { line: `반복 ${k} = 기록 없음`, problems: [`반복 ${k} 의 판정 기록이 없다`] };
  const problems = [];
  const seats = [...new Set(values.map((v) => v.seat))].sort(bySeat);
  const shown = seats.map((seat) => {
    const [first, ...rest] = [...new Set(values.filter((v) => v.seat === seat).map((v) => v.verdict))];
    if (!rest.length) return `${seat} ${first}`;
    problems.push(`반복 ${k} 의 ${seat} 에 다른 판정을 다시 적었다: ${[first, ...rest].join(", ")}. 그 반복의 판정은 처음 값 ${first} 다`);
    return `${seat} ${first}(다시 적은 ${rest.join(", ")} 는 쓰지 않음)`;
  });
  const gone = [...before].filter((s) => !seats.includes(s)).sort(bySeat);
  if (gone.length) problems.push(`반복 ${k} 에 앞 반복의 좌석이 없다: ${gone.join(", ")}. 답이 있으면 마저 적는다. 다시 세우지 못했거나 렌즈를 바꿨으면 좌석 상실이라 INCONCLUSIVE 다`);
  const inner = seats.filter((s) => s.startsWith("backbone"));
  if (inner.length < 3 || !inner.some((s) => s.startsWith("backbone-si#"))) {
    problems.push(`반복 ${k} 의 내부 좌석이 모자란다(적은 것 ${inner.length}, 필요 3 이상이고 backbone-si 1 이상). 답이 있으면 마저 적는다`);
  }
  seats.forEach((s) => before.add(s));
  return { line: `반복 ${k} = {${shown.join(", ")}}${gone.length ? ` ← 없는 좌석: ${gone.join(", ")}` : ""}`, problems };
}

export function reportLines({ max, values, unread = 0 }) {
  const last = values.reduce((n, v) => Math.max(n, v.iter), 0);
  const before = new Set();
  const rows = Array.from({ length: last }, (_, i) => iteration(i + 1, values.filter((v) => v.iter === i + 1), before));
  const problems = rows.flatMap((r) => r.problems);
  if (last > max) problems.push(`돈 횟수(${last})가 한도(${max})를 넘었다`);
  if (unread) problems.push(`기록에서 읽지 못한 줄이 ${unread}개 있다`);
  return { seatLines: rows.map((r) => `            ${r.line}`), countLine: `반복: ${last}/${max}`, problems };
}

// ---- the answers, word for word

const answerFile = (iter, seat) => `answer-${iter}-${seat.slice(0, seat.indexOf("(")).replace("#", "-")}.md`;

// The answers kept, in the order they came: one JSON line each in answers.md, the text in a file of its own.
export function readAnswers(dir) {
  const file = join(dir, ANSWERS);
  return isFile(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
}

// An answer the author saved as a file stands for one seat in one iteration. The same words under another path are
// named (answerNotes), not refused: two seats may both have answered with little more than the verdict line.
function savedOnce({ saved }, seat, others) {
  const same = saved && others.find((a) => a.saved === saved);
  if (same) throw bad(`${seat} 의 답 파일은 이미 반복 ${same.iter} ${same.seat} 의 답으로 적혀 있다: ${saved.slice(0, 120)}. 좌석과 반복마다 그 답을 다른 파일로 저장한다`);
}

const named = (list) => list.map((a) => `반복 ${a.iter} ${a.seat}`).join(", ");
// What the kept answers show that the verdict alone does not.
export function answerNotes(kept) {
  const again = kept.filter((a) => a.passed);
  const same = kept.filter((a) => a.saved && kept.some((b) => b !== a && b.sha === a.sha));
  return [
    again.length ? `한 반복에서 판정을 여러 번 낸 좌석(처음 반대한 답을 쓴다. 모두 승인이면 처음 답): ${named(again)}` : null,
    same.length ? `저장한 답의 글이 다른 좌석이나 반복의 답과 같다: ${named(same)}` : null,
  ].filter(Boolean);
}

function answerOf(arg, iter, kept, env) {
  const at = arg.indexOf("=");
  const seat = arg.slice(0, Math.max(at, 0)).trim();
  if (!SEAT.test(seat) || !seat.startsWith("backbone")) throw bad(`--answer 는 '<내부 좌석>=<하위 에이전트 id 나 답을 저장한 파일>' 꼴이다: ${arg.slice(0, 80)}`);
  const ref = arg.slice(at + 1).trim();
  const others = kept.filter((a) => a.iter !== iter || a.seat !== seat);
  const found = ref ? findAnswer(ref, seat, env, new Set(others.flatMap((a) => [a.key, a.seen]).filter(Boolean))) : null;
  if (!found) throw bad(`${seat} 의 답을 찾지 못했다: ${ref.slice(0, 120)}. id 는 하위 에이전트를 띄운 도구의 출력에 있다(agentId, task_name). 기록이 없는 실행이면 답 전문을 파일 도구로 그대로 저장해 그 경로를 준다`);
  if (found.unfinished) throw bad(`${seat} 의 좌석이 아직 끝나지 않았다: ${ref.slice(0, 120)}. 끝난 뒤 다시 부른다. 중단돼 끝나지 않을 좌석이면 --seat '${seat}=ERROR' 로 적는다`);
  if (found.other) throw bad(`${seat} 의 id 로 준 에이전트는 다른 좌석의 지시를 받았다(${found.other}): ${ref.slice(0, 120)}. 좌석과 id 의 짝을 바로잡는다`);
  if (found.usedUp) throw bad(`${seat} 의 답이 이미 다른 반복이나 좌석의 답으로 적혀 있다: ${ref.slice(0, 120)}. 이번 반복의 답을 받은 뒤 부른다`);
  const { verdicts: said, text, other, ...rest } = found;
  const facts = { ...rest, sha: sha256(Buffer.from(text.trim())) };
  savedOnce(facts, seat, others);
  if (said.length !== 1) throw bad(`${seat} 의 마지막 답에 단독 판정 줄이 ${said.length}개다. 그 좌석에 판정 줄만 한 번 다시 묻고 같은 명령을 다시 부른다. 그래도 하나가 아니면 --seat '${seat}=ERROR' 로 적는다`);
  return { iter, seat, verdict: said[0], text, facts };
}

// The first answer of a seat in an iteration stays, as its verdict does.
function keepAnswers(dir, kept, list) {
  for (const { iter, seat, text, facts } of list.filter((x) => !kept.some((a) => a.iter === x.iter && a.seat === x.seat))) {
    const file = answerFile(iter, seat);
    writeFileSync(join(dir, file), text, { mode: 0o600 });
    appendFileSync(join(dir, ANSWERS), `${JSON.stringify({ iter, seat, file, ...facts })}\n`, { mode: 0o600 });
  }
}

// For prepare: the last iteration on record, its internal seats, the last answer each seat gave, and the seats whose
// last verdict is ERROR (there is no answer to ask for).
export function priorOf(dir, ctx) {
  const { d } = runFolder(dir, ctx, [VERDICTS_KIND]);
  const values = readRecord(d).values;
  const iter = values.reduce((n, v) => Math.max(n, v.iter), 0);
  const seats = [...new Set(values.filter((v) => v.seat.startsWith("backbone")).map((v) => v.seat))].sort(bySeat);
  const answers = new Map();
  for (const a of readAnswers(d).sort((x, y) => x.iter - y.iter)) answers.set(a.seat, { iter: a.iter, text: readFileSync(join(d, a.file), "utf8") });
  const lost = new Set(seats.filter((s) => values.filter((v) => v.seat === s).pop().verdict === "ERROR"));
  return { iter, seats, answers, lost };
}

export function verdicts(o, ctx) {
  const max = numberOf("max", o.max);
  const iter = numberOf("iter", o.iter);
  const said = (o.seat || []).map(seatOf);
  if ((iter === null) !== (!said.length && !o.answer)) throw bad("--iter 는 --answer 나 --seat 와 함께 준다");
  if (!o.dir && iter === null) throw bad("첫 호출에는 --iter 와 --answer 나 --seat 가 필요하다");
  const known = o.dir ? runFolder(o.dir, ctx, [VERDICTS_KIND]).d : null;
  const kept = known ? readAnswers(known) : [];
  const answers = [];
  for (const a of o.answer || []) answers.push(answerOf(a, iter, [...kept, ...answers.map((x) => ({ ...x.facts, iter, seat: x.seat }))], ctx.env));
  const given = [...answers, ...said];
  const dir = known || makeRunFolder(ctx, VERDICTS_KIND).dir;
  if (!o.dir) writeFileSync(join(dir, FILE), `max ${max ?? DEFAULT_MAX}\n`, { mode: 0o600 });
  if (given.length) appendFileSync(join(dir, FILE), `\n${given.map((g) => `${iter}\t${g.seat}\t${g.verdict}`).join("\n")}\n`);
  keepAnswers(dir, kept, answers);
  const rec = readRecord(dir);
  const { problems, ...lines } = reportLines(rec);
  problems.push(...answerNotes(readAnswers(dir)));
  if (max !== null && max !== rec.max) problems.push(`한도는 첫 호출 때 ${rec.max} 로 정해졌다. --max ${max} 는 쓰지 않았다`);
  return [{ ok: true, dir, ...lines, problems }, 0, dir];
}
