#!/usr/bin/env node
// deep-research 의 주장 자료(JSON)를 검사하고, 폐기와 확신의 상한을 표에서 계산해 완성된 보고서를 낸다. 의존성 없음, Node 16.7 이상.
//
//   node research-report.mjs new             주장 자료를 쓸 경로를 냄(임시 폴더의 research.json)
//   node research-report.mjs check <파일>     검사함. 통과하면 "[보낼 글]" 줄 아래에 보고서를 내고, 옆의 report.md 에도 씀
//
// 종료 코드: 0 보고서를 냄, 1 고칠 것이 있어 내지 않음, 2 인자가 잘못되거나 파일을 읽거나 쓰지 못함.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const USAGE = '쓰기: node research-report.mjs new | check <주장 자료 파일>';
const LEVELS = ['낮음', '보통', '높음'];
const METHOD = /^(?:독립 검증자 3명|독립 검증 아님|워크플로 \S)/;
const SEARCH = /^(?:됨|(?:일부 )?못 함[ .,:(-]+[^\s.,:(-])/;
const ENGINE = /^(?:(?:www|m|html|lite|search|[a-z]{2})\.)?(?:google\.[a-z.]+|bing\.com|duckduckgo\.com|yahoo\.com|naver\.com|daum\.net|yandex\.[a-z.]+|baidu\.com|ecosia\.org|startpage\.com|brave\.com|kagi\.com)$/;
const UNREAD = /검색 (?:결과|요약)(?:에만|에서만|만)|원문[^.]{0,8}(?:미확인|확인하지 못|열지 못|못 열)/;

// ---------- 값 ----------

const text = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const list = (v) => (Array.isArray(v) ? v : []);
const short = (s) => (s.length > 60 ? `${s.slice(0, 60)}...` : s);
const bare = (url) => url.replace(/#.*$/, '').replace(/\/$/, '');
const urlsIn = (s) => (s.match(/https?:\/\/[^\s|)>\]"'`,]+/g) ?? []).map((u) => u.replace(/[.;:]+$/, ''));

function parsed(url) {
  try { return /^https?:\/\/\S+$/.test(url) ? new URL(url) : null; } catch { return null; }
}

// 검색 엔진의 첫 화면이나 결과 쪽, 또는 사이트 안의 검색 결과 쪽
function isSearchPage(u) {
  if (['q', 'query', 'search_query'].some((k) => u.searchParams.get(k))) return true;
  return ENGINE.test(u.hostname) && /^\/(?:(?:search|html|web)\/?)?$/.test(u.pathname);
}

// 표: "유지: <까닭>", "반증: <까닭>"
function votesOf(claim) {
  const votes = list(claim.votes).map((v) => /^(유지|반증)(?:\s*[:|]\s*(.*))?$/.exec(text(v)));
  return {
    bad: votes.filter((v) => !v).length,
    keep: votes.filter((v) => v?.[1] === '유지').length,
    refute: votes.filter((v) => v?.[1] === '반증').length,
    why: votes.filter((v) => v?.[1] === '반증').map((v) => text(v[2])).filter(Boolean),
  };
}

const isDropped = (claim) => votesOf(claim).refute >= 2;
const wasRead = (page) => page?.read === true;

// 같은 쪽을 여러 번 열었으면(잘려서 다시 엶) 읽은 줄이 먼저
function pageOf(data, url) {
  const same = list(data.pages).filter((p) => bare(text(p?.url)) === bare(url));
  return same.find(wasRead) ?? same[0];
}

// 자료로 줄 수 있는 가장 높은 확신과 그 까닭
function limitOf(data, claim) {
  const { keep, refute } = votesOf(claim);
  const pages = [...new Set(list(claim.sources).map((s) => pageOf(data, text(s?.url))).filter(wasRead))];
  if (keep + refute < 3) return ['낮음', '표가 3개가 안 됨'];
  if (!pages.some((p) => p.primary === true)) return ['낮음', '1차 자료(pages 의 primary)가 없음'];
  if (/^독립 검증 아님/.test(text(data.method))) return ['보통', '독립 검증 아님'];
  if (refute) return ['보통', '반증 표가 있음'];
  return pages.length < 2 ? ['보통', '출처가 하나'] : ['높음', ''];
}

// ---------- 검사 ----------

const MOVE = '연 쪽에서 읽은 대목이 없으면 이 주장을 "unverified" 로 옮김';

function sourceProblems(data, source, dropped) {
  const url = text(source?.url);
  const u = parsed(url);
  if (!u) return [`출처가 주소 하나가 아님: ${short(url) || '(비었음)'}. ${MOVE}`];
  if (isSearchPage(u)) return [`검색 결과 쪽은 출처가 아님: ${short(url)}. ${MOVE}`];
  const page = pageOf(data, url);
  if (!page) return [`"pages" 에 없는 출처: ${short(url)}. 이번에 연 쪽이면 pages 에 적음. ${MOVE}`];
  if (!wasRead(page)) return [`읽지 못했다고 적은 쪽을 출처로 씀: ${short(url)}. ${MOVE}`];
  const quote = text(source.quote);
  if (dropped) return [];
  if (!quote) return [`근거 대목("quote")이 없음: ${short(url)}. ${MOVE}`];
  return UNREAD.test(quote) ? [`근거가 읽은 대목이 아님: "${short(quote)}". ${MOVE}`] : [];
}

function voteProblems(claim) {
  const { bad, keep, refute } = votesOf(claim);
  if (bad) return ['"votes" 의 표가 "유지: <까닭>" 이나 "반증: <까닭>" 꼴이 아님'];
  if (!keep && !refute) return ['받은 표가 없음. 4단계의 검증을 하고 실제로 받은 표만 적음. 검증하지 못했으면 "unverified" 로 옮김'];
  return keep + refute > 3 ? ['표가 3개를 넘음'] : [];
}

function claimProblems(data, claim, i) {
  const at = `claims ${i + 1}번째(${text(claim?.id) || '번호 없음'})`;
  const dropped = isDropped(claim);
  const out = [];
  if (!/^C-\d+$/.test(text(claim.id))) out.push('번호가 C-<숫자> 꼴이 아님');
  else if (data.claims.findIndex((c) => text(c.id) === text(claim.id)) !== i) out.push('번호가 겹침');
  if (!text(claim.claim)) out.push('"claim" 이 비었음');
  out.push(...voteProblems(claim));
  if (!dropped && !list(claim.sources).length) out.push(`출처가 없음. ${MOVE}`);
  out.push(...list(claim.sources).flatMap((s) => sourceProblems(data, s, dropped)));
  if (!dropped && !out.length) out.push(...levelProblems(data, claim));
  return out.map((p) => `${at}: ${p}`);
}

function levelProblems(data, claim) {
  const given = LEVELS.indexOf(text(claim.confidence));
  const [most, why] = limitOf(data, claim);
  if (given < 0) return ['"confidence" 가 높음, 보통, 낮음 가운데 하나가 아님'];
  return given > LEVELS.indexOf(most) ? [`확신은 "${most}" 까지임(${why})`] : [];
}

function pageProblems(page, i) {
  const at = `pages ${i + 1}번째`;
  if (!parsed(text(page?.url))) return [`${at}: "url" 이 주소가 아님`];
  if (page.read !== true && /^(?:|true|ok|읽음.*)$/i.test(text(page.read))) return [`${at}: "read" 는 읽었으면 true, 아니면 까닭(예: "404", "잘려서 그 대목이 없음")`];
  return wasRead(page) && !text(page.title) ? [`${at}: "title" 이 비었음`] : [];
}

function summaryProblems(data, kept) {
  if (!kept.length) return [];
  const ids = kept.map((c) => text(c.id));
  if (!list(data.summary).length) return ['"summary" 가 비었음'];
  return list(data.summary).flatMap((s, i) => {
    const refs = list(s?.claims);
    if (text(s?.text) && refs.length && refs.every((r) => ids.includes(r))) return [];
    return [`summary ${i + 1}번째: 뒷받침하는 살아남은 주장의 번호("claims")가 없거나 살아남지 않은 번호임. 뒷받침이 없으면 줄을 빼고 "unverified" 에 적음`];
  });
}

// 보고서에 그대로 나가는 글에, 연 쪽 목록에 없는 주소가 있으면 알린다
function strayProblems(data) {
  const said = [...list(data.unverified).flatMap((u) => [u?.text, u?.why]), ...list(data.missed), ...list(data.conflicts), ...list(data.assumptions), data.search, mastersOf(data)];
  const stray = said.flatMap((s) => (typeof s === 'string' ? urlsIn(s) : [])).filter((u) => !pageOf(data, u));
  return [...new Set(stray)].map((u) => `"pages" 에 없는 주소가 글에 있음: ${short(u)}. 연 쪽이면 pages 에 적고, 검색 결과에서만 봤으면 주소를 뺌`);
}

const objects = (v) => list(v).every((x) => x && typeof x === 'object' && !Array.isArray(x));

export function review(data) {
  const lists = ['summary', 'claims', 'pages', 'unverified'].filter((k) => !objects(data[k])).map((k) => `"${k}" 의 줄이 { } 꼴이 아님`);
  if (lists.length) return lists;
  const claims = list(data.claims);
  return [
    ...(text(data.question) ? [] : ['"question" 이 비었음']),
    ...(list(data.pages).some(wasRead) ? [] : ['"pages" 에 읽은 쪽이 없음. 본문을 읽은 쪽이 하나도 없으면 보고서가 아니라 "웹 조사 불가" 로 끝냄']),
    ...(claims.length || list(data.unverified).length ? [] : ['"claims" 와 "unverified" 가 모두 비었음']),
    ...list(data.pages).flatMap(pageProblems),
    ...claims.flatMap((c, i) => claimProblems(data, c, i)),
    ...summaryProblems(data, claims.filter((c) => !isDropped(c))),
    ...list(data.unverified).flatMap((u, i) => (text(u.text) && text(u.why) ? [] : [`unverified ${i + 1}번째: "text" 나 "why" 가 비었음`])),
    ...(METHOD.test(text(data.method)) ? [] : ['"method" 가 "독립 검증자 3명", "독립 검증 아님, <누가 어떻게 봤는지>", "워크플로 <이름>" 가운데 하나로 시작하지 않음']),
    ...(SEARCH.test(text(data.search)) ? [] : ['"search" 가 "됨" 이 아니고, "일부 못 함" 이나 "못 함" 뒤에 도구가 낸 결과도 없음']),
    ...strayProblems(data),
  ];
}

// ---------- 보고서 ----------

const cell = (v) => text(v).replace(/\|/g, '\\|');
const mastersOf = (data) => (Array.isArray(data.masters) ? data.masters.join('\n') : typeof data.masters === 'string' ? data.masters : '').trim();
const urls = (claim) => [...new Set(list(claim.sources).map((s) => text(s.url)))].join(', ');
const score = (claim) => { const v = votesOf(claim); return `${v.keep}:${v.refute}`; };
const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${'---|'.repeat(head.length)}`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)];
const orNone = (items, why) => (items.length ? items.join('. ') : why);

function summaryLines(data, kept) {
  if (!kept.length) return ['- 살아남은 주장이 없어 질문에 답하지 못함 (확신: 없음)'];
  const levelOf = (id) => LEVELS.indexOf(text(kept.find((c) => text(c.id) === id).confidence));
  return data.summary.map((s) => `- ${text(s.text)} (확신: ${LEVELS[Math.min(...s.claims.map(levelOf))]}, ${s.claims.join(', ')})`);
}

export function render(data) {
  const kept = data.claims.filter((c) => !isDropped(c)).sort((a, b) => LEVELS.indexOf(text(b.confidence)) - LEVELS.indexOf(text(a.confidence)));
  const dropped = data.claims.filter(isDropped);
  const used = new Set(data.claims.flatMap((c) => list(c.sources).map((s) => pageOf(data, text(s.url)))));
  const failed = data.pages.filter((p) => !wasRead(pageOf(data, text(p.url)))).map((p) => `${text(p.title) ? `${text(p.title)} ` : ''}${text(p.url)} (${text(p.read)})`);
  const masters = mastersOf(data);
  const texts = (v) => list(v).map(text).filter(Boolean);
  return [
    `# ${text(data.question)}`,
    '', '## 요약', ...summaryLines(data, kept),
    '', '## 살아남은 주장',
    ...(kept.length ? table(['번호', '주장', '확신', '유지:반증', '근거', '출처 URL'], kept.map((c) => [c.id, c.claim, c.confidence, score(c), c.sources.map((s) => text(s.quote)).join(' / '), urls(c)])) : ['없음. 읽은 대목이 있고 검증에서 유지된 주장이 없음']),
    '', '## 폐기된 주장',
    ...(dropped.length ? table(['번호', '주장', '유지:반증', '반증한 까닭', '출처 URL'], dropped.map((c) => [c.id, c.claim, score(c), votesOf(c).why.join(' / ') || '까닭을 받지 못함', urls(c) || '없음'])) : ['없음. 반증 표를 2개 이상 받은 주장이 없음']),
    '', '## 확인하지 못한 것',
    ...(data.unverified.length ? data.unverified.map((u) => `- ${text(u.text)}: ${text(u.why)}`) : ['없음. 근거를 읽지 못한 주장을 따로 남기지 않음']),
    ...(masters ? ['', '## 전문가 작업 방식', masters] : []),
    '', '## 출처 목록', ...(used.size ? [...used].map((p) => `- ${text(p.title)}: ${text(p.url)}`) : ['없음. 주장에 쓴 쪽이 없음']),
    '', '## 한계',
    `- 검증 방법: ${text(data.method)}`,
    `- 웹 검색: ${text(data.search)}`,
    `- 조사 못 한 각도와 열지 못한 자료: ${orNone([...texts(data.missed), ...failed], '없음. 적은 각도와 연 쪽을 모두 읽음')}`,
    `- 미해결 불확실성: ${orNone(texts(data.conflicts), '없음. 엇갈리는 증거를 적지 않음')}`,
    ...texts(data.assumptions).map((a) => `- 가정: ${a}`),
  ].join('\n');
}

// ---------- 명령 ----------

function start() {
  console.log(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'banker-research-')), 'research.json'));
  return 0;
}

