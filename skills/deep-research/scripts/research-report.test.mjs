// research-report.mjs: 주장 자료를 검사하고, 폐기와 확신의 상한을 표에서 계산해 보고서를 냄
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { render, review } from "./research-report.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, "research-report.mjs");
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });

const DOC = "https://docs.example/api";
const SRC = "https://code.example/main/fs.c";
const good = () => ({
  question: "다시 시도하는가",
  summary: [{ text: "옵션을 주면 다시 시도함", claims: ["C-1", "C-2"] }],
  claims: [
    { id: "C-2", claim: "기본값은 0", confidence: "보통", votes: ["유지: 문서에 있음", "유지", "반증: 옛 판은 다름"], sources: [{ url: DOC, quote: "Default: 0" }] },
    { id: "C-1", claim: "a | b 에서 다시 시도함", confidence: "높음", votes: ["유지: 1", "유지: 2", "유지: 3"], sources: [{ url: `${DOC}#rm`, quote: "will retry" }, { url: SRC, quote: "while (maxRetries >= 0)" }] },
    { id: "C-3", claim: "늘 성공함", votes: ["반증: 문서에 없음", "반증: 실패 사례 있음", "유지"], sources: [] },
  ],
  unverified: [{ text: "Node 24 는 다름", why: "검색 요약에서만 봄" }],
  pages: [
    { url: DOC, title: "문서", read: "잘려서 그 대목이 없음" },
    { url: DOC, title: "문서", primary: true, read: true },
    { url: SRC, title: "소스", primary: true, read: true },
    { url: "https://docs.example/old", read: "404" },
  ],
  method: "독립 검증자 3명",
  search: "됨",
  missed: ["옛 판의 동작"],
  conflicts: [],
});
const edit = (fn) => { const d = good(); fn(d); return d; };
const problems = (fn) => review(edit(fn)).join("\n");

function withFile(text, fn) {
  const dir = mkdtempSync(join(tmpdir(), "research-report-"));
  const file = join(dir, "research.json");
  try { writeFileSync(file, text); return fn(file); } finally { rmSync(dir, { recursive: true, force: true }); }
}

