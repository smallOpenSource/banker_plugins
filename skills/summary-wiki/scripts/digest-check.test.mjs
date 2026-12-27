// digest-check 가 실제 세션에서 놓친 항목을 찍고, 맞는 항목은 두는지 본다.
// 돌리기: node --test skills/summary-wiki/scripts/digest-check.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { compare, comparison, hasTwoFacts, hiddenKinds, logChange } from "./digest-check.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "digest-check.mjs");
const page = (title, body) => `---\ntitle: "${title}"\ntags: ["t"]\ncreated: 2026-11-08T09:00:00.000Z\nupdated: 2026-11-08T09:00:00.000Z\nsources: []\nlinks: ["queue-retry.md"]\ncategory: reference\nconfidence: high\nschemaVersion: 1\n---\n\n# ${title}\n\n${body}\n`;
const PAGES = {
  "db-version.md": page("DB Version", "PostgreSQL 16.2. 2026-11-08 교체. 백업 14:00, 1,200건"),
  "queue-retry.md": page("Queue Retry", "30초, 2분, 10분 뒤에 세 번 다시 시도한다."),
  "worker-notes.md": page("Worker Notes", "작업자는 4개까지.\n30초, 2분, 10분 뒤에 세 번 다시 시도한다.\n\n관련: [[queue-retry]], [[db-version]]"),
};
const GOOD = {
  "db-version": ["PostgreSQL 16.2", "11월 8일 교체", "백업 14시", "백업 1200건"],
  "queue-retry": ["30초, 2분, 10분 뒤 세 번 재시도"],
  "worker-notes": ["작업자 4개까지", "30초, 2분, 10분 뒤 세 번 재시도", "관련: queue-retry, db-version"],
};
const digestOf = (wiki, sections) => `# wiki digest\n\n- 페이지: 3\n\n${Object.entries(sections).map(([slug, items]) => `## ${slug}\n\`${slug}\` / \`${wiki}/${slug}.md\`\n\n${items.map((i) => `- ${i}`).join("\n")}\n`).join("\n")}`;

