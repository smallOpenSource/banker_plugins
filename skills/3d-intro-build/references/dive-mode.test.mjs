// Tests for dive-mode.mjs. planDiveLegs needs nothing; the rest run real ffmpeg with a fake clip
// maker (it encodes the seed frame as a short push-in, no network, no cost). Without ffmpeg those are
// skipped with the reason, except under INTRO_E2E=1, where a missing ffmpeg fails them:
//   INTRO_E2E=1 FFMPEG_PATH=<ffmpeg> node --test skills/3d-intro-build/references/dive-mode.test.mjs
import { strict as assert } from 'node:assert';
import cp from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import * as D from './dive-mode.mjs';
import { extractLastFrame, probeDims, resolveFfmpeg } from './azure-adapter.mjs';
import { ssimFrames } from './clip-post.mjs';
import { assemble } from './assemble.mjs';

const RUN = process.env.INTRO_E2E === '1';
const FF = await resolveFfmpeg().catch(() => null);
const needFf = !FF && !RUN && 'ffmpeg not found (set FFMPEG_PATH, or INTRO_E2E=1 to make this a failure)';
const SIZE = '180x320';
const FAKE_KEY = ('placeholder' + '-dive-key-0000');

function mk(args) {
  assert.ok(FF, 'ffmpeg is required under INTRO_E2E=1');
  const r = cp.spawnSync(FF, ['-hide_banner', '-y', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr.slice(-400));
  return args.at(-1);
}

// An island on a one-colour background, or a patterned picture (testsrc2), as a scene still.
const island = (out, bg, size = SIZE) => mk(['-f', 'lavfi', '-i', `color=c=${bg}:s=${size},drawbox=x=40:y=90:w=100:h=140:color=0xC08040:t=fill`, '-frames:v', '1', out]);
const pattern = (out) => mk(['-f', 'lavfi', '-i', `testsrc2=s=${SIZE}`, '-frames:v', '1', out]);

// The fake clip maker: the seed frame pushed in a little over 2 s, at the seed's size. Records each call.
function fakeGenerate(dir, calls) {
  return async (o) => {
    const n = calls.length + 1;
    const seed = path.join(dir, `fake-seed-${n}.png`);
    fs.writeFileSync(seed, o.firstFramePng);
    calls.push({ prompt: o.prompt, seconds: o.seconds, size: o.size, dims: probeDims(seed), creds: o.creds });
    const m = '(1-1/(1+0.05*in/12))/2';
    const vf = `perspective=x0='W*${m}':y0='H*${m}':x1='W*(1-${m})':y1='H*${m}':x2='W*${m}':y2='H*(1-${m})':x3='W*(1-${m})':y3='H*(1-${m})':eval=frame,format=yuv420p`;
    const out = mk(['-loop', '1', '-t', '2', '-framerate', '12', '-i', seed, '-vf', vf, '-c:v', 'libx264', path.join(dir, `fake-${n}.mp4`)]);
    return { mp4: fs.readFileSync(out), provider: 'sora', label: 'AZURE_SORA', seconds: o.seconds };
  };
}

// A project of three scenes: 1 and 2 on one-colour backgrounds (scene 2's still at another size), 3 patterned.
function project(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dive mode 다이브-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  island(path.join(dir, 's1.png'), '0x223355');
  island(path.join(dir, 's2.png'), '0x335522', '240x320');
  pattern(path.join(dir, 's3.png'));
  const sections = [1, 2, 3].map((i) => ({ id: `s${i}`, label: `Scene ${i}`, still: `s${i}.png`, title: `Title ${i}` }));
  return { dir, manifest: { theme: { bg: '#223355' }, sections } };
}

const promptFor = (leg) => `${leg.kind} ${leg.move || ''}`.trim();

test('planDiveLegs: six scenes make five dives, five exits and the finale, seeded in order; without exits none', () => {
  const scenes = Array.from({ length: 6 }, (_, i) => ({ id: `s${i}`, move: i === 2 ? 'arc' : i === 3 ? 'crane' : undefined }));
  const legs = D.planDiveLegs({ scenes, exit: true });
  assert.deepEqual(legs.map((l) => l.kind).filter((k) => k === 'dive').length, 5);
  assert.deepEqual(legs.map((l) => l.kind).filter((k) => k === 'exit').length, 5);
  assert.deepEqual(legs.at(-1), { kind: 'finale', scene: 5, name: 'finale', seed: { from: 'still', scene: 5 }, seconds: 8, reverse: true });
  assert.deepEqual(legs.slice(0, 2).map((l) => [l.name, l.seed, l.seconds]), [['dive-1', { from: 'still', scene: 0 }, 8], ['exit-1', { from: 'last-frame', leg: 'dive-1' }, 4]]);
  assert.deepEqual(legs.filter((l) => l.kind === 'dive').map((l) => l.move), ['push-in', 'push-in', 'arc', 'crane', 'push-in']);
  assert.equal(D.planDiveLegs({ scenes }).filter((l) => l.kind === 'exit').length, 0, 'no exits by default');
  assert.throws(() => D.planDiveLegs({ scenes: [{ move: 'orbit' }, {}] }), /MOVE "orbit" is not one of push-in, arc, crane/);
  assert.throws(() => D.planDiveLegs({ scenes: [{}] }), /two scenes or more/);
});

test('judgeBackground: a background border lands on a plate, a patterned one does not; the share is an argument', { skip: needFf }, async (t) => {
  const { dir } = project(t);
  const on = await D.judgeBackground(path.join(dir, 's1.png'), { ffmpeg: FF });
  const off = await D.judgeBackground(path.join(dir, 's3.png'), { ffmpeg: FF });
  assert.deepEqual([on.on, off.on, on.threshold, on.tolerance], [true, false, 0.85, 12]);
  assert.ok(on.share >= 0.99 && off.share < 0.85, JSON.stringify([on, off]));
  assert.ok(on.rgb.every((v, c) => Math.abs(v - [0x22, 0x33, 0x55][c]) <= 3), `the plate colour is the background: ${on.rgb}`);
  assert.equal((await D.judgeBackground(path.join(dir, 's3.png'), { bgShare: 0, ffmpeg: FF })).on, true);
});

test('runDiveLegs: dives, exits and the finale make an intro.json that assembles; seams land on the next clip\'s border colour', { skip: needFf, timeout: 180_000 }, async (t) => {
  const { dir, manifest } = project(t);
  const calls = [];
  const events = [];
  const r = await D.runDiveLegs({ projectDir: dir, manifest, size: SIZE, promptFor, exit: true, creds: { AZURE_SORA_API_KEY: FAKE_KEY }, generate: fakeGenerate(dir, calls), ffmpeg: FF, onEvent: (e) => events.push(e) });
  assert.equal(r.stage, 'done');
  assert.deepEqual(calls.map((c) => c.prompt), ['dive push-in', 'exit', 'dive push-in', 'exit', 'finale']);
  assert.deepEqual(calls.map((c) => c.seconds), [8, 4, 8, 4, 8]);
  assert.ok(calls.every((c) => `${c.dims.width}x${c.dims.height}` === SIZE), 'scene 2\'s 240x320 still is scaled before it seeds a clip');
  assert.ok(events.some((e) => e.type === 'resize' && e.scene === 2));
  // exit seeds are the dives' own last frames, taken before any landing
  const ref = await extractLastFrame(path.join(dir, 'clips', 'dive-1.raw.mp4'), path.join(dir, 'ref.png'), { ffmpeg: FF });
  assert.ok(fs.readFileSync(path.join(dir, 'clips', 'seed-exit-1.png')).equals(fs.readFileSync(ref)));
  // each gap is judged on the next clip's actual first frame: gap 1 (dive 2 starts on scene 2's
  // one-colour background) lands exit-1 on the plate; gap 2 (the finale starts patterned): no plate, a note
  assert.deepEqual(r.seams.map((s) => s.on), [true, false]);
  assert.deepEqual(r.seams.map((s) => s.frame), ['the first frame of clips/dive-2.raw.mp4', 'the first frame of clips/finale.mp4']);
  assert.ok(events.filter((e) => e.type === 'seam').every((e) => typeof e.share === 'number' && e.threshold === 0.85));
  const end = await extractLastFrame(path.join(dir, 'clips', 'exit-1.mp4'), path.join(dir, 'end.png'), { ffmpeg: FF });
  assert.ok(await ssimFrames(end, path.join(dir, 'clips', 'plate-1.png'), { ffmpeg: FF }) >= 0.99);
  assert.ok(!fs.existsSync(path.join(dir, 'clips', 'plate-2.png')));
  assert.ok(events.some((e) => e.type === 'note' && e.gap === 2 && /no background border \([\d.]+ of the band near its most common colour, under 0\.85\)/.test(e.message)));
  const plate = events.find((e) => e.type === 'plate' && e.gap === 1);
  assert.ok(Math.abs(plate.rgb[1] - 0x55) <= 6 && Math.abs(plate.rgb[2] - 0x22) <= 6, `plate ${plate.rgb} is scene 2's background`);
  assert.ok(events.some((e) => e.type === 'post' && e.clip === 'exit-1' && e.fn.join() === 'land'), 'exit-1: the landing only, no tone step');
  assert.ok(!events.some((e) => 'tone' in e), 'no tone step on any clip');
  assert.ok(!JSON.stringify(events).includes(FAKE_KEY), 'no key in any event');
  assert.deepEqual(r.manifest.connectors, ['clips/exit-1.mp4', 'clips/exit-2.mp4']);
  assert.deepEqual(r.manifest.connectorStills, ['clips/exit-1-first.png', 'clips/exit-2-first.png']);
  assert.equal(r.manifest.sections[2].still, 'clips/finale-first.png');
  const built = assemble({ projectDir: dir });
  const intro = fs.readFileSync(path.join(built.outDir, 'intro.js'), 'utf8');
  assert.match(intro, /"connectorStills":\s*\[\s*"assets\/conn1-poster\.png"/);
});

test('runDiveLegs: the finale is reversed and ends on the closing still', { skip: needFf, timeout: 120_000 }, async (t) => {
  const { dir, manifest } = project(t);
  manifest.sections[2].still = 's1.png';
  await D.runDiveLegs({ projectDir: dir, manifest, size: SIZE, promptFor, exit: false, generate: fakeGenerate(dir, []), ffmpeg: FF });
  const end = await extractLastFrame(path.join(dir, 'clips', 'finale.mp4'), path.join(dir, 'fend.png'), { ffmpeg: FF });
  assert.ok(await ssimFrames(end, path.join(dir, 's1.png'), { ffmpeg: FF }) >= 0.99);
});

test('runDiveLegs: choice b\'s gate makes scene 1\'s dive only (no exit paid for) and says what exits would add; the full run reuses the dive', { skip: needFf, timeout: 180_000 }, async (t) => {
  const { dir, manifest } = project(t);
  const calls = [];
  const gate = await D.runDiveLegs({ projectDir: dir, manifest, size: SIZE, promptFor, only: 'first', generate: fakeGenerate(dir, calls), ffmpeg: FF });
  assert.equal(gate.stage, 'first-pair');
  assert.deepEqual(calls.map((c) => [c.prompt, c.seconds]), [['dive push-in', 8]], 'b: the gate pays for scene 1\'s dive only, inside the approved estimate');
  assert.deepEqual([gate.withExit, gate.switchToExitUsd], [null, 0.8], 'turning to c would add two 4 s exits, $0.8, to approve first');
  assert.ok(!fs.existsSync(path.join(dir, 'clips', 'exit-1.raw.mp4')));
  assert.ok(!fs.existsSync(path.join(dir, 'intro.json')), 'nothing past the gate');
  const end = await extractLastFrame(path.join(dir, gate.withoutExit[0]), path.join(dir, 'g.png'), { ffmpeg: FF });
  assert.ok(await ssimFrames(end, path.join(dir, 'clips', 'plate-1.png'), { ffmpeg: FF }) >= 0.99, 'the dive lands on the plate');
  const full = await D.runDiveLegs({ projectDir: dir, manifest, size: SIZE, promptFor, generate: fakeGenerate(dir, calls), ffmpeg: FF });
  assert.deepEqual(calls.slice(1).map((c) => c.prompt), ['dive push-in', 'finale'], 'dive 1 is not paid for again');
  assert.deepEqual(full.manifest.connectors, [null, null]);
});

test('runDiveLegs: choice c\'s gate makes scene 1\'s dive and exit, two versions to compare; the full run without exits reuses the dive', { skip: needFf, timeout: 180_000 }, async (t) => {
  const { dir, manifest } = project(t);
  const calls = [];
  const gate = await D.runDiveLegs({ projectDir: dir, manifest, size: SIZE, promptFor, exit: true, only: 'first', generate: fakeGenerate(dir, calls), ffmpeg: FF });
  assert.equal(gate.stage, 'first-pair');
  assert.deepEqual(calls.map((c) => c.prompt), ['dive push-in', 'exit'], 'c: the gate makes the exit too');
  assert.deepEqual([gate.withoutExit, gate.withExit], [['clips/gate/dive-1.noexit.mp4'], ['clips/gate/dive-1.mp4', 'clips/gate/exit-1.mp4']]);
  assert.ok(typeof gate.diveExitSsim === 'number' && typeof gate.motion.zoom === 'number');
  assert.equal(gate.seam.frame, 'the next scene\'s still');
  assert.deepEqual(Object.keys(gate.exitEnd), ['reached', 'share', 'threshold'], 'the gate shows whether the exit reached the background, with the value');
  assert.ok(!fs.existsSync(path.join(dir, 'intro.json')), 'nothing past the gate');
  const end = await extractLastFrame(path.join(dir, gate.withoutExit[0]), path.join(dir, 'g.png'), { ffmpeg: FF });
  assert.ok(await ssimFrames(end, path.join(dir, 'clips', 'plate-1.png'), { ffmpeg: FF }) >= 0.99, 'the version without the exit lands the dive on the plate');
  const full = await D.runDiveLegs({ projectDir: dir, manifest, size: SIZE, promptFor, exit: false, generate: fakeGenerate(dir, calls), ffmpeg: FF });
  assert.deepEqual(calls.slice(2).map((c) => c.prompt), ['dive push-in', 'finale'], 'dive 1 is not paid for again');
  assert.deepEqual(full.manifest.connectors, [null, null]);
  assert.equal(full.manifest.connectorStills, undefined);
  const dive = await extractLastFrame(path.join(dir, 'clips', 'dive-1.mp4'), path.join(dir, 'd.png'), { ffmpeg: FF });
  assert.ok(await ssimFrames(dive, path.join(dir, 'clips', 'plate-1.png'), { ffmpeg: FF }) >= 0.99, 'without exits the dive lands');
});

test('runDiveLegs: with zoomBoost the exit seed is the zoomed dive\'s last frame', { skip: needFf, timeout: 180_000 }, async (t) => {
  const { dir, manifest } = project(t);
  manifest.sections[0].zoom = 1.2;
  await D.runDiveLegs({ projectDir: dir, manifest, size: SIZE, promptFor, exit: true, only: 'first', generate: fakeGenerate(dir, []), ffmpeg: FF });
  const ref = await extractLastFrame(path.join(dir, 'clips', 'dive-1.zoom.mp4'), path.join(dir, 'zref.png'), { ffmpeg: FF });
  assert.ok(fs.readFileSync(path.join(dir, 'clips', 'seed-exit-1.png')).equals(fs.readFileSync(ref)));
});

test('runDiveLegs: a raw clip is reused only for the same leg; a changed MOVE or length is made again, an unrecorded clip stops', { skip: needFf, timeout: 180_000 }, async (t) => {
  const { dir, manifest } = project(t);
  const calls = [];
  const events = [];
  const run = (o = {}) => D.runDiveLegs({ projectDir: dir, manifest, size: SIZE, promptFor, exit: true, only: 'first', generate: fakeGenerate(dir, calls), ffmpeg: FF, onEvent: (e) => events.push(e), ...o });
  await run();
  assert.equal(calls.length, 2);
  const rec = JSON.parse(fs.readFileSync(path.join(dir, 'clips', 'dive-1.raw.json'), 'utf8'));
  assert.deepEqual(Object.keys(rec), ['prompt', 'seed', 'seconds', 'size', 'move', 'order']);
  assert.ok(!JSON.stringify(rec).includes(FAKE_KEY) && !fs.readdirSync(path.join(dir, 'clips')).some((f) => f.endsWith('.tmp')), 'no key in the record, no temporary file left');
  await run();
  assert.equal(calls.length, 2, 'the same legs: nothing is paid again');
  manifest.sections[0].move = 'arc';
  await run();
  assert.deepEqual(calls.slice(2).map((c) => c.prompt), ['dive arc'], 'a new MOVE makes the dive again; the exit, from the same last frame here, is kept');
  assert.ok(events.some((e) => e.type === 'stale' && e.name === 'dive-1' && e.changed.includes('move') && e.changed.includes('prompt')));
  await run({ diveSeconds: 12 });
  assert.equal(calls.at(-1).seconds, 12, 'a new length makes the dive again');
  fs.rmSync(path.join(dir, 'clips', 'exit-1.raw.json'));
  const n = calls.length;
  await assert.rejects(() => run({ diveSeconds: 12 }), (e) => e.kind === 'reuse_unknown' && e.leg === 'exit-1');
  assert.equal(calls.length, n, 'an unrecorded clip stops before any paid call');
});

// Runs the whole dive mode and calls `edit(file, dir)` while the last clip is being made.
async function editedMeanwhile(t, { before = (m) => m, edit, change = () => {}, ...opts }) {
  const { dir, manifest } = project(t);
  const file = path.join(dir, opts.manifestOut || 'intro.json');
  const saved = before(structuredClone(manifest));
  if (saved) fs.writeFileSync(file, JSON.stringify(saved));
  change(manifest);
  const make = fakeGenerate(dir, []);
  const events = [];
  const generate = async (o) => { if (o.prompt === 'finale') edit(file); return make(o); };
  const r = await D.runDiveLegs({ projectDir: dir, manifest, size: SIZE, promptFor, generate, ffmpeg: FF, onEvent: (e) => events.push(e), ...opts });
  return { dir, file, r, notes: events.filter((e) => e.type === 'note' && e.file) };
}
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const rewrite = (change) => (file) => { const m = readJson(file); change(m); fs.writeFileSync(file, `\uFEFF${JSON.stringify(m)}`); };
const CLIPS = ['clips/dive-1.mp4', 'clips/dive-2.mp4', 'clips/finale.mp4'];

test('runDiveLegs: text and theme edited in intro.json while the clips were made stay; only the clip fields are filled', { skip: needFf, timeout: 180_000 }, async (t) => {
  const edit = rewrite((m) => { m.theme.bg = '#000000'; m.sections[0].title = 'Edited'; m.added = true; });
  const { dir, file, r, notes } = await editedMeanwhile(t, { edit, exit: true });
  const m = readJson(file);
  assert.deepEqual([m.theme.bg, m.added, m.sections.map((s) => s.title)], ['#000000', true, ['Edited', 'Title 2', 'Title 3']]);
  assert.deepEqual(m.sections.map((s) => s.clip), CLIPS);
  assert.deepEqual([m.connectors, m.connectorStills, m.sections[2].still], [['clips/exit-1.mp4', 'clips/exit-2.mp4'], ['clips/exit-1-first.png', 'clips/exit-2-first.png'], 'clips/finale-first.png']);
  assert.deepEqual([r.file, r.manifest], [file, m]);
  assert.equal(notes.length, 1);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.json')), ['intro.json']);
});

test('runDiveLegs: an intro.json that appeared while the clips were made is kept too', { skip: needFf, timeout: 180_000 }, async (t) => {
  const { file } = await editedMeanwhile(t, { before: () => null, edit: (f) => fs.writeFileSync(f, JSON.stringify({ added: true, sections: [1, 2, 3].map((i) => ({ still: `s${i}.png`, title: `New ${i}` })) })) });
  const m = readJson(file);
  assert.deepEqual([m.added, m.sections.map((s) => s.title), m.sections.map((s) => s.clip)], [true, ['New 1', 'New 2', 'New 3'], CLIPS]);
});

test('runDiveLegs: with the file untouched the manifest given is what is written, as before', { skip: needFf, timeout: 180_000 }, async (t) => {
  const { file, r, notes } = await editedMeanwhile(t, { change: (m) => { m.sections[0].title = 'Given'; }, edit: () => {} });
  assert.deepEqual([r.file, readJson(file).sections[0].title, notes], [file, 'Given', []]);
});

test('runDiveLegs: an intro.json the clips no longer fit is left as it is and the filled one goes beside it', { skip: needFf, timeout: 300_000 }, async (t) => {
  const cases = {
    'a scene removed': { edit: rewrite((m) => { m.sections.pop(); }) },
    'scenes in another order': { edit: rewrite((m) => { m.sections.reverse(); }) },
    'cut-off JSON': { edit: (f) => fs.writeFileSync(f, '{"sections":[') },
    'the given manifest had changes of its own': { change: (m) => { m.sections[0].title = 'Given'; }, edit: rewrite((m) => { m.added = true; }) },
  };
  for (const [name, c] of Object.entries(cases)) {
    let left;
    const { dir, file, r, notes } = await editedMeanwhile(t, { ...c, edit: (f) => { c.edit(f); left = fs.readFileSync(f); } });
    assert.ok(fs.readFileSync(file).equals(left), `${name}: intro.json is as it was edited`);
    assert.match(path.basename(r.file), /^intro\.clips-[\dTZ-]+\.json$/, name);
    assert.equal(path.dirname(r.file), dir, name);
    assert.deepEqual([readJson(r.file).sections.map((s) => s.clip), readJson(r.file)], [CLIPS, r.manifest], name);
    assert.deepEqual(notes.map((e) => e.file), [path.basename(r.file)], name);
  }
});

test('runDiveLegs: a run over its own earlier intro.json with the first manifest still merges an edit', { skip: needFf, timeout: 180_000 }, async (t) => {
  const { file, r } = await editedMeanwhile(t, {
    before: (m) => { m.sections[2].still = 'clips/finale-first.png'; m.sections[0].clip = 'old.mp4'; m.connectors = [null, null]; return m; },
    edit: rewrite((m) => { m.sections[1].title = 'Edited'; }),
  });
  assert.deepEqual([r.file, readJson(file).sections[1].title, readJson(file).sections.map((s) => s.clip)], [file, 'Edited', CLIPS]);
});
