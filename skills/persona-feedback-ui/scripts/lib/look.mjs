// look.mjs: which pictures were opened and looked at, by what was written down of each.
//   lookAt(runDir, file)    how the record `file` stands now; adds an empty row for every new or changed picture. The words
//                           of a picture that is the same stay, whatever else of the row was lost
//   toLook(look)            what is left to look at and where to write it, or ''
//   fixesOf(runDir)         what the look found and nobody mended: a picture made again loses its row
//   noteSlides(runDir, screen, pictures)   the record of the slides of one screen; pictures: { cur, aft } of each slide
//   slidesLeft(runDir, screens)    what is left to look at before the words of the slides go to the seats, or ''
//   slidesWrong(runDir, screens)   the slides whose words do not fit the pictures, and how to mend them, or ''
//   slidesPassed(runDir, screens)  the numbers of those that no longer stop the run, see below
//   judged(runDir, told)    what keeps the finished page from being made: { stale, screens }, see below
//   keepSlides(runDir, change)     what was seen of the slides stays when `change` puts the agreed words into them
//   slidesSeen(runDir)      { slides, unseen, left, wrong, unsaid, rows } of the briefing, for the user
//   tellCleared(runDir)     why words were taken out of a record, for the end of the next commands, or ''
//   unlooked(look)          the sentence for the user when pictures were shown that nobody had looked at, or ''
// A session told the user twice that it had checked the previews itself and had opened none of them. No program sees a
// look, so the record asks for what can be seen in each picture: `saw`. Only an empty one and the same words for several
// pictures are refused; what the words mean is not judged.
//   { "schemaVersion": 1, "pictures": [{ "id": "V001", "file": "previews/img/V001.png", "sha256": "...", "saw": "", "fix": "" }] }
// `fix` is not in the record of the captures: what is wrong in the picture, or "없음".
// The slides of the briefing have a record for each screen, agents/briefing-look-S01.json, with a row for each slide. The
// row says where the boxes lie in pixels of the picture, and counts while the slide and its two pictures stay the same.
// Slides said that a date had stayed where the pictures showed another one. The one who looked had been told to say what
// is in the pictures, and not to hold the words against them. So a row carries the words, the result and the values that
// were replaced as `slide`, and `fits` has to be answered: "맞음", or "다름: " and why. A row of an older version has no
// `slide`, and nothing is asked of it.
// Whoever looks may be wrong each time, or find something else each time, and the briefing would never be made. So
// agents/briefing-wrong.json keeps for each slide in how many forms it was refused, and after RETRIES mended ones it stops
// nothing more: the reason goes to the user instead. Only another slide or picture is another form, not another call.
// The one who looks may write the whole record again and lose what is not theirs: a session left out five of six sha256,
// the next command took the rows for new pictures and emptied them, and the session stopped to ask who had done that. So
// look-made.json holds what this program wrote: { records: { "shots/look.json": { rows, gone, notices } } }. Of the record
// only the words are read; which picture a row is about comes from here. A picture made again still loses its words, with
// `cleared` in its row and a line after the next commands. `past` keeps the words and the hashes of the pictures before.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { handOver, slideBrief, slideLines } from './briefs.mjs';
import { deniesOf, saysOf } from './changed-values.mjs';
import { PF, hashJson, hashPath, readJson, writeJson } from './run-state.mjs';

export const PREVIEWS = 'previews/look.json', SHOTS = 'shots/look.json';
const from = (runDir, file, list) => (existsSync(join(runDir, file)) ? list(readJson(join(runDir, file))) : []);
/** The same file, or the same screen drawn again. */
const samePicture = (a, b) => a.sha256 === b.sha256 || Boolean(a.input && a.input === b.input);
/**
 * What decided how a picture looks: the way into its state and what was measured there. A busy PC draws the same screen in two
 * slightly different ways, and then only the hash of the file is another one. It is kept in look-made.json alone.
 */
