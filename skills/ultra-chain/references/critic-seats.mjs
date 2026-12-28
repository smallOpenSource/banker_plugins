// critic-seats: the verdicts of one round of ultra-chain's critic seats (stage 5), out of the answers the seats' own
// sub-agents gave and not out of the JSON the author typed. A run once asked a seat that had said ITERATE again within
// the round, got an APPROVE, and only that reached the ledger. The reading is ralph-qa's (seat-answers.mjs), by the same
// rule: the first answer of a round that does not approve is the seat's verdict of that round, and only the next round
// changes it. A run that keeps no record of its sub-agents names a file that holds the whole answer.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

// ralph-qa's folder beside this skill: its plain name in a plugin, `banker-` before it in an npm install for Codex.
const READER = ["ralph-qa", "banker-ralph-qa"].map((name) => new URL(`../../${name}/references/seat-answers.mjs`, import.meta.url)).find((u) => existsSync(u));
const { agentsOf, bare, findAnswer, unrecorded } = READER ? await import(READER.href) : {};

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
// The one seat an agent's task name (Codex) or first prompt line (Claude Code) names, as `critic#<i>`, `critic_<i>` or
// `critic<i>`; null when it names none or several.
function seatNamed(agent) {
  const ids = new Set([...firstLine(agent).matchAll(/(?<![a-z])critic[#_ -]?([1-9]\d?)(?!\d)/gi)].map((m) => `critic#${m[1]}`));
  return ids.size === 1 ? [...ids][0] : null;
}
const listed = (agents) => agents.filter((a) => !a.given.size).slice(0, 20).map((a) => `${a.ref}(${firstLine(a).replace(/\s+/g, " ").slice(0, 60)})`).join(", ");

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
function answerOf(seat, refs, used, { env, refuse }) {
  const tried = refs.map((ref) => {
    const found = findAnswer(ref, AS_SEAT, env, used);
    return { ref, found, why: flaw(found) };
  });
  const good = tried.filter((t) => !t.why);
  const bad = tried.find((t) => t.found?.unfinished) ?? tried[0];
  if (!good.length) refuse(`${seat.id}: ${bad.why}(${bad.ref.slice(0, 120)}). 끝내 답이 없는 좌석은 verdict 를 ERROR 로, result 를 INCONCLUSIVE 로 적는다`);
  const { ref, found } = good.find((t) => dissents(t.found.verdicts[0])) ?? good[0];
  return { agent: ref, verdict: found.verdicts[0], text: found.text, again: new Set(good.map((t) => t.found.key)).size > 1 || found.passed > 0,
    seen: found.saved ? undefined : [...new Set(good.flatMap((t) => [t.found.key, t.found.seen]))].filter(Boolean).join(" "), sha: sha256(found.text) };
}

// A session that has its sub-agents on record takes no answer from a file or from the author's word.
function refsOf(seat, { agents, recent, since, env, refuse }) {
  const own = seat.agent && !unrecorded(seat.agent, env) ? [seat.agent] : [];
  const refs = [...new Set([...own, ...recent.filter((a) => madeAt(a.ref) >= since && seatNamed(a) === seat.id).map((a) => a.ref)])];
  if (refs.length) return refs;
  if (agents.length) refuse(`${seat.id} 의 하위 에이전트를 기록에서 찾지 못했다. 손으로 적은 판정이나 파일로 준 답은 받지 않는다. 다음 가운데 그 좌석이 있으면 verdict.seats 의 그 좌석에 "agent": "<id>" 를 더한다: ${listed(agents)}. 없으면 좌석을 띄워 답을 받는다`);
  if (!seat.agent) refuse(`${seat.id}: 하위 에이전트의 기록이 없는 실행이다. 좌석이 낸 답 전문을 파일 도구로 글자 그대로 저장하고 verdict.seats 의 그 좌석에 "agent": "<파일의 절대 경로>" 를 더한다`);
  return [resolve(seat.agent)];
}

// An answer saved as a file stands for one seat in one round, and the verdict line alone does not stand for two.
function savedOnce(now, id, others, refuse) {
  if (now.seen !== undefined) return;
  const twin = others.find((s) => s.sha && !s.seen && (s.agent === now.agent || (s.sha === now.sha && bare(now.text))));
  if (twin) refuse(`${id} 의 답 파일이 ${twin.id} 의 답으로 적은 것과 같다. 좌석과 회차마다 답 전문(근거와 판정 줄)을 다른 파일로 저장한다`);
}

// The seat as the ledger keeps it, with the answer's text beside it for blockers.
function settleSeat(seat, others, held, ctx) {
  const { agent, seen, sha, ...typed } = seat;
  if (seat.verdict === "ERROR" && !agent) return { seat: typed };
  const used = new Set(others.flatMap((s) => (s.seen ?? "").split(" ")).filter(Boolean));
  const now = answerOf(seat, refsOf(seat, ctx), used, ctx);
  savedOnce(now, seat.id, others, ctx.refuse);
  if (held && !dissents(now.verdict)) ctx.refuse(`${seat.id} 의 ${ctx.round}회차 판정은 ${held.verdict} 로 이미 남아 있고 같은 회차에서 바뀌지 않는다. 고친 뒤 새로 받은 답이면 round 를 다음 번호로 적는다`);
  const { text, again, ...facts } = now;
  return { seat: { ...typed, ...facts }, text, note: again || now.verdict !== seat.verdict ? `${seat.id} 의 ${ctx.round}회차 판정은 답에서 읽은 ${now.verdict} 다${again ? "(같은 회차에 낸 답이 여럿이면 처음 반대한 답을 쓴다)" : ""}` : null };
}

const resultOf = (seats, given) => (seats.some((s) => dissents(s.verdict)) ? "ITERATE" : seats.every((s) => s.verdict === "APPROVE") ? "APPROVE" : given);
const blockerOf = ({ seat, text }) => `${seat.id}: ${text.replace(/^VERDICT: .*$/gm, "").trim().slice(0, 900) || "답에 까닭이 없음"}`;

// Every seat of the round, one after the other: an answer one seat has used is not another's.
function settleSeats(seats, before, ctx) {
  const done = [];
  for (const seat of seats) {
    const same = (s) => s.now && s.round === ctx.round && s.id === seat.id;
    const others = [...before.filter((s) => !same(s)), ...done.map((d) => d.seat)];
    done.push(settleSeat(seat, others, before.find((s) => same(s) && dissents(s.verdict)), ctx));
  }
  return done;
}

// The verdict as the answers have it. What the author wrote of a result they do not bear out (`note`) goes with it.
function verdictFrom({ note, blockers: typed = [], ...said }, result, done) {
  const silent = done.filter((d) => dissents(d.seat.verdict) && !typed.some((b) => b.startsWith(`${d.seat.id}:`)));
  const blockers = [...silent.map(blockerOf), ...typed].slice(0, 50);
  return { ...said, ...(note && result === said.result ? { note } : {}), result, seats: done.map((d) => d.seat), ...(blockers.length ? { blockers } : {}) };
}

// { event, notes }: the critic record with each seat's verdict, the result and the blockers taken from the answers. An
// end whose seats do not all approve is kept as a note, so the dissent is on record. `before`: the seats of the critic
// records so far, each with its `round`, and `now` when it belongs to this pass of the stage. `there`: the agents on
// record when this loop began, null in a run that did not keep them. `refuse` throws.
export function settleCritic(event, { before, since, there, env, refuse }) {
  if (!READER) refuse("ralph-qa 의 seat-answers.mjs 가 이 스킬 옆에 없어 critic 좌석의 답을 읽지 못한다. 플러그인을 다시 설치한다");
  // A record without a round is of the latest one: an end often repeats the verdict the note before it gave.
  const round = event.round ?? Math.max(1, ...before.filter((s) => s.now).map((s) => s.round ?? 1));
  const done = settleSeats(event.verdict.seats, before, { env, refuse, round, since, agents: agentsOf(env), recent: agentsSince(since, there, env) });
  const result = resultOf(done.map((d) => d.seat), event.verdict.result);
  const early = event.status === "done" && result !== "APPROVE";
  const notes = [...done.map((d) => d.note),
    early && `build 의 done 은 적지 않고 ${round}회차 판정만 note 로 적었다`,
    result === "ITERATE" && `같은 회차에 반박하거나 다시 묻지 않는다. blockers 를 고친 뒤 round ${round + 1} 로 좌석을 다시 띄운다`].filter(Boolean);
  const summary = result === event.verdict.result ? {} : { summary: `critic 좌석 ${round}회차 ${result}(좌석의 답에서 읽음)` };
  return { event: { ...event, round, ...summary, status: early ? "note" : event.status, verdict: verdictFrom(event.verdict, result, done) }, notes };
}
