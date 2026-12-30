// playwright 와 브라우저 찾기. 설치하거나 내려받지 않음
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Fail } from './common.mjs';
import { nodeNeeded } from './playwright-node.mjs';
import { removeTree } from './remove-tree.mjs';

const NAMES = ['playwright', 'playwright-core', '@playwright/test'];

// 이 Node 로 못 쓰는 playwright 는 불러오는 순간 프로세스를 끝내므로 불러오기 전에 가림. old 에 까닭을 모음
function load(from, id, old) {
  try {
    const req = createRequire(path.join(from, '_.js')), file = req.resolve(id), need = nodeNeeded(file);
    if (need) { old.push(`playwright ${need.version} 에는 Node ${need.need} 이상이 필요함(지금 ${process.versions.node})`); return null; }
    const mod = req(file);
    return mod?.chromium?.launch ? mod.chromium : null;
  } catch { return null; }
}

// npm i -g 가 넣는 폴더의 위. 지금 폴더의 .npmrc 와 npm.cmd 를 쓰지 않게 홈에서 부름.
// Codex 의 Linux 샌드박스에서는 node 프로그램(npm)이 Node 의 pipe 에 쓴 출력이 사라지므로 셸의 pipe 를 거침
function globalRoot() {
  const env = { ...process.env, npm_config_update_notifier: 'false', NoDefaultCurrentDirectoryInExePath: '1' };
  const opts = { encoding: 'utf8', cwd: os.homedir(), timeout: 20000, windowsHide: true, env };
  const r = process.platform === 'win32' ? spawnSync('npm.cmd root -g', { ...opts, shell: true })
    : spawnSync('r=$(npm root -g) && printf "%s\\n" "$r"', { ...opts, shell: true, stdio: ['ignore', 'pipe', 'ignore'] });
  const p = String(r.stdout ?? '').trim();
  return r.status === 0 && path.isAbsolute(p) ? path.dirname(p) : null;
}

function byName(from, old) {
  for (const n of from ? NAMES : []) { const c = load(from, n, old); if (c) return c; }
  return null;
}

export const SANDBOX = 'Codex 샌드박스 안이면 먼저 같은 명령을 sandbox_permissions "require_escalated" 로 다시 청함. ';
const MISSING = `${SANDBOX}다른 폴더에 깔려 있으면 --playwright <패키지 폴더>, 브라우저는 --chromium <실행 파일>. playwright 없이 확인하려면 references/review.md 의 "손으로 보는 화면" 을 따름. 설치는 사용자가 정함: npm i -g playwright 뒤 npx playwright install chromium. Linux 는 먼저 setup-playwright 3절의 라이브러리와 글꼴`;

// 써 볼 차례: 준 경로만, 안 줬으면 지금 폴더의 것 다음에 전역의 것
function* kits(asked, old) {
  if (asked) { yield load(process.cwd(), path.resolve(asked), old); return; }
  yield byName(process.cwd(), old);
  yield byName(globalRoot(), old);
}

// Windows 의 크롬과 엣지는 새 프로필마다 빈 암호 로그인을 해 봄. 실패한 로그인으로 쌓여 사용자 계정이 잠기므로,
// 그 답을 프로필의 Local State 에 먼저 적고 띄움. 다른 OS 와 headless shell 은 해 보지 않음
export async function launchSeeded(kit, options) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-guide-profile-'));
  const remove = () => { try { removeTree(profile, { maxRetries: 5, retryDelay: 200 }); } catch { /* 임시 폴더는 OS 가 치움 */ } };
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
  const asked = playwright ?? process.env.CLI_GUIDE_PLAYWRIGHT, exe = chromium ?? process.env.CLI_GUIDE_CHROMIUM, old = [];
  if (exe && !fs.existsSync(exe)) throw new Fail(3, `브라우저가 없음: ${exe}`, '--chromium 에 실행 파일의 절대 경로를 줌');
  let why = '';
  for (const kit of kits(asked, old)) {
    if (!kit) continue;
    try { return await launch(kit, exe); } catch (e) { why ||= `브라우저를 못 띄움: ${e.message.split('\n')[0]}`; }
  }
  throw new Fail(3, why || old[0] || (asked ? `이 경로에서 playwright 를 못 엶: ${asked}` : 'playwright 를 못 찾음'), MISSING);
}
