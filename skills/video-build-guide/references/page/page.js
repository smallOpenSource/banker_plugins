'use strict';
const view = JSON.parse(document.getElementById('data').textContent);
const files = view.files; // 칸마다 가장 나중 판
const LOCAL = location.protocol === 'file:';
const KIND = { image: '그림', video: '영상', voice: '해설', music: '음악' };
const LEAD = {
  image: '붙일 그림을 넣고 글을 보냄. 받은 그림을 살핀 뒤 올리면, 그 그림이 필요한 다음 칸에 저절로 들어감.',
  video: '붙일 그림을 번호 차례대로 넣고 글을 보냄. 받은 영상을 끝까지 보고 올림.',
  voice: '글만 보냄. 받은 소리를 끝까지 듣고 올림.',
  music: '글만 보냄. 받은 음악을 끝까지 듣고 올림.',
};
const ROLE = { start: '첫 장면', end: '마지막 장면', person: '인물', place: '장소', prop: '물건' };
const redraws = [];
const numbered = {};
for (const x of view.items) { numbered[x.kind] = (numbered[x.kind] || 0) + 1; x.title = `${KIND[x.kind]}${x.kind === 'music' ? '' : ` ${numbered[x.kind]}`}${x.name ? `. ${x.name}` : ''}`; }
const itemOf = (id) => view.items.find((x) => x.id === id);
const titleOf = (id) => (itemOf(id) || { title: id }).title; // 어긋남을 둔 채 만든 페이지에는 없는 항목이 있을 수 있음

function el(tag, props, ...kids) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids.filter((k) => k !== null && k !== undefined));
  return node;
}

/** localhost 가 아닌 http 주소에서는 navigator.clipboard 가 없어 글상자를 골라 복사함. */
async function copy(text) {
  if (window.isSecureContext && navigator.clipboard) {
    try { return await navigator.clipboard.writeText(text); } catch { /* 허락하지 않은 브라우저는 아래 길로 감 */ }
  }
  const box = el('textarea', { value: text, readOnly: true });
  Object.assign(box.style, { position: 'fixed', top: 0, left: 0, opacity: 0 });
  document.body.append(box);
  box.select();
  box.setSelectionRange(0, text.length);
  const done = document.execCommand('copy');
  box.remove();
  if (!done) throw new Error('copy');
}

function copyButton(text) {
  const label = '글 복사';
  const b = el('button', { type: 'button', textContent: label });
  b.addEventListener('click', async () => {
    b.textContent = await copy(text).then(() => '복사됨', () => '복사 안 됨. 글을 직접 고름');
    b.focus();
    setTimeout(() => { b.textContent = label; }, 2000);
  });
  return b;
}

const paper = (title, text) => el('div', {}, el('div', { className: 'step' }, el('h4', { textContent: title }), copyButton(text)),
  el('div', { className: 'paper' }, el('pre', { tabIndex: 0, textContent: text })));
const bullets = (title, list) => (list.length ? el('div', { className: 'note-list' }, el('h4', { textContent: title }), el('ul', {}, ...list.map((t) => el('li', { textContent: t })))) : null);

/** 붙일 그림의 주소와 확장자. 아직 받지 않은 그림이면 null. */
function pictureOf(p) {
  if (p.from === 'layout') return view.layouts[p.id] || null;
  const up = files[p.id];
  return up ? { url: up.url, ext: up.url.split('.').pop() } : null;
}

/** 배치 그림(SVG)은 받아 주는 서비스가 드물어 PNG 로 바꿔 내줌. */
async function pngOf({ url, w, h }) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const paint = Object.assign(document.createElement('canvas'), { width: w, height: h });
  paint.getContext('2d').drawImage(img, 0, 0, w, h);
  return URL.createObjectURL(await new Promise((ok, no) => paint.toBlob((b) => (b ? ok(b) : no(new Error('png'))), 'image/png')));
}

/** 파일로 연 페이지에서 받은 파일은 브라우저가 내려받지 않고 엶. 이 페이지를 덮지 않게 새 탭에 엶. */
const opens = (p) => LOCAL && p.from !== 'layout';

