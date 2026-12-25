// report-kit.mjs: what the two reports and draft.html share. Pictures with numbered boxes, two pictures side by side
// with the changed part enlarged, the frame of a page, and the checks that every such page has to pass.
//   const page = newPage();  page.picture({ w, h, files, boxes });  compare(page, { ... });  frame(page, { ... })
// A picture is { w, h, tiles: [{ cls, y, h }], boxes: [{ n, x, y, w, h }], texts: [{ x, y, w, h }] }. All lengths are
// CSS pixels from the top left of the picture, so the same numbers fit the full picture and the enlarged part.
// `texts` says where its words are (textsIn), so that the number of a box does not cover them.
// The pages hold no script: a hidden checkbox enlarges a picture.
import { existsSync, readFileSync } from 'node:fs';
import { styleText } from './html-inject.mjs';
import { attributesOf } from './inline-assets.mjs';
import { scanHtml } from './no-overlay.mjs';
import { PfError } from './run-state.mjs';

const ASSETS = new URL('../../assets/', import.meta.url);

export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const list = (lines, kind = 'ul') => (lines.length ? `<${kind}>${lines.map((l) => `<li>${l}</li>`).join('')}</${kind}>` : '');
export const table = (head, rows, { caption = '', id = '' } = {}) => `<table${id && ` id="${id}"`}>${caption && `<caption>${caption}</caption>`}<thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
export const row = (cells) => `<tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`;
export const badge = (text, kind = '') => `<span class="badge${kind && ` ${kind}`}">${text}</span>`;
/** O07 is shown as 합성 07. */
export const syntheticNo = (id) => `합성 ${id.slice(1)}`;
const quoteOf = (o) => `<span class="pq">${esc(o.text)}</span>`;
export const opinionLine = (o, href = '') => `${href ? `<a class="syn" href="${esc(href)}">${syntheticNo(o.id)}</a>` : `<span class="syn">${syntheticNo(o.id)}</span>`}${quoteOf(o)}`;
/** The words of a state for readers. */
export const captionOf = (plan, screen, state) => `${screen} ${plan.screens.find((s) => s.id === screen).states.find((s) => s.key === state).caption}`;
/** The words of an item before and after. One that stands on another screen or state is named after that place. */
export const wordingTable = (item, plan) => table(['위치', '바꾸기 전', '바꾼 뒤'], item.wording.map((w) => row([`${w.at ? esc(captionOf(plan, ...w.at.split(':'))) : item.screen}, ${esc(w.objectLabel)}, ${WORDING_KIND[w.kind]}`, w.before === null ? '없음' : esc(w.before), esc(w.after)])));
export const WORDING_KIND = { text: '화면 글자', placeholder: '입력 안내(placeholder)', 'aria-label': '화면 낭독기 이름(aria-label)', title: '도움말(title)', alt: '대체 문구(alt)' };
/** The names of the assumptions for readers. */
export const ASSUMPTION = { career: '경력', digital_literacy: '디지털 숙련', device: '기기', task_condition: '과업 조건', disability: '장애', trade_context: '업무 맥락' };
/** An occupation for readers. Some editions write it as one word with underscores. */
export const occupationName = (value) => value.replaceAll('_', ' ');
/** Where the people of a rule came from: the kind, the bundle by the start of its hash, and how much can be read there. */
export const originName = ({ kind, bundleSha256, sourceRows, totalRows }) => (kind === 'network' ? `네트워크, 전체 ${totalRows}행`
  : `${kind === 'attached' ? '동봉' : '등록한'} 묶음 ${bundleSha256.slice(0, 12)}, 묶음 ${sourceRows}명, 전체 ${totalRows}행`);
/** What the license asks for: who made it, where it is, what was changed. The report 02 and the last message tell it. */
export const sourceLines = (s) => [`페르소나 데이터셋: ${s.dataset}, 커밋 ${s.revision}`, `출처 표시: ${s.attribution}. ${s.url}`, `라이선스: ${s.license}, ${s.licenseUrl}`,
  `바꾼 것: ${s.changes}. 이름은 다른 글자로 바꾸고 소개를 요약함`, `원천: ${originName(s.origin)}`, ...s.notices.map((n) => `고지: ${n}`), ...s.caveats.map((c) => `주의: ${c}`)];
/** The screens of the plan in the order of its groups: [{ name, screens }]. */
export function groupsOf(plan) {
  const grouped = plan.groups.flatMap((g) => g.screens), rest = plan.screens.filter((s) => !grouped.includes(s.id));
  const groups = plan.groups.map((g) => ({ name: g.name, screens: g.screens.map((id) => plan.screens.find((s) => s.id === id)) }));
  return rest.length ? [...groups, { name: groups.length ? '그 밖의 화면' : '화면', screens: rest }] : groups;
}

// ---------- pictures ----------

/** The type of a picture from its first bytes. */
function imageType(bytes) {
  if (bytes.length > 24 && bytes.readUInt32BE(0) === 0x89504e47) return 'image/png';
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  throw new PfError('PNG 나 WebP 가 아닌 그림 파일');
}
export const dataUrl = (bytes) => `data:${imageType(bytes)};base64,${bytes.toString('base64')}`;
/** Width and height of a PNG in pixels. */
export function pngSize(bytes) {
  if (imageType(bytes) !== 'image/png') throw new PfError('PNG 가 아닌 그림 파일');
  return { w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20) };
}

/** The state of one page while it is written: its pictures, each kept once as a CSS rule, and the zoom switches. */
export function newPage() {
  const classes = new Map(), rules = [];
  let zoom = 0;
  return {
    /** The class that shows a picture. `address` gives a data URL or the path of a file beside the page. */
    imageClass(key, address) {
      if (!classes.has(key)) { classes.set(key, `im${classes.size + 1}`); rules.push(`.${classes.get(key)}{background-image:url(${address()})}`); }
      return classes.get(key);
    },
    nextZoom: () => `z${++zoom}`,
    imageCss: () => rules.join('\n'),
  };
}

/** Where the words, fields and drawings of one state lie in its picture, whose top left is at `clip` of the page. */
export function textsIn(elements, { screen, state, probe = null }, clip) {
  const below = new Map(); // element: the top of its highest child
  for (const { dom, rect, visible } of elements.items) if (visible) below.set(dom.parent, Math.min(below.get(dom.parent) ?? Infinity, rect.y));
  // A label is often as wide as its form and has the field in it. Its words stand above what it holds, and one line that
  // begins on the left ends where its letters end, at most this far.
  const wordsOf = ({ text, rect, style }, i) => {
    const { fontSize, textAlign, display, padding } = elements.styles[style], size = parseFloat(fontSize), sides = String(padding).split(' ').map(parseFloat), h = Math.min(rect.h, (below.get(i) ?? Infinity) - rect.y);
    if (!text || !(h >= size) || !/^(start|left)$/.test(textAlign) || !/^(block|inline-block|list-item)$/.test(display) || h >= 2.2 * size + 2 * (sides[0] || 0)) return rect;
    return { ...rect, h, w: Math.min(rect.w, (sides[3] ?? sides[1] ?? sides[0] ?? 0) + [...text].reduce((n, c) => n + (c < '\u1100' ? 0.7 : 1.05), 0) * size) };
  };
  return elements.items.flatMap((e, i) => {
    if (e.screen !== screen || e.state !== state || e.probe !== probe || !e.visible || !(e.text || e.graphic || e.attrs.placeholder || e.attrs.value)) return [];
    const { x, y, w, h } = wordsOf(e, i);
    return [{ x: x - clip.x, y: y - clip.y, w, h }];
  });
}

// The number of a box is a circle of a fixed size, so what it covers depends on how large the picture is shown. Its place
// is chosen for the two widths in SHOWN, the smallest that a narrow and a wide window give a picture. The circle touches its box
// and one corner of it stays at the same point of the picture, so in a larger picture it covers less and nothing new.
const SHOWN = { narrow: 200, wide: 540 }, CIRCLE = { h: 20, w: (n) => (n < 10 ? 20 : 24) }, GAP = 1, BORDER = 2;
const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const inside = (a, b) => a.x + a.w / 2 >= b.x && a.x + a.w / 2 <= b.x + b.w && a.y + a.h / 2 >= b.y && a.y + a.h / 2 <= b.y + b.h;
/** Every place of a circle at a box: { x, y, across, down }. A share of 1 means that the right or lower side of the circle stays where it is. */
function placesAt(b, w) {
  const h = CIRCLE.h, steps = (from, length, size) => [...Array(Math.min(40, Math.max(1, Math.floor(length / (size + GAP))))).keys()].map((i) => from + i * (size + GAP));
  const [left, right, top, bottom] = [b.x - GAP, b.x + b.w + GAP, b.y - GAP, b.y + b.h + GAP], along = steps(b.x, b.w, w), beside = steps(b.y, b.h, h);
  const at = (x, y, across = 0, down = 0) => ({ x: x - across * w, y: y - down * h, across, down });
  return [...along.map((x) => at(x, top, 0, 1)), at(b.x + b.w, top, 1, 1), at(left, top, 1, 1), at(right, top, 0, 1),
    ...along.map((x) => at(x, bottom)), at(b.x + b.w, bottom, 1), at(left, bottom, 1), at(right, bottom),
    ...beside.map((y) => at(left, y, 1)), at(left, b.y + b.h, 1, 1), ...beside.map((y) => at(right, y)), at(right, b.y + b.h, 0, 1),
    // inside, where nothing is free around it, as with a box that is the whole picture
    ...along.map((x) => at(x, b.y)), at(b.x + b.w, b.y, 1), ...beside.map((y) => at(b.x, y)), ...beside.map((y) => at(b.x + b.w, y, 1)), ...along.map((x) => at(x, b.y + b.h, 0, 1)), at(b.x + b.w, b.y + b.h, 1, 1)];
}
/**
 * The place of the number of each box in the part `area` of a picture that is shown `shown` pixels wide: the first free
 * one, else the one that covers least. Other numbers and the words of a marked element count far more than other words.
 */
export function numberPlaces({ boxes, texts = [] }, area, shown) {
  const s = shown / area.w, scaled = (r) => ({ x: (r.x - area.x) * s, y: (r.y - area.y) * s, w: r.w * s, h: r.h * s }), whole = { w: shown, h: area.h * s };
  const all = boxes.map(scaled), words = texts.map(scaled).filter((t) => t.x < whole.w && t.y < whole.h && t.x + t.w > 0 && t.y + t.h > 0);
  const marked = [...words.filter((t) => all.some((b) => inside(t, b))), ...all.filter((b) => !words.some((t) => inside(t, b)))], taken = [];
  return all.map((b, i) => {
    const w = CIRCLE.w(boxes[i].n), sum = (list, c) => list.reduce((n, r) => n + overlap(c, r), 0);
    const places = placesAt(b, w).filter((c) => c.x >= 0 && c.y >= 0 && c.x + w <= whole.w && c.y + CIRCLE.h <= whole.h).map((c) => ({ ...c, w, h: CIRCLE.h }));
    let best = null, least = Infinity;
    for (const c of places) {
      const cost = 100 * (sum(taken, c) + sum(marked, c)) + sum(words, c);
      if (cost < least) [best, least] = [c, cost];
    }
    best ??= { x: Math.min(Math.max(0, b.x), whole.w - w), y: Math.min(Math.max(0, b.y), whole.h - CIRCLE.h), w, h: CIRCLE.h, across: 0, down: 0 };
    taken.push(best);
    return { ...best, box: b };
  });
}
const pct = (part, whole) => `${Math.round((part / whole) * 100000) / 1000}%`;
/** A place as a position inside its box, whose border does not count: a share of the box and pixels. */
function positionOf({ x, y, w, h, across, down, box }) {
  const one = (at, size, share, from, length) => { const part = Math.min(1, Math.max(0, (at + share * size - from) / length)); return `calc(${pct(part, 1)} + ${Math.round((at - from - part * length + part * 2 * BORDER - BORDER) * 10) / 10}px)`; };
  return [one(x, w, across, box.x, box.w), one(y, h, down, box.y, box.h)];
}
function layers(p, side, name, area = { x: 0, y: 0, w: p.w, h: p.h }) {
  const [narrow, wide] = [SHOWN.narrow, SHOWN.wide].map((shown) => numberPlaces(p, area, shown).map(positionOf));
  return p.tiles.map((t) => `<i class="bg ${t.cls}" style="top:${pct(t.y, p.h)};height:${pct(t.h, p.h)}"></i>`).join('')
    + p.boxes.map((b, i) => `<span class="pb ${side}"${name ? ` data-box="${side}-${b.n}"` : ''} style="left:${pct(b.x, p.w)};top:${pct(b.y, p.h)};width:${pct(b.w, p.w)};height:${pct(b.h, p.h)}"><b style="--x:${wide[i][0]};--y:${wide[i][1]};--nx:${narrow[i][0]};--ny:${narrow[i][1]}">${b.n}</b></span>`).join('');
}

const TALL = 0.6; // a picture narrower than this share of its height is shown in a part that scrolls
function figure(page, p, side, alt) {
  const id = page.nextZoom();
  return `<div class="zw${p.w / p.h < TALL ? ' tall' : ''}" data-side="${side}" style="--rn:${(p.w / p.h).toFixed(5)}"><input type="checkbox" class="zc" id="${id}" aria-label="그림 크게 보기: ${esc(alt)}"><div class="zb"><label class="ov" for="${id}"><span role="img" aria-label="${esc(alt)}">${layers(p, side, true)}</span></label></div></div>`;
}

const PAD = 40, MIN = { w: 420, h: 240 };
/** The part around the boxes of both pictures, the same for both. */
function regionOf(pictures) {
  const boxes = pictures.flatMap((p) => p.boxes);
  if (!boxes.length) return null;
  const span = (at, size) => {
    const whole = Math.max(...pictures.map((p) => p[size])), from = Math.min(...boxes.map((b) => b[at])), to = Math.max(...boxes.map((b) => b[at] + b[size]));
    const length = Math.min(whole, Math.max(MIN[size], to - from + 2 * PAD)), start = Math.min(Math.max(0, (from + to - length) / 2), whole - length);
    return [start, length];
  };
  const [x, w] = span('x', 'w'), [y, h] = span('y', 'h');
  return { x, y, w, h };
}
const enlarged = (p, side, r, alt) => `<div class="crop" data-crop="${side}" style="--rn:${(r.w / r.h).toFixed(5)}" role="img" aria-label="${esc(alt)}, 바뀐 부분 확대"><div class="in" style="left:${pct(-r.x, r.w)};top:${pct(-r.y, r.h)};width:${pct(p.w, r.w)};height:${pct(p.h, r.h)}">${layers(p, side, false, r)}</div></div>`;

/**
 * Two pictures of one screen state side by side. sides: [{ title, picture, reason }, ...], the current screen first;
 * reason stands where there is no picture. `label(n)` names a number, `absent(n, side)` says why the other picture has
 * no such number. `zoom` adds the enlarged part.
 */
export function compare(page, { about, sides, label, absent, zoom = false }) {
  const names = ['cur', 'aft'], pictures = sides.map((s) => s.picture).filter(Boolean);
  const numbers = [...new Set(pictures.flatMap((p) => p.boxes.map((b) => b.n)))].sort((a, b) => a - b), region = zoom && regionOf(pictures);
  const cell = ({ title, picture, reason }, i) => {
    const side = names[i], alt = `${about}: ${title}`;
    if (!picture) return `<td data-title="${esc(title)}"><p class="note" data-reason="${side}">${esc(reason)}</p></td>`;
    const has = new Set(picture.boxes.map((b) => b.n));
    const line = (n) => (has.has(n) ? `<li><span class="nb ${side}">${n}</span>${esc(label(n))}</li>` : `<li data-nobox="${side}-${n}">번호 ${n} 없음: ${esc(absent(n, side))}</li>`);
    return `<td data-title="${esc(title)}">${figure(page, picture, side, alt)}<ul class="bl">${numbers.map(line).join('') || '<li>박스 없음</li>'}</ul>${region ? `<p class="note">바뀐 부분 확대</p>${enlarged(picture, side, region, alt)}` : ''}</td>`;
  };
  return `<table class="cmp"><thead><tr>${sides.map((s, i) => `<th scope="col">${esc(s.title)}<span class="swc ${names[i]}"></span></th>`).join('')}</tr></thead><tbody><tr>${sides.map(cell).join('')}</tr></tbody></table>`;
}

// ---------- the page ----------

/** What the colors and numbers mean. `changed` is what the right picture is called. */
export const legendOf = (changed) => `<div class="legend" role="note" aria-label="범례"><span><span class="swc cur"></span>주황 상자는 현재 화면에서 가리키는 부분</span><span><span class="swc aft"></span>초록 상자는 ${changed}에서 바뀐 부분</span><span>두 그림의 같은 번호는 같은 대상</span><span>그림을 누르면 커지고 다시 누르면 돌아옴</span></div>`;

// A part that scrolls sideways has a shadow at its right edge until the end is reached, where a white strip that moves with
// the content covers it. In a narrow window the two pictures stand under each other without the head of their table, so each
// brings its title, and a table keeps its words whole and scrolls.
const MORE = 'background:linear-gradient(to left,#fff 40%,transparent) 100% 0/40px 100% no-repeat local,linear-gradient(to left,rgba(36,41,47,.4),transparent) 100% 0/14px 100% no-repeat scroll';
const NARROW = `.scroll{${MORE}}
@media (max-width:760px){
table.cmp td::before{content:attr(data-title);display:block;font-weight:700;color:var(--head);margin-bottom:6px}
main table:not(.cmp) :is(th,td){word-break:keep-all;overflow-wrap:normal;min-width:5.5em}
main table:not(.cmp){${MORE}}
}`;

export const iconFile = (name) => new URL(`favicons/${name}.svg`, ASSETS);
/** The whole document. `icon` names a drawing of assets/favicons. */
export function frame(page, { title, body, icon = null }) {
  const file = icon && iconFile(icon);
  const favicon = file && existsSync(file) ? `<link rel="icon" href="data:image/svg+xml;base64,${readFileSync(file).toString('base64')}">` : '';
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title>${favicon}<style>
${styleText(readFileSync(new URL('report/report.css', ASSETS), 'utf8'))}
${NARROW}</style><style>
${page.imageCss()}
</style></head><body><main id="top"><h1>${esc(title)}</h1>${body}<p class="note"><a href="#top">맨 위로</a></p></main></body></html>
`;
}

