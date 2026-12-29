"""만든 페이지를 데스크톱, 노트북, 태블릿, 모바일 크기에서 상태마다, 스크롤마다 열어 재는 검사. `motion-sites.mjs check` 가 Playwright 가 든 Python 으로 부른다.

  python check-page.py <index.html 이나 http(s) 주소> [--said <사용자가 한 말이나 그 글이 든 파일>]... [--out <그림 폴더>]

재는 것: 글과 배경의 명암비(글자마다도), 다른 요소에 가려진 글, 고정된 글과 본문의 겹침, 가로 넘침, 콘솔 오류, 사용자가 말하지 않은 값과 위치.
기계가 정할 수 없는 것(그림과 영상 위의 글, 그림자가 있는 글)은 "눈으로 볼 것" 으로만 낸다. 내려받는 것은 없다.
종료: 0 고칠 것 없음, 1 고칠 것 있음, 2 인자나 페이지가 틀림, 3 Playwright 나 Chromium 이 없거나 뜨지 않아 검사하지 못함
"""

import argparse
import base64
import hashlib
import json
import os
import re
import sys
import tempfile
import time
import unicodedata
from pathlib import Path

VIEWS = [
    ("데스크톱", "d", 1440, 900, False),
    ("노트북", "n", 1280, 800, False),
    ("태블릿", "t", 1024, 768, False),
    ("모바일", "m", 390, 844, True),
]
FIRST_ONLY = {"n", "t"}  # 자리가 달라지는지만 보는 폭: 단추를 누르지 않고 첫 화면만
MAX_STATES = 14  # 창 크기 하나에서 볼 상태
MAX_CONTROLS = 24
BUDGET = 110  # 창 크기 하나에 쓸 초
JS = (Path(__file__).resolve().parent / "check-page.js").read_text(encoding="utf-8")

# 저절로 넘어가는 슬라이드를 재는 동안 멈춘다: 1.2초가 넘는 타이머는 __bankerHold 인 동안 미룬다
HOLD = """(() => {
  const later = window.setTimeout, every = window.setInterval;
  const held = () => { if (window.__bankerHold) window.__bankerHeld = (window.__bankerHeld || 0) + 1; return window.__bankerHold; };
  window.setTimeout = (f, ms, ...a) => { if (typeof f !== "function" || !(ms >= 1200)) return later(f, ms, ...a); const go = () => (held() ? later(go, 300) : f(...a)); return later(go, ms); };
  window.setInterval = (f, ms, ...a) => (typeof f !== "function" || !(ms >= 1200) ? every(f, ms, ...a) : every(() => { if (!held()) f(...a); }, ms));
})()"""


# ---------- 화면에 적힌 값과 사용자의 말 ----------

DAY = r"연중\s?무휴|매일|매주|평일|주말|공휴일|[월화수목금토일]요일|365일|24시간|\b(?:open )?daily\b|\bevery ?day\b|\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b"
TIME = r"\d{1,2}\s?:\s?\d{2}|\d{1,2}\s?시(?!간)(?:\s?\d{1,2}\s?분|\s?반)?|\b\d{1,2}\s?(?:am|pm)\b"
VALUES = [
    (
        "전화번호",
        r"(?<![\d-])0\d{1,2}[-. )]\s?\d{3,4}[-. ]\d{4}(?!\d)|(?<!\d)1\d{3}-\d{4}(?!\d)",
    ),
    (
        "값",
        r"[₩$€£¥]\s?\d[\d,.]*|\d[\d,.]*\s?(?:만\s?)?(?:\d+\s?)?천?\s?원(?![가-힣]{2})",
    ),
    ("시각", TIME),
    ("영업 요일", DAY),
    ("주소", r"[가-힣]+(?:로|길)\s?\d+(?:-\d+)?(?!\d)|\d+번지|(?:지하\s?)?\d+층"),
    (
        "수치",
        r"\d[\d,.]*\s?(?:%|퍼센트|년|개월|주년|명|곳|호점|종|가지|잔|kg|g|ml|℃|°C|km|m|분|시간|배|위|점)(?![a-zA-Z])",
    ),
]
CLAIMS = r"주문|예약|배달|포장|테이크아웃|픽업|결제|로스팅|볶|원산지|산지|농장|수상|후기|리뷰|주차|와이파이|단골|창업|\bsince\b|\best\.|\broast"


def flat(text):
    """견주기 위한 꼴: 빈칸과 자릿수 쉼표를 빼고, 5천원과 1만 2천원을 숫자로."""
    s = re.sub(r"\s+", "", unicodedata.normalize("NFC", text)).lower()
    s = re.sub(r"(?<=\d),(?=\d{3})", "", s)

    def number(m):
        return str(int(m.group(1) or 0) * 10000 + int(m.group(2) or 0) * 1000)

    return re.sub(
        r"(?:(\d+)만)?(\d+)천(?=원)|(\d+)만(?=원)",
        lambda m: number(m) if m.group(2) else str(int(m.group(3)) * 10000),
        s,
    )


