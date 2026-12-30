/**
 * playwright-node: whether this Node may load a playwright package. Playwright calls process.exit(1) when a Node older
 * than its own `engines` loads it (1.64 asks for Node 20), which ends the tool that loaded it with nothing to catch and no
 * report. So the package.json is read before the package is loaded. The source of truth is
 * skills/3d-intro-build/references/playwright-node.mjs; the other skills hold byte-identical copies (scripts/sync-adapter.js).
 *
 *   nodeNeeded(entry)  entry: a file of the package. { version, need } when the package asks for a newer Node than this
 *                      one, else null (also when it does not say).
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const parts = (v) => v.split('.').map((n) => parseInt(n, 10));

export function nodeNeeded(entry) {
  let dir = dirname(entry);
  while (!existsSync(join(dir, 'package.json')) && dir !== dirname(dir)) dir = dirname(dir);
  try {
    const { version, engines } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    const need = /^\s*>=\s*(\d+(?:\.\d+)*)/.exec(engines.node)[1];
    const have = parts(process.versions.node);
    const short = parts(need).map((n, i) => n - have[i]).find((d) => d !== 0);
    return short > 0 ? { version, need } : null;
  } catch {
    return null;
  }
}
