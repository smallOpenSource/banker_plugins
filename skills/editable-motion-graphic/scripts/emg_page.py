"""화면 HTML 읽기와, 그리는 동안의 잘못 찾기.

그리기 전에는 글만 읽어 화면이 불러올 파일과 글꼴을 살핀다. 그리는 동안의 잘못은 화면 사본에 넣는
감시 스크립트가 콘솔에 적고, HyperFrames 의 출력에서 그 줄을 찾는다.
emg.py 가 맨 위에서 가져오므로 표준 라이브러리와 파이썬 3.6 이 읽는 문법만 쓴다.
"""

import html.parser
import re
import urllib.parse

GENERIC = {
    "serif",
    "sans-serif",
    "monospace",
    "cursive",
    "fantasy",
    "system-ui",
    "ui-serif",
    "ui-sans-serif",
    "ui-monospace",
    "ui-rounded",
    "math",
    "emoji",
    "fangsong",
}
# font 한 낱말로 OS 의 글꼴을 고르는 값
SYSTEM = {"caption", "icon", "menu", "message-box", "small-caption", "status-bar"}
GLOBAL = {"inherit", "initial", "unset", "revert", "revert-layer"}

STRING = r'"[^"\\\n]*(?:\\.[^"\\\n]*)*"|' + r"'[^'\\\n]*(?:\\.[^'\\\n]*)*'"
URL = r"\burl\((\s*(?:" + STRING + r")\s*|[^\"'()]*)\)"
PART = re.compile(r"/\*.*?(?:\*/|\Z)|" + URL + "|" + STRING + "|[{};]", re.I | re.S)
VAR = re.compile(r"\bvar\(\s*(--[^\s,()]+)\s*(?:,((?:[^()]|\([^()]*\))*))?\)", re.I)
CALL = re.compile("(" + STRING + r")|[\w-]*\([^()]*\)")
TOKEN = re.compile(STRING + r"|[/,]|[^\s,/\"']+")
# font 줄임 꼴에서 크기를 적는 낱말. 이 뒤가 글꼴 이름이다. 각도는 크기가 아니다
SIZE = re.compile(
    r"(?:[+-]?(?:\d+\.?\d*|\.\d+)(?!deg|grad|rad|turn)(?:%|[a-z]+)|0"
    r"|(?:x{1,3}-)?(?:small|large)|medium|smaller|larger|math)$",
    re.I,
)


# ---- 읽기 ----


class _Page(html.parser.HTMLParser):
    """그릴 때 불러오는 주소와 CSS 를 모은다. 누르는 링크와 스크립트의 본문은 보지 않는다."""

    def __init__(self, text):
        super().__init__()
        self.refs, self.css, self.root, self._style = [], [], None, False
        self.feed(text)
        self.close()

    def handle_starttag(self, tag, attrs):
        # 같은 속성이 둘이면 브라우저는 앞의 것을 쓴다
        cells = {k: v or "" for k, v in reversed(attrs)}
        self._style = tag == "style"
        names = ["src", "poster"]
        if tag not in ("a", "area"):
            names += ["href", "xlink:href"]
        self.refs += [cells[k] for k in names if k in cells]
        self.refs += _srcset(cells.get("srcset", ""))
        self.css.append(cells.get("style", ""))
        # font-face 는 글꼴을 정하는 요소다. none 은 그림만 있는 SVG 에 그리기 도구가 적는다
        name = cells.get("face" if tag == "font" else "font-family")
        if name and name != "none" and tag != "font-face":
            self.css.append("font-family: " + name)
        if self.root is None and "data-composition-id" in cells:
            self.root = cells

    def handle_endtag(self, tag):
        self._style = False

    def handle_data(self, data):
        if self._style:
            self.css.append(data)


def _srcset(text):
    """srcset 의 주소들. 주소 안의 쉼표(data:)에서는 나누지 않는다."""
    out, blank = [], " \t\r\n\f,"
    text = text.strip(blank)
    while text:
        url, rest = re.match(r"(\S+)(.*)", text, re.S).groups()
        out.append(url.rstrip(","))
        if not url.endswith(","):
            rest = rest.partition(",")[2]  # 배율이나 폭
        text = rest.strip(blank)
    return out


