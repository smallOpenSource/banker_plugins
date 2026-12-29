#!/usr/bin/env node
// vendor-check.mjs: 업체에 보낼 제안요청서(.md)를 보고, 검수를 맡기고, 마지막 답을 낸다. 공공 입찰이면 어느 명령에든 --public 을 더함.
// 명령 이름은 첫 인자여야 한다. Stop 훅(hooks/reply-check.mjs)이 스크립트 바로 뒤의 낱말로 final 을 안다.
//   node vendor-check.mjs <발송본.md>
//     도중의 점검. 절이 다 있는지, 내부 말이 남았는지, 검수 표가 채워졌는지 본다. 보낼 글의 표지는 내지 않음
//   node vendor-check.mjs review <발송본.md> [<입력 자료>...]
//     검수 때의 원고 사본과 검수 요청 파일을 남기고, 하위 에이전트에게 줄 글을 낸다(review-rounds.mjs)
//     구축 규모 표에 입력 자료에 없는 수가 있으면 맡기지 않고, 칸마다 바꿀 줄을 낸다(scale-table.mjs). 둘 까닭은 --scale 로 받고, 그 뒤로 남는다
//   node vendor-check.mjs findings <발송본.md> [--answer <답 파일>]
//     검수 답을 하위 에이전트의 기록에서 읽어 지적마다의 자리와, 처리를 적을 findings.json 을 낸다. --answer 는 기록이 없는 실행에서만 씀
//     답에서 지적을 셀 수 없으면 0건으로 보지 않고, 다시 받을 때 줄 한 줄을 낸다(두 번까지). 그동안 review 는 새 검수를 맡기지 않음
//   node vendor-check.mjs final <발송본.md> [--file <변환본>] [--skipped "<단계>: <까닭>"]... [--scale "<항목>: <근거>"]... [--no-review "<까닭>"] [--decisions <정할 것.md>]
//     --file, --skipped, --no-review 는 references/vendor-check.json 에 남아, 다시 돌릴 때 적지 않아도 된다(--skipped 없음 은 지움)
//     사용자에게 보낼 글을 [보낼 글] 과 [보낼 글 끝] 사이에 낸다. 〈OPEN〉 은 발주자만 볼 목록 파일(기본은 원고 옆 references/open-items.md)로도
//     쓴다. 이 스크립트가 쓴 파일만 덮어씀. review 에 준 입력 자료에서 찾지 못한 수치도 보인다(input-figures.mjs)
//   findings.json 의 지적마다: "done" 고쳤으면 true, "why" false 인 까닭, "kept" 그대로 둔 자리마다의 까닭(모두 같으면 글 하나로),
//     "before" 없어져야 할 글, "after" 고친 글(자리를 가리지 못한 지적에만 꼭 있어야 함. 여러 곳이면 배열)
//   종료 코드: 0 걸린 줄 없음, 1 고치거나 볼 줄이 있음, 2 확인하지 못함
// 글자로 알 수 있는 것만 본다. 합격 조건이 말이 되는지, 지적대로 고쳐졌는지는 읽는 쪽이 정한다.
import { existsSync, fstatSync, mkdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { figureLines } from "./input-figures.mjs";
import { cellsOf, decisionLines, flat } from "./open-items.mjs";
import { unfoundedIn } from "./review-places.mjs";
import { answerOf, openRound, planReview, readUtf8, reviewed, roundsOf, writeFindings } from "./review-rounds.mjs";
import { scaleReport } from "./scale-table.mjs";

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
const textsOf = (value) => [value ?? []].flat(2).filter((t) => t != null).map((t) => flat(String(t))).filter(Boolean);

/** 저자가 적은 before 와 after 가 원고와 맞지 않는 까닭. 맞거나 적지 않았으면 빈 배열. text 는 빈칸을 줄인 원고. */
function wordProblems(item, brief, text) {
  const before = textsOf(item.before), after = textsOf(item.after), isTitle = (t) => /^#{1,6} /.test(t);
  if (before.length && after.length && [...before, ...after].every(isTitle) && (before.some((b) => DECIDING.test(b) || /부록/.test(b)) || /넣지|빼|삭제|지우|지워|제거/.test(brief))) return ["제목만 바꾼 것은 반영이 아님. 그 절의 글을 지우거나, `done: false` 와 까닭으로 적음"];
  // 원래 글에 덧붙여 고친 것은 고친 글 안에 원래 글이 들어 있다. 긴 것부터 뺀다.
  const left = [...after].sort((a, b) => b.length - a.length).reduce((t, a) => t.split(a).join("\n"), text);
  return [
    ...before.filter((b) => after.includes(b)).map((b) => `고치기 전과 뒤가 같음 "${b.slice(0, 60)}"`),
    ...after.filter((a) => !text.includes(a)).map((a) => `고친 글이 원고에 없음 "${a.slice(0, 60)}"`),
    ...before.filter((b) => left.includes(b)).map((b) => `고치기 전의 글이 원고에 ${left.split(b).length - 1}곳 남음 "${b.slice(0, 60)}"`),
  ];
}

const said = (value) => flat(typeof value === "string" ? value : "");
const keptFor = (item, name) => said(typeof item.kept === "object" ? item.kept?.[name] : item.kept);

const namesOf = (list) => list.map((p) => p.name).join(", ");
/** 자리마다 잰 것을 적은 글. 앞에 빈칸이 있다. */
function movedText(places) {
  const [changed, same] = [false, true].map((x) => places.filter((p) => p.same === x));
  return `${changed.length ? ` 바뀐 자리 ${namesOf(changed)}.` : ""}${same.length ? ` 그대로인 자리 ${namesOf(same)}.` : ""}`;
}

/** 고쳤다고 적은 지적 하나: { bad, line }. */
function judgeDone(head, { brief, places, item }, text) {
  const words = wordProblems(item, brief, text), same = places.filter((p) => p.same), bare = same.filter((p) => !keptFor(item, p.name));
  if (words.length) return { bad: words, line: `${head} 고쳤다고 적었으나 적은 글이 원고와 맞지 않음.${movedText(places)}` };
  if (!places.length && !textsOf([item.before, item.after]).length) return { bad: ["원고의 어디인지 가리지 못함. `before` 나 `after` 에 원고의 글자 그대로 적음"], line: `${head} 고쳤다고 적었으나 원고의 어디인지 확인하지 못함` };
  if (!places.length) return { bad: [], line: `${head} 자리를 가리지 못해, 고쳤다고 적은 글이 원고와 맞는 것만 확인함` };
  if (!same.length) return { bad: [], line: "" };
  const whys = [...new Set(same.map((p) => keptFor(item, p.name)))];
  return {
    bad: !bare.length ? [] : [`검수 때와 글이 같은 자리 ${namesOf(bare)}. 고치거나, 다른 자리에서 풀었거나 두기로 했으면 \`kept\` 에 그 까닭을 적음`],
    line: `${head}${movedText(places.filter((p) => !p.same))} 그대로인 자리 ${whys.map((why) => `${namesOf(same.filter((p) => keptFor(item, p.name) === why))}(까닭: ${why || "적지 않음"})`).join(", ")}`,
  };
}

/** 지적 하나의 처리: { bad: 저자가 고칠 것, line: 답에 적을 글 }. line 이 없으면 지적한 자리의 글이 모두 바뀐 것. */
export function judge(finding, text) {
  const { no, brief, places, item } = finding, head = `- 지적 ${no} 「${brief}」:`;
  if (typeof item?.done !== "boolean") return { bad: ["`done` 을 true 나 false 로 적지 않음"], line: `${head} 처리를 적지 않음.${movedText(places)}` };
  if (item.done) return judgeDone(head, finding, text);
  return { bad: said(item.why) ? [] : ["반영하지 않은 까닭(`why`)이 없음"], line: `${head} 반영하지 않음(까닭: ${said(item.why) || "적지 않음"}).${movedText(places.filter((p) => !p.same))}` };
}

/** 지적을 세지 못한 답을 다시 받는 말. 물을 만큼 물었으면 빈 글. */
const askAgain = ({ ask }) => (ask ? `지적을 세지 못한 검수 답임. 0건이 아님. 검수한 그 에이전트에게(Claude Code 는 SendMessage, Codex 는 followup_task. 이어 보낼 수 없으면 새 하위 에이전트에게) 아래 한 줄만 글자 그대로 주고, 답이 오면 \`findings\` 를 돌림\n${ask}` : "");

const LISTED = 30;
/** 검수한 쪽이 자료에서 근거를 찾지 못했다고 적은 요건. 원고에서 뺀 요구사항의 것은 뺀다. 저자의 기억에만 맡기면 빠지는 것이 있어 검수에서 받는다. */
function unfoundedLines(text, markdown, inputs) {
  const { list } = unfoundedIn(text);
  if (!inputs?.length) return [];
  if (!list) return ["입력 자료에 없는데 원고에 넣은 요건: 검수한 쪽이 목록을 내지 않아, 저자가 아는 것만 아래에 적습니다."];
  const left = list.filter((l) => { const id = /^[A-Z]{2,4}-\d+/.exec(l)?.[0]; return !id || markdown.includes(id); });
  if (!left.length) return ["입력 자료에 없는데 원고에 넣은 요건: 검수한 쪽은 없다고 했습니다."];
  return ["입력 자료에 없는데 원고에 넣은 요건(검수한 쪽이 검수 때의 원고에서 찾은 것):", ...left.slice(0, LISTED).map((l) => `- ${l}`), ...(left.length > LISTED ? [`- 그 밖에 ${left.length - LISTED}개`] : [])];
}

/** 검수 한 번: { bad, lines }. */
function roundReport(round, given, markdown) {
  const answer = answerOf(round, given);
  if (!answer || answer.running) return { running: Boolean(answer), bad: [answer ? "검수하는 하위 에이전트가 아직 끝나지 않음. 끝난 뒤 다시 돌림" : `검수 요청 ${round.dir} 를 읽은 하위 에이전트의 답을 찾지 못함. \`review\` 가 낸 글로 맡김`], lines: [] };
  if (answer.unread) return { bad: [askAgain(answer)].filter(Boolean), lines: [`별도 검수: 지적 수를 읽지 못함. 검수한 쪽의 답 ${answer.unread}개가 모두 지적을 셀 수 없는 글이었습니다. 지적이 없다는 뜻이 아니고, 지적한 자리가 바뀌었는지도 재지 못했습니다. 답의 원문: ${resolve(round.dir, "answer.md")}`] };
  const findings = reviewed(round, answer, markdown), text = flat(markdown), judged = findings.map((f) => ({ no: f.no, ...judge(f, text) })), clean = judged.filter((j) => !j.line);
  return {
    bad: judged.flatMap((j) => j.bad.map((why) => `검수 지적 ${j.no}: ${why}`)),
    lines: [
      `별도 검수: 지적 ${findings.length}건. 아래는 지적한 자리의 글이 검수 뒤에 바뀌었는지만 잰 것이고, 지적대로 고쳐졌는지는 재지 않았습니다. 지적의 원문: ${resolve(round.dir, "answer.md")}`,
      ...(answer.from === "파일" ? ["- 검수한 에이전트의 기록을 찾지 못해, 저장된 답 파일이 원문 그대로인지 확인하지 못했습니다."] : []),
      ...(answer.skipped ? [`- 이보다 먼저 온 답 ${answer.skipped}개는 지적을 셀 수 없어 견주지 않았습니다.`] : []),
      ...(answer.more ? [`- 검수한 쪽이 뒤에 더 보낸 답 ${answer.more}개는 견주지 않았습니다.`] : []),
      ...(clean.length ? [`- 지적한 자리의 글이 모두 바뀐 지적 ${clean.length}건: ${clean.map((j) => j.no).join(", ")}`] : []),
      ...judged.map((j) => j.line).filter(Boolean),
      ...unfoundedLines(answer.text, markdown, round.inputs),
    ],
  };
}

/** 검수의 상태: { bad: 고칠 것, lines: 답에 적을 글 }. 답이 없는 요청은 다른 검수의 답이 있으면 넘어간다. */
export function reviewReport(options, markdown) {
  const rounds = roundsOf(options.file), reports = rounds.map((r) => roundReport(r, options.answer, markdown)), done = reports.filter((r) => r.lines.length);
  const running = reports.filter((r) => r.running);
  if (done.length) return { bad: [...done, ...running].flatMap((r) => r.bad), lines: [...done.flatMap((r) => r.lines), ...(running.length ? ["아직 끝나지 않은 검수가 하나 더 있습니다."] : [])] };
  const why = said(options.noReview);
  if (why) return { bad: [], lines: [`별도 검수를 하지 않았습니다(까닭: ${why}).`] };
  return { bad: rounds.length ? reports.flatMap((r) => r.bad) : ["검수를 맡긴 기록이 없음. `review` 부터 함. 맡길 도구가 없거나 부름이 실패했으면 `--no-review \"<까닭>\"`"], lines: ["별도 검수: 다른 에이전트가 검수한 답을 확인하지 못했습니다."] };
}

const STEPS = { 0: "전문가 작업 방식 조사", 1: "과업내용 추출", 2: "구조와 배점의 합의 검토", 3: "절별로 나눠 쓰기", 4: "미검증 항목의 추가 조사" };
const NOT_DONE = "<!-- vendor-check.mjs 가 적은 파일. 조사하면 이 파일을 조사 결과로 바꿈 -->";
const whyOf = (entries, no) => entries.map((e) => /^\s*(\d)\s*(?:단계)?\s*[:=]\s*(\S.*)$/.exec(e)).find((m) => m?.[1] === no)?.[2];
/** 0단계의 결과 파일이 없으면 까닭을 받아 그 자리에 적는다. 받지 못했으면 고칠 것 하나. */
function researchLeft(entries, file) {
  const path = join(dirname(resolve(file)), "references", "expert-practices.md"), why = whyOf(entries, "0");
  const text = existsSync(path) ? readUtf8(path) : NOT_DONE, failed = /전문가 작업 방식 조사 못 함:\s*(\S.*)/.exec(text)?.[1];
  if (!text.startsWith(NOT_DONE)) return { bad: [], lines: failed && !why ? [`- ${STEPS[0]}: 하지 못함(까닭: ${flat(failed)})`] : [] };
  if (!why) return { bad: [`0단계의 결과 ${path} 가 없음. 조사했으면 결과를 적고, 하지 않았으면 \`--skipped "0: <실제 까닭>"\``], lines: [`- ${STEPS[0]}: 한 기록이 없음(까닭: 적지 않음)`] };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${NOT_DONE}\n${STEPS[0]}를 하지 않음. 까닭: ${flat(why)}\n`);
  return { bad: [], lines: [] };
}

/** 2단계의 검토를 한 기록(planReview)이 없고 까닭도 받지 못했으면 그렇게 적는다. 했는지 알 수 없으면 고치라고 하지 않는다. */
function consensusLeft(entries, plan) {
  if (plan === "있음" || whyOf(entries, "2")) return { bad: [], lines: [] };
  if (plan === "모름") return { bad: [], lines: [`- ${STEPS[2]}: 검토한 에이전트의 기록을 찾지 못해, 했는지 확인하지 못함`] };
  return { bad: ["2단계의 계획을 검토한 하위 에이전트의 기록이 없음. 지금 하거나, 하지 않으면 `--skipped \"2: <실제 까닭>\"`"], lines: [`- ${STEPS[2]}: 한 기록이 없음(까닭: 적지 않음)`] };
}

