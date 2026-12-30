// Tests for seat-seen.mjs: what a round's seats were shown, held to what is there now.
// Run from the repo root: node --test skills/ralph-qa/references/seat-seen.test.mjs
import { strict as assert } from "node:assert";
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { world } from "../../../scripts/test-fixtures/seat-world.mjs";
import { sessionStart } from "./seat-answers.mjs";
import { topLevel } from "./seat-payload.mjs";
import { authorIn, authorParts, changedSince, isPlan, treeOf, withoutNotes } from "./seat-seen.mjs";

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

// ── a review with no diff: the plan is what is judged ────────────────────────

const A = "APPROVE";
const RUN = ".omc/ultra-chain/261230-1858-7e09";
/** The words of a command the runner gives, as a shell reads them. */
const words = (command) => [...command.matchAll(/'([^']*)'|"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
// A repo with nothing changed, the run folder of a chain in it (ignored), its plan and its spec. The path has a space and Korean.
function planned(t) {
  const w = world(t);
  writeFileSync(join(w.repo, "a.txt"), "one\n");
  writeFileSync(join(w.repo, ".gitignore"), ".omc/\n.omx/\n");
  w.git("add", ".gitignore");
  w.git("commit", "-qm", "ignore");
  const put = (name, text) => { const file = join(w.repo, ...name.split("/")); mkdirSync(join(file, ".."), { recursive: true }); writeFileSync(file, text); return file; };
  const [plan, spec] = [put(`${RUN}/03-plan.md`, "# 계획\nPLAN-LINE\n"), put(`${RUN}/02-spec.md`, "# 명세\nSPEC-LINE\n")];
  const env = { CLAUDE_CODE_SESSION_ID: "s1" };
  w.session("claude-haiku-5-5", new Date(Date.now() - 3600000).toISOString());
  const raw = (d) => readFileSync(join(d, "raw.md"), "utf8");
  const again = (json) => { const [node, script, ...args] = words(json.next.at(-1)); assert.deepEqual([node, /seat-run\.mjs$/.test(script)], ["node", true]); return w.run(args, env); };
  const axis = (p) => {
    p.seats.forEach((s, i) => w.claude(`p${i}${p.dir.slice(-6)}`, s.prompt, [`답\nVERDICT: ${A}`]));
    const v = w.run(["verdicts", "--iter", "1", "--from", p.dir], env).json.dir;
    return w.run(["report", "--dir", v, "--runtime", "claude", "--no-gates", "계획 검토"], env).json.text.find((l) => l.startsWith("독립성 축"));
  };
  return { ...w, put, plan, spec, env, raw, again, axis };
}
const REVIEW = ["--no-gates", "계획 검토", "--adversarial", "--lens", "plan", "--agents", "3"];

test("the session of 2026-12-30 (270w): spec.md empty, the plan and the spec as --author-file: doing what the stop says seats the round", (t) => {
  const w = planned(t);
  const { d, code, stderr, json } = w.prepare(["--author-file", w.plan, "--author-file", w.spec, ...REVIEW], { env: w.env });
  assert.deepEqual([code, json.stop, json.dir], [3, "no-diff", d]);
  assert.match(stderr, /보낼 diff 가 없다\. next 대로 이어 한다/);
  assert.equal(json.next.length, 3, "one thing to do: the line and the command");
  assert.match(json.next[0], /저자가 쓴 계획이어도 되고[^\n]*author-text 로 멈추지 않는다/);
  assert.equal(json.next[1], `review ${w.plan.replaceAll("\\", WIN ? "/" : "\\")}`);
  assert.doesNotMatch(json.next[2], /03-plan\.md/);
  assert.match(json.next[2], /02-spec\.md[^\n]*--lens 'plan' --agents 3 --adversarial$/);
  writeFileSync(join(d, "spec.md"), `${json.next[1]}\n`);
  const done = w.again(json);
  assert.equal(done.code, 0, done.stderr);
  assert.equal(done.json.seats.length, 3);
  assert.match(w.raw(d), /PLAN-LINE/);
  assert.doesNotMatch(w.raw(d), /SPEC-LINE/);
  assert.match(readFileSync(join(d, "seat-1.md"), "utf8"), /02-spec\.md/, "the spec goes to the seats that judge by it");
  assert.doesNotMatch(readFileSync(join(d, "si-seat.md"), "utf8"), /02-spec\.md/);
  assert.match(w.axis({ ...done.json, dir: d }), /프레이밍 ✅/, "what is judged is no framing of it");
});

