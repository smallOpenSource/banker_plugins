// 갤러리 묶음(assets/gallery/*.b64) 풀기. transfer-string 문자열 형식입니다.
//
// 🔴 brotli 를 쓰지 않습니다. Node 에 든 Brotli 디코더(1.0.3~1.2.0)에 범위 밖 쓰기
// 취약점(CVE-2026-111497, GHSA-9v8h-qqgm-4m35)이 있고, 고친 판이 없는 Node 20 도 지원합니다. 그래서
// banker transfer-string 의 문자열 형식을 그대로 쓰고, 방식은 deflate(raw, level 9)
// 하나로 고정합니다.
//   - Python 3.7 이상이 있으면 transfer-string(transfer_string.py)이 풉니다.
//   - 없으면 같은 문자열을 여기서 Node zlib(inflateRaw)으로 풉니다.
//   deflate 로 고정한 까닭은 두 길이 같은 파일 하나를 읽게 하려는 것입니다. Node 에는 LZMA2 디코더가 없습니다.
//
// 🔴 어느 길이든 풀기 전에 묶음 파일 전체의 sha256 을 아래 PACKED 와 대어 봅니다. 다르면 디코더에 넣지 않습니다.
// 푼 뒤에는 원본의 sha256 과 길이를 다시 봅니다. 묶음은 우리가 배포한 파일이라 남이 고른 입력이 디코더에 닿지 않습니다.
//
// 문자열 형식(transfer_string.py 의 THE STRING 과 같음):
//   blob = [4D 24 D1] [판 1] [blob 길이 4바이트] [방식 << 4 | 표지] [LZMA2 만: 사전 크기]
//          [원본 길이 LEB128] [이름 길이] [이름 UTF-8] [원본 sha256 앞 8바이트] [데이터]
//          [앞 전부의 crc32 4바이트]   (숫자는 big-endian)
//   파일 내용 = blob 의 표준 Base64 한 줄.

import { readFileSync, writeFileSync, mkdtempSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { deflateRawSync, inflateRawSync, constants } from "node:zlib";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { removeTree } from "./remove-tree.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const SKILL_DIR = join(HERE, "..");
export const GALLERY_DIR = join(SKILL_DIR, "assets", "gallery");

// 묶음마다 [묶음 파일 sha256, 원본 sha256, 원본 길이]. scripts/pack-theme-gallery.mjs 가 이 값을 찍습니다.
export const PACKED = {
  html: {
    file: "gallery.html.b64",
    name: "gallery.html",
    packedSha256: "78a8f03f02aa7e863129f7490b63ef3ef174ca738b8dd82d2c177004c24059b6",
    sha256: "a189b97269790bfa6d68a634e07fa19ac5ce450fa882ecad364499b3c149edec",
    size: 45172,
  },
  font: {
    file: "NotoSansKR-VF.ttf.b64",
    name: "NotoSansKR-VF.ttf",
    packedSha256: "eb1bca9030b39c8cf51904225a82fb51167bde6c4e7b93413308a47e881db108",
    sha256: "018174e8cdd366aff67c8d366c7dc806a7babbe7f2819fc23b00d59f7b8353d0",
    size: 10415532,
  },
};

const MAGIC = [0x4d, 0x24, 0xd1];
const VERSION = 1;
const HEAD = 8;
const METHOD_STORED = 0;
const METHOD_DEFLATE = 1;
const MAX_BLOB = 32 * 1024 * 1024;
const CAP = 64 * 1024 * 1024;

export class PackError extends Error {}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

let crcTable = null;
export function crc32(bytes) {
  if (crcTable === null) {
    crcTable = new Int32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c;
    }
  }
  let crc = -1;
  for (let i = 0; i < bytes.length; i += 1) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ -1) >>> 0;
}

function varint(n) {
  const out = [];
  let rest = n;
  do {
    let b = rest & 0x7f;
    rest = Math.floor(rest / 128);
    if (rest) b |= 0x80;
    out.push(b);
  } while (rest);
  return Buffer.from(out);
}

/** 원본을 transfer-string 문자열(Base64, deflate 고정)로 묶습니다. 저장소의 묶기 스크립트와 시험이 씁니다. */
export function packString(data, name) {
  const nameBytes = Buffer.from(name, "utf8");
  if (nameBytes.length > 255) throw new PackError("이름이 255바이트를 넘습니다");
  const packed = deflateRawSync(data, { level: 9, memLevel: 9, windowBits: 15, strategy: constants.Z_DEFAULT_STRATEGY });
  const text = (() => { try { return Buffer.from(data.toString("utf8"), "utf8").equals(data); } catch { return false; } })();
  const body = Buffer.concat([
    Buffer.from([(METHOD_DEFLATE << 4) | (text ? 1 : 0)]),
    varint(data.length),
    Buffer.from([nameBytes.length]),
    nameBytes,
    createHash("sha256").update(data).digest().subarray(0, 8),
    packed,
  ]);
  const total = HEAD + body.length + 4;
  if (total > MAX_BLOB) throw new PackError("묶음이 32 MiB 를 넘습니다");
  const size = Buffer.alloc(4);
  size.writeUInt32BE(total);
  const head = Buffer.concat([Buffer.from([...MAGIC, VERSION]), size, body]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(head));
  return Buffer.concat([head, crc]).toString("base64");
}

