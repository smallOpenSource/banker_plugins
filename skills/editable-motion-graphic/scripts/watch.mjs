#!/usr/bin/env node
// watch.mjs: 확인용 페이지를 브라우저 하나로 열어 끝까지 재생하고, 단추를 눌러 다시 재생하며 그림과 사실을 남긴다.
//   node watch.mjs <serve.mjs 가 준 주소> --shots <그림을 둘 폴더>
// 찍은 그림을 한 장(<폴더>/sheet.png)에 모으고, 그 안에 확인 번호를 그린다. 번호는 글로는 내지 않는다. 그림을 연 에이전트만
// 읽을 수 있고, emg.py report 가 같은 셈으로 견준다. 끝까지 재생한 것과 영상이 없어 끝 그림으로 끝난 것의 번호가 다르다.
// 페이지 바탕을 진한 색으로 바꿔 두므로, 그림에서 물건 둘레에 그 색이 보여야 투명한 것이다.
// 브라우저는 chrome-headless-shell 이다. Windows 의 Chrome 과 Edge 는 새 프로필로 뜰 때마다 빈 암호로 로그온해 봐서
// 계정이 잠길 수 있다. chrome-headless-shell 이 없을 때만 전체판을 cdp.mjs 의 답을 써 둔 프로필로 한 번 띄운다.
// 종료 0: 끝까지 봄. 1: 보지 못함. 2: 인자가 틀림. 3: 브라우저가 없거나 Node 가 낮음.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findBrowser, launch, sleep } from './cdp.mjs';

const COLOR = '#7a1fa2';
const WIDE = 1440, HIGH = 1000; // 그래픽이 이 안에 다 들어오게 창을 맞춘다
const SHELL = /^chrome-headless-shell(\.exe)?$|^headless_shell$/;
const isFile = (p) => { try { return statSync(p).isFile(); } catch { return false; } };

/** HyperFrames, Puppeteer, Playwright 가 받아 둔 자리 */
function caches(env, home, platform) {
  const local = { win32: env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), darwin: path.join(home, 'Library', 'Caches') }[platform] || path.join(home, '.cache');
  return [path.join(home, '.cache', 'hyperframes', 'chrome'), path.join(home, '.cache', 'puppeteer', 'chrome-headless-shell'), env.PLAYWRIGHT_BROWSERS_PATH, path.join(local, 'ms-playwright')].filter(Boolean);
}
/** build 가 쓰는 것과 같은 chrome-headless-shell. 없으면 null */
export function headlessShell(env = process.env, home = homedir(), platform = process.platform) {
  const given = [env.HYPERFRAMES_BROWSER_PATH, env.PRODUCER_HEADLESS_SHELL_PATH].find((p) => p && SHELL.test(path.basename(p)) && isFile(p));
  if (given) return path.resolve(given);
  for (const root of caches(env, home, platform)) {
    let names = [];
    try { names = readdirSync(root, { recursive: true }); } catch { continue; } // 그 도구를 쓰지 않는 PC
    const found = names.filter((n) => SHELL.test(path.basename(n))).sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map((n) => path.join(root, n)).find(isFile);
    if (found) return found;
  }
  return null;
}

