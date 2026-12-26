/*
 * 구간 소리, 해설, 음악을 표본 단위로 섞음. 자리, 겹치기, 음악 낮추기가 정한 값 그대로 나오게 여기서 셈함.
 */
import fs from 'node:fs';
import path from 'node:path';
import { wrong } from './common.mjs';
import { THREADS, ff, input } from './ffmpeg.mjs';
import { loudness } from './measure.mjs';

export const RATE = 48000;
const BLOCK = RATE / 100; // 말소리가 있는지 보는 단위(0.01초)
const TALK = 10 ** (-34 / 20); // 이보다 크면 말하는 중으로 봄. 말소리는 -16 으로 맞춰 들어오고, 실제 조각의 현장 소리는 -40 아래였음
const QUIET = 10 ** (-55 / 20); // 음악 앞뒤의 빈 소리
const [LEAD, HOLD, DOWN, UP] = [15, 15, 15, 40]; // 말하기 앞서 내리기 시작, 끝난 뒤 기다림, 내리는 시간, 올리는 시간(0.01초 단위)
const PAUSE = 40; // 이보다 짧은 쉼은 이어서 말하는 것으로 봄(0.01초 단위)
const WORD = 25; // 이보다 짧은 외톨이 소리는 말로 보지 않음(0.01초 단위)
const EDGE = 480; // 잘린 자리에서 소리가 튀지 않게 줄이는 표본 수(0.01초)
const LOOP = RATE; // 음악을 되풀이할 때 겹치는 표본 수
export const power = (db) => 10 ** (db / 20);

const NORMAL = `aresample=${RATE}:async=1:first_pts=0,aformat=sample_fmts=flt:channel_layouts=stereo`;
/** 소리를 48kHz 두 갈래로 풀어 표본을 차례대로 넘김. each(왼쪽, 오른쪽, 몇 번째 표본). */
async function samples(file, each, before = []) {
  let rest = Buffer.alloc(0);
  let n = 0;
  await ff([...input(file, ...before), '-map', '0:a:0', '-vn', '-af', NORMAL, '-f', 'f32le', '-'], {
    seconds: 900, what: '소리 풀기',
    onData(d) {
      const buf = rest.length ? Buffer.concat([rest, d]) : d;
      const whole = buf.length - (buf.length % 8);
      for (let i = 0; i < whole; i += 8, n += 1) each(buf.readFloatLE(i), buf.readFloatLE(i + 4), n);
      rest = buf.subarray(whole);
    },
  });
  return n;
}

export class Mix {
  constructor(length) {
    this.length = length;
    this.data = new Float32Array(length * 2);
    this.talk = new Float32Array(Math.ceil(length / BLOCK));
  }

  /**
   * 소리 하나를 at 표본부터 더함. gain(몇 번째 표본, 완성본의 표본) 은 곱할 값.
   * talk 면 말하는 자리를 적어 음악을 낮추는 데 씀.
   */
  async add(file, { at = 0, from = 0, length = Infinity, gain = () => 1, talk = false }) {
    await samples(file, (l, r, n) => {
      const i = n - from;
      const to = at + i;
      if (i < 0 || i >= length || to < 0 || to >= this.length) return;
      const g = gain(i, to);
      this.data[to * 2] += l * g;
      this.data[to * 2 + 1] += r * g;
      if (talk) this.talk[Math.floor(to / BLOCK)] += ((l * l + r * r) / 2) * g * g;
    });
  }
}

/** 겹치거나 잘린 자리의 줄이기. 둘을 더해도 크기가 그대로인 곡선. */
export function fades(length, into, out) {
  const curve = (x) => Math.sin((Math.min(1, Math.max(0, x)) * Math.PI) / 2);
  return (i) => (into && i < into ? curve((i + 0.5) / into) : 1) * (out && i >= length - out ? curve((length - i - 0.5) / out) : 1);
}

/** 말하는 자리 [{ from, to }]. 짧은 쉼은 잇고, 물건이 부딪는 소리처럼 짧게 튄 것은 뺌. */
function spoken(talk) {
  const out = [];
  talk.forEach((e, b) => {
    if (Math.sqrt(e / BLOCK) <= TALK) return;
    const last = out.at(-1);
    if (last && b - last.to <= PAUSE) last.to = b; else out.push({ from: b, to: b });
  });
  return out.filter((s) => s.to - s.from >= WORD);
}

/** 말하는 동안 음악에 곱할 값(0.01초마다). */
export function ducking(talk, db) {
  const list = spoken(talk);
  const out = new Float32Array(talk.length);
  let [now, i] = [0, 0];
  for (let b = 0; b < out.length; b += 1) {
    while (list[i] && b > list[i].to + HOLD) i += 1;
    const low = list[i] && b >= list[i].from - LEAD;
    now = low ? Math.max(-db, now - db / DOWN) : Math.min(0, now + db / UP);
    out[b] = power(now);
  }
  return out;
}