// ---------- checks ----------

/** The markup of a page without its style sheets, and the style sheets. The pictures are in the latter. */
export function partsOf(html) {
  const end = html.indexOf('</head>'), head = html.slice(0, end), css = [];
  const markup = head.split('<style>').map((part, i) => { if (!i) return part; const [sheet, ...rest] = part.split('</style>'); css.push(sheet); return rest.join('</style>'); }).join('');
  return { css: css.join('\n'), markup: markup + html.slice(end) };
}
/** The addresses of the pictures in the style sheets. */
export const imagesIn = (css) => css.split('url(').slice(1).map((s) => s.slice(0, s.indexOf(')')));
const LOADS = ['src', 'srcset', 'poster', 'data', 'background', 'action', 'xlink:href'], ACTIVE = ['script', 'iframe', 'object', 'embed', 'base', 'form'];
const idsIn = (tags) => tags.flatMap((t) => t.at.filter((a) => a.name === 'id').map((a) => a.value));
const tagsOf = (markup) => scanHtml(markup).tags.filter((t) => !t.closing).map((t) => ({ name: t.name, at: attributesOf(markup.slice(t.start, t.end)) }));
export const idsOf = (html) => new Set(idsIn(tagsOf(partsOf(html).markup)));

/**
 * What is wrong with a page, whatever it shows. `siblings` maps the documents it may link to onto their ids, or onto
 * null when any part of them may be named. `folder` is the one place beside the page that pictures may come from.
 */
