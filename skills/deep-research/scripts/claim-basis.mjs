// 주장의 근거가 어디까지 받치는지 본다. 출처마다의 대목이 주장의 같은 이름을 말하는가, 소스를 기본 가지에서만 읽었는가. 의존성 없음, Node 16.7 이상.
// 2026-12-28 macOS 세션(269mx)은 삭제를 한 번 더 부른다는 주장에 maxRetries 를 설명한 문서를 둘째 출처로 달아 "높음" 을 받았고, main 가지의 소스만 읽고 판을 밝히지 않았다.
import { isCode } from './source-code.mjs';

const list = (v) => (Array.isArray(v) ? v : []);
const bare = (url) => String(url ?? '').replace(/#.*$/, '').replace(/\/$/, '');
// 어느 글에나 나와 핵심이라 할 수 없는 말
const COMMON = /^(?:node(?:\.?js)?|javascript|windows|win32|linux|posix|macos|unix|api|url|http|https|true|false|null|undefined|default|error|errors|main|master|the|and|not|for|with|from|option|options)$/;
// 글에 든 이름과 두 자리 이상의 수. "fs.rmSync" 와 "rmSync" 는 같은 이름으로 본다
const namesIn = (s) => new Set((String(s ?? '').toLowerCase().match(/[a-z_$][\w$]*(?:\.[a-z_$][\w$]*)*|(?<![\w.])\d+(?:\.\d+)+|(?<![\w.])\d{2,}/g) ?? []).map((w) => (/^\d/.test(w) ? w : w.split('.').pop())).filter((w) => (/^\d/.test(w) || w.length > 2) && !COMMON.test(w)));

// 주장의 이름 하나를 쪽 둘 이상의 대목이 함께 말하는가. 물음에 있는 이름은 어느 대목에나 있으므로 뺀다. 견줄 이름이 없으면 알 수 없어 true
export function isBackedTwice(claim, question) {
  const asked = namesIn(question), names = [...namesIn(claim.claim)].filter((n) => !asked.has(n)), pages = new Map();
  for (const s of list(claim.sources)) pages.set(bare(s?.url), `${pages.get(bare(s?.url)) ?? ''} ${s?.quote ?? ''}`);
  const told = [...pages.values()].map(namesIn);
  return !names.length || names.some((n) => told.filter((t) => t.has(n)).length > 1);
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
