/*
 * edits.json 을 읽어 구간마다 몇 장이고 완성본의 어디에 놓이는지 셈함. 셈은 모두 장 수로 함.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ID, has, isObject, readJson, slotsOf, wrong } from './common.mjs';
import { rate } from './measure.mjs';
import { versions } from './store.mjs';

const num = (min, max) => [(v) => typeof v === 'number' && v >= min && v <= max, `${min}~${max} 의 수`];
const text = [(v) => typeof v === 'string' && v.trim() !== '', '글'];
const version = [(v) => Number.isInteger(v) && v >= 1, '판 번호(1 이상의 정수). 어느 판을 쓰는지 꼭 적음'];
const list = [Array.isArray, '목록'];
const color = [(v) => /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v), '#RRGGBB 나 #RRGGBBAA'];
const point = [(v) => Array.isArray(v) && v.length === 2 && v.every((x) => x >= 0 && x <= 1), '[가로 0~1, 세로 0~1]'];
const box = [(v) => Array.isArray(v) && v.length === 4 && v.every((x) => x >= 0 && x <= 100) && v[2] > 0 && v[3] > 0 && v[0] + v[2] <= 100 && v[1] + v[3] <= 100, '[왼쪽, 위, 너비, 높이] %'];
const cover = [(v) => v && Object.keys(v).length === 1 && (num(0, 3600)[0](v.at) || v.blur === true || text[0](v.image)), '{"at": 초}, {"blur": true}, {"image": "파일"} 가운데 하나'];
const LONGEST = 3600;

// 칸마다 [맞는지, 어떤 값인지, 꼭 있어야 하는가]. 문서의 표와 같은지 시험이 견줌.
export const FIELDS = {
  segments: { id: [(v) => ID.test(String(v)), '영문 소문자, 숫자, -', true], slot: [...text, true], use: [...version, true], start: num(0, LONGEST), end: num(0, LONGEST), speed: num(0.5, 2), hold: num(0, 60), crop: point, cover: list, text: list, sound: [(v) => v === 'keep' || v === 'mute', 'keep 이나 mute'], gain: num(-40, 24), fade: num(0, 10) },
  cover: { box: [...box, true], from: num(0, LONGEST), to: num(0, LONGEST), with: [...cover, true] },
  text: { words: [...text, true], x: num(0, 100), y: num(0, 100), size: num(1, 50), color, back: color, font: text, from: num(0, LONGEST), to: num(0, LONGEST) },
  narration: { slot: [...text, true], use: [...version, true], segment: [...text, true], at: num(0, LONGEST), gain: num(-40, 24) },
  music: { slot: [...text, true], use: [...version, true], from: num(0, LONGEST), level: num(-60, -5), duck: num(0, 40) },
  output: { loudness: num(-40, -5), peak: num(-20, 0) },
};
const TOP = ['segments', 'narration', 'music', 'output'];

const empty = (v) => v === undefined || v === null;
function checkField(where, value, [ok, shape, must], k, out) {
  if (empty(value)) { if (must) out.push(`${where}: ${k} 가 없음. ${shape}`); return; }
  if (!ok(value)) out.push(`${where}: ${k} 의 값이 맞지 않음(${JSON.stringify(value)}). ${shape}`);
}

function checkItem(where, item, kind, out) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return out.push(`${where}: { } 이어야 함`);
  const known = FIELDS[kind];
  for (const k of Object.keys(item)) if (!has(known, k)) out.push(`${where}: 모르는 필드 ${k}. 쓸 수 있는 필드: ${Object.keys(known).join(', ')}`);
  for (const [k, field] of Object.entries(known)) checkField(where, item[k], field, k, out);
  if (!empty(item.from) && !empty(item.to) && item.to <= item.from) out.push(`${where}: to 는 from 보다 커야 함`);
}

function checkSegment(s, i, seen, out) {
  const where = `segments[${i}]${s?.id ? ` ${s.id}` : ''}`;
  checkItem(where, s, 'segments', out);
  if (seen.has(s?.id)) out.push(`${where}: id 가 겹침`);
  seen.add(s?.id);
  for (const kind of ['cover', 'text']) (Array.isArray(s?.[kind]) ? s[kind] : []).forEach((x, k) => checkItem(`${where} 의 ${kind}[${k}]`, x, kind, out));
}

/** 모양이 틀리면 틀린 곳을 모두 적어 2. */
export function readEdits(dir) {
  const raw = readJson(path.join(dir, 'edits.json'));
  if (!isObject(raw)) throw wrong('edits.json 의 맨 바깥은 { } 이어야 함', 'edit.md 의 보기를 보고 고침');
  const out = Object.keys(raw).filter((k) => !TOP.includes(k)).map((k) => `모르는 필드 ${k}. 쓸 수 있는 필드: ${TOP.join(', ')}`);
  const [segments, narration] = [raw.segments ?? [], raw.narration ?? []];
  if (!Array.isArray(segments) || !Array.isArray(narration)) throw wrong('edits.json 의 segments 와 narration 은 목록이어야 함');
  const seen = new Set();
  segments.forEach((s, i) => checkSegment(s, i, seen, out));
  narration.forEach((n, i) => { checkItem(`narration[${i}]`, n, 'narration', out); if (n?.segment && !seen.has(n.segment)) out.push(`narration[${i}]: 없는 구간 ${n.segment}`); });
  if (raw.music) checkItem('music', raw.music, 'music', out);
  if (raw.output) checkItem('output', raw.output, 'output', out);
  if (out.length) throw wrong(`edits.json 을 고쳐야 함: ${out.join(' / ')}`, 'edit.md 의 표를 보고 고침', { errors: out });
  return { segments, narration, music: raw.music ?? null, output: { loudness: -16, peak: -1, ...raw.output } };
}

