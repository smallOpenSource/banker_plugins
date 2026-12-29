// look.mjs: which pictures were opened and looked at, by what was written down of each.
//   lookAt(runDir, file)    how the record `file` stands now; adds an empty row for every new or changed picture
//   toLook(look)            what is left to look at and where to write it, or ''
//   fixesOf(runDir)         what the look found and nobody mended: a picture made again loses its row
//   noteSlides(runDir, screen, pictures)   the record of the slides of one screen; pictures: { cur, aft } of each slide
//   slidesLeft(runDir, screens)    what is left to look at before the words of the slides go to the seats, or ''
//   slidesWrong(runDir, screens)   the slides whose words do not fit the pictures, and how to mend them, or ''
//   slidesPassed(runDir, screens)  the numbers of those that no longer stop the run, see below
//   judged(runDir, told)    what keeps the finished page from being made: { stale, screens }, see below
//   keepSlides(runDir, change)     what was seen of the slides stays when `change` puts the agreed words into them
//   slidesSeen(runDir)      { slides, unseen, left, wrong, unsaid, rows } of the briefing, for the user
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
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { handOver, slideBrief, slideLines } from './briefs.mjs';
import { saysOf } from './changed-values.mjs';
import { PF, hashJson, hashPath, readJson, writeJson } from './run-state.mjs';

export const PREVIEWS = 'previews/look.json', SHOTS = 'shots/look.json';
const from = (runDir, file, list) => (existsSync(join(runDir, file)) ? list(readJson(join(runDir, file))) : []);
const PICTURES = {
  [PREVIEWS]: (runDir) => from(runDir, 'previews.json', (p) => p.entries.filter((e) => e.status === 'ready').map((e) => ({ id: e.id, file: e.preview.file, sha256: e.preview.sha256 }))),
  [SHOTS]: (runDir) => from(runDir, 'shots/cur/index.json', (p) => p.states.filter((s) => !s.error).flatMap((s) => s.tiles.map(({ png, ...webp }) => ({ id: `${s.screen}:${s.key}`, file: (png ?? webp).file, sha256: (png ?? webp).sha256 })))),
};

/** The rows as they were left. A file that cannot be read is told and never written over: it may hold what somebody saw. */
function rowsOf(path) {
  if (!existsSync(path)) return { rows: [], broken: '' };
  try {
    const { pictures } = readJson(path);
    return Array.isArray(pictures) ? { rows: pictures, broken: '' } : { rows: [], broken: `${path} 에 pictures 목록이 없음` };
  } catch (e) { return { rows: [], broken: e.message }; }
}
/** The words without the number of the picture, spaces and marks. */
const wordsOf = ({ id, saw }) => saw.replaceAll(id, '').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

const NONE = '없음';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** { path, pictures, unseen, repeated, broken, open }: how many pictures there are, and the numbers of those without words of their own. `open`: seen, and nothing said of what to mend. */
export function lookAt(runDir, file, list = PICTURES[file](runDir)) {
  const path = join(runDir, file), { rows, broken } = rowsOf(path);
  const now = list.map((p) => {
    const { saw, fix, fits, slide } = rows.find((r) => r?.file === p.file && r.sha256 === p.sha256) ?? {}, str = (v) => (typeof v === 'string' ? v : '');
    return { ...p, saw: str(saw), ...(file === SHOTS ? {} : { fix: str(fix) }), ...(p.slide ? { fits: same(slide, p.slide) ? str(fits) : '' } : {}) };
  });
  if (!broken && JSON.stringify(rows) !== JSON.stringify(now)) writeJson(path, { schemaVersion: 1, pictures: now });
  const alike = (a) => wordsOf(a) && now.some((b) => b.sha256 !== a.sha256 && wordsOf(b) === wordsOf(a)), ids = (list) => [...new Set(list.map((p) => p.id))];
  return { path, pictures: now.length, unseen: ids(now.filter((p) => !wordsOf(p))), repeated: ids(now.filter(alike)), left: now.filter((p) => !wordsOf(p) || alike(p)).length, broken, open: ids(now.filter((p) => wordsOf(p) && p.fix?.trim() === '')) };
}

const said = (p) => (typeof p?.fix === 'string' ? p.fix.replace(/\s+/g, ' ').trim() : '');
const toMend = (p) => said(p) && said(p).replace(/[^\p{L}\p{N}]/gu, '') !== NONE;
/** { left, untold }: the lines "V003(S01-3) ..." of the previews whose `fix` names something, and the numbers of those seen without a word on that. */
export function fixesOf(runDir) {
  const items = new Map(from(runDir, 'previews.json', (p) => p.entries.map((e) => [e.id, e.items.join(', ')]))), { rows } = rowsOf(join(runDir, PREVIEWS));
  return {
    left: rows.filter(toMend).map((p) => `${p.id}${items.get(p.id) ? `(${items.get(p.id)})` : ''} ${said(p)}`),
    untold: rows.filter((p) => typeof p?.saw === 'string' && p.saw.trim() && !said(p)).map((p) => p.id),
  };
}
const TO_FIX = `fix 에는 고칠 점을 적고 없으면 ${NONE} 이라고 적음`;
export const toLook = ({ path, pictures, unseen, repeated, left, broken, open }) => (!left && open.length ? `그림 ${pictures}장 가운데 ${open.length}장에 고칠 점을 적지 않음: ${open.join(', ')}\n할 일: ${path} 의 ${TO_FIX}` : left ? [
  broken || `그림 ${pictures}장 가운데 ${left}장에 본 것을 적지 않음${unseen.length ? `. 빈 칸: ${unseen.join(', ')}` : ''}${repeated.length ? `. 다른 그림과 똑같은 글: ${repeated.join(', ')}` : ''}`,
  `할 일: 그림을 하나씩 열어 보고(Claude Code 는 Read, Codex 는 view_image) ${path} 의 saw 에 그 그림에서 보이는 것을 적음. 열지 않은 그림에는 적지 않음${path.endsWith(join(PREVIEWS)) ? `. ${TO_FIX}` : ''}`].join('\n') : '');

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
  const { rows } = rowsOf(join(runDir, slidesLook(screen))), there = (p) => !p || hashPath(join(runDir, p.file)) === p.sha256;
  return slidesOf(runDir, screen).map((slide) => rows.find((r) => r && r.sha256 === stampOf(slide, r) && there(r.cur) && there(r.aft)));
}