/** 건너뛴 단계: { bad, lines }. 웹 조사는 0단계와 4단계에만 있어, 다른 단계의 까닭이 되지 못한다. */
export function skippedReport(entries, file, plan = "있음") {
  const left = [...(file ? [researchLeft(entries, file)] : []), consensusLeft(entries, plan)], bad = left.flatMap((l) => l.bad), lines = left.flatMap((l) => l.lines);
  for (const entry of entries) {
    const [, no, why] = /^\s*(\d)\s*(?:단계)?\s*[::=]\s*(\S.*)$/.exec(entry) ?? [], name = STEPS[no], wrong = /[123]/.test(no) && /웹|인터넷|\bweb\b/i.test(why);
    if (!name) { bad.push(`--skipped "${entry}": "<0에서 4까지의 단계>: <까닭>" 꼴이 아님`); continue; }
    if (wrong) bad.push(`--skipped "${entry}": ${no}단계는 웹 조사가 아니라 그 까닭으로 건너뛸 수 없음. 지금 하거나, 실제 까닭을 적음`);
    lines.push(`- ${name}: ${wrong ? "까닭을 확인하지 못함" : flat(why)}`);
  }
  return { bad, lines: lines.length ? ["건너뛴 단계:", ...lines] : [] };
}

/** 업체에 보낼 파일: { bad, lines }. 원고보다 먼저 만든 변환본은 받지 않는다. */
function fileReport({ file, sent }) {
  const inner = "`references` 폴더는 내부 자료라 보내지 않습니다";
  if (!sent) return { bad: [], lines: [`업체에 보낼 파일: 아직 변환하지 않았습니다. 원고는 ${resolve(file)} 입니다(${inner}).`] };
  const path = resolve(sent), at = existsSync(path) ? statSync(path).mtimeMs : null;
  if (at === null) return { bad: [`변환본이 없음: ${path}`], lines: [`업체에 보낼 파일: 만들지 못했습니다. 원고는 ${resolve(file)} 입니다(${inner}).`] };
  if (at < statSync(file).mtimeMs) return { bad: [`변환본이 원고보다 오래됨: ${path}. 다시 변환함`], lines: [`업체에 보낼 파일: ${path} 는 원고를 마지막으로 고치기 전의 것입니다. 다시 변환해야 합니다(${inner}).`] };
  return { bad: [], lines: [`업체에 보낼 파일: ${path} (${inner})`] };
}

