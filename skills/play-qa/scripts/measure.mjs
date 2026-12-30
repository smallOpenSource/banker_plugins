// measure.mjs - 화면 그림(RGBA 화소)만 보고 재는 함수들. 페이지의 변수나 소스는 읽지 않음
// player.mjs 가 이 함수들의 글을 재는 탭에 넣어 거기서 돌림. 그래서 내장 모듈을 쓰지 않고, 서로 이름으로만 부름
// 그림은 { width, height, data } (ImageData 와 같은 꼴), 자리는 재는 그림의 화소
export const CELL = 8;       // 한 칸의 변(재는 그림의 화소)
export const NEAR = 24;      // 이만큼까지는 같은 색
export const FAINT = 2;      // 이만큼까지는 눈으로도 같은 색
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
/** 저절로 바뀌는 칸(quiet) 밖에서 조금이라도 달라진 화소 수. changedCells 의 문턱에 못 미치는 옅거나 작은 움직임을 찾음 */
export function faintPixels(a, b, quiet) {
  const cols = Math.ceil(a.width / CELL);
  return changedPixels(a, b, FAINT).reduce((n, v, p) => n + (v && quiet[Math.floor(Math.floor(p / a.width) / CELL) * cols + Math.floor((p % a.width) / CELL)] !== '1' ? 1 : 0), 0);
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
/** 조작 때만 바뀐 자리(only)에 걸친 물건이 옮겨 간 거리와 떠난 자리 { dx, dy, from: { x0, y0, x1, y1 } }. 짝을 찾지 못하면 null */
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
  return from && to ? { dx: to.x - from.x, dy: to.y - from.y, from: g.box } : null;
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
/** 바탕과 다른 색으로 꽉 찬 놀이판. 그런 판이 없으면 화면 전체 */
export function boardOf(img) {
  const box = playBox(img), whole = { x: 0, y: 0, w: img.width, h: img.height };
  let n = 0;
  for (let y = box.y; y < box.y + box.h; y++) for (let x = box.x; x < box.x + box.w; x++) if (colorGap(img.data, (y * img.width + x) * 4, img.data, 0) > 8) n++;
  return n > box.w * box.h * 0.9 ? box : whole;
}
export function isBlank(img) {
  let n = 0;
  for (let p = 0; p < img.width * img.height; p++) if (colorGap(img.data, p * 4, img.data, 0) > 16) n++;
  return n < Math.max(8, img.width * img.height * 0.0005);
}

// ---------- 이어 찍은 그림(점수, 목숨) ----------

/** 점수 자리에 보인 값들. 지나가는 것이 가린 짧은 동안은 값으로 치지 않음. { changes: [장…], held, noisy, blank, fresh } held 는 처음 바뀌기 전의 값이 온전히 보인 마지막 장, blank 는 반 넘는 장이 빈 것(지나가는 것이 잠깐 보여도 빈 자리), fresh 는 한 번 바뀐 뒤 앞의 값으로 돌아오지 않은 것(점수나 목숨처럼) */
export function readings(crops) {
  const kinds = [], ids = crops.map((c) => {
    let k = kinds.findIndex((o) => { let n = 0; for (const v of changedPixels(o, c, 60)) n += v; return n < 10; });
    if (k < 0) k = kinds.push(c) - 1;
    return k;
  });
  const parts = [];
  ids.forEach((id, i) => { const last = parts[parts.length - 1]; if (last && last.id === id) last.n++; else parts.push({ id, from: i, n: 1 }); });
  const steady = parts.filter((p) => p.n >= 3), turns = steady.map((p, i) => [steady[i - 1], p]).filter(([a, b]) => a && a.id !== b.id), changes = turns.map(([, b]) => b.from);
  return { changes, held: turns.length ? turns[0][0].from + turns[0][0].n - 1 : 0, noisy: steady.reduce((s, p) => s + p.n, 0) < crops.length * 0.5, blank: !changes.length && crops.filter(isBlank).length > crops.length / 2, fresh: new Set(steady.map((p) => p.id)).size === changes.length + 1 };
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
/** 덩어리(isle)에서 바탕(ring)과 가장 다른 쪽의 화소에 가장 많은 색. 가장자리의 섞인 색은 뺌 */
export function ownColor(img, isle, ring) {
  const far = (p) => colorGap(img.data, p * 4, ring, 0), most = isle.at.reduce((m, p) => Math.max(m, far(p)), 0), mixed = new Uint8Array(img.width * img.height).fill(1);
  for (const p of isle.at) if (far(p) >= most * 0.7) mixed[p] = 0;
  return ringColor(img, mixed, isle);
}
/** 늘 있던 그림과 다른 덩어리. still 은 늘 있던 물건이 제자리에서 바뀐 것, bare 는 바탕색만 남은 것, under 는 거기 늘 있던 색 */
export function strangers(frame, base) {
  const mask = changedPixels(frame, base, 40);
  return islands(mask, frame.width, frame.height, 10).map((isle) => {
    const ring = ringColor(base, mask, isle);
    let there = 0;
    for (const p of isle.at) if (colorGap(base.data, p * 4, ring, 0) > 30) there++;
    const color = ownColor(frame, isle, ring), mid = Math.round((isle.y0 + isle.y1) / 2) * frame.width + Math.round((isle.x0 + isle.x1) / 2);
    return { n: isle.at.length, x: (isle.x0 + isle.x1) / 2, y: (isle.y0 + isle.y1) / 2, r: Math.max(isle.x1 - isle.x0, isle.y1 - isle.y0) / 2, color, bare: colorGap(color, 0, ring, 0) <= NEAR, under: [0, 1, 2].map((k) => base.data[mid * 4 + k]), still: there > isle.at.length * 0.6 };
  });
}
export function nearest(from, list, reach) {
  const far = (b) => Math.hypot(b.x - from.x, b.y - from.y);
  return list.filter((b) => far(b) <= reach && b.n / from.n > 0.4 && b.n / from.n < 2.5).sort((a, b) => far(a) - far(b))[0] || null;
}
/** 놀이판(board)의 끝에 닿기 전에 사라진 것. 앞 장에서 움직이던 쪽으로 이어 봐서 아직 판 안이어야 함 */
export function vanished(prev, now, next, board, reach) {
  return now.filter((b) => {
    if (b.still || nearest(b, next, reach)) return false;
    const was = nearest(b, prev.filter((p) => !p.still), reach);
    if (!was || Math.hypot(b.x - was.x, b.y - was.y) < 2) return false;
    const x = 2 * b.x - was.x, y = 2 * b.y - was.y;
    return x > board.x + b.r && y > board.y + b.r && x < board.x + board.w - b.r && y < board.y + board.h - b.r;
  });
}
/** o 가 앞 장의 b 가 step 만큼 더 간 것인지. 장 사이가 고르지 않아 넉넉히 봄 */
export function follows(b, step, o, now) {
  const dx = o.x - b.x, dy = o.y - b.y, len = Math.hypot(step.x, step.y), far = Math.hypot(dx, dy);
  if (o.still || !alike(b, o) || now.some((a) => a !== b && !a.still && alike(a, o) && Math.hypot(o.x - a.x, o.y - a.y) < far)) return false;
  return far <= Math.max(len * 1.5 + b.r, b.r * 2.5) || (dx * step.x + dy * step.y > 0 && far <= len * 3 + b.r && Math.abs(dx * step.y - dy * step.x) / len <= b.r);
}
/** b 가 step 의 한 걸음 반을 가는 동안 o 에 닿을 만큼 가까운지 */
export function reaches(b, step, o) {
  const x = step.x * 1.5, y = step.y * 1.5, t = Math.max(0, Math.min(1, ((o.x - b.x) * x + (o.y - b.y) * y) / (x * x + y * y)));
  return Math.hypot(b.x + x * t - o.x, b.y + y * t - o.y) <= b.r + o.r + 2;
}
/** o 가 앞 장의 b 가 가던 줄 위에서 자리만 옮긴 것인지. 색은 같고(부르는 쪽이 고름) 크기도 거의 같으며 reach 안에 있음. 화면이 띄엄띄엄 찍히면 조작하던 것이 follows 보다 멀리 감. was(앞 장의 같은 색 덩어리)에 o 와 더 가까운 다른 것이 있으면 그것이 온 것 */
export function strode(b, step, o, was, reach) {
  const same = (a) => a.n / o.n > 0.75 && a.n / o.n < 1.33, dx = o.x - b.x, dy = o.y - b.y, far = Math.hypot(dx, dy);
  if (!same(b) || far > reach || Math.abs(dx * step.y - dy * step.x) / Math.hypot(step.x, step.y) > b.r) return false;
  return !was.some((a) => a !== b && same(a) && Math.hypot(a.x - o.x, a.y - o.y) < far);
}
/** b 가 o 를 이미 지나 멀어지는 중인지. 받침을 놓치고 아래로 나가는 것 */
export function passed(b, step, o) { return ((o.x - b.x) * step.x + (o.y - b.y) * step.y) / Math.hypot(step.x, step.y) < -b.r; }
export function overlap(a, b) { return Math.hypot(a.x - b.x, a.y - b.y) < a.r + b.r; }
/** 색이나 크기가 거의 같은 것. 반쯤 겹쳐 보이는 다른 것과 가름 */
export function kin(a, b) { return colorGap(a.color, 0, b.color, 0) <= 60 || (a.n / b.n > 0.75 && a.n / b.n < 1.33); }
export function alike(a, b) { return a.n / b.n > 0.4 && a.n / b.n < 2.5; }
/** 늘 있던 것이 자리를 비우거나 번쩍인 자리. 놀이판(box)의 끝에 걸쳐 잘린, 방금까지 움직이던 것은 뺌 */
export function homesOf(seen, box) {
  const homes = [], edge = (s) => s.x - s.r < box.x + 3 || s.y - s.r < box.y + 3 || s.x + s.r > box.x + box.w - 3 || s.y + s.r > box.y + box.h - 3;
  seen.forEach((list, i) => {
    for (const s of list.filter((b) => b.still && !homes.some((h) => overlap(h, b)))) {
      if (!(edge(s) && i && seen[i - 1].some((p) => !p.still && s.n < p.n * 2.5 && Math.hypot(p.x - s.x, p.y - s.y) < s.r * 8))) homes.push(s);
    }
  });
  return homes;
}
/** 그 색으로 이어진 덩어리들. 같은 색을 여러 번 물어 그림에 적어 둠 */
export function blobsOf(img, color) {
  const kept = (img.blobs ||= {}), key = color.map(Math.round).join();
  if (kept[key]) return kept[key];
  const mask = new Uint8Array(img.width * img.height);
  for (let p = 0; p < mask.length; p++) if (colorGap(img.data, p * 4, color, 0) <= 40) mask[p] = 1;
  return kept[key] = islands(mask, img.width, img.height, 4).map(({ at, x0, y0, x1, y1 }) => ({ n: at.length, x: (x0 + x1) / 2, y: (y0 + y1) / 2, r: Math.max(x1 - x0, y1 - y0) / 2, color, x0, y0, x1, y1 }));
}
/** b 를 색으로 다시 찾음. 받침이 비운 자리를 지나는 별은 늘 있던 그림과 견주면 빈자리와 한 덩어리로 붙고, 제자리에 반쯤 걸친 받침은 조각으로 보임. { whole, later } whole 은 now 에 보인 온 덩어리, later 는 next 의 같은 색 덩어리(now 에도 그 자리에 그대로 있던 다른 것은 뺌) */
export function sameColor(b, now, next) {
  const was = blobsOf(now, b.color), whole = was.find((w) => b.x >= w.x0 - 1 && b.x <= w.x1 + 1 && b.y >= w.y0 - 1 && b.y <= w.y1 + 1) || b;
  return { whole, later: blobsOf(next, b.color).filter((o) => !was.some((w) => w !== whole && Math.hypot(w.x - o.x, w.y - o.y) < 1 && Math.abs(w.n - o.n) < 4)) };
}
/** 온 덩어리(whole)가 다음 장(next)에서 사라진 것이 아님: 색만 바뀌었거나(before 는 앞 장의 색), 늘 있던 자리의 임자(owner)가 멀리 옮겨 갔거나, 놀이판(board)의 끝에 잘려 나가는 중. later 는 다음 장의 같은 색 덩어리 */
export function remains(whole, go, later, { next, others, before, owner, board }) {
  const size = (o) => o.n / whole.n > 0.75 && o.n / whole.n < 1.33;
  const cut = (o) => o.n < whole.n && (o.x0 <= board.x + 1 || o.y0 <= board.y + 1 || o.x1 >= board.x + board.w - 2 || o.y1 >= board.y + board.h - 2);
  const recolored = others.filter((v) => !v.bare).concat(blobsOf(next, before)).some((v) => size(v) && follows(whole, go, { ...v, still: false }, []));
  return recolored || (owner && later.some(size)) || later.some((v) => cut(v) && reaches(whole, go, v) && !passed(whole, go, v));
}
/** 덩어리들(seen[i])에서 보이지 않게 된 b 가 정말 사라진 장. { frame, b, step } b 는 마지막으로 보인 것. 아직 보이거나 자리만 옮겼거나(strode) remains 이면 null */
export function goneAt(b, step, i, before, { seen, frames, board, homes }) {
  const owner = homes.some((h) => colorGap(h.under, 0, b.color, 0) <= 40), reach = Math.max(board.w, board.h) * 0.25;
  for (let at = b, go = step, k = i + 1; k < Math.min(seen.length, i + 5); k++) {
    const { whole, later } = sameColor(at, frames[k - 1], frames[k]), o = later.find((v) => follows(whole, go, v, seen[k - 1].filter((a) => !overlap(a, whole) && colorGap(a.color, 0, b.color, 0) <= 60)));
    if (!o) return later.some((v) => strode(whole, go, v, blobsOf(frames[k - 1], b.color), reach)) || remains(whole, go, later, { next: frames[k], others: seen[k], before, owner, board }) ? null : { frame: k, b: at, step: go };
    if (seen[k].some((v) => !v.still && alike(v, o) && kin(v, o) && overlap(v, o))) return null; // 다음 장부터 다시 따로 보임
    go = { x: o.x - whole.x, y: o.y - whole.y };
    at = o;
  }
  return null;
}
/** 움직이던 것이, 다른 움직이는 것이나 도중에 자리를 뜨는 것(조작하는 것)에 닿는 자리에서 사라진 장. seen 은 장마다의 strangers */
export function touches(seen, box, frames, board) {
  const homes = homesOf(seen, box), film = { seen, frames, board, homes }, out = [];
  for (let i = 1; i + 1 < seen.length; i++) {
    const next = seen[i + 1], movers = seen[i].filter((s) => !s.still);
    for (const m of movers) {
      const past = seen[i - 1].filter((p) => !p.still), was = nearest(m, past.filter((p) => colorGap(p.color, 0, m.color, 0) <= 60), m.r * 12) || nearest(m, past, m.r * 12), first = was && { x: m.x - was.x, y: m.y - was.y };
      if (!first || Math.hypot(first.x, first.y) < 2 || next.some((o) => kin(m, o) && follows(m, first, o, seen[i]))) continue;
      const gone = goneAt(m, first, i, was.color, film), met = gone && metBy(gone, m, film);
      if (met) out.push({ frame: gone.frame, x: gone.b.x, y: gone.b.y, to: [gone.b.x + gone.step.x, gone.b.y + gone.step.y], touch: true, lit: seen[gone.frame].some((o) => o.still && !o.bare && overlap(o, met)), how: '움직이던 것이 다른 것에 닿는 자리에서 사라짐' });
    }
  }
  return out;
}
/** 사라진 것(gone)이 닿은 것. 제자리로 돌아온 것이면 없음 */
export function metBy({ frame, b, step }, first, { seen, frames, homes }) {
  const now = seen[frame - 1], next = seen[frame], movers = now.filter((s) => !s.still);
  const gap = (s) => s.still && s.bare, empty = now.filter(gap).concat((seen[frame - 2] || []).filter((s) => gap(s) && movers.some((v) => overlap(v, s)))); // 임자가 자리를 비운 곳
  if (empty.some((s) => alike(b, s) && colorGap(s.under, 0, b.color, 0) <= 60 && reaches(b, step, s))) return null;
  // 사라진 것과 붙어 한 덩어리로 보인 받침은 색으로 떼어 냄. 이미 지나친 받침을 닿은 것으로 보지 않게
  const apart = (list, k) => list.filter((o) => o !== first && !o.still).map((o) => (overlap(o, b) && nearest(o, blobsOf(frames[k], o.color), o.r)) || o).filter((o) => !(alike(o, b) && Math.hypot(o.x - b.x, o.y - b.y) < 1));
  return apart(now, frame - 1).concat(apart(next, frame), homes.filter((h) => !empty.some((s) => overlap(s, h)))).find((o) => reaches(b, step, o) && !passed(b, step, o));
}
/** 살펴볼 장. [{ frame, x, y, how }] 자리는 재는 그림의 화소. 닿은 듯한 장에는 touch 와 이어 갔을 자리 to, 닿은 것도 함께 바뀌었으면 lit */
export function happenings(frames, skip) {
  const base = usual(frames), board = boardOf(base), reach = Math.max(base.width, base.height) * 0.25;
  const seen = frames.map((f) => strangers(f, base).filter((b) => !(b.x > skip.x && b.x < skip.x + skip.w && b.y > skip.y && b.y < skip.y + skip.h)));
  const out = touches(seen, playBox(base), frames, board), known = (f, b) => out.some((e) => e.touch && e.frame === f && e.x === b.x && e.y === b.y);
  for (let i = 1; i < frames.length; i++) {
    for (const b of seen[i].filter((s) => s.still)) {
      if (!seen[i - 1].some((o) => o.still && Math.hypot(o.x - b.x, o.y - b.y) < b.r + o.r + 4)) out.push({ frame: i, x: b.x, y: b.y, how: '제자리에서 색이나 꼴이 바뀜' });
    }
    if (i < 2 || i + 1 >= frames.length) continue;
    for (const b of vanished(seen[i - 1], seen[i], seen[i + 1], board, reach).filter((v) => !known(i + 1, v) && !sameColor(v, frames[i], frames[i + 1]).later.some((o) => alike(v, o) && Math.hypot(o.x - v.x, o.y - v.y) <= reach))) out.push({ frame: i + 1, x: b.x, y: b.y, how: '움직이던 것이 화면 안에서 사라짐' });
  }
  return out.sort((a, b) => a.frame - b.frame);
}
/** 닿거나 사라진 장(events)의 앞과 뒤에서, 지나가는 것을 뺀 늘 있는 것이 달라진 자리들 { x, y, w, h }. 닿은 자리와 큰 것은 뺌. 점수 자리를 잘못 짚었을 때 진짜 자리를 찾는 데 씀 */
export function placesOf(frames, events) {
  const { width, height } = frames[0], out = [], near = (a, b, by) => a.x - by < b.x + b.w && b.x < a.x + a.w + by && a.y - by < b.y + b.h && b.y < a.y + a.h + by;
  for (const f of [...new Set(events.map((e) => e.frame))].slice(0, 8)) {
    const was = frames.slice(Math.max(0, f - 6), f - 1), is = frames.slice(f + 2, f + 7);
    if (was.length < 3 || is.length < 3) continue;
    const spots = events.filter((e) => e.frame === f).flatMap((e) => [[e.x, e.y], ...(e.to ? [e.to] : [])]).map(([x, y]) => ({ x, y, w: 0, h: 0 }));
    for (const isle of islands(changedPixels(usual(was), usual(is), 40), width, height, 4)) {
      let box = { x: isle.x0, y: isle.y0, w: isle.x1 - isle.x0 + 1, h: isle.y1 - isle.y0 + 1 };
      if (box.w > width * 0.35 || box.h > height * 0.2 || spots.some((s) => near(s, box, 12))) continue;
      for (let i; (i = out.findIndex((o) => near(o, box, 4))) >= 0;) {
        const [o] = out.splice(i, 1), x = Math.min(o.x, box.x), y = Math.min(o.y, box.y);
        box = { x, y, w: Math.max(o.x + o.w, box.x + box.w) - x, h: Math.max(o.y + o.h, box.y + box.h) - y };
      }
      out.push(box);
    }
  }
  return out;
}
/** 상자 안에서 바탕(가장자리에 가장 많은 색)과 다른 것. { n, color, x0, y0, on } */
export function inkOf(img) {
  const { width, height, data } = img, inner = Uint8Array.from({ length: width * height }, (v, p) => { const x = p % width, y = Math.floor(p / width); return x > 2 && y > 2 && x < width - 3 && y < height - 3 ? 1 : 0; });
  const ring = ringColor(img, inner, { x0: 0, y0: 0, x1: width - 1, y1: height - 1 }), ink = { n: 0, color: [0, 0, 0], x0: width, y0: height, on: inner.map((v, p) => (colorGap(data, p * 4, ring, 0) > 40 ? 1 : 0)) };
  ink.on.forEach((v, p) => {
    if (!v) return;
    ink.n++; ink.x0 = Math.min(ink.x0, p % width); ink.y0 = Math.min(ink.y0, Math.floor(p / width));
    for (let k = 0; k < 3; k++) ink.color[k] += data[p * 4 + k];
  });
  ink.color = ink.color.map((v) => v / Math.max(1, ink.n));
  return ink;
}
/** 상자 안의 것이 꼴은 그대로 자리만 옮겼는지. 숫자는 바뀌면 꼴이 달라짐 */
export function slid(a, b, width) {
  const dx = b.x0 - a.x0, dy = b.y0 - a.y0;
  if (Math.abs(dx) + Math.abs(dy) < 2 || Math.min(a.n, b.n) < Math.max(a.n, b.n) * 0.85) return false;
  let lost = 0;
  a.on.forEach((v, p) => { const x = p % width + dx; if (v && !(x >= 0 && x < width && b.on[p + dy * width + dx])) lost++; });
  return lost < a.n * 0.15;
}
/** 자리(b)가 바뀐 장(at) 앞뒤에 그 둘레에서 움직인 것이 있는지 */
export function busyNear(frames, b, at) {
  const { width, height } = frames[0], far = Math.max(width, height) * 0.08;
  for (let i = Math.max(1, at - 2); i <= Math.min(frames.length - 1, at + 1); i++) {
    const px = changedPixels(frames[i - 1], frames[i], 40);
    let n = 0;
    for (let y = Math.max(0, Math.floor(b.y - far)); y < Math.min(height, b.y + b.h + far); y++) for (let x = Math.max(0, Math.floor(b.x - far)); x < Math.min(width, b.x + b.w + far); x++) {
      if (px[y * width + x] && !(x >= b.x - 2 && x < b.x + b.w + 2 && y >= b.y - 2 && y < b.y + b.h + 2)) n++;
    }
    if (n >= 8) return true;
  }
  return false;
}
/** 바뀐 것이 숫자가 아니라 물건인지: 옮겨 갔거나, 빈 자리에 생겼거나(다시 나온 동전), 움직이는 것 곁에서 사라지거나 다른 색의 것으로 바뀜. 곁이 조용한데 사라진 것은 하트 같은 목숨일 수 있어 물건으로 보지 않음 */
export function isThing(was, is, busy) {
  const a = inkOf(was), b = inkOf(is);
  return slid(a, b, was.width) || a.n < b.n * 0.2 || (busy && (Math.min(a.n, b.n) < Math.max(a.n, b.n) * 0.2 || colorGap(a.color, 0, b.color, 0) > 60));
}
/** 바뀐 장(changes)의 반 넘게가 닿은 장 바로 뒤인지 */
export function followsTouch(changes, events) {
  return changes.length > 0 && changes.filter((c) => events.some((e) => c >= e.frame - 2 && c <= e.frame + 3)).length * 2 > changes.length;
}
