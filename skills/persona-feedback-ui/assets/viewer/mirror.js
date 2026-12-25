// mirror.js: the current screen (left) and the improved one (right) in two frames. What the reader does in one frame is
// repeated in the other, and the magnifier marks what looks different. The elements of both documents are matched by
// their place in the page, and by their words where that place differs; elements marked data-mx="add" exist on the
// right only, data-mx="wrap" is looked through.
// #data holds { left, right, viewport: { w, h }, limits, unseen, routes: [{ route, title, open }], clock,
// changes: [{ item, sel, kind, text }] }.
(() => {
  'use strict';
  // a page of a single-mockup file that opens in a window or a frame of its own has the address of this file
  if (/[?&]__mp=/.test(location.search)) {
    document.body.textContent = '이 쪽은 대조 화면에서는 볼 수 없습니다. 원본(mock.html)이나 개선제안본(modify.html)을 직접 열어 보십시오.';
    return;
  }
  const $ = (id) => document.getElementById(id);
  const DATA = JSON.parse($('data').textContent), { viewport: VIEW, changes: CHANGES } = DATA;
  const MAX_AREAS = 80;

  const makeSide = (name) => {
    const column = $(`column-${name}`), find = (s) => column.querySelector(s);
    return { html: DATA[name].replace(/^\uFEFF/, ''), view: find('.view'), sizer: find('.sizer'), frame: find('iframe'), layer: find('.layer'), scale: 1 };
  };
  const left = makeSide('left'), right = makeSide('right'), SIDES = [left, right];
  left.other = right;
  right.other = left;
  const docOf = (side) => side.frame.contentDocument, windowOf = (side) => side.frame.contentWindow;

  let sync = true, repeating = false, zoom = 'fit';

  // ---------- size ----------

  function layout() {
    for (const side of SIDES) {
      const w = side.view.clientWidth, h = side.view.clientHeight;
      if (!w || !h) continue;
      const scale = zoom === 'fit' ? Math.min(1, w / VIEW.w, h / VIEW.h) : Number(zoom), height = Math.max(VIEW.h, Math.floor(h / scale));
      side.scale = scale;
      side.view.style.overflow = zoom === 'fit' ? 'hidden' : 'auto';
      Object.assign(side.sizer.style, { width: `${Math.floor(VIEW.w * scale)}px`, height: `${Math.floor(height * scale)}px` });
      Object.assign(side.frame.style, { width: `${VIEW.w}px`, height: `${height}px`, transform: `scale(${scale})` });
    }
    compareSoon();
  }
  for (const side of SIDES) new ResizeObserver(layout).observe(side.view);
  const zooms = [...document.querySelectorAll('[data-zoom]')];
  for (const button of zooms) button.addEventListener('click', () => {
    zoom = button.dataset.zoom;
    for (const b of zooms) b.setAttribute('aria-pressed', String(b === button));
    layout();
  });

  // ---------- notice and mark ----------

  let noticeTimer = 0;
  function tell(text, time = 3200) {
    $('notice').textContent = text;
    $('notice').hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { $('notice').hidden = true; }, time);
  }
  function mark(side, rect) {
    if (!rect.width && !rect.height) return;
    const dot = document.createElement('div'), inside = (v, max) => Math.min(Math.max(v * side.scale, 8), max - 8);
    dot.className = 'mark';
    dot.style.left = `${inside(rect.left + rect.width / 2, side.sizer.clientWidth)}px`;
    dot.style.top = `${inside(rect.top + rect.height / 2, side.sizer.clientHeight)}px`;
    side.layer.append(dot);
    setTimeout(() => dot.remove(), 1150);
  }

  // ---------- the same element on the other side ----------

  const isWrap = (el) => el.getAttribute('data-mx') === 'wrap', isAdd = (el) => el.getAttribute('data-mx') === 'add';
  const inAdd = (el) => Boolean(el.closest('[data-mx="add"]'));
  /** Children and parent as the other side has them: without added elements, and through wrappers. */
  const childrenOf = (el) => [...el.children].flatMap((c) => (isAdd(c) ? [] : isWrap(c) ? childrenOf(c) : [c]));
  function parentOf(el) {
    let p = el.parentElement;
    while (p && isWrap(p)) p = p.parentElement;
    return p;
  }
  const tidy = (text) => (text ?? '').replace(/\s+/g, ' ').trim();
  /** The words of an element as the other side has them: without those of added elements. */
  const wordsOf = (node) => (node.nodeType === 3 ? node.data : node.nodeType === 1 && !isAdd(node) ? [...node.childNodes].map(wordsOf).join('') : '');
  /** Compared without spaces, because an added element leaves the space beside it. */
  const nameOf = (el) => (el.querySelector('[data-mx="add"]') ? wordsOf(el) : el.textContent).replace(/\s+/g, '') || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('name') || '';

  const ACTIVE = 'button, a, input, select, textarea, summary, [role=button], [role=switch], [role=checkbox], [role=radio], [role=tab], [role=menuitem]', CONTROLS = `${ACTIVE}, [tabindex]`;

  /** The one of `theirs` that belongs to `el`, one of `mine`; all have the same parent and tag. The other side may have
   *  removed or moved some and changed the words of others. Null when that leaves a doubt. */
  function partner(el, mine, theirs) {
    if (mine.length === 1 && theirs.length === 1) return theirs[0];
    const kind = (x) => x.getAttribute('class');
    if (mine.length === theirs.length) {
      // the same place, unless the words or the class of one with other words are now in another place
      const changed = mine.map((x, i) => [x, theirs[i]]).filter(([x, y]) => nameOf(x) !== nameOf(y));
      const moved = (key) => { const old = new Set(changed.map(([x]) => key(x))); return changed.some(([x, y]) => key(y) && key(y) !== key(x) && old.has(key(y))); };
      if (!moved(nameOf) && !moved(kind)) return theirs[mine.indexOf(el)];
    }
    const name = nameOf(el), [here, there] = [mine, theirs].map((list) => (name ? list.filter((x) => nameOf(x) === name) : []));
    // of several with the same words one may be gone or renamed, and then nothing tells which
    if (there.length) return here.length === there.length ? there[here.indexOf(el)] : null;
    /** The ones whose words the other side does not have. */
    const rest = (list, others) => {
      const count = new Map();
      for (const n of others.map(nameOf)) count.set(n, (count.get(n) ?? 0) + 1);
      return list.filter((x) => { const n = nameOf(x), left = count.get(n) ?? 0; count.set(n, left - 1); return !n || left <= 0; });
    };
    const a = rest(mine, theirs), b = rest(theirs, mine);
    const same = (list) => list.filter((x) => kind(x) === kind(el));
    if (same(a).length === same(b).length) return same(b)[same(a).indexOf(el)];
    return a.length === b.length ? b[a.indexOf(el)] : null;
  }
  const isTextField = (el) => el.localName === 'textarea' || (el.localName === 'input' && /^(text|search|email|url|tel|password)$/.test(el.type));
  /** The same tag, or two text fields with the same id: a field of one line may have become one of several. */
  const alike = (a, b) => a.localName === b.localName || Boolean(a.id && a.id === b.id && isTextField(a) && isTextField(b));
  /** Goes up from `el` to an element with an id, to `from` or to the root, and down the same way on the other side. */
  function byPlace(el, doc, from = null, to = null) {
    const steps = [];
    let top = el;
    for (let p; top !== from && !top.id && (p = parentOf(top)); top = p) steps.unshift([top, childrenOf(p).filter((x) => x.localName === top.localName)]);
    let found = top === from ? to : top.id ? doc.getElementById(top.id) : doc.documentElement;
    for (const [step, mine] of steps) found = found && partner(step, mine, childrenOf(found).filter((x) => x.localName === step.localName));
    return found && alike(found, el) ? found : null;
  }
  /** By the words alone, when both documents have them equally often. */
  function byName(el, doc) {
    const name = nameOf(el), named = (d) => [...d.getElementsByTagName(el.localName)].filter((x) => !inAdd(x) && nameOf(x) === name);
    if (!name) return null;
    const here = named(el.ownerDocument), there = named(doc);
    return here.length === there.length ? there[here.indexOf(el)] : null;
  }
  function twinOf(el, doc) {
    let control = el.closest(CONTROLS);
    while (control && isWrap(control)) control = control.parentElement.closest(CONTROLS);
    if (!control) return byPlace(el, doc) ?? byName(el, doc);
    // a control in this place with other words may be another one, and its own twin may have moved
    const placed = byPlace(control, doc), twin = placed && (control.id || nameOf(placed) === nameOf(control)) ? placed : byName(control, doc) ?? placed;
    if (el === control || !twin) return twin;
    // a button whose icon or words are gone is still that button; an area that only takes the focus is not its content
    return byPlace(el, doc, control, twin) ?? (control.matches(ACTIVE) ? twin : byName(el, doc));
  }

  /** The element that the other side can have: null for an added control, else the closest one that was not added. */
  function known(el) {
    const added = [];
    for (let n = el; n; n = n.parentElement) if (isAdd(n)) added.push(n);
    const outer = added.at(-1);
    if (outer) {
      const control = el.closest(CONTROLS);
      if (control && outer.contains(control)) return null;
      el = outer.parentElement;
    }
    while (el && isWrap(el)) el = el.parentElement;
    return el;
  }

  // ---------- repeating what the reader does ----------

  const EVENTS = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'input', 'change', 'keydown', 'keyup', 'submit', 'cancel', 'focusin', 'focusout'];
  function setValue(el, value) {
    const w = el.ownerDocument.defaultView, proto = { textarea: w.HTMLTextAreaElement, select: w.HTMLSelectElement }[el.localName] ?? w.HTMLInputElement;
    if (el instanceof proto) Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, value); else el.value = value;
  }
  function send(event, from, to) {
    const w = to.ownerDocument.defaultView, { type } = event, plain = { bubbles: true, cancelable: event.cancelable, composed: true, view: w };
    if (/^(mouse|pointer)|click$/.test(type)) {
      const a = from.getBoundingClientRect(), b = to.getBoundingClientRect(), part = (v, start, size) => (size ? (v - start) / size : 0.5);
      const keys = Object.fromEntries(['button', 'buttons', 'detail', 'ctrlKey', 'shiftKey', 'altKey', 'metaKey', 'pointerId', 'pointerType', 'isPrimary'].map((k) => [k, event[k]]));
      to.dispatchEvent(new w[/^pointer/.test(type) ? 'PointerEvent' : 'MouseEvent'](type, { ...plain, ...keys, clientX: b.left + part(event.clientX, a.left, a.width) * b.width, clientY: b.top + part(event.clientY, a.top, a.height) * b.height }));
    } else if (/^key/.test(type)) {
      const keys = Object.fromEntries(['key', 'code', 'keyCode', 'location', 'repeat', 'isComposing', 'ctrlKey', 'shiftKey', 'altKey', 'metaKey'].map((k) => [k, event[k]]));
      to.dispatchEvent(new w.KeyboardEvent(type, { ...plain, ...keys }));
    } else if (type === 'input' || type === 'change') {
      if (from.isContentEditable) to.textContent = from.textContent; else setValue(to, from.value);
      to.dispatchEvent(new w.Event(type, plain));
    } else if (type === 'submit') to.requestSubmit();
    else if (type === 'cancel') { if (to.dispatchEvent(new w.Event(type, { cancelable: true })) && to.open) to.close(); }
    else {
      // the real focus stays where the reader types
      to.dispatchEvent(new w.FocusEvent(type === 'focusin' ? 'focus' : 'blur', { view: w }));
      to.dispatchEvent(new w.FocusEvent(type, plain));
    }
  }
  function repeat(side, event) {
    if (repeating && event.type === 'submit') side.other.entered = null; // both documents send the form by themselves
    if (!sync || repeating || !event.isTrusted) return;
    const { target: from, type } = event, to = side.other, click = /click$/.test(type);
    if (from.nodeType !== 1 || !to.loaded) return;
    // Enter in a form without a button is the only thing that sends a form on one side alone: a repeated click or
    // program does it on both, however long the document takes
    if (type === 'submit' && (event.submitter || side.entered !== from)) return;
    if (!/^(input|change|focus)/.test(type)) side.entered = type === 'keydown' && event.key === 'Enter' ? from.form : null;
    // the browser clicks the control of a label by itself, and that click is repeated
    const label = click && from.closest('label');
    if (label && label.control && !label.control.disabled && !from.closest('a, button, input, select, textarea')) return;
    // a click changes these
    if ((type === 'input' || type === 'change') && /^(checkbox|radio|file)$/.test(from.type)) return;
    if (type === 'cancel' && from.localName !== 'dialog') return;
    const source = known(from), twin = source && twinOf(source, docOf(to));
    if (!twin) {
      if (click || type === 'input') tell(source ? '반대쪽 화면에서 같은 요소를 찾지 못했습니다' : '개선 화면에만 있는 요소라 현재 화면에서는 움직이지 않습니다');
      return;
    }
    const rect = twin.getBoundingClientRect(), route = routeOf(to);
    repeating = true;
    try {
      send(event, source, twin);
      if (document.activeElement === to.frame) windowOf(side).focus(); // the other document moved the focus to itself
    } finally { repeating = false; }
    if (routeOf(to) !== route) side.routedUntil = Date.now() + 600;
    if (click || type === 'submit') { const now = twin.getBoundingClientRect(); mark(to, now.width ? now : rect); }
  }

  // ---------- the route behind # ----------

  const routeOf = (side) => windowOf(side).location.hash;
  function goTo(side, route) { if (routeOf(side) !== route) windowOf(side).location.hash = route; }
  const showRoute = (route) => history.replaceState(null, '', location.href.split('#')[0] + route);

  function onRoute(side) {
    const to = side.other, route = routeOf(side), there = routeOf(to);
    compareSoon();
    if (!sync || repeating || !to.loaded) return;
    showRoute(route);
    if (there === route) return;
    // a click has just led the other side elsewhere: the two routes belong together
    if (Date.now() < side.routedUntil) { side.routes[route] = there; to.routes[there] = route; return; }
    goTo(to, side.routes[route] ?? route);
  }
  const goToAddress = () => { if (SIDES.every((s) => s.loaded)) for (const side of SIDES) goTo(side, location.hash); };
  addEventListener('hashchange', goToAddress);

  /** The document asked for an address that a frame cannot open, and the screen stays as it was. */
  function onBlocked(side, { address, link }) {
    if (!windowOf(side).navigator.userActivation.isActive) return; // not something the reader pressed
    const { pathname, search } = new URL(address), folder = new URL('.', docOf(side).baseURI).pathname, numbers = (text) => text.replace(/\d+/g, '0');
    // the route from the top, without the drive of a file on Windows, or from the folder
    const paths = [pathname.replace(/^\/[a-z]:(?=\/)/i, ''), ...(pathname.startsWith(folder) ? [`/${pathname.slice(folder.length)}`] : [])];
    /** Screens with this route, else those whose route differs in its numbers only. */
    const screens = (values) => [String, numbers].map((form) => DATA.routes.filter((r) => paths.some((p) => form(p + values) === form(r.route)))).find((list) => list.length) ?? [];
    const same = screens(search), found = same.length || pathname === folder ? same : screens('');
    // an open screen needs no word, but a link to it with other values behind ? does nothing here
    if (found.some((r) => r.open) && (same.length || !link)) return;
    // a document that keeps its screen in its own memory moves on without the address
    if (!link && (!DATA.routes.length || (!found.length && pathname === folder))) return;
    const [title, ...others] = new Set(found.filter((r) => !r.open).map((r) => r.title));
    tell(title && !others.length ? `'${title}' 화면은 대조 화면에서 열리지 않습니다. 개선제안의 그림을 보세요` : '누른 곳이 여는 화면은 대조 화면에서 열리지 않습니다', 6000);
  }

  function onScroll(side, event) {
    const to = side.other, page = docOf(side), whole = event.target === page, from = whole ? page.scrollingElement : event.target;
    if (!sync || !to.loaded || from?.nodeType !== 1) return;
    const last = side.scrolled;
    if (last?.el === from && Date.now() - last.at < 600 && Math.abs(from.scrollTop - last.top) < 3) return; // moved by this program
    const twin = whole ? docOf(to).scrollingElement : inAdd(from) ? null : twinOf(known(from), docOf(to));
    if (!twin) return;
    const way = from.scrollHeight - from.clientHeight, top = way > 0 ? Math.round((from.scrollTop / way) * (twin.scrollHeight - twin.clientHeight)) : 0;
    if (Math.abs(twin.scrollTop - top) < 2) return;
    twin.scrollTo({ top, behavior: 'instant' });
    to.scrolled = { el: twin, top: twin.scrollTop, at: Date.now() };
  }

  // ---------- opening the two documents ----------

  /** Whether the frame holds what this page cannot read. A file of single-mockup has its pages at about:srcdoc?..., and Firefox
   *  shows an error page there without a load event. */
  function isAway(side) {
    if (docOf(side)) return false;
    side.loaded = false;
    tell('누른 곳이 여는 화면을 이 브라우저에서는 대조할 수 없습니다. 처음으로 돌아가려면 위의 처음으로 단추를 누르십시오. 화면을 옮겨 보려면 Chrome, Edge, Safari 로 여십시오', 10000);
    return true;
  }
  function onLoad(side) {
    const w = windowOf(side), page = docOf(side);
    if (isAway(side) || !w.location.href.startsWith('about:srcdoc')) return;
    w.addEventListener('pagehide', () => setTimeout(isAway, 0, side));
    for (const type of EVENTS) page.addEventListener(type, (e) => repeat(side, e), true);
    for (const type of ['hashchange', 'popstate', 'pf-route']) w.addEventListener(type, () => onRoute(side));
    w.addEventListener('pf-blocked', (e) => onBlocked(side, e.detail));
    w.addEventListener('scroll', (e) => { onScroll(side, e); placeSoon(); compareSoon(); }, true);
    for (const type of ['input', 'resize', 'transitionend', 'animationend']) w.addEventListener(type, compareSoon, true);
    new w.MutationObserver(compareSoon).observe(page.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    page.addEventListener('mousemove', (e) => { pointer = { side, x: e.clientX, y: e.clientY }; hoverSoon(); }, true);
    page.documentElement.addEventListener('mouseleave', () => { pointer = null; hoverSoon(); });
    // the browser refuses to copy from the document that is not in use, and the two would say different things
    const { clipboard } = w.navigator, write = clipboard?.writeText.bind(clipboard);
    if (clipboard) clipboard.writeText = async (text) => { if (document.activeElement === side.frame) await write(text); };
    side.loaded = true;
    if (location.hash) goToAddress();
    compareSoon();
  }
  for (const side of SIDES) side.frame.addEventListener('load', () => onLoad(side));
  function open() {
    for (const side of SIDES) {
      Object.assign(side, { loaded: false, routes: {}, routedUntil: 0, entered: null, scrolled: null });
      // Out of the page and in again: a document that is there takes the new one for a move of its own and may lead it elsewhere,
      // as one of single-mockup does.
      side.frame.remove();
      side.frame.pfStorage = null; // see shim.js
      side.frame.srcdoc = side.html;
      side.layer.before(side.frame);
    }
  }

  // ---------- what looks different ----------

  const DRAWN = ['fontSize', 'fontWeight', 'fontFamily', 'lineHeight', 'letterSpacing', 'color', 'backgroundColor', 'backgroundImage', 'boxShadow', 'opacity', 'visibility', 'textDecorationLine',
    'outlineWidth', 'outlineColor', 'outlineStyle', ...['Top', 'Right', 'Bottom', 'Left'].flatMap((s) => [`border${s}Width`, `border${s}Color`, `border${s}Style`, `padding${s}`]),
    'borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius'];
  // other elements move or grow with these, so only an element that the list of changes names is compared
  const PLACED = ['width', 'height', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft', 'rowGap', 'columnGap', 'textAlign'];
  const NAMES = [[/^fontSize/, '글자 크기'], [/^fontWeight/, '글자 굵기'], [/^fontFamily/, '글꼴'], [/^lineHeight/, '줄 간격'], [/^letterSpacing/, '글자 간격'], [/^color/, '글자색'], [/^background/, '배경'], [/Radius$/, '모서리'],
    [/^border/, '테두리'], [/^(padding|margin)|Gap$/, '여백'], [/^boxShadow/, '그림자'], [/^outline/, '외곽선'], [/^opacity/, '투명도'], [/^textDecoration/, '밑줄'], [/^textAlign/, '정렬'], [/^(width|height)$/, '크기'], [/^visibility/, '표시 여부']];
  // the reader's pointer and focus are on one side only, and change nothing but these
  const POINTED = /^(color|background|border.*(Color|Style|Width)|boxShadow|opacity|visibility|textDecoration|outline)/;
  const SKIPPED = new Set(['head', 'script', 'style', 'link', 'meta', 'noscript', 'template', 'title']);
  const styleOf = (el, part) => el.ownerDocument.defaultView.getComputedStyle(el, part);

  const ownText = (el) => tidy([...el.childNodes].map((n) => (n.nodeType === 3 ? n.nodeValue : n.nodeType === 1 && isWrap(n) ? ` ${ownText(n)} ` : '')).join(''));
  const shown = (el) => JSON.stringify([ownText(el), el.localName === 'select' ? [...el.selectedOptions].map((o) => o.label) : el.value, el.placeholder, el.checked]);
  /** What ::before or ::after shows. An empty one shows its background only. */
  function generated(el, part) {
    const s = styleOf(el, part), there = s.display !== 'none' && !/^(none|normal)$/.test(s.content), text = there && s.content !== '""' ? s.content : '';
    return { text, color: s.color, background: there ? s.backgroundColor : 'rgba(0, 0, 0, 0)' };
  }
  const drawing = (el) => (el.localName === 'svg' ? el.innerHTML : el.localName === 'img' ? el.currentSrc || el.src : '');
  function inWindow(el, { innerWidth: w, innerHeight: h } = el.ownerDocument.defaultView) {
    const r = el.getBoundingClientRect();
    return r.right > 0 && r.bottom > 0 && r.left < w && r.top < h && (r.width > 0 || r.height > 0);
  }
  /** Adds the elements that are in the window and all their parents. A parent can be outside when its child is not: a
   *  page longer than its body, a fixed dialog in an empty box. */
  function addNear(side, near) {
    const { innerWidth, innerHeight } = windowOf(side);
    for (const el of docOf(side).querySelectorAll('*')) if (inWindow(el, { innerWidth, innerHeight })) for (let p = el; p && !near.has(p); p = p.parentElement) near.add(p);
    return near;
  }

  function pairs(before, after) {
    const alike = before.length === after.length && after.every((x, i) => x.localName === before[i].localName);
    if (alike) return after.map((x, i) => [before[i], x]);
    const count = new Map();
    return after.map((x) => { const i = count.get(x.localName) ?? 0; count.set(x.localName, i + 1); return [before.filter((y) => y.localName === x.localName)[i], x]; }).filter(([a]) => a);
  }
  function walk(before, after, near, out) {
    if (SKIPPED.has(after.localName) || (!near.has(before) && !near.has(after))) return;
    const inside = after.localName === 'svg' ? [[], []] : [childrenOf(before), childrenOf(after)], together = pairs(...inside), paired = new Set(together.flat());
    const drawn = (el) => !SKIPPED.has(el.localName) && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
    const alone = inside.flat().filter((el) => !paired.has(el) && drawn(el));
    for (const [x, y] of together) walk(x, y, near, out);
    if (!inWindow(before) && !inWindow(after)) {
      for (const el of alone.filter((x) => inWindow(x))) out.push({ el: inside[1].includes(el) ? el : after, twin: inside[1].includes(el) ? before : el, kind: 'change', kinds: ['구성'] });
      return;
    }
    const a = styleOf(before), b = styleOf(after), pointed = [before, after].some((el) => el.matches(':hover, :focus, :active'));
    const named = CHANGES.some((c) => c.kind === 'change' && matches(after, c.sel));
    const props = [...DRAWN, ...(named ? PLACED : [])].filter((p) => a[p] !== b[p] && !(pointed && POINTED.test(p)));
    const kinds = [...new Set(props.map((p) => NAMES.find(([re]) => re.test(p))[1]))];
    if ((a.display === 'none') !== (b.display === 'none')) kinds.push('표시 여부');
    if (shown(before) !== shown(after)) kinds.push('문구');
    for (const part of ['::before', '::after']) {
      const x = generated(before, part), y = generated(after, part);
      if (x.text !== y.text) kinds.push('문구'); else if (x.text && x.color !== y.color && !pointed) kinds.push('글자색');
      if (x.background !== y.background && !pointed) kinds.push('배경');
    }
    if (drawing(before) !== drawing(after)) kinds.push('그림');
    if (alone.length) kinds.push('구성');
    if (kinds.length) out.push({ el: after, twin: before, kind: 'change', kinds: [...new Set(kinds)] });
  }

  /** The visible part of an element in its window, or null. */
  function visiblePart(el) {
    const w = el.ownerDocument.defaultView, box = el.getBoundingClientRect(), r = { left: Math.max(box.left, 0), top: Math.max(box.top, 0), right: Math.min(box.right, w.innerWidth), bottom: Math.min(box.bottom, w.innerHeight) };
    const { body, documentElement: root } = el.ownerDocument, open = (s) => s.overflowX === 'visible' && s.overflowY === 'visible';
    let place = styleOf(el).position;
    for (let p = el.parentElement; place !== 'fixed' && p && p !== root; p = p.parentElement) {
      const s = styleOf(p);
      if (place === 'absolute' && s.position === 'static') continue; // does not clip it
      place = s.position;
      if (open(s) || (p === body && open(styleOf(root)))) continue; // the window takes the overflow of the body
      const c = p.getBoundingClientRect();
      Object.assign(r, { left: Math.max(r.left, c.left), top: Math.max(r.top, c.top), right: Math.min(r.right, c.right), bottom: Math.min(r.bottom, c.bottom) });
    }
    return r.right - r.left >= 1 && r.bottom - r.top >= 1 ? r : null;
  }
  /** False when something else lies over the element. */
  function inFront(el) {
    const r = visiblePart(el);
    return Boolean(r) && [[0.5, 0.5], [0.2, 0.5], [0.8, 0.5], [0.5, 0.2], [0.5, 0.8]].some(([x, y]) => {
      const hit = el.ownerDocument.elementFromPoint(r.left + (r.right - r.left) * x, r.top + (r.bottom - r.top) * y);
      return hit && (el.contains(hit) || hit.contains(el));
    });
  }

  function matches(el, selector) { try { return el.matches(selector); } catch { return false; } }
  /** The words of the closest entry in the list of changes, else what was measured. A wrapper is not a visible change. */
  function describe({ el, kind, kinds }) {
    let best = null;
    for (const c of CHANGES) {
      if ((kind === 'add') !== (c.kind === 'add') || !c.text) continue;
      let away = 0, p = el;
      while (p && (isWrap(p) || !matches(p, c.sel))) { p = p.parentElement; away++; }
      if (!p) {
        away = 2;
        try { if (![...el.querySelectorAll(c.sel)].some((x) => !isWrap(x))) continue; } catch { continue; }
      }
      if (c.kind === 'global') away += 0.5;
      if (!best || away < best.away) best = { away, item: c.item, text: c.text };
    }
    return best ?? (kind === 'add' ? { item: el.getAttribute('data-mx-item') ?? '', text: '추가된 요소' } : { item: '', text: `${kinds.slice(0, 3).join(', ')} 변경` });
  }

  const inPageOrder = (areas) => areas.sort((x, y) => (x.el === y.el ? 0 : x.el.compareDocumentPosition(y.el) & 4 ? -1 : 1));
  /** While there are too many areas, each moves to its parent, and areas that meet become one. */
  function merge(areas) {
    const { body, documentElement } = docOf(right);
    while (areas.length > MAX_AREAS) {
      const up = areas.map(({ el }) => { const p = parentOf(el); return p && p !== body && p !== documentElement ? p : null; }), any = up.some(Boolean), met = new Map();
      areas.forEach((area, i) => {
        const el = up[i] ?? (any ? area.el : body), other = met.get(el);
        if (!other) met.set(el, el === area.el ? area : { ...area, el, twin: inAdd(el) ? null : twinOf(el, docOf(left)) });
        else if (other.about.text !== area.about.text || other.about.item !== area.about.item) other.about = { item: '', text: '여러 곳 변경' };
      });
      areas = [...met.values()];
    }
    return inPageOrder(areas);
  }
  function findAreas() {
    const areas = [...docOf(right).querySelectorAll('[data-mx="add"]')].filter((el) => !el.parentElement.closest('[data-mx="add"]')).map((el) => ({ el, twin: null, kind: 'add', kinds: [] }));
    walk(docOf(left).documentElement, docOf(right).documentElement, addNear(right, addNear(left, new Set())), areas);
    const seen = inPageOrder(areas.filter((a) => inFront(a.el) || (a.twin && inFront(a.twin)))).map((a) => ({ ...a, about: describe(a) })), byElement = new Map(), kept = [];
    for (const area of seen) {
      // a child that only repeats what its parent says
      let p = area.kind === 'change' ? area.el.parentElement : null;
      while (p && !byElement.has(p)) p = p.parentElement;
      const outer = p && byElement.get(p);
      if (outer && (outer.about.text === area.about.text || area.kinds.every((k) => outer.kinds.includes(k)))) continue;
      if (area.kind === 'change') byElement.set(area.el, area);
      kept.push(area);
    }
    return merge(kept);
  }

  // ---------- the magnifier ----------

  let on = false, areas = [], summary = '', hot = null, pointer = null, compareTimer = 0, placeRequest = 0, hoverRequest = 0;

  function clearAreas() {
    for (const { boxes } of areas) for (const { box } of boxes) box.remove();
    areas = [];
    hot = null;
  }
  function place() {
    placeRequest = 0;
    for (const { boxes } of areas) for (const b of boxes) {
      b.rect = b.el.isConnected ? visiblePart(b.el) : null;
      b.box.hidden = !b.rect;
      if (!b.rect) continue;
      const s = b.side.scale, px = (v) => `${v * s}px`;
      Object.assign(b.box.style, { left: px(b.rect.left), top: px(b.rect.top), width: px(b.rect.right - b.rect.left), height: px(b.rect.bottom - b.rect.top) });
    }
  }
  function toast() {
    $('toast').hidden = !on;
    const text = hot ? `${hot.about.item ? `(${hot.about.item}) ` : ''}${hot.about.text}` : summary;
    if ($('toast').textContent !== text) $('toast').textContent = text;
  }
  function compare() {
    compareTimer = 0;
    if (!on || !SIDES.every((s) => s.loaded)) return;
    clearAreas();
    try {
      areas = findAreas().map((area) => ({ ...area, boxes: [[right, area.el], [left, area.twin]].filter(([, el]) => el).map(([side, el]) => {
        const box = document.createElement('div');
        box.className = 'difference';
        side.layer.append(box);
        return { side, el, box, rect: null };
      }) }));
      summary = areas.length ? `차이 ${areas.length}곳 - ${[...new Set(areas.map((a) => a.about.text))].join(', ')}` : '이 화면 차이 없음';
    } catch (error) {
      summary = '두 화면을 비교하지 못했습니다';
      console.error(error);
    }
    place();
    hover();
    toast();
  }
  function hover() {
    hoverRequest = 0;
    let best = null;
    if (pointer) for (const area of areas) for (const { side, rect: r } of area.boxes) {
      if (side !== pointer.side || !r || pointer.x < r.left || pointer.x > r.right || pointer.y < r.top || pointer.y > r.bottom) continue;
      const size = (r.right - r.left) * (r.bottom - r.top);
      if (!best || size < best.size) best = { size, area };
    }
    if ((best?.area ?? null) === hot) return;
    hot = best?.area ?? null;
    for (const area of areas) for (const { box } of area.boxes) box.classList.toggle('hot', area === hot);
    toast();
  }
  function compareSoon() { if (on && !compareTimer) compareTimer = setTimeout(compare, 250); }
  function placeSoon() { if (on && !placeRequest) placeRequest = requestAnimationFrame(place); }
  function hoverSoon() { if (on && !hoverRequest) hoverRequest = requestAnimationFrame(hover); }
  function setMagnifier(value) {
    on = value;
    $('magnifier').setAttribute('aria-pressed', String(on));
    summary = '';
    if (on) compare(); else clearAreas();
    toast();
  }

  // ---------- the guide ----------

  function placeGuide() {
    if ($('guide').hidden) return;
    const b = $('magnifier').getBoundingClientRect(), bubble = $('bubble');
    Object.assign($('spot').style, { left: `${b.left - 5}px`, top: `${b.top - 5}px`, width: `${b.width + 10}px`, height: `${b.height + 10}px` });
    bubble.style.left = `${Math.max(12, Math.min(b.left - 20, innerWidth - bubble.offsetWidth - 12))}px`;
    bubble.style.top = `${b.bottom + 18}px`;
  }
  function setGuide(visible) {
    $('guide').hidden = !visible;
    $('bar').inert = $('columns').inert = visible;
    placeGuide();
    $(visible ? 'guide-start' : 'magnifier').focus();
  }
  addEventListener('resize', placeGuide);
  $('guide').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); setGuide(false); }
    // two buttons: the focus goes from one to the other and not to the page behind
    if (e.key === 'Tab') { e.preventDefault(); $(document.activeElement.id === 'guide-start' ? 'guide-close' : 'guide-start').focus(); }
  });

  // ---------- controls ----------

  $('guide-close').addEventListener('click', () => setGuide(false));
  $('guide-start').addEventListener('click', () => { setGuide(false); setMagnifier(true); });
  $('guide-again').addEventListener('click', () => { $('help').close(); setGuide(true); });
  $('magnifier').addEventListener('click', () => setMagnifier(!on));
  $('sync').addEventListener('click', () => {
    sync = !sync;
    $('sync').setAttribute('aria-checked', String(sync));
    tell(sync ? '동기화를 켰습니다. 이미 달라진 상태는 맞추지 않습니다' : '동기화를 껐습니다. 두 화면이 따로 움직입니다');
  });
  $('restart').addEventListener('click', () => { showRoute(''); clearAreas(); open(); });
  for (const id of ['open-help', 'limited']) $(id).addEventListener('click', () => $('help').showModal());
  // a narrow window shows one side at a time
  const shows = [...document.querySelectorAll('[data-show]')];
  for (const button of shows) button.addEventListener('click', () => {
    $('columns').dataset.shown = button.dataset.show;
    for (const b of shows) b.setAttribute('aria-pressed', String(b === button));
  });
  $('help-close').addEventListener('click', () => $('help').close());

  $('clock').textContent = DATA.clock;
  $('limited').hidden = $('limits').hidden = !DATA.limits.length;
  if (DATA.unseen) $('limited').textContent = `대조 제한: 볼 수 없는 개선 ${DATA.unseen}건`;
  $('limits').querySelector('ul').append(...DATA.limits.map((text) => Object.assign(document.createElement('li'), { textContent: text })));
  layout();
  open();
  setGuide(true);
})();
