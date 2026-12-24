// common.mjs 와 네 도구의 실행 조건 시험(node:test). 임시 폴더는 os.tmpdir() 아래에만 만듦
import test from 'node:test';
import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { charsetOf, cssImports, cssMask, decodeCp949, decodeText, isUtf8Text, loadRuntime, outputConflict, relInside, sameFile, writeJson } from './common.mjs';
import { symlinkSkip } from '../../../scripts/test-fixtures/can-symlink.mjs';
import { cp949 } from '../../../scripts/test-fixtures/cp949-bytes.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const TOOLS = ['har-to-mock', 'build-single', 'check-single', 'workdir'];

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'common-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function node(args) { return spawnSync(process.execPath, args, { encoding: 'utf8' }); }
function lastJson(r) { return JSON.parse(r.stdout.trim().split('\n').pop()); }

// 링크를 거친 경로에서 아무 일도 안 하고 종료 0 이면, 결함 있는 파일의 검사도 통과로 보임
for (const tool of TOOLS) {
  test(tool + ': 링크 폴더 경로로 불러도 실제 경로와 같게 동작', (t) => {
    const link = path.join(tmp(t), 'link');
    fs.symlinkSync(here, link, 'junction');
    const help = node([path.join(link, tool + '.mjs'), '--help']);
    assert.strictEqual(help.status, 0, help.stderr);
    assert.ok(help.stdout.startsWith('쓰기: node ' + tool + '.mjs '), '사용법이 없음: ' + JSON.stringify(help.stdout));
    assert.strictEqual(help.stdout, node([path.join(here, tool + '.mjs'), '--help']).stdout);
    const bad = node([path.join(link, tool + '.mjs'), '--no-such-option']);
    assert.strictEqual(bad.status, 2);
    assert.strictEqual(lastJson(bad).tool, tool);
  });
  test(tool + ': 다른 모듈이 import 하면 명령을 실행하지 않음', () => {
    const url = new URL('./' + tool + '.mjs', import.meta.url).href;
    const r = node(['--input-type=module', '-e', 'await import(' + JSON.stringify(url) + ')']);
    assert.deepStrictEqual([r.status, r.stdout, r.stderr], [0, '', '']);
  });
}

test('도구들의 실패 보고: 표준 출력은 JSON 한 줄, 칸과 순서가 같음', () => {
  for (const tool of TOOLS) {
    const r = node([path.join(here, tool + '.mjs'), '--no-such-option']);
    assert.strictEqual(r.stdout.split('\n').length, 2, tool);
    const j = lastJson(r);
    assert.deepStrictEqual(Object.keys(j), ['tool', 'ok', 'exit', 'ms', 'error'], tool);
    assert.deepStrictEqual([j.tool, j.ok, j.exit], [tool, false, 2]);
    assert.match(j.error, /알 수 없는 (옵션|인자): --no-such-option/);
  }
});

test('reportFailure: 보고 파일에는 오류 전문, 표준 출력에는 준 오류 글, 돌려주는 값은 종료 코드', (t) => {
  const file = path.join(tmp(t), 'sub', 'rep.json');
  const script = 'import { reportFailure } from ' + JSON.stringify(new URL('./common.mjs', import.meta.url).href) + ';\n' +
    'process.exitCode = reportFailure({ tool: "x", exit: 1, t0: Date.now(), message: "첫 줄\\n둘째 줄", error: "첫 줄",' +
    ' log: "x: 멈춤", file: ' + JSON.stringify(file) + ' });';
  const r = node(['--input-type=module', '-e', script]);
  assert.strictEqual(r.status, 1, r.stderr);
  assert.strictEqual(r.stderr, 'x: 멈춤\n');
  assert.strictEqual(lastJson(r).error, '첫 줄');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { tool: 'x', ok: false, exit: 1, error: '첫 줄\n둘째 줄' });
});

