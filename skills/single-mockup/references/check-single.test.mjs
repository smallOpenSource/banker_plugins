// check-single.mjs 단위 시험(node:test). 브라우저를 띄우지 않음. 임시 폴더는 os.tmpdir() 아래에만 만듦
import test from 'node:test';
import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as cs from './check-single.mjs';
import { loadRuntime } from './common.mjs';
import { cp949 } from '../../../scripts/test-fixtures/cp949-bytes.mjs';
import * as bs from './build-single.mjs';
import { symlinkSkip } from '../../../scripts/test-fixtures/can-symlink.mjs';
import { plantedNpm } from '../../../scripts/test-fixtures/planted-npm.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const CS = path.join(here, 'check-single.mjs');
const DEMO = path.join(here, 'fixtures', 'demo-spa');
const MOCK = path.join(here, 'fixtures', 'demo-mock.expected.json');
const rt = loadRuntime();

function tmp(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix || 'cs-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
let demoHtml = null;
function demo() {
  if (demoHtml) return demoHtml;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-demo-'));
  const out = path.join(dir, 'demo.html');
  bs.build(bs.readArgs([DEMO, '--entry', 'index.html', '--pages', 'about.html,sub/page.html', '--exclude', '**/OFL-NotoSansKR.md',
    '--exclude', 'sub/leak.html', '--mock', MOCK, '--out', out]));
  demoHtml = fs.readFileSync(out, 'utf8');
  fs.rmSync(dir, { recursive: true, force: true });
  return demoHtml;
}
function check(html, opts) {
  const r = cs.runStatic(html, opts);
  const by = {};
  r.checks.forEach((c) => { by[c.name] = c; });
  return { r, by };
}
function assertFails(html, name, opts) {
  const { by } = check(html, opts);
  assert.strictEqual(by[name].ok, false, name + ' 가 실패해야 함: ' + JSON.stringify(by[name]));
}
function insertDesign(html, css) { return html.replace('<style data-src="css/design.css">', '$&\n' + css + '\n'); }
function beforeBoot(html, s) { return html.replace(/<script>__mock\.boot\(\)<\/script>$/, s + '$&'); }

// ---------- 정적 검사 ----------

test('데모 빌드는 정적 검사 8종 모두 통과', () => {
  const { r } = check(demo(), { maxMb: 60, forbidTerms: ['없는-낱말'] });
  assert.strictEqual(r.checks.length, 8);
  assert.deepStrictEqual(r.checks.filter((c) => !c.ok).map((c) => c.name), []);
});

test('single-file: 마크업 바깥 주소는 실패', () => {
  assertFails(demo().replace('<meta charset="utf-8">', '$&<link rel="icon" href="https://example.invalid/i.png">'), 'single-file');
});

test('single-file: 페이지 틀 안 상대 자원 주소와 srcset 바깥 주소는 실패', () => {
  const html = demo();
  const re = /(<script type="text\/x-mock-page" data-path="about.html">)([\s\S]*?)(<\/script>)/;
  const add = (tag) => html.replace(re, (m, a, body, c) => a + rt.escapeText(rt.unescapeText(body).replace('<main>', '<main>' + tag)) + c);
  assertFails(add('<img src="img/none.png">'), 'single-file');
  assertFails(add('<img srcset="data:image/png;base64,AA 1x, https://example.invalid/b.png 2x">'), 'single-file');
});

test('single-file: JS 안 http://www.w3.org 글자로는 거짓 실패 없음', () => {
  const js = rt.escapeText('var ns = "http://www.w3.org/2000/svg"; var s = \'<img src="https://example.invalid/x.png">\';');
  let html = beforeBoot(demo(), '<script type="text/x-mock-file" data-path="js/w3.js" data-enc="text">' + js + '</script>');
  const re = /(<script type="text\/x-mock-page" data-path="about.html">)([\s\S]*?)(<\/script>)/;
  html = html.replace(re, (m, a, body, c) => a + rt.escapeText(rt.unescapeText(body).replace('</main>',
    '</main><script>document.createElementNS("http://www.w3.org/2000/svg", "svg"); var u = \'<a href="https://example.invalid/">\';</script>')) + c);
  const { by } = check(html);
  assert.strictEqual(by['single-file'].ok, true, JSON.stringify(by['single-file']));
});

test('size: 한도를 넘으면 실패', () => {
  assertFails(demo(), 'size', { maxMb: 0.01 });
});

test('design-blocks: 디자인 블록이 없으면 실패', () => {
  assertFails(demo().replace(/<style data-src="/g, '<style data-x="'), 'design-blocks');
});

test('design-blocks: 디자인 CSS 가 없는 사이트(설정에도 없음)는 경고만 남기고 통과. 설정에 있거나 설정이 깨졌거나 이름이 빈 블록이면 실패', (t) => {
  const dir = tmp(t);
  const out = path.join(dir, 'o.html');
  const page = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>t</title><style>h1 { color: red; }</style></head><body><h1>제목</h1></body></html>\n';
  fs.mkdirSync(path.join(dir, 'site'));
  ['index.html', 'b.html'].forEach((f) => fs.writeFileSync(path.join(dir, 'site', f), page));
  bs.build(bs.readArgs([path.join(dir, 'site'), '--entry', 'index.html', '--pages', 'b.html', '--clock', 'off', '--out', out]));
  const html = fs.readFileSync(out, 'utf8');
  const { r, by } = check(html);
  assert.strictEqual(r.fail, 0, JSON.stringify(r.checks.filter((c) => !c.ok)));
  assert.deepStrictEqual([by['design-blocks'].ok, by['design-blocks'].count], [true, 0]);
  const cli = spawnSync(process.execPath, [CS, out, '--browser', 'off'], { encoding: 'utf8' });
  assert.strictEqual(cli.status, 0, cli.stderr);
  assert.match(cli.stderr, /^경고: 디자인 블록이 없음/m);
  const config = (change) => html.replace(/(<script type="application\/json" id="mock-config">)([\s\S]*?)(<\/script>)/, (m, open, body, close) => {
    const cfg = JSON.parse(rt.unescapeText(body));
    change(cfg);
    return open + rt.escapeText(JSON.stringify(cfg)) + close;
  });
  assert.strictEqual(check(config(() => {})).by['design-blocks'].ok, true);
  const broken = [(c) => { c.pages['index.html'].css = ['a.css']; }, (c) => { c.pages['b.html'].css = [{ src: 'a.css', media: 'print' }]; },
    (c) => { delete c.pages['b.html'].css; }, (c) => { c.pages['b.html'].css = ''; }, (c) => { c.pages['b.html'] = null; },
    (c) => { c.pages = {}; }, (c) => { delete c.pages; }];
  broken.forEach((change) => assertFails(config(change), 'design-blocks'));
  assertFails(html.replace(/(id="mock-config">)[\s\S]*?(<\/script>)/, '$1{깨짐$2'), 'design-blocks');
  assertFails(html.replace(/<script type="application\/json" id="mock-config">[\s\S]*?<\/script>/, ''), 'design-blocks');
  assertFails(html.replace('<script data-role="mock-runtime">', '<style data-src=""></style>$&'), 'design-blocks');
});

test('design-no-data-uri: 디자인 블록 안 data URI 는 실패', () => {
  assertFails(insertDesign(demo(), '.x { background: url(data:image/png;base64,AAAA); }'), 'design-no-data-uri');
});

test('single-file: 디자인 블록의 주석과 문자열 속 주소는 바깥 참조가 아니고, 실제 @import 와 따옴표 안에 괄호가 든 url() 은 바깥 참조', () => {
  const quiet = '/* url(https://a.example.test/x.png) @import "x.css"; */ .q::before { content: "@import url(y.png);"; }';
  const { by } = check(insertDesign(demo(), quiet));
  assert.deepStrictEqual([by['single-file'].ok, by['design-no-asset-url'].ok], [true, true], JSON.stringify(by['single-file']));
  assertFails(insertDesign(demo(), '@import "https://a.example.test/css2?w@400;700&d=swap";'), 'single-file');
  assertFails(insertDesign(demo(), '.y { background: url("x(1).png"); }'), 'single-file');
});

test('design-no-asset-url: 디자인 블록 안 자원 주소는 실패, url(#...) 은 통과', () => {
  assertFails(insertDesign(demo(), '.y { background: url("../img/bg.svg"); }'), 'design-no-asset-url');
  const { by } = check(insertDesign(demo(), '.z { fill: url(#grad); }'));
  assert.strictEqual(by['design-no-asset-url'].ok, true);
});

test('runtime-present: 런타임 블록이나 부트 호출이 없으면 실패', () => {
  assertFails(demo().replace(/<script data-role="mock-runtime">[\s\S]*?<\/script>/, ''), 'runtime-present');
  assertFails(demo().replace(/<script>__mock\.boot\(\)<\/script>$/, ''), 'runtime-present');
});

test('config-valid: media 나 alternate 가 있는 CSS 항목은 {src} 로 적혀도 그 디자인 블록을 찾음', () => {
  const css = (src) => demo().replace(/(<script type="application\/json" id="mock-config">)([\s\S]*?)(<\/script>)/, (m, a, body, c) => {
    const cfg = JSON.parse(rt.unescapeText(body));
    cfg.pages['index.html'].css[0] = { src, media: 'print' };
    return a + rt.escapeText(JSON.stringify(cfg)) + c;
  });
  const { by } = check(css('css/design.css'));
  assert.deepStrictEqual(by['config-valid'], { name: 'config-valid', ok: true, reasons: [] });
  assertFails(css('css/none.css'), 'config-valid');
});

test('config-valid: 설정 JSON 이 깨지거나 진입 페이지가 없으면 실패', () => {
  const re = /(<script type="application\/json" id="mock-config">)[\s\S]*?(<\/script>)/;
  assertFails(demo().replace(re, '$1{깨짐$2'), 'config-valid');
  assertFails(demo().replace(re, '$1' + JSON.stringify({ version: 1, entry: 'none.html', pages: { 'none.html': { css: [] } } }) + '$2'), 'config-valid');
});

test('forbidden-terms: 마크업과 글 VFS 의 금지어는 실패, base64 안 글자는 훑지 않음', () => {
  assertFails(demo(), 'forbidden-terms', { forbidTerms: ['데모 앱'] });
  assertFails(demo(), 'forbidden-terms', { forbidTerms: ['DEMO_EXTRA'] });
  const { by } = check(demo(), { forbidTerms: ['iVBORw0KGgo', 'd09GMg'] });
  assert.strictEqual(by['forbidden-terms'].ok, true, JSON.stringify(by['forbidden-terms']));
});

test('forbidden-terms: 항목마다 걸린 자리(where)를 적음', () => {
  const { by } = check(demo(), { forbidTerms: ['DEMO_EXTRA', '데모 앱'] });
  const items = by['forbidden-terms'].items;
  assert.deepStrictEqual(items.map((x) => x.term), ['DEMO_EXTRA', '데모 앱']);
  assert.deepStrictEqual(items[0].where, ['vfs-script']);
  assert.ok(items[1].where.indexOf('page') >= 0, JSON.stringify(items));
  assert.deepStrictEqual(by['forbidden-terms'].allowed, []);
});

test('forbidden-terms: 면제 낱말이 앱 JS 와 응답 표에서만 걸리면 면제하고 allowed 에 남김', () => {
  const allow = [{ term: 'demo_extra', reason: '앱 전역 이름' }, { term: 'running', reason: '응답 값' }];
  const { by } = check(demo(), { forbidTerms: ['DEMO_EXTRA', 'running'], forbidAllow: allow });
  const f = by['forbidden-terms'];
  assert.strictEqual(f.ok, true, JSON.stringify(f));
  assert.deepStrictEqual(f.items, []);
  assert.deepStrictEqual(f.allowed, [
    { term: 'DEMO_EXTRA', reason: '앱 전역 이름', where: ['vfs-script'] },
    { term: 'running', reason: '응답 값', where: ['mock'] }
  ]);
});

test('forbidden-terms: 디자인 블록이나 페이지 틀에서도 걸리면 면제하지 않음', () => {
  const allow = [{ term: 'DEMO_EXTRA', reason: '앱 전역 이름' }, { term: '데모 앱', reason: '제목' }];
  const html = insertDesign(demo(), '/* DEMO_EXTRA */');
  const f = check(html, { forbidTerms: ['DEMO_EXTRA', '데모 앱'], forbidAllow: allow }).by['forbidden-terms'];
  assert.strictEqual(f.ok, false);
  assert.deepStrictEqual(f.items.map((x) => x.term), ['DEMO_EXTRA', '데모 앱']);
  assert.deepStrictEqual(f.items[0].where.slice().sort(), ['design', 'vfs-script']);
  assert.ok(f.items[1].where.indexOf('page') >= 0);
  assert.deepStrictEqual(f.allowed, []);
});

test('--forbid-allow: 탭 뒤 사유가 빈 줄은 인자 오류 종료 2, 사유가 있으면 면제로 종료 0', (t) => {
  const dir = tmp(t);
  const file = path.join(dir, 'demo.html');
  fs.writeFileSync(file, demo());
  fs.writeFileSync(path.join(dir, 'forbid.txt'), 'DEMO_EXTRA\n');
  const run = (allow) => {
    fs.writeFileSync(path.join(dir, 'allow.txt'), allow);
    return spawnSync(process.execPath, [CS, file, '--browser', 'off', '--forbid', path.join(dir, 'forbid.txt'),
      '--forbid-allow', path.join(dir, 'allow.txt'), '--json', path.join(dir, 'r.json')], { encoding: 'utf8' });
  };
  for (const bad of ['DEMO_EXTRA\n', 'DEMO_EXTRA\t\n', 'DEMO_EXTRA\t  \n', '\t사유만\n']) {
    const r = run(bad);
    assert.strictEqual(r.status, 2, JSON.stringify(bad) + ' ' + r.stderr);
    assert.match(r.stderr, /--forbid-allow/);
  }
  for (const none of ['없음', '해당 없음', '-', 'none', 'N/A']) {
    const r = run('DEMO_EXTRA\t' + none + '\n');
    assert.strictEqual(r.status, 2, none);
    assert.match(r.stderr, /--forbid-allow 의 사유가 ".+" 뿐임\. 왜 남겨도 되는지 적고[^\n]*같은 명령을 다시 실행함: DEMO_EXTRA/, none);
  }
  const ok = run('# 설명 줄\nDEMO_EXTRA\t앱 전역 이름\n');
  assert.strictEqual(ok.status, 0, ok.stderr);
  const f = JSON.parse(fs.readFileSync(path.join(dir, 'r.json'), 'utf8')).static.checks.find((c) => c.name === 'forbidden-terms');
  assert.deepStrictEqual(f.allowed, [{ term: 'DEMO_EXTRA', reason: '앱 전역 이름', where: ['vfs-script'] }]);
  const alone = spawnSync(process.execPath, [CS, file, '--browser', 'off', '--forbid-allow', path.join(dir, 'allow.txt')], { encoding: 'utf8' });
  assert.strictEqual(alone.status, 2);
});

test('--allow: 종류, 값, 사유를 읽고 api 값의 메서드와 query 순서를 맞춤. BOM 과 설명 줄은 건너뜀', () => {
  const text = '\uFEFF# 설명\r\napi\tget /api/x?b=2&a=1\t까닭\r\napi\tPOST /api/%ED%95%9C\t둘째\r\nconsole\tWarning: key\t원래 오류\nstorage\ttoken\t로그인\t뒤\n';
  assert.deepStrictEqual(cs.parseAllow(text).map((a) => [a.kind, a.value, a.reason]), [['api', 'GET /api/x?a=1&b=2', '까닭'],
    ['api', 'POST /api/한', '둘째'], ['console', 'Warning: key', '원래 오류'], ['storage', 'token', '로그인 뒤']]);
});

test('--allow: 사유가 없거나 종류가 틀리거나 모두 면제하는 줄은 종료 2, 입력이라 덮어쓰지 않음', (t) => {
  const { dir, run } = checkSetup(t);
  const allow = path.join(dir, 'allow.txt');
  for (const bad of ['api\tGET /api/x', 'api\tGET /api/x\t ', 'api GET /api/x 까닭', 'api\t*\t까닭', 'api\t\t까닭', 'api\tGET *\t까닭', 'api\t/api/x\t까닭',
    'console\t*\t까닭', 'console\t \t까닭', 'storage\t*\t까닭', 'file\ta.png\t까닭', 'constructor\tx\t까닭']) {
    fs.writeFileSync(allow, bad + '\n');
    const r = run(['--allow', allow]);
    assert.strictEqual(r.status, 2, bad + r.stderr);
    assert.match(lastJson(r).error, /--allow 줄은/, bad);
  }
  for (const none of ['없음', '해당 없음', '-', 'none', 'N/A']) assert.throws(() => cs.parseAllow('api\tGET /api/x\t' + none), /--allow 의 사유가 ".+" 뿐임/, none);
  assert.strictEqual(cs.parseAllow('api\tGET /api/x\t목업에 쓰는 화면이 없음').length, 1);
  fs.writeFileSync(allow, 'api\tGET /api/x\t까닭\n');
  assert.strictEqual(run(['--allow', allow]).status, 0);
  assert.strictEqual(run(['--allow', allow, '--json', allow]).status, 2);
  assert.strictEqual(fs.readFileSync(allow, 'utf8'), 'api\tGET /api/x\t까닭\n');
  assert.strictEqual(run(['--allow', path.join(dir, 'none.txt')]).status, 2);
  assert.match(run(['--help']).stdout, /--allow <면제 파일>[\s\S]*<종류><탭><값><탭><사유>/);
});

test('config-valid: storage 는 글 값 객체만 허용', () => {
  const re = /(<script type="application\/json" id="mock-config">)([\s\S]*?)(<\/script>)/;
  const cfg = JSON.parse(rt.unescapeText(demo().match(re)[2]));
  const withStorage = (st) => demo().replace(re, (m, a, b, c) => a + rt.escapeText(JSON.stringify(Object.assign({}, cfg, { storage: st }))) + c);
  const { by } = check(withStorage({ local: { token: 'a<b' }, session: {} }));
  assert.strictEqual(by['config-valid'].ok, true, JSON.stringify(by['config-valid']));
  assertFails(withStorage({ local: { n: 1 } }), 'config-valid');
  assertFails(withStorage({ other: {} }), 'config-valid');
  assertFails(withStorage(['a']), 'config-valid');
});

test('원본용 storage init 스크립트: 키가 없을 때만 넣고, 접근 예외는 무시, 키 수를 셈', () => {
  assert.deepStrictEqual(cs.storageInitScript(undefined), { source: null, keys: 0 });
  assert.deepStrictEqual(cs.storageInitScript({ local: {}, session: {} }), { source: null, keys: 0 });
  const seed = cs.storageInitScript({ local: { token: 't-1', kept: 'new' }, session: { step: '2' } });
  assert.strictEqual(seed.keys, 3);
  const store = (init) => { const m = new Map(Object.entries(init)); return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v) }; };
  const win = { localStorage: store({ kept: 'old' }), sessionStorage: store({}) };
  vm.runInNewContext(seed.source, { window: win, Object, String });
  assert.deepStrictEqual(Object.fromEntries(win.localStorage.m), { kept: 'old', token: 't-1' });
  assert.deepStrictEqual(Object.fromEntries(win.sessionStorage.m), { step: '2' });
  const denied = {};
  Object.defineProperty(denied, 'localStorage', { get() { throw new Error('SecurityError'); } });
  denied.sessionStorage = store({});
  vm.runInNewContext(seed.source, { window: denied, Object, String });
  assert.strictEqual(denied.sessionStorage.m.get('step'), '2');
});

test('브라우저 실패 규칙: history SecurityError 가 있으면 historySecurityErrors', () => {
  const b = { pagesFailed: [], outward: 0, missedFiles: 0, consoleErrorsUnexplained: 0, diffOverOwnLimit: [], apiMissesExtra: 0,
    nav: {}, navOutward: 0, navConsoleErrorsUnexplained: 0, historySecurityErrors: 0 };
  assert.deepStrictEqual(cs.browserFailures(b, {}), []);
  assert.deepStrictEqual(cs.browserFailures(Object.assign({}, b, { historySecurityErrors: 2 }), {}), ['historySecurityErrors']);
});

test('브라우저 실패 규칙: 값마다 이름이 하나씩 나옴(diff, apiMissesExtra, navOutward 를 포함한 14가지)', () => {
  const zero = { pagesFailed: [], outward: 0, missedFiles: 0, apiMissesNotAllowed: 0, storageMissesNotAllowed: 0, consoleErrorsUnexplained: 0, consoleErrorsExtra: 0,
    diffOverOwnLimit: [], apiMissesExtra: 0, editProbe: 'changed', nav: { link: 'ok' }, navOutward: 0, navConsoleErrorsUnexplained: 0, navConsoleErrorsExtra: 0, historySecurityErrors: 0, detail: [] };
  const bad = { pages: { pagesFailed: [{}] }, outward: { outward: 1 }, missedFiles: { missedFiles: 1 }, apiMisses: { apiMissesNotAllowed: 1 }, storageMisses: { storageMissesNotAllowed: 1 },
    consoleErrors: { consoleErrorsExtra: 1 }, diff: { diffOverOwnLimit: [{}] }, apiMissesExtra: { apiMissesExtra: 1 }, editProbe: { editProbe: 'unchanged' }, nav: { nav: { link: 'fail' } },
    navOutward: { navOutward: 1 }, navConsoleErrors: { navConsoleErrorsExtra: 1 }, historySecurityErrors: { historySecurityErrors: 1 }, readyMissing: { detail: [{ readyMissing: true }] } };
  const o = { compareDir: 'site', editProbe: 'auto' };
  assert.deepStrictEqual(cs.browserFailures(zero, o), []);
  for (const [name, over] of Object.entries(bad)) assert.deepStrictEqual(cs.browserFailures(Object.assign({}, zero, over), o), [name]);
  // 원본도 같은 응답 표로 답하는 비교에서는 원본만 받은 답이 있을 수 없음
  assert.deepStrictEqual(cs.browserFailures(Object.assign({}, zero, bad.apiMissesExtra), Object.assign({ compareServe: true }, o)), []);
});

test('브라우저 실패 규칙: --ready 선택자가 끝내 없는 대상이 하나라도 있으면 readyMissing(원본에도 없어도 실패)', () => {
  const b = { pagesFailed: [], outward: 0, missedFiles: 0, consoleErrorsUnexplained: 0, diffOverOwnLimit: [], apiMissesExtra: 0,
    nav: {}, navOutward: 0, navConsoleErrorsUnexplained: 0, historySecurityErrors: 0 };
  const withDetail = (detail) => cs.browserFailures(Object.assign({}, b, { detail }), { ready: '#app' });
  assert.deepStrictEqual(withDetail([{ readyMissing: false }, { readyMissing: undefined }]), []);
  assert.deepStrictEqual(withDetail([{ readyMissing: false }, { readyMissing: true }]), ['readyMissing']);
  assert.deepStrictEqual(withDetail([{ readyMissing: true, origReadyMissing: true }]), ['readyMissing']);
});

test('브라우저 실패 규칙: 면제를 뺀 녹화 밖 API 와 저장소, 콘솔 오류는 비교가 있으면 원본에 없던 것만', () => {
  const b = { pagesFailed: [], outward: 0, missedFiles: 0, consoleErrorsUnexplained: 2, consoleErrorsExtra: 0, diffOverOwnLimit: [], apiMissesExtra: 0,
    apiMisses: 3, apiMissesNotAllowed: 0, storageMisses: 1, storageMissesNotAllowed: 0, blockedConnections: 4,
    nav: {}, navOutward: 0, navConsoleErrorsUnexplained: 1, navConsoleErrorsExtra: 0, historySecurityErrors: 0 };
  const failed = (more, o) => cs.browserFailures(Object.assign({}, b, more), o);
  assert.deepStrictEqual(failed({}, { compareDir: 'x' }), []);
  assert.deepStrictEqual(failed({}, {}), ['consoleErrors', 'navConsoleErrors']);
  assert.deepStrictEqual(failed({ consoleErrorsExtra: 1, navConsoleErrorsExtra: 1 }, { compareDir: 'x' }), ['consoleErrors', 'navConsoleErrors']);
  assert.deepStrictEqual(failed({ apiMissesNotAllowed: 1, storageMissesNotAllowed: 1 }, { compareDir: 'x', compareServe: true }), ['apiMisses', 'storageMisses']);
});

test('종료 코드: 통과 0, 검사 실패 1, 인자 오류와 없는 파일 2', (t) => {
  const dir = tmp(t);
  const file = path.join(dir, 'demo.html');
  fs.writeFileSync(file, demo());
  const run = (args) => spawnSync(process.execPath, [CS].concat(args), { encoding: 'utf8' });
  const ok = run([file, '--browser', 'off']);
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.strictEqual(lastJson(ok).partial, true);
  assert.strictEqual(run([file, '--browser', 'off', '--max-mb', '0.001']).status, 1);
  assert.strictEqual(run([path.join(dir, 'none.html'), '--browser', 'off']).status, 2);
  assert.strictEqual(run([file, '--what']).status, 2);
  assert.strictEqual(run([file, '--browser', 'off', '--viewport', '1920']).status, 2);
  const json = path.join(dir, 'r.json');
  run([file, '--browser', 'off', '--max-mb', '0.001', '--json', json]);
  assert.strictEqual(JSON.parse(fs.readFileSync(json, 'utf8')).static.fail, 1);
  // 명시한 --playwright 가 틀리면 종료 2. 정적 결과는 JSON 에 남음
  const bad = run([file, '--browser', 'auto', '--playwright', path.join(dir, 'none'), '--json', json]);
  assert.strictEqual(bad.status, 2, bad.stderr);
  const r = JSON.parse(fs.readFileSync(json, 'utf8'));
  assert.strictEqual(r.static.pass, 8);
  assert.strictEqual(r.browser.fatal, true);
});

test('보고 fileSha256 은 검사한 단일 파일의 sha256 이고 build-single 의 outSha256 과 같음', (t) => {
  const dir = tmp(t);
  const file = path.join(dir, 'demo.html');
  const built = bs.build(bs.readArgs([DEMO, '--entry', 'index.html', '--pages', 'about.html,sub/page.html',
    '--exclude', '**/OFL-NotoSansKR.md', '--exclude', 'sub/leak.html', '--mock', MOCK, '--out', file]));
  const json = path.join(dir, 'r.json');
  const r = spawnSync(process.execPath, [CS, file, '--browser', 'off', '--json', json], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const sha = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  assert.strictEqual(JSON.parse(fs.readFileSync(json, 'utf8')).fileSha256, sha);
  assert.strictEqual(lastJson(r).fileSha256, sha);
  assert.strictEqual(built.outSha256, sha);
});

// ---------- 쓰기 보호와 응답 표 확인 ----------

const lastJson = (r) => JSON.parse(r.stdout.trim().split('\n').pop());
function checkSetup(t) {
  const dir = tmp(t);
  const file = path.join(dir, 'demo.html');
  fs.writeFileSync(file, demo());
  fs.mkdirSync(path.join(dir, 'site'));
  fs.writeFileSync(path.join(dir, 'site', 'data.json'), '{"tool":"남의 자료"}');
  fs.copyFileSync(MOCK, path.join(dir, 'mock.json'));
  fs.symlinkSync(dir, path.join(dir, 'link'), 'junction');
  const run = (args) => spawnSync(process.execPath, [CS, file, '--browser', 'off'].concat(args), { encoding: 'utf8' });
  return { dir, file, run };
}

test('--json, --shots 가 입력, 서로, 링크를 거친 입력과 같거나 원본 폴더의 파일이면 종료 2 이고 바이트가 그대로', (t) => {
  const { dir, file, run } = checkSetup(t);
  const mock = path.join(dir, 'mock.json');
  const site = path.join(dir, 'site');
  const data = path.join(site, 'data.json');
  const hard = path.join(dir, 'hard.json');
  fs.linkSync(data, hard);
  const read = () => [file, mock, data].map((f) => fs.readFileSync(f, 'utf8'));
  const before = read();
  const same = path.join(dir, 'same');
  const cases = [['--json', file], ['--json', path.join(dir, 'link', 'demo.html')], ['--json', mock], ['--json', data], ['--json', site],
    ['--shots', site], ['--shots', path.join(dir, 'link', 'site')], ['--json', same, '--shots', same],
    ['--json', hard],
    ['--json', file, '--states', path.join(dir, 'none.txt')]]; // 입력을 못 읽는 실패의 보고도 막아야 함
  for (const args of cases) {
    const r = run(['--mock', mock, '--compare-dir', site].concat(args));
    assert.strictEqual(r.status, 2, args.join(' ') + r.stdout);
    assert.match(lastJson(r).error, /같은 파일|도구가 만들지 않은 파일/);
    assert.deepStrictEqual(read(), before, args.join(' '));
  }
  // 원본 폴더 안이라도 새 파일과 자기 보고는 씀
  for (let i = 0; i < 2; i++) assert.strictEqual(run(['--compare-dir', site, '--json', path.join(site, 'check.json')]).status, 0);
});

test('--json 이 --shots 를 가리키는 끊긴 링크면 종료 2 이고 아무것도 쓰지 않음', { skip: symlinkSkip }, (t) => {
  const { dir, run } = checkSetup(t);
  const same = path.join(dir, 'same');
  fs.symlinkSync(same, path.join(dir, 'dangling'));
  const r = run(['--json', path.join(dir, 'dangling'), '--shots', same]);
  assert.strictEqual(r.status, 2, r.stdout);
  assert.match(lastJson(r).error, /같은 파일/);
  assert.ok(!fs.existsSync(same));
});

test('--mock: 응답 표가 아닌 JSON 은 종료 2, 경로 0개는 종료 코드를 바꾸지 않고 경고와 mockRoutes 0', (t) => {
  const { dir, run } = checkSetup(t);
  const mock = path.join(dir, 'mock.json');
  for (const body of ['{"version":1,"routes":{}}', '{"version":2,"routes":[]}', '{"log":{}}', '[]', '{깨짐']) {
    fs.writeFileSync(mock, body);
    const r = run(['--mock', mock]);
    assert.strictEqual(r.status, 2, body);
    assert.match(lastJson(r).error, /응답 표/);
  }
  fs.writeFileSync(mock, '{"version":1,"routes":[]}');
  const r = run(['--mock', mock]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(lastJson(r).mockRoutes, 0);
  assert.match(r.stderr, /경고: 응답 표의 경로가 0개/);
  assert.deepStrictEqual([run([]).stderr.includes('응답 표'), lastJson(run([])).mockRoutes], [false, null]);
});

test('--mock 에 적힌 모자란 녹화와 녹화 때 열지 않은 페이지를 보고와 표준 오류에 알리고, 종료 코드는 그대로', (t) => {
  const { dir, run } = checkSetup(t);
  const mock = path.join(dir, 'mock.json');
  const recording = (paths, more) => {
    const documents = paths.map((p) => ({ path: p, api: 1 }));
    fs.writeFileSync(mock, JSON.stringify({ version: 1, routes: [], source: { recording: Object.assign({ documents, gaps: [], startedByReload: false }, more) } }));
    const r = run(['--mock', mock]);
    assert.strictEqual(r.status, 0, r.stderr);
    return { rec: lastJson(r).recording, stderr: r.stderr };
  };
  const gap = { kind: 'clearedLog', paths: ['page_1'] };
  const bad = recording(['/about.html'], { gaps: [gap], startedByReload: true });
  assert.deepStrictEqual(bad.rec, { documents: 1, pages: 3, pagesNotRecorded: ['index.html', 'sub/page.html'], gaps: [gap], startedByReload: true });
  assert.match(bad.stderr, /^경고: 녹화가 모자람 clearedLog 1건: page_1$/m);
  assert.match(bad.stderr, /^경고: 녹화 때 열지 않은 페이지[^\n]* 2건: index\.html, sub\/page\.html$/m);
  assert.match(bad.stderr, /^확인: 녹화가 새로 고침으로 시작함/m);
  // 배포 경로가 앞에 붙은 주소, .html 을 뗀 주소, 폴더 주소, 서버가 진입 페이지로 답한 주소도 그 페이지로 셈
  for (const paths of [['/', '/about.html', '/sub/page.html'], ['/app/', '/app/about', '/app/sub/page'], ['/login', '/about', '/sub/page.html']]) {
    const ok = recording(paths);
    assert.deepStrictEqual([ok.rec.pagesNotRecorded, /녹화가 모자람|열지 않은|확인:/.test(ok.stderr)], [[], false], paths.join());
  }
  fs.writeFileSync(mock, '{"version":1,"routes":[]}'); // 옛 응답 표
  assert.deepStrictEqual([lastJson(run(['--mock', mock])).recording, lastJson(run([])).recording], [null, null]);
});

test('녹화한 문서의 페이지 찾기: 이름의 끝이 같은 페이지가 여럿이면 긴 쪽, 퍼센트 인코딩된 한글 주소는 풀어서 견줌', (t) => {
  const dir = tmp(t);
  const pages = ['index.html', 'sub/index.html', '보고서.html'];
  fs.mkdirSync(path.join(dir, 'site', 'sub'), { recursive: true });
  pages.forEach((p) => fs.writeFileSync(path.join(dir, 'site', p), '<!DOCTYPE html><html><head><title>t</title></head><body><p>본문</p></body></html>\n'));
  const at = (name) => path.join(dir, name);
  bs.build(bs.readArgs([at('site'), '--entry', 'index.html', '--pages', 'sub/index.html,보고서.html', '--out', at('o.html')]));
  const missing = (...paths) => {
    const recording = { documents: paths.map((p) => ({ path: p, api: 0 })), gaps: [], startedByReload: false };
    fs.writeFileSync(at('mock.json'), JSON.stringify({ version: 1, routes: [], source: { recording } }));
    const r = spawnSync(process.execPath, [CS, at('o.html'), '--browser', 'off', '--mock', at('mock.json')], { encoding: 'utf8' });
    return lastJson(r).recording.pagesNotRecorded;
  };
  assert.deepStrictEqual(missing('/app/sub/index.html'), ['index.html', '보고서.html']);
  assert.deepStrictEqual(missing('/' + encodeURIComponent('보고서') + '.html'), ['index.html', 'sub/index.html']);
});

test('쓸 수 없는 --json 은 검사 실패 사유를 알린 뒤 스택 없이 종료 2 와 JSON 한 줄', (t) => {
  const { dir, run } = checkSetup(t);
  const r = run(['--max-mb', '0.001', '--json', path.join(dir, 'demo.html', 'r.json')]);
  assert.strictEqual(r.status, 2, r.stderr);
  assert.deepStrictEqual([lastJson(r).tool, lastJson(r).ok, lastJson(r).exit], ['check-single', false, 2]);
  assert.match(r.stderr, /정적 검사 실패 size/);
  assert.ok(!/^\s+at /m.test(r.stderr), r.stderr);
});

// ---------- playwright 와 브라우저 찾기 ----------

function fakeModule(root, name) {
  const dir = path.join(root, 'node_modules', name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, main: 'index.js' }));
  fs.writeFileSync(path.join(dir, 'index.js'), 'module.exports = { name: ' + JSON.stringify(name) +
    ', chromium: { launch: function () {}, executablePath: function () { return ""; } } };');
  return dir;
}

const none = () => null;
test('playwright 찾기: 인자, 환경 변수, 작업 폴더의 playwright, playwright-core, @playwright/test 순', (t) => {
  const root = tmp(t, 'cs-pw-');
  const work = path.join(root, 'work', 'deep');
  fs.mkdirSync(work, { recursive: true });
  assert.strictEqual(cs.findPlaywright({ globalRoot: none, cwd: work }).mod, null);
  fakeModule(path.join(root, 'work'), '@playwright/test');
  assert.strictEqual(cs.findPlaywright({ globalRoot: none, cwd: work }).mod.name, '@playwright/test');
  fakeModule(path.join(root, 'work'), 'playwright-core');
  assert.strictEqual(cs.findPlaywright({ globalRoot: none, cwd: work }).mod.name, 'playwright-core');
  fakeModule(path.join(root, 'work'), 'playwright');
  const r = cs.findPlaywright({ globalRoot: none, cwd: work });
  assert.strictEqual(r.mod.name, 'playwright');
  assert.strictEqual(r.reason, 'module:playwright');
  const other = fakeModule(path.join(root, 'other'), 'playwright-core');
  assert.strictEqual(cs.findPlaywright({ globalRoot: none, cwd: work, env: other }).reason, 'env');
  const byArg = cs.findPlaywright({ globalRoot: none, cwd: work, env: other, arg: fakeModule(path.join(root, 'arg'), '@playwright/test') });
  assert.strictEqual(byArg.reason, 'arg');
  const miss = cs.findPlaywright({ globalRoot: none, cwd: work, arg: path.join(root, 'none') });
  assert.strictEqual(miss.reason, 'module:playwright');
  assert.ok(miss.searched[0].endsWith('none'));
});

test('playwright 찾기: 가까운 곳에 없으면 전역 npm 폴더. npm i -g 만 한 사용자의 검사가 환경 변수 없이 모듈을 찾음', (t) => {
  const root = tmp(t, 'cs-pwg-');
  const work = path.join(root, 'work');
  fs.mkdirSync(work);
  const win = process.platform === 'win32';
  const lib = win ? path.join(root, 'pre') : path.join(root, 'pre', 'lib');
  fakeModule(lib, 'playwright');
  const far = cs.findPlaywright({ cwd: work, globalRoot: () => path.join(lib, 'node_modules') });
  assert.deepStrictEqual([far.mod.name, far.reason], ['playwright', 'npm-global:playwright']);
  fakeModule(work, 'playwright-core');
  assert.strictEqual(cs.findPlaywright({ cwd: work, globalRoot: () => assert.fail('가까운 곳에 있으면 npm 을 부르지 않음') }).reason, 'module:playwright-core');
  fs.rmSync(path.join(work, 'node_modules'), { recursive: true });
  const html = path.join(root, 'x.html');
  fs.writeFileSync(html, '<!DOCTYPE html><p>x</p>');
  const env = Object.assign({}, process.env, { npm_config_prefix: path.join(root, 'pre'), PLAYWRIGHT_BROWSERS_PATH: path.join(root, 'nobrowser') });
  ['SINGLE_MOCKUP_PLAYWRIGHT', 'SINGLE_MOCKUP_CHROMIUM', 'NODE_PATH'].forEach((k) => delete env[k]);
  const r = spawnSync(process.execPath, [CS, html, '--browser', 'on'], { cwd: work, encoding: 'utf8', env });
  // 가짜 모듈까지는 찾고, 없는 브라우저에서 멈춤
  assert.strictEqual(r.status, 2, r.stderr);
  assert.match(r.stderr + r.stdout, /브라우저 실행 파일을 못 찾음/);
});

// playwright 는 자기 engines 보다 낮은 Node 에서 불러오면 process.exit(1) 을 부름. 그것을 흉내 낸 모듈. 돌려주는 값은 불러올 파일
function pickyModule(root, name, node) {
  const file = fs.realpathSync(path.join(fakeModule(root, name), 'index.js')); // macOS 의 임시 폴더는 링크
  fs.writeFileSync(path.join(path.dirname(file), 'package.json'), JSON.stringify({ name, version: '9.9.9', main: 'index.js', engines: { node } }));
  fs.writeFileSync(file, 'console.error("Please update your version of Node.js."); process.exit(1);');
  return file;
}
const refusal = (file, node) => 'playwright 9.9.9 에는 Node ' + node + ' 이상이 필요함(지금 ' + process.versions.node + '): ' + file;

test('playwright 가 이 Node 보다 높은 Node 를 요구해도 정적 검사와 JSON 이 남음. auto 는 종료 0, on 과 --playwright 는 종료 2', (t) => {
  const root = tmp(t, 'cs-pwn-');
  const file = pickyModule(path.join(root, 'work'), 'playwright', '>=99');
  const html = path.join(root, 'demo.html');
  fs.writeFileSync(html, demo());
  const env = Object.assign({}, process.env, { npm_config_prefix: path.join(root, 'pre') });
  ['SINGLE_MOCKUP_PLAYWRIGHT', 'SINGLE_MOCKUP_CHROMIUM', 'NODE_PATH'].forEach((k) => delete env[k]);
  const given = ['--playwright', path.dirname(file)];
  for (const [args, exit] of [[[], 0], [['--browser', 'on'], 2], [given, 2], [given.concat('--browser', 'on'), 2]]) {
    const json = path.join(root, 'r' + args.length + '.json');
    const r = spawnSync(process.execPath, [CS, html, '--json', json].concat(args), { cwd: path.join(root, 'work'), encoding: 'utf8', env });
    const what = args.join(' ') + '\n' + r.stderr;
    assert.strictEqual(r.status, exit, what);
    for (const report of [lastJson(r), JSON.parse(fs.readFileSync(json, 'utf8'))]) {
      assert.deepStrictEqual([report.exit, report.partial, report.static.pass, report.browser.ran], [exit, true, 8, false], what);
      assert.strictEqual(report.browser.reason, refusal(file, '99'), what);
    }
    assert.ok(r.stderr.includes('브라우저 검사 안 함: ' + refusal(file, '99')), what);
  }
});

test('playwright 찾기: 이 Node 로 못 쓰는 것은 지나쳐 다음 것을 씀. 요구하는 판과 같은 Node 면 씀', (t) => {
  const root = tmp(t, 'cs-pwn-');
  const [major, minor, patch] = process.versions.node.split('.').map((n) => parseInt(n, 10));
  const over = major + '.' + minor + '.' + (patch + 1);
  const file = pickyModule(root, 'playwright', '>=' + over);
  const find = (more) => cs.findPlaywright(Object.assign({ globalRoot: none, cwd: root }, more));
  assert.deepStrictEqual([find().mod, find().reason], [null, refusal(file, over)]);
  const enough = fakeModule(root, 'playwright-core');
  fs.writeFileSync(path.join(enough, 'package.json'), JSON.stringify({ name: 'playwright-core', main: 'index.js', engines: { node: '>=' + major + '.' + minor } }));
  assert.strictEqual(find().reason, 'module:playwright-core');
  assert.strictEqual(find({ env: file }).reason, 'module:playwright-core');
});

// npm 은 홈 폴더에서 부르므로 Windows 의 cmd.exe 는 홈에 놓인 npm.cmd 를 PATH 의 것보다 먼저 잡음
test('playwright 찾기: 전역 npm 폴더는 PATH 의 npm 에게 묻고, 홈 폴더에 놓인 같은 이름의 파일은 부르지 않음', () => {
  const npm = plantedNpm();
  try {
    const code = 'import { npmGlobalRoot } from ' + JSON.stringify(new URL('./check-single.mjs', import.meta.url).href) + '; console.log(npmGlobalRoot());';
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env: npm.env });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(npm.result(), { seen: '1', planted: false });
    assert.strictEqual(r.stdout.trim(), npm.root);
  } finally {
    npm.remove();
  }
});

