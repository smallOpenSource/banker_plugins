#!/usr/bin/env node
/*
 * banker progress (Codex) - 지금 Codex 세션의 진행 상황을 텍스트 트리로 보인다. Claude Code 의 /progress 패널에 해당한다.
 *
 * 읽는 것은 이 세션의 기록(rollout) 하나다. Codex 는 셸에 CODEX_THREAD_ID 를 주고, 그 id 가 rollout 파일 이름 끝에 있다.
 *  - 계획: 이 세션이 도구 호출(exec_command 의 명령, apply_patch 의 파일 머리)로 다룬 마지막 계획 파일(.omx/plans/*.md,
 *    .omc/plans/*.md, docs/superpowers/plans/*.md, ~/.claude/plans/*.md, prd.json, ultragoal/goals.json). 트리 엔진은
 *    Claude Code 패널과 같은 progress-plan.mjs(hooks/progress-plan.mjs 의 같은 사본, scripts/sync-adapter.js 가 지킴).
 *  - 단계: 마지막 update_plan 의 계획. 없으면 이 세션에서 사용자가 입력한 요청.
 *  - 하위 목록: 진행 중인 단계(없으면 마지막 요청) 뒤의 최근 도구 호출. 이 도구 자신을 부른 것은 뺀다.
 * 파일은 읽기만 한다. --pane 만 tmux 칸을 열고 닫는다.
 *
 * 사용: node progress.mjs [--depth N] [--rollout FILE] [--follow] [--pane on|off]
 */
