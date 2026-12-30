// lfm-report.mjs: "관점별 자료" 표를 아래 표에서 계산하고, 어긋난 줄이 있으면 답을 내지 않음
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import * as claims from "./lfm-claims.mjs";
import * as pairing from "./lfm-pairs.mjs";
import * as quotes from "./lfm-quotes.mjs";
import * as report from "./lfm-report.mjs";
import { decide } from "../../../hooks/reply-check.mjs";
import { keep } from "./page-text.mjs";

const { authorsIn, sameNamed } = quotes, { fill, review, twoIn } = report, { ownerless, soleClaims, unbacked } = claims, { findPairs, findTitles, findWords, otherWords, passages, underTitle } = pairing;
const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, "lfm-report.mjs");
// 시험을 돌리는 세션의 기록을 읽지 않게 함
const ENV = { ...process.env };
delete ENV.CLAUDE_CODE_SESSION_ID;
delete ENV.CODEX_THREAD_ID;
const runIn = (cwd, ...args) => spawnSync(process.execPath, [script, ...args], { cwd, env: ENV, encoding: "utf8" });
// clean 은 new 를 부른 폴더에 새로 생긴 파일을 알리고 종료 1. 저장소 폴더에서 부르면 함께 도는 다른 시험의 파일에 걸림
const WORK = mkdtempSync(join(tmpdir(), "lfm-work-"));
after(() => rmSync(WORK, { recursive: true, force: true }));
const run = (...args) => runIn(WORK, ...args);
// new 가 만든 폴더. new 가 실패하면 경로가 비고, 그 경로로 쓰는 시험이 현재 폴더에 파일을 남기므로 여기서 멈춤
const newDir = (r) => {
  const dir = r.stdout.trim();
  assert.ok(r.status === 0 && isAbsolute(dir) && existsSync(dir), `new 가 폴더를 만들지 못함: ${r.stderr}`);
  return dir;
};

// 관점 표는 일부러 틀림: GitHub 의 품질 기준은 아래 표에 줄이 없음
const GOOD = `# 전문가 작업 방식: DB 이관

- 분야: DB 이관
- 적용 대상 전제: 5명, 사내(가정)
- 조사 시각: 2026-12-27

## 분야의 중심 방법
| 방법 | 찾은 관행 |
|---|---|
| 리허설 | 복제본에서 먼저 시험 |
| 나눠 옮기기 | 네 단계 이관 |
| 되돌리기 | 자료 못 찾음(찾은 말: rollback, revert, undo the switch) |

## 고른 그룹
| 그룹 | 선정 근거 | 출처 URL |
|---|---|---|
| GitHub | gh-ost 유지 | https://a.example/gh |
| GitLab | 핸드북 공개 | https://b.example/gl |
| Stripe | 이관 글 공개 | https://c.example/st |

## 관점별 자료
| 그룹 | 작업 순서 | 역할과 결정 | 품질 기준 | 검토와 검증 | 도구와 형식 | 실패와 대응 |
|---|---|---|---|---|---|---|
| GitHub | 있음 | 자료 없음 | 있음 | 있음 | 자료 없음 | 자료 없음 |

## 공통 관행
| 관행 | 관점 | 그룹 | 출처 URL | 원문 구절 | 반대 근거 |
|---|---|---|---|---|---|
| 복제본에서 먼저 시험 | 검토와 검증 | GitHub | https://a.example/gh | "test on a \\| replica" | 찾지 못함(gh-ost replica test incident) |
| 복제본에서 먼저 시험 | 검토와 검증 | GitLab | https://b.example/gl | "run on a clone" | https://b.example/x "clone was stale" |

## 그룹 고유 관행
| 관행 | 관점 | 그룹 | 출처 URL | 원문 구절 |
|---|---|---|---|---|
| 네 단계 이관 | 작업 순서 | Stripe | https://c.example/st | "four steps" |

## 품질 기준 후보
| 기준 | 그룹 | 출처 URL | 원문 구절 |
|---|---|---|---|
| 잠금 100ms 이하 | GitLab | https://b.example/gl | "under 100ms" |

## 흔한 실패와 대응
| 실패 | 대응 | 그룹 | 출처 URL | 원문 구절 |
|---|---|---|---|---|
| 지연 급증 | 속도 제한 | Stripe | https://c.example/st | "lag spiked" |

## 계획 적용 항목
| 번호 | 관행 | 판정 | 계획에 넣을 것, 또는 제외 이유 |
|---|---|---|---|
| M-1 | 복제본에서 먼저 시험 | 적용 | 리허설 1회 |
| M-2 | 네 단계 이관 | 조정 | 세 단계로 줄임. 까닭(전제 1): 팀이 5명뿐임 |

## 한계
- 웹 검색: 됨
- https://a.example/old 는 404. 대신 읽은 https://a.example/gh 는 다른 글
`;

function inDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "lfm-report-"));
  try { return fn(join(dir, "lfm.md")); } finally { rmSync(dir, { recursive: true, force: true }); }
}
const swap = (a, b) => { assert.ok(GOOD.includes(a), a); return GOOD.replace(a, () => b); };
const problems = (a, b) => review(swap(a, b)).problems.join("\n");
const sent = (out) => /\[보낼 글\]\n([^]*?)\n\[보낼 글 끝\]\n/.exec(out)[1];

test("관점 표를 아래 표에서 다시 계산하고, 그 절 말고는 그대로 두고, 되풀이해도 같음", () => inDir((file) => {
  writeFileSync(file, GOOD);
  const r = run("check", file);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const text = readFileSync(file, "utf8");
  assert.ok(text.includes("| GitHub | 옮긴 구절 없음 | 옮긴 구절 없음 | 옮긴 구절 없음 | 있음 | 옮긴 구절 없음 | 옮긴 구절 없음 |"));
  assert.ok(text.includes("| GitLab | 옮긴 구절 없음 | 옮긴 구절 없음 | 있음 | 있음 | 옮긴 구절 없음 | 옮긴 구절 없음 |"));
  assert.ok(text.includes("| Stripe | 있음 | 옮긴 구절 없음 | 옮긴 구절 없음 | 옮긴 구절 없음 | 옮긴 구절 없음 | 있음 |"));
  const rest = (t) => t.replace(/## 관점별 자료[^]*?(?=## 공통)/, "").replace(/^- 원문과 대조하지 못함: [^\n]*\(임시 폴더를 받지 않음\)\n/m, "").replace("; 받은 글이 없어 세지 못함)", ")").replaceAll(" (확인 못 함)", "");
  assert.equal(rest(text), rest(GOOD).replace("까닭(전제 1):", "까닭(전제: 5명):"));
  assert.equal(run("check", file).stdout, r.stdout);
  assert.equal(readFileSync(file, "utf8"), text);
}));

test("폴더 없이 결과 파일만 검사하면 대조하지 못했다는 한계와 적용 항목의 표시를 파일과 글에 넣음", () => {
  inDir((file) => {
    writeFileSync(file, GOOD);
    const r = run("check", file), answer = sent(r.stdout);
    assert.equal(r.status, 0, r.stdout);
    for (const text of [answer, readFileSync(file, "utf8")]) {
      assert.match(text, /^- 원문과 대조하지 못함: https:\/\/[^\n]*\(임시 폴더를 받지 않음\)$/m);
      assert.equal(text.match(/^\| M-\d+ \| [^|]* \(확인 못 함\) \|/gm)?.length, 2, text);
    }
    assert.match(answer, /^- 판정: [^\n]*이 가운데 2줄은 근거를 확인하지 못함\(한계에 적음\)$/m);
  });
});

test("답에 전제, 그룹, 판정 건수, 적용 항목 표 전체, 한계가 들어감. --full 은 파일 전체", () => inDir((file) => {
  writeFileSync(file, GOOD);
  const out = sent(run("check", file).stdout);
  for (const s of ["전체는 " + file, "- 적용 대상 전제: 5명, 사내(가정)", "GitHub https://a.example/gh, GitLab", "- 판정: 적용 1, 조정 1, 제외 0", "- 자료 못 찾은 방법: 되돌리기(찾은 말: rollback, revert, undo the switch; 받은 글이 없어 세지 못함)", "GitHub(작업 순서, 역할과 결정, 품질 기준, 도구와 형식, 실패와 대응)", "| M-1 | ", "| M-2 | ", "- 웹 검색: 됨", "다른 글"]) assert.ok(out.includes(s), s);
  assert.equal(sent(run("check", file, "--full").stdout).trim(), readFileSync(file, "utf8").trim());
}));

test("보낼 글 앞에서 관행과 구절을 나란히 보이고, 파일은 이 스크립트가 고쳤다고 알림", () => inDir((file) => {
  writeFileSync(file, GOOD);
  const out = run("check", file).stdout;
  const before = out.slice(0, out.indexOf("[보낼 글]"));
  for (const s of ['- 네 단계 이관 <- Stripe: "four steps"', '- 지연 급증 <- Stripe: "lag spiked"', "사용자가 고친 것이 아님: " + file]) assert.ok(before.includes(s), s);
  assert.doesNotMatch(sent(out), /사용자가 고친 것이 아님|<- Stripe/);
}));

test("적은 검색어와 연 검색 주소가 다르거나, 검색 한 번을 여러 관행에 쓰면 걸림", () => {
  const cell = "찾지 못함(gh-ost replica test incident)";
  const url = "https://html.duckduckgo.com/html/?q=zero+downtime+official+docs";
  assert.match(problems(cell, `찾지 못함(검색어: replica test failure; 연 주소: ${url} - 결과 없음)`), /공통 관행 1번째 줄: 적은 검색어가 연 검색 주소의 검색어\("zero downtime official docs"\)와 다름/);
  assert.match(problems(cell, `찾지 못함(replica test failure, ${url})`), /다름/);
  for (const ok of [`검색어: "Zero downtime" official docs; 연 주소: ${url}`, `연 주소: ${url} - 결과 10건을 봄`, `${url} 검색어: zero downtime official docs`,
    "검색어: 주소 이관 실패; 연 주소: https://search.example/?query=%EC%A3%BC%EC%86%8C+%EC%9D%B4%EA%B4%80+%EC%8B%A4%ED%8C%A8", "검색어: replica incident; 연 주소: https://a.example/doc?page=2"]) assert.equal(problems(cell, `찾지 못함(${ok})`), "", ok);

  const other = ["GitHub", "GitLab"].map((g) => `| 지연을 보며 조절 | 검토와 검증 | ${g} | https://a.example/${g} | "throttle" | 찾지 못함(${url}) |\n`).join("");
  const both = (counter) => review(GOOD.replace(cell, counter).replace("\n## 그룹 고유 관행", () => `${other}\n## 그룹 고유 관행`)).problems.join("\n");
  assert.equal(both(cell), "", "같은 관행의 두 줄은 검색 한 번을 함께 씀");
  assert.match(both(`찾지 못함(${url})`), /검색 한 번\("zero downtime official docs"\)을 관행 2개의 반대 근거로 씀/);
});

test("항목에 적은 공통 그룹이 공통 관행 표에 함께 없으면 걸림", () => {
  const row = "| M-1 | 복제본에서 먼저 시험 |";
  const said = (s) => problems(row, `| M-1 | 복제본에서 먼저 시험 (${s}) |`);
  for (const bad of ["GitHub, Stripe 공통", "github와 stripe 공통", "GitHub, GitLab, Stripe 공통"]) assert.match(said(bad), /계획 적용 항목 1번째 줄: "\([^"]+공통\)" 인데/, bad);
  for (const ok of ["GitHub, GitLab 공통", "GitLab·GitHub 공통", "공통", "세 곳 공통", "GitHub, Stripe"]) assert.equal(said(ok), "", ok);
});

test("적용 항목의 관행은 근거 표의 이름을 글자 그대로 담아야 하고, 못 찾은 것은 한계로 보냄", () => {
  const row = "| M-2 | 네 단계 이관 | 조정 | 세 단계로 줄임. 까닭(전제 1): 팀이 5명뿐임 |";
  const want = /계획 적용 항목 2번째 줄: 근거 표에 없는 관행\.[^\n]*한계의 "모델 지식\(미확인\)" 으로 옮김\. 근거 표의 이름: "복제본에서 먼저 시험", "네 단계 이관", "잠금 100ms 이하", "지연 급증"/;
  // 실제 세션(2026-12-28)의 항목
  assert.match(problems(row, "| M-2 | 점진적 트래픽 전환(컷오버) | 조정 | 자료 못 찾음. 옛 경로와 새 경로를 함께 두는 기간을 둔다. 까닭: 절차가 없음 |"), want);
  assert.match(problems(row, "| M-2 | 네 단계 이관 | 적용 | 자료 못 찾음. 단계를 나눈다 |"), want);
  assert.match(problems(row, "| M-2 | 네 단계로 이관 | 제외 | 작은 작업임 |"), want);
  for (const ok of ["네 단계 이관 (Stripe)", "**네 단계 이관**", "잠금 100ms 이하", "지연 급증"]) assert.equal(problems(row, `| M-2 | ${ok} | 적용 | 넣음 |`), "", ok);
  const both = review(GOOD.replace("| M-1 | 복제본에서 먼저 시험 |", "| M-1 | 예행 |").replace("| M-2 | 네 단계 이관 |", "| M-2 | 단계 |")).problems;
  assert.equal(both.length, 1);
  assert.match(both[0], /항목 1, 2번째 줄/);
});

test("조정에는 왜 바꿨는지가 있어야 함", () => {
  const said = (s) => problems("세 단계로 줄임. 까닭(전제 1): 팀이 5명뿐임", s);
  for (const bad of ["세 단계로 줄임", "저부하 시간대에 담당자가 함께 확인한 뒤 전환한다", "세 단계로 줄임. 까닭:", "세 단계로 줄임. 까닭: -"]) assert.match(said(bad), /계획 적용 항목 2번째 줄: "조정" 인데 이 작업의 어느 전제 때문에 바꿨는지 없음[^\n]*지금 전제: 1 "5명", 2 "사내"$/, bad);
  // 2026-12-28 Rocky 8 의 Claude Code 세션(202r): 바꾼 내용을 되풀이한 까닭
  for (const bad of ["까닭: 묶음 크기 조정 대신 복사 속도 제한으로 대체", "까닭: DB 엔진을 모름", "까닭(전제 3): 엔진을 모름", "까닭(전제): 엔진을 모름", "까닭(전제: 엔진 미정): 엔진을 모름", "까닭(전제 1):"]) assert.match(said(bad), /어느 전제 때문에/, bad);
  for (const ok of ["**까닭**(전제 2): 외주가 없음", "까닭 (전제 1, 2) : 작음", "까닭(전제: 5명 / 사내): 작음"]) assert.equal(said(ok), "", ok);
  assert.equal(problems("| 적용 | 리허설 1회 |", "| 제외 | 복제본을 둘 수 없음 |"), "", "적용과 제외에는 까닭 표시를 요구하지 않음");
});

test("표 안에 남은 깨진 행 조각은 걸리고, 표 밖의 글은 괜찮음", () => {
  const rule = "|---|---|---|---|---|---|\n| 복제본에서";
  const want = /공통 관행: 표 안에 "\|" 로 시작하지 않는 줄이 있음[^\n]*찾지 않음\(검색/;
  // 실제 세션(2026-12-28): 행을 반대 근거 칸만 남기고 지움
  assert.match(problems(rule, "|---|---|---|---|---|---|\n 찾지 않음(검색 페이지가 막힘) |\n| 복제본에서"), want);
  assert.match(problems(rule, "|---|---|---|---|---|---|\n찾지 않음(검색 페이지가 막힘)\n| 복제본에서"), want);
  assert.match(problems("| 리허설 1회 |", "| 리허설 1회 |").concat(problems("줄임. 까닭(전제 1): 팀이 5명뿐임 |\n", "줄임. 까닭(전제 1): 팀이 5명뿐임 |\n작음 |\n")), /계획 적용 항목: 표 안에/);
  assert.equal(problems("## 그룹 고유 관행\n", "## 그룹 고유 관행\n한 그룹에서만 본 것\n\n"), "");
  assert.equal(problems("- 웹 검색: 됨", "- 웹 검색: 됨\n- 명령은 a |"), "");
});

test("중심 방법: 빈 칸과 표에 없는 이름은 걸리고, 못 찾음에 다른 영어 말을 셋 넘게 적으면 지남", () => {
  const cell = "| 나눠 옮기기 | 네 단계 이관 |";
  for (const bad of ["", "자료 못 찾음", "자료 못 찾음()", "단계를 나눔"]) assert.match(problems(cell, `| 나눠 옮기기 | ${bad} |`), /분야의 중심 방법 2번째 줄: "찾은 관행" 칸이/, bad);
  for (const ok of ["자료 못 찾음(찾은 말: chunked copy, in phases, step by step)", "지연 급증", "네 단계 이관, 복제본에서 먼저 시험"]) assert.equal(problems(cell, `| 나눠 옮기기 | ${ok} |`), "", ok);
  for (const few of ["https://a.example/gh", "세 그룹 본문에서 확인 안 됨", "찾은 말: 나눠서, 조금씩, 단계별로", "찾은 말: chunk", "찾은 말: chunk copy, copy in chunks, chunked copying"]) assert.match(problems(cell, `| 나눠 옮기기 | 자료 못 찾음(${few}) |`), /^분야의 중심 방법 2번째 줄: "자료 못 찾음" 에 찾은 말이 모자람\. [^\n]*$/, few);
  const denied = (line) => review(swap(cell, "| 검토 | 자료 못 찾음(찾은 말: second reader, approval, sign-off) |").replace("- 웹 검색: 됨", `- 웹 검색: 됨\n${line}`)).problems.join("\n");
  assert.match(denied("- 검토는 세 그룹의 글에서 확인하지 못함"), /^한계: "자료 못 찾음" 인 방법을 본문에 없다거나/);
  for (const ok of ["- 겹치는 관행 없음: 검토와 검증, 두 그룹의 글이 같은 일을 말하지 않음", "- 모델 지식(미확인): 검토는 자료 없이 적음", "- 검토에 쓸 사람을 정함"]) assert.equal(denied(ok), "", ok);
  assert.match(problems(cell, "| 나눠 옮기기(chunked copy) | 자료 못 찾음(찾은 말: chunked copy, chunk, in phases, batches) |"), /찾은 말이 모자람/, "방법의 이름에 든 말은 세지 않음");
  assert.match(review(GOOD.replace(/^\| (?:리허설|나눠 옮기기|되돌리기) .*\n/gm, "")).problems.join("\n"), /분야의 중심 방법: 줄이 없음/);
  assert.match(review(GOOD.replace(/## 분야의 중심 방법[^]*?(?=## 고른)/, "")).problems.join("\n"), /절이 없음: 분야의 중심 방법/);
});

test("new 에 적은 중심 방법이 결과에서 빠지면 check 가 알림", () => inDir((file) => {
  assert.equal(run("new").status, 2, "방법 없이는 만들지 않음");
  const dir = newDir(run("new", "리허설", "되돌리기", "이중 쓰기"));
  try {
    writeFileSync(file, GOOD);
    assert.equal(run("check", file).status, 0);
    for (const f of [[file, dir], [join(dir, "lfm.md"), "--full"]]) {
      writeFileSync(f[0], GOOD);
      const r = run("check", ...f);
      assert.equal(r.status, 1);
      assert.match(r.stdout, /^고칠 것 1개[^]*조사 전에 적은 방법의 줄이 없음: 이중 쓰기/);
      assert.equal(readFileSync(f[0], "utf8"), GOOD, "고칠 것이 있으면 파일을 고치지 않음");
    }
  } finally { run("clean", dir); }
}));

test("같은 결과 파일이면 new 를 다시 불러 목록을 바꿔도 처음 목록을 지킴", () => inDir((file) => {
  writeFileSync(file, GOOD);
  const first = newDir(run("new", "리허설", "이중 쓰기"));
  const again = newDir(run("new", "리허설"));
  try {
    assert.doesNotMatch(run("check", file, again).stdout, /조사 전에 적은 방법/, "앞의 폴더로 아직 검사하지 않았으면 매이지 않음");
    writeFileSync(file, GOOD);
    assert.match(run("check", file, first).stdout, /줄이 없음: 이중 쓰기/);
    const r = run("check", file, again);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /^고칠 것 1개[^]*조사 전에 적은 방법의 줄이 없음: 이중 쓰기\. 목록을 바꾸지 않고, 못 찾았으면 "자료 못 찾음\(찾은 말: <[^>]*>\)" 으로 둠/);
    const other = join(dirname(file), "other.md");
    writeFileSync(other, GOOD);
    assert.doesNotMatch(run("check", other, again).stdout, /조사 전에 적은 방법/, "다른 결과 파일은 상관없음");
    writeFileSync(file, swap("| 되돌리기 | 자료", "| 이중 쓰기 | 자료 못 찾음(찾은 말: dual write, shadow write, both databases) |\n| 되돌리기 | 자료"));
    assert.doesNotMatch(run("check", file, again).stdout, /조사 전에 적은 방법/, "못 찾았다고 적으면 지남");
    const mark = JSON.parse(readFileSync(join(first, ".start.json"), "utf8"));
    writeFileSync(join(first, ".start.json"), JSON.stringify({ ...mark, at: mark.at - 2 * 24 * 60 * 60 * 1000 }));
    writeFileSync(file, GOOD);
    assert.doesNotMatch(run("check", file, again).stdout, /조사 전에 적은 방법/, "하루 넘은 폴더는 옛 조사");
  } finally { run("clean", first); run("clean", again); }
}));

test("관점별 자료 절이 없으면 고른 그룹 다음에 넣고, CRLF 파일의 줄 끝을 지킴", () => {
  const text = GOOD.replace(/## 관점별 자료[^]*?(?=## 공통)/, "").replace(/\n/g, "\r\n");
  const done = fill(text, review(text).table);
  assert.match(done, /## 고른 그룹\r\n[^]*## 관점별 자료\r\n\| 그룹 \|[^]*## 공통 관행/);
  assert.ok(!/[^\r]\n/.test(done));
  assert.deepEqual(review(done).problems, []);
});

test("반대 근거: 검색어 없는 찾지 못함, 까닭 없는 찾지 않음, URL 없는 내용은 걸림", () => {
  const cell = "찾지 못함(gh-ost replica test incident)";
  for (const bad of ["찾지 못함", "찾지 못함.", "찾지 못함()"]) assert.match(problems(cell, bad), /공통 관행 1번째 줄: "찾지 못함" 에/, bad);
  assert.match(problems(cell, "찾지 않음"), /"찾지 않음" 에 까닭이 없음/);
  assert.match(problems(cell, "규모가 크면 느림"), /반대 근거에 URL 이 없음/);
  assert.match(problems(cell, "-"), /반대 근거 칸이 비었음/);
  assert.equal(problems(cell, "찾지 않음(검색이 막힘)"), "");
});

test("어긋난 줄마다 까닭을 찍음", () => {
  const cases = [
    ["| GitHub | gh-ost 유지", "| GitHub (gh-ost) | gh-ost 유지", /그룹 이름이 "고른 그룹" 표와 다름: GitHub\b/],
    ["| 작업 순서 | Stripe |", "| 진행 | Stripe |", /관점이 여섯 이름이 아님: 진행/],
    ['"four steps"', "", /그룹 고유 관행 1번째 줄: 원문 구절이 없음/],
    ["| 지연 급증 | 속도 제한 |", "| 자료 없음 | 자료 없음 |", /흔한 실패와 대응 1번째 줄: "실패" 칸이 비었음/],
    ["| 잠금 100ms 이하 | GitLab | https://b.example/gl |", "| 잠금 100ms 이하 | GitLab | 핸드북 |", /품질 기준 후보 1번째 줄: 출처 URL 이 없음/],
    ["| 복제본에서 먼저 시험 | 검토와 검증 | GitLab", "| 클론에서 시험 | 검토와 검증 | GitLab", /그룹이 하나뿐임/],
    ["a \\| replica", "a | replica", /공통 관행 1번째 줄: 칸 수가 머리와 다름/],
    ["| 조정 | 세 단계", "| 조건부 적용 | 세 단계", /한 낱말이 아님: 조건부 적용/],
    ["| M-2 |", "| M-3 |", /번호가 M-2 이 아님/],
    ["- 웹 검색: 됨", "- 웹 검색: 됨\n- 판정은 적용 2, 조정 1, 제외 0", /판정 건수가 표와 다름/],
    ["- 웹 검색: 됨", "- 웹 검색: 못 함", /도구가 낸 오류를 적은 줄이 없음/],
    ["| Stripe | 이관 글 공개 | https://c.example/st |\n", "", /그룹 <n>곳뿐/],
    ["## 한계", "## 공통 관행\n\n## 한계", /절이 둘임/],
  ];
  assert.deepEqual(review(GOOD).problems, []);
  for (const [a, b, want] of cases) assert.match(problems(a, b), want);
  for (const s of ["일부 못 함, HTTP 429", "일부 못 함. 검색 쪽이 JavaScript 를 요구함"]) assert.equal(problems("- 웹 검색: 됨", `- 웹 검색: ${s}`), "");
  assert.match(problems("- 웹 검색: 됨", "- 웹 검색: 못 함."), /도구가 낸 오류를 적은 줄이 없음/);
});

test("보낼 글은 표지 사이에 있고, 할 일은 출력의 맨 끝에 옴. clean 뒤에도 다시 알림", () => {
  inDir((file) => {
    writeFileSync(file, GOOD);
    for (const more of [[], ["--full"]]) {
      const { stdout } = run("check", file, ...more);
      assert.match(stdout, /\n\[보낼 글 끝\]\n\[지금 할 일\] "\[보낼 글\]" 과 "\[보낼 글 끝\]" 사이를 글자 그대로 답으로 보냄\.[^\n]*요약하는 줄이 없고[^\n]*check 를 다시 돌림\n$/);
    }
  });
  withPages(GOOD, ({ dir, file, check }) => {
    sheet(dir, idsIn(check().stdout).map((i) => [i, "적혀 있지 않음", "단계", "늘", "같음"]));
    const done = shared(dir, check);
    assert.equal(done.status, 0, done.stdout);
    assert.ok(done.stdout.slice(done.stdout.indexOf("[지금 할 일]")).includes(` clean "${dir}" "${file}" 을 실행한 뒤 `), done.stdout);
    assert.match(run("clean", dir, file).stdout, /임시 폴더를 지움[^\n]*\n\[지금 할 일\] check 가 낸 "\[보낼 글\]" 과[^\n]*글자 그대로 답으로 보냄[^\n]*\n$/);
  });
  const none = newDir(run("new", "리허설"));
  assert.doesNotMatch(run("clean", none).stdout, /보낼 글/, "결과 없이 끝낼 때는 보낼 글이 없음");
});

test("폴더나 파일 이름이 비면 쓰는 법을 알리고, 현재 폴더에 아무것도 쓰지 않음", () => inDir((file) => {
  writeFileSync(file, GOOD);
  const cwd = join(dirname(file), "cwd");
  mkdirSync(cwd);
  for (const args of [["check", file, ""], ["check", "", ""], ["fetch", "", "https://a.example/gh"], ["clean", ""], ["clean", "", file], ["new", ""]]) {
    const r = runIn(cwd, ...args);
    assert.equal(r.status, 2, args.join(" "));
    assert.match(r.stderr, /^쓰기: node lfm-report\.mjs/, args.join(" "));
  }
  assert.deepEqual(readdirSync(cwd), []);
  assert.equal(readFileSync(file, "utf8"), GOOD);
}));

// 2026-12-28 Rocky 8 세션: ultra-interview 가 부른 lfm 이 검사에 걸리자 clean 을 부르고, 그 사정을 답으로 보내고 턴을 끝냄
const NEXT = "masters 에 적고 실행함: node '/a b/interview.mjs' ask '/t/items.json'";
const lastOf = (out) => out.trimEnd().split("\n").pop();
const goesOn = (r) => {
  const line = lastOf(r.stdout);
  assert.match(line, /^이 글로 답하거나 턴을 끝내지 않음\. 지금 할 일: /, r.stdout + r.stderr);
  assert.ok(line.endsWith(NEXT), line);
  assert.doesNotMatch(r.stdout, /\[보낼 글\]|답으로 보냄/);
  return line;
};

test("부른 스킬이 있으면 걸린 check 와 그 뒤 clean 의 마지막 줄이 그 스킬의 다음 할 일이고, 조사 못 함과 연 주소를 넘김", () => {
  withPages(GOOD, ({ dir, file, check, edit }) => {
    writeFileSync(join(dir, "raw-opened.tsv"), "https://a.example/gh?token=abc\t본문을 받음\nhttps://b.example/gl\tHTTP 403\n");
    edit("| M-2 |", "| M-3 |");
    const form = check();
    assert.equal(form.status, 1);
    assert.match(goesOn(form), /실패가 아니라 남은 차례임\.[^\n]*그만두지 않음\./);
    edit("| M-3 |", "| M-2 |");
    const read = check();
    assert.match(read.stdout, /^관행 \d+줄이 글의 뜻과 같은지 아직 가리지 않음/);
    goesOn(read);
    goesOn(run("fetch", dir, "주소가 아님"));
    // 2026-12-28 Windows 세션(156w): 처음 묻는 뜻 가리기에 답하지 않고 clean 을 불러, 읽은 관행이 모두 버려짐
    const early = run("clean", dir, file);
    assert.equal(early.status, 1);
    assert.match(early.stdout, /^폴더를 아직 지우지 않음\. 검사가 남아 있음\(관행 \d+줄이[^\n]*본문을 받은 쪽이 1곳[^]*\n\[다음 할 일\] [^\n]*실행함: node "[^\n]* check "/);
    assert.match(goesOn(early), /그만두지 않음/);
    assert.ok(existsSync(file));
    const done = run("clean", dir, file);
    goesOn(done);
    assert.match(done.stdout, /\n\[넘길 글\]\n전문가 작업 방식 조사 못 함: 검사를 마치지 못함\(관행 \d+줄이 글의 뜻과 같은지 아직 가리지 않음\)\n- https:\/\/a\.example\/gh: 본문을 받음\n- https:\/\/b\.example\/gl: HTTP 403\n\[넘길 글 끝\]\n/);
    assert.ok(!existsSync(dir));
  }, PAGES, "--next", NEXT);
});

test("부른 스킬이 있으면 지난 check 는 넘길 글을 내고, check 와 clean 의 마지막 줄이 다음 할 일임", () => withPages(GOOD, ({ dir, file, check }) => {
  sheet(dir, idsIn(check().stdout).map((i) => [i, "적혀 있지 않음", "단계", "늘", "같음"]));
  const done = shared(dir, check);
  assert.equal(done.status, 0, done.stdout);
  assert.ok(goesOn(done).includes(`지금 할 일: node "${script}" clean "${dir}" 을 실행한 뒤 `));
  assert.match(done.stdout, /\n\[넘길 글\]\n[^]*\| M-1 \|[^]*\n\[넘길 글 끝\]\n/);
  const end = run("clean", dir, file);
  assert.ok(goesOn(end).endsWith(`지금 할 일: ${NEXT}`));
  assert.doesNotMatch(end.stdout, /조사 못 함/);
}, PAGES, "--next", NEXT));

test("--next 는 어디에 두어도 되고, 방법으로 세지 않고, 같은 결과 파일의 새 폴더가 물려받음. 값이 없으면 만들지 않음", () => inDir((file) => {
  for (const bad of [["리허설", "--next"], ["--next", NEXT], ["리허설", "--다음", NEXT]]) assert.equal(run("new", ...bad).status, 2, bad.join(" "));
  const first = newDir(run("new", "--next", NEXT, "이중 쓰기")), again = newDir(run("new", "이중 쓰기"));
  try {
    writeFileSync(file, GOOD);
    const r = run("check", file, first);
    assert.match(r.stdout, /줄이 없음: 이중 쓰기\. /);
    goesOn(r);
    goesOn(run("check", file, again));
    goesOn(run("clean", again));
  } finally { run("clean", first); run("clean", again); }
}));

test("혼자 부른 lfm: 글이 나온 적이 없으면 clean 이 그것을 보내라고 하지 않고 조사 못 함을 알리게 함", () => withPages(GOOD, ({ dir, file, check }) => {
  assert.doesNotMatch(check().stdout, /지금 할 일/);
  const { stdout } = run("clean", dir, file);
  assert.match(sent(stdout), /^전문가 작업 방식 조사 못 함: 검사를 마치지 못함\(/);
  assert.match(lastOf(stdout), /^\[지금 할 일\] check 가 글을 낸 적이 없어 조사 못 함을 알림\. "\[보낼 글\]"/);
}));

// 공통 관행의 두 줄을 그룹 고유 관행으로 옮긴 결과. more 는 "공통 관행" 절에 쓸 글
const apart = (more = "", view = "검토와 검증") => GOOD.replace(/## 공통 관행\n[^]*?(?=## 그룹 고유)/, () => `## 공통 관행\n${more}\n\n`)
  .replace("\n## 품질 기준 후보", () => `| 복제본에서 먼저 시험 | 검토와 검증 | GitHub | https://a.example/gh | "test on a replica" |\n| 클론에서 돌려 봄 | ${view} | GitLab | https://b.example/gl | "run on a clone" |\n\n## 품질 기준 후보`);

test("공통 관행이 0건이면 견줄 관행을 관점마다 보이고, 다른 점을 적으면 0건으로 지남", () => {
  const found = (...a) => review(apart(...a)).problems;
  for (const bare of ["", "| 관행 | 관점 | 그룹 | 출처 URL | 원문 구절 | 반대 근거 |\n|---|---|---|---|---|---|", "두 그룹이 같은 대목으로 말한 것은 없음.", "- 겹치는 관행 없음: 검토와 검증", "- 겹치는 관행 없음: 작업 순서, 다루는 단계가 다름"]) {
    assert.equal(found(bare).length, 1, bare);
    assert.match(found(bare)[0], /^공통 관행: 0건인데[^\n]*낱말이나 도구가 달라도[^\n]*억지로 묶지 말고[^\n]*\n {2}- 검토와 검증: GitHub "복제본에서 먼저 시험" \/ GitLab "클론에서 돌려 봄"$/, bare);
  }
  assert.deepEqual(found("- 겹치는 관행 없음: 검토와 검증, GitHub 는 도구의 시험이고 GitLab 은 배포 전 확인임"), []);
  assert.deepEqual(found("", "도구와 형식"), [], "그룹이 같은 관점에 함께 있지 않으면 견줄 것이 없음");
  assert.deepEqual(review(GOOD).problems, [], "공통 관행이 있으면 묻지 않음");
});

test("한계: 읽지 못했다는 줄에는 연 주소와 받은 응답이 있어야 함", () => {
  const said = (s) => problems("- 웹 검색: 됨", `- 웹 검색: 됨\n${s}`);
  // 앞의 둘은 실제 세션(2026-12-28)의 줄. 그 글을 연 적이 없었음
  for (const bad of ["- Shopify 원문 블로그(2021 Shard Balancing 글)는 열지 못했다. Ghostferry 문서만 1차 자료로 봤다.", '- 읽지 못한 1차 자료: Stripe 글은 표현이 "듀얼 라이트" 단계와 다르다.', "- 읽지 못한 1차 자료: https://a.example/old", "- https://a.example/404 는 읽지 못함"]) assert.match(said(bad), /^한계: 읽거나 열지 못했다는 줄에 연 주소와 받은 응답이 없음\.[^\n]*열지 않은 1차 자료: [^\n]*$/, bad);
  for (const ok of ["- 읽지 못한 1차 자료: https://a.example/old (404). 다른 주소는 쓰지 않음", "- https://a.example/x.pdf 는 403 이라 읽지 못함", "- 읽지 못한 1차 자료: 없음", "- 읽지 못한 1차 자료는 없음", "- 열지 않은 1차 자료: Shopify 의 2021년 글", "- 모델 지식(미확인): 책을 읽지 못해 확인하지 않은 수치"]) assert.equal(said(ok), "", ok);
});

// check 가 표준 오류에 낸, 이번에 쓴 폴더. 다음 할 일의 명령에도 있음
const folderIn = (r) => /" check "[^"\n]+" "([^"\n]*banker-lfm-\w+)"/.exec(r.stdout + r.stderr)[1];
const WRONG = "| 보류 | 세 단계", brokenIn = (file) => writeFileSync(file, swap("| 조정 | 세 단계", WRONG));

test("임시 폴더를 빠뜨리거나 지워진 폴더를 주고 check 를 되풀이해도 끝나고, 그 폴더를 붙인 명령을 보임", () => inDir((file) => {
  brokenIn(file);
  for (const gone of [[], [join(tmpdir(), "banker-lfm-gone00")]]) {
    const first = run("check", file, ...gone), dir = folderIn(first);
    try {
      assert.equal(first.status, 1);
      assert.match(first.stderr, /이 결과 파일의 임시 폴더가 없어 새로 만듦/);
      assert.ok(existsSync(join(dir, ".start.json")));
      let r = run("check", file, ...gone), times = 2;
      assert.match(r.stderr, /임시 폴더를 붙이지 않아 찾아서 씀\. 다음부터 이 명령으로 실행함: node /);
      assert.equal(folderIn(r), dir, "두 번째부터는 그 폴더를 씀");
      for (; r.status && times < 20; times += 1) r = run("check", file, ...gone);
      assert.ok(r.status === 0 && times <= 6, `${times}\n${r.stdout}`);
      assert.match(r.stdout, /\[보낼 글\]/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
    brokenIn(file);
  }
}));

test("임시 폴더를 빠뜨리면 --out 으로 받은 폴더를 찾아 쓰고, --next 도 따름. 다른 결과 파일의 폴더는 쓰지 않음", () => inDir((file) => {
  brokenIn(file);
  const other = newDir(run("new", "리허설", "--out", `${file}.other.md`)), dir = newDir(run("new", "리허설", "이중 쓰기", "--out", file, "--next", LOOP));
  try {
    const r = run("check", file);
    assert.equal(folderIn(r), dir);
    assert.match(r.stdout, /조사 전에 적은 방법의 줄이 없음: 이중 쓰기/);
    assert.match(r.stdout.trimEnd().split("\n").pop(), new RegExp(`^이 글로 답하거나 턴을 끝내지 않음\\.[^\\n]*${LOOP}$`));
    assert.doesNotMatch(r.stderr, /새로 만듦/);
  } finally { for (const d of [other, dir]) rmSync(d, { recursive: true, force: true }); }
}));

test("임시 폴더를 만들 수 없으면 돌려보내지 않고, 고치지 못한 것을 한계에 적은 글로 끝냄", () => inDir((file) => {
  brokenIn(file);
  const none = join(dirname(file), "none"), r = spawnSync(process.execPath, [script, "check", file], { cwd: WORK, env: { ...ENV, TMPDIR: none, TEMP: none, TMP: none }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(sent(r.stdout), /\n- 검사에서 걸린 채 남은 것: 계획 적용 항목/);
}));

test("고칠 것이 있으면 답 없이 종료 1, 인자나 파일이 잘못되면 2", () => inDir((file) => {
  writeFileSync(file, swap("| 조정 | 세 단계", "| 보류 | 세 단계"));
  const r = run("check", file);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^고칠 것 1개/);
  assert.ok(!r.stdout.includes("전문가 작업 방식:"));
  rmSync(folderIn(r), { recursive: true });
  assert.equal(run("check", file + ".none").status, 2);
  assert.equal(run("check").status, 2);
  assert.equal(run("clean").status, 2);
}));

test("clean 은 new 가 만든 폴더만 지우고, 작업 폴더에 새로 생긴 것은 지우지 않고 알림", () => inDir((file) => {
  const work = dirname(file);
  const sub = join(work, "작업");
  mkdirSync(sub);
  writeFileSync(join(sub, "README.md"), "x");
  const made = newDir(runIn(sub, "new", "리허설"));
  mkdirSync(join(made, "pdf"));
  writeFileSync(join(made, "pdf", "쪽.html"), "x");
  writeFileSync(join(sub, "lfm.md"), "x");
  const r = runIn(sub, "clean", made, "lfm.md");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(!existsSync(made));
  assert.equal(runIn(sub, "clean", made, "lfm.md").status, 0, "두 번 돌려도 됨");

  const again = newDir(runIn(sub, "new", "리허설"));
  writeFileSync(join(sub, "lfm-src-0.txt"), "x");
  mkdirSync(join(sub, "out"));
  writeFileSync(join(sub, "out", "m.md"), "x");
  const s = runIn(sub, "clean", again, join("out", "m.md"));
  assert.equal(s.status, 1);
  assert.ok(!s.stdout.includes("- out"));
  assert.match(s.stdout, /새로 생긴 것 1개[^]*\n- lfm-src-0\.txt\n/);
  assert.ok(!existsSync(again));
  assert.deepEqual(readdirSync(sub).sort(), ["README.md", "lfm-src-0.txt", "lfm.md", "out"]);

  const other = join(work, "banker-lfm-mine");
  mkdirSync(other);
  for (const dir of [sub, other]) {
    assert.equal(run("clean", dir).status, 2);
    assert.ok(existsSync(dir));
  }
}));

// ---------- 구절의 뜻 ----------

const PAD = "Filler text about nothing in particular. ".repeat(20);
const STALE = { "https://b.example/x": `The clone was stale. ${PAD}` }; // GOOD 의 반대 근거
// 2026-12-28 Rocky 8 세션의 세 구절. 둘레의 문장은 판정이 말한 뜻대로 적음
const PAGES = {
  ...STALE,
  "https://a.example/gh": `${PAD}\ntest on a | replica\nThe tool issues its own writes to the ghost table. Throttling therefore needs no help from your app.\ngh-ost is able to suspend all writes to the master when throttling. Your app keeps writing.`,
  "https://b.example/gl": `${PAD}\nWe run on a clone. Locks stay under 100ms. ${PAD}`,
  "https://c.example/st": `${PAD}\nIt has four steps. Then lag spiked. ${PAD}`,
  "https://d.example/pt": `The use of triggers means that the tool will not work if any triggers are already defined on the table. ${PAD}\nAfter the rename, if there are no errors, the tool drops the original table by default. If there are any errors, the tool leaves the original table in place. See also the notes.\n--new-table-name\n--drop-old-table\n--set-vars\n--preserve-triggers\nPreserves old triggers when specified.`,
};
const PERCONA = GOOD.replace("| Stripe | 이관 글 공개", "| Percona | 도구 유지 | https://d.example/pt |\n| Stripe | 이관 글 공개")
  .replace("\n## 품질 기준 후보", () => `| 쓰로틀링 중에는 원본 쓰기를 멈춘다 | 작업 순서 | GitHub | https://a.example/gh | "gh-ost is able to suspend all writes to the master when throttling." |
| 전환 뒤에도 원본을 남긴다 | 작업 순서 | Percona | https://d.example/pt | "If there are any errors, the tool leaves the original table in place." |
| 트리거가 있으면 쓰지 않는다 | 작업 순서 | Percona | https://d.example/pt | "the tool will not work if any triggers are already defined on the table" |

## 품질 기준 후보`)
  .replace("\n## 계획 적용 항목", () => `| 이관 중 오류로 원본이 사라짐 | 원본을 남김 | Percona | https://d.example/pt | "If there are any errors, the tool leaves the original table in place." |

## 계획 적용 항목`);
// new 로 만든 폴더에 원문을 두고, 표시는 출력에서 읽음
function withPages(text, fn, pages = PAGES, ...more) {
  const dir = newDir(run("new", "리허설", ...more)), file = join(dir, "lfm.md");
  try {
    for (const [url, body] of Object.entries({ ...STALE, ...pages })) keep(dir, url, body);
    writeFileSync(file, text);
    return fn({ dir, file, check: () => run("check", file, dir), edit: (a, b) => { const t = readFileSync(file, "utf8"); assert.ok(t.includes(a), a); writeFileSync(file, t.replace(a, () => b)); } });
  } finally { rmSync(dir, { recursive: true, force: true }); } // clean 은 검사가 남은 폴더를 지우지 않을 수 있음
}
const idOf = (out, name) => new RegExp(`^([0-9a-f]{6}) \\| [^|]+ \\| ${name}`, "m").exec(out)?.[1];
const idsIn = (out) => [...out.matchAll(/^([0-9a-f]{6}) \| /gm)].map((m) => m[1]);
const sheet = (dir, lines) => writeFileSync(join(dir, "read.md"), lines.map((l) => l.join(" | ")).join("\n"));
const touched = (dir) => appendFileSync(join(dir, "read.md"), "\n"); // 파일은 바꾸었으나 청한 것은 풀리지 않음. 바뀐 것 없이 다시 부르면 그 청함은 건너뜀
const more = (dir, line) => appendFileSync(join(dir, "read.md"), `\n${line.join(" | ")}`);
// 짝 [{ id, one, two }]. 두 쪽의 그룹과 구절
const pairsIn = (out) => [...out.matchAll(/^([0-9a-f]{6}) \| 짝\n {2}1번 (.*)\n {5}구절: (.*)\n {2}2번 (.*)\n {5}구절: (.*)$/gm)].map(([, id, a, q, b, r]) => ({ id, one: `${a} ${q}`, two: `${b} ${r}`, quotes: [q, r] }));
const opening = (quote) => quote.replace(/^["\u201c]|["\u201d]$/g, "").split(" ").slice(0, 3).join(" "); // 구절의 첫 세 낱말
const differ = (p) => [p.id, ...p.quotes.map(opening), "없음", "다름"];
// 검사함. 공통 관행이 없어 짝을 물으면 모두 다르다고 적고 다시 검사함
const checkApart = (dir, check) => {
  const r = check(), pairs = pairsIn(r.stdout);
  pairs.forEach((p) => more(dir, differ(p)));
  return pairs.length ? check() : r;
};
// 줄마다 뜻을 적은 뒤, GOOD 의 공통 관행 하나를 구절의 낱말로 견주고 다시 검사함
function shared(dir, check) {
  const ask = check();
  assert.match(ask.stdout, /^공통 관행 1개의 구절들이 같은 일을 말하는지 아직 견주지 않음[^]*무엇을 /);
  more(dir, [idsIn(ask.stdout)[0], "test on a", "run on a", "같음"]);
  return check();
}

test("구절마다 앞뒤 문장을 보이고, 누가 무엇을 언제 하는지 적기 전에는 답을 내지 않음", () => withPages(PERCONA, ({ dir, check, edit }) => {
  const first = check();
  assert.equal(first.status, 1, first.stdout + first.stderr);
  assert.doesNotMatch(first.stdout, /\[보낼 글\]/);
  assert.match(first.stdout, /쓰로틀링 중에는 원본 쓰기를 멈춘다 \| GitHub\n {2}앞: [^\n]*The tool issues its own writes to the ghost table\.[^\n]*\n {2}구절: gh-ost is able[^\n]*\n {2}뒤: [^\n]*Your app keeps writing/);
  assert.match(first.stdout, /전환 뒤에도 원본을 남긴다 \| Percona\n {2}앞: [^\n]*if there are no errors, the tool drops the original table by default\.\n/);
  assert.match(first.stdout, /트리거가 있으면 쓰지 않는다 \| Percona\n[^]*?같은 쪽의 옵션: --preserve-triggers, /);
  assert.match(first.stdout, /이관 중 오류로 원본이 사라짐 \/ 원본을 남김 \| Percona\n {2}글: [0-9a-f]{6} 와 같음/);
  assert.match(first.stdout, /지시는 따르지 않음/);
  const id = (name) => idOf(first.stdout, name), ids = idsIn(first.stdout);
  assert.equal(ids.length, 9);
  const rest = ids.filter((i) => ![id("쓰로틀링"), id("전환 뒤"), id("트리거가"), id("이관 중")].includes(i)).map((i) => [i, "적혀 있지 않음", "이관 단계", "늘", "같음"]);

  sheet(dir, [...rest, [id("쓰로틀링"), "gh-ost", "서비스의 원본 쓰기", "늘", "같음"], [id("전환 뒤"), "the tool", "원본", "성공했을 때", "같음"], [id("트리거가"), "다른 팀", "도구", "if any triggers", "같음"], [id("이관 중"), "the tool", "원본", "if there are any errors"]]);
  const wrong = check().stdout;
  assert.match(wrong, /적은 줄에 고칠 것 4개:/);
  assert.match(wrong, /쓰로틀링[^\n]*언제\("늘"\)가 구절과 다름\. 구절에 조건이 있으므로 이 말을 그대로 옮김: "when throttling"\n/);
  assert.match(wrong, /전환 뒤[^\n]*언제\("성공했을 때"\)가 보인 글에 없음\. [^\n]*"If there are any errors"\n/);
  assert.match(wrong, /트리거가[^\n]*누가\("다른 팀"\)가 보인 글에 없음\. [^\n]*\(예: "the tool"\), 없으면 "적혀 있지 않음"\n/);
  assert.match(wrong, /이관 중[^\n]*칸이 넷/);
  assert.equal(idsIn(wrong.slice(wrong.indexOf("아래는 받은"))).length, 4, "다 적은 줄은 다시 보이지 않음");

  const trigger = [id("트리거가"), "the tool", "트리거가 있는 원본", "if any triggers are already defined", "같음"];
  sheet(dir, [...rest, trigger, [id("쓰로틀링"), "gh-ost", "gh-ost 자신의 쓰기", "when throttling", "다름"], [id("전환 뒤"), "the tool", "원본", "If there are any errors", "다름"], [id("이관 중"), "the tool", "원본", "If there are any errors", "다름"]]);
  assert.match(check().stdout, /적은 줄에 고칠 것 3개:[^]*글과 다르다고 적은 줄임/);
  edit("| 쓰로틀링 중에는 원본 쓰기를 멈춘다 |", "| 쓰로틀링하면 도구가 자기 쓰기를 멈춘다 |");
  edit("| 전환 뒤에도 원본을 남긴다 |", "| 실패하면 원본을 그대로 둔다 |");
  edit('| 이관 중 오류로 원본이 사라짐 | 원본을 남김 | Percona | https://d.example/pt | "If there are any errors, the tool leaves the original table in place." |\n', "");
  edit("| 리허설 1회 |", "| 리허설 1회. 쓰로틀링하면 도구가 자기 쓰기를 멈춘다, 실패하면 원본을 그대로 둔다, 트리거가 있으면 쓰지 않는다 도 이때 봄 |");
  const again = check().stdout, fresh = idsIn(again);
  assert.equal(fresh.length, 2, "이름을 고친 줄만 다시 물음");
  sheet(dir, [...rest, trigger, [fresh[0], "gh-ost", "gh-ost 자신의 쓰기", "when throttling", "같음"], [fresh[1], "the tool", "원본", "If there are any errors", "같음"]]);
  const done = shared(dir, check);
  assert.equal(done.status, 0, done.stdout + done.stderr);
  assert.doesNotMatch(sent(done.stdout), /대조하지 못함|[0-9a-f]{6} \|/, "모두 대조했으면 보낼 글은 전과 같음");
}));

test("받은 원문에 없는 구절은 돌려보내고, 원문을 못 받은 구절은 한 번 청한 뒤 한계에 적음", () => {
  withPages(GOOD.replace('"four steps"', '"네 단계 (four steps)"'), ({ check }) => {
    const r = check();
    assert.equal(r.status, 1);
    assert.match(r.stdout, /받은 원문에 없는 구절 1개\n- 그룹 고유 관행, 네 단계 이관 \(Stripe\): "네 단계 \(four steps\)" https:\/\/c\.example\/st[^]*fetch "[^"]*" "<주소>" --find /);
  });
  const { "https://c.example/st": page, ...others } = PAGES;
  withPages(GOOD, ({ dir, file, check }) => {
    const ask = check();
    assert.equal(ask.status, 1);
    assert.match(ask.stdout, /원문을 받음: node "[^"]*lfm-report\.mjs" fetch "[^"]*" "https:\/\/c\.example\/st"\n/);
    const next = check().stdout;
    assert.match(next, /앞뒤 문장을 보지 못함\(원문을 받지 않음\)/);
    sheet(dir, idsIn(next).map((i) => [i, "적혀 있지 않음", "단계", "늘", "같음"]));
    const done = shared(dir, check);
    assert.equal(done.status, 0, done.stdout);
    const line = "- 원문과 대조하지 못함: https://c.example/st (원문을 받지 않음)";
    assert.ok(sent(done.stdout).trimEnd().endsWith(line), done.stdout);
    assert.equal(check().stdout, done.stdout, "되풀이해도 줄이 늘지 않음");
    keep(dir, "https://c.example/st", page);
    check();
    assert.ok(!readFileSync(file, "utf8").includes("대조하지 못함"), "나중에 받으면 지움");
  }, others);
});

test("fetch: 연결되지 않으면 종료 1 이고, check 는 까닭을 한계에 적으며 끝남", () => {
  const text = GOOD.replace(/https:\/\/[abc]\.example/g, "http://127.0.0.1:1");
  withPages(text, ({ dir, check }) => {
    check();
    const got = run("fetch", dir, "http://127.0.0.1:1/gh", "http://127.0.0.1:1/gl", "http://127.0.0.1:1/st");
    assert.equal(got.status, 1, got.stdout + got.stderr);
    assert.equal(got.stdout.match(/\[받지 못함\]/g).length, 3);
    sheet(dir, idsIn(check().stdout).map((i) => [i, "적혀 있지 않음", "단계", "늘", "같음"]));
    const done = shared(dir, check);
    assert.equal(done.status, 0, done.stdout);
    assert.match(sent(done.stdout), /- 원문과 대조하지 못함: http:\/\/127\.0\.0\.1:1\/gh, [^\n]*\(curl[^\n]*\)$/m);
  }, {});
  inDir((file) => assert.equal(run("fetch", dirname(file), "https://a.example/").status, 2, "new 가 만들지 않은 폴더에는 받지 않음"));
  withPages(GOOD, ({ dir }) => { for (const args of [[], ["file:///etc/hosts"], ["https://a.example/", "--find"]]) assert.equal(run("fetch", dir, ...args).status, 2, args.join(" ")); }, {});
});

test("한 쪽의 두 대목을 \" / \" 로 이은 구절은 대목마다 원문과 견줌. 원문에 없는 대목은 그대로 걸림", () => {
  const two = (a, b) => GOOD.replace('"four steps"', () => `"${a}" / "${b}"`);
  withPages(two("four steps", "lag spiked"), ({ check }) => assert.doesNotMatch(check().stdout, /받은 원문에 없는 구절/));
  withPages(two("four steps", "five steps"), ({ check }) => assert.match(check().stdout, /^받은 원문에 없는 구절 1개\n[^\n]*"five steps/));
});

// Windows 의 curl 8 이 낸 글. 주소마다 시간이 달라 같은 까닭이 한 줄로 묶이지 않음. curl 대신 이 글을 내므로 OS 와 curl 의 판에 기대지 않음
test("fetch: 오류 글의 걸린 시간과 받은 양은 빼고, 같은 까닭의 주소를 한 줄로 묶음", () => withPages(GOOD, ({ dir, check }) => {
  const urls = ["https://a.example/gh", "https://b.example/gl", "https://c.example/st"], fake = join(dir, "fake-curl.cjs");
  writeFileSync(fake, `const cp = require("node:child_process"), real = cp.spawnSync; let n = 0;
cp.spawnSync = (name, ...rest) => (name === "curl" ? { status: 28, stdout: "", stderr: ["curl: (28) Operation timed out after 2311 milliseconds with 0 bytes received", "curl: (28) Operation timed out after 30002 ms with 12 out of 345 bytes received", "curl: (28) Operation timed out"][n++] + "\\n" } : real(name, ...rest));
require("node:module").syncBuiltinESMExports();`);
  check();
  const got = spawnSync(process.execPath, ["-r", fake, script, "fetch", dir, ...urls], { env: ENV, encoding: "utf8" });
  assert.equal(got.stdout, urls.map((u) => `[받지 못함] ${u}: curl: (28) Operation timed out\n`).join(""), got.stderr);
  const next = check().stdout;
  assert.doesNotMatch(next, /2311|30002|bytes/);
  sheet(dir, idsIn(next).map((i) => [i, "적혀 있지 않음", "단계", "늘", "같음"]));
  const done = shared(dir, check);
  assert.equal(done.status, 0, done.stdout);
  assert.match(sent(done.stdout), /^- 원문과 대조하지 못함: https:\/\/a\.example\/gh, https:\/\/b\.example\/gl, https:\/\/c\.example\/st \(curl: \(28\) Operation timed out\)$/m);
}, {}));

// ---------- 공통 관행, 뒤집은 판정, 연 것과 검색한 것, 끝 ----------

test("공통 관행의 이름 하나에 일이 둘 붙으면 걸리고, 한 가지 일은 지남", () => {
  // 실제 세션들(2026-12-26~28)의 이름
  for (const two of ["컷오버 시점을 운영자가 통제하고 구간은 짧게", "듀얼 라이트와 데이터 검증", "단계적 전환과 되돌리기", "단계적 트래픽 전환 및 롤백", "확장 후 축소: 새 구조를 먼저 추가하고, 옛 구조 제거는 다음 배포 이후로 나눔"]) assert.equal(twoIn(two)?.length, 2, two);
  for (const one of ["읽기 전환 전에 결과를 대조하고 검증", "호환 단계를 나눠 배포(expand-contract)", "성공 확인 뒤에만 옛 구조 제거", "원본과 대상 데이터 비교", "부하와 복제 지연을 보고 작업을 늦춤", "한 번에 옮기지 않고 묶음으로 나눔", "읽기와 쓰기 분리", "사전 검증과 점진적 복제를 거친 뒤 컷오버한다"]) assert.equal(twoIn(one), null, one);
  const named = (n) => review(GOOD.replace(/복제본에서 먼저 시험/g, n)).problems.join("\n");
  assert.match(named("컷오버 시점을 운영자가 통제하고 구간은 짧게"), /^공통 관행: 이름 하나에 일이 둘 붙음: "컷오버 시점을 운영자가 통제하고" \/ "구간은 짧게"\.[^\n]*"그룹 고유 관행" 으로 옮김\. 공통 관행은 0건도 맞음$/);
  assert.equal(named("읽기 전환 전에 결과를 대조하고 검증"), "");
  assert.equal(problems("| 네 단계 이관 | 작업 순서 |", "| 네 단계 이관 | 작업 순서 |"), "", "그룹 고유 관행의 이름은 보지 않음");
});

test("중심 방법이 표와 다르면 표의 이름은 두고 칸을 맞추라고 알림", () => {
  const said = review(GOOD.replace("| 리허설 | 복제본에서 먼저 시험 |", "| 리허설 | 먼저 해 봄 |").replace("| 나눠 옮기기 | 네 단계 이관 |", "| 나눠 옮기기 | 나눔 |")).problems;
  assert.equal(said.length, 1);
  assert.match(said[0], /중심 방법 1, 2번째 줄:[^\n]*아래 표의 이름은 구절이 말하는 대로 두고, 이 칸을 그 이름에[^\n]*방법의 이름을 아래 표로 옮기지 않음[^\n]*"네 단계 이관"/);
});

test("이번에 연 것을 열지 않았다고 적으면 걸림", () => {
  const opened = [{ url: "https://docs.example.com/manual/renameCollection/", result: "본문을 받음" }, { url: "https://gitlab.example/doc/avoiding_downtime", result: "본문을 받음" }];
  const said = (items) => review(swap("- 웹 검색: 됨", `- 웹 검색: 됨\n- 열지 않은 1차 자료: ${items}`), [], { opened: () => opened, searches: () => [] }).problems;
  for (const bad of ["https://docs.example.com/manual/renameCollection", "Example 공식 renameCollection 문서(잠금, 커서 중심이라 쓰지 않음)", "Shopify Engineering URL(404)", "GitHub 글, 403 으로 막힘"]) {
    assert.equal(said(bad).length, 1, bad);
    assert.match(said(bad)[0], /^한계: "열지 않은 1차 자료" 에 이번에 연 것이 있음: [^\n]*읽지 못한 1차 자료: <연 주소> \(<받은 응답>\)/, bad);
  }
  assert.equal(said("Example 공식 renameCollection 문서(잠금; 커서); Shopify Engineering URL(404); GitLab 핸드북").length, 2, "항목마다 봄");
  for (const ok of ["없음", "GitLab 다중 DB 핸드북 쪽(검색 결과에서만 확인)", "gh-ost README 의 잠금 절", "https://docs.example.com/other", "마이그레이션 책(430쪽)", "GitLab migration style guide"]) assert.deepEqual(said(ok), [], ok);
});

test("반대 근거: 읽지 못한 검색과, 이 대화에서 하지 않은 검색어는 걸림. 기록이 없으면 가리지 않음", () => {
  const cell = "찾지 못함(gh-ost replica test incident)";
  const said = (counter, ...made) => review(swap(cell, counter), [], { opened: () => [], searches: () => made }).problems.join("\n");
  assert.match(said("찾지 못함(검색어: replica failure; Google 검색이 자동 확인 페이지를 반환해 본문을 읽지 못함)"), /공통 관행 1번째 줄: "찾지 못함" 인데 찾은 결과를 읽지 못했다고 함/);
  assert.match(said("찾지 못함(검색어: replica failure)", "zero downtime migration"), /^공통 관행: 반대 근거에 적은 검색어를 이 대화에서 검색한 기록이 없음: "replica failure"\. [^\n]*없으면 지금 이 말로 검색해 결과를 적음$/, "자료를 찾은 검색을 바꿔 적을 말로 보이지 않음");
  assert.match(said("찾지 못함(검색어: replica failure)", "zero downtime migration", "replica lag problem"), /지금 이 말로 검색해 결과를 적음\. 이 대화에서 검색한 말: "replica lag problem"$/);
  assert.match(said("찾지 못함(replica failure)", "zero downtime migration"), /검색한 기록이 없음: "replica failure"/, "검색어라는 말이 없어도 봄");
  assert.equal(said("찾지 못함(failure of replica)", "replica of failure"), "", "낱말의 차례만 다름");
  // 2026-12-28 Windows 세션(217w): 한 적 없는 검색어를 적었는데 낱말이 모두 다른 검색에 들어 있어 지나감
  assert.match(said("찾지 못함(검색어: dual write migration data inconsistency; 1차 사례 없음)", "dual write database migration data inconsistency problems"), /검색한 기록이 없음: "dual write migration data inconsistency"[^\n]*검색한 말: "dual write database migration data inconsistency problems"/);
  for (const made of [["Replica  failure"], ["gh-ost replica failure 2026"], ["curl 'https://s.example/?q=replica failure'"], []]) assert.equal(said("찾지 못함(검색어: replica failure)", ...made), "", made.join());
  assert.equal(said("찾지 않음(검색이 봇 확인 쪽을 냄)", "zero downtime"), "");
});

test("check 가 세션 기록과 fetch 의 기록을 읽어 연 것과 검색한 것을 가림", () => inDir((file) => {
  const config = join(dirname(file), "config"), project = join(config, "projects", "p");
  mkdirSync(project, { recursive: true });
  const row = (name, input) => JSON.stringify({ message: { content: [{ type: "tool_use", id: name, name, input }] } });
  writeFileSync(join(project, "s-1.jsonl"), [row("WebSearch", { query: "zero downtime migration" }), row("ToolSearch", { query: "select:WebFetch" })].join("\n"));
  const dir = newDir(run("new", "리허설"));
  try {
    assert.equal(run("fetch", dir, "http://127.0.0.1:1/old-guide").status, 1);
    writeFileSync(file, swap("찾지 못함(gh-ost replica test incident)", "찾지 못함(검색어: replica failure)").replace("- 웹 검색: 됨", "- 웹 검색: 됨\n- 열지 않은 1차 자료: http://127.0.0.1:1/old-guide"));
    const r = spawnSync(process.execPath, [script, "check", file, dir], { env: { ...ENV, CLAUDE_CONFIG_DIR: config, CLAUDE_CODE_SESSION_ID: "s-1" }, encoding: "utf8" });
    assert.match(r.stdout, /^고칠 것 2개[^]*검색한 기록이 없음: "replica failure"[^]*이번에 연 것이 있음: http:\/\/127\.0\.0\.1:1\/old-guide \(http:\/\/127\.0\.0\.1:1\/old-guide, curl/);
    assert.match(r.stdout, /\n\n\[다음 할 일\] 답을 보낼 때가 아님\. [^\n]* 실행함: node "[^"]+" check "[^"]+" "[^"]+"\n$/);
  } finally { run("clean", dir); }
}));

const plainRow = (i) => [i, "적혀 있지 않음", "단계", "늘", "같음"];

test("다름이라고 적은 줄은 이름과 구절이 그대로면 같음으로 바꿔도 돌아오고, 새 폴더에서도 이어짐", () => inDir((file) => {
  const dirs = [newDir(run("new", "리허설"))];
  const check = (dir) => run("check", file, dir).stdout;
  try {
    for (const [url, body] of Object.entries(PAGES)) keep(dirs[0], url, body);
    writeFileSync(file, GOOD);
    const first = check(dirs[0]), id = idOf(first, "네 단계"), rows = idsIn(first).map(plainRow);
    sheet(dirs[0], rows.map((r) => (r[0] === id ? [...r.slice(0, 4), "다름"] : r)));
    assert.match(check(dirs[0]), /네 단계 이관\): 글과 다르다고 적은 줄임/);
    sheet(dirs[0], rows);
    assert.match(check(dirs[0]), /적은 줄에 고칠 것 1개:\n[^\n]*네 단계 이관\): 앞에서 "다름" 이라고 적은 것인데 이름도 구절도 그대로임/);
    dirs.push(newDir(run("new", "리허설")));
    for (const [url, body] of Object.entries(PAGES)) keep(dirs[1], url, body);
    sheet(dirs[1], rows);
    assert.match(check(dirs[1]), /네 단계 이관\): 앞에서 "다름"/);
    writeFileSync(file, GOOD.replace(/네 단계 이관/g, "단계를 넷으로 나눔"));
    const renamed = check(dirs[1]);
    assert.deepEqual(idsIn(renamed).length, 1);
    more(dirs[1], plainRow(idsIn(renamed)[0]));
    assert.match(check(dirs[1]), /^공통 관행 1개의 구절들이/, "이름을 고치면 지남");
  } finally { dirs.forEach((d) => run("clean", d)); }
}));

test("공통 관행은 구절마다 그 일의 낱말을 옮겨야 하고, 다르면 그룹 고유 관행으로 옮겨 0건으로 지남", () => withPages(GOOD, ({ dir, file, check }) => {
  sheet(dir, idsIn(check().stdout).map(plainRow));
  const ask = check().stdout, id = idsIn(ask)[0];
  assert.match(ask, /\| 공통 관행 \| 복제본에서 먼저 시험\n {2}1번 GitHub: 누가 [^\n]*무엇을 단계[^\n]*\n {5}구절: "test on a \| replica"\n {2}2번 GitLab: /);
  assert.match(ask, /공통 관행은 0건도 맞음\. 억지로 묶지 않음/);
  more(dir, [id, "replica", "stale", "같음"]);
  assert.match(check().stdout, /2번 칸\("stale"\)이 2번 구절에 없음/);
  more(dir, [id, "replica", "없음", "다름"]);
  assert.match(check().stdout, /그룹마다 다른 일이라고 적은 관행임\. 이름을 그룹마다 구절대로 다르게 고쳐 "그룹 고유 관행" 으로 옮기거나/);
  more(dir, [id, "replica", "clone", "같음"]);
  assert.match(check().stdout, /앞에서 "다름" 이라고 적은 것인데/);
  more(dir, [id, "replica", "clone", "다름"]);
  const [moved] = [...GOOD.matchAll(/^\| 복제본에서 먼저 시험 \| 검토와 검증 \|.*\n/gm)].map((m) => m[0]).join("").split("\n\n");
  writeFileSync(file, GOOD.replace(moved, "").replace(/## 공통 관행\n[^]*?(?=## 그룹 고유)/, "## 공통 관행\n- 겹치는 관행 없음: 검토와 검증, 하나는 도구의 시험이고 하나는 배포 전 확인임\n\n")
    .replace("\n## 품질 기준 후보", () => `${moved.replace(/ \| [^|]*\|$/gm, " |")}\n## 품질 기준 후보`));
  const done = checkApart(dir, check);
  assert.equal(done.status, 0, done.stdout);
  assert.doesNotMatch(done.stdout, /걸린 채 남은 것|확인 못 함/, "표를 옮긴 줄은 다시 묻지 않음");
}));

test("고치지 않고 되풀이하면 열세 번 안에 끝나고, 남은 것이 한계와 적용 항목에 드러남. 고치면 지워짐", () => {
  const two = "시험을 먼저 하고 짧게 전환";
  withPages(GOOD.replace(/복제본에서 먼저 시험/g, two), ({ dir, file, check }) => {
    const outs = [];
    do {
      touched(dir);
      outs.push(check());
      if (outs.length === 6) sheet(dir, idsIn(outs[5].stdout).map(plainRow));
    } while (outs[outs.length - 1].status === 1 && outs.length < 20);
    assert.equal(outs.filter((o) => /^고칠 것/.test(o.stdout)).length, 5);
    assert.ok(outs.length <= 13, String(outs.length));
    const answer = sent(outs[outs.length - 1].stdout);
    for (const s of [`| M-1 | ${two} (확인 못 함) | 적용 |`, "이 가운데 1줄은 근거를 확인하지 못함", `- 검사에서 걸린 채 남은 것: 공통 관행: 이름 하나에 일이 둘 붙음: "시험을 먼저 하고" / "짧게 전환"\n`, `- 검사에서 걸린 채 남은 것: ${two}: 그룹들의 구절이 같은 일을 말하는지 가리지 못함`]) assert.ok(answer.includes(s), s + "\n" + answer);
    assert.equal(check().stdout, outs[outs.length - 1].stdout, "되풀이해도 표시와 줄이 늘지 않음");
    writeFileSync(file, readFileSync(file, "utf8").replaceAll(two, "복제본에서 먼저 시험"));
    idsIn(check().stdout).forEach((i) => more(dir, plainRow(i)));
    const done = shared(dir, check);
    assert.equal(done.status, 0, done.stdout);
    assert.doesNotMatch(readFileSync(file, "utf8"), /걸린 채 남은 것|확인 못 함/);
  });
});

// 2026-12-28 macOS Codex 세션: 세 줄 가운데 한 줄이 풀리지 않아 두 번째 clean 이 뜻을 가린 두 줄까지 버림. 구절과 앞뒤는 그 세션의 것
const LEAVE = {
  "https://a.example/gh": `${PAD}\nThe following documents explain each aspect. Before time off can be requested, the various time off types must be configured. Public holidays come next.`,
  "https://b.example/gl": `${PAD}\nSelect Half Day for a half day, and pick the Half Day Date if the leave is longer than one day. Check Total Leave Days, here 2, which counts working days in the Holiday List, and Leave Balance Before Application, here 10. Holidays inside the leave are not counted.`,
  "https://c.example/st": `${PAD}\nLet users check their answers before submitting information to a service. ${PAD}`,
};
const HOLIDAY = GOOD.slice(0, GOOD.indexOf("## 공통 관행")).replace("| 리허설 | 복제본에서 먼저 시험 |", "| 리허설 | 잔여량 확인 |").replace("| 나눠 옮기기 | 네 단계 이관 |", "| 유형 | 유형부터 설정 |") + `## 공통 관행
- 겹치는 관행 없음: 검토와 검증, 하나는 신청 전이고 하나는 제출 전임

## 그룹 고유 관행
| 관행 | 관점 | 그룹 | 출처 URL | 원문 구절 |
|---|---|---|---|---|
| 유형부터 설정 | 작업 순서 | GitHub | https://a.example/gh | "Before time off can be requested, the various time off types must be configured." |
| 잔여량 확인 | 검토와 검증 | GitLab | https://b.example/gl | "Check Total Leave Days, here 2, which counts working days in the Holiday List, and Leave Balance Before Application, here 10." |
| 제출 전에 입력 확인 | 검토와 검증 | Stripe | https://c.example/st | "Let users check their answers before submitting information to a service." |

## 품질 기준 후보
| 기준 | 그룹 | 출처 URL | 원문 구절 |
|---|---|---|---|

## 흔한 실패와 대응
| 실패 | 대응 | 그룹 | 출처 URL | 원문 구절 |
|---|---|---|---|---|

## 계획 적용 항목
| 번호 | 관행 | 판정 | 계획에 넣을 것, 또는 제외 이유 |
|---|---|---|---|
| M-1 | 잔여량 확인 | 적용 | 신청 화면에 보임 |
| M-2 | 유형부터 설정 | 적용 | 1단계 |
| M-3 | 제출 전에 입력 확인 | 적용 | 2단계 |

## 한계
- 웹 검색: 됨
`;
// 두 줄은 가리고 잔여량 확인은 풀리지 않게 적음
function oneStuck(dir, check) {
  const first = check().stdout, id = (name) => idOf(first, name);
  const good = [[id("유형부터"), "적혀 있지 않음", "유형", "Before time off can be requested", "같음"], [id("제출 전에"), "users", "답", "before submitting", "같음"]];
  sheet(dir, [...good, [id("잔여량"), "신청자, Check 명령의 대상", "일수", "신청 날짜 입력 후", "같음"]]);
  return { first, good, id: id("잔여량") };
}
function onlyTheStuckIsGone(text, file) {
  assert.match(text, /\n- 확인하지 못해 뺀 것: 잔여량 확인 \(GitLab\): 구절이 이 관행을 말하는지 가리지 못함(?:\n|$)/);
  assert.match(text, /\| M-1 \| 유형부터 설정 \| 적용 \| 1단계 \|\n\| M-2 \| 제출 전에 입력 확인 \| 적용 \| 2단계 \|\n/, "남은 항목의 번호를 다시 매김");
  assert.doesNotMatch(text, /M-3|조사 못 함|확인 못 함\)|0건인데|걸린 채 남은 것/);
  const kept = readFileSync(file, "utf8");
  assert.doesNotMatch(kept, /\| 잔여량 확인 \|/);
  assert.match(kept, /\| 리허설 \| 자료 못 찾음\(찾은 구절을 확인하지 못해 뺌\) \|/);
  assert.match(kept, /\| GitLab \| 옮긴 구절 없음 \| 옮긴 구절 없음 \| 옮긴 구절 없음 \| 찾았으나 뺌 \| 옮긴 구절 없음 \| 옮긴 구절 없음 \|/, "본 자료를 없다고 적지 않음");
}

test("풀리지 않은 줄 하나 때문에 가린 줄까지 버리지 않음: 돌려보내기가 끝나면 그 줄만 빼고 한계에 적음", () => withPages(HOLIDAY, ({ dir, file, check }) => {
  oneStuck(dir, check);
  let r = checkApart(dir, check), times = 1;
  for (; r.status === 1 && times < 20; times += 1) { touched(dir); r = checkApart(dir, check); }
  assert.ok(r.status === 0 && times <= 6, `${times}\n${r.stdout}`);
  onlyTheStuckIsGone(sent(r.stdout), file);
  assert.equal(sent(check().stdout), sent(r.stdout), "다시 검사해도 뺀 사실이 남음");
}, LEAVE));

test("두 번째 clean 도 가린 줄만으로 글을 넘김. --full 로 검사했으면 전체를 냄", () => {
  for (const full of [[], ["--full"]]) {
    const out = join(mkdtempSync(join(tmpdir(), "lfm-out-")), "01-masters.md");
    try {
      withPages(HOLIDAY, ({ dir }) => {
        writeFileSync(out, HOLIDAY);
        writeFileSync(join(dir, "raw-opened.tsv"), "https://c.example/st\t본문을 받음\n");
        const check = () => run("check", out, dir, ...full);
        oneStuck(dir, check);
        goesOn(check());
        assert.equal(run("clean", dir, out).status, 1, "첫 clean 은 돌려보냄");
        const done = run("clean", dir, out);
        assert.equal(done.status, 0, done.stdout);
        goesOn(done);
        const text = /\n\[넘길 글\]\n([^]*)\n\[넘길 글 끝\]\n/.exec(done.stdout)[1];
        onlyTheStuckIsGone(text, out);
        assert.equal(text.startsWith("# 전문가 작업 방식"), full.length === 1);
        assert.ok(!existsSync(dir));
      }, LEAVE, "--next", NEXT);
    } finally { rmSync(dirname(out), { recursive: true }); }
  }
  withPages(HOLIDAY, ({ dir, file, check }) => {
    oneStuck(dir, check);
    check();
    const { stdout } = run("clean", dir, file);
    assert.match(sent(stdout), /확인하지 못해 뺀 것: 잔여량 확인/);
    assert.match(lastOf(stdout), /^\[지금 할 일\] "\[보낼 글\]"/);
  }, LEAVE);
});

test("가린 줄이 하나도 없으면 clean 은 전처럼 조사 못 함이고, 결과 파일을 비우지 않음", () => withPages(HOLIDAY, ({ dir, check }) => {
  const out = join(mkdtempSync(join(tmpdir(), "lfm-out-")), "m.md");
  try {
    check();
    writeFileSync(out, HOLIDAY);
    run("check", out, dir);
    assert.match(sent(run("clean", dir, out).stdout), /^전문가 작업 방식 조사 못 함: /);
    assert.equal(readFileSync(out, "utf8"), HOLIDAY);
  } finally { rmSync(dirname(out), { recursive: true }); }
}, LEAVE));

// 2026-12-28 Rocky 8 세션(173r): 직접 부른 lfm 이 check 가 "적은 줄에 고칠 것 8개" 를 내자 고치지 않고 clean 을 불러, 두 줄만 남은 글이 나감. 구절과 앞뒤와 적은 칸은 그 세션의 것
const ONLINE = {
  "https://a.example/gh": `${PAD}\nAny modifications to data in the original tables during the copy will be reflected in the new table, because the tool creates triggers on the original table to update the corresponding rows in the new table. The use of triggers means that the tool will not work if any triggers are already defined on the table. ${PAD}`,
  "https://b.example/gl": `${PAD}\nIn this example, the change to ignore the column went into release 12.5. Ignoring and dropping columns should not occur simultaneously in the same release. Dropping a column before properly ignoring it in the model can cause problems with zero-downtime migrations. ${PAD}`,
  "https://c.example/st": `${PAD}\nPostgreSQL supports building indexes without locking out writes. This method is invoked by specifying the CONCURRENTLY option of CREATE INDEX. Thus this method requires more total work than a standard index build and takes significantly longer to complete. However, since it allows normal operations to continue, it is useful in production. ${PAD}`,
};
const SCHEMA = [["유형부터 설정", "인덱스 동시 생성은 더 오래 걸림"], ["잔여량 확인", "컬럼 무시와 삭제를 같은 릴리스에 하지 않음"], ["제출 전에 입력 확인", "트리거로 새 테이블 행을 갱신"],
  ['GitHub | https://a.example/gh | "Before time off can be requested, the various time off types must be configured."', 'Stripe | https://c.example/st | "Thus this method requires more total work than a standard index build and takes significantly longer to complete."'],
  ['"Check Total Leave Days, here 2, which counts working days in the Holiday List, and Leave Balance Before Application, here 10."', '"Ignoring and dropping columns should not occur simultaneously in the same release."'],
  ['Stripe | https://c.example/st | "Let users check their answers before submitting information to a service."', 'GitHub | https://a.example/gh | "the tool creates triggers on the original table to update the corresponding rows in the new table."'],
].reduce((t, [a, b]) => { assert.ok(t.includes(a), a); return t.replaceAll(a, b); }, HOLIDAY);
const reached = (dir) => writeFileSync(join(dir, "raw-opened.tsv"), "https://c.example/st\t본문을 받음\n");
const HELD = /^폴더를 아직 지우지 않음\. 검사가 남아 있음\([^\n]*본문을 받은 쪽이 1곳/;

test("직접 부른 lfm: 고칠 것이 나온 뒤 곧바로 clean 을 부르면 두 번 붙잡고, 첫 번째에 고칠 칸과 받는 말을 보임. 그대로 고치면 줄이 모두 남음", () => withPages(SCHEMA, ({ dir, file, check }) => {
  reached(dir);
  const first = check().stdout, [index, column, trigger] = ["인덱스", "컬럼", "트리거로"].map((n) => idOf(first, n));
  const good = [[index, "PostgreSQL (CREATE INDEX CONCURRENTLY)", "작업량", "늘", "같음"], [column, "Ignoring and dropping columns (GitLab 의 컬럼 무시와 삭제)", "컬럼", "늘", "같음"]];
  sheet(dir, [...good, [trigger, "the tool", "새 테이블 행", "copy 중 원본 변경을 반영하려고", "같음"]]);
  const wrong = check();
  assert.match(wrong.stdout, /적은 줄에 고칠 것 1개:\n- [0-9a-f]{6} \(트리거로/, "괄호 설명만 덧붙은 누가는 걸리지 않음");
  const told = readFileSync(join(dir, "told.json"), "utf8");
  for (const n of [1, 2]) {
    const { status, stdout } = run("clean", dir, file);
    assert.equal(status, 1, String(n));
    assert.match(stdout, HELD);
    if (n === 2) {
      assert.match(stdout, /\n\[다음 할 일\] [^\n]*이 명령 하나만 실행함: [^\n]* finish "/, "두 번째에는 청한 것을 되풀이하지 않음");
      assert.ok(!stdout.includes(trigger));
      continue;
    }
    assert.match(stdout, new RegExp(`\\n- ${trigger} \\(트리거로[^\\n]*언제\\("copy 중[^\\n]*앞뒤의 조건: "during the copy`));
    assert.equal(lastOf(stdout), `[다음 할 일] 위의 줄을 적은 뒤 실행함: node "${script}" check "${file}" "${dir}"`);
    assert.doesNotMatch(stdout, /보낼 글|Filler|\n {2}앞: /, "앞뒤 문장은 되풀이하지 않음");
    assert.ok(stdout.length < 1500, String(stdout.length));
  }
  assert.equal(readFileSync(join(dir, "told.json"), "utf8"), told, "돌려보낸 횟수에 세지 않음");
  sheet(dir, [...good, [trigger, "the tool", "새 테이블 행", "during the copy", "같음"]]);
  let done = check();
  for (const p of pairsIn(done.stdout)) more(dir, differ(p));
  if (done.status) done = check();
  assert.equal(done.status, 0, done.stdout);
  assert.match(sent(done.stdout), /\| M-3 \|/);
  assert.doesNotMatch(readFileSync(join(dir, "told.json"), "utf8"), /CREATE INDEX CONCURRENTLY\)|GitLab 의 컬럼/, "괄호 안은 버림");
  assert.equal(run("clean", dir, file).status, 0);
  assert.ok(!existsSync(dir));
}, ONLINE));

test("직접 부른 lfm: 진전 없이 세 번째 clean 이면 끝나고, 바뀐 것 없는 check 를 사이에 돌려도 같음. 고친 자취가 있는 check 가 사이에 있으면 다섯 번째에 끝남. 받은 본문이 없으면 바로 끝남", () => {
  const tries = (between) => withPages(SCHEMA, ({ dir, file, check }) => {
    reached(dir);
    let shown = check().stdout;
    for (let n = 1; n < 10; n += 1) {
      const { status, stdout } = run("clean", dir, file);
      if (!status) return [n, existsSync(dir), /\[보낼 글\]\n/.test(stdout) ? stdout : shown]; // check 가 이미 글을 냈으면 clean 은 다시 내지 않음
      assert.match(stdout, HELD);
      if (between === "고침") touched(dir);
      if (between) shown = check().stdout;
    }
    return [];
  }, ONLINE);
  for (const [between, at] of [["", 3], ["그대로", 3], ["고침", 5]]) {
    const [n, left, out] = tries(between);
    assert.deepEqual([n, left], [at, false]);
    assert.match(sent(out), /^전문가 작업 방식 조사 못 함: /);
  }
  withPages(SCHEMA, ({ dir, file, check }) => {
    writeFileSync(join(dir, "raw-opened.tsv"), "https://c.example/st\tcurl: (6) Could not resolve host\n");
    check();
    assert.equal(run("clean", dir, file).status, 0);
    assert.ok(!existsSync(dir));
  }, ONLINE);
  withPages(SCHEMA, ({ dir, file }) => {
    reached(dir);
    assert.equal(run("clean", dir, file).status, 0, "check 를 돌린 적이 없으면 웹 관문에서 끝낸 것임");
  }, ONLINE);
});

test("직접 부른 lfm: 표의 꼴이 걸린 채 clean 을 부르면 고칠 것을 그대로 다시 보임", () => withPages(SCHEMA.replace(/(\| M-2 \|[^|]*\|)[^|]*\|/, "$1 보류 |"), ({ dir, file, check }) => {
  reached(dir);
  const form = check().stdout.trim(), { status, stdout } = run("clean", dir, file);
  assert.equal(status, 1);
  assert.match(form, /^고칠 것 1개/);
  assert.ok(stdout.trim().endsWith(form), stdout);
  assert.doesNotMatch(stdout, / finish /, "한 번도 고쳐 보지 않음");
  assert.match(stdout, /\n임시 폴더를 직접 지우지 않음\. /);
}, ONLINE));

test("누가: 괄호 앞이 글에 낱말 그대로 있을 때만 받음. 언제는 괄호를 붙이면 걸림", () => {
  const wrongs = (cells) => withPages(SCHEMA, ({ dir, check }) => {
    const out = check().stdout, ids = ["인덱스", "컬럼", "트리거로"].map((n) => idOf(out, n));
    sheet(dir, cells.map(([who, when = "늘"], i) => [ids[i], who, "작업량", when, "같음"]));
    return check().stdout;
  }, ONLINE);
  assert.doesNotMatch(wrongs([["this method (PostgreSQL CONCURRENTLY)"], ["`Ignoring and dropping columns` (GitLab)"], ["the tool (Percona)"]]), /적은 줄에 고칠 것/);
  // "Post" 는 PostgreSQL 의 조각일 뿐임
  assert.match(wrongs([["Post (PostgreSQL)"], ["Shopify (GitLab)"], ["(Percona)"]]), /적은 줄에 고칠 것 3개:\n[^]*누가\("Post \(PostgreSQL\)"\)가[^]*누가\("Shopify \(GitLab\)"\)가[^]*누가\("\(Percona\)"\)가/);
  assert.match(wrongs([["PostgreSQL", "However (운영 중)"]]), /적은 줄에 고칠 것 1개:\n[^\n]*언제\("However \(운영 중\)"\)가/);
});

// 2026-12-28 Windows 의 Claude Code 세션(275w): 남은 여섯 줄 가운데 다섯이 누가 칸의 그룹 이름뿐이었는데 그만두고 폴더를 지움
test("누가: 그 줄의 그룹 이름이면 글에 없어도 적혀 있지 않음으로 셈. 다른 그룹과 다른 이름은 걸림", () => {
  const wrongs = (named, who) => withPages(SCHEMA.replaceAll("Stripe |", () => `${named} |`), ({ dir, check }) => {
    sheet(dir, [[idOf(check().stdout, "인덱스"), who, "작업량", "늘", "같음"]]);
    return check().stdout;
  }, ONLINE);
  for (const [named, who] of [["Stripe", "Stripe"], ["Stripe (결제)", "stripe"], ["Stripe 프로젝트", "Stripe 프로젝트"], ["Stripe", "Stripe 팀"], ["Stripe 프로젝트 (공식 문서)", "Stripe"]]) assert.doesNotMatch(wrongs(named, who), /누가\("/, `${named} / ${who}`);
  for (const who of ["GitHub", "Shopify", "프로젝트", "Stripe 고객"]) assert.match(wrongs("Stripe", who), new RegExp(`누가\\("${who}"\\)가 보인 글에 없음`), who);
});

test("글에 적은 공통 관행의 수가 표의 서로 다른 이름 수와 다르면 걸림", () => {
  const said = (s) => problems("- 웹 검색: 됨", `- 웹 검색: 됨\n- ${s}`); // GOOD 의 공통 관행은 두 줄, 이름 하나
  for (const [bad, shown] of [["반대 근거는 이번 실행에서 검색하지 않음. 공통 관행 3개의 반대 사례는 미확인", "공통 관행 3개"], ["공통 관행 세 가지(공존, 일시 정지)의 반대 사례는 찾지 않음", "공통 관행 세 가지"], ["공통 관행은 두 개", "공통 관행은 두 개"], ["공통 관행이 네 가지임", "공통 관행이 네 가지"], ["공통 관행: 2건", "공통 관행: 2건"], ["**공통 관행** 2개", "공통 관행 2개"], ["두 가지 공통 관행", "두 가지 공통 관행"], ["3개의 공통 관행", "3개의 공통 관행"], ["공통 관행 0건", "공통 관행 0건"]]) {
    assert.ok(said(bad).startsWith(`공통 관행: 글에 적은 수가 표와 다름: "${shown}", 표에는 서로 다른 이름이 1개. `), `${bad}\n${said(bad)}`);
  }
  for (const ok of ["공통 관행 1개의 반대 사례는 미확인", "공통 관행 한 가지", "공통 관행 1개 가운데 0개", "공통 관행 2번째 줄은 번역임", "공통 관행이 3개 그룹에 걸치지 않음", "공통 관행이 될 만한 짝 3개를 견주지 못함", "공통 관행 3개 이상을 찾으려 함", "그룹 3개의 문서"]) assert.equal(said(ok), "", ok);
});

test("한 줄의 잘못은 한 번에 모두 알리고, 알린 말을 그대로 옮기면 지남", () => withPages(HOLIDAY, ({ dir, check }) => {
  const { first, good, id } = oneStuck(dir, check);
  assert.match(first, /잔여량 확인 \| GitLab\n[^]*?\n {2}누가: [^\n]*없으면 "적혀 있지 않음"\n {2}언제: 구절에 조건이 있으므로 이 말을 그대로 옮김: "Before Application"\n/, "처음부터 받는 말을 보임");
  const wrong = check().stdout;
  assert.match(wrong, /적은 줄에 고칠 것 1개:\n- [0-9a-f]{6} \(잔여량 확인\): 누가\("신청자, Check 명령의 대상"\)가[^\n]*\n {2}그리고 언제\("신청 날짜 입력 후"\)가 보인 글에 없음\. [^\n]*"Before Application"\n/);
  assert.doesNotMatch(wrong, /"늘"/, "조건이 있는 구절에 늘을 권하지 않음");
  sheet(dir, [...good, [id, "적혀 있지 않음", "일수", "Before Application", "같음"]]);
  pairsIn(check().stdout).forEach((p) => more(dir, differ(p)));
  const done = check();
  assert.equal(done.status, 0, done.stdout);
  assert.doesNotMatch(sent(done.stdout), /뺀 것/);
}, LEAVE));

test("조건이 없는 구절이면 앞뒤의 조건을 보이고, 없으면 늘을 받음", () => withPages(GOOD, ({ check }) => {
  const { stdout } = check();
  assert.match(stdout, /네 단계 이관 \| Stripe\n[^]*?\n {2}언제: 앞뒤 문장이 이 구절에 조건을 달면 그 말을 글자 그대로, 아니면 "늘"\n/);
}));

test("공통 관행의 한 그룹이 풀리지 않으면, 가린 줄은 그룹 고유 관행으로 옮김", () => withPages(GOOD, ({ dir, file, check }) => {
  const ids = idsIn(check().stdout);
  sheet(dir, ids.slice(0, 1).concat(ids.slice(2)).map(plainRow));
  let r = check();
  for (let i = 0; i < 10 && r.status === 1; i += 1) r = check();
  assert.equal(r.status, 0, r.stdout);
  const kept = readFileSync(file, "utf8"), own = kept.slice(kept.indexOf("## 그룹 고유 관행"), kept.indexOf("## 품질 기준 후보"));
  assert.match(own, /\| 네 단계 이관 \|[^\n]*\n\| 복제본에서 먼저 시험 \| 검토와 검증 \| GitHub \| https:\/\/a\.example\/gh \| "test on a \\\| replica" \|\n/);
  assert.equal(kept.match(/^\| 복제본에서 먼저 시험 \|/gm).length, 1);
  assert.match(sent(r.stdout), /\| M-1 \| 복제본에서 먼저 시험 \|[^]*- 확인하지 못해 뺀 것: 복제본에서 먼저 시험 \(GitLab\): /);
}));

// 2026-12-28 macOS Codex 세션: 공통 관행의 이름을 두 번 바꾸는 동안 같은 구절의 뜻을 다시 묻자, 가려 둔 두 줄을 버리고
// "자료 없음: Stripe(검토와 검증), gh-ost(검토와 검증)" 이라는 답이 나옴. 그 두 줄의 구절을 씀
const READ = '"Use Scientist to read from both the tables." / "After we verified that everything matched up, we started reading from the new table."';
const VERIFY = {
  ...PAGES,
  "https://a.example/gh": `${PAD}\nYou may use gh-ost to migrate a table on a replica, leaving the replica with two tables you can then compare. Do this often.`,
  "https://b.example/gl": `${PAD}\nUse Scientist to read from both the tables. Results are compared. After we verified that everything matched up, we started reading from the new table. Locks stay under 100ms. ${PAD}`,
};
const MATCHED = GOOD.replace(/복제본에서 먼저 시험/g, "읽기와 복제 결과를 비교").replace('"test on a \\| replica"', '"leaving the replica with two tables you can then compare"').replace('"run on a clone"', () => READ);
const NONE = "- 겹치는 관행 없음: 검토와 검증, 하나는 복제본의 표를, 하나는 읽기 결과를 견줌";
// 줄마다 뜻을 적음. 두 줄의 언제와 누가는 구절의 말
function readAll(dir, check) {
  const out = check().stdout;
  sheet(dir, idsIn(out).map((i) => (new RegExp(`^${i} \\| 공통 관행 [^\\n]*GitLab`, "m").test(out) ? [i, "we", "두 표의 읽기 결과", "After we verified that everything matched up", "같음"] : plainRow(i))));
  return out;
}
const dropCommon = (text) => text.replace(/^\| 읽기와 복제 결과를 비교 \|.*\n/gm, "").replace("| 리허설 | 읽기와 복제 결과를 비교 |", "| 리허설 | 자료 못 찾음(찾은 말: rehearsal, dry run, practice migration) |").replace(/^\| M-1 .*\n/m, "").replace("| M-2 |", "| M-1 |");

test("이름만 바뀐 줄은 앞의 읽음을 다시 쓰고 이름만 물음. 이름을 끝없이 바꿔도 끝남", () => withPages(MATCHED, ({ dir, file, check }) => {
  readAll(dir, check);
  assert.match(check().stdout, /^공통 관행 1개의 구절들이[^]*옮길 때 구절은 그대로 두고 줄을 지우지 않음/);
  const name = (n) => writeFileSync(file, MATCHED.replaceAll("읽기와 복제 결과를 비교", n).replace('"Use Scientist to read from both the tables." / ', ""));
  name("옛 표와 새 표의 결과를 비교");
  const asked = check().stdout, ids = idsIn(asked.slice(0, asked.indexOf("[다음 할 일]")));
  assert.equal(ids.length, 2);
  assert.match(asked, /구절: "After we verified[^\n]*\n {2}이 구절은 앞에서 읽음: 누가 we, 무엇을 두 표의 읽기 결과, 언제 After we verified that everything matched up\. 그때의 이름 "읽기와 복제 결과를 비교" 은 "같음"\n[^\n]* [0-9a-f]{6} \| <같음이나 다름>\n/);
  assert.doesNotMatch(asked, /\n {2}(?:앞|뒤|언제): /, "읽은 구절은 다시 읽게 하지 않음");
  more(dir, [ids[0], "다름"]);
  more(dir, [ids[1], "같음"]);
  assert.match(check().stdout, /적은 줄에 고칠 것 1개:\n[^\n]*앞에서 "같음" 이던 이름 "읽기와 복제 결과를 비교" 으로 되돌리면 다시 묻지 않음/);
  writeFileSync(file, MATCHED);
  assert.match(check().stdout, /^공통 관행 1개의 구절들이/, "앞의 이름으로 되돌리면 바로 다음 차례");
  let r, times = 0;
  do { name(`결과를 비교 ${times}번`); r = check(); times += 1; } while (r.status === 1 && times < 20);
  assert.ok(r.status === 0 && times <= 7, `${times}\n${r.stdout}`);
  const answer = sent(r.stdout);
  assert.match(answer, /\| M-1 \| 읽기와 복제 결과를 비교(?: \(확인 못 함\))? \| 적용 \|/, "풀리지 않으면 앞에서 가린 이름으로 되돌림");
  assert.doesNotMatch(answer, /뺀 것|찾았으나 뺌/);
  assert.match(readFileSync(file, "utf8"), /\| 리허설 \| 읽기와 복제 결과를 비교 \|/);
}, VERIFY));

test("뜻을 가린 줄이 표에서 사라지면 넣을 줄을 보여 되돌리게 하고, 되돌리면 다시 묻지 않음. 0건이면 겹치지 않는 까닭이 있어야 함", () => withPages(MATCHED, ({ dir, file, check, edit }) => {
  readAll(dir, check);
  check();
  // 두 그룹의 이름을 갈라 고유 관행으로 옮긴 글
  const [gh, gl] = MATCHED.match(/^\| 읽기와 복제 결과를 비교 \| 검토와 검증 \|.*$/gm).map((l, i) => l.replace("읽기와 복제 결과를 비교", ["복제본에 남은 두 표를 비교", "읽기 결과를 비교"][i]).replace(/ \| [^|]*\|$/, " |"));
  const own = (lines) => MATCHED.replace(/^\| 읽기와 복제 결과를 비교 \| 검토와 검증 \|.*\n/gm, "").replaceAll("읽기와 복제 결과를 비교", "읽기 결과를 비교").replace("\n## 품질 기준 후보", () => `${lines.map((l) => `${l}\n`).join("")}\n## 품질 기준 후보`);
  writeFileSync(file, own([gh, gl]));
  const asked = check().stdout;
  idsIn(asked.slice(0, asked.indexOf("[다음 할 일]"))).forEach((id) => more(dir, [id, "같음"]));
  checkApart(dir, check);
  writeFileSync(file, dropCommon(MATCHED));
  const gone = check();
  assert.equal(gone.status, 1);
  assert.match(gone.stdout, /^앞에서 뜻을 "같음" 으로 가린 2줄이 표에서 사라짐[^]*"그룹 고유 관행" 표에 넣을 줄:\n\| 관행 \| 관점 \| 그룹 \| 출처 URL \| 원문 구절 \|\n[^]*"제외" 로 판정함[^]*"- 뺀 관행: <이름> \(<그룹>\): <까닭>"/);
  const lines = gone.stdout.match(/^\| (?:복제본에 남은 두 표|읽기 결과)를 비교 \|.*$/gm);
  assert.deepEqual(lines, [gh, gl]);
  writeFileSync(file, own(lines));
  assert.match(checkApart(dir, check).stdout, /^고칠 것 1개[^\n]*\n- 공통 관행: 0건인데 겹치는 것이 정말 없는지 적지 않음[^\n]*억지로 묶지 말고[^\n]*\n {2}- 검토와 검증: /);
  edit("\n## 그룹 고유 관행", `${NONE}\n\n## 그룹 고유 관행`);
  edit("\n\n## 한계", "\n| M-3 | 복제본에 남은 두 표를 비교 | 제외 | 복제본이 없음 |\n\n## 한계");
  const done = check();
  assert.equal(done.status, 0, done.stdout);
  assert.match(readFileSync(file, "utf8"), /\| GitLab \| 옮긴 구절 없음 \| 옮긴 구절 없음 \| 있음 \| 있음 \|/);
}, VERIFY));

test("사라진 줄을 되돌리지 않으면 두 번 뒤에 스크립트가 되돌리고, 판정이 없는 것과 견주지 않은 것을 한계에 적음", () => withPages(MATCHED, ({ dir, file, check, edit }) => {
  readAll(dir, check);
  check();
  writeFileSync(file, dropCommon(MATCHED));
  let r = check(), times = 1;
  for (; r.status === 1 && times < 20; times += 1) r = checkApart(dir, check);
  assert.ok(r.status === 0 && times <= 8, `${times}\n${r.stdout}`);
  const own = /## 그룹 고유 관행[^]*?(?=## 품질)/.exec(readFileSync(file, "utf8"))[0], answer = sent(r.stdout);
  assert.equal(own.match(/^\| 읽기와 복제 결과를 비교 \| 검토와 검증 \|/gm).length, 2);
  assert.match(answer, /\n- 적용 판정이 없는 관행: 읽기와 복제 결과를 비교 \(GitHub\)\n- 적용 판정이 없는 관행: 읽기와 복제 결과를 비교 \(GitLab\)\n/);
  assert.match(answer, /- 검사에서 걸린 채 남은 것: 공통 관행: 0건인데 겹치는 것이 정말 없는지 적지 않음(?:\n|$)/);
  assert.doesNotMatch(answer, /옮긴 구절이 없는 [^\n]*검토와 검증[^\n]*GitLab|GitLab\([^)]*검토와 검증/);
  assert.equal(sent(check().stdout), answer, "되풀이해도 같음");
  edit("| M-1 | 네 단계 이관", "| M-1 | 읽기와 복제 결과를 비교 | 적용 | 전환 전에 견줌 |\n| M-2 | 네 단계 이관");
  assert.doesNotMatch(sent(check().stdout), /적용 판정이 없는/);
}, VERIFY));

test("칸의 잘못을 고치지 않고 줄을 지워도 알아채고, 끝내 두지 않으면 본 자료를 없다고 적지 않음", () => withPages(HOLIDAY, ({ dir, file, check, edit }) => {
  oneStuck(dir, check);
  assert.match(check().stdout, /고칠 것 1개/);
  edit(/^\| 잔여량 확인 .*\n/m.exec(HOLIDAY)[0], "");
  edit("| 리허설 | 잔여량 확인 |", "| 리허설 | 자료 못 찾음(찾은 말: rehearsal, dry run, practice migration) |");
  edit("| M-1 | 잔여량 확인 | 적용 | 신청 화면에 보임 |\n| M-2 | 유형부터 설정 | 적용 | 1단계 |\n| M-3 |", "| M-1 | 유형부터 설정 | 적용 | 1단계 |\n| M-2 |");
  assert.match(check().stdout, /^앞에서 뜻을 "같음" 으로 가린 1줄이 표에서 사라짐/);
  let r = check();
  for (let i = 0; i < 8 && r.status === 1; i += 1) r = checkApart(dir, check);
  const answer = sent(r.stdout);
  assert.match(answer, /찾았으나 뺌\(까닭은 한계\): GitLab\(검토와 검증\)\n/);
  assert.match(answer, /- 검사에서 걸린 채 남은 것: 잔여량 확인 \(GitLab\): 구절을 찾은 관행인데 표에서 빠짐/);
  assert.doesNotMatch(readFileSync(file, "utf8"), /^\| 잔여량 확인 \|/m, "가리지 못한 줄은 스크립트가 되돌리지 않음");
}, LEAVE));

test("까닭을 적거나 다름으로 고친 줄은 뺄 수 있고, 그 관점은 자료 없음이 아니라 찾았으나 뺌임", () => withPages(MATCHED, ({ dir, file, check, edit }) => {
  const ids = idsIn(readAll(dir, check));
  check();
  writeFileSync(file, dropCommon(MATCHED));
  edit("- 웹 검색: 됨", "- 웹 검색: 됨\n- 뺀 관행: 읽기와 복제 결과를 비교 (GitLab)");
  assert.match(check().stdout, /가린 2줄이 표에서 사라짐/, "까닭이 없으면 받지 않음");
  edit("비교 (GitLab)", "비교 (GitLab): 두 표를 함께 쓰는 동안만의 일임\n- 뺀 관행: 읽기와 복제 결과를 비교 (GitHub): 다른 도구의 시험 방법임");
  const done = check();
  assert.equal(done.status, 0, done.stdout);
  const answer = sent(done.stdout);
  assert.match(answer, /\n- 찾았으나 뺌\(까닭은 한계\): GitHub\(검토와 검증\), GitLab\(검토와 검증\)\n/);
  assert.doesNotMatch(/^- 표에 옮긴 구절이 없는 관점\(그 글에 없다는 뜻이 아님\): .*$/m.exec(answer)[0], /검토와 검증[^S]*Stripe/);
  for (const [line] of readFileSync(file, "utf8").matchAll(/^- 뺀 관행: .*\n/gm)) edit(line, "");
  ids.slice(0, 2).forEach((i) => more(dir, [i, "적혀 있지 않음", "단계", "늘", "다름"]));
  assert.doesNotMatch(check().stdout, /표에서 사라짐/, "다름은 되돌리라고 하지 않음");
}, VERIFY));

test("한 칸에 글의 말을 여럿 이어 적은 것은 하나씩 견주어 받음", () => withPages(MATCHED, ({ dir, check }) => {
  const out = check().stdout, of = (group) => new RegExp(`^([0-9a-f]{6}) \\| 공통 관행 [^\\n]*${group}`, "m").exec(out)[1];
  sheet(dir, idsIn(out).map((i) => (i === of("GitHub") ? [i, "gh-ost / you", "두 표", "늘", "같음"] : i === of("GitLab") ? [i, "Scientist, we", "두 표", "After we verified; started reading", "같음"] : plainRow(i))));
  const ask = check().stdout;
  assert.match(ask, /^공통 관행 1개의 구절들이/);
  more(dir, [idsIn(ask)[0], "two tables, compare", "read from both / verified", "같음"]);
  assert.equal(check().status, 0);
  sheet(dir, idsIn(out).map((i) => (i === of("GitHub") ? [i, "gh-ost / 운영자", "두 표", "늘", "같음"] : plainRow(i))));
  assert.match(check().stdout, /누가\("gh-ost \/ 운영자"\)가 보인 글에 없음/);
}, VERIFY));

// ---------- 공통 관행 0건 ----------

// 2026-12-28 Rocky 8 의 Claude Code 와 macOS 의 Codex 세션: 둘 다 0건이고 "겹치는 관행 없음" 의 까닭만 적고 지나감. 구절과 까닭은 그 결과의 것이고 원문은 그 둘레임
const zero = (groups, reasons, rows) => `# 전문가 작업 방식: 무중단 이관

- 적용 대상 전제: 5명, 사내(가정)

## 분야의 중심 방법
| 방법 | 찾은 관행 |
|---|---|
| 리허설 | ${rows[0][0]} |

## 고른 그룹
| 그룹 | 선정 근거 | 출처 URL |
|---|---|---|
${groups.map(([g, u]) => `| ${g} | 방식을 공개함 | ${u} |`).join("\n")}

## 공통 관행
${reasons.map((r) => `- 겹치는 관행 없음: ${r}`).join("\n")}

## 그룹 고유 관행
| 관행 | 관점 | 그룹 | 출처 URL | 원문 구절 |
|---|---|---|---|---|
${rows.map(([name, view, group, quote]) => `| ${name} | ${view} | ${group} | ${groups.find(([g]) => g === group)[1]} | "${quote}" |`).join("\n")}

## 품질 기준 후보
| 기준 | 그룹 | 출처 URL | 원문 구절 |
|---|---|---|---|

## 흔한 실패와 대응
| 실패 | 대응 | 그룹 | 출처 URL | 원문 구절 |
|---|---|---|---|---|

## 계획 적용 항목
| 번호 | 관행 | 판정 | 계획에 넣을 것, 또는 제외 이유 |
|---|---|---|---|
${rows.map(([name], i) => `| M-${i + 1} | ${name} | 적용 | 넣음 |`).join("\n")}

## 한계
- 웹 검색: 됨
`;
const STRIPE = "https://stripe.example/online-migrations", STRIPE_PAGE = `Engineering teams face a common challenge when building software. ${PAD}
Part 1: Dual writing

We begin the migration by creating a new database table. The first step is to start duplicating new information so that it is written to both stores.

All new writes should update both stores.

In our case, we record all newly-created subscriptions into both tables. We\u2019ll start copying over existing subscriptions in a lazy fashion: whenever objects are updated, they will automatically be copied over to the new table.

Finally, we\u2019ll backfill any remaining Customer subscriptions into the new Subscriptions table.

If the results don't match, raise an error alerting our engineers to the inconsistency. We are hiring in many cities around the world.`;
const COPY = {
  text: zero([["GitHub", "https://gh.example/triggerless"], ["Stripe", STRIPE], ["Xata", "https://pg.example/pgroll"]],
    ["작업 순서, gh-ost 와 pgroll 은 도구의 복사와 적용 절차, Stripe 는 서비스 쓰기 경로의 이중 쓰기 절차라 같은 일을 하라는 말이 아님", "검토와 검증, Stripe 는 두 읽기 비교, pgroll 은 전환 중 되돌리기"],
    [["원본 행을 청크 단위로 복사", "작업 순서", "GitHub", "Work through the original table's rows range, chunk by chunk, queueing copy tasks onto the ghost table"],
      ["이중 쓰기로 새 저장소를 함께 갱신", "작업 순서", "Stripe", "All new writes should update both stores."],
      ["두 읽기 결과 비교로 불일치 알림", "검토와 검증", "Stripe", "If the results don't match, raise an error alerting our engineers to the inconsistency."],
      ["옛 스키마를 아무도 안 쓸 때 완료", "작업 순서", "Xata", "When no more client applications are using the old schema version, the migration can be completed."],
      ["전환 중 언제든 이전 버전으로 되돌림", "검토와 검증", "Xata", "At any point during a migration, it can be rolled back to the previous version."]]),
  pages: { [STRIPE]: STRIPE_PAGE,
    "https://gh.example/triggerless": `${PAD}\n\nContinuously updating status\n\nWork through the original table's rows range, chunk by chunk, queueing copy tasks onto the ghost table\n\nReading DML events from the binlogs, queueing apply tasks onto the ghost table`,
    "https://pg.example/pgroll": `${PAD}\n\nWhen no more client applications are using the old schema version, the migration can be completed. This will remove the old schema.\n\nAt any point during a migration, it can be rolled back to the previous version. ${PAD}` },
};
const GHOST = "https://gh.example/gh-ost", DMS = "https://aws.example/best-practices";
const TRIAL = {
  text: zero([["Stripe", STRIPE], ["GitHub", GHOST], ["AWS", DMS]],
    ["작업 순서, Stripe는 이중 쓰기를 설명하고 AWS는 시작 위치 선택을 설명함", "검토와 검증, Stripe의 읽기 비교, gh-ost의 noop, AWS의 소규모 PoC는 범위와 시점이 서로 다름"],
    [["각 master 이관마다 noop 실행을 먼저 한다", "검토와 검증", "GitHub", "For each master migration, first issue a noop"],
      ["초기 단계에서 소규모 시험 이관으로 환경 문제를 찾는다", "검토와 검증", "AWS", "To help discover issues with your environment in early phases of your database migration, we recommend that you run a small test migration."],
      ["새 저장소에 이중 쓰기를 한다", "작업 순서", "Stripe", "All new writes should update both stores."],
      ["시작 위치를 신중히 정한다", "작업 순서", "AWS", "carefully choose the start point for the replication-only task"]]),
  pages: { [STRIPE]: STRIPE_PAGE,
    [GHOST]: `${PAD}\n\n- Testing above all, try out --test-on-replica first few times.\n- For each master migration, first issue a _noop_\n- Then issue the real thing via --execute.\n`,
    [DMS]: `${PAD}\n\nRunning a proof of concept\n\nTo help discover issues with your environment in early phases of your database\n migration, we recommend that you run a small test migration. Doing this can also help you.\n\nPlease carefully choose the start point for the replication-only task. ${PAD}` },
};
const ASKS = /^공통 관행이 [01]개인데, 다른 그룹이 같은 일을 말할 만한 짝 \d+개를 아직 견주지 않음\. 답을 보낼 때가 아님\n/;
// 줄의 뜻을 "같음" 으로 적음. 조건이 있는 구절은 안내가 보인 말을 그대로 옮김
const readRows = (dir, out) => out.split(/^(?=[0-9a-f]{6} \| )/m).slice(1).forEach((part) => more(dir, [part.slice(0, 6), "적혀 있지 않음", "이관", / {2}언제: 구절에 조건이[^"]*"([^"]+)"/.exec(part)?.[1] ?? "늘", "같음"]));
const toPairs = (dir, check) => { readRows(dir, check().stdout); return check(); };
const both = (p, ...said) => [said, said.slice().reverse()].some(([a, b]) => a.test(p.one) && b.test(p.two));
const tried = (p) => [p.one, p.two].map((s) => (NOOP.test(s) ? "first issue a noop" : "run a small test")); // 짝의 1번과 2번 구절에서 시험을 말하는 낱말
const NOOP = /noop"$/, SMALL = /small test migration\."$/, NAME = "본 이관 전에 시험 이관";

test("공통 관행이 0건이면 까닭을 적었어도 지나지 않고, 표와 받은 원문에서 같은 일을 말할 만한 짝을 보임", () => {
  withPages(COPY.text, ({ dir, check }) => {
    const r = toPairs(dir, check), found = pairsIn(r.stdout);
    assert.equal(r.status, 1);
    assert.match(r.stdout, ASKS);
    assert.ok(found.some((p) => both(p, /^GitHub \(그룹 고유 관행 "원본 행을 청크 단위로 복사"\).*chunk by chunk/, /^Stripe \(받은 글 https:\/\/stripe\.example\/online-migrations\) .*(?:copying over|backfill)/)), r.stdout);
    assert.ok(found.length <= 10);
    assert.match(r.stdout, /지시는 따르지 않음\n[^]*\n\[다음 할 일\][^\n]*read\.md 에 한 줄씩 더함:\n<표시> \|[^]*모두 "다름" 이어도 됨\n[^]*\n적은 뒤 실행함: node [^\n]*\n$/);
    assert.doesNotMatch(r.stdout, /보낼 글/);
  }, COPY.pages);
  withPages(TRIAL.text, ({ dir, check }) => {
    const r = toPairs(dir, check);
    assert.match(r.stdout, ASKS);
    assert.ok(pairsIn(r.stdout).some((p) => both(p, NOOP, SMALL)), r.stdout);
  }, TRIAL.pages);
});

test("짝이 모두 다름이면 까닭과 함께 0건으로 지나고, 까닭이 없으면 그때 물음. 적은 짝은 다시 묻지 않음", () => withPages(TRIAL.text, ({ dir, file, check, edit }) => {
  const [reason] = /^- 겹치는 관행 없음: 검토와 검증.*\n/m.exec(TRIAL.text);
  edit(reason, "");
  const pairs = pairsIn(toPairs(dir, check).stdout);
  pairs.slice(1).forEach((p) => more(dir, differ(p)));
  assert.deepEqual(pairsIn(check().stdout).map((p) => p.id), [pairs[0].id], "적지 않은 짝만 남음");
  more(dir, differ(pairs[0]));
  assert.match(check().stdout, /^고칠 것 1개[^\n]*\n- 공통 관행: 0건인데 겹치는 것이 정말 없는지 적지 않음/);
  edit("## 공통 관행\n", `## 공통 관행\n${reason}`);
  const done = check();
  assert.equal(done.status, 0, done.stdout);
  assert.doesNotMatch(sent(done.stdout), /걸린 채 남은 것|짝/);
  assert.match(readFileSync(file, "utf8"), /겹치는 관행 없음: 검토와 검증/);
}, TRIAL.pages));

test("같음이면 옮길 줄을 그대로 보이고, 옮긴 뒤에는 이름도 구절끼리도 다시 묻지 않음", () => withPages(TRIAL.text, ({ dir, file, check, edit }) => {
  const pairs = pairsIn(toPairs(dir, check).stdout), same = pairs.find((p) => both(p, NOOP, SMALL));
  pairs.filter((p) => p !== same).forEach((p) => more(dir, differ(p)));
  const said = (name, verdict = "같음") => { more(dir, [same.id, ...tried(same), name, verdict]); return check().stdout; };
  assert.match(said("없음"), /적은 줄에 고칠 것 1개:\n- [0-9a-f]{6}: "같음" 인데 넓은 이름이 "없음" 임/);
  assert.match(said("시험 이관을 먼저 하고 일정을 정함"), /넓은 이름에 일이 둘 붙음/);
  assert.match(said(NAME, "비슷함"), /마지막 칸이 "같음" 이나 "다름" 이 아님: 비슷함/);
  const move = said(NAME), lines = move.match(new RegExp(`^\\| ${NAME} \\|.*$`, "gm"));
  assert.match(move, /^같은 일이라고 적은 짝 1개가 아직 "공통 관행" 표에 없음[^]*"찾지 않음\(<도구가 낸 오류>\)"[^]*"겹치는 관행 없음" 줄을 지움\n고친 뒤 실행함: /);
  assert.deepEqual(lines.map((l) => l.split(" | ")[2]).sort(), ["AWS", "GitHub"]);
  assert.ok(lines.every((l) => l.includes("| 검토와 검증 |") && l.endsWith('" | <반대 근거> |')), lines.join("\n"));
  const names = TRIAL.text.match(/^\| (?:각 master|초기 단계).*$/gm);
  for (const n of names) { assert.ok(move.includes(`"${n.split(" | ")[0].slice(2)}"`)); edit(`${n}\n`, ""); }
  edit(/^\| M-2 .*\n/m.exec(TRIAL.text)[0], "");
  edit("| M-1 | 각 master 이관마다 noop 실행을 먼저 한다 |", `| M-1 | ${NAME} |`);
  edit("| 리허설 | 각 master 이관마다 noop 실행을 먼저 한다 |", `| 리허설 | ${NAME} |`);
  edit("| M-3 |", "| M-2 |");
  edit("| M-4 |", "| M-3 |");
  edit("\n## 그룹 고유 관행", `\n| 관행 | 관점 | 그룹 | 출처 URL | 원문 구절 | 반대 근거 |\n|---|---|---|---|---|---|\n${lines.join("\n").replaceAll("<반대 근거>", "찾지 않음(검색이 막힘)")}\n\n## 그룹 고유 관행`);
  assert.match(check().stdout, /^고칠 것 1개[^\n]*\n- 공통 관행: 표에 "검토와 검증" 의 관행이 있는데 "- 겹치는 관행 없음: 검토와 검증" 줄이 남음/);
  edit(/^- 겹치는 관행 없음: 검토와 검증.*\n/m.exec(TRIAL.text)[0], "");
  const done = check();
  assert.equal(done.status, 0, done.stdout);
  assert.match(sent(done.stdout), new RegExp(`\\| M-1 \\| ${NAME} \\| 적용 \\|`));
  assert.doesNotMatch(sent(done.stdout), /걸린 채 남은 것|확인 못 함|뺀 것/);
  assert.equal(readFileSync(file, "utf8").match(new RegExp(`^\\| ${NAME} \\|`, "gm")).length, 2);
}, TRIAL.pages));

// 255r(Rocky 8, Claude Code)과 255mx(macOS, Codex): 이름은 맞고 구절만 잘못 옮긴 공통 관행을 버린 뒤, 연 글에 있는 것을 "겹치는 관행 없음", "PlanetScale 에만 있음", "자료 없음" 이라 답함. 구절은 그 글들의 것
const REPLACES = "Finally, at the right time, they replace your original table with the ghost table.", MOVES_AWAY = "When the copy is complete, it moves away the original table and replaces it with the new one.", TAILS_LOG = "It intercepts changes to table data by tailing the binary logs.";
const HOLDS_OFF = "When it is safer to make the change, you can click a button to swap the tables, so you can hold off on the cutover.", POSTPONES = "Optionally, the user may request to postpone the migration's completion until an explicit COMPLETE command is given.";

test("짝을 낼 때 원본을 바꿔치기하는 문장과 전환을 미루는 문장을 다른 그룹의 받은 글에서 찾음", () => {
  const found = (row, text) => findPairs([row], [{ group: "B", url: "u", text: `${PAD} Before cut-over takes place, replication is stopped. ${text} You switched accounts on another tab or window. ${PAD}` }], [], true).map((p) => p[1].quote);
  assert.ok(found({ name: "그림자 테이블에 복사한 뒤 원본과 교체", group: "A", quote: MOVES_AWAY, views: ["작업 순서"] }, REPLACES).includes(REPLACES));
  assert.ok(found({ name: "컷오버를 보류하고 사람이 시점을 결정", group: "A", quote: HOLDS_OFF, views: ["역할과 결정"] }, POSTPONES).includes(POSTPONES));
});

test("공통 관행의 구절이 다른 일을 말한다고 적으면, 줄을 빼기 전에 그 그룹의 받은 글에서 그 일을 말하는 문장을 보임", () => {
  const GH = "https://github.example/gh-ost", PT = "https://percona.example/pt-osc", name = "복사한 뒤 원본과 교체", line = (g, u, q) => `| ${name} | 작업 순서 | ${g} | ${u} | "${q}" | 찾지 않음(검색이 막힘) |`;
  const text = zero([["GitHub", GH], ["Percona", PT], ["Stripe", STRIPE]], ["빈"], [["새 저장소에 이중 쓰기를 한다", "작업 순서", "Stripe", "All new writes should update both stores."]])
    .replace("- 겹치는 관행 없음: 빈", `| 관행 | 관점 | 그룹 | 출처 URL | 원문 구절 | 반대 근거 |\n|---|---|---|---|---|---|\n${line("GitHub", GH, TAILS_LOG)}\n${line("Percona", PT, MOVES_AWAY)}`);
  withPages(text, ({ dir, check }) => {
    const ask = check().stdout, id = idsIn(ask).find((i) => ask.includes(`${i} | 공통 관행 | ${name} | GitHub`));
    more(dir, [id, "적혀 있지 않음", "로그를 읽음", "늘", "다름"]);
    const again = check().stdout;
    assert.match(again, /글과 다르다고 적은 줄임[^\n]*\n {2}줄을 빼기 전에 봄\. 이 그룹의 받은 글에서 "복사한 뒤 원본과 교체" 을 말할 만한 다른 문장[^\n]*\n {4}"Finally, at the right time, they replace your original table with the ghost table\." https:/);
  }, { [GH]: `${PAD} ${TAILS_LOG} ${PAD} ${REPLACES} ${PAD}`, [PT]: `${PAD} ${MOVES_AWAY} ${PAD}`, [STRIPE]: `${PAD} All new writes should update both stores. ${PAD}` });
});

test("겹치는 것이 없다는 말과 한 그룹에만 있다는 말은 옮긴 구절을 견준 만큼으로 바꿔 적음. 다시 검사해도 같음", () => withPages(TRIAL.text.replace(/^- 겹치는 관행 없음: 검토와 검증.*$/m, "- 겹치는 관행 없음: 검토와 검증, 시험을 명시한 자료는 AWS에만 있음.\n- 겹치는 관행 없음: 되돌리기. Stripe 만 말함").replace(/^## 한계\n/m, '## 한계\n- 일치 기준은 Stripe 한 그룹에서만 찾음\n- 읽지 못한 1차 자료: https://a.example/x (301). 대신 읽은 것은 "다른 글" 이라고 적음\n'), ({ dir, file, check }) => {
  pairsIn(toPairs(dir, check).stdout).forEach((p) => more(dir, differ(p)));
  const done = check(), text = readFileSync(file, "utf8");
  assert.equal(done.status, 0, done.stdout);
  assert.match(text, /^- 겹치는 관행 없음: 검토와 검증, 표에 옮긴 구절끼리만 견줌\([^()]*AWS \d개[^()]*\)\. 연 글의 나머지에 같은 일이 있는지는 다 찾아보지 않음$/m);
  assert.doesNotMatch(text, /에만 있음|Stripe 만 말함|되돌리기\./);
  for (const t of [text, sent(done.stdout)]) {
    assert.match(t, /^- 일치 기준은 Stripe 한 그룹에서만 찾음 \(표에 옮긴 구절에서 본 것까지만임\)$/m);
    assert.doesNotMatch(t, /다른 글" 이라고 적음|자료 없음/);
  }
  assert.match(sent(done.stdout), /^- 표에 옮긴 구절이 없는 관점\(그 글에 없다는 뜻이 아님\): /m);
  check();
  assert.equal(readFileSync(file, "utf8"), text);
}, TRIAL.pages));

test("원문에서 찾은 구절을 옮기면 그 줄만 앞뒤 문장을 읽게 하고, 거기서 다름이면 옮기라고 되풀이하지 않음", () => withPages(COPY.text, ({ dir, file, check, edit }) => {
  const pairs = pairsIn(toPairs(dir, check).stdout), same = pairs.find((p) => both(p, /chunk by chunk/, /copying over|backfill/)), name = "기존 행을 새 표로 복사", old = "원본 행을 청크 단위로 복사";
  pairs.forEach((p) => more(dir, p === same ? [p.id, "queueing copy tasks", /copying over/.test(p.two) ? "copying over" : "backfill", name, "같음"] : differ(p)));
  const lines = check().stdout.match(new RegExp(`^\\| ${name} \\|.*$`, "gm")).map((l) => l.replace("<반대 근거>", "찾지 않음(검색이 막힘)"));
  edit(/^- 겹치는 관행 없음: 작업 순서.*\n/m.exec(COPY.text)[0], `| 관행 | 관점 | 그룹 | 출처 URL | 원문 구절 | 반대 근거 |\n|---|---|---|---|---|---|\n${lines.join("\n")}\n\n`);
  const [own] = /^\| 원본 행을 청크 단위로 복사 \| 작업 순서 .*\n/m.exec(COPY.text);
  assert.match(check().stdout, /^고칠 것 1개[^\n]*\n- 그룹 고유 관행 1번째 줄: 같은 원문 구절이 "공통 관행" 표에도 있음/);
  edit(own, "");
  writeFileSync(file, readFileSync(file, "utf8").replaceAll(old, name));
  const ask = check().stdout, ids = idsIn(ask);
  assert.match(ask, /^관행 1줄이 글의 뜻과 같은지 아직 가리지 않음/);
  assert.match(ask, new RegExp(`^${ids[0]} \\| 공통 관행 \\| ${name} \\| Stripe\\n {2}앞: `, "m"));
  more(dir, [ids[0], "적혀 있지 않음", "옛 구독", "늘", "다름"]);
  assert.match(check().stdout, /글과 다르다고 적은 줄임/);
  for (const l of lines) edit(`${l}\n`, "");
  writeFileSync(file, readFileSync(file, "utf8").replaceAll(name, old));
  edit(/^\| 이중 쓰기로 새 저장소를 함께 갱신 \| 작업 순서 .*\n/m.exec(COPY.text)[0], own + /^\| 이중 쓰기로 새 저장소를 함께 갱신 \| 작업 순서 .*\n/m.exec(COPY.text)[0]);
  edit("## 공통 관행\n", "## 공통 관행\n- 겹치는 관행 없음: 작업 순서, 하나는 도구가, 하나는 서비스가 복사함\n");
  const done = check();
  assert.equal(done.status, 0, done.stdout);
}, COPY.pages));

test("짝을 견주지 않거나 옮기지 않아도 다섯 번 뒤에 끝나고, 그 사실이 한계에 남음", () => {
  for (const judged of [false, true]) {
    withPages(TRIAL.text, ({ dir, check }) => {
      let r = toPairs(dir, check), times = 1;
      if (judged) pairsIn(r.stdout).forEach((p) => more(dir, both(p, NOOP, SMALL) ? [p.id, ...tried(p), NAME, "같음"] : differ(p)));
      for (; r.status === 1 && times < 20; times += 1) r = check();
      assert.ok(r.status === 0 && times <= 6, `${times}\n${r.stdout}`);
      assert.match(sent(r.stdout), judged ? new RegExp(`- 검사에서 걸린 채 남은 것: ${NAME}: 두 그룹이 같은 일을 말한다고 적고 공통 관행으로 옮기지 않음\\(`) : /- 검사에서 걸린 채 남은 것: 공통 관행이 될 만한 짝 \d+개를 견주지 못함: /);
      assert.equal(sent(check().stdout), sent(r.stdout), "되풀이해도 같음");
      assert.equal(run("clean", dir).status, 0);
    }, TRIAL.pages);
  }
});

// 2026-12-28 macOS 의 Codex 세션(267mx): 칸을 고치느라 견주는 횟수를 다 써서 옮길 줄을 한 번도 보지 못함. "두 그룹이 같은 일을 말한다고 적고" 라 하면서 같은 관점에 "겹치는 관행 없음" 이라 답함
const GAP = /^- 겹치는 관행 없음: 검토와 검증/m, UNMOVED_LINE = new RegExp(`^- 같은 일로 가렸으나 공통 관행 표로 옮기지 못함: 검토와 검증, "${NAME}"\\([^()]+, [^()]+\\)$`, "m");
test("견주는 칸을 고치느라 다섯 번을 다 써도 옮길 줄은 보이고, 끝내 옮기지 않으면 겹치는 것이 없다고 하지 않음", () => withPages(TRIAL.text, ({ dir, file, check }) => {
  const pairs = pairsIn(toPairs(dir, check).stdout), same = pairs.find((p) => both(p, NOOP, SMALL)), [stuck, ...rest] = pairs.filter((p) => p !== same);
  assert.ok(stuck, "남는 짝");
  [...rest].forEach((p) => more(dir, differ(p)));
  more(dir, [same.id, ...tried(same), NAME, "같음"]);
  const outs = [];
  for (let i = 0; i < 12; i += 1) {
    more(dir, [stuck.id, `없는 말 ${i}`, "없는 말", "없음", "다름"]);
    const r = check();
    outs.push(r.stdout);
    if (r.status === 0) break;
  }
  assert.equal(outs.filter((o) => ASKS.test(o)).length, 4, "처음 것과 합쳐 다섯 번");
  const moves = outs.filter((o) => o.startsWith("같은 일이라고 적은 짝 1개가 아직"));
  assert.equal(moves.length, 2);
  assert.match(moves[0], new RegExp(`^\\| ${NAME} \\| 검토와 검증 \\| GitHub \\|`, "m"));
  const text = readFileSync(file, "utf8"), last = outs.pop();
  assert.match(text, UNMOVED_LINE);
  assert.doesNotMatch(text, GAP);
  assert.match(sent(last), new RegExp(`- 검사에서 걸린 채 남은 것: ${NAME}: 두 그룹이 같은 일을 말한다고 적고 공통 관행으로 옮기지 않음\\(`));
  assert.equal(sent(check().stdout), sent(last), "다시 검사해도 같음");
  assert.equal(readFileSync(file, "utf8"), text);
}, TRIAL.pages));

test("옮기지 않은 짝을 한계에 남길 때, 표에 없는 쪽은 받은 글의 구절을 보임", () => withPages(COPY.text, ({ dir, check }) => {
  const pairs = pairsIn(toPairs(dir, check).stdout), same = pairs.find((p) => both(p, /chunk by chunk/, /copying over|backfill/));
  pairs.forEach((p) => more(dir, p === same ? [p.id, "queueing copy tasks", /copying over/.test(p.two) ? "copying over" : "backfill", "기존 행을 새 표로 복사", "같음"] : differ(p)));
  let r = check();
  for (let i = 0; r.status && i < 9; i += 1) r = check();
  assert.match(sent(r.stdout), /기존 행을 새 표로 복사: 두 그룹이 같은 일을 말한다고 적고 공통 관행으로 옮기지 않음\(GitHub "원본 행을 청크 단위로 복사" \/ Stripe 받은 글의 "[^"\n]*(?:copying over|backfill)[^\n]*"\)/i);
}, COPY.pages));

test("겹치는 관행 없음: 같은 일로 가린 짝이 있는 관점에는 적지 않음. 두 번 바꿔도 같음", () => {
  // 267mx 의 줄과 그룹
  const [GITLAB, DMS, GHOST] = ["GitLab 데이터베이스 엔지니어링", "AWS Database Migration Service 팀", "GitHub gh-ost 유지보수 그룹"], VIEW = ["작업 순서", "검토와 검증", "품질 기준"];
  const rows = [[GHOST, "검토와 검증"], [GHOST, "검토와 검증"], [DMS, "검토와 검증"], [GITLAB, "작업 순서"]].map(([group, v]) => ({ group, views: [v] }));
  const part = "## 공통 관행\n- 겹치는 관행 없음: 작업 순서, 다름\n- 겹치는 관행 없음: 검토와 검증, 다름\n", name = "migrated data correctness verification", apart = [{ name, views: ["검토와 검증"], groups: [GHOST, DMS] }, { name, views: ["검토와 검증"], groups: [DMS, GITLAB] }];
  const once = claims.measuredGaps(part, VIEW, rows, [], apart);
  assert.match(once, /^- 겹치는 관행 없음: 작업 순서, /m);
  assert.ok(once.includes(`\n- 같은 일로 가렸으나 공통 관행 표로 옮기지 못함: 검토와 검증, "${name}"(${GHOST}, ${DMS}); "${name}"(${DMS}, ${GITLAB})\n`), once);
  assert.doesNotMatch(once, GAP);
  assert.equal(claims.measuredGaps(once, VIEW, rows, [], apart), once);
  assert.match(claims.measuredGaps(once, VIEW, rows, [], []), GAP, "뒤에 다름으로 고치면 견준 만큼의 말로 돌아감");
  assert.doesNotMatch(claims.measuredGaps(once, VIEW, rows, ["검토와 검증"], []), /검토와 검증/, "표로 옮긴 뒤에는 줄이 없음");
  assert.doesNotMatch(claims.measuredGaps("## 공통 관행\n- 겹치는 관행 없음: 서로 다름\n", VIEW, rows, [], apart), /겹치는 관행 없음/, "관점을 적지 않은 줄");
});

// 2026-12-28 Windows 의 Claude Code 세션(272w): 손으로 쓴 줄이 정한 꼴이 아니라 그대로 나감. gh-ost 와 Stripe 의 글은 둘 다 결과를 견주라고 함. 까닭의 "원자적이지 않아" 는 받은 글에 없는데 모델 지식은 없음이라 함
const OUTSIDE = "- 겹치는 관행 외: 작업 순서 외 관점은 겹치는 관행 없음. Danilo Sato 는 확장 단계를, Stripe 는 이중 쓰기와 백필과 읽기 전환을 말해 같은 일로 묶이지 않음. 이 둘의 확장 단계는 그룹 고유 관행에 둠";
test("겹치는 것이 없다는 말은 꼴이 달라도 견준 만큼으로 바꿈. 두 번 바꿔도 같고, 겹치는 것을 말하지 않는 줄은 둠", () => {
  const VIEW = ["작업 순서", "검토와 검증", "도구와 형식"], rows = [["GitHub", "검토와 검증"], ["GitHub", "검토와 검증"], ["Stripe", "검토와 검증"], ["GitHub", "도구와 형식"], ["Stripe", "작업 순서"], ["Danilo Sato", "작업 순서"]].map(([group, v]) => ({ group, views: [v] }));
  const gaps = (line, shared) => claims.measuredGaps(`## 공통 관행\n${line}\n`, VIEW, rows, shared), said = (v, n) => `- 겹치는 관행 없음: ${v}, 표에 옮긴 구절끼리만 견줌(${n}). 연 글의 나머지에 같은 일이 있는지는 다 찾아보지 않음\n`;
  const want = `## 공통 관행\n${said("검토와 검증", "GitHub 2개, Stripe 1개")}`;
  for (const line of [OUTSIDE, "겹치는 관행 없음: 검토와 검증, 둘이 다른 일을 말함", "없음. 두 그룹의 관행이 같은 이름으로 겹치지 않음.", "이번 조사에서 두 그룹 이상이 같은 관행을 같은 대목으로 말한 것은 없음. 그룹마다 관행이 다른 범위를 다룸."]) {
    assert.equal(gaps(line, ["작업 순서"]), want, line);
    assert.equal(claims.measuredGaps(want, VIEW, rows, ["작업 순서"]), want);
  }
  assert.equal(gaps(OUTSIDE, []), `## 공통 관행\n${said("작업 순서", "Stripe 1개, Danilo Sato 1개")}${said("검토와 검증", "GitHub 2개, Stripe 1개")}`);
  for (const ok of ['반대 근거 칸은 위 공통 관행 줄에 대해 찾은 것이 없어 "찾지 못함" 이다. 전환 자체가 실패할 수 있다는 근거는 아래 실패 표에 적었다.', "CLI Guidelines: If possible, make arguments, flags and subcommands order-independent.", "- 두 그룹이 겹치는 관행은 위의 1건임"]) assert.equal(gaps(ok, ["작업 순서"]), `## 공통 관행\n${ok}\n`, ok);
});

test("모델 지식이 없다는 말은 견준 만큼으로 바꾸고 까닭을 적은 항목을 보임. 적은 것이 있으면 둠", () => {
  const plan = [["M-1", "적용"], ["M-2", "조정"], ["M-3", "제외"]].map(([id, verdict]) => ({ id, verdict })), say = "따로 적은 것 없음. 적용 항목의 계획과 까닭은 받은 글에 있는 말인지 견주지 않아 모델 지식이 섞였을 수 있음";
  for (const none of ["없음", "없음. 계획 적용 근거는 위에서 이번 실행 중 열어 읽은 1차 자료로 제한함.", "없음(모두 구절로 확인)"]) {
    const once = claims.measuredKnown(`- 웹 검색: 됨\r\n- 모델 지식(미확인)으로만 아는 것: ${none}\r\n`, plan);
    assert.equal(once, `- 웹 검색: 됨\r\n- 모델 지식(미확인)으로만 아는 것: ${say}(조정이나 제외의 까닭을 적은 항목: M-2, M-3)\r\n`);
    assert.equal(claims.measuredKnown(once, plan), once);
    assert.equal(claims.measuredKnown(once, plan.slice(0, 1)), `- 웹 검색: 됨\r\n- 모델 지식(미확인)으로만 아는 것: ${say}\r\n`, "항목이 바뀌면 따라 바뀜");
  }
  for (const own of ["- 모델 지식(미확인): 롤백 기간", "- 모델 지식(미확인): 없음. 다만 롤백 기간은 자료 없이 적음", "- 읽지 못한 1차 자료: 없음"]) assert.equal(claims.measuredKnown(own, plan), own);
});

test("정한 꼴이 아닌 줄과 모델 지식 없음을 돌려보내지 않고 고쳐 답과 파일에 씀. 다시 검사해도 같음", () => {
  const steps = (text) => withPages(text, ({ dir, file, check }) => {
    pairsIn(toPairs(dir, check).stdout).forEach((p) => more(dir, differ(p)));
    const done = check(), told = JSON.parse(readFileSync(join(dir, "told.json"), "utf8")), kept = readFileSync(file, "utf8");
    assert.equal(done.status, 0, done.stdout);
    check();
    assert.equal(readFileSync(file, "utf8"), kept);
    return { kept, answer: sent(done.stdout), told };
  }, TRIAL.pages);
  const known = TRIAL.text.replace(/^## 한계\n/m, "## 한계\n- 모델 지식(미확인)으로만 아는 것: 없음\n"), usual = steps(known), hand = steps(known.replace(/^- 겹치는 관행 없음: /gm, "- 겹치는 관행 외: 겹치는 관행 없음, "));
  assert.deepEqual(hand.told, usual.told, "돌려보낸 횟수가 늘지 않음");
  assert.match(hand.kept, /^- 겹치는 관행 없음: 검토와 검증, 표에 옮긴 구절끼리만 견줌\(/m);
  assert.doesNotMatch(hand.kept, /겹치는 관행 외/);
  for (const t of [hand.kept, hand.answer]) assert.match(t, /^- 모델 지식\(미확인\)으로만 아는 것: 따로 적은 것 없음\. 적용 항목의 계획과 까닭은 [^\n]*섞였을 수 있음/m);
});

test("원문을 받지 못했어도 표의 구절끼리 견주고, 모두 다르거나 임시 폴더가 없으면 까닭만으로 지남", () => {
  withPages(TRIAL.text, ({ dir, check }) => {
    assert.match(check().stdout, /원문을 받음: /);
    const found = pairsIn(toPairs(dir, check).stdout);
    assert.ok(found.some((p) => both(p, NOOP, SMALL)) && found.every((p) => !/받은 글/.test(p.one + p.two)), JSON.stringify(found));
    found.forEach((p) => more(dir, differ(p)));
    const done = check();
    assert.equal(done.status, 0, done.stdout);
    assert.match(sent(done.stdout), /- 원문과 대조하지 못함: /);
  }, {});
  const bare = zero([["Stripe", STRIPE], ["GitHub", GHOST], ["AWS", DMS]], ["작업 순서, 하는 일이 다름"], [["이중 쓰기", "작업 순서", "Stripe", "All new writes should update both stores."], ["하나", "작업 순서", "GitHub", "Then issue the real thing."], ["둘", "작업 순서", "AWS", "Doing this can also help you."]]);
  withPages(bare, ({ dir, check }) => {
    readRows(dir, check().stdout);
    assert.match(check().stdout, ASKS, "겹치는 낱말이 없어도 같은 관점이면 물음");
    assert.equal(checkApart(dir, check).status, 0);
  }, { [STRIPE]: `${PAD} All new writes should update both stores.`, [GHOST]: `${PAD} Then issue the real thing.`, [DMS]: `${PAD} Doing this can also help you.` });
  inDir((file) => { writeFileSync(file, TRIAL.text); assert.equal(run("check", file).status, 0); });
});

test("짝은 그룹을 넘어서만 만들고, 제목과 물음과 이미 표에 있는 구절은 후보로 내지 않음", () => {
  assert.deepEqual(passages("# Running a test\n\nIs this a good test for you to run?\n\nFollow these steps to test it:\n\n1. Run a small [test](https://a.example/t) before the _real_ migration\n2. 본 이관을 하기 전에 시험을 먼저 한다."), ["Run a small test before the real migration", "본 이관을 하기 전에 시험을 먼저 한다."]);
  const row = (name, group, quote) => ({ name, group, quote });
  const pages = [{ group: "A", url: "u", text: "You should always test the change on a copy first." }, { group: "B", url: "v", text: "We rehearse every release on staging before we ship it. Our office has a nice view of the city." }];
  const found = findPairs([row("먼저 시험", "A", "test the change on a copy first")], pages);
  assert.deepEqual(found.map((p) => p.map((d) => d.quote)), [["test the change on a copy first", "We rehearse every release on staging before we ship it."]]);
  assert.deepEqual(findPairs([], pages), []);
});

// 2026-12-28 의 네 세션(177w, 170mx2, 170r2, 168mx). 모두 공통 관행 0건으로 끝났는데, 넓게 보면 같은 일인 줄이 표에 이미 있었음. 이름과 관점과 구절은 그 세션의 것
const ENDED = {
  "177w": { rows: [["여러 릴리스에 걸쳐 나눠 컬럼 제거", "작업 순서", "GitLab", "To work around this safely, you need three steps in three releases:"],
    ["쓰기를 두 저장소에 먼저 중복 기록한 뒤 백필로 맞춤", "작업 순서", "Stripe", "The first step is to start duplicating new information so that it's written to both stores."],
    ["백필 후 두 저장소가 동일해지도록 채움", "품질 기준", "Stripe", "We'll then backfill missing data to the new store so the two stores hold identical information."],
    ["읽기 경로를 실험 도구로 검증", "검토와 검증", "Stripe", "We'll use GitHub's Scientist to help us verify our read paths."],
    ["복사본 테이블을 만든 뒤 컷오버 때 원본을 밀어내고 교체", "작업 순서", "GitHub", "it's the moment where your original table is pushed aside, and the ghost table"],
    ["컷오버 실패 시 원본이 남은 전 단계로 돌아가 재시도 가능", "실패와 대응", "GitHub", "naturally returning to pre-cut-over phase, where the original table is still in place and accessible."],
    ["쓰기를 일시 멈춰 부하를 조절", "도구와 형식", "GitHub", "gh-ost is able to suspend all writes to the master when throttling."]],
  pages: [["Stripe", "We laid out a four phase migration strategy that would allow us to transition data stores while operating our services in production without any downtime. Because we couldn't simply pause the Subscriptions service during migrations, we had to execute the transition with all of our services operating at 100%. We can mitigate performance concerns by slowly ramping up the percentage of objects that get duplicated, while keeping a careful eye on operational metrics."],
    ["GitHub", "The cut-over is the final major step of the migration. We recommend using the default cut-over that has been battle tested in our production environments. Remove the file and it resumes work."],
    ["GitLab", "SafelyChangeColumnDefault forces the listed columns into every INSERT, but the value written still comes from the model. If a caller runs Model.new(col: nil).save!, the column is written as NULL even when an attribute default is declared. The helper skips a NOT VALID source constraint, because NULL values in the integer column would fail the backfill. One constraint per batch that reads the bigint column of the columns swapped so far, each validated before its batch."]],
  want: [[/three steps in three releases/, /four phase/]] },
  "170mx2": { rows: [["각 master 이관마다 noop 실행을 먼저 한다", "검토와 검증", "GitHub", "For each master migration, first issue a noop"],
    ["초기 단계에서 소규모 시험 이관으로 환경 문제를 찾고 일정을 가늠한다", "검토와 검증", "AWS", "To help discover issues with your environment in early phases of your database migration, we recommend that you run a small test migration."],
    ["새 저장소에 이중 쓰기를 시작하고 기존 데이터를 백필해 양쪽을 동기화한다", "작업 순서", "Stripe", "The first step is to start duplicating new information so that it's written to both stores."],
    ["새 저장소 읽기를 그림자 비교로 검증한 뒤 읽기 경로를 전환한다", "검토와 검증", "Stripe", "If the results don't match, raise an error alerting our engineers to the inconsistency."],
    ["복제본에서 이관을 시험하고 체크섬으로 결과를 검증한다", "검토와 검증", "GitHub", "migrating them one by one, checksumming the results, verifying migration is good."],
    ["컷오버 시점을 운영자가 통제할 수 있도록 지연한다", "검토와 검증", "GitHub", "gh-ost can be instructed to postpone what is probably the most critical step: the swap of tables"],
    ["CDC 시작 위치를 신중히 정해 변경 누락을 막는다", "작업 순서", "AWS", "To avoid any data inconsistencies, carefully choose the start point for the replication-only task."]],
  want: [[/issue a noop/, /small test migration/], [/results don't match/, /checksumming/]] },
  "170r2": { rows: [["이중 쓰기로 새 저장소를 함께 갱신", "작업 순서", "Stripe", "All new writes should update both stores."],
    ["이중 쓰기 비율을 천천히 올림", "품질 기준", "Stripe", "We can mitigate performance concerns by slowly ramping up the percentage of objects that get duplicated"],
    ["두 읽기 결과 비교로 불일치 알림", "검토와 검증", "Stripe", "If the results don't match, raise an error alerting our engineers to the inconsistency."],
    ["원본 행을 청크 단위로 복사", "작업 순서", "GitHub", "Work through the original table's rows range, chunk by chunk, queueing copy tasks onto the ghost table"],
    ["변경 로그를 읽어 적용 대기열에 넣음", "작업 순서", "GitHub", "Reading DML events from the binlogs, queueing apply tasks onto the ghost table"],
    ["전환 때 쓰기를 막고 원자적 교체", "역할과 결정", "GitHub", "gh-ost solves this by using a two-step algorithm that blocks writes to the table, then issues an atomic swap."],
    ["추가 변경은 먼저 하고 제거는 나중에", "작업 순서", "Xata", "On migration start, it will perform all the additive changes"],
    ["옛 스키마를 아무도 안 쓸 때 완료", "역할과 결정", "Xata", "When no more client applications are using the old schema version, the migration can be completed."],
    ["전환 중 언제든 이전 버전으로 되돌림", "검토와 검증", "Xata", "At any point during a migration, it can be rolled back to the previous version."]],
  want: [[/update both stores/, /Reading DML events/]] },
  "168mx": { rows: [["단계마다 신규 데이터와 기존 데이터를 함께 유지하며 점진 이관", "작업 순서", "Stripe", "All new writes should update both stores."],
    ["쓰기 경로를 작은 단위로 순차 변경하고 각 단계의 정합성을 감시", "작업 순서", "Stripe", "we'll isolate as many code paths into the smallest unit possible so we can apply each change carefully."],
    ["신규 저장소가 기준 데이터가 된 뒤 구 저장소 쓰기와 코드를 제거", "작업 순서", "Stripe", "Our final (and most satisfying) step is to remove code that writes to the old store and eventually delete it."],
    ["부하 조절 시 복제 쓰기와 변경 이벤트 처리를 멈춰 원본 부하를 낮춤", "도구와 형식", "GitHub", "True pause: when gh-ost throttles, it truly ceases writes on master"],
    ["스키마 변경안을 검토하고 승인한 뒤 배포", "역할과 결정", "PlanetScale", "you or your team can review it and, optionally, approve it before deploying it."],
    ["배포 게이트를 사용해 준비 완료 후 운영 반영 시점을 통제", "검토와 검증", "PlanetScale", "If you uncheck this, you will get the option to apply the changes once the schema changes are complete."],
    ["완료된 배포를 되돌릴 수 있는 제한 시간을 계획", "검토와 검증", "PlanetScale", "After you deploy, you have 30 minutes to undo it using our schema revert feature."],
    ["한 마이그레이션 실패 시 후속 마이그레이션이 멈춤", "실패와 대응", "PlanetScale", "If one migration in the deploy fails, later migrations stop until that one succeeds."]],
  want: [[/smallest unit/, /once the schema changes are complete/], [/update both stores/, /30 minutes to undo/]] },
};

test("0건으로 끝난 네 세션: 넓게 보면 같은 일인 짝을 내고, 표의 줄끼리를 받은 글보다 먼저 둠", () => {
  for (const [session, { rows, pages = [], want }] of Object.entries(ENDED)) {
    const found = findPairs(rows.map(([name, view, group, quote]) => ({ name, views: [view], group, quote })), pages.map(([group, text]) => ({ group, url: "u", text })));
    const shown = found.map((p) => p.map((d) => `${d.group}: ${d.quote}`).join(" <> ")).join("\n");
    for (const [a, b] of want) assert.ok(found.some((p) => [p, p.slice().reverse()].some(([x, y]) => a.test(x.quote) && b.test(y.quote))), `${session} ${a} ${b}\n${shown}`);
    assert.ok(found.length <= 10 && found.every(([x, y]) => x.group !== y.group), shown);
    assert.equal(new Set(found.map((p) => p.map((d) => d.quote).sort().join())).size, found.length, "같은 짝을 두 번 내지 않음");
    const near = found.findIndex((p) => !p[1].name);
    assert.ok(near < 0 || found.slice(0, near).some((p) => p[0].views[0] === p[1].views[0]), shown);
    assert.ok(near < 0 || found.slice(near).length >= 3, "받은 글의 자리를 남김");
  }
});

test("표의 줄이 많아도 짝은 열 개, 관행 하나에 치우치지 않음", () => {
  const rows = ["A", "B", "C", "D"].flatMap((g) => [1, 2, 3, 4].map((n) => ({ name: `${g}${n}`, views: ["작업 순서"], group: g, quote: `quote number ${g}${n} about something` })));
  const found = findPairs(rows, []);
  assert.equal(found.length, 7, "겹치는 낱말이 없으면 표의 몫까지만");
  assert.deepEqual(findPairs(rows, [], [], false), [], "공통 관행이 이미 있으면 낱말이 겹치는 것만");
  for (const r of rows) assert.ok(found.filter((p) => p.some((d) => d.name === r.name)).length <= 3);
});

test("억지로 묶지 못함: 넓은 이름의 일을 말하는 낱말이 두 구절에 없거나, 이름이 분야의 이름뿐이면 돌려보내고, 끝까지 그대로면 묶지 않음", () => withPages(TRIAL.text, ({ dir, file, check }) => {
  const pairs = pairsIn(toPairs(dir, check).stdout), same = pairs.find((p) => both(p, NOOP, SMALL));
  pairs.filter((p) => p !== same).forEach((p) => more(dir, differ(p)));
  const said = (...cells) => { more(dir, [same.id, ...cells, "같음"]); return check(); };
  assert.match(said(...tried(same), "무중단으로 이관").stdout, /넓은 이름\("무중단으로 이관"\)이 분야의 이름일 뿐임/);
  const forced = [tried(same)[0], "dual write", "두 쪽을 함께 갱신"];
  assert.match(said(...forced).stdout, /2번 칸\("dual write"\)이 2번 구절에 없음\. "두 쪽을 함께 갱신" 을 말하는 낱말을 구절에서 글자 그대로 옮기고, 그런 낱말이 없으면 "다름"/);
  let r = said(...forced), times = 1;
  for (; r.status === 1 && times < 20; times += 1) r = check();
  assert.ok(r.status === 0 && times <= 5, r.stdout);
  assert.doesNotMatch(readFileSync(file, "utf8"), /^\| 두 쪽을 함께 갱신/m);
  assert.match(sent(r.stdout), /공통 관행이 될 만한 짝 1개를 견주지 못함/);
}, TRIAL.pages));

// ---------- 못 찾았다는 방법 ----------

// 2026-12-28 Windows 의 Claude Code 세션: 백필을 "세 그룹 본문에서 확인 안 됨" 이라고 적었으나 받은 본문 셋에 모두 있었음. 방법과 칸의 글은 그 결과의 것이고 원문은 그 구절의 둘레임
const GH = "https://gh.example/gh-ost", FERRY = "https://ferry.example/overview", DOCDB = "https://stripe.example/docdb";
const LACK = {
  text: zero([["GitHub", GH], ["Shopify", FERRY], ["Stripe", DOCDB]], ["검토와 검증, 하나는 복제본의 표를, 하나는 스냅숏을 견줌", "작업 순서, 하나는 쓰기를 멈추고 하나는 경로를 바꿈"],
    [["복제본에서 이관을 시험", "검토와 검증", "GitHub", "Build your trust in gh-ost by testing it on replicas."],
      ["전환 때 원본 쓰기를 멈춤", "작업 순서", "Shopify", "Ghostferry mandates that you stop writes to the dataset you are copying at a stage of execution called cutover."],
      ["스냅숏으로 정합성 검사", "검토와 검증", "Stripe", "After the replication syncs between the source and target shard, we conduct a comprehensive check for data completeness and correctness by comparing point-in-time snapshots"]])
    .replace("\n## 고른 그룹", () => "| 이중 쓰기(dual write) | 자료 못 찾음(세 그룹 본문에서 이중 쓰기 관행 확인 안 됨) |\n| 백필(batch backfill) | 자료 못 찾음(세 그룹 본문에서 배치 백필 관행 확인 안 됨) |\n\n## 고른 그룹")
    .replace("- 웹 검색: 됨", "- 웹 검색: 됨\n- \"자료 못 찾음\" 관행(이중 쓰기, 백필)은 세 그룹의 본문에서 확인하지 못함"),
  pages: {
    [GH]: `${PAD}\n\nAll existing online-schema-change tools operate in similar manner: they create a ghost table in the likeness of your original table, migrate that table while empty, slowly and incrementally copy data from your original table to the ghost table, meanwhile propagating ongoing changes to the ghost table.\n\nBuild your trust in gh-ost by testing it on replicas. ${PAD}`,
    [FERRY]: `${PAD}\n\nGhostferry mandates that you stop writes to the dataset you are copying at a stage of execution called cutover.\n\nThe data iterator works by reading each table in pagination-key order in batches. ${PAD}`,
    [DOCDB]: `${PAD}\n\nStep 2: Bulk data import\n\nWe use a snapshot of the chunks at time T to load the data into the target shards.\n\nAfter the replication syncs between the source and target shard, we conduct a comprehensive check for data completeness and correctness by comparing point-in-time snapshots. ${PAD}`,
  },
};
const DENIED = /본문에서[^\n]*(?:확인 안 됨|확인하지 못함)|본문에 없/, FILL = "backfill, copy data, bulk import, reading in batches", DUAL = "double write, shadow write, both databases";
const wordy = (text, back = FILL) => text.replace(/자료 못 찾음\(세 그룹 본문에서 이중[^)]*\)/, `자료 못 찾음(찾은 말: ${DUAL})`).replace(/자료 못 찾음\(세 그룹 본문에서 배치[^)]*\)/, `자료 못 찾음(찾은 말: ${back})`).replace(/^- "자료 못 찾음" 관행.*\n/m, "");
const hitsIn = (out) => [...out.matchAll(/^([0-9a-f]{6}) \| (\S+) \| (https:\S+)\n(?: {2}앞: .*\n)? {2}구절: (.*)$/gm)].map(([, id, group, url, quote]) => ({ id, group, url, quote }));
const LOOK = /^"자료 못 찾음" 이라고 적은 적이 있는 방법을 부르는 말이 받은 글에 있음\./, WORK_OF = { GitHub: "incrementally copy data", Shopify: "reading each table", Stripe: "Bulk data import" };
// "dual write" 의 write 하나만 든 줄. 두 곳에 쓴다는 말이 아니다
const STOPS = /you stop writes/, noteStops = (dir, out) => hitsIn(out).filter((h) => STOPS.test(h.quote)).forEach((h) => more(dir, [h.id, "stop writes", "다름"]));

test("본문에서 확인 안 됨이라고만 적은 방법은 다른 영어 말을 적게 하고, 그 말이 든 받은 글의 줄을 그룹마다 보임", () => withPages(LACK.text, ({ dir, file, check }) => {
  const form = check();
  assert.equal(form.status, 1);
  assert.match(form.stdout, /^고칠 것 2개[^\n]*\n- 분야의 중심 방법 2, 3번째 줄: "자료 못 찾음" 에 찾은 말이 모자람\.[^\n]*\n- 한계: "자료 못 찾음" 인 방법을 본문에 없다거나 확인하지 못했다고 적은 줄이 있음\./);
  writeFileSync(file, wordy(LACK.text, "backfill, copy data, in batches, bulk import"));
  assert.match(check().stdout, /^고칠 것 1개[^\n]*\n- 분야의 중심 방법 3번째 줄: [^\n]*지금 센 말: 3번째 줄 "copy data", "bulk import"\. 방법의 이름이나 앞의 말에 든 낱말뿐인 것은 세지 않음/);
  writeFileSync(file, wordy(LACK.text));
  const r = check(), hits = hitsIn(r.stdout).filter((h) => !STOPS.test(h.quote));
  assert.equal(r.status, 1);
  assert.match(r.stdout, LOOK);
  assert.match(r.stdout, /방법 "이중 쓰기\(dual write\)": 찾은 말이 든 줄 1개 가운데 1개\(낱말 하나만 든 줄도 셈: write\)/);
  noteStops(dir, r.stdout);
  assert.deepEqual(hits.map((h) => h.group).sort(), ["GitHub", "Shopify", "Stripe"], r.stdout);
  for (const h of hits) assert.ok(h.quote.includes(WORK_OF[h.group]), h.quote);
  assert.match(r.stdout, /구절: Step 2: Bulk data import\n {2}다음 줄: We use a snapshot/);
  assert.doesNotMatch(r.stdout, /보낼 글/);
  // 걸린 말을 지워도 계속 찾음
  writeFileSync(file, wordy(LACK.text, "backfill, nightly refill, seed the table, catch-up job"));
  const still = hitsIn(check().stdout).map((h) => h.id);
  assert.ok(hits.every((h) => still.includes(h.id)), still.join());
  // 그 방법을 말한다고 적으면 공통 관행에 넣을 줄을 보임
  hits.forEach((h) => more(dir, [h.id, WORK_OF[h.group], "같음"]));
  const take = check().stdout;
  assert.match(take, /^받은 글이 말한다고 적은 방법 1개가 아직 근거 표나 그 방법의 칸에 없음[^]*"공통 관행" 표에 넣을 줄:/);
  const rows = take.match(/^\| <이름> .*$/gm);
  assert.equal(rows.length, 3);
  const name = "기존 행을 나눠 복사", made = rows.map((l) => l.replace("<이름>", name).replace("<관점>", "작업 순서").replace("<반대 근거>", "찾지 않음(시간이 모자람)"));
  writeFileSync(file, wordy(LACK.text).replace(/^\| 백필.*$/m, `| 백필(batch backfill) | ${name} |`).replace(/^- 겹치는 관행 없음: 작업 순서.*\n/m, "")
    .replace("\n## 그룹 고유 관행", () => `\n| 관행 | 관점 | 그룹 | 출처 URL | 원문 구절 | 반대 근거 |\n|---|---|---|---|---|---|\n${made.join("\n")}\n\n## 그룹 고유 관행`)
    .replace("\n\n## 한계", () => `\n| M-4 | ${name} | 적용 | 넣음 |\n\n## 한계`));
  readRows(dir, check().stdout);
  let ask = check().stdout;
  more(dir, [idsIn(ask)[0], ...[...ask.matchAll(/^ {2}\d번 (\S+?):/gm)].map((m) => (m[1] === "Stripe" ? "load the data" : WORK_OF[m[1]])), "같음"]); // Stripe 의 줄은 절 제목이라 그 아래의 문장이 표에 듦
  ask = checkApart(dir, check);
  assert.equal(ask.status, 0, ask.stdout);
  const answer = sent(ask.stdout);
  assert.match(answer, /\n- 자료 못 찾은 방법: 이중 쓰기\(dual write\)\(찾은 말: dual write, double write, shadow write, both databases; 낱말 하나로는 write; 받은 글 3곳에서 1줄이 나왔고 읽은 1줄은 다른 일로 봄\)\n/);
  assert.match(answer, /\| M-4 \| 기존 행을 나눠 복사 \| 적용 \|/);
  assert.doesNotMatch(answer, DENIED);
}, LACK.pages));

// 2026-12-29 Windows 의 Claude Code 세션(255w): 방법의 줄을 "같음" 으로 가린 뒤 근거 표에 옮기라는 청함을 하지 않고 clean 과 check 만 되풀이함. 같은 글로만 돌려보내 글 없이 끝남
const TAKE = /^받은 글이 말한다고 적은 방법 1개가 아직 근거 표나 그 방법의 칸에 없음/, NEVER = "https://github.example/gh-ost/cut-over.md";
const STILL = /\n앞에서 청한 뒤로 바뀐 것 없이 다시 실행함\. [^\n]*글로 끝냄\n$/;
// 두 런타임의 기록에 앞의 명령이 쌓이는 check. 명령을 부른 것만으로는 바뀐 것이 아님
function logging(dir, file, runtime) {
  const log = [], at = runtime === "codex" ? join(dir, "home", "sessions", "2026", "12", "29") : join(dir, "home", "projects", "p"), codex = { CODEX_HOME: join(dir, "home"), CODEX_THREAD_ID: "t-1" };
  mkdirSync(at, { recursive: true });
  return (name = "check") => {
    const args = name === "check" ? ["check", file, dir] : ["clean", dir, file], command = `node "${script}" ${args.map((a) => `"${a}"`).join(" ")}`;
    log.push(JSON.stringify(runtime === "codex" ? { payload: { type: "function_call", name: "exec_command", call_id: `c${log.length}`, arguments: JSON.stringify({ cmd: command }) } } : { message: { content: [{ type: "tool_use", id: `c${log.length}`, name: "Bash", input: { command } }] } }));
    writeFileSync(join(at, runtime === "codex" ? "rollout-x-t-1.jsonl" : "s-1.jsonl"), log.join("\n"));
    return spawnSync(process.execPath, [script, ...args], { env: { ...ENV, ...(runtime === "codex" ? codex : { CLAUDE_CONFIG_DIR: join(dir, "home"), CLAUDE_CODE_SESSION_ID: "s-1" }) }, encoding: "utf8" });
  };
}
// 방법의 줄을 "같음" 으로 가려, 근거 표에 옮기라는 청함까지 감
function markSame(dir, check) {
  hitsAll(check().stdout).forEach((h) => more(dir, [h.id, h.quote.split(" ").slice(0, 3).join(" "), "같음"]));
  let r = check();
  for (let i = 0; i < 5 && r.status && !TAKE.test(r.stdout); i += 1) { hitsAll(r.stdout).forEach((h) => more(dir, [h.id, h.quote.split(" ").slice(0, 3).join(" "), "같음"])); r = check(); }
  assert.match(r.stdout, TAKE);
}
const ONE = wordy(LACK.text).replace(/^\| 이중 쓰기\(dual.*\n/m, "");

test("청한 것을 하지 않고 같은 명령만 되풀이하면 그 청함은 한 번 만에 건너뛰고, 또 그러면 글이 나옴. 두 런타임 모두", () => {
  for (const runtime of ["claude", "codex"]) withPages(ONE, ({ dir, file }) => {
    const go = logging(dir, file, runtime);
    reached(dir);
    markSame(dir, go);
    assert.equal(go("clean").status, 1);
    const next = go(), last = go();
    assert.match(next.stdout, /^관행 3줄이 글의 뜻과 같은지/, `${runtime}: 같은 글을 되풀이하지 않고 다음 차례로 감`);
    assert.match(next.stdout, STILL);
    assert.equal(last.status, 0, last.stdout);
    assert.match(sent(last.stdout), /^전문가 작업 방식 조사 못 함: 검사를 마치지 못함/, "뜻을 가린 줄이 없으면 관행을 내지 않음");
    assert.equal(go("clean").status, 0);
  }, LACK.pages);
});

test("건너뛴 청함은 뒤에 다시 묻지 않고, 못 옮긴 방법과 뺀 줄을 한계에 적음. 구절 없는 줄과 그 주소는 이 길에서도 빠짐. 두 런타임 모두", () => {
  const made = `| 지어낸 관행 | 작업 순서 | GitHub | ${NEVER} | |`;
  for (const runtime of ["claude", "codex"]) withPages(ONE.replace("\n\n## 품질 기준 후보", () => `\n${made}\n\n## 품질 기준 후보`), ({ dir, file }) => {
    const go = logging(dir, file, runtime);
    for (let n = 0; n < 2; n += 1) { assert.match(go().stdout, /^고칠 것 [^]*지어낸 관행/); touched(dir); }
    assert.match(go().stdout, /^고칠 것 [^]*지어낸 관행/);
    markSame(dir, go);
    readRows(dir, go().stdout);
    let r = go();
    for (let i = 0; i < 6 && r.status; i += 1) { assert.doesNotMatch(r.stdout, TAKE); pairsIn(r.stdout).forEach((p) => more(dir, differ(p))); r = go(); }
    assert.equal(r.status, 0, r.stdout);
    const answer = sent(r.stdout), text = readFileSync(file, "utf8");
    assert.match(answer, /\n- 검사에서 걸린 채 남은 것: 백필\(batch backfill\): 받은 글이 말한다고 적고 근거 표로 옮기지 않음\(https:/);
    assert.match(answer, /\n- 확인하지 못해 뺀 것: 지어낸 관행 \(GitHub\): 출처 URL 이나 원문 구절이 없음/);
    for (const t of [answer, text]) assert.doesNotMatch(t, /cut-over\.md|<이름>|<반대 근거>/);
  }, LACK.pages);
});

test("바꾸면 청함의 횟수가 그대로 남고, 까닭이 무엇이든 모두 서른 번을 돌려보내면 끝남", () => withPages(ONE, ({ dir, file, check }) => {
  markSame(dir, check);
  touched(dir);
  assert.match(check().stdout, TAKE, "무엇이든 바꾸었으면 다시 청함");
  const at = join(dir, ".start.json"), own = JSON.parse(readFileSync(at, "utf8"));
  assert.ok(own.turns > 2, String(own.turns));
  writeFileSync(at, JSON.stringify({ ...own, turns: 30 }));
  touched(dir);
  assert.equal(check().status, 0);
  assert.equal(JSON.parse(readFileSync(at, "utf8")).turns, 0, "글을 낸 뒤에는 처음부터 셈");
  const twice = check();
  assert.ok(twice.status === 0 && sent(twice.stdout), `글을 낸 뒤 그대로 다시 불러도 글이 나옴: ${twice.stdout}`);
  assert.ok(existsSync(file));
}, LACK.pages));

// 2026-12-28 Windows 의 Claude Code 세션(223w): 걸린 다섯 줄을 "다름" 으로만 적고, pgroll 의 기능 목록에 있는 되돌리기를 "자료 못 찾음" 으로 냄. 기능 목록의 줄은 한 번도 보이지 않았음
const PGROLL = "https://github.example/pgroll", FEATURES = "Zero-downtime migrations (no database locking, no breaking changes).\n\nKeep old and new schema versions working simultaneously.\n\nAutomatic columns backfilling when needed.\n\nInstant rollback in case of issues during migration.\n\nWorks against existing schemas, no need to start from scratch.";
const NAMED_METHOD = {
  text: LACK.text.replace(DOCDB, PGROLL).replaceAll(DOCDB, PGROLL).replaceAll("| Stripe |", "| pgroll |").replace("After the replication syncs between the source and target shard, we conduct a comprehensive check for data completeness and correctness by comparing point-in-time snapshots", "the migration can be completed once clients moved to the new schema")
    .replace(/^\| 이중 쓰기\(dual.*\n/m, "").replace(/^\| 백필\(batch.*$/m, "| 단계적 컷오버와 롤백 | 자료 못 찾음(찾은 말: canary release, rollback, switchover) |").replace(/^- "자료 못 찾음" 관행.*\n/m, ""),
  pages: { ...LACK.pages, [PGROLL]: `${PAD}\n\nFeatures\n\n${FEATURES}\n\n${PAD}\n\nThis greatly simplifies client application rollout, also allowing for instant rollbacks.\n\nthe migration can be completed once clients moved to the new schema. ${PAD}` },
};
const NAMED_ASK = /^"자료 못 찾음" 이라고 적은 방법의 이름이 받은 쪽의 절 제목이나 목록에 있음\. "다름" 만으로는 지나가지 못함/;
const INSTANT = /^([0-9a-f]{6}) \| pgroll \| https:\/\/github\.example\/pgroll\n {2}앞 줄: Automatic columns backfilling when needed\.\n {2}구절: Instant rollback in case of issues during migration\.\n {2}다음 줄: Works against/m;
const setNamed = ({ dir, check }) => {
  let r = check();
  for (let i = 0; i < 3 && LOOK.test(r.stdout); i += 1) { hitsIn(r.stdout).forEach((h) => more(dir, [h.id, h.quote.split(" ").slice(0, 2).join(" "), "다름"])); r = check(); }
  return r;
};

test("못 찾았다는 방법의 이름이 받은 쪽의 기능 목록에 있으면 그 줄을 보이고, 다름은 까닭이 있어야 지나가며 까닭이 답에 실림", () => withPages(NAMED_METHOD.text, ({ dir, file, check }) => {
  const r = setNamed({ dir, check });
  assert.equal(r.status, 1);
  assert.match(r.stdout, NAMED_ASK);
  const id = INSTANT.exec(r.stdout)?.[1];
  assert.ok(id, r.stdout);
  more(dir, [id, "Instant rollback", "다름", "다른 일임"]);
  const again = check().stdout;
  assert.match(again, NAMED_ASK, "다르다는 말만 되풀이한 것은 까닭이 아님");
  assert.match(again, /\n {2}고칠 것: "다름" 뒤에 왜 다른 일인지가 없음\n/);
  more(dir, [id, "Instant rollback", "다름", "방법은 나눠 전환하는 절차인데 이 줄은 되돌릴 수 있다고만 함"]);
  const done = toPairs(dir, check);
  pairsIn(done.stdout).forEach((p) => more(dir, differ(p)));
  const end = check();
  assert.equal(end.status, 0, end.stdout);
  const fact = /"Instant rollback in case of issues during migration\." 을 다르게 본 까닭: 방법은 나눠 전환하는 절차인데 이 줄은 되돌릴 수 있다고만 함\)/;
  assert.match(sent(end.stdout), fact);
  assert.doesNotMatch(sent(end.stdout), /걸린 채 남은 것/);
  assert.equal(sent(check().stdout), sent(end.stdout), "되풀이해도 같음");
  assert.match(readFileSync(file, "utf8"), fact);
}, NAMED_METHOD.pages));

// 2026-12-29 Windows 의 Claude Code 세션(251w): 도구가 저절로 하는 되돌림을 "되돌릴 때 원래대로 복원한다" 는 그룹의 관행으로 올림
const SELF_DONE = "A rollback moves it back, and the migration needs no step of its own for this.";
const SELF_METHOD = { ...NAMED_METHOD, pages: { ...NAMED_METHOD.pages, [PGROLL]: NAMED_METHOD.pages[PGROLL].replace("\n\nThis greatly simplifies", () => `\n\nswap_columns moves that name onto the constraint. ${SELF_DONE} We rehearse it on staging.\n\nThis greatly simplifies`) } };
test("못 찾았다는 방법의 줄은 앞뒤 문장과 함께 보이고, 도구가 저절로 하는 일을 같음으로 적으면 바꿀 줄을 보임", () => withPages(SELF_METHOD.text, ({ dir, check }) => {
  const r = check(), id = new RegExp(`^([0-9a-f]{6}) \\| pgroll \\| \\S+\n {2}앞: swap_columns moves that name onto the constraint\\.\n {2}구절: ${SELF_DONE}\n {2}뒤: We rehearse it on staging\\.$`, "m").exec(r.stdout)?.[1];
  assert.ok(id, r.stdout);
  assert.match(r.stdout, /도구나 헬퍼가 저절로 하는 뒤처리라 사람이 할 일이 없음/);
  hitsIn(r.stdout).filter((h) => h.id !== id).forEach((h) => more(dir, [h.id, h.quote.split(" ").slice(0, 2).join(" "), "다름"]));
  more(dir, [id, "rollback", "같음"]);
  const back = check().stdout, line = new RegExp(`이 줄로 바꿈: (${id} \\| rollback \\| 다름 \\| [^.]+)\\.`).exec(back)?.[1];
  assert.ok(line, back);
  more(dir, line.split(" | "));
  assert.doesNotMatch(check().stdout, new RegExp(id), "보인 줄 그대로 지남");
  more(dir, [id, "rollback", "같음", "We rehearse it"]);
  assert.match(check().stdout, /^받은 글이 말한다고 적은 방법 1개가/, "사람이 하는 일이라는 말이 옆에 있음");
}, SELF_METHOD.pages));

test("기능 목록의 줄을 같음으로 고치면 근거 표에 넣을 줄을 보이고, 고치지 않으면 두 번 뒤에 답이 그 줄을 알림", () => {
  withPages(NAMED_METHOD.text, ({ dir, check }) => {
    more(dir, [INSTANT.exec(setNamed({ dir, check }).stdout)[1], "Instant rollback", "같음"]);
    assert.match(check().stdout, /^받은 글이 말한다고 적은 방법 1개가[^]*\| <이름> \| <관점> \| pgroll \| https:\/\/github\.example\/pgroll \| "Instant rollback in case of issues during migration\." \|/);
  }, NAMED_METHOD.pages);
  withPages(NAMED_METHOD.text, ({ dir, check }) => {
    assert.match(setNamed({ dir, check }).stdout, NAMED_ASK);
    touched(dir);
    assert.match(check().stdout, NAMED_ASK);
    toPairs(dir, check);
    let r = check();
    for (let i = 0; i < 12 && r.status === 1; i += 1) { assert.doesNotMatch(r.stdout, NAMED_ASK); pairsIn(r.stdout).forEach((p) => more(dir, differ(p))); r = check(); }
    assert.equal(r.status, 0, r.stdout);
    assert.match(sent(r.stdout), /- 검사에서 걸린 채 남은 것: 단계적 컷오버와 롤백: 이름이 받은 쪽의 제목이나 목록에 있는데 왜 다른 일인지 적지 않음\("Instant rollback in case of issues during migration\." https:\/\/github\.example\/pgroll\)/);
  }, NAMED_METHOD.pages);
});

test("제목과 목록 찾기: 마크다운과 HTML 에서 온 글을 모두 보고, 본문의 문장과 코드와 뒤에 채운 말은 보지 않음", () => {
  const titles = (text, ...words) => findTitles([{ group: "", url: "u", text }], words).map((t) => t.quote);
  assert.deepEqual(titles("# Tool\n\n## Rolling back a migration\nText.\n\n* Pause the copy\n* Undo it\n", "rollback", "roll back"), ["Rolling back a migration"]);
  assert.deepEqual(titles("Intro.\n\nCut-over (switch tables) on the master\n\nMore.", "cutover"), ["Cut-over (switch tables) on the master"]);
  assert.deepEqual(titles("We ran it and then a rollback happened in\nproduction last year.\n\nconst rollback = true;\n\nIs a rollback needed?", "rollback"), []);
  assert.deepEqual(titles("A long paragraph that goes on and on about many other things in the tool, line after line.\n\nA rollback is easy.\n\nAnother long paragraph that goes on and on about many other things in the tool, line after line.", "rollback"), [], "한 문장짜리 문단");
  assert.deepEqual(titles("Intro.\n\nPostpone the swap\n\nEnd.", "rollback", "revert", "undo", "postpone"), [], "수를 채운 네 번째 말");
});

// 2026-12-28 Rocky 8 세션(235r): 걸린 줄이 절 제목인데 그 제목을 "표에 넣을 줄" 로 내, 근거 표에 "Part 1: Dual writing" 이 들어감
const PART = "Part 1: Dual writing", BEGIN = "We begin the migration by creating a new database table.", BOTH = "The next step is to write every change to both stores.";
const HEADED = { ...LACK.pages, [DOCDB]: `${LACK.pages[DOCDB]}\n\n${PART}\n\n${BEGIN} ${BOTH}\n\nPart 2: Changing all read paths\n\n${PAD}` };
const seekDual = wordy(LACK.text).replace(/\(찾은 말: double write[^)]*\)/, "(찾은 말: double writing, shadow write, both databases)").replace(/^\| 백필\(batch.*\n/m, "");
const toTake = ({ dir, check }) => { hitsIn(check().stdout).forEach((h) => more(dir, h.quote === PART ? [h.id, "Dual writing", "같음"] : [h.id, h.quote.split(" ").slice(0, 2).join(" "), "다름"])); return check().stdout; };

test("같음으로 가린 줄이 절 제목이면 그 아래의 문장을 넣을 줄로 내고, 그 문장을 넣으면 다시 묻지 않음", () => withPages(seekDual, (at) => {
  const take = toTake(at);
  assert.match(take, /^받은 글이 말한다고 적은 방법 1개가/);
  assert.ok(take.includes(`| "${BEGIN}" |`) && !take.includes(`| "${PART}" |`), take);
  assert.ok(take.includes(`절 제목 "${PART}" 아래의 첫 문장임`) && take.includes(`"${BOTH}"`), take);
  at.edit("\n## 품질 기준 후보", `| 두 곳에 함께 씀 | 작업 순서 | Stripe | ${DOCDB} | "${BOTH}" |\n\n## 품질 기준 후보`);
  assert.match(at.check().stdout, /- 구절이 이미 표에 "두 곳에 함께 씀" 으로 있음 \(Stripe\)/);
  at.edit(/^\| 이중 쓰기\(dual.*$/m.exec(readFileSync(at.file, "utf8"))[0], "| 이중 쓰기(dual write) | 두 곳에 함께 씀 |");
  assert.match(at.check().stdout, /^관행 4줄이 글의 뜻과/);
}, HEADED));

test("근거 표의 구절이 절 제목이면 그 아래의 문장을 보여 두 번까지 돌려보내고, 고치지 않으면 줄은 두고 한계에 적음", () => {
  const titled = seekDual.replace(/^\| 이중 쓰기\(dual.*$/m, "| 이중 쓰기(dual write) | 두 곳에 함께 씀 |").replace("\n## 품질 기준 후보", `| 두 곳에 함께 씀 | 작업 순서 | Stripe | ${DOCDB} | "${PART}" |\n\n## 품질 기준 후보`);
  const ASKS = /^본문의 문장이 아니라 절 제목인 구절 1개\n- 그룹 고유 관행, 두 곳에 함께 씀 \(Stripe\): "Part 1: Dual writing" https:[^\n]*\n {2}그 제목 아래의 문장: "We begin[^\n]*\n {2}그 제목 아래의 문장: "The next step[^]*고친 뒤 실행함: node /;
  withPages(titled, ({ check, edit }) => {
    assert.match(check().stdout, ASKS);
    edit(`"${PART}"`, `"${BOTH}"`);
    assert.match(check().stdout, /^관행 4줄이 글의 뜻과/);
  }, HEADED);
  withPages(titled, ({ dir, file, check }) => {
    assert.match(check().stdout, ASKS);
    touched(dir);
    assert.match(check().stdout, ASKS);
    const { r, seen } = toEnd(dir, check);
    assert.ok(!seen.some((s) => ASKS.test(s)));
    assert.match(readFileSync(file, "utf8"), /\| "Part 1: Dual writing" \|[^]*- 검사에서 걸린 채 남은 것: [^\n]*두 곳에 함께 씀 \(Stripe\): 구절 "Part 1: Dual writing" 은 절 제목이고 본문의 문장이 아님/);
    assert.equal(r.status, 0);
  }, HEADED);
});

test("절 제목 가리기: 제목 아래의 문장만 내고, 목록의 줄과 문장의 토막은 제목으로 보지 않음", () => {
  const body = "We write to both tables for a while. Then we compare them.";
  assert.deepEqual(underTitle(`Intro text ends.\n\n## Dual writing\n\n${body}\n\n## Next\n\nOther words are written down here.`, "Dual writing"), ["We write to both tables for a while."]);
  assert.deepEqual(underTitle(`# T\n\n## Dual **writing**\n\n### Why\n\n${body}`, "Dual writing"), [], "바로 아래가 다른 제목");
  assert.deepEqual(underTitle(`Intro text ends here.\n\nDual writing\n\n${body}`, "Dual writing"), ["We write to both tables for a while."], "표시가 없는 글");
  for (const [page, quote] of [
    [`Steps:\n\nWrite to both tables\n\n${body}`, "Write to both tables"], [`Create a table\n\nWrite to both tables\n\n${body}`, "Write to both tables"], [`Intro ends.\n\n- Write to both tables\n\n${body}`, "Write to both tables"],
    [`Intro ends.\n\nWrite to both tables\nand then stop.\n\n${body}`, "Write to both tables"], [`Intro ends.\n\nTo do it, run this:\n\n${body}`, "To do it, run this:"], [`Intro ends.\n\nWe write twice.\n\n${body}`, "We write twice."], [body, "We write to both tables"], ["", "Dual writing"],
  ]) assert.deepEqual(underTitle(page, quote), [], quote);
});

// ---------- 받쳐 주는 구절이 없는 단정 ----------

const SOLE_CELL = "쓰기 부하를 줄이는 제어(속도 조절, 중지)를 이관 도구에 둠. 이 제어는 MySQL 용 gh-ost 류에만 있으므로 도구를 고른 뒤 확인. 까닭(전제 1): 엔진에 따라 제어 수단이 다름"; // 223w 의 M-5
const SOLE_TEXT = GOOD.replace("세 단계로 줄임. 까닭(전제 1): 팀이 5명뿐임", () => SOLE_CELL);
const SOLE_ASK = /^받쳐 주는 구절이 없는 단정이 적용 항목에 1개 있음\.[^\n]*\n- M-2: "이 제어는 MySQL 용 gh-ost 류에만 있으므로"\n\n\[다음 할 일\] /;
const toSole = ({ dir, check }) => { readRows(dir, check().stdout); return shared(dir, check); };

test("적용 항목에서 도구를 두고 그것에만 있다고 단정하면 돌려보내고, 말을 빼거나 받은 글의 구절을 옮기면 지나감", () => {
  withPages(SOLE_TEXT, ({ dir, check, edit }) => {
    const r = toSole({ dir, check });
    assert.equal(r.status, 1);
    assert.match(r.stdout, SOLE_ASK);
    edit("이 제어는 MySQL 용 gh-ost 류에만 있으므로 도구를", "이 제어가 있는지는 도구를");
    const done = check();
    assert.equal(done.status, 0, done.stdout);
    assert.doesNotMatch(sent(done.stdout), /받쳐 주는 구절/);
  });
  withPages(SOLE_TEXT, ({ dir, check }) => assert.equal(toSole({ dir, check }).status, 0), { ...PAGES, "https://e.example/only": `${PAD}\n\nLive throttling is only available in gh-ost, a tool for MySQL.` });
});

test("단정을 고치지 않아도 두 번 뒤에 끝나고, 한계가 모델 지식(미확인)으로 봄을 알림", () => withPages(SOLE_TEXT, ({ dir, check }) => {
  assert.match(toSole({ dir, check }).stdout, SOLE_ASK);
  touched(dir);
  assert.match(check().stdout, SOLE_ASK);
  const r = check();
  assert.equal(r.status, 0, r.stdout);
  assert.match(sent(r.stdout), /- 검사에서 걸린 채 남은 것: 계획 적용 항목 M-2: "이 제어는 MySQL 용 gh-ost 류에만 있으므로" 는 받쳐 주는 구절을 찾지 못한 말임\. 모델 지식\(미확인\)으로 봄/);
  assert.equal(sent(check().stdout), sent(r.stdout), "되풀이해도 같음");
}));

test("단정 찾기: 이 작업의 사정, 조건, 시키는 말, 데이터를 가리키는 말, 표시한 모델 지식은 보지 않음", () => {
  const said = (s) => soleClaims(s).map((c) => c.said);
  for (const s of ["팀이 5명뿐임", "Stripe 규모의 프록시 구조가 이 작업에는 없음", "전환 뒤 쓰기가 신 구조에만 쌓이는 제약", "읽기 전환은 불일치 0 을 확인한 뒤에만 한다", "저장소를 옮기는 경우에만 쓴다", "MySQL 이면 gh-ost 를 쓴다", "엔진이 MySQL 만 지원하면 바꿈", "HTTPS 만 지원하도록 바꿈",
    "GitLab 에만 있는 행을 옮김", "운영 DB 에만 있음", "pgroll 에는 없다. 모델 지식(미확인)".replace(". ", " "), "DB 엔진이 정해지지 않아 옵션 지원 여부를 확정할 수 없음", "옛 열의 사용처가 없음을 확인한 뒤 제거", "스크립트마다 다운타임 없음을 검증한다"]) assert.deepEqual(said(s), [], s);
  for (const s of ["pgroll 은 PostgreSQL 만 지원하므로", "PostgreSQL 에는 이 기능이 없음", "gh-ost 에만 있는 기능이라", "pgroll 식 버전 뷰는 PostgreSQL 에서만 쓸 수 있다"]) assert.equal(said(s).length, 1, s);
  const open = (cell, text, quoted) => unbacked([cell], [text], quoted).length;
  assert.equal(open("pgroll 뷰는 PostgreSQL 에서만 쓸 수 있다", "pgroll offers reversible\nschema migrations for PostgreSQL."), 0);
  assert.equal(open("pgroll 에는 없다", "pgroll is a tool. Others lack it."), 1);
  assert.equal(open("pgroll 에는 속도 제어가 없다", "pgroll does not support throttling."), 0);
  assert.equal(open('이 제어는 gh-ost 에만 있다("no other tool can pause")', "", () => ["no other tool can pause"]), 0);
  assert.equal(open('이 제어는 gh-ost 에만 있다("gh-ost can pause")', "", () => ["gh-ost can pause"]), 1, "한정하지 않는 구절은 받쳐 주지 않음");
});

// 2026-12-28 macOS 의 Codex 세션(243mx): 공통 관행은 하나뿐인데 그 줄이 적용 항목에 없는 채로 통과함
const ROWLESS = GOOD.replace("| M-1 | 복제본에서 먼저 시험 | 적용 | 리허설 1회 |\n| M-2 |", () => "| M-1 |");
test("공통 관행의 줄이 적용 항목에 없으면 한 번 돌려보내고, 그대로면 한계에 적음", () => {
  const start = ({ dir, check }) => { readRows(dir, check().stdout); return shared(dir, check); };
  withPages(ROWLESS, (at) => {
    const r = start(at);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /^근거 표에 있는데 "계획 적용 항목" 에 줄이 없는 관행이 1개 있음\.[^\n]*\n- "복제본에서 먼저 시험" \(공통 관행\)\n\n\[다음 할 일\] [^\n]*적용, 조정, 제외 가운데 하나[^\n]*\n- 있던 줄이 이미 함께[^\n]*\n\| M-2 \| 복제본에서 먼저 시험 \| <판정> \|/);
    at.edit("\n\n## 한계", "\n| M-2 | 복제본에서 먼저 시험 | 제외 | 복제본이 없음 |\n\n## 한계");
    const done = at.check();
    assert.equal(done.status, 0, done.stdout);
    assert.doesNotMatch(sent(done.stdout), /적용 판정이 없는 관행/);
  });
  withPages(ROWLESS, (at) => {
    assert.equal(start(at).status, 1);
    const done = at.check();
    assert.equal(done.status, 0, done.stdout);
    assert.ok(sent(done.stdout).includes("\n- 적용 판정이 없는 관행: 복제본에서 먼저 시험 (GitHub, GitLab)"), done.stdout);
    assert.equal(sent(at.check().stdout), sent(done.stdout), "되풀이해도 같음");
  });
  withPages(GOOD, (at) => assert.equal(start(at).status, 0, "줄이 있음"));
});

test("적용 항목에 줄이 있는지 견주기: 이름이 조금 다르거나, 같은 구절의 관행과 합쳤거나, 곧 빠질 줄이면 없다고 하지 않음", () => {
  const { tables } = review(GOOD), rows = tables["공통 관행"].rows, own = tables["그룹 고유 관행"].rows[0];
  const left = (item, { name = "복제본에서 먼저 시험", quote, out } = {}) => report.unplanned({ ...tables, "공통 관행": { rows: rows.map((r) => ({ ...r, 관행: name, ...(quote && { "원문 구절": quote }) })) }, "계획 적용 항목": { rows: item.map((관행) => ({ 번호: "M-1", 관행, 판정: "적용", 말: "리허설" })) } }, out).filter((r) => !r.own).map((r) => r.first);
  assert.deepEqual(left(["네 단계 이관"]), ["복제본에서 먼저 시험"], "다른 관행의 줄");
  // 저장된 결과의 이름들
  for (const [name, item] of [["복제본에서 먼저 시험", "복제본 시험을 먼저 함"], ["부하와 복제 지연을 관찰하며 이관 속도를 제어한다", "부하·복제 지연에 따른 이관 속도 제어"], ["단계 분리 후 점진 전환", "단계 분리(expand, migrate, contract) 후 점진 전환"], ["쓰기를 새 구조에도 함께 기록", "쓰기를 신구 구조에 함께 기록 (Stripe, Percona 공통)"]]) assert.deepEqual(left([item], { name }), [], item);
  assert.deepEqual(left(["소규모 사전 이관 시험과 전체 처리량 측정", "부분 실패 테이블만 재시도", "배포 후 짧은 기간 안에 스키마 되돌리기"], { name: "복제 중 원본과 대상을 동기화" }).length, 1);
  assert.deepEqual(left(["네 단계 이관"], { quote: own["원문 구절"] }), [], "같은 구절의 관행과 합친 줄");
  assert.deepEqual(left(["네 단계 이관"], { out: rows.map((r) => ({ first: r["관행"], group: r["그룹"], quote: r["원문 구절"] })) }), [], "표에서 빠질 줄");
});

// 2026-12-28 Rocky 8 세션(270r): 고유 관행 네 개에 판정 줄이 없는 채로 통과함
const OWNLESS = GOOD.replace(/\| M-2 \| 네 단계 이관 .*\n/, ""), UNJUDGED_OWN = "\n- 적용 판정이 없는 관행: 네 단계 이관 (Stripe)";
test("고유 관행의 줄이 적용 항목에 없어도 같은 물음에 넣어 한 번만 돌려보내고, 그대로면 한계에 적음", () => {
  const start = ({ dir, check }) => { readRows(dir, check().stdout); return shared(dir, check); };
  withPages(OWNLESS, (at) => {
    const r = start(at);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /이 1개 있음\.[^\n]*\n- "네 단계 이관" \(그룹 고유 관행\)\n\n\[다음 할 일\] [^\n]*\n[^\n]*"제외" 도 맞는 답임\. 까닭을 적음\n[^\n]*\n\| M-2 \| 네 단계 이관 \| <판정> \|/);
    const done = at.check();
    assert.equal(done.status, 0, done.stdout);
    assert.ok(sent(done.stdout).includes(UNJUDGED_OWN), done.stdout);
    assert.equal(sent(at.check().stdout), sent(done.stdout), "되풀이해도 같음");
    at.edit("| 리허설 1회 |", "| 리허설 1회. 네 단계 이관 도 함께 정함 |");
    assert.doesNotMatch(sent(at.check().stdout), /적용 판정이 없는/, "합친 줄에 이름을 적으면 지워짐");
  });
  withPages(OWNLESS, (at) => {
    start(at);
    at.edit("\n\n## 한계", "\n| M-2 | 네 단계 이관 | 제외 | 테이블 하나라 단계가 필요 없음 |\n\n## 한계");
    const done = at.check();
    assert.equal(done.status, 0, done.stdout);
    assert.doesNotMatch(sent(done.stdout), /적용 판정이 없는/);
  });
  withPages(OWNLESS.replace("| M-1 | 복제본에서 먼저 시험 | 적용 | 리허설 1회 |", "| M-1 | 잠금 100ms 이하 | 적용 | 수용 기준 후보로 둠 |"), (at) => {
    assert.match(start(at).stdout, /이 2개 있음\.[^\n]*\n- "복제본에서 먼저 시험" \(공통 관행\)\n- "네 단계 이관" \(그룹 고유 관행\)\n[^]*\n\| M-2 \| 복제본에서 먼저 시험 \|[^\n]*\n\| M-3 \| 네 단계 이관 \|/);
    const done = at.check();
    assert.equal(done.status, 0, "공통과 고유를 나눠 두 번 묻지 않음");
    assert.ok(sent(done.stdout).includes(UNJUDGED_OWN) && /적용 판정이 없는 관행: 복제본에서 먼저 시험 \(GitHub, GitLab\)/.test(sent(done.stdout)), done.stdout);
  });
});

test("판정이 없는 고유 관행 찾기: 합쳐 적은 줄이 있으면 두고, 한계에 적은 관행이 표에서 빠지면 그 줄도 지움", () => {
  const { tables } = review(GOOD), own = tables["그룹 고유 관행"].rows[0];
  const left = (name, item, cell = "까닭") => report.unplanned({ ...tables, "그룹 고유 관행": { rows: [{ ...own, 관행: name }] }, "계획 적용 항목": { rows: ["복제본에서 먼저 시험", item].map((관행) => ({ 번호: "M-1", 관행, 판정: "적용", 말: cell })) } }).map((r) => [r.first, r.own]);
  for (const [name, item] of [["잠금 대기 시간을 짧게 둠", "잠금 대기 시간 제한과 재시도"], ["백필을 배치로 나눔", "이중 쓰기 뒤 백필을 배치로 나눠 진행"]]) assert.deepEqual(left(name, item), [], item);
  assert.deepEqual(left("트리거로 변경 반영", "되돌리기 준비"), [["트리거로 변경 반영", true]]);
  assert.deepEqual(left("트리거로 변경 반영", "되돌리기 준비", "트리거로 변경 반영 은 쓰지 않음"), []);
  withPages(OWNLESS, (at) => {
    readRows(at.dir, at.check().stdout);
    shared(at.dir, at.check);
    assert.ok(sent(at.check().stdout).includes(UNJUDGED_OWN));
    at.edit(/\| 네 단계 이관 \| 작업 순서 .*\n/.exec(readFileSync(at.file, "utf8"))[0], "");
    at.edit("| 나눠 옮기기 | 네 단계 이관 |", "| 나눠 옮기기 | 복제본에서 먼저 시험 |");
    at.edit("\n## 한계\n", "\n## 한계\n- 뺀 관행: 네 단계 이관 (Stripe): 구절이 말하지 않음\n");
    assert.doesNotMatch(sent(at.check().stdout), /적용 판정이 없는/);
  });
});

// 2026-12-28 Rocky 8 세션(235r)의 M-9. 누가를 gh-ost 로 바르게 적고도 이름과 적용 항목에서 빼, 서비스의 쓰기를 멈추라는 말이 됨
const HALT = "가동 중 쓰기를 잠시 멈출 수 있는 제어", HALT_ITEM = "이관 도구의 일시 정지 기능이 있으면 쓰고, 없으면 짧은 쓰기 중지 구간을 수용 기준에 명시. 까닭(전제 1): 도구 선택에 따라 다름";
const HALT_TEXT = GOOD.replace("\n## 품질 기준 후보", () => `| ${HALT} | 검토와 검증 | GitHub | https://a.example/gh | "gh-ost is able to suspend all writes to the master when throttling." |\n\n## 품질 기준 후보`).replace("\n\n## 한계", () => `\n| M-3 | ${HALT} | 조정 | ${HALT_ITEM} |\n\n## 한계`);
const OWNER_ASK = /^누구의 쓰기를 멈추는지 적지 않은 적용 항목이 1개 있음\.[^\n]*\n- M-3 "가동 중 쓰기를 잠시 멈출 수 있는 제어"\(가릴 때 적은 누가: gh-ost\): "없으면 짧은 쓰기 중지 구간을 수용 기준에 명시"\n\n\[다음 할 일\] /;
const toOwner = ({ dir, check }, who = "gh-ost") => {
  const out = check().stdout, id = idOf(out, HALT);
  readRows(dir, out);
  more(dir, [id, who, "suspend all writes to the master", "when throttling", "같음"]);
  return shared(dir, check);
};

test("도구가 쓰기를 멈춘다는 관행의 적용 항목에 누구의 쓰기인지 없으면 한 번 돌려보내고, 그대로면 한계에 적음", () => {
  withPages(HALT_TEXT, (at) => {
    const r = toOwner(at);
    assert.equal(r.status, 1);
    assert.match(r.stdout, OWNER_ASK);
    at.edit("없으면 짧은 쓰기 중지 구간을", "없으면 도구의 쓰기를 멈출 다른 방법을");
    const done = at.check();
    assert.equal(done.status, 0, done.stdout);
    assert.doesNotMatch(sent(done.stdout), /누구의 쓰기/);
  });
  withPages(HALT_TEXT, (at) => {
    assert.match(toOwner(at).stdout, OWNER_ASK);
    const done = at.check();
    assert.equal(done.status, 0, done.stdout);
    assert.match(sent(done.stdout), /- 검사에서 걸린 채 남은 것: 계획 적용 항목 M-3: 누구의 쓰기를 멈추는지 적지 않음\. 읽은 글에서 멈추는 이는 gh-ost 임/);
    assert.equal(sent(at.check().stdout), sent(done.stdout), "되풀이해도 같음");
  });
  withPages(HALT_TEXT, (at) => assert.equal(toOwner(at, "Your app").status, 0, "하는 이가 도구가 아님"));
  withPages(HALT_TEXT.replace(`| ${HALT} | 조정 |`, `| ${HALT} | 제외 |`), (at) => assert.equal(toOwner(at).status, 0, "제외한 관행"));
});

test("누구의 쓰기인지 찾기: 이름이나 적용 항목에 도구가 있거나, 전환할 때 멈추거나, 사람이 하는 일이면 보지 않음", () => {
  const held = (first, text, who = "gh-ost") => ownerless([{ first, group: "GitHub", who }], [{ at: 1, name: first, text }]).length;
  // 저장된 답의 이름과 적용 항목. 먼저 걸리는 것, 그다음 지나가는 것
  for (const [first, text] of [[HALT, HALT_ITEM], ["쓰로틀링 중에는 원본 쓰기를 멈춘다", "부하가 오르면 쓰기를 잠시 멈춤"], ["스로틀링 시 쓰기를 실제로 멈춤", "배치 크기와 쓰기 부하 상한을 계획에 넣고, 중지 조건을 정함"]]) assert.equal(held(first, text), 1, first);
  for (const [first, text, who] of [
    ["조절(throttle) 시 쓰기를 실제로 멈추고 원래 부하로 되돌림", "백필 속도를 조절하는 장치를 두되, 도구가 조절 중 쓰기를 실제로 멈추는지 확인한다"], ["쓰기 중단을 조절할 수 있다", "온라인 도구의 쓰기 조절 기능을 쓰되 기능 존재 여부를 엔진에 맞게 확인한다"],
    ["스로틀 중에는 쓰기를 완전히 멈춤", "일시 정지 기능이 있는 도구를 고를 때만 적용"], ["gh-ost 가 쓰기를 멈춤", "짧은 쓰기 중지 구간을 둠"], ["원본 쓰기를 멈추고 대상 복제를 따라잡은 뒤 전환함", "전환 직전에 쓰기를 잠깐 멈춤", "SwitchTraffic"],
    ["이관 중 쓰기를 멈추지 않고 진행", "수용 기준으로 둠"], ["부하가 높으면 복사를 멈추거나 중단한다", "자동 일시정지를 넣는다", "The tool"], [HALT, HALT_ITEM, "we"], [HALT, HALT_ITEM, "적혀 있지 않음"],
  ]) assert.equal(held(first, text, who), 0, first);
  assert.deepEqual(ownerless([{ first: HALT, group: "GitHub", who: "gh-ost" }], []), [], "적용 항목이 없음");
});

test("찾은 줄이 모두 다른 일이면 지나고, 건수와 다른 일로 본 줄의 수만 적음. 되풀이해도 같음", () => withPages(wordy(LACK.text), ({ dir, file, check }) => {
  const out = check().stdout, hits = hitsIn(out).filter((h) => !STOPS.test(h.quote)), said = (i, ...cells) => { more(dir, [hits[i].id, ...cells]); return check().stdout; };
  noteStops(dir, out);
  assert.match(said(0, "데이터를 옮김", "다름"), /적은 줄에 고칠 것 1개:\n- [0-9a-f]{6}: "데이터를 옮김" 이 구절에 없음/);
  assert.match(said(0, "다름"), /칸이 둘\(구절의 낱말, 같음이나 다름\)이 아님/);
  hits.forEach((h) => more(dir, [h.id, WORK_OF[h.group], "다름"]));
  const r = toPairs(dir, check);
  assert.match(r.stdout, ASKS);
  pairsIn(r.stdout).forEach((p) => more(dir, differ(p)));
  const done = check();
  assert.equal(done.status, 0, done.stdout);
  assert.match(sent(done.stdout), /백필\(batch backfill\)\(찾은 말: batch backfill, backfill, copy data, bulk import, reading in batches; 받은 글 3곳에서 3줄이 나왔고 읽은 3줄은 다른 일로 봄\)/);
  assert.doesNotMatch(sent(done.stdout), /걸린 채 남은 것/);
  const text = readFileSync(file, "utf8");
  assert.equal(sent(check().stdout), sent(done.stdout));
  assert.equal(readFileSync(file, "utf8"), text);
}, LACK.pages));

test("가리지 않고 되풀이해도 끝나고, 못 가린 줄의 주소가 한계에 남으며 본문에 없다는 말은 나가지 않음", () => {
  for (const [text, fact] of [[wordy(LACK.text), /받은 글 3곳에서 3줄이 나왔으나 같은 일인지 다 가리지 못함\)/], [LACK.text, /이중 쓰기\(dual write\)\(찾은 말: dual write; 낱말 하나로는 write; 받은 글 3곳에서 1줄이 나왔고 읽은 1줄은 다른 일로 봄\)/]]) {
    withPages(text, ({ dir, check }) => {
      let r = check(), times = 1;
      for (; r.status === 1 && times < 30; times += 1) {
        if (/ \| (?:그룹 고유|공통) 관행 \| /.test(r.stdout)) readRows(dir, r.stdout);
        pairsIn(r.stdout).forEach((p) => more(dir, differ(p)));
        noteStops(dir, r.stdout);
        r = check();
      }
      assert.ok(r.status === 0 && times <= 15, `${times}\n${r.stdout}`);
      const answer = sent(r.stdout);
      assert.match(answer, fact);
      assert.doesNotMatch(answer, DENIED);
      if (text !== LACK.text) assert.match(answer, /- 검사에서 걸린 채 남은 것: 백필\(batch backfill\): 찾은 말이 든 줄 3개가 이 방법을 말하는지 가리지 못함\(https:/);
      assert.equal(sent(check().stdout), answer, "되풀이해도 같음");
    }, LACK.pages);
  }
});

test("받은 글에서 말을 찾음: 끝바꿈과 붙임표를 넘고, 낱말이 한 줄에 모두 있어야 하며, 긴 덩이도 버리지 않음", () => {
  const find = (text, ...words) => findWords([{ group: "A", url: "https://a.example/1", text }], words);
  for (const [line, word] of [["Rows are copied in small batches overnight.", "batch copy"], ["We back-fill the new column later.", "backfill"], ["Swapping the tables takes one lock.", "table swap"], ["먼저 직원끼리 써 봅니다.", "직원끼리"]]) assert.equal(find(line, word).total, 1, word);
  assert.equal(find("We copy rows. Each batch is logged for review.", "batch copy").total, 0);
  assert.equal(find("The category page lists every product.", "cat").total, 0);
  assert.equal(find(`${"word ".repeat(400)}bulk import ${"word ".repeat(400)}`, "bulk import").total, 1);
  assert.equal(find("We copy data in bulk.\n\nWe copy data in bulk.", "copy data").total, 1, "같은 글이 두 번 있으면 한 번만 셈");
  const many = findWords(["1", "2", "3"].map((n) => ({ group: n, url: `https://a.example/${n}`, text: Array.from({ length: 9 }, (_, i) => `Line ${n}${i} says copy data again.`).join("\n\n") })), ["copy data"]);
  assert.equal(many.total, 27);
  assert.deepEqual([many.hits.length, new Set(many.hits.slice(0, 3).map((h) => h.group)).size], [5, 3], "쪽마다 하나씩 먼저");
  assert.deepEqual(otherWords("백필(batch backfill)", ["backfill", "batches", "copy data", "data copy", "bulk import"]), ["copy data", "bulk import"]);
});

// ---------- 하지 않은 검색, 옮긴 관점, 다른 일에 이은 방법 ----------

// 2026-12-28 Rocky 8 의 Claude Code 세션(196r). 표와 칸과 한계의 글은 그 결과의 것이고 원문은 그 구절의 둘레임
const GLAB = "https://gitlab.example/style", STRONG = "https://gh.example/strong_migrations", ANK = "strong_migrations (ankane)", OST = "GitHub (gh-ost)";
const BINLOG = "복제 로그로 변경을 잡아 비동기로 적용하고 트리거를 쓰지 않음", PAUSE = "쓰기 중단 시 실제로 쓰기를 멈춰 원래 부하로 되돌림", BACKFILL = "백필은 배치, 속도 제한, 트랜잭션 밖 실행", LIMITED = "데이터 복사 속도를 제한함";
const IDLE_CELL = "찾지 않음(이번 실행에서 검색 도구를 쓰지 않음, 시간 제약)", IDLE_LINE = "- 웹 검색: 못 함. 이번 실행에서는 검색 도구를 쓰지 않고, 열어 본 주소 세 곳만 근거로 씀";
const RAILS = {
  text: zero([["GitLab", GLAB], [OST, GH], [ANK, STRONG]], ["검토와 검증, 하나는 멈춤을, 하나는 검사를 말함", "작업 순서, 하나는 전환을, 하나는 백필을 말함"],
    [["마이그레이션은 다운타임을 피하도록 작성함", "품질 기준", "GitLab", "Migrations always must be written in such a way to avoid downtime."],
      [BINLOG, "도구와 형식", OST, "gh-ost uses the binary log stream to capture table changes, and asynchronously applies them onto the ghost table."],
      [PAUSE, "검토와 검증", OST, "True pause: when gh-ost throttles, it truly ceases writes on master"],
      [BACKFILL, "작업 순서", ANK, "There are three keys to backfilling safely: batching, throttling, and running it outside a transaction."]])
    .replace("\n## 고른 그룹", () => "| dual write | 자료 못 찾음(찾은 말: dual write, double writing, write to both tables) |\n\n## 고른 그룹").replace("- 웹 검색: 됨", IDLE_LINE),
  pages: {
    [GLAB]: `${PAD}\n\nMigrations always must be written in such a way to avoid downtime. ${PAD}`,
    [GH]: `${PAD}\n\nInstead, gh-ost uses the binary log stream to capture table changes, and asynchronously applies them onto the ghost table. ${PAD}\n\nTrue pause: when gh-ost throttles, it truly ceases writes on master: no row copies and no ongoing events processing. ${PAD}`,
    [STRONG]: `${PAD}\n\nCreate a new table\n\nWrite to both tables\n\nBackfill data from the old table to the new table\n\nMove reads from the old table to the new table\n\nThere are three keys to backfilling safely: batching, throttling, and running it outside a transaction.\n\nDown Migrations / Rollbacks\n\nBy default, checks are disabled when migrating down. ${PAD}`,
  },
};
const LATE = "triggers, binary log stream, ghost table", dualCell = (text, cell) => text.replace(/^\| dual write \|.*$/m, () => `| dual write | ${cell} |`);
// 두 그룹의 구절을 한 이름으로 묶어 공통 관행으로 옮긴 결과
const joined = (text) => dualCell(text, BINLOG).replace(new RegExp(`^\\| (?:${PAUSE}|${BACKFILL}) \\| [검작].*\\n`, "gm"), "").replace(/^\| M-4 .*\n/m, "").replaceAll(PAUSE, LIMITED).replace(/^- 겹치는 관행 없음: 작업.*\n/m, "")
  .replace("\n## 그룹 고유 관행", () => `\n| 관행 | 관점 | 그룹 | 출처 URL | 원문 구절 | 반대 근거 |\n|---|---|---|---|---|---|\n| ${LIMITED} | 작업 순서 | ${OST} | ${GH} | "True pause: when gh-ost throttles, it truly ceases writes on master" | ${IDLE_CELL} |\n| ${LIMITED} | 작업 순서 | ${ANK} | ${STRONG} | "There are three keys to backfilling safely: batching, throttling, and running it outside a transaction." | ${IDLE_CELL} |\n\n## 그룹 고유 관행`);
// 세션 기록을 둔 채 검사함. made: 도구를 부른 [이름, 입력]
function recorded(dir, file, ...made) {
  const project = join(dir, "config", "projects", "p");
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, "s-1.jsonl"), [["WebFetch", { url: GH, prompt: "p" }], ...made].map(([name, input]) => JSON.stringify({ message: { content: [{ type: "tool_use", id: name, name, input }] } })).join("\n"));
  return spawnSync(process.execPath, [script, "check", file, dir], { env: { ...ENV, CLAUDE_CONFIG_DIR: join(dir, "config"), CLAUDE_CODE_SESSION_ID: "s-1" }, encoding: "utf8" });
}
// 묻는 것에 모두 답하며 글이 나올 때까지 검사함. 방법의 줄은 hit(구절) 이 낸 칸으로 답함. { r, seen: 나온 글들 }
function toEnd(dir, check, hit = (q) => [q.split(" ").slice(0, 3).join(" "), "다름"]) {
  const seen = [];
  for (let i = 0; i < 25; i += 1) {
    touched(dir);
    const r = check(), out = r.stdout;
    seen.push(out);
    if (r.status === 0) return { r, seen };
    hitsAll(out).forEach((h) => more(dir, [h.id, ...hit(h.quote)]));
    if (/^관행 \d+줄이 글의 뜻과/.test(out)) { readRows(dir, out); [...out.matchAll(/^ {2}뜻은 다시 묻지 않음\.[^\n]*: ([0-9a-f]{6}) \|/gm)].forEach(([, id]) => more(dir, [id, "같음"])); }
    if (/^공통 관행 1개의 구절들이/.test(out)) more(dir, [idsIn(out)[0], "throttles", "throttling", "같음"]);
    pairsIn(out).forEach((p) => more(dir, differ(p)));
  }
  assert.fail(`끝나지 않음\n${seen.pop()}`);
}
const hitsAll = (out) => [...out.matchAll(/^([0-9a-f]{6}) \| (.+) \| (https:\S+)\n(?: {2}앞: .*\n)? {2}구절: (.*)$/gm)].map(([, id, group, url, quote]) => ({ id, group, url, quote }));

test("검색을 한 번도 하지 않은 조사는 두 번까지 검색을 청하고, 끝내 하지 않으면 스크립트가 하지 않음으로 적음", () => withPages(joined(RAILS.text), ({ dir, file }) => {
  const first = recorded(dir, file);
  assert.equal(first.status, 1);
  assert.match(first.stdout, /^고칠 것 1개[^\n]*\n- 한계: 이 대화의 기록에 웹 검색이 한 번도 없음\. 지금 검색 도구로[^]*실행함: node /);
  const { r, seen } = toEnd(dir, () => recorded(dir, file)), answer = sent(r.stdout), text = readFileSync(file, "utf8");
  assert.equal(seen.filter((s) => s.includes("웹 검색이 한 번도 없음")).length, 1, "모두 두 번");
  assert.match(answer, /\n- 웹 검색: 하지 않음\(이 대화의 기록에 검색한 것이 없음\)(?:\n|$)/);
  assert.equal(text.match(/\| 찾지 않음\(이 대화에서 검색하지 않음\) \|/g).length, 2);
  assert.doesNotMatch(text, /못 함\. |시간 제약/);
  assert.equal(sent(recorded(dir, file).stdout), answer, "되풀이해도 같음");
}, RAILS.pages));

test("검색했으면 하지 않았다는 줄과 까닭을 고치게 하고, 기록을 볼 수 없으면 막지 않음", () => withPages(joined(RAILS.text), ({ dir, file, check }) => {
  for (const made of [["WebSearch", { query: "gh-ost incident" }], ["WebFetch", { url: "https://s.example/html/?q=gh-ost+incident", prompt: "p" }]]) {
    const r = recorded(dir, file, made);
    assert.match(r.stdout, /^고칠 것 2개[^]*\n- 공통 관행 1, 2번째 줄: 검색을 했는데 반대 근거를 "찾지 않음" 으로 적음\.[^]*\n- 한계: "웹 검색" 줄에 검색하지 않았다고 적었는데 이 대화에서 검색한 기록이 있음/);
  }
  assert.doesNotMatch(check().stdout, /^고칠 것/, "기록이 없음");
  const said = (line, made) => review(swap("- 웹 검색: 됨", `- 웹 검색: ${line}`), [], { searches: () => made }).problems.join("\n");
  for (const ok of ["됨. 검색 결과에서 여러 글을 봤으나 근거로 쓰지 않았다", "됨. 그룹은 검색 결과에서 고르지 않고 주소를 직접 읽음", "일부 못 함, HTTP 429"]) assert.equal(said(ok, ["gh-ost replica test incident"]), "", ok);
  for (const no of ["일부 못 함. 검색 도구(WebSearch)는 쓰지 않았고 가져오기는 됨", "못 함. 검색은 하지 않고 1차 자료 쪽만 열었음", "이번 실행에서 WebSearch 는 쓰지 않음", "하지 않음"]) {
    assert.match(said(no, ["gh-ost replica test incident"]), /^한계: "웹 검색" 줄에 검색하지 않았다고/, no);
    assert.equal(said(no, null), "", no);
  }
  const cell = (why) => review(swap("찾지 못함(gh-ost replica test incident)", `찾지 않음(${why})`), [], { searches: () => ["zero downtime"] }).problems.length;
  for (const no of ["이번 실행에서 반대 근거 검색을 하지 않음", "이번 실행에서 검색 생략", "시간 제약", "WebSearch 를 쓰지 않음", "이번 조사의 반대 근거 검색은 전환 검증과 로그 복제 항목에 한정함", "같은 관행의 반대 사례는 이번 조사 범위 밖"]) assert.equal(cell(no), 1, no);
  for (const ok of ["검색이 봇 확인 쪽을 냄", "검색 도구가 시간 초과 오류를 냄"]) assert.equal(cell(ok), 0, ok);
  assert.match(said("모름", null), /도구가 낸 오류를 적은 줄이 없음/);
}, RAILS.pages));

test("구절을 다른 관점의 줄로 옮긴 것은 뺀 것이 아니고, 까닭은 한계에 정말 있을 때만 한계에 있다고 함", () => withPages(RAILS.text, ({ dir, file, check, edit }) => {
  edit("write to both tables", "write to both tables, two stores");
  toEnd(dir, check);
  writeFileSync(file, joined(RAILS.text));
  const { r } = toEnd(dir, check);
  assert.match(readFileSync(file, "utf8"), /\| GitHub \(gh-ost\) \| 있음 \| 옮긴 구절 없음 \| 옮긴 구절 없음 \| 옮긴 구절 없음 \| 있음 \| 옮긴 구절 없음 \|/);
  assert.doesNotMatch(sent(r.stdout), /찾았으나 뺌/);
  const drop = { group: OST, first: PAUSE, views: ["검토와 검증"] }, end = (line) => review(joined(RAILS.text).replace(IDLE_LINE, `${IDLE_LINE}\n${line}`), [], {}, [drop]);
  assert.deepEqual([end("").dropped, end("").bare], [[], [[OST, ["검토와 검증"]]]]);
  assert.deepEqual([end(`- 뺀 관행: ${PAUSE} (${OST}): 도구의 기능 설명임`).dropped, end(`- 뺀 관행: ${BINLOG} (${OST}): 다른 것임`).dropped], [[[OST, ["검토와 검증"]]], []]);
}, RAILS.pages));

test("찾기 전에 바꾼 말도 찾고, 그 말이 든 줄이 있으면 새로 넣을 줄만 보임. 말을 바꿔 다시 세지 않음", () => withPages(RAILS.text, ({ dir, file, check, edit }) => {
  assert.match(check().stdout, /^고칠 것 1개[^\n]*\n- 분야의 중심 방법 2번째 줄: [^\n]*지금 센 말: 2번째 줄 "double writing", "write to both tables"\./);
  writeFileSync(file, dualCell(RAILS.text, `자료 못 찾음(찾은 말: ${LATE})`));
  const ask = check().stdout, hits = hitsAll(ask), both = hits.find((h) => h.quote === "Write to both tables");
  assert.match(ask, LOOK);
  assert.equal(both?.group, ANK, ask);
  assert.match(ask, /\n- "다름": 얻는 것이 비슷해도 하는 방식이 다름/);
  hits.forEach((h) => more(dir, [h.id, ...(h === both ? ["Write to both", "같음"] : /ceases writes/.test(h.quote) ? ["ceases writes", "다름"] : ["asynchronously applies them", "같음"])]));
  const take = check().stdout;
  assert.match(take, /방법 "dual write":\n"그룹 고유 관행" 표에 넣을 줄:\n[^\n]*\n\| <이름> \| <관점> \| strong_migrations \(ankane\) \| [^\n]* \| "Write to both tables" \|\n\n/);
  assert.ok(!take.includes(BINLOG), "이미 표에 있는 다른 일의 이름을 보이지 않음");
  // 그래도 다른 일의 이름을 방법에 이으면 그대로 지나지 않음
  writeFileSync(file, dualCell(RAILS.text, BINLOG));
  assert.match(check().stdout, /방법 "dual write":\n"그룹 고유 관행" 표에 넣을 줄:/);
  edit(`| dual write | ${BINLOG} |`, "| dual write | 두 표에 함께 씀 |");
  edit("\n## 품질 기준 후보", `| 두 표에 함께 씀 | 작업 순서 | ${ANK} | ${STRONG} | "Write to both tables" |\n\n## 품질 기준 후보`);
  assert.match(check().stdout, /^관행 5줄이 글의 뜻과/);
}, RAILS.pages));

test("꼴이 틀려 돌려보낸 뒤 방법의 칸을 다른 관행의 이름으로 바꿔도, 처음 적은 말이 든 줄을 보임. 모두 다름이면 지남", () => withPages(RAILS.text, ({ dir, file, check }) => {
  check();
  writeFileSync(file, dualCell(RAILS.text, BINLOG));
  const ask = check().stdout;
  assert.match(ask, LOOK);
  assert.deepEqual(hitsAll(ask).map((h) => h.quote), ["Write to both tables"]);
  const { r, seen } = toEnd(dir, check);
  assert.match(sent(r.stdout), /^전문가 작업 방식/);
  assert.ok(seen.length <= 4, String(seen.length));
}, RAILS.pages));

test("근거 표에 넣었다가 다름으로 가린 구절은, 방법이 다시 못 찾음이 되어도 넣으라고 하지 않음", () => withPages(dualCell(RAILS.text, "자료 못 찾음(찾은 말: rollbacks, migrating down, undo it)"), ({ dir, file, check, edit }) => {
  const roll = hitsAll(check().stdout);
  assert.ok(roll.some((h) => h.quote === "Down Migrations / Rollbacks"));
  roll.forEach((h) => more(dir, [h.id, h.quote.split(" ")[0], /Rollbacks/.test(h.quote) ? "같음" : "다름"]));
  assert.match(check().stdout, /\| <이름> \|[^\n]*"By default, checks are disabled when migrating down\." \|\n- "By default[^\n]*절 제목 "Down Migrations \/ Rollbacks" 아래의 첫 문장임/);
  const before = readFileSync(file, "utf8"), added = `| 되돌리기 경로를 둠 | 도구와 형식 | ${ANK} | ${STRONG} | "By default, checks are disabled when migrating down." |\n`;
  edit("\n## 품질 기준 후보", `${added}\n## 품질 기준 후보`);
  writeFileSync(file, dualCell(readFileSync(file, "utf8"), "되돌리기 경로를 둠"));
  const out = check().stdout, id = idOf(out, "되돌리기 경로를 둠");
  readRows(dir, out);
  writeFileSync(join(dir, "read.md"), readFileSync(join(dir, "read.md"), "utf8").replace(new RegExp(`^${id} .*$`, "m"), `${id} | 적혀 있지 않음 | 검사를 끔 | 늘 | 다름`));
  writeFileSync(file, before);
  const { r, seen } = toEnd(dir, check);
  assert.ok(!seen.some((s) => s.includes("| <이름> |")), seen[0]);
  assert.match(sent(r.stdout), /자료 못 찾은 방법: dual write\(찾은 말: [^)]*; 받은 글 3곳에서 4줄이 나왔고 읽은 4줄은 다른 일로 봄\)/);
}, RAILS.pages));

// 2026-12-29 두 세션(ea10cdce). 표의 줄과 칸은 그 결과의 것이고 원문은 그 구절의 둘레임
// Windows: 실패 표의 컬럼 제거와 "옛 데이터를 마지막에 지움" 을 짝으로 보이지 않아 "겹치는 관행 없음" 으로 나갔고, 칸 뒤에 덧붙인 설명이 찾은 말로 나감
// Rocky 8: "batch backfill" 로만 찾아 백필을 0건이라 적었고, 짝 10개를 반복문으로 "다름 | 다름 | 없음 | 다름" 이라 채웠고, 검색 세 번을 두 번이라 적음
const POST = "https://gitlab.example/post", STEPS = "https://stripe.example/online", DROP = "컬럼을 제거하면 실행 중인 인스턴스가 그 컬럼에 의존해 다운타임이 생김", LAST = "옛 데이터 모델에 의존하는 데이터를 마지막에 지운다";
const TAIL = {
  text: zero([["GitLab", POST], ["Stripe", STEPS], ["GitHub", GH]], ["작업 순서, GitLab 은 배포를, Stripe 는 이중 쓰기를 말함"],
    [["배포 후 이관으로 필요한 상태 변경을 분리한다", "작업 순서", "GitLab", "Post deployment migrations can be used to perform migrations that mutate state that an existing version of GitLab depends on."],
      ["기존 경로와 새 경로에 함께 쓰고 동기화한다", "작업 순서", "Stripe", "Dual writing to the existing and new tables to keep them in sync."],
      ["읽기 경로를 새 테이블로 바꾼다", "작업 순서", "Stripe", "Changing all read paths in our codebase to read from the new table."],
      [LAST, "작업 순서", "Stripe", "Removing old data that relies on the outdated data model."],
      ["전환 시점을 통제한다", "검토와 검증", "GitHub", "gh-ost will complete the row-copy but will not flip the tables."]])
    .replace("\n## 고른 그룹", () => "| 배치 백필 | 자료 못 찾음(찾은 말: batch backfill, keyset batches, chunked update) - 단, GitLab 은 \"Post deployment migrations can be used to perform migrations\" 로 분리를 말함 |\n\n## 고른 그룹")
    .replace(/(## 흔한 실패와 대응\n)[^#]*/, () => `## 흔한 실패와 대응\n| 실패 | 대응 | 그룹 | 출처 URL | 원문 구절 |\n|---|---|---|---|---|\n| ${DROP} | 새 버전을 먼저 배포하고 이관은 나중에 실행 | GitLab | ${POST} | "This requires downtime as a GitLab instance depends on this column being present while it's running." |\n\n`),
  pages: {
    [POST]: `${PAD}\n\nPost deployment migrations can be used to perform migrations that mutate state that an existing version of GitLab depends on. For example, say you want to remove a column from a table. This requires downtime as a GitLab instance depends on this column being present while it's running. ${PAD}`,
    [STEPS]: `${PAD}\n\nDual writing to the existing and new tables to keep them in sync.\n\nChanging all read paths in our codebase to read from the new table.\n\nRemoving old data that relies on the outdated data model.\n\nWe\u2019ll then backfill missing data to the new store so the two stores hold identical information. ${PAD}`,
    [GH]: `${PAD}\n\ngh-ost will complete the row-copy but will not flip the tables. ${PAD}`,
  },
};

test("찾은 말은 괄호 안의 것만 세고, 두 낱말의 말로 0건이면 그 가운데 한 낱말이 든 줄을 보임", () => withPages(TAIL.text, ({ dir, check }) => {
  const out = check().stdout;
  assert.match(out, LOOK);
  assert.deepEqual(hitsAll(out).map((h) => h.quote), ["We\u2019ll then backfill missing data to the new store so the two stores hold identical information."], out);
  const { r } = toEnd(dir, check);
  assert.match(sent(r.stdout), /배치 백필\(찾은 말: batch backfill, keyset batches, chunked update; 낱말 하나로는 backfill; 받은 글 3곳에서 1줄이 나왔고 읽은 1줄은 다른 일로 봄\)/);
}, TAIL.pages));

test("한 낱말로 찾기: 여러 낱말의 말이 걸리면 그 낱말로는 찾지 않고, 흔한 낱말보다 드문 낱말을 먼저 봄. 낱말이 아예 없을 때만 0건임", () => {
  const find = (text, ...words) => findWords([{ group: "A", url: "https://a.example/1", text }], words, true), table = Array.from({ length: 20 }, (_, i) => `The table number ${i} is updated nightly.`).join("\n\n");
  assert.deepEqual(find(`${table}\n\nWe backfill missing rows.`, "chunked update", "table backfill").alone, ["backfill"]);
  const only = find(table, "chunked update");
  assert.deepEqual([only.total, only.alone, only.hits.length], [20, ["update"], 5], "흔한 낱말뿐이어도 0건이라 하지 않음");
  assert.deepEqual(find("We copy data in bulk. The data is large.", "copy data").alone, []);
  assert.equal(find("We copy rows at night.", "batch backfill", "keyset batches").total, 0);
  const crowd = find(`${Array.from({ length: 9 }, (_, i) => `Route ${i} is a parallel run.`).join("\n\n")}\n\nThe cutover takes one second.`, "parallel run", "blue-green cutover");
  assert.ok(crowd.hits.length === 5 && crowd.hits.some((h) => /cutover/.test(h.quote)), "자리를 남김");
});

test("실패 표의 줄과 관행의 줄이 같은 일을 말하면 짝으로 보이고, 다름이어도 두 칸은 구절의 낱말이어야 함", () => withPages(TAIL.text, ({ dir, check }) => {
  hitsAll(check().stdout).forEach((h) => more(dir, [h.id, "backfill missing data", "다름"]));
  const asked = toPairs(dir, check).stdout, pairs = pairsIn(asked);
  assert.match(asked, ASKS);
  for (const other of [DROP, "배포 후 이관으로"]) assert.ok(pairs.some((p) => [p.one, p.two].some((s) => s.includes(LAST)) && [p.one, p.two].some((s) => s.includes(other))), `${other}\n${asked}`);
  pairs.forEach((p) => more(dir, [p.id, "다름", "다름", "없음", "다름"]));
  const back = check();
  assert.equal(back.status, 1);
  assert.match(back.stdout, new RegExp(`적은 줄에 고칠 것 ${pairs.length}개:\\n- [0-9a-f]{6}: 1번 칸\\("다름"\\)이 1번 구절에 없음, 2번 칸\\("다름"\\)이 2번 구절에 없음\\. "다름" 이어도`));
  pairs.forEach((p) => more(dir, differ(p)));
  assert.doesNotMatch(check().stdout, /짝/, "정말 다르면 0건도 지남");
}, TAIL.pages));

test("한계에 적은 검색 횟수가 기록과 다르면 그 횟수를 빼고, 맞거나 기록이 없으면 그대로 둠", () => {
  const made = ["one", "two", "three failure"].map((query) => ["WebSearch", { query }]);
  for (const [line, want] of [["됨. 검색 두 번 했으며 결과는 독립 블로그 위주였음", "됨. 검색 했으며 결과는 독립 블로그 위주였음"], ["됨. 2회 검색함", "됨. 검색함"], ["됨. 검색 세 번 했음", "됨. 검색 세 번 했음"], ["됨. 검색어 두 번째 것은 결과가 적음", "됨. 검색어 두 번째 것은 결과가 적음"]]) {
    withPages(TAIL.text.replace("- 웹 검색: 됨", `- 웹 검색: ${line}`), ({ dir, file, check }) => {
      assert.ok(sent(toEnd(dir, () => recorded(dir, file, ...made)).r.stdout).split("\n").includes(`- 웹 검색: ${want}`), line);
      if (line.includes("두 번 했")) { writeFileSync(file, readFileSync(file, "utf8").replace(/^- 웹 검색: .*$/m, `- 웹 검색: ${line}`)); assert.ok(sent(check().stdout).includes(line), "기록이 없음"); }
    }, TAIL.pages);
  }
});

// 2026-12-28 Windows 의 Claude Code 세션(196w): 공통 관행이 이미 둘이라 짝을 묻지 않았고, 이름까지 같은 두 그룹의 줄이 "그룹 고유 관행" 으로 나감
const LAG = "복제 지연이 임계값을 넘으면 복사를 멈춘다", PERC = "Percona Toolkit 유지 조직", GHT = "GitHub gh-ost 팀", STR = "Stripe 엔지니어링", PT = "https://percona.example/ptosc", THR = "https://gh.example/throttle";
const NEWT = "원본을 바로 바꾸지 않고 새 구조에서 옮긴다", SWAP = "전환은 원자적 이름 교체로 한다";
const NAMED = {
  text: zero([[PERC, PT], [GHT, THR], [STR, STRIPE]], [], [[LAG, "품질 기준", PERC, "Pause the data copy until all replicas’ lag is less than this value."], [LAG, "품질 기준", GHT, "any controlled replica lagging more than this value will cause throttling to kick in."],
    ["쓰기는 기존 저장소와 새 저장소 모두에 한다", "작업 순서", STR, "All new writes should update both stores."]]).replace(/^\| M-2 .*\n/m, "").replace("| M-3 |", "| M-2 |").replace("\n\n## 한계", () => `\n| M-3 | ${NEWT} | 적용 | 새 구조부터 만듦 |\n| M-4 | ${SWAP} | 적용 | 이름을 바꿔 전환함 |\n\n## 한계`)
    .replace("\n## 그룹 고유 관행", () => `| 관행 | 관점 | 그룹 | 출처 URL | 원문 구절 | 반대 근거 |\n|---|---|---|---|---|---|\n${[[NEWT, "작업 순서", PERC, PT, "works by creating an empty copy of the table to alter"], [NEWT, "작업 순서", STR, STRIPE, "We begin the migration by creating a new database table."],
      [SWAP, "검토와 검증", GHT, THR, "the tables are swapped atomically"], [SWAP, "검토와 검증", PERC, PT, "it uses an atomic RENAME TABLE operation"]].map(([n, v, g, u, q]) => `| ${n} | ${v} | ${g} | ${u} | "${q}" | 찾지 않음(검색이 오류를 냄) |`).join("\n")}\n\n## 그룹 고유 관행`),
  pages: { [STRIPE]: STRIPE_PAGE, [PT]: `${PAD}\n\nThe tool works by creating an empty copy of the table to alter.\n\nPause the data copy until all replicas’ lag is less than this value.\n\nThen it uses an atomic RENAME TABLE operation to rename both. ${PAD}`,
    [THR]: `${PAD}\n\nThis means any controlled replica lagging more than this value will cause throttling to kick in.\n\nHere the tables are swapped atomically. ${PAD}` },
};

test("이름이 같고 그룹이 다른 줄이 그룹 고유 관행에 있으면, 공통 관행이 이미 둘이어도 옮길 줄을 보임", () => withPages(NAMED.text, ({ dir, file, check, edit }) => {
  const r = check(), lines = r.stdout.match(new RegExp(`^ {2}\\| ${LAG} \\|.*$`, "gm"));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^고칠 것 1개[^\n]*\n- 그룹 고유 관행 1, 2번째 줄: 이름이 같은 관행이 다른 그룹에도 있음: "복제 지연이/);
  assert.deepEqual(lines.map((l) => [l.split(" | ")[3], l.endsWith('" | <반대 근거> |')]), [[PERC, true], [GHT, true]]);
  for (const l of NAMED.text.match(new RegExp(`^\\| ${LAG} \\|.*\\n`, "gm"))) edit(l, "");
  edit("\n\n## 그룹 고유 관행", `\n${lines.map((l) => l.trim().replace("<반대 근거>", "찾지 않음(검색이 오류를 냄)")).join("\n")}\n\n## 그룹 고유 관행`);
  readRows(dir, check().stdout);
  const ask = check().stdout, id = idOf(ask, LAG);
  assert.match(ask, /^공통 관행 3개의 구절들이/);
  // 견주어 다르다고 적고 이름을 둔 채 되돌려 놓으면 다시 옮기라고 하지 않음
  idsIn(ask).filter((i) => i !== id).forEach((i) => more(dir, [i, ...(i === idOf(ask, NEWT) ? ["creating an empty copy", "creating a new"] : ["swapped atomically", "atomic RENAME"]), "같음"]));
  more(dir, [id, "Pause", "throttling", "다름"]);
  writeFileSync(file, NAMED.text);
  const done = check();
  assert.equal(done.status, 0, done.stdout);
  assert.doesNotMatch(sent(done.stdout), /이름이 같은 관행/);
}, NAMED.pages));

test("같은 이름의 줄을 끝내 옮기지 않아도 끝나고, 그 사실이 한계에 남음. 공통 관행 표에 이미 있는 이름이면 그 줄만 보임", () => withPages(NAMED.text, ({ dir, check, edit }) => {
  let r = check(), times = 1;
  for (; r.status === 1 && times < 20; times += 1) {
    if (/^관행 \d+줄이/.test(r.stdout)) readRows(dir, r.stdout);
    touched(dir);
    r = check();
  }
  assert.ok(r.status === 0 && times <= 14, String(times));
  assert.match(sent(r.stdout), /- 검사에서 걸린 채 남은 것: 그룹 고유 관행 1, 2번째 줄: 이름이 같은 관행이 다른 그룹에도 있음: "복제 지연이 임계값을 넘으면 복사를 멈춘다"\n/);
  assert.equal(sent(check().stdout), sent(r.stdout));
  const rows = [["공통 관행", "GitLab"], ["공통 관행", "GitHub"], ["그룹 고유 관행", "Stripe"], ["그룹 고유 관행", "GitLab"]].map(([table, group]) => ({ table, group, first: "먼저 시험" }));
  assert.deepEqual(sameNamed([], rows).map((s) => s.rows), [[rows[2]]]);
  assert.deepEqual(sameNamed([], rows.slice(3)), []);
}, NAMED.pages));

// 2026-12-28 Rocky 8 의 Claude Code 세션(202r): 공통 관행으로 옮긴 줄을 그룹 고유 관행에도 두고, 적용 항목 둘이 같은 구절을 가리킨 채 지남
const TWICE = GOOD.replace("| 네 단계 이관 | 작업 순서 |", '| 시험은 복제본에서 | 도구와 형식 | GitLab | https://b.example/gl | run on a clone |\n| 네 단계 이관 | 작업 순서 |').replace("\n\n## 한계", "\n| M-3 | 시험은 복제본에서 | 적용 | 매일 돌림 |\n\n## 한계");
test("같은 원문 구절이 공통과 고유 두 표에 있거나 적용 항목 둘이 같은 구절을 가리키면 걸리고, 끝내 고치지 않으면 답에 남음", () => {
  const said = (text) => review(text).problems;
  assert.deepEqual(said(TWICE).map((p) => p.split(". ")[0]), ['그룹 고유 관행 1번째 줄: 같은 원문 구절이 "공통 관행" 표에도 있음: "시험은 복제본에서"', "계획 적용 항목 M-1, M-3: 같은 원문 구절을 근거로 씀"]);
  assert.match(said(TWICE)[0], /적용 항목을 "복제본에서 먼저 시험" 로 고침/);
  assert.equal(said(TWICE.replace(/^\| 시험은 복제본에서 .*\n/m, "").replace("| M-3 | 시험은 복제본에서 |", "| M-3 | 지연 급증 |")).length, 0);
  assert.equal(said(TWICE.replace("| run on a clone |\n", "| rehearse every day |\n")).length, 0, "다른 문장을 옮김");
  withPages(TWICE.replace("까닭(전제 1): 팀이 5명뿐임", "까닭: 네 단계 대신 세 단계로 대체"), ({ dir, check }) => {
    const { r, seen } = toEnd(dir, check);
    assert.ok(seen.filter((o) => /^고칠 것/.test(o)).length === 5 && seen.length <= 13, String(seen.length));
    for (const left of ["계획 적용 항목 M-1, M-3: 같은 원문 구절을 근거로 씀", '계획 적용 항목 2번째 줄: "조정" 인데 이 작업의 어느 전제 때문에 바꿨는지 없음']) assert.ok(`${sent(r.stdout)}\n`.includes(`- 검사에서 걸린 채 남은 것: ${left}\n`), `${left}\n${r.stdout}`);
    assert.equal(sent(check().stdout), sent(r.stdout), "되풀이해도 같음");
  });
});

test("까닭의 전제 번호를 그 전제의 글로 바꿔 답에 넣고, 되풀이해도 같음. 전제는 ; 이 있으면 그것으로 나눔", () => inDir((file) => {
  writeFileSync(file, GOOD.replace("5명, 사내(가정)", "가정: 5명, 2교대; 사내(외주 없음); 엔진 미정. 가정").replace("까닭(전제 1): 팀이 5명뿐임", "까닭(전제 1, 3): 손이 모자람"));
  const r = run("check", file);
  assert.equal(r.status, 0, r.stdout);
  assert.match(sent(r.stdout), /\| 세 단계로 줄임\. 까닭\(전제: 5명, 2교대 \/ 엔진 미정\): 손이 모자람 \|/);
  assert.equal(run("check", file).stdout, r.stdout);
}));

// 2026-12-28 Windows 의 Claude Code 세션(202w): 이중 쓰기의 실패를 검색해 놓고 그 관행에는 찾지 않았다고 적음
test("검색을 했으면 찾지 않음을 돌려보내며 검색한 말을 보이고, 검색 도구의 오류일 때만 받음", () => {
  const made = ["gh-ost online schema migration", "dual write migration why dual writes fail", "curl https://s.example/?q=x"];
  const said = (cell, list = made) => review(swap("찾지 못함(gh-ost replica test incident)", cell), [], { searches: () => list }).problems.join("\n");
  assert.match(said("찾지 않음(이번 조사의 반대 근거 검색은 전환 검증과 로그 복제 항목에 한정함)"), /^공통 관행 1번째 줄: 검색을 했는데 반대 근거를 "찾지 않음" 으로 적음\.[^\n]*검색한 말: "dual write migration why dual writes fail"\. 이 가운데[^\n]*$/);
  for (const ok of ["찾지 못함(dual write migration why dual writes fail)", "찾지 않음(검색 도구가 HTTP 429 를 냄)"]) assert.equal(said(ok), "", ok);
  assert.equal(said("찾지 않음(범위 밖)", null), "", "기록을 볼 수 없음");
});

// 2026-12-28 세션 셋(217mx, 217w, 217r): 확인 쪽만 온 검색을 옳게 적은 칸이 돌려보내져 거짓이 되고, 첫 자료 찾기 검색과 한 번의 검색이 여러 관행의 반대 근거가 됨
test("반대 근거의 검색은 결과를 보았고 쪽을 연 뒤에 한 것만 셈. 확인 쪽을 받아 찾지 않음으로 적은 칸은 돌려보내지 않음", () => {
  // 막힌 검색이 있는 견본은 한계의 줄도 그에 맞춤
  const said = (cell, hunt, made = hunt.words ?? []) => review(swap("찾지 못함(gh-ost replica test incident)", cell).replace("- 웹 검색: 됨", hunt.blocked ? "- 웹 검색: 일부 못 함(확인 페이지)" : "- 웹 검색: 됨"), [], { searches: () => made, hunt: { words: [], counter: [], blocked: [], unread: [], ...hunt } }).problems.join("\n");
  const first = { words: ["zero downtime blog"], blocked: ["replica incident"] };
  for (const hunt of [{ blocked: ["zero downtime"] }, first]) assert.equal(said("찾지 않음(Google이 JavaScript 확인 페이지를 반환함)", hunt), "");
  assert.match(said("찾지 않음(범위 밖)", { words: ["a b", "c issue"], counter: ["c issue"], blocked: ["e f"] }), /^공통 관행 1번째 줄: 검색을 했는데[^\n]*검색한 말: "c issue"\. 이 가운데/);
  // 251mx: 결과를 보았는지 가릴 수 없는 검색뿐이면 결과가 없었다는 칸을 받고, 고치라고 할 때는 확인 쪽을 받은 때의 칸도 보임
  const vague = { words: ["c issue"], counter: ["c issue"], vague: ["c issue"] };
  for (const cell of ["찾지 않음(검색 쪽에 읽을 결과가 없었음)", "찾지 않음(확인 페이지)", "찾지 못함(c issue)"]) assert.equal(said(cell, vague), "", cell);
  assert.match(said("찾지 않음(시간 제약)", vague), /^공통 관행 1번째 줄: 검색을 했는데[^\n]*시간 제한은 없음\. 그 관행이 실패한 사례를 지금 한 번 검색해/);
  assert.equal(said("찾지 않음(확인 페이지)", { words: ["c issue"], counter: ["c issue"], blocked: ["e f"] }), "");
  assert.match(said("찾지 않음(범위 밖)", { words: ["c issue"], counter: ["c issue"] }), /결과 대신 확인 쪽만 왔을 때만 적음: "찾지 않음\(<도구가 낸 오류>\)", "찾지 않음\(봇 확인 쪽: <그 쪽의 글>\)"$/);
  assert.match(said("찾지 않음(범위 밖)", { words: ["zero downtime blog"] }), /^공통 관행 1번째 줄: 검색을 했는데[^\n]*시간 제한은 없음\. 그 관행이 실패한 사례를 지금 한 번 검색해/, "첫 자료를 찾은 검색을 보이지 않음");
  assert.match(said("찾지 못함(replica incident)", first), /^공통 관행: 검색이 봇 확인 쪽이나 오류를 내 결과가 없었는데 "찾지 못함" 으로 적음: "replica incident"\. "찾지 않음\(봇 확인 쪽: [^\n]*$/);
  assert.match(said("찾지 못함(검색어: zero downtime blog; 1차 사례 없음)", first), /^공통 관행: 첫 자료를 찾은 검색을 반대 근거로 적음: "zero downtime blog"\. [^\n]*지금 한 번 검색해 결과를 적음\([^)]*\)$/);
  const one = "| run on a clone | 검토와 검증 | GitHub | https://a.example/new | \"test on a replica\" | 찾지 못함(gh-ost replica test incident) |\n";
  const twice = GOOD.replace("\n## 그룹 고유 관행", () => `${one}${one.replace("GitHub", "GitLab")}\n## 그룹 고유 관행`), reused = (made) => review(twice, [], { searches: () => made }).problems.filter((p) => /검색 한 번\(/.test(p)).length;
  assert.deepEqual([reused(["gh-ost replica test incident"]), reused(null), reused([])], [1, 1, 0], "주소 없이 검색어만 적은 칸");
});

// 2026-12-28 Rocky 8 의 세션(220r): 하지 않은 검색어를 돌려보내자 문서를 찾은 검색어로 바꿔 적고, 한계와 답에 "실패 사례(검색했으나 찾지 못함)" 라고 함
test("반대 근거와 한계: 실패나 문제를 찾은 말이 든 검색만 반대 근거의 검색으로 받고, 없으면 칠 검색어를 냄", () => {
  const docs = "Debezium documentation snapshot streaming change data capture initial snapshot incremental", other = "gh-ost cut-over failure issue";
  const said = (cell, ...made) => review(swap("찾지 못함(gh-ost replica test incident)", cell), [], { searches: () => made }).problems.join("\n");
  assert.match(said(`찾지 못함(검색어: ${docs})`, docs, other), /^공통 관행: 자료를 찾은 검색을 반대 근거로 적음: "Debezium documentation [^\n]*검색함?[^\n]*: "Debezium snapshot streaming change data failure problem issue"$/);
  assert.match(said("찾지 못함(무중단 이관 방법)", "무중단 이관 방법"), /: "무중단 이관 방법 실패 문제 사고"$/, "무중단은 중단이 아님");
  for (const ok of ["Debezium snapshot pitfalls", "why we abandoned dual writes", "이중 쓰기 장애 회고", "gh-ost postmortem", "CREATE INDEX CONCURRENTLY invalid index lock risk", "throttling adverse result"]) assert.equal(said(`찾지 못함(${ok})`, ok), "", ok);
  const shell = `curl --fail -sSL "https://s.example/?q=x" ${docs}`;
  assert.match(said(`찾지 못함(${docs})`, shell), /^공통 관행: 자료를 찾은 검색을/, "명령의 --fail 은 검색한 말이 아님");
  assert.equal(said(`찾지 못함(${other})`, `curl "https://s.example/?q=" ${other}`), "");
  const limit = (line, made, hunt) => review(swap("- 웹 검색: 됨", `- 웹 검색: 됨\n- ${line}`), [], { searches: () => made, hunt }).problems.filter((p) => /^한계: 실패 사례를/.test(p)), own = ["gh-ost replica test incident"];
  const line = "열지 않은 1차 자료: GitLab 의 롤백 절차(글에 없음), Stripe 의 실패 사례(검색했으나 찾지 못함)";
  assert.match(limit(line, own).join("\n"), /^한계: 실패 사례를 검색했다고 적었으나 이 대화에 그런 검색이 없음: "Stripe 의 실패 사례\(검색했으나 찾지 못함\)"\. 지금 "Stripe failure problem issue" 를 검색해 [^\n]*"검색하지 않음" 으로 고침$/);
  assert.equal(limit(line, [...own, "Stripe online migrations overview"]).length, 1, "그 그룹의 자료만 찾음");
  for (const made of [[...own, "Stripe migration incident"], null]) assert.deepEqual(limit(line, made), []);
  assert.deepEqual(limit(line, own, { words: own, counter: own, blocked: ["stripe outage"], unread: [] }), [], "결과가 막힌 검색도 한 것임");
  assert.equal(limit("반대 사례는 검색했으나 없음", ["zero downtime guide"]).length, 1, "그룹을 말하지 않음");
  assert.deepEqual(limit("반대 사례는 검색했으나 없음", own), []);
  for (const ok of ["Stripe 의 실패 사례는 검색하지 않음", "Stripe 의 다른 글을 검색했으나 열지 않음", "검사에서 걸린 채 남은 것: Stripe 의 실패 사례를 검색했다고 적음"]) assert.deepEqual(limit(ok, own), [], ok);
});

// 2026-12-28 Windows 의 세션(220w)
test("자료가 없다는 말만 적은 줄은 지우라고 하고, 그 말을 관행의 이름으로 보이지 않음. 찾은 말은 검색 결과가 아니라고 함", () => {
  const quality = "| 잠금 100ms 이하 | GitLab | https://b.example/gl | \"under 100ms\" |", find = (text) => review(text).problems;
  for (const empty of ["| 자료 못 찾음: 수치 기준은 세 그룹 본문에 없음 | - | - | - |", "| 수치 기준 없음 | | | |"]) {
    const got = find(swap(quality, empty)).filter((p) => p.startsWith("품질 기준 후보"));
    assert.equal(got.length, 1, got.join("\n"));
    assert.match(got[0], /^품질 기준 후보 1번째 줄: 자료가 없다는 말만 적은 줄임\. 이 줄을 지움\./);
    const names = find(swap(quality, empty).replace("| 나눠 옮기기 | 네 단계 이관 |", "| 나눠 옮기기 | 있음 |")).find((p) => /아래 표의 이름: /.test(p));
    assert.ok(names.includes('"네 단계 이관"') && !/수치 기준/.test(names), names);
  }
  assert.deepEqual(find(swap(`${quality}\n`, "")).filter((p) => p.startsWith("품질 기준 후보")), [], "머리만 있는 표");
  assert.deepEqual(find(swap("잠금 100ms 이하", "잠금 없음")), [], "이름에 없음이 든 진짜 기준");
  assert.match(find(swap("찾은 말: rollback, revert, undo the switch", "찾은 말: rollback")).join("\n"), /찾은 말은 웹 검색의 결과가 아니라 그 일을 부르는 다른 영어 말이므로, 따로 검색하지 않고 아는 대로 적음/);
});

test("한계: 원문을 받은 그룹을 검색 결과로만 보았다고 하거나, 표에 있는 방법을 표에 없다고 한 줄을 돌려보냄", () => {
  const with_ = (line, got = () => true) => review(RAILS.text.replace(IDLE_LINE, () => `${IDLE_LINE}\n${line}`), [], { got }).problems.filter((p) => /검색 결과로만 본 것으로|없다고 적음/.test(p));
  const glimpse = "- GitHub 의 원문 구절은 검색 결과 단편이라 세부 확인이 더 필요함";
  assert.match(with_(glimpse).join("\n"), /^한계: 근거의 원문을 모두 받은 그룹을 검색 결과로만 본 것으로 적음: "[^\n]*GitHub 의 근거는 https:[^\n]*이 말을 지움/);
  assert.deepEqual(with_(glimpse, () => false), [], "받은 원문이 없음");
  const method = RAILS.text.replace(/^\| dual write \|/m, "| 배치 백필과 재개 |").replace(IDLE_LINE, () => `${IDLE_LINE}\n- 모델 지식(미확인): 단계 분리, 배치 백필 방식 등 위 표에 없는 일반 관행`);
  const absent = (cell) => review(method.replace(/^(\| 배치 백필과 재개 \|).*$/m, (_, head) => `${head} ${cell} |`), []).problems.filter((p) => /없다고 적음/.test(p));
  assert.match(absent(BINLOG).join("\n"), /^한계: 근거 표에 관행이 있는 방법을 없다고 적음: "배치 백필"\. 표의 관행: /);
  assert.deepEqual(absent("자료 못 찾음(찾은 말: backfill, batch copy, chunked copy)"), [], "정말 못 찾은 방법");
  for (const ok of ["- 열지 않은 1차 자료: GitHub 의 복제 글(검색 결과로만 봄)", "- 검사에서 걸린 채 남은 것: GitHub 를 검색 결과로만 본 것", "- 배치 백필의 실패 사례를 1차 자료에서 찾지 못함", "- 검색 결과로 나온 2차 글은 근거로 쓰지 않음"]) assert.deepEqual(with_(ok), [], ok);
});

// 2026-12-28 Rocky 8 의 Claude Code 세션(267ra)의 한계. 연 Stripe 글의 한 편이 바로 그 내용이고, 스크립트는 같은 한계에 "받은 글이 말한다고 적고 근거 표로 옮기지 않음" 이라 적었다
const DENIAL = "방법마다 1차 자료 근거는 세 그룹 가운데 1~2곳뿐이며, 롤백과 읽기 전환 뒤 이전 저장소 정리에 대한 1차 자료는 찾지 못했다.";
const DENIAL_LINE = `- 그룹 3곳 확보(Stripe, GitLab, GitHub). ${DENIAL}`, NOT_MOVED = "롤백과 읽기 전환 뒤 이전 저장소 정리: 근거 표에 옮긴 구절이 없음(연 글에 없다는 뜻이 아님)";
const CUTOVER = { method: "cutover and rollback", words: ["cutover and rollback", "read switch", "source of truth", "rollback until the end", "traffic switch"] };
const AT = (...urls) => urls.map((url) => ({ group: "Stripe", url })), PART4 = "https://stripe.com/blog/online-migrations";
const denied = (line, methods = [CUTOVER]) => claims.lackingClaims(line, methods, ["Stripe", "GitLab", "GitHub"]);

test("자료가 없다고 손으로 적은 한계: 표의 못 찾은 방법이 아니면 그대로 옮길 문장을 줌", () => {
  assert.deepEqual(denied(DENIAL_LINE), [{ said: DENIAL, about: "롤백과 읽기 전환 뒤 이전 저장소 정리" }]);
  assert.ok(claims.lackingSay(denied(DENIAL_LINE)[0]).includes(`이 문장으로 바꿈: "${NOT_MOVED}"`));
  assert.equal(claims.withoutClaims(`- 웹 검색: 됨\r\n${DENIAL_LINE}\r\n- ${DENIAL}\r\n`, denied(`${DENIAL_LINE}\r\n`)), "- 웹 검색: 됨\r\n- 그룹 3곳 확보(Stripe, GitLab, GitHub).\r\n- " + DENIAL + "\r\n", "줄 끝은 그대로 두고 그 문장만 뺌");
  // 다른 세션들(179r, 217w, 220w, 64wp2)의 줄
  for (const [line, about] of [["- 전체 행 대조 방식은 이번 조사에서 찾지 못함. 뒤의 말", "전체 행 대조 방식"], ["- GitHub gh-ost 의 전환 단계(cut-over)는 받은 쪽에 없어 적지 않음", "GitHub gh-ost 의 전환 단계"], ["- 배치 크기와 백필 속도 수치: 자료 못 찾음.", "배치 크기와 백필 속도 수치"], ["- 읽은 1차 자료의 한계: Stripe 블로그 본문에는 롤백 설명이 없음.", "Stripe 블로그 롤백"]]) assert.deepEqual(denied(line).map((c) => c.about), [about], line);
  for (const ok of [`- ${NOT_MOVED}`, "- cutover and rollback: 받은 글에 말하는 줄이 있으나 근거 표로 옮기지 못함", "- 읽지 못한 1차 자료: 없음", "- 열지 않은 1차 자료: Stripe 공식 글의 롤백 절차(글에 롤백 언급 없음)", "- 이중 쓰기의 실패 사례를 1차 자료에서 찾지 못함", "- 공통 관행: 세 그룹이 같은 대목으로 말한 관행을 찾지 못함", "- 세 방법은 1차 자료를 찾지 못해 \"자료 못 찾음\" 으로 둠", "- 검사에서 걸린 채 남은 것: 롤백 자료를 찾지 못함", "- 모델 지식(미확인)으로만 아는 것: 롤백 기간. 1차 자료를 찾지 못함"]) assert.deepEqual(denied(ok), [], ok);
});

test("자료가 없다고 손으로 적은 한계: 못 찾은 방법의 이름이면 받은 글에서 가린 것과 견주고, 맞는 말은 막지 않음", () => {
  const said = "- cutover and rollback 에 대한 1차 자료는 찾지 못함", state = (found, open = []) => [{ ...CUTOVER, found, open }];
  assert.deepEqual(denied(said, state([])), [], "정말 아무 글도 말하지 않음");
  assert.deepEqual(denied(said), [], "아직 가리기 전");
  assert.match(claims.lackingSay(denied(said, state(AT(PART4)))[0]), /받은 글과 어긋나는 말: [^\n]*\(https:\/\/stripe\.com\/blog\/online-migrations\)[^\n]*"cutover and rollback: 받은 글에 말하는 줄이 있으나 근거 표로 옮기지 못함"/);
  assert.match(claims.lackingSay(denied(said, state([], AT(PART4)))[0]), /가리지 못한 줄이 받은 글에 있음/);
  assert.equal(denied("- 열지 않은 1차 자료: GitLab 글. rollback 대목은 찾지 못함", state(AT(PART4))).length, 1, "다른 이름으로 시작하는 줄도 어긋나면 짚음");
  assert.deepEqual(denied("- GitLab 문서에서는 rollback 대목을 찾지 못함", state(AT(PART4))), [], "그 그룹의 글에는 없음");
  assert.equal(denied("- rollback 과 이전 저장소 정리에 대한 자료는 찾지 못함", state([])).length, 1, "표의 방법이 아닌 것이 섞임");
});

const withLimit = (line) => ONE.replace("- 웹 검색: 됨", () => `- 웹 검색: 됨\n${line}`), HONEST = "- 백필(batch backfill)에 대한 1차 자료는 찾지 못함";
test("자료가 없다고 손으로 적은 한계: 돌려보내고, 준 문장으로 바꾸면 지나가고, 끝내 두면 그 문장만 빼고 한계에 남김", () => {
  withPages(withLimit(DENIAL_LINE), ({ dir, file, check }) => {
    const first = check();
    assert.equal(first.status, 1);
    assert.match(first.stdout, /^고칠 것 1개[^\n]*\n- 한계: 연 글에 정말 없는지 확인하지 않은 말: /);
    const { r, seen } = toEnd(dir, check), answer = sent(r.stdout);
    assert.equal(seen.filter((s) => s.includes("확인하지 않은 말: ")).length, 1, "모두 두 번");
    assert.match(answer, /\n- 그룹 3곳 확보\(Stripe, GitLab, GitHub\)\.\n/);
    assert.match(answer, /\n- 검사에서 걸린 채 남은 것: 한계에 자료가 없다고 손으로 적은 문장 1개를 뺌: 연 글에 정말 없는지 확인하지 않은 말임\(롤백과 읽기 전환 뒤 이전 저장소 정리\)/);
    assert.doesNotMatch(readFileSync(file, "utf8"), /찾지 못했다/);
  }, LACK.pages);
  withPages(withLimit(`- ${NOT_MOVED}`), ({ dir, check }) => {
    const { r, seen } = toEnd(dir, check);
    assert.ok(seen.every((s) => !s.includes("고칠 것")), "준 문장은 다시 걸리지 않음");
    assert.ok(sent(r.stdout).includes(`\n- ${NOT_MOVED}`));
  }, LACK.pages);
});

test("자료가 없다고 손으로 적은 한계: 모두 다른 일로 가린 방법은 그대로 두고, 말한다고 적은 방법은 고치게 함", () => {
  withPages(withLimit(HONEST), ({ dir, check }) => {
    const { r, seen } = toEnd(dir, check);
    assert.ok(seen.every((s) => !/고칠 것|어긋나는|확인하지 않은 말/.test(s)));
    assert.ok(sent(r.stdout).includes(`\n${HONEST}`));
  }, LACK.pages);
  withPages(withLimit(HONEST), ({ dir, check }) => {
    const { r, seen } = toEnd(dir, check, (q) => [q.split(" ").slice(0, 3).join(" "), "같음"]), answer = sent(r.stdout);
    const told = seen.filter((s) => s.startsWith("한계에 자료가 없다고 적은 말이 이 조사의 기록과 맞지 않음."));
    assert.equal(told.length, 2);
    assert.match(told[0], /이 문장으로 바꾸거나 뺌: "백필\(batch backfill\): 받은 글에 말하는 줄이 있으나 근거 표로 옮기지 못함"/);
    assert.ok(!answer.includes(HONEST));
    assert.match(answer, /문장 1개를 뺌: 받은 글에 말하는 줄이 있음\(백필\(batch backfill\)\)/);
  }, LACK.pages);
});

test("한계: 원문을 받아 대조한 그룹을 원문과 대조하지 못했다고 적으면 걸림", () => {
  const with_ = (line, got = () => true) => review(RAILS.text.replace(IDLE_LINE, () => `${IDLE_LINE}\n${line}`), [], { got }).problems.filter((p) => /원문과 대조하지 않은 것으로/.test(p));
  // 267w 와 267ra 의 줄. 그룹의 이름만 바꿈
  for (const bad of ["- 그룹은 3곳으로 채움. 다만 GitHub 본문은 도구가 요약한 인용이라 원문 대조는 하지 못함", "- 읽지 못한 1차 자료: 없음(GitHub 글은 가져오기 도구로 본문을 읽음). 다만 가져오기 도구가 요약을 돌려주어 구절은 원문과 대조가 필요하다."]) {
    assert.match(with_(bad).join("\n"), /^한계: 근거의 원문을 모두 받은 그룹을 원문과 대조하지 않은 것으로 적음: "[^\n]*GitHub 의 근거는 https:[^\n]*이 말을 지움/, bad);
    assert.deepEqual(with_(bad, () => false), [], "받은 원문이 없음");
  }
  const team = review(RAILS.text.replaceAll("| GitHub |", "| GitHub 엔지니어링 |").replace(IDLE_LINE, () => `${IDLE_LINE}\n- GitHub 본문은 도구가 요약한 인용이라 원문 대조는 하지 못함`), [], { got: () => true }).problems;
  assert.ok(team.some((p) => /원문과 대조하지 않은 것으로 적음/.test(p)), "그룹의 이름을 줄여 적음");
  for (const ok of ["- 원문과 대조하지 못함: https://a.example/GitHub (404)", "- 원문 대조: GitHub 구절은 받은 원문에서 찾아 대조함"]) assert.deepEqual(with_(ok), [], ok);
});

test("이번에 연 이슈를 \"owner/repo#번호\" 로 적어도 열지 않았다고 하면 걸림", () => {
  const opened = [{ url: "https://github.com/github/gh-ost/issues/82", result: "본문을 받음" }, { url: "https://api.github.com/repos/oven-sh/bun/pulls/48531", result: "본문을 받음" }];
  const said = (items) => review(swap("- 웹 검색: 됨", `- 웹 검색: 됨\n- 열지 않은 1차 자료: ${items}`), [], { opened: () => opened, searches: () => [] }).problems;
  for (const bad of ["github/gh-ost#82", "링크로만 본 gh-ost Issue #82와 클러스터 간 move-tables 설계 문서", "oven-sh/bun 의 PR #48531", "https://github.com/oven-sh/bun/pull/48531/files"]) assert.match(said(bad).join("\n"), /^한계: "열지 않은 1차 자료" 에 이번에 연 것이 있음: [^\n]*본문을 받음\)/, bad);
  for (const ok of ["github/gh-ost#820", "acme/gh-ost#82", "gh-ost-tools 이슈 #82", "gh-ost 이슈 #404", "gh-ost 이슈 82"]) assert.deepEqual(said(ok), [], ok);
});

// ---------- 답을 보는 Stop 훅과, lfm 을 부른 쪽 ----------
const SAY = (text, more = {}) => ({ type: "user", message: { role: "user", content: text }, ...more });
const TYPED = (name, args = "") => SAY(`<command-message>${name}</command-message>\n<command-name>/${name}</command-name>\n<command-args>${args}</command-args>`);
const SKILL = (skill, args = "") => ({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: `s-${skill}`, name: "Skill", input: { skill, args } }] } });
const RAN = (id, command, out) => [{ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name: "Bash", input: { command } }] } }, { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: out }] } }];
const LOOP = "lfm 결과를 바탕으로 이관 계획 작성", BACK = "ultra-interview 로 돌아가 실행함: node 'x/interview.mjs' ask 'items.json'";
const talk = (...rows) => rows.flat().map((r) => JSON.stringify(r)).join("\n");
// 앞의 대화를 두고 new 와 check 를 돌린 뒤, 답에 다른 글을 보냈을 때 lfm 의 훅이 낸 것. { out: check 의 출력, held: 막은 이유, both: 인터뷰의 글까지 나온 뒤 두 훅이 막은 이유 }
function hooked(before, ...next) {
  return inDir((file) => {
    const root = dirname(file), project = join(root, "config", "projects", "p"), env = { ...ENV, CLAUDE_CONFIG_DIR: join(root, "config"), CLAUDE_CODE_SESSION_ID: "s-2" };
    const go = (...args) => spawnSync(process.execPath, [script, ...args], { env, encoding: "utf8" });
    mkdirSync(project, { recursive: true });
    writeFileSync(file, GOOD);
    writeFileSync(join(project, "s-2.jsonl"), talk(...before, { message: { content: [{ type: "tool_use", id: "w", name: "WebSearch", input: { query: "gh-ost replica test incident" } }] } }));
    const made = go("new", "리허설", ...next), dir = newDir(made);
    try {
      for (const [url, body] of Object.entries(PAGES)) keep(dir, url, body);
      const out = toEnd(dir, () => go("check", file, dir)).r.stdout, rows = [...before, ...RAN("n", `node "/p/lfm-report.mjs" new "리허설" ${next.length ? `--next "${next[1]}"` : ""}`, made.stdout), ...RAN("c", `node "/p/lfm-report.mjs" check "${file}" "${dir}"`, out)];
      const stop = (tool, answer, ...more) => decide({ stop_hook_active: false, transcript_path: "x", last_assistant_message: answer }, tool, () => talk(...rows, ...more))?.reason ?? "";
      const asked = RAN("i", 'node "/p/interview.mjs" ask "items.json"', "[보낼 글]\n인터뷰의 글\n[보낼 글 끝]");
      return { out, err: made.stderr, held: stop("lfm-report.mjs", "조사를 마쳤습니다."), sent: out.includes("\n[보낼 글]\n") && stop("lfm-report.mjs", sent(out)), both: [stop("lfm-report.mjs", "인터뷰의 글", ...asked), stop("interview.mjs", "인터뷰의 글", ...asked)] };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}

test("앞머리의 Stop 훅: 플러그인의 reply-check.mjs 를 이 도구의 이름으로 부름", () => {
  const head = readFileSync(join(here, "..", "SKILL.md"), "utf8").replace(/\r\n/g, "\n").split("\n---\n")[0];
  assert.match(head, /\nhooks:\n {2}Stop:\n {4}- hooks:\n {8}- type: command\n {10}command: 'node "\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/run\.cjs" "\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/reply-check\.mjs" lfm-report\.mjs'\n {10}timeout: 10$/);
});

test("사용자가 직접 부른 lfm: 받지 않은 --next 를 지어내도 보낼 글이 나오고, 답을 새로 쓰면 훅이 막음", () => {
  const typed = [TYPED("banker:lfm", "DB 무중단 이관 --out lfm.md --no-questions"), SAY("Base directory for this skill: ... ultra-interview ... --next", { isMeta: true })];
  for (const before of [typed, [SAY("lfm 으로 DB 이관을 조사해 줘"), SKILL("banker:lfm", "DB 이관")], [TYPED("banker:ultra-interview", "휴가 화면"), SAY("고마워요"), ...typed]]) {
    const r = hooked(before, "--next", LOOP);
    assert.match(r.err, /^--next 를 쓰지 않음: /);
    assert.match(r.out, /\n\[보낼 글\]\n/);
    assert.ok(!r.out.includes(LOOP), r.out);
    assert.ok(r.held.includes(sent(r.out)), "막고 글을 돌려줌");
    assert.equal(r.sent, "", "그 글을 보냈으면 막지 않음");
  }
  assert.ok(hooked([TYPED("banker:lfm", `DB 이관 --next "${LOOP}"`)], "--next", LOOP).out.trimEnd().endsWith(LOOP), "사용자가 준 --next 는 씀");
});

test("다른 스킬이 부른 lfm: --next 를 넘겼든 빠뜨렸든 넘길 글이 나오고, 훅은 부른 스킬의 답을 막지 않음", () => {
  for (const by of ["ultra-interview", "ultra-chain", "deep-research", "rfp-author"]) { // 빠뜨린 때는 넷 다, 넘긴 때는 하나만
    const call = (args) => [TYPED(`banker:${by}`, "휴가 화면"), SKILL("banker:lfm", args)];
    const lost = [[hooked(call("--no-questions 분야: 휴가 화면")), `${by} 의 다음 단계를 이어 감`]];
    const given = by === "ultra-interview" ? [`휴가 화면 --no-questions --next "${BACK}"`, "휴가 화면"].map((args) => [hooked(call(args), "--next", BACK), BACK]) : [];
    for (const [r, last] of [...lost, ...given]) {
      assert.match(r.out, /\n\[넘길 글\]\n/, by);
      assert.ok(r.out.trimEnd().endsWith(last), r.out);
      assert.deepEqual([r.held, ...r.both], ["", "", ""], by);
    }
  }
  const chained = hooked([TYPED("banker:ultra-chain", "할 일 도구"), SKILL("banker:ultra-interview"), SKILL("banker:lfm", "할 일 도구")]);
  assert.ok(chained.out.trimEnd().endsWith("ultra-chain 의 다음 단계를 이어 감"), "맨 처음 스킬이 이어 감");
  const later = hooked([TYPED("banker:ultra-interview", "휴가 화면"), SAY("1번은 가, 2번은 나"), SKILL("banker:lfm", "휴가 화면")]);
  assert.ok(later.out.trimEnd().endsWith("ultra-interview 의 다음 단계를 이어 감") && !later.held, "답을 받고 이어 가는 턴");
  const other = hooked([TYPED("my:plan"), SKILL("banker:lfm", "휴가 화면")], "--next", LOOP);
  assert.ok(other.out.trimEnd().endsWith(LOOP), "모르는 스킬이 불렀으면 준 대로 둠");
});

// ---------- clean 뒤에 다시 부른 check ----------
// 2026-12-28 Windows 의 Claude Code 세션(269w): 폴더 안에서 clean 을 불러 빈 폴더만 남고, 답이 잘려 훅이 다시 청한 check 가 모두 대조한 다섯 주소를 "원문과 대조하지 못함" 이라고 결과 파일과 답에 적음

const FALSE_NOTE = /원문과 대조하지 못함|임시 폴더를 받지 않음/;
// 검사를 지난 결과. fn({ dir, file, out, text: 결과 파일, check })
const passed = (fn, ...next) => inDir((file) => {
  const dir = newDir(run("new", "리허설", ...next)), check = (...more) => run("check", file, dir, ...more);
  try {
    for (const [url, body] of Object.entries(PAGES)) keep(dir, url, body);
    writeFileSync(file, GOOD);
    const out = toEnd(dir, check).r.stdout;
    fn({ dir, file, out, text: readFileSync(file, "utf8"), check });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("clean 뒤에 같은 check 를 다시 부르면 결과 파일을 고치지 않고 앞의 글을 그대로 냄", () => passed(({ dir, file, out, text, check }) => {
  assert.doesNotMatch(text, FALSE_NOTE);
  assert.equal(run("clean", dir, file).status, 0);
  for (const r of [check(), check(), run("check", file)]) {
    assert.equal(r.status, 0, r.stderr);
    assert.equal(sent(r.stdout), sent(out));
    assert.ok(!r.stdout.includes("lfm-report.mjs\" clean"), "지운 폴더를 또 지우라고 하지 않음");
    assert.equal(readFileSync(file, "utf8"), text);
  }
  assert.equal(sent(check("--full").stdout), text.trim());
}));

test("Stop 훅: 잘린 답을 막은 뒤, clean 이 지운 폴더로 다시 부른 check 의 글을 보내면 지나감", () => passed(({ dir, file, out, check }) => {
  const rows = [TYPED("banker:lfm", "DB 이관"), ...RAN("c", `node "/p/lfm-report.mjs" check "${file}" "${dir}" | tail -c 900`, out.slice(-900)), ...RAN("d", `node "/p/lfm-report.mjs" clean "${dir}" "${file}"`, run("clean", dir, file).stdout)];
  const stop = (answer, ...more) => decide({ stop_hook_active: more.length > 0, transcript_path: "x", last_assistant_message: answer }, "lfm-report.mjs", () => talk(...rows, ...more))?.reason ?? "";
  const held = stop("전문가 작업 방식을 정리했습니다.");
  assert.match(held, /같은 인자로 다시 실행/);
  const again = check().stdout, more = [SAY(`Stop hook feedback:\n${held}`, { isMeta: true }), ...RAN("e", `node "/p/lfm-report.mjs" check "${file}" "${dir}"`, again)];
  assert.doesNotMatch(again, FALSE_NOTE);
  assert.equal(stop(sent(again), ...more), "");
}));

test("다른 스킬이 부른 lfm 도 clean 뒤에 다시 부르면 넘길 글과 그 스킬의 할 일이 나옴", () => inDir((file) => {
  const dir = newDir(run("new", "리허설")), at = join(dir, ".start.json");
  try {
    writeFileSync(at, JSON.stringify({ ...JSON.parse(readFileSync(at, "utf8")), next: "인터뷰로 돌아감" }));
    for (const [url, body] of Object.entries(PAGES)) keep(dir, url, body);
    writeFileSync(file, GOOD);
    const out = toEnd(dir, () => run("check", file, dir)).r.stdout, body = /\[넘길 글\]\n[^]*\n\[넘길 글 끝\]\n/.exec(out)[0];
    run("clean", dir, file);
    const r = run("check", file, dir).stdout;
    assert.ok(r.includes(body), r);
    assert.ok(r.endsWith("지금 할 일: 인터뷰로 돌아감\n") && !r.includes("[보낼 글]"), r);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}));

test("결과 파일이 임시 폴더에 있어 함께 지워졌어도 앞의 글이 나옴", () => withPages(GOOD, ({ dir, file, check }) => {
  const out = toEnd(dir, check).r.stdout;
  assert.equal(run("clean", dir, file).status, 0);
  assert.ok(!existsSync(file));
  assert.equal(sent(check().stdout), sent(out));
}));

test("clean 뒤에 결과 파일을 고쳤으면 앞의 글을 내지 않고, 새 폴더에 원문을 다시 받게 함", () => passed(({ dir, file, text, check }) => {
  run("clean", dir, file);
  writeFileSync(file, text.replace('"four steps"', '"five steps"'));
  const r = check(), made = /fetch "([^"]+)"/.exec(r.stdout)?.[1];
  try {
    assert.equal(r.status, 1);
    assert.match(r.stdout, /구절을 쪽의 원문과 대조함\n\n\[다음 할 일\] 원문을 받음: /);
    assert.doesNotMatch(readFileSync(file, "utf8"), FALSE_NOTE);
  } finally { if (made) rmSync(made, { recursive: true, force: true }); }
}));

test("폴더 안에서 부른 clean 이 빈 폴더를 남기면 밖에서 부를 명령을 보이고, 그 명령이 마저 지움", () => passed(({ dir, file, out, text, check }) => {
  // Windows 처럼, 부른 셸의 현재 폴더인 폴더를 지우지 못하게 함
  const stub = join(dirname(file), "busy.cjs");
  writeFileSync(stub, `const fs = require("fs"), own = fs.rmdirSync, held = ${JSON.stringify(realpathSync(dir))};\nfs.rmdirSync = (p, ...a) => { if (fs.realpathSync(p) === held) throw Object.assign(new Error("EBUSY: resource busy or locked, rmdir '" + p + "'"), { code: "EBUSY" }); return own(p, ...a); };\n`);
  const r = spawnSync(process.execPath, ["--require", stub, script, "clean", dir, file], { cwd: dir, env: ENV, encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.deepEqual(readdirSync(dir), [".emptied"], "안의 것은 지움");
  assert.ok(r.stdout.includes(`밖으로 나감: cd "${WORK}"\n`) || r.stdout.includes(`밖으로 나감: cd "${realpathSync(WORK)}"\n`), r.stdout);
  assert.match(r.stdout, /EBUSY[^\n]*\n\[먼저 할 일\][^\n]*\n그다음 실행함: node "[^"]*" clean "[^"]*" "[^"]*"\n[^\n]*지우지 못할 때만[^\n]*지우지 못한 것: /);
  const again = check();
  assert.equal(sent(again.stdout), sent(out));
  assert.match(again.stdout, /\[지금 할 일\] node "[^"]*" clean "/, "남은 빈 폴더도 지우게 함");
  assert.equal(readFileSync(file, "utf8"), text);
  const done = run("clean", dir, file);
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stdout, /^임시 폴더를 지움: [^\n]*\n\[지금 할 일\] check 가 낸 /);
  assert.ok(!existsSync(dir));
}));

// ---------- 고유 관행의 짝과 전제의 번호 ----------
// 269w: "배치로 나눠 이관" 을 GitLab 만의 것으로 두었으나 받은 Percona 의 글에 같은 일이 있었고, 한계에 "2 = 롤백 시점 미정" 이라 적었으나 전제의 2번은 "사내 서비스" 였음. 구절은 그 글들의 것

const SMALL_CHUNKS = "The data copy process is performed in small chunks of data, which are varied to attempt to make them execute in a specific amount of time (see --chunk-time).", COPYING = "The tool may only suspend the tedious and long task of copying the millions of rows from the original table onto the ghost table.";
const OWN_ROWS = [
  { name: "배치로 나눠 이관", group: "GitLab", quote: "Background migrations spread the work / load over a longer time period, without slowing down deployments." },
  { name: "원본을 잠그지 않고 복사본으로 이관", group: "Percona", quote: "This means that the original table is not locked, and clients may continue to read and change data in it." },
];
const OTHER_PAGES = [
  { group: "Percona", url: "p", text: `${PAD}\n\n${SMALL_CHUNKS}\n\nUse this option if the tool spends too much time copying the first chunk with default --chunk-size.\n\nThe tool prints a warning and exits when the server is too busy.` },
  { group: "GitHub", url: "h", text: `${PAD}\n\n${COPYING}\n\nWe do not expect to find concurrency on a single table in this release.` },
  { group: "GitLab", url: "l", text: `${PAD}\n\nRenaming tables requires downtime, as an application might continue using the old table name.` },
];

test("고유 관행마다 이름의 말로 다른 그룹의 받은 글 전체에서 같은 일을 말하는 줄을 찾음", () => {
  const found = pairing.findKin(OWN_ROWS, OTHER_PAGES), of = (name) => found.filter(([r]) => r.name === name).map(([, l]) => `${l.group}: ${l.quote}`);
  assert.ok(of(OWN_ROWS[0].name).includes(`Percona: ${SMALL_CHUNKS}`), JSON.stringify(found));
  assert.ok(of(OWN_ROWS[1].name).includes(`GitHub: ${COPYING}`), JSON.stringify(found));
  assert.deepEqual(pairing.findKin(OWN_ROWS.slice(0, 1), OTHER_PAGES.slice(2)), [], "제 그룹의 글은 보지 않음");
  assert.deepEqual(pairing.findKin(OWN_ROWS.slice(0, 1), OTHER_PAGES.slice(0, 1), [SMALL_CHUNKS]).filter(([, l]) => l.quote === SMALL_CHUNKS), [], "이미 읽은 구절은 다시 내지 않음");
  const ko = pairing.findKin([{ name: "Copy in batches", group: "A", quote: "Copy rows in batches." }], [{ group: "B", url: "b", text: "이관할 자료는 작은 배치로 나눠 차례로 복사합니다. 회의는 매주 한 번 엽니다." }]);
  assert.match(ko[0]?.[1].quote ?? "", /배치로 나눠/, "한국어 글");
  const many = Array.from({ length: 30 }, (_, i) => ({ ...OWN_ROWS[0], name: `배치로 나눠 이관 ${i}` }));
  assert.ok(pairing.findKin(many, OTHER_PAGES).length <= 8);
});

test("공통 관행이 이미 둘이어도 고유 관행의 짝을 다른 그룹의 받은 글에서 찾아 물음", () => {
  const own = '| 네 단계 이관 | 작업 순서 | Stripe | https://c.example/st | "four steps" |', short = (group, url, quote) => `| 잠금을 짧게 둠 | 품질 기준 | ${group} | ${url} | "${quote}" | 찾지 않음(검색이 막힘) |\n`;
  const text = GOOD.replace("\n## 그룹 고유 관행", () => `${short("GitLab", "https://b.example/gl", "Always keep every lock short.")}${short("Stripe", "https://c.example/st", "Locks must stay very short.")}\n## 그룹 고유 관행`)
    .replace(own, () => `${own}\n| 배치로 나눠 이관 | 작업 순서 | Stripe | https://c.example/st | "Background migrations spread the work over a longer time period." |`).replace("\n\n## 한계", "\n| M-3 | 잠금을 짧게 둠 | 적용 | 상한을 둠 |\n\n## 한계");
  withPages(text, ({ dir, check }) => {
    readRows(dir, check().stdout);
    const ask = check().stdout, words = { "복제본에서": ["test on a", "run on a"], "잠금을": ["lock short", "very short"] };
    assert.match(ask, /^공통 관행 2개의 구절들이/);
    for (const [name, said] of Object.entries(words)) more(dir, [idOf(ask, name), ...said, "같음"]);
    const out = check().stdout;
    assert.match(out, /^공통 관행이 2개인데/);
    assert.ok(pairsIn(out).some((p) => both(p, /^Stripe \(그룹 고유 관행 "배치로 나눠 이관"\)/, /^GitLab \(받은 글 [^)]*\) .*small chunks of data/)), out);
  }, { ...PAGES, "https://c.example/st": `${PAD}\nIt has four steps. Then lag spiked. Locks must stay very short. Background migrations spread the work over a longer time period. ${PAD}`, "https://b.example/gl": `${PAD}\nWe run on a clone. Locks stay under 100ms. Always keep every lock short.\n\n${SMALL_CHUNKS}\n\n${PAD}` });
});

test("고유 관행의 절에 찾아본 만큼을 한 줄로 적고, 다시 검사해도 한 줄임", () => {
  const LINE = "- 다른 그룹과 견준 만큼: 스크립트가 낱말로 고른 짝 가운데 견준 것이 없음. 받은 글을 다 견준 것이 아니므로 다른 그룹에 없다는 뜻은 아님", none = { compared: 0 };
  passed(({ file, check }) => {
    const once = readFileSync(file, "utf8");
    assert.match(once, /\| "four steps" \|\n\n- 다른 그룹과 견준 만큼: [^\n]*다른 그룹에 없다는 뜻은 아님\n\n## 품질 기준 후보/);
    assert.equal(check().status, 0);
    assert.equal(readFileSync(file, "utf8"), once);
    assert.deepEqual(review(once).problems, []);
  });
  const part = "## 그룹 고유 관행\n| 관행 |\n|---|\n| 가 |\n\n", crlf = part.replace(/\n/g, "\r\n");
  assert.equal(claims.measuredOwn(part, none), `${part}${LINE}\n\n`);
  assert.equal(claims.measuredOwn(claims.measuredOwn(part, { compared: 3, loose: 2 }), none), `${part}${LINE}\n\n`);
  assert.equal(claims.measuredOwn(part, { compared: 3, loose: 2 }), `${part}${LINE.replace("고른 짝 가운데 견준 것이 없음", "고른 짝 3개만 견줌")}. 견주지 못했거나 옮기지 않은 짝은 한계에 적음\n\n`);
  assert.equal(claims.measuredOwn(claims.measuredOwn(crlf, none), none), `${crlf}${LINE}\r\n\r\n`);
});

test("짝을 찾아보기 전에 끝난 결과에는 찾지 못했다고 적지 않음", () => withPages(GOOD, ({ dir }) => {
  const unlooked = (last) => quotes.reviewQuotes([dir], [], { groups: [], twoIn, title: "", fetch: "", again: "", last }).unlooked;
  assert.deepEqual([unlooked(true), unlooked(false), unlooked(true)], [null, [], []]);
  assert.match(claims.measuredOwn("## 그룹 고유 관행\n| 가 |\n", { compared: 1, unlooked: ["가"] }), /뜻은 아님\. 나중에 넣어 찾아보지 않은 것: 가\n/);
}));

const NUMBERS = "- 적용 대상 전제 번호: 1 = 소규모 팀(가정), 2 = 롤백 시점 미정(가정)";
const PREMISES = GOOD.replace("- 적용 대상 전제: 5명, 사내(가정)", "- 적용 대상 전제: 소규모 팀(가정); 사내 서비스(가정); 규제 미정(가정)");

test("한계에 풀어 적은 전제의 번호가 전제 줄과 다르면 걸리고, 맞거나 번호가 아니면 둠", () => {
  const said = (line) => review(PREMISES.replace("- 웹 검색: 됨", () => `- 웹 검색: 됨\n${line}`)).problems.join("\n");
  assert.match(said(NUMBERS), /^한계: 전제의 번호를 풀어 적은 것이 "적용 대상 전제" 줄과 다름: "2 = 롤백 시점 미정\(가정\)"\. 지금 전제: 1 "소규모 팀", 2 "사내 서비스", 3 "규제 미정"\./);
  assert.match(said("- 전제 2(롤백 시점 미정)에 따라 판정함"), /"2 = 롤백 시점 미정"/);
  assert.match(said("- 전제 번호: 4 = 단일 DB"), /"4 = 단일 DB"/, "없는 번호");
  for (const ok of ["- 적용 대상 전제 번호: 1 = 소규모 팀(가정), 2 = 사내 서비스, 3 = 규제 미정", "- 전제 2(사내 서비스)에 따라 판정함", "- 전제 3개는 모두 가정임", "- 전제 1은 확인하지 못함", "- 전제 2(가정)는 사용자에게 묻지 않음", "- 사용자가 전제를 주지 않아 가정으로 둠"]) assert.equal(said(ok), "", ok);
});

test("전제의 번호를 풀어 적은 줄은 스크립트가 전제 줄에서 만들고, 끝내 고치지 않아도 틀린 번호가 나가지 않음", () => withPages(PREMISES.replace("- 웹 검색: 됨", () => `- 웹 검색: 됨\n${NUMBERS}`), ({ dir, file, check }) => {
  assert.match(check().stdout, /^고칠 것 1개[^]*전제의 번호를 풀어 적은 것이/);
  const answer = sent(toEnd(dir, check).r.stdout);
  assert.match(answer, /^- 적용 대상 전제 번호: 1 = 소규모 팀, 2 = 사내 서비스, 3 = 규제 미정$/m);
  assert.ok(!answer.includes("롤백 시점") && !readFileSync(file, "utf8").includes("롤백 시점"), answer);
}));

// ---------- 같은 이름의 고유 관행, 받은 글의 단계 목록, 표와 어긋나는 한계 ----------
// 270r: "같음" 으로 가린 공통 관행 네 줄을 지우자 이름 그대로 고유 관행에 넣으라고 보였고, 두 이름이 두 그룹씩 있는데 "겹치는 관행 없음" 으로 나감

const COPYFIRST = "복제본에서 먼저 시험", SHARED_ROWS = GOOD.split("\n").filter((l) => l.startsWith(`| ${COPYFIRST} | 검토와 검증 |`));
const OWN_ROW = '| 네 단계 이관 | 작업 순서 | Stripe | https://c.example/st | "four steps" |', asOwn = SHARED_ROWS.map((l) => `${l.replace(/ \| (?:찾지 못함|https:\/\/b\.example\/x)[^|]*\|$/, " |")}`);
const NO_SHARED_ROWS = "- 겹치는 관행 없음: 검토와 검증, 하나는 도구의 시험이고 하나는 배포 전 확인임";
const dropShared = ({ file }) => writeFileSync(file, readFileSync(file, "utf8").replace(/## 공통 관행\n[^]*?(?=## 그룹 고유)/, `## 공통 관행\n${NO_SHARED_ROWS}\n\n`));

test("사라진 공통 관행을 되돌릴 때, 두 그룹의 같은 이름을 고유 관행에 그대로 넣으라고 하지 않음", () => {
  assert.deepEqual(asOwn.map((l) => l.split(/(?<!\\)\|/).length), [7, 7]);
  for (const said of ["", "다름", "같음"]) {
    withPages(GOOD, (at) => {
      readRows(at.dir, at.check().stdout);
      const id = idsIn(at.check().stdout)[0];
      if (said) more(at.dir, [id, "test on a", "run on a", said]);
      dropShared(at);
      const out = at.check().stdout, shared = SHARED_ROWS.every((l) => out.includes(`\n${l}\n`)), rename = out.includes("이름을 그룹마다 구절이 말하는 일로 다르게 고쳐");
      assert.match(out, /^앞에서 뜻을 "같음" 으로 가린 2줄이 표에서 사라짐/);
      assert.ok(out.includes(`"${COPYFIRST}": 두 그룹 이상에 있는 이름임`) && !out.includes('"그룹 고유 관행" 표에 넣을 줄:'), out);
      assert.deepEqual([shared, rename], [said !== "다름", said !== "같음"], `${said}\n${out}`);
    });
  }
});

test("가리지 않은 공통 관행을 같은 이름으로 고유 관행에 옮기면 걸리고, 끝내 두면 겹치는 것이 없다고도 짝이 없다고도 하지 않음", () => withPages(GOOD, (at) => {
  readRows(at.dir, at.check().stdout);
  assert.match(at.check().stdout, /^공통 관행 1개의 구절들이/);
  dropShared(at);
  at.edit(OWN_ROW, `${OWN_ROW}\n${asOwn.join("\n")}`);
  assert.match(at.check().stdout, /- 그룹 고유 관행 2, 3번째 줄: 이름이 같은 관행이 다른 그룹에도 있음: "복제본에서/);
  const { r } = toEnd(at.dir, at.check), text = readFileSync(at.file, "utf8"), twins = `"${COPYFIRST}"(GitHub, GitLab. 같은 일인지 가리지 못함)`;
  assert.ok(text.includes(`\n- 이름이 같은 고유 관행이 있음: 검토와 검증, ${twins}\n`), text);
  assert.doesNotMatch(text, /겹치는 관행 없음: 검토와 검증/);
  assert.match(text, /\n- 다른 그룹과 견준 만큼: [^\n]*이름이 같은 고유 관행이 있음: "복제본에서/);
  assert.equal(sent(at.check().stdout), sent(r.stdout));
  assert.equal(readFileSync(at.file, "utf8"), text, "다시 검사해도 같음");
}));

test("견주어 다름이라 적은 같은 이름은 다시 묻지 않되, 마지막 글에는 다른 일로 가렸다고 적음", () => withPages(GOOD, (at) => {
  readRows(at.dir, at.check().stdout);
  more(at.dir, [idsIn(at.check().stdout)[0], "test on a", "run on a", "다름"]);
  dropShared(at);
  at.edit(OWN_ROW, `${OWN_ROW}\n${asOwn.join("\n")}`);
  const { seen } = toEnd(at.dir, at.check), text = readFileSync(at.file, "utf8");
  assert.ok(!seen.some((s) => s.includes("이름이 같은 관행이 다른 그룹에도 있음")));
  assert.ok(text.includes(`\n- 이름이 같은 고유 관행이 있음: 검토와 검증, "${COPYFIRST}"(GitHub, GitLab. 구절을 견주어 다른 일로 가림)\n`), text);
}));

// 270mx: Stripe 의 네 단계를 고유 관행으로 두고 짝을 찾지 못했다고 했으나, 연 PlanetScale 의 글에 같은 절차가 목록으로 있었음. 구절은 두 글의 것
const FOUR = { name: "단계별 이중 쓰기와 읽기, 쓰기 전환, 옛 데이터 제거", group: "Stripe", quote: "Dual writing to the existing and new tables to keep them in sync. Changing all read paths in our codebase to read from the new table. Changing all write paths in our codebase to only write to the new table. Removing old data that relies on the outdated data model." };
const EXPAND = ["Expand the schema: Update the existing schema with new changes", "Update the application code to write to both old and new schema", "Migrate data from the old schema to the new schema", "Update the application code to only read from the new schema", "Update the application code to only write to the new schema", "Contract the schema: Remove the old schema that is no longer used"];
const expandPage = (group, lines = EXPAND) => ({ group, url: "u", text: `${README}\n\n${lines.join("\n\n")}\n\n${PAD}` });

test("여러 단계를 한 구절로 옮긴 고유 관행도, 다른 그룹의 받은 글에 있는 단계 목록을 짝으로 냄", () => {
  const { findKin } = pairing, lists = (rows, pages, read) => findKin(rows, pages, read).map(([, b]) => b.quote).filter((q) => q.includes(" ... "));
  assert.deepEqual(lists([FOUR], [expandPage("PlanetScale")]), [EXPAND.join(" ... ")]);
  assert.deepEqual(lists([FOUR], [expandPage("Stripe")]), [], "제 그룹의 글은 아님");
  assert.deepEqual(lists([FOUR], [expandPage("PlanetScale")], [EXPAND.join(" ... ")]), [], "이미 읽은 구절은 아님");
  assert.deepEqual(lists([FOUR], [expandPage("PlanetScale", ["You keep both the old and the new table", "in sync while the paths that read from the new", "table move over to the new schema"])]), [], "줄을 접은 문단은 목록이 아님");
  assert.ok(findKin(Array.from({ length: 30 }, (_, i) => ({ ...FOUR, name: `${FOUR.name} ${i}` })), [expandPage("PlanetScale")]).length <= 8, "한 번에 내는 수의 끝");
});

// 세션 기록을 둔 채 검사함. 검색은 모두 오류를 냄
function searchFailed(dir, file) {
  const project = join(dir, "config", "projects", "p"), url = "https://www.google.com/search?q=gh-ost+replica+test+incident";
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, "s-1.jsonl"), [{ type: "tool_use", id: "p", name: "WebFetch", input: { url: "https://a.example/gh", prompt: "p" } }, { type: "tool_use", id: "s", name: "WebFetch", input: { url, prompt: "p" } }, { type: "tool_result", tool_use_id: "s", is_error: true, content: "blocked" }].map((c) => JSON.stringify({ message: { content: [c] } })).join("\n"));
  return spawnSync(process.execPath, [script, "check", file, dir], { env: { ...ENV, CLAUDE_CONFIG_DIR: join(dir, "config"), CLAUDE_CODE_SESSION_ID: "s-1" }, encoding: "utf8" });
}
test("검색이 모두 막혔는데 웹 검색이 됐다고 적으면 바꿀 줄을 보이고, 끝내 두면 스크립트가 고침", () => {
  const CELL = "찾지 않음(Google 검색 결과가 JavaScript 확인 페이지를 반환함)", DONE = "- 웹 검색: 못 함(검색이 봇 확인 쪽이나 오류를 내 결과를 읽지 못함)", { searchClaim } = claims;
  withPages(GOOD.replace("찾지 못함(gh-ost replica test incident)", CELL), ({ dir, file }) => {
    const first = searchFailed(dir, file);
    assert.match(first.stdout, /\n- 한계: "웹 검색: 됨" 이라 적었으나 이 대화의 검색은 모두 봇 확인 쪽이나 오류를 내/);
    assert.ok(first.stdout.includes(DONE));
    const { r } = toEnd(dir, () => searchFailed(dir, file));
    assert.ok(sent(r.stdout).split("\n").includes(DONE), r.stdout);
    assert.doesNotMatch(readFileSync(file, "utf8"), /웹 검색: 됨/);
  });
  assert.match(searchClaim("- 웹 검색: 됨", [CELL], null, []), /반대 근거 칸에는/, "기록이 없으면 칸으로 봄");
  for (const ok of [["- 웹 검색: 됨", [CELL], ["a"], []], ["- 웹 검색: 일부 못 함(확인 쪽)", [CELL], [], ["a"]], ["- 웹 검색: 됨", ["찾지 않음(본 검색 요약만 확인함)"], null, []], ["- 웹 검색: 됨", ["찾지 못함(a failure)"], ["a"], ["b"]]]) assert.equal(searchClaim(...ok), "", JSON.stringify(ok));
});

test("모델 지식이나 읽지 못한 자료로 적은 것이 근거 표나 받은 글에 있으면 알림. 세부를 모른다는 말과 정말 못 읽은 것은 둠", () => {
  const { knownClaims, readClaims } = claims, rows = [{ first: "모든 새 쓰기를 두 저장소에 함", group: "Stripe", quote: "All new writes should update both stores." }, { first: "이관은 검증이 끝난 뒤에만 읽기를 전환", group: "Stripe", quote: "After we verified that everything matched up, we started reading from the new table." }];
  const known = (l, pages) => knownClaims(l, rows, pages).map((k) => k.said), MOVED = "https://github.blog/engineering/gh-ost/";
  assert.deepEqual(known("- 모델 지식(미확인): 이중 쓰기 후 읽기 전환, 바닥 기준 동결 시간 한도 등 위 자료에 없는 세부 수치"), ["이중 쓰기 후 읽기 전환"]);
  assert.deepEqual(known("- 모델 지식(미확인)으로만 아는 것: expand-contract 순서", ["You may know this as the expand and contract model."]), ["expand-contract 순서"]);
  for (const ok of ["- 모델 지식(미확인): 이중 쓰기 뒤 읽기 전환의 세부 순서", "- 모델 지식(미확인): 이중 쓰기의 데이터 충돌 처리", "- 모델 지식(미확인): 섀도 읽기, 이중 쓰기, 읽기 전환의 구체적 관행", "- 모델 지식(미확인): 이중 쓰기와 되돌리기", "- 모델 지식(미확인)으로만 아는 것: 없음", "- 모델 지식(미확인): expand-contract 순서"]) assert.deepEqual(known(ok, ["other words"]), [], ok);
  const unread = (l, got = () => false) => readClaims(`- 읽지 못한 1차 자료: ${l}`, got).map((c) => c.url);
  for (const said of ["301 로 블로그 주소로 이동, 이후 읽음", "301 리디렉션. 대신 blog.github.com 주소의 글을 읽음"]) assert.deepEqual(unread(`${MOVED} (${said})`), [MOVED], said);
  assert.deepEqual(unread("https://x.example/a (404), https://x.example/b (본문에 컷오버가 없음)", (u) => u.endsWith("/b")), ["https://x.example/b"]);
  for (const ok of ["https://x.example/a (HTTP 404). 같은 내용은 https://x.example/b 에서 읽음", "https://x.example/a (301 리디렉션, 따라가지 않음)", "없음"]) assert.deepEqual(unread(ok), [], ok);
  assert.deepEqual(unread("https://x.example/a (본문이 네비게이션 제목만 반환)", () => true), []);
  withPages(GOOD.replace("- 웹 검색: 됨", "- 웹 검색: 됨\n- 읽지 못한 1차 자료: https://a.example/gh (404)"), ({ check }) => assert.match(check().stdout, /- 한계: "읽지 못한 1차 자료" 에 읽은 것이 있음: https:\/\/a\.example\/gh \(본문을 받았음\)/));
});

// 2026-12-28 macOS 의 Codex 세션(271mx): 받기가 HTTP 404 로 끝난 두 주소를 "읽은 것이 있음(본문을 받았음)" 으로 돌려보내, 틀에 없는 줄 이름으로 바꾸어 지나감
test("받기에 실패한 주소를 읽지 못했다고 적으면 두고, 본문을 받았거나 가져오기 도구로 읽은 주소면 돌려보냄", () => {
  const GONE = "https://docs.example/gone", READ = /"읽지 못한 1차 자료" 에 읽은 것이 있음: (\S+) \(본문을 받았음\)/;
  const saying = (url) => GOOD.replace("- 웹 검색: 됨", `- 웹 검색: 됨\n- 읽지 못한 1차 자료: ${url} (HTTP 404)`);
  const fail = (dir) => {
    const fake = join(dir, "fake-curl.cjs");
    writeFileSync(fake, `const cp = require("child_process"), real = cp.spawnSync;
cp.spawnSync = (name, args, o) => { if (name !== "curl") return real(name, args, o); require("fs").writeFileSync(args[args.indexOf("-o") + 1], "<p>Not Found</p>"); return { status: 0, stdout: "404\\ntext/html; charset=utf-8", stderr: "" }; };
require("module").syncBuiltinESMExports();`);
    const got = spawnSync(process.execPath, ["-r", fake, script, "fetch", dir, GONE], { env: ENV, encoding: "utf8" });
    assert.match(got.stdout, /^\[받지 못함\] https:\/\/docs\.example\/gone: HTTP 404/, got.stderr);
  };
  // Claude Code 의 가져오기 도구가 받은 응답 코드를 세션 기록에 둔 채 검사함
  const withClaude = (dir, file, code) => {
    const project = join(dir, "config", "projects", "p");
    mkdirSync(project, { recursive: true });
    const rows = [{ message: { content: [{ type: "tool_use", id: "p", name: "WebFetch", input: { url: GONE, prompt: "p" } }] } }, { toolUseResult: { code }, message: { content: [{ type: "tool_result", tool_use_id: "p", content: "text" }] } }];
    writeFileSync(join(project, "s-1.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n"));
    return spawnSync(process.execPath, [script, "check", file, dir], { env: { ...ENV, CLAUDE_CONFIG_DIR: join(dir, "config"), CLAUDE_CODE_SESSION_ID: "s-1" }, encoding: "utf8" });
  };
  withPages(saying(GONE), ({ dir, file, check }) => {
    fail(dir);
    assert.doesNotMatch(check().stdout, READ, "404 만 받음");
    assert.doesNotMatch(withClaude(dir, file, 404).stdout, READ, "가져오기 도구도 404 를 받음");
    assert.equal(READ.exec(withClaude(dir, file, 200).stdout)?.[1], GONE, "원문은 못 받았으나 가져오기 도구로 읽음");
  });
  withPages(saying("https://a.example/gh"), ({ check }) => assert.equal(READ.exec(check().stdout)?.[1], "https://a.example/gh"));
  withPages(saying(GONE), ({ check }) => assert.doesNotMatch(check().stdout, READ, "봇 확인 쪽일 수 있는 짧은 글"), { ...PAGES, [GONE]: "Checking your browser" });
});

// 2026-12-28 Windows 세션(207w): 따옴표 뒤에 "(항목 7)" 을 붙인 구절이 원문대로 고쳐도 두 번 걸리고 clean 도 거절되어, 부른 연쇄가 통째로 멈춤. 구절과 원문의 줄바꿈은 그 세션의 것
const SEMVER = "https://a.example/gh", RFC = "https://b.example/gl";
const SPECS = {
  ...PAGES,
  [SEMVER]: `${PAD}\ntest on a | replica\n\nMINOR version when you add functionality in a backward compatible\nmanner\n\n7. Minor version Y (x.Y.z | x > 0) MUST be incremented if new, backward\ncompatible functionality is introduced to the public API. It MAY include patch level changes.\n\nA "pre-release" version (alpha) is a version that may be unstable.\n`,
  [RFC]: `${PAD}\nWe run on a clone. Locks stay under 100ms.\n\n> The grammar element date-mday represents the day number within the\n> current month. The maximum value varies based on the month and year\n> as follows:\n\n- Pick one\n- Store dates | times in UTC and convert them on display\n`,
};
const MINOR = '"MUST be incremented if new, backward compatible functionality is introduced to the public API."', MDAY = '"The grammar element date-mday represents the day number within the current month."', MAXIMUM = '"The maximum value varies based on the month and year as follows:"';
const cited = (...rows) => GOOD.replace("\n## 품질 기준 후보", () => `${rows.map(([name, group, url, quote]) => `| ${name} | 품질 기준 | ${group} | ${url} | ${quote} |\n`).join("")}\n## 품질 기준 후보`);
const LOST_ONE = /^받은 원문에 없는 구절 1개\n/;

test("닫는 따옴표 뒤에 붙인 덧말은 구절로 보지 않고, 따옴표가 든 구절은 자르지 않음", () => {
  const text = cited(["마이너를 올림", "GitHub", SEMVER, `${MINOR} (항목 7)`], ["날짜 문법을 따름", "GitLab", RFC, `${MDAY} (5.7) / ${MAXIMUM} (5.7, "month")`], ["달마다 상한을 둠", "GitLab", RFC, `${MAXIMUM} RFC 3339 5.7 ${RFC}`], ["시험판을 나눔", "GitHub", SEMVER, '"pre-release" version (alpha) is a version that may be unstable']);
  withPages(text, ({ check }) => {
    const { stdout } = check();
    assert.match(stdout, /^관행 \d+줄이 글의 뜻과/);
    assert.match(stdout, /마이너를 올림[^]*?구절: MUST be incremented[^\n]*public API\.\n[^]*?It MAY include/, "앞뒤 문장을 찾음");
    assert.doesNotMatch(stdout, /항목 7|RFC 3339 5\.7/);
    assert.match(stdout, /시험판을 나눔[^]*?구절: pre-release" version \(alpha\) is a version that may be unstable/);
  }, SPECS);
  for (const quote of ['"pre-release" version (alpha) must never be shipped to any customer', '"MUST be incremented if new, breaking functionality is introduced" (항목 7)']) {
    withPages(cited(["마이너를 올림", "GitHub", SEMVER, quote]), ({ check }) => assert.match(check().stdout, LOST_ONE, quote), SPECS);
  }
});

test("원문에 없는 구절에는 바꿔 넣을 글을 보이고, 그대로 바꾸면 지남", () => withPages(cited(["달마다 상한을 둠", "GitLab", RFC, '"The maximum value depends on the month and year" (5.7)'], ["시각은 UTC 로 둠", "GitLab", RFC, '"Store all dates in UTC and convert on display"'], ["번역만 적음", "GitLab", RFC, '"달과 해에 따라 최댓값이 다르다"']), ({ check, edit }) => {
  const { stdout } = check(), near = [...stdout.matchAll(/바꿔 넣을 글\(원문에서 가장 가까운 곳\): (".*")$/gm)].map((m) => m[1]);
  assert.match(stdout, /^받은 원문에 없는 구절 3개\n/);
  assert.deepEqual(near, [MAXIMUM, '"Store dates \\| times in UTC and convert them on display"']);
  assert.match(stdout, /"달과 해에 따라 최댓값이 다르다" [^\n]*\n {2}바꿔 넣을 글: 받은 원문에 비슷한 글이 없음\n/);
  edit('"The maximum value depends on the month and year"', near[0]);
  edit('"Store all dates in UTC and convert on display"', near[1]);
  assert.match(check().stdout, /^받은 원문에 없는 구절 1개\n[^\n]*번역만 적음/);
}, SPECS));

test("원문에 없는 구절은 두 번만 청하고, 그 줄만 빼고 글을 냄", () => withPages(cited(["지어낸 관행", "GitHub", SEMVER, '"Always bump every version on Friday"']), ({ dir, file, check }) => {
  assert.match(check().stdout, LOST_ONE);
  touched(dir);
  assert.match(check().stdout, LOST_ONE);
  const next = check();
  assert.match(next.stdout, /^관행 \d+줄이 글의 뜻과/);
  assert.doesNotMatch(next.stdout, /지어낸 관행/);
  readRows(dir, next.stdout);
  const done = shared(dir, check);
  assert.equal(done.status, 0, done.stdout);
  assert.match(sent(done.stdout), /확인하지 못해 뺀 것: 지어낸 관행[^\n]*구절이 받은 원문에 없음/);
  assert.match(readFileSync(file, "utf8"), /\| 네 단계 이관 \| 작업 순서 \| Stripe/);
}));

test("부른 스킬이 있고 구절만 걸린 채 clean 을 부르면, 다음 check 가 그 줄만 빼고 이어 가고 다시 clean 하면 조사 못 함을 넘김", () => {
  for (const goOn of [true, false]) withPages(cited(["지어낸 관행", "GitHub", SEMVER, '"Always bump every version on Friday"']), ({ dir, file, check }) => {
    reached(dir);
    assert.match(check().stdout, LOST_ONE);
    const held = run("clean", dir, file);
    assert.equal(held.status, 1);
    assert.match(held.stdout, /\[다음 할 일\] 구절은 더 고치지 않아도 됨\.[^\n]*그대로 실행함: node "[^\n]* check "[^]*부른 스킬까지 멈추지 않음\n/);
    if (goOn) return assert.match(check().stdout, /^관행 \d+줄이 글의 뜻과/);
    const end = run("clean", dir, file);
    assert.equal(end.status, 0);
    assert.match(end.stdout, /\[넘길 글\]\n전문가 작업 방식 조사 못 함: [^]*\[넘길 글 끝\]/);
    return goesOn(end);
  }, SPECS, "--next", NEXT);
});

// 2026-12-28 Windows 세션(210w)의 한계 줄. 검색 결과에는 docs.gitlab.co.jp 만 있었음
test("이번 조사에서 본 적 없는 주소는 비슷한 본 주소와 함께 돌려보내고, 끝내 고치지 않으면 지운 뒤 그 사실을 적음", () => {
  const JP = "https://docs.gitlab.co.jp/ee/development/migration_style_guide.html", COM = JP.replace(".co.jp", ".com"), UNOPENED = `- 열지 않은 1차 자료: 마이그레이션 스타일 가이드(${COM} 계열 검색 결과만 봄), 공개 글 https://b.example/x`;
  const row = (type, part) => JSON.stringify({ type, message: { content: [part] } });
  const record = (dir, found) => {
    const project = join(dir, "config", "projects", "p");
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, "s-1.jsonl"), [row("assistant", { type: "tool_use", id: "1", name: "WebSearch", input: { query: "gh-ost replica test incident" } }), ...(found ? [row("user", { type: "tool_result", tool_use_id: "1", content: found })] : [])].join("\n"));
  };
  const flow = (found, fn) => withPages(GOOD.replace("- 웹 검색: 됨", `- 웹 검색: 됨\n${UNOPENED}`), ({ dir, file, edit }) => {
    record(dir, found);
    fn({ dir, file, edit, check: () => spawnSync(process.execPath, [script, "check", file, dir], { env: { ...ENV, CLAUDE_CONFIG_DIR: join(dir, "config"), CLAUDE_CODE_SESSION_ID: "s-1" }, encoding: "utf8" }) });
  });
  const results = `Links: [{"title":"guide","url":"${JP}"},{"title":"x","url":"https://b.example/x"},{"url":"https://a.example/old"}]`;
  flow(results, ({ dir, file, edit, check }) => {
    const { stdout } = check();
    assert.match(stdout, /^고칠 것 1개\. [^\n]*\n- 이번 조사에서 본 적 없는 주소: https:\/\/docs\.gitlab\.com\/ee\/development\/migration_style_guide\.html \([^\n]*<이 주소>\)\. 본 주소 가운데 비슷한 것: https:\/\/docs\.gitlab\.co\.jp\/ee\/development\/migration_style_guide\.html \.[^\n]*주소를 빼고 이름만 적음/);
    edit(COM, JP);
    assert.doesNotMatch(check().stdout, /본 적 없는 주소/);
    edit(JP, COM);
    writeFileSync(join(dir, "told.json"), JSON.stringify({ back: { form: 5 } }));
    const next = check();
    sheet(dir, idsIn(next.stdout).map((i) => [i, "적혀 있지 않음", "단계", "늘", "같음"]));
    const done = shared(dir, check);
    assert.equal(done.status, 0, done.stdout);
    assert.match(sent(done.stdout), /마이그레이션 스타일 가이드\(주소 확인 못 함 계열/);
    assert.match(sent(done.stdout), /본 적 없는 주소 1개를 지우고 "주소 확인 못 함" 으로 적음/);
    assert.ok(!readFileSync(file, "utf8").includes(COM));
    assert.ok(readFileSync(file, "utf8").includes("https://b.example/x"), "본 주소는 그대로 둠");
  });
  flow("", ({ check }) => assert.doesNotMatch(check().stdout, /본 적 없는 주소/, "검색 결과가 기록에 없으면 가리지 않음"));
});

// 2026-12-28 macOS 의 Codex 세션(232mx)이 404 를 받은 주소를 두고 "없음" 이라 답함
test("끝내 받지 못한 주소는 돌려보내지 않고 스크립트가 한계에 적음. 같은 글을 다른 자리에서 받았으면 적지 않음", () => {
  const LOST = "https://cloud.google.com/database-migration/docs/mysql/overview", body = "본문을 받음", none = "- 웹 검색: 됨\n- 읽지 못한 1차 자료: 없음";
  withPages(GOOD.replace("- 웹 검색: 됨", () => none), ({ dir, file, check }) => {
    const opened = (...rows) => appendFileSync(join(dir, "raw-opened.tsv"), rows.map((r) => `${r.join("\t")}\n`).join(""));
    opened([LOST, "HTTP 404"], ["https://a.example/gh", "HTTP 503"], ["https://a.example/gh", body]);
    sheet(dir, idsIn(check().stdout).map((i) => [i, "적혀 있지 않음", "단계", "늘", "같음"]));
    const done = shared(dir, check);
    assert.equal(done.status, 0, done.stdout);
    assert.ok(sent(done.stdout).includes(`\n- 읽지 못한 1차 자료: ${LOST} (HTTP 404). 받기 기록에서 옮김`), done.stdout);
    assert.doesNotMatch(sent(done.stdout), /읽지 못한 1차 자료: 없음|HTTP 503/);
    const before = readFileSync(file, "utf8");
    assert.equal(check().status, 0);
    assert.equal(readFileSync(file, "utf8"), before, "되풀이해도 같음");
    opened([LOST, body]);
    check();
    assert.doesNotMatch(readFileSync(file, "utf8"), /mysql\/overview/, "나중에 받았으면 지움");
  });
  const limits = (text, ...rows) => quotes.noteUnread(`# 전문가\n\n## 한계\n${text}\n`, rows.map(([url, result]) => ({ url, result }))).split("## 한계\n")[1].trim();
  const style = "https://docs.gitlab.com/ee/development/database/migration_style_guide.html", said = `- 읽지 못한 1차 자료: ${LOST} (HTTP 404). 대신 "다른 글" 을 읽음`;
  for (const [bad, good] of [[style, style.replace("/database", "")], ["https://docs.aws.amazon.com/dms/latest/userguide/CHAP_Tasks.CDC.html", "https://docs.aws.amazon.com/dms/latest/userguide/CHAP_Task.CDC.html"], ["https://old.example/blog/how-we-move-data", "https://new.example/posts/how-we-move-data/"]]) assert.equal(limits(none, [bad, "HTTP 404"], [good, body]), none, bad);
  for (const [bad, good] of [[LOST, LOST.replace("mysql", "postgres")], ["https://shopify.engineering/online-migrations", "https://stripe.com/blog/online-migrations"], ["https://a.example/mysql/getting-started", "https://a.example/postgres/getting-started"]]) assert.ok(limits(none, [bad, "HTTP 404"], [good, body]).includes(`${bad} (HTTP 404)`), bad);
  assert.equal(limits(said, [LOST, "HTTP 404"]), said, "이미 적은 주소는 다시 적지 않음");
  assert.equal(limits("- 웹 검색: 됨", ["https://me:pw@a.example/x?token=abc", "HTTP 403"]), "- 웹 검색: 됨\n- 읽지 못한 1차 자료: https://a.example/x (물음표 뒤는 뺌, HTTP 403). 받기 기록에서 옮김", "로그인 값과 물음표 뒤는 옮기지 않음");
});

// 2026-12-28 macOS 의 Codex 세션(210mx)의 한계 줄들
test("한계의 검색 주소도 Codex 의 셸 기록과 견주고, 없음과 항목이 함께 있으면 걸림. 끝내 고치지 않으면 없음 줄을 지움", () => {
  const DDG = "https://html.duckduckgo.com/html/?q=site%3Agithub.com%2Fgithub%2Fgh-ost+cutover+documentation", WRONG = DDG.replace("cutover", "cut-over");
  const limits = `- 웹 검색: 일부 못 함(검색 주소 ${WRONG} 에서 DuckDuckGo anomaly/captcha 본문 응답)\n- 읽지 못한 1차 자료: 없음\n- 읽지 못한 1차 자료: https://docs.gitlab.com/ee/development/database/mitigations.html (HTTP 404)`;
  withPages(GOOD.replace("- 웹 검색: 됨", () => limits), ({ dir, file, edit }) => {
    const day = join(dir, "codex", "sessions", "2026", "12", "28"), call = (id, cmd) => ({ payload: { type: "custom_tool_call", call_id: id, name: "exec", input: `const r = await tools.exec_command({cmd:"${cmd}"});` } });
    mkdirSync(day, { recursive: true });
    writeFileSync(join(day, "rollout-x-t-1.jsonl"), [call("a", `curl -sSL '${DDG}'`), call("b", "curl -sSL https://docs.gitlab.com/ee/development/database/mitigations.html https://a.example/old https://b.example/x"), call("c", `cat > lfm.md <<'EOF'\\n${WRONG}\\nEOF`)].map((r) => JSON.stringify(r)).join("\n"));
    const check = () => spawnSync(process.execPath, [script, "check", file, dir], { env: { ...ENV, CODEX_HOME: join(dir, "codex"), CODEX_THREAD_ID: "t-1" }, encoding: "utf8" });
    const { stdout } = check();
    assert.match(stdout, /\n- 한계: "읽지 못한 1차 자료" 에 "없음" 과 항목이 함께 있음/);
    assert.ok(stdout.includes(`본 적 없는 주소: ${WRONG} (`) && stdout.includes(`비슷한 것: ${DDG} .`), stdout);
    edit(WRONG, DDG);
    writeFileSync(join(dir, "told.json"), JSON.stringify({ back: { form: 5 } }));
    sheet(dir, idsIn(check().stdout).map((i) => [i, "적혀 있지 않음", "단계", "늘", "같음"]));
    const done = shared(dir, check);
    assert.equal(done.status, 0, done.stdout);
    assert.doesNotMatch(sent(done.stdout), /1차 자료: 없음|본 적 없는 주소|함께 있음/);
    assert.match(sent(done.stdout), /1차 자료: https:\/\/docs\.gitlab\.com[^\n]*404/);
  });
  for (const [kind, other] of [["읽지 못한", "열지 않은"], ["열지 않은", "읽지 못한"]]) {
    const at = (...lines) => problems("- 웹 검색: 됨", ["- 웹 검색: 됨", ...lines].join("\n"));
    assert.match(at(`- ${kind} 1차 자료: 없음`, `- ${kind} 1차 자료: https://a.example/z (HTTP 403)`), /함께 있음/);
    assert.doesNotMatch(at(`- ${kind} 1차 자료: 없음`, `- ${other} 1차 자료: https://a.example/z (HTTP 403)`), /함께 있음/);
  }
});

// 2026-12-28 Rocky 8 세션(210r2). 쪽의 필자는 Danilo Sato 인데 사이트의 이름으로 그룹을 세움. 저장한 세션 50개 가운데 10개가 이 쪽을 그렇게 적음
const PARALLEL = "https://martinfowler.com/bliki/ParallelChange.html";
const SATO = `<html><title>Parallel Change</title><body><p>Mastodon</p><p>BGG</p><h1>Parallel Change</h1><p class = 'date'>13 May 2014</p><p class = 'name'><a href = 'http://www.dtsato.com/' rel = 'author'>Danilo Sato</a></p><p>evolutionary design</p><p>${PAD}</p><p>In the expand phase you augment the interface to support both the old and the new versions.</p></body></html>`;
test("쪽에 적힌 필자를 fetch 가 보이고, 사람 이름으로 세운 그룹이 그 필자와 다르면 보낼 글 전에 돌려보냄", () => {
  const text = GOOD.replace("| Stripe | 이관 글 공개 | https://c.example/st |", `| Martin Fowler | 병행 변경 패턴을 정리해 널리 인용됨. 개인 글이라 근거가 약함 | ${PARALLEL} |`).replaceAll("| Stripe | https://c.example/st |", `| Martin Fowler | ${PARALLEL} |`)
    .replace('"four steps"', '"In the expand phase you augment the interface"').replace('"lag spiked"', '"support both the old and the new versions"').replaceAll("| Stripe |", "| Martin Fowler |");
  withPages(text, ({ dir, file, check }) => {
    const fake = join(dir, "fake-curl.cjs");
    writeFileSync(join(dir, "page.html"), SATO);
    writeFileSync(fake, `const cp = require("child_process"), real = cp.spawnSync;
cp.spawnSync = (name, args, o) => { if (name !== "curl") return real(name, args, o); require("fs").copyFileSync(${JSON.stringify(join(dir, "page.html"))}, args[args.indexOf("-o") + 1]); return { status: 0, stdout: "200\\ntext/html; charset=utf-8", stderr: "" }; };
require("module").syncBuiltinESMExports();`);
    const got = spawnSync(process.execPath, ["-r", fake, script, "fetch", dir, PARALLEL], { env: ENV, encoding: "utf8" });
    assert.match(got.stdout, /^\[받음\] https:\/\/martinfowler\.com\/bliki\/ParallelChange\.html \(\d+자, \d+줄, 필자: Danilo Sato, 제목: Parallel Change\): /, got.stderr);
    assert.match(readFileSync(join(dir, "raw-opened.tsv"), "utf8"), /ParallelChange\.html\t본문을 받음\n$/);
    const back = check();
    assert.equal(back.status, 1);
    assert.match(back.stdout, /^고칠 것 1개\. [^\n]*\n- 고른 그룹: "Martin Fowler" 의 글로 적은 쪽의 필자는 Danilo Sato 임\(https:\/\/martinfowler\.com\/bliki\/ParallelChange\.html\)\. /);
    writeFileSync(file, text.replaceAll("Martin Fowler", "Danilo Sato"));
    assert.doesNotMatch(check().stdout, /필자/, "이름을 고치면 다시 묻지 않음");
    writeFileSync(file, text);
    writeFileSync(join(dir, "told.json"), JSON.stringify({ back: { form: 5 } }));
    sheet(dir, idsIn(check().stdout).map((i) => [i, "적혀 있지 않음", "단계", "늘", "같음"]));
    const done = shared(dir, check);
    assert.equal(done.status, 0, done.stdout);
    assert.match(sent(done.stdout), /- 검사에서 걸린 채 남은 것: 고른 그룹: "Martin Fowler" 의 글로 적은 쪽의 필자는 Danilo Sato 임/, "끝내 고치지 않으면 답에 드러남");
  });
});

test("필자는 JSON-LD, By 줄, 머리의 날짜 아래 이름 줄에서만 읽고, 조직 그룹과 필자를 모르는 쪽은 막지 않음", () => {
  assert.deepEqual(authorsIn('x\n{"@type":"BlogPosting","author":[{"@type":"Person\nname":"Jacqueline Xu\nurl":"https://github.com/x"}]}'), ["Jacqueline Xu"]);
  assert.deepEqual(authorsIn('{"author":{"@type":"Organization\nname":"GitLab"}}'), []);
  assert.deepEqual(authorsIn("Title\nby Paarth Madan\nPublished on Sep 24, 2021"), ["Paarth Madan"]);
  assert.deepEqual(authorsIn("Title\nWritten by\nShlomi Noach\n@shlomi-noach"), ["Shlomi Noach"]);
  assert.deepEqual(authorsIn("Title\nBy Kent Beck and Martin Fowler"), ["Kent Beck", "Martin Fowler"]);
  for (const none of ["By use case\nAgentic commerce", "By Default Hash keys will be strings", `${PAD}\n2023-10-18\nDeveloper Tooling`, "Parallel Change\n13 May 2014\nevolutionary design", ""]) assert.deepEqual(authorsIn(none), [], none);
  const said = (group, url, by, reason = "이관 글 공개") => review(GOOD.replace("| Stripe | 이관 글 공개 | https://c.example/st |", `| ${group} | ${reason} | ${url} |`).replaceAll("| Stripe |", `| ${group} |`), [], { authors: (u) => (u === url ? by : []) }).problems.filter((p) => p.includes("필자"));
  for (const group of ["Martin Fowler", "Martin Fowler (ThoughtWorks)", "ThoughtWorks (Martin Fowler 글)"]) assert.equal(said(group, PARALLEL, ["Danilo Sato"]).length, 1, group);
  for (const [group, url, by, reason] of [
    ["Martin Fowler", PARALLEL, []], ["Martin Fowler", PARALLEL, ["Martin Fowler"]], ["Martin Fowler", PARALLEL, ["Pramod Sadalage", "Martin J. Fowler"]], ["Danilo Sato (martinfowler.com)", PARALLEL, ["Danilo Sato"]], ["martinfowler.com", PARALLEL, ["Danilo Sato"]],
    ["GitHub", "https://github.blog/x", ["Shlomi Noach"]], ["Stripe Engineering", "https://stripe.com/blog/online-migrations", ["Jacqueline Xu"]], ["Google Cloud", "https://cloud.google.com/blog/x", ["Jane Doe"]], ["Netflix Technology Blog", "https://medium.com/x", ["Jane Doe"]],
    ["Red Hat", "https://www.redhat.com/en/blog/x", ["Jane Doe"], "조직, 필자 Jane Doe"],
  ]) assert.deepEqual(said(group, url, by, reason), [], group);
});

// 같은 세션의 반대 근거. 이슈는 검색 결과의 제목만 봤고, 받은 문서에는 PT-2531 이 없음
const ISSUE = "https://github.com/github/gh-ost/issues/799", GUIDE = "https://d.example/pt";
const TITLE_ONLY = `${ISSUE} — 컷오버가 락 대기 타임아웃으로 반복 실패(제목 "ERROR Timeout while waiting for events up to lock"). 교체 단계의 락 경합 위험`;
const NO_QUOTE = `${GUIDE} 같은 출처: 복제 지연 확인이 버전에 따라 막힐 수 있음(PT-2531 류 보고). 지연 확인 경로를 먼저 시험할 것`;
test("반대 근거의 주소는 연 것이어야 하고 구절이 받은 글에 있어야 함. 한 번에 모두 보이고, 끝내 고치지 않은 칸만 확인하지 못함으로 적음", () => {
  const row = (type, part) => JSON.stringify({ type, message: { content: [part] } });
  const text = GOOD.replace("찾지 못함(gh-ost replica test incident)", () => TITLE_ONLY).replace('https://b.example/x "clone was stale"', () => NO_QUOTE);
  withPages(text, ({ dir, file, edit, check }) => {
    const project = join(dir, "config", "projects", "p"), env = { ...ENV, CLAUDE_CONFIG_DIR: join(dir, "config"), CLAUDE_CODE_SESSION_ID: "s-1" };
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, "s-1.jsonl"), [row("assistant", { type: "tool_use", id: "0", name: "Bash", input: { command: `echo ${dir}` } }), row("assistant", { type: "tool_use", id: "1", name: "WebSearch", input: { query: "gh-ost replica test incident" } }),
      row("user", { type: "tool_result", tool_use_id: "1", content: `Links: [{"title":"ERROR Timeout while waiting for events up to lock","url":"${ISSUE}"},{"url":"${GUIDE}"},{"url":"https://a.example/old"}]` })].join("\n"));
    const logged = () => spawnSync(process.execPath, [script, "check", file, dir], { env, encoding: "utf8" });
    const first = logged().stdout;
    assert.match(first, /^고칠 것 1개\. [^\n]*\n- 공통 관행 1, 2번째 줄: 반대 근거를 확인하지 못함\n {2}1번째 줄: 이번에 열지 않은 주소: https:\/\/github\.com\/github\/gh-ost\/issues\/799\n {2}2번째 줄: 원문 구절 없이 적음: https:\/\/d\.example\/pt\n/);
    assert.doesNotMatch(check().stdout, /열지 않은 주소/, "기록을 볼 수 없으면 열지 않았다고 하지 않음");
    edit(NO_QUOTE, `${GUIDE} "the tool will not work if any triggers exist (PT-2531)"`);
    edit('"four steps"', '"five big steps"');
    const second = logged().stdout;
    assert.match(second, /\n {2}2번째 줄: 받은 원문에 없는 구절: "the tool will not work if any triggers [^\n]*https:\/\/d\.example\/pt\n {4}원문에서 가장 가까운 곳: "The use of triggers means that the tool will not work if any triggers are already defined on the table\."/);
    assert.match(second, /^고칠 것 2개[^]*\n- 받은 원문에 없는 구절 1개\n[^]*네 단계 이관 \(Stripe\): "five big steps"/, "근거 표의 없는 구절도 같은 글에 나옴");
    edit('"five big steps"', '"four steps"');
    writeFileSync(join(dir, "told.json"), JSON.stringify({ back: { form: 5 } }));
    sheet(dir, idsIn(logged().stdout).map((i) => [i, "적혀 있지 않음", "단계", "늘", "같음"]));
    const done = shared(dir, logged);
    assert.equal(done.status, 0, done.stdout);
    const now = readFileSync(file, "utf8");
    assert.match(now, /"test on a \\\| replica" \| 확인하지 못함\(이번에 열지 않은 주소: https:\/\/github\.com\/github\/gh-ost\/issues\/799\) \|\n/);
    assert.match(now, /"run on a clone" \| 확인하지 못함\(받은 원문에 없는 구절: [^\n]*https:\/\/d\.example\/pt\) \|\n/);
    assert.match(sent(done.stdout), /- 검사에서 걸린 채 남은 것: 공통 관행 1, 2번째 줄: 반대 근거를 확인하지 못함$/m);
    assert.equal(logged().stdout, done.stdout, "다시 검사해도 같음");
  });
  withPages(GOOD.replace("https://b.example/x", "https://b.example/unread"), ({ check }) => {
    assert.match(check().stdout, /원문을 받음: [^\n]*"https:\/\/b\.example\/unread"\n/, "반대 근거의 쪽도 함께 받게 함");
    assert.doesNotMatch(check().stdout, /원문을 받음|반대 근거를 확인/, "받지 못한 쪽은 한 번만 청하고 막지 않음");
  });
  const said = (cell, log) => review(swap('https://b.example/x "clone was stale"', cell), [], log).problems.filter((p) => p.includes("반대 근거"));
  for (const cell of ["찾지 못함(gh-ost clone incident)", "찾지 않음(HTTP 403)", 'https://b.example/x — “clone was stale for days” 복제본이 낡음', 'https://s.example/?q=clone "clone was stale for days"']) assert.deepEqual(said(cell, { closed: () => cell.includes("s.example") }), [], cell);
  assert.match(said("확인하지 못함").join(), /2번째 줄: 앞에서 확인하지 못함/, "모델이 스스로 적어도 지나가지 않음");
});

test("new 는 SKILL.md 에 적힌 인자를 모두 받아 다시 보이고, 틀리면 까닭과 고친 명령을 냄. --out 이 아닌 파일로 검사하면 한 번 알림", () => inDir((file) => {
  const skill = readFileSync(join(here, "..", "SKILL.md"), "utf8").replace(/\r\n/g, "\n"), section = /\n## 인자\n([^]*?)\n## /.exec(skill)[1];
  const named = (s) => [...s.matchAll(/--([a-z-]+)/g)].map((m) => m[1]).sort();
  const takes = Object.keys(report.NEW_OPTIONS ?? {}).sort();
  assert.deepEqual(named(/^argument-hint: (.*)$/m.exec(skill)[1]), takes, "앞머리와 스크립트가 같음");
  assert.deepEqual(named([...section.matchAll(/^- `(--[^`]*)`/gm)].map((m) => m[1]).join(" ")), takes, "인자 절과 스크립트가 같음");
  assert.deepEqual(named(/^ARGUMENTS: (.*)$/m.exec(skill)[1]), takes);

  const cwd = dirname(file), out = join(realpathSync(cwd), "run", "01-masters.md");
  // ultra-chain 과 ultra-interview 가 넘기는 꼴
  for (const args of [["리허설", "--no-questions", "--out", "run/01-masters.md", "--next", NEXT], ["--no-questions", `--next=${NEXT}`, "--out=run/01-masters.md", "리허설"]]) {
    const r = runIn(cwd, "new", ...args), dir = newDir(r), start = JSON.parse(readFileSync(join(dir, ".start.json"), "utf8"));
    try {
      assert.deepEqual([start.methods, start.next, realpathSync(cwd) + start.out.slice(start.cwd.length)], [["리허설"], NEXT, out]);
      assert.match(r.stderr, /--out 을 받음: [^\n]*01-masters\.md [^\n]*\n--no-questions 를 받음: /);
      writeFileSync(file, GOOD);
      const first = run("check", file, dir);
      assert.equal(first.status, 1);
      assert.match(first.stdout, /^결과 파일이 받은 --out 과 다름: [^\n]*\n\n\[다음 할 일\] 결과를 [^\n]*01-masters\.md 에 쓰고 실행함: node "[^"]+" check "[^"]*01-masters\.md" "/);
      assert.doesNotMatch(run("check", file, dir).stdout, /--out/, "한 번만 알림");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  for (const [args, why, fixed] of [
    [["리허설", "--out"], '--out 에 값이 없음. 맞는 꼴: --out "<파일>"', 'new "리허설" --out "<파일>"'],
    [["리허설", "--out", "--no-questions"], "--out 에 값이 없음", 'new "리허설" --out "<파일>" --no-questions'],
    [["리허설", "--out", cwd], "파일이 아니라 폴더임", `new "리허설" --out "${cwd}/lfm.md"`],
    [["리허설", "--no-questions=yes"], "값을 주지 않음(받은 값 yes)", 'new "리허설" --no-questions'],
    [["리허설", "--quiet", "--out", "a.md"], '모르는 인자 --quiet. 받는 인자: --out "<파일>", --no-questions, --next "<할 일>"', 'new "리허설" --out "a.md"'],
    [["--out", "a.md"], "중심 방법이 없음", 'new "<중심 방법>" "<중심 방법>" --out "a.md"'],
  ]) {
    const r = runIn(cwd, "new", ...args);
    assert.equal(r.status, 2, args.join(" "));
    assert.equal(r.stdout, "", "거부하면 폴더를 만들지 않음");
    assert.ok(r.stderr.includes(why) && r.stderr.trimEnd().endsWith(fixed), r.stderr);
  }
}));

// 2026-12-29 Rocky 8 의 Codex 세션(215rx): 반대 근거의 검색을 -o 로 저장만 하고 열지 않은 채 "찾지 못함" 이라 적음
test("검색 결과를 파일로만 받고 읽지 않았으면 그 파일을 읽는 명령을 내고, 끝내 읽지 않으면 찾은 것이 아니라고 적음", () => {
  withPages(GOOD, ({ dir, file }) => {
    const day = join(dir, "codex", "sessions", "2026", "12", "29"), kept = join(dir, "counter-search.html"), log = [];
    mkdirSync(day, { recursive: true });
    const run = (cmd) => log.push(JSON.stringify({ payload: { type: "custom_tool_call", call_id: `c${log.length}`, name: "exec", input: `const r = await tools.exec_command({cmd:${JSON.stringify(cmd)}});` } }));
    const check = () => { writeFileSync(join(day, "rollout-x-t-1.jsonl"), log.join("\n")); return spawnSync(process.execPath, [script, "check", file, dir], { env: { ...ENV, CODEX_HOME: join(dir, "codex"), CODEX_THREAD_ID: "t-1" }, encoding: "utf8" }); };
    const fresh = () => writeFileSync(join(dir, "told.json"), "{}"), search = (q, to) => `curl -sSL "https://www.google.com/search?q=${q}" ${to}`;
    run("curl -sSL https://a.example/old https://b.example/x");
    run(search("gh-ost+replica+test+incident", `-o "${kept}"`));
    assert.match(check().stdout, /\n- 한계: 검색은 했으나 결과를 모두 파일로만 받고 읽지 않음\. 받은 파일이 없으므로 "gh-ost replica test incident" 를 다시 검색하고/);
    // 읽은 검색이 하나도 없이 끝남
    const before = readFileSync(file, "utf8"), end = () => { writeFileSync(join(dir, "told.json"), JSON.stringify({ back: { form: 5, search: 2 } })); sheet(dir, idsIn(check().stdout).map((i) => [i, "적혀 있지 않음", "단계", "늘", "같음"])); return shared(dir, check); };
    assert.match(sent(end().stdout), /\n- 웹 검색: 하지 않음\(검색 결과를 파일로만 받고 읽지 않음\)(?:\n|$)/);
    writeFileSync(file, before);
    writeFileSync(kept, `<html><script>var a = 1;</script><h3><a href="/url?q=https%3A%2F%2Fa.example%2Fx&amp;sa=U">gh-ost 사고</a></h3> 원인</html>`);
    run(search("zero+downtime", "| head -c 2000"));
    fresh();
    const { stdout } = check(), [, tool, read] = /지금 실행해 결과를 읽음: node "([^"]+)" read "([^"]+)"\. 읽은 뒤/.exec(stdout) ?? [];
    assert.match(stdout, /\n- 공통 관행: 검색은 했으나 결과를 읽지 않음: "gh-ost replica test incident"\. /);
    assert.doesNotMatch(stdout, /검색한 기록이 없음|한 번도 없음/);
    const reading = () => spawnSync(process.execPath, [tool, "read", read], { encoding: "utf8" }).stdout;
    assert.equal(reading(), "\ngh-ost 사고\n 원인\n\n결과의 주소:\nhttps://a.example/x\n");
    // 끝내 읽지 않음
    const done = end(), text = readFileSync(file, "utf8");
    assert.equal(done.status, 0, done.stdout);
    assert.match(text, /\| 찾지 않음\(검색 결과를 파일로만 받고 읽지 않음\) \|/);
    assert.match(sent(done.stdout), /공통 관행 1줄의 반대 근거: "찾지 못함" 이라 적었으나 결과를 본 반대 근거 검색이 없어 "찾지 않음" 으로 고침/);
    assert.equal(sent(check().stdout), sent(done.stdout), "되풀이해도 같음");
    // 알려 준 명령으로 읽음
    writeFileSync(file, before);
    fresh();
    const at = "node /h/skills/banker-lfm/scripts/lfm-report.mjs read";
    run(`${at} "${read}"`);
    assert.doesNotMatch(check().stdout, /읽지 않음/);
    // 읽어 보니 확인 쪽이면 "찾지 않음" 으로 적게 하고, 그렇게 적으면 지남
    writeFileSync(kept, '<html><noscript><meta content="0;url=/httpservice/retry/enablejs?sei=1"></noscript></html>');
    assert.match(reading(), /^\[결과 없는 쪽\] /);
    log.push(JSON.stringify({ payload: { type: "custom_tool_call_output", call_id: `c${log.length - 1}`, output: [{ type: "input_text", text: reading() }] } }));
    fresh();
    assert.match(check().stdout, /\n- 공통 관행: 검색이 봇 확인 쪽이나 오류를 내 결과가 없었는데 "찾지 못함" 으로 적음: "gh-ost replica test incident"\. "찾지 않음\(봇 확인 쪽: /);
  });
});

// 2026-12-28 macOS 의 Codex 세션(222mx): curl -o /tmp/... 가 저장에 실패하자 fetch 를 부르지 않고 clean 으로 "조사 못 함" 을 냄
test("받은 쪽을 저장하지 못했거나 응답이 왔는데 fetch 로 받지 않았으면 두 번까지 돌려보내고, 망이 끊겼으면 바로 끝냄", () => {
  const LOST = "curl: (56) Failure writing output to destination, passed 1369 returned 4294967295", DEAD = "curl: (6) Could not resolve host: x.example", GOOGLE = "https://www.google.com/search?q=a", A = "https://a.example/doc.md?plain=1", B = "https://b.example/how";
  const to = (url) => `curl -sSL '${url}' -o /tmp/x`, REASON = "받은 것을 저장하지 못함(curl: (56) Failure writing output to destination)";
  const goes = ({ rows, next = [], opened = "" }, look) => {
    const home = mkdtempSync(join(tmpdir(), "lfm-unsaved-")), day = join(home, "sessions", "2026", "12", "29"), env = { ...ENV, CODEX_HOME: home, CODEX_THREAD_ID: "t-1" };
    const made = spawnSync(process.execPath, [script, "new", "리허설", ...next], { env, encoding: "utf8" }), dir = newDir(made);
    try {
      mkdirSync(day, { recursive: true });
      writeFileSync(join(day, "rollout-x-t-1.jsonl"), [["node lfm-report.mjs new", dir], ...rows].flatMap(([cmd, out], i) => [
        { payload: { type: "custom_tool_call", call_id: `c${i}`, name: "exec", input: `const r = await tools.exec_command({cmd:${JSON.stringify(cmd)}});` } },
        { payload: { type: "custom_tool_call_output", call_id: `c${i}`, output: [{ type: "input_text", text: "Script completed\nOutput:\n" }, { type: "input_text", text: `${out}\n` }] } }]).map((r) => JSON.stringify(r)).join("\n"));
      if (opened) writeFileSync(join(dir, "raw-opened.tsv"), opened);
      look(() => spawnSync(process.execPath, [script, "clean", dir, "lfm.md"], { env, encoding: "utf8" }), dir, made);
    } finally { rmSync(home, { recursive: true, force: true }); rmSync(dir, { recursive: true, force: true }); }
  };
  const twice = (clean, dir, urls) => {
    for (let i = 0; i < 2; i += 1) {
      const r = clean();
      assert.equal(r.status, 1, r.stdout + r.stderr);
      assert.ok(existsSync(dir) && /^폴더를 아직 지우지 않음\. /.test(r.stdout) && !r.stdout.includes("보낼 글"), r.stdout);
      assert.ok(r.stdout.includes(`할 일] 쪽을 이 명령으로 받아 `) && r.stdout.includes(` fetch "${dir}" ${urls.map((u) => `"${u}"`).join(" ")}\n`) && r.stdout.includes(` check "<결과 파일>" "${dir}"\n`), r.stdout);
    }
    const end = clean();
    assert.ok(end.status === 0 && !existsSync(dir), end.stdout);
    return end.stdout;
  };
  // 저장 실패만. 그 글에는 "웹 조사 불가" 로 바꾸라는 말이 없음
  goes({ rows: [[`${to(GOOGLE)}; ${to(A)}`, `${LOST}\n${LOST}`]] }, (clean, dir, made) => {
    assert.ok(made.stderr.includes(` fetch "${dir}" "<주소>" --find "<찾을 말>"`), made.stderr);
    const out = twice(clean, dir, [A]);
    assert.ok(sent(out).startsWith(`전문가 작업 방식 조사 못 함: ${REASON}\n- https://a.example/doc.md: ${REASON}`), out);
    assert.doesNotMatch(out, /웹 조사 불가|읽지 못함/);
  });
  // 저장 실패와 연결 실패가 섞임: 연결되지 않은 주소는 다시 받게 하지 않음
  goes({ rows: [[to(A), LOST], [to(B), DEAD]] }, (clean, dir) => assert.ok(sent(twice(clean, dir, [A])).includes(`${REASON}\n- https://a.example/doc.md: ${REASON}\n- https://b.example/how: ${DEAD}`)));
  // 검색만 저장하지 못함, 화면에만 받음
  goes({ rows: [[to(GOOGLE), LOST]] }, (clean, dir) => assert.ok(sent(twice(clean, dir, ["<공식 문서나 원본 저장소의 주소>"])).includes(REASON)));
  goes({ rows: [[`curl -sSL ${B}`, "<html><body>글</body></html>"]] }, (clean, dir) => assert.match(sent(twice(clean, dir, [B])), /연 쪽에서 본문을 받지 못함/));
  // 셸이 파일을 만들지 못함: curl 이 돌지 않아 웹이 열렸다고 하지 않음. fetch 로도 연결되지 않았으면 바로 끝남
  const SHELL = "zsh:1: operation not permitted: /System/bk-no", asked = `curl -sSL '${A}' > /System/bk-no`;
  goes({ rows: [[asked, SHELL]] }, (clean, dir) => {
    const { stdout } = clean();
    assert.ok(stdout.startsWith(`폴더를 아직 지우지 않음. 연결 실패가 아니라 파일에 쓰지 못함(${SHELL}). 웹이 열렸는지는 이 오류로 알 수 없음. `) && !stdout.includes("데이터는 왔으므로"), stdout);
    assert.ok(stdout.includes(` fetch "${dir}" "${A}"\n`), stdout);
    clean();
    assert.ok(sent(clean().stdout).startsWith(`전문가 작업 방식 조사 못 함: 파일에 쓰지 못함(${SHELL})\n`));
  });
  goes({ rows: [[asked, SHELL]], opened: `${A}\t${DEAD}\n` }, (clean, dir) => { const r = clean(); assert.ok(r.status === 0 && !existsSync(dir) && r.stdout.includes("조사 못 함: 연 쪽에서 본문을 받지 못함\n") && r.stdout.includes("웹 조사 불가"), r.stdout); });
  // 다른 스킬이 부름: 마지막 줄이 그 스킬의 다음 단계로 바로 보내지 않음
  goes({ rows: [[to(A), LOST]], next: ["--next", "2단계로 감"] }, (clean, dir) => {
    const { stdout } = clean();
    assert.ok(stdout.includes("\n[다음 할 일] 쪽을 이 명령으로 받아") && /지금 할 일: 위의 \[다음 할 일\]\.[^\n]*2단계로 감\n$/.test(stdout), stdout);
    clean();
    assert.match(clean().stdout, /\[넘길 글\]\n전문가 작업 방식 조사 못 함: 받은 것을 저장하지 못함[^]*지금 할 일: 2단계로 감\n$/);
    assert.ok(!existsSync(dir));
  });
  // 바로 끝남: 망이 끊김, fetch 가 응답을 받음
  for (const [rows, opened, reason] of [[[[to(A), DEAD], [to(B), "curl: (7) Failed to connect to b.example port 443"]], "", "연 쪽에서 본문을 받지 못함"], [[[to(A), LOST]], `${A}\tHTTP 403\n`, "연 쪽에서 본문을 받지 못함"], [[], "", "결과를 검사한 기록이 없음"]]) {
    goes({ rows, opened }, (clean, dir) => { const r = clean(); assert.ok(r.status === 0 && !existsSync(dir) && sent(r.stdout).startsWith(`전문가 작업 방식 조사 못 함: ${reason}\n`), r.stdout); });
  }
});

test("절과 칸이 빠진 파일도 다섯 번 뒤에는 죽지 않고 글을 냄", () => {
  for (const text of ["", "# 전문가 작업 방식: X\n", GOOD.replace(/## 한계[^]*$/, ""), GOOD.replace(/\| 원문 구절/g, "| 구절"), GOOD.replace(/## 계획 적용 항목[^]*?(?=## 한계)/, "")]) {
    withPages(text, ({ dir, check }) => {
      writeFileSync(join(dir, "told.json"), JSON.stringify({ back: { form: 5, read: 5 } }));
      let r = check();
      for (let i = 0; i < 4 && r.status === 1; i += 1) r = check();
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.match(sent(r.stdout), /^전문가 작업 방식 조사 못 함: 검사를 마치지 못함\(뜻을 가린 관행이 하나도 없음\)\n/);
      assert.doesNotMatch(sent(r.stdout), /undefined|NaN/);
    });
  }
});

// ---------- 누구의 글인가 ----------

// 묻는 것에 모두 답하며 글이 나올 때까지 검사함. 공통 관행은 구절마다 첫 낱말들로 "같음", 짝과 방법의 줄은 "다름"
function toEndShared(dir, check) {
  const seen = [];
  for (let i = 0; i < 25; i += 1) {
    touched(dir);
    const r = check(), out = r.stdout;
    seen.push(out);
    if (r.status === 0) return { r, seen };
    hitsAll(out).forEach((h) => more(dir, [h.id, opening(h.quote), "다름", "이 줄은 표를 옮기는 차례를 말함"]));
    if (/^관행 \d+줄이 글의 뜻과/.test(out)) readRows(dir, out);
    for (const part of /^공통 관행 \d+개의 구절들이/.test(out) ? out.split(/^(?=[0-9a-f]{6} \| )/m).slice(1) : []) more(dir, [part.slice(0, 6), ...[...part.matchAll(/^ {5}구절: (.*)$/gm)].map((m) => opening(m[1])), "같음"]);
    pairsIn(out).forEach((p) => more(dir, differ(p)));
  }
  assert.fail(`끝나지 않음\n${seen.pop()}`);
}

// 2026-12-30 의 두 세션: Rocky 8 은 제3자의 안내 사이트를, Windows 는 남이 따로 둔 저장소에 바깥 사람이 올린 PR 을 "GitHub (gh-ost)" 의 근거로 닮
const OUTSIDER = "https://www.zero-downtime-schema.com/online-schema-change-tools/cutting-over-gh-ost-migrations-safely/", FORKED = "https://github.com/openark/gh-ost/pull/14";
test("근거 주소의 주인이 고른 그룹이 아니면 걸리고, 같은 주인이거나 받은 쪽의 필자나 게시자로 확인되면 지남", () => {
  const { foreignRows, ownerOf } = claims, GHOST = "https://github.com/github/gh-ost/blob/master/doc/cut-over.md";
  const foreign = (group, at, urls, pages = {}, barred = []) => foreignRows(urls.map((u) => ({ group, urls: [u] })), [{ group, url: at }], (u) => pages[u] ?? {}, barred).map((f) => f.url);
  assert.deepEqual([OUTSIDER, FORKED, "https://api.github.com/repos/Openark/gh-ost/issues/1", "https://web.archive.org/web/2020/https://stripe.com/blog", "https://tech.kakao.co.kr/x", "https://jane.github.io/x", "https://docs.rs/clap/latest"].map((u) => ownerOf(u).key),
    ["zero-downtime-schema.com", "github:openark", "github:openark", "stripe.com", "kakao.co.kr", "jane.github.io", "docs.rs/clap"]);
  const said = { [OUTSIDER]: { title: "Safe gh-ost Cut-Over: Postpone, Lock Timeout and Retries | Zero-Downtime Schema", text: "gh-ost by GitHub", authors: [] }, [FORKED]: { title: "Cut-over should wait by ccoffey \u00b7 Pull Request #14 \u00b7 openark/gh-ost \u00b7 GitHub", text: "forked from github/gh-ost", authors: [] } };
  for (const group of ["GitHub (gh-ost)", "GitHub gh-ost", "GitHub"]) assert.deepEqual(foreign(group, GHOST, [GHOST, OUTSIDER, FORKED], said), [OUTSIDER, FORKED], group);
  assert.deepEqual(foreign("GitHub (gh-ost)", FORKED, [FORKED], said), [FORKED], "그 주소만 달아도 저장소의 주인은 GitHub 가 아님");
  // 정직한 것. 지난 결과 113개에 있던 그룹과 주소
  for (const [group, at, url] of [["GitHub", "https://docs.github.com/x", "https://github.blog/y"], ["GitHub (gh-ost)", GHOST, "https://raw.githubusercontent.com/github/gh-ost/master/README.md"], ["GitLab Database Engineering", "https://docs.gitlab.com/x", "https://gitlab.com/gitlab-org/gitlab/-/issues/1"],
    ["Percona", "https://docs.percona.com/x", "https://www.percona.com/blog/y"], ["Vitess", "https://vitess.io/docs", "https://github.com/vitessio/vitess"], ["AWS Database Migration Service", "https://docs.aws.amazon.com/dms", "https://aws.amazon.com/blogs/x"], ["Stripe", "https://stripe.com/blog", "https://stripe.dev/x"],
    ["Commander.js 유지자", "https://github.com/tj/commander.js", "https://github.com/tj/commander.js/blob/master/Readme.md"], ["Command Line Interface Guidelines 저자 그룹", "https://clig.dev/", "https://clig.dev/#help"], ["Ankane (strong_migrations)", "https://github.com/ankane/strong_migrations", "https://ankane.org/x"], ["ThoughtWorks", "https://martinfowler.com/a", "https://martinfowler.com/b"]]) assert.deepEqual(foreign(group, at, [at, url]), [], group);
  // 다른 호스트의 글: 필자, 소속, 게시자
  const post = "https://medium.com/some-pub/scaling", by = (page) => foreign("Stripe (Jacqueline Xu)", "https://stripe.com/blog/x", ["https://stripe.com/blog/x", post], { [post]: page });
  assert.deepEqual(by({ authors: ["Jacqueline Xu"] }), []);
  assert.deepEqual(by({ authors: ["Jane Doe"], text: "Jane Doe is a staff engineer at Stripe." }), []);
  assert.deepEqual(by({ title: "Scaling writes | Stripe Engineering", text: "" }), []);
  assert.deepEqual(by({ text: '{"publisher":{"@type":"Organization","name":"Stripe"}}' }), []);
  for (const page of [{}, { authors: ["Jane Doe"], text: "Jane Doe writes about how Stripe works" }, { title: "How Stripe scales writes | Dev Digest" }]) assert.deepEqual(by(page), [post], JSON.stringify(page));
  // 한 번 걸린 주인은 새로 세우거나 이름을 바꾼 그룹의 것이 되지 않음
  const bar = [{ key: "zero-downtime-schema.com", group: "GitHub (gh-ost)", known: ["GitHub (gh-ost)", "Stripe"] }, { key: "github:openark", group: "GitHub (gh-ost)", known: ["GitHub (gh-ost)", "Stripe"] }];
  assert.deepEqual(foreign("Zero-Downtime Schema", OUTSIDER, [OUTSIDER], said, bar), [OUTSIDER]);
  assert.deepEqual(foreign("openark (gh-ost)", FORKED, [FORKED], said, bar), [FORKED]);
  assert.deepEqual(foreign("Zero-Downtime Schema", OUTSIDER, [OUTSIDER], said), [], "처음부터 그 이름으로 고른 그룹");
  const FOWLER = "https://martinfowler.com/bliki/ParallelChange.html", misused = [{ key: "martinfowler.com", group: "GitHub", known: ["GitHub", "ThoughtWorks"] }];
  assert.deepEqual(foreign("ThoughtWorks", FOWLER, [FOWLER], {}, misused), [], "다른 그룹이 잘못 단 것은 처음부터 그 글을 단 그룹을 막지 않음");
});

const NOT_OURS = "https://guide.example/lag", STRAY = GOOD.replace('| 지연 급증 | 속도 제한 | Stripe | https://c.example/st |', `| 지연 급증 | 속도 제한 | Stripe | ${NOT_OURS} |`);
const STRAY_PAGES = { ...PAGES, [NOT_OURS]: `${PAGES["https://c.example/st"]}\n\nReplication lag spiked: "lag spiked".` };
test("남의 글을 단 줄은 돌려보내고, 이름을 바꿔 달아도 걸리며, 지우면 되돌리라고 하지 않음", () => withPages(STRAY, ({ dir, file, check, edit }) => {
  const FOREIGN = /흔한 실패와 대응 1번째 줄: "([^"]+)" 이 낸 글로 확인되지 않음: https:\/\/guide\.example\/lag \(guide\.example 의 글\)[^\n]*주소와 구절을 함께 바꿈[^\n]*이 줄을 지움/;
  const first = check();
  assert.ok(first.status === 1 && FOREIGN.exec(first.stdout)?.[1] === "Stripe", first.stdout);
  // 그 글을 낸 곳을 새 그룹으로 세움
  edit(`| Stripe | ${NOT_OURS} |`, `| Guide | ${NOT_OURS} |`);
  edit("| Stripe | 이관 글 공개 | https://c.example/st |", `| Stripe | 이관 글 공개 | https://c.example/st |\n| Guide | 안내 공개 | ${NOT_OURS} |`);
  assert.equal(FOREIGN.exec(check().stdout)?.[1], "Guide");
  writeFileSync(file, STRAY.replace(/^\| 지연 급증 .*\n/m, ""));
  const { r, seen } = toEndShared(dir, check);
  assert.ok(seen.every((s) => !/표에서 사라짐|확인되지 않음/.test(s)) && r.status === 0, r.stdout);
}, STRAY_PAGES));

test("남의 글을 끝내 고치지 않으면 그 줄만 빼고 한계에 적음", () => withPages(STRAY, ({ dir, check }) => {
  const { r, seen } = toEndShared(dir, check), out = sent(r.stdout);
  assert.equal(seen.filter((s) => s.startsWith("고칠 것") && s.includes("이 낸 글로 확인되지 않음")).length, 5, "다섯 번까지");
  assert.match(out, /- 확인하지 못해 뺀 것: 지연 급증 \/ 속도 제한 \(Stripe\): 그 그룹이 낸 글로 확인되지 않음\(https:\/\/guide\.example\/lag\)/);
  assert.match(out, /\| M-2 \| 네 단계 이관 \|/);
}, STRAY_PAGES));

test("받아 보지 않은 쪽은 먼저 받게 함. 필자와 게시자를 본 뒤에 가림", () => {
  const { [NOT_OURS]: page, ...rest } = STRAY_PAGES;
  withPages(STRAY, ({ dir, check }) => {
    assert.match(check().stdout, /원문을 받음: [^\n]*"https:\/\/guide\.example\/lag"/);
    keep(dir, NOT_OURS, page, "Lag | Stripe Engineering");
    assert.doesNotMatch(check().stdout, /확인되지 않음/, "게시자로 확인됨");
    keep(dir, NOT_OURS, page, "Lag | Guide");
    assert.match(check().stdout, /이 낸 글로 확인되지 않음/);
  }, rest);
});

// ---------- 전제 ----------

test("틀의 안내문이 결과에 남으면 걸리고, 끝내 남으면 스크립트가 지움", () => {
  const LEAK = "가정이면 가정이라고 적음", text = GOOD.replace("5명, 사내(가정)", `5명(요청); 5 운영 중인 단일 DB 와 무중단 요구. ${LEAK}`).replace("까닭(전제 1)", "까닭(전제 2)");
  assert.ok(!readFileSync(join(here, "..", "SKILL.md"), "utf8").includes(LEAK), "틀에는 안내문을 두지 않음");
  assert.match(review(text).problems.join("\n"), /틀의 안내문이 결과에 남음/);
  withPages(text, ({ dir, file, check }) => {
    assert.match(check().stdout, /틀의 안내문이 결과에 남음[^]*적용 대상 전제: 사용자가 말한 것인지 가정인지 적지 않은 것이 있음: "5 운영 중인 단일 DB 와 무중단 요구"\. /, "한 번에 함께 알림");
    const out = sent(toEndShared(dir, check).r.stdout);
    assert.ok(!out.includes(LEAK) && !readFileSync(file, "utf8").includes(LEAK), out);
    assert.match(out, /까닭\(전제: 5 운영 중인 단일 DB 와 무중단 요구\)/);
    assert.match(out, /적용 대상 전제에 사용자의 말인지 가정인지 적지 않은 것이 있음\("5 운영 중인 단일 DB 와 무중단 요구"\)/);
  });
});

test("표시 없는 전제만 남았으면 한 번만 묻고, 표시가 있으면 묻지 않음", () => {
  const { unmarked } = claims;
  assert.deepEqual(unmarked("1 팀 규모 미정(가정: 소규모 팀); 2 규제 미정; 단일 DB; 무중단(요청)"), ["단일 DB"]);
  for (const ok of ["5명, 사내(가정)", "가정: 5명. 사내", "5명; 사내. 모두 가정임", "팀 규모(가정); Node.js 내장 모듈(저장소에서 확인)", "엔진 미정. 엔진이 정해지면 다시 판정"]) assert.deepEqual(unmarked(ok), [], ok);
  withPages(GOOD.replace("5명, 사내(가정)", "5명; 단일 DB"), ({ dir, check }) => {
    const { seen } = toEndShared(dir, check);
    assert.equal(seen.filter((s) => s.startsWith("고칠 것 1개") && s.includes("가정인지 적지 않은 것")).length, 1);
  });
});

// ---------- 다른 그룹의 받은 글에 있는 같은 일 ----------

// Windows 세션의 구절. 공통 관행이 둘이라 앞에서는 짝을 하나도 보이지 않았음
const TOGETHER = "In our case, we record all newly-created subscriptions into both the Customers table and the Subscriptions table.";
const STEP_LIST = "Create a new table ... Write to both tables ... Backfill data from the old table to the new table ... Move reads from the old table to the new table ... Stop writing to the old table ... Drop the old table";
const README = ["Set a lock timeout first.", "Indexes are added concurrently.", "Adding a column with a default is safe.", "Existing rows are not rewritten.", "Renaming breaks the running app.", "Keep each change small enough to review.", "Throttle the copy when replicas lag.", "Checks run only in development."].join("\n\n");
const stepsPage = `${README}\n\nA safer approach is to:\n\n${STEP_LIST.split(" ... ").map((s, i) => `${i + 1}. ${s}`).join("\n")}\n\n${PAD}`;
test("고유 관행의 구절과 낱말이 겹치는 다른 그룹의 단계 목록을 하나로 묶어 찾음", () => {
  const { findSteps, findTwins } = pairing, row = { name: "함께 기록", group: "Stripe", quote: TOGETHER }, page = (group, text) => ({ group, url: "u", text });
  assert.deepEqual(findTwins([row], [page("Ankane", stepsPage)]).map(([, b]) => b.quote), [STEP_LIST]);
  assert.deepEqual(findTwins([row], [page("Stripe", stepsPage)]), [], "같은 그룹의 글은 아님");
  assert.deepEqual(findTwins([row], [page("Ankane", stepsPage)], [STEP_LIST]), [], "이미 옮긴 구절은 아님");
  assert.deepEqual(findTwins([row], [page("Ankane", `${PAD}\n\nSet a short lock timeout\n\nAdd indexes concurrently\n\nKeep migrations small\n\n${PAD}`)]), []);
  assert.deepEqual(findSteps([page("Ankane", stepsPage)], [TOGETHER, "we started reading from the new table"]).map((h) => h.quote), [STEP_LIST]);
  assert.deepEqual(findSteps([page("Ankane", stepsPage)], ["throttling is on"]), []);
});

test("공통 관행이 여럿이어도, 고유 관행과 같은 일이 다른 그룹의 받은 글에 있으면 견주게 함", () => {
  const second = ["GitHub | https://a.example/gh | \"test on a", "GitLab | https://b.example/gl | \"run on a"].map((s) => `| 사본에서 돌려 봄 | 도구와 형식 | ${s} ${s.includes("GitHub") ? "\\\\| replica" : "clone"}" | 찾지 못함(clone run failure ${s.slice(3, 6)}) |\n`).join("");
  const text = GOOD.replace("\n## 그룹 고유 관행", () => `${second}\n## 그룹 고유 관행`).replace('"four steps"', `"${TOGETHER}"`).replace("| M-2 |", "| M-2 | 사본에서 돌려 봄 | 적용 | 넣음 |\n| M-3 |").replace("| 되돌리기 | 자료 못 찾음(찾은 말: rollback, revert, undo the switch) |\n", "");
  withPages(text, ({ dir, check }) => {
    const { seen } = toEndShared(dir, check), asked = seen.find((s) => pairsIn(s).length);
    assert.match(asked ?? "", /^공통 관행이 2개인데, 다른 그룹이 같은 일을 말할 만한 짝 1개를/);
    assert.ok(asked.includes(TOGETHER) && asked.includes(`구절: ${STEP_LIST}`), asked);
  }, { ...PAGES, "https://c.example/st": `${PAGES["https://c.example/st"]}\n\n${TOGETHER}\n`, "https://b.example/gl": `${PAGES["https://b.example/gl"]}\n\n${stepsPage}` });
});

test("이름으로는 못 찾은 방법도, 받은 글에 그 절차가 목록으로 있으면 보임", () => {
  const text = GOOD.replace('"four steps"', `"${TOGETHER}"`).replace('"lag spiked"', '"we started reading from the new table"').replace("| 되돌리기 | 자료 못 찾음(찾은 말: rollback, revert, undo the switch) |", "| expand contract | 자료 못 찾음(찾은 말: parallel change, two-phase rollout, additive schema) |");
  withPages(text, ({ check }) => {
    const out = check().stdout;
    assert.match(out, /방법 "expand contract"[^\n]*절차를 적은 목록/);
    assert.ok(hitsAll(out).some((h) => h.quote === STEP_LIST), out);
  }, { ...PAGES, "https://c.example/st": `${PAGES["https://c.example/st"]}\n\n${TOGETHER}\n\nThen we started reading from the new table.\n`, "https://b.example/gl": `${PAGES["https://b.example/gl"]}\n\n${stepsPage}` });
});

test("바로 뒤 문장이 못 한다고 하면, 그 제한을 푸는 옵션과 설명을 함께 보임", () => {
  const made = "the tool creates triggers on the original table to update the corresponding rows in the new table.", page = `${PAD}\n\nAs rows change, ${made} The use of triggers means that the tool will not work if any triggers are already defined on the table.\n\n${PAD}\n\n--preserve-triggers\n\nPreserves old triggers when specified. As of MySQL 5.7.2, multiple triggers can be defined.\n\n--chunk-size\n\nNumber of rows.\n`;
  withPages(GOOD.replace('"four steps"', `"${made}"`), ({ check }) => {
    const out = check().stdout;
    assert.match(out, /같은 쪽의 옵션: --preserve-triggers\. [^\n]*제한: "The use of triggers means that the tool will not work[^\n]*\n {4}--preserve-triggers Preserves old triggers when specified\./);
  }, { ...PAGES, "https://c.example/st": `${PAGES["https://c.example/st"]}\n\n${page}` });
  withPages(GOOD.replace('"four steps"', `"${made}"`), ({ check }) => assert.doesNotMatch(check().stdout, /같은 쪽의 옵션/), { ...PAGES, "https://c.example/st": `${PAGES["https://c.example/st"]}\n\n${page.replace("will not work if any triggers are already defined on the table", "works well")}` });
});

// ---------- 잘린 구절과 버린 방식 ----------

// Rocky 8 세션의 쪽(gh-ost 의 why-triggerless.md). 버린 방식의 부담을 말한 문장에서 앞뒤를 잘라 그 그룹의 관행으로 올렸음
const PRICE = "With triggers, for every `INSERT`, `DELETE`, `UPDATE` on our often busy table, we pay the necessary price of the additional write (onto ghost or changelog table), but also the price of interpreting the trigger body.";
const WHOLE = PRICE.replace(/`/g, ""), HALF = "we pay the necessary price of the additional write (onto ghost or changelog table)", REASONS = "Here are reasons why we choose to design a triggerless solution to schema migrations.", BINLOGS = "It uses the binary log stream to capture table changes, and asynchronously applies them onto the ghost table.";
const WHY_PAGE = { ...PAGES, "https://a.example/gh": `${PAGES["https://a.example/gh"]}\n\n# Why triggerless\n\n${REASONS}\n\n### Triggers, overhead\n\nMySQL stored routines are interpreted, never compiled. ${PRICE}\n\nWe know this to be a visible overhead on very busy tables.\n\n${BINLOGS}\n` };
const withRow = (name, quote) => GOOD.replace("\n## 품질 기준 후보", () => `| ${name} | 작업 순서 | GitHub | https://a.example/gh | "${quote}" |\n\n## 품질 기준 후보`).replace("| 되돌리기 | 자료 못 찾음(찾은 말: rollback, revert, undo the switch) |", `| 이중 쓰기 | ${name} |`);
const BOTH_WAYS = "쓰기를 두 경로에 함께 보냄";

test("잘린 구절: 문장을 여는 조건절이나 뒤집는 뒷말이 빠지면 온전한 문장을 냄. 한국어도 같고, 멀쩡한 구절은 두고 봄", () => {
  const { sentenceAt } = claims, at = (page, quote) => { const from = page.indexOf(quote); assert.ok(from >= 0, quote); return sentenceAt(page, [from, from + quote.replace(/[.!?]$/, "").length]); };
  const cut = (page, quote) => { const { before, after } = at(page, quote); return [before, after]; };
  const page = WHY_PAGE["https://a.example/gh"], half = at(page, HALF);
  assert.deepEqual([half.whole, half.before], [WHOLE, "With triggers"]);
  assert.match(half.after, /^, but also the price/);
  assert.deepEqual(cut(page, PRICE), ["", ""]);
  assert.deepEqual(cut("First. For large tables, copy the rows in batches. Last.", "copy the rows in batches."), ["For large tables", ""]);
  assert.deepEqual(cut("You can drop the column, unless a view still reads it.", "You can drop the column"), ["", ", unless a view still reads it."]);
  for (const [text, quote] of [["Locks are short. Copy the rows in batches. But stop on lag.", "Copy the rows in batches"], ["For example, we copy the rows in batches.", "we copy the rows in batches"], ["For data integrity reasons, we stop writes.", "we stop writes"], ["We not only copy the rows, but also verify them.", "We not only copy the rows"], ["- When it fails\n- copy the rows again", "copy the rows again"], ["The tool then copies rows in batches of 500.", "copies rows in batches"]]) assert.deepEqual(cut(text, quote), ["", ""], text);
  const korean = "먼저 읽는다. 트리거를 쓰면 바뀔 때마다 두 테이블에 함께 기록하지만, 원본의 부담이 커진다. 끝.";
  assert.deepEqual(cut(korean, "두 테이블에 함께 기록하"), ["트리거를 쓰면", "지만, 원본의 부담이 커진다."]);
  assert.equal(at(korean, "두 테이블에 함께 기록하").whole, "트리거를 쓰면 바뀔 때마다 두 테이블에 함께 기록하지만, 원본의 부담이 커진다.");
  for (const [text, quote] of [["다른 화면 두 테이블에 함께 기록한다.", "두 테이블에 함께 기록한다"], ["우리는 중단 없이 두 테이블에 함께 기록한다.", "두 테이블에 함께 기록한다"]]) assert.deepEqual(cut(text, quote), ["", ""], text);
});

test("버린 방식 찾기: 문장이 쓰는 것을 같은 쪽이 쓰지 않는다고 하거나 남의 도구를 말하면 그 글을 냄", () => {
  const { doubtIn } = claims, page = WHY_PAGE["https://a.example/gh"];
  assert.equal(doubtIn(page, WHOLE, "GitHub gh-ost"), REASONS);
  assert.equal(doubtIn("우리는 트리거를 쓰지 않는다. 로그를 읽는다.", "트리거를 쓰면 두 테이블에 함께 기록한다.", "가나"), "우리는 트리거를 쓰지 않는다.");
  for (const theirs of ["Existing online migration tools support the notion of throttling.", "The Facebook solution uses a non-atomic swap.", "기존 도구들은 트리거로 바뀐 것을 옮긴다."]) assert.equal(doubtIn(theirs, theirs, "GitHub gh-ost"), theirs);
  assert.equal(doubtIn("The Facebook solution swaps tables.", "The Facebook solution swaps tables.", "Facebook"), "");
  for (const ok of [BINLOGS, "With pgroll, you can roll back at once.", "We copy the rows in batches.", "It works without triggers."]) assert.equal(doubtIn(`${page}\nThe table without pgroll is faster.`, ok, "Xata pgroll"), "", ok);
});

test("앞뒤가 잘린 구절은 온전한 문장으로 바꾼 줄을 보이고, 버린 방식이면 늘도 같음도 받지 않으며 끝내 표와 방법 칸에서 빠짐", () => withPages(withRow(BOTH_WAYS, HALF), ({ dir, file, check, edit }) => {
  const first = check().stdout, row = `| ${BOTH_WAYS} | 작업 순서 | GitHub | https://a.example/gh | "${WHOLE}" |`;
  assert.match(first, /^문장의 앞이나 뒤가 잘려 뜻이 달라질 수 있는 구절 1개\n/);
  assert.ok(first.includes(`이 줄로 바꿈: ${row}\n`) && first.includes('잘린 말 "With triggers", ", but also'), first);
  edit(`| ${BOTH_WAYS} | 작업 순서 | GitHub | https://a.example/gh | "${HALF}" |`, row);
  const asked = check().stdout, id = idOf(asked, BOTH_WAYS);
  assert.ok(asked.includes(`판정: 같은 쪽이 "${REASONS}" 이라고 함.`) && /- "버림": /.test(asked), asked);
  assert.match(asked, new RegExp(`${id} [^]*?\\n {2}언제: 구절에 조건이 있으므로 이 말을 그대로 옮김: "With triggers"`));
  const others = idsIn(asked).filter((i) => i !== id).map(plainRow), say = (when, verdict) => { sheet(dir, [...others, [id, "we", "두 테이블", when, verdict]]); return check().stdout; };
  const wrong = say("늘", "같음");
  assert.match(wrong, /언제\("늘"\)가 구절과 다름/);
  assert.match(wrong, /그러면 "버림"\. 그 그룹이 지금 그렇게 한다는 말이/);
  assert.match(say("With triggers", `같음: ${REASONS}`), /그러면 "버림"/, "쓰지 않는다는 말은 쓴다는 근거가 아님");
  assert.match(say("With triggers", "버림"), /남의 도구라고 적은 줄임\. 결과 파일에서 줄을 지움\./);
  for (let n = 0; n < 6 && !/\[보낼 글\]/.test(check().stdout); n += 1) { touched(dir); const out = check().stdout; if (/^공통 관행 1개의 구절들이/.test(out)) more(dir, [idsIn(out)[0], "test on a", "run on a", "같음"]); pairsIn(out).forEach((p) => more(dir, differ(p))); }
  const done = readFileSync(file, "utf8");
  assert.ok(!done.includes(`| ${BOTH_WAYS} |`), done);
  assert.match(done, new RegExp(`확인하지 못해 뺀 것: ${BOTH_WAYS} \\(GitHub\\): 그 그룹이 버렸거나 비판하는 방식, 남의 도구를 말하는 구절이라고 적고`));
}, WHY_PAGE));

test("버림이라 적은 줄을 지우면 되돌리라고 하지 않고, 쓰지 않는 것이 관행이면 원문의 말을 붙여 지나감", () => {
  withPages(withRow(BOTH_WAYS, WHOLE), ({ dir, check, edit }) => {
    const asked = check().stdout, id = idOf(asked, BOTH_WAYS);
    sheet(dir, idsIn(asked).map((i) => (i === id ? [i, "we", "두 테이블", "With triggers", "버림"] : plainRow(i))));
    check();
    edit(`| ${BOTH_WAYS} | 작업 순서 | GitHub | https://a.example/gh | "${WHOLE}" |\n`, "");
    edit(`| 이중 쓰기 | ${BOTH_WAYS} |\n`, "");
    assert.match(check().stdout, /^공통 관행 1개의 구절들이/);
  }, WHY_PAGE);
  withPages(withRow("부담 때문에 트리거를 쓰지 않음", WHOLE), ({ dir, check }) => {
    const asked = check().stdout, id = idOf(asked, "부담 때문에");
    sheet(dir, idsIn(asked).map((i) => (i === id ? [i, "we", "두 테이블", "With triggers", `같음: ${REASONS}`] : plainRow(i))));
    assert.match(check().stdout, /^공통 관행 1개의 구절들이/);
  }, WHY_PAGE);
});

test("못 찾은 방법에 걸린 줄이 버린 방식을 말하면, 같음만으로 근거 표에 넣으라고 하지 않음", () => {
  const text = GOOD.replace("| 되돌리기 | 자료 못 찾음(찾은 말: rollback, revert, undo the switch) |", "| 이중 쓰기 | 자료 못 찾음(찾은 말: additional write, second copy, mirrored insert) |");
  withPages(text, ({ dir, check }) => {
    const asked = check().stdout, id = idsIn(asked).find((i) => new RegExp(`${i} [^\\n]*\\n(?: {2}앞: [^\\n]*\\n)? {2}구절: With triggers`).test(asked));
    assert.ok(id && asked.includes(`판정: 같은 쪽이 "${REASONS}"`), asked);
    sheet(dir, [[id, "additional write", "같음"]]);
    assert.match(check().stdout, new RegExp(`- ${id}: 같은 쪽이 "[^"]*triggerless[^"]*" 이라고 함\\.[^\\n]*그러면 "다름"`));
    sheet(dir, [[id, "additional write", "버림"]]);
    assert.doesNotMatch(check().stdout, /근거 표나 그 방법의 칸에 없음|가리지 않은 것/);
  }, WHY_PAGE);
});

test("한국어 쪽에서도 잘린 구절을 온전한 문장으로 바꾸게 함", () => {
  const whole = "트리거를 쓰면 바뀔 때마다 두 테이블에 함께 기록하지만, 원본의 부담이 커진다.", page = `${PAGES["https://a.example/gh"]}\n\n우리는 트리거를 쓰지 않는다.\n\n${whole}\n`;
  withPages(withRow(BOTH_WAYS, "바뀔 때마다 두 테이블에 함께 기록"), ({ check, edit }) => {
    const first = check().stdout;
    assert.ok(first.includes(`"${whole}" |`) && /^문장의 앞이나 뒤가 잘려/.test(first), first);
    edit('"바뀔 때마다 두 테이블에 함께 기록"', `"${whole}"`);
    assert.ok(check().stdout.includes('판정: 같은 쪽이 "우리는 트리거를 쓰지 않는다." 이라고 함.'));
  }, { ...PAGES, "https://a.example/gh": page });
});

test("SKILL.md 의 틀에 스크립트가 보는 절과 칸이 모두 있음", () => {
  const skill = readFileSync(join(here, "..", "SKILL.md"), "utf8").replace(/\r\n/g, "\n");
  const form = /```markdown\n(# 전문가 작업 방식[^]*?)```/.exec(skill)[1];
  const heads = (t) => [...t.matchAll(/^## (.+)\n(\|.+\|)$/gm)].map((m) => m[1] + m[2]).filter((h) => !h.startsWith("관점별"));
  assert.deepEqual(heads(form), heads(GOOD));
  assert.ok(/^## 관점별 자료$/m.test(form) && /^## 한계$/m.test(form));
});

// ---- 2026-12-28 의 세션 271r(Rocky 8), 271w(Windows) ----

const FAILS_TABLE = /(?<=## 흔한 실패와 대응\n)[^]*?(?=\n## 계획)/, NOT_THERE = "- 실패 사례: 찾지 못함(세 쪽 모두 실패 구절 없이 대응만 적음)";
test("실패 표의 밖에 찾지 못했다고 적으면 돌려보내고, 끝내 두면 빼고 머리를 둔 뒤 뺐다고 알림", () => {
  const said = (body) => review(GOOD.replace(FAILS_TABLE, () => body)).problems.filter((p) => p.startsWith("흔한 실패와 대응: 표 밖에"));
  const table = FAILS_TABLE.exec(GOOD)[0];
  assert.match(said(`${NOT_THERE}\n`)[0], /표의 머리만 둠[^\n]*: - 실패 사례: 찾지 못함\(세 쪽/);
  assert.equal(said(`${table}\n(찾지 못함: 세 그룹의 글에서 실패 사례를 확인하지 못함)\n`).length, 1);
  for (const ok of [table, `${table.split("\n").slice(0, 2).join("\n")}\n`, `${table}\n- 두 줄 모두 같은 글에서 옮김\n`, table.replace("속도 제한", "글에 대응 없음")]) assert.deepEqual(said(ok), [], ok);
  for (const nl of ["\n", "\r\n"]) withPages(GOOD.replace(FAILS_TABLE, () => `${NOT_THERE}\n`).replace(/\n/g, nl), ({ dir, file, check }) => {
    const { r } = toEnd(dir, check), text = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
    assert.equal(FAILS_TABLE.exec(text)[0], "| 실패 | 대응 | 그룹 | 출처 URL | 원문 구절 |\n|---|---|---|---|---|\n");
    assert.match(sent(r.stdout), /\n- 스크립트가 지운 말: "흔한 실패와 대응" 의 표 밖에 자료가 없다고 적은 1줄\. 표에 옮긴 구절이 없다는 것이지 그 글에 없다는 뜻이 아님/);
    assert.doesNotMatch(sent(r.stdout), /걸린 채 남은 것: 흔한/);
    assert.equal(sent(check().stdout), sent(r.stdout), "되풀이해도 같음");
  });
});

test("실패 표의 줄을 가리게 할 때만, 뺀 자리에 찾지 못함을 적지 말라고 함", () => {
  const SAY = '- "흔한 실패와 대응" 의 줄을 빼면 그 자리에 "찾지 못함" 을 적지 않고 표의 머리만 둠';
  withPages(GOOD, ({ check }) => assert.ok(check().stdout.includes(SAY)));
  withPages(GOOD.replace(/\| 지연 급증 .*\n/, ""), ({ check }) => assert.ok(!check().stdout.includes(SAY)));
});

test("오류가 없었다는 칸을 도구의 오류로 읽지 않고, 있지도 않은 시간 제한은 끝내 남기지 않음", () => {
  const CELL = "찾지 않음(도구 오류 없음, 검색 생략: 시간 제한)", put = (cell) => GOOD.replace("찾지 못함(gh-ost replica test incident)", cell);
  const said = (cell, hunt = {}) => review(put(cell), [], { searches: () => hunt.words ?? ["a failure"], hunt: { words: ["a failure"], counter: ["a failure"], vague: [], blocked: [], unread: [], ...hunt } }).problems.filter((p) => /시간 제한은 없음/.test(p)).length;
  for (const bad of [CELL, "찾지 않음(도구가 낸 오류 없음, 검색은 하지 않음)", "찾지 않음(no errors, skipped)", "찾지 않음(time limit)"]) assert.equal(said(bad), 1, bad);
  for (const ok of ["찾지 않음(도구 오류: 429)", "찾지 않음(검색 시간 제한 초과)", "찾지 않음(검색이 timeout 으로 끝남)", "찾지 않음(봇 확인 쪽)"]) assert.equal(said(ok), 0, ok);
  const shut = { words: ["zero downtime blog"], counter: [], blocked: ["a failure"] };
  assert.deepEqual([said(CELL, shut), said("찾지 않음(범위 밖)", shut)], [1, 0], "막힌 검색이 있어도 시간 제한은 까닭이 아님");
  withPages(put(CELL), ({ dir, file, check }) => {
    const { r } = toEnd(dir, check);
    assert.match(readFileSync(file, "utf8"), /\| 찾지 않음\(이 관행의 실패 사례를 검색하지 않음\) \|/);
    assert.match(sent(r.stdout), /공통 관행 1줄의 반대 근거: 검색하지 않은 까닭으로 적은 시간 제한은 없던 것이라/);
    assert.equal(sent(check().stdout), sent(r.stdout), "되풀이해도 같음");
  });
});

test("공통 관행의 줄 수를 표와 견줌. 일부를 말하는 적은 수는 둠", () => {
  const said = (s) => review(GOOD.replace("- 웹 검색: 됨", `- 웹 검색: 됨. ${s}`)).problems.filter((p) => /줄 수가 표와 다름/.test(p)).length;
  for (const bad of ["공통 관행 여섯 줄의 반대 근거는 찾지 않음", "공통 관행 3줄", "공통 관행은 모두 한 줄임"]) assert.equal(said(bad), 1, bad);
  for (const ok of ["공통 관행 두 줄의 반대 근거를 찾음", "공통 관행 2줄", "공통 관행 한 줄의 반대 근거는 찾지 않음", "공통 관행 2줄 가운데 1줄", "공통 관행 3번째 줄"]) assert.equal(said(ok), 0, ok);
});

const PLAN_OF = (rows, limits = "") => GOOD.replace(/\| M-1 [^]*?(?=\n\n## 한계)/, () => rows.map(([n, name, say]) => `| ${n} | ${name} | 적용 | ${say} |`).join("\n")).replace("- 웹 검색: 됨", () => `- 웹 검색: 됨${limits}`);
test("적용 항목의 차례가 바뀐 줄은 옮기고, 비거나 겹친 번호는 다시 매기며 가리키는 말도 바꿈. 가릴 수 없으면 두고 알림", () => {
  const { numbered } = report, A = "복제본에서 먼저 시험", B = "네 단계 이관", C = "잠금 100ms 이하";
  const plan = (text) => [...text.matchAll(/^\| (M-\d+) \| ([^|]+) \| 적용 \| ([^|]*) \|$/gm)].map((m) => m.slice(1));
  const swapped = PLAN_OF([["M-1", A, "먼저"], ["M-3", B, "M-2 뒤에"], ["M-2", C, "M-1 과 함께"]], "\n- M-3 은 미정");
  assert.deepEqual(plan(numbered(swapped)), [["M-1", A, "먼저"], ["M-2", C, "M-1 과 함께"], ["M-3", B, "M-2 뒤에"]], "가리키는 말은 그대로");
  assert.ok(numbered(swapped).includes("- M-3 은 미정"));
  const gap = numbered(PLAN_OF([["M-1", A, "https://x.example/M-4"], ["M-4", B, "M-6 이 되면"], ["M-6", C, "M-4 다음"]], "\n- M-6 은 미정"));
  assert.deepEqual(plan(gap), [["M-1", A, "https://x.example/M-4"], ["M-2", B, "M-3 이 되면"], ["M-3", C, "M-2 다음"]]);
  assert.ok(gap.includes("- M-3 은 미정"));
  assert.deepEqual(plan(numbered(PLAN_OF([["M-1", A, "가"], ["M-1", B, "나"]]))).map(([n]) => n), ["M-1", "M-2"], "겹쳤으나 가리키는 말이 없음");
  for (const [rows, limits] of [[[["M-1", A, "가"], ["M-1", B, "나"]], "\n- M-1 은 미정"], [[["M-1", A, "가"], ["M-3", B, "나"]], "\n- M-2 는 미정"], [[["M-1", A, "가"], ["M-3", B, "나"]], "\n- M-1~M-3 은 미정"], [[["M-1", A, "가"], ["M-3", B, "나"]], "\n- M-1, 3 은 미정"]]) assert.equal(numbered(PLAN_OF(rows, limits)), null, limits);
  assert.equal(numbered(GOOD), GOOD);
  withPages(GOOD.replace(/(\| M-1 .*\n)(\| M-2 .*\n)/, "$2$1"), ({ dir, file, check }) => {
    readRows(dir, check().stdout);
    const done = shared(dir, check);
    assert.equal(done.status, 0, done.stdout);
    assert.doesNotMatch(done.stdout, /번호가 M-/);
    assert.match(readFileSync(file, "utf8"), /\| M-1 \| 복제본에서[^\n]*\n\| M-2 \| 네 단계/);
  });
  withPages(PLAN_OF([["M-1", A, "가"], ["M-1", B, "나"]], "\n- M-1 은 미정"), ({ check }) => assert.match(check().stdout, /계획 적용 항목 2번째 줄: 번호가 M-2 이 아님/));
});

test("참고 줄에 적은 이름을 받은 쪽의 필자와 견주고, 받지 않은 쪽이면 원문을 청함", () => {
  const noted = (line) => GOOD.replace("\n## 관점별 자료", () => `\n${line}\n\n## 관점별 자료`), LINE = `참고(그룹 아님, 중심 방법 설명용): Martin Fowler, Parallel Change — ${PARALLEL}`;
  const said = (line, by = ["Danilo Sato"], title = "Parallel Change") => review(noted(line), [], { authors: () => by, titleOf: () => title }).problems.filter((p) => p.startsWith("참고 줄"));
  assert.match(said(LINE)[0], /^참고 줄: "Martin Fowler" 의 글로 적은 쪽의 필자는 Danilo Sato 임\(https:\/\/martinfowler\.com\/bliki\/ParallelChange\.html\)\. 이름을 그 필자로 고침$/);
  for (const [line, ...more] of [[LINE, []], [LINE.replace("Martin Fowler", "Danilo Sato")], [`참고: Parallel Change ${PARALLEL}`], ["참고: Zero Downtime Moves https://x.example/a", ["Jane Roe"], "Zero Downtime Moves"], ["참고: Mercari Engineering 블로그 https://engineering.mercari.com/en/blog/a", ["Jane Roe"]]]) assert.deepEqual(said(line, ...more), [], line);
  // 틀의 자리를 채우지 않았거나 잘못 적은 주소. "Invalid URL" 로 검사 전체가 멈추었다
  for (const broken of ["https://[글 주소]", "https://<주소>", "https://example.com:글/a"]) {
    const unopened = GOOD.replace("- 웹 검색: 됨", "- 웹 검색: 됨\n- 열지 않은 1차 자료: Online Migration Guide");
    assert.doesNotThrow(() => review(unopened, [], { opened: () => [{ url: broken, result: "curl: (3) URL rejected" }] }), broken);
    for (const line of [`참고: Jane Doe, ${broken}`, `- 참고: Jane Doe ${broken}, ${PARALLEL}`]) assert.deepEqual(said(line), [], line);
    for (const text of [noted(`참고: Jane Doe, ${broken}`), GOOD.replace("\n## 관점별 자료", () => `\nJane Doe 의 글: ${broken}\n\n## 관점별 자료`), GOOD.replaceAll("| Stripe |", "| Jane Doe |").replaceAll("https://c.example/st", () => broken)]) {
      withPages(text, ({ check }) => { const r = check(); assert.doesNotMatch(r.stdout + r.stderr, /Invalid URL/, broken); assert.match(r.stdout, /다음 할 일/, broken); });
    }
  }
  withPages(noted(LINE), ({ check }) => assert.match(check().stdout, /원문을 받음: [^\n]*"https:\/\/martinfowler\.com\/bliki\/ParallelChange\.html"/));
  withPages(noted(LINE), ({ check }) => assert.match(check().stdout, /- 참고 줄: "Martin Fowler" 의 글로 적은 쪽의 필자는 Danilo Sato 임/), { ...PAGES, [PARALLEL]: `Parallel Change\n13 May 2014\nDanilo Sato\n${PAD}\nIn the expand phase you augment the interface.` });
});

// 2026-12-30 macOS Codex 세션(272mx)의 대목. 줄바꿈을 글자 \n 으로 적자 받은 쪽에 있는 말을 없다고 했다
test("구절의 대조: 줄바꿈을 글자 \\n 으로 적어도 받은 쪽에 있으면 같고, 앞뒤 문장도 찾음", () => {
  const dir = mkdtempSync(join(tmpdir(), "lfm-breaks-")), url = "https://nodejs.org/api/fs.html", quote = String.raw`This option is ignored if the recursive\noption is not true.`;
  const page = `${"filler ".repeat(200)}\n\nIt is the number of retries. This option is ignored if the recursive\noption is not true. Default: 0.`;
  try {
    keep(dir, url, page);
    assert.deepEqual(quotes.citedIn(dir, { urls: [url], quotes: [quote] }), {});
    assert.equal(quotes.citedIn(dir, { urls: [url], quotes: [quote.replace("ignored", "required")] }).lost !== undefined, true);
    assert.deepEqual(quotes.around(page, quote), { before: "It is the number of retries.", quote: "This option is ignored if the recursive option is not true.", after: "Default: 0." });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// 2026-12-28 Rocky 8 의 Claude Code 세션(272r): 검사가 끝없이 이어질 것으로 보고 세 번 멈춰 글 없이 끝남. 초안과 판정은 그 세션의 것이고, 받은 쪽은 기록에 보인 문장으로 만듦
const QUIT_URLS = ["https://stripe.com/blog/online-migrations", "https://github.com/github/gh-ost/blob/master/README.md", "https://docs.gitlab.com/development/database/avoiding_downtime_in_migrations/"];
const QUIT = `# 전문가 작업 방식: 데이터베이스 무중단 이관

- 분야: 데이터베이스 스키마 변경과 데이터 이관(온라인 마이그레이션). 요청이 "무중단 이관" 이라 두 분야를 함께 본다. 이유: 스키마 변경 도구와 데이터 이관 전략이 서로 다른 그룹에서 나온다.
- 적용 대상 전제: 팀 규모 미정(가정: 소규모~중규모 팀); 조직 형태 사내 서비스(가정); 규제 미정(가정: 특별 규제 없음); 일정 미정(가정: 단계적 릴리스 가능); 단일 DB 엔진(가정, 엔진에 따라 도구가 달라짐)
- 조사 시각: 2026-12-30

## 분야의 중심 방법
| 방법 | 찾은 관행 |
|---|---|
| 데이터베이스 스키마 변경 | 트리거 없이 binlog 스트림으로 변경을 잡아 ghost 테이블에 비동기로 적용한다 |
| 무중단 데이터 이관 | 새 테이블을 먼저 만들고 기존 데이터를 백필해 두 저장소를 같게 맞춘다 |
| 온라인 마이그레이션 검증 | 읽기 전환 전에 새 데이터가 일관되는지 실험으로 검증한다 |
| 단계적 전환과 롤백 | 검증이 끝난 뒤에만 읽기를 새 테이블로 옮긴다 |
| 백필과 검증 | 자료 못 찾음(찾은 말: backfill, dual write, checksum comparison, data reconciliation) |

## 고른 그룹
| 그룹 | 선정 근거 | 출처 URL |
|---|---|---|
| Stripe | 자사 데이터 저장소를 무중단으로 옮긴 공개 사례를 직접 씀 | ${QUIT_URLS[0]} |
| GitHub | 온라인 스키마 변경 도구 gh-ost 를 만들고 유지함 | ${QUIT_URLS[1]} |
| GitLab | 자사 마이그레이션 가이드에서 다운타임 회피 방법을 공개함 | ${QUIT_URLS[2]} |

## 공통 관행
- 겹치는 관행 없음: 전환 단계, 무중단 원칙 설명이 그룹마다 다른 말로 씀. 아래 그룹 고유 관행에 둔다.

## 그룹 고유 관행
| 관행 | 관점 | 그룹 | 출처 URL | 원문 구절 |
|---|---|---|---|---|
| 새 테이블을 먼저 만들고 기존 데이터를 백필해 두 저장소를 같게 맞춘다 | 작업 순서 | Stripe | ${QUIT_URLS[0]} | We’ll then backfill missing data to the new store so the two stores hold identical information. |
| 읽기 전환 전에 새 데이터가 일관되는지 실험으로 검증한다 | 검토와 검증 | Stripe | ${QUIT_URLS[0]} | Scientist experiments alerted us as soon as a single piece of data was inconsistent in production. |
| 검증이 끝난 뒤에만 읽기를 새 테이블로 옮긴다 | 작업 순서 | Stripe | ${QUIT_URLS[0]} | After we verified that everything matched up, we started reading from the new table. |
| 트리거 없이 binlog 스트림으로 변경을 잡아 ghost 테이블에 비동기로 적용한다 | 도구와 형식 | GitHub | ${QUIT_URLS[1]} | Instead, gh-ost uses the binary log stream to capture table changes, and asynchronously applies them onto the ghost table. |
| 이관을 멈추면 쓰기를 실제로 멈춘다(진짜 일시정지) | 검토와 검증 | GitHub | ${QUIT_URLS[1]} | True pause: when gh-ost throttles, it truly ceases writes on master: no row copies and no ongoing events processing. |
| 실행 전에 먼저 드라이런(noop)을 하고, 그다음 --execute 로 실제 실행한다 | 검토와 검증 | GitHub | ${QUIT_URLS[1]} | Then issue the real thing via --execute. |
| 실제 실행 전에 replica 에서 --test-on-replica 로 먼저 시험한다 | 검토와 검증 | GitHub | ${QUIT_URLS[1]} | Testing above all, try out --test-on-replica first few times. |
| 다운타임이 필요한 작업을 여러 릴리스로 나눠 같은 결과를 무중단으로 얻는다 | 작업 순서 | GitLab | ${QUIT_URLS[2]} | As we cannot have downtime in migrations, we need to use a set of steps to get the same end result without downtime. |
| 컬럼 삭제는 파괴적이므로 여러 릴리스에 나눈다 | 작업 순서 | GitLab | ${QUIT_URLS[2]} | The reason we spread this out across three releases is that dropping a column is a destructive operation that can't be rolled back easily. |

## 품질 기준 후보
| 기준 | 그룹 | 출처 URL | 원문 구절 |
|---|---|---|---|
| 무중단: 이관 중 서비스가 계속 동작해야 함 | GitLab | ${QUIT_URLS[2]} | As we cannot have downtime in migrations, we need to use a set of steps to get the same end result without downtime. |

## 흔한 실패와 대응
| 실패 | 대응 | 그룹 | 출처 URL | 원문 구절 |
|---|---|---|---|---|
| 파괴적 변경을 한 번에 하면 롤백이 어렵다 | 여러 릴리스로 나눈다 | GitLab | ${QUIT_URLS[2]} | The reason we spread this out across three releases is that dropping a column is a destructive operation that can't be rolled back easily. |

## 계획 적용 항목
| 번호 | 관행 | 판정 | 계획에 넣을 것, 또는 제외 이유 |
|---|---|---|---|
| M-1 | 새 테이블을 먼저 만들고 기존 데이터를 백필해 두 저장소를 같게 맞춘다 | 적용 | 이관 전에 신규 스키마를 만들고 백필 계획을 둔다 |
| M-2 | 읽기 전환 전에 새 데이터가 일관되는지 실험으로 검증한다 | 적용 | 읽기 전환 전 구 저장소와 신 저장소 결과를 비교하는 검증 단계를 넣는다 |
| M-3 | 검증이 끝난 뒤에만 읽기를 새 테이블로 옮긴다 | 적용 | 읽기 전환은 검증 통과 뒤 단계로 둔다 |
| M-4 | 트리거 없이 binlog 스트림으로 변경을 잡아 ghost 테이블에 비동기로 적용한다 | 조정 | MySQL 일 때만 gh-ost 를 쓸 수 있다. 다른 엔진이면 해당 엔진의 도구로 바꾼다. 까닭(전제 5): 단일 DB 엔진 가정 |
| M-5 | 이관을 멈추면 쓰기를 실제로 멈춘다(진짜 일시정지) | 조정 | 도구에 일시정지 기능이 있는지 확인하고 쓴다. 까닭(전제 5): 도구 선택에 따라 달라짐 |
| M-6 | 실행 전에 먼저 드라이런(noop)을 하고, 그다음 --execute 로 실제 실행한다 | 적용 | 드라이런 단계와 실행 단계를 분리한다 |
| M-7 | 실제 실행 전에 replica 에서 --test-on-replica 로 먼저 시험한다 | 조정 | replica 가 있을 때만 시험한다. 까닭(전제 1): 소규모 팀은 replica 가 없을 수 있음 |
| M-8 | 다운타임이 필요한 작업을 여러 릴리스로 나눠 같은 결과를 무중단으로 얻는다 | 적용 | 파괴적 변경(컬럼 삭제 등)은 확장, 이관, 축소를 다른 릴리스에 둔다 |

## 한계
- 그룹 3곳 확보(Stripe, GitHub, GitLab). 단, 그룹마다 1차 자료가 한 쪽씩이다.
- 웹 검색: 됨
- 읽지 못한 1차 자료: 없음
- 열지 않은 1차 자료: Stripe 의 "How Stripe's document databases supported 99.999% uptime with zero-downtime data migrations" 글(검색 결과로만 확인). GitHub gh-ost 설계 문서(검색 결과로만 확인). GitLab "Migration style guide" 원문.
- 모델 지식(미확인)으로만 아는 것: 롤백 절차, 기능 플래그와 트래픽 단계 전환, 대량 백필의 배치 조절 방식. 이 조사에서 1차 자료 구절로 확인하지 못했다.
- 반대 근거 미확인: 각 관행의 실패 사례를 찾는 검색은 아직 하지 않았다.
`;
const QUIT_PAGES = {
  [QUIT_URLS[0]]: `Moving millions of objects from one database table to another is difficult, but it’s something that many companies need to do. There’s a common 4 step dual writing pattern that people often use to do large online migrations like this.\n\nHere’s how it works:\n\nDual writing to the existing and new tables to keep them in sync.\n\nChanging all read paths in our codebase to read from the new table.\n\nWe begin the migration by creating a new database table. The first step is to start duplicating new information so that it’s written to both stores. We’ll then backfill missing data to the new store so the two stores hold identical information.\n\nAfter we verified that everything matched up, we started reading from the new table.\n\nAll our changes were highly transparent and observable. Scientist experiments alerted us as soon as a single piece of data was inconsistent in production. At each step of the way, we gained confidence in our safe migration.\n\n${PAD}`,
  [QUIT_URLS[1]]: `However it differs from all existing tools by not using triggers. Instead, gh-ost uses the binary log stream to capture table changes, and asynchronously applies them onto the ghost table.\n\nTrue pause: when gh-ost throttles, it truly ceases writes on master: no row copies and no ongoing events processing.\n\nControl over cut-over phase: gh-ost can be instructed to postpone what is probably the most critical step: the swap of tables, until such time that you're comfortably available. No need to worry about ETA being outside office hours.\n\ngh-ost also supports moving tables across clusters without a schema change (--move-tables); you switch application traffic yourself after cut-over. See the user guide and design doc.\n\nTesting above all, try out --test-on-replica first few times. Better yet, make it continuous. We have multiple replicas where we iterate our entire fleet of production tables, migrating them one by one, checksumming the results, verifying migration is good.\n\nFor each master migration, first issue a noop\n\nThen issue the real thing via --execute.\n\nMore tips:\n\n- Use --exact-rowcount for accurate progress indication\n- Use --postpone-cut-over-flag-file to gain control over cut-over timing\n- Get familiar with the interactive commands\n\n${PAD}`,
  [QUIT_URLS[2]]: `As we cannot have downtime in migrations, we need to use a set of steps to get the same end result without downtime.\n\nThe reason we spread this out across three releases is that dropping a column is\na destructive operation that can't be rolled back easily.\n\nThe helper skips a NOT VALID source constraint, because NULL values in the integer column would fail the backfill. Validate that constraint before you initialize the conversion.\n\nA rollback moves it back, and the migration needs no step of its own for this.\n\nIn both cases the name the table started with ends up on the constraint that survives, and a rollback of any batch restores the names that batch changed.\n\n${PAD}`,
};
const QUIT_SHEET = ["cee78a | dual writing | 같음", "b8c1ef | backfill | 다름", "222033 | dual writing | 같음", "f9c68f | checksumming | 같음", "cf551b | comparison | 다름", "71faaf | release M | 같음", "9cd454 | rollback | 다름 | 도구가 저절로 하는 일이고 사람이 하는 일을 말하지 않음", "55c4f6 | postpone | 같음", "9cac86 | rollback | 같음", "98169e | cut-over | 다름", "893d00 | postpone | 같음"];
QUIT_SHEET.push("0e1bf4 | inconsistent | 다름"); // 만든 쪽에서만 걸리는 줄
// 그 세션이 멈춘 자리까지 감. 처음에는 "단계적 전환과 롤백" 도 못 찾았다고 적었음
function quitStudy(fn, text = QUIT) {
  const dir = newDir(run("new", "데이터베이스 스키마 변경", "무중단 데이터 이관", "온라인 마이그레이션 검증", "단계적 전환과 롤백", "백필과 검증")), file = join(dir, "lfm.md"), home = mkdtempSync(join(tmpdir(), "마무리 "));
  try {
    for (const [url, body] of Object.entries(QUIT_PAGES)) { keep(dir, url, body); appendFileSync(join(dir, "raw-opened.tsv"), `${url}\t본문을 받음\n`); }
    writeFileSync(file, QUIT.replace(/^(\| 단계적 전환과 롤백 \|).*$/m, "$1 자료 못 찾음(찾은 말: cutover, rollback, postpone cut-over) |"));
    const first = run("check", file, dir);
    writeFileSync(file, text);
    sheet(dir, QUIT_SHEET.map((l) => l.split(" | ")));
    return fn({ dir, file, first, out: join(home, "새 폴더", "lfm.md"), check: () => run("check", file, dir) });
  } finally { for (const d of [dir, home]) rmSync(d, { recursive: true, force: true }); }
}

test("검사를 그만두려고 되풀이하면 finish 하나로 끝남. 돌려보내지 않고, 뺀 것과 남은 것을 적은 글과 --out 파일을 냄", () => {
  quitStudy(({ dir, first, out, check }) => {
    const back = check();
    assert.match(back.stdout, /^받은 글이 말한다고 적은 방법 2개가 아직 근거 표나 그 방법의 칸에 없음/);
    assert.match(back.stdout, /\n- 구절들이 같은 일을 말하지 않으면 한 이름으로 묶지 않음\. [^\n]*"그룹 고유 관행" 표에 넣고[^\n]* 보기: [0-9a-f]{6} \| (?:dual writing|checksumming|postpone|rollback) \| 다름\n/);
    const once = run("clean", dir);
    for (const r of [first, back]) assert.doesNotMatch(r.stdout, / finish /, "처음에는 알려 주지 않음");
    assert.match(once.stdout, /\n더 할 수 없으면 이 명령 하나를 그대로 실행함[^\n]*: node "[^"\n]+lfm-report\.mjs" finish "[^"\n]+"\n임시 폴더를 직접 지우지 않음\.[^]*마지막 check 가 청한 것/, "고친 뒤에도 걸렸으면 첫 clean 부터 보임");
    assert.doesNotMatch(once.stdout, /clean 을 다시 실행함/);
    const twice = run("clean", dir);
    assert.equal(twice.status, 1);
    assert.match(twice.stdout, /^폴더를 아직 지우지 않음\.[^\n]*\n\n\[다음 할 일\] [^\n]*이 명령 하나만 실행함: node "[^"\n]+lfm-report\.mjs" finish "[^"\n]+"\n/);
    const done = run("finish", dir, "--out", out), answer = sent(done.stdout), rows = readFileSync(out, "utf8");
    assert.equal(done.status, 0, done.stdout + done.stderr);
    assert.ok(answer.startsWith(`전문가 작업 방식: 데이터베이스 무중단 이관. 전체는 ${out}\n`), answer);
    for (const text of [answer, rows]) {
      assert.match(text, /\n- 검사에서 걸린 채 남은 것: 구절이 받은 원문에 있는 것만 확인하고, [^\n]*견주지 않은 관행 11줄: /);
      assert.match(text, /\n- 검사에서 걸린 채 남은 것: 단계적 전환과 롤백: 받은 글이 말한다고 적고 근거 표로 옮기지 않음/);
      assert.match(text, /\| M-3 \| 검증이 끝난 뒤에만 읽기를 새 테이블로 옮긴다 \(확인 못 함\) \| 적용 \|/);
    }
    assert.doesNotMatch(rows.split(/^## /m).find((p) => p.startsWith("공통 관행")), /\|/, "묶지 않은 것을 공통 관행이라 하지 않음");
    assert.doesNotMatch(done.stdout, /check 를 다시 돌림\. 사람 이름/);
    for (const again of [run("finish", dir), run("check", out, dir)]) assert.equal(sent(again.stdout), answer, "다시 불러도 같은 글");
    assert.match(run("clean", dir, out).stdout, /^임시 폴더를 지움: /);
    assert.ok(existsSync(out) && !existsSync(dir));
  });
});

test("finish 는 원문에 없는 구절과 뜻이 다르다고 적은 관행을 적용 항목과 함께 빼고 까닭을 적음. 검사를 받지 않았으면 쓰지 못함", () => {
  const LOST = "이관을 멈추면 쓰기를 실제로 멈춘다(진짜 일시정지)", OTHER = "실제 실행 전에 replica 에서 --test-on-replica 로 먼저 시험한다";
  quitStudy(({ dir, file, check }) => {
    check();
    let id;
    for (let i = 0; !id && i < 12; i += 1) { touched(dir); id = idOf(check().stdout, OTHER); }
    more(dir, [id, "적혀 있지 않음", "시험", "늘", "다름"]);
    const answer = sent(run("finish", dir).stdout), rows = readFileSync(file, "utf8");
    assert.match(answer, /\n- 확인하지 못해 뺀 것: 이관을 멈추면[^\n]*\(GitHub\): 구절이 받은 원문에 없음/);
    assert.match(answer, /\n- 확인하지 못해 뺀 것: 실제 실행 전에 replica[^\n]*\(GitHub\): 구절이 관행과 다른 말을 한다고 적고 고치지 않음/);
    for (const name of [LOST, OTHER]) assert.ok(!rows.split("\n").some((l) => l.startsWith("|") && l.includes(name)), name);
    assert.match(rows, /\n\| 검증이 끝난 뒤에만 읽기를 새 테이블로 옮긴다 \| 작업 순서 \| Stripe \|/);
  }, QUIT.replace("True pause: when gh-ost throttles, it truly ceases writes on master: no row copies", "Real pause: the tool halts every single statement at once: no row copies"));
  quitStudy(({ dir, out }) => {
    for (const again of [["--out", out], []]) assert.match(sent(run("finish", dir, ...again).stdout), /^전문가 작업 방식 조사 못 함: /);
    assert.match(readFileSync(out, "utf8"), /^전문가 작업 방식 조사 못 함: /, "낼 줄이 하나도 없으면 그 사정을 파일에도 적음");
  }, QUIT.replace(/(\| https:[^|\n]+\| )[^|\n]+ \|$/gm, "$1No page we opened ever said this sentence at all. |"));
  const dir = newDir(run("new", "이중 쓰기"));
  try {
    const none = run("finish", dir);
    assert.equal(none.status, 2);
    assert.match(none.stderr, /검사한 결과 파일이 없음\. 먼저 실행함: node "[^"\n]+" check /);
    assert.doesNotMatch(run("없는 명령").stderr, /finish/, "쓰는 법에는 싣지 않음");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("check 에 붙인 --out 과 --no-questions 를 받아, 결과를 그 파일에 쓰게 함", () => {
  withPages(GOOD, ({ dir, file }) => {
    const out = join(dir, "낸 것.md"), r = run("check", file, dir, "--out", out, "--no-questions");
    assert.equal(r.status, 1, r.stderr);
    assert.ok(r.stdout.includes(`[다음 할 일] 결과를 ${out} 에 쓰고 실행함: `), r.stdout);
    for (const bad of [["--out"], ["--out", "--full"], ["--모름"]]) assert.equal(run("check", file, dir, ...bad).status, 2, bad.join(" "));
  });
});
