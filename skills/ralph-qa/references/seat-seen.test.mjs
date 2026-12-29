// Tests for seat-seen.mjs: what a round's seats were shown, held to what is there now.
// Run from the repo root: node --test skills/ralph-qa/references/seat-seen.test.mjs
import { strict as assert } from "node:assert";
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { world } from "../../../scripts/test-fixtures/seat-world.mjs";
import { topLevel } from "./seat-payload.mjs";
import { authorIn, changedSince, treeOf, withoutNotes } from "./seat-seen.mjs";

const WIN = process.platform === "win32";

// A repo with a.txt changed, and `since()`: the names that have changed since the tree was taken.
function taken(t, before = () => {}) {
  const w = world(t);
  const at = (name) => join(w.repo, name);
  before(at, w);
  const repo = () => topLevel(w.repo, w.env, w.dir);
  const base = w.git("rev-parse", "HEAD^{tree}").stdout.trim();
  const was = JSON.parse(JSON.stringify(treeOf(repo(), base)));
  return { w, at, was, since: () => changedSince(was, repo()).sort() };
}

test("a content, a new file, a removed one and a renamed one are changes; the same bytes written again, staged or committed are none", (t) => {
  const { w, at, since } = taken(t, (p) => writeFileSync(p("new.txt"), "n\n"));
  assert.deepEqual(since(), []);
  writeFileSync(at("a.txt"), "two\n");
  w.git("add", "-A");
  assert.deepEqual(since(), []);
  w.git("commit", "-qm", "work");
  assert.deepEqual(since(), []);
  writeFileSync(at("a.txt"), "tow\n");
  assert.deepEqual(since(), ["a.txt"], "the same size");
  writeFileSync(at("a.txt"), "two\n");
  rmSync(at("README.md"));
  renameSync(at("new.txt"), at("새 이름.txt"));
  assert.deepEqual(since(), ["README.md", "new.txt", "새 이름.txt"]);
});

test("what OMC and OMX write for themselves is left out, their plans and ignored files as git has them", (t) => {
  const { at, since } = taken(t, (p) => writeFileSync(p(".gitignore"), "*.log\n"));
  for (const d of [".omc/state", ".omx/logs", ".omx/plans", "sub/.omc"]) mkdirSync(at(d), { recursive: true });
  for (const f of [".omc/state/s.json", ".omx/logs/l.txt", ".omx/plans/prd.md", "sub/.omc/x.txt", "run.log"]) writeFileSync(at(f), "x\n");
  assert.deepEqual(since(), [".omx/plans/prd.md", "sub/.omc/x.txt"]);
});

test("links, names git cannot take on a line and files nobody can read stop nothing", { skip: WIN && "links, line breaks and modes of POSIX" }, (t) => {
  const odd = ["line\nbreak.txt", '"quoted".txt', "__proto__"];
  const { at, since } = taken(t, (p) => {
    for (const n of odd) writeFileSync(p(n), "x\n");
    symlinkSync("a.txt", p("link"));
    symlinkSync("nowhere", p("dead"));
  });
  assert.deepEqual(since(), []);
  for (const n of odd) writeFileSync(at(n), "longer\n");
  rmSync(at("link"));
  symlinkSync("README.md", at("link"));
  assert.deepEqual(since(), [...odd, "link"].sort());
});

test("a tree that cannot be read stops no prepare", { skip: WIN ? "modes of POSIX" : process.getuid() === 0 && "root reads every file" }, (t) => {
  const w = world(t);
  writeFileSync(join(w.repo, "locked.txt"), "x\n");
  chmodSync(join(w.repo, "locked.txt"), 0);
  const p = w.prepare();
  assert.equal(p.code, 0, p.stderr);
  assert.equal(JSON.parse(readFileSync(join(p.d, "seen.md"), "utf8")).tree, null);
});

test("only whole records of the author's word are left out, every other byte stays", () => {
  const note = '{"kind":"reported","id":"a","iter":0,"exit":null,"text":"통과"}';
  const kept = Buffer.concat([Buffer.from(`{"kind":"observed","text":"reported"}\r\n`), Buffer.from([0xff, 0xfe, 10]), Buffer.from(`${note} 라고 적음\n`)]);
  assert.deepEqual(withoutNotes(Buffer.concat([Buffer.from(`\ufeff${note}\r\n`), kept, Buffer.from(`${note}\n`)])), { body: kept, notes: 2 });
  assert.deepEqual(withoutNotes(kept), { body: kept, notes: 0 });
  assert.deepEqual(authorIn([], ["src/a.mjs"], Buffer.from(`+${note}\n`)), ["게이트 기록의 reported 줄"]);
  assert.deepEqual(authorIn([{ kind: "file", path: "C:\\p\\.omc\\plans\\a.md" }], ["src/a.mjs"], Buffer.from("")), ["C:/p/.omc/plans/a.md"]);
});