// 임시 저장소에 위키를 두고 0단계의 지문을 받은 뒤, 주어진 절로 검증한다.
function project(wiki, use, script = SCRIPT) {
  const dir = mkdtempSync(join(tmpdir(), "banker-digest-"));
  const env = { ...process.env };
  delete env.OMC_STATE_DIR;
  const run = (...args) => {
    const r = spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: "utf8", env });
    return { status: r.status, out: r.stdout + r.stderr };
  };
  try {
    assert.equal(spawnSync("git", ["init", "-q"], { cwd: dir }).status, 0);
    mkdirSync(join(dir, wiki), { recursive: true });
    mkdirSync(join(dir, "docs"));
    for (const [f, text] of Object.entries(PAGES)) writeFileSync(join(dir, wiki, f), text);
    for (const f of ["index.md", "log.md", "environment.md"]) writeFileSync(join(dir, wiki, f), "# x\n");
    const listed = run();
    const before = /^지문: (\S+)$/m.exec(listed.out)?.[1];
    const check = (sections, ...more) => {
      writeFileSync(join(dir, "docs", "d.md"), digestOf(wiki, sections));
      return run("docs/d.md", "--before", before, ...more);
    };
    use({ dir, listed, run, check });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("예약파일을 빼고 열거하고, 맞는 digest 는 보낼 글만 찍음(두 런타임)", () => {
  for (const wiki of [".omc/wiki", "omx_wiki"]) {
    project(wiki, ({ dir, listed, check }) => {
      assert.match(listed.out, /^페이지: 3$/m);
      assert.doesNotMatch(listed.out, /index\.md|log\.md|environment\.md/);
      const r = check(GOOD);
      const sent = (n) => ["[보낼 글]", "위키 요약: docs/d.md", "- 범위: 3 페이지 전부(예약파일 3종 제외, 파일 직접 열거)", "- 대조: 페이지 3, 절 3, wiki_lint: 3(경로: banker 대체 wiki.mjs), 지문 일치", "- 비밀값 뺌: 없음", `- 위키: 페이지 파일은 그대로이고, log.md 에 lint 항목 ${n}개가 덧붙음`, "- git: 무시되지 않아 커밋에 들어갈 수 있음"].join("\n");
      assert.equal(r.out.trim(), sent(1));
      assert.equal(check(GOOD).out.trim(), sent(2), "0단계 뒤에 덧붙은 것을 모두 셈");
      assert.equal(r.status, 0);
      assert.match(readFileSync(join(dir, wiki, "log.md"), "utf8"), /lint/, "wiki_lint 를 정말 돌림");
    });
  }
});

test("다른 페이지에서 온 숫자, 견줌, 사실 둘을 찍고, 짐작이라 종료 코드는 0", () => {
  project(".omc/wiki", ({ check }) => {
    const r = check({ ...GOOD, "queue-retry": ["PostgreSQL 16.2", "30초 뒤"], "worker-notes": ["재시도 정책 동일 (queue-retry 참조)", "분류 debugging, 신뢰도 high"] });
    assert.match(r.out, /^다시 볼 항목 3개/m);
    assert.match(r.out, /- PostgreSQL 16\.2\n {4}까닭: 원본에 없는 숫자 16\.2\n/);
    assert.match(r.out, /- 재시도 정책 동일 \(queue-retry 참조\)\n {4}까닭: 견줌 queue-retry, 동일, 참조\n/);
    assert.match(r.out, /- 분류 debugging, 신뢰도 high\n {4}까닭: 사실 둘\n/);
    assert.equal(r.status, 0);
  });
});

test("빠진 절, 출처 없는 절, 겹친 절, 바뀐 위키는 틀린 것이고 종료 1", () => {
  project(".omc/wiki", ({ dir, check }) => {
    const { "db-version": _, ...rest } = GOOD;
    const r = check({ ...rest, "no-such-page": ["값"] });
    assert.match(r.out, /절이 없는 페이지: db-version\.md/);
    assert.match(r.out, /출처 경로가 없거나 열거에 없음: ## no-such-page/);
    assert.equal(r.status, 1);
    const wiki = join(dir, ".omc", "wiki"), twice = `## A\n\`${wiki}/db-version.md\`\n\n- 값\n`;
    assert.deepEqual(compare(twice + twice, wiki, ["db-version.md"]).wrong, ["절이 둘: db-version.md"]);
    appendFileSync(join(dir, ".omc", "wiki", "db-version.md"), "덧붙임\n");
    const changed = check(GOOD);
    assert.match(changed.out, /지문이 0단계와 다름/);
    assert.doesNotMatch(r.out + changed.out, /\[보낼 글\]/, "틀린 것이 있으면 보낼 글이 없음");
    assert.equal(changed.status, 1);
  });
});

test("--pages 는 그 페이지만 견주고, 없는 이름과 빠진 --before 는 종료 2", () => {
  project(".omc/wiki", ({ run, check }) => {
    assert.match(check({ "db-version": GOOD["db-version"] }, "--pages", "db-version").out, /- 범위: 전체 3 페이지 가운데 1 페이지만\([^\n]*\n- 대조: 페이지 1, 절 1, wiki_lint: 3/);
    assert.equal(run("--pages", "nope").status, 2);
    assert.equal(run("docs/d.md").status, 2);
    assert.equal(run("docs/d.md", "--before", "20e0516274a7b595").status, 2, "잘라 넘긴 지문");
  });
});

test("프론트매터를 읽지 못한 페이지 수를 알림", () => {
  project(".omc/wiki", ({ dir, run }) => {
    writeFileSync(join(dir, ".omc", "wiki", "plain.md"), "프론트매터 없음\n");
    const before = /^지문: (\S+)$/m.exec(run().out)[1];
    writeFileSync(join(dir, "docs", "d.md"), digestOf(".omc/wiki", { ...GOOD, plain: ["프론트매터 없음"] }));
    const r = run("docs/d.md", "--before", before);
    assert.match(r.out, /페이지 4, 절 4, wiki_lint: 3\(경로: banker 대체 wiki\.mjs, 프론트매터를 읽지 못한 페이지 1\)/);
  });
});

test("다른 자리의 위키면 wiki_lint 를 돌리지 않아 엉뚱한 log.md 에 쓰지 않음", () => {
  project(".omc/wiki", ({ dir, run }) => {
    cpSync(join(dir, ".omc", "wiki"), join(dir, "other"), { recursive: true });
    const log = readFileSync(join(dir, ".omc", "wiki", "log.md"), "utf8");
    const before = /^지문: (\S+)$/m.exec(run("--dir", "other").out)[1];
    writeFileSync(join(dir, "docs", "d.md"), digestOf("other", GOOD));
    const r = run("docs/d.md", "--before", before, "--dir", "other");
    assert.match(r.out, /직접 돌린 뒤 --lint [^]*\[보낼 글\][^]*wiki_lint: 세지 못함\(wiki\.mjs 가 보는 위키가 다름[^]*log\.md 도 그대로임/);
    assert.match(run("docs/d.md", "--before", before, "--dir", "other", "--lint", "omc:3").out, /wiki_lint: 3\(경로: OMC MCP\)/);
    assert.equal(run("docs/d.md", "--before", before, "--dir", "other", "--lint", "3").status, 2);
    assert.equal(r.status, 0);
    assert.equal(readFileSync(join(dir, ".omc", "wiki", "log.md"), "utf8"), log);
  });
});

test("Codex npm 설치의 이름(banker-append_wiki)에서도 wiki.mjs 를 찾음", () => {
  const skills = mkdtempSync(join(tmpdir(), "banker-digest-skills-"));
  try {
    cpSync(HERE, join(skills, "banker-summary-wiki", "scripts"), { recursive: true });
    cpSync(join(HERE, "..", "..", "append_wiki"), join(skills, "banker-append_wiki"), { recursive: true });
    assert.ok(!existsSync(join(skills, "append_wiki")));
    project("omx_wiki", ({ check }) => assert.match(check(GOOD).out, /wiki_lint: 3\(/), join(skills, "banker-summary-wiki", "scripts", "digest-check.mjs"));
  } finally {
    rmSync(skills, { recursive: true, force: true });
  }
});

// 실제 세션의 답에서 비밀값을 뺀 쪽의 경로가 빠졌다. 값은 어떤 줄에도 찍히면 안 된다.
const VALUE = "harbor-Winter-2026-blue";
function withSecret(items, use) {
  project("omx_wiki", ({ dir, run }) => {
    writeFileSync(join(dir, "omx_wiki", "staging-console.md"), page("Staging Console", `콘솔은 8443 포트에서 뜬다.\n콘솔 관리자 비밀번호: ${VALUE}`));
    const before = /^지문: (\S+)$/m.exec(run().out)[1];
    writeFileSync(join(dir, "docs", "d.md"), digestOf("omx_wiki", { ...GOOD, "staging-console": ["콘솔 포트 8443", ...items] }));
    const r = run("docs/d.md", "--before", before);
    assert.ok(!r.out.includes(VALUE), "비밀값을 찍음");
    use(r);
  });
}

test("log.md 는 0단계와 견준 대로 말함", () => {
  const was = Buffer.from("# Wiki Log\n\n끝 줄"), hash = "0".repeat(8), entry = (kind) => `## [2026-12-27T14:46:37.995Z] ${kind}\n- **Pages:** none\n\n`;
  const real = createHash("sha256").update(was).digest("hex").slice(0, 8), after = (text) => logChange(Buffer.concat([was, Buffer.from(text)]), was.length, real);
  assert.equal(after(""), "log.md 도 그대로임");
  assert.equal(after(entry("lint")), "log.md 에 lint 항목 1개가 덧붙음");
  assert.equal(after(entry("lint") + entry("ingest") + entry("lint")), "log.md 에 lint 항목 2개, ingest 항목 1개가 덧붙음");
  assert.equal(after("메모"), "log.md 에 항목이 아닌 글이 덧붙음");
  assert.match(logChange(was, was.length, hash), /있던 내용이 바뀜/);
  assert.match(logChange(was.subarray(0, 3), was.length, real), /있던 내용이 바뀜/);
});

test("git 이 무시하는 자리인지 보고, 저장소가 아니면 그 줄이 없음", () => {
  project(".omc/wiki", ({ dir, check }) => {
    writeFileSync(join(dir, ".gitignore"), "docs/d.md\n");
    assert.match(check(GOOD).out, /- git: 무시되는 자리라 커밋에 들어가지 않음\n$/);
    rmSync(join(dir, ".git"), { recursive: true, force: true });
    assert.match(check(GOOD).out, /\[보낼 글\][^]*\n- 위키: [^\n]*\n$/);
  });
});

test("숫자 없는 비밀값도 종류 칸과 다시 볼 항목에서 가림", () => {
  project(".omc/wiki", ({ dir, run }) => {
    writeFileSync(join(dir, ".omc", "wiki", "vault.md"), page("Vault", "- **비밀번호**: `harborwinterblue`"));
    const before = /^지문: (\S+)$/m.exec(run().out)[1];
    writeFileSync(join(dir, "docs", "d.md"), digestOf(".omc/wiki", { ...GOOD, vault: ["비밀값 뺌: 비밀번호 harborwinterblue", "harborwinterblue, 77 번 칸"] }));
    const r = run("docs/d.md", "--before", before);
    assert.match(r.out, /- 비밀값 뺌: \.omc\/wiki\/vault\.md \(비밀번호 <가림>\)/);
    assert.match(r.out, /- <가림>, 77 번 칸/);
    assert.ok(!r.out.includes("harborwinterblue"));
  });
});

test("비밀값 뺌 표시마다 쪽의 경로와 종류를 보낼 글에 냄", () => {
  withSecret(["비밀값 뺌: 관리자 비밀번호", "비밀값 뺌: API 토큰; 출처 `omx_wiki/staging-console.md`"], (r) => {
    assert.match(r.out, /\[보낼 글\]\n[^]*지문 일치\n- 비밀값 뺌: omx_wiki\/staging-console\.md \(관리자 비밀번호\)\n- 비밀값 뺌: omx_wiki\/staging-console\.md \(API 토큰\)\n- 위키: /);
    assert.equal(r.status, 0);
  });
});

test("표시 없이 가렸거나 말없이 뺀 쪽은 다시 볼 항목으로 알림", () => {
  for (const item of ["관리자 비밀번호: 비공개 처리; 출처 `omx_wiki/staging-console.md`", "콘솔 관리자 자격증명 기재 (값은 digest 제외, 원본 참조)"]) {
    withSecret([item], (r) => {
      assert.match(r.out, /까닭: 비밀값을 뺀 줄이면 "비밀값 뺌: <종류>" 로 적음\n/);
      assert.doesNotMatch(r.out, /사실 둘/);
      assert.equal(r.status, 0);
    });
  }
  withSecret([], (r) => assert.match(r.out, /omx_wiki\/staging-console\.md\n {2}\(표시 없음\)\n {4}까닭: 원본 16번째 줄이 비밀값으로 보임[^]*\[보낼 글\][^]*\n- 비밀값 표시 없음: omx_wiki\/staging-console\.md \(원본 16번째 줄/));
});

test("비밀값이 digest 나 종류 칸에 남으면 틀린 것이고, 값은 찍지 않음", () => {
  withSecret([`관리자 비밀번호 ${VALUE}, 8444 포트`], (r) => {
    assert.match(r.out, /비밀값이 digest 에 있음: staging-console\.md\(원본 16번째 줄\)/);
    assert.match(r.out, /<가림>/);
    assert.equal(r.status, 1);
  });
  withSecret([`비밀값 뺌: 관리자 비밀번호 ${VALUE}`], (r) => assert.equal(r.status, 1));
  assert.deepEqual(hiddenKinds(["- 비밀값 뺌: 비밀번호 other-Value-99", "- 비밀값 뺌:"]).bad, 2);
});

test("비밀값이 아닌 토큰, 비밀번호 이야기는 알리지 않음", () => {
  project(".omc/wiki", ({ dir, run }) => {
    writeFileSync(join(dir, ".omc", "wiki", "login.md"), page("Login", "토큰 만료: 30분\npassword: <비밀번호>\ntoken = $TOKEN_V2\n비밀번호 정책: 12자 이상"));
    const before = /^지문: (\S+)$/m.exec(run().out)[1];
    writeFileSync(join(dir, "docs", "d.md"), digestOf(".omc/wiki", { ...GOOD, login: ["토큰 만료 30분", "비밀번호 12자 이상"] }));
    assert.match(run("docs/d.md", "--before", before).out, /^\[보낼 글\]\n[^]*\n- 비밀값 뺌: 없음\n/);
  });
});

test("뒤에 붙은 출처 표기는 사실로 세지 않음", () => {
  for (const ok of ["관리자 비밀번호: 비공개 처리; 출처 `omx_wiki/staging-console.md`", "콘솔 포트 8443. 출처: omx_wiki/a.md", "재시도 세 번, 원본 참조", "재시도 세 번; 원본 `omx_wiki/a.md` 참조."]) assert.equal(hasTwoFacts(`- ${ok}`), false, ok);
  for (const two of ["포트 8443; 재시도 세 번; 출처 `omx_wiki/a.md`", "출처 `a.md`; 재시도는 세 번"]) assert.equal(hasTwoFacts(`- ${two}`), true, two);
});

test("나열과 슬러그만 적은 줄, 원본에 있는 견줌은 찍지 않음", () => {
  for (const ok of ["30초, 2분, 10분 뒤 세 번 재시도", "배포 화요일, 목요일 14시에서 16시 사이", "bash, zsh, PowerShell 모두 지원", "관련 페이지 `queue-retry`, `db-version`", "node 22.1 필요"]) assert.equal(hasTwoFacts(`- ${ok}`), false, ok);
  for (const two of ["분류: debugging, 신뢰도 high", "슬러그 cap 64자. 파일명에서 제목 복원 불가", "비밀번호 기록됨; 값은 제외"]) assert.equal(hasTwoFacts(`- ${two}`), true, two);
  const slugs = ["db-version", "db-version-old"];
  assert.equal(comparison("- 관련 페이지 슬러그: db-version", "x", slugs), "");
  assert.equal(comparison("- db-version 으로 대체", "이 값은 [[db-version]] 으로 대체됨\n", slugs), "");
  assert.equal(comparison("- 비밀번호 있음 (값 제외, 원본 참조)", "x", slugs), "");
  assert.equal(comparison("- 12.4 (db-version-old 와 같음)", "---\nlinks: [\"db-version-old.md\"]\n---\n관련: [[db-version-old]]\n", slugs), "db-version-old, 같음");
});

test("SKILL.md 의 본보기 digest 가 스스로 이 규칙을 지킴", () => {
  const skill = readFileSync(join(HERE, "..", "SKILL.md"), "utf8").replace(/\r\n/g, "\n");
  const sample = /```markdown\n(# wiki digest\n[^]*?)```/.exec(skill)[1].split(/^## /m)[1].split("\n").filter((l) => l.startsWith("- "));
  assert.ok(sample.length >= 4);
  for (const item of sample) assert.equal(hasTwoFacts(item), false, item);
});
