// capture.test.mjs: test I2, pictures and measurements in a real browser, and the commands shoot cur and shoot aft.
// Browser tests skip with the reason when no Chrome, Edge or Chromium is found.
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SKIP } from '../../../scripts/test-fixtures/persona-browser.mjs';
import { openBrowser, removeProfile } from './lib/browser-adapter.mjs';
import { boxesOf, captureState, changedAreas, elementsDoc, finalBoxes, imageFormat, measure, tilesOf, unstableAreas } from './lib/capture.mjs';
import { LAYOUT_PROPS, STYLE_PROPS, validate } from './lib/schema.mjs';
import { PfError, createRun, readJson, readRun, updateRun, writeJson } from './lib/run-state.mjs';
import { serve } from './lib/static-server.mjs';
import { decodePng, diffPng } from './png.mjs';
import { main } from './pf.mjs';

const HASH_MOCK = fileURLToPath(new URL('../assets/sample/mock-hash.html', import.meta.url));
const VIEW = { w: 600, h: 500, dpr: 2, mobile: false, touch: false };
const CLOCK = { startAt: '2026-03-02T01:00:00.000Z', timezone: 'Asia/Seoul' };
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const pixel = (img, x, y) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 3)];

test('tiles cover the height without a gap and stay under the side limit', () => {
  assert.deepEqual(tilesOf(1440, 8000, 2), [{ yCss: 0, hCss: 8000 }]);
  assert.deepEqual(tilesOf(1440, 9000, 2), [{ yCss: 0, hCss: 8191 }, { yCss: 8191, hCss: 809 }]);
  assert.equal(tilesOf(1440, 9000, 1).length, 1);
  assert.throws(() => tilesOf(8192, 100, 2), /폭이 16383/);
});

test('boxes: a marked element first, else the selectors of the item, cut at the picture', () => {
  const el = (selector, item, rect, parent = null, more = {}) => ({ screen: 'S01', state: 'a', probe: null, selector, item, rect, visible: true, dom: { parent }, ...more });
  const elements = { items: [el('#a', null, { x: 10, y: 20, w: 30, h: 40 }), el('#b', 'S01-2', { x: 90, y: 0, w: 30, h: 10 }), el('#b > i', 'S01-2', { x: 95, y: 0, w: 5, h: 5 }, 1),
    el('#far', null, { x: 500, y: 0, w: 5, h: 5 }), el('#hid', null, { x: 0, y: 0, w: 5, h: 5 }, null, { visible: false }), el('#a', null, { x: 0, y: 0, w: 1, h: 1 }, null, { probe: 'S01-1-P1' })] };
  const picture = { screen: 'S01', key: 'a', w: 200, h: 200, dpr: 2, clipCss: { x: 5, y: 5, w: 100, h: 100 } };
  assert.deepEqual(boxesOf(elements, [{ id: 'S01-1', selectors: ['#a', '#far', '#hid'] }, { id: 'S01-2', selectors: ['#a'] }], picture), [
    { n: 1, item: 'S01-1', selector: '#a', x: 5, y: 15, w: 30, h: 40 }, { n: 2, item: 'S01-2', selector: '#b', x: 85, y: 0, w: 15, h: 5 }]);
});

test('boxes of the improved page stay at the element that got another id, beside the one that was marked', () => {
  const picture = { screen: 'S01', key: 'a', w: 400, h: 400, dpr: 2, clipCss: { x: 0, y: 0, w: 200, h: 200 } };
  const page = (state, ...list) => ({ items: [['body', 'body', '', null], ...list].map(([selector, tag, text, item, id = null], i) => ({ screen: 'S01', state, probe: null, selector, item, text, graphic: null, visible: true, rect: { x: 0, y: i * 20, w: 50, h: 10 }, style: 0, before: null, after: null, dom: { id, tag, classes: [], parent: i ? 0 : null } })), styles: [{}] });
  const cur = page('a', ['body > p:nth-of-type(1)', 'p', '이름을 적음', null], ['body > p:nth-of-type(2)', 'p', '저장함', null]), item = { id: 'S01-1', selectors: ['body > p:nth-of-type(1)'] };
  const aft = page('a', ['body > p:nth-of-type(1)', 'p', '새 안내', 'S01-1'], ['#hint', 'p', '이름을 적음', null, 'hint'], ['body > p:nth-of-type(3)', 'p', '저장함', null]);
  const at = (boxes) => boxes.map((b) => b.selector);
  assert.deepEqual(at(finalBoxes(aft, [item], picture, cur, 'S01:a')), ['body > p:nth-of-type(1)', '#hint']);
  assert.deepEqual(at(finalBoxes(page('a', ['#hint', 'p', '이름을 적음', null, 'hint'], ['body > p:nth-of-type(1)', 'p', '저장함', null]), [item], picture, cur, 'S01:a')), ['#hint'], 'not the element that has the old selector now');
  // a new state is followed from the state of its item
  assert.deepEqual(at(finalBoxes(page('n', ['#hint', 'p', '이름을 적음', null, 'hint']), [item], { ...picture, key: 'n' }, cur, 'S01:a')), ['#hint']);
  assert.deepEqual(finalBoxes(page('a', ['b', 'b', '다른 글', null]), [item], picture, cur, 'S01:a'), [], 'an element that is gone has no box');
});

