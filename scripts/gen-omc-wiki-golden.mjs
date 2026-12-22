#!/usr/bin/env node
/*
 * Dev-only: write the golden fixtures skills/append_wiki/wiki.test.mjs compares wiki.mjs with, by running the cases
 * of scripts/test-fixtures/omc-wiki-cases.mjs through a built OMC folder (its dist/, and the zod it imports).
 * The test reads only the fixtures, so it runs where OMC is absent. Rerun this when the cases change or to hold
 * wiki.mjs to a newer OMC (then rename the fixture folder and the constant that names it in omc-wiki-cases.mjs).
 *
 * Usage: node scripts/gen-omc-wiki-golden.mjs <OMC folder>
 * Writes golden, locations and validation.json (and names.json for an OMC with the hashed page names) into
 * scripts/test-fixtures/omc-wiki-5.8.4/ (page names up to 5.8) or omc-wiki-5.29.1/ (hashed ones). Works in temp folders only.
 *
 *        node scripts/gen-omc-wiki-golden.mjs --check [<OMC folder>]
 *   default: the newest built version folder in the plugin cache. Writes nothing: compares that OMC's answers with
 *   the fixtures of its page names (all but their `source` line) and exits 0 when equal, 1 when OMC now answers
 *   differently (wiki.mjs would then write a format that OMC no longer does), 2 when no built OMC folder or no zod is
 *   found, 3 on a usage error. RELEASING.md step 7.
 *
 * OMC's plugin folders since 5.8.6 come without node_modules/. The wiki tools import only zod from there, so for such a
 * folder dist/ (with scripts/lib/) is copied to a temp folder beside the zod of another OMC on this machine (the global npm one, or another
 * version folder). Nothing is downloaded.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  FIXTURE_DIR, LOCATION_CASES, NAMES_FIXTURE_DIR, NAME_SCENARIOS, SCENARIOS, VALIDATION, buildLocationLayout, caseCwd, caseEnv, caseExtraEnv, caseWd,
  digest, makeBase, makeProject, normalizeWhere, runChild,
} from './test-fixtures/omc-wiki-cases.mjs';

const NEEDS = ['dist/tools/wiki-tools.js', 'dist/hooks/wiki/storage.js', 'dist/lib/worktree-paths.js'];
const ZOD = path.join('node_modules', 'zod');
const hasZod = (dir) => fs.existsSync(path.join(dir, ZOD, 'index.js'));
const CACHE = path.join(os.homedir(), '.claude', 'plugins', 'cache', 'omc', 'oh-my-claudecode');
const missingIn = (dir) => NEEDS.find((need) => !fs.existsSync(path.join(dir, ...need.split('/'))));
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
const byVersion = (a, b) => { const x = a.match(SEMVER), y = b.match(SEMVER); for (let i = 1; i <= 3; i++) if (+x[i] !== +y[i]) return +y[i] - +x[i]; return 0; };

// The newest version folder that is a real folder (not a link to another version) and holds what the cases import.
// Newer real folders it passes over (no build, unreadable) are named; links are skipped silently. So an "equal" result is not read as a check
// against the newest OMC when it was not.
function newestBuilt() {
  let names;
  try { names = fs.readdirSync(CACHE).filter((n) => SEMVER.test(n)).sort(byVersion); } catch { return null; }
  const skipped = [];
  for (const n of names) {
    const d = path.join(CACHE, n);
    let link;
    try { link = fs.lstatSync(d).isSymbolicLink(); } catch { skipped.push(`${n} (unreadable)`); continue; }
    if (!link && !missingIn(d)) {
      if (skipped.length) console.log(`note: newer version folders are not intact, so this compares with ${n}: ${skipped.join(', ')}`);
      return d;
    }
    if (!link) skipped.push(`${n} (no ${missingIn(d)})`);
  }
  return null;
}

// --check anywhere among the arguments; at most one folder; anything else is a usage error, so a misplaced flag
// never turns a check into a rewrite of the fixtures.
const ARGS = process.argv.slice(2);
const CHECK = ARGS.includes('--check');
const folders = ARGS.filter((a) => a !== '--check');
if (folders.length > 1 || folders.some((a) => a.startsWith('-'))) {
  // 3, not 2: RELEASING.md reads 2 as "no OMC/OMX to compare with" and goes on; a mistyped command must not.
  console.error(`usage: node ${path.basename(process.argv[1])} [--check] [<folder>]`);
  process.exit(3);
}
const given = folders[0];
if (!given && !CHECK) { // which fixture is written follows from the folder, so it is always named
  console.error(`usage: node ${path.basename(process.argv[1])} [--check] [<folder>] (writing needs the folder)`);
  process.exit(3);
}
const omcDir = given ? path.resolve(given) : newestBuilt();
if (!omcDir) {
  console.error(`no built OMC version folder (with ${NEEDS.join(', ')}) in ${CACHE}`);
  process.exit(2);
}
if (missingIn(omcDir)) {
  console.error(`not a built OMC folder (no ${missingIn(omcDir)}): ${omcDir}`);
  process.exit(2);
}

// The zod of another OMC on this machine: the global npm install's, or a version folder's. null when there is none.
function borrowedZod() {
  const dirs = [];
  try {
    const npm = process.platform === 'win32' ? ['cmd.exe', ['/d', '/s', '/c', 'npm root -g']] : ['npm', ['root', '-g']];
    dirs.push(path.join(execFileSync(npm[0], npm[1], { encoding: 'utf8', cwd: os.homedir(), stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim(), 'oh-my-claude-sisyphus'));
  } catch { /* no npm */ }
  try { dirs.push(...fs.readdirSync(CACHE).map((n) => path.join(CACHE, n))); } catch { /* no cache */ }
  const from = dirs.find(hasZod);
  return from ? path.join(from, ZOD) : null;
}

