/**
 * seat-report: the head of a ralph-qa report, finished text from `프로브(관측):` to `반복:`, made from the verdicts
 * on record (seat-run's `report` command). A run that had its APPROVE once wrote a table of its own in place of it,
 * and no verdict line was left for the skill that had called it. The end word follows the skill's 정족수 block:
 * nothing here adds a rule. What a record cannot show comes as a flag or reads `미상`.
 *
 *   report --dir <v> --runtime claude|codex (--no-gates '<why>' | --gates <g>) [flags, see seat-run.mjs]
 *
 * With no seat ever started there is no <v>: without --dir the report is the INCONCLUSIVE of zero seats.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Stop, isFile, runFolder, snapshot } from "./run-folder.mjs";
import { rows } from "./seat-answers.mjs";
import { VERDICTS_KIND, answerNotes, numberOf, readAnswers, readRecord, reportLines } from "./seat-verdicts.mjs";

const FILE = "report.md";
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

// { end, why, next }: the end word by the 정족수 block. `gateOk` is null without --gates; `rerun` is rerunOf().
export function endOf(t, { max, gateOk = null, rerun = null, reasons = ["no-flag"], again = null }) {
  const stops = stopsOf(t, { max, again });
  if (stops.length) return { end: "INCONCLUSIVE", why: stops.map(([w]) => w), next: [...new Set(stops.map(([, n]) => NEXT[n]))] };
  const quorum = t.sessionYes * 2 > t.session.length && !t.blockers && !t.errors;
  if (quorum && gateOk !== false) return { end: approveWord(t, reasons), why: [], next: [] };
  // nothing to fix, only passes still to be counted: the iteration is not over, so neither the limit nor a new one
  if (quorum && rerun) return { end: "ITERATE", why: [], next: [`반복 ${rerun.iter} 안에서 같은 --iter 로 run 을 더 돌린다(${rerun.gates.join(", ")}). 그 뒤 gate 와 report 를 다시 부른다. 새 반복이 아니고 한도에 세지 않는다. 이 보고로 끝내지 않는다`] };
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
function backbone(o, kept, env) {
  const type = uniq(kept.map((a) => a.type)) || (o.runtime === "codex" ? "역할 없음(spawn_agent)" : "Plan");
  const model = uniq(kept.map((a) => a.model)) || o.model || "미상";
  const strength = uniq(kept.map((a) => a.strength)) || o.strength || "미상";
  const passed = kept.length && kept.every((a) => a.inherited);
  const set = env.CLAUDE_CODE_SUBAGENT_MODEL && o.runtime === "claude" ? ` · CLAUDE_CODE_SUBAGENT_MODEL=${env.CLAUDE_CODE_SUBAGENT_MODEL}` : "";
  return `백본(선언): type=${type} · model=${model}${passed && !set ? "(상속)" : "(상속 여부 미상)"} · strength=${passed ? `세션 상속(${strength})` : strength}${set}`;
}

function axes(t, o, kept) {
  const own = kept.filter((a) => a.seat.startsWith("backbone-si#") && a.given === false).map((a) => a.seat);
  const why = o["framing-broken"] || (own.length ? `${uniq(own)} 의 지시가 prepare 의 것이 아님` : t.seats.some((s) => s.startsWith("backbone-si#")) ? null : "출처-독립 좌석 없음");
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
// missing or is stale: the iteration and each gate's passes left. Null otherwise.
function rerunOf(block) {
  const gates = block.slice(1).map((l) => /^\s+([a-z0-9][a-z0-9-]*)\s+= ([a-z]+)\s(.*)$/.exec(l)).filter(Boolean);
  const flaky = gates.filter(([, , state]) => state === "flaky");
  if (!flaky.length || gates.some(([, , state]) => !["flaky", "pass", "baseline", "misleading"].includes(state))) return null;
  return { iter: /반복 (\d+),/.exec(block[0])[1], gates: flaky.map(([, id, , rest]) => `${id} ${/.*같은 지문에서 (\d+)회 더/.exec(rest)[1]}회`) };
}

// The gate lines: the text the last `gate` wrote, as it is, with the three lines under it, or the no-gate line.
async function gateLines(o, ctx) {
  if (!o.gates) return { lines: [`게이트: 선언 없음(${o["no-gates"]})`], ok: null, rerun: null };
  const { d } = runFolder(o.gates, ctx, ["ralph-qa-gates", "ralph-qa"]);
  const file = join(d, "gate-block.md");
  if (!isFile(file)) throw bad(`게이트 글이 없다: ${file}. gate-evidence.mjs gate 를 먼저 돌린다`);
  const block = readFileSync(file, "utf8").split("\n").filter(Boolean);
  const ok = block.some((l) => /^\s*연언항 = 참$/.test(l));
  const rerun = ok ? null : rerunOf(block);
  if (ok || rerun) await sameTree(d, block, ctx);
  return { ok, rerun, lines: [...block, `게이트(신고): ${o.reported || "없음"}`, `시나리오 커버리지(선언): ${o.scenarios || "미상"}`, `정리(관측): ${o.cleaned || "미상"}`] };
}

function checked(o) {
  if (!["claude", "codex"].includes(o.runtime)) throw bad(`--runtime 은 claude 나 codex 다: ${String(o.runtime).slice(0, 40)}`);
  if (Boolean(o.gates) === Boolean(o["no-gates"])) throw bad("--gates <게이트 기록 폴더> 나 --no-gates '<까닭>' 가운데 하나를 준다");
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

function noted(kept, t, o) {
  const own = kept.filter((a) => a.given === false).map((a) => `반복 ${a.iter} ${a.seat}`);
  const saved = kept.filter((a) => a.saved).map((a) => `반복 ${a.iter} ${a.seat}`);
  return [
    ...answerNotes(kept),
    o.blockers !== undefined && Number(o.blockers) < t.open.length ? `--blockers ${o.blockers} 가 풀지 않은 좌석의 수(${t.open.length})보다 작아 쓰지 않았다` : null,
    own.length ? `prepare 가 낸 한 줄이 아닌 지시를 받은 좌석: ${own.join(", ")}` : null,
    saved.length ? `답을 저자가 저장한 파일로 받은 좌석(하위 에이전트 기록 없음): ${saved.join(", ")}` : null,
    t.outer.length === 0 || t.exact || !t.open.some((s) => !inner(s)) ? null : "외부 좌석의 반대가 실증 필터를 못 넘으면 --unproven '<반복>=<좌석>' 으로 준다",
  ].filter(Boolean);
}

export async function report(o, ctx) {
  const reasons = checked(o);
  const dir = o.dir ? runFolder(o.dir, ctx, [VERDICTS_KIND]).d : null;
  const rec = dir ? readRecord(dir) : { max: numberOf("max", o.max) ?? 5, values: [], unread: 0 };
  const kept = dir ? readAnswers(dir) : [];
  named(o, rec.values);
  // the limit ends the loop: an iteration past it changes no end word
  const t = tally(rec.values.filter((v) => v.iter <= rec.max), { weak: o.unproven, foreign: o["not-session"], blockers: numberOf("blockers", o.blockers, 0) ?? 0 });
  const gate = await gateLines(o, ctx);
  const end = endOf(t, { max: rec.max, gateOk: gate.ok, rerun: gate.rerun, reasons, again: o["same-issue"] });
  const { seatLines, countLine, problems } = reportLines(rec);
  const asked = t.outer.length || reasons.some((r) => r !== "no-flag");
  const text = [
    `프로브(관측): ${o.probe || (asked ? "미상" : "미실행 (외부 플래그 없음)")}`, `선택(관측): ${o.choice || "없음"}`,
    ...seatText(t, o, reasons), ...seatLines,
    `외부 전송(선언): ${(o.sent || "").replace(/^외부 전송\(선언\): /, "") || (t.outer.length ? "미상" : "없음")}`,
    backbone(o, kept, ctx.env), axes(t, o, kept), ...gate.lines, ...verdictText(t, end), countLine,
    ...[...problems, ...noted(kept, t, o)].map((p) => `알림: ${p}`),
  ];
  if (dir) writeFileSync(join(dir, FILE), `${text.join("\n")}\n`, { mode: 0o600 });
  return [{ ok: true, end: end.end, text, file: dir ? join(dir, FILE) : null }, 0, dir];
}
