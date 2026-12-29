// briefing.mjs: what the slides of the briefing (briefing/S01.json, one file for each screen) stand for. No browser and
// no page here: briefing-shoot.mjs takes the pictures, build-briefing.mjs makes out/presentational.html.
//   slideFiles(runDir)              the slide files that exist, in the order of screen-plan.json
//   missingSlides(runDir, screens)  [] or one line that names the screens without slides and what to do
//   readBriefing(runDir, { screens })   the checked records of the run, its slides and the ways into every state:
//     { runDir, run, of(path), format, source: { cur, aft }, screens, opinions, items, status, checks, slides, ... }
//     of(path) gives any other contract file. A slide also has `screen` and `at`, the words that name it in a message
//   shotOf(data, slide, side)       the picture of one side: { name, side, screen, state, viewport, steps, ready }. side is
//                                   'cur' or 'aft'. null when the improved page cannot enter the state
//   shotsOf(data)                   every different picture once, in the order of the slides, with
//     targets  the selectors of each slide that shows it, [] for a slide without a box, each list once
//     on       which slides of its screen show it, as numbers
//     input    the hash that shots/briefing/index.json records. It changes when the picture has to be taken again
//   itemsOf(data, slide)            numbers of the items linked to its opinion and of those it names itself
//   resultOf(data, slide)           null, 'kept', 'left', 'open', 'fixed' or 'partly'
//   slidesTold(data, taken)         { S01: [slide, ...] }, what each slide says for the one who holds it against the pictures:
//                                   { now, head, body, result, changed, texts }. changed: the values of the page that the items
//                                   of the slide replaced, then those of the other items of its screen. texts: what the
//                                   same boxes of both pictures show differently, not there when they show the same or
//                                   when `taken`, the records of the pictures by name, are of an older version
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { PROBED, besideNew, improvedJobs, jobsOf, probedJobs } from './capture.mjs';
import { PfError, hashInputs, hashJson, readJson } from './run-state.mjs';
import { changedHere, textDiff } from './changed-values.mjs';
import { wordsIn } from './look.mjs';
import { checkDocs, loadRun } from './schema.mjs';

const slideFile = (screen) => `briefing/${screen}.json`;
const plannedIn = (runDir) => readJson(join(runDir, 'screen-plan.json')).screens.map((s) => s.id);
const hasSlides = (runDir, screen) => existsSync(join(runDir, slideFile(screen)));

export const slideFiles = (runDir) => plannedIn(runDir).filter((id) => hasSlides(runDir, id)).map(slideFile);

export function missingSlides(runDir, screens = plannedIn(runDir)) {
  const missing = screens.filter((id) => !hasSlides(runDir, id));
  return missing.length ? [`장이 없는 화면: ${missing.join(', ')}. ${missing.map(slideFile).join(', ')} 을 references/briefing.md 대로 쓰고, briefing shoot 와 장의 검토를 마친 뒤 이어감`] : [];
}

const NEEDED = ['run.json', 'screen-plan.json', 'after-plan.json', 'opinions.json', 'items.json', 'approval-2.json', 'status.json', 'recheck.json'];

export function readBriefing(runDir, { screens = null } = {}) {
  const planned = plannedIn(runDir), odd = (screens ?? []).filter((id) => !planned.includes(id)), wanted = planned.filter((id) => !screens || screens.includes(id));
  if (odd.length) throw new PfError(`screen-plan.json 에 없는 화면: ${odd.join(', ')}`, 2);
  const [missing] = missingSlides(runDir, wanted);
  if (missing) throw new PfError(missing);
  const docs = loadRun(runDir), files = [...NEEDED, ...wanted.flatMap((id) => [`spec/${id}.json`, slideFile(id)])], absent = files.filter((f) => !docs.has(f));
  if (absent.length) throw new PfError(`브리핑에 필요한 파일이 없음: ${absent.join(', ')}. compare 를 먼저 실행`, 2);
  for (const [path, d] of docs) if (d.kind === 'briefing' && !files.includes(path)) docs.delete(path); // slides of another screen may be half written
  const problems = checkDocs(docs, { groups: ['briefing'], only: files });
  if (problems.length) throw new PfError(`브리핑의 장이나 기록이 계약에 맞지 않음\n${problems.join('\n')}`);

  const of = (path) => docs.get(path)?.value, run = of('run.json'), plan = of('screen-plan.json'), after = of('after-plan.json'), { items } = of('items.json');
  const { 'base.html': cur, 'out/modify.html': aft } = hashInputs(runDir, ['base.html', 'out/modify.html']);
  if (run.base?.sha256 !== cur) throw new PfError('base.html 이 준비 단계 뒤에 바뀜');
  const improved = improvedJobs(run, plan, after);
  return {
    runDir, run, docs, of, format: run.imageFormat ?? 'webp', source: { cur, aft }, screens: plan.screens, opinions: of('opinions.json').opinions, items, status: of('status.json').items, checks: of('recheck.json').checks,
    current: jobsOf(run, plan), improved, probed: probedJobs({ runDir, run, plan, items, approval: of('approval-2.json'), jobs: improved }),
    slides: wanted.flatMap((screen) => of(slideFile(screen)).slides.map((s, i) => ({ ...s, screen, at: `${slideFile(screen)} ${i + 1}번째 장` }))),
  };
}

