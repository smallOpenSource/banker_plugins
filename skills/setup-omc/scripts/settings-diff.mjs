#!/usr/bin/env node
// settings-diff: what installing OMC or OMX did to the settings that were there.
//   node settings-diff.mjs before <omc|omx> [--new]   notes the settings (names of keys and hashes of values, no value)
//   node settings-diff.mjs after <omc|omx>            compares, and gives the finished text for the user
// The note is a private folder in the temporary folder. `before` keeps a note that is under two hours old: a second try
// of the installation must not take what the first try wrote for the settings of the user.
// Exit: 0 done, 1 no note to compare with, or it cannot be written, 2 wrong use.
import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseToml } from './toml-read.mjs';

const PREFIX = 'banker-settings-', KEEP_MS = 2 * 60 * 60 * 1000, SHOWN = 15;
const TARGETS = {
  omc: { name: 'OMC', dir: () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), files: ['settings.json', 'CLAUDE.md'] },
  omx: { name: 'OMX', dir: () => process.env.CODEX_HOME || join(homedir(), '.codex'), files: ['config.toml', 'hooks.json', 'AGENTS.md'] },
};
const MANAGED = /<!--\s*(OM[CX]):\S*START\s*-->[\s\S]*?<!--\s*\1:\S*END\s*-->/gi;
const GENERATED = '<!-- omx:generated:agents-md -->';
const TEXT = 'text', BLOCK = 'block';

// ---------- one file as [name, hash] items ----------

const isTable = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : isTable(v) ? Object.keys(v).sort().map((k) => [k, sorted(v[k])]) : v);
const kind = (v) => v?.constructor?.name ?? 'Object'; // a TOML number is not the table that looks like it

/** Hooks and permissions are lists that an installer adds to, so each entry counts on its own. */
function entries(list) {
  return list.flatMap((group) => (Array.isArray(group?.hooks) ? group.hooks.map((hook) => ({ ...group, hooks: hook })) : [group]));
}
function flatten(value, path = []) {
  if (isTable(value) && kind(value) !== 'Plain') return Object.keys(value).flatMap((k) => flatten(value[k], [...path, k]));
  const each = Array.isArray(value) && ['hooks', 'permissions'].includes(path[0]);
  return (each ? entries(value) : [value]).map((v) => [path.join('.'), `${kind(v)}${JSON.stringify(sorted(v))}`]);
}
function lines(text) {
  const blocks = text.match(MANAGED) ?? [];
  const own = text.replace(MANAGED, '\n').split('\n').map((l) => l.trimEnd()).filter(Boolean);
  return [...own.map((l) => [TEXT, l]), ...(blocks.length ? [[BLOCK, blocks.join('\n')]] : [])];
}
function itemsOf(file, text) {
  if (file.endsWith('.md')) return lines(text);
  return text.trim() ? flatten(file.endsWith('.toml') ? parseToml(text) : JSON.parse(text)) : [];
}

function look(dir, file, hash) {
  let bytes;
  try {
    const path = join(dir, file);
    if (!statSync(path).isFile()) return { state: 'unread' };
    bytes = readFileSync(path);
  } catch (e) {
    return { state: e.code === 'ENOENT' ? 'absent' : 'unread' };
  }
  const sum = hash(bytes);
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { state: 'read', whole: sum, generated: text.includes(GENERATED), items: itemsOf(file, text).map(([name, value]) => [name, hash(value)]) };
  } catch {
    return { state: 'unread', whole: sum };
  }
}

function lookAll(target, salt) {
  const hash = (value) => createHash('sha256').update(salt).update(value).digest('hex');
  return Object.fromEntries(TARGETS[target].files.map((file) => [file, look(TARGETS[target].dir(), file, hash)]));
}

// ---------- the note ----------

