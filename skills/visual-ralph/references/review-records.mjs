/**
 * review-records: the verdict lines of the reviewers a front-qa session started, read from the record the runtime keeps
 * of each sub-agent, so the report quotes them instead of the model's memory of them.
 *
 *   Claude Code  <config>/projects/<project>/<session>/subagents/agent-<id>.jsonl and its .meta.json (CLAUDE_CODE_SESSION_ID)
 *   Codex        $CODEX_HOME/sessions/<y>/<m>/<d>/rollout-*.jsonl whose parent thread is CODEX_THREAD_ID
 *
 *   readReviews({ codex, since, env, planned })  { rounds, architect, critic, own, unseen, after, lines, stories }, or null when nothing can be read:
 *     the plan's last verdict line of each reviewer, the rounds that ended with a Critic's verdict, and the verdicts
 *     after the plan as { label, line, silent, at, watch }. A reviewer of the code that never gave a verdict line is there too, with
 *     line null, and silent when it left no answer at all. `watch`: what its answer lets pass but wants looked after. `since` (ms) leaves out an earlier run of the same session.
 *     With `planned: false` nobody since then reviewed a plan (OMC's ralph starts after it), so everyone is in `after`.
 *     `own`: the plan was reviewed by Codex's own procedure (ralph-qa's codex-plan.md, which names its seats), whose consent is both
 *     reviewers'. `unseen`: there, no round has the approval of both, so what the Critic approved the Architect did not.
 *     `critics`: how many Critics approved the code, each a sub-agent of its own.
 *     `stories`: the stories an Architect approved one by one for OMC's Stop hook; that is no verdict on the whole code.
 *   ralphCalled({ since, env })  whether the session called OMC's ralph since then (Claude Code), or null when its record cannot be read
 */
