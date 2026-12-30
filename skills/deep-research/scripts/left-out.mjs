// 열어 보라고 돌려보낸 자료를 기억해, 열지 않고 목록에서 지운 것을 가린다. 의존성 없음, Node 16.7 이상.
// 2026-12-29 Windows 세션(255w)이 "검색 요약에서만 봄" 이라고 적은 자료 둘을 열지 않고 지우자, 보고서가 "적은 각도와 연 쪽을 모두 읽음" 이라고 했다.
import { fetched, isSearchPage, parsed } from './open-log.mjs';
import { addressKey, ownPages } from './web-log.mjs';

const urlsIn = (s) => (s.match(/https?:\/\/[^\s|)>\]"'`,]+/g) ?? []).map((u) => u.replace(/[.;:]+$/, ''));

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

// 처음 돌려보낸 때의 글과 그때까지 연 쪽을 남긴다. 다시 돌려보내도 처음 것을 둔다. at 은 함께 돌려보낸 것끼리 같다
export const remember = (kept, items, opens) => [...kept, ...items.filter((i) => !kept.some((k) => k.text === i.text)).map((i) => ({ ...i, opens, at: kept.length }))];

const saidOf = (k) => `${k.text} ${k.why}`;
// 돌려보낸 뒤 열지도, 남기지도 않은 자료. 글이 자료를 가리키면 그것을 연 적이 있는지 보고, 열지 않은 것을 shut 에 적는다
// 가리키지 않으면 열었는지 바로 알 수 없어 새로 연 쪽의 수(fresh)를 본다. 연 쪽이 같은 때까지 빠진 것보다 적으면 어느 것을 열었는지 모르므로 모두 싣는다
// claims 는 주장의 글, open 은 확인하지 못했다고 남긴 글. 남긴 글은 보고서에 그대로 보이므로 말을 바꿔 적었어도 같은 것으로 본다
export function leftOut(kept, { claims = [], open = [] }, opens, question = '') {
  const isSaid = (k) => claims.some((s) => isAbout(k.text, s)) || open.some((s) => isAbout(k.text, s) || isAbout(k.text, s, question) || isAbout(s, k.text, question));
  const isSame = (a, b) => isAbout(a.text, b.text, a.at === b.at ? undefined : question);
  const lost = kept.filter((k) => !isOpened(saidOf(k), opens) && !isSaid(k));
  const gone = lost.filter((k, i) => !lost.slice(0, i).some((g) => isSame(k, g) || isSame(g, k)));
  const theirs = kept.flatMap((k) => placesIn(saidOf(k)).map((p) => p.key));
  const freshOf = (k) => new Set(opens.filter((u) => !k.opens.includes(u)).map((u) => u.replace(RAW, '')).filter((u) => !theirs.includes(u))).size;
  const rows = gone.map(({ text, why, opens: then, at }) => ({ text, why, at, shut: placesIn(saidOf({ text, why })).filter((p) => !opens.includes(p.key)).map((p) => p.said), fresh: freshOf({ opens: then }) }));
  const rivals = (r) => rows.filter((o) => !o.shut.length && o.fresh > 0 && o.fresh <= r.fresh).length;
  return rows.filter((r) => r.shut.length || !r.fresh || r.fresh < rivals(r));
}

// ---------- 검증자가 연 쪽 ----------

const LINKED = /\/(?:pulls?|issues)\/(\d+)/g, NAMED = /(?:\bPR|\bpull request|\bissue|이슈|풀 리퀘스트|#)\s*#?\d{2,}(?:\s*(?:,|과|와|및|and)\s*#?\d{2,})*/gi;
const numbersIn = (s) => [...new Set([...Array.from(s.matchAll(LINKED), (m) => m[1]), ...(s.replace(/https?:\/\/\S+/g, ' ').match(NAMED) ?? []).flatMap((m) => m.match(/\d{2,}/g))])];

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
