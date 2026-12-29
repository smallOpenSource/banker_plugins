// scale-table.mjs: 규모(물량) 표의 칸에 확정으로 적은 수 가운데 입력 자료에 없는 것을 찾고, 그 줄을 바꿀 글을 낸다. vendor-check.mjs 가 쓴다.
// 메모에 없는 "대화 화면 수 1개", "외부 연계 2종" 을 확정으로 적고 알리지 않은 세션이 있어 둔다. 표 밖의 수치는 input-figures.mjs 가 알리기만 한다.
// 수만 견준다. 같은 수가 다른 것의 수로 자료에 있으면 알 수 없다. 그것은 검수에서 읽는다.
import { AFTER, NUMBER, SAME_UNIT, UNITS, readInputs, valueOf } from "./input-figures.mjs";
import { cellsOf, flat } from "./open-items.mjs";

const SPOKEN = ["한", "두", "세", "네", "다섯", "여섯", "일곱", "여덟", "아홉", "열"];
const COUNTED = "개소|개|가지|종류|종|곳|군데|식|명|건|대|장"; // 말로 적은 수 뒤에 오는 단위. "세 가지", "두 곳"
const FIGURE = new RegExp(`(?:${NUMBER}\\s*(천|만|억)?|(?<![가-힣])(${SPOKEN.join("|")})(?=\\s*(?:${COUNTED})))(\\s*여?\\s*)([가-힣A-Za-z%]*)`, "g");
const UNIT = new RegExp(`^(${UNITS}|${COUNTED}|인|화면|부|권|단계|분야|기관|팀|노드)(?=${AFTER}|입니다|이|$)`);
const SAME = { ...SAME_UNIT, 인: "명", 가지: "개", 종류: "개", 종: "개", 곳: "개", 군데: "개", 개소: "개", 식: "개" };
const SCALE = /규모|물량/, NOTE = /비고|근거|출처|참고|설명|산정/;
const OPEN = "〈OPEN: 발주자 확인〉";
const squeeze = (text) => text.replace(/[\s*]/g, "");

/** 글에 있는 수: [{ value, unit, at, end, after }]. 아는 단위가 아니면 unit 은 빈 글. */
const figuresIn = (text) => [...text.matchAll(FIGURE)].map((m) => {
  const unit = UNIT.exec(m[6])?.[1] ?? "", counted = m[0].length - m[6].length, end = m.index + (unit ? counted + unit.length : counted - m[5].length);
  return { value: m[4] ? SPOKEN.indexOf(m[4]) + 1 : valueOf(m[1], m[2], m[3]), unit: SAME[unit] ?? unit, at: m.index, end, after: text.slice(end) };
});

