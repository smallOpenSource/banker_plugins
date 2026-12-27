// measure.mjs - 화면 그림(RGBA 화소)만 보고 재는 함수들. 페이지의 변수나 소스는 읽지 않음
// player.mjs 가 이 함수들의 글을 재는 탭에 넣어 거기서 돌림. 그래서 내장 모듈을 쓰지 않고, 서로 이름으로만 부름
// 그림은 { width, height, data } (ImageData 와 같은 꼴), 자리는 재는 그림의 화소
export const CELL = 8;       // 한 칸의 변(재는 그림의 화소)
export const NEAR = 24;      // 이만큼까지는 같은 색
export const CELL_MIN = 4;   // 한 칸이 바뀌었다고 볼 화소 수

export function colorGap(a, i, b, j) {
  return Math.max(Math.abs(a[i] - b[j]), Math.abs(a[i + 1] - b[j + 1]), Math.abs(a[i + 2] - b[j + 2]));
}
export function changedPixels(a, b, limit) {
  const out = new Uint8Array(a.width * a.height);
  for (let p = 0; p < out.length; p++) if (colorGap(a.data, p * 4, b.data, p * 4) > limit) out[p] = 1;
  return out;
}
/** 바뀐 화소가 있는 칸. { cols, rows, on: "0101…" } */
export function changedCells(a, b, limit = NEAR) {
  const cols = Math.ceil(a.width / CELL), rows = Math.ceil(a.height / CELL), n = new Uint16Array(cols * rows);
  const px = changedPixels(a, b, limit);
  for (let p = 0; p < px.length; p++) if (px[p]) n[Math.floor(Math.floor(p / a.width) / CELL) * cols + Math.floor((p % a.width) / CELL)]++;
  return { cols, rows, on: Array.from(n, (v) => (v >= CELL_MIN ? '1' : '0')).join('') };
}
export function countOn(on) { return on.split('1').length - 1; }
/** 바탕(모서리의 색)이 아닌 것이 있는 칸 수. 넓은 바탕에 작은 게임이나 단추 하나만 있을 때 바뀐 정도를 재는 분모 */
export function drawnCells(img) {
  const plain = { ...img, data: new Uint8ClampedArray(img.data.length) };
  for (let i = 0; i < plain.data.length; i++) plain.data[i] = img.data[i % 4];
  return Math.max(20, countOn(changedCells(img, plain, 8).on));
}
export function either(a, b) { return Array.from(a, (v, i) => (v === '1' || b[i] === '1' ? '1' : '0')).join(''); }
export function both(a, b) { return Array.from(a, (v, i) => (v === '1' && b[i] === '1' ? '1' : '0')).join(''); }
export function without(a, b) { return Array.from(a, (v, i) => (v === '1' && b[i] !== '1' ? '1' : '0')).join(''); }

/** 켜진 칸을 둘레로 r 칸 넓힘(r 이 음수면 좁힘) */
export function spread(on, cols, rows, r) {
  const want = r < 0 ? '0' : '1', size = Math.abs(r), out = Array.from(on);
  for (let i = 0; i < on.length; i++) {
    if (on[i] !== want) continue;
    const x = i % cols, y = Math.floor(i / cols);
    for (let v = Math.max(0, y - size); v <= Math.min(rows - 1, y + size); v++) {
      for (let u = Math.max(0, x - size); u <= Math.min(cols - 1, x + size); u++) out[v * cols + u] = want;
    }
  }
  return out.join('');
}
/** 저절로 바뀌는 자리. 지나가는 것을 띄엄띄엄 찍어 생긴 틈을 메우고 한 칸 넓힘 */
export function restless(controls, cols, rows) {
  const all = controls.reduce(either, '0'.repeat(cols * rows));
  return countOn(all) ? spread(spread(all, cols, rows, 5), cols, rows, -4) : all;
}

/** 이어진 덩어리들. mask 는 0 과 1 의 배열. [{ at: [자리…], x0, y0, x1, y1 }] */
export function islands(mask, width, height, min) {
  const seen = new Uint8Array(mask.length), out = [];
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || seen[s]) continue;
    const at = [s], box = { x0: width, y0: height, x1: 0, y1: 0 };
    seen[s] = 1;
    for (let k = 0; k < at.length; k++) {
      const x = at[k] % width, y = Math.floor(at[k] / width);
      box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x); box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y);
      for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v++) {
        for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u++) {
          const q = v * width + u;
          if (mask[q] && !seen[q]) { seen[q] = 1; at.push(q); }
        }
      }
    }
    if (at.length >= min) out.push({ at, ...box });
  }
  return out;
}
/** 가장 큰 덩어리의 칸 수와 자리(재는 그림의 화소). 없으면 null */
export function biggest(on, cols, rows) {
  const found = islands(Array.from(on, Number), cols, rows, 1).sort((a, b) => b.at.length - a.at.length)[0];
  if (!found) return null;
  return { cells: found.at.length, x: found.x0 * CELL, y: found.y0 * CELL, w: (found.x1 - found.x0 + 1) * CELL, h: (found.y1 - found.y0 + 1) * CELL };
}

