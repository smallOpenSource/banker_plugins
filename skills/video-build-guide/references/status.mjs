/*
 * 칸마다 무엇이 와 있고 다음에 무엇을 할지 냄. --wait 는 마지막으로 본 뒤에 온 것이 있을 때까지 기다림.
 */
import fs from 'node:fs';
import path from 'node:path';
import { CODE, Stop, safeKit, slotsOf, wrong, writeWhole } from './common.mjs';
import { latest, versions } from './store.mjs';
import { readEdits } from './timeline.mjs';

const KIND = { image: '그림', video: '영상', voice: '해설', music: '음악', final: '완성본' };
const seenFile = (dir) => path.join(dir, 'out', 'seen.json');
const readOr = (file, other) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return other; } };
const names = (list) => list.map((x) => x.id ?? x).join(', ');

export const uploadsOf = (dir, kit) => latest(path.join(dir, 'upload'), slotsOf(kit));

/** 편집 목록이 옛 판을 가리키는 구간. 볼 것이 없으면 빈 목록. */
export function staleUses(edits, uploads) {
  const all = [...(edits.segments ?? []).map((s) => ({ ...s, what: `구간 ${s.id}` })), ...(edits.narration ?? []).map((n) => ({ ...n, what: `해설 ${n.slot}` })), ...(edits.music ? [{ ...edits.music, what: '음악' }] : [])];
  return all.filter((x) => uploads[x.slot] && Number.isInteger(x.use) && x.use < uploads[x.slot].n).map((x) => `${x.what}: ${x.use}판을 쓰는데 ${uploads[x.slot].n}판이 와 있음`);
}

/** 받았지만 편집 목록에 없는 영상, 해설, 음악. */
export function unused(kit, edits, uploads) {
  const used = new Set([...(edits.segments ?? []), ...(edits.narration ?? []), ...(edits.music ? [edits.music] : [])].map((x) => x.slot));
  return slotsOf(kit).filter((s) => ['video', 'voice', 'music'].includes(s.kind) && uploads[s.id] && !used.has(s.id));
}

/** 결과를 받은 뒤에 붙인 그림이 바뀐 항목. */
function outdated(kit, uploads) {
  const later = (x, list) => (list ?? []).filter((p) => p.from !== 'layout' && p.id !== x.id && uploads[p.id]?.at > uploads[x.id]?.at).map((p) => p.id);
  return [...kit.images.map((x) => [x, later(x, x.needs)]), ...kit.clips.map((c) => [c, later(c, c.pictures)])]
    .filter(([, list]) => list.length).map(([x, list]) => `${x.id}: 받은 뒤에 붙인 그림이 바뀜(${list.join(', ')}). 다시 만들지 정함`);
}

const fixing = (slots, uploads) => slots.filter((s) => s.item.fix && uploads[s.id]?.n === s.item.fix.of);
/** 필요한 그림이 모두 와서 지금 만들 수 있는 칸. */
function ready(slots, uploads) {
  const has = (p) => p.from === 'layout' || uploads[p.id];
  return slots.filter((s) => s.kind !== 'final' && !uploads[s.id] && [...(s.item.needs ?? []), ...(s.item.pictures ?? [])].every(has));
}

/** 까닭을 아는 오류(Stop)만 돌려줌. */
const known = (e) => { if (e instanceof Stop) return e; throw e; };
/** 편집 목록 { edits, trouble }. 파일이 없으면 빈 것이고, 읽지 못하면 trouble 이 그 까닭. */
function editsOf(dir) {
  if (!fs.existsSync(path.join(dir, 'edits.json'))) return { edits: {} };
  try { return { edits: readEdits(dir) }; } catch (e) { return { edits: {}, trouble: `edits.json 을 읽지 못해 옛 판을 쓰는 구간과 빠진 조각을 보지 못함. ${known(e).message}` }; }
}

