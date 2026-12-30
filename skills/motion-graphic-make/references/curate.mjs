#!/usr/bin/env node
/*
 * Review page for the 3d-intro-build and motion-graphic-make skills (scripts/sync-adapter.js keeps
 * the copies identical). Every take (a still, a clip, a snapshot, a render) is a card beside the
 * prompt that made it, so a person judges the output and its instructions together, before any
 * further paid step. The convention is a local page on an unused port, never a claude.ai artifact.
 *
 * Files in the project folder:
 *   IN   curate-input.json  { title?, stage, stageLabel?, promptLabel?, budgetUsd?, spentUsd?,
 *                             scenes: [{ id, label?, takes: [{ file, take?, prompt?, negativePrompt?,
 *                             model?, size?, seconds?, firstFrame?, lastFrame?, createdAt?, costUsd? }] }] }
 *        stage: stills | clips | snapshots | render (or any name). `variants` is read as `takes`.
 *        Every file is relative to the project folder; one outside it is refused.
 *   OUT  decisions.json     { <stage>: { updatedAt, scenes: [{ id, verdict, chosen?, note?, rejected[],
 *                             archived?, by: page|chat, at, sha256? }] } }
 *        verdict: approve (chosen is the take to use) | regenerate (note says what to change) | pending.
 *
 * Usage:
 *   node curate.mjs <projectDir> [--port N] [--minutes N]   serve the page from a process of its own, print its
 *                   address and exit; nothing here waits for the person (state: <projectDir>/curate.server.json).
 *                   The server ends by itself N minutes (default 720) after the last request.
 *   node curate.mjs --foreground <projectDir> ...    the same server in this process, with its errors on stderr
 *   node curate.mjs --stop [projectDir]              end that server
 *   node curate.mjs --status [projectDir]            what the person has decided so far, read at once
 *   node curate.mjs --approve-all [projectDir]       record that the person approved everything on the page, in chat
 *   node curate.mjs --record [projectDir] --scene <id|n> --verdict approve|regenerate|reject|pending
 *                   [--take <n|file>] [--note "..."]  record a verdict given in chat
 *   node curate.mjs --record [projectDir] --stage <stage> --file <file> --verdict approve|regenerate|reject|pending
 *                   [--note "..."]  the same for one file of any stage, with its sha256; needs no curate-input.json
 *   node curate.mjs --approved [projectDir] --stage <stage> --file <file>
 *                   exit 0 when decisions.json approves that file as it is now, 1 with the reason when not
 *   node curate.mjs --archive [projectDir]           move rejected takes to rejected-YYYYMMDD/
 *   node curate.mjs --help | -h                      how to call it; starts nothing
 *   An option it does not know, one without its value, a second folder, and a start without a folder or with
 *   a verdict's options exit 2; a start in a folder without curate-input.json exits 1. None starts a server.
 *   PREVIEW_HOST=0.0.0.0 binds every interface and prints a warning.
 * The server answers only the images and videos the input lists as takes and frames, inside the
 * project by path and by link (never other files of the folder), only to a Host that is localhost
 * or an IP address, and takes verdicts only as JSON from its own page; a page drawn before a newer
 * verdict (one recorded in chat) gets 409 instead of overwriting it. Errors name no absolute path.
 * A start while the recorded server runs only reports its address; with another PREVIEW_HOST or a
 * --port other than the one it listens on or its own start asked for, it exits 1: --stop first.
 * Each take's sha256 is read in chunks (any size) from the server start on, and again once the file
 * changes.
 *
 * Runtime: Node >=18 builtins only. No shell, cross-platform.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  IDLE_MINUTES, LOOPBACK, READ_FLAGS, answersPid, decodePath, endWhenIdle, forgetSelf, hostAllowed, hostWarning, idleMinutes,
  isRunning, launch, listen, portMatches, readState, removeState, resolveInside, send, sendFile, stopServer, urlFor, writeState,
} from './preview-lib.mjs';

const INPUT = 'curate-input.json';
const DECISIONS = 'decisions.json';
const STATE = 'curate.server.json';
const SELF = fileURLToPath(import.meta.url);
const STAGE_LABELS = { stills: '스틸 검토', clips: '클립 검토', snapshots: '스냅숏 검토', render: '렌더 검토' };
const INSTRUCTION_STAGES = new Set(['snapshots', 'render']);
const VERDICTS = new Set(['approve', 'regenerate', 'reject', 'pending']);
const VIDEO = /\.(mp4|webm|mov)$/i;

const escHtml = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const escAttr = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// A project-relative file as a URL path, each segment encoded.
const fileUrl = (file) => '/' + String(file).replace(/^[.][/\\]/, '').split(/[\\/]/).map(encodeURIComponent).join('/');
const money = (n) => `$${Number(Number(n).toFixed(3))}`;
const inside = (dir, file) => typeof file === 'string' && file !== '' && resolveInside(dir, '/' + file) !== null;
const MEDIA = /\.(png|jpe?g|webp|gif|mp4|webm|mov)$/i;

// Where a path's links lead: null when they stay in the project and end at an image or a video (a
// file not there yet goes by its path), else why not.
function linkRefusal(dir, fp) {
  let real;
  try { real = fs.realpathSync(fp); } catch { return null; }
  return realRefusal(dir, real);
}

function realRefusal(dir, real) {
  if (!real.startsWith(fs.realpathSync(dir) + path.sep)) return '링크가 프로젝트 폴더 밖을 가리켜 보이지 않습니다.';
  return MEDIA.test(real) ? null : '링크가 이미지나 영상이 아닌 파일을 가리켜 보이지 않습니다.';
}

// What a listed path may be served as: { dev, ino } (BigInt) of the file its links lead to, taken without
// following a link, so a link put in its place after this check is not that file. null when there is
// no such file, or its links leave the project or end at a file that is not an image or a video.
function servedFile(dir, fp) {
  try {
    const real = fs.realpathSync(fp);
    if (realRefusal(dir, real)) return null;
    const st = fs.lstatSync(real, { bigint: true });
    return { dev: st.dev, ino: st.ino };
  } catch {
    return null;
  }
}

// Why a listed file is neither shown nor served nor hashed, or null when it may be: it must be an
// image or a video inside the project, by its path and by where its links lead, so a key file or
// a record listed by mistake never leaves the folder.
function refusal(dir, file) {
  if (!inside(dir, file)) return '파일 경로가 프로젝트 폴더 밖이라 보이지 않습니다.';
  if (!MEDIA.test(file)) return '이미지나 영상 파일이 아니라 보이지 않습니다.';
  return linkRefusal(dir, path.join(dir, file));
}

// ---- input and decisions ----------------------------------------------------

// The file as text: UTF-8, a leading BOM dropped (Windows Notepad writes one). Other bytes (cp949 from an editor on
// Windows, a DRM-encrypted file) stop here with the file's name: read as U+FFFD they would reach the page, and a
// verdict or an archive would write the record back without the original bytes.
function readUtf8(file) {
  const bytes = fs.readFileSync(file);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error(`curate: ${path.basename(file)} 이 UTF-8 이 아닙니다(cp949 같은 다른 인코딩이나 암호화된 파일). UTF-8 로 저장한 뒤 다시 하세요`);
  }
}

export function readInput(dir) {
  const raw = JSON.parse(readUtf8(path.join(dir, INPUT)));
  const scenes = (Array.isArray(raw.scenes) ? raw.scenes : []).map((s, i) => ({
    ...s, id: String(s.id ?? `scene-${i + 1}`), label: s.label || String(s.id ?? `scene-${i + 1}`),
    takes: (Array.isArray(s.takes) ? s.takes : Array.isArray(s.variants) ? s.variants : [])
      .map((t, j) => ({ ...t, take: t.take ?? j + 1 })),
  }));
  return { ...raw, stage: raw.stage || 'stills', scenes };
}

// No file yet is an empty record; a file that does not parse stops the work, so that a hand edit gone
// wrong is not replaced with the other stages' verdicts lost.
export function readDecisions(dir) {
  let text;
  try { text = readUtf8(path.join(dir, DECISIONS)); } catch (e) {
    if (e.code === 'ENOENT') return {};
    throw e;
  }
  try { return JSON.parse(text); } catch (e) {
    throw new Error(`curate: ${DECISIONS} 을 읽지 못했습니다(${e.message}). 고치거나 지운 뒤 다시 하세요`);
  }
}

// Written whole or not at all: a crash mid-write leaves the previous file.
// The temp name is random and opened exclusively: a link a repository put at a guessable name is never written through.
function writeJson(file, value) {
  const tmp = `${file}.${crypto.randomBytes(8).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
  try { fs.renameSync(tmp, file); } catch (e) { removeState(tmp); throw e; }
}

const writeDecisions = (dir, all) => writeJson(path.join(dir, DECISIONS), all);

// The verdict a scene's choice and note add up to: a note asks for a new take.
const verdictOf = (e) => (e.note ? 'regenerate' : e.chosen ? 'approve' : 'pending');

function entryFor(stageDecisions, id) {
  let e = stageDecisions.scenes.find((x) => x.id === id);
  if (!e) stageDecisions.scenes.push((e = { id, verdict: 'pending', rejected: [] }));
  e.rejected = Array.isArray(e.rejected) ? e.rejected : [];
  return e;
}

function stageOf(all, stage) {
  all[stage] = all[stage] && Array.isArray(all[stage].scenes) ? all[stage] : { scenes: [] };
  return all[stage];
}

function findScene(input, ref) {
  const byId = input.scenes.find((s) => s.id === String(ref));
  const byNumber = /^\d+$/.test(String(ref)) ? input.scenes[Number(ref) - 1] : undefined;
  const scene = byId || byNumber;
  if (!scene) throw new Error(`curate: 장면 ${ref} 을 찾지 못했습니다`);
  return scene;
}

function findTake(scene, ref) {
  const take = scene.takes.find((t) => String(t.take) === String(ref) || t.file === ref);
  if (!take) throw new Error(`curate: ${scene.id} 에 테이크 ${ref} 가 없습니다`);
  return take.file;
}

// How a verdict given in chat changes one scene's entry. A reject drops the take from the choice.
const CHAT_VERDICTS = {
  pending: (e) => Object.assign(e, { rejected: [], chosen: undefined, note: undefined }),
  approve: (e, file, note) => Object.assign(e, { chosen: file, note: note || undefined, rejected: e.rejected.filter((f) => f !== file) }),
  reject: (e, file) => {
    if (!e.rejected.includes(file)) e.rejected.push(file);
    if (e.chosen === file) e.chosen = undefined;
  },
  regenerate: (e, file, note) => {
    if (note !== undefined) e.note = note || undefined;
    if (file) e.chosen = file;
  },
};

function applyVerdict(e, verdict, file, note) {
  CHAT_VERDICTS[verdict](e, file, note);
  e.verdict = verdict === 'regenerate' ? 'regenerate' : verdictOf(e);
  return e;
}

/** Records a verdict given in chat: scene by id or 1-based number, take by number or file. */
export function recordDecision(dir, { scene, verdict, take, note }, now = new Date()) {
  if (!VERDICTS.has(verdict)) throw new Error(`curate: 판정은 approve, regenerate, reject, pending 중 하나입니다 (${verdict})`);
  const input = readInput(dir);
  const s = findScene(input, scene);
  const needsTake = verdict === 'approve' || verdict === 'reject';
  if (needsTake && take === undefined) throw new Error(`curate: ${verdict} 에는 테이크 번호가 필요합니다`);
  const file = take === undefined ? undefined : findTake(s, take);
  const all = readDecisions(dir);
  const stage = stageOf(all, input.stage);
  const e = applyVerdict(entryFor(stage, s.id), verdict, file, note);
  Object.assign(e, { by: 'chat', at: now.toISOString(), sha256: undefined });
  stage.updatedAt = now.toISOString();
  writeDecisions(dir, all);
  return e;
}

