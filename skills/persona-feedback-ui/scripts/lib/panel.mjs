// panel.mjs: pf.mjs panel candidates, panel fetch. The people come from persona-source.mjs of the setup skill.
//   panel candidates  reads panel-rules.json (the recommended rule and one or two others; the form is in
//                     references/panel-contract.md of the setup skill) and writes panel-candidates.json
//   panel fetch       gets the texts of the approved panel, then replaces the names. Between the two an agent writes
//                     private/names.json, and after it the summaries and the approved assumptions. Each call goes as
//                     far as it can, says what is missing with exit code 1, and closes the phase when nothing is.
//                     Then it writes agents/screens/<screen id>.json, what the opinion agents get of the screens.
// Both keep the requests, the transferred data and the 429 answers of the setup skill as metrics of their phase.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { approvedCandidate } from './checkpoint.mjs';
import { runSetup } from './find-setup.mjs';
import { applyNames, exposures } from './names.mjs';
import { PfError, assertInputUnchanged, beginPhase, canSkip, failPhase, finishPhase, hashInputs, hashJson, readJson, readRun, recordMetrics, resolveRun, writeFileAtomic, writeJson } from './run-state.mjs';
import { groupBy, validate } from './schema.mjs';
import { removeTree } from '../remove-tree.mjs';

const refuse = (problems) => { throw new PfError(`${problems.join('\n')}\n검사 실패 ${problems.length}건`); };

async function candidates({ runDir, setup, io }) {
  const rules = join(runDir, 'panel-rules.json'), out = join(runDir, 'panel-candidates.json');
  if (!existsSync(rules)) throw new PfError('추출 규칙이 없음: panel-rules.json 에 권고안과 대안 1~2개를 적음', 2);
  if (readRun(runDir).checkpoints[0]?.closedAt) throw new PfError('확인 1의 답을 받은 뒤에는 후보안을 바꿀 수 없음. 본문을 받다가 멈췄으면 panel fetch 를 다시 실행');
  const count = readJson(rules).candidates?.length;
  if (!(count >= 2 && count <= 3)) throw new PfError('panel-rules.json 에는 권고안 하나와 대안 1~2개가 필요함');
  beginPhase(runDir, 'candidates', hashInputs(runDir, ['screen-plan.json'])); // checkpoint open 1 ends it, with decisions-1.json
  const code = await setup(['plan', '--rules', rules, '--out', out, '--run', runDir], io);
  const problems = code ? [] : validate('panel-candidates', readJson(out));
  if (code || problems.length) {
    failPhase(runDir, 'candidates', code ? `후보 추출이 종료 코드 ${code} 로 끝남` : `후보안 검사 실패 ${problems.length}건`);
    if (problems.length) refuse(problems.map((p) => `panel-candidates.json ${p}`));
    return code;
  }
  io.stdout.write('다음: decisions-1.json 을 쓰고 checkpoint open 1\n');
  return 0;
}

/** Whether panel.json and the texts are the approved panel, person by person. */
function isPanel(runDir, { rule, seed, sha, origin, members }) {
  const file = join(runDir, 'panel.json');
  if (!existsSync(file)) return false;
  const { source, ruleSha256, personas } = readJson(file);
  return source.revision === sha && source.origin?.bundleSha256 === origin.bundleSha256 && source.seed === seed && ruleSha256 === hashJson(rule) && personas.length === members.length && personas.every((p, i) => {
    const body = join(runDir, 'private', `${p.id}.json`);
    return p.uuid === members[i].uuid && p.globalRow === members[i].globalRow && existsSync(body) && readJson(body).uuid === p.uuid;
  });
}

const SCREENS = 'agents/screens', CLEAR = /^rgba\(0, 0, 0, 0\)$/;
/** Whether an element shows as a box of its own, such as a card without a text. */
const isBox = (s) => !CLEAR.test(s.backgroundColor) || s.backgroundImage !== 'none' || s.boxShadow !== 'none' || (/[1-9]/.test(s.borderWidth) && !CLEAR.test(s.borderColor));
/** What a reader can see or use: with a text, a name, a picture, a role or a box. Values that are not there are left out. */
function shortElement({ selector, role, text, attrs, before, after, graphic, rect, contrast, style }, styles) {
  const shown = Object.fromEntries(Object.entries({ text, ...attrs, before: before?.content, after: after?.content }).filter(([, v]) => v !== null && v !== undefined && v !== ''));
  const bare = !graphic && !role && !Object.keys(shown).some((k) => k !== 'type');
  if (bare && !isBox(styles[style])) return null;
  return { selector, ...(bare && { box: true }), ...(role && { role }), ...shown, ...(graphic && { picture: true }), x: rect.x, y: rect.y, w: rect.w, h: rect.h, ...(text && { fontSize: styles[style].fontSize, ...(contrast !== null && { contrast }) }) };
}
/** One file for each screen of the plan, without what the survey noted (`observed`, `cautions`): an opinion must not repeat it. */
function writeScreens(runDir) {
  const { screens } = readJson(join(runDir, 'screen-plan.json')), { items, styles } = readJson(join(runDir, 'elements.json'));
  removeTree(join(runDir, SCREENS));
  for (const { id, title, viewport, tasks, states } of screens) {
    const seen = items.filter((e) => e.screen === id && e.visible).map((e) => ({ state: e.state, line: JSON.stringify(shortElement(e, styles)) })).filter((e) => e.line !== 'null');
    // An element that is the same in several states is written once. One line for each element, for a reader of text.
    const elements = [...groupBy(seen, (e) => e.line)].map(([line, list]) => `    { "states": ${JSON.stringify([...new Set(list.map((e) => e.state))])}, ${line.slice(1, -1)} }`);
    const head = { schemaVersion: 1, screen: id, summary: { title, viewport, tasks }, states: states.map(({ key, caption, steps }) => ({ key, caption, steps })) };
    writeFileAtomic(join(runDir, SCREENS, `${id}.json`), `${JSON.stringify(head, null, 2).slice(0, -2)},\n  "elements": [\n${elements.join(',\n')}\n  ]\n}\n`);
  }
}

