// Tests for seat-seen.mjs: what a round's seats were shown, held to what is there now.
// Run from the repo root: node --test skills/ralph-qa/references/seat-seen.test.mjs
import { strict as assert } from "node:assert";
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { world } from "../../../scripts/test-fixtures/seat-world.mjs";
import { sessionStart } from "./seat-answers.mjs";
import { topLevel } from "./seat-payload.mjs";
import { authorIn, authorParts, changedSince, treeOf, withoutNotes } from "./seat-seen.mjs";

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
  assert.deepEqual(authorParts([{ kind: "file", path: "C:\\p\\.omc\\plans\\a.md" }], ["src/a.mjs"]), ["C:/p/.omc/plans/a.md"]);
});

test("a document written since the session began is the author's; the user's, a record, a changed file and a sole subject are not", (t) => {
  const w = world(t);
  const env = { CLAUDE_CODE_SESSION_ID: "s1" };
  w.session("claude-haiku-5-5", new Date(Date.now() - 3600000).toISOString());
  const put = (file, ago = 0) => {
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, "글\n");
    utimesSync(file, (Date.now() - ago) / 1000, (Date.now() - ago) / 1000);
    return file;
  };
  const listed = (line, short) => {
    const { json } = w.prepare([], { spec: `${line}\n`, env, ...(short ? { short } : {}) });
    assert.equal(json.ok, !json.stop, json.message);
    return json.stop === "author-text" ? json.detail : [];
  };
  const out = (name, ago) => put(join(w.dir, "밖", name), ago);
  assert.deepEqual(listed(`review ${out("메모.md")}`), ["메모.md"]);
  assert.deepEqual(listed(`file ${out("note.txt")}`), ["note.txt"], "a `file` line reaches the seat too");
  put(join(w.repo, ".omc", "notes", "b.md"));
  assert.deepEqual(listed("review .omc/notes/b.md"), [".omc/notes/b.md"]);
  assert.deepEqual(listed(`review ${out("old.md", 7200000)}`), [], "there before the session");
  assert.deepEqual(listed(`review ${out("Guide.md")}`, "사용자 요청: guide.md 대로 고쳐 줘.\n수용 기준:\n1. x\n"), [], "the request names it");
  for (const name of ["author-tests.md", "evidence.md", "gate-block.md", "gate-tests-2-3.md", "list.stdout"]) assert.deepEqual(listed(`review ${out(name)}`), [], name);
  const chain = (name) => (put(join(w.repo, ".omx", "ultra-chain", "261229-0814-f4e1", name)), `.omx/ultra-chain/261229-0814-f4e1/${name}`);
  for (const name of ["task.md", "rules-for-review.md", "qa/local-r1.md", "mock/a.md"]) assert.deepEqual(listed(`review ${chain(name)}`), [], name);
  const input = chain("build-critic-input-r1.md");
  assert.deepEqual(listed(`file ${input}`), [input]);
  put(join(w.repo, "README.md"));
  assert.deepEqual(listed("file README.md"), [], "a file of the repo");
  writeFileSync(join(w.repo, "a.txt"), "one\n");
  writeFileSync(join(w.repo, "README.md"), "rules\n");
  assert.deepEqual(listed(`review ${out("계획.md")}`), [], "with no diff it is what is judged");
});

test("the session's beginning comes from its own record in either runtime, the inner one's of two", (t) => {
  const w = world(t);
  const env = { HOME: w.home, CLAUDE_CONFIG_DIR: join(w.home, ".claude"), CODEX_HOME: join(w.home, ".codex") };
  const [early, late] = ["2026-12-27T01:00:00.000Z", "2026-12-27T02:00:00.000Z"];
  assert.equal(sessionStart({ ...env, CLAUDE_CODE_SESSION_ID: "s1" }), null, "no record");
  w.session("claude-haiku-5-5");
  assert.equal(sessionStart({ ...env, CLAUDE_CODE_SESSION_ID: "s1" }), null, "a record with no time");
  w.session("claude-haiku-5-5", early);
  assert.equal(sessionStart({ ...env, CLAUDE_CODE_SESSION_ID: "s1" }), Date.parse(early));
  const id = "01a2b773-1ad5-70c1-b03c-3e90d548c02c";
  const folder = join(w.home, ".codex", "sessions", "2026", "12", "27");
  mkdirSync(folder, { recursive: true });
  const quoted = JSON.stringify({ type: "session_meta", payload: { id, text: '{"timestamp":"2020-01-01T00:00:00.000Z"}' }, timestamp: late });
  writeFileSync(join(folder, `rollout-2026-12-27T11-00-00-${id}.jsonl`), `${quoted}\n`);
  assert.equal(sessionStart({ ...env, CODEX_THREAD_ID: id }), Date.parse(late));
  assert.equal(sessionStart({ ...env, CODEX_THREAD_ID: id, CLAUDE_CODE_SESSION_ID: "s1" }), Date.parse(late));
});
