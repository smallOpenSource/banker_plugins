// 명령 안에서 글자마다 어느 따옴표 안인지. 여러 줄 따옴표를 이어 보고, heredoc 과 here-string 의 본문과 $( ) 와 백틱 치환은 따로 봄
const HEREDOC = /(?<!<)<<-?[ \t]*\\?(['"]?)([\w.-]+)\1[^\n]*\n([\s\S]*?)\n[ \t]*\2(?=\n|$)/g, HERESTRING = /@(["'])[ \t]*\n[\s\S]*?\n\1@|<#[\s\S]*?#>/g;
// 본문을 셸이 실행하는 heredoc 의 첫 줄
const RUNS = /(?:^|[;&|(\s])(?:ssh|(?:ba|z)?sh)(?=\s)|\.sh\b/;

// 돌려주는 것: { from, to, runs } 목록
function hereRanges(body, shell) {
  const re = shell === 'bash' ? HEREDOC : shell === 'powershell' ? HERESTRING : null, out = [];
  for (const m of re ? body.matchAll(re) : []) {
    const from = m[0].startsWith('<#') ? m.index : m.index + m[0].indexOf('\n') + 1;
    const first = body.slice(body.lastIndexOf('\n', m.index) + 1, from);
    out.push({ from, to: m.index + m[0].length, runs: shell === 'bash' && RUNS.test(first) });
  }
  return out;
}

// 파일이나 글로 들어가는 본문을 뺀 나머지
export function withoutHere(body, shell) {
  let s = body;
  for (const { from, to, runs } of hereRanges(body, shell).reverse()) if (!runs) s = s.slice(0, from) + s.slice(to);
  return s;
}

const ESCAPE = { bash: '\\', powershell: '`' };

// 따옴표 밖에서 글자 하나를 만났을 때. cmd 와 text 에는 작은따옴표와 # 주석이 없음
function opens(c, prev, shell) {
  if (c === '"') return c;
  if (!ESCAPE[shell]) return '';
  if (c === "'") return c;
  return c === '#' && /^\s?$/.test(prev) ? '#' : '';
}

// '"' 은 작은따옴표 안의 큰따옴표("'\"")와 다름
function step(state, c, prev, shell) {
  if (!state) return opens(c, prev, shell);
  if (state[0] === "'" && c === '"' && prev !== '\\') return state === "'" ? "'\"" : "'";
  return c === (state === '#' ? '\n' : state[0]) ? '' : state;
}

// 치환($( ) 와 bash 의 백틱) 안은 따옴표 밖에서 새로 시작하고, 끝나면 바깥 따옴표로 돌아옴.
// 작은따옴표 안의 글은 안쪽 셸이 읽으므로 그 안의 치환도 같은 방식으로 봄. base 가 그때의 "따옴표 밖"
class Nest {
  constructor(shell) { Object.assign(this, { shell, stack: [] }); }

  get from() { return this.stack.at(-1)?.from ?? 0; }

  leave() { return this.stack.pop().state; }

  enter(state, close, from) {
    this.stack.push({ state, close, from, depth: 0, base: state[0] === "'" ? "'" : '' });
    return this.stack.at(-1).base;
  }

  // 치환을 열거나 닫는 글자면 새 상태, 아니면 null
  turn(state, c, before, at) {
    const top = this.stack.at(-1);
    if (!ESCAPE[this.shell] || state === '#') return null;
    if (c === '`' && this.shell === 'bash') return top?.close === c ? this.leave() : this.enter(state, c, at + 1);
    if (c === '(' && before === '$') return this.enter(state, ')', at + 1);
    if (!top || state !== top.base || top.close !== ')') return null;
    if (c === ')' && top.depth === 0) return this.leave();
    top.depth += { '(': 1, ')': -1 }[c] ?? 0;
    return null;
  }

  // 작은따옴표가 닫히면 그 안에서 열린 치환도 끝남
  shut() { while (this.stack.at(-1)?.base) this.stack.pop(); }

  next(state, c, before, at) {
    const turned = this.turn(state, c, before, at);
    if (turned !== null) return turned;
    const to = step(state, c, before, this.shell);
    if (state[0] === "'" && !to) this.shut();
    return to;
  }
}

// 돌려주는 것: { states, froms }. states 는 자리마다 '' | '"' | "'" | "'\"" | '#' | 'here', froms 는 그 자리가 든 치환의 첫 자리(없으면 0)
export function scan(body, shell) {
  const states = [], froms = [], here = hereRanges(body, shell), nest = new Nest(shell);
  let state = '', before = '';
  const add = (s, from) => { states.push(s); froms.push(from); };
  for (let i = 0; i < body.length; i++) {
    const range = here.find(({ from, to }) => i >= from && i < to);
    if (range) {
      const inner = range.runs ? scan(body.slice(i, range.to), shell) : null;
      for (let k = i; k < range.to; k++) add(inner ? inner.states[k - i] : 'here', inner ? inner.froms[k - i] + i : i);
      i = range.to - 1;
      state = before = '';
      continue;
    }
    add(state, nest.from);
    if (body[i] === ESCAPE[shell] && state[0] !== "'" && i + 1 < body.length) { i++; add(state, nest.from); before = ESCAPE[shell]; continue; }
    state = nest.next(state, body[i], before, i);
    before = body[i];
  }
  return { states, froms };
}

export const quoteStates = (body, shell) => scan(body, shell).states;

// 앞에 붙는 것(sudo -u 이름, 변수=값)과 컨테이너 안에서 셸을 부르는 꼴까지. 낱말 ssh 를 아무 데서나 찾으면 grep ssh 도 걸림
const INNER = /^\s*(?:(?:sudo|nohup|time|exec|env)\s+(?:-[ugCDhpRTU]\s+\S+\s+|-\S+\s+)*|\w+=\S*\s+)*(?:(?:\S*\/)?ssh|(?:(?:docker|podman|nerdctl|kubectl|oc)\b.*?\s(?:exec|run)\s.*?\s)?(?:\S*\/)?(?:ba|z|da)?sh\s+-\w*c|su\b.*\s-c|cmd(?:\.exe)?\s+\/c|(?:powershell|pwsh)\b.*\s-c\w*)\s/i;

// 바깥 큰따옴표의 글이 안쪽 셸로 넘어가는데, 값을 안에서 \" 로 한 번 더 감싸지 않음
export function reachesInner(body, { states, froms }, at) {
  const from = froms[at], bareAt = (i) => states[i] === '' && froms[i] === from;
  let outside = '', open = from;
  for (let i = from; i < at; i++) if (bareAt(i)) { outside += body[i]; open = i; }
  const command = outside.split(/;|&&|\|\|?|(?<!\\)\n/).at(-1);
  return INNER.test(command) && (body.slice(open, at).match(/\\"/g) ?? []).length % 2 === 0;
}