function measuredIn(runDir) {
  const { items = [], styles = [] } = from(runDir, 'elements.json', (e) => e), { screens = [] } = from(runDir, 'screen-plan.json', (p) => p), base = hashPath(join(runDir, 'base.html'));
  const styled = (p) => p && { ...p, style: styles[p.style] }; // the number of a style depends on the styles before it
  return ({ screen, key }) => {
    const plan = screens.find((x) => x.id === screen), here = items.filter((e) => e.screen === screen && e.state === key && !e.probe).map((e) => ({ ...styled(e), before: styled(e.before), after: styled(e.after), dom: { ...e.dom, parent: null } }));
    return here.length ? { input: hashJson([base, plan?.viewport ?? '', plan?.states.find((x) => x.key === key) ?? null, here]) } : {};
  };
}
const PICTURES = {
  [PREVIEWS]: (runDir) => from(runDir, 'previews.json', (p) => p.entries.filter((e) => e.status === 'ready').map((e) => ({ id: e.id, file: e.preview.file, sha256: e.preview.sha256, ...(e.elements ? { input: hashJson([p.settings, e.changesSha256, e.stepsSha256, e.elements.sha256, e.screen, e.state, e.probe, e.viewport, e.yCss ?? 0, e.boxes]) } : {}) }))),
  [SHOTS]: (runDir) => from(runDir, 'shots/cur/index.json', (p) => { const measured = measuredIn(runDir); return p.states.filter((s) => !s.error).flatMap((s) => s.tiles.map(({ png, ...webp }) => ({ id: `${s.screen}:${s.key}`, file: (png ?? webp).file, sha256: (png ?? webp).sha256, ...measured(s) }))); }),
};

const MADE = 'look-made.json', WORDS = ['saw', 'fix', 'fits'], PAST = 10, TELLS = 3;
const madeIn = (runDir) => { try { return readJson(join(runDir, MADE)).records ?? {}; } catch { return {}; } };
const str = (v) => (typeof v === 'string' ? v : '');
const seenIn = (r) => Object.fromEntries(WORDS.filter((k) => typeof r?.[k] === 'string').map((k) => [k, r[k]]));
const hasWords = (r) => WORDS.some((k) => str(r?.[k]).trim());
/** Whether `r`, as somebody wrote it, names the picture or slide of the row `m`. */
const names = (r, m, made) => (!m.about && typeof r.file === 'string' ? r.file.replaceAll('\\', '/').endsWith(m.file) : r.id === m.id && (m.about || made.filter((x) => x.id === m.id).length === 1));

/**
 * The rows as they were left, each about the picture that this program gave it. `strays` are rows with words that name none
 * of them, `late` those written for a picture of before. A file that cannot be read is told and never written over: it may
 * hold what somebody saw.
 */
function rowsOf(runDir, file) {
  const path = join(runDir, file), none = { rows: [], strays: [], late: [], given: [], broken: '' };
  if (!existsSync(path)) return none;
  let given;
  try { given = readJson(path).pictures; } catch (e) { return { ...none, broken: e.message }; }
  if (!Array.isArray(given)) return { ...none, broken: `${path} 에 pictures 목록이 없음` };
  const made = madeIn(runDir)[file]?.rows, list = given.filter((r) => r && typeof r === 'object');
  if (!made) return { ...none, rows: list, given }; // a run of an older version
  const used = new Set(), late = [];
  const rows = made.map((m) => {
    const own = list.filter((r) => names(r, m, made)), r = own.find((x) => x.sha256 === m.sha256) ?? own.find(hasWords) ?? own[0] ?? list.find((x) => x.sha256 === m.sha256);
    for (const x of [...own, r]) used.add(x);
    if (r && r.sha256 !== m.sha256 && m.past?.some((x) => x.sha256 === r.sha256)) { if (hasWords(r)) late.push(m.id); return m; }
    return { ...m, ...seenIn(r) };
  });
  return { rows, strays: list.filter((r) => !used.has(r) && hasWords(r)), late, given, broken: '' };
}
/** Writes the record and what this program has to remember of it. */
function keepRows(runDir, file, rows, { gone = [], notices = [] } = {}) {
  if (!rows.length && !existsSync(join(runDir, file))) return;
  const all = madeIn(runDir), was = JSON.stringify(all), shown = rows.map(({ past, input, ...r }) => r);
  if (!existsSync(join(runDir, file)) || JSON.stringify(rowsOf(runDir, file).given) !== JSON.stringify(shown)) writeJson(join(runDir, file), { schemaVersion: 1, pictures: shown });
  all[file] = { rows, gone, notices };
  if (JSON.stringify(all) !== was) writeJson(join(runDir, MADE), { schemaVersion: 1, records: all });
}
/** The words without the number of the picture, spaces and marks. */
const wordsOf = ({ id, saw }) => saw.replaceAll(id, '').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

