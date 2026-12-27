#!/usr/bin/env node
/*
 * setup-bypass-permissions 의 Codex 대상. Claude Code 의 bypassPermissions 에 해당하는 Codex 설정을 켜고 끈다:
 * `$CODEX_HOME/config.toml` 최상위의 approval_policy = "never", sandbox_mode = "danger-full-access"
 * (Codex 의 --dangerously-bypass-approvals-and-sandbox 와 같은 조합).
 *
 * - 켜기 전 두 키의 값(없으면 없음)을 config.toml.bypass-permissions.json 에 기록하고, 원본 바이트를
 *   config.toml.bypass-permissions.bak 에 둔다. off 는 기록대로 되돌린다. 기록이 없으면 이 스크립트가 쓰는 값과
 *   같은 키만 뺀다.
 * - 조직 정책(/etc/codex/requirements.toml 의 allowed_approval_policies, allowed_sandbox_modes)이 이 값을 허용하지
 *   않으면 켜지 않는다.
 *
 * 사용: node codex-bypass.mjs <on --yes|off|status>
 * 종료: 0 완료 또는 이미 그 상태, 1 거부(파일은 그대로), 2 예기치 못한 오류, 3 이 계정이 쓸 수 없음(샌드박스 등)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { codexConfigFile, denied, eolOf, findKey, readToml, Refused, removeFile, removeKey, setKey, tablesSetting, writeToml } from './codex-config.mjs';
import { offCommand } from './off-command.mjs';

const WANT = { approval_policy: '"never"', sandbox_mode: '"danger-full-access"' };
const KEYS = Object.keys(WANT);
// Codex 가 읽는 조직 정책 파일. Windows 는 managed_config.toml 을 읽지 않는다(2026-12-22 실측).
export const policyFiles = (platform = process.platform, env = process.env) => (platform === 'win32'
  ? [`${env.ProgramData || 'C:\\ProgramData'}\\OpenAI\\Codex\\requirements.toml`]
  : ['/etc/codex/requirements.toml', '/etc/codex/managed_config.toml']);
const POLICY_FILES = policyFiles();

const recordOf = (file) => `${file}.bypass-permissions.json`;
const backupOf = (file) => `${file}.bypass-permissions.bak`;
// off 는 켜기 전 원본을 지우지 않는다. 남아 있으면 그렇다고 알리는 줄, 없으면 ''.
const keptNote = (file) => (fs.existsSync(backupOf(file)) ? `\n켜기 전 원본이 남아 있음: ${backupOf(file)}. 비밀 값이 들어 있을 수 있으니 필요 없으면 지워도 됨` : '');
const valueOf = (text, key) => findKey(text, '', key)?.raw ?? null;
const isOn = (text) => KEYS.every((k) => valueOf(text, k) === WANT[k]);

// 조직 정책이 이 값을 막거나 정책 파일을 읽을 수 없으면 그 이유, 아니면 ''.
export function policyBlock(files = POLICY_FILES) {
  for (const f of files) {
    let text = '';
    try {
      text = fs.readFileSync(f, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') continue;
      return `조직 정책 파일을 읽을 수 없음(${e.code}): ${f}`;
    }
    for (const [key, want] of [['allowed_approval_policies', 'never'], ['allowed_sandbox_modes', 'danger-full-access']]) {
      const hit = findKey(text, '', key);
      if (hit && !new RegExp(`["']${want}["']`).test(hit.raw)) return `${f} 의 ${key} 가 ${want} 를 허용하지 않음`;
    }
    // 옛 managed_config.toml 은 값 자체를 덮어쓴다. 다른 값이면 사용자 설정이 적용되지 않는다.
    for (const k of KEYS) {
      const forced = findKey(text, '', k)?.raw;
      if (forced && forced.replace(/'/g, '"') !== WANT[k]) return `${f} 가 ${k} 를 ${forced} 로 정함`;
    }
  }
  return '';
}

// 최상위 profile 이 고른 기본 프로필이 두 키를 따로 정하면 그 값이 이긴다. 그 프로필 이름, 없으면 ''.
export function overridingProfile(text) {
  const raw = findKey(text, '', 'profile')?.raw ?? '';
  const m = /^"([^"]+)"$|^'([^']+)'$/.exec(raw);
  if (!m) return '';
  const name = m[1] ?? m[2];
  const table = `profiles."${name}"`;
  // [profiles.<이름>] 표의 키, 또는 최상위의 점 키 profiles.<이름>.<키>.
  const sets = KEYS.some((k) => findKey(text, table, k) || findKey(text, '', `${table}.${k}`));
  return sets ? `profiles.${name}` : '';
}

export function turnOn({ file = codexConfigFile(), policies = POLICY_FILES } = {}) {
  const why = policyBlock(policies);
  if (why) return { code: 1, msg: `켜지 않음: ${why}` };
  const { text, mode, exists } = readToml(file);
  const prof = overridingProfile(text);
  if (prof) return { code: 1, msg: `켜지 않음: 기본 프로필 ${prof} 가 approval_policy 나 sandbox_mode 를 정해 최상위 값이 적용되지 않음. 그 프로필의 값을 직접 바꾸십시오` };
  if (isOn(text)) return { code: 0, msg: '이미 켜져 있음' };
  const before = Object.fromEntries(KEYS.map((k) => [k, valueOf(text, k)]));
  let next = text;
  for (const k of KEYS) next = setKey(next, '', k, WANT[k]);
  if (!fs.existsSync(path.dirname(file))) return { code: 1, msg: `Codex 설정 폴더가 없음: ${path.dirname(file)}` };
  // 켜져 있지 않은 상태에서 켜므로 지금 값이 되돌릴 값이다. 예전 기록이 남아 있어도(켬, 손으로 바꿈, 다시 켬) 지금 값으로 바꾼다.
  // 설정을 먼저 쓰고 기록을 쓴다. 설정 쓰기가 실패하면 앞선 기록이 그대로 남는다.
  const nl = eolOf(text);
  writeToml(file, next.endsWith(nl) || !next ? next : `${next}${nl}`, { mode, backup: exists ? backupOf(file) : null });
  writeToml(recordOf(file), `${JSON.stringify({ before, existed: exists })}\n`);
  return { code: 0, msg: '켬: approval_policy = "never", sandbox_mode = "danger-full-access"' };
}

export function turnOff({ file = codexConfigFile() } = {}) {
  const { text, mode, exists } = readToml(file);
  let record = null;
  try { record = JSON.parse(fs.readFileSync(recordOf(file), 'utf8')); } catch { /* 기록 없음 */ }
  let next = text;
  // 기록이 없으면 두 키가 모두 이 스크립트의 값일 때만 뺀다. 사용자가 스스로 둔 approval_policy = "never" 하나는 남긴다.
  const ours = record || isOn(text);
  for (const k of KEYS) {
    const was = record?.before?.[k];
    if (typeof was === 'string') next = setKey(next, '', k, was);
    else if (ours) next = removeKey(next, '', k);
  }
  if (next !== text && exists) writeToml(file, next, { mode });
  removeFile(recordOf(file));
  const done = next === text ? '이미 꺼져 있음' : record ? '끔: 켜기 전 값으로 되돌림' : '끔: 이 스크립트가 쓰는 두 값의 키를 뺌';
  return { code: 0, msg: done + keptNote(file) };
}

