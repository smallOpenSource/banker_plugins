/**
 * seat-seen: what the seats of a round were shown, for `report` to tell what it cannot tell from the verdicts.
 * prepare writes it into <d>/seen.md, `verdicts --from <d>` keeps it as <v>/seen-<iteration>.md:
 *   author  the author's own text that got into raw.md, which the source-independent seat reads: plans, the files the
 *           author wrote in this session, `reported` lines
 *   tree    the work tree then: every file that differs from the commit, and the review files, each with its hash
 *
 * A gate record holds the author's word too: a run listed evidence.md in spec.md, and "Architect와 Critic 모두 VERDICT:
 * APPROVE" out of its `reported` lines reached that seat, while the report said 프레이밍 ✅. Another run fixed a file
 * after its last verdict and ran the gate again: its report showed 20 tests where the seats had seen 19. A third
 * answered a blocker with a note of its own in the temp folder, `review <the note>`, and its report said 프레이밍 ✅.
 */
import { readFileSync, readlinkSync } from "node:fs";
import { basename, join, resolve } from "node:path";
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
// Of those the plan itself: what a review before the build judges. The spec beside it is the author's own criteria.
const PLAN = /(?:^|\/)\.om[cx]\/(?:plans\/.+|ultra-chain\/[^/]+\/03-[^/]+)\.md$/i;
const slashes = (p) => p.replace(/\\/g, "/");
export const isPlan = (p) => PLAN.test(slashes(p));

const DOCUMENT = /\.(?:md|mdx|markdown|txt|rst|adoc|org)$/i;
// The runner's and the gate's own files, and the output of the author's tests, which the skill sends as a `review` line.
const RECORD = /^(?:evidence|author-tests|gate-block|gate-[a-z0-9-]+-\d+-\d+)\.md$/;
// OMC's and OMX's folders in the repo, but not what an ultra-chain run keeps beside the author's text: the request, the
// rules for reviewers, and its folders of mockups and outputs.
const TOOL_FOLDER = /^\.om[cx]\/(?!ultra-chain\/[^/]+\/(?:task\.md$|rules-for-review\.md$|.+\/))/i;

// Names a `review` or `file` part that is a document written since the session began (`start`, ms), when it is outside
// the repo or in a tool's folder there; null for any other. One the user's `request` (in lower case) names is the user's
// or the work asked for. With `start` not known (null) none is named. `relOf`: a path under a folder, or null.
export const writtenBy = ({ top, request, start, relOf }) => ({ kind, path }) => {
  const full = resolve(top, path);
  const [name, rel] = [basename(full), relOf(top, full)];
  if (!["review", "file"].includes(kind) || !DOCUMENT.test(name) || RECORD.test(name) || (rel && !TOOL_FOLDER.test(rel))) return null;
  if (request.includes(name.toLowerCase())) return null;
  return start !== null && lstatOr(full)?.mtimeMs >= start ? rel || name : null;
};

// The parts of spec.md that are the author's text: plans, and what `written` names. In a diff of plans alone, or with
// none, the `review` lines are what is judged, whoever wrote them, as a diff is. The author's spec next to a plan under
// review, and any `file` or `gate` line, is still the author's word on it: runs put 02-spec.md there, and it went unsaid.
export function authorParts(spec, names, written = () => null) {
  const reviewed = names.some((n) => !AUTHOR.test(n)) ? [] : spec.filter((u) => u.kind === "review");
  const beside = reviewed.some((u) => isPlan(u.path));
  const judged = (u) => reviewed.includes(u) && !(beside && AUTHOR.test(slashes(u.path)) && !isPlan(u.path));
  const nameOf = (u) => (AUTHOR.test(slashes(u.path)) ? slashes(u.path) : written(u));
  return [...new Set(spec.filter((u) => u.kind !== "new" && !judged(u)).map(nameOf).filter(Boolean))];
}

// The author's text in `raw`: `parts` (authorParts), plan files in the diff, and `reported` lines a diff carries.
export function authorIn(parts, names, raw) {
  const plans = names.some((n) => !AUTHOR.test(n)) ? names.filter((n) => AUTHOR.test(n)) : [];
  return [...new Set([...plans, ...parts, ...(linesOf(raw).some(isNote) ? ["게이트 기록의 reported 줄"] : [])])].map((n) => n.replace(/[\r\n]/g, " "));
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