test("보고서: 절의 순서, 확신 순, 폐기는 표로 정함, 요약의 확신은 가장 낮은 주장을 따름", () => {
  assert.deepEqual(review(good()), []);
  const out = render(good());
  assert.deepEqual(out.match(/^## .+$/gm), ["요약", "살아남은 주장", "폐기된 주장", "확인하지 못한 것", "출처 목록", "한계"].map((s) => `## ${s}`));
  for (const line of [
    "- 옵션을 주면 다시 시도함 (확신: 보통, C-1, C-2)",
    `| C-1 | a \\| b 에서 다시 시도함 | 높음 | 3:0 | will retry / while (maxRetries >= 0) | ${DOC}#rm, ${SRC} |\n| C-2 | 기본값은 0 | 보통 | 2:1 | Default: 0 | ${DOC} |`,
    "| C-3 | 늘 성공함 | 1:2 | 문서에 없음 / 실패 사례 있음 | 없음 |",
    "- Node 24 는 다름: 검색 요약에서만 봄",
    `## 출처 목록\n- 문서: ${DOC}\n- 소스: ${SRC}\n\n## 한계\n- 검증 방법: 독립 검증자 3명\n- 웹 검색: 됨`,
    "- 조사 못 한 각도와 열지 못한 자료: 옛 판의 동작. https://docs.example/old (404)\n- 미해결 불확실성: 없음.",
  ]) assert.ok(out.includes(line), `${line}\n---\n${out}`);
  const masters = render(edit((d) => { d.masters = ["| 번호 | 관행 |", "|---|---|", "| M-1 | 연습 |"]; d.assumptions = ["Windows 만 봄"]; }));
  assert.match(masters, /## 전문가 작업 방식\n\| 번호 \| 관행 \|\n[^]*\| M-1 \| 연습 \|\n\n## 출처 목록[^]*\n- 가정: Windows 만 봄$/);
});

test("검색 결과 쪽, 읽지 못한 쪽, 적지 않은 쪽은 살아남은 주장의 출처가 아님", () => {
  const url = (u) => problems((d) => { d.claims[0].sources[0].url = u; d.pages.push({ url: u, title: "x", primary: true, read: true }); });
  for (const bad of ["https://www.bing.com", "https://www.google.com/search?q=a", "https://duckduckgo.com/html/?q=a", "https://search.naver.com/search.naver?query=a", "https://github.com/nodejs/node/issues?q=rmSync"]) assert.match(url(bad), /검색 결과 쪽은 출처가 아님[^\n]*"unverified" 로 옮김/, bad);
  for (const ok of ["https://developers.google.com/search/docs", "https://cloud.google.com/", "https://www.google.com/search/howsearchworks/", "https://blog.naver.com/a/1", "https://docs.example/view?id=3"]) assert.equal(url(ok), "", ok);
  assert.match(problems((d) => { d.claims[0].sources[0].url = "https://www.bing.com (검색 결과, 원문 미확인)"; }), /출처가 주소 하나가 아님/);
  assert.match(problems((d) => { d.claims[0].sources[0].url = "https://docs.example/old"; }), /읽지 못했다고 적은 쪽을 출처로 씀/);
  assert.match(problems((d) => { d.claims[0].sources[0].url = "https://docs.example/new"; }), /"pages" 에 없는 출처/);
  assert.match(problems((d) => { d.claims[0].sources = []; }), /C-2\): 출처가 없음/);
  assert.match(problems((d) => { d.claims[0].sources[0].quote = ""; }), /근거 대목\("quote"\)이 없음/);
  assert.match(problems((d) => { d.claims[0].sources[0].quote = "검색 요약에만 있다"; }), /근거가 읽은 대목이 아님/);
});

test("읽지 못한 주장을 unverified 로 옮기면 지나가고, 살아남은 주장이 없어도 보고서가 나옴", () => {
  const moved = edit((d) => {
    d.unverified.push(...d.claims.splice(0, 2).map((c) => ({ text: c.claim, why: "원문은 잘려서 그 대목이 없음" })));
    d.summary = [];
  });
  assert.deepEqual(review(moved), []);
  assert.match(render(moved), /## 요약\n- 살아남은 주장이 없어 질문에 답하지 못함[^]*## 살아남은 주장\n없음\.[^]*- 기본값은 0: 원문은/);
});

test("확신의 상한: 표의 수, 1차 자료, 독립 검증, 출처의 수", () => {
  const top = (fn) => problems((d) => { d.claims[1].confidence = "높음"; fn(d); });
  assert.match(top((d) => { d.method = "독립 검증 아님, 한 세션이 세 번 봄"; }), /C-1\): 확신은 "보통" 까지임\(독립 검증 아님\)/);
  assert.match(top((d) => { d.claims[1].sources.pop(); }), /"보통" 까지임\(출처가 하나\)/);
  assert.match(top((d) => { d.claims[1].votes[0] = "반증: 다름"; }), /"보통" 까지임\(반증 표가 있음\)/);
  assert.match(top((d) => { d.claims[1].votes.pop(); }), /"낮음" 까지임\(표가 3개가 안 됨\)/);
  assert.match(top((d) => { for (const p of d.pages) delete p.primary; }), /"낮음" 까지임\(1차 자료/);
  assert.equal(problems((d) => { d.claims[1].confidence = "낮음"; }), "", "낮춰 적는 것은 괜찮음");
});

test("빠지거나 어긋난 것마다 까닭을 찍음", () => {
  const cases = [
    [(d) => { delete d.claims[0].confidence; }, /"confidence" 가 높음, 보통, 낮음/],
    [(d) => { d.claims[0].votes = ["독립 검증 아님"]; }, /"votes" 의 표가/],
    [(d) => { d.claims[0].votes = []; }, /받은 표가 없음[^\n]*"unverified" 로 옮김/],
    [(d) => { d.claims[0].votes.push("유지"); }, /표가 3개를 넘음/],
    [(d) => { d.claims[0].id = "C-1"; }, /번호가 겹침/],
    [(d) => { d.summary[0].claims = ["C-3"]; }, /summary 1번째/],
    [(d) => { d.summary = []; }, /"summary" 가 비었음/],
    [(d) => { d.unverified[0].why = ""; }, /unverified 1번째/],
    [(d) => { d.pages[2].read = "읽음"; }, /pages 3번째: "read" 는 읽었으면 true/],
    [(d) => { d.pages = []; }, /읽은 쪽이 없음[^\n]*웹 조사 불가/],
    [(d) => { d.method = ""; }, /"method" 가/],
    [(d) => { d.search = "일부 못 함"; }, /"search" 가/],
    [(d) => { d.unverified[0].why = "https://other.example/x 를 열지 않음"; }, /"pages" 에 없는 주소가 글에 있음/],
    [(d) => { d.claims = ["C-1"]; }, /"claims" 의 줄이/],
  ];
  for (const [fn, want] of cases) assert.match(problems(fn), want);
  assert.equal(problems((d) => { d.search = "일부 못 함. 검색 쪽이 JavaScript 를 요구함"; d.method = "워크플로 deep-research"; }), "");
});

test("명령: new 의 경로에 쓰고 check 하면 [보낼 글] 과 report.md 가 같고, 고칠 것이 있으면 옛 report.md 를 지움", () => {
  const file = run("new").stdout.trim();
  const report = join(dirname(file), "report.md");
  try {
    writeFileSync(file, `\uFEFF${JSON.stringify(good())}`);
    const r = run("check", file);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(r.stdout.split("[보낼 글]\n")[1], readFileSync(report, "utf8"));
    writeFileSync(file, JSON.stringify(edit((d) => { d.method = ""; })));
    const bad = run("check", file);
    assert.equal(bad.status, 1);
    assert.match(bad.stdout, /^고칠 것 1개/);
    assert.ok(!bad.stdout.includes("[보낼 글]") && !existsSync(report));
  } finally { rmSync(dirname(file), { recursive: true, force: true }); }
  withFile('{"question": "a "b""}', (f) => { const r = run("check", f); assert.equal(r.status, 2); assert.match(r.stderr, /JSON 이 아님/); });
  for (const args of [[], ["check"], ["new", "x"], ["check", "--full"], ["check", "/no/such.json"]]) assert.equal(run(...args).status, 2, args.join(" "));
});

test("SKILL.md 의 예는 검사를 지나고, 적은 절 이름이 보고서와 같음", () => {
  const skill = readFileSync(join(here, "..", "SKILL.md"), "utf8").replace(/\r\n/g, "\n");
  const example = JSON.parse(/```json\n([^]*?)```/.exec(skill)[1]);
  assert.deepEqual(review(example), []);
  const names = /^보고서의 절은 (.+?) 다\./m.exec(skill)[1].match(/`[^`]+`/g).map((s) => s.slice(1, -1));
  assert.deepEqual(render({ ...example, masters: "x" }).match(/^## .+$/gm).map((s) => s.slice(3)), names);
});
