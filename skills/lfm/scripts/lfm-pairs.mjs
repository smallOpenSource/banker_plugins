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
  /\b(?:throttl\w+|paus\w+|postpon\w+|delay\w*|suspend\w*|defer\w*|hold(?:s|ing)? off|rate[- ]limit\w*|back(?:s|ing)? off)\b|보류|늦추|늦춤|멈추|멈춤|멈춘|미루|미룸|지연한|속도/i,
  /\b(?:dual\w*|parallel|simultaneous\w*|side by side|in sync)\b|이중|동시|양쪽|병행/i,
  /\b(?:automat\w+|scripts?|pipeline\w*|continuous\w*)\b|자동|스크립트|파이프라인/i,
  /\b(?:post-?mortems?|incidents?|blameless\w*|retrospectiv\w+|lessons?|root causes?)\b|사후|회고|사고|교훈/i,
  /\b(?:cut[- ]?over|swap\w*|replac(?:e[sd]?|ing)|switch\w*|promot\w+|failover)\b|컷오버|교체/i,
  /\b(?:plan(?:s|ned|ning)?|estimat\w+|schedul\w+|time ?lines?|scop(?:e|es|ing))\b|계획|일정|추정|범위/i,
  /\b(?:encrypt\w*|permissions?|access control|least privilege|secrets?|credential\w*|authenti\w+|authoriz\w+)\b|암호|권한|인증|비밀/i,
  /\b(?:depend(?:s|ed|ing|en\w+)?|rel(?:y|ies|ied|ying)|obsolete|outdated|legacy|no longer|backwards?[- ]compat\w*)\b|의존|호환|더는|더 이상/i, // 아직 기대는 것이 있는 동안의 순서
  /\b(?:users?|customers?|stakeholders?|interview\w*|survey\w*|usability)\b|사용자|고객|인터뷰|설문/i,
];
const COMMON = new Set('that this with from your will have when they them then than into also more most each such only some been being were what which while where there their these those after before about over under other using used uses make makes made need needs must should could would does very just like same many much even once here both because between through during first every'.split(' '));
const ORDERS = /^(?:first|always|never|then|finally|use|run|make|do|keep|build|try|test|write|ask|check|start|you|each|every|all|for each)\b|\b(?:should|must|need to|recommend\w*|we|before)\b|(?:한다|하십시오|하세요|합니다)[.]?$/i;
const PAIRS = 10, IN_TABLE = 7, PER_ROW = 3, PER_GROUP = 2, ASIDES = 2; // 한 번에 견줄 짝, 그 가운데 표의 줄끼리 먼저 두는 것, 관행 하나에, 그 가운데 한 그룹에서, 실패나 품질 기준의 줄이 든 것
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
    const near = out.filter((p) => p.includes(a)), beside = (p) => p.some((d) => d.aside);
    if (beside([a, b]) && out.filter(beside).length >= ASIDES) continue;
    if (out.length < max && near.length < PER_ROW && near.filter((p) => p.some((d) => d !== a && d.group === b.group)).length < PER_GROUP && out.filter((p) => p.includes(b)).length < PER_ROW) out.push([a, b]);
  }
  return out;
}

