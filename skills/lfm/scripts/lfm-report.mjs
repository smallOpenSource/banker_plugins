#!/usr/bin/env node
// lfm 의 결과 파일을 검사하고, "관점별 자료" 표를 아래 표들에서 계산해 채운 뒤, 보낼 답을 낸다. 의존성 없음, Node 16.7 이상.
//
//   node lfm-report.mjs new <방법>...              임시 폴더를 만들어 경로를 냄. 받은 글과 --out 없는 결과를 둠. 조사할 중심 방법의 이름을 적어 둠
//   node lfm-report.mjs check <결과 파일> [임시 폴더]  검사함. 통과하면 표를 채우고, "[보낼 글]" 과 "[보낼 글 끝]" 사이에 답을 냄(전제, 그룹, 계획 적용 항목, 한계)
//                                                임시 폴더를 주면 new 에 적은 방법이 모두 있는지도 봄. 새 폴더로 바꿔도 앞의 목록을 지킴
//                                                임시 폴더가 있으면 구절을 받은 원문과 대조하고, 앞뒤 문장을 보여 누가 무엇을 언제 하는지 적게 함(lfm-quotes.mjs)
//   ... --full                                   답으로 결과 전체를 냄(--out 이 없을 때)
//   node lfm-report.mjs fetch <임시 폴더> <주소>... [--find <말>]  쪽의 원문을 curl 로 임시 폴더에 받고, 찾은 말의 둘레를 보임
//   node lfm-report.mjs clean <임시 폴더> [결과 파일]  new 가 만든 폴더만 지우고, 작업 폴더에 새로 생긴 것을 알림
//
// 결과 파일에서 고치는 자리는 "관점별 자료" 절과, 대조하지 못한 구절이 있을 때 한계의 한 줄뿐이다. 작업 폴더의 파일은 지우지 않는다.
// 종료 코드: 0 됨, 1 고치거나 치울 것이 있음, 2 인자나 파일이 잘못됨.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchInto, noteUnmatched, reviewQuotes } from './lfm-quotes.mjs';

const VIEWS = ['작업 순서', '역할과 결정', '품질 기준', '검토와 검증', '도구와 형식', '실패와 대응'];
const VERDICTS = ['적용', '조정', '제외'];
// 근거 표마다 반드시 채울 칸. view 가 있으면 그 표의 줄은 모두 그 관점이다.
const EVIDENCE = {
  '공통 관행': { cells: ['관행', '관점', '그룹'] },
  '그룹 고유 관행': { cells: ['관행', '관점', '그룹'] },
  '품질 기준 후보': { cells: ['기준', '그룹'], view: '품질 기준' },
  '흔한 실패와 대응': { cells: ['실패', '대응', '그룹'], view: '실패와 대응' },
};
const METHODS = '분야의 중심 방법';
const SECTIONS = [METHODS, '고른 그룹', ...Object.keys(EVIDENCE), '계획 적용 항목', '한계'];
const USAGE = '쓰기: node lfm-report.mjs new <중심 방법>... | check <결과 파일> [임시 폴더] [--full] | fetch <임시 폴더> <주소>... [--find <말>] | clean <임시 폴더> [결과 파일]';
const PREFIX = 'banker-lfm-';
const NOT_FOUND = /^자료 못 찾음\s*\(\s*[^\s)]/;
const NO_SOURCE = /^자료 못 찾음/;
const REASON = /까닭\s*[:：]\s*(.+)$/;
const START = '.start.json'; // new 가 { cwd, names, methods } 를 적고 check 가 file 을 더한다. clean 은 이것이 있는 폴더만 지운다
const KEEP_MS = 24 * 60 * 60 * 1000; // 이보다 오래된 폴더는 끝내지 못한 옛 조사로 본다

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

// 표 안에 남은 깨진 행: "|" 로 시작하지 않으면서, "|" 로 끝나거나 표의 두 줄 사이에 낀 줄
function strayLines(body) {
  const lines = body.split('\n').map((l) => l.trim());
  const last = lines.reduce((n, l, i) => (l.startsWith('|') ? i : n), -1);
  const first = lines.findIndex((l) => l.startsWith('|'));
  return lines.filter((l, i) => l && !l.startsWith('|') && (/(?<!\\)\|$/.test(l) || (i > first && i < last)));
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

const letters = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

// 칸에 적은 검색 주소들의 검색어
function searched(cell) {
  return (cell.match(/https?:\/\/[^\s|)>]+/g) ?? []).flatMap((u) => {
    const asked = new URLSearchParams(u.split('?')[1] ?? '');
    return ['q', 'query', 'search_query'].map((k) => asked.get(k)).filter(Boolean);
  });
}