test('reportFailure: 보고 파일을 쓸 수 없어도 JSON 한 줄을 내고 종료 2', (t) => {
  const file = path.join(tmp(t), 'plain.txt');
  fs.writeFileSync(file, 'x');
  const script = 'import { reportFailure } from ' + JSON.stringify(new URL('./common.mjs', import.meta.url).href) + ';\n' +
    'process.exitCode = reportFailure({ tool: "x", exit: 1, t0: Date.now(), message: "멈춤", error: "멈춤", log: "x: 멈춤", file: ' +
    JSON.stringify(path.join(file, 'rep.json')) + ' });';
  const r = node(['--input-type=module', '-e', script]);
  assert.strictEqual(r.status, 2, r.stderr);
  assert.deepStrictEqual([lastJson(r).exit, lastJson(r).error], [2, '멈춤']);
  assert.match(r.stderr, /보고 파일을 쓸 수 없음/);
});

test('sameFile, relInside: 링크, 아직 없는 파일, 대소문자만 다른 이름', (t) => {
  const dir = tmp(t);
  const link = path.join(dir, 'link');
  fs.mkdirSync(path.join(dir, 'real'));
  fs.symlinkSync(path.join(dir, 'real'), link, 'junction');
  fs.symlinkSync(path.join(dir, 'later'), path.join(dir, 'dangling'), 'junction');
  fs.writeFileSync(path.join(dir, 'real', 'a.txt'), 'a');
  assert.ok(sameFile(path.join(link, 'a.txt'), path.join(dir, 'real', 'a.txt')));
  assert.ok(sameFile(path.join(dir, 'dangling', 'x.json'), path.join(dir, 'later', 'x.json')));
  assert.ok(sameFile(path.join(link, 'new', 'b.txt'), path.join(dir, 'real', 'new', 'b.txt')));
  assert.ok(!sameFile(path.join(link, 'b.txt'), path.join(dir, 'real', 'a.txt')));
  const names = [path.join(dir, 'New.json'), path.join(dir, 'new.json')];
  assert.deepStrictEqual(['win32', 'darwin', 'linux'].map((p) => sameFile(names[0], names[1], p)), [true, true, false]);
  assert.strictEqual(relInside(path.join(dir, 'real'), path.join(link, 'x', 'c.txt')), 'x/c.txt');
  assert.deepStrictEqual([dir, path.join(dir, 'real'), path.join(dir, 'real2')].map((p) => relInside(path.join(dir, 'real'), p)), [null, null, null]);
});

test('sameFile, relInside: 가리키는 파일이 아직 없는 링크, 링크를 거친 링크, 서로 가리키는 링크', { skip: symlinkSkip }, (t) => {
  const dir = tmp(t);
  const at = (...names) => path.join(dir, ...names);
  fs.mkdirSync(at('sub'));
  fs.symlinkSync(at('n.html'), at('abs'));
  fs.symlinkSync(path.join('..', 'n.html'), at('sub', 'rel'));
  fs.symlinkSync(at('sub', 'rel'), at('chain'));
  fs.symlinkSync(at('loop2'), at('loop1'));
  fs.symlinkSync(at('loop1'), at('loop2'));
  for (const name of ['abs', path.join('sub', 'rel'), 'chain']) assert.ok(sameFile(at(name), at('n.html')), name);
  assert.ok(!sameFile(at('abs'), at('other.html')));
  assert.ok(!sameFile(at('loop1'), at('n.html')));
  assert.strictEqual(relInside(dir, at('chain')), 'n.html');
});

test('outputConflict: 사이트 안에서 도구가 만든 파일과 새 파일은 통과, 남의 파일은 사유', (t) => {
  const site = tmp(t);
  const file = path.join(site, 'own.json');
  const isOwn = (text) => text === 'own';
  fs.writeFileSync(file, 'own');
  assert.strictEqual(outputConflict([{ flag: '--report', file, isOwn }, { flag: '--out', file: undefined }], [], site), null);
  fs.writeFileSync(file, 'other');
  assert.match(outputConflict([{ flag: '--report', file, isOwn }], [], site), /--report .*도구가 만들지 않은 파일/);
  assert.strictEqual(outputConflict([{ flag: '--report', file, isOwn }], [], undefined), null);
  assert.strictEqual(outputConflict([{ flag: '--report', file: path.join(site, 'new.json'), isOwn }], [], site), null);
});

