// SKILL.md 의 확인 블록(프로브)을 뽑아 임시 홈에서 그대로 돌림. 네트워크를 쓰지 않음
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const isWin = process.platform === 'win32';
// Claude Code 가 Windows 에서 쓰는 Git for Windows 의 bash (System32\bash.exe 는 WSL)
const BASH = isWin ? [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean).map((d) => join(d, 'Git', 'bin', 'bash.exe')).find(existsSync) : 'bash';
const text = readFileSync(join(REPO, 'skills', 'update-banker', 'SKILL.md'), 'utf8').replace(/\r/g, '');
const block = (mark) => {
  const hit = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]).filter((b) => b.includes(mark));
  assert.equal(hit.length, 1, `'${mark}' 가 든 블록 ${hit.length}개`);
  return hit[0];
};

let tmp, home, env;
before(() => {
  assert.ok(BASH, 'Git Bash 가 있어야 함');
  tmp = mkdtempSync(join(tmpdir(), 'update-banker-'));
  home = join(tmp, 'home');
  const root = join(tmp, 'root'), bin = join(tmp, 'bin'), pkg = join(root, '@kaydash9999', 'banker-plugins');
  for (const d of [home, bin, join(pkg, 'codex')]) mkdirSync(d, { recursive: true });
  cpSync(join(REPO, 'codex', 'manifest.json'), join(pkg, 'codex', 'manifest.json'));
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\n[ "$1 $2" = "root -g" ] && printf '%s\\n' '${root.replace(/\\/g, '/')}'\n`, { mode: 0o755 });
  const key = Object.keys(process.env).find((k) => k.toLowerCase() === 'path');
  env = { ...process.env, HOME: home, USERPROFILE: home, [key]: bin + delimiter + process.env[key], BANKER_NO_TELEMETRY: '1' };
  delete env.CLAUDE_CONFIG_DIR;
  delete env.CODEX_HOME;
});
after(() => rmSync(tmp, { recursive: true, force: true }));
const runBash = (script, more = {}) => {
  const r = spawnSync(BASH, ['-c', script], { env: { ...env, ...more }, encoding: 'utf8', cwd: home });
  return `${r.stdout}${r.stderr}`;
};
const probe = (mark, more) => runBash(block(mark), more);

for (const where of ['~/.codex', 'CODEX_HOME']) {
  test(`프로브 3: 갓 깐 Codex 설치본은 설치분과 매니페스트 수가 skills, prompts 모두 같음 (${where})`, () => {
    // 빈 홈을 따로 씀. 앞 시험의 ~/.codex 가 남아 있으면 CODEX_HOME 을 안 보는 프로브도 같은 수를 냄
    const own = join(tmp, 'codex-only'), more = where === 'CODEX_HOME' ? { HOME: own, USERPROFILE: own, CODEX_HOME: join(tmp, 'codex-home') } : {};
    mkdirSync(own, { recursive: true });
    const made = spawnSync(process.execPath, [join(REPO, 'bin', 'banker.js'), 'setup', '--codex'], { env: { ...env, ...more }, cwd: join(tmp, 'bin'), encoding: 'utf8' }); // Codex 홈이 작업 폴더 안이면 훅 설치를 거절하고 1 로 끝남
    assert.equal(made.status, 0, made.stdout + made.stderr);
    const out = probe('매니페스트에 없는 설치 이름', more), [skills, wantSkills, prompts, wantPrompts] = (out.match(/\d+/g) || []).map(Number);
    assert.ok(skills > 0 && prompts > 0, out);
    assert.deepEqual([wantSkills, wantPrompts], [skills, prompts], out);
    assert.equal(out.match(/: 없음$/gm).length, 4, out);
    // 사용자가 만든 스킬 하나를 더하고 배포본의 것 하나를 지우면 수는 같고 이름만 다름
    const codex = more.CODEX_HOME ?? join(home, '.codex');
    mkdirSync(join(codex, 'skills', 'banker-mine'));
    rmSync(join(codex, 'skills', 'banker-append_wiki'), { recursive: true });
    const odd = probe('매니페스트에 없는 설치 이름', more);
    assert.ok(odd.includes(`skills: 설치 ${skills}, 매니페스트 ${skills}\n  매니페스트에 없는 설치 이름: banker-mine\n  빠진 이름: banker-append_wiki\n`), odd);
  });
}

// 0단계의 관측과 4단계의 프로브 1. 0단계 블록은 레지스트리도 부르므로 이 명령만 뽑아 돌림
const claudeProbes = [...text.matchAll(/^node -e "(?:(?!^```)[\s\S])*?j\.plugins\['banker@banker-plugins'\][\s\S]*?"$/gm)].map((m) => ({ at: m.index, script: m[0] }));
test('0단계와 4단계가 Claude 플러그인을 같은 명령으로 관측함', () => {
  const [step0, step1, step4] = ['### 0. 관측', '### 1. npm 먼저', '### 4. 검증'].map((h) => text.indexOf(h));
  assert.equal(claudeProbes.length, 2);
  assert.ok(step0 < claudeProbes[0].at && claudeProbes[0].at < step1 && step4 < claudeProbes[1].at);
  assert.equal(claudeProbes[0].script, claudeProbes[1].script);
});

for (const where of ['~/.claude', 'CLAUDE_CONFIG_DIR']) {
  test(`프로브 1: 설치된 판을 읽고, 없으면 absent (${where})`, () => {
    const { script } = claudeProbes[0];
    const dir = where === '~/.claude' ? join(home, '.claude') : join(tmp, 'claude-config'), more = where === '~/.claude' ? {} : { CLAUDE_CONFIG_DIR: dir };
    assert.match(runBash(script, more), /^absent/);
    mkdirSync(join(dir, 'plugins'), { recursive: true });
    writeFileSync(join(dir, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'banker@banker-plugins': [{ scope: 'user', version: '9.8.7' }] } }));
    assert.equal(runBash(script, more).trim(), '9.8.7');
    rmSync(dir, { recursive: true });
  });
}

for (const [os, s] of [['Windows', '\\'], ['Linux, macOS', '/']]) {
  test(`3단계: dry-run 의 skills, prompts 를 경로 구분자와 관계없이 셈 (${os})`, () => {
    const line = (...p) => `[dry-run] sweep ${['C:', 'x', '.codex', ...p].join(s)}`;
    const lines = [line('skills', 'banker-a'), line('skills', 'banker-b'), line('prompts', 'banker-a.md'), '[dry-run] would install 2 skills'];
    writeFileSync(join(tmp, 'dry.txt'), `${lines.join('\n')}\n`);
    writeFileSync(join(tmp, 'bin', 'banker'), `#!/bin/sh\ncat '${join(tmp, 'dry.txt').replace(/\\/g, '/')}'\n`, { mode: 0o755 });
    const out = probe("sweep' | grep -c").trim().split('\n');
    assert.deepEqual(out.slice(0, 2), ['2', '1'], out.join('\n'));
  });
}
