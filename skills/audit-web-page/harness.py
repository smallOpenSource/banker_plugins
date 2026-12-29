#!/usr/bin/env python
"""audit-web-page 재사용 하니스 (playwright sync·번들 chromium·swiftshader).

실행(예시 — 대상 환경에 맞게):
  DISPLAY=$DISPLAY PLAYWRIGHT_BROWSERS_PATH=$PLAYWRIGHT_BROWSERS_PATH \
  AUDIT_URL=https://127.0.0.1:<port>/ AUDIT_OUT=<스크린샷 폴더> AUDIT_LIMIT=300 \
    python harness.py   # playwright sync_api 설치된 python

설계:
  - headless + ANGLE/SwiftShader → WebGL(Phaser 등) 캔버스가 검정 안 되고 렌더된다
    (Xvfb mesa만으론 'Framebuffer Incomplete Attachment' → 검정).
  - ignore_https_errors=True → 자체서명/호스트불일치 cert·wss 허용.
  - 모든 wait timeout·모든 루프 deadline 바운드. 전체 한도(AUDIT_LIMIT 초)는 하니스가 스스로 지킨다.
  - 하니스는 목록과 증거만 모은다. 확인함은 부르는 쪽이 증거를 읽고 mark 로 적는다.
  - 이 파일은 ★템플릿: 그대로 돌리면 목록만 나온다. checks() 를 대상 앱에 맞게 채워 다시 돌린다.
  - 종료 코드: 0 통과, 1 실패 있음, 2 실패는 없지만 판정하지 않은 항목이 남았거나 목록이 비었음.
  - 캔버스 비주얼 정량분석은 PIL 필요 → PIL 설치된 별도 python으로 실행
    (ImageChops.difference로 변화 격리).
"""

import base64
import math
import os
import re
import sys
import tempfile
import threading
import time
import traceback
import zlib
from collections import Counter
from urllib.parse import urlsplit

URL = os.environ.get("AUDIT_URL", "https://127.0.0.1:33006/")
OUT = os.environ.get("AUDIT_OUT") or os.path.join(tempfile.gettempdir(), "audit_shots")
# ★첫 화면이 스스로 부르는 요청 가운데 실패가 맞는 것. 예: [("/session", 401)]
FIRST = []
LIMIT = float(os.environ.get("AUDIT_LIMIT") or 300)  # 전체 한도(초)

LAUNCH_ARGS = [
    "--use-gl=angle",
    "--use-angle=swiftshader",  # ★WebGL 렌더 완성(검정 방지).
    "--enable-unsafe-swiftshader",
    "--no-sandbox",
]

TODO, DONE, FAILED = "판정 안 함", "확인함", "실패"
UNKNOWN, SKIPPED = "확인하지 못함", "누르지 않음"
STEP_MS = 3000  # 동작 하나의 한도
WATCH_MS = 1000  # 동작 앞과 뒤에 똑같이 지켜보는 시간
ANSWER_SEC = 5  # 동작 뒤에 요청의 답을 기다리는 한도
READY_SEC = 10  # 처음에 항목 수가 멈추기를 기다리는 한도
SHOTS_SEC = 60  # 한 번에 그림을 찍는 데 쓰는 한도
SAME_LINE = 10  # 옮길 줄 하나에 묶는 그림의 한도

