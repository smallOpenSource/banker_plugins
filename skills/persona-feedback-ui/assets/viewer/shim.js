// shim.js: runs before the scripts of a document shown inside mirror.html or reviews.html (iframe srcdoc). html-inject.mjs
// puts it in and fills the settings. It gives the document
//   - storage of its own, so two documents never share saved values or touch those of the reader. It stays while the frame
//     loads the document again; a viewer that starts over sets pfStorage of the frame to null
//   - pushState and replaceState that work: about:srcdoc may change only the part after #
//   - links that stay inside the document. A file of single-mockup opens its own pages in the frame
//   - a clock that starts at startAt and the same random numbers for the same seed, when they are given
// After every pushState and replaceState the window gets the event pf-route. An address that the frame cannot open gives
// pf-blocked with detail { address, link }; link is false for pushState and replaceState. window.__PF_SHIM is true.
(function (settings) {
  'use strict';
  const embedded = location.protocol === 'about:';
  /** Whether this is a file of single-mockup. Its runtime takes the addresses of its own pages; it runs after this code. */
  const paged = () => Boolean(document.getElementById('mock-config'));

  const frame = embedded ? window.frameElement : null, saved = frame ? (frame.pfStorage ??= {}) : {};
  const makeStorage = (name) => {
    const data = Object.create(Storage.prototype), keys = () => Object.keys(data), kept = (saved[name] ??= {});
    const put = (key, value) => { kept[key] = String(value); Object.defineProperty(data, key, { value: kept[key], writable: true, enumerable: true, configurable: true }); };
    const drop = (key) => { delete kept[key]; return delete data[key]; };
    for (const [key, value] of Object.entries(kept)) put(key, value);
    const methods = {
      getItem: (key) => (Object.hasOwn(data, String(key)) ? data[String(key)] : null),
      setItem: (key, value) => { put(String(key), value); },
      removeItem: (key) => { drop(String(key)); },
      clear: () => { for (const key of keys()) drop(key); },
      key: (n) => keys()[n] ?? null,
    };
    return new Proxy(data, {
      get: (target, key) => (key === 'length' ? keys().length : Object.hasOwn(methods, key) ? methods[key] : Reflect.get(target, key)),
      set: (target, key, value) => { put(key, value); return true; },
      deleteProperty: (target, key) => drop(key),
    });
  };
  for (const name of ['localStorage', 'sessionStorage']) {
    const storage = makeStorage(name);
    Object.defineProperty(window, name, { configurable: true, enumerable: true, get: () => storage });
  }

  /** The address as if the document lay beside the page around it. */
  function tellBlocked(address, link) {
    try { window.dispatchEvent(new CustomEvent('pf-blocked', { detail: { address: new URL(address, new URL('.', document.baseURI)).href, link } })); } catch { /* not an address */ }
  }
  /** Tells of the address `page` of a pushState or replaceState in the document at `here` when the frame cannot open it. */
  function tellUnopened(page, here) {
    if (paged() && page === here) return; // what its runtime makes of an address with other values
    const [file, ...values] = page.split('?'), own = file === 'about:srcdoc' || names.includes(plain(file.replace(/^\.?\//, '')));
    if (!own || values.length) tellBlocked(own ? `?${values.join('?')}` : page, false);
  }
  for (const name of ['pushState', 'replaceState']) {
    const change = history[name].bind(history);
    history[name] = (state, title, url) => {
      const text = url === undefined || url === null ? '' : String(url), hash = text.indexOf('#'), here = location.href.split('#')[0];
      change(state, title, embedded && text ? `${here}${hash < 0 ? '' : text.slice(hash)}` : url);
      window.dispatchEvent(new Event('pf-route'));
      if (embedded) tellUnopened(text.split('#')[0], here);
    };
  }

  // Names of this document in its own addresses. Inside about:srcdoc location.pathname is 'srcdoc' and location.origin 'null'.
  const names = ['', 'srcdoc', 'nullsrcdoc', ...(settings.file ? [settings.file] : [])];
  const plain = (text) => { try { return decodeURIComponent(text); } catch { return text; } };
  // A link resolves against the address of the page around this document, so following it would replace the document.
  const onLink = (event) => {
    if (event.defaultPrevented) return;
    const link = event.composedPath().find((n) => (n.localName === 'a' || n.localName === 'area') && n.hasAttribute('href'));
    if (!link) return;
    const href = link.getAttribute('href').trim(), outside = /^([a-z][a-z\d+.-]*:|\/\/)/i.test(href);
    if (outside ? !/^(https?:|\/\/)/i.test(href) || !/^(|_self|_parent|_top)$/i.test(link.getAttribute('target') ?? '') : paged()) return;
    event.preventDefault();
    const own = /^(?:\.?\/)?([^#/]*)(#.*)$/.exec(href);
    if (own && names.includes(plain(own[1]))) location.hash = own[2];
    else if (!names.includes(plain(href.replace(/^\.?\//, '')))) tellBlocked(href, true);
  };
  // added again at every click, so that it comes after the listeners of the document
  if (embedded) window.addEventListener('click', () => { window.removeEventListener('click', onLink); window.addEventListener('click', onLink); }, true);

  // The same for location.href = '#/x', for a form with an address, and for a link whose click the document stopped on its way.
  const onNavigate = (event) => {
    const url = event.destination.url, [page, ...hash] = url.split('#');
    if (event.destination.sameDocument || !event.cancelable || !/^(https?|file):/.test(url) || (paged() && event.defaultPrevented)) return;
    event.preventDefault();
    const own = ['.', '/', ...names.map(encodeURIComponent)].some((name) => plain(new URL(name, document.baseURI).href.split('#')[0]) === plain(page));
    if (!own) tellBlocked(url, true); else if (hash.length) location.hash = hash.join('#');
  };
  const listen = () => { window.navigation.removeEventListener('navigate', onNavigate); window.navigation.addEventListener('navigate', onNavigate); };
  if (embedded && window.navigation) {
    listen();
    // the runtime of single-mockup listens too and has to be first: what it stops is a move to a page of its own
    document.addEventListener('DOMContentLoaded', () => { if (paged()) listen(); });
  }

  if (settings.startAt) {
    const RealDate = Date, start = Date.parse(settings.startAt), opened = Date.now(), now = () => start + RealDate.now() - opened;
    window.Date = new Proxy(RealDate, {
      construct: (target, args, self) => Reflect.construct(target, args.length ? args : [now()], self),
      apply: () => new RealDate(now()).toString(),
      get: (target, key) => (key === 'now' ? now : Reflect.get(target, key)),
    });
    RealDate.prototype.constructor = window.Date;
    // the same as in the captures: without an argument these read the clock of the computer
    const Format = Intl.DateTimeFormat.prototype, format = Object.getOwnPropertyDescriptor(Format, 'format').get, formatToParts = Format.formatToParts;
    Object.defineProperty(Format, 'format', { get() { const own = format.call(this); return (date = now()) => own(date); } });
    Format.formatToParts = function (date = now()) { return formatToParts.call(this, date); };
    if (window.Temporal) {
      const { Now, Instant } = window.Temporal, zoned = (zone = Now.timeZoneId()) => Instant.fromEpochMilliseconds(now()).toZonedDateTimeISO(zone);
      Object.assign(Now, { instant: () => Instant.fromEpochMilliseconds(now()), zonedDateTimeISO: zoned, plainDateTimeISO: (zone) => zoned(zone).toPlainDateTime(),
        plainDateISO: (zone) => zoned(zone).toPlainDate(), plainTimeISO: (zone) => zoned(zone).toPlainTime() });
    }
  }
  if (Number.isInteger(settings.seed)) {
    let state = settings.seed;
    // the same numbers as in the captures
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
  window.__PF_SHIM = true;
})('@@SETTINGS@@');
