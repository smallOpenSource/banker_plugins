// 만든 html 을 실제 브라우저로 네 폭에서 눌러 봄: 이동, 목차, 입력란, 복사, 저장, 넘침
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { openBrowser, SANDBOX } from './browser.mjs';
import { checkGuide } from './check.mjs';
import { Fail, readText } from './common.mjs';
import { readGuide } from './guide.mjs';
import { toHtml } from './html.mjs';
import { nodes } from './parse.mjs';
import { titleOf } from './prose.mjs';
import { expand, fill, isBlank, keysIn } from './values.mjs';

const SIZES = [[1920, 1080], [1366, 768], [1024, 768], [390, 844]];
const BAD = '틀린 값" & x';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const wait = (p, f, arg) => p.waitForFunction(f, arg, { timeout: 4000 }).then(() => true, () => false);
const pres = (p) => p.$$eval('.cmd pre', (e) => e.map((x) => x.textContent));
const input = (p, k) => p.locator(`input[data-i="${k}"]`).first();
const ready = (p) => p.waitForFunction(() => document.fonts.ready.then(() => true));
const blur = (p) => p.evaluate(() => document.activeElement.blur());

async function basics({ p, doc, want, big }, ok) {
  if (doc.font) ok('글꼴', await p.evaluate(() => [...document.fonts].every((f) => f.status !== 'error')), 'font 의 woff2 를 브라우저가 못 읽으면 틀림');
  ok('제목', await p.title() === titleOf(doc) && await p.locator('h1').count() === 1);
  ok('명령이 원고와 같음', same(await pres(p), want()), `${want().length}칸`);
  ok('옆으로 넘치지 않음', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  ok('넓으면 목차가 열려 있음', await p.evaluate(() => document.documentElement.classList.contains('toc-on')) === big);
}

// 순서도와 목차의 링크를 모두 눌러 그 자리가 보이고 띠가 켜지는지 봄
async function jumps({ p, big }, ok) {
  const sets = [['순서도', `.flow svg.${await p.locator('.flow .wide').isVisible().catch(() => false) ? 'wide' : 'tall'} a.nd`], ['목차', '#toc a']];
  for (const [name, css] of sets) {
    const total = await p.locator(css).count(), lost = [];
    for (let i = 0; i < total; i++) {
      if (name === '목차' && !big && !await p.evaluate(() => document.documentElement.classList.contains('toc-on'))) { await p.locator('#open').click(); await p.waitForTimeout(200); }
      const a = p.locator(css).nth(i), id = (await a.getAttribute('href')).slice(1);
      await a.click();
      const there = await wait(p, (x) => { const e = document.getElementById(x), r = e.getBoundingClientRect(); return location.hash === `#${x}` && e.classList.contains('hit') && document.getElementById('band').classList.contains('on') && r.top < innerHeight && r.bottom > 0; }, id);
      if (!there) lost.push(id);
    }
    if (total) ok(`${name} 링크로 이동`, !lost.length, lost.length ? `안 됨: ${lost.join(', ')}` : `${total}개`);
  }
}

async function tocFold({ p, big }, ok) {
  const on = () => p.evaluate(() => document.documentElement.classList.contains('toc-on'));
  if (!await on()) { await p.locator('#open').click(); await p.waitForTimeout(200); }
  const opened = await on();
  await p.locator('#close').click();
  await p.waitForTimeout(200);
  ok('목차 펼치기, 접기', opened && !await on());
  if (big) await p.locator('#open').click();
  await p.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  const up = await wait(p, () => document.getElementById('top').classList.contains('show'));
  if (up) await p.locator('#top').click();
  // 300px 안에서 끝나는 짧은 문서에는 단추가 안 나오는 것이 맞음
  ok('맨 위로', up ? await wait(p, () => scrollY === 0) : await p.evaluate(() => scrollY <= 300));
}

// 입력란마다: 바꾸면 그 값을 쓰는 명령이 모두 바뀜, 틀린 값은 안 들어감, 비우면 기본값
async function inputs({ p, doc, want }, ok) {
  const lost = [], leak = [], stay = [];
  for (const [k, d] of Object.entries(doc.inputs)) {
    if (!await input(p, k).count()) continue;
    await input(p, k).fill(d.sample);
    if (!same(await pres(p), want({ [k]: d.sample }))) lost.push(d.label);
    await blur(p);
    await input(p, k).fill(BAD);
    if (!same(await pres(p), want({ [k]: d.sample })) || await input(p, k).getAttribute('aria-invalid') !== 'true') leak.push(d.label);
    await input(p, k).fill('');
    await blur(p);
    if (!same(await pres(p), want())) stay.push(d.label);
  }
  ok('값을 바꾸면 명령이 함께 바뀜', !lost.length, lost.join(', '));
  ok('틀린 값은 명령에 안 들어감', !leak.length, leak.join(', '));
  ok('비우면 기본값', !stay.length, stay.join(', '));
}

async function keeps({ p, doc, want }, ok) {
  const vals = {};
  for (const [k, d] of Object.entries(doc.inputs)) if (!d.from && await input(p, k).count()) { vals[k] = d.sample; await input(p, k).fill(d.sample); await blur(p); }
  await p.reload();
  await ready(p);
  ok('새로고침해도 고친 값', same(await pres(p), want(vals)));
  while (await p.locator('.rs:visible').count()) await p.locator('.rs:visible').first().click();
  ok('기본값으로', same(await pres(p), want()));
}

async function copies({ p, doc, want }, ok) {
  await p.evaluate(() => {
    window.cgCopied = null;
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { window.cgCopied = t; } }, configurable: true });
  });
  const list = [...nodes(doc)].map((x) => x.node).filter((n) => n.t === 'cmd'), text = want(), bad = [];
  for (let i = 0, b = 0; i < list.length; i++) {
    if (list[i].shell === 'output') continue;
    const blank = keysIn(doc, list[i].body).some((k) => isBlank(doc.inputs[k].value));
    await p.evaluate(() => { window.cgCopied = null; });
    await p.locator('.cp').nth(b++).click();
    await p.waitForTimeout(20);
    if (await p.evaluate(() => window.cgCopied) !== (blank ? null : text[i])) bad.push(i + 1);
  }
  ok('복사(값이 비면 막음)', !bad.length, bad.length ? `${bad.join(', ')}번째 칸` : '');
}