// A file named on the command line, as decisions.json names it: relative to the project, with forward slashes.
function namedFile(dir, stage, file) {
  if (!stage || !file) throw new Error('curate: --stage 와 --file 은 함께 씁니다');
  if (!Object.hasOwn(STAGE_LABELS, stage)) throw new Error(`curate: --stage 는 ${Object.keys(STAGE_LABELS).join(', ')} 중 하나입니다 (${stage})`);
  const rel = path.relative(dir, path.resolve(dir, file)).split(path.sep).join('/');
  const no = refusal(dir, rel);
  if (no) throw new Error(`curate: ${file}: ${no}`);
  if (!fs.existsSync(path.join(dir, rel))) throw new Error(`curate: 파일이 없습니다: ${rel} (프로젝트 폴더 기준 경로)`);
  return rel;
}

// macOS may list a Hangul name decomposed where the record has it composed.
const sameName = (a, b) => typeof a === 'string' && a.normalize('NFC') === b.normalize('NFC');

// The scene a file's verdict belongs to: the one that already has it, the one the review page shows it in, or the file itself.
function sceneIdOf(dir, stageName, stage, file) {
  const known = stage.scenes.find((e) => sameName(e.id, file) || sameName(e.chosen, file));
  if (known) return known.id;
  let input;
  try { input = readInput(dir); } catch { return file; }
  const shown = input.stage === stageName && input.scenes.find((s) => s.takes.some((t) => sameName(t.file, file)));
  return shown ? shown.id : file;
}

