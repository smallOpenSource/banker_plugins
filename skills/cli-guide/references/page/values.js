// 입력란과 복사. own 은 고친 값만. 틀린 값은 명령에 넣지 않고 까닭을 보임
var VARS = GUIDE.vars, own = {}, at = {}, was0 = {}, at0 = {};
var INP = map(D.querySelectorAll('input[data-i]'), function (e) { return e; }), SP = map(D.querySelectorAll('[data-k]'), function (e) { return e; });
function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
// 다른 입력란을 따라가는 값(from)은 따로 고치기 전까지 그 입력란에서 가져옴
function def(k) { var f = VARS[k].from; return f ? cgFilter(get(f[0]), f[1]) : VARS[k].value; }
function get(k) { return has(own, k) ? own[k] : def(k); }
function changed(k) { return get(k) !== VARS[k].value; }
function blank(k) { return get(k).charAt(0) === '<'; }
function shown(k) { return blank(k) ? '' : get(k); }
function box(e) { return map(e.closest('.cmd').querySelectorAll('input[data-i]'), function (i) { return i; }); }
function keyOf(e) { return e && e.dataset ? e.dataset.i : undefined; }
function wrong(i) { return i.getAttribute('aria-invalid') === 'true'; }
function tell(i, t) { i.parentNode.querySelector('em').textContent = t; }
function fault(i, t) { delete i.dataset.sick; i.setAttribute('aria-invalid', t ? 'true' : 'false'); tell(i, t); }
function clear(k) { INP.forEach(function (i) { if (i.dataset.i === k) fault(i, ''); }); }
function paired(k) { return Object.keys(VARS).filter(function (q) { return VARS[q].pair && VARS[q].pair[0] === k; }); }
// 짝이 있는 값(예: 파일 이름과 해시). at 은 그 값을 넣을 때의 짝 값
function pairNote(k) {
  var p = VARS[k].pair;
  if (!p || !(changed(p[0]) || changed(k))) return '';
  return get(p[0]) !== (at[k] || VARS[p[0]].value) ? p[1] : '';
}

// 순서도 칸(글 폭 114)에 들어가게 줄임
function widthOf(t) {
  return t.split('').reduce(function (n, c) { return n + (c.charCodeAt(0) > 255 ? 13.4 : c === ' ' ? 3.4 : /[mwMW@%]/.test(c) ? 13 : 8.4); }, 0);
}
function fit(s, v) {
  s.textContent = '';
  var room = (+s.parentNode.getAttribute('data-w') || 114) - widthOf(s.parentNode.textContent), c = v;
  while (c && widthOf(c) + (c === v ? 0 : 7) > room) c = c.slice(0, -1);
  return c === v ? v : c + '..';
}
function paintSpan(s) {
  var k = s.dataset.k, v = cgFilter(get(k), s.dataset.f), svg = s.closest('svg');
  s.textContent = svg && changed(k) ? fit(s, v) : v;
  if (!svg) s.classList.toggle('ch', changed(k));
}
// 다른 입력란을 따라온 값이 제 종류에 안 맞음(예: 저장소 이름이 폴더 이름으로 못 쓰는 글자)
function sick(k) { return VARS[k].from && !has(own, k) && !blank(k) ? cgFault(VARS[k].spec, get(k)) : ''; }
function paintInput(i) {
  var k = i.dataset.i, why = sick(k);
  i.classList.toggle('ch', changed(k));
  if (wrong(i) && !i.dataset.sick) return;
  if (i !== D.activeElement) i.value = shown(k);
  fault(i, why ? '따라온 값을 못 씀. ' + why : '');
  if (why) i.dataset.sick = '1'; else tell(i, pairNote(k));
}
// 주소에 입력란이 든 링크. 빈 값이면 갈 곳을 뺌
function paintLink(a) {
  var parts = JSON.parse(a.dataset.u), empty = parts.some(function (p) { return typeof p !== 'string' && blank(p[0]); });
  if (empty) a.removeAttribute('href');
  else a.setAttribute('href', parts.map(function (p) { return typeof p === 'string' ? p : cgFilter(get(p[0]), p[1]); }).join(''));
}
// 순서도 칸이 가리키는 단계의 지금 제목
function goalOf(a) { return byId(a.getAttribute('href').slice(1)).closest('.step').querySelector('h3').textContent; }
function paint() {
  SP.forEach(paintSpan);
  each(D.querySelectorAll('a.nd'), function (a) {
    a.setAttribute('aria-label', map(a.querySelectorAll('text'), function (t) { return t.textContent; }).join(' ') + ': ' + goalOf(a) + ' 자리로 이동');
  });
  each(D.querySelectorAll('a[data-u]'), paintLink);
  INP.forEach(paintInput);
  each(D.querySelectorAll('.rs'), function (b) { b.hidden = !box(b).some(function (i) { return has(own, i.dataset.i) || wrong(i) && !i.dataset.sick; }); });
  band();
}

