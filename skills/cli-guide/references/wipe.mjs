// run 이 돌리기 전에, 명령이 지우는 자리가 시험용인지 봄. 알려진 꼴만 찾고, 자리를 가리기 어려우면 막는 쪽으로 정함
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scan } from './quotes.mjs';

const WIN = process.platform === 'win32', FAMILY = { ps1: 'powershell', cmd: 'cmd', sh: 'bash' };
// 폴더 이름(/srv/rm)은 빼고, /bin/rm 과 \rm 은 봄. cmd 는 rd/s 처럼 붙여 쓰기도 함
const WORD = '(?:(?<![\\w.$%/\\\\-])|(?<=/s?bin/)|(?<=(?:^|\\s)\\\\))';
const WIPE = {
  bash: new RegExp(`${WORD}(?:rm|rmdir|unlink|shred|del|rd)(?=\\s|["'])`, 'g'), cmd: new RegExp(`${WORD}(?:rm|rmdir|rd|del|erase)(?:\\.exe)?(?=[\\s/"])`, 'gi'),
  powershell: new RegExp(`${WORD}(?:rm|rmdir|rd|ri|del|erase|unlink|shred|Remove-Item)(?=\\s|["'])`, 'gi'),
};
const JOIN = { bash: /\\\n/g, cmd: /\^\n/g, powershell: /`\n/g };
// 자리를 인자로 받지 않거나 한꺼번에 지우는 것
const SWEEP = /\bfind\b[^\n]*\s-delete\b|\brsync\b[^\n]*\s--del(?:ete[\w-]*)?(?=\s|$)|\brobocopy\b[^\n]*\/(?:MIR|PURGE)\b|\bgit(?:\s+-[Cc]\s+\S+|\s+-\S+)*\s+clean\s|(?:\.|::)Delete\(|\brmtree\(|\brm(?:dir)?Sync\(/i;
// 파일이 아닌 것을 지우거나, git 기록에서 되살릴 수 있는 것
const OTHER_RM = /^\s*(?:sudo\s+)?(?:(?:docker|podman|nerdctl)(?:\s+(?:container|image|volume|network|compose))?|git|npm|pnpm|yarn)\s+$/;

// 링크를 풀어 봄. 없는 자리는 있는 데까지만 풂
function settled(p) {
  let head = p, tail = '';
  while (!fs.existsSync(head) && path.dirname(head) !== head) { tail = path.join(path.basename(head), tail); head = path.dirname(head); }
  try { head = fs.realpathSync.native(head); } catch { /* 못 읽는 자리는 준 그대로 */ }
  const full = path.join(head, tail).replace(/[/\\]+$/, '');
  return WIN ? full.toLowerCase() : full;
}

const isUnder = (p, dir) => p.startsWith(dir + path.sep);
const full = (p, home) => (/^~[/\\]/.test(p) ? path.join(home, p.slice(2)) : p);
const absolute = (p) => (WIN ? /^[a-z]:[/\\]/i.test(p) : p.startsWith('/'));

// 시험용 자리. temps 는 그 안만, given(--set 으로 준 경로)은 그 자리까지. 홈과 그 위, 맨 위 폴더는 준 것이어도 뺌
function places(set, home) {
  const temps = [os.tmpdir(), ...(WIN ? [] : ['/tmp'])].map(settled), top = settled(home);
  const given = (set ?? []).map((s) => full(s.slice(s.indexOf('=') + 1), home)).filter((p) => absolute(p) && !/(?:^|[/\\])\.\.(?:[/\\]|$)/.test(p)).map(settled)
    .filter((p) => p !== top && !isUnder(top, p) && (WIN || p.split('/').length > 2) && !temps.some((t) => p === t || isUnder(t, p)));
  return { temps, given };
}

const inside = (p, { temps, given }) => temps.some((t) => isUnder(p, t)) || given.some((g) => p === g || isUnder(p, g));

// 지울 자리 하나가 시험용인지. 끝 이름의 * 는 그 폴더가 시험용이면 됨
function safeTarget(raw, { shell, home, spots }) {
  const bareWord = raw.replace(/["']/g, ''), tilde = shell !== 'cmd' && /^~\//.test(raw);
  const p = tilde ? full(bareWord, home) : bareWord, glob = /[/\\][^/\\]*\*[^/\\]*$/.exec(p), base = glob ? p.slice(0, glob.index) : p;
  // 역슬래시와 .. 는 적힌 글에서 봄. ~ 를 풀면 Windows 의 홈에는 역슬래시가 들고 .. 는 사라짐
  if (shell === 'bash' && bareWord.includes('\\') || /(?:^|[/\\])\.\.(?:[/\\]|$)/.test(bareWord)) return false;
  if (!absolute(base) || /[$`%*?[\]{}!,^\n]/.test(base)) return false;
  return inside(settled(base), spots);
}

// 지우는 낱말 뒤의 자리들. 옵션과 출력 방향은 뺌
function targets(rest, states, shell) {
  let end = 0;
  while (end < rest.length && (states[end] !== '' || !/[;|\n()]/.test(rest[end]) && !(rest[end] === '&' && rest[end - 1] !== '>' && rest[end + 1] !== '>'))) end++;
  const args = rest.slice(0, end).replace(/(?:\d|&)?>{1,2}\s*(?:&\d|[^\s"']+)/g, ' ').replace(/\s-(?:ErrorAction|EA)\s+\w+/gi, ' ');
  const words = args.match(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g) ?? [], stop = words.indexOf('--');
  const option = shell === 'cmd' ? /^(?:\/[a-z](?::[\w-]*)?)+$/i : /^-/;
  return words.filter((w, i) => (stop >= 0 && i > stop) || !option.test(w));
}

// 파일에 넣을 본문과 주석은 돌지 않으므로 빈칸으로 바꿈
function liveText(body, shell) {
  const joined = body.replace(JOIN[shell], ' '), { states } = scan(joined, shell);
  return { states, live: joined.split('').map((c, i) => (c !== '\n' && /^(?:here|#)$/.test(states[i]) ? ' ' : c)).join('') };
}

// 따옴표 안은 안쪽 셸이나 다른 서버가, xargs 는 앞의 출력이 자리를 정하므로 가릴 수 없음
const FAR = /\b(?:xargs|ssh|find|docker|podman|nerdctl|kubectl)\b/;

// 돌려주는 것: 시험용이 아닌 자리를 지울 수 있는 줄. 없으면 빈 글
export function wipes(b, set, home = process.env.HOME || os.homedir()) {
  const shell = FAMILY[b.ext], { states, live } = liveText(b.text, shell), spots = places(set, home);
  const safe = (m) => {
    const before = live.slice(0, m.index).split(/[;|&\n(]/).at(-1), from = m.index + m[0].length;
    if (OTHER_RM.test(before)) return true;
    const list = states[m.index] || FAR.test(before) ? [] : targets(live.slice(from), states.slice(from), shell);
    return list.length > 0 && list.every((w) => safeTarget(w, { shell, home, spots }));
  };
  const bad = SWEEP.exec(live) ?? [...live.matchAll(WIPE[shell])].find((m) => !safe(m));
  return bad ? live.slice(live.lastIndexOf('\n', bad.index - 1) + 1).split('\n', 1)[0].trim() : '';
}
