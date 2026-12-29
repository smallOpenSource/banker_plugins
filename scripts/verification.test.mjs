// verification.mjs(검증 근거 표 검사)의 시험. 작은 임시 git 저장소를 만들어 명령을 그대로 돌린다.
// 실행: node --test scripts/verification.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import commandSkill from "../bin/lib/command-skill.cjs";
import { components, readTables } from "./verification.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SCRIPT = join(ROOT, "scripts", "verification.mjs");
const base = mkdtempSync(join(tmpdir(), "banker-verification-"));
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

const HEAD = "| 구성요소 | 무엇을 | 커밋 | OS | 런타임 | 기록 |\n|---|---|---|---|---|---|\n";
const PARTIAL = "\n| 구성요소 | 지원 OS | 지원 런타임 | 까닭 |\n|---|---|---|---|\n";
const ALL = [".claude-plugin", ".codex-plugin", "bin", "codex/command-skills/setup", "codex/hooks.json", "codex/manifest.json", "codex/renamed-skills/wbs", "codex/skills/ralph", "commands/progress.md", "commands/setup.md", "hooks/notify.mjs", "skills/only-claude", "skills/wbs"];
const FILES = {
  "codex/manifest.json": JSON.stringify({ surfaces: [
    { name: "wbs", type: "skill", target: "both" }, { name: "only-claude", type: "skill", target: "claude-only" },
    { name: "ralph", type: "skill", target: "codex-only" }, { name: "setup", type: "command", target: "both" },
  ] }),
  "bin/banker.js": "1\n", "bin/lib/names.mjs": "1\n", "commands/setup.md": "1\n", "commands/setup/report.mjs": "1\n", "commands/setup/report.test.mjs": "1\n", "commands/progress.md": "1\n", "hooks/notify.mjs": "1\n", "hooks/notify.test.mjs": "1\n",
  "codex/hooks.json": "{}\n", "codex/renamed-skills/wbs/SKILL.md": "1\n", ".claude-plugin/plugin.json": "{}\n", ".codex-plugin/plugin.json": "{}\n", "work/logs/a.log": "TAP\n",
  "codex/skills/ralph/SKILL.md": "1\n", "codex/command-skills/setup/SKILL.md": "1\n",
  "skills/wbs/SKILL.md": "1\n", "skills/wbs/scripts/wbs.test.mjs": "1\n", "skills/only-claude/SKILL.md": "1\n",
};
const put = (dir, file, text) => { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text); };
function git(dir, ...args) {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.hooksPath=/dev/null", "-c", "core.autocrlf=false", ...args], { cwd: dir, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}
let count = 0;
/** 모든 구성요소에 근거가 있는 저장소. rows 는 구성요소에서 표 줄로 가는 함수, partial 은 일부만 지원하는 구성요소의 줄. */
function repo(rows = {}, partial = "") {
  const dir = join(base, `r${count++}`);
  for (const [f, text] of Object.entries(FILES)) put(dir, f, text);
  git(dir, "init", "-q");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "t");
  const commit = git(dir, "rev-parse", "--short", "HEAD");
  const good = (id) => `| ${id} | 명령을 돌림 | ${commit} | macOS, Windows, Rocky 8 | Claude Code 2.1.312, Codex 0.179.0, Node 24.13 | work/logs/a.log |\n`;
  const table = () => put(dir, "scripts/verification.md", HEAD + ALL.map((id) => (rows[id] ? rows[id](commit, good(id)) : good(id))).join("") + (partial && PARTIAL + partial));
  table();
  return { dir, commit };
}
function run(dir) {
  const r = spawnSync(process.execPath, [SCRIPT, dir], { encoding: "utf8" });
  return { rc: r.status, bad: r.stdout.split("\n").filter((l) => l.startsWith("not ok")).map((l) => l.replace(/^not ok \d+ - /, "")), text: r.stdout + r.stderr };
}

