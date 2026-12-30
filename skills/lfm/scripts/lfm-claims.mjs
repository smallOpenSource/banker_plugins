// 적용 항목에 적은 "그것은 X 에만 있다", "X 는 Y 만 지원한다", "X 에는 없다" 를 찾아, 받쳐 주는 구절이 있는지 본다. 의존성 없음, Node 16.7 이상.
// "이 제어는 MySQL 용 gh-ost 류에만 있으므로" 를 까닭으로 적은 결과가 있었다. 연 쪽 어디에도 없는 말이고 사실도 아니었다.
// 이 작업의 사정("팀이 5명뿐", "이 작업에는 프록시가 없음")은 자료로 확인할 것이 아니므로, 도구나 제품의 이름을 두고 한 말만 본다.
const NAME = String.raw`[A-Za-z][\w.+-]*`;
const KIND = String.raw`(?: ?(?:\([^()]*\)|류|계열|용|쪽|방식|도구|제품|같은 도구))*`;
const GO = String.raw`(?!으?면|다면|는지|을지|더라도|을 ?때|을 ?경우|는 ?경우|게|도록|기로)`; // 조건이나 시키는 말이면 단정이 아니다
const SOLE = [
  new RegExp(`(${NAME})${KIND} ?에만 ?(?:있|존재하|들어 ?있)${GO}(?!는 (?:행|열|값|데이터|레코드|키|컬럼|테이블|파일))`, 'g'),
  new RegExp(`(${NAME})${KIND} ?(?:에서|에)?만 ?(?:지원|제공|동작|작동|쓸 ?수 ?있|사용할 ?수 ?있|가능)하?(?!하)${GO}`, 'g'),
  new RegExp(`(${NAME})${KIND} ?(?:에는|엔|에) ?(?:그런 |이런 |이 |그 )?(?:기능|제어|수단|방법|옵션|도구|명령)?[이은]? ?없${GO}(?!이)`, 'g'),
];
const PLAIN = /^(?:db|dba|orm|api|ci|cd|qa|sql|ddl|id|staging|stage|prod|production|dev|main|master|replica|primary|m-\d+)$/i; // 이 작업의 것을 가리키는 말
const OURS = /이 ?(?:작업|계획|서비스|팀|프로젝트|저장소|환경)|이번|우리|팀/;
const UNSURE = /모델 지식|미확인|확인하지 못/;
const ONLY = /\b(?:only|solely|exclusive(?:ly)?|unsupported|unlike|no other|lacks?|not (?:supported|available)|(?:does|do|is|are)(?:n['\u2019]t| not) (?:support|have|provide|offer|work)\w*)\b|에만|에서만|만 (?:지원|제공)|지원하지 않/i;
const LIMIT = /\b(?:no|not|cannot|never|without|none)\b|n['\u2019]t\b|[^\s]만 |없|않|못/i;

const fold = (s) => s.toLowerCase().replace(/postgresql|postgres/g, 'postgres').replace(/[^\p{L}\p{N}]/gu, '');
const termsIn = (s) => [...new Set((s.match(new RegExp(NAME, 'g')) ?? []).filter((w) => !PLAIN.test(w)).map(fold))].filter((w) => w.length > 1);
const sentences = (s) => s.split(/(?<=[.!?;。]["\u201d)]?)\s+|\n+/);

// 칸의 글에서 단정마다 { said: 그 대목, terms: 거기 나온 이름 }
export function soleClaims(cell) {
  const own = cell.replace(/["\u201c][^"\u201c\u201d]*["\u201d]/g, (q) => ' '.repeat(q.length)); // 옮긴 구절 안의 말은 이 결과의 단정이 아니다
  return sentences(own).filter((s) => !UNSURE.test(s)).flatMap((s) => SOLE.flatMap((re) => [...s.matchAll(re)]).flatMap((m) => {
    const end = m.index + m[0].length, from = Math.max(...[...s.slice(0, m.index).matchAll(/[,:：] |(?:므로|지만|고|며),? /g)].map((x) => x.index + x[0].length), 0);
    const said = s.slice(from, end + /^[^\s,.;]*/.exec(s.slice(end))[0].length).trim(), terms = termsIn(said);
    return PLAIN.test(m[1]) || OURS.test(said) || !terms.length ? [] : [{ said, terms, on: /에서만/.test(m[0]) ? fold(m[1]) : '' }];
  }));
}

// 받은 글이나 근거 표의 한 문장이 그 단정을 받쳐 주는가: 나온 이름이 모두 있고 한정하는 말이 있음. "X 에서만 쓸 수 있다" 는 "for X" 로도 됨
function backed({ terms, on }, line) {
  const flat = fold(line);
  return terms.every((t) => flat.includes(t)) && (ONLY.test(line) || Boolean(on && new RegExp(`\\b(?:for|on)(?: the)? ${on}`).test(line.toLowerCase().replace(/postgresql/g, 'postgres'))));
}

// 받쳐 주는 구절이 없는 단정 [{ at: 줄 번호, said }]. cells: 적용 항목의 마지막 칸들, texts: 받은 글과 근거 표의 구절, quoted: 칸에 옮긴 구절 가운데 받은 글에 있는 것을 내는 함수
export function unbacked(cells, texts, quoted = () => []) {
  const found = cells.flatMap((cell, i) => soleClaims(cell).map((c) => ({ ...c, at: i + 1, cell })));
  if (!found.length) return [];
  const lines = texts.flatMap(sentences).map((l) => l.replace(/\s+/g, ' ')); // 문장 안의 줄바꿈은 sentences 가 나누므로 아래에서 이웃한 줄도 잇는다
  const near = lines.map((l, i) => (/[.!?;。]["\u201d)]?$/.test(l) ? l : `${l} ${lines[i + 1] ?? ''}`));
  return found.filter((c) => !quoted(c.cell).some((q) => ONLY.test(q) || LIMIT.test(q)) && !near.some((l) => backed(c, l))).map(({ at, said }) => ({ at, said }));
}

// ---------- 본 만큼만 말하기 ----------

// "컷오버 결정을 명시한 자료는 PlanetScale에만 있음", "일치 기준은 Stripe 한 그룹에서만 찾음" 이 받은 글과 어긋난 결과가 둘 있었다. 견준 것은 표에 옮긴 구절뿐이다.
// 모델이 적은 까닭을 받지 않고, 견준 만큼만 스크립트가 적는다
export const UNMOVED = '같은 일로 가렸으나 공통 관행 표로 옮기지 못함';
const NO_SHARED = new RegExp(`^- *(?:겹치는 관행 없음|${UNMOVED})`), AS_SEEN = ' (표에 옮긴 구절에서 본 것까지만임)';

// "공통 관행" 절의 "겹치는 관행 없음" 줄들을 바꾼 글. views: 모든 관점, rows: 표의 줄 [{ group, views }], shared: 공통 관행이 있는 관점
// apart: 같은 일로 가렸으나 표로 옮기지 못한 것 [{ name, views, groups }]. 그 관점은 겹치는 것이 없다고 하지 않는다. 한계에는 "두 그룹이 같은 일을 말한다고 적고" 라 하면서 겹치는 것이 없다고 한 결과가 있었다
export function measuredGaps(part, views, rows, shared, apart = []) {
  const lines = part.split('\n'), told = lines.filter((l) => NO_SHARED.test(l)), end = part.includes('\r\n') ? '\r' : '';
  if (!told.length) return part;
  const heads = told.map((l) => l.replace(/^[^:：]*[:：]/, '').split(/[,.(]/)[0]), held = (v) => apart.filter((p) => p.views.includes(v)), named = views.filter((v) => (heads.some((h) => h.includes(v)) || held(v).length) && !shared.includes(v));
  const count = (v) => { const at = new Map(); for (const r of rows.filter((x) => !v || x.views.includes(v))) at.set(r.group, (at.get(r.group) ?? 0) + 1); return [...at].map(([g, n]) => `${g} ${n}개`).join(', ') || '없음'; };
  const unmoved = (v) => `- ${UNMOVED}: ${v}, ${[...new Set(held(v).map((p) => `"${p.name}"(${p.groups.join(', ')})`))].join('; ')}${end}`;
  const line = (v) => (v && held(v).length ? unmoved(v) : `- 겹치는 관행 없음: ${v || '모든 관점'}, 표에 옮긴 구절끼리만 견줌(${count(v)}). 연 글의 나머지에 같은 일이 있는지는 다 찾아보지 않음${end}`);
  const said = named.length || shared.length ? named.map(line) : [line('')], at = lines.findIndex((l) => NO_SHARED.test(l)), rest = lines.filter((l) => !NO_SHARED.test(l));
  return [...rest.slice(0, at), ...said, ...rest.slice(at)].join('\n');
}

// 한계의 줄이 "X 에서만 찾음", "한 그룹에만 있음" 이라 하면 본 만큼이라는 말을 붙인 글. SKILL.md 의 틀에 있던 시키는 말이 그대로 남은 것도 뺀다
export function measuredLimits(part, groups) {
  const names = [...new Set(groups.flatMap((g) => [g, g.split(/[\s(]/)[0]]))].filter((g) => g.length > 1).map((g) => g.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const only = new RegExp(`(?:한 ?(?:그룹|곳)|${names.join('|') || '그룹'})[^\\s,.;:]{0,6}? ?(?:한 그룹)?(?:에서만|에만|만)(?=[ ,.]|$)`);
  return part.split('\n').map((line) => {
    const own = line.replace(/\s*대신 읽은 것은 "다른 글" ?이라고 적음\.?/, '');
    return /^\s*- /.test(own) && !/^- (?:검사에서 걸린|확인하지 못해 뺀|모델 지식|그룹 \d)/.test(own) && only.test(own) && !own.includes(AS_SEEN) ? own.replace(/(\r?)$/, (m) => AS_SEEN + m) : own;
  }).join('\n');
}

// ---------- 자료가 없다는 말 ----------

// "롤백과 읽기 전환 뒤 이전 저장소 정리에 대한 1차 자료는 찾지 못했다" 고 손으로 적은 결과가 있었다. 연 글의 한 편이 바로 그 내용이고, 같은 한계에 스크립트가 "받은 글이 말한다고 적고 근거 표로 옮기지 않음" 이라 적었다.
// 못 찾은 방법은 스크립트가 표와 답에 적는다. 그래서 손으로 적은 말은 그 기록과 맞을 때만 남긴다
const NOT_FOUND = '(?:(?:찾지|발견하지|찾아내지) ?못|못 ?찾|찾을 ?수 ?없|발견되지 ?않)';
const THING = '(?:자료|근거|관행|방법|방식|구절|대목|절차|단계|설명|내용|기준|언급|문서|규정|수치)';
const PLACE = '(?:본문|글|쪽|문서|자료|원문|출처|README)(?:들)?';
const ABSENT = [new RegExp(NOT_FOUND), new RegExp(`${THING}[이가은는도]? ?(?:[^\\s:]+ )?없(?=[음다었어고으는습])`), new RegExp(`${PLACE} ?에(?:서|선)?[는도]? (?:[^.]{0,40} )?없(?=[음다었어고으는습])`, 'i')];
const OTHER_CHECK = /사례|실패|반대|사후|사고|장애|기록|주소|공통 관행/; // 다른 검사가 보거나, 연 글에 있는지를 말하지 않는 것
const MEASURED = /옮긴 구절[이은]? ?없|옮기지 ?(?:못|않)|다 가리지 ?못/; // 표를 두고 한 말
const NOTED_BY = /^\s*- *(?:검사에서 걸린|확인하지 못해 뺀|적용 판정이 없는|뺀 관행|원문과 대조하지)/;
const ITEMS = /^\s*- *(?:모델 지식|웹 검색|읽지 못한 1차 자료|열지 않은 1차 자료)/; // 제 자리의 말이 따로 있는 줄. 첫 문장은 보지 않고, 나머지는 기록과 어긋날 때만 짚는다
const LABEL = /["'\u201c]?(?:자료 못 찾음|(?:자료를 )?(?:못 찾은|찾지 못한))["'\u201d]? ?(?:이?라고|으로|은|방법|항목|관행|칸)[^:：]{0,6}[:：]?/g; // 표의 칸을 부르는 말
const GENERIC = /(?:^| )(?:계획|방법|절차|방식|전략|패턴|기반|기법|류|plan(?:ning)?|strategy|pattern|based)(?= |$)/gi;

const piecesOf = (line) => line.split(/(?<=[.;])\s+/);
const bareOf = (s) => s.replace(/\*\*|`/g, '').replace(LABEL, ' ').replace(/\([^()]*\)/g, '');
const isAbsent = (s) => { const own = bareOf(s); return !OTHER_CHECK.test(own) && !MEASURED.test(s) && ABSENT.some((re) => re.test(own)); };

// "찾지 못함" 은 조사를 두고 한 말이고 "본문에 없음" 은 글을 두고 한 말이다. 앞의 말만 한 문장과 표를 두고 한 문장을 뺀 줄
export const withoutNotFound = (line) => piecesOf(line).filter((s) => !MEASURED.test(s) && !(isAbsent(s) && new RegExp(NOT_FOUND).test(bareOf(s)) && !/없[음다었어고으는습]|확인하지 ?못/.test(bareOf(s)))).join(' ');

// 없다고 한 것의 이름. "롤백에 대한 1차 자료는 이번 조사에서 찾지 못함" 은 "롤백"
const WHERE = new RegExp(`(?:이번 |이 )?조사에서[는도]? ?|(?:(?:이 |위 )?(?:세|두|네|\\d+) ?(?:그룹|곳)의 ?)?(?:1차 |받은 |연 |읽은 )*(?:세 그룹 )?${PLACE} ?(?:에(?:서|선)?|(?:구절)?로)[는도]? ?`, 'gi');
const TAIL = new RegExp(`(?:에 ?(?:대한|관한))? *(?:(?:문서화된|직접|그룹|1차|원문) )*(?:(?:자료|근거|구절|설명|언급|대목|내용)[을를은는이가도]?)? *(?:${NOT_FOUND}|없[음다었어고으는습]).*$`);
export function aboutOf(said) {
  const own = bareOf(said).replace(/^\s*- */, '').replace(/^.*?(?:(?:이며|하며|이고|하고),|(?:으나|지만|는데),?) (?=.*(?:못|없))/, '').replace(/^(?:단|다만|그래서|또|또한|그리고),? /, '');
  return own.replace(WHERE, '').replace(TAIL, '').replace(/[\s:：,]+$/, '').replace(/^[^:：/]*[:：] /, '').replace(new RegExp(`(${THING})[이가]$|([^\\s])(?:은|는|을|를|의)$`), '$1$2').trim();
}

// 방법의 이름과 찾은 말을, 한계의 글에서 찾을 꼴로. 흔한 말("계획", "기반")은 떼고 본다
function namesOf({ method, words }) {
  const parts = [method.replace(/[()]/g, ','), ...words].flatMap((w) => w.split(/[과와] |, ?|\/| 및 | and /)).map((p) => p.replace(GENERIC, ' ').trim());
  return [...new Set(parts.map(fold))].filter((p) => p.length > 1).sort((a, b) => b.length - a.length);
}
// 없다고 한 것이 모두 그 방법들의 이름인가. "롤백과 이전 저장소 정리" 에서 뒤의 것이 표에 없으면 모르는 말이다
const ALL_OF_THEM = /^(?:(?:이|위|세|두|네|나머지|\d+) ?(?:개 ?|가지 ?)?)?방법(?:들)?$/; // "세 방법은 자료를 찾지 못해" 는 표의 못 찾은 방법을 모두 부르는 말이다
const allNamed = (about, names) => about.split(/[과와] |, ?| 및 |그리고 /).map(fold).filter(Boolean).every((p) => names.some((n) => p.includes(n)));

// 한계에 손으로 적은 "자료 없음" 가운데 남기지 않을 것 [{ said, about, method, urls, open }]. method 가 없으면 어느 방법을 말하는지 몰라 맞는지 알 수 없는 말이다
// inTable: 근거 표에 관행이 있는 방법을 없다고 한 문장인가. 그러면 { said, about, inTable: true }
// methods: 자료를 못 찾았다는 방법 [{ method, words, found, open }]. found 는 그 방법을 말한다고 적은 줄, open 은 가리지 못한 줄 [{ group, url }]. 아직 가리기 전이면 둘 다 없다
export function lackingClaims(body, methods, groups, inTable = () => false) {
  const named = methods.map((m) => ({ ...m, names: namesOf(m) }));
  return body.split(/\r?\n/).filter((l) => /^\s*- /.test(l) && !NOTED_BY.test(l)).flatMap((l) => piecesOf(l).slice(ITEMS.test(l) ? 1 : 0).flatMap((said) => {
    if (inTable(said)) return [{ said, about: aboutOf(said), inTable: true }];
    if (!isAbsent(said)) return [];
    const about = aboutOf(said), flat = fold(about), all = ALL_OF_THEM.test(about), mine = named.filter((m) => all || m.names.some((n) => flat.includes(n)));
    const at = groups.filter((g) => said.includes(g.split(/[\s(]/)[0])), here = (hits = []) => [...new Set(hits.filter((h) => !at.length || at.includes(h.group)).map((h) => h.url))];
    const wrong = mine.map(({ method, found, open }) => ({ said, about, method, urls: here(found), open: here(open) })).find((m) => m.urls.length || m.open.length);
    if (wrong) return [wrong];
    return ITEMS.test(l) || !flat || all || allNamed(about, mine.flatMap((m) => m.names)) ? [] : [{ said, about }];
  }));
}

const quoted = (s) => `"${s.replace(/^\s*- */, '').trim()}"`;
// 돌려보낼 글. 그대로 옮길 문장을 하나 준다
export function lackingSay({ said, about, method, urls = [], open = [] }) {
  if (urls.length) return `한계: 받은 글과 어긋나는 말: ${quoted(said)}. 앞에서 "${method}" 을 말하는 줄이 받은 글에 있다고 적었음(${urls.join(' , ')}). 이 문장으로 바꾸거나 뺌: "${method}: 받은 글에 말하는 줄이 있으나 근거 표로 옮기지 못함"`;
  if (open.length) return `한계: 확인하지 않은 말: ${quoted(said)}. "${method}" 을 말하는지 가리지 못한 줄이 받은 글에 있음(${open.join(' , ')}). 이 문장으로 바꾸거나 뺌: "${method}: 받은 글에 말하는 줄이 있는지 다 가리지 못함"`;
  return `한계: 연 글에 정말 없는지 확인하지 않은 말: ${quoted(said)}. 그 내용의 구절이 근거 표에 없으면 이 문장으로 바꿈: "${about}: 근거 표에 옮긴 구절이 없음(연 글에 없다는 뜻이 아님)". 있으면 이 문장을 뺌. 자료를 못 찾은 방법은 스크립트가 표와 답에 적으므로 한계에 손으로 적지 않음`;
}

// 끝내 고치지 않아 스크립트가 뺀 문장을 알리는 한계의 줄들
export function lackingLeft(claims) {
  const kinds = [[(c) => c.inTable, '근거 표에 관행이 있음'], [(c) => c.urls?.length, '받은 글에 말하는 줄이 있음'], [(c) => !c.inTable && !c.urls?.length, '연 글에 정말 없는지 확인하지 않은 말임']];
  return kinds.map(([is, why]) => [claims.filter(is), why]).filter(([list]) => list.length).map(([list, why]) => ({ line: `한계에 자료가 없다고 손으로 적은 문장 ${list.length}개를 뺌: ${why}(${[...new Set(list.map((c) => c.method ?? c.about))].join('; ')})` }));
}

// 그 문장들을 뺀 글. 남는 말이 없으면 줄도 뺀다
export function withoutClaims(body, claims) {
  const gone = new Set(claims.map((c) => c.said));
  return body.split('\n').flatMap((l) => {
    const pieces = piecesOf(l.replace(/\r$/, '')), kept = pieces.filter((s) => !gone.has(s));
    if (kept.length === pieces.length) return [l];
    const text = kept.join(' ').replace(/^\s*- */, '');
    return text.trim() ? [`${/^\s*- /.exec(l)?.[0] ?? ''}${text}${l.endsWith('\r') ? '\r' : ''}`] : [];
  }).join('\n');
}

// ---------- 누구의 쓰기인가 ----------

// 도구가 제 쓰기를 멈춘다는 구절을 "가동 중 쓰기를 잠시 멈출 수 있는 제어" 라는 이름으로 옮기고, 적용 항목에 "없으면 짧은 쓰기 중지 구간을 명시" 라고 적은 결과가 있었다.
// 누가 칸에는 "gh-ost" 라고 바르게 적었으나, 앞의 검사는 그 말이 글에 있는지만 보고 이름과 적용 항목에 남았는지는 보지 않았다
const HALTS = /쓰기(?:[를을은는가]|\s?(?:작업|전부|전체)[을를]?)?\s?(?:[^\s,.;]+\s){0,2}(?:멈|중지|중단|정지)/, KEEPS = /(?:추|하)지 ?(?:않|말)|(?:중지|중단|정지|멈춤) ?없/;
const SWITCH = /전환|컷오버|cut-?over/i; // 전환할 때 멈추는 것은 서비스의 쓰기다
const PERSON = /^(?:(?:the|your|our|an?|each|every)\s+)?(?:you|we|i|they|people|users?|clients?|customers?|app(?:lication)?s?|services?|teams?|engineers?|developers?|operators?|dbas?|admins?)$|^(?:사용자|운영자|개발자|엔지니어|담당자|팀|우리|서비스|앱|애플리케이션|클라이언트)$|적혀 있지 않음/i;
const WHOSE = /도구|자체|자기|제 쓰기|복사|백필|적재|이관 작업|(?:서비스|앱|애플리케이션|사용자|클라이언트)(?:의|에서 오는|가 하는)? ?쓰기/;

// rows: [{ first: 관행의 이름, group, who: 가릴 때 적은 누가 }], items: [{ at, name, text }]. 도구가 쓰기를 멈춘다는 관행인데 이름에도 적용 항목에도 누구의 쓰기인지 없는 것 [{ at, name, who, said }]
export function ownerless(rows, items) {
  return rows.filter((r) => HALTS.test(r.first) && !KEEPS.test(r.first) && !SWITCH.test(r.first) && !PERSON.test(r.who.trim())).flatMap(({ first, group, who }) => {
    const tools = [...termsIn(group), ...termsIn(who)], owned = (s) => WHOSE.test(s) || tools.some((t) => fold(s).includes(t));
    if (owned(first)) return [];
    return items.filter((i) => i.name.includes(first)).flatMap(({ at, text }) => {
      const parts = text.split(/[,.;()]\s*/), bare = parts.find((s) => HALTS.test(s) && !KEEPS.test(s) && !SWITCH.test(s) && !owned(s));
      return bare || !parts.some(owned) ? [{ at, name: first, who, said: (bare ?? text).trim() }] : [];
    });
  });
}
