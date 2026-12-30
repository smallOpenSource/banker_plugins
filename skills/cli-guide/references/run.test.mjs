// 명령을 실제로 돌리는 길의 시험: run, note, blocks --to, 돌린 기록. 저장소는 모두 임시 폴더의 bare 저장소. 실행: node --test run.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { HERE } from './common.mjs';
import { howTo, scriptText } from './script.mjs';
import { wipes } from './wipe.mjs';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cgr-')));
after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
const WIN = process.platform === 'win32', F = '```', URL1 = 'https://git.example.com/team/site.git';
// 셸에 넣을 경로. 임시 폴더에 띄어쓰기나 한글이 있어도 한 낱말이 되게 따옴표로 감쌈
const slash = (p) => `'${p.replace(/\\/g, '/')}'`, at = (...p) => path.join(root, ...p);
let seq = 0;

// 이 PC 의 git 설정이 끼어들지 않게 하고, 부른 쪽이 준 것만 더함
const CLEAN = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(?:CONFIG|ALLOW|DIR|WORK)/i.test(k)));
function cg(argv, env = {}) {
  const r = spawnSync(process.execPath, [path.join(HERE, 'cg.mjs'), ...argv], { encoding: 'utf8', env: { ...CLEAN, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  return { status: r.status, out: r.stdout, err: r.stderr, last: JSON.parse(r.stdout.trimEnd().split('\n').pop()) };
}
function git(...a) {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.equal(r.status, 0, `git ${a.join(' ')}\n${r.stderr}`);
  return r.stdout.trim();
}
// 커밋 하나가 든 bare 저장소
function bare(name) {
  const src = at(`${name}-src`), to = at(`${name}.git`);
  git('init', '-q', src);
  git('-C', src, 'commit', '-q', '--allow-empty', '-m', 'one');
  git('-C', src, 'branch', '-M', 'main');
  git('clone', '-q', '--bare', src, to);
  return to;
}
const heads = (dir) => git('-C', dir, 'for-each-ref', '--format=%(refname) %(objectname)');
function guide(blocks, { inputs = {}, range = '- 시험용 글', after: tail = '- 정상: 끝남' } = {}) {
  const dir = at(`d${++seq}`);
  fs.mkdirSync(dir);
  const steps = blocks.map((b, i) => { const [lang, body] = Array.isArray(b) ? b : ['bash', b]; return `### 단계 ${i + 1}\n\n${F}${lang} 창\n${body}\n${F}\n\n${tail}\n`; });
  fs.writeFileSync(path.join(dir, 'guide.md'), `# 문서\n\n## 자리\n\n${steps.join('\n')}\n### 확인 범위\n\n${range}\n`);
  fs.writeFileSync(path.join(dir, 'guide.json'), JSON.stringify({ id: 'doc', inputs }));
  return dir;
}
const run = (dir, n, more = [], env = {}) => cg(['run', '--dir', dir, '--n', String(n), ...more], env);
const clone = (to, url = URL1) => `git clone -q ${url} ${slash(to)}`;
const push = (w) => `cd ${slash(w)} && git commit -q --allow-empty -m two && git push -q origin HEAD:main`;

test('run: 호출마다 새 프로세스여도 clone 과 push 가 시험용 저장소로만 가고, 커밋할 이름이 있음', () => {
  const lab = bare('lab'), w = at('w1'), dir = guide([clone(w), push(w)]), was = heads(lab);
  const first = run(dir, 1, ['--repo', `${URL1}=${lab}`]);
  assert.equal(first.status, 0, first.out + first.err);
  const second = run(dir, 2); // 짝을 다시 주지 않음
  assert.equal(second.status, 0, second.out + second.err);
  assert.notEqual(heads(lab), was);
  assert.equal(git('-C', w, 'log', '-1', '--format=%an'), 'cli-guide');
});

test('run: 작업 폴더만 바꿔 1번부터 다시 돌리면 같은 이름의 거절이 나오고, 올린 뒤에 그 방법을 알림', () => {
  const lab = bare('reject'), work = { label: '작업 폴더', kind: 'text', value: 'w' };
  const dir = guide([`git clone -q ${URL1} "{{work}}"`, 'cd "{{work}}" && git checkout -q -b feat/a && git commit -q --allow-empty -m "$$"', 'cd "{{work}}" && git push origin feat/a'], { inputs: { work } });
  const all = (name) => [1, 2, 3].map((n) => run(dir, n, ['--set', `work=${at(name).replace(/\\/g, '/')}`, '--repo', `${URL1}=${lab}`]));
  const first = all('again-1');
  assert.deepEqual(first.map((r) => r.status), [0, 0, 0], first.map((r) => r.err).join(''));
  assert.deepEqual(first.map((r) => /손으로 commit, push 하지 않음/.test(r.last.next)), [false, false, true]);
  const again = all('again-2');
  assert.deepEqual(again.map((r) => r.status), [0, 0, 1]);
  assert.match(again[2].err, /rejected/);
});

test('run: 시험용이 아닌 주소가 하나라도 있으면 돌리기 전에 멈춤', () => {
  const lab = bare('only'), mark = at('ran'), dir = guide([`echo x > ${slash(mark)} && git ls-remote ${URL1}`, `echo x > ${slash(mark)} && git ls-remote git@git.example.com:team/other.git`]);
  assert.equal(run(dir, 1).status, 2);
  const r = run(dir, 2, ['--repo', `${URL1}=${lab}`]);
  assert.equal(r.status, 2, r.out);
  assert.match(r.last.reason, /git@git\.example\.com:team\/other\.git/);
  assert.match(r.last.next, /--repo/);
  assert.ok(!fs.existsSync(mark));
});

test('run: 명령에 안 보이는 주소(remote, 부른 쪽의 GIT_ 변수)로도 진짜 저장소에 안 감', () => {
  const real = bare('real'), w = at('w3'), was = heads(real);
  git('clone', '-q', real, w);
  const dir = guide([push(w), `cd ${slash(w)} && git remote set-url origin ${URL1.replace('site', 'hidden')} ; git push origin HEAD:main`, `cd ${slash(w)} && git fetch origin`]);
  const r = run(dir, 1);
  assert.equal(r.status, 1, r.out + r.err);
  assert.match(r.err, /시험용 저장소가 아니라 보내지 않음/);
  assert.equal(run(dir, 2).status, 2);
  git('-C', w, 'remote', 'set-url', 'origin', URL1);
  const net = run(dir, 3, [], { GIT_ALLOW_PROTOCOL: 'https:file', GIT_CONFIG_GLOBAL: at('none') });
  assert.equal(net.status, 1, net.out + net.err);
  assert.match(net.err, /not allowed/);
  assert.equal(heads(real), was);
});

test('run: 설정이 닿지 않는 명령(sudo, ssh, 훅 끄기)은 돌리지 않음', () => {
  const mark = slash(at('escaped')), list = [`echo x > ${mark}; sudo git pull`, `echo x > ${mark}; ssh h "cd /srv && git pull"`, `echo x > ${mark}; git push --no-verify origin main`, `echo x > ${mark}; git -c core.hooksPath=/dev/null push`, `echo x > ${mark}; env -i git push`];
  const dir = guide(list);
  list.forEach((c, i) => { const r = run(dir, i + 1); assert.equal(r.status, 2, c + r.out); assert.match(r.last.reason, /닿지 않는/); });
  assert.ok(!fs.existsSync(at('escaped')));
});

// 2.32 보다 낮은 git 은 GIT_CONFIG_GLOBAL 을 모르고 홈의 설정을 읽음. 그 변수를 지우고 부르는 git 으로 흉내
function oldGit(name, more = '') {
  const dir = at(name), found = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).stdout.trim();
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'git'), `#!/bin/sh\nunset GIT_CONFIG_GLOBAL${more}\nexec ${found} "$@"\n`, { mode: 0o755 });
  return { PATH: `${dir}:${process.env.PATH}` };
}

