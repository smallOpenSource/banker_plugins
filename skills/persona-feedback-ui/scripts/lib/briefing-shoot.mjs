// briefing-shoot.mjs: the pictures of the briefing and where the places lie that its slides point at. pf.mjs briefing
// shoot takes every picture that shotsOf of briefing.mjs names and writes them with index.json into shots/briefing. A
// picture is called by the hash of its input, so one that is there already is not taken again.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readBriefing, shotOf, shotsOf, slidesTold } from './briefing.mjs';
import { withBrowser } from './browser-adapter.mjs';
import { MAX_SIDE, replay } from './capture.mjs';
import { withoutSpelling } from './html-inject.mjs';
import { noteSlides, slidesLeft, slidesPassed, slidesWrong } from './look.mjs';
import { tellProblems } from './report-kit.mjs';
import { PfError, assertInputUnchanged, goOn, hashPath, readJson, readRun, resolveRun, sha256, writeFileAtomic, writeJson } from './run-state.mjs';
import { validate } from './schema.mjs';
import { serve } from './static-server.mjs';
import { removeFile } from '../remove-tree.mjs';

const DIR = 'shots/briefing', INDEX = `${DIR}/index.json`, QUALITY = 80, SHOT_MS = 120000, PAGES = 2;
const SIDES = { cur: ['base.html', '현재 화면'], aft: ['out/modify.html', '개선 화면'] };

/**
 * Runs in the page. The box of each selector in CSS pixels from the top left of the document, the texts that show in it, and
 * whether the picture has to be the screen as it is (`still`): what is fixed stays at its place on the screen, so a longer
 * picture would show it somewhere in the middle, and the dark ground of a window would end there.
 */
function look({ selectors, mobile }) {
  const { x: left, y: top } = __pf.scrolled(), positionOf = (e) => getComputedStyle(e).position, boxes = {}, texts = {}, lost = [];
  const { innerWidth: w, innerHeight: h } = window; // more than the viewport where a phone makes a wide page smaller
  const held = (el) => { for (let e = el; e; e = __pf.prop(e, 'parentElement')) if (positionOf(e) === 'fixed') return true; return false; };
  const bare = (s) => s.replace(/\s+/g, ' ').trim();
  const textsOf = (el) => [el, ...el.querySelectorAll('*')].filter((e) => __pf.visible(e)).flatMap((e) => (e.matches('input:not([type=password]), textarea') ? [e.value]
    : e.matches('select') ? [...e.selectedOptions].map((o) => o.text) : e.matches('option') ? [] : [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data))).map(bare).filter(Boolean);
  let still = [...document.querySelectorAll('body *')].some((e) => {
    if (!__pf.visible(e)) return false;
    const r = e.getBoundingClientRect(), position = positionOf(e);
    return e.matches(':modal') || (position === 'fixed' && r.width * r.height > w * h * 0.6) // the ground of a dialog is no element
      || (mobile && ['fixed', 'sticky'].includes(position) && r.width > w * 0.6 && Math.abs(r.bottom - h) < 2); // a bar at the bottom of a phone
  });
  for (const s of selectors) {
    let el;
    try { el = [...document.querySelectorAll(s)].find(__pf.visible); } catch { lost.push(`잘못된 선택자: ${s}`); continue; }
    if (!el) { lost.push(`보이는 요소가 없음: ${s}`); continue; }
    const r = el.getBoundingClientRect();
    boxes[s] = [r.x + left, r.y + top, r.width, r.height];
    texts[s] = textsOf(el);
    still ||= held(el);
  }
  // where a page stays wider than a phone, a scroll moves what the phone shows of it and not the document
  return { boxes, texts, lost, still, start: visualViewport.pageLeft, top, high: h, full: Math.max(document.documentElement.scrollHeight, document.scrollingElement?.scrollHeight ?? 0, h) };
}

/** The part of the page in the picture, as [top, bottom]: what lies around the places of each slide, and one screen at least. */
function partOf({ boxes, still, top, high, full }, targets, { w, h }) {
  if (still) return [top, top + high];
  const wide = w > 600, reach = Math.round(wide ? w * 0.46 : w * 1.05), least = Math.min(full, Math.round(wide ? w * 0.84 : h + 40));
  const spans = targets.map((selectors) => {
    if (!selectors.length) return [0, least];
    const own = selectors.map((s) => boxes[s]), middle = (Math.min(...own.map((b) => b[1])) + Math.max(...own.map((b) => b[1] + b[3]))) / 2;
    return [middle - reach, middle + reach];
  });
  const from = Math.floor(Math.max(0, Math.min(...spans.map((s) => s[0])))), to = Math.ceil(Math.min(full, Math.max(...spans.map((s) => s[1]))));
  if (to - from >= least) return [from, to];
  const end = Math.min(full, from + least);
  return [end - least, end];
}