const KINDS = { video: '영상', voice: '해설', music: '음악' };
/** 칸과 판 번호로 올린 파일을 찾음. */
export function sourceOf(dir, kit, { slot, use }, kind) {
  const found = slotsOf(kit).find((s) => s.id === slot);
  if (!found || found.kind !== kind) throw wrong(`${KINDS[kind]} 칸이 아님: ${slot}`, `${KINDS[kind]} 칸: ${slotsOf(kit).filter((s) => s.kind === kind).map((s) => s.id).join(', ') || '없음'}`);
  const all = versions(path.join(dir, 'upload'), slot);
  const file = all.find((v) => v.n === use);
  if (!file) throw wrong(`올린 파일이 없음: ${slot} ${use}판`, all.length ? `있는 판: ${all.map((v) => v.n).join(', ')}` : '페이지에서 올리거나 add 로 넣음');
  return file.path;
}

function checkSpan(s, { start, end, length, own }) {
  const where = `구간 ${s.id}`;
  if (end > length + 0.5 / own) throw wrong(`${where}: end ${end}초가 원본 길이 ${length.toFixed(2)}초보다 김`, 'end 를 줄이고, 모자라면 hold 로 마지막 그림을 더 보임');
  if (end <= start) throw wrong(`${where}: end 는 start 보다 커야 함`);
  const past = (s.cover ?? []).find((c) => c.with.at >= length);
  if (past) throw wrong(`${where}: cover 의 at ${past.with.at}초가 원본 길이보다 김`);
}

const BASE = 'text 의 시각은 구간이 시작한 뒤의 초, cover 는 원본의 초';
/** 글자나 덮기 하나가 구간의 [first, last) 장에 보이는지. 한 장도 안 보이면 2, 일부만 밖이면 알릴 글. */
function outside(where, item, [first, last], fps) {
  const [from, to] = [[item.from, first], [item.to, last]].map(([v, whole]) => (empty(v) ? whole : Math.round(v * fps)));
  const span = `${Number((first / fps).toFixed(2))}~${Number((last / fps).toFixed(2))}초`;
  if (Math.min(to, last) <= Math.max(from, first)) throw wrong(`${where}: 보이는 장이 없음. 이 구간에서 쓸 수 있는 때는 ${span}`, `from 과 to 를 고침. ${BASE}`);
  return from < first || to > last ? [`${where}: 일부가 구간 밖이라 보이지 않음. 이 구간에서 쓸 수 있는 때는 ${span}. ${BASE}`] : [];
}

/**
 * 구간 하나의 장 수. source 는 잰 값. end 를 비우면 원본 끝까지. held 는 멈춘 채 더 보이는 장 수.
 * start 와 end 는 그 장이 시작하는 때로 맞춤. 소리도 같은 때에서 자르므로, 이어지게 나눈 두 구간이 빠지거나 겹치지 않음.
 */
export function sized(s, source, fps) {
  const { frames: all, fps: own } = source.seen;
  const length = all / own;
  const full = { start: 0, end: length, speed: 1, hold: 0, ...Object.fromEntries(Object.entries(s).filter(([, v]) => !empty(v))) };
  checkSpan(s, { ...full, length, own });
  const out = rate(fps).value;
  const long = (start, end) => Math.round(((end - start) / full.speed + full.hold) * out);
  const from = Math.min(all - 1, Math.round(full.start * own)); // 마지막 반 장 안에서 시작하면 마지막 장
  const to = Math.min(all, Math.max(from + 1, Math.round(full.end * own)));
  const [start, end] = [from / own, to / own];
  const frames = long(start, end);
  if (Math.min(frames, long(full.start, full.end)) < 1) throw wrong(`구간 ${s.id}: 한 장보다 짧음`);
  const notes = [
    ...(full.text ?? []).flatMap((t, k) => outside(`구간 ${s.id} 의 text[${k}]`, t, [0, frames], out)),
    ...(full.cover ?? []).flatMap((c, k) => outside(`구간 ${s.id} 의 cover[${k}]`, c, [from, to], own)),
  ];
  return { ...full, start, end, source, from, to, frames, held: Math.round(full.hold * out), notes };
}

/** 구간을 차례대로 놓음. at 은 완성본에서 시작하는 장, over 는 다음 구간과 겹치는 장 수. */
export function laid(segments, fps) {
  let at = 0;
  const out = segments.map((s, i) => {
    const over = Math.round((s.fade ?? 0) * rate(fps).value);
    const next = segments[i + 1];
    if (over && !next) throw wrong(`구간 ${s.id}: 마지막 구간에는 fade 를 쓸 수 없음`, 'fade 는 다음 구간과 겹치는 초임');
    if (over && over > Math.min(s.frames, next.frames) / 2) throw wrong(`구간 ${s.id}: fade ${s.fade}초가 이웃 구간 길이의 절반보다 김`);
    const placed = { ...s, at, over };
    at += s.frames - over;
    return placed;
  });
  return { segments: out, frames: at };
}

/** 해설이 완성본에서 시작하는 초. 구간 안의 초로 적으므로 구간을 옮기면 따라감. */
export function narrationAt(n, segments, fps) {
  const s = segments.find((x) => x.id === n.segment);
  if ((n.at ?? 0) >= s.frames / rate(fps).value) throw wrong(`해설 ${n.slot}: at ${n.at}초가 구간 ${s.id} 의 길이보다 김`);
  return s.at / rate(fps).value + (n.at ?? 0);
}

export const outDir = (dir) => { const d = path.join(dir, 'out'); fs.mkdirSync(d, { recursive: true }); return d; };