test('run: 옛 git 에서도 시험용 저장소로 가고, 막을 수 없는 git 이면 돌리지 않음', { skip: WIN && 'sh 로 만든 가짜 git 을 씀. 리눅스와 맥에서 돎' }, () => {
  const real = bare('oldreal'), lab = bare('oldlab'), home = at('home'), was = heads(real);
  fs.mkdirSync(home);
  // 사용자의 설정이 문서의 주소를 진짜 저장소로 보냄
  fs.writeFileSync(path.join(home, '.gitconfig'), `[url "file://${real}"]\n\tinsteadOf = ${URL1}\n`);
  const dir = guide([clone(at('w4')), push(at('w4'))]), env = { HOME: home, XDG_CONFIG_HOME: home, ...oldGit('git-old') };
  const first = run(dir, 1, ['--repo', `${URL1}=${lab}`], env), labWas = heads(lab);
  assert.equal(first.status, 0, first.out + first.err);
  assert.equal(run(dir, 2, [], env).status, 0);
  assert.notEqual(heads(lab), labWas);
  assert.equal(heads(real), was);
  const weak = run(dir, 2, [], { ...env, ...oldGit('git-weak', ' GIT_ALLOW_PROTOCOL') });
  assert.equal(weak.status, 3, weak.out);
  const deaf = run(dir, 2, [], { ...env, ...oldGit('git-deaf', '\nHOME=/nonexistent XDG_CONFIG_HOME=/nonexistent') });
  assert.equal(deaf.status, 3, deaf.out);
});

