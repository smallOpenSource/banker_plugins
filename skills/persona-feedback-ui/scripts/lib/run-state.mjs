// run-state.mjs: the run folder. Hashes, atomic JSON writes, phases with input and output hashes, checkpoint counting,
// elapsed times and observation records.
// Only the main process of a run writes run.json: updates are read, change, replace, without a lock.
//
// Several phases may write the same file (opinions.json, copy.json, previews.json). A finished phase is kept while each
// of its files is as this phase left it, or as a later phase left it. For that a phase has to name
//   - every file it writes in finishPhase, by the same path as the phase before it (a changed folder: the folder);
//   - the files of earlier phases it is going to change in beginPhase `rewrites`, so that an interruption in the
//     middle does not send the run back to those phases. Only nextPhase accepts such a half changed file. canSkip, which
//     a command asks for itself, does not: step 12 captures again when step 13 has changed the improved page.
//     A phase that finishes takes the files it wrote out of the later declarations, because its result is new.
// A phase that is not finished may note a file that is ready already (noteOutput), as the texts agreed in step 11. It
// counts for that content only, and beginPhase forgets it.
import { isUtf8 } from 'node:buffer';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { removeFile } from '../remove-tree.mjs';

/** The program itself, for a command that is to be copied. */
export const PF = join(dirname(dirname(fileURLToPath(import.meta.url))), 'pf.mjs');

/** An error whose message is for the user. pf.mjs ends with its exit code. */
export class PfError extends Error {
  constructor(message, exitCode = 1) { super(message); this.exitCode = exitCode; }
}

// Phases of a run in order. The two checkpoints sit between them (after candidates and after proposal) and are kept
// in run.json `checkpoints`, not here.
export const PHASES = ['prepare', 'scout', 'current', 'candidates', 'panel', 'opinions', 'verdicts', 'items', 'wording',
  'previews', 'proposal', 'modify', 'after', 'compare', 'after-wording', 'reports', 'mirror', 'briefing', 'reviews', 'finish'];

// Limits of plan 6.5 (6). singleProbes caps the probes replayed alone in `previews`; finalMinutes covers modify to compare.
export const PREVIEW_LIMITS = { single: 48, combined: 32, alternative: 6, total: 86, comboStates: 64, comboProbes: 48,
  singleProbes: 48, probesPerItem: 3, rewrite: 1, minutes: 30, comboMinutes: 20, finalMinutes: 60, missingShare: 0.30, missingMin: 3 };

// ---------- hashes and files ----------

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/** JSON text with sorted keys and LF line ends inside strings, so equal content gives equal text. */
export function canonicalJson(value) {
  const sort = (v) => {
    if (typeof v === 'string') return v.replace(/\r\n?/g, '\n');
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])]));
    return v;
  };
  return JSON.stringify(sort(value));
}
export const hashJson = (value) => sha256(canonicalJson(value));

/** sha256 of a file's bytes, or of a folder's file names and contents. null when it does not exist. */
export function hashPath(path) {
  const st = statSync(path, { throwIfNoEntry: false });
  if (!st) return null;
  if (!st.isDirectory()) return sha256(readFileSync(path));
  return sha256(readdirSync(path).sort().map((n) => `${n}\0${hashPath(join(path, n))}\n`).join(''));
}

/** JSON.parse of a file's text, without the BOM that PowerShell puts in front. */
// The same words as in commands/front-qa/front-qa-report.mjs.
const NOTHING = /^(?:(?:(?:해당|(?:사용자의? ?)?답)[이은]? ?)?없(?:음|었음|습니다|다)|none|no|n\/?a|not applicable|null|nothing|false|[-–—]*)$/i;
/** A reason that somebody wrote, or '' when it only says that there is none. */
export const NO_REASON = "'없음' 은 까닭이 아님";
export const filledIn = (v) => { const s = (v ?? '').trim(); return NOTHING.test(s.replace(/[\s.!]+$/, '')) ? '' : s; };
export const parseJson = (text) => JSON.parse(text.replace(/^\uFEFF/, ''));