describe('I2: captures', { skip: SKIP }, () => {
  let browser;
  const servers = [];
  const shot = async (html, job = {}) => {
    const server = await serve({ html });
    servers.push(server);
    return captureState(browser, { url: server.url, steps: [], viewport: VIEW, clock: CLOCK, seed: 's', ...job });
  };
  before(async () => { browser = await openBrowser(); });
  after(async () => { await browser?.close(); for (const s of servers) await s.close(); });

  // every 100 px has a color of its own, so a gap, an overlap or a shift is seen
  const bands = (n) => `<style>body{margin:0}div{height:100px}</style>${Array.from({ length: n }, (_, i) => `<div style="background:rgb(${i * 2},${200 - i},${(i * 37) % 256})"></div>`).join('')}`;
  const color = (i) => [i * 2, 200 - i, (i * 37) % 256];

  test('a page of height 8000 is one picture at scale 2, 9000 is tiles without a gap', { timeout: 300000 }, async () => {
    const one = await shot(bands(80));
    assert.deepEqual([one.w, one.h, one.dpr, one.tiles.length], [1200, 16000, 2, 1]);
    const img = decodePng(one.tiles[0].png);
    assert.deepEqual([img.width, img.height, pixel(img, 5, 15999)], [1200, 16000, color(79)]);

    const two = await shot(bands(90));
    assert.deepEqual([two.h, two.tiles.map((t) => [t.yCss, t.hCss])], [18000, [[0, 8191], [8191, 809]]]);
    const rows = two.tiles.map((t) => decodePng(t.png)).flatMap((t) => Array.from({ length: t.height }, (_, y) => pixel(t, 5, y)));
    assert.equal(rows.length, 18000);
    const wrong = rows.findIndex((c, y) => c.join() !== color(Math.floor(y / 200)).join());
    assert.equal(wrong, -1);
  });

  test('two captures of one state are the same pixels, and a page that differs each time is found and placed', async () => {
    const mock = readFileSync(HASH_MOCK, 'utf8'), job = { viewport: { ...VIEW, w: 1440, h: 900 }, steps: [{ do: 'click', selector: 'button[data-open="task:t1"]' }] };
    const [a, b] = [await shot(mock, job), await shot(mock, job)];
    assert.deepEqual(diffPng(a.tiles[0].png, b.tiles[0].png, 0), { max: 0, count: 0, share: 0, size: true });
    assert.deepEqual(changedAreas(a.tiles[0].png, b.tiles[0].png, 2), []);
    assert.deepEqual([b.items, b.styles, b.errors], [a.items, a.styles, []]);

    const moving = (c) => `<body style="margin:0"><div style="position:absolute;left:100px;top:64px;width:40px;height:20px;background:${c}"></div>`;
    const areas = changedAreas((await shot(moving('#222'))).tiles[0].png, (await shot(moving('#ccc'))).tiles[0].png, 2);
    assert.deepEqual(areas, [{ x: 96, y: 64, w: 48, h: 32 }]);
    assert.deepEqual(changedAreas((await shot(moving('#222222'))).tiles[0].png, (await shot(moving('#272727'))).tiles[0].png, 2), []);
  });

  test('of two captures only the element that differs is unstable', async () => {
    // the first color is one that the page has already, the second one adds a style to the list of styles
    const page = (color) => `<!doctype html><style>body{margin:0}p{margin:0;height:40px}</style><p>a</p><p id="flaky" style="color:${color}">x</p>${Array.from({ length: 10 }, (_, i) => `<p style="color:rgb(${i + 1},0,0)">글 ${i}</p>`).join('')}`;
    const [a, same, b] = [await shot(page('#000')), await shot(page('#000')), await shot(page('#c00'))];
    assert.deepEqual(unstableAreas(a, same), []);
    const found = unstableAreas(a, b);
    assert.deepEqual(found.filter((u) => u.reason === '두 번 잰 값이 다름').map((u) => u.rect), [{ x: 0, y: 40, w: 600, h: 40 }]);
    assert.ok(found.length > 1 && found.every((u) => u.rect.y >= 32 && u.rect.y + u.rect.h <= 80), JSON.stringify(found));
  });

  test('the mouse of the last click is away from the picture and the measurement, and a state that asks for hover keeps it', { timeout: 300000 }, async () => {
    const html = `<style>body{margin:0}button{position:absolute;left:0;width:100px;height:40px;border:0;padding:0;transition:background .2s;background:#0000ff;color:#0000ff}button:hover{background:#ff0000}#b{top:100px}#tip{display:none}#b:hover ~ #tip{display:block}</style>
      <button id="a" onclick="n.textContent += 'c'">a</button><button id="b">b</button><p id="tip">tip</p><p id="n"></p><script>a.onmouseleave = () => { n.textContent += 'l'; };</script>`;
    const go = (act, selector) => ({ do: act, selector, value: '' }), key = { do: 'press', selector: '', value: 'Shift' + '+Tab' }, BLUE = [0, 0, 255], RED = [255, 0, 0];
    const see = async (steps, viewport = VIEW) => {
      const s = await shot(html, { steps, viewport }), img = decodePng(s.tiles[0].png), of = (id) => s.items.find((e) => e.selector === `#${id}`);
      return [pixel(img, 20, 10), pixel(img, 20, 210), s.styles[of('a').style].backgroundColor, of('tip').visible, of('n').text];
    };
    assert.deepEqual(await see([go('click', '#a')]), [BLUE, BLUE, 'rgb(0, 0, 255)', false, 'cl']);
    assert.deepEqual(await see([go('hover', '#a')]), [RED, BLUE, 'rgb(255, 0, 0)', false, '']);
    assert.deepEqual(await see([go('click', '#a'), go('hover', '#b')]), [BLUE, RED, 'rgb(0, 0, 255)', true, 'cl']);
    assert.deepEqual(await see([go('click', '#a'), go('hover', '#b'), key]), [BLUE, RED, 'rgb(0, 0, 255)', true, 'cl'], 'another step after the hover');
    assert.deepEqual(await see([go('hover', '#b'), go('click', '#a'), key]), [BLUE, BLUE, 'rgb(0, 0, 255)', false, 'cl'], 'another step after the click');
    assert.deepEqual((await see([go('tap', '#a')], { ...VIEW, mobile: true, touch: true })).slice(0, 3), [BLUE, BLUE, 'rgb(0, 0, 255)'], 'a finger');
  });

  test('a menu that closes a moment after the mouse is gone is an error, and a last hover keeps it', { timeout: 300000 }, async () => {
    const html = `<button id="a" onclick="m.hidden = false">a</button><div id="m" hidden>메뉴</div><script>a.onmouseleave = () => setTimeout(() => { m.hidden = true; }, 240);</script>`;
    const click = { do: 'click', selector: '#a', value: '' }, ready = { selector: '#m' };
    await assert.rejects(shot(html, { steps: [click], ready }), /나타났다가 사라짐: #m\. .*hover/);
    const kept = await shot(html, { steps: [click, { ...click, do: 'hover' }], ready });
    assert.equal(kept.items.find((e) => e.selector === '#m').visible, true);
  });

  test('the message of the browser about a required field has come before the picture, and another message is still found', { timeout: 300000 }, async () => {
    const page = (text, button) => `<!doctype html><style>body{margin:20px}label{display:block;margin:60px 0 0 100px}</style><form><label>이름 <input id="name" required oninvalid="this.setCustomValidity('${text}')"></label>${button}</form>`;
    const see = async (text, button = '<button id="save">저장</button>') => (await shot(page(text, button), { steps: [{ do: 'click', selector: '#save', value: '' }] })).tiles[0].png, first = await see('이름을 적어 주세요');
    for (let i = 0; i < 4; i++) assert.deepEqual(changedAreas(first, await see('이름을 적어 주세요'), 2), [], `picture ${i + 2}`);
    const areas = changedAreas(first, await see('빈칸으로 둘 수 없습니다'), 2);
    assert.ok(areas.length && areas.every((r) => r.x >= 80 && r.y >= 70), JSON.stringify(areas));
    assert.deepEqual(changedAreas(first, await see('이름을 적어 주세요', '<button type="button" id="save" onclick="this.form.reportValidity()">저장</button>'), 2), [], 'asked for by a script');
  });

  test('a button that a new layout brings under the mouse does not look different', async () => {
    const page = (top) => `<style>body{margin:0}button{position:absolute;left:0;width:100px;height:40px;background:#fff}button:hover{background:#ccc}</style><button id="open" onclick="this.remove(); save.hidden = false">o</button><button id="save" hidden style="top:${top}px">s</button>`;
    const colors = [];
    for (const top of [0, 200]) { const s = await shot(page(top), { steps: [{ do: 'click', selector: '#open', value: '' }] }); colors.push(s.styles[s.items.find((e) => e.selector === '#save').style].backgroundColor); }
    assert.deepEqual(colors, ['rgb(255, 255, 255)', 'rgb(255, 255, 255)']);
  });

  test('the picture format is WebP when it keeps every pixel, and PNG when this browser loses some or cannot show it', async () => {
    const opened = [], through = (webp) => ({ newPage: async (o) => {
      const page = await browser.newPage(o);
      opened.push(page);
      return { ...page, shot: (s) => (s.format === 'webp' ? webp(page, s) : page.shot(s)) };
    } });
    assert.equal(await imageFormat(browser), 'webp');
    assert.equal(await imageFormat(through(async (page) => Buffer.from((await page.send('Page.captureScreenshot', { format: 'webp', quality: 40 })).data, 'base64'))), 'png');
    assert.equal(await imageFormat(through(async () => Buffer.from('no picture'))), 'png');
    let first = true;
    assert.equal(await imageFormat(through(async (page, s) => { const late = first; first = false; return late ? page.shot({ format: 'webp', clip: { ...s.clip, x: 5 } }) : page.shot(s); })), 'webp', 'one unequal pair proves nothing');
    for (const page of opened) await assert.rejects(page.run(() => 1), 'its page is closed');
  });

  test('the WebP picture has the pixels of the PNG picture', async () => {
    const mock = readFileSync(HASH_MOCK, 'utf8'), page = await browser.newPage();
    const differing = async ({ tiles: [t] }) => page.run(async (sources) => {
      const [a, b] = await Promise.all(sources.map(async (src) => {
        const img = new Image(); img.src = src; await img.decode();
        const c = new OffscreenCanvas(img.width, img.height).getContext('2d'); c.drawImage(img, 0, 0);
        return c.getImageData(0, 0, img.width, img.height);
      }));
      let n = a.width === b.width && a.height === b.height ? 0 : -1;
      for (let i = 0; n >= 0 && i < a.data.length; i++) if (a.data[i] !== b.data[i]) n++;
      return [n, a.width];
    }, [`data:image/png;base64,${t.png.toString('base64')}`, `data:image/webp;base64,${t.webp.toString('base64')}`]);
    // As in imageFormat: the two pictures are two captures, which a busy PC can draw differently. A lossy WebP never equals the PNG.
    let seen;
    for (let i = 0; i < 6 && seen?.[0] !== 0; i++) seen = await differing(await shot(mock, { formats: ['png', 'webp'], viewport: { ...VIEW, w: 1000 } }));
    assert.deepEqual(seen, [0, 2000]);
    await page.close();
  });

  test('positions fit the picture after a scroll, for fixed parts and inside a clip', async () => {
    const html = `<style>body{margin:0;height:2000px}b{position:absolute;left:50px;width:30px;height:20px}</style><b id="low" style="top:1500px;background:#f00"></b>
      <b id="fix" style="position:fixed;top:10px;left:200px;background:#00f"></b>`;
    const at = (s, id) => s.items.find((e) => e.selector === `#${id}`).rect;
    const whole = await shot(html, { steps: [{ do: 'scroll', value: '700' }] }), img = decodePng(whole.tiles[0].png);
    assert.deepEqual([at(whole, 'low'), at(whole, 'fix')], [{ x: 50, y: 1500, w: 30, h: 20 }, { x: 200, y: 710, w: 30, h: 20 }]);
    for (const [id, c] of [['low', [255, 0, 0]], ['fix', [0, 0, 255]]]) {
      const r = at(whole, id), inside = [[r.x, r.y], [r.x + r.w - 1, r.y + r.h - 1]], outside = [[r.x - 1, r.y], [r.x, r.y + r.h]];
      for (const [x, y] of inside) assert.deepEqual(pixel(img, x * 2, y * 2), c);
      for (const [x, y] of outside) assert.deepEqual(pixel(img, x * 2, y * 2), [255, 255, 255]);
    }
    const part = await shot(html, { clip: { x: 40, y: 1490, w: 100, h: 50 } });
    assert.deepEqual([part.w, part.h, part.clipCss, pixel(decodePng(part.tiles[0].png), 20, 20)], [200, 100, { x: 40, y: 1490, w: 100, h: 50 }, [255, 0, 0]]);
  });

  test('a message with a timer stays until every picture is taken, and resizing for the picture is not told to the page', async () => {
    const html = `<body style="margin:0;height:8000px"><p id="t" style="margin:0;height:50px;background:#f00"></p><script>setTimeout(() => t.remove(), 900); addEventListener('resize', () => { document.body.style.background = '#0f0'; })</script>`;
    for (const page of [html, html.replace('addEventListener', 'visualViewport.addEventListener')]) {
      const s = await shot(page, { formats: ['webp', 'png'] }), img = decodePng(s.tiles[0].png);
      assert.deepEqual([pixel(img, 5, 5), pixel(img, 5, 5000)], [[255, 0, 0], [255, 255, 255]]);
    }
  });

  test('a phone page is taken at its width, with and without a viewport tag', async () => {
    const phone = { w: 390, h: 844, dpr: 2, mobile: true, touch: true };
    const s = await shot('<meta name="viewport" content="width=device-width"><p>a</p>', { viewport: phone });
    assert.deepEqual([s.w, s.h], [780, 1688]);
    const wide = await shot('<p>a</p>', { viewport: phone });
    assert.equal(wide.w, 980 * 2);
  });

  test('measurements hold text, state, layout, pictures, contrast and the parent, and fit the contract', async () => {
    const s = await shot(`<style>.x::before{content:"!";color:#f00;display:inline-block;width:9px;height:9px}</style>
      <main style="background:#fff"><p id="p" class="x y" data-mx-item="S01-1" style="color:#777;margin:7px;text-align:right">직접 <b id="b">안쪽</b> 글자</p>
      <input id="t" value="v" placeholder="안내"><input id="c" type="checkbox" checked><select id="s"><option>가</option><option id="o" selected>나</option></select>
      <button id="e" aria-expanded="false" aria-pressed="true" title="설명" aria-label="이름">x</button><img id="i" alt="그림" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><svg id="g"><circle r="4"/></svg>
      <div id="flex" style="display:flex;gap:5px;justify-content:center;position:relative;top:3px"></div><p id="hid" hidden>숨김</p></main>`);
    const doc = elementsDoc('current', sha256('x'), [{ screen: 'S01', state: 'a', ...s }, { screen: 'S01', state: 'b', ...s }, { screen: 'S01', state: 'a', probe: 'S01-1-P1', ...s }]);
    assert.deepEqual(validate('elements', doc), []);
    assert.equal(doc.items.length, s.items.length * 3);
    assert.equal(doc.styles.length, s.styles.length);
    const last = doc.items.at(-1);
    assert.equal(doc.items[last.dom.parent].probe, 'S01-1-P1');
    const e = (id) => s.items.find((x) => x.dom.id === id), css = (id) => s.styles[e(id).style];
    assert.deepEqual(s.items.slice(0, 2).map((x) => x.selector), ['html', 'body']);
    assert.deepEqual([e('p').text, e('p').item, e('p').dom.classes, e('p').contrast, s.items[e('b').dom.parent].dom.id], ['직접 글자', 'S01-1', ['x', 'y'], 4.48, 'p']);
    assert.deepEqual([e('p').before.content, e('p').before.w, s.styles[e('p').before.style].color, e('p').after], ['"!"', 9, 'rgb(255, 0, 0)', null]);
    assert.deepEqual([e('t').attrs.value, e('t').attrs.placeholder, e('c').attrs.checked, e('s').attrs.value, e('o').attrs.selected, e('p').attrs.checked], ['v', '안내', true, '나', true, null]);
    assert.deepEqual(['aria-expanded', 'aria-pressed', 'title', 'aria-label'].map((a) => e('e').attrs[a]), ['false', 'true', '설명', '이름']);
    assert.equal(e('i').graphic, sha256('data:image/gif;base64,R0lGODlhAQABAAAAACw='));
    assert.match(e('g').graphic, /^[0-9a-f]{64}$/);
    assert.deepEqual([css('p').margin, css('p').textAlign, css('flex').gap, css('flex').display, css('flex').justifyContent, css('flex').position, css('flex').inset.split(' ')[0]], ['7px', 'right', '5px', 'flex', 'center', 'relative', '3px']);
    assert.deepEqual([e('hid').visible, e('hid').text, e('p').visible], [false, '숨김', true]);
    assert.ok(STYLE_PROPS.every((p) => s.styles.every((x) => typeof x[p] === 'string')) && LAYOUT_PROPS.every((p) => css('p')[p] !== ''));
  });

  test('a password is kept only as a hash, also after the page shows it', async () => {
    const secret = 'pw-' + 'abc123', html = '<input id="p" type="password" autocomplete="off"><input id="q"><button id="show" onclick="p.type = \'text\'; q.value = p.value">보기</button>';
    const s = await shot(html, { steps: [{ do: 'fill', selector: '#p', value: secret }, { do: 'click', selector: '#show' }] });
    assert.ok(!JSON.stringify(s.items).includes(secret));
    for (const id of ['p', 'q']) assert.equal(s.items.find((e) => e.dom.id === id).attrs.value, `sha256:${sha256(secret)}`);
    const plain = await shot('<input id="p">', { steps: [{ do: 'fill', selector: '#p', value: secret }] });
    assert.equal(plain.items.find((e) => e.dom.id === 'p').attrs.value, secret);
  });

  test('a password that nobody typed is kept only as a hash too', async () => {
    const secret = 'pw-' + 'abc123', reveal = [{ do: 'click', selector: '#go' }], button = (code) => `<button id="go" onclick="${code}">보기</button>`;
    const cases = {
      'came with the page': `<input id="p" type="password" value="${secret}">${button("p.type = 'text'")}`,
      'set by a script': `<input id="p" type="password">${button(`p.value = '${secret}'; p.type = 'text'`)}`,
      'copied to a field before it': `<input id="q"><input id="p" type="password">${button(`p.value = q.value = '${secret}'`)}`,
      'shown by a new field': `<div id="box"></div><script>box.innerHTML = '<label><input id="p" type="password" value="${secret}"></label>'</script>${button(`box.innerHTML = '<input id=p value=${secret}>'`)}`,
      'hidden first by a script': `<input id="p" value="${secret}">${button("p.type = 'password'; setTimeout(() => { p.type = 'text'; })")}`,
    };
    for (const [name, html] of Object.entries(cases)) {
      const { items } = await shot(html, { formats: [], steps: reveal });
      assert.ok(!JSON.stringify(items).includes(secret), name);
      assert.equal(items.find((e) => e.dom.id === 'p').attrs.value, `sha256:${sha256(secret)}`, name);
    }
    const plain = await shot(`<input id="p" value="${secret}"><input id="q" type="password" value="other">${button("q.type = 'text'")}`, { formats: [], steps: reveal });
    assert.equal(plain.items.find((e) => e.dom.id === 'p').attrs.value, secret);
  });

  test('fields named like properties of their form do not change what is measured', async () => {
    const names = ['id', 'children', 'childNodes', 'attributes', 'classList', 'parentElement', 'textContent', 'labels'];
    const form = (id) => `<form ${id} class="k" tabindex="0">글 ${names.map((n) => `<input name="${n}">`).join('')}<p>안</p></form>`;
    const s = await shot(form('id="login"') + form(''), { formats: [] });
    assert.deepEqual(validate('elements', elementsDoc('current', sha256('x'), [{ screen: 'S01', state: 'a', ...s }])), []);
    const forms = s.items.filter((e) => e.dom.tag === 'form');
    assert.deepEqual(forms.map((e) => [e.dom.id, e.dom.classes, e.text, e.selector]), [['login', ['k'], '글', '#login'], [null, ['k'], '글', 'body > form:nth-of-type(2)']]);
    assert.equal(s.items.filter((e) => e.dom.tag === 'input' && s.items[e.dom.parent].dom.tag === 'form').length, names.length * 2);
  });

  test('a mock that declares names of the browser is measured like one that does not', async () => {
    const page = (code) => `<!doctype html><title>t</title><script>${code}</script><body style="margin:0;height:900px"><p class="a" style="color:#777">글</p><form><input name="children" value="v"></form><button aria-label="b">b</button>`;
    const job = { steps: [{ do: 'scroll', value: '200' }] }, plain = await shot(page(''), job);
    for (const code of ['class Node{} class Element{} class Map{} class Set{} const CSS = {}; let scrollY = 9;', 'var { Map, Set } = { Map: () => 1 }; var Node = 1, Element = 2, CSS = 3, Math = 4, getComputedStyle = 5, String = 6, parseFloat = 7;']) {
      const s = await shot(page(code), job);
      assert.deepEqual([s.items, s.styles, s.h], [plain.items, plain.styles, plain.h], code);
    }
  });

  test('the picture reaches the end of a page without a doctype, and what lies in a scrolling part below it is told', async () => {
    const low = '<p id="low" style="position:absolute;top:1500px;height:100px;width:50px;margin:0">아래</p>';
    const old = await shot(low);
    assert.deepEqual([old.h / 2, old.cut], [1600, null]);
    const inner = (css, more = '') => `<!doctype html><style>html,body{height:100%;margin:0;${css}}</style><div style="height:1500px"><p style="margin:0;height:20px">위</p>${more}</div><p id="end" style="margin:0;height:40px">끝</p>`;
    const part = await shot(inner('overflow-x:hidden'));
    assert.deepEqual([part.h / 2, part.cut], [500, { count: 2, bottom: 1540 }]);
    const whole = await shot(inner(''));
    assert.deepEqual([whole.h / 2, whole.cut], [1540, null]);
    // closed parts that cannot be scrolled are not missing, and a clip is meant to leave things out
    assert.equal((await shot('<!doctype html><div style="height:10px;overflow:hidden"><p style="height:2000px">닫힘</p></div>')).cut, null);
    assert.equal((await shot(inner('overflow-x:hidden'), { clip: { x: 0, y: 0, w: 50, h: 50 } })).cut, null);
  });

  test('a password in an address is a hash in the console errors', async () => {
    const secret = 'pw-' + 'abc 123', { errors } = await shot(`<input id="p" type="password" value="${secret}"><button id="go" onclick="fetch('/login?' + new URLSearchParams({ user: 'kim', pw: p.value }))">가</button>`, { formats: [], steps: [{ do: 'click', selector: '#go' }] });
    assert.equal(errors.length, 1);
    assert.ok(errors[0].endsWith(`/login?user=kim&pw=sha256:${sha256(secret)}`), errors[0]);
  });

  test('a password that the page writes into a message is a hash in the errors and in the elements', async () => {
    const page = (secret) => `<input id="p" type="password" value="${secret.replace('"', '&quot;')}"><button id="go">가</button><p id="e" title="이전"></p><p id="same">비밀번호를 확인</p><script>go.onclick = () => { const v = p.value;
      for (const m of ['login {"pw":' + JSON.stringify(v) + '}', "pw='" + v + "'", 'pw:' + v, '(' + v + ').', 'user_' + v + '_x']) console.error(m); e.textContent = '잘못됨: ' + v; e.title = 'pw=' + v; }</script>`;
    const steps = [{ do: 'click', selector: '#go' }];
    for (const secret of ['made' + 'up22', 'q"' + '1.x']) {
      const s = await shot(page(secret), { formats: [], steps }), hash = `sha256:${sha256(secret)}`, e = s.items.find((x) => x.dom.id === 'e');
      assert.deepEqual(s.errors, [`login {"pw":"${hash}"}`, `pw='${hash}'`, `pw:${hash}`, `(${hash}).`, `user_${hash}_x`]);
      assert.deepEqual([e.text, e.attrs.title, s.items.find((x) => x.dom.id === 'same').text], [`잘못됨: ${hash}`, `pw=${hash}`, '비밀번호를 확인']);
      assert.ok(!JSON.stringify(s).includes(secret));
    }
    // a short one is looked for as a whole word only, or it would eat parts of ordinary words
    const short = await shot(page('ab1'), { formats: [], steps }), hash = `sha256:${sha256('ab1')}`;
    assert.deepEqual(short.errors, [`login {"pw":"${hash}"}`, `pw='${hash}'`, `pw:${hash}`, `(${hash}).`, 'user_ab1_x']);
  });

  test('a page with very many elements is measured in time, and one that takes too long is a failure of its state', { timeout: 300000 }, async () => {
    const rows = 7000, server = await serve({ html: `<!doctype html><table>${Array.from({ length: rows }, (_, i) => `<tr><td>r${i}</td><td><a href="#x${i}">l</a></td></tr>`).join('')}</table>` });
    servers.push(server);
    const page = await browser.newPage({ url: server.url, viewport: VIEW });
    try {
      await page.goto(server.url);
      const { items } = await measure(page), last = items.slice(-4).map((e) => e.selector);
      assert.deepEqual([items.length, last], [rows * 4 + 4, ['tr:nth-of-type(7000)', 'tr:nth-of-type(7000) > td:nth-of-type(1)', 'tr:nth-of-type(7000) > td:nth-of-type(2)'].map((s) => `body > table > tbody > ${s}`).concat('a[href="#x6999"]')]);
      await assert.rejects(measure(page, 1), (e) => e instanceof PfError && /요소를 재는 시간이 0.001초를 넘음/.test(e.message));
      await assert.rejects(measure({ run: async () => { throw new Error('other'); } }), (e) => !(e instanceof PfError));
    } finally { await page.close(); }
  });

  test('expectations of a probe pass and fail', async () => {
    const s = await shot('<p id="a">하나  둘</p><p id="b" hidden>x</p>', { formats: [], expect: [{ selector: '#a', check: 'text', value: '하나 둘' }, { selector: '#a', check: 'exists' }, { selector: '#b', check: 'absent' },
      { selector: '#a', check: 'text', value: '하나' }, { selector: '#b', check: 'exists' }, { selector: '#a', check: 'absent' }, { selector: '##', check: 'absent' }] });
    assert.deepEqual(s.expect.map((e) => e.passed), [true, true, true, false, false, false, false]);
    assert.deepEqual([s.expect[0].reason, s.expect[5].reason, s.expect[6].reason], ['', '기대와 다름: #a(찾은 수 1)', '잘못된 선택자: ##']);
    assert.equal(s.tiles, undefined);
  });

  test('a step that cannot be done names the step', async () => {
    await assert.rejects(shot('<p id="a">a</p>', { steps: [{ do: 'click', selector: '#a' }, { do: 'click', selector: '##' }] }), /2번째 동작\(click ##\) 실패/);
    await assert.rejects(shot('<p>a</p>', { ready: { selector: '#never' } }), /보이지 않음: #never/);
  });
});

describe('shoot cur and shoot aft', { skip: SKIP }, () => {
  let root, count = 0;
  const names = ['XDG_CONFIG_HOME', 'TEMP', 'TMP', 'TMPDIR'], was = names.map((n) => process.env[n]);
  before(() => { root = mkdtempSync(join(tmpdir(), 'pf-shoot-')); for (const n of names) process.env[n] = n === 'XDG_CONFIG_HOME' ? join(root, 'config') : root; });
  after(() => {
    names.forEach((n, i) => { if (was[i] === undefined) delete process.env[n]; else process.env[n] = was[i]; });
    removeProfile(root);
  });
  const pf = async (runDir, ...args) => {
    let out = '', err = '';
    const code = await main(args, { cwd: runDir, stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } } });
    return { code, out, err };
  };
  const click = (selector) => [{ do: 'click', selector, value: '' }];
  const profiles = () => readdirSync(root).filter((n) => n.startsWith('pgg-chrome-'));
  const state = (key, steps, more = {}) => ({ key, caption: '상태', steps, ready: null, clip: null, ...more });
  const PAGE = `<!doctype html><title>t</title><style>body{margin:0}p{height:40px;margin:0}</style><button id="open" onclick="box.hidden = false">열기</button><p id="note">안내</p><p id="box" hidden>상자</p>`;
  function makeRun(html, states) {
    const mock = join(root, `mock-${++count}.html`);
    writeFileSync(mock, html);
    const runDir = createRun({ mock, cwd: root, viewport: { w: 800, h: 400 } });
    writeFileSync(join(runDir, 'base.html'), html);
    writeJson(join(runDir, 'screen-plan.json'), { schemaVersion: 1, groups: [], screens: [{ id: 'S01', title: '화면', route: '/', scope: 'screen', viewport: 'desktop', priority: 1, tasks: ['보기'], states, observed: [], cautions: [] }] });
    return runDir;
  }

  test('shoot cur writes pictures, index and elements, then skips while nothing changed', { timeout: 300000 }, async () => {
    const runDir = makeRun(PAGE, [state('a', []), state('b', click('#open'), { ready: { selector: '#box' } })]);
    const first = await pf(runDir, 'shoot', 'cur');
    assert.equal(first.code, 0, first.err);
    assert.deepEqual(profiles(), []);
    assert.deepEqual(readdirSync(join(runDir, 'shots', 'cur')).sort(), ['S01-a.png', 'S01-a.webp', 'S01-b.png', 'S01-b.webp', 'index.json']);
    const elements = readJson(join(runDir, 'elements.json')), index = readJson(join(runDir, 'shots', 'cur', 'index.json'));
    assert.deepEqual([validate('elements', elements), validate('run', readRun(runDir)), elements.unstable], [[], [], []]);
    assert.deepEqual(index.states.map((s) => elements.items.find((e) => e.state === s.key && e.selector === '#box').visible), [false, true]);
    assert.equal(index.states[0].tiles[0].sha256, sha256(readFileSync(join(runDir, 'shots', 'cur', 'S01-a.webp'))));
    assert.equal(readRun(runDir).phases.current.status, 'done');
    assert.match((await pf(runDir, 'shoot', 'cur')).out, /건너뜀/);
    rmSync(join(runDir, 'shots', 'cur', 'S01-a.png'));
    assert.match((await pf(runDir, 'shoot', 'cur')).out, /S01:a 캡처/);
    writeFileSync(join(runDir, 'base.html'), `${PAGE} `);
    mkdirSync(join(runDir, 'out'));
    writeFileSync(join(runDir, 'out', 'mock.html'), PAGE);
    const changed = await pf(runDir, 'shoot', 'cur');
    assert.deepEqual([changed.code, /base.html 의 내용이 다름/.test(changed.err)], [1, true]);
  });

  test('the format that preflight found is kept in the run and used, whatever the folder of the settings has', { timeout: 300000 }, async () => {
    const runDir = makeRun(PAGE, [state('a', [])]), settings = join(root, 'no-config'), before = process.env.XDG_CONFIG_HOME;
    writeFileSync(settings, 'a file where the folder would be'); // nothing can be read or written there
    process.env.XDG_CONFIG_HOME = settings;
    try {
      updateRun(runDir, (r) => { r.imageFormat = 'png'; });
      const r = await pf(runDir, 'shoot', 'cur');
      assert.equal(r.code, 0, r.err);
      assert.deepEqual([readdirSync(join(runDir, 'shots', 'cur')).sort(), validate('run', readRun(runDir))], [['S01-a.png', 'index.json'], []]);
      assert.deepEqual(readdirSync(root).filter((n) => /chrom/i.test(n)), [], 'no folder of a browser is left');
    } finally { process.env.XDG_CONFIG_HOME = before; }
  });

  // a run whose improvement marks the box and moves the button into a menu
  const hash = sha256('x');
  const item = (id, stateKey, selectors) => ({ id, screen: 'S01', state: stateKey, title: '제목', opinions: ['O01'], userObservations: [], selectors, problem: ['문제'], fix: ['제안'], decisionId: 'D1', irreversible: false, dependsOn: [],
    display: { declared: 'visual', final: 'visual', reason: '', promoted: false }, wording: [] });
  async function makeImproved(modify, afterStates, { clip = null, open = '#open' } = {}) {
    const runDir = makeRun(PAGE, [state('a', []), state('b', click(open), { ready: { selector: '#box' }, clip })]);
    const cur = await pf(runDir, 'shoot', 'cur');
    assert.equal(cur.code, open === '#open' ? 0 : 1, cur.err);
    writeJson(join(runDir, 'items.json'), { schemaVersion: 1, items: [item('S01-1', 'b', ['#box']), item('S01-2', 'a', ['#note'])] });
    writeJson(join(runDir, 'approval-2.json'), { schemaVersion: 1, checkpoint: 2, presentedSha256: hash, approvedSha256: hash, answeredAt: '2026-03-02T01:00:00Z', answeredBy: 'test', userText: '권고대로', answer: 'approved', changes: [], opened: 'browser',
      approvedItems: [{ item: 'S01-1', option: 'A', changesSha256: hash, appliedBy: 'change-set', previewId: 'V001', requiredReasons: [] }], approvedCombos: [], sameAsRecommended: true, approvedWithoutPreview: [], heldByDependency: [] });
    const probe = (id, text, more) => ({ id, from: { screen: 'S01', state: 'b' }, steps: [], ready: null, expect: [{ selector: '#box', check: 'text', value: text }], why: '확인', ...more });
    writeJson(join(runDir, 'previews', 'changes', 'one', 'S01-1-A.json'), { items: [{ item: 'S01-1', option: 'A' }], probes: [probe('S01-1-P1', '새 상자'), probe('S01-1-P2', '다른 글'), probe('S01-1-P3', '', { expect: [{ selector: '##', check: 'exists', value: '' }] })] });
    writeJson(join(runDir, 'previews', 'changes', 'one', 'S01-2-A.json'), { items: [{ item: 'S01-2', option: 'A' }], probes: [probe('S01-2-P1', '거절한 항목')] });
    writeJson(join(runDir, 'previews', 'cross-probes.json'), { probes: [probe('X01', '새 상자', { items: ['S01-1'] }), probe('X02', '새 상자', { items: ['S01-1', 'S01-2'] })] });
    writeJson(join(runDir, 'after-plan.json'), { schemaVersion: 1, states: afterStates });
    mkdirSync(join(runDir, 'out'), { recursive: true });
    writeFileSync(join(runDir, 'out', 'modify.html'), modify);
    return runDir;
  }
  const entry = (more) => ({ screen: 'S01', key: 'b', origin: 'existing', aftSteps: [], aftReady: null, reason: '', item: 'S01-1', originalReplay: null, ...more });
  const IMPROVED = PAGE.replace('<p id="box" hidden>상자', '<p id="box" data-mx-item="S01-1" hidden>새 상자').replace('<button id="open"', '<button id="menu" onclick="open_.hidden = false">메뉴</button><button hidden id="open_"').replace('</title>', '</title><!-- -->');

  test('shoot aft takes the improved page, replays approved probes and writes the spec', { timeout: 300000 }, async () => {
    const steps = [...click('#menu'), ...click('#open_')];
    const runDir = await makeImproved(IMPROVED, [entry({ aftSteps: steps, aftReady: { selector: '#box' }, reason: '버튼을 메뉴로 옮김' }), entry({ key: 'n', origin: 'new', aftSteps: click('#menu'), reason: '새 메뉴' })], { clip: { x: 0, y: 0, w: 300, h: 100 } });
    const r = await pf(runDir, 'shoot', 'aft');
    assert.equal(r.code, 0, r.err);
    const spec = readJson(join(runDir, 'spec', 'S01.json')), plan = readJson(join(runDir, 'after-plan.json')), elements = readJson(join(runDir, 'shots', 'aft', 'elements.json')), index = readJson(join(runDir, 'shots', 'aft', 'index.json'));
    assert.deepEqual([validate('spec', spec), validate('after-plan', plan), validate('elements', elements)], [[], [], []]);
    const byKey = Object.fromEntries(spec.states.map((s) => [s.key, s]));
    assert.deepEqual(Object.keys(byKey), ['a', 'b', 'n']);
    assert.deepEqual([byKey.b.cur.boxes.map((b) => b.item), byKey.b.aft.boxes.map((b) => [b.n, b.selector])], [['S01-1'], [[1, '#box']]]);
    assert.deepEqual([byKey.a.cur.boxes.map((b) => b.item), byKey.a.aft.boxes], [['S01-2'], []]); // S01-2 was not approved
    assert.deepEqual([byKey.b.cur.clipCss, byKey.b.aft.clipCss, byKey.n.aft.clipCss.w], [{ x: 0, y: 0, w: 300, h: 100 }, { x: 0, y: 0, w: 300, h: 100 }, 800]);
    assert.deepEqual([byKey.b.cur.source.file, byKey.b.aft.source.sha256], ['out/mock.html', sha256(IMPROVED)]);
    assert.deepEqual(Object.fromEntries(plan.states.map((s) => [s.key, s.originalReplay])), { b: 'intended-change', n: null, a: 'ok' });
    assert.deepEqual(index.probes.map((p) => [p.id, p.passed]), [['X01', true], ['S01-1-P1', true], ['S01-1-P2', false], ['S01-1-P3', false]]);
    assert.equal(index.probes[3].reason, '잘못된 선택자: ##');
    assert.deepEqual(profiles(), []);
    assert.ok(elements.items.some((e) => e.probe === 'X01') && existsSync(join(runDir, 'shots', 'aft', 'S01-n.webp')));
    assert.match((await pf(runDir, 'shoot', 'aft')).out, /건너뜀/);
  });

  describe('each in a run of its own', { concurrency: 3 }, () => {
    test('a background picture of many megabytes, on an element and before it, is kept as a hash', { timeout: 300000 }, async () => {
      const picture = `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><!--${'x'.repeat(9e6)}--><rect width="20" height="20"/></svg>`).toString('base64')}`;
      const runDir = makeRun(PAGE.replace('</style>', `#note{background:url(${picture})}#note::before{content:url(${picture})}</style>`), [state('a', [])]);
      const r = await pf(runDir, 'shoot', 'cur');
      assert.equal(r.code, 0, r.err);
      const { items, styles } = readJson(join(runDir, 'elements.json')), note = items.find((e) => e.selector === '#note'), short = `url("sha256:${sha256(picture)}")`;
      assert.deepEqual([styles[note.style].backgroundImage, note.before.content], [short, short]);
    });

    test('shoot cur names the states it cannot enter and does not finish the phase', { timeout: 300000 }, async () => {
      const runDir = makeRun(PAGE, [state('a', []), state('b', click('##')), state('c', [], { ready: { selector: '#box' } })]);
      const r = await pf(runDir, 'shoot', 'cur');
      assert.equal(r.code, 1);
      assert.match(r.err, /S01:b 상태에 들어가지 못함.*##[^]*S01:c 상태에 들어가지 못함.*#box/);
      assert.equal(readRun(runDir).phases.current.status, 'failed');
      assert.deepEqual([(await pf(runDir, 'shoot', 'cur', '--all')).code, (await pf(runDir, 'shoot', 'cur', 'x')).code, (await pf(root, 'shoot', 'cur')).code], [2, 2, 2]);
    });

    test('measurements that break the contract are not saved', { timeout: 300000 }, async () => {
      // no field is called localName in earnest; it stands for whatever nobody thought of
      const runDir = makeRun('<form><input name="localName"></form>', [state('a', [])]), r = await pf(runDir, 'shoot', 'cur');
      assert.deepEqual([r.code, /elements.json 이 계약에 맞지 않음/.test(r.err), existsSync(join(runDir, 'elements.json')), readRun(runDir).phases.current.status], [1, true, false, 'failed'], r.err);
    });

    test('a state whose end lies below the picture is told and recorded', { timeout: 300000 }, async () => {
      const runDir = makeRun('<!doctype html><style>html,body{height:100%;margin:0;overflow-x:hidden}</style><p id="a" style="height:900px;margin:0">길이</p>', [state('a', [])]), r = await pf(runDir, 'shoot', 'cur');
      assert.match(r.out, /S01:a 캡처, 그림 아래에 남은 요소 1개\(900px 까지\)/);
      assert.deepEqual(readJson(join(runDir, 'shots', 'cur', 'index.json')).states[0].cut, { count: 1, bottom: 900 });
    });

    test('a screen that changes by itself is recorded as unstable and does not fail', { timeout: 300000 }, async () => {
      const runDir = makeRun('<body style="margin:0;height:300px"><p id="p" style="margin:0;height:40px"></p><script>p.textContent = performance.now() + " " + performance.timeOrigin</script>', [state('a', [])]);
      assert.equal((await pf(runDir, 'shoot', 'cur')).code, 0);
      const { unstable } = readJson(join(runDir, 'elements.json'));
      assert.ok(unstable.length >= 2 && unstable.every((u) => u.rect.y + u.rect.h <= 48), JSON.stringify(unstable));
    });

    test('the final picture has a box on an element that got an id, and on a named one beside a mark', { timeout: 300000 }, async () => {
      const runDir = await makeImproved(PAGE.replace('<p id="note">안내</p><p id="box"', '<p id="note" data-mx-item="S01-1">안내</p><p id="message"').replace('box.hidden', 'message.hidden'), [entry({ aftReady: { selector: '#message' }, reason: 'id 를 바꿈' })]);
      await pf(runDir, 'shoot', 'aft'); // the approved probes look for the old id
      const { states } = readJson(join(runDir, 'spec', 'S01.json')), { cur, aft } = states.find((s) => s.key === 'b');
      assert.deepEqual([cur.boxes, aft.boxes].map((list) => list.map((b) => [b.n, b.selector])), [[[1, '#box']], [[1, '#note'], [1, '#message']]]);
    });

    describe('the current side of an item in a state of its own', () => {
      const steps = [...click('#menu'), ...click('#open_')], added = [entry({ aftSteps: steps, aftReady: { selector: '#box' }, reason: '버튼을 메뉴로 옮김' }), entry({ key: 'n', origin: 'new', aftSteps: steps, reason: '확인 조작 뒤' })];
      const spec = (dir) => readJson(join(dir, 'spec', 'S01.json')).states.find((s) => s.key === 'n'), files = (dir) => spec(dir).cur.tiles.map((t) => t.file);
      /** The item stands in state a, and only the probe opens its box. `selector` is what the probe clicks. */
      const withProbe = async (selector, probe) => {
        const dir = await makeImproved(IMPROVED, added), items = readJson(join(dir, 'items.json'));
        items.items[0].state = 'a';
        writeJson(join(dir, 'items.json'), items);
        writeJson(join(dir, 'previews', 'changes', 'one', 'S01-1-A.json'), { items: [{ item: 'S01-1', option: 'A' }], probes: [{ id: 'S01-1-P1', from: { screen: 'S01', state: 'a' }, steps: click(selector), ready: null, expect: [], why: '확인' }] });
        writeJson(join(dir, 'previews', 'cross-probes.json'), { probes: [] });
        writeJson(join(dir, 'previews.json'), { entries: [{ id: 'V001', probe }] });
        return dir;
      };
      test('approved after a probe: taken after the same probe', { timeout: 300000 }, async () => {
        const dir = await withProbe('#open', 'S01-1-P1'), r = await pf(dir, 'shoot', 'aft');
        assert.equal(r.code, 0, r.err);
        assert.deepEqual([files(dir), validate('spec', readJson(join(dir, 'spec', 'S01.json')))], [['shots/cur-probe/S01-n.webp'], []]);
        // the box is open on both sides, and its place is the one after the probe
        assert.deepEqual([spec(dir).cur.boxes.map((b) => b.selector), spec(dir).aft.boxes.map((b) => b.selector)], [['#box'], ['#box']]);
        assert.deepEqual([spec(dir).cur.source.file, spec(dir).cur.source.sha256, sha256(readFileSync(join(dir, files(dir)[0])))], ['out/mock.html', sha256(PAGE), spec(dir).cur.tiles[0].sha256]);
        assert.match((await pf(dir, 'shoot', 'aft')).out, /건너뜀/);
        writeFileSync(join(dir, 'base.html'), `${PAGE} `);
        assert.match((await pf(dir, 'shoot', 'aft')).err, /base.html 이 현재 화면 캡처 뒤에 바뀜/);
      });
      test('approved without a probe: the state of the item, where the box is closed', { timeout: 300000 }, async () => {
        const plain = await withProbe('#open', null);
        assert.equal((await pf(plain, 'shoot', 'aft')).code, 0);
        assert.deepEqual([files(plain), spec(plain).cur.boxes, existsSync(join(plain, 'shots', 'cur-probe'))], [['shots/cur/S01-a.webp'], [], false]);
      });
      test('a probe that the current page cannot do: the state of the item, and that is said', { timeout: 300000 }, async () => {
        const lost = await withProbe('#menu', 'S01-1-P1'), l = await pf(lost, 'shoot', 'aft');
        assert.deepEqual([l.code, files(lost)], [0, ['shots/cur/S01-a.webp']], l.err);
        assert.match(l.out, /S01:n 의 현재 화면을 확인 조작 뒤에 찍지 못해 a 상태로 보임. .*#menu/);
      });
    });

    test('a lost way that nobody explained fails each time, until a person writes the reason', { timeout: 300000 }, async () => {
      const steps = [...click('#menu'), ...click('#open_')], plan = (dir) => readJson(join(dir, 'after-plan.json')).states.find((s) => s.key === 'b');
      const runDir = await makeImproved(IMPROVED, [entry({ aftSteps: steps, aftReady: { selector: '#box' }, originalReplay: 'ok' })]);
      const codes = [], errors = [];
      for (let i = 0; i < 2; i++) { const r = await pf(runDir, 'shoot', 'aft'); codes.push(r.code, plan(runDir).originalReplay); errors.push(r.err); }
      assert.deepEqual(codes, [1, 'regression', 1, 'regression']);
      assert.ok(errors.every((e) => /이유 없이 실패함/.test(e)) && errors[0] === errors[1], errors.join(''));
      assert.deepEqual(validate('after-plan', readJson(join(runDir, 'after-plan.json'))), []);
      const write = (reason) => { const doc = readJson(join(runDir, 'after-plan.json')); doc.states.find((s) => s.key === 'b').reason = reason; writeJson(join(runDir, 'after-plan.json'), doc); };
      for (const none of ['없음', '-', 'N/A']) {
        write(none);
        const r = await pf(runDir, 'shoot', 'aft');
        assert.deepEqual([r.code, r.err], [1, errors[0]], none);
      }
      assert.match(errors[0], /reason 에 [^\n]*적고 shoot aft 를 다시 실행/);
      write('버튼을 메뉴로 옮김');
      const told = await pf(runDir, 'shoot', 'aft');
      assert.deepEqual([told.code, plan(runDir).originalReplay, plan(runDir).reason], [0, 'intended-change', '버튼을 메뉴로 옮김'], told.err);
      // a state that could not be entered leaves a reason of the program too, and new steps alone do not explain it
      const lost = await makeImproved(IMPROVED, []);
      assert.equal((await pf(lost, 'shoot', 'aft')).code, 1);
      const doc = readJson(join(lost, 'after-plan.json'));
      Object.assign(doc.states.find((s) => s.key === 'b'), { aftSteps: steps, aftReady: { selector: '#box' } });
      writeJson(join(lost, 'after-plan.json'), doc);
      const again = await pf(lost, 'shoot', 'aft');
      assert.deepEqual([again.code, /S01:b 의 원래 동작이 이유 없이 실패함/.test(again.err)], [1, true]);
    });

    test('shoot aft needs every current picture', { timeout: 300000 }, async () => {
      const runDir = await makeImproved(IMPROVED, [], { open: '#nope' }), r = await pf(runDir, 'shoot', 'aft');
      assert.deepEqual([r.code, r.err, existsSync(join(runDir, 'shots', 'aft'))], [1, '오류: 현재 화면 캡처를 먼저 끝내야 함. 캡처하지 못한 상태: S01:b\n', false]);
    });

    test('shoot aft fails on a lost state and on a new console error', { timeout: 300000 }, async () => {
      const lost = await makeImproved(IMPROVED, []), r = await pf(lost, 'shoot', 'aft');
      assert.deepEqual([r.code, /S01:b 상태에 들어가지 못함/.test(r.err), readRun(lost).phases.after.status], [1, true, 'failed']);
      const spec = readJson(join(lost, 'spec', 'S01.json')), plan = readJson(join(lost, 'after-plan.json'));
      assert.deepEqual([validate('spec', spec), validate('after-plan', plan), spec.states[1].aft, plan.states.find((s) => s.key === 'b').originalReplay], [[], [], null, 'regression']);
      const noisy = await makeImproved(`${PAGE}<script>console.error('새 오류')</script>`, []), n = await pf(noisy, 'shoot', 'aft');
      assert.deepEqual([n.code, /새 콘솔 오류 1건. 새 오류/.test(n.err)], [1, true]);
    });
  });
});
