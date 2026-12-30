// 출처가 소스 코드인 주장. 옮긴 조각만 보면 그것을 둘러싼 반복문과 조건을 놓치므로, 받은 원문에서 둘러싼 함수를 찾아 검증자에게 보인다. 의존성 없음, Node 16.7 이상.
// 2026-12-28 macOS 세션(255mx)은 if/else 두 줄만 옮겨 "단일 파일에는 maxRetries 가 적용되지 않는다" 를 3:0 "높음" 으로 냈다. 그 바로 위의 while (maxRetries >= 0) 은 단일 파일에도 돈다.
import { textOf, unbroken } from './page-text.mjs';

const CODE = /\.(?:c|cc|cpp|cxx|h|hh|hpp|m|mm|rs|go|py|pyi|java|kt|swift|rb|cs|scala|zig|lua|ex|erl|hs)(?:\.html?)?$/i;
const SCRIPT = /\.(?:[cm]?[jt]sx?|vue|svelte|php|pl|sh|bash|ps1|sql)$/i; // 사이트의 주소나 이름(next.js, Node.js, index.php)에도 쓰는 꼴
const REPO = /^(?:raw\.githubusercontent\.com|unpkg\.com|cdn\.jsdelivr\.net)$/i;
const UP = 80, DOWN = 60, HALF = 4000; // 옮긴 조각의 위아래로 보일 줄과, 한쪽에 쓸 글자의 끝

export function isCode(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  return CODE.test(u.pathname) || (SCRIPT.test(u.pathname) && (REPO.test(u.hostname) || /\/(?:blob|raw|src|lib)\//.test(u.pathname)));
}

const urlsOf = (claim) => (Array.isArray(claim.sources) ? claim.sources : []).map((s) => String(s?.url ?? ''));
// 문서와 소스를 함께 출처로 단 주장
export const isMixed = (claim) => { const code = urlsOf(claim).map(isCode); return code.includes(true) && code.includes(false); };
// 검증자가 까닭의 끝에 적은 "주장과 소스: 같음" 이나 "다름". 없으면 빈 글. 문서와 소스를 견주게 하면, 둘의 차이를 바로 말한 주장이 반증으로 떨어진다
export const sameSaid = (why) => Array.from(why.replace(/[*`]/g, '').matchAll(/주장과 소스 ?: ?(같음|다름)/g), (m) => m[1]).pop() ?? '';

// 공백과 따옴표를 빼고 견주어, 옮긴 조각이 있는 첫 줄과 끝 줄을 찾는다. 없으면 null
function placeOf(text, quote) {
  const skip = /[\s`*_"'|#\\[\]\u2018\u2019\u201c\u201d]/, at = [], bare = (s) => Array.from(s).filter((c) => !skip.test(c)).join('');
  let page = '';
  for (let i = 0; i < text.length; i += 1) if (!skip.test(text[i])) { page += text[i]; at.push(i); }
  const lineAt = (i) => text.slice(0, at[i]).split('\n').length - 1;
  for (const part of quote.split(/\s*(?:\.{3,}|\u2026)\s*/).map(bare).filter((p) => p.length > 7).sort((a, b) => b.length - a.length)) {
    const from = page.indexOf(part);
    if (from >= 0) return [lineAt(from), lineAt(from + part.length - 1)];
  }
  return null;
}

// from 줄에서 step 쪽으로, 들여쓰지 않은 줄(함수의 머리나 끝)까지. 머리를 찾을 때는 여닫는 괄호, 주석, 전처리 줄을 지나간다
function edgeOf(lines, from, step, most) {
  const isEdge = (l) => /^\S/.test(l) && !/^(?:#|\/[/*]|\*)/.test(l) && (step > 0 || !/^[{})\]]/.test(l));
  let at = from, left = HALF;
  for (let n = 0; n < most && !(isEdge(lines[at]) && (at !== from || step < 0)); n += 1) {
    const next = at + step;
    if (next < 0 || next >= lines.length || (left -= lines[next].length + 1) < 0) break;
    if (step > 0 && isEdge(lines[next]) && !/^[})\]]/.test(lines[next])) break; // 다음 함수의 머리는 싣지 않는다
    at = next;
  }
  return at;
}

// 옮긴 조각을 둘러싼 함수. { from, to, text } 의 줄 번호는 1부터. 찾지 못하면 null
export function enclosing(text, quote) {
  const lines = text.split('\n'), place = placeOf(text, quote) ?? placeOf(text, unbroken(quote));
  if (!place) return null;
  const from = edgeOf(lines, place[0], -1, UP), to = /^[})\]]/.test(lines[place[1]]) ? place[1] : edgeOf(lines, place[1], 1, DOWN);
  return { from: from + 1, to: to + 1, text: lines.slice(from, to + 1).join('\n') };
}

// 주장들이 출처로 단 소스마다 둘러싼 함수 하나. 같은 자리는 한 번만 싣는다
export function sourceBlocks(dir, claims) {
  const blocks = new Map();
  for (const claim of claims) for (const s of claim.sources.filter((x) => isCode(String(x.url)))) {
    const got = enclosing(textOf(dir, s.url), String(s.quote));
    if (!got) continue;
    const key = `${s.url} ${got.from}~${got.to}번째 줄`, had = blocks.get(key);
    blocks.set(key, { ids: [...new Set([...(had?.ids ?? []), claim.id])], at: key, text: got.text });
  }
  return [...blocks.values()];
}
