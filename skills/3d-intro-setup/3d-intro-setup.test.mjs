// SKILL.md 의 크레덴셜 블록을 뽑아 임시 홈과 가짜 키로 그대로 돌림. Windows 에서는 Git Bash 와 PowerShell 둘 다.
// 프리플라이트는 127.0.0.1 의 가짜 Azure 로만 감. 바깥 네트워크를 쓰지 않음
import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, parse } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { symlinkSkip } from '../../scripts/test-fixtures/can-symlink.mjs';
import { pwshVars } from '../../scripts/test-fixtures/pwsh-env.mjs';

const SKILL = dirname(fileURLToPath(import.meta.url)), isWin = process.platform === 'win32';
// Claude Code 가 Windows 에서 쓰는 Git for Windows 의 bash (System32\bash.exe 는 WSL)
const BASH = isWin ? [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean).map((d) => join(d, 'Git', 'bin', 'bash.exe')).find(existsSync) : 'bash';
const text = readFileSync(join(SKILL, 'SKILL.md'), 'utf8').replace(/\r/g, '');
const block = (lang, mark) => {
  const hit = [...text.matchAll(/```(\w*)\n([\s\S]*?)```/g)].filter((m) => m[1] === lang && m[2].includes(mark)).map((m) => m[2]);
  assert.equal(hit.length, 1, `'${mark}' 가 든 ${lang} 블록 ${hit.length}개`);
  return hit[0];
};
const SORA = 'fakesora0123456789abcdefSORA', IMAGE = 'fakeimage0123456789abcdefIMAGE', NEXT = 'fakenext0123456789abcdefNEXT';
const RULE = '.env.3d-intro.local*', LEFT = '.env.3d-intro.local.0123456789abcdef.tmp';

let tmp, server, base, n = 0;
before(async () => {
  assert.ok(BASH, 'Git Bash 가 있어야 함');
  tmp = mkdtempSync(join(tmpdir(), '3d-setup-'));
  server = http.createServer((q, r) => {
    const [status, body] = q.method === 'POST' ? [400, { error: { code: 'missing_required_parameter' } }]
      : q.url.includes('/deployments/') ? [200, { model: 'sora-2', status: 'succeeded' }] : [200, { data: [] }];
    r.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); rmSync(tmp, { recursive: true, force: true }); });

/** 빈 홈과 git 저장소인 프로젝트. git 이 읽는 전역 설정도 임시 홈의 것. */
async function place() {
  const home = join(tmp, `h${++n}`), proj = join(tmp, `p${n}`);
  for (const d of [home, proj]) mkdirSync(d);
  const env = { ...process.env, HOME: home, USERPROFILE: home, HOMEDRIVE: parse(home).root.replace(/\\$/, ''), HOMEPATH: home.slice(2), GIT_CONFIG_NOSYSTEM: '1', NO_PROXY: '127.0.0.1', ...pwshVars(home) };
  for (const k of Object.keys(env)) if (/^(AZURE_|WAN_|FFMPEG_PATH|HTTPS?_PROXY$|NODE_USE_ENV_PROXY)/i.test(k)) delete env[k];
  const p = { home, proj, env, key: join(home, '.config', 'banker', '3d-intro', 'env'), ignore: join(proj, '.gitignore') };
  await go(p, 'git', ['init', '-q']);
  return p;
}
function go(p, cmd, args) {
  return new Promise((done) => {
    const c = spawn(cmd, args, { cwd: p.proj, env: p.env, windowsHide: true }), out = [];
    for (const s of [c.stdout, c.stderr]) s.on('data', (d) => out.push(d));
    c.on('error', (e) => done({ rc: null, text: String(e) }));
    c.on('close', (rc) => done({ rc, text: Buffer.concat(out).toString('utf8') }));
  });
}
const SHELLS = {
  bash: { lang: 'bash', run: (p, code) => go(p, BASH, ['-c', code]) },
  ...(isWin ? { PowerShell: { lang: 'powershell', run: (p, code) => {
    const f = join(p.home, 'block.ps1');
    writeFileSync(f, `\ufeff${code}\nexit $LASTEXITCODE`);
    return go(p, 'powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', f]);
  } } } : {}),
};
const paths = (lang) => block(lang, 'azure-adapter.mjs').replace(/<[^>]*절대경로>/, () => SKILL);
/** 어댑터를 부르는 node -e 블록. PowerShell 에서도 같은 글을 씀. */
const nodeBlock = (sh, mark) => `${paths(sh.lang)}\n${block('bash', mark)}`;
const noKey = (r) => { for (const k of [SORA, IMAGE, NEXT]) assert.ok(!r.text.includes(k), '키가 출력에 나옴'); return r; };
/** 결과 줄 하나로 이번에 했는지, 전부터 있었는지를 냄. Windows PowerShell 의 출력도 UTF-8 (node 가 그대로 냄) */
const MADE = /^답에 그대로 옮길 줄: .*: 이번에 .*되돌리려면 /, HAD = /^답에 그대로 옮길 줄: .*: 이 명령 전에 이미 /;
const said = (r, want) => { const l = r.text.split(/\r?\n/).filter((x) => x.startsWith('답에 그대로 옮길 줄: ')); assert.equal(l.length, 1, r.text); assert.match(l[0], want); };
const ignored = async (p, f) => (await go(p, 'git', ['check-ignore', '-q', f])).rc === 0;