export function status({ file = codexConfigFile(), policies = POLICY_FILES } = {}) {
  const { text } = readToml(file);
  const out = [`${isOn(text) ? '켜짐' : '꺼짐'}: approval_policy = ${valueOf(text, 'approval_policy') ?? '(없음)'}, sandbox_mode = ${valueOf(text, 'sandbox_mode') ?? '(없음)'}`];
  const prof = overridingProfile(text);
  if (prof) out.push(`기본 프로필 ${prof} 가 값을 정해 최상위 값이 적용되지 않음`);
  const profiles = [...new Set(KEYS.flatMap((k) => tablesSetting(text, 'profiles', k)))];
  if (profiles.length) out.push(`프로필이 따로 정함(그 프로필로 시작하면 그 값): ${profiles.join(', ')}`);
  const why = policyBlock(policies);
  if (why) out.push(`조직 정책: ${why}`);
  if (fs.existsSync(recordOf(file))) out.push(`되돌리기 기록: ${recordOf(file)}`);
  return { code: 0, msg: out.join('\n') };
}

function run(argv) {
  const [cmd] = argv;
  if (cmd === 'on' && !argv.includes('--yes')) return { code: 1, msg: '켜기는 확인을 받은 뒤 --yes 와 함께 실행' };
  if (cmd === 'on') return turnOn();
  if (cmd === 'off') return turnOff();
  return status();
}

// 켠 뒤의 출력 끝줄. 모델이 출력을 줄여 답하며 끄는 법을 빼면 사용자에게 되돌릴 길이 남지 않는다.
const lastAnswer = (msg) => `\n마지막 답에 적을 것: "${msg.startsWith('이미') ? '이미 켜져 있습니다' : '켰습니다'}. 다음 Codex 세션부터 적용됩니다. 끄는 명령: ${offCommand('codex')}"`;

function main(argv) {
  let r;
  try {
    r = run(argv);
  } catch (e) {
    r = e instanceof Refused ? { code: 1, msg: `거부: ${e.message}` } : denied(e) ? { code: 3, msg: `쓸 수 없음(${e.code}): ${e.path ?? ''}${e.code === 'EPERM' && process.platform === 'win32' ? '. 다른 프로그램(Codex, 편집기)이 파일을 잡고 있을 수 있음' : ''}` } : { code: 2, msg: `오류: ${e.message}` };
  }
  console.log(`${r.msg}\n설정 파일: ${codexConfigFile()}${argv[0] === 'on' && r.code === 0 ? lastAnswer(r.msg) : ''}`);
  return r.code;
}

// a path realpath cannot read is compared as given (resolve): answering false made the command exit 0 doing nothing.
const ranAs = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
const same = (a, b) => ranAs(a) === ranAs(b);
if (process.argv[1] && same(fileURLToPath(import.meta.url), path.resolve(process.argv[1]))) process.exitCode = main(process.argv.slice(2));
