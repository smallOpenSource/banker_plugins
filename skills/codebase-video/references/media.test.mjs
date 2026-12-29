// media.mjs 시험. 영상은 ffmpeg 로 그 자리에서 만듦. 실행: node --test references/media.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { findProgram, run } from './common.mjs';
import { PAD, bake, cropText, edgeBand, grid, inspect, median, oddFrames, readStream, sheet, wholePng } from './media.mjs';
import { cbv, makeProject, needs, pixels, png, realFfmpeg, tempDir } from './test-kit.test.mjs';

const real = needs('ffmpeg');
const VIDEO = { size: [160, 90], fps: 10 };

test('모음 그림 칸, 가운데값, 더 그린 가장자리를 잘라 내는 식', () => {
  assert.deepEqual([1, 3, 4, 6, 12].map(grid), [[1, 1], [3, 1], [2, 2], [3, 2], [4, 3]]);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(cropText([960, 540]), `crop=iw*960/${960 + 2 * PAD}:ih*540/${540 + 2 * PAD}`);
});

test('영상 정보 읽기: 형식, 색, 크기, 소리', () => {
  const s = readStream('  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709, progressive), 960x540 [SAR 1:1], 24 fps, 24 tbr\n  Stream #0:1: Audio: aac');
  assert.deepEqual(s, { codec: 'h264', pixel: 'yuv420p', color: 'tv, bt709, progressive', size: [960, 540], fps: 24, sound: true });
});

test('가장자리 띠: 맨 바깥 줄만 다른 그림에서 큼', () => {
  const [w, h] = [40, 20];
  const px = new Uint8Array(w * h).fill(100);
  assert.equal(edgeBand(px, w, h), 0);
  px.fill(130, 0, w);
  assert.equal(edgeBand(px, w, h), 30);
});

// 실제 렌더의 화면 아래 16줄(맨 바깥 줄부터). 책상 아래의 부드러운 그림자이고 띠가 없음
const SHADE = [
  [84, 86, 86, 91, 97, 101, 109, 129, 153, 172, 182, 186, 191, 193, 194, 197],
  [78, 82, 86, 90, 94, 100, 109, 126, 149, 164, 175, 180, 185, 187, 190, 192],
];
// 아래 변에 그림자가 걸린 그림. 왼쪽 반과 오른쪽 반에 실측 열을 하나씩. 바깥 n 줄은 more 만큼 밝힘
function shaded([w, h], n = 0, more = 0) {
  return Uint8Array.from({ length: w * h }, (_, i) => {
    const [x, k] = [i % w, h - 1 - Math.floor(i / w)];
    return SHADE[x < w / 2 ? 0 : 1][Math.min(k, 15)] + (k < n ? more : 0);
  });
}
test('가장자리 띠: 화면 끝에 걸린 부드러운 그림자는 띠가 아님', () => {
  for (const [w, h] of [[320, 180], [1920, 1080]]) assert.ok(edgeBand(shaded([w, h]), w, h) <= 3, `${w}x${h}`);
});
test('가장자리 띠: 그림자와 고른 기울기 위의 1~5줄 띠도 잡음', () => {
  const [w, h] = [320, 180];
  for (const n of [1, 2, 3, 4, 5]) {
    for (const more of [15, -15]) assert.ok(edgeBand(shaded([w, h], n, more), w, h) > 3, `그림자 ${n}줄 ${more}`);
    for (const slope of [1, -1, 3, -3]) {
      const px = Uint8Array.from({ length: w * h }, (_, i) => 120 + slope * Math.min(i % w, 30) + (i % w < n ? 15 : 0));
      assert.ok(edgeBand(px, w, h) > 3, `기울기 ${slope}, ${n}줄`);
    }
  }
});

