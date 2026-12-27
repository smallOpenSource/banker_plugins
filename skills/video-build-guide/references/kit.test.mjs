/* 자료 모양, 규격, 검사, 틀, 보관, 상태의 시험. ffmpeg 없이 돎. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { PHRASES, checkKit } from './check.mjs';
import { HERE, Stop, loadKit, makeDir, parseArgs } from './common.mjs';
import { runInit } from './init.mjs';
import { preload, run as vbg, temp } from './lab.test.mjs';
import { viewOf } from './page.mjs';
import { BASES, PROOF, PROVEN, tellLine } from './proof.mjs';
import { inputOf, loadSpec, rowFor, rowsFor, serviceNames, tagsIn } from './spec.mjs';
import { runStatus } from './status.mjs';
import { save, sniffImage, sniffSound, sniffVideo, tidy, versions } from './store.mjs';
import { COMMANDS } from './vbg.mjs';

const NONE = { FFMPEG_PATH: '/없음/ffmpeg' };
const run = (...args) => vbg(args, NONE);
/** 명령을 이 프로세스에서 돌림. 까닭을 아는 오류(Stop)가 아니면 그대로 던짐. 새 프로세스보다 빨라 여러 경우를 볼 때 씀. */
const direct = async (name, ...args) => {
  const { log } = console;
  console.log = () => {};
  try { return await COMMANDS[name].run(parseArgs(args, COMMANDS[name].args)); } catch (e) { if (!(e instanceof Stop)) throw e; return { code: e.code, reason: e.message, next: e.next }; } finally { console.log = log; }
};
const DAY = Date.parse('2026-12-26');
/** 규격 하나로 만든 바른 자료를 change 로 어긋나게 해 검사함. */
function look(t, spec, change = () => {}, now = DAY) {
  const dir = path.join(temp(t), '영상');
  const { log } = console;
  console.log = () => {};
  try { assert.equal(runInit(dir, [spec]).code, 0); } finally { console.log = log; }
  const kit = loadKit(dir);
  change(kit, dir);
  const rep = checkKit(dir, kit, now);
  return { errors: rep.errors.map((e) => `${e.where}: ${e.what}`), notes: rep.notes.map((n) => `${n.where.join(',')}: ${n.what}`), rep, kit, dir };
}
const hit = (list, re) => assert.ok(list.some((x) => re.test(x)), `${re} 가 없음:\n${list.join('\n')}`);
const clean = (list) => assert.deepEqual(list, []);

test('init: 폴더와 틀을 만들고, 만든 틀은 규격마다 바로 통과함', (t) => {
  for (const name of serviceNames()) {
    clean(look(t, name).errors);
    const dir = path.join(temp(t), '새 영상');
    assert.equal(run('init', '--dir', dir, '--spec', name).code, 0);
    assert.equal(run('check', '--dir', dir).code, 0);
    for (const f of ['kit.json', 'edits.json', `spec/${name}.json`, 'layout/boat-layout.svg', 'upload', 'out']) assert.ok(fs.existsSync(path.join(dir, f)), f);
  }
});

test('init: 있는 파일이 하나라도 있으면 아무것도 쓰지 않고 2', (t) => {
  const dir = temp(t);
  fs.writeFileSync(path.join(dir, 'edits.json'), '내 것');
  const r = run('init', '--dir', dir);
  assert.equal(r.code, 2);
  assert.match(r.last.reason, /edits\.json/);
  assert.deepEqual(fs.readdirSync(dir), ['edits.json']);
  assert.equal(fs.readFileSync(path.join(dir, 'edits.json'), 'utf8'), '내 것');
});

test('init: 같은 규격 두 번은 0, 쓰다 실패하면 kit.json 이 없음', (t) => {
  const twice = path.join(temp(t), 'a');
  assert.equal(run('init', '--dir', twice, '--spec', 'muse,muse').code, 0);
  assert.deepEqual(fs.readdirSync(path.join(twice, 'spec')), ['muse.json']);
  const root = temp(t);
  const tell = t.mock.method(console, 'log', () => {});
  const write = fs.writeFileSync;
  const full = () => Object.assign(new Error('ENOSPC: 디스크가 가득 참'), { code: 'ENOSPC' });
  for (const [dir, own] of [[path.join(root, '새/영상'), []], [root, ['내 것.md', '새것']]]) {
    if (own.length) { fs.mkdirSync(path.join(root, '새것')); fs.writeFileSync(path.join(root, '내 것.md'), '내 것'); }
    for (const at of [1, 2, 4]) {
      let calls = 0;
      const broken = t.mock.method(fs, 'writeFileSync', (...a) => { calls += 1; if (calls === at) { write(a[0], '반쪽'); throw full(); } return write(...a); });
      assert.throws(() => runInit(dir, ['muse']), { code: 'ENOSPC' }, `${at}번째`);
      broken.mock.restore();
      assert.deepEqual(fs.readdirSync(root), own, `${at}번째에서 실패하면 이번에 만든 것만 지움`);
    }
    assert.equal(tell.mock.callCount(), 0, '실패한 실행은 만들었다고 말하지 않음');
    assert.equal(runInit(dir, ['muse']).code, 0, '고친 뒤 다시 됨');
    tell.mock.resetCalls();
    for (const f of fs.readdirSync(root)) if (!['내 것.md', '새것'].includes(f)) fs.renameSync(path.join(root, f), path.join(temp(t), f));
  }
  assert.equal(fs.readFileSync(path.join(root, '내 것.md'), 'utf8'), '내 것');
});

test('init: kit.json 을 맨 끝에 씀. --dir 이 폴더가 아니면 2', (t) => {
  const dir = path.join(temp(t), 'a');
  const made = run('init', '--dir', dir, '--spec', 'muse,flow').last.files;
  assert.equal(made.at(-1), 'kit.json');
  const file = path.join(temp(t), '파일');
  fs.writeFileSync(file, '내 것');
  const r = run('init', '--dir', file);
  assert.deepEqual([r.code, fs.readFileSync(file, 'utf8')], [2, '내 것']);
  assert.match(r.last.reason, /폴더가 있어야 할 자리에 파일이 있음/);
  // Windows 의 없는 드라이브. 위로 올라가도 있는 폴더가 나오지 않음
  const there = fs.existsSync;
  t.mock.method(fs, 'existsSync', (p) => String(p).startsWith(HERE) && there(p));
  assert.throws(() => runInit(path.join(dir, '없음/영상'), ['muse']), (e) => e.code === 2 && /없는 드라이브/.test(e.message));
});

test('init: 규격을 여럿 주면 종류마다 그 종류가 있는 첫 규격을 씀', (t) => {
  const dir = path.join(temp(t), 'a');
  assert.equal(run('init', '--dir', dir, '--spec', 'muse,flow').code, 0);
  const { use } = loadKit(dir);
  assert.equal(use.video.spec, 'muse');
  assert.equal(use.music.spec, 'flow');
  assert.equal(run('init', '--dir', path.join(temp(t), 'b'), '--spec', '없는것').code, 2);
});

