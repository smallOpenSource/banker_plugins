// browser-adapter.mjs: pages for exploring and capturing a mock. Adds to cdp.mjs what a mock needs: every key, mobile
// and touch, a clean storage per page, a fixed clock and random numbers, waiting until the screen is still, and no
// outside network.
//   const browser = await openBrowser();
//   try { const page = await browser.newPage({ url, viewport, clock, seed }); await page.goto(url); await page.step({ do: 'click', selector }); }
//   finally { await browser.close(); }
import { existsSync } from 'node:fs';
import { launch, sleep } from '../cdp.mjs';
import { PfError, sha256 } from './run-state.mjs';
import { removeTree } from '../remove-tree.mjs';

const WAIT_MS = 5000, SHOT_MS = 120000, MAX_WAIT_MS = 20000, QUIT_MS = 10000, REMOVE_MS = 30000;
/** How much longer than a wait inside the page its answer may take. A slow computer answers late, which says nothing about the page. */
const LATE_MS = 30000;
const DEAD_PROXY = 'http://127.0.0.1:9'; // nothing answers there
// A mouse and no touch screen, whatever this PC has. A page with touch gets its own values, see newPage.
const MOUSE_ONLY = '--blink-settings=maxTouchPoints=0,availablePointerTypes=4,primaryPointerType=4,availableHoverTypes=2,primaryHoverType=2';

// ---------- in the page ----------

/**
 * Names of the browser that code of this program uses in a page. A mock may declare the same names for its own things
 * (class Node, an icon called Map), so `scoped` gives the code the values from before the mock ran.
 */
const NATIVE = ['CSS', 'CSSStyleSheet', 'Element', 'Event', 'HTMLInputElement', 'JSON', 'Map', 'Math', 'MutationObserver', 'Node', 'Number', 'Object', 'Promise', 'Reflect', 'Set', 'String',
  'URL', 'Uint8Array', 'getComputedStyle', 'getSelection', 'parseFloat', 'performance'];
const scoped = (code) => `(({ ${NATIVE.join(', ')} }) => ${code})(window.__pf?.native ?? window)`;

/**
 * Runs before every script of the page and leaves window.__pf. Sent to the browser as text, so it may use nothing
 * from this file. While __pf.hold(true) is on, timers and resize events of the page wait, so a message that would
 * disappear stays until the picture is taken.
 */
