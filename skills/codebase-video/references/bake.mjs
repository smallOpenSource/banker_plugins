// bake.mjs - 그린 장을 영상으로 굽고, 구운 기록을 남기고, 완성 영상을 검사하는 모듈. CLI 없음
// 만드는 순서: 임시 이름으로 굽고 검사함, 기록을 씀, 제 이름으로 바꿈. 어디서 끊겨도 옛 완성본이 남거나 다시 구울 수 있음
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { EXIT, ToolError, dropFile, makeDir, readJson, realPath, say, writeJson } from './common.mjs';
import { bake, evenly, grab, inspect } from './media.mjs';
import { CHANGED, blenderOf, fingerprint, missingFrames, openProject, readState, standing, wholeFrames } from './project.mjs';
import { filmFacts, pasteFilm } from './report.mjs';

const sum = (a) => a.reduce((x, y) => x + y, 0);

// 장면마다의 장 수. 바뀐 장면이나 남은 장이 있으면 굽지 않음
async function ready(p) {
  const { version } = await blenderOf(p);
  const totals = [];
  for (const shot of p.shots) {
    const now = standing(p, shot, fingerprint(p, shot, version));
    if (now === 'changed') throw new ToolError(EXIT.input, CHANGED + shot.name + '. render 를 먼저 부름');
    const { total } = readState(p, shot) || { total: 0 };
    const left = missingFrames(total, await wholeFrames(p, shot)).length;
    if (now === 'new' || left) throw new ToolError(EXIT.left, `${shot.name}: 빠졌거나 깨진 장이 남음. render 를 먼저 부름`, { left });
    totals.push(total);
  }
  return totals;
}

// ---------- 굽기 기록 ----------

// 기록의 자리. 영상 이름이 video 여도 설정 파일 video.json 과 겹치지 않음
const recordOf = (file) => file + '.json';
const hash = (file) => (fs.existsSync(file) ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : null);
const hashes = (files) => Object.fromEntries(Object.entries(files).map(([k, f]) => [k, hash(f)]));

// 이 도구가 남긴 기록. made 는 구운 세 파일의 해시, before 는 그때 그 자리에 있던 세 파일의 해시. 남의 파일이면 null
function readRecord(file) {
  const r = readJson(recordOf(file));
  return r && r.tool === 'cbv' && r.made && r.before ? r : null;
}

// 이 도구가 구운 그대로인 파일만 덮음. 바꾸다 끊긴 자리에는 새것과 옛것이 섞여 있어 둘 다 받음. 지금 있는 파일의 해시를 돌려줌
function keepOthers(files) {
  const [record, now] = [readRecord(files.video), hashes(files)];
  const others = Object.keys(files).filter((k) => now[k] && !(record && [record.made[k], record.before[k]].includes(now[k]))).map((k) => files[k]);
  if (!record && fs.existsSync(recordOf(files.video))) others.push(recordOf(files.video));
  if (others.length) throw new ToolError(EXIT.input, '이 도구가 구운 그대로가 아닌 파일이라 덮지 않음: ' + others.join(', ') + '. --out 의 이름을 바꿈');
  return now;
}

// ---------- 임시 파일 ----------

const HOUR = 3600e3;
const PART = /\.[0-9a-f]{12}\.part\.\w+$/;
// 결과 자리가 링크이면 링크는 두고 가리키는 파일을 바꾸므로, 임시 파일도 그 파일 곁에 둠
// ffmpeg 가 확장자로 형식을 정하므로 확장자는 그대로 둠
function partsOf(files) {
  const id = crypto.randomBytes(6).toString('hex');
  return Object.fromEntries(Object.entries(files).map(([k, f]) => [k, `${realPath(f)}.${id}.part${path.extname(f)}`]));
}
// 강제로 끊긴 굽기가 남긴 임시 파일을 치움. 지금 도는 다른 굽기의 것일 수 있어 한 시간 지난 것만
function sweep(files) {
  const left = Object.values(files).map(realPath).flatMap((f) => {
    const dir = path.dirname(f);
    return fs.readdirSync(dir).filter((n) => PART.test(n) && n.replace(PART, '') === path.basename(f)).map((n) => path.join(dir, n));
  });
  left.filter((f) => Date.now() - fs.statSync(f).mtimeMs > HOUR).forEach(dropFile);
}