/** 자료에 있는 수인지. 단위가 다르면 다른 수이고, 자료에 단위 없이 적힌 수는 10 이상만 같은 것으로 본다. */
const isGiven = (f, given) => given.some((g) => g.value === f.value && (!f.unit || g.unit === f.unit || (!g.unit && g.value >= 10)));
/** 규모가 아닌 수: 이미 〈OPEN〉 을 붙인 수, "1건당", 절의 번호, 100%, 연도. */
const isPlain = ({ value, unit, after }) => (value === 1 && /^(?:당|마다)/.test(after)) || /^\s*(?:이내|이상|이하|미만)?[\s(,:]*〈/.test(after) || (!unit && /^\s*[절장항조]/.test(after)) || (unit === "%" && value === 100) || (unit === "년" && value >= 1900);

/** 규모를 적은 칸의 번호. 이름의 칸과 비고는 보지 않는다. */
function columnsOf(head, name) {
  const rest = head.flatMap((c, i) => (i > name ? [i] : [])), named = rest.filter((i) => SCALE.test(head[i]));
  return named.length ? named : rest.filter((i) => !NOTE.test(head[i]));
}

/** 칸 하나에서 자료에 없는 수를 〈OPEN〉 으로 바꾼 글. 바꿀 것이 없으면 null. */
function opened(raw, given) {
  const shown = raw.replace(/〈[^〉]*〉/g, (m) => `〈${" ".repeat(m.length - 1)}`), found = figuresIn(shown).filter((f) => !isPlain(f) && !isGiven(f, given));
  if (!found.length) return null;
  const text = found.reduceRight((t, f) => `${t.slice(0, f.at).replace(/약\s*$/, "")}${OPEN}${t.slice(f.end)}`, raw);
  return text.replace(new RegExp(`${OPEN}\\s*[~∼-]\\s*(?=${OPEN})`, "g"), "");
}

/** 규모 표에서 자료에 없는 수가 든 줄: [{ line, name, cell, row }]. row 는 그 줄을 바꿀 글. 표는 바로 위의 제목이나 머리 칸에 규모나 물량이 있는 것이다. */
export function scaleCells(markdown, source) {
  const lines = markdown.split(/\r?\n/), given = figuresIn(source), found = [];
  let title = "", head = null;
  lines.forEach((line, i) => {
    const cells = cellsOf(line);
    title = /^ {0,3}#{1,6}\s+(.+)$/.exec(line)?.[1] ?? title;
    if (!cells) head = null;
    else if (/^\s*\|[\s:|-]+$/.test(lines[i + 1] ?? "")) head = (SCALE.test(title) || cells.slice(1).some((c) => SCALE.test(c))) && !/평가|배점|실적/.test(title + cells.join()) ? cells : null;
    else if (head && !/^\s*\|[\s:|-]+$/.test(line)) {
      const name = /^\d*$/.test(cells[0]) ? 1 : 0, parts = line.split("|"), hits = columnsOf(head, name).filter((c) => c < cells.length).map((c) => ({ c, text: opened(parts[c + 1], given) })).filter((h) => h.text);
      if (!hits.length) return;
      for (const h of hits) parts[h.c + 1] = h.text;
      found.push({ line: i + 1, name: cells[name], cell: hits.map((h) => cells[h.c]).join(", "), row: parts.join("|").trim() });
    }
  });
  return found;
}

/** `--scale "<항목>: <근거>"` 에서 그 항목의 근거. 적지 않았거나 본보기를 그대로 두었으면 빈 글. */
function groundOf(name, grounds) {
  for (const entry of grounds) for (const { index } of entry.matchAll(/[:=:]/g)) if (squeeze(entry.slice(0, index)) === squeeze(name)) return flat(entry.slice(index + 1)).replace(/^<[^>]*>$/, "");
  return "";
}

/**
 * 규모 표를 입력 자료와 견준다: { bad: 고칠 것, lines: 답에 적을 글, kept: 검수에 넘길 줄, rest: 알린 줄을 뺀 원고 }.
 * 글로 읽지 못한 자료가 있으면 그 자료에 있는 수일 수 있어 알리기만 한다.
 */
export function scaleReport(markdown, inputs, grounds) {
  const { read, lost } = readInputs(inputs), source = read.map((t) => t.text).join("\n"), cells = read.length ? scaleCells(markdown, source) : [];
  const judged = cells.map((c) => ({ ...c, ground: groundOf(c.name, grounds) })), taken = new Set(cells.map((c) => c.line)), isQuoted = (g) => g.replace(/^["“']|["”']$/g, "").length > 3 && flat(source).includes(g.replace(/^["“']|["”']$/g, ""));
  const say = ({ ground }) => (!ground ? "근거를 적지 않음" : isQuoted(ground) ? `저자가 근거로 든 자료의 글 ${ground}` : `자료에서 확인하지 못한 저자의 말: ${ground}`);
  return {
    bad: lost.length ? [] : judged.filter((c) => !c.ground).map((c) => [
      `${c.line}행: 입력 자료에 없는 규모를 정해진 값으로 적음 "${c.name}: ${c.cell}". 이 줄을 아래 줄로 바꾸고, 같은 것을 정해진 것처럼 적은 다른 자리도 고침`, `  ${c.row}`,
      `  자료의 글에서 센 값이거나 사용자가 대화에서 정한 값일 때만 두고 이 명령에 --scale "${c.name}: <근거가 되는 자료의 글 그대로. 자료에 없으면 넣은 까닭>" 을 더함. 그 글은 보낼 글에 나옴`].join("\n")),
    lines: judged.length ? [`구축 규모 표에 정해진 값으로 적었으나 입력 자료에서 찾지 못한 것(견준 자료: ${read.map((t) => t.name).join(", ")}${lost.length ? `. 읽지 못한 자료: ${lost.map((t) => t.name).join(", ")}` : ""}). 보내기 전에 확인해 주십시오:`, ...judged.map((c) => `- ${c.name}: ${c.cell} (${c.line}행. ${say(c)})`)] : [],
    kept: judged.map((c) => `${c.line}행: 입력 자료에서 찾지 못한 규모 "${c.name}: ${c.cell}". ${say(c)}`),
    rest: markdown.split(/\r?\n/).map((l, i) => (taken.has(i + 1) ? "" : l)).join("\n"),
  };
}
