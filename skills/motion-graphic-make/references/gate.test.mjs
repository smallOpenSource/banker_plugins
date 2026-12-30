// Tests for gate.mjs, the review gates of the motion-graphic-make skill, against a stand-in hyperframes.
// Run from the repo root: node --test skills/motion-graphic-make/references/gate.test.mjs
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { recordFile } from './curate.mjs';
import { hyperframes } from './gate.mjs';
import { readState, stopServer } from './preview-lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

function clearStills(dir) {
  const shots = dir + '/.hyperframes/artifacts/snapshots';
  const files = fs.existsSync(shots) ? fs.readdirSync(shots, { recursive: true }).map(String) : [];
  for (const f of files.filter((x) => x.endsWith('.png'))) fs.rmSync(shots + '/' + f);
}

// Takes a still per --at time, whose bytes are the time and the text of index.html, in a new run folder; a render
// copies index.html and clears the stills away, as hyperframes 0.8.216 does. Every call is one line of calls.log. A file named `broken` makes it exit 7; one named
// `ahead` holds the seconds a render's time is ahead of the clock.
const FAKE = `import fs from 'node:fs';
${clearStills}
const [cmd, dir, ...rest] = process.argv.slice(2);
fs.appendFileSync('calls.log', [cmd, dir, ...rest].join(' ') + '\\n');
if (fs.existsSync('broken')) process.exit(7);
const value = (name) => rest[rest.indexOf(name) + 1];
const html = fs.readFileSync('index.html', 'utf8');
if (cmd === 'snapshot') {
  const to = '.hyperframes/artifacts/snapshots/' + (fs.existsSync('.hyperframes') ? fs.readdirSync('.hyperframes/artifacts/snapshots').length : 0);
  fs.mkdirSync(to, { recursive: true });
  value('--at').split(',').forEach((at, i) => fs.writeFileSync(to + '/frame-0' + i + '-at-' + at + 's.png', at + (html.includes('moved ' + at) ? html : '')));
  fs.writeFileSync(to + '/contact-sheet.jpg', 'sheet');
} else {
  fs.mkdirSync('renders', { recursive: true });
  fs.writeFileSync(value('--output'), html);
  if (fs.existsSync('ahead')) {
    const at = Date.now() / 1000 + Number(fs.readFileSync('ahead', 'utf8'));
    fs.utimesSync(value('--output'), at, at);
  }
  clearStills('.');
}
`;