test('outputConflict: 사이트의 파일과 링크로 이어진 바깥 파일은 사유, 도구가 만든 파일과 이어지지 않은 파일은 통과', (t) => {
  const dir = tmp(t);
  const site = path.join(dir, 'site');
  const at = (name) => path.join(dir, 'out', name);
  fs.mkdirSync(path.join(site, 'css'), { recursive: true });
  fs.mkdirSync(at('shared'), { recursive: true });
  fs.writeFileSync(path.join(site, 'css', 'a.css'), 'a');
  for (const name of ['c.css', path.join('shared', 'd.css')]) fs.writeFileSync(at(name), name);
  fs.linkSync(path.join(site, 'css', 'a.css'), at('a.css'));
  fs.symlinkSync(at('shared'), path.join(site, 'shared'), 'junction');
  fs.symlinkSync(site, path.join(site, 'loop'), 'junction');
  const why = (name, isOwn) => outputConflict([{ flag: '--report', file: at(name), isOwn }], [], site);
  for (const name of ['a.css', path.join('shared', 'd.css')]) {
    assert.match(why(name) || '', /--report .*도구가 만들지 않은 파일/, name);
    assert.strictEqual(why(name, () => true), null, name);
  }
  assert.deepStrictEqual([why('c.css'), why('new.json')], [null, null]);
});

test('outputConflict: 사이트 안 파일 링크가 가리키는 바깥 파일은 사유, 도구가 만든 파일이면 통과', { skip: symlinkSkip }, (t) => {
  const dir = tmp(t);
  const site = path.join(dir, 'site');
  const file = path.join(dir, 'b.css');
  fs.mkdirSync(site);
  fs.writeFileSync(file, 'b');
  fs.symlinkSync(file, path.join(site, 'b.css'));
  assert.match(outputConflict([{ flag: '--report', file }], [], site) || '', /--report .*도구가 만들지 않은 파일/);
  assert.strictEqual(outputConflict([{ flag: '--report', file, isOwn: () => true }], [], site), null);
});

test('writeJson: 없는 폴더를 만들고 들여쓴 JSON 과 끝 줄바꿈을 씀', (t) => {
  const file = path.join(tmp(t), 'a', 'b.json');
  writeJson(file, { a: [1] });
  assert.strictEqual(fs.readFileSync(file, 'utf8'), '{\n  "a": [\n    1\n  ]\n}\n');
});

test('loadRuntime: mock-runtime.js 의 순수 함수를 돌려줌', () => {
  const rt = loadRuntime();
  assert.strictEqual(rt.unescapeText('\uE000\uE002b>'), '<b>');
});

// ---------- 인코딩 ----------

const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');
const TRAILS = Array.from({ length: 0xBE }, (v, i) => i + 0x41).filter((t) => t <= 0x5A || (t >= 0x61 && t <= 0x7A) || t >= 0x81);

// 해시와 수는 Python 3.6 의 cp949 코덱으로 만든 값. Chromium 145 의 TextDecoder("euc-kr") 도 모든 쌍에서 같았음
test('decodeCp949: 확장 한글 8822자와 CP949 의 글자 17048자 모두 Python cp949 와 같음', () => {
  const all = [];
  for (let lead = 0x81; lead <= 0xFE; lead++) for (const t of TRAILS) {
    const r = decodeCp949(Buffer.from([lead, t]));
    if (!r.bad) all.push([Buffer.from([lead, t]), r.text]);
  }
  const hashes = (list) => [list.length, sha(Buffer.concat(list.map((x) => x[0]))), sha(list.map((x) => x[1]).join(''))];
  const ext = all.filter(([b, c]) => c >= '\uAC00' && c <= '\uD7A3' && (b[0] < 0xA1 || b[1] < 0xA1));
  assert.deepStrictEqual(hashes(ext), [8822, '0517bbe03d0374cb4cbcace099942ec1f9ae87321eee7f6d0eb40f69eb90b655',
    '63669c57b18d6977eafa8d3ca34b9e7bbd3ee9e05c63f1d1c702efcaf4a77eeb']);
  assert.deepStrictEqual(hashes(all), [17048, '81be55bf629f18deb2c23f09a05f289d1ad3e7de45971a145ee7645572a3b2e6',
    'f49bf642f090c1ce9815815ce783022b6deebb12346af361db70c72d9d7bb59d']);
  assert.deepStrictEqual(decodeCp949(cp949('a 똠방각하 뷁 b')), { text: 'a 똠방각하 뷁 b', bad: 0 });
});

