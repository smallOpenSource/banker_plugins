// Product files changed before the build stage may start. `init` keeps what the working tree already had beside the
// commit it began from; later calls compare with that, so the user's own changes from before the run are never named.
// The state folders of the inner skills (.omc, .omx) hold no product code and are left out. Pure Node and git.
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { git } from "./chain-ledger.mjs";

// Such a folder also stands inside others: OMC's hooks make one wherever a sub-agent's working folder is.
const STATE_FOLDERS = [".omc", ".omx", ".git"];
export const inStateFolder = (path) => path.split("/").some((part) => STATE_FOLDERS.includes(part));

function stateOf(file) {
  try {
    const s = lstatSync(file);
    if (s.isSymbolicLink()) return `link ${readlinkSync(file)}`;
    return s.isFile() ? createHash("sha256").update(readFileSync(file)).digest("hex") : "folder";
  } catch (e) {
    return e.code === "ENOENT" ? "gone" : "unread";
  }
}

// Every path that differs from `commit` (all tracked files when the repo has no commit yet) or is new and not ignored,
// with its state. A folder of new files counts as one path. null when git cannot tell.
export function treeState(repo, commit) {
  const changed = git(repo, commit ? ["diff", "--name-only", "--no-renames", "-z", commit, "--"] : ["ls-files", "-z"]);
  const added = git(repo, ["ls-files", "--others", "--exclude-standard", "--directory", "--no-empty-directory", "-z"]);
  if (changed === null || added === null) return null;
  const paths = [...new Set(`${changed}\0${added}`.split("\0"))].filter((p) => p && !inStateFolder(p));
  return { commit, files: Object.fromEntries(paths.map((p) => [p, stateOf(join(repo, p))])) };
}

// What changed since `tree` was kept: `new` was not there, `clean` was as committed, `dirty` already had the user's changes.
export function changedSinceStart(repo, tree) {
  const now = treeState(repo, tree.commit);
  if (!now) return [];
  const paths = [...new Set([...Object.keys(tree.files), ...Object.keys(now.files)])].filter((p) => tree.files[p] !== now.files[p]);
  const known = (p) => tree.commit && git(repo, ["cat-file", "-e", `${tree.commit}:${p}`]) !== null;
  return paths.map((path) => ({ path, was: Object.prototype.hasOwnProperty.call(tree.files, path) ? "dirty" : known(path) ? "clean" : "new" }));
}
