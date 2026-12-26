/*
 * kit.json 이 규격과 규칙에 맞는지 봄. 어긋남(고쳐야 함)과 알림(볼 것)을 나눠 냄.
 */
import fs from 'node:fs';
import { CODE, FRAME, LAYOUT_LIMIT, idFaults, isObject, isPictures, layoutFile, notLists, ratioOf } from './common.mjs';
import { apiOnly, proofNotes, usedCells } from './proof.mjs';
import { fits, isTagged, loadSpecs, rowFor, rowsFor, tagFor, tagsIn, useOf } from './spec.mjs';

export const ROLES = ['start', 'end', 'person', 'place', 'prop'];
// kit.json 에서 읽는 필드. 문서의 표와 같은지 시험이 견줌.
const ITEM = ['prompt', 'meaning', 'look', 'model'];
export const KIT = {
  kit: ['title', 'ratio', 'size', 'fps', 'length', 'language', 'use', 'images', 'clips', 'voices', 'music'],
  images: ['id', 'name', ...ITEM, 'text', 'ratio', 'needs', 'fix'],
  clips: ['id', 'name', ...ITEM, 'text', 'pictures', 'seconds', 'keep', 'cuts', 'say', 'voice', 'fix'],
  voices: ['id', 'name', ...ITEM, 'say'],
  music: [...ITEM, 'seconds'],
  picture: ['id', 'from', 'role', 'label'],
  fix: ['of', 'why', 'prompt', 'needs', 'pictures'],
};
/** 영상 글에 있어야 하는 말: [필요한 때, 없을 때의 알림]. 열쇠는 규격의 phrases 와 같음. */
export const PHRASES = {
  noMusic: [(kit) => Boolean(kit.music), '음악을 따로 까는데 영상 글에 음악을 막는 말이 없음'],
  noSpeech: [(kit, c) => !c.say || Boolean(c.voice), '말소리가 없어야 하는데 영상 글에 막는 말이 없음'],
  oneShot: [(kit, c) => !c.cuts, '한 장면으로 잇는 말이 영상 글에 없음. 일부러 여러 장면이면 cuts 를 true 로 적음'],
};
const phrasesFor = (kit, c) => Object.keys(PHRASES).filter((k) => PHRASES[k][0](kit, c));
// 1초에 편하게 말하는 양. 한글은 글자, 그 밖은 낱말.
const PACE = { hangul: 4.5, words: 2.5 };
const MEMO = /\b(todo|fixme|wip|draft|note to|ver\.?\s?\d|v\d+\b)|메모|수정 요청|고칠 것|버전 ?\d|임시|프롬프트|워터마크/i;
const near = (a, b, gap) => Math.abs(a - b) <= gap;
const count = (text, part) => (part ? text.split(part).length - 1 : 0);
const filled = (v) => typeof v === 'string' && v.trim() !== '';

/** 찾은 것을 모음. 같은 글의 알림은 자리만 더함. */
class Report {
  /** used 는 항목들이 실제로 쓴 규격의 값 [{ spec, key, value, proof }]. */
  constructor() { this.errors = []; this.notes = []; this.broken = false; this.used = []; }
  error(where, what) { this.errors.push({ where, what }); }
  /** 여기서 어긋나면 페이지가 열리지 않으므로 --force 로도 넘기지 못함. */
  must(...checks) { const had = this.errors.length; for (const f of checks) f(); this.broken ||= this.errors.length > had; }
  note(where, what) {
    const same = this.notes.find((n) => n.what === what);
    if (!same) this.notes.push({ where: [where], what }); else if (!same.where.includes(where)) same.where.push(where);
  }
}

/** 잘못 쓴 필드 이름은 조용히 빠지지 않고 어긋남이 됨. */
function checkNames(kit, rep) {
  const known = (where, x, names) => { for (const k of Object.keys(x ?? {})) if (!names.includes(k)) rep.error(where, `모르는 필드 ${k}. 쓸 수 있는 필드: ${names.join(', ')}`); };
  known('kit', kit, KIT.kit);
  known('music', kit.music, KIT.music);
  for (const kind of ['images', 'clips', 'voices']) {
    for (const [i, x] of kit[kind].entries()) {
      const where = x.id ?? `${kind}[${i}]`;
      known(where, x, KIT[kind]);
      known(`${where} 의 fix`, x.fix, KIT.fix);
      for (const p of [x.needs, x.pictures, x.fix?.needs, x.fix?.pictures].flatMap((v) => v ?? [])) known(`${where} 의 붙일 그림`, p, KIT.picture);
    }
  }
}

