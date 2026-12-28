// 공통 관행이 거의 없을 때, 한 그룹의 관행과 같은 일을 말할 만한 다른 그룹의 구절을 표와 받은 원문에서 찾는다. 의존성 없음, Node 16.7 이상.
// 같은지는 정하지 않는다. "겹치는 관행 없음" 이라는 까닭만 적고 지나간 결과 둘에서, 시험 실행을 먼저 하라는 두 그룹의 구절이 다른 낱말로 적혀 있었다.
// 그래서 낱말 말고 일의 종류로 견준다. 이름은 한글이고 구절은 영어라 두 언어의 낱말을 함께 둔다. 분야의 낱말은 넣지 않는다.
const WORK = [
  /\b(?:test(?:s|ed|ing)?|trial|try|no-?op|dry[- ]runs?|rehears\w+|pilot\w*|proof of concept|prototyp\w+|experiment\w*|simulat\w+|staging|sandbox\w*|drills?)\b|시험|리허설|예행|테스트|실험|시범|모의/i,
  /\b(?:verif\w+|validat\w+|check(?:s|ed|ing|sum\w*)?|compar\w+|match(?:es|ed|ing)?|confirm\w*|reconcil\w+|inspect\w*|audit\w*|(?:in)?consisten\w+)\b|검증|확인|비교|대조|점검|검사|일치/i,
  /\b(?:cop(?:y|ies|ied|ying)|backfill\w*|duplicat\w+|replicat\w+|transfer\w*|import\w*)\b|복사|백필|복제|적재|옮/i,
  /\b(?:chunk\w*|batch\w*|increment\w+|gradual\w*|ramp\w*|percentage|canar\w+|phase[sd]?|slowly|staged?|small\w*|one by one|partial\w*|roll(?:ing|ed)?[- ]?out|subset)\b|청크|배치|점진|단계|천천히|나눠|나누|작게|소규모|비율|조금씩|일부/i,
  /\b(?:two|three|four|five|six|seven|several|multiple|\d+)[- ](?:\w+[- ])?(?:steps?|phases?|stages?|parts|releases|rounds|waves)\b|(?:여러|[두세네]|다섯|\d+) ?(?:단계|차례|번|릴리스|회차)|(?:나눠|나누어|순차)/i,
  /\b(?:roll(?:s|ed|ing)?[- ]?back\w*|revert\w*|undo|abort\w*|restor\w+|fall ?back|back(?:ing)? out)\b|롤백|되돌|복구|복원|원복/i,
  /\b(?:remov\w+|delet\w+|drop(?:s|ped|ping)?|retir\w+|deprecat\w+|clean(?:s|ed|ing)?[- ]?up|decommission\w*)\b|제거|삭제|정리|폐기/i,
  /\b(?:monitor\w*|alert\w*|metrics?|dashboard\w*|observ\w+|measur\w+|track\w*|benchmark\w*)\b|모니터|관측|관찰|알림|지표|측정|감시/i,
  /\b(?:review\w*|approv\w+|sign[- ]?off|feedback|critique\w*|peers?)\b|검토|리뷰|승인|의견/i,
  /\b(?:own(?:s|er|ers|ership)|responsib\w+|accountab\w+|decid\w+|decisions?|assign\w*)\b|담당|책임|결정|맡/i,
  /\b(?:document(?:s|ed|ing)?|written|templates?|checklists?|rfcs?|proposals?|specs?|specification\w*|runbooks?|playbooks?)\b|문서|양식|템플릿|체크리스트|제안서|명세/i,
  /\b(?:throttl\w+|paus\w+|postpon\w+|delay\w*|suspend\w*|rate[- ]limit\w*|back(?:s|ing)? off)\b|늦추|늦춤|멈추|멈춤|멈춘|미루|미룸|지연한|속도/i,
  /\b(?:dual\w*|parallel|simultaneous\w*|side by side|in sync)\b|이중|동시|양쪽|병행/i,
  /\b(?:automat\w+|scripts?|pipeline\w*|continuous\w*)\b|자동|스크립트|파이프라인/i,
  /\b(?:post-?mortems?|incidents?|blameless\w*|retrospectiv\w+|lessons?|root causes?)\b|사후|회고|사고|교훈/i,
  /\b(?:cut[- ]?over|swap\w*|switch\w*|promot\w+|failover)\b|컷오버|교체/i,
  /\b(?:plan(?:s|ned|ning)?|estimat\w+|schedul\w+|time ?lines?|scop(?:e|es|ing))\b|계획|일정|추정|범위/i,
  /\b(?:encrypt\w*|permissions?|access control|least privilege|secrets?|credential\w*|authenti\w+|authoriz\w+)\b|암호|권한|인증|비밀/i,
  /\b(?:users?|customers?|stakeholders?|interview\w*|survey\w*|usability)\b|사용자|고객|인터뷰|설문/i,
];
const COMMON = new Set('that this with from your will have when they them then than into also more most each such only some been being were what which while where there their these those after before about over under other using used uses make makes made need needs must should could would does very just like same many much even once here because between through during first every'.split(' '));
const ORDERS = /^(?:first|always|never|then|finally|use|run|make|do|keep|build|try|test|write|ask|check|start|you|each|every|all|for each)\b|\b(?:should|must|need to|recommend\w*|we|before)\b|(?:한다|하십시오|하세요|합니다)[.]?$/i;
const PAIRS = 10, IN_TABLE = 7, PER_ROW = 3, PER_GROUP = 2; // 한 번에 견줄 짝, 그 가운데 표의 줄끼리 먼저 두는 것, 관행 하나에, 그 가운데 한 그룹에서
// 단계적 출시와 되돌리기는 순서로도 검증으로도 적고, 통과 기준은 품질로도 검증으로도 적는다
const NEAR = [['작업 순서', '검토와 검증'], ['품질 기준', '검토와 검증']];

