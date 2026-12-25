// leak-scan.mjs: every kind of leak is caught, the look-alikes and the shipped samples pass, and a list that cannot
// check anything is refused. The planted strings are built from pieces, so this file itself scans clean.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDeny, scanPath, scanText } from './lib/leak-scan.mjs';

const SCRIPT = fileURLToPath(new URL('./lib/leak-scan.mjs', import.meta.url));
const SAMPLES = fileURLToPath(new URL('../assets/sample', import.meta.url));
const LIST = '# made-up names\nzqx\n마루\nZorvex\nzor vex plus\n#12ab34\n#a1f\n';
const deny = parseDeny(LIST);
const kinds = (text) => scanText(text, deny).map((h) => h.kind);
const b64 = (s) => Buffer.from(s).toString('base64');
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

/** A folder with the given files and a deny list beside it; removed after the test. */
function setup(t, files, list = LIST) {
  const base = mkdtempSync(join(tmpdir(), 'pf-leak-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  mkdirSync(join(base, 'out'));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(base, 'out', name), body, { flag: 'wx' });
  writeFileSync(join(base, 'deny.md'), list, { flag: 'wx' });
  return { dir: join(base, 'out'), list: join(base, 'deny.md') };
}

const IP = '10.1.' + '2.3';
const PLANTED = {
  'long entry inside a word': ['the superzorvexed page', /금지 문자열/],
  'entry with a space over a line break': ['Zor\n  Vex PLUS', /금지 문자열/],
  'short entry': ['name: ZQX', /금지 문자열/],
  'IPv4 address': [`http://${IP}:8080/`, /IPv4/],
  'Windows path': ['C:' + '\\work\\plan.md', /절대 경로/],
  'escaped Windows path': ['"C:' + '\\\\work\\\\plan.md"', /절대 경로/],
  'drive with slashes': ['see D:' + '/work/plan.md', /절대 경로/],
  'network share': ['\\\\filer01' + '\\team\\plan.md', /절대 경로/],
  'escaped network share': ['"\\\\\\\\filer01' + '\\\\team\\\\plan.md"', /절대 경로/],
  'home folder': ['/Us' + 'ers/someone/x', /절대 경로/],
  'home folder, Linux': ['file:///ho' + 'me/someone/x', /절대 경로/],
  'home folder, Git Bash': ['/c/Us' + 'ers/someone/x', /절대 경로/],
  'home folder of the administrator, Linux': ['cd /ro' + 'ot/work', /절대 경로/],
  'drive, Git Bash': ['cd /d' + '/work/plan.md', /절대 경로/],
  'drive, WSL': ['"/mn' + 't/d/work"', /절대 경로/],
  'drive, Git Bash in a file address': ['file:///d' + '/work/plan.md', /절대 경로/],
  'AWS key': ['AK' + 'IA' + 'ABCDEFGH12345678', /토큰/],
  'GitHub token': ['gh' + 'p_' + 'a1'.repeat(18), /토큰/],
  'GitHub token, fine grained': ['git' + 'hub_pat_' + 'a1B2'.repeat(6), /토큰/],
  'GitLab token': ['gl' + 'pat-' + 'a1B2'.repeat(5), /토큰/],
  'payment key': ['s' + 'k_li' + 've_' + 'a1B2'.repeat(5), /토큰/],
  'package site token': ['np' + 'm_' + 'a1B2'.repeat(9), /토큰/],
  'map service key': ['AI' + 'za' + 'a1B2c'.repeat(7), /토큰/],
  'chat service token': ['xo' + 'xb-' + 'a1B2'.repeat(5), /토큰/],
  'API key': ['s' + 'k-' + 'ant-' + 'a1b2'.repeat(6), /토큰/],
  'dataset site token': ['h' + 'f_' + 'aB'.repeat(17), /토큰/],
  'signed web token': ['ey' + 'JhbGciOiJIUzI1NiJ9.' + 'ey' + 'JzdWIiOiIxMjM0NTYifQ.' + 'abcdefghijklmnop', /토큰/],
  'private key': ['-----BEGIN ' + 'RSA PRIVATE ' + 'KEY-----', /토큰/],
  'forbidden colour': ['a { color: #12AB34 }', /금지 색/],
  'forbidden colour with opacity': ['a { color: #12ab34cc }', /금지 색/],
  'forbidden colour as rgb': ['a { color: rgba(18, 171, 52, .5) }', /금지 색/],
  'forbidden colour of three digits': ['a { color: #A1F }', /금지 색/],
  'forbidden colour of three digits, written with six': ['a { color: #aa11ff }', /금지 색/],
  'colour in an URL encoded icon': [`<link rel="icon" href="data:image/svg+xml,${encodeURIComponent('<svg fill="#12ab34"/>')}">`, /URL 인코딩 안의 금지 색/],
  'Korean word, URL encoded': [encodeURIComponent('우리 마루은행'), /URL 인코딩 안의 금지 문자열/],
  'Korean word, URL encoded letter by letter': [encodeURIComponent('마루'.normalize('NFD')), /URL 인코딩 안의 금지 문자열/],
  'Korean word after a broken URL code': ['%EB%EB%A7%88%EB%A3%A8', /URL 인코딩 안의 금지 문자열/],
  'Korean word deep in a long URL encoded run': [encodeURIComponent('가'.repeat(700) + ' 마루'), /URL 인코딩 안의 금지 문자열/],
  'drive path, URL encoded': ['D%3A' + '%2Fwork%2Fplan.md', /URL 인코딩 안의 절대 경로/],
  'colour, URL encoded inside base64': [b64('<i style="background:url(data:image/svg+xml,%3Csvg fill=%2312ab34%3E)">'), /base64 안의 금지 색/],
  'word, URL encoded twice': [encodeURIComponent(encodeURIComponent('마루')), /URL 인코딩 안의 금지 문자열/],
  'archive hidden in base64': [`data:application/gzip;base64,${Buffer.concat([Buffer.from([0x1f, 0x8b, 8, 0]), Buffer.alloc(30, 7)]).toString('base64')}`, /base64 안의 압축 내용/],
  'word hidden in base64': [`data:text/html;base64,${b64('<p>hello Zorvex</p>')}`, /base64 안의 금지 문자열/],
  'address hidden in base64 twice': [b64(`<a>${b64(`http://${IP}/`)}</a>`), /base64 안의 IPv4/],
};

for (const [name, [text, kind]] of Object.entries(PLANTED)) {
  test(`caught: ${name}`, (t) => {
    const { dir, list } = setup(t, { 'page.html': `first line\n${text}\n` });
    const r = run(dir, '--deny', list);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, kind);
    assert.match(r.stdout, /^page\.html:2 /m);
  });
}

test('text that only looks like a leak passes', (t) => {
  const { dir, list } = setup(t, {
    'page.html': [
      'http://127.0.0.1:8080/ 0.0.0.0 192.0.2.7', 'Chrome/149.0.7827.55 v1.2.3 1.2.3.4.5 999.1.1.1', 'https://example.com/home/news a:hover',
      'C:\\\\Program Files\\\\App C:' + '\\Windows\\System32', String.raw`'\\part\\of' + x`, 'desk-item-with-a-long-class-name sk-short', '#12ab35 rgb(18, 171, 53) &#12345;',
      b64('nothing to see here, only a sentence'), '# made-up names',
      `url(data:image/svg+xml,${encodeURIComponent('<svg fill="#12ab35"><path d="M0 0h9v9"/></svg>')}) 100%ab %EB%A7 ${encodeURIComponent('산마루')}`,
      'href="/s/page.html" /d/x.md x/d/work/plan /a/.test(s) w/h/two/1 https://example.com/d/work/plan https://example.com/mnt/d/work ${base}/v/item/2 src/root/x',
    ].join('\n'),
  });
  const r = run(dir, '--deny', list);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /파일 1개, 발견 0건/);
});

test('a short entry counts only as a word of its own', () => {
  for (const hit of ['zqx', '(ZQX)', 'zqx_id', 'my_zqx', 'zqx2', '3zqx', 'zqxList', 'myZqx', 'myZqxList', 'ZQXList', 'zqx는', '우리zqx']) {
    assert.equal(kinds(hit).length, 1, hit);
  }
  for (const miss of ['azqx', 'zqxa', 'bazqxer', 'AZQXB', 'zq x', 'zqy']) assert.equal(kinds(miss).length, 0, miss);
});

test('a short Korean entry must start a word, particles and compounds may follow', () => {
  for (const hit of ['마루', '마루는', '마루은행', '(마루)', 'the마루', '1마루', '마루'.normalize('NFD')]) assert.equal(kinds(hit).length, 1, hit);
  for (const miss of ['산마루', '산마루는', '마 루']) assert.equal(kinds(miss).length, 0, miss);
});

test('chance letters in embedded data are no leak, the same letters in text are', () => {
  const data = `${'Ab1/'.repeat(60)}+zqx+/d${'/work/'}${'Ab1/'.repeat(60)}`;
  assert.deepEqual(kinds(data), []);
  assert.equal(kinds(`+zqx+ ${data}`).length, 1);
  assert.deepEqual(kinds(`+/d` + `/work/ ${data}`), ['절대 경로']);
});

test('base64 in lines and base64 behind other letters is read, wherever the word stands in it', () => {
  const lines = (s, size, end) => s.match(new RegExp(`.{1,${size}}`, 'g')).join(end);
  const forms = {
    'one line': (s) => s,
    'lines of 76': (s) => lines(s, 76, '\n'),
    'lines of 64, CRLF, indented': (s) => lines(s, 64, '\r\n  '),
    'lines of 76 in a string': (s) => JSON.stringify(lines(s, 76, '\n')),
    'lines of 76 in a string, CRLF, a break first': (s) => JSON.stringify(`\r\n${lines(s, 76, '\r\n')}`),
    'lines of 76 in a string in a string': (s) => JSON.stringify(JSON.stringify(lines(s, 76, '\n'))),
    'one letter before': (s) => `x${s}`,
    'two letters before': (s) => `ab${s}`,
    'a path before': (s) => `"/x/${s}"`,
  };
  const page = (word, i) => b64(`${'plain words '.repeat(20).slice(0, 100 + i)} ${word} ${'and more words '.repeat(400)}`);
  for (const [name, form] of Object.entries(forms)) {
    for (let i = 0; i < 57; i++) {
      assert.deepEqual(kinds(form(page('Zorvex', i))), ['base64 안의 금지 문자열(목록 4번째 줄)'], `${name}, place ${i}`);
    }
    assert.deepEqual(kinds(form(page('Zorva', 0))), [], name);
  }
});

test('a wrapped block does not hide a run that stands in one of its lines', () => {
  const [hit] = scanText(`first\n${'a'.repeat(62)}\n${b64('made with Zorvex')}\n`, deny);
  assert.equal(hit?.line, 3);
});

test('a page of 24 MB base64 is read to its end', () => {
  const inner = `${'plain words '.repeat(1_500_000)}Zorvex`;
  assert.deepEqual(kinds(`<i>${b64(inner)}</i>`), ['base64 안의 금지 문자열(목록 4번째 줄)']);
});

test('URL encoded text keeps the line of its source, and what stands there in the open counts once', () => {
  const found = (text) => scanText(text, deny).map((h) => [h.line, h.index, h.length, h.kind]);
  assert.deepEqual(found('a%0A%0Ab%20\nc%20 %2312ab34 d'), [[2, 17, 9, 'URL 인코딩 안의 금지 색']]);
  const korean = encodeURIComponent('나무'.normalize('NFD'));
  assert.deepEqual(found(`${korean} %2312ab34`), [[1, korean.length + 1, 9, 'URL 인코딩 안의 금지 색']]);
  assert.deepEqual(found('a%20b Zorvex'), [[1, 6, 6, '금지 문자열(목록 4번째 줄)']]);
});

test('a match is never printed in full, in a file name neither', (t) => {
  const token = 'gh' + 'p_' + 'c3'.repeat(18);
  const { dir, list } = setup(t, { 'Zorvex-notes.md': `${token} zqx\n` });
  const r = run(dir, '--deny', list);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /파일 이름의 금지 문자열/);
  assert.equal(r.stdout.split('\n').length, 5, r.stdout); // name, short entry, token, total and the last line break
  for (const secret of [token, token.slice(0, 12), 'orvex', 'zqx']) assert.ok(!(r.stdout + r.stderr).toLowerCase().includes(secret), secret);
});

test('an URL encoded word in a file name is masked in both spellings', (t) => {
  const { dir, list } = setup(t, { [`${encodeURIComponent('우리 마루 은행')}.md`]: 'fine', '%5Fzorvex.md': 'fine' });
  const r = run(dir, '--deny', list);
  assert.match(r.stdout, /파일 이름의 URL 인코딩 안의 금지 문자열/);
  for (const secret of ['마루', encodeURIComponent('마루'), encodeURIComponent('루'), 'orvex']) assert.ok(!r.stdout.includes(secret), secret);
});

test('binary files are read through their printable parts, UTF-16 as text', (t) => {
  const noise = Buffer.from([0x89, 0, 1, 2, 0xff, 0xfe, 0, 7]);
  const bad = setup(t, { 'a.png': Buffer.concat([noise, Buffer.from('made with Zorvex'), noise]) });
  assert.match(run(bad.dir, '--deny', bad.list).stdout, /^a\.png 금지 문자열/m);
  const wide = setup(t, { 'b.log': Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('made with Zorvex', 'utf16le')]) });
  assert.equal(run(wide.dir, '--deny', wide.list).status, 1);
  const good = setup(t, { 'a.png': Buffer.concat([noise, Buffer.from('made with a pen'), noise]) });
  assert.equal(run(good.dir, '--deny', good.list).status, 0);
});