# 모든 요소를 받아 누를 것과 볼 것을 고른다. 요소마다 WeakMap 에 번호를 매겨 이름이 같아도 가른다.
COLLECT_JS = r"""els => {
  const slot = Symbol.for("audit-web-page");
  const memo = window[slot] || (window[slot] = { doc: Math.random().toString(36).slice(2), ids: new WeakMap(), next: 1 });
  const idOf = (e) => memo.ids.get(e) || (memo.ids.set(e, memo.next), memo.next++);
  const NATIVE = "button, summary, input:not([type=hidden]), select, textarea, a[href], area[href]";
  const FIELD = /^(textbox|searchbox|spinbutton|slider|combobox)$/;
  const PRESS = /^(button|link|option|radio|switch|tab|checkbox|treeitem|menuitem|menuitemcheckbox|menuitemradio)$/;
  const up = (e) => e.parentElement || e.getRootNode().host;
  const whole = new Set(), found = []; // whole: 안쪽까지 한 항목인 요소
  els.forEach((e, index) => {
    const tag = e.localName, parent = up(e), css = getComputedStyle(e), box = e.getBoundingClientRect();
    const role = (e.getAttribute("role") || "").trim().split(/\s+/)[0].toLowerCase();
    const push = tag === "input" && ["button", "submit", "reset", "image"].includes(e.type);
    const single = e.matches(NATIVE) || PRESS.test(role) || FIELD.test(role);
    const outer = parent && !["html", "body"].includes(parent.localName) && getComputedStyle(parent).cursor === "pointer";
    const pointer = css.cursor === "pointer" && !outer && !["html", "body"].includes(tag) && !(tag === "label" && e.control);
    const editable = e.isContentEditable && !(parent && parent.isContentEditable);
    const inside = whole.has(parent);
    if (single || inside) whole.add(e);
    const kinds = [];
    if (single || editable || e.hasAttribute("onclick") || (e.hasAttribute("tabindex") && e.tabIndex >= 0) || (pointer && !inside)) {
      const field = ["select", "textarea"].includes(tag) || (tag === "input" && !push) || editable || FIELD.test(role);
      kinds.push(field ? "입력" : ["a", "area"].includes(tag) || role === "link" ? "링크" : "버튼");
    }
    const back = (/url\("?([^")]+)/.exec(css.backgroundImage) || [])[1];
    const big = box.width >= 32 && box.height >= 32; // 아이콘과 점은 뺀다
    if (["video", "audio"].includes(tag)) kinds.push("영상");
    else if (["img", "canvas", "object", "embed"].includes(tag) && (big || box.width > 2 || !box.width)) kinds.push("그림");
    else if (big && ((tag === "svg" && !(parent && parent.closest("svg"))) || back)) kinds.push("그림");
    if (!kinds.length) return;
    const label = e.labels && e.labels[0] && e.labels[0].cloneNode(true);
    if (label) label.querySelectorAll("input, select, textarea, button").forEach((x) => x.remove());
    const inner = e.querySelector("img[alt]"), href = e.href && (e.href.baseVal || e.href);
    for (const kind of kinds) {
      const to = String((kind === "링크" ? href : ["그림", "영상"].includes(kind) ? e.src || e.currentSrc || back : "") || "");
      const named = (text) => ([e.getAttribute("aria-label"), label && label.textContent, push && e.value, text && e.innerText, e.getAttribute("alt"), inner && inner.alt, e.getAttribute("title"),
        e.getAttribute("placeholder"), e.getAttribute("name"), e.id, e.getAttribute("class")].find((x) => x && x.trim()) || tag).trim().replace(/\s+/g, " ");
      // face 는 같은 요소가 다른 것으로 바뀌었는지 견주는 이름. 입력에서는 넣은 글을 뺀다.
      found.push({ uid: `${memo.doc}:${idOf(e)}:${kind}`, index, kind, to, id: e.id, choice: tag === "select", face: named(kind !== "입력"),
        name: named(!["select", "textarea"].includes(tag)).slice(0, 60),
        visible: box.width > 0 && box.height > 0 && css.visibility !== "hidden", disabled: e.matches(":disabled") });
    }
  });
  return found;
}"""
SNAPSHOT_JS = """() => {
  const value = (e) => e.type === "password" ? "*".repeat(e.value.length)
    : ["checkbox", "radio"].includes(e.type) ? (e.checked ? "켜짐" : "꺼짐") : e.value;
  const fields = [...document.querySelectorAll("input:not([type=hidden]), select, textarea")];
  return [(document.body ? document.body.innerText : "").split("\\n").filter((x) => x.trim()),
    fields.map((e, i) => `입력 ${i + 1} 값: ${value(e)}`), document.documentElement.outerHTML];
}"""
# 테두리와 둥근 모서리를 뺀 안쪽 자리. 그림을 3초 안에 불러오지 못하면 그 까닭을 준다.
IMAGE_JS = """async (e) => {
  const c = getComputedStyle(e), n = (k) => parseFloat(c[k]) || 0, round = Math.ceil(n("borderTopLeftRadius") * 0.3);
  const side = (s) => n(`border${s}Width`) + n(`padding${s}`) + round;
  const late = new Promise((done) => setTimeout(() => done("3초 안에 불러오지 못함"), 3000));
  const why = e.decode ? await Promise.race([e.decode().then(() => "", () => "그림을 불러오지 못함"), late]) : "";
  return { why, left: side("Left"), top: side("Top"), right: side("Right"), bottom: side("Bottom") };
}"""
# 화면의 스크립트보다 먼저 돌아 canvas 에 그리는 글자를 적어 둔다. 원래 함수를 먼저 그대로 부르고, 적다가 난 오류는 삼킨다.
# 지우거나 불투명한 색으로 덮은 자리, 크기를 다시 정한 canvas 의 글자는 뺀다. fill() 로 덮은 것은 알지 못한다.
WATCH_JS = r"""(() => {
  const slot = Symbol.for("audit-web-page:drawn"), two = window.CanvasRenderingContext2D && CanvasRenderingContext2D.prototype;
  if (!two || window[slot]) return;
  const seen = new WeakMap(), { getTransform, measureText } = two;
  Object.defineProperty(window, slot, { value: seen });
  const after = (owner, name, note) => {
    const was = Object.getOwnPropertyDescriptor(owner, name);
    if (!was || typeof was.value !== "function") return;
    Object.defineProperty(owner, name, { ...was, value: new Proxy(was.value, { apply(f, self, args) {
      const out = Reflect.apply(f, self, args);
      try { note(self, args, out); } catch (e) { /* 화면의 동작을 바꾸지 않는다 */ }
      return out;
    } }) });
  };
  const of = (g) => {
    const d = seen.get(g.canvas);
    if (d.watch.takeRecords().length) d.wipe();
    return d;
  };
  const at = (g, x, y) => { const m = getTransform.call(g); return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f]; };
  const cover = (g, box) => {
    const [x, y, w, h] = box.map(Number), d = of(g), [a, b] = [at(g, x, y), at(g, x + w, y + h)];
    const inside = ([p, q]) => p >= Math.min(a[0], b[0]) && p <= Math.max(a[0], b[0]) && q >= Math.min(a[1], b[1]) && q <= Math.max(a[1], b[1]);
    d.texts = d.texts.filter((t) => !inside(t.center));
    if (inside([0, 0]) && inside([g.canvas.width, g.canvas.height])) d.wipe();
  };
  const write = (g, [text, x, y]) => {
    const d = of(g);
    if (typeof text === "object" && text) { d.copied = true; return; } // 글로 바꾸면 화면의 toString 을 한 번 더 부른다
    text = String(text).trim().replace(/\s+/g, " ");
    if (!text || !g.globalAlpha || !Number.isFinite(+x) || !Number.isFinite(+y)) return;
    const m = measureText.call(g, text), spot = at(g, +x, +y);
    const center = at(g, +x + (m.actualBoundingBoxRight - m.actualBoundingBoxLeft) / 2, +y + (m.actualBoundingBoxDescent - m.actualBoundingBoxAscent) / 2);
    d.texts = d.texts.filter((t) => Math.hypot(t.spot[0] - spot[0], t.spot[1] - spot[1]) >= 1).slice(-499);
    d.texts.push({ text, spot, center });
  };
  after(HTMLCanvasElement.prototype, "getContext", (canvas, [kind], g) => {
    if (!g || seen.has(canvas)) return;
    const d = { kind: String(kind), texts: [], copied: false, wipe() { d.texts = []; d.copied = false; } };
    d.watch = new MutationObserver(() => d.wipe());
    d.watch.observe(canvas, { attributeFilter: ["width", "height"] });
    seen.set(canvas, d);
  });
  for (const name of ["fillText", "strokeText"]) after(two, name, write);
  for (const name of ["drawImage", "putImageData"]) after(two, name, (g) => { of(g).copied = true; });
  after(two, "clearRect", cover);
  after(two, "fillRect", (g, box) => { if (g.globalAlpha === 1 && g.globalCompositeOperation === "source-over" && /^#[0-9a-f]{6}$/.test(g.fillStyle)) cover(g, box); });
  after(two, "reset", (g) => of(g).wipe());
})()"""
# 그림 하나에 적힌 글자. 개인 정보가 든 글이 길게 나오지 않게 하나에 30자, 그림마다 24개까지만 준다.
DRAWN_JS = r"""e => {
  const tag = e.localName, HEAD = "h1, h2, h3, h4, h5, h6, [role=heading]", flat = (x) => (x || "").trim().replace(/\s+/g, " ");
  const cut = (x) => { const all = [...x]; return all.length > 30 ? all.slice(0, 30).join("") + "..." : x; };
  const caption = e.closest("figure") && e.closest("figure").querySelector("figcaption");
  let head = caption;
  for (let up = e.parentElement, n = 0; !head && up && up !== document.body && n < 3; up = up.parentElement, n++)
    head = [...up.querySelectorAll(HEAD)].filter((h) => h.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING).pop();
  const answer = (texts, note) => {
    const all = [...new Set(texts.map(flat).filter(Boolean))];
    return { head: cut(flat(head && head.textContent)), texts: all.slice(0, 24).map(cut), more: Math.max(0, all.length - 24), note };
  };
  if (tag === "svg") {
    const seen = [...e.querySelectorAll("text, foreignObject")].filter((x) => x.getBoundingClientRect().width > 0 && getComputedStyle(x).visibility !== "hidden");
    return answer(seen.map((x) => x.textContent), seen.length ? "" : "글자로 적힌 것이 없음(선으로 그린 글자는 모으지 못함)");
  }
  if (tag !== "canvas") return answer([], "그림 파일이라 글자를 모으지 못함");
  const d = (window[Symbol.for("audit-web-page:drawn")] || new WeakMap()).get(e);
  if (!d) return answer([], "2d 로 그린 기록이 없어 글자를 모으지 못함");
  if (d.kind !== "2d") return answer([], `${d.kind} 로 그려 글자를 모으지 못함`);
  if (d.copied) return answer(d.texts.map((t) => t.text), "모으지 못한 글자가 있을 수 있음(옮겨 붙인 그림 등)");
  return answer(d.texts.map((t) => t.text), d.texts.length ? "" : "글자를 그리지 않음(선으로 그린 글자는 모으지 못함)");
}"""

