#!/usr/bin/env node
// lfm 의 결과 파일을 검사하고, "관점별 자료" 표를 아래 표들에서 계산해 채운 뒤, 보낼 답을 낸다. 의존성 없음, Node 16.7 이상.
//
//   node lfm-report.mjs new <방법>... [--out <파일>] [--no-questions] [--next <할 일>]  임시 폴더를 만들어 경로를 냄. 받은 글과 --out 없는 결과를 둠. 조사할 중심 방법의 이름을 적어 둠
//                                                스킬이 받는 인자를 모두 받음. --out 은 check 가 결과 파일과 견줌
//                                                --next 는 부른 스킬이 lfm 뒤에 할 일. 그 뒤로 check, fetch, clean 의 마지막 줄이 그 일이고, 보낼 글은 넘길 글로 나옴
//   node lfm-report.mjs check <결과 파일> [임시 폴더]  검사함. 통과하면 표를 채우고, "[보낼 글]" 과 "[보낼 글 끝]" 사이에 답을 냄(전제, 그룹, 계획 적용 항목, 한계)
//                                                임시 폴더를 주면 new 에 적은 방법이 모두 있는지도 봄. 새 폴더로 바꿔도 앞의 목록을 지킴
//                                                임시 폴더가 있으면 구절을 받은 원문과 대조하고, 앞뒤 문장을 보여 누가 무엇을 언제 하는지 적게 함(lfm-quotes.mjs)
//                                                뜻을 가린 줄이 표에서 사라지면 되돌리게 하고, 두 번 뒤에는 스크립트가 되돌림
//                                                고유 관행마다 다른 그룹의 받은 원문에서, 공통 관행이 거의 없으면 관행끼리도 짝을 찾아 보이고 함께 덮는 이름이 있는지 적게 함(lfm-pairs.mjs)
//                                                못 찾았다는 방법의 이름이 받은 쪽의 절 제목이나 목록에 있으면 왜 다른 일인지 적게 하고, 구절 없이 "X 에만 있다" 고 한 적용 항목(lfm-claims.mjs)을 돌려보냄. 저마다 두 번까지
//                                                꼴과 구절과 짝마다 다섯 번까지 돌려보냄. 그 뒤에는 풀리지 않은 줄을 빼고, 뺀 것과 남은 것을 한계에 적은 답을 냄
//                                                지난 뒤 임시 폴더를 지웠으면, 결과 파일이 그대로일 때 다시 대조하지 않고 그때의 글을 냄(임시 폴더 밖의 lfm-passed-*.json. 하루 지난 것은 new 가 지움)
//   ... --full                                   답으로 결과 전체를 냄(--out 이 없을 때)
//   node lfm-report.mjs fetch <임시 폴더> <주소>... [--find <말>]  쪽의 원문을 curl 로 임시 폴더에 받고, 찾은 말의 둘레를 보임
//   node lfm-report.mjs clean <임시 폴더> [결과 파일]  new 가 만든 폴더만 지우고, 작업 폴더에 새로 생긴 것을 알림. check 가 글을 낸 적이 없으면 뜻을 가린 줄만으로 글을 내고,
//                                                그런 줄이 없으면 조사 못 함과 연 주소를 냄. 본문을 받은 쪽이 있는데 검사가 남았으면 몇 번은 지우지 않고 남은 것을 보임
//
// 결과 파일에서 고치는 자리는 "관점별 자료" 절과, 대조하지 못했거나 고치지 못한 것이 있을 때 한계의 줄과 적용 항목의 표시, 끝내 풀리지 않아 빼는 줄, 고유 관행의 절에 찾아본 만큼을 적은 줄, 적용 항목의 번호와 차례, 끝내 남은 거짓말(실패 표 밖의 "찾지 못함", 시간 제한이라는 까닭)뿐이다. 작업 폴더의 파일은 지우지 않는다.
// 종료 코드: 0 됨, 1 고치거나 치울 것이 있음, 2 인자나 파일이 잘못됨.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOST, SHEET, allWords, askedKind, authorsOf, barredIn, bodiesIn, citedIn, doersIn, fetchInto, hasBody, looked, lostNow, namesIn, namesakes, noteCut, noteForeign, noteLimits, noNewPairs, noteUnmatched, noteUnread, outLines, pageOf, passLost, quotesIn, received, reviewQuotes, sameEvidence, sameNamed, sendBack, sourcesOf, startAsking, takenOut, vanished } from './lfm-quotes.mjs';
import { fetched } from './open-log.mjs';
import { LEAKED, NAMESAKE, SAW_NONE, UNMOVED, falseSearch, foreignRows, foreignSay, knownClaims, knownSay, lackingClaims, lackingLeft, lackingSay, leakProblem, looseGaps, measuredGaps, measuredKnown, measuredLimits, measuredOwn, ownerOf, ownerless, readClaims, readSay, searchClaim, unbacked, unmarked, unmarkedSay, withoutClaims, withoutNotFound } from './lfm-claims.mjs';
import { otherWords } from './lfm-pairs.mjs';
import { toText } from './page-text.mjs';
import { NO_RESULTS, addressKey, isUnsaved, lfmCaller, lossOf, lossSay, openedPages, resultOf, searchesIn, seenAddresses, unsavedIn, withoutResults } from './web-log.mjs';

const VIEWS = ['작업 순서', '역할과 결정', '품질 기준', '검토와 검증', '도구와 형식', '실패와 대응'];
const VERDICTS = ['적용', '조정', '제외'];
// 근거 표마다 반드시 채울 칸. view 가 있으면 그 표의 줄은 모두 그 관점이다.
const EVIDENCE = {
  '공통 관행': { cells: ['관행', '관점', '그룹'] },
  '그룹 고유 관행': { cells: ['관행', '관점', '그룹'] },
  '품질 기준 후보': { cells: ['기준', '그룹'], view: '품질 기준' },
  '흔한 실패와 대응': { cells: ['실패', '대응', '그룹'], view: '실패와 대응' },
};
const METHODS = '분야의 중심 방법';
const SECTIONS = [METHODS, '고른 그룹', ...Object.keys(EVIDENCE), '계획 적용 항목', '한계'];
const USAGE = '쓰기: node lfm-report.mjs new <중심 방법>... [--out <파일>] [--no-questions] [--next <부른 스킬의 다음 할 일>] | check <결과 파일> [임시 폴더] [--full] | fetch <임시 폴더> <주소>... [--find <말>] | read <받은 검색 결과 파일> | clean <임시 폴더> [결과 파일]';
const PREFIX = 'banker-lfm-';
const NOT_FOUND = /^자료 못 찾음\s*\(\s*[^\s)]/;
const NO_SOURCE = /^자료 못 찾음/;
const TAKEN_OUT = '자료 못 찾음(찾은 구절을 확인하지 못해 뺌)'; // 스크립트가 줄을 뺀 방법의 칸
const OTHERS = 3; // 못 찾았다고 하기 전에 찾을 다른 말의 수
const LACKING = `자료 못 찾음(찾은 말: <방법의 이름 말고 그 일을 부르는 다른 영어 말 ${OTHERS}개 이상>)`;
const REASON = /까닭\s*(?:\(\s*전제((?:[^()]|\([^()]*\))*)\))?\s*[:：]\s*(.+)$/; // 1 은 고른 전제의 번호나 그 글, 2 는 까닭
const BROKEN = /오류|확인 ?(?:쪽|페이지|화면)|에러|봇|로봇|차단|막[힘혀혔]|거[절부]|한도|시간 ?(?:제한 ?)?초과|캡차|captcha|error|block|denied|limit|timeout|\b[45]\d\d\b/i; // 검색해도 결과를 읽지 못한 까닭
const NO_ERROR = /(?:오류|에러)(?:[는은가이도])? ?(?:없|아[님니])\S*|\bno errors?\b|\btime limit\b/gi; // "도구 오류 없음, 검색 생략: 시간 제한" 이 도구의 오류로 읽혀 지나간 세션이 있었다(271w)
const isBroken = (cell) => BROKEN.test(cell.replace(NO_ERROR, ''));
const HURRY = /시간 ?(?:제[한약]|부족|이 ?(?:없|모자)|없음|관계)|\btime (?:limit|constraint)/i; // 있지도 않은 까닭
const START = '.start.json'; // new 가 { cwd, names, methods, next, out } 를 적고 check 가 file 과 결과(sent 나 why)를 더하고, clean 이 돌려보낸 횟수(held, idle, unfetched)를 더한다. clean 은 이것이 있는 폴더만 지운다
const LACKS_MAX = 2; // 한계에 손으로 적은 "자료 없음" 을 고치라고 청하는 횟수. 그 뒤에는 스크립트가 그 문장을 뺀다
const LEFT = '- 검사에서 걸린 채 남은 것: ', UNSURE = ' (확인 못 함)'; // 앞은 한계의 줄, 뒤는 적용 항목의 표시
const OUT = '- 확인하지 못해 뺀 것: '; // 한계의 줄. 표에 더는 없는 것이라 다시 검사해도 지우지 않는다
const WIPED = '- 스크립트가 지운 말: '; // 한계의 줄. 끝내 지우지 않아 스크립트가 지운 거짓말
const GONE_MAX = 2; // 사라진 줄은 이만큼 청한 뒤 스크립트가 되돌린다
const FOUND = '찾았으나 뺌'; // "관점별 자료" 의 칸. 자료를 보았으므로 NONE 이 아니다
const NONE = '옮긴 구절 없음'; // 그 글에 없다는 뜻이 아니다. "자료 없음" 이라 적은 칸이 연 글과 어긋난 결과가 둘 있었다
const SEARCH_MAX = 2; // 검색을 한 번도 하지 않은 조사에 검색을 청하는 횟수
const UNSEARCHED = '- 웹 검색: 하지 않음(이 대화의 기록에 검색한 것이 없음)', UNSOUGHT = '찾지 않음(이 대화에서 검색하지 않음)'; // 그래도 하지 않으면 스크립트가 적는 한계의 줄과 반대 근거의 칸
// "찾지 못함(<검색어>)" 의 검색이 정말로는 어떠했는지와, 끝내 고치지 않으면 스크립트가 적는 칸
const NOT_SOUGHT = { unread: '찾지 않음(검색 결과를 파일로만 받고 읽지 않음)', blocked: '찾지 않음(검색이 봇 확인 쪽이나 오류를 내 결과를 읽지 못함)', first: '찾지 않음(첫 자료를 찾은 검색뿐이고 반대 근거는 검색하지 않음)', plain: '찾지 않음(적은 검색어는 자료를 찾은 것이고 실패나 문제를 찾은 것이 아님)', none: '찾지 않음(적은 검색어로 검색한 기록이 없음)', idle: '찾지 않음(이 관행의 실패 사례를 검색하지 않음)' };
const NO_ADDRESS = '주소 확인 못 함'; // 본 적 없는 주소를 끝내 고치지 않았을 때 그 자리에 적는 말
const UNCHECKED = '확인하지 못함'; // 끝내 확인하지 못한 반대 근거의 칸. 뒤에 괄호로 까닭
const SOLE_MAX = 2; // 받쳐 주는 구절 없이 "X 에만 있다" 고 단정했거나 누구의 쓰기인지 뺀 적용 항목을 고치라고 청하는 횟수
const UNJUDGED = '- 적용 판정이 없는 관행: '; // 한계의 줄. 스크립트가 되돌렸거나 더하라고 한 관행인데 적용 항목에 아직 없는 것
const STILL_MAX = 2; // 바뀐 것 없이 잇달아 다시 부른 check 가 이만큼이면 더 청하지 않고 끝낸다
const TURNS_MAX = 30; // 글 하나가 나오기까지 check 가 돌려보내는 횟수를 모두 합친 끝. 통과한 세션에서 가장 많은 것이 24번이다
const IDLE_MAX = 2, HELD_MAX = 4; // 직접 부른 실행의 clean 을 돌려보내는 횟수: check 를 다시 돌리기 전까지, 모두 합쳐
const FETCH_MAX = 2; // 응답이 온 쪽이 있는데 fetch 로 받지 않고 그만둔 clean 을 돌려보내는 횟수
const KEEP_MS = 24 * 60 * 60 * 1000; // 이보다 오래된 폴더는 끝내지 못한 옛 조사로 본다

const plain = (s = '') => s.replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();
const blank = (s) => !s || /^(?:[-–—]|없음|자료 없음|옮긴 구절 없음|해당 없음|찾지 못함|미확인)$/.test(plain(s));
const hasUrl = (s) => /https?:\/\/[^\s|)>]+/.test(s ?? '');
const short = (s) => (s.length > 40 ? `${s.slice(0, 40)}...` : s);

// ---------- 읽기 ----------

const cellsOf = (line) => line.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim());

// 절의 첫 표를 { 머리 이름: 칸 } 의 줄들로. bad 는 칸 수가 머리와 다른 줄 번호.
function tableOf(body) {
  const lines = body.split('\n').filter((l) => /^\s*\|/.test(l) && !/^[\s|:-]+$/.test(l));
  if (!lines.length) return { rows: [], bad: [], lines };
  const head = cellsOf(lines[0]).map(plain);
  const cells = lines.slice(1).map(cellsOf);
  const bad = cells.flatMap((c, i) => (c.length === head.length ? [] : [i + 1]));
  return { rows: cells.map((c) => Object.fromEntries(head.map((h, i) => [h, c[i] ?? '']))), bad, lines };
}

// 표 안에 남은 깨진 행: "|" 로 시작하지 않으면서, "|" 로 끝나거나 표의 두 줄 사이에 낀 줄
function strayLines(body) {
  const lines = body.split('\n').map((l) => l.trim());
  const last = lines.reduce((n, l, i) => (l.startsWith('|') ? i : n), -1);
  const first = lines.findIndex((l) => l.startsWith('|'));
  return lines.filter((l, i) => l && !l.startsWith('|') && (/(?<!\\)\|$/.test(l) || (i > first && i < last)));
}