test("모든 구성요소에 근거가 있으면 종료 0 이고 게이트가 읽는 TAP 을 냄", () => {
  const r = run(repo().dir);
  assert.equal(r.rc, 0, r.text);
  assert.deepEqual(r.bad, []);
  assert.match(r.text, /^TAP version 13\nok 1 - 검증 근거: \.claude-plugin\n/);
  assert.match(r.text, new RegExp(`^# tests ${ALL.length}\n# pass ${ALL.length}\n# fail 0$`, "m"));
});

test("빈 칸이 있거나 표에 없으면 실패하고 이름을 보임", () => {
  for (const [i, blank] of [[1, ""], [2, "-"], [3, ""], [4, "-"], [5, ""]]) {
    const r = cell(i, blank);
    assert.equal(r.rc, 1, r.text);
    assert.equal(r.bad.length, 1);
    assert.match(r.bad[0], /^검증 근거: skills\/wbs: .*빈 칸/);
  }
  const r = run(repo({ "hooks/notify.mjs": () => "" }).dir);
  assert.deepEqual([r.rc, r.bad], [1, ["검증 근거: hooks/notify.mjs: 표에 없음"]]);
});

test("근거의 커밋 뒤에 배포되는 파일이 바뀌면 실패하고, 시험 파일만 바뀌면 통과", () => {
  const { dir, commit } = repo();
  put(dir, "skills/wbs/scripts/wbs.test.mjs", "2\n");
  put(dir, "hooks/notify.test.mjs", "2\n");
  assert.equal(run(dir).rc, 0);
  put(dir, "skills/wbs/SKILL.md", "2\n");
  const dirty = run(dir);
  assert.deepEqual([dirty.rc, dirty.bad], [1, [`검증 근거: skills/wbs: ${commit} 뒤에 바뀜(skills/wbs/SKILL.md)`]]);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "u");
  assert.deepEqual(run(dir).bad, dirty.bad);
});

test("명령이 실행하는 파일의 폴더는 따로 세지 않고, 그 파일이 바뀌면 명령의 근거가 낡음", () => {
  const { dir, commit } = repo();
  put(dir, "commands/setup/report.test.mjs", "2\n");
  assert.deepEqual(run(dir).bad, []);
  put(dir, "commands/setup/report.mjs", "2\n");
  assert.deepEqual(run(dir).bad, [`검증 근거: commands/setup.md: ${commit} 뒤에 바뀜(commands/setup/report.mjs)`]);
});

const { PS_UTF8_NOTE: NOTE, PS_EXIT_NOTE: LAST, PS_NOTE: NOW } = commandSkill, EXIT = LAST.slice(NOTE.length + 1), REREAD = NOW.slice(0, -LAST.length - 1), NOTED = ["skills/wbs", "codex/command-skills/setup", "codex/renamed-skills/wbs"];
/** 앞머리 바로 뒤에 insert 를 넣은 SKILL.md 의 글. */
const skill = (insert = "", body = "# 본문\n") => `---\nname: x\n---\n\n${insert}${body}`;
/** NOTED 의 SKILL.md 가 insert(기본은 없음)와 함께 커밋되고 근거의 OS 와 런타임이 os, runtime 인 저장소. */
function noted(eol = "\n", os = "macOS, Windows, Rocky 8", runtime = "Claude Code 2.1.312", insert = "") {
  const row = (c, good) => good.replace("macOS, Windows, Rocky 8", os).replace("Claude Code 2.1.312, Codex 0.179.0", runtime);
  const { dir } = repo(Object.fromEntries(NOTED.map((id) => [id, row])));
  const write = (id, text) => put(dir, `${id}/SKILL.md`, text.replaceAll("\n", eol));
  for (const id of NOTED) write(id, skill(insert));
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "u");
  const commit = git(dir, "rev-parse", "--short", "HEAD"), table = readFileSync(join(dir, "scripts/verification.md"), "utf8");
  put(dir, "scripts/verification.md", table.replace(/\| [0-9a-f]{7,} \|/g, `| ${commit} |`));
  return { dir, write, changed: () => run(dir).bad.filter((l) => / 뒤에 바뀜\(/.test(l)).map((l) => l.split(": ")[1]) };
}

