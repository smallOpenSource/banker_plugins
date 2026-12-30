// critic-seats: the verdicts of one round of ultra-chain's critic seats (stage 5), out of the answers the seats' own
// sub-agents gave and not out of the JSON the author typed. A run once asked a seat that had said ITERATE again within
// the round, got an APPROVE, and only that reached the ledger. The reading is ralph-qa's (seat-answers.mjs), by the same
// rule: the first answer of a round that does not approve is the seat's verdict of that round, and only the next round
// changes it. A run that keeps no record of its sub-agents names a file that holds the whole answer.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

// ralph-qa's folder beside this skill: its plain name in a plugin, `banker-` before it in an npm install for Codex.
const READER = ["ralph-qa", "banker-ralph-qa"].map((name) => new URL(`../../${name}/references/seat-answers.mjs`, import.meta.url)).find((u) => existsSync(u));
const { agentsOf, askAgain, bare, finalsOf, findAnswer, rows, textOf, unrecorded, verdictLines } = READER ? await import(READER.href) : {};

// seat-answers.mjs tells ralph-qa's own seats apart by their files; a critic seat has none, so that part is not used.
const AS_SEAT = "backbone#99(critic)";
const dissents = (verdict) => verdict === "ITERATE" || verdict === "REJECT";
const sha256 = (text) => createHash("sha256").update(text.trim()).digest("hex");
const firstLine = (agent) => (agent.told[0] ?? "").trim().split(/\r?\n/)[0];

// A Codex thread id (UUID version 7) opens with the time it was made: a `critic_1` of an earlier run in this session is
// not this run's. Claude Code's records are held to `since` by agentsOf.
const madeAt = (ref) => (/^[0-9a-f]{8}-[0-9a-f]{4}-7/i.test(ref) ? Number.parseInt(ref.slice(0, 8) + ref.slice(9, 13), 16) : Infinity);