for (const [name, sh] of Object.entries(SHELLS)) describe(name, () => {
  const keyFile = sh.lang === 'bash' ? 'mkdir -p ~/.config/banker/3d-intro && chmod' : 'icacls', ignore = sh.lang === 'bash' ? 'grep -qxF' : "f = '.gitignore'";

  test('어댑터 자리는 file URL (Windows 의 드라이브 경로는 import 가 받지 않음)', async () => {
    const r = await sh.run(await place(), `${paths(sh.lang)}\necho "$ADAPTER" "$POOL"`);
    assert.match(r.text, /^file:\/\/\/\S+azure-adapter\.mjs\s+file:\/\/\/\S+video-pool\.mjs\s*$/, r.text);
  });

  test('키 파일, 저장, 확인, 샘플 합치기, 프리플라이트가 이어서 되고 키를 보이지 않음', async () => {
    const p = await place(), check = nodeBlock(sh, '기존 크레덴셜 발견');
    let r = await sh.run(p, check);
    assert.match(r.text, /크레덴셜 없음/); assert.equal(r.rc, 1);
    r = await sh.run(p, block(sh.lang, keyFile)); assert.equal(r.rc, 0, r.text); said(r, MADE);
    assert.equal(statSync(p.key).size, 0);
    if (!isWin) assert.equal(statSync(p.key).mode & 0o777, 0o600);
    appendFileSync(p.key, `# 메모\nAZURE_SORA_API_KEY=${SORA}\nAZURE_IMAGE_API_KEY=${IMAGE}\n`);
    r = noKey(await sh.run(p, block(sh.lang, keyFile))); said(r, HAD); assert.match(readFileSync(p.key, 'utf8'), new RegExp(SORA), '있던 키를 그대로 둠');
    const save = nodeBlock(sh, "AZURE_SORA_ENDPOINT: '<입력값>'").replace(/ENDPOINT: '<[^>]*>'/g, `ENDPOINT: '${base}'`).replace(/(SORA_DEPLOYMENT: )'<[^>]*>'/, "$1'sora-2'").replace(/(GPT_IMAGE_DEPLOYMENT: )'<[^>]*>'/, "$1'gpt-image-2'").replace(/API_VERSION: '<[^>]*>'/g, "API_VERSION: 'preview'");
    r = noKey(await sh.run(p, save)); assert.match(r.text, /저장:/, r.text);
    assert.match(readFileSync(p.key, 'utf8'), new RegExp(`^# 메모\\nAZURE_SORA_API_KEY=${SORA}\\n`));
    assert.ok(!existsSync(join(p.proj, '.env.3d-intro.local')));
    r = noKey(await sh.run(p, check)); assert.equal(r.rc, 0, r.text); assert.match(r.text, /기존 크레덴셜 발견/);

    const sample = join(dirname(p.key), 'sample.md');
    writeFileSync(sample, `curl -X POST "${base}/openai/v1/videos?api-version=preview" -H "Authorization: Bearer ${NEXT}" -d '{"model": "sora-2"}'\n`);
    r = noKey(await sh.run(p, nodeBlock(sh, 'parseConsoleSample'))); assert.equal(r.rc, 0, r.text);
    assert.match(readFileSync(p.key, 'utf8'), new RegExp(`^AZURE_SORA_API_KEY=${NEXT}$`, 'm'));
    assert.ok(!existsSync(sample), '키가 든 샘플은 읽자마자 지움'); assert.match(r.text, /샘플 파일을 지웠다/);
    const kept = readFileSync(p.key, 'utf8'); // 읽을 값이 없는 샘플도 지우고, 다시 붙여야 한다고 알림. 키 파일의 키는 그대로
    writeFileSync(sample, 'client = OpenAI(api_key=subscription_key)\n');
    r = noKey(await sh.run(p, nodeBlock(sh, 'parseConsoleSample'))); assert.match(r.text, /샘플을 다시 붙여야 한다/); assert.match(r.text, /"endpoint":null/);
    assert.ok(!existsSync(sample)); assert.equal(readFileSync(p.key, 'utf8'), kept);
    r = noKey(await sh.run(p, nodeBlock(sh, 'PREFLIGHT PASS'))); assert.match(r.text, /PREFLIGHT PASS/, r.text); assert.equal(r.rc, 0);
  });

  for (const [what, was, want] of [['없음', null, `${RULE}\n`], ['끝에 줄 끝이 없음', '.env', `.env\n${RULE}\n`], ['이미 있음', `a\n${RULE}\n`, `a\n${RULE}\n`], ['한글과 줄 끝', '# 한글\nb\n', `# 한글\nb\n${RULE}\n`]]) {
    test(`.gitignore 가 ${what}: 두 번 돌려도 한 줄, 키 파일과 남은 사본을 무시함`, async () => {
      const p = await place();
      if (was !== null) writeFileSync(p.ignore, was);
      for (let i = 0; i < 2; i++) { const r = await sh.run(p, block(sh.lang, ignore)); assert.equal(r.rc, 0, r.text); said(r, i || what === '이미 있음' ? HAD : MADE); }
      assert.equal(readFileSync(p.ignore, 'utf8').replace(/\r\n/g, '\n'), want);
      for (const f of ['.env.3d-intro.local', LEFT]) assert.ok(await ignored(p, f), f);
    });
  }

  test('.gitignore 가 링크면 쓰지 않고 알림', { skip: symlinkSkip }, async () => {
    const p = await place(), to = join(p.proj, '.git', 'config'), was = readFileSync(to, 'utf8');
    symlinkSync(to, p.ignore, 'file');
    const r = await sh.run(p, block(sh.lang, ignore));
    assert.match(r.text, /링크/); assert.equal(readFileSync(to, 'utf8'), was);
  });
});