function pageTools({ now, seed, names }) {
  const native = Object.fromEntries(names.map((name) => [name, window[name]]));
  const [scrollLeft, scrollTop] = ['scrollX', 'scrollY'].map((key) => Object.getOwnPropertyDescriptor(window, key).get.bind(window));
  const real = { setTimeout: window.setTimeout.bind(window), performance: performance.now.bind(performance) };
  const pause = (ms) => new Promise((r) => real.setTimeout(r, ms));

  if (now !== null) {
    const RealDate = Date, fixedNow = () => now;
    window.Date = new Proxy(RealDate, {
      construct: (target, args, self) => Reflect.construct(target, args.length ? args : [now], self),
      apply: () => new RealDate(now).toString(),
      get: (target, key) => (key === 'now' ? fixedNow : Reflect.get(target, key)),
    });
    RealDate.prototype.constructor = window.Date;
    const Format = Intl.DateTimeFormat.prototype, format = Object.getOwnPropertyDescriptor(Format, 'format').get, formatToParts = Format.formatToParts;
    Object.defineProperty(Format, 'format', { get() { const own = format.call(this); return (date = now) => own(date); } });
    Format.formatToParts = function (date = now) { return formatToParts.call(this, date); };
    if (window.Temporal) {
      const { Now, Instant } = window.Temporal, zoned = (zone = Now.timeZoneId()) => Instant.fromEpochMilliseconds(now).toZonedDateTimeISO(zone);
      Object.assign(Now, { instant: () => Instant.fromEpochMilliseconds(now), zonedDateTimeISO: zoned, plainDateTimeISO: (zone) => zoned(zone).toPlainDateTime(),
        plainDateISO: (zone) => zoned(zone).toPlainDate(), plainTimeISO: (zone) => zoned(zone).toPlainTime() });
    }
  }
  if (seed !== null) {
    let state = seed;
    const random = () => {
      state = (state + 0x6D2B79F5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    Math.random = random;
    Crypto.prototype.getRandomValues = (array) => {
      const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
      for (let i = 0; i < bytes.length; i++) bytes[i] = random() * 256;
      return array;
    };
    Crypto.prototype.randomUUID = () => '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (+c ^ ((random() * 16) >> (+c / 4))).toString(16));
  }

  let held = null;
  for (const name of ['setTimeout', 'setInterval', 'requestAnimationFrame', 'requestIdleCallback']) {
    const start = window[name];
    if (start) window[name] = (fn, ...rest) => start.call(window, typeof fn !== 'function' ? fn : (...args) => { if (held) held.set(fn, args); else fn.apply(window, args); }, ...rest);
  }
  // What a worker says first and the answer to a request often belong to the first screen, and on a busy PC they come late.
  // Some never come, and some pages ask again and again. The page gets a moment to show an answer. What is left of the
  // wait for each goes down by the time that settle() counts.
  const awaited = new Map(), AWAIT_MS = 2000, SHOW_MS = 150;
  const isAwaiting = (ms) => { for (const [key, left] of awaited) if (left > ms) awaited.set(key, left - ms); else awaited.delete(key); return awaited.size > 0; };
  const awaitFor = (key) => { awaited.set(key, AWAIT_MS); };
  const answered = (key) => { if (awaited.has(key)) awaited.set(key, SHOW_MS); };
  if (window.Worker) window.Worker = new Proxy(window.Worker, { construct(target, args, self) {
    const worker = Reflect.construct(target, args, self);
    awaitFor(worker);
    for (const type of ['message', 'error']) worker.addEventListener(type, () => answered(worker), { once: true });
    return worker;
  } });
  if (window.fetch) window.fetch = new Proxy(window.fetch, { apply(target, self, args) {
    const key = {};
    awaitFor(key);
    // the page gets this promise, so a failure that it does not look after is still an error of the page
    return Reflect.apply(target, self, args).finally(() => answered(key));
  } });
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    awaitFor(this);
    this.addEventListener('loadend', () => answered(this), { once: true });
    return send.apply(this, args);
  };
  for (const from of [window, window.visualViewport]) from.addEventListener('resize', (e) => { if (held) e.stopImmediatePropagation(); }, true);

  /** A property of an element. In a form, el.children is the field with name="children" when there is one. */
  const prop = (el, key) => Object.getOwnPropertyDescriptor(Object.hasOwn(Element.prototype, key) ? Element.prototype : Node.prototype, key).get.call(el);

  const visible = (el) => {
    const r = el.getBoundingClientRect();
    return r.width * r.height > 1 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  };

  const single = (selector) => { try { return document.querySelectorAll(selector).length === 1; } catch { return false; } };
  /**
   * A selector that finds this element only: its own id or attribute, else the way from the nearest parent that has one.
   * Callers that ask for many elements of a page that stays as it is pass one `known` map, or the time grows with the
   * square of the number of elements.
   */
  function selectorOf(el, known = new Map()) {
    if (!known.has(el)) known.set(el, buildSelector(el, known));
    return known.get(el);
  }
  /** ':nth-of-type(n)' of each child, or '' for the only one of its tag. */
  function placesOf(parent) {
    const byTag = new Map(), places = new Map();
    for (const c of prop(parent, 'children')) { if (!byTag.has(c.localName)) byTag.set(c.localName, []); byTag.get(c.localName).push(c); }
    for (const same of byTag.values()) same.forEach((c, i) => places.set(c, same.length > 1 ? `:nth-of-type(${i + 1})` : ''));
    return places;
  }
  function buildSelector(el, known) {
    const tag = CSS.escape(el.localName);
    if (el === document.documentElement || el === document.body) return tag;
    const id = el.getAttribute('id'), own = id ? [`#${CSS.escape(id)}`] : [];
    for (const { name, value } of prop(el, 'attributes')) {
      if ((/^data-(?!mx)/.test(name) || ['name', 'aria-label', 'href'].includes(name)) && value && value.length <= 80 && !/[\x00-\x1f]/.test(value)) own.push(`${tag}[${CSS.escape(name)}="${value.replace(/["\\]/g, '\\$&')}"]`);
    }
    const found = own.find(single);
    if (found) return found;
    const parent = prop(el, 'parentElement');
    if (!parent) return tag;
    if (!known.has(prop(parent, 'children'))) known.set(prop(parent, 'children'), placesOf(parent));
    return `${selectorOf(parent, known)} > ${tag}${known.get(prop(parent, 'children')).get(el)}`;
  }

  const INPUT_ROLES = { button: 'button', submit: 'button', reset: 'button', image: 'button', checkbox: 'checkbox', radio: 'radio', range: 'slider', number: 'spinbutton', search: 'searchbox' };
  const TAG_ROLES = { button: 'button', textarea: 'textbox', option: 'option', nav: 'navigation', main: 'main', ul: 'list', ol: 'list', li: 'listitem', table: 'table', tr: 'row',
    td: 'cell', th: 'columnheader', img: 'img', form: 'form', dialog: 'dialog', summary: 'button', header: 'banner', footer: 'contentinfo', aside: 'complementary', progress: 'progressbar' };
  function roleOf(el) {
    const role = el.getAttribute('role');
    if (role) return role.trim().split(/\s+/)[0];
    const tag = el.localName;
    if (tag === 'a') return el.hasAttribute('href') ? 'link' : null;
    if (tag === 'input') return INPUT_ROLES[el.type] ?? (el.type === 'hidden' ? null : 'textbox');
    if (tag === 'select') return el.multiple || el.size > 1 ? 'listbox' : 'combobox';
    if (/^h[1-6]$/.test(tag)) return 'heading';
    return TAG_ROLES[tag] ?? null;
  }
  const tidy = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
  function nameOf(el) {
    const by = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).map((id) => id && document.getElementById(id)?.textContent).join(' ');
    return [by, el.getAttribute('aria-label'), [...(el.localName === 'form' ? [] : el.labels ?? [])].map((l) => l.textContent).join(' '), el.getAttribute('alt'),
      /^(button|submit|reset)$/.test(el.type) && el.localName === 'input' ? el.value : '', /^(input|select|textarea)$/.test(el.localName) ? '' : prop(el, 'textContent'),
      el.getAttribute('placeholder'), el.getAttribute('title')].map(tidy).find(Boolean)?.slice(0, 80) ?? '';
  }

  // A field that was a password field once stays one when the page shows its value, and its values stay secret in
  // other fields, whether they were typed, came with the page or were set by a script.
  const passwords = new Set(), secrets = new Set();
  const remember = (el) => { passwords.add(el); if (el.value) secrets.add(el.value); };
  window.addEventListener('input', (e) => { if (e.target.type === 'password') remember(e.target); }, true);
  new MutationObserver((list) => {
    for (const { type, target: el, oldValue, addedNodes } of list) {
      if (type === 'attributes') { if (el.localName === 'input' && (el.type === 'password' || /^password$/i.test(oldValue ?? ''))) remember(el); continue; }
      for (const n of addedNodes) {
        if (n.nodeType !== Node.ELEMENT_NODE) continue;
        for (const field of [n, ...n.querySelectorAll('input')]) if (field.localName === 'input' && field.type === 'password') remember(field);
      }
    }
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['type'], attributeOldValue: true });
  const isPassword = (el) => /^(input|select|textarea)$/.test(el.localName) && (el.type === 'password' || passwords.has(el) || /password/.test(el.autocomplete));
  /** The value of a form field. A password is marked, and the Node side turns it into a hash before anything is kept. */
  function valueOf(el) {
    if (!/^(input|select|textarea)$/.test(el.localName)) return null;
    const secret = isPassword(el) || secrets.has(el.value) || [...passwords].some((p) => p.value === el.value);
    return secret && el.value ? { secret: el.value } : el.value;
  }
  /** Every password that this document holds or has held. */
  const secretsNow = () => [...secrets, ...[...passwords, ...document.querySelectorAll('input')].filter(isPassword).map((el) => el.value)].filter(Boolean);

  function endAnimations() {
    for (const a of document.getAnimations()) {
      try {
        if (a.timeline !== document.timeline || a.playState === 'finished') continue;
        if (Number.isFinite(a.effect.getComputedTiming().endTime)) a.finish(); else { a.pause(); a.currentTime = 0; }
      } catch { /* an animation that cannot be ended stays as it is */ }
    }
  }
  /** Whether the document, its fonts and all its images are there. A lazy image is asked for first. */
  function isLoaded() {
    const images = [...document.images];
    for (const i of images) if (i.loading === 'lazy') i.loading = 'eager';
    return document.readyState === 'complete' && document.fonts.status === 'loaded' && images.every((i) => i.complete);
  }
  /**
   * Waits for the page, its fonts and images, ends animations, and waits until nothing changes. Gives '' then, and after
   * `maxMs` by the clock on the wall, whatever has been counted, what it still waited for: the page may not be complete.
   * A page that gets no processor changes nothing either: its timers and the answers to it wait too. So of the time
   * between two looks no more counts than what passes between them on an idle PC.
   */
  async function settle(maxMs) {
    const began = real.performance(), end = began + maxMs;
    let rest = 0, waited = 0, looked = began, open;
    const watch = new MutationObserver(() => { rest = 0; });
    watch.observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
    let fonts = false;
    document.fonts.ready.then(() => { fonts = true; });
    try {
      do {
        endAnimations();
        const now = real.performance(), counted = Math.min(now - looked, 30);
        looked = now;
        rest += counted;
        waited += counted;
        const awaiting = isAwaiting(counted) && waited < AWAIT_MS;
        if (!isLoaded() || !fonts) open = '그림이나 글꼴을 아직 불러오는 중';
        else if (awaiting) open = '요청한 답을 아직 기다리는 중';
        else open = rest < 150 ? '화면이 계속 바뀌고 있거나 PC 가 바쁨' : '';
        if (!open) return '';
        await pause(25);
      } while (real.performance() < end);
      return open;
    } finally { watch.disconnect(); }
  }

  /** Where to click an element, or why it cannot be used. */
  function target(selector) {
    let all;
    try { all = document.querySelectorAll(selector); } catch { return { fatal: '잘못된 선택자' }; }
    if (all.length !== 1) return { reason: all.length ? `선택자에 맞는 요소가 ${all.length}개` : '선택자에 맞는 요소가 없음', many: all.length > 1 };
    const el = all[0];
    if (!visible(el)) return { reason: '보이지 않는 요소' };
    if (el.matches(':disabled')) return { reason: '사용할 수 없는 요소' };
    const at = () => { const r = [...el.getClientRects()].find((q) => q.width * q.height > 0) ?? el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; };
    let p, top;
    const free = () => { p = at(); top = document.elementFromPoint(p.x, p.y); return top && (el.contains(top) || top.closest('label')?.control === el); };
    if (free()) return p;
    // outside the window or a scrolling box, or under a bar that keeps its place: scroll like a person does
    for (const inline of ['nearest', 'center']) {
      el.scrollIntoView({ block: 'center', inline, behavior: 'instant' });
      if (free()) return p;
    }
    return { reason: top ? `다른 요소에 가려짐: ${selectorOf(top)}` : '화면 밖의 요소' };
  }

  Object.defineProperty(window, '__pf', { value: {
    visible, selectorOf, roleOf, nameOf, valueOf, isPassword, secretsNow, prop, settle, target, tidy, native, scrolled: () => ({ x: scrollLeft(), y: scrollTop() }),
    hideCaret() {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync('*{caret-color:transparent!important}');
      if (!document.adoptedStyleSheets.some((s) => s.cssRules[0]?.cssText === sheet.cssRules[0].cssText)) document.adoptedStyleSheets.push(sheet);
    },
    hold(on) {
      if (on) { held ??= new Map(); return; }
      const waiting = held;
      held = null;
      for (const [fn, args] of waiting ?? []) real.setTimeout(() => fn.apply(window, args), 0);
    },
  } });
}

