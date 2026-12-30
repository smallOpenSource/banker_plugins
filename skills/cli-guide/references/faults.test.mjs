// 잘못 쓰기 쉬운 원고를 알리는지, 맞게 쓴 원고를 막지 않는지. 실행: node --test faults.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { HERE } from './common.mjs';
import { hasSecret } from './secrets.mjs';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cg-')));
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
  fs.writeFileSync(path.join(dir, 'guide.md'), `# 문서\n\n## 서버\n\n### 상태\n\n${F}bash {{dir}}\nls {{dir}}\n${F}\n\n- 정상: 파일 이름\n\n### 다음\n\n${body}\n\n### 확인 범위\n\n- 시험용 글\n`);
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

// 지어낸 값. 비밀 검사기가 걸지 않게 조각으로 나눠 씀
const PW = ('Qwer' + '1234!'), KEY = ('abcd' + '1234' + 'efgh'), WORDS = ('hunter2' + 'hunter');

test('암호 검사: 값은 막고, 값을 가져오는 명령은 막지 않음', () => {
  for (const t of ['MYSQL_ROOT_PASSWORD=' + PW, 'DB_PASSWORD=' + WORDS, 'PGPASSWORD=' + WORDS + ' psql', 'AWS_SECRET_ACCESS_KEY=' + ('abcdEFGH' + '1234abcd'), 'mysql --password ' + WORDS, 'curl -u ' + ('deploy:' + 'hunter2') + ' https://a', 'token: "' + KEY + '"']) assert.ok(hasSecret(t), t);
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
  assert.equal(cg('init', '--dir', path.join(dir, 'guide.md', 'x'), '--id', 'mine').status, 2);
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
  has(check('- token: ' + KEY), '토큰이나 암호', 1);
  assert.ok(hasSecret('app --secret ' + KEY));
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

const MSG = { msg: { label: '글', kind: 'text', value: '고친 내용' } };

test('치환 안의 따옴표: 감싼 것은 통과, 안 감싼 것은 막음', () => {
  for (const c of ['N="$(printf "%s" "{{msg}}" | wc -c)"', 'git commit -m "$(printf "%s" "{{msg}}")"', 'N=`printf "%s" "{{msg}}"`', 'N="$(printf "%s" "(")" && echo "{{msg}}"']) quiet(check(cmd(c), MSG));
  for (const c of ['N="$(printf %s {{msg}})" && echo "$N"', 'N="`printf %s {{msg}}`"', 'N="$(a "$(b {{msg}})")"']) has(check(cmd(c), MSG), '큰따옴표 안', 1);
  has(check(cmd('Write-Output "$(Get-Item {{msg}})"', 'powershell x'), MSG), '큰따옴표 안', 1);
  quiet(check(cmd('Write-Output "$(Get-Item "{{msg}}")"', 'powershell x'), MSG));
});

test('안쪽 셸: 앞에 다른 명령과 옵션이 붙어도 알림', () => {
  for (const c of ['sudo -u app bash -c "echo {{msg}}"', 'docker exec app sh -c "echo {{msg}}"', 'kubectl exec p -- sh -c "echo {{msg}}"', 'su - app -c "echo {{msg}}"']) has(check(cmd(c), MSG), '안쪽 셸', 0);
  quiet(check(cmd('grep ssh "{{msg}}"'), MSG));
});

test('입력란이 아닌 <자리>: 정규식의 묶음 이름, 따옴표 안, heredoc 의 다른 꼴', () => {
  quiet(check(cmd(`if ($v -match '(?<ver>\\d+)') { $Matches.ver }`, 'powershell x')));
  has(check(cmd(`sed -i 's#<port>#80#' conf.xml`)), '입력란이 아님', 0);
  for (const c of ['cat <<\\EOF > x\n<port>\n{{msg}}\nEOF', `cat <<'END-OF' > x\n<port>\n{{msg}}\nEND-OF`]) quiet(check(cmd(c), MSG));
  has(check(cmd('ssh <port>')), '입력란이 아님', 1);
});

test('빈칸을 넣은 {{ 이름 }} 은 입력란 이름과 같을 때만 알림', () => {
  has(check(cmd('ls {{ dir }}')), '빈칸을 빼고 {{dir}}', 0);
  quiet(check(cmd('echo "{{ other }}"')));
});

test('명령에 든 보이지 않거나 바뀐 글자', () => {
  for (const c of ['echo\u00a0hi', 'ec\u200bho hi', 'ls \u2013l', 'echo \u201cx y\u201d', 'ls a \\ \n  b']) has(check(cmd(c)), '그대로 실행하면 틀릴 수', 0);
  quiet(check(cmd('ls a \\\n  b')));
});

test('md 에서 다르게 보이는 글과 칸 머리의 백틱', () => {
  has(check(cmd('ls', 'bash `/srv`')), '명령 칸 머리에는', 1);
  for (const t of ['- 경로 D:\\배포\\*.zip', '- 파일 __init__ 을 봄']) has(check(t), 'md', 0);
  quiet(check('- `D:\\배포\\*.zip` 과 `__init__`'));
});

test('긴 heredoc 과 끊기지 않는 긴 줄에서도 끝남', () => {
  assert.equal(check(cmd(`base64 -d > x <<'EOF'\n${'A'.repeat(200000)}\nEOF`)).status, 0);
  const at = Date.now();
  for (const c of ['0a1b', '토큰 ', '비밀번호: a/', '비밀번호(']) hasSecret(c.repeat(16000), true);
  assert.ok(Date.now() - at < 1500, `${Date.now() - at}ms`);
});

test('위험한 명령: 옵션이 대상 뒤에 와도, 작업 내용을 버리는 git 도 알림', () => {
  for (const c of ['rd D:\\a\\old /s /q', 'rmdir X /s /q', 'del X\\a /s /q']) has(check(cmd(c, 'bat x')), '지우거나 되돌리기 어려운', 0);
  for (const c of ['rm /srv/app/old -rf', 'git checkout .', 'git restore .']) has(check(cmd(c)), '지우거나 되돌리기 어려운', 0);
  for (const c of ['docker run --rm -it --name w img ls -r', 'git restore --staged a', 'git checkout main']) quiet(check(cmd(c)));
});

test('repo: 자기 서버의 주소 꼴을 받고, 옵션으로 읽힐 값은 막음', () => {
  const at = (value) => check(cmd('git clone {{r}}'), { r: { label: '저장소', kind: 'repo', value } }).status;
  for (const v of ['git@10.0.0.5:/srv/git/site.git', 'git@srv:site.git', 'ssh://srv/team/site.git', 'gitsrv:team/site.git', 'git@srv:team/site.git']) assert.equal(at(v), 0, v);
  for (const v of ['-oProxy:x', 'ext::sh', 'C:\\a', 'https://me:pw@a.example/x.git']) assert.equal(at(v), 1, v);
  assert.match(check(cmd('git clone {{r}}'), { r: { label: '저장소', kind: 'repo', value: 'x' } }).out, /예: https/);
});

test('text 칸에서는 빈칸이 드는 값을 따옴표 없이 씀', () => {
  quiet(check(cmd('제목: {{msg}}', 'text 병합 요청'), MSG));
});

test('암호 검사: 이름이 한글인 값을 찾음', () => {
  const dollar = ('P@$$' + 'w0rd'), low = ('admin' + '1234');
  for (const t of [`토큰: ${KEY}`, `비밀번호: ${PW}`, `암호는 ${PW}`, `비번 ${PW}`, `패스워드=${PW}`, `접속 키 ${KEY}`, `인증키: ${KEY}`, `API 키: ${KEY}`, `api키 = ${KEY}`, `비밀 번호 : ${PW}`, `비밀번호：${PW}`, `**비밀번호**: ${PW}`, `**비밀번호:** ${PW}`,
    `비밀번호: \`${PW}\``, `토큰은 "${KEY}"`, `암호는 ${PW}입니다`, `비밀번호(초기값): ${PW}`, `비밀번호(${PW})로 들어감`, `토큰 값은 ${KEY}`, `비번: ${dollar}`, `비밀번호를 ${low} 로 바꿈`, `아이디/비밀번호: deploy/${low}`, `ID/PW: deploy / ${low}`, '비밀번호: ' + ('19' + '8501')]) for (const prose of [true, false]) assert.ok(hasSecret(t, prose), `${prose} ${t}`);
  assert.ok(hasSecret(`echo ok # 비번 ${PW}`));
  for (const t of [`- **password**: \`${KEY}\``, `- 비밀번호는 ${PW}`, `| 이름 | 값 |\n|---|---|\n| 비밀번호 | ${PW} |`, `| 계정 | **암호** |\n|---|---|\n| deploy | \`${PW}\` |`, `| 이름 | 값 |\n|---|---|\n| \`DB_PASSWORD\` | \`${KEY}\` |`]) has(check(t), '토큰이나 암호', 1);
  has(check(cmd('echo "{{v}}"'), { v: { label: 'DB 비밀번호', kind: 'text', value: ('Qwer' + '1234') } }), '토큰이나 암호', 1);
});

test('암호 검사: 한글 이름 뒤라도 값이 아닌 글은 막지 않음', () => {
  for (const t of ['비밀번호: 관리자에게 받음', '토큰: Settings 메뉴에서 만듦', '암호는 8자 이상', '비밀번호를 입력함', '비밀번호: 8~16자, 영문+숫자', '토큰: GITLAB_TOKEN2 변수에 넣음', '토큰은 ~/.npmrc 에 있음', '비밀번호: application-v2.yml 의 값', '암호는 SHA-256 으로 저장됨', '암호: AES256', '접속 키: id_ed25519', '토큰: https://git.example.com/a1/tokens 에서 만듦', '비밀번호: web01 관리자에게 받음', '토큰: admin1@example.com 에게 청함',
    '비밀번호가 틀리면 ORA-01017', '비밀번호 ORA-01017 오류', '토큰: ghp_xxxxxxxx1', '비밀번호: ********', '토큰: abc123...', '토큰 OAuth2.0 방식', '토큰: 4096', '비밀번호: <비밀번호>', '비밀번호: 1234 처럼 쉬운 것은 안 됨', '암호화 v2abcd', '토큰: vault.example.com:8200 에서 받음', '토큰이 HTTP401 을 냄', '비밀번호: [a-zA-Z0-9]{8,}']) for (const prose of [true, false]) assert.ok(!hasSecret(t, prose), `${prose} ${t}`);
  for (const t of ['read -s -p "비밀번호: " DB_PW1x', 'read -s -p "비밀번호" DBPASS123', 'echo "토큰: $TOKEN1"', 'grep -r 토큰 src/v2/', 'grep 비밀번호 app1.log', 'set /p PW=비밀번호: ', 'PW=$(cat pw1.txt)', 'PW=os.environ["PW1"]', 'echo 토큰: `cat t1.txt`']) assert.ok(!hasSecret(t), t);
  quiet(check('| 비밀번호 | 토큰 |\n|---|---|\n| 관리자에게 받음 | Settings 메뉴에서 만듦 |'));
});

test('path 의 ~: 홈으로 풀리는 자리면 통과, 안 풀리는 자리면 알리고 화면과 --set 에서도 안 받음', () => {
  const home = { work: { label: '작업 폴더', kind: 'path', value: '~/work' } }, rootAt = { work: { ...home.work, value: '/srv/work' } };
  const good = ['cd {{work}}', 'ls {{work}}/a && ls {{work}}', 'OUT={{work}} ls', 'ssh h "cd {{work}} && ls"', "ssh h 'cd {{work}}'", 'scp a.zip h:{{work}}/', 'echo "$(ls {{work}})"', '# {{work}} 를 봄\nls', 'echo {{work|base}} "{{work|base}}"'];
  const bad = ['cd "{{work}}"', "cd '{{work}}'", 'app --dir={{work}}', 'cat > a.conf <<EOF\nroot={{work}}\nEOF', 'bash -c "ls \\"{{work}}\\""'];
  for (const c of good) quiet(check(cmd(c), home));
  for (const c of bad) has(check(cmd(c), home), '홈으로 안 풀리고', 1);
  for (const h of ['powershell x', 'text x']) has(check(cmd('cd {{work}}', h), home), '홈으로 안 풀리고', 0);
  for (const c of bad) quiet(check(cmd(c), rootAt));
  const set = (c, v) => cg('blocks', '--dir', make(cmd(c), rootAt), '--set', `work=${v}`);
  assert.equal(set(good[0], '~/x').status, 0);
  const r = set(bad[0], '~/x');
  assert.equal(r.status, 2, r.out);
  assert.match(r.last.reason, /홈으로 안 풀림/);
  assert.match(html(cmd(bad[0]), rootAt).html, /"kind":"path","flat":true/);
});
