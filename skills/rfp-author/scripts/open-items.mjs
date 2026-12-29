// open-items.mjs: 원고에 〈OPEN〉 으로 남은 것을 모아 발주자가 정할 것의 목록을 낸다. vendor-check.mjs 가 쓴다.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { readUtf8 } from "./review-rounds.mjs";

export const flat = (text) => text.replace(/\s+/g, " ").trim();
export const cellsOf = (line) => (/^\s*\|/.test(line) ? line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.replace(/\*\*/g, "").trim()) : null);

const EXPLAINED = /〈\s*OPEN\s*〉\s*(?:표시|항목|은 발주)|〈\s*OPEN[^〉]*〉\s*(?:표시)?[은는]\s[^.|]*정할\s*(?:항목|것|사항)/; // 표지의 뜻을 풀이한 줄은 정할 것이 아님
const isOpen = (text) => /〈\s*OPEN/.test(text) && !EXPLAINED.test(text);
const VALUE = /^(?:약\s*)?\d[\d,.]*\s*\S{0,6}$/; // "6개월" 처럼 이미 정한 값
const UNIT = /^\s*(%|시간|개월|초|건|개|명|회|점|일|년|원|분|종)(?=$|[\s,.)/]|이|을|를|의|으로|까지)/;
const ID = /^[A-Z]{2,4}-\d+$/, LONG = 60;

const TAIL = /[\s,.-]*(?:(?:발주[자사]|법무(?:팀)?)(?:가|의)?\s*)?(?:확인|확정|결정|검토)?(?:\s*(?:필요|예정|후|및))?$/; // 〈OPEN〉 안의 뻔한 말
const noteOf = (inner) => flat(inner).replace(TAIL, "").replace(TAIL, "");
const LINK = /(?:이고|이며|하고|하며|하되|있고|지만|[을를]\s+\S+고),?\s+/;

/** 괄호 안에서 끝나는 글이면 [괄호 앞, 괄호 안], 아니면 ["", 글]. 닫힌 괄호는 글의 일부로 둔다. */
function intoParen(text) {
  let depth = 0;
  for (let i = text.length - 1; i >= 0; i -= 1) {
    if (text[i] === ")") depth += 1;
    else if (text[i] === "(" && (depth -= 1) < 0) return [text.slice(0, i), text.slice(i + 1)];
  }
  return ["", text];
}

const SETTLED = /\d\s?(?:%|시간|개월|초|건|개|명|회|점|일|년|원|분|종)(?=\s|$)|완료$/; // "표시율 100%", "2,000건 처리" 처럼 정한 값이 든 말
/** 쉼표로 이은 말에서 이미 정한 말까지를 뺀 것. 값뿐이면 빈 글. 이름만 이은 것은 함께 비어 있으므로 둔다("형식, 분량, 기한"). */
function undecided(text) {
  const words = text.split(/,\s+/), last = VALUE.test(words.at(-1)) ? "" : words.pop();
  return [...words.slice(words.map((w) => SETTLED.test(w)).lastIndexOf(true) + 1), last].filter((w) => w && !VALUE.test(w)).join(", ");
}
/** 이어진 말의 마지막 것. "현재는" 처럼 짧으면 앞의 말까지 두고, 끝의 조사는 뗀다. */
function lastOf(text) {
  const parts = text.split(LINK), last = parts.pop();
  return (last.length > 3 ? last : [...parts.slice(-1), last].join(" ")).replace(/(?<=[가-힣)])[은는]$/, "").trim();
}

/**
 * 〈OPEN〉 앞의 글에서 비어 있는 것의 이름: { label, name }. 줄의 머리말이 아니라 가장 가까운 말이 이름이다.
 * "사업 기간: 6개월(착수일: " 이면 "착수일". 머리말의 값이 이미 정해졌으면 name 은 비고 label 에 머리말이 남는다.
 */