// Base64 글을 blob 으로 바꾸고 머리 표지, 판, 길이, 검사합을 봅니다.
function checkedBlob(text) {
  const clean = String(text).replace(/^\uFEFF/, "").replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(clean) || clean.length % 4) throw new PackError("Base64 가 아님");
  const blob = Buffer.from(clean, "base64");
  if (blob.length < HEAD + 15 || MAGIC.some((b, i) => blob[i] !== b)) throw new PackError("머리 표지");
  if (blob[3] !== VERSION) throw new PackError(`알 수 없는 판 ${blob[3]}`);
  const total = blob.readUInt32BE(4);
  if (total !== blob.length || total > MAX_BLOB) throw new PackError("길이 칸");
  const end = blob.length - 4;
  if (crc32(blob.subarray(0, end)) !== blob.readUInt32BE(end)) throw new PackError("검사합 불일치");
  return { blob, end };
}

// 원본 길이(LEB128)를 읽습니다. { value, next }
function readLength(blob, start, end) {
  let p = start;
  let value = 0;
  let mul = 1;
  for (;;) {
    if (p >= end || mul > 2 ** 35) throw new PackError("머리 부분");
    const b = blob[p];
    p += 1;
    value += (b & 0x7f) * mul;
    mul *= 128;
    if (!(b & 0x80)) return { value, next: p };
  }
}

/** Base64 글에서 blob 을 꺼내 머리와 검사합을 봅니다. 풀지는 않습니다. */
export function parseString(text) {
  const { blob, end } = checkedBlob(text);
  const method = blob[HEAD] >> 4;
  // LZMA2(3)는 방식 바이트 뒤에 사전 크기 바이트가 하나 더 있습니다.
  const length = readLength(blob, HEAD + (method === 3 ? 2 : 1), end);
  let p = length.next;
  if (p >= end) throw new PackError("머리 부분");
  const nameLength = blob[p];
  p += 1;
  const name = blob.subarray(p, p + nameLength).toString("utf8");
  p += nameLength;
  const sha8 = blob.subarray(p, p + 8);
  p += 8;
  if (p > end) throw new PackError("머리 부분이 잘림");
  return { method, orig: length.value, name, sha8, data: blob.subarray(p, end) };
}

/** Node zlib 으로 풉니다. 방식은 stored 와 deflate 만 받습니다. */
export function unpackWithZlib(text) {
  const frame = parseString(text);
  if (frame.orig > CAP) throw new PackError("원본 길이가 64 MiB 를 넘음");
  let out;
  if (frame.method === METHOD_STORED) {
    out = Buffer.from(frame.data);
  } else if (frame.method === METHOD_DEFLATE) {
    try {
      out = inflateRawSync(frame.data, { maxOutputLength: Math.max(1, frame.orig) });
    } catch (err) {
      throw new PackError(`압축 해제 실패 (${err.code || err.message})`);
    }
  } else {
    throw new PackError(`Node 로 풀 수 없는 방식 ${frame.method}`);
  }
  if (out.length !== frame.orig) throw new PackError("길이 불일치");
  if (!createHash("sha256").update(out).digest().subarray(0, 8).equals(frame.sha8)) throw new PackError("원본 sha256 불일치");
  return out;
}

// transfer-string 의 실행기 자리. 🔴 설치 길마다 이웃 폴더 이름이 다릅니다.
//   Claude Code 플러그인, Codex 플러그인, npm 패키지: skills/transfer-string
//   Codex npm 길(banker setup --codex): ~/.codex/skills/banker-transfer-string
export function transferStringCandidates(skillDir = SKILL_DIR) {
  return [
    join(skillDir, "..", "transfer-string", "scripts", "transfer-string.mjs"),
    join(skillDir, "..", "banker-transfer-string", "scripts", "transfer-string.mjs"),
  ];
}

/** transfer-string 의 Python 을 찾습니다. { launcher, script, exe } 또는 { why }. */
export async function findTransferString(env = process.env, skillDir = SKILL_DIR) {
  const launcher = transferStringCandidates(skillDir).find((p) => existsSync(p));
  if (!launcher) return { why: "transfer-string 스킬을 찾지 못함" };
  let mod;
  try {
    mod = await import(pathToFileURL(launcher).href);
  } catch (err) {
    return { why: `transfer-string 을 불러오지 못함 (${err.message})` };
  }
  if (typeof mod.findPython !== "function" || !mod.SCRIPT) return { why: "transfer-string 의 판이 맞지 않음" };
  const py = mod.findPython(env);
  if (!py) return { why: "Python 3.7 이상 없음" };
  return { launcher, script: mod.SCRIPT, exe: py.exe, quietEnv: mod.quietEnv };
}