// ---------- pictures ----------

/** How the state of a slide is entered on one side, before its own steps. spec/ says which picture the reports show beside a new state. */
function wayOf(data, slide, side, seen) {
  const at = (key) => (j) => j.screen === slide.screen && j.key === key, job = data.improved.find(at(slide.state));
  if (side === 'aft') return job.original && job.steps !== job.original.steps && !slide.aftBy ? { ...job, ...job.original } : job;
  if (!job.entry) return data.current.find(at(slide.state));
  if (seen.cur.tiles[0].file.startsWith(`${PROBED}/`)) return data.probed.find(at(slide.state));
  return data.current.find(at(besideNew(data.screens.find((s) => s.id === slide.screen), job.entry, data.items)));
}

export function shotOf(data, slide, side) {
  const { screen, state } = slide, seen = data.of(`spec/${screen}.json`).states.find((s) => s.key === state);
  if (!seen) throw new PfError(`${slide.at}: 캡처하지 않은 상태: ${state}. compare 를 다시 실행`);
  if (side === 'aft' && !seen.aft) return null;
  const way = wayOf(data, slide, side, seen), more = slide[`${side}Steps`], ready = way.ready ?? null;
  return { // no name of a state has a colon
    name: `${side}-${screen}-${state}${side === 'aft' && slide.aftBy ? `:${slide.aftBy}` : ''}${more.length ? `:${hashJson(more).slice(0, 6)}` : ''}`, side, screen, state, viewport: way.viewport,
    ...(more.length ? { steps: [...way.steps, { do: 'wait', selector: ready?.selector ?? '' }, ...more], ready: null } : { steps: way.steps, ready }),
  };
}

export function shotsOf(data) {
  const shots = new Map();
  for (const slide of data.slides) for (const side of ['cur', 'aft']) {
    const shot = shotOf(data, slide, side);
    if (!shot) continue;
    if (!shots.has(shot.name)) shots.set(shot.name, { ...shot, targets: new Map(), on: [] });
    const selectors = [...new Set(slide[side].flat())].sort();
    shots.get(shot.name).targets.set(selectors.join('\n'), selectors);
    shots.get(shot.name).on.push(data.slides.filter((s) => s.screen === slide.screen).indexOf(slide) + 1);
  }
  const { run: { clock, randomSeed }, format, source } = data;
  return [...shots.values()].map((shot) => {
    const targets = [...shot.targets].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, selectors]) => selectors), { side, viewport, steps, ready } = shot;
    return { ...shot, targets, input: hashJson({ format, viewport, clock, randomSeed, steps, ready, targets, document: source[side] }) };
  });
}

// ---------- items and results ----------

export const itemsOf = ({ items }, slide) => [...new Set([...items.filter((x) => slide.opinion && x.opinions.includes(slide.opinion)).map((x) => x.id), ...slide.items])];

/** The first rule that fits. An open item says only that it is open: why is in its reason of status.json. */
export function resultOf(data, slide) {
  const ids = itemsOf(data, slide), withStatus = (status) => ids.filter((id) => data.status[id]?.status === status), made = withStatus('implemented');
  const has = (id, ...results) => data.checks.some((c) => c.item === id && results.includes(c.result)), lost = made.filter((id) => has(id, 'unresolved'));
  if (lost.length) throw new PfError(`${slide.at}: 구현한 항목 ${lost.join(', ')} 의 해소 확인이 unresolved 임. compare 를 다시 실행`);
  if (!slide.opinion && !ids.length) return null;
  if (data.opinions.find((o) => o.id === slide.opinion)?.stance === 'no-issue') return 'kept';
  if (!made.length) return withStatus('unresolved').length ? 'open' : 'left';
  return made.length === ids.length && !made.some((id) => has(id, 'partly')) ? 'fixed' : 'partly';
}

const RESULT = { fixed: '고침', partly: '일부 고침', kept: '그대로 둠', left: '고치지 않음', open: '미해소' }; // the words of assets/viewer/briefing.js
function textsOf(data, slide, taken) {
  const [cur, aft] = ['cur', 'aft'].map((side) => taken.get(shotOf(data, slide, side)?.name)?.texts), both = [...new Set(slide.cur.flat())].filter((s) => cur?.[s] && aft?.[s] && slide.aft.flat().includes(s));
  return textDiff(both.flatMap((s) => cur[s]), both.flatMap((s) => aft[s]));
}
export function slidesTold(data, taken) {
  const changes = changedHere(data.runDir, data.docs), told = {}, has = (c, ids) => c.items.some((id) => ids.includes(id));
  for (const slide of data.slides) {
    const own = itemsOf(data, slide), near = data.items.filter((x) => x.screen === slide.screen).map((x) => x.id);
    const changed = [...changes.filter((c) => has(c, own)), ...changes.filter((c) => !has(c, own) && has(c, near))].map((c) => `${c.items.join(', ')} ${c.line}`);
    const texts = textsOf(data, slide, taken);
    (told[slide.screen] ??= []).push({ ...wordsIn(slide), result: RESULT[resultOf(data, slide)] ?? '', changed, ...(texts ? { texts } : {}) });
  }
  return told;
}
