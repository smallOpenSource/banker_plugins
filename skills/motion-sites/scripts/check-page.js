// check-page.py 가 페이지 안에서 부르는 함수들. 값을 돌려주는 식 하나다(page.evaluate 로 넣음). 페이지의 글과 자리를 재기만 하고 고치지 않는다.
(() => {
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "OPTION", "TITLE"]);
  const css = (el) => getComputedStyle(el);
  const up = (el) => { const list = []; for (let e = el; e && e.nodeType === 1; e = e.parentElement) list.push(e); return list; };
  const squash = (s) => (s || "").replace(/\s+/g, " ").trim();
  const nameOf = (el) => el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + [...el.classList].slice(0, 2).map((c) => "." + c).join("");
  const pathOf = (el) => up(el).map((e) => e.tagName + [...(e.parentElement?.children || [])].indexOf(e)).join("/");

  // 색 글자(rgb, oklch, color() ...)를 [r, g, b, a] 로
  const pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  const colors = new Map();
  function rgba(text) {
    if (!colors.has(text)) {
      pen.clearRect(0, 0, 1, 1); pen.fillStyle = "#000"; pen.fillStyle = text; pen.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data;
      colors.set(text, [r, g, b, a / 255]);
    }
    return colors.get(text);
  }

  function* textNodes(root) {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const el = walk.currentNode.parentElement;
      if (el && !SKIP.has(el.tagName) && !el.closest("svg, noscript") && squash(walk.currentNode.data)) yield [walk.currentNode, el];
    }
  }
  const opacityOf = (el) => up(el).reduce((o, e) => o * Number(css(e).opacity), 1);
  const shown = (el) => css(el).visibility === "visible" && el.getClientRects().length > 0;

  // 넘침을 자르는 조상들과 겹치는 자리. fixed 는 조상이 자르지 않고, absolute 는 자리를 잡아 주지 않는 조상이 자르지 않는다
  function clipOf(el) {
    let box = [-1e6, -1e6, 1e6, 1e6], pos = css(el).position;
    for (const e of up(el).slice(1)) {
      if (pos === "fixed") break;
      const c = css(e), holds = pos !== "absolute" || c.position !== "static" || c.transform !== "none";
      if (holds && e !== document.body && e !== document.documentElement && (c.overflowX !== "visible" || c.overflowY !== "visible")) box = meet(box, boxOf(e.getBoundingClientRect()));
      if (holds) pos = c.position;
    }
    return box;
  }
  const boxOf = (r) => [r.left, r.top, r.right, r.bottom];
  const meet = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
  const area = (b) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
  const VIEW = () => [0, 0, innerWidth, innerHeight];

  const pinned = (el) => up(el).find((e) => /^(fixed|sticky)$/.test(css(e).position)) || null;
  // 고정된 요소가 글 뒤를 가리는 바탕을 가졌는지
  const backed = (el, root) => up(el).slice(0, up(el).indexOf(root) + 1).some((e) => { const c = css(e); return rgba(c.backgroundColor)[3] > 0.5 || c.backgroundImage !== "none" || (c.backdropFilter || "none") !== "none"; });
  const topAt = (b) => document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, (b[0] + b[2]) / 2)), Math.min(innerHeight - 1, Math.max(0, (b[1] + b[3]) / 2)));
  // 다른 고정 요소가 이 자리를 (귀퉁이라도) 덮고 지나가는 중인지
  const crossed = (el, root, [l, t, r, b]) => [[l, t, l + 2, t + 2], [r - 2, t, r, t + 2], [l, b - 2, l + 2, b], [r - 2, b - 2, r, b], [l, t, r, b]].some((box) => {
    const hit = topAt(box), over = hit && !el.contains(hit) && pinned(hit);
    return Boolean(over && over !== root && !over.contains(el));
  });
  const moving = (b) => [...document.querySelectorAll("video, canvas")].some((v) => shown(v) && area(meet(b, boxOf(v.getBoundingClientRect()))) > 0);

  function facts(el, box) {
    const c = css(el), root = pinned(el), hit = topAt(box), size = parseFloat(c.fontSize);
    const chain = up(el).map(css), own = hit && (el.contains(hit) || hit.contains(el)) && !(root && !root.contains(hit));
    return {
      box, name: nameOf(el), root: root ? pathOf(root) : null, rootName: root ? nameOf(root) : null, backed: root ? backed(el, root) : false,
      onTop: Boolean(own), over: own || !hit ? null : nameOf(hit), overPinned: crossed(el, root, box),
      large: size >= 24 || (size >= 18.66 && Number(c.fontWeight) >= 700), moving: moving(box),
      unsure: c.textShadow !== "none" || chain.some((x) => x.mixBlendMode !== "normal"),
      cutOut: chain.some((x) => x.clipPath !== "none" || (x.maskImage || "none") !== "none"), fill: chain.some((x) => x.webkitBackgroundClip === "text"),
      decor: Boolean(el.closest('[aria-hidden="true"]') && !el.closest("a, button, [role=button], [role=tab]")) || Boolean(el.closest(":disabled")),
    };
  }

  // 글 노드의 글자마다 자리. at 은 노드 안의 차례이고 빈칸은 뺀다
  function letters(node) {
    const range = document.createRange(), out = [];
    let at = 0;
    for (const c of node.data.slice(0, 4000)) {
      range.setStart(node, at);
      range.setEnd(node, at + c.length);
      if (c.trim()) out.push({ c, at, box: boxOf(range.getBoundingClientRect()) });
      at += c.length;
    }
    return out;
  }
  // 글자 위에 놓인 것: 이 글이 맨 위면 own. 고정된 것이 걸친 자리는 스크롤하면 달라지므로 passing
  function overLetter(el, box) {
    const hit = topAt(box), own = !hit || el.contains(hit) || hit.contains(el);
    return { own, passing: !own && Boolean(pinned(el) || pinned(hit)) };
  }
  // 말줄임표로 줄인 글은 글자의 자리에 다른 글자가 그려진다
  const shortened = (el) => up(el).some((e) => css(e).textOverflow === "ellipsis" || (css(e).webkitLineClamp || "none") !== "none");
  const inside = ([l, t, r, b], box) => (l + r) / 2 >= box[0] && (l + r) / 2 <= box[2] && (t + b) / 2 >= box[1] && (t + b) / 2 <= box[3];

  // 지금 창에 보이는 글줄마다 자리와 색
  function lines() {
    const out = [];
    for (const [node, el] of textNodes(document.body)) {
      const alpha = opacityOf(el);
      if (!shown(el) || alpha < 0.15) continue;
      const range = document.createRange(), clip = meet(clipOf(el), VIEW());
      let all = null;
      range.selectNodeContents(node);
      [...range.getClientRects()].forEach((r, i) => {
        const full = boxOf(r), box = meet(full, clip);
        if (r.width < 5 || r.height < 6 || area(box) < 0.7 * area(full)) return;
        const [red, green, blue, a] = rgba(css(el).webkitTextFillColor || css(el).color);
        all ??= letters(node);
        out.push({ kind: "text", cells: all.filter((x) => inside(x.box, box)).map((x) => ({ ...x, ...overLetter(el, x.box) })), shortened: shortened(el), key: pathOf(el) + "|" + [...el.childNodes].indexOf(node) + "|" + i, text: squash(node.data).slice(0, 40), color: [red, green, blue, a * alpha], ...facts(el, box) });
      });
    }
    return out;
  }
  // 글 없이 그림(svg, 가상 요소)만 있는 단추
  function icons() {
    return [...document.querySelectorAll("a, button, [role=button], [role=tab]")].filter((el) => shown(el) && !squash(el.innerText) && !el.querySelector("img, video") && opacityOf(el) > 0.15).flatMap((el) => {
      const box = meet(boxOf((el.querySelector("svg") || el).getBoundingClientRect()), VIEW());
      return area(box) < 60 ? [] : [{ kind: "icon", key: pathOf(el), text: squash(el.getAttribute("aria-label") || el.title) || "이름 없음", color: null, ...facts(el, box) }];
    });
  }

  const STILL = "*,*::before,*::after{transition:none!important;animation-play-state:paused!important}";
  const BARE = "*,*::before,*::after{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;-webkit-text-stroke-color:transparent!important;text-decoration-color:transparent!important}a svg,button svg,[role=button] svg,[role=tab] svg{visibility:hidden!important}";
  function style(mode) {
    document.getElementById("banker-check-style")?.remove();
    if (!mode) return;
    const s = Object.assign(document.createElement("style"), { id: "banker-check-style" });
    s.textContent = STILL + (mode === "bare" ? BARE : "");
    document.documentElement.append(s);
  }

  // 화면을 스크롤하는 요소. 문서가 아니면 창의 6할이 넘는 안쪽 요소
  function scroller() {
    const doc = document.scrollingElement || document.documentElement;
    if (doc.scrollHeight > innerHeight + 4 && !/hidden|clip/.test(css(document.documentElement).overflowY + css(document.body).overflowY)) return doc;
    return [...document.querySelectorAll("body, body *")].find((e) => /auto|scroll/.test(css(e).overflowY) && e.scrollHeight > e.clientHeight + 50 && e.clientHeight > innerHeight * 0.6 && e.clientWidth > innerWidth * 0.6) || doc;
  }
  const scrollMax = () => { const s = scroller(); return Math.max(0, s.scrollHeight - s.clientHeight); };
  function scrollTo(y) { const s = scroller(); s.scrollTo({ top: y, behavior: "instant" }); return s.scrollTop; }

  const endless = () => new Set(document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime === Infinity).map((a) => a.effect.target));
  const busy = () => document.getAnimations().filter((a) => a.playState === "running" && a.effect?.getComputedTiming().endTime !== Infinity).length;
  // 화면의 상태를 가르는 글: 보이는 글, 보이는 그림, 넓은 요소의 배경, 고른 표시
  function signature() {
    const loop = endless(), parts = new Set();
    for (const [node, el] of textNodes(document.body)) {
      if (!shown(el) || opacityOf(el) < 0.5 || up(el).some((e) => loop.has(e))) continue;
      const r = boxOf(el.getBoundingClientRect());
      if (area(meet(r, clipOf(el))) > 0.4 * area(r)) parts.add(squash(node.data));
    }
    for (const el of document.querySelectorAll("body, body *")) {
      const mark = ["aria-current", "aria-selected", "aria-expanded"].map((k) => el.getAttribute(k)).join();
      if (mark !== ",,") parts.add(pathOf(el) + mark);
      if (el.offsetWidth * el.offsetHeight < innerWidth * innerHeight * 0.25 || !shown(el) || opacityOf(el) < 0.5 || loop.has(el)) continue;
      const r = boxOf(el.getBoundingClientRect());
      if (r[2] > 1 && r[0] < innerWidth - 1) parts.add([el.currentSrc || "", css(el).backgroundColor, css(el).backgroundImage].join());
    }
    return [...parts].sort().join("\n");
  }

  // 눌러서 상태를 바꿀 만한 것. 폼 안의 것과 다른 곳으로 가는 링크는 누르지 않는다
  let found = [];
  function controls() {
    const all = document.querySelectorAll('button, [role=tab], [role=button], summary, a[href="#"], [data-slide], [data-index]');
    found = [...all].filter((el) => shown(el) && !el.closest("form, :disabled") && !(el.tagName === "A" && el.getAttribute("href") !== "#") && ![...all].some((o) => o !== el && el.contains(o)));
    return found.map((el) => squash(el.getAttribute("aria-label") || el.innerText || el.title).slice(0, 20) || nameOf(el));
  }
  function reach(i) { found[i]?.scrollIntoView({ block: "center", behavior: "instant" }); return scroller().scrollTop; }
  function press(i) { found[i]?.click(); }
  function middle(i) { const r = found[i]?.getBoundingClientRect(); return r && r.width ? [r.left + r.width / 2, r.top + r.height / 2] : null; }

  // 본문의 글을 화면의 줄로: 블록이 바뀌거나 <br> 이면 새 줄. { el: 줄이 든 블록, text }
  function written() {
    const texts = new Map(textNodes(document.body)), walk = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT), out = [];
    const block = (e) => !/^(inline|contents)/.test(css(e).display);
    let line = null;
    while (walk.nextNode()) {
      const node = walk.currentNode, from = texts.get(node);
      if (node.nodeType === 1 && (node.tagName === "BR" || block(node))) line = null;
      if (!from) { if (line && node.nodeType === 3 && !squash(node.data)) line.text += " "; continue; }
      const el = up(from).find(block) || from;
      (/^(pre|break)/.test(css(from).whiteSpace) ? node.data.split("\n") : [node.data]).forEach((part, i) => {
        if (i || line?.el !== el) out.push(line = { el, text: "" });
        line.text += part;
      });
    }
    return out.map((l) => ({ el: l.el, text: squash(l.text) })).filter((l) => l.text);
  }
  // 페이지에 적힌 글줄(숨은 슬라이드도). marked 는 그 줄에 [확인 필요] 로 밝힌 것, label 은 메뉴와 단추의 이름이나 꾸밈
  function blocks() {
    const mark = /\[[^\]]*확인\s*필요[^\]]*\]/, list = written();
    // 이름표("평일")는 바로 뒤의 값이 [확인 필요] 면 밝힌 것. 다른 것을 밝힌 줄("[확인 필요] 휴무일")은 dt 와 th 의 값일 때만
    const label = ({ el, text }, next) => !/\d/.test(text) && next && el.nextElementSibling?.contains(next.el) && mark.test(next.text) && (/^(DT|TH)$/.test(el.tagName) || !next.text.replace(mark, "").trim());
    const head = [...document.head.querySelectorAll('title, meta[name="description"]')].map((el) => ({ el, text: squash(el.content || el.textContent) })).filter((l) => l.text);
    return [...head.map((l) => [l]), ...list.map((l, i) => [l, list[i + 1]])].map(([l, next]) => ({ text: l.text, name: nameOf(l.el), marked: mark.test(l.text) || Boolean(label(l, next)), label: Boolean(l.el.closest("nav, button, [role=button], [role=tab], [aria-hidden=true]")) }));
  }
  // 가게 이름이 적힐 만한 자리의 글: og:site_name, 로고, 창 제목
  function names() {
    const logos = [...document.querySelectorAll(".logo, .brand, [class$=-logo], [class$=-brand], [class*=brand-name], #logo")].map((el) => el.textContent);
    return [document.querySelector('meta[property="og:site_name"]')?.content, ...logos, document.title].map(squash).filter((x) => x && x.length <= 80);
  }
  function layout() {
    const d = document.documentElement, clipped = /hidden|clip/.test(css(d).overflowX + css(document.body).overflowX), w = d.clientWidth;
    const wide = clipped || d.scrollWidth <= w + 1 ? [] : [...document.querySelectorAll("body *")].filter((e) => shown(e) && e.getBoundingClientRect().right > w + 1).slice(0, 3).map(nameOf);
    return { over: clipped ? 0 : Math.max(0, d.scrollWidth - w), wide, viewport: Boolean(document.querySelector('meta[name="viewport"]')) };
  }

  // 두 그림(글이 있는 것, 글을 숨긴 것)에서 글줄마다 명암비를 잰다. 빈 페이지에서 부른다
  async function measure({ shot, bare, items }) {
    const load = async (b64) => {
      const img = new Image();
      img.src = "data:image/png;base64," + b64;
      await img.decode();
      const g = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height }).getContext("2d", { willReadFrequently: true });
      g.drawImage(img, 0, 0);
      return g;
    };
    const lin = Array.from({ length: 256 }, (_, v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    const lum = (r, g, b) => 0.2126 * lin[Math.round(r)] + 0.7152 * lin[Math.round(g)] + 0.0722 * lin[Math.round(b)];
    const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const [A, B] = [await load(shot), await load(bare)];
    const at = (list, p) => list[Math.min(list.length - 1, Math.floor(p * list.length))];
    // 이 화소가 글의 색으로 칠해졌는지: 바탕에서 글의 색 쪽으로 절반쯤 넘게 옮겨 간 화소. 같은 자리의 다른 글은 색이 달라 걸러진다
    const inked = (now, under, ink) => {
      const to = ink.map((v, k) => v - under[k]), by = now.map((v, k) => v - under[k]), size = to.reduce((s, v) => s + v * v, 0);
      if (size < 400) return false;
      const t = by.reduce((s, v, k) => s + v * to[k], 0) / size;
      return t > 0.45 && Math.hypot(...by.map((v, k) => v - t * to[k])) < 45;
    };
    // 글자 하나: 글의 색과 그 자리 바탕의 명암비(가운데 값)와, 글이 그 자리에 정말 그려졌는지(두 그림이 다른지)
    const cell = (color, [l, t, r, b]) => {
      const x = Math.max(0, Math.floor(l)), y = Math.max(0, Math.floor(t)), w = Math.max(1, Math.ceil(r) - x), h = Math.max(1, Math.ceil(b) - y);
      const d = B.getImageData(x, y, w, h).data, now = A.getImageData(x, y, w, h).data, step = 4 * Math.max(1, Math.floor((w * h) / 400)), all = [];
      const inkedHere = d.some((v, i) => Math.abs(v - now[i]) > 24);
      for (let i = 0; i < d.length; i += step) all.push(ratio(lum(...[0, 1, 2].map((k) => color[k] * color[3] + d[i + k] * (1 - color[3]))), lum(d[i], d[i + 1], d[i + 2])));
      return { ratio: at(all.sort((p, q) => p - q), 0.5), inked: inkedHere };
    };
    return items.map(({ box, color, cells = [] }) => {
      const x = Math.floor(box[0]), y = Math.floor(box[1]), w = Math.max(1, Math.ceil(box[2]) - x), h = Math.max(1, Math.ceil(box[3]) - y);
      const a = A.getImageData(x, y, w, h).data, b = B.getImageData(x, y, w, h).data, paint = [], back = [], sum = [0, 0, 0];
      let own = 0;
      const step = 4 * Math.max(1, Math.floor((w * h) / 6000)); // 큰 글줄은 화소 6천 개만
      for (let i = 0; i < b.length; i += step) {
        const under = lum(b[i], b[i + 1], b[i + 2]), ink = color && [0, 1, 2].map((k) => color[k] * color[3] + b[i + k] * (1 - color[3]));
        if (ink && inked([a[i], a[i + 1], a[i + 2]], [b[i], b[i + 1], b[i + 2]], ink)) own++;
        paint.push(ratio(lum(a[i], a[i + 1], a[i + 2]), under));
        if (!color) continue;
        back.push(ratio(lum(...ink), under));
        [0, 1, 2].forEach((k) => { sum[k] += b[i + k]; });
      }
      paint.sort((p, q) => p - q); back.sort((p, q) => p - q);
      return { cells: cells.map((x) => ({ ...x, ...cell(color, x.box) })), painted: at(paint, 0.985), drawn: color ? own / paint.length > 0.004 : at(paint, 0.985) >= 1.25, low: at(back, 0.1), mid: at(back, 0.5), high: at(back, 0.9), back: sum.map((v) => Math.round(v / Math.max(1, back.length))) };
    });
  }

  return { lines: () => [...lines(), ...icons()], style, scrollMax, scrollTo, busy, signature, controls, reach, press, middle, blocks, names, layout, measure };
})()
