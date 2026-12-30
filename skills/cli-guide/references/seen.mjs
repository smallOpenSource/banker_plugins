// 정상 줄과 실패 줄의 `글` 이 돌린 명령의 출력에 나온 적이 있는지. 출력이 아닌 것(명령, 경로, 파일 이름, 값, 누를 것)은 걸지 않음
import { readRuns, readSeen } from './record.mjs';
import { asWritten, expand, isBlank, REF } from './values.mjs';

const GAP = '\u0000', WORD = /[\w가-힣]/;
const PROGRAMS = 'git npm npx node python python3 pip docker kubectl curl ssh scp tar ls cd rm mkdir cat sudo systemctl java mvn gradle yarn pnpm make sh bash zsh powershell pwsh cmd'.split(' ');

// 색 글자를 떼고, 진행 표시(\r)는 다른 줄로 봄. 경로의 \ 와 / 는 같게 봄
const tidy = (s) => s.normalize('NFC').replace(/\\/g, '/').replace(/\s+/g, ' ').trim();
export const linesOf = (text) => text.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').split(/[\r\n]+/).map(tidy).filter(Boolean);

// 앞뒤가 다른 낱말에 붙어 있지 않은 자리
function findWord(line, part, from) {
  for (let at = line.indexOf(part, from); at >= 0; at = line.indexOf(part, at + 1)) {
    const glued = (a, b) => /\w/.test(a) && /\w/.test(b);
    if (!glued(line[at - 1] ?? '', part[0]) && !glued(part.at(-1), line[at + part.length] ?? '')) return at;
  }
  return -1;
}

function lineHas(line, parts) {
  let from = 0;
  for (const p of parts) {
    const at = parts.length === 1 ? findWord(line, p, 0) : line.indexOf(p, from);
    if (at < 0) return false;
    from = at + p.length;
  }
  return true;
}

// 바뀌는 자리({{이름}}, <이름>, ...)와 입력란의 기본값을 뺀 나머지 글
function partsOf(doc, code) {
  let s = code.replace(REF, GAP).replace(/<[^<>\n]+>|\u2026|\.{3}/g, GAP);
  for (const { value } of Object.values(doc.inputs)) if (!isBlank(value) && value.length > 1) for (let at = findWord(s, value, 0); at >= 0; at = findWord(s, value, at + 1)) s = s.slice(0, at) + GAP + s.slice(at + value.length);
  return s.split(GAP).map(tidy).filter(Boolean);
}

const NOT_SHOWN = /^\s*(?:줄|글|글자)?(?:이|가|은|는|도)?\s*(?:없|안 |아니|아닌|대신|말고)/;
// 누르거나 넣는 것
const ACTED = /^\s*(?:을|를|으로|로|이라고|라고)?\s*(?:단추|버튼|메뉴|탭|링크|입력란|키(?:를|\s)|누르|누름|눌|클릭|선택|고르|고른|고름|입력|넣|붙여|바꾸|바꾼|바꿔|지우|지운|저장|실행|돌리|돌린|돌림|설치)/;