function read(file) {
  const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  let data;
  try { data = JSON.parse(raw); } catch (e) { throw new Error(`JSON 이 아님(글 안의 " 는 \\", \\ 는 \\\\ 로 씀): ${e.message}`); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('파일 맨 바깥이 { } 가 아님');
  return data;
}

function check(file) {
  const out = path.join(path.dirname(path.resolve(file)), 'report.md');
  if (fs.existsSync(out)) fs.unlinkSync(out); // 앞서 통과한 옛 글을 보내지 않게
  const data = read(file);
  const problems = review(data);
  if (problems.length) {
    console.log(`고칠 것 ${problems.length}개. 보고서를 내지 않았음. ${file} 를 고치고 같은 명령을 다시 실행함\n${problems.map((p) => `- ${p}`).join('\n')}`);
    return 1;
  }
  const report = render({ ...data, claims: list(data.claims), unverified: list(data.unverified) });
  fs.writeFileSync(out, `${report}\n`);
  console.log(`같은 글이 ${out} 에 있음. 출력이 잘렸거나 한글이 깨져 보이면 그 파일을 파일 도구로 읽음\n\n[보낼 글]\n${report}`);
  return 0;
}

function main([command, ...args]) {
  try {
    if (command === 'new' && !args.length) return start();
    if (command === 'check' && args.length === 1 && !args[0].startsWith('--')) return check(args[0]);
    console.error(USAGE);
  } catch (e) {
    console.error(`research-report: ${e.message}`);
  }
  return 2;
}

const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) process.exitCode = main(process.argv.slice(2));
