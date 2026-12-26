// find-blender.mjs - 블렌더를 찾아 판을 고르고, 블렌더가 죽은 까닭을 풀이하는 모듈. CLI 없음
// 찾는 차례와 받아 주는 판은 editable-motion-graphic 과 같아야 함
import os from 'node:os';
import { ENV_NAME, EXIT, GUIDE, ToolError, ending, foundPrograms, givenProgram, run } from './common.mjs';

const TESTED = ['4.5', '5.2', '5.3'];
const RANGE = '4.5 이상 6.0 미만';
const NAMES = ENV_NAME.blender.join(' 나 ');

// ---------- 판 방침 ----------

// 'old' 4.5 아래, 'new' 6.0 부터(돌려 볼 때까지 막음), 'tested' 돌려 본 계열, 'untested' 그 밖
export function verdict(version) {
  const [a, b] = version.split('.').map(Number);
  if (a < 4 || (a === 4 && b < 5)) return 'old';
  if (a >= 6) return 'new';
  return TESTED.includes(`${a}.${b}`) ? 'tested' : 'untested';
}

// 돌려 본 가장 새 판. 없으면 돌려 보지 않은 가장 새 판, 그것도 없으면 null. 같은 판이면 앞의 것
export function choose(found) {
  const newest = (kind) => found.filter((x) => x.version && verdict(x.version) === kind).sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }))[0];
  return newest('tested') || newest('untested') || null;
}

// x64 Node 가 Rosetta 로 돌면 arch 는 x64 라 칩의 이름도 봄
export const isAppleChip = (arch = process.arch, cpu = (os.cpus()[0] || {}).model || '') => arch === 'arm64' || /Apple/.test(cpu);

// 이 PC 에 깔 판. 블렌더 5.0 부터는 Intel Mac 용이 나오지 않음
export function wanted(platform = process.platform, apple = isAppleChip()) {
  if (platform !== 'darwin') return RANGE;
  return apple ? RANGE + '. Apple Silicon 은 5.3 이상을 권함' : '4.5 LTS. 그 뒤로는 Intel Mac 용이 나오지 않음';
}

// ---------- 찾기 ----------

// 판을 물어봄. 답하지 않으면 version 은 null, why 는 그 까닭
async function askVersion(program) {
  let r;
  try { r = await run(program, ['--version']); } catch (e) {
    if (e.code !== EXIT.missing) throw e; // 사용자의 멈춤
    return { program, version: null, why: e.message };
  }
  const version = (r.out.match(/Blender (\d+\.\d+\.\d+)/) || [])[1];
  if (version) return { program, version };
  const said = r.err.trim().split('\n').pop();
  const more = /shared libraries/.test(said) ? '. 빠진 라이브러리의 패키지를 설치. 모두 보려면 ldd ' + program : '';
  return { program, version: null, why: `블렌더가 답하지 않음: ${program} ${crashHelp(r) || said || ending(r)}${more}` };
}

// 쓸 블렌더를 정함. 환경 변수로 준 것이 있으면 그것만 보고, 맞지 않아도 다른 것으로 바꾸지 않음
// 돌려주는 값: { program, version, tested, notes }. notes 는 사용자에게 알릴 글
export async function pickBlender({ env = process.env, root = '/', ask = askVersion } = {}) {
  const given = givenProgram('blender', env);
  const found = [];
  for (const program of given ? [given] : foundPrograms('blender', env, root)) found.push(await ask(program));
  if (!found.length) throw new ToolError(EXIT.missing, `블렌더를 찾을 수 없음. 필요한 판: ${wanted()}. 설치 안내: ${GUIDE}. 다른 자리에 있으면 환경 변수 ${NAMES} 에 실행 파일 경로`);
  const best = choose(found);
  if (!best) throw unfit(found.find((x) => x.version) || found[0]);
  const tested = verdict(best.version) === 'tested';
  return { ...best, tested, notes: notesOf(best, tested, found[0]) };
}

function notesOf(best, tested, first) {
  const notes = [];
  if (first !== best) notes.push(`먼저 찾은 블렌더(${first.version || '답하지 않음'}, ${first.program}) 대신 ${best.version} 을 씀: ${best.program}. 직접 정하려면 환경 변수 ${NAMES}`);
  if (!tested) notes.push(`블렌더 ${best.version} 은 돌려 보지 않은 판. doctor --smoke 가 0 일 때만 씀`);
  return notes;
}

function unfit({ program, version, why }) {
  const text = version ? `블렌더 ${version} 은 쓸 수 없는 판(${program}). 필요한 판: ${wanted()}` : why;
  return new ToolError(EXIT.missing, `${text}. 설치 안내: ${GUIDE}`, { blender: program, blenderVersion: version });
}

// ---------- 죽은 까닭 ----------

// 신호, 신호를 128 을 더한 끝 코드로 바꾸는 껍데기, Windows 의 끝 코드, 블렌더와 셸이 적는 글
const CRASHES = {
  SIGILL: { codes: [132, 0xC000001D], said: /EXCEPTION_ILLEGAL_INSTRUCTION|Illegal instruction/ },
  SIGSEGV: { codes: [139, 0xC0000005], said: /EXCEPTION_ACCESS_VIOLATION|Segmentation fault/ },
};

// 블렌더가 죽은 모양에서 까닭과 할 일을 말함. 모르면 빈 글
export function crashHelp(r, platform = process.platform, apple = isAppleChip()) {
  const died = Object.keys(CRASHES).find((k) => r.signal === k || CRASHES[k].codes.includes(r.code) || (r.code !== 0 && CRASHES[k].said.test(r.out + r.err)));
  if (died === 'SIGILL') return '이 CPU 에 없는 명령을 만남. 옛 CPU 이거나 CPU 기능을 가린 가상 머신에서 남. 가상 머신이면 CPU 종류를 호스트와 같게 바꾸고, 블렌더 5.x 이면 4.5 LTS 로 바꿔 봄';
  if (died !== 'SIGSEGV' || platform !== 'darwin') return '';
  return '기본 Metal 장치를 얻지 못했을 수 있음. 샌드박스 안이면 샌드박스 밖에서 다시 부름(Codex 는 승인을 청함)' + (apple ? '. 블렌더 5.3 이상은 그래픽 장치가 없어도 뜸' : '');
}