test("SKILL.md 에 PowerShell 안내 줄만 들어간 것은 바뀐 것으로 보지 않음. CRLF 파일과 커밋한 뒤도 같음", () => {
  for (const eol of ["\n", "\r\n"]) {
    const { dir, write, changed } = noted(eol);
    for (const id of NOTED) write(id, skill(`${NOTE}\n\n`));
    assert.deepEqual(changed(), [], JSON.stringify(eol));
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "note");
    assert.deepEqual(changed(), [], JSON.stringify(eol));
  }
});

test("안내 줄 말고 다른 것도 바뀌었으면 바뀐 것: 다른 글자, 줄의 글과 자리, 빈 줄, 줄 끝, 다른 파일", () => {
  const { dir, write, changed } = noted();
  const texts = [skill(`${NOTE}\n\n`, "# 본문.\n"), skill(`${NOTE} \n\n`), skill(`${NOTE.replace("CP949", "CP932")}\n\n`), skill(`${NOTE}\n`), skill(`${NOTE}\n\n\n`), skill(`${NOTE}\n\n${NOTE}\n\n`),
    skill("", `# 본문\n\n${NOTE}\n`), skill(`${NOTE}\n\n`).replaceAll("\n", "\r\n"), skill(`${NOTE}\n\n`).replace("name: x", "name: y")];
  for (const text of texts) { write("skills/wbs", text); assert.deepEqual(changed(), ["skills/wbs"], JSON.stringify(text)); }
  write("skills/wbs", skill(`${NOTE}\n\n`));
  assert.deepEqual(changed(), []);
  put(dir, "skills/wbs/scripts/wbs.mjs", "1\n");
  assert.deepEqual(changed(), ["skills/wbs"]);
  rmSync(join(dir, "skills/wbs/scripts/wbs.mjs"));
  put(dir, "skills/wbs/other.md", skill(`${NOTE}\n\n`));
  assert.deepEqual(changed(), ["skills/wbs"]);
});

test("안내 줄이 없음, 옛 줄 둘, 지금 줄의 넷 사이에서 바뀐 것은 바뀐 것으로 보지 않고, 글도 함께 바뀌면 바뀐 것", () => {
  const lines = ["", `${NOTE}\n\n`, `${LAST}\n\n`, `${NOW}\n\n`];
  for (const eol of ["\n", "\r\n"]) for (const from of lines) {
    const { write, changed } = noted(eol, undefined, undefined, from);
    for (const to of lines.filter((l) => l !== from)) {
      for (const id of NOTED) write(id, skill(to));
      assert.deepEqual(changed(), [], JSON.stringify([eol, from, to]));
      write("skills/wbs", skill(to, "# 본문.\n"));
      assert.deepEqual(changed(), ["skills/wbs"], JSON.stringify([eol, from, to]));
    }
    if (!from) for (const bad of [`${NOW}.\n\n`, `${EXIT}\n\n`, `${NOTE}\n\n${EXIT}\n\n`, `${REREAD}\n\n`, `${REREAD} ${NOTE}\n\n`]) {
      write("skills/wbs", skill(bad));
      assert.deepEqual(changed(), ["skills/wbs"], JSON.stringify([eol, from, bad]));
    }
  }
});

