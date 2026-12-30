// 순서도. 넓은 화면은 자리마다 한 줄(가로), 좁은 화면은 위에서 아래로. 칸은 단계로 가는 링크
import { esc } from './common.mjs';
import { bare } from './prose.mjs';
import { expand, REF, refAt, spans } from './values.mjs';

const W = 1180, X0 = 128, NW = 122, NH = 50, GAP = 26, LH = 112, LINE = '#4B5A72', INK = '#14213A', RED = '#A3261B';
export const MAX_NODES = 7, ROOM = 118, SHAPES = ['do', 'if', 'start', 'end'];

// 글 폭 어림(14.5px). 화면의 values.js 와 같은 셈. 칸 폭은 122
export function widthOf(t) {
  let n = 0;
  for (const c of t) n += c.charCodeAt(0) > 255 ? 13.4 : c === ' ' ? 3.4 : /[mwMW@%]/.test(c) ? 13 : 8.4;
  return n;
}

function find(doc, place, to) {
  const [name, item] = Array.isArray(to) ? to : [to];
  if (typeof name !== 'string') return 'to 는 "단계" 나 ["단계", 번호]';
  const step = place.steps.find((s) => bare(s.name) === bare(name));
  if (!step) return `"${place.name}" 에 없는 단계: ${name}`;
  if (item === undefined) return { id: step.id, name };
  const there = Number.isInteger(item) && step.nodes.some((n) => n.listId && item >= n.start && item < n.start + n.items.length);
  return there ? { id: `${step.id}-${item}`, name } : `"${name}" 에 ${item} 번 항목이 없음`;
}

function nodeFault(doc, n) {
  if (!SHAPES.includes(n.kind ?? 'do')) return `모르는 kind: ${n.kind}. ${SHAPES.join(', ')} 만`;
  if (n.text.length > 2) return '한 칸의 글은 두 줄까지';
  const long = n.text.find((t) => widthOf(expand(doc, t)) > ROOM);
  if (long) return `칸에 안 들어가는 글: "${expand(doc, long)}"`;
  return noFault(doc, n);
}

// 갈림 칸의 "아니오" 쪽 글
function noFault(doc, n) {
  if (n.no !== undefined && n.kind !== 'if') return 'no 는 kind 가 if 인 칸에만';
  if (n.kind === 'if' && !n.no) return 'if 칸에 no(아니오일 때 할 일)가 없음';
  return n.no && widthOf(expand(doc, n.no)) > 106 ? `no 가 김: ${n.no}. 한글 7글자나 영문 12글자쯤까지` : '';
}

function resolveRow(doc, row, at) {
  const fail = (t) => doc.report('error', at, t), place = doc.places.find((p) => p.name === row.place);
  if (!place) { fail(`guide.md 에 없는 자리: ${row.place}`); return null; }
  if (row.nodes.length > MAX_NODES) fail(`한 자리에 ${MAX_NODES}칸까지. 지금 ${row.nodes.length}칸`);
  const names = labelLines(doc, place.name);
  if (names.length > 2 || names.some((t) => labelWidth(doc, t) > 112)) fail(`순서도에 안 들어가는 자리 이름: ${place.name}. 한 낱말 7글자쯤, 두 낱말까지`);
  const cells = row.nodes.map((n, i) => {
    const why = nodeFault(doc, n), to = n.to === undefined ? 'to(갈 단계)가 없음' : find(doc, place, n.to);
    for (const t of [why, typeof to === 'string' ? to : '']) if (t) fail(`${i + 1}번째 칸: ${t}`);
    return { ...n, kind: n.kind ?? 'do', to };
  });
  return { place, nodes: cells };
}

// 칸마다 갈 곳을 찾아 둠. 어긋남은 problems 로
export function resolveFlow(doc) {
  if (!doc.flow) return null;
  const rows = doc.flow.rows.map((r, i) => resolveRow(doc, r, `flow.rows[${i}]`));
  return doc.problems.some((p) => p.level === 'error') ? null : { ...doc.flow, rows };
}

const labelWidth = (doc, t) => widthOf(expand(doc, bare(t))) * 1.12;
const labelLines = (doc, name) => (labelWidth(doc, name) <= 112 ? [name] : name.split(' '));

const label = (doc, t) => esc(bare(t)).replace(REF, (c) => {
  const r = refAt(doc, c);
  return `<tspan data-k="${r.key}" data-f="${r.f}">${esc(expand(doc, c))}</tspan>`;
});

function shape(k, x, y, w, h, c) {
  const line = `stroke="${c}" stroke-width="1.6"`;
  if (k === 'if') return `<polygon class="sh d" points="${x + w / 2},${y - 7} ${x + w + 4},${y + h / 2} ${x + w / 2},${y + h + 7} ${x - 4},${y + h / 2}" fill="#fff" ${line}/>`;
  const full = k === 'start' || k === 'end';
  return `<rect class="sh ${full ? 'e' : 'b'}" x="${x}" y="${y}" width="${w}" height="${h}" rx="${full ? h / 2 : 4}" fill="${full ? c : '#fff'}" ${line}/>`;
}

