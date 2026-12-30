// 02-spec.md as the ledger reads it: by its sections and lines, never by what a sentence means. One run settled a refusal
// nobody had asked for in a section of its own ("추가 범위 결정"), built it, and neither a criterion nor the last answer
// named it; the same run stored `--due=<date>` as a title without a word. So the spec has a fixed form with one section
// for what the request does not say, whose lines all go before a person, and four lines there that cannot stay empty.
import { createHash } from "node:crypto";

export const DECIDED = "요청 밖에서 정한 것";
// The sections of the form by how their titles begin, with those of ultra-interview's own text ("정한 것", "가정", "셈"). A
// section of any other name is not part of it.
const SETTLED = "정한 것";
const FORM = [DECIDED, SETTLED, "사용자 답변", "사용자 요청", "요청 원문", "조사", "항목", "가정", "전문가", "수용 기준", "모호도", "셈"];
// The shapes of input the spec has to settle. With "모르는 옵션" left open, one run's critics had it refused, taken back and
// refused again over eight rounds, a principle of the plan against a criterion.
const SHAPES = [["붙여 쓴 값", "(--옵션=값)"], ["되풀이", "(같은 옵션이나 값을 두 번)"], ["자리", "(옵션이 앞, 가운데, 뒤)", "모두 받음"], ["모르는 옵션", "(이름을 틀렸거나 없는 옵션)", "지금 동작 그대로"]];
const NOT_HERE = "해당 없음";
// Two runs of 43 took the option only before the title, or only after it, as "the narrowest": the request had asked for the
// option, said nothing of its place, and the usual way to type it was refused.
const PLACED = "자리";
export const ANYWHERE = '요청이 새로 받으라고 한 옵션은 어느 자리에 와도 뜻이 하나면 모두 받음. 자리를 거절하는 것은 그 자리에서 뜻이 둘로 갈릴 때(줄에 "두 뜻: <갈리는 두 뜻>" 을 더함)와 '
  + '요청이 자리를 정했을 때(줄에 요청: "<자리를 말한 문장 그대로>" 를 더함)만임';
const SHOWN = 40;

export const SPEC_FORM = "02-spec.md 는 `## ` 절 여섯으로 나눈다: 사용자 답변 원문, 항목과 가정, 전문가 작업 방식, 수용 기준, 요청 밖에서 정한 것, 모호도 셈. "
  + `요청에도 저장소 문서에도 없는데 정한 것은 모두 \`## ${DECIDED}\` 에 한 줄에 하나씩 적는다(장부가 그대로 사람이 볼 것에 넣음). `
  + `그 절에는 이 네 줄이 꼭 있다: ${SHAPES.map(([name, what, or = "받음"]) => `\`- ${name}${what}: <${or}${name === PLACED ? "" : " 또는 오류로 거절"}>(AC-n)\``).join(", ")}. ${ANYWHERE}. 새로 받는 옵션이나 인자가 없으면 콜론 뒤에 "${NOT_HERE}: <까닭>" 을 적는다`;

export const flat = (s) => String(s).replace(/[`*]/g, "").replace(/\s+/g, " ").trim();
const cut = (s, max) => (flat(s).length > max ? `${flat(s).slice(0, max)} (줄임)` : flat(s));
const hashed = (s) => createHash("sha256").update(flat(s)).digest("hex").slice(0, 12);

