// toml-read: a TOML text as plain objects, for settings-diff.mjs. It only reads. What it cannot read for sure throws, so
// that the caller says "could not read" and never compares a guess. Dates and numbers stay as they are written.
// (setup-bypass-permissions' codex-config.mjs edits single lines and does not read values.)

const ESCAPES = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\x1b', '"': '"', '\\': '\\' };
const DATE = String.raw`\d{4}-\d\d-\d\d(?:[Tt ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:[Zz]|[+-]\d\d:\d\d)?)?`;
const PLAIN = new RegExp(String.raw`(?:${DATE}|\d\d:\d\d(?::\d\d(?:\.\d+)?)?|true|false|[+-]?(?:inf|nan)|0x[0-9A-Fa-f_]+|0o[0-7_]+|0b[01_]+|[+-]?\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d[\d_]*)?)(?=[\s,\]}#]|$)`, 'y');
const isTable = (v) => typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Plain);

/** A number or a date, as it is written: 1.0 and 1 stay apart, and both stay apart from the string "1". */
class Plain { constructor(word) { this.word = word; } }

class Reader {
  constructor(text) { this.text = text; this.at = 0; }
  fail() { throw new SyntaxError(`TOML 을 읽지 못함(${this.text.slice(0, this.at).split('\n').length}번째 줄)`); }
  take(re) { re.lastIndex = this.at; const m = re.exec(this.text); if (m) this.at = re.lastIndex; return m; }
  skip(s) { if (!this.text.startsWith(s, this.at)) return false; this.at += s.length; return true; }
  need(s) { if (!this.skip(s)) this.fail(); }
  blank() { this.take(/[ \t]*/y); }
  gap() { this.take(/(?:\s|#[^\n]*)*/y); } // with line ends and comments
  endOfLine() { if (!this.take(/[ \t]*(?:#[^\n]*)?(?:\r?\n|$)/y)) this.fail(); }

  escape(many) {
    const m = this.take(/\\(?:([btnfre"\\])|x([0-9A-Fa-f]{2})|u([0-9A-Fa-f]{4})|U([0-9A-Fa-f]{8}))/y);
    if (m) return m[1] ? ESCAPES[m[1]] : String.fromCodePoint(parseInt(m[2] || m[3] || m[4], 16));
    if (many && this.take(/\\[ \t]*\r?\n\s*/y)) return '';
    return this.fail();
  }
  string() {
    const quote = this.text[this.at], many = this.skip(quote.repeat(3)), end = many ? quote.repeat(3) : quote;
    if (many) this.take(/\r?\n/y); else this.at += 1;
    for (let out = ''; ;) {
      const c = this.text[this.at];
      if (c === undefined || (!many && c === '\n')) this.fail();
      if (this.skip(end)) { while (many && this.skip(quote)) out += quote; return out; } // """a"""" ends with a quote of its own
      if (c === '\\' && quote === '"') out += this.escape(many);
      else { out += c; this.at += 1; }
    }
  }
  key() {
    const path = [];
    do {
      this.blank();
      path.push(/["']/.test(this.text[this.at] ?? '') ? this.string() : (this.take(/[\w-]+/y) || this.fail())[0]);
      this.blank();
    } while (this.skip('.'));
    return path;
  }
  list() {
    const out = [];
    for (this.need('['), this.gap(); !this.skip(']'); this.gap()) {
      out.push(this.value());
      this.gap();
      if (!this.skip(',')) { this.need(']'); return out; }
    }
    return out;
  }
  inline() {
    const out = Object.create(null);
    for (this.need('{'), this.gap(); !this.skip('}'); this.gap()) {
      this.pair(out);
      this.gap();
      if (!this.skip(',')) { this.need('}'); return out; }
    }
    return out;
  }
  value() {
    const c = this.text[this.at];
    if (c === '"' || c === "'") return this.string();
    if (c === '[') return this.list();
    if (c === '{') return this.inline();
    const [word] = this.take(PLAIN) || this.fail();
    return word === 'true' || word === 'false' ? word === 'true' : new Plain(word);
  }
  pair(table) {
    const path = this.key(), last = path.pop(), into = this.tableAt(table, path);
    this.need('=');
    this.blank();
    if (last in into) this.fail();
    into[last] = this.value();
  }
  // The table at a path, made when it is not there. Inside a list of tables it is the last one.
  tableAt(from, path) {
    return path.reduce((table, name) => {
      const v = (table[name] ??= Object.create(null)), next = Array.isArray(v) ? v.at(-1) : v;
      return isTable(next) ? next : this.fail();
    }, from);
  }
  header(root) {
    const many = this.skip('[['), path = many || this.skip('[') ? this.key() : this.fail();
    this.need(many ? ']]' : ']');
    if (!many) return this.tableAt(root, path);
    const last = path.pop(), into = this.tableAt(root, path), list = (into[last] ??= []);
    if (!Array.isArray(list)) this.fail();
    list.push(Object.create(null));
    return list.at(-1);
  }
}

export function parseToml(text) {
  const r = new Reader(text), root = Object.create(null);
  let table = root;
  for (r.gap(); r.at < text.length; r.gap()) {
    if (text[r.at] === '[') table = r.header(root);
    else r.pair(table);
    r.endOfLine();
  }
  return root;
}
