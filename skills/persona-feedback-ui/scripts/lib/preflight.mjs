// preflight.mjs: decides whether a mock can be reviewed and changed at its source, and writes the two documents that the
// later steps read: base.html, which needs no other file, and out/mock.html with the same bytes.
//   preflight      reads the mock, opens it, presses a few elements, puts the files it loads into one HTML
//   preflight again, once screen-plan.json and coverage.json are there, does the same with every state of the plan. A
//                  state may load files of its own, and may look different inside a frame. This ends the scout phase
// The result is preflight.json (plan 7.1). An unsupported mock gets no base.html and exit code 1, so checkpoint 1 is
// never reached. The mock and the files it loads are data: nothing of them runs outside the browser.
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { sleep } from '../cdp.mjs';
import { withBrowser } from './browser-adapter.mjs';
import { imageFormat, leaveMouse, replay } from './capture.mjs';
import { documentText } from './change-set.mjs';
import { EACH, choiceLines, choiceNames, unchosen, unkept, unproven } from './choices.mjs';
import { headTags, injectShim, jsonText } from './html-inject.mjs';
import { attributesOf, fileBeside, inlineAssets } from './inline-assets.mjs';
import { base64Runs, withoutBase64 } from './names.mjs';
import { COMMENT, asRead, isCode, maskCode, scanHtml } from './no-overlay.mjs';
import { NO_REASON, PfError, assertInputUnchanged, beginPhase, canSkip, failPhase, filledIn, finishPhase, hashInputs, hashJson, readJson, readRun, recordMetrics, resolveRun, sha256, updateRun, writeFileAtomic, writeJson } from './run-state.mjs';
import { validate } from './schema.mjs';
import { serve } from './static-server.mjs';
import { removeFile } from '../remove-tree.mjs';

const KINDS = { Stylesheet: 'css', Script: 'js', Image: 'img', Media: 'img', Font: 'font', XHR: 'fetch', Fetch: 'fetch', EventSource: 'fetch', WebSocket: 'fetch', Ping: 'fetch' };
const CLICKS = 8, SAMPLES = 1000, MARK = 'PFMARK', MARK_TRIES = 3, ROUNDS = 3, WATCH_MS = 5000, SHIFT = 40, SILENT_MS = 10000;
// the runtime in a file of an older single-mockup does not find its own files inside about:srcdoc
const BUNDLE_AGAIN = '새 판의 single-mockup 으로 다시 묶은 파일로 다시 실행';
const OUTPUTS = ['preflight.json', 'base.html', 'out/mock.html'];

// ---------- reading the source ----------

const lineAt = (text, index) => text.slice(0, index).split('\n').length;
const withoutComments = (js) => { const mask = maskCode(js); let out = ''; for (let i = 0; i < js.length; i++) out += mask[i] === COMMENT && js[i] !== '\n' ? ' ' : js[i]; return out; };
/** A line that a build tool wrote: very long and full of code, or long, full of code and almost without spaces. */
const isPacked = (line) => line.length >= 400 && (line.match(/=>|\bfunction\b|\breturn\b/g)?.length ?? 0) >= (line.length >= 5000 ? 20 : 2)
  && (line.length >= 5000 || line.split(' ').length / line.length < 0.06);