/** Records a verdict given in chat on one file of `stage`, with the file's sha256. The other stages and curate-input.json stay as they are. */
export async function recordFile(dir, { stage: name, file: given, verdict, note }, now = new Date()) {
  if (!VERDICTS.has(verdict)) throw new Error(`curate: 판정은 approve, regenerate, reject, pending 중 하나입니다 (${verdict})`);
  if (verdict === 'approve' && note) throw new Error('curate: 메모는 재생성 요청입니다. approve 에는 --note 를 쓰지 않습니다');
  const file = namedFile(dir, name, given);
  const sha256 = await hashFile(path.join(dir, file));
  const all = readDecisions(dir);
  const stage = stageOf(all, name);
  const e = applyVerdict(entryFor(stage, sceneIdOf(dir, name, stage, file)), verdict, file, note);
  Object.assign(e, { by: 'chat', at: now.toISOString(), sha256 });
  stage.updatedAt = now.toISOString();
  writeDecisions(dir, all);
  return e;
}

/** The approval of `file` in decisions.json. Throws when there is none, or when the file changed after it. */
export async function approvalOf(dir, { stage: name, file: given }) {
  const file = namedFile(dir, name, given);
  const e = stageOf(readDecisions(dir), name).scenes.find((x) => x.verdict === 'approve' && sameName(x.chosen, file));
  if (!e) {
    throw new Error(`curate: ${DECISIONS} 의 ${name} 에 ${file} 의 승인이 없습니다. 사용자가 이 파일을 승인했을 때만 `
      + `--record <projectDir> --stage ${name} --file "${file}" --verdict approve 로 남깁니다`);
  }
  if (!(await sameAsJudged(dir, file, e))) throw new Error(`curate: ${file} 이 승인 뒤에 바뀌었습니다. 지금 파일로 다시 판정받으세요`);
  return { ...e, file };
}

// Whether the file is still the one the verdict was given on. One from the page has no sha256: the file must be older than it.
async function sameAsJudged(dir, file, e) {
  const fp = path.join(dir, file);
  return e.sha256 ? e.sha256 === await hashFile(fp) : fs.statSync(fp).mtimeMs <= Date.parse(e.at);
}

// The take "all approved" means for a scene: the one already chosen, or the only one not rejected.
function onlyTake(scene, e) {
  if (e?.verdict === 'approve' && e.chosen) return e.chosen;
  const live = scene.takes.filter((t) => !(e?.rejected ?? []).includes(t.file));
  if (live.length !== 1) {
    throw new Error(`curate: ${scene.label} 의 테이크가 ${live.length}개라 어느 것의 승인인지 알 수 없습니다. 아무것도 적지 않았습니다. `
      + '사용자가 고른 테이크를 --record <projectDir> --scene <번호> --verdict approve --take <번호> 로 남기세요');
  }
  return live[0].file;
}

/**
 * Records in chat's name that every scene of the page is approved, `pick` naming each scene's take. All or nothing: a
 * scene the person asked to change, or approved in another take, stops it before anything is written.
 */
export async function approveAll(dir, { pick = onlyTake } = {}) {
  const input = readInput(dir);
  if (!input.scenes.length) throw new Error(`curate: ${INPUT} 에 장면이 없습니다`);
  const entries = new Map(stageOf(readDecisions(dir), input.stage).scenes.map((e) => [e.id, e]));
  const picked = input.scenes.map((s) => ({ s, e: entries.get(s.id), file: pick(s, entries.get(s.id)) }));
  const other = picked.filter(({ e, file }) => e?.verdict === 'regenerate' || (e?.verdict === 'approve' && e.chosen !== file));
  if (other.length) {
    throw new Error(`curate: 재생성 요청이나 다른 테이크의 승인이 남은 장면이 있습니다: ${other.map(({ s }) => s.label).join(', ')}. 아무것도 적지 않았습니다. `
      + `그 판정대로 하거나, 사용자가 이 장면도 지금 모습으로 승인했으면 장면마다 --record <projectDir> --stage ${input.stage} --file "<파일>" --verdict approve`);
  }
  for (const { file } of picked) namedFile(dir, input.stage, file);
  for (const { file } of picked) await recordFile(dir, { stage: input.stage, file, verdict: 'approve' });
  return { stage: input.stage, scenes: picked.map(({ s, file }) => ({ label: s.label, file })) };
}

/** What the person has decided on the stage the page shows: { stage, scenes: [{ label, verdict, note }] }. An approved file that changed since is `changed`. */
export async function statusOf(dir) {
  const input = readInput(dir);
  const entries = new Map(stageOf(readDecisions(dir), input.stage).scenes.map((e) => [e.id, e]));
  const scenes = [];
  for (const s of input.scenes) {
    const e = entries.get(s.id);
    let verdict = CHIPS[e?.verdict] ? e.verdict : 'pending';
    if (verdict === 'approve' && !(await sameAsJudged(dir, e.chosen, e).catch(() => false))) verdict = 'changed';
    scenes.push({ label: s.label, verdict, note: e?.note });
  }
  return { stage: input.stage, scenes };
}