// 이미 적은 관행끼리 먼저 견준다. 그룹마다 제 글의 세부대로 이름을 지어, 낱말로는 겹치지 않는 두 줄이 넓게 보면 같은 일인 결과가 되풀이되었다.
// 그래서 공통 관행이 하나도 없으면, 관점이 같거나 가까운 줄끼리는 겹치는 낱말이 없어도 짝으로 낸다. 남은 자리는 받은 원문의 구절과, 관점이 먼 줄로 채운다
// rows: 표의 줄 [{ name, group, quote, views, aside: 실패나 품질 기준의 줄이라 일의 종류가 둘 이상 겹칠 때만 냄, ... }], pages: [{ group, url, text }]. read: 이미 읽어 다시 내지 않을 구절. wide: 겹치는 낱말이 없는 줄끼리도 냄
// [[표의 줄, 다른 그룹의 줄이나 { group, url, quote }]]
export function findPairs(rows, pages, read = [], wide = true) {
  const quoted = rows.map((r) => letters(r.quote)), old = [...quoted.filter((_, i) => !rows[i].aside), ...read.map(letters)].filter(Boolean);
  const fresh = (quote) => { const q = letters(quote); return !old.some((r) => r.includes(q) || q.includes(r)); };
  const mine = rows.filter((r, i) => quoted.indexOf(quoted[i]) === i).map(marked);
  const theirs = pages.flatMap(({ group, url, text }) => passages(text).filter(fresh).map((quote) => marked({ group, url, quote })));
  const has = (name, group) => rows.some((r) => r.name === name && r.group === group); // 이미 같은 이름으로 묶인 그룹
  const scored = (own, others, rarity) => own.flatMap((a, i) => [...own.slice(i + 1), ...others].filter((b) => b.group !== a.group && !has(a.name, b.group))
    .map((b) => ({ a, b, kin: kinship(a, b), kinds: a.keys.filter((k) => Number.isInteger(k) && b.keys.includes(k)).length, score: closeness(a, b, rarity) }))).sort((x, y) => y.score - x.score);
  // 일의 종류가 둘 이상 겹치는 줄끼리는 관점과 표가 달라도 먼저 낸다
  const rank = (p) => (p.kinds > 1 ? 3 : p.a.aside || p.b.aside ? 0 : p.kin);
  const first = take(scored(mine, [], rarityIn(mine)).filter((p) => rank(p) && (wide || p.score > 0)).sort((x, y) => rank(y) - rank(x)), IN_TABLE);
  const main = mine.filter((r) => !r.aside), taken = first.flat().map((d) => letters(d.quote)), others = theirs.filter((d) => !taken.includes(letters(d.quote)));
  const rest = scored(main, others, rarityIn([...main, ...others])).filter(({ a, b, score }) => score > 0 && !first.some((p) => p.includes(a) && p.includes(b)));
  return [...first, ...take(rest, PAIRS - first.length)].map((pair) => pair.map(({ keys, aside, ...d }) => d));
}

