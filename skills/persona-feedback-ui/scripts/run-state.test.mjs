// The run folder: hashes, atomic writes, phases that are kept only when input and output still match, checkpoints, start.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRun, validate } from './lib/schema.mjs';
import * as rs from './lib/run-state.mjs';
import { ENTRY_ENV } from '../../../scripts/test-fixtures/node-version.mjs';
import { COMMANDS, main } from './pf.mjs';

// chmod does not stop root, and on Windows it does not stop writing into a folder.
const NO_LOCK = (process.platform === 'win32' || process.getuid() === 0) && 'a folder cannot be made read-only here (Windows or root)';
const PF = fileURLToPath(new URL('./pf.mjs', import.meta.url));
const inFile = (file) => (e) => e instanceof rs.PfError && e.exitCode === 2 && e.message.includes(file) && /\([A-Z]{4,}\)/.test(e.message);

const HTML = '<!doctype html><html lang="en"><head><title>Notes</title></head><body></body></html>';
function setup(t, html = HTML) {
  const root = mkdtempSync(join(tmpdir(), 'pf-run-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'my notes.html'), html);
  const dir = rs.createRun({ mock: 'my notes.html', cwd: root });
  writeFileSync(join(dir, 'base.html'), HTML);
  return { root, dir };
}
async function start(cwd, options = {}, positionals = []) {
  let out = '';
  const code = await rs.commands.start.run({ positionals, options, cwd, stdout: { write: (s) => { out += s; } }, stderr: { write() {} } });
  return { code, out, dir: /실행 폴더: (.+)/.exec(out)?.[1] };
}

test('hashJson ignores key order and CRLF but not content', () => {
  assert.equal(rs.hashJson({ a: 1, b: { c: 'x\r\ny', d: [1, 2] } }), rs.hashJson({ b: { d: [1, 2], c: 'x\ny' }, a: 1 }));
  assert.notEqual(rs.hashJson({ d: [1, 2] }), rs.hashJson({ d: [2, 1] }));
});
test('hashPath of a folder follows names and contents; a missing path is null', (t) => {
  const { dir } = setup(t), folder = join(dir, 'x');
  mkdirSync(folder);
  const empty = rs.hashPath(folder);
  writeFileSync(join(folder, 'a'), '1');
  const one = rs.hashPath(folder);
  writeFileSync(join(folder, 'a'), '2');
  assert.equal(new Set([empty, one, rs.hashPath(folder)]).size, 3);
  assert.equal(rs.hashPath(join(dir, 'none')), null);
});
test('writeJson replaces a file and leaves no temp file, also when it fails', (t) => {
  const { dir } = setup(t), file = join(dir, 'a.json');
  rs.writeJson(file, { a: 1 });
  rs.writeJson(file, { a: 2 });
  assert.equal(readFileSync(file, 'utf8'), '{\n  "a": 2\n}\n');
  mkdirSync(join(dir, 'busy.json', 'child'), { recursive: true });
  assert.throws(() => rs.writeJson(join(dir, 'busy.json'), {}), { exitCode: 2 });
  assert.deepEqual(readdirSync(dir).filter((n) => n.endsWith('.tmp')), []);
});
test('a path that leads through a file is refused with the path and the cause', (t) => {
  const { root } = setup(t), blocked = join(root, 'my notes.html');
  for (const file of [join(blocked, 'a.json'), join(blocked, 'deep', 'a.json')]) assert.throws(() => rs.writeJson(file, {}), inFile(file));
  assert.equal(readFileSync(blocked, 'utf8'), HTML);
});
test('a folder that cannot be written is refused with the path and the cause, also by start', { skip: NO_LOCK }, (t) => {
  const { root, dir } = setup(t), file = join(dir, 'a.json'), locked = join(root, 'locked');
  rs.writeJson(file, { a: 1 });
  mkdirSync(locked);
  writeFileSync(join(locked, 'a.html'), HTML);
  for (const d of [dir, locked]) chmodSync(d, 0o555);
  try {
    for (const f of [file, join(dir, 'sub', 'a.json')]) assert.throws(() => rs.writeJson(f, { a: 2 }), inFile(f));
    assert.deepEqual([rs.readJson(file), readdirSync(dir).filter((n) => n.endsWith('.tmp'))], [{ a: 1 }, []]);
    assert.throws(() => rs.createRun({ mock: 'a.html', cwd: locked }), inFile(join(locked, 'persona-feedback')));
  } finally { for (const d of [dir, locked]) chmodSync(d, 0o755); }
});
test('a JSON file may begin with one BOM, and both readers take it', (t) => {
  const { dir } = setup(t), file = join(dir, 'status.json'), text = readFileSync(file, 'utf8');
  writeFileSync(file, `\uFEFF${text}`);
  assert.deepEqual(rs.readJson(file), JSON.parse(text));
  assert.deepEqual(loadRun(dir).get('status.json').value, JSON.parse(text));
  writeFileSync(file, `\uFEFF\uFEFF${text}`);
  assert.throws(() => rs.readJson(file), { exitCode: 2, message: /JSON/ });
});
test('readJson reports a missing file and broken JSON with exit code 2', (t) => {
  const { dir } = setup(t);
  writeFileSync(join(dir, 'bad.json'), '{');
  assert.throws(() => rs.readJson(join(dir, 'bad.json')), { exitCode: 2, message: /JSON/ });
  assert.throws(() => rs.readJson(join(dir, 'none.json')), { exitCode: 2, message: /ENOENT/ });
});

test('a new run follows its contract and its two folders never collide', (t) => {
  const { root, dir } = setup(t), run = rs.readRun(dir);
  assert.deepEqual(validate('run', run), []);
  assert.deepEqual(validate('status', rs.readJson(join(dir, 'status.json'))), []);
  assert.match(dir, /persona-feedback[\\/]my-notes-\d{8}-\d{6}-[0-9a-f]{6}$/);
  assert.equal(run.input.sha256, rs.sha256(HTML));
  assert.deepEqual([run.title, run.locale.mock], ['Notes', 'en']);
  assert.notEqual(rs.createRun({ mock: 'my notes.html', cwd: root }), dir);
});
test('the title of a run is the text that a browser shows', (t) => {
  const { root } = setup(t), titleOf = (title) => { writeFileSync(join(root, 'a.html'), `<title>${title}</title>`); return rs.readRun(rs.createRun({ mock: 'a.html', cwd: root })).title; };
  assert.equal(titleOf('메모 &amp; 할 일'), '메모 & 할 일');
  assert.equal(titleOf('&lt;b&gt; &quot;a&quot; Kim&#39;s &apos;b&apos; &#xAC00;'), '<b> "a" Kim\'s \'b\' 가');
  assert.equal(titleOf('&amp;lt; &copy; &#1114112; a & b'), '&lt; &copy; &#1114112; a & b', 'once only; what is not known stays');
  assert.equal(titleOf(''), 'a');
});
test('start refuses a page that is not UTF-8, says what to do and leaves nothing behind', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pf-euckr-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'a.html'), Buffer.concat([Buffer.from('<meta charset="euc-kr"><title>'), Buffer.from([0xb0, 0xa1, 0xb3, 0xaa]), Buffer.from('</title>')])); // EUC-KR for two syllables
  const r = spawnSync(process.execPath, [PF, 'start', 'a.html'], { cwd: root, encoding: 'utf8', env: { ...process.env, ...ENTRY_ENV } });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /^오류: UTF-8 이 아닌 HTML: .*a\.html\..*UTF-8 로 다시 저장/);
  assert.deepEqual(readdirSync(root), ['a.html']);
});
test('git does not see a run folder', (t) => {
  const { root, dir } = setup(t), git = (...args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  assert.equal(git('init', '-q').status, 0);
  mkdirSync(join(dir, 'private'));
  writeFileSync(join(dir, 'private', 'P01.json'), '{}');
  assert.equal(git('status', '--short', '-uall').stdout, '?? "my notes.html"\n');
  assert.equal(readFileSync(join(dir, '.gitignore'), 'utf8'), '*\n');
});
test('resolveRun takes --run or cwd and refuses another folder', (t) => {
  const { root, dir } = setup(t);
  assert.equal(rs.resolveRun({ cwd: dir }), dir);
  assert.equal(rs.resolveRun({ options: { run: dir }, cwd: root }), dir);
  assert.throws(() => rs.resolveRun({ cwd: root }), { exitCode: 2 });
});
test('assertInputUnchanged passes and fails on one more byte or a missing file', (t) => {
  const { root, dir } = setup(t), run = rs.readRun(dir);
  rs.assertInputUnchanged(run);
  writeFileSync(join(root, 'my notes.html'), `${HTML} `);
  assert.throws(() => rs.assertInputUnchanged(run), { exitCode: 1 });
  rmSync(join(root, 'my notes.html'));
  assert.throws(() => rs.assertInputUnchanged(run), { exitCode: 2 });
});

function doneScout(dir, values = { viewport: 1440 }) {
  const inputs = rs.hashInputs(dir, ['base.html'], values);
  rs.beginPhase(dir, 'scout', inputs);
  writeFileSync(join(dir, 'screen-plan.json'), '{}');
  mkdirSync(join(dir, 'shots'), { recursive: true });
  writeFileSync(join(dir, 'shots', 'a.png'), '1');
  rs.finishPhase(dir, 'scout', ['screen-plan.json', 'shots']);
  return inputs;
}
test('a phase is skipped only when its inputs and outputs still match', (t) => {
  const { dir } = setup(t), inputs = doneScout(dir);
  const again = () => rs.canSkip(dir, 'scout', rs.hashInputs(dir, ['base.html'], { viewport: 1440 }));
  assert.deepEqual(again(), { skip: true, reason: '' });
  assert.equal(rs.canSkip(dir, 'scout', rs.hashInputs(dir, ['base.html'], { viewport: 390 })).skip, false);
  assert.equal(rs.canSkip(dir, 'scout', {}).skip, false);

  writeFileSync(join(dir, 'shots', 'a.png'), '2'); // an output inside a folder changed
  assert.match(again().reason, /shots/);
  writeFileSync(join(dir, 'shots', 'a.png'), '1');
  assert.equal(again().skip, true);
  rmSync(join(dir, 'screen-plan.json')); // an output is gone
  assert.match(again().reason, /screen-plan/);
  writeFileSync(join(dir, 'screen-plan.json'), '{}');
  writeFileSync(join(dir, 'base.html'), 'changed'); // an input changed
  assert.match(again().reason, /입력/);
  assert.equal(rs.canSkip(dir, 'scout', inputs).skip, true);
});
/** Runs a phase that reads and writes these files. The text says which phase wrote it. */
function runPhase(dir, name, reads, writes, tag = name) {
  rs.beginPhase(dir, name, rs.hashInputs(dir, reads));
  for (const f of writes) writeFileSync(join(dir, f), `${f} by ${tag}`);
  rs.finishPhase(dir, name, writes);
}
/** Four phases; opinions.json is written by one and changed by the next. */
function chain(dir) {
  runPhase(dir, 'prepare', [], ['base.html']);
  runPhase(dir, 'scout', ['base.html'], ['screen-plan.json']);
  for (const p of ['current', 'candidates', 'panel']) runPhase(dir, p, ['screen-plan.json'], [`${p}.json`]);
  runPhase(dir, 'opinions', ['panel.json', 'screen-plan.json'], ['assignments.json', 'opinions.json']);
  runPhase(dir, 'verdicts', ['opinions.json', 'current.json'], ['opinions.json']);
}
test('a file that a later finished phase rewrote does not send the run back', (t) => {
  const { dir } = setup(t);
  chain(dir);
  assert.deepEqual(rs.nextPhase(dir), { name: 'items', reason: '대기' });
  assert.equal(rs.canSkip(dir, 'opinions', rs.hashInputs(dir, ['panel.json', 'screen-plan.json'])).skip, true);
  writeFileSync(join(dir, 'opinions.json'), 'edited by hand');
  assert.deepEqual(rs.nextPhase(dir), { name: 'opinions', reason: '다시 실행. 출력이 없거나 바뀜: opinions.json' });
});
test('after an earlier phase ran again, the phases that used its old result run again too', (t) => {
  const { dir } = setup(t);
  chain(dir);
  runPhase(dir, 'opinions', ['panel.json', 'screen-plan.json'], ['assignments.json', 'opinions.json']);
  assert.equal(rs.nextPhase(dir).name, 'verdicts', 'the same text again, but the verdicts are gone');
  runPhase(dir, 'opinions', ['panel.json', 'screen-plan.json'], ['assignments.json', 'opinions.json'], 'second run');
  assert.deepEqual(rs.nextPhase(dir), { name: 'verdicts', reason: '다시 실행. 입력이 바뀜: opinions.json' });
  runPhase(dir, 'verdicts', ['opinions.json', 'current.json'], ['opinions.json']);
  assert.equal(rs.nextPhase(dir).name, 'items');
});
test('a changed or missing input and a missing output name the first phase that has to run again', (t) => {
  for (const [file, change, expected] of [
    ['base.html', 'other', { name: 'prepare', reason: '다시 실행. 출력이 없거나 바뀜: base.html' }],
    ['base.html', null, { name: 'prepare', reason: '다시 실행. 출력이 없거나 바뀜: base.html' }],
    ['screen-plan.json', null, { name: 'scout', reason: '다시 실행. 출력이 없거나 바뀜: screen-plan.json' }],
    ['opinions.json', null, { name: 'opinions', reason: '다시 실행. 출력이 없거나 바뀜: opinions.json' }],
  ]) {
    const { dir } = setup(t);
    chain(dir);
    if (change === null) rmSync(join(dir, file)); else writeFileSync(join(dir, file), change);
    assert.deepEqual(rs.nextPhase(dir), expected, `${file} ${change}`);
  }
  const { dir } = setup(t); // an input that no phase wrote
  writeFileSync(join(dir, 'names.json'), '1');
  rs.beginPhase(dir, 'prepare', rs.hashInputs(dir, ['names.json'], { viewport: 1440 }));
  rs.finishPhase(dir, 'prepare', ['base.html']);
  assert.equal(rs.nextPhase(dir).name, 'scout');
  for (const change of [() => writeFileSync(join(dir, 'names.json'), '2'), () => rmSync(join(dir, 'names.json'))]) {
    change();
    assert.deepEqual(rs.nextPhase(dir), { name: 'prepare', reason: '다시 실행. 입력이 바뀜: names.json' });
  }
});
test('an interrupted phase may leave only the files it named half changed', (t) => {
  const { dir } = setup(t);
  chain(dir);
  rs.beginPhase(dir, 'items', rs.hashInputs(dir, ['opinions.json']), { rewrites: ['opinions.json'] });
  writeFileSync(join(dir, 'opinions.json'), 'half');
  assert.deepEqual(rs.nextPhase(dir), { name: 'items', reason: '중단됨' });
  assert.deepEqual(validate('run', rs.readRun(dir)), []);
  rs.failPhase(dir, 'items', '시간 상한');
  assert.deepEqual(rs.nextPhase(dir), { name: 'items', reason: '실패' });
  rmSync(join(dir, 'opinions.json'));
  assert.equal(rs.nextPhase(dir).name, 'opinions', 'a missing file is never kept');
  writeFileSync(join(dir, 'opinions.json'), 'half');
  rs.beginPhase(dir, 'items', {});
  assert.equal(rs.nextPhase(dir).name, 'opinions', 'not named, so not allowed');
});
test('a file that an unfinished phase noted as ready counts with that content only, until the phase starts again', (t) => {
  const { dir } = setup(t), next = () => rs.nextPhase(dir).name;
  chain(dir);
  rs.beginPhase(dir, 'items', rs.hashInputs(dir, ['opinions.json']));
  writeFileSync(join(dir, 'opinions.json'), 'agreed');
  assert.equal(next(), 'opinions', 'not noted');
  rs.noteOutput(dir, 'items', 'opinions.json');
  assert.equal(next(), 'items');
  assert.deepEqual(validate('run', rs.readRun(dir)), []);
  writeFileSync(join(dir, 'opinions.json'), 'edited by hand');
  assert.equal(next(), 'opinions');
  rs.noteOutput(dir, 'items', 'opinions.json');
  rs.beginPhase(dir, 'items', {});
  assert.equal(next(), 'opinions', 'a new start forgets it');
  // the outputs of a phase that is done are what it wrote, so a later note changes nothing
  const was = rs.readRun(dir).phases.opinions.outputs;
  rs.noteOutput(dir, 'opinions', 'opinions.json');
  assert.deepEqual(rs.readRun(dir).phases.opinions.outputs, was);
});
/** Runs up to the capture of the improved page, then starts the comparison, which may change that page. */
function comparing(dir) {
  for (const p of rs.PHASES.slice(0, rs.PHASES.indexOf('modify'))) runPhase(dir, p, [], [`${p}.json`]);
  runPhase(dir, 'modify', ['proposal.json'], ['modify.html']);
  runPhase(dir, 'after', ['modify.html'], ['spec.json']);
  rs.beginPhase(dir, 'compare', rs.hashInputs(dir, ['modify.html', 'spec.json']), { rewrites: ['modify.html', 'spec.json'] });
}
const skipsAfter = (dir) => rs.canSkip(dir, 'after', rs.hashInputs(dir, ['modify.html'])).skip;
test('a file changed by a phase that is still running makes a command run its phase again', (t) => {
  const { dir } = setup(t);
  comparing(dir);
  assert.equal(skipsAfter(dir), true, 'nothing changed yet');
  writeFileSync(join(dir, 'modify.html'), 'repaired');
  assert.equal(skipsAfter(dir), false, 'the input changed');
  runPhase(dir, 'after', ['modify.html'], ['spec.json'], 'second capture');
  assert.equal(skipsAfter(dir), true);
  assert.deepEqual(rs.nextPhase(dir), { name: 'compare', reason: '중단됨' }, 'the repaired page still belongs to compare');
  writeFileSync(join(dir, 'spec.json'), 'edited');
  assert.equal(skipsAfter(dir), false, 'the output changed');
});
test('when an earlier phase runs again, an interrupted later one no longer covers its files', (t) => {
  const { dir } = setup(t);
  comparing(dir);
  runPhase(dir, 'modify', ['proposal.json'], ['modify.html'], 'second run');
  assert.deepEqual(rs.nextPhase(dir), { name: 'after', reason: '다시 실행. 입력이 바뀜: modify.html' });
  assert.equal(skipsAfter(dir), false);
  runPhase(dir, 'after', ['modify.html'], ['spec.json']);
  assert.deepEqual(rs.nextPhase(dir), { name: 'compare', reason: '중단됨' });
  assert.deepEqual(validate('run', rs.readRun(dir)), []);
});
test('the same holds for a file that three phases write', (t) => {
  const { dir } = setup(t);
  chain(dir);
  rs.beginPhase(dir, 'items', rs.hashInputs(dir, ['opinions.json']), { rewrites: ['opinions.json'] });
  runPhase(dir, 'opinions', ['panel.json', 'screen-plan.json'], ['assignments.json', 'opinions.json'], 'second run');
  assert.deepEqual(rs.nextPhase(dir), { name: 'verdicts', reason: '다시 실행. 입력이 바뀜: opinions.json' });
});
test('skipped phases are passed over and a finished run has no next phase', (t) => {
  const { dir } = setup(t);
  rs.updateRun(dir, (run) => { for (const p of rs.PHASES) run.phases[p].status = 'skipped'; });
  assert.equal(rs.nextPhase(dir), null);
});
test('the briefing comes after mirror and before reviews, and briefing build goes on with it', async (t) => {
  const { root, dir } = setup(t);
  assert.deepEqual(rs.PHASES.slice(rs.PHASES.indexOf('mirror')), ['mirror', 'briefing', 'reviews', 'finish']);
  rs.updateRun(dir, (run) => { for (const p of rs.PHASES.slice(0, rs.PHASES.indexOf('mirror'))) run.phases[p].status = 'skipped'; });
  runPhase(dir, 'mirror', [], ['mirror.json']);
  assert.match((await start(root, { resume: dir })).out, /다음 단계: briefing\(대기\)\n다음 명령: briefing build\n/);
  runPhase(dir, 'briefing', [], ['briefing.json']);
  assert.equal(rs.nextPhase(dir).name, 'reviews');
});
test('run.json is refused as a file of a phase, because every phase changes it', (t) => {
  const { dir } = setup(t);
  assert.throws(() => rs.hashInputs(dir, ['run.json']), /run\.json/);
});
test('a phase that is pending, running or failed is not skipped', (t) => {
  const { dir } = setup(t);
  assert.equal(rs.canSkip(dir, 'scout', {}).skip, false);
  rs.beginPhase(dir, 'scout', {});
  assert.equal(rs.canSkip(dir, 'scout', {}).skip, false);
  rs.failPhase(dir, 'scout', '화면에 들어가지 못함');
  assert.equal(rs.canSkip(dir, 'scout', {}).skip, false);
  assert.deepEqual(validate('run', rs.readRun(dir)), []);
});
test('a phase cannot end without a start, an output or a known name', (t) => {
  const { dir } = setup(t);
  assert.throws(() => rs.finishPhase(dir, 'scout', ['base.html']), /시작하지 않은/);
  rs.beginPhase(dir, 'scout', {});
  assert.throws(() => rs.finishPhase(dir, 'scout', []), /출력이 없는/);
  assert.throws(() => rs.finishPhase(dir, 'scout', ['none.json']), { exitCode: 2 });
  assert.throws(() => rs.beginPhase(dir, 'nothing', {}), /모르는 단계/);
  assert.throws(() => rs.hashInputs(dir, ['none.json']), { exitCode: 2 });
});
test('elapsed time restarts with each execution and the total adds up', (t) => {
  const { dir } = setup(t);
  const spend = (ms) => {
    rs.beginPhase(dir, 'previews', {});
    rs.updateRun(dir, (run) => { run.phases.previews.startedAt = new Date(Date.now() - ms).toISOString(); });
  };
  spend(60000);
  assert.ok(rs.phaseElapsed(dir, 'previews') >= 60000);
  rs.failPhase(dir, 'previews', '시간 상한');
  spend(5000);
  assert.ok(rs.phaseElapsed(dir, 'previews') < 60000, 'the limit applies to this execution only');
  rs.finishPhase(dir, 'previews', ['base.html']);
  const p = rs.readRun(dir).phases.previews;
  assert.ok(p.elapsedMs >= 5000 && p.elapsedMs < 60000);
  assert.ok(p.totalElapsedMs >= 65000);
  assert.deepEqual(validate('run', rs.readRun(dir)), []);
});
test('observation records take counts and hashes, and refuse text', (t) => {
  const { dir } = setup(t);
  rs.recordMetrics(dir, 'previews', { captured: 3, cached: 0 });
  rs.recordMetrics(dir, 'previews', { captured: 4, clean: true, list: rs.sha256('x') });
  assert.deepEqual(rs.readRun(dir).phases.previews.metrics, { captured: 4, cached: 0, clean: true, list: rs.sha256('x') });
  assert.deepEqual(validate('run', rs.readRun(dir)), []);
  const before = readFileSync(join(dir, 'run.json'), 'utf8');
  for (const bad of [{ who: '사람 이름' }, { captured: Number.NaN }, { '사람 이름': 1 }, { list: ['a'] }]) assert.throws(() => rs.recordMetrics(dir, 'previews', bad), /해시만/);
  assert.equal(readFileSync(join(dir, 'run.json'), 'utf8'), before);
});

test('two checkpoints open and close once; waiting ones continue', (t) => {
  const { dir } = setup(t);
  assert.deepEqual(rs.openCheckpoint(dir, 1), { resumed: false });
  const { openedAt } = rs.readRun(dir).checkpoints[0];
  assert.deepEqual(rs.openCheckpoint(dir, 1), { resumed: true });
  assert.deepEqual(rs.readRun(dir).checkpoints.map((c) => c.openedAt), [openedAt]);
  rs.closeCheckpoint(dir, 1);
  rs.openCheckpoint(dir, 2);
  rs.closeCheckpoint(dir, 2);
  assert.equal(rs.readRun(dir).checkpoints.length, 2);
  assert.deepEqual(validate('run', rs.readRun(dir)), []);
});
test('a third, a reopened and an early second checkpoint are refused and change nothing', (t) => {
  const { dir } = setup(t);
  const refused = (n, message) => {
    const before = readFileSync(join(dir, 'run.json'), 'utf8');
    assert.throws(() => rs.openCheckpoint(dir, n), { exitCode: 1, message });
    assert.equal(readFileSync(join(dir, 'run.json'), 'utf8'), before);
  };
  refused(2, /확인 1의 답/);
  rs.openCheckpoint(dir, 1);
  refused(2, /확인 1의 답/);
  rs.closeCheckpoint(dir, 1);
  refused(1, /다시 열 수 없음/);
  rs.openCheckpoint(dir, 2);
  rs.closeCheckpoint(dir, 2);
  refused(2, /다시 열 수 없음/);
  refused(3, /1과 2뿐/);
});
test('one follow-up input is counted, a second and one outside an open checkpoint are refused', (t) => {
  const { dir } = setup(t);
  assert.throws(() => rs.countFollowUp(dir, 1), /열지 않은/);
  rs.openCheckpoint(dir, 1);
  rs.countFollowUp(dir, 1);
  assert.throws(() => rs.countFollowUp(dir, 1), /한 번만/);
  assert.equal(rs.readRun(dir).checkpoints[0].inputFollowUps, 1);
  rs.closeCheckpoint(dir, 1);
  assert.throws(() => rs.countFollowUp(dir, 1), /이미 답을/);
  assert.throws(() => rs.closeCheckpoint(dir, 1), /이미 답을/);
});

test('start keeps its arguments and observations in the run folder', async (t) => {
  const { root } = setup(t);
  writeFileSync(join(root, 'seen.md'), '- 글자가 작음\r\n\r\n* 단추를 못 찾음\n');
  const r = await start(root, { country: 'Korea', audience: '직장인', panel: '30', viewport: '390x844', observations: 'seen.md' }, ['my notes.html']);
  assert.equal(r.code, 0);
  const run = rs.readRun(r.dir);
  assert.deepEqual(validate('run', run), []);
  assert.deepEqual(run.request, { country: 'Korea', audience: '직장인', panel: 30, observations: [{ id: 'U01', text: '글자가 작음', source: 'seen.md' }, { id: 'U02', text: '단추를 못 찾음', source: 'seen.md' }] });
  assert.deepEqual(run.viewports, [{ id: 'mobile', w: 390, h: 844, dpr: 2, mobile: true, touch: true }]);
});
test('start refuses bad arguments and creates no run folder', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pf-start-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'a.html'), HTML);
  writeFileSync(join(root, 'a.md'), HTML);
  const refuse = async (options, positionals, message, cwd = root) => assert.rejects(start(cwd, options, positionals), { exitCode: 2, message }, JSON.stringify([options, positionals]));
  await refuse({}, [], /입력 mock HTML 파일을 지정/);
  await refuse({}, ['none.html'], /읽지 못함.*ENOENT/);
  await refuse({}, ['a.html', 'b.html'], /하나만 받음. 남는 인자: b\.html/);
  await refuse({}, ['a.md'], /HTML 파일이 아님/);
  for (const panel of ['24', '51', 'x', '', '0x1e', '3e1', '30.0', ' 30']) await refuse({ panel }, ['a.html'], /--panel 은 25~50/);
  for (const viewport of ['1440', '00x00']) await refuse({ viewport }, ['a.html'], /--viewport 는/);
  for (const o of ['country', 'audience']) for (const v of ['', ' ']) await refuse({ [o]: v }, ['a.html'], new RegExp(`--${o} 의 값이 비어 있음`));
  await refuse({ observations: 'none.md' }, ['a.html'], /관찰 파일을 읽지 못함/);
  // the bytes of a Korean sentence in CP949, and the same file in UTF-16 as an old editor saves it
  writeFileSync(join(root, 'cp949.txt'), Buffer.from('b1dbc0dab0a120c0dbc0bd0a', 'hex'));
  writeFileSync(join(root, 'utf16.txt'), Buffer.from('\uFEFF글자가 작음\n', 'utf16le'));
  writeFileSync(join(root, 'ascii16.txt'), Buffer.from('too small\n', 'utf16le'));
  for (const observations of ['cp949.txt', 'utf16.txt', 'ascii16.txt']) await refuse({ observations }, ['a.html'], /UTF-8 이 아닌 관찰 파일: .*UTF-8 로 다시 저장/);
  await refuse({ resume: '.' }, [], /실행 폴더가 아님/);
  assert.equal(existsSync(join(root, 'persona-feedback')), false);
});
test('a run folder of an earlier version stops with the reason and what to do, and no command changes it', async (t) => {
  const { root, dir } = setup(t), file = join(dir, 'run.json'), old = rs.readJson(file), said = /앞선 판으로 만든 실행 폴더라 이어 갈 수 없음\. 그때 없던 단계: briefing\. 이 폴더는 그대로 두고 start <목업\.html> 로 새로 시작/;
  delete old.phases.briefing;
  rs.writeJson(file, old);
  const was = readFileSync(file, 'utf8');
  for (const work of [rs.goOn, rs.nextPhase, (d) => rs.updateRun(d, () => {})]) assert.throws(() => work(dir), { exitCode: 2, message: said });
  for (const argv of [['start', '--resume', dir], ['reviews', '--run', dir], ['briefing', 'build', '--run', dir]]) {
    let err = '';
    const code = await main(argv, { cwd: root, stdout: { write() {} }, stderr: { write: (s) => { err += s; } } });
    assert.equal(code, 2, argv[0]);
    assert.match(err, said, argv[0]);
  }
  assert.equal(readFileSync(file, 'utf8'), was);
});
test('start --resume refuses other arguments even for a real run folder', async (t) => {
  const { root, dir } = setup(t);
  await assert.rejects(start(root, { resume: dir, panel: '30' }), { exitCode: 2, message: /--resume 과 함께 쓸 수 없는 인자: --panel/ });
  assert.equal((await start(root, { resume: dir })).code, 0);
});
test('start --resume goes back to a finished phase whose files changed', async (t) => {
  const { root, dir } = setup(t);
  chain(dir);
  rs.openCheckpoint(dir, 1);
  rs.closeCheckpoint(dir, 1);
  const next = async () => /다음 단계: (.+)/.exec((await start(root, { resume: dir })).out)[1];
  assert.equal(await next(), 'items(대기)');
  rmSync(join(dir, 'screen-plan.json'));
  assert.equal(await next(), 'scout(다시 실행. 출력이 없거나 바뀜: screen-plan.json)');
});
test('start --resume names the next phase and refuses a changed or different input', async (t) => {
  const { root, dir } = setup(t);
  rs.beginPhase(dir, 'prepare', {});
  rs.finishPhase(dir, 'prepare', ['base.html']);
  rs.openCheckpoint(dir, 1);
  const r = await start(root, { resume: dir }, ['my notes.html']);
  assert.equal(r.code, 0);
  assert.match(r.out, /확인 1: 아직 답을 받지 않음\n다음 단계: scout\(대기\)/);
  assert.equal(rs.readRun(dir).checkpoints.length, 1);
  writeFileSync(join(root, 'other.html'), 'other');
  await assert.rejects(start(root, { resume: dir }, ['other.html']), { exitCode: 1 });
  writeFileSync(join(root, 'my notes.html'), 'changed');
  await assert.rejects(start(root, { resume: dir }), { exitCode: 1 });
});
test('the time of a phase that agents work in begins at the end of the phase before it', (t) => {
  const { dir } = setup(t), past = (name, ms) => rs.updateRun(dir, (run) => { const p = run.phases[name]; p.startedAt = new Date(Date.parse(p.startedAt) - ms).toISOString(); }), of = (name) => rs.readRun(dir).phases[name];
  const close = (name) => { rs.beginPhase(dir, name, {}); rs.finishPhase(dir, name, ['base.html']); };
  close('panel');
  assert.deepEqual([of('opinions').status, of('opinions').startedAt === '', of('verdicts').startedAt], ['pending', false, '']);
  past('opinions', 60000);
  close('opinions');
  assert.ok(of('opinions').elapsedMs >= 60000 && of('opinions').elapsedMs < 120000);
  past('verdicts', 30000);
  close('opinions'); // opinions check --freeze records the same file again and then ends the verdicts
  close('verdicts');
  assert.ok(of('opinions').elapsedMs >= 60000 && of('opinions').totalElapsedMs < 70000, 'recorded again, but not counted again');
  assert.ok(of('verdicts').elapsedMs >= 30000 && of('verdicts').elapsedMs < 60000);
  close('items');
  assert.equal(of('wording').startedAt, '', 'a phase that begins with a command has no time yet');
  assert.deepEqual(validate('run', rs.readRun(dir)), []);
});
test('start --resume tells what is done, why the run stopped and the next command', async (t) => {
  const { root, dir } = setup(t), out = async () => (await start(root, { resume: dir })).out;
  assert.match(await out(), /끝난 단계: 없음\n다음 단계: prepare\(대기\)\n다음 명령: preflight\n/);
  runPhase(dir, 'prepare', [], ['base.html']);
  rs.writeJson(join(dir, 'screen-plan.json'), { screens: [{ states: [1, 2] }, { states: [3] }] });
  rs.beginPhase(dir, 'scout', {});
  assert.match(await out(), /다음 단계: scout\(중단됨\)\n멈춘 까닭: \d{4}-.* 에 시작한 뒤 끝나지 않음.*\n다음 명령: explore open\n/);
  rs.finishPhase(dir, 'scout', ['screen-plan.json']);
  rs.beginPhase(dir, 'current', {});
  rs.failPhase(dir, 'current', '시간 상한');
  assert.match(await out(), /끝난 단계: prepare, scout\(화면 2개, 상태 3개\)\n다음 단계: current\(실패\)\n멈춘 까닭: 시간 상한\n다음 명령: shoot cur\n/);
  for (const p of rs.PHASES.slice(rs.PHASES.indexOf('current'), rs.PHASES.indexOf('panel'))) runPhase(dir, p, [], [`${p}.json`]);
  assert.match(await out(), /다음 명령: checkpoint open 1\n/);
  rs.openCheckpoint(dir, 1);
  rs.closeCheckpoint(dir, 1);
  assert.match(await out(), /다음 단계: panel\(대기\)\n다음 명령: panel fetch\n/);
  rs.writeJson(join(dir, 'approval-1.json'), { answer: 'stopped' });
  const stopped = await out();
  assert.match(stopped, /멈춘 까닭: 확인 1 에서 사용자가 중단함/);
  assert.doesNotMatch(stopped, /다음/);
});
test('after checkpoint 1 a command ends with the next phase and where the next question is; where the session waits or stops it says nothing', async (t) => {
  const { dir } = setup(t), upTo = (from, to) => { for (const p of rs.PHASES.slice(rs.PHASES.indexOf(from), to && rs.PHASES.indexOf(to))) runPhase(dir, p, [], [`${p}.json`]); };
  const ask = /다음에 묻는 자리는 확인 2\. 그 전에는 비용, 시간, 범위, 진행 여부를 묻거나 진행 정리만 보내고 턴을 끝내지 않음\n$/, none = /더 묻는 자리는 없음\. finish 를 마치고 결과 보고를 보낼 때까지 비용/;
  upTo('prepare', 'panel');
  assert.equal(rs.goOn(dir), '');
  rs.openCheckpoint(dir, 1);
  assert.equal(rs.goOn(dir), '', 'checkpoint 1 waits for its answer');
  rs.closeCheckpoint(dir, 1);
  rs.beginPhase(dir, 'panel', {});
  assert.match(rs.goOn(dir), /^하던 단계: 4 panel\n기다릴 때: [^\n]*ScheduleWakeup[^\n]*CronCreate[^\n]*걸지 않음[^\n]*\n/, 'where the name and summary agents are waited for');
  rs.writeJson(join(dir, 'panel.json'), {});
  rs.finishPhase(dir, 'panel', ['panel.json']);
  upTo('opinions', 'previews');
  assert.match(rs.goOn(dir), /^다음 단계: 9 previews\. 그 단계의 명령: preview build\n/);
  assert.match(rs.goOn(dir), ask);
  rs.beginPhase(dir, 'previews', {});
  assert.match(rs.goOn(dir), /^하던 단계: 9 previews\n/, 'the command that began it said what is left');
  rs.failPhase(dir, 'previews', '시간 상한');
  assert.equal(rs.goOn(dir), '', 'a failure is told as it is');
  upTo('previews', 'modify');
  assert.match(rs.goOn(dir), /^다음 단계: 확인 2\.[^\n]*draft open[^\n]*checkpoint open 2\n/);
  mkdirSync(join(dir, 'checkpoint-2'));
  for (const [method, opened] of [['not-tried', false], ['path-only', true], ['browser', true]]) {
    rs.writeJson(join(dir, 'checkpoint-2/manifest.json'), { opened: { method } });
    assert.equal(rs.goOn(dir).startsWith(`다음 단계: 확인 2. 그 단계의 명령: ${rs.toCheckpointTwo(dir)}\n`), opened, method);
  }
  rs.openCheckpoint(dir, 2);
  assert.equal(rs.goOn(dir), '', 'checkpoint 2 waits for its answer');
  rs.closeCheckpoint(dir, 2);
  assert.match(rs.goOn(dir), /^다음 단계: 11 modify\. 그 단계의 명령: modify compose\n/);
  assert.match(rs.goOn(dir), none);
  rs.writeJson(join(dir, 'approval-2.json'), { answer: 'stopped' });
  assert.equal(rs.goOn(dir), '', 'the user stopped the run');
  rmSync(join(dir, 'approval-2.json'));
  upTo('modify', 'after-wording');
  assert.match(rs.goOn(dir), /^다음 단계: 14 after-wording\. 그 단계의 명령: briefing shoot 와 장의 검토를 아직 하지 않았으면 references\/briefing\.md 대로 [^\n]*그 뒤 wording extract\n/);
  upTo('after-wording');
  assert.equal(rs.goOn(dir), '', 'every phase is done');
});
test('every phase has a command that goes on with it', async (t) => {
  const { root, dir } = setup(t);
  for (const n of [1, 2]) { rs.openCheckpoint(dir, n); rs.closeCheckpoint(dir, n); }
  for (const p of rs.PHASES) {
    const command = /다음 명령: (\S+(?: [a-z]+)?)/.exec((await start(root, { resume: dir })).out)?.[1];
    assert.ok(Object.hasOwn(COMMANDS, command), `${p}: ${command}`);
    runPhase(dir, p, [], [`${p}.json`]);
  }
  assert.match((await start(root, { resume: dir })).out, /모든 단계 완료/);
});
test('start --resume names an unanswered checkpoint before the phase that needs its answer', async (t) => {
  const { root, dir } = setup(t);
  const done = (until) => {
    for (const p of rs.PHASES.slice(0, rs.PHASES.indexOf(until))) { rs.beginPhase(dir, p, {}); rs.finishPhase(dir, p, ['base.html']); }
  };
  const next = async () => /다음 단계: (.+)/.exec((await start(root, { resume: dir })).out)[1];
  for (const [n, phase] of [[1, 'panel'], [2, 'modify']]) {
    done(phase);
    assert.equal(await next(), `확인 ${n}(열지 않음)`);
    rs.openCheckpoint(dir, n);
    assert.equal(await next(), `확인 ${n}(아직 답을 받지 않음)`);
    rs.closeCheckpoint(dir, n);
    assert.equal(await next(), `${phase}(대기)`);
  }
});
