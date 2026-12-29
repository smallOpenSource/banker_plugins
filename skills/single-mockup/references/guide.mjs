// guide.mjs - 받는 팀 안내의 초안. 틀(handoff-template.md)의 가로줄 아래를 빌드, 검사, 비교 보고와 단일 파일의 값으로 채움
// 사실에 따라 달라지는 문장은 여기서만 고름. 작성자가 정할 { } 칸은 남김. handoff.mjs 가 씀. CLI 없음
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cssMask, isObject, mapCssTokens, readLedger } from './common.mjs';

const TEMPLATE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'handoff-template.md');
const BIG = 5 * 1024 * 1024; // 이보다 큰 파일은 메모장 같은 편집기가 느림
const WRITES = /^(POST|PUT|PATCH|DELETE)$/i;

const list = (v) => (Array.isArray(v) ? v : []);
const two = (n) => String(n).padStart(2, '0');
const cell = (text) => String(text).replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim();
const unescapeText = (s) => s.replace(/\uE000\uE002/g, '<').replace(/\uE000\uE001/g, '\uE000');
const plain = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const dayOf = (d) => d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate());
// 주소에 붙여 쓸 글. 한글은 그대로 두고 뜻이 있는 글자만 바꿈
const inAddress = (p) => p.replace(/[%&+#?\s]/g, encodeURIComponent);

// ---------- 단일 파일에서 읽는 것 ----------

export function readSingle(html) {
  const text = html.toString('utf8');
  const head = text.slice(0, text.indexOf('<script data-role="mock-runtime">'));
  const config = /<script type="application\/json" id="mock-config">([\s\S]*?)<\/script>/.exec(text);
  let cfg = null;
  try { cfg = JSON.parse(unescapeText(config[1])); } catch (e) { cfg = null; }
  const titles = {};
  for (const m of text.matchAll(/<script type="text\/x-mock-page" data-path="([^"]*)">([\s\S]*?)<\/script>/g)) {
    const title = /<title[^>]*>([\s\S]*?)<\/title/i.exec(unescapeText(m[2]));
    if (title) titles[plain(m[1])] = cell(plain(title[1]));
  }
  return { cfg: isObject(cfg) ? cfg : {}, titles,
    css: [...head.matchAll(/<style data-src="([^"]*)">([\s\S]*?)<\/style>/g)].map((m) => ({ src: plain(m[1]), text: m[2] })),
    vars: [...new Set([...head.matchAll(/(--mock-asset-[^\s:;{}()]+)\s*:/g)].map((m) => m[1]))] };
}
// CSS 의 "선택자 { 속성: 값" 목록. 조건 블록(@media) 안의 규칙도 봄
const noComments = (css) => mapCssTokens(css, (m) => (m.startsWith('/*') ? ' ' : null));
function declarations(css) {
  const text = noComments(css), mask = cssMask(text), out = new Map();
  for (const m of mask.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    const names = text.slice(m.index, m.index + m[1].length).split(',').map(cell);
    const body = text.slice(m.index + m[1].length + 1, m.index + m[0].length - 1).split(';').map(cell).filter(Boolean);
    names.filter((n) => n && n[0] !== '@').forEach((n) => body.forEach((d) => out.set(n + '{' + d.replace(/\s*:\s*/, ':'), n)));
  }
  return out;
}
// 쓰는 페이지가 다른 두 블록에 똑같이 든 규칙. 한쪽만 고치면 페이지마다 모양이 달라지는 것은 이때뿐임
function sharedRule(css, pagesOf) {
  const all = css.map((b) => ({ src: b.src, pages: pagesOf(b.src).join('\n'), rules: declarations(b.text) }));
  for (const [i, a] of all.entries()) {
    for (const b of all.slice(i + 1).filter((x) => x.pages !== a.pages)) {
      const same = [...a.rules.keys()].find((k) => b.rules.has(k));
      if (same) return { a: a.src, b: b.src, name: a.rules.get(same) };
    }
  }
  return null;
}

const EDITS = [['색', /^([\w-]*color|fill|stroke):|^[\w-]+:.*(#[\da-f]{3}|rgb|hsl)/i], ['글꼴 크기', /^font-size:/], ['여백', /^(margin|padding|gap)/], ['모서리', /^border[\w-]*-radius:/], ['그림자', /shadow:/]];
// 디자인 블록에 실제로 있는 속성만 고칠 값의 예로 듦
function editWords(css) {
  const all = css.flatMap((b) => [...declarations(b.text).keys()].map((k) => k.slice(k.indexOf('{') + 1)));
  const has = EDITS.filter(([, re]) => all.some((d) => re.test(d))).map((x) => x[0]);
  return has.length ? '(' + has.join(', ') + ' 등)' : '';
}
// 속성 name 을 쓴 수(uses)와, 블록마다 그것을 정한 선택자
function placesOf(css, name) {
  const uses = css.flatMap((b) => noComments(b.text).match(new RegExp('(?<![\\w-])' + name + '\\s*:', 'g')) || []).length;
  return { name, uses, at: css.flatMap((b) => [...new Set([...declarations(b.text)].filter(([k]) => k.split('{').pop().startsWith(name + ':')).map((x) => x[1]))].map((rule) => ({ src: b.src, rule }))) };
}
// 글꼴의 종류나 크기를 고칠 규칙. 줄여 쓴 font 도 봄
function fontWords(css, what, prop) {
  const found = [prop, 'font'].map((name) => placesOf(css, name)).filter((x) => x.uses), at = found.flatMap((x) => x.at), shown = at.slice(0, 3);
  if (!found.length) return '글꼴 ' + what + '(`' + prop + '`)를 정한 규칙은 디자인 블록에 없습니다. 바꾸려면 모양을 바꿀 글을 꾸미는 규칙에 `' + prop + '`를 새로 적으십시오';
  const head = '글꼴 ' + what + '(' + found.map((x) => '`' + x.name + '`').join(', ') + ')는 ';
  // 규칙 안에 규칙을 넣은 CSS 는 선택자를 다 읽지 못함
  if (!at.length) return head + '디자인 블록 안에서 그 속성을 찾아 고칩니다';
  const rules = [...new Set(shown.map((x) => x.src))].map((src) => '`' + src + '` 블록의 ' + shown.filter((x) => x.src === src).map((x) => '`' + x.rule + '`').join(', '));
  return head + rules.join(', ') + (at.length > 3 || found.some((x) => x.uses > x.at.length) ? ' 등의' : '') + ' 규칙에서 고칩니다';
}

// ---------- 칸의 값 ----------

function contents(b, routes) {
  const files = (b.vfs && b.vfs.byType) || {}, assets = b.assetBlock || {};
  const has = [['페이지 ' + list(b.pages).length + '개', true], ['화면 코드', files.js > 0 || list(b.pages).some((p) => p.scripts > 0)], ['그림', files.img > 0 || assets.vars > 0],
    ['글꼴', files.font > 0 || assets.fontFaces > 0], ['화면 데이터', routes > 0]].filter((x) => x[1]).map((x) => x[0]);
  return has.join(', ') + (/(그림|글꼴)$/.test(has[has.length - 1]) ? '이' : '가') + ' 들어 있습니다';
}
function folderSlots(paths) {
  const depth = Math.max(0, ...paths.map((p) => p.split('/').length - 1));
  if (!depth) return { '둘 폴더': '아무 폴더', '옮길 때 조건': '' };
  const sample = 'C:' + ['목업', '화면', '자료'].concat(Array(depth).fill('안쪽')).slice(0, depth).map((n) => '\\' + n).join('');
  return { '둘 폴더': '드라이브 맨 위에서 ' + depth + '단계 이상 안쪽 폴더(예: `' + sample + '`)', '옮길 때 조건': '. 옮길 폴더도 ' + depth + '단계 이상 안쪽이어야 합니다' };
}
function clockWords(iso) {
  const at = iso ? new Date(iso) : null;
  if (!at || Number.isNaN(at.getTime())) return 'PC의 날짜와 시각을 따릅니다';
  return dayOf(at) + ' ' + two(at.getHours()) + ':' + two(at.getMinutes()) + '부터 흐릅니다';
}
function openWords(ms) {
  if (typeof ms !== 'number') return null;
  return '확인한 PC에서는 첫 화면이 ' + (ms < 1000 ? '1초 안에' : '약 ' + Math.round(ms / 1000) + '초 만에') + ' 열렸습니다. PC에 따라 다를 수 있습니다';
}
function hashScreen(report) {
  const hit = list(report && report.browser && report.browser.detail).find((d) => /^#\/./.test(d.hash || ''));
  return hit ? inAddress(hit.page) + hit.hash : null;
}
function pageRows(paths, entry, titles) {
  const first = [entry].concat(paths.filter((p) => p !== entry));
  return first.map((p) => '| `' + p + '`' + (titles[p] ? '(' + titles[p] + ')' : '') + ' | '
    + (p === entry ? '파일을 바로 엽니다' : '화면의 링크를 누르거나, 주소 끝에 `?__mp=' + inAddress(p) + '`을 붙입니다') + ' |');
}
function linkWords({ externalDropped, externalLinksKept } = {}) {
  if (externalLinksKept > 0) return '인터넷이 될 때만 열립니다';
  return externalDropped > 0 ? '지워서 열리지 않습니다' : null;
}
function namesOf(vars) { return vars.slice(0, 20).map((v) => '`' + v + '`').join(', ') + (vars.length > 20 ? ' 외 ' + (vars.length - 20) + '개' : ''); }
function dataSlots(f) {
  const asked = f.nearest.length ? '확인할 때 조건과 다른 데이터가 보인 조회: {근사 목록}' : f.seen && !f.allowed.length ? '확인할 때 연 화면의 조회는 모두 받아 둔 데이터로 채워졌습니다' : '';
  return {
    // 같은 경로의 녹화가 하나라도 있으면 실행 때 가장 가까운 것으로 답함(mock-runtime.js 의 pickNearest)
    '없는 조회의 답': f.asks ? '고른 조건(날짜, 상태 등)으로 받아 둔 데이터가 없으면, 같은 조회를 다른 조건으로 받아 둔 데이터가 대신 보입니다. 그런 데이터도 없으면 오류나 빈칸으로 보입니다'
      : '오류나 빈칸으로 보이거나, 조건과 다른 데이터가 보일 수 있습니다',
    '근사 답': f.routes ? asked : null,
    '실패로 보이는 조회': f.allowed.length ? '받아 둔 데이터가 없어 화면에 오류나 빈칸으로 보입니다: {실패로 보이는 화면}' : f.routes && f.seen ? '확인할 때 연 화면에는 없었습니다' : null,
    '저장 동작': f.routes && !f.writes ? '받아 둔 저장, 삭제 요청이 없습니다. 그런 동작을 하면 오류로 보일 수 있습니다' : '{쓰기 요청의 답}'
  };
}

// 보고와 단일 파일에서 뽑은 사실
function factsOf(w) {
  const single = readSingle(w.html), cfg = single.cfg, b = w.build, browser = [w.compare, w.check].map((r) => r && r.browser).find((x) => x && x.ran) || {};
  const routes = list(cfg.mock && cfg.mock.routes), paths = list(b.pages).map((p) => p.path);
  const source = readLedger(w.ledger).rows.filter((r) => /^A3/.test(r.item)).pop();
  const pagesOf = (src) => list(b.pages).filter((p) => list(p.css).includes(src)).map((p) => p.path);
  return { single, cfg, b, browser, seen: Boolean(browser.ran), paths, pagesOf, routes: routes.length, asks: routes.some((r) => r.query), writes: routes.filter((r) => WRITES.test(r.method)).length,
    nearest: list(browser.lists && browser.lists.nearest), allowed: list(browser.allowed).filter((a) => a.kind === 'api'),
    blocks: list(b.designBlocks).map((d) => d.src), vars: single.vars, keys: Object.keys((cfg.storage && cfg.storage.local) || {}),
    own: !routes.length && /가짜 API/.test((source && source.evidence) || ''), shared: sharedRule(single.css, pagesOf), hash: hashScreen(w.compare) || hashScreen(w.check) };
}
function slotsOf(w, f) {
  const s = f.shared;
  return Object.assign({
    '파일 이름': w.name, '크기': w.html.length.toLocaleString('en-US') + '바이트', '든 것': contents(f.b, f.routes),
    '안내의 내용': f.blocks.length ? '여는 법과 고치는 법' : '여는 법', '화면 시계': clockWords(f.cfg.clock), '여는 시간': openWords(f.browser.firstLoadMs),
    '페이지 표': pageRows(f.paths, f.cfg.entry || f.paths[0], f.single.titles), '다른 페이지': inAddress(f.paths.find((p) => p !== (f.cfg.entry || f.paths[0])) || ''), '해시 화면 주소': f.hash, '편집기': w.html.length > BIG ? '큰 파일을 여는 텍스트 편집기' : '텍스트 편집기',
    '블록 수': f.blocks.length + '개', '첫 블록': f.blocks[0], '블록 표': f.blocks.map((src) => '| `' + src + '` | ' + (f.pagesOf(src).map((p) => '`' + p + '`').join(', ') || '없음') + ' | {`' + src + '`가 꾸미는 것} |'),
    '빈 자료 블록': f.b.assetBlock && f.b.assetBlock.bytes ? '' : '이 파일에서는 비어 있습니다. ',
    '고칠 값': editWords(f.single.css), '글꼴 종류 자리': fontWords(f.single.css, '종류', 'font-family'), '글꼴 크기 자리': fontWords(f.single.css, '크기', 'font-size'),
    '같은 규칙': s && '같은 규칙이 `' + s.a + '`와 `' + s.b + '`에 모두 있습니다(예: `' + s.name + '`). 그런 규칙은 둘 다 고치십시오. 한쪽만 고치면 페이지마다 모양이 달라집니다',
    '그림 변수 목록': f.vars.length ? namesOf(f.vars) : null, '바깥 링크': linkWords(f.b.rewrites), '브라우저 저장소 키': f.keys.length ? f.keys.join('`, `') : null
  }, folderSlots(f.paths), dataSlots(f));
}
function conditions(f) {
  return { '응답 표': f.routes > 0, '앱의 가짜 API': f.own, '한 페이지': f.paths.length < 2, '여러 페이지': f.paths.length > 1, '글꼴 정의': Boolean(f.b.assetBlock && f.b.assetBlock.fontFaces),
    '그림 변수': f.vars.length > 0, '디자인 블록': f.blocks.length > 0, '저장소 값': Boolean(f.cfg.storage), '저장소 키': f.keys.length > 0 };
}

// ---------- 초안 ----------

const NO_BLOCKS = '이 파일에는 고칠 디자인 블록이 없습니다';
// 틀의 줄 [{at, text}]. at 은 틀에서의 자리. 값이 달라져도 같은 줄끼리 견줌
function templateLines(blocks) {
  const all = fs.readFileSync(TEMPLATE, 'utf8').replace(/\r\n/g, '\n').split('\n');
  const from = all.indexOf('---') + 1;
  const lines = all.map((text, at) => ({ at, text })).slice(from + (all[from] === '' ? 1 : 0));
  if (blocks) return lines;
  let part = '';
  return lines.flatMap((l) => {
    if (/^### /.test(l.text)) { part = l.text.slice(4, 6); return part === '4.' || part === '5.' ? [l, { at: -1, text: '' }, { at: -2, text: '- ' + NO_BLOCKS }, { at: -1, text: '' }] : [l]; }
    return part === '4.' || part === '5.' ? [] : [l];
  });
}
function fillLine(line, slots, when) {
  const cond = /\{\?([^{}]+)\}$/.exec(line.text);
  if (cond && !(cond[1] in when)) throw new Error('안내 틀에 모르는 조건: ' + cond[1]);
  if (cond && !when[cond[1]]) return [];
  const text = cond ? line.text.slice(0, cond.index) : line.text;
  const names = [...text.matchAll(/\{([^{}]+)\}/g)].map((m) => m[1]).filter((n) => n in slots);
  if (names.some((n) => slots[n] === null || slots[n] === undefined)) return [];
  if (names.length === 1 && Array.isArray(slots[names[0]])) return slots[names[0]].map((t) => ({ at: line.at, text: t }));
  return [{ at: line.at, text: text.replace(/\{([^{}]+)\}/g, (m, n) => (n in slots ? slots[n] : m)).replace(/ +(\|?)$/, (m, bar) => (bar ? ' |' : '')) }];
}
/** { lines: [{at, text}], hints } hints 는 화면 이름으로 옮겨 적을 조회의 원문 */
export function draftGuide(w, date = dayOf(new Date())) {
  const f = factsOf(w), slots = Object.assign(slotsOf(w, f), { '날짜': date }), when = conditions(f);
  return { date, lines: templateLines(f.blocks.length > 0).flatMap((l) => fillLine(l, slots, when)),
    hints: [['근사 목록', f.nearest], ['실패로 보이는 화면', f.allowed]].filter((x) => x[1].length).map(([name, v]) => name + ': ' + JSON.stringify(v).slice(0, 600)) };
}
export const guideText = (draft) => draft.lines.map((l) => l.text).join('\n').replace(/\n*$/, '\n');
/** 초안에 있던 칸 가운데 안내에 그대로 남은 것 */
export function openSlots(draft, text) {
  return [...new Set(draft.lines.flatMap((l) => l.text.match(/\{[^{}]+\}/g) || []))].filter((s) => text.includes(s));
}
/** 앞서 낸 줄(kept) 가운데 지금 값과 달라졌는데 안내에 남은 것 [{old, now}] */
export function staleLines(draft, kept, text) {
  const now = new Set(draft.lines.map((l) => l.text)), shown = new Set(text.split(/\r?\n/));
  return kept.filter((k) => !now.has(k.text) && shown.has(k.text)).map((k) => ({ old: k.text, now: draft.lines.filter((l) => l.at === k.at).map((l) => l.text) }));
}