const clip = (kit, i = 0) => kit.clips[i];
const image = (kit) => kit.images[0];
// [이름, 규격, 어긋나게 하는 일, 나와야 하는 글]
const WRONG = [
  ['길이가 행보다 긺', 'muse', (k) => { Object.assign(clip(k), { seconds: 31 }); }, /leave: Muse Video 2: .*31초.*4~30초/],
  ['길이가 정해진 값이 아님', 'flow', (k) => { k.use.video.model = 'Veo 3.1 Lite'; clip(k, 1).seconds = 7; }, /arrive: Veo 3\.1 Lite: .*7초.*4, 6, 8초/],
  ['참고 그림이면 8초만', 'flow', (k) => { k.use.video.model = 'Veo 3.1 Lite'; Object.assign(clip(k), { pictures: [{ id: 'boat', role: 'prop' }], prompt: clip(k).prompt.replace('the start frame', '@boat') }); }, /leave: Veo 3\.1 Lite: .*reference.*8초/],
  ['비율', 'flow', (k) => { Object.assign(k, { ratio: '1:1', size: [1080, 1080] }); }, /leave: Omni Flash 1\.2: 받는 비율이 아님: 1:1/],
  ['잘못 쓴 필드 이름', 'muse', (k) => { clip(k).picture = []; clip(k).pictures[0].rol = 'start'; k.titel = ''; }, /leave: 모르는 필드 picture\. 쓸 수 있는 필드: id, .*pictures/],
  ['그림 비율이 범위 밖', 'muse', (k) => { image(k).ratio = '5:1'; }, /boat: Muse Image 2: 받는 비율이 아님: 5:1/],
  ['그림 비율이 읽을 수 없는 글', 'muse', (k) => { image(k).ratio = '세로'; }, /boat: ratio 는 "9:16" 같은 글이어야 함: 세로/],
  ['그림 수', 'flow', (k) => { Object.assign(clip(k), { pictures: Array(7).fill({ id: 'boat', role: 'prop' }) }); }, /leave: Omni Flash 1\.2: 붙일 그림은 6장까지인데 7장/],
  ['영상을 고치는 글의 그림 수', 'flow', (k) => { clip(k).fix = { of: 1, why: '글자', pictures: Array(7).fill({ id: 'boat', role: 'prop' }), prompt: '@boat' }; }, /leave 의 fix: Omni Flash 1\.2: 붙일 그림은 6장까지인데 7장/],
  ['그림을 고치는 글의 그림 수', 'muse', (k) => { image(k).fix = { of: 1, why: '글자', needs: Array(11).fill({ id: 'boat' }), prompt: '@Image1' }; }, /boat 의 fix: Muse Image 2: 붙일 그림은 10장까지인데 11장/],
  ['뒤에서 만드는 그림', 'muse', (k) => { image(k).needs.push({ id: 'later' }); k.images.push({ ...image(k), id: 'later', needs: [] }); }, /boat: 붙일 그림을 앞에서 만들지 않음: later/],
  ['없는 배치 그림', 'muse', (k) => { image(k).needs[0].id = 'nope'; }, /boat: layout\/ 에 그림이 없음: nope/],
  ['이름표의 차례', 'muse', (k) => { clip(k).prompt = clip(k).prompt.replace('@Image1', '@Image2'); }, /leave: 글의 그림 이름표.*@Image2.*@Image1/],
  ['이름으로 부르는 이름표', 'flow', (k) => { image(k).prompt = image(k).prompt.replace('@boat-layout', '@other'); }, /boat: 글의 그림 이름표.*@other.*@boat-layout/],
  ['화면 글자', 'muse', (k) => { image(k).text.push('없는 글자'); }, /boat: 화면 글자가 글에 큰따옴표로 없음: "없는 글자"/],
  ['말소리 문장이 두 번', 'muse', (k) => { Object.assign(clip(k), { voice: undefined, prompt: `${clip(k).prompt} "${clip(k).say}" "${clip(k).say}"` }); }, /leave: 말소리 문장이 영상 글에 정확히 한 번 있어야 함\(지금 2번\)/],
  ['따로 받는 해설이 영상 글에도', 'muse', (k) => { clip(k).prompt += clip(k).say; }, /leave: 해설을 따로 받는데/],
  ['해설 글에 문장 없음', 'muse', (k) => { k.voices[0].prompt = '다른 글'; }, /leave: 말소리 문장이 해설 story 의 글에 정확히 한 번 있어야 함\(지금 0번\)/],
  ['없는 해설', 'muse', (k) => { clip(k).voice = 'who'; }, /leave: voices 에 없는 해설: who/],
  ['keep 의 합', 'muse', (k) => { clip(k).keep = 5; }, /kit: keep 의 합 11초가 length 12초와 다름/],
  ['keep 이 seconds 보다 김', 'muse', (k) => { Object.assign(clip(k), { keep: 7 }); }, /leave: keep 7초가 seconds 6초보다 김/],
  ['겹친 id', 'muse', (k) => { clip(k, 1).id = 'boat'; }, /clips\[1\]: id 가 겹침: boat/],
  ['쓸 수 없는 id', 'muse', (k) => { clip(k, 1).id = 'final'; }, /clips\[1\]: id 로 쓸 수 없는 이름: final/],
  ['ASCII 가 아닌 id', 'muse', (k) => { clip(k, 1).id = '도착'; }, /clips\[1\]: id 는 영문 소문자/],
  ['크기와 비율', 'muse', (k) => { k.size = [1920, 1080]; }, /kit: size 와 ratio 가 서로 다름: 1920x1080, 9:16/],
  ['규격에 없는 모델', 'muse', (k) => { k.use.video.model = '모름'; }, /leave: Muse: 규격에 없는 video 모델 모름/],
  ['고치는 글의 이름표', 'muse', (k) => { image(k).fix = { of: 1, why: '글자', needs: [{ id: 'boat' }], prompt: '글자만 고침' }; }, /boat 의 fix: 글의 그림 이름표.*없음.*@Image1/],
  ['영상 고치는 글의 역할', 'muse', (k) => { clip(k).fix = { of: 1, why: '글자', pictures: [{ id: 'boat', role: '모름' }], prompt: '@Image1' }; }, /leave 의 fix: 그림의 role/],
  ['고친 판이 없음', 'muse', (k) => { image(k).fix = { why: '글자', needs: [], prompt: '고침' }; }, /boat 의 fix: of/],
];
for (const [name, spec, change, want] of WRONG) test(`check 어긋남: ${name}`, (t) => hit(look(t, spec, change).errors, want));

const NOTE = [
  ['오래된 규격', 'muse', () => {}, /규격을 확인한 지 60일 지남.*https:/, Date.parse('2027-02-24')],
  ['확인한 날이 없음', 'blank', () => {}, /규격을 확인한 날이 없음/],
  ['값이 null', 'blank', () => {}, /되는 길이를 확인하지 못함\(규격 값이 null\)/],
  ['요금제 조건', 'flow', (k) => { Object.assign(clip(k, 1), { seconds: 12, keep: 6 }); }, /arrive: Omni Flash 1\.2: 12초는 요금제 조건이 있음/],
  ['섞인 역할', 'flow', (k) => { Object.assign(clip(k), { pictures: [{ id: 'boat', role: 'start' }, { id: 'boat', role: 'prop' }], prompt: `${clip(k).prompt} @boat` }); }, /leave: .*섞어 쓸 수 있는지 확인하지 못함/],
  ['권하는 길이', 'muse', (k) => { clip(k).seconds = 20; }, /leave: Muse Video 2: 서비스가 권하는 길이는 12초까지/],
  ['고를 수 있는지 먼저 볼 모델', 'flow', (k) => { k.use.video.model = 'Veo 3.1 Lite'; for (const c of k.clips) c.seconds = 6; }, /Veo 3\.1 Lite: 720p\. 앱에서 이 모델을 고를 수 있는지 화면에서 먼저 봄/],
  ['빠른 말', 'muse', (k) => { const say = '아주 많은 글자를 짧은 시간 안에 모두 읽어야 하는 문장이라서 알아듣기 어려움이 생김'; clip(k).say = say; k.voices[0].prompt = say; }, /leave: 말소리가 1초에 5\.\d자/],
  ['음악을 막는 말', 'muse', (k) => { clip(k).prompt = clip(k).prompt.replace('No music. ', ''); }, /leave: 음악을 따로 까는데/],
  ['말소리를 막는 말', 'muse', (k) => { clip(k, 1).prompt = clip(k, 1).prompt.replace('No speech, no dialogue.', ''); }, /arrive: 말소리가 없어야 하는데/],
  ['제작 메모', 'muse', (k) => { clip(k).prompt += ' (메모: 다시 볼 것)'; }, /leave: 제작 메모로 보이는 낱말.*메모/],
  ['피하라고 한 낱말', 'muse', (k) => { image(k).prompt += ' Blender style.'; }, /boat: Muse: 피하라고 안내한 낱말 blender/],
  ...['<FIRST_FRAME>', '<LAST_FRAME>', '<IMAGE_REF_0>', '<VIDEO_REF_0>'].map((word) => [`피하라고 한 표지 ${word}`, 'flow', (k) => { clip(k).prompt += ` ${word}`; }, new RegExp(`leave: Google Flow: 피하라고 안내한 낱말 ${word.replace(/_?\d?>$/, '').toLowerCase()}`)]),
  ['지원을 밝히지 않은 말소리', 'flow', (k) => { Object.assign(clip(k), { voice: undefined, prompt: `${clip(k).prompt} "${clip(k).say}"` }); }, /leave: Google Flow: ko 말소리를 완전히 지원한다고 밝히지 않음/],
  ['지원을 밝히지 않은 글자', 'flow', () => {}, /boat,leave: Google Flow: ko 화면 글자를/],
];
for (const [name, spec, change, want, now] of NOTE) {
  test(`check 알림: ${name}`, (t) => { const { errors, notes } = look(t, spec, change, now); clean(errors); hit(notes, want); });
}

