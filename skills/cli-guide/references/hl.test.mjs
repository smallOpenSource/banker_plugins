// 색칠과 값 검사 시험. 실행: node --test hl.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { highlight } from './hl.mjs';
import { fault, filter, KINDS } from './values.mjs';

const text = (h) => h.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const parts = (h, c) => [...h.matchAll(new RegExp(`<span class="${c}">([^<]*)`, 'g'))].map((m) => text(m[1]));

test('어떤 글이든 글자를 바꾸지 않음', () => {
  const list = ['a && b || c; d & e | f > g 2>&1', "echo 'it''s' \"a \\\" b\" $'x'", 'cat <<\'EOF\'\n$A "\nEOF\nls', 'echo "여러\n줄" && ls', "echo 'open", 'for /f %t in (\'a "b"\') do @echo %t', 'if not exist D:\\a mkdir D:\\a', 'if "%A%"=="" goto x',
    '$a = @"\nx $b\n"@\nWrite-Host "a`"b" @(1)', 'a \\\n  --b c', '${x} $1 $? $((1+2)) <(a) `b`', '\t a  ', '<tag> & "', "don't", '%~dp0x %%i %1', '= == ===', '\\', '^'];
  for (const lang of ['bash', 'cmd', 'powershell', 'text', 'output']) for (const s of list) assert.equal(text(highlight(s, lang)), s, `${lang}: ${s}`);
  let n = 7;
  const chars = ['a', ' ', '"', "'", '\\', '$', '{', '}', '(', ')', '|', '&', ';', '<', '>', '#', '%', '=', '-', '/', '\n', '`', '@', '^', 'if', 'do', '<<X', '가'];
  for (let t = 0; t < 1500; t++) {
    let s = '';
    for (let i = 0; i < 14; i++) { n = (n * 48271) % 2147483647; s += chars[n % chars.length]; }
    for (const lang of ['bash', 'cmd', 'powershell']) assert.equal(text(highlight(s, lang)), s, `${lang}: ${JSON.stringify(s)}`);
  }
});

test('명령, 갈래, 옵션, 변수를 가려냄', () => {
  const b = highlight('sudo git -c a=b pull --ff-only origin main && A="x y" ./run.sh "$HOME/z" # 끝', 'bash');
  assert.deepEqual(parts(b, 'c'), ['sudo', 'git', './run.sh']);
  assert.deepEqual([parts(b, 'b'), parts(b, 'f'), parts(b, 'cm'), parts(b, 'v')], [['pull'], ['-c', '--ff-only'], ['# 끝'], ['A=', '$HOME']]);
  assert.deepEqual(parts(highlight('for f in a b; do echo $f; done', 'bash'), 'k'), ['for', 'in', 'do', 'done']);
  assert.deepEqual(parts(highlight('if not exist D:\\a mkdir D:\\a', 'cmd'), 'c'), ['mkdir']);
  assert.deepEqual(parts(highlight('docker run \\\n  -d \\\n  nginx', 'bash'), 'c'), ['docker']);
  assert.deepEqual(parts(highlight('Get-Item $a | Remove-Item -Recurse', 'powershell'), 'c'), ['Get-Item', 'Remove-Item']);
});

test('종류마다 예는 맞고, 명령을 끊는 글자는 막음', () => {
  for (const [kind, k] of Object.entries(KINDS)) {
    assert.equal(fault({ kind }, k.sample), '', kind);
    for (const c of ['"', '`', '$x', '\n', '%A%', ...(kind === 'text' ? [] : [' ', ';', '|', '&', '>', '(', "'", '*'])]) assert.notEqual(fault({ kind }, `${k.sample}${c}${k.sample}`), '', `${kind} ${c}`);
    assert.notEqual(fault({ kind }, ''), '', kind);
  }
  const bad = [['name', '-x'], ['name', '..'], ['path', '/a/../b'], ['path', 'a/b'], ['path', '~'], ['path', '~me/a'], ['path', '~/../a'], ['path', 'C:'], ['path', 'C:/a/..'], ['path', 'CD:/a'], ['win', 'D:\\a\\..'], ['port', '0'], ['port', '65536'], ['branch', 'a..b'], ['branch', 'HEAD'], ['branch', 'x.lock'], ['repo', 'https://u:p@h/a/b.git'], ['repo', 'https://h:99999/a/b'],
    ['url', 'https://h/a?t=1'], ['sha256', 'abc'], ['commit', 'abcdef'], ['host', '-h'], ['file', 'x']];
  for (const [kind, v] of bad) assert.notEqual(fault({ kind }, v), '', `${kind} ${v}`);
  for (const [kind, v] of [['repo', 'git@h.example:a/b.git'], ['path', '~/work'], ['path', 'C:/work/한글'], ['path', '/srv/app'], ['repo', 'ssh://git@h:22/a/b'], ['url', 'http://127.0.0.1:8080/'], ['branch', 'feat/한글#1']]) assert.equal(fault({ kind }, v), '', `${kind} ${v}`);
  assert.deepEqual([filter('abcdef0123', 'short'), filter('https://h/a/b.git', 'base'), filter('feat/a#1', 'url'), filter('<값>', 'short')], ['abcdef0', 'b', 'feat/a%231', '<값>']);
});