function project(t) {
  // a space and Hangul in the folder's name, as on a person's PC
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gate 관문-')));
  const dir = path.join(root, 'video');
  const pkg = path.join(root, 'node_modules', 'hyperframes');
  fs.mkdirSync(pkg, { recursive: true });
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: 'hyperframes', type: 'module', bin: { hyperframes: 'fake.mjs' } }));
  fs.writeFileSync(path.join(pkg, 'fake.mjs'), FAKE);
  t.after(async () => {
    await stopServer(path.join(dir, 'curate.server.json'));
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  edit(dir, 'first');
  return dir;
}

// index.html, dated well before or after the stills whatever step the file system keeps times in.
function edit(dir, text, seconds = -60) {
  const file = path.join(dir, 'index.html');
  fs.writeFileSync(file, `<p>${text}</p>`);
  const at = Date.now() / 1000 + seconds;
  fs.utimesSync(file, at, at);
}

function gate(...args) {
  const r = spawnSync(process.execPath, [path.join(HERE, 'gate.mjs'), ...args], { encoding: 'utf8' });
  return { code: r.status, text: r.stdout + r.stderr };
}

const json = (dir, name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
const calls = (dir) => (fs.existsSync(path.join(dir, 'calls.log')) ? fs.readFileSync(path.join(dir, 'calls.log'), 'utf8').trim().split('\n') : []);
const rendered = (dir) => calls(dir).filter((c) => c.startsWith('render')).length;
const verdicts = (dir, stage = 'snapshots') => json(dir, 'decisions.json')[stage].scenes.map((s) => s.verdict);

function writePrompts(dir) {
  const input = json(dir, 'curate-input.json');
  for (const s of input.scenes) s.takes.at(-1).prompt ||= `${s.label}: 막대`;
  fs.writeFileSync(path.join(dir, 'curate-input.json'), JSON.stringify(input));
}

// Stills at 0.5 s and 2 s on the review page.
function reviewed(t) {
  const dir = project(t);
  gate('snapshot', dir, '--at', '0.5,2');
  writePrompts(dir);
  const r = gate('open', dir);
  assert.equal(r.code, 0, r.text);
  return dir;
}

test('stills are listed by moment, and the page goes up only once every prompt is written', async (t) => {
  const dir = project(t);
  const taken = gate('snapshot', dir, '--at', '2,0.5');
  assert.equal(taken.code, 1);
  assert.match(taken.text, /아직 검토 페이지를 올리지 않았습니다[^]*0\.5초, 2초\n그 다음 같은 턴에서: node ".*gate\.mjs" open /);
  assert.deepEqual(calls(dir), ['snapshot . --at 2,0.5']);
  assert.deepEqual(json(dir, 'curate-input.json').scenes.map((s) => [s.id, s.takes.length, s.takes[0].prompt]), [['0.5s', 1, ''], ['2s', 1, '']]);
  assert.ok(!fs.existsSync(path.join(dir, 'curate.server.json')), 'no page yet');
  writePrompts(dir);
  const up = gate('open', dir);
  assert.equal(up.code, 0, up.text);
  const { url } = readState(path.join(dir, 'curate.server.json'));
  assert.ok(up.text.includes(`CURATE ${url}`));
  assert.match(up.text, /턴을 끝내세요[^]*curate\.mjs" --status [^]*gate\.mjs" approve /);
  const page = await (await fetch(url)).text();
  assert.match(page, /0\.5초: 막대[^]*2초: 막대/);
  const image = await fetch(new URL(page.match(/<img src="([^"]+)"/)[1], url));
  assert.equal(await image.text(), '0.5');
  assert.ok(gate('open', dir).text.includes(url), 'the page that is up is used again');
});

test('a render without every approval is not started, and names the scenes and the command', async (t) => {
  const none = project(t);
  assert.match(gate('render', none, '--output', 'renders/a.mp4').text, /검토받은 정지 화면이 없습니다\. 렌더하지 않았습니다/);
  assert.equal(rendered(none), 0);
  const dir = reviewed(t);
  const first = gate('render', dir, '--output', 'renders/a.mp4');
  assert.equal(first.code, 1);
  assert.match(first.text, /승인이 없는 장면: 0\.5초, 2초\. 렌더하지 않았습니다[^]*gate\.mjs" approve /);
  await recordFile(dir, { stage: 'snapshots', file: json(dir, 'curate-input.json').scenes[0].takes[0].file, verdict: 'approve' });
  assert.match(gate('render', dir, '--output', 'renders/a.mp4').text, /승인이 없는 장면: 2초\. 렌더하지 않았습니다/);
  assert.equal(rendered(dir), 0);
});

test('one command records "all approved", the render runs with its options and goes on the page', (t) => {
  const dir = reviewed(t);
  assert.equal(gate('approve', dir).code, 0);
  assert.deepEqual(verdicts(dir), ['approve', 'approve']);
  const r = gate('render', dir, '--output', 'renders/a.mp4', '--fps', '60');
  assert.equal(r.code, 0, r.text);
  assert.equal(calls(dir).at(-1), 'render . --output renders/a.mp4 --fps 60');
  assert.match(r.text, /CURATE http[^]*renders\/a\.mp4 을 검토 페이지에 올렸습니다/);
  const input = json(dir, 'curate-input.json');
  assert.deepEqual([input.stage, input.scenes[0].takes[0].file, input.scenes[0].takes[0].prompt], ['render', 'renders/a.mp4', '0.5초: 0.5초: 막대\n2초: 2초: 막대']);
  assert.deepEqual(verdicts(dir, 'render'), ['pending']);
  assert.equal(gate('approve', dir).code, 0);
  assert.deepEqual(verdicts(dir, 'render'), ['approve']);
  assert.equal(gate('render', dir, '--output', 'renders/a.mp4').code, 0, 'the stills stay approved for a second render');
  assert.deepEqual(verdicts(dir, 'render'), ['pending'], 'a new render waits for its own verdict');
});

test('a composition edited after its stills is not rendered until they are taken again; a scene that looks the same stays approved', (t) => {
  const dir = reviewed(t);
  gate('approve', dir);
  edit(dir, 'moved 2', 60);
  const r = gate('render', dir, '--output', 'renders/a.mp4');
  assert.equal(r.code, 1);
  assert.match(r.text, /정지 화면을 찍은 뒤에 컴포지션이 바뀌었습니다\. 렌더하지 않았습니다[^]*snapshot ".*" --at 0\.5,2/);
  edit(dir, 'moved 2');
  const again = gate('snapshot', dir, '--at', '0.5,2');
  assert.equal(again.code, 0, `the prompts carry over, so the page is up at once: ${again.text}`);
  assert.deepEqual(json(dir, 'curate-input.json').scenes.map((s) => s.takes.map((k) => k.take)), [[1], [1, 2]]);
  assert.deepEqual(verdicts(dir), ['approve', 'pending']);
  assert.match(gate('render', dir, '--output', 'renders/a.mp4').text, /승인이 없는 장면: 2초\./);
  assert.equal(rendered(dir), 0);
  gate('approve', dir);
  assert.equal(gate('render', dir, '--output', 'renders/a.mp4').code, 0);
});

test('"all approved" does not cover stills that are not on the page, nor a change the person asked for', async (t) => {
  const dir = reviewed(t);
  const file = json(dir, 'curate-input.json').scenes[1].takes[0].file;
  await recordFile(dir, { stage: 'snapshots', file, verdict: 'regenerate', note: '더 굵게' });
  assert.match(gate('approve', dir).text, /재생성 요청이나 다른 테이크의 승인이 남은 장면이 있습니다: 2초/);
  assert.match(gate('approve', dir, '--scene', '1').text, /다른 인자를 받지 않습니다/);
  assert.deepEqual(verdicts(dir), ['regenerate']);
  // stills taken with hyperframes itself, not listed yet
  const run = path.join(dir, '.hyperframes', 'artifacts', 'snapshots', '9');
  fs.mkdirSync(run);
  fs.writeFileSync(path.join(run, 'frame-00-at-2s.png'), 'thicker');
  fs.utimesSync(path.join(run, 'frame-00-at-2s.png'), Date.now() / 1000 + 60, Date.now() / 1000 + 60);
  assert.match(gate('approve', dir).text, /올리지 않은 정지 화면이 있습니다/);
  assert.match(gate('render', dir, '--output', 'renders/a.mp4').text, /올리지 않은 정지 화면이 있습니다\. 렌더하지 않았습니다/);
  assert.equal(gate('open', dir).code, 0);
  assert.equal(gate('approve', dir).code, 0);
  assert.match(json(dir, 'decisions.json').snapshots.scenes.find((s) => s.id === '2s').chosen, /\/9\/frame-00-at-2s\.png$/);
});

test('a failed hyperframes ends with its code, and a wrong call is refused before it starts', (t) => {
  const dir = reviewed(t);
  gate('approve', dir);
  const before = calls(dir).length;
  assert.match(gate('render', dir).text, /--output <파일> 이 필요합니다/);
  assert.match(gate('render', dir, '--output', '../out.mp4').text, /프로젝트 폴더 안의 파일이어야/);
  assert.match(gate('snapshot', dir, '--output', 'x').text, /--output 을 쓰지 않습니다/);
  assert.match(gate('publish', dir).text, /쓰는 법/);
  assert.equal(calls(dir).length, before);
  fs.writeFileSync(path.join(dir, 'broken'), '');
  assert.equal(gate('render', dir, '--output', 'renders/a.mp4').code, 7);
  assert.equal(json(dir, 'curate-input.json').stage, 'snapshots', 'a failed render is not put on the page');
  assert.equal(gate('snapshot', dir, '--at', '1').code, 7);
});

test('a render the browser cannot play asks for a preview, which goes on the page instead', (t) => {
  const dir = reviewed(t);
  gate('approve', dir);
  const r = gate('render', dir, '--output', 'renders/a.mov', '--format', 'mov');
  assert.equal(r.code, 1);
  assert.match(r.text, /렌더는 끝났지만 브라우저가 \.mov 를 재생하지 못해[^]*open ".*" --file <미리보기>/);
  fs.writeFileSync(path.join(dir, 'renders', 'a.webm'), 'preview');
  assert.equal(gate('open', dir, '--file', 'renders/a.webm').code, 0);
  assert.equal(json(dir, 'curate-input.json').scenes[0].takes[0].file, 'renders/a.webm');
});

// What hyperframes leaves when a session calls it without this command.
function bypassed(dir, { render = false } = {}) {
  const shots = path.join(dir, '.hyperframes', 'artifacts', 'snapshots', 'own');
  fs.mkdirSync(shots, { recursive: true });
  for (const at of ['0.5', '2']) fs.writeFileSync(path.join(shots, `frame-00-at-${at}s.png`), at);
  if (!render) return;
  fs.mkdirSync(path.join(dir, 'renders'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'renders', 'a.mp4'), 'film');
  fs.writeFileSync(path.join(dir, '.hyperframes', 'render-outputs.json'), '{"version":1,"paths":["renders/a.mp4"]}');
}

test('next names one thing at a time until the review is done, also after stills and a render made without this command', async (t) => {
  const dir = project(t);
  const next = (pattern, code = 1) => {
    const r = gate('next', dir);
    assert.match(r.text, pattern);
    assert.equal(r.code, code, r.text);
  };
  next(/^\[기다림\] 검토받은 정지 화면이 없습니다[^]*snapshot /);
  bypassed(dir, { render: true });
  next(/^\[지금 할 일\] 검토 페이지에 올리지 않은 정지 화면이 있습니다\. 먼저: node ".*gate\.mjs" open "[^"]*"\n$/);
  assert.match(gate('open', dir, '--file', 'renders/a.mp4').text, /올리지 않은 정지 화면이 있습니다\. 렌더를 올리지 않았습니다/);
  assert.equal(gate('open', dir).code, 1, 'the prompts are still blank');
  next(/^\[지금 할 일\] 검토 페이지에 올리지 않은/);
  writePrompts(dir);
  assert.equal(gate('open', dir).code, 0);
  next(/^\[(?:지금 할 일|기다림)\] [^]*승인이 없는 장면: 0\.5초, 2초[^]*gate\.mjs" approve /);
  assert.equal(gate('approve', dir).code, 0);
  next(/^\[지금 할 일\] 판정받지 않은 렌더가 있습니다: renders\/a\.mp4\. 먼저: [^\n]* --file "renders\/a\.mp4"/);
  assert.equal(gate('open', dir, '--file', 'renders/a.mp4').code, 0);
  next(/^\[기다림\] 렌더의 승인이 없습니다/);
  assert.equal(gate('approve', dir).code, 0);
  next(/^\[지금 할 일\] 렌더까지 승인됐는데 검토 서버가 켜져 있습니다[^\n]*curate\.mjs" --stop /);
  await stopServer(path.join(dir, 'curate.server.json'));
  next(/^\[검토 끝\] 정지 화면과 렌더\(renders\/a\.mp4\)의 승인이/, 0);
  // cleared away in the skill's last step, in either order
  fs.rmSync(path.join(dir, 'curate-input.json'));
  next(/^\[검토 끝\]/, 0);
  fs.rmSync(path.join(dir, '.hyperframes', 'artifacts'), { recursive: true });
  next(/^\[검토 끝\]/, 0);
  fs.writeFileSync(path.join(dir, 'renders', 'a.mp4'), 'another film');
  next(/^\[지금 할 일\] 판정받지 않은 렌더가/);
});

test('next: a page that is down, a composition edited later, and a render before the approval are things to do; a verdict to come is not', async (t) => {
  const dir = reviewed(t);
  assert.match(gate('next', dir).text, /^\[기다림\] 승인이 없는 장면: 0\.5초, 2초/);
  await stopServer(path.join(dir, 'curate.server.json'));
  assert.match(gate('next', dir).text, /^\[지금 할 일\] [^\n]*검토 페이지가 꺼져 있습니다[^\n]* open /);
  assert.equal(gate('open', dir).code, 0);
  fs.mkdirSync(path.join(dir, 'renders'));
  const film = path.join(dir, 'renders', 'a.mp4');
  fs.writeFileSync(film, 'film');
  fs.utimesSync(film, Date.now() / 1000 + 60, Date.now() / 1000 + 60);
  assert.match(gate('next', dir).text, /^\[지금 할 일\] 승인 없이 렌더한 파일이 있습니다\(renders\/a\.mp4\)[^\n]* approve /);
  fs.rmSync(film);
  gate('approve', dir);
  assert.match(gate('next', dir).text, /^\[기다림\] 정지 화면의 승인이 모두 있습니다[^\n]* render /);
  edit(dir, 'moved 2', 60);
  assert.match(gate('next', dir).text, /^\[지금 할 일\] 정지 화면을 찍은 뒤에 컴포지션이 바뀌었습니다[^\n]* --at 0\.5,2/);
});

// Approved stills, then an approved render, which cleared the stills away; the page is down.
async function finished(t) {
  const dir = reviewed(t);
  gate('approve', dir);
  assert.equal(gate('render', dir, '--output', 'renders/a.mp4').code, 0);
  gate('approve', dir);
  await stopServer(path.join(dir, 'curate.server.json'));
  assert.equal(fs.existsSync(path.join(dir, json(dir, 'curate-input.json').snapshotScenes[0].takes[0].file)), false);
  return dir;
}

test('stills the render cleared away stay approved until the composition changes', async (t) => {
  const dir = await finished(t);
  const done = gate('next', dir);
  assert.match(done.text, /^\[검토 끝\] /);
  assert.equal(done.code, 0);
  edit(dir, 'moved 2', 60);
  const again = /정지 화면을 승인한 뒤에 컴포지션이 바뀌었습니다\.[^\n]* snapshot "[^"]*" --at 0\.5,2/;
  assert.match(gate('next', dir).text, again);
  assert.match(gate('render', dir, '--output', 'renders/a.mp4').text, again);
  assert.equal(rendered(dir), 1);
  fs.rmSync(path.join(dir, 'curate-input.json'));
  assert.match(gate('next', dir).text, /^\[지금 할 일\] 검토받은 정지 화면이 없습니다/, 'cleared away, and edited after the approval');
});

test('an approval older than an edit that left its still the same holds once a render let it through', async (t) => {
  const dir = reviewed(t);
  gate('approve', dir);
  const file = path.join(dir, 'decisions.json');
  const record = json(dir, 'decisions.json');
  for (const s of record.snapshots.scenes) s.at = new Date(Date.now() - 120_000).toISOString();
  fs.writeFileSync(file, JSON.stringify(record));
  assert.equal(gate('render', dir, '--output', 'renders/a.mp4').code, 0);
  assert.match(gate('next', dir).text, /^\[기다림\] 렌더의 승인이 없습니다/);
});

test('a still that is gone without an approval is taken again, not approved', (t) => {
  const dir = reviewed(t);
  clearStills(dir);
  assert.match(gate('next', dir).text, / 승인이 없고 그림 파일도 없는 장면: 0\.5초, 2초\.[^\n]* snapshot "[^"]*" --at 0\.5,2/);
  assert.match(gate('render', dir, '--output', 'renders/a.mp4').text, /렌더하지 않았습니다/);
  assert.equal(rendered(dir), 0);
});

test('a person who wants no page gets the files, and the verdict in chat goes on record without a server', (t) => {
  const dir = project(t);
  gate('snapshot', dir, '--at', '0.5,2');
  const wrong = gate('open', dir, '--no-page');
  assert.match(wrong.text, /--no-page "<사용자가 한 말>"/);
  assert.equal(gate('open', dir, '--no-page', '없음').text, wrong.text);
  assert.match(gate('open', dir, '--no-page', '페이지 말고 "파일"로').text, /그 다음 같은 턴에서: [^\n]* --no-page "페이지 말고 파일 로"/);
  writePrompts(dir);
  const up = gate('open', dir, '--no-page', '페이지 말고 파일로');
  assert.equal(up.code, 0, up.text);
  assert.match(up.text, /검토 페이지 없이 판정받습니다\(페이지 말고 파일로\)[^]*- 0\.5초: .*at-0\.5s\.png\n- 2초: /);
  const server = path.join(dir, 'curate.server.json');
  assert.ok(!fs.existsSync(server));
  assert.match(gate('next', dir).text, /^\[기다림\] 승인이 없는 장면/);
  gate('approve', dir);
  assert.match(gate('render', dir, '--output', 'renders/a.mp4').text, /- 렌더: .*a\.mp4/);
  assert.match(gate('next', dir).text, /^\[기다림\] 렌더의 승인이 없습니다/);
  assert.equal(gate('open', dir, '--file', 'renders/a.mp4').code, 0);
  gate('approve', dir);
  assert.equal(gate('next', dir).code, 0);
  assert.ok(!fs.existsSync(server), 'a file put up later needs no page either');
  assert.match(gate('open', dir).text, /CURATE http/, 'open alone brings the page back');
});

test('a render whose file time is ahead of the clock, as on Windows, still waits for its verdict; one made over it does not', (t) => {
  const dir = project(t);
  gate('snapshot', dir, '--at', '0.5,2');
  writePrompts(dir);
  assert.equal(gate('open', dir, '--no-page', '브라우저 없음').code, 0);
  gate('approve', dir);
  fs.writeFileSync(path.join(dir, 'ahead'), '5');
  assert.equal(gate('render', dir, '--output', 'renders/a.mp4').code, 0);
  assert.match(gate('next', dir).text, /^\[기다림\] 렌더의 승인이 없습니다/);
  const film = path.join(dir, 'renders', 'a.mp4');
  fs.writeFileSync(film, 'made over it');
  fs.utimesSync(film, Date.now() / 1000 + 10, Date.now() / 1000 + 10);
  assert.match(gate('next', dir).text, /^\[지금 할 일\] 판정받지 않은 렌더가 있습니다/);
});

test('hyperframes is found with no shell: the project, then PATH, then npx', (t) => {
  const dir = project(t);
  assert.deepEqual(hyperframes(dir), [process.execPath, path.join(path.dirname(dir), 'node_modules', 'hyperframes', 'fake.mjs')]);
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-path-'));
  t.after(() => fs.rmSync(bare, { recursive: true, force: true }));
  assert.deepEqual(hyperframes(bare, { env: { PATH: bare }, windows: false }), ['npx', 'hyperframes']);
  assert.match(hyperframes(bare, { env: { Path: bare }, windows: true })[1], /npx-cli\.js$/);
  fs.writeFileSync(path.join(bare, 'hyperframes'), '');
  assert.deepEqual(hyperframes(bare, { env: { PATH: bare }, windows: false }), ['hyperframes']);
  assert.deepEqual(hyperframes(bare, { env: { Path: path.dirname(dir) }, windows: true })[1], path.join(path.dirname(dir), 'node_modules', 'hyperframes', 'fake.mjs'));
});
