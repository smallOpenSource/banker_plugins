// 문서 시험(node:test). 문서 속 명령, 링크, 보고 항목이 도구와 맞는지 보고, SKILL.md 의 명령을 그대로 읽어 데모 앱에서 돌림.
// 브라우저나 PowerShell 이 없으면 이유와 함께 건너뜀(SINGLE_MOCKUP_REQUIRE_BROWSER=1 이면 실패). 임시 폴더는 os.tmpdir() 아래에만 만듦
import test from 'node:test';
import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { found, needBrowser } from '../../../scripts/test-fixtures/find-browser.mjs';
import { pwshEnv } from '../../../scripts/test-fixtures/pwsh-env.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const TOOLS = ['har-to-mock', 'build-single', 'check-single', 'workdir'];
const read = (name) => fs.readFileSync(path.join(here, name), 'utf8');
// 이름(SKILL.md, gates.md ...)에서 글로
const DOCS = Object.fromEntries([['SKILL.md', read('../SKILL.md')]].concat(
  fs.readdirSync(here).filter((f) => f.endsWith('.md')).map((f) => [f, read(f)])));
const each = (fn) => Object.keys(DOCS).forEach((name) => fn(name, DOCS[name]));
const eachLine = (fn) => each((name, text) => text.split('\n').forEach((line, i) => fn(line, name + ':' + (i + 1), name)));

