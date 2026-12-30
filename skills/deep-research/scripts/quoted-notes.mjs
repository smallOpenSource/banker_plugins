// 보고서에 그대로 나가는 마무리 글("conflicts", 주소를 단 "missed")과 "읽었다" 고 적은 쪽을, 이 세션이 정말 받은 것과 대조한다. 의존성 없음, Node 16.7 이상.
// 2026-12-28 macOS Codex 세션(268mx)은 검증자가 잘못 읽은 말을, 그 이슈를 열지 않고 "conflicts" 에 옮겼다. 이슈 64016 에 없는 말이 보고서에 실렸고, "pages" 에는 읽은 쪽으로 적혔다.
import { isSearchPage, parsed } from './open-log.mjs';
import { compare } from './page-text.mjs';
import { numbersIn, urlsIn } from './left-out.mjs';

const text = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const short = (s) => (s.length > 60 ? `${s.slice(0, 60)}...` : s);
const bare = (url) => url.replace(/#.*$/, '').replace(/\/$/, '');
const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const sourcesOf = (item) => (Array.isArray(item?.sources) ? item.sources : []).filter(isObject);
const QUOTE = '<그 쪽 원문의 글자 그대로>', isBlank = (s) => !s || /^<[^<>]*>$/.test(s);
const NO_BODY = '그 쪽의 말을 옮기지 않고, 이 줄 대신 "missed" 에 번호, 주소, 받은 오류를 글로 적음';

// 적을 꼴. ids 가 없으면 "missed" 의 것
export const noteShape = (ids, urls) => ({ ...(ids ? { id: ids } : {}), sources: urls.map((url) => ({ url, quote: QUOTE })), note: ids ? '<주장과 무엇이 엇갈리는지>' : '<조사하지 못한 것과 그 까닭>' });
// 이 세션이 쓴 말만. 원문의 대목은 뺀다
export const saidIn = (item) => (isObject(item) ? [text(item.id), text(item.note)].filter(Boolean).join(': ') : text(item));
// 견주기에 쓸 글. 이 세션이 쓴 말에 출처의 주소를 붙인다
export const noteText = (item) => [saidIn(item), ...sourcesOf(item).map((s) => text(s.url))].join(' ').trim();
// 보고서에 실을 글. 대목을 곁에 두어 읽는 사람이 견줄 수 있게 한다
export const sayNote = (item) => (isObject(item) ? `${saidIn(item).replace(/[\s.]+$/, '')}. 원문 대목: ${sourcesOf(item).map((s) => `"${text(s.quote)}" ${text(s.url)}${s.unmatched === '' ? '' : ' (원문과 대조하지 못함)'}`).join(' / ')}` : text(item));

// 이 조사의 폴더와 검증자의 폴더에 받아 둔 글과 견준다. 어디서든 같으면 그 대목은 그 쪽에 있다
function compareAll({ dir, others }, url, quote) {
  const mine = compare(dir, url, quote);
  return mine?.same ? mine : others.map((d) => compare(d, url, quote)).find((r) => r?.same) ?? mine;
}

// ---------- 검증자의 까닭에 붙은 대목 ----------

const TOLD = /(?:^|[\s.,(])원문(?: 대목)? ?: ?(?=["\u201c])/, PAIR = /["\u201c]((?:(?!["\u201d]\s*[(<]?https?:).)+)["\u201d]\s*[(<]?(https?:\/\/[^\s|>]+)/g;
// 까닭 끝의 `원문: "<대목>" <주소> / "<대목>" <주소>` 를 떼어 낸다. 대목만 있고 까닭이 없으면 떼지 않는다
export function splitWhy(said) {
  const at = TOLD.exec(said), tail = at ? said.slice(at.index + at[0].length) : '';
  const quotes = [...tail.matchAll(PAIR)].map((m) => ({ quote: text(m[1]), url: urlsIn(m[2])[0] })).filter((q) => q.url);
  const why = [said.slice(0, at?.index), tail.replace(PAIR, ' ')].map((s) => s.replace(/^[\s/.,)>]+|[\s/.,(]+$/g, '')).filter(Boolean).join('. ');
  return quotes.length && why ? { why, quotes } : { why: said, quotes: [] };
}
// `<대목> " 와 " <대목>` 처럼 한 주소 앞에 이어 적은 대목들. 사이의 글에 주소가 있으면 앞 대목은 그 쪽의 것이다. 사이의 글이 말이 아니라 코드면(if (x == "a") {) 가릴 수 없어 null
// 2026-12-30 Rocky 8 세션(270r)의 보고서는 이렇게 적은 두 대목을 하나로 보고, 받은 쪽에 있는 대목을 "없는 대목임" 이라고 했다
function partsOf({ quote, url }) {
  const cells = quote.split(/["\u201c\u201d]/), between = cells.filter((_, i) => i % 2);
  if (cells.length < 3 || cells.length % 2 === 0 || between.some((s) => !/^[\s/,]*$|[가-힣]|^\s*(?:and|or)\s*$/i.test(s))) return null;
  return cells.flatMap((s, i) => (i % 2 || !text(s) ? [] : [{ quote: text(s), url: between.slice(i / 2).flatMap(urlsIn)[0] ?? url }]));
}
// 까닭의 대목 하나를 견준다. 통째로 없으면 나눠 저마다 견준다. 나눌 수 없으면 { mixed: true } 이고, 없다고 하지 않는다
function compareWhy(dirs, q) {
  const whole = compareAll(dirs, q.url, q.quote);
  if (!whole?.lost || !/["\u201c\u201d]/.test(q.quote)) return whole && { ...whole, url: q.url };
  const parts = partsOf(q);
  if (!parts) return { mixed: true };
  const all = parts.map((p) => { const got = compareAll(dirs, p.url, p.quote); return got && { ...got, url: p.url, isPart: true }; });
  return all.find((r) => r?.lost) ?? (all.every((r) => r?.same) ? { same: true } : null);
}
const sayLost = (got) => (got.isPart ? `받은 원문에 없는 대목이 있음: "${short(got.lost)}"` : '받은 원문에 없는 대목임');
// 대목마다 받은 글과 견준 결과를 적어 둔다. 같으면 빈 글
export const matchWhy = (dirs, quotes) => quotes.map((q) => { const got = compareWhy(dirs, q); return { ...q, unmatched: got?.same ? '' : got?.lost ? sayLost(got) : '원문과 대조하지 못함' }; });
export const sayWhy = (v) => `${v.why}${v.quotes?.length ? `. 원문 대목: ${v.quotes.map((q) => `"${q.quote}" ${q.url}${q.unmatched === '' ? '' : ` (${q.unmatched ?? '원문과 대조하지 못함'})`}`).join(' / ')}` : ''}`;
// "반증" 의 까닭에 원문 대목이 없거나, 받은 글과 맞지 않는 것. vote 가 한 번만 알린다
export function whyWrong(dirs, { id, quotes }) {
  if (!quotes.length) return [`${id}: 반증의 까닭에 원문 대목이 없음. 까닭의 끝에 원문: "<받은 글의 글자 그대로>" <주소> 를 붙임. 원문을 받지 못했거나 셈만으로 반증했으면 그대로 둠`];
  return quotes.flatMap((q) => {
    const got = compareWhy(dirs, q), url = got?.url ?? q.url;
    if (got?.mixed) return [`${id}: 따옴표가 섞여 어디까지가 원문의 대목인지 가릴 수 없음: "${short(q.quote)}". 대목마다 뒤에 주소를 붙임: "<대목>" <주소> / "<대목>" <주소>`];
    if (!got) return [`${id}: 원문을 받지 않은 쪽의 대목임: ${short(url)}. fetch 로 받아 글자 그대로인지 봄. 받지 못하면 그대로 둠`];
    return got.lost ? [`${id}: 받은 원문에 없는 대목임: "${short(got.lost)}" ${short(url)} (원문: ${got.file}). 원문의 글자로 고치고, 그 말이 없으면 까닭도 고침`] : [];
  });
}

const isEmpty = (quote) => !quote || quote === QUOTE;
const noQuote = (url) => ({ say: `근거 대목("quote")이 없음: ${short(url)}` });
// 원문과 견주지 못한 쪽. 이 세션이 다른 도구로 읽었으면 "대조하지 못함" 으로 싣고, 받지 못했으면 돌려보낸다
function unseenWrong(ctx, url, quote, why) {
  if (!['read', 'unknown'].includes(ctx.own(url))) return { say: `본문을 받지 못한 쪽임(${why}): ${short(url)}. ${NO_BODY}` };
  return isEmpty(quote) ? noQuote(url) : null;
}
// 출처 하나. { say, fetch: 받을 주소 } 이거나 null. 견주지 못한 까닭은 s.unmatched 에 둔다
function sourceWrong(ctx, s) {
  const url = text(s.url), quote = text(s.quote), u = parsed(url);
  if (!u || isSearchPage(u)) return { say: `출처가 연 쪽의 주소가 아님: ${short(url) || '(비었음)'}` };
  const got = compareAll(ctx, url, quote);
  s.unmatched = got?.same ? '' : got?.why ?? '원문을 받지 않음';
  if (!got) return { say: `이 세션이 원문을 받지 않은 쪽임: ${short(url)}`, fetch: url };
  if (got.why) return unseenWrong(ctx, url, quote, got.why);
  if (isEmpty(quote)) return noQuote(url);
  return got.same ? null : { say: `받은 원문에 없는 대목임: "${short(got.lost)}" ${short(url)} (원문: ${got.file})` };
}

// "note" 에 적은 주소와 이슈 번호 가운데 출처에도 주장에도 없는 것
function looseIn(ctx, sources, note) {
  const urls = sources.map((s) => bare(text(s.url))), known = [...sources.map((s) => `${text(s.url)} ${text(s.quote)}`), ...ctx.claims.values()].join('\n');
  return [...new Set([...urlsIn(note).filter((u) => !urls.includes(bare(u))), ...numbersIn(note).filter((n) => !new RegExp(`(?<!\\d)${n}(?!\\d)`).test(known))])];
}

// 대목을 단 줄
function objectWrong(ctx, key, item) {
  const ids = text(item.id).match(/C-\d+/g) ?? [], sources = sourcesOf(item), note = text(item.note), loose = looseIn(ctx, sources, note);
  return [
    ...((key === 'conflicts' && ctx.claims.size && !ids.length) || ids.some((id) => !ctx.claims.has(id)) ? [{ say: '"id" 가 있는 주장의 번호(예: "C-1")가 아님' }] : []),
    ...(isBlank(note) ? [{ say: `"note" 가 비었음. ${key === 'missed' ? '조사하지 못한 것과 그 까닭을' : '읽은 대목이 주장과 무엇이 엇갈리는지'} 적음` }] : []),
    ...(sources.length ? sources.map((s) => sourceWrong(ctx, s)).filter(Boolean) : [{ say: '"sources" 가 비었음. 이 세션이 받아 읽은 쪽의 주소와 대목을 적고, 없으면 이 줄을 뺌' }]),
    ...(loose.length ? [{ say: `"note" 에 대목 없이 적은 자료가 있음: ${loose.map(short).join(', ')}. 그 쪽의 대목을 "sources" 에 더하거나 뺌` }] : []),
  ];
}

// 글로만 온 "conflicts". 앞의 꼴이거나 검증자의 말을 옮긴 것이다. 글에서 번호와 주소를 옮겨 채운 꼴을 보인다
function stringWrong(ctx, item) {
  const ids = [...new Set(item.match(/\bC-\d+/g) ?? [])].filter((id) => ctx.claims.has(id)).join(', '), urls = [...new Set(urlsIn(item))].filter((u) => parsed(u) && !isSearchPage(parsed(u)));
  const shape = JSON.stringify(noteShape(ids || (ctx.claims.size ? 'C-<번호>' : ''), urls.length ? urls : ['<받아 읽은 주소>']));
  return [{ say: `글로만 적어 받지 않음: "${short(item)}". 이 꼴로 바꿈: ${shape}. 받아 읽은 대목이 없으면 이 줄을 뺌` }, ...urls.filter((u) => !compareAll(ctx, u, '')).map((u) => ({ say: `이 세션이 원문을 받지 않은 쪽임: ${short(u)}`, fetch: u }))];
}

// "missed" 의 글에 든 주소. 받지 못한 쪽이면 되고, 본문을 받은 쪽이면 대목이 있어야 한다. 연 쪽 목록에 없는 주소는 research-report.mjs 가 따로 알린다
function missedWrong(ctx, item) {
  return urlsIn(item).filter((u) => parsed(u) && !isSearchPage(parsed(u)) && ctx.isListed(u) && !ctx.isShut(u)).flatMap((u) => {
    const got = compare(ctx.dir, u, '');
    if (got?.why || (!got && ctx.own(u) === 'failed')) return [];
    const how = `그 쪽의 말이면 이 꼴로 바꿈: ${JSON.stringify(noteShape('', [u]))}. 찾는 대목이 없었으면 그 까닭을 "pages" 의 "read" 에 적고 여기서는 주소를 뺌`;
    return [got ? { say: `본문을 받은 쪽을 대목 없이 적음: ${short(u)}. ${how}` } : { say: `이 세션이 원문을 받지 않은 쪽임: ${short(u)}. ${how}`, fetch: u }];
  });
}

// 한 줄에서 고칠 것 [{ say, fetch }]
// ctx: { dir, others: 검증자의 폴더들, own: ownReads 의 답, claims: 번호와 글의 Map, isListed(url): 누가 연 쪽인가, isShut(url): 읽지 못했다고 적은 쪽인가 }
export function noteWrong(ctx, key, item) {
  if (isObject(item)) return objectWrong(ctx, key, item);
  if (!text(item)) return [];
  return key === 'conflicts' ? stringWrong(ctx, text(item)) : missedWrong(ctx, text(item));
}
export const notesWrong = (ctx, data) => ['missed', 'conflicts'].flatMap((key) => (Array.isArray(data[key]) ? data[key] : []).flatMap((item, i) => noteWrong(ctx, key, item).map((w) => ({ ...w, say: `${key} ${i + 1}번째: ${w.say}` }))));

// 읽었다고 적었으나 이 세션이 받은 적이 없는 쪽. 주장의 출처는 대목을 따로 견주므로 뺀다. 기록을 읽지 못해 모르면 묻지 않는다
export function pagesWrong(own, data, by = new Map()) {
  const used = data.claims.flatMap((c) => sourcesOf(c).map((s) => bare(text(s.url)))), said = [...new Set((data.pages ?? []).filter((p) => p.read === true).map((p) => text(p.url)))];
  return said.filter((url) => parsed(url) && !isSearchPage(parsed(url)) && !used.includes(bare(url))).flatMap((url) => {
    const how = own(url);
    if (how !== 'none' && how !== 'failed') return [];
    if (how === 'failed') return [{ url, say: `pages: 본문을 받지 못한 쪽을 읽었다고 적음: ${short(url)}. "read" 에 받은 오류를 적음` }];
    return [{ url, say: `pages: 이 세션이 연 기록이 없는 쪽을 읽었다고 적음: ${short(url)}. ${by.has(bare(url)) ? '검증자만 연 쪽은 스크립트가 출처 목록에 적으므로 이 줄을 뺌' : '이 줄을 뺌'}. 이 세션이 쓸 쪽이면 fetch 로 받아 읽음` }];
  });
}
