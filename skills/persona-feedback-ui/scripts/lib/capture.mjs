// capture.mjs: replays the steps of a screen state and takes its picture together with the measurements of every
// element, from one page that does not change in between.
//   captureState(browser, job)     one state: tiles (PNG, WebP), elements, console errors
//   replay(page, { url, steps, ready })   only the steps; the preview and compare modules use it for probes
//   elementsDoc(set, sha256, list, unstable)   captures in the elements.json format of plan 7.3
//   measure(page)                  the elements of the page as it is now
//   jobsOf, improvedJobs, probedJobs, besideNew   how each state is entered on both pages; the briefing takes the same ways
// Commands: shoot cur (current screens), shoot aft (the improved page and spec/*.json).
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { sleep } from '../cdp.mjs';
import { decodePng } from '../png.mjs';
import { stepText, withBrowser } from './browser-adapter.mjs';
import { SHOTS, lookAt, toLook } from './look.mjs';
import { itemElements, readPages } from './preview-compare.mjs';
import { PfError, assertInputUnchanged, beginPhase, canSkip, failPhase, filledIn, finishPhase, hashInputs, readJson, readRun, recordMetrics, resolveRun, sha256, writeFileAtomic, writeJson } from './run-state.mjs';
import { DOC_ITEM, STYLE_PROPS, validate } from './schema.mjs';
import { serve } from './static-server.mjs';
import { removeTree } from '../remove-tree.mjs';

/** The longest side of one picture in device pixels. WebP cannot hold more. */
export const MAX_SIDE = 16383;
const MEASURE_MS = 120000; // a page with tens of thousands of elements takes long
const NOISE = 8; // a channel difference up to this is not a change
const MESSAGE_MS = 1000; // the browser's own message about a field fades in for more than 300 ms

// ---------- measuring ----------

/** Runs in the page. Element positions are CSS pixels from the top left of the document. */
function readElements({ props }) {
  const round = (n) => Math.round(n * 100) / 100;
  const SKIP = new Set(['script', 'style', 'template', 'noscript', 'head', 'link', 'meta', 'title', 'base']);
  const seen = new Map(), items = [], styles = [], known = new Map(), selectors = new Map(), scrolled = __pf.scrolled();

  // addresses without the random port of the server
  const local = (s) => s.replaceAll(location.origin, '');
  const styleOf = (cs) => {
    const values = props.map((p) => local(String(cs[p] ?? '')));
    const key = values.join('\n');
    if (!known.has(key)) { known.set(key, styles.length); styles.push(values); }
    return known.get(key);
  };
  const pseudo = (el, which) => {
    const cs = getComputedStyle(el, which);
    if (cs.content === 'none' || cs.content === 'normal' || cs.display === 'none') return null;
    return { content: local(cs.content), w: round(parseFloat(cs.width) || 0), h: round(parseFloat(cs.height) || 0), style: styleOf(cs) };
  };
  const graphic = (el) => {
    if (el.localName === 'svg') return local(el.outerHTML);
    if (el.localName === 'img') return el.getAttribute('src') ?? '';
    if (el.localName === 'canvas') { try { return el.toDataURL(); } catch { return null; } }
    return null;
  };

  // ---- contrast of text on its background; null when a picture, a filter or an unknown color is involved
  const rgba = (s) => { const m = /^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/.exec(s); return m && [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]]; };
  const over = (top, below) => [0, 1, 2].map((i) => top[i] * top[3] + below[i] * (1 - top[3]));
  const light = (c) => c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (el) => {
    const layers = [];
    for (let e = el; e; e = __pf.prop(e, 'parentElement')) {
      const cs = getComputedStyle(e), c = rgba(cs.backgroundColor);
      if (!c || cs.backgroundImage !== 'none' || cs.opacity !== '1' || cs.filter !== 'none' || cs.mixBlendMode !== 'normal') return null;
      if (c[3] > 0) layers.push(c);
      if (c[3] === 1) break;
      if (cs.position === 'fixed' || cs.position === 'absolute') return null; // what lies behind is not a parent
    }
    const color = rgba(getComputedStyle(el).color);
    if (!color) return null;
    const back = layers.reduceRight((below, c) => over(c, below), [255, 255, 255]);
    const [a, b] = [light(over(color, back)), light(back)].sort((x, y) => y - x);
    return round((a + 0.05) / (b + 0.05));
  };

  const add = (el, parent) => {
    if (SKIP.has(el.localName)) return;
    const r = el.getBoundingClientRect(), tag = el.localName, visible = __pf.visible(el);
    const text = tag === 'textarea' ? '' : __pf.tidy([...__pf.prop(el, 'childNodes')].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.data).join(' '));
    const attr = (name) => el.getAttribute(name);
    const at = items.length;
    seen.set(el, at);
    items.push({
      selector: __pf.selectorOf(el, selectors), item: attr('data-mx-item'), text, role: __pf.roleOf(el),
      dom: { id: attr('id') || null, tag, classes: [...__pf.prop(el, 'classList')], parent },
      attrs: { placeholder: attr('placeholder'), 'aria-label': attr('aria-label'), title: attr('title'), alt: attr('alt'),
        value: __pf.valueOf(el), checked: /^(checkbox|radio)$/.test(el.type) && tag === 'input' ? el.checked : null, selected: tag === 'option' ? el.selected : null,
        'aria-expanded': attr('aria-expanded'), 'aria-pressed': attr('aria-pressed'), type: tag === 'input' ? el.type : null },
      style: styleOf(getComputedStyle(el)), before: pseudo(el, '::before'), after: pseudo(el, '::after'), graphic: graphic(el),
      rect: { x: round(r.x + scrolled.x), y: round(r.y + scrolled.y), w: round(r.width), h: round(r.height) }, visible,
      contrast: visible && text ? contrast(el) : null,
    });
    if (tag !== 'svg') for (const child of __pf.prop(el, 'children')) add(child, at);
  };
  add(document.documentElement, null);
  return { items, styles };
}

