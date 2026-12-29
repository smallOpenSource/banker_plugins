// review-places.mjs: 검수 답의 원문에서 지적마다의 자리를 뽑아, 그 자리의 글이 검수 때의 원고와 달라졌는지 잰다.
// 바뀌었는지만 알 수 있다. 지적대로 고쳐졌는지는 말하지 않는다. vendor-check.mjs 가 쓴다.
const flat = (text) => text.normalize("NFC").replace(/\s+/g, " ").trim();
const LOOSE = 5; // 이보다 많은 줄에 있는 말은 그것만으로 자리를 가리지 못함

/** 검수 답이 적은 지적의 수. 적지 않았으면 null. 줄 하나를 다 차지한 것을 먼저 본다. */
function totalIn(answer) {
  const alone = [...answer.matchAll(/^[\s*#>_-]*(?:총\s*)?지적\s*(?:사항\s*)?[::]?\s*(\d+)\s*건(?:입니다)?[\s*_.]*$/gm)].pop();
  if (alone) return Number(alone[1]);
  // 글 속의 "기밀 지적 0건" 은 한 항목의 말일 수 있어, 0 은 줄 하나를 다 차지한 것만 받는다. "지적 없음" 은 목록이 없는 답의 것만
  const inline = Number([...answer.matchAll(/지적\s*(\d+)\s*건/g)].pop()?.[1] ?? 0);
  if (inline) return inline;
  return /^[\s*#>_]*지적\s*(?:사항\s*)?(?:없음|없습니다)[\s*_.]*$/m.test(answer) && !/^\s*(?:[-*+•|]|\d+[.)])\s*\S/m.test(answer) ? 0 : null;
}

const NUMBERED = /^[\s*#>|-]*(?:no\.?\s*|지적\s*|finding\s*)?\[?(\d{1,3})\]?\s*(?:\*\*)?\s*(?:[.):|]|번(?=[\s.:])|$)/i;

/** 1부터 차례로 번호가 붙은 글의 묶음들. 번호가 건너뛰는 줄은 앞 항목의 글로 본다. */
function numberedRuns(answer) {
  const runs = [];
  for (const line of answer.split(/\r?\n/)) {
    const no = Number(NUMBERED.exec(line)?.[1] ?? 0), run = runs[runs.length - 1];
    if (no === 1) runs.push([line]);
    else if (run && no === run.length + 1) run.push(line);
    else if (run && !/^[\s*#]*(?:총\s*)?지적\s*\d+\s*건/.test(line)) run[run.length - 1] += `\n${line}`;
  }
  return runs.map((run) => run.map((text, i) => ({ no: i + 1, ...splitFinding(text.replace(NUMBERED, "").trim(), /\|\s*$/.test(NUMBERED.exec(text)[0])) })));
}

const UNFOUNDED = /^[\s*#>_]*자료에\s*없는\s*요건[\s*_]*(?:[::](.*))?$/, ITEM = /^\s*(?:[-*+•]|\d+[.)])\s+(?=\S)/, NONE = /^없(?:음|습니다)\.?$/;
/** 목록이 끝난 줄. 지적이나 제목이 시작되거나, 목록에 적은 것이 있는데 번호가 1 로 돌아온 줄. */
const endsList = (line, some) => /^[\s*#>_]*(?:총\s*)?지적\s*(?:사항\s*)?[::]?\s*(?:\d|없)/.test(line) || /^\s*#/.test(line) || (some && /^\s*\**(?:no\.?\s*)?1\**\s*[.):|]/i.test(line));
/** 검수 답을 { list, rest } 로 가른다. list 는 "자료에 없는 요건" 에 적은 것(없다고 했으면 빈 배열, 적지 않았으면 null), rest 는 그 목록을 뺀 답. */
export function unfoundedIn(answer) {
  const lines = answer.split(/\r?\n/), at = lines.findIndex((l) => UNFOUNDED.test(l)), said = [];
  if (at < 0) return { list: null, rest: answer };
  const add = (line) => { const text = flat(line.replace(ITEM, "").replace(/\*\*|^\s*```\w*\s*$/g, "")); if (text) said.push(text); };
  let end = at + 1;
  add(UNFOUNDED.exec(lines[at])[1] ?? "");
  for (; end < lines.length && !endsList(lines[end], said.length > 0); end += 1) add(lines[end]);
  return { list: said.length ? said.filter((t) => !NONE.test(t)) : null, rest: [...lines.slice(0, at), ...lines.slice(end)].join("\n") };
}

/**
 * 검수 답의 지적: { total, items: [{ no, where, rest }] }. total 은 답이 적은 수이고, 적지 않았으면 가른 수. 세지 못했으면 null.
 * "전달했습니다" 라고만 쓴 답과 번호 없는 목록을 0건으로 세어, 검수에서 나온 것이 없다고 알린 세션이 있다. 0 은 답이 그렇게 말한 때만이다.
 */
export function findingsIn(text) {
  const answer = unfoundedIn(text).rest;
  const runs = numberedRuns(answer), told = totalIn(answer);
  if (told === 0) return { total: 0, items: [] };
  const items = runs.find((r) => r.length === told) ?? runs.sort((a, b) => b.length - a.length)[0] ?? [];
  return items.length ? { total: told ?? items.length, items: items.slice(0, told ?? items.length) } : { total: null, items: [] };
}

const PLACE_LABEL = /(?:^|[\s*(])(?:자리|위치|대상|location|where)\*{0,2}\s*(?:[::]|(?=\())\*{0,2}/i;
const REST_LABEL = /(?:^|[\s*.])(?:문제|지적|이유|까닭|problem|issue)\*{0,2}\s*[::]/i;
const FIX_LABEL = /(?:^|[\s*.])(?:(?:고칠|수정)\s*(?:방향|제안)|제안|권고|fix)\*{0,2}\s*[::]/i;
const LOCATOR = /§|\d\s*(?:절|장|행)|\bL\d|\blines?\s*\d|\b[A-Z]{2,4}-\d/i;

/** 지적의 글을 { where: 자리, rest: 문제 } 로 가른다. 이름표가 없으면 표(isRow)의 칸이나 첫 콜론 앞을 자리로 보고, 그것도 없으면 고칠 방향 앞까지 모두. */
function splitFinding(text, isRow) {
  const fix = FIX_LABEL.exec(text), body = fix ? text.slice(0, fix.index) : text;
  const cells = body.split(/\s\|\s/);
  if (isRow && cells.length > 1) return { where: cells[0], rest: cells[1] };
  const label = PLACE_LABEL.exec(body);
  const from = label ? body.slice(label.index + label[0].length) : body, rest = REST_LABEL.exec(from);
  if (label && rest) return { where: from.slice(0, rest.index), rest: from.slice(rest.index) };
  if (label) return { where: from, rest: "" };
  const lead = /^.{1,80}?(?:[::]\s|\s-\s)/.exec(body)?.[0];
  return lead && LOCATOR.test(lead) ? { where: lead, rest: body.slice(lead.length) } : { where: body, rest: "" };
}

/** 지적을 답에 옮길 짧은 말로. 검수자의 글자 그대로 앞부분만 쓴다. */
export function briefOf({ where, rest }) {
  const said = flat((rest || where).replace(REST_LABEL, " ").replace(/\*\*/g, ""));
  return said.length > 90 ? `${said.slice(0, 90)}...` : said;
}

// ---------- 원고의 자리 ----------
const HEADING = /^ {0,3}(#{1,6})\s+(.+)$/;
/** 원고를 줄(빈칸을 줄임)과 절({ at, end, level, no, title })로. at 은 제목 줄, end 는 그 절이 끝난 다음 줄. */
function docOf(markdown) {
  const lines = markdown.split(/\r?\n/).map(flat);
  const heads = lines.flatMap((line, at) => {
    const [, marks, title] = HEADING.exec(line) ?? [];
    return marks ? [{ at, level: marks.length, no: /^\**(?:제\s*)?(\d+(?:\.\d+)*)/.exec(title)?.[1] ?? "", title: title.replace(/\*\*/g, "") }] : [];
  });
  const sections = heads.map((h, i) => ({ ...h, end: heads.slice(i + 1).find((n) => n.level <= h.level)?.at ?? lines.length }));
  return { lines, sections };
}
const bodyOf = (doc, s) => doc.lines.slice(s.at + 1, s.end).filter(Boolean).join("\n");
const cellsIn = (line) => (line.startsWith("|") ? line.split("|").map((c) => c.replace(/\*\*/g, "").trim()) : []);
/** 요구사항 번호를 가진 줄. 지적이 적은 절 안(inside)의 것이 먼저이고, 그 가운데 그 번호를 정한 줄(관련 칸에 적힌 것이 아니라 첫 번호 칸)이 먼저이다. */
function linesOfId(lines, id, inside) {
  const all = lines.flatMap((l, i) => (new RegExp(`(?<![A-Za-z])${id}(?!\\d)`).test(l) ? [i] : [])), near = all.filter(inside), from = near.length ? near : all;
  const own = from.filter((i) => cellsIn(lines[i]).find((c) => /^[A-Z]{2,4}-\d{1,3}$/.test(c)) === id);
  return own.length ? own : from;
}

/** 글이 적은 요구사항 번호. SFR-001~003 은 펼친다. */
function idsIn(text) {
  const plain = text.replace(/([A-Z]{2,4})-(\d{1,3})\s*[~∼-]\s*(?:\1-)?(\d{1,3})/g, (all, name, a, b) => (b - a > 0 && b - a < 40 ? Array.from({ length: b - a + 1 }, (_, i) => `${name}-${String(Number(a) + i).padStart(a.length, "0")}`).join(", ") : all));
  return [...new Set(plain.match(/\b[A-Z]{2,4}-\d{1,3}\b/g) ?? [])];
}
const ROWS = String.raw`\d+(?:\s*[-~]\s*L?\d+)?`;
const ROW_LISTS = new RegExp(String.raw`\blines\s*(${ROWS}(?:,\s+${ROWS})*)|(?:\bline\s*|\bL)(${ROWS})|(?<![-\d.§]|표\s*)(${ROWS}(?:,\s+${ROWS})*)\s*행`, "gi");
/** 글이 적은 줄 번호의 묶음 [처음, 끝](0부터). "90, 153~158행" 은 둘이다. */
function rowsIn(text) {
  return [...text.matchAll(ROW_LISTS)].flatMap((m) => (m[1] ?? m[2] ?? m[3]).split(",")).map((part) => { const [a, b = a] = part.match(/\d+/g).map(Number); return [a - 1, b - 1]; });
}
const quotesIn = (text) => [...text.matchAll(/"([^"\n]{4,})"|“([^”\n]{4,})”|「([^」\n]{2,})」|`([^`\n]{4,})`/g)].map((m) => flat(m.slice(1).find(Boolean)));
const sectionsIn = (text) => [...text.matchAll(/§\s*(\d+(?:\.\d+)*)|(?<![\d.])(\d+(?:\.\d+)*)\s*[절장](?!\s*(?:구성|구조|모두|이\s*모두))|(?<=[,/]\s*)(\d+\.\d+)(?=\s)/g)].map((m) => m[1] ?? m[2] ?? m[3]);

/** 인용한 말이 든 줄. 말 가운데를 "..." 로 줄였으면 앞뒤의 말이 모두 든 줄. */
function linesOfQuote(lines, quote) {
  const parts = quote.split(/\s*(?:\.{3}|…)\s*/).filter((p) => p.length > 1);
  return parts.length ? lines.flatMap((l, i) => (parts.every((p) => l.includes(p)) ? [i] : [])) : [];
}

const span = (from, end) => Array.from({ length: end - from }, (_, i) => from + i);
const has = (section, i) => i >= section.at && i < section.end;
/** 자리를 모은다. 이미 잡은 줄은 다시 잡지 않는다. */
function collector(lines) {
  const found = [], taken = new Set();
  const add = (name, all, section = null) => {
    const left = all.filter((i) => lines[i] && !taken.has(i));
    left.forEach((i) => taken.add(i));
    if (left.length) found.push({ name, lines: left, section });
  };
  return { found, taken, add };
}

/** 인용한 말 하나가 가리킨 줄을 더한다. 제목을 인용했으면 그 절 전체이고, 여러 줄에 흔한 말은 자리로 보지 않는다. */
function addQuote({ taken, add }, quote, hits, sections) {
  if (!hits.length || hits.length > LOOSE || hits.some((i) => taken.has(i))) return;
  const title = hits.length === 1 && sections.find((s) => s.at === hits[0]), shown = quote.length > 40 ? `${quote.slice(0, 40)}...` : quote;
  if (title) add(title.title, span(title.at, title.end), title);
  else hits.forEach((i) => add(`"${shown}"${hits.length > 1 ? `(${i + 1}행)` : ""}`, [i]));
}

/** 지적 하나가 가리킨 자리: [{ name, lines: [원고의 줄], section }]. section 이 있으면 절 전체를 가리킨 것. */
export function placesOf({ where, rest }, markdown) {
  const { lines, sections } = docOf(markdown), places = collector(lines), { taken, add } = places;
  const named = sectionsIn(where).flatMap((no) => sections.filter((s) => s.no === no).slice(0, 1)), inside = (i) => named.some((s) => has(s, i));
  const open = () => named.filter((s) => ![...taken].some((i) => has(s, i))), known = new Set(markdown.match(/\b[A-Z]{2,4}(?=-\d)/g) ?? []);
  for (const id of idsIn(where).filter((x) => known.has(x.split("-")[0]))) add(id, linesOfId(lines, id, inside));
  for (const [a, b] of rowsIn(where).filter(([x, y]) => y >= x && y < lines.length)) add(a === b ? `${a + 1}행` : `${a + 1}~${b + 1}행`, span(a, b + 1));
  for (const q of quotesIn(where)) {
    const hits = linesOfQuote(lines, q), near = hits.filter((i) => taken.has(i) || inside(i));
    addQuote(places, q, near.length ? near : hits, sections);
  }
  // 문제를 적은 글의 인용은, 자리를 절까지만 적었을 때 그 절 안에서 자리를 좁히는 데에만 쓴다
  const wide = open();
  for (const q of quotesIn(rest)) addQuote(places, q, linesOfQuote(lines, q).filter((i) => wide.some((s) => has(s, i))), sections);
  for (const s of open()) add(`§${s.no} ${s.title.replace(/^(?:제\s*)?[\d.]+\s*[장절]?\s*/, "")}`.trim(), span(s.at, s.end), s);
  return places.found;
}

/** 자리의 글이 지금 원고에서도 그대로인지. 절은 제목 아래의 글을 견준다. 제목만 바꾼 절은 그대로인 것이다. */
export function isSame(place, before, now) {
  const old = docOf(before), doc = docOf(now);
  if (!place.section) return place.lines.every((i) => doc.lines.includes(old.lines[i]));
  const body = bodyOf(old, place.section);
  return body ? doc.sections.some((s) => bodyOf(doc, s) === body) : doc.lines.includes(old.lines[place.section.at]);
}