const SHAPES = [
  [['id', 'name', 'prompt', 'model', 'ratio', 'say', 'voice'], (v) => typeof v === 'string', '글이어야 함'],
  [['text', 'meaning', 'look'], (v) => Array.isArray(v) && v.every((t) => typeof t === 'string'), '글의 목록이어야 함. 예 ["하나", "둘"]'],
  [['needs', 'pictures'], isPictures, '붙일 그림의 목록이어야 함. 예 [{"id": "place"}]'],
  [['fix'], isObject, '{ } 로 묶어야 함'],
  [['cuts'], (v) => typeof v === 'boolean', 'true 나 false 여야 함'],
];
/** 필드의 모양. 어긋나면 나머지 검사와 페이지가 엉뚱하게 멈추므로 먼저 봄. */
function checkShapes(kit, rep) {
  const bad = notLists(kit);
  if (bad.length) return bad.forEach((k) => rep.error('kit', `${k} 는 목록이어야 함. 없으면 []`));
  const look = (where, x) => {
    if (typeof x !== 'object' || x === null) return rep.error(where, '{ } 로 묶어야 함');
    for (const [names, ok, what] of SHAPES) for (const k of names) if (x[k] != null && !ok(x[k])) rep.error(where, `${k} 는 ${what}`);
    if (x.fix) look(`${where} 의 fix`, x.fix);
  };
  for (const kind of ['images', 'clips', 'voices']) kit[kind].forEach((x, i) => look(x?.id ?? `${kind}[${i}]`, x));
  if (kit.music) look('music', kit.music);
  return undefined;
}

function checkSize(kit, rep) {
  const [w, h] = Array.isArray(kit.size) ? kit.size : [];
  const ratio = ratioOf(kit.ratio);
  if (!ratio) rep.error('kit', `ratio 는 "9:16" 같은 글이어야 함: ${kit.ratio}`);
  if (!FRAME.size(kit.size)) rep.error('kit', 'size 는 짝수 두 개 [너비, 높이] 여야 함');
  else if (ratio && !near(w / h / ratio, 1, 0.01)) rep.error('kit', `size 와 ratio 가 서로 다름: ${w}x${h}, ${kit.ratio}`);
}

function checkFrame(kit, rep) {
  checkSize(kit, rep);
  if (!filled(kit.title)) rep.error('kit', 'title 이 없음');
  if (!FRAME.fps(kit.fps)) rep.error('kit', 'fps 는 10~60');
  if (!(kit.length > 0)) rep.error('kit', 'length(완성본 길이, 초)가 없음');
  if (!filled(kit.language)) rep.error('kit', 'language(말소리와 화면 글자의 언어, 예 ko)가 없음');
  if (!kit.clips.length) rep.error('kit', 'clips 가 비어 있음');
}

function checkLengths(kit, rep) {
  let sum = 0;
  for (const c of kit.clips) {
    const keep = c.keep ?? c.seconds;
    if (!Number.isInteger(c.seconds) || c.seconds < 1) rep.error(c.id, `seconds(서비스에 요청할 길이)는 1 이상의 정수여야 함: ${c.seconds}`);
    if (!(keep > 0)) rep.error(c.id, `keep(완성본에서 쓸 길이)이 맞지 않음: ${c.keep}`);
    else if (keep > c.seconds) rep.error(c.id, `keep ${keep}초가 seconds ${c.seconds}초보다 김`);
    sum += Number(keep) || 0;
  }
  if (kit.length > 0 && !near(sum, kit.length, 0.05)) rep.error('kit', `keep 의 합 ${Number(sum.toFixed(2))}초가 length ${kit.length}초와 다름`);
}

const spanOf = (r) => { if (r.only) return `${r.only.join(', ')}초`; const [least, most] = r.seconds; return least === null ? `${most}초까지` : `${least}~${most}초`; };