/** 덩어리를 둘러싼 바뀌지 않은 화소에 가장 많은 색. 물건이 있던 자리와 간 자리를 가르는 바탕색 */
export function ringColor(img, mask, box) {
  const seen = new Map();
  for (let y = Math.max(0, box.y0 - 3); y <= Math.min(img.height - 1, box.y1 + 3); y++) {
    for (let x = Math.max(0, box.x0 - 3); x <= Math.min(img.width - 1, box.x1 + 3); x++) {
      const p = y * img.width + x, [r, g, b] = [img.data[p * 4], img.data[p * 4 + 1], img.data[p * 4 + 2]], key = (r >> 4) * 256 + (g >> 4) * 16 + (b >> 4);
      if (mask[p]) continue;
      const s = seen.get(key) || { n: 0, sum: [0, 0, 0] };
      s.n++; s.sum[0] += r; s.sum[1] += g; s.sum[2] += b;
      seen.set(key, s);
    }
  }
  const most = [...seen.values()].sort((m, o) => o.n - m.n)[0];
  return most ? most.sum.map((v) => v / most.n) : [0, 0, 0];
}
/** 덩어리마다 "있다가 없어진" 조각과 "없다가 생긴" 조각. [{ side, n, x, y, color, ring, box }] */
export function pieces(before, after) {
  const mask = changedPixels(before, after, NEAR), out = [];
  for (const isle of islands(mask, before.width, before.height, 10)) {
    const ring = ringColor(after, mask, isle);
    const side = { gone: { n: 0, x: 0, y: 0, color: [0, 0, 0] }, come: { n: 0, x: 0, y: 0, color: [0, 0, 0] } };
    for (const p of isle.at) {
      const was = colorGap(before.data, p * 4, ring, 0), is = colorGap(after.data, p * 4, ring, 0);
      if (Math.abs(was - is) < 12) continue;
      const s = was > is ? side.gone : side.come, img = was > is ? before : after;
      s.n++; s.x += p % before.width; s.y += Math.floor(p / before.width);
      for (let k = 0; k < 3; k++) s.color[k] += img.data[p * 4 + k];
    }
    for (const [name, s] of Object.entries(side)) {
      if (s.n < 8) continue;
      out.push({ side: name, n: s.n, x: s.x / s.n, y: s.y / s.n, color: s.color.map((v) => v / s.n), ring, box: { x0: isle.x0, y0: isle.y0, x1: isle.x1, y1: isle.y1 } });
    }
  }
  return out;
}
/** 상자 안에서 바탕색과 다른 것의 무게중심 */
export function weightAt(img, box, ring) {
  let w = 0, x = 0, y = 0;
  for (let v = box.y0; v <= box.y1; v++) for (let u = box.x0; u <= box.x1; u++) {
    const gap = colorGap(img.data, (v * img.width + u) * 4, ring, 0), g = gap > NEAR ? gap : 0;
    w += g; x += g * u; y += g * v;
  }
  return w ? { x: x / w, y: y / w } : null;
}
/** 조작 때만 바뀐 자리(only)에 걸친 물건이 옮겨 간 거리 { dx, dy }. 짝을 찾지 못하면 null */
export function movedBy(before, after, only) {
  const cols = Math.ceil(before.width / CELL), all = pieces(before, after);
  const inside = (p) => {
    for (let y = Math.floor(p.box.y0 / CELL); y <= Math.floor(p.box.y1 / CELL); y++) {
      for (let x = Math.floor(p.box.x0 / CELL); x <= Math.floor(p.box.x1 / CELL); x++) if (only[y * cols + x] === '1') return true;
    }
    return false;
  };
  let best = null;
  for (const g of all.filter((p) => p.side === 'gone')) for (const c of all.filter((p) => p.side === 'come')) {
    const like = Math.min(g.n, c.n) / Math.max(g.n, c.n), gap = colorGap(g.color, 0, c.color, 0);
    if (like < 0.5 || gap > 60 || !(inside(g) || inside(c))) continue;
    const score = Math.min(g.n, c.n) * like;
    if (!best || score > best.score) best = { score, g, c };
  }
  if (!best) return null;
  const { g, c } = best, box = { x0: Math.min(g.box.x0, c.box.x0), y0: Math.min(g.box.y0, c.box.y0), x1: Math.max(g.box.x1, c.box.x1), y1: Math.max(g.box.y1, c.box.y1) };
  const from = weightAt(before, box, g.ring), to = weightAt(after, box, c.ring);
  return from && to ? { dx: to.x - from.x, dy: to.y - from.y } : null;
}