// "찾지 못함(검색어: <글>; 연 주소: <검색 주소>)" 에서 적은 글과 주소의 검색어가 다르면 그 까닭
function searchProblem(said) {
  const words = said.slice(Math.max(said.indexOf('검색어'), 0)).split(/https?:\/\//)[0];
  const other = letters(words.replace(/검색어|연 주소/g, '')) && searched(said).find((q) => !letters(words).includes(letters(q)));
  return other ? `적은 검색어가 연 검색 주소의 검색어("${short(other)}")와 다름. 실제로 찾은 검색어만 적고, 그 관행의 반대 근거를 찾지 않았으면 "찾지 않음(<까닭>)"` : '';
}

function counterProblem(cell) {
  const text = plain(cell ?? '');
  const said = /^(찾지 못함|찾지 않음)\s*(?:\((.*)\))?/.exec(text);
  if (said) {
    if (said[2]?.trim()) return said[1] === '찾지 못함' ? searchProblem(said[2]) : '';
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

// 공통 관행이 0건이면, 둘 이상의 그룹이 줄을 둔 관점마다 견주었다는 말이 있어야 한다. 겹치지 않는 것은 틀린 것이 아니다
function overlapProblem(body, tables) {
  if (tables['공통 관행'].rows.length) return '';
  const rows = Object.keys(EVIDENCE).flatMap((n) => tables[n].rows.flatMap((r) => viewsOf(n, r).map((view) => ({ view, group: plain(r['그룹'] ?? ''), name: plain(r[EVIDENCE[n].cells[0]] ?? '') }))));
  const told = [...body.matchAll(/^- *겹치는 관행 없음 *: *(.+)$/gm)].map((m) => plain(m[1]));
  const left = VIEWS.flatMap((view) => {
    const here = rows.filter((r) => r.view === view), groups = [...new Set(here.map((r) => r.group))];
    if (groups.length < 2 || told.some((t) => t.includes(view) && VIEWS.reduce((s, v) => s.replace(v, ''), t).match(/[\p{L}\p{N}]/u))) return [];
    return [`  - ${view}: ${groups.map((g) => `${g} ${[...new Set(here.filter((r) => r.group === g).map((r) => `"${r.name}"`))].join(', ')}`).join(' / ')}`];
  });
  return left.length ? `공통 관행: 0건인데, 아래 관점은 그룹마다 관행이 있음. 낱말이나 도구가 달라도 같은 일을 하라는 것이면 같은 이름으로 그룹마다 한 줄씩 "공통 관행" 표에 옮김. 정말 다르면 억지로 묶지 말고 그 절에 "- 겹치는 관행 없음: <관점>, <무엇이 다른지>" 를 관점마다 적음\n${left.join('\n')}` : '';
}

// 검색 한 번을 여러 관행의 반대 근거로 쓴 것. 같은 관행의 여러 줄은 괜찮다
function reusedSearches(rows) {
  const usedBy = new Map();
  for (const r of rows) for (const q of searched(plain(r['반대 근거'] ?? ''))) usedBy.set(q, (usedBy.get(q) ?? new Set()).add(plain(r['관행'] ?? '')));
  return [...usedBy].filter(([, p]) => p.size > 1).map(([q, p]) => `공통 관행: 검색 한 번("${short(q)}")을 관행 ${p.size}개의 반대 근거로 씀. 그 검색으로 찾은 관행에만 두고, 나머지는 따로 찾거나 "찾지 않음(<까닭>)"`);
}

// 근거 표 넷의 첫 칸(관행, 기준, 실패)에 있는 이름
const knownNames = (tables) => [...new Set(Object.keys(EVIDENCE).flatMap((n) => tables[n].rows.map((r) => plain(r[EVIDENCE[n].cells[0]] ?? ''))).filter(Boolean))];

// 방법마다 아래 표의 이름이나 "자료 못 찾음(<본 곳>)". asked 는 조사 전에 new 에 적은 방법
function methodProblems(rows, known, asked) {
  const listed = rows.map((r) => plain(r['방법'] ?? ''));
  return [
    ...(rows.length ? [] : [`${METHODS}: 줄이 없음`]),
    ...asked.filter((m) => !listed.includes(plain(m))).map((m) => `${METHODS}: 조사 전에 적은 방법의 줄이 없음: ${m}. 목록을 바꾸지 않고, 못 찾았으면 "자료 못 찾음(<본 곳>)" 으로 둠`),
    ...rows.flatMap((r, i) => {
      const found = plain(r['찾은 관행'] ?? '');
      const done = listed[i] && (NOT_FOUND.test(found) || known.some((k) => found.includes(k)));
      return done ? [] : [`${METHODS} ${i + 1}번째 줄: "찾은 관행" 칸이 아래 표에 있는 이름도, "자료 못 찾음(<본 곳>)" 도 아님`];
    }),
  ];
}

// "(<그룹>, <그룹> 공통)" 이라고 적은 항목인데 그 그룹들이 함께 든 공통 관행이 없는 것
function sharedProblems(plan, common, groups) {
  const groupsOf = new Map();
  for (const r of common) groupsOf.set(plain(r['관행'] ?? ''), [...(groupsOf.get(plain(r['관행'] ?? '')) ?? []), plain(r['그룹'] ?? '')]);
  const has = (list, name) => list.some((g) => letters(g).includes(letters(name)));
  return plan.flatMap((r, i) => {
    const said = /\(([^()]*)공통[^()]*\)/.exec(plain(r['관행'] ?? ''));
    const names = (said?.[1] ?? '').split(/[,/·&+]|\s(?:와|과|및)\s|(?<=[^\s])[와과]\s/).filter((n) => letters(n) && has(groups, n));
    if (names.length < 2 || [...groupsOf.values()].some((list) => names.every((n) => has(list, n)))) return [];
    return [`계획 적용 항목 ${i + 1}번째 줄: "${said[0]}" 인데 "공통 관행" 표에 이 그룹들이 함께 든 관행이 없음. 구절이 있는 그룹만 적음`];
  });
}

// 근거 표에 없는 관행을 적용 항목으로 낸 줄과, 왜 바꿨는지 없는 "조정" 줄
function groundProblems(rows, known) {
  const at = (bad) => rows.flatMap((r, i) => (bad(r) ? [i + 1] : [])).join(', ');
  const said = (r) => plain(Object.values(r).pop() ?? '');
  const loose = at((r) => !blank(r['관행']) && (NO_SOURCE.test(said(r)) || !known.some((k) => plain(r['관행']).includes(k))));
  const bare = at((r) => plain(r['판정'] ?? '') === '조정' && blank((REASON.exec(said(r)) ?? [])[1]));
  return [
    loose && `계획 적용 항목 ${loose}번째 줄: 근거 표에 없는 관행. "관행" 칸에 근거 표의 이름을 글자까지 같게 적음. 자료를 못 찾은 것이면 이 줄을 빼고 한계의 "모델 지식(미확인)" 으로 옮김. 근거 표의 이름: ${known.map((k) => `"${k}"`).join(', ')}`,
    bare && `계획 적용 항목 ${bare}번째 줄: "조정" 인데 왜 바꿨는지 없음. 옆 칸 끝에 "까닭: <이 작업의 규모나 제약>" 을 더함`,
  ].filter(Boolean);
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
  if (!/^- *웹 검색: *(?:됨|(?:일부 )?못 함[ .,:(-]+[^\s.,:(-])/m.test(body)) out.push('한계: "- 웹 검색: 됨", 또는 "일부 못 함" 이나 "못 함" 뒤에 도구가 낸 오류를 적은 줄이 없음');
  if (groups.length < 3 && !/^\s*- *그룹 \d+곳뿐\(.+\)/.test(body)) out.push('한계: 그룹이 3곳이 안 되는데 첫 줄에 "그룹 <n>곳뿐(열어 본 곳: ...)" 이 없음');
  return out;
}

// 열어 보지도 않은 글을 "열지 못했다" 고 적은 결과가 있었다. 읽지 못했다는 말에는 연 주소와 받은 응답이 있어야 한다
function unreadProblems(body) {
  const said = body.split('\n').filter((l) => /(?:읽|열)지 ?못/.test(l) && !/^\s*- *(?:웹 검색|모델 지식|원문과 대조하지 못함|그룹 \d+곳뿐)/.test(l) && !/못한[^.]{0,20}없음/.test(l));
  const bare = said.filter((l) => !/https?:\/\/[^\s|)>(]+\s*\(\s*[^\s)]/.test(l) && !(hasUrl(l) && /\b[45]\d\d\b/.test(l.replace(/https?:\/\/\S+/g, ''))));
  return bare.map((l) => `한계: 읽거나 열지 못했다는 줄에 연 주소와 받은 응답이 없음. 이번에 열었으면 "- 읽지 못한 1차 자료: <연 주소> (<받은 응답>)", 열지 않았으면 "- 열지 않은 1차 자료: <이름이나 주소>" 로 적음: ${short(l.trim())}`);
}

// { problems, table: "관점별 자료" 표, missing: 그룹마다 자료 없는 관점, tables, groups }
export function review(text, asked = []) {
  const doc = parse(text);
  const tables = Object.fromEntries(SECTIONS.map((s) => [s, tableOf(doc.sections.get(s) ?? '')]));
  const groups = tables['고른 그룹'].rows.map((r) => plain(r['그룹'] ?? ''));
  const names = Object.keys(EVIDENCE);
  const known = knownNames(tables);
  const seen = new Set(names.flatMap((n) => tables[n].rows.flatMap((r) => viewsOf(n, r).map((v) => `${plain(r['그룹'] ?? '')}|${v}`))));
  const problems = [
    !doc.title && '첫 줄이 "# 전문가 작업 방식: <분야>" 가 아님',
    !doc.premise && '"- 적용 대상 전제:" 줄이 없음',
    ...doc.twice.map((s) => `절이 둘임(분야가 여럿이어도 표 하나로 합침): ${s}`),
    ...SECTIONS.filter((s) => !doc.sections.has(s)).map((s) => `절이 없음: ${s}`),
    ...SECTIONS.flatMap((s) => tables[s].bad.map((n) => `${s} ${n}번째 줄: 칸 수가 머리와 다름(구절 안의 | 는 \\| 로 씀)`)),
    ...SECTIONS.filter((s) => s !== '한계').flatMap((s) => strayLines(doc.sections.get(s) ?? '').map((l) => `${s}: 표 안에 "|" 로 시작하지 않는 줄이 있음. 깨진 행이면 온전한 행으로 고치거나 지움: ${short(l)}`)),
    ...tables['고른 그룹'].rows.filter((r) => blank(r['선정 근거']) || !hasUrl(r['출처 URL'])).map((r) => `고른 그룹: 선정 근거나 출처 URL 이 없음: ${plain(r['그룹'] ?? '')}`),
    ...groups.filter((g) => !VIEWS.some((v) => seen.has(`${g}|${v}`))).map((g) => `고른 그룹인데 아래 표에 줄이 없음: ${g}`),
    ...names.flatMap((n) => tableProblems(n, tables[n].rows, groups)),
    ...commonProblems(tables['공통 관행'].rows),
    overlapProblem(doc.sections.get('공통 관행') ?? '', tables),
    ...reusedSearches(tables['공통 관행'].rows),
    ...(doc.sections.has(METHODS) ? methodProblems(tables[METHODS].rows, known, asked) : []),
    ...sharedProblems(tables['계획 적용 항목'].rows, tables['공통 관행'].rows, groups),
    ...planProblems(tables['계획 적용 항목'].rows, text),
    ...groundProblems(tables['계획 적용 항목'].rows, known),
    ...limitProblems(doc.sections.get('한계') ?? '', groups),
    ...unreadProblems(doc.sections.get('한계') ?? ''),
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
  const unfound = tables[METHODS].rows.filter((r) => NOT_FOUND.test(plain(r['찾은 관행'])));
  const groups = tables['고른 그룹'].rows.map((r) => `${plain(r['그룹'])} ${/https?:\/\/[^\s|)>]+/.exec(r['출처 URL'])[0]}`);
  const plan = tables['계획 적용 항목'];
  const [head, ...rows] = plan.lines;
  return [
    `전문가 작업 방식: ${doc.title}. 전체는 ${file}`,
    `- 적용 대상 전제: ${doc.premise}`,
    `- 고른 그룹: ${groups.join(', ')}`,
    `- 판정: ${countVerdicts(plan.rows).map(([v, n]) => `${v} ${n}`).join(', ')}`,
    ...(missing.length ? [`- 자료 없음: ${missing.map(([g, v]) => `${g}(${v.join(', ')})`).join(', ')}`] : []),
    ...(unfound.length ? [`- 자료 못 찾은 방법: ${unfound.map((r) => `${plain(r['방법'])}${plain(r['찾은 관행']).replace(/^자료 못 찾음\s*/, '')}`).join(', ')}`] : []),
    '', '## 계획 적용 항목', head, `|${'---|'.repeat(cellsOf(head).length)}`, ...rows,
    '', '## 한계', doc.sections.get('한계').trim(),
  ].join('\n');
}

// 기계가 보지 못하는 것(구절이 그 관행을 말하는가)을 한 번 견주게, 관행과 구절을 나란히
function pairs(tables) {
  return Object.keys(EVIDENCE).flatMap((n) => tables[n].rows.map((r) => `- ${plain(r[EVIDENCE[n].cells[0]])} <- ${plain(r['그룹'])}: ${r['원문 구절']}`));
}

const readStart = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, START), 'utf8')); } catch { return null; } };

// 다른 new 폴더에 적힌, 같은 결과 파일의 방법들. 고칠 것이 나온 뒤 new 를 다시 불러 목록을 결과에 맞춘 세션이 있었다
function earlierMethods(file, dir) {
  return fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith(PREFIX)).map((n) => path.join(os.tmpdir(), n)).flatMap((d) => {
    const start = real(d) === real(dir) ? null : readStart(d);
    return start?.file === file && Date.now() - start.at < KEEP_MS ? start.methods ?? [] : [];
  });
}

