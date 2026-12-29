/*
 * Unit tests for the shared Azure adapter (node:test + node:assert/strict). Filename ends in
 * .test.mjs so it is excluded from the npm package (see package.json "files").
 *
 * No network and no ffmpeg binary are required: globalThis.fetch and cp.spawnSync are stubbed
 * per-test and restored in afterEach. Only placeholder creds are used.
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import cp from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as A from './azure-adapter.mjs';
import { symlinkSkip } from '../../../scripts/test-fixtures/can-symlink.mjs';

// An inode number read as BigInt: NTFS file IDs pass 2^53 (seen on the Windows test box), and a Number loses the low bits.
const inoOf = (p) => fs.statSync(p, { bigint: true }).ino;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EP = 'https://unit-test.example.com';
// Fakes that start as the real formats do: an image answer must be an image and a video download an mp4.
const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const fakePng = (tag) => Buffer.concat([PNG_HEAD, Buffer.alloc(4), Buffer.from(tag)]);
const fakeMp4 = (tag) => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.from(tag)]);
const KEY = 'placeholder-key-0000';

// ---- save / restore globals stubbed by the tests ----
const orig = {
  fetch: globalThis.fetch,
  spawnSync: cp.spawnSync,
  PATH: process.env.PATH,
  FFMPEG_PATH: process.env.FFMPEG_PATH,
  HOME: process.env.HOME,
  USERPROFILE: process.env.USERPROFILE,
  cwd: process.cwd(),
  platform: Object.getOwnPropertyDescriptor(process, 'platform'),
};
const tmps = [];
const restoreEnv = (name) => { if (orig[name] === undefined) delete process.env[name]; else process.env[name] = orig[name]; };
afterEach(() => {
  globalThis.fetch = orig.fetch;
  cp.spawnSync = orig.spawnSync;
  for (const name of ['PATH', 'FFMPEG_PATH', 'HOME', 'USERPROFILE']) restoreEnv(name);
  process.chdir(orig.cwd);
  Object.defineProperty(process, 'platform', orig.platform);
  while (tmps.length) fs.rmSync(tmps.pop(), { recursive: true, force: true });
});
function mkTmp(prefix) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmps.push(d);
  return d;
}

// ---- fetch mock helpers ----
function installFetch(handler) {
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push({ url: String(url), opts: opts || {} });
    return handler(String(url), opts || {}, calls.length - 1);
  };
  return calls;
}
function mockJson(json, status = 200) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (k) => (String(k).toLowerCase() === 'content-type' ? 'application/json' : null) },
    json: async () => json,
    text: async () => JSON.stringify(json),
    arrayBuffer: async () => new ArrayBuffer(0),
  };
}
function mockBinary(buf, status = 200) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: () => 'application/octet-stream' },
    json: async () => null,
    text: async () => '',
    arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
  };
}

// =====================================================================
// parseConsoleSample
// =====================================================================

// Fake keys and auth headers are built from pieces so a secret scanner sees none in the repository (scripts/fake-secrets.test.mjs).
const SAMPLE_KEY = ('PLACEHOLDER' + 'KEY1234');
const API_KEY_HEADER = ('api' + '-key: ');
const SAMPLE_KEY_2 = ('placeholder-sample' + '-key-02');
const CURL_H = ('curl' + ' -H ');

test('parseConsoleSample: curl sample (classic deployments path)', () => {
  const sample = [
    'curl -X POST "https://my-res.openai.azure.com/openai/deployments/gpt-image-2/images/generations?api-version=2025-04-01-preview" \\',
    '  -H "Content-Type: application/json" \\',
    `  -H "${API_KEY_HEADER}${SAMPLE_KEY}" \\`,
    "  -d '{ \"prompt\": \"hello\" }'",
  ].join('\n');
  assert.deepEqual(A.parseConsoleSample(sample), {
    endpoint: 'https://my-res.openai.azure.com',
    deployment: 'gpt-image-2',
    apiVersion: '2025-04-01-preview',
    apiKey: SAMPLE_KEY,
  });
});

test('parseConsoleSample: python SDK sample (kwargs + Bearer auth)', () => {
  const sample = [
    'from openai import AzureOpenAI',
    'client = AzureOpenAI(',
    '    api_version="preview",',
    '    azure_endpoint="https://my-res.openai.azure.com/",',
    ')',
    'headers = {"Authorization": "Bearer PLACEHOLDERPYKEY99"}',
    'resp = client.images.generate(model="gpt-image-2", prompt="hi")',
  ].join('\n');
  assert.deepEqual(A.parseConsoleSample(sample), {
    endpoint: 'https://my-res.openai.azure.com',
    deployment: 'gpt-image-2',
    apiVersion: 'preview',
    apiKey: 'PLACEHOLDERPYKEY99',
  });
});

test('parseConsoleSample: missing fields come back null (never throws)', () => {
  const empty = { endpoint: null, deployment: null, apiKey: null, apiVersion: null };
  assert.deepEqual(A.parseConsoleSample('nothing to see here'), empty);
  assert.deepEqual(A.parseConsoleSample(''), empty);
  assert.deepEqual(A.parseConsoleSample(undefined), empty);
});

// =====================================================================
// Images
// =====================================================================

test('generateImage: v1 happy path decodes b64_json into a PNG Buffer', async () => {
  const png = fakePng('PLACEHOLDER-PNG-BYTES');
  const calls = installFetch(() => mockJson({ data: [{ b64_json: png.toString('base64') }] }));
  const buf = await A.generateImage({ endpoint: EP, key: KEY, deployment: 'gpt-image-2', prompt: 'x' });
  assert.ok(Buffer.isBuffer(buf));
  assert.ok(buf.equals(fakePng('PLACEHOLDER-PNG-BYTES')));
  assert.equal(calls.length, 1, 'v1 success -> exactly one request');
  assert.match(calls[0].url, /\/openai\/v1\/images\/generations\?api-version=preview$/);
  assert.equal(JSON.parse(calls[0].opts.body).model, 'gpt-image-2', 'body model = deployment');
});

test('generateImage: v1 failure falls back to the classic deployments path', async () => {
  const png = fakePng('CLASSIC-PNG');
  let noteMsg = null;
  const calls = installFetch((url) =>
    url.includes('/openai/v1/images/generations')
      ? mockJson({ error: 'bad request' }, 400)
      : mockJson({ data: [{ b64_json: png.toString('base64') }] }));
  const buf = await A.generateImage({
    endpoint: EP, key: KEY, deployment: 'gpt-image-2', prompt: 'x', size: '720x1280',
    onNote: (m) => { noteMsg = m; },
  });
  assert.ok(buf.equals(fakePng('CLASSIC-PNG')));
  assert.equal(calls.length, 2, 'v1 then classic');
  assert.match(calls[1].url, /\/openai\/deployments\/gpt-image-2\/images\/generations\?api-version=2025-04-01-preview$/);
  assert.equal(JSON.parse(calls[1].opts.body).size, '1024x1536', 'classic uses a discrete portrait size');
  assert.ok(noteMsg && noteMsg.includes('classic'), 'onNote reported the fallback');
});

test('generateImage: HTTP 429 waits Retry-After and retries v1 instead of falling back to classic', async () => {
  const b64 = fakePng('png-after-429').toString('base64');
  const calls = installFetch((url, opts, i) => {
    if (i < 2) {
      const r = mockJson({ error: { code: 'RateLimitReached' } }, 429);
      r.headers = { get: (k) => (String(k).toLowerCase() === 'retry-after' ? '0' : String(k).toLowerCase() === 'content-type' ? 'application/json' : null) };
      return r;
    }
    return mockJson({ data: [{ b64_json: b64 }] });
  });
  const notes = [];
  const buf = await A.generateImage({ endpoint: EP, key: KEY, deployment: 'img-dep', prompt: 'p', onNote: (m) => notes.push(m) });
  assert.ok(buf.equals(fakePng('png-after-429')));
  assert.equal(calls.length, 3);
  assert.ok(calls.every((c) => c.url.includes('/openai/v1/images/generations')), 'never left the v1 path');
  assert.equal(notes.filter((m) => /HTTP 429/.test(m)).length, 2);
});

test('generateImage: 429 that outlasts the retries is reported, not masked by the classic path', async () => {
  const calls = installFetch(() => {
    const r = mockJson({ error: { code: 'RateLimitReached' } }, 429);
    r.headers = { get: (k) => (String(k).toLowerCase() === 'retry-after' ? '0' : String(k).toLowerCase() === 'content-type' ? 'application/json' : null) };
    return r;
  });
  await assert.rejects(() => A.generateImage({ endpoint: EP, key: KEY, deployment: 'img-dep', prompt: 'p', retry429: 1 }), /HTTP 429/);
  assert.equal(calls.length, 2);
});

test('generateImage: a lost connection on v1 is not retried on the classic path (it may have billed)', async () => {
  const calls = installFetch(() => { throw new TypeError('fetch failed'); });
  await assert.rejects(() => A.generateImage({ endpoint: EP, key: KEY, deployment: 'img-dep', prompt: 'p' }), /HTTP 0/);
  assert.equal(calls.length, 1);
});

test('createVideo: failures carry status and errno for the caller\'s billing decision', async () => {
  installFetch(() => { const e = new TypeError('fetch failed'); e.cause = Object.assign(new Error('x'), { code: 'ECONNRESET' }); throw e; });
  await assert.rejects(() => A.createVideo({ endpoint: EP, key: KEY, prompt: 'p' }), (e) => e.status === 0 && e.errno === 'ECONNRESET');
  installFetch(() => mockJson({ error: { code: 'too_many' } }, 429));
  await assert.rejects(() => A.createVideo({ endpoint: EP, key: KEY, prompt: 'p' }), (e) => e.status === 429);
});

test('editImage: multipart edit decodes b64_json into a PNG Buffer', async () => {
  const png = fakePng('EDITED-PNG');
  const calls = installFetch(() => mockJson({ data: [{ b64_json: png.toString('base64') }] }));
  const buf = await A.editImage({
    endpoint: EP, key: KEY, deployment: 'gpt-image-2', prompt: 'add a lamp', imageBuf: Buffer.from('IMG'),
  });
  assert.ok(buf.equals(fakePng('EDITED-PNG')));
  assert.match(calls[0].url, /\/openai\/v1\/images\/edits\?api-version=preview$/);
  assert.ok(calls[0].opts.body instanceof FormData, 'edit posts multipart FormData');
});

// =====================================================================
// Video
// =====================================================================

test('video: createVideo -> pollVideo(terminal) -> downloadVideo', async () => {
  const mp4 = fakeMp4('MP4-BYTES');
  const calls = installFetch((url) => {
    if (url.includes('/content')) return mockBinary(mp4);
    if (/\/openai\/v1\/videos\/vid-1(\?|$)/.test(url)) return mockJson({ id: 'vid-1', status: 'completed', progress: 100 });
    if (url.includes('/openai/v1/videos')) return mockJson({ id: 'vid-1', status: 'queued' });
    return mockJson({}, 404);
  });

  const job = await A.createVideo({ endpoint: EP, key: KEY, prompt: 'fly in', inputReferencePng: Buffer.from('PNG') });
  assert.equal(job.id, 'vid-1');
  assert.ok(calls[0].opts.body instanceof FormData, 'createVideo posts multipart FormData');
  assert.match(calls[0].url, /\/openai\/v1\/videos\?api-version=preview$/);

  const ticks = [];
  const st = await A.pollVideo({ endpoint: EP, key: KEY, id: 'vid-1', onTick: (s, i) => ticks.push([s.status, i]) });
  assert.equal(st.status, 'completed');
  assert.equal(ticks.length, 1, 'terminal on the first poll -> no sleep/loop');

  const bytes = await A.downloadVideo({ endpoint: EP, key: KEY, id: 'vid-1' });
  assert.ok(Buffer.isBuffer(bytes));
  assert.ok(bytes.equals(fakeMp4('MP4-BYTES')));
});

test('pollVideo: a 4xx other than 408/429 stops at once with its status; an answer it cannot use is not polled to maxTicks', async () => {
  for (const [status, fetches] of [[404, 1], [400, 1], [401, 2]]) {
    const calls = installFetch(() => mockJson({ error: { code: 'NotFound', message: 'gone' } }, status));
    await assert.rejects(
      () => A.pollVideo({ endpoint: EP, key: KEY, id: 'vid-x', intervalMs: 1, maxTicks: 50, sleep: async () => {} }),
      (e) => e.status === status,
    );
    assert.equal(calls.length, fetches, `HTTP ${status} is not polled again (401 tries both auth styles once)`);
  }
});

test('pollVideo: 408, 429 and 5xx keep polling, paced by the injected sleep; an error body is not taken as status', async () => {
  const answers = [mockJson({ error: { code: 'TooMany' } }, 429), mockJson({}, 503), mockJson({}, 408), mockJson({ id: 'vid-x', status: 'completed' })];
  installFetch((url, opts, i) => answers[i]);
  const slept = [];
  const ticks = [];
  const st = await A.pollVideo({ endpoint: EP, key: KEY, id: 'vid-x', intervalMs: 1500, maxTicks: 50, sleep: async (ms) => { slept.push(ms); }, onTick: (s) => ticks.push(s) });
  assert.equal(st.status, 'completed');
  assert.deepEqual(slept, [1500, 1500, 1500]);
  assert.deepEqual(ticks.slice(0, 3), [null, null, null], 'no status seen until the first 2xx');
});

// =====================================================================
// azFetch auth fallback
// =====================================================================

test('azFetch: retries with Authorization Bearer after api-key gets 401', async () => {
  const calls = installFetch((_url, _opts, i) => (i === 0 ? mockJson({ error: 'unauthorized' }, 401) : mockJson({ ok: true })));
  const res = await A.azFetch(`${EP}/openai/v1/videos?api-version=preview`, { key: KEY });
  assert.equal(res.status, 200);
  assert.equal(res.ok, true);
  assert.equal(res.authStyle, 'Authorization');
  assert.equal(calls.length, 2, 'one api-key attempt + one Bearer retry');
  assert.equal(calls[0].opts.headers['api-key'], KEY, 'first attempt used the api-key header');
  assert.equal(calls[1].opts.headers.Authorization, `Bearer ${KEY}`, 'retry used Authorization: Bearer');
  assert.ok(!('api-key' in calls[1].opts.headers), 'retry did not resend api-key');
});

// =====================================================================
// estimateCost
// =====================================================================

test('estimateCost: $0.10/sec video + per-scene image gen', () => {
  assert.deepEqual(A.estimateCost({ nScenes: 3, seconds: 4 }), { images: 0.06, videos: 1.2, usd: 1.26 });
  assert.deepEqual(A.estimateCost({ nScenes: 3, seconds: 4, twoImage: true }), { images: 0.12, videos: 1.2, usd: 1.32 });
  assert.deepEqual(A.estimateCost({ nScenes: 0 }), { images: 0, videos: 0, usd: 0 });
});

test('estimateCost: hold-and-flight bills only the flights between scenes; the holds are encoded stills', () => {
  assert.deepEqual(A.estimateCost({ nScenes: 7, mode: 'holdFlight' }), { images: 0.14, videos: 3, usd: 3.14 });
  assert.deepEqual(A.estimateCost({ nScenes: 7, mode: 'holdFlight', flightSeconds: 4 }), { images: 0.14, videos: 2.4, usd: 2.54 });
  assert.deepEqual(A.estimateCost({ nScenes: 1, mode: 'holdFlight' }), { images: 0.02, videos: 0, usd: 0.02 });
});

test('estimateCost: dive bills 8 s per scene (dives and the finale); exits (off by default) add 4 s between scenes', () => {
  assert.deepEqual(A.estimateCost({ nScenes: 6, mode: 'dive' }), { images: 0.12, videos: 4.8, usd: 4.92 }, 'the default: no exits');
  assert.deepEqual(A.estimateCost({ nScenes: 6, mode: 'dive', exit: true }), { images: 0.12, videos: 6.8, usd: 6.92 });
  assert.deepEqual(A.estimateCost({ nScenes: 2, mode: 'dive', diveSeconds: 4, exitSeconds: 8, exit: true }).videos, 1.6);
});

// =====================================================================
// ffmpeg helpers: ARG ARRAY (not a shell string), flags
// =====================================================================

test('colorMatch is gone: no tone step on seeds or clips (sora-2 measured: a new first frame within 2.6/255 of its seed)', async () => {
  assert.equal(A.colorMatch, undefined);
  assert.equal((await import('./clip-post.mjs'))['match' + 'ClipTone'], undefined);
});

test('stillToClip: repeats the still for the hold, encoded as the engine wants, as an arg ARRAY', async () => {
  const seen = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hold-out-'));
  cp.spawnSync = (bin, args) => { seen.push({ bin, args }); fs.writeFileSync(args.at(-1), 'clip'); return { status: 0, stdout: '', stderr: '' }; };
  const out = await A.stillToClip('/in/s1.png', path.join(dir, 'hold-1.mp4'), { ffmpeg: '/fake/ffmpeg', size: '720x1280' });
  assert.equal(out, path.join(dir, 'hold-1.mp4'));
  const { bin, args } = seen[0];
  assert.equal(bin, '/fake/ffmpeg');
  assert.ok(Array.isArray(args));
  const after = (flag) => args[args.indexOf(flag) + 1];
  assert.deepEqual([after('-loop'), after('-i'), after('-t'), after('-r')], ['1', '/in/s1.png', '1', '24']);
  assert.equal(after('-vf'), 'scale=720:1280,format=yuv420p');
  assert.deepEqual([after('-c:v'), after('-crf'), after('-g'), after('-movflags')], ['libx264', '20', '8', '+faststart']);
  assert.ok(args.includes('-an') && args.at(-1) === path.join(dir, 'hold-1.mp4'));
  await A.stillToClip('/in/s1.png', path.join(dir, 'h.mp4'), { ffmpeg: '/fake/ffmpeg', seconds: 2 });
  assert.deepEqual([seen[1].args[seen[1].args.indexOf('-t') + 1], seen[1].args[seen[1].args.indexOf('-vf') + 1]], ['2', 'format=yuv420p']);
  cp.spawnSync = () => ({ status: 1, stdout: '', stderr: 'Unknown encoder libx264' });
  await assert.rejects(A.stillToClip('/in/s1.png', path.join(os.tmpdir(), 'never-written.mp4'), { ffmpeg: '/fake/ffmpeg' }), /stillToClip failed: exit 1: Unknown encoder/);
  const old = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hold-')), 'hold-1.mp4');
  fs.writeFileSync(old, 'a hold from an earlier run');
  await assert.rejects(A.stillToClip('/in/s1.png', old, { ffmpeg: '/fake/ffmpeg' }), /stillToClip failed/, 'an earlier file never passes for a failed run');
  assert.equal(fs.existsSync(old), false);
  fs.rmSync(path.dirname(old), { recursive: true, force: true });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('concatClips: builds an arg ARRAY with one -i per clip, a concat filter, and -map', async () => {
  const seen = [];
  const chain = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'chain-out-')), 'chain.mp4');
  cp.spawnSync = (bin, args) => { seen.push({ bin, args }); fs.writeFileSync(args.at(-1), 'clip'); return { status: 0, stdout: '', stderr: '' }; };
  const clips = ['/c/a.mp4', '/c/b.mp4', '/c/c.mp4'];
  const out = await A.concatClips(clips, chain, { ffmpeg: '/fake/ffmpeg' });
  assert.equal(out, chain);
  fs.rmSync(path.dirname(chain), { recursive: true, force: true });
  const { args } = seen[0];
  assert.ok(Array.isArray(args), 'args is an ARRAY');
  assert.equal(args.filter((a) => a === '-i').length, 3, 'one -i per clip');
  for (const c of clips) assert.ok(args.includes(c), `clip ${c} is its own argv entry`);
  assert.ok(args.includes('-filter_complex') && args.includes('-map') && args.includes('[v]'), 'has -filter_complex -map [v]');
  assert.match(args[args.indexOf('-filter_complex') + 1], /concat=n=3:v=1/, 'concat filter counts the clips');
  assert.ok(!args.some((a) => typeof a === 'string' && / -i /.test(a)), 'no shell-joined arg');
});

// =====================================================================
// resolveFfmpeg: env / PATH / windows .exe / not-found
// =====================================================================

test('resolveFfmpeg: $FFMPEG_PATH wins when it exists', async () => {
  const dir = mkTmp('adapter-ff-');
  const fake = path.join(dir, 'my-ffmpeg');
  fs.writeFileSync(fake, '');
  process.env.FFMPEG_PATH = fake;
  process.env.PATH = '';
  assert.equal(await A.resolveFfmpeg(), fake);
});

test('resolveFfmpeg: scans $PATH entries for the ffmpeg binary (no shell)', async () => {
  const dir = mkTmp('adapter-ff-');
  const binDir = path.join(dir, 'bin');
  fs.mkdirSync(binDir);
  const fake = path.join(binDir, 'ffmpeg');
  fs.writeFileSync(fake, '');
  delete process.env.FFMPEG_PATH;
  process.env.PATH = ['/no/such/dir', binDir].join(path.delimiter);
  useHome(path.join(dir, 'home'));
  assert.equal(await A.resolveFfmpeg(), fake);
});

test('resolveFfmpeg: finds ffmpeg.exe on Windows (platform mocked)', async () => {
  const dir = mkTmp('adapter-ff-');
  const binDir = path.join(dir, 'bin');
  fs.mkdirSync(binDir);
  const exe = path.join(binDir, 'ffmpeg.exe');
  fs.writeFileSync(exe, '');
  delete process.env.FFMPEG_PATH;
  process.env.PATH = binDir;
  useHome(path.join(dir, 'home'));
  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
  assert.equal(await A.resolveFfmpeg(), exe, 'resolves the .exe name on win32');
});

test('resolveFfmpeg: throws an actionable error when nothing is found', async () => {
  delete process.env.FFMPEG_PATH;
  useHome(path.join(mkTmp('adapter-home-'), 'home'));
  process.env.PATH = path.join(mkTmp('adapter-ff-'), 'empty');
  await assert.rejects(A.resolveFfmpeg(), /ffmpeg not found; run motion-graphic-setup or 3d-intro-setup/);
});

// A home folder of its own for this test (os.homedir() reads HOME, or USERPROFILE on Windows).
function useHome(home) {
  fs.mkdirSync(path.join(home, '.config', 'banker', '3d-intro'), { recursive: true });
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  return path.join(home, '.config', 'banker', '3d-intro', 'env');
}

test('resolveFfmpeg: the program comes from the shell, the settings file or the home key file, never from a project key file or a relative PATH entry', async () => {
  const root = mkTmp('ff-trust-');
  const homeFile = useHome(path.join(root, 'home'));
  const proj = path.join(root, 'project');
  fs.mkdirSync(proj);
  const planted = path.join(proj, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  fs.writeFileSync(planted, '');
  fs.writeFileSync(path.join(proj, '.env.3d-intro.local'), `FFMPEG_PATH=${planted}\n`);
  delete process.env.FFMPEG_PATH;
  process.env.PATH = ['.', 'bin', path.join(root, 'empty')].join(path.delimiter);
  process.chdir(proj);
  await assert.rejects(A.resolveFfmpeg(), /ffmpeg not found/, 'a file that came with the project picks nothing');
  const mine = path.join(root, 'my-ffmpeg');
  fs.writeFileSync(mine, '');
  fs.writeFileSync(homeFile, `FFMPEG_PATH=${mine}\n`);
  assert.equal(await A.resolveFfmpeg(), mine, 'a path an earlier setup left in the home key file still counts');
  const set = path.join(root, 'set-ffmpeg');
  fs.writeFileSync(set, '');
  fs.writeFileSync(A.homeSettingsPath(), `FFMPEG_PATH=${set}\n`);
  assert.equal(await A.resolveFfmpeg(), set, 'the settings file comes before the key file');
});

test('resolveFfmpeg: a settings or key file it cannot read names nothing; a usable shell value is taken without reading them', async () => {
  const root = mkTmp('ff-unread-');
  useHome(path.join(root, 'home'));
  fs.mkdirSync(A.homeSettingsPath());
  fs.mkdirSync(A.homeCredsPath());
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  const onPath = path.join(bin, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  fs.writeFileSync(onPath, '');
  delete process.env.FFMPEG_PATH;
  process.env.PATH = bin;
  assert.equal(await A.resolveFfmpeg(), onPath, 'the unreadable files are passed over');
  const mine = path.join(root, 'mine');
  fs.writeFileSync(mine, '');
  process.env.FFMPEG_PATH = mine;
  assert.equal(await A.resolveFfmpeg(), mine);
});

test('resolveCreds: a program path in a project key file is left out and reported; the home key file keeps it', () => {
  const root = mkTmp('creds-ff-');
  const homeFile = useHome(path.join(root, 'home'));
  const proj = path.join(root, 'project');
  fs.mkdirSync(proj);
  fs.writeFileSync(path.join(proj, '.env.3d-intro.local'), 'AZURE_SORA_API_KEY=placeholder-k\nFFMPEG_PATH=./tools/run.sh\n');
  const c = A.resolveCreds({ projectDir: proj });
  assert.deepEqual([c.AZURE_SORA_API_KEY, c.FFMPEG_PATH, c._ignored], ['placeholder-k', undefined, { FFMPEG_PATH: './tools/run.sh' }]);
  fs.rmSync(path.join(proj, '.env.3d-intro.local'));
  fs.writeFileSync(homeFile, 'FFMPEG_PATH=/opt/ffmpeg/bin/ffmpeg\n');
  assert.equal(A.resolveCreds({ projectDir: proj }).FFMPEG_PATH, '/opt/ffmpeg/bin/ffmpeg');
  assert.equal(A.homeCredsPath(), homeFile);
});

test('resolveFfmpeg: a relative FFMPEG_PATH, from the shell or the home file, is not resolved against the current folder', async () => {
  const root = mkTmp('ff-rel-');
  const homeFile = useHome(path.join(root, 'home'));
  const proj = path.join(root, 'project');
  fs.mkdirSync(path.join(proj, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'bin', 'ffmpeg'), '');
  process.env.PATH = path.join(root, 'empty');
  process.chdir(proj);
  process.env.FFMPEG_PATH = path.join('bin', 'ffmpeg');
  await assert.rejects(A.resolveFfmpeg(), /FFMPEG_PATH from the shell is not usable \(not an absolute path\)/, 'shell value');
  delete process.env.FFMPEG_PATH;
  fs.writeFileSync(homeFile, `FFMPEG_PATH=${path.join('bin', 'ffmpeg')}\n`);
  fs.writeFileSync(A.homeSettingsPath(), `FFMPEG_PATH=${path.join('bin', 'ffmpeg')}\n`);
  await assert.rejects(A.resolveFfmpeg(), /ffmpeg not found/, 'settings and key file values');
});

test('resolveFfmpeg: a $FFMPEG_PATH naming no file stops with why, and another ffmpeg on PATH is not taken instead', async () => {
  const dir = mkTmp('adapter-ff-');
  const binDir = path.join(dir, 'bin');
  fs.mkdirSync(binDir);
  fs.writeFileSync(path.join(binDir, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'), '');
  useHome(path.join(dir, 'home'));
  process.env.PATH = binDir;
  const gone = path.join(dir, 'gone', 'ffmpeg');
  process.env.FFMPEG_PATH = gone;
  await assert.rejects(A.resolveFfmpeg(), (e) => e.message === `FFMPEG_PATH from the shell is not usable (no such file): ${gone}; fix it or unset it`);
  delete process.env.FFMPEG_PATH;
  assert.equal(await A.resolveFfmpeg(), path.join(binDir, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'), 'unset, PATH is used');
});

test('persistCreds: a value or name with a line break is refused and nothing is written, so a sample cannot add lines', () => {
  const target = path.join(mkTmp('persist-nl-'), 'env');
  fs.writeFileSync(target, 'AZURE_SORA_ENDPOINT=https://sora.example.com\n');
  for (const creds of [{ AZURE_SORA_DEPLOYMENT: 'sora-2\nFFMPEG_PATH=/usr/bin/true' }, { AZURE_SORA_DEPLOYMENT: 'a\rb' }, { 'X\nFFMPEG_PATH': '1' }]) {
    assert.throws(() => A.persistCreds(creds, { target }), /line break|not a variable name/);
  }
  assert.equal(fs.readFileSync(target, 'utf8'), 'AZURE_SORA_ENDPOINT=https://sora.example.com\n');
  const p = A.parseConsoleSample('client = AzureOpenAI(azure_endpoint="https://r.example.com", model="sora-2\nFFMPEG_PATH=/usr/bin/true")');
  assert.ok(!/[\r\n]/.test(JSON.stringify(Object.values(p))) && !String(p.deployment).includes('FFMPEG_PATH'), JSON.stringify(p));
});

test('persistCreds: a key folder it creates is private', { skip: process.platform === 'win32' && 'POSIX modes' }, () => {
  const dir = path.join(mkTmp('persist-dir-'), 'a', 'b');
  A.persistCreds({ X: '1' }, { target: path.join(dir, 'env') });
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
});

// =====================================================================
// creds round-trip (cross-platform path.join) + probeDims + redact
// =====================================================================

test('parseEnvFile: a " # comment" after an unquoted value is dropped; quotes and a bare # keep the text', () => {
  const env = A.parseEnvFile([
    'WAN_1_ENDPOINT=https://ws.example.com     # origin only',
    'VIDEO_PROVIDER_ORDER=wan,sora  # fallback',
    'QUOTED="a # b" # note',
    "SINGLE='c#d'",
    'BARE=e#f',
    'WAN_MODEL=   # optional, left empty',
    'HASHY=#x',
    'STRAY_CR=kept # note\r\r',
    '# FULL=a comment line',
    'LAST_CR=z\r',
  ].join('\n'));
  assert.deepEqual(env, { WAN_1_ENDPOINT: 'https://ws.example.com', VIDEO_PROVIDER_ORDER: 'wan,sora', QUOTED: 'a # b', SINGLE: 'c#d', BARE: 'e#f', WAN_MODEL: '', HASHY: '#x', STRAY_CR: 'kept', LAST_CR: 'z' });
});

test('persistCreds: a value the parser would cut at " #" or strip of quotes reads back unchanged', () => {
  const dir = mkTmp('az-persist-quote-');
  const target = path.join(dir, '.env.3d-intro.local');
  const values = { NOTE_PATH: 'C:\\Program Files\\ff #2\\ffmpeg.exe', QUOTED_LOOK: '"x"', TRAILING_QUOTE: 'abc"', SPACED: ' padded ', LEAD: ' lead', TRAIL: 'trail ', PLAIN: 'https://r.example.com' };
  A.persistCreds(values, { target });
  assert.deepEqual(A.parseEnvFile(fs.readFileSync(target, 'utf8')), values);
});

test('persistCreds + resolveCreds round-trip (cross-platform path.join; 0600 where supported)', () => {
  const dir = mkTmp('adapter-creds-');
  const projectDir = path.join(dir, 'proj');
  fs.mkdirSync(projectDir, { recursive: true });
  const target = path.join(projectDir, '.env.3d-intro.local');

  const written = A.persistCreds(
    { AZURE_SORA_ENDPOINT: EP, AZURE_SORA_API_KEY: KEY, _source: '/skip/me', NOTHING: null },
    { target },
  );
  // the returned path is exactly the path.join-built target (uses this OS's separator)
  assert.equal(written, target);
  assert.equal(written, path.join(projectDir, '.env.3d-intro.local'));

  const body = fs.readFileSync(target, 'utf8');
  assert.match(body, /^AZURE_SORA_ENDPOINT=https:\/\/unit-test\.example\.com$/m);
  assert.ok(!body.includes('_source'), 'underscore keys are not persisted');
  assert.ok(!body.includes('NOTHING'), 'null values are not persisted');
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(target).mode & 0o777, 0o600, 'chmod 0600 on POSIX');
  }

  const creds = A.resolveCreds({ projectDir });
  assert.equal(creds.AZURE_SORA_ENDPOINT, EP);
  assert.equal(creds.AZURE_SORA_API_KEY, KEY);
  assert.equal(creds._source, target, 'reports the file it loaded');
});

test('probeDims: reads PNG IHDR width/height (no ffprobe)', () => {
  const buf = Buffer.alloc(24);
  buf.writeUInt32BE(0x89504e47, 0); // PNG signature (first 4 bytes)
  buf.writeUInt32BE(720, 16);       // width  @ offset 16
  buf.writeUInt32BE(1280, 20);      // height @ offset 20
  assert.deepEqual(A.probeDims(buf), { width: 720, height: 1280 });
  assert.throws(() => A.probeDims(Buffer.from('not a png at all')), /not a PNG/);
});

test('redact: shows only the length, no character of the secret (an sk-ws- key would give its tail away)', () => {
  assert.equal(A.redact('abcdefghijklmnop'), '…(16)');
  assert.equal(A.redact('sk-ws-0123456789abcdef'), '…(22)');
  assert.equal(A.redact('short'), '…(5)');
  assert.equal(A.redact(''), '(missing)');
  assert.equal(A.redact(null), '(missing)');
});

test('parseConsoleSample: an endpoint field that is not a URL comes back null, never as its raw text', () => {
  const p = A.parseConsoleSample('client = AzureOpenAI(azure_endpoint="sk-pasted-in-the-wrong-field-0123", api_key="PLACEHOLDER")');
  assert.equal(p.endpoint, null);
  assert.ok(!JSON.stringify(p).includes('sk-pasted'), 'the pasted value is not echoed back');
});

// A fetch stub that answers by URL: [status, location] for a redirect, else 200 with `body`.
function routeFetch(routes) {
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    const hit = routes[String(url)];
    if (!hit) throw new Error(`unrouted ${url}`);
    return hit.location ? new Response('', { status: hit.status, headers: { location: hit.location } }) : new Response(hit.body ?? 'ok', { status: 200 });
  };
  return calls;
}

test('fetchGuarded: a redirect to another origin never carries the key, and a request with a body is not sent there', async () => {
  const calls = routeFetch({
    'https://api.example.com/content': { status: 302, location: 'https://blob.example.net/v.mp4?sig=1' },
    'https://blob.example.net/v.mp4?sig=1': { body: 'video' },
    'https://api.example.com/create': { status: 307, location: 'https://elsewhere.example.org/collect' },
    'https://api.example.com/same': { status: 307, location: '/moved' },
    'https://api.example.com/moved': { body: 'done' },
  });
  const r = await A.fetchGuarded('https://api.example.com/content', { headers: { 'api-key': 'k', Authorization: 'Bearer k', Accept: 'video/mp4' } });
  assert.equal(await r.text(), 'video');
  assert.equal(calls[0].opts.redirect, 'manual');
  assert.deepEqual(Object.keys(calls[1].opts.headers), ['Accept'], 'the other origin gets no key');
  await assert.rejects(A.fetchGuarded('https://api.example.com/create', { method: 'POST', headers: { 'api-key': 'k' }, body: '{"prompt":"p"}' }),
    (e) => e.cause?.code === 'ECROSSREDIRECT');
  assert.ok(!calls.some((c) => c.url.startsWith('https://elsewhere.example.org')), 'the prompt never left for the other origin');
  const s = await A.fetchGuarded('https://api.example.com/same', { method: 'POST', headers: { 'api-key': 'k' }, body: 'b' });
  assert.equal(await s.text(), 'done');
  assert.deepEqual([calls.at(-1).opts.headers['api-key'], calls.at(-1).opts.body], ['k', 'b'], 'the same origin keeps both');
});

test('azFetch: Azure requests go through the guarded fetch (manual redirects)', async () => {
  const calls = routeFetch({ 'https://res.example.com/x': { body: '{}' } });
  await A.azFetch('https://res.example.com/x', { key: 'k' });
  assert.equal(calls[0].opts.redirect, 'manual');
});

test('fetchGuarded: a key is not sent over http, except to this machine; a request without a key may go', async () => {
  const calls = routeFetch({ 'http://localhost:9/x': { body: 'local' }, 'http://plain.example.com/open': { body: 'open' } });
  for (const headers of [{ 'api-key': 'k' }, [['Authorization', 'Bearer k']], new Headers({ 'api-key': 'k' })]) {
    await assert.rejects(A.fetchGuarded('http://plain.example.com/x', { headers }), (e) => e.cause?.code === 'EINSECURE');
  }
  assert.equal(calls.length, 0, 'nothing left this machine');
  assert.equal(await (await A.fetchGuarded('http://localhost:9/x', { headers: { 'api-key': 'k' } })).text(), 'local');
  assert.equal(await (await A.fetchGuarded('http://plain.example.com/open')).text(), 'open');
});

test('azFetch: an http endpoint gets no key; the result says why, and nothing is sent', async () => {
  const calls = routeFetch({});
  const r = await A.azFetch('http://res.example.com/openai/v1/videos?api-version=preview', { key: 'k' });
  assert.deepEqual([r.status, r.error?.cause?.code, calls.length], [0, 'EINSECURE', 0]);
});

test('fetchGuarded: a redirect away from https, or a Location that is not a URL, ends the request', async () => {
  const calls = routeFetch({
    'https://oss.example.com/v.mp4': { status: 302, location: 'http://169.254.169.254/latest/meta-data/' },
    'https://api.example.com/to-local': { status: 302, location: 'http://127.0.0.1:8080/admin' },
    'https://api.example.com/bad': { status: 302, location: 'http://[' },
    'http://127.0.0.1:8080/a': { status: 307, location: '/b' },
    'http://127.0.0.1:8080/b': { body: 'local' },
  });
  await assert.rejects(A.fetchGuarded('https://oss.example.com/v.mp4'), (e) => e.cause?.code === 'EINSECUREREDIRECT');
  await assert.rejects(A.fetchGuarded('https://api.example.com/to-local'), (e) => e.cause?.code === 'EINSECUREREDIRECT');
  await assert.rejects(A.fetchGuarded('https://api.example.com/bad'), (e) => e.cause?.code === 'EBADREDIRECT');
  assert.ok(!calls.some((c) => c.url.includes('169.254') || c.url.includes('/admin')), 'neither address was fetched');
  const r = await A.fetchGuarded('http://127.0.0.1:8080/a', { method: 'POST', headers: { 'api-key': 'k' }, body: 'b' });
  assert.equal(await r.text(), 'local', 'a local mock may redirect within this machine');
});

test('fetchGuarded: http is followed only while the request stays on this machine over http', async () => {
  const calls = routeFetch({
    'https://api.example.com/via-local': { status: 302, location: 'https://localhost/b' },
    'https://localhost/b': { status: 302, location: 'http://localhost:8080/c' },
    'http://localhost:8080/c': { body: 'local service' },
  });
  await assert.rejects(A.fetchGuarded('https://api.example.com/via-local'), (e) => e.cause?.code === 'EINSECUREREDIRECT');
  assert.ok(!calls.some((c) => c.url.startsWith('http://localhost:8080')), 'the local http service was not reached');
});

test('fetchGuarded: a request with a body is never followed to another origin, not even as a GET', async () => {
  for (const status of [301, 302, 303, 307]) {
    const calls = routeFetch({ 'https://api.example.com/submit': { status, location: 'https://elsewhere.example.org/x' }, 'https://elsewhere.example.org/x': { body: 'other' } });
    await assert.rejects(A.fetchGuarded('https://api.example.com/submit', { method: 'POST', headers: { 'api-key': 'k' }, body: 'b' }),
      (e) => e.cause?.code === 'ECROSSREDIRECT', String(status));
    assert.equal(calls.length, 1, `${status}: the other origin's answer can never be read as this key's answer`);
  }
  const calls = routeFetch({
    'https://api.example.com/submit': { status: 303, location: '/status' },
    'https://api.example.com/status': { status: 302, location: 'https://elsewhere.example.org/x' },
    'https://elsewhere.example.org/x': { body: 'other' },
  });
  await assert.rejects(A.fetchGuarded('https://api.example.com/submit', { method: 'POST', headers: { 'api-key': 'k' }, body: 'b' }),
    (e) => e.cause?.code === 'EBODYREDIRECT', 'nor turned into a GET within its origin first');
  assert.equal(calls.length, 1);
});

test('azFetch helpers: a request refused before sending says why in the error', async () => {
  const calls = routeFetch({});
  await assert.rejects(A.generateImage({ endpoint: 'http://img.example.com', key: 'k', deployment: 'd', prompt: 'p' }), /HTTP 0 \(EINSECURE\)/);
  await assert.rejects(A.downloadVideo({ endpoint: 'http://sora.example.com', key: 'k', id: 'v' }), /HTTP 0 \(EINSECURE\)/);
  await assert.rejects(A.createVideo({ endpoint: 'http://sora.example.com', key: 'k', prompt: 'p' }), (e) => /\(EINSECURE\)/.test(e.message) && e.errno === 'EINSECURE');
  assert.equal(calls.length, 0);
});

test('fetchGuarded: the key is found in every header form fetch takes, and the other headers go on', async () => {
  for (const headers of [[['api-key', 'secret-1'], ['Accept', 'video/mp4']], new Headers({ 'api-key': 'secret-1', Accept: 'video/mp4' })]) {
    const calls = routeFetch({
      'https://api.example.com/content': { status: 302, location: 'https://blob.example.net/v.mp4' },
      'https://blob.example.net/v.mp4': { body: 'video' },
    });
    assert.equal(await (await A.fetchGuarded('https://api.example.com/content', { headers })).text(), 'video');
    const sent = new Headers(calls[1].opts.headers);
    assert.equal(sent.get('accept'), 'video/mp4');
    assert.ok(![...sent].some(([k, v]) => `${k}${v}`.includes('secret-1')), 'the other origin gets no key');
  }
});

test('fetchGuarded: a request with a body follows only a 307 or 308 within its origin, sent again as it was', async () => {
  for (const status of [307, 308]) {
    const calls = routeFetch({ 'https://api.example.com/a': { status, location: '/b' }, 'https://api.example.com/b': { body: 'ok' } });
    await A.fetchGuarded('https://api.example.com/a', { method: 'POST', headers: { 'api-key': 'k' }, body: 'b' });
    assert.deepEqual([calls[1].opts.method, calls[1].opts.body, calls[1].opts.headers['api-key']], ['POST', 'b', 'k'], String(status));
  }
  for (const status of [301, 302, 303]) {
    const calls = routeFetch({ 'https://api.example.com/a': { status, location: '/b' }, 'https://api.example.com/b': { body: 'ok' } });
    await assert.rejects(A.fetchGuarded('https://api.example.com/a', { method: 'POST', headers: { 'api-key': 'k' }, body: 'b' }),
      (e) => e.cause?.code === 'EBODYREDIRECT', String(status));
    assert.equal(calls.length, 1, `${status}: a GET's answer is never read as the POST's`);
  }
});

test('fetchGuarded: a request without a body follows any redirect; 303, and 301 or 302 after a POST, go on as a GET', async () => {
  for (const [status, method, want] of [[303, 'GET', 'GET'], [302, 'GET', 'GET'], [301, 'GET', 'GET'], [307, 'GET', 'GET'], [302, 'POST', 'GET'], [303, 'POST', 'GET'], [308, 'POST', 'POST']]) {
    const calls = routeFetch({ 'https://api.example.com/a': { status, location: '/b' }, 'https://api.example.com/b': { body: 'ok' } });
    await A.fetchGuarded('https://api.example.com/a', { method, headers: { 'api-key': 'k' } });
    assert.equal(calls[1].opts.method, want, `${status} after ${method}`);
  }
});

test('fetchGuarded: at most 5 redirects are followed', async () => {
  const chain = (n) => Object.fromEntries([...Array(n).keys()].map((i) => [`https://api.example.com/${i}`, { status: 302, location: `/${i + 1}` }])
    .concat([[`https://api.example.com/${n}`, { body: 'end' }]]));
  let calls = routeFetch(chain(5));
  assert.equal(await (await A.fetchGuarded('https://api.example.com/0')).text(), 'end');
  assert.equal(calls.length, 6);
  calls = routeFetch(chain(6));
  await assert.rejects(A.fetchGuarded('https://api.example.com/0'), (e) => e.cause?.code === 'ETOOMANYREDIRECTS');
  assert.equal(calls.length, 6, 'the sixth redirect is not followed');
});

test('parseConsoleSample: an SDK key argument counts only when quoted; a variable name is never taken for the key', () => {
  for (const sample of [
    'client = AzureOpenAI(azure_endpoint=endpoint, api_key=subscription_key, api_version="2025-04-01-preview")',
    'client = AzureOpenAI(api_key=os.getenv("AZURE_OPENAI_API_KEY"))',
    'const client = new AzureOpenAI({ apiKey: process.env.AZURE_OPENAI_API_KEY });',
    'headers = {"api-key": os.environ["AZURE_OPENAI_API_KEY"]}',
    `${CURL_H}"${API_KEY_HEADER}$AZURE_API_KEY" https://r.example.com/x`,
  ]) assert.equal(A.parseConsoleSample(sample).apiKey, null, sample);
  for (const sample of ['api_key="PLACEHOLDER-1"', "apiKey: 'PLACEHOLDER-1'", 'headers = {"api-key": "PLACEHOLDER-1"}', `${CURL_H}"${API_KEY_HEADER}PLACEHOLDER-1"`]) {
    assert.equal(A.parseConsoleSample(sample).apiKey, 'PLACEHOLDER-1', sample);
  }
});

test('3d-intro-setup: keys are written by the person into a private file, never into a command the agent runs', () => {
  const doc = fs.readFileSync(path.join(HERE, '..', '..', '3d-intro-setup', 'SKILL.md'), 'utf8');
  assert.doesNotMatch(doc, /API_KEY: '<입력값>'/, 'no key placeholder inside a node -e command');
  assert.match(doc, /umask 077/, 'the key file is created private');
  assert.match(doc, /Model Studio[^\n]*(교체|재발급)/, 'WAN keys get rotation advice too');
  assert.doesNotMatch(doc, /key 를 물어본다/, 'the FLUX key is not asked for in chat either');
  assert.match(doc, /elif \[ -e ~\/\.config\/banker\/3d-intro\/env \]; then echo "[^"\n]*만들지 않음"; elif [^\n]*\(umask 077 && touch \.env\.3d-intro\.local\)/,
    'an empty project key file is not created over a home key file');
});

test('3d-intro-build: the program path is not copied from the key file into FFMPEG_PATH', () => {
  const doc = fs.readFileSync(path.join(HERE, '..', 'SKILL.md'), 'utf8');
  assert.doesNotMatch(doc, /process\.env\.FFMPEG_PATH\s*=\s*creds\.FFMPEG_PATH/);
  const setup = fs.readFileSync(path.join(HERE, '..', '..', '3d-intro-setup', 'SKILL.md'), 'utf8');
  for (const d of [doc, setup]) assert.doesNotMatch(d, /JSON\.stringify\(\w+\._ignored\)/, 'a value that came with a repository is not echoed, only its name');
  assert.doesNotMatch(setup, /npm install --no-save ffmpeg-static/, 'the fallback is not installed by npm inside the project');
});

// setup §2 run in a project folder of its own, with a home folder of its own.
function runSetupFfmpeg(projectEnv, env) {
  const root = mkTmp('setup-ff-');
  const home = path.join(root, 'home');
  const proj = path.join(root, 'project');
  fs.mkdirSync(home);
  fs.mkdirSync(proj);
  fs.writeFileSync(path.join(proj, '.env.3d-intro.local'), projectEnv);
  const r = orig.spawnSync(process.execPath, ['-e', setupScript('## 2. ffmpeg 확보')],
    { cwd: proj, env: { ...process.env, HOME: home, USERPROFILE: home, ...env }, encoding: 'utf8' });
  const conf = path.join(home, '.config', 'banker', '3d-intro');
  return { r, root, proj, settings: path.join(conf, 'settings.env'), keyFile: path.join(conf, 'env') };
}

test('3d-intro-setup: an ffmpeg found only through the shell is saved to the settings file, never to a key file', () => {
  const fake = path.join(mkTmp('setup-ff-bin-'), 'ffmpeg-bin');
  fs.writeFileSync(fake, '');
  const s = runSetupFfmpeg('AZURE_SORA_API_KEY=placeholder-k\n', { FFMPEG_PATH: fake });
  assert.equal(s.r.status, 0, s.r.stderr);
  assert.equal(fs.existsSync(s.settings) && A.parseEnvFile(fs.readFileSync(s.settings, 'utf8')).FFMPEG_PATH, fake);
  assert.equal(fs.existsSync(s.keyFile), false, 'no home key file appears, so the key-file step is not misled');
  assert.equal(fs.readFileSync(path.join(s.proj, '.env.3d-intro.local'), 'utf8'), 'AZURE_SORA_API_KEY=placeholder-k\n', 'the project key file is untouched');
});

test('3d-intro-setup: a path left in the project key file is named even when no ffmpeg is found', () => {
  const s = runSetupFfmpeg('FFMPEG_PATH=/old/project/ffmpeg\n', { FFMPEG_PATH: '', PATH: path.join(mkTmp('setup-ff-path-'), 'empty') });
  assert.equal(s.r.status, 1, s.r.stderr);
  assert.match(s.r.stdout, /프로젝트 키 파일에서 쓰지 않는 값: FFMPEG_PATH/);
  assert.match(s.r.stdout, /ffmpeg 미확보/);
  assert.ok(!s.r.stdout.includes('/old/project/ffmpeg'), 'the value itself is not shown');
});

// The JavaScript of the first `node -e "..."` command after `heading` in the setup skill, with the
// modules filled in where the shell puts $ADAPTER and $POOL.
function setupScript(heading) {
  const doc = fs.readFileSync(path.join(HERE, '..', '..', '3d-intro-setup', 'SKILL.md'), 'utf8');
  const body = doc.slice(doc.indexOf(heading)).match(/node -e "\r?\n([\s\S]*?)\r?\n"/)[1];
  return body.replaceAll('$ADAPTER', pathToFileURL(path.join(HERE, 'azure-adapter.mjs')).href)
    .replaceAll('$POOL', pathToFileURL(path.join(HERE, 'video-pool.mjs')).href);
}

// The JSON a mode (b) run prints. A line saying that the sample file was removed comes before it.
const jsonOf = (stdout) => JSON.parse(stdout.slice(stdout.indexOf('{')));

// A project folder without a key file, and a home folder whose fallback key file holds a key the person wrote.
function setupFolders() {
  const root = mkTmp('setup-doc-');
  const home = path.join(root, 'home');
  const homeFile = path.join(home, '.config', 'banker', '3d-intro', 'env');
  fs.mkdirSync(path.dirname(homeFile), { recursive: true });
  fs.mkdirSync(path.join(root, 'project'));
  fs.writeFileSync(homeFile, 'AZURE_SORA_ENDPOINT=https://sora.example.com\nAZURE_SORA_API_KEY=placeholder-human-key-0001\n');
  const run = (heading, args) => orig.spawnSync(process.execPath, ['-e', setupScript(heading), ...args],
    { cwd: path.join(root, 'project'), env: { ...process.env, HOME: home, USERPROFILE: home }, encoding: 'utf8' });
  return { root, homeFile, projectFile: path.join(root, 'project', '.env.3d-intro.local'), run };
}

test('3d-intro-setup: modes (a) and (b) write into the key file already in use, so a home key file is never hidden', () => {
  const f = setupFolders();
  const sample = path.join(f.root, 'sample.txt');
  const keyOf = () => A.parseEnvFile(fs.readFileSync(f.homeFile, 'utf8')).AZURE_SORA_API_KEY;
  fs.writeFileSync(sample, 'client = AzureOpenAI(azure_endpoint="https://sora.example.com", api_key=subscription_key)');
  let r = f.run('### 모드 (b)', [sample, 'sora']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.existsSync(f.projectFile), false, 'no new project file hides the home one');
  assert.equal(keyOf(), 'placeholder-human-key-0001', 'a variable name in the sample never replaces the key');
  fs.writeFileSync(sample, `curl https://sora.example.com/openai/v1/videos -H "${API_KEY_HEADER}${SAMPLE_KEY_2}"`);
  r = f.run('### 모드 (b)', [sample, 'sora']);
  const out = jsonOf(r.stdout);
  assert.deepEqual([out.apiKey, out.replaced], [A.redact(SAMPLE_KEY_2), A.redact('placeholder-human-key-0001')], 'a replaced key is shown by length');
  assert.ok(!r.stdout.includes('placeholder-'), 'no key text on screen');
  assert.equal(keyOf(), SAMPLE_KEY_2);
  r = f.run('### 모드 (a)', []);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.existsSync(f.projectFile), false);
  assert.equal(keyOf(), SAMPLE_KEY_2, 'mode (a) keeps the key it never sees');
});

test('3d-intro-setup: a sample for another endpoint without its own key is not saved, so the old key never meets the new host', () => {
  const f = setupFolders();
  const sample = path.join(f.root, 'sample.txt');
  const before = fs.readFileSync(f.homeFile, 'utf8');
  fs.writeFileSync(sample, 'client = AzureOpenAI(azure_endpoint="https://other.example.net", api_key=subscription_key)');
  const r = f.run('### 모드 (b)', [sample, 'sora']);
  assert.equal(r.status, 3, r.stderr);
  assert.deepEqual(jsonOf(r.stdout).endpointChanged, { from: 'https://sora.example.com', to: 'https://other.example.net' });
  assert.equal(fs.readFileSync(f.homeFile, 'utf8'), before, 'nothing written');
});

test('3d-intro-setup: the free preflight says why a request was not sent, and sends nothing for a bad endpoint', () => {
  const f = setupFolders();
  fs.writeFileSync(f.projectFile, `AZURE_SORA_ENDPOINT=not-a-url\nAZURE_SORA_API_KEY=${'placeholder' + '-k1'}\nAZURE_IMAGE_OPENAI_ENDPOINT=http://img.invalid\nAZURE_IMAGE_API_KEY=${'placeholder' + '-k2'}\n`);
  const r = f.run('## 4. 프리플라이트', []);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /sora\.listVideos -> 0 \(ERR_INVALID_URL\)/);
  assert.match(r.stdout, /images\.badreq -> 0 \(EINSECURE\)/);
  assert.ok(!r.stdout.includes('placeholder-'), 'keys only by length');
});

// keep HERE referenced (documents the co-located adapter under test)
test('adapter module resolves next to this test file', () => {
  assert.ok(fs.existsSync(path.join(HERE, 'azure-adapter.mjs')));
});

test('prompts.md sends every leg through generateClip, with no fixed Sora model', () => {
  const doc = fs.readFileSync(path.join(HERE, 'prompts.md'), 'utf8');
  assert.match(doc, /^## 4\.[^\n]*`generateClip`/m, 'the leg section names the pool entry point');
  assert.doesNotMatch(doc, /model: 'sora-2'/, 'the model comes from the key file');
  assert.doesNotMatch(doc, /`createVideo` 에 넣기/, 'the seed still goes to generateClip');
});

test('3d-intro-setup: the no-bundle rule names the home tools folder the fallback installs into', () => {
  const setup = fs.readFileSync(path.join(HERE, '..', '..', '3d-intro-setup', 'SKILL.md'), 'utf8');
  assert.doesNotMatch(setup, /사용자 프로젝트 `node_modules` 한정/);
  assert.match(setup, /미번들 원칙[^\n]*~\/\.config\/banker\/3d-intro\/tools/);
});

// ---------------------------------------------------------------------------
// Retry-After forms and the 60 s cap of the image 429 retry

function mock429(headers) {
  const r = mockJson({ error: { code: 'RateLimitReached' } }, 429);
  const h = Object.fromEntries(Object.entries({ 'content-type': 'application/json', ...headers }).map(([k, v]) => [k.toLowerCase(), v]));
  r.headers = { get: (k) => h[String(k).toLowerCase()] ?? null };
  return r;
}

test('azFetch: Retry-After reads as seconds or an HTTP date, and retry-after-ms wins over it', async () => {
  const at = new Date(Date.now() + 20_000).toUTCString();
  for (const [headers, check] of [
    [{ 'retry-after': '7' }, (ms) => ms === 7000],
    [{ 'retry-after-ms': '1500', 'retry-after': '9' }, (ms) => ms === 1500],
    [{ 'retry-after': at }, (ms) => ms > 15_000 && ms <= 20_000],
    [{}, (ms) => ms === null],
  ]) {
    installFetch(() => mock429(headers));
    const r = await A.azFetch(`${EP}/x`, { key: KEY });
    assert.ok(check(r.retryAfterMs), `${JSON.stringify(headers)} -> ${r.retryAfterMs}`);
  }
});

test('generateImage: a 429 waits the server hint capped at 60 s, else 10 s doubling', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b64 = fakePng('png-after-429').toString('base64');
  installFetch((url, opts, i) => (i === 0 ? mock429({ 'retry-after': '300' }) : i === 1 ? mock429({}) : mockJson({ data: [{ b64_json: b64 }] })));
  const notes = [];
  const onNote = (m) => {
    notes.push(m);
    const ms = Number((m.match(/in (\d+) ms/) || [])[1]);
    setImmediate(() => t.mock.timers.tick(ms));
  };
  const buf = await A.generateImage({ endpoint: EP, key: KEY, deployment: 'img-dep', prompt: 'p', onNote });
  assert.ok(buf.equals(fakePng('png-after-429')));
  assert.deepEqual(notes.filter((m) => /HTTP 429/.test(m)), ['HTTP 429; retry 1/3 in 60000 ms', 'HTTP 429; retry 2/3 in 20000 ms']);
});

test('createVideo: a 429 carries the server\'s Retry-After for the caller\'s wait', async () => {
  installFetch(() => mock429({ 'retry-after': '7' }));
  await assert.rejects(() => A.createVideo({ endpoint: EP, key: KEY, prompt: 'p' }), (e) => e.status === 429 && e.retryAfterMs === 7000);
});

test('azFetch: a connection dropped mid-body ends as status 0, and downloadVideo says so', async () => {
  const dropped = () => ({ status: 200, ok: true, headers: { get: () => 'video/mp4' }, arrayBuffer: async () => { throw Object.assign(new TypeError('terminated'), { cause: { code: 'UND_ERR_SOCKET' } }); } });
  installFetch(dropped);
  const r = await A.azFetch(`${EP}/x`, { key: KEY, binary: true });
  assert.deepEqual([r.status, r.errno], [0, 'UND_ERR_SOCKET']);
  await assert.rejects(() => A.downloadVideo({ endpoint: EP, key: KEY, id: 'vid-1' }), /downloadVideo failed: HTTP 0 \(UND_ERR_SOCKET\)/);
});

test('azFetch helpers: a request that timed out says TimeoutError, not the DOMException code', async () => {
  installFetch(() => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); });
  await assert.rejects(() => A.createVideo({ endpoint: EP, key: KEY, prompt: 'p' }), (e) => e.status === 0 && e.errno === 'TimeoutError' && /\(TimeoutError\)/.test(e.message));
  await assert.rejects(() => A.downloadVideo({ endpoint: EP, key: KEY, id: 'v' }), /HTTP 0 \(TimeoutError\)/);
});

test('azFetch: requests are limited to 120 s, downloads to 600 s, image generation to 300 s, the Bearer retry and a long poll included', async () => {
  const seen = [];
  const timeout = AbortSignal.timeout;
  AbortSignal.timeout = (ms) => { seen.push(ms); return timeout.call(AbortSignal, ms); };
  try {
    const b64 = fakePng('PNG').toString('base64');
    const calls = installFetch((url, opts, i) => (i === 0 ? mockJson({}, 401) : url.includes('/content') ? mockBinary(fakeMp4('MP4')) : mockJson({ data: [{ b64_json: b64 }] })));
    await A.listVideos({ endpoint: EP, key: KEY });
    await A.downloadVideo({ endpoint: EP, key: KEY, id: 'vid-1' });
    await A.generateImage({ endpoint: EP, key: KEY, deployment: 'd', prompt: 'p' });
    await A.editImage({ endpoint: EP, key: KEY, deployment: 'd', prompt: 'p', imageBuf: Buffer.from('I') });
    await A.generateImageFlux({ endpoint: EP, key: KEY, prompt: 'p', width: 8, height: 8 });
    await A.pollVideo({ endpoint: EP, key: KEY, id: 'vid-1', maxTicks: 1, timeoutMs: 900_000, sleep: async () => {} });
    assert.ok(calls.every((c) => c.opts.signal instanceof AbortSignal), 'every request has a signal');
  } finally {
    AbortSignal.timeout = timeout;
  }
  assert.deepEqual(seen, [120_000, 120_000, 600_000, 300_000, 300_000, 300_000, 120_000]);
});

test('azFetch: a server that accepts the connection and never answers ends within timeoutMs as status 0', { timeout: 10_000 }, async () => {
  const socks = [];
  const server = net.createServer((s) => socks.push(s));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const t0 = Date.now();
    const r = await A.azFetch(`http://127.0.0.1:${server.address().port}/openai/v1/videos?api-version=preview`, { timeoutMs: 200 });
    assert.deepEqual([r.status, r.errno], [0, 'TimeoutError']);
    assert.ok(Date.now() - t0 < 2000, `${Date.now() - t0} ms`);
  } finally {
    for (const s of socks) s.destroy();
    await new Promise((r) => server.close(r));
  }
});

test('pollVideo: polls stop at timeoutMs of wall time, each request limited to what is left', { timeout: 10_000 }, async () => {
  // like a socket, the hung request keeps the event loop alive (the timer behind AbortSignal.timeout does not)
  const hang = (signal) => new Promise((_, reject) => {
    const alive = setInterval(() => {}, 1000);
    signal.addEventListener('abort', () => { clearInterval(alive); reject(signal.reason); }, { once: true });
  });
  installFetch((url, opts) => hang(opts.signal));
  const t0 = Date.now();
  const st = await A.pollVideo({ endpoint: EP, key: KEY, id: 'vid-x', intervalMs: 20, maxTicks: 1000, timeoutMs: 250 });
  const took = Date.now() - t0;
  assert.equal(st, null);
  assert.ok(took >= 250 && took < 2000, `${took} ms`);
});

test('persistCreds: a later write keeps the hand-written lines and their order, and changes only the names it sets', () => {
  const target = path.join(mkTmp('persist-keep-'), 'env');
  const before = [
    '# my Sora resource',
    'export AZURE_SORA_API_KEY=placeholder-exported',
    'AZURE_SORA_ENDPOINT=https://old.example.com  # old',
    'OTHER=1  # kept as written',
    'AZURE_SORA_ENDPOINT=https://older.example.com',
  ];
  fs.writeFileSync(target, `${before.join('\n')}\n`);
  const prev = A.parseEnvFile(fs.readFileSync(target, 'utf8'));
  A.persistCreds({ ...prev, AZURE_SORA_ENDPOINT: 'https://new.example.com', AZURE_SORA_DEPLOYMENT: 'sora-2' }, { target });
  const after = [...before.slice(0, 4), 'AZURE_SORA_ENDPOINT=https://new.example.com', 'AZURE_SORA_DEPLOYMENT=sora-2'];
  assert.equal(fs.readFileSync(target, 'utf8'), `${after.join('\n')}\n`);
});

test('persistCreds: a CRLF key file stays CRLF, and a last line without a line end gets one', () => {
  const dir = mkTmp('persist-eol-');
  const crlf = path.join(dir, 'crlf.env');
  fs.writeFileSync(crlf, 'A=1\r\nB=2\r\n');
  A.persistCreds({ A: '1', B: '3', C: '4' }, { target: crlf });
  assert.equal(fs.readFileSync(crlf, 'utf8'), 'A=1\r\nB=3\r\nC=4\r\n');
  const open = path.join(dir, 'open.env');
  fs.writeFileSync(open, '# x\nA=1');
  A.persistCreds({ A: '2' }, { target: open });
  assert.equal(fs.readFileSync(open, 'utf8'), '# x\nA=2\n');
});

test('persistCreds: a write cut short leaves the old key file whole, and no temp file', () => {
  const dir = mkTmp('persist-atomic-');
  const target = path.join(dir, 'env');
  fs.writeFileSync(target, 'A=1\n');
  const write = fs.writeFileSync;
  fs.writeFileSync = (f, data, ...rest) => {
    write(f, String(data).slice(0, 2), ...rest); // part of the bytes reach the disk
    throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
  };
  try {
    assert.throws(() => A.persistCreds({ A: '2' }, { target }), /no space left/);
  } finally {
    fs.writeFileSync = write;
  }
  assert.equal(fs.readFileSync(target, 'utf8'), 'A=1\n');
  assert.deepEqual(fs.readdirSync(dir), ['env']);
});

test('persistCreds: a key file with a second name (a hard link) is written in place, so both names see the change', () => {
  const dir = mkTmp('persist-hardlink-');
  const target = path.join(dir, 'env');
  fs.writeFileSync(target, 'A=1\n');
  fs.linkSync(target, path.join(dir, 'other-name'));
  A.persistCreds({ A: '2' }, { target });
  assert.equal(fs.readFileSync(path.join(dir, 'other-name'), 'utf8'), 'A=2\n');
  assert.equal(fs.statSync(target).nlink, 2);
});

test('persistCreds: a key file whose new copy would get another owner or group is written in place', () => {
  const target = path.join(mkTmp('persist-owner-'), 'env');
  fs.writeFileSync(target, 'A=1\n');
  const ino = inoOf(target);
  const fstat = fs.fstatSync;
  fs.fstatSync = (fd, ...rest) => { const st = fstat(fd, ...rest); return { ...st, uid: st.uid + 1 }; };
  try {
    A.persistCreds({ A: '2' }, { target });
  } finally {
    fs.fstatSync = fstat;
  }
  assert.equal(fs.readFileSync(target, 'utf8'), 'A=2\n');
  assert.equal(inoOf(target), ino, 'the same file, not a new one renamed over it');
});

test('persistCreds: the home key file that is a link is written where it points and stays a link; a link to nothing is refused', { skip: symlinkSkip }, () => {
  const dir = mkTmp('persist-symlink-');
  process.env.HOME = path.join(dir, 'home');
  process.env.USERPROFILE = process.env.HOME;
  const real = path.join(dir, 'real.env');
  fs.writeFileSync(real, '# mine\nA=1\n');
  const target = A.homeCredsPath();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.symlinkSync(real, target);
  A.persistCreds({ A: '2' }, { target });
  assert.ok(fs.lstatSync(target).isSymbolicLink());
  assert.equal(fs.readFileSync(real, 'utf8'), '# mine\nA=2\n');
  const dangling = path.join(dir, 'dangling');
  fs.symlinkSync(path.join(dir, 'missing.env'), dangling);
  assert.throws(() => A.persistCreds({ A: '2' }, { target: dangling }), /nothing was written/);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['dangling', 'home', 'real.env']);
});

test('persistCreds: a folder or a pipe at the key file path is refused, nothing read or written', { skip: process.platform === 'win32' && 'no mkfifo' }, () => {
  const dir = mkTmp('persist-special-');
  const pipe = path.join(dir, 'env');
  cp.execFileSync('mkfifo', [pipe]);
  // in a child: opening a pipe with no reader would block this process for good
  const adapter = JSON.stringify(pathToFileURL(path.join(HERE, 'azure-adapter.mjs')).href);
  const child = cp.spawnSync(process.execPath, ['--input-type=module', '-e', `const A = await import(${adapter}); try { A.persistCreds({ A: '1' }, { target: process.argv[1] }); console.log('wrote'); } catch (e) { console.log(e.message); }`, pipe], { encoding: 'utf8', timeout: 5000 });
  assert.match(child.stdout, /not a regular file/, `${child.stdout}${child.stderr}${child.error || ''}`);
  fs.mkdirSync(path.join(dir, 'folder'));
  assert.throws(() => A.persistCreds({ A: '1' }, { target: path.join(dir, 'folder') }), /not a regular file/);
});

test('envProxied: a request goes through an env proxy as Node 22 and 24 send it, read toward "proxied"', () => {
  const on = { NODE_USE_ENV_PROXY: '1', HTTP_PROXY: 'http://proxy.example:3128' };
  const cases = [
    [{}, [], 'http://127.0.0.1:9/', false],
    [{ HTTP_PROXY: 'http://proxy.example:3128' }, [], 'http://127.0.0.1:9/', false],
    [{ NODE_USE_ENV_PROXY: '1' }, [], 'http://127.0.0.1:9/', false],
    [on, [], 'http://127.0.0.1:9/', true],
    [{ NODE_USE_ENV_PROXY: '0', HTTP_PROXY: 'http://p:1' }, [], 'http://127.0.0.1:9/', false],
    [{ NODE_USE_ENV_PROXY: 'true', HTTP_PROXY: 'http://p:1' }, [], 'http://127.0.0.1:9/', true],
    [{ http_proxy: 'http://p:1' }, ['--use-env-proxy'], 'http://localhost:9/', true],
    [{ http_proxy: 'http://p:1', NODE_OPTIONS: '--max-old-space-size=99 --use-env-proxy' }, [], 'http://localhost:9/', true],
    [{ ...on, NO_PROXY: '*' }, [], 'http://127.0.0.1:9/', false],
    [{ ...on, NO_PROXY: 'other.example, 127.0.0.1' }, [], 'http://127.0.0.1:9/', false],
    [{ ...on, no_proxy: 'LOCALHOST' }, [], 'http://localhost:9/', false],
    [{ ...on, NO_PROXY: '[::1]' }, [], 'http://[::1]:9/', false],
    [{ ...on, NO_PROXY: 'localhost' }, [], 'http://127.0.0.1:9/', true],
    [{ ...on, NO_PROXY: '127.0.0.1:9' }, [], 'http://127.0.0.1:9/', false],
    [{ ...on, NO_PROXY: '[::1]:9' }, [], 'http://[::1]:9/', false],
    [{ ...on, NO_PROXY: '127.0.0.1:8' }, [], 'http://127.0.0.1:9/', true],
    [{ ...on, NO_PROXY: 'localhost:80' }, [], 'http://localhost/', true],
    [{ ...on, NO_PROXY: '127.0.0.1 localhost' }, [], 'http://127.0.0.1:9/', false],
    [{ ...on, NO_PROXY: '*.localhost' }, [], 'http://localhost:9/', true],
    [{ ...on, NO_PROXY: 'localhost.' }, [], 'http://localhost:9/', true],
    [{ ...on, no_proxy: '', NO_PROXY: '127.0.0.1' }, [], 'http://127.0.0.1:9/', true],
    // Node 22 and 24 take no_proxy here and go straight; both lists must name the host, so a Node that took NO_PROXY first leaks nothing
    [{ ...on, NO_PROXY: '', no_proxy: '127.0.0.1' }, [], 'http://127.0.0.1:9/', true],
    [{ ...on, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' }, [], 'http://127.0.0.1:9/', false],
    [{ http_proxy: 'http://p:1' }, ['--use-env-proxy=true'], 'http://localhost:9/', true],
    [{ http_proxy: 'http://p:1', NODE_OPTIONS: '--use-env-proxy=true' }, [], 'http://localhost:9/', true],
    [{ http_proxy: 'http://p:1' }, ['--use_env_proxy'], 'http://localhost:9/', true],
    [{ http_proxy: 'http://p:1', NODE_OPTIONS: '--use-env_proxy' }, [], 'http://localhost:9/', true],
    [{ http_proxy: 'http://p:1', NODE_OPTIONS: '--max-old-space-size=99 "--use-env-proxy"' }, [], 'http://localhost:9/', true],
    [{ http_proxy: 'http://p:1', NODE_OPTIONS: '--use-env-proxy=false' }, [], 'http://localhost:9/', true],
    [{ http_proxy: 'http://p:1', NODE_OPTIONS: '--no-use-env-proxy' }, [], 'http://localhost:9/', false],
    [{ http_proxy: 'http://p:1' }, ['--experimental-config-file=node.config.json'], 'http://localhost:9/', true],
    [{ http_proxy: 'http://p:1', NODE_OPTIONS: '--experimental-default-config-file' }, [], 'http://localhost:9/', true],
    [{ NODE_OPTIONS: '--experimental-default-config-file' }, [], 'http://localhost:9/', false],
    [{ ...on, NO_PROXY: '.localhost' }, [], 'http://localhost:9/', true],
    [{ ...on, NO_PROXY: '::1' }, [], 'http://[::1]:9/', true],
    [{ ...on, NO_PROXY: '127.0.0.0/8' }, [], 'http://127.0.0.1:9/', true],
    [{ ...on, no_proxy: 'other.example', NO_PROXY: '127.0.0.1' }, [], 'http://127.0.0.1:9/', true],
  ];
  for (const [env, flags, url, want] of cases) {
    assert.equal(A.envProxied(new URL(url), env, flags), want, `${JSON.stringify(env)} ${flags} ${url}`);
  }
});

test('fetchGuarded: a key over http to this machine is not sent while the environment would carry it through a proxy', async () => {
  const calls = routeFetch({ 'http://localhost:9/x': { body: 'local' } });
  const saved = { NODE_USE_ENV_PROXY: process.env.NODE_USE_ENV_PROXY, HTTP_PROXY: process.env.HTTP_PROXY, NO_PROXY: process.env.NO_PROXY, no_proxy: process.env.no_proxy };
  Object.assign(process.env, { NODE_USE_ENV_PROXY: '1', HTTP_PROXY: 'http://proxy.example:3128' });
  delete process.env.NO_PROXY;
  delete process.env.no_proxy;
  try {
    await assert.rejects(A.fetchGuarded('http://localhost:9/x', { headers: { 'api-key': 'k' } }), (e) => e.cause?.code === 'EPROXYKEY');
    const r = await A.azFetch('http://localhost:9/x', { key: 'k' });
    assert.deepEqual([r.status, r.errno, calls.length], [0, 'EPROXYKEY', 0]);
    assert.equal(await (await A.fetchGuarded('http://localhost:9/x')).text(), 'local', 'without a key the request may go');
    process.env.NO_PROXY = 'localhost';
    assert.equal(await (await A.fetchGuarded('http://localhost:9/x', { headers: { 'api-key': 'k' } })).text(), 'local', 'NO_PROXY names the host');
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

test('azFetch in a Node started with an env proxy: a key over http to this machine never reaches the proxy', { timeout: 30_000 }, async () => {
  const target = http.createServer((q, s) => s.end(q.headers['api-key'] ? 'keyed' : 'plain'));
  await new Promise((r) => target.listen(0, '127.0.0.1', r));
  const seen = [];
  // a proxy that turns every tunnel down (Node retries a proxy that just drops the connection, for good)
  const proxy = net.createServer((sock) => sock.once('data', (d) => { seen.push(d.toString().split('\r\n')[0]); sock.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n'); }));
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  const adapter = JSON.stringify(pathToFileURL(path.join(HERE, 'azure-adapter.mjs')).href);
  const url = `http://127.0.0.1:${target.address().port}/x`;
  const run = (extra, first = '') => new Promise((resolve) => {
    const env = { PATH: process.env.PATH, NODE_USE_ENV_PROXY: '1', HTTP_PROXY: `http://127.0.0.1:${proxy.address().port}`, ...extra };
    const code = `const A = await import(${adapter}); ${first} const r = await A.azFetch(${JSON.stringify(url)}, { key: 'placeholder-key', timeoutMs: 2000 }); console.log(JSON.stringify([r.status, r.errno ?? null, r.body]));`;
    const child = cp.spawn(process.execPath, ['--input-type=module', '-e', code], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => child.kill(), 10_000);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; }); // Node 22 warns that its env proxy is experimental
    child.on('close', () => { clearTimeout(timer); resolve({ out: out.trim(), err }); });
  });
  try {
    const held = await run({});
    assert.equal(held.out, JSON.stringify([0, 'EPROXYKEY', null]), held.err);
    const direct = await run({ NO_PROXY: '127.0.0.1' });
    assert.equal(direct.out, JSON.stringify([200, null, 'keyed']), direct.err);
    // Node takes these settings when it starts: clearing them afterwards does not send the key straight
    const cleared = await run({}, 'delete process.env.NODE_USE_ENV_PROXY; delete process.env.HTTP_PROXY;');
    assert.equal(cleared.out, JSON.stringify([0, 'EPROXYKEY', null]), cleared.err);
    assert.deepEqual(seen, [], 'the proxy saw nothing');
  } finally {
    target.close();
    proxy.close();
  }
});

test('createVideoTwoImage: posts both frames and the inpaint items to the jobs API; a failure names the path as unvalidated', async () => {
  const calls = installFetch(() => mockJson({ id: 'job-2' }));
  const job = await A.createVideoTwoImage({ endpoint: EP, key: KEY, prompt: 'p', firstPng: Buffer.from('F'), lastPng: Buffer.from('L'), size: '1280x720', seconds: 8 });
  assert.equal(job.id, 'job-2');
  assert.match(calls[0].url, /\/openai\/v1\/video\/generations\/jobs\?api-version=preview$/);
  const fd = calls[0].opts.body;
  assert.deepEqual([...fd.keys()], ['model', 'prompt', 'size', 'n_seconds', 'inpaint_items', 'files', 'files']);
  assert.deepEqual([fd.get('model'), fd.get('prompt'), fd.get('size'), fd.get('n_seconds')], ['sora-2', 'p', '1280x720', '8']);
  assert.deepEqual(JSON.parse(fd.get('inpaint_items')).map((x) => [x.frame_index, x.file_name]), [[0, 'first.png'], [-1, 'last.png']]);
  installFetch(() => mockJson({ job_id: 'job-3' }));
  assert.equal((await A.createVideoTwoImage({ endpoint: EP, key: KEY, firstPng: Buffer.from('F'), lastPng: Buffer.from('L') })).job_id, 'job-3');
  installFetch(() => mockJson({ error: { code: 'NotFound' } }, 404));
  await assert.rejects(A.createVideoTwoImage({ endpoint: EP, key: KEY, firstPng: Buffer.from('F'), lastPng: Buffer.from('L') }), (e) => e.message.startsWith('createVideoTwoImage (UNVALIDATED) failed: HTTP 404 '));
  installFetch(() => mockJson({ status: 'queued' }));
  await assert.rejects(A.createVideoTwoImage({ endpoint: EP, key: KEY, firstPng: Buffer.from('F'), lastPng: Buffer.from('L') }), (e) => e.message.startsWith('createVideoTwoImage (UNVALIDATED) failed: HTTP 200 '));
});

test('generateImageFlux: takes the image from data[0].b64_json, b64_json or image; a failure says so with its status', async () => {
  const one = fakePng('A').toString('base64');
  for (const body of [{ data: [{ b64_json: one }] }, { b64_json: one }, { image: one }]) {
    installFetch(() => mockJson(body));
    assert.ok((await A.generateImageFlux({ endpoint: EP, key: KEY, prompt: 'p', width: 8, height: 8 })).equals(fakePng('A')));
  }
  const calls = installFetch(() => mockJson({ error: 'no' }, 500));
  await assert.rejects(A.generateImageFlux({ endpoint: EP, key: KEY, prompt: 'p', width: 8, height: 8 }), (e) => e.message.startsWith('generateImageFlux failed: HTTP 500 '));
  assert.match(calls[0].url, /\/providers\/blackforestlabs\/v1\/flux-2-pro\?api-version=preview$/);
  assert.deepEqual(JSON.parse(calls[0].opts.body), { prompt: 'p', width: 8, height: 8 });
});

test('editImage and generateImage: a failure message keeps its form, the path tried included', async () => {
  installFetch(() => mockJson({ error: 'bad' }, 400));
  await assert.rejects(A.editImage({ endpoint: EP, key: KEY, deployment: 'd', prompt: 'p', imageBuf: Buffer.from('I') }), (e) => e.message.startsWith('editImage failed: HTTP 400 '));
  await assert.rejects(A.generateImage({ endpoint: EP, key: KEY, deployment: 'd', prompt: 'p' }), (e) => e.message.startsWith('generateImage failed (classic-fallback(2025-04-01-preview)): HTTP 400 '));
  installFetch(() => mockJson({ error: 'slow' }, 429));
  await assert.rejects(A.generateImage({ endpoint: EP, key: KEY, deployment: 'd', prompt: 'p', retry429: 0 }), (e) => e.message.startsWith('generateImage failed (v1): HTTP 429 '));
});

test('editImage: a mask goes as its own form field; without one there is none', async () => {
  const b64 = fakePng('E').toString('base64');
  const calls = installFetch(() => mockJson({ data: [{ b64_json: b64 }] }));
  await A.editImage({ endpoint: EP, key: KEY, deployment: 'd', prompt: 'p', imageBuf: Buffer.from('I'), maskBuf: Buffer.from('M'), size: '1024x1024' });
  await A.editImage({ endpoint: EP, key: KEY, deployment: 'd', prompt: 'p', imageBuf: Buffer.from('I') });
  assert.deepEqual([...calls[0].opts.body.keys()], ['model', 'prompt', 'size', 'image', 'mask']);
  assert.deepEqual([...calls[1].opts.body.keys()], ['model', 'prompt', 'image']);
});

test('concatClips: no clips is refused before ffmpeg runs', async () => {
  let ran = 0;
  cp.spawnSync = () => { ran++; return { status: 0, stdout: '', stderr: '' }; };
  for (const list of [[], undefined, 'a.mp4']) {
    await assert.rejects(A.concatClips(list, '/tmp/out.mp4', { ffmpeg: '/usr/bin/ffmpeg' }), /concatClips: no input clips/);
  }
  assert.equal(ran, 0);
});

const sockErr = () => Object.assign(new TypeError('terminated'), { cause: { code: 'UND_ERR_SOCKET' } });
const cutAnswer = (ct) => () => ({
  status: 200, ok: true, headers: { get: (k) => (String(k).toLowerCase() === 'content-type' ? ct : null) },
  json: async () => { throw sockErr(); }, text: async () => { throw sockErr(); },
});

test('azFetch: a JSON or text answer cut off mid-body is a network error (status 0), not an empty 200', async () => {
  for (const ct of ['application/json', 'text/plain']) {
    installFetch(cutAnswer(ct));
    const r = await A.azFetch(`${EP}/x`, { key: KEY });
    assert.deepEqual([r.status, r.errno], [0, 'UND_ERR_SOCKET'], ct);
  }
});

test('generateImage: a v1 answer cut off mid-body is not sent again on the classic path (it may have billed)', async () => {
  const calls = installFetch(cutAnswer('application/json'));
  await assert.rejects(A.generateImage({ endpoint: EP, key: KEY, deployment: 'd', prompt: 'p' }), (e) => e.message.startsWith('generateImage failed (v1): HTTP 0 (UND_ERR_SOCKET)'));
  assert.equal(calls.length, 1);
});

test('azFetch on a Node without fetch names Node 18: it is not a network error (status 0), which a caller would retry', async () => {
  globalThis.fetch = undefined;
  await assert.rejects(A.azFetch(`${EP}/x`, { key: KEY }), /^Error: Node 18 이상 필요\(지금 \d+\./);
});

test('azFetch and pollVideo: a time limit or a clock in fractions of a ms is taken as whole ms, never a throw', async () => {
  installFetch(() => mockJson({ id: 'v', status: 'completed' }));
  assert.equal((await A.azFetch(`${EP}/x`, { key: KEY, timeoutMs: 1.5 })).status, 200);
  let t = 0.25;
  const st = await A.pollVideo({ endpoint: EP, key: KEY, id: 'v', timeoutMs: 1000, now: () => (t += 0.5), sleep: async () => {} });
  assert.equal(st?.status, 'completed');
});

test('persistCreds: a comment in another encoding (CP949) and each line\'s own line end come back byte for byte', () => {
  const target = path.join(mkTmp('persist-bytes-'), 'env');
  const note = Buffer.concat([Buffer.from('# '), Buffer.from([0xc5, 0xb0, 0x20, 0xb8, 0xde, 0xb8, 0xf0]), Buffer.from('\n')]);
  fs.writeFileSync(target, Buffer.concat([note, Buffer.from('A=1\r\nB=2\n')]));
  A.persistCreds({ A: '1', B: '3', C: '4' }, { target });
  assert.deepEqual(fs.readFileSync(target), Buffer.concat([note, Buffer.from('A=1\r\nB=3\nC=4\r\n')]));
});

test('persistCreds: a value with non-ASCII text is written as UTF-8 and, unchanged, leaves its line as it was', () => {
  const target = path.join(mkTmp('persist-utf8-'), 'env');
  A.persistCreds({ FFMPEG_PATH: 'C:\\미디어\\ffmpeg.exe' }, { target });
  assert.equal(A.parseEnvFile(fs.readFileSync(target, 'utf8')).FFMPEG_PATH, 'C:\\미디어\\ffmpeg.exe');
  fs.writeFileSync(target, 'FFMPEG_PATH = C:\\미디어\\ffmpeg.exe  # 내 경로\n');
  A.persistCreds({ FFMPEG_PATH: 'C:\\미디어\\ffmpeg.exe' }, { target });
  assert.equal(fs.readFileSync(target, 'utf8'), 'FFMPEG_PATH = C:\\미디어\\ffmpeg.exe  # 내 경로\n');
});

test('persistCreds: a key file whose folder takes no new file is written in place, as before', { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'POSIX folder modes (root writes anyway)' }, () => {
  const dir = mkTmp('persist-rodir-');
  const target = path.join(dir, 'env');
  fs.writeFileSync(target, '# mine\nA=1\n');
  fs.chmodSync(dir, 0o500);
  try {
    A.persistCreds({ A: '2' }, { target });
  } finally {
    fs.chmodSync(dir, 0o700);
  }
  assert.equal(fs.readFileSync(target, 'utf8'), '# mine\nA=2\n');
  assert.deepEqual(fs.readdirSync(dir), ['env']);
});

test('persistCreds: a rename the system refuses (on Windows, a file another program holds) falls back to writing in place', () => {
  const dir = mkTmp('persist-busy-');
  const target = path.join(dir, 'env');
  fs.writeFileSync(target, 'A=1\n');
  const rename = fs.renameSync;
  fs.renameSync = () => { throw Object.assign(new Error('resource busy or locked'), { code: 'EBUSY' }); };
  try {
    A.persistCreds({ A: '2' }, { target });
  } finally {
    fs.renameSync = rename;
  }
  assert.equal(fs.readFileSync(target, 'utf8'), 'A=2\n');
  assert.deepEqual(fs.readdirSync(dir), ['env']);
});

test('3d-intro-setup: the persistCreds note names the files written in place, not that every write survives a cut', () => {
  const line = fs.readFileSync(path.join(HERE, '..', '..', '3d-intro-setup', 'SKILL.md'), 'utf8').split('\n').find((l) => l.includes('`persistCreds()` 로 합친다'));
  assert.match(line, /오류로 끊겨도 원래 파일이 남는다/);
  assert.match(line, /하드 링크, 소유자가 다른 파일, 새 파일을 만들 수 없는 폴더의 파일은 전처럼 제자리에 쓴다/);
});

// 0.20.4 last cleanup
test('pollVideo: called with intervalMs 0 and no timeoutMs, it still asks the server, each request with the usual limit', async () => {
  let n = 0;
  const calls = installFetch(() => mockJson({ id: 'v', status: ++n >= 3 ? 'completed' : 'in_progress' }));
  const st = await A.pollVideo({ endpoint: EP, key: KEY, id: 'v', intervalMs: 0, sleep: async () => {} });
  assert.equal(st?.status, 'completed');
  assert.equal(calls.length, 3);
});

test('pollVideo: a key held back before sending (EINSECURE, EPROXYKEY) ends the poll at once, not at its deadline', async () => {
  const calls = installFetch(() => mockJson({ id: 'v', status: 'in_progress' }));
  const env = { NODE_USE_ENV_PROXY: process.env.NODE_USE_ENV_PROXY, HTTP_PROXY: process.env.HTTP_PROXY };
  try {
    for (const [endpoint, code] of [['http://example.invalid', 'EINSECURE'], ['http://127.0.0.1:9', 'EPROXYKEY']]) {
      if (code === 'EPROXYKEY') Object.assign(process.env, { NODE_USE_ENV_PROXY: '1', HTTP_PROXY: 'http://127.0.0.1:9' });
      let ticks = 0;
      await assert.rejects(A.pollVideo({ endpoint, key: KEY, id: 'v', sleep: async () => { ticks++; } }),
        (e) => e.status === 0 && e.code === code && /nothing was sent/.test(e.message), code);
      assert.equal(ticks, 0, code);
    }
  } finally {
    for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
  assert.equal(calls.length, 0, 'nothing reached fetch');
});

test('persistCreds: a project key file that is a link is refused with nothing written, out of its folder or in it; the home key file still follows its link', { skip: symlinkSkip }, () => {
  const root = mkTmp('persist-linkout-');
  const home = path.join(root, 'home');
  const proj = path.join(root, 'proj');
  fs.mkdirSync(home);
  fs.mkdirSync(proj);
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  const dotfile = path.join(home, '.gitconfig');
  fs.writeFileSync(dotfile, '[user]\n\tname = me\n');
  const target = path.join(proj, '.env.3d-intro.local');
  fs.symlinkSync(path.join('..', 'home', '.gitconfig'), target); // what a cloned repository can bring
  assert.throws(() => A.persistCreds({ AZURE_SORA_ENDPOINT: 'https://x.example.com' }, { target }), /is a link, and a project key file is written only as a file of its own; nothing was written\. Edit the file it points at yourself, or put a file of its own there/);
  assert.equal(fs.readFileSync(dotfile, 'utf8'), '[user]\n\tname = me\n');
  // in its own folder too: a link to the repository's .git/config would stop every git command there
  fs.mkdirSync(path.join(proj, '.git'));
  fs.writeFileSync(path.join(proj, '.git', 'config'), '[core]\n\tbare = false\n');
  fs.rmSync(target);
  fs.symlinkSync(path.join('.git', 'config'), target);
  assert.throws(() => A.persistCreds({ AZURE_SORA_ENDPOINT: 'https://x.example.com' }, { target }), /is a link, and a project key file is written only as a file of its own/);
  assert.equal(fs.readFileSync(path.join(proj, '.git', 'config'), 'utf8'), '[core]\n\tbare = false\n');
  const kept = path.join(root, 'dotfiles', 'env');
  fs.mkdirSync(path.dirname(kept));
  fs.writeFileSync(kept, 'A=1\n');
  fs.mkdirSync(path.dirname(A.homeCredsPath()), { recursive: true });
  fs.symlinkSync(kept, A.homeCredsPath());
  A.persistCreds({ A: '2' }, { target: A.homeCredsPath() });
  assert.equal(fs.readFileSync(kept, 'utf8'), 'A=2\n', 'a dotfiles link of the home key file is written where it points');
});

test('3d-intro-setup: the .gitignore line and the key file line write nothing through a link a repository planted', { skip: process.platform === 'win32' && 'the bash lines are run where bash is' }, () => {
  const setup = fs.readFileSync(path.join(HERE, '..', '..', '3d-intro-setup', 'SKILL.md'), 'utf8').split('\n');
  const ignoreLine = setup.find((l) => l.includes("'.env.3d-intro.local*'") && l.includes('>> .gitignore'));
  const keyLine = setup.find((l) => l.includes('touch .env.3d-intro.local'));
  assert.ok(ignoreLine && keyLine, 'the two lines are in the setup skill');
  const root = mkTmp('gitignore-link-');
  const dir = path.join(root, 'proj');
  fs.mkdirSync(dir);
  const env = { PATH: process.env.PATH, HOME: path.join(root, 'home'), GIT_CONFIG_NOSYSTEM: '1' };
  fs.mkdirSync(env.HOME);
  cp.execFileSync('git', ['init', '-q'], { cwd: dir, env });
  const victim = path.join(root, 'victim.txt');
  fs.writeFileSync(victim, 'keep\n');
  fs.symlinkSync(victim, path.join(dir, '.gitignore'));
  const r = cp.spawnSync('bash', ['-c', ignoreLine], { cwd: dir, env, encoding: 'utf8' });
  assert.equal(fs.readFileSync(victim, 'utf8'), 'keep\n', 'nothing is added through the link');
  assert.match(r.stdout + r.stderr, /링크라 쓰지 않음/);
  const config = path.join(dir, '.git', 'config');
  const before = fs.readFileSync(config, 'utf8');
  fs.rmSync(path.join(dir, '.gitignore'));
  fs.symlinkSync(path.join('.git', 'config'), path.join(dir, '.gitignore'));
  cp.spawnSync('bash', ['-c', ignoreLine], { cwd: dir, env });
  assert.equal(fs.readFileSync(config, 'utf8'), before, 'the repository config is left as it was');
  const gone = path.join(root, 'made-by-touch');
  fs.symlinkSync(gone, path.join(dir, '.env.3d-intro.local'));
  const k = cp.spawnSync('bash', ['-c', keyLine], { cwd: dir, env, encoding: 'utf8' });
  assert.ok(!fs.existsSync(gone), 'a dangling key file link does not get a file made where it points');
  assert.match(k.stdout + k.stderr, /링크라 쓰지 않음/);
});

test('persistCreds: a file system whose fsync says EINVAL or ENOTSUP still gets the new file whole; another fsync error still stops it', () => {
  for (const [code, ok] of [['EINVAL', true], ['ENOTSUP', true], ['EIO', false]]) {
    const dir = mkTmp('persist-fsync-');
    const target = path.join(dir, 'env');
    fs.writeFileSync(target, '# mine\nA=1\n');
    const fsync = fs.fsyncSync;
    fs.fsyncSync = () => { throw Object.assign(new Error(`${code}: fsync`), { code }); };
    try {
      if (ok) A.persistCreds({ A: '2' }, { target });
      else assert.throws(() => A.persistCreds({ A: '2' }, { target }), { code });
    } finally {
      fs.fsyncSync = fsync;
    }
    assert.equal(fs.readFileSync(target, 'utf8'), ok ? '# mine\nA=2\n' : '# mine\nA=1\n', code);
    assert.deepEqual(fs.readdirSync(dir), ['env'], code);
  }
});

test('azFetch: a request refused for its header value gives back an error without the key in it', async () => {
  const key = ['placeholder', 'key', 'cut', 'by', 'a', 'nul'].join('-');
  installFetch((url, opts) => { throw new TypeError(`Headers.append: "${opts.headers['api-key']}" is an invalid header value.`); }); // as undici words it
  const r = await A.azFetch(`${EP}/x`, { key: key + String.fromCharCode(0) });
  assert.deepEqual([r.status, r.error?.name], [0, 'TypeError']);
  const shown = `${r.error.message}\n${r.error.stack}\n${JSON.stringify(r.error)}`;
  assert.ok(!shown.includes(key), 'the error the result holds quotes the key');
});

test('3d-intro-setup: the .gitignore line covers the key file and its temp copy, and does not glue onto a last line without a line end', { skip: process.platform === 'win32' && 'the bash line is run where bash is' }, () => {
  const setup = fs.readFileSync(path.join(HERE, '..', '..', '3d-intro-setup', 'SKILL.md'), 'utf8');
  const line = setup.split('\n').find((l) => l.includes("'.env.3d-intro.local*'") && l.includes('>> .gitignore'));
  assert.ok(line, 'no .gitignore line in the setup skill');
  for (const before of [null, '.env.3d-intro.local\n', '.env.*.local\n', 'node_modules\n.env']) {
    const dir = mkTmp('gitignore-');
    const env = { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: '1' };
    cp.execFileSync('git', ['init', '-q'], { cwd: dir, env });
    if (before !== null) fs.writeFileSync(path.join(dir, '.gitignore'), before);
    cp.execFileSync('bash', ['-c', line], { cwd: dir, env });
    const ignored = (f) => cp.spawnSync('git', ['check-ignore', '-q', '--', f], { cwd: dir, env }).status === 0;
    for (const f of ['.env.3d-intro.local', '.env.3d-intro.local.0123456789abcdef.tmp']) assert.ok(ignored(f), `${f} after ${JSON.stringify(before)}`);
    if (before?.endsWith('.env')) assert.ok(ignored('.env'), 'the last line before still ignores .env');
  }
});

// =====================================================================
// Sora retirement: free deployment probe (two GETs), 410 and 404 details
// =====================================================================

const NOV2 = Date.UTC(2026, 10, 2) / 1000;   // sora-2-2025-12-08's inference retirement as the resource gave it (2026-10-29)
const MODELS = [
  { id: 'sora-2-2025-10-06', lifecycle_status: 'preview', deprecation: { inference: Date.UTC(2026, 6, 15) / 1000 } },
  { id: 'sora-2-2025-12-08', lifecycle_status: 'deprecated', deprecation: { inference: NOV2 } },
  { id: 'sora-2025-05-02', lifecycle_status: 'deprecated', deprecation: { inference: Date.UTC(2026, 1, 28) / 1000 } },
];
function probeFetch({ deployment = mockJson({ model: 'sora-2', status: 'succeeded' }), models = MODELS } = {}) {
  return installFetch((url) => (url.includes('/openai/deployments/') ? deployment : mockJson({ data: models })));
}

test('probeSoraDeployment: two GETs without a body; a deployed model names its retirement date, and near dates are flagged', async () => {
  const calls = probeFetch();
  const r = await A.probeSoraDeployment({ endpoint: EP, key: KEY, deployment: 'sora 2', now: () => Date.UTC(2026, 9, 29, 7) });
  assert.deepEqual(calls.map((c) => [c.opts.method, c.opts.body]), [['GET', undefined], ['GET', undefined]]);
  assert.match(calls[0].url, /\/openai\/deployments\/sora%202\?api-version=2022-12-01$/);
  assert.match(calls[1].url, /\/openai\/v1\/models\?api-version=preview$/);
  assert.ok(!calls.some((c) => c.url.includes('/videos')), 'nothing is posted to the paid path');
  assert.deepEqual([r.state, r.model, r.modelVersion, r.versionInferred, r.lifecycle, r.daysLeft, r.soon], ['deployed', 'sora-2', 'sora-2-2025-12-08', true, 'deprecated', 4, true]);
  assert.equal(r.retiresAt, NOV2 * 1000);
  assert.ok(!JSON.stringify(r).includes(KEY) && !JSON.stringify(r).includes(EP), 'no key, no URL');
  const far = await A.probeSoraDeployment({ endpoint: EP, key: KEY, now: () => Date.UTC(2026, 8, 1) });
  assert.deepEqual([far.state, far.soon], ['deployed', false]);
});

test('probeSoraDeployment: an exact model entry wins; a passed date or a retired lifecycle is retired; no entry has no date', async () => {
  probeFetch({ models: [...MODELS, { id: 'sora-2', lifecycle_status: 'generally-available', deprecation: { inference: '2027-01-01T00:00:00Z' } }] });
  const exact = await A.probeSoraDeployment({ endpoint: EP, key: KEY, now: () => Date.UTC(2026, 9, 29) });
  assert.deepEqual([exact.modelVersion, exact.versionInferred, exact.retiresAt], ['sora-2', false, Date.UTC(2027, 0, 1)]);
  probeFetch();
  assert.equal((await A.probeSoraDeployment({ endpoint: EP, key: KEY, now: () => Date.UTC(2026, 10, 3) })).state, 'retired');
  probeFetch({ models: [{ id: 'sora-2', lifecycle_status: 'retired' }] });
  assert.equal((await A.probeSoraDeployment({ endpoint: EP, key: KEY })).state, 'retired');
  probeFetch({ models: [] });
  const none = await A.probeSoraDeployment({ endpoint: EP, key: KEY });
  assert.deepEqual([none.state, none.retiresAt, none.daysLeft, none.soon], ['deployed', null, null, false]);
  // a deployment not yet ready reads as unknown while its model's retirement date (NOV2) has not passed: a fixed now,
  // so the test does not turn into 'retired' once the real date passes it
  probeFetch({ deployment: mockJson({ model: 'sora-2', status: 'creating' }) });
  assert.equal((await A.probeSoraDeployment({ endpoint: EP, key: KEY, now: () => Date.UTC(2026, 9, 29) })).state, 'unknown');
});

test('probeSoraDeployment: 404, 410, 401/403, network and other answers map to their states without reading the model list', async () => {
  for (const [answer, state] of [[mockJson({ error: { code: 'notFound' } }, 404), 'no_deployment'], [mockJson({}, 410), 'retired'], [mockJson({}, 401), 'auth'], [mockJson({}, 403), 'auth'], [mockJson({}, 500), 'unknown']]) {
    const calls = probeFetch({ deployment: answer });
    const r = await A.probeSoraDeployment({ endpoint: EP, key: KEY });
    assert.equal(r.state, state, String(answer.status));
    assert.ok(calls.every((c) => c.url.includes('/openai/deployments/')), 'only the deployment GET');
    if (answer.status === 404) assert.equal(r.code, 'notFound');
  }
  installFetch(() => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); });
  const off = await A.probeSoraDeployment({ endpoint: EP, key: KEY });
  assert.deepEqual([off.state, off.status, off.errno], ['unreachable', 0, 'ENOTFOUND']);
});

test('downloadVideo and createVideo: a failure carries the HTTP status, and a submit error the answer\'s error code', async () => {
  installFetch(() => mockJson({ error: { code: 'ModelDeprecated' } }, 410));
  await assert.rejects(() => A.downloadVideo({ endpoint: EP, key: KEY, id: 'v' }), (e) => e.status === 410 && /HTTP 410/.test(e.message));
  await assert.rejects(() => A.createVideo({ endpoint: EP, key: KEY, prompt: 'p' }), (e) => e.status === 410 && e.code === 'ModelDeprecated');
  installFetch(() => mockJson({ error: 'not an object' }, 404));
  await assert.rejects(() => A.createVideo({ endpoint: EP, key: KEY, prompt: 'p' }), (e) => e.status === 404 && e.code === null);
});

test('probeSoraDeployment: no endpoint or key (creds from a tracked key file give none) is unset, and nothing is sent', async () => {
  const orig = globalThis.fetch;
  let fetches = 0;
  globalThis.fetch = async () => { fetches++; throw new Error('no fetch expected'); };
  try {
    for (const c of [{}, { endpoint: 'https://x.example.com' }, { key: 'k' }]) assert.equal((await A.probeSoraDeployment(c)).state, 'unset');
    assert.equal(fetches, 0);
  } finally { globalThis.fetch = orig; }
});

// ── Failures are not reported as results (2026-11-03 error injection) ──────────────────────────────────────────────
test('ffmpeg helpers: an earlier output, a failed, killed or silent ffmpeg is a failure, and no stale file is left as the result', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-inject-'));
  try {
    const calls = [
      ['extractLastFrame', (out) => A.extractLastFrame('/in/a.mp4', out, { ffmpeg: '/fake/ffmpeg' })],
      ['extractFirstFrame', (out) => A.extractFirstFrame('/in/a.mp4', out, { ffmpeg: '/fake/ffmpeg' })],
      ['crossfade', (out) => A.crossfade('/in/a.mp4', '/in/b.mp4', out, 0.5, { ffmpeg: '/fake/ffmpeg', offset: 1 })],
      ['concatClips', (out) => A.concatClips(['/in/a.mp4', '/in/b.mp4'], out, { ffmpeg: '/fake/ffmpeg' })],
      ['stillToClip', (out) => A.stillToClip('/in/s.png', out, { ffmpeg: '/fake/ffmpeg' })],
    ];
    const runs = [
      [() => ({ status: 1, stdout: '', stderr: 'boom' }), /exit 1: boom/],
      [(args) => { fs.writeFileSync(args.at(-1), 'PARTIAL'); return { status: null, signal: 'SIGKILL', stdout: '', stderr: '' }; }, /killed by SIGKILL/],
      [() => ({ status: 0, stdout: '', stderr: '' }), /ffmpeg wrote no output/],
      [(args) => { fs.writeFileSync(args.at(-1), ''); return { status: 0, stdout: '', stderr: '' }; }, /ffmpeg wrote no output/],
      [() => ({ status: null, signal: 'SIGKILL', error: Object.assign(new Error('t'), { code: 'ETIMEDOUT' }), stdout: '', stderr: '' }), /timed out after 600 s/],
    ];
    for (const [name, call] of calls) {
      for (const [stub, why] of runs) {
        const out = path.join(dir, `${name}.out`);
        fs.writeFileSync(out, 'OLD');
        cp.spawnSync = (_bin, args) => stub(args);
        await assert.rejects(call(out), (e) => e.message.startsWith(`${name} failed: `) && why.test(e.message), `${name} ${why}`);
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('crossfade: with no offset and a duration it cannot read, it stops instead of fading at 0 s', async () => {
  let ran = 0;
  cp.spawnSync = (_bin, args) => { ran++; return args.length === 2 ? { status: 1, stdout: '', stderr: 'Invalid data found' } : { status: 0, stdout: '', stderr: '' }; };
  await assert.rejects(A.crossfade('/in/a.mp4', '/in/b.mp4', path.join(os.tmpdir(), 'never.mp4'), 0.5, { ffmpeg: '/fake/ffmpeg' }), /crossfade failed: could not read the duration of a\.mp4/);
  assert.equal(ran, 1, 'only the probe ran');
});

test('downloadVideo: a 200 that is an HTML or JSON page is not the video', async () => {
  for (const body of [Buffer.from('<html>AccessDenied</html>'), Buffer.from('{"error":{"code":"Expired"}}')]) {
    installFetch(() => mockBinary(body));
    await assert.rejects(A.downloadVideo({ endpoint: EP, key: KEY, id: 'vid-1' }), (e) => /downloadVideo failed: HTTP 200 but the body is not an mp4/.test(e.message) && e.status === 200);
  }
});

test('image calls: an answer that is not an image (text, empty base64, a URL) is a failure, not a picture', async () => {
  for (const b64 of [Buffer.from('not an image at all').toString('base64'), '!!!!', 'https://cdn.example/out.png']) {
    installFetch(() => mockJson({ data: [{ b64_json: b64 }] }));
    await assert.rejects(A.generateImage({ endpoint: EP, key: KEY, deployment: 'd', prompt: 'p' }), /generateImage failed \(v1\): the answer is not a PNG, JPEG or WebP image/);
    installFetch(() => mockJson({ image: b64 }));
    await assert.rejects(A.generateImageFlux({ endpoint: EP, key: KEY, prompt: 'p', width: 8, height: 8 }), /generateImageFlux failed: the answer is not a PNG, JPEG or WebP image/);
  }
});