export function readJson(file) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (e) { throw new PfError(`${file} 을 읽지 못함(${e.code})`, 2); }
  try { return parseJson(text); } catch (e) { throw new PfError(`${file} 이 올바른 JSON 이 아님(${e.message})`, 2); }
}

/** Replaces a file in one step: a fresh random name opened with wx, then a rename. A failure leaves no temp file. */
export function writeFileAtomic(file, data) {
  const tmp = `${file}.${randomBytes(8).toString('hex')}.tmp`;
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(tmp, data, { flag: 'wx' });
    for (let left = 5; ; left--) {
      // Windows refuses the rename for a moment while another process reads the old file.
      try { renameSync(tmp, file); return; } catch (e) {
        if (!left || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40);
      }
    }
  } catch (e) {
    try { removeFile(tmp); } catch { /* the first error is the one to tell */ }
    throw new PfError(`${file} 을 쓰지 못함(${e.code ?? e.message})`, 2);
  }
}
export const writeJson = (file, value) => writeFileAtomic(file, `${JSON.stringify(value, null, 2)}\n`);

// ---------- run folder ----------

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** The document title of a page with its character references read, or ''. A name that is not listed stays as written. */
export const titleOf = (html) => (/<title[^>]*>([^<]*)/i.exec(html)?.[1] ?? '').replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos|nbsp));/gi, (all, hex, dec, name) => {
  if (name) return ENTITIES[name] ?? all;
  const code = hex ? parseInt(hex, 16) : Number(dec);
  return code && code <= 0x10ffff ? String.fromCodePoint(code) : all;
}).trim();

/** run.json of a run. One that an earlier version made lacks a phase of now, and cannot go on. */
export function readRun(runDir) {
  const run = readJson(join(runDir, 'run.json')), lacks = run.phases ? PHASES.filter((name) => !run.phases[name]) : [];
  if (lacks.length) throw new PfError(`앞선 판으로 만든 실행 폴더라 이어 갈 수 없음. 그때 없던 단계: ${lacks.join(', ')}. 이 폴더는 그대로 두고 start <목업.html> 로 새로 시작`, 2);
  return run;
}

/** The run folder of a command: --run <dir>, or cwd when it holds run.json. */
export function resolveRun({ options = {}, cwd }) {
  const dir = options.run ? resolve(cwd, options.run) : cwd;
  if (!existsSync(join(dir, 'run.json'))) throw new PfError(`실행 폴더가 아님: ${dir}. --run <실행 폴더> 를 지정`, 2);
  return dir;
}

export function updateRun(runDir, change) {
  const run = readRun(runDir);
  const result = change(run);
  writeJson(join(runDir, 'run.json'), run);
  return result;
}

/** Throws when the input file is gone or is not the file the run started with. */
export function assertInputUnchanged(run) {
  const now = hashPath(run.input.path);
  if (now === null) throw new PfError(`입력 파일이 없음: ${run.input.path}`, 2);
  if (now !== run.input.sha256) throw new PfError(`입력 파일이 실행을 시작한 뒤 바뀜: ${run.input.path}`);
}