def hour(text):
    """시각을 (12시간으로 본 시, 분)으로. '밤 9시' 와 '21:00' 이 같다."""
    n = [int(x) for x in re.findall(r"\d+", text)]
    return n[0] % 12, n[1] if len(n) > 1 else 30 if "반" in text else 0


def was_said(kind, value, said):
    if kind == "시각":
        return hour(value) in {hour(m.group()) for m in re.finditer(TIME, said, re.I)}
    if kind == "전화번호":
        return re.sub(r"\D", "", value) in re.sub(r"\D", "", said)
    v, s = flat(value), flat(said)
    if kind == "영업 요일":
        return v in s
    digits = re.search(r"\d[\d.]*", v)
    return bool(
        v in s
        or (
            digits
            and re.search(
                r"(?<![\d.])" + re.escape(digits.group().rstrip(".")) + r"(?!\d)", s
            )
        )
    )


def values(text):
    """글에 든 (갈래, 값). 앞 갈래로 읽은 자리는 뒤 갈래가 다시 읽지 않는다(8시 30분의 30분)."""
    out = []
    for kind, rule in VALUES:
        out += [(kind, m.group().strip()) for m in re.finditer(rule, text, re.I)]
        text = re.sub(rule, lambda m: "\n" * len(m.group()), text, flags=re.I)
    return out


# 저작권 표시와 그 해. 같은 줄의 다른 글은 그대로 견준다
RIGHTS = r"(?:©|\(c\)|copyright)[^\w가-힣]*(?:©\s*)?(?:\d{4}(?:\s?[-–]\s?\d{4})?년?)?"


def unsaid(blocks, said):
    """사용자가 말하지 않은 값(고칠 것)과, 사실을 말하는 듯한 글(견줄 것)."""
    fixes, compare = {}, []
    for b in blocks:
        if b["marked"]:
            continue
        text = re.sub(RIGHTS, "\n", b["text"], flags=re.I).strip()
        new = [(k, v) for k, v in values(text) if not was_said(k, v, said)]
        for k, v in new:
            fixes.setdefault((k, v), text)
        if (
            not new
            and re.search(CLAIMS, text, re.I)
            and flat(text) not in flat(said)
            and text not in compare
        ):
            compare.append(text)
    return [
        f'[말하지 않은 값] {k} "{v}": "{cut(text)}"' for (k, v), text in fixes.items()
    ], compare


def made(blocks, said):
    """사용자가 말하지 않은 글줄 모두(메뉴와 단추의 이름, [확인 필요] 로 밝힌 줄은 뺌). 사실인지는 가르지 않는다."""
    texts = [
        re.sub(RIGHTS, " ", b["text"], flags=re.I).strip()
        for b in blocks
        if not b["marked"] and not b["label"]
    ]
    return unique(
        t for t in texts if re.search(r"[^\W\d_]", t) and flat(t) not in flat(said)
    )


# ---------- 말하지 않은 위치와 시설 ----------

# 같은 뜻의 낱말 묶음: (위치나 시설로 읽히는 말, 다른 뜻일 때가 많아 견줄 글로만 내는 말). 층수와 번지는 VALUES 가 본다
PLACES = [
    (r"(?:길\s?)?모퉁이|귀퉁이", r"코너|(?<!구석)구석(?!구석)|\bcorner\b"),
    (r"(?:뒷|옆|샛)?골목(?:길)?", r"\balley\b"),
    (r"창가|창\s?옆|통창|통유리", r"\bwindow seats?\b"),
    (
        r"(?<![지구영])역\s?(?:바로\s?)?(?:앞|옆|뒤|근처|부근|인근)|\d+번\s?출구|역세권",
        r"\bstation\b",
    ),
    (r"큰길|대로변|길가|길목", r"\broadside\b"),
    (
        r"맞은편|건너편|(?:공원|학교|시장|호수|강변|정류장)\s?(?:앞|옆|근처)",
        r"강변|언덕",
    ),
    (
        r"루프탑|옥상|테라스|중정|안뜰|다락방?|반지하|복층|야외석",
        r"마당|정원|\b(?:rooftop|terrace|courtyard)\b",
    ),
    (
        r"좌석|단체석|콘센트|주차장|흡연실|수유실",
        r"테이블|의자|소파|\b(?:seats?|tables?)\b",
    ),
]
# 낱말이 여기서 끝난다는 표시(조사, 이어지는 자리 말). "모퉁이커피" 처럼 다른 말에 붙은 것은 위치라고 단정하지 않는다
ENDS = r"(?=$|[^가-힣a-zA-Z]|에|의|을|를|로|이|가(?!게)|은|는|도|와|과|까지|쪽|끝|앞|옆|안|입니다|자리|모퉁이|골목)"
FIGURE = r"(?:하루|일상|마음|계절|아침|점심|오후|저녁|삶|인생|시간)의?\s*(?:작은\s?|한\s?)*$"  # "하루의 모퉁이"
RETURNS = 2  # 위치 말만으로 고치라고 돌려보내는 횟수. 그 뒤에는 답에 드러내고 지나간다


