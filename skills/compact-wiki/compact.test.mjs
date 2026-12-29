// compact.mjs: the snapshot is byte for byte the wiki, and the check finds every sentence, tag, source and link a merge lost
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./compact.mjs", import.meta.url));
const made = [];
after(() => { for (const dir of made) rmSync(dir, { recursive: true, force: true }); });

const page = (title, body, { tags = ["ops"], sources = [], links = [] } = {}) => `---\ntitle: "${title}"\ntags: ${JSON.stringify(tags)}\nsources: ${JSON.stringify(sources)}\nlinks: ${JSON.stringify(links)}\n---\n\n# ${title}\n\n${body}\n`;
const run = (cwd, ...args) => { const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: "utf8" }); return { code: r.status, out: r.stdout, err: r.stderr }; };

/** A project whose wiki has these pages, with its snapshot taken. `put` and `drop` change the wiki after it. */
function project(pages, folder = "omx_wiki") {
  const cwd = mkdtempSync(join(tmpdir(), "compact-wiki-")), wiki = join(cwd, folder), args = folder === "omx_wiki" ? ["--profile=omx"] : [];
  made.push(cwd);
  mkdirSync(wiki, { recursive: true });
  const put = (name, text) => writeFileSync(join(wiki, name), text), drop = (name) => unlinkSync(join(wiki, name));
  for (const [name, text] of Object.entries({ "index.md": "# Wiki Index\n", "log.md": "# Wiki Log\n", ...pages })) put(name, text);
  const taken = run(cwd, "snapshot", ...args), snapshot = /^스냅샷: (\S+)/.exec(taken.out)?.[1];
  return { cwd, wiki, taken, snapshot, put, drop, check: (...more) => run(cwd, "check", `--snapshot=${snapshot}`, ...args, ...more) };
}

const LUNCH = "식당은 12시 30분에 문을 연다.", KEY = "열쇠 관리는 총무팀이 맡는다.";
const two = () => project({ "hall.md": page("Hall", `${LUNCH}\n${KEY}\n\n관련: [[menu]]`), "menu.md": page("Menu", `${LUNCH}\n금요일에는 국수가 나온다.\n\n관련: [[hall]]`) });