// 기대 글은 Chromium 의 TextDecoder("euc-kr") 결과. 바이트 수는 U+FFFD 가 삼킨 바이트
test('decodeCp949: 못 푸는 바이트는 브라우저와 같은 U+FFFD 와 바이트 수. 사용자 정의 영역도 못 푼 것으로 봄', () => {
  const cases = [['c9a141', '\uFFFDA', 2], ['fefe', '\uFFFD', 2], ['a920', '\uFFFD ', 1], ['a9', '\uFFFD', 1], ['8cff41', '\uFFFDA', 2],
    ['ff8041', '\uFFFD\uFFFDA', 2], ['c741', '\uFFFDA', 1]];
  for (const [hex, text, bad] of cases) assert.deepStrictEqual(decodeCp949(Buffer.from(hex, 'hex')), { text, bad }, hex);
});

test('windows-1252: 80~9F 를 표로 풀어 Node 판과 무관하게 유로와 굽은 따옴표가 나옴. 같은 계열 이름도 같음', () => {
  for (const label of ['windows-1252', 'ISO-8859-1', 'latin1', 'us-ascii']) {
    const buf = Buffer.concat([Buffer.from('<meta charset="' + label + '">'), Buffer.from('80939481e9', 'hex')]);
    const r = decodeText(buf, 'html', null);
    assert.deepStrictEqual([r.text.split('>')[1], r.bad, r.charset], ['\u20AC\u201C\u201D\x81\xE9', 0, 'windows-1252'], label);
  }
});

const utf16 = (text, big) => { const b = Buffer.from('\uFEFF' + text, 'utf16le'); return big ? b.swap16() : b; };
test('decodeText: BOM, 자기 선언, 부르는 문서의 charset, UTF-8, CP949 순서', () => {
  const seen = (buf, kind, env) => { const r = decodeText(buf, kind, env || null); return [r.text, r.charset, r.bad, r.sure]; };
  assert.deepStrictEqual(seen(Buffer.from('\uFEFF@charset "euc-kr";한글'), 'css', 'euc-kr'), ['@charset "euc-kr";한글', 'utf-8', 0, true]);
  assert.deepStrictEqual(seen(utf16('한글'), 'js', 'euc-kr'), ['한글', 'utf-16le', 0, false]);
  assert.deepStrictEqual(seen(utf16('한글', true), 'html'), ['한글', 'utf-16be', 0, false]);
  assert.deepStrictEqual(seen(cp949('@charset "euc-kr";한글'), 'css', 'utf-8'), ['@charset "euc-kr";한글', 'euc-kr', 0, true]);
  assert.deepStrictEqual(seen(cp949('한글'), 'css', 'euc-kr'), ['한글', 'euc-kr', 0, true]);
  assert.deepStrictEqual(seen(Buffer.from('한글'), 'js'), ['한글', 'utf-8', 0, true]);
  assert.deepStrictEqual(seen(Buffer.from('abc'), 'html'), ['abc', 'utf-8', 0, false]);
  assert.deepStrictEqual(seen(cp949('한글'), 'js'), ['한글', 'euc-kr', 0, true]);
  assert.deepStrictEqual(seen(Buffer.from([0x61, 0xA9, 0x20]), 'js'), ['a\uFFFD ', null, 1, false]);
  assert.deepStrictEqual(seen(Buffer.from([0x61, 0xA9, 0x20]), 'js', 'utf-8'), ['a\uFFFD ', 'utf-8', 1, true]);
  assert.deepStrictEqual(seen(Buffer.concat([Buffer.from('\uFFFD한'), Buffer.from([0xED, 0x95])]), 'js', 'utf-8'), ['\uFFFD한\uFFFD', 'utf-8', 2, true]);
  assert.deepStrictEqual(seen(Buffer.concat([utf16('a'), Buffer.from([0x00, 0xD8, 0x41])]), 'js'), ['a\uFFFD', 'utf-16le', 3, false]);
});