// 이 결과 파일로 검사했다고 폴더에 적고, 앞의 목록까지 합친 방법을 냄
function askedMethods(file, dir) {
  const own = readStart(dir);
  if (own) fs.writeFileSync(path.join(dir, START), JSON.stringify({ ...own, file, at: own.at ?? Date.now() }));
  return [...new Set([...earlierMethods(file, dir), ...(own?.methods ?? [])])];
}

const evidenceRows = (tables) => Object.keys(EVIDENCE).flatMap((n) => tables[n].rows.map((r) => ({
  table: n, name: EVIDENCE[n].cells.slice(0, n === '흔한 실패와 대응' ? 2 : 1).map((c) => plain(r[c])).join(' / '), group: plain(r['그룹']), url: r['출처 URL'], quote: r['원문 구절'],
})));
const command = (name, dir) => `node "${path.resolve(process.argv[1])}" ${name} "${dir}"`;

// 할 일은 글 뒤, 출력의 맨 끝에 둔다. 앞에만 있을 때 글을 새로 써서 보낸 세션이 있었다
const SEND = '"[보낼 글]" 과 "[보낼 글 끝]" 사이를 글자 그대로 답으로 보냄. 사용자는 도구의 출력을 보지 못함. 빼거나 바꾸거나 요약하는 줄이 없고, 실행 과정 이야기를 붙이지 않음. 다른 스킬이 불렀으면 이 글로 턴을 끝내지 않고 그 스킬의 다음 단계를 이어 감';
const sendAfter = (file, dir) => `[지금 할 일] ${dir && readStart(dir) ? `${command('clean', dir)} "${file}" 을 실행한 뒤 ` : ''}${SEND}. 결과 파일을 더 고치면 이 글은 옛 글이므로 먼저 check 를 다시 돌림`;

