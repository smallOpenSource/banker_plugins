// report.mjs - 사용자에게 보낼 글을 도구가 잰 사실로 만드는 모듈(장면표, 마지막 check, 렌더에 걸린 시간, 본 장). CLI 없음
// 모델이 출력을 읽고 다시 쓰면 본 것을 보지 않았다고 하거나 그 반대로 적음. 그대로 붙일 글을 내서 막음
import fs from 'node:fs';
import path from 'node:path';
import { dropFile, readJson, say, writeJson } from './common.mjs';
import { drawnFrames, fingerprint, openProject } from './project.mjs';

export const took = (sec) => (sec < 60 ? `${sec}초` : `${Math.floor(sec / 60)}분 ${sec % 60}초`);

const PASTE = '[보고에 그대로 붙임] 과 [붙일 글 끝] 사이를 글자 그대로 답에 붙임. 사용자는 이 출력을 보지 못함. 줄을 빼거나 다른 말로 바꾸지 않고, 더할 말은 그 아래에 씀';
// 붙일 글을 냄. 돌려주는 것은 JSON 의 마지막 칸에 둘 할 일
export function paste(lines, first) {
  say(['[보고에 그대로 붙임]', ...lines, '[붙일 글 끝]'].join('\n'));
  return [first, PASTE].filter(Boolean).join('. ');
}

// ---------- 장면표 ----------

// plan.md 에서 머리 줄이 head 인 표. 머리 줄과 가름줄도 든 줄 목록이고, 없으면 빈 목록
export function planTable(p, head) {
  const file = path.join(p.root, 'plan.md');
  const lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/) : [];
  const at = lines.findIndex((l) => head.test(l));
  const rows = at < 0 ? [] : lines.slice(at);
  const end = rows.findIndex((l) => !l.startsWith('|'));
  return rows.slice(0, end < 0 ? rows.length : end);
}
const SCENES = /^\|\s*장면\s*\|\s*초\s*\|/;
// 장면표에서 장면과 초 말고도 적힌 줄의 수
export const plannedScenes = (p) => planTable(p, SCENES).slice(2).filter((l) => l.split('|').slice(3).some((c) => c.trim())).length;

// 사용자가 렌더 앞에 볼 글: 장면표, 시안, 어림한 시간
export const planLines = (p, time) => ['장면표', '', ...planTable(p, SCENES), '', ...p.shots.map((s) => `시안 ${s.name}: ${path.join(p.out, `still-${s.name}.png`)}`), `어림한 렌더 시간: 약 ${time}(지금 부하로 잰 값)`];

// ---------- 마지막 check ----------

// 파고듦을 무엇끼리 보았는지. 흠이 없다는 말이 어디까지인지 알림. toModel 이면 장면을 고칠 쪽이 읽을 말을 씀
export function pairsLine({ solid, near, stuck, open }, toModel) {
  const list = (names) => names.slice(0, 8).join(', ') + (names.length > 8 ? ` 외 ${names.length - 8}개` : '');
  const parts = [`${toModel ? 'SOLID 에' : '장면 파일에'} 적은 ${solid.length}개${solid.length ? `(${list(solid)})` : ''}`, `주인공에 닿을 만한 나머지 ${near.length}개${near.length ? `(${list(near)})` : ''}`];
  const joints = Object.entries(stuck).map(([what, mm]) => `${what} ${mm}mm`);
  if (joints.length) parts.push(`늘 붙은 채 파고든 것 ${joints.length}개(${list(joints)})${toModel ? '. 일부러 박은 부품이 아니면 고침' : ''}`);
  if (open.length) parts.push(`겉면이 열려 재지 못한 것 ${open.length}개(${list(open)})`);
  return `파고듦을 본 짝: ${parts.join('. ')}. 그 밖의 짝은 보지 않음`;
}

