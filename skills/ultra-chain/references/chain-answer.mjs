// The last answer of a run that has ended, held against final.md (chain-final.mjs wrote it), for the Stop hooks of both
// runtimes. Claude Code: chain-stop.mjs. Codex: banker's own Stop hook (hooks/ralph-continue-codex.mjs), which loads this
// file from the plugin folder or from the copy `banker setup --codex` puts under hooks-custom. So it uses Node alone.
//
// One run on Codex had the whole text, typed it out again as its last answer, and two values came out changed: a hash
// that stood nowhere, and one seat's lens for another's. An answer that is not the text at all is asked for ANSWER_BACKS
// times at most, one with other lines LINE_BACKS times; then it is let through as it is.
import { existsSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export const ANSWER_BACKS = 2;
export const LINE_BACKS = 1;
const ANSWER_DUE = 30 * 60 * 1000; // an end older than this belongs to an earlier turn
const SHOWN = 5;
const RUN_ID = /^\d{6}-\d{4}-[0-9a-f]+$/;
const TURN_FILE = ".turn.json";

/** Which session writes this run, and what the Stop hook counts of it. */
export function readTurn(dir) {
  try {
    const turn = JSON.parse(readFileSync(join(dir, TURN_FILE), "utf8"));
    return turn && typeof turn === "object" && !Array.isArray(turn) ? turn : {};
  } catch {
    return {};
  }
}
export function writeTurn(dir, turn) {
  const part = join(dir, `${TURN_FILE}.${process.pid}`);
  writeFileSync(part, `${JSON.stringify(turn)}\n`);
  // The other Stop hook (reply-check.mjs) reads this file at the same stop, and Windows refuses the move while it does.
  // A move that failed let the turn end with the run half done.
  for (const rest of [10, 25, 60, 120, 0]) {
    try {
      return renameSync(part, join(dir, TURN_FILE));
    } catch (e) {
      if (!rest || !["EPERM", "EBUSY", "EACCES"].includes(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, rest);
    }
  }
}

/** The run this session wrote to last, or null. The session may stand in a subfolder (one stood in the run folder itself). */
export function runOf(session, cwd, { home, project }) {
  const up = [];
  for (let d = cwd && resolve(cwd); d && d !== up.at(-1); d = dirname(d)) up.push(d);
  const bases = [...new Set([project, ...up].filter(Boolean).map((d) => join(d, home, "ultra-chain")))].filter((d) => existsSync(d));
  const mine = bases.flatMap((base) => readdirSync(base).filter((name) => RUN_ID.test(name)).map((name) => join(base, name)))
    .map((dir) => ({ dir, turn: readTurn(dir) })).filter(({ turn }) => turn.session === session);
  return mine.sort((a, b) => (b.turn.at ?? 0) - (a.turn.at ?? 0))[0] ?? null;
}

// Spaces, the marks a renderer eats and a full stop at the end are no difference; a letter is.
const bare = (s) => s.replace(/[`*\s]/g, "").replace(/\.$/, "");
const linesOf = (text) => text.split(/\r?\n/).filter((line) => bare(line) && !/^[|\s:-]+$/.test(line));

const GATES = "- 게이트 기록 폴더: ", GONE = `${GATES}남아 있지 않음`;
// final.md as it holds now. One run made it before the folder of the gate records was removed; its answer said so rightly and was
// sent back for the line that had become false. The line is put right in the file too.
function finalNow(dir) {
  const file = join(dir, "final.md"), text = readFileSync(file, "utf8");
  const [line, at] = /^- 게이트 기록 폴더: 남아 있음\((.+)\)$/m.exec(text) ?? [];
  if (!line || existsSync(at)) return text;
  const now = text.replace(line, () => GONE);
  try {
    writeFileSync(file, now);
  } catch {
    // the answer is still held against the line as it is now
  }
  return now;
}
// Said in other words, that the folder is gone is no other value.
const toldGone = (said) => (/게이트 기록 폴더:[^\n]+/.exec(said) ?? ["남아 있음"]).every((s) => !s.includes("남아 있음"));

// { final: whether `said` is that text, by its first line and its headings, wrong: its lines that `said` has otherwise }.
function against(said, text) {
  const [got, lines] = [bare(said), linesOf(text)];
  const has = (line) => got.includes(bare(line));
  return { final: got.startsWith(bare(lines[0] ?? "")) && lines.filter((line) => line.startsWith("## ")).every(has), wrong: lines.filter((line) => !has(line) && !(line === GONE && toldGone(said))) };
}

/**
 * What to ask of the last answer `said` of a run that ended at `t`: { nth, final, wrong }, or null when it is given,
 * asked for often enough, or not due. `made`: final.md stands for that end.
 */
export function askAgain({ dir, turn }, t, said, made) {
  if (typeof said !== "string" || turn.answered === t || !(Date.now() - Date.parse(t) < ANSWER_DUE)) return null;
  const { final, wrong } = made ? against(said, finalNow(dir)) : { final: false, wrong: [] };
  const { nth = 0, lines = 0 } = turn.asked?.t === t ? turn.asked : {};
  const over = (final && !wrong.length) || nth >= ANSWER_BACKS || (final && lines >= LINE_BACKS);
  writeTurn(dir, { ...turn, ...(over ? { answered: t } : { asked: { t, nth: nth + 1, lines: lines + (final ? 1 : 0) } }) });
  return over ? null : { nth: nth + 1, final, wrong };
}

/** The words for an answer that has the text with other lines in it. */
export function wrongLines(dir, { wrong }) {
  const more = wrong.length > SHOWN ? `\n- 그 밖에 ${wrong.length - SHOWN}줄` : "";
  return `ultra-chain 실행의 마지막 답이 최종 보고와 다름. ${join(dir, "final.md")} 에 있는데 답에 그대로 있지 않은 줄(파일의 글):\n`
    + `${wrong.slice(0, SHOWN).map((line) => `- ${line.trim().slice(0, 400)}`).join("\n")}${more}\n`
    + `그 파일을 파일 도구로 끝까지 다시 읽고, 첫 줄부터 끝 줄까지 글자 그대로 마지막 답으로 다시 보냄. 값을 기억으로 적지 않고, 고친 줄만 따로 보내거나 덧붙이지 않음(이 까닭으로 돌려보내는 것은 많아야 ${LINE_BACKS}번)`;
}

/** Codex: the reason to send the last answer back for this Stop input, or null. Only a run whose text chain-final.mjs made. */
export function codexAnswer(input) {
  const run = input?.session_id ? runOf(input.session_id, input.cwd, { home: ".omx" }) : null;
  const t = run?.turn.final, file = run && join(run.dir, "final.md");
  // A record after the text was made: the run goes on, or the text is to be made again.
  if (!t || !existsSync(file) || statSync(join(run.dir, "events.jsonl")).mtimeMs > statSync(file).mtimeMs) return null;
  const ask = askAgain(run, t, input.last_assistant_message, true);
  if (!ask) return null;
  return ask.final ? wrongLines(run.dir, ask) : `ultra-chain 실행의 마지막 답이 아직 아님. 손으로 쓴 요약은 최종 보고가 아님. ${file} 을 파일 도구로 끝까지 읽어, `
    + `첫 줄부터 끝 줄까지 글자 그대로 마지막 답으로 보냄. 덧붙이지 않음(이 까닭으로 돌려보내는 것은 많아야 ${ANSWER_BACKS}번, 지금 ${ask.nth}번째)`;
}
