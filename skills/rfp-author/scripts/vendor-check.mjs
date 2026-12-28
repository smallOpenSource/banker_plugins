#!/usr/bin/env node
// vendor-check.mjs: 업체에 보낼 제안요청서(.md)에 절이 다 있는지, 내부 말이 남았는지, 검수 표가 채워졌는지 본다.
//   node vendor-check.mjs [--public] [--findings <지적.json>] [--decisions <정할 것.md>] <발송본.md>
//   --public: 공공 입찰의 절 구성
//   --findings: 검수 지적마다의 처리를 원고와 견줌. {"total": 2, "items": [
//     {"no": 1, "what": "지적", "done": true, "before": "없어져야 할 글", "after": "고친 글"}, {"no": 2, "what": "지적", "done": false, "why": "까닭"}]}
//     before 와 after 는 여러 곳이면 배열. 더하기만 했으면 before 를, 지우기만 했으면 after 를 뺌
//   --decisions: 원고의 〈OPEN〉 을 모아 발주자만 볼 목록 파일을 씀. 이 스크립트가 쓴 파일만 덮어씀
//   〈OPEN〉 의 수와 목록, 예산과 개인정보 조항의 상태, 지적의 처리는 "답에 그대로 옮길 줄" 로 냄
//   종료 코드: 0 걸린 줄 없음, 1 고치거나 볼 줄이 있음, 2 확인하지 못함
// 글자로 알 수 있는 것만 본다. 합격 조건이 말이 되는지, 요구사항에 결과가 있는지는 검수하는 쪽이 읽고 정한다.
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const RULES = [
  [/메모(?:의|에|상|에서|\s*기준)(?![가-힣])/, "내부 메모를 가리키는 말"],
  [/사용자\s*(?:지정|요청|확인)\s*(?=\d|\||$|[)〉.])/, "작성을 맡긴 사람을 가리키는 말"],
  [/결재\s*전(?:이[다라며]|임|입니다)?(?![가-힣])|예산\s*미승인|미승인\s*예산|예산[은이]?\s*(?:(?:아직|현재)\s*)?(?:미승인|미결재|(?:결재|승인)\s*(?:되지|진행|대기|전))|(?:발주[자사]\s*예산\s*|발주[자사]?\s*내부\s*)(?:결재|승인)|예산\s*(?:결재|승인)\s*(?:후|및\s*계약)[^.|]{0,12}(?:확정|공지|기재)|예산[^.|]{0,12}공개\s*여부|〈\s*OPEN[^〉]*(?:미승인(?=\s*[.,〉-])|결재\s*(?:후|진행|대기))/, "발주자의 결재 사정"],
  [/(?:검토|보는)\s*중(?:이[다라며]|임|입니다)?(?![가-힣])|법무(?:팀|실|부서|부)?(?:[·,/]\s*[가-힣]+|\s*(?:및|와|과)\s*[가-힣]+)*(?:이|가|의|에서)?\s*(?:담당자?(?:가|의)?\s*)?(?:재?확인|검토|확정|자문)(?!\s*(?:요청|이력|기능|화면|용|시스템|업무|단계))/, "발주자 안의 검토 사정"],
  [/[\w./-]+\.[A-Za-z]{1,5}:\d+|\b\d{1,3}(?:\.\d{1,3}){3}\b|\blocalhost\b/, "내부 파일의 줄 번호나 호스트와 포트"],
  [/deep-research|\blfm\b|provenance|추적박스|this-project|korean-rfp|vendor-rfp|compliance(?:-and| §)|references\/|\.env\b/i, "내부 추적 자료의 이름"],
  [/〔|〕/, "골격의 채우지 않은 자리"],
  [/—/, "em dash. `-` 로 바꿈"],
];
// 절마다 [이름, 제목에서 찾을 말]. 제목은 조금 달라도 되게 핵심 말로 찾는다.
const CHAPTERS = {
  // references/vendor-rfp-structure.md §1
  direct: [["프로젝트 개요", /개요/], ["요구 기능", /(?<!비)기능/], ["기술 요구사항", /기술(?!지원|.*평가)/], ["보안 요구사항", /보안/], ["비기능 요구사항", /비기능|성능|품질/], ["납품 범위", /납품|산출물/], ["일정 및 예산", /일정|예산/], ["제안 평가 기준", /평가/], ["계약 조건", /계약/], ["행정 사항", /행정|제출/]],
  // references/korean-rfp-framework.md §5. 현황(As-Is) 절은 발송본에서 뺄 수 있어 보지 않는다
  public: [["사업 개요", /개요/], ["과업 내용", /과업|기능/], ["제안서 작성 요령", /작성(?:요령|안내|방법|지침)/], ["제안서 평가", /평가/], ["입찰 유의사항 / 계약 조건", /입찰|계약/], ["산출물 및 추진일정", /산출물|일정/], ["하자보수 / 유지관리", /하자|유지/], ["보안 및 규제 준수", /보안/], ["별첨", /별첨|별지|부록/]],
};
// 발주자가 정할 것을 모은 절. 제안사가 확인할 사항은 아니다
const DECIDING = /발주\s*(?:전|이전)(?:에)?\s*(?:확정|확인|결정|법무)|(?:확정|확인|결정|(?<![가-힣])정(?=할|해야))(?:할|해야\s*할|\s*예정|\s*필요|이\s*필요한)?\s*(?:〈?OPEN〉?\s*)?(?:항목|사항|것)|미확정\s*(?:항목|사항|목록)|미결\s*(?:항목|사항)|OPEN/;
const TITLE = /^\s*(?:#{1,6}\s+(.+)|\*\*([^*]+)\*\*\s*)$/;

/** 발주자가 정할 것을 모은 절의 제목. 직발주는 이름을 바꿔도 부록이면 본다. */
function innerSections(lines, kind) {
  return lines.flatMap((text, i) => {
    const title = TITLE.exec(text)?.slice(1).find(Boolean) ?? "";
    if (/발주\s*(?:전|이전)(?:에)?\s*(?:확정|확인|결정|법무)/.test(text) || (DECIDING.test(title) && !/제안사|수행사|업체|입찰/.test(title))) return [{ line: i + 1, why: "발주자가 정할 것을 모은 절이나 글. 발송본에서 빼고 `--decisions` 파일에 둠", text }];
    return kind === "direct" && /^부록/.test(title) ? [{ line: i + 1, why: "부록. 직발주 발송본에는 두지 않음. 정할 것을 모은 목록이면 제목만 바꾸지 말고 절을 지움", text }] : [];
  });
}
const ACCEPTANCE = ["산출물", "검수 방법", "합격 조건"];

const cellsOf = (line) => (/^\s*\|/.test(line) ? line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.replace(/\*\*/g, "").trim()) : null);
const isBlank = (cell) => !cell || /^[-—\s]+$/.test(cell);