// 160x88 회색 장들. spots(i) 는 i 번째 장의 둥근 물건들 { x, y, r, c }
function film(count, spots, back = () => 200) {
  return Array.from({ length: count }, (_, i) => Uint8Array.from({ length: 160 * 88 }, (__, k) => {
    const [x, y] = [k % 160, Math.floor(k / 160)];
    return spots(i).reduce((v, o) => {
      const in01 = Math.max(0, Math.min(1, o.r - Math.hypot(x - o.x, y - o.y) + 0.5));
      return v * (1 - in01) + o.c * in01;
    }, back(x, i));
  }));
}
test('한 장만 다른 곳: 굴러와 멈춘 작은 공이 깨진 장을 찾음. 다른 공이 지나가고 있어도', () => {
  const at = (i) => 80 - Math.max(0, 16 - i) ** 2 / 6;
  const ball = (i) => [{ x: at(i), y: 60, r: 3, c: 120 }, ...(i === 18 ? [{ x: at(i), y: 58, r: 2, c: 40 }] : [])];
  assert.deepEqual(oddFrames(film(24, ball)), [18]);
  assert.deepEqual(oddFrames(film(24, (i) => [...ball(i), { x: 4 * i, y: 15, r: 5, c: 60 }])), [18]);
  assert.deepEqual(oddFrames(film(24, (i) => (i === 18 ? ball(17) : ball(i)))), []);
});
test('한 장만 다른 곳: 지나가고, 튀어 오르고, 떨리고, 쏟아지고, 화면이 움직이고, 장면이 바뀌는 것은 아님', () => {
  const fine = {
    ...Object.fromEntries([2, 5, 8, 14, 20].map((v) => [`한 장에 ${v}화소`, film(30, (i) => [{ x: v * i - 10, y: 44, r: 4, c: 60 }])])),
    ...Object.fromEntries([8, 12, 20].map((n) => [`${n}장마다 튐`, film(30, (i) => [{ x: 80, y: 70 - 160 * (i % n) / n * (1 - (i % n) / n), r: 6, c: 60 }])])),
    '떨림': film(30, (i) => [{ x: 80 + (i % 2) * 5, y: 44, r: 7, c: 60 }]),
    '두 장짜리 깜박임': film(30, (i) => (i === 10 || i === 11 ? [] : [{ x: 80, y: 44, r: 3, c: 60 }])),
    '쏟아짐': film(30, (i) => Array.from({ length: 40 }, (_, k) => ({ x: 70 + (k * 7) % 20, y: -60 + (i * (6 + k % 3) + k * 13) % 160, r: 2, c: 70 }))),
    '화면이 옆으로': film(30, (i) => [{ x: 40 + i, y: 40, r: 9, c: 60 }], (x, i) => 200 + 20 * Math.sin((x - i) / 3)),
  };
  for (const [name, frames] of Object.entries(fine)) assert.deepEqual(oddFrames(frames), [], name);
  // 한 장짜리 장면은 견줄 짝이 없음
  assert.deepEqual(oddFrames(film(20, (i) => (i === 10 ? [{ x: 80, y: 44, r: 9, c: 60 }] : [])), [10, 11]), []);
});

test('장 확인: 머리, 크기, 마지막 조각, 압축을 푼 길이가 모두 맞아야 온전한 장', async (t) => {
  const file = path.join(tempDir(t), 'a.png');
  const good = png(40, 20);
  const see = async (bytes, w = 40, h = 20) => { fs.writeFileSync(file, bytes); return wholePng(file, w, h); };
  const holed = Buffer.from(good).fill(0, good.length - 40, good.length - 25);
  assert.equal(await see(good), true);
  for (const [why, bytes] of Object.entries({
    '0바이트': Buffer.alloc(0), '1바이트': good.subarray(0, 1), '반쪽': good.subarray(0, good.length >> 1), 'IEND 없음': good.subarray(0, -12),
    '가운데가 0': holed, '다른 형식': Buffer.concat([Buffer.from('JFIF'), good.subarray(4)]),
  })) assert.equal(await see(bytes), false, why);
  assert.deepEqual([await see(good, 40, 21), await see(good, 41, 20)], [false, false]);
  const tall = Buffer.from(good);
  tall.writeUInt32BE(21, 20);
  assert.equal(await see(tall, 40, 21), false, '머리의 크기는 맞고 자료가 한 줄 모자람');
  assert.equal(await wholePng(file + '.none', 40, 20), false);
});

