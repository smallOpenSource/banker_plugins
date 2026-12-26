// video-build-guide 의 작업 페이지를 진짜 Safari 로 써 봄: 복사, 올리기, 재생, 완성본, 서버를 끈 뒤, 내려받기. run.mjs 가 부름
// 쓰기: node safari.mjs <스킬의 references> <빈 작업 폴더> <결과 이름 앞부분>. MAC_FFMPEG 을 받음
// Safari 에 든 safaridriver 를 W3C WebDriver 로 부름. 깔 것 없음. 세션을 열지 못하면 SAFARI-UNAVAILABLE 과 까닭을 적고 실패로 끝남
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';

const [R, work, out] = process.argv.slice(2), PORT = 4455, ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';
// Safari 는 앱 샌드박스 안에서 돌아 사람이 고른 파일만 읽음. WebDriver 로 넣은 파일은 고른 것으로 치지 않아 읽지 못하고 올리기가 error 로 끝남(커널 기록: Safari deny file-issue-extension).
// 그래서 올릴 파일은 Safari 의 권한 목록(codesign -d --entitlements)에 있는 ~/Applications 아래에 둠
const apps = path.join(os.homedir(), 'Applications'), hadApps = fs.existsSync(apps);
fs.mkdirSync(apps, { recursive: true });
const readable = fs.mkdtempSync(path.join(apps, 'vbg-safari-'));
process.on('exit', () => { fs.rmSync(readable, { recursive: true, force: true }); if (!hadApps) try { fs.rmdirSync(apps); } catch { /* 다른 것이 들어 있으면 둠 */ } });
const [picture, film, dir] = [path.join(readable, 'p.png'), path.join(readable, 'f.mp4'), path.join(work, '내 영상')];
let bad = 0, session = '';
const see = (what, ok, more = '') => { if (!ok) bad = 1; console.log(`${ok ? 'OK' : 'BAD'} ${what} ${String(more).replace(/\s+/g, ' ').slice(-600)}`); return ok; };
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const run = (program, args) => { const r = spawnSync(program, args, { encoding: 'utf8', timeout: 120000, env: { ...process.env, LANG: 'en_US.UTF-8' } }); return { code: r.status, out: r.stdout || '', text: `${r.stdout || ''}${r.stderr || ''}${r.error ? r.error.message : ''}` }; };
const vbg = (...a) => { const r = run(process.execPath, [path.join(R, 'vbg.mjs'), ...a]); try { return JSON.parse(r.out.trim().split('\n').pop()); } catch { return { code: r.text }; } };

async function call(method, where, body) {
  const r = await fetch(`http://127.0.0.1:${PORT}${where}`, { method, body: body && JSON.stringify(body), headers: body && { 'content-type': 'application/json' }, signal: AbortSignal.timeout(90000) });
  const { value } = await r.json();
  if (!r.ok) throw new Error(`${where}: ${value?.error}: ${value?.message}`);
  return value;
}
const at = (method, where, body) => call(method, `/session/${session}${where}`, body);
const js = (script, ...args) => at('POST', '/execute/sync', { script, args });
const find = async (css) => (await at('POST', '/element', { using: 'css selector', value: css }))[ELEMENT];
/** script 가 참이 될 때까지. 끝내 참이 아니면 마지막 값 */
async function until(script, secs = 20) {
  let last;
  for (const end = Date.now() + secs * 1000; Date.now() < end; await wait(300)) { last = await js(script); if (last) return last; }
  return last;
}

