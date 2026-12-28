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
// 받은 것을 파일에 두는 명령. 화면에 나온 것만으로는 본문을 받았는지 알 수 없음. 버리는 자리(/dev/null, NUL)는 해당하지 않음
const TO_FILE = /\s(?:-o|--output|-OutFile)[ =]?\s*(?!\S*(?:\/dev\/null|NUL\b))\S|\s(?:-[a-zA-Z]*O|--remote-name)\b|(?<![-=\d&])>{1,2}\s*(?![&=\s])(?!\S*(?:\/dev\/null|NUL\b|\$null))|\btee\b|Out-File|Set-Content|writeFile|\bopen\(/;
// 받은 글이 출력에 다 실리지 않은 것. 뒤의 명령이 이어서 읽음
const ELSEWHERE = /<persisted-output>|running with (?:cell|session) ID/i;
const WRAPPER = /^(?:Script (?:completed|failed)|Wall time\b.*|Output:|Chunk ID:.*|Process exited .*|Original token count:.*|Warning: truncated output.*|Total output lines:.*|curl: \(\d+\).*)$/gm;
const BLOCKS = /<!--[^]*?(?:-->|$)|<(head|script|style|header|nav|footer|button|select|noscript|svg)\b[^]*?(?:<\/\1\s*>|$)/gi;
// 글자 수. 끝까지 온 쪽은 짧아도 본문이지만, 앞부분만 온 쪽에는 메뉴와 알림이 먼저 나옴. 앞부분만 받고 본문을 열었다고 적은 세션이 있음
const WHOLE_MIN = 20, CUT_MIN = 300, PLAIN_MIN = 10;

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
  // 가져오기 도구로 연 검색 주소도 검색임
  const visited = parts.filter((c) => c.type === 'tool_use' && c.name === 'WebFetch' && c.input).map((c) => c.input.url).concat(action.type === 'open_page' ? action.url : []).filter((url) => SEARCH.test(url));
  const typed = calls(row).filter((text) => REQUESTS.test(text) && SEARCH.test(text)).concat(visited);
  const urls = typed.flatMap((text) => text.match(ADDRESS) || []).flatMap((url) => { const asked = new URLSearchParams(url.split('?')[1] || ''); return ['q', 'query', 'search_query'].map((k) => asked.get(k)); });
  return tools.concat(action.type === 'search' ? [action.query].concat(action.queries) : [], urls, typed).filter((s) => typeof s === 'string' && /[\p{L}\p{N}]/u.test(s));
}
// 이 대화에서 실제로 검색한 글들. 기록을 찾지 못하면 null
export function searchedWords(env) {
  const files = filesOf(env);
  return files.length ? Array.from(new Set(files.flatMap((file) => fs.readFileSync(file, 'utf8').split('\n').flatMap(searchedIn)))) : null;
}