/** What a slide is known by while its words change: its opinion or its state, and which one of those it is. */
const namesOf = (slides) => { const seen = new Map(); return slides.map(({ opinion, state }) => { const name = opinion || state, n = (seen.get(name) ?? 0) + 1; seen.set(name, n); return `${name} ${n}`; }); };

export function noteSlides(runDir, screen, pictures) {
  noteWrong(runDir, screen, rowsOf(join(runDir, slidesLook(screen))).rows); // before the row of a mended slide is gone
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
  const looks = now.map(([screen, rows]) => { const look = lookAt(runDir, slidesLook(screen), rows); return { screen, ...look, unjudged: rowsOf(look.path).rows.filter(unjudged).map((r) => r.id) }; }).filter((l) => l.left || l.open.length || l.unjudged.length);
  const told = (name, kind) => { const list = looks.filter((l) => l[kind].length); return list.length ? [`${name}: ${list.map((l) => `${l.screen} ${l[kind].map(numberIn).join(', ')}번째`).join(', ')}`] : []; };
  if (!looks.length) return '';
  const briefs = looks.map((l) => slideBrief(runDir, l.screen, { file: slidesLook(l.screen), rows: rowsOf(l.path).rows.filter((r) => [...l.unseen, ...l.repeated, ...l.open, ...l.unjudged].includes(r.id)) }));
  return [...told('검토하지 않은 장', 'unseen'), ...told('다른 장과 똑같은 글을 적은 장', 'repeated'), ...told('고칠 점이 있는지 적지 않은 장', 'open'), ...told(`글이 그림과 맞는지 적지 않은 장(fits 는 ${FITS} 이나 다름: <까닭>)`, 'unjudged'),
    ...handOver('할 일: 장을 쓰지 않은 검토 에이전트', briefs)].join('\n');
}
const staleSlides = (screens) => `그림을 찍은 뒤 장이 바뀌었거나 찍지 않은 화면: ${screens.join(', ')}\n할 일: briefing shoot 를 실행. 바뀌지 않은 그림은 다시 찍지 않음`;

const SAME = ['그대로 둠', '고치지 않음'];
/** The boxes show other texts than before, and the slide says that nothing was done and not what is there now. */
const unsaid = (r) => Boolean(r.slide?.texts) && SAME.includes(r.slide.result) && !saysOf(r.slide.texts, Object.values(wordsIn(r.slide)).join(' '));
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

const UNSAID = '상자 안 글자가 두 화면에서 다른데 장의 글이 그것을 말하지 않음';
/** Whoever looked has the last word, until RETRIES: only a slide or a picture that is made again gets another answer. */
export function slidesWrong(runDir, screens = withSlides(runDir)) {
  const wrong = refusedNow(runDir, screens).filter((x) => x.stops.length);
  if (!wrong.length) return '';
  const why = ({ r, stops }) => [stops.includes('fits') ? fitsOf(r) : '', stops.includes('texts') ? `결과 표시가 "${r.slide.result}" 이고 ${UNSAID}` : ''].filter(Boolean).join('. ');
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
  const screens = Object.keys(told).filter((screen) => rowsOf(join(runDir, slidesLook(screen))).rows.some((r) => r?.slide));
  const stale = screens.filter((screen) => rowsNow(runDir, screen).some((r, i) => !r || !same(r.slide, told[screen][i])));
  return { screens, stale: stale.length ? staleSlides(stale) : '' };
}

export function keepSlides(runDir, change) {
  const was = withSlides(runDir).map((screen) => [screen, rowsNow(runDir, screen)]);
  change();
  for (const [screen, rows] of was.filter((w) => w[1].some(Boolean))) {
    const slides = slidesOf(runDir, screen);
    writeJson(join(runDir, slidesLook(screen)), { schemaVersion: 1, pictures: rows.flatMap((r, i) => (r ? [{ ...r, sha256: stampOf(slides[i], r), ...(r.slide ? { slide: { ...r.slide, ...wordsIn(slides[i]) } } : {}) }] : [])) });
  }
}

/** `rows` are those with words, each with the file they are in, `left`, `wrong` and `unsaid` the lines of what nobody mended. */
export function slidesSeen(runDir) {
  const all = withSlides(runDir).flatMap((screen) => rowsNow(runDir, screen).map((r) => ({ ...r, record: slidesLook(screen) }))), rows = all.filter((r) => typeof r.saw === 'string' && wordsOf(r));
  const wrong = rows.filter(isWrong).map((r) => `${r.id} ${fitsOf(r)}`), silent = rows.filter(unsaid).map((r) => `${r.id} ${slideLines(r.slide).at(-1)}`);
  return { slides: all.length, unseen: all.length - rows.length, wrong, unsaid: silent, left: rows.filter(toMend).map((r) => `${r.id} ${said(r)}`), rows };
}