function blocks(text, lang) {
  return [...text.matchAll(/^```(\w*)\n([\s\S]*?)^```$/gm)].filter((m) => m[1] === lang).map((m) => m[2]);
}
// 제목 줄이 start 로 시작하는 절. 같거나 높은 단계의 다음 제목 앞까지
function section(text, start) {
  const lines = text.replace(/^```[\s\S]*?^```$/gm, (m) => m.replace(/^#/gm, ' #')).split('\n');
  const from = lines.findIndex((l) => l.startsWith(start));
  assert.ok(from >= 0, '절 없음: ' + start);
  const level = start.match(/^#+/)[0].length;
  const len = lines.slice(from + 1).findIndex((l) => new RegExp('^#{1,' + level + '} ').test(l));
  return lines.slice(from, len < 0 ? undefined : from + 1 + len).join('\n');
}
const step = (n) => section(DOCS['SKILL.md'], '### ' + n + '단계.');
const COMMANDS = Object.keys(DOCS).flatMap((name) => blocks(DOCS[name], 'bash').map((code) => ({ name, code: code.trimEnd() })));
const HANDOFF = DOCS['handoff-template.md'].slice(DOCS['handoff-template.md'].indexOf('\n---\n'));
// 가로 칸이 있는 표의 행. 첫 칸이 name 인 것
const rows = (text, name) => text.split('\n').filter((l) => l.startsWith('| ' + name + ' |'));

const helpText = Object.fromEntries(TOOLS.map((t) => [t, spawnSync(process.execPath, [path.join(here, t + '.mjs'), '--help'], { encoding: 'utf8' }).stdout]));
const helps = Object.fromEntries(TOOLS.map((t) => [t, new Set((helpText[t].match(/--[a-z][a-z-]*/g) || []).concat('--help'))]));
const optionsIn = (text) => text.match(/(?<![\w-])--[a-z][a-z-]*/g) || [];

test('문서 속 옵션이 모두 도구의 --help 에 있음', () => {
  // 도구의 옵션이 아닌 것: 다른 스킬과 프로그램의 옵션, CSS 변수
  const other = new Set(['--gates', '--test', '--test-reporter', '--base-href', '--brand', '--mock-asset-', '--mock-asset-img-bg-svg']);
  const known = new Set(TOOLS.flatMap((t) => [...helps[t]]));
  eachLine((line, at) => optionsIn(line).forEach((o) => assert.ok(known.has(o) || other.has(o), at + ' 모르는 옵션 ' + o)));
  // 도구 이름과 함께 적은 명령은 그 도구의 옵션만
  const spans = COMMANDS.map((c) => c.code).concat(Object.values(DOCS).flatMap((t) => t.match(/`[^`\n]+`/g) || []));
  let checked = 0;
  spans.forEach((s) => {
    const tool = TOOLS.find((t) => s.includes(t + '.mjs'));
    if (tool) optionsIn(s).forEach((o) => { checked++; assert.ok(helps[tool].has(o), tool + ' 에 없는 옵션 ' + o + ': ' + s); });
  });
  assert.ok(checked > 40, String(checked));
});

test('도구 4개의 --help 에 종료 0, 1, 2 의 뜻을 적은 줄이 하나씩 있고, build-single 은 --wrap, --external 의 뜻도 적음', () => {
  TOOLS.forEach((t) => {
    const exits = helpText[t].split('\n').filter((l) => l.startsWith('종료:'));
    assert.strictEqual(exits.length, 1, t);
    assert.match(exits[0], /^종료: 0 \D+, 1 \D+, 2 /, t);
  });
  ['--wrap N: ', '--external fail'].forEach((x) => assert.ok(helpText['build-single'].split('\n').some((l) => l.startsWith(x)), x));
  assert.match(DOCS['SKILL.md'], /종료 코드는 도구마다 `--help`/);
});

test('README 와 SKILL.md: 원본과 견주는 것은 화면과 콘솔 오류. 시험 파일은 플러그인 길에 있고 npm 길에 없음', () => {
  const readme = read('../../../README.md').split('\n').find((l) => l.startsWith('| `single-mockup` |'));
  assert.match(readme, /원본 폴더판과 화면, 콘솔 오류를 견주고 페이지 이동을 시험하는 브라우저 검사/);
  const line = DOCS['SKILL.md'].split('\n').find((l) => l.startsWith('- 도구 시험('));
  assert.match(line, /Codex 플러그인 캐시에 있고 npm 패키지와 Codex npm 길 설치 폴더에는 없음/);
});

test('명령은 bash, PowerShell, cmd 에서 같은 한 줄', () => {
  assert.ok(COMMANDS.length >= 12, String(COMMANDS.length));
  COMMANDS.forEach(({ name, code }) => {
    assert.match(code, /^node "[^"\n]+\.mjs"[^\n]*$/, name + ': ' + code);
    const bare = code.replace(/"[^"]*"/g, '""');
    assert.doesNotMatch(bare, /[,|<>&;'$`()*#~\\]/, name + ' 따옴표 밖의 셸 글자: ' + code);
    assert.doesNotMatch(code, /[$`!%\\]/, name + ' 셸마다 다르게 읽는 글자: ' + code);
  });
  eachLine((line, at) => {
    assert.doesNotMatch(line, /node -e|date -d|TMPDIR=|\\$/, at);
    if (/sha256sum/.test(line)) assert.match(line, /^\| Linux/, at + ' sha256sum 은 받는 쪽 표에만');
  });
});

test('문서 사이 링크, 앵커, 절 번호가 살아 있음', () => {
  const slug = (h) => h.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-');
  const heads = (text) => text.split('\n').filter((l) => /^#+ /.test(l)).map((l) => l.replace(/^#+ /, ''));
  let links = 0;
  each((name, text) => {
    const dir = name === 'SKILL.md' ? path.join(here, '..') : here;
    for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      const [file, hash] = m[1].split('#');
      const target = file ? path.join(dir, file) : path.join(dir, name);
      links++;
      assert.ok(fs.existsSync(target), name + ' 끊긴 링크 ' + m[1]);
      if (hash) assert.ok(heads(fs.readFileSync(target, 'utf8')).map(slug).includes(decodeURIComponent(hash)), name + ' 없는 앵커 ' + m[1]);
    }
  });
  assert.ok(links > 60, String(links));
  eachLine((line, at, name) => {
    for (const m of line.matchAll(/(?:([\w-]+\.md)[^\s]* |(안내 ))?(?<![\d~])(\d+)절/g)) {
      const doc = m[1] || (m[2] ? 'handoff-template.md' : name);
      assert.ok(heads(DOCS[doc]).some((h) => h.startsWith(m[3] + '. ')), at + ' ' + doc + ' 에 ' + m[3] + '절 없음');
    }
  });
  Object.keys(DOCS).filter((n) => n !== 'SKILL.md').forEach((n) => assert.ok(DOCS['SKILL.md'].includes('(references/' + n + ')'), '문서 지도에 없음: ' + n));
});

test('작업 경과와 다른 플러그인 이름, 장식 글자가 없음', () => {
  eachLine((line, at) => {
    assert.doesNotMatch(line, /oh-my-|\bOMC\b|\bOMX\b|\.omc\b|ralplan/i, at);
    assert.doesNotMatch(line, /지난 같은 종류|재작업한 사례|\d+시간(을|이)? (다시|재작업|손실)|문서 조회|한도 초과로|스토리|\bUS-|합의 계획|git init|사례 0|아직 없음/, at);
    assert.doesNotMatch(line, /[\u2010-\u2015\u2190-\u21ff\u00b7\u2026\u203b\u2605\u2713\u2717\u25a0\u25cf]/, at);
  });
  assert.ok(Buffer.byteLength(DOCS['SKILL.md']) <= 41887, 'SKILL.md 길이');
});

test('API 판정: 면제하지 않은 놓친 조회 0 이 기준이고 안내에 "실패로 보이는 조회" 행 하나', () => {
  eachLine((line, at) => {
    if (/apiMisses/.test(line) && /origFailedRequests/.test(line)) assert.doesNotMatch(line, /이하|같거나|넘지/, at);
  });
  assert.match(rows(DOCS['SKILL.md'], '`browser.apiMissesNotAllowed`')[0], /^\| `[^`]+` \| 0\./);
  assert.match(rows(DOCS['gates.md'], '3(API 응답 전수)')[0], /`browser\.apiMissesNotAllowed` 0/);
  assert.strictEqual(rows(HANDOFF, '실패로 보이는 조회').length, 1);
  assert.match(DOCS['handoff-template.md'], /\| `\{실패로 보이는 조회\}` \| .*`browser\.allowed`/);
});

test('착수 질문: Codex 는 A1, A2, A3 다음에 A4. 한 번에 3개 이하', () => {
  const q = DOCS['questions.md'];
  assert.match(q, /Codex 는 A1, A2, A3 다음에 A4/);
  const calls = (start) => blocks(section(q, start), 'json').map((b) => JSON.parse(b).questions);
  const claude = calls('### 1회차: Claude Code');
  const codex = ['첫째', '둘째'].flatMap((n) => calls('### 1회차: Codex(`request_user_input`) ' + n));
  assert.deepStrictEqual(claude.map((c) => c.length), [4]);
  assert.deepStrictEqual(codex.map((c) => c.map((x) => x.id)), [['a1_scope', 'a2_input', 'a3_api'], ['a4_pages']]);
  assert.deepStrictEqual(codex.flat().map((x) => x.header), claude[0].map((x) => x.header));
  claude[0].forEach((x) => assert.ok(x.options.length >= 2 && x.options.length <= 4 && x.header.length <= 12, x.header));
  codex.flat().forEach((x) => {
    assert.ok(x.options.length >= 2 && x.options.length <= 3 && x.header.length <= 12, x.header);
    x.options.forEach((o) => assert.ok(o.label && o.description, x.id));
  });
});

test('단위 시험 명령마다 시험 파일 조건과 시험 수 조건이 같은 항목에 있음', () => {
  let n = 0;
  eachLine((line, at) => {
    if (!/node --test/.test(line)) return;
    n++;
    assert.match(line, /시험 파일이 있는 설치본에서만/, at);
    assert.match(line, /`# tests` 가 0 보다 큼/, at);
  });
  assert.ok(n >= 2, String(n));
});

test('기준 개정은 장부 줄이고 workdir.mjs 가 읽음', (t) => {
  each((name, text) => assert.doesNotMatch(text, /criterionAmendments/, name));
  const dir = workDir(t);
  const ledger = path.join(dir, 'ledger.jsonl');
  const lines = blocks(DOCS['gates.md'], 'jsonl').concat(blocks(DOCS['ledger.md'], 'jsonl')).join('');
  fs.writeFileSync(ledger, lines);
  const r = spawnSync(process.execPath, [path.join(here, 'workdir.mjs'), 'ledger', ledger], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const out = r.stdout.trim().split('\n').map((l) => JSON.parse(l));
  const last = out.pop();
  assert.deepStrictEqual([last.items, last.broken], [6, []]);
  const amended = out.find((l) => /기준 개정/.test(l.item));
  ['before', 'after', 'reason', 'at', 'evidence'].forEach((k) => assert.ok(amended[k], k));
});

test('안내 틀: 받은 것에 handoff.sha256 과 OS 마다 대조 명령, 결과 파일 이름은 <이름>.html', () => {
  assert.strictEqual(rows(HANDOFF, '`handoff.sha256`').length, 1);
  assert.match(rows(HANDOFF, 'Windows(PowerShell)')[0], /`Get-FileHash -Algorithm SHA256 "\{파일 이름\}"`/);
  assert.match(rows(HANDOFF, 'macOS(터미널)')[0], /`shasum -a 256 "\{파일 이름\}"`/);
  assert.match(rows(HANDOFF, 'Linux(터미널)')[0], /`sha256sum "\{파일 이름\}"`/);
  assert.doesNotMatch(HANDOFF, /가림|가렸|가짜 값|금지어|<작업 폴더>|\.mjs/);
  let n = 0;
  eachLine((line, at) => {
    for (const m of line.matchAll(/out\/([^\s"`|]+)\.html/g)) { n++; assert.strictEqual(m[1], '<이름>', at); }
    for (const m of line.matchAll(/(<[^<>]+>)\.html/g)) assert.strictEqual(m[1], '<이름>', at);
  });
  assert.ok(n >= 8, String(n));
});

test('실기기 확인은 4단계에서 요청하고 7단계는 결과 또는 미확인만 적음', () => {
  assert.match(step(4), /실기기 확인을 요청/);
  assert.match(step(7), /실기기 확인 항목을 결과 또는 미확인으로/);
  assert.doesNotMatch(step(7), /실기기[^\n]*요청/);
  assert.match(rows(DOCS['gates.md'], '11(실기기 확인 요청)')[0], /4단계 통과 직후/);
});

test('빌드 경고, 실패 이름, 이동 시험, 정해진 보고 항목이 모두 report.md 에 있음', () => {
  const build = read('build-single.mjs');
  const check = read('check-single.mjs');
  const report = DOCS['report.md'];
  const names = (src, re) => [...new Set([...src.matchAll(re)].map((m) => m[1]))];
  const inRow = (list, head, least) => {
    assert.ok(list.length >= least, head + ' ' + list.length);
    list.forEach((x) => assert.ok(rows(section(report, head), '`' + x + '`').length === 1, head + ' 표에 없음: ' + x));
  };
  const codes = names(build, /'((?:css|missing|exclude|clock|mock|unlisted|dynamic|inline|doctype|design|unreferenced|size|encoding)-[a-z-]+)'/g)
    .filter((c) => new RegExp("(code: |warn\\w*\\([^)]*|\\? |: |, )'" + c + "'").test(build) && !/^design-css$|^mock-(assets|config|runtime|file|page)/.test(c));
  inRow(codes, '## 1. 빌드 경고', 15);
  inRow(names(check.slice(check.indexOf('const FAIL_RULES'), check.indexOf('export function browserFailures')), /\['(\w+)'/g), '## 2. 실패 이름', 14);
  inRow(names(check.slice(check.indexOf('const NAV_CASES'), check.indexOf('async function runNavCase')), /\['(\w+)'/g), '## 4. 페이지 이동 시험', 11);
  inRow(['readyChecked', 'clock', 'serverErrors', 'seqWraps'], '## 3. 보고 항목', 4);
  ['storedDetail[]', 'storedMs'].forEach((x) => assert.ok(check.includes(x.replace('[]', '')) && section(report, '## 3. 보고 항목').includes('`' + x + '`'), x));
  inRow(['changed', 'unchanged', 'not-found', 'skipped', 'timeout'], '## 6. 편집 시험', 5);
  ['timeout', 'error', 'path', 'blank'].forEach((r) => assert.strictEqual(rows(report, '`reason` `' + r + '`').length, 1, r));
  ['apiMissesNotAllowed', 'storageMissesNotAllowed', 'excluded', 'side', 'editDetail.reason']
    .forEach((x) => assert.ok(report.includes('`' + x + '`'), x));
});

test('둘 폴더의 조건: 안내 틀의 여는 법과 limits.md 의 얕은 폴더 한계가 어긋나지 않음', () => {
  const open = section(HANDOFF, '### 2. 여는 법');
  assert.doesNotMatch(open, /아무 폴더/);
  assert.match(open, /^- 파일을 PC 의 \{둘 폴더\}에 /m);
  assert.match(open, /^- [^\n]*다른 폴더로 옮겨도 열립니다\{옮길 때 조건\}$/m);
  assert.match(rows(DOCS['handoff-template.md'], '`{둘 폴더}`, `{옮길 때 조건}`')[0], /하위 폴더의 페이지.*없으면 "아무 폴더".*단계 이상 안쪽.*limits\.md\) 2절/);
  assert.match(section(DOCS['limits.md'], '## 2. 페이지 주소와 이동'), /하위 폴더에 페이지가 있으면 단일 파일을 그 깊이만큼 깊은 폴더에 둠\(받는 팀 안내에도 적음\)/);
});

test('디자인 CSS 파일이 없는 사이트는 통과이고, 고칠 블록이 없다고 보고함', () => {
  [rows(DOCS['SKILL.md'], '`browser.editProbe`')[0], rows(DOCS['gates.md'], '6(디자인 블록 편집 반영)')[0],
    DOCS['limits.md'].split('\n').find((l) => l.startsWith('| 디자인 CSS 파일이 하나도 없는 사이트'))].forEach((row) => assert.match(row, /디자인 CSS 파일이 .*`skipped`/));
  assert.match(section(DOCS['report.md'], '## 2. 실패 이름'), /^- `design-blocks`: .*설정에는 있는데 파일에 없으면 실패$/m);
  assert.match(DOCS['handoff-template.md'], /`designBlocks` 가 비었으면/);
});

test('없는 파일의 할 일은 사본에서 참조를 지우고 다시 빌드. 사이트에 있는 파일이면 limits.md 3절', () => {
  const report = DOCS['report.md'];
  const missed = [rows(section(report, '## 2. 실패 이름'), '`missedFiles`')[0], rows(DOCS['SKILL.md'], '`missedFiles`')[0]];
  [rows(section(report, '## 1. 빌드 경고'), '`missing-file`')[0], rows(DOCS['plan-template.md'], '가정 2(놓친 요청)')[0]].concat(missed)
    .forEach((row) => assert.match(row, /원본에서도 [^.|]*면 사본에서 참조를 지우고 다시 빌드/));
  assert.match(rows(report, '`css-missing-url`')[0], /`missing-file` 과 같음/);
  missed.forEach((row) => assert.match(row, /이미 사이트에 있[^|]*\[limits\.md\]\([^)]*\) 3절/));
  assert.match(section(DOCS['limits.md'], '## 3. 자원 주소'), /^\| [^|]*`srcdoc` 안에서 도는 script 의 `fetch` 와 이동[^|]* \| 놓친 파일로 셈.*`parent\.fetch`/m);
});

test('limits.md 3절: 검사가 잡지 못하는 꼴은 앱 소스를 보게 하고, 못 바꾸는 속성마다 할 일이 있음', () => {
  const part = section(DOCS['limits.md'], '## 3. 자원 주소');
  assert.match(part, /^\| [^|]*`innerHTML`, `outerHTML`[^|]*읽은 글[^|]* \| [^|]*검사는 이 꼴을 잡지 못함\. 앱 소스에서 [^|]*`html\(\)`[^|]*`getAttribute\("src"\)`/m);
  assert.match(part, /^\| 페이지 링크의 `href`[^|]*`\?__mp=[^|]*선택자[^|]* \| [^|]*검사는 이 꼴을 잡지 못함\. 앱 소스에서 [^|]*사본에서 [^|]*다시 빌드/m);
  assert.match(part, /^\| [^|]*`background` 속성[^|]* \| [^|]*놓친 파일로 셈\. 사본에서 `style="background-image:url\(/m);
  assert.match(part, /^\| [^|]*`imagesrcset`[^|]* \| [^|]*놓친 파일로 셈\. 사본에서 /m);
  assert.match(part, /^\| SVG 요소의 `mask`[^|]* \| [^|]*놓친 파일로 세거나 [^|]*사본에서 /m);
});

// ---------- 문서의 명령을 그대로 돌림 ----------

function workDir(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'docs-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
// < > 칸을 값으로. 값이 없는 칸은 other(없으면 실패)
const fill = (cmd, values, other) => cmd.replace(/<[^<>"]+>/g, (k) => {
  const v = values[k] === undefined ? other : values[k];
  assert.ok(v !== undefined, '값 없는 칸 ' + k + ': ' + cmd);
  return v;
});
const argsOf = (cmd) => [...cmd.matchAll(/"([^"]*)"|[^\s"]+/g)].map((m) => (m[1] === undefined ? m[0] : m[1]));
const shellEnv = (more) => Object.assign({}, process.env, { PATH: path.dirname(process.execPath) + path.delimiter + process.env.PATH }, more);

// 명령 전부와, 문장 안에 적은 옵션(--allow "..." 꼴)을 명령에 붙인 것
function sampleCommands() {
  const spans = Object.values(DOCS).flatMap((t) => t.match(/`--[^`\n]*"[^`\n]*`/g) || []).map((s) => s.slice(1, -1));
  assert.ok(spans.length >= 8, String(spans.length));
  return COMMANDS.map((c) => c.code).concat([...new Set(spans)].map((s) => 'node "<R>/check-single.mjs" ' + s));
}
// 받은 인자를 args.jsonl 에 한 줄로 적는 스크립트를 명령마다 하나씩 두고, 그 명령과 기대하는 인자를 돌려줌
function echoCommands(dir, commands) {
  const log = path.join(dir, 'args.jsonl');
  const echo = 'import fs from "node:fs"; fs.appendFileSync(' + JSON.stringify(log) + ', JSON.stringify(process.argv.slice(2)) + "\\n");\n';
  const values = { '<다른 페이지 목록>': 'about.html,sub/page.html', '<선택자>': '.dash, [data-x=a] > li', '<ISO 시각>': '2026-01-05T09:00:00+09:00' };
  const script = path.join(dir, '도구 폴더', 'echo.mjs');
  fs.mkdirSync(path.dirname(script), { recursive: true });
  fs.writeFileSync(script, echo);
  const lines = commands.map((c) => fill(c, values, '값 하나').replace(/^node "[^"]*"/, 'node "' + script + '"'));
  const take = () => {
    const got = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    fs.rmSync(log);
    return got;
  };
  return { script, lines, take, expected: lines.map((l) => argsOf(l).slice(2)) };
}

test('문서 명령의 인자가 OS 기본 셸(sh, cmd)에 그대로 전달됨', (t) => {
  const e = echoCommands(workDir(t), sampleCommands());
  e.lines.forEach((l) => {
    const r = spawnSync(l, { shell: true, encoding: 'utf8', env: shellEnv() });
    assert.strictEqual(r.status, 0, l + '\n' + r.stderr);
  });
  assert.deepStrictEqual(e.take(), e.expected);
});

test('문서 명령의 인자가 PowerShell 의 옛 전달 방식(Legacy)에서도 그대로 전달됨', (t) => {
  const ps = pwshEnv();
  t.after(() => fs.rmSync(ps.home, { recursive: true, force: true }));
  const bin = ['pwsh', 'powershell'].find((p) => spawnSync(p, ['-NoProfile', '-Command', 'exit 0'], { env: ps.env }).status === 0);
  if (!bin) {
    assert.notStrictEqual(process.env.SINGLE_MOCKUP_REQUIRE_BROWSER, '1', 'PowerShell 없음(SINGLE_MOCKUP_REQUIRE_BROWSER=1)');
    t.skip('PowerShell 없음');
    return;
  }
  const dir = workDir(t);
  const e = echoCommands(dir, sampleCommands());
  const file = path.join(dir, 'html 값.txt');
  fs.writeFileSync(file, '안내 1절의 대조');
  const hash = rows(HANDOFF, 'Windows(PowerShell)')[0].match(/`([^`]+)`/)[1].replace('{파일 이름}', file);
  // 대조: 값 안의 큰따옴표는 이 방식에서 사라져야 옛 전달 방식으로 돈 것
  const bad = 'node "' + e.script + "\" --ready '[data-x=\"a\"]'";
  const script = path.join(dir, 'run.ps1');
  fs.writeFileSync(script, '\uFEFF' + ["$PSNativeCommandArgumentPassing = 'Legacy'"].concat(e.lines, bad, '(' + hash + ').Hash').join('\r\n') + '\r\n');
  const r = spawnSync(bin, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], { encoding: 'utf8', env: shellEnv(ps.env) });
  assert.strictEqual(r.status, 0, r.stderr);
  const got = e.take();
  assert.deepStrictEqual(got.slice(0, -1), e.expected);
  assert.deepStrictEqual(got[got.length - 1], ['--ready', '[data-x=a]']);
  assert.strictEqual(r.stdout.trim().toLowerCase(), crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'));
});

// 문장 안에 적은 옵션(예: --allow "<작업 폴더>/allow.list")을 문서에서 그대로 읽음
function inlineOption(name) {
  const m = DOCS['SKILL.md'].match(new RegExp('`(?:[^`\\n]* )?(' + name + ' "[^"`]+")`'));
  assert.ok(m, 'SKILL.md 에 ' + name + ' 문장이 없음');
  return ' ' + m[1];
}
// 데모 사본과 작업 폴더. run 은 문서의 명령을 셸로 돌리고 종료 0 을 확인, json 은 out/ 의 보고를 읽음
function demoRun(t, values) {
  const dir = workDir(t);
  const work = path.join(dir, '작업 폴더');
  const site = path.join(dir, 'site');
  fs.mkdirSync(path.join(work, 'out'), { recursive: true });
  fs.cpSync(path.join(here, 'fixtures', 'demo-spa'), site, { recursive: true });
  // 일부러 바깥 주소를 부르는 음성 대조 페이지와 바깥 주소가 든 라이선스 글은 뺌
  ['sub/leak.html', 'fonts/OFL-NotoSansKR.md'].forEach((f) => fs.rmSync(path.join(site, f)));
  const all = Object.assign({ '<R>': here, '<작업 폴더>': work, '<사이트>': site, '<이름>': '데모 목업', '<다른 페이지 목록>': 'about.html',
    '<API 접두사>': 'api', '<선택자>': 'main, h1, p', '<브라우저 저장소 키>': 'token' }, values);
  fs.writeFileSync(path.join(work, 'empty.list'), '# 상태 없음\n');
  const run = (cmd, extra) => {
    assert.doesNotMatch(cmd, /--redact|--forbid/);
    const line = fill(cmd + (extra || ''), all);
    const r = spawnSync(line, { shell: true, encoding: 'utf8', timeout: 300000,
      env: shellEnv({ SINGLE_MOCKUP_PLAYWRIGHT: found.pw, SINGLE_MOCKUP_CHROMIUM: found.cr }) });
    assert.strictEqual(r.status, 0, line + '\n' + r.stderr);
    return JSON.parse(r.stdout.trim().split('\n').pop());
  };
  return { work, run, json: (name) => JSON.parse(fs.readFileSync(path.join(work, 'out', name), 'utf8')) };
}
const QUICK = ' --states "<작업 폴더>/empty.list" --settle-max-ms 1500';
const commandsOf = (n) => blocks(step(n), 'bash').map((c) => c.trimEnd());

test('SKILL.md 0~7단계의 명령을 차례로 돌리면 데모 앱에서 모두 종료 0', (t) => {
  if (!needBrowser(t)) return;
  const d = demoRun(t, { '<진입 HTML>': 'index.html' });
  fs.copyFileSync(path.join(here, 'fixtures', 'demo.har'), path.join(d.work, 'rec.har'));
  fs.writeFileSync(path.join(d.work, 'ledger.jsonl'), blocks(DOCS['ledger.md'], 'jsonl')[0]);
  fs.writeFileSync(path.join(d.work, 'allow.list'), 'api\tGET /api/unrecorded\t데모가 일부러 부르는 녹화 밖 API\n');
  d.run(commandsOf(0)[0]);
  const [har, token] = commandsOf(2);
  assert.ok(d.run(har).routes > 0);
  d.run(token);
  d.run(commandsOf(3)[0], inlineOption('--storage'));
  d.run(commandsOf(4)[0], inlineOption('--allow') + QUICK);
  const check = d.json('check.json');
  assert.deepStrictEqual([check.browser.ran, check.browser.readyChecked, check.browser.clock], [true, true, null]);
  d.run(commandsOf(5)[0], inlineOption('--allow') + QUICK);
  const compare = d.json('compare.json');
  assert.deepStrictEqual([compare.browser.editProbe, compare.browser.apiMissesNotAllowed, compare.browser.origStorageSeeded], ['changed', 0, 1]);
  assert.deepStrictEqual([check.fileSha256, compare.fileSha256], [d.json('build.json').outSha256, d.json('build.json').outSha256]);
  fs.writeFileSync(path.join(d.work, 'out', 'handoff.sha256'), compare.fileSha256 + '  데모 목업.html\n');
  assert.strictEqual(d.run(commandsOf(7)[0]).checked, 1);
});

test('응답 표가 없는 길의 3, 5단계 명령도 데모 정적 사이트에서 종료 0', (t) => {
  if (!needBrowser(t)) return;
  const d = demoRun(t, { '<진입 HTML>': 'about.html', '<다른 페이지 목록>': 'esm.html', '<ISO 시각>': '2026-01-05T09:00:00+09:00' });
  const build = commandsOf(3)[1];
  const compare = commandsOf(5)[1];
  [build, compare].forEach((c) => assert.ok(!c.includes('--mock') && c.includes('--clock "<ISO 시각>"'), c));
  assert.ok(!d.run(build).warnings.includes('clock-missing'));
  d.run(compare, QUICK);
  const b = d.json('compare.json').browser;
  assert.deepStrictEqual([b.failed, b.editProbe, Date.parse(b.clock)], [[], 'changed', Date.parse('2026-01-05T09:00:00+09:00')]);
});