def _unescape(text):
    """CSS 의 \\B9D1 같은 표기를 글자로."""
    return re.sub(
        r"\\(?:([0-9a-fA-F]{1,6})\s?|(.))",
        lambda m: chr(min(int(m.group(1), 16), 0x10FFFF)) if m.group(1) else m.group(2),
        text,
    )


def _blocks(css):
    """CSS 를 { } 마다 나눈다. (머리, [선언의 글]) 의 목록. 주석은 뺀다."""
    css = re.sub(r"<!\[CDATA\[|\]\]>", " ", css)
    css = PART.sub(lambda m: " " if m.group().startswith("/*") else m.group(), css)
    blocks = [("", [])]
    stack, start = [blocks[0]], 0
    for hit in PART.finditer(css):
        sign = hit.group()
        if sign not in ("{", "}", ";"):
            continue
        piece, start = css[start : hit.start()].strip(), hit.end()
        if sign == "{":
            blocks.append((piece.lower(), []))
            stack.append(blocks[-1])
            continue
        stack[-1][1].append(piece)
        if sign == "}" and len(stack) > 1:
            stack.pop()
    stack[-1][1].append(css[start:].strip())
    return blocks


def _cells(pieces):
    """선언의 글들을 [(이름, 값)] 으로."""
    out = []
    for piece in pieces:
        name, colon, value = piece.partition(":")
        if colon and not piece.startswith("@"):
            value = re.sub(r"\s*!\s*important\s*$", "", value.strip(), flags=re.I)
            name = name.strip()
            out.append((name if name.startswith("--") else name.lower(), value))
    return out


def _css_refs(blocks):
    """url() 과 @import 의 주소들."""
    out = []
    for _, pieces in blocks:
        for piece in pieces:
            if piece.lower().startswith("@namespace"):
                continue  # 이름일 뿐 읽지 않는다
            found = [x.strip() for x in re.findall(URL, piece, re.I)]
            found += re.findall(r"^@import\s+(" + STRING + ")", piece, re.I)
            out += [_unescape(x[1:-1] if x[:1] in ("'", '"') else x) for x in found]
    return out


def _read(path, text):
    """파일 하나가 불러오는 주소들과 CSS."""
    if path.suffix.lower() == ".css":
        refs, blocks = [], _blocks(text)
    else:
        page = _Page(text)
        refs, blocks = page.refs, [b for css in page.css for b in _blocks(css)]
    return refs + _css_refs(blocks), blocks


def root_cells(text):
    """data-composition-id 가 있는 첫 요소의 속성들. 없으면 빈 것."""
    return _Page(text).root or {}


# ---- 그리기 전의 검사 ----


def trouble(home, files):
    """화면 폴더의 잘못 하나를 말하는 글. 없으면 빈 글. files 는 {경로: 내용}."""
    refs, blocks = [], []
    for path, text in files.items():
        found, css = _read(path, text)
        refs += [(path, ref) for ref in found]
        blocks += css
    rows = (_ref_trouble(home, path, ref) for path, ref in refs)
    return _font_trouble(blocks) or next(filter(None, rows), "")


def _ref_trouble(home, path, ref):
    """화면은 렌더할 사본에 들어가는 파일만 읽을 수 있다."""
    ref = re.sub(r"[\t\r\n]", "", ref).strip()
    if not ref or ref.startswith("#") or ref.lower().startswith("data:"):
        return ""
    target = local_file(path.parent, ref)
    who = f"{path.name} 이 "
    if target is None or home not in target.parents:
        return f"{who}화면 폴더 밖을 읽음: {ref[:200]}"
    if any(p.startswith(".") or p == "__pycache__" for p in _inside(home, target)):
        return (
            f"{who}점으로 시작하는 파일이나 폴더를 읽음: {ref}. "
            "렌더할 사본에 들지 않으므로 이름을 바꿀 것"
        )
    if not target.is_file():
        return f"{who}읽는 파일이 없음: {ref}"
    return ""


