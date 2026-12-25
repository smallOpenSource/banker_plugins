// names.mjs: the names in the people's texts. An agent lists them in private/names.json, this file replaces them with
// the panel number, and later looks for names and original sentences in everything a reader gets.
//
//   private/names.json  { "schemaVersion": 1, "people": [{ "id": "P01", "names": ["<as written in the text>"],
//                         "recheck": "<what a second reading found; required when names is empty>",
//                         "ordinary": [{ "text": "<name or part of it>", "why": "<why it is no name of this person here>" }] }] }
//   private/replaced/P01.json  the text for the opinion agents
//
// Parts of a name count too: the given name, and each word of two letters or more. In Korean a given name is often an
// ordinary word, so a part can be listed in `ordinary` with a reason. A whole name can be listed only when the input
// page already shows it, for example as a sample user. `ordinary` counts when pages are searched. In the person's own
// text every name and part is replaced all the same, so that none reaches the opinion agents.
// So is a Korean surname before a title of TITLES, as in `김 과장`: the surname of every listed name counts. With another
// title, or when the text has the person only that way, an agent lists the surname with the title in `names`.
// No message shows a name, only the panel number.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { PfError, readJson, writeJson } from './run-state.mjs';

const DOUBLE_SURNAMES = /^(남궁|황보|제갈|사공|선우|서문|독고|동방)/;
const TITLES = ['씨', '님', '군', '양', '사원', '주임', '대리', '과장', '차장', '부장', '이사', '상무', '전무', '사장', '회장', '대표', '팀장', '실장', '본부장', '반장', '조장', '소장', '점장', '원장', '관장', '국장', '지점장', '공장장', '주방장', '위원장', '부사장', '이사장', '센터장', '파트장', '계장', '이장', '교장', '교감',
  '주무관', '사무관', '서기관', '선임', '책임', '수석', '연구원', '매니저', '코치', '감독', '강사', '선생', '교수', '박사', '기사', '셰프', '작가', '기자', '의원', '위원', '간호사', '약사', '변호사', '판사', '목사', '집사', '권사', '장로', '여사', '사모님', '어르신', '할머니', '할아버지', '아저씨', '아주머니', '아줌마'];
// The word ends or a particle follows: `이 양식`, `이 군인` and `이 대리인` are no person.
const AFTER_TITLE = '\\P{L}|$|님|[은는이가을를의에도와과로만께네라랑보처까들일뿐밖]|으로|부터|마[저다]|조차|한테|하고|입니|였|(?<!군|대리)인';
const TEXT_FILES = ['.html', '.json', '.css', '.js', '.mjs', '.svg', '.md'];
const SENTENCE = 15; // a shorter piece of a text can stand in a page by chance
const escape = (s) => s.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');
const unspaced = (s) => s.replace(/\s/g, '');
const isHangul = (s) => /^\p{Script=Hangul}+$/u.test(s), isCjk = (s) => /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u.test(s);

const surnameOf = (name) => name.slice(0, DOUBLE_SURNAMES.test(name) && [...name].length > 3 ? 2 : 1);
/** Parts of a name with two letters or more, without the whole name and without a title. */
export function partsOf(name) {
  const words = name.split(/[\s,.·]+/).filter(Boolean), n = [...name];
  if (words.length > 1) return [...new Set(words.filter((w) => [...w].length > 1 && !/^\p{Ll}/u.test(w) && !TITLES.includes(w)))]; // de, van, bin
  if (isHangul(name)) return [name.slice(surnameOf(name).length)].filter((g) => g.length > 1 && !TITLES.includes(g));
  if (isCjk(name)) return [...new Set(n.flatMap((_, i) => [n.slice(0, i), n.slice(i)]).filter((p) => p.length > 1 && p.length < n.length).map((p) => p.join('')))];
  return [];
}
/** A name that cannot be an ordinary word: several words, or three letters or more without spaces in Korean or Japanese. */
const isWhole = (name) => /\s/.test(name) || ((isHangul(name) || isCjk(name)) && [...name].length > 2);

const patternOf = (name) => {
  if (isHangul(name) && name.length > 2) return `${escape(name[0])}\\s*${escape(name.slice(1))}`; // also with a space after the surname
  if (isHangul(name)) return `(?<!\\p{L})${escape(name)}`; // particles follow without a space
  if (isCjk(name)) return escape(name);
  if (isHangul(unspaced(name)) && unspaced(name).length > 2) return `(?<!\\p{L})${name.split(/\s+/).map(escape).join('\\s*')}`;
  return `(?<![\\p{L}\\p{N}])${name.split(/\s+/).map(escape).join('\\s+')}(?![\\p{L}\\p{N}])`;
};
/** [{ re, kind }] for one person: whole names in any letter case, then parts as written, longer ones first, without `ordinary`. */
function searchesOf(person, ordinary = []) {
  const longer = (a, b) => b.length - a.length;
  const whole = person.names.filter((n) => isWhole(n) && !ordinary.includes(n)).sort(longer);
  const parts = [...new Set([...person.names.filter((n) => !isWhole(n)), ...person.names.flatMap(partsOf)])].filter((p) => !ordinary.includes(p)).sort(longer);
  return [...whole.map((n) => ({ re: new RegExp(patternOf(n), 'giu'), kind: 'name' })), ...parts.map((n) => ({ re: new RegExp(patternOf(n), 'gu'), kind: 'part' }))];
}