/** Runs in the page. Visible elements below a picture of height `h` that scrolling a part of the page would bring up. */
function belowPicture(h) {
  const y = __pf.scrolled().y, up = (el) => __pf.prop(el, 'parentElement'), bottom = (el) => el.getBoundingClientRect().bottom + y;
  const scrolls = (el) => /auto|scroll/.test(getComputedStyle(el).overflowY) && __pf.prop(el, 'scrollHeight') > __pf.prop(el, 'clientHeight') + 1;
  const inScroller = (el) => { for (let e = up(el); e; e = up(e)) if (scrolls(e)) return true; return false; };
  const below = [...document.querySelectorAll('body *')].filter((el) => bottom(el) > h + 1 && __pf.visible(el) && inScroller(el)).map(bottom);
  return below.length ? { count: below.length, bottom: Math.round(Math.max(...below)) } : null;
}

const ITEM = /^(S\d{2,}-\d+|DOC)$/;
/** Embedded pictures take the place of their data by a hash. An open repeat over megabytes, as in {200,}, overflows the call stack. */
const shorten = (s) => s.replace(/data:[^"')\s]{200}[^"')\s]*/g, (d) => `sha256:${sha256(d)}`);

/**
 * { items, styles } of the page as it is now. Passwords are hashes here already, also where the page writes them into a
 * text or an attribute. Selectors, ids and classes stay as they are, because they must find the element.
 */
export async function measure(page, ms = MEASURE_MS) {
  const { items, styles } = await page.run(readElements, { props: STYLE_PROPS }, ms).catch((e) => {
    throw /: no reply in \d+ ms$/.test(e.message) ? new PfError(`요소를 재는 시간이 ${ms / 1000}초를 넘음`) : e;
  });
  for (const e of items) {
    e.text = page.hide(e.text);
    for (const [name, value] of Object.entries(e.attrs)) {
      if (value?.secret !== undefined) e.attrs[name] = `sha256:${sha256(value.secret)}`;
      else if (typeof value === 'string') e.attrs[name] = page.hide(value);
    }
    if (e.graphic !== null) e.graphic = sha256(e.graphic);
    if (!ITEM.test(e.item ?? '')) e.item = null;
    for (const p of [e.before, e.after]) if (p) p.content = shorten(page.hide(p.content));
  }
  return { items, styles: styles.map((v) => Object.fromEntries(STYLE_PROPS.map((p, i) => [p, shorten(v[i])]))) };
}

/** One elements.json from captures [{ screen, state, probe, items, styles }]. Equal styles are stored once. */
export function elementsDoc(set, sourceSha256, captures, unstable = []) {
  const styles = [], known = new Map(), items = [];
  for (const c of captures) {
    const first = items.length;
    const index = c.styles.map((s) => {
      const key = JSON.stringify(s);
      if (!known.has(key)) { known.set(key, styles.length); styles.push(s); }
      return known.get(key);
    });
    const styled = (p) => p && { ...p, style: index[p.style] };
    for (const e of c.items) {
      items.push({ screen: c.screen, state: c.state, probe: c.probe ?? null, ...styled(e), before: styled(e.before), after: styled(e.after),
        dom: { ...e.dom, parent: e.dom.parent === null ? null : e.dom.parent + first } });
    }
  }
  return { schemaVersion: 1, source: { set, sha256: sourceSha256 }, items, styles, unstable };
}

// ---------- pictures ----------

/** The parts of a picture, from top to bottom without a gap. */
export function tilesOf(w, h, dpr) {
  if (w * dpr > MAX_SIDE) throw new PfError(`그림의 폭이 ${MAX_SIDE} 장치 픽셀을 넘음: ${w * dpr}`);
  const step = Math.floor(MAX_SIDE / dpr), tiles = [];
  for (let y = 0; y < h; y += step) tiles.push({ yCss: y, hCss: Math.min(step, h - y) });
  return tiles;
}

/** Areas, in CSS pixels, where two pictures of one state differ. */
export function changedAreas(a, b, dpr) {
  if (a.equals(b)) return [];
  const A = decodePng(a), B = decodePng(b), side = 16 * dpr;
  if (A.width !== B.width || A.height !== B.height) return [{ x: 0, y: 0, w: Math.max(A.width, B.width) / dpr, h: Math.max(A.height, B.height) / dpr }];
  const cols = Math.ceil(A.width / side), marked = new Set();
  for (let i = 0; i < A.data.length; i += 4) {
    if (Math.max(Math.abs(A.data[i] - B.data[i]), Math.abs(A.data[i + 1] - B.data[i + 1]), Math.abs(A.data[i + 2] - B.data[i + 2])) <= NOISE) continue;
    const p = i / 4;
    marked.add(Math.floor(Math.floor(p / A.width) / side) * cols + Math.floor((p % A.width) / side));
  }
  const areas = [];
  while (marked.size) {
    const queue = [marked.values().next().value];
    marked.delete(queue[0]);
    let x0 = Infinity, y0 = Infinity, x1 = 0, y1 = 0;
    while (queue.length) {
      const at = queue.pop(), x = at % cols, y = Math.floor(at / cols);
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + 1); y1 = Math.max(y1, y + 1);
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const next = (y + dy) * cols + x + dx;
        if (x + dx >= 0 && x + dx < cols && marked.delete(next)) queue.push(next);
      }
    }
    areas.push({ x: x0 * 16, y: y0 * 16, w: Math.min(x1 * side, A.width) / dpr - x0 * 16, h: Math.min(y1 * side, A.height) / dpr - y0 * 16 });
  }
  return areas;
}

