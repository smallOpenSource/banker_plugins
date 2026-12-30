// 앞 검증에서 반증된 주장이 지금 목록에 없는 것을 가린다. 의존성 없음, Node 16.7 이상.
// 2026-12-30 macOS 세션(267mx)이 1:2 로 반증된 주장을 지우고 같은 번호에 좁힌 주장을 적어 3:0 을 받자, 보고서가 "반증돼 떨어진 주장이 없음" 이라고 했다.
import { toolOutputs } from './web-log.mjs';

// 꾸밈과 띄어쓰기를 뺀 글. 숫자 사이의 점과 부호(-, <, !)는 뜻이 달라지므로 남긴다
const plain = (s) => s.replace(/(?<!\d)\.|\.(?!\d)|[\s`'"*_,:;()?]/g, '');
const MEANS = /만|않|못|안|없|밖|뿐|까지|부터/; // 낱말 끝에 붙어 뜻을 바꾸는 말

// 조사나 어미만 다른 낱말인가("재시도한다"와 "재시도하며")
function isKin(a, b) {
  let at = 0;
  while (at < a.length && a[at] === b[at]) at += 1;
  return a === b || (at >= 2 && [a, b].every((w) => /^[가-힣]{0,4}$/.test(w.slice(at)) && !MEANS.test(w.slice(at))));
}
// 띄어쓰기나 조사, 어미만 다른 같은 주장인가. 다른 낱말로 바꿨으면 뜻이 같은지 알 수 없으므로 다른 글로 본다
export function isSameClaim(a, b) {
  const [x, y] = [a, b].map((s) => s.split(/\s+/).map(plain).filter(Boolean));
  return plain(a) === plain(b) || (x.length === y.length && x.every((w, i) => isKin(w, y[i])));
}

// old: 앞 검증들에서 반증된 주장 [{ id, claim, urls, votes, question }], now: 지금 주장 [{ id, claim, isDropped }]
// changed 는 그 번호에 지금 다른 글이 있는 것, removed 는 그 번호가 없는 것, same 은 같은 주장을 다시 물어 떨어지지 않은 것, other 는 다른 질문의 것의 수
export function refutedBefore(old, now, question) {
  const once = old.filter((o, i) => old.findIndex((p) => p.question === o.question && isSameClaim(p.claim, o.claim)) === i), mine = once.filter((o) => plain(o.question) === plain(question));
  const rows = mine.map((o) => ({ ...o, now: now.find((c) => isSameClaim(c.claim, o.claim)) })), apart = rows.filter((o) => !o.now), isHere = (o) => now.some((c) => c.id === o.id);
  return { changed: apart.filter(isHere), removed: apart.filter((o) => !isHere(o)), same: rows.filter((o) => o.now && !o.now.isDropped), other: once.length - mine.length };
}

// 이 조사가 표를 청한 폴더의 이름. 도구가 낸 글에서 읽으므로 폴더와 적어 둔 것을 모두 지워도 남는다. 기록을 읽지 못하면 빈 목록
export function askedRounds(env, mark) {
  const named = new RegExp(`${mark}[\\\\/]+(verify-[0-9a-f]{8})(?![0-9a-f])`, 'g');
  return [...new Set((toolOutputs(env) ?? []).flatMap((o) => Array.from(o.out.matchAll(named), (m) => m[1])))];
}