const stale = () => Object.assign(new Error('curate: 페이지를 연 뒤 판정이 바뀌었습니다. 새로 고친 뒤 다시 저장하세요'), { status: 409 });

// One scene's verdict as the page sends it: the chosen take, a note, the rejected takes.
function pageEntry(stage, scene, p, now) {
  const files = new Set(scene.takes.map((t) => t.file));
  if (p.chosen && !files.has(p.chosen)) throw new Error(`curate: ${scene.id} 의 선택이 테이크가 아닙니다`);
  const rejected = (Array.isArray(p.rejected) ? p.rejected : []).filter((f) => files.has(f));
  const e = entryFor(stage, scene.id);
  Object.assign(e, { chosen: p.chosen || undefined, note: String(p.note ?? '').trim() || undefined, rejected });
  return Object.assign(e, { verdict: verdictOf(e), by: 'page', at: now.toISOString(), sha256: undefined });
}

// Verdicts the page sends. `basedOn` is the record the page was drawn from; a verdict recorded since
// (in chat) is not overwritten.
function applyPageDecisions(dir, payload, now = new Date()) {
  const input = readInput(dir);
  const all = readDecisions(dir);
  const stage = stageOf(all, input.stage);
  if ((payload.basedOn || '') !== (stage.updatedAt || '')) throw stale();
  for (const p of Array.isArray(payload.scenes) ? payload.scenes : []) pageEntry(stage, findScene(input, p.id), p, now);
  stage.updatedAt = now.toISOString();
  writeDecisions(dir, all);
  return stage;
}