test("the plan as a review line from the start stops nothing, written in this session or not; the spec beside it is still the author's", (t) => {
  const w = planned(t);
  const first = w.prepare(["--author-file", w.spec, ...REVIEW], { env: w.env, spec: `review ${w.plan}\n` });
  assert.equal(first.code, 0, first.stderr);
  assert.doesNotMatch(first.json.todo ?? "", /저자의 글/);
  for (const [i, kind] of ["review", "file"].entries()) {
    const spec = `review ${w.plan}\n${kind} ${RUN}/02-spec.md\n`;
    const p = w.prepare(REVIEW, { env: w.env, spec, id: `a1b2c3d${i}` });
    assert.deepEqual([p.json.stop, p.json.detail], ["author-text", [`${RUN}/02-spec.md`]], kind);
    assert.match(p.json.message, /이번에 검토할 계획 자체면 그대로 두고/);
    const kept = w.run(["prepare", "--dir", p.d, "--repo", w.repo, "--base", "HEAD", "--id", `a1b2c3d${i}`, ...REVIEW], w.env);
    assert.equal(kept.code, 0, "sent back once");
    assert.match(w.axis({ ...kept.json, dir: p.d }), /프레이밍 ⬜\([^\n]*02-spec\.md/);
  }
});

test("a round with a diff: the plan in spec.md is sent back as before", (t) => {
  const w = planned(t);
  writeFileSync(join(w.repo, "a.txt"), "two\n");
  for (const kind of ["review", "file", "gate"]) {
    const { json } = w.prepare(["--no-gates", "x"], { env: w.env, spec: `${kind} ${RUN}/03-plan.md\n` });
    assert.deepEqual([json.stop, json.detail], ["author-text", [`${RUN}/03-plan.md`]], kind);
    assert.doesNotMatch(json.message, /계획 자체/, "said of a plan review alone");
  }
});

test("which file is judged is not made up: the choices are shown, and after a build the base comes first", (t) => {
  const w = planned(t);
  const next = (...flags) => w.prepare(flags, { env: w.env }).json;
  const lines = (json) => json.next.filter((l) => l.startsWith("review "));
  const two = [w.put(".omx/plans/prd-가 나.md", "a\n"), w.put(".omx/plans/test-spec-가 나.md", "b\n")];
  const both = next("--lens", "plan", ...two.flatMap((p) => ["--author-file", p]));
  assert.deepEqual(lines(both).map((l) => l.replaceAll("\\", "/").split("/").at(-1)), ["prd-가 나.md", "test-spec-가 나.md"]);
  assert.match(both.next[0], /어느 것인지 실행기는 모른다/);
  assert.equal(lines(next("--lens", "plan")).length, 3, "none was given: the plans in the repo's own folders");
  const built = next("--lens", "both", "--author-file", w.plan);
  assert.match(built.next[0], /^이미 커밋한 작업이면[^\n]*--base 를 작업 전 커밋으로[^\n]*계획을 대신 검토하지 않는다/);
  assert.match(built.next.at(-1), /--author-file '[^']*03-plan\.md'/, "the command is the one that was given");
  writeFileSync(join(w.repo, "새 파일.mjs"), "x\n");
  const bare = next();
  assert.deepEqual(lines(bare), []);
  assert.match(bare.detail.join("\n"), /한 줄에 하나씩 적는다: new 새 파일\.mjs/);
  assert.equal(next("--lens", "plan", "--author-file", join(w.dir, "없음.md")).stop, "no-diff", "a file that is not there is no choice");
  assert.deepEqual(["C:\\작업 폴더\\.omc\\ultra-chain\\a\\03-plan.md", "C:/x/.omx/plans/prd.md", "C:\\x\\.omc\\ultra-chain\\a\\02-spec.md", "docs/plan.md"].map(isPlan), [true, true, false, false]);
});

test("init says before the first prepare how a plan is put up for review", (t) => {
  assert.match(planned(t).run(["init"]).json.next[0], /구현 전의 계획이나 문서를 검토하면[^\n]*'review <경로>' 줄로 쓴다\(저자가 쓴 계획이어도 된다/);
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
