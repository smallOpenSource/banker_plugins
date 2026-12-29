#!/usr/bin/env node
/**
 * visual-loop: what comes next in a visual-ralph run, read from its folder. The approval, a verdict for every numbered
 * shot, the 90 and the report's lines were rules a run could forget; here they are commands that refuse and say why.
 *
 *   node visual-loop.mjs approve <dir> --reference <picture> [--viewport 800x600] --said <the user's words>... [--made]
 *   node visual-loop.mjs next <dir> [--tokens <why the values stay bare>]
 *   node visual-loop.mjs report <dir> [--ralph <what the slop cleaning did> --reviewer approved|rejected|none] [--checks <text> --checks-exit <code>|none] [--closeout <the line it refused with>] [--stopped <why it stops here, what the user has to decide>]
 *   any of them: --out <file.md>  the same text in a UTF-8 file. Without it report writes <dir>/report.md
 *
 * <dir> is the run's artifact folder: reference.png, approval.md, shot-<n>.png, diff-<n>.md, verdict-<n>.json (n from
 * 1). --said takes the words as they are, or an .md file that holds them. --made: the picture was generated or
 * captured in this run, so the user has not seen it and is always asked. What the words mean is for the session to read;
 * approve only sees to what it cannot skip: the size is in the user's words, or the question went out and words came back.
 * A verdict holds for the very shot and reference it was given for (judged.json). A shot is measured only when every one
 * before it has its verdict: a run went on editing by the numbers alone.
 * A shot with its 90 is not the end while the run's colors or spacing have no name (style-tokens.mjs), and report gives no
 * text while OMC's ralph is on: its Stop hook turned a report back, and cancel's own summary became the last answer.
 * What the reviewers said, and how often, comes from the runtime's record: a run told of two reviews and an approval nobody gave.
 * Exit 0 done (approved, the last shot has its 90, the report is complete), 1 something is left, 2 a usage error or a
 * file it cannot read, 3 (next) nothing is approved: nobody builds, no subagent either.
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decodePng, diffPng } from "./png.mjs";
import { compare } from "./png-diff.mjs";
import { baseOf, changedAt, git, holdAnswer } from "./ralph-signoff.mjs";
import { approved, readReviews, watchLines } from "./review-records.mjs";
import { costLine } from "./run-cost.mjs";
import { judgeAnswers, plain, textBefore } from "./session-record.mjs";
import { hardcoded } from "./style-tokens.mjs";

export const PASS = 90;
const USAGE = `usage: node visual-loop.mjs approve <dir> --reference <그림> [--viewport 800x600] --said <사용자 말 원문이나 그 글이 든 .md 파일>... [--made] [--out <파일>]
       node visual-loop.mjs next <dir> [--tokens <값 그대로 두는 까닭>] [--out <파일>]
       node visual-loop.mjs report <dir> [--ralph <슬롭 정리에서 한 것> --reviewer <approved|rejected|none>] [--checks <명령과 결과> --checks-exit <종료 코드|none>] [--closeout <거부한 줄>] [--stopped <멈춘 까닭과 사용자가 정할 것>] [--out <파일>]`;
const FILES = /\S+\.(png|jpe?g|webp|gif|svg|avif|bmp|html?)\b|https?:\/\/\S+/gi; // a size in a file name is not what the user said of the screen

// "800×600 (목표.png의 픽셀 크기)": where a run got the size, written down as if the user had said it.
const MEASURED = /(픽셀|화소|그림|이미지|사진|파일|레퍼런스|\.(png|jpe?g|webp))\s*(의|에서)?\s*(원본|실제|픽셀|해상도)?\s*(크기|해상도|치수)|(pixel|image|picture|file|reference)('s)?\s+(pixel\s+)?(size|dimensions?|resolution)/i;

class Bad extends Error {}
const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const isPng = (file) => readFileSync(file).subarray(0, 4).toString("hex") === "89504e47";

// --- the approval

// Both numbers of the viewport in the user's own words, however they are written: 800x600, 가로 800 세로 600, 1,440 by 900.
function numbersIn(text) {
  const plain = text.split(/\r?\n/).filter((l) => !MEASURED.test(l)).join("\n").replace(FILES, " ");
  return new Set([...(plain.match(/\d+/g) || []), ...(plain.match(/\d{1,3}(?:,\d{3})+/g) || []).map((n) => n.replace(/,/g, ""))].map(Number));
}

// What was said after the question: the words that are there on top of the ones it had.
function answerTo(asked, said) {
  if (!asked || said.length <= asked.said.length) return [];
  const old = [...asked.said];
  return said.filter((s) => !old.includes(s) || !old.splice(old.indexOf(s), 1));
}

/**
 * Whether this picture at this viewport may be written down as approved. `asked`: the question sent before, with the
 * words it had then. Either the user's words hold both numbers of the viewport, or this very picture and viewport were
 * asked about and words came back. A picture made in this run has to have been asked about in both cases.
 */
export function granted({ viewport, said, asked, made, sha256 }) {
  const answer = answerTo(asked, said);
  const shown = answer.length > 0 && asked.sha256 === sha256;
  if (shown && asked.viewport === viewport) return true;
  const all = numbersIn((answer.length ? answer : said).join("\n"));
  return (shown || !made) && viewport.split("x").every((n) => all.has(Number(n)));
}

const pending = (dir) => join(dir, "approval-question.json");
function readAsked(dir) {
  return existsSync(pending(dir)) ? JSON.parse(readFileSync(pending(dir), "utf8")) : null;
}

const wordsOf = (v) => (/\.md$/i.test(v) && existsSync(v) ? readFileSync(v, "utf8").replace(/^\uFEFF/, "") : v).trim();

function sizeOf(file, given) {
  if (given) {
    if (!/^[1-9]\d{1,4}x[1-9]\d{1,4}$/.test(given)) throw new Bad(`--viewport 는 800x600 꼴: ${given}`);
    return given;
  }
  if (!isPng(file)) throw new Bad("PNG 가 아닌 그림은 --viewport 를 함께 줌");
  const { width, height } = decodePng(readFileSync(file));
  return `${width}x${height}`;
}