async function save(item, p, i) {
  const got = pictureOf(p);
  if (!got) return;
  const drawn = got.ext === 'svg';
  const a = el('a', { href: drawn ? await pngOf(got) : got.url, download: `${item.id}-${i + 1}-${p.id}.${drawn ? 'png' : got.ext}`, target: opens(p) ? '_blank' : '' });
  document.body.append(a);
  a.click();
  a.remove();
}

/** 붙일 그림 하나. take 는 그 그림을 내려받는 일. */
function figure(p, i, take) {
  const got = pictureOf(p);
  const name = p.label || (itemOf(p.id) || {}).name || p.id;
  const text = p.role ? `${name} (${ROLE[p.role] || p.role})` : name;
  let shot;
  if (!got) shot = p.from === 'layout' ? el('span', { className: 'empty', textContent: `배치 그림 ${p.id} 이 없음` }) : el('a', { className: 'empty', href: `#${p.id}`, textContent: `먼저 만들 것: ${titleOf(p.id)}` });
  else {
    const seen = p.from === 'clip' ? el('video', { src: got.url, muted: true, preload: 'metadata' }) : el('img', { src: got.url, alt: `${i + 1}번째로 붙일 그림, ${text}` });
    shot = el('button', { type: 'button', className: 'shot' }, seen, el('span', { textContent: opens(p) ? '새 탭에서 열기' : '내려받기' }));
    shot.addEventListener('click', () => take(p, i));
  }
  return el('figure', {}, el('figcaption', {}, el('span', { className: 'no', textContent: i + 1 }), el('b', { textContent: text })), shot);
}

const countOf = (list) => { const films = list.filter((p) => p.from === 'clip').length; return films ? `붙일 ${films === list.length ? '영상' : '파일'} ${list.length}개` : `붙일 그림 ${list.length}장`; };
/** 붙일 그림 묶음. 그림이 올라오면 다시 그림. */
function attach(item, list) {
  if (!list.length) return null;
  const all = el('button', { type: 'button', className: 'quiet', textContent: '모두 받기' });
  const told = el('p', { className: 'told bad' });
  told.setAttribute('role', 'status');
  const lost = new Set(); // 내려받지 못한 그림. 깨진 배치 그림은 PNG 로 바꿀 수 없음
  const take = async (p, i) => {
    const name = `${i + 1}번 ${p.label || p.id}`;
    try { await save(item, p, i); lost.delete(name); } catch { lost.add(name); }
    told.textContent = lost.size ? `내려받지 못함: ${[...lost].join(', ')}. 그림 파일이 깨졌는지 보고 page 를 다시 돌림` : '';
  };
  all.addEventListener('click', () => list.forEach((p, i) => setTimeout(() => take(p, i), i * 400)));
  const grid = el('div', { className: 'pics' });
  let drawn = null;
  redraws.push(() => {
    const now = list.map((p) => (pictureOf(p) || {}).url).join('\n');
    if (now === drawn) return;
    drawn = now;
    all.hidden = list.length < 2 || !list.every(pictureOf) || list.some(opens);
    grid.replaceChildren(...list.map((p, i) => figure(p, i, take)));
  });
  return el('div', { className: 'attach' }, el('div', { className: 'step' }, el('h4', { textContent: countOf(list) }), all), grid, told);
}

function shapeNote(ratio, w, h) {
  const [a, b] = ratio.split(':').map(Number);
  return Math.abs(w / h / (a / b) - 1) < 0.03 ? null : `${ratio} 비율이 아님. 비율을 맞춰 다시 받는 편이 좋음`;
}

function pictureNote(item, up) {
  const wrong = shapeNote(item.ratio, up.w, up.h);
  return [`${up.w}x${up.h}${wrong ? `. ${wrong}` : ''}`, !wrong];
}

