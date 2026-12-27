// codex-timeout 이 등록한 표에만 값을 넣고, 다른 글을 지키고, Codex 가 못 읽으면 되돌리는지 본다.
// 돌리기: node --test skills/setup-mcp/scripts/codex-timeout.test.mjs
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { removeTree } from '../../ralph-qa/references/remove-tree.mjs';
import { patch } from './codex-timeout.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, 'codex-timeout.mjs');
const WIN = process.platform === 'win32';
const FIVE = ['context7', 'sequential-thinking', 'filesystem', 'git', 'fetch'];
const added = FIVE.map((n) => `[mcp_servers.${n}]\ncommand = "npx"\nargs = ["-y", "x"]\n`).join('\n');
const patched = FIVE.map((n) => `[mcp_servers.${n}]\nstartup_timeout_sec = 300\ncommand = "npx"\nargs = ["-y", "x"]\n`).join('\n');

// 임시 CODEX_HOME 과 가짜 codex(종료 코드 exit, null 이면 없음)로 돌린다. 부른 인자와 CODEX_HOME 은 seen 에 남는다.
function home(config, exit, use) {
  const dir = mkdtempSync(join(tmpdir(), 'banker-codex-timeout-'));
  const codexHome = join(dir, '설정 home'), bin = join(dir, 'bin'), file = join(codexHome, 'config.toml'), seen = join(dir, 'seen');
  try {
    mkdirSync(codexHome);
    mkdirSync(bin);
    if (config !== null) writeFileSync(file, config);
    if (exit !== null && WIN) writeFileSync(join(bin, 'codex.cmd'), `@echo %*> "%SEEN%"\r\n@exit /b ${exit}\r\n`);
    if (exit !== null && !WIN) writeFileSync(join(bin, 'codex'), `#!/bin/sh\necho "$* $CODEX_HOME" > "$SEEN"\nexit ${exit}\n`, { mode: 0o755 });
    const PATH = WIN ? [bin, join(process.env.SystemRoot, 'System32')].join(delimiter) : bin;
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PATH')), PATH, CODEX_HOME: codexHome, SEEN: seen };
    const run = (...args) => {
      const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: 'utf8', env });
      assert.equal(r.stderr, '');
      return { status: r.status, out: r.stdout.trim() };
    };
    use({ dir, codexHome, file, seen, run, text: () => readFileSync(file, 'utf8') });
  } finally {
    removeTree(dir);
  }
}

test('기본 5종의 표에 300 을 넣고 codex 로 확인하고, 되풀이해도 같음', () => {
  home(added, 0, ({ codexHome, seen, run, text }) => {
    const want = `보고에 옮길 줄: Codex startup_timeout_sec: ${FIVE.map((n) => `${n} 300`).join(', ')} (codex mcp list 종료 0)`;
    assert.deepEqual(run(), { status: 0, out: want });
    assert.equal(text(), patched);
    assert.match(readFileSync(seen, 'utf8'), WIN ? /^mcp list/ : new RegExp(`^mcp list ${codexHome}\n$`));
    assert.deepEqual(run(), { status: 0, out: want });
    assert.equal(text(), patched);
    assert.deepEqual(readdirSync(codexHome), ['config.toml'], '임시 파일을 남기지 않음');
  });
});

test('codex 가 설정을 못 읽으면 원래 글로 되돌리고 종료 1', () => {
  home(added, 1, ({ codexHome, run, text }) => {
    const r = run();
    assert.equal(r.status, 1);
    assert.match(r.out, /codex mcp list 가 실패함\. 원래 글로 되돌림/);
    assert.equal(text(), added);
    assert.deepEqual(readdirSync(codexHome), ['config.toml']);
  });
});

test('codex 를 부를 수 없으면 값은 두고 확인하지 못했다고 찍음', () => {
  home(added, null, ({ run, text }) => {
    const r = run();
    assert.equal(r.status, 0);
    assert.match(r.out, /git 300, fetch 300 \(설정을 확인하지 못함: codex 명령이 없음\)$/);
    assert.equal(text(), patched);
  });
});

