// 받은 쪽을 두고 "확인하지 못함" 이나 "없음" 이라고 적은 글을, 받은 글에 맞춰 다시 보게 한다. 의존성 없음, Node 16.7 이상.
// 2026-12-28 Rocky 8 세션(269r)은 PR 을 열기 전에 쓴 "재현한 Node 버전과 로그가 없다" 를, 그 PR 을 받은 뒤에도 그대로 두었다. 받은 글에는 버전과 실패 시간이 있었다.
import { placesIn, numbersIn } from './left-out.mjs';
import { textOf } from './page-text.mjs';

const text = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const list = (v) => (Array.isArray(v) ? v : []);
const keyOf = (url) => placesIn(url)[0]?.key ?? url;

// 쪽에 없다는 말. "알 수 없음", "오류 없이" 와 이 세션이 하지 않았다는 말("확인하지 않음")은 들지 않는다
const DENIED = /(?<!수 ?)없(?:다|음|었|고|어|으|는|습)|(?:적혀 ?있|쓰여 ?있|나와 ?있|적히|나오|밝히|언급하|언급되|보이|제시하|남기)지 ?(?:는 )?않|미기재|\b(?:does|did|do)(?: not|n't) (?:state|mention|say|give|include)\b/g;
// 없다고 한 것과, 받은 글에서 그것으로 볼 줄
const KINDS = [
  [/버전|판 번호|\bversions?\b/i, /(?<![\w.])v?\d+\.\d+\.\d+(?![\w.])|\bNode(?:\.js)? v?\d+/],
  [/로그|출력|오류 메시지|\blogs?\b/i, /\bE[A-Z]{4,}\b|\b\w*Error:|\bexit(?:ed)?(?: code)? \d|\bexpected \S+ to\b|Traceback/],
  [/시간|수치|실측|측정|횟수/, /(?<![\w.])\d+(?:\.\d+)? ?(?:ms|s|sec(?:onds?)?|minutes?|runs|times)(?![\w])|\d ?(?:초|분|회)(?![가-힣])/],
  [/재현(?![한하된할])/, /(?<!\bnot |\bnever |n't )\breproduced (?:on|with|in|at)\b|\b\d+ runs\b|재현(?:함|됨|했|됐)/i],
];
// 바로 앞에서 이름을 대고 없다고 한 말("`retryDelay` 언급이 없음")
const NAMED = /[`"'“‘]([^`"'“”‘’]{3,60})[`"'”’]\s?(?:이라는|라는|에 대한|의|이|가|은|는|도|을|를)?\s?(?:말|언급|내용|설명|대목|이름|줄|값)?(?:이|가|은|는|도|을|를)?\s?(?:전혀 |아예 )?$/;
const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// 없다고 한 것마다 받은 글에서 찾을 꼴
function deniedIn(why) {
  return [...why.replace(/https?:\/\/\S+/g, ' ').matchAll(DENIED)].flatMap((m) => {
    const seg = m.input.slice(0, m.index).split(/[.;]\s|,\s/).pop().slice(-40), named = NAMED.exec(m.input.slice(0, m.index))?.[1];
    return named ? [new RegExp(escaped(named), 'i')] : KINDS.filter(([word]) => word.test(seg)).map(([, line]) => line);
  });
}

// 그 꼴이 있는 줄 하나. 그 꼴이 여러 번 나오고 글과 같은 낱말이 많은 줄을 고르고, 찾은 자리의 둘레만 남긴다
function lineWith(page, re, words) {
  const rows = page.split('\n').map(text).filter((l) => re.test(l)).map((l) => ({ l, n: l.length > 800 ? 0 : l.match(new RegExp(re, `${re.flags}g`)).length + words.filter((w) => l.toLowerCase().includes(w)).length }));
  if (!rows.length) return '';
  const { l } = rows.reduce((a, b) => (b.n > a.n ? b : a)), from = Math.max(0, re.exec(l).index - 60);
  return `${from ? '...' : ''}${l.slice(from, from + 160)}${l.length > from + 160 ? '...' : ''}`;
}
// 까닭(why)에서 없다고 했으나 받은 글에 있는 줄들. said 는 그 줄을 고를 낱말이 든 글 전체. 주장의 글("대기가 없다")은 쪽에 없다는 말이 아니라 보지 않는다
function foundIn(dir, said, why, url) {
  const page = textOf(dir, url), words = [...new Set(said.toLowerCase().match(/[a-z][a-z0-9_.]{2,}/g) ?? [])];
  return page ? [...new Set(deniedIn(why).map((re) => lineWith(page, re, words)).filter(Boolean))] : [];
}

// 이 세션이 읽었다고 적었거나 주장의 출처로 단 쪽
function gotPages(data) {
  const used = list(data.claims).flatMap((c) => list(c.sources).map((s) => ({ url: text(s?.url), id: text(c.id) }))), read = list(data.pages).filter((p) => p?.read === true).map((p) => ({ url: text(p.url) }));
  const all = [...read, ...used].filter((p) => p.url);
  return [...new Map(all.map((p) => [keyOf(p.url), p.url]))].map(([key, url]) => ({ key, url, ids: [...new Set(used.filter((u) => keyOf(u.url) === key).map((u) => u.id))] }));
}
const VAGUE = /\bPR\b|\bpull request|풀 리퀘스트|이슈|\bissue\b/i, NOT_OPEN = /검색 (?:결과|요약)|열지 ?(?:않|못)/;
// 글이 말하는 쪽 가운데 받은 것. 주소도 번호도 없이 "PR 이 주장한" 이라고만 적었으면, 받은 PR 과 이슈를 모두 본다. 열지 않았다고 적은 것은 받은 쪽의 말이 아니다
function pagesOf(said, got) {
  const keys = placesIn(said).map((p) => p.key), numbers = keys.length ? [] : numbersIn(said);
  if (keys.length || numbers.length) return got.filter((p) => keys.includes(p.key) || numbers.some((n) => p.key.endsWith(`#${n}`)));
  return VAGUE.test(said) && !NOT_OPEN.test(said) ? got.filter((p) => /#\d+$/.test(p.key)) : [];
}

// 받은 쪽을 말하는 "unverified" 의 줄과, 받은 글에 있는 것을 없다고 한 "pages" 의 까닭. [{ at, said, pages, isSure: 어느 쪽의 말인지 아는가, found: [{ url, line }] }]
export function aboutRead(dir, data) {
  const got = gotPages(data), row = (at, said, why, pages) => ({ at, said, pages, isSure: pages.length < 2 || placesIn(said).length > 0, found: pages.flatMap((p) => foundIn(dir, said, why, p.url).map((line) => ({ url: p.url, line }))) });
  return [
    ...list(data.unverified).map((u, i) => { const said = `${text(u.text)}. ${text(u.why)}`; return row(`unverified ${i + 1}번째`, said, text(u.why), pagesOf(said, got)); }).filter((r) => r.pages.length),
    ...list(data.pages).filter((p) => typeof p?.read === 'string').map((p) => row('pages', text(p.read), text(p.read), [{ key: keyOf(text(p.url)), url: text(p.url), ids: [] }])).filter((r) => r.found.length),
  ];
}
// 다시 볼 것. 한 번 알린 쪽의 글은, 있는 것을 없다고 한 말이 남았을 때만 또 알린다
export const toReread = (rows, asked) => rows.filter((r) => r.found.length || r.pages.some((p) => !asked.includes(p.key)));
export const foundText = (found) => (found.length ? ` 받은 쪽에 이런 줄이 있음(글자로만 찾아, 없다고 한 그것인지는 확인하지 않음): ${found.slice(0, 4).map((f) => `"${f.line}" ${f.url}`).join(' / ')}` : '');
export const sayReread = (r) => `${r.at}: 받은 쪽을 두고 적은 글임: "${r.said.length > 160 ? `${r.said.slice(0, 160)}...` : r.said}". ${r.isSure ? '가리키는 쪽' : '주소가 없어 어느 쪽인지 모름. 받은 PR 과 이슈'}: ${r.pages.map((p) => `${p.url}${p.ids.length ? `(${p.ids.join(', ')} 의 출처로도 씀)` : ''}`).join(', ')}.${r.found.length ? ` 없다고 적었으나${foundText(r.found)}` : ''}`;
