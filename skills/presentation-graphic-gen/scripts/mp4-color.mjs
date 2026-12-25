// mp4-color.mjs: makes the frames of an MP4 so that every player shows the colors that were drawn. The bundled encoder's own
// RGB conversion is BT.601 and it writes no color tag, while players read 720 lines or more as BT.709 (measured: Chromium,
// AVFoundation, Media Foundation, PowerPoint; PowerPoint does so whatever the tag says). So yuvFrame makes BT.709
// limited-range YCbCr for enc.addFrameYuv, and tagColor names it in an MP4 colr box (ISO/IEC 14496-12, nclx).
// Every size these skills make has 720 lines or more. The canonical copy is video-gen's; scripts/sync-adapter.js copies it.

/** An RGBA frame as BT.709 limited-range I420: all Y, then Cb and Cr with one value for 2 x 2 pixels. Sizes must be even. */
export function yuvFrame(rgba, width, height) {
  const out = new Uint8Array((width * height * 3) / 2);
  for (let i = 0, o = 0; i < width * height; i++, o += 4) {
    out[i] = 16.5 + 0.182586 * rgba[o] + 0.614231 * rgba[o + 1] + 0.062007 * rgba[o + 2];
  }
  const row = width * 4;
  let cb = width * height;
  let cr = cb + cb / 4;
  for (let y = 0; y < height; y += 2) {
    for (let o = y * row; o < (y + 1) * row; o += 8) {
      const r = rgba[o] + rgba[o + 4] + rgba[o + row] + rgba[o + row + 4];
      const g = rgba[o + 1] + rgba[o + 5] + rgba[o + row + 1] + rgba[o + row + 5];
      const b = rgba[o + 2] + rgba[o + 6] + rgba[o + row + 2] + rgba[o + row + 6];
      out[cb++] = 128.5 - 0.025161 * r - 0.084643 * g + 0.109804 * b;
      out[cr++] = 128.5 + 0.109804 * r - 0.099733 * g - 0.010071 * b;
    }
  }
  return out;
}

// BT.709 primaries (sRGB has the same), sRGB transfer, BT.709 matrix; full_range_flag 0
const [PRIMARIES, TRANSFER, MATRIX] = [1, 13, 1];
const PATH = ["moov", "trak", "mdia", "minf", "stbl", "stsd", "avc1"];

/** Where each box from moov down to avc1 starts. Throws when one is missing. */
function boxStarts(mp4) {
  const starts = [];
  let from = 0;
  let end = mp4.length;
  for (const type of PATH) {
    let at = from;
    while (at + 8 <= end && mp4.toString("latin1", at + 4, at + 8) !== type) at += Math.max(8, mp4.readUInt32BE(at));
    if (at + 8 > end) throw new Error(`MP4 에 ${type} 상자가 없음`);
    starts.push(at);
    end = at + mp4.readUInt32BE(at);
    from = at + (type === "stsd" ? 16 : 8);
  }
  return starts;
}

/** The MP4 (a Buffer of the bundled encoder) with its color written in. */
export function tagColor(mp4) {
  const starts = boxStarts(mp4);
  // The encoder writes moov last. In front of the pictures it would move them, and stco would point at the wrong bytes.
  if (mp4.indexOf("mdat", 0, "latin1") > starts[0]) throw new Error("MP4 의 moov 상자가 그림보다 앞에 있음");
  const box = Buffer.alloc(19);
  box.writeUInt32BE(box.length, 0);
  box.write("colrnclx", 4, "latin1");
  [PRIMARIES, TRANSFER, MATRIX].forEach((v, i) => box.writeUInt16BE(v, 12 + 2 * i));
  const avc1 = starts[starts.length - 1];
  const at = avc1 + mp4.readUInt32BE(avc1);
  const out = Buffer.concat([mp4.subarray(0, at), box, mp4.subarray(at)]);
  for (const s of starts) out.writeUInt32BE(out.readUInt32BE(s) + box.length, s);
  return out;
}
