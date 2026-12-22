/*
 * Runs the claude CLI for bin/banker.js and reads back what it did.
 *
 *  - findClaude: the absolute path of claude on PATH. On Windows the npm install of Claude Code is claude.cmd, which
 *    Node starts only through cmd.exe; the native install is claude.exe.
 *  - runClaude: starts it. A .cmd or .bat goes through System32's cmd.exe with every word quoted; a word cmd.exe would
 *    read itself (% ! ^ & | < >, a line break) makes the run fail with the reason instead of changing the command.
 *  - marketplaceFrom, marketplaceKnown, installedScopes: Claude Code's own records, so a marketplace that was there
 *    already, or an uninstall with nothing to undo, is told from a step that failed.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { claudeConfigDir } from './retired-plugins.mjs';
import { readRegular } from './telemetry-config.mjs';

export function findClaude(env = process.env, platform = process.platform) {
  const exts = platform === 'win32' ? ['.exe', '.cmd', '.bat'] : [''];
  const dirs = (env.PATH || env.Path || '').split(path.delimiter).map((d) => d.replace(/^"(.*)"$/, '$1')).filter(Boolean);
  for (const d of dirs) {
    for (const e of exts) {
      const file = path.resolve(d, `claude${e}`);
      try {
        fs.accessSync(file, fs.constants.X_OK);
        if (fs.statSync(file).isFile()) return file;
      } catch { /* keep looking */ }
    }
  }
  return '';
}

// What cmd.exe reads even inside quotes or can bare. As in skills/ralph-qa/references/seat-spawn.mjs.
const cmdReads = (w) => /[%!^&|<>\r\n\0]/.test(w) || (/[()]/.test(w) && w.includes('"'));
const quoteWord = (w) => `"${w.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;

// { file, args, verbatim } to start, or { why }.
export function claudeCommand(exe, args, env = process.env) {
  if (!/\.(?:cmd|bat)$/i.test(exe)) return { file: exe, args, verbatim: false };
  const words = [exe, ...args];
  const bad = words.find(cmdReads);
  if (bad !== undefined) return { why: `cmd.exe would read a character in ${JSON.stringify(bad)}` };
  const root = env.SystemRoot || env.SYSTEMROOT || 'C:\\Windows';
  return { file: path.win32.join(root, 'System32', 'cmd.exe'), args: ['/d', '/v:off', '/s', '/c', `"${words.map(quoteWord).join(' ')}"`], verbatim: true };
}

// { ok, why }: why is '' on success, else a short reason.
export function runClaude(exe, args, opts = {}) {
  const c = claudeCommand(exe, args);
  if (c.why) return { ok: false, why: c.why };
  const r = spawnSync(c.file, c.args, { stdio: 'inherit', windowsHide: true, ...opts, windowsVerbatimArguments: c.verbatim });
  if (r.error) return { ok: false, why: r.error.code === 'ETIMEDOUT' ? `no end in ${opts.timeout / 1000} seconds` : r.error.message };
  return r.status === 0 ? { ok: true, why: '' } : { ok: false, why: r.signal || `exit ${r.status}` };
}

function record(name, env) {
  try {
    const j = JSON.parse(readRegular(path.join(claudeConfigDir(env), 'plugins', name)));
    return j && typeof j === 'object' ? j : {};
  } catch {
    return {};
  }
}

// The scopes a plugin id is installed in, as Claude Code records them.
export function installedScopes(id, env = process.env) {
  const list = record('installed_plugins.json', env).plugins?.[id];
  return Array.isArray(list) ? list.map((e) => (typeof e?.scope === 'string' ? e.scope : 'user')) : [];
}

const real = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };

// Is the marketplace registered from this local folder? One of the same name from GitHub or another folder is not it.
export function marketplaceFrom(name, dir, env = process.env) {
  const known = record('known_marketplaces.json', env);
  const from = Object.prototype.hasOwnProperty.call(known, name) ? known[name]?.source?.path : null;
  return typeof from === 'string' && from !== '' && real(from) === real(dir);
}

export const marketplaceKnown = (name, env = process.env) => Object.prototype.hasOwnProperty.call(record('known_marketplaces.json', env), name);