// ---------- one state ----------

/**
 * Opens the mock, does the steps and takes the mouse away, then waits for `ready`. An error names the step that failed.
 */
export async function replay(page, { url, steps, ready = null }) {
  await page.goto(url);
  await doSteps(page, { steps });
  const left = await leaveMouse(page, steps);
  await doSteps(page, { steps: [], ready });
  // a menu may close a moment after the mouse is gone, and its picture would be without it
  if (left && ready?.selector && !await page.run((s) => [...document.querySelectorAll(s)].some(__pf.visible), ready.selector)) {
    throw new PfError(`준비를 나타내는 요소가 나타났다가 사라짐: ${ready.selector}. 마우스가 떠나면 닫히는 요소면 마지막 동작으로 hover 를 추가`);
  }
  // that message is no part of the page, so settle() does not see it come; :user-invalid misses one that a script asked for
  if (await page.run(() => Boolean(document.activeElement?.matches(':invalid')))) await sleep(MESSAGE_MS);
}
/**
 * Takes the mouse away when its last step was a click. What a click leaves under the mouse looks as if hovered, and in
 * a changed layout that is another element. A state that ends with the mouse on something asks for it with `hover`.
 * Returns whether the mouse was taken away.
 */
export async function leaveMouse(page, steps) {
  const last = steps.findLast((s) => ['click', 'tap', 'hover'].includes(s.do));
  const leave = Boolean(last) && last.do !== 'hover';
  if (leave) await page.leave();
  return leave;
}
export async function doSteps(page, { steps, ready = null }) {
  for (const [i, s] of steps.entries()) {
    try { await page.step(s); } catch (e) { throw new PfError(`${i + 1}번째 동작(${stepText(s)}) 실패. ${e.message}`); }
  }
  if (ready?.selector) { await page.waitFor(ready.selector); await page.settle(); }
}

/** Results of the `expect` list of a probe: [{ selector, passed, found, reason }]. Text is compared with single spaces. */
export function checkExpect(page, expect) {
  return page.run((list) => list.map(({ selector, check, value }) => {
    let all;
    try { all = [...document.querySelectorAll(selector)].filter(__pf.visible); } catch { return { selector, found: 0, passed: false, reason: `잘못된 선택자: ${selector}` }; }
    const text = all.map((e) => __pf.tidy(e.innerText ?? e.textContent));
    const passed = check === 'exists' ? all.length > 0 : check === 'absent' ? all.length === 0 : text.includes(__pf.tidy(value));
    return { selector, found: all.length, passed, reason: passed ? '' : `기대와 다름: ${selector}(찾은 수 ${all.length})` };
  }), expect);
}

/**
 * Replays one state in a page of its own and takes it. job: { url, steps, ready, clip, viewport, clock, seed, formats }.
 * formats is a list of 'png' and 'webp'; an empty list only measures. Without a clip the whole page is taken, and `cut`
 * tells what is left below it: { count, bottom } or null.
 */
export async function captureState(browser, { url, steps, ready = null, clip = null, viewport, clock, seed, formats = ['png'], expect = null }) {
  const page = await browser.newPage({ url, viewport, clock, seed });
  try {
    await replay(page, { url, steps, ready });
    await page.hold(true);
    const { items, styles } = await measure(page);
    const result = { items, styles, errors: page.errors.map(page.hide), expect: expect && await checkExpect(page, expect) };
    if (!formats.length) return result;
    const area = clip ? { x: Math.floor(clip.x), y: Math.floor(clip.y), w: Math.ceil(clip.w), h: Math.ceil(clip.h) }
      : await page.run(() => { const d = document.documentElement; return { x: 0, y: 0, w: d.clientWidth, h: Math.max(d.scrollHeight, d.clientHeight, document.scrollingElement?.scrollHeight ?? 0) }; });
    const cut = clip ? null : await page.run(belowPicture, area.h);
    const tiles = tilesOf(area.w, area.h, viewport.dpr);
    for (const t of tiles) for (const format of formats) t[format] = await page.shot({ format, clip: { x: area.x, y: area.y + t.yCss, w: area.w, h: t.hCss } });
    for (const t of tiles) if (t.png && (t.png.readUInt32BE(16) !== area.w * viewport.dpr || t.png.readUInt32BE(20) !== t.hCss * viewport.dpr)) throw new PfError('그림의 크기가 화면의 크기와 배율에 맞지 않음');
    return { ...result, w: area.w * viewport.dpr, h: area.h * viewport.dpr, dpr: viewport.dpr, clipCss: area, cut, tiles };
  } finally { await page.close(); }
}

