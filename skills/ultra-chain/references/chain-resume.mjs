// Where a stage goes on once the skill it calls has been called. One run was told five times to call ultra-interview, which
// it had called and which was waiting for a table of lfm to be put right: it ended with the chain neither done nor stopped.
// The calls come from the session's own record, how far a skill has come from the folder its script made. Pure Node.
//   Claude Code  <config>/projects/<project>/<session>.jsonl, or the `transcript_path` a hook is given
//   Codex        $CODEX_HOME/sessions/<y>/<m>/<d>/rollout-*-<thread>.jsonl
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { slashed } from "./chain-build.mjs";
import { treeState } from "./chain-early.mjs";
import { approved, readReviews } from "./review-records.mjs";

const DAYS = 3;
const ID = /^[\w-]{4,100}$/;
// The rows worth reading, by their kind: every call and what came back, the user's words, what the runtime listed. Never by a
// name a check below looks for: codex-plan.md was missing from such a list, and a plan under way was begun again.
const TOLD = /"tool_use"|"tool_result"|_call"|_output"|"type":"user"|"role":"user"|queued_command|skill_listing|deferred_tools_delta|agent_listing_delta/;
// The script that begins each skill, and the path it prints on a line of its own.
const BEGINS = { "codex-plan": /codex-plan\.md/, "ultra-interview": /interview\.mjs["']?\s+new\b/, lfm: /lfm-report\.mjs["']?\s+new\b/, "ralph-qa": /seat-run\.mjs["']?\s+init\b/ };
const SEATS = /seat-run\.mjs["']?\s+(?:init|prepare|verdicts|report)\b/;
const ITEMS = /^(?:\w+=)?["']?(\S.*[\\/]banker-interview-\w+[\\/]items\.json)["']?\s*$/gm;
// A run of a script that fell over, a page that could not be reached, and what the runtime itself puts in the user's place.
const BROKE = /^오류: (?!.*올바른 JSON 이 아님)|Cannot find module|SyntaxError:|EACCES|EPERM|EROFS|ENOSPC/m;
const SPOKE = /\[(?:다음 할 일|다음 차례|지금 할 일|넘길 글|보낼 글)\]|고칠 것 \d+[건개]|항목은 모두 맞고/;
const SCRIPTS = /(?:interview|research-report|lfm-report)\.mjs["']?\s+(?:new|ask|final|check|clean|offline)\b/;
const CUT_OFF = /curl: \(\d+\)|\[받지 못함\]|ENOTFOUND|EAI_AGAIN|ECONN\w+|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH/;
// A sub-agent that was not started. A tool that is not there or not allowed is a cause to stop; a kind that is not there is not.
// Codex answers a start with the name it gave, and anything else is why there was none.
const NOT_STARTED = { true: /^(?![^]*"(?:task_name|agent_id)")/, false: /^\s*<tool_use_error>/ };
const NO_TOOL = /No such tool available|Permission to use|unsupported call|denied by|(?:sub-?agents?|multi.agent|spawn_agent)[^.\n]{0,40}(?:disabled|not enabled|not available)/i;
const WENT_WRONG = /^\s*(?:<tool_use_error>|오류:|Error\b|E[A-Z]{4,}\b|\w+Error:)|"error": ?"|"ok": ?false|^(?:Exit code|Process exited with code) [1-9]/m;
// What this chain calls of itself, and the scripts whose run is a step of the work.
const OWN_CALLS = /chain-(?:ledger|final|stop)\.mjs/, STEPS = /(?:seat-run|gate-evidence|ralph-state|chain-plan|capture|interview|research-report|lfm-report)\.mjs/;
const INSERTED = /^\s*(?:$|<(?!command-)[a-z][\w-]*>|# AGENTS\.md)/i;
const FOLDER = /^(?:\w+=)?["']?(\S.*[\\/]banker-lfm-\w+)["']?\s*$/gm;
const FETCH = /(?:lfm|research)-report\.mjs["']?\s+fetch\b/;

const listDir = (dir) => { try { return readdirSync(dir); } catch { return []; } };
const parsed = (text) => { try { return JSON.parse(text) || {}; } catch { return {}; } };
const readJson = (file) => { try { return parsed(readFileSync(file, "utf8").replace(/^\uFEFF/, "")); } catch { return {}; } };
const changedAt = (file) => { try { return statSync(file).mtimeMs; } catch { return 0; } };
const textOf = (v) => (typeof v === "string" ? v : Array.isArray(v) ? v.map((c) => (typeof c?.text === "string" ? c.text : "")).join("\n") : "");

function codexRecords({ CODEX_THREAD_ID: id, CODEX_HOME }) {
  const dated = (dir) => listDir(dir).filter((n) => /^\d+$/.test(n)).sort().reverse().map((n) => join(dir, n));
  const days = dated(join(CODEX_HOME || join(homedir(), ".codex"), "sessions")).flatMap(dated).flatMap(dated).slice(0, DAYS);
  return ID.test(id ?? "") ? days.flatMap((d) => listDir(d).filter((n) => n.endsWith(`-${id}.jsonl`)).map((n) => join(d, n))) : [];
}
function claudeRecords({ CLAUDE_CODE_SESSION_ID: id, CLAUDE_CONFIG_DIR }) {
  const root = join(CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects");
  return ID.test(id ?? "") ? listDir(root).map((p) => join(root, p, `${id}.jsonl`)).filter(existsSync).slice(0, 1) : [];
}

/** The record files of this session, none when there is none. */
export const sessionFiles = (codex, env) => (codex ? codexRecords(env) : claudeRecords(env));

// The calls of one row and what came back: { calls: [{ id, skill, text }], outs: [{ id, text }], search }
function claudeRow(row) {
  const parts = !row.isSidechain && Array.isArray(row.message?.content) ? row.message.content : [];
  const outs = parts.filter((c) => c.type === "tool_result");
  return { calls: parts.filter((c) => c.type === "tool_use").map((c) => ({ id: c.id, skill: c.name === "Skill" ? String(c.input?.skill ?? "") : "", text: String(c.input?.command ?? c.input?.file_path ?? c.input?.description ?? ""), agent: /^(?:Agent|Task)$/.test(c.name), web: /^Web(?:Search|Fetch)$/.test(c.name), kind: String(c.input?.subagent_type ?? ""), prompt: c.input?.prompt })),
    outs: outs.map((c) => ({ id: c.tool_use_id, text: textOf(c.content), error: c.is_error === true })),
    search: parts.some((c) => c.name === "WebSearch") || outs.some((c) => Array.isArray(c.content) && c.content.some((r) => r?.tool_name === "WebSearch"))
      || (row.attachment?.type === "deferred_tools_delta" && (row.attachment.addedNames ?? []).includes("WebSearch")) };
}
// Whether the row is the user's own word: typed, sent while a turn ran, or a tool call turned down.
function claudeSaid({ isSidechain, isMeta, isCompactSummary, type, attachment, message }) {
  if (isSidechain || isMeta || isCompactSummary) return false;
  if (attachment?.type === "queued_command") return attachment.commandMode !== "task-notification";
  if (type !== "user") return false;
  const results = Array.isArray(message?.content) ? message.content.filter((c) => c.type === "tool_result") : [];
  return results.length ? results.some((c) => /^The user doesn't want to/.test(textOf(c.content))) : !INSERTED.test(textOf(message?.content));
}
const codexSaid = ({ payload: p = {} }) => p.type === "message" && p.role === "user" && [p.content].flat().some((c) => !INSERTED.test(textOf([c])));
function codexRow({ payload: p = {} }) {
  const sent = [p.arguments, p.input].filter((x) => typeof x === "string").map((text) => ({ id: p.call_id, skill: "", text: text.replace(/\\(["\\])/g, "$1") }));
  const out = p.output === undefined ? [] : [{ id: p.call_id, text: typeof p.output === "string" ? parsed(p.output).output ?? p.output : textOf(p.output) }];
  if (p.name === "spawn_agent") sent.push({ id: p.call_id, skill: "", text: "", agent: true, kind: String(parsed(p.arguments).task_name ?? "") });
  return { calls: sent, outs: out, search: p.type === "web_search_call" };
}

// The rows that can tell something, or null when there is no record or it cannot be read.
function rowsOf(files) {
  try {
    return files.length ? files.flatMap((f) => readFileSync(f, "utf8").split("\n").filter((l) => TOLD.test(l)).map(parsed)) : null;
  } catch {
    return null;
  }
}

const lastMatch = (texts, re) => texts.flatMap((t) => [...t.matchAll(re)].map((m) => m[1].replace(/\\\\/g, "\\"))).at(-1) ?? null;

/**
 * What this session has called since `since` (ms), or null when its record cannot be read: { called(name), items, lfm, search,
 * next }. `items`: the item file of the last interview, `lfm`: the folder of the last lfm, `search`: a search tool is known to
 * be there, `next`: the commands ralph-qa's script gave with its last output, `reported`: that was its report, `said`: the user
 * said something, `broke`: a script of the interview or the research fell over the last time, `cutOff`: a page could not be reached,
 * `noWeb`: a script put down that the web is shut, `web`: a search or a page of the web did come back, `whole`: the record goes back to `since`,
 * `started`: the sub-agents that did start, as { name, prompt }, `noAgents`: the error of the last try when the tool is not there or not
 * allowed, `kinds`: the kinds of sub-agent the runtime listed, or null, `startedAfter(name)`: one was started after the skill was first
 * called, `failed(name)`: the skill's own call came back as an error, `tripped`: so did the last call of all, `steps`: how many skills, sub-agents and scripts of the work,
 * `agentSince(at)`: a sub-agent was started after `at` (ms), `ran(re)`: a command, a file written or the name of a sub-agent
 * matches, `lastCall(re)`: the place of the last command or skill that matches, or -1, `wrongAt(place)`: it came back as an error,
 * `failedAt(names)`: `tripped`, and that last call has one of the names in it, `gates`: a gate was run, `skills`: the names the runtime listed, or null, `ralphEnd`: endOfRalph.
 */
export function readHand(since, { file, codex = false, env = process.env } = {}) {
  const rows = rowsOf(file && existsSync(file) ? [file] : sessionFiles(codex, env));
  if (!rows) return null;
  const read = rows.map((row) => ({ at: Date.parse(row.timestamp) || 0, said: codex ? codexSaid(row) : claudeSaid(row), ...(codex ? codexRow(row) : claudeRow(row)) })), mine = read.filter((r) => r.at >= since);
  const [calls, outs] = [mine.flatMap((r) => r.calls.map((c) => ({ ...c, at: r.at }))), mine.flatMap((r) => r.outs)];
  const saidBy = (re) => { const ids = new Set(calls.filter((c) => re.test(c.text)).map((c) => c.id)); return outs.filter((o) => ids.has(o.id)).map((o) => o.text); };
  const callsIt = (name) => (c) => c.skill.replace(/^.*:/, "").replace(/^banker-/, "") === name || BEGINS[name]?.test(c.text)
    || (codex && new RegExp(`[\\\\/](?:banker-)?${name}[\\\\/]SKILL\\.md`).test(c.text));
  const called = (name) => calls.some(callsIt(name));
  const web = (codex && mine.some((r) => r.search)) || saidBy(FETCH).some((t) => /^\[받음\] /m.test(t)) || calls.some((c) => c.web && outs.some((o) => o.id === c.id && !o.error));
  const ran = saidBy(SCRIPTS), last = ran.at(-1) ?? "", listed = rows.filter((r) => r.attachment?.type === "skill_listing").flatMap((r) => r.attachment.names ?? []);
  return { called, said: mine.some((r) => r.said), broke: BROKE.test(last) && !SPOKE.test(last), cutOff: outs.some((o) => CUT_OFF.test(o.text)), noWeb: ran.some((t) => /웹 조사 불가: \S/.test(t)), web,
    whole: read.some((r) => r.at > 0 && r.at <= since), agentSince: (at) => calls.some((c) => c.agent && c.at > at), ran: (re) => calls.some((c) => re.test(c.text)), gates: calls.some((c) => /gate-evidence\.mjs["']?\s+(?:init|run)\b/.test(c.text)),
    skills: listed.length ? listed : null, items: lastMatch(saidBy(BEGINS["ultra-interview"]), ITEMS), lfm: lastMatch(saidBy(BEGINS.lfm), FOLDER), search: read.some((r) => r.search), ralphEnd: endOfRalph(calls, outs), ...lastOfSeats(calls, saidBy), ...agentsIn(calls, outs, callsIt, codex), kinds: kindsIn(rows) };
}

// The sub-agents among the calls. The place in the record says which came first: two rows may bear the same millisecond.
function agentsIn(calls, outs, callsIt, codex) {
  const back = new Map(outs.map((o) => [o.id, o])), wrong = (c, re) => Boolean(back.get(c.id)) && (back.get(c.id).error || re.test(back.get(c.id).text));
  const tries = calls.map((c, i) => ({ ...c, i })).filter((c) => c.agent), ok = tries.filter((c) => !wrong(c, NOT_STARTED[codex])), lastTry = tries.at(-1), last = calls.filter((c) => !OWN_CALLS.test(c.text) && c.text + c.skill + c.kind).at(-1);
  const error = lastTry && !ok.includes(lastTry) ? back.get(lastTry.id).text.replace(/<\/?tool_use_error>/g, "").trim() : "", after = (i) => ok.filter((c) => c.i > i);
  const prepares = calls.flatMap((c, i) => (/seat-run\.mjs["']?\s+prepare\b/.test(c.text) ? [i] : []));
  return { started: ok.map((c) => ({ name: `${c.text} ${c.kind}`, prompt: c.prompt })), launchError: error, noAgents: NO_TOOL.test(error), startedAfter: (name) => after(calls.findIndex(callsIt(name))).length > 0,
    failed: (name) => { const mine = calls.filter((c) => c.skill && callsIt(name)(c)); return mine.length > 0 && mine.every((c) => wrong(c, /^\s*<tool_use_error>/)); },
    lastCall: (re) => calls.map((c) => re.test(`${c.text} ${c.skill}`)).lastIndexOf(true), wrongAt: (i) => i >= 0 && wrong(calls[i], WENT_WRONG),
    failedAt: (names) => Boolean(last) && wrong(last, WENT_WRONG) && names.some((name) => `${last.text} ${last.skill}`.includes(name)),
    tripped: Boolean(last) && wrong(last, WENT_WRONG), steps: calls.filter((c) => c.agent || c.skill || STEPS.test(c.text)).length, seated: after(prepares.at(-1) ?? -1), prepared: prepares.length };
}
function kindsIn(rows) {
  const deltas = rows.filter((r) => r.attachment?.type === "agent_listing_delta").map((r) => r.attachment);
  return deltas.length ? [...deltas.reduce((all, { addedTypes = [], removedTypes = [] }) => { addedTypes.forEach((t) => all.add(t)); removedTypes.forEach((t) => all.delete(t)); return all; }, new Set())] : null;
}

// The `done` of the banker ralph (Codex) with no `start` after it: { at, ok: its output says complete }, or null, also when it was refused.
function endOfRalph(calls, outs) {
  const last = calls.filter((c) => /ralph-state\.mjs["']?\s+(?:start|done)\b/.test(c.text)).at(-1);
  if (!last || !/ralph-state\.mjs["']?\s+done\b/.test(last.text)) return null;
  const out = outs.filter((o) => o.id === last.id).map((o) => o.text).join("\n");
  return /"ok": ?false/.test(out) ? null : { at: last.at, ok: /"status": ?"complete"/.test(out) };
}

// How far ralph-qa's script has come. Its output may be cut or stand among others: only a whole object is read.
function lastOfSeats(calls, saidBy) {
  const ran = calls.flatMap((c) => [...c.text.matchAll(/seat-run\.mjs["']?\s+(init|prepare|verdicts|report)\b/g)].map((m) => m[1])).at(-1);
  const text = saidBy(SEATS).at(-1) ?? "", { next, seats, ok, stop, dir } = parsed((text.match(/^\{\r?\n[^]*?^\}/gm) ?? []).at(-1) ?? "");
  return { seatStep: ran, seatStop: ran === "prepare" && ok === false ? stop : null, seatFolder: typeof dir === "string" ? dir : null, reported: ran === "report", stuck: ok === false || BROKE.test(text), seats: ran === "prepare" && Array.isArray(seats) ? seats.filter((s) => typeof s?.seat === "string" && typeof s.prompt === "string") : [], next: Array.isArray(next) ? next.filter((s) => typeof s === "string" && /^node\s/.test(s)) : [] };
}

// ── lfm and ultra-interview, by what lies in their folders ───────────────────

const scriptIn = (script, name, ...args) => `\`node "${script}" ${name}${args.map((a) => (/^--/.test(a) ? ` ${a}` : ` "${a}"`)).join("")}\``;
// The names lfm-report.mjs and interview.mjs keep their state under.
const LFM_STATE = ".start.json";
const beside = (items, tail) => join(dirname(items), `${basename(items, ".json")}${tail}`);

/** An lfm that was called and has given no result yet: { why, again, brief, sent, file, dir }, or null. */
function openLfm({ lfm }) {
  if (!lfm || !existsSync(join(lfm, LFM_STATE))) return null;
  const { why, again, brief = "", sent = false, file, out } = readJson(join(lfm, LFM_STATE));
  return { dir: lfm, why, again, brief, sent, file: file ?? out ?? join(lfm, "lfm.md") };
}
const searchNote = ({ brief }, { search }) => {
  if (!/웹 검색이 한 번도 없음/.test(brief)) return "";
  return search ? ". 고칠 것에 웹 검색이 있고 검색 도구(WebSearch, Codex 는 web_search)는 이 세션에 있으니 지금 부름" : ". 고칠 것의 웹 검색은 검색 도구(WebSearch, Codex 는 web_search)가 있으면 지금 부르고, 없으면 그 사실을 한계에 적음";
};
const FAILED = (why) => `{"failed": "${why}", "opened": [{"url": "<lfm 이 실제로 연 주소>", "result": "<받은 것>"}]}`;
const unfinished = (left) => `lfm 의 검사를 마치지 못함(${left.why ?? "결과를 검사한 기록이 없음"})`;

// The ways on for an lfm still open, one for each time the chain stood still there. `given`: what to do with the text it ends
// with, `without`: what to do when it is given up as a search that could not be made.
function lfmWays(left, hand, script, { given, without }) {
  const clean = scriptIn(script, "clean", left.dir, left.file);
  if (left.sent) return [`lfm 의 검사는 지났으니 다시 부르지 않음. ${clean} 을 돌리고, ${given}`];
  const check = left.again ? `\`${left.again}\`` : scriptIn(script, "check", left.file, left.dir);
  return [left.again
    ? `lfm 은 이미 불렀으니 다시 부르지 않음. 마지막 검사가 돌려보낸 것(${left.why})을 \`${left.file}\` 에서 고치고 ${check} 를 다시 돌림. 돌려보낸 것은 실패가 아님. 몇 번 안에 끝나고, 못 고친 줄은 스크립트가 빼고 한계에 적음${searchNote(left, hand)}`
    : `lfm 은 이미 불렀으니 다시 부르지 않음. 읽은 그룹의 본문으로 \`${left.file}\` 을 쓰고 ${check} 를 돌림`,
  `lfm 을 더 고치지 않고 거기까지의 결과로 이어 감. ${clean} 을 "[넘길 글]" 이나 "[보낼 글]" 이 나올 때까지 돌리고(많아야 세 번), ${given}`,
  `lfm 을 두고 이어 감. ${without}`];
}

/** The ways on for the lfm of the research stage, or null when none is open. `file`: 01-masters.md. */
export function researchWays(hand, { lfm, file, done }) {
  const left = hand && openLfm(hand);
  if (!left) return null;
  return lfmWays(left, hand, lfm, { given: `그 글을 \`${file}\` 에 그대로 씀. 그다음 ${done}`,
    without: `\`${file}\` 을 "전문가 작업 방식 조사 못 함: ${unfinished(left)}" 한 줄과, lfm 이 실제로 연 주소마다 받은 결과 한 줄씩으로 바꿔 씀. 그다음 ${done}` });
}

// The web is shut by the words interview.mjs takes for it.
const SHUT = /^(?:웹 조사 불가: \S|웹 도구가 꺼짐)/;
const lfmDue = (hand, items) => !hand.called("lfm") && !Object(readJson(beside(items, ".flags.json")))["no-research"] && !SHUT.test(readJson(items).noWeb ?? "");
// The results of lfm are in the item file. "Not done", written with no page and no lfm called, is none.
function hasMasters(hand, items) {
  const { masters } = readJson(items);
  if (!Object.keys(Object(masters)).length) return false;
  return hand.called("lfm") || [masters].flat().some((r) => typeof r !== "object" || !("failed" in Object(r)) || [r.opened ?? []].flat().length > 0);
}

/** Nothing on record gives a cause to stop: the record reaches back to the start, no word of the user, no script that fell over. */
export const freeHand = (hand) => Boolean(hand) && hand.whole && !hand.said && !hand.broke;
/**
 * Whether the interview of an --auto run can still go on: interview.mjs sends one text back BACKS times at most and then gives
 * it with what is missing said, so nothing but these ends it early: the web out of reach and noted so, an open question with no
 * safe side (`stuck`), and what `freeHand` asks. A run called no lfm, asked three times to stop, and was let.
 */
export function interviewOpen(hand) {
  const { noWeb = "", items } = hand.items ? readJson(hand.items) : {};
  return !(hand.cutOff && SHUT.test(noWeb)) && ![items ?? []].flat().some((i) => typeof i?.stuck === "string" && i.stuck.trim());
}
const BACKS = 5; // BACK_MAX of interview.mjs
const untilText = (items, end, spec) => {
  const left = Math.max(0, BACKS - (Number(readJson(beside(items, ".told.json")).back) || 0));
  return `${end} 을 "[넘길 글]" 이 나올 때까지 돌림(${left ? `많아야 ${left}번 더 돌려보냄` : "더 돌려보내지 않음"}. 그 뒤에는 못 한 것을 드러낸 글을 냄). 그 글로 ${spec}`;
};

// The ways on for an interview whose lfm has not been called: the call, the same work by its own file, and the item file
// that says it was not done.
function dueWays(items, end, { lfm, spec, callLfm }) {
  const [doc, next] = [join(dirname(dirname(lfm)), "SKILL.md").replaceAll("\\", "/"), end.slice(1, -1).replaceAll('"', "'")];
  return [`다음 차례는 lfm 임. ${callLfm(next)}`,
    `lfm 을 아직 한 번도 부르지 않았음. 저장소 안의 작은 기능이라는 것, 사용자가 정하지 않았다는 것은 까닭이 아님. 스킬로 열리지 않으면 \`${doc}\` 를 읽고 그 절차를 함. 첫 명령: \`node "${lfm}" new "<조사할 방법>" --no-questions --next "masters 를 적고 실행함: ${next}"\``,
    `lfm 을 두고 이어 감. \`${items}\` 의 masters 에 {"failed": "lfm 을 부르지 않아 전문가 작업 방식을 조사하지 않음", "opened": []} 를 적음. 하지 않은 조사를 한 것으로 적지 않음. 남은 항목을 마저 쓴 뒤 ${untilText(items, end, spec)}`];
}
// What the interview has already put out for these items, and what to do with it, or null.
function toldWays(items, { auto, spec, final }) {
  const isNew = (made) => changedAt(made) > 0 && changedAt(made) >= changedAt(items), [made, asked] = [beside(items, ".final.md"), beside(items, ".ask.md")];
  if (isNew(made)) return `마지막 글은 \`${made}\` 에 이미 나와 있음. 그 글로 ${spec}`;
  if (auto || !isNew(asked)) return null;
  return `물음은 \`${asked}\` 에 나와 있음. 사용자의 답을 아직 받지 못했으면 그 글을 보내고 기다림. 받았으면 \`${items}\` 에 반영하고 ${final} 을 돌림`;
}
function itemsWays(items, end, spec) {
  const unsure = "확인하지 못한 것은 확인하지 못했다고 적음";
  if (!existsSync(items)) {
    return [`항목의 1차 출처를 열고 \`${items}\` 을 쓴 뒤 ${end} 을 돌림. 나온 글로 ${spec}`,
      `조사를 더 넓히지 않고 지금까지 읽은 것으로 \`${items}\` 을 쓴 뒤 ${end} 을 돌림. ${unsure}`];
  }
  return [`마지막 출력이 청한 것을 \`${items}\` 에서 고치고 ${end} 을 다시 돌림. 나온 글로 ${spec}`,
    `\`${items}\` 에서 지금 고칠 수 있는 것만 고치고 ${untilText(items, end, spec)}. ${unsure}`];
}

/**
 * The ways on for an ultra-interview already called, the first for the first time. `interview`, `lfm`: the scripts, `auto`,
 * `skipped`: the run folder when the user gave --skip=research: an item file written without lfm is then one that goes to its
 * end as it is, `spec`: how 02-spec.md is written, `masters`: 01-masters.md is there, `callLfm`: how the runtime calls lfm.
 */
export function interviewWays(hand, { interview, lfm, auto, skipped, spec, masters, callLfm }) {
  const begun = "ultra-interview 는 이미 불렀으니 다시 부르지 않고 이어 함. ", flags = [...(auto ? ["--auto"] : []), "--nested", ...(skipped ? ["--chain", skipped] : [])], { items } = hand;
  if (!items || !existsSync(dirname(items))) return [`${begun}${scriptIn(interview, "new", ...flags)} 를 돌리고 그 출력의 [다음 차례] 를 1부터 함`];
  const end = scriptIn(interview, auto ? "final" : "ask", items, ...flags);
  const told = toldWays(items, { auto, spec, final: scriptIn(interview, "final", items, ...flags) });
  if (told) return [begun + told];
  const left = openLfm(hand), written = hasMasters(hand, items);
  const rest = `남은 항목을 마저 쓴 뒤 ${end} 을 돌림. 확인하지 못한 조사는 못 한 조사로 적음`;
  if (left && !written) {
    return lfmWays(left, hand, lfm, { given: `그 글에 M-n 줄이 있으면 그 줄을, "조사 못 함" 이면 ${FAILED("<그 글의 까닭>")} 를 \`${items}\` 의 masters 에 적음. ${rest}`,
      without: `\`${items}\` 의 masters 에 ${FAILED(unfinished(left))} 를 적음. ${rest}` }).map((way) => begun + way);
  }
  if (!written && !masters && !(skipped && existsSync(items)) && lfmDue(hand, items)) return dueWays(items, end, { lfm, spec, callLfm }).map((way) => begun + way);
  return itemsWays(items, end, spec).map((way) => begun + way);
}

// ── the sub-agents a stage works by, told as the call itself ─────────────────
//
// One run called ralplan, was sent back with "go on with what is left" and stopped three times over without one sub-agent
// started, and its report read as if the review had been tried. So the next call is written out with its paths filled in,
// taken from what lies on disk and in the session's record.

const entriesOf = (dir) => { try { return readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const statOf = (file) => { try { return statSync(file); } catch { return { mtimeMs: 0, size: 0 }; } };
const inRun = (c, name) => `${slashed(resolve(c.dir))}/${name}`;
const callOf = (codex, input) => `${codex ? "spawn_agent" : "Agent"}(${JSON.stringify(input)})`;

// The kinds this session may start, as the runtime listed them (`hand.kinds`): OMC's own first, then what every Claude Code has.
const KINDS = { planner: ["oh-my-claudecode:planner", "general-purpose"], architect: ["oh-my-claudecode:architect", "Plan", "general-purpose"], critic: ["oh-my-claudecode:critic", "Plan", "general-purpose"] };
const kindOf = (role, { kinds }) => KINDS[role].find((k) => kinds?.includes(k)) ?? KINDS[role][0];

// ── the plan ─────────────────────────────────────────────────────────────────

const PLANS = { true: ".omx/plans", false: ".omc/plans" };
const NO_PLAN = /-(?:critic|architect|review)\.md$|^open-questions\.md$/;
const plansDir = (c) => `${slashed(c.meta.repo ?? ".")}/${PLANS[c.codex]}`;
const planName = (c) => `ultra-chain-${basename(resolve(c.dir))}`;

/** The files of the plan this stage has written: none, the plan, or for Codex the plan and its test plan. */
function planFiles(c) {
  const dir = plansDir(c), names = entriesOf(dir).map((d) => d.name).filter((n) => n.endsWith(".md") && !NO_PLAN.test(n));
  const made = names.filter((n) => statOf(join(dir, n)).mtimeMs >= c.since).sort((a, b) => statOf(join(dir, a)).mtimeMs - statOf(join(dir, b)).mtimeMs);
  if (!c.codex) return [names.find((n) => n === `${planName(c)}.md`) ?? made.at(-1)].filter(Boolean).map((n) => `${dir}/${n}`);
  const prd = made.filter((n) => n.startsWith("prd-") && names.includes(n.replace(/^prd-/, "test-spec-"))).at(-1);
  return prd ? [prd, prd.replace(/^prd-/, "test-spec-")].map((n) => `${dir}/${n}`) : [];
}

const rulesOf = (c, ref) => (existsSync(join(c.dir, "rules-for-review.md")) ? inRun(c, "rules-for-review.md") : ref("rules-for-review.md"));
const readings = (c) => ["02-spec.md", "01-research.md", "01-masters.md"].filter((f) => existsSync(join(c.dir, f))).map((f) => inRun(c, f)).join(", ") || "없음";
const SETTLED = "앞 회차의 지적과 처리";

function plannerCall(c, ref, skillDoc) {
  const plan = `${plansDir(c)}/${planName(c)}.md`, masters = existsSync(join(c.dir, "01-masters.md")) ? " 01-masters.md 의 M-n 마다 `## 전문가 작업 방식 적용` 절에 판정을 적는다." : "";
  return callOf(false, { subagent_type: kindOf("planner", c.hand()), description: "계획 초안", prompt: `계획 파일 하나만 쓴다: ${plan}. 제품 코드와 다른 파일은 고치지 않는다. 사용자에게 묻지 않고 하위 에이전트를 띄우지 않는다. `
    + `먼저 끝까지 읽을 것: ${inRun(c, "task.md")}(요청 원문), 명세와 조사(${readings(c)}), ${rulesOf(c, ref)} 의 \`계획을 쓰고 고치는 쪽\` 절, ${skillDoc} 의 3단계 1 가운데 "계획에 넣을 것" 과 "뒤 단계의 계약". 저장소: ${slashed(c.meta.repo ?? ".")}. `
    + `방식은 deliberate. 넣을 것: 원칙 3~5개, 결정 요인 3개, 선택지 2개 이상과 장단점, 고칠 파일과 차례, 수용 기준마다 확인하는 시험이나 명령, 사전 부검 3개, 넓힌 시험 계획(단위, 통합, e2e, 관측), 결정 기록(ADR).${masters} 다 쓰면 파일 경로만 답한다.` });
}

const NAMES = { architect: "Architect", critic: "Critic" };
const LAST_LINE = { architect: "architectStatus: CLEAR, architectStatus: WATCH, architectStatus: BLOCK 가운데 하나(blocker 가 있으면 BLOCK)", critic: "VERDICT: APPROVE, VERDICT: ITERATE 가운데 하나(blocker 가 있으면 ITERATE)" };
function claudeReviewer(c, ref, role, round, files) {
  return callOf(false, { subagent_type: kindOf(role, c.hand()), description: `${NAMES[role]} 계획 검토 ${round}회차`, prompt: `먼저 ${rulesOf(c, ref)} 를 끝까지 읽고 그 파일의 \`검토자\` 절로 판정하라. 읽지 못하면 판정하지 말고 읽지 못했다고만 답하라. `
    + `너는 이 계획을 쓰지 않은 ${NAMES[role]} 검토자다. 사용자의 요청 원문: ${inRun(c, "task.md")}. 계획: ${files.join(", ")}. 함께 볼 자료: ${readings(c)}. 저장소: ${slashed(c.meta.repo ?? ".")}. 방식: deliberate. `
    + `앞 회차의 blocker 와 처리: ${round > 1 ? `계획의 \`## ${SETTLED}\` 절` : "없음"}. 파일을 만들거나 고치지 않고 하위 에이전트를 띄우지 않는다. 마지막 줄은 ${LAST_LINE[role]}.` });
}

// Codex: the words of codex-plan.md, filled in, so its procedure and this call never say two things. Null when they are not there.
function codexOrder(c, ref, role, round, files) {
  const doc = existsSync(ref("codex-plan.md")) ? readFileSync(ref("codex-plan.md"), "utf8").replaceAll("\r\n", "\n") : "";
  const form = /^### 지시\n[^]*?^```text\n([^]*?)^```/m.exec(doc)?.[1], look = new RegExp(`^\\| ${NAMES[role]} \\| (.*?) \\| (.*?) \\|$`, "m").exec(doc);
  if (!form || !look) return null;
  const fill = [["<R>", rulesOf(c, ref)], ["<Architect | Critic>", NAMES[role]], ["저장소: <절대 경로>", `저장소: ${slashed(c.meta.repo ?? ".")}`],
    ["<사용자의 요청을 줄이지 않고 그대로>", existsSync(join(c.dir, "task.md")) ? readFileSync(join(c.dir, "task.md"), "utf8").trim() : inRun(c, "task.md")],
    ["<prd 파일의 절대 경로>, <test-spec 파일의 절대 경로>", files.join(", ")], ["<deliberate | short>", "deliberate"], ...(round > 1 ? [] : [[/<지적마다[^>]*>/, "없음"]]),
    [/<명세, 조사[^>]*>/, readings(c)], [/^<2회차부터> (.*\n)/m, round > 1 ? "$1" : ""], [/^<Critic 에게만> (.*\n<답 그대로>\n)/m, role === "critic" ? "$1" : ""], [/<아래 표에서[^>]*>/, `${look[1]}. ${look[2]}`]];
  return fill.reduce((text, [from, to]) => text.replace(from, typeof from === "string" ? () => to : to), form).trim();
}
function reviewer(c, ref, role, round, files, again = "") {
  if (!c.codex) return claudeReviewer(c, ref, role, round, files);
  const message = codexOrder(c, ref, role, round, files) ?? `<${ref("codex-plan.md")} 의 "지시" 를 채운 글>`;
  return `${callOf(true, { task_name: `plan_${role}_r${round}${again}`, fork_turns: "none", message })}${/<[^<>\n]*[가-힣][^<>\n]*>/.test(message) ? '(message 의 "<...>" 만 실제 글로 바꿈)' : ""}`;
}

const roleIn = (r) => (/architect|critic/i.exec(r.role ?? "") ?? /architect|critic/i.exec(r.label ?? ""))?.[0].toLowerCase();
const passes = (r) => approved(r.line) || /WATCH/.test(r.line);
const MAX = 5;

// The last answer that held the plan back before the Critic `k` approved it, when no Architect was asked since: the plan mended
// after it was shown to the Critic alone. An Architect asked again in the same sub-agent has an answer of its own there before.
function unseenBy(architects, all, k) {
  const back = all.filter((r) => r.at < k.at && /ITERATE|REJECT|REVISE|BLOCK/.test(r.line ?? "") && !passes(r)).at(-1);
  const again = (a) => a.start >= back.at || (a.at > back.at && architects.some((b) => b.file === a.file && b.at < a.at));
  return back && !architects.some((a) => a.line && again(a)) ? back : null;
}

/** Where the review of the plan stands: { agreed, against, alone, next: { role, round, silent } }, by the answers in the runtime's records. */
function reviewAt(c, env) {
  const all = readReviews({ codex: c.codex, since: c.since, env, planned: false })?.after.filter(roleIn) ?? [];
  const [architects, critics] = ["architect", "critic"].map((role) => all.filter((r) => roleIn(r) === role)), [a, k, last] = [architects.at(-1), critics.at(-1), all.at(-1)];
  const round = architects.filter((r) => r.line).length, same = k && (!a || k.at >= a.start);
  if (!last) return { next: { role: "architect", round: 1 } };
  if (!last.line) return { next: { role: roleIn(last), round: (roleIn(last) === "architect" ? round + 1 : round) || 1, silent: last } };
  const against = [same ? k : null, same || !c.codex ? a : null].find((r) => r?.line && !passes(r));
  if (against) return { against, next: round < MAX ? { role: "architect", round: round + 1 } : null };
  if (!same || !approved(k.line)) return { next: { role: "critic", round: round || 1 } };
  const alone = c.hand().called("ralph-qa") ? null : unseenBy(architects, all, k); // its seats are named critic too
  return alone ? { alone, next: { role: "architect", round: round + 1 } } : { agreed: k };
}

// Nothing of the review is on record yet: the plan itself, the first reviewer, or the one after those already started.
function firstOf(c, ref, skillDoc, files) {
  const { started } = c.hand(), was = (re) => started.some((a) => re.test(a.name));
  if (!files.length && c.codex) {
    return `계획 파일이 아직 없음. ${ref("codex-plan.md")} 의 "1. 초안" 대로 이 세션이 \`${plansDir(c)}/prd-${planName(c)}.md\` 와 \`${plansDir(c)}/test-spec-${planName(c)}.md\` 를 지금 씀. 쓴 뒤 `;
  }
  if (!files.length) {
    const wait = was(/planner|계획 초안/i) ? `계획 작성자를 띄운 기록은 있으나 \`${plansDir(c)}/\` 에 새 계획이 없음. 돌고 있으면 끝나기를 기다리고, 계획을 답으로만 냈으면 그 글을 그대로 \`${plansDir(c)}/${planName(c)}.md\` 로 저장함. 둘 다 아니면 다시 띄움` : "하위 에이전트를 아직 하나도 띄우지 않았음. 지금 이대로 부름";
    return `${wait}: ${plannerCall(c, ref, skillDoc)}. 끝나면 `;
  }
  if (!was(/architect/i)) return `계획은 있고(${files.join(", ")}) 검토자를 아직 띄우지 않았음. 지금 이대로 부름: ${reviewer(c, ref, "architect", 1, files)}. 답을 받으면 `;
  return was(/critic/i) ? "띄운 Architect 와 Critic 의 답을 기다려 받음. 받으면 " : `띄운 Architect 의 답을 기다려 받음. 받았으면 지금 이대로 부름: ${reviewer(c, ref, "critic", 1, files)}. 답을 받으면 `;
}

/**
 * What is left of a plan whose skill has been called: { agreed: the Critic's answer } or { text, judged, alone: the plan mended after
 * the answer of that name went back to the Critic and not to the Architect }. `ref(name)`: a file of
 * ralph-qa's references, `skillDoc`: this skill's own SKILL.md, `show`: the command that gives the next step.
 */
export function planLeft(c, { env, ref, skillDoc, show, clip }) {
  const { agreed, against, alone, next } = reviewAt(c, env), files = planFiles(c), then = `${show} 로 다음 하나를 받음`;
  if (agreed) return { agreed };
  if (alone) {
    const call = files.length && (!c.codex || c.hand().called("codex-plan")) ? `. 부를 것: ${reviewer(c, ref, "architect", next.round, files)}` : "";
    return { alone: alone.label, text: `${alone.label} 의 "${clip(alone.line)}" 뒤에 고친 계획을 Critic 만 다시 봤음. 같은 계획을 Architect 에게도 보임${call}. Architect 가 막지 않으면 합의를 기록하고, 막으면 고쳐서 둘에게 다시 보임` };
  }
  if (c.codex && !c.hand().called("codex-plan")) {
    const said = against ? `마지막 판정은 ${against.label} 의 "${clip(against.line)}" 임. 지적대로 계획을 고쳐 Architect 와 Critic 에게 차례로 다시 보임` : "OMX ralplan 의 SKILL.md 에서 아직 하지 않은 첫 단계(계획, Architect 의 검토, Critic 의 판정)를 지금 함";
    return { judged: Boolean(against), text: `${said}. 판정이 나오기 전에 OMX 의 실행 오류로 끝났으면 ${ref("codex-plan.md")} 를 읽고 그 절차로 이어 감` };
  }
  if (against) {
    const call = next && files.length ? `. 지적마다 처리를 계획의 \`## ${SETTLED}\` 절에 적은 뒤 부를 것: ${reviewer(c, ref, "architect", next.round, files)}` : "";
    return { judged: true, text: `마지막 판정은 ${against.label} 의 "${clip(against.line)}" 임. 지적대로 계획을 고쳐 Architect 와 Critic 에게 차례로 다시 보임${call}` };
  }
  if (next.silent && files.length) return { text: `${next.silent.label} 의 판정 줄이 아직 없음. 돌고 있으면 끝나기를 기다림. 끝났으면 다시 부름: ${reviewer(c, ref, next.role, next.round, files, "b")}. 답을 받으면 ${then}` };
  if (next.role === "critic" && files.length) return { text: `Architect 는 막지 않았음. 지금 이대로 부름: ${reviewer(c, ref, "critic", next.round, files)}. 답을 받으면 ${then}` };
  return { text: `${firstOf(c, ref, skillDoc, files)}${then}` };
}

// ── the seats of ralph-qa ────────────────────────────────────────────────────

/** The calls of the seats `prepare` made and nobody has started yet, or "". `Plan`: the kind ralph-qa's SKILL.md has them be. */
export function seatCalls({ codex, hand }) {
  const { seats, seated, prepared } = hand(), left = seats.filter((s) => !seated.some((a) => a.prompt === s.prompt));
  if (seated.length >= seats.length || (codex && seated.length)) return "";
  return left.map(({ seat, prompt }) => callOf(codex, codex ? { task_name: `${seat.replace(/\(.*$/, "").replace(/\W+/g, "_")}_r${prepared}`, fork_turns: "none", message: prompt } : { subagent_type: "Plan", description: seat, prompt })).join(", ");
}

// ── whether anything was done since the last stop was sent back ──────────────

// What the ledger and the report write themselves is no work.
const OWN = /^(?:\..*|events\.jsonl|run\.json|final\.md|.*\.html)$/;
const listed = (dir, skip = /(?!)/) => entriesOf(dir).filter((d) => !skip.test(d.name)).flatMap((d) => {
  const file = join(dir, d.name), { mtimeMs, size } = statOf(file);
  return d.isDirectory() ? listed(file) : [[file, mtimeMs, size]];
});
/** A mark of all that a stage leaves behind: sub-agents, skills and scripts called, the work tree, the run's own files, the plans. */
export function workMark(dir, { repo, tree }, hand) {
  const plans = repo ? Object.values(PLANS).map((p) => listed(join(repo, p))) : [];
  return createHash("sha256").update(JSON.stringify([hand.steps, repo ? treeState(repo, tree?.commit)?.files : null, listed(dir, OWN), plans])).digest("hex").slice(0, 12);
}