def _inside(home, target):
    return target.relative_to(home).parts


def local_file(folder, ref):
    """주소가 가리키는 파일의 경로. 다른 출처나 / 로 시작하는 주소면 None."""
    plain = urllib.parse.unquote(re.split("[?#]", ref, maxsplit=1)[0])
    plain = plain.replace("\\", "/")
    if plain.startswith("/") or re.match(r"[a-z][a-z0-9+.-]*:", ref, re.I):
        return None
    return (folder / plain).resolve()


def _font_trouble(blocks):
    """글꼴마다 @font-face 가 있어야 한다. 없으면 HyperFrames 가 인터넷에서 받으려 한다."""
    rows = [(head, _cells(pieces)) for head, pieces in blocks]
    known, values = set(), {}
    for head, cells in rows:
        face = dict(cells)
        if head == "@font-face" and face.get("src"):
            known.update(_families("font-family", face.get("font-family", "")) or [])
        for name, value in cells:
            if name.startswith("--"):
                values.setdefault(name, []).append(value)
    uses = [c for head, cells in rows if head != "@font-face" for c in cells]
    for name, value in uses:
        if name not in ("font", "font-family"):
            continue
        for text in _resolved(value, values):
            names = None if text is None else _families(name, text)
            if names is None:
                return f"글꼴을 읽지 못함: {name}: {value}. font-family 에 이름을 바로 적을 것"
            general = names and names[0] in GENERIC | SYSTEM
            if general or [n for n in names if n not in known | GENERIC]:
                return (
                    f"글꼴 {text.strip()!r} 의 이름마다 이 폴더에 src 가 있는 @font-face 가 필요함. "
                    "맨 앞에는 그 이름을, 맨 뒤에는 sans-serif 같은 일반 이름을 둠"
                )
    return ""


def _resolved(text, values, depth=0):
    """var() 를 같은 화면에 적힌 값으로 푼 글들. 값이 여럿이면 모두 본다. 못 풀면 None."""
    hit = VAR.search(text)
    if not hit:
        return [text]
    spare = [] if hit.group(2) is None else [hit.group(2)]
    choices = sorted(set(values.get(hit.group(1), []))) or spare
    if not choices or depth > 8:
        return [None]
    out = []
    for choice in choices:
        whole = text[: hit.start()] + choice + text[hit.end() :]
        out += _resolved(whole, values, depth + 1)
    return out


def _families(name, value):
    """font-family 나 font 에 적힌 글꼴 이름들. 읽지 못하면 None."""
    value = _unescape(value).strip()
    if value.lower() in GLOBAL:
        return []
    if name == "font" and value.lower() in SYSTEM:
        return [value.lower()]
    tokens = _after_size(value) if name == "font" else TOKEN.findall(value)
    names, part = [], []
    for token in [*tokens, ","]:
        if token != ",":
            part.append(token)
            continue
        family = _family(part)
        if family is None:
            return None
        names.append(family)
        part = []
    return names


def _after_size(value):
    """font 줄임 꼴에서 크기와 줄 간격 뒤의 토막들. 크기가 없으면 빈 것."""
    before = None
    while before != value:  # calc(...) 와 clamp(...) 는 안쪽부터 크기 하나로 접는다
        before, value = value, CALL.sub(lambda m: m.group(1) or "0px", value)
    tokens = TOKEN.findall(value)
    at = next((i for i, x in enumerate(tokens) if SIZE.match(x)), len(tokens))
    rest = tokens[at + 1 :]
    return rest[2:] if rest[:1] == ["/"] else rest


def _family(part):
    """글꼴 이름 하나. 따옴표로 감싼 글이거나 낱말들이다."""
    if len(part) == 1 and part[0][0] in "\"'":
        return part[0][1:-1].strip().lower()
    if part and not any(re.match(r"-?\d|.*[\"'()<>!]", x) for x in part):
        return " ".join(part).lower()
    return None


