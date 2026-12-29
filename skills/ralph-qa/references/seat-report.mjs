/**
 * seat-report: the head of a ralph-qa report, finished text from `프로브(관측):` to `반복:`, made from the verdicts
 * on record (seat-run's `report` command). A run that had its APPROVE once wrote a table of its own in place of it,
 * and no verdict line was left for the skill that had called it. The end word follows the skill's 정족수 block:
 * nothing here adds a rule. What a record cannot show comes as a flag or reads `미상`.
 *
 *   report --dir <v> --runtime claude|codex (--no-gates '<why>' | --gates <g>) [flags, see seat-run.mjs]
 *
 * A skill that planned and built before it called ralph-qa (all-in-one, ultra-init) sends this text as its own last answer:
 * --plan puts the plan's files and the cost limit on top, which summaries written by hand left out.
 * With no seat ever started there is no <v>: without --dir the report is the INCONCLUSIVE of zero seats.
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { outputState, outputText } from "./gate-evidence.mjs";
import { costLine } from "./run-cost.mjs";
import { Stop, bases, isFile, listDir, lstatOr, norm, realOr, runFolder, snapshot } from "./run-folder.mjs";
import { rows } from "./seat-answers.mjs";
import { readRun, topLevel } from "./seat-payload.mjs";
import { changedSince, readSeen } from "./seat-seen.mjs";
import { VERDICTS_KIND, answerNotes, commandLine, numberOf, readAnswers, readRecord, recordOf, repeatable, reportLines } from "./seat-verdicts.mjs";
import { countText, testCounts } from "./test-summary.mjs";

const FILE = "report.md";
const GATE = fileURLToPath(new URL("./gate-evidence.mjs", import.meta.url));
const ASKED = "asked.md";
const PAD = " ".repeat(12);
const BY_AUTHOR = ["no-flag", "self-family", "self-runtime", "model-declined"];
const BY_ENVIRONMENT = ["runtime-unknown", "cli-absent", "no-independent-model", "no-default-model", "cli-call-failed"];
const NEXT = {
  lost: "환경 복구 후 같은 플래그로 재실행. 외부 플래그를 빼고 우회하면 그 사실을 보고에 남긴다",
  none: "백본을 띄울 수 있는 세션에서 재실행",
  few: "세션 모델 좌석을 3개 이상 띄울 수 있는 환경에서 재실행",
  blockers: "잔존 blocker 를 사람에게 에스컬레이션",
  again: "같은 이슈가 세 번 나왔다. 사람에게 에스컬레이션",
};
const bad = (message) => new Stop("seat-verdict", message);
const inner = (seat) => seat.startsWith("backbone");
const cliOf = (seat) => /^external:([a-z]+)/.exec(seat)[1];

// The internal seats of the last round by the model their records show beside the session's own.
function modelsOf(kept, iter) {
  const by = { same: [], other: [], unread: [] };
  for (const a of kept) if (a.iter === iter) by[!a.model || !a.sessionModel ? "unread" : a.model === a.sessionModel ? "same" : "other"].push(a);
  return by;
}
// The seats that do not count for the quorum: those the records show on another model, and those the author names where
// the records show nothing. A run once took a set CLAUDE_CODE_SUBAGENT_MODEL for another model, though it was the same,
// and turned its APPROVE into INCONCLUSIVE.
const foreignOf = (models, told = []) => [...models.other.map((a) => a.seat), ...told.filter((s) => !models.same.some((a) => a.seat === s))];
const lastRound = (rec) => rec.values.reduce((n, v) => (v.iter <= rec.max ? Math.max(n, v.iter) : n), 0);

// The record as one map of seat -> verdict per iteration; the first value of a seat in an iteration is its verdict.
function roundsOf(values) {
  const last = values.reduce((n, v) => Math.max(n, v.iter), 0);
  return Array.from({ length: last }, (_, i) => {
    const round = new Map();
    for (const v of values) if (v.iter === i + 1 && !round.has(v.seat)) round.set(v.seat, v.verdict);
    return round;
  });
}

// What the 정족수 block asks about, counted from the record. `weak`: `<iteration>=<external seat>` of each dissent that
// did not pass the evidence filter; `foreign`: seats not on the session's model.
export function tally(values, { weak = [], foreign = [], blockers = 0 } = {}) {
  const rounds = roundsOf(values);
  const last = rounds[rounds.length - 1] || new Map();
  const seats = [...new Set(values.map((v) => v.seat))];
  const lost = seats.filter((s) => rounds.some((r, k) => !r.has(s) && rounds.slice(0, k).some((b) => b.has(s))));
  const twice = seats.filter((s) => rounds.some((r, k) => k > 0 && r.get(s) === "ERROR" && rounds[k - 1].get(s) === "ERROR"));
  const stands = (s) => rounds.map((r, k) => (weak.includes(`${k + 1}=${s}`) ? null : r.get(s))).filter((v) => v && v !== "ERROR").pop();
  const open = seats.filter((s) => !["APPROVE", undefined].includes(stands(s)));
  const session = [...last.keys()].filter((s) => inner(s) && !foreign.includes(s));
  const yes = (list) => list.filter((s) => last.get(s) === "APPROVE").length;
  const outer = seats.filter((s) => !inner(s));
  return { iters: rounds.length, seats, lost, twice, open, blockers: Math.max(blockers, open.length), exact: blockers >= open.length, session, sessionYes: yes(session),
    outer, outerYes: yes(outer), errors: [...last.values()].filter((v) => v === "ERROR").length };
}

function stopsOf(t, { max, again }) {
  return [
    !t.seats.length ? ["좌석 총합 0", "none"] : null,
    t.lost.length ? [`좌석 상실(${t.lost.join(", ")})`, "lost"] : null,
    t.twice.length ? [`동일 좌석 ERROR 2연속(${t.twice.join(", ")})`, "lost"] : null,
    t.seats.length && t.session.length < 3 ? [`세션 모델 좌석 ${t.session.length}(3 미만)`, "few"] : null,
    again ? [`같은 이슈 3번(${again})`, "again"] : null,
    t.iters >= max && t.blockers ? ["--max 소진, 미해소 blocker 잔존", "blockers"] : null,
  ].filter(Boolean);
}

const approveWord = (t, reasons) => {
  if (t.outer.length) return "APPROVE(3축)";
  return `APPROVE(모델축 미커버 — ${reasons.some((r) => BY_ENVIRONMENT.includes(r)) ? "환경" : "저자 요청"})`;
};

// { end, why, next, rerun }: the end word by the 정족수 block. `gateOk` is null without --gates; `rerun` is rerunOf().
export function endOf(t, { max, gateOk = null, rerun = null, reasons = ["no-flag"], again = null }) {
  const stops = stopsOf(t, { max, again });
  if (stops.length) return { end: "INCONCLUSIVE", why: stops.map(([w]) => w), next: [...new Set(stops.map(([, n]) => NEXT[n]))] };
  const quorum = t.sessionYes * 2 > t.session.length && !t.blockers && !t.errors;
  if (quorum && gateOk !== false) return { end: approveWord(t, reasons), why: [], next: [] };
  // nothing to fix, only passes still to be counted: the iteration is not over, so neither the limit nor a new one
  if (quorum && rerun) return { end: "ITERATE", rerun: true, why: [], next: [`반복 ${rerun.iter} 안에서 게이트를 더 돌린다(${rerun.gates.join(", ")}). 아래 run 명령을 그 횟수만큼 하나씩 부르고, gate 명령을 부른 뒤 report 를 다시 부른다. 새 반복이 아니고 한도에 세지 않는다. 이 보고로 끝내지 않는다`, ...rerun.commands] };
  // blockers left at the limit are INCONCLUSIVE above, as gate-evidence.mjs's exhausted() says
  if (t.iters >= max) return { end: quorum ? "ITERATE(한도 소진, 원인 gate)" : "ITERATE(한도 소진)", why: [], next: [] };
  return { end: "ITERATE", why: [], next: [`반복 ${t.iters + 1} 을 돈다(한도 ${max}). 이 보고로 끝내지 않는다`] };
}

function verdictText(t, { end, why, next }) {
  const outer = t.outer.length ? `외부 ${t.outerYes}/${t.outer.length}` : "외부 0";
  const all = t.seats.filter(inner).length;
  const other = all > t.session.length ? `(세션 모델 좌석만 셈, 내부 전체 ${all})` : "";
  const open = t.blockers ? `${t.blockers}${t.exact ? "" : " 이상"}${t.open.length ? `(${t.open.join(", ")})` : ""}` : "0";
  const counts = `내부 ${t.sessionYes}/${t.session.length}${other}, ${outer}, 미해소 blocker ${open}, ERROR ${t.errors}, 좌석 상실 ${t.lost.length}`;
  return [`판정: ${end} — ${why.length ? `${why.join(", ")} — ` : ""}${counts}`, ...next.map((n) => `      다음 행동: ${n}`)];
}

const pairs = (list = []) => new Map(list.map((e) => [e.slice(0, e.indexOf("=")), e.slice(e.indexOf("=") + 1)]));

function seatText(t, o, reasons) {
  const [models, parts] = [pairs(o.external), pairs(o.split)];
  const si = t.seats.filter((s) => s.startsWith("backbone-si#")).length;
  const head = `좌석(선언): 내부 ${t.seats.filter(inner).length} (출처-독립 ${si} 포함) / 외부 ${t.outer.length}`;
  const family = `— authorFamily=${o.runtime === "codex" ? "gpt" : "claude"}(runtime)`;
  if (!t.outer.length) return [`${head} (사유: ${reasons.join(", ")}) ${family}`];
  return [`${head} = ${t.outer.map(cliOf).map((c) => `${c}(${models.get(c) || "모델 미상"}${parts.has(c) ? `, 분할 ${parts.get(c)}` : ""})`).join(" · ")}`, `${PAD}${family}`];
}

const uniq = (list) => [...new Set(list.filter(Boolean))].join(" / ");
// The session's model by its name, and where that was read: a run copied "세션 모델과 같음" and added that the seats ran
// on another one. A second took itself for a model its system prompt spoke of, and called the APPROVE wrong.
function modelText({ same, other, unread }) {
  if (!same.length && !other.length && !unread.length) return "";
  if (!other.length && !unread.length) return ` · 세션 모델(${uniq(same.map((a) => a.sessionModel))}, 전사에서 잼)과 같음(정족수에 셈)`;
  const what = unread.every((a) => a.model) ? "세션 모델" : "좌석의 모델";
  return [other.length ? ` · 세션 모델(${uniq(other.map((a) => a.sessionModel))}, 전사에서 잼)과 다름(정족수에서 뺌): ${other.map((a) => `${a.seat} ${a.model}`).join(", ")}` : "",
    unread.length ? ` · 세션 모델과 같은지 확인하지 못함(${what} 이름을 전사에서 재지 못함): ${unread.map((a) => a.seat).join(", ")}` : ""].join("");
}

// The last word of the output. What a model knows of its own name is no measure of it.
const NAMES = "백본 줄의 모델 이름은 세션의 전사에서 잰 값이다. 자기가 아는 이름과 달라도 고치거나 말을 덧붙이지 않는다. 재지 못했다고 적혀 있으면 이름을 대신 적지 않는다";

function backbone(o, kept, env, models) {
  const type = uniq(kept.map((a) => a.type)) || (o.runtime === "codex" ? "역할 없음(spawn_agent)" : "Plan");
  const read = uniq(kept.map((a) => a.model));
  const strength = uniq(kept.map((a) => a.strength)) || o.strength || "미상";
  const passed = kept.length && kept.every((a) => a.inherited);
  const set = env.CLAUDE_CODE_SUBAGENT_MODEL && o.runtime === "claude" ? ` · CLAUDE_CODE_SUBAGENT_MODEL=${env.CLAUDE_CODE_SUBAGENT_MODEL}` : "";
  const how = passed && !set ? "(상속)" : models.same.length && !models.other.length && !models.unread.length ? "" : "(상속 여부 미상)";
  const model = read ? `${read}${how}` : "미상(전사에서 재지 못함)";
  return `백본(선언): type=${type} · model=${model} · strength=${passed ? `세션 상속(${strength})` : strength}${set}${modelText(models)}`;
}

// The rounds whose raw.md, which the source-independent seat reads, held text of the author's.
const authorRead = (dir, iters) => Array.from({ length: dir ? iters : 0 }, (_, i) => [i + 1, readSeen(dir, i + 1)?.author || []])
  .filter(([, a]) => a.length).map(([k, a]) => `반복 ${k} 의 raw.md 에 저자의 글이 실림: ${a.slice(0, 3).join(", ")}${a.length > 3 ? ` 외 ${a.length - 3}개` : ""}`);

function axes(t, o, kept, read) {
  const own = kept.filter((a) => a.seat.startsWith("backbone-si#") && a.given === false).map((a) => a.seat);
  const why = o["framing-broken"] || (own.length ? `${uniq(own)} 의 지시가 prepare 의 것이 아님` : read.length ? read.join(". ") : t.seats.some((s) => s.startsWith("backbone-si#")) ? null : "출처-독립 좌석 없음");
  return `독립성 축: 컨텍스트 ◐ / 프레이밍 ${why ? `⬜(${why})` : "✅"} / 모델 ${t.outer.length ? "✅" : "⬜"}`;
}

// The conjunct holds for the tree it was judged on: a file changed after the last `gate` would keep its old 참. The
// folders come from the gate's own records (evidence.md), so an old text is refused whatever its iteration number: every
// record of that iteration for a gate the text lists, each in the folder it ran in (one may have run in a copy).
async function sameTree(d, block, ctx) {
  const was = (/지문 ([0-9a-f]{64})/.exec(block[0]) || [])[1];
  const iter = Number((/반복 (\d+),/.exec(block[0]) || [])[1]);
  const ids = block.slice(1).map((l) => (/^\s+([a-z0-9][a-z0-9-]*)\s+= /.exec(l) || [])[1]);
  const file = join(d, "evidence.md");
  const runs = (isFile(file) ? rows(file) : []).filter((r) => r.kind === "observed" && r.fingerprint === was && r.iter === iter && ids.includes(r.id));
  if (!runs.length) throw bad(`gate-block.md 의 지문으로 돌린 기록이 evidence.md 에 없다: ${d}. 게이트마다 run 을 다시 하고 gate 를 돌린 뒤 report 를 부른다`);
  for (const cwd of new Set(runs.map((r) => r.cwd))) {
    const now = (await snapshot(cwd, ctx.env)).fingerprint;
    if (now !== was) throw bad(`마지막 gate 뒤에 작업 트리가 바뀌었다(${cwd}, 그때 지문 ${was.slice(0, 12)}, 지금 ${now.slice(0, 12)}). 게이트마다 run 을 다시 하고 gate 를 돌린 뒤 report 를 부른다`);
  }
}

// What the conjunct still waits for when it is reruns alone (`flaky`: a pass after a failure) and no gate fails, is
// missing or is stale: the iteration, each gate's passes left, and the commands that run them. Null otherwise. A gate runs
// again by the number of its record: PowerShell 5.1 would take the double quotes out of its command written out here.
function rerunOf(block, d, platform) {
  const gates = block.slice(1).map((l) => /^\s+([a-z0-9][a-z0-9-]*)\s+= ([a-z]+)\s(.*)$/.exec(l)).filter(Boolean);
  const flaky = gates.filter(([, , state]) => state === "flaky");
  if (!flaky.length || gates.some(([, , state]) => !["flaky", "pass", "baseline", "misleading"].includes(state))) return null;
  const iter = /반복 (\d+),/.exec(block[0])[1];
  const file = join(d, "evidence.md");
  const runs = (isFile(file) ? rows(file) : []).filter((r) => r.kind === "observed" && r.iter === Number(iter));
  const last = flaky.map(([, id]) => runs.filter((r) => r.id === id).pop()).filter(Boolean);
  const call = (command, flags, { cwd }) => commandLine(command, [["dir", d], ...flags, ["iter", iter], ["cwd", cwd]], platform, GATE);
  const commands = [...last.map((r) => call("run", [["id", r.id], ["again", r.seq]], r)), ...last.slice(0, 1).map((r) => call("gate", [["gates", gates.map(([, id]) => id).join(",")]], r))];
  return { iter, commands, gates: flaky.map(([, id, , rest]) => `${id} ${/.*같은 지문에서 (\d+)회 더/.exec(rest)[1]}회`) };
}

// Without gates nobody else runs the tests after a fix, and a run once ended in APPROVE over a test that failed. What the
// author ran is their own word: it is shown, and the quorum does not count it. One round has nothing fixed to test.
const untested = (o, iters) => !o.gates && iters > 1 && !o["author-tests"];
const testedLine = (o, iters) => (o["author-tests"] || iters > 1 ? [`저자 시험(신고, 게이트 증거 아님): ${o["author-tests"] || "미상"}`] : []);

// ---- the number of tests, before and now
// A run once reported the 7 tests of the middle of its work as the number before it, which was 1: the numbers come from
// the outputs on record, and one that cannot be read there is said to be unread.

function countsOf(r, iter) {
  if (!r) return { why: `반복 ${iter} 의 기록 없음` };
  if (r.timedOut) return { why: "시간 제한으로 끊김" };
  const state = outputState(r);
  if (state !== "same") return { why: state === "missing" ? "출력 파일 없음" : "출력 파일이 기록 뒤에 바뀜" };
  const out = outputText(r.output);
  return out.cut ? { why: "출력이 커서 다 읽지 못함" } : testCounts(out.text, r.pipesLost === true);
}

// The line for the gate `tests`: its first record of iteration 0 (the baseline, as the gate check takes it) and its last
// one of the iteration that was judged.
function testsLine(d, iter) {
  const file = join(d, "evidence.md");
  const runs = (isFile(file) ? rows(file) : []).filter((r) => r.kind === "observed" && r.id === "tests");
  if (!runs.length) return "시험: tests 게이트의 기록이 없어 수를 읽지 않음";
  const [base, last] = [runs.find((r) => r.iter === 0), runs.filter((r) => r.iter === iter).pop()];
  const other = base && last && base.cmd !== last.cmd ? ". 두 반복의 명령이 다름" : "";
  return `시험: 고치기 전 ${countText(countsOf(base, 0))}, 지금 ${countText(countsOf(last, iter))} — tests 게이트의 반복 0, ${iter} 출력에서 읽음${other}`;
}

// The gate lines: the text the last `gate` wrote, as it is, with the four lines under it, or the no-gate line.
async function gateLines(o, ctx, iters) {
  if (!o.gates) return { lines: [`게이트: 선언 없음(${o["no-gates"]})`, ...testedLine(o, iters)], ok: null, rerun: null };
  const { d } = runFolder(o.gates, ctx, ["ralph-qa-gates", "ralph-qa"]);
  const file = join(d, "gate-block.md");
  if (!isFile(file)) throw bad(`게이트 글이 없다: ${file}. gate-evidence.mjs gate 를 먼저 돌린다`);
  const block = readFileSync(file, "utf8").split("\n").filter(Boolean);
  const ok = block.some((l) => /^\s*연언항 = 참$/.test(l));
  const rerun = ok ? null : rerunOf(block, d, ctx.platform);
  if (ok || rerun) await sameTree(d, block, ctx);
  return { ok, rerun, lines: [...block, testsLine(d, Number(/반복 (\d+),/.exec(block[0])?.[1])), `게이트(신고): ${o.reported || "없음"}`, `시나리오 커버리지(선언): ${o.scenarios || "미상"}`, `정리(관측): ${o.cleaned || "미상"}`] };
}

// What has changed since the seats of the round `iter` were given the work: the names, or null when nothing on record tells.
function unseen(dir, iter, env) {
  const tree = readSeen(dir, iter)?.tree;
  try {
    return tree ? changedSince(tree, topLevel(tree.repo, env, dir)) : null;
  } catch {
    return null;
  }
}

// The gate lines and, under them, what the seats did not see. The gate's own `(판정 시점과 같음)` speaks of the tree the last
// `gate` ran on; a file changed after the last verdict, with the gate run again, would read as judged.
function heldToSeats(dir, iter, lines, env) {
  const names = dir && iter ? unseen(dir, iter, env) : [];
  if (!names) return { lines, note: `반복 ${iter} 의 좌석이 본 작업 트리의 기록이 없거나 저장소를 읽지 못해(기록은 verdicts --from 이 남김) 그 뒤에 바뀐 파일이 있는지 확인하지 못함` };
  if (!names.length) return { lines, note: null };
  const shown = names.slice(0, 5).map((n) => n.replace(/[\r\n]/g, " ")).join(", ") + (names.length > 5 ? ` 외 ${names.length - 5}개` : "");
  return { lines: [...lines.map((l) => l.replace("(판정 시점과 같음)", "(마지막 gate 때와 같음, 좌석이 본 것과 다름)")), `좌석이 보지 않은 변경 있음: ${shown} — 반복 ${iter} 의 좌석이 입력을 받은 뒤 바뀜`], note: null };
}

// A name in angle brackets that a skill's text left to be filled in. A run once sent `<g>` as it stood, and its last
// answer said so. `List<T>` in a reason is none.
const HOLE = /(?<![\p{L}\p{N}_])<\p{L}[^<>=/]*>/gu;
function unfilled(o, ctx) {
  const holes = Object.entries(o).filter(([, v]) => [v].flat().some((x) => String(x).match(HOLE)));
  if (!holes.length) return;
  const known = new Map([["<g>", o.gates], ["<v>", o.dir]].filter(([, p]) => p && !String(p).match(HOLE)).map(([k, p]) => [k, ctx.platform === "win32" ? p.replace(/\\/g, "/") : p]));
  const fill = (v) => String(v).replace(HOLE, (h) => known.get(h) ?? h);
  const flags = Object.entries(o).flatMap(([k, v]) => [v].flat().map((x) => [k, fill(x)]));
  const left = [...new Set(flags.flatMap(([, v]) => v.match(HOLE) || []))];
  const what = `채우지 않은 자리표시가 있다: ${holes.map(([k, v]) => `--${k} 의 ${[...new Set([v].flat().join(" ").match(HOLE))].join(", ")}`).join(". ")}`.slice(0, 400);
  if (!left.length && !flags.every(([, v]) => repeatable(v, ctx.platform))) throw bad(`${what}. ${[...known].map(([k, p]) => `${k} 는 ${p}`).join(", ")} 다. 그 값을 넣고, 따옴표가 든 글은 따옴표 없이 적어 다시 부른다`);
  throw bad(left.length ? `${what}. ${left.join(", ").slice(0, 200)} 자리에 실제 값을 넣어 다시 부른다. 자리표시가 아니라 글이면 꺾쇠를 빼고 적는다` : `${what}. 이 명령으로 다시 부른다: ${commandLine("report", flags, ctx.platform)}`);
}

// A value that says there is nothing to put there ("없음", "-", "N/A"), whole: "정리할 것 없음" and "해당 없음(계획 검토)" are
// words of their own. The words are front-qa-report.mjs's. Given for a reason it passed for one: --no-gates "없음" made a
// report without gates and --user-decides "없음" ended a run with rounds left.
const NOTHING = /^[\s"'`([]*(?:(?:(?:해당|(?:사용자의? ?)?답)[이은]? ?(?:사항 ?)?)?없(?:음|었음|습니다|다)|none|no|n\/?a|not applicable|null|undefined|nothing|false|[-\u2013\u2014]*)[\s"'`)\].!]*$/i;
export const nothing = (v) => typeof v === "string" && NOTHING.test(v);
// The flags such a value is taken out of. The others show it as it is, or a check of their own refuses it.
const NEEDS_WORDS = ["no-gates", "user-decides", "cleaned", "author-tests", "framing-broken", "same-issue", "plan-by", "probe", "sent"];
const filled = (o) => Object.fromEntries(Object.entries(o).filter(([k, v]) => !NEEDS_WORDS.includes(k) || !nothing(v)));

function checked(o, given) {
  if (!o.gates && given["no-gates"] !== undefined && !o["no-gates"]) throw bad(`--no-gates 의 "${given["no-gates"]}" 는 까닭이 아니다. 게이트를 돌렸으면 --gates '<게이트 기록 폴더>' 로 부르고, 돌리지 않았으면 그 까닭(예: 문서 검토, 사용자가 --gates 를 주지 않음)을 적는다`);
  if (!["claude", "codex"].includes(o.runtime)) throw bad(`--runtime 은 claude 나 codex 다: ${String(o.runtime).slice(0, 40)}`);
  if (Boolean(o.gates) === Boolean(o["no-gates"])) throw bad("--gates <게이트 기록 폴더> 나 --no-gates '<까닭>' 가운데 하나를 준다");
  if (o.gates && o["author-tests"]) throw bad("--author-tests 는 --no-gates 와 함께 준다. --gates 면 게이트 기록이 그 자리를 맡는다");
  const reasons = o.reason || ["no-flag"];
  const odd = reasons.filter((r) => ![...BY_AUTHOR, ...BY_ENVIRONMENT].includes(r));
  if (odd.length) throw bad(`--reason 은 사유 토큰 9종 가운데 하나다: ${odd.join(", ").slice(0, 80)}`);
  for (const [k, v] of Object.entries(o)) if ([v].flat().some((x) => /[\r\n]/.test(String(x)))) throw bad(`--${k} 는 한 줄이다`);
  return reasons;
}

// A seat a flag names is one on record, of the kind the flag is for: --unproven on an internal seat would lift a blocker.
function named(o, values) {
  const at = (seat, iter = null) => values.some((v) => v.seat === seat && (iter === null || (v.iter === iter && ["ITERATE", "REJECT"].includes(v.verdict))));
  for (const u of o.unproven || []) {
    const [, k, seat] = /^([1-9]\d{0,2})=(external:.+)$/.exec(u) || [];
    if (!seat || !at(seat, Number(k))) throw bad(`--unproven 은 '<반복>=<외부 좌석>' 이고, 그 반복에 ITERATE 나 REJECT 를 낸 좌석이다: ${u.slice(0, 80)}`);
  }
  for (const s of o["not-session"] || []) if (!inner(s) || !at(s)) throw bad(`--not-session 은 기록에 있는 내부 좌석이다: ${s.slice(0, 80)}`);
  const seated = new Set(values.filter((v) => !inner(v.seat)).map((v) => cliOf(v.seat)));
  for (const [c, n] of pairs(o.split)) if (!seated.has(c) || !/^[1-9]\d?$/.test(n)) throw bad(`--split 은 기록에 있는 외부 좌석의 '<cli>=<부분의 수>' 다: ${`${c}=${n}`.slice(0, 80)}`);
}

// Whether the text `by` names the path `p` already, whole: a longer path that holds it is another one.
const names = (by, p) => by.split(p).some((before, i, all) => i < all.length - 1 && /(?:^|[\s,(`'"])$/.test(before) && !/^[\w./\\-]/.test(all[i + 1]));

// The lines on top for a skill that has planned: its files, which must be there, and on Claude Code the cost limit of the
// build. `plan-by` stands before the paths when another way than ralplan made the plan.
function callerLines(o, env) {
  if (!o.plan && o["plan-by"]) throw bad("--plan-by 는 --plan 과 함께 준다");
  if (!o.plan) return [];
  const gone = o.plan.filter((p) => !isFile(resolve(p)));
  if (gone.length) throw bad(`--plan 의 파일이 없다: ${gone.join(", ").slice(0, 300)}. 계획 파일의 절대 경로를 준다`);
  const at = o.plan.map((p) => dirname(resolve(p))).find((d) => /[\\/]\.omc[\\/]plans$/.test(d));
  const by = (o["plan-by"] || "").replace(/^계획:\s*|[\s,]+$/g, "");
  return [`계획: ${[by, ...new Set(o.plan.filter((p) => !names(by, p)))].filter(Boolean).join(", ")}`, ...(o.runtime === "claude" ? [costLine(at ? dirname(dirname(at)) : process.cwd(), env)] : [])];
}

// What is still to be given, asked for here while <v> is still there: a run that removed it first could not make the
// report again.
function todoOf(o, iters) {
  const again = "보고를 옮기고 <v> 를 cleanup 하기 전에";
  if (untested(o, iters)) return `\`저자 시험\` 이 미상이다. ${again} ${TESTED}그리고 다시 부른다`;
  if (!o.gates) return null;
  if (!o.cleaned) return `\`정리(관측)\` 이 미상이다. ${again} --cleaned '<게이트 기록 폴더를 누가 어떻게 지우는지>' 를 더해 다시 부른다. <v> 를 지우면 보고를 다시 만들 수 없다`;
  return !o.plan && o.cleaned.includes("호출자가 지움") ? `all-in-one 이나 ultra-init 이 불렀으면 ${again} --plan '<계획 파일>' 을 파일마다 더해 다시 부른다. 마지막 답의 \`계획:\` 줄이 된다. 다른 스킬이 불렀으면 그대로 둔다` : null;
}

// The same issue in three rounds needs three rounds on record: given after the first one it ended a run with rounds left.
function tooSoon(o, rec) {
  const rounds = new Set(rec.values.map((v) => v.iter)).size;
  return o["same-issue"] && rounds < 3 ? `--same-issue 를 받지 않았다. 같은 이슈가 서로 다른 반복 3번에 나왔을 때만 쓰는데 판정이 기록된 반복은 ${rounds}회다` : null;
}

function noted(kept, t, o, models) {
  const own = kept.filter((a) => a.given === false).map((a) => `반복 ${a.iter} ${a.seat}`);
  const saved = kept.filter((a) => a.saved).map((a) => `반복 ${a.iter} ${a.seat}`);
  return [
    ...answerNotes(kept),
    o.blockers !== undefined && Number(o.blockers) < t.open.length ? `--blockers ${o.blockers} 가 풀지 않은 좌석의 수(${t.open.length})보다 작아 쓰지 않았다` : null,
    ...(o["not-session"] || []).filter((s) => models.same.some((a) => a.seat === s)).map((s) => `--not-session ${s} 는 쓰지 않았다. 기록의 모델이 세션 모델과 같다`),
    o.model && !kept.some((a) => a.model) ? `--model ${o.model} 은 쓰지 않았다. 전사에서 잰 이름이 아니다` : null,
    own.length ? `prepare 가 낸 한 줄이 아닌 지시를 받은 좌석: ${own.join(", ")}` : null,
    saved.length ? `답을 저자가 저장한 파일로 받은 좌석(하위 에이전트 기록 없음): ${saved.join(", ")}` : null,
    t.outer.length === 0 || t.exact || !t.open.some((s) => !inner(s)) ? null : "외부 좌석의 반대가 실증 필터를 못 넘으면 --unproven '<반복>=<좌석>' 으로 준다",
  ].filter(Boolean);
}

// The lines a seat writes in a fixed form for the report to gather. `decide`: two rules that cannot both be kept (the
// preamble of seat-files.mjs), which no seat blocks on and the user alone can settle.
const LINES = {
  weak: { form: /^(?:[\s>+-]|\*\s)*([*`]*)시험 약점\(참고\)([*`]*)\s*[:\uff1a]([*`]+(?=\s))?(\s*)(\S.*?)\s*$/, name: "시험 약점(참고)", gone: "고쳐졌는지 확인하지 않음" },
  decide: { form: /([*`]*)두 기준이 부딪침[.\s*`]*사용자가 정할 것([*`]*)\s*[:\uff1a]([*`]+(?=\s))?(\s*)(?!<이쪽>|없음[.\s*`]*$)(\S.*?)\s*$/, name: "사용자가 정할 것(두 기준이 부딪침)", gone: "풀렸는지 확인하지 않음" },
};

// What a line says in one of those forms, or undefined. The marks round the label go (`**시험 약점(참고):** ...`, or one pair
// round the whole line); a mark that opens the text itself (`a.mjs:1`) stays.
function saidIn(line, form) {
  const m = form.exec(line);
  if (!m) return undefined;
  const [, open, before, after, gap, said] = m, shut = [...open].reverse().join("");
  if (!open || before || after) return said;
  if (!gap && said.startsWith(shut)) return said.slice(shut.length);
  return said.endsWith(shut) ? said.slice(0, -shut.length).trim() : said;
}

// The lines of one form (weak spots of the tests by TEST_AGAIN, or what the user is to decide), each once, by the last answer that
// names it: nothing blocks on them, so the report is the only place left that says so. One no answer of the last round
// `last` names may be mended since: it says that nobody looked.
function gathered(dir, kept, last, { form, name, gone }) {
  const seen = new Map();
  for (const a of kept) {
    for (const l of readFileSync(join(dir, a.file), "utf8").split(/\r?\n/)) {
      const what = saidIn(l, form);
      if (what && !(seen.get(what)?.iter > a.iter)) seen.set(what, a);
    }
  }
  return [...seen].map(([what, a]) => `${name}, 반복 ${a.iter} ${a.seat}${a.iter < last ? `(마지막 반복의 답에 없음. ${gone})` : ""}: ${what}`);
}

// Whether the run <v> has been sent back for `what` before; the first time writes it down.
function askedBefore(dir, what) {
  const file = join(dir, ASKED);
  if (isFile(file) && readFileSync(file, "utf8").split("\n").includes(what)) return true;
  appendFileSync(file, `${what}\n`, { mode: 0o600 });
  return false;
}

const DAY_MS = 24 * 60 * 60 * 1000;
// The gate folders with a run in the judged repo within a day, each with the last result of every gate. Without gates the
// report shows none of them, a failure neither.
function gatesOnRecord(dir, iter, ctx) {
  const repo = readSeen(dir, iter)?.tree?.repo;
  if (!repo) return [];
  const top = norm(ctx, realOr(repo));
  const here = (r) => r.kind === "observed" && `${norm(ctx, realOr(String(r.cwd)))}${sep}`.startsWith(`${top}${sep}`) && Date.now() - Date.parse(r.startedAt) < DAY_MS;
  const folders = bases(ctx).known.flatMap((base) => listDir(base).filter((n) => /^ralph-qa-gates\.[A-Za-z0-9]+$/.test(n)).map((n) => join(base, n)));
  return folders.map((d) => ({ d, runs: isFile(join(d, "evidence.md")) ? rows(join(d, "evidence.md")).filter(here) : [] })).filter((x) => x.runs.length)
    .map(({ d, runs }) => ({ d, last: [...new Map(runs.map((r) => [r.id, r])).values()].map((r) => `${r.id} 반복 ${r.iter} ${r.verdict}`).join(", ") }));
}

// --no-gates beside gates on record is sent back once: the caller may have run them for something else. The report then says
// that they are there. A run with no seat has nothing to pass.
function besideGates(o, ctx, dir, iter) {
  const found = o.gates || !dir || !iter ? [] : gatesOnRecord(dir, iter, ctx);
  if (!found.length) return null;
  const shown = found.map((x) => `${x.d}(${x.last})`).join(", ");
  if (!askedBefore(dir, "no-gates")) throw bad(`--no-gates 라고 했는데 이 저장소에서 하루 안에 게이트를 돌린 기록이 있다: ${shown}. 이 검토의 게이트면 --no-gates 를 빼고 --gates '<그 폴더>' --cleaned '<그 폴더의 정리>' 로 부른다. 떨어진 게이트가 있으면 고치고 게이트를 다시 돌린다. 다른 일의 기록이면 같은 명령을 그대로 다시 부른다`);
  return `이 저장소에서 게이트를 돌린 기록이 있으나 이 보고에 쓰지 않음(--no-gates): ${found.map((x) => `${basename(x.d)}(${x.last})`).join(", ")}`;
}

// The gate flag of the report: the no-gate reason prepare was given for <d>, or what the author fills in. `say` goes with
// a reason that no command can repeat.
function gateFlag(why, platform) {
  if (why && !nothing(why)) return repeatable(why, platform) ? { flags: [["no-gates", why]], rest: "", say: "" } : { flags: [["no-gates", "<까닭>"]], rest: "", say: ". <까닭> 에는 앞에서 준 --no-gates 의 까닭을 따옴표 없이 적는다" };
  return { flags: [], say: "", rest: " (--no-gates '<까닭>' 이나 --gates '<g>' --cleaned '<게이트 기록 폴더의 정리>' 를 더한다)" };
}

// The runtime of this session; with the ids of both in the environment only the author knows which one it is.
function runtimeIn(env) {
  if (env.CODEX_THREAD_ID && env.CLAUDE_CODE_SESSION_ID) return "<지금 도는 런타임: claude 나 codex>";
  return env.CODEX_THREAD_ID ? "codex" : "claude";
}

const RETEST = "코드나 시험을 고쳤으면 prepare 앞에 저장소의 문서나 매니페스트에 적힌 시험 명령을 시간 제한을 두고 한 번 돌린다(--gates 면 대신 게이트를 다시 돌린다). 떨어지면 고치고, 고칠 수 없으면 그 출력을 새 <d> 의 author-tests.md 로 저장해 spec.md 에 review <경로> 줄로 넣는다";
const TESTED = "report 에 --author-tests '<마지막으로 돌린 시험 명령과 종료 코드, 또는 돌리지 않은 까닭>' 을 더한다. ";

const SCOPE = "요청 범위를 넘었다는 blocker 는 변경을 요청대로 좁혀 푼다. 저자가 쓴 계획의 문장은 요청이 아니므로 좁혀도 계획 위반이 아니다. 계획과 달라진 점은 보고에 적는다";
// A run stopped at 1/5 and asked the user to turn away a blocker whose fact was not what the file held.
const MISREAD = "blocker 가 든 사실이 파일의 글자와 다르면 제품을 고치지 않는다. 기각하거나 사용자에게 묻지도 않고 그대로 다음 반복을 돈다. prepare 가 그 좌석이 인용한 줄의 지금 글자를 그 좌석의 지시에 넣고, 그 좌석이 다시 판정한다. 명령의 결과가 다르면 gate-evidence.mjs run 으로 돌린 기록(evidence.md)과 출력 파일을 spec.md 에 gate <경로> 줄로 넣는다";

// The next round: a text, then the commands in their order.
function goOn(o, ctx, dir, t, { run, flags, say, outside = "" }) {
  const call = (command, list) => commandLine(command, list, ctx.platform);
  return [`${outside}blocker 만 고치고 다음 반복(${t.iters + 1})을 돈다. ${SCOPE}. ${MISREAD}. ${RETEST}. 차례로 부른다. 새 <d> 에 short.md 와 spec.md 를 쓴 뒤 prepare 를 부르고, 앞에서 준 --agents, --lens, --author-file, --adversarial 을 같게 준다${say}`,
    call("cleanup", [["dir", o.from || "<d>"]]), call("init", []), call("prepare", [["dir", "<새 d>"], ["repo", run.repo || "<저장소>"], ["base", run.base || "<기준>"], ["id", "<새 id>"], ["verdicts", dir], ...flags])];
}

// What to call after `verdicts`, by the record it leaves: a text, then the commands in their order.
export function nextStep(o, ctx, dir) {
  const rec = readRecord(dir);
  const foreign = foreignOf(modelsOf(readAnswers(dir), lastRound(rec)));
  const t = tally(rec.values.filter((v) => v.iter <= rec.max), { foreign });
  const run = o.from ? readRun(o.from) : {};
  const { flags, rest, say } = gateFlag(run.nogates, ctx.platform);
  const call = (command, list) => commandLine(command, list, ctx.platform);
  const ending = [call("cleanup", [["dir", o.from || "<d>"]]), call("report", [["dir", dir], ["runtime", runtimeIn(ctx.env)], ...flags]) + rest, call("cleanup", [["dir", dir]])];
  const last = `${t.iters > 1 ? `--gates 가 아니면 ${TESTED}` : ""}report 의 글을 보고에 옮긴 뒤 마지막 명령을 부른다${say}`;
  if (foreign.length && t.session.length < 3) return [`세션 모델과 다른 모델로 돈 좌석(${foreign.join(", ")})을 빼면 세션 모델 좌석이 3 미만이다. 차례로 부른다. ${last}`, ...ending];
  if (t.lost.length || t.session.length < 3) return [`problems 의 좌석에 답이 있으면 같은 --iter 로 마저 적는다. 끝내 없으면 차례로 부른다. ${last}`, ...ending];
  const outside = t.outer.length ? "" : "외부 좌석을 앉혔으면 그 판정을 먼저 --seat 로 적는다. ";
  if (endOf(t, { max: rec.max }).end !== "ITERATE") return [`${outside}고칠 것이 없거나 한도다. 파일을 더 고치지 않고 남은 blocker 는 보고에 적는다. 차례로 부른다. ${last}`, ...ending];
  return goOn(o, ctx, dir, t, { run, flags, say, outside });
}

// How many rounds of the record <v>, those given up too, no report tells of: none once report.md was written after the last.
export function untold(dir) {
  const [record, told] = [recordOf(dir), join(dir, FILE)].map((p) => lstatOr(p)?.mtimeMs);
  if (record === undefined || told >= record) return 0;
  const { values, dropped } = readRecord(dir);
  return new Set(values.map((v) => v.iter)).size + dropped.length;
}

// A round that ends in ITERATE with rounds left is no end: a run once stopped at 2/5 and handed the user a blocker it could
// have fixed by keeping to the request. Only what the user alone can give ends it here, with the reason in the verdict.
function notOver(o, ctx, dir, t, end, { notes, max, soon }) {
  const answer = new Map(readAnswers(dir).map((a) => [a.seat, `${a.seat} 의 답 ${join(dir, a.file)}`]));
  const left = t.blockers ? `미해소 blocker 가 있다(${t.open.map((s) => answer.get(s) || s).join(", ") || t.blockers})` : "정족수의 항이 모두 참이 아니다";
  const next = end.rerun ? end.next : goOn(o, ctx, dir, t, { run: {}, ...gateFlag(o["no-gates"], ctx.platform) });
  const message = end.rerun ? "아직 끝나지 않았다. 보고를 내지 않는다. next 대로 게이트를 더 돌린다"
    : `아직 끝나지 않았다(반복 ${t.iters}/${max}). ${soon ? `${soon}. ` : ""}${left}. 보고를 내지 않는다. 여기서 끝내거나 사용자에게 고르게 하지 않고 next 대로 고쳐 다음 반복을 돈다. ${SCOPE}. 사용자만 줄 수 있는 것(승인, 권한, 자료, 서로 부딪치는 요청의 결정)이 없으면 풀 수 없는 blocker 가 남았을 때만 같은 명령에 --user-decides '<까닭>' 을 더해 끝낸다${o["user-decides"] ? `. 받은 까닭("${o["user-decides"]}")은 blocker 마다 저자가 고칠 수 있는지 본 뒤에만 쓴다. 모두 고칠 수 없으면 같은 명령을 그대로 다시 부른다` : ""}`;
  return [{ ok: false, stop: "not-over", end: end.end, message, next, notes }, 3, dir];
}

// The end the user's own part gives a run with rounds left; it passes no gate. Only once this round has been sent back with
// its blockers (notOver): what the author can mend is not the user's to decide.
const waits = (o, dir, iter, end) => (end.end === "ITERATE" && !end.rerun && askedBefore(dir, `not-over ${iter}`) && o["user-decides"]
  ? { end: "ITERATE(사용자 결정 대기)", why: [o["user-decides"]], next: ["사용자의 답을 받은 뒤 다시 부른다. 통과가 아니다"] } : end);

export async function report(given, ctx) {
  unfilled(given, ctx);
  const o = filled(given);
  const reasons = checked(o, given);
  const dir = o.dir ? runFolder(o.dir, ctx, [VERDICTS_KIND]).d : null;
  const rec = dir ? readRecord(dir) : { max: numberOf("max", o.max) ?? 5, values: [], unread: 0 };
  const kept = dir ? readAnswers(dir) : [];
  named(o, rec.values);
  // the limit ends the loop: an iteration past it changes no end word
  const models = modelsOf(kept, lastRound(rec));
  const t = tally(rec.values.filter((v) => v.iter <= rec.max), { weak: o.unproven, foreign: foreignOf(models, o["not-session"]), blockers: numberOf("blockers", o.blockers, 0) ?? 0 });
  const gate = await gateLines(o, ctx, t.iters);
  const soon = tooSoon(o, rec);
  const end = waits(o, dir, t.iters, endOf(t, { max: rec.max, gateOk: gate.ok, rerun: gate.rerun, reasons, again: soon ? null : o["same-issue"] }));
  const notes = [soon, ...noted(kept, t, o, models)].filter(Boolean);
  if (end.end === "ITERATE") return notOver(o, ctx, dir, t, end, { notes, max: rec.max, soon });
  const last = rec.values.reduce((n, v) => Math.max(n, v.iter), 0);
  const beside = besideGates(o, ctx, dir, last);
  const { seatLines, countLine, problems } = reportLines(rec);
  const held = heldToSeats(dir, last, gate.lines, ctx.env);
  const asked = t.outer.length || reasons.some((r) => r !== "no-flag");
  const text = [
    ...callerLines(o, ctx.env), `프로브(관측): ${o.probe || (asked ? "미상" : "미실행 (외부 플래그 없음)")}`, `선택(관측): ${o.choice || "없음"}`,
    ...seatText(t, o, reasons), ...seatLines,
    `외부 전송(선언): ${(o.sent || "").replace(/^외부 전송\(선언\): /, "") || (t.outer.length ? "미상" : "없음")}`,
    backbone(o, kept, ctx.env, models), axes(t, o, kept, authorRead(dir, t.iters)), ...held.lines, ...verdictText(t, end), countLine,
    ...[...problems, ...[held.note, beside].filter(Boolean), ...notes, ...(dir ? [LINES.decide, LINES.weak].flatMap((x) => gathered(dir, kept, t.iters, x)) : [])].map((p) => `알림: ${p}`),
  ];
  if (dir) writeFileSync(join(dir, FILE), `${text.join("\n")}\n`, { mode: 0o600 });
  const todo = todoOf(o, t.iters);
  return [{ ok: true, end: end.end, text, file: dir ? join(dir, FILE) : null, ...(todo ? { todo } : {}), note: NAMES }, 0, dir];
}