function checkSeconds(x, found, row, rep) {
  const ok = fits(row, x.seconds, found.cap);
  if (ok === null) rep.note(x.id, `${found.model}: 되는 길이를 확인하지 못함(규격 값이 null). 서비스 화면에서 확인함`);
  if (ok === false) {
    const spans = [...new Set(found.rows.filter((r) => r.only || r.seconds).map(spanOf))];
    const cap = Number.isFinite(found.cap) ? `. 시작이나 끝 그림이 있으면 ${found.cap}초까지` : '';
    return rep.error(x.id, `${found.model}: 이 입력 방식(${found.input})에서 받는 길이가 아님: ${x.seconds}초${spans.length ? `. 되는 길이 ${spans.join(' 또는 ')}` : ''}${cap}`);
  }
  if (row.best && x.seconds > row.best[1]) rep.note(x.id, `${found.model}: 서비스가 권하는 길이는 ${row.best[1]}초까지. 더 길면 나눌지 서비스 안내를 봄`);
}

function ratioFits(list, ratio) {
  const want = ratioOf(ratio);
  return list.some((r) => { const [a, b] = r.split('~').map(ratioOf); return b ? want >= a - 1e-6 && want <= b + 1e-6 : near(a / want, 1, 0.01); });
}

/** 붙인 것 가운데 그림의 수. 앞 조각이나 앞 판의 영상은 세지 않음. */
const pictureCount = (pictures) => pictures.filter((p) => p.from !== 'clip').length;
const tooMany = (model, most, count) => `${model}: 붙일 그림은 ${most}장까지인데 ${count}장임`;

function checkPlace(x, ratio, pictures, found, row, rep) {
  if (row.ratios === null) rep.note(x.id, `${found.model}: 되는 비율을 확인하지 못함(규격 값이 null). 서비스 화면에서 확인함`);
  else if (ratioOf(ratio) && !ratioFits(row.ratios, ratio)) rep.error(x.id, `${found.model}: 받는 비율이 아님: ${ratio}. 되는 비율 ${row.ratios.join(', ')}`);
  if (row.pictures === null && pictures.length) rep.note(x.id, `${found.model}: 붙일 수 있는 그림 수를 확인하지 못함(규격 값이 null). 서비스 화면에서 확인함`);
  if (row.pictures !== null && pictureCount(pictures) > row.pictures) rep.error(x.id, tooMany(found.model, row.pictures, pictureCount(pictures)));
  if (found.mixed) rep.note(x.id, `${found.model}: 시작이나 끝 그림을 다른 그림과 섞어 쓸 수 있는지 확인하지 못함`);
}

/** 고치는 글에 붙인 그림의 수. 길이와 비율은 고칠 판의 것이라 보지 않음. */
function checkFixed(x, kind, { spec, use, fixed }, rep) {
  const found = rowsFor(spec, kind, x.model ?? use.model, fixed.map((p) => p.role ?? 'prop'));
  const most = rowFor(found, x.seconds)?.pictures ?? Infinity;
  if (pictureCount(fixed) > most) rep.error(`${x.id} 의 fix`, tooMany(found.model, most, pictureCount(fixed)));
}

/** 쓰인 행의 요금제, 덧붙일 말, 앱에서 확인하지 못한 값. */
function tellRow(x, { model, rows, cap }, row, cells, rep) {
  const [timed, some] = [x.seconds != null, rows.some((r) => r.plan === null)]; // 조건 없는 행도 있으면 길이 때문에 걸린 조건임
  if (row.plan !== null && !(timed && fits(row, x.seconds, cap) === false)) rep.note(x.id, `${model}: ${timed && some ? `${x.seconds}초는 ` : ''}요금제 조건이 있음(${row.plan}). 쓰는 요금제를 사용자에게 확인함`);
  if (row.note) rep.note(x.id, `${model}: ${row.note}`);
  const api = apiOnly(cells);
  if (api) rep.note(x.id, `${model}: 앱에서 확인하지 못한 값: ${api}. 개발자 문서의 값이므로 서비스 화면에서 같은지 봄`);
}

const noRow = (spec, kind, { known, model, input }) => (known ? `${model}: 이 입력 방식(${input})을 받는다는 공식 안내가 없음` : `${spec.name}: 규격에 없는 ${kind} 모델 ${model ?? ''}`);
/** 규격의 행에 견줌. 행이 없으면 그림과 영상은 어긋남, 음악과 해설은 알림. */
function checkRow(x, kind, { spec, use, pictures, fixed = [], phrases = [], ratio }, rep) {
  const seen = kind === 'image' || kind === 'video';
  const found = rowsFor(spec, kind, x.model ?? use.model, pictures.map((p) => p.role ?? 'prop'));
  if (!found.rows.length) return rep[seen ? 'error' : 'note'](x.id, noRow(spec, kind, found));
  const row = rowFor(found, x.seconds);
  if (x.seconds != null) checkSeconds(x, found, row, rep);
  if (seen) checkPlace(x, ratio, pictures, found, row, rep);
  checkFixed(x, kind, { spec, use, fixed }, rep);
  const cells = usedCells(spec, { found, row }, { ...x, kind, pictures, fixed, phrases });
  tellRow(x, found, row, cells, rep);
  rep.used.push(...cells.map((c) => ({ ...c, spec })));
}