// 사용자가 한 말(명령이면 그 이름과 인자까지). 도구 결과, 훅과 스킬의 글, 알림은 null
function wordIn(row) {
  const p = row.payload || {}, m = row.type === 'user' && !row.isMeta && !row.isCompactSummary && !row.isSidechain ? row.message : p.type === 'message' && p.role === 'user' ? p : null;
  const parts = !m ? [] : typeof m.content === 'string' ? [{ text: m.content }] : m.content || [], text = parts.map((c) => c.text || '').join('\n');
  return !text.trim() || /^\s*(?:<(?!command-)|# AGENTS\.md)/.test(text) ? null : text;
}
const LFM = /(?:^|[:/-])lfm$/, CALLER = /ultra-interview|ultra-chain|deep-research|rfp-author/;
// lfm 을 부른 쪽. 'user' 는 사용자가 직접 부름, 이름이면 그 스킬이 불렀는데 뒤에 할 일(--next)을 넘기지 않음. 할 일을 넘겼거나 기록으로 가릴 수 없으면 ''
export function lfmCaller(env) {
  const file = filesOf(env)[0], first = (names) => (CALLER.exec(names.find((n) => CALLER.test(n)) || '') || [''])[0]; // 스킬이 다른 스킬을 부른 때는 처음 것이 끝까지 이어 감
  let turn = [], word = '', before = '', last = null;
  (file ? linesOf(file) : []).filter((l) => /"user"|"Skill"/.test(l)).map(parsed).forEach((row) => {
    const said = wordIn(row), parts = row.message && Array.isArray(row.message.content) ? row.message.content : [];
    if (said !== null) {
      before = first(turn) || before;
      const command = /<command-name>\/?([^<]+)</.exec(said);
      turn = command ? [command[1].trim()] : Array.from(said.matchAll(/\$([\w:-]+)/g), (m) => m[1]);
      word = said;
      if (turn.some((n) => LFM.test(n))) last = { asked: said, turn, word, before, direct: !first(turn) };
    }
    if (!row.isSidechain) parts.filter((c) => c.type === 'tool_use' && c.name === 'Skill' && c.input).forEach((c) => {
      if (LFM.test(c.input.skill)) last = { asked: String(c.input.args || ''), turn: turn.slice(), word, before };
      else turn.push(String(c.input.skill));
    });
  });
  if (!last || /--next\b/.test(last.asked)) return '';
  if (last.direct) return 'user';
  // 앞 턴에서 부른 스킬이 답을 받고 이어 가는 것인지, 다 끝난 뒤 사용자가 lfm 을 따로 청한 것인지는 사용자의 말로 가림
  if (first(last.turn) || last.before) return first(last.turn) || (/lfm|learn from master/i.test(last.word) ? '' : last.before);
  return last.turn.some((n) => !LFM.test(n)) ? '' : 'user';
}

// 도구가 낸 글. [{ id, text }]. Claude Code 는 tool_result 의 content, Codex 는 *_output 의 output
function outputs(row) {
  const p = row.payload || {}, parts = row.message && Array.isArray(row.message.content) ? row.message.content : [];
  const flat = (v) => (Array.isArray(v) ? v.map((x) => (x && x.text) || '').join('') : typeof v === 'string' ? parsed(v).output || v : (v && v.output) || '');
  return parts.filter((c) => c.type === 'tool_result').map((c) => ({ id: c.tool_use_id, text: String(flat(c.content)) }))
    .concat(p.call_id && p.output !== undefined ? { id: p.call_id, text: String(flat(p.output)) } : []);
}
// 검색 주소면 그 검색어. 아니면 빈 글
function queryOf(url) {
  const asked = SEARCH.test(url) ? new URLSearchParams(url.replace(/^[^?]*\?/, '').replace(/#.*$/, '')) : null;
  return asked ? (asked.get('q') || asked.get('query') || asked.get('search_query') || '').toLowerCase().trim() : '';
}
// 주소를 견줄 꼴. 검색 주소는 검색어까지 봄. http 와 https, www, # 과 ? 뒤, 끝의 빗금과 문장 부호, .md 와 .html, GitHub 의 raw 와 api 주소의 차이를 없앰. 한글이 붙은 자리에서 끊음
export function addressKey(url) {
  let s = url;
  try { s = decodeURI(url); } catch (e) { /* 깨진 % 는 그대로 둠 */ }
  s = s.replace(/[\u0080-\uffff][^]*$/, '').replace(/[#?][^]*$/, '').replace(/^https?:\/\/(?:www\.)?/i, '').replace(/[.,;:!*/]+$/, '')
    .replace(/^raw\.githubusercontent\.com\/([^/]+\/[^/]+)\/(?:refs\/(?:heads|tags)\/)?/i, 'github.com/$1/blob/').replace(/^api\.github\.com\/repos\//i, 'github.com/');
  const cut = s.indexOf('/'), host = (cut < 0 ? s : s.slice(0, cut)).toLowerCase();
  const words = (queryOf(url).match(/[\p{L}\p{N}]+/gu) || []).join(' ');
  return host + (cut < 0 ? '' : host === 'github.com' ? s.slice(cut) : s.slice(cut).replace(/\.(?:md|html?)$/i, '')) + (words && '?' + words);
}
const WRITES = /^(?:Write|Edit|MultiEdit|NotebookEdit)$/;
const NO_RESULT = /"(?:web_search_call|web_search_end|WebSearch)"/;
// 파일에 쓰는 글(heredoc, PowerShell 의 here-string)을 뺀 명령. 거기 적은 주소는 본 것이 아님. 쪽을 받는 코드면 그대로 둠
const WRITTEN = /<<-?\s*\\?(['"]?)(\w+)\\?\1[^]*?(?:\n|\\n)\s*\2\b|@(['"])(?:\r?\n|\\n)[^]*?(?:\n|\\n)\3@/g;
const unwritten = (text) => text.replace(WRITTEN, (m) => (REQUESTS.test(m) ? m : ' '));
// 한 기록에서 모델이 본 글. 모델이 쓴 글(결과 파일을 다루거나 고친 명령, lfm 의 검사가 낸 글)은 뺌. 웹 도구의 결과가 기록에 없으면 null
function textsSeen(lines, own, withAgents) {
  const asked = new Map(), texts = [], waiting = new Set();
  const mine = (text) => { const said = text.replace(ADDRESS, ''); return said.indexOf(own) >= 0 || /\bapply_patch\b|\*\*\* Begin Patch/.test(said) || /lfm-report\.mjs[^\n]*?\b(?:check|clean)\b/.test(said); };
  for (const row of lines.map(parsed)) {
    const p = row.payload || {}, parts = row.message && Array.isArray(row.message.content) ? row.message.content : [];
    if (p.type && NO_RESULT.test(JSON.stringify([p.type, p.item && p.item.type]))) return null;
    parts.filter((c) => c.type === 'tool_use' && c.input).forEach((c) => {
      const text = JSON.stringify(c.input), skip = WRITES.test(c.name) || (withAgents && /^(?:Agent|Task)$/.test(c.name)) || mine(text);
      asked.set(c.id, skip);
      if (/^Web(?:Search|Fetch)$/.test(c.name)) waiting.add(c.id);
      if (!skip) texts.push(c.input.url || unwritten(String(c.input.command || '')));
    });
    if (p.call_id && (p.arguments || p.input)) { const text = String(p.arguments || p.input); asked.set(p.call_id, mine(text)); if (!mine(text)) texts.push(unwritten(text)); }
    // Codex 는 한 번에 부른 여러 명령을 하나씩도 적음
    if (p.item && p.item.type === 'CommandExecution') { const text = [].concat(p.item.command || '').join(' '); if (!mine(text)) texts.push(unwritten(text), p.item.aggregated_output || ''); }
    outputs(row).forEach((o) => { waiting.delete(o.id); texts.push(asked.get(o.id) ? Array.from(o.text.matchAll(FETCHED), (m) => m[2]).join(' ') : o.text); });
    texts.push(wordIn(row) || '');
  }
  return waiting.size ? null : texts;
}
// 이 대화에서 본 주소: 사용자의 말, 도구에 준 주소, 도구가 낸 글(검색 결과와 연 쪽), more(받아 둔 원문)에 있는 것. own 은 결과 파일의 이름.
// { has: 본 주소인가, near: 비슷한 본 주소 둘까지 }. 기록을 찾지 못하거나 검색 결과가 기록에 남지 않는 런타임이면 가릴 수 없으므로 null
export function seenAddresses(env, own, more = []) {
  const files = filesOf(env), read = files.map((file) => textsSeen(linesOf(file), own, files.length > 1));
  if (!files.length || read.some((t) => !t)) return null;
  const text = read.flat().concat(more).join('\n').replace(/\\\//g, '/').replace(/https?%3A%2F%2F[^\s"'&<>]+/gi, (m) => { try { return ' ' + decodeURIComponent(m) + ' '; } catch (e) { return m; } });
  const seen = new Map((text.match(ADDRESS) || []).map((url) => [addressKey(url), url.replace(/[.,;:!*]+$/, '')])), hosts = new Set(Array.from(seen.keys(), (k) => k.split('/')[0]));
  // 본 쪽의 상대 주소("](doc/guide.md)", href="guide.html")를 이어 적은 것
  const linked = (key, url) => {
    const parts = url.replace(/^https?:\/\/[^/]+\/*/i, '').replace(/[#?][^]*$/, '').replace(/\/$/, '').split('/');
    const ends = parts.map((_, i) => parts.slice(i).join('/')).filter((s) => s.length > 3).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return hosts.has(key.split('/')[0]) && ends.length > 0 && new RegExp('[("\'=](?:\\.{0,2}/)*(?:' + ends.join('|') + ')/?[)"\'#?\\s>]').test(text);
  };
  const near = (url) => {
    const wanted = addressKey(url), search = wanted.indexOf('?') >= 0, [host, ...want] = wanted.split(/[/? ]/), last = (list) => (list[list.length - 1] || '').replace(/\.\w+$/, '');
    return Array.from(seen).filter(([key]) => (key.indexOf('?') >= 0) === search).map(([key, raw]) => {
      const [home, ...has] = key.split(/[/? ]/), both = want.filter((w) => has.indexOf(w) >= 0).length;
      return { raw, score: want.length && last(want) === last(has) ? 10 + both : home === host ? both : 0 };
    }).filter((n) => n.score).sort((a, b) => b.score - a.score).slice(0, 2).map((n) => n.raw);
  };
  // 연 쪽의 사이트 첫 쪽과 GitHub 저장소의 첫 쪽은 이름을 대는 주소라 본 것으로 침
  const home = (key) => hosts.has(key) || (/^github\.com\/[^/]+\/[^/]+$/.test(key) && Array.from(seen.keys()).some((k) => k.indexOf(key + '/') === 0));
  const bare = (key) => { const at = text.indexOf(key); return at >= 0 && !/[\w-]/.test(text[at + key.length] || ''); }; // 검색 결과는 주소를 http 없이 보이기도 함
  return { has: (url) => {
    const key = addressKey(url);
    if (key.indexOf('?') >= 0) return seen.has(key) || text.toLowerCase().indexOf(queryOf(url)) >= 0; // 주소를 코드로 만든 검색은 검색어만 명령에 있음
    return seen.has(key) || home(key) || bare(key) || linked(key, url);
  }, near };
}
const lettersIn = (s) => (s.match(/\p{L}/gu) || []).length;
// 명령이 낸 글에 쪽의 본문이 있는가. 가릴 수 없으면 있다고 봄
export function hasBody(command, out) {
  const text = out.replace(WRAPPER, '');
  if (TO_FILE.test(command) || ELSEWHERE.test(out) || (!text.trim() && !/^curl: \(\d+\)/m.test(out))) return true;
  if (!/<(?:!doctype html|html|head|meta|script|body)\b/i.test(text)) {
    const headers = /^HTTP\/[\d.]+ \d{3}/m.test(text) ? text.replace(/^(?:HTTP\/|[\w-]+:).*$/gm, '') : text;
    return lettersIn(headers.replace(/https?:\/\/\S+|\b(?:text|application|image)\/[\w.+-]+|charset=\S+/gi, '')) >= PLAIN_MIN;
  }
  const words = text.replace(BLOCKS, ' ').replace(/<[^<>]*(?:>|$)|&#?\w+;/g, ' ');
  return lettersIn(words) >= (/<\/(?:html|body|main|article)\s*>/i.test(text) ? WHOLE_MIN : CUT_MIN);
}
function bodyRow(line, asked, add) {
  if (!/http|tool_result|output/.test(line)) return;
  const row = parsed(line), p = row.payload || {}, parts = row.message && Array.isArray(row.message.content) ? row.message.content : [];
  const sent = parts.filter((c) => c.type === 'tool_use' && c.input).map((c) => [c.id, c.input.command]).concat(p.call_id ? [[p.call_id, p.arguments || p.input]] : []);
  // 파일을 고치는 글에 든 주소는 연 것이 아님
  sent.filter(([, text]) => typeof text === 'string' && REQUESTS.test(text) && !/\bapply_patch\b/.test(text)).forEach(([id, text]) => asked.set(id, text));
  webFetch(row, asked.fetches, (url, result, ok) => { if (ok) add(url, true); });
  if (p.action && p.action.type === 'open_page' && p.action.url) add(p.action.url, true);
  outputs(row).filter((o) => asked.has(o.id)).forEach((o) => { const has = hasBody(asked.get(o.id), o.text); (asked.get(o.id).match(ADDRESS) || []).forEach((url) => add(url, has)); });
  for (const [all, how, url] of line.matchAll(FETCHED)) add(url, how === '받음' && Number((/\((\d+)자/.exec(all) || [])[1]) >= WHOLE_MIN);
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
  return files.length ? pagesIn(linesSince(files, mark)) : null;
}
const linesSince = (files, mark) => files.map((file, i) => {
  const lines = linesOf(file), at = i || !mark ? -1 : lines.findIndex((l) => l.indexOf(mark) >= 0);
  return lines.slice(Math.max(at, 0));
});

// 열었으나 본문을 한 번도 받지 못한 주소(물음표 뒤까지). 머리말이나 응답 코드, 앞부분만 받은 것. 기록을 찾지 못하면 빈 배열
export function bodilessPages(env, mark) {
  const seen = new Map(), asked = Object.assign(new Map(), { fetches: new Map() });
  const add = (raw, has) => { const url = String(raw).replace(/[.,;:]+$/, ''); seen.set(url, has || seen.get(url) === true); };
  linesSince(filesOf(env), mark).forEach((lines) => lines.forEach((line) => bodyRow(line, asked, add)));
  return Array.from(seen).filter(([, has]) => !has).map(([url]) => url);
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
