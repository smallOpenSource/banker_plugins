// briefing.js: the opinions and the improvements slide by slide, the current screen on the left and the improved one on the
// right, with one place marked in both. #data holds { title, testAnswer, observations, groups, screens, slides, shots,
// details, record, pages, source }, see build-briefing.mjs. A button opens the screen of a slide in a window of this page.
// Nothing here needs a file beside this one. #<n> in the address opens slide n. #mock:<place> and #modify:<place> show
// one screen alone in the whole window; that is the new tab, and the same address works in reviews.html.
(() => {
  'use strict';
  // a page of a single-mockup file that opens in a window or a frame of its own has the address of this file
  if (/[?&]__mp=/.test(location.search)) {
    document.body.textContent = '이 쪽은 이 파일에서 볼 수 없습니다. 새 창으로 열렸으면 창을 닫고 보던 화면으로 돌아가십시오.';
    return;
  }
  const $ = (id) => document.getElementById(id), el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const { title, testAnswer, observations, groups, screens, slides, shots, details, record, pages } = JSON.parse($('data').textContent);
  const PAGES = { mock: '지금 화면', modify: '개선안 화면' }, RESULT = { fixed: '고침', partly: '일부 고침', kept: '그대로 둠', left: '고치지 않음', open: '미해소' };

  // ---------- a screen that can be used ----------

  /** Shows a screen in a frame of its own, which starts with an empty storage. A frame that is there would take the new
   *  document for a move of its own, as in mirror.js. */
  function putScreen(host, id, route, name) {
    const page = el('iframe'), note = el('div', 'away', '누른 곳이 여는 화면을 이 브라우저에서는 여기에 보일 수 없습니다. 화면을 옮겨 보려면 이 파일을 Chrome, Edge, Safari 로 여십시오.'), again = el('button', '', '처음부터 다시 열기');
    let hash = route;
    /** Whether the frame holds what this page cannot read, and says so, see reviews.js. */
    const isAway = () => { note.hidden = Boolean(page.contentDocument); return !note.hidden; };
    page.title = name;
    page.addEventListener('load', () => {
      const w = page.contentWindow;
      if (isAway() || !w.location.href.startsWith('about:srcdoc')) return;
      w.addEventListener('pagehide', () => setTimeout(isAway));
      if (hash) w.location.hash = hash;
      hash = '';
    });
    page.srcdoc = pages[id];
    note.setAttribute('role', 'alert');
    note.hidden = true;
    again.type = 'button';
    again.onclick = () => putScreen(host, id, route, name);
    note.append(again);
    host.replaceChildren(page, note);
    return page;
  }

  const ALONE = /^#(mock|modify)(?::(.+))?$/, [, alone, place] = ALONE.exec(location.hash) ?? [];
  if (alone) {
    const host = el('div', 'frame');
    document.title = `${PAGES[alone]} - ${title}`;
    document.body.className = 'full';
    document.body.replaceChildren(host);
    putScreen(host, alone, place ? `#${place}` : '', PAGES[alone]).focus();
    addEventListener('hashchange', () => location.reload());
    return;
  }

  // ---------- the slides ----------

  const views = [...document.querySelectorAll('.view')], sideOf = (v) => v.dataset.side, nameOf = (s) => s.opinion?.text ?? s.now;
  const outside = new Set(groups.filter((g) => g.name === '그 밖의 화면').flatMap((g) => g.screens));
  const wideMark = (id) => (screens[id].wide ? [el('span', 'mark', '화면 전반의 예시')] : []);
  let at = -1;
  document.title = `${title} - 의견과 개선안`;
  $('doc').textContent = title;

  /** Only the pictures of this slide and of the ones beside it are unpacked. */
  function keep(i) {
    for (const v of views) {
      const names = new Set([i, i + 1, i - 1].map((n) => slides[n]?.[sideOf(v)].shot).filter(Boolean)), now = slides[i][sideOf(v)].shot, there = () => [...v.querySelectorAll('img')];
      for (const img of there()) if (!names.has(img.dataset.shot) && !img.classList.contains('on')) img.remove();
      for (const name of names) if (!there().some((img) => img.dataset.shot === name)) { const img = el('img'), shot = shots[name]; img.src = shot.src; img.alt = ''; img.dataset.shot = name; img.style.cssText = `top:${shot.top}px;height:${shot.height}px`; v.firstChild.prepend(img); }
      for (const img of there()) img.classList.toggle('on', img.dataset.shot === now);
    }
  }
  for (const [n, [id, screen]] of Object.entries(screens).entries()) {
    const part = el('div', 'part'), row = el('div'), own = slides.flatMap((s, i) => (s.screen === id ? [i] : []));
    part.style.flex = own.length;
    part.dataset.screen = id;
    part.classList.toggle('end', n >= Object.keys(screens).length * .75);
    for (const i of own) { const b = el('button'); b.type = 'button'; b.dataset.i = i; b.title = `${i + 1}. ${screen.title}`; b.setAttribute('aria-label', `${i + 1}번째 장, ${screen.title}. ${nameOf(slides[i])}`); b.onclick = () => show(i); row.append(b); }
    part.append(el('span', '', screen.title), row);
    $('parts').append(part);
  }

  const around = (boxes) => { const x = Math.min(...boxes.map((b) => b[0])), y = Math.min(...boxes.map((b) => b[1])); return [x, y, Math.max(...boxes.map((b) => b[0] + b[2])) - x, Math.max(...boxes.map((b) => b[1] + b[3])) - y]; };
  const clamp = (n, low, high) => Math.min(Math.max(n, low), Math.max(low, high));
  /** Shows both screens at one scale. With two, the sizes of words and buttons could not be compared. */
  function aim(s) {
    const { width, mobile } = s, targets = views.map((v) => { const { boxes } = s[sideOf(v)]; return boxes.length ? around(boxes) : null; });
    const scale = Math.min(...views.flatMap((v, i) => { const t = targets[i], w = v.clientWidth, h = v.clientHeight; return !s[sideOf(v)].shot ? [] : t && !mobile ? Math.max(w / width, Math.min(w / Math.max(680, t[2] + 90), h / Math.max(330, t[3] + 90), 1.7)) : w / width; }));
    const said = s.cur.boxes.at(-1); // the last of several boxes is what the opinion speaks of
    views.forEach((v, i) => {
      const side = sideOf(v), { boxes } = s[side], shot = shots[s[side].shot] ?? { top: 0, height: 0 }, all = targets[i], t = all && all[3] * scale > v.clientHeight - 24 ? boxes.at(-1) : all;
      const w = v.clientWidth / scale, h = v.clientHeight / scale, x = t ? clamp(t[0] + t[2] / 2 - w / 2, 0, width - w) : 0, y = clamp(t ? t[1] + t[3] / 2 - h / 2 : 0, shot.top, shot.top + shot.height - h);
      v.firstChild.style.transform = `scale(${scale}) translate(${-x}px, ${-y}px)`;
      v.firstChild.style.setProperty('--s', scale);
      if (mobile) { // the words stand as high as their place, or at the top without one
        const say = $(side === 'cur' ? 'left' : 'right'), { firstChild: first, lastChild: last } = say, own = first.offsetHeight, whole = last.offsetTop + last.offsetHeight - first.offsetTop;
        const mark = side === 'cur' ? said : boxes[0], spot = mark ? clamp((mark[1] + mark[3] / 2 - y) * scale, 20, v.clientHeight - 20) : 0, drop = mark ? clamp(spot - own / 2, 0, v.clientHeight - whole) : 0;
        say.style.setProperty('--drop', `${drop}px`);
        say.style.setProperty('--tail', `${clamp(spot - drop, 26, own - 26)}px`);
      } else if (side === 'cur') $('left').style.setProperty('--tail', said ? `${clamp((said[0] + said[2] / 2 - x) * scale, 34, v.clientWidth - 34)}px` : '');
    });
  }
  const FIRST = 2; // more observations of real users would take the room of the two screens; the record has all of them
  /** What the slide says about the current screen: an opinion, or how the screen is. The first slide tells of the run too. */
  function leftOf(s, i) {
    const bubble = el('div', 'bubble'), who = el('p', 'who'), rest = el('div', 'plain');
    if (s.opinion) {
      who.append(el('b', '', `가상 인물, ${s.who} ${s.opinion.age}세`), `. ${s.when}`);
      bubble.append(el('blockquote', '', s.opinion.text), who);
      if (s.opinion.unplaced) rest.append(el('p', 'seen', s.opinion.unplaced));
    } else rest.append(el('p', 'head', s.now));
    if (i === 0) rest.append(...(testAnswer ? [el('p', 'seen test', testAnswer)] : []), ...observations.slice(0, FIRST).map((o) => el('p', 'seen told', `실제 사용자 관찰: ${o.text}`)), ...(observations.length > FIRST ? [el('p', 'seen', `실제 사용자 관찰 ${observations.length}건 가운데 ${FIRST}건. 모두 검토 기록에 있음`)] : []));
    return [...(s.opinion ? [bubble] : []), ...(rest.firstChild ? [rest] : [])];
  }
  function rightOf(s) {
    const answer = el('div', 'answer'), row = el('p', 'result'), more = el('button', 'more', '자세히');
    more.type = 'button';
    more.onclick = () => openDetail(s);
    if (s.result) { const tag = el('b', 'tag', RESULT[s.result]); tag.dataset.kind = s.result; row.append(tag); }
    row.append(more);
    answer.append(row, ...s.reasons.map((text) => el('p', 'why', text)), el('p', 'head', s.head), el('p', 'body', s.body));
    return answer;
  }
  function show(i, still = false) {
    i = clamp(i, 0, slides.length - 1);
    if (i === at) return;
    const s = slides[i], { title: name } = screens[s.screen], old = slides[at];
    at = i;
    document.body.classList.toggle('still', still || old?.width !== s.width || old?.mobile !== s.mobile);
    document.body.classList.toggle('phone', s.mobile);
    $('screen').textContent = name;
    $('state').textContent = s.caption;
    $('marks').replaceChildren(...wideMark(s.screen), ...(outside.has(s.screen) ? [el('span', 'mark', '그 밖의 화면')] : []));
    keep(i);
    for (const v of views) {
      const { shot, boxes, why } = s[sideOf(v)];
      v.firstChild.style.width = `${s.width}px`;
      v.querySelectorAll('.box, .none').forEach((b) => b.remove());
      for (const [x, y, w, h] of boxes) { const b = el('i', 'box'), from = x < 0 ? x - 6 : Math.max(x - 6, 0), to = x + w > s.width ? x + w + 6 : Math.min(x + w + 6, s.width), top = Math.max(y - 6, 0); b.style.cssText = `left:${from}px;top:${top}px;width:${to - from}px;height:${y + h + 6 - top}px`; v.firstChild.append(b); }
      if (shot) { v.setAttribute('role', 'img'); v.setAttribute('aria-label', `${sideOf(v) === 'cur' ? '지금' : '개선안'}: ${name}, ${s.caption}${s.opinion?.object ? `. 짚은 곳: ${s.opinion.object}` : ''}`); }
      else { v.removeAttribute('role'); v.removeAttribute('aria-label'); v.append(el('p', 'none', why)); }
    }
    $('left').replaceChildren(...leftOf(s, i));
    $('right').replaceChildren(rightOf(s));
    document.querySelectorAll('.part').forEach((e) => e.classList.toggle('on', e.dataset.screen === s.screen));
    document.querySelectorAll('.part button').forEach((b) => { const n = Number(b.dataset.i); b.classList.toggle('done', n < i); if (n === i) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); });
    $('count').textContent = `${i + 1} / ${slides.length}`;
    $('prev').disabled = i === 0;
    $('next').disabled = i === slides.length - 1;
    if (innerWidth <= 860) scrollTo(0, 0);
    fit();
    aim(s);
    try { history.replaceState(null, '', `${location.href.split('#')[0]}#${i + 1}`); } catch { /* a browser that counts these calls refuses some; the slide is there */ } // about:srcdoc#5 in reviews.html
  }

  // ---------- the window ----------

  let byMouse = false; // whether the mouse was used last. The space bar would then press the button that opened a window; the keyboard goes on from that button
  addEventListener('click', (e) => { byMouse = e.detail > 0; }, true);
  const leave = () => { if (byMouse) document.activeElement?.blur(); };

  const live = $('live'), frame = live.querySelector('.frame');
  const BAR = (() => { const e = el('div'); e.style.cssText = 'position:absolute;visibility:hidden;width:100px;height:100px;overflow:scroll'; document.body.append(e); const n = 100 - e.clientWidth; e.remove(); return n; })();
  /** Draws the screen at its own width and makes it smaller to fit, so that a wide layout stays as it is. */
  function fitLive() {
    if (!live.open) return;
    const { width, height, mobile } = slides[at], wide = width + (innerWidth > 860 && mobile ? BAR : 0), scale = Math.min(1, innerWidth * .96 / wide); // the scroll bar must not take from the width of a phone
    live.style.width = `${wide * scale}px`;
    const high = Math.min(innerHeight * .95 - 54 - $('liveNote').offsetHeight, mobile ? height * scale : Infinity);
    frame.style.cssText = `height:${high}px;--w:${wide}px;--h:${high / scale}px;--k:${scale}`;
  }
  function openLive(id) {
    const { screen, route, windowNote } = slides[at], name = `${PAGES[id]}: ${screens[screen].title}`;
    putScreen(frame, id, route, name);
    live.className = id === 'mock' ? 'now' : 'new';
    $('liveName').textContent = name;
    $('liveNote').textContent = windowNote;
    $('liveNote').hidden = !windowNote;
    $('liveTab').href = `${(location.protocol === 'about:' ? parent : window).location.href.split('#')[0]}#${id}${route && `:${route.slice(1)}`}`;
    live.showModal();
    fitLive();
    $('liveClose').focus({ focusVisible: false });
  }
  live.addEventListener('close', () => {
    if (live.open) return; // it comes late, and the window may be open again
    frame.replaceChildren();
    leave();
  });
  live.addEventListener('click', (e) => { if (e.target === live) live.close(); });
  $('liveClose').onclick = () => live.close();
  document.querySelectorAll('[data-page]').forEach((b) => { b.onclick = () => openLive(b.dataset.page); });
  addEventListener('resize', fitLive);

  // ---------- the words of the reports, the contents and the record ----------

  const sheet = $('sheet'), text = sheet.querySelector('.text'), block = (html) => { const e = el('div'); e.innerHTML = html; return e; };
  function openSheet(name, ...nodes) { $('sheetName').textContent = name; text.replaceChildren(...nodes); sheet.showModal(); text.scrollTop = 0; text.focus({ focusVisible: false }); }
  /** A line of a list that leads to slide i. The keys go on from the slide, not from the button that opened the list. */
  function lineTo(i, ...nodes) { const li = el('li'), b = el('button'); b.type = 'button'; b.append(...nodes); b.onclick = () => { byMouse = true; sheet.close(); show(i); }; li.append(b); return li; }
  function openDetail(s) {
    const { title: name, note } = screens[s.screen], nodes = [], told = s.items.filter((id) => details.items[id]);
    if (s.opinion) nodes.push(el('h2', '', `의견 ${s.opinion.id}`), el('p', 'pq', s.opinion.text), block(details.opinions[s.opinion.id]));
    if (told.length) nodes.push(el('h2', '', '개선 항목'), ...told.map((id) => block(details.items[id])));
    else if (s.opinion && !s.items.length) nodes.push(el('h2', '', '개선 항목'), el('p', '', s.result === 'kept' ? '고칠 점이 없는 의견이라 항목이 없음' : '항목으로 만들지 않은 의견'));
    if (note) nodes.push(el('h2', '', `${name} 화면을 보며 적은 것`), block(note));
    openSheet(`${name}, ${s.caption}`, ...nodes);
  }
  function openContents() {
    openSheet('차례', ...groups.flatMap((g) => [el('h2', '', g.name), ...g.screens.flatMap((id) => {
      const list = el('ul', 'toc'), head = el('h4', '', `${id} ${screens[id].title} `);
      head.append(...wideMark(id));
      slides.forEach((s, i) => { if (s.screen !== id) return; const tag = el('span', 'tag', RESULT[s.result] ?? ''), li = lineTo(i, el('i', '', i + 1), el('span', '', nameOf(s)), tag); tag.dataset.kind = s.result ?? ''; if (i === at) li.firstChild.setAttribute('aria-current', 'step'); list.append(li); });
      return [head, list];
    })]));
    text.querySelector('[aria-current]')?.scrollIntoView({ block: 'center' });
  }
  function openRecord() {
    const list = el('ul', 'toc');
    for (const [id, html] of Object.entries(details.items)) {
      const name = block(html).querySelector('h3')?.textContent.replace(id, '').trim(), i = slides.findIndex((s) => s.items.includes(id));
      if (name && i >= 0) list.append(lineTo(i, el('i', '', id), el('span', '', name), el('span', 'note', `${i + 1}번째 장`)));
    }
    openSheet('검토 기록', ...(testAnswer ? [el('p', 'test', testAnswer)] : []), el('h2', '', '개선 항목 목록'), list, ...record.flatMap((r) => [el('h2', '', r.title), block(r.html)]));
  }
  $('toc').onclick = openContents;
  $('record').onclick = openRecord;
  $('sheetClose').onclick = () => sheet.close();
  sheet.addEventListener('close', leave);
  sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });

  // ---------- moving ----------

  const fromAddress = () => (Number.parseInt(location.hash.slice(1), 10) || 1) - 1;
  $('prev').onclick = () => show(at - 1);
  $('next').onclick = () => show(at + 1);
  $('full').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen());
  $('full').hidden = !document.fullscreenEnabled;
  document.addEventListener('fullscreenchange', () => { $('full').textContent = document.fullscreenElement ? '전체 화면 끝내기' : '전체 화면'; });
  const MOVE = { ArrowRight: 1, ArrowDown: 1, PageDown: 1, ' ': 1, Enter: 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1, Backspace: -1 };
  const UP_DOWN = ['ArrowDown', 'PageDown', ' ', 'ArrowUp', 'PageUp'];
  /** Scrolls a narrow page, whose words stand below the screens, and tells whether there was more to show that way. The
   *  browser would scroll smoothly, and go on with that on the next slide when a key came before the end. */
  function scrolled(key, way) {
    if (innerWidth > 860 || !UP_DOWN.includes(key)) return false;
    const page = document.scrollingElement, from = page.scrollTop, seen = innerHeight - document.querySelector('footer').offsetHeight;
    scrollBy({ top: way * (key.startsWith('Arrow') ? 40 : Math.max(seen - 40, 40)), behavior: 'instant' });
    return Math.abs(page.scrollTop - from) >= 1;
  }
  addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]') || e.ctrlKey || e.altKey || e.metaKey) return;
    if ((e.key === ' ' || e.key === 'Enter') && e.target.closest?.('button, a')) return; // it presses the button that has the focus
    if (e.key in MOVE) {
      const way = e.key === ' ' && e.shiftKey ? -1 : MOVE[e.key];
      e.preventDefault();
      if (!scrolled(e.key, way)) show(at + way);
    } else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); show(e.key === 'Home' ? 0 : slides.length - 1); }
  });
  addEventListener('click', (e) => { if (e.detail && !document.querySelector('dialog[open]')) document.activeElement?.blur(); }); // after the mouse, the space bar and Enter go to the next slide
  addEventListener('hashchange', () => { if (ALONE.test(location.hash)) location.reload(); else show(fromAddress()); });
  let size = '';
  /** The width of a phone in the space that there is. */
  function fit() { const [v] = views, { width, height, mobile } = slides[at]; if (mobile && innerWidth > 860) document.body.style.setProperty('--pane', `${Math.ceil(Math.min(v.clientHeight * width / height + v.offsetWidth - v.clientWidth, innerWidth * .27))}px`); }
  show(fromAddress(), true);
  new ResizeObserver(() => requestAnimationFrame(() => { fit(); const now = `${innerWidth}x${innerHeight}`; if (now !== size) document.body.classList.add('still'); size = now; aim(slides[at]); })).observe(views[0]);
})();