import { spawnSync } from 'node:child_process';
import { closeSync, constants, existsSync, fstatSync, openSync, readdirSync, readSync, realpathSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { clip, fit, parsePlan, planKind } from './progress-plan.mjs';

const MAX_READ = 32 << 20;
const PLAN_READ = 1 << 20;
const RECENT_CALLS = 5;
const RECENT_PROMPTS = 10;
const PANE_TITLE = 'banker-progress';
const ID_RE = /^[0-9A-Za-z-]{8,64}$/;

// 계획 파일인지: Claude Code 패널의 규칙에 OMX 의 계획 폴더(.omx/plans)를 더한다. 'plan', 'weak', null.
// CLAUDE_CONFIG_DIR 이 있으면 그 폴더의 plans/ 도 본다.
export function codexPlanKind(path, env = process.env) {
  const p = String(path ?? '').replaceAll('\\', '/');
  return planKind(p.replace(/\/\.omx\/plans\//, '/.omc/plans/'), env.CLAUDE_CONFIG_DIR ? resolve(env.CLAUDE_CONFIG_DIR) : '');
}

export function rolloutFor(thread, env = process.env) {
  if (!ID_RE.test(thread ?? '')) return null;
  const root = join(env.CODEX_HOME || join(homedir(), '.codex'), 'sessions');
  const hits = [];
  for (const y of list(root)) for (const m of list(join(root, y))) for (const d of list(join(root, y, m))) {
    for (const f of list(join(root, y, m, d))) if (f.startsWith('rollout-') && f.endsWith(`-${thread}.jsonl`)) hits.push(join(root, y, m, d, f));
  }
  return hits.sort().at(-1) ?? null;
}

function list(dir) {
  try { return readdirSync(dir).sort(); } catch { return []; }
}

// 일반 파일만 연다: 기다리지 않게 O_NONBLOCK 으로 열고, 연 것이 일반 파일인지 fstat 으로 본다. 아니면 null.
function openRegular(file) {
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  if (fstatSync(fd).isFile()) return fd;
  closeSync(fd);
  return null;
}

// 일반 파일의 끝 max 바이트를 줄로. 앞에서 잘린 첫 줄은 버린다.
export function tail(file, max = MAX_READ) {
  const fd = openRegular(file);
  if (fd === null) return [];
  try {
    const size = fstatSync(fd).size;
    const start = Math.max(0, size - max);
    const buf = Buffer.alloc(size - start);
    readSync(fd, buf, 0, buf.length, start);
    const lines = buf.toString('utf8').split('\n');
    if (start > 0) lines.shift();
    lines.cut = start > 0; // 앞쪽을 읽지 않았는지
    return lines;
  } finally {
    closeSync(fd);
  }
}

// 기록 첫 줄(session_meta)의 Codex 판. 끝만 읽은 기록에서도 판을 알기 위해 앞에서 따로 읽는다.
function headVersion(file) {
  const fd = openRegular(file);
  if (fd === null) return '';
  try {
    const buf = Buffer.alloc(Math.min(fstatSync(fd).size, 8 << 20));
    readSync(fd, buf, 0, buf.length, 0);
    const rec = json(buf.toString('utf8').split('\n')[0]);
    return rec?.type === 'session_meta' ? String(rec.payload?.cli_version ?? '?') : '';
  } finally {
    closeSync(fd);
  }
}

const json = (text) => { try { return JSON.parse(text); } catch { return null; } };

// rollout 줄에서 이 도구가 쓰는 기록만: 세션 머리, 사용자 요청, 도구 호출.
export function records(lines) {
  const out = { cwd: '', version: '', prompts: [], calls: [], plan: null, planAt: -1 };
  for (const line of lines) {
    if (!line.includes('"session_meta"') && !line.includes('"user_message"') && !line.includes('"UserMessage"') && !line.includes('_call"')) continue;
    const rec = json(line);
    const p = rec?.payload;
    if (!p || typeof p !== 'object') continue;
    if (rec.type === 'session_meta') [out.cwd, out.version] = [String(p.cwd ?? ''), String(p.cli_version ?? '?')];
    else if (rec.type === 'event_msg' && p.type === 'user_message' && typeof p.message === 'string') takePrompt(out, p.message);
    else if (rec.type === 'event_msg' && p.type === 'item_completed' && p.item?.type === 'UserMessage') takePrompt(out, itemText(p.item));
    else if (rec.type === 'response_item' && /_call$/.test(String(p.type))) takeCall(out, p);
  }
  return out;
}

// Codex 0.160 은 사용자 글을 item_completed 의 UserMessage 로 쓴다. 두 형식이 함께 오면 같은 글은 한 번만.
const itemText = (item) => (Array.isArray(item.content) ? item.content.map((c) => (typeof c?.text === 'string' ? c.text : '')).join('\n') : '');
function takePrompt(out, text) {
  const last = out.prompts.at(-1);
  if (text && !(last && last.text === text && last.at === out.calls.length)) out.prompts.push({ text, at: out.calls.length });
}

function takeCall(out, p) {
  const name = typeof p.name === 'string' && p.name ? p.name : String(p.type).slice(0, -5);
  if (name === 'update_plan') {
    const plan = json(p.arguments)?.plan;
    if (Array.isArray(plan)) [out.plan, out.planAt] = [plan.filter((s) => s && typeof s.step === 'string'), out.calls.length];
    return;
  }
  const args = typeof p.arguments === 'string' ? json(p.arguments) ?? {} : {};
  const input = typeof p.input === 'string' ? p.input : '';
  out.calls.push({ name, cmd: typeof args.cmd === 'string' ? args.cmd : '', workdir: typeof args.workdir === 'string' ? args.workdir : '', input });
}

// 한 도구 호출이 다룬 파일 경로들(명령의 낱말, apply_patch 의 파일 머리). Codex 0.160 은 도구를 코드로 부르므로
// (`exec` 의 입력 `tools.exec_command({cmd:'...'})`) 그 입력의 낱말도 본다.
export function pathsOf(call, cwd) {
  // The code input is JS source, so a Windows path in it has each backslash written twice.
  const code = call.name === 'apply_patch' ? '' : call.input.replace(/\\\\/g, '\\');
  const words = `${call.cmd} ${code}`.match(/[^\s'"`;|&<>(){},]+\.(?:md|json)\b/g) ?? [];
  // 따옴표로 감싼 경로는 띄어쓰기가 있어도 하나로 본다
  const quoted = [...`${call.cmd} ${code}`.matchAll(/(['"])([^'"`\n]+\.(?:md|json))\\?\1/g)].map((m) => m[2]).filter((w) => w.includes(' '));
  const heads = [...call.input.matchAll(/^\*\*\* (?:Add|Update) File: (.+)$/gm)].map((m) => m[1].trim());
  const base = call.workdir || cwd;
  return [...words, ...quoted, ...heads].map((w) => (w.startsWith('~/') ? join(homedir(), w.slice(2)) : isAbsolute(w) || !base ? w : resolve(base, w)));
}

// 이 세션이 마지막으로 다룬 계획 파일. 리뷰 기록 같은 약한 계획은 다른 계획이 없을 때만.
export function lastPlan(calls, cwd) {
  let weak = null;
  for (let i = calls.length - 1; i >= 0; i--) {
    for (const path of pathsOf(calls[i], cwd).reverse()) {
      const kind = codexPlanKind(path);
      if (kind === 'plan' && existsSync(path)) return path;
      if (kind === 'weak' && !weak && existsSync(path)) weak = path;
    }
  }
  return weak;
}

function readPlan(path) {
  try {
    const fd = openRegular(path);
    if (fd === null) return null;
    try {
      const buf = Buffer.alloc(Math.min(fstatSync(fd).size, PLAN_READ));
      readSync(fd, buf, 0, buf.length, 0);
      return parsePlan(path, buf.toString('utf8'));
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
}

const BOX = { completed: '[x]', in_progress: '[>]', pending: '[ ]' };
const box = (status) => BOX[status] ?? '';
const one = (text, n) => clip(String(text ?? '').replace(/\s+/g, ' ').trim(), n);

function nodeText(n) {
  const t = n.text || (Array.isArray(n.parts) ? n.parts.join(' ') : '') || n.name || n.head || '';
  return [box(n.status), n.kind === 'item' && !n.status && n.marker ? (/\d/.test(n.marker) ? `${n.marker}.` : '-') : '', one(t, 100), n.count ? `(${n.count})` : '']
    .filter(Boolean).join(' ');
}

export function renderTree(nodes, depth, out = [], level = 0) {
  for (const n of nodes) {
    out.push(`${'  '.repeat(level + 1)}${nodeText(n)}`);
    if (n.children?.length && level + 1 < depth) renderTree(n.children, depth, out, level + 1);
    else if (n.children?.length) out[out.length - 1] += ` (+${n.children.length})`;
  }
  return out;
}

// 한 도구 호출의 한 줄. 코드로 부른 도구는 그 안의 도구 이름과 cmd 를 보인다.
function callLine(c) {
  const inner = c.input.match(/\btools\.(\w+)\(\{\s*cmd:\s*(['"`])((?:\\.|(?!\2).){0,200})/);
  const name = inner ? inner[1] : c.name;
  const what = c.cmd || (inner ? inner[3].replace(/\\(.)/g, '$1') : c.input.match(/^\*\*\* \w+ File: .+$/m)?.[0] ?? '');
  return `      - ${name}${what ? `: ${one(what, 80)}` : ''}`;
}

// 이 스킬의 progress.mjs 를 돌리기만 한 호출인지. 스킬로 부르면 늘 마지막 호출이고, 사용자에게 알려 주는 것이 없다.
// 자리는 npm 길(banker-progress)과 플러그인 길(codex/skills/progress)만 본다. 다른 일을 함께 한 명령은 아니다.
const SELF_RE = /\/(?:banker-progress|codex\/skills\/progress)\/scripts\/progress\.mjs$/;
const ESCAPED = { n: '\n', r: '\r', t: '\t' };
function shellCommand(c) {
  if (c.cmd || c.name === 'apply_patch' || (c.input.match(/\btools\.\w+\(/g) ?? []).length !== 1) return c.cmd;
  const m = c.input.match(/\btools\.exec_command\(\{[^]*?\bcmd["']?\s*:\s*(["'`])((?:\\[^]|(?!\1)[^\\])*)\1/);
  return m ? m[2].replace(/\\([^])/g, (_, ch) => ESCAPED[ch] ?? ch) : '';
}
function isSelf(c) {
  if (!`${c.cmd}${c.input}`.includes('progress.mjs')) return false;
  const cmd = shellCommand(c).trim().replace(/\s*;\s*exit \$LASTEXITCODE$/i, '').replace(/\s+2>&1$/, '').replace(/^&\s+/, '').replaceAll('\\', '/');
  if (/[;&|<>`\r\n]|\$\(/.test(cmd)) return false;
  const [program = '', script = ''] = (cmd.match(/"[^"]*"|'[^']*'|[^\s"']+/g) ?? []).map((w) => w.replace(/^(["'])(.*)\1$/, '$2'));
  return /(?:^|\/)node(?:\.exe)?$/i.test(program) && SELF_RE.test(script);
}
const recentCalls = (calls) => calls.filter((c) => !isSelf(c)).slice(-RECENT_CALLS).map(callLine);

function stepLines(r) {
  const out = [];
  if (r.plan) {
    out.push('단계 (update_plan)');
    const current = r.plan.findIndex((s) => s.status === 'in_progress');
    r.plan.forEach((s, i) => {
      out.push(`  ${box(s.status) || '[ ]'} ${one(s.step, 100)}`);
      if (i === current) out.push(...recentCalls(r.calls.slice(r.planAt)));
    });
    return out;
  }
  const prompts = r.prompts.slice(-RECENT_PROMPTS);
  out.push(prompts.length ? '요청 (update_plan 없음)' : '요청 없음');
  prompts.forEach((p, i) => {
    const last = i === prompts.length - 1;
    out.push(`  ${last ? '[>]' : '[x]'} ${one(p.text, 100)}`);
    if (last) out.push(...recentCalls(r.calls.slice(p.at)));
  });
  return out;
}

// rollout 하나를 진행 상황 글로.
export function render(file, depth = 2, max = MAX_READ) {
  const rec = readRecord(file, max);
  return renderRecord(file, rec, lastPlan(rec.calls, rec.cwd), depth);
}

// 기록에서 이 도구가 쓰는 것(records)과, 끝만 읽었는지(cut).
export function readRecord(file, max = MAX_READ) {
  const lines = tail(file, max);
  const r = records(lines);
  r.cut = Boolean(lines.cut);
  if (r.cut) r.version = headVersion(file);
  return r;
}

export function renderRecord(file, r, planPath, depth) {
  const out = [`진행 상황 (${file.split(/[\\/]/).at(-1).slice(-42, -6)})`];
  const plan = planPath && readPlan(planPath);
  if (plan) {
    out.push(`계획: ${clip(planPath, 200)}${plan.hasStates ? `  ${plan.done}/${plan.total}` : ''}`);
    out.push(...renderTree(plan.tree, depth));
    if (plan.treeCut) out.push('  (계획이 길어 일부만 보임)');
  } else out.push('계획 파일 없음');
  out.push('', ...stepLines(r));
  // Codex 세션은 언제나 사용자 글로 시작한다. 하나도 못 읽었으면 이 Codex 판의 기록 형식이 바뀐 것이라 빈 결과로 넘기지 않는다.
  if (r.version && !r.prompts.length && r.cut) out.push('', '참고: 기록이 32 MB 를 넘어 끝부분만 읽었고, 그 안에는 사용자 요청이 없음');
  else if (r.version && !r.prompts.length) {
    out.push('', `경고: 이 Codex ${r.version} 기록에서 사용자 요청을 하나도 읽지 못함. 기록 형식이 바뀌었을 수 있음(banker 업데이트 확인)`);
  }
  return out.join('\n');
}

function opt(argv, name, fallback) {
  const i = argv.indexOf(name);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : fallback;
}

// tmux runs from the home folder: Windows (psmux) looks for a bare program name in the working folder first.
const tmux = (args, opts = {}) => spawnSync('tmux', args, { cwd: existsSync(homedir()) ? homedir() : tmpdir(), stdio: ['ignore', 'pipe', 'pipe'], ...opts });

function pane(mode, file, depth) {
  if (!process.env.TMUX) return 'tmux 안이 아니라 칸을 열 수 없음. 진행 상황은 이 출력으로 봄';
  const ids = tmux(['list-panes', '-F', '#{pane_id} #{pane_title}'], { encoding: 'utf8' });
  if (ids.status !== 0) return `tmux 에 닿지 못함(${(ids.stderr || '').trim() || ids.error?.code}). 샌드박스 밖 실행 승인이 필요할 수 있음`;
  for (const l of ids.stdout.split('\n')) if (l.endsWith(` ${PANE_TITLE}`)) tmux(['kill-pane', '-t', l.split(' ')[0]]);
  if (mode === 'off') return 'progress 칸을 닫음';
  const me = fileURLToPath(import.meta.url);
  const cmd = [process.execPath, me, '--follow', '--rollout', file, '--depth', String(depth)].map((a) => `'${a.replaceAll("'", "'\\''")}'`).join(' ');
  const r = tmux(['split-window', '-h', '-d', '-l', '40%', '-P', '-F', '#{pane_id}', cmd], { encoding: 'utf8' });
  if (r.status !== 0) return `칸을 열지 못함(${(r.stderr || '').trim()})`;
  tmux(['select-pane', '-t', r.stdout.trim(), '-T', PANE_TITLE]);
  return 'progress 칸을 오른쪽에 엶(2초마다 갱신). 닫기: --pane off';
}

// --follow 의 한 번 그리기. 기록(크기, 바뀐 시각)이 그대로면 기록을 다시 읽지 않고(2초마다 32 MB 를 읽지 않게),
// 계획 파일의 바뀐 시각과 칸 폭까지 그대로면 다시 그리지도 않는다. 계획 파일만 바뀌어도 다음 2초 안에 다시 그린다.
// read 는 기록 읽기(시험이 횟수를 셈), write 는 화면 쓰기.
export function follower(file, depth, { read = readRecord, write = (t) => process.stdout.write(t), columns = () => process.stdout.columns } = {}) {
  let seen = '';
  let recKey = null;
  let rec = null;
  return () => {
    const now = statKey(file);
    let text;
    try {
      if (now !== recKey) [rec, recKey] = [read(file), now];
      const planPath = lastPlan(rec.calls, rec.cwd);
      const key = `${now}|${planPath}|${statKey(planPath)}|${columns()}`;
      if (key === seen) return false;
      seen = key;
      text = renderRecord(file, rec, planPath, depth);
    } catch (e) {
      [recKey, seen] = [null, ''];
      text = `읽지 못함: ${e.message}`;
    }
    const width = columns() || 80;
    write(`\x1b[2J\x1b[H${text.split('\n').map((l) => fit(l, width)).join('\n')}\n`);
    return true;
  };
}

function statKey(path) {
  if (!path) return '';
  try { const st = statSync(path); return `${st.size}:${st.mtimeMs}`; } catch { return 'gone'; }
}

function follow(file, depth) {
  const draw = follower(file, depth);
  draw();
  setInterval(draw, 2000);
}

function main(argv) {
  const depth = Math.max(1, Math.min(9, Number.parseInt(opt(argv, '--depth', '2'), 10) || 2));
  const file = opt(argv, '--rollout', null) ?? rolloutFor(process.env.CODEX_THREAD_ID);
  if (!file) {
    console.error('Codex 세션 기록을 찾지 못함: Codex 안(CODEX_THREAD_ID)에서 실행하거나 --rollout FILE 을 줌');
    return 2;
  }
  if (argv.includes('--follow')) return follow(file, depth);
  if (argv.includes('--pane')) {
    console.log(pane(opt(argv, '--pane', 'on') === 'off' ? 'off' : 'on', file, depth));
    return 0;
  }
  console.log(render(file, depth));
  return 0;
}

// 직접 실행일 때만 main. 경로에 링크가 있어도(~/.codex 가 링크인 경우) 같은 파일로 본다.
// a path realpath cannot read is compared as given (resolve): answering false made the command exit 0 doing nothing.
const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
const same = (a, b) => ranAs(a) === ranAs(b);
if (process.argv[1] && same(fileURLToPath(import.meta.url), resolve(process.argv[1]))) {
  const code = main(process.argv.slice(2));
  if (typeof code === 'number') process.exitCode = code;
}
