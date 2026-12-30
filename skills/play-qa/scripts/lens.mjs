// lens.mjs - 재는 탭 안에서 도는 함수들. 찍은 그림을 풀어 measure.mjs 로 재고, 볼 그림을 붙여 만듦
// player.mjs 가 measure.mjs 와 이 파일의 함수 글을 함께 넣음. 화면 글꼴이 없는 PC 가 있어 그림 안의 글은 영문과 숫자만 씀
/* global document, fetch, createImageBitmap, OffscreenCanvas, window, FileReader */
/* global changedCells, countOn, drawnCells, either, without, movedBy, playBox, isBlank, faintPixels, readings, happenings, placesOf, followsTouch, busyNear, isThing */

export const SIDE = 640;       // 조작 하나를 잴 때 그림의 긴 변
export const WATCH_SIDE = 420; // 이어 찍은 그림을 잴 때의 긴 변
export const OPEN_SIDE = 2000; // 볼 그림의 긴 변. 넘으면 그림을 여는 도구가 줄이고 크기 알림을 사용자의 글처럼 끼움

export async function put(key, base64) {
  const blob = await (await fetch('data:image/png;base64,' + base64)).blob();
  (window.shots = window.shots || new Map()).set(key, await createImageBitmap(blob));
}
export function drop(prefix) {
  for (const [k, v] of window.shots || []) if (k.startsWith(prefix)) { v.close(); window.shots.delete(k); }
}
export function pixels(key, side, part) {
  const img = window.shots.get(key), box = part || { x: 0, y: 0, w: img.width, h: img.height };
  const scale = side ? Math.min(1, side / Math.max(box.w, box.h)) : 1, w = Math.max(1, Math.round(box.w * scale)), h = Math.max(1, Math.round(box.h * scale));
  const g = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
  g.drawImage(img, box.x, box.y, box.w, box.h, 0, 0, w, h);
  return g.getImageData(0, 0, w, h);
}
export function sizeUp(box, scale) {
  return { x: Math.round(box.x / scale), y: Math.round(box.y / scale), w: Math.round(box.w / scale), h: Math.round(box.h / scale) };
}
export function scaleOf(key, side) {
  const img = window.shots.get(key);
  return Math.min(1, side / Math.max(img.width, img.height));
}