results = []
console = []
events = []  # 새 창, 내려받기, 대화창
sent = []  # 요청과 답
dialogs = {"accept": False}
phase = {"acting": False, "idle": []}  # idle: 누르기 앞 1초에 나온 요청
last = {}  # 바로 앞에 뽑은 목록. 저절로 바뀌는 것을 가리는 데 쓴다
names = {}  # 요소마다 저절로 나왔던 이름(숫자는 뺀 꼴)
moving = set()  # 누르기 바로 앞 1초에 저절로 바뀐 요소와, 다시 그려진 모양
pressed = set()  # 동작을 한 적이 있는 문서
redraws = {}  # 이름이 같은 새 요소로 저절로 다시 그려진 횟수
ending = threading.Lock()  # 마지막 보고는 한 번만


def check(name, cond, detail=""):
    results.append({"name": name, "pass": bool(cond), "detail": detail})
    print(
        f"[{'PASS' if cond else 'FAIL'}] {name}" + (f" — {detail}" if detail else ""),
        flush=True,
    )


def on_console(m):
    # 404 같은 불러오기 실패는 글에 주소가 없어 위치의 주소를 붙인다.
    text = m.text
    if m.type == "error" and m.location.get("url"):
        text = f"{text} ({m.location['url']})"
    console.append((m.type, text))


def benign(msg: str) -> bool:
    """무해 콘솔 메시지(앱 버그 아님)."""
    return ("favicon.ico" in msg) or ("Framebuffer status: Incomplete" in msg)


def solid(png):
    """PNG(8비트 RGB, RGBA) 가 한 가지 색인지. 줄마다 한 색일 때 나올 바이트와 견준다."""
    width, channels, data, at = 0, 3, b"", 8
    while at < len(png):
        size, kind = int.from_bytes(png[at : at + 4], "big"), png[at + 4 : at + 8]
        body = png[at + 8 : at + 8 + size]
        if kind == b"IHDR":
            width = int.from_bytes(body[:4], "big")
            channels = 4 if body[9] == 6 else 3
        elif kind == b"IDAT":
            data += body
        at += size + 12
    data, step = zlib.decompress(data), width * channels + 1
    color, zero = data[1 : 1 + channels], bytes(channels)
    half = bytes(c - (c >> 1) for c in color)
    for row in range(0, len(data), step):
        # 필터 0 None, 1 Sub, 2 Up, 3 Average, 4 Paeth
        first, rest = {
            0: (color, color),
            1: (color, zero),
            2: (color, color) if row == 0 else (zero, zero),
            3: (color, half) if row == 0 else (half, zero),
            4: (color, zero) if row == 0 else (zero, zero),
        }[data[row]]
        if data[row + 1 : row + step] != first + rest * (width - 1):
            return False
    return True


def shape(text):
    return re.sub(r"[-+]?\d[\d.,:]*", "0", text)


def looks(item, rough=True):
    face = shape(item["face"]) if rough else item["face"]
    return item["frame"], item["kind"], item["id"], face, item["to"]


def same(item):
    """항목의 정체. 같은 요소라도 이름이나 주소가 바뀌면 다른 항목이다.

    저절로 나왔던 이름끼리만 같은 것으로 본다. 숫자만 바뀌던 것은 숫자를 빼고 견준다.
    """
    face, seen = item["face"], names.get(item["uid"])
    if seen:
        face = "" if shape(face) in seen else shape(face)
    return item["uid"], face, item["to"]


def settled(uid):
    """동작을 한 뒤이고 누르기 바로 앞에 가만히 있던 것인지. 그 뒤의 변화는 동작의 늦은 결과일 수 있다."""
    return uid.split(":")[0] in pressed and uid not in moving


