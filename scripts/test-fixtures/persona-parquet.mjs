// 시험용 parquet 파일을 쓰는 함수. setup-persona-feedback 의 시험이 함께 씀. 여기에 넣는 행은 모두 시험용으로 만든 것임.
// scripts/ 는 package.json 의 files 에 없어 배포에 들지 않는다.
import zlib from 'node:zlib';

const varint = (n) => {
  const out = [];
  let v = BigInt(n);
  do {
    const b = Number(v & 127n);
    v >>= 7n;
    out.push(v ? b | 128 : b);
  } while (v);
  return Buffer.from(out);
};
const int = (n) => ({ type: 5, bytes: varint(n * 2) });
const long = (n) => ({ type: 6, bytes: varint(n * 2) });
const str = (s) => ({ type: 8, bytes: Buffer.concat([varint(Buffer.byteLength(s)), Buffer.from(s)]) });
const many = (items) => ({
  type: 9,
  bytes: Buffer.concat([items.length < 15 ? Buffer.from([(items.length << 4) | items[0].type]) : Buffer.concat([Buffer.from([0xf0 | items[0].type]), varint(items.length)]), ...items.map((i) => i.bytes)]),
});
// fields: [id, value] in rising id order (thrift compact protocol)
const struct = (fields) => {
  let last = 0;
  const parts = fields.flatMap(([id, v]) => {
    const head = Buffer.from([((id - last) << 4) | v.type]);
    last = id;
    return [head, v.bytes];
  });
  return { type: 12, bytes: Buffer.concat([...parts, Buffer.from([0])]) };
};

const snappy = (data) => { // literals only
  const parts = [varint(data.length)];
  for (let i = 0; i < data.length; i += 60000) {
    const piece = data.subarray(i, i + 60000);
    const n = Buffer.alloc(2);
    n.writeUInt16LE(piece.length - 1);
    parts.push(Buffer.from([61 << 2]), n, piece);
  }
  return Buffer.concat(parts);
};
const CODECS = { UNCOMPRESSED: [0, (b) => b], SNAPPY: [1, snappy], GZIP: [2, (b) => zlib.gzipSync(b)], ZSTD: [6, (b) => zlib.zstdCompressSync(b)] };

const plain = (values, isNumber) => Buffer.concat(values.map((v) => {
  const head = Buffer.alloc(isNumber ? 8 : 4);
  if (isNumber) head.writeBigInt64LE(BigInt(v));
  else head.writeUInt32LE(Buffer.byteLength(v));
  return isNumber ? head : Buffer.concat([head, Buffer.from(v)]);
}));

// groups: lists of row objects. claim: the size the footer gives for the text columns, for the download limit.
export function parquet(groups, { codec = 'SNAPPY', claim } = {}) {
  const names = Object.keys(groups[0][0]);
  const isNumber = (n) => typeof groups[0][0][n] === 'number';
  const [codecId, pack] = CODECS[codec];
  const parts = [Buffer.from('PAR1')];
  let at = 4;
  const rowGroups = groups.map((rows) => {
    const columns = names.map((name) => {
      const raw = plain(rows.map((r) => r[name]), isNumber(name));
      const body = pack(raw);
      const page = struct([[1, int(0)], [2, int(raw.length)], [3, int(body.length)], [5, struct([[1, int(rows.length)], [2, int(0)], [3, int(3)], [4, int(3)]])]]).bytes;
      const start = at;
      parts.push(page, body);
      at += page.length + body.length;
      const size = claim && /persona|skills|career/.test(name) ? claim : at - start;
      const meta = struct([[1, int(isNumber(name) ? 2 : 6)], [2, many([int(0)])], [3, many([str(name)])], [4, int(codecId)], [5, long(rows.length)], [6, long(raw.length)], [7, long(size)], [9, long(start)]]);
      return struct([[2, long(start)], [3, meta]]);
    });
    return struct([[1, many(columns)], [2, long(1)], [3, long(rows.length)]]);
  });
  const schema = [struct([[4, str('schema')], [5, int(names.length)]]),
    ...names.map((n) => struct(isNumber(n) ? [[1, int(2)], [3, int(0)], [4, str(n)]] : [[1, int(6)], [3, int(0)], [4, str(n)], [6, int(0)]]))];
  const footer = struct([[1, int(1)], [2, many(schema)], [3, long(groups.flat().length)], [4, many(rowGroups)]]).bytes;
  const tail = Buffer.alloc(4);
  tail.writeUInt32LE(footer.length);
  // A gap longer than the footer request, so every row group takes a request of its own, as in a large file.
  return Buffer.concat([...parts, Buffer.alloc(140000), footer, tail, Buffer.from('PAR1')]);
}
