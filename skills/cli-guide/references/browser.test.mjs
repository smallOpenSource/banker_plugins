// 실제 브라우저 시험. playwright 나 브라우저가 없으면 건너뜀. 실행: node --test browser.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { pathToFileURL } from 'node:url';
import { launch, launchSeeded, openBrowser } from './browser.mjs';
import { HERE } from './common.mjs';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cgb-'))), dir = path.join(root, 'd');
const browser = await openBrowser({}).catch((e) => { if (e.code === 3) return null; throw e; });
const skip = browser ? false : 'playwright 나 브라우저가 없음';
after(async () => { await browser?.close(); fs.rmSync(root, { recursive: true, force: true }); });
const cg = (...a) => spawnSync(process.execPath, [path.join(HERE, 'cg.mjs'), ...a], { encoding: 'utf8' });
cg('init', '--dir', dir, '--id', 'demo');
// 틀의 안내 글을 채움. 그대로면 만들어지지 않음
const starter = path.join(dir, 'guide.md');
fs.writeFileSync(starter, fs.readFileSync(starter, 'utf8').replace(/^- 틀의 예시\..*\n/m, '').replace(/^\| (개발 PC|서버) \| .*$/gm, '| $1 | 확인 전 |'));
cg('build', '--dir', dir);
const html = path.join(dir, 'out', 'demo.html');

async function open(size = { width: 1366, height: 768 }) {
  const p = await (await browser.newContext({ viewport: size })).newPage();
  await p.goto(`file://${html}`);
  return p;
}
const field = (p, k) => p.locator(`input[data-i="${k}"]`).first();
const pre = (p, n) => p.locator('.cmd pre').nth(n).textContent();

test('verify 는 틀을 네 폭에서 통과하고 그림을 남김', { skip }, () => {
  const r = cg('verify', '--dir', dir, '--shots', path.join(root, 'shots'));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(fs.readdirSync(path.join(root, 'shots')).length, 8);
  assert.match(r.stdout, /마지막 보고는 한글로/);
});

test('verify 는 원고가 바뀐 뒤 다시 만들지 않은 html 을 알림', { skip }, () => {
  const was = fs.readFileSync(html);
  fs.appendFileSync(html, ' ');
  const r = cg('verify', '--dir', dir);
  fs.writeFileSync(html, was);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /build 를 다시/);
});

test('따라가는 값: 주소를 바꾸면 폴더 이름도 바뀌고, 따로 고치면 안 따라감', { skip }, async () => {
  const p = await open();
  await field(p, 'repo').fill('git@git.example.com:team/one.git');
  assert.match(await pre(p, 0), /git clone -b main git@git\.example\.com:team\/one\.git one$/);
  await field(p, 'name').fill('mine');
  await field(p, 'repo').fill('https://git.example.com/team/two.git');
  assert.match(await pre(p, 0), /two\.git mine$/);
});

test('짝: 묶음 이름만 바꾸면 해시 입력란에 안내가 나옴', { skip }, async () => {
  const p = await open(), note = () => field(p, 'sha').locator('xpath=../em').textContent();
  await field(p, 'sha').fill('0a1b'.repeat(16));
  await field(p, 'account').fill('me');
  assert.equal(await note(), '');
  await field(p, 'file').fill('a-2.zip');
  await field(p, 'file').fill('a-3.zip');
  await field(p, 'account').fill('you');
  assert.equal(await note(), '묶음 이름이 바뀜. 새 묶음의 해시가 맞는지 확인');
  await field(p, 'sha').fill('1a1b'.repeat(16));
  await field(p, 'account').fill('me');
  assert.equal(await note(), '');
});

test('한 글자씩 치다가 틀리면 고치기 전 값으로 돌아가고 저장도 안 됨', { skip }, async () => {
  const p = await open(), was = await pre(p, 0);
  await field(p, 'work').focus();
  await p.keyboard.press('Control+A');
  await p.keyboard.type('/srv/my work');
  assert.equal(await pre(p, 0), was);
  assert.equal(await p.evaluate(() => localStorage.getItem('cli-guide:demo:vals')), '{}');
});

