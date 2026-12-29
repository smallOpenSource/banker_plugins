// Tests for run-branch.mjs through the commands a run calls: the new branch is asked for before the change, a run still on the
// user's branch is sent back a few times only, a commit that is there is told and not undone, and nobody else is held up.
// Run: node --test commands/front-qa/run-branch.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const script = (name) => fileURLToPath(new URL(`./${name}.mjs`, import.meta.url));
const RULES = fileURLToPath(new URL("../../skills/ralph-qa/references/rules-for-review.md", import.meta.url));
const base = mkdtempSync(join(tmpdir(), "run-branch-"));
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
const put = (file, text) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
const env = { ...process.env, GIT_CONFIG_GLOBAL: join(base, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1", CLAUDE_CONFIG_DIR: join(base, "claude"), CODEX_HOME: join(base, "codex") };
put(env.GIT_CONFIG_GLOBAL, "[user]\n\tname = t\n\temail = t@example.com\n[commit]\n\tgpgsign = false\n");

let count = 0;
function project({ branch = "main", codex = false, commits = 1 } = {}) {
  const repo = join(base, `저장소 ${count++}`), plans = join(repo, codex ? ".omx" : ".omc", "plans");
  put(join(repo, "a.txt"), "1\n");
  put(join(repo, ".gitignore"), ".omc/\n.omx/\n");
  const git = (...args) => { const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", env }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  git("init", "-q");
  git("symbolic-ref", "HEAD", `refs/heads/${branch}`);
  const commit = () => { writeFileSync(join(repo, "a.txt"), `${Math.random()}\n`); git("add", "."); git("commit", "-q", "-m", "x"); };
  for (let i = 0; i < commits; i += 1) commit();
  const run = (name, ...args) => { const r = spawnSync(process.execPath, [script(name), ...args], { encoding: "utf8", cwd: base, env }); return { rc: r.status, out: r.stdout + r.stderr }; };
  const start = () => run("review-rules", RULES, join(plans, "rules-for-review.md")), floor = (...args) => run("test-floor", plans, ...args), stand = (...args) => run("run-branch", plans, ...args);
  const report = (data = {}) => { const file = join(plans, "front-qa-report.json"); put(file, JSON.stringify(data)); return run("front-qa-report", file); };
  // A run that stops is sent back once to do what the reason does not hold up, and the same command then gives its report.
  const halt = () => {
    const held = report({ stopped: STOPPED });
    assert.equal(held.rc, 1, held.out);
    assert.match(held.out, /보낼 글을 내지 않음\n[^]*이 까닭으로 돌려보내는 것은 1번뿐이고/);
    assert.doesNotMatch(held.out, /\[보낼 글\]\n/);
    return sent();
  };
  const sent = () => {
    const r = report({ stopped: STOPPED });
    assert.equal(r.rc, 0, r.out);
    assert.ok(r.out.includes(`[보낼 글]\n미완료: ${STOPPED}\n`), r.out);
    return r.out;
  };
  return { repo, plans, git, commit, run, start, floor, stand, report, halt, sent };
}
const COMMAND = /^git -C "([^"]+)" checkout -b (front-qa-\d{8}-\d{6})$/m;
const STOPPED = "3단계: 사용자가 멈추라고 함";
const NOTE = /알림: [^\n]*(?:브랜치|detached)/;
const follow = (p, out) => { const [, repo, name] = COMMAND.exec(out); assert.equal(repo, p.repo); p.git("checkout", "-q", "-b", name); return name; };

test("쓰던 브랜치에서 시작하면 첫 명령이 새 브랜치의 명령을 내고, 그대로 하면 아무도 되돌리지 않음", () => {
  for (const codex of [false, true]) {
    const p = project({ codex }), started = p.start();
    assert.equal(started.rc, 0, started.out);
    assert.match(started.out, /^검토 기준을 썼음: [^\n]*\n다음 할 일: 지금은 `main` 브랜치다/);
    assert.equal(/샌드박스 밖 실행 승인/.test(started.out), codex);
    const name = follow(p, started.out);
    writeFileSync(join(p.repo, "a.txt"), "고침\n");
    assert.equal(p.floor("--before", "node -v").rc, 0);
    assert.equal(p.floor().rc, 0);
    p.commit();
    assert.equal(p.floor().rc, 0);
    assert.doesNotMatch(p.halt(), NOTE);
    assert.equal(p.git("rev-parse", "--abbrev-ref", "HEAD"), name);
    assert.equal(p.git("rev-list", "--count", "main"), "1");
    assert.equal(p.git("status", "--porcelain"), "", "기록은 git 이 보지 못함");
  }
});

test("그 말을 지나치면 시험 수를 센 뒤와 검토 앞에서 돌려보내고, 세 번 뒤에는 막지 않고 보고가 적음", () => {
  const p = project();
  p.start();
  const before = p.floor("--before", "node -v");
  assert.equal(before.rc, 1);
  assert.match(before.out, /^고치기 전 시험 수: [^]*아직 시작할 때의 브랜치 `main` 임/);
  assert.match(before.out, COMMAND);
  for (let i = 0; i < 3; i += 1) {
    const r = p.floor();
    assert.equal(r.rc, 1, r.out);
    assert.match(r.out, /아직 시작할 때의 브랜치[^]*다시 실행한다: node "[^"]*test-floor\.mjs"/);
  }
  assert.equal(p.floor().rc, 0);
  assert.doesNotMatch(p.halt(), NOTE, "바꾼 것이 없으면 적을 것도 없음");
  writeFileSync(join(p.repo, "a.txt"), "고침\n");
  assert.match(p.sent(), /\[보낼 글\]\n미완료: 3단계: 사용자가 멈추라고 함\n\n- 알림: 새 브랜치를 만들지 않음\. 바꾼 것은 `main` 에 커밋하지 않은 채로 있음\n/);
});

test("완료 보고도 커밋 앞이면 돌려보냄", () => {
  const p = project();
  p.start();
  assert.match(p.report().out, /- 아직 시작할 때의 브랜치 `main` 임/);
  for (let i = 0; i < 2; i += 1) p.report();
  assert.doesNotMatch(p.report().out, /아직 시작할 때의 브랜치/);
});

test("이미 커밋했으면 막거나 되돌리지 않고 보고의 첫머리에 사실대로 적음", () => {
  const p = project();
  p.start();
  p.commit();
  const head = p.git("rev-parse", "HEAD");
  assert.equal(p.floor().rc, 0);
  assert.match(p.halt(), /\[보낼 글\]\n미완료: 3단계: 사용자가 멈추라고 함\n\n- 알림: 새 브랜치를 만들지 않고 쓰던 브랜치 `main` 에 바로 커밋함\. 시작한 뒤의 커밋 1개\(시작할 때의 커밋 `[0-9a-f]{8}`\)\. 기록은 고쳐 쓰지 않고/);
  assert.equal(p.git("rev-parse", "main"), head);
  p.git("checkout", "-q", "-b", "later");
  p.commit();
  assert.match(p.sent(), /- 알림: 새 브랜치 `later` 를 만들기 전에 쓰던 브랜치 `main` 에도 커밋 1개가 올라감/);
});

test("사용자가 만들지 말라고 했으면 그 말을 받아 막지 않고 보고에 옮김", () => {
  const p = project();
  p.start();
  for (const bad of ["", " ", "<그 말 원문>"]) assert.equal(p.stand("--keep", bad).rc, 2);
  assert.equal(p.stand().rc, 1);
  assert.equal(p.stand("--keep", "브랜치 만들지 말고 main 에 해 줘").rc, 0);
  assert.equal(p.stand().rc, 0);
  assert.equal(p.floor().rc, 0);
  p.commit();
  assert.match(p.halt(), /- 알림: 새 브랜치를 만들지 말라는 사용자의 말\("브랜치 만들지 말고 main 에 해 줘"\)대로 `main` 에서 함\. 시작한 뒤의 커밋 1개/);
});

test("사용자의 작업 브랜치, 커밋이 없는 저장소, git 이 아닌 폴더, 기록이 없는 실행은 그대로 지나감", () => {
  const own = project();
  own.git("checkout", "-q", "-b", "feature/orders");
  const none = project({ commits: 0 }), bare = project();
  rmSync(join(bare.repo, ".git"), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  for (const p of [own, none, bare]) {
    assert.match(p.start().out, /^검토 기준을 썼음: [^\n]*\n$/);
    assert.equal(p.floor().rc, 0);
    assert.doesNotMatch(p.halt(), NOTE);
  }
  const old = project();
  mkdirSync(old.plans, { recursive: true });
  assert.equal(old.floor().rc, 0);
  assert.equal(old.stand().rc, 2);
  assert.equal(old.run("run-branch", old.repo).rc, 2);
});

test("어느 브랜치도 아니면 한 번 권하고 막지 않으며, 이름 없이 남은 커밋을 보고에 적음", () => {
  const p = project();
  p.git("checkout", "-q", "--detach");
  assert.match(p.start().out, /detached HEAD[^]*checkout -b front-qa-/);
  assert.equal(p.floor().rc, 0);
  p.commit();
  assert.match(p.halt(), /- 알림: 브랜치 없이\(detached HEAD\) 커밋 1개를 함/);
});

test("쓰던 브랜치인지는 이름, 원격의 기본 브랜치, 하나뿐인 브랜치로 봄", () => {
  assert.match(project({ branch: "work" }).start().out, /`work` 브랜치다/);
  const p = project({ branch: "release" });
  p.git("branch", "other");
  assert.doesNotMatch(p.start().out, /다음 할 일/);
  p.git("update-ref", "refs/remotes/origin/release", "HEAD");
  p.git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/release");
  assert.match(p.start().out, /`release` 브랜치다/);
  assert.ok(existsSync(join(p.plans, "test-floor/branch.json")) && /"shared": true/.test(readFileSync(join(p.plans, "test-floor/branch.json"), "utf8")));
});