test("snapshot copies every file, lists the shared sentences and prints the check to run", () => {
  const p = two();
  assert.equal(p.taken.code, 0, p.taken.err);
  assert.match(p.snapshot, /^\.omx\/wiki\.bak-\d{8}-\d{6}$/);
  assert.deepEqual(readdirSync(join(p.cwd, p.snapshot)).sort(), ["hall.md", "index.md", "log.md", "menu.md"]);
  for (const n of readdirSync(p.wiki)) assert.deepEqual(readFileSync(join(p.cwd, p.snapshot, n)), readFileSync(join(p.wiki, n)));
  assert.match(p.taken.out, /두 쪽 이상에 있는 문장 1개[^\n]*\n {2}\[\w{8}\] 식당은 12시 30분에 문을 연다\.\n {6}hall\.md, menu\.md/);
  assert.match(p.taken.out, /check "--snapshot=\.omx\/wiki\.bak-/);
});

test("the Claude Code wiki is copied beside itself, and a second snapshot never touches the first", () => {
  const p = project({ "a.md": page("A", LUNCH) }, ".omc/wiki");
  assert.match(p.snapshot, /^\.omc\/wiki\.bak-\d{8}-\d{6}$/);
  assert.equal(run(p.cwd, "snapshot").code, 0);
  assert.equal(readdirSync(join(p.cwd, ".omc")).filter((n) => n.startsWith("wiki.bak-")).length, 2);
});

test("a sentence only the page to delete has is found before the deletion, and after it", () => {
  const p = two();
  p.put("menu.md", page("Menu", `${LUNCH}\n금요일에는 국수가 나온다.`));
  const early = p.check("--without=hall");
  assert.equal(early.code, 1);
  assert.match(early.out, /빠진 것 1개[^\n]*\n {2}\[\w{8}\] hall\.md: 열쇠 관리는 총무팀이 맡는다\./);
  p.drop("hall.md");
  assert.equal(p.check("--without=hall").code, 1);
  p.put("menu.md", page("Menu", `${LUNCH}\n- ${KEY}\n금요일에는 국수가 나온다.`));
  const done = p.check();
  assert.equal(done.code, 0, done.out);
  assert.match(done.out, /남은 것 0개/);
});

test("before a deletion the check prints the body of each page that changed, and only then", () => {
  const p = project({ "hall.md": page("Hall", KEY), "menu.md": page("Menu", LUNCH), "tea.md": page("Tea", "차는 네 시에 낸다.") });
  p.put("tea.md", page("Tea", "차는 네 시에 낸다.", { tags: ["ops", "tea"] }));
  assert.doesNotMatch(p.check("--without=hall").out, /시작 ====/, "something is left, so there is nothing to delete yet");
  p.put("menu.md", page("Menu", `${LUNCH}\n\n### 과거 경위(superseded)\n\n\`\`\`\nls\n\`\`\`\n${KEY}`));
  const r = p.check("--without=hall");
  assert.equal(r.code, 0, r.out);
  assert.ok(r.out.includes(`==== menu.md 시작 ====\n# Menu\n\n${LUNCH}\n\n### 과거 경위(superseded)\n\n\`\`\`\nls\n\`\`\`\n${KEY}\n==== menu.md 끝 ====\n`), r.out);
  assert.doesNotMatch(r.out, /tea\.md|보이지 않은/, "only the tags of tea.md changed");
  assert.match(r.out, /남은 것 0개: 위에 나온 본문을 읽고 맞으면 --without 의 쪽을 지워도 됨\n$/);
  p.drop("hall.md");
  assert.doesNotMatch(p.check().out, /시작 ====/);
});

test("a changed page past the output limit is named as not shown, never cut, and the last line says so", () => {
  const long = Array.from({ length: 300 }, (_, i) => `창고 ${i}번 칸에는 상자가 ${i}개 있다.`).join("\n");
  for (const [folder, shows] of [["omx_wiki", false], [".omc/wiki", true]]) {
    const p = project({ "hall.md": page("Hall", KEY), "menu.md": page("Menu", LUNCH), "store.md": page("Store", long) }, folder);
    p.put("menu.md", page("Menu", `${LUNCH}\n${KEY}`));
    p.put("store.md", page("Store", `${long}\n문은 북쪽에 있다.`));
    const r = p.check("--without=hall");
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /==== menu\.md 끝 ====/);
    assert.equal(r.out.includes("==== store.md 시작 ===="), shows);
    assert.equal(r.out.includes("창고 0번"), shows, "no part of a page that does not fit");
    if (!shows) assert.match(r.out, /본문을 보이지 않은 쪽 1개[^\n]*wiki_read[^\n]*\n {2}store\.md \(\d+바이트\)\n[^\n]*\n남은 것 0개: 본문을 보이지 않은 쪽 1개까지 읽고/);
  }
});

test("a link to a removed page and a sentence left on two pages keep the check from passing", () => {
  const p = two();
  p.put("menu.md", page("Menu", `${LUNCH}\n${KEY}\n금요일에는 국수가 나온다.\n\n관련: [[hall]]`));
  const linked = p.check("--without=hall");
  assert.equal(linked.code, 1);
  assert.match(linked.out, /없어질 쪽을 가리키는 링크 1개[^\n]*\n {2}menu\.md: \[\[hall\]\]/);
  p.put("tea.md", page("Tea", LUNCH));
  p.put("menu.md", page("Menu", `${LUNCH}\n${KEY}\n금요일에는 국수가 나온다.`));
  const one = p.check("--without=hall");
  assert.equal(one.code, 0, "another group's shared sentence does not hold this deletion back");
  assert.match(one.out, /두 쪽 이상에 남은 문장 1개\. 맨 끝 check 전까지/);
  p.drop("tea.md");
  const both = p.check();
  assert.equal(both.code, 1);
  assert.match(both.out, /두 쪽 이상에 남은 문장 2개/);
});

test("other words for the same facts are shown for reading, but a changed number, unit or limit is lost", () => {
  const p = project({ "a.md": page("A", "접속은 한 사람에 4개까지 받는다."), "b.md": page("B", "신청은 1월 2일까지 받는다."), "c.md": page("C", "출입은 평일에만 허용한다.") });
  p.put("a.md", page("A", "받는 접속은 한 사람에 4개까지였다."));
  const same = p.check();
  assert.equal(same.code, 0, same.out);
  assert.match(same.out, /말이 바뀐 문장 1개[^\n]*\n {2}a\.md: 접속은 한 사람에 4개까지 받는다\.\n {6}지금 a\.md: 받는 접속은/);
  for (const [name, text] of [["a.md", "접속은 한 사람에 5개까지 받는다."], ["a.md", "접속은 한 사람에 4시간까지 받는다."], ["b.md", "신청은 11월 2일까지 받는다."], ["c.md", "출입은 평일에 허용한다."]]) {
    const q = project({ [name]: readFileSync(join(p.cwd, p.snapshot, name), "utf8") });
    q.put(name, page("X", text));
    assert.equal(q.check().code, 1, text);
  }
});

