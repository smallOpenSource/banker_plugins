// site.mjs - 로컬 폴더의 게임을 127.0.0.1 로 내주는 서버. wasm 형식과 COOP, COEP 헤더를 붙임
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.woff2': 'font/woff2' };

const inside = (root, file) => { const rel = path.relative(root, file); return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel); };
/** 주소가 가리키는 폴더 안의 파일. 링크를 따라가 폴더 밖이 되는 것은 없는 것으로 봄 */
export function fileOf(root, url) {
  let name;
  try { name = decodeURIComponent(new URL(url, 'http://x').pathname); } catch { return null; }
  const file = path.join(root, name.endsWith('/') ? name + 'index.html' : name);
  return inside(root, file) && fs.existsSync(file) && fs.statSync(file).isFile() && inside(fs.realpathSync(root), fs.realpathSync(file)) ? file : null;
}
/** 열 것을 정함. 주소면 그대로, 폴더나 HTML 파일이면 서버를 띄움. { url, close } */
export async function serveGame(target) {
  if (/^https?:\/\//i.test(target)) return { url: target, close: () => {} };
  const root = fs.statSync(target).isDirectory() ? target : path.dirname(target), page = root === target ? '' : encodeURIComponent(path.basename(target));
  const server = http.createServer((req, res) => {
    const file = fileOf(root, req.url);
    const head = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless', 'Cache-Control': 'no-store' };
    if (!file) { res.writeHead(404, head).end(); return; }
    res.writeHead(200, { ...head, 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  });
  await new Promise((done, fail) => server.once('error', fail).listen(0, '127.0.0.1', done));
  return { url: 'http://127.0.0.1:' + server.address().port + '/' + page, close: () => { server.close(); server.closeAllConnections?.(); } };
}