/** 검수 표가 없거나 칸이 빈 곳: [{ line, why, text }]. line 0 은 문서 전체. */
function acceptanceProblems(lines) {
  const head = lines.findIndex((l) => { const cells = cellsOf(l); return cells && ACCEPTANCE.every((name) => cells.includes(name)); });
  if (head < 0) return [{ line: 0, why: `\`${ACCEPTANCE.join(" | ")}\` 표가 없음`, text: "" }];
  const at = ACCEPTANCE.map((name) => cellsOf(lines[head]).indexOf(name)), found = [];
  let end = head + 2; // 머리 다음 줄은 구분선
  for (; end < lines.length && cellsOf(lines[end]); end++) {
    const cells = cellsOf(lines[end]), empty = ACCEPTANCE.filter((_, i) => isBlank(cells[at[i]]));
    if (empty.length) found.push({ line: end + 1, why: `검수 표의 빈 칸: ${empty.join(", ")}`, text: lines[end] });
  }
  return end > head + 2 ? found : [{ line: head + 1, why: "검수 표에 산출물이 하나도 없음", text: lines[head] }];
}

/** 장의 제목(빈칸을 뺀 글). 코드펜스 안, `3.1` 같은 하위 번호, 문서 제목은 뺀다. */
function chaptersOf(lines) {
  let fence = "";
  return lines.flatMap((line) => {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark && !fence) fence = mark;
    else if (mark && mark.startsWith(fence)) fence = "";
    const title = fence ? null : /^ {0,3}##?\s+(.+)$/.exec(line)?.[1];
    return !title || /^[\s*]*\d+\s*[.-]\s*\d/.test(title) || (/^ {0,3}#\s/.test(line) && /제안\s*요청서|RFP/i.test(title)) ? [] : [title.replace(/\s+/g, "")];
  });
}

