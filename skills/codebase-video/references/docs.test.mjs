// 문서 시험. 문서의 명령, 인자, 링크, 약속한 절이 도구와 맞는지 봄. 실행: node --test references/docs.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { COMMANDS } from './cbv.mjs';
import { ENV_NAME } from './common.mjs';
import { verdict } from './find-blender.mjs';
import { HERE } from './test-kit.test.mjs';

const NAMES = fs.readdirSync(HERE).filter((n) => n.endsWith('.md'));
const DOCS = { 'SKILL.md': fs.readFileSync(path.join(HERE, '..', 'SKILL.md'), 'utf8') };
for (const n of NAMES) DOCS[n] = fs.readFileSync(path.join(HERE, n), 'utf8');
const SKILL = DOCS['SKILL.md'];
const section = (text, title) => {
  const at = text.search(new RegExp('^#+ ' + title, 'm'));
  assert.ok(at >= 0, '절이 없음: ' + title);
  const rest = text.slice(at + 3);
  const end = rest.search(/^## /m);
  return end < 0 ? rest : rest.slice(0, end);
};
const flagsOf = (name) => Object.keys(COMMANDS[name][1]);

test('명령 표: 도구의 명령과 인자가 모두 있고, 없는 것은 적지 않음', () => {
  const rows = section(SKILL, '명령').split('\n').filter((l) => /^\| `[a-z]/.test(l));
  assert.deepEqual(rows.map((l) => l.match(/`(\w+)/)[1]).sort(), Object.keys(COMMANDS).sort());
  for (const row of rows) {
    const [, usage] = row.match(/`([^`]+)`/);
    const name = usage.split(' ')[0];
    const want = flagsOf(name).filter((f) => f !== '--threads');
    assert.deepEqual((usage.match(/--[a-z]+/g) || []).sort(), want.sort(), name);
  }
  assert.match(section(SKILL, '명령'), /--threads/);
});

test('본문의 명령: 있는 명령과 인자만 쓰고, 한 줄이고, 셸마다 다른 문법이 없음', () => {
  let count = 0;
  for (const [doc, text] of Object.entries(DOCS)) {
    for (const [, block] of text.matchAll(/^```bash\n([\s\S]*?)^```$/gm)) {
      const lines = block.trim().split('\n');
      assert.equal(lines.length, 1, doc + ': 명령 묶음은 한 줄');
      const [, name, rest] = lines[0].match(/^node "<R>\/cbv\.mjs" (\w+)(.*)$/) || [];
      assert.ok(COMMANDS[name], doc + ': ' + lines[0]);
      for (const f of rest.match(/--[a-z]+/g) || []) assert.ok(flagsOf(name).includes(f), doc + ': ' + f);
      assert.doesNotMatch(rest, /[$;|&\\`]/, doc);
      count += 1;
    }
  }
  assert.ok(count >= 7);
});

test('글 속의 인자 이름도 도구에 있는 것만', () => {
  const known = new Set([...Object.values(COMMANDS).flatMap(([, spec]) => Object.keys(spec)), '--help', '--set']);
  for (const [doc, text] of Object.entries(DOCS)) {
    for (const f of text.match(/(?<![\w-])--[a-z]+/g) || []) assert.ok(known.has(f), doc + ': ' + f);
  }
});

test('링크와 가리키는 절이 있음', () => {
  for (const [doc, text] of Object.entries(DOCS)) {
    for (const [, link, tail] of text.matchAll(/\]\(([^)]+\.md)\)([^|\n]*)/g)) {
      const name = path.basename(link);
      assert.ok(DOCS[name], doc + ': ' + link);
      assert.equal(link, doc === 'SKILL.md' ? 'references/' + name : name);
      const quoted = tail.match(/^ "([^"]+)"/);
      if (quoted) section(DOCS[name], quoted[1]);
    }
  }
  for (const n of NAMES) assert.ok(section(SKILL, '문서 지도').includes(`references/${n}`), n);
});

