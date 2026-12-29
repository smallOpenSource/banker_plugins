// reviews.js: one page that holds the five documents and shows one at a time. A document is unpacked and put into its
// frame when it is first chosen, and keeps its state after that. #data holds { documents: [{ id, name, file, notice?,
// pieces }], pieces }: the text of a document is its pieces one after the other, each stored once as base64 of gzip.
// Nothing here needs a file beside this one. #<id> in the address opens a document, #<id>:<place> a place in it.
(() => {
  'use strict';
  // a page of a single-mockup file that opens in a window or a frame of its own has the address of this file
  if (/[?&]__mp=/.test(location.search)) {
    document.body.textContent = '이 쪽은 이 파일에서 볼 수 없습니다. 새 창으로 열렸으면 창을 닫고 보던 화면으로 돌아가십시오.';
    return;
  }
  const $ = (id) => document.getElementById(id);
  const { documents, pieces } = JSON.parse($('data').textContent), stage = $('stage'), menu = $('menu'), list = $('list');
  let current = null;

  // ---------- the menu ----------

  const buttons = documents.map((d) => {
    const li = document.createElement('li'), b = document.createElement('button');
    b.type = 'button';
    b.textContent = d.name;
    b.addEventListener('click', () => { setMenu(false); show(d); });
    li.append(b);
    list.append(li);
    return b;
  });
  function setMenu(open) {
    list.hidden = $('shield').hidden = !open;
    menu.setAttribute('aria-expanded', String(open));
    (open ? buttons[documents.indexOf(current)] : menu).focus();
  }
  menu.addEventListener('click', () => setMenu(list.hidden));
  menu.addEventListener('keydown', (e) => { if (/^Arrow(Up|Down)$/.test(e.key)) { e.preventDefault(); setMenu(true); } });
  list.addEventListener('keydown', (e) => {
    const n = buttons.length, i = buttons.indexOf(document.activeElement), to = { ArrowDown: i + 1, ArrowUp: i - 1 + n, Home: 0, End: n - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); buttons[to % n].focus(); }
    else if (e.key === 'Escape') setMenu(false);
    else if (e.key === 'Tab') { e.preventDefault(); setMenu(false); }
  });
  document.addEventListener('mousedown', (e) => { if (!list.hidden && !list.contains(e.target) && !menu.contains(e.target)) { e.preventDefault(); setMenu(false); } });

  // ---------- the documents ----------

  const unpacked = [];
  const piece = (n) => (unpacked[n] ??= new Response(new Blob([Uint8Array.from(atob(pieces[n]), (c) => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'))).text());

  /** Goes to a place in a document. Going there again scrolls back to it. */
  function goTo(d, hash) {
    const { contentWindow: w, contentDocument: page } = d.frame;
    if (w.location.hash !== hash) { w.location.hash = hash; return; }
    try { page.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView(); } catch { /* not the name of an element */ }
  }
  const asked = new WeakMap();
  /** Gives the links of a document addresses in this file, so that a new tab or a copied address does not look for a file beside it. */
  function keepInside(d) {
    for (const link of d.frame.contentDocument.querySelectorAll('a[href]')) {
      const href = link.getAttribute('href'), [, file, hash = ''] = /^(?:\.\/)?([^#]*)(#.*)?$/.exec(href), to = file ? documents.find((x) => x.file === file) : hash && d;
      if (!to) continue;
      asked.set(link, href);
      link.setAttribute('href', `${location.href.split('#')[0]}#${to.id}${hash && `:${hash.slice(1)}`}`);
    }
  }
  /** Links between the documents, and to a place in the same one, which a browser would look for in this page. */
  function onLink(event, d) {
    const link = event.target.closest?.('a[href]');
    if (!link || event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const [, file, hash = ''] = /^(?:\.\/)?([^#]*)(#.*)?$/.exec(asked.get(link) ?? link.getAttribute('href')), to = file ? documents.find((x) => x.file === file) : d;
    if (!to) return;
    event.preventDefault();
    if (to !== d) show(to, hash); else if (hash) goTo(d, hash);
  }
  /** Whether the frame of `d` holds what this page cannot read, and says so. A file of single-mockup has its pages at
   *  about:srcdoc?..., and Firefox shows an error page there without a load event. */
  function isAway(d) {
    const away = !d.frame.contentDocument;
    if (away || d.state === 'away') { d.state = away ? 'away' : ''; if (current === d) tell(); }
    return away;
  }
  async function load(d, hash) {
    d.state = '문서를 여는 중';
    d.frame = document.createElement('iframe');
    d.frame.title = d.name;
    stage.append(d.frame);
    try {
      const html = (await Promise.all(d.pieces.map(piece))).join('');
      await new Promise((done) => {
        d.frame.addEventListener('load', () => {
          const w = d.frame.contentWindow;
          if (isAway(d) || !w.location.href.startsWith('about:srcdoc')) return;
          w.addEventListener('pagehide', () => setTimeout(isAway, 0, d));
          done();
        });
        d.frame.srcdoc = html;
      });
      // the two screens handle their own links, see shim.js
      if (!d.frame.contentWindow.__PF_SHIM) { d.frame.contentDocument.addEventListener('click', (e) => onLink(e, d)); keepInside(d); }
      d.state = '';
      if (hash) goTo(d, hash);
      if (current === d) d.frame.focus();
    } catch (error) {
      d.state = 'failed';
      console.error(error);
    }
    tell();
  }
  const PROBLEMS = {
    failed: '이 문서를 열지 못했습니다. 파일을 다시 받거나 브라우저를 최신판으로 올린 뒤 여십시오.',
    away: '누른 곳이 여는 화면을 이 브라우저에서는 여기에 보일 수 없습니다. 화면을 옮겨 보려면 이 파일을 Chrome, Edge, Safari 로 여십시오.',
  };
  function tell() {
    const note = $('note'), { state } = current, problem = PROBLEMS[state];
    note.hidden = !state;
    note.className = problem ? 'failed' : '';
    note.textContent = problem ?? state;
    if (state === 'away') note.append(Object.assign(document.createElement('button'), { type: 'button', textContent: '처음부터 다시 열기', onclick: openAgain }));
  }
  function openAgain() {
    current.frame.remove();
    current.frame = null;
    show(current);
  }
  function show(d, hash = '') {
    current = d;
    if (!d.frame) load(d, hash);
    else if (hash && !d.state) goTo(d, hash);
    for (const x of documents) x.frame?.classList.toggle('away', x !== d);
    buttons.forEach((b, i) => { if (documents[i] === d) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
    $('current').textContent = d.name;
    $('notice').hidden = !d.notice;
    $('notice').textContent = d.notice ?? '';
    document.title = `검토 모음 - ${d.name}`;
    if (location.hash !== `#${d.id}`) history.replaceState(null, '', `#${d.id}`);
    d.frame.focus();
    tell();
  }
  /** The document and the place of the address. The first document, from its start, when the address names none. */
  function fromAddress() {
    const [, id, place = ''] = /^#([\w-]+)(?::(.+))?$/.exec(location.hash) ?? [], d = documents.find((x) => x.id === id);
    return d ? [d, place && `#${place}`] : [documents[0], ''];
  }
  addEventListener('hashchange', () => { const [d, place] = fromAddress(); if (d !== current || place) show(d, place); });
  show(...fromAddress());
})();