function fakeExe(root, rel) {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, '');
  return p;
}

test('브라우저 찾기: 기대 판 chromium-1208 없음, chromium-1223 있음이면 1223 으로 대체하고 보고', (t) => {
  const root = tmp(t, 'cs-br-');
  fakeExe(root, 'chromium-999/chrome-linux64/chrome');
  const want = fakeExe(root, 'chromium-1223/chrome-linux64/chrome');
  fakeExe(root, 'chromium_headless_shell-1222/chrome-headless-shell-linux64/chrome-headless-shell');
  const r = cs.findChromium({ defaultPath: path.join(root, 'chromium-1208/chrome-linux64/chrome'), browsersPath: root });
  assert.strictEqual(r.path, want);
  assert.strictEqual(r.reason, 'fallback-latest');
  assert.ok(r.note.indexOf('chromium-1208') >= 0 && r.note.indexOf('chromium-1223') >= 0);
});

test('브라우저 찾기: headless shell 만 있으면 그것을 고름', (t) => {
  const root = tmp(t, 'cs-br-');
  const want = fakeExe(root, 'chromium_headless_shell-1223/chrome-headless-shell-linux64/chrome-headless-shell');
  fs.mkdirSync(path.join(root, 'chromium-1300'));
  const r = cs.findChromium({ defaultPath: path.join(root, 'chromium-1208/chrome-linux64/chrome'), browsersPath: root });
  assert.strictEqual(r.path, want);
  assert.strictEqual(r.reason, 'fallback-headless-shell');
});

