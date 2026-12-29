/**
 * uqa-report: the report of an ultraqa run, written from its records. uqa-run.mjs cleanup saves it whole in a file that
 * outlives the run folder and prints a short text to send, which names that file: a model sent a long text retold, and
 * what it left out was gone with the folder. What only the model knows it leaves in the run folder's notes.md (JSON,
 * the keys of NOTES); a key it left out reads "기록 없음" and stops nothing.
 *
 *   treeFiles(snap, base, env)        { path: { hash, untracked } } of what differs from the commit `base`, or null
 *   readNotes(d)                      { notes, problem, saidNone }: notes.md as lists of lines; an unreadable file is
 *                                     no notes. saidNone: the keys it gives as [], so there was none
 *   buildReport(run)                  { short(lastLine), full, missing, blank }: the text to send, the whole report, the
 *                                     NOTES keys it wants and lacks, and those of them that [] answers
 *   reportPlaces(d, ctx)              the files the report of run folder d may be in, the first the one to use
 *   savedReport(places)               { file, short } of a report an earlier cleanup saved, or null
 *   saveReport(places, made, ctx)     { file, short }, or a stop naming why it could not be written
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readlinkSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { Stop, hashFile, lstatOr, readyBase, spawnFiles } from "./run-folder.mjs";

export const NOTES = {
  criteria: "<성공 기준과 목표 명령을 찾은 근거>",
  boundary: "<적용한 안전 경계 한 문장>",
  diagnosis: ["<실패마다 한 문장: 근본 원인과 사용자 영향>"],
  fixes: ["<고침마다 한 문장: 바꾼 것과 까닭. 되돌린 실험도>"],
  harness: ["<제품이 아니라 하네스의 잘못이던 실패마다 한 문장: 행 번호와 고친 것>"],
  risks: ["<위험마다 한 문장>"],
  decide: ["<정하거나 할 일마다 한 문장>"],
  reported: ["<실행기 없이 손으로 돌린 명령마다 한 문장: 명령과 결과>"],
};
const NONE = "기록 없음";
const MAX_FILES = 30;

// ---- what the work tree had and has

// As run-folder.mjs hashes an untracked entry, so a file added to the index keeps its hash.
function hashOf(p) {
  const st = lstatOr(p);
  try {
    if (st?.isSymbolicLink()) return createHash("sha256").update(`link\0${readlinkSync(p)}`).digest("hex");
    if (st?.isFile()) return hashFile(createHash, p);
  } catch {
    return "unreadable";
  }
  return st ? "other" : "gone";
}

export function treeFiles(snap, base, env) {
  if (!snap.git) return null;
  const names = base ? ["diff", "--name-only", "-z", "--no-renames", "--no-ext-diff", base, "--"] : ["ls-files", "-z"];
  const r = spawnFiles("git", ["-c", "core.fsmonitor=false", "-C", snap.root, ...names], { cwd: existsSync(homedir()) ? homedir() : tmpdir(), env, maxBuffer: 1 << 30, windowsHide: true });
  if (r.status !== 0) return null;
  const tracked = String(r.stdout).split("\0").filter(Boolean).map((p) => [p, { hash: hashOf(join(snap.root, p)), untracked: false }]);
  return Object.fromEntries([...tracked, ...snap.untracked.map((u) => [u.path, { hash: u.sha256, untracked: true }])]);
}

const kindOf = (f) => (f.hash === "gone" ? "지움" : f.untracked ? "새 파일, 추적 안 함" : "바뀜");
const some = (list, max = MAX_FILES) => list.slice(0, max).join(", ") + (list.length > max ? ` (${list.length - max}개 더 있음)` : "");

function changes(before, now) {
  if (!before || !now) return null;
  const paths = Object.keys(now).filter((p) => before[p]?.hash !== now[p].hash);
  return { had: Object.keys(before).length, changed: paths.map((p) => `${code(p)}(${kindOf(now[p])})`), kept: Object.keys(before).filter((p) => before[p].hash === now[p]?.hash).length, lost: Object.keys(before).filter((p) => !now[p]).map(code) };
}

// ---- the model's notes

const asLine = (v) => (typeof v === "string" ? v : JSON.stringify(v) ?? "").replace(/\s*\r?\n\s*/g, " ").trim();
const linesOf = (v) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).map(asLine).filter((l) => l && !/^<[^>]*>$/.test(l));

