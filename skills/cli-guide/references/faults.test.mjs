// 잘못 쓰기 쉬운 원고를 알리는지, 맞게 쓴 원고를 막지 않는지. 실행: node --test faults.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { HERE } from './common.mjs';
import { hasSecret } from './secrets.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
let seq = 0;
const DIR = { label: '폴더', kind: 'path', value: '/srv/app' }, F = '```';

function cg(...argv) {
  const r = spawnSync(process.execPath, [path.join(HERE, 'cg.mjs'), ...argv], { encoding: 'utf8' });
  return { status: r.status, out: r.stdout, last: JSON.parse(r.stdout.trimEnd().split('\n').pop()) };
}
function make(body, inputs = {}, more = {}) {
  const dir = path.join(root, `d${++seq}`);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'guide.md'), `# 문서\n\n## 서버\n\n### 상태\n\n${F}bash {{dir}}\nls {{dir}}\n${F}\n\n- 정상: 파일 이름\n\n### 다음\n\n${body}\n`);
  fs.writeFileSync(path.join(dir, 'guide.json'), JSON.stringify({ id: 'doc', inputs: { dir: DIR, ...inputs }, ...more }));
  return dir;
}
const check = (...a) => cg('check', '--dir', make(...a));
const cmd = (body, head = 'bash x') => `${F}${head}\n${body}\n${F}\n\n- 정상`;
const has = (r, text, code) => { assert.ok(r.out.includes(text), `"${text}" 이 없음:\n${r.out}`); assert.equal(r.status, code, r.out); };
const quiet = (r) => { assert.equal(r.status, 0, r.out); assert.equal(r.last.warns, 0, r.out); };
const html = (...a) => { const r = cg('build', '--dir', make(...a)); assert.equal(r.status, 0, r.out); return { html: fs.readFileSync(r.last.html, 'utf8'), md: fs.readFileSync(r.last.md, 'utf8') }; };

test('명령 칸: 닫는 줄 뒤의 빈칸, 닫지 않은 칸', () => {
  const page = html(`${F}bash x\nls\n${F}  \n\n- 정상\n\n${F}bash x\npwd\n${F}\n\n- 정상`).html;
  assert.equal(page.match(/<figure class="cmd"/g).length, 3);
  has(check(`${F}bash x\nls\n\n글\n\n${F}bash x\npwd\n${F}\n\n- 정상`), '로 시작하는 줄이 있음', 1);
});

test('번호 목록: 명령을 사이에 둬도 원고의 번호대로, 순서도에서도 찾음', () => {
  const flow = { rows: [{ place: '서버', nodes: [{ text: ['셋째'], to: ['다음', 3] }] }] };
  const page = html(`1. 하나\n\n2. 둘\n\n${F}bash x\nls\n${F}\n\n3. 셋\n4. 넷`, {}, { flow }).html;
  assert.match(page, /<ol><li id="p1-2-1">하나<\/li><li id="p1-2-2">둘<\/li><\/ol>/);
  assert.match(page, /<ol start="3"><li id="p1-2-3">셋<\/li>/);
  assert.match(page, /href="#p1-2-3"/);
  has(check('1. 하나\n3. 셋'), '번호가 차례대로가 아님', 0);
});

test('글: 못 쓰는 꼴은 목록과 표 칸에서도 알리고, 코드 조각 안은 봐줌', () => {
  has(check('- 그림 ![a](b.png)'), '그림은 못 씀', 1);
  has(check('- [글](없는.md)'), '링크가 안 됨', 1);
  has(check('- 하나\n- - 둘'), '목록 안의 목록', 1);
  has(check('- **굵게'), '짝이 안 맞아', 0);
  has(check('- 줄<br>바꿈'), 'HTML 은 글자 그대로', 0);
  has(check('a | b\n--- | ---'), '표는 줄마다', 1);
  has(check('### [상태](#상태) 다시'), '제목에는 링크를 못 씀', 1);
  quiet(check('- `![a](b.png)` 와 `<br>` 와 `**`'));
});

test('글: 굵은 글과 링크 글 안의 코드, 괄호가 든 주소와 단계', () => {
  const page = html('- **앞 `a*b` 뒤** [`ls` 결과](#상태) [위키](https://example.com/a_(b)) [재시도](#재시도 (둘))\n\n### 재시도 (둘)\n\n- 글').html;
  assert.match(page, /<strong>앞 <code>a\*b<\/code> 뒤<\/strong> <a href="#p1-1"><code>ls<\/code> 결과<\/a>/);
  assert.match(page, /href="https:\/\/example\.com\/a_\(b\)"/);
  assert.match(page, /<a href="#p1-3">재시도<\/a>/);
});

test('링크 주소의 입력란: 값이 들어가고, 빈 값이면 갈 곳을 뺌', () => {
  const host = { label: '서버', kind: 'host', value: 'web.example.com' }, use = cmd('ping {{host}}');
  assert.match(html(`${use}\n- [화면](https://{{host}}/app)`, { host }).html, /<a href="https:\/\/web\.example\.com\/app" data-u="[^"<>]+" target="_blank"/);
  assert.match(html(`${use}\n- [화면](https://{{host}}/app)`, { host: { ...host, value: '<서버>' } }).html, /<a data-u="[^"<>]+" target="_blank"/);
  has(check(`${use}\n- [화면]({{host}})`, { host }), 'kind 가 url 이나 origin', 1);
});