const COMMANDS = ["review", "findings", "final"];
const VALUED = { "--decisions": "decisions", "--answer": "answer", "--file": "sent", "--no-review": "noReview", "--skipped": "skipped", "--scale": "scale", "--findings": "old" };
/** { command, kind, file, inputs, ... }. 모르는 옵션이나 남는 인자가 있으면 null. */
function optionsOf(args) {
  const left = [...args], options = { command: COMMANDS.includes(left[0]) ? left.shift() : "check", kind: "direct", skipped: [], scale: [], inputs: [] };
  while (left.length) if (!takeOption(options, left)) return null;
  options.file = options.inputs.shift();
  if (options.old && options.command !== "check") return null; // 옛 꼴은 명령 없이 부를 때만
  return options.file && (options.command === "review" || !options.inputs.length) ? options : null;
}
/** 앞의 인자 하나를 options 에 넣는다. 모르는 옵션이거나 값이 없으면 false. */
function takeOption(options, left) {
  const word = left.shift(), name = VALUED[word];
  if (word === "--public") options.kind = "public";
  else if (!word.startsWith("--")) options.inputs.push(word);
  else if (!name || !left.length || left[0].startsWith("--")) return false;
  else options[name] = Array.isArray(options[name]) ? [...options[name], left.shift()] : left.shift();
  return true;
}

