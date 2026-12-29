// review-rounds.mjs: 검수를 맡길 때의 원고 사본과 검수 요청을 남기고, 검수한 하위 에이전트의 답을 그 실행 기록에서 원문 그대로 읽는다.
// 저자가 옮겨 적은 요약으로 지적의 자리가 빠진 채 "고쳤다" 고 답한 일이 있어 둔다. vendor-check.mjs 가 쓴다.
//   <원고의 폴더>/references/review-<번호>/  request-<번호>.md 검수 요청, draft.md 검수 때의 원고, answer.md 답의 원문,
//                                            findings.json 지적마다의 처리(저자가 채움), round.json 이 스크립트의 기록
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { briefOf, findingsIn, isSame, placesOf } from "./review-places.mjs";

const HERE = dirname(fileURLToPath(import.meta.url)), REFS = join(HERE, "..", "references");
// 하위 에이전트의 기록을 읽는 것은 ralph-qa 의 것을 쓴다(Codex npm 설치는 폴더 이름이 banker-ralph-qa)
const READER = ["ralph-qa", "banker-ralph-qa"].map((name) => join(HERE, "..", "..", name, "references", "seat-answers.mjs")).find((f) => existsSync(f));
const seats = READER ? await import(pathToFileURL(READER).href) : null;