test('저장된 값이 이 문서의 규칙에 안 맞으면 버림', { skip }, async () => {
  const p = await open(), was = await pre(p, 0);
  await p.evaluate(() => { localStorage.setItem('cli-guide:demo:vals', JSON.stringify({ work: ['/tmp/cli-guide-sample', '/a; rm -rf x'], branch: ['old', 'feat/x'], nope: 1, repo: null })); dispatchEvent(new StorageEvent('storage', { key: 'cli-guide:demo:vals' })); });
  assert.equal(await pre(p, 0), was);
});

test('목차를 끌면 움직이고 누른 것으로 안 봄, 좁은 화면은 Esc 로 닫힘', { skip }, async () => {
  const p = await open({ width: 1366, height: 300 });
  await p.mouse.move(1250, 250);
  await p.mouse.down();
  await p.mouse.move(1250, 150, { steps: 5 });
  await p.mouse.up();
  assert.ok(await p.evaluate(() => document.getElementById('toc').scrollTop) > 50);
  assert.equal(await p.evaluate(() => location.hash), '');
  const q = await open({ width: 390, height: 800 });
  await q.locator('#open').click();
  await q.keyboard.press('Escape');
  assert.equal(await q.evaluate(() => document.documentElement.classList.contains('toc-on')), false);
});

function make(name, md, inputs) {
  const at = path.join(root, name);
  fs.mkdirSync(at);
  fs.writeFileSync(path.join(at, 'guide.md'), md);
  fs.writeFileSync(path.join(at, 'guide.json'), JSON.stringify({ id: name, inputs }));
  const r = cg('build', '--dir', at);
  assert.equal(r.status, 0, r.stdout);
  return at;
}
const HOST = { host: { label: '서버', kind: 'host', value: '<서버>' } };
const SHORT = '# 짧은 문서\n\n## 서버\n\n### 확인\n\n```bash 새 터미널\nping {{host}}\n```\n\n- 정상: [화면](https://{{host}}/app)\n';

test('짧은 문서와, 빈칸이 둘인 제목도 verify 를 통과', { skip }, () => {
  const r = cg('verify', '--dir', make('short', SHORT.replace('짧은 문서', '짧은  문서'), HOST));
  assert.equal(r.status, 0, r.stdout);
  const many = Array.from({ length: 6 }, (_, i) => `### 단계 ${i}\n\n- 글\n`).join('\n');
  assert.equal(cg('verify', '--dir', make('middle', `${SHORT}\n${many}`, HOST)).status, 0);
});

test('verify 의 그림 폴더가 파일이면 2', { skip }, () => {
  const r = cg('verify', '--dir', dir, '--shots', html);
  assert.equal(r.status, 2, r.stdout + r.stderr);
});

test('주소에 입력란이 든 링크는 값을 넣어야 갈 곳이 생김', { skip }, async () => {
  const p = await browser.newPage(), a = p.locator('main a[data-u]');
  await p.goto(`file://${make('link', SHORT, HOST)}/out/link.html`);
  assert.equal(await a.getAttribute('href'), null);
  await field(p, 'host').fill('web.example.com');
  assert.equal(await a.getAttribute('href'), 'https://web.example.com/app');
});

test('따라온 값이 제 종류에 안 맞으면 까닭을 보이고 복사를 막음', { skip }, async () => {
  const p = await open(), name = field(p, 'name');
  await field(p, 'repo').fill('https://git.example.com/team/--bare.git');
  assert.match(await name.locator('xpath=../em').textContent(), /따라온 값을 못 씀/);
  assert.equal(await name.getAttribute('aria-invalid'), 'true');
  await field(p, 'repo').fill('https://git.example.com/team/two.git');
  assert.equal(await name.getAttribute('aria-invalid'), 'false');
  assert.match(await pre(p, 0), /two\.git two$/);
});

