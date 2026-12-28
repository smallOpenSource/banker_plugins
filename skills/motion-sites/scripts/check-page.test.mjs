// check-page.py: a made page with the defects real sessions shipped is refused, the same page without them passes, and
// what a machine cannot decide is only listed. The browser tests need a Python that has Playwright and its Chromium:
// MOTION_SITES_PYTHON, the engine's own search, or setup-playwright's ~/.venvs/playwright. Temp folders only.
// Run: node --test skills/motion-sites/scripts/check-page.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { check, lookPython, pickPython } from "./motion-sites.mjs";

const CLI = fileURLToPath(new URL("./motion-sites.mjs", import.meta.url));
const SCRIPT = join(dirname(CLI), "check-page.py");
const base = mkdtempSync(join(tmpdir(), "motion-check-"));
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
let n = 0;
const fresh = () => {
  const d = join(base, `쪽 ${n++}`);
  mkdirSync(d, { recursive: true });
  return d;
};
const any = pickPython();
const venv = join(homedir(), ".venvs", "playwright", ...(process.platform === "win32" ? ["Scripts", "python.exe"] : ["bin", "python"]));
const py = any?.playwright && any.chromium ? any : lookPython([venv]);
const noBrowser = !(py?.playwright && py.chromium) && "Playwright 와 Chromium 이 든 Python 이 없음";
const noPython = !any && "Python 이 없음";

const SAID = "가게 이름은 모퉁이커피, 성수동에 있고 아침 8시부터 밤 9시까지 열어. 라떼는 5천원이야";
/** 페이지를 써서 엔진으로 검사: { status, out, fixes(고칠 것 줄), looks, dir } */
function run(html, more = ["--said", SAID], env = {}) {
  const dir = fresh(), page = join(dir, "index.html"), shots = join(dir, "그림");
  writeFileSync(page, html);
  const r = spawnSync(process.execPath, [CLI, "check", page, "--out", shots, ...more], { encoding: "utf8", env: { ...process.env, MOTION_SITES_PYTHON: py?.bin ?? "", ...env } });
  const part = (from, to) => (r.stdout.split(`\n${from} `)[1] ?? r.stdout.split(`${from} `)[1] ?? "").split(`\n${to} `)[0];
  return { status: r.status, out: r.stdout, err: r.stderr, fixes: part("고칠 것", "눈으로 볼 것"), looks: part("눈으로 볼 것", "사용자가 말한 것인지"), shots };
}

// 고정한 첫 화면(슬라이드 둘) 위로 본문이 올라오는 페이지. bad 의 꼴은 실제 세션이 낸 것과 같다
const HEAD = '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>모퉁이커피</title>';
const page = ({ slide2, header, footer, facts, extra = "" }) => `${HEAD}<style>
*{box-sizing:border-box}a{color:inherit}body{margin:0;font:18px/1.6 sans-serif;background:#1c120c;color:#fff6ec}
header{position:fixed;inset:0 0 auto;z-index:9;display:flex;gap:24px;padding:20px;${header}}
.stage{position:fixed;inset:0;z-index:0;background:#2b1a12;transition:background .3s}.stage.two{background:${slide2}}
.stage p{position:absolute;top:40%;left:24px;margin:0;opacity:0}.stage p.on{opacity:1}.stage button{position:absolute;bottom:24px;left:24px;color:#fff6ec;background:none;border:1px solid;font:inherit}
main{position:relative;z-index:1;margin-top:100vh;background:#f5ebdd;color:#2b1a12;padding:80px 24px}main p{margin:0 0 220px}
footer{${footer}padding:40px 24px 120px;background:#1c120c}</style></head><body>
<header><b>모퉁이커피</b><a href="#visit">오시는 길</a></header>
<section class="stage"><p class="on">진하고 짧은 한 잔</p><p>부드럽게 섞인 한 잔</p><button aria-label="다음 메뉴">다음</button></section>
<main><p>성수동 모퉁이에서 문을 여는 커피 가게입니다. 천천히 머물다 가세요. 창가 자리는 오후에 가장 밝습니다.</p><p id="visit">08:00 - 21:00</p>${facts}</main><footer>모퉁이커피 성수동</footer>
<script>const s=document.querySelector(".stage"),p=s.querySelectorAll("p");let i=0;const go=()=>{i=1-i;p.forEach((x,k)=>x.classList.toggle("on",k===i));s.classList.toggle("two",i===1)};s.querySelector("button").onclick=go;setInterval(go,2500);${extra}</script></body></html>`;