test('run: --repo 는 bare 저장소만 받음', () => {
  const plain = at('plain');
  git('init', '-q', plain);
  const dir = guide([clone(at('w5'))]);
  for (const v of [`${URL1}=${plain}`, `${URL1}=${at('nowhere')}`, URL1]) assert.equal(run(dir, 1, ['--repo', v]).status, 2, v);
});

test('run: 종료 코드와 마지막 줄의 JSON, text 칸은 안 돌림', () => {
  const dir = guide(['printf "끝"', 'echo a; exit 7', ['text', 'server {}']]);
  const ok = run(dir, 1);
  assert.equal(ok.status, 0, ok.err);
  assert.ok(ok.out.startsWith('끝\n{'), ok.out);
  const bad = run(dir, 2);
  assert.deepEqual([bad.status, bad.last.exit], [1, 7]);
  assert.equal(run(dir, 3).status, 2);
  assert.equal(cg(['run', '--dir', dir]).status, 2);
});

const cold = (dir) => /돌린 뒤 바뀐 명령 \d+개: ([^\n]*?)\. 다시/.exec(cg(['check', '--dir', dir]).out)?.[1] ?? '';
const RAN = { range: '| 단계 | 방법 |\n|---|---|\n| 모두 | 리눅스에서 실행함 |' };

test('기록: 돌린 뒤 고친 명령과 안 돌린 명령은 "실행함" 이라고 적은 문서에서 알림', () => {
  const dir = guide(['echo one', 'echo two'], RAN), file = path.join(dir, 'guide.md');
  assert.equal(cold(dir), '1(단계 1), 2(단계 2)');
  run(dir, 1);
  cg(['note', '--dir', dir, '--n', '2', '--where', '운영 서버(Rocky 8)']);
  assert.equal(cold(dir), '');
  assert.match(fs.readFileSync(path.join(dir, 'runs.json'), 'utf8'), /운영 서버\(Rocky 8\)/);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('echo two', 'echo three'));
  assert.equal(cold(dir), '2(단계 2)');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/- 정상: 끝남\n\n### 확인/, '- 정상(예상, 확인 전): three\n\n### 확인'));
  assert.equal(cold(dir), '');
});

test('기록: 실패 줄만 확인 전이라고 적은 단계의 안 돌린 명령은 알림', () => {
  assert.equal(cold(guide(['echo one'], { ...RAN, after: '- 정상: 끝남\n- 실패(예상, 확인 전): 거절됨' })), '1(단계 1)');
  assert.equal(cold(guide(['echo one'], { ...RAN, after: '- 정상(예상, 확인 전): 끝남\n- 실패(예상, 확인 전): 거절됨' })), '');
});

test('기록: 실패한 명령은 안 남고, 넣은 값은 파일에 안 적히고, 값이 달라도 같은 명령', () => {
  const dir = guide(['echo {{dir}}', 'exit 3'], { ...RAN, inputs: { dir: { label: '폴더', kind: 'name', value: 'aaa' } } });
  run(dir, 1, ['--set', 'dir=customer-host']);
  run(dir, 2);
  assert.equal(cold(dir), '2(단계 2)');
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'runs.json'), 'utf8'), /customer-host/);
  assert.equal(cg(['note', '--dir', dir, '--n', '2']).status, 2);
  fs.writeFileSync(path.join(dir, 'runs.json'), '[');
  assert.equal(cg(['check', '--dir', dir]).status, 2);
});

test('blocks --to: 명령만 파일로. 그대로 돌아가고, 있는 파일은 안 덮음', () => {
  const dir = guide(['echo OK', 'echo {{host}}'], { inputs: { host: { label: '서버', kind: 'host', value: '<서버>' } } }), file = at('새 폴더', 's.sh');
  const r = cg(['blocks', '--dir', dir, '--n', '1', '--to', file]);
  assert.equal(r.status, 0, r.out);
  assert.equal(r.out.trimEnd().split('\n').length, 1);
  assert.equal(fs.readFileSync(file, 'utf8'), 'echo OK\n');
  assert.equal(cg(['blocks', '--dir', dir, '--n', '1', '--to', file]).status, 2);
  assert.equal(cg(['blocks', '--dir', dir, '--to', at('b.sh')]).status, 2);
  // 값이 비어 뽑지 못하면 빈 파일도 남지 않음
  assert.equal(cg(['blocks', '--dir', dir, '--n', '2', '--to', at('c.sh')]).status, 1);
  assert.ok(!fs.existsSync(at('c.sh')));
});