test("tags and sources count, headings and link lines do not, code does", () => {
  const p = project({ "a.md": page("A", `## 옛 제목\n\n${LUNCH}\n\n\`\`\`\nnpm run seed -- --all\n\`\`\`\n\n관련: [[b]]`, { tags: ["ops", "door"], sources: ["src/a.ts, 3행"] }), "b.md": page("B", KEY) });
  p.put("a.md", page("A", `## 새 제목\n\n${LUNCH}`));
  const r = p.check();
  assert.equal(r.code, 1);
  assert.match(r.out, /빠진 것 3개/);
  for (const what of ["npm run seed -- --all", "tags: door", "sources: src/a.ts, 3행"]) assert.ok(r.out.includes(`a.md: ${what}`), r.out);
});

test("a wiki nobody changed has nothing left: numbered, quoted and checkbox lists read back as they were written", () => {
  const list = "1. 태그를 만든다.\n2. 저장소에 올린다. 그다음 알린다.\n> 1. 창구에 전화한다.\n- [ ] 3) 열쇠를 돌려준다.\n- 등불을 끈다.";
  const p = project({ "a.md": page("A", list), "b.md": page("B", KEY) }), same = p.check();
  assert.equal(same.code, 0, same.out);
  assert.doesNotMatch(same.out, /빠진 것|말이 바뀐|없어진 제목/);
  p.put("a.md", page("A", list.replace("태그를 만든다", "문을 닫는다")));
  assert.match(p.check().out, /빠진 것 1개[^\n]*\n {2}\[\w{8}\] a\.md: 태그를 만든다\./);
});

test("a related line with several links, as obsidizer writes it, is no sentence of a merged page", () => {
  const others = (me) => `관련: ${["a", "b", "c", "d"].filter((x) => x !== me).map((x) => `[[${x}]]`).join(" · ")}`;
  const p = project({ "a.md": page("A", `${LUNCH}\n\n${others("a")}`), "b.md": page("B", `${KEY}\n\n${others("b")}`), "c.md": page("C", `등불은 여덟 시에 끈다.\n\n${others("c")}`), "d.md": page("D", `창문은 남쪽에 있다.\n\n${others("d")}`) });
  p.put("a.md", page("A", `${LUNCH}\n${KEY}\n등불은 여덟 시에 끈다.\n창문은 남쪽에 있다.\n\n관련된 규칙은 게시판에 있다.`));
  const r = p.check("--without=b,c,d");
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /말이 바뀐 문장/);
});

test("a related line whose links carry display text is no sentence, while words beside a link are", () => {
  const p = project({ "a.md": page("A", `${LUNCH}\n\n관련: [[b|총무 안내]] · [[c]]`), "b.md": page("B", KEY), "c.md": page("C", "[[a|식당]] 옆에 등불이 있다.") });
  p.put("a.md", page("A", LUNCH));
  const r = p.check();
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /말이 바뀐 문장/);
  p.put("c.md", page("C", "창고는 비어 있다."));
  assert.match(p.check().out, /빠진 것 1개[^\n]*\n {2}\[\w{8}\] c\.md: \[\[a\|식당\]\] 옆에 등불이 있다\./);
});

test("a line that is only a link with display text and no label is a sentence: dropping it is lost", () => {
  const fact = "- [[b|예산은 4억 원으로 확정]]", p = project({ "a.md": page("A", `${LUNCH}\n${fact}\n- [[b]]`), "b.md": page("B", KEY) });
  assert.equal(p.check().code, 0);
  p.put("a.md", page("A", LUNCH));
  const r = p.check();
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /빠진 것 1개[^\n]*\n {2}\[\w{8}\] a\.md: \[\[b\|예산은 4억 원으로 확정\]\]/);
});