/** The surnames of the listed Korean names, each before a title. Only for the own text: on a page `이 대표` is often no name. */
function titledOf({ names }) {
  const whole = names.filter((n) => isHangul(unspaced(n)) && !names.some((m) => m !== n && m.endsWith(n))); // not a given name listed beside its whole name
  const surnames = [...new Set(whole.map((n) => surnameOf(unspaced(n))))];
  const title = `(?:${TITLES.join('|')})(?:${AFTER_TITLE})`; // `이사장` is one title, not `이` before `사장`
  return surnames.length ? [new RegExp(`(?<!\\p{L})(?!${title})(?:${surnames.join('|')})(?=\\s*(?:모\\s*)?${title})`, 'gu')] : [];
}
/** A text with every name of one person replaced by the panel number. */
export const replaceNames = (text, person) => [...searchesOf(person).map(({ re }) => re), ...titledOf(person)].reduce((s, re) => s.replace(re, person.id), text);

const isText = (v) => typeof v === 'string' && v.trim() !== '';
function checkPerson(p, runDir) {
  const at = `names.json 의 ${p?.id ?? '번호 없는 사람'}`;
  const bad = (why) => { throw new PfError(`${at}: ${why}`); };
  if (!/^P\d{2,}$/.test(p?.id ?? '')) bad('id 는 P01 형식이어야 함');
  if (!Array.isArray(p.names) || !p.names.every((n) => isText(n) && n === n.trim() && [...n].length > 1)) bad('names 는 두 글자 이상의 이름 목록이어야 함');
  if (!p.names.length && !isText(p.recheck)) bad('이름을 찾지 못했으면 원문을 다시 읽고 recheck 에 결과를 적음');
  const ordinary = p.ordinary ?? [], known = [...p.names, ...p.names.flatMap(partsOf)];
  if (!Array.isArray(ordinary) || !ordinary.every((o) => isText(o?.text) && isText(o.why))) bad('ordinary 에는 text 와 why 가 필요함');
  if (ordinary.some((o) => isWhole(o.text) && p.names.includes(o.text) && !inMock(runDir, { ...p, names: [o.text] }))) bad('전체 이름은 입력 mock 에 이미 있을 때만 ordinary 에 적을 수 있음');
  if (ordinary.some((o) => !known.includes(o.text) && !TITLES.includes(o.text))) bad('ordinary 에 이름의 일부가 아닌 글이 있음');
  return { id: p.id, names: p.names, ordinary };
}

/** The people of private/names.json, one for each of `ids`. Throws when it is missing or not complete. */
export function readNames(runDir, ids) {
  const file = join(runDir, 'private', 'names.json');
  if (!existsSync(file)) throw new PfError('이름을 확인한 기록이 없음: private/names.json');
  const list = readJson(file).people;
  if (!Array.isArray(list)) throw new PfError('names.json 에 people 목록이 없음');
  const people = list.map((p) => checkPerson(p, runDir)), found = people.map((p) => p.id);
  const wrong = [...ids.filter((id) => !found.includes(id)), ...found.filter((id, i) => !ids.includes(id) || found.indexOf(id) !== i)];
  if (wrong.length) throw new PfError(`names.json 의 사람이 패널과 다름: ${[...new Set(wrong)].join(', ')}`);
  return people;
}

const deep = (v, change) => (typeof v === 'string' ? change(v) : Array.isArray(v) ? v.map((x) => deep(x, change)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x, change)])) : v);
const stringsOf = (v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(stringsOf) : []);
const bodyOf = (runDir, id) => readJson(join(runDir, 'private', `${id}.json`)).row;

/** Writes private/replaced/ for the people of a panel. Returns a map of id to nameCheck. */
export function applyNames(runDir, ids) {
  const done = new Map(), people = readNames(runDir, ids);
  const bodies = people.map((person) => {
    const row = bodyOf(runDir, person.id), text = stringsOf(row).join('\n');
    const absent = person.names.filter((n) => !text.includes(n)).length;
    if (absent) throw new PfError(`names.json 의 ${person.id}: 원문에 그대로 있지 않은 이름 ${absent}개`);
    return [person, row];
  });
  for (const [person, row] of bodies) {
    writeJson(join(runDir, 'private', 'replaced', `${person.id}.json`), { schemaVersion: 1, id: person.id, row: deep(row, (s) => replaceNames(s, person)) });
    done.set(person.id, person.names.length ? 'replaced' : 'none-confirmed');
  }
  return done;
}

// ---------- exposure ----------