test('check: 시작과 끝 그림이 둘이면 짧은 상한이 걸리고, 다른 그림과 섞여도 그 상한을 지킴', (t) => {
  const both = (extra, seconds = 12) => (k) => {
    const pictures = [{ id: 'boat', role: 'start' }, { id: 'boat', role: 'end' }, ...extra.map((role) => ({ id: 'boat', role }))];
    Object.assign(clip(k), { seconds, pictures, prompt: `${clip(k).prompt}${extra.length ? ' @boat' : ''}` });
  };
  hit(look(t, 'flow', both([], 16)).errors, /leave: Omni Flash 1\.2: .*start-end.*16초.*3~10초 또는 3~15초/);
  const paid = look(t, 'flow', both([])); // 앱 도움말은 구독이면 15초까지, 개발자 문서는 10초까지
  clean(paid.errors);
  hit(paid.notes, /leave: Omni Flash 1\.2: 12초는 요금제 조건이 있음\(Google AI Plus/);
  hit(paid.notes, /leave: Omni Flash 1\.2: .*API 값은 처음과 끝 그림이면 3~10초/);
  hit(look(t, 'flow', both(['person'])).errors, /leave: Omni Flash 1\.2: .*reference.*12초.*10초까지/);
  clean(look(t, 'muse', (k) => { both([])(k); clip(k).prompt = clip(k).prompt.replace('@Image1', '@Image1 @Image2'); }).errors);
});

test('check: 고치는 글은 자기 앞 판을 붙일 수 있음', (t) => {
  clean(look(t, 'muse', (k) => { image(k).fix = { of: 1, why: '글자', needs: [{ id: 'boat' }], prompt: 'Edit @Image1.' }; }).errors);
  // 상한까지 붙인 그림에 자기 앞 판 영상을 더해도 됨. 영상은 그림의 수에 들지 않음
  clean(look(t, 'muse', (k) => { clip(k).fix = { of: 1, why: '글자', pictures: [...Array(20).fill({ id: 'boat', role: 'prop' }), { id: 'leave', from: 'clip' }], prompt: Array.from({ length: 20 }, (_, i) => `@Image${i + 1}`).join(' ') }; }).errors);
});

test('규격: 입력 방식, 행 고르기, 이름표', (t) => {
  assert.deepEqual([[], ['start'], ['start', 'end'], ['end'], ['person'], ['start', 'person']].map(inputOf), ['text', 'start', 'start-end', 'reference', 'reference', 'reference']);
  const spec = loadSpec(temp(t), 'flow');
  assert.equal(rowsFor(spec, 'video', 'Omni Flash 1.2', ['start', 'person']).cap, 10);
  assert.deepEqual(tagsIn(spec, 'a @boat-1, @boat-1 b @x.'), ['@boat-1', '@x']);
  assert.deepEqual(tagsIn({ tag: { value: '@Image{n}' } }, '@Image1 @Image12 @Imagex'), ['@Image1', '@Image12']);
});

/** 규격을 바꾼 영상 폴더로 check 와 page 가 하는 일을 돌려 종료 코드를 줌. 까닭을 아는 오류(Stop)가 아니면 그대로 던짐. */
function withSpec(dir, name, change) {
  const file = path.join(dir, 'spec', `${name}.json`);
  const good = fs.readFileSync(file, 'utf8');
  const spec = JSON.parse(good);
  change(spec);
  fs.writeFileSync(file, JSON.stringify(spec));
  try {
    const kit = loadKit(dir);
    const rep = checkKit(dir, kit, DAY);
    viewOf(dir, kit);
    return { code: rep.errors.length ? 1 : 0, notes: rep.notes.map((n) => n.what), reason: '' };
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    return { code: e.code, notes: [], reason: `${e.message} ${e.next}` };
  } finally { fs.writeFileSync(file, good); }
}
const MUST = ['kind', 'model', 'input', 'plan'];

test('규격: 칸을 하나씩 빼도 뜻밖의 오류가 없음', (t) => {
  for (const name of serviceNames()) {
    const { dir } = look(t, name);
    const spec = loadSpec(dir, name);
    const drop = (where, change) => {
      const r = withSpec(dir, name, change);
      assert.ok([0, 1, 2].includes(r.code), `${name} ${where}`);
      return r;
    };
    for (const key of Object.keys(JSON.parse(fs.readFileSync(spec.file, 'utf8')))) {
      const r = drop(key, (s) => { delete s[key]; });
      if (['tag', 'rows'].includes(key)) { assert.equal(r.code, 2, key); assert.match(r.reason, new RegExp(key)); } else hit(r.notes, new RegExp(`빠진 칸.*${key}`));
    }
    for (const [i, row] of spec.rows.entries()) {
      for (const key of Object.keys(row)) {
        const r = drop(`rows[${i}].${key}`, (s) => { delete s.rows[i][key]; });
        if (MUST.includes(key)) { assert.equal(r.code, 2, key); assert.match(r.reason, new RegExp(`rows\\[${i}\\]\\.${key}.*${name}\\.json`)); } else hit(r.notes, new RegExp(`빠진 칸.*rows\\[${i}\\]\\.${key}`));
      }
    }
    assert.equal(drop('tag.value', (s) => { delete s.tag.value; }).code, 2);
  }
});

test('규격: 값의 모양이 틀리면 2 와 파일, 칸 이름', (t) => {
  const { dir } = look(t, 'flow');
  const video = (s) => s.rows.find((r) => r.kind === 'video' && r.input.includes('start'));
  const WRONG_SPEC = [
    [(s) => { s.rows = {}; }, /rows/], [(s) => { s.rows[0] = null; }, /rows\[0\]/], [(s) => { video(s).seconds = '3~10'; }, /seconds/], [(s) => { video(s).seconds = [3]; }, /seconds/],
    [(s) => { video(s).only = []; }, /only/], [(s) => { video(s).ratios = '9:16'; }, /ratios/], [(s) => { video(s).ratios = ['세로']; }, /ratios/], [(s) => { video(s).pictures = '여섯'; }, /pictures/],
    [(s) => { video(s).input = 'start'; }, /input/], [(s) => { video(s).input = ['frame']; }, /input/], [(s) => { video(s).kind = 'film'; }, /kind/], [(s) => { video(s).plan = 5; }, /plan/],
    [(s) => { s.tag = '@Image{n}'; }, /tag/], [(s) => { s.tag.value = ''; }, /tag/], [(s) => { s.words.value = 'render'; }, /words/], [(s) => { s.phrases.value.noMusic = 'no music'; }, /phrases/], [(s) => { s.speech = null; }, /speech/], [(s) => { s.recheck = 'https://example.com'; }, /recheck/],
  ];
  for (const [change, re] of WRONG_SPEC) { const r = withSpec(dir, 'flow', change); assert.equal(r.code, 2, String(change)); assert.match(r.reason, re); assert.match(r.reason, /flow\.json/); }
  for (const text of ['null', '[]', '5']) { fs.writeFileSync(path.join(dir, 'spec/flow.json'), text); assert.equal(run('check', '--dir', dir).code, 2, text); }
});

test('규격: 세 문구 가운데 하나만 몰라도 null 로 둘 수 있음', (t) => {
  for (const name of serviceNames()) {
    const { dir } = look(t, name);
    for (const key of Object.keys(PHRASES)) {
      const r = withSpec(dir, name, (s) => { s.phrases.value[key] = null; s.phrases.proof[key] = null; });
      assert.equal(r.code, 0, `${name} ${key}: ${r.reason}`);
      hit(r.notes, /규격에 그 말이 없음/);
      assert.equal(r.notes.some((n) => /근거\(proof\)가 없거나 모자란 값/.test(n) && n.includes(`phrases.${key}`)), false, '모르는 값에는 근거를 묻지 않음');
    }
  }
});

const fileOf = (name) => JSON.parse(fs.readFileSync(path.join(HERE, 'services', `${name}.json`), 'utf8'));
const REAL = serviceNames().filter((n) => n !== 'blank');
/** 규격의 값 모두 [{ where, value, proof }]. 행의 kind 와 input 은 model 의 근거가 함께 보임. */
function cellsOf(spec) {
  const rows = spec.rows.flatMap((r, i) => PROVEN.map((k) => ({ where: `rows[${i}].${k}`, value: r[k], proof: r.proof[k] })));
  const facts = Object.entries(spec).filter(([k]) => !['name', 'rows', 'recheck'].includes(k)).flatMap(([k, f]) => (k === 'phrases' ? Object.entries(f.value).map(([p, value]) => ({ where: `phrases.${p}`, value, proof: f.proof[p] })) : [{ where: k, value: f.value, proof: f.proof }]));
  return [...rows, ...facts];
}
/** 값이 있는데 근거가 없거나, 모르는 값(null)에 근거가 붙은 칸. plan 의 null 은 조건이 없다는 값임. */
const proofGaps = (spec) => cellsOf(spec).filter(({ where, value, proof }) => (value !== null || where.endsWith('.plan')) !== Boolean(proof)).map((c) => c.where);
const TOLD = { source: /^https:\/\/[^\s]+$/, quote: /\S/, checked: /^\d{4}-\d{2}-\d{2}$/ };
/** 근거의 종류에 맞는 것이 다 있지 않은 칸. ours 는 phrases 에서만 됨. */
const basisGaps = (spec) => cellsOf(spec).filter(({ where, proof }) => proof && !(BASES[proof.basis]?.every((k) => TOLD[k].test(proof[k] ?? '')) && Object.keys(proof).every((k) => PROOF.includes(k)) && (proof.basis !== 'ours' || where.startsWith('phrases.')))).map((c) => c.where);

test('규격: 근거가 있어야 하는 칸마다 proof 가 있음', () => {
  for (const name of REAL) {
    assert.deepEqual(proofGaps(fileOf(name)), [], name);
    const row = (change) => { const s = fileOf(name); change(s.rows.findIndex((r) => r.kind === 'video' && r.pictures), s); return proofGaps(s); };
    assert.equal(row((i, s) => { delete s.rows[i].proof.pictures; }).length, 1, '근거 하나를 지운 사본');
    assert.equal(row((i, s) => { delete s.rows[i].proof.plan; }).length, 1, 'plan 은 null 이어도 근거가 있어야 함');
    assert.equal(row((i, s) => { s.rows[i].pictures = null; }).length, 1, 'null 인 칸의 근거');
    assert.equal(row((i, s) => { delete s.phrases.proof.oneShot; }).length, 1, '세 문구가 따로');
    assert.equal(row((i, s) => { delete s.tag.proof; }).length, 1);
  }
});

test('규격: basis 마다 함께 있어야 하는 것이 있음', () => {
  for (const name of REAL) {
    const spec = fileOf(name);
    assert.deepEqual(basisGaps(spec), [], name);
    for (const r of spec.recheck) assert.match(r.url, /^https:/);
    const used = new Set(cellsOf(spec).filter((c) => !c.where.endsWith('.plan')).map((c) => c.proof?.source)); // 약관은 요금 조건(plan)의 근거이면서 다시 볼 주소임
    for (const r of spec.recheck) assert.ok(!used.has(r.url), `값의 근거인 주소는 recheck 에 두지 않음: ${r.url}`);
    for (const key of ['source', 'quote', 'checked']) { const s = fileOf(name); s.rows[0].proof.model[key] = null; assert.deepEqual(basisGaps(s), ['rows[0].model'], key); }
    const ours = fileOf(name);
    ours.rows[0].proof.model = { basis: 'ours' };
    ours.phrases.proof.oneShot = { basis: 'ours' };
    assert.deepEqual(basisGaps(ours), ['rows[0].model'], 'ours 는 phrases 밖에서 안 됨');
  }
});

/** 영상 폴더의 규격을 고침. */
const respec = (dir, name, change) => { const f = path.join(dir, 'spec', `${name}.json`); const spec = JSON.parse(fs.readFileSync(f, 'utf8')); change(spec); fs.writeFileSync(f, JSON.stringify(spec)); };
const aboutAge = (notes) => notes.filter((n) => /일 지남/.test(n));
const aboutApi = (notes, id) => notes.filter((n) => /앱에서 확인하지 못한 값/.test(n) && n.split(': ')[0].split(',').includes(id)).map((n) => /앱에서 확인하지 못한 값: ([^.]*(?:\.[a-zA-Z]+[^.]*)*)\. /.exec(n)[1].split(', '));
/** 12초이고 물건 그림을 붙인 조각. Flow 의 구독 행을 씀. */
const props = (k) => { Object.assign(clip(k), { seconds: 12, pictures: [{ id: 'boat', role: 'prop' }], prompt: clip(k).prompt.replace('the start frame', '@boat') }); };

test('check: 칸 하나만 오래돼도 그 칸의 주소를 알림', (t) => {
  /** 그 칸의 근거만 오래되게 하고 다른 주소로 바꾼 뒤 나온 나이 알림. */
  const aged = (key, change = () => {}) => {
    const { notes, errors } = look(t, 'flow', (k, dir) => {
      change(k);
      respec(dir, 'flow', (s) => {
        const [name, part] = key.split('.');
        const old = (p) => Object.assign(p, { checked: '2026-10-01', source: 'https://example.com/old' });
        if (part) old(s[name].proof[part]);
        else if (s[name]) old(s[name].proof);
        else for (const r of s.rows) if (r.proof[name]) old(r.proof[name]);
      });
    });
    clean(errors);
    return aboutAge(notes);
  };
  const [plain, spoken] = [[() => {}], [(k) => { Object.assign(clip(k), { voice: undefined, prompt: `${clip(k).prompt} "${clip(k).say}"` }); }]];
  const USED = [...['model', 'plan', 'how', 'seconds', 'ratios', 'pictures', 'roles', 'tag', 'tagless', 'language', 'words', 'phrases.oneShot', 'phrases.noSpeech'].map((k) => [k, ...plain]), ['speech', ...spoken], ['only', (k) => { k.use.video.model = 'Veo 3.1 Lite'; }]];
  for (const [key, change] of USED) {
    const got = aged(key, change);
    assert.equal(got.length, 1, key);
    assert.match(got[0], new RegExp(`규격을 확인한 지 86일 지남\\(기준일 2026-10-01\\): ${key}\\. https://example\\.com/old 에서 다시 확인함`), key);
    for (const r of fileOf('flow').recheck) assert.ok(got[0].includes(r.url), `${key}: 다시 볼 주소도 나옴`);
  }
  const bare = (k) => { for (const c of k.clips) Object.assign(c, { pictures: [], text: [], prompt: 'A boat drifts. Single continuous shot. No music. No dialogue.' }); k.images = []; };
  for (const [key, change] of [['sound', () => {}], ['only', () => {}], ['speech', () => {}], ['pictures', bare], ['roles', bare], ['tag', bare], ['tagless', bare], ['phrases.oneShot', (k) => { for (const c of k.clips) c.cuts = true; }]]) assert.deepEqual(aged(key, change), [], `쓰지 않은 칸: ${key}`);
});

test('check: 기준일을 늘 보임', (t) => {
  for (const name of REAL) {
    const { notes } = look(t, name);
    const got = notes.filter((n) => /규격 기준일 \d{4}-\d{2}-\d{2}/.test(n));
    assert.equal(got.length, 1, `${name}: ${notes.join('\n')}`);
    assert.deepEqual([got[0].split(': ')[0], aboutAge(notes)], [`spec/${name}.json`, []]);
  }
  const { notes } = look(t, 'muse', (k, dir) => respec(dir, 'muse', (s) => { s.rows.find((r) => r.kind === 'video').proof.ratios.checked = '2026-12-01'; s.rows.at(-1).proof.ratios.checked = '2026-12-01'; }));
  hit(notes, /규격 기준일 2026-12-01\(ratios\)/);
  for (const [day, want] of [['2026-12-31', 0], ['2027-01-01', 1]]) assert.equal(aboutAge(look(t, 'muse', (k, dir) => respec(dir, 'muse', (s) => { for (const r of s.rows) r.proof.ratios.checked = '2026-12-01'; }), Date.parse(day)).notes).length, want, `${day}: 30일까지는 오래된 것이 아님`);
});

test('page 가 내는 옮겨 적을 줄: 화면을 봐 달라는 말은 늘, 확인하지 못했다는 말은 오늘 확인하지 않은 값만', (t) => {
  const ASK = '마지막 답에 적을 것: 조각을 보내기 전에 서비스 화면에서 길이, 비율, 그림 수 상한을 봐 주십시오. 규격과 다르면 화면이 맞으니 알려 주십시오.';
  const now = new Date(2026, 11, 27, 9).getTime(); // checked 는 이 PC 의 날짜
  const line = (name, change = () => {}) => tellLine(look(t, name, (k, dir) => respec(dir, name, (s) => {
    const proofs = [...s.rows.flatMap((r) => Object.values(r.proof)), ...Object.entries(s).flatMap(([k2, v]) => (k2 === 'phrases' ? Object.values(v.proof) : v?.proof ? [v.proof] : []))];
    change(s, proofs);
  }), now).rep.used, now);
  const today = (s, proofs) => { for (const p of proofs) if (p.checked) p.checked = '2026-12-27'; };
  const ratios = (proof) => (s, proofs) => { today(s, proofs); for (const r of s.rows) if (r.proof.ratios) r.proof.ratios = { ...r.proof.ratios, ...proof }; };
  assert.equal(line('flow'), `${ASK} Google Flow 규격은 규격 기준일의 값이고 다시 확인하지 못함(기준일 2026-12-26).`);
  assert.equal(line('flow', today), ASK, '모두 오늘 확인함');
  assert.equal(line('flow', ratios({ checked: '2026-12-26' })), `${ASK} Google Flow 규격의 비율 값은 규격 기준일의 값이고 다시 확인하지 못함(기준일 2026-12-26).`, '일부만 확인함');
  for (const checked of [null, '2027-01-31', '어제']) assert.equal(line('flow', ratios({ checked })), `${ASK} Google Flow 규격의 비율 값은 확인한 날을 알 수 없음.`, String(checked));
  assert.match(line('blank'), /규격의 [^.]*모델[^.]* 값은 확인한 날을 알 수 없음\.$/);
  const spec = { name: 'x' };
  const keys = [...PROVEN, 'tag', 'tagless', 'language', 'speech', 'text', 'words', 'phrases.noMusic'];
  const all = tellLine(keys.map((key) => ({ key, spec, proof: undefined })), now);
  assert.equal(all.split('규격의 ')[1].split(' 값은')[0].split(', ').filter((x) => x && x !== 'undefined').length, keys.length, all);
});

test('check: API 값에 기대면 그 칸만 알림', (t) => {
  const many = look(t, 'muse', (k) => { Object.assign(clip(k), { pictures: Array.from({ length: 20 }, () => ({ id: 'boat', role: 'prop' })), prompt: `${clip(k).prompt.replace('Open on @Image1', 'Boats')} ${Array.from({ length: 20 }, (_, i) => `@Image${i + 1}`).join(' ')}` }); });
  clean(many.errors);
  assert.equal(aboutApi(many.notes, 'leave').length, 1, '한 조각에 한 줄');
  assert.ok(aboutApi(many.notes, 'leave')[0].includes('pictures'));
  assert.equal(aboutApi(many.notes, 'arrive')[0].includes('pictures'), false, '그림을 붙이지 않은 조각');
  const flow = look(t, 'flow', props);
  clean(flow.errors);
  hit(flow.notes, /leave: Omni Flash 1\.2: 12초는 요금제 조건이 있음/);
  // Flow 도움말은 비율을 "Both aspect ratios" 라고만 적어, 9:16 이라는 값은 개발자 문서의 것임
  assert.deepEqual(aboutApi(flow.notes, 'leave'), [['ratios', 'pictures']], '같은 행의 앱 값(seconds, model, how)은 나오지 않음');
  assert.deepEqual(aboutApi(flow.notes, 'arrive'), [['ratios']]);
  assert.deepEqual(aboutApi(look(t, 'flow', (k) => { props(k); Object.assign(clip(k), { voice: undefined, prompt: `${clip(k).prompt} "${clip(k).say}"` }); }).notes, 'leave'), [['ratios', 'pictures', 'speech']]);
  // 시작 그림을 물건 그림과 섞으면 길이의 상한을 시작과 끝 행에서 가져오므로, 그 행의 길이가 개발자 문서의 것이면 알림
  const mixed = (change) => aboutApi(look(t, 'flow', (k, dir) => { Object.assign(clip(k), { pictures: [{ id: 'boat', role: 'start' }, { id: 'boat', role: 'prop' }], prompt: `${clip(k).prompt} @boat` }); respec(dir, 'flow', change); }).notes, 'leave');
  assert.deepEqual(mixed(() => {}), [['ratios', 'pictures']]);
  assert.deepEqual(mixed((s) => { for (const r of s.rows) if (r.input.includes('start-end') && r.seconds) r.proof.seconds.basis = 'api'; }), [['ratios', 'pictures', 'seconds']]);
  // 화면에서 본 값으로 고치면 그 칸은 빠짐
  const seen = look(t, 'flow', (k, dir) => { props(k); respec(dir, 'flow', (s) => { for (const r of s.rows) if (r.proof.pictures) r.proof.pictures = { basis: 'seen', checked: '2026-12-26' }; }); });
  assert.deepEqual(aboutApi(seen.notes, 'leave'), [['ratios']]);
});

test('check: 세 문구가 빠지면 하나씩 알림, 여러 컷 표시가 있으면 알리지 않음', (t) => {
  for (const name of serviceNames()) assert.deepEqual(Object.keys(fileOf(name).phrases.value).sort(), Object.keys(PHRASES).sort(), `${name}: 문구의 열쇠와 check 가 읽는 열쇠가 같음`);
  const about = (notes) => notes.filter((n) => /에 쓰는 말/.test(n));
  const say = 'The boat glides in from the left.';
  const cut = (more, words) => about(look(t, 'flow', (k) => { Object.assign(clip(k, 1), { prompt: `${say} ${words}`, ...more }); }).notes);
  assert.deepEqual(cut({}, 'Single unbroken scene. No music. No dialogue.'), []);
  const all = cut({}, '');
  assert.equal(all.length, 3, all.join('\n'));
  hit(all, /arrive: 음악을 따로 까는데.*Google Flow 에 쓰는 말: no music\(공식 문구가 아님\)/);
  hit(all, /arrive: 말소리가 없어야 하는데.*Google Flow 에 쓰는 말: no dialogue$/);
  hit(all, /arrive: 한 장면으로 잇는 말이.*cuts.*Google Flow 에 쓰는 말: no scene cuts, single continuous shot, single unbroken scene$/);
  assert.equal(cut({}, 'No scene cuts. No music.').length, 1);
  assert.deepEqual(cut({ cuts: true }, 'No music. No dialogue.'), []);
  assert.equal(cut({ cuts: false }, 'No music. No dialogue.').length, 1);
  hit(look(t, 'flow', (k) => { clip(k).cuts = '여러 컷'; }).errors, /leave: cuts 는 true 나 false/);
  hit(look(t, 'flow', (k, dir) => { clip(k).prompt = clip(k).prompt.replace('No music. ', ''); respec(dir, 'flow', (s) => { delete s.phrases.value.noMusic; }); }).notes, /음악을 따로 까는데.*규격에 그 말이 없음/);
});

test('check: 날짜가 아닌 checked', (t) => {
  const told = (checked) => look(t, 'flow', (k, dir) => respec(dir, 'flow', (s) => { for (const r of s.rows) if (r.proof.ratios) r.proof.ratios.checked = checked; })).notes.filter((n) => /날짜가 아니거나 앞날/.test(n));
  for (const bad of ['2026-13-45', '오늘', '2027-12-26', '2026-02-30', '26-12-26', 20261226]) { const got = told(bad); assert.equal(got.length, 1, String(bad)); assert.match(got[0], new RegExp(`ratios\\(${bad}\\)`)); }
  for (const fine of ['2026-12-26', '2026-12-27']) assert.deepEqual(told(fine), [], `${fine}: 시간대가 앞선 곳의 오늘`);
});

test('check: 쓰인 행의 note 를 알리고 페이지에도 보임', (t) => {
  const write = (s) => { for (const r of s.rows) r.note = r.plan ? '구독 행의 말' : `${r.kind} ${r.input[0]} 행의 말`; };
  const { notes, kit, dir } = look(t, 'flow', (k, d) => { Object.assign(clip(k), { seconds: 12, keep: 6 }); respec(d, 'flow', write); });
  hit(notes, /leave: Omni Flash 1\.2: 구독 행의 말/);
  hit(notes, /arrive: Omni Flash 1\.2: video text 행의 말/);
  assert.equal(notes.some((n) => /start-end 행의 말|reference 행의 말/.test(n)), false, '쓰지 않은 행');
  const service = (id) => viewOf(dir, kit).items.find((x) => x.id === id).service;
  assert.deepEqual([service('leave').note, service('arrive').note], ['구독 행의 말', 'video text 행의 말']);
});

test('check: 사용자가 만든 규격의 근거 없는 값은 막지 않고 알림', (t) => {
  const mine = (change) => look(t, 'blank', (k, dir) => respec(dir, 'blank', (s) => { Object.assign(s.rows[1], { seconds: [2, 8], ratios: ['9:16'], pictures: 3 }); change(s); }));
  const first = mine(() => {});
  clean(first.errors);
  hit(first.notes, /근거\(proof\)가 없거나 모자란 값: .*seconds.*ratios/);
  const all = (r) => { r.proof = Object.fromEntries(['model', 'plan', 'seconds', 'ratios', 'pictures'].map((k) => [k, { basis: 'seen', checked: '2026-12-26' }])); };
  const second = mine((s) => { s.rows.forEach(all); s.tag.proof = { basis: 'seen', checked: '2026-12-26' }; s.rows[1].proof.seconds = { basis: 'app', checked: '2026-12-26' }; s.rows[1].proof.ratios = { basis: 'ours' }; });
  hit(second.notes, /근거\(proof\)가 없거나 모자란 값: seconds, ratios\. /);
  assert.equal(mine((s) => { s.rows.forEach(all); s.tag.proof = { basis: 'seen', checked: '2026-12-26' }; }).notes.some((n) => /근거\(proof\)/.test(n)), false);
  for (const [change, re] of [[(s) => { s.rows[1].proof = '주소'; }, /rows\[1\]\.proof/], [(s) => { s.rows[1].proof = { seconds: '주소' }; }, /rows\[1\]\.proof\.seconds/], [(s) => { s.rows[1].proof = { seconds: { basis: '블로그' } }; }, /app, api, seen, ours/], [(s) => { s.phrases.proof = { noMusic: 5 }; }, /phrases\.proof\.noMusic/], [(s) => { s.tag.proof = []; }, /tag\.proof/]]) assert.throws(() => mine(change), (e) => e.code === 2 && re.test(e.message), String(re));
});

test('규격: 최소를 모르는 길이는 최대만 봄', (t) => {
  const music = (seconds) => look(t, 'flow', (k) => { k.music.seconds = seconds; });
  clean(music(1).errors);
  const pick = (free, seconds) => rowFor({ cap: Infinity, rows: [{ plan: '구독', seconds: [3, 15] }, { plan: null, seconds: free }] }, seconds).plan;
  assert.deepEqual([pick([3, 10], 8), pick([3, 10], 12), pick(null, 12), pick([3, 10], 20), pick([3, 10], undefined)], [null, '구독', null, null, null], '길이를 모르는 무료 행이 있으면 요금제 조건이라고 말하지 않음');
  hit(music(301).errors, /music: Google Flow Music: .*301초.*300초까지/);
});

test('도구와 페이지에 서비스와 모델 이름이 없음', () => {
  const files = [...fs.readdirSync(HERE).filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs') && f !== 'preview-lib.mjs'), ...(fs.existsSync(path.join(HERE, 'page')) ? fs.readdirSync(path.join(HERE, 'page')).map((f) => `page/${f}`) : [])];
  for (const f of files) assert.doesNotMatch(fs.readFileSync(path.join(HERE, f), 'utf8'), /\bmuse\b|\bveo\b|\bomni\b|google|gemini|nano ?banana|lyria|\bsora\b|\bkling\b|runway/i, f);
});

// Windows 의 Node 22.9.0 은 한글이 든 자리에서 여러 단계를 한 번에 만들면 말없이 죽음. common.mjs 의 makeDir 를 씀
test('도구가 폴더 여러 단계를 fs.mkdirSync 한 번으로 만들지 않음', () => {
  for (const f of fs.readdirSync(HERE).filter((n) => n.endsWith('.mjs') && !n.endsWith('.test.mjs'))) assert.doesNotMatch(fs.readFileSync(path.join(HERE, f), 'utf8'), /mkdir(Sync)?\(.*recursive/, f);
});

test('makeDir: 여러 단계를 만들고, 이미 있으면 넘어가고, 파일이 막으면 그 까닭을 던짐', (t) => {
  const root = temp(t);
  const deep = path.join(root, '커피 영상', 'out', 'jobs');
  makeDir(deep);
  makeDir(deep);
  assert.ok(fs.statSync(deep).isDirectory());
  fs.writeFileSync(path.join(root, 'file'), '');
  assert.throws(() => makeDir(path.join(root, 'file')), { code: 'EEXIST' });
  for (const under of ['a', 'a/b']) assert.throws(() => makeDir(path.join(root, 'file', under)), { code: 'ENOTDIR' });
});

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(64)]);
const M4A = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypM4A '), Buffer.alloc(64)]);
const put = (root, slot, kind, buf, more) => save(root, slot, kind, Readable.from([buf]), more);

test('store: 내용으로 종류를 가름', () => {
  assert.deepEqual(sniffImage(PNG), { ext: 'png', w: 1, h: 1 });
  assert.equal(sniffImage(MP4), null);
  assert.deepEqual(sniffVideo(MP4), { ext: 'mp4' });
  assert.equal(sniffVideo(M4A), null);
  assert.deepEqual(sniffSound(M4A), { ext: 'm4a' });
  assert.deepEqual(sniffSound(Buffer.concat([Buffer.from('RIFF1234WAVE'), Buffer.alloc(40)])), { ext: 'wav' });
  assert.equal(sniffSound(PNG), null);
});

test('store: 판을 덮지 않고 늘림. 함께 넣어도 겹치지 않음', async (t) => {
  const root = temp(t);
  const got = await Promise.all(Array.from({ length: 5 }, () => put(root, 'a', 'image', PNG)));
  assert.deepEqual(got.map((g) => g.n).sort(), [1, 2, 3, 4, 5]);
  assert.deepEqual(versions(root, 'a').map((v) => v.n), [1, 2, 3, 4, 5]);
  assert.equal((await put(root, 'b', 'music', M4A)).n, 1);
});

test('store: 틀린 종류, 큰 파일, 끊긴 파일, 뒤늦은 파일은 판이 되지 않고 흔적도 없음', async (t) => {
  const root = temp(t);
  await assert.rejects(put(root, 'a', 'image', MP4), /PNG, JPG, WebP/);
  await assert.rejects(put(root, 'a', 'video', PNG), /MP4, MOV, WebM/);
  await assert.rejects(put(root, 'a', 'image', PNG, { max: 10 }), /너무 큼/);
  await assert.rejects(put(root, 'a', 'image', PNG, { check: () => { throw new Error('나중에 고른 파일'); } }), /나중에 고른 파일/);
  const broken = Readable.from((async function* () { yield PNG; throw new Error('끊김'); })());
  await assert.rejects(save(root, 'a', 'image', broken), /끊김/);
  assert.deepEqual(fs.readdirSync(path.join(root, 'a')), []);
});

test('store: 끊긴 흐름 다섯 가지를 60번씩 넣어도 남는 파일이 없음', async (t) => {
  const root = temp(t);
  const flow = (each) => () => Readable.from((async function* () { yield* each(); })());
  const cut = () => { throw new Error('끊김'); };
  const FLOWS = {
    now: () => new Readable({ read() { this.destroy(new Error('끊김')); } }),
    later: flow(function* () { yield PNG; cut(); }),
    none: () => fs.createReadStream(path.join(root, '없는 파일')),
    gone: () => { const s = Readable.from([PNG]); s.destroy(); return s; },
    fine: flow(function* () { yield PNG; }),
  };
  const loose = [];
  const heard = (e) => loose.push(e.message);
  process.on('uncaughtException', heard).on('unhandledRejection', heard);
  t.after(() => process.off('uncaughtException', heard).off('unhandledRejection', heard));
  const names = Object.keys(FLOWS);
  const got = [];
  for (let i = 0; i < 60; i += 1) got.push(...await Promise.allSettled(names.map((n) => save(root, n, 'image', FLOWS[n]())))); // 한꺼번에 넣으면 파일 여는 일이 밀려 흠이 숨음
  await new Promise((r) => setTimeout(r, 200)); // 뒤늦게 생기는 파일도 봄
  names.forEach((n, i) => {
    const ended = got.filter((_, k) => k % names.length === i).map((g) => g.status);
    assert.deepEqual([...new Set(ended)], [n === 'fine' ? 'fulfilled' : 'rejected'], n);
    assert.equal(fs.readdirSync(path.join(root, n)).length, n === 'fine' ? 60 : 0, `${n} 에 남은 파일`);
  });
  assert.deepEqual(fs.readdirSync(path.join(root, 'fine')).filter((f) => !/^\d+\.png$/.test(f)), []);
  assert.deepEqual(loose, [], '잡히지 않은 오류');
});

test('store: 지우기가 실패해도 저장은 성공', async (t) => {
  const root = temp(t);
  const told = t.mock.method(console, 'error', () => {});
  for (const way of ['unlinkSync', 'rmSync']) t.mock.method(fs, way, () => { throw Object.assign(new Error('EPERM: 백신이 쥠'), { code: 'EPERM' }); });
  assert.deepEqual(await put(root, 'a', 'image', PNG), { n: 1, url: 'upload/a/1.png', w: 1, h: 1 });
  assert.deepEqual(told.mock.calls.map((c) => /지우지 못함\(EPERM\): .*\.part$/.test(c.arguments[0])), [true]);
  await assert.rejects(put(root, 'a', 'image', MP4), /PNG, JPG, WebP/, '실패의 까닭도 그대로');
});

test('치우기: 하루 넘게 그대로인 작업 폴더, 덜 놓은 완성본, 임시 폴더만', async (t) => {
  const [dir, tmp] = [temp(t), temp(t)];
  const DAYS = 86400;
  const aged = (f, days) => { const when = Date.now() / 1000 - days * DAYS; fs.utimesSync(f, when, when); };
  const folder = (root, name, days, inside = days) => { const d = path.join(root, name); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'x'), 'x'); aged(path.join(d, 'x'), inside); aged(d, days); };
  const file = (root, name, days) => { fs.writeFileSync(path.join(root, name), 'x'); aged(path.join(root, name), days); };
  const out = path.join(dir, 'out');
  const id = '0f8fad5b-d9cb-469f-a165-708677289501';
  for (const [name, ...days] of [['.work-aB3dEf', 1.1], ['.work-aB3dE1', 0.9], ['.work-aB3dE2', 1.1, 0], ['.work-내것', 9], ['parts', 9]]) folder(out, name, ...days);
  for (const [name, days] of [[`.${id}.mp4`, 1.1], [`.${id.replace('0f', '1f')}.mp4`, 0.9], [`${id}.mp4`, 9], ['내 영상-1.mp4', 9], ['내 영상-1.json', 9]]) file(out, name, days);
  for (const [name, days] of [['vbg-inspect-aB3dEf', 1.1], ['vbg-inspect-aB3dE1', 0.9], ['vbg-inspect-내것', 9], ['남의 폴더', 9]]) folder(tmp, name, days);
  const left = () => [fs.readdirSync(out).sort(), fs.readdirSync(tmp).sort()];
  const want = [['.work-aB3dE1', '.work-aB3dE2', '.work-내것', 'parts', `.${id.replace('0f', '1f')}.mp4`, `${id}.mp4`, '내 영상-1.json', '내 영상-1.mp4'].sort(), ['vbg-inspect-aB3dE1', 'vbg-inspect-내것', '남의 폴더'].sort()];
  await tidy(dir, { tmp, own: () => false });
  assert.equal(left().flat().length, 14, '주인이 다르면 건드리지 않음');
  await tidy(null, { tmp });
  assert.deepEqual([left()[0].length, left()[1]], [10, want[1]], '영상 폴더가 없으면 임시 폴더만');
  await tidy(dir, { tmp });
  assert.deepEqual(left(), want);
  await tidy(path.join(dir, '없는 폴더'), { tmp });
});

