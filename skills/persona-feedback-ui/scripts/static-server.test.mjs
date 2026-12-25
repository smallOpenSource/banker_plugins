// static-server.test.mjs: what the local server answers, and what it must not hand out. No browser.
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { REFUSED_PORTS, listen, serve } from './lib/static-server.mjs';

const ask = (server, path, { headers = {}, method = 'GET' } = {}) => new Promise((resolve, reject) => {
  const req = request({ host: '127.0.0.1', port: server.port, path, method, headers, agent: false }, (res) => {
    let body = '';
    res.on('data', (d) => { body += d; }).on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body, ...(res.headers.location ? { location: res.headers.location } : {}) }));
  });
  req.on('error', reject).end();
});

describe('static server', () => {
  let dir, files, memory;
  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'pf-server-'));
    mkdirSync(join(dir, 'site', 'img'), { recursive: true });
    writeFileSync(join(dir, 'secret.json'), '{"secret":1}');
    writeFileSync(join(dir, 'site', 'mock.html'), '<p>original</p>');
    writeFileSync(join(dir, 'site', 'a.css'), 'p{}');
    files = await serve({ root: join(dir, 'site'), start: 'mock.html' });
    memory = await serve({ root: join(dir, 'site'), start: 'mock.html', html: '<p>variant</p>' });
  });
  after(async () => { await files.close(); await memory.close(); rmSync(dir, { recursive: true, force: true }); });

  test('the start HTML answers /, its own name and a path that has no file', async () => {
    for (const path of ['/', '/mock.html', '/detail/7', '/detail?x=1']) {
      const r = await ask(files, path);
      assert.deepEqual([r.status, r.type, r.body], [200, 'text/html; charset=utf-8', '<p>original</p>'], path);
    }
  });
  test('a document in memory replaces the start file and keeps the files beside it', async () => {
    for (const path of ['/', '/mock.html', '/detail']) assert.equal((await ask(memory, path)).body, '<p>variant</p>');
    assert.deepEqual(await ask(memory, '/a.css'), { status: 200, type: 'text/css; charset=utf-8', body: 'p{}' });
  });
  test('a lost asset is 404, not the start HTML', async () => {
    for (const dest of ['image', 'script', 'style', 'empty']) assert.equal((await ask(files, '/img/gone.png', { headers: { 'sec-fetch-dest': dest } })).status, 404, dest);
    assert.equal((await ask(files, '/gone', { headers: { 'sec-fetch-dest': 'document' } })).status, 200);
  });
  test('nothing outside the folder is handed out', async () => {
    for (const path of ['/../secret.json', '/%2e%2e/secret.json', '/..%2fsecret.json', '/..%5csecret.json', '/img/../../secret.json']) assert.doesNotMatch((await ask(files, path)).body, /secret/, path);
    assert.equal((await ask(files, '/%E0%A4%A')).status, 400);
  });
  test('another host name and other methods are refused', async () => {
    assert.equal((await ask(files, '/', { headers: { host: `mock.example:${files.port}` } })).status, 403);
    assert.equal((await ask(files, '/', { method: 'POST' })).status, 405);
  });
  test('a file of single-mockup: the address of one of its pages leads to that page, as when the file is opened by itself', async () => {
    const paged = (...pages) => serve({ html: `<script type="application/json" id="mock-config">${JSON.stringify({ entry: pages[0], pages: Object.fromEntries(pages.map((p) => [p, {}])) })}</script>` });
    const flat = await paged('index.html', 'detail.html', 'a b.html'), deep = await paged('index.html', 'detail.html', 'sub/index.html', 'sub/a b.html');
    const at = async (s, path, headers = {}) => { const r = await ask(s, path, { headers }); return [r.status, r.location]; }, on = (page) => ({ referer: `${deep.url}?__mp=${page}` });
    try {
      assert.deepEqual([flat.url, deep.url].map((u) => new URL(u).pathname), ['/', '/_pf/']);
      for (const [path, to] of [['/detail.html', '/?__mp=detail.html'], ['/detail.html?id=2&x=%26', '/?id=2&x=%26&__mp=detail.html'], ['/detail.html?id=1&__mp=index.html', '/?id=1&__mp=detail.html'], ['/a%20b.html', '/?__mp=a%20b.html']]) assert.deepEqual(await at(flat, path), [302, to], path);
      for (const path of ['/', '/?id=2', '/?id=2&__mp=detail.html', '/orders/7']) assert.deepEqual(await at(flat, path), [200, undefined], path);
      assert.deepEqual(await at(flat, '/detail.html', { 'sec-fetch-dest': 'empty' }), [404, undefined]);
      // both folders have an index.html: the browser makes these addresses of index.html, ../index.html, / and sub/ in the page
      for (const [path, page, to] of [['/_pf/index.html', 'sub/a b.html', 'sub/index.html'], ['/index.html', 'sub/a b.html', 'index.html'], ['/', 'sub/a b.html', null], ['/_pf/sub/', 'index.html', 'sub/index.html'], ['/sub/', 'sub/index.html', 'sub/index.html'], ['/_pf/detail.html', 'index.html', 'detail.html']]) {
        assert.deepEqual(await at(deep, path, on(page)), [302, to ? `/_pf/?__mp=${to}` : '/_pf/'], `${path} on ${page}`);
      }
      assert.deepEqual([await at(deep, '/?id=2'), await at(deep, '/_pf/?id=2'), await at(deep, '/_pf/detail.html')], [[302, '/_pf/?id=2'], [200, undefined], [302, '/_pf/?__mp=detail.html']]);
    } finally { await flat.close(); await deep.close(); }
    const broken = await serve({ html: '<script id="mock-config">{</script>' });
    try { assert.equal((await ask(broken, '/detail.html')).status, 200); } finally { await broken.close(); }
  });
  test('without a folder only the document is served', async () => {
    const s = await serve({ html: '<p>only</p>' });
    try {
      assert.equal((await ask(s, '/a.css', { headers: { 'sec-fetch-dest': 'style' } })).status, 404);
      assert.equal((await ask(s, '/a.css')).body, '<p>only</p>');
    } finally { await s.close(); }
    await assert.rejects(ask(s, '/'), /ECONNREFUSED/);
  });
  test('a port that browsers refuse is given back and another is taken, any other port is kept', async (t) => {
    // the system hands out these ports here, one for each listen(0)
    const real = Server.prototype.listen, hand = async (ports) => {
      const given = [];
      Server.prototype.listen = function (port, ...rest) { given.push(port === 0 && ports.length ? ports.shift() : port); return real.call(this, given.at(-1), ...rest); };
      try { return { given, server: await serve({ html: '<p>a</p>' }) }; } finally { Server.prototype.listen = real; }
    };
    const canListen = (port) => new Promise((resolve) => { const s = createServer().once('error', () => resolve(false)); real.call(s, port, '127.0.0.1', () => s.close(() => resolve(true))); });
    const refused = [];
    for (const port of REFUSED_PORTS) if (refused.length < 2 && await canListen(port)) refused.push(port);
    const plain = createServer();
    await listen(plain);
    const { port } = plain.address();
    await new Promise((r) => plain.close(r));

    const other = await hand([...refused]);
    t.after(() => other.server.close());
    assert.deepEqual([other.given, REFUSED_PORTS.has(other.server.port)], [[...refused, 0], false]);
    assert.equal((await ask(other.server, '/')).body, '<p>a</p>');
    assert.ok(await canListen(refused[0]), 'the refused port is free again');
    const same = await hand([port]);
    t.after(() => same.server.close());
    assert.deepEqual([same.given, same.server.port], [[port], port]);
  });
  test('a start file that is not there stops with a message', async () => {
    await assert.rejects(serve({ root: dir, start: 'none.html' }), /시작 HTML 을 찾지 못함/);
  });
  test('a server left open does not keep a command that has stopped from ending', () => {
    const code = `import { serve } from ${JSON.stringify(new URL('./lib/static-server.mjs', import.meta.url).href)}; await serve({ html: '<p>a</p>' }); process.exitCode = 2;`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: 20000 });
    assert.deepEqual([r.status, r.signal, r.stderr], [2, null, '']);
  });
});
