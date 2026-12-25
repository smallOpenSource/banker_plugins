// The attached hyparquet copy must be the published 1.35.3: a fingerprint over every file, taken after turning CRLF
// into LF, so a clone with core.autocrlf=true gives the same value.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const VENDOR_DIR = fileURLToPath(new URL('../../vendor/hyparquet/', import.meta.url));
export const VENDOR_SHA256 = '2763a00e75578a74c8bd0f0c225baacfbaa582e28586f6d46e6ff8c30bd93ea3';

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isDirectory()) yield* walk(path);
    else yield path;
  }
}

export function vendorSha256(dir = VENDOR_DIR) {
  const lines = [...walk(dir)].map((path) => {
    const text = readFileSync(path, 'latin1').replaceAll('\r\n', '\n');
    return `${relative(dir, path).split(sep).join('/')} ${createHash('sha256').update(text, 'latin1').digest('hex')}\n`;
  }).sort();
  return createHash('sha256').update(lines.join('')).digest('hex');
}

export const vendorIntact = (dir) => vendorSha256(dir) === VENDOR_SHA256;