const NONE = '없음';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** The row of `p` when nothing was seen of it as it is now. `old` is the row of the same picture or slide before. */
function madeAgain(p, old, known) {
  const past = old ? [...(old.past ?? []), { sha256: old.sha256, ...(old.input ? { input: old.input } : {}), ...seenIn(old) }].slice(-PAST) : [], back = !p.about && past.find((x) => samePicture(x, p) && hasWords(x));
  if (back) return { ...p, ...seenIn(back), past }; // the picture is again what it was
  const why = !old || !hasWords(old) ? old?.cleared : p.about ? '장이나 그림이 바뀜' : known ? '다시 찍은 그림이 전과 다름' : 'sha256 이 지금 그림의 것이 아니고, 전 그림의 기록도 없음';
  return { ...p, ...(why ? { cleared: why } : {}), ...(past.length ? { past } : {}) };
}
/** One notice for each reason. */
function noticesOf(was, now, { strays, late }) {
  const fresh = now.filter((r) => r.cleared && !was.some((o) => o.sha256 === r.sha256 && o.cleared === r.cleared)), whys = [...new Set(fresh.map((r) => r.cleared))];
  return [...whys.map((why) => ({ ids: [...new Set(fresh.filter((r) => r.cleared === why).map((r) => r.id))], why, tells: TELLS })),
    ...(late.length ? [{ ids: late, why: '바뀌기 전 그림의 sha256 이 적힌 줄이라 그 글을 받지 않음', tells: TELLS }] : []),
    ...(strays.length ? [{ strays: strays.map((r) => ({ id: str(r.id), ...seenIn(r) })), why: '어느 그림의 줄인지 알 수 없어 뺌(id, file, sha256 이 모두 맞지 않음)', tells: TELLS }] : [])];
}
const isFilled = (r) => Boolean(str(r.saw).trim() && (!r.slide || str(r.fits).trim()));
/** The row of `p` with what was seen of it. `own` is the row that is already about it, `stays` whether its slide says the same as then. */
function rowNow(file, p, own, made) {
  const { saw, fix, fits, past, cleared, ...rest } = own ? { ...own, ...p, ...seenIn(own) } : made(), stays = !p.slide || !own || same(own.slide, p.slide);
  const why = !stays && str(fits).trim() ? '결과 표시나 바뀐 값이 달라져 fits 를 다시 적음' : cleared;
  const row = { ...rest, saw: str(saw), ...(file === SHOTS ? {} : { fix: str(fix) }), ...(p.slide ? { fits: stays ? str(fits) : '' } : {}) };
  return { ...row, ...(why && !isFilled(row) ? { cleared: why } : {}), ...(past ? { past } : {}) };
}
/**
 * { path, pictures, unseen, repeated, copied, broken, open }: how many pictures there are, and the numbers of those without
 * words of their own. `copied`: the very words for the picture before this one. `open`: seen, and nothing said of what to mend.
 */