/** Areas that are not the same in two replays of one state, by picture and by measurement. */
export function unstableAreas(a, b) {
  const out = a.tiles.length === b.tiles.length && a.w === b.w
    ? a.tiles.flatMap((t, i) => changedAreas(t.png, b.tiles[i].png, a.dpr).map((r) => ({ ...r, x: r.x + a.clipCss.x, y: r.y + a.clipCss.y + t.yCss })))
    : [{ ...a.clipCss }];
  const list = out.map((rect) => ({ rect, reason: '두 번 찍은 그림이 다름' }));
  // the number of a style depends on every style before it, so the values are compared
  const styled = (c, p) => p && { ...p, style: c.styles[p.style] };
  const text = (c, e) => JSON.stringify({ ...styled(c, e), before: styled(c, e.before), after: styled(c, e.after) });
  if (a.items.length !== b.items.length) return [...list, { rect: { ...a.clipCss }, reason: '두 번 잰 요소의 수가 다름' }];
  a.items.forEach((e, i) => { if (text(a, e) !== text(b, b.items[i])) list.push({ rect: b.items[i].rect, reason: '두 번 잰 값이 다름' }); });
  return list;
}

// ---------- shoot ----------

/** 'webp' when this browser gives the same pixels in both formats, else 'png'. preflight keeps the answer in run.json. */
export async function imageFormat(browser) {
  const w = 640, h = 360, page = await browser.newPage({ viewport: { w, h, dpr: 2, mobile: false, touch: false } });
  try {
    await page.run(() => { document.body.innerHTML = '<div style="width:600px;height:300px;background:linear-gradient(45deg,#123,#fed);font:20px sans-serif">\uac00\ub098\ub2e4 ABC 123</div>'; });
    const shot = async (format) => `data:image/${format};base64,${(await page.shot({ format, clip: { x: 0, y: 0, w, h } })).toString('base64')}`;
    const same = async (list) => {
      const [a, b] = await Promise.all(list.map(async (src) => {
        const img = new Image();
        img.src = src;
        if (!await img.decode().then(() => true, () => false)) return [];
        const c = document.createElement('canvas'), pen = c.getContext('2d', { willReadFrequently: true });
        [c.width, c.height] = [img.width, img.height];
        pen.drawImage(img, 0, 0);
        return pen.getImageData(0, 0, c.width, c.height).data;
      }));
      return a.length > 0 && a.length === b.length && a.every((v, i) => v === b[i]);
    };
    // A busy PC sometimes draws the same screen in two slightly different ways, so one unequal pair proves nothing.
    // One equal pair does: a lossy WebP never equals the PNG.
    for (let i = 0; i < 6; i++) if (await page.run(same, [await shot('png'), await shot('webp')])) return 'webp';
    return 'png';
  } finally { await page.close(); }
}
const formatsOf = (run) => [...new Set(['png', run.imageFormat ?? 'webp'])];

const placeName = (j) => `${j.screen}:${j.key}`;

/**
 * Takes every job twice, each time in a new page, and writes the pictures and index.json into <runDir>/<dir>.
 * PNG files are for comparing, the files named in `file` for the reports. A failed job has `error` and no picture.
 */