function readNote(folder) {
  try {
    const s = lstatSync(folder);
    if (!s.isDirectory() || (process.getuid && (s.uid !== process.getuid() || (s.mode & 0o077) !== 0))) return [];
    return [{ folder, ...JSON.parse(readFileSync(join(folder, 'note.json'), 'utf8')) }];
  } catch { return []; }
}
function notes(target) {
  const dir = resolve(TARGETS[target].dir());
  return readdirSync(tmpdir()).filter((name) => name.startsWith(PREFIX)).flatMap((name) => readNote(join(tmpdir(), name)))
    .filter((note) => note.target === target && note.dir === dir).sort((a, b) => b.at - a.at);
}
function drop({ folder }) {
  try { unlinkSync(join(folder, 'note.json')); rmdirSync(folder); } catch { /* an old note does no harm: the newest is read */ }
}

const when = (at) => new Date(at).toLocaleString('sv-SE').slice(0, 16);
const command = (verb, target) => `node "${fileURLToPath(import.meta.url)}" ${verb} ${target}`;

function before(target, fresh) {
  const old = notes(target), next = `다음 할 일: 설치나 갱신이 끝나면 이것을 돌린다: ${command('after', target)}`;
  if (!fresh && old.length && Date.now() - old[0].at < KEEP_MS) return { code: 0, text: `쓰던 설정의 기록이 이미 있어 그대로 씀(${when(old[0].at)}). 지금 상태로 새로 적으려면 --new\n${next}` };
  const salt = randomBytes(16).toString('hex'), files = lookAll(target, salt), folder = mkdtempSync(join(tmpdir(), PREFIX));
  writeFileSync(join(folder, 'note.json'), JSON.stringify({ target, dir: resolve(TARGETS[target].dir()), at: Date.now(), salt, files }), { mode: 0o600, flag: 'wx' });
  old.forEach(drop);
  const unread = Object.keys(files).filter((f) => files[f].state === 'unread');
  return { code: 0, text: `쓰던 설정을 적어 둠(키 이름과 값의 해시만): ${folder}${unread.length ? `\n읽지 못함: ${unread.join(', ')}` : ''}\n${next}` };
}

// ---------- the comparison ----------

const byName = (items) => items.reduce((map, [name, hash]) => map.set(name, [...(map.get(name) ?? []), hash]), new Map());
function minus(a, b) {
  const rest = [...b];
  return a.filter((h) => { const at = rest.indexOf(h); if (at >= 0) rest.splice(at, 1); return at < 0; });
}

function compare(was, is) {
  const a = byName(was.items), b = byName(is.items), out = { same: [], added: [], changed: [], gone: [] };
  const put = (list, name, count) => { if (count) list.push([name, count]); };
  for (const name of new Set([...a.keys(), ...b.keys()])) {
    const old = a.get(name) ?? [], now = b.get(name) ?? [], lost = minus(old, now).length, more = minus(now, old).length;
    const swapped = old.length === 1 && now.length === 1 && lost === 1; // one value in the place of another
    put(out.same, name, old.length - lost);
    put(out.changed, name, swapped ? 1 : 0);
    put(out.gone, name, swapped ? 0 : lost);
    put(out.added, name, swapped ? 0 : more);
  }
  return out;
}

