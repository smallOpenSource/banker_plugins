// input-figures.mjs: 발송본에 확정으로 적은 수와 단위 가운데 입력 자료에 없는 것을 자리와 함께 뽑는다. vendor-check.mjs 의 final 이 쓴다.
// 검수 지적을 고치며 "24시간 동안 처리" 처럼 자료에 없는 측정 조건을 정해 적고 알리지 않은 세션이 있어 둔다. 알리기만 하고 돌려보내지 않는다.
// 구축 규모 표의 칸은 scale-table.mjs 가 따로 보고 돌려보낸다. 수와 단위만 본다. "전송 완료까지" 처럼 수가 없는 조건은 알 수 없다.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { cellsOf, flat } from "./open-items.mjs";

export const UNITS = "시간|분|밀리초|ms|초|영업일|건|명|개월|개|회|일|주|년|%|퍼센트|[KMGT]B|토큰|쪽|페이지|배|대|원";
export const AFTER = "이|가|을|를|은|는|의|에|로|으로|미만|초과|마다|씩|당|간|동안|쯤|까지|부터|와|과|인\\s|차|짜리|만|도|여야|안에|임"; // 단위 뒤에 붙는 말. "3 개발", "6 일정" 은 단위가 아님
export const NUMBER = "(?<![\\d.,]|[A-Za-z제§]-?)(\\d{1,3}(?:,\\d{3})+|\\d+)(\\.\\d+)?(?![\\d,.]*\\d)";
const FIGURE = new RegExp(`${NUMBER}\\s*(천|만|억)?\\s*(${UNITS})(?=${AFTER}|[^가-힣A-Za-z]|$)`, "g");
const TIMES = { 천: 1e3, 만: 1e4, 억: 1e8 };
export const SAME_UNIT = { 퍼센트: "%", 밀리초: "ms" };
const COUNTERS = /^(?:건|개|회|명|대)$/;
const SHOWN = 10;

export const valueOf = (whole, part = "", times = "") => Number(`${whole.replace(/,/g, "")}${part}`) * (TIMES[times] ?? 1);
/** 글에 있는 수와 단위: [{ value, unit, text, after }]. */
const figuresIn = (text) => [...text.matchAll(FIGURE)].map((m) => ({ value: valueOf(m[1], m[2], m[3]), unit: SAME_UNIT[m[4]] ?? m[4], text: flat(m[0]), after: text.slice(m.index + m[0].length) }));
const keyOf = ({ value, unit }) => `${value} ${unit}`;

/** 자료에 없어도 되는 수. 결함 0건, 표시율 100%, 질문 1건마다, 법의 연도, 평가 배점의 비율, 자료의 기간을 달마다 나눈 일정. */
function isPlain({ value, unit, after }, section, months) {
  if (value === 0 || /^\s*[(,]?\s*〈/.test(after)) return true;
  if (unit === "%") return value === 100 || /평가|배점/.test(section);
  if (unit === "년") return value >= 1900;
  if (unit === "개월") return value <= months && (/^\s*차/.test(after) || /일정|마일스톤/.test(section));
  return value === 1 && COUNTERS.test(unit);
}

/** 입력 자료에 없는 수치: [{ text, places }]. 단위 없이 적힌 10 이상의 수(표의 칸)는 단위가 달라도 있는 것으로 본다. */
export function unseenFigures(markdown, source) {
  const given = figuresIn(source), known = new Set(given.map(keyOf)), months = Math.max(0, ...given.filter((g) => g.unit === "개월").map((g) => g.value));
  const bare = new Set([...source.replace(FIGURE, " ").matchAll(new RegExp(NUMBER, "g"))].map((m) => valueOf(m[1], m[2])).filter((n) => n >= 10)), found = new Map();
  let section = "머리글";
  for (const line of markdown.split(/\r?\n/)) {
    const title = /^ {0,3}##?\s+(.+)$/.exec(line)?.[1];
    if (title) section = flat(title.replace(/〈[^〉]*〉|\*\*/g, ""));
    const body = line.replace(/^\s*(?:#+\s*)?\d+(?:\.\d+)*[.)]?\s+/, "").replace(/〈[^〉]*〉/g, "〈〉"), place = cellsOf(line)?.find((c) => /^[A-Z]{2,4}-\d+$/.test(c)) ?? section;
    for (const f of figuresIn(body)) {
      if (known.has(keyOf(f)) || bare.has(f.value) || isPlain(f, section, months)) continue;
      const seen = found.get(keyOf(f)) ?? { text: f.text, places: [] };
      if (!seen.places.includes(place)) seen.places.push(place);
      found.set(keyOf(f), seen);
    }
  }
  return [...found.values()];
}

/** 입력 자료의 글. UTF-8 이 아니면 CP949 로 읽고, 글이 아니거나(docx, pdf) 폴더이면 null. */
function textIn(path) {
  for (const code of ["utf-8", "euc-kr"]) {
    try { const text = new TextDecoder(code, { fatal: true }).decode(readFileSync(path)); if (!text.includes("\0")) return text; } catch { /* 다음 꼴로 */ }
  }
  return null;
}

/** 입력 자료: { read: 글로 읽은 것, lost: 읽지 못한 것 }. 저마다 [{ name, text }]. */
export function readInputs(inputs) {
  const texts = inputs.map((path) => ({ name: basename(path), text: textIn(path) }));
  return { read: texts.filter((t) => t.text !== null), lost: texts.filter((t) => t.text === null) };
}

/** 답에 적을 줄. 입력 자료를 받지 않았거나 다 있으면 빈 배열. */
export function figureLines(markdown, inputs) {
  const { read, lost } = readInputs(inputs), names = (list) => list.map((t) => t.name).join(", ");
  if (!inputs.length) return [];
  if (!read.length) return [`원고의 수치가 입력 자료에 있는지는 견주지 못했습니다(글로 읽지 못한 자료: ${names(lost)}).`];
  const all = unseenFigures(markdown, read.map((t) => t.text).join("\n"));
  if (!all.length) return [];
  return [
    `입력 자료에서 찾지 못한 수치(견준 자료: ${names(read)}${lost.length ? `. 읽지 못한 자료: ${names(lost)}` : ""}). 대화에서 정하신 값이 아니면 보내기 전에 확인해 주십시오:`,
    ...all.slice(0, SHOWN).map((f) => `- ${f.text}: ${f.places.join(", ")}`),
    ...(all.length > SHOWN ? [`- 그 밖에 ${all.length - SHOWN}개`] : []),
  ];
}