async function shoot({ runDir, dir, run, html, file, set, jobs, probes = [], formats, stdout }) {
  const names = jobs.map((j) => `${j.screen}-${j.key}`), folded = names.map((n) => n.toLowerCase());
  const bad = names.find((n, i) => /[^\p{L}\p{N}_.-]/u.test(n) || folded.indexOf(folded[i]) !== i);
  if (bad) throw new PfError(`파일 이름으로 쓸 수 없거나 겹치는 상태 이름: ${bad}`);
  const source = { file, sha256: sha256(html) }, final = formats.includes('webp') ? 'webp' : 'png';
  const at = join(runDir, dir);
  removeTree(at);
  mkdirSync(at, { recursive: true });
  const states = [], probeResults = [], captures = [], unstable = [];
  const server = await serve({ html });
  try {
    await withBrowser(async (browser) => {
      const common = { url: server.url, clock: run.clock, seed: run.randomSeed };
      for (const [n, j] of jobs.entries()) {
        const job = { ...common, steps: j.steps, ready: j.ready, clip: j.clip, viewport: j.viewport };
        const base = { screen: j.screen, key: j.key };
        try {
          const first = await captureState(browser, { ...job, formats: ['png'] }), shot = await captureState(browser, { ...job, formats });
          const areas = unstableAreas(first, shot).map((u) => ({ screen: j.screen, state: j.key, ...u }));
          unstable.push(...areas);
          captures.push({ screen: j.screen, state: j.key, items: shot.items, styles: shot.styles });
          const tiles = shot.tiles.map((t, i) => {
            const stem = `${dir}/${names[n]}${shot.tiles.length > 1 ? `-part${i + 1}` : ''}`;
            for (const f of formats) writeFileAtomic(join(runDir, `${stem}.${f}`), t[f]);
            return { file: `${stem}.${final}`, sha256: sha256(t[final]), yCss: t.yCss, hCss: t.hCss, png: { file: `${stem}.png`, sha256: sha256(t.png) } };
          });
          states.push({ ...base, error: null, w: shot.w, h: shot.h, dpr: shot.dpr, clipCss: shot.clipCss, cut: shot.cut, capturedAt: new Date().toISOString(), tiles, errors: shot.errors });
          stdout.write(`${placeName(j)} 캡처${tiles.length > 1 ? `(${tiles.length}조각)` : ''}${areas.length ? `, 흔들리는 영역 ${areas.length}곳` : ''}${shot.cut ? `, 그림 아래에 남은 요소 ${shot.cut.count}개(${shot.cut.bottom}px 까지). 필요하면 scroll 동작을 쓴 상태를 추가` : ''}\n`);
        } catch (e) {
          if (!(e instanceof PfError)) throw e;
          states.push({ ...base, error: e.message });
        }
      }
      for (const p of probes) {
        try {
          const r = await captureState(browser, { ...common, steps: p.steps, ready: p.ready, viewport: p.viewport, formats: [], expect: p.expect });
          captures.push({ screen: p.screen, state: p.key, probe: p.id, items: r.items, styles: r.styles });
          const failed = r.expect.filter((x) => !x.passed);
          probeResults.push({ id: p.id, passed: !failed.length, reason: failed.map((x) => x.reason).join(', '), errors: r.errors });
        } catch (e) {
          if (!(e instanceof PfError)) throw e;
          probeResults.push({ id: p.id, passed: false, reason: e.message, errors: [] });
        }
      }
    });
  } finally { await server.close(); }
  const index = { schemaVersion: 1, source, states, probes: probeResults };
  const elements = inContract('elements.json', 'elements', elementsDoc(set, source.sha256, captures, unstable));
  writeJson(join(at, 'index.json'), index);
  return { index, elements };
}

/** Starts a phase, does the work and closes the phase. `work` returns { outputs, metrics, problems }. */
async function inPhase({ runDir, name, inputs, stdout, stderr }, work) {
  const { skip } = canSkip(runDir, name, inputs);
  if (skip) { stdout.write('입력과 출력이 그대로라 캡처를 건너뜀\n'); return 0; }
  beginPhase(runDir, name, inputs);
  let done;
  try { done = await work(); } catch (e) { failPhase(runDir, name, e.message); throw e; }
  recordMetrics(runDir, name, done.metrics);
  if (done.problems.length) {
    failPhase(runDir, name, `실패 ${done.problems.length}건`);
    stderr.write(`${done.problems.map((p) => `실패: ${p}`).join('\n')}\n`);
    return 1;
  }
  finishPhase(runDir, name, done.outputs);
  return 0;
}

function inContract(name, kind, value) {
  const problems = validate(kind, value);
  if (problems.length) throw new PfError(`${name} 이 계약에 맞지 않음. ${problems.slice(0, 5).join(', ')}`);
  return value;
}
const checked = (runDir, file, kind) => inContract(file, kind, readJson(join(runDir, file)));

/** Every state of the plan as a job. `change(screen, state)` may give other steps. */
export const jobsOf = (run, plan, change = () => ({})) => plan.screens.flatMap((s) => {
  const viewport = run.viewports.find((v) => v.id === s.viewport);
  if (!viewport) throw new PfError(`${s.id} 의 뷰포트가 run.json 에 없음: ${s.viewport}`);
  return s.states.map((x) => ({ screen: s.id, key: x.key, steps: x.steps, ready: x.ready ?? null, clip: x.clip, viewport, ...change(s, x) }));
});
/**
 * The states of the improved page. One of the screen plan keeps the way of the current page in `original`, and one that
 * the improvement added has its line of after-plan.json in `entry`.
 */
export function improvedJobs(run, plan, after) {
  const jobs = jobsOf(run, plan, (s, x) => {
    const e = after.states.find((a) => a.screen === s.id && a.key === x.key);
    return { original: { steps: x.steps, ready: x.ready ?? null }, ...(e?.aftSteps.length ? { steps: e.aftSteps, ready: e.aftReady ?? null } : e?.aftReady ? { ready: e.aftReady } : {}) };
  });
  for (const e of after.states.filter((s) => s.origin === 'new')) {
    const same = jobs.find((j) => j.screen === e.screen);
    if (!same) throw new PfError(`after-plan.json 의 화면이 screen-plan.json 에 없음: ${e.screen}`);
    jobs.push({ screen: e.screen, key: e.key, steps: e.aftSteps, ready: e.aftReady ?? null, clip: null, viewport: same.viewport, entry: e });
  }
  return jobs;
}
/** The state of the screen plan that the current page shows beside a state the improvement added. */
export function besideNew(screen, entry, items) {
  const item = items.find((i) => i.id === entry.item);
  return item?.screen === screen.id ? item.state : screen.states[0].key;
}
const settings = (run, formats) => ({ viewports: run.viewports, clock: run.clock, randomSeed: run.randomSeed, formats, maxSide: MAX_SIDE });
const countOf = ({ index, elements }) => ({ states: index.states.length, failedStates: index.states.filter((s) => s.error).length, unstableAreas: elements.unstable.length, probes: index.probes.length });