test('add: 읽지 못하는 파일은 2 와 JSON', (t) => {
  const { dir } = look(t, 'muse');
  const file = path.join(dir, 'x.png');
  fs.writeFileSync(file, PNG);
  const add = (env = {}) => vbg(['add', '--dir', dir, '--slot', 'boat', '--file', file], { ...NONE, ...env });
  const check = (r) => { assert.equal(r.code, 2, r.err); assert.match(r.last.reason, /EACCES/); assert.deepEqual(fs.readdirSync(path.join(dir, 'upload/boat')), []); };
  check(add(preload(t, "const fs = require('fs'); fs.createReadStream = () => new (require('stream').Readable)({ read() { this.destroy(Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })); } });")));
  if (process.platform !== 'win32' && process.getuid() !== 0) { fs.chmodSync(file, 0); check(add()); fs.chmodSync(file, 0o644); }
  assert.equal(add().code, 0);
});

/** kit.json 을 고쳐 씀. */
const rewrite = (dir, change) => { const kit = JSON.parse(fs.readFileSync(path.join(dir, 'kit.json'), 'utf8')); change(kit); fs.writeFileSync(path.join(dir, 'kit.json'), JSON.stringify(kit)); };

test('add: 칸 이름이 밖을 가리키면 2', async (t) => {
  const { dir } = look(t, 'muse');
  const good = fs.readFileSync(path.join(dir, 'kit.json'), 'utf8');
  const png = path.join(temp(t), 'x.png');
  fs.writeFileSync(png, PNG);
  const outside = () => fs.readdirSync(path.join(dir, '..')).concat(fs.readdirSync(dir), fs.readdirSync(path.join(dir, 'upload'))).sort();
  const before = outside();
  const BAD = [['../../x', (k) => { k.images[0].id = '../../x'; }], ['../x', (k) => { k.clips[0].id = '../x'; }], ['leave', (k) => { k.clips[1].id = 'leave'; }], ['final', (k) => { k.clips[0].id = 'final'; }], ['5', (k) => { k.voices[0].id = 5; }], ['leave', (k) => { k.voices.push(null); }]];
  for (const [slot, change] of BAD) {
    fs.writeFileSync(path.join(dir, 'kit.json'), good);
    rewrite(dir, change);
    for (const args of [['add', '--slot', slot, '--file', png], ['status'], ['status', '--wait', '1'], ['inspect'], ['inspect', '--slot', slot], ['edit', '--segment', 'a'], ['merge']]) {
      const r = await direct(args[0], '--dir', dir, ...args.slice(1));
      assert.equal(r.code, 2, `${args.join(' ')}: ${r.reason}`);
      assert.match(r.reason, /칸 이름이 맞지 않음.*(images|clips|voices)\[\d\]/, args.join(' '));
    }
    assert.equal((await direct('check', '--dir', dir)).code, 1, 'check 는 목록으로 냄');
    assert.deepEqual(outside(), before, slot);
  }
  assert.equal(run('add', '--dir', dir, '--slot', 'leave', '--file', png).code, 2);
});