// { title, premise, sections: Map(이름 -> 본문), twice: 둘 이상인 절 }
export function parse(text) {
  const [top, ...parts] = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split(/^## /m);
  const sections = new Map();
  const twice = [];
  for (const part of parts) {
    const name = plain(part.split('\n')[0]);
    if (sections.has(name)) twice.push(name);
    else sections.set(name, part.slice(part.indexOf('\n') + 1));
  }
  return {
    title: /^# *전문가 작업 방식: *(.+)$/m.exec(top)?.[1].trim() ?? '',
    premise: /^- *적용 대상 전제: *(.+)$/m.exec(top)?.[1].trim() ?? '',
    sections,
    twice,
  };
}

// ---------- 검사 ----------

const letters = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

// "적용 대상 전제" 를 하나씩 나눈 것. ";" 이 있으면 그것으로, 없으면 쉼표와 문장으로 나눈다
function premisesOf(premise) {
  const items = plain(premise).replace(/\([^()]*\)/g, '').split(premise.includes(';') ? /;/ : /[.,](?=\s|$)/);
  return items.map((s) => s.replace(/^\s*가정\s*[:：—–-]\s*|\.\s*(?:전부 |모두 )?가정(?:이다|임|함)?\.?\s*$/g, '').replace(/[()|]/g, '').replace(/\s\/\s/g, ', ').trim().replace(/\.$/, '')).filter((s) => letters(s).length > 1 && !/^(?:전부|모두)? ?가정(?:이다|임|함)?$/.test(s));
}
// 까닭이 고른 전제들. 번호("2, 3")나, 스크립트가 바꿔 둔 글(": <전제> / <전제>")이다. 하나라도 없는 것이면 빈 배열
function picked(ref, items) {
  const said = (ref ?? '').replace(/^\s*[:：]/, '').trim();
  const list = /^[\d\s,와과및]+$/.test(said) ? said.match(/\d+/g).map((n) => items[n - 1]) : said.split(' / ').map((s) => items.find((i) => letters(i) === letters(s)));
  return list.every(Boolean) ? list : [];
}
// 까닭의 전제 번호를 그 전제의 글로 바꾼 글. 읽는 사람은 번호를 모른다
function withPremises(text) {
  const items = premisesOf(parse(text).premise);
  return editRows(text, '계획 적용 항목', (r) => {
    const last = Object.keys(r).pop(), found = REASON.exec(r[last]), list = picked(found?.[1], items);
    return list.length ? { [last]: `${r[last].slice(0, found.index)}까닭(전제: ${list.join(' / ')}): ${found[2]}` } : undefined;
  });
}

// 한계에 전제의 번호를 손으로 풀어 적은 것. 전제 표의 2번은 "사내 서비스" 인데 "2 = 롤백 시점 미정" 이라 적은 결과가 있었다(269w). [{ line, said: 전제와 다른 것 }]
const NUMBERED = /^\s*- *(?:적용 대상 )?전제(?:의)? ?번호/, NUMBER_OF = /(?:^|[\s,;:(])(\d+)번? ?[=:：] ?["']?([^,;"']+)|전제 ?(\d+)번? ?\(([^()]+(?:\([^()]*\))?)\)/g;
function numberedIn(limits, items) {
  const own = (s) => letters(s.replace(/\([^()]*\)/g, '')), like = (n, said) => { const [a, b] = [own(items[n - 1] ?? ''), own(said)]; return /^(?:가정|요청|저장소에서 확인)$/.test(said.trim()) || (a && b && (a.includes(b) || b.includes(a))); };
  return limits.split('\n').filter((l) => NUMBERED.test(l) || /전제 ?\d/.test(l)).map((line) => ({ line, said: [...line.matchAll(NUMBER_OF)].filter((m) => !like(m[1] ?? m[3], m[2] ?? m[4])).map((m) => `${m[1] ?? m[3]} = ${(m[2] ?? m[4]).trim()}`) }));
}
const itemsSaid = (items) => items.map((p, i) => `${i + 1} "${p}"`).join(', ');
function numberProblems(limits, items) {
  const wrong = numberedIn(limits, items).flatMap((n) => n.said);
  return wrong.length ? [`한계: 전제의 번호를 풀어 적은 것이 "적용 대상 전제" 줄과 다름: ${wrong.map((s) => `"${s}"`).join(', ')}. 지금 전제: ${itemsSaid(items)}. 이 말을 지움. 번호는 이 스크립트가 전제의 글로 바꾸므로 풀어 적지 않음. 정말 이 작업의 전제면 "적용 대상 전제" 줄의 끝에 더함. 이 번호로 까닭을 적은 적용 항목도 맞는 전제의 번호로 고침`] : [];
}
// 번호를 풀어 적은 줄을 "적용 대상 전제" 에서 만든 것으로 바꾼 글
function withNumbers(text) {
  const items = premisesOf(parse(text).premise);
  return items.length ? inLimits(text, (part) => part.split('\n').map((l) => (NUMBERED.test(l) ? `- 적용 대상 전제 번호: ${items.map((p, i) => `${i + 1} = ${p}`).join(', ')}${l.endsWith('\r') ? '\r' : ''}` : l)).join('\n')) : text;
}

// 칸에 적은 검색 주소들의 검색어
function searched(cell) {
  return (cell.match(/https?:\/\/[^\s|)>]+/g) ?? []).flatMap((u) => {
    const asked = new URLSearchParams(u.split('?')[1] ?? '');
    return ['q', 'query', 'search_query'].map((k) => asked.get(k)).filter(Boolean);
  });
}

// "찾지 못함(검색어: <글>; 연 주소: <검색 주소>)" 에서 적은 글과 주소의 검색어가 다르면 그 까닭
function searchProblem(said) {
  const words = said.slice(Math.max(said.indexOf('검색어'), 0)).split(/https?:\/\//)[0];
  const other = letters(words.replace(/검색어|연 주소/g, '')) && searched(said).find((q) => !letters(words).includes(letters(q)));
  return other ? `적은 검색어가 연 검색 주소의 검색어("${short(other)}")와 다름. 실제로 찾은 검색어만 적고, 그 관행의 반대 근거를 찾지 않았으면 지금 한 번 검색함` : '';
}

function counterProblem(cell) {
  const text = plain(cell ?? '');
  const said = /^(찾지 못함|찾지 않음)\s*(?:\((.*)\))?/.exec(text);
  if (said) {
    if (said[1] === '찾지 못함' && /(?:자동|봇|로봇) ?(?:확인|차단)|캡차|captcha|(?:읽|열)지 ?못/i.test(said[2] ?? '')) return '"찾지 못함" 인데 찾은 결과를 읽지 못했다고 함. 읽지 못했으면 찾은 것이 아니므로 "찾지 않음(<도구가 낸 오류>)"';
    if (said[2]?.trim()) return said[1] === '찾지 못함' ? searchProblem(said[2]) : '';
    return said[1] === '찾지 못함' ? '"찾지 못함" 에 찾은 검색어나 연 주소가 없음. 찾지 않았으면 지금 한 번 검색함' : '"찾지 않음" 에 까닭이 없음';
  }
  if (blank(text)) return '반대 근거 칸이 비었음';
  return hasUrl(text) || text.startsWith(UNCHECKED) ? '' : '반대 근거에 URL 이 없음';
}

// 찾은 내용을 적은 반대 근거 칸의 { urls: 검색 주소를 뺀 주소, quotes: 옮긴 구절 }. 그런 칸이 아니면 null
function citedBy(cell) {
  const text = plain(cell ?? '');
  if (!hasUrl(text) || /^찾지 (?:못함|않음)/.test(text) || text.startsWith(UNCHECKED)) return null;
  const urls = (text.match(/https?:\/\/[^\s"'<>|)\]\u201c\u201d]+/g) ?? []).map((u) => u.replace(/[.,;:]+$/, ''));
  return { urls: [...new Set(urls)].filter((u) => !searched(u).length), quotes: quotesIn(text) };
}
// 열지 않은 이슈의 제목만 보고 내용을 적거나, 받은 문서에 없는 말을 그 문서의 것으로 적은 세션이 있었다.
// 그 칸의 { why: 끝내 고치지 않으면 칸에 남길 까닭, near: 바꿔 넣을 글 }. 맞거나 가릴 수 없으면 null
function counterDoubt(cell, { closed, cited }) {
  const text = plain(cell ?? ''), said = citedBy(text);
  if (text.startsWith(UNCHECKED)) return { why: '앞에서 확인하지 못함' };
  if (!said) return null;
  const shut = said.urls.filter(closed), { lost, url, near } = cited(said);
  if (shut.length) return { why: `이번에 열지 않은 주소: ${shut.join(' , ')}` };
  if (!said.quotes.length) return { why: `원문 구절 없이 적음: ${said.urls.join(' , ')}` };
  return lost ? { why: `받은 원문에 없는 구절: "${short(lost)}" ${url}`, near } : null;
}
function counterDoubts(rows, log) {
  const bad = rows.map((r, i) => [i + 1, counterDoubt(r['반대 근거'], log)]).filter(([, d]) => d);
  return bad.length ? [[`공통 관행 ${bad.map(([n]) => n).join(', ')}번째 줄: 반대 근거를 확인하지 못함`,
    ...bad.map(([n, d]) => `  ${n}번째 줄: ${d.why}${d.near ? `\n    원문에서 가장 가까운 곳: "${d.near.replace(/\|/g, '\\|')}"` : ''}`),
    '  그 쪽을 열어 읽고 칸을 \'<URL> "<그 쪽의 글을 글자 그대로>"\' 로 적음. 검색 결과의 제목이나 다른 쪽에서 본 것을 그 주소의 것으로 적지 않음. 쪽에 그런 대목이 없으면 "찾지 못함(<실제로 검색한 말>)"'].join('\n')] : [];
}

// 조직의 이름으로 보이는가: 이름의 첫 낱말만으로 사이트의 이름이 시작됨(Stripe Engineering 과 stripe.com). martinfowler.com 처럼 이름 전체가 사이트의 이름이면 사람일 수 있다
const ORGANIZATION = /\b(?:Engineering|Team|Blog|Labs?|Group|Project|Foundation|Community|Documentation|Docs|Technology|Toolkit)\b/;
function isOrganization(name, url) {
  const first = letters(name.split(' ')[0]), whole = letters(name);
  return ORGANIZATION.test(name) || new URL(url).host.toLowerCase().split('.').some((l) => letters(l).startsWith(first) && letters(l) !== whole);
}
// 사람 이름으로 세운 그룹인데 그 쪽에 적힌 필자가 다른 것. 필자를 읽지 못한 쪽은 보지 않는다
const sameName = (a, b) => { const [x, y] = [a, b].map((n) => letters(n.split(' ')[0]) + letters(n.split(' ').pop())); return x === y; };
function authorProblems(groups, evidence, authors) {
  return groups.flatMap((r) => {
    const name = plain(r['그룹'] ?? ''), reason = plain(r['선정 근거'] ?? ''), people = namesIn(name);
    if (!people.length) return [];
    const urls = [...new Set([r['출처 URL'] ?? '', ...evidence.filter((e) => e.group === name).map((e) => e.url)].flatMap((u) => u.match(/https?:\/\/[^\s/|)>]+[^\s|)>]*/g) ?? []))];
    return urls.flatMap((url) => {
      const by = authors(url), wrong = by.length && people.find((n) => !isOrganization(n, url) && !by.some((a) => sameName(a, n))), told = (s) => by.some((a) => letters(s).includes(letters(a)));
      if (!wrong || told(name) || (told(reason) && /조직|회사|기업|단체/.test(reason))) return [];
      const writer = by.slice(0, 3).join(', ');
      return [`고른 그룹: "${wrong}" 의 글로 적은 쪽의 필자는 ${writer} 임(${url}). 그룹 이름을 그 필자로 바꾸고(표마다 글자까지 같게) 선정 근거와 한계의 글도 맞춤. "${wrong}" 이 사람이 아니라 조직이면 이름은 두고 선정 근거에 "조직, 필자 ${writer}" 를 더함`];
    });
  });
}

// 읽을 수 없는 주소("https://<주소>")면 null
const partsOf = (url) => { try { return new URL(url); } catch { return null; } };
// 표 밖의 "참고" 줄에 사람 이름과 주소 하나를 적은 것 [{ url, people }]. 사이트의 이름과 글의 제목은 사람으로 보지 않는다. 읽을 수 없는 주소를 적은 줄은 견주지 않는다
function notedIn(doc) {
  const lines = [...doc.sections].flatMap(([s, body]) => body.split('\n').filter((l) => !/^\s*\|/.test(l) && (s === '고른 그룹' || /^\s*(?:- *)?참고/.test(l))));
  return lines.flatMap((l) => {
    const urls = l.match(/https?:\/\/[^\s/|)>]+[^\s|)>,;]*/g) ?? [], place = urls.length === 1 && partsOf(urls[0]);
    const people = place ? namesIn(l.replace(urls[0], ' ')).filter((n) => !isOrganization(n, urls[0]) && !letters(place.pathname).includes(letters(n))) : [];
    return people.length ? [{ url: urls[0], people }] : [];
  });
}
// 그 줄의 이름이 받은 쪽의 필자와 다른 것. 그룹이 아닌 참고 자료의 필자를 사이트의 이름으로 적은 세션이 있었다(271w)
function noteProblems(doc, authors, titleOf) {
  return notedIn(doc).flatMap(({ url, people }) => {
    const by = authors(url), named = people.filter((n) => !letters(titleOf(url)).includes(letters(n)));
    if (!by.length || !named.length || by.some((a) => people.some((n) => sameName(a, n)))) return [];
    return [`참고 줄: "${named[0]}" 의 글로 적은 쪽의 필자는 ${by.slice(0, 3).join(', ')} 임(${url}). 이름을 그 필자로 고침`];
  });
}

// 자료가 없다는 말만 적은 줄. 칸을 채우라고 하자 무엇을 할지 모르고, 그 말을 관행의 이름으로 보인 세션이 있었다
const isEmptyRow = (name, row) => { const first = plain(row[EVIDENCE[name].cells[0]] ?? ''); return /^자료 못 찾음|없음/.test(first) && !hasUrl(row['출처 URL']) && blank(row['원문 구절']); };
function rowProblems(name, row, groups) {
  if (isEmptyRow(name, row)) return ['자료가 없다는 말만 적은 줄임. 이 줄을 지움. 넣을 것이 없으면 표는 머리만 두고, 못 찾았다는 말은 한계에 적음'];
  const { cells, view } = EVIDENCE[name];
  const out = cells.filter((c) => blank(row[c])).map((c) => `"${c}" 칸이 비었음`);
  if (!hasUrl(row['출처 URL'])) out.push('출처 URL 이 없음');
  if (blank(row['원문 구절'])) out.push('원문 구절이 없음');
  if (!blank(row['그룹']) && !groups.includes(plain(row['그룹']))) out.push(`그룹 이름이 "고른 그룹" 표와 다름: ${plain(row['그룹'])}`);
  if (!view && !blank(row['관점']) && !viewsOf(name, row).length) out.push(`관점이 여섯 이름이 아님: ${plain(row['관점'])}`);
  if (name === '공통 관행') out.push(counterProblem(row['반대 근거']));
  return out.filter(Boolean);
}

function viewsOf(name, row) {
  if (EVIDENCE[name].view) return [EVIDENCE[name].view];
  const cell = plain(row['관점'] ?? '');
  return VIEWS.filter((v) => cell.includes(v));
}

// 같은 까닭의 줄은 한 줄로 모은다: "공통 관행 1, 3번째 줄: <까닭>"
function tableProblems(name, rows, groups) {
  const at = new Map();
  rows.forEach((r, i) => rowProblems(name, r, groups).forEach((p) => at.set(p, [...(at.get(p) ?? []), i + 1])));
  return [...at].map(([p, n]) => `${name} ${n.join(', ')}번째 줄: ${p}`);
}

// 이름 하나에 붙은 두 가지 일. 없으면 null. "대조하고 검증" 처럼 같은 일을 두 낱말로 말한 것과 "보고", "않고" 는 하나로 본다
const CHECKING = '대조|비교|검증|확인|점검|검사|시험';
const ONE_WORD = /(?:^|\s)(?:재고|경고|창고|참고|보고|가지고|않고|말고|광고|사고|권고|신고|최고)$/;
const DOING = new RegExp(`(?:기|화|라이트|${CHECKING}|테스트|리뷰|검토|승인|전환|이관|복사|복제|백필|배포|출시|컷오버|롤백|리허설|모니터링|관측|관찰|감시|측정|기록|계획|설계|구현|분석|통제|제한|조절|제거|삭제|정리|추가|변경)$`);
export function twoIn(name) {
  const text = plain(name.replace(/\s*\([^()]*\)/g, ''));
  for (const m of text.matchAll(/고,? (?!나서|있)/g)) {
    const one = text.slice(0, m.index + 1), two = text.slice(m.index + m[0].length);
    const same = new RegExp(`(?:${CHECKING})하고$`).test(one) && new RegExp(`^(?:${CHECKING})\\S*$`).test(two);
    if (!same && !ONE_WORD.test(one)) return [one, two];
  }
  const [, one, two] = /^(.+?)(?:[와과]| 및) (\S+(?: \S+)*)$/.exec(text) ?? [];
  if (!one || !DOING.test(one) || !DOING.test(two) || /[을를은는] /.test(text)) return null;
  return one.includes(' ') || !two.includes(' ') ? [one, two] : null;
}

// { names: 걸린 관행, lines: 까닭 }. 이름이 둘을 말하면 구절마다 그 가운데 하나만 말하고도 공통으로 보인다
function commonProblems(rows) {
  const groupsOf = new Map();
  for (const r of rows) groupsOf.set(plain(r['관행']), (groupsOf.get(plain(r['관행'])) ?? new Set()).add(plain(r['그룹'])));
  const names = [...groupsOf.keys()], alone = names.filter((n) => groupsOf.get(n).size < 2), double = names.filter(twoIn);
  const said = double.map((n) => twoIn(n).map((s) => `"${s.replace(/\. /g, ', ')}"`).join(' / ')).join(', ');
  return {
    names: [...alone, ...double],
    lines: [
      ...alone.map((n) => `공통 관행: 그룹이 하나뿐임: ${short(n)}. 같은 관행이면 이름을 똑같이 쓰고, 아니면 "그룹 고유 관행" 으로 옮김`),
      ...(said ? [`공통 관행: 이름 하나에 일이 둘 붙음: ${said}. 모든 그룹의 구절이 말하는 일 하나만 이름으로 남김. 그런 일이 없으면 줄들을 "그룹 고유 관행" 으로 옮김. 공통 관행은 0건도 맞음`] : []),
    ],
  };
}

// 공통 관행이 0건이면, 둘 이상의 그룹이 줄을 둔 관점마다 견주었다는 말이 있어야 한다. 겹치지 않는 것은 틀린 것이 아니다.
// 줄을 빼서 0건이 된 때도 같다. 봐주었더니 견주지 않은 사실이 답에 드러나지 않은 세션이 있었다
function overlapProblem(told, tables) {
  if (tables['공통 관행'].rows.length) return '';
  const rows = Object.keys(EVIDENCE).flatMap((n) => tables[n].rows.flatMap((r) => viewsOf(n, r).map((view) => ({ view, group: plain(r['그룹'] ?? ''), name: plain(r[EVIDENCE[n].cells[0]] ?? '') }))));
  const left = VIEWS.flatMap((view) => {
    const here = rows.filter((r) => r.view === view), groups = [...new Set(here.map((r) => r.group))];
    if (groups.length < 2 || told.some((t) => t.includes(view) && VIEWS.reduce((s, v) => s.replace(v, ''), t).match(/[\p{L}\p{N}]/u))) return [];
    return [`  - ${view}: ${groups.map((g) => `${g} ${[...new Set(here.filter((r) => r.group === g).map((r) => `"${r.name}"`))].join(', ')}`).join(' / ')}`];
  });
  return left.length ? `공통 관행: 0건인데 겹치는 것이 정말 없는지 적지 않음. 아래 관점은 그룹마다 관행이 있음. 낱말이나 도구가 달라도 같은 일을 하라는 것이면 같은 이름으로 그룹마다 한 줄씩 "공통 관행" 표에 옮김. 정말 다르면 억지로 묶지 말고 그 절에 "- 겹치는 관행 없음: <관점>, <무엇이 다른지>" 를 관점마다 적음\n${left.join('\n')}` : '';
}

// 표에 관행이 있는 관점인데 겹치는 것이 없다고 적은 줄
function staleProblems(told, rows) {
  const views = VIEWS.filter((v) => rows.some((r) => viewsOf('공통 관행', r).includes(v)) && told.some((t) => t.startsWith(v)));
  return views.map((v) => `공통 관행: 표에 "${v}" 의 관행이 있는데 "- 겹치는 관행 없음: ${v}" 줄이 남음. 그 줄을 지움`);
}

// 칸에 적은 검색: 검색 주소의 검색어, 주소가 없으면 적은 검색어. 기록에 검색이 하나도 없으면 적은 것은 검색어가 아니다
function soughtIn(cell, made) {
  const urls = searched(plain(cell ?? '')), claim = claimIn(cell);
  return urls.length || !claim || !letters(claim) || made?.length === 0 ? urls : [claim];
}
// 검색 한 번을 여러 관행의 반대 근거로 쓴 것. 같은 관행의 여러 줄은 괜찮다
function reusedSearches(rows, made) {
  const usedBy = new Map();
  for (const r of rows) for (const q of soughtIn(r['반대 근거'], made)) usedBy.set(q, (usedBy.get(q) ?? new Set()).add(plain(r['관행'] ?? '')));
  return [...usedBy].filter(([, p]) => p.size > 1).map(([q, p]) => `공통 관행: 검색 한 번("${short(q)}")을 관행 ${p.size}개의 반대 근거로 씀. 그 검색으로 찾은 관행에만 두고, 나머지는 관행마다 따로 한 번 검색함`);
}

// "찾지 못함(<검색어>)" 의 검색어
const claimIn = (cell) => /^찾지 못함\s*\((?:.*?검색어\s*[:：]?)?\s*(.+?)\s*(?:;|https?:|연 주소|\)?$)/.exec(plain(cell))?.[1];
// 이 대화의 검색들(web-log 의 searchesIn). counter 가 없으면 본 검색을 모두 반대 근거를 찾은 것으로 본다
const searchLog = (made, { counter = made ?? [], vague = [], blocked = [], unread = [] } = {}) => ({ made: made ?? [], counter, sure: counter.filter((m) => !vague.includes(m)), blocked, unread });
// 실패나 문제를 찾는 검색인가. 하지 않은 검색어를 돌려보내자, 자료를 찾은 일반 검색어로 바꿔 적고 "실패 사례를 검색했으나 찾지 못함" 이라 한 세션이 있었다
const AGAINST = /\b(?:fail|issue|bug|problem|trouble|limit|outage|incident|disaster|post-?mortem|drawback|disadvantage|downside|pitfall|risk|caveat|gotcha|mistake|lesson|wrong|broke|crash|error|corrupt|inconsisten|data loss|lost|abandon|deprecat|critici|adverse|harmful|danger|regret|stopped|mov(?:ed|ing) away|anti-?pattern|why not|challenge)|실패|문제|한계|사고|장애|단점|버그|이슈|위험|부작용|포기|폐기|(?<!무)중단|비판|교훈|손실|불일치|오류|함정|반대/i;
const seeks = (query) => AGAINST.test(query.replace(/--fail[\w-]*/g, '')), isQuery = (m) => m.length < 160 && !/https?:/.test(m); // 셸로 한 검색은 그 명령의 글도 기록에 있음
const COMMON_WORD = /^(?:https?|www|com|org|net|io|html?|the|and|for|with|how|what|does|it|works?|in|of|to|a|an|on|docs?|documentation|reference|manual|guides?|guidelines?|handbook|official|engineering|blog|posts?|article|stable|latest|main|master|blob)$/i;
const wordsIn = (s) => [...new Set(s.match(/[\p{L}\p{N}][\p{L}\p{N}-]*/gu) ?? [])].filter((w) => w.length > 1 && !COMMON_WORD.test(w));
// 그대로 칠 검색어. about 은 자료를 찾은 검색어나 그룹의 이름
function againstQuery(about) {
  const words = wordsIn(about).filter((w) => !seeks(w)).slice(0, 5).join(' ');
  return `"${words} ${/[가-힣]/.test(words) ? '실패 문제 사고' : 'failure problem issue'}"`;
}
// 적은 검색어가 정말로는 어떠했는가: ''(결과를 본 반대 근거 검색), 'unread', 'blocked', 'first', 'plain'(실패나 문제를 찾은 말이 없음), 'none'.
// 낱말이 모두 들어 있기만 하면 받자, 두 검색의 낱말을 섞어 한 적 없는 검색어를 적은 세션이 있었다. 그래서 이어진 글자로 견주고, 차례만 다른 것은 받는다
function claimState(claim, log) {
  const c = letters(claim), sorted = (s) => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).sort().join(' ');
  const has = (list) => list.some((m) => letters(m) && (letters(m).includes(c) || c.includes(letters(m)) || sorted(m) === sorted(claim)));
  if (has(log.counter.filter((m) => seeks(isQuery(m) ? m : claim)))) return '';
  return has(log.counter) ? 'plain' : has(log.made) ? 'first' : has(log.unread.map((u) => u.query)) ? 'unread' : has(log.blocked) ? 'blocked' : 'none';
}
const NEW_SEARCH = '그 관행이 실패한 사례를 지금 한 번 검색해 결과를 적음(검색어에 failure, problem, issue 같은 말을 넣음)', FAILED_CELL = '"찾지 않음(봇 확인 쪽: <그 쪽의 글>)"';
// 반대 근거 칸이 이 대화에서 검색한 것과 어긋난 것. 세션 기록이 없으면(made 가 null) 가릴 수 없다. 한 번도 검색하지 않았으면 스크립트가 칸을 고친다.
// 이중 쓰기의 실패를 검색해 놓고 그 관행에 "검색하지 않음" 이라 적은 세션이 있었다. 어느 검색이 어느 관행의 것인지는 스크립트가 모르므로 검색한 말을 보이고 고르게 한다
function idleProblem(rows, log, said) {
  // 확인 쪽만 온 검색을 옳게 "찾지 않음" 으로 적은 것을 돌려보내자, 본 적 없는 검색으로 "찾지 못함" 이라 고친 세션이 있었다
  const shut = !log.sure.some(seeks) && log.blocked.length;
  const unsure = !log.sure.some(seeks) && log.counter.some(seeks); // 결과를 보았는지 기록으로 가릴 수 없는 검색뿐이면, 결과가 없었다는 까닭을 그대로 받는다
  const idle = rows.flatMap((r, i) => (/^찾지 않음/.test(plain(r['반대 근거'])) && !(unsure && /결과/.test(r['반대 근거'])) && !isBroken(r['반대 근거']) && (!shut || HURRY.test(r['반대 근거'])) && !Object.values(NOT_SOUGHT).includes(plain(r['반대 근거'])) ? [i + 1] : []));
  const next = said ? '이 가운데 그 관행의 실패를 찾은 검색이 있으면 "찾지 못함(<그 검색어>)" 이나 찾은 내용(URL 과 구절)으로 고치고, 없으면 지금 한 번 검색해 결과를 적음' : NEW_SEARCH;
  return idle.length ? [`공통 관행 ${idle.join(', ')}번째 줄: 검색을 했는데 반대 근거를 "찾지 않음" 으로 적음. 시간 제한은 없음${said}. ${next}. "찾지 않음" 은 검색 도구가 오류를 냈거나 결과 대신 확인 쪽만 왔을 때만 적음: "찾지 않음(<도구가 낸 오류>)", ${FAILED_CELL}`] : [];
}
function searchProblems(rows, made, more) {
  const log = searchLog(made, more);
  if (!made || !(made.length || log.blocked.length)) return [];
  const claims = [...new Set(rows.map((r) => claimIn(r['반대 근거'])).filter((c) => c && letters(c)))];
  const list = (state) => claims.filter((c) => claimState(c, log) === state), names = (cs) => cs.map((c) => `"${short(c)}"`).join(', ');
  const said = log.sure.filter((m) => isQuery(m) && seeks(m)).slice(-8).map((m) => `"${m}"`).join(', ');
  const show = said && `. 이 대화에서 검색한 말: ${said}`, unread = list('unread'), blocked = list('blocked'), first = list('first'), plainly = list('plain');
  return [
    unread.length && `공통 관행: 검색은 했으나 결과를 읽지 않음: ${names(unread)}. ${readFirst(new Set(unread.map((c) => unreadOf(c, log.unread))))}`,
    blocked.length && `공통 관행: 검색이 봇 확인 쪽이나 오류를 내 결과가 없었는데 "찾지 못함" 으로 적음: ${names(blocked)}. ${FAILED_CELL} 으로 적음`,
    first.length && `공통 관행: 첫 자료를 찾은 검색을 반대 근거로 적음: ${names(first)}. 쪽을 하나도 열기 전의 검색이라 이 관행의 실패를 찾은 것이 아님. ${NEW_SEARCH}`,
    plainly.length && `공통 관행: 자료를 찾은 검색을 반대 근거로 적음: ${names(plainly)}. 실패나 문제를 찾는 말이 없는 검색임. 지금 아래의 말로 검색하고, 칸을 그 검색어와 결과로 고침: ${plainly.map(againstQuery).join(', ')}`,
    ...list('none').map((c) => `공통 관행: 반대 근거에 적은 검색어를 이 대화에서 검색한 기록이 없음: "${short(c)}". 그 관행의 실패를 찾은 검색이 있으면 그 말을 글자 그대로 적고, 없으면 지금 ${seeks(c) ? '이 말로' : `${againstQuery(c)} 로`} 검색해 결과를 적음${show}`),
    ...idleProblem(rows, log, show),
  ].filter(Boolean);
}

// 결과를 파일로만 받고 읽지 않은 검색 가운데 그 검색어의 것. curl 로 받은 파일을 열지 않고 관행 셋에 "찾지 못함" 이라 적은 세션이 있었다
const unreadOf = (claim, unread) => unread.find((u) => letters(claim).includes(letters(u.query)) || letters(u.query).includes(letters(claim)));
function readFirst(searches) {
  const [here, gone] = [true, false].map((want) => [...searches].filter((u) => Boolean(u.file && fs.existsSync(u.file)) === want));
  return [
    ...here.map((u) => `지금 실행해 결과를 읽음: ${command('read', real(u.file))}`),
    ...gone.map((u) => `받은 파일이 없으므로 "${short(u.query)}" 를 다시 검색하고, 결과를 파일에 두지 않고 화면으로 읽음`),
    `읽은 뒤 반대 근거 칸을 결과대로 적음. 봇 확인이나 JavaScript 를 켜라는 쪽이면 ${FAILED_CELL} 으로 적음`,
  ].join('. ');
}

// 파일로 받은 검색 결과를 글과 바깥 주소로 보인다. 결과가 없는 쪽이면 그렇다고 알린다
function read(file) {
  const bytes = fs.readFileSync(file), html = bytes.toString('utf8');
  if (/<html\b/i.test(html) && withoutResults(html)) {
    console.log(`${NO_RESULTS} 봇 확인이나 JavaScript 를 켜라는 쪽이라 검색 결과가 없음. 이 검색으로는 반대 근거 칸을 ${FAILED_CELL} 으로 적거나, 다른 검색 도구로 다시 찾음`);
    return 0;
  }
  const links = [...html.matchAll(/href="([^"]+)"/g)].map(([, h]) => { const at = /[?&](?:q|url|uddg)=(https?[^&]+)/.exec(h.replace(/&amp;/g, '&')); try { return at ? decodeURIComponent(at[1]) : h; } catch { return h; } });
  console.log([(toText(bytes, /<html\b/i.test(html) ? 'text/html' : '') ?? '').replace(/\n\s*\n/g, '\n').slice(0, 6000), '', '결과의 주소:', ...[...new Set(links)].filter((h) => /^https?:/.test(h)).slice(0, 20)].join('\n'));
  return 0;
}

// 근거 표 넷의 첫 칸(관행, 기준, 실패)에 있는 이름
const knownNames = (tables) => [...new Set(Object.keys(EVIDENCE).flatMap((n) => tables[n].rows.filter((r) => !isEmptyRow(n, r)).map((r) => plain(r[EVIDENCE[n].cells[0]] ?? ''))).filter(Boolean))];

// 자료를 못 찾았다는 방법 [{ method, words, at }]. words 는 칸에 적은 찾은 말이고, 방법의 이름에 든 영어도 함께 찾는다.
// 괄호 뒤에 덧붙인 설명과 옮겨 적은 문장은 찾은 말이 아니다. 그것까지 나눠 "GitLab 은" 을 찾은 말로 낸 결과가 있었다
const SAID = /찾은 말\s*[:：]((?:[^;()]|\([^()]*\))*)/, WORDS_MAX = 6;
function lackingIn(rows) {
  return rows.flatMap((r, i) => {
    const method = plain(r['방법'] ?? ''), cell = plain(r['찾은 관행'] ?? ''), said = SAID.exec(cell)?.[1] ?? '';
    if (!method || !NO_SOURCE.test(cell) || cell === TAKEN_OUT) return [];
    const words = [...(method.match(/[a-z][a-z\d -]*[a-z\d]/gi) ?? []), ...said.split(/[,()"\u201c\u201d]|\s\/\s/)].map((w) => w.trim()).filter((w) => letters(w).length > 1 && w.split(/\s+/).length <= WORDS_MAX);
    return [{ method, words: [...new Set(words)], at: i + 1 }];
  });
}

// 못 찾은 방법을 "세 그룹 본문에서 확인하지 못함" 이라고 단정한 줄 [절, 줄]. 찾은 말과 건수는 스크립트가 방법 표에 적는다. 한계의 "찾지 못함" 은 absentIn 이 기록과 견준다
function deniedLines(doc) {
  const lacking = lackingIn(tableOf(doc.sections.get(METHODS) ?? '').rows), lines = ['공통 관행', '한계'].flatMap((s) => (doc.sections.get(s) ?? '').split('\n').filter((l) => /^\s*- /.test(l) && !l.startsWith(`- ${UNMOVED}`) && !/^\s*- *(?:모델 지식|뺀 관행|확인하지 못해 뺀 것|스크립트가 지운 말|(?:읽지 못한|열지 않은) 1차 자료)/.test(l)).map((l) => [s, l]));
  const names = lacking.map((m) => letters(m.method.split('(')[0])).filter((n) => n.length > 1);
  return lines.filter(([s, l]) => { const said = VIEWS.reduce((t, v) => t.replace(v, ''), (s === '한계' ? withoutNotFound(l) : l).replace(/겹치는 관행 없음[^:：]*[:：]/, '')); return names.some((n) => letters(said).includes(n)) && /본문|원문|자료|문서|글|구절|근거|그룹/.test(said) && /없|않|못|안 됨/.test(said); });
}
// "흔한 실패와 대응" 의 표 밖에 자료가 없다고 적은 줄. 연 글에 실패를 말하는 구절이 있는데 "실패 사례: 찾지 못함" 이라 적은 세션이 있었다(271r)
const DENIES = /(?:못 ?찾|(?:찾|읽|확인하)지 ?(?:못|않)|확인 ?(?:못|안)|없(?:음|다|었|는|어)|못 함)/;
const outsideLines = (doc) => (doc.sections.get(FAILS) ?? '').split('\n').filter((l) => l.trim() && !/^\s*\|/.test(l) && DENIES.test(l));
const outsideProblems = (doc) => outsideLines(doc).map((l) => `${FAILS}: 표 밖에 자료가 없다고 적은 줄이 있음. 이 줄을 지우고 표의 머리만 둠. 받은 글에 실패를 말하는 구절이 있으면 표에 그 줄을 넣음: ${short(l.trim())}`);
// 끝내 남은 그런 줄을 빼고, 표가 없으면 머리를 두고, 뺐다는 것을 한계에 적은 글
function withoutOutside(text) {
  const doc = parse(text), out = outsideLines(doc), table = tableOf(doc.sections.get(FAILS) ?? ''), told = text.split(/\r?\n/).filter((l) => l.startsWith(WIPED)).map((l) => l.slice(WIPED.length));
  if (!out.length) return told.length && table.rows.length ? noteLimits(text, WIPED, []) : text;
  const nl = text.includes('\r\n') ? '\r\n' : '\n', cols = colsOf(FAILS), head = table.lines.length ? [] : [lineOf(cols, Object.fromEntries(cols.map((c) => [c, c]))), `|${'---|'.repeat(cols.length)}`];
  const cut = text.split(/^(?=## )/m).map((p) => { if (!inSection(p, FAILS)) return p; const [first, ...rest] = p.split(nl); return [first, ...head, ...rest.filter((l) => !out.includes(l))].join(nl); }).join('');
  return noteLimits(cut, WIPED, [`"${FAILS}" 의 표 밖에 자료가 없다고 적은 ${out.length}줄. 표에 옮긴 구절이 ${table.rows.length ? '적다' : '없다'}는 것이지 그 글에 없다는 뜻이 아님`]);
}
const deniedProblems = (doc) => [...outsideProblems(doc), ...deniedLines(doc).map(([s, l]) => `${s}: "자료 못 찾음" 인 방법을 본문에 없다거나 확인하지 못했다고 적은 줄이 있음. check 가 찾은 말과 건수를 방법 표에 적으므로 이 줄에서 그 말을 지움: ${short(l.trim())}`)];
// 다섯 번 돌려보내도 남은 그런 줄을 뺀 글
function withoutDenied(text) {
  const denied = deniedLines(parse(text)).map(([, l]) => l);
  return denied.length ? text.split('\n').filter((l) => !denied.includes(l.replace(/\r$/, ''))).join('\n') : text;
}

// 방법마다 아래 표의 이름이나 LACKING. asked 는 조사 전에 new 에 적은 방법, wordsOf 는 앞의 검사에서 적은 말까지 내는 함수
function methodProblems(rows, known, asked, wordsOf) {
  const listed = rows.map((r) => plain(r['방법'] ?? ''));
  const done = (r, i) => listed[i] && (NOT_FOUND.test(plain(r['찾은 관행'])) || known.some((k) => plain(r['찾은 관행']).includes(k)));
  const loose = rows.flatMap((r, i) => (done(r, i) ? [] : [i + 1])), few = lackingIn(rows).filter((m) => !loose.includes(m.at)).map((m) => [m.at, otherWords(m.method, wordsOf(m.method, m.words))]).filter(([, w]) => w.length < OTHERS);
  return [
    ...(rows.length ? [] : [`${METHODS}: 줄이 없음`]),
    ...asked.filter((m) => !listed.includes(plain(m))).map((m) => `${METHODS}: 조사 전에 적은 방법의 줄이 없음: ${m}. 목록을 바꾸지 않고, 못 찾았으면 "${LACKING}" 으로 둠`),
    ...(loose.length ? [`${METHODS} ${loose.join(', ')}번째 줄: "찾은 관행" 칸이 아래 표에 있는 이름도, "${LACKING}" 도 아님. 아래 표의 이름은 구절이 말하는 대로 두고, 이 칸을 그 이름에 글자까지 맞춤. 방법의 이름을 아래 표로 옮기지 않음. 이 방법을 말하는 줄이 없으면 "${LACKING}". 아래 표의 이름: ${known.map((k) => `"${k}"`).join(', ')}`] : []),
    ...(few.length ? [`${METHODS} ${few.map(([at]) => at).join(', ')}번째 줄: "자료 못 찾음" 에 찾은 말이 모자람. 더할 말의 수: ${few.map(([at, w]) => `${at}번째 줄 ${OTHERS - w.length}개`).join(', ')}. 지금 센 말: ${few.map(([at, w]) => `${at}번째 줄 ${w.length ? w.map((s) => `"${s}"`).join(', ') : '없음'}`).join('; ')}. 방법의 이름이나 앞의 말에 든 낱말뿐인 것은 세지 않음. 새 낱말이 든 말을 그 수만큼 더함. "${LACKING}" 꼴로 적음. 찾은 말은 웹 검색의 결과가 아니라 그 일을 부르는 다른 영어 말이므로, 따로 검색하지 않고 아는 대로 적음. check 가 받은 글에서 그 말들을 찾아 건수를 적음. 받은 글은 방법의 이름을 쓰지 않고 그 일을 풀어 쓸 수 있으므로, 비슷한 이름과 함께 무엇을 어떻게 하는지 풀어 쓴 두세 낱말의 말도 넣음(예: 코드 검토면 pull request approval, second reader, sign-off before merge)`] : []),
  ];
}

// "(<그룹>, <그룹> 공통)" 이라고 적은 항목인데 그 그룹들이 함께 든 공통 관행이 없는 것
function sharedProblems(plan, common, groups) {
  const groupsOf = new Map();
  for (const r of common) groupsOf.set(plain(r['관행'] ?? ''), [...(groupsOf.get(plain(r['관행'] ?? '')) ?? []), plain(r['그룹'] ?? '')]);
  const has = (list, name) => list.some((g) => letters(g).includes(letters(name)));
  return plan.flatMap((r, i) => {
    const said = /\(([^()]*)공통[^()]*\)/.exec(plain(r['관행'] ?? ''));
    const names = (said?.[1] ?? '').split(/[,/·&+]|\s(?:와|과|및)\s|(?<=[^\s])[와과]\s/).filter((n) => letters(n) && has(groups, n));
    if (names.length < 2 || [...groupsOf.values()].some((list) => names.every((n) => has(list, n)))) return [];
    return [`계획 적용 항목 ${i + 1}번째 줄: "${said[0]}" 인데 "공통 관행" 표에 이 그룹들이 함께 든 관행이 없음. 구절이 있는 그룹만 적음`];
  });
}

// 같은 원문 구절을 두 번 센 것: 공통 관행과 그룹 고유 관행에 함께 있는 줄과, 같은 구절을 근거로 쓴 적용 항목들
function sameQuoteProblems(tables) {
  const rows = evidenceRows(tables).filter(sourced).map((r) => ({ ...r, key: letters(plain(r.quote)) })), shared = rows.filter((r) => r.table === SHARED);
  const twice = rows.filter((r) => r.table === OWN).flatMap((r) => { const s = shared.find((x) => x.key === r.key); return s ? [`${r.table} ${r.at + 1}번째 줄: 같은 원문 구절이 "${SHARED}" 표에도 있음: "${r.first}". "${OWN}" 의 이 줄을 지우고, 이 이름을 쓴 방법과 적용 항목을 "${s.first}" 로 고침. 정말 다른 일이면 구절을 그 일을 말하는 다른 문장으로 바꿈`] : []; });
  const usedBy = new Map(), plan = tables['계획 적용 항목'].rows;
  plan.forEach((p, i) => {
    const name = plain(p['관행'] ?? ''), exact = rows.filter((r) => r.first === name);
    for (const r of exact.length ? exact : rows.filter((x) => x.first && name.includes(x.first))) usedBy.set(r.key, (usedBy.get(r.key) ?? new Set()).add(`M-${i + 1}`));
  });
  const both = [...new Set([...usedBy.values()].filter((s) => s.size > 1).map((s) => [...s].join(', ')))];
  return [...twice, ...both.map((s) => `계획 적용 항목 ${s}: 같은 원문 구절을 근거로 씀. 한 줄로 합쳐 판정과 넣을 것을 하나로 정하고 번호를 다시 매김`)];
}

// 근거 표에 없는 관행을 적용 항목으로 낸 줄과, 어느 전제 때문에 바꿨는지 없는 "조정" 줄. 바꾼 내용만 되풀이한 까닭이 있었다
function groundProblems(rows, known, premises) {
  const at = (bad) => rows.flatMap((r, i) => (bad(r) ? [i + 1] : [])).join(', ');
  const said = (r) => plain(Object.values(r).pop() ?? '');
  const loose = at((r) => !blank(r['관행']) && (NO_SOURCE.test(said(r)) || !known.some((k) => plain(r['관행']).includes(k))));
  const why = (r) => REASON.exec(said(r)) ?? [], bare = at((r) => plain(r['판정'] ?? '') === '조정' && (blank(why(r)[2]) || (premises.length && !picked(why(r)[1], premises).length)));
  return [
    loose && `계획 적용 항목 ${loose}번째 줄: 근거 표에 없는 관행. "관행" 칸에 근거 표의 이름을 글자까지 같게 적음. 자료를 못 찾은 것이면 이 줄을 빼고 한계의 "모델 지식(미확인)" 으로 옮김. 근거 표의 이름: ${known.map((k) => `"${k}"`).join(', ')}`,
    bare && `계획 적용 항목 ${bare}번째 줄: "조정" 인데 이 작업의 어느 전제 때문에 바꿨는지 없음. 칸의 끝을 "까닭(전제 <번호>): <그 전제 때문에 왜 바꿨는지>" 로 적음. 번호는 이 스크립트가 전제의 글로 바꿈. 맞는 전제가 없으면 "적용 대상 전제" 줄의 끝에 이 작업의 규모나 제약, 정해지지 않은 것을 더하고 그 번호를 씀. 지금 전제: ${itemsSaid(premises)}`,
  ].filter(Boolean);
}

export const countVerdicts = (rows) => VERDICTS.map((v) => [v, rows.filter((r) => plain(r['판정'] ?? '') === v).length]);

// 적용 항목의 번호를 차례대로 맞춘 글. 뒤에 더하라고 한 M-13, M-14 를 M-12 앞에 끼워, 번호가 틀렸다는 세 줄이 답에 남은 세션이 있었다(271r)
// 번호가 모두 있고 차례만 다르면 줄을 옮긴다. 비거나 겹쳤으면 다시 매기고, 근거 표가 아닌 곳에서 그 번호를 가리키는 말도 바꾼다. 가리키는 항목을 하나로 정할 수 없으면 null
const PLAN = '계획 적용 항목', REF = /https?:\/\/\S+|(?<![\p{L}\p{N}_-])M-(\d+)(?!\d)/gu, REF_RANGE = /M-\d+ ?(?:[~\u2013,/-]|부터|에서) ?\d|M-\d+ ?(?:[~\u2013-]|부터|에서) ?M-\d/;
export function numbered(text) {
  const given = (r) => Number(/^M-(\d+)$/.exec(plain(r['번호'] ?? ''))?.[1] ?? 0), nums = tablesIn(parse(text))[PLAN].rows.map(given), inOrder = (list) => list.every((n, i) => n === i + 1);
  if (inOrder(nums)) return text;
  const parts = text.split(/^(?=## )/m), isEvidence = (p) => Object.keys(EVIDENCE).some((n) => inSection(p, n));
  if (inOrder([...nums].sort((a, b) => a - b))) return parts.map((p) => (inSection(p, PLAN) ? sortedRows(p) : p)).join('');
  const bare = editRows(text, PLAN, () => ({ 번호: '' })).split(/^(?=## )/m).filter((p) => !isEvidence(p)).join(''), refs = [...bare.matchAll(REF)].filter((m) => m[1]).map((m) => Number(m[1]));
  if (REF_RANGE.test(bare) || refs.some((n) => nums.filter((x) => x === n).length !== 1)) return null;
  const moved = parts.map((p) => (isEvidence(p) ? p : p.replace(REF, (all, n) => (n && nums.includes(Number(n)) ? `M-${nums.indexOf(Number(n)) + 1}` : all)))).join('');
  return editRows(moved, PLAN, (_, i) => ({ 번호: `M-${i + 1}` }));
}
// 표의 줄을 번호의 차례로 옮긴 절
function sortedRows(part) {
  const lines = part.split('\n'), at = lines.flatMap((l, i) => (/^\s*\|\s*M-\d+\s*\|/.test(l) ? [i] : [])), of = (l) => Number(/M-(\d+)/.exec(l)[1]);
  const rows = at.map((i) => lines[i]).sort((a, b) => of(a) - of(b));
  at.forEach((i, k) => { lines[i] = rows[k]; });
  return lines.join('\n');
}

function planProblems(rows, text) {
  if (!rows.length) return ['계획 적용 항목: 줄이 없음'];
  const out = rows.flatMap((r, i) => [
    plain(r['번호'] ?? '') !== `M-${i + 1}` && `계획 적용 항목 ${i + 1}번째 줄: 번호가 M-${i + 1} 이 아님`,
    !VERDICTS.includes(plain(r['판정'] ?? '')) && `계획 적용 항목 ${i + 1}번째 줄: 판정이 적용, 조정, 제외 가운데 한 낱말이 아님: ${plain(r['판정'] ?? '')}`,
    (blank(r['관행']) || blank(Object.values(r).pop())) && `계획 적용 항목 ${i + 1}번째 줄: 빈 칸이 있음`,
  ].filter(Boolean));
  const real = countVerdicts(rows).map(([, n]) => n).join(' ');
  for (const m of text.matchAll(/적용\D{0,3}(\d+)[^\d\n|]{1,8}조정\D{0,3}(\d+)[^\d\n|]{1,8}제외\D{0,3}(\d+)/g)) {
    if (m.slice(1).join(' ') !== real) out.push(`판정 건수가 표와 다름: "${m[0]}"`);
  }
  return out;
}

const IDLE = /(?:검색|도구|WebSearch)(?:\([^()]*\))? ?[은는을를]? ?(?:쓰|하|실행하|사용하)지 않|^하지 않음/;
// made: 이 대화의 검색어. 기록이 없으면 null 이고, 비었으면 이 줄을 스크립트가 적는다
function limitProblems(body, groups, made) {
  const out = [], line = /^- *웹 검색: *(.*)/m.exec(body)?.[1] ?? '', idle = IDLE.test(line);
  if (made?.length && idle) out.push('한계: "웹 검색" 줄에 검색하지 않았다고 적었는데 이 대화에서 검색한 기록이 있음. 검색한 결과대로 고침');
  else if (!(made ? !made.length : idle) && !/^(?:됨|(?:일부 )?못 함[ .,:(-]+[^\s.,:(-])/.test(line)) out.push('한계: "- 웹 검색: 됨", 또는 "일부 못 함" 이나 "못 함" 뒤에 도구가 낸 오류를 적은 줄이 없음');
  if (groups.length < 3 && !/^\s*- *그룹 \d+곳뿐\(.+\)/.test(body)) out.push('한계: 그룹이 3곳이 안 되는데 첫 줄에 "그룹 <n>곳뿐(열어 본 곳: ...)" 이 없음');
  return out;
}

// 표와 받은 원문으로 거짓임을 바로 알 수 있는 한계의 줄. 35973자를 받아 대조한 그룹을 "검색 결과 단편" 이라 하고, 표에 있는 배치 백필을 "표에 없는" 것으로 적은 세션이 있었다
const BY_SCRIPT = /^\s*- *(?:검사에서 걸린|확인하지 못해 뺀|적용 판정이 없는|뺀 관행|스크립트가 지운)/;
// "Stripe 본문은 도구가 요약한 인용이라 원문 대조는 하지 못함" 이라 적었으나 스크립트가 그 원문을 받아 대조한 세션이 있었다
const UNCOMPARED = /요약(?:한|된|해 준|으로 받은) ?(?:인용|발췌|구절|문장)|원문(?:과|과의)? ?(?:글자 단위로 )?대조(?:[를는가]|까지는)? ?(?:하지 ?(?:못|않)|못 ?[하했함]|안 ?[하했함]|필요)/;
function glimpsedProblems(lines, tables, got) {
  const evidence = evidenceRows(tables);
  const groups = tables['고른 그룹'].rows.map((r) => plain(r['그룹'] ?? '')).filter(letters).map((name) => ({ name: name.split(/[\s(]/)[0], urls: [...new Set(evidence.filter((e) => e.group === name).map((e) => e.url))] })), isWhole = (g) => g.urls.length > 0 && g.urls.every(got);
  const about = (l) => { const said = groups.filter((g) => l.includes(g.name)); return said.every(isWhole) ? said.slice(0, 1) : []; }; // 이름의 첫 낱말이 같은 그룹이 둘이면 둘 다 받았을 때만
  const as = (l) => (/검색 ?결과의? ?(?:단편|조각|발췌|로만|만으로)/.test(l) ? '검색 결과로만 본 것' : UNCOMPARED.test(l) ? '원문과 대조하지 않은 것' : '');
  return lines.filter((l) => !/^\s*- *(?:열지 않은 1차 자료|웹 검색|원문과 대조하지 못함)/.test(l) && as(l)).flatMap((l) => about(l).map((g) => `한계: 근거의 원문을 모두 받은 그룹을 ${as(l)}으로 적음: "${plain(l.split(/(?<=[.;])\s+/).find(as) ?? l)}". ${g.name} 의 근거는 ${g.urls.join(' , ')} 의 받은 글과 대조했음. 이 말을 지움. 그 그룹의 다른 글을 말한 것이면 "- 열지 않은 1차 자료: <그 글의 이름>(검색 결과로만 봄)" 으로 적음`));
}
function absentProblems(lines, tables) {
  const parts = (r) => plain(r['방법'] ?? '').replace(/\([^)]*\)/g, '').split(/[과와] |, |\/| 및 /).map((p) => p.trim()).filter((p) => p.includes(' ') && letters(p).length > 3);
  const [lacking, found] = [true, false].map((no) => tables[METHODS].rows.filter((r) => NO_SOURCE.test(plain(r['찾은 관행'] ?? '')) === no && !blank(r['찾은 관행'])));
  const known = found.flatMap((r) => parts(r).filter((p) => !lacking.some((l) => letters(l['방법']).includes(letters(p)))).map((p) => [p, plain(r['찾은 관행'])]));
  return lines.flatMap((l) => l.split(/[.;]/)).filter((s) => !/사례|실패|반대/.test(s) && /표에 ?(?:[는도] )?없|(?:방법|관행|자료|근거)[을를은는이가]? (?:\S+ )?(?:못 ?찾|찾지 ?못)/.test(s)).flatMap((s) => known.filter(([p]) => letters(s).includes(letters(p))).slice(0, 1).map(([p, cell]) => `한계: 근거 표에 관행이 있는 방법을 없다고 적음: "${p}". 표의 관행: ${cell}. 이 줄에서 그 말을 지움`));
}
// 실패 사례를 검색했다고 적었으나 그런 검색이 없는 곳. 그룹을 말했으면 그 그룹의 이름이나 근거 주소, 관행의 낱말이 든 검색이 있어야 한다
function unsoughtLimits(lines, tables, made, more) {
  if (!made) return [];
  const { blocked, unread } = searchLog(made, more), done = [...made, ...blocked, ...unread.map((u) => u.query)].filter(seeks), evidence = evidenceRows(tables);
  const groups = tables['고른 그룹'].rows.map((r) => plain(r['그룹'] ?? '')).filter(letters).map((name) => ({ name: name.split(/[ (]/)[0], words: wordsIn([name, ...evidence.filter((e) => e.group === name).flatMap((e) => [e.url, e.first])].join(' ')) }));
  const about = (q, w) => wordsIn(q).some((x) => letters(x) === letters(w)) || (letters(w).length > 4 && letters(q).includes(letters(w)));
  const parts = lines.flatMap((l) => l.replace(/^\s*- /, '').split(/[.;]\s|,\s*(?![^()]*\))/));
  return parts.filter((s) => /실패|사고|장애|문제점|문제 사례|반대 (?:근거|사례)/.test(s) && /검색(?:은|을|도)? ?(?:했|하였|해 ?(?:보았|봤)|함)/.test(s)).flatMap((s) => {
    const named = groups.filter((g) => s.includes(g.name)), lacking = named.find((g) => !done.some((q) => g.words.some((w) => about(q, w))));
    if (named.length ? !lacking : done.length) return [];
    return [`한계: 실패 사례를 검색했다고 적었으나 이 대화에 그런 검색이 없음: "${short(plain(s))}". 지금 ${lacking ? `${againstQuery(lacking.name)} 를 검색해` : '그 실패를 검색해'} 결과를 적거나, 검색하지 않을 것이면 "검색하지 않음" 으로 고침`];
  });
}
function falseLimits(body, tables, { got, read, bodies }, made, hunt) {
  const lines = body.split('\n').filter((l) => /^\s*- /.test(l) && !BY_SCRIPT.test(l));
  const web = searchClaim(body, tables['공통 관행'].rows.map((r) => plain(r['반대 근거'] ?? '')), made, hunt?.blocked ?? []);
  return [...(web ? [web] : []), ...glimpsedProblems(lines, tables, got), ...absentProblems(lines, tables), ...unsoughtLimits(lines, tables, made, hunt), ...knownClaims(body, evidenceRows(tables), bodies()).map(knownSay), ...readClaims(body, read).map(readSay)];
}

// 표의 공통 관행은 둘인데 한계와 답에 "공통 관행 3개", "공통 관행 세 가지" 라고 적은 세션이 있었다. 줄이 아니라 서로 다른 이름을 센다
const COUNTS = ['', '한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉', '열'];
const NUMBER = `(\\d+|${COUNTS.slice(1).join('|')}) ?(?:개|가지|건)`;
const COMMON_COUNT = new RegExp(`공통 관행(?:[은는이가을를의])? ?[:：(]? ?(?:모두 |총 )?${NUMBER}(?!도|씩| ?(?:이상|이하|미만|그룹|관점|방법|출처))|(?<!(?:가운데|중) )(?<![\\p{L}\\p{N}])${NUMBER}(?:의)? 공통 관행`, 'gu');
const LINE_COUNT = new RegExp(`공통 관행(?:[은는이가을를의])? ?[:：(]? ?(?:모두 |총 )?(\\d+|${COUNTS.slice(1).join('|')}) ?줄(?! ?(?:이상|이하|미만))( ?(?:의|에|만|가운데|중))?`, 'gu');
const countOf = (said) => (COUNTS.indexOf(said) > 0 ? COUNTS.indexOf(said) : Number(said));
// "공통 관행 여섯 줄의 반대 근거" 라 적었으나 표에는 네 줄인 세션이 있었다(271w). 표보다 적은 수에 "의" 나 "만" 이 붙으면 그 일부를 말한 것이다
function lineProblems(parts, rows) {
  const bad = parts.flatMap((p) => [...p.matchAll(LINE_COUNT)]).filter(([, n, some]) => countOf(n) > rows.length || (countOf(n) < rows.length && !some)).map(([s]) => `"${s.trim()}"`);
  return bad.length ? [`공통 관행: 글에 적은 줄 수가 표와 다름: ${[...new Set(bad)].join(', ')}, 표에는 ${rows.length}줄. 글의 수를 표에 맞춤`] : [];
}
function countProblems(doc, rows) {
  const real = new Set(rows.map((r) => plain(r['관행'] ?? ''))).size;
  const parts = ['공통 관행', '계획 적용 항목', '한계'].map((s) => plain(doc.sections.get(s)));
  const bad = parts.flatMap((p) => [...p.matchAll(COMMON_COUNT)]).filter(([, a, b]) => countOf(a ?? b) !== real).map(([s]) => `"${s}"`), lines = lineProblems(parts, rows);
  return bad.length ? [...lines, `공통 관행: 글에 적은 수가 표와 다름: ${[...new Set(bad)].join(', ')}, 표에는 서로 다른 이름이 ${real}개. 글의 수를 표에 맞춤. 일부만 말하는 것이면 "공통 관행 ${real}개 가운데 <수>개" 로 적음`] : lines;
}

// 열어 보지도 않은 글을 "열지 못했다" 고 적은 결과가 있었다. 읽지 못했다는 말에는 연 주소와 받은 응답이 있어야 한다
function unreadProblems(body) {
  const said = body.split('\n').filter((l) => /(?:읽|열)지 ?못/.test(l) && !/^\s*- *(?:웹 검색|모델 지식|원문과 대조하지 못함|그룹 \d+곳뿐)/.test(l) && !/못한[^.]{0,20}없음/.test(l));
  const bare = said.filter((l) => !/https?:\/\/[^\s|)>(]+\s*\(\s*[^\s)]/.test(l) && !(hasUrl(l) && /\b[45]\d\d\b/.test(l.replace(/https?:\/\/\S+/g, ''))));
  return bare.map((l) => `한계: 읽거나 열지 못했다는 줄에 연 주소와 받은 응답이 없음. 이번에 열었으면 "- 읽지 못한 1차 자료: <연 주소> (<받은 응답>)", 열지 않았으면 "- 열지 않은 1차 자료: <이름이나 주소>" 로 적음: ${short(l.trim())}`);
}

// "없음" 과 항목이 함께 있는 한계의 이름들과, 그 "없음" 줄을 뺀 글. "읽지 못한 1차 자료: 없음" 바로 아래에 404 를 받은 주소를 적은 세션이 있었다
const NONE_LINE = /^\s*- *((?:읽지 못한|열지 않은) 1차 자료) *[:：] *(없음)?/;
function emptyClaims(text) {
  const said = text.split('\n').map((l) => NONE_LINE.exec(l)).filter(Boolean), items = new Set(said.filter((m) => !m[2]).map((m) => m[1]));
  return [...new Set(said.filter((m) => m[2] && items.has(m[1])).map((m) => m[1]))];
}
function withoutEmpty(text) {
  const names = emptyClaims(text);
  return names.length ? text.split('\n').filter((l) => { const m = NONE_LINE.exec(l); return !(m?.[2] && names.includes(m[1])); }).join('\n') : text;
}

// 적은 이름이 그 주소의 것인가. 이름의 영문 낱말이 모두 주소에 있고, 그 가운데 하나는 호스트 이름이 아닌 자리에 있어야 한다
function namesPage(item, url) {
  const words = (item.split('(')[0].toLowerCase().match(/[a-z0-9]{4,}/g) ?? []), { host, pathname } = partsOf(url) ?? {};
  return Boolean(host) && words.length > 1 && words.every((w) => letters(host + pathname).includes(w)) && words.some((w) => !letters(host).includes(w) && letters(pathname).includes(w));
}

// 이슈와 PR 의 주소를 { owner, repo, n } 으로. issues, pull, api 의 주소는 같은 자료다
const ticketOf = (url) => { const m = /^github\.com\/([^/]+)\/([^/]+)\/(?:issues|pulls?)\/(\d+)/i.exec(addressKey(url)); return m && { owner: m[1].toLowerCase(), repo: m[2].toLowerCase(), n: m[3] }; };
const sameTicket = (a, b) => Boolean(a && b) && a.owner === b.owner && a.repo === b.repo && a.n === b.n;
// 주소 없이 "github/gh-ost#82", "gh-ost 이슈 #82" 로 적은 것이 그 주소의 것인가. 저장소의 주인을 적었으면 그것도 같아야 한다
function namesTicket(item, url) {
  const at = ticketOf(url);
  if (!at || !new RegExp(`#${at.n}(?!\\d)`).test(item)) return false;
  const [owner, repo] = [at.owner, at.repo].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`(?<![\\w./-])(?:${owner}/)?${repo}(?![\\w-]|\\.\\w)`, 'i').test(item);
}

// "열지 않은 1차 자료" 에 든, 이번에 연 것. 받은 응답(404)을 함께 적은 것도 연 것이다. opened: () => [{ url, result }]
function openedProblems(body, opened) {
  const items = body.split('\n').filter((l) => /^\s*- *열지 않은 1차 자료/.test(l)).flatMap((l) => l.replace(/^[^:：]*[:：]/, '').split(/[;,](?![^()]*\))/)).map((s) => s.trim()).filter(Boolean);
  if (!items.length) return [];
  const same = (u) => u.replace(/#.*$|\/$/g, ''), pages = opened().filter((o) => /^https?:\/\/[^\s/]/.test(o.url));
  return items.flatMap((item) => {
    const urls = (item.match(/https?:\/\/[^\s|)>]+/g) ?? []).map(same), hit = pages.find((o) => (urls.length ? urls.some((u) => u === same(o.url) || sameTicket(ticketOf(u), ticketOf(o.url))) : namesPage(item, o.url) || namesTicket(item, o.url)));
    const code = /\b(?:4[0-2]\d|50[0-4])\b(?![쪽개행명년건자만억])/.exec(item.replace(/https?:\/\/\S+|#\d+/g, ''))?.[0];
    return hit || code ? [`한계: "열지 않은 1차 자료" 에 이번에 연 것이 있음: ${short(item)} (${hit ? `${hit.url}, ${hit.result}` : `응답 ${code}`}). 본문을 받았으면 이 줄에서 빼고, 읽지 못했으면 "- 읽지 못한 1차 자료: <연 주소> (<받은 응답>)" 으로 옮김`] : [];
  });
}

// 글에 있는 웹 주소와, 그 가운데 이 대화에서 본 적이 없는 것 [{ url, near: 비슷한 본 주소 }]. 이 기기의 주소는 뺀다. 본 것을 가릴 수 없으면 빈 배열
const ADDRESS = /https?:\/\/[^\s"'`\\<>(){}[\]|\u0080-\uffff]+/g, trimmed = (url) => url.replace(/[.,;:!*]+$/, '');
function unseenIn(text, book) {
  const whole = (m) => !(m[0].includes('?') && /[\u0080-\uffff]/.test(text[m.index + m[0].length] ?? '')); // 한글 검색어가 잘린 주소는 견줄 수 없다
  const urls = book ? [...new Set([...text.matchAll(ADDRESS)].filter(whole).map((m) => trimmed(m[0])))].filter((u) => /^https?:\/\/[^/]+\.[a-z]/i.test(u)) : [];
  return urls.filter((u) => !book.has(u)).map((url) => ({ url, near: book.near(url) }));
}
// 도메인만 바꿔 적은 주소가 "검색 결과로만 봄" 이라며 답에 나간 세션이 있었다
function unseenProblems(text, unseen) {
  return unseen(text).map(({ url, near }) => {
    const line = text.split('\n').find((l) => l.includes(url)).trim(), at = line.indexOf(url);
    return `이번 조사에서 본 적 없는 주소: ${url} (${at > 40 ? '...' : ''}${line.slice(Math.max(0, at - 40), at)}<이 주소>). ${near.length ? `본 주소 가운데 비슷한 것: ${near.join(' , ')} . 그것을 말한 것이면 글자 그대로 바꿈. ` : ''}이 주소가 맞다고 보면 지금 열어서 확인하고, 아니면 주소를 빼고 이름만 적음. 주소를 기억으로 적거나 고쳐 적지 않음`;
  });
}
// 끝내 고치지 않은 주소를 뺀 글
function withoutUnseen(text, unseen) {
  const urls = unseen(text).map((u) => u.url);
  return urls.length ? text.replace(ADDRESS, (m) => (urls.includes(trimmed(m)) ? NO_ADDRESS + m.slice(trimmed(m).length) : m)) : text;
}

const tablesIn = (doc) => Object.fromEntries(SECTIONS.map((s) => [s, tableOf(doc.sections.get(s) ?? '')]));

// { problems, overlap: 그 가운데 공통 관행이 0건인 까닭이 없다는 것, doubts: 걸린 공통 관행의 이름, table: "관점별 자료" 표, missing: 그룹마다 자료 없는 관점, dropped: 찾았으나 뺀 관점 가운데 까닭이 한계에 있는 것, bare: 없는 것, tables, groups }
// log: 이 대화에서 연 주소와 검색한 글을 내는 함수들. words: 방법마다 앞에서 적은 말까지 내는 함수. found: 찾았는데 표에 없는 줄
export function review(text, asked = [], { opened = () => [], searches = () => null, hunt, words = (_, own) => own, unseen = () => [], closed = () => false, cited = () => ({}), authors = () => [], titleOf = () => '', got = () => false, read = () => false, bodies = () => [] } = {}, found = []) {
  const doc = parse(text);
  const tables = tablesIn(doc);
  const groups = tables['고른 그룹'].rows.map((r) => plain(r['그룹'] ?? ''));
  const names = Object.keys(EVIDENCE);
  const known = knownNames(tables), made = searches();
  // 줄을 빼서 생긴 "줄이 없는 그룹" 은 고칠 것이 아니다
  const cut = (doc.sections.get('한계') ?? '').split('\n').filter((l) => l.startsWith(OUT) || /^\s*- *뺀 관행/.test(l)).join('\n');
  const seen = new Set(names.flatMap((n) => tables[n].rows.flatMap((r) => viewsOf(n, r).map((v) => `${plain(r['그룹'] ?? '')}|${v}`))));
  const common = commonProblems(tables['공통 관행'].rows);
  const told = [...(doc.sections.get('공통 관행') ?? '').matchAll(/^- *겹치는 관행 없음 *: *(.+)$/gm)].map((m) => plain(m[1])), unmoved = (doc.sections.get('공통 관행') ?? '').split('\n').filter((l) => [UNMOVED, NAMESAKE].some((s) => l.startsWith(`- ${s}`))), overlap = overlapProblem([...told, ...unmoved, ...looseGaps(doc.sections.get('공통 관행') ?? '')], tables);
  const problems = [
    !doc.title && '첫 줄이 "# 전문가 작업 방식: <분야>" 가 아님',
    !doc.premise && '"- 적용 대상 전제:" 줄이 없음',
    leakProblem(text),
    ...doc.twice.map((s) => `절이 둘임(분야가 여럿이어도 표 하나로 합침): ${s}`),
    ...SECTIONS.filter((s) => !doc.sections.has(s)).map((s) => `절이 없음: ${s}`),
    ...SECTIONS.flatMap((s) => tables[s].bad.map((n) => `${s} ${n}번째 줄: 칸 수가 머리와 다름(구절 안의 | 는 \\| 로 씀)`)),
    ...SECTIONS.filter((s) => s !== '한계').flatMap((s) => strayLines(doc.sections.get(s) ?? '').map((l) => `${s}: 표 안에 "|" 로 시작하지 않는 줄이 있음. 깨진 행이면 온전한 행으로 고치거나 지움: ${short(l)}`)),
    ...tables['고른 그룹'].rows.filter((r) => blank(r['선정 근거']) || !hasUrl(r['출처 URL'])).map((r) => `고른 그룹: 선정 근거나 출처 URL 이 없음: ${plain(r['그룹'] ?? '')}`),
    ...groups.filter((g) => !VIEWS.some((v) => seen.has(`${g}|${v}`)) && !cut.includes(g)).map((g) => `고른 그룹인데 아래 표에 줄이 없음: ${g}`),
    ...names.flatMap((n) => tableProblems(n, tables[n].rows, groups)),
    ...common.lines,
    overlap,
    ...countProblems(doc, tables['공통 관행'].rows),
    ...staleProblems(told, tables['공통 관행'].rows),
    ...reusedSearches(tables['공통 관행'].rows, made),
    ...searchProblems(tables['공통 관행'].rows, made, hunt),
    ...counterDoubts(tables['공통 관행'].rows, { closed, cited }),
    ...authorProblems(tables['고른 그룹'].rows, evidenceRows(tables), authors), ...noteProblems(doc, authors, titleOf),
    ...sameQuoteProblems(tables),
    ...(doc.sections.has(METHODS) ? methodProblems(tables[METHODS].rows, known, asked, words) : []),
    ...deniedProblems(doc),
    ...sharedProblems(tables['계획 적용 항목'].rows, tables['공통 관행'].rows, groups),
    ...planProblems(tables['계획 적용 항목'].rows, text),
    ...groundProblems(tables['계획 적용 항목'].rows, known, premisesOf(doc.premise)),
    ...limitProblems(doc.sections.get('한계') ?? '', groups, hunt?.blocked.length && !made.length ? null : made),
    ...numberProblems(doc.sections.get('한계') ?? '', premisesOf(doc.premise)),
    ...falseLimits(doc.sections.get('한계') ?? '', tables, { got, read, bodies }, made, hunt),
    ...unreadProblems(doc.sections.get('한계') ?? ''),
    ...emptyClaims(doc.sections.get('한계') ?? '').map((n) => `한계: "${n}" 에 "없음" 과 항목이 함께 있음. 항목이 맞으면 "없음" 줄을 지움`),
    ...openedProblems(doc.sections.get('한계') ?? '', opened),
    ...unseenProblems(text, unseen),
  ].filter(Boolean);
  const out = (g, v) => found.filter((r) => r.group === g && r.views.includes(v));
  const state = (g, v) => (seen.has(`${g}|${v}`) ? '있음' : out(g, v).length ? FOUND : NONE);
  const reasons = (doc.sections.get('한계') ?? '').split('\n').filter((l) => l.startsWith(OUT) || l.startsWith(LEFT) || /^\s*- *뺀 관행/.test(l)).map(letters);
  const why = (g, v) => out(g, v).every((r) => reasons.some((l) => l.includes(letters(r.first)) && l.includes(letters(g))));
  const viewsIn = (said, only = () => true) => groups.map((g) => [g, VIEWS.filter((v) => state(g, v) === said && only(g, v))]).filter(([, v]) => v.length);
  const table = [`| 그룹 | ${VIEWS.join(' | ')} |`, `|${'---|'.repeat(VIEWS.length + 1)}`, ...groups.map((g) => `| ${g} | ${VIEWS.map((v) => state(g, v)).join(' | ')} |`)];
  return { doc, tables, problems, overlap, doubts: common.names, table, missing: viewsIn(NONE), dropped: viewsIn(FOUND, why), bare: viewsIn(FOUND, (g, v) => !why(g, v)) };
}

// "관점별 자료" 절의 본문을 table 로 바꾼 글. 절이 없으면 "고른 그룹" 다음에 넣는다. 다른 글과 줄 끝은 그대로 둔다.
export function fill(text, table) {
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const body = `## 관점별 자료${nl}${table.join(nl)}${nl}${nl}`;
  const parts = text.split(/^(?=## )/m);
  const at = parts.findIndex((p) => /^## 관점별 자료\s/.test(p));
  if (at >= 0) parts[at] = body;
  else {
    const after = parts.findIndex((p) => /^## 고른 그룹\s/.test(p));
    if (after < 0) return text;
    parts.splice(after + 1, 0, body);
  }
  return parts.join('');
}

// ---------- 고치지 못하고 남은 것 ----------

// 까닭만. 고치는 방법은 답을 읽는 사람의 일이 아니다
const why = (problem) => problem.split(/(?<!\.)\. |\n/)[0];
const withoutLeft = (text) => noteLimits(text, LEFT, []).split(UNSURE).join('');

// 남은 것을 한계에 줄로 적고, 그 관행을 쓴 적용 항목에 표시한 글
function withLeft(text, left) {
  const names = left.map((l) => l.name).filter(Boolean);
  let at = -1;
  const marked = names.length ? text.split(/^(?=## )/m).map((part) => (/^## 계획 적용 항목\s/.test(part) ? part.split('\n').map((line) => {
    const cells = line.split(/(?<!\\)\|/);
    if (at < 0) at = cells.findIndex((c) => plain(c) === '관행');
    else if (names.some((n) => plain(cells[at]).includes(n))) cells[at] = ` ${cells[at].trim()}${UNSURE} `;
    return cells.join('|');
  }).join('\n') : part)).join('') : text;
  return noteLimits(marked, LEFT, [...new Set(left.map((l) => l.line).filter(Boolean))]);
}

// ---------- 끝내 풀리지 않은 줄 ----------

const inSection = (part, name) => part.startsWith('## ') && plain(part.split('\n')[0].slice(3)) === name;
// name 절의 표를 줄마다 바꾼 글. change(줄, 번호) 가 null 이면 빼고, 칸들을 주면 그 칸만 바꾸고, undefined 면 그대로 둔다
function editRows(text, name, change) {
  return text.split(/^(?=## )/m).map((part) => {
    if (!inSection(part, name)) return part;
    let head = null, i = -1;
    return part.split('\n').flatMap((line) => {
      if (!/^\s*\|/.test(line) || /^[\s|:-]+$/.test(line)) return [line];
      const cells = cellsOf(line);
      if (!head) { head = cells.map(plain); return [line]; }
      i += 1;
      const row = Object.fromEntries(head.map((h, k) => [h, cells[k] ?? ''])), to = change(row, i);
      if (!to) return to === null ? [] : [line];
      return [`| ${head.map((h) => ({ ...row, ...to }[h])).join(' | ')} |${line.endsWith('\r') ? '\r' : ''}`];
    }).join('\n');
  }).join('');
}

const OWN = '그룹 고유 관행', SHARED = '공통 관행', FAILS = '흔한 실패와 대응';
const colsOf = (table) => [...EVIDENCE[table].cells, '출처 URL', '원문 구절', ...(table === SHARED ? ['반대 근거'] : [])];
const lineOf = (head, row) => `| ${head.map((h) => row[h] ?? '').join(' | ')} |`;

// table 절의 표 끝에 줄들을 더한 글. 절이 없으면 null
function addRows(text, table, rows) {
  const nl = text.includes('\r\n') ? '\r\n' : '\n', parts = text.split(/^(?=## )/m), at = parts.findIndex((p) => inSection(p, table));
  if (at < 0) return null;
  const lines = parts[at].split(nl), end = lines.reduce((n, l, i) => (/^\s*\|/.test(l) ? i : n), 0), cols = colsOf(table);
  const head = end ? cellsOf(lines.find((l) => /^\s*\|/.test(l))).map(plain) : cols;
  lines.splice(end + 1, 0, ...(end ? [] : [lineOf(cols, Object.fromEntries(cols.map((c) => [c, c]))), `|${'---|'.repeat(cols.length)}`]), ...rows.map((r) => lineOf(head, r)));
  parts[at] = lines.join(nl);
  return parts.join('');
}

// 짝을 잃고 한 그룹만 남은 공통 관행의 줄을 "그룹 고유 관행" 으로 옮긴 글. 뜻은 이미 가린 줄이다
function moveAlone(text, names) {
  const moved = [];
  const kept = editRows(text, SHARED, (row) => { if (!names.includes(plain(row['관행']))) return undefined; moved.push(row); return null; });
  return moved.length ? addRows(kept, OWN, moved) ?? text : text;
}

const limitsIn = (text) => parse(text).sections.get('한계') ?? '';
// 사라진 줄이 돌아갈 표. 공통 관행은 같은 이름의 줄이 남아 있을 때만 그 표로 가고, 아니면 그룹 고유 관행이다
const homeOf = (row, tables) => (row.table === SHARED && !tables[SHARED].rows.some((r) => plain(r['관행']) === row.first) ? OWN : row.table);

// 사라진 줄을 되돌린 글. 뜻을 끝까지 가리지 못한 줄과, 고른 그룹에 없는 그룹의 줄은 되돌리지 못한다. { text, back: 되돌린 줄 }
function bringBack(text, gone) {
  const tables = tablesIn(parse(text)), groups = tables['고른 그룹'].rows.map((r) => plain(r['그룹'])), back = [];
  let now = text;
  for (const row of gone.filter((r) => r.cells && groups.includes(r.group))) {
    const added = addRows(now, homeOf(row, tables), [row.raw]);
    if (added) { now = added; back.push(row); }
  }
  return { text: now, back };
}

// 방법과 적용 항목에 적은 관행의 이름을 되돌린 이름으로 바꾼 글. 앞의 이름이 표에 남아 있으면 그대로 둔다
function renamed(text, pairs) {
  const known = knownNames(tablesIn(parse(text))), gone = pairs.filter(([was]) => was && !known.includes(was));
  const change = (column) => (r) => { const hit = gone.find(([was]) => plain(r[column]).includes(was)); return hit ? { [column]: plain(r[column]).replace(hit[0], () => hit[1]) } : undefined; };
  return editRows(editRows(text, METHODS, change('찾은 관행')), '계획 적용 항목', change('관행'));
}

// 한 줄이 풀리지 않아 뜻을 가린 줄까지 모두 버린 세션이 있었다. 풀리지 않은 줄만 빼고, 그 관행을 쓰던 칸을 맞추고, 뺀 것을 한계에 적은 글
// 그 구절을 앞에서 다른 이름으로 가렸으면 빼지 않고 그때의 줄로 되돌린다. { text, back: 되돌린 줄 }
function without(text, out, goneFrom) {
  const gone = (name) => out.filter((o) => o.row.table === name).map((o) => o.row.at), names = [...new Set(out.map((o) => o.row.first).filter(Boolean))];
  const bare = Object.keys(EVIDENCE).reduce((t, n) => editRows(t, n, (_, i) => (gone(n).includes(i) ? null : undefined)), text);
  const { text: whole, back } = bringBack(bare, goneFrom(bare)), same = (o) => back.find((b) => sameEvidence(b, o.row));
  let cut = renamed(whole, out.filter(same).map((o) => [o.row.first, same(o).first]));
  const groups = (n) => new Set(tablesIn(parse(cut))[SHARED].rows.filter((r) => plain(r['관행']) === n).map((r) => plain(r['그룹']))).size;
  cut = moveAlone(cut, names.filter((n) => groups(n) === 1));
  const known = knownNames(tablesIn(parse(cut)));
  const lost = (cell) => names.some((n) => plain(cell).includes(n)) && !known.some((k) => plain(cell).includes(k));
  cut = editRows(cut, METHODS, (r) => (lost(r['찾은 관행']) ? { '찾은 관행': TAKEN_OUT } : undefined));
  cut = editRows(cut, PLAN, (r) => (lost(r['관행']) ? null : undefined));
  cut = numbered(cut) ?? editRows(cut, PLAN, (_, i) => ({ 번호: `M-${i + 1}` }));
  const before = cut.split(/\r?\n/).filter((l) => l.startsWith(OUT)).map((l) => l.slice(OUT.length));
  return { text: noteLimits(cut, OUT, [...new Set([...before, ...outLines(out.filter((o) => !same(o)))])]), back };
}

// ---------- 답 ----------

const byGroup = (views) => views.map(([g, v]) => `${g}(${v.join(', ')})`).join(', ');
function answer(file, { doc, tables, missing, dropped, bare }) {
  const unfound = tables[METHODS].rows.filter((r) => NOT_FOUND.test(plain(r['찾은 관행'])));
  const groups = tables['고른 그룹'].rows.map((r) => `${plain(r['그룹'])} ${/https?:\/\/[^\s|)>]+/.exec(r['출처 URL'])?.[0] ?? '(주소 없음)'}`);
  const plan = tables['계획 적용 항목'];
  const [head = '', ...rows] = plan.lines, unsure = rows.filter((r) => r.includes(UNSURE)).length;
  return [
    `전문가 작업 방식: ${doc.title}. 전체는 ${file}`,
    `- 적용 대상 전제: ${doc.premise}`,
    `- 고른 그룹: ${groups.join(', ')}`,
    `- 판정: ${countVerdicts(plan.rows).map(([v, n]) => `${v} ${n}`).join(', ')}${unsure ? `. 이 가운데 ${unsure}줄은 근거를 확인하지 못함(한계에 적음)` : ''}`,
    ...(missing.length ? [`- 표에 옮긴 구절이 없는 관점(그 글에 없다는 뜻이 아님): ${byGroup(missing)}`] : []),
    ...(dropped.length ? [`- ${FOUND}(까닭은 한계): ${byGroup(dropped)}`] : []),
    ...(bare.length ? [`- ${FOUND}(까닭을 적지 않음): ${byGroup(bare)}`] : []),
    ...(unfound.length ? [`- 자료 못 찾은 방법: ${unfound.map((r) => `${plain(r['방법'])}${plain(r['찾은 관행']).replace(/^자료 못 찾음\s*/, '')}`).join(', ')}`] : []),
    '', '## 계획 적용 항목', ...(head ? [head, `|${'---|'.repeat(cellsOf(head).length)}`, ...rows] : ['표가 없음']),
    '', '## 한계', doc.sections.get('한계').trim(),
  ].join('\n');
}

// 기계가 보지 못하는 것(구절이 그 관행을 말하는가)을 한 번 견주게, 관행과 구절을 나란히
function pairs(tables) {
  return Object.keys(EVIDENCE).flatMap((n) => tables[n].rows.map((r) => `- ${plain(r[EVIDENCE[n].cells[0]])} <- ${plain(r['그룹'])}: ${r['원문 구절']}`));
}

const readStart = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, START), 'utf8')); } catch { return null; } };
const note = (dir, more) => { const own = readStart(dir); if (own) fs.writeFileSync(path.join(dir, START), JSON.stringify({ ...own, ...more })); };
const nextIn = (dir) => readStart(dir)?.next ?? '';

// new 가 만든 이름의 폴더들. 임시 폴더를 읽지 못하면 없는 것으로 본다
function ownDirs() {
  try { return fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith(PREFIX)).map((n) => path.join(os.tmpdir(), n)); } catch { return []; }
}

// 같은 결과 파일로 검사한 다른 new 폴더들. 고칠 것이 나온 뒤 new 를 다시 불러 목록을 결과에 맞춘 세션이 있었다
function earlierDirs(file, dir) {
  return ownDirs().filter((d) => {
    const start = real(d) === real(dir) ? null : readStart(d);
    return start?.file === file && Date.now() - start.at < KEEP_MS;
  });
}

const nameIn = (dir) => (readStart(dir)?.auto ? undefined : path.basename(dir)); // 세션 기록에서 조사가 시작된 자리를 찾을 이름. check 가 만든 폴더는 조사 뒤에 생겼으므로 기록을 처음부터 본다

const writtenAt = (dir) => { try { return fs.statSync(path.join(dir, START)).mtimeMs; } catch { return 0; } }; // 그 사이 지워졌으면 0
// check 가 쓸 임시 폴더. 받은 것이 new 가 만든 폴더가 아니면(빠뜨렸거나 이미 지워짐) 이 결과 파일로 검사했거나 --out 으로 받은 폴더 가운데 가장 새것. 없으면 받은 그대로
// 폴더가 없으면 돌려보낸 횟수를 적을 곳이 없어 같은 글을 끝없이 낸다
function folderFor(file, dir) {
  if (dir && readStart(dir)) return dir;
  if (readStart(path.dirname(file))) return undefined;
  const mine = ownDirs().map((d) => ({ d, own: readStart(d) })).filter(({ own }) => own && [own.file, own.out].some((f) => f && real(f) === real(file)));
  const [last] = mine.map(({ d }) => ({ d, at: writtenAt(d) })).filter(({ at }) => Date.now() - at < KEEP_MS).sort((a, b) => b.at - a.at);
  return last ? last.d : dir;
}

// new 가 하는 일. 폴더를 만들고 시작할 때의 사정을 적는다
function makeFolder(more) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), PREFIX));
  fs.writeFileSync(path.join(dir, START), JSON.stringify({ cwd: process.cwd(), names: shown(process.cwd()), ...more }));
  return dir;
}
const nextOf = (by) => (by && by !== 'user' ? `${by} 의 다음 단계를 이어 감` : '');

// 이 결과 파일의 폴더가 없는데 고칠 것이 있으면, 결과의 방법으로 만들어 이어 간다. 만들 수 없으면 null
function folderFrom({ file, result }) {
  try { return makeFolder({ methods: result.tables[METHODS].rows.map((r) => plain(r['방법'])).filter(Boolean), next: nextOf(lfmCaller(process.env)), out: path.resolve(file), auto: true }); } catch { return null; }
}

// 이 결과 파일로 검사했다고 폴더에 적고, 앞의 목록까지 합친 방법을 냄
function askedMethods(file, dir, earlier) {
  const own = readStart(dir);
  note(dir, { file, at: own?.at ?? Date.now(), next: own?.next || earlier.map(nextIn).find(Boolean) });
  return [...new Set([...earlier.flatMap((d) => readStart(d).methods ?? []), ...(own?.methods ?? [])])];
}

const evidenceRows = (tables) => Object.keys(EVIDENCE).flatMap((n) => tables[n].rows.map((r, at) => ({
  table: n, at, name: EVIDENCE[n].cells.slice(0, n === '흔한 실패와 대응' ? 2 : 1).map((c) => plain(r[c])).join(' / '), first: plain(r[EVIDENCE[n].cells[0]]), group: plain(r['그룹']), url: r['출처 URL'] ?? '', quote: r['원문 구절'] ?? '', views: viewsOf(n, r), raw: r,
})));
const sourced = (r) => hasUrl(r.url) && !blank(r.quote);
const command = (name, dir) => `node "${path.resolve(process.argv[1])}" ${name} "${dir}"`;

// 할 일은 글 뒤, 출력의 맨 끝에 둔다. 앞에만 있을 때 글을 새로 써서 보낸 세션이 있었다
const SEND = '"[보낼 글]" 과 "[보낼 글 끝]" 사이를 글자 그대로 답으로 보냄. 사용자는 도구의 출력을 보지 못함. 빼거나 바꾸거나 요약하는 줄이 없고, 앞뒤에 보고, 메모, 실행 과정 이야기를 붙이지 않음. 다른 스킬이 불렀으면 이 글로 턴을 끝내지 않고 그 스킬의 다음 단계를 이어 감';
const sendAfter = (file, dir) => `[지금 할 일] ${dir && (readStart(dir) || isEmptied(dir)) ? `${command('clean', dir)} "${file}" 을 실행한 뒤 ` : ''}${SEND}. 결과 파일을 더 고치면 이 글은 옛 글이므로 먼저 check 를 다시 돌림`;

// 다른 스킬이 부른 lfm 이 검사에 걸리자 그 사정을 답으로 보내고 턴을 끝낸 세션이 있었다. 그래서 할 일을 언제나 마지막 줄에 둔다
function lastLine(name, passed, next, dir) {
  const end = command('clean', dir);
  const first = { clean: '', fetch: `읽은 것으로 lfm 의 절차를 이어 감. 끝나면 ${end} 을 실행한 뒤 ` }[name]
    ?? (passed ? `${end} 을 실행한 뒤 ` : `위의 [다음 할 일]. 돌려보낸 것은 실패가 아니라 남은 차례임. 몇 번 안에 끝나고, 못 고친 줄만 빼고 한계에 적은 글이 나오므로 그만두지 않음. 그 글이 나온 뒤에 할 일: `);
  return nextLine(`${first}${next}`);
}

// brief: 그만두려는 clean 이 다시 보일 글. idle: 그 뒤로 check 없이 부른 clean 의 수
function heldBack(dir, why, again, text, brief = text) {
  note(dir, { why, again, brief, idle: 0 });
  console.log(text);
  return 1;
}

// ---------- 지난 검사의 글 ----------

// 답이 잘려 Stop 훅이 같은 check 를 다시 청했을 때, clean 이 이미 폴더를 지운 세션이 있었다(269w). 받은 글이 없는 채로 다시 검사해, 모두 대조한 주소를 "원문과 대조하지 못함" 이라고 결과 파일과 답에 적었다.
// 그래서 검사를 지난 글을 임시 폴더 밖에 적어 두고, 결과 파일이 그대로면 다시 검사하지 않고 그 글을 낸다. 하루 지난 것은 다음 new 가 지운다
const PASSED = 'lfm-passed-', digest = (s) => crypto.createHash('sha256').update(s).digest('hex');
const realest = (p) => { try { return fs.realpathSync(p); } catch { return path.dirname(p) === p ? p : path.join(realest(path.dirname(p)), path.basename(p)); } }; // 폴더와 함께 지워진 파일도 앞의 이름을 냄
const passFile = (file) => path.join(os.tmpdir(), `${PASSED}${digest(realest(path.resolve(file))).slice(0, 16)}.json`);
function keepPass(file, body, next) {
  const at = passFile(file);
  try { fs.unlinkSync(at); } catch { /* 처음임 */ }
  try { fs.writeFileSync(at, JSON.stringify({ mark: digest(fs.readFileSync(file)), body, next }), { flag: 'wx', mode: 0o600 }); } catch { /* 적지 못하면 다시 부른 check 가 새로 대조함 */ }
}
// { mark, body, next }. 없거나 남이 만든 것이면 null
function passOf(file) {
  try {
    const at = passFile(file);
    return process.getuid && fs.lstatSync(at).uid !== process.getuid() ? null : JSON.parse(fs.readFileSync(at, 'utf8'));
  } catch { return null; }
}
function dropPasses() {
  try {
    for (const n of fs.readdirSync(os.tmpdir()).filter((x) => x.startsWith(PASSED))) {
      const at = path.join(os.tmpdir(), n);
      try { if (Date.now() - fs.lstatSync(at).mtimeMs > KEEP_MS) fs.unlinkSync(at); } catch { /* 남의 것 */ }
    }
  } catch { /* 임시 폴더를 읽지 못함 */ }
}
const nextLine = (next) => `이 글로 답하거나 턴을 끝내지 않음. 지금 할 일: ${next}`;
// 결과 파일이 검사를 지난 그대로이거나 폴더와 함께 지워졌으면 그때의 글을 다시 낸다. 고쳤으면 false
function sayAgain(file, dir, full) {
  const kept = passOf(file), raw = fs.existsSync(file) ? fs.readFileSync(file) : null;
  if (!kept || (raw && digest(raw) !== kept.mark)) return false;
  const body = full && raw ? raw.toString('utf8').replace(/^\uFEFF/, '').trim() : kept.body;
  console.log(['임시 폴더는 이미 지웠고 결과 파일은 검사를 지난 그대로임. 다시 대조하지 않고 그때의 글을 냄', '',
    ...(kept.next ? ['[넘길 글]', body, '[넘길 글 끝]', nextLine(kept.next)] : ['[보낼 글]', body, '[보낼 글 끝]', sendAfter(file, dir)])].join('\n'));
  return true;
}

// 검사를 지난 글. 부른 스킬이 있으면 답이 아니라 그 스킬의 재료다
function handOver(file, dir, body) {
  note(dir, { sent: true });
  return nextIn(dir) ? ['[넘길 글]', body, '[넘길 글 끝]'] : ['[보낼 글]', body, '[보낼 글 끝]', sendAfter(file, dir)];
}

// 결과 파일을 읽고 꼴을 본 것
function examine(file, dir, full) {
  const raw = fs.readFileSync(file, 'utf8'), own = withoutLeft(raw), text = numbered(own) ?? own, where = dir ?? path.dirname(file), earlier = earlierDirs(real(file), where);
  const asked = askedMethods(real(file), where, earlier), home = [where].find(readStart), dirs = home ? [home, ...earlier] : [];
  const again = `${command('check', file)}${dir ? ` "${dir}"` : ''}${full ? ' --full' : ''}`;
  const hunt = searchesIn(process.env) ?? undefined, made = hunt?.words ?? null, book = seenAddresses(process.env, path.basename(file), bodiesIn(dirs)), unseen = (t) => unseenIn(t, book).filter((u) => !dirs.some((d) => received(d, u.url)));
  const pages = openedPages(process.env, home && nameIn(home)), opened = [...(home ? fetched(home) : []), ...(pages ?? [])], keys = new Set(opened.map((o) => addressKey(o.url)));
  const closed = (u) => Boolean(book && pages) && !keys.has(addressKey(u)) && !dirs.some((d) => received(d, u)); // 연 것을 가릴 기록이 없으면 막지 않는다
  const whole = (u) => dirs.some((d) => hasBody(d, u)); // 가져오기 도구로만 읽은 쪽은 원문이 없어 read 에만 든다
  const log = { words: (method, own) => allWords(dirs, method, own), searches: () => made, hunt, unseen, opened: () => opened, closed, cited: (c) => citedIn(home, c), authors: (u) => authorsOf(dirs, u), titleOf: (u) => pageOf(dirs, u, []).title ?? '', got: (cell) => (cell.match(/https?:\/\/[^\s|)>]+/g) ?? ['']).every(whole), read: (u) => whole(u) || (pages ?? []).some((p) => p.ok && p.url === u), bodies: () => bodiesIn(dirs) };
  const found = (t) => takenOut(dirs, evidenceRows(tablesIn(parse(t)))).filter((r) => !r.url || !isBarred(dirs, r));
  const judge = (t) => review(t, asked, log, found(t)), result = judge(text), rows = evidenceRows(result.tables), foreign = foreignIn(dirs, result.tables), ours = rows.filter((r) => sourced(r) && !foreign.some((f) => sameRow(f.row, r)));
  const goneFrom = (t) => vanished(dirs, evidenceRows(tablesIn(parse(t))), limitsIn(t)).filter((r) => !isBarred(dirs, r));
  const groups = result.tables['고른 그룹'].rows.map((r) => ({ group: plain(r['그룹']), url: r['출처 URL'] ?? '' }));
  const linked = result.tables[METHODS].rows.map((r) => ({ method: plain(r['방법']), cell: plain(r['찾은 관행']) })).filter((m) => !NO_SOURCE.test(m.cell));
  const cited = result.tables[SHARED].rows.filter((r) => !counterDoubt(r['반대 근거'], log)).map((r) => citedBy(r['반대 근거'])).filter(Boolean), fetch = command('fetch', home);
  const unread = (t) => noteUnread(t, [...dirs.flatMap(fetched), ...(pages ?? []).filter((p) => p.ok).map((p) => ({ url: p.url, result: '본문을 받음' }))]);
  return { file, full, raw, text, home, dirs, again, counts: [made?.length, pages?.length], judge, log, found, unseen, unread, made, hunt, unsearched: made?.length === 0 && !hunt.blocked.length, result, rows, foreign, goneFrom, lost: () => lostNow(dirs, ours, fetch), quotes: (last, closing) => reviewQuotes(dirs, ours, { fetch, again, last, closing, groups, twoIn, title: result.doc.title, lacking: lackingIn(result.tables[METHODS].rows), linked, cited, noted: notedIn(result.doc).map((n) => n.url) }) };
}

// 고른 그룹이 낸 글로 확인되지 않은 줄과 "고른 그룹" 표의 주소 [{ row, url, owner }]. all: 아직 받아 보지 않은 쪽도 봄
const PICKED = '고른 그룹', firstUrl = (cell) => /https?:\/\/[^\s|)>]+/.exec(cell ?? '')?.[0];
function foreignIn(dirs, tables, all = false) {
  const picks = tables[PICKED].rows.map((r, at) => ({ table: PICKED, at, group: plain(r['그룹']), url: firstUrl(r['출처 URL']) })).filter((g) => g.url);
  const rows = [...evidenceRows(tables).filter(sourced).map((r) => ({ ...r, urls: sourcesOf(dirs, r) })), ...picks.map((g) => ({ ...g, urls: [g.url] }))], pages = new Map();
  const page = (url) => { if (!pages.has(url)) pages.set(url, pageOf(dirs, url, rows.filter((r) => r.quote && r.urls.includes(url)).map((r) => r.quote))); return pages.get(url); };
  const found = foreignRows(rows, picks, page, barredIn(dirs)).filter((f) => all || looked(dirs, f.url));
  noteForeign(dirs, found, picks.map((g) => g.group));
  return found;
}
const sameRow = (a, b) => a.table === b.table && a.at === b.at;
// 남의 글이라 고치거나 빼라고 한 줄인가. 그런 줄이 사라진 것은 되돌리지 않는다
const isBarred = (dirs, row) => barredIn(dirs).some((b) => b.group === row.group && sourcesOf(dirs, row).some((u) => ownerOf(u)?.key === b.key));

// 두 이름이 같은 관행을 말하는가. 낱말의 앞 두 글자가 짧은 쪽의 반 넘게 겹치면 같다고 본다
function alike(a, b) {
  const [one, two] = [a, b].map((s) => new Set((s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => w.slice(0, 2)))), both = [...one].filter((w) => two.has(w)).length;
  return both > 1 && both * 2 >= Math.min(one.size, two.size);
}
// "공통 관행" 과 "그룹 고유 관행" 표에 있는데 적용 항목에 줄이 없는 관행 [{ first, group, own }]. out: 표에서 곧 빠질 줄들
// 이름이 조금 다른 줄, 같은 구절의 관행과 합친 줄, 칸에 그 이름을 적은 줄이 있으면 있는 것으로 본다. 다른 관행의 이름을 그대로 적은 줄은 그 관행의 것이다
export function unplanned(tables, out = []) {
  const same = (a, b) => a.first === b.first && a.group === b.group && a.quote === b.quote, rows = evidenceRows(tables).filter((r) => r.first && !out.some((o) => same(o, r)));
  const names = new Set(rows.map((r) => letters(r.first))), plan = tables['계획 적용 항목'].rows.map((r) => ({ name: plain(r['관행'] ?? ''), all: letters(plain(Object.values(r).join(' '))) })).filter((p) => letters(p.name));
  const has = (name) => plan.some((p) => p.all.includes(letters(name)) || (!names.has(letters(p.name)) && (letters(name).includes(letters(p.name)) || alike(name, p.name))));
  const merged = (r) => rows.some((x) => letters(plain(x.quote)) && letters(plain(x.quote)) === letters(plain(r.quote)) && has(x.first));
  const left = new Map();
  for (const r of rows.filter((x) => [SHARED, OWN].includes(x.table))) left.set(r.first, [...(left.get(r.first) ?? []), r]);
  return [...left].filter(([first, list]) => !has(first) && !list.some(merged)).map(([first, list]) => ({ first, group: [...new Set(list.map((r) => r.group.replace(/[()]/g, ' ').trim()))].join(', '), own: list.every((r) => r.table === OWN) }));
}

// 적용 항목에 없는 관행을 한계에 적은 글. 앞서 적은 것도 항목이 생겼거나 근거 표에서 빠졌으면 지운다
function noteUnjudged(text, back) {
  const tables = tablesIn(parse(text)), known = knownNames(tables), plan = tables['계획 적용 항목'].rows.map((r) => plain(Object.values(r).join(' '))), before = text.split(/\r?\n/).filter((l) => l.startsWith(UNJUDGED)).map((l) => l.slice(UNJUDGED.length));
  const nameOf = (l) => l.replace(/ \([^()]*\)$/, ''), all = [...new Set([...before, ...back.filter((r) => !before.some((l) => nameOf(l) === r.first)).map((r) => `${r.first} (${r.group})`)])];
  return noteLimits(text, UNJUDGED, all.filter((l) => known.includes(nameOf(l)) && !plan.some((p) => p.includes(nameOf(l)))));
}

// 끝내 검색하지 않은 조사의 글. 하지 않은 것을 "못 함" 이나 지어낸 까닭으로 적은 결과가 되풀이되어 스크립트가 적는다
function saidUnsearched(text, { unread }) {
  const line = unread.length ? `- 웹 검색: ${NOT_SOUGHT.unread.replace('찾지', '하지')}` : UNSEARCHED;
  const cells = editRows(text, SHARED, (r) => (/^찾지 (?:못함|않음)/.test(plain(r['반대 근거'])) && plain(r['반대 근거']) !== NOT_SOUGHT.unread ? { '반대 근거': UNSOUGHT } : undefined));
  return /^- *웹 검색:/m.test(cells) ? cells.replace(/^- *웹 검색:.*?(?=\r?$)/m, () => line) : noteLimits(cells, line, ['']);
}
// 끝내 고치지 않은 "찾지 못함" 가운데 결과를 본 반대 근거 검색이 없는 칸을 사실대로 적은 글
const saidNotSought = (text, made, hunt) => editRows(text, SHARED, (r) => { const claim = claimIn(r['반대 근거']), state = claim && letters(claim) && claimState(claim, searchLog(made, hunt)); return state ? { '반대 근거': NOT_SOUGHT[state] } : undefined; });

// 끝내 남은 "찾지 않음(시간 제한)" 을 사실대로 적은 글. 이 조사에는 시간 제한이 없다
const saidNoHurry = (text) => editRows(text, SHARED, (r) => { const cell = plain(r['반대 근거']); return /^찾지 않음/.test(cell) && HURRY.test(cell) && !isBroken(cell) ? { '반대 근거': NOT_SOUGHT.idle } : undefined; });

// 끝내 확인하지 못한 반대 근거를 그렇다고 적은 글
const saidUnchecked = (text, log) => editRows(text, SHARED, (r) => { const doubt = counterDoubt(r['반대 근거'], log); return doubt && citedBy(r['반대 근거']) ? { '반대 근거': `${UNCHECKED}(${doubt.why.replace(/\|/g, '\\|')})` } : undefined; });

// 한계에 적은 검색 횟수가 기록의 검색어 수와 다르면 그 횟수를 뺀 글. "두 번" 이라 적은 뒤 검사가 청해 한 번 더 검색한 세션이 있었다.
// 기록에는 lfm 앞에서 한 검색도 있어, 센 수를 대신 적지 않는다
const TIMES = `(\\d+|${COUNTS.slice(1).join('|')}) ?(?:번|회|차례)`, SEARCHED = new RegExp(`(검색[은을]?) ?${TIMES}(?!째|도)|(?<![\\p{L}\\p{N}])${TIMES}(?:의)? (?=검색)`, 'gu');
function withoutCounts(text, { words, blocked, unread }) {
  const real = new Set([...words, ...blocked, ...unread.map((u) => u.query)].filter(isQuery)).size;
  const fixed = (m, head = '', a, b) => ((COUNTS.indexOf(a ?? b) > 0 ? COUNTS.indexOf(a ?? b) : Number(a ?? b)) === real ? m : head);
  return text.split(/(?=^## )/m).map((part) => (inSection(part, '한계') ? part.replace(SEARCHED, fixed) : part)).join('');
}

// 적용 항목에서 도구나 제품을 두고 "X 에만 있다" 고 단정했으나 근거 표에도 받은 글에도 받쳐 주는 구절이 없는 것 [{ at, said }]
function soleIn(tables, dirs) {
  const quoted = (cell) => quotesIn(cell).filter((q) => dirs.some((d) => { const urls = fetched(d).map((f) => f.url); return urls.some((u) => { const c = citedIn(d, { urls: [u], quotes: [q] }); return !c.lost && !c.why; }); }));
  return unbacked(tables['계획 적용 항목'].rows.map((r) => plain(Object.values(r).pop() ?? '')), [...bodiesIn(dirs), ...evidenceRows(tables).map((r) => r.quote)], quoted);
}
// 도구가 쓰기를 멈춘다는 관행인데 이름에도 적용 항목에도 누구의 쓰기인지 없는 것 [{ at, name, who, said }]
const ownerlessIn = (tables, dirs) => ownerless(doersIn(dirs, evidenceRows(tables)), tables['계획 적용 항목'].rows.map((r, i) => ({ at: i + 1, name: plain(r['관행']), text: plain(Object.values(r).pop() ?? ''), out: plain(r['판정']) === '제외' })).filter((i) => !i.out));
const askOwner = (list, file, again) => `누구의 쓰기를 멈추는지 적지 않은 적용 항목이 ${list.length}개 있음. 읽은 글에서 멈추는 이는 도구인데, 이름과 이 칸만 읽으면 서비스의 쓰기를 멈추라는 말로 읽힘. 답을 보낼 때가 아님
${list.map((c) => `- M-${c.at} "${c.name}"(가릴 때 적은 누가: ${c.who}): "${c.said}"`).join('\n')}

[다음 할 일] ${file} 의 그 칸에 누구의 쓰기인지 적음(예: "${list[0].who} 의 쓰기", "이관 도구의 쓰기"). 그 구절이 말하지 않는데 서비스의 쓰기를 멈추라는 말은 뺌. 글이 정말 서비스의 쓰기를 멈추라고 하면 "서비스의 쓰기" 라고 적음. 관행의 이름은 그대로 두어도 됨
고친 뒤 실행함: ${again}`;
const askSole = (list, file, again) => `받쳐 주는 구절이 없는 단정이 적용 항목에 ${list.length}개 있음. 근거 표에도 받은 글에도 그렇게 한정하는 말이 없음. 답을 보낼 때가 아님
${list.map((c) => `- M-${c.at}: "${c.said}"`).join('\n')}

[다음 할 일] ${file} 의 그 칸에서 이 말을 뺌. 판정과 까닭은 근거 표의 구절과 전제만으로 적음(예: "이 제어가 있는지는 도구를 고른 뒤 확인"). 알고 있는 내용이라 남기려면 한계의 "모델 지식(미확인)" 으로 옮김. 받은 쪽에 그렇게 적혀 있으면 그 구절을 글자 그대로 따옴표로 칸에 옮김
고친 뒤 실행함: ${again}`;

// 겹치는 것이 없다는 말과 한 그룹에만 있다는 말을 견준 만큼으로 바꾼 글. same: 고유 관행에 같은 이름으로 남은 두 그룹의 줄. unlooked 가 없으면(짝을 찾아보지 않음) 고유 관행의 절은 그대로 둔다
function asMeasured(text, tables, { apart, unlooked, ...pairs }, same) {
  const rows = evidenceRows(tables), groups = tables['고른 그룹'].rows.map((r) => plain(r['그룹'])), shared = rows.filter((r) => r.table === SHARED).flatMap((r) => r.views);
  const plan = tables[PLAN].rows.map((r) => ({ id: plain(r['번호']), verdict: plain(r['판정']) }));
  return text.split(/^(?=## )/m).map((p) => (inSection(p, SHARED) ? measuredGaps(p, VIEWS, rows, shared, apart, same) : inSection(p, OWN) && unlooked && tables[OWN].rows.length ? measuredOwn(p, { ...pairs, unlooked, same }) : inSection(p, '한계') ? measuredKnown(measuredLimits(p, groups), plan) : p)).join('');
}

const inLimits = (text, change) => text.split(/^(?=## )/m).map((p) => (inSection(p, '한계') ? change(p) : p)).join('');
// 한계에 손으로 적은 "자료 없음" 가운데 기록과 맞지 않거나 맞는지 알 수 없는 것. state: 못 찾은 방법 -> 받은 글에서 가린 것. 아직 가리지 않았으면 방법의 이름이 든 말은 두고 본다
const absentIn = ({ text, result: { tables } }, state = new Map()) => lackingClaims(limitsIn(text), lackingIn(tables[METHODS].rows).map((m) => ({ ...m, ...state.get(m.method) })), tables['고른 그룹'].rows.map((r) => plain(r['그룹'])).filter(letters), (s) => absentProblems([s], tables).length > 0);

// 끝내 고치지 않은 "고른 그룹" 표의 주소와, 가정인지 적지 않은 전제를 알리는 한계의 줄들
const headLeft = (foreign, vague) => [
  ...foreign.filter((f) => f.row.table === PICKED).map((f) => ({ line: `고른 그룹 "${f.row.group}" 의 출처 URL 은 그 그룹의 것으로 확인되지 않음(${f.url})` })),
  ...(vague.length ? [{ line: `적용 대상 전제에 사용자의 말인지 가정인지 적지 않은 것이 있음(${vague.map((s) => `"${s}"`).join(', ')})` }] : []),
];

// 검사를 끝낸 글과 그 표들. 결과 파일도 그렇게 고친다. 뜻을 가린 관행이 하나도 없으면 null 이고 파일을 그대로 둔다
function settle(seen, quotes) {
  const { file, full, raw, dirs, judge, log, found, unseen, unread, made, hunt, unsearched, rows, goneFrom } = seen, lacks = absentIn(seen, quotes.seek), clear = seen.text.replace(LEAKED, ''), given = lacks.length ? inLimits(clear, (part) => withoutClaims(part, lacks)) : clear;
  const seenNone = made && falseSearch(limitsIn(given), made, hunt.blocked) ? inLimits(given, (part) => part.replace(/^- *웹 검색: *됨.*?(?=\r?$)/m, () => SAW_NONE)) : given;
  const text = made && (made.length || hunt.blocked.length || hunt.unread.length) ? withoutCounts(saidNotSought(seenNone, made, hunt), hunt) : seenNone;
  const foreign = foreignIn(dirs, seen.result.tables, true), alien = foreign.filter((f) => f.row.table !== PICKED), other = quotes.out.filter((o) => !alien.some((f) => sameRow(f.row, o.row)));
  const out = [...rows.filter((r) => !sourced(r)).map((row) => ({ row, why: '출처 URL 이나 원문 구절이 없음' })), ...alien.map(({ row, url }) => ({ row, why: `그 그룹이 낸 글로 확인되지 않음(${url})` })), ...other];
  const { text: whole, back } = out.length || goneFrom(text).length ? without(text, out, goneFrom) : { text, back: [] };
  const bare = unplanned(tablesIn(parse(whole))).filter((r) => !back.some((b) => b.first === r.first));
  const fact = (r) => (NO_SOURCE.test(plain(r['찾은 관행'])) ? quotes.facts.get(plain(r['방법'])) : undefined);
  const cut = withoutUnseen(noteUnjudged(withoutEmpty(withPremises(withNumbers(editRows(withoutOutside(withoutDenied(saidUnchecked(saidNoHurry(unsearched ? saidUnsearched(whole, hunt) : whole), log))), METHODS, (r) => (fact(r) ? { '찾은 관행': fact(r) } : undefined))))), [...back, ...bare]), unseen);
  if (out.length === rows.length && !back.length) return null;
  if (back.length) noNewPairs(dirs);
  noteCut(dirs, other.filter((o) => o.row.lost === undefined).map((o) => o.row));
  const now = judge(cut);
  const wiped = unseen(whole).length, cells = now.tables[SHARED].rows.map((r) => plain(r['반대 근거'])), hurried = cells.filter((c) => c === NOT_SOUGHT.idle).length, unsought = cells.filter((c) => Object.values(NOT_SOUGHT).includes(c)).length - hurried;
  const left = [...headLeft(foreign, unmarked(now.doc.premise)), ...(wiped ? [{ line: `이번 조사에서 본 적 없는 주소 ${wiped}개를 지우고 "${NO_ADDRESS}" 으로 적음` }] : []), ...(unsought ? [{ line: `공통 관행 ${unsought}줄의 반대 근거: "찾지 못함" 이라 적었으나 결과를 본 반대 근거 검색이 없어 "찾지 않음" 으로 고침` }] : []), ...(hurried ? [{ line: `공통 관행 ${hurried}줄의 반대 근거: 검색하지 않은 까닭으로 적은 시간 제한은 없던 것이라 "검색하지 않음" 으로 고침` }] : []), ...now.doubts.map((name) => ({ name })), ...[...now.problems, ...sameNamedProblems(dirs, evidenceRows(now.tables))].map((p) => ({ line: why(p) })), ...lackingLeft(lacks), ...quotes.left, ...soleIn(now.tables, dirs).map((c) => ({ line: `계획 적용 항목 M-${c.at}: "${c.said}" 는 받쳐 주는 구절을 찾지 못한 말임. 모델 지식(미확인)으로 봄` })), ...ownerlessIn(now.tables, dirs).map((c) => ({ line: `계획 적용 항목 M-${c.at}: 누구의 쓰기를 멈추는지 적지 않음. 읽은 글에서 멈추는 이는 ${c.who} 임` })), ...goneFrom(cut).map((r) => ({ line: `${r.first} (${r.group}): 구절을 찾은 관행인데 표에서 빠짐` }))];
  const filled = asMeasured(unread(withoutUnseen(withLeft(noteUnmatched(fill(cut, now.table), quotes.unmatched), left), unseen)), now.tables, quotes, namesakes(dirs, evidenceRows(now.tables)));
  if (filled !== raw) fs.writeFileSync(file, filled);
  return { tables: now.tables, body: full ? filled.replace(/^\uFEFF/, '').trim() : answer(file, { ...now, ...review(filled, undefined, undefined, found(filled)) }) };
}

// 그룹마다 따로 둔 같은 이름의 줄을 "공통 관행" 표로 옮기라는 글
function sameNamedProblems(dirs, rows) {
  return sameNamed(dirs, rows).map((s) => [`${OWN} ${s.rows.map((r) => r.at + 1).join(', ')}번째 줄: 이름이 같은 관행이 다른 그룹에도 있음: "${s.name}". 여러 그룹이 하는 같은 일은 공통 관행이므로 이 줄들을 "${OWN}" 에서 지우고 "${SHARED}" 표에 아래를 넣음. "<반대 근거>" 는 그 관행이 실패한 사례를 한 번 검색해 채움. 그 관점의 "겹치는 관행 없음" 줄은 지움. 구절이 서로 다른 일을 말할 때만, 옮기지 않고 이름을 구절대로 다르게 고침`,
    ...[Object.fromEntries(colsOf(SHARED).map((c) => [c, c])), ...s.rows.map((r) => ({ ...r.raw, '반대 근거': '<반대 근거>' }))].map((r) => `  ${lineOf(colsOf(SHARED), r)}`)].join('\n'));
}

// 두 그룹 이상이 같은 이름으로 고유 관행에 들어갈 줄 [{ name, verdict, rows }]. 이미 그 표에 있는 줄도 센다
// 공통 관행에서 지운 네 줄을 이름 그대로 고유 관행에 넣으라고 보여, 같은 이름이 두 그룹에 있는데 겹치는 관행이 없다는 결과가 나간 세션이 있었다(270r)
function twinsBack(gone, tables, dirs) {
  const back = gone.filter((r) => homeOf(r, tables) === OWN), all = [...back.map((r) => ({ ...r, table: OWN })), ...evidenceRows(tables).filter((r) => r.table === OWN)];
  return namesakes(dirs, all).filter((s) => back.some((r) => r.first === s.name)).map((s) => ({ ...s, rows: all.filter((r) => r.first === s.name) }));
}
function twinSay({ name, verdict, rows }) {
  const same = [`- 구절들이 같은 일을 말하면 "${SHARED}" 표에 아래를 넣고, "${OWN}" 표의 그 이름은 지움. 그 관점의 "겹치는 관행 없음" 줄도 지움`, lineOf(colsOf(SHARED), Object.fromEntries(colsOf(SHARED).map((c) => [c, c]))), ...rows.map((r) => lineOf(colsOf(SHARED), { ...r.raw, '반대 근거': r.raw['반대 근거'] ?? '<반대 근거>' }))];
  const apart = [`- 서로 다른 일을 말하면 이름을 그룹마다 구절이 말하는 일로 다르게 고쳐 "${OWN}" 표에 넣음${verdict === '다름' ? '. 앞에서 "다름" 이라고 적은 관행이므로 이렇게 함' : ''}`];
  const list = rows.map((r) => `  ${lineOf(colsOf(OWN), r.raw)}`);
  return ['', `"${name}": 두 그룹 이상에 있는 이름임. 이 이름 그대로 "${OWN}" 표에 넣지 않음`, ...(verdict === '다름' ? [...apart, ...list] : verdict === '같음' ? same : [...same, ...apart])];
}

// 표에서 사라진 줄을 되돌리라는 글
function askBack(gone, { file, text, again, dirs }) {
  const tables = tablesIn(parse(text)), at = new Map(), twins = twinsBack(gone, tables, dirs), alone = gone.filter((r) => !twins.some((t) => t.name === r.first));
  for (const r of alone) at.set(homeOf(r, tables), [...(at.get(homeOf(r, tables)) ?? []), r]);
  return [`앞에서 뜻을 "같음" 으로 가린 ${gone.length}줄이 표에서 사라짐. 찾아 읽은 근거이므로 지우지 않음`,
    ...[...at].flatMap(([table, rows]) => ['', `"${table}" 표에 넣을 줄:`, lineOf(colsOf(table), Object.fromEntries(colsOf(table).map((c) => [c, c]))), ...rows.map((r) => lineOf(colsOf(table), r.raw))]),
    ...twins.flatMap(twinSay),
    '', `[다음 할 일] ${file} 에 위의 줄을 ${twins.length ? '더하고(이름을 고치라고 한 줄이 아니면 글자 그대로)' : '글자 그대로 더하고'}, 그 관행을 쓰는 방법과 적용 항목도 둠. 이름과 구절이 그대로면 뜻을 다시 묻지 않음`,
    `이 작업에 맞지 않는 관행이면 줄은 두고 적용 항목에서 "제외" 로 판정함. 줄 자체가 잘못이면 더하지 않고 한계에 "- 뺀 관행: <이름> (<그룹>): <까닭>" 을 적음`,
    `고친 뒤 실행함: ${again}`].join('\n');
}

// new 가 받은 --out 이 아닌 파일로 검사하면 한 번 알린다. 부른 스킬은 그 파일을 읽는다
function askOut(file, home, dirs) {
  const out = home && readStart(home).out;
  if (!out || real(out) === real(file) || !sendBack(dirs, 'out', 1)) return 0;
  const again = `${command('check', out)} "${home}"`;
  return heldBack(home, '결과 파일이 --out 의 파일이 아님', again, `결과 파일이 받은 --out 과 다름: ${file}\n\n[다음 할 일] 결과를 ${out} 에 쓰고 실행함: ${again}`);
}

// 고유 관행은 묻지 않아, 네 개에 판정이 없는 결과가 그대로 나간 세션이 있었다(270r). 합쳐 적은 줄은 이름으로 다 알아볼 수 없어, 그 줄에 이름을 적는 답도 받는다
const askRows = (list, count, file, again) => `근거 표에 있는데 "계획 적용 항목" 에 줄이 없는 관행이 ${list.length}개 있음. 답을 보낼 때가 아님
${list.map((r) => `- "${r.first}" (${r.own ? OWN : SHARED})`).join('\n')}

[다음 할 일] ${file} 의 "계획 적용 항목" 에 관행마다 한 줄을 더함. 판정은 적용, 조정, 제외 가운데 하나이고, 이 작업에 맞지 않으면 "제외" 와 그 이유를 적음. "조정" 이면 끝에 "까닭(전제 <번호>): <왜>" 를 적음. 있던 줄은 그대로 둠
${list.some((r) => r.own) ? `- "${OWN}" 의 관행은 "제외" 도 맞는 답임. 까닭을 적음\n` : ''}- 있던 줄이 이미 함께 판정한 관행이면 새 줄을 더하지 않고, 그 줄의 끝 칸에 그 관행의 이름을 아래와 글자까지 같게 적음
${list.map((r, i) => `| M-${count + i + 1} | ${r.first.replace(/\|/g, '\\|')} | <판정> | <계획에 넣을 것, 또는 제외 이유> |`).join('\n')}
고친 뒤 실행함: ${again}`;

// 적용 항목에 빠진 관행을 더하고, 읽은 구절보다 더 나간 말을 고치게 한다
function askPlan(seen, { out, seek }) {
  const { file, text, result: { tables }, home, dirs, again } = seen, lacks = absentIn(seen, seek).filter((c) => !c.inTable);
  if (lacks.length && sendBack(dirs, 'lacks', LACKS_MAX)) return heldBack(home, `한계에 기록과 맞지 않는 말 ${lacks.length}개`, again, `한계에 자료가 없다고 적은 말이 이 조사의 기록과 맞지 않음. 답을 보낼 때가 아님\n${lacks.map((c) => `- ${lackingSay(c)}`).join('\n')}\n\n[다음 할 일] ${file} 의 그 문장을 고친 뒤 실행함: ${again}`);
  const noted = text.split(/\r?\n/).filter((l) => l.startsWith(UNJUDGED)), bare = unplanned(tables, out.map((o) => o.row)).filter((r) => !noted.some((l) => l.includes(r.first)));
  if (bare.length && sendBack(dirs, 'plan', 1)) return heldBack(home, `적용 항목에 줄이 없는 관행 ${bare.length}개`, again, askRows(bare, tables['계획 적용 항목'].rows.length, file, again));
  const sole = soleIn(tables, dirs), owner = ownerlessIn(tables, dirs);
  if (sole.length && sendBack(dirs, 'sole', SOLE_MAX)) return heldBack(home, `받쳐 주는 구절이 없는 단정 ${sole.length}개`, again, askSole(sole, file, again));
  if (owner.length && sendBack(dirs, 'owner', 1) && sendBack(dirs, 'sole', SOLE_MAX)) return heldBack(home, `누구의 쓰기인지 적지 않은 적용 항목 ${owner.length}개`, again, askOwner(owner, file, again));
  return 0;
}

// 돌려보낸 뒤로 바뀐 것이 있는지 보는 표지. 결과 파일, 판정 파일, 받은 원문, 이 대화의 검색과 연 쪽이 든다
function markOf(file, home, counts) {
  const kept = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } }, bodies = path.join(home, 'raw');
  return crypto.createHash('sha256').update(JSON.stringify([real(file), kept(file), kept(path.join(home, SHEET)), fetched(home), fs.existsSync(bodies) ? fs.readdirSync(bodies) : [], counts])).digest('hex');
}

// 청한 것을 하지 않고 같은 명령만 되풀이하다가, 글 없이 "이어 갈지 알려 달라" 는 답으로 끝낸 세션이 있었다.
// 바뀐 것 없이 다시 부르면 그 청함은 건너뛰고, 또 그러거나 돌려보낸 것이 모두 TURNS_MAX 번이면 풀리지 않은 것을 뺀 글로 끝낸다
function check(file, given, full) {
  const dir = folderFor(file, given), gone = !readStart(given ?? dir ?? path.dirname(file));
  if (gone && sayAgain(file, given, full)) return 0;
  const seen = examine(file, dir, full), { home, dirs } = seen;
  if (home && dir !== given) console.error(`이 조사의 임시 폴더를 붙이지 않아 찾아서 씀. 다음부터 이 명령으로 실행함: ${seen.again}`);
  if (!home) {
    const made = given || passOf(file) || seen.result.problems.length || sameNamedProblems(dirs, seen.rows).length || absentIn(seen).length || foreignIn(dirs, seen.result.tables, true).length ? folderFrom(seen) : null;
    if (!made) return judged(seen, true);
    console.error('이 결과 파일의 임시 폴더가 없어 새로 만듦');
    return check(file, made, full);
  }
  const own = readStart(home), mark = markOf(file, home, seen.counts), same = Boolean(own.mark) && own.mark === mark;
  const still = same ? (own.still ?? 0) + (own.free ? 0 : 1) : 0, turns = Math.max(...dirs.map((d) => readStart(d)?.turns ?? 0)), over = still >= STILL_MAX || turns >= TURNS_MAX, closed = Boolean(own.closed) && same;
  startAsking(dirs, { over, still: still > 0 && seen.rows.some(sourced) }); // 건너뛰어도 낼 줄이 없으면 한 번 더 보인다
  const code = judged({ ...seen, closing: closed }, over);
  // 더 묻지 않고 끝낸 글은 바뀐 것 없이 다시 불러도 그대로 낸다
  note(home, { closed, tried: Boolean(own.tried || (own.mark && !same)), ...(code ? { mark, still, turns: turns + 1, free: !askedKind(dirs) } : { mark: over ? markOf(file, home, seen.counts) : '', still: over ? STILL_MAX : 0, turns: 0, free: false }) });
  if (code && still) console.log(`앞에서 청한 뒤로 바뀐 것 없이 다시 실행함. 위의 것을 하지 않고 또 실행하면 더 묻지 않음. 가리지 않은 줄을 모두 빼고, 못 한 것을 한계에 적은 글로 끝냄`);
  return code;
}

// 더 고치지 않겠다는 조사를 한 번에 끝낸다. 하나도 돌려보내지 않고, 풀리지 않은 것을 빼거나 한계에 적은 글과 결과 파일(--out)을 낸다.
// 검사가 끝없이 이어질 것으로 보고 세 번 멈춰 글 없이 끝난 세션이 있었다(272r). 지름길이 되지 않게 쓰는 법에는 싣지 않고, 되풀이해 멈춘 뒤에 Stop 훅과 clean 만 알려 준다
function finish(dir, out) {
  const own = readStart(dir);
  if (!own) throw new Error(`new 가 만든 폴더가 아님: ${dir}`);
  if (!own.file || !fs.existsSync(own.file)) throw new Error(`검사한 결과 파일이 없음. 먼저 실행함: ${command('check', own.out ?? path.join(dir, 'lfm.md'))} "${dir}"`);
  const file = out ?? own.out ?? own.file, seen = examine(own.file, dir, / --full$/.test(own.again ?? '')), moved = real(file) !== real(own.file);
  if (moved) fs.mkdirSync(path.dirname(file), { recursive: true });
  startAsking(seen.dirs, { over: true, still: false });
  judged({ ...seen, file, raw: moved ? null : seen.raw, closing: true }, true);
  if (!fs.existsSync(file)) fs.writeFileSync(file, `${notDone(dir)}\n`); // 낼 줄이 하나도 없었음. 받기로 한 파일에는 그 사정을 적음
  if (!moved || passOf(file)?.mark === digest(fs.readFileSync(file))) note(dir, { file: real(file), mark: markOf(file, dir, seen.counts), still: STILL_MAX, turns: 0, free: false, closed: true }); // 다시 불러도 같은 글을 낸다
  return 0;
}

function judged(seen, last) {
  const { file, result, home, dirs, again } = seen, gone = seen.goneFrom(seen.text);
  if (askOut(file, home, dirs)) return 1;
  if (gone.length && sendBack(dirs, 'gone', GONE_MAX)) return heldBack(home, `뜻을 가린 ${gone.length}줄이 표에서 사라짐`, again, askBack(gone, seen));
  const askForm = (list) => heldBack(home, `고칠 것 ${list.length}개`, again, `고칠 것 ${list.length}개. 고친 뒤 다시 돌림\n${list.map((p) => `- ${p}`).join('\n')}\n\n[다음 할 일] 답을 보낼 때가 아님. ${file} 에서 위의 것을 고친 뒤 실행함: ${again}`);
  const early = [...result.problems.filter((p) => p !== result.overlap), ...foreignSay(seen.foreign, (r) => `${r.table} ${r.at + 1}번째 줄`), ...sameNamedProblems(dirs, seen.rows)]; // 겹치지 않는 까닭은 짝을 견준 뒤에 묻는다
  const look = seen.unsearched && home && sendBack(dirs, 'search', SEARCH_MAX) ? [seen.hunt.unread.length ? `한계: 검색은 했으나 결과를 모두 파일로만 받고 읽지 않음. ${readFirst(seen.hunt.unread)}` : '한계: 이 대화의 기록에 웹 검색이 한 번도 없음. 지금 검색 도구로 이 분야를 한 번, 공통 관행마다 그 관행이 실패한 사례를 한 번 찾고 "웹 검색" 줄과 반대 근거 칸을 결과대로 적음. 도구가 오류를 내면 그 오류를 그대로 적음'] : [];
  const lacks = absentIn(seen).filter((c) => !c.inTable).map(lackingSay);
  const marks = unmarkedSay(result.doc.premise);
  if (look.length || (early.length && sendBack(dirs, 'form')) || (lacks.length && sendBack(dirs, 'lacks', LACKS_MAX)) || (marks.length && sendBack(dirs, 'premise', 1))) return askForm([...look, ...early, ...lacks, ...marks, ...seen.lost()]);
  const quotes = seen.quotes(last, seen.closing);
  if (quotes.todo) return heldBack(home, quotes.why ?? quotes.todo.split('\n')[0].split('. ')[0], again, quotes.todo, quotes.brief);
  if (result.overlap && sendBack(dirs, 'form')) return askForm([result.overlap]);
  if (home && askPlan(seen, quotes)) return 1;
  const done = settle(seen, quotes);
  if (done && home) keepPass(file, done.body, nextIn(home));
  if (!done) {
    note(home, { why: '뜻을 가린 관행이 하나도 없음' });
    console.log(handOver(file, home, notDone(home)).join('\n'));
    return 0;
  }
  console.log([
    ...(seen.closing ? [] : ['구절만 읽어서 왼쪽 관행이 나오는지 한 번 견줌. 나오지 않는 줄은 빼고, 한계에 "- 뺀 관행: <이름> (<그룹>): <까닭>" 을 적은 뒤 check 를 다시 돌림. 사람 이름을 적었으면 그 글에 적힌 필자인지도 봄', ...pairs(done.tables), '']),
    `"관점별 자료" 절은 이 스크립트가 채움. 파일이 바뀌었다는 알림이 떠도 사용자가 고친 것이 아님: ${file}`, '',
    ...handOver(file, home, done.body),
  ].join('\n'));
  return 0;
}

function get(dir, ...args) {
  if (!readStart(dir)) throw new Error(`new 가 만든 폴더가 아님: ${dir}`);
  const got = fetchInto(dir, args, command('fetch', dir));
  if (!got) throw new Error(USAGE);
  console.log(got.text);
  return got.code;
}

// ---------- 임시 폴더 ----------

const shown = (dir) => fs.readdirSync(dir).filter((n) => !n.startsWith('.'));

// new 가 받는 스킬의 인자와 그 값의 꼴. 값을 받지 않는 것은 빈 글. SKILL.md 의 argument-hint 와 같아야 한다.
// 스킬이 받는다고 적은 --out 과 --no-questions 를 붙이자 쓰는 법만 내고 거부하던 때가 있었다
export const NEW_OPTIONS = { out: '<파일>', 'no-questions': '', next: '<할 일>' };

// { methods, given: { out, next, 'no-questions' }, bad: 까닭들 }. 고칠 수 있는 자리에는 맞는 꼴을 넣어 둔다
function readNew(args) {
  const rest = [...args], methods = [], given = {}, bad = [];
  while (rest.length) {
    const arg = rest.shift(), [, key, joined] = /^--([^=\s]*)(?:=([^]*))?$/.exec(arg) ?? [], want = NEW_OPTIONS[key];
    if (key === undefined) { if (arg.trim()) methods.push(arg); continue; }
    if (want === undefined) { bad.push(`모르는 인자 ${arg}. 받는 인자: ${Object.entries(NEW_OPTIONS).map(([k, v]) => `--${k}${v && ` "${v}"`}`).join(', ')}`); continue; }
    if (!want) { given[key] = true; if (joined !== undefined) bad.push(`--${key} 에는 값을 주지 않음(받은 값 ${joined})`); continue; }
    const value = (joined ?? (rest[0]?.startsWith('--') ? '' : rest.shift() ?? '')).replace(/\s+/g, ' ').trim();
    given[key] = value || want;
    if (!value) bad.push(`--${key} 에 값이 없음. 맞는 꼴: --${key} "${want}"`);
  }
  if (!methods.length) bad.push('조사할 중심 방법이 없음');
  if (given.out && fs.existsSync(given.out) && fs.statSync(given.out).isDirectory()) { bad.push(`--out 이 파일이 아니라 폴더임: ${given.out}`); given.out = `${given.out.replace(/[\\/]+$/, '')}/lfm.md`; }
  return { methods, given, bad };
}
function fixedNew({ methods, given, bad }) {
  const words = [...(methods.length ? methods : ['<중심 방법>', '<중심 방법>']), ...Object.entries(given).flatMap(([k, v]) => (v === true ? [`--${k}`] : [`--${k}`, v]))];
  return `${bad.join('\n')}\n[지금 할 일] 멈추지 않고 고쳐 다시 실행함: node "${path.resolve(process.argv[1])}" new ${words.map((w) => (/^--[a-z-]+$/.test(w) ? w : `"${w.replace(/"/g, "'")}"`)).join(' ')}`;
}

function start(args) {
  if (!args.some((a) => a.trim())) return undefined;
  const read = readNew(args), { methods, given } = read, next = given.next ?? '', out = given.out && path.resolve(given.out);
  if (read.bad.length) throw new Error(fixedNew(read));
  // 받지 않은 --next 를 지어내, 보낼 글이 넘길 글로 나온 세션이 있었다. 반대로 부른 스킬이 --next 를 빠뜨리면 그 스킬의 답을 lfm 의 글로 끝내게 된다
  const by = lfmCaller(process.env), then = by === 'user' ? '' : next || nextOf(by);
  if (next && !then) console.error('--next 를 쓰지 않음: 다른 스킬이 아니라 사용자가 lfm 을 직접 불렀고 --next 를 주지 않았음. check 가 낸 글을 그대로 답으로 보냄');
  dropPasses();
  const dir = makeFolder({ methods, next: then, out });
  console.log(dir);
  // 첫 출력은 경로뿐이어야 하므로 할 일과 받은 인자는 표준 오류로 보인다
  console.error(`셸로 쪽을 열 때는 curl 을 직접 쓰지 않고 이것으로 받음(여러 주소를 한 번에 줄 수 있고, 저장할 자리는 스크립트가 정함): ${command('fetch', dir)} "<주소>" --find "<찾을 말>"`);
  if (out) console.error(`--out 을 받음: 결과를 ${out} 에 쓰고 그 파일로 check 를 실행함`);
  if (given['no-questions']) console.error('--no-questions 를 받음: 사용자에게 묻지 않고, 분야를 좁힌 까닭은 "분야" 줄에, 전제는 "(가정)" 으로 적음');
  return 0;
}

// 링크는 따라가지 않고 링크만 지운다. rmSync 는 Windows 의 Node 24.13.0 이 한글 경로에서 죽어 쓰지 않는다.
// 표지는 끝에 지운다. 쓰는 중인 파일 때문에 멈췄을 때 다시 부른 clean 이 제 폴더인 줄 안다
function removeTree(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name === START) - (b.name === START))) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) removeTree(p);
    else fs.unlinkSync(p);
  }
  fs.rmdirSync(dir);
}

// 연 주소와 결과. 세션 기록과 fetch 의 기록을 합친다
function pagesOf(dir) {
  const pages = new Map((openedPages(process.env, nameIn(dir)) ?? []).map((p) => [p.url, p]));
  for (const p of fetched(dir)) pages.set(p.url.replace(/[?#].*$/, '').replace(/\/\/[^/@]*@/, '//'), { result: resultOf(p.result), ok: p.result === '본문을 받음' });
  return pages;
}

// 검사가 묻는 것에 답하지 않고 그만둔 세션이 있었다. 본문을 받은 쪽이 있으면 지우지 않고 돌려보낸다.
// 부른 스킬이 있으면 한 번. 직접 부른 실행은 check 를 다시 돌리지 않는 동안 두 번까지, 모두 합쳐 네 번까지
// 고친 뒤에도 걸린 조사에는 처음부터 finish 를 보인다. 거절된 뒤 폴더를 직접 지우고 글 없이 끝낸 세션이 있었다(275w)
const KEEP_DIR = '임시 폴더를 직접 지우지 않음. 지우면 받은 원문과 가린 것이 없어져 글이 나오지 않음';
function tooEarly(dir) {
  const { next, sent, why, again, brief, tried, held = 0, idle = 0 } = readStart(dir), hold = !sent && again && (next ? !held : idle < IDLE_MAX && held < HELD_MAX);
  const read = hold ? [...pagesOf(dir).values()].filter((p) => p.ok).length : 0;
  if (!read) return false;
  note(dir, { held: held + 1, idle: idle + 1 });
  if (held && !next) {
    console.log(`폴더를 아직 지우지 않음. 검사가 남아 있음(${why}). 본문을 받은 쪽이 ${read}곳 있어 결과를 낼 수 있음\n\n[다음 할 일] 청한 것을 더 하지 않을 것이면 이 명령 하나만 실행함: ${command('finish', dir)}\n다시 돌려보내지 않고, 확인하지 못한 줄을 빼고 남은 것을 한계에 적은 글을 냄\n${KEEP_DIR}`);
    return true;
  }
  const lost = next && why.startsWith(LOST);
  if (lost) passLost(dir);
  console.log(`폴더를 아직 지우지 않음. 검사가 남아 있음(${why}). 본문을 받은 쪽이 ${read}곳 있어 결과를 낼 수 있음${next
    ? `\n\n[다음 할 일] ${lost ? '구절은 더 고치지 않아도 됨. 원문에 없는 구절의 줄만 빼고 이어 가므로 그대로 실행함' : '앞의 check 가 청한 것을 하고 실행함'}: ${again}\n정말 이어 갈 수 없을 때만 clean 을 한 번 더 실행함. 그러면 가린 것이나 "조사 못 함" 이 넘길 글로 나오고, 부른 스킬은 그것으로 이어 감. 부른 스킬까지 멈추지 않음\n${KEEP_DIR}`
    : `\n지금 그만두면 아래의 것이 빠진 글이 나감${tried ? `\n더 할 수 없으면 이 명령 하나를 그대로 실행함(다시 돌려보내지 않고 글을 냄): ${command('finish', dir)}` : '. 도구가 막혀 더 할 수 없을 때만 clean 을 다시 실행함'}\n${KEEP_DIR}\n\n마지막 check 가 청한 것(이미 했거나 할 수 없으면 맨 끝의 명령만 실행함. 못 한 것만 빼고 이어 감):\n${brief}`}`);
  return true;
}

const gotReply = (dir) => fetched(dir).some((p) => /^(?:HTTP |본문을 받음)/.test(p.result)); // fetch 가 응답을 받은 적이 있음
// 다시 받아 볼 쪽이 있는가. { lost: 저장하지 못한 까닭, urls: 응답이 왔거나 저장하지 못한 주소 }. 하나도 없으면 null
function answeredIn(dir) {
  const mark = nameIn(dir), { why } = unsavedIn(process.env, mark);
  const lost = isUnsaved(why) || !fetched(dir).length ? why : ''; // 셸이 파일을 만들지 못한 것뿐이면, fetch 로 한 번 받아 본 뒤에는 그 결과를 따른다
  const urls = (openedPages(process.env, mark) ?? []).filter((p) => p.answered || (lost && lossOf(p.result))).map((p) => p.raw);
  return urls.length || lost ? { lost, urls } : null;
}

// 받은 쪽을 /tmp 에 저장하지 못하자, fetch 로 받아 보지 않고 "조사 못 함" 으로 끝낸 세션이 있었다. 두 번까지 돌려보낸다. 응답이 하나도 없었으면(망이 끊김) 바로 끝낸다
function neverFetched(dir) {
  const { sent, unfetched = 0 } = readStart(dir);
  if (sent || unfetched >= FETCH_MAX || gotReply(dir) || [...pagesOf(dir).values()].some((p) => p.ok)) return false;
  const got = answeredIn(dir);
  if (!got) return false;
  note(dir, { unfetched: unfetched + 1 });
  console.log(toFetch(dir, got));
  return true;
}
const heldOpen = (dir) => tooEarly(dir) || neverFetched(dir);
const wasHeld = (dir) => { const own = readStart(dir); return Boolean(own?.held || own?.unfetched); };

function toFetch(dir, got) {
  const { next, file, out } = readStart(dir), urls = got.urls.filter((u) => !/["'`$]/.test(u)).slice(0, 10);
  return `폴더를 아직 지우지 않음. ${got.lost ? lossSay(got.lost) : '응답이 온 주소가 있어 웹은 열림'}. fetch 로는 아직 받지 못했음

[${next ? '다음' : '지금'} 할 일] 쪽을 이 명령으로 받아 조사를 이어 감(저장할 자리는 스크립트가 정함. 샌드박스가 막으면 승인을 한 번 청함): ${command('fetch', dir)} ${(urls.length ? urls : ['<공식 문서나 원본 저장소의 주소>']).map((u) => `"${u}"`).join(' ')}
읽은 것으로 결과 파일을 쓰고 실행함: ${command('check', file ?? out ?? '<결과 파일>')} "${dir}"
승인이 거절됐거나 이 명령으로도 받지 못할 때만 clean 을 다시 실행함`;
}

// 검사를 지난 적이 없을 때 글 대신 내는 것. 폴더를 지우기 전에 읽는다
function notDone(dir) {
  const pages = pagesOf(dir), why = readStart(dir).why, results = [...pages.values()], read = results.some((p) => p.ok);
  const unread = !read && pages.size ? '연 쪽에서 본문을 받지 못함' : '결과를 검사한 기록이 없음';
  const lost = !read && !gotReply(dir) && (!pages.size || results.some((p) => lossOf(p.result))) && unsavedIn(process.env, nameIn(dir)).why;
  const reason = why ? `검사를 마치지 못함(${why})` : lost || unread;
  return [`전문가 작업 방식 조사 못 함: ${reason}`,
    ...(pages.size ? [...pages].map(([url, p]) => `- ${url}: ${p.result}`) : ['- 연 주소의 기록을 보지 못함. 이번에 실제로 연 주소와 받은 결과만 적음'])].join('\n');
}

// 검사를 그만둘 때, 뜻을 가린 줄만으로 낸 글. 그런 줄이 없거나 결과 파일을 읽지 못하면 null
function salvaged(dir) {
  const { file, sent, why, again } = readStart(dir);
  if (sent || !why || !file) return null;
  try {
    const seen = examine(file, dir, / --full$/.test(again));
    const body = settle(seen, seen.quotes(true))?.body ?? null;
    if (body) keepPass(file, body, nextIn(dir));
    return body;
  } catch { return null; }
}

// clean 뒤에 낼 말. 나온 적이 없는 [보낼 글] 을 보내라고 하지 않는다
function afterClean(dir, result) {
  const { sent, next, why } = readStart(dir), kept = salvaged(dir);
  const [url, got] = [...pagesOf(dir)].find(([, p]) => !p.ok) ?? [], error = url ? `${url}: ${got.result}` : '<도구가 낸 오류 그대로. 받은 오류가 없으면 "WebSearch 와 WebFetch 가 이 세션에 없음">';
  const web = why || answeredIn(dir) ? '' : `웹 관문에서 끝냈으면 첫 줄을 "웹 조사 불가: ${error}" 로 바꿈. `;
  if (next) return sent ? '' : `[넘길 글]\n${kept ?? notDone(dir)}\n[넘길 글 끝]${web && `\n${web.trim()}`}`;
  if (!result) return '';
  if (kept) return `[보낼 글]\n${kept}\n[보낼 글 끝]\n[지금 할 일] ${SEND}`;
  return sent ? `[지금 할 일] check 가 낸 ${SEND}` : `[보낼 글]\n${notDone(dir)}\n[보낼 글 끝]\n[지금 할 일] check 가 글을 낸 적이 없어 조사 못 함을 알림. ${web}${SEND}`;
}

// 폴더 안에서 부른 clean 이 안의 것만 지우고 남긴 폴더(Windows). 제 것인 줄 알게 이 파일만 둔다
const EMPTIED = '.emptied';
const isEmptied = (dir) => { try { return path.basename(path.resolve(dir)).startsWith(PREFIX) && fs.lstatSync(dir).isDirectory() && fs.readdirSync(dir).join() === EMPTIED; } catch { return false; } };

// 폴더를 지움. 남았으면 그 까닭과 밖에서 부를 명령, 다 지웠으면 ''. Windows 는 어느 프로세스의 현재 폴더인 폴더를 지우지 못한다(EBUSY). 이 프로세스는 먼저 나가고, 부른 셸은 나가게 한다
function sweep(dir, result, out) {
  const at = path.resolve(dir), again = `${command('clean', at)}${result ? ` "${path.resolve(result)}"` : ''}`;
  try { process.chdir(os.tmpdir()); } catch { /* 그 자리에서 지워 봄 */ }
  try { removeTree(at); return ''; } catch (e) {
    try { if (!fs.readdirSync(at).length) fs.writeFileSync(path.join(at, EMPTIED), ''); } catch { /* 표시하지 못함 */ }
    return `임시 폴더를 지우지 못함(${e.message})\n[먼저 할 일] 셸의 현재 폴더가 그 안이면 지워지지 않으므로 밖으로 나감: cd "${out}"\n그다음 실행함: ${again}\n밖에서 실행해도 지우지 못할 때만 답 끝에 이 한 줄을 적음: 지우지 못한 것: ${dir}`;
  }
}

function cleanEmptied(dir, result) {
  const kept = result && passOf(result), left = sweep(dir, result, os.tmpdir());
  console.log(left || `임시 폴더를 지움: ${dir}`);
  if (kept) console.log(kept.next ? nextLine(kept.next) : `[지금 할 일] check 가 낸 ${SEND}`);
  return left ? 1 : 0;
}

function clean(dir, result) {
  if (!fs.existsSync(dir)) {
    console.log(`이미 없음: ${dir}`);
    return 0;
  }
  if (isEmptied(dir)) return cleanEmptied(dir, result);
  const mark = path.join(dir, START);
  if (!path.basename(path.resolve(dir)).startsWith(PREFIX) || fs.lstatSync(dir).isSymbolicLink() || !fs.existsSync(mark)) throw new Error(`new 가 만든 폴더가 아니라 지우지 않음: ${dir}`);
  const { cwd, names } = JSON.parse(fs.readFileSync(mark, 'utf8'));
  // 결과 파일은 알리지 않는다. 링크를 거친 경로로 받아도 알아보게 이름으로도 본다
  const own = result ? [path.relative(cwd, real(result)).split(path.sep)[0], path.basename(result)] : [];
  const added = fs.existsSync(cwd) ? shown(cwd).filter((n) => !names.includes(n) && !own.includes(n)) : [];
  if (heldOpen(dir)) return 1;
  const after = afterClean(dir, result);
  const left = sweep(dir, result, fs.existsSync(cwd) ? cwd : os.tmpdir());
  if (added.length) console.log(`작업 폴더에 새로 생긴 것 ${added.length}개. 이번 조사에서 받거나 만든 파일만 지우고, 아니면 그대로 둠(${cwd})\n${added.map((n) => `- ${n}`).join('\n')}`);
  console.log(left || `임시 폴더를 지움: ${dir}`);
  if (after) console.log(after);
  return left || added.length ? 1 : 0;
}

// 종료 코드. 인자가 틀리면 undefined
function act(name, rest, { args, out }) {
  const flags = args.some((a) => a.startsWith('--'));
  if (name === 'new') return start(args);
  if (args.some((a) => !a.trim())) return undefined; // new 가 실패해 폴더 이름이 빈 것. 그대로 두면 check 가 원문 대조 없이 지난다
  if (name === 'finish' && args.length === 1 && !flags) return finish(args[0], out);
  if (name === 'check' && [1, 2].includes(args.length) && !flags) return check(...args.concat(undefined).slice(0, 2), rest.includes('--full'));
  if (name === 'fetch' && rest.length > 1) return get(...rest);
  if (name === 'read' && rest.length === 1) return read(rest[0]);
  if (name === 'clean' && [1, 2].includes(rest.length) && !flags) return clean(...rest);
  return undefined;
}

// 스킬이 받은 --out 과 --no-questions 를 new 가 아니라 check 에 붙인 세션이 있었다(272r). 거절하자 결과를 둘 파일을 끝까지 알지 못했다
function flagsOf(name, rest) {
  const args = rest.filter((a) => a !== '--full'), at = ['check', 'finish'].includes(name) ? args.indexOf('--out') : -1, value = at < 0 ? '' : (args[at + 1] ?? '').trim();
  const taken = value && !value.startsWith('--') ? args.filter((_, i) => i !== at && i !== at + 1) : args;
  return { args: name === 'check' ? taken.filter((a) => a !== '--no-questions') : taken, out: taken === args ? undefined : path.resolve(value) };
}

function main([name, ...rest]) {
  const { args, out } = flagsOf(name, rest), where = () => (name === 'check' && args[0] ? folderFor(...args) ?? path.dirname(args[0]) : args[0]);
  let dir = where();
  if (out && name === 'check' && dir) note(dir, { out });
  const before = nextIn(dir ?? ''); // clean 은 폴더를 지우고, check 는 앞의 폴더에서 물려받는다
  let code;
  try {
    code = act(name, rest, { args, out });
    if (code === undefined) console.error(USAGE);
  } catch (e) {
    console.error(`lfm-report: ${e.message}`);
  }
  if (name === 'check') dir = where(); // check 가 만든 폴더
  const next = name === 'new' ? '' : before || nextIn(dir ?? '');
  if (next) console.log(lastLine(name === 'clean' && wasHeld(dir) ? 'check' : name, code === 0, next, dir));
  return code ?? 2;
}

const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) process.exitCode = main(process.argv.slice(2));
