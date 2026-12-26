// 도구를 문서대로 깔기만 했을 때 스킬이 스스로 찾는지 봄. 환경 변수는 문서가 주라고 한 것만(부르는 쪽이 정함)
// 쓰기: node find.mjs <blender|vbg> <저장소>. MAC_BLENDER(깐 판), MAC_FFMPEG, MAC_FFMPEG_TEXT(깐 자리), EMG_TEST_PYTHON 을 받음
// 끝 줄 FIND-PASS 또는 FIND-FAIL
import { spawnSync } from 'node:child_process';
import fs from 'node:fs'; import path from 'node:path';
import { pathToFileURL } from 'node:url';

const APP = '/Applications/Blender.app/Contents/MacOS/Blender', [kind, repo] = process.argv.slice(2);
const { MAC_BLENDER, MAC_FFMPEG, MAC_FFMPEG_TEXT, EMG_TEST_PYTHON } = process.env;
let bad = 0;
const see = (what, ok, more = '') => { if (!ok) bad = 1; console.log(`${ok ? 'OK' : 'BAD'} ${what} ${String(more).replace(/\s+/g, ' ').slice(-900)}`); };
const same = (a, b) => { try { return fs.realpathSync(a) === fs.realpathSync(b); } catch { return false; } };
const skill = (...p) => path.join(repo, 'skills', ...p);
function ask(program, args) {
  const r = spawnSync(program, args, { encoding: 'utf8', timeout: 1800000, maxBuffer: 1 << 26 });
  return { code: r.status, out: r.stdout || '', text: `${r.stdout || ''}${r.stderr || ''}${r.error ? r.error.message : ''}${r.signal ? ` 신호 ${r.signal}` : ''}` };
}
const read = (text) => { try { return JSON.parse(text); } catch { return null; } };

function blender() {
  const c = ask(process.execPath, [skill('codebase-video', 'references', 'cbv.mjs'), 'doctor', '--smoke']), said = read(c.out.trim().split('\n').pop()) || {};
  see('codebase-video doctor --smoke: 종료 0', c.code === 0, `종료 ${c.code} ${c.text}`);
  see('codebase-video 가 고른 블렌더', said.blender === APP, said.blender);
  see('codebase-video 가 본 판', said.blenderVersion === MAC_BLENDER && said.testedVersion === true, `${said.blenderVersion}, 돌려 본 판 ${said.testedVersion}`);
  see('codebase-video 가 고른 ffmpeg', same(said.ffmpeg, MAC_FFMPEG), said.ffmpeg);
  const e = ask(EMG_TEST_PYTHON, ['-B', skill('editable-motion-graphic', 'scripts', 'emg.py'), 'doctor', '--json']), rows = read(e.out) || [];
  const row = (name) => rows.find((r) => r.name === name) || {};
  see('editable-motion-graphic doctor: 종료 0', e.code === 0 && rows.length > 0 && rows.every((r) => r.ok), `종료 ${e.code} ${e.text}`);
  see('editable-motion-graphic 이 고른 블렌더', row('blender').path === APP, row('blender').path);
  see('editable-motion-graphic 이 본 판', row('blender').version === MAC_BLENDER && !row('blender').warning, `${row('blender').version} ${row('blender').warning || ''}`);
  see('editable-motion-graphic 이 고른 ffmpeg', same(row('ffmpeg').path, MAC_FFMPEG), row('ffmpeg').path);
}

async function vbg() {
  const { needText, ready } = await import(pathToFileURL(skill('video-build-guide', 'references', 'ffmpeg.mjs')).href);
  for (const [what, pick, want] of [['ffmpeg', ready, MAC_FFMPEG], ['글자를 얹을 ffmpeg', needText, MAC_FFMPEG_TEXT]]) {
    try { const got = pick(); see(`video-build-guide 가 고른 ${what}`, same(got, want), got); } catch (e) { see(`video-build-guide 가 고른 ${what}`, false, `${e.message} ${e.next || ''}`); }
  }
}

try { await { blender, vbg }[kind](); } catch (e) { see('끝까지 돎', false, e.stack); }
console.log(bad ? 'FIND-FAIL' : 'FIND-PASS');
process.exitCode = bad;