export function lookAt(runDir, file, list = PICTURES[file](runDir)) {
  const path = join(runDir, file), left = rowsOf(runDir, file), { rows, broken } = left, record = (existsSync(path) && madeIn(runDir)[file]) || {}, before = [...rows, ...(record.gone ?? [])];
  const place = (p) => (r) => (p.about ? r.about === p.about : r.file === p.file);
  const now = list.map(({ past: _, cleared: __, ...p }) => {
    const here = rows.filter((r) => r.file === p.file), own = here.find((r) => r.sha256 === p.sha256) ?? here.find((r) => samePicture(r, p));
    return rowNow(file, p, own, () => madeAgain(p, before.find(place(p)), Boolean(record.rows)));
  });
  if (!broken) keepRows(runDir, file, now, { gone: before.filter((r) => hasWords(r) && !list.some((p) => place(p)(r))), notices: [...(record.notices ?? []), ...noticesOf(record.rows ?? [], now, left)] });
  const alike = (a) => wordsOf(a) && now.some((b) => b.sha256 !== a.sha256 && wordsOf(b) === wordsOf(a)), ids = (some) => [...new Set(some.map((p) => p.id))];
  const copy = (p) => !p.about && wordsOf(p) && (p.past ?? []).some((x) => !samePicture(x, p) && x.saw && wordsOf({ id: p.id, saw: x.saw }) === wordsOf(p));
  return { path, pictures: now.length, unseen: ids(now.filter((p) => !wordsOf(p))), repeated: ids(now.filter(alike)), copied: ids(now.filter(copy)), left: now.filter((p) => !wordsOf(p) || alike(p) || copy(p)).length, broken, open: ids(now.filter((p) => wordsOf(p) && p.fix?.trim() === '')) };
}

/** Said TELLS times, for the output of a command may go nowhere, and only of what is still empty. */
export function tellCleared(runDir) {
  const all = madeIn(runDir), lines = [];
  for (const [file, record] of Object.entries(all)) for (const n of (record.notices ?? []).filter((x) => x.tells > 0)) {
    const empty = new Set(rowsOf(runDir, file).rows.filter((r) => !isFilled(r)).map((r) => r.id)), ids = n.strays ? n.strays.map((r) => r.id || '번호 없음') : n.ids.filter((id) => empty.has(id));
    n.tells = ids.length ? n.tells - 1 : 0;
    if (ids.length) lines.push(`${file} 에서 ${n.strays ? '뺀 줄' : '비운 칸'}: ${ids.join(', ')}. 까닭: ${n.why}`);
  }
  if (!lines.length) return '';
  for (const record of Object.values(all)) record.notices = (record.notices ?? []).filter((n) => n.tells > 0 || n.strays);
  writeJson(join(runDir, MADE), { schemaVersion: 1, records: all });
  return `${lines.join('\n')}\n이 프로그램이 한 일이라 사용자에게 묻지 않고 이어 감. 그림을 다시 열어 보고 적음. 전에 적은 글은 ${MADE} 에 있으나 옛 그림의 것이라 옮겨 적지 않음\n`;
}

const said = (p) => (typeof p?.fix === 'string' ? p.fix.replace(/\s+/g, ' ').trim() : '');
const toMend = (p) => said(p) && said(p).replace(/[^\p{L}\p{N}]/gu, '') !== NONE;
/** { left, untold }: the lines "V003(S01-3) ..." of the previews whose `fix` names something, and the numbers of those seen without a word on that. */
export function fixesOf(runDir) {
  const items = new Map(from(runDir, 'previews.json', (p) => p.entries.map((e) => [e.id, e.items.join(', ')]))), { rows } = rowsOf(runDir, PREVIEWS);
  return {
    left: rows.filter(toMend).map((p) => `${p.id}${items.get(p.id) ? `(${items.get(p.id)})` : ''} ${said(p)}`),
    untold: rows.filter((p) => typeof p?.saw === 'string' && p.saw.trim() && !said(p)).map((p) => p.id),
  };
}
const TO_FIX = `fix 에는 고칠 점을 적고 없으면 ${NONE} 이라고 적음`;
export const toLook = ({ path, pictures, unseen, repeated, copied, left, broken, open }) => (!left && open.length ? `그림 ${pictures}장 가운데 ${open.length}장에 고칠 점을 적지 않음: ${open.join(', ')}\n할 일: ${path} 의 ${TO_FIX}` : left ? [
  broken || `그림 ${pictures}장 가운데 ${left}장에 본 것을 적지 않음${unseen.length ? `. 빈 칸: ${unseen.join(', ')}` : ''}${repeated.length ? `. 다른 그림과 똑같은 글: ${repeated.join(', ')}` : ''}${copied.length ? `. 바뀌기 전 그림에 적은 것과 똑같은 글: ${copied.join(', ')}` : ''}`,
  `할 일: 그림을 하나씩 열어 보고(Claude Code 는 Read, Codex 는 view_image) ${path} 의 saw 에 그 그림에서 보이는 것을 적음. 다른 칸(sha256 등)은 그대로 둠. 열지 않은 그림에는 적지 않음${path.endsWith(join(PREVIEWS)) ? `. ${TO_FIX}` : ''}`].join('\n') : '');