test('브라우저 찾기: 기본 판의 headless shell 이 있으면 전체판보다 먼저, 대체할 때 번호가 같으면 headless shell', (t) => {
  const root = tmp(t, 'cs-br-');
  const full = (n) => fakeExe(root, 'chromium-' + n + '/chrome-linux64/chrome');
  const shell = (n) => fakeExe(root, 'chromium_headless_shell-' + n + '/chrome-headless-shell-linux64/chrome-headless-shell');
  const def = path.join(root, 'chromium-1208/chrome-linux64/chrome');
  const ask = () => { const r = cs.findChromium({ defaultPath: def, browsersPath: root }); return [r.path, r.reason, Boolean(r.note)]; };
  const latest = [full(1223), shell(1223)][1];
  assert.deepStrictEqual(ask(), [latest, 'fallback-headless-shell', true]);
  full(1208);
  assert.deepStrictEqual(ask(), [def, 'playwright-default', false]);
  const beside = shell(1208);
  assert.deepStrictEqual(ask(), [beside, 'playwright-headless-shell', false]);
  fs.rmSync(def); // playwright install --only-shell
  assert.deepStrictEqual(ask(), [beside, 'playwright-headless-shell', false]);
});

// 띄운 방법과, 영구 컨텍스트면 그때 프로필 폴더에 든 것을 적는 가짜 playwright. persistent 가 null 이면 옛 판처럼 browser() 가 null
function fakePw(calls, persistent) {
  return { mod: { chromium: {
    launch: async (o) => { calls.push(['launch', o.executablePath]); return 'plain'; },
    launchPersistentContext: async (dir, o) => {
      calls.push(['persistent', o.executablePath, o.args, path.dirname(dir), JSON.parse(fs.readFileSync(path.join(dir, 'Local State'), 'utf8'))]);
      return { browser: () => persistent, close: async () => { calls.push(['close']); } };
    }
  } } };
}

