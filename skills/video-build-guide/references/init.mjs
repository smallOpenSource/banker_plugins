/*
 * 영상 폴더와 틀을 만듦. 있는 파일은 덮지 않음.
 */
import fs from 'node:fs';
import path from 'node:path';
import { CODE, HERE, readJson, removeFile, wrong } from './common.mjs';
import { checkDevice, deviceOf } from './ffmpeg.mjs';
import { isTagged, loadSpec, tagFor } from './spec.mjs';

const STARTER = path.join(HERE, 'starter');
const PLACES = ['layout', 'spec', 'upload', 'out'];

/** 종류마다 그 종류의 행이 있는 첫 규격. 음악과 해설은 없을 수 있음. */
function pickUse(specs) {
  const out = {};
  for (const kind of ['image', 'video', 'music', 'voice']) {
    const found = specs.find(({ spec }) => spec.rows.some((r) => r.kind === kind));
    if (found) out[kind] = { spec: found.name, model: found.spec.rows.find((r) => r.kind === kind).model };
  }
  return out;
}

/** 틀의 [[1]] 을 그 규격의 이름표로 바꿈. 칸에 놓는 그림이면 말로 씀. */
const named = (text, spec, pictures) => text.replace(/\[\[(\d+)\]\]/g, (_, n) => {
  const p = pictures[n - 1];
  return isTagged(spec, p) ? tagFor(spec, p, n) : 'the start frame';
});

function starterKit(specs) {
  const kit = readJson(path.join(STARTER, 'kit.json'));
  const use = pickUse(specs);
  const specOf = (kind) => specs.find((s) => s.name === use[kind]?.spec)?.spec;
  if (!use.image || !use.video) throw wrong('규격에 그림(image)이나 영상(video) 행이 없음', 'spec 파일의 rows 를 봄');
  return {
    ...kit, use,
    images: kit.images.map((x) => ({ ...x, prompt: named(x.prompt, specOf('image'), x.needs) })),
    clips: kit.clips.map((c) => ({ ...c, prompt: named(c.prompt, specOf('video'), c.pictures) })),
  };
}

/** 없는 폴더를 위에서부터 하나씩 만들고, 만든 것만 made 에 적음. */
function makeFolder(dir, made) {
  if (fs.existsSync(dir)) return;
  if (path.dirname(dir) === dir) throw wrong(`없는 드라이브: ${dir}`, '있는 드라이브의 폴더를 --dir 로 줌');
  makeFolder(path.dirname(dir), made);
  fs.mkdirSync(dir);
  made.unshift({ dir });
}
/** 파일을 차례로 씀. 도중에 실패하면 이번에 만든 것만 지우므로 다시 돌릴 수 있음. */
function writeAll(dir, files) {
  const made = [];
  try {
    for (const p of ['.', ...PLACES]) makeFolder(path.join(dir, p), made);
    for (const [f, data] of files) {
      const file = path.join(dir, f);
      fs.closeSync(fs.openSync(file, 'wx')); // 이미 있으면 여기서 멈추므로 남의 파일은 적히지 않음
      made.unshift({ file });
      fs.writeFileSync(file, data);
    }
  } catch (e) {
    for (const x of made) if (x.file) removeFile(x.file); else try { fs.rmdirSync(x.dir); } catch { /* 그 사이 다른 것이 들어온 폴더는 둠 */ }
    throw e;
  }
}

export function runInit(dir, asked, device = deviceOf()) {
  if (fs.existsSync(dir) && !fs.statSync(dir).isDirectory()) throw wrong(`폴더가 있어야 할 자리에 파일이 있음: ${dir}`, '다른 폴더를 --dir 로 줌');
  const names = [...new Set(asked)];
  const specs = names.map((name) => ({ name, spec: loadSpec(dir, name) }));
  const files = [
    ['edits.json', fs.readFileSync(path.join(STARTER, 'edits.json'))],
    ['layout/boat-layout.svg', fs.readFileSync(path.join(STARTER, 'boat-layout.svg'))],
    ...specs.map(({ name, spec }) => [`spec/${name}.json`, fs.readFileSync(spec.file)]),
    ['kit.json', `${JSON.stringify(starterKit(specs), null, 2)}\n`], // 다른 명령은 이것이 있어야 영상 폴더로 봄
  ];
  const there = [...files.map(([f]) => f), 'index.html'].filter((f) => fs.existsSync(path.join(dir, f)));
  if (there.length) throw wrong(`이미 있는 파일은 덮지 않음: ${there.join(', ')}`, '다른 폴더를 --dir 로 주거나, 있는 영상 폴더를 그대로 씀');
  writeAll(dir, files);
  for (const [f] of files) console.log(`만듦 ${f}`);
  const notes = [checkDevice(device, 'note')].filter(Boolean);
  for (const n of notes) console.log(`알림 ${n}`);
  return { code: CODE.ok, reason: `영상 폴더를 만듦: ${dir}`, next: 'kit.json 의 예시를 사용자의 주제로 바꾸고 check 를 돌림', files: files.map(([f]) => f), notes };
}
