// 시험용 가짜 서버: 데이터셋의 파일 목록, 범위 요청, 행 조회와 프록시. 127.0.0.1 에서만 듣는다.
// 인물은 번호로 만든 시험용이고 실제 데이터셋에서 가져온 것이 아니다. 열 이름, 분할, 성별 값, 압축 방식은 등록표(registry.json)를 따른다.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { getEdition, loadRegistry, withSplit } from '../../skills/setup-persona-feedback/scripts/lib/registry.mjs';
import { ENTRY_ENV } from './node-version.mjs';
import { parquet } from './persona-parquet.mjs';

const CLI = fileURLToPath(new URL('../../skills/setup-persona-feedback/scripts/persona-source.mjs', import.meta.url));
const REGISTRY = loadRegistry();
const [FILES, GROUPS, PER_GROUP] = [2, 2, 240];
const JOBS = { // 나머지 국가판은 '시험용 직업 <번호>'
  Korea: ['무직', '경리 사무원', '상점 판매원', '건물 청소원', '간호사', '일반 비서', '전직 경리 사무원, 현재 구직중'],
  Germany: ['Nicht zutreffend', ...Array.from({ length: 8 }, (_, i) => `Testberuf ${i}`)],
};
const RARE = { Korea: { 3: '약사', 5: '웹 프로그래머' } }; // 11명마다 한 명
const FROM_ZERO = ['USA', 'Mexico']; // 실제 데이터에 0세부터 있는 국가판. 12명마다 한 명이 1세에서 12세
const ageOf = (country, i) => (FROM_ZERO.includes(country) && i % 12 === 5 ? 1 + ((i * 5) % 17) : 19 + ((i * 7) % 60));
const memo = new Map();
const once = (key, make) => {
  if (!memo.has(key)) memo.set(key, make());
  return memo.get(key);
};

/** 한 분할의 시험용 인물. 열 이름은 그 국가판의 것. */
export const peopleOf = (country, split) => once(`${country} ${split}`, () => {
  const { columns, text, sexes } = withSplit(getEdition(REGISTRY, country), split);
  const jobs = JOBS[country] ?? Array.from({ length: 9 }, (_, i) => `시험용 직업 ${i}`);
  return Array.from({ length: FILES * GROUPS * PER_GROUP }, (_, i) => ({
    [columns.uuid]: createHash('sha256').update(`${country} ${split} ${i}`).digest('hex').slice(0, 32),
    ...Object.fromEntries(text.map((c) => [c, `시험용 인물 ${country} ${split} ${i} ${c}`])),
    [columns.sex]: country === 'Spain' && i % 50 === 7 ? 'Other' : sexes[i % 2],
    [columns.age]: ageOf(country, i),
    [columns.occupation]: RARE[country]?.[i % 11] ?? jobs[(i * 3 + Math.floor(i / 7)) % jobs.length],
    [columns.education]: '시험용 학력', [columns.region]: `시험용 지역 ${i % 3}`,
  }));
});

function pathsOf(country, split) {
  if (country === 'Spain') return ['persona_core.parquet'];
  if (country === 'Mexico') return ['data/cve_ent=01/personas_0.parquet', 'data/cve_ent=02/personas_0.parquet'];
  return [0, 1].map((n) => `data/${split}-0000${n}-of-00009.parquet`); // doctor 가 묻는 파일 이름과 맞춤
}

function fileOf(country, path) {
  const { splits, codec } = getEdition(REGISTRY, country);
  const split = splits.find((s) => pathsOf(country, s).includes(path));
  if (!split) return null;
  return once(`${country} ${path}`, () => {
    const paths = pathsOf(country, split);
    const people = peopleOf(country, split);
    const size = people.length / paths.length;
    const mine = people.slice(paths.indexOf(path) * size, (paths.indexOf(path) + 1) * size);
    return parquet(Array.from({ length: size / PER_GROUP }, (_, g) => mine.slice(g * PER_GROUP, (g + 1) * PER_GROUP)), { codec });
  });
}

const countryOf = (dataset) => Object.keys(REGISTRY.editions).find((k) => REGISTRY.editions[k].dataset === dataset);

// 요청 하나가 무엇인지: { kind: 'info' | 'tree' | 'resolve' | 'file' | 'rows', country, sha, path }
function kindOf({ pathname, searchParams }) {
  if (pathname === '/rows') return { kind: 'rows', country: countryOf(searchParams.get('dataset')), split: searchParams.get('split'), offset: Number(searchParams.get('offset')) };
  const [, api, a, b, what, sha, rest] = /^\/(api\/datasets|datasets|files)\/([^/]+)\/([^/]+)(?:\/(revision|tree|resolve)\/([^/]+)(?:\/(.+))?)?$/.exec(pathname) ?? [];
  const kind = api === 'files' ? 'file' : { revision: 'info', tree: 'tree', resolve: 'resolve' }[what] ?? 'info';
  return api ? { kind, country: countryOf(`${a}/${b}`), sha, path: rest && decodeURI(rest) } : { kind: 'none' };
}

