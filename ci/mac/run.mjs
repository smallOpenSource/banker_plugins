// GitHub 의 Mac 러너에서 영상 스킬 셋을 단계로 나눠 돌림. 단계 하나가 실패해도 끝까지 감. 통과인지는 judge.mjs 가 따로 정함
// 쓰기: node run.mjs <blender|vbg|safari|office|fast> [--only 단계,...]
//   받음: MAC_OUT(결과 폴더), MAC_FFMPEG, MAC_FFMPEG_TEXT, MAC_BLENDER(깐 블렌더의 판), PY311, PY315, NODE26, MAC_TOOLS. 도구는 provision.sh 가 깖
// 결과: $MAC_OUT/results.jsonl(첫 줄은 러너와 Node, 다음은 단계마다 한 줄), <단계>.log, <단계>.tap, 만든 그림과 영상
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), REPO = path.resolve(HERE, '..', '..');
const { MAC_OUT, MAC_FFMPEG = '', MAC_FFMPEG_TEXT = '', MAC_TOOLS = '', PY311 = '', PY315 = '', NODE26 = '' } = process.env;
const ARM = process.arch === 'arm64', APP = '/Applications/Blender.app/Contents/MacOS/Blender';
const SKILL = { cbv: 'skills/codebase-video', emg: 'skills/editable-motion-graphic', vbg: 'skills/video-build-guide' };
const LIGHT = 'Cli\\.|Comp\\.|Fake\\.|Hyper\\.|Result\\.|Smoke\\.'; // 블렌더와 브라우저를 쓰지 않는 묶음
const LIMIT_S = 2700;
const CLEAN_REPO = path.join(MAC_TOOLS, 'repo', 'banker'); // provision.sh 가 만든, 시험 도구를 뺀 사본. fast 만 씀

// ---------- 환경 ----------

// 사용자의 PC 처럼: 러너만의 변수와 Node 의 선택 사항은 넘기지 않음
const CLEAN = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CI|GITHUB_.*|RUNNER_.*|ACTIONS_.*|NODE_OPTIONS|PYTHONPATH|XDG_.*)$/.test(k)));
const PROBE = path.join(path.dirname(MAC_FFMPEG), 'ffprobe');
// 문서가 주라고 한 것만. Apple Silicon 은 아무것도 주지 않고, Intel 은 정적 빌드의 자리를 줌
const GUIDE = { EMG_TEST_PYTHON: PY311, ...(ARM ? {} : { CODEBASE_VIDEO_FFMPEG: MAC_FFMPEG, EMG_FFMPEG: MAC_FFMPEG, FFMPEG_PATH: MAC_FFMPEG }) };
// 저장소의 시험이 도구를 못 찾으면 건너뛰지 않고 실패하게 함
const cbvEnv = { CODEBASE_VIDEO_BLENDER: APP, CODEBASE_VIDEO_FFMPEG: MAC_FFMPEG, CODEBASE_VIDEO_REQUIRE_BLENDER: '1', CBV_WANT: process.env.MAC_BLENDER, PYTHON: PY311 };
const emgEnv = (python = PY311) => ({ EMG_TEST_PYTHON: python, PYTHON: python, EMG_TEST_ALL: '1', EMG_REQUIRE_TOOLS: '1', EMG_TEST_ENGINES: 'chromium,firefox', EMG_BLENDER: APP, EMG_HYPERFRAMES: onPath('hyperframes'), EMG_FFMPEG: MAC_FFMPEG, EMG_FFPROBE: PROBE });
const vbgEnv = (ffmpeg) => ({ VBG_REQUIRE_FFMPEG: '1', FFMPEG_PATH: ffmpeg });
const fastEnv = () => ({ BANKER_TEST_PS: onPath('pwsh'), INTRO_E2E: '1', INTRO_E2E_ENGINES: 'firefox,webkit', SINGLE_MOCKUP_REQUIRE_BROWSER: '1', A4P_REQUIRE_BUILDERS: '1', A4P_PYTHON: PY311, TRANSFER_STRING_REAL_CLIPBOARD: '1', CINETIC_TEST_PYTHON: PY311, CINETIC_TEST_FFMPEG: path.dirname(onPath('ffmpeg')), CINETIC_TEST_BROWSER: process.env.PLAYWRIGHT_BROWSERS_PATH, FFMPEG_PATH: onPath('ffmpeg'),
  BANKER_PLANTUML_JAR: path.join(MAC_TOOLS, 'plantuml.jar'), BANKER_OMX_DIR: path.join(MAC_TOOLS, 'omx', 'node_modules', 'oh-my-codex'), BUILD_TESTBOX_PLAYWRIGHT_DIR: path.join(MAC_TOOLS, 'pw'), TEAMWORK_FIXTURE_ROOT: folder(path.join(MAC_TOOLS, 'teamwork'), 0o700) });

function folder(dir, mode = 0o755) { fs.mkdirSync(dir, { recursive: true, mode }); return dir; }
function onPath(name) { return (process.env.PATH || '').split(path.delimiter).map((d) => path.join(d, name)).find((f) => fs.existsSync(f)) || name; }