test("근거 줄에 Windows 와 Codex 가 함께 있으면 안내 줄만 들어가도 바뀐 것", () => {
  const after = (os, runtime) => { const { write, changed } = noted("\n", os, runtime); for (const id of NOTED) write(id, skill(`${NOTE}\n\n`)); return changed(); };
  const all = [...NOTED].sort();
  assert.deepEqual(after("Windows", "Codex 0.179.0"), all);
  assert.deepEqual(after("macOS, Windows, Rocky 8", "Claude Code 2.1.312, Codex 0.179.0"), all, "OS 가 여럿이면 안전한 쪽");
  assert.deepEqual(after("macOS, Rocky 8", "Codex 0.179.0"), []);
  assert.deepEqual(after("Windows", "Claude Code 2.1.312, Node 24.13"), []);
  for (const old of [NOTE, LAST]) {
    const { write, changed } = noted("\n", "Windows", "Codex 0.179.0", `${old}\n\n`);
    for (const id of NOTED) write(id, skill(`${NOW}\n\n`));
    assert.deepEqual(changed(), all, "옛 줄이 지금 줄로 바뀐 것도 바뀐 것");
  }
});

test("아직 추적하지 않는 새 파일과 지운 파일도 바뀐 것으로 봄", () => {
  const { dir } = repo();
  put(dir, "skills/only-claude/새 파일.mjs", "1\n");
  rmSync(join(dir, "codex/skills/ralph/SKILL.md"));
  put(dir, "codex/skills/ralph/other.md", "1\n");
  assert.deepEqual(run(dir).bad.map((l) => l.split(": ")[1]), ["codex/skills/ralph", "skills/only-claude"]);
});

test("Codex 훅 목록과 스킬 목록, 이름을 바꾼 스킬, 두 매니페스트도 봄: 바뀌거나 표에 없으면 실패", () => {
  for (const [id, file] of [["codex/hooks.json", "codex/hooks.json"], ["codex/manifest.json", "codex/manifest.json"], ["codex/renamed-skills/wbs", "codex/renamed-skills/wbs/SKILL.md"], [".claude-plugin", ".claude-plugin/plugin.json"], [".codex-plugin", ".codex-plugin/plugin.json"]]) {
    const { dir, commit } = repo();
    put(dir, file, `${FILES[file]}\n`);
    assert.deepEqual(run(dir).bad, [`검증 근거: ${id}: ${commit} 뒤에 바뀜(${file})`]);
    assert.deepEqual(run(repo({ [id]: () => "" }).dir).bad, [`검증 근거: ${id}: 표에 없음`]);
  }
});

test("훅이 import 로 불러 쓰는 파일이 바뀌거나 없어져도 그 훅의 근거는 낡은 것", () => {
  const { dir } = repo();
  // 바뀐 것은 불러 쓰는 파일뿐이게, import 를 넣은 훅을 커밋하고 표의 커밋을 거기에 맞춘다
  put(dir, "hooks/notify.mjs", 'import { a } from "./a.mjs";\n');
  put(dir, "hooks/a.mjs", 'import * as names from "../bin/lib/names.mjs";\nexport const a = names;\n');
  put(dir, "hooks/other.cjs", 'const names = import("../bin/lib/names.mjs");\n');
  const table = readFileSync(join(dir, "scripts/verification.md"), "utf8"), row = table.split("\n").find((l) => l.startsWith("| hooks/notify.mjs |"));
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "u");
  const commit = git(dir, "rev-parse", "--short", "HEAD"), rows = ["hooks/a.mjs", "hooks/other.cjs"].map((id) => `${row.replace("hooks/notify.mjs", id)}\n`).join("");
  put(dir, "scripts/verification.md", (table + rows).replace(/\| [0-9a-f]{7,} \|/g, `| ${commit} |`));
  assert.deepEqual(run(dir).bad, []);
  put(dir, "bin/lib/names.mjs", "2\n");
  const old = ["bin", "hooks/a.mjs", "hooks/notify.mjs", "hooks/other.cjs"].map((id) => `검증 근거: ${id}: ${commit} 뒤에 바뀜(bin/lib/names.mjs)`);
  assert.deepEqual(run(dir).bad, old);
  rmSync(join(dir, "bin/lib/names.mjs"));
  assert.deepEqual(run(dir).bad, old);
});