// What was asked. The session's record tells whether it had asked in its own words, without approve's question or in its place.
const reworded = (a, sent) => Boolean(sent) && !(a.asked && plain(sent).includes(plain(a.asked.question)));
function askedText(a, sent) {
  if (a.asked) return `${a.asked.question}${reworded(a, sent) ? " (approve 가 낸 문장. 이 세션이 실제로 보낸 글은 이와 달라 맨 아래에 있음)" : ""}`;
  if (sent === null) return "approve 가 낸 물음은 없음. 달리 물었는지는 세션 기록에서 확인하지 못함";
  return sent ? "approve 가 낸 물음은 없음. 승인한 말 바로 앞에 이 세션이 보낸 글은 맨 아래에 있음" : "없음(이 세션이 글을 보내기 전에 사용자가 정함)";
}

function approvalText(a, sent) {
  const quote = (s) => s.split(/\r?\n/).map((l) => `> ${l}`).join("\n");
  const quoted = a.said.map(quote).join("\n>\n");
  return [
    "# 승인 기록", "",
    `- 목표 그림: ${a.reference} (원본 ${a.source}, sha256 ${a.sha256})`,
    `- viewport: ${a.viewport}`,
    `- 물은 글: ${askedText(a, sent)}`,
    "- 승인한 말 원문:", "", quoted, "",
    `<!-- visual-loop ${JSON.stringify(a).replace(/[<>]/g, (c) => `\\u00${c.charCodeAt(0).toString(16)}`)} -->`, "",
    ...(reworded(a, sent) ? ["승인한 말 바로 앞에 이 세션이 보낸 글:", "", quote(sent), ""] : []),
  ].join("\n");
}

// What approve was given, read and checked.
function request(dir, { reference: src = "", said = [], viewport, made = false }) {
  if (!existsSync(src)) throw new Bad(`--reference 의 그림이 없음: ${src}`);
  const words = said.map(wordsOf).filter(Boolean);
  if (!words.length) throw new Bad("--said 에 사용자가 한 말을 원문 그대로 줌");
  const [ext, png] = [extname(src).toLowerCase(), isPng(src)];
  if ((ext === ".png") !== png) throw new Bad(`확장자와 내용이 다름(PNG ${png ? "인데" : "가 아닌데"} ${ext}): ${src}`);
  return { reference: `reference${ext}`, source: basename(src), sha256: sha(src), viewport: sizeOf(src, viewport), said: words, asked: readAsked(dir), made };
}

function approve(dir, o) {
  const a = request(dir, o);
  mkdirSync(dir, { recursive: true });
  if (!granted(a)) return ask(dir, a);
  const kept = join(dir, a.reference);
  dropOldShot(dir, a);
  if (resolve(o.reference) !== resolve(kept)) copyFileSync(o.reference, kept);
  writeFileSync(join(dir, "approval.md"), approvalText(a, textBefore(a.said, process.env)));
  if (a.asked) unlinkSync(pending(dir));
  const lines = [`승인을 적음: ${join(dir, "approval.md")}, 목표 ${kept}, ${wordsText(a)}`];
  if (a.reference !== "reference.png") lines.push(`픽셀 비교는 PNG 만 읽음. 스샷에 쓰는 브라우저로 ${kept} 를 열어 ${a.viewport} 로 찍은 PNG 를 ${join(dir, "reference.png")} 로 둠`);
  return { code: 0, lines: [...lines, "다음 할 일: ralph 로 구현(4단계)"] };
}

// reference.png of a JPEG is a shot of it. One that is left from another picture or viewport is not this one's.
function dropOldShot(dir, a) {
  const file = join(dir, "reference.png");
  if (a.reference === "reference.png" || !existsSync(file)) return;
  const was = recorded(dir);
  if (was?.sha256 !== a.sha256 || was.viewport !== a.viewport) renameSync(file, join(dir, "reference.old.png"));
}

function whyNot(a) {
  if (a.asked?.sha256 === a.sha256 && a.asked.viewport === a.viewport) return "물은 뒤에 더해진 말이 없음. 답은 앞서 준 말을 그대로 둔 채 --said 를 하나 더 줌";
  return a.made ? "이번에 만들거나 찍은 그림이라 사용자가 아직 보지 못함" : `사용자의 말에 화면 크기 ${a.viewport} 이 없음. 그림의 크기에서 읽은 값은 승인이 아님`;
}

function ask(dir, a) {
  const question = `목표 그림은 ${a.source}, 화면 크기(viewport)는 ${a.viewport} 으로 진행해도 될까요? 그림이나 크기가 다르면 알려 주세요.`;
  const same = a.asked?.sha256 === a.sha256 && a.asked.viewport === a.viewport;
  if (!same) writeFileSync(pending(dir), `${JSON.stringify({ question, viewport: a.viewport, sha256: a.sha256, said: a.said }, null, 2)}\n`);
  return {
    code: 1,
    lines: [
      `승인이 아님: ${whyNot(a)}`,
      "지금 할 일: 그림의 경로와 함께 아래 글을 답으로 보내고 턴을 끝냄. 답을 받기 전에는 구현도 ralph 도 하지 않고 하위 에이전트에도 맡기지 않음",
      "답을 받으면 뜻을 읽음. 그렇게 하자는 말이면 처음 말과 답을 각각 --said 로 주고 approve 를 다시 돌림. 다른 크기를 말했으면 그 크기를 --viewport 로 함께 줌. 거절, 미룸, 되물음은 승인이 아니니 approve 를 돌리지 않고 더 물음",
      "", question,
    ],
  };
}

// What approve wrote down; null when there is no approval.md or another hand wrote it.
function recorded(dir) {
  const file = join(dir, "approval.md");
  const m = existsSync(file) && /<!-- visual-loop (\{.*\}) -->/.exec(readFileSync(file, "utf8"));
  return m ? JSON.parse(m[1]) : null;
}

