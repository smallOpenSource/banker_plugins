// 사용자가 정말 한 말과, 본문을 받으려 했으나 받지 못한 주소, 손으로 지운 lfm 의 작업 폴더를 런타임이 남긴 세션 기록에서, 부른 ultra-chain 의 건너뜀을 그 장부에서 읽음. 의존성 없음, Node 16.7 이상
// 모델이 바꿔 쓴 말이 사용자의 말로 확정 글에 실린 세션이 있어 둠. 기록의 자리는 web-log.mjs 와 같고, 하위 에이전트의 기록은 보지 않음
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DAYS = 3;
const ADDRESS = /https?:\/\/[^\s"'`\\<>(){}[\]|]+/g;
// 연결이나 전송이 안 된 curl. 23 은 head 가 먼저 닫은 것이라 해당하지 않고, 받은 것을 저장하지 못한 것도 연결은 된 것임
const CURL_ERROR = /^curl: \((?!23\))\d+\)(?! Fail(?:ure|ed) writing)/m;
// lfm 의 fetch 도 같은 줄을 냄
const FAILED = /\[받지 못함\] (https?:\/\/[^\s"\\]+?): /g;
// 런타임이 사용자 자리에 넣는 글: 환경 설명, 스킬 글, 저장소 지침, 뒤에서 돈 일의 알림
const INSERTED = /^\s*(?:<(?!command-)[a-z][\w-]*>|# AGENTS\.md)/i;
const ASKS = ['AskUserQuestion', 'request_user_input'];

const listDir = (dir) => { try { return fs.readdirSync(dir); } catch (e) { return []; } };
const isFile = (file) => { try { return fs.statSync(file).isFile(); } catch (e) { return false; } };
const numbered = (dir) => listDir(dir).filter((n) => /^\d+$/.test(n)).sort().reverse().map((n) => path.join(dir, n));

function filesOf(env) {
  const claude = path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
  const codex = path.join(env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions');
  const days = env.CODEX_THREAD_ID ? numbered(codex).flatMap(numbered).flatMap(numbered).slice(0, DAYS) : [];
  return days.flatMap((d) => listDir(d).filter((n) => n.endsWith('-' + env.CODEX_THREAD_ID + '.jsonl')).map((n) => path.join(d, n)))
    .concat(env.CLAUDE_CODE_SESSION_ID ? listDir(claude).map((p) => path.join(claude, p, env.CLAUDE_CODE_SESSION_ID + '.jsonl')).filter(isFile).slice(0, 1) : []);
}
function parsed(line) { try { return JSON.parse(line) || {}; } catch (e) { return {}; } }
const textOf = (v) => (typeof v === 'string' ? v : Array.isArray(v) ? v.map((c) => (c && typeof c.text === 'string' ? c.text : '')).filter(Boolean).join('\n') : '');

// asked 는 사용자에게 묻는 도구를 부른 번호. 그 답도 사용자의 말임
function claudeWords(row, asked) {
  if (row.isSidechain || row.isMeta || row.isCompactSummary) return [];
  const a = row.attachment || {}, content = row.message && row.message.content, parts = Array.isArray(content) ? content : [];
  if (row.type === 'attachment') return a.type === 'queued_command' && a.commandMode !== 'task-notification' ? [textOf(a.prompt)] : [];
  parts.filter((c) => c.type === 'tool_use' && ASKS.indexOf(c.name) >= 0).forEach((c) => asked.add(c.id));
  if (row.type !== 'user') return [];
  const results = parts.filter((c) => c.type === 'tool_result');
  return results.length ? results.filter((c) => asked.has(c.tool_use_id) || /^The user doesn't want to/.test(textOf(c.content))).map((c) => textOf(c.content)) : [textOf(content)];
}
function codexWords(p, asked) {
  if (p.type === 'function_call' && ASKS.indexOf(p.name) >= 0) asked.add(p.call_id);
  if (p.type === 'function_call_output' && asked.has(p.call_id)) return [textOf(p.output)];
  return p.type === 'message' && p.role === 'user' ? (Array.isArray(p.content) ? p.content : []).map((c) => textOf([c])) : [];
}

// 이 대화에서 사용자가 한 말을 차례대로. 기록이 없거나 말을 하나도 읽지 못했으면 null
export function userWords(env) {
  const asked = new Set();
  const said = filesOf(env).flatMap((file) => fs.readFileSync(file, 'utf8').split('\n')).map(parsed)
    .flatMap((row) => (row.payload ? codexWords(row.payload, asked) : claudeWords(row, asked))).filter((s) => s.trim() && !INSERTED.test(s))
    .map((s) => s.replace(/<command-(?:name|message)>[^<]*<\/command-(?:name|message)>|<\/?command-args>/g, '').trim());
  return said.length ? said : null;
}
// 도구를 부른 명령과 그 결과를 번호로 이음. [번호, 글]
function commands(row) {
  const p = row.payload || {}, parts = row.message && Array.isArray(row.message.content) ? row.message.content : [];
  const flat = (v) => (typeof v === 'string' ? parsed(v).output || v : textOf(v));
  return {
    sent: parts.filter((c) => c.type === 'tool_use' && c.input).map((c) => [c.id, c.input.command]).concat(p.call_id ? [[p.call_id, p.arguments || p.input]] : []).filter((x) => typeof x[1] === 'string'),
    got: parts.filter((c) => c.type === 'tool_result').map((c) => [c.tool_use_id, textOf(c.content)]).concat(p.call_id && p.output !== undefined ? [[p.call_id, String(flat(p.output))]] : [])
  };
}
// fetch 로 받아 봤거나 curl 이 연결하지 못해, 본문을 받으려 했으나 받지 못한 주소
export function failedFetches(env) {
  const asked = new Map(), out = new Set();
  filesOf(env).flatMap((file) => fs.readFileSync(file, 'utf8').split('\n')).filter((l) => /http|tool_result|output/.test(l)).map(parsed).map(commands).forEach(({ sent, got }) => {
    sent.forEach(([id, text]) => asked.set(id, text));
    got.forEach(([id, text]) => {
      for (const m of text.matchAll(FAILED)) out.add(m[1]);
      if (CURL_ERROR.test(text)) (String(asked.get(id) || '').match(ADDRESS) || []).forEach((url) => out.add(url));
    });
  });
  return Array.from(out);
}
// lfm 의 작업 폴더를 그 스크립트의 clean 이 아니라 셸로 지웠는지. clean 이 지운 폴더가 하나라도 있으면 false, 지운 일이 없으면 null
const REMOVED = /(?:\brm\s|\brmdir\s|\brd\s|Remove-Item\b)[^\n;&|]*?banker-lfm-\w/, CLEANED = /임시 폴더를 지(?:움|우지 못함)[^\n]*banker-lfm-\w/;
export function droppedLfm(env) {
  const all = filesOf(env).flatMap((file) => fs.readFileSync(file, 'utf8').split('\n')).filter((l) => l.indexOf('banker-lfm-') >= 0).map(parsed).map(commands);
  if (all.some((c) => c.got.some((x) => CLEANED.test(x[1])))) return false;
  return all.some((c) => c.sent.some((x) => REMOVED.test(x[1]))) || null;
}
// lfm 의 검사가 결과를 낸 자취가 있는지. 기록이 없으면 null. new 와 clean 만 하고 손으로 적은 M-1~M-4 가 lfm 의 결과로 실린 세션이 있음(274w).
// 표지 바로 뒤의 첫 줄로 봄. lfm 의 결과 파일도 같은 줄로 시작하지만, 이 대화에서 lfm 을 했으면 그것은 검사 전의 것일 수 있어 세지 않음. 하위 에이전트가 한 lfm 도 셈
const GAVE = /\[(?:보낼|넘길) 글\]\r?\n(?:\s*\d+[\t→])?(?:# *)?전문가 작업 방식: *[^\s<]/, KEPT = /(?:^|\n)(?:\s*\d+[\t→])?# *전문가 작업 방식: *[^\s<]/;
const CHECKS = /lfm-report\.mjs["']?\s+(?:check|finish)\b/, CUT_HEAD = /<persisted-output>|\[(?:보낼|넘길) 글 끝\]/, HEAD = /\[(?:보낼|넘길) 글\]/;
export function lfmGave(env) {
  const main = filesOf(env), subs = main.map((f) => path.join(f.slice(0, -'.jsonl'.length), 'subagents')).flatMap((d) => listDir(d).filter((n) => n.endsWith('.jsonl')).map((n) => path.join(d, n)));
  if (!main.length) return null;
  const lines = main.concat(subs).flatMap((file) => fs.readFileSync(file, 'utf8').split('\n')), checks = new Set(), out = [];
  lines.filter((l) => /전문가 작업 방식|lfm-report|(?:보낼|넘길) 글|persisted-output/.test(l)).map(parsed).map(commands).forEach(({ sent, got }) => {
    sent.filter((x) => CHECKS.test(x[1].replace(/\\+(?=["'])/g, ''))).forEach((x) => checks.add(x[0]));
    got.forEach(([id, text]) => out.push({ checked: checks.has(id), text: String(text).replace(/\\n/g, '\n') }));
  });
  const began = lines.some((l) => /banker-lfm-\w/.test(l));
  // 앞이 잘려 표지가 보이지 않는 검사의 출력은 낸 것으로 봄
  return out.some(({ checked, text }) => GAVE.test(text) || (checked && CUT_HEAD.test(text) && !HEAD.test(text)) || (!began && KEPT.test(text)));
}

// ---------- 부른 ultra-chain ----------

const readText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { return ''; } };
const ENDED = ['done', 'failed', 'skipped', 'stopped'];
// 이 실행 폴더가 사용자의 --skip=research 로 앞 조사를 건너뛰고 지금 인터뷰를 하는 중인지. 부른 쪽의 말이 아니라 장부의 기록으로 봄.
// 장부가 사용자의 말에서 찾지 못했다고 적은 플래그(asked.loose 에 said 가 없음)와, 사용자가 빼라고 하지 않은 건너뜀(unasked)은 해당하지 않음
export function skipsResearch(run) {
  const meta = parsed(readText(path.join(run, 'run.json'))), events = readText(path.join(run, 'events.jsonl')).split('\n').map(parsed);
  const last = (stage) => events.filter((e) => e.stage === stage && e.status !== 'note').pop() || {}, research = last('research');
  const loose = ((meta.asked || {}).loose || []).some((f) => !f.said && /^--skip\b.*\bresearch\b/.test(f.flag));
  return (meta.skip || []).indexOf('research') >= 0 && !loose && research.status === 'skipped' && !research.unasked && ENDED.indexOf(last('interview').status) < 0;
}
// 이 세션이 마지막으로 적은 ultra-chain 실행이 그런 실행이면 그 폴더, 아니면 빈 글. 부르며 --chain 을 빠뜨린 세션이 있어 둠. 장부가 세션을 적는 Claude Code 에서만 찾음
export function skippingRun(env, cwd) {
  const up = [], me = env.CLAUDE_CODE_SESSION_ID;
  for (let d = path.resolve(cwd); me && d !== up[up.length - 1]; d = path.dirname(d)) up.push(d);
  const bases = Array.from(new Set([env.CLAUDE_PROJECT_DIR].concat(up).filter(Boolean).map((d) => path.join(d, '.omc', 'ultra-chain'))));
  const mine = bases.flatMap((base) => listDir(base).map((name) => path.join(base, name))).map((run) => ({ run, turn: parsed(readText(path.join(run, '.turn.json'))) })).filter((r) => me && r.turn.session === me);
  const [last] = mine.sort((a, b) => (b.turn.at || 0) - (a.turn.at || 0));
  return last && skipsResearch(last.run) ? last.run : '';
}