def observe(raw, idle=False):
    """동작 없이 바뀐 이름과 다시 그려진 것을 모은다. idle 은 누르기 바로 앞 1초 뒤에 부른 것."""
    now, docs = {r["uid"]: r for r in raw}, {uid.split(":")[0] for uid in last}
    moved = {u for u, r in now.items() if u in last and last[u]["face"] != r["face"]}
    for uid in moved:
        forms = {shape(last[uid]["face"]), shape(now[uid]["face"])}
        if len(forms) == 1 or not settled(uid):
            names.setdefault(uid, set()).update(forms)
    born = {
        looks(r) for u, r in now.items() if u not in last and u.split(":")[0] in docs
    }
    again = born & {looks(r) for uid, r in last.items() if uid not in now}
    for look in again:
        redraws[look] = redraws.get(look, 0) + 1
    if idle:
        moving.clear()
        moving.update(moved | again)


def remember(raw):
    last.clear()
    last.update({r["uid"]: r for r in raw})


def redrawn(item):
    """저절로 자꾸 다시 그려지는 것인지."""
    calm = item["uid"].split(":")[0] in pressed and looks(item) not in moving
    return redraws.get(looks(item), 0) > 1 and not calm


def heir(r, items, live, after):
    """새 요소 r 이 이어받을, 화면에서 사라진 항목. 없으면 None."""
    for i in items if after != "act" else ():
        rough = i["uid"] in names or redrawn(i)
        alike = looks(i, rough) == looks(r, rough)
        free = after == "back" or (i["here"] and (not i["touched"] or redrawn(i)))
        if i["uid"] not in live and alike and free:
            return i


def merge(raw, items, after=""):
    """뽑은 것 가운데 새 항목을 items 에 더하고 돌려준다. 이름이 같아도 다른 요소면 새 항목이다.

    다른 요소로 이어지는 것은 셋뿐이다: 바로 앞까지 있던 항목이 손대기 전에 저절로 다시 그려졌을 때,
    자꾸 다시 그려지는 화면일 때, 하니스가 원래 주소로 돌아왔을 때(after="back").
    동작 뒤(after="act")에는 잇지 않는다.
    """
    known, live = {same(i): i for i in items}, {r["uid"] for r in raw}
    found, fresh, turns = [], [], {}
    for r in raw:
        old = known.get(same(r)) or heir(r, items, live, after)
        if old:
            keep = ("uid", "face", "visible", "disabled")
            old.update({k: r[k] for k in keep})
        else:
            no = 1 + sum(i["kind"] == r["kind"] for i in items)
            why = r.get("why") or "아직 해 보지 않음"
            old = dict(r, no=no, status=TODO, why=why, touched=False, selector="")
            old["here"] = True
            items.append(old)
            fresh.append(old)
        turns[looks(r)] = old["turn"] = turns.get(looks(r), -1) + 1
        found.append(id(old))
    for i in items:
        i["here"] = id(i) in found
    return fresh


def title(item):
    return f"{item['kind']} {item['no']} {item['name'] or '(이름 없음)'}"


def text_change(before, after):
    """앞뒤 snapshot 에서 달라진 글. 글이 같고 DOM 만 다르면 그렇게 적고, 같으면 빈 글."""
    if before == after:
        return ""
    old, new = before[0] + before[1], after[0] + after[1]
    parts = [
        f"{word} {lines[:3]}"
        for word, lines in (
            ("사라진 글", [x for x in old if x not in new]),
            ("생긴 글", [x for x in new if x not in old]),
        )
        if lines
    ]
    return ", ".join(parts) or "글은 그대로이고 DOM 만 바뀜"


def broken(call):
    """분명히 실패한 요청인지."""
    status = str(call["status"])
    failed = status.startswith(("실패", "4", "5")) and not call.get("expected")
    return failed and not benign(call["line"])


def foreseen(s, status):
    """status 가 이 요청에 예상한 답인지. 동작 중의 요청은 누르기 앞 1초에도 같은 답이 나왔을 때만이다."""
    if s["acting"]:
        same = [i for i in s["idle"] if (i["url"], i["status"]) == (s["url"], status)]
        return any(foreseen(i, status) for i in same)
    where = urlsplit(s["url"])
    names = (s["url"], where.path, f"{where.path}?{where.query}")
    return any(a in names and c == status for a, c in FIRST)


def told(text, url, status):
    """그 요청의 실패를 알리는 콘솔 줄인지."""
    return f"status of {status} " in text and text.endswith(f"({url})")


def hear():
    """콘솔 줄이 답보다 먼저 왔으면 그 상태를 요청에 적는다. 브라우저를 닫으면 답은 끝내 오지 않는다.

    그 줄을 냈을 수 있는 요청이 모두 예상한 것일 때만 적는다.
    """
    for s in sent:
        for code in {c for _, c in FIRST} if s["status"] in ("", "끊김") else ():
            calls = [x for x in sent if x["url"] == s["url"]]
            lines = [t for k, t in console if k in ("error", "expected")]
            heard = sum(told(t, s["url"], code) for t in lines)
            open_calls = [x for x in calls if x["status"] in ("", "끊김")]
            if heard > sum(x["status"] == code for x in calls) and all(
                foreseen(x, code) for x in open_calls
            ):
                s["status"] = code
                break


def excuse():
    """예상한 실패와, 그 요청 때문에 나온 콘솔 줄 하나씩을 실패에서 뺀다. 답이 늦게 올 수 있어 부를 때마다 모두 다시 본다."""
    hear()
    for s in sent:
        if foreseen(s, s["status"]):
            s["expected"], s["polled"] = True, s["acting"]
        if not s["expected"] or s["excused"]:
            continue
        for n, (kind, text) in enumerate(console):
            if kind == "error" and told(text, s["url"], s["status"]):
                console[n], s["excused"] = ("expected", text), True
                break