export const readUtf8 = (file) => new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(file));
const readJson = (file) => JSON.parse(readUtf8(file));
const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 1)}\n`);
const samePath = (a, b) => { const [x, y] = [a, b].map((p) => resolve(p).normalize("NFC")); return process.platform === "win32" ? x.toLowerCase() === y.toLowerCase() : x === y; };

/** 검수 요청을 만든다: { dir, request }. left 는 기계 점검에 걸렸는데 둔 줄. */
export function openRound({ doc, kind, inputs, left }) {
  const id = randomBytes(4).toString("hex"), dir = join(dirname(resolve(doc)), "references", `review-${id}`), request = join(dir, `request-${id}.md`);
  const list = (items, none) => (items.length ? items.map((i) => `\n  - ${i}`).join("") : none), draft = readUtf8(doc);
  const fill = { DRAFT: join(dir, "draft.md"), KIND: kind === "public" ? "공공 입찰" : "직발주", REFS: resolve(REFS), LEFT: list(left, "없음"),
    INPUTS: list(inputs.map((i) => resolve(i)), "받지 않음. 6번은 확인하지 못했다고 지적 하나로 적음") };
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "draft.md"), draft);
  writeFileSync(request, readUtf8(join(REFS, "review-request.md")).replace(/\{([A-Z]+)\}/g, (_, name) => fill[name]));
  writeJson(join(dir, "round.json"), { id, doc: resolve(doc), at: new Date().toISOString(), inputs: inputs.map((i) => resolve(i)) });
  return { dir, request };
}

/** 이 원고로 맡긴 검수들, 오래된 것부터: [{ dir, id, at, inputs, ref?, skipped?, unread? }]. ref 는 답을 센 에이전트, skipped 는 그 답보다 먼저 온 답의 수, unread 는 지적을 세지 못한 답의 수. */
export function roundsOf(doc) {
  const root = join(dirname(resolve(doc)), "references");
  const dirs = existsSync(root) ? readdirSync(root).filter((n) => /^review-[0-9a-f]{8}$/.test(n)).map((n) => join(root, n)) : [];
  return dirs.filter((dir) => existsSync(join(dir, "round.json"))).map((dir) => ({ ...readJson(join(dir, "round.json")), dir })).filter((r) => samePath(r.doc, doc)).sort((a, b) => a.at.localeCompare(b.at));
}

/** 요청 파일을 받았거나 연 하위 에이전트의 기록, 오래된 것부터. */
function recordsOf(round, env) {
  if (!seats) return [];
  const refs = round.ref ? [round.ref] : seats.agentsOf(env).map((a) => a.ref), name = `request-${round.id}`;
  const found = refs.map((ref) => ({ ref, ...seats.finalsOf(ref, env) })).filter((r) => r.finals && [...r.told, ...r.calls].some((t) => t.includes(name)));
  return found.sort((a, b) => a.at - b.at);
}

const PLAN_RULES = "rules-for-review.md"; // 2단계의 검토자가 먼저 읽는 기준의 사본. 계획 폴더에 둠
const holdsPlan = (dir) => [".omc", ".omx"].map((root) => join(dir, root, "plans")).some((plans) => existsSync(plans) && readdirSync(plans).some((n) => n.endsWith(".md")));
/** 원고의 폴더부터 저장소의 뿌리나 홈 폴더 아래까지 계획이 있는지. */
const plansNear = (dir) => holdsPlan(dir) || (!existsSync(join(dir, ".git")) && ![dir, homedir()].includes(dirname(dir)) && plansNear(dirname(dir)));
/**
 * 2단계의 합의 검토를 한 기록: "있음" 기준 파일을 받았거나 연 하위 에이전트가 있음, "없음" 이 세션의 기록은 있는데 그런 에이전트가 없음,
 * "모름" 기록을 남기지 않는 실행이거나 계획 파일만 있음(앞 세션에서 했거나 기준 파일을 주지 않았을 수 있음).
 */
export function planReview(doc, env = process.env) {
  if (!seats) return "모름";
  const told = seats.agentsOf(env).map((a) => seats.finalsOf(a.ref, env)).filter(Boolean).flatMap((r) => [...r.told, ...r.calls]);
  if (told.some((t) => t.includes(PLAN_RULES))) return "있음";
  return seats.sessionStart(env) === null || plansNear(dirname(resolve(doc))) ? "모름" : "없음";
}

const ASKS = 2; // 세지 못한 답을 다시 묻는 횟수의 끝
const counted = (text) => findingsIn(text).total !== null;
const note = ({ dir, ...round }, more) => writeJson(join(dir, "round.json"), { ...round, ...more });

/** 지적을 세지 못한 답 unread 개: { unread, ask }. ask 는 다시 받을 때 줄 글이고, 물을 만큼 물었으면 null. */
function unreadOf(round, unread) {
  if (unread !== round.unread) note(round, { unread });
  const ask = `${join(round.dir, `request-${round.id}.md`)} 를 끝까지 읽고 그대로 하라. 앞의 답은 지적을 셀 수 없었다. 이미 검수했으면 다시 검수하지 말고, 찾은 지적의 전문을 그 파일의 "답의 꼴" 대로 마지막 글에 적어라.`;
  return { unread, ask: unread > ASKS ? null : ask };
}

/** 기록이 없는 실행의 답. 세지 못한 것과 다른 글을 받을 때마다 한 번으로 센다. */
function savedAnswer(round, given) {
  const saved = join(round.dir, "answer.md"), old = existsSync(saved) ? readUtf8(saved) : null, text = given ? readUtf8(given) : old;
  if (text === null) return null;
  if (text !== old) writeFileSync(saved, text);
  return counted(text) ? { text, from: "파일", more: 0, skipped: round.unread ?? 0 } : unreadOf(round, (round.unread ?? 0) + (text !== old || !round.unread ? 1 : 0));
}

/**
 * 검수 답: { text, from: "기록"|"파일", more, skipped }, { unread, ask } 지적을 세지 못함, { running: true }, 못 찾았으면 null.
 * 지적을 셀 수 있는 첫 답을 쓰고, 뒤에 더 받은 답은 more 로, 앞의 세지 못한 답은 skipped 로 센다.
 */
export function answerOf(round, given, env = process.env) {
  const records = recordsOf(round, env), saved = join(round.dir, "answer.md");
  const finals = records.flatMap((r) => r.finals.map((f) => ({ ref: r.ref, text: f.text }))), at = finals.findIndex((f) => counted(f.text));
  if (at >= 0) {
    writeFileSync(saved, finals[at].text);
    if (!round.ref) note(round, { ref: finals[at].ref, skipped: at });
    return { text: finals[at].text, from: "기록", more: finals.length - 1 - at, skipped: round.skipped ?? at };
  }
  if (records.some((r) => r.unfinished || !r.finals.length)) return { running: true };
  if (!finals.length) return savedAnswer(round, given);
  writeFileSync(saved, finals.map((f) => f.text).join("\n\n---\n\n"));
  return unreadOf(round, finals.length);
}

/** 지적마다 자리와 처리: [{ no, brief, places: [{ name, same }], item }]. item 은 저자가 findings.json 에 적은 것. */
export function reviewed(round, answer, markdown) {
  const draft = readUtf8(join(round.dir, "draft.md")), file = join(round.dir, "findings.json"), { total, items } = findingsIn(answer.text);
  const noted = existsSync(file) ? readJson(file)?.items : [];
  if (!Array.isArray(noted)) throw new Error("`items` 배열이 있어야 함");
  return Array.from({ length: total }, (_, i) => i + 1).map((no) => {
    const found = items[no - 1], places = found ? placesOf(found, draft).map((p) => ({ name: p.name, same: isSame(p, draft, markdown) })) : [];
    return { no, brief: found ? briefOf(found) : "답에서 이 번호의 글을 가르지 못함", places, item: noted.find((n) => n?.no === no) };
  });
}

/** 저자가 채울 처리 파일을 만든다. 이미 채운 것은 남긴다. */
export function writeFindings(round, findings) {
  const file = join(round.dir, "findings.json");
  const kept = (places, old) => (typeof old === "string" ? old : Object.fromEntries(places.map((p) => [p.name, old?.[p.name] ?? ""])));
  writeJson(file, { items: findings.map(({ no, brief, places, item }) => ({ no, said: brief, done: null, why: "", ...item, kept: kept(places, item?.kept) })) });
  return file;
}