// XML 이 아는 이름과 번호가 아닌 &. 하나만 있어도 그림 전체가 보이지 않음
const RAW_AND = /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/i;
const LITERAL = /<!\[CDATA\[[^]*?\]\]>|<!--[^]*?-->/g;
/** 배치 그림이 있고, 페이지에 넣을 수 있고, 보이는가. */
function checkLayout(where, id, dir, rep) {
  const file = layoutFile(dir, id);
  if (!file) return rep.error(where, `layout/ 에 그림이 없음: ${id}`);
  if (fs.statSync(file).size > LAYOUT_LIMIT) return rep.error(where, `배치 그림이 ${LAYOUT_LIMIT / 1e6}MB 보다 큼: ${id}. 페이지에 넣을 수 없으므로 줄임`);
  if (!file.endsWith('.svg')) return;
  const text = fs.readFileSync(file, 'utf8');
  if (!text.includes('<!ENTITY') && RAW_AND.test(text.replace(LITERAL, ''))) rep.note(where, `배치 그림 ${id} 에 풀지 않은 & 가 있어 그림이 보이지 않음. &amp; 로 적음`);
}

function checkPicture(where, p, { dir, made, clips, roles }, rep) {
  if (p.from === 'clip') { if (!clips?.has(p.id)) rep.error(where, `붙일 영상을 앞에서 만들지 않음: ${p.id}`); return; }
  const drawn = p.from === 'layout';
  if (drawn) checkLayout(where, p.id, dir, rep);
  if (!drawn && !made.has(p.id)) rep.error(where, `붙일 그림을 앞에서 만들지 않음: ${p.id}`);
  if (roles && !ROLES.includes(p.role)) rep.error(where, `그림의 role 은 ${ROLES.join(', ')} 가운데 하나: ${p.role}`);
}

/** 붙일 그림이 있고, 앞에서 만든 것이고, 글의 이름표와 맞는가. */
function checkPictures(where, text, pictures, ctx, rep) {
  const { spec } = ctx;
  for (const p of pictures) checkPicture(where, p, ctx, rep);
  if (pictures.some((p, i) => p.from !== 'clip' && pictures[i - 1]?.from === 'clip')) rep.error(where, '붙일 영상은 붙일 그림을 모두 적은 뒤에 적음. 앞에 있으면 그림의 번호가 밀림');
  if (!spec) return;
  const want = pictures.map((p, i) => (isTagged(spec, p) ? tagFor(spec, p, i + 1) : null)).filter(Boolean);
  const got = tagsIn(spec, text);
  if ([...want].sort().join() !== [...got].sort().join()) rep.error(where, `글의 그림 이름표가 붙일 그림의 차례와 다름. 글: ${got.join(' ') || '없음'} / 붙일 그림: ${want.join(' ') || '없음'}`);
}

function checkText(x, text, spec, rep) {
  if (!filled(text)) return rep.error(x.id, 'prompt 가 비어 있음');
  for (const t of x.text ?? []) if (!text.includes(`"${t}"`)) rep.error(x.id, `화면 글자가 글에 큰따옴표로 없음: "${t}"`);
  const memo = MEMO.exec(text);
  if (memo) rep.note(x.id, `제작 메모로 보이는 낱말이 글에 있음: ${memo[0].trim()}. 서비스가 화면에 그릴 수 있음`);
  const low = text.toLowerCase();
  const word = (spec?.words.value ?? []).find((w) => low.includes(w.toLowerCase()));
  if (word) rep.note(x.id, `${spec.name}: 피하라고 안내한 낱말 ${word}`);
}

const has = (spec, key, text) => (spec?.phrases.value?.[key] ?? []).some((p) => text.toLowerCase().includes(p.toLowerCase()));

