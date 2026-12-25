// build-mirror.mjs: out/mirror.html, the current and the improved screen side by side in one file. pf.mjs mirror builds
// it from out/mock.html, out/modify.html and diff-catalog.json; the page itself is assets/viewer/mirror.html and .js.
//   viewerPage(name, data)          a page of assets/viewer with its script, its icon and its data; reviews.html uses it too
//   dataOf(html)                    the data that viewerPage put in
//   mirrorPage(parts)               the page; parts: { mock, modify, run, limits, changes, routes, unseen }
//   shutPlaces(records)             what the reader cannot open in a frame, in the words of the plan: { limits, routes, unseen }
//   builtChanges(catalog, items, decisions, approval)   the list of changes in the words of what was built
//   mirrorProblems(runDir, html)    whether the page holds the two documents of out/ and nothing else; verify-run uses it
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { documentText } from './change-set.mjs';
import { calledOf, requireApproval, wordedOption } from './checkpoint.mjs';
import { injectShim, jsonText, scriptText, stripShim } from './html-inject.mjs';
import { iconFile, tellProblems } from './report-kit.mjs';
import { PfError, assertInputUnchanged, beginPhase, canSkip, finishPhase, hashInputs, hashPath, readJson, readRun, resolveRun, sha256, writeFileAtomic } from './run-state.mjs';
import { validate } from './schema.mjs';

const VIEWER = new URL('../../assets/viewer/', import.meta.url), OUT = 'out/mirror.html', DATA = '<script type="application/json" id="data">';
// limits of preflight that concern a document inside a frame
const FRAME_LIMITS = ['srcdoc-state', 'path-routing', 'closed-content', 'new-window', 'shared-storage', 'url-from-location'];
const TOUCH = '두 화면은 휴대 기기 폭으로 열지만 터치 동작은 재현하지 않습니다. 마우스로 클릭합니다.';

export function viewerPage(name, data) {
  const read = (file) => readFileSync(file, 'utf8');
  const parts = { ICON: `<link rel="icon" href="data:image/svg+xml;base64,${readFileSync(iconFile(name)).toString('base64')}">`, DATA: jsonText(data), SCRIPT: scriptText(read(new URL(`${name}.js`, VIEWER))) };
  return read(new URL(`${name}.html`, VIEWER)).replace(/@@(ICON|DATA|SCRIPT)@@/g, (_, part) => parts[part]);
}
export function dataOf(html) {
  const from = html.indexOf(DATA) + DATA.length;
  try { return JSON.parse(html.slice(from, html.indexOf('</script>', from))); } catch { throw new PfError('뷰어의 자료를 읽지 못함'); }
}
/** Everything that decides how a viewer looks and works, as one hash for the inputs of its phase. */
export const viewerHash = (name) => [`${name}.html`, `${name}.js`, 'shim.js'].map((f) => hashPath(fileURLToPath(new URL(f, VIEWER)))).join(' ') + hashPath(fileURLToPath(iconFile(name)));

/** `limits` as in preflight.json, with names of screens in place of the keys and selectors of the states; `routes` of the
 *  screens when the document moves by path; `unseen`, how many of the improvements that were made are not to be seen. An
 *  item is called as in 01. */
export function shutPlaces({ preflight, plan, items, changes, decisions: { decisions }, approval: { approvedItems } }) {
  const shut = new Set(preflight.srcdocParity.mismatchedStates), byPath = preflight.limits.some((l) => l.code === 'path-routing');
  if (!shut.size) return { limits: preflight.limits, routes: [], unseen: 0 };
  const made = new Set(changes.map((c) => c.item)), done = items.items.filter((i) => made.has(i.id));
  const other = (id) => approvedItems.find((a) => a.item === id && a.option !== wordedOption(decisions, id)); // its title and wording speak of an option that was not built
  const hidden = done.filter((i) => [`${i.screen}:${i.state}`, ...(other(i.id) ? [] : i.wording.flatMap((w) => w.at ?? []))].every((place) => shut.has(place)));
  const nameOf = (i) => `${i.id} ${calledOf(decisions, i, approvedItems.find((a) => a.item === i.id))}`;
  const isShut = (s) => (x) => shut.has(`${s.id}:${x.key}`);
  const lines = [
    ...(hidden.length ? [`구현한 개선 ${done.length}건 중 ${hidden.length}건은 이 창에서 볼 수 없습니다. 개선제안의 그림에서 확인하십시오: ${hidden.map(nameOf).join(', ')}`] : []),
    byPath ? '이 문서는 주소의 경로로 화면을 옮기는데, 이 창에서는 경로를 바꿀 수 없습니다.' : '일부 화면은 이 창에서 원래와 다르게 보입니다.',
    ...plan.screens.filter((s) => s.states.some(isShut(s))).map((s) => `${byPath ? '열리지 않는 화면' : '다르게 보이는 화면'} - ${s.title}: ${s.states.filter(isShut(s)).map((x) => x.caption).join(', ')}`),
  ];
  return {
    limits: [...lines.map((message) => ({ code: 'srcdoc-state', message })), ...preflight.limits.filter((l) => !['srcdoc-state', 'path-routing'].includes(l.code))],
    routes: byPath ? plan.screens.filter((s) => s.route).map((s) => ({ route: s.route, title: s.title, open: !s.states.every(isShut(s)) })) : [],
    unseen: hidden.length,
  };
}

