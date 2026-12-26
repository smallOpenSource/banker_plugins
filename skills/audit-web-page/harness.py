#!/usr/bin/env python
"""audit-web-page 재사용 하니스 (playwright sync·번들 chromium·swiftshader).

실행(예시 — 대상 환경에 맞게):
  timeout 200 \
    env DISPLAY=$DISPLAY PLAYWRIGHT_BROWSERS_PATH=$PLAYWRIGHT_BROWSERS_PATH \
        AUDIT_URL=https://127.0.0.1:<port>/ AUDIT_OUT=/tmp/audit_shots \
    python harness.py   # playwright sync_api 설치된 python

설계:
  - headless + ANGLE/SwiftShader → WebGL(Phaser 등) 캔버스가 검정 안 되고 렌더된다
    (Xvfb mesa만으론 'Framebuffer Incomplete Attachment' → 검정).
  - ignore_https_errors=True → 자체서명/호스트불일치 cert·wss 허용.
  - 모든 wait timeout·모든 루프 deadline 바운드(hang 가드).
  - 화면의 버튼, 링크, 입력, 그림을 목록으로 먼저 뽑는다. 결과를 적지 않은 항목이 남으면 통과가 아니다.
  - 이 파일은 ★템플릿: 그대로 돌리면 목록만 나온다. checks() 를 대상 앱에 맞게 채워 다시 돌린다.
  - 종료 코드: 0 통과, 1 실패 있음, 2 실패는 없지만 확인하지 못한 항목이 남음.
  - 캔버스 비주얼 정량분석은 PIL 필요 → PIL 설치된 별도 python으로 실행
    (ImageChops.difference로 변화 격리).
"""

import math
import os
import sys
import tempfile
import time
import zlib

URL = os.environ.get("AUDIT_URL", "https://127.0.0.1:33006/")
OUT = os.environ.get("AUDIT_OUT") or os.path.join(tempfile.gettempdir(), "audit_shots")

LAUNCH_ARGS = [
    "--use-gl=angle",
    "--use-angle=swiftshader",  # ★WebGL 렌더 완성(검정 방지).
    "--enable-unsafe-swiftshader",
    "--no-sandbox",
]

DONE, FAILED, UNKNOWN, SKIPPED = "확인함", "실패", "확인하지 못함", "누르지 않음"
STEP_MS = 3000  # 동작 하나의 한도
SHOTS_SEC = 60  # 그림을 모두 찍는 데 쓰는 한도

# 목록에 넣을 것. playwright 의 CSS 는 열린 shadow DOM 안까지 찾는다.
SELECTOR = (
    "button, summary, input:not([type=hidden]), select, textarea, a[href], area[href], "
    "[role=button], [role=link], [role=tab], [role=menuitem], [role=switch], [role=checkbox], "
    "[onclick], [contenteditable=''], [contenteditable=true], img, canvas, svg"
)
COLLECT_JS = """els => els.map((e, index) => {
  const tag = e.tagName.toLowerCase(), role = e.getAttribute("role");
  const push = tag === "input" && ["button", "submit", "reset", "image"].includes(e.type);
  const box = e.getBoundingClientRect();
  const visible = box.width > 0 && box.height > 0 && getComputedStyle(e).visibility !== "hidden";
  const image = ["img", "canvas", "svg"].includes(tag);
  // 아이콘으로 쓴 svg 와 점 하나짜리 그림은 뺀다.
  if (tag === "svg" && (box.width < 64 || box.height < 64 || e.closest("a, button"))) return null;
  if (image && visible && box.width <= 2 && box.height <= 2) return null;
  let kind = "버튼";
  if (image) kind = "그림";
  else if (["a", "area"].includes(tag) || role === "link") kind = "링크";
  else if (["select", "textarea"].includes(tag) || (tag === "input" && !push) || e.isContentEditable) kind = "입력";
  const label = e.labels && e.labels[0] && e.labels[0].cloneNode(true);
  if (label) label.querySelectorAll("input, select, textarea, button").forEach((x) => x.remove());
  const inner = e.querySelector("img[alt]");
  const name = [e.getAttribute("aria-label"), label && label.textContent, push && e.value,
    kind !== "입력" && !image && e.innerText, e.getAttribute("alt"), inner && inner.alt, e.getAttribute("title"),
    e.getAttribute("placeholder"), e.getAttribute("name"), e.id].find((x) => x && x.trim()) || "";
  const to = kind === "링크" ? e.href : tag === "img" ? e.currentSrc || e.src : "";
  return { index, kind, tag, id: e.id, visible, disabled: !!e.disabled, to: String(to || ""),
    name: name.trim().replace(/\\s+/g, " ").slice(0, 60) };
}).filter(Boolean)"""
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