/** 빠진 절: [{ line: 0, why, text }]. 제목 하나는 한 절만 채운다. */
function chapterProblems(lines, wanted) {
  const left = chaptersOf(lines);
  return wanted.flatMap(([name, re]) => {
    const at = left.findIndex((title) => re.test(title));
    if (at >= 0) { left.splice(at, 1); return []; }
    return [{ line: 0, why: `"${name}" 절이 없음. 이 이름의 \`##\` 제목을 두고, 다른 절과 합쳤으면 나눔`, text: "" }];
  });
}

/** 고치거나 볼 줄: [{ line, why, text }]. kind 는 발주 방식(direct 직발주, public 공공 입찰). */
export function problemsOf(markdown, kind = "direct") {
  const lines = markdown.split(/\r?\n/);
  const words = lines.flatMap((text, i) => RULES.flatMap(([re, why]) => { const hit = re.exec(text); return hit ? [{ line: i + 1, why: `${why} "${hit[0].trim()}"`, text }] : []; }));
  return [...chapterProblems(lines, CHAPTERS[kind]), ...words, ...innerSections(lines, kind), ...acceptanceProblems(lines)];
}

/** 〈OPEN〉 표시의 수를 적은 줄. 표의 칸도 센다. */
export function openLine(markdown) {
  const count = (lines) => lines.reduce((n, l) => n + (l.match(/〈\s*OPEN/g) ?? []).length, 0), lines = markdown.split(/\r?\n/);
  return `〈OPEN〉 표시 ${count(lines)}곳(그 가운데 표의 칸 ${count(lines.filter(cellsOf))}곳)`;
}

const flat = (text) => text.replace(/\s+/g, " ").trim();