/** Takes one picture: { bytes, top, height, boxes, texts }. */
async function take(browser, { steps, ready, viewport, targets }, { url, run, format }) {
  const { w, dpr, mobile } = viewport, page = await browser.newPage({ url, viewport, clock: run.clock, seed: run.randomSeed });
  try {
    await replay(page, { url, steps, ready });
    await page.hold(true);
    const seen = await page.run(look, { selectors: [...new Set(targets.flat())], mobile });
    if (seen.lost.length) throw new PfError(seen.lost.join(', '));
    const [top, bottom] = partOf(seen, targets, viewport), outside = [], boxes = {}, round = (n) => Math.round(n * 10) / 10;
    // A picture begins at the left end like those of the reports, or where the page has been moved to: when the last step but for a wait scrolls to an element, when a place lies beyond the width, and when the screen has to stay as it is.
    const shows = (x, bw, at) => Math.min(at + w, x + bw) - Math.max(at, x) >= Math.min(bw - 1, 8), all = (at) => Object.values(seen.boxes).every(([x, , bw]) => shows(x, bw, at));
    const last = steps.findLast((s) => s.do !== 'wait'), moved = seen.still || (last?.do === 'scroll' && last.selector && !last.value), start = all(0) && !(moved && all(seen.start)) ? 0 : seen.start;
    // Of what is wider than the screen, or longer than a screen that has to stay as it is, only the part that shows is framed.
    for (const [s, [x, y, bw, bh]] of Object.entries(seen.boxes)) {
      const [left, from, right, to] = [Math.max(start, x), Math.max(top, y), Math.min(start + w, x + bw), Math.min(bottom, y + bh)].map(round);
      if (!shows(x, bw, start) || to - from < (seen.still ? Math.min(bh - 1, 8) : bh - 1)) outside.push(s);
      boxes[s] = [left - start, from, right - left, to - from].map(round);
    }
    if (outside.length) throw new PfError(`짚을 자리가 그림 밖에 있음: ${outside.join(', ')}. 더 작은 요소를 짚거나 curSteps, aftSteps 에 scroll 을 더함`);
    if ((bottom - top) * dpr > MAX_SIDE) throw new PfError(`그림의 높이가 ${MAX_SIDE} 장치 픽셀을 넘음. 멀리 떨어진 자리를 짚는 장의 curSteps, aftSteps 에 scroll 을 더해 그림을 나눔`);
    // Taken beyond the screen, what is fixed on a page that was moved to the side would be drawn at another place.
    const { data } = await page.send('Page.captureScreenshot', { format, ...(format === 'webp' ? { quality: QUALITY } : {}), captureBeyondViewport: !(seen.still && start && seen.high <= viewport.h), clip: { x: start, y: top, width: w, height: bottom - top, scale: 1 } }, SHOT_MS);
    return { bytes: Buffer.from(data, 'base64'), top, height: bottom - top, boxes, texts: seen.texts };
  } finally { await page.close(); }
}

/** Takes the pictures of `todo` two at a time and gives each to `keep`. Returns the reasons of those that failed, by input. */
async function takeAll(runDir, { run, format }, todo, keep) {
  const failed = new Map(), servers = {}, queue = [...todo];
  try {
    // the red line under a word that the browser does not know is no part of the page
    for (const [side, [file]] of Object.entries(SIDES)) servers[side] = await serve({ html: withoutSpelling(readFileSync(join(runDir, file), 'utf8')) });
    await withBrowser((browser) => Promise.all(Array.from({ length: PAGES }, async () => {
      for (let shot = queue.shift(); shot; shot = queue.shift()) {
        try { keep(shot, await take(browser, shot, { url: servers[shot.side].url, run, format })); } catch (e) {
          if (!(e instanceof PfError)) throw e;
          failed.set(shot.input, e.message);
        }
      }
    })));
  } finally { for (const s of Object.values(servers)) await s.close(); }
  return failed;
}

