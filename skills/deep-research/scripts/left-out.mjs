// 열어 보라고 돌려보낸 자료를 기억해, 열지 않고 목록에서 지운 것을 가린다. 의존성 없음, Node 16.7 이상.
// 2026-12-29 Windows 세션(255w)이 "검색 요약에서만 봄" 이라고 적은 자료 둘을 열지 않고 지우자, 보고서가 "적은 각도와 연 쪽을 모두 읽음" 이라고 했다.
import { BODY, fetched, isSearchPage, parsed } from './open-log.mjs';
import { textOf } from './page-text.mjs';
import { addressKey, openedPages, ownPages, toolOutputs } from './web-log.mjs';

// 주소 바로 뒤에 붙여 쓴 조사와 어미("pulls/64017을", "fs.html에서는"). 한글 경로("/법령/도로교통법", "/wiki/C언어")는 목록에 없는 말이라 남는다
const TAIL = /(?<=[\w/%~-])(?:(?:으로|로|에서|에게|에|까지|부터|과|와|처럼|보다|이라고|라고|이라는|라는|이란|란|이라|라|이며|며|이고|고|이나|나|이다|다|임|인|입니다|만|뿐)?(?:은|는|도|만|의)?|이|가|을|를|및|등)$/;
// 글에 적힌 주소들. 괄호는 짝이 맞고 안에 한글이나 주소가 없을 때만 주소로 본다("/wiki/Foo_(bar)" 는 주소, "/64017(병합됨)" 은 설명)
export const urlsIn = (s) => (s.match(/https?:\/\/(?:\([^\s():\uac00-\ud7a3]*\)|[^\s|()>\]"'`,])+/g) ?? []).map((u) => u.replace(/[.;:]+$/, '').replace(TAIL, '').replace(/[.;:]+$/, ''));

// 견줄 낱말. 괄호 안의 형편("검색 요약에서만 봄")은 뺀다. 한글은 조사와 어미가 달라도 같게 앞 두 글자만 본다
const wordsOf = (s) => [...new Set((s.replace(/https?:\/\/\S+|\([^()]*\)/g, ' ').toLowerCase().match(/[a-z_$][\w$]*|\d+(?:\.\d+)*|[가-힣]{2,}/g) ?? []).map((w) => (/^[가-힣]/.test(w) ? w.slice(0, 2) : w)))];
// said 가 item 의 자료를 말하는 글인가. 판 번호나 이슈 번호가 다르면 다른 자료다. question 을 주면 어느 글에나 나오는 물음의 낱말을 빼고, 남은 낱말의 반으로 본다
export function isAbout(item, said, question) {
  const common = question === undefined ? [] : wordsOf(question).filter((w) => !/^\d/.test(w)), mine = wordsOf(item).filter((w) => !common.includes(w)), theirs = wordsOf(said), shared = mine.filter((w) => theirs.includes(w));
  return shared.length > 0 && shared.length >= mine.length * (question === undefined ? 0.7 : 0.5) && mine.every((w) => !/^\d/.test(w) || shared.includes(w));
}

// 견줄 주소. 이슈와 PR 은 쪽(issues, pull, api, /files)이 여럿이라 저장소와 번호로 본다
const keyOf = (url) => addressKey(url).replace(/^github\.com\/([^/]+\/[^/]+)\/(?:issues|pulls?)\/(\d+)(?:\/.*)?$/, (_, repo, n) => `${repo.toLowerCase()}#${n}`);
// 글이 가리키는 자료 [{ said: 적은 그대로, key }]. 주소이거나 "owner/repo#12", "owner/repo 이슈 #12"
// 2026-12-28 Rocky 8 세션(267r)은 "digitopvn/clarkcant#563" 이라고 적고 그 이슈를 열었는데, 주소만 보던 때라 보고서가 "새로 연 기록 없이" 라고 했다
const TICKET = /(?<![\w/.@-])(?!(?:issues?|pulls?|pr)\/|[\w-]+\/(?:issues?|pulls?|pr)\s*#)([\w-]+\/[\w.-]+)\s?(?:(?:PR|pull request|issues?|이슈)\s?)?(#\d+(?:\s*(?:,|과|와|및|and)\s*#\d+)*)/gi;
export function placesIn(s) {
  const tickets = [...s.replace(/https?:\/\/\S+/g, ' ').matchAll(TICKET)].flatMap(([, repo, ns]) => ns.match(/#\d+/g).map((n) => ({ said: `${repo}${n}`, key: `${repo.toLowerCase()}${n}` })));
  return [...urlsIn(s).map((u) => ({ said: u, key: keyOf(u) })), ...tickets].filter((p, i, all) => all.findIndex((q) => q.key === p.key) === i);
}
// 글이 가리키는 자료를 모두 열었는가. 가리키는 자료가 없으면 모르는 것이라 false
export const isOpened = (s, opens) => { const places = placesIn(s); return places.length > 0 && places.every((p) => opens.includes(p.key)); };

// 이 세션이 연 쪽(받지 못한 것도). 검증자가 연 쪽과 검색 결과 쪽은 세지 않는다. fetch 로 원문을 받은 쪽은 앞에 RAW 를 붙인 것도 함께 둔다. 앞서 WebFetch 로 연 쪽의 원문을 나중에 받은 것도 새로 연 것이다
const RAW = '원문 ';
export function opensOf(dir, env, mark) {
  const keys = (rows) => rows.map((o) => o.url).filter((u) => parsed(u) && !isSearchPage(parsed(u))).map(keyOf), raw = keys(fetched(dir));
  return [...new Set([...raw, ...keys(ownPages(env, mark)), ...raw.map((k) => RAW + k)])];
}

// 이 조사가 그 쪽의 본문을 받았는지 알려 주는 함수. 답은 'read', 'failed'(받지 못함), 'none'(연 기록이 없음), 'unknown'(기록을 읽지 못해 모름)
// theirs 는 검증자가 연 주소들. 조사를 나눠 맡은 하위 에이전트(Claude Code)가 연 쪽은 받은 것으로 보고, 검증자만 연 쪽은 보지 않는다. 받은 결과를 모르는 것(셸의 curl)은 받은 것으로 둔다
export function ownReads(dir, env, mark, theirs) {
  const seen = new Map(), add = (url, ok) => { const key = keyOf(url); seen.set(key, seen.get(key) || ok); }, isVoters = new Set(theirs.map(keyOf));
  for (const o of fetched(dir)) add(o.url, o.result === BODY);
  const rows = (list) => list.forEach((p) => add(p.url, p.ok || /^(?:받은 결과를 기록에서|받았는지 모름)/.test(p.result)));
  let known;
  const isKnown = () => {
    if (known === undefined) {
      known = Boolean(toolOutputs(env)?.some((o) => o.out.includes(mark) || o.input.includes(mark)));
      rows(ownPages(env));
      rows((openedPages(env) ?? []).filter((p) => !isVoters.has(keyOf(p.url))));
    }
    return known;
  };
  return (url) => {
    if (textOf(dir, url) || seen.get(keyOf(url))) return 'read';
    const isSure = isKnown(), got = seen.get(keyOf(url));
    return got ? 'read' : got === false ? 'failed' : isSure ? 'none' : 'unknown';
  };
}

// 처음 돌려보낸 때의 글과 그때까지 연 쪽을 남긴다. 다시 돌려보내도 처음 것을 둔다. at 은 함께 돌려보낸 것끼리 같다
export const remember = (kept, items, opens) => [...kept, ...items.filter((i) => !kept.some((k) => k.text === i.text)).map((i) => ({ ...i, opens, at: kept.length }))];

const saidOf = (k) => `${k.text} ${k.why}`;
// 글에 이름만 적은 파일들("src/node_file.cc" 는 "node_file.cc"). 제품 이름(Node.js)은 뺀다
const FILE = /(?<![\w.-])[\w-]+(?:\.[\w-]+)*\.(?:c|cc|cpp|cxx|h|hh|hpp|m|mm|rs|go|pyi?|java|kt|swift|rb|cs|[cm]?[jt]s|[jt]sx|md|html?|json|txt|ya?ml|toml|sh|ps1|php|rst|pdf|xml|diff|patch)(?![\w-])/gi;
const PRODUCT = /^(?:node|next|vue|nuxt|three|express)\.js$/i;
// 주소 없이 파일 이름이나 이슈 번호만 적은 자료를, 돌려보낸 뒤에 열었는가. 적은 이름을 모두 열었을 때만이고, 글의 판 번호가 연 주소에 없으면 다른 판일 수 있어 아니라고 본다
// 2026-12-30 Windows 세션(268w)은 "node_file.cc 원문은 이 세션이 열지 않음" 을 돌려받고 그 파일을 연 뒤 지웠는데, 보고서가 "새로 연 쪽이 없고" 라고 했다
export function isNamedOpen(k, opens) {
  const s = saidOf(k).replace(/https?:\/\/\S+/g, ' '), fresh = opens.filter((u) => !k.opens.includes(u)).map((u) => u.replace(RAW, ''));
  const files = [...new Set((s.match(FILE) ?? []).filter((n) => !PRODUCT.test(n)))], numbers = placesIn(s).length ? [] : numbersIn(s);
  const versions = files.length ? Array.from(s.matchAll(/(?<![\w.])v?(\d+)\.(?:x|\d+)|\bNode(?:\.js)? v?(\d+)/gi), (m) => m[1] ?? m[2]) : [];
  const isFile = (u, name) => u.split('/').pop().toLowerCase() === name.toLowerCase().replace(/\.(?:md|html?)$/, u.startsWith('github.com/') ? '$&' : '') && versions.every((v) => new RegExp(`(?<!\\d)${v}(?!\\d)`).test(u));
  return files.length + numbers.length > 0 && placesIn(saidOf(k)).every((p) => opens.includes(p.key)) && files.every((n) => fresh.some((u) => isFile(u, n))) && numbers.every((n) => fresh.some((u) => u.endsWith(`#${n}`)));
}
// 이 세션이 받은 글을 견줄 주소마다 모은다
export function textsOf(dir) {
  const texts = new Map();
  for (const { url } of fetched(dir)) texts.set(keyOf(url), `${texts.get(keyOf(url)) ?? ''}\n${textOf(dir, url)}`);
  return texts;
}
// 새로 연 쪽이 이 자료일 수 있는가. 받은 글에 이 자료의 이름(없으면 수)이 반 넘게 들어 있지 않으면 다른 쪽으로 본다. 견줄 말이나 받은 글이 없으면 모르는 것이라 그렇다고 본다
// 2026-12-30 Rocky 8 세션(270r)은 "Electron 번들 Node 24 ..." 를 열지 않고 지웠는데, 다른 PR 하나를 새로 연 것이 그 자료를 연 것으로 세어져 보고서에 남지 않았다
function mayBe(item, page, question) {
  const common = wordsOf(question), words = wordsOf(item).filter((w) => !common.includes(w)), names = words.filter((w) => /^[a-z_$][\w$]{2,}$/.test(w)), look = names.length ? names : words.filter((w) => /^\d/.test(w));
  if (!look.length || !page) return true;
  const said = new Set(page.toLowerCase().match(/[a-z_$][\w$]*/g) ?? []), has = (w) => (/^\d/.test(w) ? new RegExp(`(?<![\\d.])${w.replace(/\./g, '\\.')}(?!\\d)`).test(page) : said.has(w));
  return look.filter(has).length > look.length / 2;
}

// 돌려보낸 뒤 열지도, 남기지도 않은 자료. 글이 자료를 가리키면 그것을 연 적이 있는지 보고, 열지 않은 것을 shut 에 적는다
// 가리키지 않으면 열었는지 바로 알 수 없어 새로 연 쪽의 수(fresh)를 본다. 다른 줄에 주소로 적은 자료를 연 것은 others 로 따로 센다. 연 쪽이 같은 때까지 빠진 것보다 적으면 어느 것을 열었는지 모르므로 모두 싣는다
// texts 는 받은 글(textsOf). 받은 글로 다른 쪽임을 안 것은 새로 연 것으로 세지 않고 unlike 에 센다
// claims 는 주장의 글, open 은 확인하지 못했다고 남긴 글. 남긴 글은 보고서에 그대로 보이므로 말을 바꿔 적었어도 같은 것으로 본다
export function leftOut(kept, { claims = [], open = [] }, opens, question = '', texts = new Map()) {
  const isSaid = (k) => claims.some((s) => isAbout(k.text, s)) || open.some((s) => isAbout(k.text, s) || isAbout(k.text, s, question) || isAbout(s, k.text, question));
  const isSame = (a, b) => isAbout(a.text, b.text, a.at === b.at ? undefined : question);
  const lost = kept.filter((k) => !isOpened(saidOf(k), opens) && !isNamedOpen(k, opens) && !isSaid(k));
  const gone = lost.filter((k, i) => !lost.slice(0, i).some((g) => isSame(k, g) || isSame(g, k)));
  const theirs = kept.flatMap((k) => placesIn(saidOf(k)).map((p) => p.key));
  const newOf = (k) => [...new Set(opens.filter((u) => !k.opens.includes(u)).map((u) => u.replace(RAW, '')))], apart = (k) => newOf(k).filter((u) => !theirs.includes(u));
  const rows = gone.map((k) => {
    const mine = apart(k), fresh = mine.filter((u) => mayBe(k.text, texts.get(u)?.trim() && `${u} ${texts.get(u)}`, question)).length;
    return { text: k.text, why: k.why, at: k.at, shut: placesIn(saidOf(k)).filter((p) => !opens.includes(p.key)).map((p) => p.said), fresh, unlike: mine.length - fresh, others: newOf(k).length - mine.length };
  });
  const rivals = (r) => rows.filter((o) => !o.shut.length && o.fresh > 0 && o.fresh <= r.fresh).length;
  return rows.filter((r) => r.shut.length || !r.fresh || r.fresh < rivals(r));
}

// ---------- 검증자가 연 쪽 ----------

const LINKED = /\/(?:pulls?|issues)\/(\d+)/g, NAMED = /(?:\bPR|\bpull request|\bissue|이슈|풀 리퀘스트|#)\s*#?\d{2,}(?:\s*(?:,|과|와|및|and)\s*#?\d{2,})*/gi;
export const numbersIn = (s) => [...new Set([...Array.from(s.matchAll(LINKED), (m) => m[1]), ...(s.replace(/https?:\/\/\S+/g, ' ').match(NAMED) ?? []).flatMap((m) => m.match(/\d{2,}/g))])];

// 확인하지 못했다고 적은 PR 이나 이슈를 검증자가 열고 적은 말. votes: [{ by, why, urls }]
// 2026-12-29 Windows 세션(255w)은 "PR 64698 의 병합 여부는 확인하지 않음" 이라고 보냈는데, 검증자 3 은 그 PR 을 열어 merged_at 을 적었다
export function seenByVoters(item, votes) {
  const numbers = numbersIn(`${item.text} ${item.why}`);
  const hits = numbers.flatMap((n) => {
    const read = votes.filter((v) => v.urls.some((u) => new RegExp(`/(?:pulls?|issues)/${n}(?!\\d)`).test(u))), named = read.filter((v) => new RegExp(`(?<!\\d)${n}(?!\\d)`).test(v.why));
    return named.length ? named : read.filter((v) => !numbersIn(v.why).length && numbersIn(v.urls.join(' ')).length === 1); // 번호를 적지 않았어도 연 이슈나 PR 이 그것 하나면 그 말
  });
  return [...new Map(hits.map((v) => [`${v.by} ${v.why}`, v])).values()];
}