function filmNote(item, v) {
  const short = item.keep && v.duration < item.keep - 0.05 ? `쓸 길이 ${item.keep}초보다 짧음` : null;
  const wrong = [item.ratio && shapeNote(item.ratio, v.videoWidth, v.videoHeight), short].filter(Boolean);
  return [[`${v.videoWidth}x${v.videoHeight}, ${v.duration.toFixed(1)}초`, ...wrong].join('. '), !wrong.length];
}

/** 올린 영상이나 소리. 크기와 길이는 브라우저가 파일을 읽은 뒤에 앎. */
const player = (tag) => (item, up, say) => {
  const v = el(tag, { src: up.url, controls: true, preload: 'metadata', playsInline: true });
  v.setAttribute('aria-label', `받은 ${item.title}`);
  const tell = (...note) => { if (v.isConnected) say(...note); }; // 다른 판으로 바뀐 뒤에 온 소식은 버림
  const cannot = () => tell('이 브라우저에서는 재생되지 않지만 파일은 그대로 있음', true);
  v.addEventListener('loadedmetadata', () => {
    if (tag === 'video') return v.videoWidth ? tell(...filmNote(item, v)) : cannot();
    return tell(Number.isFinite(v.duration) ? `${v.duration.toFixed(1)}초` : '올림', true);
  });
  v.addEventListener('error', cannot);
  return v;
};

const SOUND = { type: 'audio/', accept: 'audio/*,video/*', what: '소리 파일이나 소리가 든 영상', show: player('audio') };
const FILM = { type: 'video/', accept: 'video/mp4,video/quicktime,video/webm,.mov', what: 'MP4, MOV, WebM 영상', show: player('video') };
const TAKES = {
  image: { type: 'image/', accept: 'image/png,image/jpeg,image/webp', what: 'PNG, JPG, WebP 그림', show: (item, up, say) => { say(...pictureNote(item, up)); return el('img', { src: up.url, alt: `받은 ${item.title}` }); } },
  video: FILM, final: FILM, voice: SOUND, music: SOUND,
};

const sending = {}; // 칸마다 올리는 중인 요청과 그 차례
const TAB = Math.random().toString(36).slice(2);
let picked = 0;

/** 얼마나 올라갔는지 알 수 있는 것은 XMLHttpRequest 뿐임. 같은 칸에 새 파일을 고르면 앞의 것은 그만두고 null 을 줌. */
function post(id, file, progress) {
  picked += 1;
  const turn = picked;
  if (sending[id]) sending[id].abort();
  return new Promise((ok, no) => {
    const r = new XMLHttpRequest();
    sending[id] = r;
    r.open('POST', `api/upload/${id}`);
    r.responseType = 'json';
    r.setRequestHeader('content-type', 'application/octet-stream');
    r.setRequestHeader('x-pick', `${TAB}.${turn}`); // 끊어도 다 보낸 파일은 서버에 닿으므로 어느 것이 나중인지 알림
    r.upload.addEventListener('progress', (e) => progress(Math.floor((e.loaded / e.total) * 100)));
    r.addEventListener('load', () => (r.status === 200 ? ok(r.response) : no(new Error((r.response || {}).error || '저장하지 못함'))));
    r.addEventListener('abort', () => ok(null));
    r.addEventListener('error', () => no(new Error('올리지 못함. 서버가 켜져 있는지 확인하고 다시 올림')));
    r.send(file);
  });
}

async function send(id, take, file, say) {
  if (!file) return say(`${take.what}만 받음`, false);
  const kind = file.type.split('/')[0];
  if (kind && !take.accept.includes(`${kind}/`)) return say(`${take.what}만 받음: ${file.name}`, false);
  say('올리는 중', true);
  try {
    const got = await post(id, file, (p) => say(`올리는 중 ${p}%`, true));
    if (!got) return undefined;
    files[id] = got;
    redraw();
  } catch (e) {
    say(e.message, false);
  }
  return undefined;
}

