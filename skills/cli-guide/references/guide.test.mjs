// 원고 읽기, 검사, 만들기, 명령 뽑기 시험. 실행: node --test guide.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { HERE } from './common.mjs';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cg-')));
after(() => fs.rmSync(root, { recursive: true, force: true }));
let seq = 0;
const BASE = { id: 'doc', inputs: { dir: { label: '폴더', kind: 'path', value: '/srv/app' } } };
const MD = '# 문서\n\n## 서버\n\n### 상태\n\n```bash {{dir}}\nls {{dir}}\n```\n\n- 정상: 파일 이름\n';

function cg(...argv) {
  const r = spawnSync(process.execPath, [path.join(HERE, 'cg.mjs'), ...argv], { encoding: 'utf8' });
  return { status: r.status, out: r.stdout, err: r.stderr, last: JSON.parse(r.stdout.trimEnd().split('\n').pop()) };
}
function make(md = MD, json = BASE) {
  const dir = path.join(root, `d${++seq}`);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'guide.md'), md);
  fs.writeFileSync(path.join(dir, 'guide.json'), typeof json === 'string' ? json : JSON.stringify(json));
  return dir;
}
const check = (md, json, ...more) => cg('check', '--dir', make(md, json), ...more);
const has = (r, text, code = 1) => { assert.ok(r.out.includes(text), `"${text}" 이 없음:\n${r.out}`); assert.equal(r.status, code, r.out); };
const step = (body) => `# 문서\n\n## 서버\n\n### 상태\n\n\`\`\`bash {{dir}}\nls {{dir}}\n\`\`\`\n\n- 정상: 파일 이름\n\n### 다음\n\n${body}\n`;
const inputs = (o) => ({ id: 'doc', inputs: { ...BASE.inputs, ...o } });

// 틀의 안내 글을 채운 원고
const filled = (md) => md.replace(/^- 틀의 예시\..*\n/m, '').replace(/^\| 개발 PC \| .*$/m, '| 개발 PC | 확인 전 |').replace(/^\| 서버 \| .*$/m, '| 서버 | 확인 전 |');

test('틀은 검사와 만들기를 통과하고, 같은 폴더에 다시 두지 않음', () => {
  const dir = path.join(root, 'fresh');
  assert.equal(cg('init', '--dir', dir, '--id', 'my-doc').status, 0);
  const md = fs.readFileSync(path.join(dir, 'guide.md'), 'utf8');
  assert.equal(cg('init', '--dir', dir, '--id', 'my-doc').status, 2);
  assert.equal(fs.readFileSync(path.join(dir, 'guide.md'), 'utf8'), md);
  has(cg('check', '--dir', dir), '틀의 예시 그대로임');
  // 제목만 바꾸면 틀의 안내 글이 남아 만들지 않음
  fs.writeFileSync(path.join(dir, 'guide.md'), md.replace('# 예시: ', '# '));
  has(cg('check', '--dir', dir), '틀의 안내 글이 남음');
  assert.equal(cg('build', '--dir', dir).status, 1);
  fs.writeFileSync(path.join(dir, 'guide.md'), filled(md));
  assert.equal(cg('check', '--dir', dir).last.errors, 0);
  const r = cg('build', '--dir', dir);
  assert.equal(r.status, 0, r.out);
  assert.equal(path.basename(r.last.html), 'my-doc.html');
});

test('지원하지 않는 꼴을 줄 번호와 함께 알림', () => {
  for (const [body, text] of [['  - 들여 쓴 목록', '빈칸'], ['> 인용', '인용'], ['* 별', '목록은'], ['![그림](a.png)', '그림'], ['<div>글</div>', 'HTML'], ['---', '가로줄'], ['#### 넷', '제목은'],
    ['```\nls\n```', '종류가 없거나'], ['```bash /x\nls', '닫지 않음'], ['| a | b |\n|---|---|\n| 1 |', '칸 수'], ['| a |', '표는'], ['글 `코드', '닫지 않은']]) has(check(step(body)), text);
  assert.match(check(step('> 인용')).out, /guide\.md:15 /);
});

test('제목, 자리, 단계의 겹침과 빠짐', () => {
  has(check('## 서버\n'), '큰 제목');
  has(check('# 문서\n\n### 단계\n\n글\n'), '자리(##)가 없음');
  has(check(step('글\n\n### 상태\n\n글')), '같은 이름의 단계');
  has(check(step('글\n\n## 서버\n\n글')), '같은 이름의 자리');
});

