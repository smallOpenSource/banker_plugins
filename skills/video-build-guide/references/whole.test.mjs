/* 처음부터 끝까지: 공백과 한글이 든 폴더에서 틀을 만들고, 조각을 받고, 재고, 편집하고, 합침. 종료 코드 표의 시험. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { CODE, HERE } from './common.mjs';
import { make, run, skip, temp, tone } from './lab.test.mjs';

const vbg = (...args) => { const r = run(args); return { ...r.last, code: r.code, out: r.out, err: r.err }; };
const ok = (r) => { assert.equal(r.code, 0, `${r.reason}\n${r.err}`); return r; };
const edit = (dir, name, fn) => { const f = path.join(dir, name); const data = JSON.parse(fs.readFileSync(f, 'utf8')); fs.writeFileSync(f, JSON.stringify(fn(data) ?? data)); };

test('처음부터 끝까지', { skip }, (t) => {
  const root = temp(t);
  const dir = path.join(root, '내 영상 폴더 (첫째)');
  ok(vbg('init', '--dir', dir));
  edit(dir, 'kit.json', (k) => { k.size = [320, 568]; k.ratio = '320:568'; k.length = 4; for (const c of k.clips) Object.assign(c, { seconds: 2, keep: 2 }); });
  ok(vbg('check', '--dir', dir));
  ok(vbg('page', '--dir', dir));
  const from = path.join(root, '받은 것');
  make(path.join(from, 'a.mp4'), { seconds: 2.2 });
  make(path.join(from, 'b.mp4'), { seconds: 2.2, picture: 'mandelbrot', size: [360, 640], fps: 30 });
  tone(path.join(from, '해설.wav'), 'sine=600:r=48000', 1.4);
  tone(path.join(from, '음악.wav'), 'sine=150:r=48000', 3);
  for (const [slot, file] of [['leave', 'a.mp4'], ['arrive', 'b.mp4'], ['story', '해설.wav'], ['music', '음악.wav']]) ok(vbg('add', '--dir', dir, '--slot', slot, '--file', path.join(from, file)));
  assert.deepEqual(ok(vbg('status', '--dir', dir)).fresh, ['leave', 'arrive', 'story', 'music']);
  ok(vbg('inspect', '--dir', dir));
  edit(dir, 'edits.json', () => ({ segments: [{ id: 'one', slot: 'leave', use: 1, end: 2, why: '끝이 흔들림' }, { id: 'two', slot: 'arrive', use: 1, end: 2 }], narration: [{ slot: 'story', use: 1, segment: 'one', at: 0.3 }], music: { slot: 'music', use: 1 } }));
  assert.match(ok(vbg('edit', '--dir', dir, '--segment', 'two')).notes.join(), /구간 two: 조각의 앞이나 뒤를 잘랐는데 까닭\(why\)이 없음/);
  const film = ok(vbg('merge', '--dir', dir));
  assert.ok(film.file.startsWith(path.join(dir, 'out')) && fs.existsSync(film.file), film.file);
  assert.match(film.credit, /AI 로 만들었다고 밝히/);
  // 보낼 글이 있고, 할 일은 그 뒤 출력의 맨 끝에 옴
  const [, sent, last] = /\n\[보낼 글\]\n([^]*?)\n\[보낼 글 끝\]\n([^\n]*)\n$/.exec(film.out);
  assert.ok(sent.startsWith(`완성본 보고(사용자께 드리는 보고이며, 올릴 글이 아님)\n완성본: ${film.file}\n길이: 4.00초, 크기: 320x568, 초당 24장\n`), sent);
  assert.match(sent, /\n- one: 0\.00초 ~ 2\.00초, [^\n]*\n- two: 2\.00초 ~ 4\.00초\(영상의 끝\), [^\n]*\n잘라 낸 곳: [^\n]*2\.00초 ~ 2\.\d+초\(받은 조각의 시각\)를 뺐습니다[^\n]*완성본의 2\.00초\(one 의 끝\)입니다\. 까닭: 끝이 흔들림 \/ [^\n]*완성본의 4\.00초\(two 의 끝\)입니다\n동작이 끝나기 전에 끝날 수 있음: 완성본 2\.00초\(one 의 끝\), 4\.00초\(two 의 끝\)[^\n]*\n받은 조각의 소리\(크기를 맞추기 전\): -[\d.]+ LUFS, 가장 큰 순간 -[\d.]+ dBTP\([^\n]*\n완성본의 소리: 있음\(들림\)\. 크기를 맞춘 뒤 전체 -1[56][\d.]* LUFS, [^\n]* dBTP\. 이 소리가 무엇인지\(말소리, 음악, 효과음\)는 도구가 가리지 못하니 직접 들어 주십시오\n계획한 길이: 4초와 같음\n/);
  assert.equal(Object.keys(JSON.parse(last)).at(-1), 'next');
  assert.match(film.next, /\[보낼 글\] 과 \[보낼 글 끝\] 사이를 글자 그대로 마지막 답으로 보냄.*글에 없는 시각과 장면은 짐작하지 않음\. /);
  const lines = sent.split('\n');
  assert.ok(film.next.endsWith(`마지막 답의 첫 줄은 '${lines[0]}', 끝 줄은 '${lines[lines.length - 1]}' 이고 그 사이까지 모두 ${lines.length}줄임. 새로 쓴 요약은 마지막 답이 아님`), film.next);
  assert.equal(fs.readdirSync(path.join(dir, 'out')).some((f) => f.startsWith('.')), false);
  ok(vbg('inspect', '--file', film.file));
  assert.deepEqual(fs.readdirSync(from).sort(), ['a.mp4', 'b.mp4', '음악.wav', '해설.wav'].sort());
});

test('종료 코드의 뜻이 한 표에 있고 도움말과 같음', () => {
  assert.deepEqual(CODE, { ok: 0, fix: 1, input: 2, ffmpeg: 3, notYet: 4, failed: 5 });
  const { out } = run(['--help']);
  for (const word of ['0 됨', '1 고칠 것', '2 인자나 자료 잘못', '3 ffmpeg 없음', '4 아직', '5 ffmpeg 실패']) assert.ok(out.includes(word), word);
});

test('깨진 영상은 고칠 것(1)이나 실패(5)로 알리고, 마지막 줄은 늘 JSON 임', { skip }, (t) => {
  const file = path.join(temp(t), 'broken.mp4');
  fs.writeFileSync(file, Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(4000, 9)]));
  const r = vbg('inspect', '--file', file);
  assert.equal(r.code, 1);
  assert.match(r.reason, /읽을 수 없는 파일/);
});

test('ffmpeg 없이 되는 명령: init, check, page, add, status', (t) => {
  const none = { FFMPEG_PATH: '/없음/ffmpeg' };
  const dir = path.join(temp(t), 'v');
  const file = path.join(HERE, 'whole.test.mjs');
  const code = (...a) => run(a, none).code;
  assert.deepEqual([code('init', '--dir', dir), code('check', '--dir', dir), code('page', '--dir', dir), code('status', '--dir', dir)], [0, 0, 0, 0]);
  assert.equal(code('add', '--dir', dir, '--slot', 'boat', '--file', file), 2); // 그림이 아님
  assert.equal(code('merge', '--dir', dir), 2); // 편집 목록이 비어 있어 ffmpeg 를 찾기 전에 끝남
});