/** `look` is what run.json and approval-2.json keep: { pictures, unseen }, both counts. */
export const unlooked = (look) => (look?.unseen ? `시안 그림 ${look.pictures}장${look.unseen === look.pictures ? '을' : ` 가운데 ${look.unseen}장을`} 사용자에게 보이기 전에 아무도 보지 않음. 겹침, 잘림, 어색한 모양이 남아 있을 수 있음` : '');

// ---------- the slides of the briefing ----------

const slidesLook = (screen) => `agents/briefing-look-${screen}.json`;
const slidesOf = (runDir, screen) => readJson(join(runDir, `briefing/${screen}.json`)).slides;
const withSlides = (runDir) => (existsSync(join(runDir, 'briefing')) ? readdirSync(join(runDir, 'briefing')).flatMap((f) => /^(S\d{2,})\.json$/.exec(f)?.[1] ?? []).sort() : []);
const stampOf = (slide, { cur, aft }) => hashJson([slide, cur?.sha256 ?? null, aft?.sha256 ?? null]);
/** The words of a slide that say something of the pictures. */
export const wordsIn = ({ now, head, body }) => ({ now, head, body });
/** The row of each slide as it is now, undefined where the slide or a picture changed since the row was made. */
function rowsNow(runDir, screen) {
  const { rows } = rowsOf(runDir, slidesLook(screen)), there = (p) => !p || hashPath(join(runDir, p.file)) === p.sha256;
  return slidesOf(runDir, screen).map((slide) => rows.find((r) => r && r.sha256 === stampOf(slide, r) && there(r.cur) && there(r.aft)));
}

/** What a slide is known by while its words change: its opinion or its state, and which one of those it is. */
const namesOf = (slides) => { const seen = new Map(); return slides.map(({ opinion, state }) => { const name = opinion || state, n = (seen.get(name) ?? 0) + 1; seen.set(name, n); return `${name} ${n}`; }); };

export function noteSlides(runDir, screen, pictures) {
  noteWrong(runDir, screen, rowsOf(runDir, slidesLook(screen)).rows); // before the row of a mended slide is gone
  const slides = slidesOf(runDir, screen), names = namesOf(slides);
  return lookAt(runDir, slidesLook(screen), slides.map((slide, i) => ({ id: `${screen} ${i + 1}번째 장`, about: names[i], file: `briefing/${screen}.json`, sha256: stampOf(slide, pictures[i]), ...pictures[i] })));
}

const FITS = '맞음', numberIn = (id) => Number(/\d+(?=번째)/.exec(id)[0]);
const fitsOf = (r) => (r.slide && typeof r.fits === 'string' ? r.fits.replace(/\s+/g, ' ').trim() : '');
const isWrong = (r) => fitsOf(r).startsWith('다름');
/** Seen, and not said whether the words fit. "맞음, but" says neither. */
const unjudged = (r) => Boolean(r.slide) && wordsOf(r) && !isWrong(r) && fitsOf(r).replace(/[\s.]+$/, '') !== FITS;

