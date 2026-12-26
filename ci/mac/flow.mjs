// 세 스킬을 문서의 명령 그대로 처음부터 끝까지 한 편. run.mjs 가 부름
// 쓰기: node flow.mjs <cbv|emg|vbg> <스킬 폴더> <빈 작업 폴더> <결과 이름 앞부분>
// 스킬의 도구는 스킬이 스스로 찾음(문서가 환경 변수를 주라고 한 Intel Mac 의 ffmpeg 만 부른 쪽이 줌). MAC_FFMPEG 은 재료를 만드는 데만 씀
// '시간' 으로 시작하는 줄이 잰 값. 끝 줄 FLOW-PASS 또는 FLOW-FAIL
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs'; import http from 'node:http'; import path from 'node:path';
import { film } from './cbv-e2e.mjs';

const LIMIT_MS = 3600000, [skill, home, work, out] = process.argv.slice(2);
const S = path.join(home, skill === 'emg' ? 'scripts' : 'references');
let bad = 0;
const see = (what, ok, more = '') => { if (!ok) bad = 1; console.log(`${ok ? 'OK' : 'BAD'} ${what} ${String(more).replace(/\s+/g, ' ').slice(-600)}`); return ok; };
const run = (program, args) => { const t0 = Date.now(), r = spawnSync(program, args, { encoding: 'utf8', timeout: LIMIT_MS, windowsHide: true, cwd: work, maxBuffer: 1 << 28 }); return { code: r.status, text: `${r.stdout || ''}${r.stderr || ''}${r.error ? r.error.message : ''}`, stdout: r.stdout || '', secs: (Date.now() - t0) / 1000 }; };
const ffmpeg = (...a) => { const r = run(process.env.MAC_FFMPEG, ['-v', 'error', '-y', ...a]); if (r.code) see('재료 만들기', false, r.text); };
/** 결과를 기록 폴더에 남김. 없거나 비었으면 false */
const keep = (file, name) => { if (!fs.existsSync(file) || !fs.statSync(file).size) return false; fs.copyFileSync(file, `${out}-${name}`); return true; };
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

function cbv() {
  for (const s of film(home, work)) see(s.name, s.pass, s.detail);
  const dir = path.join(work, '작은 영상');
  for (const [from, to] of [['영상.mp4', 'film.mp4'], ['영상.png', 'poster.png'], ['영상-sheet.png', 'sheet.png']]) see(`결과 ${to}`, keep(path.join(dir, from), to));
}

function emg() {
  const dir = path.join(work, '내 그래픽'), html = path.join(dir, 'screens', 'main', 'index.html'), config = path.join(dir, 'project.json');
  const step = (name, args, want = 0) => { const r = run(process.env.EMG_TEST_PYTHON, ['-B', path.join(S, 'emg.py'), ...args]); see(`${name}: 종료 ${want}`, r.code === want, `종료 ${r.code}, ${r.secs.toFixed(1)}초 ${r.text}`); return r; };
  const report = () => JSON.parse(fs.readFileSync(path.join(dir, 'out', 'report.json'), 'utf8'));
  const drawn = () => { const r = report(); return { layers: Object.values(r.layers).reduce((n, l) => n + (l.new || 0), 0), screens: Object.values(r.screens).filter((s) => s.new).length }; };
  const doctor = step('doctor', ['doctor']);
  for (const line of doctor.text.trim().split('\n')) console.log('   ' + line);
  const smoke = step('doctor --smoke', ['doctor', '--smoke']);
  step('init', ['init', dir]);
  step('init 을 다시', ['init', dir], 2);
  const draft = step('draft', ['draft', dir]), plan = step('build --plan', ['build', dir, '--plan']), build = step('build', ['build', dir]);
  if (bad) return;
  for (const f of ['film.webm', 'first.webp', 'last.webp', 'player.js', 'player.css', 'index.html']) see(`out/${f}`, fs.existsSync(path.join(dir, 'out', f)) && fs.statSync(path.join(dir, 'out', f)).size > 500);
  see('영상의 장 수', report().film.frames === 136, report().film.frames);
  fs.copyFileSync(path.join(dir, 'out', 'report.json'), out + '-report.json');
  for (const f of ['cache/middle.png', 'out/last.webp', 'out/film.webm']) keep(path.join(dir, f), path.basename(f));
  const again = step('그대로 다시 build', ['build', dir]);
  see('새로 그린 것 없음', again.text.includes('바뀐 것이 없어 결과를 그대로 둠')); // 이때 report.json 은 앞 실행의 것
  fs.writeFileSync(html, fs.readFileSync(html, 'utf8').replace('이번 주 걸음', '지난주 걸음'));
  const text = step('글자를 고쳐 build', ['build', dir]);
  see('화면만 새로 그림', !drawn().layers && drawn().screens === 1, JSON.stringify(drawn()));
  fs.writeFileSync(config, fs.readFileSync(config, 'utf8').replace('#e2574c', '#3aa07a'));
  const color = step('색을 고쳐 build', ['build', dir]);
  see('입체 층만 새로 그림', drawn().layers > 0 && !drawn().screens, JSON.stringify(drawn()));
  console.log(`시간 smoke ${smoke.secs.toFixed(0)}초, draft ${draft.secs.toFixed(0)}초, 첫 build ${build.secs.toFixed(0)}초, 그대로 ${again.secs.toFixed(0)}초, 글자 ${text.secs.toFixed(0)}초, 색 ${color.secs.toFixed(0)}초`);
  console.log(`   어림: ${plan.text.trim().split('\n').slice(-3).join(' / ')}`);
}

