/*
 * 작업 페이지를 띄우고 올린 파일을 받음. 내주는 것은 페이지, 받은 파일, 합친 완성본뿐임.
 */
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { CODE, Stop, inside, real, wrong } from './common.mjs';
import { mergedFile, pageSlots, shownFiles } from './page.mjs';
import { LOOPBACK, answersPid, decodePath, forgetSelf, hostAllowed, hostWarning, isRunning, listen, portMatches, readState, stopServer, thisMachine, urlFor, writeState } from './preview-lib.mjs';
import { FILE_NAME, LIMIT, save, tidy } from './store.mjs';

const TYPES = { html: 'text/html; charset=utf-8', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', mp4: 'video/mp4', mov: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', flac: 'audio/flac' };
const SLOWEST = 30 * 60e3; // 느린 망에서 큰 영상을 올리는 데 걸리는 시간. Node 기본값은 5분
const stateFile = (dir) => path.join(dir, 'out', 'server.json');
const SAFE = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };

const reply = (res, code, data) => res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', ...SAFE }).end(JSON.stringify(data));
const missing = (res) => reply(res, 404, { error: '없는 주소' });

/** 원하는 때로 옮겨 보고 들으려면 파일의 일부만 달라는 요청에 답해야 함. */
function rangeOf(header, size) {
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(header ?? '') ?? [];
  if (!from && !to) return null;
  if (!from) return { start: Math.max(0, size - Number(to)), end: size - 1 };
  return { start: Number(from), end: to ? Math.min(Number(to), size - 1) : size - 1 };
}

/** 링크를 따라간 실제 자리가 영상 폴더 안일 때만 엶. */
function openInside(dir, file) {
  try {
    const at = real(file);
    const seen = fs.lstatSync(at); // 실제 자리를 못 읽은 링크는 파일이 아니므로 열지 않음
    return inside(real(dir), at) && seen.isFile() ? { at, size: seen.size } : null;
  } catch { return null; }
}

function sendFile(req, res, dir, file) {
  const found = openInside(dir, file);
  if (!found) return missing(res);
  const { at, size } = found;
  const cut = rangeOf(req.headers.range, size);
  if (cut && cut.start > cut.end) return res.writeHead(416, { 'content-range': `bytes */${size}` }).end();
  const { start, end } = cut ?? { start: 0, end: size - 1 };
  res.writeHead(cut ? 206 : 200, { ...SAFE, 'content-type': TYPES[path.extname(at).slice(1)], 'content-length': end - start + 1, 'accept-ranges': 'bytes', ...(cut && { 'content-range': `bytes ${start}-${end}/${size}` }) });
  return req.method === 'HEAD' || !size ? res.end() : pipeline(fs.createReadStream(at, { start, end }), res, () => {}); // 받다가 끊겨도 파일을 닫음
}

/** 다른 사이트의 페이지가 사용자의 브라우저로 올리는 것을 막음. */
function sameOrigin(req) {
  try { return new URL(req.headers.origin).host === req.headers.host; } catch { return false; }
}

/** 같은 화면이 같은 칸에 나중에 고른 파일이 있으면 앞의 것을 버림. 다른 화면끼리는 견주지 않음. */
function pickCheck(picks, req, slot) {
  const [, tab, turn] = /^([a-z0-9]{1,20})\.(\d{1,9})$/.exec(req.headers['x-pick'] ?? '') ?? [];
  const key = `${slot} ${tab}`;
  if (tab) picks.set(key, Math.max(picks.get(key) ?? 0, Number(turn)));
  return () => { if (tab && picks.get(key) > Number(turn)) throw new Error('나중에 고른 파일이 있어 저장하지 않음'); };
}

async function receive(req, res, { dir, slots, picks }, id) {
  const slot = slots().find((s) => s.id === id);
  if (!slot) return reply(res, 404, { error: '없는 칸' });
  if (!sameOrigin(req)) return reply(res, 403, { error: '이 페이지에서만 올릴 수 있음' });
  if (Number(req.headers['content-length']) > LIMIT[slot.kind]) return reply(res, 413, { error: `파일이 너무 큼. ${Math.round(LIMIT[slot.kind] / 1e6)}MB 까지 받음` });
  try {
    const got = await save(path.join(dir, 'upload'), id, slot.kind, req, { check: pickCheck(picks, req, id) });
    console.error(`${new Date().toLocaleString('sv')} ${got.url}`); // 표준 출력의 마지막 줄은 늘 JSON 임
    return reply(res, 200, got);
  } catch (e) {
    return reply(res, 400, { error: e.code ? `저장하지 못함(${e.code})` : e.message });
  }
}

/** 칸 목록은 페이지에서 읽음. 페이지를 다시 만들면 다시 읽고, 읽지 못하면 앞의 것을 씀. 한 번도 못 읽었으면 오류. */
function slotReader(page) {
  let [seen, slots] = [null, null];
  return () => {
    try {
      const at = fs.statSync(page).mtimeMs;
      if (at !== seen) [slots, seen] = [pageSlots(fs.readFileSync(page, 'utf8')), at];
    } catch (e) { if (!slots) throw e; }
    return slots;
  };
}

const uploaded = ({ dir, slots }, id, name) => (slots().some((s) => s.id === id) && FILE_NAME.test(name) ? path.join(dir, 'upload', id, name) : null);
/** 읽는 주소가 가리키는 파일. 없으면 null. */
function fileFor(ctx, url) {
  if (url === '/' || url === '/index.html') return ctx.page;
  const [, id, name] = /^\/upload\/([a-z0-9-]+)\/([^/]+)$/.exec(url) ?? [];
  if (id) return uploaded(ctx, id, name);
  const merged = mergedFile(ctx.dir);
  return merged && url === `/out/${merged.name}` ? merged.path : null;
}

