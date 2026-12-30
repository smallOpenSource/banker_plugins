// 명령 안에서 글자마다 어느 따옴표 안인지. 여러 줄 따옴표를 이어 보고, heredoc 과 here-string 의 본문은 따로 봄
const HEREDOC = /<<-?[ \t]*(['"]?)(\w+)\1[^\n]*\n([\s\S]*?)\n[ \t]*\2(?=\n|$)/g, HERESTRING = /@(["'])[ \t]*\n[\s\S]*?\n\1@|<#[\s\S]*?#>/g;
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

// 돌려주는 것: 자리마다 '' | '"' | "'" | "'\"" | '#' | 'here'
export function quoteStates(body, shell) {
  const out = [], here = hereRanges(body, shell);
  let state = '';
  for (let i = 0; i < body.length; i++) {
    const range = here.find(({ from, to }) => i >= from && i < to);
    if (range) {
      const text = body.slice(i, range.to);
      out.push(...(range.runs ? quoteStates(text, shell) : Array(text.length).fill('here')));
      i = range.to - 1;
      state = '';
      continue;
    }
    out[i] = state;
    if (body[i] === ESCAPE[shell] && state[0] !== "'" && i + 1 < body.length) { out[++i] = state; continue; }
    state = step(state, body[i], body[i - 1] ?? '', shell);
  }
  return out;
}