function checkLanguage(x, kit, spec, rep) {
  if (!spec) return;
  const ok = (list) => Array.isArray(list) && list.includes(kit.language);
  if (x.say && !x.voice && !ok(spec.speech.value)) rep.note(x.id, `${spec.name}: ${kit.language} 말소리를 완전히 지원한다고 밝히지 않음. 받은 뒤 발음을 듣고, 틀리면 해설을 따로 받음(voices)`);
  if ((x.text ?? []).length && !ok(spec.text.value)) rep.note(x.id, `${spec.name}: ${kit.language} 화면 글자를 지원한다고 밝히지 않음. 받은 뒤 한 글자씩 봄`);
}

/** 말소리 문장은 만들 곳의 글에 꼭 한 번. 해설을 따로 받으면 영상 글에는 없어야 함. */
function checkSay(c, kit, rep) {
  const inClip = count(c.prompt ?? '', c.say);
  if (!c.say) { if (c.voice) rep.error(c.id, 'voice 가 있는데 say 가 없음'); return; }
  if (!c.voice) { if (inClip !== 1) rep.error(c.id, `말소리 문장이 영상 글에 정확히 한 번 있어야 함(지금 ${inClip}번)`); return; }
  const v = kit.voices.find((x) => x.id === c.voice);
  if (!v) return rep.error(c.id, `voices 에 없는 해설: ${c.voice}`);
  if (inClip) rep.error(c.id, '해설을 따로 받는데(voice) 말소리 문장이 영상 글에도 있음');
  const n = count(v.prompt ?? '', c.say);
  if (n !== 1) rep.error(c.id, `말소리 문장이 해설 ${c.voice} 의 글에 정확히 한 번 있어야 함(지금 ${n}번)`);
}

function checkPace(c, rep) {
  if (!c.say) return;
  const room = c.voice ? c.keep ?? c.seconds : c.seconds;
  const hangul = (c.say.match(/[가-힣]/g) ?? []).length;
  const [much, most, unit] = hangul ? [hangul / room, PACE.hangul, '자'] : [c.say.trim().split(/\s+/).length / room, PACE.words, '낱말'];
  if (much > most) rep.note(c.id, `말소리가 1초에 ${much.toFixed(1)}${unit}. ${most}${unit} 안쪽이 알아듣기 좋음`);
}

/** 그 뜻으로 서비스가 알려 준 말. 근거가 ours 면 이 스킬의 제안임을 밝힘. */
function wordsFor({ name, phrases }, key) {
  const words = (phrases.value?.[key] ?? []).join(', ');
  if (!words) return `${name} 의 규격에 그 말이 없음. 서비스 안내에서 찾아 적음`;
  return `${name} 에 쓰는 말: ${words}${phrases.proof?.[key]?.basis === 'ours' ? '(공식 문구가 아님)' : ''}`;
}
function checkPhrases(c, kit, spec, rep) {
  if (!spec) return;
  for (const key of phrasesFor(kit, c)) if (!has(spec, key, c.prompt ?? '')) rep.note(c.id, `${PHRASES[key][1]}. ${wordsFor(spec, key)}`);
}

function checkFix(x, pictures, ctx, rep) {
  if (!x.fix) return;
  const where = `${x.id} 의 fix`;
  if (!Number.isInteger(x.fix.of) || x.fix.of < 1) rep.error(where, `of(보고 고친 판)는 1 이상의 정수여야 함: ${x.fix.of}`);
  if (!filled(x.fix.why)) rep.error(where, 'why(고치는 까닭)가 없음');
  if (!filled(x.fix.prompt)) return rep.error(where, 'prompt 가 비어 있음');
  checkPictures(where, x.fix.prompt, pictures ?? [], { ...ctx, made: new Set([...ctx.made, x.id]), clips: ctx.clips && new Set([...ctx.clips, x.id]) }, rep); // 자기 앞 판을 붙여 고칠 수 있음
}

function checkImages(dir, kit, specs, rep) {
  const use = useOf(kit, 'image');
  const spec = use && specs[use.spec];
  const made = new Set();
  for (const x of kit.images) {
    const pictures = x.needs ?? [];
    checkText(x, x.prompt, spec, rep);
    checkPictures(x.id, x.prompt ?? '', pictures, { dir, made, spec }, rep);
    checkFix(x, x.fix?.needs, { dir, made, spec }, rep);
    if (x.ratio != null && !ratioOf(x.ratio)) rep.error(x.id, `ratio 는 "9:16" 같은 글이어야 함: ${x.ratio}`);
    if (spec) checkRow(x, 'image', { spec, use, pictures, fixed: x.fix?.needs ?? [], ratio: x.ratio ?? kit.ratio }, rep);
    checkLanguage(x, kit, spec, rep);
    made.add(x.id);
  }
  return made;
}