const json = (body, headers = {}) => ({ status: 200, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

function ranged(bytes, range) {
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(range ?? '') ?? [];
  if (from === undefined) return { status: 200, headers: {}, body: bytes };
  const start = from === '' ? Math.max(0, bytes.length - Number(to)) : Number(from);
  const end = from === '' || to === '' ? bytes.length : Math.min(bytes.length, Number(to) + 1);
  return { status: 206, headers: { 'content-range': `bytes ${start}-${end - 1}/${bytes.length}` }, body: bytes.subarray(start, end) };
}

const ANSWERS = {
  info: ({ country, sha }, { newest }) => json({ sha: sha ?? newest(country), gated: false, disabled: false, cardData: { license: REGISTRY.editions[country].license } }),
  tree: ({ country }) => json([{ type: 'file', path: 'README.md' }, ...REGISTRY.editions[country].splits.flatMap((s) => pathsOf(country, s)).filter((p, i, all) => all.indexOf(p) === i).map((path) => ({ type: 'file', path }))]),
  resolve: (q, { url }) => ({ status: 302, headers: { location: url.pathname.replace(/^\/datasets\//, '/files/') + '?signature=test' }, body: '' }),
  file: ({ country, path }, { range }) => {
    const bytes = fileOf(country, path);
    return bytes && ranged(bytes, range);
  },
  rows: ({ country, split, offset }, { newest }) => json({ rows: [{ row_idx: offset, row: peopleOf(country, split)[offset], truncated_cells: [] }] }, { 'x-revision': newest(country) }),
};

function send(res, answer) {
  if (answer === 'hang') return;
  if (answer === 'cut') { // 절반쯤 보내다 끊음
    res.writeHead(206, { 'content-length': 1000, 'content-range': 'bytes 0-999/1000' });
    res.write('x'.repeat(100), () => res.destroy());
    return;
  }
  const { status, headers = {}, body = '' } = answer ?? { status: 404, body: 'not here' };
  res.writeHead(status, headers).end(body);
}

const listen = (server) => new Promise((done) => { server.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${server.address().port}`)); });
const shut = (server) => new Promise((done) => {
  server.close(done);
  server.closeAllConnections();
});

/**
 * 가짜 데이터셋 서버. seen 에 요청이 { kind, country, path, n, ... } 로 쌓인다. n 은 같은 종류의 몇 번째 요청인지.
 * answer(요청) 는 { status, headers, body }, 'hang'(답하지 않음), 'cut'(보내다 끊음)이나 undefined(정상 답)를 돌려준다.
 * newest(국가) 는 데이터셋의 가장 새 커밋. 행 조회는 늘 이 커밋으로 답한다.
 */
export async function startHub({ answer = () => undefined, newest = (country) => REGISTRY.editions[country].sha } = {}) {
  const seen = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://hub');
    const asked = kindOf(url);
    asked.n = seen.filter((s) => s.kind === asked.kind).length + 1;
    asked.range = req.headers.range;
    asked.headers = req.headers;
    seen.push(asked);
    const own = answer(asked);
    send(res, own ?? (asked.country ? ANSWERS[asked.kind](asked, { newest, url, range: req.headers.range }) : null));
  });
  const url = await listen(server);
  return { url, seen, count: (kind) => seen.filter((s) => s.kind === kind).length, close: () => shut(server) };
}

/** 가짜 프록시. how: 'pass'(이어 줌), 'hang'(받기만 함), 숫자(그 상태 코드로 거절). asked 에 물은 주소가 쌓인다. */
export async function startProxy(how = 'pass') {
  const asked = [];
  const sockets = new Set();
  const refuse = (socket) => socket.end(`HTTP/1.1 ${how} No\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`);
  const pass = (req, socket, head) => {
    const [host, port] = req.url.split(':');
    const target = connect(Number(port), host, () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      target.write(head);
      target.pipe(socket).pipe(target);
    });
    for (const s of [target, socket]) s.on('error', () => { target.destroy(); socket.destroy(); });
  };
  const server = createServer().on('connect', (req, socket, head) => {
    asked.push(req.url);
    sockets.add(socket);
    socket.on('error', () => {});
    if (how === 'pass') pass(req, socket, head);
    else if (how !== 'hang') refuse(socket);
  });
  const url = await listen(server);
  return { url, asked, close: () => { for (const s of sockets) s.destroy(); return shut(server); } };
}

const NETWORK = /^(https?_proxy|all_proxy|no_proxy|node_use_env_proxy|hf_.*|persona_source_.*|node_options|codex_sandbox_network_disabled)$/i;

/** 자식 프로세스의 환경. 이 PC 의 프록시와 설정이 섞이지 않는다. hub 를 주면 원천 주소가 모두 그 서버가 된다. */
export function childEnv(home, { hub, ...more } = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !NETWORK.test(k)));
  const hosts = hub ? { HF_ENDPOINT: hub.url, PERSONA_SOURCE_ROWS_ENDPOINT: hub.url } : {};
  return { ...env, ...ENTRY_ENV, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, ...hosts, ...more };
}

/** persona-source.mjs 를 프로세스로 실행: { code, out, err, text, ms } */
/** 동봉 묶음을 뺀 스킬 사본의 스크립트 경로. 네트워크가 안 될 때 묶음으로 넘어가지 않는 자리의 알림을 본다. 넘어가는 시험은 bundle.test.mjs */
export function bareSkill(root) {
  const to = join(root, 'bare-skill');
  cpSync(fileURLToPath(new URL('../../skills/setup-persona-feedback', import.meta.url)), to, { recursive: true, filter: (from) => !from.includes(join('assets', 'bundles')) });
  return join(to, 'scripts', 'persona-source.mjs');
}
export function runCli(args, env, { script = CLI, nodeArgs = [] } = {}) {
  return new Promise((done) => {
    const started = Date.now();
    const got = { out: '', err: '', text: '' };
    const child = spawn(process.execPath, [...nodeArgs, script, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    for (const [stream, key] of [[child.stdout, 'out'], [child.stderr, 'err']]) stream.setEncoding('utf8').on('data', (s) => { got[key] += s; got.text += s; });
    child.on('close', (code) => done({ code, ...got, ms: Date.now() - started }));
  });
}