function readApproval(dir) {
  const a = recorded(dir);
  if (!a) return { why: existsSync(join(dir, "approval.md")) ? "approval.md 를 approve 가 쓰지 않음" : "approval.md 가 없음" };
  if (!granted(a)) return { why: "approval.md 의 말이 승인이 아님" };
  const ref = join(dir, a.reference);
  if (!existsSync(ref) || sha(ref) !== a.sha256) return { why: `${a.reference} 가 승인한 그림이 아님` };
  return existsSync(join(dir, "reference.png")) ? { a } : { why: `${a.reference} 를 ${a.viewport} 로 찍은 reference.png 가 없음`, a };
}

// --- the shots and their verdicts

/** { ok, v } of verdict-<n>.json; `why` says what is wrong with it. */
export function readVerdict(dir, n) {
  const file = join(dir, `verdict-${n}.json`);
  if (!existsSync(file)) return { ok: false, why: "없음" };
  let v;
  try {
    v = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return { ok: false, why: "JSON 이 아님" };
  }
  const fine = Number.isInteger(v?.score) && v.score >= 0 && v.score <= 100 && Array.isArray(v.differences);
  return fine ? { ok: true, v } : { ok: false, why: "score(0~100 정수)나 differences 가 없음" };
}

const shotsIn = (dir) => (existsSync(dir) ? readdirSync(dir) : []).flatMap((f) => /^shot-([1-9]\d*)\.png$/.exec(f)?.[1] ?? []).map(Number).sort((a, b) => a - b);

// Which shot and which reference each verdict is about, noted when the judge is asked for or the verdict first seen.
const bookOf = (dir) => join(dir, "judged.json");
const pairOf = (dir, n) => ({ shot: sha(join(dir, `shot-${n}.png`)), reference: sha(join(dir, "reference.png")) });

// Sets aside the verdicts about another picture, then notes the pictures that are there now.
function settle(dir, shots) {
  const book = existsSync(bookOf(dir)) ? JSON.parse(readFileSync(bookOf(dir), "utf8")) : {};
  const lines = [];
  for (const n of shots) {
    const [was, now, file] = [book[n], pairOf(dir, n), join(dir, `verdict-${n}.json`)];
    if (was && (was.shot !== now.shot || was.reference !== now.reference) && existsSync(file)) {
      renameSync(file, join(dir, `verdict-${n}.old.json`));
      lines.push(`verdict-${n}.json 은 지금의 ${was.shot === now.shot ? "reference.png" : `shot-${n}.png`} 를 본 판정이 아니라 verdict-${n}.old.json 으로 옮김`);
    }
    const same = was && was.shot === now.shot && was.reference === now.reference;
    book[n] = same ? was : { ...now, ...(was && was.reference !== now.reference && { again: true }) };
  }
  writeFileSync(bookOf(dir), `${JSON.stringify(book, null, 2)}\n`);
  return lines;
}

// The shots that had no verdict when a later one was there: the screen was changed again before anyone judged it. Those of
// another reference (again) wait for a second verdict and are not meant.
function skipped(dir, bare, last) {
  const book = JSON.parse(readFileSync(bookOf(dir), "utf8"));
  for (const { n } of bare) if (n < last && !book[n].again) book[n].skipped = true;
  writeFileSync(bookOf(dir), `${JSON.stringify(book, null, 2)}\n`);
  return Object.keys(book).filter((n) => book[n].skipped && existsSync(join(dir, `shot-${n}.png`)));
}

// A verdict that is not what the judge answered is written anew from the answer: a run left out of it that no difference in
// weight was seen, and nobody could tell that the judge had missed one. Only an answer begun after the shot is about it.
const PARTS = ["score", "verdict", "category_match", "differences", "suggestions", "reasoning"];
function restore(dir, shots) {
  const slashed = (s) => s.replace(/\\/g, "/");
  const given = shots.map((n) => ({ n, shot: resolve(dir, `shot-${n}.png`), ...readVerdict(dir, n) })).filter(({ ok, v }) => ok && !v.same_as && v.independent !== false);
  const answers = given.length ? judgeAnswers(process.env, Math.min(...given.map(({ shot }) => changedAt(shot)))) : [];
  return given.flatMap(({ n, shot, v }) => {
    const told = answers.filter((a) => a.start >= changedAt(shot) && slashed(a.asked).includes(slashed(shot))).pop()?.v;
    const off = told ? PARTS.filter((k) => JSON.stringify(told[k]) !== JSON.stringify(v[k])) : [];
    if (!off.length) return [];
    writeFileSync(join(dir, `verdict-${n}.json`), `${JSON.stringify(told, null, 2)}\n`);
    return [`verdict-${n}.json 이 판정 에이전트의 답과 달라(${off.join(", ")}) 그 답 그대로 다시 적음`];
  });
}

const sizeIn = (file) => [16, 20].map((at) => readFileSync(file).readUInt32BE(at));

/**
 * What size a shot should have, null when it is right. The comparison lays the two on each other from the top left and
 * scales nothing, so a reference as wide as the viewport at a scale in quarters, as screens have (1, 1.25, 1.5, 2), is
 * met at that width; and at its height too, unless it is a longer page. Any other, a shorter one too, is not the
 * viewport's: the user chose another size than the picture's, be it one of the same shape (1536x1024 at 1440x960).
 * There the width is the viewport's, at any whole scale.
 */
export function rightSize([w, h], [rw, rh], viewport) {
  const [vw, vh] = viewport.split("x").map(Number);
  const scale = rw / vw;
  if (scale < 1 || !Number.isInteger(scale * 4) || rh < vh * scale) return w > 0 && w % vw === 0 ? null : `너비 ${vw}(viewport ${viewport}, 배율 1)`;
  const whole = rh === vh * scale;
  if (w === rw && (h === rh || !whole)) return null;
  return `${whole ? `${rw}x${rh}` : `너비 ${rw}`}(viewport ${viewport}, 배율 ${scale})`;
}

function samePixels(dir, n, m) {
  const [a, b] = [n, m].map((k) => readFileSync(join(dir, `shot-${k}.png`)));
  const d = a.equals(b) ? { size: true, max: 0 } : diffPng(a, b, 0);
  return d.size && d.max === 0;
}