/** 두 그림이 다른 칸 수를 그려진 칸 수(drawn)로 나눈 것 */
export function unlike(a, b, drawn) {
  const now = pixels(b, SIDE);
  return countOn(changedCells(pixels(a, SIDE), now).on) / (drawn || drawnCells(now));
}
export function firstLook(key) {
  const img = pixels(key, SIDE);
  return { blank: isBlank(img), drawn: drawnCells(img), play: sizeUp(playBox(img), scaleOf(key, SIDE)) };
}
/** 조작 한 번(또는 그대로 둔 한 번)의 그림들. quiet 는 저절로 바뀌는 칸. faint 는 바뀐 칸이 없을 때 문턱에 못 미치게 달라진 화소 수 */
export function lookAtRun(keys, endAt, quiet) {
  const frames = keys.map((k) => pixels(k, SIDE)), first = changedCells(frames[0], frames[0]);
  let active = first.on, most = 0, peak = Math.min(1, frames.length - 1); // 옮겨 간 줄은 첫 장뿐일 수 있음
  frames.slice(1).forEach((f, i) => {
    const on = changedCells(frames[0], f).on, n = countOn(quiet ? without(on, quiet) : on);
    if (n > most) { most = n; peak = i + 1; }
    active = either(active, on);
  });
  const last = changedCells(frames[0], frames[frames.length - 1]).on, scale = scaleOf(keys[0], SIDE);
  const only = quiet ? without(active, quiet) : active, whole = countOn(only) > only.length * 0.5;
  const moved = quiet && !whole && countOn(only) ? movedBy(frames[0], frames[endAt], only) : null;
  const faint = quiet && !countOn(only) ? Math.max(0, ...frames.slice(1).map((f) => faintPixels(frames[0], f, quiet))) : 0, on = (v) => Math.round(v / scale);
  return { cols: first.cols, rows: first.rows, scale, active, last, peak, faint, moved: moved && { dx: on(moved.dx), dy: on(moved.dy), from: { x0: on(moved.from.x0), y0: on(moved.from.y0), x1: on(moved.from.x1 + 1), y1: on(moved.from.y1 + 1) } } };
}
/** 닿은 때에 바뀌어 남은, 점수 자리가 아닌 곳. 주운 물건과 움직이는 것이 있던 자리는 뺌. 많아야 둘. [{ x, y, w, h, held, frame }] 자리는 화면 화소, held 는 바뀌기 전의 장, frame 은 처음 바뀐 장 */
export function otherPlaces(keys, frames, events, scale) {
  const met = events.some((e) => e.touch) ? events.filter((e) => e.touch) : events;
  return placesOf(frames, met).slice(0, 12).map((b) => {
    const x = Math.max(0, b.x / scale - 6), y = Math.max(0, b.y / scale - 6), box = { x: Math.round(x), y: Math.round(y), w: Math.round(b.w / scale + 12), h: Math.round(b.h / scale + 12) }, shots = keys.map((k) => pixels(k, 0, box)), r = readings(shots), at = r.changes[0];
    return { ...box, held: r.held, frame: at, n: r.changes.length, ok: r.fresh && !r.noisy && followsTouch(r.changes, met) && !isThing(shots[r.held], shots[at], busyNear(frames, b, at)) };
  }).filter((b) => b.ok).sort((a, b) => b.n - a.n).slice(0, 2).map(({ x, y, w, h, held, frame }) => ({ x, y, w, h, held, frame }));
}
/** at 이 없으면 숫자는 재지 않음(이기고 지는 조건만 보는 줄) */
export function lookAtWatch(keys, at) {
  const scale = scaleOf(keys[0], WATCH_SIDE), box = at ? { x: at[0] - 6, y: at[1] - 6, w: at[2] + 12, h: at[3] + 12 } : { x: 0, y: 0, w: 0, h: 0 };
  const score = !at ? { changes: [], noisy: false, blank: false } : readings(keys.map((k) => pixels(k, 0, box)));
  const frames = keys.map((k) => pixels(k, WATCH_SIDE)), found = happenings(frames, { x: box.x * scale, y: box.y * scale, w: box.w * scale, h: box.h * scale });
  if (at && !score.changes.length) score.other = otherPlaces(keys, frames, found, scale);
  return { score, events: found.map((e) => ({ ...e, x: Math.round(e.x / scale), y: Math.round(e.y / scale), ...(e.to ? { to: e.to.map((v) => Math.round(v / scale)) } : {}) })) };
}

// ---------- 볼 그림 ----------

