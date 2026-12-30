// What the last answer says of the build, from what was recorded instead of from memory. One report said "ralph was not
// called" of a run whose ralph had approved it later, and "no baseline from before the change" beside the gates that had
// run before it: both were the model's own words, written early or taken from the baseline of `omc ralph verify`.
//   buildFacts    at the build's end: whether ralph was called, what had changed before it, and when the gates of stage 5 ran
//   baselineStands  the same of the baseline while the build still goes on
//   settled       the events with the entries of the build those facts have overtaken written again
//   settledWords  a stage's words without a sentence that denies a baseline the runner took before the change
//   caughtUp      the events without the words that a later work is not done yet, once the record has it done
//   notYet        the works such words name, for the ledger to send back when they are written
// The events themselves stay as they were written. What cannot be told is null, and then nothing is said. Pure Node.
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { changedSinceStart } from "./chain-early.mjs";
import { sessionFiles } from "./chain-resume.mjs";

const PATCHED = /\*\*\* (?:Add|Update|Delete) File: (.+?)(?=(?<!\\)\\[nr]|[\r\n"'`]|$)/g;
const EDITS = /^(?:Write|Edit|MultiEdit|NotebookEdit)$/;
// Without a Skill tool the skill is followed from its file.
const READ_RALPH = /[\\/](?:banker-)?ralph[\\/]+SKILL\.md/;
export const slashes = (p) => { const s = String(p).replace(/\\+/g, "/"); return /^[a-z]:/i.test(s) ? s.toLowerCase() : s; };
const time = (t) => Date.parse(t) || 0;
const parsed = (line) => { try { return JSON.parse(line) || {}; } catch { return {}; } };

// One row as { edits: [{ path, id }], ralph, failed: [id] }.
function claudeRow(row) {
  const parts = Array.isArray(row.message?.content) ? row.message.content : [];
  const calls = parts.filter((c) => c?.type === "tool_use");
  return { edits: calls.filter((c) => EDITS.test(c.name)).map((c) => ({ id: c.id, path: slashes(c.input?.file_path ?? c.input?.notebook_path ?? "") })),
    ralph: calls.some((c) => (c.name === "Skill" ? /^(?:[\w-]+:)?ralph$/.test(c.input?.skill ?? "") : READ_RALPH.test(JSON.stringify(c.input ?? ""))))
      || /<command-name>\/(?:[\w-]+:)?ralph</.test(typeof row.message?.content === "string" ? row.message.content : ""),
    failed: parts.filter((c) => c?.type === "tool_result" && c.is_error).map((c) => c.tool_use_id) };
}
export const codexEdits = (text) => [...text.matchAll(PATCHED)].map((m) => slashes(m[1].trim()));
function codexRow({ payload }) {
  const text = [payload?.input, payload?.arguments].filter((x) => typeof x === "string").join("\n");
  return { edits: codexEdits(text).map((path) => ({ path })), failed: [],
    ralph: /ralph-state\.mjs[\\"']*\s+start\b/.test(text) || READ_RALPH.test(text) };
}

// This session's own edits and its first call of ralph since `since`. `whole`: the record goes back that far.
function sessionOf(since, codex, env) {
  try {
    const rows = sessionFiles(codex, env).flatMap((f) => readFileSync(f, "utf8").split("\n")).filter((l) => l.trim()).map(parsed);
    const read = rows.map((r) => ({ at: time(r.timestamp), ...(codex ? codexRow(r) : claudeRow(r)) }));
    const mine = read.filter((r) => r.at >= since), failed = new Set(mine.flatMap((r) => r.failed));
    return { whole: read.some((r) => r.at > 0 && r.at <= since), ralphAt: mine.find((r) => r.ralph)?.at ?? null,
      edits: mine.flatMap((r) => r.edits.filter((e) => !failed.has(e.id)).map((e) => ({ at: r.at, path: e.path }))) };
  } catch {
    return { whole: false, ralphAt: null, edits: [] };
  }
}

// When each product file that differs from the start was first seen changed: by an edit of the session, or by its own time.
function touchedFiles(meta, since, edits) {
  const root = slashes(meta.repo).replace(/\/$/, "");
  const own = (file) => { try { return [lstatSync(file).mtimeMs].filter((t) => t >= since); } catch { return []; } };
  return changedSinceStart(meta.repo, meta.tree).map(({ path }) => {
    const full = slashes(`${root}/${path}`);
    const by = edits.filter((e) => e.path === full || (path.endsWith("/") && e.path.startsWith(full))).map((e) => e.at);
    return { path, edited: by.length ? Math.min(...by) : null, at: Math.min(Infinity, ...by, ...own(join(meta.repo, path))) };
  }).filter((f) => f.at < Infinity);
}

const lastOf = (records) => [...new Map(records.map((r) => [r.id, r])).values()];
const real = (p) => { try { return slashes(realpathSync.native(p)); } catch { return slashes(p); } };
// `early`: every gate has a record of iteration 0 that ended before the first change. `apart`: they ran after it, in another
// folder than the repository: one run took its baseline from HEAD in a worktree, which no time can tell from a late one.
function baselineOf(records, { first, whole, repo }) {
  const base = records.filter((r) => r.kind === "observed" && r.iter === 0 && typeof r.id === "string" && time(r.endedAt));
  if (!base.length) return null;
  const ids = [...new Set(base.map((r) => r.id))], before = base.filter((r) => time(r.endedAt) <= first);
  const early = ids.every((id) => before.some((r) => r.id === id));
  const shown = early ? before : base;
  // The last run of a gate is the one ralph-qa compares with: a clean copy measured after a late run takes its place.
  const apart = !early && lastOf(shown).every((r) => typeof r.cwd === "string" && !`${real(r.cwd)}/`.startsWith(`${real(repo)}/`));
  return { early: apart || (early && !whole) ? null : early, ...(apart ? { apart } : {}), gates: ids.map((id) => ({ id, verdict: shown.filter((r) => r.id === id).at(-1).verdict })) };
}

/** When this session first called ralph since `since` (ms), or null when its record does not show it. */
export const ralphCallAt = (since, codex, env) => sessionOf(since, codex, env).ralphAt;

/** The facts of a build that ends now: { called, direct: [path], all, byHand, baseline }, or null. `records`: the lines of evidence.md. */
export function buildFacts(meta, events, records, env = process.env) {
  const since = time(events.find((e) => e.stage === "build" && e.status === "started")?.t);
  if (!since || !meta.repo || !meta.tree) return null;
  const { whole, ralphAt, edits } = sessionOf(since, meta.runtime === "codex", env);
  const files = touchedFiles(meta, since, edits), direct = files.filter((f) => ralphAt !== null && f.at < ralphAt);
  return { called: whole ? ralphAt !== null : null, direct: whole ? direct.map((f) => f.path).slice(0, 20) : [], all: direct.length === files.length,
    byHand: direct.some((f) => f.edited !== null && f.edited < ralphAt), baseline: baselineOf(records, { first: Math.min(Infinity, ...files.map((f) => f.at)), whole, repo: meta.repo }) };
}

/**
 * How the baseline of stage 5 stands while the build goes on: { how, gates }. `how`: "early" (run before the first change, on a tree
 * that is not the one there now), "late", "apart" (in another folder, after it), "unknown" or "none". `print`: the fingerprint of
 * the tree now, or null.
 */
export function baselineStands(meta, events, records, print, env = process.env) {
  const base = buildFacts(meta, events, records, env)?.baseline;
  if (!base) return { how: "none", gates: [] };
  const prints = lastOf(records.filter((r) => r.kind === "observed" && r.iter === 0 && typeof r.id === "string")).map((r) => r.fingerprint);
  const how = () => {
    if (base.apart) return "apart";
    if (base.early === false || (print && prints.includes(print))) return "late";
    return base.early && print && prints.every(Boolean) ? "early" : "unknown";
  };
  return { how: how(), gates: base.gates };
}

const factsIn = (events) => events.filter((e) => e.stage === "build" && e.built);
// A build done again in another session cannot tell the order any more: what the first one could tell stands.
const baselineIn = (events) => {
  const all = factsIn(events).map((e) => e.built.baseline).filter(Boolean);
  return all.filter((b) => b.early !== null).at(-1) ?? all.at(-1) ?? null;
};

// ── ralph ────────────────────────────────────────────────────────────────────

const plain = (s) => String(s ?? "").replace(/[`"'*]/g, "").replace(/(?:[\w-]+:|\/|\$)(?=ralph\b)/g, "");
const NOT_CALLED = /(?<![\w-])ralph(?![\w-])(?:\s*(?:스킬|루프))?\s*(?:(?:을|를|은|는|도)\s*)?(?:따로\s*|직접\s*)?(?:(?:부르|호출하|거치|쓰|돌리|사용하)지\s*(?:않|못)|(?:의\s*)?(?:호출|단계)?\s*(?:을|를)?\s*(?:미호출|생략)|없이)/i;
const BY_HAND = /직접\s*(?:구현|작성|고침|고쳤|수정)/;
const deniesRalph = (c) => NOT_CALLED.test(plain(c.item)) || (BY_HAND.test(c.item) && NOT_CALLED.test(plain(c.why)));
const APPROVED = "완료 검토는 ralph 의 검토자가 승인함";
const isApproval = (e) => e.stage === "build" && e.verdict?.by === "ralph-reviewer" && e.verdict.result === "APPROVE";
const sentences = (s) => String(s ?? "").split(/(?<=[.。])\s+/).filter((x) => x.trim());
const joined = (parts) => parts.filter(Boolean).map((p) => p.trim().replace(/\.$/, "")).join(". ");
const others = (why) => sentences(why).filter((s) => !/ralph(?![\w-])/i.test(s)).join(" ");

// The entry the facts themselves make, or null when ralph was called before anything changed or nothing is known.
function ralphEntry(built, approved, whys) {
  if (built?.called === false) {
    return { item: "ralph 를 부르지 않고 구현함", ref: "events.jsonl", why: joined(["세션 기록에 ralph 를 부른 자리가 없음",
      approved ? "장부의 ralph-reviewer 승인은 세션이 적은 것이고 ralph 에서 나온 것이 아님" : "", whys.length ? `세션이 적은 까닭: ${whys.join(". ")}` : ""]) };
  }
  if (!built?.called || !built.direct.length) return null;
  const how = built.byHand ? `구현${built.all ? "은" : " 일부는"} 세션이 직접 했고` : "ralph 를 부르기 전에 제품 파일이 바뀌었고";
  return { item: `${how}, ${approved ? APPROVED : "ralph 검토자의 승인 기록은 없음"}`, ref: built.direct[0],
    why: joined([`ralph 를 부르기 전에 바뀐 파일: ${built.direct.join(", ")}`, ...whys.map(others)]) };
}

/** The events as the report shows them: entries of the build that say ralph was not called, or that there is no baseline, as the facts now stand. */
export function settled(events) {
  const at = events.map((e) => e.stage === "build" && e.built && e.built.called !== null).lastIndexOf(true);
  const approvedAt = events.map(isApproval).lastIndexOf(true), early = baselineIn(events)?.early === true;
  const stale = (e) => (e.stage === "build" ? (e.checklist ?? []).filter(deniesRalph) : []);
  const fact = ralphEntry(events[at]?.built, approvedAt >= 0, [...new Set(events.flatMap(stale).map((c) => c.why).filter(Boolean))]);
  const again = (c) => ({ ...c, item: `구현은 세션이 직접 했고, ${APPROVED}`, why: joined([others(c.why), "처음에는 ralph 를 부르지 않았다고 적었고, 그 뒤에 ralph-reviewer 의 승인이 기록됨"]) });
  return events.map((e, i) => {
    if (e.stage !== "build" || !(e.checklist?.length || (fact && i === at))) return e;
    const kept = (e.checklist ?? []).flatMap((c) => {
      if (deniesRalph(c)) return fact ? [] : [approvedAt > i ? again(c) : c];
      if (!early) return [c];
      const item = trimmed(c.item);
      return item ? [{ ...c, item, ...(c.why ? { why: trimmed(c.why) } : {}) }] : [];
    });
    return { ...e, checklist: fact && i === at ? [fact, ...kept] : kept };
  });
}

// ── baseline ─────────────────────────────────────────────────────────────────

// "기준선은 구현 뒤에 기록되어 ...", "구현 전후 회귀 비교는 하지 못함". What names the baseline of ralph alone, and denies no comparison, is true.
const LATE = /(?:기준선|baseline)(?:\s*기록)?\s*(?:은|는|이|가|을|를|도)?\s*(?:구현|변경|수정)\s*(?:뒤|후|이후)(?:에야|에)?\s*(?:기록|적|잼|잰|측정|만들|돌|돎|씀)/i;
const NO_COMPARE = /(?:기준선|baseline|(?:구현|변경|수정)\s*전후)[^.]*비교[^.]*(?:못|불가|없)/i;
const OF_RALPH = /ralph|write-baseline|feedback-baseline/i;
const denies = (s) => NO_COMPARE.test(s) || (LATE.test(s) && !OF_RALPH.test(s));

// The text without its sentences that deny the baseline; of a sentence with more in it only that part goes.
function trimmed(text) {
  if (!denies(String(text ?? ""))) return text;
  return sentences(text).map((s) => {
    if (!denies(s)) return s;
    const left = s.split(/(?<=[,;])\s+/).filter((part) => !denies(part)).join(" ").trim().replace(/[,;]$/, "");
    return left && !/[.。]$/.test(left) ? `${left}.` : left;
  }).filter(Boolean).join(" ");
}

/** A stage's words, without what the baseline of the gates proves wrong. */
export const settledWords = (text, events) => (text && baselineIn(events)?.early === true ? trimmed(text) : text);

// ── work whose turn had not come ─────────────────────────────────────────────

// One run wrote "ralph-qa 계획 검토는 미실행" and "목업과 구현, 수용 시험 미실행" while the plan was agreed on. All of it was done
// later, and its last answer still said so. A text counts as such words only when nothing else stands in it: the works below, one
// word that they are not done, and fillers. With one word more (OS, 승인, 단위, 외부 좌석) it may be true for good, and it stays.
const WORKS = [["planQa", /ralph-qa\s*(?:의\s*)?계획\s*(?:검토|검증|판정)/gi], ["qa", /ralph-qa(?:\s*(?:의\s*)?(?:검토|검증|판정|APPROVE))?/gi], ["critic", /critic\s*좌석(?:\s*(?:검토|판정))?/gi],
  ["visual", /시각\s*(?:검토|비교|판정)/g], ["tests", /(?:수용\s*)?시험/g], ["mock", /목업/g], ["build", /구현/g]];
const UNDONE = /미실행|미수행|미완료|미착수|(?:(?:실행|수행|진행|시작|착수|완료)?하|시작되|끝나|도달하)지\s*않(?:음|았음)|안\s*함|남아\s*있음|남음|예정|아직\s*없음/g;
const FILLED = /^(?:W(?:\s*단계)?\s*(?:와|과|은|는|이|가|을|를|도)?|N|\d\s*단계(?:\s*\d+)?(?:의|에서)?|및|아직|모두|전부|\((?:\d+명(?:\s*이상)?|\d\s*단계|(?:다음|뒤)\s*단계)\)(?:은|는|이|가|을|를|도)?|[\s,·/:.])+$/;
// { works, undone } of a text made of nothing else, or null.
function namedIn(text) {
  const works = [], bare = String(text ?? "").replace(/[`"'*]/g, "");
  if (/[WN]/.test(bare)) return null;
  const named = WORKS.reduce((s, [work, re]) => s.replace(re, () => { works.push(work); return "W"; }), bare), left = named.replace(UNDONE, "N");
  return works.length && FILLED.test(left) ? { works, undone: left.includes("N") } : null;
}
const undoneIn = (text) => { const named = namedIn(text); return named?.undone ? named.works : []; };
// The reason has to say that the turn had not come, in every sentence, and give no other cause.
const WAITS = /아직|남아\s*있|남음|이번\s*턴|(?:다음|뒤|이후|\d)\s*(?:단계|차례)|예정/, CAUSE = /없|못|불가|실패|오류|거부|한도|생략|건너|멈|중단|취소|제외|않기로|--\w/;
const undoneItem = ({ item, why }) => (sentences(why).every((s) => WAITS.test(s) && !CAUSE.test(s)) ? undoneIn(item) : []);

// The words of a text one by one; a list ("목업, 구현, 시험 미실행") is never cut in two.
const partsOf = (sentence) => { const parts = sentence.split(/(?<=[,;])\s+/); return parts.some((p) => namedIn(p)?.undone === false) ? [sentence] : parts; };
/** The works an event says are not done yet, in its checklist and in the note of its verdict. */
export const notYet = (event) => [...new Set([...(event.checklist ?? []).flatMap(undoneItem), ...sentences(event.verdict?.note).flatMap((s) => [undoneIn(s), ...partsOf(s).map(undoneIn)].flat())])];

const ended = (stage) => (e) => e.stage === stage && e.status === "done";
const judged = (stage, by) => (e) => e.stage === stage && e.verdict?.by === by && ["APPROVE", "ITERATE", "REJECT"].includes(e.verdict.result);
const ranHere = (e) => ["build", "qa"].includes(e.stage) && (e.tests ?? []).some((t) => t.where.startsWith("local:") && t.status !== "unverified");
const seen = (e) => (e.visual ?? []).some((v) => ["pass", "revise", "fail"].includes(v.verdict));
const PROOF = { planQa: [judged("plan", "ralph-qa")], critic: [judged("build", "critic")], visual: [ended("visual"), seen], tests: [ended("qa"), ranHere], mock: [ended("mock")], build: [ended("build")] };
const proofOf = (work, stage) => PROOF[work] ?? [judged(["preflight", "research", "interview", "plan"].includes(stage) ? "plan" : "qa", "ralph-qa")];

function without(text, gone) {
  const all = sentences(text), kept = all.map((s) => {
    if (gone(s)) return "";
    const parts = partsOf(s), left = parts.filter((p) => !gone(p));
    return left.length === parts.length ? s : `${left.join(" ").trim().replace(/[,;]$/, "")}${/[.。]$/.test(s) ? "." : ""}`;
  });
  return kept.every((s, i) => s === all[i]) ? text : kept.filter(Boolean).join(" ");
}

// "deep-research 와 lfm 은 하지 않고", written before the interview called lfm and opened pages: the ledger's end of the interview
// has what the session's record holds of both (`searched`). "웹 조사 생략" is the name of the skipped stage, and no such word alone.
const ASKED = String.raw`(?:banker:)?(?:lfm|deep-research|웹(?:\s*(?:조사|검색))?)(?:\s*조사)?`;
const LEFT_OUT = new RegExp(String.raw`${ASKED}(?:\s*(?:과|와|및|이나|나|[,/])\s*${ASKED})*\s*(?:을|를|은|는|도)?\s*(?:(?:모두|둘\s*다|따로)\s*)?(?:(?:하|부르|돌리|실행하)지\s*않(?!으면)|안\s*함|미실행|생략|건너[뜀뛰])`, "gi");
const SEARCHES = [["lfm", /lfm/i, "lfm"], ["web", /웹/, "웹 조사"], ["deep", /deep-research/i, "deep-research"]];
function searchEntry(c, did) {
  const said = `${c.item}. ${c.why ?? ""}`.replace(/[`"'*]/g, "").match(LEFT_OUT) ?? [];
  const wrong = said.some((s) => SEARCHES.some(([key, re]) => did[key] && re.test(s) && !(key === "web" && /생략|건너[뜀뛰]/.test(s))));
  if (!wrong) return c;
  const named = SEARCHES.filter(([, re]) => said.some((s) => re.test(s))), names = (yes) => named.filter(([key]) => Boolean(did[key]) === yes).map(([, , name]) => name).join(", ");
  return { ...c, item: `하지 않는다고 적었으나 나중에 한 조사: ${names(true)}${names(false) ? `. 하지 않은 것: ${names(false)}` : ""}`, why: "먼저 적은 말과 달리 세션 기록에 그 실행이 있어 장부의 사실로 바꿔 적음" };
}
function searched(events) {
  const told = new Set();
  return events.map((e, i) => {
    const did = Object.assign({}, ...events.slice(i).map((x) => x.searched ?? {}));
    if (!e.checklist || !Object.keys(did).length) return e;
    const list = e.checklist.map((c) => searchEntry(c, did));
    return { ...e, checklist: list.filter((c, n) => c === e.checklist[n] || (!told.has(c.item) && told.add(c.item))) };
  });
}

/** The events as the last answer and the page tell them: no word that a work is not done yet when a later record has it done. */
export function caughtUp(all) {
  const events = searched(all);
  return events.map((e, i) => {
    const done = (works) => works.length > 0 && works.every((w) => proofOf(w, e.stage).every((proves) => events.slice(i + 1).some(proves)));
    const gone = (text) => done(undoneIn(text));
    return { ...e, ...(e.summary ? { summary: without(e.summary, gone) } : {}), ...(e.verdict?.note ? { verdict: { ...e.verdict, note: without(e.verdict.note, gone) } } : {}),
      ...(e.checklist ? { checklist: e.checklist.filter((c) => !done(undoneItem(c))) } : {}) };
  });
}

const VERDICT = { pass: "통과", fail: "실패", timeout: "시간 초과" };
const WHEN = { true: "구현 전에 돌림", false: "첫 변경 뒤에 돌아 구현 전 상태가 아님", null: "구현 전에 돌았는지는 확인하지 못함" };
/** Each gate with what the baseline said of it. */
export const gateWords = (gates) => gates.map((g) => `${g.id} ${VERDICT[g.verdict] ?? g.verdict}`).join(", ");
/** The line of the last answer on the baseline, or none when the runner kept no record of it. */
export function baselineLine(events, codex) {
  const base = baselineIn(events);
  if (!base) return [];
  return [`- 기준선: 5단계 게이트(\`05-baseline.md\`)를 ${base.apart ? "첫 변경 뒤에 저장소가 아닌 다른 폴더에서 돌림(그 폴더가 구현 전 상태였는지는 확인하지 못함)" : WHEN[base.early]}. ${gateWords(base.gates)}`
    + `${codex ? "" : ". `omc ralph verify` 의 기준선은 이것과 다른 기록임"}`];
}