test('add 와 status: 넣은 판, 새로 온 것, 다음 할 일', (t) => {
  const { dir } = look(t, 'muse');
  const png = path.join(dir, 'x.dat');
  fs.writeFileSync(png, PNG);
  assert.equal(run('status', '--dir', dir).last.next, '만들 차례: boat, arrive, story, music');
  assert.equal(run('add', '--dir', dir, '--slot', 'boat', '--file', png).code, 0);
  const s = run('status', '--dir', dir, '--wait', '1');
  assert.equal(s.code, 0);
  assert.deepEqual([s.last.fresh, s.last.next], [['boat'], '만들 차례: leave, arrive, story, music']);
  assert.equal(run('status', '--dir', dir, '--wait', '0.002').code, 4);
  assert.equal(run('add', '--dir', dir, '--slot', '없음', '--file', png).code, 2);
  assert.equal(run('add', '--dir', dir, '--slot', 'leave', '--file', png).code, 2);
});

test('status: 옛 판을 쓰는 구간, 받은 뒤 바뀐 그림, 목록에 없는 것, 고칠 차례를 알림', async (t) => {
  const { dir, kit } = look(t, 'muse');
  const root = path.join(dir, 'upload');
  for (const [slot, kind, buf] of [['boat', 'image', PNG], ['leave', 'video', MP4], ['leave', 'video', MP4], ['arrive', 'video', MP4], ['story', 'voice', M4A]]) await put(root, slot, kind, buf);
  const later = new Date(Date.now() + 5000);
  await put(root, 'boat', 'image', PNG);
  fs.utimesSync(path.join(root, 'boat', '2.png'), later, later);
  kit.images[0].fix = { of: 2, why: '글자', needs: [{ id: 'boat' }], prompt: 'Edit @Image1.' };
  fs.writeFileSync(path.join(dir, 'kit.json'), JSON.stringify(kit));
  fs.writeFileSync(path.join(dir, 'edits.json'), JSON.stringify({ segments: [{ id: 'a', slot: 'leave', use: 1 }] }));
  const { last } = run('status', '--dir', dir);
  hit(last.notes, /구간 a: 1판을 쓰는데 2판이 와 있음/);
  hit(last.notes, /leave: 받은 뒤에 붙인 그림이 바뀜\(boat\)/);
  hit(last.notes, /edits\.json 에 없음: arrive, story/);
  assert.equal(last.next, '고치는 글로 다시 받을 것: boat');
});