// 한 그룹의 고유 관행이라 적은 일을 다른 그룹의 받은 글도 말하는지. "새 표와 옛 표에 함께 기록" 을 한 그룹만의 것으로 둔 결과가 있었다. 받아 둔 다른 그룹의 글에 "Write to both tables" 가 있었으나 표로 옮기지 않았고, 짧은 목록 줄이라 위의 짝에도 들지 못했다.
// 분야의 낱말을 정해 두지 않고, 그 줄의 원문 구절에 있는 낱말이 드물게 겹치는 줄을 찾는다. 관행과 그룹마다 가장 가까운 한 줄만 낸다
const TWINS = 5, TWIN_NEAR = 0.3, STEP_WORTH = 0.7; // 보이는 수의 끝, 짝으로 볼 만큼 겹치는 정도(0 부터 1), 짧은 단계의 겹침에 매기는 값
const CODE = /[={};$<>\\]|":/;
const STEPS = 3, RUN = 8; // 단계의 목록으로 볼 잇단 짧은 줄의 수, 하나로 묶는 끝
// 쪽에서 잇달아 나오는 짧은 줄의 묶음 [[줄]]. "Create a new table / Write to both tables / Move reads ..." 는 한 줄만 보아서는 무슨 절차인지 모른다
export function stepsOf(page) {
  const runs = [[]];
  for (const line of page.split(/\r?\n/).filter((l) => l.trim())) {
    const quote = cleaned(line.replace(MARK, '')), size = quote.split(' ').length;
    if (size > 1 && size <= TITLE && !/[.:?!,|]$/.test(quote) && !CODE.test(quote)) runs[runs.length - 1].push(quote); else runs.push([]);
  }
  return runs.flatMap((r) => Array.from({ length: Math.ceil(r.length / RUN) }, (_, i) => r.slice(i * RUN, (i + 1) * RUN))).filter((r) => r.length >= STEPS);
}
// 견줄 것들: 단계의 목록은 " ... " 로 이은 하나로, 나머지는 한 줄씩
function unitsOf({ group, url, text }) {
  const steps = stepsOf(text), listed = new Set(steps.flat()), alone = [...new Set(linesOf(text))].filter((s) => s.length <= 400 && !listed.has(s) && !CODE.test(s) && !/\?$/.test(s));
  return [...steps, ...alone.map((s) => [s])].map((s) => ({ group, url, quote: s.join(' ... '), roots: rootsOf(s.join(' ')), steps: s.length > 1 ? s.map(rootsOf) : [] }));
}
// rows: 고유 관행의 줄, read: 이미 옮겼거나 읽은 구절. [[표의 줄, { group, url, quote }]]
export function findTwins(rows, pages, read = []) {
  const old = [...rows.map((r) => r.quote), ...read].map(letters).filter(Boolean), used = (quote) => { const q = letters(quote); return old.some((r) => r.includes(q) || q.includes(r)); };
  const lines = pages.flatMap(unitsOf);
  const mine = rows.map((r) => ({ row: r, roots: rootsOf(r.quote) })), times = new Map();
  for (const { roots } of [...lines, ...mine]) for (const r of roots) times.set(r, (times.get(r) ?? 0) + 1);
  const weigh = (roots) => roots.reduce((n, r) => n + Math.log((lines.length + mine.length + 1) / times.get(r)) ** 2, 0);
  const shared = (a, b, whole) => { const both = a.filter((r) => b.includes(r)); return both.length > 1 ? weigh(both) / whole : 0; };
  // 목록은 그 가운데 한 단계의 낱말이 구절에 얼마나 있는지로, 한 줄은 두 글이 서로 얼마나 겹치는지로 본다
  const near = (a, b) => (b.steps.length ? Math.max(...b.steps.map((s) => shared(s, a, weigh(s) / STEP_WORTH))) : shared(a, b.roots, Math.sqrt(weigh(a) * weigh(b.roots))));
  const found = mine.flatMap(({ row, roots }) => [...new Set(lines.map((l) => l.group))].filter((g) => g !== row.group).flatMap((g) => lines.filter((l) => l.group === g && !used(l.quote))
    .map((l) => ({ row, line: l, score: near(roots, l) })).sort((a, b) => b.score - a.score).slice(0, 1))).filter((f) => f.score >= TWIN_NEAR).sort((a, b) => b.score - a.score);
  return found.slice(0, TWINS).map(({ row, line: { group, url, quote } }) => [row, { group, url, quote }]);
}