// 저장. 기본값이 바뀐 새 문서에서는 옛 값을 안 씀
function keep() {
  var o = {};
  Object.keys(own).forEach(function (k) { o[k] = [VARS[k].value, own[k], at[k]]; });
  keepItem('vals', JSON.stringify(o));
}
function load() {
  var was = null;
  own = {};
  at = {};
  try { was = JSON.parse(readItem('vals')); } catch (e) { /* 깨진 값은 버림 */ }
  Object.keys(was || {}).forEach(function (k) {
    var w = was[k];
    if (!has(VARS, k) || !w || w[0] !== VARS[k].value || typeof w[1] !== 'string' || cgFault(VARS[k].spec, w[1])) return;
    own[k] = w[1];
    if (typeof w[2] === 'string') at[k] = w[2];
  });
}

function put(o, k, v) { if (v === undefined) delete o[k]; else o[k] = v; }
function accept(k, v) {
  var p = VARS[k].pair, same = !v || v === def(k);
  // 짝을 처음 바꿀 때, 먼저 넣어 둔 값은 새 짝의 것으로 봄
  if (!same && !changed(k)) paired(k).forEach(function (q) { if (has(own, q)) at[q] = v; });
  put(own, k, same ? undefined : v);
  if (p) put(at, k, v && changed(p[0]) ? get(p[0]) : undefined);
  clear(k);
}
function edit(e) {
  var i = e.target, k = keyOf(i), v, why;
  if (!k || e.isComposing) return;
  v = cgClean(VARS[k].spec.kind, i.value);
  why = !v || v === def(k) ? '' : cgFault(VARS[k].spec, v);
  if (!why) accept(k, v);
  else {
    // 치다가 틀리면 치다 만 앞부분이 아니라 고치기 전 값으로 되돌림
    put(own, k, was0[k]);
    put(at, k, at0[k]);
    clear(k);
    fault(i, why + '. 명령은 고치기 전 값 그대로');
  }
  paint();
  mark(k);
  keep();
}
function mark(k) {
  SP.forEach(function (s) { var f = VARS[s.dataset.k].from; s.classList.toggle('now', !!k && (s.dataset.k === k || !!f && f[0] === k && !has(own, s.dataset.k))); });
}
function hold(k) { was0[k] = own[k]; at0[k] = at[k]; }
D.addEventListener('input', edit);
D.addEventListener('compositionend', edit);
D.addEventListener('focusin', function (e) { var k = keyOf(e.target); if (k) hold(k); mark(k); });
D.addEventListener('focusout', function (e) { mark(); if (keyOf(e.target)) setTimeout(paint, 0); });
// 다른 탭에서 고친 값
addEventListener('storage', function (e) {
  if (e.key !== KEY + ':vals' && e.key !== null) return;
  load();
  var i = D.activeElement, k = keyOf(i);
  if (k) { hold(k); if (!wrong(i)) i.value = shown(k); }
  paint();
});

function reset(b) {
  var all = box(b), first = all[0];
  all.forEach(function (i) { delete own[i.dataset.i]; delete at[i.dataset.i]; clear(i.dataset.i); });
  paint();
  first.value = shown(first.dataset.i);
  keep();
  first.focus({ preventScroll: true });
}
function flash(b, t) { b.textContent = t; setTimeout(function () { b.textContent = '복사'; }, 1500); }
function oldCopy(b, t) {
  var x = D.createElement('textarea'), ok;
  x.value = t;
  x.style.position = 'fixed';
  x.style.opacity = 0;
  D.body.appendChild(x);
  x.select();
  ok = D.execCommand('copy');
  x.remove();
  b.focus({ preventScroll: true });
  flash(b, ok ? '복사됨' : '복사 실패');
}
// 틀린 값이나 안 채운 값이 있으면 복사하지 않고 그 입력란으로 감
function copy(b) {
  var pre = b.closest('.cmd').querySelector('pre'), all = box(b), bad = all.filter(wrong)[0];
  var empty = all.filter(function (i) { return blank(i.dataset.i) && pre.querySelector('[data-k="' + i.dataset.i + '"]'); })[0];
  if (bad || empty) { flash(b, bad ? '입력란 확인' : '값 입력 필요'); (bad || empty).focus(); return; }
  var t = pre.textContent;
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(function () { flash(b, '복사됨'); }, function () { oldCopy(b, t); });
  else oldCopy(b, t);
}
D.addEventListener('click', function (e) {
  var z = e.target.closest('.rs'), b = e.target.closest('.cp');
  if (z) reset(z);
  if (b) copy(b);
});
load();
paint();
show(wide.matches && readItem('toc') !== '0');
spy();
if (location.hash.length > 1 && byId(location.hash.slice(1))) go(location.hash.slice(1));