// 페이지의 스크립트보다 먼저 돈다. 재생 코드의 알림과, 화면에 보인 것(emg-see-*)이 바뀐 차례를 적는다
const RECORD = `{
  const seen = window.__watch = { states: [], views: [] };
  addEventListener('emg:state', (e) => seen.states.push([e.detail.state, e.detail.reason || '', performance.now()]));
  new MutationObserver((rows) => rows.forEach(({ target }) => {
    const view = /emg-see-(\\w+)/.exec(target.className);
    if (view && seen.views.at(-1) !== view[1]) seen.views.push(view[1]);
  })).observe(document, { subtree: true, attributes: true, attributeFilter: ['class'] });
  addEventListener('DOMContentLoaded', () => { document.body.style.background = '${COLOR}'; });
}`;
const LOOK = `(() => {
  const el = document.querySelector('[data-emg]'), film = el && el.querySelector('video'), img = el && el.querySelector('img');
  if (!el || !window.EMG) return null;
  return { ...window.__watch, at: film.currentTime, length: Number(el.dataset.length) || film.duration || 10, ratio: img.getAttribute('height') / img.getAttribute('width') };
})()`;
const BUTTON = `(() => { const b = document.querySelector('[data-emg] .emg-replay'); if (!b || b.hidden) return null; const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;

const over = (seen, from) => seen.states.slice(from).find(([state]) => state === 'ended' || state === 'fallback');
/** 재생 한 번을 지켜본다. from 은 앞서 받은 알림의 수. marks 는 찍을 때(길이에 대한 몫) */
async function follow(page, shot, name, from, marks) {
  const start = Date.now(), left = [...marks];
  let seen = await page.eval(LOOK);
  // 재생 코드가 읽기, 첫 장, 끝을 저마다 시간 안에 끝내므로 이보다 오래 걸리면 재생 코드의 잘못이다
  for (const limit = (seen.length + 40) * 1000; !over(seen, from); seen = await page.eval(LOOK)) {
    if (Date.now() - start > limit) throw new Error(`${name}: ${Math.round(limit / 1000)}초가 지나도 끝나지 않음. 받은 알림: ${seen.states.slice(from).map(([s]) => s).join(', ') || '없음'}`);
    const playing = seen.states.length > from && seen.states.at(-1)[0] === 'playing';
    if (playing && seen.at >= left[0] * seen.length) {
      await shot(`${name}-${marks.length - left.length + 1}`, `${seen.at.toFixed(2)}초쯤`);
      while (left.length && seen.at >= left[0] * seen.length) left.shift();
    } else await sleep(30);
  }
  await sleep(700); // 끝 그림으로 녹아드는 시간
  await shot(`${name}-end`, '끝난 뒤');
  const begin = seen.states[from][2], said = seen.states.slice(from).map(([state, why, at]) => `${state}${why ? `(${why})` : ''} ${((at - begin) / 1000).toFixed(1)}초`);
  return { count: seen.states.length, last: seen.states.at(-1)[0], line: `${name}: ${said.join(', ')}` };
}
async function opened(page, url) {
  await page.goto(url, { wait: false });
  for (const end = Date.now() + 30000; ; await sleep(50)) {
    const seen = await page.eval(LOOK).catch(() => null);
    if (seen) return seen;
    if (Date.now() > end) throw new Error('페이지에 그래픽(data-emg)이나 재생 코드가 없음: ' + url);
  }
}
/** 결과 번호와 본 것(play, still)의 확인 번호. emg.py 의 _seen_code 와 같은 셈 */
export const seenCode = (number, kind) => String(parseInt(createHash('sha256').update(`${number} ${kind}`).digest('hex').slice(0, 8), 16) % 10000).padStart(4, '0');
/** 서버가 주는 결과의 번호. build 가 report.json 에 적어 둔 것 */
async function numberOf(url) {
  try { return (await (await fetch(new URL('report.json', url))).json()).number || ''; } catch { return ''; }
}
/** 찍은 그림을 한 장에 모은다. 글꼴이 없는 PC 에서도 읽히게 글자는 영문과 숫자만 쓴다 */
async function gather(page, shots, code, file) {
  const cells = shots.map((s) => `<figure><img src="data:image/png;base64,${readFileSync(s.file).toString('base64')}"><figcaption>${s.name}</figcaption></figure>`).join('');
  const html = `<!doctype html><meta charset="utf-8"><style>body{margin:16px;background:#fff;color:#000;font:24px sans-serif}h1{margin:0 0 12px;font-size:64px}main{display:grid;grid-template-columns:repeat(2,1fr);gap:12px}figure{margin:0}img{display:block;max-width:100%;max-height:520px}</style><h1>CODE ${code || 'NONE'}</h1><main>${cells}</main>`;
  const high = await page.eval(`(async () => { document.open(); document.write(${JSON.stringify(html)}); document.close(); await Promise.all([...document.images].map((i) => i.decode())); return document.documentElement.scrollHeight; })()`);
  await page.size(WIDE, high);
  await page.shot(file);
}
/** 주소의 그래픽을 끝까지 두 번 본다. 나온 줄들을 돌려준다 */
export async function watch(url, folder, browser) {
  const errors = new Set(), lines = [`브라우저: ${browser}`, `바탕색: ${COLOR}`];
  const note = (method, p) => {
    if (method === 'Runtime.exceptionThrown') errors.add((p.exceptionDetails.exception?.description || p.exceptionDetails.text).split('\n')[0]);
    if (method === 'Log.entryAdded' && p.entry.level === 'error' && !/favicon\.ico/.test(p.entry.url || '')) errors.add(`${p.entry.text} ${p.entry.url || ''}`.trim());
  };
  const b = await launch({ browser, onEvent: note, again: SHELL.test(path.basename(browser)) ? 1 : 0, extraArgs: ['--autoplay-policy=no-user-gesture-required'] });
  try {
    const page = await b.open(null, { width: WIDE, height: HIGH, init: [RECORD], media: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    const { ratio } = await opened(page, url), width = Math.round(Math.min(WIDE, HIGH / ratio));
    page.size = (w, h) => b.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }, page.sessionId);
    await page.size(width, Math.ceil(width * ratio) + 40);
    const shots = [], ends = [];
    const shot = async (name, when) => { const file = path.join(folder, `${name}.png`); await page.shot(file); shots.push({ name, file }); lines.push(`그림: ${file} (${when})`); };
    const first = await follow(page, shot, 'play', 0, [0.1, 0.35, 0.6, 0.85]);
    ends.push(first.last);
    const button = await page.eval(BUTTON);
    lines.push(first.line, button ? '다시 보기 단추: 보임' : '다시 보기 단추: 끝난 뒤에도 보이지 않음');
    if (button) { await page.click(...button); const second = await follow(page, shot, 'replay', first.count, [0.5]); ends.push(second.last); lines.push(second.line); }
    lines.push(`보인 차례: ${(await page.eval('__watch.views')).join(', ')}`, `콘솔 오류: ${[...errors].join(' / ') || '없음'}`);
    const number = await numberOf(url), kind = ends.every((e) => e === 'fallback') ? 'still' : ends.length === 2 && ends.every((e) => e === 'ended') ? 'play' : '';
    const sheet = path.join(folder, 'sheet.png');
    await gather(page, shots, number && kind && seenCode(number, kind), sheet);
    lines.push(`모아 본 그림: ${sheet} (${number && kind ? '확인 번호가 맨 위에 있음' : number ? '재생과 대체가 섞였거나 다시 보기가 되지 않아 확인 번호가 없음' : 'report.json 이 없어 확인 번호가 없음'})`);
    return lines;
  } finally { b.close(); }
}