// A shot with the very pixels of a judged one takes over its verdict, with the reason in it.
function carry(dir, shots) {
  const lines = [];
  for (const n of shots.filter((k) => readVerdict(dir, k).why === "없음")) {
    const m = shots.filter((k) => k < n && readVerdict(dir, k).ok).reverse().find((k) => samePixels(dir, n, k));
    if (!m) continue;
    writeFileSync(join(dir, `verdict-${n}.json`), `${JSON.stringify({ ...readVerdict(dir, m).v, same_as: { shot: `shot-${m}.png`, verdict: `verdict-${m}.json`, differing_pixels: 0 } }, null, 2)}\n`);
    lines.push(`shot-${n}.png 는 shot-${m}.png 와 다른 화소가 0개라 verdict-${m}.json 을 verdict-${n}.json 으로 이어 적음. 두 스샷끼리 견준 것이고, 목표 그림과의 차이는 diff-${n}.md 에 있음`);
  }
  return lines;
}

// The first line of the measurements while there is no verdict: a run read them right after its shot and edited.
const EARLY = (n) => `판정 전임. 판정 에이전트만 읽음. verdict-${n}.json 을 저장하기 전에는 화면 코드를 고치지 않음\n`;
function measured(dir, n) {
  const file = join(dir, `diff-${n}.md`);
  return existsSync(file) ? readFileSync(file, "utf8").replace(EARLY(n), "").trim() : `재지 않음(앞 스샷의 판정이 없음)`;
}

function writeDiffs(dir, shots, viewport) {
  const ref = join(dir, "reference.png");
  for (const n of shots) {
    const [file, shot] = [join(dir, `diff-${n}.md`), join(dir, `shot-${n}.png`)];
    const judged = readVerdict(dir, n).ok;
    if (n !== shots.at(-1) && judged && existsSync(file) && !readFileSync(file, "utf8").startsWith(EARLY(n))) continue;
    const said = rightSize(sizeIn(shot), sizeIn(ref), viewport) ? undefined : `스샷은 승인한 viewport ${viewport} 에 맞으므로 다시 찍지 않는다. 크기의 차이도 남은 차이다`;
    writeFileSync(file, `${judged ? "" : EARLY(n)}${compare(ref, shot, said).join("\n")}\n`);
    if (!judged) return;
  }
}

function state(dir) {
  const { a, why } = readApproval(dir);
  const shots = shotsIn(dir);
  if (why) return { a, why, shots, carried: [], bare: [] };
  const moved = settle(dir, shots);
  const carried = [...moved, ...restore(dir, shots), ...carry(dir, shots)];
  writeDiffs(dir, shots, a.viewport);
  const bare = shots.map((n) => ({ n, ...readVerdict(dir, n) })).filter((x) => !x.ok);
  const last = shots.at(-1);
  if (!last) return { a, shots, carried, bare };
  const [is, right] = [sizeIn(join(dir, `shot-${last}.png`)), rightSize(sizeIn(join(dir, `shot-${last}.png`)), sizeIn(join(dir, "reference.png")), a.viewport)];
  return { a, shots, carried, bare, last, skipped: skipped(dir, bare, last), v: readVerdict(dir, last).v, size: right && `shot-${last}.png 의 크기가 ${is.join("x")} 임. 맞는 크기는 ${right}` };
}

// The judge's whole instruction. What this session saw or hopes for is not in it.
export function judgeText(dir, n) {
  const at = (f) => resolve(dir, f);
  return [
    "파일을 쓰거나 명령을 실행하지 않는다. 아래 세 파일을 직접 열어 보고(그림은 Read 나 view_image) JSON 하나만 답한다.",
    `레퍼런스: ${at("reference.png")}`, `스샷: ${at(`shot-${n}.png`)}`, `측정값: ${at(`diff-${n}.md`)}`,
    "스샷이 레퍼런스와 얼마나 같은지 배치, 간격, 글자, 색, 위계로 본다. 색, 크기, 자리, 끝 모양은 눈으로 같다고 하지 말고 측정값으로 말한다. 측정값에 없는 수를 어림해 적지 않는다.",
    "글자 굵기는 측정값에 말이 없어도 눈으로 견준다. 제목, 본문, 단추 등 글자 자리마다 두 그림의 획을 견줘 한쪽이 더 굵거나 가늘면 differences 에 적는다. 측정값에 획의 양이 적힌 글자는 그 수를 함께 적고, 그 수와 어긋나는 쪽으로 어림하지 않는다.",
    `score 는 0~100 정수. verdict 는 pass(${PASS} 이상), revise, fail 중 하나. differences 는 차이, suggestions 는 그 차이마다 고칠 것.`,
    '{"score": 0, "verdict": "revise", "category_match": false, "differences": ["..."], "suggestions": ["..."], "reasoning": "..."}',
  ];
}

// A run that stopped at 88 never ran report and wrote by hand that it had tidied what it had not. It read the first three
// lines of next, so this one stands second.
const reportOf = (dir) => `node '${fileURLToPath(import.meta.url)}' report '${dir}'`;
const stopText = (dir) => `멈춤 조건에 걸려 여기서 멈추면 보고를 손으로 쓰지 말고 이 명령이 낸 글을 보냄: ${reportOf(dir)} (슬롭 정리나 검토나 시험을 했으면 --ralph, --reviewer, --checks, --checks-exit 를 더함)`;

// --- the names of the colors and the spacing

const codex = (dir) => /[\\/]\.omx[\\/]/.test(resolve(dir));
const repoOf = (dir) => git(dir, "rev-parse", "--show-toplevel")?.trim() || resolve(dir).replace(/[\\/]\.om[cx][\\/].*$/, "");
const keptBare = (dir) => join(dir, "tokens.md");

const listed = (list) => `${list.length}가지(${list.slice(0, 5).join(", ")}${list.length > 5 ? " 등" : ""})`;

