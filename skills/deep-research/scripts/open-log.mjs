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

// 주소를 다른 자리로 옮긴 같은 글인가. 글의 이름(끝 자리)이 두 낱말 넘게 같고, 폴더가 서로 들어맞거나 이름이 네 낱말 넘게 같은 것
// 이름이 "overview" 하나뿐이면 다른 제품의 글일 수 있어 같다고 보지 않는다
function samePage(a, b) {
  const [one, two] = [a, b].map((url) => {
    const [host, ...dirs] = addressKey(url).toLowerCase().split('/'), words = (dirs.pop() ?? '').split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w.replace(/s$/, ''));
    return { host, words, dirs: dirs.filter((d) => !/^(?:v?\d[\w.]*|latest|current|stable|en|en-us|ko|ko-kr)$/.test(d)) };
  });
  if (one.words.join(' ') !== two.words.join(' ')) return false;
  const inside = (x, y) => x.dirs.every((d) => y.dirs.includes(d));
  return one.words.length > 3 || (one.words.length > 1 && one.host === two.host && (inside(one, two) || inside(two, one)));
}
// 끝내 본문을 받지 못했고 told 에도 없는 주소마다 "<주소> (<받은 결과>)". opened: 연 차례의 [{ url, result }], told: 이미 적은 주소들
// 같은 주소나 옮긴 자리에서 본문을 받았으면 뺀다. 검색 주소도 뺀다. 물음표 뒤와 로그인 값은 옮기지 않는다
export function neverRead(opened, told) {
  const said = new Set(told.map(addressKey)), read = opened.filter((o) => o.result === BODY).map((o) => o.url), left = new Map();
  for (const { url, result } of opened) {
    const key = addressKey(url), had = read.some((r) => addressKey(r) === key || samePage(r, url));
    if (result !== BODY && !had && !said.has(key) && !key.includes('?')) left.set(key, `${url.replace(/[?#].*$/, '').replace(/\/\/[^/@]*@/, '//')} (${result})`);
  }
  return [...left.values()];
}