function nearest(before) {
  const text = flat(before).replace(/^(?:이다|이고|이며|으로|로|%|초|건)?\s*(?:이상이?|이하)?[\s,]+|^(?:%|초|건|개|명|회|점|시간|개월|일|년)?\s*(?:이상|이하|이내|미만)?\)(?:[^,]*,|\S*)\s*/, "").replace(/[\s〈(:：]+$/, "");
  const [outer, inner] = intoParen(text), at = inner.split(/[:：](?!\d)\s*(?![^(]*\))/), label = at.length > 1 ? at[at.length - 2].trim() : "";
  const word = lastOf(undecided(at[at.length - 1])), full = word && word.length < 3 && outer ? `${lastOf(outer).split(/,\s+/).pop()} ${word}` : word; // "답 샘플(수는" 은 "답 샘플 수"
  return { label, name: full.length > LONG ? `...${full.slice(-LONG).replace(/^\S*\s/, "")}` : full };
}

/** 바로 앞에 이름이 될 말이 없는 〈OPEN〉. 안의 말, 머리말 순으로 쓰고, 둘 다 없으면 name 을 비우고 phrase 에 둘레의 글을 둔다. */
function unnamed(label, note, sentence, after) {
  if (sentence) return { name: note, note: "", phrase: sentence };
  return label && note ? { name: label, note } : { name: note || label, note: "", phrase: flat(after).replace(/^\(|\)$/g, "").slice(0, LONG) };
}

/** 〈OPEN〉 하나의 { name, note }. note 는 〈OPEN〉 안에 적은 말. */
function blankOf(before, inner, after) {
  const { label, name } = nearest(before), note = noteOf(inner), unit = UNIT.exec(after)?.[1];
  if (!name || /[가-힣]다$/.test(name)) return unnamed(label, note, name, after);
  if (note.startsWith(name)) return { name: note, note: "" };
  if (!unit) return { name, note };
  return label ? { name: label, note: `${name} 몇 ${unit}` } : { name: `${name} 몇 ${unit}`, note };
}