const EDITS = { segments: [{ id: 'leave', slot: 'leave', use: 1, end: 3, fade: 0.5, text: undefined }, { id: 'arrive', slot: 'arrive', use: 1, start: 1, end: 4 }], narration: [], music: null, output: { loudness: -16, peak: -1 } };
const get = (url) => new Promise((ok) => { http.get(url, (r) => { r.resume(); r.on('end', () => ok(r.statusCode)); }).on('error', (e) => ok(e.message)); });
async function vbg() {
  const tool = path.join(S, 'vbg.mjs'), dir = path.join(work, '내 영상 커피');
  const step = (name, args, want = 0) => {
    const r = run(process.execPath, [tool, name, ...args]); let last = {};
    try { last = JSON.parse(r.stdout.trim().split('\n').pop()); } catch (e) { last = { code: `JSON 이 아님 ${e.message}` }; }
    see(`${name} ${args.slice(2).join(' ').slice(0, 60)}: 종료 ${want}`, r.code === want && last.code === want, `종료 ${r.code}, ${r.secs.toFixed(1)}초 ${r.text}`); return { ...r, last };
  };
  const D = ['--dir', dir];
  step('init', [...D, '--spec', 'muse,flow']); step('check', D); step('page', D);
  const server = spawn(process.execPath, [tool, 'serve', ...D], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }), gone = new Promise((ok) => { server.on('close', ok); });
  let said = ''; server.stdout.on('data', (d) => { said += d; });
  for (let i = 0; i < 100 && !/"url":"/.test(said); i += 1) await wait(200);
  const url = (/"url":"([^"]+)"/.exec(said) || [])[1];
  see('serve 의 페이지', url && (await get(url)) === 200, url || said);
  for (const n of ['a', 'b']) ffmpeg('-f', 'lavfi', '-i', 'testsrc2=s=1080x1920:r=24:d=8', '-f', 'lavfi', '-i', 'anoisesrc=color=pink:a=0.1:d=8', '-shortest', '-pix_fmt', 'yuv420p', path.join(work, `${n}.mp4`));
  step('add', [...D, '--slot', 'leave', '--file', path.join(work, 'a.mp4')]); step('add', [...D, '--slot', 'arrive', '--file', path.join(work, 'b.mp4')]);
  step('status', D); const inspect = step('inspect', [...D, '--slot', 'leave']);
  fs.writeFileSync(path.join(dir, 'edits.json'), JSON.stringify(EDITS));
  const edit = step('edit', [...D, '--segment', 'leave']), merge = step('merge', D), twice = step('merge', D);
  see('완성본이 둘', merge.last.file !== twice.last.file && fs.readdirSync(path.join(dir, 'out')).filter((f) => f.endsWith('.mp4')).length === 2, fs.readdirSync(path.join(dir, 'out')).join());
  // 글자를 얹음: brew 의 ffmpeg 에는 drawtext 가 없어, ffmpeg 를 정해 주지 않은 Apple Silicon 에서는 스킬이 ffmpeg-full 을 스스로 찾아야 됨
  fs.writeFileSync(path.join(dir, 'edits.json'), JSON.stringify({ ...EDITS, segments: EDITS.segments.map((x) => ({ ...x, text: [{ words: '모닝커피' }] })) }));
  const worded = step('merge', [...D, '--out', path.join(work, '글자.mp4')]);
  if (worded.last.file) keep(worded.last.file, 'text.mp4');
  fs.writeFileSync(path.join(dir, 'edits.json'), JSON.stringify(EDITS));
  if (merge.last.file) keep(merge.last.file, 'merged.mp4');
  if (merge.last.sheet) keep(merge.last.sheet.file, 'sheet.jpg');
  step('serve', [...D, '--stop']);
  see('서버가 끝남', (await Promise.race([gone, wait(5000).then(() => '남음')])) !== '남음');
  step('merge', ['--dir', dir, '--out', '/없음/x/out.mp4'], 5);
  console.log(`시간 inspect ${inspect.secs.toFixed(1)}초, edit ${edit.secs.toFixed(1)}초, merge ${merge.secs.toFixed(1)}초`);
}

(async () => {
  console.log(`node ${process.versions.node} ${skill}`);
  try { await { cbv, emg, vbg }[skill](); } catch (e) { see('끝까지 돎', false, e.stack); }
  console.log(bad ? 'FLOW-FAIL' : 'FLOW-PASS');
  process.exit(bad);
})();