function checkClips(dir, kit, specs, made, rep) {
  const use = useOf(kit, 'video');
  const spec = use && specs[use.spec];
  const clips = new Set(); // 앞 조각. 이어지는 동작이면 그 영상을 붙일 수 있음
  for (const c of kit.clips) {
    const pictures = c.pictures ?? [];
    checkText(c, c.prompt, spec, rep);
    checkPictures(c.id, c.prompt ?? '', pictures, { dir, made, clips, spec, roles: true }, rep);
    checkFix(c, c.fix?.pictures, { dir, made, clips, spec, roles: true }, rep);
    if (spec) checkRow(c, 'video', { spec, use, pictures, fixed: c.fix?.pictures ?? [], phrases: phrasesFor(kit, c), ratio: kit.ratio }, rep);
    checkLanguage(c, kit, spec, rep);
    checkSay(c, kit, rep);
    checkPace(c, rep);
    checkPhrases(c, kit, spec, rep);
    clips.add(c.id);
  }
}

function checkVoice(v, kit, rep) {
  if (!filled(v.prompt)) rep.error(v.id, 'prompt 가 비어 있음');
  if (!filled(v.say)) rep.error(v.id, 'say(읽을 글)가 없음');
  if (!kit.clips.some((c) => c.voice === v.id)) rep.note(v.id, '이 해설을 쓰는 clips 가 없음');
}

function checkSounds(kit, specs, rep) {
  const music = kit.music ? [{ ...kit.music, id: 'music' }] : [];
  for (const v of kit.voices) checkVoice(v, kit, rep);
  for (const m of music) if (!filled(m.prompt)) rep.error('music', 'prompt 가 비어 있음');
  for (const [kind, list] of [['voice', kit.voices], ['music', music]]) {
    const use = useOf(kit, kind);
    if (use) for (const x of list) checkRow(x, kind, { spec: specs[use.spec], use, pictures: [] }, rep);
  }
}

function checkCare(kit, rep) {
  for (const kind of ['image', 'video']) if (!useOf(kit, kind) && (kind === 'video' || kit.images.length)) rep.error('kit', `use.${kind} 에 쓸 규격(spec)이 없음`);
  for (const x of [...kit.images, ...kit.clips]) {
    if (!(x.look ?? []).length) rep.note(x.id, 'look(받은 뒤 살필 곳)이 없음');
    if (!(x.meaning ?? []).length) rep.note(x.id, 'meaning(글의 뜻)이 없음. 사용자가 무엇을 보내는지 알 수 있게 적음');
  }
}

export function checkKit(dir, kit, now = Date.now()) {
  const rep = new Report();
  rep.must(() => checkShapes(kit, rep));
  if (rep.broken) return rep;
  const specs = loadSpecs(dir, kit);
  for (const { name, lacks } of Object.values(specs)) if (lacks.length) rep.note('kit', `${name}: 규격 파일에 빠진 칸이 있어 null 로 봄: ${lacks.join(', ')}`);
  checkNames(kit, rep);
  rep.must(() => checkFrame(kit, rep), () => { for (const { where, what } of idFaults(kit)) rep.error(where, what); });
  checkLengths(kit, rep);
  const made = checkImages(dir, kit, specs, rep);
  checkClips(dir, kit, specs, made, rep);
  checkSounds(kit, specs, rep);
  checkCare(kit, rep);
  for (const [name, spec] of Object.entries(specs)) {
    const cells = rep.used.filter((c) => c.spec === spec);
    if (cells.length) for (const what of proofNotes(spec, cells, now)) rep.note(`spec/${name}.json`, what);
  }
  return rep;
}

export function printReport(rep) {
  for (const e of rep.errors) console.log(`어긋남 ${e.where}: ${e.what}`);
  for (const n of rep.notes) console.log(`알림 ${n.where.join(', ')}: ${n.what}`);
}

export function runCheck(dir, kit) {
  const rep = checkKit(dir, kit);
  printReport(rep);
  const bad = rep.errors.length;
  return { code: bad ? CODE.fix : CODE.ok, reason: bad ? `어긋남 ${bad}건` : `어긋남 없음, 알림 ${rep.notes.length}건`, next: bad ? 'kit.json 을 고치고 check 를 다시 돌림' : 'page 로 작업 페이지를 만듦', errors: rep.errors, notes: rep.notes };
}