test('text with a stray byte and UTF-16 without its mark are read as text', (t) => {
  const files = {
    'nul.md': 'zqx\n\0the rest of this file is ordinary text\n',
    'byte.md': Buffer.concat([Buffer.from('마루\nthe rest of this file is ordinary text'), Buffer.from([0xff])]),
    'le.md': Buffer.from('about\nzqx', 'utf16le'),
    'be.md': Buffer.from('마루 은행', 'utf16le').swap16(),
    'short.bin': Buffer.concat([Buffer.from([1, 0, 2, 0xff, 0, 3]), Buffer.from('마루'), Buffer.from([0, 0xff, 0xfe])]),
  };
  const bad = setup(t, files);
  assert.deepEqual(scanPath(bad.dir, deny).findings.map((f) => f.file), Object.keys(files).sort());
  const good = setup(t, { 'nul.md': 'fine\n\0the rest of this file', 'le.md': Buffer.from('about\nthis', 'utf16le'), 'be.md': Buffer.from('산마루 은행', 'utf16le').swap16() });
  assert.deepEqual(scanPath(good.dir, deny).findings, []);
});

test('an archive and a link are reported because their content was not read', (t) => {
  for (const head of ['504b0304', '504b0506', '504b0708', '1f8b08', '425a68', 'fd377a585a00', '28b52ffd', '377abcaf', '52617221']) {
    const { dir, list } = setup(t, { 'a.bin': Buffer.from(`${head}0000`, 'hex') });
    const r = run(dir, '--deny', list);
    assert.equal(r.status, 1, head);
    assert.match(r.stdout, /검사하지 못한 압축 파일/, head);
  }
  const link = setup(t, { 'a.md': 'fine' });
  symlinkSync(SAMPLES, join(link.dir, 'elsewhere'), 'junction');
  assert.match(run(link.dir, '--deny', link.list).stdout, /^elsewhere 검사하지 못한 링크/m);
});