const pad = (n) => String(n).padStart(2, '0');
function newRunId(d) {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${randomBytes(3).toString('hex')}`;
}

/** The bytes of the page to review. Another encoding is refused here, before a run folder exists. */
function readMock(path) {
  let bytes;
  try { bytes = readFileSync(path); } catch (e) { throw new PfError(`입력 파일을 읽지 못함: ${path}(${e.code})`, 2); }
  if (!isUtf8(bytes)) throw new PfError(`UTF-8 이 아닌 HTML: ${path}. 편집기에서 인코딩을 UTF-8 로 다시 저장하고, meta 의 charset 도 utf-8 로 고친 파일이 필요함`);
  return bytes;
}

/** Makes the folder of a run, which git leaves out: private/ will hold rows of the dataset. */
function makeRunDir(runDir) {
  try {
    mkdirSync(dirname(runDir), { recursive: true });
    mkdirSync(runDir); // fails when the folder exists, so two runs never share one
  } catch (e) { throw new PfError(`실행 폴더를 만들지 못함: ${runDir}(${e.code})`, 2); }
  writeFileAtomic(join(runDir, '.gitignore'), '*\n');
}

/** Creates <cwd>/persona-feedback/<mock name>-<run id>/ with .gitignore, run.json and status.json. Returns the folder. */
export function createRun({ mock, cwd, viewport = { w: 1440, h: 900 }, country = null, audience = null, panel = null, observations = [] }) {
  const path = resolve(cwd, mock), bytes = readMock(path), html = bytes.toString('utf8');
  const name = basename(path, extname(path));
  const now = new Date(), runId = newRunId(now);
  const runDir = join(cwd, 'persona-feedback', `${name.replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 40)}-${runId}`);
  const lang = /<html[^>]*\blang\s*=\s*["']?([a-z]{2,3})/i.exec(html)?.[1].toLowerCase();
  const narrow = viewport.w < 768;
  const run = {
    schemaVersion: 1, runId, title: titleOf(html) || name, kind: 'ui',
    input: { path, sha256: sha256(bytes), bytes: bytes.length },
    base: null, // preflight fills it when it writes base.html
    locale: { mock: lang ?? (/[가-힣]/.test(html) ? 'ko' : 'en'), report: 'ko' },
    viewports: [{ id: narrow ? 'mobile' : 'desktop', ...viewport, dpr: 2, mobile: narrow, touch: narrow }],
    clock: { startAt: now.toISOString(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    randomSeed: randomBytes(8).toString('hex'),
    request: { country, audience, panel, observations },
    previewLimits: { ...PREVIEW_LIMITS },
    checkpoints: [],
    phases: Object.fromEntries(PHASES.map((p) => [p, { status: 'pending', inputs: {}, outputs: {}, startedAt: '', elapsedMs: 0, totalElapsedMs: 0, note: '' }])),
  };
  makeRunDir(runDir);
  writeJson(join(runDir, 'run.json'), run);
  writeJson(join(runDir, 'status.json'), { schemaVersion: 1, items: {} });
  return runDir;
}

// ---------- phases ----------

function phaseOf(run, name) {
  if (!Object.hasOwn(run.phases, name)) throw new PfError(`모르는 단계: ${name}`, 2);
  return run.phases[name];
}

/** Hashes of what a phase reads: files or folders relative to the run folder, and values such as settings. */
export function hashInputs(runDir, files, values = {}) {
  const map = {};
  for (const f of files) {
    if (f === 'run.json') throw new PfError('run.json 은 단계마다 바뀌므로 단계의 입력이나 출력이 될 수 없음. 필요한 값만 넘김');
    map[f] = hashPath(join(runDir, f));
    if (map[f] === null) throw new PfError(`단계에 필요한 파일이 없음: ${f}`, 2);
  }
  for (const [k, v] of Object.entries(values)) map[`value:${k}`] = hashJson(v);
  return map;
}

/** Whether a finished phase can be kept. `inputs` comes from hashInputs. Returns { skip, reason }. */
export const canSkip = (runDir, name, inputs) => keepable(runDir, name, inputs, false);

/** `halfChanged` also accepts the files that a later phase, not finished, declared in `rewrites`. */
function keepable(runDir, name, inputs, halfChanged) {
  const run = readRun(runDir), p = phaseOf(run, name);
  const no = (reason) => ({ skip: false, reason });
  if (p.status !== 'done') return no('끝나지 않은 단계');
  const since = PHASES.slice(PHASES.indexOf(name)).map((n) => run.phases[n]).filter(Boolean);
  const byPhase = (f, now) => now !== null && since.some((x) => (x.status === 'done' ? x.outputs[f] === now : halfChanged && (x.outputs[f] === now || x.rewrites?.includes(f))));
  const keys = [...new Set([...Object.keys(p.inputs), ...Object.keys(inputs)])];
  const input = keys.find((k) => !(k in p.inputs && k in inputs) || (inputs[k] !== p.inputs[k] && !byPhase(k, inputs[k])));
  if (input) return no(`입력이 바뀜: ${input}`);
  const output = Object.keys(p.outputs).find((f) => !byPhase(f, hashPath(join(runDir, f))));
  if (output) return no(`출력이 없거나 바뀜: ${output}`);
  return { skip: true, reason: '' };
}

/**
 * The first phase that has to run and why, or null when every phase can be kept. Input files are hashed again. An input
 * value such as a setting is known to its phase only, which passes it to canSkip.
 */
export function nextPhase(runDir) {
  const { phases } = readRun(runDir);
  for (const name of PHASES) {
    const p = phases[name];
    if (p?.status === 'skipped') continue;
    if (p?.status !== 'done') return { name, reason: STATUS_TEXT[p?.status ?? 'pending'] };
    const now = Object.fromEntries(Object.entries(p.inputs).map(([k, was]) => [k, k.startsWith('value:') ? was : hashPath(join(runDir, k))]));
    const { skip, reason } = keepable(runDir, name, now, true);
    if (!skip) return { name, reason: `다시 실행. ${reason}` };
  }
  return null;
}

// Agents do the work of these phases before any command runs, and the check that accepts it begins and ends the phase at
// once. Their time therefore begins where the phase before them ends; endPhase notes it while they still wait.
const BY_AGENTS = ['opinions', 'verdicts', 'items'];

/**
 * Starts or restarts a phase. The time of this execution starts at 0; the total of earlier ones stays. When a phase of
 * BY_AGENTS was done and only its files are recorded again, it keeps the time it had.
 */
export function beginPhase(runDir, name, inputs, { rewrites = [] } = {}) {
  updateRun(runDir, (run) => {
    const p = phaseOf(run, name), again = BY_AGENTS.includes(name) && p.status === 'done' ? p.elapsedMs : 0;
    const startedAt = BY_AGENTS.includes(name) && p.status === 'pending' && p.startedAt ? p.startedAt : new Date(Date.now() - again).toISOString();
    Object.assign(p, { status: 'running', inputs, outputs: {}, rewrites, startedAt, elapsedMs: 0, totalElapsedMs: p.totalElapsedMs - again, note: '' });
  });
}

/** Notes a file as it is now for a phase that is not finished. A phase that is done keeps its outputs. */
export function noteOutput(runDir, name, file) {
  updateRun(runDir, (run) => { const p = phaseOf(run, name); if (p.status !== 'done') p.outputs[file] = hashPath(join(runDir, file)); });
}

function endPhase(runDir, name, change) {
  updateRun(runDir, (run) => {
    const p = phaseOf(run, name);
    if (p.status !== 'running') throw new PfError(`시작하지 않은 단계는 끝낼 수 없음: ${name}`);
    p.elapsedMs = Math.max(0, Date.now() - Date.parse(p.startedAt));
    p.totalElapsedMs += p.elapsedMs;
    Object.assign(p, change);
    const next = PHASES[PHASES.indexOf(name) + 1];
    if (p.status === 'done' && BY_AGENTS.includes(next) && run.phases[next].status === 'pending') run.phases[next].startedAt ||= new Date().toISOString();
    for (const later of PHASES.slice(PHASES.indexOf(name) + 1).map((n) => run.phases[n])) {
      if (later?.rewrites) later.rewrites = later.rewrites.filter((f) => !Object.hasOwn(p.outputs, f));
    }
  });
}

/** Ends a phase with the files or folders it wrote, relative to the run folder. At least one is required. */
export function finishPhase(runDir, name, outputs) {
  if (!outputs.length) throw new PfError(`출력이 없는 단계는 완료로 적을 수 없음: ${name}`);
  endPhase(runDir, name, { status: 'done', outputs: hashInputs(runDir, outputs) });
}

/** Ends a phase without a result. The note says why and is kept for the report. */
export function failPhase(runDir, name, note) {
  endPhase(runDir, name, { status: 'failed', note });
}

/** Milliseconds since this execution of a running phase began. For the time limits. */
export function phaseElapsed(runDir, name) {
  const p = phaseOf(readRun(runDir), name);
  return p.status === 'running' ? Math.max(0, Date.now() - Date.parse(p.startedAt)) : p.elapsedMs;
}

/**
 * Adds observations to a phase, for example { captured: 12, retries: 1 }. Only counts, durations, flags and sha256
 * values are taken, so no persona text, name or screen text can enter the record.
 */
export function recordMetrics(runDir, name, values) {
  for (const [k, v] of Object.entries(values)) {
    if (!/^[a-z][A-Za-z0-9]*$/.test(k) || !(Number.isFinite(v) || typeof v === 'boolean' || /^[0-9a-f]{64}$/.test(v))) {
      throw new PfError(`관측 기록에는 숫자, 참거짓, 해시만 넣을 수 있음: ${k}`);
    }
  }
  updateRun(runDir, (run) => { const p = phaseOf(run, name); p.metrics = { ...p.metrics, ...values }; });
}

// ---------- checkpoints ----------

const checkpointOf = (run, n) => run.checkpoints.find((c) => c.n === n);
function openEntry(run, n) {
  const c = checkpointOf(run, n);
  if (!c) throw new PfError(`열지 않은 확인: ${n}`);
  if (c.closedAt) throw new PfError(`이미 답을 받은 확인: ${n}`);
  return c;
}

/** Opens checkpoint 1 or 2. One that waits for its answer is continued and not counted again. Returns { resumed }. */
export function openCheckpoint(runDir, n) {
  if (n !== 1 && n !== 2) throw new PfError(`확인은 1과 2뿐임. ${n}번 확인은 열 수 없음`);
  const run = readRun(runDir), existing = checkpointOf(run, n);
  if (existing?.closedAt) throw new PfError(`확인 ${n} 은 이미 답을 받아 다시 열 수 없음`);
  if (existing) return { resumed: true };
  if (n === 2 && !checkpointOf(run, 1)?.closedAt) throw new PfError('확인 1의 답을 받기 전에는 확인 2를 열 수 없음');
  updateRun(runDir, (r) => { r.checkpoints.push({ n, openedAt: new Date().toISOString(), closedAt: '', inputFollowUps: 0 }); });
  return { resumed: false };
}

/** Counts the one follow-up that asks for item numbers after an empty partial change. A second one is refused. */
export function countFollowUp(runDir, n) {
  updateRun(runDir, (run) => {
    const c = openEntry(run, n);
    if (c.inputFollowUps >= 1) throw new PfError(`확인 ${n} 의 추가 입력은 한 번만 받을 수 있음`);
    c.inputFollowUps += 1;
  });
}

export function closeCheckpoint(runDir, n) {
  updateRun(runDir, (run) => { openEntry(run, n).closedAt = new Date().toISOString(); });
}

// ---------- pf.mjs start ----------

// The phase that needs the answer of a checkpoint.
const NEEDS_ANSWER = { panel: 1, modify: 2 };
const STATUS_TEXT = { pending: '대기', running: '중단됨', failed: '실패' };
// The command that goes on with a phase.
const COMMAND = { prepare: 'preflight', scout: 'explore open', current: 'shoot cur', candidates: 'panel candidates', panel: 'panel fetch', opinions: 'opinions assign 을 아직 하지 않았으면 먼저 하고, 의견을 모은 뒤 opinions check', verdicts: 'opinions check --freeze', items: 'items check', wording: 'wording extract',
  previews: 'preview build', proposal: 'preview candidates', modify: 'modify compose', after: 'compare', compare: 'compare', 'after-wording': 'briefing shoot 와 장의 검토를 아직 하지 않았으면 references/briefing.md 대로 화면마다 장을 쓰는 것부터 하고, 그 뒤 wording extract', reports: 'report', mirror: 'mirror', briefing: 'briefing build', reviews: 'reviews', finish: 'finish' };
// What a finished phase made, in a few words for a session that did not see it.
const MADE = {
  scout: ['screen-plan.json', (d) => `화면 ${d.screens.length}개, 상태 ${d.screens.flatMap((s) => s.states).length}개`], panel: ['panel.json', (d) => `${d.personas.length}명`],
  opinions: ['opinions.json', (d) => `의견 ${d.opinions.length}건`], verdicts: ['opinions.json', (d) => (d.frozenSha256 ? '동결함' : '동결하지 않음')], items: ['items.json', (d) => `항목 ${d.items.length}건`],
  previews: ['previews.json', (d) => `시안 ${d.counts.ready}장, 시안 없음 ${d.counts.missing}건`], modify: ['approval-2.json', (d) => `승인 항목 ${d.approvedItems.length}건`],
};
function madeBy(runDir, name) {
  try { const [file, say] = MADE[name]; return `(${say(readJson(join(runDir, file)))})`; } catch { return ''; } // no summary is no reason to stop
}

// A session set a wakeup of 20 minutes while the name and summary agents worked. It rang right after the question of
// checkpoint 2, and the short answer to it covered the question.
const NO_TIMER = '기다릴 때: 하위 에이전트가 끝나면 알림이 옴(Codex 는 wait_agent). 깨우기(ScheduleWakeup)나 되풀이 예약(CronCreate)을 걸지 않음. 물음이나 보고 뒤에 울려 그 답이 덮음';

/** The one thing to do after `draft open`, to be copied. */
export const toCheckpointTwo = (runDir) => `node "${PF}" checkpoint open 2 --run "${runDir}"`;
/** Whether `draft open` ran for the proposal that is there now. A new draft begins as not tried. */
function draftOpened(runDir) {
  const file = join(runDir, 'checkpoint-2', 'manifest.json');
  return existsSync(file) && ['browser', 'path-only'].includes(readJson(file).opened?.method);
}

/**
 * The last lines of a command after checkpoint 1: the next phase and that nobody is asked before it. Runs ended their
 * turn there with a summary, or to ask whether the cost is all right. '' where the session has to stop or wait: before
 * the answer of checkpoint 1, while checkpoint 2 waits, after a stop or a failure, and when every phase is done.
 */
export function goOn(runDir) {
  const run = readRun(runDir), asked = checkpointOf(run, 2), next = nextPhase(runDir);
  const stopped = [1, 2].some((n) => existsSync(join(runDir, `approval-${n}.json`)) && readJson(join(runDir, `approval-${n}.json`)).answer === 'stopped');
  if (!checkpointOf(run, 1)?.closedAt || (asked && !asked.closedAt) || stopped || !next || run.phases[next.name].status === 'failed') return '';
  const at = PHASES.indexOf(next.name), show = !asked && at >= PHASES.indexOf('modify');
  const where = show ? `다음 단계: 확인 2. 그 단계의 명령: ${draftOpened(runDir) ? toCheckpointTwo(runDir) : 'draft open 을 먼저 하고, checkpoint open 2'}`
    : run.phases[next.name].status === 'running' ? `하던 단계: ${at} ${next.name}` : `다음 단계: ${at} ${next.name}. 그 단계의 명령: ${COMMAND[next.name]}`;
  const until = asked ? '더 묻는 자리는 없음. finish 를 마치고 결과 보고를 보낼 때까지' : '다음에 묻는 자리는 확인 2. 그 전에는';
  return `${where}\n${NO_TIMER}\n묻지 않고 같은 턴에서 이어 감. ${until} 비용, 시간, 범위, 진행 여부를 묻거나 진행 정리만 보내고 턴을 끝내지 않음\n`;
}

function resumeRun(runDir, mock, stdout) {
  const run = readRun(runDir);
  assertInputUnchanged(run);
  if (mock && hashPath(mock) !== run.input.sha256) throw new PfError(`이 실행 폴더의 입력과 다른 파일: ${mock}`);
  const next = nextPhase(runDir), finished = PHASES.slice(0, next ? PHASES.indexOf(next.name) : undefined).filter((p) => run.phases[p]?.status === 'done');
  const lines = [`실행 폴더: ${runDir}`, '재개: 입력 해시 일치', `끝난 단계: ${finished.map((p) => `${p}${madeBy(runDir, p)}`).join(', ') || '없음'}`];
  const answered = (c) => { const file = join(runDir, `approval-${c.n}.json`); return existsSync(file) && readJson(file).answer; };
  for (const c of run.checkpoints) lines.push(`확인 ${c.n}: ${c.closedAt ? '답을 받음' : '아직 답을 받지 않음'}`);
  const n = NEEDS_ANSWER[next?.name], waiting = checkpointOf(run, n), stopped = run.checkpoints.find((c) => c.closedAt && answered(c) === 'stopped');
  if (stopped) lines.push(`멈춘 까닭: 확인 ${stopped.n} 에서 사용자가 중단함. 이 실행은 더 진행하지 않음`);
  else if (n && !waiting?.closedAt) lines.push(`다음 단계: 확인 ${n}(${waiting ? '아직 답을 받지 않음' : '열지 않음'})`, `다음 명령: ${n === 2 && !waiting ? 'draft open, ' : ''}checkpoint open ${n}`);
  else if (next) {
    const p = run.phases[next.name];
    lines.push(`다음 단계: ${next.name}(${next.reason})`);
    if (p.status === 'failed') lines.push(`멈춘 까닭: ${p.note}`);
    if (p.status === 'running') lines.push(`멈춘 까닭: ${p.startedAt} 에 시작한 뒤 끝나지 않음. 명령이 도중에 멈췄거나 할 일이 남음`);
    lines.push(`다음 명령: ${COMMAND[next.name]}`);
  } else lines.push('모든 단계 완료');
  stdout.write(`${lines.join('\n')}\n`);
}

/** One observation per line that is not empty. List marks at the start are dropped. */
function readObservations(file) {
  let bytes;
  try { bytes = readFileSync(file); } catch (e) { throw new PfError(`관찰 파일을 읽지 못함: ${file}(${e.code})`, 2); }
  // English letters in UTF-16 are valid UTF-8 with a zero byte behind each
  if (!isUtf8(bytes) || bytes.includes(0)) throw new PfError(`UTF-8 이 아닌 관찰 파일: ${file}. 편집기에서 인코딩을 UTF-8 로 다시 저장한 뒤 다시 실행`, 2);
  const lines = bytes.toString('utf8').replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.replace(/^\s*[-*]\s+/, '').trim()).filter(Boolean);
  return lines.map((line, i) => ({ id: `U${pad(i + 1)}`, text: line, source: basename(file) }));
}

const START_OPTIONS = ['country', 'audience', 'panel', 'viewport', 'observations', 'resume'];

export const commands = {
  start: {
    usage: '<mock.html> [--country <국가판>] [--audience <대상>] [--panel <25~50>] [--viewport <가로x세로>] [--observations <파일>] [--resume <실행 폴더>]',
    options: Object.fromEntries(START_OPTIONS.map((o) => [o, { type: 'string' }])),
    async run({ positionals, options, cwd, stdout }) {
      if (positionals.length > 1) throw new PfError(`입력 파일은 하나만 받음. 남는 인자: ${positionals.slice(1).join(' ')}`, 2);
      const mock = positionals[0] && resolve(cwd, positionals[0]);
      if (options.resume !== undefined) {
        const extra = Object.keys(options).filter((o) => o !== 'resume');
        if (extra.length) throw new PfError(`--resume 과 함께 쓸 수 없는 인자: --${extra.join(', --')}`, 2);
        resumeRun(resolveRun({ options: { run: options.resume }, cwd }), mock, stdout);
        return 0;
      }
      if (!mock) throw new PfError('입력 mock HTML 파일을 지정', 2);
      if (!/\.html?$/i.test(mock)) throw new PfError(`HTML 파일이 아님: ${mock}`, 2);
      for (const o of ['country', 'audience']) if (options[o]?.trim() === '') throw new PfError(`--${o} 의 값이 비어 있음`, 2);
      const panel = options.panel === undefined ? null : /^\d+$/.test(options.panel) ? Number(options.panel) : NaN;
      if (panel !== null && !(panel >= 25 && panel <= 50)) throw new PfError(`--panel 은 25~50 사이의 정수: ${options.panel}`, 2);
      const size = /^([1-9]\d{1,4})x([1-9]\d{1,4})$/i.exec(options.viewport ?? '1440x900');
      if (!size) throw new PfError(`--viewport 는 가로x세로 형식: ${options.viewport}`, 2);
      const runDir = createRun({
        mock, cwd, panel, viewport: { w: Number(size[1]), h: Number(size[2]) },
        country: options.country ?? null, audience: options.audience ?? null,
        observations: options.observations === undefined ? [] : readObservations(resolve(cwd, options.observations)),
      });
      stdout.write(`실행 폴더: ${runDir}\n다음 단계: ${PHASES[0]}\n`);
      return 0;
    },
  },
};
