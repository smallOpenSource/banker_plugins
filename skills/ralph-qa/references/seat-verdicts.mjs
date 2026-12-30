/**
 * seat-verdicts: the seats' verdicts of one ralph-qa run, written down iteration by iteration, and the report lines
 * made from them (seat-run.mjs's `verdicts` command). A run once wrote its report from memory and turned a plan
 * seat's ITERATE into APPROVE.
 *
 *   verdicts [--dir <v>] [--max <n>] [--iter <k> --from <d> --answer '<seat>=<agent id>' ... --seat '<kind>(<lens>)=<verdict>' ...]
 *
 * The first call takes no --dir and makes <v>, a folder of its own: the payload folder <d> goes at the end of every
 * iteration and a run without --gates has no gate folder. The record only grows, so a second value for a seat of an
 * iteration never replaces the first: both show. --answer takes the seat's verdict from the answer itself and keeps the
 * answer word for word (seat-answers.mjs), which the next prepare puts into that seat's file. --from finds the ids: every
 * internal seat prepare wrote a file for in the payload folder <d>, by the sub-agent given that file. An answer saved as
 * a file counts only in a run that keeps no records; where records are, the call comes back with the command that uses
 * them. A seat is looked for in the payload folder of this round alone: an earlier run of the session had seats too. `seatLines` and `countLine` go into the report as they are, and
 * `problems` names what does not add up. Nothing here decides the quorum.
 *
 * A round whose seats answered and that no record holds is kept from going unseen: leftOut and forgotten find it for
 * cleanup and prepare, and dropRound writes down one that is given up (`cleanup --dir <d> --drop '<why>'`).
 */
import { appendFileSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Stop, bases, isFile, listDir, lstatOr, makeRunFolder, norm, realOr, runFolder } from "./run-folder.mjs";
import { agentsOf, askAgain, bare, findAnswer, keepsRecords, showsNone, unrecorded } from "./seat-answers.mjs";
import { fileOf, isSeatFile, rawOf } from "./seat-files.mjs";
import { readRun, sessionOf, sha256 } from "./seat-payload.mjs";
import { SEEN, seenFile } from "./seat-seen.mjs";