results = []
console = []
events = []  # 새 창, 내려받기, 대화창
sent = []  # 요청과 답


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


def new_items(raw, items):
    """뽑은 것 가운데 목록에 아직 없는 것을 번호와 함께 돌려준다. 같은 이름은 나온 순서로 나눈다."""
    known, seen = {i["key"] for i in items}, {}
    counts, fresh = {}, []
    for i in items:
        counts[i["kind"]] = counts.get(i["kind"], 0) + 1
    for r in raw:
        base = (r["frame"], r["kind"], r["id"] or r["name"], r["to"])
        seen[base] = seen.get(base, 0) + 1
        r["key"] = base + (seen[base],)
        if r["key"] in known:
            continue
        counts[r["kind"]] = counts.get(r["kind"], 0) + 1
        why = r.get("why") or "아직 해 보지 않음"
        fresh.append(dict(r, no=counts[r["kind"]], status=UNKNOWN, why=why))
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


def verdict(results, items):
    """(종료 코드, 판정 글). 확인함이 아닌 항목이 하나라도 있으면 통과가 아니다."""
    count = {
        s: sum(i["status"] == s for i in items)
        for s in (DONE, FAILED, UNKNOWN, SKIPPED)
    }
    tally = ", ".join(f"{s} {n}" for s, n in count.items())
    if count[FAILED] or not all(r["pass"] for r in results):
        return 1, f"판정: 실패 (항목 {len(items)}: {tally})"
    if count[DONE] < len(items):
        return (
            2,
            f"판정: 통과 아님 - 확인하지 못한 항목이 남음 (항목 {len(items)}: {tally})",
        )
    return 0, f"판정: 통과 (항목 {len(items)}: {tally})"


def collect(page):
    raw = []
    for n, frame in enumerate(page.frames):
        try:
            if frame.url.startswith("chrome-error:"):
                raise ValueError("불러오지 못한 화면")
            found = frame.locator(SELECTOR).evaluate_all(COLLECT_JS)
        except Exception as e:
            why = f"목록을 뽑지 못함: {str(e).splitlines()[0]}"
            found = [
                dict(
                    index=0,
                    kind="iframe",
                    id="",
                    name=frame.url,
                    to="",
                    visible=True,
                    disabled=False,
                    why=why,
                )
            ]
        raw += [dict(r, frame=n) for r in found]
    return raw


def shoot(page, item, path):
    """그림 하나를 찍고 (상태, 까닭) 을 돌려준다. 찍은 그림은 사람이나 모델이 열어 봐야 확인함이 된다."""
    try:
        target = locate(page, item)
        if not target.is_visible():
            return UNKNOWN, "안 보임"
        target.scroll_into_view_if_needed(timeout=STEP_MS)
        info, box = target.evaluate(IMAGE_JS), target.bounding_box(timeout=STEP_MS)
        if info["why"]:
            return FAILED, info["why"]
        x, y = math.ceil(box["x"] + info["left"]), math.ceil(box["y"] + info["top"])
        right, bottom = (
            box["x"] + box["width"] - info["right"],
            box["y"] + box["height"] - info["bottom"],
        )
        clip = dict(
            x=x, y=y, width=max(1, int(right - x)), height=max(1, int(bottom - y))
        )
        png = page.screenshot(path=path, clip=clip, timeout=10000)
    except Exception as e:
        return UNKNOWN, f"찍지 못함: {str(e).splitlines()[0]}"
    if solid(png):
        return UNKNOWN, f"한 가지 색뿐이라 비어 보임. 열어 볼 것: {path}"
    return UNKNOWN, f"아직 눈으로 보지 않음. 열어 볼 것: {path}"