/** 올리는 칸: 파일 고르기, 끌어 놓기, 칸을 누르고 Ctrl+V. */
function dropZone(id, item, kind, empty) {
  const take = TAKES[kind];
  const input = el('input', { type: 'file', accept: take.accept, hidden: true });
  const pick = el('button', { type: 'button' });
  const seen = el('div', { className: 'view' });
  const told = el('p', { className: 'told' });
  told.setAttribute('role', 'status');
  const zone = el('div', { className: 'drop', tabIndex: 0 }, seen, told, el('div', { className: 'ways' }, pick, '끌어 놓거나, 이 칸을 누르고 Ctrl+V'),
    el('p', { className: 'away', textContent: LOCAL ? '파일로 연 페이지에서는 올릴 수 없음. serve 로 띄운 주소에서 올림' : '서버가 꺼져 있어 올릴 수 없음' }), input);
  zone.setAttribute('role', 'group');
  zone.setAttribute('aria-label', `${item.title} 올리는 칸`);
  const say = (text, ok) => { told.textContent = text; told.classList.toggle('bad', !ok); };
  const over = (on) => (e) => { e.preventDefault(); zone.classList.toggle('over', on); };
  pick.addEventListener('click', () => input.click());
  input.addEventListener('change', () => { send(id, take, input.files[0], say); input.value = ''; });
  zone.addEventListener('dragover', over(true));
  zone.addEventListener('dragleave', over(false));
  zone.addEventListener('drop', (e) => { over(false)(e); send(id, take, e.dataTransfer.files[0], say); });
  zone.addEventListener('paste', (e) => { e.preventDefault(); send(id, take, [...e.clipboardData.files].find((f) => f.type.startsWith(take.type)), say); });
  let shown;
  redraws.push(() => { // 새 판이 왔을 때만 다시 그려, 보던 영상과 올리지 못한 까닭을 지우지 않음
    const url = (files[id] || {}).url || null;
    if (url === shown) return;
    shown = url;
    pick.textContent = url ? '다른 판 올리기' : '파일 고르기';
    say('', true);
    seen.replaceChildren(url ? take.show(item, files[id], say) : el('span', { textContent: empty }));
  });
  return zone;
}

const fixing = (x) => Boolean(x.fix && files[x.id] && files[x.id].n === x.fix.of);
const waits = (x) => x.pictures.filter((p) => p.from !== 'layout' && !files[p.id]);
function statusOf(x) {
  if (fixing(x)) return ['fix', '고칠 차례'];
  if (files[x.id]) return ['done', `${files[x.id].n}판 올림`];
  const [first] = waits(x);
  return first ? ['wait', `${titleOf(first.id)} 먼저`] : ['next', '만들 차례'];
}

function mendBox(x) {
  if (!x.fix) return null;
  const list = attach(x, x.fix.pictures);
  const box = el('div', { className: 'mend' }, el('h4', { textContent: `${x.fix.of}판을 보고 고침` }), el('p', { textContent: `${x.fix.why}. 아래 글을 보내고, 받은 것을 위 칸에 올림` }),
    el('div', { className: list ? 'body' : 'body bare' }, list, paper('고치는 글', x.fix.prompt)));
  redraws.push(() => { box.hidden = !fixing(x); });
  return box;
}

function choices(x) {
  const { name = '', model = '' } = x.service || {};
  const rows = [['보낼 곳', model && model.startsWith(name) ? model : `${name} ${model || ''}`.trim()], ['비율', x.ratio], ['길이', x.seconds && `${x.seconds}초`]].filter(([, v]) => v);
  return el('dl', { className: 'pick' }, ...rows.map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v }))));
}