test('뽑은 파일의 글: PowerShell 은 BOM, cmd 는 BOM 없이, 둘 다 CRLF', () => {
  assert.equal(scriptText('powershell', '글\nb'), '\ufeff글\r\nb\r\n');
  assert.equal(scriptText('bat', '글\nb'), '글\r\nb\r\n');
  assert.equal(scriptText('bash', '글\nb'), '글\nb\n');
  // chcp 가 뒤의 명령을 삼키지 않고, PowerShell 5.1 이 안 받는 < 가 따옴표 밖에 없음
  assert.match(howTo('cmd', 'a.cmd'), /chcp 65001 <nul >nul .*<a\.cmd"$/);
  assert.doesNotMatch(howTo('cmd', 'a.cmd').replace(/"[^"]*"/g, ''), /[<>&]/);
  assert.match(howTo('ps1', 'a.ps1'), /-File "a\.ps1"$/);
});

test('blocks --set: 틀린 까닭에 받은 값을 보임', () => {
  const dir = guide(['ls {{dir}}'], { inputs: { dir: { label: '폴더', kind: 'path', value: '/srv/app' } } });
  const r = cg(['blocks', '--dir', dir, '--n', '1', '--set', 'dir=C:/Program Files/Git/srv/app']);
  assert.equal(r.status, 2);
  assert.match(r.last.reason, /C:\/Program Files\/Git\/srv\/app/);
});

test('run: Windows 의 cmd 와 PowerShell. 한글 경로, %i, 실패한 종료 코드', { skip: !WIN && 'Windows 에만 있는 셸' }, () => {
  const lab = bare('win'), dir = guide([
    ['bat', `mkdir "${at('한글 폴더')}"\nfor %i in (1 2) do @echo n%i\ncd /d "${at('한글 폴더')}" && git clone -q ${URL1} site`],
    ['powershell', `Set-Content -Path '${at('한글.txt')}' -Value '글'\nWrite-Output '끝'`],
    ['bat', 'exit /b 5'], ['powershell', 'cmd /c exit 6'], ['bat', 'dir /b no-such-file']]);
  const c = run(dir, 1, ['--repo', `${URL1}=${lab}`]);
  assert.equal(c.status, 0, c.out + c.err);
  assert.match(c.out, /n1\r?\nn2/);
  assert.ok(fs.existsSync(at('한글 폴더', 'site', '.git')));
  const p = run(dir, 2);
  assert.equal(p.status, 0, p.out + p.err);
  assert.ok(fs.existsSync(at('한글.txt')));
  assert.equal(run(dir, 4).last.exit, 6);
  assert.equal(run(dir, 5).status, 1);
});

test('run: Windows 의 cmd. 부른 쪽의 프롬프트가 출력에 안 섞이고, 줄을 삼키는 명령 뒤가 안 돌면 돌린 것으로 안 적음', { skip: !WIN && 'Windows 에만 있는 셸' }, () => {
  const dir = guide([['bat', 'echo one\necho two'], ['bat', 'sort >nul\necho three']]);
  const ok = run(dir, 1, [], { Prompt: 'zz$G' });
  assert.equal(ok.status, 0, ok.out + ok.err);
  assert.match(ok.out, /^one\r?$/m);
  assert.doesNotMatch(ok.out, /zz>/);
  const cut = run(dir, 2);
  assert.equal(cut.status, 1, cut.out + cut.err);
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(path.join(dir, 'runs.json'), 'utf8'))).length, 1);
});