const callOf = (args) => `node ${[fileURLToPath(import.meta.url), ...args].map((a) => (/^[\w-]+$/.test(a) ? a : `"${a}"`)).join(" ")}`;
const problemText = ({ line, why, text }) => `${line ? `${line}행` : "문서"}: ${why}${text ? ` | ${text.trim().slice(0, 100)}` : ""}`;

const inputsOf = (file) => [...new Set(roundsOf(file).flatMap((r) => r.inputs ?? []))];

function check(options, markdown, say) {
  const { kind, file, decisions, old } = options, found = problemsOf(markdown, kind), scale = scaleReport(markdown, inputsOf(file), groundsOf(options)).bad;
  if (decisions) decisionLines(markdown, decisions, file).forEach((line) => say(line));
  if (old) say("`--findings` 는 보지 않음. 지적의 처리는 `findings` 가 만든 파일에 적고 `final` 이 봄");
  found.forEach((p) => say(problemText(p)));
  scale.forEach((line) => say(line));
  if (scale.length) say(`규모 ${scale.length}건. 위 줄로 바꾸거나 근거를 댄다`);
  if (found.length || !scale.length) say(found.length ? `${found.length}건. 고치거나 지운다. 그 말이 사업의 요건 자체라서 업체가 봐도 되면 둔다. 둔 줄은 \`review\` 가 검수하는 쪽에 넘긴다` : "걸린 줄 없음. 합격 조건과 요구사항의 내용은 검수에서 읽고 판정");
  return found.length || scale.length ? 1 : 0;
}

