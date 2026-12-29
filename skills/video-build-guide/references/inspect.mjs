/*
 * 받은 조각과 완성본을 재고 모음 그림을 만듦. 걸림(고쳐야 함)과 알림(볼 것)을 나눠 냄.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CODE, filmKit, ratioOf, slotsOf, wrong } from './common.mjs';
import { alone } from './ffmpeg.mjs';
import { LIMITS, measured, rate, sheet, soundState } from './measure.mjs';
import { sniffImage, tidy, versions } from './store.mjs';
import { outDir } from './timeline.mjs';

const at = (n, fps) => `${(n / fps).toFixed(2)}초`;
export const spans = (list, fps) => list.map((b) => (b.from === b.to ? at(b.from, fps) : `${at(b.from, fps)}~${at(b.to + 1, fps)}`)).join(', ');
const times = (list, fps) => list.map((n) => at(n, fps)).join(', ');

export const SHAPE_GAP = 0.03; // 이만큼 안쪽의 비율 차이는 같은 것으로 봄. 크기를 줄여 저장한 정상 파일에 1215:1216 같은 화소 비율이 흔히 붙음
/** 두 비율이 다른가. */
export const otherShape = (w, h, size) => Boolean(size) && Math.abs(w / h / (size[0] / size[1]) - 1) > SHAPE_GAP;

/** 색이나 모양이 틀리게 이어지는 화면. 재면 걸림이고, 편집과 합치기는 하지 않음. */
export const unfit = (m) => [
  ...(m.hdr ? [`HDR 화면(${m.hdr}). 그대로 이으면 색이 뿌옇게 바뀜. 서비스에서 일반 화면(SDR)으로 다시 받음`] : []),
  ...(otherShape(m.sar, 1, [1, 1]) ? [`화소가 정사각형이 아님(가로가 세로의 ${m.sar.toFixed(2)}배). 그대로 이으면 화면이 눌림. 서비스에서 다시 받음`] : []),
];

/** 파일을 끝까지 풀지 못했거나 도중에 깨진 것. */
export const faultNotes = ({ faults }) => (faults ? [`파일을 푸는 동안 오류 ${faults.count}건: ${faults.first}. 깨졌을 수 있으니 모음 그림과 소리를 처음부터 끝까지 확인함`] : []);

const patches = (list, fps) => list.map((n) => JSON.stringify(patchOf(n, fps))).join(', ');
/** 첫 장이나 끝 장만 튄 것은 앞뒤에 견줄 장이 모자라 바뀌는 곳으로만 나옴. 튄 것일 때 덮을 값을 더함. */
function edgePatch(list, { frames, fps }) {
  const odd = [...(list.includes(1) ? [0] : []), ...(list.includes(frames - 1) ? [frames - 1] : [])];
  return odd.length ? `. 첫 장이나 끝 장만 튄 것이면 이웃한 장으로 덮음(cover 에 ${patches(odd, fps)})` : '';
}

/** 흠이 아닐 수도 있어 알리기만 하는 것. */
function clipNotes(m) {
  const s = m.seen;
  const notes = faultNotes(m);
  const tail = (m.heard?.seconds ?? 0) - s.frames / s.fps;
  if (s.cuts.length) notes.push(`장면이 끊겨 바뀌는 곳: ${times(s.cuts, s.fps)}. 한 번에 이어지는 화면을 바랐으면 그 앞까지만 쓰거나 다시 받음${edgePatch(s.cuts, s)}`);
  if (s.jumps.length) notes.push(`화면 일부가 갑자기 바뀌는 곳: ${times(s.jumps, s.fps)}. 모음 그림에서 그 앞뒤 장을 견줌${edgePatch(s.jumps, s)}`);
  if (tail > LIMITS.tail) notes.push(`소리가 화면보다 ${tail.toFixed(2)}초 김. 화면이 끝난 뒤의 소리는 편집에서 잘림`);
  if (s.stills.length) notes.push(`거의 움직이지 않는 곳: ${spans(s.stills, s.fps)}`);
  if (s.late > 1.05 / s.fps) notes.push(`화면이 소리보다 ${s.late.toFixed(2)}초 늦게 시작함. 편집할 때 첫 장으로 채움`);
  if (!m.tagged) notes.push(`색 정보가 없음. 브라우저처럼 ${m.matrix} 로 봄`);
  return notes;
}