// 고유 관행마다 그 이름의 말로 다른 그룹의 받은 글 전체에서 가장 가까운 줄을 찾는다. "배치로 나눠 이관" 을 한 그룹의 것으로 두었으나 받은 다른 글에 "performed in small chunks of data" 가 있던 결과가 있었다(269w).
// 옮긴 구절("spread the work over a longer time period")에는 배치라는 말이 없어 위의 짝으로는 찾지 못한다. 이름은 한글이고 글은 영어라 두 언어의 말을 나란히 둔다. 어느 일에나 쓰는 말만 두고 분야의 낱말은 넣지 않는다
const TERMS = [
  [/배치|청크|묶음|조금씩|잘게|작은 ?단위/, /\b(?:batch|chunk)\w*|\bsmall\w* (?:pieces|parts|steps|groups|amounts|portions|increments)\b|\bat a time\b/i],
  [/나눠|나누|나눔|나눈|쪼개|분할/, /\b(?:split|divid|chunk|batch|spread|separat|phase|stage|increment)\w*|\b(?:two|three|four|five|multiple|several|\d) (?:\w+ )?(?:steps|parts|releases)\b/i],
  [/단계|차례|순차|점진|서서히|천천히|비율|일부/, /\b(?:phase|gradual|slowly|ramp|percentage|canar|subset|stage|increment)\w*|\bone (?:by one|at a time)\b|\b(?:two|three|four|five|multiple|several|\d) (?:\w+ )?(?:steps|releases)\b/i],
  [/복사|복제|사본|백필|채우/, /\b(?:cop(?:y|ies|ied|ying)|duplicat\w+|backfill\w*|clon(?:e|ed|ing))\b/i],
  [/이관|옮[기긴길김겨]|이동|적재/, /\b(?:migrat|transfer|mov(?:e|es|ed|ing)\b|import|transition)\w*|\b(?:cop(?:y|ies|ied|ying)|backfill\w*)\b/i],
  [/함께|동시|양쪽|이중|병행|나란히/, /\bboth\b|\b(?:dual|simultaneous|parallel)\w*|\bside by side\b|\bin sync\b|\bat the same time\b/i],
  [/비교|대조|일치|맞는지|견주/, /\b(?:compar|match|consisten|inconsisten|reconcil|identical|discrepan|mismatch)\w*/i],
  [/확인|검증|점검|검사/, /\b(?:verif|validat|confirm|inspect)\w*|\bcheck(?:s|ed|ing)?\b|\bmake sure\b/i],
  [/시험|테스트|리허설|연습|예행|실험|모의/, /\b(?:test|rehears|experiment|simulat|pilot)\w*|\btrial\b|\bdry[- ]run\w*|\bno-?op\b|\bstaging\b|\bproof of concept\b/i],
  [/되돌|롤백|복구|복원|원복/, /\broll(?:s|ed|ing)?[- ]?back\w*|\b(?:revert|undo|restor|abort)\w*|\bfall back\b|\bback out\b/i],
  [/삭제|제거|정리|지[우운울움워]|폐기/, /\b(?:remov|delet|drop|retir|deprecat|decommission)\w*|\bclean(?:s|ed|ing)?[- ]?up\b/i],
  [/교체|바꿔치|전환|컷오버/, /\b(?:swap|replac|switch)\w*|\bcut[- ]?over\b|\bfailover\b/i],
  [/읽기/, /\breads?\b|\breading\b/i],
  [/쓰기|기록/, /\bwrit(?:e|es|ing|ten)\b|\brecord(?:s|ed|ing)?\b/i],
  [/멈[추춘출춤춰]|보류|미[루룬룰룸뤄]|늦[추춘출춤춰]|조절|제한/, /\b(?:throttl|paus|postpon|delay|suspend|defer|limit)\w*|\bhold(?:s|ing)? off\b|\bslow(?:s|ed|ing)? down\b/i],
  [/모니터|관측|관찰|감시|지표|측정|알림/, /\b(?:monitor|metric|measur|observ|alert|dashboard|track|benchmark)\w*/i],
  [/검토|리뷰|승인|의견/, /\b(?:review|approv|feedback|critique)\w*|\bsign[- ]?off\b/i],
  [/담당|책임|결정|맡/, /\b(?:owner|responsib|accountab|decid|decision|assign)\w*/i],
  [/문서|양식|템플릿|체크리스트|제안서|명세/, /\b(?:document|template|checklist|proposal|runbook|playbook|specification)\w*|\brfcs?\b|\bwritten\b/i],
  [/자동|스크립트|파이프라인/, /\b(?:automat|script|pipeline|continuous)\w*/i],
  [/회고|사후|교훈|사고/, /\bpost-?mortem\w*|\b(?:incident|blameless|retrospectiv|lesson)\w*|\broot cause\w*/i],
  [/사용자|고객|인터뷰|설문/, /\b(?:user|customer|stakeholder|interview|survey)\w*/i],
  [/작게|작은|소규모/, /\b(?:small|minimal|tiny)\w*/i],
  [/먼저|미리|앞서|사전|전에/, /\b(?:first|before|beforehand|early|prior)\b|\bin advance\b|\bup front\b/i],
  [/계획|일정|추정|범위/, /\b(?:plan|estimat|schedul|scop)\w*|\btime ?lines?\b/i],
  [/명시|기본|옵션/, /\b(?:explicit|option|default|flag)\w*/i],
];
const KIN = 8, KIN_EACH = 2, KIN_NEAR = 0.6, ASIDE = 0.5; // 한 번에 낼 수, 관행 하나에, 이름의 말 가운데 줄에 있어야 하는 만큼(그 말과 구절의 낱말을 합쳐 둘은 겹쳐야 함), 옵션을 설명하는 줄의 값
const OPTION = /\b(?:this|that|the) options?\b/i;
// 글이 말하는 일의 종류들(TERMS 의 번호). 한국어와 영어로 적은 같은 일은 번호가 같다
export const kindsIn = (s) => TERMS.flatMap((pair, i) => (pair.some((w) => w.test(s)) ? [i] : []));
// 한 구절에 여러 단계를 이어 옮긴 관행과, 단계 둘 이상이 그 구절과 낱말을 나누는 다른 그룹의 목록. "이중 쓰기, 읽기 전환, 쓰기 전환, 옛 데이터 제거" 를 한 그룹의 것으로 두었으나 받은 다른 글에 같은 절차가 목록으로 있던 결과가 있었다(270mx).
// 위의 짝은 목록의 한 단계만 구절 전체와 견주므로, 단계를 여럿 이어 옮긴 긴 구절에서는 겹치는 정도가 낮아 놓친다. 소문자로 여는 줄이 있으면 줄을 접어 적은 문단이다
const stepKin = (rows, pages, fresh) => rows.flatMap((row) => [...new Set(pages.map((p) => p.group))].filter((g) => g !== row.group)
  .flatMap((g) => findSteps(pages.filter((p) => p.group === g), [row.quote])).filter((l) => fresh(l.quote) && !l.quote.split(' ... ').some((s) => /^[a-z]/.test(s))).map(({ group, url, quote }) => [row, { group, url, quote }]));