test('Tab: 초점이 떠 있는 단추에 안 가리고, 좁은 화면의 목차는 밖으로 나가면 닫힘', { skip }, async () => {
  const p = await open({ width: 390, height: 700 }), covered = () => p.evaluate(() => {
    const e = document.activeElement, q = e.getBoundingClientRect();
    return e.closest('main') && e.matches('input,button,a') && ['top', 'open'].some((id) => { const b = document.getElementById(id).getBoundingClientRect(); return b.width && getComputedStyle(document.getElementById(id)).visibility !== 'hidden' && q.left < b.right && q.right > b.left && q.top < b.bottom && q.bottom > b.top; }) ? e.outerHTML.slice(0, 120) : '';
  });
  for (let i = 0; i < 60; i++) { await p.keyboard.press('Tab'); await p.waitForTimeout(20); assert.equal(await covered(), '', `${i} 번째`); }
  const q = await open({ width: 390, height: 700 });
  await q.locator('#open').click();
  const inToc = () => q.evaluate(() => document.getElementById('toc').contains(document.activeElement)), on = () => q.evaluate(() => document.documentElement.classList.contains('toc-on'));
  assert.deepEqual([await inToc(), await on()], [true, true]);
  for (let i = 0; i < 5 && await inToc(); i++) await q.keyboard.press('Shift+Tab');
  await q.keyboard.press('Shift+Tab');
  assert.deepEqual([await inToc(), await on()], [false, false]);
});

test('Windows 의 일반 크롬은 빈 암호 확인의 답을 적은 프로필로 띄움', async () => {
  const seen = [], kit = (browser) => ({
    launch: async () => { seen.push('launch'); return {}; },
    launchPersistentContext: async (p) => { seen.push(p, JSON.parse(fs.readFileSync(path.join(p, 'Local State'), 'utf8')).password_manager.os_password_blank); return { browser: () => browser, close: async () => {} }; },
  });
  const b = await launch(kit({ close: async () => {} }), 'C/chrome.exe', 'win32');
  assert.equal(seen[1], false);
  assert.ok(fs.existsSync(seen[0]));
  await b.close();
  assert.ok(!fs.existsSync(seen[0]));
  await assert.rejects(launch(kit(null), 'C/chrome.exe', 'win32'), /--chromium 을 뺌/);
  assert.ok(!fs.existsSync(seen[2]));
  await launch(kit(null), 'C/chrome-headless-shell.exe', 'win32');
  await launch(kit(null), '/usr/bin/chrome', 'linux');
  assert.deepEqual(seen.slice(4), ['launch', 'launch']);
});

const EXE = process.env.CLI_GUIDE_CHROMIUM ?? browser?.browserType().executablePath() ?? '';
test('답을 적은 프로필로 띄운 실제 브라우저에서도 창을 여럿 엶', { skip: skip || (!fs.existsSync(EXE) && `브라우저 파일이 없음: ${EXE}`) }, async () => {
  const kit = { launchPersistentContext: (...a) => browser.browserType().launchPersistentContext(...a) };
  const b = await launchSeeded(kit, { executablePath: EXE });
  try {
    const p = await (await b.newContext({ viewport: { width: 390, height: 700 } })).newPage();
    assert.equal(await p.evaluate(() => innerWidth), 390);
  } finally { await b.close(); }
});

test('짝: 기본값에서 한 번에 붙여 넣어도, 한 글자씩 쳐도 안내가 나옴', { skip }, async () => {
  for (const put of [(p) => field(p, 'file').fill('site-2.tar.gz'), async (p) => { await field(p, 'file').focus(); await p.keyboard.press('Control+A'); await p.keyboard.type('site-2.tar.gz'); }]) {
    const p = await open(), note = () => field(p, 'sha').locator('xpath=../em').textContent();
    await field(p, 'sha').fill('0a1b'.repeat(16));
    await put(p);
    await field(p, 'account').fill('me');
    assert.match(await note(), /묶음 이름이 바뀜/);
    await field(p, 'sha').fill('1a1b'.repeat(16));
    await field(p, 'account').fill('you');
    assert.equal(await note(), '');
  }
});

test('틀린 값을 넣은 입력란이 있으면, 같은 입력란이 있는 다른 칸의 복사도 막음', { skip }, async () => {
  const p = await open();
  await p.evaluate(() => { window.cgCopied = null; Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { window.cgCopied = t; } }, configurable: true }); });
  const copied = async () => { await p.evaluate(() => { window.cgCopied = null; }); await p.locator('.cp').nth(1).click(); await p.waitForTimeout(50); return p.evaluate(() => window.cgCopied); };
  assert.match(await copied(), /git status/);
  await field(p, 'work').fill('/srv/my work');
  assert.equal(await copied(), null);
  await field(p, 'work').fill('/srv/work');
  assert.match(await copied(), /^cd \/srv\/work\//);
});