const letters = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const cleaned = (s) => s.replace(/\[([^\]]*)\]\([^()\s]*\)/g, '$1').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
const isPassage = (s) => s.length <= 400 && !/[:?]$/.test(s) && s.split(' ').length >= (/[가-힣]/.test(s) ? 4 : 6);

// 쪽에서 구절로 옮길 만한 문장. 목록의 줄은 저마다 한 문장으로 본다
export function passages(page) {
  const items = page.replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/gm, '\n\n');
  return [...new Set(items.split(/(?<=[.!?。]["\u201d)]?)\s+|\n\s*\n/).map(cleaned).filter(isPassage))];
}

const wordsIn = (s) => new Set((s.toLowerCase().match(/[a-z][a-z-]{3,}/g) ?? []).filter((w) => !COMMON.has(w)).map((w) => w.replace(/(?:ing|ies|ed|es|s)$/, '')));
const marked = (d) => ({ ...d, keys: [...WORK.flatMap((w, i) => (w.test(`${d.name ?? ''} ${d.quote}`) ? [i] : [])), ...wordsIn(d.quote)] });

// 드문 것이 겹칠수록 높다. 일의 종류가 하나도 겹치지 않으면 0
function closeness(a, b, rarity) {
  const both = a.keys.filter((k) => b.keys.includes(k)), kinds = (d) => d.keys.filter(Number.isInteger).length;
  if (!both.some(Number.isInteger)) return 0;
  const sum = both.reduce((n, k) => n + rarity(k) * (Number.isInteger(k) ? 1 : 0.35), 0);
  return (sum / Math.sqrt((1 + kinds(a)) * (1 + kinds(b)))) * (ORDERS.test(b.quote) ? 1.25 : 1) * (b.name ? 1.25 : 1);
}

// 두 줄의 관점이 같으면 2, 가까우면 1
function kinship({ views: a = [] }, { views: b = [] }) {
  if (a.some((v) => b.includes(v))) return 2;
  return NEAR.some(([x, y]) => (a.includes(x) && b.includes(y)) || (a.includes(y) && b.includes(x))) ? 1 : 0;
}

function rarityIn(all) {
  const seen = new Map();
  for (const d of all) for (const k of d.keys) seen.set(k, (seen.get(k) ?? 0) + 1);
  return (k) => Math.log((all.length + 1) / (seen.get(k) + 0.5));
}

// 앞에서부터 max 개가 찰 때까지. 관행 하나와 그룹 하나에 몰리지 않게 한다
function take(scored, max) {
  const out = [];
  for (const { a, b } of scored) {
    const near = out.filter((p) => p.includes(a));
    if (out.length < max && near.length < PER_ROW && near.filter((p) => p.some((d) => d !== a && d.group === b.group)).length < PER_GROUP && out.filter((p) => p.includes(b)).length < PER_ROW) out.push([a, b]);
  }
  return out;
}

// 이미 적은 관행끼리 먼저 견준다. 그룹마다 제 글의 세부대로 이름을 지어, 낱말로는 겹치지 않는 두 줄이 넓게 보면 같은 일인 결과가 되풀이되었다.
// 그래서 공통 관행이 하나도 없으면, 관점이 같거나 가까운 줄끼리는 겹치는 낱말이 없어도 짝으로 낸다. 남은 자리는 받은 원문의 구절과, 관점이 먼 줄로 채운다
// rows: 표의 줄 [{ name, group, quote, views, ... }], pages: [{ group, url, text }]. read: 이미 읽어 다시 내지 않을 구절. wide: 겹치는 낱말이 없는 줄끼리도 냄
// [[표의 줄, 다른 그룹의 줄이나 { group, url, quote }]]
export function findPairs(rows, pages, read = [], wide = true) {
  const quoted = rows.map((r) => letters(r.quote)), old = [...quoted, ...read.map(letters)].filter(Boolean);
  const fresh = (quote) => { const q = letters(quote); return !old.some((r) => r.includes(q) || q.includes(r)); };
  const mine = rows.filter((r, i) => quoted.indexOf(quoted[i]) === i).map(marked);
  const theirs = pages.flatMap(({ group, url, text }) => passages(text).filter(fresh).map((quote) => marked({ group, url, quote })));
  const has = (name, group) => rows.some((r) => r.name === name && r.group === group); // 이미 같은 이름으로 묶인 그룹
  const scored = (others, rarity) => mine.flatMap((a, i) => [...mine.slice(i + 1), ...others].filter((b) => b.group !== a.group && !has(a.name, b.group))
    .map((b) => ({ a, b, kin: kinship(a, b), score: closeness(a, b, rarity) }))).sort((x, y) => y.score - x.score);
  const first = take(scored([], rarityIn(mine)).filter((p) => p.kin && (wide || p.score > 0)).sort((x, y) => y.kin - x.kin), IN_TABLE);
  const rest = scored(theirs, rarityIn([...mine, ...theirs])).filter(({ a, b, score }) => score > 0 && !first.some((p) => p.includes(a) && p.includes(b)));
  return [...first, ...take(rest, PAIRS - first.length)].map((pair) => pair.map(({ keys, ...d }) => d));
}

// ---------- 못 찾았다는 방법 ----------

// "세 그룹 본문에서 확인 안 됨" 이라고 적은 방법이 받은 본문 셋에 모두 있던 결과가 있었다. 방법의 이름만 떠올리고 다른 말로는 찾지 않았다.
// 그래서 그 일을 부르는 다른 말을 여럿 적게 하고, 그 말들을 받은 글에서 스크립트가 찾는다
const HITS = 5; // 방법 하나에 보이는 줄
const LINE = 600; // 문장 부호가 없어 이보다 긴 덩이는 줄이나 낱말 자리에서 나눈다. 버리면 0건이라고 잘못 센다
const FILLER = new Set(['the', 'and', 'for', 'with', 'from', 'into']);

// 낱말의 끝바꿈을 뗀 것. batches 와 batch, copying 과 copies 와 copy 가 같아진다
const rootOf = (w) => w.replace(/(?<=[a-z]{3})(?:ing|ied|ies|ed|es|s)$/, '').replace(/(?<=[a-z]{2})[ey]$/, '').replace(/([b-df-hj-np-tv-z])\1$/, '$1');
const rootsOf = (s) => [...new Set((s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => (w.length > 2 || /[^a-z]/.test(w)) && !FILLER.has(w)).map(rootOf))];

// words 가운데, 방법의 이름과 앞의 말에 없는 영어 낱말을 보태는 것들. "batch copy" 와 "copy in batches" 는 하나로 센다
export function otherWords(method, words) {
  const seen = new Set(rootsOf(method));
  return words.filter((w) => {
    const fresh = rootsOf(w).filter((r) => /^[a-z]/.test(r) && !seen.has(r));
    fresh.forEach((r) => seen.add(r));
    return fresh.length;
  });
}

function linesOf(page) {
  const items = page.replace(/^[ \t]*(?:[-*+]|\d+[.)]|#+)[ \t]+/gm, '\n\n').split(/(?<=[.!?。]["\u201d)]?)\s+|\n\s*\n/);
  const cut = (s) => (s.length > LINE ? s.split('\n').flatMap((l) => (l.length > LINE ? l.match(/[^]{1,400}(?:\s|$)|[^]{1,400}/g) : [l])) : [s]);
  return items.flatMap(cut).map(cleaned).filter((s) => s.split(' ').length >= (/[가-힣]/.test(s) ? 2 : 3));
}

// 받은 글에서 words 가운데 하나라도 낱말이 모두 든 줄. pages: [{ group, url, text }]
// { total: 모든 줄의 수, hits: 드문 말이 든 것부터, 쪽마다 하나씩 먼저 [{ group, url, quote, next: 제목 같은 줄이면 그 다음 줄 }] }
export function findWords(pages, words) {
  const wants = words.map((w) => ({ roots: rootsOf(w), flat: letters(w) })).filter((w) => w.roots.length), times = wants.map(() => 0), seen = new Set();
  const all = pages.flatMap(({ group, url, text }) => linesOf(text).flatMap((quote, i, list) => {
    const flat = letters(quote), roots = new Set(rootsOf(quote));
    const said = seen.has(flat) ? [] : wants.flatMap((w, k) => (w.roots.every((r) => roots.has(r)) || ((w.flat.length > 5 || /[^a-z\d]/.test(w.flat)) && flat.includes(w.flat)) ? [k] : []));
    seen.add(flat);
    said.forEach((k) => { times[k] += 1; });
    return said.length ? [{ group, url, quote, next: /[.!?。]["\u201d)]?$/.test(quote) ? '' : list[i + 1] ?? '', said }] : [];
  }));
  const score = (h) => h.said.reduce((n, k) => n + 1 / times[k], 0), sorted = [...all].sort((a, b) => score(b) - score(a));
  const first = sorted.filter((h, i) => sorted.findIndex((x) => x.url === h.url) === i);
  return { total: all.length, hits: [...first, ...sorted.filter((h) => !first.includes(h))].slice(0, HITS).map(({ said, ...h }) => h) };
}
