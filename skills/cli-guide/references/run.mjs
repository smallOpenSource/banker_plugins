// 문서의 명령을 글자 그대로, 그 칸의 셸로 돌림. git 은 시험용 저장소로만 가게 하고, 갈 곳이 다르면 돌리기 전에 멈춤.
// 도구 호출마다 새 셸이 떠서 환경 변수가 이어지지 않으므로, 설정과 확인과 실행을 이 프로세스 하나가 함께 함
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { listBlocks } from './blocks.mjs';
import { Fail, readText, writeWhole } from './common.mjs';
import { addRun, addSeen } from './record.mjs';
import { scriptText } from './script.mjs';
import { wipes } from './wipe.mjs';

const WIN = process.platform === 'win32';

// ---------- 셸

// Windows 의 bash 는 WSL 일 수 있고, WSL 에는 환경 변수가 안 넘어가 진짜 저장소로 감. Git Bash 만 씀
function gitBash(name) {
  const at = String(spawnSync('git', ['--exec-path'], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).stdout ?? '').trim();
  const roots = [...(at ? [path.resolve(at, '../../..'), path.resolve(at, '../..')] : []), ...[process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean).map((d) => path.join(d, 'Git'))];
  const found = roots.map((d) => path.join(d, 'bin', `${name}.exe`)).find((f) => fs.existsSync(f));
  if (!found) throw new Fail(3, `Git Bash 의 ${name} 를 못 찾음`, 'Git for Windows 가 있는 PC 에서 돌림');
  return found;
}

// 돌려주는 것: { exe, args, input }. cmd 는 붙여 넣은 것과 같게 한 줄씩 읽힘: 배치 파일로 돌리면 %i 가 안 되고, npm 같은 .cmd 뒤의 줄이 빠짐.
// chcp 는 표준 입력을 삼키므로 <nul 을 줌. 안 주면 뒤의 명령이 하나도 안 돌고 0 으로 끝남
function shellFor(lang, file) {
  if (['bat', 'cmd'].includes(lang)) {
    if (!WIN) throw new Fail(3, 'cmd 명령은 Windows 에서만 돌림', 'blocks --n 번호 --to <파일> 로 뽑아 Windows 에서 돌리고 note 로 적음');
    return { exe: process.env.ComSpec ?? 'cmd.exe', args: ['/d', '/q', '/k', 'chcp 65001 <nul >nul'], input: file };
  }
  if (['powershell', 'ps1', 'pwsh'].includes(lang)) return { exe: WIN && lang !== 'pwsh' ? 'powershell.exe' : 'pwsh', args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file] };
  return { exe: WIN && lang !== 'zsh' ? gitBash(lang) : lang, args: [file] };
}

// 표준 입력으로 읽는 cmd 는 /q 여도 줄마다 프롬프트를 출력 앞에 붙임. 줄바꿈만 찍게 함. Windows 는 변수 이름의 대소문자를 안 가림
const cmdEnv = (env) => ({ ...Object.fromEntries(Object.entries(env).filter(([k]) => !/^PROMPT$/i.test(k))), PROMPT: '$_' });

// out: 출력을 받을 곳 둘(stdout, stderr)
function start({ exe, args, input }, env, out) {
  const stdin = input ? fs.openSync(input, 'r') : 'ignore';
  try {
    return spawnSync(exe, args, { env: input ? cmdEnv(env) : env, windowsHide: true, windowsVerbatimArguments: Boolean(input), stdio: [stdin, ...out] });
  } finally { if (input) fs.closeSync(stdin); }
}