test('브라우저 띄우기: Windows 의 전체판은 빈 암호 확인의 답을 미리 쓴 프로필로, headless shell 과 다른 OS 는 그대로', async (t) => {
  const dir = tmp(t, 'cs-launch-');
  const exe = (name) => path.join(dir, name);
  const run = async (name, platform, persistent) => {
    const calls = [];
    const b = await cs.launchBrowser({ pw: fakePw(calls, persistent), cr: { path: exe(name) } }, ['--x'], dir, platform);
    return [b, calls];
  };
  const seeded = ['persistent', exe('chrome.exe'), ['--x'], dir, { password_manager: { os_password_blank: false, os_password_last_changed: '9223372036854775807' } }];
  assert.deepStrictEqual(await run('chrome.exe', 'win32', 'seeded'), ['seeded', [seeded]]);
  assert.deepStrictEqual(await run('chrome.exe', 'win32', null), ['plain', [seeded, ['close'], ['launch', exe('chrome.exe')]]]);
  for (const [name, platform] of [['chrome-headless-shell.exe', 'win32'], ['headless_shell.exe', 'win32'], ['chrome', 'linux'], ['chrome', 'darwin']]) {
    assert.deepStrictEqual(await run(name, platform, 'seeded'), ['plain', [['launch', exe(name)]]], name + ' ' + platform);
  }
});

