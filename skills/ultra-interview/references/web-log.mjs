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
export const untimed = (why) => why.replace(/ after \d+ (?:ms|milliseconds)\b/g, '').replace(/ with \d+(?: out of -?\d+)? bytes received/g, '').replace(/, passed \d+ returned \d+/g, '');
// 셸이나 코드로 쪽을 받는 명령. 받은 결과는 기록만으로 알 수 없음
const REQUESTS = /\bcurl\b|\bfetch\(|Invoke-WebRequest|\biwr\b|urlopen|requests\.get/i;
const SEARCH = /[?&](?:q|query|search_query)=/;
const UNKNOWN = '받은 결과를 기록에서 읽지 못함';
// 받은 것을 파일에 두는 명령. 화면에 나온 것만으로는 본문을 받았는지 알 수 없음. 버리는 자리(/dev/null, NUL)는 해당하지 않음
const TO_FILE = /\s(?:-o|--output|-OutFile)[ =]?\s*(?!\S*(?:\/dev\/null|NUL\b))\S|\s(?:-[a-zA-Z]*O|--remote-name)\b|(?<![-=\d&])>{1,2}\s*(?![&=\s])(?!\S*(?:\/dev\/null|NUL\b|\$null))|\btee\b|Out-File|Set-Content|writeFile|\bopen\(/;
// 받은 글이 출력에 다 실리지 않은 것. 뒤의 명령이 이어서 읽음
const ELSEWHERE = /<persisted-output>|running with (?:cell|session) ID/i;
const WRAPPER = /^(?:Script (?:completed|failed)|Wall time\b.*|Output:|Chunk ID:.*|Process exited .*|Original token count:.*|Warning: truncated output.*|Total output lines:.*|curl: \(\d+\).*)$/gm;
// curl 이 받은 것을 저장하지 못한 오류. 데이터가 왔으므로 쪽은 연결된 것임. 번호(23, 56)는 다른 오류와 겹쳐 글로 가림
const NOT_SAVED = /fail(?:ure|ed) (?:writing|to (?:open|create) the file)|returned error on write/i;
// Python, Node, PowerShell 이 파일에 쓰지 못한 줄. 폴더가 없다는 글은 파일에 쓰는 명령이 낸 것만. 네트워크의 권한 오류(connect EACCES)는 들지 않음
const NOT_WRITTEN = /^(?:(?:PermissionError|OSError): \[Errno \d+\].*['"].+|(?:Error: )?E(?:PERM|ACCES|ROFS|NOSPC)\b.*, (?:open|mkdir|write)\b.*|.*Access to the path .* is denied.*|.*경로에 대한 액세스가 거부.*|(?:(?:Out-File|Set-Content|Add-Content|Tee-Object|Invoke-WebRequest|iwr) ?:|.*\bWriteAll\w+).*(?:find a part of the path|경로의 일부를 찾을 수 없).*)$/i;
// 셸이 낸 글. 앞말에 줄 번호가 붙기도 함(zsh:1: , bash: line 1: )
const SHELL_SAID = /^[^\s:]*\b(?:zsh|bash|dash|sh)(?:\.exe)?:(?: ?(?:line )?\d+:)* .*(?:not permitted|permission denied|read-only file system|no space left on|no such file or directory|directory nonexistent)/i;
const NO_HEREDOC = /(?:can't|cannot) create temp file for here.?document/i;
const UNSAVED = '받은 것을 저장하지 못함', UNWRITTEN = '파일에 쓰지 못함', UNSURE = '받았는지 모름. 같은 명령이 ';
// 오류 글을 결과의 글로
export const resultOf = (why) => (NOT_SAVED.test(why) ? UNSAVED + '(' + why + ')' : why);
export const isUnsaved = (why) => why.indexOf(UNSAVED) === 0;
// 결과가 저장 실패면 그 까닭, 아니면 빈 글
export function lossOf(result) {
  const why = String(result || '').replace(UNSURE, '');
  return isUnsaved(why) || why.indexOf(UNWRITTEN) === 0 ? why : '';
}
// 셸이 파일을 만들지 못하면 curl 은 돌지 않으므로, 웹이 열렸다는 말은 curl 이 낸 저장 실패에만 함
export const lossSay = (why) => '연결 실패가 아니라 ' + why + '. ' + (isUnsaved(why) ? '데이터는 왔으므로 웹은 열림' : '웹이 열렸는지는 이 오류로 알 수 없음');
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
    // 300번대는 옮긴 주소만 알려 준 것이라 쪽을 받은 것이 아님. 옮긴 주소를 열었으면 그 주소를 따로 셈
    if (code) add(asked.get(c.tool_use_id), code < 300 ? '본문을 받음' : 'HTTP ' + code + (code < 400 ? '(옮긴 주소만 받음)' : ''), code < 300, true);
    else if (c.is_error) add(asked.get(c.tool_use_id), '오류로 받지 못함', false);
  });
}
// 도구를 부른 글(명령). Claude Code 는 tool_use 의 input, Codex 는 function_call 의 arguments 나 input
function commandsOf(row) {
  const p = row.payload || {}, parts = row.message && Array.isArray(row.message.content) ? row.message.content : [];
  return parts.filter((c) => c.type === 'tool_use' && c.name !== 'WebFetch').map((c) => ({ id: c.id, text: JSON.stringify(c.input) }))
    .concat([p.arguments, p.input].filter((x) => typeof x === 'string').map((text) => ({ id: p.call_id, text })));
}
// 쪽을 받는 명령이 넘겨쓰는(>) 파일들. 값을 아는 변수는 풀고, 모르는 변수까지는 떼어 { tail: 그 뒤, open: true } 로 둠
function redirectsOf(command) {
  const known = new Map(Array.from(command.matchAll(/(?:^|[\s;&"'`(])(\w+)=(?:"([^"$]*)"|'([^']*)'|([^\s"'`$;&|()]+))/g), (m) => [m[1], m[2] || m[3] || m[4] || '']));
  const parts = command.split(/&&|\|\||[;\n]/).filter((part) => REQUESTS.test(part));
  return parts.flatMap((part) => Array.from(part.matchAll(/(?<![-=\d&>])>{1,2}\s*(?![>&])(?:"([^"]*)"|'([^']*)'|((?:\$\{\w+\}|[^\s"'`,;)\]}|&])+))/g), (m) => m[1] || m[2] || m[3] || '')).map((file) => {
    const full = file.replace(/\$(?:(\w+)|\{(\w+)\})/g, (all, a, b) => (known.has(a || b) ? known.get(a || b) : all)), tail = full.replace(/^(?:~|[^]*\$(?:\w+|\{\w+\}))/, '');
    return { tail, open: tail !== full };
  }).filter(({ tail }) => /[\p{L}\p{N}]/u.test(tail));
}
// 셸이 그 파일을 만들지 못했다는 줄인가. 같은 글이 없는 명령이나 실행할 수 없는 스크립트에도 나오므로, 넘겨쓰는 파일의 이름이 든 것만 셈
function shellFailed(line, command) {
  if (NO_HEREDOC.test(line)) return command.indexOf('<<') >= 0 && REQUESTS.test(command.slice(command.indexOf('<<')));
  return SHELL_SAID.test(line) && redirectsOf(command).some(({ tail, open }) => new RegExp('\\s' + (open ? '\\S*' : '') + literal(tail) + '(?=:|\\s*$)').test(line));
}
// 명령의 출력을 줄로 나눔. 결과를 JSON 으로 찍은 것은 풂
const linesIn = (out) => out.replace(/"(?:\w*output|std(?:out|err))"\s*:\s*("[^"\\]*(?:\\[^][^"\\]*)*")/g, (all, text) => { try { return '\n' + JSON.parse(text) + '\n'; } catch (e) { return all; } }).split(/\r?\n/);
const lineLoss = (line) => UNWRITTEN + '(' + line.trim().slice(0, 120) + ')';
// 셸 명령이 낸 오류들을 차례대로. 받은 글을 head 가 먼저 닫아서 난 23 은 오류가 아니므로, 파일에 두는 명령일 때만 셈
function failuresOf(command, out) {
  const saves = command.replace(SAVED, '') !== command || /\s(?:-[a-zA-Z]*O|--remote-name)\b/.test(command), lines = linesIn(out);
  const found = lines.flatMap((line) => {
    const m = /^(?:curl(?:\.exe)? ?: )?(curl: \((\d+)\).*)/.exec(line);
    if (m) return m[2] !== '23' || saves ? [resultOf(untimed(m[1]).slice(0, 120).trim())] : [];
    return shellFailed(line, command) ? [lineLoss(line)] : [];
  });
  if (found.length) return found;
  const other = TO_FILE.test(command) && lines.find((line) => NOT_WRITTEN.test(line));
  if (other) return [lineLoss(other)];
  return saves && /(?:Process exited with|Exit) code 23\b/i.test(out) ? [UNSAVED + '(curl 종료 23)'] : [];
}
// 오류를 보이는 curl(-S)이 오류 없이 끝났거나 쪽의 글이 보이면 응답이 온 것. 승인 거절이나 없는 명령, 없는 파일은 아님
const REFUSED = /reject|denied|declin|not (?:allowed|permitted|found|recognized)|no such file|abort|Script failed|거절|거부|취소|찾을 수 없/i;
const isAnswered = (command, out) => !ELSEWHERE.test(out) && (/<(?:!doctype|html|head|body)\b|^HTTP\/[\d.]+ \d{3}/im.test(out)
  || (/\bcurl\b[^\n]*\s(?:-[a-zA-Z]*S|--show-error)/.test(command) && !/2>\s*(?:\/dev\/null|NUL|\$null)/i.test(command) && (!REFUSED.test(out) || lettersIn(out) >= CUT_MIN)));
// 셸 명령이 낸 글을 그 명령의 주소에 이음. 오류 수가 주소 수와 다르면 어느 주소의 오류인지 모름
function shellResult({ text, urls }, out, add) {
  const failures = failuresOf(text, out), lost = failures.find(lossOf);
  if (!failures.length) { if (isAnswered(text, out)) urls.forEach((url) => add(url, null, false, true)); return; }
  urls.forEach((url, i) => {
    const why = failures.length === urls.length ? failures[i] : urls.length === 1 ? failures[failures.length - 1] : lost && UNSURE + lost;
    if (why) add(url, why, false, isUnsaved(lossOf(why)));
  });
}
function readRow(line, asked, add) {
  if (!/http|tool_result|_output"/.test(line)) return;
  const row = parsed(line), action = (row.payload && row.payload.action) || {};
  webFetch(row, asked, add);
  if (action.type === 'open_page' && action.url) add(action.url, null);
  commandsOf(row).filter((c) => REQUESTS.test(c.text)).forEach((c) => {
    const urls = c.text.match(ADDRESS) || [];
    urls.forEach((url) => add(url, null));
    if (!PATCH.test(c.text)) asked.shells.set(c.id, { text: unescaped(c.text), urls });
  });
  outputs(row).filter((o) => asked.shells.has(o.id)).forEach((o) => shellResult(asked.shells.get(o.id), o.text, add));
  for (const [, how, url, why] of line.matchAll(FETCHED)) {
    asked.fetched = true;
    add(url, how === '받음' ? '본문을 받음' : resultOf(untimed(why || '받지 못함').slice(0, 80).trim()), how === '받음', how === '받음' || /^HTTP \d/.test(why));
  }
}

// ---------- 파일로 받은 검색 ----------

// 명령의 글을 명령 하나씩으로 나누는 자리. 한 번에 부른 여러 명령(exec_command, 배열)도 나눔
const CUT = /&&|\|\||[;\n|]|\],|(?=\bexec_command\b)|(?<=^|[\s"'`(])(?=(?:curl(?:\.exe)?|iwr|Invoke-WebRequest)\s)/i;
const SAVED = /(?:\s-[a-zA-Z]*o[ =]\s*|\s--output[ =]\s*|\s-[Oo]ut[Ff]ile[ :]\s*|(?<![-=\d&>])>{1,2}\s*(?!&))(?:"([^"]*)"|'([^']*)'|([^\s"'`,)\]}]+))/g;
const SAVING = /(?:\s-[a-zA-Z]*o[ =]?|--output[ =]|-OutFile[ :]?|>)\s*["']?$/i;
const NOWHERE = /^(?:\/dev\/null|NUL|\$null)$/i;
// 파일이 있는지나 크기만 보는 명령. 이것 뒤에 적힌 파일은 읽은 것이 아님
const LOOKS = /(?:^|["'`([])\s*(?:(?:if|then|do|else|!)\s+)*(?:wc|ls|stat|rm|du|test|touch|mkdir|chmod|\[|Test-Path|Remove-Item|Get-Item|Get-ChildItem|New-Item)\s[^]*$/i;
const READS = /\b(?:cat|head|tail|less|sed|awk|rg|grep|xargs|find|readdir\w*|listdir|scandir|iterdir|r?glob|walk|Get-Content|gc|python3?|node|bash|sh|ruby|perl)\b/i;
// 이 플러그인의 스크립트. 폴더를 받아도 거기 둔 검색 결과는 읽지 않음. 파일을 읽어 보이는 lfm 의 read 만 다름
const isOurs = (part) => /[\\/]skills[\\/][^\n]*\.m?js\b/.test(part) && !/lfm-report\.mjs["']?\s+read\s/.test(part);
const WILD = /(?:[^\s"'`,(){}*$]|\*|\$\{?\w+\}?|\{[^\s{}]*\})+/g;
const PATCH = /\bapply_patch\b|\*\*\* Begin Patch/;
const literal = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// 기록에는 명령이 JSON 이나 코드의 글로 들어 있음. 그 역슬래시를 풂
const unescaped = (text) => text.replace(/\\([^])/g, (_, c) => (c === 'n' ? '\n' : c));
const placeOf = (file) => { const at = Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\')); return { dir: file.slice(0, Math.max(at, 0)).replace(/\\/g, '/'), base: file.slice(at + 1) }; };
// 두 폴더가 다른 곳임이 분명한가. 상대 경로나 변수가 들면 가릴 수 없음
const apart = (a, b) => Boolean(a && b) && !/[$*{]|^\.\.?$/.test(a + b) && !a.endsWith(b.replace(/^\.\//, '')) && !b.endsWith(a.replace(/^\.\//, ''));

// 묶음이나 변수로 적은 이름(*.html, {a,b}.html, $f.html)이 그 파일을 가리키는가. 변수면 그 자리의 말이 같은 글에 있어야 함
function wildHit(token, before, text, { dir, base }) {
  const at = placeOf(token);
  if (!/[*{$]/.test(at.base) || apart(at.dir, dir) || (/^\*+$/.test(at.base) && !at.dir && !READS.test(before)) || !/[\p{L}\p{N}*]/u.test(at.base.replace(/\$\{?\w+\}?/g, ''))) return false;
  const shape = at.base.split(/(\*|\$\{?\w+\}?|\{[^{}]*\})/).map((s, i) => (i % 2 === 0 ? literal(s) : s === '*' ? '.*' : s.indexOf(',') > 0 ? '(?:' + s.slice(1, -1).split(',').map(literal).join('|') + ')' : '(.+)')).join('');
  const m = new RegExp('^' + shape + '$').exec(base);
  return Boolean(m) && m.slice(1).every((v) => new RegExp('(?<![\\w.-])' + literal(v) + '(?![\\w-])').test(text));
}
// 나눈 명령 하나가 그 파일이나 그 폴더를 읽는가
function partReads(part, text, place) {
  if (isOurs(part)) return false;
  const used = (at) => { const before = part.slice(0, at); return !LOOKS.test(before) && !SAVING.test(before); };
  const named = Array.from(part.matchAll(new RegExp('([^\\s"\'`,()=]*)(?<![\\w.-])' + literal(place.base) + '(?![\\w-])', 'g')));
  const folder = new RegExp('(?<![\\w./\\\\-])' + (literal(place.dir).replace(/\//g, '[\\\\/]') || '\\.') + '[\\\\/]?(?=["\'`\\s)]|$)(?!["\'`]\\s*\\+)', 'g'); // 뒤에 이름을 이어 붙이면 그 이름으로 가림
  if (named.some((m) => used(m.index) && !apart(placeOf(m[1]).dir, place.dir))) return true;
  if (PATCH.test(text)) return false; // 고치는 글의 * 와 폴더는 읽는 것이 아님
  return Array.from(part.matchAll(WILD)).some((m) => /[*{$]/.test(m[0]) && wildHit(m[0], part.slice(0, m.index), text, place) && used(m.index))
    || (READS.test(text) && Array.from(part.matchAll(folder)).some((m) => used(m.index)));
}
// 이름을 코드로 이어 붙여 읽는가('/tmp/a-' + n + '.html' 과 'search')
const joined = (text, stem) => Array.from(stem, (_, k) => k).some((k) => new RegExp('["\'`]' + literal(stem.slice(k)) + '["\'`]').test(text) && (k ? new RegExp(literal(stem.slice(0, k)) + '["\'`]').test(text) : /["'`]\.\w+["'`]/.test(text)));
function readsFile(text, file) {
  const place = placeOf(file), parts = text.split(CUT), rest = parts.filter((p) => !isOurs(p)).join('\n');
  return parts.some((part) => partReads(part, rest, place)) || joined(rest, place.base.replace(/\.\w+$/, ''));
}
// 검색 결과를 파일에만 둔 명령. [{ at, query, file, rest }]. rest 는 같은 글에서 그 뒤에 한 일. 검색어나 파일 이름을 코드로 만들어 가릴 수 없으면 싣지 않음
function savedSearches(parts) {
  return parts.flatMap((part, at) => {
    const queries = (part.match(ADDRESS) || []).filter((u) => SEARCH.test(u)).flatMap(queriesOf), files = Array.from(part.matchAll(SAVED), (m) => m[1] || m[2] || m[3] || '-');
    if (!queries.length || !files.length || files.some((f) => f === '-' || (!NOWHERE.test(f) && /[$`{}%*()+]|^$/.test(placeOf(f).base)))) return [];
    return queries.map((query) => ({ at, query, file: files[0], rest: parts.slice(at + 1).join('\n') }));
  });
}

const queriesOf = (url) => { const asked = new URLSearchParams(url.split('?')[1] || ''); return ['q', 'query', 'search_query'].map((k) => asked.get(k)).filter((s) => s && /[\p{L}\p{N}]/u.test(s)); };

// ---------- 결과가 보이지 않는 검색 ----------

// 검색 결과의 꼴과, 검색 사이트가 결과 대신 낸 확인 쪽(Google 의 JavaScript 확인과 자동 요청 차단, DuckDuckGo 의 그림 고르기)의 표지
const RESULT = /<h3\b|result__|b_algo/i, CHECK_PAGE = /retry\/enablejs|google\.[\w.]+\/sorry\/|anomaly(?:-modal|\.js)/i;
export const NO_RESULTS = '[결과 없는 쪽]'; // lfm 의 read 가 그런 쪽에 내는 줄의 첫머리
export const withoutResults = (html) => !RESULT.test(html) && (CHECK_PAGE.test(html) || lettersIn(visible(html)) < CUT_MIN);
// 여러 검색의 출력에서 가운데가 잘려 쪽의 수가 검색보다 적게 보이는 때: 보이는 쪽이 모두 확인 쪽이고, 잘린 뒤에도 결과나 글이 없는가
const CUT_OUT = /…\d+ (?:tokens|chars) truncated…/;
function cutBlind(shown, docs) {
  const tails = shown.split(CUT_OUT).slice(1).map((t) => t.replace(/^(?:(?!<(?:script|style)\b)[^])*?<\/(?:script|style)>/i, '')); // 잘린 자리가 스크립트 안이면 그 끝부터
  return tails.length > 0 && docs.length > 0 && !RESULT.test(shown) && docs.every((d) => CHECK_PAGE.test(d)) && tails.every((t) => lettersIn(visible(t)) < CUT_MIN);
}
// 그 명령이 낸 글에 검색 count 개의 결과가 하나도 보이지 않는가. 가릴 수 없으면 보인 것으로 둠
function isBlind(text, out, count) {
  if (out === undefined || ELSEWHERE.test(out)) return false;
  const shown = unescaped(out), docs = shown.split(/(?=<html\b)/i).slice(1), noted = shown.split('\n').filter((l) => l.indexOf(NO_RESULTS) === 0).length;
  const others = (text.match(ADDRESS) || []).some((u) => !SEARCH.test(u)); // 다른 쪽도 함께 받은 명령
  const bad = docs.filter((d) => (others ? CHECK_PAGE.test(d) && !RESULT.test(d) : withoutResults(d))).length;
  if (cutBlind(shown, docs)) return true;
  if (docs.length + noted) return bad + noted >= Math.max(count, 1) && (others || bad === docs.length);
  return !others && !shown.replace(WRAPPER, '').trim() && /^curl: \((?!23\))\d+\)/m.test(shown);
}
// 결과의 꼴도 검색 사이트가 아닌 주소도 없는 출력. 제목만 뽑은 것인지 아무것도 못 본 것인지 가릴 수 없음
const isBare = (out) => !RESULT.test(out || '') && !(unescaped(out || '').match(ADDRESS) || []).some((u) => !SEARCH.test(u) && !/^https?:\/\/[\w.-]*(?:google|gstatic|duckduckgo|bing|w3)\.\w+/i.test(u));
const isVague = (text, out) => !(text.match(ADDRESS) || []).some((u) => !SEARCH.test(u)) && isBare(out);

// 한 기록의 도구 호출을 차례대로: { calls: [{ at, id, text }], outs: 번호마다 { at, text, failed }, inner: Codex 의 코드 실행 안에서 돈 명령 [{ at, text, out }] }
function callsAndOutputs(rows) {
  const outs = new Map(), list = [], inner = [];
  rows.forEach((row, at) => {
    commandsOf(row).forEach((c) => list.push({ at, id: c.id, text: c.text }));
    outputs(row).forEach((o) => outs.set(o.id, { at, text: o.text, failed: Boolean(row.toolUseResult && row.toolUseResult.code >= 400) }));
    const parts = row.message && Array.isArray(row.message.content) ? row.message.content : [];
    parts.filter((c) => c.type === 'tool_result' && c.is_error).forEach((c) => outs.set(c.tool_use_id, { text: '', failed: true }));
  });
  rows.map((row) => (row.payload && row.payload.item) || {}).forEach((item, at) => { if (item.type === 'CommandExecution') inner.push({ at, text: [].concat(item.command || '').join(' '), out: item.aggregated_output || '' }); });
  return { calls: list, outs, inner };
}
// 쪽을 열었거나 열러 보낸 줄인가. 그 앞의 검색은 자료를 찾은 것임
const isPage = (url) => typeof url === 'string' && /^https?:/.test(url) && !SEARCH.test(url);
const fetchesPage = (text) => /\bgh (?:api|issue|pr|repo) /.test(text) || ((REQUESTS.test(text) || /\bfetch\b/.test(text)) && !PATCH.test(text) && (text.match(ADDRESS) || []).some(isPage));
function opensPage(row) {
  const action = (row.payload && row.payload.action) || {}, parts = row.message && Array.isArray(row.message.content) ? row.message.content : [];
  return isPage(action.url) || parts.some((c) => c.type === 'tool_use' && c.input && (isPage(c.input.url) || /^(?:Agent|Task)$/.test(c.name))) || /spawn_agent/.test((row.payload && row.payload.name) || '')
    || commandsOf(row).some((c) => fetchesPage(c.text));
}

// 파일로 받은 검색의 결과를 보았는가: 'unread'(읽은 명령이 없음), 'blocked'(읽었으나 결과가 없는 쪽), 'seen'
function savedState({ file, rest }, own, later, failed) {
  if (NOWHERE.test(file)) return 'unread';
  if (failed) return 'blocked';
  const readers = [{ text: rest, out: own }].concat(later()).filter((c) => readsFile(c.text, file));
  return !readers.length ? 'unread' : readers.every((c) => isBlind(c.text, c.out, 1)) ? 'blocked' : 'seen';
}
const isSearch = (text) => REQUESTS.test(text) && SEARCH.test(text);
// 셸 명령 하나의 검색들 [{ words, state, file }]. 주소를 코드로 만든 때를 보려고 그 명령의 글도 words 에 둠
function shellSearches(call, own, later) {
  const pieces = unescaped(call.text).split(CUT).filter(Boolean), failed = failuresOf(unescaped(call.text), own || '').some(lossOf); // 저장하지 못했으면 읽을 결과가 없음
  const saved = savedSearches(pieces).map((s) => ({ at: s.at, words: [s.query], file: NOWHERE.test(s.file) ? '' : s.file, state: savedState(s, own, later, failed) })).filter((s) => s.state !== 'seen');
  const left = saved.length ? pieces.filter((_, i) => !saved.some((s) => s.at === i)).join('\n') : call.text, queries = (left.match(ADDRESS) || []).flatMap(queriesOf);
  return isSearch(left) ? saved.concat({ words: queries.concat(left), state: isBlind(left, own, queries.length) ? 'blocked' : 'seen', vague: isVague(left, own) }) : saved;
}
// 코드가 확인 쪽을 받고 "결과 없음" 같은 제 글만 내면 그 글로는 가릴 수 없음. Codex 는 안에서 돈 명령의 원래 출력도 적으므로 그것으로 가림.
// 2026-12-29 macOS 의 세션(251mx)에서 이것을 본 검색으로 세어, 옳게 적은 "찾지 않음(확인 쪽)" 을 "찾지 못함" 으로 고치게 했음
const KEPT = 60000; // Codex 가 적는 원래 출력은 65536자를 넘으면 가운데가 잘림. 잘린 자리에 결과가 있었을 수 있으면 코드가 낸 글도 봄
function codeSearches(call, { outs, inner }, later) {
  const own = outs.get(call.id) || {}, asked = (c) => (c.text.match(ADDRESS) || []).flatMap(queriesOf), found = shellSearches(call, own.text, later);
  const ran = inner.filter((c) => c.at > call.at && c.at < own.at && isSearch(c.text)), blind = ran.filter((c) => isBlind(c.text, c.out, asked(c).length) && (c.out.length < KEPT || isBare(own.text)));
  if (!blind.length) return found;
  const blocked = { words: blind.flatMap(asked), state: 'blocked' }, rest = ran.filter((c) => !blind.includes(c)).flatMap(asked);
  return [blocked].concat(rest.length ? found.map((s) => (s.state === 'seen' ? Object.assign(s, { words: rest }) : s)) : { words: [call.text], state: 'blocked' });
}
// 줄 하나의 검색들. 검색 도구, 가져오기 도구로 연 검색 주소, 셸이나 코드로 연 검색 주소
function searchesOf(row, at, log, later) {
  const outs = log.outs;
  const action = (row.payload && row.payload.action) || {}, parts = row.message && Array.isArray(row.message.content) ? row.message.content : [], uses = parts.filter((c) => c.type === 'tool_use' && c.input);
  const state = (c) => ((outs.get(c.id) || {}).failed ? 'blocked' : 'seen'), visited = (url) => queriesOf(url).concat(url);
  return uses.filter((c) => /search/i.test(c.name) && c.name !== 'ToolSearch').map((c) => ({ words: [c.input.query], state: state(c) }))
    .concat(uses.filter((c) => c.name === 'WebFetch' && SEARCH.test(c.input.url)).map((c) => ({ words: visited(c.input.url), state: state(c), vague: isVague('', (outs.get(c.id) || {}).text) })))
    .concat(action.type === 'search' ? { words: [action.query].concat(action.queries), state: 'seen' } : action.type === 'open_page' && SEARCH.test(action.url) ? { words: visited(action.url), state: 'seen', vague: true } : [])
    .concat(commandsOf(row).filter((c) => isSearch(c.text)).flatMap((c) => codeSearches(Object.assign({ at }, c), log, later)));
}
// 이 대화의 검색. 기록을 찾지 못하면 null
//   words 결과까지 본 검색, counter 그 가운데 쪽을 하나라도 연 뒤의 것(그 앞의 것은 자료를 찾은 검색이라 관행의 반대 근거가 아님)
//   vague 는 words 가운데 결과를 정말 보았는지 기록으로 가릴 수 없는 것. 보았다고도 못 보았다고도 단정하지 않음
//   blocked 확인 쪽이나 오류만 온 것, unread 결과를 파일에만 두고 읽지 않은 것 [{ query, file }]. 버렸으면 file 은 빈 글
export function searchesIn(env) {
  const files = filesOf(env).map((file) => linesOf(file).map(parsed)), logs = files.map(callsAndOutputs), found = [], opened = files.length ? files[0].findIndex(opensPage) : -1;
  files.forEach((rows, n) => rows.forEach((row, at) => {
    const later = () => logs.flatMap((log, k) => log.calls.filter((c) => k !== n || c.at > at).map((c) => ({ text: unescaped(c.text), out: (log.outs.get(c.id) || {}).text })));
    searchesOf(row, at, logs[n], later).forEach((s) => found.push(Object.assign(s, { first: n === 0 && at <= opened })));
  }));
  const of = (test, seen = []) => Array.from(new Set(found.filter(test).flatMap((s) => s.words).filter((w) => typeof w === 'string' && /[\p{L}\p{N}]/u.test(w)))).filter((w) => !seen.includes(w));
  const words = of((s) => s.state === 'seen'), unread = new Map(found.filter((s) => s.state === 'unread').map((s) => [s.words[0], { query: s.words[0], file: s.file }]));
  words.forEach((w) => unread.delete(w));
  const clear = of((s) => s.state === 'seen' && !s.vague);
  return files.length ? { words, vague: words.filter((w) => !clear.includes(w)), counter: of((s) => s.state === 'seen' && !s.first), blocked: of((s) => s.state === 'blocked', words), unread: Array.from(unread.values()) } : null;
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
  const flat = (v) => (Array.isArray(v) ? v.map((x) => (x && (x.text || (x.tool_name && x.tool_name + '\n'))) || '').join('') : typeof v === 'string' ? parsed(v).output || v : (v && v.output) || '');
  return parts.filter((c) => c.type === 'tool_result').map((c) => ({ id: c.tool_use_id, text: String(flat(c.content)) }))
    .concat(p.call_id && p.output !== undefined ? { id: p.call_id, text: String(flat(p.output)) } : []);
}
// 이 대화에서 도구가 낸 글 [{ tool, input, out }]. Codex 의 코드 실행 안에서 돈 명령도 셈. Claude Code 의 하위 에이전트가 부른 것도 듦. 기록을 찾지 못하거나 읽지 못하면 null
export function toolOutputs(env) {
  const files = filesOf(env), named = new Map(), out = [];
  if (!files.length) return null;
  const add = (tool, input, text) => { if (text) out.push({ tool, input, out: text }); };
  try {
    files.forEach((file) => linesOf(file).filter((l) => /tool_use|tool_result|call|CommandExecution/.test(l)).map(parsed).forEach((row) => {
      const p = row.payload || {}, item = p.item || {}, parts = row.message && Array.isArray(row.message.content) ? row.message.content : [];
      parts.filter((c) => c.type === 'tool_use').forEach((c) => named.set(c.id, [c.name, unescaped(JSON.stringify(c.input))]));
      if (p.call_id && p.output === undefined) named.set(p.call_id, [p.name || '', unescaped(String(p.arguments || p.input || ''))]);
      outputs(row).filter((o) => named.has(o.id)).forEach((o) => add(...named.get(o.id), o.text));
      if (item.type === 'CommandExecution') add('exec_command', [].concat(item.command || '').join(' '), item.aggregated_output || '');
    }));
  } catch (e) { return null; }
  return out;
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
const visible = (html) => html.replace(BLOCKS, ' ').replace(/<[^<>]*(?:>|$)|&#?\w+;/g, ' ');
const lettersIn = (s) => (s.match(/\p{L}/gu) || []).length;
// 명령이 낸 글에 쪽의 본문이 있는가. 가릴 수 없으면 있다고 봄
export function hasBody(command, out) {
  const text = out.replace(WRAPPER, '');
  if (TO_FILE.test(command) || ELSEWHERE.test(out) || (!text.trim() && !/^curl: \(\d+\)/m.test(out))) return true;
  if (!/<(?:!doctype html|html|head|meta|script|body)\b/i.test(text)) {
    const headers = /^HTTP\/[\d.]+ \d{3}/m.test(text) ? text.replace(/^(?:HTTP\/|[\w-]+:).*$/gm, '') : text;
    return lettersIn(headers.replace(/https?:\/\/\S+|\b(?:text|application|image)\/[\w.+-]+|charset=\S+/gi, '')) >= PLAIN_MIN;
  }
  return lettersIn(visible(text)) >= (/<\/(?:html|body|main|article)\s*>/i.test(text) ? WHOLE_MIN : CUT_MIN);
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

// 저장하지 못한 까닭이 여럿이면 처음 것. curl 이 낸 것은 웹이 열렸음을 알려 주므로 셸이 낸 것보다 먼저 둠
const worse = (had, why) => (!had || (isUnsaved(why) && !isUnsaved(had)) ? why || had : had);
// 모르는 결과로 이미 아는 결과를 덮지 않음
const isNews = (result, page) => Boolean(result) && (result.indexOf(UNSURE) !== 0 || page.result === UNKNOWN);
// 줄들에서 연 쪽을 셈. parts 는 줄의 배열들
// asked.lost 는 저장하지 못한 까닭(검색 주소는 쪽이 아니라 결과에 나오지 않으므로 따로 둠), asked.fetched 는 fetch 로 받아 본 적이 있음, asked.raws 는 물음표 뒤까지 있는 주소
function pagesIn(parts, asked = new Map()) {
  const pages = new Map();
  Object.assign(asked, { shells: new Map(), raws: new Set() });
  const add = (raw, result, ok = false, answered = false) => {
    const url = clean(String(raw));
    asked.lost = worse(asked.lost, lossOf(result));
    if (!url) return;
    asked.raws.add(String(raw));
    const page = pages.get(url) || { url, raw: rawOf(String(raw), url), result: UNKNOWN, ok: false, answered: false };
    if (!page.ok && isNews(result, page)) Object.assign(page, { result, ok });
    if (answered) page.answered = true;
    pages.set(url, page);
  };
  parts.forEach((lines) => lines.forEach((line) => readRow(line, asked, add)));
  return Array.from(pages.values());
}
// 다시 받을 때 칠 주소. 로그인 값이나 열쇠로 보이는 것이 들면 물음표 뒤를 뺀 것
const rawOf = (raw, url) => (/^https?:\/\/[^/?#]*@|[?&][^=&]*(?:key|token|secret|pass|sig|auth|code|cred)[^=&]*=/i.test(raw) || /[^\x21-\x7e]|%(?![\da-f]{2})/i.test(raw) ? url : raw.replace(/[.,;:]+$|#.*$/g, ''));
// 긴 대화의 기록은 Node 가 글 하나로 만들 수 있는 길이(512MB)를 넘기도 함. 그때는 끝 부분만 읽음. 앞에서 잘린 줄은 JSON 이 아니라 세지 않음
const TAIL = 400 * 1024 * 1024;
function linesOf(file) {
  const size = fs.statSync(file).size;
  if (size <= TAIL) return fs.readFileSync(file, 'utf8').split('\n');
  const bytes = Buffer.alloc(TAIL), fd = fs.openSync(file, 'r');
  try { return bytes.toString('utf8', 0, fs.readSync(fd, bytes, 0, TAIL, size - TAIL)).split('\n').slice(1); } finally { fs.closeSync(fd); }
}

// [{ url, raw, result, ok, answered }]. answered 는 본문을 받지 못했어도 응답이 온 적이 있음. 기록을 찾지 못하면 null. mark 는 인터뷰 폴더의 이름이고, 그 이름이 처음 나온 줄부터 봄
export function openedPages(env, mark) {
  const files = filesOf(env);
  return files.length ? pagesIn(linesSince(files, mark)) : null;
}
// 연 주소를 물음표 뒤까지 그대로. law.go.kr 은 법의 이름이 거기 있음. 견주기에만 쓰고 싣지 않음. 기록을 찾지 못하면 null
export function rawAddresses(env) {
  const files = filesOf(env), asked = new Map();
  if (!files.length) return null;
  pagesIn(files.map(linesOf), asked);
  return Array.from(asked.raws);
}
// 하위 에이전트의 것을 뺀, 이 세션이 스스로 연 쪽. 꼴은 openedPages 와 같음. 기록을 찾지 못하면 빈 배열
export const ownPages = (env, mark) => pagesIn(linesSince(filesOf(env).slice(0, 1), mark));
// { why: 받은 것(검색 포함)을 저장하지 못한 까닭 하나. 없으면 빈 글, fetched: fetch 로 받아 본 적이 있음 }
export function unsavedIn(env, mark) {
  const asked = new Map();
  pagesIn(linesSince(filesOf(env), mark), asked);
  return { why: asked.lost || '', fetched: Boolean(asked.fetched) };
}
const linesSince = (files, mark) => files.map((file, i) => {
  const lines = linesOf(file), at = i || !mark ? -1 : lines.findIndex((l) => l.indexOf(mark) >= 0);
  return lines.slice(Math.max(at, 0));
});

// WebFetch 로 연 쪽과 받은 결과를 차례대로 [{ url, result }]. mark 가 나온 기록에서 그 줄부터만 보아, 같은 대화의 다른 일이 섞이지 않음. 기록을 찾지 못하면 빈 배열
export function webFetched(env, mark) {
  return filesOf(env).flatMap((file) => {
    const lines = linesOf(file), at = lines.findIndex((l) => l.indexOf(mark) >= 0), asked = new Map(), out = [];
    if (at >= 0) lines.slice(at).filter((l) => /WebFetch|tool_result/.test(l)).forEach((l) => webFetch(parsed(l), asked, (url, result) => { if (result) out.push({ url: String(url), result }); }));
    return out;
  });
}

// 열었으나 본문을 한 번도 받지 못한 주소(물음표 뒤까지). 머리말이나 응답 코드, 앞부분만 받은 것. 기록을 찾지 못하면 빈 배열
export function bodilessPages(env, mark) {
  const seen = new Map(), asked = Object.assign(new Map(), { fetches: new Map() });
  const add = (raw, has) => { const url = String(raw).replace(/[.,;:]+$/, ''); seen.set(url, has || seen.get(url) === true); };
  linesSince(filesOf(env), mark).forEach((lines) => lines.forEach((line) => bodyRow(line, asked, add)));
  return Array.from(seen).filter(([, has]) => !has).map(([url]) => url);
}

// 적은 파일 가운데 이 대화에서 읽은 자취가 없는 것. 이름이 명령에 나오거나(own 을 다루는 명령은 뺌) 그 글의 한 줄이라도 기록에 보이면 읽은 것으로 봄. 기록이 없거나 견줄 줄이 없는 파일은 가리지 않음
export function unreadFiles(env, files, own) {
  const there = files.filter((f) => isFile(f) && fs.statSync(f).size < 1e6), logs = there.length ? filesOf(env) : [], flat = (s) => s.replace(/\\+[nrt]/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
  if (!logs.length) return [];
  const lines = logs.flatMap(linesOf), sent = lines.filter((l) => /tool_use|call/.test(l)).map(parsed).flatMap(commandsOf).map((c) => c.text).filter((t) => t.indexOf(own) < 0).join('\n');
  const left = there.filter((f) => sent.indexOf(f.split(/[\\/]/).pop()) < 0), text = left.length ? flat(lines.join('')) : '';
  return left.filter((f) => { const own = fs.readFileSync(f, 'utf8').split('\n').map(flat).filter((l) => l.length >= 12); return own.length > 0 && !own.some((l) => text.indexOf(l) >= 0); });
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
