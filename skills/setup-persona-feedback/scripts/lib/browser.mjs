// The browser of the UI skill, used here only to see that one is there. It is never started.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SKILLS = fileURLToPath(new URL('../../../', import.meta.url));

/** The UI skill's cdp.mjs under either install name (Codex copies skills as banker-<name>), or null. */
export async function loadDriver(skills = SKILLS) {
  const file = ['persona-feedback-ui', 'banker-persona-feedback-ui'].map((d) => join(skills, d, 'scripts', 'cdp.mjs')).find((f) => existsSync(f));
  return file ? import(pathToFileURL(file).href) : null;
}

/** Whether this PC has a font with Hangul. null when nothing can tell. Only Linux may come without one. */
export function hasHangulFont({ platform = process.platform, env = process.env } = {}) {
  if (platform !== 'linux') return true;
  const r = spawnSync('fc-list', [':charset=ac00', 'file'], { encoding: 'utf8', env });
  return r.status === 0 ? r.stdout.trim() !== '' : null;
}
