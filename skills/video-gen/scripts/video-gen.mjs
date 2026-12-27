#!/usr/bin/env node
/**
 * video-gen.mjs: the helper the video-gen skill runs. It turns a scene file (JSON) into an H.264 MP4 with the
 * bundled engine (Skia CanvasKit and an H.264 encoder, both WASM, plus Noto fonts): no Chrome, no ffmpeg, no
 * install, no network.
 *
 *   node video-gen.mjs list                                     what can be made (built in, or which skill)
 *   node video-gen.mjs example                                  print a sample scene file (JSON)
 *   node video-gen.mjs from-deck --deck <deck.json>             a wide-pptx deck as a scene file (JSON on stdout)
 *   node video-gen.mjs check --scene <scene.json>
 *   node video-gen.mjs still --scene <scene.json> --at <seconds> --out <file.png> [--force]
 *   node video-gen.mjs render --scene <scene.json> --out <file.mp4> [--quality <10-51>] [--force]
 *
 * - Image paths in the scene file are local files, relative to its folder.
 * - render prints progress on stderr about once a second, then `WROTE <path>`, `OK ...` and what the last answer must
 *   say on stdout.
 * - still on a kinetic scene also says that the last character is in the accent color by design.
 * - Outputs are written through a random temporary name; a hard link (or an exclusive copy) puts it in place, so
 *   an existing file is never replaced without --force.
 *
 * Exit status: 0 done, 1 the scene file has errors, 2 usage error or a file that could not be read or written.
 */
import { randomBytes } from "node:crypto";
import { constants, copyFileSync, linkSync, lstatSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { catalogText } from "./vg-catalog.mjs";
import { deckToScenes } from "./vg-deck.mjs";
import { readScenes, sceneBase } from "./vg-model.mjs";
import { layoutWarnings, probeImages, renderMp4, renderStill, sceneAt } from "./vg-render.mjs";
import { graphemes } from "./vg-scenes.mjs";

// Does what fs.rmSync(file, { force: true }) does. That call ends Node 23, 24.0 to 24.13.0 and 25.0 to 25.3 on Windows
// without a word when the path holds a character outside ASCII (the account's name, say).
function removeFile(file) {
  try { unlinkSync(file); } catch (e) { if (e.code !== "ENOENT") throw e; }
}

const HERE = dirname(fileURLToPath(import.meta.url));
const EXAMPLE = join(HERE, "..", "assets", "example.json");

class Usage extends Error {}

const isDir = (p) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

export function parseArgs(argv, bools = ["force"]) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) {
      out._.push(a);
      continue;
    }
    const name = a.slice(2);
    if (bools.includes(name)) {
      out[name] = true;
      continue;
    }
    const v = argv[++i];
    if (v === undefined || v.startsWith("--")) throw new Usage(`--${name} 에 값이 없음`);
    out[name] = v;
  }
  return out;
}

/**
 * The file as text: UTF-8, a leading BOM dropped. Other bytes (cp949 from Windows PowerShell 5.1, a DRM-encrypted
 * file) stop here instead of reaching the frames as U+FFFD.
 */
function readUtf8(file) {
  const bytes = readFileSync(file);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error(`${file} 이 UTF-8 이 아님(cp949 같은 다른 인코딩이나 암호화된 파일). UTF-8 로 저장해 다시 실행`);
  }
}

function readJson(file, what) {
  if (!file) throw new Usage(`--${what} <파일.json> 이 필요함`);
  try {
    return JSON.parse(readUtf8(file));
  } catch (e) {
    throw new Usage(`${what} 을 읽지 못함: ${e.message}`);
  }
}

/** Reads and checks the scene file, decodes its images and measures its text; null when it has errors. */
async function loadScenes(args) {
  const res = readScenes(readJson(args.scene, "scene"), sceneBase(args.scene));
  const errors = [...res.errors];
  const warnings = [...res.warnings];
  if (res.model) errors.push(...(await probeImages(res.model)));
  if (res.model && !errors.length) warnings.push(...(await layoutWarnings(res.model)));
  for (const w of warnings) process.stderr.write(`경고: ${w}\n`);
  for (const e of errors) process.stderr.write(`오류: ${e}\n`);
  return errors.length ? null : res.model;
}

const summary = (m) => `장면 ${m.scenes.length}, ${m.duration.toFixed(1)}초, ${m.width}x${m.height}, ${m.fps}fps, 프레임 ${m.frames}`;

/** Checks the output path before any work: extension, folder, and (without --force) an existing file. */
function target(args, ext) {
  if (!args.out) throw new Usage(`--out <파일${ext}> 이 필요함`);
  const p = resolve(args.out);
  if (extname(p).toLowerCase() !== ext) throw new Usage(`--out 은 ${ext} 이어야 함`);
  if (!isDir(dirname(p))) throw new Usage(`출력 폴더가 없음: ${dirname(p)}`);
  let st = null;
  try {
    st = lstatSync(p);
  } catch {
    // nothing there yet
  }
  if (st && !args.force) throw new Usage(`이미 있음(덮어쓰려면 --force): ${p}`);
  if (st && !st.isFile()) throw new Usage(`보통 파일이 아니라 덮어쓰지 않음: ${p}`);
  return p;
}