export const BRIEF = `소리가 너무 짧아(${LIMITS.brief}초 미만) 크기를 재지 못함. 합칠 때 크기를 맞추지 않으므로 들어 봄`;
/** 말소리가 너무 작거나 크면 알림. 합칠 때 키우면 잡음도 함께 커짐. */
function voiceNotes(heard) {
  if (soundState(heard) === 'short') return [BRIEF];
  const { lufs } = heard;
  const off = LIMITS.voice - lufs;
  if (Math.abs(off) <= LIMITS.voiceGap) return [];
  return [`소리가 ${off > 0 ? '작음' : '큼'}: ${lufs} LUFS. 합칠 때 ${off > 0 ? '+' : ''}${off.toFixed(1)}dB 로 맞춤. ${off > 0 ? '잡음도 함께 커지므로 들어 보고 거슬리면 다시 받음' : '소리가 깨졌는지 들어 봄'}`];
}

/** 튄 한 장을 바로 앞 장으로 덮는 cover 항목. 그대로 edits.json 에 옮길 수 있음. */
export function patchOf(n, fps) {
  const sec = (k) => Number((k / fps).toFixed(4));
  return { box: [0, 0, 100, 100], from: sec(n), to: sec(n + 1), with: { at: sec(n > 0 ? n - 1 : n + 1) } };
}

/** 파일에 적힌 길이보다 실제로 풀리는 길이가 짧은가. 화면이 있는 조각에만 씀. */
export function cutShort({ stated, seen, heard }) {
  const real = Math.max(seen.frames / seen.fps, heard?.seconds ?? 0);
  if (!stated || stated - real <= Math.max(LIMITS.cutShort, stated * LIMITS.cutShortPart)) return [];
  return [`끝까지 받지 못한 파일: 적힌 길이 ${stated.toFixed(2)}초, 실제로 풀리는 길이 ${real.toFixed(2)}초. 다시 받음`];
}

/** 받은 조각에서 걸릴 것과 알릴 것. want 는 { size, speaks }. */
function judgeClip(m, want) {
  const s = m.seen;
  const [hits, notes] = [[...cutShort(m), ...unfit(m)], clipNotes(m)];
  if (otherShape(m.w, m.h, want.size)) hits.push(`비율이 다름: ${m.w}x${m.h}, 계획 ${want.size.join('x')}. 서비스에서 비율을 맞춰 다시 받거나 crop 으로 남길 자리를 정함`);
  if (s.flashes.length) hits.push(`한 장만 튀는 화면: ${times(s.flashes, s.fps)}. 앞 장으로 덮거나(cover 에 ${patches(s.flashes, s.fps)}), 구간을 나눠 그 장을 빼거나, 다시 받음`);
  if (s.blacks.length) hits.push(`검은 화면: ${spans(s.blacks, s.fps)}. start 와 end 로 빼거나 다시 받음`);
  const quiet = soundState(m.heard) === 'none';
  if (!quiet && want.speaks) notes.push(...voiceNotes(m.heard));
  if (quiet) (want.speaks ? hits : notes).push(want.speaks ? '말소리가 있어야 하는데 소리가 없음. 다시 받거나 해설을 따로 받음(voices)' : '소리가 없음');
  return { hits, notes };
}

/** 받은 해설과 음악. */
export function judgeSound(m, { kind, length }) {
  const notes = faultNotes(m);
  if (soundState(m.heard) === 'none') return { hits: ['소리가 없음. 다시 받음'], notes };
  if (kind !== 'music') return { hits: [], notes: [...notes, ...voiceNotes(m.heard)] };
  return { hits: [], notes: m.heard.seconds < length ? [...notes, `음악 ${m.heard.seconds.toFixed(1)}초가 완성본 ${length}초보다 짧음. 합칠 때 늦게 시작하거나 되풀이해 맞춤`] : notes };
}

const planCut = (n, info) => info.cuts.some((c) => Math.abs(c - n) <= 2);
const inSpans = (b, list) => list.some((x) => b.from >= x.from - 2 && b.to <= x.to + 2);

function soundHits({ lufs, peak }, info) {
  if (info.silent) return [];
  if (lufs < LIMITS.silent) return ['소리가 없음'];
  const hits = [];
  if (Math.abs(lufs - info.loudness) > 1) hits.push(`소리 크기 ${lufs} LUFS 가 목표 ${info.loudness} 와 1 넘게 다름`);
  if (peak > info.peak) hits.push(`가장 큰 순간 ${peak} dBTP 가 목표 ${info.peak} 를 넘음. output 의 peak 를 낮춤`);
  return hits;
}