/** 음악에서 소리가 나는 처음과 끝 표본. 적힌 길이가 틀린 파일이 있어 끝까지 풀어서 봄. */
async function edges(file) {
  let [first, last] = [-1, -1];
  await samples(file, (l, r, n) => { if (Math.max(Math.abs(l), Math.abs(r)) > QUIET) { if (first < 0) first = n; last = n; } });
  return { first: Math.max(0, first), end: last + 1 };
}

/**
 * 음악을 깔 자리: [{ at, skip, length, into, out }]. 음악의 끝이 완성본의 끝에 오게 함.
 * 조금 짧으면(80% 이상) 늦게 시작하고, 많이 짧으면 1초씩 겹치며 되풀이하되 남는 만큼 첫 번의 앞을 자름.
 */
export function copies(usable, total) {
  if (usable >= total) return [{ at: 0, skip: 0, length: total, into: 0, out: 0 }];
  if (usable >= total * 0.8) return [{ at: total - usable, skip: 0, length: usable, into: 0, out: 0 }];
  const lap = Math.min(LOOP, Math.floor(usable / 4));
  const step = usable - lap;
  const count = Math.ceil((total - lap) / step);
  const skip = count * step + lap - total;
  return Array.from({ length: count }, (_, i) => ({ at: i ? i * step - skip : 0, skip: i ? 0 : skip, length: i ? usable : usable - skip, into: i ? lap : 0, out: i < count - 1 ? lap : 0 }));
}

const howText = (list, usable) => (list.length > 1 ? `음악 ${(usable / RATE).toFixed(1)}초가 짧아 ${list.length}번 이어 씀` : list[0].at ? `음악이 조금 짧아 ${(list[0].at / RATE).toFixed(1)}초 뒤에 시작함` : '음악을 처음부터 끝까지 깖');

/** 음악을 처음부터 끝까지 깔고, 말할 때 낮추고, 끝에서 잦아들게 함. lufs 는 음악 파일의 크기. */
export async function addMusic(mix, file, { from = 0, level = -27, duck = 7, lufs }) {
  const { first, end } = await edges(file);
  const start = Math.max(first, Math.round(from * RATE));
  if (end - start < RATE) throw wrong('음악에서 쓸 수 있는 소리가 1초도 안 됨', 'music 의 from 을 줄이거나 음악을 다시 받음');
  const low = ducking(mix.talk, duck);
  const base = power(level - lufs);
  const tail = Math.min(1.2 * RATE, mix.length / 4);
  const list = copies(end - start, mix.length);
  for (const c of list) {
    const edge = fades(c.length, c.into || EDGE, c.out);
    await mix.add(file, { at: c.at, from: start + c.skip, length: c.length, gain: (i, to) => base * low[Math.floor(to / BLOCK)] * edge(i) * Math.min(1, (mix.length - to) / tail) });
  }
  return { how: howText(list, end - start) };
}

const RAW = ['-f', 'f32le', '-ar', String(RATE), '-ac', '2'];
/**
 * 섞은 소리를 한 값으로 키워 목표 크기에 맞추고, 넘는 순간만 누른 뒤 AAC 로 만듦.
 * 만든 파일을 다시 재서 벗어나면 고쳐 다시 만듦(많아야 4번).
 */
export async function master(mix, { loudness: want, peak }, cwd) {
  const [raw, out] = [path.join(cwd, 'mix.f32'), path.join(cwd, 'sound.m4a')];
  fs.writeFileSync(raw, Buffer.from(mix.data.buffer));
  const first = await loudness(raw, RAW);
  let gain = first.lufs > -60 ? want - first.lufs : 0;
  let top = peak - 0.3;
  let got = null;
  for (let i = 0; i < 4; i += 1) {
    const press = `volume=${gain.toFixed(2)}dB,aresample=${RATE * 4},alimiter=limit=${power(top).toFixed(4)}:level=false:attack=5:release=80,aresample=${RATE}`;
    await ff([...input(raw, ...RAW), '-af', press, '-c:a', 'aac', '-b:a', '256k', '-threads', String(THREADS), out], { seconds: 900, what: '소리 만들기' });
    got = await loudness(out);
    const [short, over] = [want - got.lufs, got.peak - peak];
    if (first.lufs <= -60 || (Math.abs(short) <= 0.5 && over <= 0)) break;
    gain += short;
    if (over > 0) top -= over + 0.1;
  }
  return { file: out, ...got };
}