/** 글(한 줄이나 표의 한 칸)에서 비어 있는 것들: [{ name, note }]. */
function blanksIn(text) {
  const inners = []; // 〈OPEN〉 안의 점에서 끊지 않게 번호로 바꿔 두고, 항목과 문장으로 나눔
  const parts = text.replace(/^[\s>#*-]+|\*\*/g, "").replace(/〈\s*OPEN[:\s]*([^〉]*)〉/g, (_, inner) => `\u0001${inners.push(inner) - 1}\u0001`).split(/\s·\s|\.\s+/);
  return parts.flatMap((part, n) => {
    const bits = part.split("\u0001"), prior = (parts[n - 1] ?? "").replace(/\u0001\d+\u0001/g, ""); // bits: 글, 번호, 글, 번호, ... 글
    return bits.flatMap((no, i) => {
      if (i % 2 === 0) return [];
      const before = flat(bits[i - 1]) || (i === 1 ? prior : ""), blank = blankOf(before, inners[no], bits[i + 1]);
      return i > 1 && !before && !blank.name ? [] : [blank]; // 앞의 것에 이어 적은 표지는 앞의 것과 하나
    });
  });
}

/** 한 줄에서 비어 있는 것들. "- 품질: ... 목표 수치는 〈OPEN〉" 처럼 이름이 짧으면 무엇의 것인지 항목의 머리말을 owner 로 붙인다. */
function blanksInLine(text) {
  const topic = /\s·\s/.test(text) ? "" : /^\s*[-*]\s+([^:〈.|]{1,20}):\s/.exec(text.replace(/\*\*/g, ""))?.[1].trim() ?? "";
  return blanksIn(text).map((b) => ({ ...b, name: b.name || topic || b.phrase, owner: !b.name || b.name.length > 11 || topic.includes(b.name) || b.name.includes(topic) ? "" : topic }));
}

/** 표의 한 줄에서 비어 있는 것들. owner 는 그 줄의 요구사항 번호나 첫 칸의 이름이고, 칸이 통째로 비었으면 그 이름과 칸의 머리로 적는다. */
function blanksInRow(cells, head) {
  const id = cells.findIndex((c) => ID.test(c)), at = id >= 0 ? id + 1 : /^\d*$/.test(cells[0]) ? 1 : 0;
  const own = isOpen(cells[at] ?? "") ? "" : flat(cells[at] ?? ""), row = id >= 0 ? `${cells[id]} ${own}`.trim() : own;
  return cells.flatMap((c, i) => {
    if (!isOpen(c)) return [];
    const column = (head[i] ?? "").replace(/^[①-⑳]|\(.*\)$/g, "") || "값";
    return blanksIn(c).map(({ name, note }) => (name ? { name, note, owner: id >= 0 ? cells[id] : own } : { name: row || column, note: row && column !== "비고" ? column : "", owner: "" }));
  });
}

/** 원고에 〈OPEN〉 으로 남은 것: [{ line, section, name, note, owner }]. */
export function openItems(markdown) {
  const lines = markdown.split(/\r?\n/);
  let section = "머리글", head = [], id = "";
  return lines.flatMap((text, i) => {
    const cells = cellsOf(text), title = /^ {0,3}##?\s+(.+)$/.exec(text)?.[1];
    if (title) section = flat(title.replace(/〈[^〉]*〉/g, ""));
    if (cells && /^\s*\|[\s:|-]+$/.test(lines[i + 1] ?? "")) [head, id] = [cells, ""];
    if (cells?.length === 2 && ID.test(cells[1])) id = cells[1]; // 요구사항 하나를 표 하나로 세워 적은 꼴
    if (!isOpen(text)) return [];
    return (cells ? blanksInRow(id ? [id, cells[1]] : cells, head) : blanksInLine(text)).map((b) => ({ line: i + 1, section, owner: "", ...b, name: b.name || "이름 없는 자리" }));
  });
}

const labelOf = (name, extras) => { const more = extras.filter(Boolean).join(", "); return !more ? name : name.endsWith(")") ? `${name} ${more}` : `${name}(${more})`; };
/** 한 절의 것을 짧게. 이름이 같은 것은 한 번만 적고 어느 줄의 것인지 모은다. */
function grouped(items) {
  const by = new Map();
  for (const { name, note, owner } of items) { const key = `${name}\n${note}`; by.set(key, { name, note, owners: new Set([...(by.get(key)?.owners ?? []), owner].filter(Boolean)) }); }
  return [...by.values()].map(({ name, note, owners }) => labelOf(name, [note, owners.size > 4 ? `${owners.size}곳` : [...owners].join(", ")])).join(" / ");
}

const MADE = "<!-- vendor-check.mjs 가 만든 파일. 다시 돌리면 새로 쓰므로 손으로 고치지 않음 -->";
/** 정할 것의 목록을 답에 옮길 줄로. 발주자만 볼 파일에도 줄 번호와 함께 쓰고 그 절대 경로를 적는다. */
export function decisionLines(markdown, file, doc, extra = []) {
  const items = openItems(markdown), sections = [...new Set(items.map((i) => i.section))], path = resolve(file);
  const count = markdown.split(/\r?\n/).filter(isOpen).reduce((n, l) => n + l.match(/〈\s*OPEN/g).length, 0);
  if (path === resolve(doc)) throw new Error("발송본과 같은 파일에는 쓰지 않음");
  if (existsSync(path) && !readUtf8(path).startsWith(MADE)) throw new Error(`이 스크립트가 만든 파일이 아니라 덮어쓰지 않음: ${path}`);
  const rows = items.map((i) => `- ${i.section} (${i.line}행): ${labelOf(i.name, [i.note, i.owner])}`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${[MADE, "# 보내기 전에 정할 것", "", "발주자만 봄. 업체에 보내지 않음.", `원고: ${resolve(doc)}`, "", ...extra.map((e) => `- ${e}`), ...rows].join("\n")}\n`);
  return [
    count ? `보내기 전에 정할 것(원고에 〈OPEN〉 으로 남은 ${count}곳):` : "보내기 전에 정할 것: 원고에 〈OPEN〉 으로 남은 것이 없음",
    ...sections.map((s) => `- ${s}: ${grouped(items.filter((i) => i.section === s))}`),
    `줄 번호가 있는 목록(발주자만 봄, 업체에 보내지 않음): ${path}`,
  ];
}