async function fetchPanel({ runDir, setup, io }) {
  const { file, candidate } = approvedCandidate(runDir), panelFile = join(runDir, 'panel.json');
  const inputs = hashInputs(runDir, ['approval-1.json', 'screen-plan.json', 'elements.json']);
  if (canSkip(runDir, 'panel', inputs).skip) { io.stdout.write('승인한 패널이 그대로 있어 건너뜀\n'); return 0; }
  if (readRun(runDir).phases.panel.status !== 'running') beginPhase(runDir, 'panel', inputs);
  if (!isPanel(runDir, candidate)) {
    const code = await setup(['fetch', '--candidates', file, '--id', candidate.id, '--out', runDir, '--run', runDir], io);
    if (code) { failPhase(runDir, 'panel', `본문 조회가 종료 코드 ${code} 로 끝남`); return code; }
    if (!isPanel(runDir, candidate)) { failPhase(runDir, 'panel', '승인한 명단과 다른 패널'); throw new PfError('가져온 패널이 승인한 규칙, 시드, SHA, 원천, 명단과 다름'); }
  }
  const later = (what) => { io.stdout.write(`${what}\n그다음 panel fetch 를 다시 실행\n`); return 1; };
  if (!existsSync(join(runDir, 'private', 'names.json'))) return later('다음: private/ 의 원문마다 이름을 찾아 private/names.json 에 적음');
  const panel = readJson(panelFile), done = applyNames(runDir, panel.personas.map((p) => p.id));
  for (const p of panel.personas) p.nameCheck = done.get(p.id);
  writeJson(panelFile, panel);
  const who = (lacks) => { const ids = panel.personas.filter(lacks).map((p) => p.id); return ids.length === panel.personas.length ? `모두(${ids.length}명)` : ids.join(', '); };
  const blank = who((p) => !p.summary.trim());
  const lacking = candidate.rule.assumptionFields.map((f) => [f, who((p) => !p.assumptions?.some((a) => a.field === f))]).filter(([, ids]) => ids).map(([f, ids]) => `\n  ${f}: ${ids}`);
  const todo = [blank && `다음: 요약 에이전트(references/opinions.md)가 그 글을 읽고 agents/summary-<번호>.json 에 씀. panel.json 은 에이전트가 고치지 않고, 세션이 그 파일의 summary 를 글자 그대로 panel.json 의 summary 로 옮김. 빈 사람: ${blank}`, lacking.length && `다음: agents/summary-<번호>.json 의 assumptions 를 panel.json 의 assumptions 로 옮겨 승인한 가정을 채움. 빠진 사람${lacking.join('')}`].filter(Boolean);
  if (todo.length) return later(['이름을 바꾼 글: private/replaced/', ...todo].join('\n'));
  const problems = [...validate('panel', panel).map((p) => `panel.json ${p}`), ...exposures(runDir, ['panel.json', 'private/replaced'])];
  if (problems.length) refuse(problems);
  writeScreens(runDir);
  finishPhase(runDir, 'panel', ['panel.json', 'private', SCREENS]);
  io.stdout.write(`패널 확정: ${panel.personas.length}명. 의견 에이전트에는 private/replaced/ 의 글과 ${SCREENS}/ 의 화면 파일을 전달. screen-plan.json 과 elements.json 은 주지 않음\n`);
  return 0;
}

/** Adds what persona-source.mjs says at its end about the network to the phase, also after a failure. */
function countNetwork(runDir, phase, text) {
  const [, requests, megabytes, limited] = /^전송: 요청 (\d+)회, ([\d.]+) MB, .*429 응답 (\d+)회$/m.exec(text)?.map(Number) ?? [];
  if (requests === undefined) return;
  const before = readRun(runDir).phases[phase].metrics ?? {}, sum = (key, more) => Math.round(((before[key] ?? 0) + more) * 100) / 100;
  recordMetrics(runDir, phase, { requests: sum('requests', requests), transferredMB: sum('transferredMB', megabytes), status429: sum('status429', limited) });
}

const command = (work, phase) => ({
  usage: '[--run <실행 폴더>]',
  options: { run: { type: 'string' } },
  // setup is replaced only by tests
  async run({ positionals, options, cwd, stdout, stderr, setup = runSetup }) {
    if (positionals.length) throw new PfError(`모르는 인자: ${positionals.join(' ')}`, 2);
    const runDir = resolveRun({ options, cwd });
    assertInputUnchanged(readRun(runDir));
    const counted = async (args, io) => {
      let text = '';
      const code = await setup(args, { cwd: runDir, ...io, stdout: { write: (s) => { text += s; io.stdout.write(s); } } });
      countNetwork(runDir, phase, text);
      return code;
    };
    return work({ runDir, setup: counted, io: { stdout, stderr } });
  },
});
export const commands = { 'panel candidates': command(candidates, 'candidates'), 'panel fetch': command(fetchPanel, 'panel') };
