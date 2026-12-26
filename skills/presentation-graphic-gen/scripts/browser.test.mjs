// browser.test.mjs: the engine and the gates in a real headless browser. Skips (with the reason) when no Chrome,
// Edge or Chromium is found; set CHROME to point at one.
// Run: node --test scripts/browser.test.mjs
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { SAMPLE, SKILL } from './build.mjs';
import { check, continuityOf, DECOR, OWN_CLOCKS, PLAY_MOTION, playAll, takeAgain } from './check.mjs';
import { findBrowser, launch, sleep } from './cdp.mjs';
import { decodePng, diffPng } from './png.mjs';
import { mp4Writer } from './record.mjs';

const BROWSER = findBrowser();
const SKIP = BROWSER ? false : 'no Chrome, Edge or Chromium found (set CHROME to the browser executable); browser tests not run';
if (SKIP) process.stdout.write(`# SKIP browser tests: ${SKIP}\n`);

const BUILD = join(SKILL, 'scripts', 'build.mjs'), CHECK = join(SKILL, 'scripts', 'check.mjs');
const STAMP = '261118+0900';
let TMP, PRESENT, REVIEW, b, page;

function buildDeck(script, dir, extra = []) {
  const r = spawnSync(process.execPath, [BUILD, script, '--dir', dir, '--stamp', STAMP, ...extra], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const name = script.replace(/^.*[\\/]/, '').replace(/\.md$/, '');
  return { review: join(dir, `${name}-review-${STAMP}.html`), present: join(dir, `${name}-present-${STAMP}.html`) };
}
// a one-section deck whose scene file is `scene` (steps s1-1, s1-2)
function miniDeck(dirName, scene) {
  const dir = join(TMP, dirName);
  mkdirSync(join(dir, 'scenes'), { recursive: true });
  writeFileSync(join(dir, 'mini.md'), '# 작은 덱\n\n## 1. 하나\n\n### 1-1\n화면: 첫째\n말: 하나.\n\n### 1-2\n화면: 둘째\n말: 둘.\n');
  writeFileSync(join(dir, 'scenes', '01.js'), scene);
  return buildDeck(join(dir, 'mini.md'), join(dir, 'out'));
}
// what check.mjs does for the continuity gate, in the test's own page `p` with the deck at `u` open
async function playJumped(p, u, prefix) {
  const steps = await p.eval('__deck.steps'), clip = { x: 0, y: 0, width: 1920, height: 1080 };
  const stills = steps.map((s) => `${prefix}${s.id}.png`), jumpShots = [];
  for (let i = 0; i < steps.length; i++) { await p.eval(`__deck.jump(${i})`); jumpShots.push(await p.shot(stills[i], clip)); }
  const diffs = await playAll(p, { url: u, steps, stills, jumpShots, clip });
  return { ...continuityOf(diffs), stills, steps: diffs };
}
const nums = (s) => (String(s).match(/-?\d+(\.\d+)?(e-?\d+)?/g) || []).map(Number);
const STATE = (sel) => `(() => { const e = document.querySelector(${JSON.stringify(sel)}), cs = getComputedStyle(e);
  return { translate: cs.translate, scale: cs.scale, opacity: cs.opacity }; })()`;
function vec(st) {
  const t = nums(st.translate === 'none' ? '0 0' : st.translate), s = nums(st.scale === 'none' ? '1' : st.scale);
  return { x: t[0] || 0, y: t[1] || 0, s: s[0], o: +st.opacity };
}
const near = (a, b, eps = 1e-3) => Math.abs(a - b) <= eps;

describe('engine in a browser', { skip: SKIP }, () => {
  before(async () => {
    TMP = mkdtempSync(join(tmpdir(), 'pgg-browser-test-'));
    ({ review: REVIEW, present: PRESENT } = buildDeck(SAMPLE, join(TMP, 'sample')));
    b = await launch({ browser: BROWSER });
    page = await b.open(null, { media: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] }); // the keys test plays steps even under an OS Reduce Motion setting
  });
  after(() => { if (b) b.close(); if (TMP) rmSync(TMP, { recursive: true, force: true }); });

  const url = (f, hash = '') => pathToFileURL(f).href + hash;

  test('check.mjs passes every gate on the sample (present and review)', { timeout: 300000 }, () => {
    for (const f of [PRESENT, REVIEW]) {
      const r = spawnSync(process.execPath, [CHECK, f, '--script', SAMPLE], { encoding: 'utf8', timeout: 280000 });
      const lines = r.stdout.split('\n').filter((l) => /^(PASS|FAIL) /.test(l));
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.deepEqual(lines.map((l) => l.split(':')[0]).sort(), ['PASS console-errors', 'PASS continuity', 'PASS decorations', 'PASS decorations-played', 'PASS layout', 'PASS network', 'PASS safe-area',
        'PASS snapshots', 'PASS step-count', 'PASS text-size', 'PASS word-gaps'].sort());
      assert.match(r.stdout, /PASS continuity: jump == play for 16\/16 steps/);
    }
  });

  test('a recorded MP4 shows the colors it was made from', { timeout: 120000 }, async () => {
    const colors = [[31, 56, 100], [255, 0, 0], [0, 255, 0], [60, 180, 90]], w = 1280, h = 720;
    const px = new Uint8Array(w * h * 4);
    for (let o = 0; o < px.length; o += 4) px.set([...colors[Math.floor((o / 4 % w) / (w / 4))], 255], o);
    const enc = await mp4Writer({ width: w, height: h, fps: 30, quality: 10 });
    for (let i = 0; i < 5; i++) enc.add(px);
    writeFileSync(join(TMP, 'color.mp4'), enc.finish().bytes);
    writeFileSync(join(TMP, 'color.html'), '<!doctype html><html data-ready="1"><script>window.__deck = {}</script><video muted src="color.mp4"></video>');
    const p = await b.open(url(join(TMP, 'color.html')));
    let shown;
    try {
      shown = await p.eval(`(async () => {
        const v = document.querySelector('video');
        await new Promise((ok, no) => { v.onended = ok; v.onerror = () => no(new Error('the video does not play: ' + v.error.message)); v.play().catch(no); });
        const c = document.createElement('canvas'); c.width = ${w}; c.height = ${h};
        const g = c.getContext('2d'); g.drawImage(v, 0, 0);
        return [0, 1, 2, 3].map((i) => [...g.getImageData((i + 0.5) * ${w / 4}, ${h / 2}, 1, 1).data].slice(0, 3)); })()`);
    } finally {
      await p.close(); // left open it is the front tab, and full Chrome draws nothing in the tab of the tests after it
    }
    // 12: Chromium's own rounding shows the blue of (0, 255, 0) as 11; the encoded value is exact. BT.601 pixels gave 25 on red.
    colors.forEach((c, i) => c.forEach((v, k) => assert.ok(Math.abs(v - shown[i][k]) <= 12, `${c} is shown as ${shown[i]}`)));
  });

  test('check.mjs fails a deck with an error, small text and text outside the safe area', { timeout: 120000 }, async () => {
    const d = miniDeck('broken', `Deck.scene({ section: 1, css: '.s01 .a { position: absolute; left: 40px; top: 200px; font-size: 20px; }',
      html: (d) => { console.error('scene says no'); return '<p class="a" data-r="a">' + d.esc(d.lines('s1-1')[0]) + '</p><p data-r="b">' + d.esc(d.lines('s1-2')[0]) + '</p>'; },
      steps: { 's1-1'(s) { s.fadeIn('a'); }, 's1-2'(s) { s.fadeIn('b'); } } });`);
    const r = await check(d.present, { out: join(TMP, 'broken-check'), log: () => {} });
    const by = Object.fromEntries(r.results.map((x) => [x.gate, x.ok]));
    assert.equal(r.ok, false);
    assert.equal(by['console-errors'], false);
    assert.equal(by['safe-area'], false);
    assert.equal(by['text-size'], false);
    assert.equal(by.continuity, true);
    assert.equal(by.network, true);
  });

  test('decorations gate: a bar sized by hand under a text line fails; s.underline and s.mark pass', { timeout: 120000 }, async () => {
    const css = '.s01 .t { position: absolute; left: 300px; top: 400px; font-size: 56px; white-space: nowrap; } .s01 .bar { position: absolute; left: 300px; top: 480px; width: 640px; height: 12px; background: var(--accent-solid); }';
    const html = "'<p class=\"t\" data-r=\"t\">' + d.esc(d.lines('s1-1')[0]) + ' 문장 하나</p>'";
    const bad = miniDeck('decor-bad', `Deck.scene({ section: 1, css: '${css}', html: (d) => ${html} + '<i class="bar" data-r="bar"></i>',
      steps: { 's1-1'(s) { s.fadeIn('t'); }, 's1-2'(s) { s.draw('bar'); } } });`);
    const good = miniDeck('decor-good', `Deck.scene({ section: 1, css: '${css}', html: (d) => ${html} + '<i class="ul" data-r="ul"></i>',
      steps: { 's1-1'(s) { s.fadeIn('t'); }, 's1-2'(s) { s.underline('ul', 't'); s.mark('t', { at: 0.4 }); } } });`);
    const rb = await check(bad.present, { out: join(TMP, 'decor-bad-check'), log: () => {} });
    const rg = await check(good.present, { out: join(TMP, 'decor-good-check'), log: () => {} });
    const gb = rb.results.find((x) => x.gate === 'decorations'), gg = rg.results.find((x) => x.gate === 'decorations');
    assert.equal(gb.ok, false, 'the hand-sized bar must fail');
    assert.match(gb.lines.join(' '), /s1-2: bar under "첫째 문장 하나" does not match its text: bar x 300-940/);
    // scene-api.md and gates.md tell a bar chart to use 21px or more
    await page.goto(url(bad.present, '#1'));
    const found = (h) => page.eval(`(document.querySelector('.s01 .bar').style.height = '${h}px', ${DECOR}.length)`);
    assert.deepEqual([await found(20), await found(21)], [1, 0], 'a bar of 21px is not read as an underline');
    assert.equal(gg.ok, true, gg.lines.join(' | '));
    assert.equal(rg.ok, true, rg.results.filter((x) => !x.ok).map((x) => x.gate + ' ' + x.lines.join(' ')).join(' | '));
  });

  test('focus outline: one element inside its target, in its shape; moving focus fades the old one out', async () => {
    await page.goto(url(PRESENT, '#1'));
    const r = await page.eval(`(() => { const chips = [...document.querySelectorAll('.s01 [data-r="chip"]')];
      return chips.map((c) => { const fx = c.querySelector(':scope > .fx-focus'); if (!fx) return null; const cs = getComputedStyle(fx);
        return { op: +cs.opacity, kids: fx.children.length, r: parseFloat(cs.borderTopLeftRadius), target: parseFloat(getComputedStyle(c).borderTopLeftRadius),
          border: ['Top', 'Right', 'Bottom', 'Left'].map((d) => parseFloat(cs['border' + d + 'Width'])) }; }); })()`);
    assert.equal(r.length, 3);
    assert.deepEqual(r.map((x) => x && x.op), [0, 0, 1], 'only the newest chip is marked');
    for (const x of r) {
      assert.equal(x.kids, 0, 'one element, no pieces');
      assert.equal(x.r, x.target + 10, 'corner radius = the chip radius + the pad');
      assert.ok(x.border.every((w) => w > 0), 'a border on all four sides');
    }
    assert.equal(await page.eval("document.querySelectorAll('.s01 .ring-e').length"), 0, 'no stretched edge pieces');
  });

  test('word-gaps gate: a space lost at the edge of an inline-block piece fails; inline pieces, line breaks and cells pass', { timeout: 180000 }, async () => {
    const dir = join(TMP, 'gaps');
    mkdirSync(join(dir, 'scenes'), { recursive: true });
    writeFileSync(join(dir, 'gaps.md'), '# 띄어쓰기\n\n## 1. 하나\n\n### 1-1\n화면: 오류율 4.2%에서 0.6%\n- 물 온도 | 92 도\n말: 하나.\n\n### 1-2\n화면: 두 줄로 나눈 글\n- 나눠 그린 글\n말: 둘.\n');
    const scene = (css) => `Deck.scene({ section: 1, css: '.s01 p { position: absolute; left: 200px; font-size: 60px; } ${css}',
      html: (d) => { const [a, row] = d.lines('s1-1'), [two, apart] = d.lines('s1-2'), at = a.indexOf('0.6'), cells = row.split('|');
        return '<p style="top:200px"><span class="pc">' + d.esc(a.slice(0, at)) + '</span><span class="pc">' + d.esc(a.slice(at)) + '</span></p>'
          + '<p style="top:320px">' + d.esc(cells[0].trim()) + '</p><p style="top:320px;left:900px">' + d.esc(cells[1].trim()) + '</p>'
          + '<p style="top:440px;width:200px">' + d.esc(two) + '</p>' + apart.split(' ').reverse().map((w, k) => '<p style="top:800px;left:' + (900 - 300 * k) + 'px">' + d.esc(w) + '</p>').join(''); },
      steps: { 's1-1'(s) { s.fadeIn('.s01 p'); }, 's1-2'(s) { s.hold(0.4); } } });`;
    const run = async (css, name) => {
      writeFileSync(join(dir, 'scenes', '01.js'), scene(css));
      const r = await check(buildDeck(join(dir, 'gaps.md'), join(dir, name)).present, { out: join(dir, `${name}-check`), log: () => {} });
      return r.results.find((x) => x.gate === 'word-gaps');
    };
    const bad = await run('.s01 .pc { display: inline-block; }', 'bad'), good = await run('', 'good');
    assert.equal(bad.ok, false);
    assert.equal(bad.lines[0], 's1-1: no space on the screen in "4.2%에서 0.6%"');
    assert.equal(good.ok, true, good.lines.join(' | '));
    assert.deepEqual(good.lines, ['report: s1-2: not drawn in one run as written: 나눠 그린 글']);
    assert.match(good.detail, /^0 of 4 script line/);
  });

  test('decorations gate: a stretched sliver and an outline that is open or not in its target shape fail; the outline passes', { timeout: 180000 }, async () => {
    const chips = "'<div class=\"row\" style=\"position:absolute;left:300px;top:400px;display:flex;gap:40px\"><span class=\"chip\" data-r=\"c\">' + d.esc(d.lines('s1-1')[0]) + '</span><span class=\"chip\" data-r=\"c\">' + d.esc(d.lines('s1-2')[0]) + '</span></div>'";
    const steps = "steps: { 's1-1'(s) { s.chips('c', { ring: 'f' }); }, 's1-2'(s) { s.focus('f', s.$('c')[0]); } }";
    const ok = miniDeck('focus-ok', `Deck.scene({ section: 1, html: (d) => ${chips}, ${steps} });`);
    const sliver = miniDeck('focus-sliver', `Deck.scene({ section: 1, css: '.s01 .sl { position: absolute; left: 300px; top: 600px; width: 1px; height: 4px; background: var(--accent-solid); transform-origin: 0 0; }',
      html: (d) => ${chips} + '<i class="sl" data-r="sl"></i>', steps: { 's1-1'(s) { s.chips('c'); }, 's1-2'(s) { s.tween('sl', { scaleX: 0 }, { scaleX: 150 }); } } });`);
    const open = miniDeck('focus-open', `Deck.scene({ section: 1, css: '.s01 .fx-focus { border-right-width: 0 !important; }', html: (d) => ${chips}, ${steps} });`);
    const square = miniDeck('focus-square', `Deck.scene({ section: 1, css: '.s01 .fx-focus { border-radius: 0 !important; }', html: (d) => ${chips}, ${steps} });`);
    const run = async (d, name) => { const r = await check(d.present, { out: join(TMP, name), log: () => {} }); return Object.fromEntries(r.results.map((x) => [x.gate, x])); };
    const g0 = await run(ok, 'focus-ok-check');
    assert.equal(g0.decorations.ok, true, g0.decorations.lines.join(' | '));
    assert.equal(g0['decorations-played'].ok, true, g0['decorations-played'].lines.join(' | '));
    const g1 = await run(sliver, 'focus-sliver-check');
    assert.equal(g1.decorations.ok, false);
    assert.match(g1.decorations.lines.join(' '), /sl is a 1x4px box stretched to 150x4/);
    assert.equal(g1['decorations-played'].ok, false);
    const g2 = await run(open, 'focus-open-check');
    assert.equal(g2.decorations.ok, false);
    assert.match(g2.decorations.lines.join(' '), /focus outline of "첫째" is not one closed shape/);
    const g3 = await run(square, 'focus-square-check');
    assert.equal(g3.decorations.ok, false);
    assert.match(g3.decorations.lines.join(' '), /does not follow its shape: corner radius 0, target 16 \+ pad 10/);
  });

  test('the pixel comparator tells different states apart (the continuity gate can fail)', async () => {
    await page.goto(url(PRESENT, '#0'));
    const a = await page.shot(null);
    await page.eval('__deck.jump(1)');
    const c = await page.shot(null);
    const d = diffPng(a, c);
    assert.ok(d.count > 100 && d.max > 100, JSON.stringify(d));
    assert.equal(diffPng(a, a).max, 0);
  });

  test('continuity gate: a picture taken before the bottom strip is painted is taken again, a real difference still fails', { timeout: 600000 }, async () => {
    // `code` stands for what a scene cannot do itself: it shows the strip, the way tiles that are not painted yet look
    const withStrip = (name, code, css = '') => {
      const d = miniDeck(name, `Deck.scene({ section: 1, css: '.s01 p { position: absolute; left: 300px; top: 300px; font-size: 56px; } .s01 .b { top: 500px; }',
        html: (d) => '<p data-r="a">' + d.esc(d.lines('s1-1')[0]) + '</p><p class="b" data-r="b">' + d.esc(d.lines('s1-2')[0]) + '</p>',
        steps: { 's1-1'(s) { s.fadeIn('a'); }, 's1-2'(s) { s.fadeIn('b'); } } });`);
      writeFileSync(d.present, readFileSync(d.present, 'utf8').replace('</body>', () => `<style>#strip { position: fixed; inset: 60% 0 0 0; background: #c00; display: none; } .strip #strip { display: block; } ${css}</style>
        <div id="strip"></div><script>const strip = (on) => document.documentElement.classList.toggle('strip', on);
          // the strip stays after step \`step\` until the page has been told of two pictures, or until the next step is shown
          let left = 0;
          const pictureTaken = () => { if (left > 0 && --left === 0) strip(false); };
          const lateAfter = (step, late) => { for (const how of ['jump', 'play']) { const real = __deck[how]; __deck[how] = (i) => {
            real(i); left = how === late && i === step ? 2 : 0; strip(left > 0); }; } };
          ${code}</script></body>`));
      return d.present;
    };
    const run = async (file) => { const r = await check(file, { out: `${file}-check`, log: () => {} }); return { ...r.results.find((x) => x.gate === 'continuity'), stills: r.stills, steps: r.continuity }; };
    const red = (file) => { const { width, height, data } = decodePng(readFileSync(file)), at = (Math.round(height * 0.9) * width + 10) * 4; return data[at] > 150 && data[at + 1] < 50; };

    // the steps of check.mjs in a page that is told of each picture: how fast this PC takes one plays no part
    const late = async (file) => {
      const p = await b.open(url(file), { media: PLAY_MOTION }), shot = p.shot;
      p.shot = async (...a) => { const png = await shot(...a); await p.eval('pictureTaken()'); return png; };
      const r = await playJumped(p, url(file), `${file}-`);
      await p.close();
      return r;
    };
    const jumped = await late(withStrip('late-jump', "lateAfter(1, 'jump');"));
    assert.equal(jumped.ok, true, jumped.detail);
    assert.match(jumped.detail, /^jump == play for 2\/2 steps .*; taken again, painted late: s1-2$/);
    assert.deepEqual(jumped.stills.map(red), [false, false], 'the still of the step is the new picture');
    assert.deepEqual(jumped.steps.map((d) => d.retaken), [false, true]);
    const played = await late(withStrip('late-play', "lateAfter(0, 'play');"));
    assert.equal(played.ok, true, played.detail);
    assert.match(played.detail, /; taken again, painted late: s1-1$/);

    // the key leaves a mark on the page, also on the jumps after it; a jump alone does not have it
    const marked = await run(withStrip('mark-of-the-key', "addEventListener('keydown', () => strip(true));"));
    assert.equal(marked.ok, false, 'a state that only playing makes');
    assert.match(marked.detail, /^jump == play for 1\/2 steps/);
    assert.match(marked.lines[0], /^s1-2: max \d{2,}, pixels over 16 \d{4,}, still different when taken again$/, 'the step that fails is the first line');
    const clock = await run(withStrip('own-clock', 'strip(true);', '@keyframes on { to { translate: 90% 0; } } #strip { animation: on 7s linear infinite; }'));
    assert.equal(clock.ok, false, 'a state with a clock of its own');
    assert.match(clock.detail, /^jump == play for 0\/2 steps/);
    assert.match(clock.lines[0], /^s1-1: max \d+, pixels over 16 \d+, moves by a clock of its own: on$/);
  });

  // pictures taken again may all meet a blinking thing in the same phase, and then they agree by luck
  test('continuity gate: a scene that blinks by its own clock fails also when the pictures taken again agree', { timeout: 300000 }, async () => {
    const d = miniDeck('blink', `Deck.scene({ section: 1, css: '.s01 p { position: absolute; left: 300px; top: 300px; font-size: 56px; } .s01 .cursor { left: 900px; width: 28px; height: 56px; background: #c00; animation: blink 1s steps(1) infinite; } @keyframes blink { 50% { opacity: 0; } }',
      html: (d) => '<p data-r="a">' + d.esc(d.lines('s1-1')[0]) + '</p><p style="top: 500px" data-r="b">' + d.esc(d.lines('s1-2')[0]) + '</p><p class="cursor"></p>',
      steps: { 's1-1'(s) { s.fadeIn('a'); }, 's1-2'(s) { s.fadeIn('b'); } } });`);
    const p = await b.open(url(d.present), { media: PLAY_MOTION }), shot = p.shot;
    // each picture meets the phase of our choice: the cursor is gone in the first two (the jumps), there in all others
    let n = 0;
    const shows = (png) => { const { width, data } = decodePng(png), at = (320 * width + 910) * 4; return data[at] > 150 && data[at + 1] < 60; };
    p.shot = async (...a) => { for (const want = n++ >= 2; ;) { const png = await shot(...a); if (shows(png) === want) return png; await sleep(170); } };
    const r = await playJumped(p, url(d.present), join(TMP, 'blink-'));
    await p.close();
    assert.equal(r.ok, false, r.detail);
    assert.match(r.lines[0], /^s1-1: max \d{2,}, pixels over 16 \d{3,}, moves by a clock of its own: blink$/);
  });

  test('continuity gate: pictures are taken again until the new state has stayed, and a page that keeps changing is named', { timeout: 120000 }, async () => {
    await page.goto(url(PRESENT, '#0'));
    const full = await page.shot(null);
    await page.eval('__deck.jump(1)');
    const part = await page.shot(null);
    // a page that hands over these pictures in turn, the last one from then on
    const take = async (...shots) => { let k = 0; const d = await takeAgain({ shot: async () => shots[Math.min(k++, shots.length - 1)] }, null, full); return [d.same, d.moving, d.max > 100, k]; };
    assert.deepEqual(await take(part, part, full), [true, false, false, 7], 'painted at the third picture');
    assert.deepEqual(await take(part, part, part, part, part, full), [true, false, false, 10], 'painted at the last one it waits for');
    assert.deepEqual(await take(part), [false, false, true, 6]);
    assert.deepEqual(await take(full, full, full, part, full, full, part), [false, true, true, 7], 'the one that ends it is one that differs');
    // what moves by itself: only in the scene on the screen, and never the tracks of the engine
    const clocks = (sel) => page.eval(`(() => { const x = document.createElement('div'); x.innerHTML = '<style>@keyframes own { 50% { opacity: 0; } }</style><b style="animation: own 1s infinite">x</b><svg><rect><animate attributeName="x" to="9" dur="1s" repeatCount="indefinite"/></rect></svg>';
      document.querySelector(${JSON.stringify(sel)}).append(x); const found = ${OWN_CLOCKS}; x.remove(); return found; })()`);
    assert.deepEqual([await page.eval(OWN_CLOCKS), await clocks('.s01'), await clocks('.s04')], [[], ['own', 'svg animate'], []]);
    const line = continuityOf([{ id: 's1-1', ok: false, settled: true, onTime: true, max: 200, count: 900, retaken: true, moving: true, clocks: [] }]).lines[0];
    assert.equal(line, 's1-1: max 200, pixels over 16 900, still different when taken again, the picture keeps changing');
  });

  test('trap 2: one element animated on the same channels in three steps has the right value at every boundary', async () => {
    await page.goto(url(PRESENT, '#0'));
    const steps = await page.eval('__deck.steps');
    const S = Object.fromEntries(steps.map((s) => [s.id, s]));
    const at = async (t) => { await page.eval(`__deck.seek(${t})`); return vec(await page.eval(STATE('.s04 [data-r="num"]'))); };
    const cases = [
      [S['s3-3'].end, { x: 0, y: 16, s: 1, o: 0 }, 'before its first step: the first segment start state'],
      [S['s4-1'].end, { x: 0, y: 0, s: 1, o: 1 }, 'end of 4-1 (a later move must not leak backwards)'],
      [S['s4-2'].start + 0.05, { x: 0, y: 0, s: 1, o: 1 }, 'in 4-2 before its move starts'],
      [S['s4-2'].end, { x: 0, y: -140, s: 0.4, o: 0.35 }, 'end of 4-2'],
      [S['s4-3'].start + 0.2, { x: 0, y: -140, s: 0.4, o: 0.35 }, 'in 4-3 before its move starts'],
      [S['s4-3'].end, { x: 1000, y: -100, s: 0.6, o: 1 }, 'end of 4-3'],
    ];
    for (const [t, want, why] of cases) {
      const got = await at(t);
      for (const k of Object.keys(want)) assert.ok(near(got[k], want[k]), `${why}: ${k} = ${got[k]}, want ${want[k]}`);
    }
    // in between: monotone on the way from 4-2's end value to 4-3's end value
    let last = -Infinity;
    for (let f = 0; f <= 1.0001; f += 0.1) {
      const g = await at(S['s4-3'].start + (S['s4-3'].end - S['s4-3'].start) * f);
      assert.ok(g.x >= last - 1e-6, `x goes one way during 4-3 (${g.x} after ${last})`);
      last = g.x;
    }
  });

  test('__deck.segments(): every segment with its element, full from / to vectors, in time order per channel; read only (copies, the screen does not change)', async () => {
    await page.goto(url(PRESENT, '#5'));
    const r = await page.eval(`(() => {
      const before = { t: __deck.time, o: getComputedStyle(document.querySelector('.s04 [data-r="num"]')).opacity };
      const segs = __deck.segments();
      const num = segs.filter((s) => s.el.dataset.r === 'num').map((s) => ({ ch: s.channel, t0: s.t0, t1: s.t1, from: s.from, to: s.to, ease: s.ease }));
      segs[0].from[0] = 999; segs[0].el = null;
      const again = __deck.segments()[0];
      return { n: segs.length, anims: __deck.animationCount(), num, elements: segs.every((s, i) => i === 0 || s.el instanceof Element),
        timed: segs.every((s) => s.t0 <= s.t1 + 1e-9 && s.t1 <= __deck.duration + 1e-9), copy: again.from[0] !== 999 && again.el instanceof Element,
        same: __deck.time === before.t && getComputedStyle(document.querySelector('.s04 [data-r="num"]')).opacity === before.o };
    })()`);
    assert.ok(r.n > r.anims, `${r.n} segments, ${r.anims} tracks`);
    assert.ok(r.elements && r.timed && r.copy && r.same, JSON.stringify(r));
    const tr = r.num.filter((s) => s.ch === 'translate');
    assert.deepEqual(tr.map((s) => s.to), [[0, 0], [0, -140], [1000, -100]], 'fadeUp, then the two moves (scene 4)');
    assert.deepEqual(tr[1].from, [0, 0], 'from of a move from the current state is the full resolved vector');
    assert.deepEqual(r.num.filter((s) => s.ch === 'opacity').map((s) => s.to[0]), [1, 0.35, 1]);
    assert.ok(tr.every((s, i) => i === 0 || s.t0 >= tr[i - 1].t1 - 1e-9));
  });

  test('trap 2 negative control: naive separate animations with fill "both" get the boundary wrong', async () => {
    const naive = await page.eval(`(() => {
      const e = document.createElement('div'); document.body.appendChild(e);
      const segs = [[0, 1000, '0px 24px', '0px 0px'], [1500, 2000, '0px 0px', '0px -140px'], [2500, 3000, '0px -140px', '0px 340px']];
      const list = segs.map(([a, z, f, t]) => { const an = e.animate([{ translate: f }, { translate: t }], { delay: a, duration: z - a, fill: 'both' }); an.pause(); return an; });
      list.forEach((an) => { an.currentTime = 1200; });
      const v = getComputedStyle(e).translate; list.forEach((an) => an.cancel()); e.remove(); return v; })()`);
    assert.ok(!near(nums(naive)[1] || 0, 0), `naive composition shows ${naive} at 1.2 s, where the first segment's end (0px 0px) is right`);
  });

  test('seek at random times: the same time always gives the same state, from any direction', { timeout: 120000 }, async () => {
    await page.goto(url(PRESENT, '#0'));
    const { duration, N } = await page.eval('({ duration: __deck.duration, N: __deck.N })');
    const snap = `JSON.stringify(document.getAnimations().map((a) => { const e = a.effect.target, cs = getComputedStyle(e);
      return [cs.opacity, cs.translate, cs.scale, cs.rotate].join('|'); }))`;
    let seed = 12345;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    for (let k = 0; k < 10; k++) {
      const t = rnd() * duration, j = Math.floor(rnd() * N);
      await page.eval('__deck.seek(0)');
      await page.eval(`__deck.seek(${t})`);
      const s1 = await page.eval(snap), p1 = await page.shot(null);
      await page.eval(`__deck.seek(${duration})`);
      await page.eval(`__deck.seek(${t})`);
      const s2 = await page.eval(snap), p2 = await page.shot(null);
      await page.eval(`__deck.jump(${j})`);
      await page.eval(`__deck.seek(${t})`);
      const s3 = await page.eval(snap);
      assert.equal(s2, s1, `t=${t.toFixed(3)}: forward vs backward seek`);
      assert.equal(s3, s1, `t=${t.toFixed(3)}: after a jump to step ${j}`);
      // styles are equal exactly; pixels may differ by antialiasing only (a few levels), never by content
      const d = diffPng(p1, p2);
      assert.equal(d.count, 0, `t=${t.toFixed(3)}: ${d.count} pixels differ by more than 16 (max ${d.max})`);
    }
  });

  test('trap 1: only opacity / translate / scale / rotate are animated, with numeric keyframes', async () => {
    await page.goto(url(PRESENT, '#0'));
    const kf = await page.eval(`document.getAnimations().flatMap((a) => a.effect.getKeyframes())`);
    assert.ok(kf.length > 100);
    const allowed = new Set(['offset', 'computedOffset', 'easing', 'composite', 'opacity', 'translate', 'scale', 'rotate']);
    const NUM = '-?\\d+(\\.\\d+)?(e-?\\d+)?';
    const shape = { opacity: new RegExp(`^${NUM}$`), translate: new RegExp(`^${NUM}px( ${NUM}px)?$`), scale: new RegExp(`^${NUM}( ${NUM})?$`), rotate: new RegExp(`^${NUM}deg$`) };
    for (const k of kf) {
      for (const [p, v] of Object.entries(k)) {
        assert.ok(allowed.has(p), `animated property ${p}`);
        if (shape[p]) assert.match(String(v), shape[p], `${p}: ${v}`);
      }
    }
  });

  test('trap 1: the engine refuses a non-numeric or non-transform property; trap 2: overlapping segments are refused', async () => {
    const bad = miniDeck('badprop', `Deck.scene({ section: 1, html: '<p data-r="a">a</p><p data-r="b">b</p>',
      steps: { 's1-1'(s) { s.tween('a', null, { backgroundPosition: 10 }); }, 's1-2'(s) { s.fadeIn('b'); } } });`);
    await page.goto(url(bad.present));
    assert.match(await page.eval('__deck.error'), /"backgroundPosition" cannot be animated/);
    const lap = miniDeck('overlap', `Deck.scene({ section: 1, html: '<p data-r="a">a</p><p data-r="b">b</p>',
      steps: { 's1-1'(s) { s.move('a', { x: 10 }, { dur: 1 }); s.move('a', { y: 10 }, { at: 0.5 }); }, 's1-2'(s) { s.fadeIn('b'); } } });`);
    await page.goto(url(lap.present));
    assert.match(await page.eval('__deck.error'), /two translate animations overlap/);
  });

  test('trap 1: the underline moves with its text while the layer slides (one parent layer)', async () => {
    await page.goto(url(PRESENT, '#0'));
    const s = (await page.eval('__deck.steps')).find((x) => x.id === 's6-1');
    const rel = `(() => { const r = (q) => document.querySelector('.s06 [data-r="' + q + '"]').getBoundingClientRect();
      const bar = r('ul2'), line = r('line'); return { dx: bar.left - line.left, dy: bar.top - line.bottom, w: bar.width, lw: line.width, lx: line.left }; })()`;
    const seen = [];
    for (let f = 0.3; f <= 1.0001; f += 0.05) {
      await page.eval(`__deck.seek(${s.start + (s.end - s.start) * f})`);
      seen.push(await page.eval(rel));
    }
    assert.ok(seen[0].lx > seen[seen.length - 1].lx + 50, 'the layer really moves during the step');
    for (const v of seen) {
      assert.ok(near(v.dx, seen[0].dx, 0.5) && near(v.dy, seen[0].dy, 0.5), `bar offset from its text changed: ${JSON.stringify(v)} vs ${JSON.stringify(seen[0])}`);
    }
    const end = seen[seen.length - 1];
    assert.ok(end.w >= end.lw, `underline ${end.w} at least as wide as its text ${end.lw}`);
  });

  test('trap 5: nothing paints until fonts are ready; then the deck starts', async () => {
    const hold = `(() => { let open; const p = new Promise((r) => { open = r; }); window.__openFonts = () => open();
      Object.defineProperty(document.fonts, 'ready', { configurable: true, get: () => p }); })()`;
    const p2 = await b.open(null, { init: [hold] });
    await p2.goto(url(PRESENT, '#2'), { wait: false });
    await sleep(1500);
    assert.equal(await p2.eval('document.documentElement.dataset.ready || null'), null, 'not started while fonts.ready is pending');
    const img = decodePng(await p2.shot(null));
    const d = img.data;
    let same = true;
    for (let i = 4; i < d.length; i += 4) if (d[i] !== d[0] || d[i + 1] !== d[1] || d[i + 2] !== d[2]) { same = false; break; }
    assert.ok(same, 'the screen is one flat background color before the timeline exists');
    await p2.eval('window.__openFonts()');
    await p2.ready();
    assert.equal(await p2.eval('__deck.index'), 2);
    assert.ok(await p2.eval(`document.fonts.check('700 40px "Deck Sans KR"', '가')`));
    const shown = decodePng(await p2.shot(null));
    assert.ok(shown.data.some((v, i) => i % 4 !== 3 && v !== d[i % 4]), 'step 3 is visible after start');
    await p2.close();
  });

  test('keys: next / prev maps, rapid presses finish a step without skipping, hash jump, blank screen', async () => {
    await page.goto(url(PRESENT));
    await page.settle();
    const st = () => page.eval('({ i: __deck.index, a: __deck.animating, t: __deck.time, blank: __deck.blanked })');
    const steps = await page.eval('__deck.steps');
    assert.deepEqual(await page.eval('[__deck.index, __deck.time]'), [0, steps[0].end], 'no hash: step 1 plays once and stops');
    await page.press('ArrowRight');
    let s = await st();
    assert.equal(s.i, 1); assert.equal(s.a, true, 'step 2 plays');
    await page.press('ArrowRight');
    s = await st();
    assert.deepEqual([s.i, s.a, s.t], [1, false, steps[1].end], 'a press while playing finishes the step, does not skip');
    for (const [key, want] of [[' ', 2], ['Enter', 3], ['ArrowDown', 4], ['PageDown', 5]]) {
      await page.press(key);
      await page.settle();
      assert.equal((await st()).i, want, `${JSON.stringify(key)} goes to the next step`);
    }
    for (const [key, want] of [['ArrowLeft', 4], ['ArrowUp', 3], ['PageUp', 2], ['Backspace', 1]]) {
      await page.press(key);
      s = await st();
      assert.deepEqual([s.i, s.a, s.t], [want, false, steps[want].end], `${key} jumps back to the previous step's end state`);
    }
    await page.click(900, 500);
    await page.settle();
    assert.equal((await st()).i, 2, 'a click goes to the next step');
    await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: 8 }, page.sessionId);
    await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: 8 }, page.sessionId);
    assert.equal((await st()).i, 2, 'Shift+Enter (fullscreen) does not advance');
    await page.press('b');
    assert.equal((await st()).blank, true, 'B blanks the screen');
    await page.press('b');
    assert.equal((await st()).blank, false);
    assert.equal(await page.eval('location.hash'), '#2');
    await page.goto(url(PRESENT, '#9'));
    s = await st();
    assert.deepEqual([s.i, s.a, s.t], [9, false, steps[9].end], 'hash #9 opens step 10 at its end state');
  });

  test('prefers-reduced-motion: Next shows the step end state at once', async () => {
    const p2 = await b.open(null, { media: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await p2.goto(url(PRESENT, '#0'));
    assert.equal(await p2.eval('__deck.reduced'), true);
    await p2.press('ArrowRight');
    const s = await p2.eval('({ i: __deck.index, a: __deck.animating, t: __deck.time, end: __deck.steps[1].end })');
    assert.deepEqual([s.i, s.a, s.t], [1, false, s.end]);
    await p2.close();
  });

  test('review page: script panel, timer from 00:00, click to jump; present has neither', async () => {
    await page.goto(url(REVIEW, '#0'));
    const r = await page.eval(`({ items: document.querySelectorAll('.p-item').length, dirs: document.querySelectorAll('.p-dir').length,
      timer: document.getElementById('tm-total').textContent, cur: document.querySelector('.p-item.cur').dataset.i,
      speech: document.querySelector('.p-speech').textContent })`);
    assert.equal(r.items, 16);
    assert.ok(r.dirs >= 16, 'stage directions are shown apart from the spoken note');
    assert.match(r.timer, /^전체 00:0[0-2]$/);
    assert.equal(r.cur, '0');
    assert.doesNotMatch(r.speech, /\[/, 'no bracketed direction inside the spoken note');
    await page.eval(`document.querySelectorAll('.p-item')[7].click()`);
    assert.equal(await page.eval('__deck.index'), 7);
    await page.goto(url(PRESENT, '#0'));
    assert.deepEqual(await page.eval(`[!!document.getElementById('panel'), document.getElementById('deck-data').textContent.includes('카페에 가지')]`), [false, false]);
    assert.equal(await page.eval(`document.documentElement.dataset.theme`), 'dark', 'dark theme by default');
  });
});