async function open() {
  const on = run('sudo', ['-n', 'safaridriver', '--enable']);
  console.log(`safaridriver --enable: 종료 ${on.code} ${on.text.trim()}`);
  const driver = spawn('safaridriver', ['-p', String(PORT)], { stdio: ['ignore', 'inherit', 'inherit'] });
  driver.on('error', (e) => console.log(`safaridriver: ${e.message}`));
  process.on('exit', () => driver.kill());
  for (let i = 0; ; i += 1) {
    try { await call('GET', '/status'); break; } catch (e) { if (i === 60) throw e; await wait(500); }
  }
  const got = await call('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } });
  session = got.sessionId;
  console.log(`페이지가 숨음(화면 잠김): ${await js('return document.hidden')}`);
  see('세션', session, `Safari ${got.capabilities.browserVersion}, ${got.capabilities.platformName} ${got.capabilities['safari:platformVersion'] || ''}`);
}

async function serve() {
  const s = spawn(process.execPath, [path.join(R, 'vbg.mjs'), 'serve', '--dir', dir], { stdio: ['ignore', 'pipe', 'inherit'] });
  process.on('exit', () => s.kill());
  let said = ''; s.stdout.on('data', (d) => { said += d; });
  for (let i = 0; i < 100 && !/"url":"/.test(said); i += 1) await wait(200);
  await at('POST', '/url', { url: /"url":"([^"]+)"/.exec(said)[1] });
  await js("window.broken = []; document.addEventListener('securitypolicyviolation', (e) => window.broken.push(e.violatedDirective + ' ' + e.blockedURI)); window.addEventListener('error', (e) => window.broken.push(e.message));");
}

async function copy() {
  const want = await js("return document.querySelector('#boat pre').textContent");
  spawnSync('pbcopy', { input: '복사하기 전' });
  await js("[...document.querySelectorAll('#boat button')].find((b) => b.textContent === '글 복사').id = 'copy'");
  await at('POST', `/element/${await find('#copy')}/click`, {});
  see('글 복사', (await until("const t = document.getElementById('copy').textContent; return t !== '글 복사' && t")) === '복사됨');
  const got = run('pbpaste', []).out;
  see('클립보드의 글이 같음', got === want, `${got.length}/${want.length}`);
}

// safaridriver 는 숨은(hidden) 파일 칸에 넣으면 오류 없이 change 를 내지 않음(Safari 27.2, macOS 15 러너). 넣는 동안만 보이게 함. 사람은 '파일 고르기' 단추로 고름
async function upload(id, file) {
  await js(`const n = document.querySelector('#${id} input[type=file]'); n.hidden = false; window.changed = 0; n.addEventListener('change', () => { window.changed += 1; });`);
  await at('POST', `/element/${await find(`#${id} input[type=file]`)}/value`, { text: file });
  console.log(`${id}: change ${await until('return window.changed', 3)}번`);
  await js(`document.querySelector('#${id} input[type=file]').hidden = true;`);
  const state = await until(`const t = document.querySelector('#${id} .state').textContent; return t === '1판 올림' && t`);
  return see(`올리기 ${path.basename(file)}`, state, await js(`return document.querySelector('#${id} .state').textContent + ' ' + document.querySelector('#${id} .drop .told').textContent`));
}

async function play() {
  await at('POST', '/timeouts', { script: 30000 });
  const got = await at('POST', '/execute/async', { args: [], script: `const done = arguments[arguments.length - 1], v = document.querySelector('#leave video'); v.muted = true;
    v.play().then(async () => { for (let i = 0; i < 40 && v.currentTime < 0.5; i += 1) await new Promise((ok) => setTimeout(ok, 200)); done(v.currentTime); }, (e) => done(String(e)));` });
  see('영상 재생', got > 0.3, got);
}

async function download() {
  const at0 = path.join(os.homedir(), 'Downloads'), before = new Set(fs.existsSync(at0) ? fs.readdirSync(at0) : []), size = fs.statSync(film).size;
  // 영상의 크기를 알기 전에 누르면, 자리를 잰 뒤 영상이 커지며 링크가 밀려나 헛누름
  await until("return document.querySelector('#final video').readyState >= 1");
  await js("const a = document.querySelector('#final a'); a.id = 'get'; window.hit = 0; a.addEventListener('click', () => { window.hit += 1; });");
  await at('POST', `/element/${await find('#get')}/click`, {});
  const hit = await until('return window.hit', 3);
  console.log(`내려받기 누름: ${hit}번`);
  if (!hit && await js('return document.hidden')) { console.log('화면이 잠겨 WebDriver 의 누름이 닿지 않음. 스크립트로 누름'); await js("document.getElementById('get').click()"); }
  let news = [];
  for (let i = 0; i < 60; i += 1) { news = fs.existsSync(at0) ? fs.readdirSync(at0).filter((f) => !before.has(f)) : []; if (news.some((f) => fs.statSync(path.join(at0, f)).size === size)) return see('완성본 내려받기', true, news.join()); await wait(500); }
  spawnSync('screencapture', ['-x', `${out}-screen.png`], { timeout: 30000 });
  return see('완성본 내려받기', false, `30초 안에 받지 못함. 허락을 묻는 창이 떠 있을 수 있음. 받는 폴더의 새 파일: ${news.join()}`);
}

async function whole() {
  run(process.env.MAC_FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1080x1920:r=24:d=1', '-frames:v', '1', '-y', picture]);
  run(process.env.MAC_FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=720x1280:r=24:d=6', '-f', 'lavfi', '-i', 'sine=d=6', '-shortest', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-y', film]);
  see('페이지 만들기', vbg('init', '--dir', dir, '--spec', 'muse').code === 0 && vbg('page', '--dir', dir).code === 0);
  await serve();
  see('제목', await at('GET', '/title'), await at('GET', '/title'));
  await copy();
  await upload('boat', picture);
  if (await upload('leave', film)) await play(); else see('영상 재생', false, '올리지 못함');
  fs.copyFileSync(film, path.join(dir, 'out', '완성 #1.mp4')); fs.writeFileSync(path.join(dir, 'out', '완성 #1.json'), '{}');
  see('완성본이 저절로 보임', await until("return Boolean(document.querySelector('#final video'))"));
  fs.writeFileSync(`${out}.png`, Buffer.from(await at('GET', '/screenshot'), 'base64'));
  const broken = await js('return window.broken'); see('오류와 CSP 위반 0', broken.length === 0, broken.join(' / '));
  see('서버 끄기', vbg('serve', '--dir', dir, '--stop').code === 0);
  see('꺼진 서버를 알림', await until("return document.body.classList.contains('closed')"));
  await serve(); // 허락 창이 뜨면 그 뒤로는 부를 수 없을 수 있어 내려받기는 맨 끝에 봄
  await until("return Boolean(document.querySelector('#final video'))");
  await download();
}

try { await open(); } catch (e) { bad = 1; console.log(`SAFARI-UNAVAILABLE ${e.stack}`); }
if (session) {
  try { await whole(); } catch (e) { see('끝까지 돎', false, e.stack); }
  vbg('serve', '--dir', dir, '--stop');
  try { await at('DELETE', ''); } catch (e) { console.log(`세션 닫기: ${e.message}`); }
}
console.log(bad ? 'SAFARI-FAIL' : 'SAFARI-PASS');
process.exit(bad);