def loose(name):
    """빈칸이 달라도 같은 이름으로 보는 정규식."""
    return r"\s*".join(re.escape(c) for c in re.sub(r"\s+", "", name))


def shop_names(found, blocks, said):
    """가게 이름. 페이지의 이름 자리(로고, 창 제목, 저작권 줄)에 있고 사용자가 말한 것, 없으면 사용자가 이름이라고 한 말, 그것도 없으면 로고의 글."""
    rights = [
        m.group(1)
        for b in blocks
        for m in re.finditer(RIGHTS + r"\s*([^\d©]+)", b["text"], re.I)
    ]
    parts = [
        p.strip(" .,'\"“”‘’")
        for x in [*found, *rights]
        for p in re.split(r"\s[-–—|:·]\s|[|·—,.]", x)
    ]
    parts = [p for p in unique(parts) if 1 < len(p) <= 20]
    # 바로 뒤에 "에 있", "에서" 가 오면 이름이 아니라 자리를 말한 것
    known = [
        p
        for p in parts
        if re.search(loose(p) + r"(?!\s*(?:에\s?있|에서|쪽|옆))", said, re.I)
    ]
    told = re.findall(
        r"(?:이름|상호|브랜드)(?:은|는|이|가)?\s*:?\s*[\"'“‘]?([^,.\n\"'”’]{2,20}?)(?=[,.\n\"'”’]|이고|이야|야|입니다|인데|$)",
        said,
    )
    return sorted(known or told or parts[:1], key=len, reverse=True)


def nameless(text, names):
    """이름을 걷어 낸 글. 이름이 위치 낱말 그 자체("골목")면 자리를 말하는 꼴은 남긴다."""
    for name in names:
        only = any(re.fullmatch(sure, name) for sure, _ in PLACES)
        text = re.sub(
            loose(name) + (r"(?!에|로|의|\s?(?:안|끝|옆))" if only else ""),
            " ",
            text,
            flags=re.I,
        )
    return text


def firm(m, text, before, names):
    """이 낱말이 가게의 위치를 말한다고 단정할 만한지. 비유와, 이름을 줄여 부른 듯한 것("모퉁이 라떼")은 아니다."""
    rest = text[m.end() :]
    if not re.match(ENDS, rest) or re.search(FIGURE, f"{before} {text[: m.start()]}"):
        return False
    mine = [n for n in names if m.group() in n]
    return not mine or (m.group() not in mine and bool(re.match(r"에|로|을|를", rest)))


def places(blocks, said, names):
    """사용자가 말하지 않은 위치와 시설의 말: 고칠 것 [(글줄, 낱말들)] 과 견줄 글."""
    told = nameless(said, names)
    new = [(s, v) for s, v in PLACES if not re.search(f"(?:{s}){ENDS}|{v}", told, re.I)]
    fixes, compare, before = {}, [], ""
    for b in blocks:
        text = nameless(b["text"], names)
        for sure, vague in [] if b["marked"] else new:
            hits = list(re.finditer(sure, text))
            hit = next((m for m in hits if firm(m, text, before, names)), None)
            if hit:
                fixes.setdefault(b["text"], []).append(hit.group())
            elif hits or re.search(vague, text, re.I):
                compare.append(b["text"])
        before = b["text"]
    return list(fixes.items()), unique(t for t in compare if t not in fixes)


def line_of(text, word, source):
    """글줄의 그 낱말이 적힌 줄 번호. 태그로 나뉜 글은 태그를 지우고 찾는다. 스크립트가 만든 글처럼 찾지 못하면 None."""
    rule = r"\s+".join(re.escape(w) for w in text.split())
    bare = re.sub(r"<[^>]*>", lambda m: re.sub(r"[^\n]", " ", m.group()), source)
    # 짧은 글줄은 다른 문장 속에도 있으니, 태그 사이에 그 글만 있는 자리를 먼저 찾는다
    for how, s in ((rf"(?<=>)\s*{rule}\s*(?=<)", source), (rule, bare), (rule, source)):
        m = re.search(how, s)
        if m:
            return s.count("\n", 0, m.start() + max(0, m.group().find(word))) + 1
    return None