def verdict(results, items, late=False):
    """(종료 코드, 판정 글). 확인함이 아닌 항목이 있거나 목록이 비었으면 통과가 아니다."""
    states = [i["status"] for i in items]
    tally = ", ".join(
        f"{s} {states.count(s)}" for s in (DONE, FAILED, SKIPPED, UNKNOWN, TODO)
    )
    tally = f"(항목 {len(items)}: {tally})"
    if FAILED in states or not all(r["pass"] for r in results):
        return 1, f"판정: 실패 {tally}"
    if late:
        return 2, f"판정: 통과 아님 - 전체 한도 {LIMIT:g}초를 넘김 {tally}"
    if not items:
        return 2, "판정: 통과 아님 - 목록이 비어 있음"
    if states.count(DONE) < len(items):
        return 2, f"판정: 통과 아님 - 확인하지 못했거나 누르지 않은 항목이 남음 {tally}"
    return 0, f"판정: 통과 {tally}"


def headline(results, items, late=False):
    """답의 첫 줄로 옮길 문장. 실패가 0개여도 개수를 적고, 판정 안 함은 확인하지 못한 항목으로 센다."""
    states = [i["status"] for i in items]
    done, failed = states.count(DONE), states.count(FAILED)
    broken = sum(not r["pass"] for r in results)
    text = (
        f"실패 {failed}개, 확인하지 못한 항목 {states.count(UNKNOWN) + states.count(TODO)}개, "
        f"누르지 않은 항목 {states.count(SKIPPED)}개"
    )
    if broken:
        text += f", 화면 전체의 검사(로드, 콘솔 오류 등) 실패 {broken}개"
    text += "."
    if late:
        text += f" 전체 한도 {LIMIT:g}초를 넘겨 끝까지 점검하지 못했습니다."
    if failed or broken:
        return text
    if not done:
        return text + " 확인한 항목이 없어 결함이 있는지 알 수 없습니다."
    return text + f" 확인한 항목 {done}개에서는 결함을 찾지 못했습니다."


def pick(items, kind, name, nth=None):
    """이름이 똑같은 항목, 없으면 이름에 name 이 든 항목. 둘 이상이면 nth(-1 은 마지막)를 줘야 한다."""
    name = " ".join(name.split())[:60]
    same = [i for i in items if i["kind"] == kind]
    hits = [i for i in same if i["name"] == name] or [
        i for i in same if name in i["name"]
    ]
    if not hits or (nth is None and len(hits) > 1):
        found = ", ".join(title(i) for i in hits[:5]) or "없음"
        raise LookupError(f"하나로 정해지지 않음: {kind} {name!r} - {found}")
    return hits[nth or 0]


# 까닭 칸에 적어도 까닭이 아닌 말("없음", "-", "N/A"). 빈 칸과 같게 본다
NOTHING = re.compile(
    r"^(?:(?:해당(?: ?사항)?[이은]? ?)?없(?:음|었음|습니다|다)|none|no|n/?a|not applicable|null|nothing|false|[-–—]*)$",
    re.I,
)


def mark(item, status, why):
    """항목의 판정을 적는다. status 는 DONE, FAILED, UNKNOWN, SKIPPED. 까닭은 꼭 적는다.

    같은 실행에서 실패로 적힌 항목은 다른 판정으로 덮이지 않고 까닭만 붙는다.
    """
    if status not in (DONE, FAILED, UNKNOWN, SKIPPED) or NOTHING.match(
        why.strip().rstrip(" .!")
    ):
        raise ValueError(
            f"판정이나 까닭이 없음(적은 값: {status}, {why!r}): {title(item)}. 본 것이나 누르지 않은 까닭을 적음"
        )
    if item["status"] == FAILED and status != FAILED:
        status, why = FAILED, f"{item['why']} | {status} 으로 바꾸지 않음: {why}"
    item.update(status=status, why=why, touched=True)
    print(f"[{status}] {title(item)} — {why}", flush=True)


def add(items, kind, name, selector=""):
    """목록에 나오지 않은 것을 손으로 더한다. selector 를 주면 act 할 수 있다."""
    no = 1 + sum(i["kind"] == kind for i in items)
    item = dict(
        uid=f"add:{len(items)}", kind=kind, name=name, id="", to="", frame=0, index=0
    )
    item.update(no=no, status=TODO, why="아직 해 보지 않음", touched=False)
    item.update(selector=selector, face="", here=True, visible=True, disabled=False)
    items.append(item)
    print(f"[목록] {title(item)} (손으로 더함)", flush=True)
    return item


def busy(frame):
    """그 화면이 답 없는 주소로 가는 중인지. 그때의 evaluate 는 끝나지 않는다."""
    return any(s["frame"] == frame and not s["status"] for s in sent)


def collect(page):
    raw = []
    for n, frame in enumerate(page.frames):
        try:
            if busy(frame) or frame.url.startswith("chrome-error:"):
                raise ValueError("답하지 않거나 불러오지 못한 화면")
            found = frame.locator("*").evaluate_all(COLLECT_JS)
        except Exception as e:
            why = f"목록을 뽑지 못함: {str(e).splitlines()[0]}"
            found = [
                dict(uid=f"frame:{n}", index=0, kind="화면", id="", to="", why=why)
            ]
            went = [s["line"] for s in sent if s["frame"] == frame]
            name = went[-1] if went else frame.url or "iframe"
            found[0].update(name=name, face=name, visible=True, disabled=False)
        raw += [dict(r, frame=n) for r in found]
    return raw


def ready(page):
    """처음 그리기가 끝날 때까지 기다린다: 항목 수가 2.5초 그대로이고 답을 기다리는 요청이 없을 때."""
    still, before, end = 0, 0, time.monotonic() + READY_SEC
    while still < 5 and time.monotonic() < end:
        page.wait_for_timeout(500)
        raw = collect(page)
        observe(raw)
        remember(raw)
        waiting = any(not s["status"] for s in sent)
        still = still + 1 if raw and len(raw) == before and not waiting else 0
        before = len(raw)


def grab(page, path, clip=None):
    """page.screenshot 은 답 없는 iframe 이 있으면 끝나지 않아 CDP 로 찍는다."""
    cdp, args = page.context.new_cdp_session(page), {"format": "png"}
    if clip:
        view = cdp.send("Page.getLayoutMetrics")["cssVisualViewport"]
        args["clip"] = dict(
            clip, x=clip["x"] + view["pageX"], y=clip["y"] + view["pageY"], scale=1
        )
    png = base64.b64decode(cdp.send("Page.captureScreenshot", args)["data"])
    cdp.detach()
    with open(path, "wb") as f:
        f.write(png)
    return png