/** One side of a slide for the one who looks at it: the picture, and its size and the boxes in pixels of the picture. */
function pictureOf(data, slide, side, made) {
  const shot = shotOf(data, slide, side), { file, sha256: sha, width, dpr, top, height, boxes } = made.get(shot?.name) ?? {};
  if (!shot) return null;
  const pixels = (list) => list.map((n) => Math.round(n * dpr));
  return { file, sha256: sha, size: pixels([width, height]), boxes: Object.fromEntries(slide[side].flat().map((s) => { const [x, y, bw, bh] = boxes[s]; return [s, pixels([x, y - top, bw, bh])]; })) };
}
/** Makes the rows of the slides to look at, and says what comes next. */
function tellLook(runDir, data, taken, stdout) {
  const made = new Map(taken.map((s) => [s.name, s])), told = slidesTold(data, made), screens = Object.keys(told);
  for (const screen of screens) noteSlides(runDir, screen, data.slides.filter((s) => s.screen === screen).map((s, i) => ({ slide: told[screen][i], cur: pictureOf(data, s, 'cur', made), aft: pictureOf(data, s, 'aft', made) })));
  const passed = slidesPassed(runDir, screens);
  if (passed.length) stdout.write(`여러 번 고쳐도 검토와 맞지 않아 더 막지 않는 장: ${passed.join(', ')}. 까닭은 결과 보고에 나옴\n`);
  const left = [slidesWrong(runDir, screens), slidesLeft(runDir, screens)].filter(Boolean).join('\n');
  stdout.write(left ? `${left}\n그 뒤: 고칠 점이 있으면 장을 고치고 briefing shoot 를 다시 실행. 없으면 wording extract\n${goOn(runDir).replace(/^.*\n/, '')}` : goOn(runDir));
}

async function shoot(runDir, { screens, stdout, stderr }) {
  const run = readRun(runDir);
  assertInputUnchanged(run);
  if (run.phases.compare?.status !== 'done') throw new PfError('compare 를 먼저 끝내야 함', 2);
  const data = readBriefing(runDir, { screens }), shots = shotsOf(data), known = existsSync(join(runDir, INDEX)) ? readJson(join(runDir, INDEX)).shots : [];
  const made = new Map(known.filter((s) => hashPath(join(runDir, s.file)) === s.sha256).map(({ name, ...rest }) => [rest.input, rest]));
  const wanted = new Map(shots.map((s) => [s.input, s])), todo = [...wanted.values()].filter((s) => !made.has(s.input));
  /** The record of what is there. Until every picture is taken the older lines stay, so that the next run finds their pictures. */
  const record = (whole) => {
    const taken = shots.filter((s) => made.has(s.input)).map((s) => ({ name: s.name, ...made.get(s.input) })), names = new Set(taken.map((s) => s.name));
    return { taken, index: { schemaVersion: 1, source: data.source, shots: [...taken, ...known.filter((s) => !names.has(s.name) && (!whole || (screens && !screens.includes(s.name.split('-')[1]))))] } };
  };
  const failed = todo.length ? await takeAll(runDir, data, todo, ({ input, viewport }, { bytes, ...place }) => {
    const file = `${DIR}/${input.slice(0, 12)}.${data.format}`;
    writeFileAtomic(join(runDir, file), bytes);
    made.set(input, { file, sha256: sha256(bytes), input, viewport: viewport.id, width: viewport.w, dpr: viewport.dpr, ...place });
    writeJson(join(runDir, INDEX), record(false).index); // a run that is cut off keeps what it has taken
  }) : new Map();

  const { taken, index } = record(!failed.size), wrong = validate('briefing-shots', index);
  if (wrong.length) throw new PfError(`${INDEX} 이 계약에 맞지 않음. ${wrong.slice(0, 5).join(', ')}`);
  writeJson(join(runDir, INDEX), index);
  const files = new Set(index.shots.map((s) => s.file.slice(DIR.length + 1)));
  const size = [...files].reduce((sum, f) => sum + (statSync(join(runDir, DIR, f), { throwIfNoEntry: false })?.size ?? 0), 0);
  stdout.write(`장 ${data.slides.length}개, 찍은 그림 ${todo.length - failed.size}개, 건너뛴 그림 ${wanted.size - todo.length}개, ${(size / 1048576).toFixed(1)}MB\n`);
  if (failed.size) return tellProblems(shots.filter((s) => failed.has(s.input)).map((s) => `${s.screen}:${s.state} ${SIDES[s.side][1]}(briefing/${s.screen}.json 의 ${s.on.join(', ')}번째 장). ${failed.get(s.input)}`), stderr);
  for (const f of readdirSync(join(runDir, DIR))) if (f !== 'index.json' && !files.has(f)) removeFile(join(runDir, DIR, f));
  tellLook(runDir, data, taken, stdout);
  return 0;
}

export const commands = {
  'briefing shoot': {
    usage: '[--screens <S01,S02>] [--run <실행 폴더>]',
    options: { screens: { type: 'string' }, run: { type: 'string' } },
    async run({ positionals, options, cwd, stdout, stderr }) {
      if (positionals.length) throw new PfError(`모르는 인자: ${positionals.join(' ')}`, 2);
      return shoot(resolveRun({ options, cwd }), { screens: options.screens?.split(',') ?? null, stdout, stderr });
    },
  },
};