import { closeSync, openSync, readdirSync, readFileSync, readSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const VERDICT = /^[\s>*_#`[-]*(?:[A-Z]+\s+)?VERDICT\b[\s*_`]*:/;
// How OMC's Architect ends a review since 5.30: CLEAR, WATCH or BLOCK. A run asked it for APPROVE, BLOCK or ITERATE there, and
// the report said of its APPROVE that it had given no verdict. A line that names several is its instructions, not an answer.
const STATUS = /^[\s>*_#`[-]*architectStatus[\s*_`]*:[\s*_`]*(?:CLEAR|WATCH|BLOCK|APPROVED?|ITERATE|REJECT(?:ED)?|REVISE)\b(?![\s`]*\|)/;
const HELD_BACK = /architectStatus[\s*_`]*:[\s*_`]*(?:ITERATE|REJECT|REVISE)/;
const BARE = /^[\s>#-]*[*_`[]*(?:APPROVED?|OKAY|ITERATE|REJECT(?:ED)?|REVISE|BLOCK)\b[\]*_`]*\s*(?:$|[-:.])/;
// An approval on a line of its own. As an item of a list it may be of one criterion.
const GRANT = /^[\s>#]*[*_`[]*APPROVED?\b[\]*_`]*\s*(?:$|[-:.])/;
// A Korean answer may give the word after "판정:". Such a line also opens a sentence ("판정: `APPROVE` 아님", "판정: **APPROVE** (조건부: ...)"),
// so it approves only with nothing after the word, and holds back with a word that does not approve.
const KOREAN = "(?:VERDICT\\s+|최종\\s*)?판정[\\s*_`]*:[\\s*_`]*";
const KO_GRANT = new RegExp(`^[\\s>#]*[*_\`[]*${KOREAN}APPROVED?[\\s*_\`.\\]]*(?:\\(blocker (?:0건?|없음)\\)[\\s*_\`.]*)?$`);
const KO_DENY = new RegExp(`^[\\s>*_#\`[-]*${KOREAN}(?:ITERATE|REJECT(?:ED)?|REVISE|BLOCK(?:ED)?|NOT\\s+APPROVED?)\\b(?![\\s*_\`]*(?:[|/\\d]|없|가? ?아[니님]))`);
const WATCH = /architectStatus[\s*_`]*:[\s*_`]*WATCH\b/, LATER = /^[\s>*_#`\d.)-]*남길 것[\s*_`]*:[\s*_`]*/;
// What a seat that reviews is called. A role that says nothing about the work leaves it to the seat's name.
const REVIEWER = /review|critic|architect|verif|검토|검증/i, ANY_ROLE = /^(?:general-purpose|claude|default)?$/;
// What OMC's Stop hook has an Architect say of one story. OMC reads it and marks that story itself.
const STORY_TAG = /<ralph-approved\b[^>]*\bstory-id="([^"]+)"[^>]*>\s*VERIFIED_COMPLETE/g;
const DAYS = 3;
const HEAD_BYTES = 1024 * 1024;

const word = (line) => String(line ?? "").replace(/^.*?(?:VERDICT|architectStatus)[\s*_`]*:/, "");
// OMC's Architect: WATCH is "proceed, but the listed concerns must be tracked", BLOCK stops. By itself WATCH approves nothing;
// beside an approval it takes nothing from it, and its concerns go into the report (watchOf).
export const approved = (line) => KO_GRANT.test(line ?? "") || /^[\s*_`[]*(?:APPROVED?|OKAY|CLEAR)\b/.test(word(line));
export const blocked = (line) => /^[\s*_`[]*BLOCK\b/.test(word(line)) || (KO_DENY.test(line ?? "") && /:[\s*_`]*BLOCK/.test(line));

// A line inside a code fence is quoted text.
const linesOf = (text) => String(text).replace(/^ {0,3}(`{3,}|~{3,})[^]*?^ {0,3}\1[^\n]*$/gm, "").split(/\r?\n/);

// The last verdict line of an answer, word for word. The Korean line counts when there is no VERDICT line: one that holds
// back goes before an approval in another form, one that approves takes nothing from a bare word that does not.
export function verdictOf(text) {
  const lines = linesOf(text), last = (...res) => lines.filter((l) => res.some((re) => re.test(l))).pop();
  const status = last(STATUS), bare = last(BARE), korean = last(KO_GRANT, KO_DENY);
  const holds = HELD_BACK.test(status ?? ""), other = GRANT.test(bare ?? "") && !holds ? bare : status ?? bare;
  const kept = !korean || (approved(korean) && (holds || approved(other) || (bare && !approved(bare)))) ? other : korean;
  return (blocked(status) ? status : last(VERDICT) ?? kept)?.trim() ?? null;
}

// What an answer lets pass but wants looked after: its WATCH line, and the lines it was asked to start with "남길 것:".
export function watchOf(text) {
  const lines = linesOf(text), status = lines.filter((l) => STATUS.test(l)).pop() ?? "";
  return (WATCH.test(status) ? [status.trim()] : []).concat(lines.filter((l) => LATER.test(l)).map((l) => l.replace(LATER, "").trim()).filter((l) => !/^(?:없음[.\s]*)?$/.test(l)));
}

/** The same as lines of a report. `last`: the last of `after`. */
export const watchLines = (last) => (last?.watch ?? []).map((w) => `검토자가 지켜볼 것으로 남김(${last.label}): ${w}`);

const listDir = (dir) => { try { return readdirSync(dir); } catch { return []; } };
const parsed = (line) => { try { return JSON.parse(line) || {}; } catch { return {}; } };
const rows = (file) => { try { return readFileSync(file, "utf8").split("\n").filter(Boolean).map(parsed); } catch { return []; } };
const time = (row) => Date.parse(row?.timestamp) || 0;

// A reviewer that was asked again has several answers: each with a verdict line is one entry.
function answersOf(seat, start, finals) {
  let from = start;
  return finals.map(({ at, text }) => {
    const one = { ...seat, start: from, at, line: verdictOf(text), watch: watchOf(text) };
    from = at;
    return one;
  }).filter((x) => x.line);
}

// A seat, its answers with a verdict line, and `held`: how it ended when it gave none (held back, cut off or still at work).
function seatOf(seat, all, finals) {
  const start = time(all[0]), answers = answersOf(seat, start, finals), last = finals[finals.length - 1];
  const at = last ? last.at : all.reduce((max, r) => Math.max(max, time(r)), start);
  const stories = finals.flatMap(({ text }) => [...text.matchAll(STORY_TAG)].map((m) => m[1]));
  return { ...seat, start, answers, stories, held: answers.length || stories.length ? null : { ...seat, start, at, line: null, silent: !last } };
}

const textOf = (content) => (typeof content === "string" ? content : (content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n"));

// Each block of a message is a row of its own with the message's id. A message without a tool call ends a turn.
function claudeSeat(file) {
  const all = rows(file), meta = rows(file.replace(/\.jsonl$/, ".meta.json"))[0] || {}, turns = new Map();
  for (const r of all.filter((x) => x.type === "assistant" && x.message)) {
    const t = turns.get(r.message.id) || { text: "", tool: false };
    t.text += textOf(r.message.content);
    t.tool = t.tool || (Array.isArray(r.message.content) && r.message.content.some((c) => c.type === "tool_use"));
    turns.set(r.message.id, Object.assign(t, { at: time(r) }));
  }
  const role = String(meta.agentType || "").split(":").pop();
  const seat = { role, label: `${meta.description || "이름 없음"}(${role || "종류 모름"})`, round: null };
  return seatOf(seat, all, [...turns.values()].filter((t) => !t.tool && t.text.trim()));
}

function claudeSeats(env) {
  const id = env.CLAUDE_CODE_SESSION_ID;
  if (!/^[\w-]{4,100}$/.test(id || "")) return [];
  const root = join(env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects");
  const dirs = listDir(root).map((p) => join(root, p, id, "subagents"));
  return dirs.flatMap((d) => listDir(d).filter((n) => /^agent-.*\.jsonl$/.test(n)).map((n) => claudeSeat(join(d, n))));
}

function firstRow(file) {
  let fd;
  try {
    fd = openSync(file, "r");
    const buf = Buffer.alloc(HEAD_BYTES);
    return parsed(buf.slice(0, readSync(fd, buf, 0, HEAD_BYTES, 0)).toString("utf8").split("\n")[0]).payload || {};
  } catch {
    return {};
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function codexSeat(file, head) {
  const all = rows(file), spawned = head.source?.subagent?.thread_spawn || {};
  const label = String(head.agent_path || spawned.agent_path || "검토").replace(/^\/root\//, "");
  const plan = /^plan_(architect|critic)_r(\d+)/.exec(label);
  const seat = { role: plan?.[1] || head.agent_role || spawned.agent_role || "", label, round: plan ? Number(plan[2]) : null };
  const finals = all.filter((r) => r.payload?.type === "task_complete" && r.payload.last_agent_message).map((r) => ({ at: time(r), text: r.payload.last_agent_message }));
  return seatOf(seat, all, finals);
}

function codexSeats(env) {
  const id = env.CODEX_THREAD_ID;
  if (!id) return [];
  const root = join(env.CODEX_HOME || join(homedir(), ".codex"), "sessions");
  const dated = (dir) => listDir(dir).filter((n) => /^\d+$/.test(n)).sort().reverse();
  const days = dated(root).flatMap((y) => dated(join(root, y)).flatMap((m) => dated(join(root, y, m)).map((d) => join(root, y, m, d)))).slice(0, DAYS);
  return days.flatMap((d) => listDir(d).filter((n) => /^rollout-.*\.jsonl$/.test(n)).map((n) => join(d, n))).flatMap((file) => {
    const head = firstRow(file);
    return (head.parent_thread_id || head.source?.subagent?.thread_spawn?.parent_thread_id) === id ? [codexSeat(file, head)] : [];
  });
}

const workStart = (seats) => Math.min(...seats.filter((s) => s.role === "executor").map((s) => s.start));

// When the plan's last Critic answered. Codex's own plan procedure names its reviewers. Else the work starts with the first
// executor; without one, the Critic of the last Architect's round is the first to answer after that Architect was asked.
function planEnd(seats, answers) {
  const of = (role, until = Infinity) => answers.filter((a) => a.role === role && a.at < until);
  const named = answers.filter((a) => a.round && a.role === "critic").pop();
  if (named) return named.at;
  const work = workStart(seats);
  const before = of("critic", work).pop();
  if (Number.isFinite(work) && before) return before.at;
  const architect = of("architect").pop();
  return architect ? of("critic").find((a) => a.at >= architect.start)?.at ?? null : null;
}

function roundsOf(plan) {
  const critics = plan.filter((a) => a.role === "critic");
  if (!critics.every((a) => a.round)) return critics.length;
  return new Set(critics.map((a) => a.round).filter((n) => plan.some((a) => a.role === "architect" && a.round === n))).size;
}

// The reviewers of the code that gave no verdict line. They were started after the plan's review: after the first Critic
// Codex's plan procedure names (a later one may come after the work), else after the plan's end and the first executor.
function heldOf(seats, answers, end) {
  const named = answers.find((a) => a.round && a.role === "critic"), work = workStart(seats);
  const from = end === null ? 0 : named ? named.at : Math.max(end, Number.isFinite(work) ? work : end);
  const reviews = ({ role, label }) => REVIEWER.test(ANY_ROLE.test(role) ? label : role);
  return seats.filter((s) => s.held && s.round === null && s.start >= from && reviews(s)).map((s) => s.held);
}

export function readReviews({ codex, since = 0, env, planned = true }) {
  const seats = (codex ? codexSeats(env) : claudeSeats(env)).filter((s) => s.start >= since);
  const answers = seats.flatMap((s) => s.answers).sort((a, b) => a.at - b.at);
  const end = planned ? planEnd(seats, answers) : since - 1;
  if (end === null) return null;
  // Architect and Critic may be asked at once, so the Architect of the last round can answer after the Critic.
  const inPlan = (a) => planned && (a.round !== null || (a.role === "architect" && a.start <= end) || (a.role === "critic" && a.at <= end));
  const plan = answers.filter(inPlan);
  const last = (role, seats = plan) => seats.filter((a) => a.role === role).pop()?.line ?? null, own = plan.filter((a) => a.round !== null);
  const both = (n) => ["architect", "critic"].every((role) => approved(last(role, own.filter((a) => a.round === n))));
  return { rounds: roundsOf(plan), architect: last("architect"), critic: last("critic"), own: own.length > 0, unseen: own.length > 0 && !own.some((a) => both(a.round)),
    after: answers.filter((a) => !plan.includes(a) && a.role !== "executor").concat(heldOf(seats, answers, planned ? end : null)).sort((a, b) => a.at - b.at)
      .map(({ label, line, at, silent = false, watch = [] }) => ({ label, line, at, silent, watch })),
    critics: seats.filter((s) => s.role === "critic" && approved(s.answers.filter((a) => !plan.includes(a)).pop()?.line)).length,
    lines: answers.map(({ role, line }) => ({ role, line })), stories: seats.flatMap((s) => s.stories) };
}

const callsRalph = (c) => c.type === "tool_use" && c.name === "Skill" && /^(?:[\w-]+:)?ralph$/.test(c.input?.skill ?? "");
export function ralphCalled({ since, env }) {
  const id = env.CLAUDE_CODE_SESSION_ID;
  if (!/^[\w-]{4,100}$/.test(id || "")) return null;
  const root = join(env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects");
  const said = listDir(root).flatMap((p) => rows(join(root, p, `${id}.jsonl`)));
  return said.length ? said.some((r) => time(r) >= since && Array.isArray(r.message?.content) && r.message.content.some(callsRalph)) : null;
}