def locate(page, item):
    """지금 화면에서 바로 그 요소를 찾는다."""
    if item["selector"]:
        return page.locator(item["selector"]).first
    raw, flows = collect(page), item["here"] and item["uid"] in moving
    hit = next((r for r in raw if same(r) == same(item)), None)
    if hit is None and flows:  # 그 사이 이름이 저절로 바뀜
        hit = next((r for r in raw if r["uid"] == item["uid"]), None)
    if hit is None and item["here"] and redrawn(item):  # 그 사이 저절로 다시 그려짐
        hit = dict(enumerate(r for r in raw if looks(r) == looks(item))).get(
            item["turn"]
        )
    if hit is None or item["kind"] == "화면":
        raise LookupError("지금 화면에 없음")
    return page.frames[hit["frame"]].locator("*").nth(hit["index"])


def written(target):
    """그림에 적힌 글자. 모으지 못해도 그림을 찍는 일과 판정은 그대로다."""
    try:
        return target.evaluate(DRAWN_JS)
    except Exception as e:
        why = f"글자를 모으지 못함: {str(e).splitlines()[0]}"
        return dict(head="", texts=[], more=0, note=why)


def shoot(page, item):
    """그림 하나를 찍는다. 한도에 걸렸거나 안 보이던 그림은 checks() 에서 다시 부른다."""
    kind = "video" if item["kind"] == "영상" else "image"
    path = os.path.join(OUT, f"{kind}-{item['no']}.png")
    try:
        target = locate(page, item)
        if not target.is_visible():
            raise LookupError("안 보임. 보이게 한 뒤 shoot 로 다시 찍음")
        target.scroll_into_view_if_needed(timeout=STEP_MS)
        info, box = target.evaluate(IMAGE_JS), target.bounding_box(timeout=STEP_MS)
        if info["why"]:
            return mark(item, FAILED, info["why"])
        view = page.viewport_size
        x, y = (
            max(0, math.ceil(box["x"] + info["left"])),
            max(0, math.ceil(box["y"] + info["top"])),
        )
        right = min(view["width"], box["x"] + box["width"] - info["right"])
        bottom = min(view["height"], box["y"] + box["height"] - info["bottom"])
        clip = dict(
            x=x, y=y, width=max(1, int(right - x)), height=max(1, int(bottom - y))
        )
        drawn = written(target) if item["kind"] == "그림" else None
        blank = solid(grab(page, path, clip))
    except Exception as e:
        item["why"] = f"찍지 못함: {str(e).splitlines()[0]}"
        return
    item.update(touched=True, drawn=drawn and dict(drawn, blank=blank, path=path))
    item["why"] = (
        "한 가지 색뿐이라 비어 보임" if blank else "아직 눈으로 보지 않음"
    ) + f". 열어 볼 것: {path}"


def extend(page, items, after=""):
    """화면에 새로 생긴 항목을 목록에 더하고 그림은 찍는다. 처음에는 전부가 새 항목이다."""
    end = time.monotonic() + SHOTS_SEC
    raw = collect(page)
    if after in ("", "idle"):
        observe(raw, after == "idle")
    remember(raw)
    for item in merge(raw, items, after):
        state = " (안 보임)" * (not item["visible"]) + " (꺼져 있음)" * item["disabled"]
        if item.get("choice"):
            state += " (선택 칸: el.select_option 으로 고름)"
        print(f"[목록] {title(item)}{state} {item['to'][:100]}".rstrip(), flush=True)
        if item["kind"] in ("그림", "영상"):
            item["why"] = "한도가 다 되어 찍지 못함. checks() 에서 shoot 로 다시 찍음"
            if time.monotonic() < end:
                shoot(page, item)


def snapshot(page):
    shot = [[], [], []]
    for frame in page.frames:
        try:
            text, fields, html = (
                ([], [], "") if busy(frame) else frame.evaluate(SNAPSHOT_JS)
            )
        except Exception:  # 화면이 바뀌는 중
            continue
        shot = [shot[0] + text, shot[1] + fields, shot[2] + [html]]
    return shot


def evidence(page, url, before, at, expect=()):
    """at 뒤로 바뀐 것의 글과, 분명한 실패의 글."""
    calls = sent[at[2] :]
    for s in calls:
        s["expected"] = s["expected"] or s["status"] in expect
    excuse()
    lines = [
        (
            f"{s['line']} {'예상한 ' * s['expected']}{s['status'] or '답 없음'}",
            broken(s),
        )
        for s in calls
    ]
    bad = [
        f"콘솔 오류 {t}"
        for ty, t in console[at[0] :]
        if ty in ("error", "pageerror") and not benign(t)
    ]
    bad += [line for line, failed in lines if failed]
    got = [s["status"] for s in calls if not s["polled"]]
    bad += [f"예상한 {code} 이 나오지 않음" for code in expect if code not in got]
    if page.url.startswith("chrome-error:"):
        bad.append("간 화면을 불러오지 못함")
    if busy(page.main_frame):
        seen = ["간 주소가 답하지 않음"]
    elif page.url != url:
        seen = [f"이동 {page.url}"]
    else:
        seen = [text_change(before, snapshot(page))]
    seen += events[at[1] :] + [line for line, failed in lines if not failed][:5]
    return [x for x in seen if x], bad


def marks():
    return len(console), len(events), len(sent)


def perform(page, item, do):
    """동작을 하고, 못 했으면 까닭을 돌려준다."""
    state = ""
    try:
        target = locate(page, item)
        state = "안 보임. " * (not target.is_visible())
        state += "꺼져 있음. " * (not target.is_enabled(timeout=STEP_MS))
        do(target) if do else target.click(timeout=STEP_MS)
    except Exception as e:
        why = str(e).splitlines()[0]
        if item.get("choice") and "Locator.fill" in why:
            why += ". 선택 칸은 fill 이 아니라 el.select_option 으로 고름"
        return f"{state}하지 못함: {why}"
    return ""


