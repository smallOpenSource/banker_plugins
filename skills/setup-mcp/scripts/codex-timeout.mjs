#!/usr/bin/env node
/*
 * setup-mcp 가 Codex 에 등록한 서버의 startup_timeout_sec 을 300 으로 둔다(기본 10초는 첫 npx, uvx 내려받기에 모자람).
 * `codex mcp add` 에는 이 값을 주는 플래그가 없어 `$CODEX_HOME/config.toml`(기본 ~/.codex)에 한 줄을 넣는다.
 *
 *   node codex-timeout.mjs [이름...]      # 이름을 안 주면 setup-mcp 의 기본 5종
 *
 * - `[mcp_servers.<이름>]` 표의 머리 바로 아래에만 넣는다. 이미 값이 있으면 그대로 두고, 다른 글과 줄 끝은 바꾸지 않는다.
 * - 인라인 표나 점 키로 적은 서버처럼 줄을 넣을 자리를 정할 수 없는 꼴이면 아무것도 고치지 않는다.
 * - 고친 뒤 `codex mcp list` 가 실패하면 원래 글로 되돌린다.
 * 종료 코드: 0 됨(codex 로 확인하지 못했으면 그렇게 찍음), 1 못 함(까닭을 찍음). codex-config.mjs 는 setup-bypass-permissions 의 사본.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { codexConfigFile, denied, eolOf, findKey, readToml, Refused, scan, unclosedKey, writeToml } from './codex-config.mjs';

const NAMES = ['context7', 'sequential-thinking', 'filesystem', 'git', 'fetch'];
const SECONDS = 300;
const SEP = '\u0000'; // codex-config.mjs 의 scan 이 이름의 낱말을 잇는 글자

// 표 밖에서 이 서버를 정한 키(`mcp_servers.git.command = ..`, `[mcp_servers]` 의 `git = { .. }`)인지.
function setsFromOutside(table, key, server) {
  const full = table ? `${table}${SEP}${key}` : key;
  const inside = table === server || table.startsWith(`${server}${SEP}`);
  return !inside && (full === 'mcp_servers' || full === server || full.startsWith(`${server}${SEP}`));
}

// 이름의 표 머리가 있는 줄 번호. 등록이 없으면 -1, 줄을 넣을 자리를 정할 수 없으면 Refused.
function headerOf(text, info, name) {
  const server = `mcp_servers${SEP}${name}`;
  const rows = text.split('\n');
  const heads = [];
  let table = '';
  info.forEach((row, i) => {
    if (row.kind === 'header') {
      table = row.name;
      if (table === server) heads.push(i);
    } else if (row.kind === 'key' && setsFromOutside(table, row.name, server)) {
      throw new Refused(`${name} 이 [mcp_servers.${name}] 표가 아니라 인라인 표나 점 키로 적힘(${i + 1}번째 줄)`);
    }
  });
  if (heads.length > 1 || heads.some((i) => rows[i].trim().startsWith('[['))) throw new Refused(`[mcp_servers.${name}] 표가 둘이거나 배열임(${heads[0] + 1}번째 줄)`);
  if (!heads.length && info.some((row) => row.kind === 'header' && row.name.startsWith(`${server}${SEP}`))) throw new Refused(`[mcp_servers.${name}] 표 없이 그 아래 표만 있음`);
  return heads.length ? heads[0] : -1;
}

function checkShape(text, info) {
  const open = unclosedKey(text);
  if (open) throw new Refused(`닫히지 않은 값이 있음(키 ${open})`);
  const rows = text.split('\n');
  const odd = info.findIndex((row, i) => row.kind === 'other' && rows[i].trim() && !rows[i].trim().startsWith('#'));
  if (odd >= 0) throw new Refused(`읽지 못한 줄이 있음(${odd + 1}번째 줄)`);
}

// 이미 정한 값. startup_timeout_ms 는 Codex 가 함께 받는 옛 이름이다.
function valueOf(text, name) {
  const table = `mcp_servers.${name}`;
  const ms = findKey(text, table, 'startup_timeout_ms');
  return findKey(text, table, 'startup_timeout_sec')?.raw ?? (ms ? `${ms.raw}ms` : '');
}

// { text, values }. values 는 이름마다 값이고, 등록이 없으면 ''.
export function patch(text, names) {
  const info = scan(text);
  checkShape(text, info);
  const heads = names.map((name) => headerOf(text, info, name));
  const rows = text.match(/[^\n]*\n|[^\n]+$/g) || [];
  names.forEach((name, i) => {
    if (heads[i] < 0 || valueOf(text, name)) return;
    const head = rows[heads[i]];
    const nl = /\r?\n$/.exec(head)?.[0] ?? eolOf(text);
    rows[heads[i]] = `${head.endsWith('\n') ? head : head + nl}startup_timeout_sec = ${SECONDS}${nl}`;
  });
  const out = rows.join('');
  return { text: out, values: names.map((name, i) => (heads[i] < 0 ? '' : valueOf(out, name))) };
}

function findCodex() {
  const win = process.platform === 'win32';
  const dirs = (process.env.PATH || '').split(path.delimiter).map((d) => d.replace(/^"|"$/g, '')).filter((d) => path.isAbsolute(d));
  const files = dirs.flatMap((d) => (win ? ['.exe', '.cmd', '.bat'] : ['']).map((ext) => path.join(d, `codex${ext}`)));
  return files.find((f) => {
    try { fs.accessSync(f, fs.constants.X_OK); return fs.statSync(f).isFile(); } catch { return false; }
  });
}

// Codex 가 이 설정을 읽는지: 'ok', 'bad', 또는 확인하지 못한 까닭. 프로젝트의 .codex 가 섞이지 않게 홈 폴더에서 부른다.
function askCodex(file) {
  const codex = findCodex();
  if (!codex) return 'codex 명령이 없음';
  const opts = { cwd: os.homedir(), env: { ...process.env, CODEX_HOME: path.dirname(file) }, stdio: 'ignore', timeout: 60000, windowsHide: true };
  const r = /\.(cmd|bat)$/i.test(codex) ? spawnSync(`"${codex}" mcp list`, { ...opts, shell: true }) : spawnSync(codex, ['mcp', 'list'], opts);
  if (r.error || r.status === null) return `codex mcp list 를 끝내지 못함(${r.error?.code ?? r.signal})`;
  if (r.status === 126 || r.status === 127) return `codex 를 실행하지 못함(종료 ${r.status})`;
  return r.status === 0 ? 'ok' : 'bad';
}

function report(names, values, codex) {
  const list = names.map((name, i) => `${name} ${values[i] || '등록 안 됨'}`).join(', ');
  console.log(`보고에 옮길 줄: Codex startup_timeout_sec: ${list} (${codex === 'ok' ? 'codex mcp list 종료 0' : `설정을 확인하지 못함: ${codex}`})`);
}

function run(names) {
  const bad = names.find((name) => !/^[A-Za-z0-9_-]+$/.test(name));
  if (bad !== undefined) throw new Refused(`서버 이름이 아님: ${bad}`);
  const file = codexConfigFile();
  if (!fs.existsSync(file)) throw new Refused(`${file} 이 없음. codex mcp add 로 먼저 등록함`);
  const real = fs.realpathSync(file); // 링크면 원본을 고친다
  const { text, mode } = readToml(real);
  const next = patch(text, names);
  if (next.values.every((v) => !v)) throw new Refused(`${file} 에 등록된 것이 없음: ${names.join(', ')}`);
  const changed = next.text !== text;
  if (changed) writeToml(real, next.text, { mode });
  const codex = askCodex(file);
  if (codex === 'bad') {
    if (changed) writeToml(real, text, { mode });
    throw new Refused(`codex mcp list 가 실패함${changed ? '. 원래 글로 되돌림' : ''}. 그 명령을 직접 돌려 까닭을 봄`);
  }
  report(names, next.values, codex);
}

function main(argv) {
  try {
    run(argv.length ? argv : NAMES);
    return 0;
  } catch (e) {
    if (!(e instanceof Refused) && !denied(e)) throw e;
    const why = denied(e) ? `${e.path ?? '설정 파일'} 에 쓸 수 없음(${e.code}). sandbox 안이면 승인을 받아 밖에서 다시 돌림` : e.message;
    console.log(`startup_timeout_sec 을 넣지 못함: ${why}`);
    return 1;
  }
}

const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) process.exitCode = main(process.argv.slice(2));