export async function asJpeg(canvas) {
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.86 });
  return new Promise((done) => { const r = new FileReader(); r.onload = () => done(r.result.split(',')[1]); r.readAsDataURL(blob); });
}
/** 그림 하나를 칸에 맞춰 그림. marks 는 { box, cross } 의 배열(화면 화소) */
export function drawShot(g, cell, x, y, w, h) {
  const img = window.shots.get(cell.key), c = cell.crop || { x: 0, y: 0, w: img.width, h: img.height };
  const s = Math.min(w / c.w, h / c.h), dw = c.w * s, dh = c.h * s, ox = x + (w - dw) / 2;
  g.save(); g.beginPath(); g.rect(ox, y, dw, dh); g.clip();
  g.imageSmoothingEnabled = s < 3;
  g.drawImage(img, c.x, c.y, c.w, c.h, ox, y, dw, dh);
  for (const m of cell.marks || []) {
    g.strokeStyle = m.color || '#ff2d95'; g.lineWidth = 2;
    if (m.box) g.strokeRect(ox + (m.box.x - c.x) * s, y + (m.box.y - c.y) * s, m.box.w * s, m.box.h * s);
    if (m.cross) {
      const px = ox + (m.cross[0] - c.x) * s, py = y + (m.cross[1] - c.y) * s;
      g.beginPath(); g.arc(px, py, 9, 0, 7); g.moveTo(px - 15, py); g.lineTo(px + 15, py); g.moveTo(px, py - 15); g.lineTo(px, py + 15); g.stroke();
    }
  }
  g.restore();
  g.strokeStyle = cell.hot ? '#ff7a00' : '#9aa0aa'; g.lineWidth = cell.hot ? 5 : 1; g.strokeRect(ox, y, dw, dh);
}
/** 칸을 늘어놓은 그림의 크기. scale 은 긴 변이 OPEN_SIDE 를 넘을 때 줄이는 비율 */
export function sheetSize({ across, w, h, strip = 0, cells }) {
  const gap = 12, head = 46, text = 24, full = text + strip + h + gap;
  const width = Math.max(560, across * (w + gap) + gap), height = head + Math.ceil(cells.length / across) * full + gap;
  return { gap, head, text, full, width, height, scale: Math.min(1, OPEN_SIDE / Math.max(width, height)) };
}
/** 칸을 늘어놓은 그림 한 장. spec: { title, code, across, w, h, strip, cells: [{ label, key, crop, marks, hot, part }] } */
export function drawSheet(spec) {
  const strip = spec.strip || 0, { gap, head, text, full, width, height, scale } = sheetSize(spec);
  const canvas = new OffscreenCanvas(Math.floor(width * scale), Math.floor(height * scale)), g = canvas.getContext('2d');
  g.scale(scale, scale); g.fillStyle = '#fff'; g.fillRect(0, 0, width, height);
  g.textBaseline = 'middle'; g.fillStyle = '#111'; g.font = 'bold 20px sans-serif'; g.fillText(spec.title, gap, head / 2);
  g.textAlign = 'right'; g.fillStyle = '#c00000'; g.font = 'bold 28px monospace'; g.fillText('CODE ' + spec.code, width - gap, head / 2); g.textAlign = 'left';
  spec.cells.forEach((cell, i) => {
    const x = gap + (i % spec.across) * (spec.w + gap), y = head + Math.floor(i / spec.across) * full;
    g.fillStyle = cell.hot ? '#c04a00' : '#111'; g.font = 'bold 15px sans-serif'; g.fillText(cell.label, x, y + text / 2, spec.w);
    if (strip && cell.part !== null) drawShot(g, { key: cell.key, crop: cell.part }, x, y + text, spec.w, strip - 4);
    drawShot(g, cell, x, y + text + strip, spec.w, spec.h);
  });
  return asJpeg(canvas);
}
/** 자리를 읽을 수 있게 100 화소마다 눈금을 넣은 화면. 눈금 글은 아래와 오른쪽에 둠: 왼쪽 위에 여백이 있으면 그림의 화소로 읽은 자리가 그만큼 밀림 */
export function drawRuler(key) {
  const img = window.shots.get(key), edge = 44, canvas = new OffscreenCanvas(img.width + edge, img.height + edge), g = canvas.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height); g.drawImage(img, 0, 0);
  g.font = 'bold 14px sans-serif'; g.textBaseline = 'middle'; g.textAlign = 'center';
  const line = (v, down) => {
    g.strokeStyle = 'rgba(255,45,149,.45)'; g.lineWidth = 1; g.beginPath();
    if (down) { g.moveTo(v + 0.5, 0); g.lineTo(v + 0.5, img.height + 8); } else { g.moveTo(0, v + 0.5); g.lineTo(img.width + 8, v + 0.5); }
    g.stroke(); g.fillStyle = '#111';
    if (down) g.fillText('x' + v, Math.max(14, v), img.height + edge / 2); else g.fillText('y' + v, img.width + edge / 2, Math.max(8, v));
  };
  for (let x = 0; x < img.width; x += 100) line(x, true);
  for (let y = 0; y < img.height; y += 100) line(y, false);
  return asJpeg(canvas);
}
