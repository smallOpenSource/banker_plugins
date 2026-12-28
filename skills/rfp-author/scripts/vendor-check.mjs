#!/usr/bin/env node
// vendor-check.mjs: 업체에 보낼 제안요청서(.md)에 내부 말이 남았는지, 검수 표가 채워졌는지 본다.
//   node vendor-check.mjs <발송본.md>
//   종료 코드: 0 걸린 줄 없음, 1 고치거나 볼 줄이 있음, 2 확인하지 못함
// 글자로 알 수 있는 것만 본다. 합격 조건이 말이 되는지, 요구사항에 결과가 있는지는 검수하는 쪽이 읽고 정한다.
import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const RULES = [
  [/메모(?:의|에|상|에서|\s*기준)(?![가-힣])/, "내부 메모를 가리키는 말"],
  [/사용자\s*(?:지정|요청|확인)\s*(?=\d|\||$|[)〉.])/, "작성을 맡긴 사람을 가리키는 말"],
  [/결재\s*전(?:이[다라며]|임|입니다)?(?![가-힣])|예산\s*미승인|미승인\s*예산/, "발주자의 결재 사정"],
  [/(?:검토|보는)\s*중(?:이[다라며]|임|입니다)?(?![가-힣])/, "발주자 안의 검토 사정"],
  [/[\w./-]+\.[A-Za-z]{1,5}:\d+|\b\d{1,3}(?:\.\d{1,3}){3}\b|\blocalhost\b/, "내부 파일의 줄 번호나 호스트와 포트"],
  [/deep-research|\blfm\b|provenance|추적박스|this-project|korean-rfp|vendor-rfp|compliance(?:-and| §)|references\/|\.env\b/i, "내부 추적 자료의 이름"],
  [/〔|〕/, "골격의 채우지 않은 자리"],
  [/—/, "em dash. `-` 로 바꿈"],
];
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

/** 고치거나 볼 줄: [{ line, why, text }]. */
export function problemsOf(markdown) {
  const lines = markdown.split(/\r?\n/);
  const words = lines.flatMap((text, i) => RULES.flatMap(([re, why]) => { const hit = re.exec(text); return hit ? [{ line: i + 1, why: `${why} "${hit[0].trim()}"`, text }] : []; }));
  return [...words, ...acceptanceProblems(lines)];
}

export function main([file], say = console.log) {
  if (!file) { say("사용법: node vendor-check.mjs <발송본.md>"); return 2; }
  let markdown;
  try { markdown = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(file)); } catch (e) { say(`확인하지 못함(UTF-8 마크다운만 읽음): ${e.message}`); return 2; }
  if (!markdown.trim()) { say("확인하지 못함: 빈 파일"); return 2; }
  const found = problemsOf(markdown);
  for (const { line, why, text } of found) say(`${line ? `${line}행` : "문서"}: ${why}${text ? ` | ${text.trim().slice(0, 100)}` : ""}`);
  say(found.length ? `${found.length}건. 고치거나 지운다. 그 말이 사업의 요건 자체라서 업체가 봐도 되면 두고, 둔 줄과 까닭을 검수하는 쪽에 넘긴다` : "걸린 줄 없음. 합격 조건과 요구사항의 내용은 검수에서 읽고 판정");
  return found.length ? 1 : 0;
}

// realpath 가 못 읽는 경로에서도 말없이 종료 0 으로 끝나지 않게 resolve 로 견준다.
const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url))) process.exitCode = main(process.argv.slice(2));
