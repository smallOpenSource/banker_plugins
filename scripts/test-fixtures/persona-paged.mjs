// 시험 도구: 저장소의 single-mockup 으로 여러 쪽 사이트를 파일 하나로 묶는다. 사이트와 응답은 시험용으로 지은 것이다.
// single-mockup 의 런타임을 고치면 persona-feedback-ui 의 시험도 그 런타임으로 돈다.
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BUILD = fileURLToPath(new URL("../../skills/single-mockup/references/build-single.mjs", import.meta.url));
const page = (title, body) => `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}<script src="/js/app.js"></script></body></html>`;
const SITE = {
  "index.html": page("물품 대여", `<nav><a id="first" href="detail.html?id=1">첫 물품 상세</a> <a id="help" href="sub/help.html">도움말</a></nav>
    <main><h1>빌릴 수 있는 물품</h1><p>대여 기간은 이레입니다.</p><ul id="items"></ul><p id="tab">전체 물품</p><button id="more">더 보기</button> <button id="go">둘째 물품으로 이동</button> <button id="keep">관심 물품 담기</button> <button id="only">빌릴 수 있는 것만</button>
    <form action="detail.html"><label>물품 번호 <input name="id" value="2"></label><button id="find">찾기</button></form></main>`),
  "detail.html": page("물품 상세", `<nav><a id="list" href="index.html">물품 목록</a> <a id="help" href="sub/help.html">도움말</a></nav>
    <main><h1>물품 상세 정보</h1><p id="info">불러오는 중</p><p id="kept"></p><button id="rent">빌리기</button><p id="result"></p></main>`),
  "sub/help.html": page("도움말", `<nav><a id="list" href="../index.html">물품 목록</a> <a id="second" href="../detail.html?id=2">둘째 물품 상세</a></nav>
    <main><h1>대여 도움말</h1><p>늦게 돌려주면 다음 대여가 막힙니다.</p><button id="back">첫 물품으로 이동</button></main>`),
  "js/app.js": `const $ = (id) => document.getElementById(id), json = (url, options) => fetch(url, options).then((r) => r.json());
const list = async (page) => { for (const x of await json('/api/items?page=' + page)) $('items').insertAdjacentHTML('beforeend', '<li>' + x.name + '</li>'); };
const detail = async () => {
  const id = new URLSearchParams(location.search).get('id') || '1', x = await json('/api/items/' + id);
  $('info').textContent = x.name + ', 남은 수량 ' + x.left + '개';
  $('kept').textContent = localStorage.getItem('kept') ? '관심 물품에 담음' : '관심 물품이 아님';
  $('rent').onclick = async () => { $('result').textContent = (await json('/api/rents', { method: 'POST', body: JSON.stringify({ id }) })).message; };
};
if ($('items')) {
  list(1); $('more').onclick = () => list(2); $('go').onclick = () => { location.href = 'detail.html?id=2'; };
  $('keep').onclick = () => { localStorage.setItem('kept', '1'); $('tab').textContent = '관심 물품을 담았습니다'; };
  $('only').onclick = () => { history.pushState({}, '', '?only=1'); $('tab').textContent = '빌릴 수 있는 물품만 보는 중'; };
}
if ($('info')) detail();
if ($('back')) $('back').onclick = () => { location.href = '../detail.html?id=1'; };
`,
};
const route = (method, path, query, value) => ({ method, path, query, seq: [{ status: 200, statusText: "OK", headers: { "content-type": "application/json" }, body: JSON.stringify(value), enc: "utf8", t: 20 }] });
const MOCK = { version: 1, apiPrefixes: ["/api"], clock: { recorded: "2026-05-28T09:00:00.000Z" }, routes: [
  route("GET", "/api/items", "page=1", [{ name: "무선 마이크" }, { name: "휴대용 스피커" }]), route("GET", "/api/items", "page=2", [{ name: "접이식 의자" }]),
  route("GET", "/api/items/1", "", { name: "무선 마이크", left: 3 }), route("GET", "/api/items/2", "", { name: "휴대용 스피커", left: 0 }),
  route("POST", "/api/rents", "", { message: "빌리기 신청을 받았습니다" }),
] };

/** dir 에 site/ 와 paged.html 을 만들고 paged.html 의 경로를 돌려준다. */
export function writePagedMock(dir) {
  const out = join(dir, "paged.html"), table = join(dir, "mock.json");
  for (const [name, text] of Object.entries(SITE)) { mkdirSync(dirname(join(dir, "site", name)), { recursive: true }); writeFileSync(join(dir, "site", name), text); }
  writeFileSync(table, JSON.stringify(MOCK));
  const r = spawnSync(process.execPath, [BUILD, join(dir, "site"), "--entry", "index.html", "--pages", "detail.html,sub/help.html", "--mock", table, "--out", out], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`build-single.mjs: ${r.status}\n${r.stdout}${r.stderr}`);
  return out;
}
