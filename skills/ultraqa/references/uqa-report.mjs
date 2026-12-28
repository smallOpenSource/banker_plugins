/**
 * uqa-report: the finished report of an ultraqa run, written from its records (uqa-run.mjs report and cleanup print it
 * between [보낼 글] and [보낼 글 끝]; the model sends it as it is). What only the model knows it leaves in the run folder's
 * notes.md (JSON, the keys of NOTES); a key it left out reads "기록 없음" and stops nothing.
 *
 *   treeFiles(snap, base, env)   { path: { hash, untracked } } of what differs from the commit `base`, or null
 *   readNotes(d)                 { notes, problem }: notes.md as lists of lines; an unreadable file is no notes
 *   buildReport(run)             { render(folderLine), missing }: the markdown, and the NOTES keys it wants and lacks
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { hashFile, lstatOr, spawnFiles } from "./run-folder.mjs";

export const NOTES = {
  criteria: "<성공 기준과 목표 명령을 찾은 근거>",
  boundary: "<적용한 안전 경계>",
  diagnosis: ["<실패마다 근본 원인, 사용자 영향, 안전 영향>"],
  fixes: ["<바꾼 파일과 까닭, 연결된 시나리오. 되돌린 실험도>"],
  risks: ["<남은 위험>"],
  reported: ["<실행기 없이 손으로 돌린 명령과 그 결과>"],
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
const some = (list) => list.slice(0, MAX_FILES).join(", ") + (list.length > MAX_FILES ? ` 밖에 ${list.length - MAX_FILES}개` : "");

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
  try {
    const got = JSON.parse(text.replace(/^\uFEFF/, "").replace(/^\s*```\w*\r?\n([\s\S]*?)\r?\n```\s*$/, "$1"));
    return { notes: Object.fromEntries(Object.keys(NOTES).map((k) => [k, linesOf(got?.[k])])), problem: null };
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

// One line per gate and command: its runs in order, those of one cycle with one result together.
function commandLines(observed, short) {
  const by = new Map();
  for (const r of observed) by.set(`${r.id}\0${r.cmd}`, [...(by.get(`${r.id}\0${r.cmd}`) || []), r]);
  return [...by.values()].map((runs) => {
    const parts = [];
    for (const r of runs) {
      const last = parts.at(-1);
      if (last && last.iter === r.iter && last.result === resultOf(r)) last.seqs.push(r.seq);
      else parts.push({ iter: r.iter, result: resultOf(r), seqs: [r.seq] });
    }
    const secs = Math.max(...runs.map((r) => Number(r.secs) || 0));
    return `${code(cell(short(runs[0].cmd)))} ${parts.map((p) => `순환 ${p.iter} [기록 ${p.seqs.join(", ")}] ${p.result}`).join(", ")}. ${runs[0].id}, 가장 긴 실행 ${secs}s, 제한 ${runs[0].timeout}s`;
  });
}

// Every gate and scenario that did not pass at least once, and how its last run went.
function failureLines(observed, rows) {
  const ids = [...new Set(observed.filter((r) => r.verdict !== "pass").map((r) => r.id))];
  return ids.map((id) => {
    const runs = observed.filter((r) => r.id === id);
    const row = rows.filter((r) => runs.some((x) => x.seq === r.evidenceRef)).map((r) => r.id);
    const bad = runs.filter((r) => r.verdict !== "pass").map((r) => `순환 ${r.iter} [기록 ${r.seq}] ${resultOf(r)}`);
    return `${id}${row.length ? `(${row.join(", ")})` : ""}: ${bad.join(", ")}. 마지막 실행 [기록 ${runs.at(-1).seq}] ${runs.at(-1).verdict}`;
  });
}

const rowLine = (r, short) => `| ${[r.id, r.class, r.model, r.intent, r.command, r.expected, r.status, r.status === "excluded" ? r.excludeReason : r.evidenceRef, r.cleanup].map((v) => cell(short(v))).join(" | ")} |`;

function headLines({ state, st }) {
  if (!state.finished) return ["ULTRAQA 끝 판정 없음: finish 를 거치지 않음"];
  const failed = Object.entries(st.checks).filter(([, c]) => !c.ok).map(([k]) => k);
  const moved = state.finished.end === "complete" && failed.length;
  return [state.finished.line, ...(moved ? ["", `주의: 이 판정 뒤에 작업 트리나 기록이 바뀜. 지금은 COMPLETE 를 허용하지 않음(${failed.join(", ")})`] : [])];
}

function verdictLines({ state, st, max }) {
  const names = (ok) => Object.entries(st.checks).filter(([, c]) => c.ok === ok).map(([k]) => k).join(", ") || "없음";
  return [`- 순환 ${st.checks.maxCycles.spent}/${max}, COMPLETE ${st.complete ? "허용" : "거부"}`, `- 통과: ${names(true)}`, `- 실패: ${names(false)}`, ...(st.todo && !state.finished ? [`- ${st.todo}`] : [])];
}

function treeLines(diff) {
  if (!diff) return { fixed: `시작 뒤 달라진 파일: ${NONE}`, had: `시작할 때 있던 변경: ${NONE}` };
  const had = diff.kept || diff.lost.length ? [...(diff.kept ? [`${diff.kept}개 그대로`] : []), ...(diff.lost.length ? [`지금은 없음 ${some(diff.lost)}`] : [])].join(", ") : diff.had ? "모두 더 바뀜(위 목록)" : "없음";
  return { fixed: `시작 뒤 달라진 파일: ${some(diff.changed) || "없음"}`, had: `시작할 때 있던 변경: ${had}` };
}

const LIMITS = "- 종료 조건: COMPLETE, 순환 5회, 같은 실패 3회, 안전 경계, 소스로 고칠 수 없는 실패, 환경 오류";
const TABLE = ["| ID | 분류 | 사용자/공격자 모델 | 시나리오 | 명령/하네스 | 기대 신호 | 상태 | 증거(기록 번호)나 뺀 까닭 | 정리 |", "|---|---|---|---|---|---|---|---|---|"];

function riskLines(rows, notes) {
  const open = rows.filter((r) => r.status === "fail" || r.status === "blocked").map((r) => `${r.id}: ${r.status}${r.excludeReason ? ` ${cell(r.excludeReason)}` : ""}`);
  const left = rows.filter((r) => r.status === "excluded").map((r) => r.id);
  return [...orNone([...notes.risks, ...open]), ...(left.length ? [`- 돌리지 않은 시나리오: ${left.join(", ")}(까닭은 행렬)`] : [])];
}

export function buildReport({ d, state, evidence, rows, st, files, notes, outside, max }) {
  const short = shortener(d, state.repo);
  const observed = evidence.filter((r) => r.kind === "observed");
  const said = evidence.filter((r) => r.kind === "reported").map((r) => `${r.id} 순환 ${r.iter}: ${cell(short(r.text))}`);
  const failures = failureLines(observed, rows);
  const diff = changes(state.files, files);
  const tree = treeLines(diff);
  const told = Object.fromEntries(Object.entries(notes).map(([k, l]) => [k, l.map(short)]));
  const wants = { criteria: true, boundary: true, risks: true, diagnosis: failures.length > 0, fixes: !diff || diff.changed.length > 0 };
  const missing = Object.keys(wants).filter((k) => wants[k] && !told[k].length);
  const part = (key, label, none) => (told[key].length ? told[key].map((l) => `- ${label}: ${l}`) : [`- ${label}: ${wants[key] ? NONE : none}`]);
  const render = (folder) => [
    ...headLines({ state, st }), "", "# UltraQA 보고서", `- ${code("$REPO")} 는 저장소 ${code(state.repo)}, ${code("$D")} 는 실행 폴더`,
    "", "## 목표와 성공 기준", `- 목표 게이트: ${state.gates.join(", ")}`, ...part("criteria", "성공 기준"), LIMITS, ...part("boundary", "적용한 안전 경계"),
    "", "## 시나리오 행렬", ...(rows.length ? [...TABLE, ...rows.map((r) => rowLine(r, short))] : [`- ${NONE}`]),
    "", "## 실행한 명령(관측)", ...orNone(commandLines(observed, short)),
    "", "## 신고(판정에 쓰지 않음)", ...orNone([...said, ...told.reported]),
    "", "## 찾은 실패", ...(failures.length ? failures.map((l) => `- ${l}`) : ["- 관측한 실패 없음"]), ...part("diagnosis", "진단", "없음"),
    "", "## 적용한 고침", `- ${tree.fixed}`, ...part("fixes", "고침", "없음"),
    "", "## 정리와 되돌림", `- 실행 폴더: ${folder}`, `- 실행 폴더 밖의 정리 경로(지우지 않음): ${outside.map(code).join(", ") || "없음"}`, `- ${tree.had}`,
    "", "## 남은 위험", ...riskLines(rows, told), "", "## 기계 판정", ...verdictLines({ state, st, max }),
  ].join("\n");
  return { render, missing };
}