// The folder the cases import OMC from: omcDir, or a copy of its dist/ beside a borrowed zod.
function runnable(tmp) {
  if (hasZod(omcDir)) return omcDir;
  const zod = borrowedZod();
  if (!zod) return null;
  const dir = path.join(tmp, 'omc');
  fs.cpSync(path.join(omcDir, 'dist'), path.join(dir, 'dist'), { recursive: true });
  // dist/ also imports the files its hooks share from scripts/lib/ (seen in 5.27.0 and 5.29.1).
  const shared = path.join(omcDir, 'scripts', 'lib');
  if (fs.existsSync(shared)) fs.cpSync(shared, path.join(dir, 'scripts', 'lib'), { recursive: true });
  fs.copyFileSync(path.join(omcDir, 'package.json'), path.join(dir, 'package.json'));
  fs.cpSync(zod, path.join(dir, ZOD), { recursive: true, dereference: true });
  console.log(`note: ${omcDir} has no node_modules; its dist runs with the zod of ${zod}`);
  return dir;
}
const version = JSON.parse(fs.readFileSync(path.join(omcDir, 'package.json'), 'utf8')).version;
// Newer OMC names a page with a hash and exports the lookup of both names.
const HASHED_NAMES = /\bresolvePageFilename\b/.test(fs.readFileSync(path.join(omcDir, ...NEEDS[1].split('/')), 'utf8'));
const TARGET = HASHED_NAMES ? NAMES_FIXTURE_DIR : FIXTURE_DIR;
const base = makeBase('banker-wikigold-');

try {
  const from = runnable(base);
  if (from) run(`omc=${from}`);
  else {
    console.error(`${omcDir} has no node_modules/zod, and no other OMC on this machine (npm -g, ${CACHE}) has one to run it with`);
    process.exitCode = 2;
  }
} finally {
  fs.rmSync(base, { recursive: true, force: true });
}

function run(impl) {
  const scenarios = {};
  for (const [name, steps] of Object.entries(HASHED_NAMES ? { ...SCENARIOS, ...NAME_SCENARIOS } : SCENARIOS)) {
    const cwd = makeProject(base, name);
    scenarios[name] = { digest: digest(steps), ...runChild('scenario', impl, name, { cwd, env: caseEnv(base) }) };
  }
  const locBase = path.join(base, 'loc');
  fs.mkdirSync(locBase);
  buildLocationLayout(locBase);
  const locations = LOCATION_CASES.map((c) => {
    const wd = caseWd(locBase, c);
    const env = caseEnv(locBase, caseExtraEnv(locBase, c));
    const answer = runChild('where', impl, wd === undefined ? undefined : JSON.stringify(wd), { cwd: caseCwd(locBase, c), env });
    return { name: c[0], ...normalizeWhere(locBase, answer) };
  });
  const validation = { digest: digest(VALIDATION), ok: runChild('validate', impl, undefined, { cwd: base, env: caseEnv(base) }) };
  const files = { 'golden.json': { scenarios }, 'locations.json': { cases: locations }, 'validation.json': validation };
  if (HASHED_NAMES) files['names.json'] = { names: runChild('names', impl, undefined, { cwd: base, env: caseEnv(base) }) };
  if (CHECK) process.exitCode = compare(files);
  else writeAll(files);
}

// --check: the fixtures without their source line against what this OMC answers now. Names the parts that differ.
function compare(now) {
  const differ = [];
  for (const [file, data] of Object.entries(now)) {
    const { source, ...kept } = JSON.parse(fs.readFileSync(path.join(TARGET, file), 'utf8'));
    for (const key of new Set([...Object.keys(kept), ...Object.keys(data)])) {
      const was = kept[key], is = JSON.parse(JSON.stringify(data[key] ?? null));
      if (key === 'scenarios' || key === 'cases') {
        const name = (x, i) => (key === 'cases' ? x.name : i);
        const list = (v) => (key === 'cases' ? Object.fromEntries((v || []).map((x, i) => [name(x, i), x])) : v || {});
        const [a, b] = [list(was), list(is)];
        for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) differ.push(`${file} ${key} ${k}`);
      } else if (JSON.stringify(was) !== JSON.stringify(is)) differ.push(`${file} ${key}`);
    }
  }
  if (!differ.length) { console.log(`OMC ${version} (${omcDir}) answers as the fixtures: wiki.mjs still writes its format`); return 0; }
  console.log(`OMC ${version} (${omcDir}) answers differently from the fixtures (${TARGET}):`);
  for (const d of differ) console.log(`  ${d}`);
  console.log('Compare the new OMC wiki code (src/hooks/wiki, src/tools/wiki-tools.ts) and bring wiki.mjs to it, then regenerate.');
  return 1;
}

function writeAll(files) {
  fs.mkdirSync(TARGET, { recursive: true });
  const source = `OMC ${version}, written by scripts/gen-omc-wiki-golden.mjs`;
  for (const [file, data] of Object.entries(files)) fs.writeFileSync(path.join(TARGET, file), `${JSON.stringify({ source, ...data }, null, 1)}\n`);
  console.log(`wrote ${TARGET} from ${source}: ${Object.keys(files).join(', ')}`);
}
