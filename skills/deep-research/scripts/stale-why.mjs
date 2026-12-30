// "unverified" 의 까닭 가운데, 표를 받기 전에 적어 두어 폐기된 주장을 그대로 말하는 것과 넣지 않은 검색어를 적은 것을 찾는다. 의존성 없음, Node 16.7 이상.
// 2026-12-31 Windows 세션(274w)은 "v20.x 의 rimraf.js 를 열어 보니 EBUSY 를 재시도 대상에 넣어 이 보고와 어긋남" 을 까닭에 적었다. 같은 말을 한 주장 C-5 가 1:2 로 폐기됐는데도 보고서에 그대로 실렸다.
// 같은 날 Rocky 8 세션(274r)은 넣지 않은 검색어 'Node 24 rmSync maxRetries Windows' 의 검색 요약에서 보았다고 적었다.
import { placesIn } from './left-out.mjs';
import { searchesIn, toolOutputs } from './web-log.mjs';

const text = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const list = (v) => (Array.isArray(v) ? v : []);
const letters = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const wordsIn = (s) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------- 폐기된 주장의 판정 ----------

// 맞거나 어긋난다는 말. "일치하는지 확인하지 못함" 은 판정이 아니다
const VERDICT = /어긋|맞지 ?않|맞음|맞다|일치|다름|다르|달라|반대(?:임|된|되|로)|모순|상충|틀림|틀렸|사실(?:임|이 아님|과)|\bcontradict|\b(?:in)?consistent\b/i, ASKING = /지(?:는|를|도)? ?[^.]{0,12}(?:못|않|없)/;
// 읽거나 확인하지 못했다는 말
const UNABLE = /(?:확인|읽|열|받|찾|검증|판정|판단|가리)(?:하|지)*지? ?(?:는 |도 )?(?:못|않)|잘려|잘림|잘렸|오류|HTTP|\b[45]\d\d\b|검색(?: 요약| 결과)?(?:에서|에)만|(?:대목|언급|말|내용|설명)[이은]? ?없/;

// 그 글이 주장의 출처를 말하는가. 주소(이슈와 PR 은 번호)나 파일 이름으로 본다
function namesSource(said, claim) {
  const urls = list(claim.sources).map((s) => text(s?.url)), keys = placesIn(said).map((p) => p.key);
  const files = urls.flatMap((u) => /\/([\w.-]+\.[a-z]\w{0,4})(?:[?#].*)?$/i.exec(u)?.[1] ?? []);
  return placesIn(urls.join(' ')).some((p) => keys.includes(p.key)) || files.some((f) => new RegExp(`(?<![\\w.-])${escaped(f)}(?![\\w-])`, 'i').test(said));
}
// 그 출처의 동작을 말하는 문장인가. 주장에 든 이름(EBUSY)을 출처의 이름 밖에서 함께 말할 때다. 주소만 있는 문장이나 "인용은 fs.md 의 절임" 은 들지 않는다
function saysSame(s, claim) {
  const names = (t) => t.replace(/https?:\/\/\S+|[\w./-]+\.[a-z]\w{0,4}(?![\w-])/gi, ' ').match(/[A-Za-z_]\w{3,}/g) ?? [], mine = names(text(claim.claim));
  return namesSource(s, claim) && !UNABLE.test(s) && names(s).some((n) => mine.includes(n));
}
// 까닭에서 폐기된 주장의 출처를 두고 판정한 문장. 없으면 빈 글. 읽지 못한 까닭만 적은 것은 그 출처를 말해도 둔다
function judgedIn(u, claim) {
  const why = text(u.why);
  if (!namesSource(`${text(u.text)} ${why}`, claim)) return '';
  return why.split(/[.!?]\s+/).find((s) => (VERDICT.test(s) && !ASKING.test(s)) || saysSame(s, claim)) ?? '';
}

// ---------- 넣지 않은 검색어 ----------

const QUERY = /검색(?:어|창|엔진)?[^."'\u201c\u2018`\u201d\u2019]{0,14}["'\u201c\u2018`]([^"'\u201c\u201d\u2018\u2019`]{4,120})["'\u201d\u2019`]|["'\u201c\u2018`]([^"'\u201c\u201d\u2018\u2019`]{4,120})["'\u201d\u2019`][^."'\u201c\u2018`\u201d\u2019]{0,10}검색(?!(?:은|을|도)? ?하지)/g;
const OWN = /research\.json|finish\.json|report\.md/; // 이 세션이 적은 글을 되비추는 명령

// 까닭에 따옴표로 적은 검색어 가운데 이 대화가 넣지 않은 것. 낱말이 모두 한 검색에 들었거나, 도구가 낸 글(결과의 제목)에 있으면 뺀다. 기록에 검색이 없으면 모르는 것이라 빈 배열
function unasked(why, env) {
  const said = [...why.matchAll(QUERY)].map((m) => m[1] ?? m[2]).filter((q) => wordsIn(q).length > 1), hunt = said.length ? searchesIn(env) : null;
  const asked = hunt ? [...hunt.words, ...hunt.blocked, ...hunt.unread.map((u) => u.query)].map((q) => new Set(wordsIn(String(q)))) : [];
  const left = asked.length ? said.filter((q) => !asked.some((a) => wordsIn(q).every((w) => a.has(w)))) : [], outs = left.length ? toolOutputs(env) : [];
  if (!outs) return [];
  const shown = outs.filter((o) => !OWN.test(o.input) || /\sfetch\s/.test(o.input)).map((o) => letters(o.out));
  return left.filter((q) => !shown.some((o) => o.includes(letters(q))));
}

// ---------- 알리고, 끝내 고치지 않으면 바꿈 ----------

// 고칠 줄 [{ at, ids: 폐기된 주장의 번호들, queries: 넣지 않은 검색어들, say }]. refuted 는 폐기된 주장들
export function staleWhys(unverified, refuted, env) {
  return list(unverified).map((u, at) => {
    const judged = refuted.map((c) => ({ id: text(c.id), said: judgedIn(u, c) })).filter((j) => j.said), ids = judged.map((j) => j.id), queries = unasked(text(u.why), env);
    const say = [
      ...(ids.length ? [`폐기된 주장 ${ids.join(', ')} 의 출처를 두고 판정을 적음: "${judged[0].said}". "why" 에서 그 문장을 빼고, 확인하지 못한 까닭만 남김`] : []),
      ...(queries.length ? [`이 세션의 기록에 없는 검색어를 적음: ${queries.map((q) => `"${q}"`).join(', ')}. 정말 넣은 검색어로 고치거나 뺌`] : []),
    ];
    return { at, ids, queries, say: `unverified ${at + 1}번째: ${say.join('. ')}` };
  }).filter((r) => r.ids.length || r.queries.length);
}
// 판정이 남은 까닭은 폐기된 주장을 가리키는 말로 바꾸고, 넣지 않은 검색어에는 기록이 없다고 덧붙인다
export function settled(unverified, rows) {
  return unverified.map((u, i) => {
    const r = rows.find((x) => x.at === i);
    if (!r) return u;
    return { ...u, why: r.ids.length ? `폐기된 주장 ${r.ids.join(', ')} 참조` : `${text(u.why).replace(/[\s.]+$/, '')} (이 세션의 기록에서 ${r.queries.map((q) => `"${q}"`).join(', ')} 검색을 찾지 못함)` };
  });
}
