/**
 * seat-verdicts: the seats' verdicts of one ralph-qa run, written down iteration by iteration, and the report lines
 * made from them (seat-run.mjs's `verdicts` command). A run once wrote its report from memory and turned a plan
 * seat's ITERATE into APPROVE.
 *
 *   verdicts [--dir <v>] [--max <n>] [--iter <k> --seat '<kind>(<lens>)=<verdict>' ...]
 *
 * The first call takes no --dir and makes <v>, a folder of its own: the payload folder <d> goes at the end of every
 * iteration and a run without --gates has no gate folder. The record only grows, so a second value for a seat of an
 * iteration never replaces the first: both show. `seatLines` and `countLine` go into the report as they are, and
 * `problems` names what does not add up. Nothing here decides the quorum.
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Stop, makeRunFolder, runFolder } from "./run-folder.mjs";

export const VERDICTS_KIND = "ralph-qa-verdicts";
const FILE = "verdicts.md";
const DEFAULT_MAX = 5;
const SEAT = /^(backbone#[1-9]\d?|backbone-si#[1-9]\d?|external:(?:codex|gemini|opencode))\(([^(){}=,\p{C}]{1,40})\)$/u;
const VERDICTS = ["APPROVE", "ITERATE", "REJECT", "ERROR"];
const bad = (message) => new Stop("seat-verdict", `${message}. 이번 호출은 아무것도 적지 않았다`);

function numberOf(name, value) {
  if (value === undefined) return null;
  if (!/^[1-9]\d{0,2}$/.test(value)) throw bad(`--${name} 는 1~999 의 정수다: ${String(value).slice(0, 40)}`);
  return Number(value);
}

function seatOf(arg) {
  const at = arg.lastIndexOf("=");
  const m = SEAT.exec(arg.slice(0, Math.max(at, 0)).trim());
  if (!m || !m[2].trim()) throw bad(`--seat 는 '<종류>(<렌즈>)=<판정>' 꼴이다(종류: backbone#i, backbone-si#i, external:codex, external:gemini, external:opencode): ${arg.slice(0, 80)}`);
  const verdict = arg.slice(at + 1).trim();
  if (!VERDICTS.includes(verdict)) throw bad(`모르는 판정 값이다(${VERDICTS.join(", ")} 가운데 하나): ${arg.slice(0, 80)}`);
  return { seat: `${m[1]}(${m[2].trim()})`, verdict };
}

// The record: `max <n>`, then one `<iteration><tab><seat><tab><verdict>` line per value, in the order they were given.
function readRecord(dir) {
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

export function verdicts(o, ctx) {
  const max = numberOf("max", o.max);
  const iter = numberOf("iter", o.iter);
  const given = (o.seat || []).map(seatOf);
  if ((iter === null) !== (given.length === 0)) throw bad("--iter 와 --seat 는 함께 준다");
  if (!o.dir && !given.length) throw bad("첫 호출에는 --iter 와 --seat 가 필요하다");
  const dir = o.dir ? runFolder(o.dir, ctx, [VERDICTS_KIND]).d : makeRunFolder(ctx, VERDICTS_KIND).dir;
  if (!o.dir) writeFileSync(join(dir, FILE), `max ${max ?? DEFAULT_MAX}\n`, { mode: 0o600 });
  if (given.length) appendFileSync(join(dir, FILE), `\n${given.map((g) => `${iter}\t${g.seat}\t${g.verdict}`).join("\n")}\n`);
  const rec = readRecord(dir);
  const { problems, ...lines } = reportLines(rec);
  if (max !== null && max !== rec.max) problems.push(`한도는 첫 호출 때 ${rec.max} 로 정해졌다. --max ${max} 는 쓰지 않았다`);
  return [{ ok: true, dir, ...lines, problems }, 0, dir];
}
