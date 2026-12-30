// 받은 쪽에 적힌 옵션의 기본값이 주장에 빠졌는지 본다. 의존성 없음, Node 16.7 이상.
// 문서에서 "Default: 0." 을 받아 놓고 그것을 말하지 않아, 옵션 없이 부른 때의 답이 빠진 세션이 되풀이됐다.
// 주장에 나오는 이름의 기본값만 보고, 어느 값인지 가릴 수 없으면(함수마다 다름) 없는 것으로 본다.

const VALUE = String.raw`(-?\d+(?:[.,_]\d+)*(?![\w.]*\s*[*×^])|(?:true|false|null|undefined)\b|'[^'\n]{1,40}'|"[^"\n]{1,40}")`;
const SAYS = new RegExp(String.raw`(?:\bdefaults?(?:\s+value)?\b|기본\s?값)[\s*_\`"]*(?:(?:[:=]|is\b|to\b|of\b|[은는이])[\s*_\`]*)?${VALUE}`, 'i');
const CODE = /--[a-z][\w-]*|\b[a-z][a-z0-9]*[A-Z]\w*|\b[A-Za-z][A-Za-z0-9]*_\w+/; // 코드의 이름으로 보이는 말
const OFF = /^(?:-?0|false|null|undefined)$/;
const WORD = /기본|\bdefaults?\b/i;
// 옵션을 주지 않은 때를 통틀어 말한 것. 값을 적지 않아도 그 주장에 나온 이름의 기본 동작을 말한 것으로 본다
const PLAIN = /기본(?:값?으로|적으로|\s*(?:설정|동작|호출|상태|옵션)|\s+`?[\w.]+`?(?:\(\))?\s?[은는])|옵션(?:을|이|은)?\s*(?:없|주지 않|안 주|생략)|(?:지정|설정)하지 않|생략하|주지 않으면|\bby default\b/i;

const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');
const named = (name) => `(?<![\\w-])${escaped(name)}(?![\\w-])`;
const has = (s, name) => new RegExp(named(name)).test(s);

// 주장에 나온 옵션이나 인자의 이름. fs.rmSync 처럼 점 뒤에 온 것과 괄호가 붙은 것은 함수라 뺀다
export function namesIn(claim) {
  const code = [...claim.matchAll(new RegExp(CODE.source, 'g'))].filter((m) => !/(?<!\b(?:options|opts|config))\.$/.test(claim.slice(0, m.index)) && claim[m.index + m[0].length] !== '(').map((m) => m[0]);
  const ticked = [...claim.matchAll(/`(?:options\.)?((?:--)?[A-Za-z][\w-]*)(?:\s*[:=][^`]*)?`/g)].map((m) => m[1]);
  const called = [...claim.matchAll(/(?<![\w.-])([a-z][\w-]+)`?\s?(?:옵션|인자|매개변수|파라미터|플래그|options?\b|parameters?\b|flags?\b)/g)].map((m) => m[1]);
  return [...new Set([...code, ...ticked, ...called])];
}

// ---------- 쪽에서 찾기 ----------