/** 글 한 토막에서 〈OPEN〉 이 가리키는 것의 이름. 뻔한 "발주자 확인" 은 빼고 〈OPEN〉 안의 말을 덧붙인다. */
function openName(before, inner) {
  const label = flat((/^([^:]{1,40}):/.exec(before)?.[1] ?? before).replace(/[〈(]*$/, "").replace(/(?<=[가-힣])[은는]$/, ""));
  const what = flat(inner).replace(/\s*(?:발주[자사]\s*)?(?:확인|확정)$/, ""), more = what && `(${what})`;
  return `${label.length > 40 ? `${label.slice(0, 40)}...` : label}${more}` || "이름 없는 자리";
}

/** 표의 한 줄에서 정할 것의 이름들. head 는 그 표의 머리. */
function openCells(cells, head) {
  const id = cells.findIndex((c) => /^[A-Z]{2,4}-\d+$/.test(c)), at = id >= 0 ? id + 1 : /^\d*$/.test(cells[0]) ? 1 : 0;
  const own = /〈/.test(cells[at] ?? "") && id >= 0 ? "" : flat((cells[at] ?? "").replace(/〈[^〉]*〉/g, "")); // 번호 옆이 긴 요구사항 글이면 번호만
  const name = `${id >= 0 ? cells[id] : ""} ${own}`.trim();
  return cells.flatMap((c, i) => (/〈\s*OPEN/.test(c) ? [`${name}(${(head[i] ?? "").replace(/^[①-⑳]|\(.*\)$/g, "") || "값"})`.replace("(비고)", "")] : []));
}

/** 원고에 〈OPEN〉 으로 남은 것: [{ line, section, name }]. */
export function openItems(markdown) {
  const lines = markdown.split(/\r?\n/);
  let section = "머리글", head = [];
  return lines.flatMap((text, i) => {
    const cells = cellsOf(text), title = /^ {0,3}##?\s+(.+)$/.exec(text)?.[1];
    if (title) section = flat(title.replace(/〈[^〉]*〉/g, ""));
    if (cells && /^\s*\|[\s:|-]+$/.test(lines[i + 1] ?? "")) head = cells;
    if (!/〈\s*OPEN/.test(text) || /〈\s*OPEN\s*〉\s*(?:표시|항목|은 발주)/.test(text)) return []; // 표지의 뜻을 풀이한 줄은 정할 것이 아님
    if (cells) return openCells(cells, head).map((name) => ({ line: i + 1, section, name }));
    // 〈OPEN〉 안의 점에서 끊지 않게 번호로 바꿔 두고, 항목과 문장으로 나눔
    const inners = [], plain = text.replace(/^[\s>#*-]+|\*\*/g, "").replace(/〈\s*OPEN[:\s]*([^〉]*)〉/g, (_, inner) => `\u0001${inners.push(inner) - 1}\u0001`);
    const parts = plain.split(/\s·\s|\.\s+/);
    return parts.flatMap((part, n) => {
      const hit = /^([^\u0001]*)\u0001(\d+)\u0001/.exec(part);
      return hit ? [{ line: i + 1, section, name: openName(flat(hit[1]) || (parts[n - 1] ?? "").replace(/\u0001\d+\u0001/g, ""), inners[hit[2]]) }] : [];
    });
  });
}

const DECISIONS = "<!-- vendor-check.mjs 가 만든 파일. 다시 돌리면 새로 쓰므로 손으로 고치지 않음 -->";
/** 정할 것의 목록을 답에 옮길 줄로. file 이 있으면 발주자만 볼 파일에도 쓰고 그 절대 경로를 적는다. */
export function decisionLines(markdown, file, doc, extra = []) {
  const items = openItems(markdown), sections = [...new Set(items.map((i) => i.section))];
  const list = sections.map((s) => `- ${s}: ${[...new Set(items.filter((i) => i.section === s).map((i) => i.name))].join(", ")}`);
  const head = items.length ? "보내기 전에 정할 것(원고에 〈OPEN〉 으로 남은 것):" : "보내기 전에 정할 것: 원고에 〈OPEN〉 으로 남은 것이 없음";
  if (!file) return [head, ...list, "정할 것의 목록 파일: 쓰지 않음(`--decisions` 없이 돌림)"];
  const path = resolve(file);
  if (path === resolve(doc)) throw new Error("발송본과 같은 파일에는 쓰지 않음");
  if (existsSync(path) && !readUtf8(path).startsWith(DECISIONS)) throw new Error(`이 스크립트가 만든 파일이 아니라 덮어쓰지 않음: ${path}`);
  const rows = items.map((i) => `- ${i.section} (${i.line}행): ${i.name}`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${[DECISIONS, "# 보내기 전에 정할 것", "", "발주자만 봄. 업체에 보내지 않음.", `원고: ${resolve(doc)}`, "", ...extra.map((e) => `- ${e}`), ...rows].join("\n")}\n`);
  return [head, ...list, `정할 것의 목록 파일(발주자만 봄, 업체에 보내지 않음): ${path}`];
}

// 예산을 적은 글: 이름표 뒤에 `:`, 표의 다음 칸, "은/는" 이 오거나 금액이 바로 온다. 첫 문장까지만 읽고, 괄호와 〈OPEN〉 안에서는 끊지 않는다.
const BUDGET = /(?<![가-힣])(?:(?:총|사업|배정|소요)\s*)*(?:예산|사업\s*비|사업\s*금액|추정\s*가격|기초\s*금액)(?:\s*(?:상한|한도|규모|금액|총액))?(?:\s*\([^)|]*\))?(?:\s*[::|]\s*|[은는]\s+|\s+(?=[₩$]?\s*\d))(?:〈[^〉]*〉|\([^)]*\)|\.(?!\s|$)|(?!\s·\s)[^.|])+/g;
const AMOUNT = /[₩$]\s*\d|\d\s*(?:조|억|천만|백만|십만|만|천)?\s*(?:원(?!칙|본|격|\s*단위)|달러|KRW|USD)|\d\s*(?:억|천만|백만)|[일이삼사오육칠팔구십백천]+\s*[억만]\s*원/;

/** 원고에서 예산을 적은 글들. 표의 머리 줄과 수행 실적을 묻는 줄은 뺀다. */
function budgetsOf(markdown) {
  // "### 예산" 아래의 글은 제목을 이름표로 본다
  const lines = markdown.replace(/\r/g, "").replace(/^#{1,6}\s+[\d.\s]*((?:사업\s*)?예산)\s*\n+(?![#|]|.*예산)(?:[-*]\s+)?/gm, "$1: ").split("\n");
  const isHead = (i) => cellsOf(lines[i])?.length > 2 && /^\s*\|[\s:|-]+$/.test(lines[i + 1] ?? "");
  return lines.flatMap((line, i) => (isHead(i) || /실적/.test(line) ? [] : line.replace(/\*\*/g, "").match(BUDGET) ?? [])).map(flat);
}

/** 예산의 상태와 발주자가 정하거나 확인할 것을 적은 줄. */
export function budgetLine(markdown, kind = "direct") {
  const all = budgetsOf(markdown), priced = all.filter((b) => AMOUNT.test(b.replace(/〈[^〉]*〉/g, "")));
  const isPublic = kind === "public", when = isPublic ? "공고하기 전에" : "보내기 전에";
  if (priced.length) return `예산: 원고에 ${[...new Set(priced)].map((b) => `"${b}"`).join(", ")}라고 적혀 있습니다. 입력 자료에 있는 금액인지, ${isPublic ? "공고에 적을 금액과 같은지" : "업체에 밝혀도 되는지"} ${when} 발주자가 확인해야 합니다.`;
  const now = all.length ? `원고에 "${all[0]}"라고 적혀 있고 정해진 금액은 없습니다.` : "원고에서 예산을 적은 글을 찾지 못했습니다.";
  return `예산: ${now} ${isPublic ? "사업 금액을 적을지와 얼마로 적을지를" : "업체에 금액을 밝힐지와 상한을 얼마로 할지를"} ${when} 발주자가 정해야 합니다.`;
}

/** 개인정보 처리 위탁 조항의 상태를 적은 줄. */
export function privacyLine(markdown) {
  const hits = markdown.split(/\r?\n/).flatMap((text, i) => (/개인정보.*(?:위탁|수탁|조항)|(?:위탁|수탁).*개인정보/.test(text) ? [{ no: i + 1, open: /〈\s*OPEN/.test(text) }] : []));
  const open = hits.filter((h) => h.open), rows = (list) => `${list.map((h) => h.no).join(", ")}행`;
  if (open.length) return `개인정보 처리 위탁: 원고 ${rows(open)}에 〈OPEN〉 으로 남은 것이 있습니다. 업체에 맡길 처리 범위와 위탁 조건을 계약 전에 발주자가 정해야 합니다.`;
  if (hits.length) return `개인정보 처리 위탁: 원고 ${rows(hits)}에 적혀 있습니다. 계약서의 조항과 맞는지 발주자가 확인해야 합니다.`;
  return "개인정보 처리 위탁: 원고에서 위탁 조항을 찾지 못했습니다. 업체가 개인정보를 다루는지 발주자가 확인하고, 다루면 조항을 넣어야 합니다.";
}
const textsOf = (value) => [value ?? []].flat().map((t) => flat(String(t))).filter(Boolean);

/** 지적 하나의 기록이 원고와 맞지 않는 까닭. 맞으면 빈 배열. text 는 빈칸을 줄인 원고. */
function findingProblems(item, text) {
  if (!item?.what || typeof item.done !== "boolean") return ["`what` 과 `done`(true 나 false)이 있어야 함"];
  if (!item.done) return flat(String(item.why ?? "")) ? [] : ["반영하지 않은 까닭(`why`)이 없음"];
  const before = textsOf(item.before), after = textsOf(item.after), isTitle = (t) => /^#{1,6} /.test(t);
  if (before.length && after.length && [...before, ...after].every(isTitle) && (before.some((b) => DECIDING.test(b) || /부록/.test(b)) || /넣지|빼|삭제|지우|지워|제거/.test(item.what))) return ["제목만 바꾼 것은 반영이 아님. 그 절의 글을 지우거나, `done: false` 와 까닭으로 적음"];
  if (!before.length && !after.length) return ["`before` 나 `after` 가 있어야 반영을 확인함"];
  // 원래 글에 덧붙여 고친 것은 고친 글 안에 원래 글이 들어 있다. 긴 것부터 뺀다.
  const left = [...after].sort((a, b) => b.length - a.length).reduce((t, a) => t.replaceAll(a, "\n"), text);
  return [
    ...before.filter((b) => after.includes(b)).map((b) => `고치기 전과 뒤가 같음 "${b.slice(0, 60)}"`),
    ...after.filter((a) => !text.includes(a)).map((a) => `고친 글이 원고에 없음 "${a.slice(0, 60)}"`),
    ...before.filter((b) => left.includes(b)).map((b) => `고치기 전의 글이 원고에 ${left.split(b).length - 1}곳 남음 "${b.slice(0, 60)}"`),
  ];
}

/** 검수 지적의 처리: { bad: 고칠 줄, lines: 답에 옮길 줄 }. 기록이 원고와 맞지 않으면 수를 내지 않는다. */
export function findingsOf({ total, items }, markdown) {
  if (!Number.isInteger(total) || !Array.isArray(items)) throw new Error("`total`(검수 답의 지적 수)과 `items` 배열이 있어야 함");
  const text = flat(markdown), numbers = items.map((i) => i?.no);
  const missing = Array.from({ length: total }, (_, i) => i + 1).filter((no) => !numbers.includes(no));
  const extra = numbers.filter((no, i) => !Number.isInteger(no) || no < 1 || no > total || numbers.indexOf(no) !== i);
  const bad = [
    ...missing.map((no) => `검수 지적 ${no}: 기록이 없음`),
    ...extra.map((no) => `검수 지적 ${no}: 번호가 겹치거나 1부터 ${total} 사이가 아님`),
    ...items.flatMap((item) => findingProblems(item, text).map((why) => `검수 지적 ${item?.no}: ${why}`)),
  ];
  if (bad.length) return { bad, lines: ["검수 지적의 반영: 기록이 원고와 맞지 않아 세지 않음"] };
  const kept = items.filter((i) => !i.done);
  return { bad, lines: [`검수 지적 ${total}건: 반영 ${total - kept.length}건, 반영 안 함 ${kept.length}건`, ...kept.map((i) => `반영하지 않은 지적 ${i.no}: ${flat(String(i.what))} (까닭: ${flat(String(i.why))})`)] };
}

/** { kind, file, findings }. 모르는 옵션이나 남는 인자가 있으면 null. */
function optionsOf(args) {
  const left = [...args], options = { kind: "direct" };
  while (left[0]?.startsWith("--")) {
    const name = left.shift();
    if (name === "--public") options.kind = "public";
    else if (name === "--findings" && left[0] && !left[0].startsWith("--")) options.findings = left.shift();
    else if (name === "--decisions" && left[0] && !left[0].startsWith("--")) options.decisions = left.shift();
    else return null;
  }
  return left.length === 1 ? { ...options, file: left[0] } : null;
}

const readUtf8 = (file) => new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(file));

export function main(args, say = console.log) {
  const options = optionsOf(args);
  if (!options) { say("사용법: node vendor-check.mjs [--public] [--findings <지적.json>] [--decisions <정할 것.md>] <발송본.md>"); return 2; }
  let markdown, review = { bad: [], lines: ["검수 지적의 반영: 확인하지 않음(`--findings` 없이 돌림)"] };
  try { markdown = readUtf8(options.file); } catch (e) { say(`확인하지 못함(UTF-8 마크다운만 읽음): ${e.message}`); return 2; }
  if (!markdown.trim()) { say("확인하지 못함: 빈 파일"); return 2; }
  try { if (options.findings) review = findingsOf(JSON.parse(readUtf8(options.findings)) ?? {}, markdown); } catch (e) { say(`확인하지 못함(검수 지적 파일): ${e.message}`); return 2; }
  const state = [budgetLine(markdown, options.kind), privacyLine(markdown)];
  let decisions;
  try { decisions = decisionLines(markdown, options.decisions, options.file, state); } catch (e) { say(`확인하지 못함(정할 것의 목록 파일): ${e.message}`); return 2; }
  const found = problemsOf(markdown, options.kind);
  for (const { line, why, text } of found) say(`${line ? `${line}행` : "문서"}: ${why}${text ? ` | ${text.trim().slice(0, 100)}` : ""}`);
  say(found.length ? `${found.length}건. 고치거나 지운다. 그 말이 사업의 요건 자체라서 업체가 봐도 되면 두고, 둔 줄과 까닭을 검수하는 쪽에 넘긴다` : "걸린 줄 없음. 합격 조건과 요구사항의 내용은 검수에서 읽고 판정");
  for (const line of review.bad) say(line);
  if (review.bad.length) say("원고를 고치거나, 그 지적을 `done: false` 와 까닭으로 바꾼 뒤 다시 돌린다");
  say(["", "답에 그대로 옮길 줄:", openLine(markdown), ...decisions, ...state, ...review.lines, "", "[마지막 답] 보낼 파일을 알린 뒤 위의 줄을 글자 그대로 모두 넣음. 정할 것이 발송본의 부록 같은 다른 곳에도 있다고 적지 않음"].join("\n"));
  return found.length || review.bad.length ? 1 : 0;
}

// realpath 가 못 읽는 경로에서도 말없이 종료 0 으로 끝나지 않게 resolve 로 견준다.
const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url))) process.exitCode = main(process.argv.slice(2));
