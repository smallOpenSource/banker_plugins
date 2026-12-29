/**
 * seat-seen: what the seats of a round were shown, for `report` to tell what it cannot tell from the verdicts.
 * prepare writes it into <d>/seen.md, `verdicts --from <d>` keeps it as <v>/seen-<iteration>.md:
 *   author  the author's own text that got into raw.md, which the source-independent seat reads
 *
 * A gate record holds the author's word too: a run listed evidence.md in spec.md, and "Architect와 Critic 모두 VERDICT:
 * APPROVE" out of its `reported` lines reached that seat, while the report said 프레이밍 ✅.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isFile } from "./run-folder.mjs";

export const SEEN = "seen.md";
export const seenFile = (iter) => `seen-${iter}.md`;

// A line of gate-evidence.mjs's `note`, as it stands in the record, in a copy of it or in a diff.
function isNote(line) {
  if (!line.includes('"reported"')) return false;
  try {
    const r = JSON.parse(line.replace(/^\xef\xbb\xbf|^[-+ ]/, ""));
    return r.kind === "reported" && ["id", "iter", "text"].every((k) => k in r);
  } catch {
    return false;
  }
}

// latin1 both ways: every byte of the lines that stay is kept.
const linesOf = (buf) => (buf.includes('"reported"') ? buf.toString("latin1").split("\n") : []);

// A part's bytes without the `reported` lines, by the shape of the line: the name and the folder of a copy say nothing.
export function withoutNotes(buf) {
  const notes = linesOf(buf).filter(isNote).length;
  return notes ? { body: Buffer.from(linesOf(buf).filter((l) => !isNote(l)).join("\n"), "latin1"), notes } : { body: buf, notes };
}

// Where the skills that call ralph-qa keep the plan and what they made of the request.
const AUTHOR = /(?:^|\/)\.om[cx]\/(?:plans\/.+|ultra-chain\/[^/]+\/0[1235]-[^/]+)\.md$/i;

// The author's text in `raw`: plan files among the diff's names and the parts of spec.md, and `reported` lines a diff
// carries. In a diff of such files alone, or with none, they are what is judged.
export function authorIn(spec, names, raw) {
  const parts = spec.filter((u) => u.kind !== "new").map((u) => u.path.replace(/\\/g, "/"));
  const plans = names.some((n) => !AUTHOR.test(n)) ? [...names, ...parts].filter((n) => AUTHOR.test(n)) : [];
  return [...new Set([...plans, ...(linesOf(raw).some(isNote) ? ["게이트 기록의 reported 줄"] : [])])].map((n) => n.replace(/[\r\n]/g, " "));
}

export const authorTodo = (author) => `출처-독립 좌석이 읽는 raw.md 에 저자의 글이 있다: ${author.join(", ")}. spec.md 에 적은 것이면 그 줄을 빼고 경로를 --author-file 로 준 뒤 prepare 를 다시 한다. diff 에 저절로 든 것이면 그대로 둔다. report 가 프레이밍 축을 ⬜ 로 적는다`;

// What a round's seats were shown, or null for a round `verdicts` was given no <d> of.
export function readSeen(dir, iter) {
  const file = join(dir, seenFile(iter));
  return isFile(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
}