def located(rows, source):
    """위치 말마다 '171번째 줄 "모퉁이": "글줄"'."""
    out = []
    for text, found in rows:
        n = line_of(text, found[0], source)
        word = '", "'.join(found)
        out.append(f'{f"{n}번째 줄 " if n else ""}"{word}": "{cut(text)}"')
    return out


def sent_back(url, said):
    """위치 말로 돌려보낸 횟수를 하나 올려 RETURNS 안이면 True. 같은 페이지와 같은 사용자 말로 여섯 시간 안에 센다."""
    key = hashlib.sha256(f"{Path.home()}\n{url}\n{flat(said)}".encode()).hexdigest()[
        :24
    ]
    file = Path(tempfile.gettempdir()) / f"motion-sites-place-{key}.json"
    try:
        fresh = time.time() - file.stat().st_mtime < 6 * 3600
        n = int(json.loads(file.read_text(encoding="utf-8"))) if fresh else 0
    except (OSError, ValueError, TypeError):
        n = 0
    try:
        fd, new = tempfile.mkstemp(dir=file.parent, prefix=file.stem)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(json.dumps(n + 1))
        os.replace(new, file)
    except OSError:
        return False  # 세지 못하면 끝없이 돌려보낼 수 있으니 답에 드러내는 쪽으로
    return n < RETURNS


def cut(text, size=60):
    return text if len(text) <= size else text[:size] + "..."


# 이보다 낮은 명암비의 글자는 배경에 묻힌 것. 세션이 낸 페이지 15쪽에서 1.5 부터 3 까지 어디에 두어도 걸리는 것이 같았다
BURIED = 2


def buried(i):
    """글줄에서 이어진 채 안 보이는 글자들: [(글자들, 까닭)]. 배경에 묻혔거나 다른 요소에 덮인 것."""

    def lost(c):
        if c["passing"]:
            return None
        if c["own"] and c["ratio"] < BURIED:
            return f"배경에 묻힘(명암비 {c['ratio']:.1f})"
        return None if c["inked"] or i["shortened"] else "다른 요소에 덮임"

    out, last = [], None
    for c in i["cells"]:
        why = lost(c)
        if why and last:
            out[-1][0] += " " * (c["at"] > out[-1][2]) + c["c"]
        elif why:
            out.append([c["c"], why, 0])
        if why:
            out[-1][2] = c["at"] + len(c["c"].encode("utf-16-le")) // 2
        last = why
    return [(word, why) for word, why, _ in out if re.search(r"\w", word)]


# ---------- 창 크기 하나 ----------


