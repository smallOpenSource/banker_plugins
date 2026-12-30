// 주장의 근거가 어디까지 받치는지 본다. 출처마다의 대목이 주장의 같은 이름을 말하는가, PR 이나 이슈의 상태를 말하는 출처가 둘인가, 소스를 기본 가지에서만 읽었는가. 의존성 없음, Node 16.7 이상.
// 2026-12-28 macOS 세션(269mx)은 삭제를 한 번 더 부른다는 주장에 maxRetries 를 설명한 문서를 둘째 출처로 달아 "높음" 을 받았고, main 가지의 소스만 읽고 판을 밝히지 않았다.
import { unbroken } from './page-text.mjs';
import { isCode } from './source-code.mjs';

const list = (v) => (Array.isArray(v) ? v : []);
const bare = (url) => String(url ?? '').replace(/#.*$/, '').replace(/\/$/, '');
const quoteOf = (s) => { const quote = String(s?.quote ?? ''); return `${quote} ${unbroken(quote)}`; };
// 어느 글에나 나와 핵심이라 할 수 없는 말
const COMMON = /^(?:node(?:\.?js)?|javascript|windows|win32|linux|posix|macos|unix|api|url|http|https|true|false|null|undefined|default|error|errors|main|master|the|and|not|for|with|from|option|options)$/;
// 글에 든 이름과 두 자리 이상의 수. "fs.rmSync" 와 "rmSync" 는 같은 이름으로 본다
const namesIn = (s) => new Set((String(s ?? '').toLowerCase().match(/[a-z_$][\w$]*(?:\.[a-z_$][\w$]*)*|(?<![\w.])\d+(?:\.\d+)+|(?<![\w.])\d{2,}/g) ?? []).map((w) => (/^\d/.test(w) ? w : w.split('.').pop())).filter((w) => (/^\d/.test(w) || w.length > 2) && !COMMON.test(w)));

// 주장의 이름 하나를 쪽 둘 이상의 대목이 함께 말하는가. 물음에 있는 이름은 어느 대목에나 있으므로 뺀다. 견줄 이름이 없으면 알 수 없어 true
export function isBackedTwice(claim, question) {
  const asked = namesIn(question), names = [...namesIn(claim.claim)].filter((n) => !asked.has(n)), pages = new Map();
  for (const s of list(claim.sources)) pages.set(bare(s?.url), `${pages.get(bare(s?.url)) ?? ''} ${quoteOf(s)}`);
  const told = [...pages.values()].map(namesIn);
  return !names.length || names.some((n) => told.filter((t) => t.has(n)).length > 1);
}

// PR 이나 이슈의 상태를 말하는 말. "나머지", "두 목록을 병합하는", "파일 핸들이 닫힌", "closed file" 은 들지 않는다
const OBJECT = String.raw`(?:파일|핸들|소켓|연결|스트림|디스크립터|창|탭|\bfds?|\bhandles?|\bfiles?|\bsockets?|\bconnections?|\bstreams?)`;
const STATE = new RegExp(String.raw`(?<![을를] ?)(?<!나)(?:병합|머지)(?!하는|할|해서|하고|되는|않아)|(?<!${OBJECT}[가-힣]{0,2} (?:[가-힣]+ )?)닫(?:혔|힘|힌(?! ${OBJECT})|히지)|(?<!\.)(?<!${OBJECT} (?:is |was |are |were )?)\b(?:un)?(?:merged|closed)\b(?! ${OBJECT})`, 'i');
const TICKET = /\bPRs?(?![a-z])|\bpull requests?\b|풀 ?리퀘스트|이슈|\bissues?\b|(?<!&|\b[CF])#\d+/i;
// 대목이 상태를 말하는 말. API 의 merged_at, closed_at 과 "Landed in" 도 든다
const TELLS_STATE = /\b(?:un)?merged(?:_at|_by)?\b|\bclosed(?:_at|_by)?\b|\blanded in\b|병합|(?<!나)머지|닫(?:혔|힘|힌)/i;
// 같은 PR 이나 이슈의 웹 쪽과 API 쪽은 한 출처다
const ticketOf = (url) => bare(url).toLowerCase().replace(/^https?:\/\/(?:api\.github\.com\/repos|(?:www\.)?github\.com)\/([^/]+\/[^/]+)\/(?:issues|pulls?)\/(\d+)(?:[/?].*)?$/, '$1#$2');

// PR 이나 이슈의 병합이나 닫힘을 말하는 주장이면 그 상태를 말하는 서로 다른 출처의 수, 아니면 null
// 2026-12-30 Rocky 8 세션(271r)은 "PR #64017 은 병합되지 않고 닫혔다" 와 지금 소스의 대기 식을 한 주장에 묶었다. 저마다 출처가 하나인데 두 대목에 retryDelay 가 함께 있어 "높음" 을 받았다
export function stateSources(claim) {
  const lines = String(claim.claim ?? '').split(/[.!?]\s+|[;\n]/);
  if (!lines.some((s, i) => STATE.test(s) && TICKET.test(`${lines[i - 1] ?? ''} ${s}`))) return null; // "PR #1 은 ... 고친다. 병합되지 않고 닫혔다" 는 앞 문장까지 본다
  return new Set(list(claim.sources).filter((s) => !isCode(String(s?.url ?? '')) && TELLS_STATE.test(quoteOf(s))).map((s) => ticketOf(s.url))).size;
}

const BRANCH = /^https?:\/\/(?:raw\.githubusercontent\.com\/[^/]+\/[^/]+|github\.com\/[^/]+\/[^/]+\/(?:blob|raw))\/(?:refs\/heads\/)?(main|master|trunk|develop|HEAD)\//i;
// 소스를 기본 가지에서만 읽은 주장이면 그 가지의 이름. 판이 있는 소스도 함께 달았거나 소스가 없으면 빈 글
export function branchOnly(claim) {
  const code = list(claim.sources).map((s) => String(s?.url ?? '')).filter(isCode), names = code.map((u) => BRANCH.exec(u)?.[1] ?? '');
  return names.length && names.every(Boolean) ? [...new Set(names)].join(', ') : '';
}

// 다른 주장이 이 주장의 이름과 값을 모두 말하고 하지 않는다는 말도 같은가. 같은 사실이 이미 살아 있는지 볼 때 쓴다. 다른 낱말로 말한 것은 다르다고 본다
const wordsIn = (s) => new Set(String(s ?? '').toLowerCase().match(/[a-z_$][\w$]*|\d+(?:\.\d+)*/g) ?? []), denies = (s) => /않|안 |없|못/.test(s);
export function isToldBy(claim, other) {
  const said = wordsIn(other.claim), words = [...wordsIn(claim.claim)];
  return words.length > 0 && words.every((w) => said.has(w)) && denies(claim.claim) === denies(other.claim);
}