test('blocks --to 의 how 줄: Windows 의 cmd 와 PowerShell 어느 쪽에 붙여도 돎', { skip: !WIN && 'Windows 에만 있는 셸' }, () => {
  const dir = guide([['bat', 'mkdir "한글 폴더"\nfor %i in (1 2) do @echo n%i'], ['powershell', "New-Item -ItemType Directory '한글 폴더' | Out-Null\nWrite-Output n1 n2"]]);
  const from = {
    cmd: (line, cwd) => spawnSync('cmd.exe', ['/d', '/s', '/c', `"${line}"`], { cwd, encoding: 'utf8', windowsVerbatimArguments: true, stdio: ['ignore', 'pipe', 'pipe'] }),
    ps: (line, cwd) => spawnSync('powershell.exe', ['-NoProfile', '-EncodedCommand', Buffer.from(line, 'utf16le').toString('base64')], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }),
  };
  for (const [n, name] of [[1, '명령.cmd'], [2, '명령 하나.ps1']]) for (const [shell, paste] of Object.entries(from)) {
    const cwd = at(`how-${n}-${shell}`), { how } = cg(['blocks', '--dir', dir, '--n', String(n), '--to', path.join(cwd, name)]).last, r = paste(how, cwd);
    assert.match(r.stdout, /n1\r?\n[^]*n2/, `${shell}: ${how}\n${r.stdout}${r.stderr}`);
    assert.ok(fs.existsSync(path.join(cwd, '한글 폴더')), `${shell}: ${how}`);
  }
});

test('blocks --to: how 줄에 그대로 못 쓰는 cmd 파일 이름은 쓰기 전에 막음', () => {
  const dir = guide([['bat', 'dir'], 'ls']);
  for (const name of ['a b.cmd', 'a&b.cmd', '$a.cmd']) { assert.equal(cg(['blocks', '--dir', dir, '--n', '1', '--to', at(name)]).status, 2, name); assert.ok(!fs.existsSync(at(name))); }
  assert.equal(cg(['blocks', '--dir', dir, '--n', '2', '--to', at('a b.sh')]).status, 0);
});

test('run: ~/ 로 시작하는 값은 정말 홈 아래로 가고, 풀리지 않는 자리면 돌리기 전에 멈춤', () => {
  const dir = guide(['mkdir -p {{work}}/a && cd {{work}} && echo x > b.txt', 'mkdir -p "{{keep}}/c"'], { inputs: { work: { label: '작업 폴더', kind: 'path', value: '~/work' }, keep: { label: '보관 폴더', kind: 'path', value: '/srv/keep' } } });
  const home = at('tilde-home');
  fs.mkdirSync(home);
  for (const [set, name] of [[[], 'work'], [['--set', 'work=~/other'], 'other']]) {
    const r = run(dir, 1, set, { HOME: home });
    assert.equal(r.status, 0, r.out + r.err);
    assert.ok(fs.existsSync(path.join(home, name, 'a')) && fs.existsSync(path.join(home, name, 'b.txt')));
  }
  assert.equal(run(dir, 2, ['--set', 'keep=~/x'], { HOME: home }).status, 2);
  assert.ok(!fs.existsSync('~'));
});

test('blocks --set: Git Bash 가 바꿨을 수 있는 값은 막고, 바꾸기를 끄면 받음', () => {
  const dir = guide(['ls {{dir}}'], { inputs: { dir: { label: '폴더', kind: 'path', value: '/srv/app' } } }), put = (env) => cg(['blocks', '--dir', dir, '--set', 'dir=C:/Git/srv/app'], { MSYSTEM: '', MSYS_NO_PATHCONV: '', ...env });
  const r = put({ MSYSTEM: 'MINGW64' });
  assert.equal(r.status, 2, r.out);
  assert.match(r.last.next, /MSYS_NO_PATHCONV=1/);
  for (const env of [{}, { MSYSTEM: 'MINGW64', MSYS_NO_PATHCONV: '1' }]) assert.equal(put(env).status, 0);
});

