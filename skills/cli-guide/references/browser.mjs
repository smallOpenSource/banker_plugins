// playwright 와 브라우저 찾기. 설치하거나 내려받지 않음
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Fail } from './common.mjs';

const NAMES = ['playwright', 'playwright-core', '@playwright/test'];

function load(from, id) {
  try {
    const mod = createRequire(path.join(from, '_.js'))(id);
    return mod?.chromium?.launch ? mod.chromium : null;
  } catch { return null; }
}

function globalRoot() {
  const win = process.platform === 'win32';
  const r = spawnSync(win ? 'npm.cmd root -g' : 'npm', win ? [] : ['root', '-g'], { encoding: 'utf8', timeout: 20000, shell: win, windowsHide: true });
  const p = String(r.stdout ?? '').trim();
  return r.status === 0 && path.isAbsolute(p) ? path.dirname(p) : null;
}

function byName(from) {
  for (const n of from ? NAMES : []) { const c = load(from, n); if (c) return c; }
  return null;
}

const MISSING = '다른 폴더에 깔려 있으면 --playwright <패키지 폴더>, 브라우저는 --chromium <실행 파일>. playwright 없이 확인하려면 references/review.md 의 "손으로 보는 화면" 을 따름. 설치는 사용자가 정함: npm i -g playwright 뒤 npx playwright install chromium';

function findKit(asked) {
  const kit = asked ? load(process.cwd(), path.resolve(asked)) : byName(process.cwd()) ?? byName(globalRoot());
  if (!kit) throw new Fail(3, asked ? `이 경로에서 playwright 를 못 엶: ${asked}` : 'playwright 를 못 찾음', MISSING);
  return kit;
}

// Windows 의 크롬과 엣지는 새 프로필마다 빈 암호 로그인을 해 봄. 실패한 로그인으로 쌓여 사용자 계정이 잠기므로,
// 그 답을 프로필의 Local State 에 먼저 적고 띄움. 다른 OS 와 headless shell 은 해 보지 않음
export async function launchSeeded(kit, options) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-guide-profile-'));
  const remove = () => { try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* 임시 폴더는 OS 가 치움 */ } };
  try {
    fs.writeFileSync(path.join(profile, 'Local State'), JSON.stringify({ password_manager: { os_password_blank: false, os_password_last_changed: '9223372036854775807' } }), { flag: 'wx' });
    const context = await kit.launchPersistentContext(profile, options), browser = context.browser();
    if (!browser) { await context.close(); throw new Error('이 판의 playwright 는 --chromium 과 함께 못 씀. --chromium 을 뺌'); }
    const close = browser.close.bind(browser);
    browser.close = async () => { try { await close(); } finally { remove(); } };
    return browser;
  } catch (e) { remove(); throw e; }
}

export function launch(kit, exe, platform = process.platform) {
  if (!exe) return kit.launch();
  const options = { executablePath: path.resolve(exe) };
  return platform === 'win32' && !/headless[-_]shell/i.test(path.basename(exe)) ? launchSeeded(kit, options) : kit.launch(options);
}

export async function openBrowser({ playwright, chromium }) {
  const kit = findKit(playwright ?? process.env.CLI_GUIDE_PLAYWRIGHT);
  const exe = chromium ?? process.env.CLI_GUIDE_CHROMIUM;
  if (exe && !fs.existsSync(exe)) throw new Fail(3, `브라우저가 없음: ${exe}`, '--chromium 에 실행 파일의 절대 경로를 줌');
  try { return await launch(kit, exe); } catch (e) {
    throw new Fail(3, `브라우저를 못 띄움: ${e.message.split('\n')[0]}`, MISSING);
  }
}