function summary(dir, kit, trouble) {
  const slots = slotsOf(kit);
  const uploads = uploadsOf(dir, kit);
  const { edits, trouble: unread } = editsOf(dir);
  const notes = [trouble && `kit.json 을 읽지 못해 앞의 칸 목록을 씀. ${trouble.message}`, unread, ...staleUses(edits, uploads), ...outdated(kit, uploads)].filter(Boolean);
  const left = (edits.segments ?? []).length ? unused(kit, edits, uploads) : [];
  if (left.length) notes.push(`받았지만 edits.json 에 없음: ${names(left)}`);
  return { slots, uploads, notes, todo: ready(slots, uploads), fix: fixing(slots, uploads) };
}

function nextStep({ slots, uploads, todo, fix }) {
  if (fix.length) return `고치는 글로 다시 받을 것: ${names(fix)}`;
  if (todo.length) return `만들 차례: ${names(todo)}`;
  return slots.every((s) => s.kind === 'final' || uploads[s.id]) ? '모두 받음. inspect 로 재고 편집함' : '앞의 그림부터 받음';
}

/** 본 적 없는 판인가. 지우고 다시 올리면 번호가 같으므로 수정 시각도 견줌. 옛 기록은 번호만 든 수임. */
function isNew(now, old) {
  if (!old || typeof old === 'number') return now.n > (old || 0);
  return now.n > old.n || now.at > old.at || (now.n === old.n && now.at !== old.at);
}
/** 칸마다 가장 나중 판(now)과 마지막으로 본 뒤에 온 칸(fresh). */
function arrivals(dir, kit) {
  const seen = readOr(seenFile(dir), null) ?? {};
  const now = {};
  for (const { id } of slotsOf(kit)) { const last = versions(path.join(dir, 'upload'), id).at(-1); if (last) now[id] = { n: last.n, at: last.at }; }
  return { kit, now, fresh: Object.keys(now).filter((id) => isNew(now[id], seen[id])) };
}

/** 새 파일이 올 때까지 기다림. 도중에 kit.json 이 틀리면 앞의 것으로 이어 가고, 그 까닭을 trouble 에 담음. */
async function waitFor(dir, minutes) {
  const until = Date.now() + minutes * 60e3;
  let [kit, trouble] = [safeKit(dir), null];
  for (;;) {
    const got = arrivals(dir, kit);
    if (got.fresh.length) return { ...got, trouble };
    if (Date.now() >= until) throw trouble ?? new Stop(CODE.notYet, `${minutes}분 동안 새 파일이 오지 않음`, 'status --wait 를 다시 돌리거나 사용자에게 물음');
    await new Promise((r) => setTimeout(r, Math.min(2000, Math.max(50, until - Date.now()))));
    try { [kit, trouble] = [safeKit(dir), null]; } catch (e) { trouble = known(e); }
  }
}

const versionText = (up) => (up ? `${up.n}판${up.w ? ` ${up.w}x${up.h}` : ''}` : '아직 없음');

export async function runStatus(dir, wait) {
  const minutes = wait === undefined ? 0 : Number(wait);
  if (!(minutes >= 0 && minutes <= 600)) throw wrong(`--wait 는 0~600 분: ${wait}`);
  const got = wait === undefined ? arrivals(dir, safeKit(dir)) : await waitFor(dir, minutes);
  const s = summary(dir, got.kit, got.trouble);
  for (const { id, kind } of s.slots) console.log(`${KIND[kind]} ${id}: ${versionText(s.uploads[id])}${got.fresh.includes(id) ? ' (새로 옴)' : ''}`);
  for (const n of s.notes) console.log(`알림 ${n}`);
  writeWhole(seenFile(dir), `${JSON.stringify(got.now)}\n`); // 결과를 낸 뒤에 적음. 먼저 적으면 도중에 실패했을 때 새 파일 소식을 잃음
  return { code: CODE.ok, reason: got.fresh.length ? `새로 온 것: ${got.fresh.join(', ')}` : '새로 온 것 없음', next: nextStep(s), fresh: got.fresh, notes: s.notes, uploads: Object.fromEntries(Object.entries(s.uploads).map(([k, u]) => [k, u.n])) };
}