// ---------- 임시 폴더 정리 ----------

// launch 가 code 를 도는 가짜 playwright 로 검사를 돌림. {status, signal, stdout, stderr, report, left: --tmp 에 남은 이름}
function runFake(t, code) {
  const dir = tmp(t);
  const at = (name) => path.join(dir, name);
  fs.writeFileSync(at('demo.html'), demo());
  fs.writeFileSync(at('chrome'), '');
  fs.mkdirSync(at('pw'));
  fs.writeFileSync(at('pw/index.js'), 'const fs = require("fs");\nconst marks = ' + JSON.stringify(at('marks')) + ';\n' +
    'module.exports = { chromium: { executablePath: () => "", launch: async (opts) => {\n' + code + '\n} } };\n' +
    'module.exports.chromium.launchPersistentContext = async (d, opts) => ({ browser: () => module.exports.chromium.launch(opts) });\n');
  const args = [CS, at('demo.html'), '--browser', 'on', '--playwright', at('pw'), '--chromium', at('chrome'), '--tmp', at('t'), '--json', at('r.json')];
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => child.kill('SIGKILL'), 60000);
    const out = { stdout: '', stderr: '' };
    ['stdout', 'stderr'].forEach((k) => child[k].setEncoding('utf8').on('data', (d) => { out[k] += d; }));
    child.on('close', (status, signal) => {
      clearTimeout(timer);
      const read = (name) => (fs.existsSync(at(name)) ? fs.readFileSync(at(name), 'utf8') : null);
      resolve(Object.assign(out, { status, signal, report: JSON.parse(read('r.json')), marks: read('marks'), left: fs.readdirSync(at('t')) }));
    });
  });
}
// 검사 도구의 임시 폴더를 지우려 하면 던지게 함(Windows 의 잠긴 파일). import 로 받은 이름에도 닿게 맞춤
const LOCKED = (where, name) => `const real_${name} = ${where}.${name};
${where}.${name} = function (p) {
  if (!/check-single-/.test(String(p))) return real_${name}.apply(${where}, arguments);
  const e = Object.assign(new Error("EPERM, Permission denied"), { code: "EPERM" });
  ${name === 'rm' ? 'return Promise.reject(e)' : 'throw e'};
};
require("module").syncBuiltinESMExports();
`;

