// 명령 색칠. 글자는 하나도 바꾸지 않음: 나온 조각을 이으면 받은 글과 같음
import { esc } from './common.mjs';

const set = (s) => new Set(s.split(' '));
const LANG = {
  bash: {
    vars: /\$\{[^}\s]*\}|\$\w+|\$[?!#@*$-]|%\{\w+\}/g, quotes: `"'`, skip: '\\', cont: /\\$/, comment: /^#/, flag: /^-/,
    op: /^(?:&&|\|\||\$\(|[&|<>();])/, word: /^[^\s"'()&|<>;]+/,
    key: set('if then elif else fi for while until in do done case esac ! function'), opens: set('if then elif else while until do !'),
  },
  cmd: {
    vars: /%~?[A-Za-z_]\w*(?::[^%\s]*)?%|%\{\w+\}|%%?~?\w*[a-zA-Z](?!\w)|%\d/g, quotes: '"', cont: /\^$/, comment: /^(?:rem\b|::)/i, flag: /^(?:-|\/[a-z?]+(?::\S*)?$)/i,
    op: /^(?:&&|\|\||==|\('|'\)|[&|<>()@])/, word: /^(?:(?!==|'\))[^\s"&|<>()])+/,
    key: set('if not exist defined for in do else call'), opens: set('do else call'),
  },
  powershell: {
    vars: /\$\{[^}]*\}|\$[\w:]+/g, quotes: `"'`, skip: '`', cont: /`$/, comment: /^#/, flag: /^-/,
    op: /^(?:&&|\|\||\$\(|@\(|[&|<>();{}])/, word: /^[^\s"'()&|<>;{}]+/,
    key: set('if else elseif foreach for while in function try catch finally'), opens: set('else try finally'),
  },
};
const SUB = set('git npm pnpm yarn docker podman kubectl systemctl helm go cargo pip brew dnf yum apt gh dotnet');
const PASS = set('sudo nohup exec time env nice');
const fresh = () => ({ cmd: true, sub: false, base: '', need: 0, value: false, quote: '', doc: '', assign: false });
const NEXT = /^(?:&&|\|\||\$\(|@\(|\('|[&|(;@{])$/;

function closeAt(r, from, q, skip) {
  let end = from;
  while (end < r.length && r[end] !== q) end += r[end] === skip ? 2 : 1;
  return end;
}

class Line {
  constructor(text, lang, st, plain) { Object.assign(this, { text, L: LANG[lang], lang, st, plain, i: 0, out: '' }); }

  put(cls, t) {
    const span = (c, s) => (s && c ? `<span class="${c}">${esc(s)}</span>` : esc(s));
    let at = 0;
    if (cls !== 'cm') {
      for (const m of t.matchAll(this.L.vars)) { this.out += span(cls, t.slice(at, m.index)) + span('v', m[0]); at = m.index + m[0].length; }
    }
    this.out += span(cls, t.slice(at));
    this.i += t.length;
  }

  run() {
    while (this.i < this.text.length) this.token(this.text.slice(this.i));
    return this.out;
  }

  token(r) {
    const st = this.st, gap = /^\s+/.exec(r);
    if (st.quote) return this.quote(r, 0);
    if (gap) { st.assign = false; return this.put('', gap[0]); }
    if ((this.lang !== 'cmd' || st.cmd) && this.L.comment.test(r)) return this.put('cm', r);
    if (this.L.quotes.includes(r[0])) { st.quote = r[0]; return this.quote(r, 1); }
    const op = this.L.op.exec(r);
    if (op) return this.operator(op[0]);
    return this.word((this.L.word.exec(r) ?? [r[0]])[0]);
  }

  // 닫는 따옴표가 이 줄에 없으면 다음 줄로 이어짐
  quote(r, from) {
    const st = this.st, end = closeAt(r, from, st.quote, st.quote === '"' ? this.L.skip : '');
    if (end < r.length) st.quote = '';
    this.put(st.cmd && !st.assign ? 'c' : 's', r.slice(0, end + 1));
    if (!st.quote && !st.assign) this.spent();
  }

  // 명령이나 인자 하나를 지남. cmd 의 if exist X 뒤에는 다시 명령이 옴
  spent() {
    const st = this.st;
    st.cmd = st.need > 0 && --st.need === 0;
    st.sub = false;
  }

  operator(t) {
    this.put('o', t);
    if (NEXT.test(t)) Object.assign(this.st, { cmd: true, sub: false, base: '' });
    else if (t === '==') Object.assign(this.st, { cmd: false, need: 1 });
    else if (t === ')') this.st.after = true;
  }

  keyword(t, low) {
    const st = this.st;
    if (!this.L.key.has(low) || !(st.cmd || st.after)) return false;
    this.put('k', t);
    st.cmd = this.L.opens.has(low);
    st.after = !st.cmd;
    st.need = low === 'exist' || low === 'defined' ? 1 : 0;
    return true;
  }

  word(t) {
    const st = this.st, seen = this.plain(t), low = seen.toLowerCase();
    if (this.keyword(t, low)) return;
    if (!st.cmd && t !== '--' && this.L.flag.test(low)) { this.put('f', t); st.value = st.base === 'git' && t === '-c'; return; }
    if (st.cmd) { this.command(t, low); return; }
    if (st.value) { st.value = false; this.put('', t); return; }
    if (st.sub) { st.sub = false; this.put('b', t); return; }
    this.put(/^(?:[a-z]+:\/\/|[A-Za-z]:\\|\.{0,2}\/)/.test(seen) ? 'u' : '', t);
    this.spent();
  }

  command(t, low) {
    if (this.lang !== 'cmd' && /^\$?\w+=/.test(low)) { this.put('v', t); this.st.assign = true; return; }
    this.put('c', t);
    if (PASS.has(low)) return;
    const base = low.split(/[\\/]/).pop();
    Object.assign(this.st, { cmd: false, after: false, base, sub: SUB.has(base) });
  }
}

const HERE_DOC = { bash: /(?<!<)<<-?\s*\\?(["']?)([\w.-]+)\1/, powershell: /@(["'])$/ };

function closing(text, lang) {
  const m = HERE_DOC[lang]?.exec(text);
  if (!m) return '';
  return lang === 'bash' ? m[2] : `${m[1]}@`;
}

function oneLine(text, lang, st, plain) {
  if (st.doc) {
    if (text.trim() !== st.doc) return `<span class="s">${esc(text)}</span>`;
    Object.assign(st, fresh());
    return `<span class="k">${esc(text)}</span>`;
  }
  const doc = closing(text, lang), out = new Line(text, lang, st, plain).run();
  if (doc) Object.assign(st, fresh(), { doc });
  else if (!st.quote && !LANG[lang].cont.test(text)) Object.assign(st, fresh(), { after: false });
  return out;
}

// plain: 입력란 자리 글자를 기본값으로 푸는 함수. 종류를 가릴 때만 씀
export function highlight(body, lang, plain = (t) => t) {
  const st = fresh();
  const rows = body.split('\n').map((x) => (LANG[lang] ? oneLine(x, lang, st, plain) : esc(x)));
  return rows.length > 1 ? rows.map((x) => `<span class="ln">${x}</span>`).join('\n') : rows[0];
}