test('run: C:/ 로 시작하는 값이 bash 와 PowerShell 에서 그 폴더로 감', { skip: !WIN && 'Windows 의 경로 꼴' }, () => {
  // 임시 폴더의 경로에는 입력란이 안 받는 빈칸이나 ~ 가 있을 수 있음
  const base = fs.mkdtempSync(path.join(process.env.PUBLIC ?? 'C:/Users/Public', 'cgr-')), work = `${base.replace(/\\/g, '/')}/한글`;
  try {
    const dir = guide(['mkdir -p {{work}}/a', ['powershell', 'New-Item -ItemType Directory {{work}}/b | Out-Null'], 'rm -rf {{work}}/a'], { inputs: { work: { label: '작업 폴더', kind: 'path', value: 'C:/work' } } });
    for (const n of [1, 2]) { const r = run(dir, n, ['--set', `work=${work}`]); assert.equal(r.status, 0, r.out + r.err); }
    assert.deepEqual(fs.readdirSync(work).sort(), ['a', 'b']);
    assert.equal(run(dir, 3, ['--set', `work=${work}`]).status, 0);
    assert.deepEqual(fs.readdirSync(work), ['b']);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

// ---------- 출력에 나온 글

const unseen = (dir, level = '고칠 것') => [...cg(['check', '--dir', dir]).out.matchAll(new RegExp(`^${level} .*?(?:나온 적이 없는|견주지 못한) 글: \`(.*?)\`\\.`, 'gm'))].map((m) => m[1]);

test('출력: 돌린 명령의 출력에 나온 적이 없는 정상과 실패의 글을 고칠 것으로 냄', () => {
  const dir = guide(['echo "Already up to date."', 'echo "bash: no such app: denied" >&2; exit 3'], { after: '- 정상: `Already up to date.` 또는 `Fast-forward`\n- `denied`: 권한을 봄\n- 주소 오류(`Repository not found`)가 나오면 주소를 다시 봄\n- `node: command not found`: Node 를 깖' });
  assert.deepEqual(unseen(dir), []); // 하나도 안 돌렸으면 볼 것 한 줄
  assert.match(cg(['check', '--dir', dir]).out, /볼 것 +guide\.md +돌린 기록이 없어 정상과 실패의 글 \d+개/);
  run(dir, 1);
  assert.equal(run(dir, 2).last.exit, 3);
  const want = ['Fast-forward', 'Repository not found', 'node: command not found'];
  assert.deepEqual(unseen(dir), [...want, ...want]); // 실패한 명령의 stderr 도 본 것
  assert.equal(cg(['build', '--dir', dir]).status, 1);
  const file = path.join(dir, 'guide.md'), fix = (t) => t.replaceAll(' 또는 `Fast-forward`', '\n- 정상(예상, 확인 전): `Fast-forward`').replaceAll('- 주소', '- 실패(예상, 확인 전): 주소').replaceAll('- `node', '- 실패(예상, 확인 전): `node');
  fs.writeFileSync(file, fix(fs.readFileSync(file, 'utf8')));
  assert.deepEqual(unseen(dir), []);
  assert.equal(cg(['build', '--dir', dir]).status, 0);
});

test('출력: 값, 바뀌는 자리, 빈칸, 색, 접힌 줄, 경로의 빗금은 맞게 보고, 출력이 아닌 글은 걸지 않음', () => {
  const inputs = { name: { label: '이름', kind: 'name', value: 'site' }, sha: { label: '해시', kind: 'sha256', value: '<해시>' } };
  const said = ["정상: `Cloning into '{{name}}'...` 뒤에 `fatal` 없이 끝남", "정상: `Cloning into 'site'...`", '정상: `[{{name}} <해시>] first post`, `made:   out/a.html`, `100%`', '`very long line that is wrapped here`: 다시 함', '정상: `{{sha}}`',
    '`git pull` 이 실패하면 멈춤', '정상: `out/b.html` 과 `index.html` 이 생김', '실패: `denied` 가 나오면 `--force` 를 붙이지 말고 `확인` 단추를 누름', '정상: `저장` 버튼이 보임', '정상: `NPM_TOKEN` 이 있음', '`0` 이 나옴: 멈춤', '토큰은 `Settings` 에서 만듦', '정상: `{{name}}` 이 보임'];
  const dir = guide(['echo "Cloning into \'{{name}}\'..."; printf "[%s 0a1b2c3] first post\\n\\033[32mmade: out\\\\\\\\a.html\\033[0m\\n 50%%\\r100%%\\n" "{{name}}"; printf "very long line that\\nis wrapped here\\ndenied\\n"'], { inputs, after: said.map((t) => `- ${t}`).join('\n') });
  const r = run(dir, 1, ['--set', 'name=other']);
  assert.equal(r.status, 0, r.err);
  assert.deepEqual(unseen(dir), [], r.out);
  const file = path.join(dir, 'guide.md');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('first post`', 'second post`').replace('`denied`', '`den`'));
  assert.deepEqual(unseen(dir), ['[{{name}} <해시>] second post', 'den']);
});

test('출력: note --seen 도 기록으로 세고, run 폴더를 지웠으면 막지 않고 알림', () => {
  const dir = guide(['echo one', 'systemctl status app'], { after: '- 정상: `active (running)`' }), file = at('본 글.txt');
  run(dir, 1);
  const bare2 = cg(['note', '--dir', dir, '--n', '2', '--where', '서버(Rocky 8)']);
  assert.match(bare2.last.next, /--seen/);
  assert.equal(unseen(dir).length, 2);
  fs.writeFileSync(file, '   Active: active (running) since Mon\r\n');
  assert.equal(cg(['note', '--dir', dir, '--n', '2', '--where', '서버(Rocky 8)', '--seen', file]).status, 0);
  assert.deepEqual(unseen(dir), []);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'runs.json'), 'utf8'), /since Mon/);
  assert.equal(fs.readFileSync(path.join(dir, 'run', '.gitignore'), 'utf8'), '*\n');
  fs.rmSync(path.join(dir, 'run'), { recursive: true });
  assert.deepEqual([unseen(dir), unseen(dir, '볼 것  ').length], [[], 2]);
});

