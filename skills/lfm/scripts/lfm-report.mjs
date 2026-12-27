#!/usr/bin/env node
// lfm 의 결과 파일을 검사하고, "관점별 자료" 표를 아래 표들에서 계산해 채운 뒤, 보낼 답을 낸다. 의존성 없음, Node 16.7 이상.
//
//   node lfm-report.mjs new                      --out 이 없을 때 결과를 쓸 임시 파일의 경로를 냄
//   node lfm-report.mjs check <결과 파일>          표를 채우고 검사함. 통과하면 답을 냄(전제, 그룹, 계획 적용 항목, 한계)
//   node lfm-report.mjs check <결과 파일> --full   답으로 결과 전체를 냄(--out 이 없을 때)
//
// 고치는 자리는 "관점별 자료" 절뿐이다. 종료 코드: 0 답을 냄, 1 고칠 것이 있어 답을 내지 않음, 2 인자나 파일이 잘못됨.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VIEWS = ['작업 순서', '역할과 결정', '품질 기준', '검토와 검증', '도구와 형식', '실패와 대응'];
const VERDICTS = ['적용', '조정', '제외'];
// 근거 표마다 반드시 채울 칸. view 가 있으면 그 표의 줄은 모두 그 관점이다.
const EVIDENCE = {
  '공통 관행': { cells: ['관행', '관점', '그룹'] },
  '그룹 고유 관행': { cells: ['관행', '관점', '그룹'] },
  '품질 기준 후보': { cells: ['기준', '그룹'], view: '품질 기준' },
  '흔한 실패와 대응': { cells: ['실패', '대응', '그룹'], view: '실패와 대응' },
};
const SECTIONS = ['고른 그룹', ...Object.keys(EVIDENCE), '계획 적용 항목', '한계'];
const USAGE = '쓰기: node lfm-report.mjs new | check <결과 파일> [--full]';

const plain = (s) => s.replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();
const blank = (s) => !s || /^(?:[-–—]|없음|자료 없음|해당 없음|찾지 못함|미확인)$/.test(plain(s));
const hasUrl = (s) => /https?:\/\/[^\s|)>]+/.test(s ?? '');
const short = (s) => (s.length > 40 ? `${s.slice(0, 40)}...` : s);

// ---------- 읽기 ----------

const cellsOf = (line) => line.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim());

// 절의 첫 표를 { 머리 이름: 칸 } 의 줄들로. bad 는 칸 수가 머리와 다른 줄 번호.
function tableOf(body) {
  const lines = body.split('\n').filter((l) => /^\s*\|/.test(l) && !/^[\s|:-]+$/.test(l));
  if (!lines.length) return { rows: [], bad: [], lines };
  const head = cellsOf(lines[0]).map(plain);
  const cells = lines.slice(1).map(cellsOf);
  const bad = cells.flatMap((c, i) => (c.length === head.length ? [] : [i + 1]));
  return { rows: cells.map((c) => Object.fromEntries(head.map((h, i) => [h, c[i] ?? '']))), bad, lines };
}