test('이름을 주면 그 표만 고치고, 등록 안 된 이름은 그렇다고 찍음', () => {
  home('[mcp_servers.tavily]\ncommand = "npx"\n\n[mcp_servers.git]\ncommand = "uvx"\n', 0, ({ run, text }) => {
    assert.match(run('tavily').out, /: tavily 300 \(/);
    assert.equal(text(), '[mcp_servers.tavily]\nstartup_timeout_sec = 300\ncommand = "npx"\n\n[mcp_servers.git]\ncommand = "uvx"\n');
    const r = run('git', 'fetch');
    assert.equal(r.status, 0);
    assert.match(r.out, /: git 300, fetch 등록 안 됨 \(/);
  });
});

test('파일이 없거나, 등록된 것이 없거나, 이름이 아니면 종료 1 이고 쓰지 않음', () => {
  home(null, 0, ({ codexHome, run }) => {
    assert.match(run().out, /codex mcp add 로 먼저 등록함/);
    assert.equal(run().status, 1);
    assert.deepEqual(readdirSync(codexHome), []);
  });
  home('model = "x"\n', 0, ({ run, text }) => {
    assert.match(run().out, /등록된 것이 없음/);
    assert.equal(run('--help').status, 1);
    assert.equal(text(), 'model = "x"\n');
  });
});

test('이미 있는 값(옛 이름 ms 도)은 그대로 둠', () => {
  const text = '[mcp_servers.git]\ncommand = "uvx"\n"startup_timeout_sec" = 20 # 내가 정함\n\n[mcp_servers.fetch]\nstartup_timeout_ms = 5000\n';
  assert.deepEqual(patch(text, ['git', 'fetch']), { text, values: ['20', '5000ms'] });
});

test('줄 끝(섞인 것도), BOM, 주석, 끝 줄바꿈 없음을 지킴', () => {
  const crlf = '\uFEFF# 머리\r\n[mcp_servers.git] # 주석\r\ncommand = "uvx"\r\n';
  assert.equal(patch(crlf, ['git']).text, '\uFEFF# 머리\r\n[mcp_servers.git] # 주석\r\nstartup_timeout_sec = 300\r\ncommand = "uvx"\r\n');
  const mixed = 'a = 1\r\nb = 2\n[mcp_servers.git]\ncommand = "uvx"\r\n';
  assert.equal(patch(mixed, ['git']).text, 'a = 1\r\nb = 2\n[mcp_servers.git]\nstartup_timeout_sec = 300\ncommand = "uvx"\r\n');
  assert.equal(patch('\uFEFF[mcp_servers.git]', ['git']).text, '\uFEFF[mcp_servers.git]\nstartup_timeout_sec = 300\n');
});

test('따옴표 이름은 알아보고, 아래 표, 다른 이름, 여러 줄 값 안의 비슷한 글에는 넣지 않음', () => {
  const text = [
    'note = """', '[mcp_servers.git]', 'startup_timeout_sec = 1', '"""', 'list = [', '  "[mcp_servers.git]",', ']',
    '[mcp_servers.git-extra]', 'command = "x"', '[ mcp_servers . "git" ]', 'command = "uvx"', "args = ['''", '[mcp_servers.git.env]', "''']",
    '[mcp_servers.git.env]', 'startup_timeout_sec = "값이 아님"', '',
  ];
  const want = [...text.slice(0, 10), 'startup_timeout_sec = 300', ...text.slice(10)];
  assert.deepEqual(patch(text.join('\n'), ['git']), { text: want.join('\n'), values: ['300'] });
});

test('자리를 정할 수 없는 꼴이면 아무 서버도 고치지 않고 종료 1', () => {
  const shapes = {
    'mcp_servers.git.command = "uvx"': /인라인 표나 점 키로 적힘\(1번째 줄\)/,
    '[mcp_servers]\ngit = { command = "uvx" }': /인라인 표나 점 키/,
    '[mcp_servers]\ngit.command = "uvx"': /인라인 표나 점 키/,
    '[[mcp_servers.git]]\ncommand = "uvx"': /둘이거나 배열/,
    '[mcp_servers.git]\ncommand = "a"\n[mcp_servers.git]\ncommand = "b"': /둘이거나 배열/,
    '[mcp_servers.git.env]\nA = "b"': /아래 표만 있음/,
    '[mcp_servers.git]\nargs = ["a",': /닫히지 않은 값/,
    '[mcp_servers.git]\n이 줄은 TOML 이 아님': /읽지 못한 줄이 있음\(2번째 줄\)/,
  };
  for (const [shape, why] of Object.entries(shapes)) {
    const text = `${shape}\n${shape.includes('args') ? '' : '[mcp_servers.fetch]\ncommand = "uvx"\n'}`;
    home(text, 0, ({ run, text: now }) => {
      const r = run();
      assert.equal(r.status, 1, shape);
      assert.match(r.out, why);
      assert.equal(now(), text);
    });
  }
});

test('UTF-8 이 아닌 파일은 고치지 않음', () => {
  const bytes = Buffer.concat([Buffer.from('# '), Buffer.from([0xc7, 0xd1]), Buffer.from('\n[mcp_servers.git]\ncommand = "uvx"\n')]);
  home(bytes, 0, ({ file, run }) => {
    assert.match(run().out, /UTF-8 이 아님/);
    assert.deepEqual(readFileSync(file), bytes);
  });
});

test('링크는 두고 원본을 고치며, 권한을 지킴', { skip: WIN && 'Windows 의 파일 링크는 권한이 따로 필요하고 모드가 없음' }, () => {
  home(null, 0, ({ dir, file, run }) => {
    const source = join(dir, 'dotfiles.toml');
    writeFileSync(source, added);
    chmodSync(source, 0o640);
    symlinkSync(source, file);
    assert.equal(run().status, 0);
    assert.ok(lstatSync(file).isSymbolicLink());
    assert.equal(readFileSync(source, 'utf8'), patched);
    assert.equal(statSync(source).mode & 0o777, 0o640);
  });
});

test('SKILL.md 의 Codex 등록 블록을 복사하면 이 스크립트도 함께 돎', () => {
  const skill = readFileSync(join(HERE, '..', 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
  const blocks = skill.split('## 4. Codex 배선')[1].split('\n## ')[0].match(/```bash\n[^]*?```/g);
  assert.match(blocks[0], /\ncodex mcp add fetch [^\n]*\nnode "<S>\/scripts\/codex-timeout\.mjs"/);
  assert.match(blocks[1], /\ncodex mcp add tavily [^\n]*\nnode "<S>\/scripts\/codex-timeout\.mjs" tavily/);
  assert.deepEqual([...blocks[0].matchAll(/^codex mcp add (\S+)/gm)].map((m) => m[1]), FIVE);
});