test('run: 뒤에서 계속 도는 명령이 있어도 끝나고, 출력은 차례대로 보임', { skip: WIN && 'sh 의 & 를 씀. 리눅스와 맥에서 돎' }, () => {
  const dir = guide(['sleep 8 & echo started; echo warned >&2']), from = Date.now(), r = run(dir, 1);
  assert.equal(r.status, 0, r.err);
  assert.ok(Date.now() - from < 6000);
  assert.match(r.out, /^started\n/);
  assert.match(r.err, /warned/);
});

// ---------- 지우는 명령
const WIPES = (text, set = [], ext = 'sh') => wipes({ text, ext }, set, '/home/me');

test('run: 시험용이 아닌 자리를 지우는 명령은 돌리지 않고, 시험용 자리면 돌림', () => {
  const keep = at('지우면 안 됨'), gone = at('gone'), dir = guide([`rm -rf ${slash(gone)}`, `cd ${slash(root)} && rm -rf '지우면 안 됨'`, 'rm -rf {{dir}}/old', 'rm -rf ~/keep'], { inputs: { dir: { label: '폴더', kind: 'path', value: '/srv/app' } } });
  for (const d of [keep, gone]) fs.mkdirSync(d);
  const ok = run(dir, 1);
  assert.equal(ok.status, 0, ok.out + ok.err);
  assert.ok(!fs.existsSync(gone));
  const home = at('wipe-home');
  fs.mkdirSync(path.join(home, 'keep'), { recursive: true });
  for (const n of [2, 3]) {
    const r = run(dir, n);
    assert.equal(r.status, 2, r.out + r.err);
    assert.match(r.last.reason, /시험용이 아닌 자리를 지울/);
    assert.match(r.last.next, /note/);
  }
  assert.ok(fs.existsSync(keep));
  // 이 시험의 홈은 임시 폴더 안. ~ 가 셸이 보는 홈과 같은 자리로 풀림
  assert.equal(run(dir, 4, [], { HOME: home }).status, 0);
  assert.ok(!fs.existsSync(path.join(home, 'keep')));
});

test('지우는 명령: 자리를 가리기 어렵거나 시험용이 아니면 막음', { skip: WIN && '리눅스와 맥의 경로 꼴. Windows 의 꼴은 아래 시험' }, () => {
  fs.symlinkSync('/usr', at('link'));
  for (const c of ['rm -rf /srv/app/old', 'rm a.txt', 'rm -rf old', 'rm -rf "$DIR"', 'rm -rf $(cat list)', 'rm -rf /tmp', 'rm -rf /tmp/*', 'rm -rf /tmp/a/../../srv', 'rm -rf ~/x', 'rm -rf "~/x"', 'rm -rf', 'sudo rm -rf /srv/x', '/bin/rm -rf /srv/x', '\\rm -rf /srv/x', 'rm -rf \\\n  /srv/x', 'rm -rf /tmp/a /srv/x', 'rm -rf 2>/dev/null /srv/x', 'rm -rf -- -x', 'rm -rf /tmp/{a,../srv}',
    'ls | xargs rm -rf /tmp/a', 'find /tmp/a -delete', 'find /srv -name "*.log" -exec rm {} \\;', 'ssh h "rm -rf /tmp/a"', 'bash -c "rm -rf /srv"', 'docker exec app rm -rf /tmp/a', 'rsync -a --delete a/ b/', 'git clean -fd', 'git -C /srv/a clean -fdx', 'if true; then rm -rf /srv/x; fi', 'echo "$(rm -rf /srv/x)"', 'rmdir /srv/x', `rm -rf ${at('link', 'share')}`, `rm -rf ${at('link')}/`]) assert.ok(WIPES(c), c);
  for (const c of ['rm -rf /tmp/a', 'rm -rf /tmp/a/*', 'rm -f "/tmp/a b" 2>/dev/null', 'rm -rf /tmp/a && ls', 'docker rm -f app', 'docker volume rm v', 'docker run --rm img ls', 'git rm -r old', 'npm rm x', 'ls /srv/rm /srv/del/x', '# rm -rf /srv', "cat > /tmp/a.txt <<'EOF'\nrm -rf /srv\nEOF", 'git commit -m "clean up"', 'echo model']) assert.equal(WIPES(c), '', c);
  // --set 으로 준 자리와 그 안만. 홈이나 맨 위 폴더는 준 것이어도 안 됨
  for (const [c, v] of [['rm -rf /srv/test/a', '/srv/test'], ['rm -rf /srv/test', '/srv/test'], ['rm -rf /srv/test/*', '/srv/test'], ['rm -rf ~/lab/a', '~/lab']]) assert.equal(WIPES(c, [`dir=${v}`]), '', c);
  for (const [c, v] of [['rm -rf /srv/test2', '/srv/test'], ['rm -rf /home/me', '/home/me'], ['rm -rf /home/me/a', '/home'], ['rm -rf /srv/a', '/srv'], ['rm -rf /tmp/*', '/tmp']]) assert.ok(WIPES(c, [`dir=${v}`]), c);
  assert.ok(WIPES('Remove-Item -Recurse -Force /srv/x', [], 'ps1'));
  assert.ok(WIPES('Get-ChildItem /tmp/a | Remove-Item -Recurse', [], 'ps1'));
  assert.ok(WIPES('[IO.Directory]::Delete("/srv/x", $true)', [], 'ps1'));
  assert.equal(WIPES('Remove-Item -Path "/tmp/a" -Recurse -Force -ErrorAction SilentlyContinue', [], 'ps1'), '');
});

