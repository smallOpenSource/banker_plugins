// fetch 가 연 주소와 받은 결과를 파일에 남기고, 끝내 읽지 못한 주소를 가린다. 의존성 없음, Node 16.7 이상.
// 404 를 받고도 열지 못한 자료가 "없음" 이라 답한 세션이 여럿 있었다. 모델에게 다시 묻지 않고 기록에서 가려 스크립트가 적는다.
// 정본은 deep-research 이고 lfm 에 사본이 있다(scripts/sync-adapter.js 가 맞춘다). 시험은 두 스킬의 시험 파일에 있다.
import fs from 'node:fs';
import path from 'node:path';
import { addressKey, untimed } from './web-log.mjs';

export const BODY = '본문을 받음';
const OPENED = 'raw-opened.tsv'; // 여럿이 함께 돌아 한 줄씩 덧붙인다

// line: fetchPages 가 쪽마다 낸 줄. 열어 보지 않은 것은 적지 않는다
export function noteOpened(dir, line) {
  const [, how, url, why] = /^\[(받음|받지 못함)\] (\S+?)(?: \(\d+자|: (.*))/.exec(line) ?? [];
  if (url && !/열지 않음$/.test(why ?? '')) fs.appendFileSync(path.join(dir, OPENED), `${url}\t${how === '받음' ? BODY : untimed(why)}\n`);
}

// fetch 가 연 주소들. [{ url, result }]
export function fetched(dir) {
  const file = path.join(dir, OPENED);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => l.split('\t')).map(([url, result]) => ({ url, result })) : [];
}

const ENGINE = /^(?:(?:www|m|html|lite|search|[a-z]{2})\.)?(?:google\.[a-z.]+|bing\.com|duckduckgo\.com|yahoo\.com|naver\.com|daum\.net|yandex\.[a-z.]+|baidu\.com|ecosia\.org|startpage\.com|brave\.com|kagi\.com)$/;

export function parsed(url) {
  try { return /^https?:\/\/\S+$/.test(url) ? new URL(url) : null; } catch { return null; }
}

// 검색 엔진의 첫 화면이나 결과 쪽, 또는 사이트 안의 검색 결과 쪽
export function isSearchPage(u) {
  if (['q', 'query', 'search_query', 'srsearch'].some((k) => u.searchParams.get(k))) return true;
  if (u.hostname === 'api.github.com' && u.pathname.startsWith('/search/')) return true;
  return ENGINE.test(u.hostname) && /^\/(?:(?:search|html|web)\/?)?$/.test(u.pathname);
}

// 어느 글인지 견줄 두 값. addressKey 는 물음표 뒤와 한글부터를 지우므로 다른 글이 같아진다: 물음표 뒤의 번호만 다른 쪽, 한글 경로의 법령
// 한글은 글자 번호로 바꾸어 남기고, 물음표 뒤는 따로 둔다. 어디서 왔는지와 화면의 언어만 적은 값은 뺀다
function pageKey(url) {
  let s = url.replace(/#.*$/, '').replace(/;jsessionid=[^/?]*/i, '');
  try { s = decodeURI(s); } catch { /* 깨진 % 는 그대로 둔다 */ }
  const [path, ...rest] = s.replace(/[\u0080-\uffff]/g, (c) => `x${c.charCodeAt(0).toString(16)}`).split('?');
  return { path: addressKey(path), query: rest.join('?').split('&').filter((v) => v && !/^(?:utm_\w+|hl|lang)=/.test(v)).sort().join('&') };
}
const isSame = (a, b) => a.path === b.path && a.query === b.query;
// 글에 적힌 주소. 뒤에 붙은 조사("...html에서")는 뗀다
const toldKey = (url) => pageKey(url.replace(/(?<![/=?&_\-\u0080-\uffff])[\u0080-\uffff].*$/, '').replace(/[.,;:!*]+$/, ''));

// 주소를 다른 자리로 옮긴 같은 글인가. 글의 이름(끝 자리)이 두 낱말 넘게 같고, 폴더가 서로 들어맞거나 이름이 네 낱말 넘게 같은 것
// 이름이 "overview" 하나뿐이면 다른 제품의 글일 수 있어 같다고 보지 않는다. 판 번호나 물음표 뒤가 다르면 다른 글이다
const VERSION = /^v?\d[\w.]*$/;
function samePage(a, b) {
  const [one, two] = [a, b].map(({ path: key }) => {
    const [host, ...dirs] = key.toLowerCase().split('/'), words = (dirs.pop() ?? '').split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w.replace(/s$/, ''));
    return { host, words, version: dirs.filter((d) => VERSION.test(d)).join('/'), dirs: dirs.filter((d) => !VERSION.test(d) && !/^(?:latest|current|stable|en|en-us|ko|ko-kr)$/.test(d)) };
  });
  if (a.query !== b.query || one.words.join(' ') !== two.words.join(' ') || (one.version && two.version && one.version !== two.version)) return false;
  const inside = (x, y) => x.dirs.every((d) => y.dirs.includes(d));
  return one.words.length > 3 || (one.words.length > 1 && one.host === two.host && (inside(one, two) || inside(two, one)));
}

// 끝내 본문을 받지 못했고 told 에도 없는 주소마다 "<주소> (<받은 결과>)". opened: 연 차례의 [{ url, result }], told: 이미 적은 주소들
// 같은 주소나 옮긴 자리에서 본문을 받았으면 뺀다. 검색 쪽도 뺀다. 물음표 뒤에는 로그인 값이 있을 수 있어 옮기지 않고, 뺐다는 것과 몇 곳인지를 적는다
export function neverRead(opened, told) {
  const pages = opened.filter((o) => parsed(o.url) && !isSearchPage(parsed(o.url))).map((o) => ({ ...o, key: pageKey(o.url) }));
  const said = told.map(toldKey), read = pages.filter((p) => p.result === BODY).map((p) => p.key), left = new Map();
  for (const { url, result, key } of pages) {
    const known = said.some((s) => isSame(s, key) || (s.path === key.path && !s.query)) || read.some((r) => isSame(r, key) || samePage(r, key));
    if (result === BODY || known) continue;
    const at = `${key.path}${key.query && '?'}`, row = left.get(at) ?? { places: new Map() };
    left.set(at, { url, asked: Boolean(key.query), places: row.places.set(key.query, result) });
  }
  return [...left.values()].map(({ url, asked, places }) => {
    const note = asked ? `물음표 뒤는 뺌, ${places.size > 1 ? `${places.size}곳, ` : ''}` : '';
    return `${url.replace(/[?#].*$/, '').replace(/;jsessionid=.*$/i, '').replace(/\/\/[^/@]*@/, '//')} (${note}${[...new Set(places.values())].join(', ')})`;
  });
}