export function slidesLeft(runDir, screens = withSlides(runDir)) {
  const now = screens.map((screen) => [screen, rowsNow(runDir, screen)]), stale = now.filter(([, rows]) => rows.includes(undefined)).map(([screen]) => screen);
  if (stale.length) return staleSlides(stale);
  const looks = now.map(([screen, rows]) => { const look = lookAt(runDir, slidesLook(screen), rows); return { screen, ...look, unjudged: rowsOf(runDir, slidesLook(screen)).rows.filter(unjudged).map((r) => r.id) }; }).filter((l) => l.left || l.open.length || l.unjudged.length);
  const told = (name, kind) => { const list = looks.filter((l) => l[kind].length); return list.length ? [`${name}: ${list.map((l) => `${l.screen} ${l[kind].map(numberIn).join(', ')}번째`).join(', ')}`] : []; };
  if (!looks.length) return '';
  const briefs = looks.map((l) => slideBrief(runDir, l.screen, { file: slidesLook(l.screen), rows: rowsOf(runDir, slidesLook(l.screen)).rows.filter((r) => [...l.unseen, ...l.repeated, ...l.open, ...l.unjudged].includes(r.id)) }));
  return [...told('검토하지 않은 장', 'unseen'), ...told('다른 장과 똑같은 글을 적은 장', 'repeated'), ...told('고칠 점이 있는지 적지 않은 장', 'open'), ...told(`글이 그림과 맞는지 적지 않은 장(fits 는 ${FITS} 이나 다름: <까닭>)`, 'unjudged'),
    ...handOver('할 일: 장을 쓰지 않은 검토 에이전트', briefs)].join('\n');
}
const staleSlides = (screens) => `그림을 찍은 뒤 장이 바뀌었거나 찍지 않은 화면: ${screens.join(', ')}\n할 일: briefing shoot 를 실행. 바뀌지 않은 그림은 다시 찍지 않음`;

const SAME = ['그대로 둠', '고치지 않음'], MADE_IT = ['고침', '일부 고침'];
/** The boxes show other texts than before, and the slide says that nothing was done and not what is there now. */
function unsaid({ slide }) {
  if (!slide?.texts) return false;
  if (SAME.includes(slide.result)) return !saysOf(slide.texts, Object.values(wordsIn(slide)).join(' '));
  return MADE_IT.includes(slide.result) && deniesOf(slide.texts, `${slide.head}\n${slide.body}`);
}
const WRONG = 'agents/briefing-wrong.json', RETRIES = 3, KINDS = { fits: isWrong, texts: unsaid };
function wrongOf(runDir) {
  try { return readJson(join(runDir, WRONG)).slides ?? {}; } catch { return {}; }
}
/** Adds the form that each refused row has now, unless it is the one that was refused last. Returns the whole record. */
function noteWrong(runDir, screen, rows) {
  const all = wrongOf(runDir), was = JSON.stringify(all);
  for (const r of rows) for (const [kind, refused] of Object.entries(KINDS)) if (r?.about && refused(r)) {
    const forms = ((all[`${screen} ${r.about}`] ??= {})[kind] ??= []);
    if (forms.at(-1) !== r.sha256) forms.push(r.sha256);
  }
  if (JSON.stringify(all) !== was) writeJson(join(runDir, WRONG), { schemaVersion: 1, slides: all });
  return all;
}
/** The refused rows, each with the kinds that still stop the run (`stops`) and how often it was mended and looked at again. */
function refusedNow(runDir, screens) {
  return screens.flatMap((screen) => {
    const rows = rowsNow(runDir, screen), all = noteWrong(runDir, screen, rows);
    return rows.filter(Boolean).map((r) => {
      const again = (kind) => (all[`${screen} ${r.about}`]?.[kind]?.length ?? 1) - 1, kinds = Object.keys(KINDS).filter((k) => KINDS[k](r)), stops = kinds.filter((k) => again(k) < RETRIES);
      return { r, kinds, stops, again: Math.max(0, ...stops.map(again)) };
    }).filter((x) => x.kinds.length);
  });
}
export const slidesPassed = (runDir, screens) => refusedNow(runDir, screens).filter((x) => !x.stops.length).map((x) => x.r.id);