function review(options, markdown, say) {
  const { kind, file, inputs } = options;
  const lost = inputs.filter((i) => !existsSync(i));
  if (lost.length) { say(`확인하지 못함(입력 자료가 없음): ${lost.join(", ")}`); return 2; }
  const last = roundsOf(file).pop(), left = last && answerOf(last);
  if (left?.ask) { say(`새로 맡기기 전에 앞 검수의 답을 읽어야 함. ${askAgain(left)}`); return 2; }
  const scale = scaleReport(markdown, inputs, groundsOf(options));
  if (scale.bad.length) { say([...scale.bad, `규모 ${scale.bad.length}건. 위 줄로 바꾸거나 근거를 댄 뒤 \`review\` 를 다시 돌린다. 아직 검수를 맡기지 않았음`].join("\n")); return 1; }
  const { request } = openRound({ doc: file, kind, inputs, left: [...problemsOf(markdown, kind).map(problemText), ...scale.kept] });
  say(["새 하위 에이전트에게 아래 한 줄만 글자 그대로 준다. 답은 `findings` 가 그 에이전트의 기록에서 읽으므로 옮겨 적지 않는다", "", `${request} 를 끝까지 읽고 그대로 하라.`].join("\n"));
  return 0;
}

function findings({ file, answer: given }, markdown, say) {
  const round = roundsOf(file).pop(), answer = round && answerOf(round, given);
  if (!answer || answer.running) { say(!round ? "맡긴 검수가 없음. `review` 부터 함" : answer ? "검수하는 하위 에이전트가 아직 끝나지 않음. 끝난 뒤 다시 돌림" : "검수 요청을 읽은 하위 에이전트의 답을 찾지 못함. `review` 가 낸 글로 맡김. 하위 에이전트의 기록이 남지 않는 실행이면 답의 원문을 파일로 저장해 `--answer` 로 줌"); return 2; }
  if (answer.unread) { say(askAgain(answer) || `검수 답 ${answer.unread}개에서 지적을 세지 못함. 더 묻지 않음. 0건이 아니므로 ${resolve(round.dir, "answer.md")} 를 읽고 지적이 있으면 원고를 고침. \`final\` 이 지적 수를 읽지 못했다고 적음`); return 2; }
  const list = reviewed(round, answer, markdown);
  for (const { no, brief, places } of list) say(`지적 ${no}: ${brief}\n  자리: ${places.map((p) => `${p.name}${p.same ? "" : "(바뀜)"}`).join(", ") || "가리지 못함. `before` 나 `after` 를 적음"}`);
  say([`지적 ${list.length}건. 원문: ${resolve(round.dir, "answer.md")}`, `처리를 적을 파일: ${writeFindings(round, list)}`].join("\n"));
  return 0;
}