const PARTS = [basics, jumps, tocFold, inputs, keeps, copies];

async function atSize(browser, [width, height], base, shots) {
  const c = await browser.newContext({ viewport: { width, height } }), p = await c.newPage(), out = [], odd = [];
  const { url } = base;
  p.on('pageerror', (e) => odd.push(e.message));
  p.on('request', (r) => { if (r.url().split('#')[0] !== url && !r.url().startsWith('data:')) odd.push(r.url()); });
  await p.goto(url).catch((e) => { throw new Fail(3, `브라우저가 127.0.0.1 에 못 닿음: ${e.message.split('\n')[0]}`, BLOCKED); });
  await ready(p);
  if (shots) await p.screenshot({ path: path.join(shots, `${width}-top.png`) });
  const ctx = { p, doc: base.doc, want: base.want, big: width >= 1100 };
  for (const part of PARTS) await part(ctx, (name, good, note = '') => out.push({ width, name, ok: Boolean(good), note }));
  if (shots) await p.screenshot({ path: path.join(shots, `${width}-all.png`), fullPage: true });
  out.push({ width, name: '화면 오류와 바깥 요청 없음', ok: !odd.length, note: odd.slice(0, 3).join(' | ') });
  await c.close();
  return out;
}

const BLOCKED = `${SANDBOX}그래도 안 되면 references/review.md 의 "손으로 보는 화면" 을 따름`;

// 파일로 바로 열면 Chromium 이 새로고침 때 저장 값을 잃는 일이 있어(limits.md) 이 PC 안의 임시 주소로 엶
function serve(file) {
  const s = http.createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(fs.readFileSync(file)); });
  return new Promise((ok, no) => { s.on('error', (e) => no(new Fail(3, `127.0.0.1 에 화면 서버를 못 엶: ${e.message}`, BLOCKED))); s.listen(0, '127.0.0.1', () => ok(s)); });
}

function freshHtml(dir, out) {
  const doc = readGuide(dir), { flow, errors } = checkGuide(doc);
  if (errors.length) throw new Fail(1, `원고에 고칠 것 ${errors.length}개`, 'check 로 목록을 보고 고침');
  const file = path.join(path.resolve(out ?? path.join(dir, 'out')), `${doc.id}.html`);
  if (!fs.existsSync(file)) throw new Fail(2, `만든 html 이 없음: ${file}`, 'build 를 먼저 함. build 에 --out 을 줬으면 같은 --out 을 줌');
  if (readText(file) !== toHtml(doc, flow)) throw new Fail(1, 'html 이 지금 원고로 만든 것과 다름', 'build 를 다시 하고 verify');
  return { doc, file };
}

function shotDir(given) {
  if (!given) return null;
  const dir = path.resolve(given);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
  } catch (e) { throw new Fail(2, `그림 폴더에 못 씀: ${dir} (${e.code})`); }
  return dir;
}

export async function verify(dir, a) {
  const base = freshHtml(dir, a.out), list = [...nodes(base.doc)].map((x) => x.node).filter((n) => n.t === 'cmd');
  base.want = (given = {}) => { const v = fill(base.doc, given); return list.map((n) => expand(base.doc, n.body, v)); };
  const shots = shotDir(a.shots), browser = await openBrowser(a);
  let all, server;
  try {
    server = await serve(base.file);
    base.url = `http://127.0.0.1:${server.address().port}/`;
    all = (await Promise.all(SIZES.map((s) => atSize(browser, s, base, shots)))).flat();
  } finally { await browser.close(); server?.close(); }
  for (const r of all) console.log(`${r.ok ? '됨  ' : '틀림'} ${r.width} ${r.name}${r.note ? ` (${r.note})` : ''}`);
  const bad = all.filter((r) => !r.ok).length;
  return { code: bad ? 1 : 0, reason: bad ? `틀림 ${bad}개` : `네 폭에서 ${all.length}개 됨`, next: bad ? '틀림 줄을 보고 고침' : '그림과 글을 사람이 봄(references/review.md). 마지막 보고는 한글로', checks: all.length, failed: bad, ...(shots ? { shots } : {}) };
}