const dated = (now) => `rejected-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;

// Moves a take into `folder`, keeping its place relative to the project however its path is spelled.
function moveInto(dir, file, folder) {
  const src = path.normalize(path.join(dir, file));
  const rel = path.relative(dir, src);
  const dest = path.join(dir, folder, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.renameSync(src, dest);
  return { file, to: [folder, ...rel.split(path.sep)].join('/') };
}

/** Moves the current stage's rejected takes into rejected-YYYYMMDD/ and drops them from the input. */
export function archiveRejected(dir, { now = new Date() } = {}) {
  const raw = JSON.parse(readUtf8(path.join(dir, INPUT)));
  const input = readInput(dir);
  const all = readDecisions(dir);
  const stage = stageOf(all, input.stage);
  const moves = [];
  for (const e of stage.scenes) {
    const moved = e.rejected.filter((f) => !refusal(dir, f) && fs.existsSync(path.join(dir, f))).map((f) => moveInto(dir, f, dated(now)));
    e.archived = [...(e.archived || []), ...moved];
    e.rejected = e.rejected.filter((f) => !moved.some((m) => m.file === f));
    moves.push(...moved);
  }
  if (!moves.length) return moves;
  const gone = new Set(moves.map((m) => m.file));
  for (const s of raw.scenes || []) {
    for (const key of ['takes', 'variants']) if (Array.isArray(s[key])) s[key] = s[key].filter((t) => !gone.has(t.file));
  }
  writeJson(path.join(dir, INPUT), raw);
  writeDecisions(dir, all);
  return moves;
}

// ---- the page -----------------------------------------------------------------

// sha256 of a file, read in chunks so a render of any size never sits whole in memory (one read
// stops at 2 GiB), and only up to the size it had when the read began, so a file that grows or
// never ends (/proc) is still read once. Once per version of the file: the key holds its inode,
// size, mtime and ctime, so a regenerated take is hashed anew; a view that finds the read already
// going closes its own file and waits for that one. Rejects for a file that cannot be read, and for
// anything but a regular file (a link to /dev/zero, a FIFO; opened without blocking in case the
// path turns into one after the first check).
const hashes = new Map();
const notRegular = () => new Error('일반 파일 아님');
// A file changed within this long of a hash may change again in the same timestamp step (2 s on FAT):
// its hash is not kept, so the next view reads it again.
const RACY_MS = 3000n;
const keyOf = (fp, st) => `${fp}:${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`;
const racy = (st, startedNs) => startedNs - (st.ctimeNs > st.mtimeNs ? st.ctimeNs : st.mtimeNs) < RACY_MS * 1_000_000n;
export async function hashFile(fp) {
  if (!(await fs.promises.stat(fp)).isFile()) throw notRegular();
  const fh = await fs.promises.open(fp, READ_FLAGS);
  let done;
  try {
    const startedNs = BigInt(Date.now()) * 1_000_000n;
    const st = await fh.stat({ bigint: true });
    if (!st.isFile()) throw notRegular();
    const key = keyOf(fp, st);
    done = hashes.get(key);
    if (done) return done;
    done = sha256Of(fh, Number(st.size));
    hashes.set(key, done);
    await done.catch(() => {});
    if (racy(st, startedNs) || !(await done.then(() => true, () => false))) hashes.delete(key);
  } finally {
    await fh.close();
  }
  return done;
}

// sha256 of the first `size` bytes of an open file.
function sha256Of(fh, size) {
  const h = crypto.createHash('sha256');
  if (size === 0) return Promise.resolve(h.digest('hex'));
  return new Promise((resolve, reject) => {
    fh.createReadStream({ start: 0, end: size - 1, autoClose: false })
      .on('error', reject).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex')));
  });
}

// What a card shows for a take's file: its sha256, or why there is none.
async function hashText(dir, file) {
  if (refusal(dir, file)) return '보이지 않음';
  const fp = path.join(dir, file);
  if (!fs.existsSync(fp)) return '파일 없음';
  try { return await hashFile(fp); } catch (e) { return `해시 실패(${e.code || e.message})`; }
}

// The hash text of every listed take by file, four files at a time per call (a long list must not
// run out of file handles), before the page is drawn.
// A take not hashed within waitMs shows that its read goes on; the next view shows its hash.
const HASH_WAIT_MS = 5000;
const STILL_READING = '읽는 중(새로 고치면 보임)';
async function takeHashes(input, dir, waitMs = HASH_WAIT_MS) {
  const files = [...new Set(input.scenes.flatMap((s) => s.takes.map((t) => t.file)))];
  const out = new Map();
  let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const f = files[next++];
      out.set(f, await hashText(dir, f));
    }
  };
  const all = Promise.all(Array.from({ length: Math.min(4, files.length) }, worker));
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, waitMs); });
  await Promise.race([all, late]);
  clearTimeout(timer);
  return new Map(files.map((f) => [f, out.has(f) ? out.get(f) : STILL_READING]));
}

function media(t, dir) {
  const no = refusal(dir, t.file);
  if (no) return `<p class="refused">${no}</p>`;
  const src = escAttr(fileUrl(t.file));
  return VIDEO.test(t.file)
    ? `<video src="${src}" muted loop autoplay playsinline preload="metadata"></video>`
    : `<img src="${src}" alt="" loading="lazy">`;
}

function frameRow(label, file, dir) {
  if (!file) return '';
  const thumb = refusal(dir, file) ? '' : `<img class="thumb" src="${escAttr(fileUrl(file))}" alt="">`;
  return `<dt>${label}</dt><dd>${thumb}<code>${escHtml(file)}</code></dd>`;
}

function fileFacts(t, hash) {
  return `<dt>파일</dt><dd><code>${escHtml(t.file ?? '')}</code></dd><dt>sha256</dt><dd><code class="hash">${escHtml(hash)}</code></dd>`;
}

function facts(t, ctx) {
  const row = (label, v) => (v === undefined || v === null || v === '' ? '' : `<dt>${label}</dt><dd>${escHtml(v)}</dd>`);
  return '<dl>'
    + (t.prompt ? `<dt>${ctx.promptLabel}</dt><dd class="prompt">${escHtml(t.prompt)}</dd>` : '')
    + row('제외 프롬프트', t.negativePrompt) + row('모델', t.model) + row('크기', t.size)
    + row('길이', t.seconds != null ? `${t.seconds}초` : null)
    + frameRow('첫 프레임', t.firstFrame, ctx.dir) + frameRow('끝 프레임', t.lastFrame, ctx.dir)
    + row('생성 시각', t.createdAt) + row('비용', t.costUsd != null ? money(t.costUsd) : null)
    + fileFacts(t, ctx.hashes.get(t.file)) + '</dl>';
}

function card(t, ctx, e) {
  const cls = ['card', e.chosen === t.file ? 'selected' : '', e.rejected.includes(t.file) ? 'rejected' : ''].filter(Boolean).join(' ');
  return `<article class="${cls}" data-file="${escAttr(t.file ?? '')}">
      <div class="media">${media(t, ctx.dir)}</div>
      <div class="meta"><strong>테이크 ${escHtml(t.take)}</strong>${facts(t, ctx)}
        <div class="actions"><button type="button" data-act="choose">이 테이크로 승인</button>
        <button type="button" data-act="reject">탈락</button></div></div>
    </article>`;
}

const CHIPS = { approve: '승인', regenerate: '재생성 요청', pending: '대기' };

function sceneBlock(s, i, ctx) {
  const found = ctx.entries.get(s.id) || { verdict: 'pending', rejected: [] };
  const e = { ...found, verdict: CHIPS[found.verdict] ? found.verdict : 'pending' };
  const cards = s.takes.map((t) => card(t, ctx, e)).join('\n      ') || '<p class="empty">테이크가 없습니다.</p>';
  return `<section class="scene" data-scene-id="${escAttr(s.id)}">
    <div class="scene-head"><h2>${i + 1}. ${escHtml(s.label)}</h2><span class="chip ${e.verdict}" data-chip>${CHIPS[e.verdict] || '대기'}</span></div>
    <div class="takes">
      ${cards}
    </div>
    <label class="note"><span>재생성 메모 (비우면 고른 테이크로 승인)</span>
      <textarea data-note rows="2">${escHtml(e.note || '')}</textarea></label>
  </section>`;
}

function summary(input, entries) {
  const approved = input.scenes.filter((s) => entries.get(s.id)?.verdict === 'approve').length;
  const spent = input.spentUsd ?? input.scenes.flatMap((s) => s.takes).reduce((a, t) => a + (Number(t.costUsd) || 0), 0);
  const budget = input.budgetUsd != null ? ` / 승인 예산 ${money(input.budgetUsd)}` : '';
  const stage = input.stageLabel || STAGE_LABELS[input.stage] || input.stage;
  return `<strong>${escHtml(stage)}</strong> <span>승인 ${approved} / ${input.scenes.length}</span> <span>누적 비용 ${money(spent)}${budget}</span>`;
}

/** The review page for `input`. Resolves once every listed take is hashed. */
export async function renderPage(input, decisions, { dir, hashWaitMs }) {
  const stage = decisions[input.stage] || { scenes: [] };
  const entries = new Map(stage.scenes.map((e) => [e.id, { ...e, rejected: e.rejected || [] }]));
  const promptLabel = input.promptLabel || (INSTRUCTION_STAGES.has(input.stage) ? '구성 지시문' : '프롬프트');
  const ctx = { dir, promptLabel, entries, hashes: await takeHashes(input, dir, hashWaitMs) };
  const body = input.scenes.map((s, i) => sceneBlock(s, i, ctx)).join('\n') || '<p class="empty">curate-input.json 에 장면이 없습니다.</p>';
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escHtml(STAGE_LABELS[input.stage] || input.stage)}${input.title ? ' - ' + escHtml(input.title) : ''}</title>
<style>${PAGE_CSS}</style></head>
<body><header class="bar"><div class="bar-in"><div class="sum">${summary(input, entries)}</div>
<button id="save" class="btn">판정 저장</button></div></header>
<main id="app" data-based-on="${escAttr(stage.updatedAt || '')}">${body}</main>
<div id="done" class="done" hidden><div class="done-card">판정을 저장했습니다. 에이전트로 돌아가세요.</div></div>
<script>${PAGE_JS}</script></body></html>
`;
}

