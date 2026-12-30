// 적용 항목에 적은 "그것은 X 에만 있다", "X 는 Y 만 지원한다", "X 에는 없다" 를 찾아, 받쳐 주는 구절이 있는지 본다. 의존성 없음, Node 16.7 이상.
// "이 제어는 MySQL 용 gh-ost 류에만 있으므로" 를 까닭으로 적은 결과가 있었다. 연 쪽 어디에도 없는 말이고 사실도 아니었다.
// 이 작업의 사정("팀이 5명뿐", "이 작업에는 프록시가 없음")은 자료로 확인할 것이 아니므로, 도구나 제품의 이름을 두고 한 말만 본다.
import { kindsIn } from './lfm-pairs.mjs';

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
export const NAMESAKE = '이름이 같은 고유 관행이 있음'; // 두 그룹의 줄이 같은 이름으로 고유 관행에 남은 관점에 적는 말
const namesakeSay = ({ name, groups, verdict }) => `"${name}"(${groups.join(', ')}. ${verdict === '다름' ? '구절을 견주어 다른 일로 가림' : '같은 일인지 가리지 못함'})`;
const NO_SHARED = new RegExp(`^- *(?:겹치는 관행 없음|${UNMOVED}|${NAMESAKE})`), AS_SEEN = ' (표에 옮긴 구절에서 본 것까지만임)';
// 정한 꼴을 벗어나 겹치는 것이 없다고 한 줄. "- 겹치는 관행 외: 작업 순서 외 관점은 겹치는 관행 없음" 이 그대로 나간 결과가 있었다(272w). 관점을 가려 읽지 않고, 두 그룹 이상이 줄을 둔 관점마다 견준 만큼으로 바꾼다
const LOOSE_GAP = /^(?!\s*\|)(?!.*반대 근거).*(?:겹치[^.|]*(?:없|않|못)|같은 (?:일|관행|대목)[^.|]*(?:없|않))/;
export const looseGaps = (part) => part.split('\n').filter((l) => !NO_SHARED.test(l) && LOOSE_GAP.test(l));