test('status: BOM 과 깨진 edits.json', async (t) => {
  const { dir } = look(t, 'muse');
  for (let i = 0; i < 2; i += 1) await put(path.join(dir, 'upload'), 'leave', 'video', MP4);
  const edits = path.join(dir, 'edits.json');
  const told = async (text) => { if (text === null) fs.unlinkSync(edits); else fs.writeFileSync(edits, text); const r = await direct('status', '--dir', dir); assert.equal(r.code, 0, r.reason); return r.notes; };
  const list = JSON.stringify({ segments: [{ id: 'a', slot: 'leave', use: 1 }] });
  hit(await told(list), /구간 a: 1판을 쓰는데 2판이 와 있음/);
  hit(await told(`\ufeff${list}`), /구간 a: 1판을 쓰는데 2판이 와 있음/);
  for (const bad of ['{', 'null', '[]', '5', '{"segments": 5}', '{"segments": [null]}', '{"segments": [{"id": "a", "slot": "leave", "use": "1"}]}']) hit(await told(bad), /edits\.json 을 읽지 못해 옛 판을 쓰는 구간과 빠진 조각을 보지 못함/);
  assert.deepEqual(await told(null), [], '아직 없는 것은 빈 것');
});

test('status: 실패한 실행 뒤에도 새 파일을 다시 알림', async (t) => {
  const { dir } = look(t, 'muse');
  await put(path.join(dir, 'upload'), 'boat', 'image', PNG);
  const fail = preload(t, "const tell = console.log; console.log = (x) => { if (/^그림 boat/.test(x)) throw new Error('출력이 끊김'); tell(x); };");
  assert.equal(vbg(['status', '--dir', dir], { ...NONE, ...fail }).code, 5);
  assert.deepEqual(run('status', '--dir', dir).last.fresh, ['boat']);
  assert.deepEqual(run('status', '--dir', dir).last.fresh, []);
});