const PACK = 1024 / 48000; // AAC 한 묶음의 초. 초당 60장이면 정상 완성본의 소리도 한 장보다 길게 끝남
/** 초당 장 수, 화면의 초, 소리의 초가 계획과 어긋난 것. */
function lengthHits({ seen: s, heard }, info) {
  const [want, shown] = [rate(info.fps).value, s.frames / s.fps];
  const hits = [];
  if (Math.abs(s.fps - want) > 0.006) hits.push(`초당 장 수가 다름: ${Number(s.fps.toFixed(3))}, 계획 ${Number(want.toFixed(3))}`);
  if (Math.abs(shown - info.frames / want) > 1.01 / want) hits.push(`길이가 다름: ${shown.toFixed(2)}초, 셈한 값 ${at(info.frames, want)}`);
  const more = heard ? heard.seconds - shown : 0;
  if (Math.abs(more) > Math.max(1 / want, PACK) + 0.005) hits.push(`소리가 화면보다 ${Math.abs(more).toFixed(3)}초 ${more > 0 ? '김' : '짧음'}`);
  return hits;
}

function finalNotes(s, info) {
  const stills = s.stills.filter((b) => !inSpans(b, info.holds));
  const jumps = s.jumps.filter((n) => !planCut(n, info));
  return [...(info.silent ? ['소리가 없는 완성본. 모든 구간이 소리 없는 조각이거나 sound 가 mute 임'] : []), ...(jumps.length ? [`화면 일부가 갑자기 바뀌는 곳: ${times(jumps, s.fps)}`] : []), ...(stills.length ? [`거의 움직이지 않는 곳: ${spans(stills, s.fps)}`] : [])];
}

/** 완성본에서 걸릴 것과 알릴 것. info 는 합칠 때 옆에 적어 둔 계획. */
function judgeFinal(m, heard, info) {
  const s = m.seen;
  const hits = [...soundHits(heard, info), ...lengthHits(m, info)];
  if (m.w !== info.size[0] || m.h !== info.size[1]) hits.push(`크기가 다름: ${m.w}x${m.h}`);
  if (s.flashes.length) hits.push(`한 장만 튀는 화면: ${times(s.flashes, s.fps)}`);
  const cuts = s.cuts.filter((n) => !planCut(n, info));
  if (cuts.length) hits.push(`계획에 없이 끊겨 바뀌는 곳: ${times(cuts, s.fps)}`);
  const blacks = s.blacks.filter((b) => !inSpans(b, info.blacks));
  if (blacks.length) hits.push(`검은 화면: ${spans(blacks, s.fps)}`);
  if (s.late > 1.05 / s.fps) hits.push(`화면이 ${s.late.toFixed(2)}초 늦게 시작함`);
  if (!m.tagged) hits.push('색 정보가 없음');
  return { hits, notes: finalNotes(s, info) };
}

/** 모음 그림에 앞뒤 장을 더 넣을 자리. */
const marksOf = (s) => [...s.flashes, ...s.jumps, ...s.cuts, ...s.blacks.map((b) => b.from)];
const drawn = (file, m, out) => sheet(file, { frames: m.seen.frames, fps: m.seen.fps, w: m.w, h: m.h }, marksOf(m.seen), out);
const values = (m) => ({ ...(m.seen && { size: `${m.w}x${m.h}`, fps: m.fps, seconds: Number((m.seen.frames / m.seen.fps).toFixed(3)) }), ...(m.heard && { lufs: m.heard.lufs, peak: m.heard.peak, soundSeconds: Number(m.heard.seconds.toFixed(3)) }) });

/** 할 일의 끝에 붙임. 잰 값은 크기뿐이라 무슨 소리인지는 모름. */
const unheard = (list) => (list.some((v) => v?.lufs !== undefined && soundState({ ...v, seconds: v.soundSeconds }) !== 'none') ? '. 소리가 들어 있으나 무엇인지(말소리, 음악, 효과음)는 도구가 가리지 못함. 무엇이 있다거나 없다고 하지 않고 사용자에게 들어 달라고 함' : '');

function printed(name, { hits, notes }) {
  for (const h of hits) console.log(`걸림 ${name}: ${h}`);
  for (const n of notes) console.log(`알림 ${name}: ${n}`);
}

const besides = (file) => file.replace(/\.[^.]+$/, '.json');
/** merge 가 만든 완성본이면 옆에 적어 둔 계획. */
export function infoOf(file) {
  try { const x = JSON.parse(fs.readFileSync(besides(file), 'utf8')); return x.tool === 'video-build-guide' ? x : null; } catch { return null; }
}

/** 완성본을 잼. 잠금은 부르는 쪽이 쥠. */
export async function inspectFinal(file, folder) {
  const [info, m] = [infoOf(file), await measured(path.join(folder, '..', 'cache'), file)];
  const judged = judgeFinal(m, m.heard ?? { lufs: -70, peak: -99 }, info);
  printed(path.basename(file), judged);
  const view = await drawn(file, m, path.join(folder, `${path.basename(file, path.extname(file))}.jpg`));
  const [bad, told] = [judged.hits.length, values(m)];
  return { code: bad ? CODE.fix : CODE.ok, reason: bad ? `걸림 ${bad}건` : '걸림 없음', next: bad ? 'edits.json 을 고치고 merge 를 다시 돌림' : `모음 그림을 봄${unheard([told])}`, ...judged, values: told, sheet: view };
}