// "공통 관행" 절의 "겹치는 관행 없음" 줄들을 바꾼 글. views: 모든 관점, rows: 표의 줄 [{ group, views }], shared: 공통 관행이 있는 관점
// same: 고유 관행에 같은 이름으로 남은 두 그룹 이상의 줄 [{ name, views, groups, verdict }]. 네 줄이 두 이름으로 남았는데 그 관점마다 겹치는 것이 없다고 한 결과가 있었다(270r)
// apart: 같은 일로 가렸으나 표로 옮기지 못한 것 [{ name, views, groups }]. 그 관점은 겹치는 것이 없다고 하지 않는다. 한계에는 "두 그룹이 같은 일을 말한다고 적고" 라 하면서 겹치는 것이 없다고 한 결과가 있었다
export function measuredGaps(part, views, rows, shared, apart = [], same = []) {
  const loose = looseGaps(part), isGap = (l) => NO_SHARED.test(l) || loose.includes(l), lines = part.split('\n'), told = lines.filter(isGap), end = part.includes('\r\n') ? '\r' : '';
  if (!told.length) return part;
  const met = (v) => loose.length > 0 && new Set(rows.filter((r) => r.views.includes(v)).map((r) => r.group)).size > 1;
  const heads = told.filter((l) => !loose.includes(l)).map((l) => l.replace(/^[^:：]*[:：]/, '').split(/[,.(]/)[0]), at = (list, v) => list.filter((p) => p.views.includes(v)), held = (v) => at(apart, v), twin = (v) => at(same, v), named = views.filter((v) => (heads.some((h) => h.includes(v)) || met(v) || held(v).length || twin(v).length) && !shared.includes(v));
  const count = (v) => { const by = new Map(); for (const r of rows.filter((x) => !v || x.views.includes(v))) by.set(r.group, (by.get(r.group) ?? 0) + 1); return [...by].map(([g, n]) => `${g} ${n}개`).join(', ') || '없음'; };
  const unmoved = (v) => `- ${UNMOVED}: ${v}, ${[...new Set(held(v).map((p) => `"${p.name}"(${p.groups.join(', ')})`))].join('; ')}${end}`;
  const alike = (v) => `- ${NAMESAKE}: ${v}, ${twin(v).map(namesakeSay).join('; ')}${end}`;
  const line = (v) => (v && held(v).length ? unmoved(v) : v && twin(v).length ? alike(v) : `- 겹치는 관행 없음: ${v || '모든 관점'}, 표에 옮긴 구절끼리만 견줌(${count(v)}). 연 글의 나머지에 같은 일이 있는지는 다 찾아보지 않음${end}`);
  const said = named.length || shared.length ? named.map(line) : [line('')], from = lines.findIndex(isGap), rest = lines.filter((l) => !isGap(l));
  return [...rest.slice(0, from), ...said, ...rest.slice(from)].join('\n');
}

// "그룹 고유 관행" 절에 견준 만큼을 적은 글. "받은 글에서 짝을 찾지 못함" 이라 적었더니 받은 글을 다 견준 것으로 읽혔고, 그 글에 같은 절차가 있었다(270mx). 되풀이해도 한 줄이다
// compared: 견준 짝의 수, loose: 견주지 못했거나 옮기지 않은 짝의 수, unlooked: 짝을 찾은 뒤에 넣어 찾아보지 않은 관행, same: 같은 이름으로 남은 두 그룹의 줄(measuredGaps 의 것과 같음)
const COMPARED = '- 다른 그룹과 견준 만큼: ';
export function measuredOwn(part, { compared, loose = 0, unlooked = [], same = [] }) {
  const nl = part.includes('\r\n') ? '\r\n' : '\n', own = part.split(nl).filter((l) => !l.startsWith(COMPARED)).join(nl).trimEnd();
  const said = [
    compared ? `스크립트가 낱말로 고른 짝 ${compared}개만 견줌` : '스크립트가 낱말로 고른 짝 가운데 견준 것이 없음', '받은 글을 다 견준 것이 아니므로 다른 그룹에 없다는 뜻은 아님',
    ...same.map((s) => `${NAMESAKE}: ${namesakeSay(s)}`), ...(loose ? ['견주지 못했거나 옮기지 않은 짝은 한계에 적음'] : []), ...(unlooked.length ? [`나중에 넣어 찾아보지 않은 것: ${unlooked.join(', ')}`] : []),
  ];
  return `${own}${own.endsWith('|') ? nl : ''}${nl}${COMPARED}${said.join('. ')}${nl}${nl}`;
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

// "모델 지식(미확인)으로만 아는 것: 없음" 을 견준 만큼으로 바꾼 글. 받은 글에 없는 "이중 쓰기는 원자적이지 않아" 를 까닭으로 적고 없음이라 한 결과가 있었다(272w).
// 까닭의 말이 글에 있는지는 기계가 가리지 못하므로 돌려보내지 않고 그렇다고 적는다. plan: 적용 항목 [{ id, verdict }]
const NONE_KNOWN = /^(\s*- *모델 지식\(미확인\)(?:으로만 아는 것)?\s*[:：]\s*)(?:없음(?=\s*(?:[.,;(]|$))|따로 적은 것 없음\.)(?!.*(?:다만|단,|외에)).*?(\r?)$/;
export function measuredKnown(part, plan) {
  const ids = plan.filter((p) => p.verdict !== '적용').map((p) => p.id);
  const say = `따로 적은 것 없음. 적용 항목의 계획과 까닭은 받은 글에 있는 말인지 견주지 않아 모델 지식이 섞였을 수 있음${ids.length ? `(조정이나 제외의 까닭을 적은 항목: ${ids.join(', ')})` : ''}`;
  return plan.length ? part.split('\n').map((l) => l.replace(NONE_KNOWN, (_, head, end) => head + say + end)).join('\n') : part;
}

// ---------- 제 표나 기록과 어긋나는 한계 ----------

// 검색이 모두 확인 쪽만 냈는데 "웹 검색: 됨" 이라 하고, 같은 글의 반대 근거 칸에는 확인 쪽이 왔다고 적은 결과가 있었다(270mx). 받아들일 줄을 낸다. 어긋나지 않으면 빈 글
// cells: 반대 근거 칸들, made: 결과를 본 검색, blocked: 확인 쪽이나 오류만 온 검색. 기록이 없으면 made 가 null 이고 칸으로만 본다
export const SAW_NONE = '- 웹 검색: 못 함(검색이 봇 확인 쪽이나 오류를 내 결과를 읽지 못함)';
const DID = /^- *웹 검색: *됨/m, CHECK_CELL = /^찾지 않음[^]*(?:봇|캡차|captcha|javascript|확인 ?(?:쪽|페이지|화면))/i;
export const falseSearch = (body, made, blocked) => DID.test(body) && Boolean(made && !made.length && blocked.length);
export function searchClaim(body, cells, made, blocked) {
  if (falseSearch(body, made, blocked)) return `한계: "웹 검색: 됨" 이라 적었으나 이 대화의 검색은 모두 봇 확인 쪽이나 오류를 내 결과를 본 것이 없음. 이 줄로 바꿈: "${SAW_NONE}"`;
  const cell = DID.test(body) && (!made || blocked.length) && cells.find((c) => CHECK_CELL.test(c));
  return cell ? `한계: "웹 검색: 됨" 이라 적었으나 반대 근거 칸에는 검색이 확인 쪽을 냈다고 적음("${cell}"). "- 웹 검색: 일부 못 함(<도구가 낸 글>)" 으로 고침` : '';
}

// "모델 지식(미확인)" 에 적은 것 가운데 근거 표의 줄이나 받은 글이 말하는 것. 표에 "모든 새 쓰기를 두 저장소에 함" 과 "검증이 끝난 뒤에만 읽기를 전환" 이 있는데 "이중 쓰기 후 읽기 전환" 을 모델 지식으로 적은 결과가 있었다(270r)
// 세부나 수치를 모른다는 말은 표와 어긋나지 않으므로, 이름만 적은 항목을 본다. rows: 근거 표의 줄 [{ first, group, quote }], pages: 받은 글들
const KNOWN_ONLY = /^\s*- *모델 지식\(미확인\)(?:으로만 아는 것)?\s*[:：]\s*(.+)$/, DETAIL = /세부|구체|자세|수치|기준|값|한도|크기|규모|옵션|설정|차이|시점|특성|도구|엔진|별 |의 |(?:다|음|함|됨|임)$|[은는] /, ALL_DETAIL = /의 (?:\S+ )?(?:세부|구체|자세)/;
const bareWords = (s) => fold(s.replace(/\band\b/gi, ' ')); // "expand and contract" 와 "expand-contract" 는 같은 말이다
const PHRASE = /(?<![A-Za-z])[a-z]+(?:[ -][a-z]+)+(?![A-Za-z])/g;
export function knownClaims(body, rows, pages = []) {
  const kinds = rows.map((r) => ({ ...r, terms: kindsIn(`${r.first} ${r.quote}`) })), flat = pages.map(bareWords);
  const items = body.split(/\r?\n/).map((l) => KNOWN_ONLY.exec(l)?.[1].split(/(?<=[.;。])(?:\s|$)/)[0].replace(/[.;。]$/, '')).filter((s) => s && !ALL_DETAIL.test(s)).flatMap((s) => s.split(/,(?![^()]*\))/)).map((s) => s.trim()).filter((s) => s && !DETAIL.test(s));
  return items.flatMap((said) => {
    const parts = said.split(/ (?:후|뒤|다음|및|그리고) |[과와] /).map(kindsIn), on = parts.map((terms) => (terms.length > 1 ? kinds.find((r) => terms.every((t) => r.terms.includes(t))) : undefined));
    if (on.every(Boolean)) return [{ said, where: `근거 표의 ${[...new Set(on.map((r) => `"${r.first}"(${r.group})`))].join(', ')}` }];
    const phrase = (said.match(PHRASE) ?? []).find((p) => bareWords(p).length > 9 && flat.some((f) => f.includes(bareWords(p))));
    return phrase ? [{ said, where: `받은 글의 "${phrase}"` }] : [];
  });
}
export const knownSay = ({ said, where }) => `한계: 모델 지식(미확인)으로만 안다고 적은 것이 자료에 있음: "${said}" 은 ${where} 에 있음. 이 줄에서 그 말을 뺌. 자료에 없는 세부를 말한 것이면 그 세부만 적음`;

// "읽지 못한 1차 자료" 에 적은 것 가운데 본문을 받았거나, 그 줄이 스스로 읽었다고 한 것. 메뉴나 제목만 왔다고 적은 것은 둔다. got: 그 주소의 본문을 읽었는가
const UNREAD_LINE = /^\s*- *읽지 못한 1차 자료 *[:：]\s*(.+)$/, PARTLY = /만 (?:받|반환|옴|왔|나|보)|색인|제목|안내|메뉴|동적|스크립트|비어|잘[려린림]/;
const MOVED = /\b30[1278]\b|리디렉|리다이렉|이동|옮/, WAS_READ = /(?:에서|글을|이후|나중에|결국|다시) ?읽(?:음|었)/;
export function readClaims(body, got) {
  return body.split(/\r?\n/).flatMap((l) => UNREAD_LINE.exec(l)?.[1].split(/[;,](?=\s*https?:)/) ?? []).flatMap((item) => {
    const url = /https?:\/\/[^\s|)>,;]+/.exec(item)?.[0], note = item.replace(/https?:\/\/\S+/g, '');
    if (!url || PARTLY.test(note)) return [];
    return got(url) ? [{ url, why: '본문을 받았음' }] : MOVED.test(note) && WAS_READ.test(note) ? [{ url, why: '옮긴 주소에서 읽었다고 적음' }] : [];
  });
}
export const readSay = ({ url, why }) => `한계: "읽지 못한 1차 자료" 에 읽은 것이 있음: ${url} (${why}). 이 줄에서 그 주소를 빼고, 남는 것이 없으면 "없음" 으로 적음`;

// ---------- 자료가 없다는 말 ----------

// "롤백과 읽기 전환 뒤 이전 저장소 정리에 대한 1차 자료는 찾지 못했다" 고 손으로 적은 결과가 있었다. 연 글의 한 편이 바로 그 내용이고, 같은 한계에 스크립트가 "받은 글이 말한다고 적고 근거 표로 옮기지 않음" 이라 적었다.
// 못 찾은 방법은 스크립트가 표와 답에 적는다. 그래서 손으로 적은 말은 그 기록과 맞을 때만 남긴다
const NOT_FOUND = '(?:(?:찾지|발견하지|찾아내지) ?못|못 ?찾|찾을 ?수 ?없|발견되지 ?않)';
const THING = '(?:자료|근거|관행|방법|방식|구절|대목|절차|단계|설명|내용|기준|언급|문서|규정|수치)';
const PLACE = '(?:본문|글|쪽|문서|자료|원문|출처|README)(?:들)?';
const ABSENT = [new RegExp(NOT_FOUND), new RegExp(`${THING}[이가은는도]? ?(?:[^\\s:]+ )?없(?=[음다었어고으는습])`), new RegExp(`${PLACE} ?에(?:서|선)?[는도]? (?:[^.]{0,40} )?없(?=[음다었어고으는습])`, 'i')];
const OTHER_CHECK = /사례|실패|반대|사후|사고|장애|기록|주소|공통 관행/; // 다른 검사가 보거나, 연 글에 있는지를 말하지 않는 것
const MEASURED = /옮긴 구절[이은]? ?없|옮기지 ?(?:못|않)|다 가리지 ?못/; // 표를 두고 한 말
const NOTED_BY = /^\s*- *(?:검사에서 걸린|확인하지 못해 뺀|적용 판정이 없는|뺀 관행|스크립트가 지운|원문과 대조하지)/;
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

// ---------- 누구의 글인가 ----------

// 제3자의 안내 사이트와, 개인이 갈라 낸 저장소에 바깥 사람이 올린 PR 을 "GitHub (gh-ost)" 의 근거로 단 결과가 둘 있었다. 앞의 검사는 그룹의 이름이 표에 있는지만 보았다.
// 도구의 이름은 남의 글에도 있으므로 주소의 주인(호스트, 저장소면 그 주인)과, 받은 쪽에 적힌 게시자와 필자로 가린다. 모델이 적은 선정 근거는 보지 않는다
const FORGE = /^(?:www\.|api\.|raw\.|gist\.)?(github|gitlab|bitbucket|codeberg)\.(?:com|org)$/, RAW = /^(?:raw|gist)\.githubusercontent\.com$/;
const FORGE_OWN = /^(?:about|blog|features|enterprise|security|resources|customer-stories|readme|solutions|topics|orgs|marketplace|explore|collections|site)$/; // 저장소의 주인이 아니라 사이트 자신의 자리
const BY_PATH = /^(?:medium\.com|dev\.to|velog\.io|brunch\.co\.kr|blog\.naver\.com|docs\.rs|npmjs\.com|pypi\.org|crates\.io|hub\.docker\.com|youtube\.com)$/; // 첫 경로가 주인이나 꾸러미인 곳
const BY_HOST = /\.(?:github\.io|gitlab\.io|medium\.com|substack\.com|wordpress\.com|blogspot\.com|tistory\.com|readthedocs\.io|hashnode\.dev|netlify\.app|vercel\.app|pages\.dev|notion\.site)$/; // 앞 마디가 주인인 곳
const ANY_GROUP = /^(?:the|and|of|for|by|engineering|engineers?|teams?|blog|labs?|groups?|projects?|foundation|community|documentation|docs|official|authors?|maintainers?|developers?|online|open|source|data|databases?|migrations?|schemas?|services?|platforms?|infrastructure|systems?|tools?|toolkit|software|design|research|security|web|cloud|inc|corp|llc|ltd)$/;

// { key: 견줄 주인, labels: 주인의 이름으로 볼 마디, forge: 저장소를 두는 곳의 이름, repo }. 주소가 아니면 null
export function ownerOf(address) {
  let url;
  try { url = new URL(address.replace(/^https?:\/\/web\.archive\.org\/web\/[^/]+\/(?=https?:)/, '')); } catch { return null; }
  const host = url.hostname.toLowerCase().replace(/^www\./, ''), parts = url.pathname.split('/').filter(Boolean).map((p) => p.toLowerCase());
  const forge = RAW.test(host) ? 'github' : FORGE.exec(host)?.[1], at = forge && host.startsWith('api.') && parts[0] === 'repos' ? 1 : 0;
  if (forge && parts[at] && !FORGE_OWN.test(parts[at])) return { key: `${forge}:${parts[at]}`, labels: [parts[at]], forge, repo: parts[at + 1] ?? '' };
  if (BY_PATH.test(host)) { const own = parts.find((p) => !/^(?:package|packages|project|crates|r|u|c|channel|user)$/.test(p)) ?? ''; return { key: `${host}/${own}`, labels: [own.replace(/^@/, '')] }; }
  if (BY_HOST.test(host)) return { key: host, labels: [host.split('.')[0]] };
  const names = host.split('.'), size = /^(?:com?|or|org|ac|go|ne|net|gov|edu)$/.test(names[names.length - 2] ?? '') && names.length > 2 ? 3 : 2;
  return { key: names.slice(-size).join('.'), labels: names.slice(0, -1) };
}

// 그룹의 이름에서 누구인지 가리키는 말. all 은 괄호 안까지, head 는 괄호 밖만
const tokens = (s) => (s.match(/[\p{L}\p{N}][\p{L}\p{N}.+_-]*/gu) ?? []).filter((w) => !ANY_GROUP.test(w.toLowerCase())).map(fold).filter((w) => w.length > 1);
function groupNames(group) {
  const head = group.replace(/\([^()]*\)/g, ' '), whole = [head, ...(group.match(/\(([^()]*)\)/g) ?? [])].map(fold).filter((w) => w.length > 3);
  const initials = (head.match(/(?<![\p{L}\p{N}])[A-Za-z]/gu) ?? []).join('').toLowerCase();
  return { all: tokens(group), head: tokens(head), whole, initials: initials.length > 3 ? initials : '' };
}
// 주소의 한 마디가 그 이름인가. 짧은 말은 같아야 하고, 긴 말은 앞이나 뒤에 붙어도 된다(gitlab-org, netflixtechblog)
const namedBy = (label, names) => [...names.all, ...names.whole].some((w) => label === w || (w.length > 3 && (label.startsWith(w) || label.endsWith(w))) || (label.length > 4 && w.startsWith(label))) || (names.initials !== '' && label === names.initials);

// 받은 쪽에 적힌 게시자의 이름들: 제목의 마지막 마디, JSON-LD 의 publisher, 저작권 줄
function publishersOf({ title = '', text = '' }) {
  const last = title.split(/\s+[|\u00b7\u2022\u2013\u2014-]\s+/).slice(1).pop() ?? '';
  return [last, ...[...text.matchAll(/publisher"?\s*:\s*\[?\s*\{[^{}]*?"?name"?\s*:\s*"([^"\n{}]+)/g)].map((m) => m[1]), ...(text.match(/(?:\u00a9|\(c\)|copyright)[^\n]{0,80}/gi) ?? [])].filter(Boolean);
}
// 쪽에 필자가 그 그룹 사람이라고 적혀 있는가: "Jane Doe is an engineer at Stripe"
const PLACE_OF = /^[^\n]{0,120}?(?:\b(?:at|with|for|from)\b|@)\s*(?:the\s+)?([^\n]{2,40})/i;
const worksFor = (text, author, names) => text.split(author).slice(1).some((after) => tokens(PLACE_OF.exec(after)?.[1] ?? '').slice(0, 1).some((w) => names.head.includes(w)));

// 그 그룹이 낸 글이라고 주소의 이름으로, 또는 받은 쪽의 글로 확인되는가
const byAddress = (group, owner) => owner.labels.map(fold).some((l) => l && namedBy(l, groupNames(group)));
function confirmed(group, owner, page) {
  const names = groupNames(group), by = page.authors ?? [];
  if (byAddress(group, owner)) return true;
  if (by.some((a) => fold(group).includes(fold(a)) || worksFor(page.text ?? '', a, names))) return true;
  if (owner.forge) return Boolean(owner.repo) && names.head.includes(fold(owner.repo)) && !names.all.includes(owner.forge) && !/\bforked from\b/i.test(page.text ?? '');
  return publishersOf(page).some((p) => tokens(p).some((w) => names.head.includes(w)));
}

// 고른 그룹이 낸 글로 확인되지 않은 줄 [{ row, url, owner }]. rows: [{ group, urls }], groups: [{ group, url }], pageOf: 주소 -> { title, text, authors }
// 이름이 든 주소를 하나도 달지 않은 그룹은 "고른 그룹" 표의 주소와 주인이 같으면 받는다(주소에 이름이 없는 단체). 저장소를 두는 곳의 이름을 단 그룹은 그 이름의 주인이어야 한다
// barred: 앞에서 걸린 주인 [{ key, group: 그 글을 단 그룹, known: 그때의 그룹들 }]. 걸린 글을 새로 세우거나 이름을 바꾼 그룹에 달아 남기지 못하게, 그때 있던 그룹의 것으로 확인될 때만 받는다
export function foreignRows(rows, groups, pageOf, barred = []) {
  const sure = (group, url) => { const owner = ownerOf(url); return !owner || confirmed(group, owner, pageOf(url)); };
  const own = new Map(groups.map(({ group, url }) => {
    const mine = [...new Set([...rows.filter((r) => r.group === group).flatMap((r) => r.urls), url])].filter((u) => ownerOf(u) && sure(group, u));
    return [group, { keys: mine.map((u) => ownerOf(u).key), named: mine.some((u) => byAddress(group, ownerOf(u))), authors: mine.flatMap((u) => pageOf(u).authors ?? []), base: ownerOf(url) }];
  }));
  const mine = (group, url) => {
    const owner = ownerOf(url), { keys, named, authors, base } = own.get(group), bars = barred.filter((b) => b.key === owner?.key);
    if (!owner || (bars.length && !bars[0].known.includes(group))) return !owner;
    if (keys.includes(owner.key) || (pageOf(url).authors ?? []).some((a) => authors.includes(a))) return true;
    return !named && !bars.some((b) => b.group === group) && base?.key === owner.key && !groupNames(group).all.includes(owner.forge);
  };
  return rows.filter((r) => own.has(r.group)).flatMap((row) => { const url = row.urls.find((u) => !mine(row.group, u)); return url ? [{ row, url, owner: ownerOf(url) }] : []; });
}

// 돌려보낼 글. 같은 그룹과 주소의 줄은 한 줄로 모은다. name: 줄을 부르는 말을 내는 함수
export function foreignSay(list, name) {
  const at = new Map();
  for (const f of list) { const key = [f.row.group, f.url, f.row.quote === undefined].join('\n'); at.set(key, [...(at.get(key) ?? []), f]); }
  return [...at.values()].map((same) => {
    const [{ row, url, owner }] = same, whose = owner.forge ? `${owner.forge} 저장소의 주인 ${owner.labels[0]}` : `${owner.key} 의 글`;
    if (row.quote === undefined) return `${name(row)}: "${row.group}" 의 주소로 확인되지 않음: ${url} (${whose}). 그 그룹이 낸 저장소나 문서, 블로그의 주소로 바꿈`;
    return `${same.map((f) => name(f.row)).join(', ')}: "${row.group}" 이 낸 글로 확인되지 않음: ${url} (${whose}). 그 그룹의 이름이나 도구를 다룬 남의 글은 근거가 아님. "${row.group}" 의 저장소, 문서, 블로그에서 같은 대목을 열어 주소와 구절을 함께 바꿈. 그런 대목이 없으면 이 줄을 지움. 그룹의 이름을 바꾸거나 이 글을 낸 곳을 새 그룹으로 세워 남기지 않음`;
  });
}

// ---------- 잘린 구절과 버린 방식 ----------

// gh-ost 가 버린 방식의 부담을 말한 "With triggers, ... we pay the necessary price of the additional write ..., but also ..." 에서 앞과 뒤를 잘라,
// 두 곳에 함께 쓰는 것을 gh-ost 의 관행으로 올린 세션이 있었다. 뜻을 가리는 화면이 앞부분을 보였는데도 언제를 "늘", 판정을 "같음" 으로 적었다
const EDGE = /(?<=[.!?。]["\u201d)]?)\s+|\n\s*\n|\n(?=[ \t]*(?:[-*+|]|\d+[.)]|#+)[ \t])|\s\|\s/g, BULLET = /^\s*(?:[-*+]|\d+[.)]|#+)\s+/;
const bared = (s) => s.replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();
const OPENING = /^(?:(?:and|but|so|then|also),?\s+)?(?:with|without|when|whenever|if|unless|for(?![^,]*\breasons?\b)|until|once|while|after|before|during|under|unlike|instead of|rather than|as long as|assuming)\b(?!\s+(?:example|instance|now|more|that|this)\b)[^,]*/i;
const OPENING_KO = /^.*?(?:(?<![화측표장전정단평방국후반])면|때(?:는|마다|만|에는|에만)?|경우(?:에|에는|엔|에만)?)(?=[,\s]|$)|^.*?없이(?=,)/;
const TURNED = /(?:^|[,;])\s*(?:but|however|although|though|unless|except)\b|^[가-힣]*(?:지만|으나)(?=[\s,])/i;
// 문장을 여는 조건절("With triggers", "큰 테이블이면"). 없으면 빈 글
export const openingOf = (sentence) => { const s = bared(sentence.replace(BULLET, '')); return (OPENING.exec(s) ?? OPENING_KO.exec(s))?.[0].trim() ?? ''; };

// 글의 [from, to] 를 담은 온전한 문장. { whole, before: 잘린 앞의 조건절, after: 잘린 뒤의 뒤집는 말 }. 잘린 것이 없으면 빈 글
export function sentenceAt(page, [from, to]) {
  const end = /^[.!?。]["\u201d)]*(?=\s|$)/.exec(page.slice(to, to + 5))?.[0], tail = end ?? page.slice(to, to + 600).split(EDGE)[0];
  const head = page.slice(Math.max(0, from - 600), from).split(EDGE).pop().replace(BULLET, ''), said = page.slice(from, to), turn = tail.replace(/\([^()]*\)/g, ' ');
  return {
    whole: bared(`${head}${said}${tail}`.replace(BULLET, '')),
    before: openingOf(head),
    after: TURNED.test(turn) && !/\bnot (?:only|just|merely)\b/i.test(head + said) ? bared(tail).replace(/^[^\p{L}\p{N},;]+/u, '') : '',
  };
}

// 그 그룹이 하지 않는 방식이나 남의 도구를 말하는 문장일 수 있으면 그렇게 볼 글. 없으면 빈 글
// 도구의 이름을 목록으로 두지 않고, 문장이 "With X" 로 말하는 X 를 같은 쪽이 쓰지 않는다고 하는지(X-less, instead of X) 본다
const MEANS = /^(?:with|by|using|by using|when using|if you use|when you use)\s+([^,]{2,80}),/i, MEANS_KO = /^([가-힣A-Za-z -]{2,30}?)(?:을|를|로|으로)?\s*(?:쓰|사용하|이용하)(?:면|는 (?:경우|방식))/;
const SUBJECT = /^((?:[\w-]+\s+){0,3}?[\w-]+)\s+(?:is|are|was|were|can|may|must|will|would|should|has|have|do|does)\b/i;
const OTHERS = /^(?:[^,]{0,40},\s*)?(?:existing|other|traditional|conventional|alternative|competing|legacy|older)\s+(?:[\w-]+\s+){0,3}?(?:tools?|solutions?|approach(?:es)?|systems?|frameworks?)\b|^(?:기존|다른|종래의?|전통적인)\s[^.]{0,20}?(?:도구|방식|해법|방법)들?[은는이]/i;
const THEIRS = /\b[Tt]he ([A-Z][\w-]+)(?:'s)? (?:solution|tool|approach|method|algorithm)\b/;
const PLAIN_WORD = /^(?:th(?:e|is|at|ese|ose)|when|with|using|your|table|data|database|migration|column|schema|change|step|process|tool|version)$/;
const refusing = (w) => (/[가-힣]/.test(w)
  ? new RegExp(`${w}(?:을|를|은|는)?\\s*(?:(?:쓰지|사용하지|이용하지)\\s*않|안\\s*쓰|대신|없이|버리|버렸|그만)`)
  : new RegExp(`\\b${w}s?-?less\\b|\\b(?:without|instead of|rather than|not using|no longer us(?:e|es|ing)|stopped using|mov(?:e|ed|es|ing) away from|avoid(?:s|ed|ing)?|abandon(?:ed|s)?|got rid of|(?:do|does|did)(?: not|n't) (?:use|rely on)) (?:(?:any|the|using|database) )?${w}s?\\b`, 'i'));
const meansOf = (whole) => (MEANS.exec(whole) ?? MEANS_KO.exec(whole) ?? (OPENING.test(whole) ? null : SUBJECT.exec(whole)))?.[1] ?? '';
export function doubtIn(page, whole, group) {
  const theirs = THEIRS.exec(whole)?.[1], own = groupNames(group);
  if (OTHERS.test(whole) || (theirs && ![...own.all, ...own.whole].some((w) => w.includes(fold(theirs))))) return whole;
  const said = meansOf(whole), names = [...new Set((said.toLowerCase().match(/[a-z][a-z-]{3,}|[가-힣]{2,}/g) ?? []).map((w) => w.replace(/s$/, '')))].filter((w) => !PLAIN_WORD.test(w) && !own.all.includes(fold(w)));
  const lines = names.length ? page.split(EDGE).filter((l) => l && l.length < 1000).map((l) => bared(l.replace(BULLET, ''))) : [];
  for (const no of names.map(refusing).filter((re) => !re.test(whole))) {
    const hits = lines.filter((l) => no.test(l)), hit = hits.find((l) => /\b(?:we|our)\b|우리/i.test(l)) ?? hits[0];
    if (hit) return hit.slice(0, 240);
  }
  return '';
}

// ---------- 전제 ----------

export const LEAKED = /[.;,]?[ \t]*가정이면 가정이라고 적음\.?/g; // 틀의 안내문이 결과의 전제와 조정 까닭에 그대로 남은 세션이 있었다
export const leakProblem = (text) => (text.search(LEAKED) < 0 ? '' : '틀의 안내문이 결과에 남음: "가정이면 가정이라고 적음". 전제 줄과 적용 항목에서 그 말을 지우고, 사용자가 말하지 않은 전제마다 끝에 "(가정)" 을 붙임');
const MARKED = /가정|미정|미상|미지정|미확인|추론|추정|정해지|정해져|정해야|정하지|모름|모르|알 ?수 ?없|언급|말하지|주어지|요청|사용자(?:가|의| 말| 지정)|지시|명시|저장소(?:에서| 맥락)|README|package\.json|확인(?:함|해야)|보류/; // 정해지면 다시 본다는 말은 전제가 아니라 덧붙인 말이다
// 사용자가 말한 것인지 가정인지 적지 않은 전제들. ";" 과 문장으로만 나눈다. 쉼표로 이은 것은 표시 하나를 함께 쓴다
export function unmarked(premise) {
  const own = premise.replace(LEAKED, '');
  if (/^\s*(?:모두 |전부 )?가정\s*[:：]|(?:모두|전부) 가정/.test(own)) return [];
  return own.split(/;|(?<=[^\d\s])\.(?=\s|$)/).map((s) => s.trim()).filter((s) => fold(s).length > 1 && !MARKED.test(s));
}
export function unmarkedSay(premise) {
  const bare = unmarked(premise).map((s) => `"${s}"`).join(', ');
  return bare ? [`적용 대상 전제: 사용자가 말한 것인지 가정인지 적지 않은 것이 있음: ${bare}. 저마다 끝에 하나를 붙임: 요청에 그 말이 있으면 "(요청)", 저장소에서 보았으면 "(저장소에서 확인)", 아니면 "(가정)"`] : [];
}