// rows: 고유 관행의 줄 [{ name, group, quote }], read: 이미 옮겼거나 읽은 구절. [[표의 줄, { group, url, quote }]]. 단계의 목록을 먼저, 그다음은 관행마다 하나씩 낸다
export function findKin(rows, pages, read = []) {
  const old = [...rows.map((r) => r.quote), ...read].map(letters).filter(Boolean), fresh = (quote) => { const q = letters(quote); return !old.some((r) => r.includes(q) || q.includes(r)); };
  const lines = pages.flatMap(({ group, url, text }) => passages(text).filter((q) => !CODE.test(q) && fresh(q)).map((quote) => ({ group, url, quote, words: wordsIn(quote), terms: kindsIn(quote) })));
  const rarity = (has) => Math.log((lines.length + 1) / (lines.filter(has).length + 0.5)), sum = (list) => list.reduce((n, [, r]) => n + r, 0);
  const near = (row) => {
    const terms = kindsIn(row.name).map((t) => [t, rarity((l) => l.terms.includes(t))]), said = [...wordsIn(row.quote)].map((w) => [w, rarity((l) => l.words.has(w))]), whole = sum(terms);
    const found = lines.filter((l) => l.group !== row.group).map((line) => {
      const both = terms.filter(([t]) => line.terms.includes(t)), beside = said.filter(([w]) => line.words.has(w)), hit = sum(both);
      return { row, line, hit, count: both.length + beside.length, score: (hit + sum(beside) / 4) * (OPTION.test(line.quote) ? ASIDE : 1) / whole };
    }).filter((f) => f.hit > 0 && f.count > 1 && f.hit >= KIN_NEAR * whole).sort((a, b) => b.score - a.score || a.line.quote.length - b.line.quote.length);
    return found.filter((f, i) => found.findIndex((x) => x.line.group === f.line.group) === i).slice(0, KIN_EACH);
  };
  const all = rows.map(near), turns = Array.from({ length: KIN_EACH }, (_, n) => all.flatMap((f) => f.slice(n, n + 1)).sort((a, b) => b.score - a.score));
  return [...stepKin(rows, pages, fresh), ...turns.flat().map(({ row, line: { group, url, quote } }) => [row, { group, url, quote }])].slice(0, KIN);
}