// 명령, 옵션, 경로와 파일 이름, 변수 이름
function isName(doc, code, bodies) {
  if (/^(?:-|\$)|^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(code) || !/\s/.test(code) && (/[/\\]/.test(code) || /^[\w가-힣-]*\.[A-Za-z]\w{0,9}$/.test(code))) return true;
  if (bodies.some((b) => findWord(b, code, 0) >= 0)) return true;
  const [first] = code.split(/\s/), used = bodies.flatMap((b) => b.split(/[\n;|&(]+/).map((s) => s.trim().split(/\s/)[0]));
  return (PROGRAMS.includes(first) || used.includes(first)) && !/\b(?:ERR!|WARN|error|failed|not|cannot|version)\b/i.test(code);
}

const HAPPENS = /나오|나옴|나온|나면|뜨|뜸|보이|보임|오류|에러|실패|거절/, STARTS = /^(?::|$|\(|,|나 |와 |과 |이나 |또는|가 |이 |로 시작|으로 시작|처럼|같은|줄|오류)/;
const SHOWS = /^\s*(?:줄|글|오류)?(?:이|가)?\s*(?:나오|나옴|나온|뜨|뜸|보이|보임)/;

// 한 줄에서 출력이라고 적은 글. 정상 줄은 모두, 실패 줄은 할 일을 적기 전까지와 "나옴" 이 붙은 것
function shownIn(item) {
  const bare = item.replace(/\*\*/g, ''), good = /^정상/.test(bare), named = /^(?:실패|오류)[^:`]*:\s*/.exec(bare), text = named ? bare.slice(named[0].length) : bare;
  const codes = [...text.matchAll(/`([^`]+)`/g)].map((m) => ({ code: m[1].trim(), at: m.index, after: text.slice(m.index + m[0].length) }));
  const veiled = text.replace(/`[^`]+`/g, (m) => '_'.repeat(m.length)), end = veiled.search(/:(?=\s|$)|\.(?=\s|$)/), head = end < 0 ? text.length : end;
  const failing = named || HAPPENS.test(veiled.slice(0, head)) || codes[0]?.at === 0 && STARTS.test(codes[0].after.trimStart());
  return codes.filter(({ at, after }) => !NOT_SHOWN.test(after) && !ACTED.test(after) && (good || failing && at < head || SHOWS.test(after))).map((c) => c.code);
}

const NOT_YET = /확인 전/, live = (n) => n.t === 'cmd' && !['output', 'text'].includes(n.shell);

// 돌려주는 것: { line, code, parts } 목록. "확인 전" 이라고 적은 줄의 글은 그 단계에서 다시 나와도 뺌
function claims(doc) {
  const steps = doc.places.flatMap((p) => p.steps), out = [];
  const bodies = steps.flatMap((s) => s.nodes).filter((n) => n.t === 'cmd').flatMap((n) => [n.body, expand(doc, n.body)]);
  for (const { nodes: list } of steps) {
    const first = list.findIndex(live), said = first < 0 ? [] : list.slice(first).flatMap((n) => (n.t === 'ul' ? n.items.map((text, i) => ({ text, line: n.line + i })) : []));
    const marked = new Set(said.filter((x) => NOT_YET.test(x.text)).flatMap((x) => shownIn(x.text)));
    for (const { text, line } of said) for (const code of NOT_YET.test(text) ? [] : shownIn(text)) {
      const parts = partsOf(doc, code);
      if (marked.has(code) || isName(doc, code, bodies) || parts.join('').split('').filter((c) => WORD.test(c)).length < 2) continue;
      out.push({ line, code, parts });
    }
  }
  return out;
}

const TODO = 'run 으로 내어 보거나(다른 곳에서 봤으면 note --seen), 그 글을 따로 떼어 "정상(예상, 확인 전): " 이나 "실패(예상, 확인 전): " 으로 적음. 돌릴 때마다 바뀌는 부분은 <이름> 으로 적음';

export function checkSeen(doc, add) {
  const said = claims(doc), runs = readRuns(doc.dir), { lines, keys } = readSeen(doc.dir, linesOf);
  if (!said.length) return;
  if (!keys.size && !Object.keys(runs).length) { add('warn', '', `돌린 기록이 없어 정상과 실패의 글 ${said.length}개를 출력과 견주지 못함. run 으로 돌림`); return; }
  // 줄이 접힌 출력도 봄
  const whole = lines.join(' '), lost = Object.entries(runs).some(([k, r]) => r.seen && !keys.has(k));
  for (const { line, code, parts } of said) {
    if (lines.some((s) => lineHas(s, parts)) || parts.length === 1 && lineHas(whole, parts)) continue;
    add(lost ? 'warn' : 'error', line, lost ? `출력 기록(run/seen)이 지워져 견주지 못한 글: \`${asWritten(doc, code)}\`. 명령을 다시 돌림` : `출력에 나온 적이 없는 글: \`${asWritten(doc, code)}\`. ${TODO}`);
  }
}