/** 낮은 Node 에서는 브라우저와 확인 번호를 찾지 못한 채 도므로 먼저 본다. 받아 주지 않는 판이면 그 안내, 아니면 빈 글 */
export function nodeProblem(version = process.versions.node) {
  const [major, minor] = version.split('.').map(Number);
  return major > 18 || (major === 18 && minor >= 17) ? '' : `Node 18.17 이상이 필요함(지금 ${version}). 재생을 보지 못함. motion-graphic-setup 스킬의 1절로 설치함`;
}

async function main([url, flag, folder]) {
  const low = nodeProblem();
  if (low) { console.error(low); return 3; }
  if (!/^https?:\/\//.test(url || '') || flag !== '--shots' || !folder) { console.error('쓰기: node watch.mjs <주소> --shots <폴더>'); return 2; }
  const browser = headlessShell() || findBrowser();
  if (!browser) { console.error('chrome-headless-shell 이 없음. 재생을 보지 못함. 다른 브라우저를 스스로 띄우지 않음'); return 3; }
  mkdirSync(folder, { recursive: true });
  const old = path.join(folder, 'sheet.png');
  if (existsSync(old)) unlinkSync(old); // 이번 재생이 실패하면 앞의 그림을 이번 것으로 읽는다
  console.log((await watch(url, path.resolve(folder), browser)).join('\n'));
  return 0;
}
const ranAs = (p) => { try { return realpathSync(p); } catch { return path.resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error(`재생을 보지 못함: ${e.message}`); process.exitCode = 1; });
}