test('지우는 명령: bash 의 ~ 는 홈의 경로에 역슬래시가 있어도 풀고, 홈 밖으로 새는 글은 막음', () => {
  // 리눅스와 맥에서는 역슬래시가 든 폴더 이름으로 Windows 의 홈을 흉내
  const home = WIN ? at('홈') : at('C:\\Users\\홈'), bash = (text, set = []) => wipes({ text, ext: 'sh' }, set, home);
  for (const c of ['rm -rf ~/keep', 'rm -rf ~/a/b ~/c', 'rm -rf ~/a/*']) assert.equal(bash(c), '', c);
  for (const c of ['rm -rf ~/../x', 'rm -rf ~/a/../../x', 'rm -rf ~/a\\ b', 'rm -rf ~\\a', 'rm -rf "~/a"', 'rm -rf ~', 'rm -rf ~other/a']) assert.ok(bash(c), c);
  // 홈이 임시 폴더 밖이면 홈 아래의 시험용 폴더를 줬어도 홈 자체와 그 밖은 막음
  for (const c of ['rm -rf ~/', 'rm -rf ~/*', 'rm -rf ~/keep', 'rm -rf ~/lab/../keep']) assert.ok(WIPES(c, ['dir=~/lab']), c);
});

test('지우는 명령: Windows 의 경로 꼴과 cmd', { skip: !WIN && 'Windows 의 경로 꼴' }, () => {
  const t = at('w'), u = t.replace(/\\/g, '/');
  for (const [c, ext] of [['rmdir /s /q D:\\work\\old', 'cmd'], ['rd/s/q "D:\\work"', 'cmd'], ['del /q *.log', 'cmd'], ['if exist x rd /s /q x', 'cmd'], ['rd /s /q "%TEMP%\\a"', 'cmd'], [`rd /s /q "${t}\\..\\.."`, 'cmd'], ['Remove-Item D:\\work -Recurse', 'ps1'], ['ri D:\\work', 'ps1'], ['rm -rf /c/work', 'sh'], ['rm -rf C:/work', 'sh']]) assert.ok(WIPES(c, [], ext), c);
  for (const [c, ext] of [[`rmdir /s /q "${t}"`, 'cmd'], [`del /q "${t}\\*.log" >nul 2>&1`, 'cmd'], [`Remove-Item -LiteralPath '${t}' -Recurse -Force`, 'ps1'], [`rm -rf '${u}'`, 'sh']]) assert.equal(WIPES(c, [], ext), '', c);
  assert.equal(WIPES('rd /s /q D:\\test\\a', ['dir=D:\\test'], 'cmd'), '');
  const gone = at('지울 폴더'), dir = guide([['bat', `rmdir /s /q "${gone}"`], ['bat', 'rmdir /s /q old'], ['powershell', `Remove-Item -LiteralPath '${gone}' -Recurse`]]);
  for (const n of [1, 3]) { fs.mkdirSync(gone); const r = run(dir, n); assert.equal(r.status, 0, r.out + r.err); assert.ok(!fs.existsSync(gone)); }
  assert.equal(run(dir, 2).status, 2);
});