function cell(doc, n, x, y, w, h, c) {
  const ink = n.kind === 'start' || n.kind === 'end' ? '#fff' : INK;
  const text = n.text.map((t, i) => `<text x="${x + w / 2}" y="${y + h / 2 + 5 + (i - (n.text.length - 1) / 2) * 17}" text-anchor="middle" font-size="14.5" font-weight="${i ? 450 : 600}" fill="${ink}">${label(doc, t)}</text>`).join('');
  const say = `${n.text.map((t) => expand(doc, t)).join(' ')}: ${expand(doc, bare(n.to.name))} 자리로 이동`;
  return `<a class="nd" href="#${n.to.id}" aria-label="${esc(say)}">${shape(n.kind, x, y, w, h, c)}${text}</a>`;
}

const arrow = (d, id) => `<path d="${d}" fill="none" stroke="${LINE}" stroke-width="1.6" marker-end="url(#${id})"/>`;
// data-w: 입력란의 값이 바뀔 때 글이 들어갈 폭(values.js)
const no = (doc, x, y, t, mid) => `<text x="${x}" y="${y}" data-w="${mid ? 158 : 106}"${mid ? ' text-anchor="middle"' : ''} font-size="13" fill="${RED}">${label(doc, t)}</text>`;
const band = (y, w, h, c) => `<rect x="0" y="${y}" width="${w}" height="${h}" rx="6" fill="${c}" fill-opacity=".055"/>`;
const edge = (n) => (n.kind === 'if' ? 4 : 0);

// 끝난 흐름과 따로 시작하는 흐름은 잇지 않음
const apart = (a, b) => a.kind === 'end' && b.kind === 'start';

function wideRow(doc, { place, nodes }, r, prev) {
  const c = place.color, top = r * LH, y = top + 22, mid = y + NH / 2, names = labelLines(doc, place.name);
  let o = band(top + 2, W, LH - 6, c);
  names.forEach((t, i) => { o += `<text x="16" y="${mid + 6 + (i - (names.length - 1) / 2) * 20}" data-w="100" font-size="16" font-weight="700" fill="${c}">${label(doc, t)}</text>`; });
  nodes.forEach((n, i) => {
    const x = X0 + i * (NW + GAP);
    o += cell(doc, n, x, y, NW, NH, c);
    if (i && !apart(nodes[i - 1], n)) o += arrow(`M${x - GAP + edge(nodes[i - 1])},${mid} H${x - 3 - edge(n)}`, 'ah');
    if (n.no) o += no(doc, x + NW / 2, y + NH + 24, `아니오: ${n.no}`, true);
  });
  if (prev && !apart(prev.n, nodes[0])) o += arrow(`M${prev.x + NW + edge(prev.n)},${prev.y + NH / 2} h12 V${top} H${X0 + NW / 2} V${y - 3 - (nodes[0].kind === 'if' ? 7 : 0)}`, 'ah');
  return [o, { x: X0 + (nodes.length - 1) * (NW + GAP), y, n: nodes.at(-1) }];
}

function wide(doc, flow) {
  let o = '', prev = null;
  flow.rows.forEach((row, r) => { const [s, p] = wideRow(doc, row, r, prev); o += s; prev = p; });
  return svg('wide', W, flow.rows.length * LH, expand(doc, flow.label ?? '순서도'), 'ah', o);
}

function tallRow(doc, { place, nodes }, y, last) {
  const w = 150, h = 46, x = 70, step = h + 28, c = place.color, size = 34 + nodes.length * step;
  let o = `${band(y, 340, size, c)}<text x="12" y="${y + 22}" data-w="300" font-size="15" font-weight="700" fill="${c}">${label(doc, place.name)}</text>`, from = last;
  nodes.forEach((n, i) => {
    const at = y + 34 + i * step, out = n.kind === 'if' ? 7 : 0;
    if (from && !apart(from.n, n)) o += arrow(`M${x + w / 2},${from.y} V${at - 3 - out}`, 'ah2');
    o += cell(doc, n, x, at, w, h, c);
    if (n.no) o += no(doc, x + w + 12, at + h / 2 - 3, '아니오:') + no(doc, x + w + 12, at + h / 2 + 14, n.no);
    from = { y: at + h + out, n };
  });
  return [o, y + size + 8, from];
}

function tall(doc, flow) {
  let o = '', y = 6, last = null;
  for (const row of flow.rows) { let s; [s, y, last] = tallRow(doc, row, y, last); o += s; }
  return svg('tall', 340, y, expand(doc, flow.label ?? '순서도'), 'ah2', o);
}

function svg(cls, w, h, name, id, body) {
  const head = `<defs><marker id="${id}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="${LINE}"/></marker></defs>`;
  return `<svg class="${cls}" viewBox="0 0 ${w} ${h}" role="group" aria-label="${esc(name)}">${head}${body}</svg>`;
}

export function flowHtml(doc, flow) {
  const note = [flow.note, '칸을 누르면 그 자리로 이동'].filter(Boolean).join('. ');
  return `<section class="flow" id="flow" aria-label="순서도">${wide(doc, flow)}${tall(doc, flow)}<p class="key">${spans(doc, esc(note))}</p></section>`;
}
