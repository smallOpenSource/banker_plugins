#!/usr/bin/env node
/*
 * video-build-guide 의 명령 하나. 사용: node vbg.mjs <명령> --dir <영상 폴더> [...]
 * 바깥 서비스를 부르지 않음. 표준 출력의 마지막 줄은 늘 JSON 하나임.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODE, OLDEST_NODE, Stop, below, fileFault, has, parseArgs, readKit, real, safeKit, slotsOf, videoDir, wrong } from './common.mjs';

const DIR = { dir: 'value' };
// 명령마다 받는 인자와 하는 일. 무거운 모듈은 쓰는 명령만 읽음.
export const COMMANDS = {
  init: { args: { ...DIR, spec: 'value' }, help: '--dir D [--spec 이름[,이름]]   영상 폴더와 틀을 만듦', run: init },
  check: { args: DIR, help: '--dir D   kit.json 이 규격과 규칙에 맞는지 봄', run: check },
  page: { args: { ...DIR, force: 'flag' }, help: '--dir D [--force]   작업 페이지 index.html 을 만듦', run: page },
  serve: { args: { ...DIR, port: 'value', host: 'value', minutes: 'value', foreground: 'flag', stop: 'flag' }, help: '--dir D [--port N] [--host 주소] [--minutes 분] [--foreground] [--stop]   작업 페이지를 따로 띄우고 바로 끝남', run: serve },
  add: { args: { ...DIR, slot: 'value', file: 'value' }, help: '--dir D --slot 칸 --file F   파일을 칸에 넣음', run: add },
  status: { args: DIR, help: '--dir D   무엇이 왔고 다음에 무엇을 할지 봄', run: status },
  inspect: { args: { ...DIR, slot: 'value', use: 'value', file: 'value' }, help: '--dir D [--slot 칸 [--use 판]] 또는 --file F   재고 모음 그림을 만듦', run: inspect },
  edit: { args: { ...DIR, segment: 'value' }, help: '--dir D --segment 구간   edits.json 의 구간 하나를 만듦', run: edit },
  merge: { args: { ...DIR, out: 'value' }, help: '--dir D [--out F]   모든 구간을 잇고 소리를 섞어 완성본을 만듦', run: merge },
};

async function init(a) {
  if (!a.dir) throw wrong('--dir 이 없음', '만들 영상 폴더를 --dir 로 줌');
  return (await import('./init.mjs')).runInit(path.resolve(a.dir), (a.spec ?? 'blank').split(',').map((s) => s.trim()));
}
async function check(a) { const dir = videoDir(a); return (await import('./check.mjs')).runCheck(dir, readKit(dir)); }
async function page(a) { return (await import('./page.mjs')).runPage(videoDir(a), Boolean(a.force)); }
async function serve(a) { return (await import('./serve.mjs')).runServe(videoDir(a), a); }
async function status(a) { return (await import('./status.mjs')).runStatus(videoDir(a)); }
async function inspect(a) { await onDevice(); return (await import('./inspect.mjs')).runInspect(a.dir ? videoDir(a) : null, a); }
async function edit(a) { await onDevice(); return (await import('./edit.mjs')).runEdit(videoDir(a), a.segment); }
/** 지원하는 기기에서만 영상을 다룸. */
async function onDevice() {
  const note = (await import('./ffmpeg.mjs')).checkDevice();
  if (note) console.log(`알림 ${note}`);
}
async function merge(a) { await onDevice(); return (await import('./merge.mjs')).runMerge(videoDir(a), a.out); }

async function add(a) {
  const dir = videoDir(a);
  const slots = slotsOf(safeKit(dir));
  const slot = slots.find((s) => s.id === a.slot);
  if (!slot) throw wrong(`없는 칸: ${a.slot}`, `칸: ${slots.map((s) => s.id).join(', ')}`);
  if (!a.file || !fs.existsSync(a.file) || !fs.statSync(a.file).isFile()) throw wrong(`파일이 없음: ${a.file}`);
  const { save } = await import('./store.mjs');
  const got = await save(path.join(dir, 'upload'), slot.id, slot.kind, fs.createReadStream(a.file))
    .catch((e) => { throw e.syscall && e.syscall !== 'read' && e.path !== a.file ? e : wrong(e.message); }); // 쓰는 쪽의 오류만 넘김
  return { code: CODE.ok, reason: `${slot.id} 칸에 ${got.n}판으로 넣음`, next: 'status 로 다음 할 일을 봄', ...got };
}

const help = () => ['사용: node vbg.mjs <명령> [인자]', ...Object.entries(COMMANDS).map(([k, c]) => `  ${k.padEnd(8)}${c.help}`), '종료 코드: 0 됨, 1 고칠 것, 2 인자나 자료 잘못, 3 ffmpeg 없음이나 지원하지 않는 기기, 4 아직, 5 ffmpeg 실패나 파일을 쓰지 못함'].join('\n');

/** 낮은 Node 에서는 도중에 뜻밖의 오류로 끝나므로 시작할 때 봄. */
function checkNode() {
  const [now, least] = [process.versions.node, OLDEST_NODE[process.platform] ?? OLDEST_NODE.linux];
  if (below(now.split('.').map(Number), least)) throw wrong(`Node ${least.join('.')} 이상이 필요함: 지금 ${now}`, '새 Node 를 설치하고 다시 돌림');
}

async function main(argv) {
  checkNode();
  const [name, ...rest] = argv;
  const command = has(COMMANDS, name ?? '') ? COMMANDS[name] : null;
  if (!command) {
    console.log(help());
    if (name === '--help' || name === 'help') return { code: CODE.ok, reason: '도움말', next: '' };
    throw wrong(name ? `모르는 명령: ${name}` : '명령이 없음', '위 목록에서 고름');
  }
  return command.run(parseArgs(rest, command.args));
}

function failure(e) {
  if (e instanceof Stop) return { code: e.code, reason: e.message, next: e.next, ...e.more };
  const fault = fileFault(e);
  if (fault) return { code: CODE.failed, ...fault };
  console.error(e.stack);
  return { code: CODE.failed, reason: `뜻밖의 오류: ${e.message}`, next: '위 오류를 봄' };
}

if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  const result = await main(process.argv.slice(2)).catch(failure);
  // 보낼 글을 내는 명령이 걸리면 앞에 낸 글을 거둠. 마지막 답을 보는 훅(hooks/reply-check.mjs)이 읽음
  if (result.code && ['page', 'merge'].includes(process.argv[2])) console.log('[보낼 글 없음]');
  if (result.code) console.error(`${result.reason}${result.next ? `\n다음: ${result.next}` : ''}`);
  console.log(JSON.stringify(result));
  process.exitCode = result.code;
}