// ---------- keys ----------

const NAMED = { Tab: 9, Enter: 13, Escape: 27, ' ': 32, PageUp: 33, PageDown: 34, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Insert: 45, Delete: 46, Backspace: 8 };
const MODIFIERS = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };

/** The key events of 'Tab', 'Escape', 'Space', 'F2', 'a', 'Shift+Tab' or 'Control+k'. */
export function keyEvent(value) {
  const parts = value === '+' ? ['+'] : value.split('+'), key = parts.at(-1) === 'Space' ? ' ' : parts.at(-1);
  const wrong = parts.slice(0, -1).find((m) => !Object.hasOwn(MODIFIERS, m));
  const f = /^F([1-9]|1[0-2])$/.exec(key);
  if (wrong !== undefined || !(Object.hasOwn(NAMED, key) || f || [...key].length === 1)) throw new PfError(`처리하지 않는 키 이름: ${value}`);
  const modifiers = parts.slice(0, -1).reduce((sum, m) => sum | MODIFIERS[m], 0);
  const letter = /^[a-z]$/i.test(key), digit = /^\d$/.test(key);
  const code = key === ' ' ? 'Space' : letter ? `Key${key.toUpperCase()}` : digit ? `Digit${key}` : Object.hasOwn(NAMED, key) || f ? key : '';
  const vk = NAMED[key] ?? (f ? 111 + Number(f[1]) : letter || digit ? key.toUpperCase().charCodeAt(0) : 0);
  const text = modifiers & ~MODIFIERS.Shift ? undefined : key === 'Enter' ? '\r' : [...key].length === 1 ? key : undefined;
  return { key, code, windowsVirtualKeyCode: vk, modifiers, text };
}