// 출력을 화면에 그대로 보이면서 파일에도 남김. 관으로 받으면 뒤에서 계속 도는 명령(서버)이 관을 잡아 끝나지 않으므로 파일로 받아 옮겨 찍음
async function follow({ exe, args, input }, env, files) {
  const outs = files.map((f) => fs.openSync(f, 'w+')), stdin = input ? fs.openSync(input, 'r') : 'ignore', at = files.map(() => 0), buf = Buffer.alloc(65536);
  const pump = () => outs.forEach((fd, i) => {
    for (let n; (n = fs.readSync(fd, buf, 0, buf.length, at[i])) > 0; at[i] += n) (i ? process.stderr : process.stdout).write(Buffer.from(buf.subarray(0, n)));
  });
  const timer = setInterval(pump, 100);
  try {
    return await new Promise((ok) => {
      const c = spawn(exe, args, { env: input ? cmdEnv(env) : env, windowsHide: true, windowsVerbatimArguments: Boolean(input), stdio: [stdin, ...outs] });
      c.on('error', (error) => ok({ error })).on('exit', (status, signal) => ok({ status, signal }));
    });
  } finally {
    clearInterval(timer);
    pump();
    [...outs, ...(input ? [stdin] : [])].forEach((fd) => fs.closeSync(fd));
  }
}

// ---------- 시험용 git 설정

const PROBE = 'cli-guide-probe:', quoted = (s) => `"${s.replace(/[\\"]/g, '\\$&')}"`, slashed = (p) => p.replace(/\\/g, '/');

// 진짜 저장소가 이 PC 의 폴더 주소인 때까지 막음. 다른 주소는 GIT_ALLOW_PROTOCOL 이 막음
const HOOK = `#!/bin/sh
grep -qxF -- "$2" "\${0%/*}/allowed" && exit 0
echo "cli-guide: 시험용 저장소가 아니라 보내지 않음: $2" >&2
exit 1
`;

function bareUrl(dir) {
  const r = spawnSync('git', ['-C', dir, 'rev-parse', '--is-bare-repository'], { encoding: 'utf8', env: cleanEnv(), windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  if (String(r.stdout ?? '').trim() !== 'true') throw new Fail(2, `시험용 bare 저장소가 아님: ${dir}`, '원본의 사본이면 git clone --bare <원본 폴더> <시험용 폴더>, 빈 것이면 git init --bare <시험용 폴더>');
  return pathToFileURL(path.resolve(dir)).href;
}

// 한 번 준 짝은 lab 에 남아 다음 run 에도 쓰임. { 문서의 주소: 시험용 저장소의 file:// 주소 }
function repoPairs(lab, given) {
  const file = path.join(lab, 'repos.json'), pairs = fs.existsSync(file) ? JSON.parse(readText(file)) : {};
  for (const s of given ?? []) {
    const [, from, dir] = /^([^=\s]+)=(.+)$/s.exec(s) ?? [];
    if (!from) throw new Fail(2, `--repo 의 꼴이 틀림: ${s}`, '--repo "<문서의 주소>=<시험용 bare 저장소 폴더>"');
    pairs[from] = bareUrl(dir);
  }
  writeWhole(file, `${JSON.stringify(pairs, null, 2)}\n`);
  return pairs;
}

// 문서의 git config --global 이 여기에 쌓이도록 .gitconfig 는 처음 한 번만 만듦
function writeLab(lab, given) {
  const pairs = repoPairs(lab, given), at = (...p) => path.join(lab, ...p), mark = pathToFileURL(at('probe')).href;
  const rows = [[PROBE, mark], ...Object.entries(pairs)].map(([from, to]) => `[url ${quoted(to)}]\n\tinsteadOf = ${quoted(from)}\n`);
  writeWhole(at('repos.gitconfig'), rows.join(''));
  writeWhole(at('hooks', 'allowed'), `${Object.values(pairs).join('\n')}\n`);
  writeWhole(at('hooks', 'pre-push'), HOOK);
  fs.chmodSync(at('hooks', 'pre-push'), 0o755);
  if (!fs.existsSync(at('.gitconfig'))) writeWhole(at('.gitconfig'), `[user]\n\tname = cli-guide\n\temail = cli-guide@example.invalid\n[core]\n\thooksPath = ${quoted(slashed(at('hooks')))}\n[include]\n\tpath = repos.gitconfig\n`);
  return { pairs, mark };
}

const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));

// file 밖의 길(https, ssh)은 git 이 스스로 거절함
const labEnv = (lab) => ({ ...cleanEnv(), GIT_CONFIG_GLOBAL: path.join(lab, '.gitconfig'), GIT_ALLOW_PROTOCOL: 'file', GIT_TERMINAL_PROMPT: '0' });