// { title, premise, sections: Map(이름 -> 본문), twice: 둘 이상인 절 }
export function parse(text) {
  const [top, ...parts] = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split(/^## /m);
  const sections = new Map();
  const twice = [];
  for (const part of parts) {
    const name = plain(part.split('\n')[0]);
    if (sections.has(name)) twice.push(name);
    else sections.set(name, part.slice(part.indexOf('\n') + 1));
  }
  return {
    title: /^# *전문가 작업 방식: *(.+)$/m.exec(top)?.[1].trim() ?? '',
    premise: /^- *적용 대상 전제: *(.+)$/m.exec(top)?.[1].trim() ?? '',
    sections,
    twice,
  };
}

// ---------- 검사 ----------

function counterProblem(cell) {
  const text = plain(cell ?? '');
  const said = /^(찾지 못함|찾지 않음)\s*(?:\((.*)\))?/.exec(text);
  if (said) {
    if (said[2]?.trim()) return '';
    return said[1] === '찾지 못함' ? '"찾지 못함" 에 찾은 검색어나 연 주소가 없음. 찾지 않았으면 "찾지 않음(<까닭>)"' : '"찾지 않음" 에 까닭이 없음';
  }
  if (blank(text)) return '반대 근거 칸이 비었음';
  return hasUrl(text) ? '' : '반대 근거에 URL 이 없음';
}

function rowProblems(name, row, groups) {
  const { cells, view } = EVIDENCE[name];
  const out = cells.filter((c) => blank(row[c])).map((c) => `"${c}" 칸이 비었음`);
  if (!hasUrl(row['출처 URL'])) out.push('출처 URL 이 없음');
  if (blank(row['원문 구절'])) out.push('원문 구절이 없음');
  if (!blank(row['그룹']) && !groups.includes(plain(row['그룹']))) out.push(`그룹 이름이 "고른 그룹" 표와 다름: ${plain(row['그룹'])}`);
  if (!view && !blank(row['관점']) && !viewsOf(name, row).length) out.push(`관점이 여섯 이름이 아님: ${plain(row['관점'])}`);
  if (name === '공통 관행') out.push(counterProblem(row['반대 근거']));
  return out.filter(Boolean);
}

function viewsOf(name, row) {
  if (EVIDENCE[name].view) return [EVIDENCE[name].view];
  const cell = plain(row['관점'] ?? '');
  return VIEWS.filter((v) => cell.includes(v));
}

// 같은 까닭의 줄은 한 줄로 모은다: "공통 관행 1, 3번째 줄: <까닭>"
function tableProblems(name, rows, groups) {
  const at = new Map();
  rows.forEach((r, i) => rowProblems(name, r, groups).forEach((p) => at.set(p, [...(at.get(p) ?? []), i + 1])));
  return [...at].map(([p, n]) => `${name} ${n.join(', ')}번째 줄: ${p}`);
}

function commonProblems(rows) {
  const groupsOf = new Map();
  for (const r of rows) groupsOf.set(plain(r['관행'] ?? ''), (groupsOf.get(plain(r['관행'] ?? '')) ?? new Set()).add(plain(r['그룹'] ?? '')));
  return [...groupsOf].filter(([, g]) => g.size < 2).map(([p]) => `공통 관행: 그룹이 하나뿐임. 같은 관행이면 이름을 똑같이 쓰고, 아니면 "그룹 고유 관행" 으로 옮김: ${short(p)}`);
}

export const countVerdicts = (rows) => VERDICTS.map((v) => [v, rows.filter((r) => plain(r['판정'] ?? '') === v).length]);

function planProblems(rows, text) {
  if (!rows.length) return ['계획 적용 항목: 줄이 없음'];
  const out = rows.flatMap((r, i) => [
    plain(r['번호'] ?? '') !== `M-${i + 1}` && `계획 적용 항목 ${i + 1}번째 줄: 번호가 M-${i + 1} 이 아님`,
    !VERDICTS.includes(plain(r['판정'] ?? '')) && `계획 적용 항목 ${i + 1}번째 줄: 판정이 적용, 조정, 제외 가운데 한 낱말이 아님: ${plain(r['판정'] ?? '')}`,
    (blank(r['관행']) || blank(Object.values(r).pop())) && `계획 적용 항목 ${i + 1}번째 줄: 빈 칸이 있음`,
  ].filter(Boolean));
  const real = countVerdicts(rows).map(([, n]) => n).join(' ');
  for (const m of text.matchAll(/적용\D{0,3}(\d+)[^\d\n|]{1,8}조정\D{0,3}(\d+)[^\d\n|]{1,8}제외\D{0,3}(\d+)/g)) {
    if (m.slice(1).join(' ') !== real) out.push(`판정 건수가 표와 다름: "${m[0]}"`);
  }
  return out;
}

function limitProblems(body, groups) {
  const out = [];
  if (!/^- *웹 검색: *(?:됨|(?:일부 )?못 함[ ,:(-]+[^\s,:(-])/m.test(body)) out.push('한계: "- 웹 검색: 됨", 또는 "일부 못 함" 이나 "못 함" 뒤에 도구가 낸 오류를 적은 줄이 없음');
  if (groups.length < 3 && !/^\s*- *그룹 \d+곳뿐\(.+\)/.test(body)) out.push('한계: 그룹이 3곳이 안 되는데 첫 줄에 "그룹 <n>곳뿐(열어 본 곳: ...)" 이 없음');
  return out;
}

// { problems, table: "관점별 자료" 표, missing: 그룹마다 자료 없는 관점, tables, groups }
export function review(text) {
  const doc = parse(text);
  const tables = Object.fromEntries(SECTIONS.map((s) => [s, tableOf(doc.sections.get(s) ?? '')]));
  const groups = tables['고른 그룹'].rows.map((r) => plain(r['그룹'] ?? ''));
  const names = Object.keys(EVIDENCE);
  const seen = new Set(names.flatMap((n) => tables[n].rows.flatMap((r) => viewsOf(n, r).map((v) => `${plain(r['그룹'] ?? '')}|${v}`))));
  const problems = [
    !doc.title && '첫 줄이 "# 전문가 작업 방식: <분야>" 가 아님',
    !doc.premise && '"- 적용 대상 전제:" 줄이 없음',
    ...doc.twice.map((s) => `절이 둘임(분야가 여럿이어도 표 하나로 합침): ${s}`),
    ...SECTIONS.filter((s) => !doc.sections.has(s)).map((s) => `절이 없음: ${s}`),
    ...SECTIONS.flatMap((s) => tables[s].bad.map((n) => `${s} ${n}번째 줄: 칸 수가 머리와 다름(구절 안의 | 는 \\| 로 씀)`)),
    ...tables['고른 그룹'].rows.filter((r) => blank(r['선정 근거']) || !hasUrl(r['출처 URL'])).map((r) => `고른 그룹: 선정 근거나 출처 URL 이 없음: ${plain(r['그룹'] ?? '')}`),
    ...groups.filter((g) => !VIEWS.some((v) => seen.has(`${g}|${v}`))).map((g) => `고른 그룹인데 아래 표에 줄이 없음: ${g}`),
    ...names.flatMap((n) => tableProblems(n, tables[n].rows, groups)),
    ...commonProblems(tables['공통 관행'].rows),
    ...planProblems(tables['계획 적용 항목'].rows, text),
    ...limitProblems(doc.sections.get('한계') ?? '', groups),
  ].filter(Boolean);
  const missing = groups.map((g) => [g, VIEWS.filter((v) => !seen.has(`${g}|${v}`))]).filter(([, v]) => v.length);
  const table = [`| 그룹 | ${VIEWS.join(' | ')} |`, `|${'---|'.repeat(VIEWS.length + 1)}`, ...groups.map((g) => `| ${g} | ${VIEWS.map((v) => (seen.has(`${g}|${v}`) ? '있음' : '자료 없음')).join(' | ')} |`)];
  return { doc, tables, problems, table, missing };
}

// "관점별 자료" 절의 본문을 table 로 바꾼 글. 절이 없으면 "고른 그룹" 다음에 넣는다. 다른 글과 줄 끝은 그대로 둔다.
export function fill(text, table) {
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const body = `## 관점별 자료${nl}${table.join(nl)}${nl}${nl}`;
  const parts = text.split(/^(?=## )/m);
  const at = parts.findIndex((p) => /^## 관점별 자료\s/.test(p));
  if (at >= 0) parts[at] = body;
  else {
    const after = parts.findIndex((p) => /^## 고른 그룹\s/.test(p));
    if (after < 0) return text;
    parts.splice(after + 1, 0, body);
  }
  return parts.join('');
}

// ---------- 답 ----------

function answer(file, { doc, tables, missing }) {
  const groups = tables['고른 그룹'].rows.map((r) => `${plain(r['그룹'])} ${/https?:\/\/[^\s|)>]+/.exec(r['출처 URL'])[0]}`);
  const plan = tables['계획 적용 항목'];
  const [head, ...rows] = plan.lines;
  return [
    `전문가 작업 방식: ${doc.title}. 전체는 ${file}`,
    `- 적용 대상 전제: ${doc.premise}`,
    `- 고른 그룹: ${groups.join(', ')}`,
    `- 판정: ${countVerdicts(plan.rows).map(([v, n]) => `${v} ${n}`).join(', ')}`,
    ...(missing.length ? [`- 자료 없음: ${missing.map(([g, v]) => `${g}(${v.join(', ')})`).join(', ')}`] : []),
    '', '## 계획 적용 항목', head, `|${'---|'.repeat(cellsOf(head).length)}`, ...rows,
    '', '## 한계', doc.sections.get('한계').trim(),
  ].join('\n');
}

function check(file, full) {
  const text = fs.readFileSync(file, 'utf8');
  const result = review(text);
  const filled = fill(text, result.table);
  if (result.tables['고른 그룹'].rows.length && filled !== text) fs.writeFileSync(file, filled);
  if (result.problems.length) {
    console.log(`고칠 것 ${result.problems.length}개. 고친 뒤 다시 돌림\n${result.problems.map((p) => `- ${p}`).join('\n')}`);
    return 1;
  }
  console.log(full ? filled.replace(/^\uFEFF/, '').trim() : answer(file, result));
  return 0;
}

function main(argv) {
  const [command, ...rest] = argv;
  const files = rest.filter((a) => a !== '--full');
  try {
    if (command === 'new' && !rest.length) {
      console.log(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'banker-lfm-')), 'lfm.md'));
      return 0;
    }
    if (command === 'check' && files.length === 1 && !files[0].startsWith('--')) return check(files[0], rest.includes('--full'));
    console.error(USAGE);
  } catch (e) {
    console.error(`lfm-report: ${e.message}`);
  }
  return 2;
}

const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) process.exitCode = main(process.argv.slice(2));