const PAGE_CSS = `
:root{--bg:#f5f3ef;--panel:#fff;--ink:#23202a;--muted:#6c6675;--line:#e2ddd4;--accent:#7c5cbf;--ok:#2f7d4f;--warn:#b26a00;--bad:#b3261e}
@media (prefers-color-scheme:dark){:root{--bg:#17151b;--panel:#201d26;--ink:#ece8f1;--muted:#a49db1;--line:#322d3c;--accent:#a488e6;--ok:#7fd3a0;--warn:#e6b063;--bad:#f2b8b5}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.5 system-ui,-apple-system,"Segoe UI","Noto Sans KR",sans-serif}
.bar{position:sticky;top:0;z-index:5;background:var(--panel);border-bottom:1px solid var(--line)}
.bar-in{max-width:1400px;margin:0 auto;padding:10px 20px;display:flex;gap:16px;align-items:center;justify-content:space-between}
.sum{display:flex;gap:18px;flex-wrap:wrap;align-items:baseline}.sum span{color:var(--muted)}
.btn{border:0;border-radius:8px;background:var(--accent);color:#fff;font-weight:600;padding:9px 18px;cursor:pointer}.btn:disabled{opacity:.5}
main{max-width:1400px;margin:0 auto;padding:18px 20px}
.scene{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px;margin-bottom:16px}
.scene-head{display:flex;gap:12px;align-items:center}.scene-head h2{font-size:16px;margin:0}
.chip{font-size:12px;font-weight:600;padding:2px 10px;border-radius:999px;border:1px solid currentColor}
.chip.approve{color:var(--ok)}.chip.regenerate{color:var(--warn)}.chip.pending{color:var(--muted)}
.takes{display:flex;gap:12px;overflow-x:auto;padding:12px 0}
.card{flex:0 0 340px;border:2px solid var(--line);border-radius:10px;overflow:hidden;display:flex;flex-direction:column}
.card.selected{border-color:var(--ok)}.card.rejected{border-color:var(--bad);opacity:.6}
.media img,.media video{display:block;width:100%;height:auto;background:#000}
.meta{padding:8px 10px}.meta dl{display:grid;grid-template-columns:max-content 1fr;gap:2px 8px;margin:6px 0}
.meta dt{color:var(--muted)}.meta dd{margin:0;overflow-wrap:anywhere}.prompt{white-space:pre-wrap;max-height:9em;overflow:auto}
.thumb{width:72px;height:auto;vertical-align:middle;margin-right:6px}.hash{font-size:11px}
.actions{display:flex;gap:8px}.actions button{border:1px solid var(--line);background:var(--bg);color:var(--ink);border-radius:6px;padding:4px 10px;cursor:pointer}
.note span{display:block;color:var(--muted);font-size:13px}.note textarea{width:100%;border:1px solid var(--line);border-radius:8px;padding:6px 8px;font:inherit;background:var(--bg);color:var(--ink)}
.refused,.empty{color:var(--bad)}[hidden]{display:none!important}
.done{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:color-mix(in srgb,var(--bg) 82%,transparent);z-index:10}
.done-card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:24px 32px;font-size:17px;font-weight:600}`;

const PAGE_JS = `
const chip = (scene) => {
  const c = scene.querySelector('[data-chip]');
  const note = scene.querySelector('[data-note]').value.trim();
  const v = note ? 'regenerate' : scene.querySelector('.card.selected') ? 'approve' : 'pending';
  c.className = 'chip ' + v; c.textContent = { approve: '승인', regenerate: '재생성 요청', pending: '대기' }[v];
};
document.getElementById('app').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-act]'); if (!btn) return;
  const card = btn.closest('.card'); const scene = card.closest('.scene');
  if (btn.dataset.act === 'choose') {
    scene.querySelectorAll('.card').forEach((c) => c.classList.remove('selected'));
    card.classList.add('selected'); card.classList.remove('rejected');
  } else { card.classList.toggle('rejected'); if (card.classList.contains('rejected')) card.classList.remove('selected'); }
  chip(scene);
});
document.getElementById('app').addEventListener('input', (e) => { const s = e.target.closest('.scene'); if (s) chip(s); });
document.getElementById('save').addEventListener('click', async () => {
  const basedOn = document.getElementById('app').dataset.basedOn;
  const scenes = [...document.querySelectorAll('.scene')].map((s) => ({ id: s.dataset.sceneId,
    chosen: s.querySelector('.card.selected')?.dataset.file || '', note: s.querySelector('[data-note]').value,
    rejected: [...s.querySelectorAll('.card.rejected')].map((c) => c.dataset.file) }));
  const btn = document.getElementById('save'); btn.disabled = true;
  try {
    const r = await fetch('/decide', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ basedOn, scenes }) });
    if (!r.ok) throw new Error(await r.text());
    document.getElementById('done').hidden = false;
  } catch (err) { btn.disabled = false; alert('저장하지 못했습니다: ' + (err && err.message ? err.message : err)); }
});`;

// ---- the server ---------------------------------------------------------------

function readBody(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > limit) { req.destroy(); reject(new Error('too large')); } });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