export function pageProblems(html, { siblings = new Map(), folder = null } = {}) {
  const out = [], { css, markup } = partsOf(html), tags = tagsOf(markup), ids = idsIn(tags), known = new Set(ids);
  const value = (t, name) => t.at.find((a) => a.name === name)?.value;
  for (const name of new Set(tags.map((t) => t.name).filter((n) => ACTIVE.includes(n)))) out.push(`쓸 수 없는 요소: ${name}`);
  const allowed = (url) => /^data:image\//.test(url) || (folder && url.startsWith(`${folder}/`) && !url.includes('..'));
  const loaded = [...imagesIn(css), ...imagesIn(tags.map((t) => value(t, 'style') ?? '').join(' ')), ...tags.flatMap((t) => t.at.filter((a) => LOADS.includes(a.name) || (t.name === 'link' && a.name === 'href')).map((a) => a.value))];
  for (const url of loaded.filter((u) => !allowed(u))) out.push(`페이지 밖의 자원: ${url.slice(0, 80)}`);
  if (css.includes('@import')) out.push('페이지 밖의 자원: @import');
  for (const id of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) out.push(`두 번 나온 id: ${id}`);
  for (const href of new Set(tags.filter((t) => t.name === 'a').map((t) => value(t, 'href') ?? ''))) {
    const [file, part] = [href.split('#')[0], href.includes('#') ? href.slice(href.indexOf('#') + 1) : null];
    const there = file ? siblings.get(file) : known;
    if (there === undefined || (there && part !== null && !there.has(part))) out.push(`끊긴 링크: ${href}`);
  }
  for (const t of tags) {
    const name = value(t, 'data-box');
    if (name === undefined) continue;
    const [left, top, width, height] = ['left', 'top', 'width', 'height'].map((k) => Number(new RegExp(`(?:^|;)${k}:(-?[\\d.]+)%`).exec(value(t, 'style') ?? '')?.[1] ?? NaN));
    if (!(left >= 0 && top >= 0 && width > 0 && height > 0 && left + width <= 100.1 && top + height <= 100.1)) out.push(`그림의 0~100% 를 벗어난 박스: ${name}`);
  }
  return out;
}