test('입력란: 모르는 이름, 안 쓰는 것, 틀린 기본값, 따라가는 값', () => {
  has(check(step('- `{{nope}}`')), 'inputs 에 없는 이름: {{nope}}');
  has(check(MD, inputs({ x: { label: '남음', kind: 'name', value: 'a' } })), '안 쓰는 입력란: 남음');
  has(check(step('- `{{p}}`'), inputs({ p: { label: '포트', kind: 'port', value: '70000' } })), '기본값 "70000" 이 틀림');
  has(check(step('- `{{p}}`'), inputs({ p: { label: 'x', kind: 'nope', value: 'a' } })), '모르는 kind');
  has(check(step('- `{{p}}`'), inputs({ p: { label: 'x', pattern: '\\d+', value: '1' } })), 'sample');
  has(check(step('- `{{p}}`'), inputs({ p: { label: 'x', pattern: '.*', sample: 'a; rm x', value: 'a' } })), '명령에 못 쓰는 글자');
  has(check(step('- `{{p}}`'), inputs({ p: { label: 'x', kind: 'name', from: 'nope' } })), 'from 이 가리키는');
  has(check(step('- `{{p}}`'), inputs({ p: { label: 'x', kind: 'name', value: 'a', from: 'dir' } })), 'value 나 from 중 하나');
  has(check(MD, { id: 'doc', inputs: BASE.inputs, colour: 1 }), '모르는 항목');
  has(check(MD, { inputs: BASE.inputs }), 'guide.json id');
  assert.equal(check(MD, '{').status, 2);
});

test('글자 그대로의 {{이름}} 과 Windows 경로의 역슬래시', () => {
  const dir = make(step('```bat C:\\x\ncd /d {{root}}\\{{name}}\ndocker ps --format "{{.Names}} {{!name}}"\n```\n\n- 정상'), inputs({ root: { label: '뿌리', kind: 'win', value: 'D:\\a' }, name: { label: '이름', kind: 'name', value: 'b' } }));
  const r = cg('blocks', '--dir', dir, '--n', '2');
  assert.equal(r.status, 0, r.out);
  assert.ok(r.out.startsWith('cd /d D:\\a\\b\ndocker ps --format "{{.Names}} {{name}}"\n'), r.out);
});

test('위험한 명령은 앞의 경고가 있어야 조용함', () => {
  const del = '```bash /srv\nrm -rf /srv/old\n```\n\n- 정상: 출력 없음';
  has(check(step(del)), '되돌리기 어려운', 0);
  has(check(step(`${del}\n\n경고: 지움`)), '되돌리기 어려운', 0);
  assert.doesNotMatch(check(step(`경고: 지움\n\n${del}`)).out, /되돌리기 어려운/);
  for (const c of ['git reset --hard HEAD~1', 'git push origin main --force', 'rmdir /s /q x', 'psql -c "DROP TABLE a"', 'git -C x clean -fd']) has(check(step(`\`\`\`bash /srv\n${c}\n\`\`\`\n\n- 정상`)), '되돌리기 어려운', 0);
});

test('토큰과 암호 꼴은 만들기를 막고, 자리 이름은 막지 않음', () => {
  const key = ['gh', 'p_', 'a1b2c3d4e5f6a7b8c9d0'].join('');
  for (const c of [`curl -H "X: ${key}" a`, 'git clone https://me:pa55word@git.example.com/a/b.git', `export API_KEY=${'k9'.repeat(8)}`]) has(check(step(`\`\`\`bash /srv\n${c}\n\`\`\`\n\n- 정상`)), '토큰이나 암호');
  for (const c of ['export TOKEN=$(cat file)', 'read -rs PASSWORD', 'curl -H "Authorization: Bearer $TOKEN" a', 'echo token = $T']) assert.doesNotMatch(check(step(`\`\`\`bash /srv\n${c}\n\`\`\`\n\n- 정상`)).out, /토큰이나 암호/, c);
});

test('입력란이 아닌 <자리>, 글자로 적은 기본값, 따옴표 밖의 글', () => {
  has(check(step('```bash /srv\nssh <서버 주소>\n```\n\n- 정상')), '<서버 주소> 가 입력란이 아님');
  has(check(step('```bash /srv\nssh <host>\n```\n\n- 정상')), '<host> 가 입력란이 아님');
  assert.equal(check(step('```bash /srv\nsort <in.txt >out.txt\ncat <<EOF\na\nEOF\n```\n\n- 정상')).status, 0);
  has(check(step('```bash x\nls /srv/app\n```\n\n- 정상')), '글자로 적음', 0);
  const msg = inputs({ m: { label: '글', kind: 'text', value: '고친 내용' } });
  has(check(step('```bash x\ngit commit -m {{m}}\n```\n\n- 정상'), msg), '큰따옴표 안');
  assert.equal(check(step('```bash x\ngit commit -m "{{m}}"\n```\n\n- 정상'), msg).status, 0);
});

