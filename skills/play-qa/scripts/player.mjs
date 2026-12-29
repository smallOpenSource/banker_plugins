// player.mjs - 브라우저를 띄워 게임을 새로 열고, 조작 하나를 넣으며 화면을 찍음
// 브라우저는 cdp.mjs 가 찾아 띄움(Chrome, Edge, Chromium, playwright 가 받은 Chromium). playwright 꾸러미는 쓰지 않음
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { findBrowser, launch, sleep } from './cdp.mjs';
import * as lens from './lens.mjs';
import * as measure from './measure.mjs';

const REPLY_MS = 45000; // 명령 하나의 답을 기다리는 상한. 붐비는 PC 에서는 화면 한 장에도 몇 초가 걸림
const HANG_MS = 25000;  // 조작 뒤 화면이 이만큼 답하지 않으면 게임이 멈췄는지 물어봄
const LEFT_MS = 10000;  // 다른 주소로 옮겨 간 뒤의 화면 한 장을 기다리는 상한
const LIKE = 0.03;      // 처음 화면과 이만큼까지 달라도 같은 화면으로 봄
const FLAGS = ['--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  '--disable-features=OverscrollHistoryNavigation']; // 오른쪽으로 끌면 손짓 뒤로 가기로 게임을 떠나 빈 화면이 됨
/** 새 문서마다 페이지의 스크립트보다 먼저 돎. 화면 끝을 넘겨 끌면 화면 전체가 끌려갔다 돌아오는 동작(macOS 는 늘 켜져 있음)을 끔. 게임이 답해 바뀐 것으로 재기 때문임.
 * 맨 위 문서의 html 만 듣고, 안쪽 프레임에 넣으면 바깥 페이지로 이어지는 스크롤이 막힘. 스타일 시트 객체라 페이지의 CSP 에 막히지 않음 */
const HOLD = `if (window.top === window) { const s = new CSSStyleSheet(); s.replaceSync('html { overscroll-behavior: none !important }'); document.adoptedStyleSheets = [...document.adoptedStyleSheets, s]; }`;
export const DEVICES = { phone: { name: '휴대폰', width: 720, height: 1280, touch: true }, pc: { name: 'PC', width: 1280, height: 800, touch: false } };

const now = () => Date.now();
const source = (mod) => Object.entries(mod).map(([name, v]) => (typeof v === 'function' ? v.toString() : 'const ' + name + ' = ' + JSON.stringify(v) + ';')).join('\n');

// ---------- 조작 ----------

const NAMED = {
  Space: [' ', 32, ' '], Enter: ['Enter', 13, '\r'], Escape: ['Escape', 27], Tab: ['Tab', 9], Backspace: ['Backspace', 8],
  ArrowLeft: ['ArrowLeft', 37], ArrowUp: ['ArrowUp', 38], ArrowRight: ['ArrowRight', 39], ArrowDown: ['ArrowDown', 40],
  ShiftLeft: ['Shift', 16], ControlLeft: ['Control', 17], AltLeft: ['Alt', 18]
};
/** 키 이름(KeyboardEvent.code)을 넣을 값으로. 모르면 null */
export function keyOf(code) {
  if (Object.hasOwn(NAMED, code)) { const [key, vk, text] = NAMED[code]; return { code, key, vk, text }; }
  const letter = /^Key([A-Z])$/.exec(code), digit = /^Digit(\d)$/.exec(code);
  if (letter) return { code, key: letter[1].toLowerCase(), vk: letter[1].charCodeAt(0), text: letter[1].toLowerCase() };
  return digit ? { code, key: digit[1], vk: digit[1].charCodeAt(0), text: digit[1] } : null;
}
async function pressKey(page, code, ms) {
  const k = keyOf(code), down = { key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, text: k.text };
  const start = now();
  await page.send('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', ...down });
  await sleep(Math.min(ms, 500));
  // 실제 키보드는 0.5초 뒤부터 누름을 되풀이해 보냄
  while (now() - start < ms) { await page.send('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', autoRepeat: true, ...down }); await sleep(45); }
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k.key, code: k.code, windowsVirtualKeyCode: k.vk });
}
function pointer(page, type, [x, y]) {
  if (page.device.touch) return page.send('Input.dispatchTouchEvent', { type: { down: 'touchStart', move: 'touchMove', up: 'touchEnd' }[type], touchPoints: type === 'up' ? [] : [{ x, y }] });
  return page.send('Input.dispatchMouseEvent', { type: { down: 'mousePressed', move: 'mouseMoved', up: 'mouseReleased' }[type], x, y, button: 'left', buttons: type === 'up' ? 0 : 1, clickCount: 1 });
}
async function tap(page, at, ms) {
  if (!page.device.touch) await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at[0], y: at[1] });
  await pointer(page, 'down', at);
  await sleep(ms);
  await pointer(page, 'up', at);
}
async function drag(page, points, ms) {
  if (!page.device.touch) await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: points[0][0], y: points[0][1] });
  await pointer(page, 'down', points[0]);
  await sleep(80);
  const start = now(), legs = points.length - 1;
  for (let t = 0; t < 1;) {
    t = Math.min(1, (now() - start) / ms);
    const leg = Math.min(legs - 1, Math.floor(t * legs)), part = t * legs - leg, [a, b] = [points[leg], points[leg + 1]];
    await pointer(page, 'move', [a[0] + (b[0] - a[0]) * part, a[1] + (b[1] - a[1]) * part]);
    await sleep(16);
  }
  await sleep(120);
  await pointer(page, 'up', points[legs]);
}
const LENGTH = { tap: 250, drag: 700, key: 800, wait: 1000 };
export const kindOf = (act) => ['tap', 'drag', 'key', 'wait', 'play'].find((k) => Object.hasOwn(act, k));
export const lengthOf = (act) => act.ms || (typeof act.wait === 'number' ? act.wait : 0) || LENGTH[kindOf(act)];
export async function perform(page, act) {
  const kind = kindOf(act), ms = lengthOf(act);
  if (kind === 'tap') return tap(page, act.tap, ms);
  if (kind === 'drag') return drag(page, act.drag, ms);
  if (kind === 'key') return pressKey(page, act.key, ms);
  return sleep(ms);
}