/** What is wrong with the pairs of pictures in one piece of a page. titles: how the two columns have to be called. */
export function pairProblems(piece, titles) {
  const out = [];
  for (const t of piece.split('<table class="cmp">').slice(1).map((s) => s.slice(0, s.indexOf('</table>')))) {
    const heads = [...t.matchAll(/<th scope="col">([^<]*)/g)].map((m) => m[1]);
    if (heads.length !== 2 || heads.some((h, i) => !titles[i].includes(h))) out.push(`그림 제목이 ${titles.map((x) => x[0]).join(', ')} 이 아님: ${heads.join(', ')}`);
    const numbers = (side) => new Set([...t.matchAll(new RegExp(` data-(?:box|nobox)="${side}-(\\d+)"`, 'g'))].map((m) => m[1]));
    const shown = ['cur', 'aft'].filter((side) => t.includes(`data-side="${side}"`));
    for (const [i, side] of ['cur', 'aft'].entries()) {
      if (!shown.includes(side) && !new RegExp(`data-reason="${side}">[^<\\s]`).test(t)) out.push(`한쪽 그림이 없음: ${titles[i][0]}`);
      const alts = [...t.matchAll(new RegExp(`data-side="${side}"[^]*?role="img" aria-label="([^"]*)"`, 'g'))].map((m) => m[1]);
      if (alts.some((a) => !a.endsWith(`: ${heads[i]}`))) out.push(`대체 문구에 그림 제목이 없음: ${titles[i][0]}`);
    }
    if (shown.length < 2) continue;
    const [cur, aft] = [numbers('cur'), numbers('aft')];
    for (const n of new Set([...cur, ...aft])) if (!cur.has(n) || !aft.has(n)) out.push(`짝이 없는 박스 번호: ${n}`);
  }
  return out;
}
/** A piece of a page that this kit wrote, from `open` up to the next `close` or the end. '' when it is not there. */
export function pieceOf(markup, open, close) {
  const from = markup.indexOf(open), to = markup.indexOf(close, from + open.length);
  return from < 0 ? '' : markup.slice(from, to < 0 ? undefined : to);
}

/** Prints problems the way the other commands do and returns the exit code. */
export function tellProblems(problems, stderr) {
  stderr.write(`${problems.map((p) => `실패: ${p}`).join('\n')}\n검사 실패 ${problems.length}건\n`);
  return 1;
}
