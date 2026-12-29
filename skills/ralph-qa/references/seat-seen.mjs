/**
 * seat-seen: what the seats of a round were shown, for `report` to tell what it cannot tell from the verdicts.
 * prepare writes it into <d>/seen.md, `verdicts --from <d>` keeps it as <v>/seen-<iteration>.md:
 *   author  the author's own text that got into raw.md, which the source-independent seat reads
 *   tree    the work tree then: every file that differs from the commit, and the review files, each with its hash
 *
 * A gate record holds the author's word too: a run listed evidence.md in spec.md, and "Architect와 Critic 모두 VERDICT:
 * APPROVE" out of its `reported` lines reached that seat, while the report said 프레이밍 ✅. Another run fixed a file
 * after its last verdict and ran the gate again: its report showed 20 tests where the seats had seen 19.
 */
import { readFileSync, readlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { isFile, lstatOr } from "./run-folder.mjs";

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

// ---- the work tree

const zList = (buf) => String(buf).split("\0").filter(Boolean);
// What OMC and OMX write while they run is no part of the work; their plans are.
const TOOL_STATE = /^\.om[cx]\/(?!plans\/)/;

// Each name with its content's hash, or what it is when it is no file git can read by its name on a line. git hashes them
// (nothing is written): this runner loads no crypto module.
function hashed(git, top, names) {
  const what = (st, p) => (!st ? "gone" : st.isSymbolicLink() ? `link ${readlinkSync(p)}` : st.isFile() ? `${st.size} ${st.mtimeMs}` : "other");
  const out = new Map(names.map((n) => [n, what(lstatOr(resolve(top, n)), resolve(top, n))]));
  const plain = names.filter((n) => isFile(resolve(top, n)) && !lstatOr(resolve(top, n)).isSymbolicLink() && !/[\r\n]|^"/.test(n));
  const ids = plain.length ? String(git(["hash-object", "--no-filters", "--stdin-paths"], { input: `${plain.join("\n")}\n` }).stdout).trim().split("\n") : [];
  plain.forEach((n, i) => out.set(n, ids[i]));
  return out;
}

// The files of the work tree at `top` that are not as the tree `base` has them, new ones too, and `review` (paths outside
// the diff). Held to a tree, not to HEAD: a commit of the same content changes nothing. `index`: a copy to read in place of
// the repo's own index.
export function treeOf({ git, top, index }, base, review = []) {
  const changed = zList(git(["diff", "--name-only", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", "--ignore-submodules=dirty", base, "--"], { index }).stdout);
  const added = zList(git(["ls-files", "-z", "--others", "--exclude-standard"], { index }).stdout);
  const names = [...new Set([...changed, ...added].filter((n) => !TOOL_STATE.test(n)).concat(review))];
  return { repo: top, base, review, files: [...hashed(git, top, names)] };
}

// The files that are not as they were in `was`. A review file that is gone since was a run's own (an output in <d>).
export function changedSince(was, repo) {
  const [then, now] = [new Map(was.files), new Map(treeOf(repo, was.base, was.review).files)];
  return [...new Set([...then.keys(), ...now.keys()])].filter((n) => then.get(n) !== now.get(n) && !(was.review.includes(n) && now.get(n) === "gone"));
}

// What a round's seats were shown, or null for a round `verdicts` was given no <d> of.
export function readSeen(dir, iter) {
  const file = join(dir, seenFile(iter));
  return isFile(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
}