def extend(page, items):
    """화면에 새로 생긴 항목을 목록에 더하고 찍는다. 처음에는 전부가 새 항목이다."""
    end = time.monotonic() + SHOTS_SEC
    for item in new_items(collect(page), items):
        items.append(item)
        if item["kind"] == "그림":
            item["why"] = "시간이 다 되어 찍지 못함"
            if time.monotonic() < end:
                item["status"], item["why"] = shoot(
                    page, item, f"{OUT}/image-{item['no']}.png"
                )
        state = " (안 보임)" * (not item["visible"]) + " (꺼져 있음)" * item["disabled"]
        print(f"[목록] {title(item)}{state} {item['to'][:100]}".rstrip(), flush=True)


def locate(page, item):
    """지금 화면에서 그 항목을 다시 찾는다. 앞의 동작으로 순서가 바뀌었을 수 있다."""
    raw = collect(page)
    new_items(raw, [])
    hit = next((r for r in raw if r["key"] == item["key"]), None)
    if hit is None:
        raise LookupError("지금 화면에 없음")
    return page.frames[hit["frame"]].locator(SELECTOR).nth(hit["index"])


def pick(items, kind, name, nth=0):
    """이름에 name 이 든 nth 번째 항목."""
    hits = [i for i in items if i["kind"] == kind and name in i["name"]]
    if len(hits) <= nth:
        raise LookupError(f"목록에 없음: {kind} {name}")
    return hits[nth]


def mark(item, status, why):
    """항목의 결과를 적는다. status 는 DONE, FAILED, UNKNOWN, SKIPPED."""
    item["status"], item["why"] = status, why
    print(f"[{status}] {title(item)} — {why}", flush=True)


def snapshot(page):
    shot = [[], [], []]
    for frame in page.frames:
        try:
            text, fields, html = frame.evaluate(SNAPSHOT_JS)
        except Exception:  # 화면이 바뀌는 중
            continue
        shot = [shot[0] + text, shot[1] + fields, shot[2] + [html]]
    return shot


def settle(page, before, first):
    """바뀐 것이 보이고 요청이 끝날 때까지 기다린다(3초까지). 바뀐 뒤의 snapshot 을 돌려준다."""
    for _ in range(6):
        page.wait_for_timeout(500)
        after = snapshot(page)
        if (after != before or sent[first:]) and all(s["status"] for s in sent[first:]):
            break
    return after


def act(page, items, item, do=None):
    """항목에 동작(기본은 누르기)을 하고 바뀐 것을 적는다. 다른 주소로 가면 적고 돌아온다."""
    before, url = snapshot(page), page.url
    n_console, n_events, n_sent = len(console), len(events), len(sent)
    state = ""
    try:
        target = locate(page, item)
        state = "안 보임. " * (not target.is_visible())
        state += "꺼져 있음. " * (not target.is_enabled(timeout=STEP_MS))
        do(target) if do else target.click(timeout=STEP_MS)
    except Exception as e:
        return mark(item, UNKNOWN, f"{state}하지 못함: {str(e).splitlines()[0]}")
    after = settle(page, before, n_sent)
    proof = (
        [text_change(before, after)]
        if page.url == url
        else [f"이동 {page.url} 제목 {page.title()!r}"]
    )
    proof += events[n_events:] + [
        f"{s['line']} {s['status'] or '답 없음'}" for s in sent[n_sent:][:5]
    ]
    errors = [
        t
        for ty, t in console[n_console:]
        if ty in ("error", "pageerror") and not benign(t)
    ]
    proof = ", ".join(x for x in proof if x)
    if errors:
        mark(item, FAILED, f"{proof or '바뀐 것 없음'}, 콘솔 오류 {errors[:3]}")
    elif proof:
        mark(item, DONE, f"{proof}, 콘솔 오류 0")
    else:
        mark(item, UNKNOWN, "했지만 글, DOM, 요청, 콘솔에 바뀐 것이 없음")
    for extra in page.context.pages:
        if extra != page:
            extra.close()
    if page.url != url:
        page.goto(url, wait_until="domcontentloaded", timeout=30000)
        page.wait_for_timeout(1500)
    extend(page, items)