// transfer_string.py 가 낸 결과 줄에서 풀린 파일 경로를 꺼냅니다. 🔴 임시 폴더 밖이면 받지 않습니다.
function resultFile(r, dir) {
  if (r.error) throw new PackError(`transfer-string 실행 실패 (${r.error.code || r.error.message})`);
  if (r.status !== 0) {
    const why = `${r.stderr || ""}`.trim().split(/\r?\n/).pop() || `종료 ${r.status}`;
    throw new PackError(`transfer-string 이 풀지 못함 (${why})`);
  }
  const line = `${r.stdout || ""}`.split(/\r?\n/).reverse().find((l) => l.startsWith("TSTR_RESULT op=decompress"));
  const file = line && line.match(/ file=(.+)$/);
  if (!file) throw new PackError("transfer-string 결과 줄이 없음");
  if (dirname(file[1]) !== dir) throw new PackError("transfer-string 결과 파일이 임시 폴더 밖에 있음");
  return file[1];
}

/** transfer_string.py decompress 로 풉니다. 빈 임시 폴더에 문자열을 두고, 결과 파일을 읽은 뒤 폴더를 지웁니다.
 * stdin 은 ignore 입니다: Codex 의 Linux 샌드박스에서는 stdin 이 pipe 면 프로그램이 돌았는데도 spawnSync 가 EPERM 을 알립니다. */
export function unpackWithTransferString(text, name, ts, env = process.env) {
  const dir = mkdtempSync(join(tmpdir(), "banker-gallery-unpack-"));
  try {
    const input = join(dir, `${name}.b64`);
    writeFileSync(input, text, { mode: 0o600 });
    const r = spawnSync(ts.exe, ["-I", ts.script, "decompress", input, "--keep-name"], {
      cwd: dir, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", env: ts.quietEnv ? ts.quietEnv(env) : env, timeout: 120000, windowsHide: true,
      maxBuffer: 1024 * 1024,
    });
    return readFileSync(resultFile(r, dir));
  } finally {
    removeTree(dir);
  }
}

/** 묶음 하나를 풉니다. 풀기 전 묶음 sha256, 푼 뒤 원본 sha256 과 길이를 봅니다. */
export function verifyPacked(key, text, packed = PACKED, dir = GALLERY_DIR) {
  const entry = packed[key];
  const got = sha256(Buffer.from(text, "utf8"));
  if (got !== entry.packedSha256) {
    throw new PackError(`${join(dir, entry.file)} 가 배포한 묶음과 다릅니다 (sha256 ${got.slice(0, 12)}). 스킬을 다시 설치하십시오`);
  }
}

function checkOriginal(key, data, packed) {
  const entry = packed[key];
  if (data.length !== entry.size || sha256(data) !== entry.sha256) {
    throw new PackError(`${entry.name} 을 푼 결과가 원본과 다릅니다`);
  }
  return data;
}

// 묶음 둘을 읽고 풀기 전에 묶음 sha256 을 봅니다.
function readPacked(packed, dir) {
  const texts = {};
  for (const key of ["html", "font"]) {
    const file = join(dir, packed[key].file);
    try {
      texts[key] = readFileSync(file, "utf8");
    } catch (err) {
      throw new PackError(`${file} 를 읽지 못함 (${err.code || err.message}). 스킬을 다시 설치하십시오`);
    }
    verifyPacked(key, texts[key], packed, dir);
  }
  return texts;
}

// transfer-string 길. 실패하면 null 과 함께 notes 에 까닭을 남깁니다.
function viaTransferString(texts, ts, env, packed, notes) {
  try {
    const out = {};
    for (const key of ["html", "font"]) {
      out[key] = checkOriginal(key, unpackWithTransferString(texts[key], packed[key].name, ts, env), packed);
    }
    return { html: out.html.toString("utf8"), font: out.font, via: "transfer-string", python: ts.exe, notes };
  } catch (err) {
    notes.push(`transfer-string 으로 풀지 못해 zlib 으로 풂: ${err.message}`);
    return null;
  }
}

/**
 * 갤러리 묶음 둘(html, font)을 풉니다.
 * 결과: { html: string, font: Buffer, via: "transfer-string" | "zlib", python: 경로 | null, notes: [글] }
 */
export async function unpackGallery(options = {}) {
  const { env, packed, dir, skillDir, noPython } = {
    env: process.env, packed: PACKED, dir: GALLERY_DIR, skillDir: SKILL_DIR, noPython: false, ...options,
  };
  const texts = readPacked(packed, dir);
  const notes = [];
  const ts = noPython ? { why: "Python 길을 쓰지 않음" } : await findTransferString(env, skillDir);
  if (ts.exe) {
    const done = viaTransferString(texts, ts, env, packed, notes);
    if (done) return done;
  } else {
    notes.push(`${ts.why}: zlib 으로 풂`);
  }
  const html = checkOriginal("html", unpackWithZlib(texts.html), packed);
  const font = checkOriginal("font", unpackWithZlib(texts.font), packed);
  return { html: html.toString("utf8"), font, via: "zlib", python: null, notes };
}