test('status --wait: 지우고 다시 올린 판', async (t) => {
  const { dir } = look(t, 'muse');
  const [root, seen] = [path.join(dir, 'upload'), path.join(dir, 'out/seen.json')];
  const fresh = async () => (await direct('status', '--dir', dir)).fresh;
  const when = (name, at) => fs.utimesSync(path.join(root, 'boat', name), at, at);
  await put(root, 'boat', 'image', PNG);
  when('1.png', 1000);
  assert.deepEqual([await fresh(), await fresh()], [['boat'], []]);
  fs.unlinkSync(path.join(root, 'boat/1.png'));
  await put(root, 'boat', 'image', PNG);
  const again = run('status', '--dir', dir, '--wait', '0.002');
  assert.deepEqual([again.code, again.last.fresh], [0, ['boat']]);
  await put(root, 'boat', 'image', PNG);
  assert.deepEqual(await fresh(), ['boat']);
  when('1.png', 2000);
  fs.unlinkSync(path.join(root, 'boat/2.png'));
  assert.deepEqual(await fresh(), [], '나중 판을 지워 앞 판이 남은 것은 새로 온 것이 아님');
  for (const [old, want] of [['{"boat":1}', []], ['{"boat":0}', ['boat']], ['{}', ['boat']], ['null', ['boat']], ['{', ['boat']]]) { fs.writeFileSync(seen, old); assert.deepEqual(await fresh(), want, `옛 기록 ${old}`); }
});

test('status --wait: 도중에 kit.json 이 깨져도 이어감', async (t) => {
  const { dir } = look(t, 'muse');
  const kit = path.join(dir, 'kit.json');
  const good = fs.readFileSync(kit, 'utf8');
  t.mock.method(console, 'log', () => {});
  /** 기다리기 시작한 뒤에 그 일을 함. */
  const during = (minutes, act) => { const wait = runStatus(dir, minutes); setTimeout(act, 200); return wait; };
  const got = await during('1', () => { fs.writeFileSync(kit, '{'); put(path.join(dir, 'upload'), 'boat', 'image', PNG); });
  assert.deepEqual([got.code, got.fresh], [0, ['boat']]);
  hit(got.notes, /kit\.json 을 읽지 못해 앞의 칸 목록을 씀.*바른 JSON/);
  for (const [bad, re] of [['{', /바른 JSON/], [good.replace('"boat"', '"../boat"'), /칸 이름이 맞지 않음/]]) {
    fs.writeFileSync(kit, good);
    await assert.rejects(during('0.015', () => fs.writeFileSync(kit, bad)), (e) => e.code === 2 && re.test(e.message), '시간이 다 되어도 틀리면 그 까닭');
  }
  fs.writeFileSync(kit, good);
  await assert.rejects(during('0.015', () => { fs.writeFileSync(kit, '{'); setTimeout(() => fs.writeFileSync(kit, good), 100); }), { code: 4 }, '고친 뒤에는 앞의 잘못을 말하지 않음');
});

test('인자: 모르는 것, 값 없는 것은 2. = 로 붙여도 됨', (t) => {
  assert.deepEqual(parseArgs(['--a=1', '--b'], { a: 'value', b: 'flag' }), { a: '1', b: true });
  assert.equal(run('check', '--모름').code, 2);
  assert.equal(run('check', '--dir').code, 2);
  assert.equal(run('check', '--dir', temp(t)).code, 2);
  assert.equal(run('없는명령').code, 2);
  assert.equal(run('--help').code, 0);
});

test('kit.json 이 바른 JSON 이 아니면 2 와 까닭', (t) => {
  const { dir } = look(t, 'muse');
  fs.writeFileSync(path.join(dir, 'kit.json'), '{');
  const r = run('check', '--dir', dir);
  assert.equal(r.code, 2);
  assert.match(r.last.reason, /바른 JSON 이 아님/);
});

test('check: 모양이 틀린 필드는 까닭과 함께 어긋남. 그때는 --force 로도 페이지를 만들지 않음', (t) => {
  const broken = [
    [(k) => { k.clips[0].meaning = '글 하나'; }, /meaning 는 글의 목록/], [(k) => { k.images[0].look = '글 하나'; }, /look 는 글의 목록/],
    [(k) => { k.images[0].text = '글'; }, /text 는 글의 목록/], [(k) => { k.images[0].needs = 'boat-layout'; }, /needs 는 붙일 그림의 목록/],
    [(k) => { k.clips[0].pictures = [{ role: 'start' }]; }, /pictures 는 붙일 그림의 목록/], [(k) => { k.clips[0].say = 5; }, /say 는 글이어야/],
    [(k) => { k.clips[0].fix = '고침'; }, /fix 는 \{ \}/], [(k) => { k.clips[0].fix = { of: 1, why: '까닭', prompt: '글', pictures: 'x' }; }, /fix: pictures 는 붙일 그림의 목록/],
    [(k) => { k.clips[0] = '조각'; }, /clips\[0\]: \{ \}/], [(k) => { k.music = '음악'; }, /music: \{ \}/],
  ];
  for (const [change, re] of broken) hit(look(t, 'muse', change).errors, re);
  const { dir, kit } = look(t, 'muse', broken[0][0]);
  fs.writeFileSync(path.join(dir, 'kit.json'), JSON.stringify(kit));
  assert.deepEqual([run('check', '--dir', dir).code, run('page', '--dir', dir, '--force').code, fs.existsSync(path.join(dir, 'index.html'))], [1, 1, false]);
});