const clean = (name) => name.replace(/[\p{Cc}`]/gu, ' ').slice(0, 80);
const naming = (md) => ([name, count]) => (md ? (name === BLOCK ? '표지로 묶인 OMC, OMX 의 글' : `글 ${count}줄`) : `\`${clean(name)}\`${count > 1 ? ` ${count}개` : ''}`);
function bullet(label, list, md) {
  if (!list.length) return [];
  const names = list.slice(0, SHOWN).map(naming(md)).join(', '), rest = list.length - SHOWN;
  return [`  - ${label}: ${names}${rest > 0 ? ` 외 ${rest}개` : ''}`];
}

/** A file that is not to be compared item by item. */
function whole(file, was, is) {
  if (was.state === 'absent') return is.state === 'absent' ? { kind: 'none', text: [] } : { kind: 'new', text: [`- ${file}: 설치 전에 없던 파일이고 새로 생겼습니다`] };
  if (is.state === 'absent') return { kind: 'lost', text: [`- ${file}: 파일이 없어졌습니다`] };
  if (was.whole && was.whole === is.whole) return { kind: 'same', text: [`- ${file}: 파일 전체가 그대로입니다`] };
  if (was.state === 'unread' || is.state === 'unread') return { kind: 'unread', text: [`- ${file}: 읽지 못해 무엇이 바뀌었는지 알 수 없습니다`] };
  return null;
}

/** What became of one file: `kind` for the first line of the text, and the lines about it. */
function judge(file, was, is) {
  const known = whole(file, was, is);
  if (known) return known;
  const md = file.endsWith('.md'), d = compare(was, is), own = [...d.changed, ...d.gone].filter(([name]) => !md || name !== BLOCK);
  const head = `- ${file}${was.generated ? '(설치 전에도 OMX 가 만든 파일이었습니다)' : ''}`;
  const text = [head, ...bullet('그대로인 것', d.same, md), ...bullet('더해진 것', d.added, md), ...bullet('바뀐 것', d.changed, md), ...bullet('없어진 것', d.gone, md)];
  return { kind: own.length ? 'lost' : 'same', text: text.length > 1 ? text : [`${head}: 설정은 그대로이고 빈 줄이나 순서, 주석만 다릅니다`] };
}

function headline(kinds) {
  const has = (kind) => kinds.includes(kind), out = [];
  if (has('lost')) out.push('쓰던 설정 가운데 바뀌었거나 없어진 것이 있습니다.');
  if (has('unread')) out.push('읽지 못해 바뀌었는지 알 수 없는 파일이 있습니다.');
  if (out.length) return out.join(' ');
  return has('same') ? '쓰던 설정은 모두 그대로입니다.' : '설치 전에 쓰던 설정 파일이 없었습니다.';
}

const letter = (body, target) => `[보낼 글]
${body}
[보낼 글 끝]
다음 할 일: 사용자는 이 출력을 보지 못한다. [보낼 글] 과 [보낼 글 끝] 사이를 글자 그대로 보고에 넣는다. 사용자가 쓰던 설정이나 훅을 다시 물으면 기억으로 답하지 않고 이것을 다시 돌려 그 글로 답한다: ${command('after', target)}`;

function after(target) {
  const [note] = notes(target), { name, files } = TARGETS[target];
  if (!note) return { code: 1, text: letter(`쓰던 설정이 바뀌었는지 알 수 없습니다. ${name} 를 설치하기 전에 적어 둔 기록이 없어 견줄 것이 없습니다.`, target) };
  const now = lookAll(target, note.salt), judged = files.map((file) => judge(file, note.files[file], now[file]));
  return { code: 0, text: letter(`${headline(judged.map((j) => j.kind))}

${judged.flatMap((j) => j.text).join('\n')}

${when(note.at)} 에 적어 둔 설정과 지금의 ${note.dir} 를 견준 결과입니다. 그 뒤에 직접 고친 것도 함께 잡힙니다.`, target) };
}

function main([verb, target, flag]) {
  if (!['before', 'after'].includes(verb) || !Object.prototype.hasOwnProperty.call(TARGETS, target ?? '')) return { code: 2, text: '사용: node settings-diff.mjs <before|after> <omc|omx> [--new]' };
  try {
    return verb === 'before' ? before(target, flag === '--new') : after(target);
  } catch (e) {
    return { code: 1, text: `쓰던 설정을 ${verb === 'before' ? '적어 두지' : '견주지'} 못함: ${e.message}` };
  }
}

// a path realpath cannot read is compared as given
const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  const { code, text } = main(process.argv.slice(2));
  console.log(text);
  process.exitCode = code;
}