/** skills/wbs 줄의 i 번째 칸만 바꾼 저장소의 결과. */
const cell = (i, text, partial = "") => run(repo({ "skills/wbs": (c, good) => { const cells = good.split("|"); cells[i + 1] = ` ${text} `; return cells.join("|"); } }, partial).dir);

test("모른다고 적은 칸과 정한 이름이 아닌 OS, 런타임은 실패", () => {
  for (const [i, text] of [[1, "미확인"], [2, "?"], [3, "?"], [3, "macOS, 미실측"], [4, "미확인"], [5, "?"]]) assert.match(cell(i, text).bad.join(), /^검증 근거: skills\/wbs: \d+번째 줄에 모른다고 적은 칸/, `${i} ${text}`);
  for (const [i, text, strange] of [[3, "macOS, Rocky8, Windows", "Rocky8"], [3, "모든 OS", "모든 OS"], [4, "Node", "Node"], [4, "Codex 0.179.0(Linux)", "Codex 0.179.0(Linux)"], [4, "시험 실행기", "시험 실행기"]]) {
    const r = cell(i, text);
    assert.equal(r.rc, 1);
    assert.match(r.bad[0], /skills\/wbs: \d+번째 줄에 정한 이름이 아닌 값/);
    assert.ok(r.bad[0].endsWith(`(${strange})`), r.bad[0]);
  }
});

test("지원하는 OS 가 빠지면 그 이름을 보이며 실패하고, 줄을 나눠 채워도 됨", () => {
  assert.deepEqual(cell(3, "Rocky 8").bad, ["검증 근거: skills/wbs: 근거 없는 OS(macOS, Windows)"]);
  const split = repo({ "skills/wbs": (c, good) => ["macOS", "Windows", "Rocky 8"].map((o) => good.replace("macOS, Windows, Rocky 8", o)).join("") });
  assert.equal(run(split.dir).rc, 0);
});