def act(page, items, item, do=None, accept=False, expect=()):
    """항목에 동작(기본은 누르기)을 하고 증거를 모은다. 판정은 부르는 쪽이 mark 로 적는다.

    accept=True 면 확인 창을 받아들인다. expect=[401] 은 이 동작에서 나와야 하는 실패 상태다. 다른 주소로 갔거나 걸렸으면 원래 주소로 돌아온다.
    """
    extend(page, items)
    failed = item["status"] == FAILED
    item.update(status=UNKNOWN, why="하던 중에 화면이 멈춤")
    url, before, at = page.url, snapshot(page), marks()
    page.wait_for_timeout(WATCH_MS)
    idle, idle_bad = evidence(page, url, before, at)
    extend(page, items, "idle")
    item["touched"], quiet = True, at[2]
    pressed.update(uid.split(":")[0] for uid in last)
    before, at, dialogs["accept"] = snapshot(page), marks(), accept
    phase.update(acting=True, idle=sent[quiet : at[2]])
    error, end = perform(page, item, do), time.monotonic() + ANSWER_SEC
    page.wait_for_timeout(WATCH_MS)
    while any(not s["status"] for s in sent[at[2] :]) and time.monotonic() < end:
        page.wait_for_timeout(250)
    seen, bad = evidence(page, url, before, at, expect)
    phase["acting"] = False
    bad = [b for b in bad if b not in idle_bad]
    dialogs["accept"] = False
    parts = [
        error,
        f"바뀐 것: {', '.join(seen) or '없음'}",
        bad and f"실패: {', '.join(bad[:5])}",
    ]
    parts.append(
        idle + idle_bad and f"누르지 않아도 바뀐 것: {', '.join((idle + idle_bad)[:5])}"
    )
    item["status"] = FAILED if failed or bad else UNKNOWN if error else TODO
    item["why"] = " | ".join(x for x in parts if x)
    print(f"[{item['status']}] {title(item)} — {item['why']}", flush=True)
    restore(page, items, url)


def restore(page, items, url):
    """새 창을 닫고, 다른 주소로 갔거나 가다가 걸렸으면 원래 주소로 돌아온다."""
    for extra in page.context.pages:
        if extra != page:
            extra.close()
    back = page.url != url or busy(page.main_frame)
    if back:
        page.goto(url, wait_until="domcontentloaded", timeout=30000)
        ready(page)
    extend(page, items, "back" if back else "act")


def checks(page, items):
    """★대상 앱에 맞게 채우는 자리. act 로 증거를 모아 읽은 뒤, 항목마다 mark 로 판정을 적는다.

    act(page, items, pick(items, "버튼", "새로 고침"))
    act(page, items, pick(items, "입력", "수량"), lambda el: el.fill("2"))
    act(page, items, pick(items, "입력", "창고"), lambda el: el.select_option("대전"))
    act(page, items, pick(items, "버튼", "로그인"), expect=[401])  # 틀린 비밀번호를 넣은 뒤
    act(page, items, add(items, "버튼", "지도의 핀", "#map .pin"))
    mark(pick(items, "버튼", "새로 고침"), DONE, "불러온 시각이 바뀌고 GET /api 200")
    mark(pick(items, "버튼", "저장"), SKIPPED, "누르면 데이터가 바뀜")
    shoot(page, pick(items, "그림", "매출", nth=-1))
    mark(pick(items, "그림", "매출"), DONE, "image-1.png 를 열어 막대 7개를 봄")
    mark(add(items, "화면", "글만 있는 화면"), DONE, "page.png 에서 글을 읽음")
    """


def on_dialog(d):
    accept = dialogs["accept"] or d.type == "beforeunload"
    events.append(f"대화창 {d.type} {d.message!r} {'받아들임' if accept else '취소함'}")
    if accept:
        d.accept()
    else:
        d.dismiss()


def on_request(r):
    try:
        frame = r.frame if r.is_navigation_request() else None
    except Exception:  # 새 창의 첫 요청에는 아직 화면이 없다
        frame = None
    call = dict(request=r, url=r.url, line=f"{r.method} {r.url[:100]}", status="")
    call.update(phase, frame=frame, expected=False, excused=False, polled=False)
    sent.append(call)


def on_answer(r, status):
    for s in sent:
        if s["request"] == r:
            s["status"] = status(s["status"])


def on_failed(r):
    why = r.failure or ""
    on_answer(r, lambda old: (old or "끊김") if "ABORTED" in why else f"실패 {why}")


def on_page(page):
    page.on("console", on_console)
    page.on("pageerror", lambda e: console.append(("pageerror", str(e))))
    page.on("dialog", on_dialog)
    page.on("download", lambda d: events.append(f"내려받기 {d.suggested_filename}"))
    page.on("popup", lambda p: events.append("새 창이 열림"))


def open_page(page):
    # ★SSE/WebSocket 영속 연결 앱은 'networkidle'에 절대 도달 안 함(타임아웃) → 쓰지 말 것.
    #   domcontentloaded + 명시 selector/timeout 대기로 안정화한다.
    res = page.goto(URL, wait_until="domcontentloaded", timeout=30000)
    # 높이 0 인 body(내용이 모두 fixed/absolute 인 화면)는 visible 이 되지 않는다.
    page.wait_for_selector("body", state="attached", timeout=15000)
    # res 가 None 인 것은 about:blank 처럼 요청이 없는 주소다.
    check(
        "페이지 로드", res is None or res.ok, f"{URL} HTTP {res.status if res else '-'}"
    )
    ready(page)
    if page.locator("canvas").count():
        page.wait_for_timeout(2500)  # WebGL boot.
    grab(page, f"{OUT}/page.png")


def tell(name, lines):
    """줄을 빠짐없이 찍는다. 똑같은 줄은 횟수로 묶는다. 주소의 물음표 뒤 값에는 토큰이 들 수 있어 가린다."""
    lines = [re.sub(r"([?&][^=&#\s]*)=[^&#\s)]*", r"\1=*", x) for x in lines]
    print(f"\n== {name} {len(lines)} ==")
    for line, times in Counter(lines).items():
        print(line + f" ({times}번)" * (times > 1))