test('임시 폴더를 못 지워도 끝난 정적 결과와 종료 코드가 그대로이고, 남은 폴더를 표준 오류에 알림', async (t) => {
  const r = await runFake(t, LOCKED('fs', 'rmSync') + LOCKED('fs.promises', 'rm') + 'throw new Error("못 띄움");');
  assert.strictEqual(r.status, 2, r.stderr);
  assert.deepStrictEqual([r.report.static && r.report.static.pass, r.report.browser && r.report.browser.reason], [8, '브라우저 단계 오류: 못 띄움']);
  assert.strictEqual(r.left.length, 1);
  assert.ok(r.stderr.includes('경고: 임시 폴더를 지우지 못함') && r.stderr.includes(r.left[0]), r.stderr);
});

// Windows 의 rmSync 는 maxRetries 를 줘도 잠긴 파일에 바로 던지고, removeTree 는 기다리는 동안 다른 일을 막음
test('임시 폴더 지우기는 잠긴 파일을 다시 시도하는 fs.promises.rm 으로 함', async (t) => {
  const r = await runFake(t, LOCKED('fs', 'rmSync') + LOCKED('fs', 'rmdirSync') + 'throw new Error("못 띄움");');
  assert.deepStrictEqual([r.status, r.left, r.report.static && r.report.static.pass], [2, [], 8], r.stderr);
  assert.ok(!r.stderr.includes('경고: 임시 폴더'), r.stderr);
});

// 받은 신호를 자기에게 보냄. Windows 의 process.kill 은 신호를 전하지 않고 바로 끝냄
const RAISE = (name) => `if (process.platform === "win32") process.emit("${name}", "${name}"); else process.kill(process.pid, "${name}");\n`;
const HANG = 'setInterval(() => {}, 1000);\nreturn new Promise(() => {});'; // 뜨지 않는 브라우저 프로세스가 잡고 있는 것처럼
const SIGNALS = [['SIGHUP', 129], ['SIGINT', 130], ['SIGTERM', 143]];

test('브라우저가 뜨기 전에 SIGINT, SIGTERM, SIGHUP 을 받으면 임시 폴더를 지우고 128+신호 번호로 끝남', async (t) => {
  await Promise.all(SIGNALS.map(async ([name, code]) => {
    const hung = await runFake(t, RAISE(name) + HANG);
    assert.deepStrictEqual([hung.status, hung.signal, hung.left, hung.report], [code, null, [], null], name + ' ' + hung.stderr);
  }));
});

test('띄우는 도중에 신호를 받으면 뜬 브라우저를 닫은 뒤 끝나고, 검사 결과를 내지 않음. 한 번 더 받으면 기다리지 않음', async (t) => {
  const browser = '({ isConnected: () => false, newContext: async () => { throw new Error("닫힘"); }, close: async () => { fs.appendFileSync(marks, "닫음"); } })';
  const late = await runFake(t, RAISE('SIGTERM') + 'await new Promise((r) => setTimeout(r, 500));\nreturn ' + browser + ';');
  assert.deepStrictEqual([late.status, late.left, late.report, late.stdout], [143, [], null, ''], late.stderr);
  assert.match(late.marks || '', /^(닫음)+$/);
  const t0 = Date.now();
  const twice = await runFake(t, RAISE('SIGINT') + 'setTimeout(() => {' + RAISE('SIGINT') + '}, 300);\n' + HANG);
  assert.deepStrictEqual([twice.status, twice.left], [130, []], twice.stderr);
  assert.ok(Date.now() - t0 < 4000, (Date.now() - t0) + 'ms');
  const locked = await runFake(t, LOCKED('fs', 'rmdirSync') + RAISE('SIGINT') + 'setTimeout(() => {' + RAISE('SIGINT') + '}, 300);\n' + HANG);
  assert.deepStrictEqual([locked.status, locked.left.length], [130, 1], locked.stderr);
  assert.ok(locked.stderr.includes('경고: 임시 폴더를 지우지 못함') && locked.stderr.includes(locked.left[0]), locked.stderr);
});

test('브라우저 찾기: 아무것도 없으면 경로 없음과 이유', (t) => {
  const root = tmp(t, 'cs-br-');
  const r = cs.findChromium({ defaultPath: path.join(root, 'chromium-1208/chrome-linux64/chrome'), browsersPath: root });
  assert.strictEqual(r.path, null);
  assert.ok(r.reason.length > 0);
  assert.ok(r.searched.indexOf(root) >= 0);
  assert.strictEqual(cs.findChromium({ browsersPath: path.join(root, 'none') }).path, null);
});

test('브라우저 찾기: 인자, 환경 변수, playwright 기본 경로가 대체보다 먼저', (t) => {
  const root = tmp(t, 'cs-br-');
  fakeExe(root, 'chromium-1223/chrome-linux64/chrome');
  const def = fakeExe(root, 'chromium-1208/chrome-linux64/chrome');
  const env = fakeExe(root, 'env/chrome');
  const arg = fakeExe(root, 'arg/chrome');
  assert.strictEqual(cs.findChromium({ defaultPath: def, browsersPath: root }).reason, 'playwright-default');
  assert.strictEqual(cs.findChromium({ env, defaultPath: def, browsersPath: root }).path, env);
  assert.strictEqual(cs.findChromium({ arg, env, defaultPath: def, browsersPath: root }).reason, 'arg');
});

