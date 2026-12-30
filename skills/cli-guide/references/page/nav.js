// 자리 이동과 목차. 크롬 79 에서도 도는 글로만 씀
var D = document, R = D.documentElement, wide = matchMedia('(min-width:1100px)'), calm = matchMedia('(prefers-reduced-motion:reduce)');
function byId(id) { return D.getElementById(id); }
function each(list, f) { Array.prototype.forEach.call(list, f); }
function map(list, f) { return Array.prototype.map.call(list, f); }
var toc = byId('toc'), openB = byId('open'), closeB = byId('close'), topB = byId('top'), bandB = byId('band');
var links = map(toc.querySelectorAll('a[href^="#"]'), function (a) { return a; }).filter(function (a) { return byId(a.hash.slice(1)); }), marks = links.map(function (a) { return byId(a.hash.slice(1)); });
var run = 0, pin = null, pinE = null, pinY = 0, hitT = 0, now = null, KEY = 'cli-guide:' + GUIDE.id;
function keepItem(name, v) { try { localStorage.setItem(KEY + ':' + name, v); } catch (e) { /* 저장을 막은 브라우저. 이번에만 씀 */ } }
function readItem(name) { try { return localStorage.getItem(KEY + ':' + name); } catch (e) { return null; } }

// 0.14초 안에 옮김. 화면이 느려도 시간으로 끝냄
function slide(y, done) {
  var id = ++run, from = scrollY, t0 = performance.now();
  y = Math.max(0, Math.min(y, R.scrollHeight - innerHeight));
  function end() { scrollTo(0, y); if (done) done(); }
  function frame() {
    if (id !== run) return;
    var p = (performance.now() - t0) / 140;
    if (p >= 1) { end(); return; }
    scrollTo(0, from + (y - from) * (1 - Math.pow(1 - p, 3)));
    requestAnimationFrame(frame);
  }
  if (calm.matches) end(); else requestAnimationFrame(frame);
}
function band() {
  var e = D.querySelector('.hit');
  if (!e) return;
  var r = e.getBoundingClientRect(), m = e.tagName === 'LI' ? 3 : 10;
  bandB.style.top = r.top + scrollY - m + 'px';
  bandB.style.height = r.height + m * 2 + 'px';
}
function hit(e) {
  var old = D.querySelector('.hit');
  clearTimeout(hitT);
  if (old) old.classList.remove('hit');
  bandB.classList.remove('on');
  void e.offsetWidth;
  e.classList.add('hit');
  band();
  bandB.classList.add('on');
  hitT = setTimeout(function () { e.classList.remove('hit'); bandB.classList.remove('on'); }, 5050);
}
// 영역을 화면 한가운데에. 화면보다 길면 위에서 24px, 큰 제목은 위로, 순서도는 맨 위로
function place(e) {
  if (e.id === 'flow') return 0;
  var r = e.getBoundingClientRect(), gap = e.tagName === 'H2' ? 24 : Math.max(24, (innerHeight - r.height) / 2);
  return r.top + scrollY - gap;
}
function address(hash) { try { history.replaceState(null, '', hash || location.pathname + location.search); } catch (e) { /* 주소를 못 바꾸는 곳 */ } }
function go(id) {
  var e = byId(id);
  if (!e) return;
  slide(place(e), function () {
    pin = (e.closest('.step') || e).id;
    pinE = e;
    pinY = scrollY;
    address('#' + id);
    e.setAttribute('tabindex', '-1');
    e.focus({ preventScroll: true });
    hit(e);
    spy();
  });
}
function current() {
  var k = 0;
  if (pin && Math.abs(scrollY - pinY) < 2) { marks.forEach(function (m, i) { if (m.id === pin) k = i; }); return k; }
  pin = null;
  marks.forEach(function (m, i) { if (m.getBoundingClientRect().top <= innerHeight / 2) k = i; });
  return k;
}
function spy() {
  var a = links[current()];
  topB.classList.toggle('show', scrollY > 300);
  if (a === now) return;
  if (now) { now.classList.remove('on'); now.removeAttribute('aria-current'); }
  now = a;
  a.classList.add('on');
  a.setAttribute('aria-current', 'true');
  var r = a.getBoundingClientRect();
  if (r.height && (r.top < 60 || r.bottom > innerHeight - 20)) toc.scrollTop += r.top - innerHeight / 3;
}
function show(on, user) {
  R.classList.toggle('toc-on', on);
  openB.setAttribute('aria-expanded', on);
  if (!user) return;
  if (wide.matches) keepItem('toc', on ? '1' : '0');
  (on ? closeB : openB).focus({ preventScroll: true });
}
// 접고 펼 때 본문 폭이 바뀌어도 보던 자리를 지킴
function toggle(on) {
  var a = marks.filter(function (m) { return m.getBoundingClientRect().top >= 0; })[0] || marks[marks.length - 1], y = a.getBoundingClientRect().top;
  show(on, true);
  if (wide.matches && scrollY > 0) scrollBy(0, a.getBoundingClientRect().top - y);
  band();
}
// 목차는 어디를 잡고 끌어도 움직임. 끈 뒤에는 놓은 자리의 항목을 누른 것으로 안 봄. 터치는 브라우저가 함
var grab = null;
function longer() { return toc.scrollHeight > toc.clientHeight + 1; }
function drop() {
  var g = grab;
  if (!g) return;
  toc.classList.remove('drag');
  setTimeout(function () { if (grab === g) grab = null; }, 0);
  g.up = true;
}
function drag(e) {
  if (!grab || grab.up) return;
  if (!(e.buttons & 1)) { drop(); return; }
  var d = e.clientY - grab.y;
  if (!grab.on && Math.abs(d) < 5) return;
  grab.on = true;
  grab.y = e.clientY;
  toc.classList.add('drag');
  // 화면 배율이 125% 면 scrollTop 이 깎이므로 자리를 따로 셈
  grab.t = Math.max(0, Math.min(toc.scrollHeight - toc.clientHeight, grab.t - d));
  toc.scrollTop = grab.t;
}
toc.addEventListener('mouseover', function () { toc.classList.toggle('can', longer()); });
toc.addEventListener('mousedown', function (e) { grab = e.button === 0 && longer() ? { y: e.clientY, t: toc.scrollTop, on: false, up: false } : null; });
toc.addEventListener('click', function (e) { if (grab && grab.on) { e.preventDefault(); e.stopPropagation(); } }, true);
toc.addEventListener('dragstart', function (e) { e.preventDefault(); });
addEventListener('mousemove', drag);
addEventListener('mouseup', drop);
addEventListener('blur', drop);
openB.onclick = function () { toggle(true); };
closeB.onclick = function () { toggle(false); };
byId('shade').onclick = function () { show(false, true); };
topB.onclick = function () {
  slide(0, function () {
    var h = D.querySelector('h1');
    pin = null;
    address('');
    h.setAttribute('tabindex', '-1');
    h.style.outline = 'none';
    h.focus({ preventScroll: true });
    spy();
  });
};
D.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !wide.matches && R.classList.contains('toc-on')) show(false, true); });
// 창 폭이 바뀌면 이동해 온 자리에 다시 맞춤
function align() {
  if (pin && pin !== 'flow' && D.activeElement.tagName !== 'INPUT') { scrollTo(0, place(pinE)); pinY = scrollY; }
  band();
  spy();
}
function widthChange() { show(wide.matches && readItem('toc') !== '0'); align(); }
if (wide.addEventListener) wide.addEventListener('change', widthChange); else wide.addListener(widthChange);
addEventListener('resize', align);
var frameQ = 0;
addEventListener('scroll', function () { if (!frameQ) frameQ = requestAnimationFrame(function () { frameQ = 0; spy(); }); }, { passive: true });
D.addEventListener('click', function (e) {
  var a = e.target.closest('a[href^="#"]'), f = e.target.closest('.gh button');
  if (a && !(e.ctrlKey || e.metaKey || e.shiftKey || e.button)) {
    e.preventDefault();
    if (!wide.matches && toc.contains(a)) show(false);
    go(a.getAttribute('href').slice(1));
  }
  if (f) {
    var on = f.getAttribute('aria-expanded') !== 'true';
    f.setAttribute('aria-expanded', on);
    byId(f.getAttribute('aria-controls')).hidden = !on;
  }
});
// Tab 으로 간 자리가 떠 있는 단추 밑이면 비켜 줌
function clash(q, t) { return t.width && q.left < t.right && q.right > t.left && q.top < t.bottom && q.bottom > t.top; }
D.addEventListener('keyup', function (e) {
  var a = D.activeElement;
  if (e.key !== 'Tab' || !a.closest('main') || !a.matches('input,button,a')) return;
  var q = a.getBoundingClientRect(), all = [topB, openB].map(function (b) { return b.getBoundingClientRect(); }), t = all.filter(function (b) { return clash(q, b); })[0];
  if (!t) return;
  if (t.top <= innerHeight / 2) { scrollBy(0, q.top - t.bottom - 8); return; }
  // 아래에 뜬 단추가 둘이면 더 위의 것보다 위로
  scrollBy(0, q.bottom + 8 - all.reduce(function (y, b) { return b.top > innerHeight / 2 && q.left < b.right && q.right > b.left ? Math.min(y, b.top) : y; }, t.top));
});
// 좁은 화면에서 Tab 이 목차 밖으로 나가면 본문을 가린 목차를 닫음. 링크를 눌러 옮긴 초점은 뺌
var byTab = false;
D.addEventListener('keydown', function (e) { byTab = e.key === 'Tab'; }, true);
D.addEventListener('mousedown', function () { byTab = false; }, true);
D.addEventListener('focusin', function (e) { if (byTab && !wide.matches && R.classList.contains('toc-on') && !toc.contains(e.target) && e.target !== openB) show(false); });