// GIT_CONFIG_GLOBAL 을 모르는 git(2.32 미만)은 홈의 설정을 읽음
function homeEnv(lab) {
  const env = Object.fromEntries(Object.entries(labEnv(lab)).filter(([k]) => !/^(?:HOME|XDG_CONFIG_HOME)$/i.test(k)));
  return { ...env, HOME: lab, XDG_CONFIG_HOME: lab };
}

// ---------- 돌리기 전에 갈 주소를 물어 봄

// 시험용 설정은 환경 변수로 넘어감. 그것을 지우거나 바꾸는 명령에는 닿지 않아 진짜 저장소로 갈 수 있음
const ESCAPES = /\b(?:sudo|doas|su|wsl(?:\.exe)?|ssh|docker|podman|kubectl)\s[^\n]*\bgit\s|\benv\s+(?:\S+\s+)*(?:-i|-u|--ignore-environment|--unset)\b|\bGIT_(?:ALLOW_PROTOCOL|CONFIG\w*)\b|\bHOME=|\binsteadOf\b|\bhooksPath\b|\bpush\b[^\n]*--no-verify\b/i;
const TALKS = /\bgit\b.*\b(?:clone|fetch|pull|push|ls-remote|remote|submodule|archive)\b/;

function addressesIn(b) {
  const parts = b.text.replace(/[\\^`][ \t]*\n\s*/g, ' ').split(/&&|\|\||[;|&\n]/).filter((s) => TALKS.test(s));
  const seen = parts.flatMap((s) => s.match(/(?:\b[a-z][a-z0-9+.-]*:\/\/|\b[\w-]+@[\w.-]+:)[^\s"'<>()]+/gi) ?? []);
  return [...new Set([...seen, ...b.repos.filter((r) => parts.some((s) => s.includes(r)))])];
}

// 명령을 돌릴 바로 그 셸과 환경에서 물음. 네트워크를 쓰지 않음.
// 첫 줄: 없는 길을 청함. GIT_ALLOW_PROTOCOL 이 먹으면 "not allowed", 아니면 그런 명령이 없다는 글. ext 는 설정이 없어도 거절돼 못 가름
function ask(b, lab, env, list) {
  const file = path.join(lab, `ask.${b.ext}`), text = ['git ls-remote "cli-guide-none::x"', ...[PROBE, ...list].map((a) => `git ls-remote --get-url "${a}"`)].join('\n');
  writeWhole(file, scriptText(b.lang, text));
  const [out, err] = ['out', 'err'].map((x) => path.join(lab, `ask.${x}`)), fds = [out, err].map((f) => fs.openSync(f, 'w'));
  let r;
  try { r = start(shellFor(b.lang, file), { ...env, LC_ALL: 'C' }, fds); } finally { fds.forEach((fd) => fs.closeSync(fd)); }
  if (r.error) throw new Fail(3, `셸을 못 띄움: ${r.error.message}`, `${b.shell} 이 있는 PC 에서 돌림`);
  return { goes: fs.readFileSync(out, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter(Boolean), refuses: /not allowed/.test(fs.readFileSync(err, 'utf8')) };
}

function testEnv(b, lab, { pairs, mark }) {
  if (!/\bgit\b/.test(b.text)) return labEnv(lab);
  if (ESCAPES.test(b.text.replace(/[\\^`][ \t]*\n\s*/g, ' '))) throw new Fail(2, '시험용 git 설정이 닿지 않는 명령이라 돌리지 않음(sudo, ssh, 컨테이너, GIT_ 변수나 훅을 바꾸는 것)', '시험용 서버에서 돌리고 note 로 적거나, 못 돌리면 "정상(예상, 확인 전)" 으로 적음');
  const list = addressesIn(b), allowed = Object.values(pairs);
  for (const env of [labEnv(lab), homeEnv(lab)]) {
    const { goes, refuses } = ask(b, lab, env, list);
    if (!goes.includes(mark)) continue;
    if (!refuses) throw new Fail(3, 'git 이 너무 낮아 시험용 저장소로만 가게 할 수 없음', 'git 2.6 이상이 있는 곳에서 돌림');
    const urls = goes.slice(goes.indexOf(mark) + 1), lost = list.filter((a, i) => !allowed.some((u) => urls[i]?.startsWith(u)));
    if (lost.length) throw new Fail(2, `시험용 저장소로 가지 않는 주소라 돌리지 않음: ${lost.join(', ')}`, '--repo "<그 주소>=<시험용 bare 저장소 폴더>" 를 붙임. 한 번 주면 다음 run 에도 쓰임');
    return env;
  }
  throw new Fail(3, '이 셸의 git 이 시험용 설정을 읽지 않아 돌리지 않음', '진짜 저장소로 갈 수 있음. git 이 있는지, 셸의 시작 파일이 GIT_ 변수를 바꾸는지 봄');
}

