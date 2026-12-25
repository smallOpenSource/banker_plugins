// png.mjs: decodes non-interlaced PNG files (8-bit RGB / RGBA / gray as Chrome writes them, and palette images of 1, 2, 4
// or 8 bits as graphviz writes them) and compares two images. Node built-ins only (zlib).
import { inflateSync } from 'node:zlib';

const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function readChunks(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  const png = { w: 0, h: 0, depth: 0, type: 0, inter: 0, plte: null, trns: Buffer.alloc(0), idat: [] };
  for (let off = 8; off < buf.length;) {
    const len = buf.readUInt32BE(off), kind = buf.toString('latin1', off + 4, off + 8), body = buf.subarray(off + 8, off + 8 + len);
    if (kind === 'IHDR') Object.assign(png, { w: body.readUInt32BE(0), h: body.readUInt32BE(4), depth: body[8], type: body[9], inter: body[12] });
    else if (kind === 'PLTE') png.plte = body;
    else if (kind === 'tRNS') png.trns = body;
    else if (kind === 'IDAT') png.idat.push(body);
    else if (kind === 'IEND') break;
    off += 12 + len;
  }
  return png;
}

const paeth = (a, b, c) => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };

// The scan lines with their filters undone. bpp: the bytes of one pixel (1 for a pixel smaller than a byte).
function unfilter(raw, stride, h, bpp) {
  const px = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[dst + x - bpp] : 0, b = y ? px[dst - stride + x] : 0;
      let v = raw[src + x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) v += paeth(a, b, x >= bpp && y ? px[dst - stride + x - bpp] : 0);
      px[dst + x] = v & 255;
    }
  }
  return px;
}

// Palette pixels: indexes packed from the high bit down, each line starting on a byte; tRNS holds the first colors' alpha.
function paletteToRgba({ w, h, depth, plte, trns }, px, stride) {
  if (!plte) throw new Error('unsupported PNG (color type 3 with no palette)');
  const colors = plte.length / 3, mask = (1 << depth) - 1, data = new Uint8Array(w * h * 4);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      const bit = x * depth, k = (px[y * stride + (bit >> 3)] >> (8 - depth - (bit & 7))) & mask;
      if (k >= colors) throw new Error(`broken PNG (palette index ${k} of ${colors})`);
      data[i] = plte[k * 3]; data[i + 1] = plte[k * 3 + 1]; data[i + 2] = plte[k * 3 + 2];
      data[i + 3] = k < trns.length ? trns[k] : 255;
    }
  }
  return data;
}

function samplesToRgba(px, n, ch) {
  const data = new Uint8Array(n * 4);
  for (let i = 0, j = 0; i < n; i++, j += ch) {
    const g = ch <= 2;
    data[i * 4] = px[j]; data[i * 4 + 1] = g ? px[j] : px[j + 1]; data[i * 4 + 2] = g ? px[j] : px[j + 2];
    data[i * 4 + 3] = ch === 4 ? px[j + 3] : ch === 2 ? px[j + 1] : 255;
  }
  return data;
}

/** { width, height, data: RGBA Uint8Array } */
export function decodePng(buf) {
  const png = readChunks(buf), { w, h, depth, type, inter } = png, ch = CHANNELS[type], indexed = type === 3;
  if (!ch || inter || !(indexed ? [1, 2, 4, 8] : [8]).includes(depth)) throw new Error(`unsupported PNG (depth ${depth}, color type ${type}, interlace ${inter})`);
  const stride = Math.ceil((w * ch * depth) / 8);
  const px = unfilter(inflateSync(Buffer.concat(png.idat)), stride, h, ch);
  return { width: w, height: h, data: indexed ? paletteToRgba(png, px, stride) : samplesToRgba(px, w * h, ch) };
}

/** Pixel difference: { max (largest channel difference), count (pixels whose difference exceeds tol), share }. */
export function diffPng(a, b, tol = 16) {
  const A = decodePng(a), B = decodePng(b);
  if (A.width !== B.width || A.height !== B.height) return { max: 255, count: A.width * A.height, share: 1, size: false };
  let max = 0, count = 0;
  for (let i = 0; i < A.data.length; i += 4) {
    const d = Math.max(Math.abs(A.data[i] - B.data[i]), Math.abs(A.data[i + 1] - B.data[i + 1]), Math.abs(A.data[i + 2] - B.data[i + 2]));
    if (d > max) max = d;
    if (d > tol) count++;
  }
  return { max, count, share: count / (A.width * A.height), size: true };
}