test('순서도: 없는 단계, 긴 글, 번호 항목', () => {
  const flow = (n) => ({ ...BASE, flow: { rows: [{ place: '서버', nodes: [n] }] } });
  has(check(MD, flow({ text: ['a'], to: '없음' })), '없는 단계');
  has(check(MD, flow({ text: ['a'] })), 'to(갈 단계)');
  has(check(MD, flow({ text: ['아주 길어서 칸에 들어가지 않는 글'], to: '상태' })), '칸에 안 들어가는');
  has(check(MD, flow({ text: ['a'], kind: 'if', to: '상태' })), 'no(아니오');
  has(check(MD, flow({ text: ['a'], to: ['상태', 3] })), '3 번 항목');
  has(check(MD, { ...BASE, flow: { rows: [] } }), '꼴이 아님');
  const r = cg('build', '--dir', make(MD.replace('- 정상', '1. 하나\n2. 둘\n\n- 정상'), flow({ text: ['a', '{{dir}}'], to: ['상태', 2] })));
  assert.equal(r.status, 0, r.out);
  assert.match(fs.readFileSync(r.last.html, 'utf8'), /href="#p1-1-2" aria-label="a \/srv\/app: 상태 자리로 이동"/);
});

test('만든 html: 바깥 요청 없음, 글자 그대로, 스크립트 끼어들기 없음', () => {
  const dir = make(step('- 글 <script>alert(1)</script> **굵게** [상태](#상태) [밖](https://example.com/a?b=1&c=2)\n\n```text a.json\n{"a": "</script><b>"}\n```'));
  const r = cg('build', '--dir', dir);
  assert.equal(r.status, 0, r.out);
  const html = fs.readFileSync(r.last.html, 'utf8');
  assert.equal(html.match(/<script>/g).length, 1);
  assert.equal(html.match(/<\/script>/g).length, 1);
  assert.match(html, /<strong>굵게<\/strong> <a href="#p1-1">상태<\/a> <a href="https:\/\/example\.com\/a\?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">/);
  assert.doesNotMatch(html, /\{\{|[\ue000-\uf8ff]|(?:src|srcset)="?http|@import|url\(http/);
  assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
  assert.match(fs.readFileSync(r.last.md, 'utf8'), /```bash \/srv\/app\nls \/srv\/app\n```/);
});

test('이 도구가 만들지 않은 파일은 덮지 않고, 만든 것은 다시 만듦', () => {
  const dir = make(), out = path.join(dir, 'out');
  fs.mkdirSync(out);
  fs.writeFileSync(path.join(out, 'doc.md'), '# 내 문서\n');
  const r = cg('build', '--dir', dir);
  assert.equal(r.status, 2, r.out);
  assert.equal(fs.readFileSync(path.join(out, 'doc.md'), 'utf8'), '# 내 문서\n');
  assert.deepEqual(fs.readdirSync(out), ['doc.md']);
  fs.rmSync(path.join(out, 'doc.md'));
  assert.equal(cg('build', '--dir', dir).status, 0);
  assert.equal(cg('build', '--dir', dir).status, 0);
  assert.deepEqual(fs.readdirSync(out).sort(), ['doc.html', 'doc.md']);
});

test('blocks: 값 넣기, 따라가는 값, 빈 값, 틀린 값', () => {
  const dir = make(step('```bash x\ngit clone {{repo}} {{name}} {{host}}\n```\n\n- 정상'), inputs({ repo: { label: 'r', kind: 'repo', value: 'https://a.example/x/one.git' }, name: { label: 'n', kind: 'name', from: 'repo|base' }, host: { label: 'h', kind: 'host', value: '<서버>' } }));
  assert.equal(cg('blocks', '--dir', dir, '--n', '2').status, 1);
  const r = cg('blocks', '--dir', dir, '--n', '2', '--set', 'host=h1', '--set', 'repo=git@a.example:x/two.git');
  assert.ok(r.out.startsWith('git clone git@a.example:x/two.git two h1\n'), r.out);
  assert.equal(cg('blocks', '--dir', dir, '--n', '2', '--set', 'host=a b').status, 2);
  assert.equal(cg('blocks', '--dir', dir, '--n', '9').status, 2);
});

test('인자 틀림은 2, 도움말은 0', () => {
  for (const a of [['nope'], ['check'], ['check', '--dir'], ['check', '--dir', path.join(root, 'none')], ['build', '--dir', root, '--x', '1']]) assert.equal(cg(...a).status, 2, a.join(' '));
  assert.equal(cg('help').status, 0);
});

test('id: init 은 문서 이름을 받아야 하고, 틀의 이름은 init 과 check 가 막음', () => {
  for (const more of [[], ['--id', 'sample-deploy'], ['--id', 'my-guide']]) assert.equal(cg('init', '--dir', path.join(root, `noid${++seq}`), ...more).status, 2, more.join(' '));
  has(check(MD, { ...BASE, id: 'sample-deploy' }), '문서마다 다르게');
  has(check(MD, { ...BASE, id: 'my-guide' }), '문서마다 다르게');
});

test('틀의 사이트 주소는 빈 값이라, 채우기 전에는 복사와 뽑기가 막힘', () => {
  const j = JSON.parse(fs.readFileSync(path.join(HERE, 'starter', 'guide.json'), 'utf8'));
  assert.match(j.inputs.url.value, /^<.+>$/);
});

test('확인 범위 단계가 없는 문서를 알림', () => {
  has(check(MD), '"확인 범위" 단계가 없음', 0);
  assert.doesNotMatch(check(`${MD}\n## 부록\n\n### 확인 범위\n\n- 모든 단계 확인 전\n`).out, /확인 범위" 단계가 없음/);
});

test('md: 바꿀 값의 이름, 지금 값, 든 단계, 함께 볼 것이 표로 있음', () => {
  const more = inputs({ file: { label: '묶음 이름', kind: 'file', value: 'a-1.zip' }, sha: { label: '해시', kind: 'sha256', value: '<해시>', pair: 'file' }, short: { label: '짧은 이름', kind: 'name', from: 'file|base' } });
  const r = cg('build', '--dir', make(step('```bash x [+sha]\nls {{file}} {{short}}\n```\n\n- 정상: `{{sha}}`'), more));
  assert.equal(r.status, 0, r.out);
  assert.match(r.last.next, /마지막 보고는 한글로/);
  const md = fs.readFileSync(r.last.md, 'utf8');
  assert.match(md, /^# 문서\n\n이 파일에서는 값이 저절로 바뀌지 않음\. .*직접 모두 고침/);
  for (const row of ['| 폴더 | `/srv/app` | 상태 |  |', '| 묶음 이름 | `a-1.zip` | 다음 |  |', '| 해시 | `<해시>` | 다음 | "묶음 이름" 에 맞춰 바꿈 |', '| 짧은 이름 | `a-1.zip` | 다음 | "묶음 이름" 에서 따라옴 |']) assert.ok(md.includes(row), `${row}\n${md}`);
  const none = cg('build', '--dir', make('# 문서\n\n## 서버\n\n### 상태\n\n- 글\n', { id: 'none' }));
  assert.doesNotMatch(fs.readFileSync(none.last.md, 'utf8'), /바꿀 값/);
});

test('from 과 [+이름] 으로만 쓰는 입력란은 쓰이는 것', () => {
  const more = inputs({ repo: { label: '저장소', kind: 'repo', value: 'https://a.example/x/one.git' }, name: { label: '이름', kind: 'name', from: 'repo|base' } });
  assert.equal(check(step('```bash x [+repo]\ncd {{name}}\n```\n\n- 정상'), more).status, 0);
  assert.equal(check(step('```bash x\ncd {{name}}\n```\n\n- 정상'), more).status, 0);
});

test('글꼴: 이름만 .woff2 인 파일을 막음', () => {
  const dir = make(MD, { ...BASE, font: 'a.woff2' });
  fs.writeFileSync(path.join(dir, 'a.woff2'), 'not a font');
  has(cg('check', '--dir', dir), 'woff2 글꼴이 아님');
});

test('review: 검토자에게 줄 글을 md 의 경로까지 채워 내고, 낡은 md 면 멈춤', () => {
  const dir = make(step('- 글'));
  assert.equal(cg('review', '--dir', dir).status, 1);
  const { last: { md } } = cg('build', '--dir', dir), r = cg('review', '--dir', dir), lines = r.out.trimEnd().split('\n');
  assert.equal(r.status, 0, r.out);
  assert.ok(lines[0].includes(` ${md} 만 읽고`), lines[0]);
  assert.equal(lines.at(-2), '마지막 줄은 APPROVE 나 REVISE 하나.');
  assert.doesNotMatch(r.out, /<경로>|```/);
  assert.match(r.last.next, /한 글자도 더하거나 빼지 않음/);
  assert.equal(cg('review', '--dir', dir).out, r.out);
  fs.appendFileSync(path.join(dir, 'guide.md'), '\n- 더함\n');
  assert.equal(cg('review', '--dir', dir).status, 1);
});