// ---------- run

const FAILED = '화면의 글이 문서에 적은 실패와 같은지 봄. 0 이 아닌 것이 맞는 명령이면 note 로 적음. "transport ... not allowed" 나 "시험용 저장소가 아니라" 가 보이면 그 주소를 --repo 로 줌';

// cmd 가 끝 줄(script.mjs)까지 읽었는지. 표준 입력을 읽는 명령(ssh, sort)이 뒤의 줄을 삼키면 안 돌고도 0 으로 끝남
const CUT_SHORT = '앞의 명령이 표준 입력을 읽어 뒤의 줄이 안 돌았거나 문서의 exit 로 끝남. 돌린 것으로 적지 않음. 터미널에 붙여 넣어 확인한 뒤 note 로 적음';

const WIPE_NEXT = '지울 자리가 임시 폴더 안이거나 --set 으로 준 시험용 폴더 안의 절대 경로일 때만 돌림. 값을 바꿔 다시 돌리거나, 시험용 자리에서 직접 돌리고 note 로 적음';

// 올린 다음에 거절을 보려고 손으로 push 하는 일이 있었음
const PASSED = '화면의 글이 문서의 정상 줄과 같은지 봄. 종료 코드 0 은 마지막 명령의 것';
const PUSHED = '. 같은 이름의 거절을 보려면 --set 의 작업 폴더만 새 시험용 폴더로 바꿔 1번부터 run 으로 다시 돌림. 손으로 commit, push 하지 않음';

export async function run(dir, { n, set, repo }) {
  const [b] = listBlocks(dir, { set, only: n }), lab = path.join(dir, 'run');
  if (b.lang === 'text') throw new Fail(2, `${n} 번은 돌리는 명령이 아니라 넣을 내용(text)`, 'blocks --n 번호 --to <파일> 로 씀');
  const wipe = wipes(b, set);
  if (wipe) throw new Fail(2, `시험용이 아닌 자리를 지울 수 있는 명령이라 돌리지 않음: ${wipe}`, WIPE_NEXT);
  const env = testEnv(b, lab, writeLab(lab, repo)), file = path.join(lab, `${n}.${b.ext}`);
  const end = path.join(lab, 'end');
  if (fs.existsSync(end)) fs.unlinkSync(end);
  writeWhole(file, scriptText(b.lang, b.text, true));
  const outs = ['out', 'err'].map((x) => path.join(lab, `last.${x}`)), r = await follow(shellFor(b.lang, file), { ...env, CLI_GUIDE_END: end }, outs), data = { n: b.n, place: b.place, step: b.step, exit: r.status };
  if (r.error) throw new Fail(3, `셸을 못 띄움: ${r.error.message}`, `${b.shell} 이 있는 PC 에서 돌림`);
  addSeen(dir, b.key, outs.map((f) => fs.readFileSync(f, 'utf8')).join('\n'));
  process.stdout.write('\n'); // 줄바꿈 없이 끝난 출력에 JSON 이 붙지 않게
  if (r.status !== 0) return { code: 1, reason: `명령이 ${r.status ?? r.signal} 로 끝남: ${b.place} / ${b.step}`, next: FAILED, ...data };
  if (b.ext === 'cmd' && !fs.existsSync(end)) return { code: 1, reason: `끝 줄까지 가지 않음: ${b.place} / ${b.step}`, next: CUT_SHORT, ...data };
  return { reason: `돌림: ${b.place} / ${b.step}`, next: PASSED + (/\bgit\b[^\n]*\bpush\b/.test(b.text) ? PUSHED : ''), ...data, record: addRun(dir, b, { seen: true }) };
}