/** 보낼 글을 낸다. 출력을 파일이나 다른 명령으로 돌려도 Claude Code 의 도구 결과에는 글이 남게, 그때는 표준 오류에도 낸다. */
function send(text, say) {
  say(text);
  const target = (fd) => { const s = fstatSync(fd, { bigint: true }); return `${s.dev}:${s.ino}`; };
  try { if (process.env.CLAUDECODE && say === console.log && target(1) !== target(2)) console.error(text); } catch { /* 닫힌 출력 */ }
}

const savedIn = (path) => { try { return JSON.parse(readUtf8(path)) ?? {}; } catch { return {}; } }; // 없거나 깨졌으면 처음부터
const factsOf = (file) => join(dirname(resolve(file)), "references", "vendor-check.json");
/** 규모 표의 칸마다의 근거. 앞에 준 --scale 을 이어 쓰고, 같은 항목은 새로 준 것으로 바꾼다. `--scale 없음` 은 모두 지운다. */
function groundsOf({ file, scale }) {
  const path = factsOf(file), doc = resolve(file), all = savedIn(path), old = all[doc]?.scale ?? [], nameOf = (e) => e.split(/[:=:]/)[0].replace(/\s/g, "");
  if (!scale.length) return old;
  const kept = scale.some((e) => flat(e) === "없음") ? [] : old.filter((e) => !scale.some((s) => nameOf(s) === nameOf(e))), now = [...kept, ...scale.filter((e) => flat(e) !== "없음")];
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify({ ...all, [doc]: { ...all[doc], scale: now } }, null, 1)}\n`);
  return now;
}
/** 앞에 돌린 final 의 --file, --skipped, --no-review 를 이어 쓴다. 뒤의 턴에서 빼고 돌려도 같은 사실이 나오게 한다. 검수를 새로 맡겼으면 앞의 --no-review 는 버린다. */
function remembered(options) {
  const path = factsOf(options.file), doc = resolve(options.file), all = savedIn(path), old = all[doc] ?? {}, rounds = roundsOf(options.file).length;
  const stepOf = (entry) => flat(entry)[0], given = options.skipped, kept = given.some((e) => flat(e) === "없음") ? [] : (old.skipped ?? []).filter((e) => !given.some((g) => stepOf(g) === stepOf(e)));
  const now = { scale: old.scale, sent: options.sent ? resolve(options.sent) : old.sent, noReview: options.noReview ?? (old.rounds === rounds ? old.noReview : undefined), rounds, plan: old.plan === "있음" ? old.plan : planReview(options.file), skipped: [...kept, ...given.filter((e) => flat(e) !== "없음")].sort() };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify({ ...all, [doc]: now }, null, 1)}\n`);
  return { ...options, ...now };
}

