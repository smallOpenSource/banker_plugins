// The country editions this skill knows (assets/registry.json) and the user's checked copy of them (source.json).
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SourceError } from './hf-parquet.mjs';

// Does what fs.rmSync(file, { force: true }) does. That call ends Node 23, 24.0 to 24.13.0 and 25.0 to 25.3 on Windows
// without a word when the path holds a character outside ASCII (the account's name, say).
export function removeFile(file) {
  try { unlinkSync(file); } catch (e) { if (e.code !== 'ENOENT') throw e; }
}

const REGISTRY = fileURLToPath(new URL('../../assets/registry.json', import.meta.url));

export const loadRegistry = (file = REGISTRY) => JSON.parse(readFileSync(file, 'utf8'));

/** One edition by its key, in any letter case. */
export function getEdition(registry, country) {
  const key = Object.keys(registry.editions).find((k) => k.toLowerCase() === String(country).toLowerCase());
  if (!key) throw new SourceError('usage', `등록표에 없는 국가: ${country} (가능: ${Object.keys(registry.editions).join(', ')})`);
  return { country: key, ...registry.editions[key] };
}

/** The edition read from one of its splits. A split in another language has its own words for the sexes. */
export function withSplit(edition, split = edition.split) {
  if (!edition.splits.includes(split)) throw new SourceError('usage', `${edition.country} 에 없는 분할: ${split} (가능: ${edition.splits.join(', ')})`);
  return { ...edition, split, sexes: edition.sexesBySplit?.[split] ?? edition.sexes };
}

/** The address of the text of an edition's licence. */
export const licenseUrlOf = (registry, edition) => registry.licenses[edition.license];

/** The address of the data at its commit. */
export const urlOf = ({ dataset, sha }) => `https://huggingface.co/datasets/${dataset}/tree/${sha}`;

/** Required columns the file does not have. */
export const missingColumns = (edition, names) => [...Object.values(edition.columns), ...edition.text].filter((c) => !names.includes(c));

/** Whether an occupation value says the person does not work now; null when this edition's values were not checked. */
export const isNonWorker = (edition, value) => (edition.nonWorker ? new RegExp(edition.nonWorker.pattern).test(value) : null);

/* ---------- files ---------- */

export function readJson(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    throw new SourceError('file', `파일을 읽을 수 없음: ${file} (${e.code})`);
  }
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new SourceError('file', `JSON 이 아님: ${file}`);
  }
}

/** Writes through a new file of an unpredictable name, so a reader never sees half a file. */
export function writeFile(file, data, mode = 0o644) {
  const tmp = `${file}.${randomBytes(8).toString('hex')}.tmp`;
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(tmp, data, { flag: 'wx', mode });
    renameSync(tmp, file);
  } catch (e) {
    try { removeFile(tmp); } catch { /* the first error is the one to tell */ }
    throw new SourceError('file', `파일을 쓸 수 없음: ${file} (${e.code})`);
  }
}

export const writeJson = (file, value, mode) => writeFile(file, `${JSON.stringify(value, null, 2)}\n`, mode);

/* ---------- source.json ---------- */

const configDir = (env) => join(env.XDG_CONFIG_HOME || join(env.HOME || env.USERPROFILE || homedir(), '.config'), 'banker', 'persona-feedback');
export const configFile = (env = process.env) => join(configDir(env), 'source.json');
/** Where `import` keeps the bundles. Beside the settings, so they stay when banker is updated. */
export const bundlesDir = (env = process.env) => join(configDir(env), 'bundles');

export const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** A full commit hash, never a branch name that can move. */
export const isCommit = (v) => typeof v === 'string' && /^[0-9a-f]{40}$/.test(v);

/** Where people were read from: {kind, bundleSha256, sourceRows, totalRows}, the `scope` of lib/source.mjs. */
export const isOrigin = (o) => isObject(o) && (o.kind === 'network' ? o.bundleSha256 === null : ['import', 'attached'].includes(o.kind) && /^[0-9a-f]{64}$/.test(o.bundleSha256))
  && Number.isInteger(o.sourceRows) && Number.isInteger(o.totalRows);
export const sameOrigin = (a, b) => a.bundleSha256 === b.bundleSha256;

const REPAIR = '이 파일을 옮기거나 지운 뒤 use <국가> --default 를 다시 실행';
function readSettings(file) {
  let source;
  try {
    source = readJson(file);
  } catch (e) {
    throw new SourceError('file', `설정 파일을 쓸 수 없음. ${e.message}. ${REPAIR}`);
  }
  const isWhole = (editions) => isObject(editions) && Object.values(editions).every((e) => isCommit(e?.sha) && isOrigin(e.origin));
  if (!isObject(source) || !isWhole(source.editions) || !isWhole(source.runEditions ?? {})) throw new SourceError('file', `설정 파일의 형식이 다름: ${file}. ${REPAIR}`);
  return source;
}

const checkedAt = (edition) => String(edition.verifiedAt ?? '');
const lastCheck = (source) => Object.values(source.editions).map(checkedAt).sort().at(-1) ?? '';

/** The settings files that are there. */
export const settingsFiles = ({ env, run }) => [configFile(env), ...(run ? [join(run, 'source.json')] : [])].filter((f) => existsSync(f));

const runFile = (run) => join(run, 'source.json');

/**
 * The user's settings and those kept in a run folder (see saveSource); for each edition the later check counts.
 * runEditions: the bundles made for one panel rule. They hold for that run only and come first there, whenever checked.
 */
export function readSource({ env, run }) {
  const all = settingsFiles({ env, run }).map(readSettings).sort((a, b) => lastCheck(a).localeCompare(lastCheck(b)));
  const editions = {};
  for (const [country, e] of all.flatMap((s) => Object.entries(s.editions))) {
    if (!editions[country] || checkedAt(e) >= checkedAt(editions[country])) editions[country] = e;
  }
  const runEditions = run && existsSync(runFile(run)) ? readSettings(runFile(run)).runEditions ?? {} : {};
  return { schemaVersion: 1, ...Object.assign({}, ...all), editions, runEditions };
}

/** The checked edition that counts here, or undefined. */
export const savedEdition = ({ editions, runEditions }, country) => runEditions[country] ?? editions[country];

/** Saves to the user's config folder, or to the run folder when that one cannot be written. Returns the file used. */
export function saveSource({ runEditions = {}, ...source }, { env, run }) {
  const file = configFile(env);
  try {
    writeJson(file, source);
    return { file, moved: false };
  } catch (e) {
    if (!run) throw e;
    writeJson(runFile(run), { ...source, ...(Object.keys(runEditions).length && { runEditions }) });
    return { file: runFile(run), moved: true };
  }
}

/** Sets the edition of this run only, or takes it away (null). Returns the file. */
export function saveRunEdition(run, country, edition) {
  const file = runFile(run);
  const source = existsSync(file) ? readSettings(file) : { schemaVersion: 1, editions: {} };
  if (!edition && !source.runEditions?.[country]) return file;
  const { [country]: _, ...others } = source.runEditions ?? {};
  const runEditions = edition ? { ...others, [country]: edition } : others;
  const { runEditions: _old, ...rest } = source;
  writeJson(file, { ...rest, ...(Object.keys(runEditions).length && { runEditions }) });
  return file;
}