def checks(page, items):
    """★대상 앱에 맞게 채우는 자리. 목록의 항목마다 act 나 mark 로 결과를 적는다.

    act(page, items, pick(items, "버튼", "새로 고침"))
    act(page, items, pick(items, "입력", "수량"), lambda el: el.fill("2"))
    mark(pick(items, "버튼", "저장"), SKIPPED, "누르면 데이터가 바뀜")
    mark(pick(items, "그림", "매출"), DONE, "image-1.png 를 열어 막대 7개를 봄")
    check("…전환", page.locator("[data-testid=…]").count() >= 1)
    """


def on_dialog(d):
    events.append(f"대화창 {d.type} {d.message!r}")
    if d.type == "beforeunload":
        d.accept()
    else:
        d.dismiss()


def on_response(r):
    for s in sent:
        if s["request"] == r.request:
            s["status"] = r.status


def watch(ctx, page):
    page.on("console", on_console)
    page.on("pageerror", lambda e: console.append(("pageerror", str(e))))
    page.on("dialog", on_dialog)
    page.on("download", lambda d: events.append(f"내려받기 {d.suggested_filename}"))
    page.on("popup", lambda p: events.append(f"새 창 {p.url}"))
    page.on(
        "request",
        lambda r: sent.append(
            dict(request=r, line=f"{r.method} {r.url[:100]}", status="")
        ),
    )
    page.on("response", on_response)
    page.on(
        "requestfailed",
        lambda r: [s.update(status="실패") for s in sent if s["request"] == r],
    )


def open_page(page):
    # ★SSE/WebSocket 영속 연결 앱은 'networkidle'에 절대 도달 안 함(타임아웃) → 쓰지 말 것.
    #   domcontentloaded + 명시 selector/timeout 대기로 안정화한다.
    res = page.goto(URL, wait_until="domcontentloaded", timeout=30000)
    # 높이 0 인 body(내용이 모두 fixed/absolute 인 화면)는 visible 이 되지 않는다.
    page.wait_for_selector("body", state="attached", timeout=15000)
    page.wait_for_timeout(1500)
    # res 가 None 인 것은 about:blank 처럼 요청이 없는 주소다.
    check(
        "페이지 로드", res is None or res.ok, f"{URL} HTTP {res.status if res else '-'}"
    )
    if page.locator("canvas").count():
        page.wait_for_timeout(2500)  # WebGL boot.
    page.screenshot(path=f"{OUT}/page.png", full_page=False)


def main():
    from playwright.sync_api import sync_playwright

    # 한국어 Windows 의 파이프(cp949)에 없는 글자(—, 이모지)를 찍다 죽지 않게 한다.
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    os.makedirs(OUT, exist_ok=True)
    items = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=LAUNCH_ARGS)
        ctx = browser.new_context(
            ignore_https_errors=True, viewport={"width": 1680, "height": 950}
        )
        page = ctx.new_page()
        watch(ctx, page)
        open_page(page)
        extend(page, items)
        checks(page, items)
        errs = [
            t for (ty, t) in console if ty in ("error", "pageerror") and not benign(t)
        ]
        check("콘솔 에러 0(무해 제외)", len(errs) == 0, f"errors={errs[:3]}")
        browser.close()

    for item in items:
        if item["status"] != DONE:
            print(f"[{item['status']}] {title(item)} — {item['why']}")
    passed = sum(1 for r in results if r["pass"])
    code, text = verdict(results, items)
    print(f"\n=== {passed}/{len(results)} PASS · shots={OUT} ===\n{text}", flush=True)
    print(
        "※ 캔버스/비주얼은 스크린샷을 Read로 직접 보고 판정. 글로우/애니메이션 정량은"
    )
    print(
        "  crawl env python + PIL ImageChops.difference로 동일줌 프레임 변화영역 격리 후 크롭·확대."
    )
    return code


if __name__ == "__main__":
    sys.exit(main())