export function readNotes(d) {
  const empty = Object.fromEntries(Object.keys(NOTES).map((k) => [k, []]));
  let text;
  try {
    text = readFileSync(join(d, "notes.md"), "utf8");
  } catch {
    return { notes: empty, problem: null };
  }
  if (!text.trim()) return { notes: empty, problem: null };
  try {
    const got = JSON.parse(text.replace(/^\uFEFF/, "").replace(/^\s*```\w*\r?\n([\s\S]*?)\r?\n```\s*$/, "$1"));
    return { notes: Object.fromEntries(Object.keys(NOTES).map((k) => [k, linesOf(got?.[k])])), problem: null, saidNone: Object.keys(NOTES).filter((k) => Array.isArray(got?.[k]) && !got[k].some(asLine)) };
  } catch (e) {
    return { notes: empty, problem: `notes.md 를 JSON 으로 읽지 못함: ${e.message.split("\n")[0]}` };
  }
}

// ---- the markdown

const cell = (v) => {
  const s = String(v ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
  return s.length > 200 ? `${s.slice(0, 200)}(줄임)` : s;
};
const code = (v) => (String(v).includes("`") ? `\`\` ${v} \`\`` : `\`${v}\``);
const orNone = (list) => (list.length ? list : [NONE]).map((l) => `- ${l}`);

// The run folder and the repo by the short names $D and $REPO, so a row stays readable: whole path parts only.
function shortener(d, repo) {
  const names = [[d, "$D"], [repo, "$REPO"]].flatMap(([p, n]) => [[p, n], [p.replaceAll("\\", "/"), n]]).sort((a, b) => b[0].length - a[0].length);
  const rules = names.map(([p, n]) => [new RegExp(`${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w.-])`, "g"), n]);
  return (v) => rules.reduce((s, [re, n]) => s.replace(re, () => n), String(v ?? "")).replaceAll("<d>", "$D");
}

const exitOf = (r) => (r.exit === null || r.exit === undefined ? r.signal ?? "-" : `종료 ${r.exit}`);
const resultOf = (r) => `${r.verdict}(${[...new Set([r.why, exitOf(r)].filter(Boolean))].join(", ")})`;

// Runs in order, those of one cycle with one result together.
function runsText(runs) {
  const parts = [];
  for (const r of runs) {
    const last = parts.at(-1);
    if (last && last.iter === r.iter && last.result === resultOf(r)) last.seqs.push(r.seq);
    else parts.push({ iter: r.iter, result: resultOf(r), seqs: [r.seq] });
  }
  return parts.map((p) => `순환 ${p.iter} [기록 ${p.seqs.join(", ")}] ${p.result}`).join(", ");
}

// One line per gate and command: its runs in order, those of one cycle with one result together.
function commandLines(observed, short) {
  const by = new Map();
  for (const r of observed) by.set(`${r.id}\0${r.cmd}`, [...(by.get(`${r.id}\0${r.cmd}`) || []), r]);
  return [...by.values()].map((runs) => {
    const secs = Math.max(...runs.map((r) => Number(r.secs) || 0));
    return `${code(cell(short(runs[0].cmd)))} ${runsText(runs)}. ${runs[0].id}, 가장 긴 실행 ${secs}s, 제한 ${runs[0].timeout}s`;
  });
}

// A goal gate's record or a scenario's. Any other is a probe of a harness that called the runner on this folder again:
// it is listed with the commands, never as a failure found.
const ofGoal = (gates, r) => gates.includes(r.id) || String(r.id).startsWith("scenario-");

// A scenario that failed and then passed on the same tree: the product did not change, its harness was put right or it
// wavers. One that runs a gate's own command has no harness.
const healed = (r, observed, gates) => String(r.id).startsWith("scenario-") && !observed.some((x) => gates.includes(x.id) && x.cmd === r.cmd)
  && observed.some((x) => x.id === r.id && x.seq > r.seq && x.verdict === "pass" && x.fingerprint === r.fingerprint);

// The failures found: one command failing one way is one, whatever run ids and cycles recorded it. A gate's command is
// named as it is, a scenario's by its row when a row cites it. `healed`: no failure of the product, as far as records tell.
function failuresOf(observed, rows, short, gates) {
  const by = new Map();
  for (const r of observed.filter((x) => x.verdict !== "pass")) {
    const key = `${r.cmd}\0${String(r.signature).slice(String(r.id).length + 1)}`;
    by.set(key, [...(by.get(key) || []), r]);
  }
  return [...by.values()].map((bad) => {
    const runs = observed.filter((r) => r.cmd === bad[0].cmd), last = runs.at(-1);
    const row = rows.find((r) => runs.some((x) => x.seq === r.evidenceRef));
    const gate = runs.some((r) => gates.includes(r.id));
    const name = row && !gate ? row.id : code(clip(short(bad[0].cmd)));
    const ids = [...new Set(bad.map((r) => r.id))].join(", ");
    return { name, healed: bad.every((r) => healed(r, observed, gates)), line: `${name}(${ids}): ${runsText(bad)}. 마지막 실행 [기록 ${last.seq}] ${last.verdict}` };
  });
}

function namesOf(failures) {
  const n = new Map();
  for (const { name } of failures) n.set(name, (n.get(name) || 0) + 1);
  return [...n].map(([name, count]) => (count > 1 ? `${name} ${count}건` : name));
}

const rowLine = (r, short) => `| ${[r.id, r.class, r.model, r.intent, r.command, r.expected, r.status, r.status === "excluded" ? r.excludeReason : [r.evidenceRef, r.touches].filter(Boolean).join(". 실행하는 저장소 파일: "), r.cleanup].map((v) => cell(short(v))).join(" | ")} |`;

function headLines({ state, st }) {
  if (!state.finished) return ["ULTRAQA 끝 판정 없음: finish 를 거치지 않음"];
  const failed = Object.entries(st.checks).filter(([, c]) => !c.ok).map(([k]) => k);
  const moved = state.finished.end === "complete" && failed.length;
  return [state.finished.line, ...(moved ? [`- 주의: 이 판정 뒤에 작업 트리나 기록이 바뀜. 지금은 COMPLETE 를 허용하지 않음(${failed.join(", ")})`] : [])];
}

function verdictLines({ state, st, max }) {
  const names = (ok) => Object.entries(st.checks).filter(([, c]) => c.ok === ok).map(([k]) => k).join(", ") || "없음";
  return [`- 순환 ${st.checks.maxCycles.spent}/${max}, COMPLETE ${st.complete ? "허용" : "거부"}`, `- 통과: ${names(true)}`, `- 실패: ${names(false)}`, ...(st.todo && !state.finished ? [`- ${st.todo}`] : [])];
}

function treeLines(diff) {
  if (!diff) return { fixed: `시작 뒤 달라진 파일: ${NONE}`, brief: `시작 뒤 달라진 파일: ${NONE}`, had: `시작할 때 있던 변경: ${NONE}` };
  const had = diff.kept || diff.lost.length ? [...(diff.kept ? [`${diff.kept}개 그대로`] : []), ...(diff.lost.length ? [`지금은 없음 ${some(diff.lost)}`] : [])].join(", ") : diff.had ? "모두 더 바뀜(위 목록)" : "없음";
  return { fixed: `시작 뒤 달라진 파일: ${some(diff.changed) || "없음"}`, brief: `시작 뒤 달라진 파일: ${some(diff.changed, 5) || "없음"}`, had: `시작할 때 있던 변경: ${had}` };
}

// ---- the short text

const CLIP = 160;
// Cut between words, never inside a `code span`.
function clip(s) {
  if (s.length <= CLIP) return s;
  let cut = s.slice(0, CLIP).replace(/\s+\S*$/, "");
  if (cut.split("`").length % 2 === 0) cut = cut.slice(0, cut.lastIndexOf("`")).trimEnd();
  return `${cut} (줄임)`;
}
// A note's first sentence, with no full stop: a point after a Hangul syllable or two other letters ("1. " or "e.g. " ends
// none), ! and ? after a Hangul syllable only (an input such as Hello, World! goes on).
const firstOf = (s) => clip((/^.*?(?:(?:[가-힣]|[^\s.]{2})\.|[가-힣][!?])(?=\s|$)/.exec(s)?.[0] ?? s).replace(/[.\s]+$/, ""));
const brief = (list, none, max = 2) => (list.length ? list.slice(0, max).map(firstOf).join(". ") + (list.length > max ? ` (${list.length - max}개 더, 보고서에 있음)` : "") : none);

// How each goal gate last went, as the runner recorded it, with the scenarios that ran the same command (the flaky row's).
function seenLine(gates, observed) {
  const last = gates.map((g) => {
    const own = observed.filter((r) => r.id === g), cmd = own.at(-1)?.cmd;
    const runs = observed.filter((r) => r.id === g || (r.cmd === cmd && String(r.id).startsWith("scenario-"))), r = runs.at(-1);
    const split = runs.length > own.length ? `(게이트 ${own.length}번, 같은 명령의 시나리오 ${runs.length - own.length}번)` : "";
    return own.length ? `${code(clip(String(cmd)))} ${runs.length}번${split}, 마지막 ${resultOf(r)} [기록 ${r.seq}]` : g === "interactive" ? "" : `${g} 돌리지 않음`;
  }).filter(Boolean);
  return [...last, `실행기 기록 모두 ${observed.length}개`].join(". ");
}

function countLine(rows, observed) {
  const ran = new Set(observed.filter((r) => String(r.id).startsWith("scenario-")).map((r) => r.id)).size;
  if (!rows.length) return `행렬에 적은 것 없음. 실행기로 돌린 시나리오 ${ran}개${ran ? "의 기록은 보고서에 있음" : ""}`;
  const n = (s) => rows.filter((r) => r.status === s).length;
  const cited = rows.filter((r) => r.status !== "excluded" && observed.some((x) => x.seq === r.evidenceRef)).length;
  return `행렬 ${rows.length}행 가운데 기록이 있는 행 ${cited}. 통과 ${n("pass")}, 실패 ${n("fail")}, 막힘 ${n("blocked")}, 돌리지 않음 ${n("excluded")}`;
}

const MENDED = "저장소를 고치지 않고 통과로 바뀐 것(하네스를 고쳤거나 흔들림)";
const LIMITS = "- 종료 조건: COMPLETE, 순환 5회, 같은 실패 3회, 안전 경계, 소스로 고칠 수 없는 실패, 환경 오류";
const TABLE = ["| ID | 분류 | 사용자/공격자 모델 | 시나리오 | 명령/하네스 | 기대 신호 | 상태 | 증거(기록 번호)나 뺀 까닭 | 정리 |", "|---|---|---|---|---|---|---|---|---|"];

function riskLines(rows, notes) {
  const open = rows.filter((r) => r.status === "fail" || r.status === "blocked").map((r) => `${r.id}: ${r.status}${r.excludeReason ? ` ${cell(r.excludeReason)}` : ""}`);
  const left = rows.filter((r) => r.status === "excluded").map((r) => r.id);
  return [...orNone([...notes.risks, ...open]), ...(left.length ? [`- 돌리지 않은 시나리오: ${left.join(", ")}(까닭은 행렬)`] : [])];
}

export function buildReport({ d, state, evidence, rows, st, files, notes, saidNone = [], outside, max }) {
  const short = shortener(d, state.repo);
  const observed = evidence.filter((r) => r.kind === "observed");
  const all = failuresOf(observed.filter((r) => ofGoal(state.gates, r)), rows, short, state.gates);
  const failures = all.filter((f) => !f.healed), mended = all.filter((f) => f.healed);
  const probes = observed.filter((r) => !ofGoal(state.gates, r));
  const diff = changes(state.files, files);
  const told = Object.fromEntries(Object.entries(notes).map(([k, l]) => [k, l.map(short)]));
  const said = [...evidence.filter((r) => r.kind === "reported").map((r) => `${r.id} 순환 ${r.iter}: ${cell(short(r.text))}`), ...told.reported];
  // must: the records call for a line. may: they cannot show there was none, so only [] in notes.md says it. A key in
  // neither reads "없음" by the records alone: no failure seen, or one tree from the first run to now.
  const must = { criteria: true, boundary: true, risks: true, decide: state.finished?.end !== "complete", diagnosis: failures.length > 0, harness: mended.length > 0, fixes: !diff || diff.changed.length + diff.lost.length > 0, reported: false };
  const may = { decide: true, fixes: new Set(observed.map((r) => r.fingerprint)).size > 1, reported: !said.length };
  const wants = Object.fromEntries(Object.keys(must).map((k) => [k, must[k] || (may[k] === true && !saidNone.includes(k))]));
  const missing = Object.keys(wants).filter((k) => wants[k] && !told[k].length);
  const run = { d, state, rows, st, outside, max, short, observed, failures, mended, probes, told, said, tree: treeLines(diff), none: (k) => (wants[k] ? NONE : "없음") };
  return { short: (last) => shortText(run, last), full: fullText(run), missing, blank: missing.filter((k) => !must[k]) };
}

// What the user reads: each line stands for a section of the file its last line names.
function shortText({ state, rows, st, outside, observed, failures, mended, told, said, tree, none }, last) {
  return [
    ...headLines({ state, st }), "",
    `- 찾은 실패: ${failures.length ? `${failures.length}건(${some(namesOf(failures), 5)})` : "관측한 실패 없음"}${mended.length ? `. ${MENDED} ${mended.length}건(${some(namesOf(mended), 5)})은 세지 않음` : ""}`,
    `- 진단: ${brief(told.diagnosis, none("diagnosis"))}`,
    `- 고침: ${brief(told.fixes, none("fixes"))}`,
    `- ${tree.brief}`,
    `- 시나리오: ${countLine(rows, observed)}`,
    `- 관측(실행기가 잰 것): ${seenLine(state.gates, observed)}`,
    `- 신고(실행기를 거치지 않은 말. 판정에 쓰지 않음): ${brief(said, none("reported"))}`,
    `- 남은 위험: ${brief(told.risks, none("risks"))}`,
    `- 사용자가 정할 것: ${brief(told.decide, none("decide"))}`,
    ...(outside.length ? [`- 지우지 않은 정리 경로: ${some(outside.map(code), 5)}`] : []),
    `- ${last}`,
  ].join("\n");
}

function fullText({ d, state, rows, st, outside, max, short, observed, failures, mended, probes, told, said, tree, none }) {
  const part = (key, label) => (told[key].length ? told[key] : [none(key)]).map((l) => `- ${label}: ${l}`);
  return [
    "# UltraQA 보고서", `- ${code("$REPO")} 는 저장소 ${code(state.repo)}, ${code("$D")} 는 실행 폴더 ${code(d)}`,
    "", "## 목표와 성공 기준", `- 목표 게이트: ${state.gates.join(", ")}`, ...part("criteria", "성공 기준"), LIMITS, ...part("boundary", "적용한 안전 경계"),
    "", "## 시나리오 행렬", ...(rows.length ? [...TABLE, ...rows.map((r) => rowLine(r, short))] : [`- ${NONE}`]),
    "", "## 실행한 명령(관측)", ...orNone(commandLines(observed, short)),
    "", "## 신고(판정에 쓰지 않음)", ...(said.length ? said : [none("reported")]).map((l) => `- ${l}`),
    "", "## 찾은 실패", ...(failures.length ? failures.map((f) => f.line) : ["관측한 실패 없음"]).map((l) => `- ${l}`),
    ...mended.map((f) => `- 세지 않음, ${MENDED}: ${f.line}`), ...(mended.length || told.harness.length ? part("harness", "하네스 잔해") : []),
    ...commandLines(probes, short).map((l) => `- 세지 않음, 목표 게이트도 시나리오도 아닌 기록: ${l}`), ...part("diagnosis", "진단"),
    "", "## 적용한 고침", `- ${tree.fixed}`, ...part("fixes", "고침"),
    "", "## 정리와 되돌림", "- 실행 폴더: 이 보고서를 남긴 뒤 지움. 지우지 못했으면 답에 적음", `- 실행 폴더 밖의 정리 경로(지우지 않음): ${outside.map(code).join(", ") || "없음"}`, `- ${tree.had}`,
    "", "## 남은 위험", ...riskLines(rows, told), "", "## 사용자가 정할 것", ...part("decide", "할 일"), "", "## 기계 판정", ...verdictLines({ state, st, max }),
  ].join("\n");
}

// ---- the file

const FOLDER = "ultraqa-reports";
const RULE = "\n\n---\n\n";

// ~/.cache first: a Linux XDG_RUNTIME_DIR, where the run folder may be, goes at logout. Else beside the run folder.
export function reportPlaces(d, ctx) {
  const home = (ctx.platform === "win32" ? ctx.env.USERPROFILE : ctx.env.HOME) || homedir();
  return [...new Set([join(home, ".cache"), dirname(d)])].map((base) => join(base, FOLDER, `${basename(d)}.md`));
}

export function savedReport(places) {
  for (const file of places) {
    try {
      return { file, short: readFileSync(file, "utf8").split(RULE)[0] };
    } catch {
      /* not there */
    }
  }
  return null;
}

// Whole or not at all: written beside its place, then renamed. Private folders, a file only this account reads.
export function saveReport(places, made, ctx) {
  const failed = [];
  for (const file of places) {
    const part = `${file}.part`;
    try {
      readyBase(ctx, dirname(dirname(file)));
      readyBase(ctx, dirname(file));
      const short = made.short(`온전한 보고서: ${code(file)}`);
      if (lstatOr(part)) unlinkSync(part);
      writeFileSync(part, `${short}${RULE}${made.full}\n`, { flag: "wx", mode: 0o600 });
      renameSync(part, file);
      return { file, short };
    } catch (e) {
      failed.push(`${file} (${e.code || e.message})`);
    }
  }
  throw new Stop("report-not-saved", "보고서를 쓰지 못해 실행 폴더를 지우지 않았다", failed);
}
