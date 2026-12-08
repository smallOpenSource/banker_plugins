#!/usr/bin/env node
// theme-selection 갤러리 묶기. 저장소 전용(scripts/ 는 npm 패키지에 들어가지 않음).
//
// 원본 두 개를 transfer-string 문자열(Base64, deflate 고정)로 묶어 skills/theme-selection/assets/gallery/ 에 쓰고,
// skills/theme-selection/scripts/gallery-pack.mjs 의 PACKED(묶음 sha256, 원본 sha256, 길이)를 새 값으로 바꿉니다.
// 묶은 뒤 Node zlib 과 transfer_string.py(Python 3.7 이상이 있으면) 두 길로 풀어 원본과 같은지 봅니다.
//
// 사용법: node scripts/pack-theme-gallery.mjs [--font <Noto Sans KR 가변 TTF>]
//   --html 은 기본 scripts/theme-gallery/gallery.html 입니다. --font 를 주지 않으면 글꼴 묶음은 그대로 둡니다.
//   글꼴 원본: Noto Sans KR 2.04 가변(wght 100~900) TrueType, SIL OFL 1.1. 원본 파일은 저장소에 두지 않습니다.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  PACKED, GALLERY_DIR, packString, unpackWithZlib, findTransferString, unpackWithTransferString,
} from "../skills/theme-selection/scripts/gallery-pack.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PACK_MODULE = join(ROOT, "skills", "theme-selection", "scripts", "gallery-pack.mjs");
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function parseInputs(argv) {
  const args = [...argv];
  const inputs = { html: join(ROOT, "scripts", "theme-gallery", "gallery.html"), font: null };
  while (args.length) {
    const flag = args.shift();
    if ((flag === "--html" || flag === "--font") && args.length) inputs[flag.slice(2)] = resolve(args.shift());
    else {
      process.stderr.write("사용법: node scripts/pack-theme-gallery.mjs [--html <틀>] [--font <글꼴 TTF>]\n");
      process.exit(2);
    }
  }
  return inputs;
}

// 묶음 하나를 만들거나(입력이 있을 때) 읽고, 두 길로 풀어 원본과 대 봅니다. 아직 쓰지 않습니다.
// 쓸 내용(write)과 PACKED 에 넣을 값, 보고 줄을 돌려줍니다.
function packOne(key, input, ts) {
  const entry = PACKED[key];
  const out = join(GALLERY_DIR, entry.file);
  let text;
  let data;
  if (input) {
    data = readFileSync(input);
    text = packString(data, entry.name);
  } else {
    text = readFileSync(out, "utf8");
    data = unpackWithZlib(text);
  }
  if (!unpackWithZlib(text).equals(data)) throw new Error(`${entry.file}: zlib 으로 푼 결과가 원본과 다름`);
  if (ts.exe && !unpackWithTransferString(text, entry.name, ts).equals(data)) {
    throw new Error(`${entry.file}: transfer-string 으로 푼 결과가 원본과 다름`);
  }
  if (!ts.exe) process.stderr.write(`주의: ${ts.why}. transfer-string 길은 확인하지 못함\n`);
  const values = { packedSha256: sha256(Buffer.from(text, "utf8")), sha256: sha256(data), size: data.length };
  const line = `${entry.file}\t${data.length} -> ${text.length}\tsha256 ${values.sha256}\tpacked ${values.packedSha256}\n`;
  return { values, line, write: input ? { out, text } : null };
}

// gallery-pack.mjs 의 PACKED 에서 key 칸의 세 값을 바꿉니다.
function rewritePinned(source, key, values) {
  const found = source.match(new RegExp(`(  ${key}: \\{[\\s\\S]*?\\n  \\})`));
  if (!found) throw new Error(`gallery-pack.mjs 에서 ${key} 칸을 찾지 못함`);
  const next = found[1]
    .replace(/packedSha256: "[^"]*"/, `packedSha256: "${values.packedSha256}"`)
    .replace(/sha256: "[^"]*"/, `sha256: "${values.sha256}"`)
    .replace(/size: \d+/, `size: ${values.size}`);
  return source.replace(found[1], next);
}

// 두 묶음을 다 만들고 확인한 뒤에야 파일을 씁니다. 확인이 하나라도 실패하면 아무 파일도 바꾸지 않습니다.
let writing = false;

async function main() {
  const inputs = parseInputs(process.argv.slice(2));
  const ts = await findTransferString();
  let source = readFileSync(PACK_MODULE, "utf8");
  const packed = ["html", "font"].map((key) => [key, packOne(key, inputs[key], ts)]);
  for (const [key, p] of packed) source = rewritePinned(source, key, p.values);
  writing = true;
  for (const [, p] of packed) if (p.write) writeFileSync(p.write.out, p.write.text);
  writeFileSync(PACK_MODULE, source);
  writing = false;
  for (const [, p] of packed) process.stdout.write(p.line);
  process.stdout.write(`transfer-string 길: ${ts.exe ? `확인함 (${ts.exe})` : `확인 못 함 (${ts.why})`}\n`);
}

main().catch((e) => {
  const state = writing ? "쓰는 중에 멈춰 일부 파일이 바뀌었을 수 있음(git diff 로 확인)" : "파일은 그대로";
  process.stderr.write(`묶지 못함, ${state}: ${e.message}\n`);
  process.exit(1);
});