const char = (code) => (code <= 0x10ffff ? String.fromCodePoint(code) : ' ');
/** Where the long base64 runs of a text lie: [[start, end], ...]. An open repeat over megabytes, as in {200,}, overflows the call stack. */
export function base64Runs(text) {
  const runs = [], long = /[A-Za-z\d+/]{200}/g, end = /[^A-Za-z\d+/]|$/g;
  for (let m; (m = long.exec(text));) {
    end.lastIndex = long.lastIndex;
    long.lastIndex = end.exec(text).index;
    runs.push([m.index, long.lastIndex]);
  }
  return runs;
}
/** A text with a space for each long base64 run, such as an embedded picture. */
export function withoutBase64(text) {
  let out = '', at = 0;
  for (const [start, end] of base64Runs(text)) { out += `${text.slice(at, start)} `; at = end; }
  return out + text.slice(at);
}
/** The page as written, and as it reads: without tags, with escapes and entities resolved. Embedded pictures are left out. */
function viewsOf(source) {
  const text = withoutBase64(source);
  const read = text.replace(/\\u([0-9a-f]{4})/gi, (_, h) => char(parseInt(h, 16))).replace(/(?:%[0-9a-f]{2})+/gi, (s) => { try { return decodeURIComponent(s); } catch { return s; } })
    .replace(/<[^<>]*>/g, '').replace(/&#x([0-9a-f]{1,6});/gi, (_, h) => char(parseInt(h, 16))).replace(/&#(\d{1,7});/g, (_, d) => char(Number(d)));
  return [text, read];
}
const NAMED = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const flat = (s) => s.replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => NAMED[e]).replace(/\\[nrt]/g, ' ').replace(/\\(.)/g, '$1').replace(/\s+/g, ' ');

/** Exposures of people in one text: [{ id, kind: 'name' | 'part', count }]. */
export function nameExposures(source, people) {
  const views = viewsOf(source);
  return people.flatMap((person) => searchesOf(person, person.ordinary.map((o) => o.text)).map(({ re, kind }) => ({ id: person.id, kind, count: Math.max(...views.map((v) => v.match(re)?.length ?? 0)) })).filter((e) => e.count));
}

/** Whether the input page already shows a whole name of a person. */
function inMock(runDir, person) {
  const base = join(runDir, 'base.html');
  return existsSync(base) && nameExposures(readFileSync(base, 'utf8'), [{ ...person, ordinary: [] }]).some((e) => e.kind === 'name');
}

/** Pieces of the original texts that no page may hold: sentences of a certain length, not the facts of the panel. */
function sentencesOf(runDir, persona) {
  const facts = Object.values(persona.facts).map(String);
  return stringsOf(bodyOf(runDir, persona.id)).filter((s) => !facts.includes(s) && s !== persona.uuid)
    .flatMap((s) => flat(s).split(/(?<=[.!?。！？])\s*/)).map((s) => s.trim()).filter((s) => [...s].length >= SENTENCE && !facts.includes(s));
}

function filesIn(dir, name = '') {
  const at = join(dir, name);
  if (!existsSync(at)) return [];
  if (!statSync(at).isDirectory()) return [name];
  return readdirSync(at).sort().flatMap((n) => filesIn(dir, name ? `${name}/${n}` : n));
}

/**
 * Names in the files (or folders) of a run, as lines without the name itself, with the way out when it may be no exposure. `originals` also looks for sentences of
 * the original texts, for what leaves the run: the agents' own files may repeat a sentence after its name is replaced.
 */
export function exposures(runDir, paths, { originals: withText = false } = {}) {
  const { personas } = readJson(join(runDir, 'panel.json')), people = readNames(runDir, personas.map((p) => p.id));
  const originals = withText ? personas.map((p) => [p.id, sentencesOf(runDir, p)]) : [], out = [];
  const known = people.filter((p) => inMock(runDir, p)).map((p) => p.id);
  const hint = (e) => (e.kind === 'part' || (e.kind === 'name' && known.includes(e.id)) ? '. 이 사람을 가리키는 글이 아니면 private/names.json 의 ordinary 에 이유와 함께 적음' : '');
  const say = (file, list) => { for (const e of list) out.push(`${file}: ${e.id} 의 ${{ name: '이름', part: '이름 일부', original: '원문' }[e.kind]} ${e.count}곳${hint(e)}`); };
  for (const path of paths) {
    for (const name of filesIn(join(runDir, path))) {
      const file = name ? `${path}/${name}` : path;
      say(`${file.split('/').slice(0, -1).join('/') || '.'} 의 파일 이름`, nameExposures(file.split('/').at(-1), people));
      if (!TEXT_FILES.includes(extname(file).toLowerCase())) continue;
      const text = readFileSync(join(runDir, file), 'utf8'), views = viewsOf(text).map(flat);
      say(file, [...nameExposures(text, people), ...originals.map(([id, list]) => ({ id, kind: 'original', count: list.filter((s) => views.some((v) => v.includes(s))).length })).filter((e) => e.count)]);
    }
  }
  return out;
}