test("시험 파일이 없는 스킬, 명령, 매니페스트는 지원하는 런타임의 세션 근거가 있어야 하고, 있는 스킬은 이름만 알림", () => {
  const node = (c, good) => good.replace("Claude Code 2.1.312, Codex 0.179.0, ", "");
  const missing = (id) => (/런타임\((.*)\)$/.exec(run(repo({ [id]: node }).dir).bad[0] || "") || [])[1];
  assert.deepEqual(["skills/only-claude", "commands/setup.md", ".claude-plugin", "codex/skills/ralph", "codex/renamed-skills/wbs", ".codex-plugin", "hooks/notify.mjs", "codex/hooks.json", "codex/manifest.json", "bin"].map(missing),
    ["Claude Code", "Claude Code", "Claude Code", "Codex", "Codex", "Codex", undefined, undefined, undefined, undefined]);
  const tested = run(repo({ "skills/wbs": node }).dir);
  assert.equal(tested.rc, 0, tested.text);
  assert.match(tested.text, /^# 시험 실행기로만 돌림\(세션 근거 없음\): skills\/wbs\(Claude Code, Codex\)$/m);
});

test("기록 칸의 경로는 모두 있어야 하고, 박스 도구의 what.txt 가 있으면 그 커밋을 잰 기록이어야 함", () => {
  assert.match(cell(5, "`/nope/x.log`").bad[0], /기록이 없음\(\/nope\/x\.log\)$/);
  assert.match(cell(5, "없음").bad[0], /기록이 없음\(없음\)$/);
  assert.match(cell(5, "`work/logs/a.log`, `~/nope-banker/x.log`").bad[0], /기록이 없음\(~\/nope-banker\/x\.log\)$/);
  const { dir, commit } = repo({ "skills/wbs": (c, good) => good.replace("work/logs/a.log", "work/box/a.tap") });
  put(dir, "work/box/a.tap", "TAP\n");
  put(dir, "work/box/what.txt", `HEAD: ${git(dir, "rev-parse", "HEAD")}\n`);
  assert.equal(run(dir).rc, 0);
  put(dir, "work/box/what.txt", "HEAD: 0123456789012345678901234567890123456789\n");
  assert.match(run(dir).bad[0], new RegExp(`skills/wbs: 기록이 ${commit} 을 잰 것이 아님`));
});

test("일부 OS 나 런타임만 지원하는 구성요소는 까닭과 함께 적으면 그만큼만 요구하고, 까닭이 없거나 틀리면 실패", () => {
  const only = (cells) => repo({ "skills/only-claude": (c, good) => good.replace("macOS, Windows, Rocky 8", "Windows") }, `| skills/only-claude | ${cells} |\n`).dir;
  assert.equal(run(only("Windows | Claude Code | PowerShell 7 을 까는 스킬")).rc, 0);
  assert.match(run(only("Windows, Rocky 8 | Claude Code | 까닭")).bad[0], /근거 없는 OS\(Rocky 8\)$/);
  for (const [cells, why] of [["Windows | Claude Code | ", /빈 칸\(까닭\)/], ["Windows | Claude Code | 미확인", /모른다고 적은 칸\(까닭\)/], ["Win | Claude Code | 까닭", /정한 이름이 아닌 값\(Win\)/], ["Windows | Node | 까닭", /정한 이름이 아닌 값\(Node\)/]]) {
    const r = run(only(cells));
    assert.equal(r.rc, 1, cells);
    assert.match(r.bad.join("\n"), why);
  }
  assert.match(run(repo({}, "| skills/gone | Windows | Codex | 까닭 |\n").dir).bad[0], /skills\/gone: 저장소에 없는 구성요소/);
  assert.match(run(repo({}, "| skills/wbs | Windows | Codex | 까닭 |\n".repeat(2)).dir).bad[0], /skills\/wbs: \d+번째 줄이 겹침/);
});

test("없는 커밋, 없어진 구성요소의 줄, 칸 수가 틀린 줄은 실패", () => {
  const bad = (row) => run(repo({ "skills/wbs": (c, good) => row(good) }).dir);
  assert.match(bad((g) => g.replace(/\| [0-9a-f]{7,} \|/, "| 0123456789 |")).bad[0], /skills\/wbs: 커밋 0123456789 이 저장소에 없음/);
  assert.match(bad((g) => g.replace(/\| [0-9a-f]{7,} \|/, "| 0.35.0 |")).bad[0], /skills\/wbs: 커밋 칸에 커밋 번호가 없음/);
  assert.match(bad((g) => `${g}| skills/gone | a | b | c | d | e |\n`).bad[0], /skills\/gone: 저장소에 없는 구성요소/);
  const cells = bad((g) => g.replace("| 명령을 돌림 |", "|"));
  assert.equal(cells.rc, 2);
  assert.match(cells.text, /칸이 6개가 아님/);
});

test("한 구성요소의 줄이 여럿이면 모두 맞아야 함", () => {
  const { dir } = repo({ "skills/wbs": (c, good) => good + good.replace("macOS, Windows, Rocky 8", "") });
  assert.equal(run(dir).bad.length, 1);
});

test("표나 git 이 없으면 통과로 끝나지 않고 종료 2", () => {
  const { dir } = repo();
  rmSync(join(dir, "scripts/verification.md"));
  assert.equal(run(dir).rc, 2);
  put(dir, "scripts/verification.md", "| 구성요소 | 커밋 |\n|---|---|\n");
  assert.match(run(dir).text, /모르는 표의 머리줄/);
  const plain = join(base, "plain");
  mkdirSync(plain);
  assert.equal(run(plain).rc, 2);
});

test("이 저장소의 표가 모든 구성요소를 한 번 이상 싣고, 배포 묶음에는 들지 않음", () => {
  const all = components(ROOT);
  assert.deepEqual([...new Set(readTables(ROOT).evidence.map((r) => r.id))].sort(), all);
  const { files } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  assert.ok(!files.some((f) => f.startsWith("scripts")));
});