/**
 * What sends the run back: { left: ["색 9가지(#f3ebd9, ...)"], names }, empty as soon as a kind has one name. What the
 * report says of the names is in wrote and unread. `why` when it is meant so; null when it cannot tell.
 */
function bareValues(dir) {
  const [repo, began] = [repoOf(dir), ["approval.md", "shot-1.png"].map((f) => changedAt(join(dir, f))).filter(Boolean)];
  const h = began.length ? hardcoded(repo, baseOf(repo, "", Math.min(...began))) : null;
  if (!h) return null;
  const say = (kind, list) => (list.length ? [`${kind} ${listed(list)}`] : []);
  return { ...h, left: [...say("색", h.color), ...say("간격", h.space)], why: existsSync(keptBare(dir)) ? readFileSync(keptBare(dir), "utf8").trim() : "" };
}

function nameLines(dir, { last, v }, { left, names }) {
  return [
    `다음 할 일: 이름 붙이기. shot-${last}.png 는 ${v.score}점이지만 이 작업이 더한 ${left.join("와 ")}가 값 그대로이고, 이름을 쓴 곳이 하나도 없음`, stopText(dir),
    names.length ? `저장소가 이미 이름을 두는 파일(${names.join(", ")})에 맞춰 더하고, 화면은 그 이름을 씀` : "저장소가 쓰는 방식(CSS 변수, Sass 변수, Tailwind 눈금, 테마 파일)이 있으면 거기에, 없으면 그 화면의 CSS 변수(:root)로 옮기고 규칙이 그 이름을 쓰게 함",
    `값은 바꾸지 않음. 옮긴 뒤 shot-${last + 1}.png 를 찍고 next 를 다시 돌림. 화소가 같으면 판정은 이어 적힘`,
    `값 그대로가 맞을 때만(변수를 못 쓰는 메일 서식, 그렇게 정한 저장소의 규칙) 그 근거를 적음: node '${fileURLToPath(import.meta.url)}' next '${dir}' --tokens '<까닭과 근거 파일>'`,
  ];
}

function kindLine(kind, { named, bare }) {
  if (!named && !bare.length) return `${kind}은 더한 것 없음`;
  return `${kind}은 ${named ? "이름 있음" : "이름 없음"}, 값 그대로${bare.length ? ` ${listed(bare)}` : "인 것 없음"}`;
}

function namesLine(bare) {
  if (!bare) return "색과 간격의 이름: 재지 못함(견줄 git 커밋이 없음)";
  const { wrote: { color, space }, unread, why } = bare;
  return [
    `색과 간격의 이름: ${kindLine("색", color)}`, kindLine("간격", space),
    ...(why && color.bare.length + space.bare.length ? [`까닭: ${why}`] : []),
    ...(unread.length ? [`읽지 못해 세지 않은 파일 ${listed(unread)}`] : []),
    "작업 전 커밋 뒤에 더하거나 바꾼 줄의 CSS 속성과 Tailwind 클래스에서 #, rgb() 꼴의 색과 px, rem, em 간격만 셈",
  ].join(". ");
}

// Which two pictures a number is about: a reviewer took "0 pixels differ", said of two shots of the run, for the picture's.
const comparedLines = (dir, { last, v }) => [
  `마지막 스샷 shot-${last}.png 를 목표 그림과 견준 값: ${measured(dir, last).split("\n")[0]}`,
  ...(v.same_as ? [`"다른 화소 0개"(verdict-${last}.json 의 differing_pixels)는 shot-${last}.png 를 이 작업의 앞 스샷 ${v.same_as.shot} 와 견준 것이다. 목표 그림과 견준 값이 아니다.`] : []),
];

// What ralph's reviewer has to know of the picture. One rejected the work for the contrast of colors the user had approved
// in it: nothing the run could change.
export const reviewerText = (dir, s) => [
  `목표 그림 ${resolve(dir, "reference.png")} 은 사용자가 승인한 것이다. 그 그림에 있는 색, 크기, 배치는 거절 까닭이 아니다. 그 그림에서 온 염려(명도비 등 접근성)는 거절하지 말고 '남길 것: <한 줄>' 로 하나씩 적는다.`,
  ...comparedLines(dir, s),
  "코드의 결함, 못 미친 수용 기준, 그림에 없는데 이 작업이 만든 문제(요소의 종류나 이름, 키보드 조작 등)는 그대로 거절한다.",
  "판정은 마지막에 'VERDICT: APPROVE' 나 'VERDICT: REJECT' 한 줄로 적는다.",
];

// A run left the cleaning out because it had changed little.
const DESLOP = "승인받은 뒤 `oh-my-claudecode:ai-slop-cleaner` 스킬로 이 작업이 바꾼 파일의 슬롭 정리. 바꾼 것이 적다는 것은 건너뛸 까닭이 아니고, ralph 를 --no-deslop 으로 시작했을 때만 뺌";

// The steps after the 90, one order for all: a report sent before cancel is turned back by OMC's Stop hook.
function endLines(dir, s) {
  const { last } = s;
  const signoff = join(dirname(fileURLToPath(import.meta.url)), "ralph-signoff.mjs"), id = process.env.CLAUDE_CODE_SESSION_ID || "<세션 번호>";
  return [
    "다음 할 일은 이 차례다. 답은 마지막에 한 번만 냄",
    `1. ralph 의 검토자에게 지금 코드를 보임. 지시에 맨 아래의 [검토자에게 줄 글] 을 그대로 넣음. 거절하면 고치고 다시 받음. ${codex(dir) ? "슬롭 정리는 ralph 의 절차대로 함" : DESLOP}. 화면 코드가 바뀌었으면 shot-${last + 1}.png 를 찍고 next 를 다시 돌림`,
    codex(dir) ? "2. ralph 를 그 절차대로 끝맺음" : `2. 승인을 PRD 에 적음: node '${signoff}' '${repoOf(dir)}' . 그 출력대로 closeout, verify 까지 함(둘 다 --session ${id} 가 있어야 함). cancel 은 아직 부르지 않음. 거부되면 손으로나 OMC 의 dist 함수로 채우지 않고 3 의 --closeout 에 거부한 줄을 적음`,
    `3. 이 명령을 돌려 나온 글을 마지막 답으로 보냄${codex(dir) ? "" : ". ralph 가 켜져 있으면 글 대신 ralph 를 끄는 호출을 내니, 그대로 부른 뒤 같은 턴에서 같은 명령을 다시 돌림"}: ${reportOf(dir)} --ralph '<슬롭 정리에서 한 것만. 검토의 회차와 판정은 이 명령이 기록에서 옮김>' --reviewer <approved|rejected|none> --checks '<명령과 결과>' --checks-exit <종료 코드|none>`,
    "", "[검토자에게 줄 글]", ...reviewerText(dir, s),
  ];
}