# ---- 그리는 동안의 검사 ----

MARK = "EMG-PAGE-ERROR"
BLOCKED = re.compile(r"'([^']+)' violates the following Content Security Policy")
SIGNS = ("PAGEERROR", "404 Not Found", "media_load_failed")
# check 가 일을 마치지 못했을 때 적는 이름. 브라우저가 뜨지 않거나 닫히지 않은 때, 화면이 끝나지 않은 때다
OWN_FAILURES = {"check_runtime_failure", "check_cleanup_failure", "check_lint_failure"}
# 화면 사본의 머리에 넣는다. 화면의 스크립트보다 먼저 돌아야 첫 예외부터 잡는다.
# 글자 검사는 글자를 그 요소의 글꼴로 캔버스에 그려, 어느 글꼴에도 없는 U+10FFFE 의 그림과 견준다.
WATCH = r"""<script>{
  const told = new Set(), drawn = new Map(), blank = new Map();
  const tell = (why) => {
    const line = `EMG-PAGE-ERROR ${why}`.replaceAll(location.origin + "/", "")
      .replace(/\s+/g, " ").slice(0, 300);
    if (told.has(line) || told.size > 30) return;
    told.add(line);
    console.error(line);
  };
  const said = (e) => (e && e.message) || e;
  addEventListener("error", (e) => {
    const at = e.target;
    // 다음 장에서 이어 한다고 브라우저가 알리는 말이다. 그림은 멀쩡하다
    if (!e.error && /^ResizeObserver loop/.test(e.message)) return;
    if (at === window) return tell(`예외: ${said(e.error) || e.message}`);
    const link = at.href && (at.href.baseVal || at.href);
    tell(`읽지 못한 파일: ${at.currentSrc || at.src || link || at.nodeName}`);
  }, true);
  addEventListener("unhandledrejection", (e) => tell(`Promise 오류: ${said(e.reason)}`));
  document.fonts.addEventListener("loadingerror", (e) => {
    for (const face of e.fontfaces) tell(`읽지 못한 글꼴: ${face.family} ${face.weight}`);
  });

  const pen = Object.assign(document.createElement("canvas"), { width: 48, height: 48 })
    .getContext("2d", { willReadFrequently: true });
  const print = (font, char) => {
    pen.clearRect(0, 0, 48, 48);
    pen.font = font;
    pen.fillText(char, 6, 34);
    return pen.getImageData(0, 0, 48, 48).data.join();
  };
  // 그림이 없는 것이 맞는 글자: 제어 문자, 빈칸, 앞 글자에 붙는 표, 한글 채움 문자
  const SKIP = /[\p{Cc}\p{Cf}\p{Z}\p{M}\u115f\u1160\u2800\u3164\uffa0]/u;
  // 보이는 글마다 [글, 그 요소, 요소의 모양]
  const texts = function* () {
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const box = walk.currentNode.parentElement;
      if (!box || !walk.currentNode.data.trim() || !box.getClientRects().length) continue;
      yield [walk.currentNode.data, box, getComputedStyle(box)];
    }
  };
  // 스크립트가 준 글꼴 이름도 @font-face 가 있어야 한다. 이름을 주지 않은 글자의 기본 글꼴은 뺀다
  const PLAIN = /^(serif|sans-serif|monospace|cursive|fantasy|math|emoji|fangsong|system-ui|ui-.*)$/;
  const first = (family) =>
    family.match(/"[^"]*"|[^,]*/)[0].replaceAll('"', "").trim().toLowerCase();
  // 스크립트가 만든 글꼴은 읽는 동안 document.fonts 에 없으므로 만들 때 이름을 적어 둔다
  const made = new Set();
  window.FontFace = class extends FontFace {
    constructor(family, ...rest) {
      super(family, ...rest);
      made.add(first(family));
    }
  };
  const usual = new Map();
  const unnamed = (tag, value) => {
    if (!usual.has(tag)) {
      const box = document.createElement(tag);
      box.style.fontFamily = value;
      document.documentElement.append(box);
      usual.set(tag, first(getComputedStyle(box).fontFamily));
      box.remove();
    }
    return usual.get(tag);
  };
  const names = () => {
    const known = new Set([...made, ...[...document.fonts].map((face) => first(face.family))]);
    for (const [, box, { fontFamily }] of texts()) {
      const name = first(fontFamily);
      if (known.has(name) || PLAIN.test(name)) continue;
      const [tag, value] = box.closest("button") ? ["button", "revert"] : ["p", "initial"];
      if (name !== unnamed(tag, value)) tell(`이 폴더에 없는 글꼴: ${fontFamily}`);
    }
  };
  const fresh = () => {
    const rows = new Map();
    for (const [text, , { fontStyle, fontWeight, fontFamily }] of texts()) {
      const font = `${fontStyle} ${fontWeight} 24px ${fontFamily}`;
      if (!drawn.has(font)) drawn.set(font, new Set());
      for (const char of text) {
        if (SKIP.test(char) || drawn.get(font).has(char)) continue;
        drawn.get(font).add(char);
        rows.set(font, (rows.get(font) || "") + char);
      }
    }
    return rows;
  };
  const look = async () => {
    names();
    for (const [font, chars] of fresh()) {
      await document.fonts.load(font, chars).catch(() => 0);
      if (!blank.has(font)) blank.set(font, print(font, "\u{10fffe}"));
      const lost = [...chars].filter((char) => print(font, char) === blank.get(font));
      const name = font.slice(font.indexOf("px ") + 3);
      if (lost.length) tell(`글꼴에 없는 글자: ${lost.join("")} (글꼴 ${name})`);
    }
  };
  // 화면의 스크립트가 글자를 바꾼 뒤에 보도록 한 박자 늦춘다
  const later = () => Promise.resolve().then(look).catch((e) => tell(`글자 검사: ${said(e)}`));
  addEventListener("load", later);
  addEventListener("hf-seek", (e) => {
    const done = later();
    if (e.detail && e.detail.waitUntil) e.detail.waitUntil(done);
  });
}</script>"""


