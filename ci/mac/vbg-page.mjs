// video-build-guide 의 작업 페이지를 브라우저 하나로 끝까지 써 봄: 복사, 배치 그림 받기, 올리기, 재생, 완성본, 서버를 끈 뒤. run.mjs 가 부름
// 쓰기: node vbg-page.mjs <엔진> <스킬의 references> <빈 작업 폴더> <결과 이름 앞부분>. PLAYWRIGHT_AT, PLAYWRIGHT_BROWSERS_PATH, MAC_FFMPEG 을 받음. 브라우저는 headless 로만
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const [engine, R, work, out] = process.argv.slice(2);
const [picture, film] = ['p.png', 'f.mp4'].map((n) => path.join(work, n));
spawnSync(process.env.MAC_FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1080x1920:r=24:d=1', '-frames:v', '1', '-y', picture]);
spawnSync(process.env.MAC_FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=720x1280:r=24:d=6', '-f', 'lavfi', '-i', 'sine=d=6', '-shortest', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-y', film]);
const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_AT);
let bad = 0;
const see = (what, ok, more = '') => { if (!ok) bad = 1; console.log(`${ok ? 'OK' : 'BAD'} ${engine} ${what} ${more}`); };
const vbg = (...a) => JSON.parse(spawnSync(process.execPath, [`${R}/vbg.mjs`, ...a], { encoding: 'utf8' }).stdout.trim().split('\n').at(-1));
/** 다른 서비스의 규격과, 풀지 않은 & 가 든 배치 그림. serve 로 연 것과 파일로 연 것을 모두 봄 */
async function flowPage() {
  const two = path.join(work, `w-${engine}`), svg = path.join(two, 'layout', 'boat-layout.svg');
  see('flow: init', vbg('init', '--dir', two, '--spec', 'flow').code === 0);
  fs.writeFileSync(svg, fs.readFileSync(svg, 'utf8').replace('</svg>', '<text>a & b</text></svg>')); see('flow: page', vbg('page', '--dir', two).code === 0);
  const s = spawn(process.execPath, [`${R}/vbg.mjs`, 'serve', '--dir', two], { stdio: ['ignore', 'pipe', 'inherit'] }); process.on('exit', () => s.kill());
  const at = await new Promise((ok) => { let t = ''; s.stdout.on('data', (d) => { t += d; const m = /"url":"([^"]+)"/.exec(t); if (m) ok(m[1]); }); });
  for (const [name, to] of [['serve', at], ['파일', pathToFileURL(path.join(two, 'index.html')).href]]) {
    const p = await context.newPage(); await p.goto(to);
    see(`flow ${name}: 카드 6장`, (await p.locator('.card').count()) === 6, String(await p.locator('.card').count()));
    see(`flow ${name}: Frames 안내가 보임`, await p.getByText('Frames 는 지금 웹에서만 됨').first().isVisible());
    const shot = p.locator('.attach button.shot').first(); await shot.click();
    const told = await p.getByText(/내려받지 못함/).first().waitFor({ timeout: 8000 }).then(() => true, () => false);
    see(`flow ${name}: 깨진 배치 그림이면 "내려받지 못함"`, told); see(`flow ${name}: CSP 위반 0`, (await p.evaluate(() => window.broken.length)) === 0, String(await p.evaluate(() => window.broken)));
    await p.close();
  }
  see('flow: 서버 끄기', vbg('serve', '--dir', two, '--stop').code === 0);
}
const dir = path.join(work, `v-${engine}`);
see('init page', vbg('init', '--dir', dir, '--spec', 'muse').code === 0 && vbg('page', '--dir', dir).code === 0);
const server = spawn(process.execPath, [`${R}/vbg.mjs`, 'serve', '--dir', dir], { stdio: ['ignore', 'pipe', 'inherit'] });
process.on('exit', () => server.kill()); // 도중에 죽어도 서버가 남아 부른 쪽을 붙들지 않게
const url = await new Promise((ok) => { let t = ''; server.stdout.on('data', (d) => { t += d; const m = /"url":"([^"]+)"/.exec(t); if (m) ok(m[1]); }); });
const browser = await pw[engine].launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
if (engine === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
await context.addInitScript(() => { window.broken = []; document.addEventListener('securitypolicyviolation', (e) => window.broken.push(`${e.violatedDirective} ${e.blockedURI}`)); });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(url);
see('제목', (await page.title()).length > 0, await page.title());
const button = page.locator('#boat button', { hasText: '글 복사' }).first();
await button.click();
await page.waitForFunction(() => [...document.querySelectorAll('#boat button')].some((b) => /복사됨|복사 안 됨/.test(b.textContent)));
see('글 복사', (await page.locator('#boat button', { hasText: '복사됨' }).count()) === 1);
const want = await page.locator('#boat pre').first().textContent();
await page.evaluate(() => { const t = Object.assign(document.createElement('textarea'), { id: 'here' }); document.body.append(t); t.focus(); });
await page.keyboard.press('ControlOrMeta+V');
const pasted = await page.locator('#here').inputValue();
see('붙여 넣은 글이 같음', pasted === want, `${pasted.length}/${want.length}`);
await page.evaluate(() => document.getElementById('here').remove());
const shot = page.locator('.attach button.shot').first();
if (await shot.count()) { const [got] = await Promise.all([page.waitForEvent('download'), shot.click()]); const head = fs.readFileSync(await got.path()).subarray(1, 4).toString(); see('배치 그림을 PNG 로 받음', head === 'PNG', got.suggestedFilename()); } else see('배치 그림 단추', false);
await page.locator('#boat input[type=file]').setInputFiles(picture);
await page.locator('#boat .state', { hasText: '1판 올림' }).waitFor({ timeout: 15000 });
see('그림 올리기', true, await page.locator('.count').textContent());
await page.locator('#leave input[type=file]').setInputFiles(film);
await page.locator('#leave .state', { hasText: '1판 올림' }).waitFor({ timeout: 15000 });
await page.waitForFunction(() => /\d초|재생되지 않/.test(document.querySelector('#leave .drop .told').textContent), null, { timeout: 15000 });
see('영상 올리기', true, await page.locator('#leave .drop .told').textContent());
const played = await page.evaluate(async () => { const v = document.querySelector('#leave video'); v.muted = true; try { await v.play(); } catch (e) { return String(e); } for (let i = 0; i < 40 && v.currentTime < 0.5; i += 1) await new Promise((ok) => setTimeout(ok, 200)); return v.currentTime; });
see('영상 재생', played > 0.3, String(played));
fs.copyFileSync(film, path.join(dir, 'out', '완성 #1.mp4')); fs.writeFileSync(path.join(dir, 'out', '완성 #1.json'), '{}');
const shown = await page.locator('#final video').waitFor({ timeout: 20000 }).then(() => true, () => false);
see('완성본이 저절로 보임', shown);
if (shown) { const [got] = await Promise.all([page.waitForEvent('download'), page.locator('#final a', { hasText: '완성본 내려받기' }).click()]); see('완성본 내려받기', fs.statSync(await got.path()).size === fs.statSync(film).size, got.suggestedFilename()); }
await page.screenshot({ path: `${out}.png` });
see('CSP 위반 0', (await page.evaluate(() => window.broken.length)) === 0, String(await page.evaluate(() => window.broken)));
see('서버 끄기', vbg('serve', '--dir', dir, '--stop').code === 0);
const closed = await page.waitForFunction(() => document.body.classList.contains('closed'), null, { timeout: 20000 }).then(() => true, () => false);
see('꺼진 서버를 알림', closed);
see('오류 없음', errors.length === 0, errors.join(' / ').slice(0, 300));
await flowPage();
await browser.close();
console.log(bad ? 'PAGE-FAIL' : 'PAGE-PASS', engine);
process.exit(bad);