const bullets = (list) => (list.length ? list.map((d) => `- ${d}`) : ["- 없음"]);

function editLines(dir, { last, v }) {
  return [
    `다음 할 일: 편집. shot-${last}.png 는 ${v.score}점(${PASS} 미만)`, stopText(dir),
    "아래 측정값대로 고침. 순서는 면 색, 면과 테두리, 글자 크기, 글자 자리. 판정자의 말이 측정값과 어긋나면 측정값을 따름",
    "글은 '옮길 값' 이나 '곱할 값' 이 있을 때만 그 값을 씀. '가르지 못함' 이나 '맞지 않음' 인 글은 코드의 font-size, letter-spacing, 글꼴을 보고 까닭을 정하고, 0px 인 쪽 끝은 옮기지 않음. 크기를 고친 글의 자리는 다음 측정값으로 맞춤. '굵기가 다를 수 있음' 인 글은 font-weight 를 먼저 고침",
    "", measured(dir, last), "",
    "판정자가 적은 차이(측정값에 없는 것만 더 고침):", ...bullets(v.differences), "",
    `고친 뒤 shot-${last + 1}.png 를 찍고 next 를 다시 돌림`,
  ];
}

// The viewport with the user's own words for it, so that a report cannot call the picture's size the user's.
function wordsText({ viewport, said }) {
  const last = said.at(-1).replace(/\s+/g, " ");
  return `viewport ${viewport}, 사용자 말 "${last.length > 120 ? `${last.slice(0, 120)}(줄임)` : last}"`;
}

function judged(dir, s, tokens) {
  if (tokens) writeFileSync(keptBare(dir), `${tokens}\n`);
  const bare = bareValues(dir);
  if (bare?.left.length && !bare.why) return [1, nameLines(dir, s, bare)];
  return [0, [`판정 끝: shot-${s.last}.png 가 ${s.v.score}점`, ...endLines(dir, s)]];
}

function next(dir, { tokens } = {}) {
  const s = state(dir);
  if (s.why) return { code: 3, lines: [`다음 할 일: 승인(3단계). ${s.why}`, "승인 전에는 구현도 ralph 도 하지 않고 하위 에이전트에도 맡기지 않음"] };
  const done = (code, lines) => ({ code, lines: [`승인 확인: 목표 ${s.a.reference}, ${wordsText(s.a)}`, ...s.carried, ...lines] });
  if (!s.shots.length) return done(1, ["다음 할 일: ralph 로 구현하고 shot-1.png 를 찍음(4단계). 고치기 전에 찍는 화면은 번호 없이 before.png", "색과 간격은 처음부터 저장소의 토큰이나 CSS 변수로 두고 규칙은 그 이름을 씀. 값 그대로 두면 90점 뒤에 다시 하게 됨"]);
  if (s.size) return done(1, [`다음 할 일: 다시 찍기. ${s.size}`, `같은 이름 shot-${s.last}.png 로 다시 찍고 next 를 다시 돌림. 판정은 그 뒤에 받음`, stopText(dir)]);
  if (s.bare.length) {
    const { n } = s.bare[0];
    return done(1, [`다음 할 일: 판정. 판정이 없는 스샷 ${s.bare.map((x) => `shot-${x.n}.png(verdict-${x.n}.json ${x.why})`).join(", ")}`, `판정 에이전트를 띄워 아래 지시를 그대로 주고, 받은 JSON 을 ${join(dir, `verdict-${n}.json`)} 에 저장한 뒤 next 를 다시 돌림. 그 전에는 화면 코드를 고치지 않고, 뒤의 스샷은 재지 않음`, stopText(dir), "", ...judgeText(dir, n)]);
  }
  if (s.v.score < PASS) return done(1, editLines(dir, s));
  return done(...judged(dir, s, tokens));
}

// --- the report

function left(s, o, bare, seen) {
  if (s.why) return [`승인: ${s.why}`];
  return [
    s.shots.length ? null : "스샷이 없음",
    s.size || null,
    ...s.bare.map((x) => `verdict-${x.n}.json ${x.why}`),
    s.v && s.v.score < PASS ? `마지막 점수 ${s.v.score} 이 ${PASS} 미만` : null,
    bare?.left.length && !bare.why ? `${bare.left.join(", ")}가 이름 없이 값 그대로임` : null,
    ...leftOf(o),
    ...refusedLines(o, seen).why,
  ].filter(Boolean);
}

// Words like "3 failed" are not read: what came out is given as a word and a number of their own.
function leftOf(o) {
  return [
    o.ralph ? null : "ralph 의 슬롭 정리(--ralph)가 없음",
    o.reviewer !== "approved" ? `ralph 검토자의 승인이 없음(--reviewer ${o.reviewer || "없음"})` : null,
    o.checks ? null : "빌드와 시험(--checks)이 없음",
    o.checks && !["0", "none"].includes(o["checks-exit"]) ? `빌드와 시험이 통과하지 않음(--checks-exit ${o["checks-exit"] || "없음"})` : null,
    o.closeout ? "ralph 의 마무리 기록(closeout)이 거부됨" : null,
    o.stopped ? "여기서 멈춤" : null,
  ];
}