test("실제 세션이 낸 결함: 다음 슬라이드의 묻힌 글, 덮인 맨 아래, 본문과 겹친 메뉴, 말하지 않은 값과 요일을 고칠 것으로 내고 종료 1", { skip: noBrowser }, () => {
  const r = run(page({ slide2: "#e6cfae", header: "", footer: "", facts: "<p>매일 엽니다</p><p>라떼 5,000원</p><p>드립 6,000원</p>" }));
  assert.equal(r.status, 1, r.out + r.err);
  assert.match(r.fixes, /\[안 읽힘\] [^\n]*"부드럽게 섞인 한 잔"[^\n]*명암비 1\.\d[^\n]*\n +데스크톱 1440x900, "다음 메뉴" 1번 누름/);
  assert.match(r.fixes, /\[가려짐\] "모퉁이커피 성수동"\(footer\)[^\n]*덮은 것 (?:section|p|button)/);
  assert.match(r.fixes, /\[안 읽힘\] "모퉁이커피"\(b\)[^\n]*배경 #f5ebdd|\[겹침\] "모퉁이커피"\(header\)/);
  assert.match(r.fixes, /\[말하지 않은 값\] 영업 요일 "매일"/);
  assert.match(r.fixes, /\[말하지 않은 값\] 값 "6,000원"/);
  assert.doesNotMatch(r.fixes, /\[말하지 않은 값\][^\n]*(?:5,000원|08:00|21:00)/, "사용자가 말한 값");
  assert.match(r.out, /^- 본 상태\(모바일 390x844\): 2개\(첫 화면, "다음 메뉴" 1번 누름\)/m);
});

test("결함을 고친 같은 페이지는 종료 0 이고, 본 상태와 못 본 상태 줄을 낸다. 본문이 고정한 첫 화면을 덮는 것은 결함이 아니다", { skip: noBrowser }, () => {
  const r = run(page({ slide2: "#3a2a40", header: "background:#1c120c;", footer: "position:relative;z-index:1;", facts: "<p>라떼 5,000원</p><dl><dt>평일</dt><dd>[확인 필요]</dd></dl>" }));
  assert.equal(r.status, 0, r.out + r.err);
  assert.match(r.out, /답에 그대로 옮길 줄\n- 본 상태\(데스크톱 1440x900\): 2개\(첫 화면, "다음 메뉴" 1번 누름\)[^\n]*\n- 본 상태\(노트북 1280x800\): 첫 화면만[^\n]*\n- 본 상태\(태블릿 1024x768\): 첫 화면만[^\n]*\n- 본 상태\(모바일 390x844\): 2개[^\n]*\n- 못 본 상태: /);
  assert.match(r.out, /\n- 제가 지어 넣은 글 \d+줄\([^\n]*"성수동 모퉁이에서 문을 여는 커피 가게입니다\. 천천히 머물다 가세요\. 창가 자리는 오후에 가장 밝습니다\."/, "사실인지 가르지 않고 말하지 않은 글줄을 모두 답에 옮기게 함");
  assert.match(r.out, /\n\n\[지금 할 일\] 1\. 지어 넣은 글을 한 줄씩 읽음[^\n]*사용자는 이 출력을 보지 못함\. [^\n]*7줄을 글자 그대로 답에 넣음[^\n]*\n$/, "할 일이 출력의 맨 끝");
  assert.ok(readdirSync(r.shots).filter((f) => /^[dntm]-\d\d-[a-z0-9]+\.png$/.test(f)).length >= 10, "찍은 그림이 남음");
});

test("[확인 필요] 는 그 줄만 밝힌 것이다. 같은 덩어리의 다른 줄, 긴 문단, 저작권 줄에 섞인 값은 그대로 고칠 것이다", { skip: noBrowser }, () => {
  const other = '<span class="ph">[확인 필요] 휴무일</span>';
  const { fixes } = run(`${HEAD}</head><body style="margin:0;background:#fff;color:#111">
<dl><dt>영업시간</dt><dd>매일 08:00 – 21:00<br>${other}</dd><dt>평일</dt><dd>08:00 – 21:00<br>${other}</dd></dl>
<div>연중무휴<p>${other}</p>주차 3대, 2층<span style="display:none">${other}</span></div>
<p style="white-space:pre-line">매주 엽니다\n[확인 필요] 휴무일</p>
<p>${"천천히 머물다 가세요. ".repeat(60)}월요일은 쉽니다</p><p>화요일에 엽니다</p><p>${other}</p><footer>© 2026 명가커피, 수요일 휴무</footer>
<dl><dt>목요일</dt><dd>[확인 필요]</dd><dt>금요일</dt><dd>[확인 필요] 영업시간</dd></dl><p>[값 확인 필요] 7,000원</p><p>토요일 <b>[확인 필요]</b></p></body></html>`);
  const values = [...fixes.matchAll(/\[말하지 않은 값\][^"]*"([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(values.sort(), ["2층", "매일", "매주", "수요일", "연중무휴", "월요일", "평일", "화요일"]);
});

test("넘침, 콘솔 오류, 없는 파일은 고칠 것. 그림자가 있거나 고르지 않은 배경 위의 글은 눈으로 볼 것. 누를 것 없이 넘어가는 화면도 본다", { skip: noBrowser }, () => {
  const bad = run(`${HEAD}</head><body style="margin:0;background:#fff"><div style="width:700px">가로로 긴 줄</div><img src="none.png" alt="">
<p id="t" style="color:#222">첫째 말</p><script>setInterval(()=>{const t=document.getElementById("t");t.textContent="둘째 말";t.style.color="#f4f4f4"},2000);null.x</script></body></html>`);
  assert.equal(bad.status, 1, bad.out + bad.err);
  assert.match(bad.fixes, /\[가로 넘침\] div 가 창보다 3\d\dpx 넘침\n +모바일 390x844/);
  assert.match(bad.fixes, /\[콘솔 오류\][^\n]*null/);
  assert.match(bad.fixes, /\[없는 파일\][^\n]*none\.png/);
  assert.match(bad.fixes, /\[안 읽힘\] "둘째 말"\(p#t\)[^\n]*\n +데스크톱 1440x900, 저절로 1번 넘어감/);
  const soft = run(`${HEAD}</head><body style="margin:0;background:#fff"><div style="background:linear-gradient(90deg,#111 60%,#a0a0a0 60%);padding:30px"><b style="color:#fff">고르지 않은 배경 위에 놓인 조금 긴 글입니다</b></div>
<p style="color:#eee;text-shadow:0 0 4px #000">그림자가 있는 글</p></body></html>`);
  assert.equal(soft.status, 0, soft.out + soft.err);
  assert.match(soft.looks, /"고르지 않은 배경[^\n]*나쁜 자리는 2\.\d, 명암비/);
  assert.match(soft.looks, /"그림자가 있는 글"/);
});

test("글자가 그림에 묻히거나 덮이면 그 글자와 폭을 고칠 것으로 낸다. 중간 폭에서만 겹치는 것도 본다. 말줄임표로 줄인 글은 아니다", { skip: noBrowser }, () => {
  // 태블릿 폭에서만 그림(글과 같은 색)이 제목의 뒤쪽 글자에 닿는다
  const { fixes } = run(`${HEAD}<style>body{margin:0;background:#1c1410;color:#f4ebdd}h1{position:absolute;z-index:2;top:80px;left:20px;margin:0;font:48px/1.2 sans-serif;white-space:nowrap}
.cup{position:absolute;top:60px;left:calc(100vw - 624px);width:220px;height:120px;background:#f4ebdd}@media(max-width:800px){.cup{display:none}h1{font-size:24px}}
.note{position:absolute;top:300px;left:20px;margin:0;font:32px/1.2 sans-serif;white-space:nowrap}.lid{position:absolute;z-index:3;top:290px;left:0;width:90px;height:60px;background:#345;pointer-events:none}
.short{position:absolute;top:400px;left:20px;width:150px;margin:0;font:20px/1.4 sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}</style></head><body>
<h1>천천히내린커피한잔을마셔요</h1><div class="cup"></div><p class="note">덮여서안보이는앞글자</p><div class="lid"></div><p class="short">길어서 말줄임표로 줄인 한 줄의 소개 글</p></body></html>`);
  assert.match(fixes, /\[묻힌 글자\] "천천히내린커피한잔을마셔요"\(h1\) "[^"]{2,}" 가 배경에 묻힘\(명암비 1\.0\)\n +태블릿 1024x768, 첫 화면, 스크롤 0px, t-01-s00\.png(?:\n|$)/);
  assert.match(fixes, /\[묻힌 글자\] "덮여서안보이는앞글자"\(p\.note\) "덮[^"]*" 가 다른 요소에 덮임\n[^\n]*\(데스크톱 1440x900, 노트북 1280x800, 태블릿 1024x768, 모바일 390x844\)/);
  assert.doesNotMatch(fixes, /말줄임표|안 읽힘/);
});

test("브라우저가 뜨지 않으면 까닭을 말하고 종료 3, 없는 페이지는 종료 2", { skip: noBrowser }, () => {
  const none = fresh();
  const r = run(`${HEAD}</head><body>글</body></html>`, [], { PLAYWRIGHT_BROWSERS_PATH: none, MOTION_SITES_PYTHON: py.bin });
  assert.equal(r.status, 3, r.out + r.err);
  assert.match(r.err, /검사하지 못함: Chromium 이 뜨지 않음\. /);
  assert.equal(r.out, "");
  const miss = spawnSync(py.bin, [SCRIPT, join(none, "없음.html")], { encoding: "utf8" });
  assert.equal(miss.status, 2, miss.stderr);
  assert.match(miss.stderr, /페이지를 찾지 못했거나/);
});

test("Playwright 가 든 Python 이 없으면 스크립트를 부르지 않고 종료 3", () => {
  const said = [], opts = { env: {}, err: (x) => said.push(x), start: () => assert.fail("부르지 않음") };
  const only = (cmd, args) => (args.join(" ").includes("import sys;") ? { ok: true, stdout: "/usr/bin/python3\n" } : { ok: false, stdout: "" });
  assert.equal(check(["index.html"], { ...opts, runner: only }), 3);
  assert.match(said[0], /검사하지 못함: \/usr\/bin\/python3 에 Playwright 가 없음/);
  assert.equal(check(["index.html"], { ...opts, runner: () => ({ ok: false, stdout: "" }) }), 3);
  assert.match(said[1], /검사하지 못함: Python 3 을 찾지 못함/);
  assert.equal(check([], opts), 2);
  const calls = [];
  const has = (cmd, args) => ({ ok: true, stdout: args.join(" ").includes("import sys;") ? "/py\n" : `${CLI}\n` });
  assert.equal(check(["a.html", "--said", "말"], { ...opts, runner: has, start: (...a) => (calls.push(a), { status: 1 }) }), 1);
  assert.deepEqual(calls[0].slice(0, 2), ["/py", [SCRIPT, "a.html", "--said", "말"]]);
  assert.ok(existsSync(SCRIPT) && existsSync(SCRIPT.replace(/py$/, "js")));
});

test("지어 넣은 글은 말하지 않은 글줄 모두다. 메뉴와 단추의 이름, 밝힌 줄, 글자가 없는 줄은 빼고, 많으면 나머지를 파일로 남긴다", { skip: noPython }, () => {
  const line = (text, more = {}) => ({ text, marked: false, label: false, ...more });
  const blocks = [line("창가와 긴 테이블"), line("창가와 긴 테이블"), line("모퉁이 커피"), line("08:00 – 21:00"), line("메뉴", { label: true }), line("[확인 필요] 휴무일", { marked: true }), line("© 2026"), line("© 2026 성수동에서")];
  const code = `import json,runpy,sys
from pathlib import Path
m=runpy.run_path(sys.argv[1]); d=json.loads(sys.argv[2])
print(json.dumps([m["made"](d["blocks"], d["said"]), m["invented"]([], Path(sys.argv[3])), m["invented"]([f"{n}째 줄" for n in range(1, 43)], Path(sys.argv[3]))]))`;
  const dir = fresh();
  const r = spawnSync(any.bin, ["-c", code, SCRIPT, JSON.stringify({ blocks, said: "가게 이름은 모퉁이커피" }), dir], { encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
  assert.equal(r.status, 0, r.stderr);
  const [rows, none, many] = JSON.parse(r.stdout);
  assert.deepEqual(rows, ["창가와 긴 테이블", "성수동에서"]);
  assert.equal(none, "- 제가 지어 넣은 글: 없음");
  assert.match(many, /지어 넣은 글 42줄\([^)]*\): "1째 줄",[^]*"40째 줄"\. 나머지 2줄은 [^\n]*written\.md$/);
  assert.match(readFileSync(join(dir, "written.md"), "utf8"), /^- 1째 줄\n[^]*- 42째 줄\n$/);
});

test("사용자가 말한 값은 적은 꼴이 달라도 알아보고, 말하지 않은 값만 낸다", { skip: noPython }, () => {
  const blocks = ["08:00 – 21:00", "8시 30분", "아메리카노 4,000원", "라떼 5천원", "케이크 12,000원", "02-123-4567", "010-9999-0000", "연중무휴", "월요일 휴무", "성수이로 12", "3층", "© 2026", "01 / 04", "100% 만족", "원두를 직접 볶습니다", "[값 확인 필요] 7,000원", "커피 한 잔의 시간"];
  const said = "아침 8시부터 밤 9시까지, 아메리카노 4000원 라떼 5000원 케이크 1만 2천원. 전화는 02 123 4567, 월요일은 쉬어. 성수이로 12";
  const code = `import json,runpy,sys
m=runpy.run_path(sys.argv[1]); d=json.loads(sys.argv[2])
print(json.dumps(m["unsaid"]([{"text":t,"marked":"확인 필요" in t} for t in d["blocks"]], d["said"])))`;
  const r = spawnSync(any.bin, ["-c", code, SCRIPT, JSON.stringify({ blocks, said })], { encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
  assert.equal(r.status, 0, r.stderr);
  const [fixes, claims] = JSON.parse(r.stdout);
  assert.deepEqual(fixes.map((x) => x.match(/"([^"]*)"/)[1]), ["8시 30분", "010-9999-0000", "연중무휴", "3층", "100%"]);
  assert.deepEqual(claims, ["원두를 직접 볶습니다"]);
});