const checkFile = (p) => path.join(p.out, 'check.json');
// 장면마다 마지막 check 의 결과. print 는 그때 장면의 지문. rows: { 장면: { print, camera, pairs, faults } }
export const keepCheck = (p, rows) => writeJson(checkFile(p), { ...readJson(checkFile(p)), ...rows });

// 지금 장면으로 본 check 의 줄. 보지 않은 장면은 보지 않았다고 적고 unchecked 에 담음
function checkLines(p, version) {
  const all = readJson(checkFile(p)) || {};
  const [lines, unchecked] = [[], []];
  for (const shot of p.shots) {
    const got = all[shot.name];
    if (!got || got.print !== fingerprint(p, shot, version)) {
      unchecked.push(shot.name);
      lines.push(`${shot.name}: 이 장면으로 check 를 돌리지 않아 카메라와 겹침을 보지 않음`);
      continue;
    }
    lines.push(`${shot.name}: ${got.camera}`, `${shot.name}: ${pairsLine(got.pairs)}`, ...got.faults.map((f) => `${shot.name}: 고치지 않고 남은 흠: ${f}`));
  }
  return { lines, unchecked };
}

// ---------- 렌더에 걸린 시간 ----------

const spentFile = (p) => path.join(p.out, 'render-time.json');
// 그린 장이 하나도 없으면 새 영상이므로 전에 걸린 시간을 버림
export function forgetSpent(p) {
  if (openProject(p.root).shots.every((s) => !drawnFrames(p, s).length)) dropFile(spentFile(p));
}
// 이번 render 의 시간을 앞의 것에 더해 적는 함수. 장마다 불러, 강제로 끊긴 실행의 시간도 셈
export function spentClock(p, t0) {
  const { runs, seconds } = readJson(spentFile(p)) || { runs: 0, seconds: 0 };
  return () => writeJson(spentFile(p), { runs: runs + 1, seconds: seconds + (Date.now() - t0) / 1000 });
}
function spentLine(p) {
  const got = readJson(spentFile(p));
  return got ? `렌더에 걸린 시간: ${took(Math.round(got.seconds))}(render ${got.runs}번의 합. 어림할 때 그린 장의 시간은 뺌)` : '렌더에 걸린 시간: 적힌 기록이 없음';
}

// ---------- 완성본 ----------

// 구울 때의 사실. 굽기 기록에 담아 두어, 뒤에 verify 를 불러도 같은 글이 나옴
export function filmFacts(p, version, frames, shown) {
  const { lines, unchecked } = checkLines(p, version);
  const rest = frames - shown.length;
  const seen = `눈으로 본 장: ${frames}장 가운데 모음 그림에 든 ${shown.length}장. ${rest ? `나머지 ${rest}장은 보지 않음` : '보지 않은 장 없음'}`;
  return { lines: [spentLine(p), ...lines, seen], unchecked };
}

const weight = (bytes) => (bytes < 1e6 ? `${Math.ceil(bytes / 1e3)}KB` : `${(bytes / 1e6).toFixed(1)}MB`);
// 완성본의 보고를 냄. 옛 판이 남긴 기록에는 사실이 없어 내지 않음
export function pasteFilm(file, { facts, size, fps, frames }) {
  if (!facts) return undefined;
  const poster = path.resolve(file).replace(/\.mp4$/i, '.png');
  const first = facts.unchecked.length ? `먼저 check 를 부르고 bake 를 다시 부름(지금 장면으로 보지 않은 것: ${facts.unchecked.join(', ')}). 그 뒤 새로 나온` : '모음 그림을 열어 흠이 없는지 본 뒤';
  return paste([
    `영상: ${path.resolve(file)}`,
    ...(fs.existsSync(poster) ? [`대표 그림: ${poster}`] : []),
    `길이 ${(frames / fps).toFixed(2)}초, ${size.join('x')}, 초당 ${fps}장, ${weight(fs.statSync(file).size)}`,
    ...facts.lines,
  ], first);
}