// ---------- 브라우저와 페이지 ----------

/** cdp.mjs 가 찾는 브라우저. 없으면 playwright 가 받은 headless shell(--only-shell 로 설치한 PC). 그것도 없으면 null */
export function browserPath() {
  const found = findBrowser(), home = homedir(), { env, platform } = process;
  if (found || env.CHROME) return found;
  const cache = platform === 'win32' ? env.LOCALAPPDATA || path.join(home, 'AppData', 'Local') : platform === 'darwin' ? path.join(home, 'Library', 'Caches') : env.XDG_CACHE_HOME || path.join(home, '.cache');
  for (const root of [env.PLAYWRIGHT_BROWSERS_PATH, path.join(cache, 'ms-playwright')].filter((r) => r && existsSync(r))) {
    for (const shell of readdirSync(root).filter((n) => n.startsWith('chromium_headless_shell-')).sort().reverse()) {
      for (const part of readdirSync(path.join(root, shell))) {
        const file = ['chrome-headless-shell', 'chrome-headless-shell.exe', 'headless_shell'].map((n) => path.join(root, shell, part, n)).find((f) => existsSync(f));
        if (file) return file;
      }
    }
  }
  return null;
}

function noteError(errors, method, p) {
  const text = method === 'Runtime.exceptionThrown' ? (p.exceptionDetails.exception?.description || p.exceptionDetails.text).split('\n')[0]
    : method === 'Log.entryAdded' && p.entry.level === 'error' ? p.entry.text + (p.entry.url ? ' ' + p.entry.url : '')
      : method === 'Runtime.consoleAPICalled' && p.type === 'error' ? p.args.map((a) => a.value ?? a.description ?? '').join(' ') : '';
  if (text && !/favicon\.ico/.test(text)) errors.add(text.slice(0, 200));
}
/** { errors, ask(함수 이름, 인자…), openPage(기기, 주소), close() }. more 는 시험이 더하는 실행 인자 */
export async function openBrowser(more = []) {
  const errors = new Set(), pages = new Set();
  const b = await launch({ browser: browserPath(), extraArgs: [...FLAGS, ...more], onEvent: (method, params, sessionId) => {
    if (!pages.has(sessionId)) return;
    if (method === 'Page.javascriptDialogOpening') b.send('Page.handleJavaScriptDialog', { accept: true }, sessionId, REPLY_MS).catch(() => {});
    else noteError(errors, method, params);
  } });
  let tab;
  try {
    tab = await b.open(null, { width: 800, height: 600 });
    await tab.eval(source(measure) + '\n' + source(lens) + '\n1');
  } catch (e) {
    try { b.close(); } catch { /* 처음 오류를 알림 */ } // 닫지 않으면 떠 있는 브라우저 때문에 명령이 끝나지 않음
    throw e;
  }
  const ask = (name, ...args) => tab.eval(name + '(' + args.map((a) => (a === undefined ? 'undefined' : JSON.stringify(a))).join(', ') + ')', REPLY_MS);
  return { errors, ask, openPage: (device, url) => openPage(b, pages, device, url), close: b.close, browser: b.browser };
}
// 주소를 옮기는 동안에는 페이지가 바뀌는 중이라 잠깐 찍히지 않음
async function shoot(send, ms) {
  for (const until = now() + 10000; ;) {
    try { return (await send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true }, ms)).data; } catch (e) {
      if (!/active page/.test(e.message) || now() > until) throw e;
      await sleep(100);
    }
  }
}
/** 게임 페이지 안에서 돎. 그 자리가 보이는 캔버스 모두의 밖이고, 캔버스를 품은 바탕 말고는 아무것도 없음. 캔버스가 없는 게임은 늘 안 */
function offCanvas(x, y) {
  const boxes = [...document.querySelectorAll('canvas')].map((c) => [c, c.getBoundingClientRect()]).filter(([c, b]) => b.width > 1 && b.height > 1 && getComputedStyle(c).visibility !== 'hidden');
  if (!boxes.length || boxes.some(([, b]) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom)) return false;
  const hit = document.elementFromPoint(x, y);
  return !hit || boxes.some(([c]) => hit.contains(c));
}
async function openPage(b, pages, deviceName, url) {
  const device = DEVICES[deviceName], root = (m, p) => b.send(m, p, undefined, REPLY_MS);
  const { browserContextId } = await root('Target.createBrowserContext', {});
  const { targetId } = await root('Target.createTarget', { url: 'about:blank', browserContextId, newWindow: true });
  const { sessionId } = await root('Target.attachToTarget', { targetId, flatten: true });
  const send = (m, p = {}, ms = REPLY_MS) => b.send(m, p, sessionId, ms);
  pages.add(sessionId);
  for (const domain of ['Runtime', 'Page', 'Log']) await send(domain + '.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: HOLD });
  await send('Emulation.setDeviceMetricsOverride', { width: device.width, height: device.height, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  if (device.touch) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const page = {
    device, send,
    shot: (ms) => shoot(send, ms),
    // 페이지가 밀린 자리와, 그 자리로 되돌리기
    scroll: async () => { const v = (await send('Page.getLayoutMetrics')).cssVisualViewport; return [Math.round(v.pageX), Math.round(v.pageY)]; },
    scrollTo: async ([x, y]) => { await send('Runtime.evaluate', { expression: 'window.scrollTo({ left: ' + x + ', top: ' + y + ", behavior: 'instant' })" }); await sleep(150); },
    /** 그 자리가 게임 화면(캔버스) 밖인지. 답이 없으면 false */
    outside: ([x, y]) => send('Runtime.evaluate', { expression: '(' + offCanvas + ')(' + x + ', ' + y + ')', returnByValue: true }, 5000).then((r) => r.result.value === true, () => false),
    /** 지금 문서 { url, loaderId }. 답이 없으면 null */
    where: () => send('Page.getFrameTree', {}, 5000).then((r) => r.frameTree.frame, () => null),
    // 브라우저는 답하는데 페이지만 답하지 않음
    hung: async () => (await b.send('Browser.getVersion', {}, undefined, 5000).then(() => true, () => false)) && send('Runtime.evaluate', { expression: '1' }, 5000).then(() => false, (e) => /no reply/.test(e.message)),
    close: async () => { pages.delete(sessionId); await root('Target.disposeBrowserContext', { browserContextId }).catch(() => {}); }
  };
  const went = await send('Page.navigate', { url });
  if (went.errorText) { await page.close(); throw new Error('게임을 열지 못함: ' + url + ' (' + went.errorText + ')'); }
  return page;
}

// ---------- 열고 들어가기 ----------

/** 처음 여는 자리. 화면이 그려져 멈출 때까지(boot 를 주면 그만큼) 기다리고, 그림과 걸린 시간을 돌려줌 */
export async function firstOpen(bw, deviceName, url, boot) {
  const page = await bw.openPage(deviceName, url), start = now();
  try {
    if (boot) await sleep(boot);
    let shot = await page.shot(), same = 0, took = now() - start; // took: 화면이 지금 꼴이 된 때
    while (!boot && now() - start < 20000 && same < 3) {
      await bw.ask('put', 'open:a', shot);
      await sleep(400);
      shot = await page.shot();
      await bw.ask('put', 'open:b', shot);
      const drawn = !(await bw.ask('firstLook', 'open:b')).blank;
      same = drawn && (await bw.ask('unlike', 'open:a', 'open:b')) <= LIKE ? same + 1 : 0;
      if (!same) took = now() - start;
      if (drawn && now() - start > 8000) break;
    }
    await bw.ask('put', 'open:b', shot);
    return { shot, boot: boot || took, ...(await bw.ask('firstLook', 'open:b')) };
  } finally { await page.close(); }
}
const unlikeTitle = async (bw, game, page, name) => { await bw.ask('put', 'now', await page.shot()); return bw.ask('unlike', 'title:' + name, 'now', game.drawn[name]); };
/** 새 페이지를 열어 처음 화면이 나올 때까지 기다림. 처음 화면이 늘 움직이는 게임은 처음에 잰 시간만큼 기다림 */
async function freshPage(bw, game, name) {
  const page = await bw.openPage(name, game.url), start = now(), longest = game.boot[name] * 1.5 + 1000;
  while (now() - start < longest && (await unlikeTitle(bw, game, page, name)) > LIKE) await sleep(200);
  await sleep(300);
  return page;
}
/** 조작이 페이지를 밀었으면(스크롤) 되돌림. 밀린 화소, 안 밀렸으면 0 */
async function unscroll(page, home) {
  const at = await page.scroll(), by = Math.max(Math.abs(at[0] - home[0]), Math.abs(at[1] - home[1]));
  if (by) await page.scrollTo(home);
  return by;
}
/** 시작 조작을 넣고 화면이 바뀌기를 기다림. 바뀌지 않으면 던짐. 사용자가 적었거나 바뀐다고 잰 조작(sure)이면 조금만 바뀌는 게임으로 보고 그대로 감 */
async function getIn(bw, game, page, name, enter) {
  const home = await page.scroll();
  for (const act of enter) { await perform(page, act); await sleep(200); }
  if (!enter.length) return;
  await unscroll(page, home); // 페이지만 밀린 것을 들어간 것으로 보지 않음
  const start = now();
  while ((await unlikeTitle(bw, game, page, name)) <= LIKE) {
    if (game.sure[name] && now() - start > 2500) break;
    if (now() - start > 6000) throw new Error('시작 조작을 넣었는데 처음 화면 그대로임');
    await sleep(200);
  }
  await sleep(game.settle);
}
/** 새 페이지에서 준비까지 마친 뒤 work(page) 를 함. 끝나면 페이지를 닫음 */
export async function withGame(bw, game, name, { enter, prep }, work) {
  const page = await freshPage(bw, game, name);
  try {
    await getIn(bw, game, page, name, enter);
    for (const act of prep || []) { await perform(page, act); await sleep(300); }
    return await work(page);
  } finally { await page.close(); }
}

// ---------- 찍기 ----------

/** 다른 주소의 문서로 옮겨 갔으면 그 주소. 게임이 제 주소를 고치거나(같은 문서) 스스로 다시 여는 것(같은 주소)은 떠난 것이 아님 */
export const leftFor = (from, to) => (from && to && from.loaderId !== to.loaderId && from.url !== to.url ? to.url : '');
/** 조작(acts)을 넣으며 every 마다 찍음. 끝난 뒤 tail 만큼 더 찍음. 첫 장은 조작 바로 앞. { shots, times, endAt, left }. left 는 옮겨 간 주소. 찍는 도중 옮겨 갔으면 그때까지의 장에 옮겨 간 뒤의 한 장(찍히면)을 더하고 끝냄. 게임이 멈추면 { hung, shots } 를 단 오류를 던짐.
 * 조작이 페이지를 밀었으면 scrolled(화소)를 달고, 되돌린 뒤의 화면 하나만 조작 앞과 견주게 함 */
export async function film(page, acts, { tail, every, atLeast = 0 }) {
  const from = await page.where(), home = await page.scroll(), shots = [await page.shot()], start = now(), times = [0];
  let ended = 0, endAt = 0, failed = null, left = '';
  const snap = async () => {
    try { return await page.shot(HANG_MS); } catch (e) {
      left = leftFor(from, await page.where());
      if (left) return page.shot(LEFT_MS).catch(() => '');
      if (!/no reply/.test(e.message) || !(await page.hung())) throw e;
      throw Object.assign(new Error((acts.every((a) => kindOf(a) === 'wait') ? '그대로 두기만 해도' : '조작 뒤') + ' 게임이 멈춰 화면이 답하지 않음'), { hung: true, shots });
    }
  };
  const doing = (async () => { for (const act of acts) if (!left) await perform(page, act); })().catch((e) => { failed = e; }).then(() => { ended = now(); });
  for (let due = start + every; !left && (!ended || now() < Math.max(ended + tail, start + atLeast)); due = Math.max(due + every, now())) {
    await sleep(Math.max(0, due - now()));
    const at = now();
    if (ended && !endAt) endAt = shots.length;
    const shot = await snap();
    if (shot) { shots.push(shot); times.push(at - start); }
  }
  if (!left) {
    await doing;
    left = leftFor(from, await page.where());
    if (failed && !left) throw failed;
  }
  const scrolled = left ? 0 : await unscroll(page, home);
  if (scrolled && !atLeast) return { shots: [shots[0], await page.shot()], times: [0, now() - start], endAt: 1, scrolled, left };
  return { shots, times, endAt: Math.min(endAt || Infinity, shots.length - 1), scrolled, left };
}
/** 찍은 그림을 재는 탭에 올리고 이름을 돌려줌 */
export async function load(bw, prefix, shots) {
  const keys = shots.map((s, i) => prefix + ':' + i);
  for (let i = 0; i < shots.length; i++) await bw.ask('put', keys[i], shots[i]);
  return keys;
}