async function shootCurrent({ runDir, run, stdout, stderr }) {
  const html = readFileSync(join(runDir, 'base.html'));
  if (run.base && run.base.sha256 !== sha256(html)) throw new PfError('base.html 이 준비 단계 뒤에 바뀜');
  if (existsSync(join(runDir, 'out', 'mock.html')) && !readFileSync(join(runDir, 'out', 'mock.html')).equals(html)) throw new PfError('out/mock.html 과 base.html 의 내용이 다름');
  const plan = checked(runDir, 'screen-plan.json', 'screen-plan'), formats = formatsOf(run);
  const inputs = hashInputs(runDir, ['base.html', 'screen-plan.json'], settings(run, formats));
  const code = await inPhase({ runDir, name: 'current', inputs, stdout, stderr }, async () => {
    const shot = await shoot({ runDir, dir: 'shots/cur', run, html, file: 'out/mock.html', set: 'current', jobs: jobsOf(run, plan), formats, stdout });
    writeJson(join(runDir, 'elements.json'), shot.elements);
    return { outputs: ['shots/cur', 'elements.json'], metrics: countOf(shot), problems: shot.index.states.filter((s) => s.error).map((s) => `${placeName(s)} 상태에 들어가지 못함. ${s.error}`) };
  });
  const left = code ? '' : toLook(lookAt(runDir, SHOTS));
  if (left) stdout.write(`현재 화면 ${left}. 적은 장수가 확인 1에 나옴\n`);
  return code;
}

// ---------- shoot aft ----------

/** Starts a reason that this program wrote. Only a reason without it is a person's explanation. */
const AUTO = '자동 기록: ';

/** Pictures of the current page after the probe that an approved preview was taken after. */
export const PROBED = 'shots/cur-probe';

/** Every JSON file of a folder and its subfolders. */
const jsonIn = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.json')).sort().map((f) => readJson(join(dir, f))) : []);

/** Probes of the approved items: those of their change sets and the cross probes whose items are all approved. */
function approvedProbes(runDir, approval) {
  const option = new Map(approval.approvedItems.map((a) => [a.item, a.option]));
  const sets = jsonIn(join(runDir, 'previews', 'changes')).filter((c) => c.items.every((i) => option.get(i.item) === i.option));
  const cross = ['previews', 'modify'].map((d) => join(runDir, d, 'cross-probes.json')).filter((f) => existsSync(f)).flatMap((f) => readJson(f).probes);
  const all = [...cross.filter((p) => p.items.every((i) => i === DOC_ITEM || option.has(i))), ...sets.flatMap((c) => c.probes)];
  const changes = new Map(jsonIn(join(runDir, 'modify', 'supplements')).filter((r) => r.active).flatMap((r) => r.probeChanges.map((c) => [c.id, c.expect])));
  return [...new Map(all.map((p) => [p.id, p])).values()].map((p) => ({ ...p, expect: changes.get(p.id) ?? p.expect }));
}

/** A probe as a job that starts with the steps of one of `list`. */
function probeJob(p, list) {
  const from = list.find((j) => j.screen === p.from.screen && j.key === p.from.state);
  if (!from) throw new PfError(`확인 조작의 시작 상태가 없음: ${p.id}`);
  return { ...p, screen: from.screen, key: from.key, viewport: from.viewport, steps: [...from.steps, { do: 'wait', selector: from.ready?.selector ?? '' }, ...p.steps] };
}
/** An item approved with a preview after a probe: the current page of its new state is taken after the same probe. `jobs` are those of the improved page. */
export function probedJobs({ runDir, run, plan, items, approval, jobs, probes = approvedProbes(runDir, approval) }) {
  const previews = existsSync(join(runDir, 'previews.json')) ? readJson(join(runDir, 'previews.json')).entries : [];
  return items.filter((i) => approval.approvedItems.some((a) => a.item === i.id)).flatMap((item) => {
    const { previewId } = approval.approvedItems.find((a) => a.item === item.id), probe = probes.find((p) => p.id === previews.find((e) => e.id === previewId)?.probe);
    const own = jobs.filter((j) => j.entry?.item === item.id), to = probe && (own.find((j) => j.screen === probe.from.screen) ?? own[0]);
    // on another screen the reports look its boxes up in the first state there, so the picture stays that one
    return to?.screen === item.screen ? [{ ...probeJob(probe, jobsOf(run, plan)), screen: to.screen, key: to.key, clip: null }] : [];
  });
}

