// look.mjs: which pictures were opened and looked at, by what was written down of each.
//   lookAt(runDir, file)    how the record `file` stands now; adds an empty row for every new or changed picture
//   toLook(look)            what is left to look at and where to write it, or ''
//   fixesOf(runDir)         what the look found and nobody mended: a picture made again loses its row
//   noteSlides(runDir, screen, pictures)   the record of the slides of one screen; pictures: { cur, aft } of each slide
//   slidesLeft(runDir, screens)    what is left to look at before the words of the slides go to the seats, or ''
//   keepSlides(runDir, change)     what was seen of the slides stays when `change` puts the agreed words into them
//   slidesSeen(runDir)      { slides, unseen, left, rows } of the briefing, for the user
//   unlooked(look)          the sentence for the user when pictures were shown that nobody had looked at, or ''
// A session told the user twice that it had checked the previews itself and had opened none of them. No program sees a
// look, so the record asks for what can be seen in each picture: `saw`. Only an empty one and the same words for several
// pictures are refused; what the words mean is not judged.
//   { "schemaVersion": 1, "pictures": [{ "id": "V001", "file": "previews/img/V001.png", "sha256": "...", "saw": "", "fix": "" }] }
// `fix` is not in the record of the captures: what is wrong in the picture, or "없음".
// The slides of the briefing have a record for each screen, agents/briefing-look-S01.json, with a row for each slide. The
// row says where the boxes lie in pixels of the picture, and counts while the slide and its two pictures stay the same.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { hashJson, hashPath, readJson, writeJson } from './run-state.mjs';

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
/** { path, pictures, unseen, repeated, broken, open }: how many pictures there are, and the numbers of those without words of their own. `open`: seen, and nothing said of what to mend. */
export function lookAt(runDir, file, list = PICTURES[file](runDir)) {
  const path = join(runDir, file), { rows, broken } = rowsOf(path);
  const now = list.map((p) => {
    const { saw, fix } = rows.find((r) => r?.file === p.file && r.sha256 === p.sha256) ?? {}, str = (v) => (typeof v === 'string' ? v : '');
    return { ...p, saw: str(saw), ...(file === SHOTS ? {} : { fix: str(fix) }) };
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
/** The row of each slide as it is now, undefined where the slide or a picture changed since the row was made. */
function rowsNow(runDir, screen) {
  const { rows } = rowsOf(join(runDir, slidesLook(screen))), there = (p) => !p || hashPath(join(runDir, p.file)) === p.sha256;
  return slidesOf(runDir, screen).map((slide) => rows.find((r) => r && r.sha256 === stampOf(slide, r) && there(r.cur) && there(r.aft)));
}

export const noteSlides = (runDir, screen, pictures) => lookAt(runDir, slidesLook(screen), slidesOf(runDir, screen).map((slide, i) => ({ id: `${screen} ${i + 1}번째 장`, file: `briefing/${screen}.json`, sha256: stampOf(slide, pictures[i]), ...pictures[i] })));

export function slidesLeft(runDir, screens = withSlides(runDir)) {
  const now = screens.map((screen) => [screen, rowsNow(runDir, screen)]), stale = now.filter(([, rows]) => rows.includes(undefined)).map(([screen]) => screen);
  if (stale.length) return `그림을 찍은 뒤 장이 바뀌었거나 찍지 않은 화면: ${stale.join(', ')}\n할 일: briefing shoot 를 실행. 바뀌지 않은 그림은 다시 찍지 않음`;
  const looks = now.map(([screen, rows]) => ({ screen, ...lookAt(runDir, slidesLook(screen), rows) })).filter((l) => l.left || l.open.length);
  const told = (name, kind) => { const list = looks.filter((l) => l[kind].length); return list.length ? [`${name}: ${list.map((l) => `${l.screen} ${l[kind].map((id) => /\d+(?=번째)/.exec(id)[0]).join(', ')}번째`).join(', ')}`] : []; };
  return looks.length ? [...told('검토하지 않은 장', 'unseen'), ...told('다른 장과 똑같은 글을 적은 장', 'repeated'), ...told('고칠 점이 있는지 적지 않은 장', 'open'),
    `할 일: 장을 쓰지 않은 검토 에이전트가 ${looks.map((l) => slidesLook(l.screen)).join(', ')} 의 장마다 그림을 열어 보고(Claude Code 는 Read, Codex 는 view_image) saw 에 보이는 것을 적음. ${TO_FIX}. 맡기는 법은 references/briefing.md 의 "검토 에이전트"`].join('\n') : '';
}

export function keepSlides(runDir, change) {
  const was = withSlides(runDir).map((screen) => [screen, rowsNow(runDir, screen)]);
  change();
  for (const [screen, rows] of was.filter((w) => w[1].some(Boolean))) {
    const slides = slidesOf(runDir, screen);
    writeJson(join(runDir, slidesLook(screen)), { schemaVersion: 1, pictures: rows.flatMap((r, i) => (r ? [{ ...r, sha256: stampOf(slides[i], r) }] : [])) });
  }
}

/** `rows` are those with words, each with the file they are in, `left` the lines of what nobody mended. */
export function slidesSeen(runDir) {
  const all = withSlides(runDir).flatMap((screen) => rowsNow(runDir, screen).map((r) => ({ ...r, record: slidesLook(screen) }))), rows = all.filter((r) => typeof r.saw === 'string' && wordsOf(r));
  return { slides: all.length, unseen: all.length - rows.length, left: rows.filter(toMend).map((r) => `${r.id} ${said(r)}`), rows };
}