test('브라우저 찾기: 폴더를 정하지 않으면 OS 마다 playwright 의 기본 폴더를 봄', (t) => {
  const mac = 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
  // [platform, 환경, 홈 아래 기본 폴더, 실행 파일]
  const cases = [['win32', { LOCALAPPDATA: 'D' }, 'D', 'chromium-1223/chrome-win64/chrome.exe'], ['win32', {}, 'AppData/Local', 'chromium-1223/chrome-win64/chrome.exe'],
    ['win32', {}, 'AppData/Local', 'chromium_headless_shell-1223/chrome-headless-shell-win64/chrome-headless-shell.exe'],
    ['win32', {}, 'AppData/Local', 'chromium_headless_shell-999/chrome-win/headless_shell.exe'], ['darwin', {}, 'Library/Caches', 'chromium_headless_shell-999/chrome-mac/headless_shell'],
    ['darwin', { LOCALAPPDATA: 'D', XDG_CACHE_HOME: 'D' }, 'Library/Caches', 'chromium-1223/chrome-mac-arm64/' + mac], ['darwin', {}, 'Library/Caches', 'chromium-1223/chrome-mac-x64/' + mac],
    ['linux', {}, '.cache', 'chromium-1223/chrome-linux-arm64/chrome'], ['linux', {}, '.cache', 'chromium_headless_shell-1223/chrome-headless-shell-linux-arm64/chrome-headless-shell'],
    ['linux', { LOCALAPPDATA: 'D' }, '.cache', 'chromium-1223/chrome-linux64/chrome'], ['linux', { XDG_CACHE_HOME: 'D' }, 'D', 'chromium-1223/chrome-linux/chrome']];
  for (const [platform, vars, dir, rel] of cases) {
    const home = tmp(t, 'cs-home-');
    const abs = Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, path.join(home, v)]));
    const want = fakeExe(path.join(home, dir, 'ms-playwright'), rel);
    const ask = (o) => cs.findChromium(Object.assign({ home, platform, vars: abs, defaultPath: path.join(home, 'none') }, o));
    assert.strictEqual(ask().path, want, platform + ' ' + dir);
    const other = ask({ browsersPath: path.join(home, 'other') });
    assert.deepStrictEqual([other.path, other.searched[1]], [null, path.join(home, 'other')]);
  }
});

test('놓친 요청의 상대 경로: Windows 의 드라이브 글자가 있어도 원본과 단일판이 같은 이름', () => {
  const vroot = 'file:///C:/work/out/.mock-vroot/';
  const site = 'file:///C:/work/site/';
  for (const name of ['api/x', 'img/none.png', '자료/없음 1.png']) {
    for (const orig of ['file:///C:/' + encodeURI(name), 'file:///d:/' + encodeURI(name) + '?a=1#x', 'file:///' + encodeURI(name), site + encodeURI(name)]) {
      assert.deepStrictEqual([cs.apiRel(orig, site), cs.apiRel(vroot + encodeURI(name), vroot)], [name, name], orig);
    }
  }
  assert.strictEqual(cs.apiRel('http://127.0.0.1:9/C:x/a', site), 'C:x/a');
});

// ---------- PNG, 편집, 서버 ----------