test('a list without a deny string fails, whatever the folder holds', (t) => {
  for (const list of ['', '\n\n', '# only a comment\n', '#12ab34\n', '\uFEFF']) {
    const s = setup(t, { 'a.md': 'fine' }, list);
    const r = run(s.dir, '--deny', s.list);
    assert.equal(r.status, 1, JSON.stringify(list));
    assert.match(r.stderr, /빈 목록/);
  }
  const wide = setup(t, { 'a.md': 'about zorvex' }, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Zorvex\r\n', 'utf16le')]));
  assert.match(run(wide.dir, '--deny', wide.list).stdout, /목록 1번째 줄/);
});

test('the last line tells what the list could check', (t) => {
  const none = setup(t, { 'a.md': 'fine #12ab34' }, 'Zorvex\n');
  assert.match(run(none.dir, '--deny', none.list).stdout, /발견 0건 \(금지 문자열 1개, 금지 색 0개로 검사\)/);
  const both = setup(t, { 'a.md': 'fine' });
  assert.match(run(both.dir, '--deny', both.list).stdout, /발견 0건 \(금지 문자열 4개, 금지 색 2개로 검사\)/);
});

test('wrong use ends with a message and exit 2', (t) => {
  const { dir, list } = setup(t, { 'a.md': 'fine' });
  const empty = setup(t, {});
  const binary = setup(t, { 'a.md': 'fine' }, Buffer.from([1, 0, 2, 0, 0xff]));
  for (const args of [[], [dir], ['--deny', list], [dir, '--deny'], [dir, '--deny', list, '--fast'], [dir, dir, '--deny', list],
    [dir, '--deny', join(dir, 'none')], [join(dir, 'none'), '--deny', list], [empty.dir, '--deny', empty.list], [binary.dir, '--deny', binary.list]]) {
    const r = run(...args);
    assert.equal(r.status, 2, args.join(' '));
    assert.ok(r.stderr.trim(), args.join(' '));
  }
});

test('the shipped samples scan clean, and a list with a name they use finds it', () => {
  const clean = scanPath(SAMPLES, deny);
  assert.deepEqual(clean.findings, []);
  assert.ok(clean.files >= 7, `files ${clean.files}`);
  const used = scanPath(SAMPLES, parseDeny('온자리\nfieldnote')).findings.map((f) => f.file);
  for (const file of ['mock-hash.html', 'mock-history/index.html', 'mock-history/app.js']) assert.ok(used.includes(file), file);
});

test('an address the sample does not know opens its first screen, names every object has included', () => {
  const page = readFileSync(join(SAMPLES, 'mock-hash.html'), 'utf8');
  const source = ['TITLES', 'route'].map((name) => page.match(new RegExp(`^const ${name} = .*$`, 'm'))[0]).join('\n');
  const routeAt = (hash) => new Function('location', `${source}\nreturn route();`)({ hash });
  for (const known of ['tasks', 'requests/new', 'settings']) assert.equal(routeAt(`#/${known}`), known);
  for (const other of ['', '#/zzz', '#/constructor', '#/toString', '#/__proto__']) assert.equal(routeAt(other), 'tasks', other);
});

test('a note added to the sample after a deletion gets a number of its own', () => {
  const source = readFileSync(join(SAMPLES, 'mock-hash.html'), 'utf8').match(/^function addNote[\s\S]*?^}/m)[0];
  const state = { notes: [] };
  const addNote = new Function('state', 'save', `${source}; return addNote;`)(state, () => {});
  addNote('a'); addNote('b');
  state.notes.shift();
  addNote('c');
  assert.deepEqual(state.notes, [{ id: 'n2', text: 'b' }, { id: 'n3', text: 'c' }]);
});