test('실행 환경 매핑 다섯 항목, 하지 않는 일 네 낱말, 설치 안내, 환경 변수', () => {
  const map = section(SKILL, '실행 환경 매핑');
  for (const item of ['`<R>`', '질문 도구', '긴 명령', '그림 보기', '블렌더 실행']) assert.ok(map.includes(`| ${item} |`), item);
  for (const text of [section(SKILL, '하지 않는 일'), section(DOCS['limits.md'], '하지 않는 일')]) {
    for (const word of ['실사', '닮은 얼굴', '표정 연기', '정교한 손동작']) assert.ok(text.includes(word), word);
  }
  for (const title of ['Windows', 'macOS', 'Linux', '파일을 옮겨 설치']) section(DOCS['install.md'], title);
  for (const name of Object.values(ENV_NAME).flat()) assert.ok(DOCS['install.md'].includes(name));
  assert.match(DOCS['limits.md'], /화면의 일부만 다시 그려 덮을 수 없음/);
});

// install.md 에는 돌려 본 줄만 둠. brew 는 Apple Silicon Mac 의 ffmpeg 만 돌려 봄. winget 줄은 돌려 보면 되살림
test('지원 범위: 돌려 보지 않았다는 말과 돌려 보지 않은 설치 줄이 없고, 판과 기기를 한 가지로 말함', () => {
  for (const [doc, text] of Object.entries(DOCS)) assert.doesNotMatch(text, /4\.2 이상|시험하지 않은|확인하지 않|미확인|로만 시험|not run for real/, doc);
  const install = DOCS['install.md'];
  assert.doesNotMatch(install, /winget/);
  const mac = section(install, 'macOS');
  assert.equal(install.split('brew').length, mac.split('Apple Silicon Mac 의 ffmpeg 는 `brew install ffmpeg`').length);
  assert.match(mac, /blender-4\.5\.\d+-macos-x64\.dmg/);
  assert.match(mac, /blender-5\.3\.\d+-macos-arm64\.dmg/);
  const linux = section(install, 'Linux');
  for (const word of ['Rocky Linux 8', 'Debian 13', 'dnf install', 'apt-get install', 'libgl1', 'mesa-libGL', 'tar -xf']) assert.ok(linux.includes(word), word);
  for (const text of [install, SKILL]) assert.match(text, /4\.5 이상 6\.0 미만/);
  assert.match(section(SKILL, '전제'), /Windows x64, Intel Mac, Apple Silicon Mac, Linux x64/);
  assert.match(section(SKILL, '실행 환경 매핑'), /`<V>`.*작업 폴더 안/);
  assert.match(section(SKILL, '1단계'), /끝 코드 2 .*파일이나 권한/);
});