function check(file, dir, full) {
  const text = fs.readFileSync(file, 'utf8');
  const result = review(text, askedMethods(real(file), dir ?? path.dirname(file)));
  if (result.problems.length) {
    console.log(`고칠 것 ${result.problems.length}개. 고친 뒤 다시 돌림\n${result.problems.map((p) => `- ${p}`).join('\n')}`);
    return 1;
  }
  const home = [dir ?? path.dirname(file)].find(readStart);
  const quotes = reviewQuotes(home, evidenceRows(result.tables), { fetch: command('fetch', home), again: `${command('check', file)}${dir ? ` "${dir}"` : ''}${full ? ' --full' : ''}` });
  if (quotes.todo) {
    console.log(quotes.todo);
    return 1;
  }
  const filled = noteUnmatched(fill(text, result.table), quotes.unmatched);
  if (filled !== text) fs.writeFileSync(file, filled);
  console.log([
    '구절만 읽어서 왼쪽 관행이 나오는지 한 번 견줌. 나오지 않는 줄은 빼고 check 를 다시 돌림. 사람 이름을 적었으면 그 글에 적힌 필자인지도 봄', ...pairs(result.tables), '',
    `"관점별 자료" 절은 이 스크립트가 채움. 파일이 바뀌었다는 알림이 떠도 사용자가 고친 것이 아님: ${file}`, '',
    '[보낼 글]', full ? filled.replace(/^\uFEFF/, '').trim() : answer(file, { ...result, doc: parse(filled) }), '[보낼 글 끝]', sendAfter(file, home),
  ].join('\n'));
  return 0;
}