// ---------- 단계 ----------

const testsIn = (repo, dir) => fs.readdirSync(path.join(repo, dir)).filter((n) => n.endsWith('.test.mjs') && n !== 'test-kit.test.mjs').map((n) => path.join(repo, dir, n));
/** 시험 파일을 node:test 로. hangul 이면 저장소 전체와 임시 폴더를 한글과 빈칸이 든 자리에 둠 */
const tap = (name, dir, env, more = {}) => ({ name, env, ...more, args: (c) => ['--test', '--test-concurrency=1', ...(more.pattern ? [`--test-name-pattern=${more.pattern}`] : []), '--test-reporter=tap', `--test-reporter-destination=${c.out}.tap`, ...testsIn(c.repo, dir)] });
const flow = (skill) => ({ name: `${skill === 'cbv' ? 'cbv-film' : `${skill}-flow`}`, env: GUIDE, args: (c) => [path.join(HERE, 'flow.mjs'), skill, path.join(REPO, SKILL[skill]), c.work, c.out] });
const page = (engine) => ({ name: `vbg-page-${engine}`, env: {}, args: (c) => [path.join(HERE, 'vbg-page.mjs'), engine, path.join(REPO, SKILL.vbg, 'references'), c.work, c.out] });
const find = (kind) => ({ name: `find-${kind}`, env: GUIDE, args: () => [path.join(HERE, 'find.mjs'), kind, REPO] });

function fastFiles() {
  const r = spawnSync(process.execPath, [path.join(CLEAN_REPO, 'scripts', 'test-files.mjs'), 'fast', CLEAN_REPO], { encoding: 'utf8' });
  const all = r.stdout.split('\n').filter(Boolean), mine = all.filter((f) => !Object.values(SKILL).some((s) => f.startsWith(`${s}/`)));
  if (r.status || !mine.length || mine.length === all.length) throw new Error(`빠른 묶음의 목록이 이상함: 종료 ${r.status}, ${all.length}개 ${r.stderr}`);
  return mine;
}

const LISTS = {
  blender: () => [
    { name: 'device', env: {}, program: APP, args: () => ['--background', '--factory-startup', '--python-exit-code', '3', '--python-expr', 'print("DEVICE-PASS")'] },
    find('blender'), flow('cbv'),
    tap('cbv-unit', `${SKILL.cbv}/references`, cbvEnv),
    { name: 'cbv-table', env: cbvEnv, args: (c) => [path.join(HERE, 'cbv-table.mjs'), path.join(REPO, SKILL.cbv), c.work, `${c.out}.tap`] },
    tap('emg-unit', `${SKILL.emg}/scripts`, emgEnv()),
    tap('emg-unit-hangul', `${SKILL.emg}/scripts`, emgEnv(), { hangul: true }),
    tap('emg-light', `${SKILL.emg}/scripts`, emgEnv(PY315), { node: NODE26, pattern: LIGHT }),
    { name: 'policy', env: { PYTHON: PY311 }, args: (c) => ['--test', '--test-reporter=tap', `--test-reporter-destination=${c.out}.tap`, path.join(REPO, 'scripts', 'blender-policy.test.mjs')] },
    flow('emg'),
  ],
  vbg: () => [
    find('vbg'),
    tap('vbg-unit-text', `${SKILL.vbg}/references`, vbgEnv(MAC_FFMPEG_TEXT)),
    ...(ARM ? [tap('vbg-unit-plain', `${SKILL.vbg}/references`, vbgEnv(MAC_FFMPEG))] : []), // brew install ffmpeg 만 깐 사람
    tap('vbg-unit-hangul', `${SKILL.vbg}/references`, vbgEnv(MAC_FFMPEG_TEXT), { hangul: true }),
    flow('vbg'), page('chromium'), page('firefox'),
  ],
  safari: () => [{ name: 'safari', env: {}, args: (c) => [path.join(HERE, 'safari.mjs'), path.join(REPO, SKILL.vbg, 'references'), c.work, c.out] }],
  office: () => [{ name: 'office', env: {}, program: '/bin/bash', args: (c) => [path.join(HERE, 'office.sh'), path.join(REPO, 'skills/vertical-pptx-setup'), c.work] }],
  fast: () => {
    const files = fastFiles(), env = fastEnv(), at = (c) => ['--test-reporter=tap', `--test-reporter-destination=${c.out}.tap`];
    return [
      { name: 'fast', env, cwd: CLEAN_REPO, ownTmp: true, limit: 5400, files, args: (c) => ['--test', ...at(c), `--test-reporter=${pathToFileURL(path.join(HERE, 'files-reporter.mjs')).href}`, `--test-reporter-destination=${c.out}.files.jsonl`, ...files] },
      // 소켓 경로는 104 바이트까지라 기본 TMPDIR 에서 건너뛰는 시험이 있음. 짧은 임시 폴더로 한 번 더
      { name: 'omc-short', env, cwd: CLEAN_REPO, args: (c) => ['--test', ...at(c), 'skills/omc-patch/scripts/omc-patch.test.mjs'] },
      { name: 'smoke', env: {}, cwd: CLEAN_REPO, ownTmp: true, args: () => ['scripts/smoke-test.js'] },
    ];
  },
};

