// research-report.mjs: 다음 할 일을 알리고, 검증자의 답 파일에서 표를 세고, 완성된 보고서를 냄
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseVotes, render, reviewClaims, reviewFinish } from "./research-report.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, "research-report.mjs");
const run = (...args) => { const r = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" }); return { status: r.status, out: r.stdout, err: r.stderr }; };

const DOC = "https://docs.example/api";
const SRC = "https://code.example/main/fs.c";
const research = () => ({
  question: "다시 시도하는가",
  claims: [
    { id: "C-2", claim: "기본값은 0", sources: [{ url: DOC, quote: "Default: 0" }] },
    { id: "C-1", claim: "a | b 에서 다시 시도함", sources: [{ url: `${DOC}#rm`, quote: "will retry" }, { url: SRC, quote: "while (maxRetries >= 0)" }] },
    { id: "C-3", claim: "늘 성공함", sources: [{ url: DOC, quote: "always" }] },
  ],
  unverified: [{ text: "Node 24 는 다름", why: "검색 요약에서만 봄" }],
  pages: [
    { url: DOC, title: "문서", read: "잘려서 그 대목이 없음" },
    { url: DOC, title: "문서", primary: true, read: true },
    { url: SRC, title: "소스", primary: true, read: true },
    { url: "https://docs.example/old", read: "404" },
    { url: "https://docs.example/issue/1", read: "열지 않음" },
  ],
});
const finish = () => ({
  summary: [{ text: "옵션을 주면 다시 시도함", claims: ["C-1", "C-2"] }],
  confidence: { "C-1": "높음", "C-2": "보통" },
  method: "독립 검증자 3명", search: "됨", missed: ["옛 판의 동작"], conflicts: [],
});
// 검증자 셋의 답. 셋째는 이슈를 열었고 C-2 는 읽지 못했다.
const ANSWERS = [
  `C-1 | 유지 | 문서에 있음 | ${DOC}\nC-2 | 유지 | 문서에 있음 | ${DOC}\nC-3 | 반증 | 문서에 없음 | ${DOC}\n`,
  `C-1 | 유지 | a | b 를 봄 | ${SRC}, ${DOC}\nC-2 | 유지 | 소스와 같음 | ${SRC}\nC-3 | 반증 | 실패 사례 있음 | ${SRC}\n`,
  `C-1 | 유지 | 반례 없음 | https://docs.example/issue/1\nC-2 | 확인 못함 | 본문 잘림 | ${DOC}\nC-3 | 유지 | 반례 없음 | ${DOC}\n`,
];
const IDS = ["C-2", "C-1", "C-3"];
// 스크립트의 merge 와 같은 꼴
function whole(fn = () => {}, answers = ANSWERS) {
  const d = { ...research(), ...finish(), absent: [], opened: new Map() };
  const all = answers.map((a) => parseVotes(a, IDS).votes);
  d.claims = d.claims.map((c) => ({ ...c, confidence: d.confidence[c.id], votes: all.map((v, i) => ({ ...v.get(c.id), by: i + 1 })) }));
  for (const v of d.claims.flatMap((c) => c.votes)) for (const u of v.urls) d.opened.set(u, (d.opened.get(u) ?? new Set()).add(v.by));
  fn(d);
  return d;
}
const claimsWrong = (fn) => { const d = research(); fn(d); return reviewClaims(d).join("\n"); };
const finishWrong = (fn) => reviewFinish(whole(fn)).join("\n");

// new 로 만든 폴더에서 단계를 밟는다
function session(use) {
  const made = run("new"), file = /^(?:.*) (\S*research\.json) 에 /m.exec(made.out)[1], dir = dirname(file);
  const put = (name, value) => writeFileSync(join(dir, name), typeof value === "string" ? value : JSON.stringify(value));
  const round = () => join(dir, readdirSync(dir).filter((n) => n.startsWith("verify-")).pop());
  try { use({ made, file, dir, put, round, check: () => run("check", file), votes: (list) => list.forEach((a, i) => a && writeFileSync(join(round(), `vote-${i + 1}.md`), a)) }); } finally { rmSync(dir, { recursive: true, force: true }); }
}
const NOT_YET = /^아직 답을 보낼 때가 아님\.[^]*\n\[다음 할 일\]\n/;

test("보고서: 절의 순서, 확신 순, 폐기는 표로 정함, 검증자가 연 쪽과 확인 못함이 드러남", () => {
  assert.deepEqual(reviewClaims(research()), []);
  assert.deepEqual(reviewFinish(whole()), []);
  const out = render(whole());
  assert.deepEqual(out.match(/^## .+$/gm), ["요약", "살아남은 주장", "폐기된 주장", "확인하지 못한 것", "출처 목록", "한계"].map((s) => `## ${s}`));
  for (const line of [
    "- 옵션을 주면 다시 시도함 (확신: 보통, C-1, C-2)",
    `| C-1 | a \\| b 에서 다시 시도함 | 높음 | 3:0 | will retry / while (maxRetries >= 0) | ${DOC}#rm, ${SRC} |\n| C-2 | 기본값은 0 | 보통 | 2:1 | Default: 0 | ${DOC} |`,
    `| C-3 | 늘 성공함 | 1:2 | 문서에 없음 / 실패 사례 있음 | ${DOC} |`,
    "- Node 24 는 다름: 검색 요약에서만 봄",
    `## 출처 목록\n- 문서: ${DOC}\n- 소스: ${SRC}\n- 검증에서만 연 쪽(검증자 3): https://docs.example/issue/1\n\n## 한계\n- 검증 방법: 독립 검증자 3명\n- 확인 못함이라 반증으로 센 표: C-2(검증자 3: 본문 잘림)\n- 웹 검색: 됨`,
    "- 조사 못 한 각도와 열지 못한 자료: 옛 판의 동작. https://docs.example/old (404)\n- 미해결 불확실성: 없음.",
  ]) assert.ok(out.includes(line), `${line}\n---\n${out}`);
  const more = render(whole((d) => { d.masters = ["| M-1 | 연습 |"]; d.assumptions = ["Windows 만 봄"]; d.method = "독립 검증 아님, 하위 에이전트가 꺼짐"; d.absent = [{ verifier: 2, why: "답 없음" }]; }));
  assert.match(more, /^# 다시 시도하는가\n\n\*\*독립 검증 아님, 하위 에이전트가 꺼짐\.\*\*[^]*## 전문가 작업 방식\n\| M-1 \| 연습 \|\n\n## 출처 목록[^]*- 답을 받지 못한 검증자 2: 답 없음\n[^]*\n- 가정: Windows 만 봄$/);
});

test("검증자의 답: 정해진 줄만 받고, 확인 못함은 반증 쪽이고, 단서가 붙은 판정은 받지 않음", () => {
  const got = (text) => parseVotes(text, ["C-1"]);
  assert.deepEqual(got(`C-1 | 유지 | a | b 를 봄 | ${DOC}, ${SRC}.`).votes.get("C-1"), { id: "C-1", verdict: "유지", urls: [DOC, SRC], why: "a | b 를 봄" });
  assert.equal(got(`머리말\n| **C-1** | 확인못함 | 잘림 | 없음 |\n`).votes.get("C-1").verdict, "확인 못함");
  assert.deepEqual(got("- C-1 | 확인 못함 | 잘림").problems, []);
  for (const [bad, why] of [
    [`C-1 | 일부 유지, 일부 확인 못함 | 까닭 | ${DOC}`, /하나만이 아님/], [`C-1 | 유지 (main 기준) | 까닭 | ${DOC}`, /하나만이 아님/], ["", /줄이 0개/],
    [`C-1 | 유지 | a | ${DOC}\nC-1 | 반증 | b | ${DOC}`, /줄이 2개/], ["C-1 | 유지 | 기억으로 앎 | 없음", /연 URL 이 없음/], [`C-1 | 유지 | | ${DOC}`, /까닭이 비었음/],
    [`C-1 | 유지 | a | ${DOC}\nC-9 | 유지 | a | ${DOC}`, /C-9: 목록에 없는 번호/],
  ]) assert.match(got(bad).problems.join("\n"), why, bad);
});

test("검증자가 적은 검색 결과 쪽은 연 쪽으로 세지 않음", () => {
  const google = "https://www.google.com/search?q=rmSync+windows", got = (text) => parseVotes(text, ["C-1"]);
  assert.deepEqual(got(`C-1 | 유지 | 봄 | ${google}, ${DOC}`).votes.get("C-1").urls, [DOC]);
  for (const verdict of ["유지", "반증"]) assert.match(got(`C-1 | ${verdict} | 봄 | ${google}, https://github.com/nodejs/node/issues?q=rmSync`).problems.join(), /연 URL 이 없음[^,]*검색 결과 쪽/);
  assert.deepEqual(got(`C-1 | 확인 못함 | 봇 확인 | ${google}`).problems, []);
  const out = render(whole(undefined, [ANSWERS[0], ANSWERS[1], ANSWERS[2].replace("issue/1", `issue/1, ${google}`)]));
  assert.ok(out.includes("- 검증에서만 연 쪽(검증자 3): https://docs.example/issue/1\n") && !out.includes("google"), out);
});

test("검색 결과 쪽, 읽지 못한 쪽, 적지 않은 쪽은 주장의 출처가 아님", () => {
  const url = (u) => claimsWrong((d) => { d.claims[0].sources[0].url = u; d.pages.push({ url: u, title: "x", primary: true, read: true }); });
  for (const bad of ["https://www.bing.com", "https://www.google.com/search?q=a", "https://duckduckgo.com/html/?q=a", "https://search.naver.com/search.naver?query=a", "https://github.com/nodejs/node/issues?q=rmSync"]) assert.match(url(bad), /검색 결과 쪽은 출처가 아님[^\n]*"unverified" 로 옮김/, bad);
  for (const ok of ["https://developers.google.com/search/docs", "https://cloud.google.com/", "https://www.google.com/search/howsearchworks/", "https://blog.naver.com/a/1", "https://docs.example/view?id=3"]) assert.equal(url(ok), "", ok);
  for (const [fn, want] of [
    [(s) => { s[0].url = "https://www.bing.com (검색 결과, 원문 미확인)"; }, /출처가 주소 하나가 아님/],
    [(s) => { s[0].url = "https://docs.example/old"; }, /읽지 못했다고 적은 쪽을 출처로 씀/],
    [(s) => { s[0].url = "https://docs.example/new"; }, /"pages" 에 없는 출처/],
    [(s) => { s.pop(); }, /C-2\): 출처가 없음/],
    [(s) => { s[0].quote = ""; }, /근거 대목\("quote"\)이 없음/],
    [(s) => { s[0].quote = "검색 요약에만 있다"; }, /근거가 읽은 대목이 아님/],
  ]) assert.match(claimsWrong((d) => fn(d.claims[0].sources)), want);
});

test("확신의 상한: 표의 수, 1차 자료, 독립 검증, 출처의 수, 확인 못함", () => {
  const top = (fn) => finishWrong((d) => fn(d, d.claims[1]));
  assert.match(top((d) => { d.method = "독립 검증 아님, 한 세션이 세 번 봄"; }), /C-1: 확신은 "보통" 까지임\(독립 검증 아님\)/);
  assert.match(top((d, c) => { c.sources.pop(); }), /"보통" 까지임\(출처가 하나\)/);
  assert.match(top((d, c) => { c.votes[0].verdict = "확인 못함"; }), /"보통" 까지임\(반증이나 확인 못함 표가 있음\)/);
  assert.match(top((d, c) => { c.votes.pop(); }), /"낮음" 까지임\(표가 3개가 안 됨\)/);
  assert.match(top((d) => { for (const p of d.pages) delete p.primary; }), /"낮음" 까지임\(1차 자료/);
  assert.equal(top((d, c) => { c.confidence = "낮음"; }), "", "낮춰 적는 것은 괜찮음");
});

test("빠지거나 어긋난 것마다 까닭을 찍음", () => {
  for (const [fn, want] of [
    [(d) => { d.claims[0].votes = ["유지: 봄"]; }, /"votes" 를 적지 않음/], [(d) => { d.claims[0].id = "C-1"; }, /번호가 겹침/], [(d) => { d.unverified[0].why = ""; }, /unverified 1번째/],
    [(d) => { d.pages[2].read = "읽음"; }, /pages 3번째: "read" 는 읽었으면 true/], [(d) => { d.pages = []; }, /읽은 쪽이 없음[^\n]*웹 조사 불가/], [(d) => { d.claims = ["C-1"]; }, /"claims" 의 줄이/],
    [(d) => { d.unverified[0].why = "https://other.example/x 를 열지 않음"; }, /"pages" 에 없는 주소가 글에 있음/],
  ]) assert.match(claimsWrong(fn), want);
  for (const [fn, want] of [
    [(d) => { delete d.claims[0].confidence; }, /"confidence" 가 높음, 보통, 낮음/], [(d) => { d.summary[0].claims = ["C-3"]; }, /summary 1번째/], [(d) => { d.summary = []; }, /"summary" 가 비었음/],
    [(d) => { d.method = "워크플로 deep-research"; }, /"method" 가/], [(d) => { d.method = "독립 검증 아님"; }, /"method" 가/], [(d) => { d.search = "일부 못 함"; }, /"search" 가/],
    [(d) => { d.conflicts = ["https://other.example/x 는 다름"]; }, /"pages" 에 없는 주소가 글에 있음/],
  ]) assert.match(finishWrong(fn), want);
  assert.equal(finishWrong((d) => { d.search = "일부 못 함. 검색 쪽이 JavaScript 를 요구함"; d.conflicts = ["https://docs.example/issue/1 은 다름"]; }), "", "검증자가 연 주소는 써도 됨");
});

test("new 부터 보고서까지: 단계마다 다음 할 일 하나와 명령을 내고, 표는 답 파일에서 셈", () => {
  session(({ made, file, dir, put, round, check, votes }) => {
    assert.equal(made.status, 0);
    assert.match(made.out, NOT_YET);
    const command = `node "${script}" check "${file}"`;
    const step = (want) => { const r = check(); assert.equal(r.status, 1, r.out + r.err); assert.match(r.out, NOT_YET); assert.ok(r.out.includes(command) && !r.out.includes("[보낼 글]"), r.out); assert.match(r.out, want); return r.out; };
    step(/파일이 없음/);
    put("research.json", { ...research(), question: "" });
    step(/고칠 것 1개:\n- "question" 이 비었음/);
    put("research.json", `\uFEFF${JSON.stringify(research())}`);
    step(/검증자 3명을 한꺼번에 띄움[^]*ask-1\.md 를 끝까지[^]*ask-2\.md[^]*ask-3\.md/);
    const ask = readFileSync(join(round(), "ask-3.md"), "utf8");
    assert.match(ask, /검색 결과 쪽은 적지 않는다/);
    assert.match(ask, /렌즈: 반례[^]*C-1 \| a \| b 에서 다시 시도함 \| 근거 대목: "will retry" https:/);
    assert.ok(ask.includes(`node "${script}" vote "${join(round(), "vote-3.md")}"`));
    votes([ANSWERS[0], null, "C-1 은 유지, 나머지는 확인 못함"]);
    step(/검증자 3 의 답[^]*C-1: 줄이 0개[^]*지어내지 않음:\n {2}검증자 3: /);
    assert.equal(run("vote", join(round(), "vote-3.md")).status, 1);
    votes([null, null, ANSWERS[2]]);
    assert.deepEqual(run("vote", join(round(), "vote-3.md")), { status: 0, out: "받음\n", err: "" });
    step(/답 파일이 없는 검증자: 2\n/);
    writeFileSync(join(round(), "vote-2.md"), Buffer.from(`\uFEFF${ANSWERS[1]}`, "utf16le"));
    const counted = step(/- C-2 2:1\n[^]*검증자 3 확인 못함: 본문 잘림[^]*- C-3 1:2 폐기[^]*finish\.json[^]*"C-1": "<높음 까지>"/);
    assert.ok(!counted.includes('"C-3": "<'), "폐기된 주장의 확신은 묻지 않음");
    put("finish.json", { ...finish(), method: "" });
    step(/마무리에 고칠 것 1개:\n- "method"/);
    put("finish.json", finish());
    const done = check(), report = join(dir, "report.md");
    assert.equal(done.status, 0, done.out + done.err);
    const [, sent, after] = /\n\[보낼 글\]\n([^]*)\[보낼 글 끝\]\n([^]*)$/.exec(done.out);
    assert.equal(sent, readFileSync(report, "utf8"));
    assert.match(after, /^두 표지 사이의 글만[^\n]*글자 그대로[^\n]*폐기된 주장과 출처 목록이 빠짐\n$/, "맨 끝의 말이 다시 쓰지 말라는 것");
    assert.equal(readFileSync(report, "utf8"), `${render(whole())}\n`);
    const changed = research();
    changed.claims[0].claim = "기본값은 1";
    put("research.json", changed);
    step(/앞의 표를 세지 않음\. 되돌리면[^]*검증자 3명을 한꺼번에/);
    assert.ok(!existsSync(report), "옛 보고서를 남기지 않음");
    put("research.json", research());
    assert.equal(check().status, 0, "되돌리면 앞의 표를 셈");
  });
});

test("답이 없는 검증자는 한둘만 적을 수 있고 확신이 낮음까지임. 받은 표는 적었어도 셈", () => {
  session(({ put, check, votes }) => {
    put("research.json", research());
    check();
    const absent = (...ns) => ns.map((verifier) => ({ verifier, why: "두 번 띄웠으나 답 없음" }));
    put("finish.json", { ...finish(), absent: absent(1, 2, 3) });
    assert.match(check().out, /답 파일이 없는 검증자: 1, 2, 3/);
    votes([ANSWERS[0], ANSWERS[1]]);
    put("finish.json", { ...finish(), absent: absent(2, 3) });
    assert.match(check().out, /- C-1 2:0\n[^]*C-1: 확신은 "낮음" 까지임\(표가 3개가 안 됨\)/);
    put("finish.json", { ...finish(), confidence: { "C-1": "낮음", "C-2": "낮음" }, absent: absent(3) });
    assert.match(check().out, /\[보낼 글\][^]*- 답을 받지 못한 검증자 3: 두 번 띄웠으나 답 없음/);
  });
});

test("주장이 없으면 검증자 없이 마무리로 가고, 잘못된 인자와 JSON 은 종료 2", () => {
  session(({ put, check }) => {
    put("research.json", { ...research(), claims: [] });
    assert.match(check().out, /검증할 주장이 없음[^]*finish\.json/);
    put("finish.json", { ...finish(), summary: [], confidence: {} });
    assert.match(check().out, /## 요약\n- 살아남은 주장이 없어 질문에 답하지 못함[^]*## 살아남은 주장\n없음\./);
    put("research.json", '{"question": "a "b""}');
    const r = check();
    assert.equal(r.status, 2);
    assert.match(r.err, /JSON 으로 읽지 못함/);
  });
  for (const args of [[], ["check"], ["new", "x"], ["check", "--full"], ["vote", "/no/such.txt"]]) assert.equal(run(...args).status, 2, args.join(" "));
});

test("SKILL.md 의 예 둘은 검사를 지나고, 적은 절 이름이 보고서와 같음", () => {
  const skill = readFileSync(join(here, "..", "SKILL.md"), "utf8").replace(/\r\n/g, "\n");
  const [claims, end] = [...skill.matchAll(/```json\n([^]*?)```/g)].map((m) => JSON.parse(m[1]));
  assert.deepEqual(reviewClaims(claims), []);
  const votes = [1, 2, 3].map((by) => ({ id: "C-1", verdict: "유지", why: "봄", urls: [], by }));
  const all = { ...claims, ...end, absent: [], opened: new Map(), claims: claims.claims.map((c) => ({ ...c, votes, confidence: end.confidence[c.id] })) };
  assert.deepEqual(reviewFinish(all), []);
  const names = /^보고서의 절은 (.+?) 다\./m.exec(skill)[1].match(/`[^`]+`/g).map((s) => s.slice(1, -1));
  assert.deepEqual(render({ ...all, masters: "x" }).match(/^## .+$/gm).map((s) => s.slice(3)), names);
});