class View:
    """창 크기 하나에서 상태와 스크롤을 옮기며 잰다."""

    def __init__(self, browser, url, out, view):
        self.label, self.tag, width, height, mobile = view
        self.size, self.url, self.out, self.height = (
            f"{self.label} {width}x{height}",
            url,
            out,
            height,
        )
        self.context = browser.new_context(
            viewport={"width": width, "height": height},
            is_mobile=mobile,
            has_touch=mobile,
        )
        self.page = self.context.new_page()
        self.page.add_init_script(HOLD)
        self.lab = self.context.new_page()  # 그림을 재는 빈 페이지
        self.lab.goto("about:blank")
        self.end = time.time() + BUDGET
        self.errors, self.broken, self.away = [], [], []
        self.states, self.unseen, self.shots = {}, [], 0
        self.fixes, self.looks, self.lines = {}, {}, {}
        self.blocks, self.names = [], []
        self.listen()

    def listen(self):
        def outside(url):
            return url.startswith("http") and not re.match(
                r"https?://(localhost|127\.0\.0\.1|\[::1\])[:/]", url
            )

        def failed(r):
            why = r.failure or ""
            if "ERR_ABORTED" not in why:
                (self.away if outside(r.url) else self.broken).append(
                    f"{r.url} ({why})"
                )

        def answered(r):
            if r.status >= 400:
                self.broken.append(f"{r.url} (HTTP {r.status})")

        self.page.on(
            "console",
            lambda m: (
                self.errors.append(m.text)
                if m.type == "error" and "Failed to load resource" not in m.text
                else None
            ),
        )
        self.page.on("pageerror", lambda e: self.errors.append(str(e)))
        self.page.on("requestfailed", failed)
        self.page.on("response", answered)
        self.page.on("dialog", lambda d: d.dismiss())

    def js(self, call, arg=None):
        return self.page.evaluate(
            f"(arg) => (window.__bankerCheck ||= {JS}).{call}", arg
        )

    def open(self):
        self.page.goto(self.url, wait_until="domcontentloaded", timeout=30000)
        try:
            self.page.wait_for_load_state("load", timeout=15000)
        except Exception:  # 바깥 주소가 답하지 않는 곳에서도 있는 만큼 본다
            pass
        self.settle(900)
        self.page.evaluate("window.__bankerHold = true")
        for y in self.stops(0.8):  # 스크롤해야 나타나는 글을 나타나게
            self.js("scrollTo(arg)", y)
            self.page.wait_for_timeout(120)
        self.js("scrollTo(0)")
        self.settle(500)

    def settle(self, ms):
        self.page.wait_for_timeout(ms)
        for _ in range(20):
            if not self.js("busy()"):
                return
            self.page.wait_for_timeout(120)

    def stops(self, step):
        most, y, out = self.js("scrollMax()"), 0, []
        while y < most and len(out) < 14:
            out.append(int(y))
            y += self.height * step
        return [*out, int(most)]

    def late(self):
        return time.time() > self.end

    def shoot(self, name):
        """글이 있는 그림과 글을 숨긴 그림. 앞의 것만 파일로 남긴다."""
        file = f"{self.tag}-{len(self.states):02d}-{name}.png"
        for _ in range(3):  # 재는 사이에 화면이 넘어갔으면 다시
            before = self.js("signature()")
            self.js("style('still')")
            items = self.js("lines()")
            shot = self.page.screenshot(path=str(self.out / file))
            self.js("style('bare')")
            bare = self.page.screenshot()
            self.js("style(null)")
            if self.js("signature()") == before:
                break
            self.settle(900)
        self.shots += 1
        sizes = self.lab.evaluate(
            f"(arg) => (window.__bankerCheck ||= {JS}).measure(arg)",
            {
                "shot": base64.b64encode(shot).decode(),
                "bare": base64.b64encode(bare).decode(),
                "items": items,
            },
        )
        return file, [{**i, **s} for i, s in zip(items, sizes)]

    def audit(self, state, y, name):
        """지금 상태를 스크롤 y 에서 본다."""
        top = self.js("scrollTo(arg)", y)
        self.settle(450)
        file, items = self.shoot(name)
        at = f"{self.size}, {state}, 스크롤 {int(top)}px, {file}"
        for i in items:
            self.judge(i, at)
        self.overlaps(items, at)

    # ---------- 판정 ----------

    def note(self, kind, i, what, at, look=False):
        book = self.looks if look else self.fixes
        book.setdefault(
            (kind, i["key"].split("|")[0]), (f'"{i["text"]}"({i["name"]})', what, [])
        )[2].append(at)

    def judge(self, i, at):
        seen = self.lines.setdefault(i["key"], {"item": i, "at": at, "ok": False})
        # 덮은 요소의 비슷한 색 글을 이 글로 잘못 볼 수 있어, 고정 요소가 걸친 자리에서 본 것은 치지 않는다
        seen["ok"] = seen["ok"] or (i["drawn"] and not i["overPinned"])
        if i["kind"] == "text" and i["fill"]:
            seen["ok"] = True
            self.note("그림으로 칠한 글", i, "색을 잴 수 없음", at, look=True)
            return
        # 고정 요소가 덮고 지나가는 중이거나, 덮였거나, 잘렸다. 다른 스크롤에서도 끝내 보이지 않을 때만 고칠 것
        hidden = not i["drawn"] and (i["cutOut"] or not i["onTop"])
        if i["overPinned"] or hidden:
            seen.update(item=i, at=at)
            return
        if i["decor"]:
            return
        if i["kind"] == "icon":
            if i["painted"] < 1.6:
                self.note(
                    "안 보이는 단추",
                    i,
                    f"배경과의 명암비 {i['painted']:.1f}",
                    at,
                    look=i["moving"] or i["unsure"],
                )
            seen["ok"] = True
            return
        self.contrast(i, at)
        seen["ok"] = True

    def contrast(self, i, at):
        colors = "글 #{:02x}{:02x}{:02x}".format(
            *i["color"][:3]
        ) + ", 배경 #{:02x}{:02x}{:02x}".format(*i["back"])
        what = f"명암비 {i['mid']:.1f}({colors})"
        unsure = i["moving"] or i["unsure"] or i["cutOut"]
        gone = [] if i["high"] < 3 else buried(i)
        if i["high"] < 3:
            self.note("안 읽힘", i, what, at, look=unsure)
        elif gone:
            parts = ", ".join(f'"{word}" 가 {why}' for word, why in gone)
            self.note("묻힌 글자", i, parts, at, look=unsure)
        elif any(c["passing"] for c in i["cells"]):  # 고정된 것과 엇갈려 지나가는 중
            return
        elif i["low"] < 3 or (i["mid"] < 4.5 and not i["large"]):
            part = f"나쁜 자리는 {i['low']:.1f}, " if i["low"] < 3 <= i["mid"] else ""
            self.note("흐릿함", i, part + what, at, look=True)

    def overlaps(self, items, at):
        """바탕 없는 고정 글이 본문 글과 겹쳐 둘 다 보이는 자리."""
        text = [
            i for i in items if i["kind"] == "text" and i["drawn"] and not i["decor"]
        ]
        for p in (i for i in text if i["root"] and not i["backed"]):
            for b in (i for i in text if i["root"] != p["root"] and not i["backed"]):
                w = min(p["box"][2], b["box"][2]) - max(p["box"][0], b["box"][0])
                h = min(p["box"][3], b["box"][3]) - max(p["box"][1], b["box"][1])
                if w > 4 and h > 4:
                    self.note(
                        "겹침",
                        {**p, "key": p["root"], "name": p["rootName"]},
                        f'고정된 글이 본문 글 "{b["text"]}" 과 겹침',
                        at,
                    )

    def covered(self):
        for line in self.lines.values():
            i = line["item"]
            if not line["ok"] and not i["root"] and not i["decor"]:
                self.note(
                    "가려짐",
                    i,
                    f"어느 스크롤에서도 보이지 않음. 덮은 것 {i['over'] or '알 수 없음'}",
                    line["at"],
                    look=i["unsure"] or i["cutOut"],
                )

    # ---------- 상태 ----------

    def sweep(self, state, extra=None):
        """상태 하나를 단추가 있는 자리, 위, 가운데, 맨 아래에서 본다."""
        most = self.js("scrollMax()")
        spots = [] if extra is None else [("button", extra)]
        spots += [
            (n, y)
            for n, y in (("top", 0), ("middle", most // 2), ("bottom", most))
            if all(abs(y - s) > self.height * 0.2 for _, s in spots)
        ]
        for name, y in spots:
            self.audit(state, y, name)

    def mark(self, label):
        """처음 보는 상태면 이름을 붙이고 True."""
        sig = self.js("signature()")
        if sig in self.states:
            return False
        self.states[sig] = label
        return True

    def click(self, n):
        before = self.js("signature()")
        self.js("press(arg)", n)
        self.settle(900)
        if self.js("signature()") != before:
            return True
        spot = self.js("middle(arg)", n)
        if spot:
            self.page.mouse.click(*spot)
            self.settle(900)
        return self.js("signature()") != before

    def walk(self, n, name):
        """단추 하나를, 새 상태가 나오는 동안 되풀이해 누른다."""
        y = self.js("reach(arg)", n)
        for turn in range(1, MAX_STATES + 1):
            if self.late() or len(self.states) >= MAX_STATES:
                self.unseen.append(f'"{name}" 를 {turn}번 이상 누른 상태')
                return
            if not self.click(n) or not self.page.url.startswith(
                self.url.split("#")[0]
            ):
                return
            label = f'"{name}" {turn}번 누름'
            if not self.mark(label):
                return
            self.sweep(label, y)
            self.js("reach(arg)", n)

    def drift(self):
        """누를 것이 없는데 저절로 넘어가는 화면. 멈춰 둔 타이머를 풀어 한 상태씩 본다."""
        while len(self.states) < MAX_STATES and not self.late():
            self.page.evaluate("window.__bankerHold = false")
            new = False
            for _ in range(20):
                self.settle(500)
                new = self.mark(f"저절로 {len(self.states)}번 넘어감")
                if new:
                    break
            self.page.evaluate("window.__bankerHold = true")
            if not new:
                return
            self.settle(900)
            self.sweep(list(self.states.values())[-1])
        self.unseen.append("저절로 더 넘어간 상태")

    def run(self):
        self.open()
        self.mark("첫 화면")
        start = self.js("signature()")
        for n, y in enumerate(self.stops(0.7)):
            self.audit("첫 화면", y, f"s{n:02d}")
        self.blocks, self.names = self.js("blocks()"), self.js("names()")
        self.layout()
        if self.tag not in FIRST_ONLY:
            self.press_all(start)
        self.covered()
        self.context.close()

    def press_all(self, start):
        """단추를 하나씩 눌러 다른 상태를 본다. 누를 것이 없으면 저절로 넘어가는 화면을 본다."""
        names = self.js("controls()")
        self.unseen += [f'"{n}" 를 누른 상태' for n in names[MAX_CONTROLS:]]
        for n, name in enumerate(names[:MAX_CONTROLS]):
            if self.late():
                self.unseen.append(f'"{name}" 를 누른 상태')
                continue
            if self.js("signature()") != start:
                self.open()
                self.js("controls()")
            try:
                self.walk(n, name)
            except Exception:  # 누르자 다른 페이지로 넘어가 재던 문서가 없어졌다
                self.unseen.append(f'"{name}" 를 누른 뒤의 다른 페이지')
                self.open()
                self.js("controls()")
        if len(self.states) == 1 and self.page.evaluate("window.__bankerHeld"):
            self.open()
            self.drift()

    def layout(self):
        got = self.js("layout()")
        if got["over"]:
            self.fixes[("가로 넘침", "")] = (
                ", ".join(got["wide"]) or "알 수 없는 요소",
                f"가 창보다 {got['over']}px 넘침",
                [self.size],
            )
        if not got["viewport"]:
            self.fixes[("모바일 크기", "")] = (
                "head",
                '에 `<meta name="viewport">` 가 없음',
                [self.size],
            )


# ---------- 보고 ----------


def unique(rows):
    return list(dict.fromkeys(rows))


def spoken(books):
    """창 크기마다의 결함을 합쳐, 같은 결함과 같은 색은 한 줄로 묶는다."""
    notes, rows = {}, {}
    for book in books:
        for key, (who, what, at) in book.items():
            notes.setdefault(key, (who, what, []))[2].extend(at)
    for (kind, _), (who, what, at) in notes.items():
        whos, ats = rows.setdefault((kind, what), ([], []))
        whos.append(who)
        ats += at
    return [
        f"[{kind}] {', '.join(unique(whos)[:4])}{f' 밖 {len(whos) - 4}곳' if len(whos) > 4 else ''} {what}\n     {ats[0]}"
        + (
            f" 등 {len(set(ats))}곳({', '.join(unique(a.split(',')[0] for a in ats))})"
            if len(set(ats)) > 1
            else ""
        )
        for (kind, what), (whos, ats) in rows.items()
    ]


def loading(views):
    """콘솔 오류와 못 받은 파일. 바깥 주소를 받지 못한 PC 에서는 그 때문에 난 오류일 수 있어 눈으로 볼 것이 된다."""
    away = unique(x for v in views for x in v.away)
    errors = [
        f"[콘솔 오류] {cut(e, 160)}" for e in unique(x for v in views for x in v.errors)
    ]
    fixes = [f"[없는 파일] {x}" for x in unique(x for v in views for x in v.broken)]
    looks = [f"[받지 못한 바깥 파일] {x}" for x in away]
    return (fixes, looks + errors) if away else (fixes + errors, looks)


def section(title, rows, most=40):
    print(f"{title} {len(rows)}건")
    for n, row in enumerate(rows[:most], 1):
        print(f"  {n}. {row}")
    if len(rows) > most:
        print(f"  (나머지 {len(rows) - most}건은 줄임)")


def invented(rows, out, most=40):
    """답에 옮길 "지어 넣은 글" 줄. 넘치는 것은 파일로 남긴다."""
    if not rows:
        return "- 제가 지어 넣은 글: 없음"
    more = ""
    if len(rows) > most:
        file = out / "written.md"
        file.write_text("".join(f"- {r}\n" for r in rows), encoding="utf-8")
        more = f". 나머지 {len(rows) - most}줄은 {file}"
    quoted = ", ".join(f'"{cut(r, 80)}"' for r in rows[:most])
    return f"- 제가 지어 넣은 글 {len(rows)}줄(말씀하신 적 없는 것이니 가게와 다르면 알려 주십시오): {quoted}{more}"


def seen(v):
    if v.tag in FIRST_ONLY:
        return f"- 본 상태({v.size}): 첫 화면만, 맨 위부터 맨 아래까지. 단추를 누른 상태는 보지 않음"
    return f"- 본 상태({v.size}): {len(v.states)}개({', '.join(v.states.values())}). 상태마다 위, 가운데, 맨 아래"


def ends(lines):
    """출력의 맨 끝: 답에 옮길 글의 첫 줄, 끝 줄, 줄 수."""
    return f'사용자는 이 출력을 보지 못함. 답에 옮긴 글의 첫 줄은 "{lines[0]}", 끝 줄은 "{lines[-1]}" 이고 그 사이까지 모두 {len(lines)}줄임. 묶거나 줄이거나 풀어 쓴 글은 옮긴 것이 아님'


def next_step(fixes, looks, rows, copy):
    """지금 할 일."""
    if fixes:
        return f"고칠 것 {fixes}건을 모두 고치고 같은 명령을 다시 실행. 세 번 고쳐도 남으면 남은 것을 답 첫머리에 적음. {copy}"
    steps = []
    if rows:
        steps.append(
            "지어 넣은 글을 한 줄씩 읽음. 가게가 가진 것, 있는 곳, 하는 일(좌석, 창가, 골목, 만드는 법)을 말하는 줄은 지우거나 `[확인 필요]` 로 바꾸고 다시 실행"
        )
    if looks:
        steps.append('"눈으로 볼 것" 의 그림을 엶')
    return " ".join(f"{n}. {s}." for n, s in enumerate([*steps, copy], 1))


def placed(views, blocks, said, url, source):
    """위치 말: (고칠 것, 답에 옮길 줄, 견줄 글)."""
    rows, compare = places(blocks, said, shop_names(views[0].names, blocks, said))
    if not rows:
        return [], [], compare
    found = located(rows, source)
    line = f"- 지어 넣은 위치 말 {len(found)}건(말씀하신 적 없는 위치나 시설이니 가게와 다르면 알려 주십시오): {', '.join(found)}"
    fixes = [f"[말하지 않은 위치] {x}" for x in found] if sent_back(url, said) else []
    return fixes, [line], compare


def report(views, said, out, url="", source=""):
    fixes, looks = loading(views)
    blocks = max((v.blocks for v in views), key=len)
    made_up, claims = unsaid(blocks, said)
    rows = made(blocks, said)
    where, where_line, maybe = placed(views, blocks, said, url, source)
    claims = unique([*claims, *maybe])
    fixes = spoken(v.fixes for v in views) + fixes + made_up + where
    looks = spoken(v.looks for v in views) + looks
    section("고칠 것", fixes)
    if made_up:
        print(
            "  말하지 않은 값은 지우거나 `[확인 필요]` 로 바꿈. 사용자가 말한 값이면 그 말을 고치지 않고 --said 로 줌"
        )
    if where:
        print(
            "  말하지 않은 위치는 그 말을 빼고 다시 씀. 가게 이름을 풀어 쓴 말도 읽는 사람에게는 위치임"
        )
    section("눈으로 볼 것", looks)
    section("사용자가 말한 것인지 견줄 글", claims)
    print(f"그림 {sum(v.shots for v in views)}장: {out}")
    unseen = unique(f"{v.label} {x}" for v in views for x in v.unseen)
    lines = [
        "자동 검사 결과",
        *map(seen, views),
        f"- 못 본 상태: {', '.join(unseen) or '찾은 단추 안에서는 없음. 끌기, 휠, 시간으로만 바뀌는 상태는 누르지 못함'}",
        f"- 자동 검사: 고칠 것 {len(fixes)}건, 눈으로 볼 것 {len(looks)}건, 견줄 글 {len(claims)}건",
        *where_line,
        invented(rows, out),
        f"- 그림: {out}",
    ]
    print("\n답에 그대로 옮길 줄")
    print("\n".join(lines))
    print(f"\n[지금 할 일] {next_step(len(fixes), len(looks), rows, ends(lines))}")
    return 1 if fixes else 0


def words(list_):
    """--said 값마다 그 이름의 파일이 있으면 파일의 글, 아니면 그 글."""
    out = []
    for x in list_:
        try:
            out.append(
                Path(x).read_text(encoding="utf-8-sig")
                if len(x) < 1000 and Path(x).is_file()
                else x
            )
        except (OSError, ValueError):
            out.append(x)
    return "\n".join(out)


def address(target):
    if re.match(r"https?://", target):
        return target
    file = Path(target).resolve()
    if not file.is_file():
        raise FileNotFoundError(target)
    return file.as_uri()


def main(argv):
    for s in (sys.stdout, sys.stderr):
        s.reconfigure(encoding="utf-8", errors="replace")
    p = argparse.ArgumentParser(
        prog="motion-sites.mjs check",
        description="만든 페이지를 상태마다, 스크롤마다 열어 잰다",
    )
    p.add_argument("page")
    p.add_argument("--said", action="append", default=[])
    p.add_argument("--out")
    a = p.parse_args(argv)
    try:
        url = address(a.page)
        out = (
            Path(a.out).resolve()
            if a.out
            else Path(tempfile.mkdtemp(prefix="motion-sites-check-"))
        )
        out.mkdir(parents=True, exist_ok=True)
        source = (
            "" if url.startswith("http") else Path(a.page).read_text("utf-8", "replace")
        )
    except OSError as e:
        print(f"페이지를 찾지 못했거나 그림 폴더를 만들지 못함: {e}", file=sys.stderr)
        return 2
    return browse(url, words(a.said), out, source)


def browse(url, said, out, source):
    try:
        from playwright.sync_api import Error, sync_playwright
    except ImportError:
        print(
            f"검사하지 못함: 이 Python({sys.executable})에 Playwright 가 없음",
            file=sys.stderr,
        )
        return 3
    with sync_playwright() as p:
        try:
            browser = p.chromium.launch()
        except Error as e:
            print(
                f"검사하지 못함: Chromium 이 뜨지 않음. {str(e).strip().splitlines()[0]}",
                file=sys.stderr,
            )
            return 3
        views = [View(browser, url, out, v) for v in VIEWS]
        try:
            for v in views:
                v.run()
        except Error as e:
            print(
                f"페이지를 끝까지 재지 못함: {str(e).strip().splitlines()[0]}",
                file=sys.stderr,
            )
            return 2
        finally:
            browser.close()
    return report(views, said, out, url, source)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