// 장마다 식으로 만든 그림 폴더. 원이 천천히 움직임
async function drawFrames(dir, name, count, extra = '') {
  const out = path.join(dir, name);
  fs.mkdirSync(out, { recursive: true });
  const [w, h] = [VIDEO.size[0] + 2 * PAD, VIDEO.size[1] + 2 * PAD];
  // drawbox 의 자리 식은 5.0 전의 ffmpeg 에서 장마다 계산되지 않아 overlay 로 움직임
  const graph = `color=c=0xd8c8b0:s=${w}x${h}:r=10[b];color=c=0x446688:s=30x30:r=10[s];[b][s]overlay=x=30+2*t*10:y=40:format=rgb${extra},format=rgb24`;
  const r = await run(findProgram('ffmpeg'), ['-v', 'error', '-y', '-f', 'lavfi', '-i', graph, '-frames:v', String(count), '-start_number', '0', path.join(out, '%05d.png')]);
  assert.equal(r.code, 0, r.err);
}
const WANT = { frames: 30, cuts: [16], size: VIDEO.size };

async function baked(t, extra) {
  const dir = tempDir(t);
  await drawFrames(dir, '01-a', 16, extra);
  await drawFrames(dir, '02-b', 14, ",negate");
  const out = path.join(dir, '완성 본.mp4');
  await bake(dir, ['01-a', '02-b'], VIDEO, out);
  return out;
}

test('굽기: 장면 2개짜리 정상 영상은 흠이 없고 형식과 장 수가 맞음', real, async (t) => {
  const r = await inspect(await baked(t, ''), WANT);
  assert.deepEqual([r.faults, r.size, r.frames, r.fps], [[], VIDEO.size, 30, 10]);
});

// 아래 가장자리로 갈수록 어두워지는 부드러운 그림자
const SHADOW = ',geq=' + ['r', 'g', 'b'].map((c) => `${c}='${c}(X,Y)*(1-0.6/(1+exp((H-${PAD + 8}-Y)/2)))'`).join(':');
test('검사: 부드러운 그림자가 아래 가장자리에 걸린 정상 영상은 흠이 없음', real, async (t) => {
  assert.deepEqual((await inspect(await baked(t, SHADOW), WANT)).faults, []);
});

const BAD = {
  '번쩍임': [",drawbox=enable='eq(n,8)':color=white:t=fill", /튀는 장: 8/],
  '검은 장': [",drawbox=enable='eq(n,8)':color=black:t=fill", /검은 장: 8/],
  '한 장만 다른 곳': [",drawbox=x=128:y=66:w=12:h=12:enable='eq(n,8)':color=black:t=fill", /^한 장만 다른 곳: 8$/],
  '깜박임': [",drawbox=enable='mod(n,2)':color=white@0.05:t=fill", /깜박임/],
  '가장자리 띠': [`,drawbox=x=0:y=${PAD}:w=iw:h=2:color=0xffffff:t=fill`, /가장자리 띠/],
  '그림자 위의 가장자리 띠': [`${SHADOW},drawbox=x=0:y=ih-${PAD + 2}:w=iw:h=2:color=white@0.2:t=fill`, /가장자리 띠/],
};
for (const [name, [extra, want]] of Object.entries(BAD)) {
  test('검사: ' + name + '을 넣은 영상에서 잡음', real, async (t) => {
    const r = await inspect(await baked(t, extra), WANT);
    assert.ok(r.faults.some((f) => want.test(f)), JSON.stringify(r));
  });
}