test('check: 목록이 아닌 images, clips, voices', async (t) => {
  const { dir } = look(t, 'muse');
  const good = fs.readFileSync(path.join(dir, 'kit.json'), 'utf8');
  const png = path.join(dir, 'x.png');
  fs.writeFileSync(png, PNG);
  for (const key of ['images', 'clips', 'voices']) {
    for (const value of [{}, '글', 5, false]) {
      fs.writeFileSync(path.join(dir, 'kit.json'), good);
      rewrite(dir, (k) => { k[key] = value; });
      const r = await direct('check', '--dir', dir);
      assert.equal(r.code, 1, `${key} ${JSON.stringify(value)}: ${r.reason}`);
      hit(r.errors.map((e) => e.what), new RegExp(`^${key} 는 목록이어야 함`));
    }
    for (const args of [['add', '--slot', 'boat', '--file', png], ['status'], ['page', '--force'], ['inspect'], ['merge']]) {
      const r = await direct(args[0], '--dir', dir, ...args.slice(1));
      assert.equal(r.code, 2, args[0]);
      assert.match(r.reason, new RegExp(`kit\\.json 의 ${key} 는 목록이어야 함`));
    }
    rewrite(dir, (k) => { k[key] = null; });
    assert.equal((await direct('status', '--dir', dir)).code, 0, 'null 은 빈 목록');
  }
  rewrite(dir, (k) => { k.voices = '글'; });
  assert.deepEqual([run('check', '--dir', dir).code, run('add', '--dir', dir, '--slot', 'boat', '--file', png).code], [1, 2]);
});

test('status: 붙일 그림의 목록이 아닌 needs 와 pictures 는 2', async (t) => {
  const { dir } = look(t, 'muse');
  const good = fs.readFileSync(path.join(dir, 'kit.json'), 'utf8');
  for (const [where, change] of [['boat 의 needs', (k, v) => { k.images[0].needs = v; }], ['leave 의 pictures', (k, v) => { k.clips[0].pictures = v; }], ['boat 의 pictures', (k, v) => { k.images[0].pictures = v; }], ['music 의 needs', (k, v) => { k.music.needs = v; }]]) {
    for (const value of [{}, 5, '글', [null], [5]]) {
      fs.writeFileSync(path.join(dir, 'kit.json'), good);
      rewrite(dir, (k) => change(k, value));
      const r = await direct('status', '--dir', dir);
      assert.deepEqual([r.code, r.reason, /check 로 어긋남을 보고/.test(r.next)], [2, `붙일 그림의 목록이 아님: ${where}`, true], JSON.stringify(value));
      assert.equal((await direct('check', '--dir', dir)).code, 1, `${where} ${JSON.stringify(value)}`);
    }
    rewrite(dir, (k) => change(k, null));
    assert.equal((await direct('status', '--dir', dir)).code, 0, 'null 은 빈 목록');
  }
});

test('inspect, edit, merge: size 나 fps 가 없거나 틀리면 2', async (t) => {
  const { dir } = look(t, 'muse');
  await put(path.join(dir, 'upload'), 'leave', 'video', MP4);
  fs.writeFileSync(path.join(dir, 'edits.json'), JSON.stringify({ segments: [{ id: 'a', slot: 'leave', use: 1 }] }));
  const good = fs.readFileSync(path.join(dir, 'kit.json'), 'utf8');
  const [all, film] = [[['inspect'], ['edit', '--segment', 'a'], ['merge']], [['edit', '--segment', 'a'], ['merge']]];
  for (const [key, commands, values] of [['size', all, [null, 5, '1080x1920', [1080], [1080, 1921], [null, null]]], ['fps', film, [null, 0, '스물넷', 120]]]) {
    for (const value of values) {
      fs.writeFileSync(path.join(dir, 'kit.json'), good);
      rewrite(dir, (k) => { k[key] = value; });
      for (const args of commands) {
        const r = await direct(args[0], '--dir', dir, ...args.slice(1));
        assert.deepEqual([r.code, /check 로 어긋남을 보고/.test(r.next)], [2, true], `${args[0]} ${JSON.stringify(value)}: ${r.reason}`);
        assert.match(r.reason, new RegExp(`^kit\\.json 의 ${key} 가 없거나 맞지 않음`));
      }
      assert.equal((await direct('check', '--dir', dir)).code, 1, `${key} ${JSON.stringify(value)}`);
    }
  }
});

test('inspect: 그림의 비율을 읽을 수 없으면 2', async (t) => {
  const { dir } = look(t, 'muse');
  await put(path.join(dir, 'upload'), 'boat', 'image', PNG);
  rewrite(dir, (k) => { k.images[0].ratio = '세로'; });
  const r = await direct('inspect', '--dir', dir, '--slot', 'boat');
  assert.equal(r.code, 2);
  assert.match(r.reason, /boat: ratio 는 "9:16" 같은 글이어야 함: 세로/);
});

test('check: 앞 조각의 영상은 붙일 수 있고, 뒤나 없는 조각은 어긋남', (t) => {
  const join = (id) => (k) => { k.clips.push({ ...structuredClone(k.clips[0]), id: 'after', prompt: 'The boat keeps moving. No music. No dialogue.', say: undefined, voice: undefined, text: [], fix: undefined, pictures: [{ id, from: 'clip' }] }); k.length += k.clips[0].keep ?? k.clips[0].seconds; };
  const first = look(t, 'muse').kit.clips[0].id;
  for (const name of serviceNames()) clean(look(t, name, join(first)).errors);
  for (const id of ['after', 'none']) hit(look(t, 'muse', join(id)).errors, /붙일 영상을 앞에서 만들지 않음/);
  const both = (turn) => (k) => { join(first)(k); const x = k.clips.at(-1); x.prompt += ' @Image1'; x.pictures = turn([{ id: 'boat', role: 'person' }, ...x.pictures]); };
  clean(look(t, 'muse', both((l) => l)).errors);
  hit(look(t, 'muse', both((l) => l.reverse())).errors, /after: 붙일 영상은 붙일 그림을 모두 적은 뒤에/);
});

test('도구가 만들지 않은 index.html 은 init 과 page 가 덮지 않음', (t) => {
  const { dir } = look(t, 'muse');
  const file = path.join(dir, 'index.html');
  fs.writeFileSync(file, '<h1>내 첫 화면</h1>');
  assert.equal(run('page', '--dir', dir).code, 2);
  assert.equal(fs.readFileSync(file, 'utf8'), '<h1>내 첫 화면</h1>');
  fs.unlinkSync(file);
  assert.deepEqual([run('page', '--dir', dir).code, run('page', '--dir', dir).code], [0, 0], '도구가 만든 것은 다시 만듦');
  const site = temp(t);
  fs.writeFileSync(path.join(site, 'index.html'), '내 것');
  assert.equal(run('init', '--dir', site).code, 2);
  assert.deepEqual(fs.readdirSync(site), ['index.html']);
});

test('check: 20MB 넘는 배치 그림은 어긋남, 풀지 않은 & 는 알림', (t) => {
  const svg = (body) => (_, dir) => fs.writeFileSync(path.join(dir, 'layout/boat-layout.svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="90" height="160">${body}</svg>`);
  const about = (body) => { const { errors, notes } = look(t, 'muse', svg(body)); return [errors, notes.filter((n) => /&/.test(n))]; };
  const [big] = [about('<text>A &amp; B</text>'.padEnd(20e6 + 1, ' '))];
  assert.equal(big[0].length, 1);
  assert.match(big[0][0], /^boat: 배치 그림이 20MB 보다 큼: boat-layout/);
  for (const bad of ['<text>A & B</text>', '<text>A&nbsp;B</text>', '<a href="x?a=1&b=2"/>']) {
    const [errors, notes] = about(bad);
    clean(errors);
    assert.equal(notes.length, 1, bad);
    assert.match(notes[0], /boat-layout.*&amp;/);
  }
  for (const fine of ['<text>A &amp; B &#38; C &#x26; &lt;</text>', '<style><![CDATA[a & b]]></style>', '<!-- A & B -->']) assert.deepEqual(about(fine), [[], []], fine);
  // 큰 그림은 --force 로 넘어가고, 페이지는 없는 그림으로 보임
  const { dir } = look(t, 'muse', svg(' '.repeat(20e6)));
  assert.deepEqual([run('page', '--dir', dir).code, run('page', '--dir', dir, '--force').code, viewOf(dir, loadKit(dir)).layouts], [1, 0, {}]);
});

test('배치 그림: 작은따옴표로 쓴 SVG 도 크기를 읽고, 없으면 한 번만 적어 넣음', (t) => {
  const { dir, kit } = look(t, 'muse');
  const file = path.join(dir, 'layout/boat-layout.svg');
  const shown = (root) => { fs.writeFileSync(file, `${root}<rect width="10" height="10"/></svg>`); return viewOf(dir, kit).layouts['boat-layout']; };
  const ns = "xmlns='http://www.w3.org/2000/svg'";
  assert.deepEqual([shown(`<svg ${ns} width='90' height = '160px'>`)].map(({ w, h }) => [w, h]), [[90, 160]]);
  const filled = shown(`<svg ${ns} width='100%' height='100%'>`);
  assert.deepEqual([filled.w, filled.h], kit.size);
  const root = /<svg[^>]*>/.exec(Buffer.from(filled.url.split(',')[1], 'base64').toString())[0];
  assert.deepEqual(root.match(/\s(width|height)\b/g), [' width', ' height']);
});
