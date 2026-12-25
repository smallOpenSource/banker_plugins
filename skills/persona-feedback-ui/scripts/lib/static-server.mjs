// static-server.mjs: serves one HTML document on 127.0.0.1 at a random port. Files are read only, never written.
//   const s = await serve({ html });              a document held in memory, nothing else is served
//   const s = await serve({ root, start });       <root>/<start> and the files beside it
//   const s = await serve({ root, html });        a document held in memory with the files of a folder
//   ... s.url ...  await s.close();
// Each document gets its own server, so a page may use '/', any path and storage as its own.
// A path without a file answers with the start HTML (a mock may route by path). A missing image, script, style or
// fetch answers 404, so a lost asset is seen as an error and not as HTML.
// A file that single-mockup made holds several pages and opens the others by itself, but only from a file: address. Here
// the address of such a page answers with the address that the file uses for it.
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, isAbsolute, join, relative, sep } from 'node:path';
import { PfError } from './run-state.mjs';

const TYPES = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.wasm': 'application/wasm' };

/**
 * Ports that browsers refuse to open (the port list of the fetch standard, from 1024 on). The system may hand one of
 * them to listen(0): on some PCs its range starts at 1024.
 */
export const REFUSED_PORTS = new Set([1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);
/** Listens on 127.0.0.1 at a random port that a browser opens. */
export async function listen(server) {
  for (;;) {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    if (!REFUSED_PORTS.has(server.address().port)) return;
    await new Promise((resolve) => server.close(resolve));
  }
}

/** The file of a URL path inside root, or null: outside the folder (also through a link), a folder, or not there. */
function fileOf(root, path) {
  if (!root || path.includes('\0')) return null;
  try {
    const base = realpathSync(root), file = realpathSync(join(base, path)), rel = relative(base, file);
    return rel && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel) && statSync(file).isFile() ? file : null;
  } catch { return null; }
}

const STEP = '_pf/';
/**
 * How a file of single-mockup finds its pages here: { home, addressOf(url, referer) }, or null for another document. The
 * document stands at `home`, as deep as the deepest page, so that the browser does not lose the `../` of an address.
 * addressOf gives the address of the page that `url` means on the page of `referer`, or null.
 */
function pagesIn(document) {
  const config = /<script\b[^>]*\bid="mock-config"[^>]*>([^<]*)<\/script>/.exec(document)?.[1];
  let pages, entry;
  try { ({ pages, entry } = JSON.parse(config)); } catch { return null; }
  const names = Object.keys(pages ?? {}), depth = Math.max(0, ...names.map((n) => n.split('/').length - 1)), home = `/${STEP.repeat(depth)}`;
  const pageOf = (referer) => { try { return new URL(referer).searchParams.get('__mp') ?? entry; } catch { return entry; } };
  const addressOf = (url, referer) => {
    const [path, query = ''] = url.split('?');
    if (path === home) return null;
    if (path === '/') return home + url.slice(1);
    let rest = decodeURIComponent(path).slice(1), up = depth;
    while (rest.startsWith(STEP)) { rest = rest.slice(STEP.length); up--; }
    const folders = String(pageOf(referer)).split('/').slice(0, -1), name = [...folders.slice(0, Math.max(0, folders.length - up)), rest].join('/').replace(/(^|\/)$/, '$1index.html');
    if (!names.includes(name)) return null;
    return `${home}?${[...query.split('&').filter((v) => v && !/^__mp(=|$)/.test(v)), `__mp=${encodeURIComponent(name).replaceAll('%2F', '/')}`].join('&')}`;
  };
  return { home, addressOf };
}

const pathOf = (url) => { try { return decodeURIComponent(url.split(/[?#]/)[0]); } catch { return null; } };
/** Why a request gets no answer, as [status, text], or null. */
function refusalOf({ method, url, headers }, host) {
  // another name for this address would let a web page of the user's own browser read the document
  if (headers.host !== host) return [403, 'wrong host'];
  if (method !== 'GET' && method !== 'HEAD') return [405, 'GET only'];
  return pathOf(url) === null ? [400, 'bad path'] : null;
}
/** Whether a request is for a document. Browsers name what a request is for; other clients send no such header. */
const isPage = ({ headers }) => ['document', 'iframe', 'frame'].includes(headers['sec-fetch-dest'] ?? 'document');

export async function serve({ root = null, start = null, html = null }) {
  let document = html;
  if (document === null) {
    const file = fileOf(root, start ?? '');
    if (!file) throw new PfError(`시작 HTML 을 찾지 못함: ${start}`, 2);
    document = readFileSync(file);
  }
  const pages = pagesIn(document.toString('utf8'));
  let host = '';
  const server = createServer((req, res) => {
    const reply = (status, type, body) => {
      res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'content-length': Buffer.byteLength(body) });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    const plain = (status, text) => reply(status, 'text/plain; charset=utf-8', text), refused = refusalOf(req, host);
    if (refused) return plain(...refused);
    const path = pathOf(req.url), file = ['/', `/${start}`].includes(path) ? null : fileOf(root, path);
    if (file) return reply(200, TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', readFileSync(file));
    if (path === '/favicon.ico') { res.writeHead(204); return res.end(); }
    if (path !== '/' && !isPage(req)) return plain(404, 'not found');
    const moved = pages?.addressOf(req.url, req.headers.referer);
    if (moved) { res.writeHead(302, { location: moved, 'cache-control': 'no-store' }); return res.end(); }
    return reply(200, TYPES['.html'], document);
  });
  await listen(server);
  server.unref(); // a browser that breaks down before the caller can close this must not leave the command running
  host = `127.0.0.1:${server.address().port}`;
  return {
    url: `http://${host}${pages?.home ?? '/'}`, port: server.address().port,
    close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }),
  };
}
