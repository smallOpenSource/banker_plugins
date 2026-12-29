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
const NO_SHARED = /^- *겹치는 관행 없음/, AS_SEEN = ' (표에 옮긴 구절에서 본 것까지만임)';

// "공통 관행" 절의 "겹치는 관행 없음" 줄들을 바꾼 글. views: 모든 관점, rows: 표의 줄 [{ group, views }], shared: 공통 관행이 있는 관점
export function measuredGaps(part, views, rows, shared) {
  const lines = part.split('\n'), told = lines.filter((l) => NO_SHARED.test(l)), end = part.includes('\r\n') ? '\r' : '';
  if (!told.length) return part;
  const heads = told.map((l) => l.replace(/^[^:：]*[:：]/, '').split(/[,.(]/)[0]), named = views.filter((v) => heads.some((h) => h.includes(v)) && !shared.includes(v));
  const count = (v) => { const at = new Map(); for (const r of rows.filter((x) => !v || x.views.includes(v))) at.set(r.group, (at.get(r.group) ?? 0) + 1); return [...at].map(([g, n]) => `${g} ${n}개`).join(', ') || '없음'; };
  const line = (v) => `- 겹치는 관행 없음: ${v || '모든 관점'}, 표에 옮긴 구절끼리만 견줌(${count(v)}). 연 글의 나머지에 같은 일이 있는지는 다 찾아보지 않음${end}`;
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
