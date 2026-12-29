// Where a stage goes on once the skill it calls has been called. One run was told five times to call ultra-interview, which
// it had called and which was waiting for a table of lfm to be put right: it ended with the chain neither done nor stopped.
// The calls come from the session's own record, how far a skill has come from the folder its script made. Pure Node.
//   Claude Code  <config>/projects/<project>/<session>.jsonl, or the `transcript_path` a hook is given
//   Codex        $CODEX_HOME/sessions/<y>/<m>/<d>/rollout-*-<thread>.jsonl
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

const DAYS = 3;
const ID = /^[\w-]{4,100}$/;
// The rows worth reading, by their kind: every call and what came back, the user's words, what the runtime listed. Never by a
// name a check below looks for: codex-plan.md was missing from such a list, and a plan under way was begun again.
const TOLD = /"tool_use"|"tool_result"|_call"|_output"|"type":"user"|"role":"user"|queued_command|skill_listing|deferred_tools_delta/;
// The script that begins each skill, and the path it prints on a line of its own.
const BEGINS = { "codex-plan": /codex-plan\.md/, "ultra-interview": /interview\.mjs["']?\s+new\b/, lfm: /lfm-report\.mjs["']?\s+new\b/, "ralph-qa": /seat-run\.mjs["']?\s+init\b/ };
const SEATS = /seat-run\.mjs["']?\s+(?:init|prepare|verdicts|report)\b/;
const ITEMS = /^(?:\w+=)?["']?(\S.*[\\/]banker-interview-\w+[\\/]items\.json)["']?\s*$/gm;
// A run of a script that fell over, a page that could not be reached, and what the runtime itself puts in the user's place.
const BROKE = /^오류: (?!.*올바른 JSON 이 아님)|Cannot find module|SyntaxError:|EACCES|EPERM|EROFS|ENOSPC/m;
const SPOKE = /\[(?:다음 할 일|다음 차례|지금 할 일|넘길 글|보낼 글)\]|고칠 것 \d+[건개]|항목은 모두 맞고/;
const SCRIPTS = /(?:interview|research-report|lfm-report)\.mjs["']?\s+(?:new|ask|final|check|clean|offline)\b/;
const CUT_OFF = /curl: \(\d+\)|\[받지 못함\]|ENOTFOUND|EAI_AGAIN|ECONN\w+|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH/;
const INSERTED = /^\s*(?:$|<(?!command-)[a-z][\w-]*>|# AGENTS\.md)/i;
const FOLDER = /^(?:\w+=)?["']?(\S.*[\\/]banker-lfm-\w+)["']?\s*$/gm;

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
  return { calls: parts.filter((c) => c.type === "tool_use").map((c) => ({ id: c.id, skill: c.name === "Skill" ? String(c.input?.skill ?? "") : "", text: String(c.input?.command ?? c.input?.file_path ?? c.input?.description ?? ""), agent: /^(?:Agent|Task)$/.test(c.name) })),
    outs: outs.map((c) => ({ id: c.tool_use_id, text: textOf(c.content) })),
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
  if (p.name === "spawn_agent") sent.push({ id: p.call_id, skill: "", text: "", agent: true });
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
 * `noWeb`: a script put down that the web is shut, `whole`: the record goes back to `since`,
 * `agentSince(at)`: a sub-agent was started after `at` (ms), `ran(re)`: a command, a file written or the name of a sub-agent
 * matches, `gates`: a gate was run, `skills`: the names the runtime listed, or null.
 */
export function readHand(since, { file, codex = false, env = process.env } = {}) {
  const rows = rowsOf(file && existsSync(file) ? [file] : sessionFiles(codex, env));
  if (!rows) return null;
  const read = rows.map((row) => ({ at: Date.parse(row.timestamp) || 0, said: codex ? codexSaid(row) : claudeSaid(row), ...(codex ? codexRow(row) : claudeRow(row)) })), mine = read.filter((r) => r.at >= since);
  const [calls, outs] = [mine.flatMap((r) => r.calls.map((c) => ({ ...c, at: r.at }))), mine.flatMap((r) => r.outs)];
  const saidBy = (re) => { const ids = new Set(calls.filter((c) => re.test(c.text)).map((c) => c.id)); return outs.filter((o) => ids.has(o.id)).map((o) => o.text); };
  const called = (name) => calls.some((c) => c.skill.replace(/^.*:/, "").replace(/^banker-/, "") === name || BEGINS[name]?.test(c.text)
    || (codex && new RegExp(`[\\\\/](?:banker-)?${name}[\\\\/]SKILL\\.md`).test(c.text)));
  const ran = saidBy(SCRIPTS), last = ran.at(-1) ?? "", listed = rows.filter((r) => r.attachment?.type === "skill_listing").flatMap((r) => r.attachment.names ?? []);
  return { called, said: mine.some((r) => r.said), broke: BROKE.test(last) && !SPOKE.test(last), cutOff: outs.some((o) => CUT_OFF.test(o.text)), noWeb: ran.some((t) => /웹 조사 불가: \S/.test(t)),
    whole: read.some((r) => r.at > 0 && r.at <= since), agentSince: (at) => calls.some((c) => c.agent && c.at > at), ran: (re) => calls.some((c) => re.test(c.text)), gates: calls.some((c) => /gate-evidence\.mjs["']?\s+(?:init|run)\b/.test(c.text)),
    skills: listed.length ? listed : null, items: lastMatch(saidBy(BEGINS["ultra-interview"]), ITEMS), lfm: lastMatch(saidBy(BEGINS.lfm), FOLDER), search: read.some((r) => r.search), ...lastOfSeats(calls, saidBy) };
}

// How far ralph-qa's script has come. Its output may be cut or stand among others: only a whole object is read.
function lastOfSeats(calls, saidBy) {
  const ran = calls.flatMap((c) => [...c.text.matchAll(/seat-run\.mjs["']?\s+(init|prepare|verdicts|report)\b/g)].map((m) => m[1])).at(-1);
  const { next } = parsed((saidBy(SEATS).at(-1)?.match(/^\{\r?\n[^]*?^\}/gm) ?? []).at(-1) ?? "");
  return { reported: ran === "report", next: Array.isArray(next) ? next.filter((s) => typeof s === "string" && /^node\s/.test(s)) : [] };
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
 * `spec`: how 02-spec.md is written, `masters`: 01-masters.md is there, `callLfm`: how the runtime calls lfm.
 */
export function interviewWays(hand, { interview, lfm, auto, spec, masters, callLfm }) {
  const begun = "ultra-interview 는 이미 불렀으니 다시 부르지 않고 이어 함. ", flags = [...(auto ? ["--auto"] : []), "--nested"], { items } = hand;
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
  if (!written && !masters && lfmDue(hand, items)) return dueWays(items, end, { lfm, spec, callLfm }).map((way) => begun + way);
  return itemsWays(items, end, spec).map((way) => begun + way);
}