function swap(parts, files) {
  for (const k of Object.keys(files)) {
    try { fs.renameSync(parts[k], realPath(files[k])); } catch (e) {
      throw new ToolError(EXIT.input, `파일을 바꾸지 못함: ${files[k]} (${e.code}). 그 파일을 연 프로그램을 닫고 bake 를 다시 부름`);
    }
  }
}

// ---------- bake, verify ----------

// 세 파일을 임시 이름으로 만들고 영상을 검사함
async function make(p, want, parts, poster) {
  await bake(path.join(p.out, 'frames'), p.shots.map((s) => s.name), want, parts.video);
  const r = await inspect(parts.video, want);
  if (r.broken) throw new ToolError(EXIT.bad, '구운 영상을 읽을 수 없어 버림: ' + r.faults.join(', '));
  await grab(parts.video, [poster === undefined ? want.frames >> 1 : Math.min(want.frames - 1, Math.round(poster * want.fps))], parts.poster);
  const shown = [...new Set([...evenly(12, want.frames), ...r.odd.slice(0, 12)])].sort((a, b) => a - b);
  await grab(parts.video, shown, parts.sheet, 480);
  return { ...r, shown };
}

export async function bakeAll(o) {
  if (!o.out || !/\.mp4$/i.test(o.out)) throw new ToolError(EXIT.input, '--out 에 .mp4 파일 이름이 필요함');
  const p = openProject(o.dir);
  const totals = await ready(p);
  const out = path.resolve(o.out);
  const stem = out.replace(/\.mp4$/i, '');
  const files = { video: out, poster: stem + '.png', sheet: stem + '-sheet.png' };
  keepOthers(files);
  makeDir(path.dirname(out));
  sweep(files);
  const want = { size: p.video.size, fps: p.video.fps, frames: sum(totals), cuts: totals.slice(1).map((_, i) => sum(totals.slice(0, i + 1))) };
  const parts = partsOf(files);
  let r;
  let facts;
  try {
    fs.writeFileSync(parts.video, '', { flag: 'wx' }); // 쓸 수 없는 자리를 ffmpeg 의 실패(1)가 아니라 파일 오류(2)로 알림
    r = await make(p, want, parts, o.poster);
    facts = filmFacts(p, (await blenderOf(p)).version, want.frames, r.shown);
    // 굽는 동안 사용자가 바꾼 파일도 덮지 않게 다시 봄
    writeJson(recordOf(out), { tool: 'cbv', ...want, facts, made: hashes(parts), before: keepOthers(files) });
    swap(parts, files);
  } finally { Object.values(parts).forEach(dropFile); }
  say(`영상 ${out}\n대표 그림 ${files.poster}\n모음 그림 ${files.sheet} (${want.frames}장 가운데 ${r.shown.length}장: ${r.shown.join(', ')})`);
  return judge({ ...r, judgedCuts: true, changedAfterBake: false, file: out, poster: files.poster, sheet: files.sheet }, out, { ...want, facts });
}

// 통과하면 보고에 붙일 글을 냄. record 는 굽기 기록. 기록의 영상이 아니면 주지 않음
function judge(r, file, record) {
  r.faults.forEach((f) => say('흠: ' + f));
  if (r.faults.length) throw new ToolError(EXIT.bad, `흠 ${r.faults.length}개`, r);
  say(`영상 검사 통과: ${r.size.join('x')}, ${r.frames}장, 깜박임 ${r.flicker}, 가장자리 ${r.band}`);
  return { ...r, next: record ? pasteFilm(file, record) : undefined };
}

// 영상이 기록의 것인지. 'before' 는 기록이 새 영상의 것인데 바꾸기가 끝나지 않은 때
function versionOf(record, now) {
  if (!record) return 'none';
  return ['made', 'before'].find((k) => record[k].video === now) || 'changed';
}
const UNSURE = { none: '굽기 기록이 없음', before: '다시 굽다가 바꾸지 못하고 남은 옛 영상임. bake 를 다시 부름', changed: '구운 뒤에 바뀐 영상임' };

// 구울 때의 장 수와 컷은 기록의 영상일 때만 씀
export async function verify(o) {
  const file = o.rest[0];
  if (!file || !fs.existsSync(file)) throw new ToolError(EXIT.input, '검사할 영상이 없음: ' + (file || ''));
  const record = readRecord(file);
  const version = versionOf(record, hash(file));
  const same = version === 'made';
  if (!same) say(UNSURE[version] + '. 장 수와 컷은 판정 안 함');
  return judge({ ...(await inspect(file, same ? record : null)), judgedCuts: same, changedAfterBake: version === 'changed' }, file, same ? record : null);
}