// A character reference such as &eacute; or &#233;, also inside an attribute (&amp;eacute;) or a data: address (&%23233;).
const REFERENCE = /&(?:amp;)?((?:(?:#|%23)x?[\da-f]+|[a-z][a-z\d]*);?)/gi;
const referenceOf = (name) => `&${name.replace('%23', '#')}`;
const plain = (s, letters) => s.replace(REFERENCE, (all, name) => letters[referenceOf(name)] ?? all).replace(/(?:\\|%5C)u([\da-f]{4})/gi, (m, hex) => String.fromCharCode(parseInt(hex, 16))).replace(/\s+/g, ' ');
/** What the long base64 runs of a text say. Pictures, fonts and compressed data are not text and are left out. */
const decoded = (text) => base64Runs(text).flatMap(([start, end]) => { try { return [new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(text.slice(start, end), 'base64'))]; } catch { return []; } }).join('\n');
/** The letters that the references in some texts stand for, as a browser reads them: { '&eacute;': 'e with an accent' }. */
async function lettersOf(browser, texts) {
  const names = [...new Set(texts.flatMap((t) => [...t.matchAll(REFERENCE)].map((m) => referenceOf(m[1]))))];
  if (!names.length) return {};
  const blank = await browser.newPage();
  try {
    return await blank.run((list) => {
      const box = document.createElement('div');
      box.innerHTML = list.map((name) => `<i>${name}</i>`).join('');
      return Object.fromEntries(list.map((name, i) => [name, box.children[i].textContent]).filter(([name, text]) => text !== name));
    }, names);
  } finally { await blank.close(); }
}

/** The names of months and weekdays, and AM and PM, as code writes a date in English or in the language of the document. */
function dateWordsOf(lang) {
  const known = (tag) => { try { return Intl.DateTimeFormat.supportedLocalesOf(tag); } catch { return []; } }; // a lang attribute can say anything
  const formats = ['en', ...known(lang)].flatMap((locale) => ['short', 'long'].flatMap((style) => [{ month: style }, { weekday: style, month: style, day: 'numeric', hour: 'numeric', hour12: true }].map((parts) => new Intl.DateTimeFormat(locale, { ...parts, timeZone: 'UTC' }))));
  // steps of 29 days meet every month and every weekday
  const text = formats.flatMap((f) => Array.from({ length: 13 }, (_, i) => f.format(Date.UTC(2026, 0, 1 + i * 29, i))));
  return new Set(text.join(' ').match(/[\p{L}\p{M}]+/gu));
}

/** Whether a page of a single-mockup file opens another one of it in a new window. Its runtime opens windows too, so that is left out. */
function opensWindow(html) {
  const page = asRead(html.replace(/<script data-role="mock-runtime">[^]*?<\/script>/, '')), inside = (ref) => Boolean(ref) && !/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(ref);
  const tags = scanHtml(page).tags.filter((t) => !t.closing && ['a', 'area', 'form'].includes(t.name)).map((t) => Object.fromEntries(attributesOf(page.slice(t.start, t.end)).map((a) => [a.name, a.value])));
  return tags.some((t) => !/^(?:|_self)$/i.test(t.target ?? '') && inside(t.href ?? t.action)) || [...page.matchAll(/(?<![\w$.])(?:window\s*\.\s*)?open\s*\(\s*["'`]([^"'`]+)/g)].some((m) => inside(m[1]));
}

/**
 * What the text of the mock says. `scripts` are the script files of the mock's own folder: [{ file, text }], `letters`
 * the character references of the texts, see lettersOf.
 */
export function readSource(html, scripts = [], letters = {}) {
  const { tags, raw } = scanHtml(html), attrsOf = (t) => Object.fromEntries(attributesOf(html.slice(t.start, t.end)).map((a) => [a.name, a.value]));
  const open = tags.filter((t) => !t.closing).map((t) => ({ name: t.name, attrs: attrsOf(t) }));
  const inline = raw.filter((p) => p.name === 'script').map((p) => ({ file: '', text: html.slice(p.start, p.end), line: lineAt(html, p.start), code: isCode(p) }));
  const code = [...inline.filter((p) => p.code), ...scripts.map((s) => ({ ...s, line: 1 }))].map((p) => ({ ...p, text: withoutComments(p.text) }));
  const all = code.map((p) => p.text).join('\n'), has = (re) => re.test(all), count = (re) => all.match(re)?.length ?? 0;
  const where = (re) => code.flatMap((p) => [...p.text.matchAll(re)].map((m) => `${p.file ? `${p.file} ` : ''}${p.line + lineAt(p.text, m.index) - 1}행`));

  let markup = '', at = 0;
  for (const p of raw) { markup += `${html.slice(at, p.start)} `; at = p.end; }
  markup += html.slice(at);
  // a script inside a data: address has %0A for its line breaks and %5C for \
  const lines = [...inline, ...scripts].flatMap((p) => withoutBase64(p.text).split(/\n|%0A/));
  const bundled = open.some((t) => t.name === 'script' && t.attrs.id === 'mock-config');
  const pages = [...open.flatMap((t) => (['a', 'area', 'form', 'iframe', 'frame'].includes(t.name) ? [t.attrs.href ?? t.attrs.action ?? t.attrs.src] : [])),
    ...[...all.matchAll(/(?:location(?:\.href)?\s*=|location\.(?:assign|replace)\(|\bopen\(|\b(?:href|action)\s*=)\s*\\?["'`]([^"'`\s\\]+)/g)].map((m) => m[1])].filter((ref) => /\.html?(?:[?#]|$)/i.test(ref ?? ''));
  const types = open.filter((t) => t.name === 'script').map((t) => (t.attrs.type ?? '').trim().toLowerCase());
  return {
    headCount: headTags(html).length, pages: [...new Set(pages)], bundled, newWindow: bundled && opensWindow(html),
    readable: plain(`${markup}\n${lines.filter((l) => !isPacked(l)).join('\n')}`, letters), packed: plain(lines.filter(isPacked).join('\n'), letters),
    dateWords: dateWordsOf(open.find((t) => t.name === 'html')?.attrs.lang ?? 'en'),
    encoded: plain(decoded([html, ...scripts.map((s) => s.text)].join('\n')), letters),
    scriptKinds: [...new Set(types.filter((t) => t !== 'importmap').flatMap((t) => (t === 'module' ? ['module'] : /babel|jsx/.test(t) ? ['jsx'] : /^$|javascript|ecmascript/.test(t) ? ['js'] : [])))],
    storage: [['localStorage', /\blocalStorage\b/], ['sessionStorage', /\bsessionStorage\b/], ['cookie', /\bdocument\.cookie\b/], ['indexedDB', /\bindexedDB\b/]].filter(([, re]) => has(re)).map(([name]) => name),
    titleWrites: count(/\bdocument\.title\s*=(?!=)/g),
    usesClock: has(/\bnew Date\(\s*\)|\bDate\.now\b|\bDate\(\s*\)|\bperformance\.now\b/), usesRandom: has(/\bMath\.random\b|\bgetRandomValues\b|\brandomUUID\b/),
    // not row.parent.location, which is a property of the mock's own data
    busts: has(/(?<![\w$.])(?:(?:window|self|globalThis|top|parent)\.)*(?:top|parent)\.location(?:(?:\.href)?\s*=(?!=)|\.(?:replace|assign)\()/),
    checksFrame: has(/\b(?:top|parent|self|window)\s*[!=]==?\s*(?:window\.)?(?:top|parent|self|window)\b/),
    csp: open.find((t) => t.name === 'meta' && /^content-security-policy$/i.test(t.attrs['http-equiv'] ?? ''))?.attrs.content ?? null,
    hashRouting: has(/\blocation\.hash\b|\bhashchange\b/), history: has(/\b(?:push|replace)State\(/), hashHistory: has(/\b(?:push|replace)State\([^;]*#/),
    serverLogin: has(/\b(?:(?:fetch|axios[.\w]*)\(|open\(\s*["'`](?:get|post|put|patch|delete)["'`]\s*,)[^)]*(?:log-?in|sign-?in|auth|session)/i), shadow: has(/\battachShadow\(/),
    urlFromLocation: where(/\bnew URL\([^;\n]*\blocation\b/g),
  };
}

/**
 * How many of the texts on the screens can be found in the source that a person can edit. `made` is the source of the
 * document with its files put in, where they have to stand too. `hidden` are the texts that only packed or encoded code
 * holds. A text that is also in `data`, what the mock received, is not one of them: a large library has common words.
 * Neither is a word that a date is written with: the data has only its numbers, and a chart library has the names.
 */
export function traceTexts(texts, { readable, packed, encoded, dateWords }, made = null, data = '') {
  const stands = (text, run) => text.includes(run) || run.split(' ').every((w) => text.includes(w));
  const runs = [...new Set(texts.flatMap((t) => t.match(/[\p{L}\p{M}]+(?: [\p{L}\p{M}]+)*/gu) ?? []))].filter((r) => r.length >= 2).slice(0, SAMPLES);
  const found = runs.filter((r) => !packed.includes(r) && stands(readable, r) && (!made || stands(`${made.readable}\n${made.packed}`, r)));
  const open = `${readable}\n${data}`, hidden = runs.filter((r) => (packed.includes(r) || encoded.includes(r)) && !r.split(' ').every((w) => dateWords.has(w) || open.includes(w)));
  return { samples: runs, traced: found, hidden, editability: runs.length && found.length >= runs.length / 2 ? 'source' : packed.length > 2000 ? 'bundled' : 'opaque' };
}

// ---------- looking at screens ----------

/**
 * In the page: what is visible, in order. With `frame` the document inside the first frame. `at` is the place of an
 * element in the document, without the elements that show nothing: putting files in changes those.
 */
function readScreen({ frame = false }) {
  const w = frame ? window.frames[0] : window, places = new Map(), children = new Map(), LOOK = ['color', 'backgroundColor', 'backgroundImage', 'borderColor', 'fontFamily', 'fontWeight', 'opacity', 'borderRadius', 'boxShadow', 'outline', 'textDecoration'];
  const shown = [...w.document.querySelectorAll('html, body, body *')].filter((el) => {
    if (/^(script|style|link|meta|base|template|noscript)$/.test(el.localName) || el.closest('[data-pf-sprite]')) return false;
    const n = children.get(el.parentNode) ?? 0;
    children.set(el.parentNode, n + 1);
    places.set(el, `${places.get(el.parentNode) ?? ''}/${n}`);
    return w.__pf.visible(el);
  });
  return shown.map((el) => {
    const r = el.getBoundingClientRect(), css = w.getComputedStyle(el), text = w.__pf.tidy([...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join(' '));
    const state = el.localName === 'img' ? String(el.complete && el.naturalWidth > 0) : /^(input|select|textarea)$/.test(el.localName) ? `${el.value} ${el.checked ?? ''}` : '';
    // a background picture has another address once it is put in, of megabytes: a choice repeated per letter, (?:a|b)*, overflows the call stack
    const look = LOOK.map((name) => css[name].replace(/url\("[^"\\]*(?:\\.[^"\\]*)*"\)/g, 'url')).join(' ');
    return { at: places.get(el), name: `${el.localName}${el.id && `#${el.id}`}`, what: `${el.localName}#${el.id} ${text} ${state} ${look}`, text, rect: [r.x, r.y, r.width, r.height].map(Math.round) };
  });
}
/**
 * The places where two screens differ. `moving` are places that change by themselves: they are left out, and the other
 * elements may then lie up to SHIFT pixels away. With `rect` false positions do not count.
 */
function differences(a, b, moving = new Set(), { rect = true } = {}) {
  const other = new Map(b.map((e) => [e.at, e])), here = new Set(a.map((e) => e.at)), shift = moving.size ? SHIFT : 0;
  const differs = (e) => { const o = other.get(e.at); return !o || o.what !== e.what || (rect && e.rect.some((v, i) => Math.abs(v - o.rect[i]) > shift)); };
  return [...a.filter(differs), ...b.filter((e) => !here.has(e.at))].map((e) => e.at).filter((at) => !moving.has(at));
}
/** The first place where the document in a frame differs from the screen outside it, in words. */
function firstDifference(screen, framed, moving) {
  const [at] = differences(screen, framed, moving, { rect: false }), [out, inside] = [screen, framed].map((list) => list.find((e) => e.at === at));
  if (!at) return '';
  const cut = (e) => `'${e.text.slice(0, 40)}'`, { name } = out ?? inside;
  if (!out || !inside) return `처음 달라진 자리: ${name} ${cut(out ?? inside)}, ${out ? '틀 안에는 없음' : '틀 안에만 있음'}`;
  if (out.name !== inside.name) return `처음 달라진 자리: ${name} ${cut(out)}, 틀 안에서는 ${inside.name} ${cut(inside)}`;
  return `처음 달라진 자리: ${name} ${cut(out)}, 틀 안에서는 ${out.text === inside.text ? '글은 같고 모양이나 값이 다름' : cut(inside)}`;
}
/** In the page: letters of the screen that no font of this PC has. Each of them is drawn like a letter that does not exist: as a box, or not at all. */
function boxedHangul() {
  const canvas = document.createElement('canvas'), pen = canvas.getContext('2d', { willReadFrequently: true }), byFont = new Map(), boxed = new Set();
  canvas.width = canvas.height = 40;
  for (const el of document.querySelectorAll('body, body *')) {
    const letters = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join('').match(/[\uac00-\ud7a3]/g);
    if (!letters || !__pf.visible(el)) continue;
    const css = getComputedStyle(el), font = `${css.fontStyle} ${css.fontWeight} 32px ${css.fontFamily}`;
    if (!byFont.has(font)) byFont.set(font, new Set());
    for (const c of letters.slice(0, 40)) byFont.get(font).add(c);
  }
  const picture = (c) => { pen.clearRect(0, 0, 40, 40); pen.fillText(c, 4, 32); return pen.getImageData(0, 0, 40, 40).data.filter((v, i) => i % 4 === 3).join(); };
  for (const [font, letters] of byFont) {
    pen.font = font;
    const none = picture('\ud7ff');
    for (const c of letters) if (picture(c) === none) boxed.add(c);
  }
  return [...boxed].slice(0, 5);
}
const NO_FONT = '이대로 캡처하면 글을 읽을 수 없음. 글꼴을 설치한 뒤 다시 실행\n  Rocky, RHEL, Fedora: sudo dnf install -y google-noto-sans-cjk-ttc-fonts\n  Ubuntu, Debian: sudo apt-get install -y fonts-noto-cjk\n  설치할 권한이나 인터넷이 없으면: 한글 글꼴 파일을 ~/.local/share/fonts 에 넣고 fc-cache -f';
async function needHangul(page) {
  const boxed = await page.run(boxedHangul);
  if (boxed.length) throw Object.assign(new Error(`이 PC 에 한글 글꼴이 없어 화면의 한글이 네모나 빈칸으로 찍힘(예: ${boxed.join(', ')}). ${NO_FONT}`), { exitCode: 2 });
}
/** Watches the screen of a page and adds the places that change by themselves to `moving`, until `enough` is true. */
async function watch(page, moving, enough, ms = WATCH_MS) {
  const start = await page.run(readScreen, {});
  for (const end = Date.now() + ms; !enough() && Date.now() < end;) {
    await sleep(200);
    for (const at of differences(start, await page.run(readScreen, {}))) moving.add(at);
  }
  return start;
}
const textsOf = (screen) => screen.map((e) => e.text).filter(Boolean);

function clickable(limit) {
  const list = [...document.querySelectorAll('a[href], button, [role=button], [role=tab], [role=menuitem], [onclick]')].filter((el) => __pf.visible(el) && !el.matches(':disabled'));
  const stays = (el) => el.localName !== 'a' || (new URL(el.href, location.href).origin === location.origin && !/\.html?$/i.test(new URL(el.href, location.href).pathname) && !el.target && !el.hasAttribute('download'));
  return list.filter(stays).slice(0, limit).map((el) => __pf.selectorOf(el));
}
const usable = (page, selector) => page.run((s) => __pf.target(s).x !== undefined, selector);

/**
 * Presses the first elements of the start screen one after another and then tries to come back to it. Returns the
 * steps and the screen after each of them (the first is the start screen). With `steps` it repeats an earlier tour.
 */
async function tour(page, steps = null, look = () => {}) {
  const done = [], screens = [await page.run(readScreen, {})];
  const go = async (step) => { await page.step(step); done.push(step); screens.push(await page.run(readScreen, {})); await look(screens.length - 1); };
  await look(0);
  if (steps) {
    for (const s of steps) {
      if (s.do === 'click' && !await usable(page, s.selector)) throw new PfError(`누를 수 없는 요소: ${s.selector}`);
      await go(s);
    }
    return { steps: done, screens };
  }
  const press = async (selector) => {
    if (!await usable(page, selector)) await go({ do: 'press', selector: '', value: 'Escape' }); // a dialog may lie over it
    if (await usable(page, selector)) await go({ do: 'click', selector, value: '' });
  };
  const first = textsOf(screens[0]), returned = () => { const now = new Set(textsOf(screens.at(-1))); return first.filter((t) => now.has(t)).length >= first.length * 0.8; };
  const list = await page.run(clickable, CLICKS);
  for (const s of list) await press(s);
  for (const s of list) { if (returned()) break; await press(s); }
  return { steps: done, screens };
}

/** Counts how the page uses the History API, by what changes in the address, and notes where it goes by itself. */
const HISTORY_HOOK = `(() => { const seen = { path: 0, file: 0, hash: 0, leaves: null }; Object.defineProperty(window, '__pfHistory', { value: seen });
  for (const name of ['pushState', 'replaceState']) { const change = History.prototype[name]; History.prototype[name] = function (...args) {
    const [file, path, hash] = [location.pathname, location.pathname + location.search, location.hash], result = change.apply(this, args);
    if (location.pathname !== file) seen.file++;
    if (location.pathname + location.search !== path) seen.path++; else if (location.hash !== hash) seen.hash++;
    return result; }; }
  window.navigation?.addEventListener('navigate', ({ destination: { url } }) => { if (/^https?:/.test(url) && new URL(url).origin !== location.origin) seen.leaves ??= url; }); })()`;

/** A page of the run that will open `url`. */
const pageOf = (browser, run, url, viewport = run.viewports[0].id) => browser.newPage({ url, viewport: run.viewports.find((v) => v.id === viewport), clock: run.clock, seed: run.randomSeed });
/**
 * The files that a page at `at` asked for, with their addresses at the server of the mock (`home`). `icons` are the
 * addresses of page icons. The browser does not name a kind for the drawing of a <use>, and a frame loads a document
 * like a page.
 */
async function wantedBy(page, at, { home, root, icons }) {
  const { entries } = await page.send('Page.getNavigationHistory'), pages = new Set(entries.map((e) => e.url.split('#')[0]));
  return page.requests.flatMap((r) => {
    const url = r.url.startsWith(at) ? home + r.url.slice(at.length) : r.url, own = url.startsWith(home), file = own ? fileBeside(root, url) : null;
    const sprite = r.type === 'Other' && own && /\.svg$/i.test(new URL(url).pathname) && !icons.has(url), framed = r.type === 'Document' && file && !/\.html?$/i.test(file) && !pages.has(r.url);
    const kind = KINDS[r.type] ?? (sprite || framed ? 'img' : null);
    return kind ? [{ ...r, url, kind, file, sprite }] : [];
  });
}

/**
 * Sends the first form with a password, filled in, and tells whether that asks for another document. A mock may do the
 * login in its own code. Always without the internet, because the form may name a real address.
 */
async function leavesOnLogin(run, server) {
  return withBrowser(async (browser) => {
    const page = await pageOf(browser, run, server.url);
    await page.goto(server.url);
    const before = page.requests.length;
    await page.run(() => {
      const form = [...document.querySelectorAll('input[type=password]')].find(__pf.visible)?.form;
      if (!form) return;
      for (const el of form.querySelectorAll('input')) if (/^(text|password|email|tel|search|number)$/.test(el.type) && !el.value) { el.value = { email: 'a@example.com', tel: '01000000000', number: '1' }[el.type] ?? 'Example-1234'; for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true })); }
      form.noValidate = true;
      const button = [...form.elements].find((el) => el.type === 'submit' && !el.disabled);
      if (button) button.click(); else form.requestSubmit();
    });
    await page.settle();
    return page.requests.slice(before).some((r) => r.type === 'Document');
  });
}

/** Addresses outside that a page asked for and that give no answer at all, as behind a firewall that drops packets. A slow one gets some more time. */
async function silentIn(page, asked) {
  for (const end = Date.now() + SILENT_MS; ;) {
    const silent = (await asked(page)).filter((r) => r.silent && !r.file && r.kind !== 'fetch').map((r) => r.url);
    if (!silent.length || Date.now() >= end) return silent;
    await sleep(250);
  }
}

/** Goes to a place of the mock. One that cannot be entered yet, because of a file that is not there, is judged later. */
async function openAt(page, url, { steps, ready }) {
  if (!steps) { await page.goto(url); return; }
  try { await replay(page, { url, steps, ready }); } catch (e) { if (!(e instanceof PfError)) throw e; }
}
/** The way through the mock from its start screen, and what the page says about itself. */
async function firstTrip(page) {
  await needHangul(page);
  // before the tour, which may follow links and send the form
  const { leaves } = await page.run(() => window.__pfHistory), login = await page.run(() => [...document.querySelectorAll('input[type=password]')].some(__pf.visible));
  const trip = { leaves, login, ...await tour(page) };
  trip.history = await page.run(() => ({ ...window.__pfHistory }));
  trip.found = await page.run(() => ({ canvas: document.querySelectorAll('canvas').length, frames: document.querySelectorAll('iframe, frame, object').length }));
  return { ...trip, errors: [...page.errors], data: '' };
}
// the answer to a worker does not reach the page, so its file counts as received
const isReceived = (r) => (r.status >= 200 && r.status < 300) || Boolean(!r.status && !r.blocked && r.file);
/** The bytes of a file: from beside the mock, because the browser drops its byte order mark and its hash is compared later, or as the browser received them. Null when it has none. */
async function bytesOf(page, { file, id }) {
  if (file) return readFileSync(file);
  const got = await page.send('Network.getResponseBody', { requestId: id }).catch(() => null);
  return got && Buffer.from(got.body, got.base64Encoded ? 'base64' : 'utf8');
}
const isScript = (r) => r.kind === 'fetch' && /\.[cm]?jsx?$/i.test(new URL(r.url).pathname);
/** Writes down one request: { kind, ok }. */
function noteRequest(r, { files, seen }) {
  const ok = isReceived(r), kind = isScript(r) ? 'js' : r.kind;
  if (!seen.get(r.url)?.ok) seen.set(r.url, { kind, ok, blocked: r.blocked });
  if (r.sprite && files.has(r.url)) files.get(r.url).sprite = true;
  return { kind, ok };
}
/** Notes one request and keeps its file. Returns the text of an answer to a data request, which is not kept, else ''. */
async function keepFile(page, r, { files, seen, takesData }) {
  const { kind, ok } = noteRequest(r, { files, seen }), isData = kind === 'fetch';
  if (!ok || files.has(r.url) || (isData && !takesData)) return '';
  const data = await bytesOf(page, r);
  if (isData) return `${data ?? ''}\n`;
  if (data) files.set(r.url, { kind, sprite: r.sprite, data });
  return '';
}

/**
 * Replays the original mock and keeps every file that the browser received. `seen` maps an address to { kind, ok }. The
 * addresses of `dead` are not asked. With `patient` it returns { silent } alone when others give no answer, because they
 * hold the screen back.
 */
async function collect({ run, html, server, place, offline, files, seen, asked, dead, patient }) {
  return withBrowser(async (browser) => {
    const page = await pageOf(browser, run, server.url, place.viewport);
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: HISTORY_HOOK });
    if (dead.length) await page.send('Network.setBlockedURLs', { urls: dead });
    await openAt(page, server.url, place);
    const silent = patient ? await silentIn(page, asked) : [];
    if (silent.length) return { silent };
    const trip = place.steps ? null : await firstTrip(page);
    for (const r of await asked(page)) {
      const found = await keepFile(page, r, { files, seen, takesData: Boolean(trip) });
      if (trip) trip.data += found;
    }
    if (trip) trip.letters = await lettersOf(browser, [html, ...[...files.values()].filter((f) => f.kind === 'js').map((f) => f.data.toString('utf8'))]);
    return trip;
  }, { offline });
}

// ---------- inside a frame, as the comparison shows it ----------

const frameHtml = (html) => `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;overflow:hidden}iframe{display:block;border:0;width:100vw;height:100vh}</style>
<iframe></iframe><script>document.querySelector('iframe').srcdoc = ${jsonText(html)};</script>`;
const stillFrame = (page) => page.run((ms) => window.frames[0].__pf.settle(ms), 5000);

/** One step of a screen plan in the document of the frame, which fills the page, so positions are the same. */
async function frameStep(page, { do: action, selector, value }) {
  const point = async () => {
    for (let left = 20; ; left--) {
      const t = await page.run((s) => window.frames[0].__pf.target(s), selector);
      if (t.x !== undefined) return t;
      if (!left) throw new PfError(`${t.fatal ?? t.reason}: ${selector}`);
      await stillFrame(page);
    }
  };
  const mouse = (type, p, extra = {}) => page.send('Input.dispatchMouseEvent', { type, ...p, ...extra });
  const inFrame = (fn) => page.run(fn, { selector, value });
  if (action === 'click' || action === 'tap' || action === 'hover') {
    const p = await point();
    await mouse('mouseMoved', p);
    if (action !== 'hover') for (const type of ['mousePressed', 'mouseReleased']) await mouse(type, p, { button: 'left', clickCount: 1 });
  } else if (action === 'press') {
    if (selector) { await point(); await inFrame(({ selector: s }) => window.frames[0].document.querySelector(s).focus()); }
    await page.press(value);
  } else if (action === 'fill') {
    await point();
    await inFrame(({ selector: s, value: v }) => {
      const w = window.frames[0], el = w.document.querySelector(s), proto = { textarea: 'HTMLTextAreaElement', select: 'HTMLSelectElement' }[el.localName] ?? 'HTMLInputElement';
      el.focus();
      if (el.isContentEditable) el.textContent = v;
      else Object.getOwnPropertyDescriptor(w[proto].prototype, 'value').set.call(el, el.localName === 'select' ? ([...el.options].find((o) => o.value === v || w.__pf.tidy(o.label) === v)?.value ?? v) : v);
      for (const type of ['input', 'change']) el.dispatchEvent(new w.Event(type, { bubbles: true }));
    });
  } else if (action === 'scroll') {
    await inFrame(({ selector: s, value: v }) => { const d = window.frames[0].document, el = s ? d.querySelector(s) : d.scrollingElement; if (v) el.scrollTo({ top: Number(v), behavior: 'instant' }); else el.scrollIntoView(); });
  } else if (action === 'goto') {
    if (!/^\/?#/.test(value)) throw new PfError(`틀 안에서는 경로로 이동할 수 없음: ${value}`);
    await inFrame(({ value: v }) => { window.frames[0].location.hash = v.slice(v.indexOf('#')); });
  } else await page.step({ do: 'wait', selector: '', value: /^\d+$/.test(value ?? '') ? value : '' });
  await page.settle();
  await stillFrame(page);
}

/** The first console error of a page that is not among `known`, in words, or ''. */
function firstError(page, known = []) {
  const error = page.errors.find((e) => !known.includes(e));
  return error ? `틀 안의 첫 콘솔 오류: ${error.slice(0, 200)}` : '';
}
/** '' when only things that change by themselves differ inside the frame, else what differs. */
async function whyOther(browser, run, page, { alone, place, screen, moving }) {
  const framed = await page.run(readScreen, { frame: true }), own = await pageOf(browser, run, alone, place.viewport);
  try {
    await replay(own, { url: alone, steps: place.steps ?? [], ready: place.ready });
    const explained = () => !differences(screen, framed, moving, { rect: false }).length;
    await watch(own, moving, explained);
    return moving.size > 0 && explained() ? '' : [firstDifference(screen, framed, moving), firstError(page, own.errors)].filter(Boolean).join('. ');
  } finally { await own.close(); }
}
/** '' when the place looks the same inside the frame, else what differs. */
async function lookInFrame(browser, run, { url, alone, place, screen, moving }) {
  const page = await pageOf(browser, run, url, place.viewport), same = async () => !differences(screen, await page.run(readScreen, { frame: true }), moving, { rect: false }).length, steps = place.steps ?? [];
  try {
    await page.goto(url);
    await stillFrame(page);
    for (const s of steps) await frameStep(page, s);
    await leaveMouse(page, steps);
    await stillFrame(page);
    // a last screen that is still being drawn gets a second look
    if (await same() || (await stillFrame(page), await same())) return '';
    return await whyOther(browser, run, page, { alone, place, screen, moving });
  } catch (e) {
    const error = firstError(page);
    if (e instanceof PfError && error) throw new PfError(`${e.message}. ${error}`);
    // a document that replaced the one in the frame cannot be read; any other failure is not a finding about the mock
    if (e instanceof PfError || await page.run(() => { try { return Boolean(window.frames[0].__pf); } catch { return false; } })) throw e;
    throw new PfError('틀 안의 문서가 다른 문서로 바뀜');
  } finally { await page.close(); }
}
/**
 * Whether a place shows the same texts and structure inside about:srcdoc as at the address `alone`: { same, reason }.
 * A difference has to show twice, in two pages.
 */
export async function sameInFrame(browser, run, job) {
  let reason = '';
  for (let i = 0; i < 2; i++) {
    try { reason = await lookInFrame(browser, run, job); if (!reason) return { same: true, reason }; } catch (e) { if (!(e instanceof PfError)) throw e; reason = e.message; }
  }
  return { same: false, reason };
}

// ---------- the examination ----------

/**
 * How the mock moves between its screens. `moves` counts the calls of pushState and replaceState that changed an address.
 * In a file of single-mockup only those count: the code that this program reads there is the runtime, not the mock.
 */
function routingOf({ bundled, history, hashHistory, hashRouting }, moves) {
  if (bundled) return moves.file ? 'history-path' : moves.hash ? 'history-hash' : 'none';
  if (moves.path) return 'history-path';
  if (moves.hash || (history && hashHistory)) return 'history-hash';
  return history ? 'history-path' : hashRouting ? 'hash' : 'none';
}
/** Puts a mark behind a text in the source and checks that it is still there after the screen was left and entered again. */
async function markSurvives(browser, run, html, trip, traced) {
  // a letter may stand in the source as a character reference
  const written = (text) => new RegExp([...text].map((c) => `(?:${[c, ...Object.keys(trip.letters).filter((name) => trip.letters[name] === c)].join('|')})`).join(''), 'g');
  const has = (screen, text) => screen.some((e) => e.text.includes(text));
  const moved = traced.filter((t) => html.match(written(t))?.length === 1 && has(trip.screens[0], t)).map((t) => {
    const gone = trip.screens.findIndex((s) => !has(s, t));
    return { text: t, again: gone < 0 ? -1 : trip.screens.findIndex((s, i) => i > gone && has(s, t)) };
  }).filter((t) => t.again > 0).slice(0, MARK_TRIES);
  for (const { text, again } of moved) {
    const server = await serve({ html: html.replace(written(text), (found) => found + MARK) }), page = await pageOf(browser, run, server.url);
    try {
      await page.goto(server.url);
      const { screens } = await tour(page, trip.steps.slice(0, again));
      if (has(screens.at(-1), text + MARK)) return true;
    } catch (e) { if (!(e instanceof PfError)) throw e; } finally { await page.close(); await server.close(); }
  }
  return moved.length ? false : null;
}

// ---------- the examination ----------
// `x` holds what is known so far. Each step below reads it and adds to it, in the order of examine().

/** The start: the mock, a server for it, and where the steps put what they find. */
function newExam({ run, plan, stdout }, server) {
  const root = dirname(run.input.path), html = documentText(readFileSync(run.input.path)), origin = new URL(server.url).origin, stops = [], limits = [], files = new Map(), seen = new Map();
  const icons = new Set(scanHtml(html).tags.filter((t) => t.name === 'link').map((t) => Object.fromEntries(attributesOf(html.slice(t.start, t.end)).map((a) => [a.name, a.value])))
    .filter((a) => /\bicon\b/i.test(a.rel ?? '') && URL.canParse(a.href, server.url)).map((a) => new URL(a.href, server.url).href));
  return {
    run, plan, stdout, server, root, html, origin, files, seen, stops, limits, start: basename(run.input.path), online: false, dead: [], moving: new Map(),
    states: plan ? plan.screens.flatMap((s) => s.states.map((v) => ({ name: `${s.id}:${v.key}`, viewport: s.viewport, steps: v.steps, ready: v.ready }))) : [],
    stop: (code, message) => stops.push({ code, message }), limit: (code, message) => limits.push({ code, message }),
    asked: (page, at = server.url) => wantedBy(page, at, { home: server.url, root, icons }), fetches: () => [...seen.values()].some((r) => r.kind === 'fetch'),
    /** An address as the user knows it: a file of the mock without the address of the server. */
    short: (url) => { try { return url.startsWith(`${origin}/`) ? decodeURI(url.slice(origin.length + 1)) : url; } catch { return url; } },
  };
}
/** What examine() returns. */
function ended({ report, stops, limits }, page = null, transforms = []) {
  report.verdict = stops.length ? 'unsupported' : limits.length ? 'limited' : 'supported';
  report.limits = [...stops, ...limits];
  return { report, html: stops.length ? null : page, transforms };
}

async function openPlace(x, place) {
  const { run, html, server, files, seen, asked, dead } = x;
  for (let round = 1; ; round++) {
    const trip = await collect({ run, html, server, place, offline: !x.online, files, seen, asked, dead, patient: x.online && round <= ROUNDS });
    if (!trip?.silent) return trip;
    dead.push(...trip.silent);
    x.stdout.write(`응답이 없는 주소를 끊고 다시 열었음: ${trip.silent.join(', ')}\n`);
  }
}
/** Opens a place of the mock and keeps the files it asks for. With the internet when it needs files from there. */
async function gather(x, place) {
  const trip = await openPlace(x, place), { seen } = x;
  if (x.online || trip?.leaves || ![...seen.values()].some((r) => r.blocked && r.kind !== 'fetch')) return trip;
  x.online = true;
  x.stdout.write('인터넷에서 불러오는 파일이 있어 연결한 상태로 다시 열었음\n');
  for (const [url, r] of seen) if (r.blocked) seen.delete(url);
  return openPlace(x, place);
}

/** The first way through the mock, what its source says, and the report without a verdict. */
async function readMock(x) {
  const trip = await gather(x, {}), own = [...x.files].filter(([url, f]) => f.kind === 'js' && url.startsWith(x.origin)).map(([url, f]) => ({ file: decodeURIComponent(new URL(url).pathname.slice(1)), text: f.data.toString('utf8') }));
  const source = readSource(x.html, own, trip.letters), texts = trip.screens.flatMap(textsOf), trace = traceTexts(texts, source, null, plain(trip.data, trip.letters));
  const report = {
    schemaVersion: 1, headCount: source.headCount, routing: routingOf(source, trip.history), editability: trace.editability,
    editabilityEvidence: { samples: trace.samples.length, traced: trace.traced.length, markerSurvivedRerender: null }, scriptKinds: source.scriptKinds, external: [], storage: source.storage,
    titleWrites: source.titleWrites, usesClock: source.usesClock, usesRandom: source.usesRandom, frameBusting: source.busts, csp: source.csp,
    srcdocParity: { start: null, mismatchedStates: [] }, limits: [], verdict: 'supported',
  };
  Object.assign(x, { trip, source, texts, trace, report });
}

/** Links to other HTML files. */
function judgeLinks({ source, server, origin, root, start, report, stop, limit }) {
  const pages = source.pages.filter((ref) => URL.canParse(ref, server.url)).map((ref) => new URL(ref, server.url)).filter((u) => u.origin === origin), itself = (u) => decodeURIComponent(u.pathname) === `/${start}`;
  const others = pages.filter((u) => u.pathname !== '/' && !itself(u)), beside = others.filter((u) => existsSync(join(root, decodeURIComponent(u.pathname))));
  if (beside.length) {
    report.routing = 'multipage';
    stop('multipage', `화면이 여러 HTML 로 나뉨(${[...new Set(beside.map((u) => decodeURIComponent(u.pathname.slice(1))))].slice(0, 5).join(', ')}). 하나의 HTML 로 합친 뒤 다시 실행`);
  } else if (others.length) limit('dead-link', `없는 HTML 로 가는 링크 ${others.length}개. 이 링크 뒤의 화면은 검토하지 못함`);
  if (pages.some(itself)) limit('own-name', `자기 파일 이름(${start})으로 건 링크가 있음. 대조 화면에서는 동작하지만 out/mock.html 을 직접 열면 그 링크는 동작하지 않음`);
}
/** What keeps the mock from being shown by itself, whatever its screens are. */
async function judgeStart({ run, server, html, source, trip, stop }) {
  if (source.headCount > 1) stop('two-heads', `<head> 태그가 ${source.headCount}개. 하나만 남긴 뒤 다시 실행`);
  if (source.busts) stop('frame-busting', '틀 안에서 열리는 것을 막는 코드가 있음(top.location 변경). 그 코드를 뺀 뒤 다시 실행');
  if (trip.leaves) stop('login', `여는 즉시 다른 주소로 이동함(${trip.leaves}). 서버 없이 열리는 mock 이 필요함`);
  else if (trip.login && (source.serverLogin || (/<form\b[^>]*\baction\s*=\s*["']?(?!["'#\s>]|javascript:)/i.test(html) && await leavesOnLogin(run, server)))) stop('login', '첫 화면이 서버 로그인을 요구함. 로그인 없이 열리는 mock 이 필요함');
}
function stopUntraced({ trace, stop, fetches }) {
  if (trace.editability === 'bundled') stop('bundled', '화면 문구가 압축된 코드 묶음 안에 있어 소스를 고칠 수 없음. 압축하지 않은 단일 HTML 이 필요함');
  if (trace.editability === 'opaque') stop('opaque', `화면 문구를 소스에서 찾지 못함(${trace.samples.length}개 가운데 ${trace.traced.length}개 찾음). 압축하거나 변환하지 않은 단일 HTML 이 필요함${fetches() ? '. 실행 중에 데이터로 받는 문구도 HTML 안에 적어야 함' : ''}`);
}

// ---- one HTML without other files, replayed with the network cut off

/** What can be pressed or filled in the page itself, without the menus around it, which stay on every screen. */
const partsOfBody = (page) => page.run(() => [...document.querySelectorAll('a[href], button, input, select, textarea, summary, [role=button], [role=tab], [onclick]')]
  .filter((el) => __pf.visible(el) && !el.closest('header, nav, footer, [role=banner], [role=navigation], [role=contentinfo]')).map((el) => `${__pf.selectorOf(el)} ${__pf.nameOf(el)}`));
/** States of a plan with one screen that show nothing of what the first state offers. The last checks need another screen to go to. */
function statesApart({ checks, plan: { screens } }) {
  const [, first, ...others] = checks;
  return screens.length > 1 || !first?.parts?.length ? [] : others.filter((c) => c.parts && !first.parts.some((p) => c.parts.includes(p))).map((c) => c.place.name);
}
/** Opens a place of the document with its files put in: { place, error, screens, errors, asked, parts }. */
async function checkPlace(x, browser, url, place) {
  const page = await pageOf(browser, x.run, url, place.viewport), check = { place, error: '', screens: [] };
  try {
    if (place.steps) { await replay(page, { url, steps: place.steps, ready: place.ready }); await needHangul(page); check.screens = [await page.run(readScreen, {})]; check.parts = await partsOfBody(page); } else {
      await page.goto(url);
      check.screens = [await page.run(readScreen, {})];
      check.screens = (await tour(page, x.trip.steps)).screens;
    }
  } catch (e) { if (!(e instanceof PfError)) throw e; check.error = e.message; }
  check.errors = [...page.errors];
  check.asked = await x.asked(page, url);
  await page.close();
  return check;
}
/** Puts the files in until no place asks for a new one. */
async function replayAlone(x, browser) {
  for (let round = 1; ; round++) {
    x.built = inlineAssets(x.html, { url: x.server.url, files: x.files, root: x.root });
    x.checks = [];
    const alone = await serve({ html: x.built.html });
    try { for (const place of [{ name: 'start' }, ...x.states]) x.checks.push(await checkPlace(x, browser, alone.url, place)); } finally { await alone.close(); }
    const fresh = x.checks.filter((c) => c.asked.some((r) => !x.seen.has(r.url)));
    if (!fresh.length || round === ROUNDS) return;
    for (const c of fresh) await gather(x, c.place);
  }
}

/** Files that the replay still asks for: they are not in the document. */
const leftOf = ({ checks, seen }) => checks.flatMap((c) => c.asked).filter((r) => r.kind !== 'fetch' && (seen.get(r.url)?.ok ?? true));
const resultOf = (url, r, left) => (r.kind === 'fetch' ? 'blocked' : !r.ok || left.some((l) => l.url === url) ? 'missing' : 'inlined');
const kindByName = (url) => (/\.css$/i.test(url) ? 'css' : /\.[cm]?jsx?$/i.test(url) ? 'js' : 'img');
/** Every address that the mock asked for and what became of it, in report.external. `left` are the files that are still asked for. */
function listExternal(x) {
  const { report, built, checks, seen, files, short } = x, left = leftOf(x);
  const kindOf = (url, kind) => (kind === 'js' && built.transforms.some((t) => t.kind === 'inline-module' && t.ref === short(url)) ? 'module' : kind);
  const add = (kind, ref, result) => { if (!report.external.some((e) => e.ref === ref)) report.external.push({ kind, ref, result }); };
  for (const [url, r] of seen) add(kindOf(url, r.kind), short(url), resultOf(url, r, left));
  for (const url of built.used) add(kindOf(url, files.get(url)?.kind ?? kindByName(url)), short(url), 'inlined');
  for (const l of built.left) add(l.kind, l.ref, 'missing');
  for (const r of checks.flatMap((c) => c.asked)) if (r.kind === 'fetch') add('fetch', short(r.url), 'blocked');
  x.left = left;
}
/** What the later steps see: the screens without the data. One without any text says nothing about the source. */
function judgeWithoutData(x) {
  const cut = x.checks[0].screens.flatMap(textsOf), cutTrace = traceTexts(cut, x.source);
  if (cutTrace.samples.length) Object.assign(x, { texts: cut, trace: cutTrace });
  Object.assign(x.report, { editability: x.trace.editability, editabilityEvidence: { ...x.report.editabilityEvidence, samples: x.trace.samples.length, traced: x.trace.traced.length } });
  stopUntraced(x);
}
/** Where the source names a file, or null. */
function placeOf({ html, files, short }, ref) {
  const all = [['', html], ...[...files].filter(([, f]) => f.kind === 'js' || f.kind === 'css').map(([url, f]) => [`${short(url)} `, f.data.toString('utf8')])];
  const name = ref.split(/[?#]/)[0].split('/').at(-1), [file, text] = all.find(([, t]) => name && t.includes(name)) ?? [];
  return text ? `${file}${lineAt(text, text.indexOf(name))}행` : null;
}

/** Data requests, as patterns that the browser blocks. */
const callsOf = ({ seen, checks, report, short, server, origin }) => [...new Set([...seen.keys(), ...checks.flatMap((c) => c.asked).map((r) => r.url)])].filter((url) => report.external.some((e) => e.kind === 'fetch' && e.ref === short(url)) && url !== server.url)
  .map((url) => (url.startsWith(server.url) ? `*${url.slice(origin.length)}` : url));
async function openMute(x, browser, url) {
  const page = await pageOf(browser, x.run, url), urls = [...callsOf(x), ...x.dead];
  if (urls.length) await page.send('Network.setBlockedURLs', { urls });
  await page.goto(url);
  return page;
}
/** The original and the document with its files put in, both without any answer to a data request: the two servers answer those differently. */
async function lookBothMute(x, browser) {
  const page = await openMute(x, browser, x.server.url), alone = await serve({ html: x.built.html });
  try {
    x.before = { ...await tour(page), errors: page.errors };
    const other = await openMute(x, browser, alone.url), after = x.after = { screens: [], error: '', errors: other.errors };
    try { await tour(other, x.before.steps, async () => { after.screens.push(await other.run(readScreen, {})); }); } catch (e) { if (!(e instanceof PfError)) throw e; after.error = e.message; }
    await other.close();
  } finally { await alone.close(); await page.close(); }
}
const isSame = ({ before, after, moving }, i) => Boolean(after.screens[i]) && !differences(before.screens[i], after.screens[i], moving.get(i)).length;
/** The original once more: what changes there by itself is not a result of putting the files in. */
function findMoving(x) {
  let lost = false;
  return withBrowser(async (other) => {
    const page = await openMute(x, other, x.server.url);
    await tour(page, x.before.steps, async (i) => {
      if (lost || isSame(x, i)) return;
      const found = new Set();
      x.moving.set(i, found);
      for (const at of differences(x.before.screens[i], await watch(page, found, () => found.size > 0 && isSame(x, i)))) found.add(at);
      lost = !isSame(x, i);
    }).catch((e) => { if (!(e instanceof PfError)) throw e; });
  }, { offline: !x.online });
}
const ofServiceWorker = (e) => /\bServiceWorker\b|when fetching the script/.test(e);
/** The first new error in words, or ''. */
function saidOfNew(x) {
  const [error] = x.fresh.filter((e) => !ofServiceWorker(e));
  if (error === undefined) return '';
  const path = /\s(\/\S*\.\w+)(?:[?#]\S*)?$/.exec(error)?.[1], place = path && placeOf(x, x.short(x.origin + path));
  return `새 오류가 생김: ${error}. 이 오류를 내는 파일이나 코드${place ? `(${place})` : ''}를 뺀 뒤 다시 실행`;
}
/** Whether the screens stayed the same when the files were put in, and no new error came. */
async function judgeInlined(x, browser) {
  const { checks: [first], built, left, stop, trip } = x, changed = built.transforms.length > 0;
  Object.assign(x, { before: trip, after: first });
  if (changed && callsOf(x).length && first.screens.length && !left.length) await lookBothMute(x, browser);
  x.fresh = x.after.errors.filter((e) => !x.before.errors.includes(e));
  const newError = saidOfNew(x);
  if (!first.screens.length) stop('inline-changed', `시작 화면을 열지 못함. ${first.error}`);
  else if (left.length) return;
  else if (changed) await judgeScreens(x, newError);
  else if (!x.fetches() && newError) stop('inline-changed', `파일 없이 열면 ${newError}`);
}
async function judgeScreens(x, newError) {
  const { before, after, stop } = x;
  const firstOther = () => before.screens.findIndex((s, i) => !isSame(x, i));
  if (!after.error && !newError && firstOther() >= 0) await findMoving(x);
  const at = after.error ? after.screens.length : firstOther();
  if (at >= 0) stop('inline-changed', `파일을 문서에 넣은 뒤 화면이 달라짐. ${after.error || (at === 0 ? '시작 화면이 다름' : `${at}번째 동작 뒤 화면이 다름`)}${newError && `. ${newError}`}`);
  else if (newError) stop('inline-changed', `파일을 문서에 넣은 뒤 화면은 같지만 ${newError}`);
}

/** Whether the texts of the screens stand in the document with its files put in, and a mark in it lives through a new drawing. */
async function judgeMarks(x, browser) {
  const { run, built, source, trip, report, stop } = x, trace = x.trace = traceTexts(x.texts, source, readSource(built.html, [], trip.letters));
  Object.assign(report, { editability: trace.editability, editabilityEvidence: { ...report.editabilityEvidence, traced: trace.traced.length } });
  if (trace.editability !== 'source') return stop(trace.editability, `파일을 문서에 넣은 뒤 화면 문구를 소스에서 찾지 못함(${trace.samples.length}개 가운데 ${trace.traced.length}개 찾음). 화면을 그리는 코드를 HTML 안에 적은 뒤 다시 실행`);
  let walk = { ...trip, screens: x.checks[0].screens };
  if (x.fetches()) {
    // the way of `trip` was chosen on screens with data
    const alone = await serve({ html: built.html }), page = await pageOf(browser, run, alone.url);
    try { await page.goto(alone.url); walk = { ...trip, ...await tour(page) }; } finally { await page.close(); await alone.close(); }
  }
  const survived = report.editabilityEvidence.markerSurvivedRerender = await markSurvives(browser, run, built.html, walk, trace.traced);
  if (survived !== false) return undefined;
  report.editability = 'opaque';
  return stop('opaque', '소스에 넣은 표시가 화면을 다시 그린 뒤 사라짐. 화면을 그리는 소스가 들어 있는 HTML 이 필요함');
}

/** The same document inside a frame: { parity, mismatches, moving }, `moving` being the names of what changes by itself. */
async function compareInFrame(x, browser) {
  const { run, built, before, checks } = x, alone = await serve({ html: built.html }), framed = await serve({ html: frameHtml(injectShim(built.html, { clock: run.clock, seed: run.randomSeed, file: x.start })) });
  const moving = new Set([...x.moving].flatMap(([i, found]) => before.screens[i].filter((e) => found.has(e.at)).map((e) => e.name))), mismatches = [];
  const inFrame = async (c, screen, found = new Set()) => {
    const result = await sameInFrame(browser, run, { url: framed.url, alone: alone.url, place: c.place, screen, moving: found });
    for (const e of screen) if (found.has(e.at)) moving.add(e.name);
    return { ...result, reason: result.reason && `(${result.reason})` };
  };
  try {
    // a clock on the start screen is reported always, and not only when two replays happen to differ
    const still = await pageOf(browser, run, alone.url), found = new Set();
    await still.goto(alone.url);
    await watch(still, found, () => false, 1500);
    await still.close();
    const parity = await inFrame({ place: {} }, checks[0].screens[0], found);
    if (parity.same) for (const c of checks.slice(1)) { const { same, reason } = await inFrame(c, c.screens[0]); if (!same) mismatches.push({ name: c.place.name, reason }); }
    return { parity, mismatches, moving };
  } finally { await framed.close(); await alone.close(); }
}
async function judgeFrame(x, browser) {
  const { report, source, stop, limit } = x, { parity, mismatches, moving } = await compareInFrame(x, browser), asks = source.checksFrame && !source.bundled;
  report.srcdocParity = { start: parity.same, mismatchedStates: mismatches.map((m) => m.name) };
  if (moving.size) limit('self-changing', `스스로 바뀌는 요소는 화면 비교에서 뺌(${[...moving].slice(0, 5).join(', ')}). 캡처마다 내용이 다를 수 있음`);
  if (!parity.same) {
    report.frameBusting = source.checksFrame;
    stop('srcdoc', `${asks ? '틀 안에서' : '대조 화면의 틀 안에서'} 열면 시작 화면이 달라짐${parity.reason}${source.bundled ? `. ${BUNDLE_AGAIN}` : asks ? '. 틀을 확인하는 코드를 뺀 뒤 다시 실행' : ''}`);
  }
  if (mismatches.length) limit('srcdoc-state', `틀 안에서 다르게 보여 대조 화면을 제한하는 상태: ${mismatches.map((m) => m.name + m.reason).join(', ')}`);
}

function limitScripts({ source: { scriptKinds }, made, limit }) {
  if (scriptKinds.includes('module') || made('inline-module')) limit('module', '모듈 스크립트는 import map 과 data 주소로 바꿔 넣음');
  if (scriptKinds.includes('jsx')) limit('jsx', 'JSX 를 브라우저에서 변환하므로 문법 검사 대신 재생과 콘솔 오류로 확인');
}
/** What the files of the mock limit. */
function limitFiles({ report, built, source, fresh, fetches, limit }) {
  const external = (test) => report.external.filter(test), outside = external((e) => /^https?:/.test(e.ref) && e.result === 'inlined' && e.kind !== 'font'), made = (kind) => built.transforms.some((t) => t.kind === kind);
  const missing = external((e) => e.result === 'missing'), names = (list) => list.map((e) => e.ref).slice(0, 5).join(', ');
  if (report.routing === 'history-path') limit('path-routing', '경로로 화면을 옮김. 대조 화면은 틀 안에서도 같게 보이는 상태만 지원');
  if (outside.length) limit('internet-assets', `인터넷에서 받은 파일 ${outside.length}개를 문서에 넣음`);
  if (external((e) => e.kind === 'font').length || made('drop-font')) limit('web-font', '재생 중 받은 글꼴 조각만 넣음. 새 문구의 글자가 없으면 대체 글꼴로 보임');
  if (missing.length) limit('missing-asset', `받지 못한 파일: ${names(missing)}`);
  limitScripts({ source, made, limit });
  if (fetches()) limit('fetch', `실행 중 데이터를 부르는 요청은 실패한 화면 그대로 둠: ${names(external((e) => e.kind === 'fetch'))}`);
  if (fresh.some(ofServiceWorker)) limit('service-worker', '서비스 워커는 파일 하나로 열면 등록되지 않음. 서비스 워커 없이 보이는 화면으로 진행함');
}
/** What a comparison in two frames cannot show or keep apart. */
function limitFrames({ trip, source, limit }) {
  if (trip.found.canvas || trip.found.frames || source.shadow) limit('closed-content', 'canvas, 안쪽 틀, shadow DOM 의 내부는 캡처만 하고 대조와 내부 변경은 제한함');
  if (source.newWindow) limit('new-window', '새 창으로 여는 쪽은 대조 화면에서 볼 수 없음. 원본과 개선제안본 파일을 직접 열면 됨');
  if (source.storage.includes('cookie') || source.storage.includes('indexedDB')) limit('shared-storage', 'cookie 나 IndexedDB 는 대조 화면에서 분리하지 못함');
  if (source.urlFromLocation.length) limit('url-from-location', `현재 주소로 URL 을 만드는 코드는 틀 안에서 실패할 수 있음: ${source.urlFromLocation.slice(0, 5).join(', ')}`);
}

/** The steps that need one browser without a network. Ends at the first step with a reason to stop. */
async function examineAlone(x, browser) {
  await replayAlone(x, browser);
  listExternal(x);
  if (x.fetches()) judgeWithoutData(x);
  if (x.stops.length) return ended(x);
  if (x.left.length) {
    x.stop('asset-left', `문서에 넣지 못한 파일이 있음(${[...new Set(x.left.map((r) => x.short(r.url)))].slice(0, 5).map((ref) => `${ref}: ${placeOf(x, ref) ?? '이어 붙인 주소'}`).join(', ')}). 이 주소를 나누지 않고 src 속성이나 따옴표 안에 완전하게 적거나, 그 파일을 쓰는 요소를 뺀 뒤 다시 실행`);
  }
  await judgeInlined(x, browser);
  if (x.stops.length) return ended(x);
  const problems = x.checks.slice(1).filter((c) => c.error).map((c) => `${c.place.name} 상태에 들어가지 못함. ${c.error}`);
  if (problems.length) return { problems };
  await judgeMarks(x, browser);
  if (x.stops.length) return ended(x);
  await judgeFrame(x, browser);
  limitFiles(x);
  limitFrames(x);
  return { ...ended(x, x.built.html, x.built.transforms), format: x.run.imageFormat ?? await imageFormat(browser), apart: x.plan ? statesApart(x) : [] };
}

/**
 * Examines the mock of a run. `plan` is the screen plan or null. Returns { report, html, transforms, format }; html is null
 * when the mock is not supported. States of the plan that cannot be entered are returned as { problems } instead.
 */
async function examine({ run, plan, stdout }) {
  const server = await serve({ root: dirname(run.input.path), start: basename(run.input.path) });
  try {
    const x = newExam({ run, plan, stdout }, server);
    await readMock(x);
    judgeLinks(x);
    await judgeStart(x);
    // with data requests the texts of these screens are not those that the later steps see: judged there. But screens
    // that mostly come from packed code are only waiting for the data
    if (!x.fetches() || x.trace.hidden.length > x.trace.traced.length) stopUntraced(x);
    return x.stops.length ? ended(x) : await withBrowser((browser) => examineAlone(x, browser));
  } finally { await server.close(); }
}

/** Whether the files beside the mock are still those that its documents were made from. A file that was missing may be there now. */
function sameFiles(runDir, run) {
  const root = dirname(run.input.path), beside = (list) => list.filter((e) => !/^https?:/.test(e.ref));
  return beside(run.base?.transforms ?? []).filter((t) => !t.kind.startsWith('drop-')).every((t) => { const file = join(root, t.ref); return existsSync(file) && sha256(readFileSync(file)) === t.sha256; })
    && !beside(readJson(join(runDir, 'preflight.json')).external).some((e) => e.result === 'missing' && existsSync(join(root, e.ref)));
}

const RETRIES = 3;
/** The values whose reason is no answer. After RETRIES mended forms of plan and reasons they are only told, so that the run goes on. */
function refusedReasons(path, session, told, stdout) {
  const found = unproven(session, told);
  if (!found.length) return [];
  const form = hashJson([told, session.choices]), refused = session.refused ?? [];
  if (!refused.includes(form)) writeJson(path, { ...session, refused: [...refused, form] });
  if (new Set([...refused, form]).size > RETRIES) {
    stdout.write(`까닭을 받지 않은 채 넘어감: ${found.map((c) => `${c.name || '(이름 없음)'} ${c.selector} ${choiceNames(c)}(${c.why})`).join(' / ')}. 이 값을 확인했다고 말하지 않음\n`);
    return [];
  }
  return [...choiceLines(found, '까닭을 받지 않는 값'), `위 값은 까닭만으로 넘어가지 않음. explore 로 하나씩 골라 봄. 골라 보지 않은 값의 모습은 짐작해 적지 않음. 값이 ${EACH}개를 넘는 고르개는 결과가 없을 값과 대표 값을 골라 보고, 까닭에는 값이 많아 대표 값만 보았다고 적음`,
    `고른 뒤 달라진 모습은 상태로 더하고, coverage.json 의 까닭은 본 대로 고쳐 다시 실행. ${RETRIES}번 고쳐도 남으면 더 막지 않음`];
}

/** Lines about the values that the search did not choose, or chose and left out of the plan, when coverage.json does not speak of them. */
function choiceProblems(runDir, plan, stdout) {
  const path = join(runDir, 'explore.json');
  if (!existsSync(path)) return [];
  const session = readJson(path), done = readRun(runDir).phases.scout.status === 'done', states = plan.screens.flatMap((s) => s.states); // a step that is closed stays closed
  const told = { unpressed: readJson(join(runDir, 'coverage.json')).unpressed.filter((u) => done || filledIn(u.reason)), steps: states.flatMap((x) => x.steps), ends: states.flatMap((x) => x.steps.filter((s) => s.do !== 'wait').slice(-1)) };
  const left = choiceLines(unchosen(session, told)), lost = choiceLines(unkept(session, told), '상태로 남기지 않은 값');
  return [...left, ...(left.length ? ['조사에서 고르지 않은 값이 있음. explore 로 하나씩 골라 보고 달라진 모습을 상태로 더함'] : []),
    ...lost, ...(lost.length ? ['골라 보니 화면이 달라졌는데 어느 상태에도 없는 값이 있음. 상태로 더함. 보이는 것이 다른 값보다 적으면 결과가 없는 화면인지 다시 봄'] : []),
    ...(left.length || lost.length ? ['골라 보니 이미 남긴 상태와 같은 모습이거나 화면이 그대로이면 coverage.json 의 unpressed 에 위 선택자마다 한 줄로 까닭을 적은 뒤 다시 실행. ' + NO_REASON] : []),
    ...(done ? [] : refusedReasons(path, session, told, stdout))];
}

const VERDICTS = { supported: '지원', limited: '제한 지원', unsupported: '지원하지 않음' };

export const commands = {
  preflight: {
    usage: '[--run <실행 폴더>]',
    options: { run: { type: 'string' } },
    async run({ positionals, options, cwd, stdout, stderr }) {
      if (positionals.length) throw new PfError(`모르는 인자: ${positionals.join(' ')}`, 2);
      const runDir = resolveRun({ options, cwd }), run = readRun(runDir);
      assertInputUnchanged(run);
      const planned = existsSync(join(runDir, 'screen-plan.json')), phase = planned ? 'scout' : 'prepare';
      let plan = null;
      if (planned) {
        if (run.phases.prepare.status !== 'done') throw new PfError('화면 조사보다 preflight 가 먼저임. screen-plan.json 없이 먼저 실행', 2);
        for (const name of ['screen-plan', 'coverage']) {
          const problems = validate(name, readJson(join(runDir, `${name}.json`)));
          if (problems.length) { stderr.write(`${name}.json 이 형식에 맞지 않음\n${problems.join('\n')}\n`); return 1; }
        }
        plan = readJson(join(runDir, 'screen-plan.json'));
        const lost = plan.screens.find((s) => !run.viewports.some((v) => v.id === s.viewport));
        if (lost) throw new PfError(`${lost.id} 의 뷰포트가 run.json 에 없음: ${lost.viewport}`);
        const left = choiceProblems(runDir, plan, stdout);
        if (left.length) {
          stderr.write(`${left.join('\n')}\n`);
          return 1;
        }
      }
      const inputs = hashInputs(runDir, [], { input: run.input.sha256, viewports: run.viewports, clock: run.clock, seed: run.randomSeed });
      if (canSkip(runDir, phase, inputs).skip && sameFiles(runDir, run)) { stdout.write('입력과 출력이 그대로라 사전 판정을 건너뜀\n'); return 0; }

      beginPhase(runDir, phase, inputs, { rewrites: planned ? OUTPUTS : [] });
      let result;
      try { result = await examine({ run, plan, stdout }); } catch (e) { failPhase(runDir, phase, e.message); throw e; }
      const { report, html, transforms, problems, format, apart = [] } = result;
      if (problems) {
        // the plan is wrong, not the mock: what the first examination wrote stays
        failPhase(runDir, phase, `들어가지 못한 상태 ${problems.length}개`);
        stderr.write(`${problems.join('\n')}\n`);
        return 1;
      }
      writeJson(join(runDir, 'preflight.json'), report);
      for (const l of report.limits) (report.verdict === 'unsupported' ? stderr : stdout).write(`${l.message}\n`);
      const states = plan ? plan.screens.flatMap((s) => s.states).length : 0;
      if (plan && html !== null) stdout.write(`화면 계획의 상태 ${states}개를 모두 재생함\n`);
      stdout.write(`판정: ${VERDICTS[report.verdict]}\n`);
      if (apart.length) stdout.write(`첫 상태의 본문이 하나도 남지 않는 상태: ${apart.join(', ')}. 다른 화면이면 새 화면 번호로 나눈 뒤 다시 실행. 화면이 하나뿐이면 마감이 다시 그린 뒤의 표시를 확인하지 못함\n`);
      if (html === null) {
        for (const f of OUTPUTS.slice(1)) removeFile(join(runDir, f));
        updateRun(runDir, (r) => { r.base = null; });
        failPhase(runDir, phase, report.limits.map((l) => l.code).join(', '));
        return 1;
      }
      const bytes = transforms.length ? Buffer.from(html) : readFileSync(run.input.path);
      assertInputUnchanged(run);
      for (const f of OUTPUTS.slice(1)) writeFileAtomic(join(runDir, f), bytes);
      updateRun(runDir, (r) => { Object.assign(r, { base: { sha256: sha256(bytes), byteIdentical: !transforms.length, transforms }, imageFormat: format }); });
      recordMetrics(runDir, phase, { files: transforms.length, bytes: bytes.length, states: plan ? states : 1 });
      finishPhase(runDir, phase, [...(planned ? ['screen-plan.json', 'coverage.json'] : []), ...OUTPUTS]);
      return 0;
    },
  },
};