function verdictLine(dir, s) {
  if (!s.v) return `판정: 없음(${s.last ? `verdict-${s.last}.json` : "스샷"})`;
  const from = s.v.same_as ? `(앞 스샷 ${s.v.same_as.shot} 와 다른 화소 0개라 ${s.v.same_as.verdict} 를 이어 적음. 목표 그림과의 차이는 아래 '남은 차이')` : "";
  const scores = s.shots.map((n) => readVerdict(dir, n).v?.score ?? "없음").join(", ");
  return `판정: ${join(dir, `verdict-${s.last}.json`)}, score ${s.v.score}, 스샷 shot-${s.last}.png${from}, ${s.v.independent === false ? "독립 판정 아님" : "독립 판정"}. 점수 흐름 ${scores}`;
}

const madeLines = (dir, o, seen) => [
  `ralph 의 슬롭 정리: ${o.ralph ? cleaningOf(o.ralph).kept || "적은 말이 검토의 회차나 판정이라 싣지 않음" : "하지 않음"}`,
  ...reviewLines(o, seen),
  `빌드와 시험: ${o.checks ? `${o.checks} (종료 코드 ${o["checks-exit"] || "없음"})` : "하지 않음"}`,
  ...(o.closeout ? [`ralph closeout: 거부됨. ${o.closeout}`] : []),
  ...(codex(dir) ? [] : [costLine(repoOf(dir), process.env)]),
];

// The answers of the reviewers since the approval, oldest first, from the runtime's record of them. None when there is no
// record. In Codex a sub-agent often runs ralph and starts the reviewer itself, so those of sub-agents count (nested).
function reviewsOf(dir) {
  const since = changedAt(join(dir, "approval.md"));
  return since ? readReviews({ codex: codex(dir), since, env: process.env, planned: false, nested: true })?.after ?? [] : [];
}

const reviewLines = (o, seen) => (seen.length
  ? ["레퍼런스 승인 뒤의 검토(런타임 기록의 판정 줄, 시간 순):", ...seen.map((r, i) => `${i + 1}. ${r.label}: ${r.line ?? "판정 줄 없음"}`)]
  : [`ralph 의 검토: 검토 기록을 읽지 못함(승인 뒤에 이 세션이 띄운 검토자의 답을 런타임 기록에서 찾지 못함). 이 실행이 적은 판정은 ${o.reviewer || "없음"}`]);

// What --ralph says of the reviews is the model's memory of them: a sentence with their number or their verdict is left out.
const OF_REVIEW = /검토|리뷰|아키텍|review|architect|critic|verdict|approv|reject|\brounds?\b|승인(?!된)|거절|반려|판정|\d\s*(?:회차|차(?![례이]))/i;
function cleaningOf(text) {
  const all = text.split(/(?<=[.;!?])\s+|\r?\n/).filter((x) => x.trim()), kept = all.filter((x) => !OF_REVIEW.test(x));
  return { kept: kept.join(" "), cut: kept.length < all.length };
}
const CUT = "--ralph 에서 검토의 회차나 판정을 말한 문장은 뺐음(검토는 기록에서 옮김). 빠진 문장에 슬롭 정리에서 한 것이 있었으면, 그것만 적어 이 명령을 다시 돌림\n";