// A record file's time runs on another clock than Date.now(): on Windows one written after `since` may read some 2 ms
// earlier. So a loop also takes the records of the CLOCK_SLACK before it, less those that were there when it began
// (`there`: recentAgents at that moment, kept in the ledger). Codex needs none: its records are held by the id's time.
const CLOCK_SLACK = 2000;
export const recentAgents = (env, at) => (READER && env.CLAUDE_CODE_SESSION_ID ? agentsOf(env, { since: at - CLOCK_SLACK }).map((a) => a.ref) : []);
function agentsSince(since, there, env) {
  const later = agentsOf(env, { since });
  if (!there) return later;
  const known = new Set([...later.map((a) => a.ref), ...there]);
  return [...later, ...agentsOf(env, { since: since - CLOCK_SLACK }).filter((a) => !known.has(a.ref))];
}
// A seat with its round right after it (`critic#1, 2회차`, `critic_1_r2`, `Critic seat 1 round-2`): [, seat, round, round].
const SEAT_ROUND = /(?<![a-z])(?:critic(?:\s+seat)?|seat|좌석|검토자)[#_ -]{0,2}([1-9]\d?)(?!\d)[\s,:(_-]*(?:([1-9]\d?)\s*(?:회차|라운드)|r(?:ound)?[\s_-]{0,2}([1-9]\d?)(?!\d))/gi;
const ROUND_NO = /(?<![a-z\d])(?:([1-9]\d?)\s*(?:회차|라운드)|round[\s_-]{0,2}([1-9]\d?)(?!\d))/gi;
const only = (values) => (new Set(values).size === 1 ? values[0] : null);
// The round an agent was asked in, by its first prompt line or task name, else by its description; null when neither says.
function roundNamed(line, description) {
  const beside = [line, description].map((x) => [...x.matchAll(SEAT_ROUND)].map((m) => Number(m[2] ?? m[3])));
  return only(beside[0]) ?? only(beside[1]) ?? only([...description.matchAll(ROUND_NO)].map((m) => Number(m[1] ?? m[2])));
}

// The one seat an agent's task name (Codex) or first prompt line (Claude Code) names, as `critic#<i>`, `critic_<i>` or
// `critic<i>`; null when it names none, or several and not just one of them with its round (`critic#1, 2회차. critic#3 이 낸 지적`).
function seatNamed(agent) {
  const asked = only([...firstLine(agent).matchAll(SEAT_ROUND)].map((m) => m[1]));
  if (asked) return `critic#${asked}`;
  const ids = new Set([...firstLine(agent).matchAll(/(?<![a-z])critic[#_ -]?([1-9]\d?)(?!\d)/gi)].map((m) => `critic#${m[1]}`));
  return ids.size === 1 ? [...ids][0] : null;
}

// The seat a sub-agent of Claude Code is described as (`Critic seat 2 of build review`, `역할: 구현 검토자 2`), or null
// when that names none or several. A count or a round is no seat: `검토자 3명`, `critic 2회차`.
const SEAT_NO = /(?<![a-z])(?:critic(?:\s+seat)?|seat|좌석|검토자)[#_ -]{0,2}([1-9]\d?)(?!\d|\s*(?:명|개|회|차|라운드|rounds?\b))/gi;
function seatDescribed(...texts) {
  const ids = new Set(texts.flatMap((x) => [...x.matchAll(SEAT_NO)].map((m) => `critic#${m[1]}`)));
  return ids.size === 1 ? [...ids][0] : null;
}

const linesOf = (agent) => (agent.told[0] ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
function descriptionOf({ file }) {
  if (!file) return "";
  try {
    return String(JSON.parse(readFileSync(file.replace(/\.jsonl$/, ".meta.json"), "utf8")).description ?? "");
  } catch {
    return "";
  }
}
// NaN when the record gives no time.
const beganAt = ({ file, ref }) => (file ? Date.parse(rows(file).find((r) => r.timestamp)?.timestamp) : madeAt(ref));

// The agents that worked in this pass, in the order they began, each with what tells it apart: how the author described
// it, and the first line of its prompt that no other agent of the session was given (seven prompts once opened with the
// same sentence). `fresh`: it began in this pass, and is no seat of ralph-qa's. `round`: see inRounds.
function passAgents(agents, { since, there, env }) {
  const given = new Map();
  for (const line of agents.flatMap((a) => [...new Set(linesOf(a))])) given.set(line, (given.get(line) ?? 0) + 1);
  return inRounds(agentsSince(since, there, env).filter((a) => madeAt(a.ref) >= since).map((a) => {
    const line = linesOf(a).find((l) => given.get(l) === 1) ?? firstLine(a);
    const description = descriptionOf(a);
    const began = beganAt(a);
    const fresh = !(began < since) && !a.given.size;
    return { ref: a.ref, file: a.file, line, description, start: began || finalsOf(a.ref, env).at, fresh, id: seatNamed(a) ?? (a.file && fresh ? seatDescribed(description, line) : null), round: roundNamed(firstLine(a), description) };
  }).flatMap((k) => askedOn(k, env)).sort((a, b) => a.start - b.start));
}

// An agent asked on in a later round (SendMessage, whose first line names it) is one entry a round, each with the answers it gave
// there (`keys`) and, but for the last, where they end (`upTo`). One run asked its three seats on before it had put round 1 down:
// their answers of round 2 were counted as round 1's, and three new seats were asked for. A round is over once it has a verdict, so
// words sent into a turn still at work open none. Codex keeps what a seat is told encrypted: there the record comes first (now).
const roundsTold = (text) => text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 2).flatMap((l) => [...l.matchAll(ROUND_NO)]).map((m) => Number(m[1] ?? m[2]));
function askedOn(k, env) {
  if (!k.id || !k.file) return [k];
  const answers = new Map(finalsOf(k.ref, env).finals.map((f) => [f.key, f.text])), parts = [{ ...k, keys: [] }];
  for (const { type, message, timestamp } of rows(k.file).filter((r) => r.message)) {
    const now = parts[parts.length - 1], next = type === "user" ? Math.min(...roundsTold(textOf(message.content)).filter((n) => n > (now.round ?? 1))) : Infinity;
    if (answers.has(message.id) && !now.keys.includes(message.id)) now.keys.push(message.id);
    if (next < Infinity && now.keys.some((key) => new Set(verdictLines(answers.get(key))).size === 1)) parts.push({ ...k, round: next, start: Date.parse(timestamp) || now.start, keys: [] });
  }
  return parts.map((p, i) => (i < parts.length - 1 ? { ...p, upTo: p.keys[p.keys.length - 1] } : p));
}
const finalsIn = (k, env) => finalsOf(k.ref, env).finals.filter((f) => !k.keys || k.keys.includes(f.key));

// A seat's agent that names no round is of the latest round named before it began, and of round 1 when a later one is
// named after it. Null when no agent names a round: then the answers are told apart by what is on record alone.
function inRounds(agents) {
  const named = agents.filter((a) => a.id && a.round);
  const roundOf = (a) => Math.max(...named.filter((n) => n.start < a.start).map((n) => n.round), named.some((n) => n.round > 1 && n.start > a.start) ? 1 : 0) || null;
  return agents.map((a) => (a.round || !a.id ? a : { ...a, round: roundOf(a) }));
}

// `overtaken`: the later dissent of an earlier round, for an agent whose approval was asked for before the same seat gave
// it (rounds 2 and 3 were run, then 2 again). Such an approval answers nothing.
function overtake(known, env) {
  const said = new Map(known.filter((k) => k.id && k.round).map((k) => [k, verdictIn(finalsIn(k, env), new Set())]));
  const after = (k) => [...said].filter(([d, v]) => dissents(v) && d.id === k.id && d.round < k.round && d.start > k.start).map(([d]) => d)[0];
  return known.map((k) => (said.get(k) === "APPROVE" ? { ...k, overtaken: after(k) } : k));
}

// Why an answer cannot be this seat's verdict of this round, or null.
function flaw(found) {
  if (!found) return "그 이름의 하위 에이전트 기록이나 답 파일이 없다";
  if (found.unfinished) return "좌석이 아직 끝나지 않았다. 끝난 뒤 다시 기록한다";
  if (found.usedUp) return "그 답은 이미 다른 회차나 좌석의 판정으로 적혀 있다. 이 회차의 답을 그 좌석에서 새로 받은 뒤 기록한다";
  if (new Set(found.verdicts).size !== 1) return "답에 단독 판정 줄(VERDICT: APPROVE 나 VERDICT: ITERATE)이 하나로 정해지지 않는다. 판정 줄만 한 번 다시 묻는다";
  return null;
}

// Every answer of this round by the agents of one seat (one that stopped, or a second one started): the first that does
// not approve, else the first. `seen` keeps what this round has used up, so that no later round takes it again.
function answerOf(seat, refs, used, { env, refuse, known, round }) {
  const tried = refs.map((ref) => {
    const found = findAnswer(ref, AS_SEAT, env, used, known.filter((k) => k.ref === ref && !(k.round > round)).pop()?.upTo);
    return { ref, found, why: flaw(found) };
  });
  const good = tried.filter((t) => !t.why);
  const bad = tried.find((t) => t.found?.unfinished) ?? tried[0];
  const ask = bad?.found?.verdicts && !bad.found.unfinished ? askAgain(bad.ref, env) : "";
  if (!good.length && ask) refuse(`${seat.id}: ${bad.why}(${bad.ref.slice(0, 120)})\n${GO_ON}, ${ask}. 답을 받으면 같은 기록 명령을 다시 돌림. 다시 물어도 하나로 정해지지 않는 좌석은 verdict 를 ERROR 로, result 를 INCONCLUSIVE 로 적음`);
  if (!good.length) refuse(`${seat.id}: ${bad.why}(${bad.ref.slice(0, 120)}). 끝내 답이 없는 좌석은 verdict 를 ERROR 로, result 를 INCONCLUSIVE 로 적는다`);
  const { ref, found } = good.find((t) => dissents(t.found.verdicts[0])) ?? good[0];
  return { agent: ref, verdict: found.verdicts[0], text: found.text, model: found.model, again: new Set(good.map((t) => t.found.key)).size > 1 || found.passed > 0,
    seen: found.saved ? undefined : [...new Set(good.flatMap((t) => [t.found.key, t.found.seen]))].filter(Boolean).join(" "), sha: sha256(found.text) };
}

// A session that has its sub-agents on record takes no answer from a file or from the author's word. Empty when none is
// the seat's. A seat this round has on record already (an end repeats the note before it) keeps its agent. An agent asked
// in a later round is not this round's; one of an earlier round may have gone on, or been left out of that round's record.
function refsOf(seat, before, { agents, known, env, round, refuse }) {
  const gone = (ref) => known.some((k) => k.ref === ref && k.overtaken);
  const own = seat.agent && !unrecorded(seat.agent, env) && !gone(seat.agent) ? [seat.agent] : [];
  const mine = known.filter((k) => k.id === seat.id && !(k.round > round) && !k.overtaken);
  const refs = [...new Set([...own, ...[...mine.filter((k) => k.round === round), ...mine].map((k) => k.ref)])];
  if (refs.length) return refs;
  if (agents.length) return before.filter((s) => s.now && s.round === round && s.id === seat.id && s.agent && !unrecorded(s.agent, env)).slice(-1).map((s) => s.agent);
  if (!seat.agent) refuse(`${seat.id}: 하위 에이전트의 기록이 없는 실행이다. 좌석이 낸 답 전문을 파일 도구로 글자 그대로 저장하고 verdict.seats 의 그 좌석에 "agent": "<파일의 절대 경로>" 를 더한다`);
  return [resolve(seat.agent)];
}

// The verdict the agent gave since the answers earlier rounds have used, by the rule above; null when it gave none.
function verdictIn(finals, used) {
  const said = finals.slice(finals.map((f) => used.has(f.key)).lastIndexOf(true) + 1).map((f) => [...new Set(verdictLines(f.text))]).filter((v) => v.length === 1).map(([v]) => v);
  return said.find(dissents) ?? said[0] ?? null;
}

// The agents of this pass that are no seat's yet and whose answer no earlier round has used: the last FREE_MAX of them.
const FREE_MAX = 20;
function unplaced(taken, before, { known, env, round }) {
  const used = new Set(before.filter((s) => !(s.now && s.round === round)).flatMap((s) => (s.seen ?? "").split(" ")).filter(Boolean));
  return known.filter((k, i) => k.fresh && !k.overtaken && !taken.includes(k.ref) && known.findIndex((o) => o.ref === k.ref) === i).slice(-FREE_MAX).map((k) => ({ ...k, ...finalsOf(k.ref, env) })).filter((k) => !used.has(k.finals.at(-1)?.key))
    .map(({ finals, unfinished, ...k }) => ({ ...k, working: unfinished, verdict: verdictIn(finals, used) }));
}

// Seats whose agents carry no name, placed only when nothing is left to guess: ralph's own reviewer is on record, and
// the agents begun after it and after the round before are as many as the open seats and gave the very verdicts written
// for them. Which of several approvals is whose changes nothing; of two dissents it does, so those are not placed.
function placed(open, free, { marks, round }) {
  if (free.length === FREE_MAX || !marks.some((m) => m.by === "ralph-reviewer")) return [];
  const after = Math.max(...marks.filter((m) => m.by === "ralph-reviewer" || m.round !== round).map((m) => m.t));
  const late = free.filter((k) => k.start >= after && (k.verdict || k.working));
  if (late.some((k) => k.working || k.id)) return [];
  const of = (list, v) => list.filter((x) => x.verdict === v);
  const verdicts = [...new Set([...open, ...late].map((x) => x.verdict))];
  if (verdicts.some((v) => of(open, v).length !== of(late, v).length || (v !== "APPROVE" && of(open, v).length > 1))) return [];
  return verdicts.flatMap((v) => of(open, v).map((seat, i) => [seat.id, of(late, v)[i].ref]));
}

// Where an agent's last answer stands on record: { seat, round }, empty when nowhere.
function spentIn(ref, before, env) {
  const record = finalsOf(ref, env);
  const last = record && !record.unfinished && record.finals.at(-1)?.key;
  const at = last && before.find((s) => (s.seen ?? "").split(" ").includes(last));
  return at ? { seat: at.id, round: at.round ?? 1 } : {};
}

// The dissents of the seats' agents that no record holds yet, in the order they were given.
function unwritten(seats, before, { known, env }) {
  const used = new Set(before.flatMap((s) => (s.seen ?? "").split(" ")).filter(Boolean));
  return known.filter((k) => k.round && seats.some((s) => s.id === k.id)).filter((k) => dissents(verdictIn(finalsIn(k, env), used)));
}
const GO_ON = "[지금 할 일] 멈출 까닭이 아님. build 를 stopped 로 적지 않고";
const dissentOf = (k) => `${k.id} 의 ${k.round}회차 반대(${k.ref})`;

// Rounds go on record one by one, each with its own answers. A dissent of an earlier round that could be recorded and is
// not comes first, or the new number would take it away.
function pastFirst(seats, before, ctx) {
  const whole = (n) => seats.every((s) => ctx.known.some((k) => k.id === s.id && k.round === n));
  const past = unwritten(seats, before, ctx).find((k) => k.round < ctx.round && whole(k.round) && !before.some((s) => s.now && s.round === k.round));
  if (past) ctx.refuse(`${dissentOf(past)}가 아직 장부에 없다\n${GO_ON}, 그 답들로 round ${past.round} 를 먼저 기록한 뒤 이 회차를 기록함`);
}

// Why a seat has no answer left for this round, or null when it has one or was never asked: { id, why }.
function lackOf(seat, refs, others, { known, env, round }) {
  const by = refs.map((ref) => ({ ref, ...spentIn(ref, others, env) }));
  if (by.some((x) => !x.seat)) return null;
  const late = known.find((k) => k.overtaken && k.id === seat.id && k.round === round);
  if (late) return { id: seat.id, why: `에이전트 ${late.ref} 의 ${round}회차 승인은 그 좌석의 ${late.overtaken.round}회차 반대(${late.overtaken.ref})보다 먼저 시작한 답이다` };
  const last = by[by.length - 1];
  return { id: seat.id, why: last ? `그 답은 이미 다른 회차나 좌석의 판정으로 적혀 있다(에이전트 ${last.ref} 의 답은 ${last.round}회차 ${last.seat} 에 씀)` : null };
}

// Seats whose answers all stand elsewhere on record, or were asked for under a later number, have none for this round.
function noneLeft(seats, refs, before, ctx) {
  const { known, env, round, refuse, nameOf } = ctx;
  const others = before.filter((s) => !(s.now && s.round === round));
  const lacking = seats.map((s) => lackOf(s, refs.get(s.id), others, ctx)).filter(Boolean);
  const later = Math.min(...known.filter((k) => k.round > round && !k.overtaken && lacking.some((s) => s.id === k.id) && !spentIn(k.ref, before, env).seat).map((k) => k.round));
  const told = lacking.filter((s) => s.why);
  const why = told.map((s) => `${s.id}: ${s.why}`).join("\n");
  if (later < Infinity) refuse(`이름에 ${later}회차라고 적힌 답은 ${round}회차의 판정이 아니다\n${why && `${why}\n`}${GO_ON}, 그 ${later}회차 답들로 round ${later} 를 기록함`);
  if (why) refuse(`${why}\n${GO_ON}, ${told.map((s) => nameOf(s.id, round)).join(", ")} 이름으로 좌석을 새로 띄워 답을 받고, 고치거나 다음 회차를 띄우기 전에 바로 round ${round} 로 기록함`);
}

// The agents of every seat: { refs (by seat id), notes }.
function agentsFor(seats, before, ctx) {
  const asked = seats.filter((s) => s.verdict !== "ERROR" || s.agent);
  const refs = new Map(asked.map((s) => [s.id, refsOf(s, before, ctx)]));
  pastFirst(asked, before, ctx);
  noneLeft(asked, refs, before, ctx);
  const open = asked.filter((s) => !refs.get(s.id).length);
  if (!open.length) return { refs, notes: [] };
  const free = unplaced([...refs.values()].flat(), before, ctx);
  const found = placed(open, free, ctx);
  if (!found.length) ctx.refuse(`${open[0].id} 의 하위 에이전트를 기록에서 찾지 못했다${open.length > 1 ? `(${open.slice(1).map((s) => s.id).join(", ")} 도 찾지 못함)` : ""}. 손으로 적은 판정이나 파일로 준 답은 받지 않는다`, { open, free });
  found.forEach(([id, ref]) => refs.set(id, [ref]));
  return { refs, notes: found.map(([id, ref]) => `${id} 은 이름이 없어, 좌석 수와 판정이 맞는 남은 에이전트 ${ref} 의 답으로 적었다`) };
}

// An answer saved as a file stands for one seat in one round, and the verdict line alone does not stand for two.
function savedOnce(now, id, others, refuse) {
  if (now.seen !== undefined) return;
  const twin = others.find((s) => s.sha && !s.seen && (s.agent === now.agent || (s.sha === now.sha && bare(now.text))));
  if (twin) refuse(`${id} 의 답 파일이 ${twin.id} 의 답으로 적은 것과 같다. 좌석과 회차마다 답 전문(근거와 판정 줄)을 다른 파일로 저장한다`);
}

// The model of a seat: the one its record names; else the author's word, marked as such. One run wrote "opus" for seats that
// had all run on another model.
const TYPED = "(세션이 적은 값)";
const modelOf = (typed, read) => (read ? { model: read } : typed ? { model: `${typed.replace(TYPED, "").trim().slice(0, 100 - TYPED.length)}${TYPED}` } : {});

// The seat as the ledger keeps it, with the answer's text beside it for blockers.
function settleSeat(seat, others, held, ctx) {
  const { agent, seen, sha, model: said, ...typed } = seat;
  if (seat.verdict === "ERROR" && !agent) return { seat: { ...typed, ...modelOf(said) } };
  const used = new Set(others.flatMap((s) => (s.seen ?? "").split(" ")).filter(Boolean));
  const now = answerOf(seat, ctx.refs.get(seat.id), used, ctx);
  savedOnce(now, seat.id, others, ctx.refuse);
  if (held && !dissents(now.verdict)) ctx.refuse(`${seat.id} 의 ${ctx.round}회차 판정은 ${held.verdict} 로 이미 남아 있고 같은 회차에서 바뀌지 않는다. 고친 뒤 새로 받은 답이면 round 를 다음 번호로 적는다`);
  const { text, again, model, ...facts } = now;
  return { seat: { ...typed, ...modelOf(said, model), ...facts }, text, note: again || now.verdict !== seat.verdict ? `${seat.id} 의 ${ctx.round}회차 판정은 답에서 읽은 ${now.verdict} 다${again ? "(같은 회차에 낸 답이 여럿이면 처음 반대한 답을 쓴다)" : ""}` : null };
}

// Where a point of an answer stands, by the mark its numbered line opens with (chain-ledger.mjs, JUDGE_BY): a criterion,
// the request, a behaviour that worked before, or [밖]. A dissent is `beyond` only when every point of it is marked [밖]:
// one with no mark, or with a numbered line that has none, is held for a breach.
const POINT = /^[\s>*_#`-]*(\d+[.)]\s*)?[*_`]*(?:\[(AC-[^\]\n]{1,60}|요청|동작|밖)\][*_`:]*[ \t]*)?(.*)$/;
const NOTHING = /^(?:없음|없다|해당 없음)?[.\s]*$/;
export function pointsOf(text) {
  const points = text.split(/\r?\n/).map((line) => ({ nested: /^\s{2,}/.test(line), m: POINT.exec(line) }))
    .filter(({ nested, m }) => (m[2] ? !NOTHING.test(m[3]) : m[1] && !nested)).map(({ m }) => ({ mark: m[2] ?? null, text: m[3].replace(/\*\*/g, "").trim() }));
  const outside = points.filter((p) => p.mark === "밖").map((p) => p.text.slice(0, 300));
  return { outside, beyond: outside.length > 0 && outside.length === points.length };
}
const OUTSIDE_MAX = 20;
function pointFacts(done) {
  const read = done.filter((d) => d.text).map((d) => ({ id: d.seat.id, no: dissents(d.seat.verdict), ...pointsOf(d.text) }));
  const outside = read.flatMap((r) => r.outside.map((text) => ({ seat: r.id, text }))).slice(0, OUTSIDE_MAX);
  const against = read.filter((r) => r.no);
  return { ...(outside.length ? { outside } : {}), ...(against.length && against.every((r) => r.beyond) ? { onlyOutside: true } : {}) };
}

const resultOf = (seats, given) => (seats.some((s) => dissents(s.verdict)) ? "ITERATE" : seats.every((s) => s.verdict === "APPROVE") ? "APPROVE" : given);
const blockerOf = ({ seat, text }) => `${seat.id}: ${text.replace(/^[*_`]*VERDICT: .*$/gm, "").trim().slice(0, 900) || "답에 까닭이 없음"}`;

// Every seat of the round, one after the other: an answer one seat has used is not another's.
function settleSeats(seats, before, given) {
  const { refs, notes } = agentsFor(seats, before, given);
  const ctx = { ...given, refs };
  const done = [];
  for (const seat of seats) {
    const same = (s) => s.now && s.round === ctx.round && s.id === seat.id;
    const others = [...before.filter((s) => !same(s)), ...done.map((d) => d.seat)];
    done.push(settleSeat(seat, others, before.find((s) => same(s) && dissents(s.verdict)), ctx));
  }
  return { done, placedNotes: notes };
}

// The verdict as the answers have it. What the author wrote of a result they do not bear out (`note`) goes with it.
function verdictFrom({ note, blockers: typed = [], ...said }, result, done) {
  const silent = done.filter((d) => dissents(d.seat.verdict) && !typed.some((b) => b.startsWith(`${d.seat.id}:`)));
  const blockers = [...silent.map(blockerOf), ...typed].slice(0, 50);
  return { ...said, ...(note && result === said.result ? { note } : {}), result, seats: done.map((d) => d.seat), ...(blockers.length ? { blockers } : {}) };
}

// What the round's record is followed by. No next round is spoken of after the last: one run went on to eight of five.
const nextRound = (round, last) => (last ? `${round}회차가 마지막이다. 좌석을 다시 띄우지 않고 출력의 now 를 한다`
  : `같은 회차에 반박하거나 다시 묻지 않는다. blockers 를 고친 뒤([밖] 표지가 붙은 것은 고치지 않는다. 장부가 사람이 볼 것에 넣는다) round ${round + 1} 로 좌석을 다시 띄우고(이 회차는 기록했으니 같은 에이전트에 이어 물어도 됨. 그 말의 첫 줄도 좌석의 이름 그대로), 답을 받으면 다음 회차를 띄우기 전에 바로 기록한다. 사실과 다른 지적은 고치지 않고, 확인한 명령과 출력을 그 좌석의 ${round + 1}회차 지시에 준다`);

// { event, notes, facts }: the critic record with each seat's verdict, the result and the blockers taken from the answers. An
// end whose seats do not all approve is kept as a note, so the dissent is on record. `before`: the seats of the critic
// records so far, each with its `round`, and `now` when it belongs to this pass of the stage. `marks`: the verdicts of
// this pass, { t, by, round }. `there`: the agents on record when this loop began, null in a run that did not keep
// them. `nameOf`: what a seat's agent of a round is to be called. `isLast`: whether a round is the last one allowed. `refuse` throws; for seats without an agent it is
// given them (`open`) and the agents to choose from (`free`).
export function settleCritic(event, { before, marks, since, there, env, refuse, nameOf, isLast = () => false }) {
  if (!READER) refuse("ralph-qa 의 seat-answers.mjs 가 이 스킬 옆에 없어 critic 좌석의 답을 읽지 못한다. 플러그인을 다시 설치한다");
  // A record without a round is of the latest one: an end often repeats the verdict the note before it gave.
  const round = event.round ?? Math.max(1, ...before.filter((s) => s.now).map((s) => s.round ?? 1));
  const agents = agentsOf(env);
  const ctx = { env, refuse, nameOf, round, marks, agents, known: overtake(passAgents(agents, { since, there, env }), env) };
  const { done, placedNotes } = settleSeats(event.verdict.seats, before, ctx);
  const result = resultOf(done.map((d) => d.seat), event.verdict.result);
  const next = result === "APPROVE" && unwritten(event.verdict.seats, [...before, ...done.map((d) => d.seat)], ctx).find((k) => k.round > round);
  if (next) refuse(`${dissentOf(next)}가 아직 장부에 없어 ${round}회차의 승인으로 끝나지 않는다\n${GO_ON}, 그 답들로 round ${next.round} 를 기록함`);
  const early = event.status === "done" && result !== "APPROVE";
  const notes = [...placedNotes, ...done.map((d) => d.note),
    early && `build 의 done 은 적지 않고 ${round}회차 판정만 note 로 적었다`,
    result === "ITERATE" && nextRound(round, isLast(round))].filter(Boolean);
  const summary = result === event.verdict.result ? {} : { summary: `critic 좌석 ${round}회차 ${result}(좌석의 답에서 읽음)` };
  return { event: { ...event, round, ...summary, status: early ? "note" : event.status, verdict: verdictFrom(event.verdict, result, done) }, notes, facts: pointFacts(done) };
}