function answer(ctx, req, res) {
  if (!hostAllowed(req.headers.host)) return reply(res, 403, { error: '모르는 주소로 온 요청' });
  const url = decodePath(req.url);
  if (url === null) return reply(res, 400, { error: '주소가 깨짐' });
  const id = /^\/api\/upload\/([a-z0-9-]+)$/.exec(url)?.[1];
  if (req.method === 'POST') return id ? receive(req, res, ctx, id) : missing(res);
  if (!['GET', 'HEAD'].includes(req.method)) return reply(res, 405, { error: '받지 않는 요청' });
  if (answersPid(url, res)) return undefined;
  if (url === '/api/state') return reply(res, 200, { built: fs.statSync(ctx.page).mtimeMs, files: shownFiles(ctx.dir, ctx.slots()) });
  const file = fileFor(ctx, url);
  return file ? sendFile(req, res, ctx.dir, file) : missing(res);
}

export function app(dir) {
  const page = path.join(dir, 'index.html');
  const ctx = { dir, page, picks: new Map(), slots: slotReader(page) };
  return http.createServer({ requestTimeout: SLOWEST }, async (req, res) => {
    try { await answer(ctx, req, res); } catch (e) { console.error(e.message); if (!res.headersSent) reply(res, 500, { error: '서버 오류' }); else res.destroy(); }
  });
}

/** 이 PC 에 붙은 주소 하나만 받음. 모든 주소에 여는 0.0.0.0 과 이름은 거절. */
export function hostOf(asked) {
  if (asked === undefined || asked === 'localhost') return LOOPBACK;
  if (['0.0.0.0', '::'].includes(asked) || !net.isIP(asked) || !thisMachine(asked)) throw wrong(`--host 는 이 PC 에 붙은 IP 주소 하나여야 함: ${asked}`, '원격 PC 의 페이지는 --host 없이 띄우고 SSH 포트 포워딩으로 봄');
  return asked;
}

function portOf(asked) {
  const port = asked === undefined ? 0 : Number(asked);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw wrong(`--port 는 0~65535: ${asked}`);
  return port;
}

const STOPPED = { stopped: '서버를 끔', 'no-state': '이 폴더의 서버가 켜져 있지 않음', 'not-running': '이 폴더의 서버가 이미 꺼져 있음' };
async function stop(dir) {
  const got = await stopServer(stateFile(dir));
  if (STOPPED[got.reason]) return { code: CODE.ok, reason: STOPPED[got.reason], next: '' };
  throw wrong(`서버를 끄지 못함(${got.reason})`, `Codex 샌드박스면 승인을 청해 다시 끔. 기록된 PID 와 답하는 PID 가 다르면 건드리지 않음. ${stateFile(dir)} 를 봄`);
}

async function already(dir, host, port) {
  if (!(await isRunning(stateFile(dir)))) return null;
  const st = readState(stateFile(dir));
  if (st.host !== host || !portMatches(st, port)) throw wrong(`이 폴더의 서버가 이미 켜져 있음: ${st.url}`, '--stop 으로 끄고 다시 띄움');
  return { code: CODE.ok, reason: '이미 켜져 있음', next: `사용자에게 주소를 줌: ${st.url}`, url: st.url, port: st.port, pid: st.pid };
}

/** 신호를 받으면 서버를 닫음. 열린 연결까지 닫는 함수를 돌려줌. */
function closeOnSignal(server, dir) {
  const open = new Set(); // closeAllConnections 는 Node 18.2 부터라 열린 연결을 따로 적어 둠
  server.on('connection', (s) => { open.add(s); s.once('close', () => open.delete(s)); });
  const close = () => { server.close(); for (const s of open) s.destroy(); };
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.once(sig, () => { forgetSelf(stateFile(dir)); close(); });
  return close;
}

/** 이 PC 밖에서도 열리는 주소면 경고 글, 아니면 null. */
export function hostNotice(host) {
  const seen = hostWarning(host);
  return seen && `${seen} 이 페이지에 파일을 올릴 수도 있습니다.`;
}

const noServer = (e) => new Stop(CODE.input, `서버를 띄우지 못함: ${e.message}`, ['EPERM', 'EACCES'].includes(e.code) ? 'Codex 샌드박스면 승인을 청해 다시 띄움. 아니면 1024 이상의 --port 를 주거나 뺌' : '다른 --port 를 주거나 빼고 다시 띄움');

export async function runServe(dir, a) {
  if (a.stop) return stop(dir);
  const [host, port] = [hostOf(a.host), portOf(a.port)];
  if (!fs.existsSync(path.join(dir, 'index.html'))) throw wrong('작업 페이지(index.html)가 없음', 'page 를 먼저 돌림');
  const running = await already(dir, host, port);
  if (running) return running;
  await tidy(dir);
  const server = app(dir);
  const close = closeOnSignal(server, dir);
  const got = await listen(server, { host, port }).catch((e) => { throw noServer(e); });
  const url = urlFor(host, got);
  try {
    fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
    writeState(stateFile(dir), { pid: process.pid, port: got, requestedPort: port || got, host, url, dir });
  } catch (e) { close(); throw e; } // 기록이 없으면 --stop 이 찾지 못하는 서버가 남음
  for (const out of [process.stdout, process.stderr]) out.on('error', () => {}); // 읽던 쪽이 닫혀도 서버는 그대로 돎
  const warned = hostNotice(host);
  if (warned) console.error(warned);
  return { code: CODE.ok, reason: port && port !== got ? `${port} 포트는 쓰는 중이라 ${got} 로 띄움` : '작업 페이지를 띄움. 이 명령은 --stop 할 때까지 돎', next: `사용자에게 주소를 줌: ${url}`, url, port: got, pid: process.pid };
}
