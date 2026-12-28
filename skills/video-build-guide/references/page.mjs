/*
 * 작업 페이지 index.html 을 만듦. 서버 없이 파일로 열어도 글 복사와 내려받기가 됨.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { checkKit, printReport } from './check.mjs';
import { CODE, HERE, LAYOUT_LIMIT, layoutFile, loadKit, printReply, replyEnds, slotsOf, writeWhole, wrong } from './common.mjs';
import { pageLines } from './proof.mjs';
import { loadSpecs, rowFor, rowsFor, useOf } from './spec.mjs';
import { latest } from './store.mjs';

const PARTS = path.join(HERE, 'page');
const TYPES = { svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
const DATA = /<script type="application\/json" id="data">([^<]*)<\/script>/;

/** out/ 에서 가장 나중에 합친 완성본. 옆에 같은 이름의 .json 이 있는 것만 봄. */
export function mergedFile(dir) {
  const out = path.join(dir, 'out');
  if (!fs.existsSync(out)) return null;
  return fs.readdirSync(out).filter((f) => f.endsWith('.mp4') && fs.existsSync(path.join(out, f.replace(/\.mp4$/, '.json'))))
    .map((f) => ({ path: path.join(out, f), url: `out/${encodeURIComponent(f)}`, name: f, at: fs.statSync(path.join(out, f)).mtimeMs }))
    .sort((a, b) => a.at - b.at).at(-1) ?? null;
}

/** 페이지가 보일 것: 칸마다 가장 나중 판. 완성본 칸은 올린 것과 합친 것 가운데 나중 것. */
export function shownFiles(dir, slots) {
  const all = latest(path.join(dir, 'upload'), slots);
  const merged = mergedFile(dir);
  if (merged && !(all.final?.at > merged.at)) all.final = merged;
  return Object.fromEntries(Object.entries(all).map(([id, { n, count, url, name, w, h }]) => [id, { n, count, url, name, w, h }]));
}