export const VERDICTS_KIND = "ralph-qa-verdicts";
const FILE = "verdicts.md";
export const recordOf = (dir) => join(dir, FILE);
const ANSWERS = "answers.md";
const DEFAULT_MAX = 5;
const FIXED = "fixed";
const DROPPED = "dropped";
const SEAT = /^(backbone#[1-9]\d?|backbone-si#[1-9]\d?|external:(?:codex|gemini|opencode))\(([^(){}=,\p{C}]{1,40})\)$/u;
const VERDICTS = ["APPROVE", "ITERATE", "REJECT", "ERROR"];
// `command`: what to call instead, on a line of its own so that it can be copied whole.
const bad = (message, command = null) => new Stop("seat-verdict", `${message}. 이번 호출은 아무것도 적지 않았다${command ? `. 그대로 부를 명령:\n${command}` : ""}`);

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

const droppedIn = (line) => {
  try {
    return JSON.parse(line.slice(DROPPED.length + 1));
  } catch {
    return null;
  }
};

// The record: `max <n>`, then one `<iteration><tab><seat><tab><verdict>` line per value, in the order they were given. A
// line that ends in <tab>fixed takes the place of what stood for that seat in that iteration (mends()). `dropped<tab>` and
// a JSON object stand for a round given up (dropRound).
export function readRecord(dir) {
  const rec = { max: DEFAULT_MAX, values: [], unread: 0, fixed: [], dropped: [] };
  for (const line of readFileSync(join(dir, FILE), "utf8").split("\n").filter(Boolean)) {
    const [iter, seat, verdict, mark] = line.split("\t");
    if (/^max [1-9]\d{0,2}$/.test(line)) rec.max = Number(line.slice(4));
    else if (iter === DROPPED && droppedIn(line)) rec.dropped.push(droppedIn(line));
    else if (/^[1-9]\d{0,2}$/.test(iter) && SEAT.test(seat) && VERDICTS.includes(verdict)) {
      const value = { iter: Number(iter), seat, verdict };
      if (mark === FIXED) {
        rec.values = rec.values.filter((v) => v.iter !== value.iter || v.seat !== seat);
        rec.fixed.push(value);
      }
      rec.values.push(value);
    } else rec.unread += 1;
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

const lastIter = (values) => values.reduce((n, v) => Math.max(n, v.iter), 0);

const saidBy = ({ seats, known }) => seats.map((s) => `${s.seat} ${s.verdict || (known ? "답 없음" : "확인하지 못함")}`).join(", ") || (known ? "좌석의 답 없음" : "좌석의 답을 확인하지 못함");
// The rounds given up, each with what its seats had said: neither the count of the rounds nor the quorum takes them in.
function droppedLine(dropped) {
  const each = dropped.map((x) => `반복 ${x.after} 뒤 {${saidBy(x)}} 까닭: ${x.why}`);
  return `버린 회차 ${dropped.length}회(반복 수와 정족수에 세지 않음): ${each.join(" / ")}`;
}

export function reportLines({ max, values, unread = 0, fixed = [], dropped = [] }) {
  const last = lastIter(values);
  const before = new Set();
  const rows = Array.from({ length: last }, (_, i) => iteration(i + 1, values.filter((v) => v.iter === i + 1), before));
  const problems = rows.flatMap((r) => r.problems);
  if (last > max) problems.push(`돈 횟수(${last})가 한도(${max})를 넘었다`);
  if (fixed.length) problems.push(`파일로 잘못 준 답을 바로잡았다: ${[...new Set(fixed.map((f) => named([f])))].join(", ")}`);
  if (dropped.length) problems.push(droppedLine(dropped));
  if (unread) problems.push(`기록에서 읽지 못한 줄이 ${unread}개 있다`);
  return { seatLines: rows.map((r) => `            ${r.line}`), countLine: `반복: ${last}/${max}`, problems };
}

const named = (list) => list.map((a) => `반복 ${a.iter} ${a.seat}`).join(", ");

// ---- the answers, word for word

const answerFile = (iter, seat) => `answer-${iter}-${seat.slice(0, seat.indexOf("(")).replace("#", "-")}.md`;

// The answers kept, in the order they came: one JSON line each in answers.md, the text in a file of its own. A later line
// for the same seat and iteration took the place of the one before it (mends()).
export function readAnswers(dir) {
  const file = join(dir, ANSWERS);
  const all = isFile(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  return [...new Map(all.map((a) => [`${a.iter} ${a.seat}`, a])).values()];
}

// An answer the author saved as a file stands for one seat in one iteration. The same words under another path are
// named (answerNotes), not refused, unless they are the verdict line alone: that is what a made-up answer looks like.
function savedOnce({ saved, sha }, text, seat, others) {
  if (!saved) return;
  const twin = bare(text) && others.find((a) => a.saved && a.sha === sha);
  if (twin) throw bad(`${seat} 의 답 파일은 판정 줄뿐이고 반복 ${twin.iter} ${twin.seat} 의 답 파일과 글이 같다. 좌석이 낸 답 전문(근거와 판정 줄)을 파일 도구로 글자 그대로 저장해 같은 명령을 다시 부른다. 좌석의 답이 정말 그 줄뿐이면 근거까지 한 번 다시 묻고, 그래도 같으면 --seat '${seat}=ERROR' 로 적는다`);
  const same = others.find((a) => a.saved === saved);
  if (same) throw bad(`${seat} 의 답 파일은 이미 반복 ${same.iter} ${same.seat} 의 답으로 적혀 있다: ${saved.slice(0, 120)}. 좌석과 반복마다 그 답을 다른 파일로 저장한다`);
}

// What the kept answers show that the verdict alone does not.
export function answerNotes(kept) {
  const again = kept.filter((a) => a.passed);
  const same = kept.filter((a) => a.saved && kept.some((b) => b !== a && b.sha === a.sha));
  return [
    again.length ? `한 반복에서 판정을 여러 번 낸 좌석(처음 반대한 답을 쓴다. 모두 승인이면 처음 답): ${named(again)}` : null,
    same.length ? `저장한 답의 글이 다른 좌석이나 반복의 답과 같다: ${named(same)}` : null,
  ].filter(Boolean);
}

const answerArg = (arg) => {
  const at = arg.indexOf("=");
  return at < 0 ? { seat: arg.trim(), ref: "" } : { seat: arg.slice(0, at).trim(), ref: arg.slice(at + 1).trim() };
};

function answerOf(arg, iter, kept, env) {
  const { seat, ref } = answerArg(arg);
  if (!SEAT.test(seat) || !seat.startsWith("backbone")) throw bad(`--answer 는 '<내부 좌석>=<하위 에이전트 id 나 답을 저장한 파일>' 꼴이다: ${arg.slice(0, 80)}`);
  const others = kept.filter((a) => a.iter !== iter || a.seat !== seat);
  const found = ref ? findAnswer(ref, seat, env, new Set(others.flatMap((a) => [a.key, a.seen]).filter(Boolean))) : null;
  if (!found) throw bad(`${seat} 의 답을 찾지 못했다: ${ref.slice(0, 120)}. 좌석의 지시 파일을 prepare 가 썼으면 id 없이 --from '<d>' 로 부른다. 하위 에이전트의 기록이 없는 실행이면 답 전문을 파일 도구로 그대로 저장해 그 경로를 준다`);
  if (found.unfinished) throw Object.assign(bad(`${seat} 의 좌석이 아직 끝나지 않았다: ${ref.slice(0, 120)}. 끝난 뒤 다시 부른다. 중단돼 끝나지 않을 좌석이면 --seat '${seat}=ERROR' 로 적는다`), { unfinished: true });
  if (found.other) throw bad(`${seat} 의 id 로 준 에이전트는 다른 좌석의 지시를 받았다(${found.other}): ${ref.slice(0, 120)}. 좌석과 id 의 짝을 바로잡는다`);
  if (found.usedUp) throw bad(`${seat} 의 답이 이미 다른 반복이나 좌석의 답으로 적혀 있다: ${ref.slice(0, 120)}. 이번 반복의 답을 받은 뒤 부른다`);
  const { verdicts: said, text, other, ...rest } = found;
  const facts = { ...rest, sha: sha256(Buffer.from(text.trim())) };
  savedOnce(facts, text, seat, others);
  const ask = said.length === 1 ? "" : askAgain(ref, env, VERDICTS.slice(0, 3));
  if (said.length !== 1) throw bad(`${seat} 의 마지막 답에 단독 판정 줄이 ${said.length}개다. 그 좌석에 판정 줄만 한 번 다시 묻고${ask && `(${ask})`} 같은 명령을 다시 부른다. 그래도 하나가 아니면 --seat '${seat}=ERROR' 로 적는다`);
  return { iter, seat, verdict: said[0], text, facts };
}

// Whether `now` takes the place of the answer kept for its seat and iteration. The first answer stays, as its verdict
// does, but for one the author saved as a file: an approval gives way to any other answer, a dissent only to a dissent
// out of the seat's own record. So a dissent never turns into an approval.
function mends(now, kept, values) {
  const at = (a) => a.iter === now.iter && a.seat === now.seat;
  const old = kept.find(at);
  if (!old?.saved || old.sha === now.facts.sha) return false;
  return values.find(at)?.verdict === "APPROVE" || (!now.facts.saved && now.verdict !== "APPROVE");
}

function keepAnswers(dir, kept, list) {
  for (const { iter, seat, text, facts } of list.filter((x) => x.fixed || !kept.some((a) => a.iter === x.iter && a.seat === x.seat))) {
    const file = answerFile(iter, seat);
    writeFileSync(join(dir, file), text, { mode: 0o600 });
    appendFileSync(join(dir, ANSWERS), `${JSON.stringify({ iter, seat, file, ...facts })}\n`, { mode: 0o600 });
  }
}

// What this iteration's seats were given, for the next one's to tell what has changed since and for the report
// (seat-seen.mjs): <d> goes in between.
function keepGiven(from, dir, iter) {
  for (const [was, to] of [["raw.md", rawOf(iter)], [SEEN, seenFile(iter)]].map(([a, b]) => [join(from, a), join(dir, b)])) {
    if (isFile(was) && !isFile(to)) writeFileSync(to, readFileSync(was), { mode: 0o600 });
  }
}

// For prepare: the last iteration on record, its internal seats, the last answer each seat gave, every answer that asked
// for a change (`asked`), and the seats whose last verdict is ERROR (there is no answer to ask for).
export function priorOf(dir, ctx) {
  const { d } = runFolder(dir, ctx, [VERDICTS_KIND]);
  const values = readRecord(d).values;
  const iter = lastIter(values);
  const seats = [...new Set(values.filter((v) => v.seat.startsWith("backbone")).map((v) => v.seat))].sort(bySeat);
  const all = readAnswers(d).sort((x, y) => x.iter - y.iter).map((a) => {
    const raw = join(d, rawOf(a.iter));
    return { seat: a.seat, iter: a.iter, verdict: values.filter((v) => v.iter === a.iter && v.seat === a.seat).pop()?.verdict, text: readFileSync(join(d, a.file), "utf8"), raw: isFile(raw) ? raw : null };
  });
  const answers = new Map(all.map((a) => [a.seat, a]));
  const asked = all.filter((a) => ["ITERATE", "REJECT"].includes(a.verdict));
  const lost = new Set(seats.filter((s) => values.filter((v) => v.seat === s).pop().verdict === "ERROR"));
  return { dir: d, iter, seats, answers, asked, lost };
}

// ---- the seats' ids, out of the session's own records

const RUNNER = fileURLToPath(new URL("./seat-run.mjs", import.meta.url));
const quoted = (s) => (s.includes("'") ? `"${s}"` : `'${s}'`);
// Whether a command can hold the text `s` as it is: one with both kinds of quote cannot be quoted for every shell, and
// PowerShell 5.1 takes each double quote out of a word it hands to a program.
export const repeatable = (s, platform) => !(s.includes("'") && /["$`\\]/.test(s)) && !(platform === "win32" && s.includes('"'));
// A command of seat-run (or of the script `runner` beside it) to call as it is, in Git Bash and PowerShell alike.
export function commandLine(command, flags, platform, runner = RUNNER) {
  const path = (p) => quoted(platform === "win32" ? p.replace(/\\/g, "/") : p);
  const PATHS = ["dir", "from", "repo", "verdicts", "cwd"];
  return ["node", path(runner), command, ...flags.filter(([, v]) => v !== undefined && v !== null)
    .flatMap(([k, v]) => [`--${k}`, PATHS.includes(k) ? path(v) : /^\d+$/.test(v) ? String(v) : quoted(v)])].join(" ");
}

// The agents to choose a seat from by hand: none that was told of another payload folder and not of this one.
const listed = (agents, run) => agents.filter((a) => !a.runs.size || a.runs.has(run)).slice(-8).map((a) => `${a.ref}(${(a.told[0] || "").replace(/\s+/g, " ").slice(0, 60)})`).join(", ") || "없음";
const RESEAT = "그 좌석을 prepare 가 낸 prompt 한 줄로 다시 띄워 답을 받거나, 끝내 답이 없으면";

const madeAt = (d) => statSync(join(d, ".ralph-qa")).mtimeMs;

// What run.md of a payload folder says, or null: some other run's folder may be half made or half removed.
function runIn(d) {
  try {
    return isFile(join(d, ".ralph-qa")) ? readRun(d) : null;
  } catch {
    return null;
  }
}

const payloadFolders = (ctx) => bases(ctx).known.flatMap((base) => listDir(base).filter((n) => /^ralph-qa\.[A-Za-z0-9]+$/.test(n)).map((n) => join(base, n)));
const recordFolders = (ctx) => bases(ctx).known.flatMap((base) => listDir(base).filter((n) => n.startsWith(`${VERDICTS_KIND}.`)).map((n) => join(base, n))).filter((v) => isFile(recordOf(v)));

// The payload folder of this round for a call that names none: the newest this session prepared whose answers no other
// record has taken. Null when there is none (a resumed session has a new id).
function preparedHere(o, ctx) {
  const mine = (d) => {
    const run = runIn(d);
    return run?.session === sessionOf(ctx.env) && (!run.record || (o.dir && norm(ctx, run.record) === norm(ctx, resolve(o.dir))));
  };
  return payloadFolders(ctx).filter(mine).reduce((n, d) => (!n || madeAt(d) > madeAt(n) ? d : n), null);
}

// Whether no seat has judged from the payload folder `d`: neither `--from <d>` nor a record written since it was made
// (--answer and --seat name no folder). Not asked of another session's folder, nor of a gate folder an older version made.
export function unjudged(d, ctx) {
  const run = runIn(d);
  if (run?.record || (run && run.session !== sessionOf(ctx.env)) || isFile(join(d, "evidence.md"))) return false;
  return !recordFolders(ctx).some((v) => lstatOr(recordOf(v))?.mtimeMs >= madeAt(d));
}

// A session that has its sub-agents on record takes no answer from a file: the call comes back as the one that reads
// them from the record.
function refuseFiles(o, ctx) {
  const given = (o.answer || []).map(answerArg);
  const strays = given.filter((a) => SEAT.test(a.seat) && unrecorded(a.ref, ctx.env));
  if (!strays.length) return;
  const d = o.from ? runFolder(o.from, ctx, ["ralph-qa"]).d : preparedHere(o, ctx);
  const run = d && basename(d);
  const agents = agentsOf(ctx.env);
  if (!keepsRecords(agents, run, ctx.env)) return;
  const known = given.filter((a) => !strays.includes(a)).map((a) => ["answer", `${a.seat}=${a.ref}`]);
  const flags = [["dir", o.dir], ["max", o.max], ["iter", o.iter], ["from", d], ...known, ...(o.seat || []).map((s) => ["seat", s])];
  throw bad(["이 세션에는 하위 에이전트의 기록이 있어 파일이나 이름으로 준 답을 받지 않는다. 답을 파일로 만들지 말고 기록에서 읽게 한다",
    d ? null : `prepare 출력의 next 에 있는 명령(--from '<d>')을 부른다. 그것이 없으면 다음 하위 에이전트 가운데 ${strays.map((a) => a.seat).join(", ")} 이 있을 때 --answer '<좌석>=<id>' 로 준다: ${listed(agents, run)}. 없으면 ${RESEAT} --seat '<좌석>=ERROR' 로 적는다`,
  ].filter(Boolean).join(". "), d ? commandLine("verdicts", flags, ctx.platform) : null);
}

// What the command `name` left in <d> as its `seats`: those prepare wrote files for, those send ran.
function seatsIn(d, name) {
  const file = join(d, `result-${name}.md`);
  return (isFile(file) && JSON.parse(readFileSync(file, "utf8")).seats) || [];
}
function preparedSeats(d) {
  const seats = seatsIn(d, "prepare");
  if (!seats.length) throw bad(`prepare 가 좌석의 지시 파일을 만든 폴더가 아니다: ${d}`);
  return seats.map((s) => s.seat);
}

// The agents given the file of each of these seats of <d>: its path, or the whole text of it.
function givenTo(d, seats, agents) {
  const run = basename(d);
  return seats.map((seat) => {
    const text = isFile(join(d, fileOf(seat))) ? readFileSync(join(d, fileOf(seat)), "utf8").trim() : null;
    return { seat, refs: agents.filter((a) => (a.given.has(run) ? a.given.get(run).name === fileOf(seat) : a.told.some((x) => x.trim() === text))).map((a) => a.ref) };
  });
}

// One seat's answer when several agents were given its file (one that stopped, or a second one started): the first that
// does not approve, else the first, as pick() does inside one agent. An approval waits for the agents still at work: one
// of them may dissent.
function firstOf(seat, refs, answer) {
  const tried = refs.map((ref) => {
    try {
      return { ref, got: answer(`${seat}=${ref}`) };
    } catch (e) {
      if (!(e instanceof Stop)) throw e;
      return { ref, e };
    }
  });
  const done = tried.filter((x) => x.got);
  if (!done.length) throw tried[tried.length - 1].e;
  const one = done.find((x) => x.got.verdict !== "APPROVE") || done[0];
  const late = tried.filter((x) => x.e?.unfinished).map((x) => x.ref);
  if (late.length && one.got.verdict === "APPROVE") throw bad(`${seat} 의 지시를 받은 다른 에이전트가 아직 끝나지 않았다: ${late.join(", ")}. 끝난 뒤 다시 부른다. 중단돼 끝나지 않을 에이전트면 같은 명령에 --answer '${seat}=${one.ref}' 를 더한다`);
  return { ...one.got, facts: { ...one.got.facts, passed: (one.got.facts.passed || 0) + done.length - 1 } };
}

// --from <d>: the answer of every seat of <d> that no --answer or --seat names, by the agent given that seat's file.
function answersFrom(o, ctx, answer) {
  const { d } = runFolder(o.from, ctx, ["ralph-qa"]);
  const run = basename(d);
  const own = [...(o.answer || []).map((a) => answerArg(a).seat), ...(o.seat || []).map((s) => seatOf(s).seat)];
  const seats = preparedSeats(d).filter((s) => !own.includes(s));
  const agents = agentsOf(ctx.env, { run, since: madeAt(d) - 2000 });
  if (!keepsRecords(agents, run, ctx.env)) throw bad("하위 에이전트의 기록이 없는 실행이다. 좌석마다 답 전문을 파일 도구로 글자 그대로 저장해 --answer '<좌석>=<파일>' 로 준다");
  const found = givenTo(d, seats, agents);
  const none = found.filter((f) => !f.refs.length).map((f) => f.seat);
  if (none.length) throw bad(`${none.join(", ")} 의 지시 파일을 받은 하위 에이전트가 기록에 없다. 다음 가운데 그 좌석이 있으면 같은 명령에 --answer '<좌석>=<id>' 를 더한다: ${listed(agents, run)}. 없으면 ${RESEAT} --seat '<좌석>=ERROR' 를 더한다`);
  return found.reduce((done, f) => [...done, firstOf(f.seat, f.refs, (arg) => answer(arg, done))], []);
}

// Every internal seat's answer this call gives, each marked when it takes the place of the one kept.
function collect(o, ctx, iter, kept, values) {
  refuseFiles(o, ctx);
  const beside = (list) => [...kept, ...list.map((x) => ({ ...x.facts, iter, seat: x.seat }))];
  const answers = [];
  for (const a of o.answer || []) answers.push(answerOf(a, iter, beside(answers), ctx.env));
  if (o.from) answers.push(...answersFrom(o, ctx, (arg, done) => answerOf(arg, iter, beside([...answers, ...done]), ctx.env)));
  return answers.map((a) => ({ ...a, fixed: mends(a, kept, values) }));
}

// ---- a round no record holds
// A run once fixed what its fourth round had found and removed the folder with nothing written down: the fifth became
// "반복 4", three approvals, and no line told of the ITERATE between.

const NO_VERDICT = "판정 줄 없음";
// What a seat's agents have said that is on no record, as firstOf() takes it, or null.
function unheld(seat, refs, env, used) {
  const said = refs.map((ref) => findAnswer(ref, seat, env, used)).filter((a) => a?.verdicts).map((a) => (a.verdicts.length === 1 ? a.verdicts[0] : NO_VERDICT));
  return said.find((v) => v !== "APPROVE") || said[0] || null;
}

// Whether the record holds the payload folder named `run` as given up: a cleanup that could not end leaves the folder.
const gaveUp = (rec, run) => rec.dropped.some((x) => x.run === run);

function heard(d, ctx) {
  const run = basename(d);
  const kept = recordFolders(ctx).map((v) => ({ rec: readRecord(v), answers: readAnswers(v), since: lstatOr(recordOf(v))?.mtimeMs >= madeAt(d) }));
  if (kept.some((k) => gaveUp(k.rec, run))) return { seats: [], open: false, known: true };
  const used = new Set(kept.flatMap((k) => k.answers.flatMap((a) => [a.key, a.seen])).filter(Boolean));
  // a seat with no verdict line in its answer is written down as --seat '<seat>=ERROR', which names no answer
  const lost = (seat) => kept.some((k) => k.since && k.rec.values.filter((v) => v.seat === seat).pop()?.verdict === "ERROR");
  const agents = agentsOf(ctx.env, { run, since: madeAt(d) - 2000 });
  const found = givenTo(d, seatsIn(d, "prepare").map((s) => s.seat), agents);
  const seats = found.map(({ seat, refs }) => ({ seat, verdict: unheld(seat, refs, ctx.env, used) })).map((s) => (s.verdict === NO_VERDICT && lost(s.seat) ? { ...s, verdict: null } : s));
  const outer = seatsIn(d, "send").filter((s) => s.status === "answered").map((s) => ({ seat: `external:${s.seat}`, verdict: s.facts?.verdict || NO_VERDICT }));
  const open = seats.some((s) => s.verdict);
  const strays = agents.some((a) => a.runs.has(run) && !found.some((f) => f.refs.includes(a.ref)));
  const told = found.length ? keepsRecords(agents, run, ctx.env) || showsNone(ctx.env) : !listDir(d).some(isSeatFile);
  return { seats: [...seats, ...outer], open, outer: outer.length > 0, known: open || (told && !strays) };
}

// What the seats of the payload folder <d> have said and no record holds: { seats: [{ seat, verdict }], open (an internal
// seat has answered), outer (an external one has), known (false when the records do not tell of the internal ones) }. A
// record that cannot be read holds nothing up.
export function leftOut(d, ctx) {
  const run = runIn(d);
  if (!run || run.record || isFile(join(d, "evidence.md"))) return { seats: [], open: false, known: true };
  try {
    return heard(d, ctx);
  } catch {
    return { seats: [], open: false, known: false };
  }
}

// The command that writes the round of <d> down, in the record <v> when the run has one.
export function recordCommand(d, v, ctx) {
  const dir = v && isFile(recordOf(v)) ? v : undefined;
  return commandLine("verdicts", [["dir", dir], ["iter", String(dir ? lastIter(readRecord(dir).values) + 1 : 1)], ["from", d]], ctx.platform);
}

// The stop for a round of <d> that would go unseen.
export function notRecorded(d, left, ctx) {
  const v = runIn(d)?.into;
  const message = `ralph-qa: 좌석이 답했는데 적지 않은 회차가 있어 멈췄다: ${d}(${saidBy(left)}). 아무것도 지우지 않았다. 결함을 이미 고쳤어도 그 판정을 먼저 적는다. 입력이 잘못됐거나 사용자가 버리라고 한 회차만 cleanup --dir '<그 폴더>' --drop '<까닭>' 으로 버린다. 버린 회차와 그 판정은 보고에 남는다`;
  return [{ ok: false, stop: "round-not-recorded", message, next: [`좌석이 다 끝난 뒤 그대로 부르고 그 출력의 next 대로 이어 한다${v ? "" : "(사용자가 --max 를 줬으면 --max <n> 을 더한다)"}`, recordCommand(d, v, ctx)] }, 3, null];
}

// The stop for prepare: a round whose seats have answered, in <d> itself or in a folder of this run that no cleanup took.
// `v`: the record this round goes on from; `topOf`: gives the top of the repo it judges.
export function forgotten(d, v, topOf, ctx) {
  const same = (a, b) => norm(ctx, realOr(a)) === norm(ctx, realOr(b));
  const mine = (x) => {
    const run = runIn(x);
    if (!run || run.record) return false;
    return same(x, d) || Boolean(v && run.into && same(run.into, v)) || (run.session === sessionOf(ctx.env) && same(run.repo, topOf()));
  };
  for (const x of payloadFolders(ctx).filter(mine)) {
    const left = leftOut(x, ctx);
    if (left.open) return notRecorded(x, left, ctx);
  }
  return null;
}

// Gives the round of <d> up: what its seats had said goes into the run's record, for the report to show, and a run with no
// record yet gets one. Called again for the same folder (a cleanup that could not end) it writes nothing more.
export function dropRound(d, left, why, ctx) {
  const run = basename(d);
  const has = (v) => gaveUp(readRecord(v), run);
  const into = runIn(d)?.into;
  const known = recordFolders(ctx).find(has) || (into && isFile(recordOf(into)) ? into : null);
  const dir = known || makeRunFolder(ctx, VERDICTS_KIND).dir;
  if (!known) writeFileSync(recordOf(dir), `max ${DEFAULT_MAX}\n`, { mode: 0o600 });
  if (!has(dir)) appendFileSync(recordOf(dir), `\n${DROPPED}\t${JSON.stringify({ run, after: lastIter(readRecord(dir).values), why, seats: left.seats, known: left.known })}\n`);
  return dir;
}

export function verdicts(o, ctx) {
  const max = numberOf("max", o.max);
  const iter = numberOf("iter", o.iter);
  const said = (o.seat || []).map(seatOf);
  if ((iter === null) !== (!said.length && !o.answer && !o.from)) throw bad("--iter 는 --from 이나 --answer 나 --seat 와 함께 준다");
  if (!o.dir && iter === null) throw bad("첫 호출에는 --iter 와 --from(또는 --answer, --seat)이 필요하다");
  const known = o.dir ? runFolder(o.dir, ctx, [VERDICTS_KIND]).d : null;
  const kept = known ? readAnswers(known) : [];
  const answers = collect(o, ctx, iter, kept, known ? readRecord(known).values : []);
  const given = [...answers, ...said];
  const dir = known || makeRunFolder(ctx, VERDICTS_KIND).dir;
  if (!o.dir) writeFileSync(join(dir, FILE), `max ${max ?? DEFAULT_MAX}\n`, { mode: 0o600 });
  // a record that began with a round given up has had no first call to take the limit from
  else if (max !== null && !readRecord(dir).values.length) appendFileSync(join(dir, FILE), `max ${max}\n`);
  if (given.length) appendFileSync(join(dir, FILE), `\n${given.map((g) => `${iter}\t${g.seat}\t${g.verdict}${g.fixed ? `\t${FIXED}` : ""}`).join("\n")}\n`);
  keepAnswers(dir, kept, answers);
  if (o.from) {
    const { d } = runFolder(o.from, ctx, ["ralph-qa"]);
    keepGiven(d, dir, iter);
    appendFileSync(join(d, "run.md"), `record ${dir}\n`, { mode: 0o600 });
  }
  const rec = readRecord(dir);
  const { problems, ...lines } = reportLines(rec);
  problems.push(...answerNotes(readAnswers(dir)));
  if (max !== null && max !== rec.max) problems.push(`한도는 첫 호출 때 ${rec.max} 로 정해졌다. --max ${max} 는 쓰지 않았다`);
  return [{ ok: true, dir, ...lines, problems }, 0, dir];
}