def traffic():
    """이 실행에서 나온 모든 요청의 상태와 모든 콘솔 오류. 보고에는 여기에 찍힌 것만 적는다.

    favicon.ico 와 WebSocket 은 playwright 가 요청으로 알리지 않는다.
    """
    tell(
        "이 화면의 요청",
        [
            f"{s['line'].split()[0]} {s['url']} {'예상한 ' * s['expected']}{s['status'] or '답 없음'}"
            for s in list(sent)
        ],
    )
    tags = {"error": "", "pageerror": "", "expected": "(예상한 것) "}
    tell(
        "이 화면의 콘솔 오류",
        [
            f"{'(무해) ' * benign(text) or tags[kind]}{' '.join(text.split())}"
            for kind, text in list(console)
            if kind in tags
        ],
    )
    print()


def picture_lines(items):
    """그림마다 보고에 옮길 줄. 글자가 없는 그림은 까닭이 같은 것끼리 묶는다."""
    lines, rest = [], {}
    for item in items:
        drawn = item.get("drawn")
        if not drawn:
            continue
        note = "한 가지 색뿐이라 비어 보임. " * drawn["blank"] + drawn["note"]
        if not drawn["texts"]:
            rest.setdefault(note, []).append(title(item))
            continue
        head = drawn["head"]
        near = f' (제목 "{head}")' if head and head != item["name"] else ""
        texts = ", ".join(f'"{x}"' for x in drawn["texts"])
        more = f" 외 {drawn['more']}개 이상" if drawn["more"] else ""
        tail = f". {note.rstrip('. ')}" if note else ""
        lines.append(
            f"{title(item)}{near}: 적힌 글자 {texts}{more}{tail}. {drawn['path']}"
        )
    for note, names in rest.items():
        more = f" 외 {len(names) - SAME_LINE}개" * (len(names) > SAME_LINE)
        lines.append(f"{', '.join(names[:SAME_LINE])}{more}: {note}")
    return lines


def tell_pictures(items):
    lines = picture_lines(items)
    if not lines:
        return
    print("그림마다 답에 옮길 줄(찍은 때 그림에 적혀 있던 글자):")
    for line in lines:
        print(f"- {line}")
    print(
        "그림이 무엇을 보이는지는 위에 적힌 글자와 제목의 말로만 적음. 거기 없는 단위나 기간(월, 원, 건 등)을 붙이지 않음. "
        "글자를 모으지 못한 그림은 열어서 읽힌 것만 적음."
    )


def report(items, late=False):
    excuse()
    traffic()
    for address, code in FIRST:
        hits = [s for s in sent if s["expected"] and not s["acting"]]
        came = any(address in s["url"] and s["status"] == code for s in hits)
        check(
            f"첫 화면에서 예상한 {address} {code}", came, "" if came else "나오지 않음"
        )
    errs = [t for (ty, t) in console if ty in ("error", "pageerror") and not benign(t)]
    check("콘솔 에러 0(무해 제외)", len(errs) == 0, f"errors={errs[:3]}")
    print("\n== 확인함이 아닌 항목 ==")
    for item in items:
        if item["status"] != DONE:
            print(f"[{item['status']}] {title(item)} — {item['why']}")
    passed = sum(1 for r in results if r["pass"])
    code, text = verdict(results, items, late)
    print(f"\n=== {passed}/{len(results)} PASS · shots={OUT} ===\n{text}")
    print(f"답의 첫 줄: {headline(results, items, late)}")
    print(
        "이 실행 뒤에 직접 보고 판정을 바꾼 항목이 있으면 첫 줄의 개수를 그만큼 고침. "
        '실패가 1개 이상이 되면 "결함을 찾지 못했습니다" 문장은 뺌.'
    )
    tell_pictures(items)
    print(
        f"보고에 적을 것: 결함마다 그림 파일의 경로({OUT} 아래). 보고에 적은 그림은 지우지 않음."
    )
    print(
        "요청의 상태와 콘솔 오류는 위 목록에 찍힌 것만 적음. 앞에 본 화면의 값을 옮기지 않음."
    )
    print(
        "※ 캔버스/비주얼은 스크린샷을 Read로 직접 보고 판정. 글로우/애니메이션 정량은"
    )
    print(
        "  crawl env python + PIL ImageChops.difference로 동일줌 프레임 변화영역 격리 후 크롭·확대.",
        flush=True,
    )
    return code


def on_limit(items):
    """화면이 무한 루프면 playwright 호출이 돌아오지 않는다. 남은 항목을 적고 프로세스를 끝낸다."""
    if ending.acquire(blocking=False):
        os._exit(report(list(items), late=True))


def audit(p, items):
    browser = p.chromium.launch(headless=True, args=LAUNCH_ARGS)
    ctx = browser.new_context(
        ignore_https_errors=True, viewport={"width": 1680, "height": 950}
    )
    ctx.add_init_script(WATCH_JS)
    ctx.on("page", on_page)
    ctx.on("request", on_request)
    ctx.on("response", lambda r: on_answer(r.request, lambda old: r.status))
    ctx.on("requestfailed", on_failed)
    page = ctx.new_page()
    try:
        open_page(page)
        extend(page, items)
        checks(page, items)
        extend(page, items)  # 그 사이 늦게 생긴 것
    except Exception as e:
        traceback.print_exc()
        check("점검을 끝까지 돌림", False, str(e).splitlines()[0])
    browser.close()


def main():
    from playwright.sync_api import sync_playwright

    # 한국어 Windows 의 파이프(cp949)에 없는 글자(—, 이모지)를 찍다 죽지 않게 한다.
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    os.makedirs(OUT, exist_ok=True)
    items = []
    timer = threading.Timer(LIMIT, on_limit, [items])
    timer.daemon = True
    timer.start()
    with sync_playwright() as p:
        audit(p, items)
    if not ending.acquire(blocking=False):
        time.sleep(60)  # 한도에 걸려 on_limit 이 끝내는 중
    return report(items)


if __name__ == "__main__":
    sys.exit(main())