// Verdicts come only from the page itself: JSON (a cross-site form or text/plain post is refused,
// and JSON across sites needs a preflight this server never grants) from its own origin.
// Text for the server's terminal: every control character escaped, C0 by JSON and the rest (DEL, C1,
// bidirectional marks) by hand, so a request body cannot drive the terminal.
const logSafe = (text) => JSON.stringify(String(text))
  .replace(/[\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

// What a failure tells the page: a curate: message as it is; anything else only by its code (a system
// message names absolute paths), with the whole of it on the server's stderr (seen with --foreground), escaped (a request
// body's control characters must not reach the terminal).
function failureText(e, what) {
  if (String(e.message).startsWith('curate:')) return e.message;
  console.error(`curate: ${what}: ${logSafe(e.message || e)}`);
  return `${what}(${e.code || e.name || 'error'})`;
}

async function decide(dir, req, res) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return send(res, 415, 'JSON only');
  const origin = req.headers.origin;
  if (origin && origin !== `http://${req.headers.host}`) return send(res, 403, 'verdicts from another origin are refused');
  try {
    const stage = applyPageDecisions(dir, JSON.parse(await readBody(req)));
    res.writeHead(200, { 'Content-Type': 'application/json;charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: true, written: DECISIONS, scenes: stage.scenes.length }));
  } catch (e) {
    send(res, e.status || 400, failureText(e, '판정을 저장하지 못했습니다'));
  }
}

// The files the page may serve: the images and videos the input lists as takes and frames, inside
// the project by their paths. Nothing else in the folder (keys in .env files, the review records) is
// reachable; where a requested file's links lead is checked for that file alone (serveListed).
function listedFiles(dir) {
  let input;
  try { input = readInput(dir); } catch { return new Set(); }
  const files = new Set();
  for (const t of input.scenes.flatMap((s) => s.takes)) {
    for (const f of [t.file, t.firstFrame, t.lastFrame]) if (inside(dir, f) && MEDIA.test(f)) files.add(path.normalize(path.join(dir, f)));
  }
  return files;
}

async function page(dir, res) {
  let html;
  try { html = await renderPage(readInput(dir), readDecisions(dir), { dir }); } catch (e) {
    return send(res, 500, failureText(e, `${INPUT} 을 읽지 못했습니다`));
  }
  res.writeHead(200, { 'Content-Type': 'text/html;charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(html);
}

function serveListed(dir, req, res, urlPath) {
  const fp = resolveInside(dir, urlPath);
  if (!fp) return send(res, 403, '403');
  const expect = listedFiles(dir).has(fp) ? servedFile(dir, fp) : null;
  if (!expect) return send(res, 404, '404');
  sendFile(req, res, fp, {}, { expect });
}

function route(dir, req, res, urlPath) {
  if (req.method === 'POST' && urlPath === '/decide') return void decide(dir, req, res);
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, '405');
  if (answersPid(urlPath, res)) return;
  if (urlPath === '/' || urlPath === '/index.html') return void page(dir, res);
  serveListed(dir, req, res, urlPath);
}

function handler(dir, host) {
  return (req, res) => {
    if (!hostAllowed(req.headers.host, [host])) return send(res, 403, 'host not allowed');
    const urlPath = decodePath(req.url);
    if (urlPath === null) return send(res, 400, '400');
    route(dir, req, res, urlPath);
  };
}

function folder(dir) {
  const root = path.resolve(dir);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error(`curate: not a directory: ${root}`);
  return root;
}

/**
 * Serves the review page for `dir` until close(). Resolves to { server, port, host, url, stateFile,
 * close, warmed }; `warmed` resolves to the hash texts of the listed takes by file.
 */
export async function startCurate(dir, { port, host = process.env.PREVIEW_HOST || LOOPBACK } = {}) {
  const root = folder(dir);
  const server = http.createServer(handler(root, host));
  const bound = await listen(server, { host, port });
  const url = urlFor(host, bound);
  const stateFile = path.join(root, STATE);
  writeState(stateFile, { pid: process.pid, port: bound, requestedPort: port || null, host, url, dir: root, startedAt: new Date().toISOString() });
  const warmed = warmHashes(root);
  const close = () => new Promise((resolve) => { forgetSelf(stateFile); server.close(() => resolve()); });
  return { server, port: bound, host, url, stateFile, close, warmed };
}

// Starts hashing the listed takes, so the first view of the page does not wait for a large render.
// An input that cannot be read hashes nothing here; the page reports it.
function warmHashes(dir) {
  try { return takeHashes(readInput(dir), dir, 2 ** 31 - 1).catch(() => new Map()); } catch { return Promise.resolve(new Map()); }
}

// ---- CLI ------------------------------------------------------------------------

const USAGE = `쓰는 법:
  node curate.mjs <프로젝트 폴더> [--port N] [--minutes N] [--foreground]
  node curate.mjs --status | --approve-all | --archive | --stop [<프로젝트 폴더>]
  node curate.mjs --record [<프로젝트 폴더>] --scene <id|번호> --verdict approve|regenerate|reject|pending [--take <번호|파일>] [--note "<메모>"]
  node curate.mjs --record [<프로젝트 폴더>] --stage <단계> --file <파일> --verdict approve|regenerate|reject|pending [--note "<메모>"]
  node curate.mjs --approved [<프로젝트 폴더>] --stage <단계> --file <파일>
  node curate.mjs --help`;
const FLAGS = new Set(['--stop', '--record', '--approved', '--archive', '--status', '--approve-all', '--foreground']);
const VERDICT_OPTIONS = ['scene', 'verdict', 'take', 'note', 'stage', 'file'];
const OPTIONS = new Set(['port', 'minutes', ...VERDICT_OPTIONS].map((name) => `--${name}`));
class UsageError extends Error {}

// A note may be empty (it clears the one before) and may start with a dash; a lone `--word` is the next option.
function valueOf(key, inline, next) {
  const value = inline ?? next;
  if (value === undefined || (value === '' && key !== '--note') || (inline === undefined && /^--[\w-]+(=|$)/.test(value))) throw new UsageError(`${key} 에 값이 없습니다`);
  if (key === '--port' && !(/^\d+$/.test(value) && Number(value) <= 65535)) throw new UsageError(`--port 는 0 에서 65535 사이의 수입니다(받은 값 ${JSON.stringify(value)})`);
  return value;
}

// Nothing given is dropped: `--help` and a mistyped option once started a server nobody had asked for.
function parseArgs(argv) {
  const o = { dir: null, port: null };
  if (argv.some((a) => a === '--help' || a === '-h')) return { ...o, mode: 'help' };
  for (let i = 0; i < argv.length; i++) {
    const [, key, inline] = /^([^=]*)(?:=([\s\S]*))?$/.exec(argv[i]);
    if (!argv[i].startsWith('-')) {
      if (o.dir !== null) throw new UsageError(`프로젝트 폴더는 하나만 줍니다(더 받은 것 ${JSON.stringify(argv[i])}). 빈칸이 든 값은 따옴표로 감쌉니다`);
      o.dir = argv[i];
    } else if (FLAGS.has(argv[i])) o.mode = argv[i].slice(2);
    else if (OPTIONS.has(key)) o[key.slice(2)] = valueOf(key, inline, inline ?? argv[++i]);
    else throw new UsageError(`모르는 옵션입니다: ${JSON.stringify(argv[i])}`);
  }
  return o;
}

function checkStart(o) {
  if (!o.dir) throw new UsageError('프로젝트 폴더를 주지 않았습니다');
  const odd = VERDICT_OPTIONS.filter((name) => o[name] !== undefined).map((name) => `--${name}`);
  if (odd.length) throw new UsageError(`${odd.join(', ')} 는 페이지를 띄울 때 쓰지 않습니다. 판정은 --record 로 남깁니다`);
}

// A review server already running for this folder answers a start with the same host and port;
// other settings exit 1, so a page meant for one address is not reviewed on another.
async function serveMain(dir, o) {
  checkStart(o);
  const recorded = path.join(dir, STATE);
  if (await isRunning(recorded)) {
    const st = readState(recorded);
    if ((st.host || LOOPBACK) === (process.env.PREVIEW_HOST || LOOPBACK) && portMatches(st, Number(o.port))) {
      return console.log(`CURATE ${st.url} (already running, pid ${st.pid})`);
    }
    console.error(`curate: a review server for this folder is running with different settings (host: ${st.host}, port: ${st.port}); `
      + 'stop it with --stop and start again');
    return process.exit(1);
  }
  if (!fs.existsSync(path.join(folder(dir), INPUT))) throw new Error(`curate: ${INPUT} 이 없습니다: ${dir}. 검토할 것을 먼저 적고 띄웁니다`);
  if (o.mode === 'foreground') return serveHere(dir, o);
  const minutes = idleMinutes(o.minutes);
  const st = await launchPage(dir, { port: Number(o.port) || undefined, minutes });
  const warn = hostWarning(st.host);
  if (warn) console.warn(warn);
  console.log(`CURATE ${st.url}`);
  console.log(`reviewing ${dir}  (in: ${INPUT}  out: ${DECISIONS}  state: ${recorded})`);
  console.log(`서버는 따로 돌고, 마지막 요청 뒤 ${minutes}분에 스스로 꺼집니다(--stop 으로 끔). ${NEXT}`);
}

/** What an agent does once the page is up, for the commands that put it up. */
export const NEXT = '이 주소를 사용자에게 알리고 판정을 청한 뒤 턴을 끝내세요. 기다리는 명령은 없습니다. 답을 받은 턴에 --status 로 봅니다.';

async function serveHere(dir, o) {
  const minutes = idleMinutes(o.minutes);
  const s = await startCurate(dir, { port: Number(o.port) || undefined });
  const quit = () => { forgetSelf(s.stateFile); s.server.close(); process.exit(0); };
  endWhenIdle(s.server, minutes, quit);
  process.on('SIGINT', quit);
  process.on('SIGTERM', quit);
  console.log(`CURATE ${s.url}`);
}

/** Starts the page's server as a process of its own and resolves to its state. */
export function launchPage(dir, { port, minutes = IDLE_MINUTES } = {}) {
  const root = folder(dir);
  return launch(SELF, [root, '--minutes', String(minutes), ...(port ? ['--port', String(port)] : [])], path.join(root, STATE));
}

const VERDICT_TEXT = { approve: '승인', regenerate: '재생성 요청', pending: '대기', changed: '승인 뒤 파일이 바뀜, 다시 판정받음' };

async function statusMain(dir) {
  const { stage, scenes } = await statusOf(dir);
  const approved = scenes.filter((s) => s.verdict === 'approve').length;
  const none = scenes.every((s) => s.verdict === 'pending');
  const word = scenes.length && approved === scenes.length ? '모두 승인' : none ? '판정 없음' : '일부';
  console.log(`STATUS ${stage} ${word} (승인 ${approved} / ${scenes.length})`);
  for (const s of scenes) console.log(`- ${s.label}: ${VERDICT_TEXT[s.verdict]}${s.note ? ` - ${s.note.replace(/\s+/g, ' ')}` : ''}`);
}

const MODES = {
  help: () => console.log(USAGE),
  stop: async (dir) => {
    const r = await stopServer(path.join(dir, STATE));
    console.log(`STOP ${r.reason}`);
    process.exit(['stopped', 'not-running', 'no-state'].includes(r.reason) ? 0 : 1);
  },
  record: async (dir, o) => console.log(JSON.stringify(await (o.stage || o.file ? recordFile : recordDecision)(dir, o))),
  approved: async (dir, o) => {
    const e = await approvalOf(dir, o);
    console.log(`APPROVED ${o.stage} ${e.file} (${e.by}, ${e.at})`);
  },
  archive: (dir) => console.log(JSON.stringify(archiveRejected(dir))),
  status: statusMain,
  'approve-all': async (dir, o) => {
    if (o.scene || o.take || o.file) throw new Error('curate: --approve-all 은 모든 장면을 승인으로 적습니다. 장면 하나는 --record 로 남기세요');
    const { stage, scenes } = await approveAll(dir);
    console.log(`승인을 ${DECISIONS} 의 ${stage} 에 적었습니다: ${scenes.map((s) => `${s.label} ${s.file}`).join(', ')}`);
  },
};

async function main() {
  const o = parseArgs(process.argv.slice(2));
  return (MODES[o.mode] ?? serveMain)(path.resolve(o.dir || process.cwd()), o);
}

// Node resolves links for import.meta.url but not for process.argv[1], so both go through realpath:
// compared as given, a run through a linked folder would exit 0 without doing anything.
const invokedDirectly = () => {
  // a path realpath cannot read is compared as given (resolve): answering false made the command exit 0 doing nothing.
  const ranAs = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
  return Boolean(process.argv[1]) && ranAs(process.argv[1]) === ranAs(SELF);
};
if (invokedDirectly()) {
  main().catch((e) => {
    const usage = e instanceof UsageError;
    console.error(usage ? `curate: ${e.message}\n${USAGE}` : String(e?.message || e));
    process.exit(usage ? 2 : 1);
  });
}