function copyExclusive(tmp, dest) {
  try {
    copyFileSync(tmp, dest, constants.COPYFILE_EXCL);
  } catch (e) {
    if (e.code !== "EEXIST") removeFile(dest);
    throw e;
  }
}

function writeOut(dest, data, force) {
  const tmp = join(dirname(dest), `.${randomBytes(6).toString("hex")}.video-gen.tmp`);
  try {
    writeFileSync(tmp, data, { flag: "wx" });
    if (force) renameSync(tmp, dest);
    else {
      try {
        linkSync(tmp, dest);
      } catch (e) {
        if (e.code === "EEXIST") throw e;
        copyExclusive(tmp, dest);
      }
      removeFile(tmp);
    }
  } catch (e) {
    removeFile(tmp);
    throw new Usage(`쓰지 못함 ${dest}: ${e.code === "EEXIST" ? "이미 있음(덮어쓰려면 --force)" : e.message}`);
  }
  return dest;
}

// An agent that shortens the report drops what nobody checked; the program counts frames, it does not play the video.
const lastAnswer = (frames, of) => `마지막 답에 적을 것: "프로그램이 센 프레임은 ${frames}/${of} 입니다. 영상을 재생기로 재생해 보지는 않았습니다." 재생기로 봤으면 둘째 문장 대신 본 것을 적습니다.`;

async function cmdRender(args) {
  const dest = target(args, ".mp4");
  const quality = args.quality === undefined ? 20 : Number(args.quality);
  if (!Number.isInteger(quality) || quality < 10 || quality > 51) throw new Usage("--quality 는 10~51 정수(작을수록 고화질)");
  const model = await loadScenes(args);
  if (!model) return 1;
  let last = 0;
  const onFrame = (i, n) => {
    if (Date.now() - last < 1000 && i < n) return;
    last = Date.now();
    process.stderr.write(`프레임 ${i}/${n}\n`);
  };
  const { bytes, frames } = await renderMp4(model, { quality, onFrame });
  process.stdout.write(`WROTE ${writeOut(dest, bytes, args.force)}\nOK ${summary(model)}, 기록 ${frames}, ${(bytes.length / 1048576).toFixed(1)}MB\n${lastAnswer(frames, model.frames)}\n`);
  return 0;
}

// A session took the accent color of the last character for a character that was still coming in.
function accentNote(s) {
  if (s.type !== "kinetic") return "";
  return `강조색: kinetic 은 마지막 글자 "${graphemes(s.lines[s.lines.length - 1]).pop()}" 를 늘 강조색으로 그림. 아직 들어오는 중이라는 뜻이 아님. 움직이는 중인지는 시각이 다른 still 둘을 견줘서만 말함\n`;
}

/** A still is a video frame: --at is snapped to the frame grid, and a time past the video is an error. */
async function cmdStill(args) {
  const dest = target(args, ".png");
  const at = Number(args.at);
  if (!Number.isFinite(at) || at < 0) throw new Usage("--at <초> 는 0 이상 숫자");
  const model = await loadScenes(args);
  if (!model) return 1;
  if (at >= model.duration) throw new Usage(`--at 은 영상 길이(${model.duration}초)보다 짧아야 함`);
  const frame = Math.min(model.frames - 1, Math.round(at * model.fps));
  process.stdout.write(`WROTE ${writeOut(dest, await renderStill(model, frame / model.fps), args.force)}\nFRAME ${frame} (${(frame / model.fps).toFixed(3)}초)\n${accentNote(sceneAt(model, frame / model.fps).s)}`);
  return 0;
}

async function cmdCheck(args) {
  const model = await loadScenes(args);
  if (!model) return 1;
  process.stdout.write(`OK ${summary(model)}\n`);
  return 0;
}

function cmdFromDeck(args) {
  const { scenes, skipped } = deckToScenes(readJson(args.deck, "deck"), dirname(resolve(args.deck)));
  for (const s of skipped) process.stderr.write(`경고: ${s}\n`);
  process.stdout.write(`${JSON.stringify(scenes, null, 2)}\n`);
  return 0;
}

const COMMANDS = {
  list: () => (process.stdout.write(catalogText()), 0),
  example: () => (process.stdout.write(readFileSync(EXAMPLE, "utf8")), 0),
  "from-deck": cmdFromDeck,
  check: cmdCheck,
  still: cmdStill,
  render: cmdRender,
};

export async function main(argv) {
  const [cmd, ...rest] = argv;
  const run = Object.prototype.hasOwnProperty.call(COMMANDS, cmd) ? COMMANDS[cmd] : null;
  if (!run) throw new Usage(`명령: ${Object.keys(COMMANDS).join(" | ")}`);
  return run(parseArgs(rest));
}

// Compared as real paths: Node resolves links in import.meta.url but not in argv[1], so a linked path would
// otherwise do nothing and exit 0.
// a path realpath cannot read is compared as given (resolve): null here made the command exit 0 doing nothing.
const real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      process.stderr.write(`${e instanceof Usage ? "" : "내부 오류: "}${e.message}\n`);
      process.exitCode = 2;
    },
  );
}
