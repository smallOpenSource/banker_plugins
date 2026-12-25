// png.mjs 의 단위 시험: 색표 PNG(색 종류 3)의 비트 깊이 1, 2, 4, 8 과 tRNS, 다섯 가지 필터, 지금까지 읽던 8비트 색.
// 실행: node --test skills/presentation-graphic-gen/scripts/png.test.mjs
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { decodePng, diffPng } from './png.mjs';

function crc32(buf) {
  let c = ~0;
  for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); }
  return ~c >>> 0;
}
function chunk(kind, body) {
  const out = Buffer.alloc(12 + body.length);
  out.writeUInt32BE(body.length, 0);
  out.write(kind, 4, 'latin1');
  Buffer.from(body).copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
}
const paeth = (a, b, c) => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };
// 줄마다 필터를 0, 1, 2, 3, 4 차례로 바꿔 쓴다. rows 는 압축 전의 바이트 줄, bpp 는 필터가 보는 한 점의 바이트 수
function png({ w, h, depth, type, rows, bpp, extra = [], interlace = 0 }) {
  const raw = rows.map((row, y) => {
    const f = y % 5, up = y ? rows[y - 1] : Buffer.alloc(row.length);
    const line = row.map((v, x) => {
      const a = x >= bpp ? row[x - bpp] : 0, b = up[x], c = x >= bpp ? up[x - bpp] : 0;
      return (v - [0, a, b, (a + b) >> 1, paeth(a, b, c)][f]) & 255;
    });
    return Buffer.concat([Buffer.from([f]), Buffer.from(line)]);
  });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([depth, type, 0, 0, interlace], 8);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), ...extra, chunk('IDAT', deflateSync(Buffer.concat(raw))), chunk('IEND', [])]);
}
// 색 번호를 depth 비트씩 앞(높은 비트)부터 채운다. 줄 끝의 남는 비트는 1 로 채워, 읽는 쪽이 그것을 점으로 세면 틀리게 한다
function pack(idx, w, h, depth) {
  return Array.from({ length: h }, (_, y) => {
    const row = Buffer.alloc(Math.ceil((w * depth) / 8), 0);
    const total = row.length * 8;
    for (let bit = 0; bit < total; bit += depth) {
      const x = bit / depth, v = x < w ? idx[y * w + x] : (1 << depth) - 1;
      row[bit >> 3] |= v << (8 - depth - (bit & 7));
    }
    return row;
  });
}
const palette = (n) => Array.from({ length: n }, (_, i) => [(i * 37 + 5) & 255, (i * 91 + 20) & 255, (i * 151 + 60) & 255]);

for (const depth of [1, 2, 4, 8]) {
  for (const alphas of [null, [0, 128]]) {
    test(`색표 PNG ${depth}비트${alphas ? ', tRNS 가 앞의 두 색만 비침' : ''}`, () => {
      const n = 2 ** depth, w = 13, h = 11, pal = palette(n);
      const idx = Array.from({ length: w * h }, (_, i) => (i * 7 + (i >> 3)) % n);
      const extra = [chunk('PLTE', pal.flat()), ...(alphas ? [chunk('tRNS', alphas)] : [])];
      const got = decodePng(png({ w, h, depth, type: 3, rows: pack(idx, w, h, depth), bpp: 1, extra }));
      assert.deepEqual([got.width, got.height], [w, h]);
      assert.deepEqual([...got.data], idx.flatMap((k) => [...pal[k], alphas && k < alphas.length ? alphas[k] : 255]));
    });
  }
}

test('8비트 회색, RGB, 회색+투명, RGBA 는 전과 같이 읽고, 같은 그림의 색표 PNG 와 차이가 없다', () => {
  const w = 5, h = 6, pal = palette(16), idx = Array.from({ length: w * h }, (_, i) => (i * 3) % 16);
  const rows = (px) => Array.from({ length: h }, (_, y) => Buffer.from(px.slice(y * w, y * w + w).flat()));
  const cases = [[0, 1, (k) => [k * 9], (k) => [k * 9, k * 9, k * 9, 255]], [2, 3, (k) => pal[k], (k) => [...pal[k], 255]],
    [4, 2, (k) => [k * 9, k * 5], (k) => [k * 9, k * 9, k * 9, k * 5]], [6, 4, (k) => [...pal[k], k * 5], (k) => [...pal[k], k * 5]]];
  for (const [type, bpp, bytes, rgba] of cases) {
    assert.deepEqual([...decodePng(png({ w, h, depth: 8, type, rows: rows(idx.map(bytes)), bpp })).data], idx.flatMap(rgba), `색 종류 ${type}`);
  }
  const rgb = png({ w, h, depth: 8, type: 2, rows: rows(idx.map((k) => pal[k])), bpp: 3 });
  const indexed = png({ w, h, depth: 4, type: 3, rows: pack(idx, w, h, 4), bpp: 1, extra: [chunk('PLTE', pal.flat())] });
  assert.deepEqual(diffPng(rgb, indexed), { max: 0, count: 0, share: 0, size: true });
});

test('읽지 못하는 PNG 는 까닭을 말하고 멈춘다', () => {
  const w = 3, h = 1, rows = pack([0, 1, 1], w, h, 1), pal = chunk('PLTE', palette(2).flat());
  assert.throws(() => decodePng(Buffer.from('not a png, at all')), /not a PNG/);
  assert.throws(() => decodePng(png({ w, h, depth: 1, type: 3, rows, bpp: 1 })), /no palette/);
  assert.throws(() => decodePng(png({ w, h, depth: 1, type: 3, rows, bpp: 1, extra: [chunk('PLTE', [1, 2, 3])] })), /palette index 1 of 1/);
  assert.throws(() => decodePng(png({ w, h, depth: 1, type: 3, rows, bpp: 1, extra: [pal], interlace: 1 })), /unsupported PNG \(depth 1, color type 3, interlace 1\)/);
  assert.throws(() => decodePng(png({ w, h, depth: 1, type: 0, rows, bpp: 1 })), /unsupported PNG \(depth 1, color type 0/);
});
