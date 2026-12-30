// 문서 시험(node:test). 문서 속 명령, 링크, 보고 항목이 도구와 맞는지 보고, SKILL.md 의 명령을 그대로 읽어 데모 앱에서 돌림.
// 브라우저나 PowerShell 이 없으면 이유와 함께 건너뜀(SINGLE_MOCKUP_REQUIRE_BROWSER=1 이면 실패). 임시 폴더는 os.tmpdir() 아래에만 만듦
import test from 'node:test';
import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { found, needBrowser } from '../../../scripts/test-fixtures/find-browser.mjs';
import { pwshEnv } from '../../../scripts/test-fixtures/pwsh-env.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const TOOLS = ['har-to-mock', 'build-single', 'check-single', 'workdir', 'handoff'];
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
  const other = new Set(['--gates', '--test', '--test-reporter', '--configuration', '--brand', '--mock-asset-', '--mock-asset-img-bg-svg']);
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

test('도구 5개의 --help 에 종료 0, 1, 2 의 뜻을 적은 줄이 하나씩 있고, build-single 은 --wrap, --external 의 뜻도 적음', () => {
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
  assert.match(rows(HANDOFF, '실패로 보이는 조회')[0], /\{실패로 보이는 조회\} \|$/);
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

test('첫 답은 1묶음 질문: 맨 앞의 실행 순서와 확인 지점 표가 답 전에는 입력 판별과 시험 빌드만 하게 함', () => {
  const heads = DOCS['SKILL.md'].match(/^## .*$/gm);
  assert.strictEqual(heads[0], '## 실행 순서');
  const order = section(DOCS['SKILL.md'], '## 실행 순서');
  assert.match(order, /^\d\. \*\*첫 답은 1묶음 질문\(A1~A4\)임\.\*\*[^\n]*입력 판별과 시험 빌드만/m);
  assert.match(order, /질문 도구가 없다는 것만으로는 물을 수 없는 실행이 아님/);
  assert.match(rows(DOCS['SKILL.md'], '1묶음 답')[0], /시험 빌드만[^|]*본 빌드[^|]*만들지 않음/);
  // 물을 수 없는 실행의 장부 꼴은 도구가 받는 것과 같은 글
  const forms = [...read('common.mjs').match(/UNASKED = \/\^\(([^)]*)\)/)[1].split('|')];
  assert.strictEqual(forms.length, 2);
  forms.forEach((f) => assert.ok(section(DOCS['ledger.md'], '## 2.').includes('`' + f + ': '), f));
});

test('넘김은 handoff.mjs 가 시키는 대로 하고, 판정과 sha256 목록과 최종 보고를 손으로 쓰지 않음', () => {
  assert.match(commandsOf(7).join(), /^node "<R>\/handoff\.mjs" "<작업 폴더>" --site "<사이트>"$/);
  assert.match(step(7), /판정은 명령이 하위 에이전트의 기록에서 읽음[^\n]*손으로 만들지 않음/);
  assert.match(step(7), /사이의 줄을 그대로 마지막 답으로 보냄/);
  assert.match(rows(DOCS['SKILL.md'], '좌석 기다리기')[0], /`run_in_background: false`[^|]*\|[^|]*`wait_agent`[^|]*FINAL_ANSWER[^|]*있을 때만[^|]*`followup_task`[^|]*세션을 다시 부르지 않음/);
  assert.match(rows(DOCS['SKILL.md'], '질문 기다리기')[0], /도구가 없으면[^|]*턴을 끝냄/);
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
  assert.deepStrictEqual([last.items, last.broken], [9, []]);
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

test('고정 문구 9번은 안내 틀의 절과 고치는 법을 지우게 하지 않음', () => {
  const rule = DOCS['preamble.md'].split('\n').find((l) => l.startsWith('9. '));
  assert.match(rule, /handoff\.mjs 가 낸 초안의 남은 \{ \} 칸만 채움\. 절\(디자인 블록 찾는 법, 고치는 법, __mp, 해시 명령\)은 지우지 않음\. 단일 파일의 사실과 다른 문장은 사실에 맞게 고치고, 틀의 글자로 되돌리지 않음/);
  // 틀의 글자를 그대로 쓰라는 말은 어디에도 없음. 그 말 때문에 사실에 맞게 고친 문장을 검토자가 되돌리게 했음
  eachLine((line, at) => assert.doesNotMatch(line, /문구를 그대로 씀/, at));
  assert.doesNotMatch(rule, /화면과 조회 조건 말만/);
});

test('검토자는 장부와 재개 파일을 읽지도 쓰지도 않고, 저자의 판단 없이 지시받음', () => {
  const rule = DOCS['preamble.md'].split('\n').find((l) => l.startsWith('7. '));
  assert.match(rule, /^7\. 검토자와 한글 검수자는 ledger\.jsonl 과 RESUME\.md 를 읽지도 쓰지도 않음[^\n]*그 밖의 에이전트는 시작 전에/);
  const how = section(DOCS['gates.md'], '## 3. 검토 방식');
  assert.match(how, /지시에 저자의 판단, 앞 회차의 판정, 승인 여부, 기대하는 값을 적지 않음/);
  assert.match(how, /ledger "<작업 폴더>\/ledger\.jsonl" --amendments --out "<작업 폴더>\/amendments\.json"/);
  assert.doesNotMatch(how, /장부의 기준 개정 줄마다/);
});

test('고친 뒤에는 같은 검토자에게 이어 보내고, 결과 파일은 손으로 고치지 않음', () => {
  assert.match(section(DOCS['gates.md'], '## 3. 검토 방식'), /파일을 고친 뒤에도[^\n]*`SendMessage`[^\n]*`followup_task`[^\n]*`send_input`/);
  assert.match(step(7), /고친 뒤에는 명령이 같은 좌석에 이어 보낼 줄을 냄[^\n]*보고 JSON\(`build\.json`, `check\.json`, `compare\.json`\)은 손으로 고치지 않고/);
});

test('실기기 확인은 4단계에서 요청하고 7단계는 결과 또는 미확인만 적음', () => {
  assert.match(step(4), /실기기 확인을 요청/);
  assert.match(step(7), /`실기기 확인: <결과 또는 미확인>`/);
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

test('녹화 안내: playwright 가 첫째 길이고 개발자 도구는 옮기기 전마다 저장. 메뉴 이름은 지금 것', () => {
  const guide = step(2);
  const lines = guide.split('\n');
  const at = (part) => lines.findIndex((l) => l.startsWith('| ' + part));
  assert.ok(at('playwright(첫째)') > 0 && at('playwright(첫째)') < at('개발자 도구('), '순서');
  assert.match(lines[at('playwright(첫째)')], /recordHar: \{ path: "rec\.har", content: "embed" \}/);
  assert.match(lines[at('개발자 도구(')], /"Export HAR \(sanitized\)".*바뀌기 직전마다.*`rec-1\.har`, `rec-2\.har`/);
  assert.match(guide, /"Export HAR \(with sensitive data\)"/);
  // 견줄 첫 화면을 2단계에서 남기고 5단계와 관문 3이 씀
  [guide, step(5)].forEach((text) => assert.ok(text.includes('live-first.png')));
  assert.match(DOCS['gates.md'], /실제 서비스의 첫 화면/);
});

test('모자란 녹화의 종류마다 report.md 8절에 뜻과 할 일이 있고, 2단계와 5단계와 관문이 그 항목을 봄', () => {
  const texts = read('har-to-mock.mjs').split('const GAP_TEXT = {')[1].split('\n};')[0];
  const kinds = [...texts.matchAll(/^  (\w+): "/gm)].map((m) => m[1]);
  assert.strictEqual(kinds.length, 6);
  const table = section(DOCS['report.md'], '## 8. ').split('\n').map((l) => (l.match(/^\| `(\w+)` \|/) || [])[1]).filter(Boolean);
  assert.deepStrictEqual(table.slice().sort(), kinds.sort());
  ['`bodyDropped.count`', '`eventStreams.count`', '`recording.gaps`', '`recording.documents`'].forEach((name) => assert.strictEqual(rows(step(2), name).length, 1, name));
  [step(5), DOCS['gates.md']].forEach((text) => ['recording.gaps', 'recording.pagesNotRecorded'].forEach((name) => assert.ok(text.includes(name), name)));
});

test('playwright 가 요구하는 Node: 설치를 권하는 SKILL.md 전제와 도구의 안내, 시험한 범위가 같은 판을 말함', () => {
  assert.match(section(DOCS['SKILL.md'], '## 전제'), /1\.64 는 Node 20 이상.*`browser\.reason`/);
  assert.match(rows(section(DOCS['limits.md'], '## 7. '), 'Node')[0], /1\.64 는 Node 20 이상/);
  assert.match(read('check-single.mjs'), /설치: npm i -g playwright\(1\.64 는 Node 20 이상\)/);
});

test('실시간 연결로 진행하는 화면은 "쓰지 않음" 표와 1단계에서 먼저 알리고, limits.md 의 srcdoc 줄은 2절과 7절이 같음', () => {
  assert.ok(DOCS['SKILL.md'].split('\n').some((l) => /^\| 핵심 동작이 실시간 연결\(SSE, WebSocket\)/.test(l)));
  assert.match(step(1), /`EventSource`, `WebSocket`/);
  ['## 2. ', '## 7. '].forEach((n) => {
    const line = section(DOCS['limits.md'], n).split('\n').find((l) => l.includes('srcdoc') && l.includes('Firefox'));
    assert.ok(line && line.includes('주소 오류 화면'), n);
  });
  assert.match(section(DOCS['limits.md'], '## 4. '), /응답 표가 첫 녹화부터 다시 답함/);
  // 개발자 도구의 HAR 에는 열려 있는 연결이 없어 eventStreams 가 0 이어도 실시간 연결이 있을 수 있음
  assert.match(rows(step(2), '`eventStreams.count`')[0], /0 이어도/);
  assert.match(section(DOCS['limits.md'], '## 4. '), /개발자 도구의 HAR 에는 열려 있는 연결이 없음/);
});

test('서비스 워커가 있는 앱: 도구가 뺀 요청의 이름이 report.md 8절에 있고, limits.md 4절에 file:// 에서의 동작이 있음', () => {
  assert.ok(read('har-to-mock.mjs').includes('table.skipped.serviceWorker'));
  assert.match(section(DOCS['report.md'], '## 8. '), /`skipped\.serviceWorker`/);
  assert.match(section(DOCS['limits.md'], '## 4. '), /서비스 워커/);
  assert.ok(DOCS['plan-template.md'].includes('recording.gaps'));
});

test('둘 폴더의 조건: 안내 틀의 여는 법과 limits.md 의 얕은 폴더 한계가 어긋나지 않음', () => {
  const open = section(HANDOFF, '### 2. 여는 법');
  assert.doesNotMatch(open, /아무 폴더/);
  assert.match(open, /^- 파일을 PC의 \{둘 폴더\}에 /m);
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
// 데모 사본과 작업 폴더. run 은 문서의 명령을 셸로 돌리고 종료 코드(exit, 기본 0)를 확인, json 은 out/ 의 보고를 읽음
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
  fs.writeFileSync(path.join(work, 'ledger.jsonl'), blocks(DOCS['ledger.md'], 'jsonl').join(''));
  const run = (cmd, extra, exit = 0) => {
    assert.doesNotMatch(cmd, /--redact|--forbid/);
    const line = fill(cmd + (extra || ''), all);
    const r = spawnSync(line, { shell: true, encoding: 'utf8', timeout: 300000,
      env: shellEnv({ SINGLE_MOCKUP_PLAYWRIGHT: found.pw, SINGLE_MOCKUP_CHROMIUM: found.cr }) });
    assert.strictEqual(r.status, exit, line + '\n' + r.stderr);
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
  // 7단계: 진짜 보고로 관문을 지나 좌석을 부르는 데까지. 좌석의 답은 handoff.test.mjs 가 봄
  // 장부 예시에는 실패한 줄이 하나 있음. 지금 상태를 적어야 지나감
  const ledger = path.join(d.work, 'ledger.jsonl');
  fs.appendFileSync(ledger, blocks(DOCS['ledger.md'], 'jsonl').join(''));
  assert.match(d.run(commandsOf(7)[0], '', 1).next, /실패로 남은 항목의 지금 상태/);
  fs.appendFileSync(ledger, JSON.stringify({ step: 4, item: '관문 2(놓친 파일 0)', status: 'done', evidence: 'out/check.json browser.missedFiles 0' }) + '\n');
  assert.match(d.run(commandsOf(7)[0], '', 1).next, /초안을 냄/);
  const guide = path.join(d.work, 'out', 'handoff.md');
  const draft = fs.readFileSync(guide, 'utf8');
  // 데모에는 그림과 글꼴이 있고, 저장소 값을 넣었고, 녹화에 없는 조회 하나를 면제했음
  [/페이지 2개, 화면 코드, 그림, 글꼴, 화면 데이터가 들어 있습니다/, /이 파일의 그림 변수: `--mock-asset-/, /글꼴 파일 정의\(`@font-face`\)는/, /\| 로그인 \| 로그인한 상태로 열립니다 \|/, /`token` 값을 지운 뒤/, /\{실패로 보이는 화면\}/]
    .forEach((re) => assert.match(draft, re));
  assert.doesNotMatch(draft, /\{\?|이 파일에서는 비어 있습니다|undefined|null/);
  assert.match(d.run(commandsOf(7)[0], '', 1).next, /남은 칸을 채움/);
  fs.writeFileSync(guide, draft.replace(/\{[^{}\n]+\}/g, '값'));
  assert.match(d.run(commandsOf(7)[0], '', 1).next, /^좌석 3개/);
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

// ---------- bundlers.md 의 조각과 명령을 그대로 돌림 ----------
// 번들러는 설치하지 않음. 가짜 패키지로 조각이 번들러에 넘기는 값과 쓰는 자리를 봄. 진짜 번들러로 확인한 판은 bundlers.md 2절

const BUNDLERS = DOCS['bundlers.md'];
// 첫 주석 줄이 이름인 js 조각
function snippet(name) {
  const found = blocks(BUNDLERS, 'js').filter((b) => b.startsWith('// ' + name));
  assert.strictEqual(found.length, 1, '조각 ' + name);
  return found[0];
}
// 이름에서 글로 적은 파일들을 만듦
function writeTree(dir, files) {
  Object.entries(files).forEach(([name, text]) => {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  });
}
// 링크를 따라가지 않은 파일과 링크 목록
function tree(dir, base) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    const name = path.relative(base || dir, p).split(path.sep).join('/');
    if (e.isDirectory()) return [name + '/'].concat(tree(p, base || dir));
    return [name + (e.isSymbolicLink() ? ' 링크' : ' ' + fs.readFileSync(p, 'utf8'))];
  }).sort();
}
// bundlers.md 의 절에 적힌 명령을 셸로 돌림
function runDoc(command, values) {
  return spawnSync(fill(command.trimEnd(), values), { shell: true, encoding: 'utf8', timeout: 60000, env: shellEnv() });
}
const COPY = blocks(section(BUNDLERS, '## 9. '), 'bash');
function copyRig(t) {
  const work = path.join(workDir(t), '작업 폴더');
  const from = path.join(path.dirname(work), '원본 소스');
  fs.mkdirSync(work);
  writeTree(work, { 'copy-src.mjs': snippet('copy-src.mjs') });
  writeTree(from, { 'src/a.js': 'a', '.git/HEAD': 'h', 'shared/s.js': 's', 'packages/app/p.js': 'p',
    'node_modules/pkg/index.js': 'pkg', 'node_modules/@s/p/index.js': 'sp', 'node_modules/.bin/tool': 'tool',
    'node_modules/.cache/old': 'c', 'node_modules/.vite/old': 'v', 'node_modules/.tmp/old': 't', 'node_modules/.package-lock.json': '{}',
    'packages/app/node_modules/dep/index.js': 'dep', 'packages/app/node_modules/.cache/old': 'c' });
  return { from, to: path.join(work, 'src'), values: { '<작업 폴더>': work, '<소스>': from } };
}

test('bundlers.md 9절: 사본에서 캐시와 생성 파일을 써도 원본이 그대로', (t) => {
  const { from, to, values } = copyRig(t);
  const link = (target, name) => fs.symlinkSync(target, path.join(from, name), 'junction');
  link(path.join(from, 'shared'), 'src/linked');
  link(from, 'src/up');
  link(path.join(from, '없는 폴더'), 'src/broken');
  link(path.join(from, '없는 패키지'), 'node_modules/gone');
  const before = tree(from);
  const r = runDoc(COPY[0], values);
  assert.strictEqual(r.status, 0, r.stderr);
  ['up', 'broken'].forEach((n) => assert.ok(r.stdout.includes('복사 안 함: ' + path.join(from, 'src', n)), r.stdout));
  // 빌드 도구가 쓰는 자리
  writeTree(to, { 'node_modules/.cache/new': '1', 'node_modules/.cache/old': '1', 'node_modules/.vite/new': '1', 'node_modules/.vite-temp/new': '1',
    'node_modules/.tmp/new': '1', 'packages/app/node_modules/.cache/new': '1', 'src/linked/gen.js': '1', 'src/a.js': '1' });
  assert.deepStrictEqual(tree(from), before);
  const text = (name) => fs.readFileSync(path.join(to, name), 'utf8');
  assert.deepStrictEqual(['node_modules/pkg/index.js', 'node_modules/@s/p/index.js', 'node_modules/.bin/tool', 'packages/app/node_modules/dep/index.js',
    'src/linked/s.js', 'packages/app/p.js'].map(text), ['pkg', 'sp', 'tool', 'dep', 's', 'p']);
  assert.ok(fs.lstatSync(path.join(to, 'node_modules/pkg')).isSymbolicLink());
  assert.ok(!fs.existsSync(path.join(to, '.git')));
});

test('bundlers.md 9절: copy 는 node_modules 도 복사해 패키지 안에 써도 원본이 그대로', (t) => {
  const { from, to, values } = copyRig(t);
  const before = tree(from);
  const r = runDoc(COPY[1], values);
  assert.strictEqual(r.status, 0, r.stderr);
  writeTree(to, { 'node_modules/pkg/index.js': '1', 'node_modules/@s/p/new': '1', 'node_modules/.bin/new': '1', 'packages/app/node_modules/dep/index.js': '1' });
  assert.deepStrictEqual(tree(from), before);
});

test('bundlers.md 9절: 사본이 소스 안이어도 끝나고, 있는 사본은 종료 1. node_modules 없는 소스는 copy 로만 됨', (t) => {
  const { from, values } = copyRig(t);
  const inner = path.join(from, 'work');
  fs.mkdirSync(inner);
  fs.copyFileSync(path.join(values['<작업 폴더>'], 'copy-src.mjs'), path.join(inner, 'copy-src.mjs'));
  const at = Object.assign({}, values, { '<작업 폴더>': inner });
  assert.strictEqual(runDoc(COPY[0], at).status, 0);
  assert.ok(fs.existsSync(path.join(inner, 'src/src/a.js')) && !fs.existsSync(path.join(inner, 'src/work/src')));
  assert.strictEqual(runDoc(COPY[0], at).status, 1);
  fs.rmSync(path.join(from, 'node_modules'), { recursive: true });
  const r = runDoc(COPY[0], values);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /원본에 node_modules 가 없음/);
  assert.ok(!fs.existsSync(path.join(values['<작업 폴더>'], 'src')));
  assert.strictEqual(runDoc(COPY[1], values).status, 0);
  assert.ok(fs.existsSync(path.join(values['<작업 폴더>'], 'src/src/a.js')));
});

// 여러 패키지를 묶은 저장소. target(링크 자리, 가리키는 폴더)이 링크에 적을 글. Windows 의 junction 은 늘 절대 경로가 됨
function workspaceRig(t, target) {
  const { from, to, values } = copyRig(t);
  const link = (name, dir) => {
    const [at, real] = [path.join(from, name), path.join(from, dir)];
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.symlinkSync(target(at, real), at, 'junction');
  };
  // tool.js 는 자기 폴더에 gen.js 를 만듦
  writeTree(from, { 'packages/ui/package.json': '{"name":"@org/ui","main":"i.js"}', 'packages/ui/i.js': 'ORIG', 'packages/app/package.json': '{}',
    'packages/ui/tool.js': 'require("fs").writeFileSync(require("path").join(__dirname, "gen.js"), "1");',
    'node_modules/@org/real/index.js': 'real', 'node_modules/.store/ext@1/node_modules/ext/index.js': 'ext' });
  link('node_modules/@org/ui', 'packages/ui');
  link('node_modules/ui', 'packages/ui');
  link('packages/app/node_modules/@org/ui', 'packages/ui');
  link('packages/app/node_modules/ext', 'node_modules/.store/ext@1/node_modules/ext');
  // .bin: npm 은 Windows 에서 상대 경로를 부르는 파일을, 다른 OS 에서 링크를 둠
  const bin = path.join(from, 'node_modules/.bin/ui-tool');
  if (process.platform === 'win32') fs.writeFileSync(bin, 'require("../@org/ui/tool.js");');
  else fs.symlinkSync(target(bin, path.join(from, 'packages/ui/tool.js')), bin);
  return { from, to, values };
}
const LINK_TEXT = { '상대 링크': (at, real) => path.relative(path.dirname(at), real), '절대 링크': (at, real) => real };
const UI_SPOTS = ['node_modules/@org/ui', 'node_modules/ui', 'packages/app/node_modules/@org/ui'];

Object.entries(LINK_TEXT).forEach(([kind, target]) => ['링크', 'copy'].forEach((way, i) => {
  test('bundlers.md 9절: 묶은 저장소(' + kind + ', ' + way + ' 방식)의 옆 패키지는 사본에서 읽고, 거기에 써도 원본이 그대로', (t) => {
    const { from, to, values } = workspaceRig(t, target);
    const before = tree(from);
    const r = runDoc(COPY[i], values);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /소스 밖/);
    const [real, home] = [(name) => fs.realpathSync(path.join(to, name)), fs.realpathSync(to)];
    UI_SPOTS.forEach((name) => assert.strictEqual(real(name), path.join(home, 'packages', 'ui'), name));
    // 옆 패키지를 고치면 앱이 읽는 자리에 보임
    fs.writeFileSync(path.join(to, 'packages/ui/i.js'), 'EDITED');
    const used = createRequire(path.join(to, 'packages/app/p.js')).resolve('@org/ui');
    assert.strictEqual(fs.readFileSync(used, 'utf8'), 'EDITED');
    // 받아 온 패키지가 부르는 옆 패키지는 copy 에서만 사본. 링크 방식은 원본(문서의 안내)
    const outer = createRequire(path.join(real('node_modules/pkg'), 'index.js')).resolve('@org/ui');
    assert.strictEqual(fs.readFileSync(outer, 'utf8'), way === 'copy' ? 'EDITED' : 'ORIG');
    // 링크를 지나서 쓰기, .bin 의 도구가 자기 패키지에 쓰기, @ 폴더에 새 패키지 쓰기
    UI_SPOTS.forEach((name, n) => fs.writeFileSync(path.join(to, name, 'new' + n), '1'));
    const run = spawnSync(process.execPath, [path.join(to, 'node_modules/.bin/ui-tool')], { encoding: 'utf8' });
    assert.strictEqual(run.status, 0, run.stderr);
    assert.ok(fs.existsSync(path.join(to, 'packages/ui/gen.js')));
    writeTree(to, { 'node_modules/@org/new/index.js': '1', 'node_modules/.bin/new': '1' });
    const ext = 'packages/app/node_modules/ext/index.js';
    assert.deepStrictEqual([ext, 'node_modules/@org/real/index.js'].map((name) => fs.readFileSync(path.join(to, name), 'utf8')), ['ext', 'real']);
    if (way === 'copy') writeTree(to, { [ext]: '1', 'node_modules/@org/real/index.js': '1' });
    assert.deepStrictEqual(tree(from), before);
  });
}));

test('bundlers.md 9절: 패키지 하나만 소스로 주면 옆 패키지가 소스 밖이라고 알림. node_modules 가 밖을 가리키는 링크여도 copy 는 원본에 쓰지 않음', (t) => {
  const { from, values } = workspaceRig(t, LINK_TEXT['상대 링크']);
  const app = path.join(from, 'packages/app');
  const r = runDoc(COPY[0], { ...values, '<소스>': app });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(r.stdout.trim().split('\n'), ['소스 밖을 가리킴: ' + path.join(app, 'node_modules', '@org', 'ui')]);
  // 다른 폴더의 node_modules 를 링크한 소스
  const two = path.join(path.dirname(from), '둘째 소스');
  writeTree(two, { 'a.js': 'a' });
  fs.symlinkSync(path.join(from, 'node_modules/.store/ext@1/node_modules'), path.join(two, 'node_modules'), 'junction');
  fs.symlinkSync(path.join(from, 'node_modules/.store/ext@1/node_modules/ext'), path.join(from, 'node_modules/.store/ext@1/node_modules/again'), 'junction');
  const before = tree(from);
  const to = path.join(values['<작업 폴더>'], 'two', 'src');
  const c = runDoc(COPY[1].replace('"<작업 폴더>/src"', '"' + to + '"'), { ...values, '<소스>': two });
  assert.strictEqual(c.status, 0, c.stderr);
  assert.strictEqual(c.stdout, '');
  writeTree(to, { 'node_modules/again/index.js': '1' });
  assert.strictEqual(fs.readFileSync(path.join(to, 'node_modules/ext/index.js'), 'utf8'), '1');
  assert.deepStrictEqual(tree(from), before);
});

// 가짜 vite: 설정을 읽고 병합하고 플러그인의 config 를 차례로 부르는 데까지 진짜와 같음. VITE8 이면 rollupOptions 가 rolldownOptions 의 다른 이름
const FAKE_VITE = `import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const obj = (v) => Object.prototype.toString.call(v) === '[object Object]';
function alias(build) {
  build.rolldownOptions = build.rolldownOptions || build.rollupOptions;
  Object.defineProperty(build, 'rollupOptions', { get: () => build.rolldownOptions, set: (v) => { build.rolldownOptions = v; }, configurable: true, enumerable: true });
}
export const defineConfig = (c) => c;
export function mergeConfig(a, b, at = '') {
  const out = { ...a };
  if (at === 'build' && process.env.VITE8) alias(out);
  for (const key in b) {
    if (Array.isArray(out[key]) || Array.isArray(b[key])) out[key] = [].concat(out[key] ?? [], b[key]);
    else out[key] = obj(out[key]) && obj(b[key]) ? mergeConfig(out[key], b[key], key) : b[key];
  }
  return out;
}
export async function build({ configFile }) {
  const make = (await import(pathToFileURL(configFile))).default;
  let config = await make({ command: 'build', mode: 'production' });
  const order = (p) => (p.enforce === 'post' ? 1 : 0);
  for (const p of [...(config.plugins || [])].sort((x, y) => order(x) - order(y))) {
    const more = p.config && await p.config(config, {});
    if (more) config = mergeConfig(config, more);
  }
  fs.appendFileSync('calls.jsonl', JSON.stringify({ build: config.build, base: config.base, cacheDir: config.cacheDir, define: config.define }) + '\\n');
}
`;
function viteCalls(t, orig, pages, env) {
  const src = path.join(workDir(t), 'src');
  writeTree(src, { 'package.json': '{"type":"module"}', 'vite.config.js': orig, 'vite.single.config.js': snippet('vite.single.config.js'),
    'build-pages.mjs': snippet('build-pages.mjs'), 'dist-single/old.html': '', 'node_modules/vite/index.js': FAKE_VITE,
    'node_modules/vite/package.json': '{"name":"vite","type":"module","exports":"./index.js"}' });
  // 다른 폴더에서 불러도 사본 뿌리에서 빌드함
  const r = spawnSync(process.execPath, [path.join(src, 'build-pages.mjs'), ...pages], { encoding: 'utf8', cwd: path.dirname(src), env: Object.assign({}, process.env, env) });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(path.join(src, 'dist-single')));
  return { src, calls: fs.readFileSync(path.join(src, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) };
}

test('bundlers.md 3절: 기존 설정이 청크를 어떻게 나누든 출력은 inlineDynamicImports 하나', (t) => {
  const chunk = '{ manualChunks: { v: ["a"] }, codeSplitting: true, dir: "/tmp/x" }';
  const cases = [
    ['{ define: { X: 1 }, build: { rollupOptions: { input: ["a.html", "b.html"], output: ' + chunk + ' } } }', {}],
    ['{ define: { X: 1 }, build: { rollupOptions: { output: ' + chunk + ' } } }', { VITE8: '1' }],
    ['{ define: { X: 1 }, build: { rolldownOptions: { output: ' + chunk + ' } } }', { VITE8: '1' }],
    ['async () => ({ define: { X: 1 }, build: { rollupOptions: { output: [' + chunk + ', {}] } } })', {}],
    ['Promise.resolve({ define: { X: 1 }, root: "client" })', {}],
    ['{ define: { X: 1 }, plugins: [{ config: () => ({ build: { rollupOptions: { output: ' + chunk + ' } } }) }] }', {}],
  ];
  cases.forEach(([orig, env]) => {
    const { src, calls } = viteCalls(t, 'export default ' + orig + ';\n', ['index.html', 'sub/admin.html'], env);
    calls.forEach((c, i) => {
      const { rollupOptions, rolldownOptions, ...build } = c.build;
      assert.deepStrictEqual(rollupOptions, { input: path.join(src, ['index.html', 'sub/admin.html'][i]), output: { inlineDynamicImports: true } }, orig);
      if (env.VITE8) assert.deepStrictEqual(rolldownOptions, rollupOptions, orig);
      assert.deepStrictEqual(build, { outDir: path.join(src, 'dist-single'), emptyOutDir: false, cssCodeSplit: false, cssMinify: false });
      assert.deepStrictEqual([c.base, c.cacheDir, c.define], ['./', '.vite-single-cache', { X: 1 }], orig);
    });
    assert.strictEqual(calls.length, 2);
  });
});

test('bundlers.md 4절: 자원 주소는 auto 이고 청크를 나누는 설정을 끔', (t) => {
  const dir = workDir(t);
  writeTree(dir, { 'webpack.config.js': snippet('webpack.config.js'), 'package.json': '{}',
    'node_modules/webpack/index.js': 'exports.optimize = { LimitChunkCountPlugin: class { constructor(o) { this.o = o; } } };' });
  const r = spawnSync(process.execPath, ['-p', 'JSON.stringify(require("./webpack.config.js"))'], { cwd: dir, encoding: 'utf8' });
  assert.deepStrictEqual(JSON.parse(r.stdout), { output: { publicPath: 'auto' }, optimization: { splitChunks: false, runtimeChunk: false }, plugins: [{ o: { maxChunks: 1 } }] });
});

// 가짜 react-scripts, webpack, craco. 빌드는 webpack 이 받은 설정을 got.json 에 적음
const FAKE_CRA = {
  'node_modules/react-scripts/package.json': '{"name":"react-scripts"}',
  'node_modules/react-scripts/node_modules/webpack/index.js': `const fs = require('fs');
module.exports = (config, done) => { require('crypto').createHash('md4').update('x').digest('hex'); fs.writeFileSync('got.json', JSON.stringify({ config,
  minimizer: config.optimization.minimizer.map((m) => m.constructor.name), env: [process.env.PUBLIC_URL, process.env.BUILD_PATH, process.env.SKIP_PREFLIGHT_CHECK], craco: global.craco })); done(); };
module.exports.optimize = { LimitChunkCountPlugin: class { constructor(o) { this.o = o; } } };`,
  'node_modules/react-scripts/scripts/build.js': `const webpack = require('webpack');
class OptimizeCssAssetsWebpackPlugin {} class CssMinimizerPlugin {} class TerserPlugin {}
webpack({ output: { filename: '[name].[contenthash:8].js', chunkFilename: '[name].[contenthash:8].chunk.js', path: '/out' }, plugins: [{ kept: 1 }],
  optimization: { splitChunks: { chunks: 'all' }, runtimeChunk: { name: 'r' }, minimizer: [new TerserPlugin(), new OptimizeCssAssetsWebpackPlugin(), new CssMinimizerPlugin()] } }, () => console.log('done'));`
};
const FAKE_CRACO = "global.craco = true; require('react-scripts/scripts/build.js');";

test('bundlers.md 5절: react-scripts, craco, eject 어느 쪽이든 webpack 이 받는 설정은 청크 하나이고 설치할 것이 없음', (t) => {
  const command = blocks(section(BUNDLERS, '## 5. '), 'bash')[0];
  const craco = (bin, script) => ({ 'node_modules/@craco/craco/package.json': JSON.stringify({ bin: { craco: bin } }), ['node_modules/@craco/craco/' + script]: FAKE_CRACO });
  // eject 한 앱: react-scripts 가 없고 webpack 이 바로 node_modules 에 있음
  const ejected = { 'scripts/build.js': FAKE_CRA['node_modules/react-scripts/scripts/build.js'], 'config/webpack.config.js': '',
    'node_modules/webpack/index.js': FAKE_CRA['node_modules/react-scripts/node_modules/webpack/index.js'] };
  [['react-scripts build', FAKE_CRA, undefined], ['craco build', { ...FAKE_CRA, ...craco('./bin/craco.js', 'scripts/build.js') }, true],
    ['craco build', { ...FAKE_CRA, ...craco('./dist/bin/craco.js', 'dist/scripts/build.js') }, true], ['node scripts/build.js', ejected, undefined]].forEach(([script, files, on]) => {
    const work = workDir(t);
    const src = path.join(work, 'src');
    writeTree(src, Object.assign({ 'package.json': JSON.stringify({ scripts: { build: script } }), 'build-cra.mjs': snippet('build-cra.mjs') }, files));
    const r = runDoc(command, { '<작업 폴더>': work });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /done/);
    const got = JSON.parse(fs.readFileSync(path.join(src, 'got.json'), 'utf8'));
    assert.deepStrictEqual(got.config.output, { filename: 'static/js/[name].js', chunkFilename: 'static/js/[name].chunk.js', path: '/out', publicPath: './' });
    assert.deepStrictEqual([got.config.optimization.splitChunks, got.config.optimization.runtimeChunk], [false, false]);
    assert.deepStrictEqual(got.config.plugins, [{ kept: 1 }, { o: { maxChunks: 1 } }]);
    assert.deepStrictEqual([got.minimizer, got.env, got.craco], [['TerserPlugin'], ['.', 'build', 'true'], on]);
  });
});

// 가짜 @vue/cli-service: 읽은 설정의 chainWebpack, configureWebpack 을 차례로 부르고 플러그인을 적용한 뒤의 값을 got.json 에 적음
const FAKE_VUE = {
  'node_modules/@vue/cli-service/package.json': '{"name":"@vue/cli-service","main":"lib/Service.js"}',
  'node_modules/@vue/cli-service/node_modules/webpack/index.js': `exports.optimize = { LimitChunkCountPlugin: class { constructor(o) { this.o = o; } apply(c) { c.limit = this.o; } } };`,
  'node_modules/@vue/cli-service/lib/Service.js': `const fs = require('fs'), path = require('path');
class CssMinimizerPlugin {} class TerserPlugin {}
module.exports = class Service {
  constructor(context) { this.context = context; }
  loadUserOptions() { return require(path.join(this.context, 'vue.config.js')); }
  async run(name, args) {
    require('crypto').createHash('md4').update('x').digest('hex');
    const { chainWebpack, configureWebpack, ...options } = (await this.loadUserOptions()) || {};
    const plugins = new Map([['html', {}], ['optimize-css', {}]]);
    chainWebpack({ plugins, plugin: (n) => ({ use: (p) => plugins.set(n, p) }) });
    const compiler = { options: { optimization: { splitChunks: { chunks: 'all' }, minimizer: [new TerserPlugin(), new CssMinimizerPlugin()] } } };
    if (configureWebpack) configureWebpack(compiler.options);
    plugins.forEach((p) => p.apply && p.apply(compiler));
    const { optimization } = compiler.options;
    fs.writeFileSync('got.json', JSON.stringify({ name, args, options, plugins: [...plugins.keys()], limit: compiler.limit, optimization: { ...optimization, minimizer: optimization.minimizer.map((m) => m.constructor.name) } }));
    if (options.fail) throw new Error('빌드 실패');
  }
};`,
};
function vueBuild(t, config) {
  const work = workDir(t);
  writeTree(path.join(work, 'src'), { 'package.json': '{}', 'vue.config.js': config, 'build-vue.mjs': snippet('build-vue.mjs'), ...FAKE_VUE });
  const r = runDoc(blocks(section(BUNDLERS, '## 6. '), 'bash')[0], { '<작업 폴더>': work });
  return { r, got: JSON.parse(fs.readFileSync(path.join(work, 'src/got.json'), 'utf8')) };
}

test('bundlers.md 6절: 기존 Vue CLI 설정은 남고 webpack 이 받는 설정은 청크 하나. 빌드가 실패하면 종료 1', (t) => {
  const own = `{ lintOnSave: false, publicPath: '/app/', css: { extract: false, loaderOptions: { a: 1 } }, chainWebpack: (c) => c.plugin('mine').use({}), configureWebpack: (c) => { c.optimization.runtimeChunk = 'single'; } }`;
  [[own, true], ['Promise.resolve(' + own + ')', true], ['undefined', false]].forEach(([config, mine]) => {
    const { r, got } = vueBuild(t, 'module.exports = ' + config + ';');
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual([got.name, got.args.module], ['build', false]);
    assert.deepStrictEqual(got.options, { ...(mine ? { lintOnSave: false } : {}), publicPath: './', outputDir: 'dist-single', filenameHashing: false,
      css: { ...(mine ? { loaderOptions: { a: 1 } } : {}), extract: true } });
    assert.deepStrictEqual([got.plugins, got.limit], [['html', ...(mine ? ['mine'] : []), 'single'], { maxChunks: 1 }]);
    assert.deepStrictEqual(got.optimization, { splitChunks: false, runtimeChunk: false, minimizer: ['TerserPlugin'] });
  });
  assert.strictEqual(vueBuild(t, 'module.exports = { fail: true };').r.status, 1);
});

// 가짜 Angular: ng 는 받은 인자를 적고 빌더의 출력 꼴(진입 script 2개와 지연 청크)을 만듦. esbuild 는 받은 값을 적음
const FAKE_NG = {
  'node_modules/@angular/cli/package.json': '{"name":"@angular/cli"}',
  'node_modules/@angular/cli/bin/ng.js': `const fs = require('fs');
const [command, name, , configs] = process.argv.slice(2);
const build = JSON.parse(fs.readFileSync('angular.json', 'utf8')).projects[name].architect.build;
fs.writeFileSync('ng.json', JSON.stringify({ command, name, configs, single: build.configurations.single, kept: build.configurations.production, analytics: process.env.NG_CLI_ANALYTICS }));
if (fs.existsSync('fail')) process.exit(3);
fs.mkdirSync('dist-single');
['main.js', 'polyfills.js', 'chunk-A.js', 'scripts.js'].forEach((f) => fs.writeFileSync('dist-single/' + f, ''));
fs.writeFileSync('dist-single/index.html', '<head><link rel="modulepreload" href="chunk-A.js"></head><script src="polyfills.js" type="module"></script><script src="scripts.js" defer></script><script src="main.js" type="module"></script>');`,
  'node_modules/@angular/build/package.json': '{"name":"@angular/build"}',
  'node_modules/@angular/build/node_modules/esbuild/index.js': `const fs = require('fs');
exports.buildSync = (o) => { fs.writeFileSync('esbuild.json', JSON.stringify(o)); fs.writeFileSync(o.outfile, 'one');
  return { metafile: { inputs: { '<stdin>': {}, 'dist-single/main.js': {}, 'dist-single/polyfills.js': {}, 'dist-single/chunk-A.js': {} } } }; };`,
};
function ngBuild(t, builder, more, extra) {
  const work = workDir(t);
  const src = path.join(work, 'src');
  const build = { builder, configurations: { production: { outputHashing: 'all' } }, defaultConfiguration: 'production' };
  writeTree(src, { 'angular.json': JSON.stringify({ projects: { shop: { architect: { build } }, admin: { architect: { build } } } }), 'package.json': '{}',
    'build-ng.mjs': snippet('build-ng.mjs'), ...FAKE_NG, ...more });
  const r = runDoc(blocks(section(BUNDLERS, '## 7. '), 'bash')[0].trimEnd() + (extra || ''), { '<작업 폴더>': work });
  const json = (f) => JSON.parse(fs.readFileSync(path.join(src, f), 'utf8'));
  return { r, src, json, files: () => fs.readdirSync(path.join(src, 'dist-single')).sort() };
}

test('bundlers.md 7절: Angular 의 진입 script 와 청크가 파일 하나가 되고, browser 빌더의 출력은 그대로. 빌드가 실패하면 종료 1', (t) => {
  const a = ngBuild(t, '@angular/build:application');
  assert.strictEqual(a.r.status, 0, a.r.stderr);
  const ng = a.json('ng.json');
  assert.deepStrictEqual([ng.command, ng.name, ng.configs, ng.analytics, ng.kept], ['build', 'shop', 'production,single', 'false', { outputHashing: 'all' }]);
  assert.deepStrictEqual(ng.single, { outputPath: { base: 'dist-single', browser: '' }, baseHref: './', outputHashing: 'none', budgets: [],
    optimization: { scripts: true, styles: { minify: false, inlineCritical: false }, fonts: false } });
  assert.deepStrictEqual(a.files(), ['index.html', 'scripts.js', 'single.js']);
  assert.strictEqual(fs.readFileSync(path.join(a.src, 'dist-single/index.html'), 'utf8'), '<head></head><script src="scripts.js" defer></script><script src="single.js" type="module"></script>');
  const { stdin, bundle, format, splitting } = a.json('esbuild.json');
  assert.deepStrictEqual([stdin.contents, bundle, format, splitting], ['import "./polyfills.js";\nimport "./main.js";', true, 'esm', undefined]);
  const b = ngBuild(t, '@angular-devkit/build-angular:browser', {}, ' admin');
  assert.strictEqual(b.r.status, 0, b.r.stderr);
  assert.deepStrictEqual([b.json('ng.json').name, b.json('ng.json').single.outputPath, b.files().length], ['admin', 'dist-single', 5]);
  // browser 빌더는 뒤에 멈출 줄이 없어, 빌드의 종료 코드를 넘기는 줄만이 실패를 알림
  ['@angular/build:application', '@angular-devkit/build-angular:browser'].forEach((builder) =>
    assert.strictEqual(ngBuild(t, builder, { fail: '' }).r.status, 1, builder));
});

test('확인하지 않은 것을 지원 목록에 두지 않음: bundlers.md 와 limits.md', () => {
  [BUNDLERS, DOCS['limits.md']].forEach((text) => {
    text.split('\n').forEach((line) => assert.doesNotMatch(line, /미확인|확인 못 함|시험하지 않음/));
  });
});

test('여러 청크 빌드의 범위가 문서끼리 같음: 상대 import 청크만 다시 빌드하고 webpack 의 script 청크는 그대로 씀', () => {
  const lines = [['SKILL.md', '## 쓰지 않음'], ['SKILL.md', '### 1단계.'], ['limits.md', '## 6. ']]
    .flatMap(([name, start]) => section(DOCS[name], start).split('\n').filter((l) => /^\| .*여러 청크/.test(l)));
  assert.strictEqual(lines.length, 3);
  lines.forEach((l) => assert.match(l, /상대 `import`.*webpack.*script 청크.*bundlers\.md.*1절/, l));
  assert.match(section(BUNDLERS, '## 1. '), /webpack 이 script 태그로 부르는 청크는 여럿이어도/);
});