test("a date that opens a line is no list number: a changed year or a dropped line is lost, though the year stands elsewhere", () => {
  // The other lines hold every single number of the dates, so only the whole date can tell.
  const rest = "2023. 1. 3. 창을 닦았다.\n11. 27. 등불을 껐다.\n2024. 2. 5. 문을 닫았다.";
  for (const [was, now] of [["2025. 12. 27. 문을 고쳤다.", "2024. 12. 27. 문을 고쳤다."], ["2025. 12. 27.", "2024. 12. 27."], ["- 2025. 12. 27. 문을 고쳤다.", "- 2024. 12. 27. 문을 고쳤다."], ["- 2025. 12. 27.", "- 2024. 12. 27."], ["> 1. 2025. 12. 27. 문을 고쳤다.", "> 1. 2024. 12. 27. 문을 고쳤다."], ["2025.12.27. 문을 고쳤다.", "2024.12.27. 문을 고쳤다."], ["2025.12.27.", "2024.12.27."], ["2025. 12.27. 문을 고쳤다.", "2024. 12.27. 문을 고쳤다."], ["25. 12. 27. 문을 고쳤다.", "24. 12. 27. 문을 고쳤다."], ["12. 27. 문을 고쳤다.", "11. 27. 문을 고쳤다."], ["12. 27.(토) 문을 고쳤다.", "11. 27.(토) 문을 고쳤다."], ["12. 27.", "11. 27."]]) {
    const p = project({ "a.md": page("A", `${was}\n${now}\n${rest}`) });
    assert.equal(p.check().code, 0, was);
    p.put("a.md", page("A", `${now}\n${rest}`));
    const r = p.check();
    assert.equal(r.code, 1, `${was}\n${r.out}`);
    assert.match(r.out, /빠진 것 1개/, was);
  }
});

test("a dated heading with another year is gone, and a renumbered list is not", () => {
  const p = project({ "a.md": page("A", `## 2025. 12. 27. 회의\n\n## 2024. 12. 27. 회의\n\n1. ${LUNCH}\n2. 2.5배로 늘린다.`) });
  p.put("a.md", page("A", `## 2024. 12. 27. 회의\n\n3. ${LUNCH}\n4. 2.5배로 늘린다.`));
  const r = p.check();
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /없어진 제목 1개[^\n]*\n {2}a\.md: 2025\. 12\. 27\. 회의\n/);
});

test("a heading that is gone is listed for reading, and does not change the exit code", () => {
  const p = project({ "a.md": page("A", `## 2판 결정, 3월 4일\n\n${LUNCH}\n\n## 경위\n\n${KEY}`) });
  p.put("a.md", page("A", `## 경위\n\n${LUNCH}\n${KEY}`));
  const r = p.check();
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /없어진 제목 1개[^\n]*\n {2}a\.md: 2판 결정, 3월 4일\n/);
  p.put("a.md", page("A", `2판 결정, 3월 4일\n\n## 경위\n\n${LUNCH}\n${KEY}`));
  assert.doesNotMatch(p.check().out, /없어진 제목/);
});

test("--approved lets an item through by its id and prints it for the report", () => {
  const p = two();
  p.put("menu.md", page("Menu", `${LUNCH}\n금요일에는 국수가 나온다.`));
  const id = /\[(\w{8})\] hall\.md/.exec(p.check("--without=hall").out)[1], r = p.check("--without=hall.md", `--approved=${id}`);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, new RegExp(`--approved 로 넘긴 것 1개[^\\n]*\\n {2}\\[${id}\\] ${KEY.replace(".", "\\.")}`));
});

test("a page that is not UTF-8 is copied, named and missed when it is gone", () => {
  const p = project({ "a.md": page("A", LUNCH), "cp.md": Buffer.from([0xb0, 0xa1, 0xb3, 0xaa]) });
  assert.equal(p.taken.code, 0, p.taken.err);
  assert.match(p.taken.out, /읽지 못한 쪽[^\n]*cp\.md/);
  assert.equal(p.check().code, 0);
  p.drop("cp.md");
  assert.equal(p.check().code, 1);
});

test("a wrong folder, snapshot, slug or argument is an error that says so, never a pass", () => {
  const p = two(), empty = mkdtempSync(join(tmpdir(), "compact-wiki-"));
  made.push(empty);
  for (const [r, why] of [[run(empty, "snapshot"), /위키가 없음/], [run(p.cwd, "check", "--profile=omx"), /--snapshot/], [run(p.cwd, "check", "--profile=omx", "--snapshot=none"), /스냅샷이 없음/], [p.check("--without=hal"), /--without 의 쪽이 없음: hal\.md/], [p.check("--force"), /모르는 인자/], [run(p.cwd), /쓰는 법/]]) {
    assert.equal(r.code, 2, r.out);
    assert.match(r.err, why);
  }
  assert.deepEqual(readdirSync(empty), []);
});