// 받은 글의 단계 목록 가운데, 둘 이상의 단계가 표의 구절(quotes)과 낱말을 나누는 것 하나. 없으면 빈 배열
// 방법의 이름을 쓰지 않고 절차만 적은 글은 다른 말로도 찾지 못한다. "expand contract" 를 못 찾았다는 결과가 받은 글에 그 절차가 목록으로 있었다
export function findSteps(pages, quotes) {
  const said = quotes.map(rootsOf), known = (step) => { const own = rootsOf(step); return said.some((q) => own.filter((r) => q.includes(r)).length > 1); };
  const lists = pages.flatMap(({ group, url, text }) => stepsOf(text).map((s) => ({ group, url, quote: s.join(' ... '), count: s.filter(known).length }))).filter((l) => l.count > 1);
  const [best] = lists.sort((a, b) => b.count - a.count);
  return best ? [{ group: best.group, url: best.url, quote: best.quote, next: '' }] : [];
}

// rows 와 같은 일을 말할 만한 쪽의 문장 가운데 가까운 것부터 셋. used: 이미 옮긴 구절
export function sayAlike(rows, pages, used = []) {
  const old = used.map(letters), mine = rows.map(marked);
  const theirs = pages.flatMap(({ group, url, text }) => passages(text).filter((s) => !old.some((q) => q.includes(letters(s)) || letters(s).includes(q))).map((quote) => marked({ group, url, quote })));
  const rarity = rarityIn([...mine, ...theirs]), score = (d) => Math.max(...mine.map((r) => closeness(r, d, rarity)));
  return theirs.map((d) => [score(d), d]).filter(([n]) => n > 0).sort((a, b) => b[0] - a[0]).slice(0, 3).map(([, { group, url, quote }]) => ({ group, url, quote }));
}

// ---------- 못 찾았다는 방법 ----------

// "세 그룹 본문에서 확인 안 됨" 이라고 적은 방법이 받은 본문 셋에 모두 있던 결과가 있었다. 방법의 이름만 떠올리고 다른 말로는 찾지 않았다.
// 그래서 그 일을 부르는 다른 말을 여럿 적게 하고, 그 말들을 받은 글에서 스크립트가 찾는다
const HITS = 5; // 방법 하나에 보이는 줄
const RARE = 0.02; // 한 낱말로 찾을 때, 받은 글의 줄 가운데 이보다 많이 나오는 낱말은 뒤로 미룬다. 짧은 글에서는 FLOOR 줄까지 본다
const FLOOR = 5;
const KEPT = 2; // 그런 줄에 남겨 두는 자리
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

// 한 줄도 걸리지 않은 여러 낱말의 말에 든 드문 낱말들 [{ word, roots, flat: '' }]. "batch backfill" 로만 찾아 0건이라 적은 글에 "backfill missing data" 가 있었다.
// 줄이 많이 걸리는 낱말(table, update)은 방법을 가리키지 않으므로 뺀다. 그런 낱말뿐이면 0건이라 하지 않고 가장 드문 것 하나로 찾는다
function rareWords(lines, wants, idle) {
  const whole = new Set(wants.filter((w) => w.roots.length === 1).flatMap((w) => w.roots)), alone = new Map();
  for (const w of idle) for (const word of w.word.toLowerCase().match(/[a-z][a-z\d]{3,}/g) ?? []) if (!COMMON.has(word) && !whole.has(rootOf(word))) alone.set(rootOf(word), word);
  const found = [...alone].map(([root, word]) => ({ word, roots: [root], flat: '', count: lines.filter((l) => l.roots.has(root)).length })).filter((w) => w.count > 0).sort((a, b) => a.count - b.count);
  const rare = found.filter((w) => w.count <= Math.max(FLOOR, lines.length * RARE));
  return rare.length ? rare : found.slice(0, 1);
}