function crc32(buf) {
  let c = ~0;
  for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return ~c >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
// 줄마다 필터 0, 1(sub), 2(up) 를 돌려 씀
function encodePng(w, h, color, px) {
  const ch = color === 6 ? 4 : 3;
  const rows = [];
  for (let y = 0; y < h; y++) {
    const f = y % 3;
    const row = Buffer.alloc(w * ch + 1);
    row[0] = f;
    for (let x = 0; x < w * ch; x++) {
      const v = px[y * w * ch + x];
      const pred = f === 1 ? (x >= ch ? px[y * w * ch + x - ch] : 0) : f === 2 ? (y ? px[(y - 1) * w * ch + x] : 0) : 0;
      row[1 + x] = (v - pred) & 255;
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = color;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

test('PNG 풀기와 화소 차이 비율', () => {
  const rgb = Array.from({ length: 4 * 3 * 3 }, (_, i) => (i * 37) % 256);
  const a = cs.decodePng(encodePng(4, 3, 2, rgb));
  assert.strictEqual(a.w, 4);
  assert.strictEqual(a.rgba[4 * 5 + 1], rgb[3 * 5 + 1]);
  assert.strictEqual(a.rgba[4 * 5 + 3], 255);
  const rgba = Array.from(a.rgba);
  const b = cs.decodePng(encodePng(4, 3, 6, rgba));
  assert.strictEqual(cs.diffRatio(a, b, 0), 0);
  rgba[0] = (rgba[0] + 100) % 256;
  assert.strictEqual(cs.diffRatio(a, cs.decodePng(encodePng(4, 3, 6, rgba)), 8), 1 / 12);
  assert.throws(() => cs.decodePng(Buffer.from('not png')));
});

test('편집: 선언 값을 바꾸고, 없으면 마지막 디자인 블록에 덧붙임', () => {
  const html = demo();
  const r = cs.editDesign(html, { selector: ':root', prop: '--brand', value: '#ff00ff' });
  assert.strictEqual(r.method, 'replaced');
  assert.ok(r.html.indexOf('--brand: #ff00ff;') > 0 && r.html.indexOf('--brand-dark: #003d7a;') > 0);
  assert.strictEqual(r.html.length, html.length);
  const a = cs.editDesign(html, { selector: '.nothing', prop: 'color', value: 'red' });
  assert.strictEqual(a.method, 'appended');
  assert.strictEqual(a.block, 'css/layout.css');
  assert.strictEqual(cs.runStatic(a.html).fail, 0);
  const layered = html.replace(/(<style data-src="css\/design.css">)([\s\S]*?)(<\/style>)/,
    '$1@layer base { @media screen { $2 } }$3');
  const l = cs.editDesign(layered, { selector: 'button.accent', prop: 'background', value: '#ff00ff' });
  assert.strictEqual(l.method, 'replaced');
  assert.ok(l.html.indexOf('button.accent { color: var(--accent-text); background: #ff00ff;') > 0);
  // 괄호 안 쉼표가 든 선택자, 선택자 목록 통째, 정해 준 블록에 덧붙이기
  const tricky = insertDesign(html, '@layer base { :where([data-x="a,b"]:is(body, .app)), .other { color: red; } }');
  const w = cs.editDesign(tricky, { selector: ':where([data-x="a,b"]:is(body, .app))', prop: 'color', value: '#ff00ff' });
  assert.strictEqual(w.method, 'replaced');
  assert.ok(w.html.indexOf('.other { color: #ff00ff; }') > 0);
  assert.strictEqual(cs.editDesign(html, { selector: 'h1, h2, h3', prop: 'margin', value: '0' }).method, 'replaced');
  const blk = cs.editDesign(html, { selector: '.none', prop: 'color', value: 'red', block: 'css/design.css' });
  assert.strictEqual(blk.block, 'css/design.css');
  // 켜진 블록의 이름을 주면 그 안에서만 고침. 켜진 블록이 없으면 고치지 않음
  const on = ['none.css', 'css/design.css'];
  assert.strictEqual(cs.editDesign(html, { selector: '.none', prop: 'color', value: 'red' }, on).block, 'css/design.css');
  assert.strictEqual(cs.editDesign(html, { selector: '.none', prop: 'color', value: 'red' }, []).html, null);
});

test('편집: 같은 선택자가 여러 번 있으면 모두 바꿈. 화면에 적용되지 않는 @media 안의 것만 바꾸지 않음', () => {
  const html = insertDesign(demo(), '@media print { .twice { color: black; } }\n.twice { color: red; color: blue !important; margin: 0 }');
  const r = cs.editDesign(html, { selector: '.twice', prop: 'color', value: '#ff00ff' });
  assert.deepStrictEqual([r.method, r.block], ['replaced', 'css/design.css']);
  assert.ok(r.html.indexOf('@media print { .twice { color: #ff00ff; } }\n.twice { color: #ff00ff; color: #ff00ff !important; margin: 0 }') > 0);
});

function get(url, method) {
  return new Promise((resolve) => {
    const req = http.request(url, { method: method || 'GET', agent: false }, (res) => {
      const parts = [];
      res.on('data', (d) => parts.push(d));
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body: Buffer.concat(parts).toString('utf8') }));
    });
    req.on('error', (e) => resolve({ error: e.code || String(e) }));
    req.end();
  });
}

test('원본 서버: 응답 표 정확, 근사, 폴링 순서와 페이지마다 되감기, 녹화 밖 API 는 연결 끊음', async () => {
  const srv = await cs.startServer(DEMO, JSON.parse(fs.readFileSync(MOCK, 'utf8')));
  try {
    assert.match((await get(srv.url + 'api/items?sort=name&page=1')).body, /"page":1/);
    assert.match((await get(srv.url + 'api/items?page=2&sort=name')).body, /"page":1/);
    const st = [];
    for (let i = 0; i < 4; i++) st.push(JSON.parse((await get(srv.url + 'api/status')).body).step);
    assert.deepStrictEqual(st, [1, 2, 3, 3]);
    assert.strictEqual((await get(srv.url + 'index.html')).status, 200);
    assert.strictEqual(JSON.parse((await get(srv.url + 'api/status')).body).step, 1);
    assert.strictEqual((await get(srv.url + 'api/items', 'POST')).status, 201);
    assert.ok((await get(srv.url + 'api/unrecorded')).error);
    const md = await get(srv.url + 'files/guide.md');
    assert.strictEqual(md.status, 200);
    assert.match(md.type, /text\/markdown/);
    assert.strictEqual((await get(srv.url + 'img/none.png')).status, 404);
  } finally {
    await srv.close();
  }
});

test('원본 서버: / 로 끝나는 API 도 녹화 순서대로 답하고, 다른 API 의 순서를 되돌리지 않음', async (t) => {
  const seq = (p) => ({ method: 'GET', path: p, query: '', seq: ['A', 'B'].map((body) => ({ status: 200, headers: {}, body, enc: 'utf8' })) });
  const srv = await cs.startServer(tmp(t), { version: 1, apiPrefixes: ['/api'], routes: [seq('/api/items'), seq('/api/items/')] });
  t.after(() => srv.close());
  const ask = async (p, n) => { const out = []; for (let i = 0; i < n; i++) out.push((await get(srv.url + p)).body); return out; };
  assert.deepStrictEqual(await ask('api/items/', 3), ['A', 'B', 'B']);
  assert.deepStrictEqual(await ask('api/items', 1), ['A']);
  await ask('api/items/', 1);
  await get(srv.url + 'api/none/'); // 녹화 밖 API
  assert.deepStrictEqual(await ask('api/items', 1), ['B']);
});

test('원본 서버: 이름에 한글과 공백이 든 파일을 퍼센트 인코딩 주소로 내줌', async (t) => {
  const site = tmp(t);
  fs.mkdirSync(path.join(site, 'files'));
  fs.writeFileSync(path.join(site, 'files', 'guide 안내.md'), '안내 글');
  const srv = await cs.startServer(site, null);
  try {
    const md = await get(srv.url + encodeURI('files/guide 안내.md'));
    assert.deepStrictEqual([md.status, md.body], [200, '안내 글']);
    assert.match(md.type, /text\/markdown/);
  } finally {
    await srv.close();
  }
});

test('원본 서버: HTML 의 charset 은 파일의 것을 따르고 바이트는 그대로', async (t) => {
  const site = tmp(t);
  const pages = { 'kr.html': [cp949('<meta charset="euc-kr"><p>똠방각하</p>'), 'text/html; charset=euc-kr'], 'plain.htm': [Buffer.from('<p>한글</p>'), 'text/html; charset=utf-8'],
    'none.html': [Buffer.from('<p>\xA9 2010</p>', 'latin1'), 'text/html'] };
  for (const [name, [buf]] of Object.entries(pages)) fs.writeFileSync(path.join(site, name), buf);
  const srv = await cs.startServer(site, null);
  try {
    for (const [name, [buf, type]] of Object.entries(pages)) {
      const res = await fetch(srv.url + name);
      assert.deepStrictEqual([res.headers.get('content-type'), Buffer.from(await res.arrayBuffer())], [type, buf], name);
    }
  } finally {
    await srv.close();
  }
});

test('원본 서버: origin 이 적힌 응답 표도 받아 답함', async () => {
  const route = (origin, body) => ({ origin, method: 'GET', path: '/api/a', query: '', seq: [{ status: 200, headers: {}, body, enc: 'utf8' }] });
  const srv = await cs.startServer(DEMO, { version: 1, apiPrefixes: ['/api'], pageOrigin: 'https://a.example.test',
    routes: [route('https://b.example.test', 'b'), route('https://a.example.test', 'a'), Object.assign(route('https://b.example.test', 'b'), { query: 'only=b' })] });
  try {
    assert.strictEqual((await get(srv.url + 'api/a')).body, 'a');
    // 정렬이 앞서도 다른 origin 의 답은 쓰지 않음
    assert.strictEqual((await get(srv.url + 'api/a?only=b')).body, 'a');
  } finally {
    await srv.close();
  }
});

test('원본 서버: 상태 글은 단일판과 같은 규칙. 녹화한 글, HTTP/2 의 빈 글, 칸이 없는 옛 응답 표', async () => {
  const seq = (p, status, more) => ({ method: 'GET', path: p, query: '', seq: [Object.assign({ status, headers: {}, body: 'x', enc: 'utf8' }, more)] });
  const srv = await cs.startServer(DEMO, { version: 1, apiPrefixes: ['/api'], routes: [seq('/api/own', 409, { statusText: 'Busy now' }), seq('/api/h2', 200, { statusText: '' }),
    seq('/api/ko', 500, { statusText: '실패\r\nX: 1' }), seq('/api/old', 200), seq('/api/old404', 404)] });
  const said = (p) => new Promise((resolve, reject) => { http.get(srv.url + p, (res) => { res.resume(); resolve([res.statusCode, res.statusMessage]); }).on('error', reject); });
  try {
    assert.deepStrictEqual(await Promise.all(['api/own', 'api/h2', 'api/ko', 'api/old', 'api/old404'].map(said)),
      [[409, 'Busy now'], [200, ''], [500, Buffer.from('실패  X: 1').toString('latin1')], [200, 'OK'], [404, '']]);
  } finally {
    await srv.close();
  }
});

test('원본 서버: 한글 머리 값은 UTF-8 바이트로, 잘못된 주소는 400, 폴더 밖은 403, 답하지 못한 요청은 500 이고 그 뒤에도 답함', async (t) => {
  const site = tmp(t);
  fs.writeFileSync(path.join(site, 'a.csv'), 'a');
  const route = (p, item) => ({ method: 'GET', path: p, query: '', seq: [Object.assign({ status: 200, headers: {}, body: '', enc: 'utf8' }, item)] });
  const name = 'attachment; filename="보고서.xlsx"';
  const srv = await cs.startServer(site, { version: 1, apiPrefixes: ['/api'], routes: [route('/api/file', { headers: { 'Content-Disposition': name } }),
    route('/api/lines', { headers: { 'X-A': 'a\r\nb' } }), route('/api/bad', { headers: { 'bad name': 'x' } }), route('/api/down', { status: 0 })] });
  // http.request 는 주소를 다듬으므로 주소를 그대로 줌
  const ask = (p) => new Promise((resolve) => {
    http.get({ host: '127.0.0.1', port: new URL(srv.url).port, path: p, agent: false }, (res) => { res.resume(); resolve([res.statusCode, res.headers]); })
      .on('error', (e) => resolve([e.code]));
  });
  try {
    assert.strictEqual(Buffer.from((await ask('/api/file'))[1]['content-disposition'], 'latin1').toString(), name);
    assert.strictEqual((await ask('/api/lines'))[1]['x-a'], 'a  b');
    assert.strictEqual((await ask('//'))[0], 400);
    assert.strictEqual((await ask('/..%2f..%2fcheck-single.mjs'))[0], 403); // 사이트 폴더 밖
    assert.strictEqual((await ask('/api/bad'))[0], 500);
    assert.deepStrictEqual(await ask('/api/down'), ['ECONNRESET']); // 녹화된 네트워크 실패
    const csv = await ask('/a.csv');
    assert.deepStrictEqual([csv[0], csv[1]['content-type']], [200, 'text/csv']);
    assert.strictEqual(srv.state.errors.length, 1);
    assert.match(srv.state.errors[0], /^GET \/api\/bad: .*bad name/);
  } finally {
    await srv.close();
  }
});

test('화면 전체가 한 색인지: 한 화소만 달라도 아님', () => {
  const flat = Array.from({ length: 4 * 3 * 4 }, (_, i) => [10, 20, 30, 255][i % 4]);
  assert.strictEqual(cs.isFlat(cs.decodePng(encodePng(4, 3, 6, flat))), true);
  flat[4 * 11] = 11;
  assert.strictEqual(cs.isFlat(cs.decodePng(encodePng(4, 3, 6, flat))), false);
});

test('--clock, --tmp: 시각이 아닌 값, 녹화 시각이 없는 단일 파일의 recorded, 폴더로 쓸 수 없는 --tmp 는 종료 2', (t) => {
  const dir = tmp(t);
  const file = path.join(dir, 'o.html');
  const run = (...args) => {
    const r = spawnSync(process.execPath, [CS, file, '--browser', 'off'].concat(args), { encoding: 'utf8' });
    return [r.status, r.stderr];
  };
  const html = demo();
  assert.match(html, /"clock":"2026-/);
  fs.writeFileSync(file, html);
  assert.strictEqual(run('--clock', 'recorded')[0], 0);
  assert.strictEqual(run('--clock', '2026-05-28T09:00:00Z', '--tmp', path.join(dir, 'new', 'tmp'))[0], 0);
  const bad = run('--clock', 'yesterday');
  assert.strictEqual(bad[0], 2);
  assert.match(bad[1], /--clock 은 recorded, ISO 시각/);
  const noDir = run('--tmp', file);
  assert.strictEqual(noDir[0], 2);
  assert.match(noDir[1], /--tmp 폴더를 만들 수 없음/);
  fs.writeFileSync(file, html.replace(/"clock":"2026[^"]*"/, '"clock":null'));
  const none = run('--clock', 'recorded');
  assert.strictEqual(none[0], 2);
  assert.match(none[1], /단일 파일에 녹화 시각이 없음/);
  assert.strictEqual(run()[0], 0);
});

test('--help 에 종료 코드 0, 1, 2 의 뜻이 있음', () => {
  const r = spawnSync(process.execPath, [CS, '--help'], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /^종료: 0 .*, 1 .*, 2 ./m);
});