test('검사: 빠진 장, 다른 크기, 컷이 아닌 자리의 급변을 잡음. 기록이 없으면 장 수는 판정하지 않음', real, async (t) => {
  const file = await baked(t, '');
  assert.ok((await inspect(file, { ...WANT, frames: 31 })).faults.some((f) => /장 수가 다름/.test(f)));
  assert.ok((await inspect(file, { ...WANT, size: [320, 180] })).faults.some((f) => /크기가 다름/.test(f)));
  assert.ok((await inspect(file, { ...WANT, cuts: [] })).faults.some((f) => /튀는 장: 16/.test(f)));
  assert.ok(!(await inspect(file, null)).faults.some((f) => /장 수/.test(f)));
});

test('검사: H.264, yuv420p 가 아니거나 소리가 있으면 흠. 영상이 아니면 2', real, async (t) => {
  const file = path.join(tempDir(t), 'a.mp4');
  await run(findProgram('ffmpeg'), ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=160x90:d=1', '-f', 'lavfi', '-i', 'sine=d=1', '-c:v', 'mpeg4', '-pix_fmt', 'yuv420p', file]);
  const { faults } = await inspect(file, null);
  assert.ok(['H.264', '소리', '색 표시'].every((k) => faults.some((f) => f.includes(k))), faults.join());
  fs.writeFileSync(file, 'no');
  await assert.rejects(inspect(file, null), (e) => e.code === 2);
});

test('모음 그림의 밝기가 완성 영상의 같은 장과 같음(차이 2 이하)', real, async (t) => {
  const file = await baked(t, '');
  const dir = path.dirname(file);
  await sheet([path.join(dir, '01-a', '00005.png')], path.join(dir, 's.png'), cropText(VIDEO.size), 160);
  await run(findProgram('ffmpeg'), ['-v', 'error', '-i', file, '-vf', "select='eq(n,5)'", '-frames:v', '1', path.join(dir, 'v.png')]);
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const [a, b] = [mean(await pixels(path.join(dir, 's.png'))), mean(await pixels(path.join(dir, 'v.png')))];
  assert.ok(Math.abs(a - b) <= 2, `${a} ${b}`);
});

test('ffmpeg: 옛 판에 없는 인자를 쓰지 않음', real, (t) => {
  const root = tempDir(t);
  // 5.1 에서 새로 생긴 인자를 4.x 처럼 모른다고 하는 껍데기
  const env = realFfmpeg(root, `if (args.includes('-fps_mode')) { console.error("Unrecognized option 'fps_mode'."); process.exit(1); }`);
  const dir = makeProject(path.join(root, 'v'), { '01-a': 'SECONDS = 1' });
  const out = path.join(root, 'a.mp4');
  assert.equal(cbv(['render', '--dir', dir], { env }).code, 0);
  for (const args of [['bake', '--dir', dir, '--out', out], ['verify', out]]) {
    const r = cbv(args, { env });
    assert.deepEqual([r.code, r.last.frames], [0, 8], args[0] + ' ' + r.err);
  }
});

// 48장에서 11장을 뺀 영상. mkv 로 만들어 옮겨 담으면 어느 판에서도 빈 자리가 채워지지 않음
async function unevenVideo(dir) {
  const [mkv, mp4] = [path.join(dir, 'a.mkv'), path.join(dir, 'a.mp4')];
  const go = async (...args) => { const r = await run(findProgram('ffmpeg'), ['-v', 'error', '-y', ...args]); assert.equal(r.code, 0, r.err); };
  await go('-f', 'lavfi', '-i', "testsrc=s=160x90:r=24:d=2,select='not(between(n,5,9)+between(n,20,25))'", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', mkv);
  await go('-i', mkv, '-c', 'copy', mp4);
  return mp4;
}
test('검사: 장 간격이 고르지 않은 영상도 실제 장 수로 읽음', real, async (t) => {
  const file = await unevenVideo(tempDir(t));
  const plain = await run(findProgram('ffmpeg'), ['-v', 'error', '-i', file, '-pix_fmt', 'gray', '-f', 'rawvideo', '-'], { raw: true });
  assert.notEqual(plain.out.length / (160 * 90), 37, '그냥 풀면 빈 자리가 채워지는 영상이어야 뜻이 있음');
  assert.equal((await inspect(file, null)).frames, 37);
});

// mdat 안에서 장이 끝나는 자리. 앞의 4바이트가 조각의 길이이고, 종류 1 과 5 가 장
function frameEnds(mp4) {
  const at = mp4.indexOf('mdat') - 4;
  const [ends, stop] = [[], at + mp4.readUInt32BE(at)];
  for (let i = at + 8; i < stop;) {
    const next = i + 4 + mp4.readUInt32BE(i);
    if ([1, 5].includes(mp4[i + 4] & 31)) ends.push(next);
    i = next;
  }
  return ends;
}
test('검사: 장의 경계에서 잘려 ffmpeg 가 오류 없이 읽는 영상도 흠. 뒤에 무엇이 더 붙은 영상은 아님', real, async (t) => {
  const file = await baked(t, '');
  const [whole, cut] = [fs.readFileSync(file), path.join(path.dirname(file), '잘린.mp4')];
  const ends = frameEnds(whole);
  assert.deepEqual([ends.length, ends[29]], [30, whole.length]);
  // 5.0 전의 ffmpeg 는 오류를 만나면 풀고 있던 장을 내지 않고 끝나 읽힌 장이 적음. 잘렸다는 판정은 같음
  const old = Number((await run(findProgram('ffmpeg'), ['-version'])).out.match(/version n?(\d+)\./)?.[1]) < 5;
  // 4GB 를 넘는 영상처럼 길이를 8바이트로 적은 꼴. 앞의 빈 상자 자리를 머리로 써서 장의 자리는 그대로
  const [big, at] = [Buffer.from(whole), whole.indexOf('mdat') - 4];
  assert.equal(whole.toString('latin1', at - 4, at), 'free');
  big.writeUInt32BE(1, at - 8);
  big.write('mdat', at - 4);
  big.writeBigUInt64BE(BigInt(whole.length - at + 8), at);
  for (const [bytes, n] of [[whole, 3], [whole, 15], [whole, 29], [big, 15]]) {
    fs.writeFileSync(cut, bytes.subarray(0, ends[n - 1]));
    const r = await inspect(cut, null);
    const read = old ? r.frames >= 1 && r.frames <= n : r.frames === n;
    assert.deepEqual([r.broken, read, /잘렸거나 깨/.test(r.faults.join())], [true, true, true], JSON.stringify(r));
  }
  for (const bytes of [big, Buffer.concat([whole, Buffer.from('x')]), Buffer.concat([whole, Buffer.from('메모를 덧붙임')])]) {
    fs.writeFileSync(cut, bytes);
    assert.deepEqual((await inspect(cut, WANT)).faults, []);
  }
});

test('검사: 잘린 영상은 흠. 소리를 넣은 온전한 영상은 끝까지 읽음', real, async (t) => {
  const file = await baked(t, '');
  const [whole, cut, sound] = [fs.readFileSync(file), path.join(path.dirname(file), '잘린.mp4'), path.join(path.dirname(file), '소리.mp4')];
  for (const part of [0.97, 0.85]) {
    fs.writeFileSync(cut, whole.subarray(0, Math.floor(whole.length * part)));
    const r = cbv(['verify', cut]);
    assert.equal(r.code, 1, part + r.out);
    assert.match(r.last.faults.join(), /잘렸거나 깨/, String(part));
  }
  const r = await run(findProgram('ffmpeg'), ['-v', 'error', '-i', file, '-f', 'lavfi', '-i', 'sine=d=3', '-c:v', 'copy', '-c:a', 'aac', '-shortest', sound]);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual((await inspect(sound, WANT)).faults, ['소리가 들어 있음']);
});