async function inspectFile(file) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw wrong(`파일이 없음: ${file}`);
  await tidy(null);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'vbg-inspect-')); // 남의 폴더에 쓰지 않음
  if (infoOf(file)) return inspectFinal(file, path.join(folder, 'inspect'));
  const m = await measured(path.join(folder, 'cache'), file);
  const judged = m.seen ? judgeClip(m, { size: null, speaks: false }) : judgeSound(m, { kind: 'voice' });
  printed(path.basename(file), judged);
  const view = m.seen ? await drawn(file, m, path.join(folder, 'sheet.jpg')) : null;
  return done([{ name: path.basename(file), ...judged, values: values(m), sheet: view }]);
}

function done(items) {
  const bad = items.reduce((n, x) => n + x.hits.length, 0);
  const next = bad ? '걸린 곳을 모음 그림으로 보고, 다시 받을지(fix) 편집할지(edits.json) 정함' : '모음 그림을 열어 look 에 적은 곳을 한 장씩 봄';
  return { code: bad ? CODE.fix : CODE.ok, reason: bad ? `걸림 ${bad}건` : '걸림 없음', next: next + unheard(items.map((x) => x.values)), items };
}

function imageItem(slot, file, kit) {
  const size = sniffImage(fs.readFileSync(file));
  const ratio = slot.item.ratio ?? kit.ratio;
  if (!ratioOf(ratio)) throw wrong(`${slot.id}: ratio 는 "9:16" 같은 글이어야 함: ${ratio}`, 'kit.json 을 고침');
  const [w, h] = String(ratio).split(':').map(Number);
  const hits = otherShape(size.w, size.h, [w, h]) ? [`비율이 다름: ${size.w}x${size.h}, 계획 ${w}:${h}`] : [];
  return { hits, notes: [], values: { size: `${size.w}x${size.h}` }, sheet: null, open: file };
}

/** 칸 하나를 잼. */
async function inspectSlot(dir, kit, slot, version) {
  const name = `${slot.id} ${version.n}판`;
  const folder = outDir(dir);
  if (slot.kind === 'image') return { name, ...imageItem(slot, version.path, kit) };
  const m = await measured(path.join(folder, 'cache'), version.path);
  if (slot.kind === 'voice' || slot.kind === 'music') return { name, ...judgeSound(m, { kind: slot.kind, length: kit.length }), values: values({ heard: m.heard }), sheet: null };
  if (!m.seen) return { name, hits: ['화면이 없는 파일. 영상을 다시 받음'], notes: [], values: values(m), sheet: null };
  const speaks = Boolean(slot.item.say && !slot.item.voice);
  const judged = judgeClip(m, { size: kit.size, speaks });
  return { name, ...judged, values: values(m), sheet: await drawn(version.path, m, path.join(folder, 'inspect', `${slot.id}-${version.n}.jpg`)) };
}

function chosen(dir, kit, { slot, use }) {
  const slots = slotsOf(kit);
  if (slot && !slots.some((s) => s.id === slot)) throw wrong(`없는 칸: ${slot}`, `칸: ${slots.map((s) => s.id).join(', ')}`);
  const out = slots.filter((s) => (slot ? s.id === slot : s.kind !== 'final')).map((s) => {
    const all = versions(path.join(dir, 'upload'), s.id);
    return { slot: s, version: use ? all.find((v) => v.n === Number(use)) : all.at(-1) };
  });
  if (slot && !out[0].version) throw wrong(`올린 파일이 없음: ${slot}${use ? ` ${use}판` : ''}`, '페이지에서 올리거나 add 로 넣음');
  return out.filter((x) => x.version);
}

export async function runInspect(dir, a) {
  if (a.file) return alone(() => inspectFile(path.resolve(a.file)));
  if (!dir) throw wrong('--dir 이나 --file 이 있어야 함');
  if (a.use && !a.slot) throw wrong('--use 는 --slot 과 함께 씀');
  const kit = filmKit(dir, ['size']);
  const list = chosen(dir, kit, a);
  if (!list.length) throw wrong('올린 파일이 없음', '페이지에서 올리거나 add 로 넣음');
  return alone(async () => {
    await tidy(dir);
    const items = [];
    for (const { slot, version } of list) { const item = await inspectSlot(dir, kit, slot, version); printed(item.name, item); items.push(item); }
    return done(items);
  });
}