/** SVG 의 크기. 없으면 완성본 크기를 적어 넣음. 크기가 없는 SVG 는 PNG 로 바꿀 수 없음. */
function sizedSvg(text, size) {
  const root = /<svg\b[^>]*>/.exec(text)?.[0] ?? '';
  const read = (name) => Number(new RegExp(`\\s${name}\\s*=\\s*["']([\\d.]+)(?:px)?["']`).exec(root)?.[1]);
  const [w, h] = [read('width'), read('height')];
  if (w && h) return { text, w: Math.round(w), h: Math.round(h) };
  const bare = root.replace(/\s(width|height)\s*=\s*(["'])[^"']*\2/g, '');
  return { text: text.replace(root, bare.replace('<svg', `<svg width="${size[0]}" height="${size[1]}"`)), w: size[0], h: size[1] };
}

function layoutOf(dir, id, size) {
  const file = layoutFile(dir, id);
  if (!file) return null;
  const ext = path.extname(file).slice(1);
  if (fs.statSync(file).size > LAYOUT_LIMIT) return null;
  const svg = ext === 'svg' ? sizedSvg(fs.readFileSync(file, 'utf8'), size) : null;
  const data = (svg ? Buffer.from(svg.text) : fs.readFileSync(file)).toString('base64');
  return { url: `data:${TYPES[ext]};base64,${data}`, ext, ...(svg && { w: svg.w, h: svg.h }) };
}

const picturesOf = (item) => item.pictures ?? item.needs ?? [];
const shownPicture = (p) => ({ id: p.id, from: p.from ?? null, role: p.role ?? null, label: p.label ?? null });

const APART = { voice: '목소리 합성 앱에 글을 넣거나, 직접 읽어 녹음한 파일을 올림', music: '음악을 만드는 앱에 글을 넣고 받은 파일을 올림' };
/** 서비스 화면에서 고를 값, 넣는 방법, 덧붙일 말. 규격에 행이 없으면 모델 이름만, 규격을 정하지 않은 종류면 방법만. */
function serviceOf(kit, specs, { kind, item }) {
  const use = useOf(kit, kind);
  if (!use) return APART[kind] ? { name: '', model: null, how: APART[kind], note: null } : null;
  const spec = specs[use.spec];
  const found = rowsFor(spec, kind, item.model ?? use.model, picturesOf(item).map((p) => p.role ?? 'prop'));
  const row = rowFor(found, item.seconds);
  return { name: spec.name, model: found.model, how: row?.how ?? null, note: row?.note ?? null };
}

const BLANK = { name: null, prompt: '', say: null, voice: null, text: [], meaning: [], look: [], seconds: null, keep: null };
const ratioFor = (kit, { kind, item }) => (['image', 'video'].includes(kind) ? item.ratio ?? kit.ratio : null);
const shownFix = (fix) => ({ of: fix.of, why: fix.why, prompt: fix.prompt ?? '', pictures: picturesOf(fix).map(shownPicture) });

function shownItem(kit, specs, slot) {
  const { item, kind, id } = slot;
  const own = Object.fromEntries(Object.entries(BLANK).map(([k, v]) => [k, item[k] ?? v]));
  return { id, kind, ...own, ratio: ratioFor(kit, slot), service: serviceOf(kit, specs, slot), pictures: picturesOf(item).map(shownPicture), fix: item.fix ? shownFix(item.fix) : null };
}

export function viewOf(dir, kit) {
  const specs = loadSpecs(dir, kit);
  const slots = slotsOf(kit);
  const items = slots.filter((s) => s.kind !== 'final').map((s) => shownItem(kit, specs, s));
  const drawn = items.flatMap((x) => [...x.pictures, ...(x.fix?.pictures ?? [])]).filter((p) => p.from === 'layout').map((p) => p.id);
  const layouts = Object.fromEntries([...new Set(drawn)].map((id) => [id, layoutOf(dir, id, kit.size)]).filter(([, v]) => v));
  return { title: kit.title, ratio: kit.ratio, size: kit.size, length: kit.length, items, layouts, files: shownFiles(dir, slots) };
}

const hash = (text) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;
/** 페이지에 든 스크립트와 모양만 돌게 함. 자료에 든 스크립트는 어디에 있든 돌지 않음. */
const policyOf = (js, css) => ["default-src 'none'", `script-src ${hash(js)}`, `style-src ${hash(css)}`, "img-src 'self' data: blob: file:", "media-src 'self' blob: file:", "connect-src 'self'", "base-uri 'none'", "form-action 'none'"].join('; ');

function pageOf(view) {
  // git 이 CRLF 로 바꿔 받은 사본도 있음. 브라우저는 LF 로 바꾼 뒤 해시를 셈하므로 먼저 맞춤
  const read = (name) => fs.readFileSync(path.join(PARTS, name), 'utf8').replace(/\r\n?/g, '\n');
  const [js, css, icon] = [read('page.js'), read('page.css'), read('icon.svg')];
  const parts = { POLICY: policyOf(js, css), ICON: `data:image/svg+xml;base64,${Buffer.from(icon).toString('base64')}`, CSS: css, JS: js, DATA: JSON.stringify(view).replace(/</g, '\\u003c') };
  return read('page.html').replace(/\/\*(POLICY|ICON|CSS|JS|DATA)\*\//g, (_, name) => parts[name]);
}

/** 만들어 둔 페이지가 받는 칸. 서버가 kit.json 이 아니라 사용자가 보는 페이지와 맞추려고 씀. */
export function pageSlots(html) {
  const found = DATA.exec(html);
  return found ? [...JSON.parse(found[1]).items.map(({ id, kind }) => ({ id, kind })), { id: 'final', kind: 'final' }] : [];
}

export function runPage(dir, force) {
  const kit = loadKit(dir);
  const rep = checkKit(dir, kit);
  printReport(rep);
  const found = { errors: rep.errors, notes: rep.notes };
  if (rep.errors.length && (!force || rep.broken)) return { code: CODE.fix, reason: `어긋남 ${rep.errors.length}건이라 페이지를 만들지 않음`, next: `kit.json 을 고치고 다시 돌림. ${rep.broken ? '페이지가 열리지 않는 어긋남이 있어 --force 로도 넘기지 못함' : '서비스 화면의 값이 규격과 다르면 spec/ 을 고치거나 --force 를 줌'}`, ...found };
  const file = path.join(dir, 'index.html');
  if (fs.existsSync(file) && !pageSlots(fs.readFileSync(file, 'utf8')).length) throw wrong(`이 도구가 만들지 않은 index.html 은 덮지 않음: ${file}`, '영상 폴더를 따로 만들어 --dir 로 줌');
  writeWhole(file, pageOf(viewOf(dir, kit)));
  const lines = pageLines(file, rep.used);
  printReply(lines);
  return { code: CODE.ok, reason: rep.errors.length ? `어긋남 ${rep.errors.length}건을 둔 채 페이지를 만듦` : '작업 페이지를 만듦', file, ...found, next: `serve 로 띄움. 띄우지 않았어도 [보낼 글] 과 [보낼 글 끝] 사이를 글자 그대로 마지막 답으로 보냄(사용자는 이 출력을 보지 못함). serve 가 낸 주소, 서비스에 넣을 글, 더할 말은 그 아래에 씀. ${replyEnds(lines)}` };
}