/** Numbered boxes of the items in one picture, measured from its top left. Parts outside the picture are cut off. */
export function boxesOf(elements, items, { screen, key, w, h, dpr, clipCss }) {
  const here = elements.items.filter((e) => e.screen === screen && e.state === key && e.probe === null && e.visible);
  const round = (n) => Math.round(n * 100) / 100;
  return items.flatMap((item) => {
    const parentOf = (e) => (e.dom.parent === null ? null : elements.items[e.dom.parent]);
    const marked = here.filter((e) => e.item === item.id && parentOf(e)?.item !== item.id);
    return (marked.length ? marked : here.filter((e) => item.selectors.includes(e.selector))).flatMap((e) => {
      const x = Math.max(0, e.rect.x - clipCss.x), y = Math.max(0, e.rect.y - clipCss.y);
      const right = Math.min(w / dpr, e.rect.x - clipCss.x + e.rect.w), bottom = Math.min(h / dpr, e.rect.y - clipCss.y + e.rect.h);
      return right > x && bottom > y ? [{ n: Number(item.id.split('-')[1]), item: item.id, selector: e.selector, x: round(x), y: round(y), w: round(right - x), h: round(bottom - y) }] : [];
    });
  });
}

/**
 * The boxes of the items on the improved page, at the same elements as in the previews: those with a mark, and those
 * the selectors name in the state `from` of the page before, `original`. A new id gives an element another selector.
 */
export function finalBoxes(elements, items, s, original, from) {
  const nodes = readPages(elements).get(placeName(s)) ?? [], before = readPages(original).get(from) ?? null;
  const found = items.map((i) => ({ ...i, selectors: itemElements(i, nodes, before).map((n) => n.e.selector) }));
  return boxesOf({ ...elements, items: elements.items.map((e) => ({ ...e, item: null })) }, found, s); // the marks are followed already
}

async function shootImproved({ runDir, run, stdout, stderr }) {
  const read = (file, kind) => checked(runDir, file, kind);
  const html = readFileSync(join(runDir, 'out', 'modify.html')), base = readFileSync(join(runDir, 'base.html')), formats = formatsOf(run);
  const plan = read('screen-plan.json', 'screen-plan'), items = read('items.json', 'items').items, approval = read('approval-2.json', 'approval');
  const after = read('after-plan.json', 'after-plan'), elementsNow = read('elements.json', 'elements'), current = readJson(join(runDir, 'shots', 'cur', 'index.json'));
  const stateOf = (index, screen, key) => index.states.find((s) => s.screen === screen && s.key === key);
  const missing = plan.screens.flatMap((s) => s.states.map((x) => ({ screen: s.id, key: x.key }))).filter((j) => stateOf(current, j.screen, j.key)?.error !== null).map(placeName);
  if (missing.length || run.phases.current?.status !== 'done') throw new PfError(`현재 화면 캡처를 먼저 끝내야 함${missing.length ? `. 캡처하지 못한 상태: ${missing.join(', ')}` : ''}`);
  if (current.source.sha256 !== sha256(base)) throw new PfError('base.html 이 현재 화면 캡처 뒤에 바뀜');
  const entryOf = (screen, key) => after.states.find((s) => s.screen === screen && s.key === key);
  const approved = items.filter((i) => approval.approvedItems.some((a) => a.item === i.id));

  const jobs = improvedJobs(run, plan, after), limit = run.previewLimits.comboProbes, probes = approvedProbes(runDir, approval);
  const wanted = probes.map((p) => probeJob(p, jobs)), probed = probedJobs({ runDir, run, plan, items, approval, jobs, probes });

  const replayed = after.states.map(({ screen, key, origin, aftSteps, aftReady }) => ({ screen, key, origin, aftSteps, aftReady: aftReady ?? null })).filter((s) => s.origin === 'new' || s.aftSteps.length || s.aftReady);
  const inputs = hashInputs(runDir, ['out/modify.html', 'screen-plan.json', 'items.json', 'approval-2.json', 'elements.json', 'shots/cur'],
    { ...settings(run, formats), afterStates: replayed, probes: wanted.map(({ id, steps, ready, expect }) => ({ id, steps, ready: ready ?? null, expect })), probed: probed.map(({ screen, key, steps, ready }) => ({ screen, key, steps, ready: ready ?? null })) });
  return inPhase({ runDir, name: 'after', inputs, stdout, stderr }, async () => {
    const shot = await shoot({ runDir, dir: 'shots/aft', run, html, file: 'out/modify.html', set: 'final', jobs, probes: wanted.slice(0, limit), formats, stdout });
    const problems = [];
    shot.index.probesSkipped = wanted.slice(limit).map((p) => ({ id: p.id, reason: '상한' }));
    writeJson(join(runDir, 'shots', 'aft', 'index.json'), shot.index);
    writeJson(join(runDir, 'shots', 'aft', 'elements.json'), shot.elements);
    removeTree(join(runDir, PROBED));
    const now = probed.length ? await shoot({ runDir, dir: PROBED, run, html: base, file: 'out/mock.html', set: 'current', jobs: probed, formats, stdout: { write: (s) => stdout.write(`현재 화면 ${s}`) } }) : null;

    // The original steps are tried again where the improvement brought its own: does the old way still work?
    const old = await originalReplays({ html, run, jobs: jobs.filter((j) => j.original && j.steps !== j.original.steps) });
    for (const j of jobs) {
      const s = stateOf(shot.index, j.screen, j.key), before = stateOf(current, j.screen, j.key), entry = entryOf(j.screen, j.key);
      if (s.error) problems.push(`${placeName(j)} 상태에 들어가지 못함. ${s.error}`);
      const fresh = s.error || !before ? [] : s.errors.filter((e) => !(before.errors ?? []).includes(e));
      if (fresh.length) problems.push(`${placeName(j)} 에 새 콘솔 오류 ${fresh.length}건. ${fresh[0]}`);
      if (j.entry) continue;
      const kept = !s.error && !old.has(placeName(j)), given = entry?.reason.startsWith(AUTO) ? '' : filledIn(entry?.reason);
      const originalReplay = kept ? 'ok' : !s.error && given ? 'intended-change' : 'regression';
      const why = kept ? '' : s.error ?? old.get(placeName(j)), reason = given || (why && AUTO + why);
      if (originalReplay === 'regression' && !s.error) problems.push(`${placeName(j)} 의 원래 동작이 이유 없이 실패함. ${why}. 의도한 변경이면 after-plan.json 의 reason 에 무엇을 왜 바꿔 그 동작이 달라졌는지 적고 shoot aft 를 다시 실행. '없음' 은 까닭이 아님`);
      if (entry) Object.assign(entry, { originalReplay, reason });
      else after.states.push({ screen: j.screen, key: j.key, origin: 'existing', aftSteps: [], aftReady: null, reason, item: null, originalReplay });
    }
    writeJson(join(runDir, 'after-plan.json'), after);

    const picture = (index, s, boxes) => ({ w: s.w, h: s.h, dpr: s.dpr, clipCss: s.clipCss, source: { ...index.source, capturedAt: s.capturedAt },
      tiles: s.tiles.map(({ file, sha256: hash, yCss, hCss }) => ({ file, sha256: hash, yCss, hCss })), boxes });
    removeTree(join(runDir, 'spec'));
    for (const screen of plan.screens) {
      const states = jobs.filter((j) => j.screen === screen.id).map((j) => {
        const item = items.find((i) => i.id === j.entry?.item), curKey = j.entry ? besideNew(screen, j.entry, items) : j.key;
        const s = stateOf(shot.index, j.screen, j.key), then = now && stateOf(now.index, j.screen, j.key);
        if (then?.error) stdout.write(`${placeName(j)} 의 현재 화면을 확인 조작 뒤에 찍지 못해 ${curKey} 상태로 보임. ${then.error}\n`);
        const on = (list) => list.filter((i) => i.screen === screen.id && (i.state === j.key || i === item));
        const [index, elements, shown] = then?.error === null ? [now.index, now.elements, then] : [current, elementsNow, stateOf(current, j.screen, curKey)];
        return { key: j.key, cur: picture(index, shown, boxesOf(elements, on(items), shown)), aft: s.error ? null : picture(shot.index, s, finalBoxes(shot.elements, on(approved), s, elements, placeName(shown))), aftReason: s.error ?? '' };
      });
      writeJson(join(runDir, 'spec', `${screen.id}.json`), { schemaVersion: 1, id: screen.id, states });
    }
    const failed = shot.index.probes.filter((p) => !p.passed);
    for (const p of failed) stdout.write(`확인 조작 ${p.id} 가 기대와 다름. ${p.reason}\n`);
    return { outputs: ['shots/aft', ...(now ? [PROBED] : []), 'spec', 'after-plan.json'], metrics: { ...countOf(shot), failedProbes: failed.length, skippedProbes: shot.index.probesSkipped.length }, problems };
  });
}