export const AC_LINE = /^\s*(?:[-*+]\s+|\|\s*|#+\s+)?\**(AC-[A-Za-z0-9]+(?:-\d+)?)(?![\w-])/;

// The criteria in order: Map(id -> text), a line and the indented lines under it.
export function criteriaOf(spec) {
  const out = new Map();
  let id = null;
  for (const line of spec.split("\n")) {
    const begun = AC_LINE.exec(line)?.[1];
    if (begun && !out.has(begun)) out.set(id = begun, line.trim());
    else if (id && !begun && /^\s+\S/.test(line)) out.set(id, `${out.get(id)}\n${line.trimEnd()}`);
    else id = null;
  }
  return out;
}

const inForm = (title) => FORM.some((name) => title.startsWith(name)) || /^요청\s*(?:\(|$)/.test(title);

// [{ title, lines }] by the headings of level 1 and 2, and the deeper ones that bear a name of the form. `title` is ""
// for what stands under the document's own title.
function sectionsOf(text) {
  const out = [{ title: "", lines: [] }];
  let fenced = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(?:```|~~~)/.test(line)) fenced = !fenced;
    const [, marks, name] = (!fenced && /^(#{1,6})\s+(.+?)\s*#*$/.exec(line)) || [];
    const title = name && flat(name);
    if (title && (marks.length === 2 || inForm(title))) out.push({ title, lines: [] });
    else if (title && marks.length === 1) out.push({ title: "", lines: [] });
    else out.at(-1).lines.push(line);
  }
  return out;
}

const RULE = /^[\s:|-]+$/;
const BULLET = /^\s*(?:[-*+]|\d+[.)])\s+/;
const isRow = (line) => /^\s*\|/.test(line);
const isHead = (line, next = "") => isRow(line) && RULE.test(next) && next.includes("-");
const wordsOf = (line) => (isRow(line) ? line.split("|").map((c) => c.trim()).filter(Boolean).join(", ") : line.replace(BULLET, "").trim());

// What stands in a section: one entry a list item, table row or line, the indented lines under it included. Criteria (with
// theirs), table heads and marks are left out.
function entriesOf(lines) {
  const out = [];
  let under = null; // whose indented lines these are: an entry's, a criterion's ("AC"), or nobody's
  lines.forEach((line, i) => {
    if (AC_LINE.test(line)) under = "AC";
    else if (under && /^\s+\S/.test(line) && !BULLET.test(line)) { if (under === "entry") out.push(`${out.pop()} ${line.trim()}`); }
    else if (under === "AC" && /^\s+\S/.test(line)) return;
    else if (!line.trim() || RULE.test(line) || /^\s*(?:```|~~~|#)/.test(line) || isHead(line, lines[i + 1])) under = null;
    else {
      out.push(wordsOf(line));
      under = "entry";
    }
  });
  return out.map(flat).filter((s) => s && !/^\(?없음\.?\)?$/.test(s));
}

const decidedIn = (sections) => sections.filter((s) => s.title.startsWith(DECIDED)).flatMap((s) => entriesOf(s.lines));
const strayIn = (sections) => sections.filter((s) => s.title && !inForm(s.title)).map((s) => ({ title: s.title, entries: entriesOf(s.lines) })).filter((s) => s.entries.length);
const idsIn = (line) => line.match(/\bAC-[A-Za-z0-9]+(?:-\d+)?/g) ?? [];
const valueOf = (entry) => /^[^:\uff1a]*[:\uff1a]\s*(.*)$/.exec(entry)?.[1].replace(/^<.*>$/, "") ?? "";
const shapeOf = (entry) => SHAPES.find(([name]) => entry.startsWith(name))?.[0];

const WHERE = "(?:앞|뒤|가운데|중간|사이|끝|처음)";
const REFUSED = /거절|거부|오류|받지 않|못 받|안 받|실패|종료 (?:코드 )?[1-9]/;
const ONLY = new RegExp(`${WHERE}[^,.;]{0,10}(?<!번|개|하나)만(?=\\s|$)`);
const AS_TEXT = /(?:제목|이름|글)(?:으로|의 일부| 글자)/;
// Whether one phrase turns an option away for where it stands: refused there, taken elsewhere only, or left as plain text. A
// value that is missing, and what was refused before the change, are no such thing.
function turnsAway(phrase) {
  if (!new RegExp(WHERE).test(phrase) || /(?:값|날짜|인자)[^,.;]*(?:없|빠|빈|틀|누락)/.test(phrase)) return false;
  if (REFUSED.test(phrase)) return !/기존|지금|전처럼/.test(phrase);
  return ONLY.test(phrase) || (AS_TEXT.test(phrase) && !/나머지|남은|뺀|이은/.test(phrase));
}
const phrasesOf = (line) => flat(line).split(/[,.;·()]|(?<=[가-힣](?:고|며))\s/);
const WHY_TWO = /두 뜻:\s*[^\s<][^]{5,}/; // the form copied as it is says nothing
const askedPlace = (entry, said) => [...entry.matchAll(/요청:\s*["“']([^"”']{4,})["”']/g)].some(([, quote]) => new RegExp(`${WHERE}|순서|before|after|first|last`, "i").test(quote) && flat(said).includes(flat(quote)));

// The lines that refuse the option of the request for its place, without a second meaning there or a word of the request.
function placeGap(decided, known, said) {
  return decided.filter((e) => shapeOf(e) === PLACED && !WHY_TWO.test(e) && !askedPlace(e, said)).flatMap((e) => {
    const lines = [valueOf(e), ...idsIn(e).filter((id) => known.has(id)).map((id) => known.get(id))];
    const wrong = lines.find((line) => phrasesOf(line).some(turnsAway));
    return wrong ? [`"${PLACED}" 줄이나 그 수용 기준이 요청한 옵션을 자리 때문에 받지 않음(그 줄과 수용 기준을 함께 고침): ${cut(wrong, 160).replace(/\.$/, "")}`] : [];
  });
}

/** What the spec lacks of the form, as lines for the one who writes it; [] when nothing. `said`: the request's own text. */
export function specGap(text, said = "") {
  const sections = sectionsOf(text);
  if (!sections.some((s) => s.title.startsWith(DECIDED))) return [`\`## ${DECIDED}\` 절이 없음`, ...strayLines(sections)];
  const [decided, known] = [decidedIn(sections), criteriaOf(text)];
  const shapes = SHAPES.flatMap(([name, what]) => {
    const values = decided.filter((e) => shapeOf(e) === name).map(valueOf);
    if (!values.some(Boolean)) return [`"${name}${what}" 줄이 없거나 비어 있음`];
    const open = values.filter((v) => v && !v.startsWith(NOT_HERE) && !idsIn(v).some((id) => known.has(id)));
    return open.map((v) => `"${name}${what}" 줄이 수용 기준의 번호를 대지 않음: ${cut(v, 120)}`);
  });
  const answers = sections.filter((s) => /^(?:사용자|요청 ?원문)/.test(s.title)).flatMap((s) => s.lines).join("\n");
  return [...shapes, ...placeGap(decided, known, `${said}\n${answers}`), ...strayLines(sections)];
}
const strayLines = (sections) => strayIn(sections).map(({ title, entries }) => `틀에 없는 절 "${title}": ${entries.slice(0, 5).map((e) => cut(e, 160)).join(" / ")}${entries.length > 5 ? ` 등 ${entries.length}줄` : ""}`);

/** Every entry and criterion as a hash, kept at the interview's end: what is not among them later came after it. */
export const specLines = (text) => [...new Set([...sectionsOf(text).flatMap((s) => entriesOf(s.lines)), ...criteriaOf(text).values()].map(hashed))];

function decidedItems(text, entries) {
  const known = criteriaOf(text);
  const none = entries.filter((e) => shapeOf(e) && valueOf(e).startsWith(NOT_HERE));
  const items = entries.filter((e) => !none.includes(e)).map((e) => {
    const cited = idsIn(e).filter((id) => known.has(id));
    return { item: `요청에 없어 정한 것: ${cut(e, 230)}`, why: cited.length ? cited.map((id) => cut(known.get(id), 200)).join(" / ") : "수용 기준의 번호를 대지 않음" };
  });
  return none.length ? [...items, { item: "입력의 모양 가운데 해당 없음으로 적은 것", why: none.join(" / ") }] : items;
}

/**
 * What the spec holds that a person has not been asked about, for the report. `form`: the run was told of the form.
 * `before`: specLines at the interview's end, or null. `told`: criteria the ledger names by itself. `auto`: nobody
 * approved the criteria, so the late ones are named too.
 */
export function specChecklist(text, { form, before, told = [], auto = false }) {
  const sections = sectionsOf(text);
  const late = (s) => Array.isArray(before) && !before.includes(hashed(s));
  const items = [
    ...decidedItems(text, decidedIn(sections)),
    ...(auto ? sections.filter((s) => s.title.startsWith(SETTLED)).flatMap((s) => entriesOf(s.lines)).map((e) => ({ item: `요청에 없어 정한 것: ${cut(e, 230)}`, why: `명세의 "${SETTLED}" 절. 사람이 확인하지 않음` })) : []),
    ...(form ? strayIn(sections).flatMap(({ title, entries }) => entries.map((e) => ({ item: `명세의 "${title}" 절에 적은 것: ${cut(e, 230)}`, why: `"${DECIDED}" 절에 없어 장부가 옮김` }))) : []),
    ...sections.filter((s) => !s.title || /^(?:항목|가정)/.test(s.title)).flatMap((s) => entriesOf(s.lines)).filter(late)
      .map((e) => ({ item: `모호성 제거가 끝난 뒤 명세에 더한 것: ${cut(e, 230)}`, why: "수용 기준 밖에 적혀 장부가 옮김" })),
    ...(auto ? [...criteriaOf(text)].filter(([id, line]) => !told.includes(id) && late(line)).map(([id, line]) => ({ item: `모호성 제거가 끝난 뒤 묻지 않고 정한 수용 기준 ${id}`, why: cut(line, 300) })) : []),
  ].map((c) => ({ ...c, ref: "02-spec.md" }));
  return items.length > SHOWN ? [...items.slice(0, SHOWN), { item: `명세에서 옮길 것이 ${items.length - SHOWN}줄 더 있음`, why: "02-spec.md 를 직접 봄", ref: "02-spec.md" }] : items;
}