test('프로젝트 키 파일 블록: 홈 키 파일이 없을 때만 만들고, 링크면 알림', { skip: symlinkSkip }, async () => {
  const p = await place(), file = join(p.proj, '.env.3d-intro.local'), make = block('bash', '[ -L .env.3d-intro.local ]');
  const first = await SHELLS.bash.run(p, make);
  assert.equal(first.rc, 0); said(first, MADE);
  writeFileSync(file, `AZURE_SORA_API_KEY=${SORA}\n`, { mode: 0o600 });
  said(noKey(await SHELLS.bash.run(p, make)), HAD);
  assert.equal(readFileSync(file, 'utf8'), `AZURE_SORA_API_KEY=${SORA}\n`);
  writeFileSync(file, '');
  assert.equal(statSync(file).size, 0);
  if (!isWin) assert.equal(statSync(file).mode & 0o777, 0o600);
  rmSync(file);
  mkdirSync(dirname(p.key), { recursive: true });
  writeFileSync(p.key, '');
  said(await SHELLS.bash.run(p, make), /홈 키 파일이 이미 있어 만들지 않음$/);
  assert.ok(!existsSync(file), '홈 키 파일이 있으면 만들지 않음');
  symlinkSync(p.key, file, 'file');
  assert.match((await SHELLS.bash.run(p, make)).text, /링크라 쓰지 않음/);
});

// Windows 박스 밖에서도 PowerShell 블록의 node 코드를 봄. icacls 와 역슬래시 경로만 이 OS 의 것으로 바꿈
const PWSH = !isWin && (process.env.PATH ?? '').split(':').map((d) => join(d, 'pwsh')).find(existsSync);
test('pwsh 7: 홈 키 파일과 .gitignore 블록이 이번에 했는지, 전부터 있었는지, 하지 못했는지를 나눠 냄', { skip: isWin ? '위의 PowerShell 묶음이 봄' : !PWSH && 'pwsh 가 없음' }, async () => {
  const p = await place(), ps = (code) => go(p, PWSH, ['-NoProfile', '-NonInteractive', '-Command', code]);
  const key = block('powershell', 'icacls').replaceAll('\\', '/').replace(/^icacls .*$/m, ''), ignore = block('powershell', "f = '.gitignore'");
  for (const [code, file, own] of [[key, p.key, `AZURE_SORA_API_KEY=${SORA}\n`], [ignore, p.ignore, null]]) {
    said(await ps(code), MADE);
    if (own) writeFileSync(file, own);
    const kept = readFileSync(file, 'utf8');
    said(noKey(await ps(code)), HAD);
    assert.equal(readFileSync(file, 'utf8'), kept);
    rmSync(file); mkdirSync(file);
    said(await ps(code), /하지 못함\. 오류: |쓰지 못함\. 오류: /);
  }
});