test('입력란 이름이 될 수 없는 {{글}} 과 화면에 안 나오는 입력란', () => {
  has(check('- {{한글}} 값'), '입력란으로 안 봄', 0);
  has(check('- {{user}} 값', { user: { label: '계정', kind: 'name', value: 'deploy' } }), '고칠 곳이 화면에 없음', 0);
});

test('암호 검사: 값은 막고, 값을 가져오는 명령은 막지 않음', () => {
  for (const t of ['MYSQL_ROOT_PASSWORD=Qwer1234!', 'DB_PASSWORD=hunter2hunter', 'PGPASSWORD=hunter2hunter psql', 'AWS_SECRET_ACCESS_KEY=abcdEFGH1234abcd', 'mysql --password hunter2hunter', 'curl -u deploy:hunter2 https://a', 'token: "abcd1234efgh"']) assert.ok(hasSecret(t), t);
  for (const t of ['$password = Read-Host -AsSecureString', '$token = Get-Content token.txt', 'set /p TOKEN=토큰을 붙여 넣음', '--from-file=token=./token.txt', '--secret=id=npm,src=.npmrc', 'PWD=/srv/app/current', 'token = os.environ["TOKEN"]', 'TOKEN=$(cat token.txt)', 'DB_PASSWORD_FILE=/run/secrets/db', 'npm_config_registry=https://a', 'curl -u "$USER:$PASS" https://a']) assert.ok(!hasSecret(t), t);
});

test('입력란이 아닌 <자리>: 태그와 입출력 방향은 봐줌', () => {
  quiet(check(cmd('echo "<title>문서</title>" > a.html')));
  quiet(check(cmd('cat > a.xml <<EOF\n<name>값</name>\n<host>\nEOF')));
  quiet(check(cmd('sort < 입력.txt > 출력.txt')));
  has(check(cmd('ssh <서버 주소>')), '입력란이 아님', 1);
  has(check(cmd('ssh <host>')), '입력란이 아님', 1);
});

test('빈칸이 들어가는 값: 여러 줄 따옴표 안은 되고, 안쪽 셸로 넘어가면 알림', () => {
  const msg = { msg: { label: '글', kind: 'text', value: '고친 내용' } };
  quiet(check(cmd('git commit -m "제목\n\n{{msg}}"'), msg));
  quiet(check(cmd("# it's\ngit commit -m \"{{msg}}\""), msg));
  has(check(cmd('ssh h "logger {{msg}}"'), msg), '안쪽 셸', 0);
  has(check(cmd("git commit -m '{{msg}}'"), msg), '큰따옴표 안', 1);
});

test('위험한 명령: 옵션이 끼거나 줄을 이어도 알림', () => {
  for (const c of ['kubectl -n web delete pod a', 'rsync -a \\\n  --delete a/ b/', 'rm --recursive a', 'docker compose down -v', 'terraform destroy']) has(check(cmd(c)), '지우거나 되돌리기 어려운', 0);
  has(check(cmd('Remove-Item a -Recurse', 'powershell x')), '지우거나 되돌리기 어려운', 0);
  quiet(check(cmd('rm a.txt')));
});

test('입력란 정의: 상속된 이름, 빈 from, 폴더를 준 글꼴은 도구 오류가 아님', () => {
  assert.equal(check(cmd('echo {{toString}}')).status, 1);
  assert.equal(check(cmd('echo {{a}}'), { a: { label: 'a', kind: 'name', from: '' } }).status, 1);
  assert.equal(check('- 글', {}, { font: '.' }).status, 1);
  has(check(cmd('echo "{{m}}"'), { m: { label: '글', kind: 'text', value: '“글”' } }), '둥근 큰따옴표', 1);
});

test('blocks: 따라온 값이 제 종류에 안 맞으면 알림', () => {
  const inputs = { url: { label: '주소', kind: 'url', value: 'https://example.com/a.git' }, repo: { label: '이름', kind: 'name', from: 'url|base' } };
  const dir = make(cmd('git clone {{url}} {{repo}}'), inputs);
  assert.equal(cg('blocks', '--dir', dir).status, 0);
  const r = cg('blocks', '--dir', dir, '--set', 'url=https://example.com/--bare.git');
  assert.equal(r.status, 2, r.out);
  assert.match(r.out, /따라온 값/);
});