test('verify 는 브라우저가 못 읽는 글꼴을 알림', { skip }, () => {
  const at = make('font', SHORT, HOST), json = path.join(at, 'guide.json');
  fs.writeFileSync(path.join(at, 'a.woff2'), 'wOF2 다음이 글꼴이 아님');
  fs.writeFileSync(json, JSON.stringify({ ...JSON.parse(fs.readFileSync(json, 'utf8')), font: 'a.woff2' }));
  assert.equal(cg('build', '--dir', at).status, 0);
  const r = cg('verify', '--dir', at);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /틀림 1366 글꼴/);
});

// 가짜 playwright 패키지를 node_modules 에 둠
function kit(where, body, engines = '>=16') {
  const at = path.join(root, where, 'node_modules', 'playwright');
  fs.mkdirSync(at, { recursive: true });
  fs.writeFileSync(path.join(at, 'package.json'), JSON.stringify({ name: 'playwright', version: '9.9.9', main: 'index.js', engines: { node: engines } }));
  fs.writeFileSync(path.join(at, 'index.js'), body);
  return at;
}
const fakeLaunch = (body) => `module.exports = { chromium: { launch: async () => { ${body} } } };`;
// 전역 폴더를 알려 주는 가짜 npm 을 PATH 맨 앞에 두고, where 폴더에서 openBrowser 를 부름
function openIn(where, globalAt) {
  const bin = path.join(root, `${where}-bin`), code = `import(${JSON.stringify(pathToFileURL(path.join(HERE, 'browser.mjs')).href)}).then((m) => m.openBrowser({})).then((b) => console.log('됨', b.name), (e) => console.log(e.code, e.message, '|', e.next));`;
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'npm'), `#!/bin/sh\necho '${globalAt}'\n`, { mode: 0o755 });
  // cmd 는 파일 안의 UTF-8 한글 경로를 깨뜨리므로 진짜 npm 처럼 node 가 찍음
  fs.writeFileSync(path.join(bin, 'root.cjs'), `console.log(${JSON.stringify(globalAt)});\n`);
  fs.writeFileSync(path.join(bin, 'npm.cmd'), '@node "%~dp0root.cjs"\r\n');
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(?:PATH|CLI_GUIDE_\w+)$/i.test(k)));
  return spawnSync(process.execPath, ['-e', code], { cwd: path.join(root, where), encoding: 'utf8', env: { ...env, PATH: `${bin}${path.delimiter}${process.env.PATH}` } }).stdout;
}

test('playwright: 이 Node 로 못 쓰는 판은 불러오지 않고 까닭과 함께 3', () => {
  const at = kit('high', 'process.exit(1);', '>=99');
  const r = cg('verify', '--dir', dir, '--playwright', at);
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stdout, /Node 99 이상이 필요함/);
});

test('playwright: 지금 폴더의 것이 못 쓰거나 못 띄우면 전역의 것을 씀', () => {
  const globalAt = path.dirname(kit('global', fakeLaunch("return { name: '전역' };")));
  kit('local', fakeLaunch("throw new Error('Executable does not exist');"));
  assert.match(openIn('local', globalAt), /^됨 전역/);
  kit('tooold', 'process.exit(1);', '>=99');
  assert.match(openIn('tooold', globalAt), /^됨 전역/);
});

test('브라우저를 못 띄우면 설치보다 먼저 샌드박스 밖에서 다시 돌리라고 알림', () => {
  kit('box', fakeLaunch("throw new Error('Target page, context or browser has been closed');"));
  const said = openIn('box', path.join(root, 'nothing', 'node_modules'));
  assert.match(said, /^3 브라우저를 못 띄움/);
  assert.ok(said.indexOf('require_escalated') > 0 && said.indexOf('require_escalated') < said.indexOf('npm i -g'), said);
});

test('verify: 127.0.0.1 서버를 못 열면 도구 오류가 아니라 3', { skip }, () => {
  const block = path.join(root, 'block.cjs');
  fs.writeFileSync(block, "const net = require('node:net'); net.Server.prototype.listen = function () { process.nextTick(() => this.emit('error', Object.assign(new Error('listen EPERM: operation not permitted 127.0.0.1'), { code: 'EPERM' }))); return this; };");
  const r = spawnSync(process.execPath, ['--require', block, path.join(HERE, 'cg.mjs'), 'verify', '--dir', dir], { encoding: 'utf8' });
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stdout, /require_escalated/);
});