// Codex 는 스킬이 많으면 설명 없이 이름과 경로만 모델에 줌. 이름만 보고 연 모델이 첫 문단에서 갈 곳을 알아야 함
test('저장소를 소개하는 영상이면 멈추고 video-gen 으로 가라는 말이 제목 바로 아래에 있음', () => {
  const first = SKILL.split(/^# codebase-video$/m)[1].trim().split('\n')[0];
  assert.match(first, /코드베이스, 저장소, 소스 코드.*이 스킬이 아님.*멈추고 `video-gen`/);
  assert.match(section(SKILL, '쓰지 않음'), /저장소.*\| `video-gen` \|/);
});

test('돌려 본 PC: 지원하는 OS 와 칩이 모두 있고, 블렌더의 판은 돌려 본 계열이고 빠진 계열이 없음', () => {
  const rows = section(DOCS['limits.md'], '돌려 본 PC').split('\n').filter((l) => /^\| \w+ (x64|arm64)/.test(l)).map((l) => l.split('|').map((c) => c.trim()));
  assert.deepEqual(rows.map((r) => r[1].split('(')[0]), ['Linux x64', 'Windows x64', 'macOS x64', 'macOS arm64']);
  const series = rows.flatMap((r) => r[2].split(', '));
  for (const v of series) assert.equal(verdict(v), 'tested', v);
  assert.deepEqual([...new Set(series.map((v) => v.split('.').slice(0, 2).join('.')))].sort(), ['4.5', '5.2', '5.3']);
});

// 2026-12-25 사용자 결정: 블렌더의 파이썬 기능을 부르는 파일만 GPL-3.0-or-later, 나머지는 저장소와 같은 MIT
test('라이선스: 블렌더 안에서 도는 파이썬 파일 모두의 첫 줄이 GPL 이고, 전문과 안내가 있음', () => {
  const files = ['blender', 'kit', 'starter/shots'].flatMap((d) => fs.readdirSync(path.join(HERE, d)).filter((n) => n.endsWith('.py')).map((n) => path.join(HERE, d, n)));
  assert.equal(files.length, 7);
  for (const f of files) assert.equal(fs.readFileSync(f, 'utf8').split('\n')[0].trim(), '# SPDX-License-Identifier: GPL-3.0-or-later', f);
  assert.match(fs.readFileSync(path.join(HERE, '..', 'COPYING-GPL-3.0.md'), 'utf8'), /^ +GNU GENERAL PUBLIC LICENSE\r?\n +Version 3, 29 June 2007/);
  assert.match(section(SKILL, '라이선스'), /GPL-3\.0-or-later[\s\S]*COPYING-GPL-3\.0\.md[\s\S]*MIT/);
});

test('사용자 확인 전에는 본 렌더를 부르지 않는다는 규칙이 4단계에 있고, render 명령은 그 뒤에 처음 나옴', () => {
  assert.match(section(SKILL, '4단계'), /답을 받기 전에는 `render` 를 부르지 않음/);
  assert.ok(SKILL.indexOf('cbv.mjs" render') > SKILL.indexOf('### 4단계'));
});

// Windows 의 Node 24.13.0 까지는 한글 경로에서 앞의 것은 프로세스를 죽이거나 아무것도 지우지 않고, 뒤의 것은 엉뚱한 자리를 읽음
test('파고듦: 받치는 면의 짝을 적으라는 말이 3단계에 있고, 첫 답과 보고는 도구가 낸 글을 그대로 붙임', () => {
  const steps = section(SKILL, '절차');
  assert.match(steps, /받치는 면[^\n]*`SOLID` 에 적음[^]*"파고듦을 본 짝" 줄을 읽음[^]*### 4단계[^]*^- `time` 이 낸 `\[보고에 그대로 붙임\]` 과 `\[붙일 글 끝\]` 사이[^\n]*글자 그대로[^\n]*링크로 대신하지 않음$[^]*### 6단계[^]*^- 마지막 `bake` 가 낸 `\[보고에 그대로 붙임\]` 과 `\[붙일 글 끝\]` 사이를 글자 그대로 붙임[^]*"겹침 0건" 이라고만 쓰거나/m);
});

test('실행 코드에 fs.rmSync 와 fs.cpSync 가 없음', () => {
  const code = fs.readdirSync(HERE).filter((n) => n.endsWith('.mjs') && !n.endsWith('.test.mjs'));
  assert.ok(code.length >= 5, code.join());
  for (const n of code) assert.doesNotMatch(fs.readFileSync(path.join(HERE, n), 'utf8'), /\b(rmSync|cpSync)\b/, n);
});

// Windows 의 Node 22.9.0 은 한글이 든 자리에서 여러 단계를 한 번에 만들면 말없이 죽음. common.mjs 의 makeDir 를 씀
test('실행 코드가 폴더 여러 단계를 fs.mkdirSync 한 번으로 만들지 않음', () => {
  const code = fs.readdirSync(HERE).filter((n) => n.endsWith('.mjs') && !n.endsWith('.test.mjs'));
  for (const n of code) assert.doesNotMatch(fs.readFileSync(path.join(HERE, n), 'utf8'), /mkdir(Sync)?\(.*recursive/, n);
});

test('문서가 말하는 부품 함수가 부품 파일에 있음', () => {
  const code = ['parts', 'people', 'pour'].map((n) => fs.readFileSync(path.join(HERE, 'kit', n + '.py'), 'utf8')).join('\n');
  const used = new Set();
  for (const text of Object.values(DOCS)) {
    for (const [, name] of text.matchAll(/(?:P|p|people|pour)\.([A-Za-z_]+)\(/g)) used.add(name);
    for (const [, name] of text.matchAll(/`([a-z_]+)(?:\([^`]*\))?`/g)) if (new RegExp(`def ${name}\\(`).test(code)) used.add(name);
  }
  assert.ok(used.size > 15, [...used].join());
  for (const name of used) assert.ok(new RegExp(`(def|class) ${name}\\b`).test(code), name);
});