function get(dir, ...args) {
  if (!readStart(dir)) throw new Error(`new 가 만든 폴더가 아님: ${dir}`);
  const got = fetchInto(dir, args, command('fetch', dir));
  if (!got) throw new Error(USAGE);
  console.log(got.text);
  return got.code;
}

// ---------- 임시 폴더 ----------

const shown = (dir) => fs.readdirSync(dir).filter((n) => !n.startsWith('.'));

function start(methods) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), PREFIX));
  fs.writeFileSync(path.join(dir, START), JSON.stringify({ cwd: process.cwd(), names: shown(process.cwd()), methods }));
  console.log(dir);
  return 0;
}

// 링크는 따라가지 않고 링크만 지운다. rmSync 는 Windows 의 Node 24.13.0 이 한글 경로에서 죽어 쓰지 않는다.
function removeTree(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) removeTree(p);
    else fs.unlinkSync(p);
  }
  fs.rmdirSync(dir);
}

function clean(dir, result) {
  if (!fs.existsSync(dir)) {
    console.log(`이미 없음: ${dir}`);
    return 0;
  }
  const mark = path.join(dir, START);
  if (!path.basename(path.resolve(dir)).startsWith(PREFIX) || fs.lstatSync(dir).isSymbolicLink() || !fs.existsSync(mark)) throw new Error(`new 가 만든 폴더가 아니라 지우지 않음: ${dir}`);
  const { cwd, names } = JSON.parse(fs.readFileSync(mark, 'utf8'));
  // 결과 파일은 알리지 않는다. 링크를 거친 경로로 받아도 알아보게 이름으로도 본다
  const own = result ? [path.relative(cwd, real(result)).split(path.sep)[0], path.basename(result)] : [];
  const added = fs.existsSync(cwd) ? shown(cwd).filter((n) => !names.includes(n) && !own.includes(n)) : [];
  let left = '';
  try { removeTree(dir); } catch (e) { left = `임시 폴더를 지우지 못함. 답 끝에 이 경로를 적음: ${dir} (${e.message})`; }
  if (added.length) console.log(`작업 폴더에 새로 생긴 것 ${added.length}개. 이번 조사에서 받거나 만든 파일만 지우고, 아니면 그대로 둠(${cwd})\n${added.map((n) => `- ${n}`).join('\n')}`);
  console.log(left || `임시 폴더를 지움: ${dir}`);
  if (result) console.log(`[지금 할 일] check 가 낸 ${SEND}`);
  return left || added.length ? 1 : 0;
}

function main(argv) {
  const [name, ...rest] = argv;
  const args = rest.filter((a) => a !== '--full');
  const flags = args.some((a) => a.startsWith('--'));
  try {
    if (name === 'new' && args.some((a) => a.trim()) && !flags) return start(args.filter((a) => a.trim()));
    if (name === 'check' && [1, 2].includes(args.length) && !flags) return check(...args.concat(undefined).slice(0, 2), rest.includes('--full'));
    if (name === 'fetch' && rest.length > 1) return get(...rest);
    if (name === 'clean' && [1, 2].includes(rest.length) && !flags) return clean(...rest);
    console.error(USAGE);
  } catch (e) {
    console.error(`lfm-report: ${e.message}`);
  }
  return 2;
}

const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) process.exitCode = main(process.argv.slice(2));