const ITEM = /^\s*(?:[*+-]\s|["`]*[\w$.-]+["`]*\s*[<{]|(?!\s*["`*]*(?:default|note))["`]*[\w$.-]+["`]*:\s)/i;

// 이름으로 시작하는 항목(maxRetries <integer> ..., * `maxRetries` {integer} ..., maxRetries: ...)과 거기 딸린 줄
function itemAt(lines, at) {
  let end = at + 1;
  while (end < lines.length && end - at < 14 && lines[end].trim() && !ITEM.test(lines[end])) end += 1;
  return lines.slice(at, end).join('\n');
}

// 그 자리가 든 절의 함수 이름. fs.rmSync(path[, options]) 처럼 부르는 꼴로 시작하는 앞 줄에서 읽는다
function sectionOf(lines, at) {
  for (let i = at; i >= 0; i -= 1) {
    const m = /^[\s#*`]*(?:[\w$]+\.)*([\w$]+)\([^)]*\)[\s`#]*$/.exec(lines[i]);
    if (m) return m[1];
  }
  return '';
}

// 근거 대목으로 옮겨 적을 글. 이름부터 기본값까지이고, 길면 기본값을 말한 문장만이다. 받은 글과 글자가 같다
function quoteOf(item, at, length) {
  const flat = (s) => s.replace(/\s+/g, ' ').trim(), whole = flat(item.slice(0, at + length)).replace(/^[*+>#|-]+ /, '');
  if (whole.length <= 420) return whole;
  const start = [...item.slice(0, at).matchAll(/[.;]\s+/g)].map((m) => m.index + m[0].length).pop() ?? at;
  return flat(item.slice(at - start > 200 ? at : start, at + length));
}

// 쪽의 글에서 이름의 기본값을 말한 자리마다 { value, quote, section, item }. item 은 그 이름의 항목인가
function statements(text, name) {
  if (!text.includes(name)) return []; // 주장의 이름마다 읽은 쪽을 모두 보므로, 이름이 없는 쪽과 줄은 정규식 앞에서 거른다
  const lines = text.replace(/^[ \t]*>[ \t]?/gm, '').split('\n'), starts = new RegExp(`^[\\s>*+#"\`|-]*${named(name)}["\`*]*\\s*(?:[<{:|(=]|[-\\u2013\\u2014]\\s)`), out = [];
  const inline = [new RegExp(`${named(name)}([^.\\n]{0,60}?)${SAYS.source}`, 'i'), new RegExp(`\\bdefault\\s+(?:value\\s+)?(?:(?:of|for)\\s+)?(?:the\\s+)?[\`*]*${named(name)}()[\`*]*\\s+(?:option\\s+)?(?:of|is|=)\\s+[\`*]*${VALUE}`, 'i')];
  lines.forEach((line, i) => {
    if (!line.includes(name) || !has(line, name)) return;
    if (starts.test(line)) {
      const item = itemAt(lines, i), m = SAYS.exec(item);
      if (m) out.push({ value: m[1], quote: quoteOf(item, m.index, m[0].length), section: sectionOf(lines, i), item: true });
      return;
    }
    const m = inline.map((re) => re.exec(line)).find((x) => x && !CODE.test(x[1])); // 사이에 다른 이름이 있으면 그 이름의 값이다
    if (m) out.push({ value: m[2], quote: m[0].replace(/\s+/g, ' '), section: sectionOf(lines, i) });
  });
  return out;
}

const one = (l) => (new Set(l.map((s) => s.value)).size === 1 ? l.find((s) => s.item) ?? l[0] : null);
const under = (l, claims) => l.filter((s) => s.section && claims.some((c) => has(c, s.section))); // 이 글들이 말한 함수의 절에 있는 것

// 이 쪽이 정한 이름의 기본값 하나. 값이 여럿이면 주장이 말한 함수의 절에 있는 것만 보고, 그래도 여럿이면 null
export function defaultIn(text, name, claims) {
  const all = statements(text, name);
  return one(all) ?? one(under(all, claims));
}

// 주장의 출처가 아닌 쪽에서 찾는 기본값. 옵션 없이는 그 일이 일어나지 않는 값(0, false)이고, 이 글들이 말한 함수의 절에 있는 것만이다
// 다른 라이브러리의 같은 이름과, 문서에 절이 없어 어느 함수의 것인지 모르는 값은 뺀다
function offIn(text, name, about) {
  const said = one(under(statements(text, name), about));
  return said && OFF.test(said.value) ? said : null;
}

// ---------- 주장이 말했는지 ----------

// 주장이 이 이름의 기본값이나 옵션 없이 부른 때의 동작을 말했는가. 다른 이름의 기본값을 말한 것은 아니다
export function tells(claim, name, value) {
  if (!has(claim, name)) return false;
  if (PLAIN.test(claim)) return true;
  if (!WORD.test(claim)) return false;
  const near = new RegExp(`${named(name)}([^.\\n]{0,40}?)(?:기본|\\bdefault)`, 'i').exec(claim);
  if (near && !CODE.test(near[1])) return true;
  if (new RegExp(`(?:기본|\\bdefault)[^.\\n]{0,8}?${named(name)}`, 'i').test(claim)) return true;
  const v = value.replace(/^['"]|['"]$/g, '');
  return new RegExp(`(?<![\\w.])${escaped(v)}(?!\\s*(?:보다|초과|이상|이하)|\\.?\\d)`).test(claim);
}

// "recursive 가 true 일 때만" 은 기본이 false 임을 알고 읽는 말이다
function impliedBy(claim, name, value) {
  const other = { false: 'true', true: 'false' }[value];
  return Boolean(other) && new RegExp(`${named(name)}[^.\\n]{0,12}\\b${other}\\b`).test(claim);
}

// 이름 없이 "옵션을 주지 않으면 다시 시도하지 않는다" 고만 한 것. 기본값이 0 이나 false 인 옵션에는 그것이 답이다
const saysOff = (claim, value) => OFF.test(value) && !namesIn(claim).length && PLAIN.test(claim) && /않|안 함|\bnot\b|\bnever\b/i.test(claim.replace(PLAIN, ''));

// 주장에 빠진 기본값: [{ name, value, quote, url, id, off }]. pages 는 [{ url, text }]
// claims 는 [{ id, claim, urls, answer }], question 은 조사한 질문. 직접 답에 나온 이름은 읽은 쪽 모두에서 찾는다
// 그 밖의 이름은 그 주장의 출처에서 찾고, 거기 없으면 다른 쪽에서 0 이나 false 인 것만 찾는다(offIn)
export function untold(claims, pages, question = '') {
  const texts = claims.map((c) => c.claim), out = new Map(), asked = [question, ...claims.filter((c) => c.answer).map((c) => c.claim)];
  for (const c of [...claims].sort((a, b) => Number(b.answer) - Number(a.answer))) {
    const cited = pages.filter((p) => c.urls.includes(p.url)), from = [...cited, ...pages.filter((p) => !cited.includes(p))];
    const find = (p, name) => (c.answer || cited.includes(p) ? defaultIn(p.text, name, texts) : offIn(p.text, name, [c.claim, ...asked]));
    for (const name of namesIn(c.claim)) {
      if (out.has(name)) continue;
      const hit = from.map((p) => ({ url: p.url, said: find(p, name) })).find((x) => x.said);
      if (!hit) continue;
      const { value, quote } = hit.said;
      if (texts.some((t) => tells(t, name, value) || impliedBy(t, name, value) || saysOff(t, value))) continue;
      out.set(name, { name, value, quote, url: hit.url, id: c.id, off: OFF.test(value) });
    }
  }
  return [...out.values()];
}

// 돌려보낼 만한가. 0 이나 false 처럼 옵션 없이는 그 일이 일어나지 않는 기본값이 빠졌거나, 이름들의 기본값을 하나도 말하지 않은 때다
// 다른 기본값은 말했고 덜 중한 값 하나가 빠진 보고는 돌려보내지 않고 원문만 싣는다
export const matters = (missing, claims) => missing.some((m) => m.off) || (missing.length > 0 && !claims.some((c) => WORD.test(c.claim) || PLAIN.test(c.claim)));
