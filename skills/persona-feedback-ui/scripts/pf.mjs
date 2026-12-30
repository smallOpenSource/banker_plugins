#!/usr/bin/env node
// pf.mjs: the one CLI entry of persona-feedback-ui. It only finds the module of a command, reads the arguments and
// turns the result into an exit code; the work is in lib/.
//
// Interface between pf.mjs and lib modules
//   export const commands = { 'preview check': { usage, options, run }, ... }
//   key      the exact command string of COMMANDS below, words split by one space
//   usage    what follows the command, for example '<change-set.json> [--run <dir>]'
//   options  the `options` object of node:util parseArgs: { run: { type: 'string' }, force: { type: 'boolean' } }.
//            An argument that is not listed ends with a message and exit code 2 before run is called
//   run      async ({ positionals, options, cwd, stdout, stderr }) => exit code (an integer is required)
//            positionals holds only what follows the command. run refuses positionals it does not use
// Conventions
//   A command that works in a run folder lists `run: { type: 'string' }` and calls resolveRun({ options, cwd }) of
//   lib/run-state.mjs: --run <dir>, or cwd when it holds run.json.
//   To stop with a message, throw new PfError(message, exitCode) of lib/run-state.mjs. Any other error ends with 2.
//   Use the given stdout and stderr (both have write), not console or process.exit.
// Exit codes: 0 ok, 1 a check failed or a Node below 22, 2 usage or file error, 3 vendored code or network error.
// This file has to load on an old Node to say which one is needed: it uses nothing that Node 16.7 lacks, and what needs
// more is imported only when a command runs.
import { existsSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const LIB = join(fileURLToPath(new URL('.', import.meta.url)), 'lib');

// Every command and the lib module that implements it. Modules load only when their command runs.
export const COMMANDS = {
  start: 'run-state.mjs',
  preflight: 'preflight.mjs',
  'explore open': 'explore.mjs',
  'explore snapshot': 'explore.mjs',
  'explore act': 'explore.mjs',
  'explore back': 'explore.mjs',
  'shoot cur': 'capture.mjs',
  'shoot aft': 'capture.mjs',
  'panel candidates': 'panel.mjs',
  'panel fetch': 'panel.mjs',
  'opinions assign': 'opinions.mjs',
  'opinions check': 'opinions.mjs',
  'items check': 'opinions.mjs',
  'wording extract': 'wording.mjs',
  'wording merge': 'wording.mjs',
  'wording tally': 'wording.mjs',
  'wording apply': 'wording.mjs',
  'preview check': 'preview.mjs',
  'preview build': 'preview.mjs',
  'preview candidates': 'preview.mjs',
  'preview combine': 'preview.mjs',
  'preview status': 'preview.mjs',
  'draft build': 'build-draft.mjs',
  'draft open': 'build-draft.mjs',
  'checkpoint open': 'checkpoint.mjs',
  'checkpoint answer': 'checkpoint.mjs',
  'modify compose': 'modify.mjs',
  'modify check': 'modify.mjs',
  compare: 'compare.mjs',
  report: 'build-reports.mjs',
  mirror: 'build-mirror.mjs',
  'briefing shoot': 'briefing-shoot.mjs',
  'briefing build': 'build-briefing.mjs',
  reviews: 'build-reviews.mjs',
  finish: 'gates.mjs',
  'verify-run': 'gates.mjs',
  stop: 'turn.mjs',
};

const HELP = `사용법: node pf.mjs <명령> [인자]

명령
${Object.keys(COMMANDS).map((c) => `  ${c}`).join('\n')}

명령별 인자: node pf.mjs <명령> --help
종료 코드: 0 정상, 1 검사 실패, 2 사용법 또는 파일 오류, 3 동봉 코드 또는 네트워크 오류
`;

// These end with lines of their own: the next phase, the models of the seats, the one command to run now, and what the report has to copy.
const OWN_END = ['start', 'draft open', 'briefing shoot', 'wording extract', 'wording merge', 'wording tally', 'finish', 'verify-run', 'stop'];
/** What a session does after this command, in the last lines: an agent acts on what it read last. '' outside a run folder. */
async function goOnAfter(name, code, options, cwd) {
  if (code > 1 || OWN_END.includes(name)) return '';
  const { goOn, resolveRun } = await import('./lib/run-state.mjs');
  try { return goOn(resolveRun({ options, cwd })); } catch { return ''; } // the command itself is done and has its exit code
}

/** Notes the session that works on the run, for the Stop hook. `stop` keeps what it wrote itself. */
async function noteAfter(name, code, options, cwd) {
  if (['stop', 'verify-run'].includes(name)) return;
  try {
    const [{ resolveRun }, { noteTurn }] = [await import('./lib/run-state.mjs'), await import('./lib/turn.mjs')];
    noteTurn(resolveRun({ options: { run: options.run ?? options.resume }, cwd }), code);
  } catch { /* no run folder, or it cannot be written */ }
}

/** Why the words about a picture are gone. A command that throws tells it too: the output of the one that did it may be lost. */
async function clearedAfter(name, options, cwd) {
  if (['stop', 'finish', 'verify-run'].includes(name)) return '';
  try {
    const [{ resolveRun }, { tellCleared }] = [await import('./lib/run-state.mjs'), await import('./lib/look.mjs')];
    return tellCleared(resolveRun({ options: { run: options.run ?? options.resume }, cwd }));
  } catch { return ''; } // no run folder, or it cannot be written
}

/** Runs one command and returns its exit code. libDir is replaced only by tests. */
export async function main(argv, { cwd = process.cwd(), stdout = process.stdout, stderr = process.stderr, libDir = LIB } = {}) {
  const stop = (message) => { stderr.write(`오류: ${message}\n`); return 2; };
  if (argv[0] === '--help' || argv[0] === '-h') { stdout.write(HELP); return 0; }
  if (!argv.length) { stderr.write(HELP); return 2; }
  const name = [argv.slice(0, 2).join(' '), argv[0]].find((c) => Object.prototype.hasOwnProperty.call(COMMANDS, c));
  if (!name) return stop(`모르는 명령 또는 인자: ${argv.slice(0, 2).join(' ')}. 목록은 --help`);

  const file = join(libDir, COMMANDS[name]);
  if (!existsSync(file)) return stop(`${name} 명령을 실행할 수 없음. lib/${COMMANDS[name]} 파일이 없음`);
  try {
    const { parseArgs } = await import('node:util');
    const command = (await import(pathToFileURL(file).href)).commands?.[name];
    if (!command) return stop(`${name} 명령을 실행할 수 없음. lib/${COMMANDS[name]} 에 이 명령이 없음`);
    const usage = `사용법: node pf.mjs ${name} ${command.usage}`.trimEnd();
    let args;
    try {
      args = parseArgs({ args: argv.slice(name.split(' ').length), options: { ...command.options, help: { type: 'boolean', short: 'h' } }, allowPositionals: true });
    } catch (e) {
      const arg = /'([^']+)'/.exec(e.message)?.[1] ?? '';
      return stop(`${e.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' ? '모르는 인자' : '값이 잘못된 인자'}: ${arg}\n${usage}`);
    }
    if (args.values.help) { stdout.write(`${usage}\n`); return 0; }
    let code = 2;
    try { code = await command.run({ positionals: args.positionals, options: { ...args.values }, cwd, stdout, stderr }); } finally { await noteAfter(name, code, args.values, cwd); stdout.write(await clearedAfter(name, args.values, cwd)); }
    if (!Number.isInteger(code)) return stop(`${name} 명령이 종료 코드를 돌려주지 않음`);
    stdout.write(await goOnAfter(name, code, args.values, cwd));
    return code;
  } catch (e) {
    stderr.write(`오류: ${e?.message ?? e}\n`);
    return Number.isInteger(e?.exitCode) && e.exitCode > 0 ? e.exitCode : 2;
  }
}

// real paths on both sides: node runs a script reached through a link by its real path. A name realpath cannot read
// is compared as given, so importing this file never throws.
const ranAs = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && ranAs(process.argv[1]) === ranAs(fileURLToPath(import.meta.url))) {
  const old = Number(process.versions.node.split('.')[0]) < 22;
  if (old) process.stderr.write(`오류: Node 22 이상 필요(지금 ${process.versions.node}). setup-node 로 설치\n`);
  process.exitCode = old ? 1 : await main(process.argv.slice(2));
}