/**
 * The list of changes without words that were proposed and then not built, because the user asked for something else or
 * chose another option at checkpoint 2. A title may speak of the option that was not built, so the approved one takes its place.
 */
export function builtChanges({ entries }, { items }, { decisions }, { approvedItems }) {
  const options = new Map(approvedItems.filter((a) => a.option !== wordedOption(decisions, a.item)).map((a) => [a.item, decisions.flatMap((d) => (d.targets.some((t) => t.item === a.item) ? d.options : [])).find((o) => o.id === a.option)]));
  const told = ({ id, text }) => `승인한 안 ${id}: ${text}`, asked = new Set(approvedItems.filter((a) => a.requiredReasons.includes('user-instruction')).map((a) => a.item));
  const wordings = items.filter((x) => options.has(x.id) || asked.has(x.id)).flatMap((x) => x.wording.map((w) => ({ ...w, item: x.id })));
  return entries.map((c) => {
    const w = wordings.find((v) => v.item === c.item && v.selector === c.sel && c.text === `${v.objectLabel}: ${v.after}`), option = options.get(c.item);
    // the other option may leave this element as it was, so its name is not told
    if (w) return { ...c, text: asked.has(w.item) ? `${option ? '' : `${w.objectLabel}: `}사용자 지시에 맞춤` : told(option) };
    return option && c.text === items.find((x) => x.id === c.item).title ? { ...c, text: told(option) } : c;
  });
}

export function mirrorPage({ mock, modify, run, limits, changes, routes = [], unseen = 0 }) {
  const { clock, randomSeed: seed, viewports: [view] } = run, settings = { clock, seed, file: basename(run.input.path) };
  return viewerPage('mirror', {
    left: injectShim(mock, settings), right: injectShim(modify, settings), viewport: { w: view.w, h: view.h },
    limits: [...limits.filter((l) => FRAME_LIMITS.includes(l.code)).map((l) => l.message), ...(view.touch ? [TOUCH] : [])], routes, unseen,
    clock: `${new Date(clock.startAt).toLocaleString('ko-KR', { timeZone: clock.timezone })} (${clock.timezone})`,
    changes: changes.map(({ item, sel, kind, text }) => ({ item: item === 'DOC' ? '' : item, sel, kind, text })),
  });
}

function fromOut(runDir) {
  const file = join(runDir, OUT);
  if (!existsSync(file)) throw new PfError(`대조 화면이 없음: ${OUT}. mirror 를 먼저 실행`, 2);
  return readFileSync(file, 'utf8');
}
export function mirrorProblems(runDir, html = fromOut(runDir)) {
  const data = dataOf(html);
  return [['left', 'out/mock.html', '현재 화면'], ['right', 'out/modify.html', '개선 화면']]
    .filter(([side, file]) => typeof data[side] !== 'string' || sha256(stripShim(data[side])) !== hashPath(join(runDir, file)))
    .map(([, file, name]) => `대조의 ${name}이 ${file} 과 다름`);
}

// ---------- pf.mjs mirror ----------

function build(runDir, { stdout, stderr }) {
  const run = readRun(runDir), files = ['out/mock.html', 'out/modify.html', 'diff-catalog.json', 'preflight.json', 'screen-plan.json', 'items.json', 'decisions-2.json', 'approval-2.json'];
  assertInputUnchanged(run);
  requireApproval(runDir, 2);
  const inputs = hashInputs(runDir, files, { clock: run.clock, seed: run.randomSeed, viewport: run.viewports[0], viewer: viewerHash('mirror') });
  if (inputs['out/mock.html'] !== run.base?.sha256) throw new PfError('out/mock.html 이 이 실행의 기준 문서가 아님');
  const [catalog, preflight, plan, items, decisions, approval] = files.slice(2).map((f) => readJson(join(runDir, f)));
  const wrong = Object.entries({ 'diff-catalog': catalog, preflight, 'screen-plan': plan, items, decisions }).flatMap(([kind, value]) => validate(kind, value).map((p) => `${kind}.json ${p}`));
  if (wrong.length) return tellProblems(wrong, stderr);
  if (canSkip(runDir, 'mirror', inputs).skip) { stdout.write('입력과 출력이 그대로라 대조 화면을 다시 만들지 않음\n'); return 0; }
  beginPhase(runDir, 'mirror', inputs);
  const [mock, modify] = files.slice(0, 2).map((f) => documentText(readFileSync(join(runDir, f))));
  const html = mirrorPage({ mock, modify, run, changes: builtChanges(catalog, items, decisions, approval), ...shutPlaces({ preflight, plan, items, changes: catalog.entries, decisions, approval }) }), problems = mirrorProblems(runDir, html);
  if (problems.length) return tellProblems(problems, stderr);
  writeFileAtomic(join(runDir, OUT), html);
  finishPhase(runDir, 'mirror', [OUT]);
  stdout.write(`${join(runDir, OUT)}: ${(Buffer.byteLength(html) / 1048576).toFixed(1)}MB\n`);
  return 0;
}

export const commands = {
  mirror: {
    usage: '[--run <실행 폴더>]',
    options: { run: { type: 'string' } },
    async run({ positionals, options, cwd, stdout, stderr }) {
      if (positionals.length) throw new PfError(`모르는 인자: ${positionals.join(' ')}`, 2);
      return build(resolveRun({ options, cwd }), { stdout, stderr });
    },
  },
};
