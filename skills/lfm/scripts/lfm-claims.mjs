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
