/* 문서와 도구가 같은 말을 하는지 견줌: 명령, 인자, 자료의 필드, 문턱, 링크, 지킬 문장. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { KIT, ROLES } from './check.mjs';
import { CODE, HERE, OLDEST_NODE, readJson } from './common.mjs';
import { OLDEST, deviceOf } from './ffmpeg.mjs';
import { SHAPE_GAP } from './inspect.mjs';
import { preload, run, temp } from './lab.test.mjs';
import { LIMITS } from './measure.mjs';
import { BASES, PROOF } from './proof.mjs';
import { serviceNames } from './spec.mjs';
import { FIELDS, readEdits } from './timeline.mjs';
import { COMMANDS } from './vbg.mjs';

const SKILL = path.join(HERE, '..', 'SKILL.md');
const docs = { 'SKILL.md': fs.readFileSync(SKILL, 'utf8') };
for (const f of fs.readdirSync(HERE).filter((x) => x.endsWith('.md'))) docs[f] = fs.readFileSync(path.join(HERE, f), 'utf8');

const same = (got, want, what) => assert.deepEqual([...got].sort(), [...want].sort(), what);
const ticks = (text) => [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
/** 제목이 head 로 시작하는 절의 표를 [칸, 칸, ...] 의 목록으로. 절은 다음 제목에서 끝남. */
function rows(doc, head) {
  const at = docs[doc].split('\n').findIndex((l) => /^#+ /.test(l) && l.replace(/^#+ /, '').startsWith(head));
  assert.ok(at >= 0, `${doc} 에 "${head}" 절이 없음`);
  const rest = docs[doc].split('\n').slice(at + 1);
  const end = rest.findIndex((l) => /^#+ /.test(l));
  return rest.slice(0, end < 0 ? undefined : end).filter((l) => /^\|(?!-)/.test(l)).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
}
const names = (list) => list.flatMap((r) => ticks(r[0]));

test('명령과 인자: SKILL.md 의 표와 도구가 같음', () => {
  const told = {};
  for (const line of names(rows('SKILL.md', '명령'))) {
    const args = [...line.matchAll(/--([a-z]+)/g)].map((m) => m[1]);
    const name = line.split(' ')[0];
    told[name] = new Set([...(told[name] ?? []), ...args]);
  }
  same(Object.keys(told), Object.keys(COMMANDS), '명령');
  for (const [name, args] of Object.entries(told)) same(args, Object.keys(COMMANDS[name].args), `${name} 의 인자`);
});

test('명령과 인자: 다른 곳에 적은 것도 모두 있는 것임', () => {
  for (const [doc, text] of Object.entries(docs)) {
    for (const span of ticks(text)) {
      const [name, ...rest] = span.split(' ');
      if (!Object.hasOwn(COMMANDS, name)) continue;
      for (const [, arg] of rest.join(' ').matchAll(/--([a-z]+)/g)) assert.ok(arg in COMMANDS[name].args, `${doc}: ${span}`);
    }
  }
});

test('종료 코드: SKILL.md 의 문장에 모두 있음', () => {
  const line = docs['SKILL.md'].split('\n').find((l) => l.startsWith('- 종료 코드:'));
  same([...line.matchAll(/(?:: |, )(\d) /g)].map((m) => Number(m[1])), Object.values(CODE));
});

test('edits.json 의 필드: edit.md 의 표와 도구가 같음', () => {
  const heads = { segments: '구간(`segments`)', cover: '덮기(`cover`)', text: '글자(`text`)', narration: '해설(`narration`)', music: '음악(`music`)', output: '출력(`output`)' };
  same(Object.keys(heads), Object.keys(FIELDS));
  for (const [kind, head] of Object.entries(heads)) same(names(rows('edit.md', head)), Object.keys(FIELDS[kind]), kind);
});

test('edits.json 의 보기는 도구가 읽을 수 있음', (t) => {
  const dir = temp(t);
  fs.writeFileSync(path.join(dir, 'edits.json'), /```json\n([\s\S]*?)```/.exec(docs['edit.md'])[1]);
  assert.equal(readEdits(dir).segments.length, 2);
});

test('kit.json 의 필드: prompts.md 의 표와 도구가 같음', () => {
  same(names(rows('prompts.md', '`kit.json` 의 필드')), KIT.kit, 'kit');
  same(names(rows('prompts.md', '붙일 그림의 필드')), KIT.picture, '붙일 그림');
  same(names(rows('prompts.md', '고치는 글')), KIT.fix, '고치는 글');
  const where = { images: '그림', clips: '영상', voices: '해설', music: '음악' };
  const items = rows('prompts.md', '항목의 필드').slice(1);
  for (const [kind, word] of Object.entries(where)) same(items.filter((r) => r[1] === '모두' || r[1].split(', ').includes(word)).flatMap((r) => ticks(r[0])), KIT[kind], kind);
  const role = rows('prompts.md', '붙일 그림의 필드').find((r) => r[0] === '`role`')[1];
  same(ticks(role), ROLES, 'role');
});

test('규격 파일의 필드: services.md 의 표와 빈 틀이 같음', () => {
  const blank = readJson(path.join(HERE, 'services', 'blank.json'));
  const told = names([...rows('services.md', '규격 파일의 필드'), ...rows('services.md', '근거의 필드')]);
  same(told, [...Object.keys(blank), 'rows', ...Object.keys(blank.rows[0]), ...PROOF]); // rows 는 두 표에 한 번씩 나옴
  same(names(rows('services.md', '근거의 종류').slice(1)), Object.keys(BASES), 'basis');
  for (const [basis, must] of Object.entries(BASES)) same(ticks(rows('services.md', '근거의 종류').find((r) => r[0] === `\`${basis}\``)[2]), must, `${basis} 와 함께 적는 것`);
  for (const name of serviceNames()) { const spec = readJson(path.join(HERE, 'services', `${name}.json`)); same(Object.keys(spec), Object.keys(blank), name); for (const r of spec.rows) same(Object.keys(r), Object.keys(blank.rows[0]), name); }
  same(ticks(docs['SKILL.md'].split('\n').find((l) => l.includes('`init --dir'))).slice(1), serviceNames(), '규격 이름');
});

test('서비스 문서: 근거 없는 말을 남기지 않고, 다시 볼 주소와 못 열 때의 말이 있음', () => {
  const kept = { ...docs, ...Object.fromEntries(serviceNames().map((n) => [`${n}.json`, fs.readFileSync(path.join(HERE, 'services', `${n}.json`), 'utf8')])) };
  for (const [name, text] of Object.entries(kept)) assert.doesNotMatch(text, /확인 못 함|미확인/, name);
  for (const doc of ['SKILL.md', 'services.md']) assert.match(docs[doc], /규격 기준일의 값이고 다시 확인하지 못함/, `${doc}: 주소를 못 열 때 할 말`);
  assert.match(docs['SKILL.md'], /`page` 가 낸 `\[보낼 글\]` 과 `\[보낼 글 끝\]` 사이를 글자 그대로 [^\n]*마지막 답으로 보낸다\. `serve` 를 띄우지 않았어도 보낸다/);
  assert.match(docs['services.md'], /그 문장을 읽지 못했으면 확인했다고 말하지 않고 `checked` 도 바꾸지 않는다/);
  for (const n of serviceNames()) for (const { url } of JSON.parse(kept[`${n}.json`]).recheck) assert.ok(docs['services.md'].includes(url), url);
  assert.match(docs['SKILL.md'], /첫 조각을 보내기 전에 .*길이, 비율, 그림 수/);
});

test('앞머리의 Stop 훅: 플러그인의 reply-check.mjs 를 이 도구의 이름으로 부름', () => {
  const head = docs['SKILL.md'].split('\n---\n')[0];
  assert.match(head, /\nhooks:\n  Stop:\n    - hooks:\n        - type: command\n          command: 'node "\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/run\.cjs" "\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/reply-check\.mjs" vbg\.mjs'\n          timeout: 10$/);
  assert.ok(fs.existsSync(path.join(HERE, 'vbg.mjs')));
});

test('전달: merge 가 낸 보낼 글을 그대로 보내고, 완성본의 시각은 그 글의 것만 말함', () => {
  const part = docs['SKILL.md'].split('### 7. 전달')[1].split('\n## ')[0];
  assert.match(part, /`\[보낼 글\]` 과 `\[보낼 글 끝\]` 사이를 글자 그대로 마지막 답으로 보낸다/);
  assert.match(part, /완성본의 시각[^\n]*이 글에 적힌 것만 말한다\. 뒤의 물음에도 이 글에서 옮긴다/);
  assert.match(part, /도구는 소리의 크기만 잰다\. 소리가 무엇인지, 무엇이 없는지 말하지 않는다/);
});

test('지원 범위: limits.md 의 가장 낮은 판이 도구의 상수와 같음', () => {
  const told = Object.fromEntries(rows('limits.md', '지원 범위').slice(1).map((r) => [r[0], r.slice(1)]));
  const where = { Linux: 'linux', Windows: 'win32', macOS: 'darwin' };
  same(Object.keys(told), Object.keys(where));
  for (const [name, os] of Object.entries(where)) {
    const [chip, node, ffmpeg] = told[name];
    assert.equal(node, `${OLDEST_NODE[os].join('.')} 이상`, name);
    assert.equal(ffmpeg, `${OLDEST[os].join('.')} 이상`, name);
    assert.match(chip, /^x64/, name);
    assert.ok(deviceOf(os, 'x64', '').ok, name);
    assert.equal(/arm64/.test(chip), deviceOf(os, 'arm64', '').ok, `${name}: 표의 arm64 가 도구와 같음`);
  }
  const need = docs['SKILL.md'].split('\n').find((l) => l.startsWith('- 필요한 것:'));
  for (const v of [`Node ${OLDEST_NODE.linux.join('.')} 이상`, `ffmpeg 는 Linux ${OLDEST.linux.join('.')} 이상`, `Windows 와 macOS ${OLDEST.win32.join('.')} 이상`, `macOS 는 ${OLDEST_NODE.darwin.join('.')} 이상`]) assert.ok(need.includes(v), v);
});

test('지원 범위: 돌려 본 판은 가장 낮은 판보다 낮지 않음', () => {
  const low = { Linux: 'linux', Windows: 'win32', macOS: 'darwin' };
  for (const [name, node, ffmpeg] of rows('limits.md', '돌려 본 판').slice(1)) {
    const os = low[name.split(' ')[0]];
    for (const [list, least] of [[node, OLDEST_NODE[os]], [ffmpeg, OLDEST[os]]]) {
      const seen = list.split(', ').map((v) => v.split('.').map(Number));
      for (const [a, b] of seen) assert.ok(a > least[0] || (a === least[0] && b >= least[1]), `${name}: ${a}.${b}`);
      assert.ok(seen.some(([a, b]) => a === least[0] && b === least[1]), `${name}: 가장 낮은 판 ${least.join('.')} 을 돌려야 함`);
    }
  }
});

test('지원 범위: 돌려 보지 않은 것을 적어 두고 넘기지 않음', () => {
  const [skill, here] = [path.dirname(SKILL), fs.readdirSync(HERE, { recursive: true, withFileTypes: true })];
  const files = [SKILL, ...here.filter((e) => e.isFile() && !e.name.endsWith('.test.mjs')).map((e) => path.join(e.parentPath ?? e.path, e.name))];
  assert.ok(files.length > 25, `${files.length}`);
  for (const f of files) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /돌려 보지 않|확인하지 못한 것|실제로 만들어 보지|확인 못 함|미확인|not run for real/, path.relative(skill, f));
});

test('넘김: 다른 영상 스킬의 이름과 쓰는 곳이 있음', () => {
  const [, head, body] = docs['SKILL.md'].split(/^---$/m);
  const last = body.slice(body.indexOf('## 쓰지 않을 때'));
  for (const name of ['video-gen', 'motion-graphic-make', '3d-intro-build', 'codebase-video', 'editable-motion-graphic']) {
    assert.ok(head.includes(`\`${name}\``), `description: ${name}`);
    assert.ok(last.includes(`\`${name}\``), `쓰지 않을 때: ${name}`);
  }
  assert.ok(/description: "(.*)"/.exec(head)[1].length <= 1024);
});

test('문턱: review.md 의 값이 도구의 값임', () => {
  const told = Object.fromEntries(rows('review.md', '영상과 소리').map((r) => [r[0], r[1]]));
  assert.match(told['검은 장'], new RegExp(` ${LIMITS.black}/255 `));
  assert.match(told['거의 움직이지 않는 곳'], new RegExp(` ${LIMITS.stillSeconds}초 `));
  assert.match(told['소리 없음'], new RegExp(`^${LIMITS.silent} LUFS`));
  assert.match(told['덜 받은 영상'], new RegExp(` ${LIMITS.cutShort}초와 ${LIMITS.cutShortPart * 100}% `));
  assert.match(told['너무 짧은 말소리'], new RegExp(`^${LIMITS.brief}초 미만.* ${LIMITS.briefPeak} dBTP`));
  assert.match(told['화면보다 긴 소리'], new RegExp(` ${LIMITS.tail}초 넘게`));
  for (const what of ['비율', '정사각형이 아닌 화소']) assert.match(told[what], new RegExp(` ${SHAPE_GAP * 100}% 넘게 다름`));
  assert.match(told['말소리의 크기'], new RegExp(`^${LIMITS.voice} LUFS 와 ${LIMITS.voiceGap} `));
});

test('링크: 가리키는 문서와 절이 있고, 모든 문서를 SKILL.md 에서 갈 수 있음', () => {
  const seen = new Set();
  for (const [doc, text] of Object.entries(docs)) {
    const from = doc === 'SKILL.md' ? path.dirname(SKILL) : HERE;
    for (const [, link, section] of text.matchAll(/\]\((?!https?:)([^)]+)\)(?: 의 "([^"]+)")?/g)) {
      assert.ok(fs.existsSync(path.join(from, link)), `${doc}: ${link}`);
      if (doc === 'SKILL.md') seen.add(path.basename(link));
      if (section) assert.match(docs[path.basename(link)], new RegExp(`^#+ ${section}$`, 'm'), `${doc}: ${link} 의 ${section}`);
    }
  }
  same(seen, Object.keys(docs).filter((d) => d !== 'SKILL.md'));
});

