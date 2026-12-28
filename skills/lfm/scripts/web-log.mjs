// 이 대화에서 실제로 연 웹 주소와 받은 결과를 런타임이 남긴 세션 기록에서 셈. 모델이 적은 말은 쓰지 않음. 의존성 없음, Node 16.7 이상
//   Claude Code  <설정 폴더>/projects/<프로젝트>/<세션>.jsonl 과 <세션>/subagents/*.jsonl
//   Codex        $CODEX_HOME/sessions/<년>/<월>/<일>/rollout-<시각>-<세션>.jsonl
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DAYS = 3;
const ADDRESS = /https?:\/\/[^\s"'`\\<>(){}[\]|]+/g;
// lfm 의 fetch 가 쪽마다 내는 줄
const FETCHED = /\[(받음|받지 못함)\] (https?:\/\/[^\s"\\]+?)(?: \(\d+자|: ([^"\\]{1,160}))/g;
// 새 curl 은 오류 글에 걸린 시간과 받은 양을 넣어(" after 2311 ms", " with 0 bytes received") 같은 까닭도 주소마다 달라짐. 그것을 뺀 글
export const untimed = (why) => why.replace(/ after \d+ (?:ms|milliseconds)\b/g, '').replace(/ with \d+(?: out of -?\d+)? bytes received/g, '');
// 셸이나 코드로 쪽을 받는 명령. 받은 결과는 기록만으로 알 수 없음
const REQUESTS = /\bcurl\b|\bfetch\(|Invoke-WebRequest|\biwr\b|urlopen|requests\.get/i;
const SEARCH = /[?&](?:q|query|search_query)=/;
const UNKNOWN = '받은 결과를 기록에서 읽지 못함';

const listDir = (dir) => { try { return fs.readdirSync(dir); } catch (e) { return []; } };
const isFile = (file) => { try { return fs.statSync(file).isFile(); } catch (e) { return false; } };
const numbered = (dir) => listDir(dir).filter((n) => /^\d+$/.test(n)).sort().reverse().map((n) => path.join(dir, n));

function claudeFiles(env) {
  const root = path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects'), id = env.CLAUDE_CODE_SESSION_ID;
  const main = listDir(root).map((p) => path.join(root, p, id + '.jsonl')).find(isFile);
  if (!main) return [];
  const sub = path.join(main.slice(0, -'.jsonl'.length), 'subagents');
  return [main].concat(listDir(sub).filter((n) => n.endsWith('.jsonl')).map((n) => path.join(sub, n)));
}
function codexFiles(env) {
  const root = path.join(env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions');
  const days = numbered(root).flatMap(numbered).flatMap(numbered).slice(0, DAYS);
  return days.flatMap((d) => listDir(d).filter((n) => n.endsWith('-' + env.CODEX_THREAD_ID + '.jsonl')).map((n) => path.join(d, n)));
}
const filesOf = (env) => (env.CODEX_THREAD_ID ? codexFiles(env) : []).concat(env.CLAUDE_CODE_SESSION_ID ? claudeFiles(env) : []);

function parsed(line) { try { return JSON.parse(line) || {}; } catch (e) { return {}; } }
// 검색 자리는 쪽을 연 것이 아니라 뺌. 주소의 물음표 뒤와 로그인 값은 싣지 않음
function clean(url) {
  try {
    const u = new URL(url.replace(/[.,;:]+$/, ''));
    return /^\/(?:search|html)?\/?$/.test(u.pathname) && u.search ? null : u.origin + u.pathname;
  } catch (e) { return null; }
}
function webFetch(row, asked, add) {
  const parts = row.message && Array.isArray(row.message.content) ? row.message.content : [];
  parts.filter((c) => c.type === 'tool_use' && c.name === 'WebFetch' && c.input).forEach((c) => { asked.set(c.id, c.input.url); add(c.input.url, null); });
  parts.filter((c) => c.type === 'tool_result' && asked.has(c.tool_use_id)).forEach((c) => {
    const code = Number(row.toolUseResult && row.toolUseResult.code) || 0;
    if (code) add(asked.get(c.tool_use_id), code < 400 ? '본문을 받음' : 'HTTP ' + code, code < 400);
    else if (c.is_error) add(asked.get(c.tool_use_id), '오류로 받지 못함', false);
  });
}
// 도구를 부른 글(명령). Claude Code 는 tool_use 의 input, Codex 는 function_call 의 arguments 나 input
function calls(row) {
  const p = row.payload || {}, parts = row.message && Array.isArray(row.message.content) ? row.message.content : [];
  return parts.filter((c) => c.type === 'tool_use' && c.name !== 'WebFetch').map((c) => JSON.stringify(c.input))
    .concat([p.arguments, p.input].filter((x) => typeof x === 'string'));
}
function readRow(line, asked, add) {
  if (line.indexOf('http') < 0 && line.indexOf('tool_result') < 0) return;
  const row = parsed(line), action = (row.payload && row.payload.action) || {};
  webFetch(row, asked, add);
  if (action.type === 'open_page' && action.url) add(action.url, null);
  calls(row).filter((text) => REQUESTS.test(text)).forEach((text) => (text.match(ADDRESS) || []).forEach((url) => add(url, null)));
  for (const [, how, url, why] of line.matchAll(FETCHED)) add(url, how === '받음' ? '본문을 받음' : untimed(why || '받지 못함').slice(0, 80).trim(), how === '받음');
}

// 검색 도구에 준 말과, 셸이나 코드로 연 검색 주소의 검색어. 주소를 코드로 만든 때를 보려고 그 명령의 글도 함께 둠
function searchedIn(line) {
  if (!/query|[?&]q=/.test(line)) return [];
  const row = parsed(line), action = (row.payload && row.payload.action) || {}, parts = row.message && Array.isArray(row.message.content) ? row.message.content : [];
  const tools = parts.filter((c) => c.type === 'tool_use' && c.input && /search/i.test(c.name) && c.name !== 'ToolSearch').map((c) => c.input.query);
  const typed = calls(row).filter((text) => REQUESTS.test(text) && SEARCH.test(text));
  const urls = typed.flatMap((text) => text.match(ADDRESS) || []).flatMap((url) => { const asked = new URLSearchParams(url.split('?')[1] || ''); return ['q', 'query', 'search_query'].map((k) => asked.get(k)); });
  return tools.concat(action.type === 'search' ? [action.query].concat(action.queries) : [], urls, typed).filter((s) => typeof s === 'string' && /[\p{L}\p{N}]/u.test(s));
}
// 이 대화에서 실제로 검색한 글들. 기록을 찾지 못하면 null
export function searchedWords(env) {
  const files = filesOf(env);
  return files.length ? Array.from(new Set(files.flatMap((file) => fs.readFileSync(file, 'utf8').split('\n').flatMap(searchedIn)))) : null;
}

// 줄들에서 연 쪽을 셈. parts 는 줄의 배열들
function pagesIn(parts) {
  const pages = new Map(), asked = new Map();
  const add = (raw, result, ok = false) => {
    const url = clean(String(raw)), had = pages.get(url);
    if (url && !(had && (had.ok || result === null))) pages.set(url, { url, result: result || UNKNOWN, ok });
  };
  parts.forEach((lines) => lines.forEach((line) => readRow(line, asked, add)));
  return Array.from(pages.values());
}
const linesOf = (file) => fs.readFileSync(file, 'utf8').split('\n');

// [{ url, result, ok }]. 기록을 찾지 못하면 null. mark 는 인터뷰 폴더의 이름이고, 그 이름이 처음 나온 줄부터 봄
export function openedPages(env, mark) {
  const files = filesOf(env);
  if (!files.length) return null;
  return pagesIn(files.map((file, i) => {
    const lines = linesOf(file), at = i || !mark ? -1 : lines.findIndex((l) => l.indexOf(mark) >= 0);
    return lines.slice(Math.max(at, 0));
  }));
}

// lfm 을 하는 동안 연 쪽만. lfm 의 임시 폴더 이름이 처음 나온 줄부터 그 폴더를 지운 줄(없으면 이름이 마지막으로 나온 줄)까지.
// 하위 에이전트의 기록은 그 사이 시각의 줄만 봄. 기록을 찾지 못하면 null, lfm 을 하지 않았으면 빈 배열
export function lfmPages(env) {
  const files = filesOf(env);
  if (!files.length) return null;
  const [main, ...subs] = files.map(linesOf), time = (line) => Date.parse(parsed(line).timestamp);
  const spans = Array.from(new Set(main.join('\n').match(/banker-lfm-[A-Za-z0-9]{6}/g) || [])).map((name) => {
    const at = main.flatMap((l, i) => (l.indexOf(name) >= 0 ? [i] : [])), gone = at.find((i) => main[i].indexOf('임시 폴더를 지움') >= 0);
    return main.slice(at[0], (gone === undefined ? at[at.length - 1] : gone) + 1);
  });
  const times = spans.map((lines) => lines.map(time).filter((t) => t > 0)).filter((t) => t.length);
  const during = (line) => { const t = time(line); return times.some((all) => t >= all[0] && t <= all[all.length - 1]); };
  return pagesIn(spans.concat(subs.map((lines) => (times.length ? lines.filter(during) : []))));
}