const UNSAID = '상자 안 글자가 두 화면에서 다른데 장의 글이 그것을 말하지 않음', DENIED = '상자 안 글자가 두 화면에서 다른데 장의 글은 바꾸지 않았다고만 함';
/** Whoever looked has the last word, until RETRIES: only a slide or a picture that is made again gets another answer. */
export function slidesWrong(runDir, screens = withSlides(runDir)) {
  const wrong = refusedNow(runDir, screens).filter((x) => x.stops.length);
  if (!wrong.length) return '';
  const why = ({ r, stops }) => [stops.includes('fits') ? fitsOf(r) : '', stops.includes('texts') ? `결과 표시가 "${r.slide.result}" 이고 ${SAME.includes(r.slide.result) ? UNSAID : DENIED}` : ''].filter(Boolean).join('. ');
  return [`글이나 결과 표시가 그림과 다른 장 ${wrong.length}개`, ...wrong.flatMap((x) => [`  ${x.r.id}(${x.r.file} 의 slides[${numberIn(x.r.id) - 1}]): ${why(x)}${x.again ? `. 고쳐서 다시 본 횟수 ${x.again}` : ''}`, ...slideLines(x.r.slide).map((l) => `    ${l}`)]),
    '할 일: 그 장의 now, head, body 를 그림과 바뀐 값에 맞게 고침. 결과 표시가 다르면 그 문제를 실제로 고친 항목의 번호를 그 장의 items 에 더함(다른 화면의 항목도 됨). 고침인데 남은 것이 있으면 body 에 남은 것을 적음. 상자 안 글자가 달라졌으면 무엇이 무엇으로 바뀌었는지 화면의 글자 그대로 적음(긴 글은 한 낱말이면 됨). 검토한 쪽이 적은 fits 는 고치지 않음',
    `${RETRIES}번 고쳐서 다시 보아도 다르면 그 장은 더 막지 않고, 남은 까닭을 결과 보고에 그대로 적음. 고치지 않고 다시 부른 것은 세지 않음`,
    '그 뒤 아래 명령을 실행. 고친 장의 칸만 비워지고, 그 장만 다시 검토하게 됨', `  node "${PF}" briefing shoot --run "${runDir}"`].join('\n');
}

/**
 * For the finished page. `told` is what each screen says of its slides now, { S01: [slide, ...] }. `screens` are those
 * whose rows ask for `fits`; `stale` tells what to do when one of them was looked at with other words, results or values.
 */
export function judged(runDir, told) {
  const screens = Object.keys(told).filter((screen) => rowsOf(runDir, slidesLook(screen)).rows.some((r) => r?.slide));
  const stale = screens.filter((screen) => rowsNow(runDir, screen).some((r, i) => !r || !same(r.slide, told[screen][i])));
  return { screens, stale: stale.length ? staleSlides(stale) : '' };
}

export function keepSlides(runDir, change) {
  const was = withSlides(runDir).map((screen) => [screen, rowsNow(runDir, screen)]);
  change();
  for (const [screen, rows] of was.filter((w) => w[1].some(Boolean))) {
    const slides = slidesOf(runDir, screen);
    keepRows(runDir, slidesLook(screen), rows.flatMap((r, i) => (r ? [{ ...r, sha256: stampOf(slides[i], r), ...(r.slide ? { slide: { ...r.slide, ...wordsIn(slides[i]) } } : {}) }] : [])), madeIn(runDir)[slidesLook(screen)]);
  }
}

/** `rows` are those with words, each with the file they are in, `left`, `wrong` and `unsaid` the lines of what nobody mended. */
export function slidesSeen(runDir) {
  const all = withSlides(runDir).flatMap((screen) => rowsNow(runDir, screen).map((r) => ({ ...r, record: slidesLook(screen) }))), rows = all.filter((r) => typeof r.saw === 'string' && wordsOf(r));
  const wrong = rows.filter(isWrong).map((r) => `${r.id} ${fitsOf(r)}`), silent = rows.filter(unsaid).map((r) => `${r.id} ${slideLines(r.slide).at(-1)}`);
  return { slides: all.length, unseen: all.length - rows.length, wrong, unsaid: silent, left: rows.filter(toMend).map((r) => `${r.id} ${said(r)}`), rows };
}