function card(x) {
  const state = el('span');
  redraws.push(() => { const [name, text] = statusOf(x); state.className = `state ${name}`; state.textContent = text; });
  const list = attach(x, x.pictures);
  const said = x.say ? [x.voice ? `해설로 따로 받을 말: ${x.say}` : `들려야 할 말: ${x.say}`] : [];
  return el('section', { className: 'card', id: x.id },
    el('header', {}, el('h3', { textContent: x.title }), state), choices(x),
    ...[x.service && x.service.how, x.service && x.service.note].filter(Boolean).map((text) => el('p', { className: 'how', textContent: text })),
    el('div', { className: list ? 'body' : 'body bare' }, list,
      el('div', {}, paper('보낼 글', x.prompt), bullets('글의 뜻', x.meaning)),
      el('div', {}, el('div', { className: 'step' }, el('h4', { textContent: '받은 것' })), dropZone(x.id, x, x.kind, `받은 ${KIND[x.kind]}을 여기에 올림`), bullets('살필 곳', [...x.look, ...x.text.map((t) => `화면 글자: ${t}`), ...said]))),
    mendBox(x));
}

function filmCard() {
  const link = el('a', { textContent: '완성본 내려받기' });
  redraws.push(() => { const up = files.final; link.hidden = !up; if (up) Object.assign(link, { href: up.url, download: up.name || up.url.split('/').pop(), target: LOCAL ? '_blank' : '' }); });
  return el('section', { className: 'card film', id: 'final' }, dropZone('final', { title: '완성본', ratio: view.ratio, keep: null }, 'final', '조각을 합치면 여기에 보임. 다른 곳에서 합친 영상은 올림'), el('p', { className: 'how' }, link));
}

function navLink(x) {
  const small = el('small');
  const a = el('a', { href: `#${x.id}` }, x.title, small);
  redraws.push(() => { const [name, text] = statusOf(x); a.className = name; small.textContent = text; });
  return el('li', {}, a);
}

function build() {
  const [nav, main] = [document.querySelector('nav'), document.querySelector('main')];
  for (const kind of Object.keys(KIND)) {
    const list = view.items.filter((x) => x.kind === kind);
    if (!list.length) continue;
    nav.append(el('h2', { textContent: KIND[kind] }), el('ul', {}, ...list.map(navLink)));
    main.append(el('h2', { textContent: `${KIND[kind]} 만들기` }), el('p', { className: 'lead', textContent: LEAD[kind] }), ...list.map(card));
  }
  nav.append(el('h2', { textContent: '완성본' }), el('ul', {}, el('li', {}, el('a', { href: '#final', textContent: '합친 영상' }))));
  main.append(el('h2', { textContent: '완성본' }), el('p', { className: 'lead', textContent: '끝까지 보고 들음. 공개할 때는 AI 로 만들었다고 밝힘.' }), filmCard());
}

function redraw() {
  const done = view.items.filter((x) => files[x.id]).length;
  document.querySelector('.count').textContent = `${view.items.length}개 중 ${done}개 올림${files.final ? '. 완성본 있음' : ''}`;
  redraws.forEach((f) => f());
}

let built = null;
function newPage(stamp) {
  const box = document.querySelector('.alert');
  if (built === null) built = stamp;
  if (built === stamp || !box.hidden) return;
  const b = el('button', { type: 'button', textContent: '새로 고침' });
  b.addEventListener('click', () => location.reload());
  box.replaceChildren('보낼 내용이 바뀜', b);
  box.hidden = false;
}

/** 다른 곳에서 넣은 파일과 합친 완성본을 가져옴. */
async function refresh() {
  try {
    const got = await (await fetch('api/state')).json();
    document.body.classList.remove('closed');
    newPage(got.built);
    for (const id of Object.keys(files)) if (!got.files[id]) delete files[id];
    Object.assign(files, got.files);
    redraw();
  } catch {
    document.body.classList.add('closed');
  }
}

document.title = view.title;
document.querySelector('h1').textContent = view.title;
document.querySelector('.spec').textContent = `${view.ratio}, ${view.size.join('x')}, 완성본 ${view.length}초`;
build();
redraw();
for (const kind of ['dragover', 'drop']) document.addEventListener(kind, (e) => e.preventDefault()); // 칸을 빗나간 파일이 페이지를 덮지 않게
if (LOCAL) document.body.classList.add('file');
else {
  refresh();
  window.addEventListener('focus', refresh);
  setInterval(() => { if (!document.hidden) refresh(); }, 5000);
}