def render_error(text, folder):
    """render 의 출력에서 찾은 화면의 잘못. 없으면 빈 글. folder 는 렌더한 사본."""
    rows = [x for x in text.splitlines() if any(sign in x for sign in SIGNS)]
    for hit in re.finditer(r"Could not embed local font (.*?): .*", text):
        # HyperFrames 는 %20 이나 ? 가 든 이름을 미리 싣지 못한다. 브라우저가 읽으면 된다
        font = local_file(folder, hit.group(1))
        if font is None or not font.is_file():
            rows.append(hit.group())
    return _worst(text, rows)


def check_error(report):
    """check --json 의 답을 (화면의 잘못, 살피지 못한 까닭) 으로. 둘 다 빈 글이면 깨끗한 화면이다."""
    try:
        found = [f for part in ("lint", "runtime") for f in report[part]["findings"]]
        found = [f for f in found if f["severity"] == "error"]
        rows = [f["message"] for f in found if f.get("code") not in OWN_FAILURES]
        skipped = report["browserSkipped"]
    except (AttributeError, KeyError, TypeError):
        return "", "HyperFrames 의 답을 읽지 못함"
    if rows:
        return _worst("\n".join(rows), rows), ""
    lost = _worst("", [f["message"] for f in found])
    return "", lost or ("브라우저가 돌지 않음" if skipped else "")


def _worst(text, rows):
    """바깥 주소가 먼저, 다음은 감시 스크립트의 말, 그것도 없으면 HyperFrames 의 말."""
    hit = BLOCKED.search(text)
    if hit:
        return f"화면 폴더 밖을 읽으려 함: {hit.group(1)}"
    told = re.findall(MARK + " (.*)", text) or rows
    return "; ".join(list(dict.fromkeys(x.strip()[:300] for x in told))[:5])