test('decodeText: 페이지의 charset 선언. 주석, 스크립트, 다른 속성의 글은 선언이 아니고 모르는 이름은 건너뜀', () => {
  const of = (html) => decodeText(cp949(html + '한글'), 'html', null);
  for (const meta of ['<META charset=EUC-KR>', '<meta http-equiv="Content-Type" content="text/html; charset=ks_c_5601-1987">',
    "<meta content='text/html;charset=euc-kr' http-equiv=Content-Type />", '<meta charset="ms949"><meta charset="windows-949">']) {
    assert.deepStrictEqual([of(meta).text, of(meta).charset], [meta + '한글', 'euc-kr'], meta);
  }
  for (const head of ['<!-- <meta charset="utf-8"> -->', '<script>var s = \'<meta charset="utf-8">\';</script>', '<meta charset="cp949">',
    '<meta name="description" content="a charset=utf-8">']) {
    assert.deepStrictEqual([of(head).text, of(head).bad], [head + '한글', 0], head);
  }
  assert.strictEqual(of('<meta charset="utf-8">').bad, 2); // 가운데 D1 B1 은 UTF-8 로도 글자
  assert.deepStrictEqual(['utf-16', 'UTF8', 'shift_jis', 'cp949', '', null].map(charsetOf), ['utf-8', 'utf-8', 'shift_jis', null, null, null]);
});

// ---------- CSS 읽기 ----------

test('cssImports: 주소 세 꼴과 조건. 주석, 문자열, 역슬래시 글자 속은 세지 않고, 다른 규칙 뒤의 것은 valid 가 false', () => {
  const at = (css) => cssImports(css).map((x) => [x.ref, x.heads, x.valid]);
  for (const u of ['url(https://f.test/css2?w@400;700&d=swap)', "url('https://f.test/css2?w@400;700&d=swap')", 'url( "https://f.test/css2?w@400;700&d=swap" )',
    '"https://f.test/css2?w@400;700&d=swap"', "'https://f.test/css2?w@400;700&d=swap'"]) {
    const css = '/* 머리 */ @IMPORT ' + u + ' ; .p{color:red}';
    assert.deepStrictEqual(at(css), [['https://f.test/css2?w@400;700&d=swap', [], true]], u);
    const x = cssImports(css)[0];
    assert.strictEqual(css.slice(0, x.start) + css.slice(x.end), '/* 머리 */  .p{color:red}', u);
  }
  assert.deepStrictEqual(at('@import"a.css"print;@import url(b.css) layer( x.y ) supports(selector(a > b)) screen and (width > 1px), print;' +
    '@import "c.css" layer /* 층 */ (width);@import "d.css" layer-ish;@import "e.css" supports(display: grid);@import "f.css" (a'), [
    ['a.css', ['@media print'], true],
    ['b.css', ['@media screen and (width > 1px), print', '@supports (selector(a > b))', '@layer x.y'], true],
    ['c.css', ['@media (width)', '@layer'], true], ['d.css', ['@media layer-ish'], true], ['e.css', ['@supports (display: grid)'], true],
    ['f.css', ['@media not all'], true]]);
  assert.deepStrictEqual(at('/* @import "a.css"; */ .a::before{content:"@import \'b.css\';"} .c\\\'{} .d\\\'{}'), []);
  assert.deepStrictEqual(at('<!-- @charset "utf-8";\n@layer a, b;\n@import "ok.css"; --> .a{} @import "late.css"; @media print{ @import "in.css"; }'),
    [['ok.css', [], true], ['late.css', [], false], ['in.css', [], false]]);
  // 이름이 빈 layer() 는 층이 아니라 모르는 조건. 브라우저는 그 @import 를 적용하지 않음
  assert.deepStrictEqual(at('@import "g.css" layer();@import "h.css" layer( /* 층 */ ) screen;'),
    [['g.css', ['@media layer()'], true], ['h.css', ['@media layer(   ) screen'], true]]);
  assert.strictEqual(cssImports('@layer a, b;@import "x.css";')[0].before, '@layer a, b;');
  assert.deepStrictEqual(at('@import url("x.css" y);'), [[null, [], false]]);
});