// ---------- 돌리기 ----------

/** 단계의 자리. 임시 폴더는 짧은 /tmp 밑에 두고 단계가 끝나면 지움 */
function placeOf(root, step) {
  const dir = path.join(root, step.hangul ? '한글 자리' : step.name), place = { dir, repo: REPO, out: path.join(MAC_OUT, step.name) };
  if (step.hangul) {
    place.repo = folder(path.join(dir, '내 저장소'));
    const r = spawnSync('/bin/sh', ['-c', 'git -C "$0" archive HEAD | tar -xf - -C "$1"', REPO, place.repo]);
    if (r.status || !fs.existsSync(path.join(place.repo, 'README.md'))) throw new Error(`저장소를 옮기지 못함: ${r.stderr}`);
  }
  return { ...place, tmp: folder(path.join(dir, step.hangul ? '임시 폴더' : 'tmp')), work: folder(path.join(dir, step.hangul ? '작업' : 'work')) };
}

const alive = (pid) => { try { process.kill(-pid, 0); return true; } catch { return false; } };
const stop = (pid, signal) => { try { process.kill(-pid, signal); } catch { /* 이미 끝남 */ } };
/** 프로세스 묶음으로 돌리고, 상한을 넘으면 묶음째 끝냄. 끝난 뒤 남은 것도 끝냄 */
function launch(program, args, { env, cwd, log, limit }) {
  return new Promise((done) => {
    const fd = fs.openSync(log, 'w'), child = spawn(program, args, { env, cwd, stdio: ['ignore', fd, fd], detached: true });
    let timedOut = false, error;
    const timer = setTimeout(() => { timedOut = true; stop(child.pid, 'SIGTERM'); setTimeout(() => stop(child.pid, 'SIGKILL'), 10000); }, limit * 1000);
    child.on('error', (e) => { error = e.message; fs.writeSync(fd, `${e.message}\n`); });
    child.on('close', (code, signal) => {
      clearTimeout(timer); fs.closeSync(fd);
      const left = child.pid !== undefined && alive(child.pid);
      if (left) stop(child.pid, 'SIGKILL');
      done({ code, signal, timedOut, left, ...(error ? { error } : {}) });
    });
  });
}

const tail = (file, n) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').slice(-n).join('\n') : '');
async function runStep(root, step) {
  const t0 = Date.now(), place = placeOf(root, step), node = step.node || process.execPath;
  const env = { ...CLEAN, PATH: path.dirname(node) + path.delimiter + CLEAN.PATH, ...(step.ownTmp ? {} : { TMPDIR: place.tmp, TEMP: place.tmp, TMP: place.tmp }), ...step.env };
  const got = await launch(step.program || node, step.args(place), { env, cwd: step.cwd || place.work, log: `${place.out}.log`, limit: step.limit || LIMIT_S });
  await fs.promises.rm(place.dir, { recursive: true, force: true, maxRetries: 5 }).catch((e) => console.log(`임시 폴더를 지우지 못함: ${e.message}`));
  return { step: step.name, secs: Math.round((Date.now() - t0) / 1000), ...got, ...(step.files ? { files: step.files } : {}) };
}

async function main([kind, flag, picked]) {
  if (!Object.hasOwn(LISTS, kind ?? '') || !MAC_OUT || (flag && !(flag === '--only' && picked))) { console.error('쓰기: MAC_OUT=<폴더> node run.mjs <blender|vbg|safari|office|fast> [--only 단계,...]'); return 2; }
  const only = picked?.split(','), list = LISTS[kind]().filter((s) => !only || only.includes(s.name));
  const root = fs.mkdtempSync(path.join(fs.realpathSync('/tmp'), 'mac-')), results = path.join(folder(MAC_OUT), 'results.jsonl');
  fs.writeFileSync(results, `${JSON.stringify({ kind, arch: process.arch, os: os.release(), node: process.versions.node })}\n`);
  for (const step of list) {
    console.log(`::group::${step.name}`);
    let row;
    try { row = await runStep(root, step); } catch (e) { row = { step: step.name, code: null, error: e.message }; }
    fs.appendFileSync(results, `${JSON.stringify(row)}\n`);
    console.log(`${tail(path.join(MAC_OUT, `${step.name}.log`), 60)}\n::endgroup::\n${step.name}: 끝 코드 ${row.code}${row.signal ? `, 신호 ${row.signal}` : ''}${row.timedOut ? ', 상한을 넘김' : ''}${row.error ? `, ${row.error}` : ''}, ${row.secs ?? 0}초`);
  }
  fs.rmSync(root, { recursive: true, force: true });
  return 0;
}
process.exitCode = await main(process.argv.slice(2));