// ---------- pages ----------

const DESKTOP = { w: 1440, h: 900, dpr: 2, mobile: false, touch: false };
const LOCAL = /^(data|blob|about|chrome-error):/;

/** What a step does, for messages. A typed value is left out because it may be a password. */
export const stepText = (s) => [s.do, s.selector, s.do === 'fill' ? '' : s.value].filter(Boolean).join(' ');

/** Removes a folder that a closed browser used. Windows keeps it locked until the last process of the browser is gone. */
export function removeProfile(dir, ms = REMOVE_MS) {
  for (const end = Date.now() + ms; ;) {
    try { removeTree(dir); } catch { /* locked, retry */ }
    if (!existsSync(dir)) return;
    if (Date.now() >= end) { process.stderr.write(`브라우저의 임시 폴더를 지우지 못함: ${dir}\n`); return; }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
  }
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** Starts a browser. `offline: false` lets pages reach the internet; only the asset collection of preflight needs it. */
export async function openBrowser({ offline = true } = {}) {
  const pages = new Map();
  const onEvent = (method, params, sessionId) => pages.get(sessionId)?.(method, params);
  // Pages are stopped one request at a time below. The dead proxy also stops what those events do not show: new
  // windows, web sockets, workers, frames of their own process. See newPage for addresses of this PC.
  const b = await launch({ onEvent, extraArgs: [MOUSE_ONLY, ...(offline ? [`--proxy-server=${DEAD_PROXY}`] : [])] });
  // The normal end. After a signal or an exit cdp.mjs ends the browser and removes its profile.
  // A browser that ends by itself lets go of its profile. One that is killed leaves processes that hold it for a while.
  const ended = async (ms) => { for (const end = Date.now() + ms; alive(b.pid) && Date.now() < end;) await sleep(25); };
  const quit = async () => {
    await b.send('Browser.close', {}, undefined, QUIT_MS).catch(() => { /* it is gone, or is killed below */ });
    await ended(QUIT_MS);
    b.close();
    await ended(1000); // a killed one keeps its number until Node has collected it
    removeProfile(b.profile);
  };
  let closing = null;
  const close = () => (closing ??= quit());

  /**
   * A page with storage of its own. clock: { startAt, timezone } and seed (a string) are fixed when given. url is the
   * address that goto will open. The browser does not send addresses of this PC to a proxy by itself; with url it does,
   * for every address but this one, so new windows, web sockets and workers cannot reach other services of the PC.
   */
  async function newPage({ url: home = null, viewport = DESKTOP, clock = null, seed = null } = {}) {
    const { browserContextId } = await b.send('Target.createBrowserContext', offline && home ? { proxyServer: DEAD_PROXY, proxyBypassList: `<-loopback>;${new URL(home).host}` } : {});
    // chrome-headless-shell refuses what a tab in front may do. Without this a copy button says that it failed.
    await b.send('Browser.setPermission', { permission: { name: 'clipboard-write' }, setting: 'granted', browserContextId });
    // chrome-headless-shell has its mouse at 0, 0 of the screen: in a window there, what lies in the corner of the page
    // is hovered from the start, before any step.
    const { targetId } = await b.send('Target.createTarget', { url: 'about:blank', browserContextId, left: 10, top: 10 });
    const { sessionId } = await b.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params = {}, ms) => b.send(method, params, sessionId, ms);
    const seen = { errors: [], dialogs: [], windows: [], requests: [] };
    const secrets = new Set();
    let origin = '', loading = false, mouse = { x: 0, y: 0 };
    const short = (text) => String(text).replaceAll(origin || '\0', '');
    /**
     * The text with each password that the page has held as a hash. A long password, or one with a sign in it, is found
     * anywhere, also as JSON writes it. A short one is found only as a whole word, or as a whole part of an address.
     */
    const hide = (text) => {
      if (!secrets.size) return text;
      const hash = (s) => `sha256:${sha256(s)}`, plain = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
      const anywhere = [...secrets].filter((s) => s.length >= 6 || /[^\p{L}\p{N}%+_-]/u.test(s)).sort((a, b) => b.length - a.length);
      const rest = anywhere.reduce((t, s) => t.replaceAll(s, hash(s)).replaceAll(JSON.stringify(s).slice(1, -1), hash(s)), text);
      const word = (w) => { const s = [plain(w), plain(w.replaceAll('+', ' '))].find((x) => secrets.has(x)); return s === undefined ? w : hash(s); };
      return rest.replace(/[^\s/?#&=;]+/g, word).replace(/[\p{L}\p{N}%+_-]+/gu, word);
    };
    const quiet = (promise) => promise.catch(() => { /* the page went away */ });

    const recordOf = (id) => seen.requests.find((r) => r.id === id), sayError = (text) => seen.errors.push(short(text));
    const onAnswer = ({ requestId, response }) => { const record = recordOf(requestId); if (record) Object.assign(record, { silent: false, status: response?.status ?? record.status }); };
    const events = {
      'Fetch.requestPaused': ({ request: { url }, requestId, networkId, resourceType: type }) => {
        const own = LOCAL.test(url) || !offline || new URL(url).origin === origin, record = recordOf(networkId);
        if (own) { quiet(send('Fetch.continueRequest', { requestId })); return; }
        if (record) Object.assign(record, { blocked: true, silent: false }); else seen.requests.push({ id: networkId ?? '', url, type, status: 0, blocked: true, silent: false });
        // an aborted navigation keeps the page that was left; any other reason would replace it by an error page
        quiet(send('Fetch.failRequest', { requestId, errorReason: type === 'Document' ? 'Aborted' : 'BlockedByClient' }));
      },
      'Network.requestWillBeSent': ({ request: { url }, requestId: id, type }) => { if (!LOCAL.test(url) && !recordOf(id)) seen.requests.push({ id, url, type, status: 0, blocked: false, silent: true }); },
      'Network.responseReceived': onAnswer,
      'Network.loadingFailed': onAnswer,
      'Page.javascriptDialogOpening': ({ type, message, defaultPrompt }) => {
        seen.dialogs.push({ type, message });
        quiet(send('Page.handleJavaScriptDialog', { accept: true, promptText: defaultPrompt }));
      },
      'Page.windowOpen': ({ url }) => { seen.windows.push(short(url)); },
      'Page.frameStartedLoading': ({ frameId }) => { if (frameId === targetId) loading = true; },
      'Page.frameStoppedLoading': ({ frameId }) => { if (frameId === targetId) loading = false; },
      'Runtime.exceptionThrown': ({ exceptionDetails: d }) => { sayError(d.exception?.description?.split('\n')[0] ?? d.text); },
      'Runtime.consoleAPICalled': ({ type, args }) => { if (type === 'error') sayError(args.map((a) => a.value ?? a.description ?? '').join(' ')); },
      'Log.entryAdded': ({ entry: { level, text, url = '' } }) => {
        const outside = /^https?:/.test(url) && new URL(url).origin !== origin;
        if (level === 'error' && !(offline && outside)) sayError(`${text} ${url}`.trim());
      },
    };
    pages.set(sessionId, (method, p) => events[method]?.(p));

    for (const domain of ['Page', 'Runtime', 'Log', 'Network']) await send(`${domain}.enable`);
    await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await b.send('Browser.setDownloadBehavior', { behavior: 'deny', browserContextId });
    await send('Emulation.setDeviceMetricsOverride', { width: viewport.w, height: viewport.h, deviceScaleFactor: viewport.dpr, mobile: viewport.mobile });
    if (viewport.touch) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }] });
    if (clock) await send('Emulation.setTimezoneOverride', { timezoneId: clock.timezone });
    const tools = { now: clock ? Date.parse(clock.startAt) : null, seed: seed === null ? null : parseInt(sha256(seed).slice(0, 8), 16), names: NATIVE };
    await send('Page.addScriptToEvaluateOnNewDocument', { source: scoped(`(${pageTools})(${JSON.stringify(tools)})`) });

    async function evaluate(expression, ms) {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, ms);
      if (r.exceptionDetails) throw new Error(short(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text));
      return r.result.value;
    }
    /** Runs a function of this program in the page with one JSON argument. */
    const run = (fn, arg = null, ms) => evaluate(scoped(`(${fn})(${JSON.stringify(arg)})`), ms);

    /** Waits until the screen is still. False when it was not within that time: `page.unrest` says why. */
    async function settle(maxMs = WAIT_MS) {
      const end = Date.now() + maxMs;
      for (;;) {
        let open = null;
        try {
          await run(() => __pf.hideCaret());
          const now = await run(async (ms) => ({ open: await __pf.settle(ms), held: __pf.secretsNow() }), Math.max(1, end - Date.now()), maxMs + LATE_MS);
          open = now.open;
          for (const s of now.held) secrets.add(s); // the next step may leave the document and put them into the address
        } catch (e) {
          // the document was replaced while waiting: wait for the new one
          if (/\bthe browser\b/.test(e.message)) throw e; // it broke down, which says nothing about the page
          if (Date.now() >= end) throw new PfError(`화면을 열지 못함: ${short(e.message)}`);
        }
        const over = Date.now() >= end;
        if (over || (open !== null && !loading)) {
          page.unrest = open === null || loading ? '새 문서를 아직 여는 중' : open;
          return !page.unrest;
        }
        await sleep(25);
      }
    }

    /**
     * Opens an address. Windows sometimes gives the browser a port that is still in use, and the connection is not made.
     * Nothing has run in the page then, so it is tried again and the traces of the attempt are dropped.
     */
    async function navigate(url) {
      const before = Object.values(seen).map((list) => list.length);
      for (let left = 5; ; left--) {
        const { errorText } = await send('Page.navigate', { url });
        if (!errorText) return;
        if (!left || !/ERR_(ADDRESS_IN_USE|CONNECTION_REFUSED)/.test(errorText)) throw new PfError(`화면을 열지 못함: ${errorText}`);
        await sleep(200);
        Object.values(seen).forEach((list, i) => { list.length = before[i]; });
      }
    }

    /** The point of an element once it can be used. Waits for one that is still being drawn. */
    async function find(selector) {
      for (const end = Date.now() + WAIT_MS; ;) {
        let t;
        try { t = await run((s) => __pf.target(s), selector); } catch (e) { t = { reason: e.message }; }
        if (t.x !== undefined) return t;
        if (t.fatal || Date.now() >= end) throw new PfError(`${t.fatal ?? t.reason}: ${selector}`);
        await sleep(100);
      }
    }
    const mouseEvent = (type, p, extra = {}) => send('Input.dispatchMouseEvent', { type, ...p, ...extra });
    async function hover(selector) { mouse = await find(selector); await mouseEvent('mouseMoved', mouse); }
    async function click(selector) {
      await hover(selector);
      for (const type of ['mousePressed', 'mouseReleased']) await mouseEvent(type, mouse, { button: 'left', clickCount: 1 });
    }

    async function press(value) {
      const e = keyEvent(value);
      await send('Input.dispatchKeyEvent', { type: e.text === undefined ? 'rawKeyDown' : 'keyDown', ...e });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...e, text: undefined });
    }

    async function fill(selector, value) {
      await find(selector);
      const how = await run(({ selector: s, value: v }) => {
        const el = document.querySelector(s), tag = el.localName;
        if (v && tag === 'input' && /^(number|range|date|time|datetime-local|month|week|color)$/.test(el.type)) {
          const trial = document.createElement('input');
          trial.type = el.type === 'range' ? 'number' : el.type; // a slider takes the nearest value it has
          trial.value = v;
          if (el.type === 'color' ? trial.value !== v.toLowerCase() : !trial.value) return '입력란이 받지 않는 값';
        }
        el.focus();
        if (el.isContentEditable) { getSelection().selectAllChildren(el); return 'type'; }
        if (tag === 'select') {
          const option = [...el.options].find((o) => o.value === v) ?? [...el.options].find((o) => __pf.tidy(o.label) === v);
          if (!option) return `선택 목록에 없는 값: ${v}`;
          el.value = option.value;
        } else if (tag !== 'input' && tag !== 'textarea') return '입력할 수 없는 요소';
        else if (el.readOnly) return '읽기 전용 요소';
        else if (/^(checkbox|radio|button|submit|reset|file|image)$/.test(el.type)) return '글을 입력할 수 없는 요소';
        else if (!/^(date|time|datetime-local|month|week|color|range)$/.test(el.type)) { el.select(); return 'type'; }
        else Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
        for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true }));
        return 'done';
      }, { selector, value });
      if (how === 'type') { if (value) await send('Input.insertText', { text: value }); else await press('Delete'); }
      else if (how !== 'done') throw new PfError(`${how}: ${selector}`);
    }

    const steps = {
      goto: async ({ value }) => {
        let url;
        try { url = new URL(value, home); } catch { throw new PfError(`잘못된 주소: ${value}`); }
        if (url.origin !== origin) throw new PfError(`mock 밖의 주소로는 이동할 수 없음: ${value}`);
        await navigate(url.href);
      },
      click: ({ selector }) => click(selector),
      tap: async ({ selector }) => {
        if (!viewport.touch) { await click(selector); return; }
        const p = await find(selector);
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
        await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await sleep(50); // the browser makes the click from the touch by itself
      },
      hover: ({ selector }) => hover(selector),
      fill: ({ selector, value }) => fill(selector, value),
      press: async ({ selector, value }) => {
        keyEvent(value);
        if (selector) { await find(selector); await run((s) => document.querySelector(s).focus(), selector); }
        await press(value);
      },
      scroll: async ({ selector, value }) => {
        const top = value ? Number(value) : null;
        if (top !== null && !(Number.isFinite(top) && top >= 0)) throw new PfError(`scroll 의 값은 0 이상의 숫자: ${value}`);
        if (!selector && top === null) throw new PfError('scroll 에는 선택자나 값이 필요함');
        const ok = await run(({ s, y }) => {
          const el = s ? document.querySelector(s) : document.scrollingElement;
          if (!el) return false;
          if (y === null) el.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' }); else el.scrollTo({ top: y, behavior: 'instant' });
          return true;
        }, { s: selector ?? '', y: top });
        if (!ok) throw new PfError(`선택자에 맞는 요소가 없음: ${selector}`);
      },
      wait: async ({ selector, value }) => {
        const ms = value ? Number(value) : 0;
        if (!(Number.isFinite(ms) && ms >= 0 && ms <= MAX_WAIT_MS)) throw new PfError(`wait 의 값은 0~${MAX_WAIT_MS} 사이의 밀리초: ${value}`);
        await sleep(ms);
        if (selector) await page.waitFor(selector);
      },
    };

    const page = {
      ...seen, unrest: '', run, send, settle, click, press, hover, hide,
      /** Takes the mouse out of the window, so that nothing looks as under it. */
      async leave() { await mouseEvent('mouseMoved', { x: -1, y: -1 }); return settle(); },
      /** Opens the mock. Requests to any other address are blocked from here on. */
      async goto(url) {
        origin = new URL(url).origin;
        home = url; // a file of single-mockup may stand in a folder, see static-server.mjs
        await navigate(url);
        return settle();
      },
      /** Does one step of a screen plan and waits until the screen is still. */
      async step(s) {
        if (!Object.hasOwn(steps, s.do)) throw new PfError(`모르는 동작: ${s.do}`);
        await steps[s.do](s);
        return settle();
      },
      async waitFor(selector) {
        for (const end = Date.now() + WAIT_MS; ;) {
          const ok = await run((s) => { try { return [...document.querySelectorAll(s)].some(__pf.visible); } catch { return null; } }, selector).catch(() => false);
          if (ok) return;
          if (ok === null) throw new PfError(`잘못된 선택자: ${selector}`);
          if (Date.now() >= end) throw new PfError(`준비를 나타내는 요소가 보이지 않음: ${selector}`);
          await sleep(100);
        }
      },
      hold: (on) => run((v) => __pf.hold(v), on),
      /** Picture bytes of an area given in CSS pixels from the top left of the document. */
      async shot({ format = 'png', clip }) {
        const r = await send('Page.captureScreenshot', { format, ...(format === 'webp' ? { quality: 100 } : {}), captureBeyondViewport: true, clip: { x: clip.x, y: clip.y, width: clip.w, height: clip.h, scale: 1 } }, SHOT_MS);
        return Buffer.from(r.data, 'base64');
      },
      async close() {
        pages.delete(sessionId);
        await quiet(b.send('Target.disposeBrowserContext', { browserContextId }));
      },
    };
    return page;
  }

  return { newPage, close, pid: b.pid, profile: b.profile };
}

/** The reason for the user when the browser itself did not start or broke down; any other error as it is. Outside a login on the screen, as over SSH, Chrome on macOS breaks down when it closes a window. */
export function browserReason(e, platform = process.platform) {
  const said = /browser did not start|the browser (?:exited|did not run|pipe broke)/.test(e?.message ?? '');
  if (!said || e instanceof PfError) return e;
  const mac = platform === 'darwin' && /exited \(SIG/.test(e.message) ? ' macOS 의 Chrome 은 화면에 로그인하지 않은 연결(SSH 등)에서 창을 닫을 때 죽는다. 화면에 로그인한 터미널에서 실행하거나, CHROME 에 chrome-headless-shell 실행 파일을 지정한다.' : '';
  return new PfError(`브라우저가 뜨지 않았거나 도중에 죽음: ${e.message}.${mac || ' 다시 실행해도 같으면 CHROME 에 다른 브라우저의 실행 파일을 지정한다.'}`, 2);
}

/** Runs `work(browser)` and closes the browser whatever happens. */
export async function withBrowser(work, options) {
  let browser = null;
  try {
    browser = await openBrowser(options);
    return await work(browser);
  } catch (e) { throw browserReason(e); } finally { await browser?.close(); }
}