/** Tries the steps of the screen plan on the improved page. Returns the places that failed and why. */
async function originalReplays({ html, run, jobs }) {
  const failed = new Map();
  if (!jobs.length) return failed;
  const server = await serve({ html });
  try {
    await withBrowser(async (browser) => {
      for (const j of jobs) {
        try { await captureState(browser, { url: server.url, ...j.original, viewport: j.viewport, clock: run.clock, seed: run.randomSeed, formats: [] }); } catch (e) {
          if (!(e instanceof PfError)) throw e;
          failed.set(placeName(j), e.message);
        }
      }
    });
  } finally { await server.close(); }
  return failed;
}

const shootCommand = (work, files) => ({
  usage: '[--run <실행 폴더>]',
  options: { run: { type: 'string' } },
  async run({ positionals, options, cwd, stdout, stderr }) {
    if (positionals.length) throw new PfError(`모르는 인자: ${positionals.join(' ')}`, 2);
    const runDir = resolveRun({ options, cwd }), run = readRun(runDir);
    for (const f of files) if (!existsSync(join(runDir, f))) throw new PfError(`캡처에 필요한 파일이 없음: ${f}`, 2);
    assertInputUnchanged(run);
    return work({ runDir, run, stdout, stderr });
  },
});
export const commands = {
  'shoot cur': shootCommand(shootCurrent, ['base.html', 'screen-plan.json']),
  'shoot aft': shootCommand(shootImproved, ['out/modify.html', 'screen-plan.json', 'items.json', 'elements.json', 'shots/cur/index.json', 'approval-2.json', 'after-plan.json', 'base.html']),
};
