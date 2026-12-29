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
const TOLD = /"Skill"|SKILL\.md|interview\.mjs|lfm-report\.mjs|seat-run\.mjs|banker-(?:interview|lfm)-|WebSearch|web_search|tool_result|_output"/;
// The script that begins each skill, and the path it prints on a line of its own.
const BEGINS = { "codex-plan": /codex-plan\.md/, "ultra-interview": /interview\.mjs["']?\s+new\b/, lfm: /lfm-report\.mjs["']?\s+new\b/, "ralph-qa": /seat-run\.mjs["']?\s+init\b/ };
const SEATS = /seat-run\.mjs["']?\s+(?:init|prepare|verdicts|report)\b/;
const ITEMS = /^(?:\w+=)?["']?(\S.*[\\/]banker-interview-\w+[\\/]items\.json)["']?\s*$/gm;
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

// The calls of one row and what came back: { calls: [{ id, skill, text }], outs: [{ id, text }], search }
function claudeRow(row) {
  const parts = !row.isSidechain && Array.isArray(row.message?.content) ? row.message.content : [];
  const outs = parts.filter((c) => c.type === "tool_result");
  return { calls: parts.filter((c) => c.type === "tool_use").map((c) => ({ id: c.id, skill: c.name === "Skill" ? String(c.input?.skill ?? "") : "", text: String(c.input?.command ?? "") })),
    outs: outs.map((c) => ({ id: c.tool_use_id, text: textOf(c.content) })),
    search: parts.some((c) => c.name === "WebSearch") || outs.some((c) => Array.isArray(c.content) && c.content.some((r) => r?.tool_name === "WebSearch"))
      || (row.attachment?.type === "deferred_tools_delta" && (row.attachment.addedNames ?? []).includes("WebSearch")) };
}
function codexRow({ payload: p = {} }) {
  const sent = [p.arguments, p.input].filter((x) => typeof x === "string").map((text) => ({ id: p.call_id, skill: "", text: text.replace(/\\(["\\])/g, "$1") }));
  const out = p.output === undefined ? [] : [{ id: p.call_id, text: typeof p.output === "string" ? parsed(p.output).output ?? p.output : textOf(p.output) }];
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
 * be there, `next`: the commands ralph-qa's script gave with its last output, `reported`: that was its report.
 */
export function readHand(since, { file, codex = false, env = process.env } = {}) {
  const rows = rowsOf(file && existsSync(file) ? [file] : codex ? codexRecords(env) : claudeRecords(env));
  if (!rows) return null;
  const read = rows.map((row) => ({ at: Date.parse(row.timestamp) || 0, ...(codex ? codexRow(row) : claudeRow(row)) })), mine = read.filter((r) => r.at >= since);
  const [calls, outs] = [mine.flatMap((r) => r.calls), mine.flatMap((r) => r.outs)];
  const saidBy = (re) => { const ids = new Set(calls.filter((c) => re.test(c.text)).map((c) => c.id)); return outs.filter((o) => ids.has(o.id)).map((o) => o.text); };
  const called = (name) => calls.some((c) => c.skill.replace(/^.*:/, "").replace(/^banker-/, "") === name || BEGINS[name]?.test(c.text)
    || (codex && new RegExp(`[\\\\/](?:banker-)?${name}[\\\\/]SKILL\\.md`).test(c.text)));
  return { called, items: lastMatch(saidBy(BEGINS["ultra-interview"]), ITEMS), lfm: lastMatch(saidBy(BEGINS.lfm), FOLDER), search: read.some((r) => r.search), ...lastOfSeats(calls, saidBy) };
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

const lfmDue = (hand, items) => !hand.called("lfm") && !Object(readJson(beside(items, ".flags.json")))["no-research"];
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
    `\`${items}\` 에서 지금 고칠 수 있는 것만 고치고 ${end} 을 다시 돌림. 이 명령은 글 하나에 많아야 다섯 번까지만 돌려보내고, 그 뒤에는 못 고친 것을 드러낸 글을 냄. ${unsure}`];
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
  const left = openLfm(hand), written = Object.keys(Object(readJson(items).masters)).length > 0;
  const rest = `남은 항목을 마저 쓴 뒤 ${end} 을 돌림. 확인하지 못한 조사는 못 한 조사로 적음`;
  if (left && !written) {
    return lfmWays(left, hand, lfm, { given: `그 글에 M-n 줄이 있으면 그 줄을, "조사 못 함" 이면 ${FAILED("<그 글의 까닭>")} 를 \`${items}\` 의 masters 에 적음. ${rest}`,
      without: `\`${items}\` 의 masters 에 ${FAILED(unfinished(left))} 를 적음. ${rest}` }).map((way) => begun + way);
  }
  if (!written && !masters && lfmDue(hand, items)) return [`${begun}다음 차례는 lfm 임. ${callLfm(end.slice(1, -1))}`];
  return itemsWays(items, end, spec).map((way) => begun + way);
}
