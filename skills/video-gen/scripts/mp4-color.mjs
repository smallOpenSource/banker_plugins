// mp4-color.mjs: makes the frames of an MP4 so that every player shows the colors that were drawn. The bundled encoder's own
// RGB conversion is BT.601 and it writes no color tag, while players read 720 lines or more as BT.709 (measured: Chromium,
// AVFoundation, Media Foundation, PowerPoint; PowerPoint does so whatever the tag says). So yuvFrame makes BT.709
// limited-range YCbCr for enc.addFrameYuv, and tagColor names it in an MP4 colr box (ISO/IEC 14496-12, nclx).
// Every size these skills make has 720 lines or more.
// tagSync adds what else the encoder leaves out: the stss box, the list of frames a player can start from. Without it every
// frame counts as one, and a jump into the video lands on a wrong frame (measured: ffmpeg -ss to frame 113 gave frame 120).
// The canonical copy is video-gen's; scripts/sync-adapter.js copies it.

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

/** The MP4 with a box put in at an offset, and the boxes around it (their starts, moov first) made larger. */
function insertBox(mp4, starts, at, box) {
  // The encoder writes moov last. In front of the pictures it would move them, and stco would point at the wrong bytes.
  if (mp4.indexOf("mdat", 0, "latin1") > starts[0]) throw new Error("MP4 의 moov 상자가 그림보다 앞에 있음");
  const out = Buffer.concat([mp4.subarray(0, at), box, mp4.subarray(at)]);
  for (const s of starts) out.writeUInt32BE(out.readUInt32BE(s) + box.length, s);
  return out;
}

/** The MP4 (a Buffer of the bundled encoder) with its color written in. */
export function tagColor(mp4) {
  const starts = boxStarts(mp4);
  const box = Buffer.alloc(19);
  box.writeUInt32BE(box.length, 0);
  box.write("colrnclx", 4, "latin1");
  [PRIMARIES, TRANSFER, MATRIX].forEach((v, i) => box.writeUInt16BE(v, 12 + 2 * i));
  const avc1 = starts[starts.length - 1];
  return insertBox(mp4, starts, avc1 + mp4.readUInt32BE(avc1), box);
}

/** The boxes between two offsets, by type: where the content of each starts and ends. */
function boxesIn(mp4, from, to) {
  const found = {};
  for (let at = from; at + 8 <= to; ) {
    const end = at + mp4.readUInt32BE(at);
    if (end < at + 8 || end > to) throw new Error(`MP4 의 상자 크기가 맞지 않음(${at} 바이트 자리)`);
    found[mp4.toString("latin1", at + 4, at + 8)] = { body: at + 8, end };
    at = end;
  }
  return found;
}

/** The rows of a box's table, each read by row(offset). The number of rows is the 4 bytes in front of the first one. */
function tableOf(mp4, boxes, type, { head = 8, width, row }) {
  const box = boxes[type];
  if (!box) throw new Error(`MP4 에 ${type} 상자가 없음`);
  const first = box.body + head;
  const count = first <= box.end ? mp4.readUInt32BE(first - 4) : Infinity;
  if (first + count * width > box.end) throw new Error(`MP4 의 ${type} 표가 상자보다 김`);
  return Array.from({ length: count }, (_, i) => row(first + i * width));
}

/** Where the bytes of each frame start and end: stsz has the sizes, stco or co64 the chunks, stsc the frames per chunk. */
function framesOf(mp4, stbl) {
  const u32 = (at) => mp4.readUInt32BE(at);
  // a size in front of the table is the size of every frame, and there is no table
  const same = stbl.stsz && stbl.stsz.body + 12 <= stbl.stsz.end ? u32(stbl.stsz.body + 4) : 0;
  const sizes = tableOf(mp4, stbl, "stsz", { head: 12, width: same ? 0 : 4, row: same ? () => same : u32 });
  const chunks = stbl.co64
    ? tableOf(mp4, stbl, "co64", { width: 8, row: (at) => Number(mp4.readBigUInt64BE(at)) })
    : tableOf(mp4, stbl, "stco", { width: 4, row: u32 });
  const runs = tableOf(mp4, stbl, "stsc", { width: 12, row: (at) => ({ chunk: u32(at), frames: u32(at + 4) }) });
  const frames = [];
  let run = 0;
  chunks.forEach((start, i) => {
    while (run + 1 < runs.length && runs[run + 1].chunk <= i + 1) run++;
    const last = Math.min(sizes.length, frames.length + (runs[run]?.frames ?? 0));
    for (let at = start; frames.length < last; at = frames[frames.length - 1].end) frames.push({ start: at, end: at + sizes[frames.length] });
  });
  if (frames.length !== sizes.length) throw new Error(`MP4 의 stsc 와 stsz 의 프레임 수가 다름(${frames.length}, ${sizes.length})`);
  return frames;
}

/** Whether a frame is an IDR picture (NAL type 5), which decodes without the frames before it. */
function isIdr(mp4, { start, end }, lengthSize) {
  let at = start;
  while (at + lengthSize < end && end <= mp4.length) {
    const nal = at + lengthSize;
    if ((mp4[nal] & 31) === 5) return true;
    at = nal + mp4.readUIntBE(at, lengthSize);
  }
  if (at !== end) throw new Error(`MP4 의 프레임 자료를 읽을 수 없음(${start} 바이트 자리)`);
  return false;
}

/** The MP4 (a Buffer of the bundled encoder) with the list of its IDR frames, stss. One that needs no list comes back as it is. */
export function tagSync(mp4) {
  const starts = boxStarts(mp4);
  const around = starts.slice(0, PATH.indexOf("stbl") + 1);
  const at = around[around.length - 1];
  const end = at + mp4.readUInt32BE(at);
  const stbl = boxesIn(mp4, at + 8, end);
  if (stbl.stss) return mp4;
  const avc1 = starts[starts.length - 1];
  const { avcC } = boxesIn(mp4, avc1 + 86, avc1 + mp4.readUInt32BE(avc1)); // after the 78 bytes of fields of the entry
  if (!avcC) throw new Error("MP4 에 avcC 상자가 없음");
  const lengthSize = (mp4[avcC.body + 4] & 3) + 1;
  const frames = framesOf(mp4, stbl);
  const numbers = frames.flatMap((f, i) => (isIdr(mp4, f, lengthSize) ? [i + 1] : []));
  if (numbers.length === frames.length) return mp4; // no stss says just that
  if (numbers[0] !== 1) throw new Error("MP4 의 첫 프레임이 IDR 이 아님");
  const box = Buffer.alloc(16 + 4 * numbers.length);
  box.writeUInt32BE(box.length, 0);
  box.write("stss", 4, "latin1");
  [numbers.length, ...numbers].forEach((v, i) => box.writeUInt32BE(v, 12 + 4 * i));
  return insertBox(mp4, around, end, box);
}