// 드문 말이 든 것부터, 쪽마다 하나씩 먼저. lines: [{ url, quote, said: 든 말들 }]
function ranked(lines, wants) {
  const times = new Map(wants.map((w) => [w, lines.filter((l) => l.said.includes(w)).length]));
  const score = (l) => l.said.reduce((n, w) => n + 1 / times.get(w), 0), sorted = [...lines].sort((a, b) => score(b) - score(a));
  const first = sorted.filter((l, i) => sorted.findIndex((x) => x.url === l.url) === i);
  return [...first, ...sorted.filter((l) => !first.includes(l))];
}

// 낱말마다 돌아가며 한 줄씩. 한 낱말의 줄이 자리를 다 차지하지 않게 한다
function inTurn(lines, wants) {
  const out = [];
  for (let size = -1; size < out.length && out.length < HITS;) {
    size = out.length;
    for (const w of wants) out.push(...lines.filter((l) => l.said.includes(w) && !out.includes(l)).slice(0, 1));
  }
  return out;
}

// 받은 글에서 words 가운데 하나라도 낱말이 모두 든 줄. alone 이면 그 말들의 드문 낱말 하나만 든 줄도 찾아 적어도 KEPT 자리에 둔다. pages: [{ group, url, text }]
// { total: 모든 줄의 수, alone: 줄을 찾은 낱말들, hits: [{ group, url, quote, next: 제목 같은 줄이면 그 다음 줄 }] }
export function findWords(pages, words, alone = false) {
  const wants = words.map((word) => ({ word, roots: rootsOf(word), flat: letters(word) })).filter((w) => w.roots.length), seen = new Set();
  const lines = pages.flatMap(({ group, url, text }) => linesOf(text).map((quote, i, list) => ({ group, url, quote, flat: letters(quote), roots: new Set(rootsOf(quote)), next: /[.!?。]["\u201d)]?$/.test(quote) ? '' : list[i + 1] ?? '' })))
    .filter((l) => !seen.has(l.flat) && seen.add(l.flat));
  const has = (l, w) => w.roots.every((r) => l.roots.has(r)) || ((w.flat.length > 5 || /[^a-z\d]/.test(w.flat)) && l.flat.includes(w.flat));
  const saying = (list) => lines.flatMap((l) => { const said = list.filter((w) => has(l, w)); return said.length ? [{ ...l, said }] : []; });
  const whole = saying(wants), idle = wants.filter((w) => !whole.some((l) => l.said.includes(w))), rare = alone ? rareWords(lines, wants, idle) : [], more = saying(rare).filter((l) => !whole.some((x) => x.flat === l.flat));
  const hits = [...ranked(whole, wants).slice(0, HITS - Math.min(KEPT, more.length)), ...inTurn(ranked(more, rare), rare)].slice(0, HITS).map(({ group, url, quote, next }) => ({ group, url, quote, next }));
  return { total: whole.length + more.length, alone: rare.filter((w) => more.some((l) => l.said.includes(w))).map((w) => w.word), hits };
}

const TITLE = 14, TITLES = 2, NAMES = 3; // 제목이나 목록의 줄로 볼 낱말 수의 끝, 방법 하나에 보이는 수, 방법의 이름으로 볼 앞의 말. 뒤의 말은 수를 채운 것(rollback 에 postpone)일 수 있다
const MARK = /^[ \t]*(?:#{1,6}|[-*+]|\d+[.)])[ \t]+/;

// 쪽의 절 제목과 목록의 줄 [{ quote, before, next }]. HTML 에서 온 글은 표시가 없어, 위아래가 빈 짧은 줄을 그것으로 본다.
// 그런 줄이 문장으로 끝나면 이웃한 줄도 짧을 때만 목록이다. 아니면 한 문장짜리 문단이다
function titlesOf(page) {
  const blocks = [], lines = page.split(/\r?\n/), blank = (l) => !l?.trim();
  lines.forEach((line, i) => {
    if (blank(line)) return;
    const quote = cleaned(line.replace(MARK, '')), heading = /^[ \t]*#/.test(line), marked = MARK.test(line), whole = blank(lines[i + 1]) || MARK.test(lines[i + 1]);
    blocks.push({ quote, short: Boolean(quote) && quote.split(' ').length <= TITLE && (heading || (whole && (marked || blank(lines[i - 1])))), listed: marked || !/[.!]$/.test(quote) });
  });
  const beside = (i, step) => (blocks[i + step]?.quote ?? '').slice(0, 200);
  return blocks.flatMap(({ quote, short, listed }, i) => (short && (listed || blocks[i - 1]?.short || blocks[i + 1]?.short) && !/\?$|[={};$<>\\]|":/.test(quote)
    ? [{ quote, before: beside(i, -1), next: beside(i, 1) }] : []));
}

// quote 가 쪽의 절 제목이면 그 바로 아래 문단의 문장 셋까지, 아니면 빈 배열. "Part 1: Dual writing" 이 근거 표의 구절로 나간 답이 있었다.
// 표시가 없는 글에서는 앞이 문장으로 끝나고 바로 뒤에 본문이 오는 짧은 줄만 제목으로 본다. 목록의 줄("Write to both tables")은 구절로 쓸 수 있다
export function underTitle(page, quote) {
  const lines = page.split(/\r?\n/), want = letters(quote), ends = (s) => /[.!?。]["\u201d)]?$/.test(s), isLine = (l) => l?.trim();
  if (!want || ends(quote.trim()) || quote.split(' ').length > TITLE || /:$|[={};$<>\\]|":/.test(quote)) return [];
  for (const [i, line] of lines.entries()) {
    const heading = /^[ \t]*#{1,6}[ \t]/.test(line);
    if (letters(cleaned(line.replace(MARK, ''))) !== want || (!heading && (MARK.test(line) || isLine(lines[i - 1]) || isLine(lines[i + 1])))) continue;
    const said = passages(lines.slice(i + 1).join('\n').trim().split(/\n\s*\n/)[0]).filter(ends);
    if (said.length && (heading || ends(cleaned(lines.slice(0, i).filter(isLine).pop() ?? '.')))) return said.slice(0, 3);
  }
  return [];
}

// 절 제목이나 목록의 줄 가운데 방법의 이름이 든 것. 쪽마다 하나씩 먼저, 이름만 있는 제목과 명령은 뒤로. [{ group, url, quote, before, next }]
export function findTitles(pages, words) {
  const wants = words.slice(0, NAMES).map((word) => ({ roots: rootsOf(word), flat: letters(word) })).filter((w) => w.roots.length && w.flat.length > 2), seen = new Set();
  const says = (quote) => { const roots = new Set(rootsOf(quote)), flat = letters(quote); return wants.some((w) => w.roots.every((r) => roots.has(r)) || (w.flat.length > 5 && flat.includes(w.flat))); };
  const all = pages.flatMap(({ group, url, text }) => titlesOf(text).map((t) => ({ group, url, ...t }))).filter((t) => says(t.quote) && !seen.has(letters(t.quote)) && seen.add(letters(t.quote)));
  const bare = (t) => t.quote.split(' ').length <= 2 || /:\/\/|(?:^|\s)--/.test(t.quote), sorted = [...all.filter((t) => !bare(t)), ...all.filter(bare)];
  const first = sorted.filter((t, i) => sorted.findIndex((x) => x.url === t.url) === i);
  return [...first, ...sorted.filter((t) => !first.includes(t))].slice(0, TITLES);
}