function final(given, markdown, say) {
  const grounds = groundsOf(given), options = remembered(given), { kind, file } = options, inputs = inputsOf(file), scale = scaleReport(markdown, inputs, grounds), state = [budgetLine(markdown, kind), privacyLine(markdown)];
  const parts = [fileReport(options), reviewReport(options, markdown), skippedReport(options.skipped, file, options.plan)], found = problemsOf(markdown, kind).map(problemText);
  const decisions = decisionLines(markdown, options.decisions ?? join(dirname(resolve(file)), "references", "open-items.md"), file, state), bad = [...found, ...scale.bad, ...parts.flatMap((p) => p.bad)];
  bad.forEach((line) => say(line));
  if (bad.length) say(`${bad.length}건. 고칠 수 있는 것은 고치고(원고를 고치면 다시 변환) 다시 돌린다. 사실과 다르게 적어 지나가지 않는다. 두 번 다시 돌려도 남은 것은 그대로 두고 아래 글을 보낸다`);
  const [sent, checked, skipped] = parts.map((p) => p.lines), figures = figureLines(scale.rest, inputs), blocks = [scale.lines, figures].filter((b) => b.length).flatMap((b) => ["", ...b]);
  send(["[보낼 글]", ...sent, "", ...decisions, "", ...state, ...blocks, "", ...checked, ...(skipped.length ? ["", ...skipped] : []), "[보낼 글 끝]"].join("\n"), say);
  say("[지금 할 일] 표지 사이의 글을 줄이거나 고치지 않고 답의 처음에 그대로 넣는다. 코드 블록에 넣지 않는다. 그 아래에 더하는 것은 사용자가 따로 물은 것의 답과, 입력 자료에 없는데 원고에 넣은 요건 가운데 이 글의 목록에 없는 것뿐이고, 지적을 모두 고쳤다거나 다시 확인했다거나 이 글에 없는 건너뛴 단계의 까닭을 적지 않는다");
  say(`[다음 물음] 뒤의 턴에서 보낼 파일, 정할 것, 검수, 건너뛴 단계를 물으면 간추려 새로 쓰지 않고 이 명령을 다시 돌려 나온 글로 답한다: ${callOf(["final", ...(kind === "public" ? ["--public"] : []), resolve(file)])}`);
  return bad.length ? 1 : 0;
}

export function main(args, say = console.log) {
  const options = optionsOf(args), late = args.find((a, i) => i > 0 && COMMANDS.includes(a));
  if (late && !COMMANDS.includes(args[0]) && !existsSync(late)) { say(`명령 이름은 첫 인자여야 함. 이렇게 다시 돌림: ${callOf([late, ...args.filter((a) => a !== late)])}`); return 2; }
  if (!options) { say("사용법: node vendor-check.mjs [review|findings|final] [--public] <발송본.md> ... (이 파일의 머리말에 명령마다의 인자가 있음)"); return 2; }
  let markdown;
  try { markdown = readUtf8(options.file); } catch (e) { say(`확인하지 못함(UTF-8 마크다운만 읽음): ${e.message}`); return 2; }
  if (!markdown.trim()) { say("확인하지 못함: 빈 파일"); return 2; }
  try { return { check, review, findings, final }[options.command](options, markdown, say); } catch (e) { say(`확인하지 못함: ${e.message}`); return 2; }
}

// realpath 가 못 읽는 경로에서도 말없이 종료 0 으로 끝나지 않게 resolve 로 견준다.
const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url))) process.exitCode = main(process.argv.slice(2));