test('지킬 문장: 표시를 지우지 않음, 밝히기, 쓰지 않을 것', () => {
  assert.match(docs['SKILL.md'], /AI 표시와 워터마크를 지우거나 가리지 않는다/);
  assert.match(docs['edit.md'], /표시나 워터마크를 지우는 데 덮기를 쓰지 않는다/);
  assert.match(docs['edit.md'], /표시의 자리를 모음 그림에서 먼저 본다/);
  assert.match(docs['SKILL.md'], /AI 로 만들었다고 밝히/);
  assert.match(docs['SKILL.md'], /출처 정보가 사라질 수 있다/);
  for (const word of ['실존 인물', '목소리', '상표', '미성년']) assert.ok(docs['scenario.md'].includes(word), word);
});

test('실행 코드에 16.7 에 없는 이름이 없음', () => {
  const code = fs.readdirSync(HERE).filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs'));
  assert.ok(code.includes('vbg.mjs') && code.length > 10, `${code.length}`);
  // 16.9 부터, 17 부터, 18.17 부터, 18 부터, 20 부터의 이름
  const LATER = [/\bhasOwn\(/, /\bstructuredClone\b/, /readdir(Sync)?\([^)]*recursive/, /\bfetch\(/, /\.(findLast|findLastIndex|toSorted|toReversed|toSpliced|with)\(/, /closeAllConnections\(|closeIdleConnections\(/, /import\.meta\.(dirname|filename)/];
  for (const f of code) for (const re of LATER) assert.doesNotMatch(fs.readFileSync(path.join(HERE, f), 'utf8'), re, f);
});

test('지우기와 복사: Windows 의 일부 Node 가 한글 경로에서 죽는 것을 쓰지 않음', () => {
  const [remove, copy] = [new RegExp('\\brm' + 'Sync\\('), new RegExp('\\bcp' + 'Sync\\(')];
  for (const f of fs.readdirSync(HERE).filter((x) => x.endsWith('.mjs'))) for (const re of [remove, copy]) assert.doesNotMatch(fs.readFileSync(path.join(HERE, f), 'utf8').replace(/^\s*\/\/.*$/gm, ''), re, f);
});

test('Node 의 판이 낮으면 시작할 때 까닭과 2', (t) => {
  const least = OLDEST_NODE[process.platform] ?? OLDEST_NODE.linux;
  const on = (v) => run(['--help'], preload(t, `Object.defineProperty(process, 'versions', { value: { ...process.versions, node: '${v}' } });`));
  const low = on(`${least[0]}.${least[1] - 1}.9`);
  assert.deepEqual([low.code, low.last.reason], [2, `Node ${least.join('.')} 이상이 필요함: 지금 ${least[0]}.${least[1] - 1}.9`]);
  assert.equal(on('4.99.0').code, 2);
  for (const v of [`${least.join('.')}.0`, `${least[0] + 1}.0.0`]) assert.equal(on(v).code, 0, v);
});

test('문체: 장식 기호와 막힌 파일 꼴이 없음', () => {
  for (const [doc, text] of Object.entries(docs)) {
    assert.doesNotMatch(text, /[\u2013\u2014\u00b7\u2026\u203b\u2605\u2190-\u21ff\u2700-\u27bf\u25a0-\u25ff]|\p{Extended_Pictographic}/u, doc);
    assert.doesNotMatch(text, /\.(?:txt|csv)\b/, doc);
    assert.doesNotMatch(text.replace(/```[\s\S]*?```|`[^`]*`/g, ''), /[가-힣]!/, doc);
  }
});