/** 배경이 아닌 것이 있는 상자. 거의 비었거나 화면을 다 채우면 화면 전체 */
export function playBox(img) {
  const { width, height, data } = img, box = { x0: width, y0: height, x1: -1, y1: -1 };
  for (let p = 0; p < width * height; p++) {
    if (colorGap(data, p * 4, data, 0) <= 8) continue;
    const x = p % width, y = Math.floor(p / width);
    box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x); box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y);
  }
  const w = box.x1 - box.x0 + 1, h = box.y1 - box.y0 + 1;
  return w * h < width * height * 0.08 ? { x: 0, y: 0, w: width, h: height } : { x: box.x0, y: box.y0, w, h };
}
export function isBlank(img) {
  let n = 0;
  for (let p = 0; p < img.width * img.height; p++) if (colorGap(img.data, p * 4, img.data, 0) > 16) n++;
  return n < Math.max(8, img.width * img.height * 0.0005);
}

// ---------- 이어 찍은 그림(점수, 목숨) ----------

/** 점수 자리에 보인 값들. 지나가는 것이 가린 짧은 동안은 값으로 치지 않음. { changes: [장…], noisy, blank } */
export function readings(crops) {
  const kinds = [], ids = crops.map((c) => {
    let k = kinds.findIndex((o) => { let n = 0; for (const v of changedPixels(o, c, 60)) n += v; return n < 10; });
    if (k < 0) k = kinds.push(c) - 1;
    return k;
  });
  const parts = [];
  ids.forEach((id, i) => { const last = parts[parts.length - 1]; if (last && last.id === id) last.n++; else parts.push({ id, from: i, n: 1 }); });
  const steady = parts.filter((p) => p.n >= 3), changes = [];
  steady.forEach((p, i) => { if (i && steady[i - 1].id !== p.id) changes.push(p.from); });
  return { changes, noisy: steady.reduce((s, p) => s + p.n, 0) < crops.length * 0.5, blank: crops.every(isBlank) };
}
/** 화소마다 가운데 값. 움직이는 것이 빠진, 늘 있는 것만의 그림 */
export function usual(frames) {
  const step = Math.max(1, Math.floor(frames.length / 15)), some = frames.filter((f, i) => i % step === 0), mid = some.length >> 1;
  const { width, height } = frames[0], data = new Uint8ClampedArray(width * height * 4), v = new Uint8Array(some.length);
  for (let i = 0; i < data.length; i++) {
    if (i % 4 === 3) { data[i] = 255; continue; }
    for (let k = 0; k < some.length; k++) v[k] = some[k].data[i];
    data[i] = v.sort()[mid];
  }
  return { width, height, data };
}
/** 늘 있던 그림과 다른 덩어리. still 은 늘 있던 물건이 제자리에서 바뀐 것 */
export function strangers(frame, base) {
  const mask = changedPixels(frame, base, 40);
  return islands(mask, frame.width, frame.height, 10).map((isle) => {
    const ring = ringColor(base, mask, isle);
    let there = 0;
    for (const p of isle.at) if (colorGap(base.data, p * 4, ring, 0) > 30) there++;
    return { n: isle.at.length, x: (isle.x0 + isle.x1) / 2, y: (isle.y0 + isle.y1) / 2, r: Math.max(isle.x1 - isle.x0, isle.y1 - isle.y0) / 2, still: there > isle.at.length * 0.6 };
  });
}
export function nearest(from, list, reach) {
  const far = (b) => Math.hypot(b.x - from.x, b.y - from.y);
  return list.filter((b) => far(b) <= reach && b.n / from.n > 0.4 && b.n / from.n < 2.5).sort((a, b) => far(a) - far(b))[0] || null;
}
/** 화면 끝에 닿기 전에 사라진 것. 앞 장에서 움직이던 쪽으로 이어 봐서 아직 화면 안이어야 함 */
export function vanished(prev, now, next, size) {
  const reach = Math.max(size.width, size.height) * 0.25;
  return now.filter((b) => {
    if (b.still || nearest(b, next, reach)) return false;
    const was = nearest(b, prev.filter((p) => !p.still), reach);
    if (!was || Math.hypot(b.x - was.x, b.y - was.y) < 2) return false;
    const x = 2 * b.x - was.x, y = 2 * b.y - was.y;
    return x > b.r && y > b.r && x < size.width - b.r && y < size.height - b.r;
  });
}
/** 살펴볼 장. [{ frame, x, y, how }] 자리는 재는 그림의 화소 */
export function happenings(frames, skip) {
  const base = usual(frames), size = frames[0], out = [];
  const seen = frames.map((f) => strangers(f, base).filter((b) => !(b.x > skip.x && b.x < skip.x + skip.w && b.y > skip.y && b.y < skip.y + skip.h)));
  for (let i = 1; i < frames.length; i++) {
    for (const b of seen[i].filter((s) => s.still)) {
      if (!seen[i - 1].some((o) => o.still && Math.hypot(o.x - b.x, o.y - b.y) < b.r + o.r + 4)) out.push({ frame: i, x: b.x, y: b.y, how: '제자리에서 색이나 꼴이 바뀜' });
    }
    if (i < 2 || i + 1 >= frames.length) continue;
    for (const b of vanished(seen[i - 1], seen[i], seen[i + 1], size)) out.push({ frame: i + 1, x: b.x, y: b.y, how: '움직이던 것이 화면 안에서 사라짐' });
  }
  return out;
}
