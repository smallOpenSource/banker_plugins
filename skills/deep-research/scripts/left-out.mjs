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

// 이 세션이 연 쪽(받지 못한 것도)의 주소들. 검증자가 연 쪽과 검색 결과 쪽은 세지 않는다
export function opensOf(dir, env, mark) {
  const urls = [...fetched(dir), ...ownPages(env, mark)].map((o) => o.url).filter((u) => parsed(u) && !isSearchPage(parsed(u)));
  return [...new Set(urls.map(addressKey))];
}

// 처음 돌려보낸 때의 글과 그때까지 연 쪽을 남긴다. 다시 돌려보내도 처음 것을 둔다. at 은 함께 돌려보낸 것끼리 같다
export const remember = (kept, items, opens) => [...kept, ...items.filter((i) => !kept.some((k) => k.text === i.text)).map((i) => ({ ...i, opens, at: kept.length }))];

const ownUrls = (k) => urlsIn(`${k.text} ${k.why}`).map(addressKey);
// 돌려보낸 뒤 열지도, 남기지도 않은 자료. 글에 주소가 있으면 그 주소를 연 적이 있는지 보고, 없으면 새로 연 쪽의 수를 본다. 연 쪽이 빠진 것보다 적으면 어느 것을 열었는지 모르므로, 연 수를 fresh 에 적어 모두 싣는다
// claims 는 주장의 글, open 은 확인하지 못했다고 남긴 글. 남긴 글은 보고서에 그대로 보이므로 말을 바꿔 적었어도 같은 것으로 본다
export function leftOut(kept, { claims = [], open = [] }, opens, question = '') {
  const isSaid = (k) => claims.some((s) => isAbout(k.text, s)) || open.some((s) => isAbout(k.text, s) || isAbout(k.text, s, question) || isAbout(s, k.text, question));
  const isSame = (a, b) => isAbout(a.text, b.text, a.at === b.at ? undefined : question);
  const lost = kept.filter((k) => !ownUrls(k).some((u) => opens.includes(u)) && !isSaid(k));
  const gone = lost.filter((k, i) => !lost.slice(0, i).some((g) => isSame(k, g) || isSame(g, k)));
  const theirs = kept.flatMap(ownUrls), most = gone.filter((k) => !ownUrls(k).length).length;
  return gone.map((k) => ({ ...k, fresh: ownUrls(k).length ? 0 : opens.filter((u) => !k.opens.includes(u) && !theirs.includes(u)).length })).filter((k) => k.fresh < most || ownUrls(k).length);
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