test('cssImports: 브라우저가 세지 않는 at 규칙 뒤의 @import 는 살아 있고, 유효한 규칙과 @import 뒤의 @layer 는 구간을 끝냄', () => {
  const live = (head) => cssImports(head + '\n@import "x.css";.z{}').filter((x) => x.ref === 'x.css').map((x) => x.valid);
  for (const head of ['@-ms-viewport{width:device-width}', '@tailwind base;', '@custom-media --s (width > 1px);', '@foo (a;b) [c;d];', '@foo{a{b{}}c;}',
    '@foo{:is(}){}}', '@-moz-keyframes k{from{top:0}}', '@media;', '@layer a,b;@theme{--a:1}', '@import;', '@import "y.css"{}', '<!--@foo;-->']) {
    assert.deepStrictEqual(live(head), [true], head);
  }
  for (const head of ['@MEDIA print{}', '@supports (a:b){}', '@font-face{}', '@-webkit-keyframes k{}', '@namespace "x";', '@layer q{}', '@page{}', '.a{}', ';',
    '@import "y.css";@layer q;', '@foo{}.a{}']) {
    assert.deepStrictEqual(live(head), [false], head);
  }
  const css = '@foo{@import "in.css";.a{}}@import "x.css";';
  assert.deepStrictEqual(cssImports(css).map((x) => [css.slice(x.start, x.end), x.valid]), [['@import "in.css";', false], ['@import "x.css";', true]]);
  // 끝나지 않은 문장에 든 글을 지우면 그 문장이 다음 규칙까지 삼킴
  assert.deepStrictEqual(cssImports('@foo x @import "a.css";.b{}'), []);
});

test('cssImports: 첫 규칙보다 앞이나 사이에 큰 주석과 큰 블록이 있어도 읽음', () => {
  const big = '/*' + 'A'.repeat(2e7) + '*/';
  assert.deepStrictEqual(cssImports('@import "a.css";' + big + '@import "b.css";' + big).map((x) => [x.ref, x.valid]), [['a.css', true], ['b.css', true]]);
  assert.deepStrictEqual(cssImports('@foo{' + 'a{b:c}'.repeat(1e6) + '}@import "a.css";').map((x) => x.valid), [true]);
});

test('isUtf8Text: ASCII 밖 글자가 있는 온전한 UTF-8 만', () => {
  const seen = [Buffer.from('한글'), Buffer.from('\u00A9'), Buffer.from('abc'), cp949('한글'), Buffer.concat([Buffer.from('한'), Buffer.from([0xA9])])].map(isUtf8Text);
  assert.deepStrictEqual(seen, [true, true, false, false, false]);
});

test('cssMask: 길이는 원문과 같고 주석, 문자열, url() 속의 구분 글자가 사라짐. 큰 data URI 도 읽음', () => {
  const css = '/*{;*/.a\\{b{background:url(data:a;b,c);content:"}\\"}"}';
  assert.strictEqual(cssMask(css), '      .a""b{background:' + '"'.repeat(15) + ';content:' + '"'.repeat(6) + '}');
  const big = '.a{b:url("data:,' + 'x;{'.repeat(3e6) + '")}/*' + '{'.repeat(3e6) + '*/';
  assert.strictEqual(cssMask(big).replace(/["\s]+/g, '"'), '.a{b:"}"');
});