test('순서도의 글에도 {{이름}} 을 씀', () => {
  const flow = { note: '{{dir}} 에서', rows: [{ place: '서버', nodes: [{ text: ['있음?'], kind: 'if', no: '{{dir}}', to: '상태' }] }] };
  const page = html('- 글', {}, { flow }).html;
  assert.match(page, /<p class="key"><span class="x" data-k="dir" data-f="">\/srv\/app<\/span> 에서/);
  assert.doesNotMatch(page, /\{\{/);
});

test('md: [+이름] 은 빼고 단계 링크는 제목 이름으로', () => {
  const md = html(`- [되돌리기](#화면 확인)\n\n### 화면 확인\n\n${cmd('ls', 'bash x [+dir]')}`).md;
  assert.match(md, /\[되돌리기\]\(#화면-확인\)/);
  assert.match(md, /```bash x\nls/);
});

test('init 과 인자: 빈 값, 못 쓰는 폴더, 원고만 있을 때', () => {
  const dir = path.join(root, 'only');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'guide.md'), '# 내 문서\n');
  assert.equal(cg('init', '--dir', dir, '--id', 'mine').status, 0);
  assert.equal(fs.readFileSync(path.join(dir, 'guide.md'), 'utf8'), '# 내 문서\n');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'guide.json'), 'utf8')).id, 'mine');
  assert.equal(cg('init', '--dir', path.join(dir, 'guide.md', 'x')).status, 2);
  assert.equal(cg('build', '--dir', make('- 글'), '--out', '').status, 2);
});

test('빈칸이 들어가는 값: 작은따옴표 안의 큰따옴표와, 셸이 실행하는 heredoc', () => {
  const msg = { msg: { label: '글', kind: 'text', value: '고친 내용' } };
  for (const c of [`curl -d '{"text": "{{msg}}"}' https://hook.example.com/a`, `ssh h 'cd /srv && git commit -m "{{msg}}"'`, `ssh-keygen -t ed25519 -C "{{msg}}" -f k`, `chmod 600 ~/.ssh/config && git commit -m "{{msg}}"`, 'cat > a.conf <<EOF\ntitle={{msg}}\nEOF', `ssh h <<'EOF'\ngit commit -m "{{msg}}"\nEOF`]) quiet(check(cmd(c), msg));
  quiet(check(cmd(`# "{{msg}}"\nit's "{{msg}}"`, 'text x'), msg));
  quiet(check(cmd('<# don\'t #>\ngit commit -m "{{msg}}"', 'powershell x'), msg));
  for (const c of [`ssh h bash -s <<'EOF'\ngit commit -m {{msg}}\nEOF`, 'cat <<EOF > run.sh\necho {{msg}}\nEOF', `bash -c 'echo \\"{{msg}}\\"'`]) has(check(cmd(c), msg), '큰따옴표 안', 1);
  has(check(cmd('sudo ssh h "git commit -m {{msg}}"'), msg), '안쪽 셸', 0);
});

test('암호 검사: 이름과 방식, 설명하는 글은 막지 않음', () => {
  for (const t of ['--set auth.existingSecret=my-db-secret', 'docker service create --name web --secret db_password nginx', "SET password_encryption = 'scram-sha-256'", 'existingSecret: harbor-admin', 'tokenizer: bert-base-uncased', 'const token = process.env.API_TOKEN;', 'password: config.db.password', 'grep password: application.yml', '$token = [Environment]::GetEnvironmentVariable("T")']) assert.ok(!hasSecret(t), t);
  quiet(check('- GitHub token: Settings 메뉴에서 만듦'));
  has(check('- token: abcd1234efgh'), '토큰이나 암호', 1);
  assert.ok(hasSecret('app --secret abcd1234efgh'));
});

test('입력란이 아닌 <자리>: 한글 주석과 속성, 비교, 따옴표 안의 태그', () => {
  quiet(check(cmd("cat > s.xml <<'EOF'\n<!-- 사내 저장소 -->\nEOF")));
  quiet(check(cmd('<!-- 운영 서버 -->\n<property name="title" value="배포 화면"/>', 'text x')));
  quiet(check(cmd(`awk '$1<5 {print "적음"} $1>9 {print "많음"}' a.txt`)));
  has(check(cmd('grep -A3 "<dependency>" pom.xml')), '입력란이 아님', 0);
  has(check(cmd('cat > a.conf <<EOF\nhost=<서버 이름>\nEOF')), '입력란이 아님', 1);
});

test('쓸 수 없는 자리와 null 입력란은 도구 오류가 아님', () => {
  const file = path.join(root, 'plain');
  fs.writeFileSync(file, 'x');
  assert.equal(cg('build', '--dir', make('- 글'), '--out', file).status, 2);
  for (const b of [{ label: 'b', kind: 'name', from: 'a' }, { label: 'b', kind: 'name', value: 'x', pair: 'a' }]) has(check(cmd('echo {{b}}'), { a: null, b }), '가리키는 입력란이 없음', 1);
});

test('순서도: end 다음의 start 는 화살표로 잇지 않음', () => {
  const at = (kind) => ({ text: ['칸'], kind, to: '상태' }), row = (...k) => ({ place: '서버', nodes: k.map(at) });
  const arrows = (...rows) => html('- 글', {}, { flow: { rows } }).html.match(/marker-end/g).length;
  assert.equal(arrows(row('do', 'end', 'start', 'do'), row('do')), 6);
  assert.equal(arrows(row('do', 'end'), row('start', 'do')), 4);
  assert.equal(arrows(row('do', 'do'), row('do', 'do')), 6);
});