// Whose verdict it is: the role in Claude Code's label, or the whole label where the role says nothing; Codex's name without its number.
const seatOf = (label) => /\((?!general-purpose|claude|default|종류 모름)([^()]+)\)$/.exec(label)?.[1] ?? label.replace(/[_-]?r?\d+$/, "");
const REFUSES = /^(?:[^:]*(?:VERDICT|architectStatus|판정)[\s*_`]*:)?[\s>#*_`[-]*(?:NOT\s+APPROVED?|REJECT(?:ED)?|REVISE|ITERATE|BLOCK(?:ED)?|REQUEST[\s_]CHANGES|FAIL(?:ED)?)\b/;

// `--reviewer approved` against the last verdict line. Only a plain refusal goes against it. When a seat of another name has
// approved, the refusal may not be of ralph's reviewer: that is told and holds nothing up.
function refusedLines(o, seen) {
  const said = seen.filter((r) => r.line), last = said.at(-1);
  if (o.reviewer !== "approved" || !last || approved(last.line) || !REFUSES.test(last.line)) return { why: [], told: [] };
  const lasts = new Map(said.map((r) => [seatOf(r.label), r.line])), line = `${last.label}: ${last.line}`;
  if (![...lasts.values()].some(approved)) return { why: [`검토자의 마지막 판정 줄이 승인이 아니라 --reviewer approved 와 어긋남(${line})`], told: [] };
  return { why: [], told: [`마지막 판정 줄이 승인이 아님(${line}). 승인한 검토자와 이름이 달라 ralph 검토자의 판정인지 가리지 못함`] };
}

// The report command as it was called, for after ralph is off. A quote or a line break in a value would not come through a shell.
function sameReport(dir, o) {
  const given = Object.entries(o);
  return given.some(([, v]) => /['\r\n]/.test(v)) ? "바로 앞에 실행한 report 명령을 인자까지 그대로 다시 실행한다" : [reportOf(dir), ...given.map(([k, v]) => `--${k} '${v}'`)].join(" ");
}

// A refused closeout is in the first line: one report said it was done, and further down that it had been refused.
function headLines(why, o) {
  if (!why.length) return ["visual-ralph: 완료"];
  return [`visual-ralph: 미완료${o.closeout ? "(ralph 의 마무리 기록이 거부됨)" : ""}`, `미완료 까닭: ${why.join(". ")}`, ...(o.stopped ? [`멈춘 까닭과 사용자가 정할 것: ${o.stopped}`] : [])];
}

function report(dir, o) {
  mkdirSync(dir, { recursive: true });
  const { stop, note } = codex(dir) ? {} : holdAnswer(repoOf(dir), process.env, { counter: join(dir, ".cancel-asks"), command: sameReport(dir, o) });
  if (stop) return { code: 1, file: null, held: true, lines: [stop] };
  const [s, file] = [state(dir), o.out || join(dir, "report.md")];
  const bare = s.last ? bareValues(dir) : null;
  const seen = reviewsOf(dir), why = left(s, o, bare, seen);
  const rest = s.last ? [measured(dir, s.last), "판정자가 적은 차이(눈으로 본 것이 섞임. 위의 잰 값과 어긋나면 잰 값이 맞음):", ...(s.v ? bullets(s.v.differences) : ["- 판정이 없어 모름"])] : ["재지 못함"];
  return {
    code: why.length ? 1 : 0, file, note: `${note ?? ""}${o.ralph && cleaningOf(o.ralph).cut ? CUT : ""}`,
    lines: [
      ...headLines(why, o),
      s.a ? `승인: ${join(dir, "reference.png")}, ${join(dir, "approval.md")}, ${wordsText(s.a)}` : "승인: 없음",
      verdictLine(dir, s),
      ...(s.skipped?.length ? [`판정을 받기 전에 다음 스샷을 찍은 것: ${s.skipped.map((n) => `shot-${n}.png`).join(", ")}`] : []),
      ...madeLines(dir, o, seen),
      ...(s.last ? [namesLine(bare)] : []),
      ...refusedLines(o, seen).told.concat(watchLines(seen.at(-1))).map((l) => `남은 것: ${l}`),
      "남은 차이:", ...rest,
      `이 보고의 파일: ${file}`,
    ],
  };
}

// The text to send and, last, what to do with it: one run sent its own summary in English, and named a report file that was not there.
const SEND = "사용자는 이 출력을 보지 못함. 두 표지 사이의 글을 모두 그대로, 언어도 그대로 마지막 답으로 보냄. 빼거나 바꾸거나 요약하지 않음. 그 앞이나 뒤에 바꾼 것의 설명, 이 글을 고쳐 말하는 글, 인사를 덧붙이지 않음(검사를 거치지 않아 사실과 어긋난 일이 있었음). 보낸 뒤에 Stop 훅, 알림, 예약이 다시 부르면 시킨 일만 하고, 이 명령을 다시 돌려 나온 글 전체를 마지막 답으로 다시 보냄";
const GO_ON = "부를 수 있는데 부르지 않은 것이 남았으면 보내지 않고 그것부터 함. 멈춤 조건에 걸려 여기서 멈추면 아래대로 보내고, 멈춘 까닭(부른 것과 오류 원문)과 사용자가 정할 것은 답에 덧붙이지 않고 --stopped '<그 말>' 을 더해 이 명령을 다시 돌려 이 글에 넣음. ";
// A summary was sent after all of that, without seven places: the very last line says where the answer begins and ends.
const wholeText = (text) => {
  const lines = text.trimEnd().split("\n");
  return `마지막 답의 첫 줄은 "${lines[0]}", 끝 줄은 "${lines.at(-1)}" 이고 그 사이까지 모두 ${lines.length}줄임. 그 앞이나 뒤에 더 적은 글과 새로 쓴 요약은 마지막 답이 아님`;
};
const sendText = (text, code) => `[보낼 글]\n${text}[보낼 글 끝]\n지금 할 일: ${code ? GO_ON : ""}${SEND}\n${wholeText(text)}\n`;

// --- the command line

const TAKES = { approve: ["reference", "viewport", "said"], next: ["tokens"], report: ["ralph", "reviewer", "checks", "checks-exit", "closeout", "stopped"] };
const FORMS = { reviewer: /^(approved|rejected|none)$/, "checks-exit": /^(\d+|none)$/ };
// "없음" is no reason and nothing done. For a refusal or a stop it says that there was none.
const NOTHING = /^[\s"'`([]*(없음|없다|없습니다|해당 ?(사항 ?)?없음|none|no|nothing|n\/?a|null|undefined|false|-+)[\s"'`)\].]*$/i;
const NONE_IS_FINE = ["closeout", "stopped"];
const NEEDS_WORDS = ["tokens", "ralph", "checks"];
function formed(k, v) {
  if (NEEDS_WORDS.includes(k) && NOTHING.test(v)) throw new Bad(`--${k} 의 "${v}" 는 까닭이나 한 일이 아님. 하지 않았으면 이 인자를 빼고, 저장소에 돌릴 것이 아예 없으면 무엇을 보고 그렇게 정했는지 적음`);
  if (FORMS[k] && !FORMS[k].test(v)) throw new Bad(`--${k} 의 값이 틀림: ${v}\n${USAGE}`);
  return v;
}
const RUN = { approve, next, report };

function options(cmd, rest) {
  const o = {};
  for (let i = 0; i < rest.length; i += 2) {
    const [k, v] = [rest[i].replace(/^--/, ""), rest[i + 1]];
    if (cmd === "approve" && rest[i] === "--made") {
      o.made = true;
      i -= 1;
      continue;
    }
    if (rest[i] === k || ![...TAKES[cmd], "out"].includes(k) || v === undefined) throw new Bad(`모르는 인자이거나 값이 없음: ${rest[i]}\n${USAGE}`);
    if (NONE_IS_FINE.includes(k) && NOTHING.test(v)) continue;
    o[k] = k === "said" ? [...(o.said || []), v] : formed(k, v);
  }
  return o;
}

function parse([cmd = "", dir = "--", ...rest]) {
  if (!Object.prototype.hasOwnProperty.call(TAKES, cmd) || dir.startsWith("--")) throw new Bad(USAGE);
  return { cmd, dir, o: options(cmd, rest) };
}

function main(argv) {
  if (argv.includes("--help")) return process.stdout.write(`${USAGE}\n`), 0;
  try {
    const { cmd, dir, o } = parse(argv);
    const { code, lines, file = o.out, held, note = "" } = RUN[cmd](dir, o);
    const text = `${lines.join("\n")}\n`;
    if (file) writeFileSync(file, text);
    process.stdout.write(cmd === "report" && !held ? note + sendText(text, code) : text);
    return code;
  } catch (e) {
    process.stderr.write(`${e instanceof Bad ? "" : "visual-loop: "}${e.message}\n`);
    return 2;
  }
}

const real = (p) => {
  try {
    return realpathSync.native(p);
  } catch {
    return p;
  }
};
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) process.exitCode = main(process.argv.slice(2));
