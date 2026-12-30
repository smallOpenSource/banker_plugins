"""시험 전부. 클래스 하나가 묶음 하나다.

python -B test_emg.py                 전부. 도구가 없는 묶음은 까닭을 적고 건너뜀
python -B test_emg.py Cli Comp.test_sheet   묶음이나 시험을 골라서
python -B test_emg.py --require-all   도구가 없어 건너뛴 것을 실패로 봄
python -B test_emg.py --list          시험의 이름만. numpy 와 Pillow 가 없어도 됨
python -B test_emg.py --json Cli      시험이 끝날 때마다 JSON 한 줄. emg.test.mjs 가 읽음
python -B test_emg.py --watch         자동으로 다룰 수 없는 브라우저(Safari)로 재생을 볼 주소를 냄.
                                      그 주소를 열면 재생의 상태와 구석의 투명도를 적고 끝남

건너뛴 까닭은 셋 가운데 하나로 시작한다.
  도구 없음:             --require-all 이 실패로 바꾸는 것은 이것뿐
  이 OS 의 시험이 아님:
  따로 도는 묶음:        emg.test.mjs 가 고르지 않은 묶음에 붙임
"""

import ast
import atexit
import contextlib
import copy
import functools
import hashlib
import http.server
import io
import itertools
import json
import os
import pathlib
import re
import shlex
import shutil
import signal
import subprocess
import sys
import sysconfig
import tempfile
import textwrap
import threading
import time
import tracemalloc
import types
import unicodedata
import unittest
import warnings
from unittest import mock

sys.dont_write_bytecode = True


# ---- 이름과 결과 내기. numpy 와 Pillow 를 가져오기 전에 쓰므로 맨 위에 둔다 ----


def catalog():
    """시험마다 {group, test, name, chained}. 이 파일을 가져오지 않고 글로만 읽는다.

    이름은 `emg: <묶음>.<시험>`. 설명의 첫 줄이 `emg: `, `화면: `, `블렌더: ` 로 시작하면 그 줄을 앞에 쓴다.
    chained 는 앞 시험의 결과를 이어 고치는 묶음이라 하나만 골라 돌릴 수 없다는 뜻이다.
    """
    rows = []
    for group in ast.parse(pathlib.Path(__file__).read_text("utf-8")).body:
        if not isinstance(group, ast.ClassDef):
            continue
        chained = any(getattr(base, "id", "") == "Small" for base in group.bases)
        cases = [f for f in group.body if isinstance(f, ast.FunctionDef)]
        for case in sorted(cases, key=lambda f: f.name):
            if case.name.startswith("test_"):
                where = f"{group.name}.{case.name}"
                head = (ast.get_docstring(case) or "").split("\n")[0]
                titled = head.startswith(("emg: ", "화면: ", "블렌더: "))
                name = f"{head} ({where})" if titled else where
                rows.append(
                    {
                        "group": group.name,
                        "test": case.name,
                        "name": name if name.startswith("emg: ") else f"emg: {name}",
                        "chained": chained,
                    }
                )
    return rows


def picked(words):
    """명령줄에 적은 묶음과 시험. 적지 않았으면 전부."""
    rows = catalog()
    if not words:
        return rows
    known = {r["group"] for r in rows} | {f"{r['group']}.{r['test']}" for r in rows}
    lost = [w for w in words if w not in known]
    if lost:
        sys.exit("모르는 묶음이나 시험: " + ", ".join(lost))
    return [
        r for r in rows if r["group"] in words or f"{r['group']}.{r['test']}" in words
    ]


def tell(row, result, why="", secs=0.0):
    """시험 하나의 결과를 한 줄로. 도구가 없는 것은 --require-all 이면 실패다."""
    if result == "skip" and why.startswith(NO_TOOL) and STRICT:
        result = "fail"
    line = {"name": row["name"], "result": result, "why": why, "secs": round(secs, 2)}
    print(json.dumps(line, ensure_ascii=False), file=OUT, flush=True)


def lacking(name):
    """이 파이썬으로는 돌릴 수 없다. 시험의 이름마다 그 까닭으로 건너뛴다."""
    why = NO_TOOL + name
    if "--json" in sys.argv:
        for row in picked(WORDS):
            tell(row, "skip", why)
    else:
        print(why)
    sys.exit(1 if STRICT else 0)


NO_TOOL, OTHER_OS = "도구 없음: ", "이 OS 의 시험이 아님: "
STRICT = "--require-all" in sys.argv
WORDS = [a for a in sys.argv[1:] if not a.startswith("--")]
OUT = sys.stdout

if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8")
    if "--list" in sys.argv:
        for listed in picked(WORDS):
            print(json.dumps(listed, ensure_ascii=False))
        sys.exit()
    if not (3, 11) <= sys.version_info[:2] <= (3, 15):
        lacking("python 3.11~3.15")

try:
    import numpy as np
    from PIL import Image, ImageDraw
except ModuleNotFoundError as lost_module:
    if __name__ != "__main__" or lost_module.name not in ("numpy", "PIL"):
        raise
    lacking({"PIL": "Pillow"}.get(lost_module.name, lost_module.name))

import emg  # noqa: E402
import emg_comp as comp  # noqa: E402
import emg_page  # noqa: E402
import emg_smoke  # noqa: E402
import emg_tools  # noqa: E402
import test_fake_blender  # noqa: E402

HERE = pathlib.Path(__file__).resolve().parent
SKILL = HERE.parent
ASSETS = SKILL / "assets"
TMP = os.environ.get("EMG_TEST_TMP") or None


@atexit.register
def sweep():
    """시험이 만든 프로젝트는 지워졌으므로, 그 확인 폴더도 지운다."""
    for folder in pathlib.Path(tempfile.gettempdir()).glob(emg.CHECK_DIR + "*"):
        owner = emg._read_json(folder / emg.CHECK_MARK).get("project")
        if owner and not pathlib.Path(owner).exists():
            shutil.rmtree(folder, ignore_errors=True)


def start(root):
    """예제를 복사해 새 프로젝트를 만든다."""
    with contextlib.redirect_stdout(io.StringIO()):
        emg.init(root)


def temp_folder(case):
    folder = pathlib.Path(tempfile.mkdtemp(dir=TMP))
    case.addCleanup(shutil.rmtree, folder, True)
    return folder


@contextlib.contextmanager
def env(**cells):
    """환경 변수를 잠시 바꾼다."""
    before = {k: os.environ.get(k) for k in cells}
    os.environ.update(cells)
    try:
        yield
    finally:
        for k, v in before.items():
            if v is None:
                del os.environ[k]
            else:
                os.environ[k] = v


def hidden():
    """Windows 에서 콘솔 창을 띄우지 않는다."""
    return {"creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0)}


def command(*args):
    return [sys.executable, "-B", str(HERE / "emg.py"), *map(str, args)]


def cli(*args):
    """명령줄 그대로 돌리고 (종료 코드, 나온 글)."""
    done = subprocess.run(
        command(*args),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        env={**os.environ, "PYTHONIOENCODING": "utf-8"},
        **hidden(),
    )
    return done.returncode, done.stdout.decode("utf-8", "replace")


def inside(*args):
    """명령줄을 이 프로세스 안에서 돌린다. 파이썬을 새로 띄우지 않아 cli 보다 빠르다."""
    said = io.TextIOWrapper(io.BytesIO(), encoding="utf-8")
    with contextlib.redirect_stdout(said), contextlib.redirect_stderr(said):
        with mock.patch.object(emg, "_catch_signals"):
            code = emg.main([str(a) for a in args])
    said.seek(0)
    return code, said.read()


def processes():
    """지금 도는 프로세스마다 (PID, 부모 PID, 명령줄)."""
    if os.name == "nt":
        ask = (
            "[Console]::OutputEncoding = [Text.Encoding]::UTF8; "
            "Get-CimInstance Win32_Process | ForEach-Object "
            "{ '{0} {1} {2}' -f $_.ProcessId, $_.ParentProcessId, $_.CommandLine }"
        )
        args = ["powershell", "-NoProfile", "-Command", ask]
    else:
        # macOS 의 ps 는 = 뒤를 모두 머리글로 읽으므로 칸마다 따로 준다
        args = ["ps", "-axww", "-o", "pid=", "-o", "ppid=", "-o", "command="]
    done = subprocess.run(args, capture_output=True, check=True, **hidden())
    text = done.stdout.decode("utf-8", "replace")
    rows = re.findall(r"^\s*(\d+) +(\d+) ?(.*?)\s*$", text, re.M)
    return [(int(pid), int(up), line) for pid, up, line in rows]


def commands():
    return [line for _, _, line in processes()]


def below(pid):
    """그 프로세스가 띄운 것과 그 아래 전부의 {PID: 명령줄}.

    Windows 의 콘솔(conhost)은 띄운 쪽과 함께 사라지므로 뺀다.
    """
    rows = [row for row in processes() if "conhost.exe" not in row[2].lower()]
    found, last = {}, {pid}
    while last:
        new = {p: line for p, up, line in rows if up in last and p not in found}
        found.update(new)
        last = set(new)
    return found


def still_there(pids, seconds=0):
    """pids 가 모두 사라지기를 seconds 초까지 기다린다. 남은 것의 {PID: 명령줄}."""
    end = time.monotonic() + seconds
    while True:
        left = {p: line for p, _, line in processes() if p in pids}
        if not left or time.monotonic() >= end:
            return left
        time.sleep(0.3)


def kill_tree(process):
    """부모와 자식(Blender)을 함께 끝낸다. 제가 띄운 프로세스와 그 아래의 PID 만 끊는다."""
    if os.name == "nt":
        subprocess.run(
            ["taskkill", "/PID", str(process.pid), "/T", "/F"],
            capture_output=True,
            **hidden(),
        )
    else:
        mine = below(process.pid)
        process.kill()
        for pid in mine:
            with contextlib.suppress(ProcessLookupError):
                os.kill(pid, signal.SIGKILL)
    process.wait()


def wait_until(ready, why, seconds=90):
    end = time.monotonic() + seconds
    while not ready():
        if time.monotonic() > end:
            raise AssertionError(f"{seconds}초를 기다려도 {why}")
        time.sleep(0.05)


def hashes(folder):
    return {
        p.name: hashlib.sha256(p.read_bytes()).hexdigest()
        for p in pathlib.Path(folder).iterdir()
        if p.is_file()
    }


def pixels(path):
    with Image.open(path) as image:
        return np.asarray(image.convert("RGBA"))


def documents():
    """배포되는 글. 이름마다 내용."""
    files = [SKILL / "SKILL.md", *sorted((SKILL / "references").glob("*.md"))]
    return {p.name: p.read_text("utf-8") for p in files}


def section(text, title):
    """제목이 title 인 절. 같은 깊이의 다음 제목에서 끝난다."""
    hit = re.search(rf"^(#+) {re.escape(title)}$(.*?)(?=^\1 |\Z)", text, re.M | re.S)
    if not hit:
        raise AssertionError(f"절이 없음: {title}")
    return hit[2]


def short_screen():
    """authoring.md 에 실은, 글자 한 줄만 있는 화면."""
    return re.search(r"```html\n(<!doctype html>.*?)```", documents()["authoring.md"], re.S)[1]


def imports(path):
    """파일이 가져오는 모듈의 이름."""
    found = set()
    for node in ast.walk(ast.parse(path.read_text("utf-8"))):
        if isinstance(node, ast.Import):
            found |= {a.name.split(".")[0] for a in node.names}
        elif isinstance(node, ast.ImportFrom):
            found.add((node.module or "").split(".")[0])
    return found


class Cli(unittest.TestCase):
    """설정 검사, 키, 도구 찾기. Blender 도 HyperFrames 도 부르지 않는다."""

    def setUp(self):
        self.tmp = temp_folder(self)
        self.root = self.tmp / "p"
        start(self.root)

    def edit(self, **cells):
        path = self.root / "project.json"
        cfg = json.loads(path.read_text("utf-8"))
        cfg.update(cells)
        path.write_text(json.dumps(cfg), "utf-8")

    def stops(self, code, text, call, *args):
        # emg.py 와 emg_blend.py 는 라이선스가 달라 Stop 을 저마다 가짐
        with self.assertRaises(Exception) as got:
            call(*args)
        self.assertEqual(type(got.exception).__name__, "Stop", got.exception)
        self.assertEqual(got.exception.code, code, got.exception.message)
        self.assertIn(text, got.exception.message)

    def test_example_is_valid(self):
        cfg = emg.load_config(self.root)
        self.assertEqual(cfg["stillScale"], 1.5)
        self.assertEqual(cfg["screens"]["main"]["size"], [1280, 800])

    def test_bad_cells_name_the_cell(self):
        rows = [
            ({"sizes": [1, 1]}, "sizes"),
            ({"alt": "  "}, "alt"),
            ({"size": [1441, 900]}, "size"),
            ({"size": 3}, "size"),
            ({"fps": 29.97}, "fps"),
            ({"fps": True}, "fps"),
            ({"length": 0}, "length"),
            ({"camera": {"zoom": 1}}, "camera.zoom"),
            ({"shadow": {"color": "red"}}, "shadow.color"),
            ({"film": {"maxBytes": 0}}, "film.maxBytes"),
            ({"screens": {"a b": {"src": "screens/a.png"}}}, "screens.a b"),
            ({"screens": {"a": {"src": "../a.png"}}}, "screens.a.src"),
            ({"screens": {"a": {"src": "a/index.html"}}}, "screens.a.src"),
            ({"screens": {"a": {"src": "screens/none.png"}}}, "screens.a.src"),
            (
                {"screens": {"a": {"src": "screens/a.png", "size": [64, 64]}}},
                "screens.a.size",
            ),
        ]
        Image.new("RGB", (64, 40)).save(self.root / "screens/a.png")
        path = self.root / "project.json"
        good = path.read_text("utf-8")
        for cells, cell in rows:
            with self.subTest(cells):
                path.write_text(good, "utf-8")
                self.edit(**cells)
                self.stops(2, cell, emg.load_config, self.root)
        path.write_text("{", "utf-8")
        self.stops(2, "project.json", emg.load_config, self.root)

    def test_screen_stays_in_its_folder(self):
        page = self.root / "screens/main/index.html"
        good = page.read_text("utf-8")
        for bad in (
            '<img src="https://a.test/x.png">',
            '<img srcset="https://a.test/x.png 2x">',
            '<img src="/x.png">',
            '<img src="../../x.png">',
            "<style>i{background:url(//a.test/x)}</style>",
            '<style>@import "http://a.test/x.css";</style>',
        ):
            with self.subTest(bad):
                page.write_text(good.replace("</body>", bad + "</body>"), "utf-8")
                self.stops(2, "screens.main", emg.load_config, self.root)
        inline = '<img src="data:image/png;base64,AA"></body>'
        page.write_text(good.replace("</body>", inline), "utf-8")
        emg.load_config(self.root)

    def test_cut_screen_picture(self):
        """emg: 잘린 화면 PNG 는 2 와 그 이름"""
        path = self.root / "screens/flat.png"
        Image.effect_noise((64, 40), 90).save(path)
        self.edit(screens={"main": {"src": "screens/flat.png"}})
        whole = path.read_bytes()
        emg.load_config(self.root)
        for size in (0, 12, 40, len(whole) // 2):
            for tail in (b"", bytes(len(whole) - size)):  # 뒤가 0 으로 채워진 것도
                with self.subTest(size, tail=len(tail)):
                    path.write_bytes(whole[:size] + tail)
                    self.stops(2, "flat.png", emg.load_config, self.root)
                    self.stops(2, "screens.main.src", emg.load_config, self.root)

    def test_links_and_scripts_are_not_files(self):
        """화면: 링크와 정규식은 통과, 바깥 그림은 2"""
        for fine in (
            '<a href="/pricing">값</a>',
            '<a href="https://a.test/">밖</a><map><area href="/x"></map>',
            "<script>const src = /ab/; const url = (x) => x; url(/ab/);</script>",
            '<!-- <img src="/x.png"> --><svg><use href="#mark"/></svg>',
            "<style>@namespace url(http://www.w3.org/2000/svg);</style>",
        ):
            with self.subTest(fine):
                self.add_to_page(fine)
                emg.load_config(self.root)
        for bad in (
            '<img src="https://a.test/x.png">',
            "<img src=//a.test/x.png>",
            '<a href="/x"><img src="/x.png"></a>',
            '<svg><image href="https://a.test/x.png"/></svg>',
            '<video poster="../../x.png"></video>',
        ):
            with self.subTest(bad):
                self.add_to_page(bad)
                self.stops(2, "폴더 밖", emg.load_config, self.root)

    def test_every_file_must_be_there(self):
        """화면이 읽는 파일은 렌더할 사본에 들어가야 한다. 스타일의 주소는 그 파일의 자리에서 센다."""
        home = self.root / "screens/main"
        for name in ("한 장.png", "in/b.png", ".hid/c.png", ".d.png"):
            (home / name).parent.mkdir(exist_ok=True)
            Image.new("RGB", (4, 4)).save(home / name)
        (home / "in/e.css").write_text("i { background: url(b.png) }", "utf-8")
        data = "data:image/png;base64,AA=="
        for fine in (
            '<img src="한%20장.png?v=1#x"><img src=" in/b.png ">',
            f'<img srcset="{data} 1x, in/b.png 2x,한%20장.png 3x">',
            '<link rel="stylesheet" href="in/e.css"><video poster="in/b.png"></video>',
            '<style>@import "in/e.css"; i { background: url( "한 장.png" ) }</style>',
            '<img src=""><img src="in\\b.png">',
        ):
            with self.subTest(fine):
                self.add_to_page(fine)
                emg.load_config(self.root)
        for bad, why in (
            ('<img src="none.png">', "없음: none.png"),
            ('<img srcset="in/b.png 1x, none.png 2x">', "없음: none.png"),
            ('<video><source src="none.webm"></video>', "없음: none.webm"),
            ('<video poster="none.png"></video>', "없음: none.png"),
            ('<link rel="stylesheet" href="none.css">', "없음: none.css"),
            ("<style>@import 'none.css';</style>", "없음: none.css"),
            ('<i style="background: url(none.png)"></i>', "없음: none.png"),
            ('<img src=".hid/c.png">', "점으로 시작하는"),
            ('<img src=".d.png">', "점으로 시작하는"),
        ):
            with self.subTest(bad):
                self.add_to_page(bad)
                self.stops(2, why, emg.load_config, self.root)
        self.add_to_page("")
        (home / "in/e.css").write_text("i { background: url(in/b.png) }", "utf-8")
        self.stops(2, "e.css", emg.load_config, self.root)

    def add_to_page(self, text):
        """예제 화면의 본문 끝에 덧붙인다. 앞에 덧붙인 것은 지운다."""
        page = self.root / "screens/main/index.html"
        if not hasattr(self, "page"):
            self.page = page.read_text("utf-8")
        page.write_text(self.page.replace("</body>", text + "</body>"), "utf-8")

    def test_nine_kinds_of_css(self):
        """화면: 올바른 CSS 아홉 꼴은 통과"""
        rows = [
            '<p style="font-family: NAME">글</p><b>글</b>',
            '<style>p { font-family: "NAME" !important }</style>',
            '<style>:root { --f: "NAME", serif } p { font-family: var(--f) }</style>',
            '<style>p { /* font-family: "A" */ font-family: /* 말; */ "NAME"; }</style>',
            '<style>p { font: 700 calc(10px + (2vw * 2)) "NAME", serif }</style>',
            "<style>p { font: italic large/1.2 NAME, serif }</style>",
            '<style>p { font-family: "NAME" } b { font-family: initial }</style>',
            '<style>:root { --body-font: 16px } p { font-family: "NAME" }</style>',
            "<style>p { font: oblique 14deg 700 20px / 1.2 NAME }</style>",
        ]
        self.assertEqual(len(rows), 9)
        for row in rows:
            with self.subTest(row):
                self.add_to_page(row.replace("NAME", "Screen"))
                emg.load_config(self.root)
                self.add_to_page(row.replace("NAME", "Roboto"))
                with self.assertRaises(emg.Stop) as got:
                    emg.load_config(self.root)
                self.assertEqual(got.exception.code, 2)
                self.assertRegex(got.exception.message, "Roboto.*@font-face")
                self.assertNotRegex(got.exception.message, r"</?\w")

    def test_font_attributes(self):
        """화면: SVG 의 font-family 속성도 CSS 와 같게 봄"""
        for row in (
            '<svg><text font-size="30" font-family="NAME">글</text></svg>',
            "<svg><g font-family=\"'NAME', serif\"><text>글</text></g></svg>",
            '<style>:root { --f: NAME }</style><svg><text font-family="var(--f)">글</text></svg>',
            '<font face="NAME">글</font>',
        ):
            with self.subTest(row):
                self.add_to_page(row.replace("NAME", "Screen"))
                emg.load_config(self.root)
                self.add_to_page(row.replace("NAME", "Roboto"))
                self.stops(2, "Roboto", emg.load_config, self.root)
        # 그림만 있는 SVG 에 도구가 적는 값, 글꼴을 정하는 요소, 빈 값은 쓰는 글꼴이 아니다
        self.add_to_page('<svg><g font-family="none"><path d="M0 0"/></g></svg>')
        (self.root / "screens/main/icon.svg").write_text(
            '<svg><font><font-face font-family="icon"/></font><g font-family=""/></svg>',
            "utf-8",
        )
        emg.load_config(self.root)

    def test_css_file_with_a_mark(self):
        """맨 앞에 BOM 이 붙은 CSS 파일의 @font-face 도 읽는다."""
        home = self.root / "screens/main"
        face = '@font-face { font-family: Mine; src: url("f.woff2") }'
        (home / "f.woff2").write_bytes(b"x")
        (home / "a.css").write_text(face + " p { font-family: Mine }", "utf-8-sig")
        self.add_to_page('<link rel="stylesheet" href="a.css">')
        emg.load_config(self.root)

    def test_more_css(self):
        """이름을 읽는 법의 나머지. 읽지 못하면 그렇게 말한다."""
        screen = '@font-face { font-family: Mine; src: url("f.woff2") }'
        (self.root / "screens/main/f.woff2").write_bytes(b"x")
        for fine in (
            "p { font-family: \\53 creen, 'Screen' }",
            "p { FONT-FAMILY: SCREEN; font: inherit }",
            "p { font: clamp(1rem, calc(1px + (2vw * (3 - 1))), 5rem)/calc(1em + 2px) Screen }",
            ":root { --a: var(--b) } p { --b: Screen; font-family: var(--none, var(--a)), serif }",
            "p { font: 20px/1.2 var(--f, Screen) }",
            "@media (width > 1px) { p { font-family: Screen } } i:hover { color: red }",
            screen + " p { font-family: Mine }",
            "p { font-family: Screen; content: 'font-family: Roboto; }' }",
        ):
            with self.subTest(fine):
                self.add_to_page(f"<style>{fine}</style>")
                emg.load_config(self.root)
        for bad, why in (
            (f"/* {screen} */ p {{ font-family: Mine }}", "@font-face"),
            ("@font-face { font-family: Mine } p { font-family: Mine }", "@font-face"),
            ("p { font: menu }", "@font-face"),
            ("p { font-family: ui-rounded, Screen }", "@font-face"),
            (
                ".a { --f: Screen } .b { --f: Roboto } p { font-family: var(--f) }",
                "@font-face",
            ),
            ("p { font-family: var(--none) }", "읽지 못함"),
            ("p { --f: var(--f); font-family: var(--f) }", "읽지 못함"),
            ("p { font: 700 Screen }", "읽지 못함"),
        ):
            with self.subTest(bad):
                self.add_to_page(f"<style>{bad}</style>")
                self.stops(2, why, emg.load_config, self.root)

    def test_unknown_font_is_refused(self):
        page = self.root / "screens/main/index.html"
        good = page.read_text("utf-8")
        mine = 'font-family: "Screen", sans-serif;'
        self.assertIn(mine, good)
        for bad in (
            "font-family: system-ui, sans-serif;",
            "font-family: Roboto, sans-serif;",
            'font: 700 20px/1.2 "Inter", sans-serif;',
        ):
            with self.subTest(bad):
                page.write_text(good.replace(mine, bad), "utf-8")
                self.stops(2, "@font-face", emg.load_config, self.root)
        page.write_text(
            good.replace(mine, 'font: 700 20px/1.2 "Screen", sans-serif;'), "utf-8"
        )
        emg.load_config(self.root)

    def test_page_in_another_encoding_names_the_cell(self):
        page = self.root / "screens/main/index.html"
        page.write_bytes(page.read_text("utf-8").encode("cp949", "replace"))
        self.stops(2, "screens.main.src", emg.load_config, self.root)

    def test_policy_goes_before_the_content(self):
        """CSP 는 문서 꼴이 어떻든 본문보다 앞, 문서 종류보다 뒤에 들어간다."""
        page = self.tmp / "index.html"
        body = '<{} data-composition-id="main">x</{}>'
        for start_, tag in (
            ("<!doctype html><html><head><title>t</title>", "div"),
            ("<!-- 말 --><!doctype html>\n<html lang='ko'>\n", "div"),
            ("<!doctype html>", "header"),
            ("", "main"),
        ):
            with self.subTest(start_ + tag):
                page.write_text(start_ + body.format(tag, tag), "utf-8")
                emg._close_page(self.tmp)
                text = page.read_text("utf-8")
                policy = text.index("Content-Security-Policy")
                self.assertTrue(text[policy:].split(">", 1)[1].startswith("<script>{"))
                watch = text.index(emg_page.MARK)
                self.assertLess(policy, watch)
                self.assertLess(watch, text.index(f"<{tag} data-no-timeline"))
                if "<!doctype" in start_:
                    self.assertLess(text.index("<!doctype"), policy)

    def test_real_old_python(self):
        """emg: 옛 파이썬에서 안내와 3"""
        old = pathlib.Path("/usr/bin/python3")
        ask = [old, "-c", "import sys; sys.exit(sys.version_info[:2] != (3, 6))"]
        if not old.is_file() or subprocess.run(ask, **hidden()).returncode:
            self.skipTest(OTHER_OS + "/usr/bin/python3 이 3.6 인 Linux 에만 있음")
        plain = {k: v for k, v in os.environ.items() if not k.startswith("PYTHON")}
        plain.pop("LC_ALL", None)
        for args in (["doctor"], ["init", self.tmp / "q"], ["build", self.root]):
            with self.subTest(args[0]):
                done = subprocess.run(
                    [old, "-B", HERE / "emg.py", *args],
                    capture_output=True,
                    env={**plain, "LANG": "C"},
                )
                text = done.stderr.decode("utf-8")
                self.assertEqual(done.returncode, 3, text)
                self.assertIn("3.11", text)
                self.assertIn(str(old), text)
                self.assertNotIn("Traceback", text)
                self.assertEqual(done.stdout, b"")
        self.assertFalse((self.tmp / "q").exists())

    def test_python_range(self):
        """emg: 받아 주는 파이썬 판"""
        ran = self.enterContext(mock.patch.object(emg, "doctor", return_value=0))
        for minor, code in ((6, 3), (10, 3), (11, 0), (13, 0), (15, 0), (16, 3)):
            err = io.TextIOWrapper(io.BytesIO(), "ascii")
            with self.subTest(minor), mock.patch.object(
                sys, "version_info", (3, minor, 1, "final", 0)
            ), contextlib.redirect_stderr(err):
                before = ran.call_count
                self.assertEqual(emg.main(["doctor"]), code)
                self.assertEqual(ran.call_count - before, code == 0)
                err.flush()
                text = err.buffer.getvalue().decode("utf-8")
                self.assertEqual("3.11" in text and "3.15" in text, code == 3)

    def test_advice_names_this_python(self):
        """emg: 설치 안내가 지금 도는 파이썬을 가리킴"""
        hide = "import sys; sys.modules['numpy'] = None; import emg; "
        done = subprocess.run(
            [sys.executable, "-B", "-c", hide + "sys.exit(emg.main(['doctor']))"],
            capture_output=True,
            cwd=HERE,
            env={**os.environ, "PYTHONIOENCODING": "utf-8"},
            **hidden(),
        )
        text = done.stdout.decode("utf-8")
        self.assertEqual(done.returncode, 3, done.stderr)
        line = next(x for x in text.splitlines() if x.startswith("numpy: "))
        self.assertIn(f'"{sys.executable}"', line)
        self.assertIn("--no-index --find-links", line)

    def test_advice_for_each_kind_of_python(self):
        """pip 가 막힌 파이썬에는 venv 를. 명령은 어느 셸에나 맞고, PowerShell 의 & 는 따로 알린다."""
        lib = self.tmp / "lib"
        lib.mkdir()
        with mock.patch.object(sysconfig, "get_path", return_value=str(lib)):
            with mock.patch.object(sys, "prefix", sys.base_prefix):
                self.assertNotIn("venv", emg_tools.pip_advice("numpy"))
                (lib / "EXTERNALLY-MANAGED").write_text("", "utf-8")
                self.assertIn(
                    f'"{sys.executable}" -m venv', emg_tools.pip_advice("numpy")
                )
            with mock.patch.object(sys, "prefix", str(self.tmp)):
                self.assertNotIn("venv", emg_tools.pip_advice("numpy"))
        for system, sign in (("nt", True), ("posix", False)):
            with mock.patch.object(emg_tools.os, "name", system):
                text = emg_tools.pip_advice("numpy")
                self.assertIn(f': "{sys.executable}" -m pip install numpy', text)
                self.assertEqual("PowerShell 에서는 맨 앞에 & " in text, sign)

    def test_node_gets_a_closed_proxy(self):
        _, kw = emg._low(["x"], {})
        self.assertEqual(kw["env"]["HTTPS_PROXY"], "http://127.0.0.1:9")
        self.assertEqual(kw["env"]["NODE_USE_ENV_PROXY"], "1")
        self.assertIn("[::1]", kw["env"]["NO_PROXY"].split(","))
        for name in ("NO_UPDATE_CHECK", "NO_AUTO_INSTALL", "NO_TELEMETRY"):
            self.assertEqual(kw["env"][f"HYPERFRAMES_{name}"], "1")

    def test_source_key(self):
        def key(blender="4.5.0"):
            return emg.source_key(self.root, emg.load_config(self.root), blender)

        first = key()
        self.assertNotEqual(first, key("4.5.1"))
        self.edit(alt="다른 글", shadow={"floor": 0.1}, film={"maxBytes": 5000})
        page = self.root / "screens/main/index.html"
        page.write_text(page.read_text("utf-8").replace("이번 주", "지난 주"), "utf-8")
        self.assertEqual(first, key())
        for cells in (
            {"fps": 24},
            {"params": {}},
            {"stillScale": 2},
            {"samples": {"still": 9}},
        ):
            self.edit(**cells)
            self.assertNotEqual(first, key())
            first = key()
        (self.root / "ref").mkdir()
        (self.root / "ref/a.png").write_bytes(b"1")
        self.assertNotEqual(first, key())

    def test_source_key_on_another_system(self):
        """emg: 줄 끝과 파일 차례가 달라도 소스 키가 같음"""
        cfg = emg.load_config(self.root)
        ref = self.root / "ref"
        ref.mkdir()
        for name in ("B.svg", "a.json", "한글.py", "c.png"):
            (ref / name).write_bytes(b"one\ntwo\n")
        there = self.tmp / "there"
        for path in emg._files(self.root):
            name = path.relative_to(self.root).as_posix()
            to = there / unicodedata.normalize("NFD", name)
            to.parent.mkdir(parents=True, exist_ok=True)
            data = path.read_bytes()
            text = path.suffix not in (".png", ".woff2", ".md")
            to.write_bytes(data.replace(b"\n", b"\r\n") if text else data)
        code = self.tmp / "code"
        code.mkdir()
        blend = (HERE / "emg_blend.py").read_bytes()
        (code / "emg_blend.py").write_bytes(blend.replace(b"\n", b"\r\n"))
        want = emg.source_key(self.root, cfg, "4.5.18")
        page = emg.screen_key(self.root / "screens/main", 30, "0")
        files = emg._files
        # Windows 는 대문자와 소문자를 섞어 차례를 매긴다
        mixed = lambda *a: sorted(files(*a), key=lambda p: str(p).lower())  # noqa: E731
        with mock.patch.object(emg, "HERE", code), mock.patch.object(
            emg, "_files", mixed
        ):
            self.assertEqual(emg.source_key(there, cfg, "4.5.18"), want)
            self.assertEqual(emg.screen_key(there / "screens/main", 30, "0"), page)
            for name in ("c.png", "a.json"):  # 그림의 바이트와 글의 내용은 그대로 본다
                with self.subTest(name):
                    good = (there / "ref" / name).read_bytes()
                    (there / "ref" / name).write_bytes(b"one\r\ntwo!\r\n")
                    self.assertNotEqual(emg.source_key(there, cfg, "4.5.18"), want)
                    (there / "ref" / name).write_bytes(good)
            (there / "ref/c.png").write_bytes(b"one\r\ntwo\r\n")
            self.assertNotEqual(emg.source_key(there, cfg, "4.5.18"), want)

    def test_output_key(self):
        """이 스킬의 파일이 바뀌면 합성을 다시 한다. 입체 층의 코드는 층의 키가 본다."""
        code = self.tmp / "code"
        shutil.copytree(HERE, code, ignore=shutil.ignore_patterns("__pycache__"))
        project = emg.Project(self.root)
        project.hyper = "0"
        plan = {"shots": {}, "files": {}}
        self.assertEqual(set(comp.VERSIONS), {"Pillow", "numpy"})
        tools = {"ffmpeg": "8.1", **comp.VERSIONS}
        with mock.patch.object(emg, "HERE", code):
            before = emg._parts(project, plan, tools)
            for name in tools:
                other = emg._parts(project, plan, {**tools, name: "0"})
                self.assertNotEqual(before, other, name)
            for path in sorted(code.glob("emg*.py")):
                path.write_bytes(path.read_bytes() + b"#")
                after = emg._parts(project, plan, tools)
                same = path.name == "emg_blend.py"
                self.assertEqual(before == after, same, path.name)
                before = after

    def test_screen_key(self):
        home = self.root / "screens/main"
        first = emg.screen_key(home, 30, "0.9")
        (home / ".cache").mkdir()
        (home / ".cache/x").write_text("x", "utf-8")
        self.assertEqual(first, emg.screen_key(home, 30, "0.9"))
        self.assertNotEqual(first, emg.screen_key(home, 25, "0.9"))
        self.assertNotEqual(first, emg.screen_key(home, 30, "1.0"))

    def test_half_a_screen_is_not_ready(self):
        """지우거나 옮기다 끊긴 화면 폴더를 다 있는 것으로 보지 않는다."""
        project = emg.Project(self.root)
        project.hyper = "0"
        path = project.html_screens()["main"]
        home = project.screen_folder(path)
        self.assertFalse(project.screen_ready(path))
        home.mkdir(parents=True)
        self.assertFalse(project.screen_ready(path))
        for name in ("a.png", "b.png"):
            (home / name).write_bytes(b"12345")
        self.assertFalse(project.screen_ready(path))
        (home / emg.DONE).write_text(json.dumps(emg._sizes(home)), "utf-8")
        self.assertTrue(project.screen_ready(path))
        self.assertEqual(project.stale_screens(), {})
        (home / "b.png").write_bytes(b"123")
        self.assertFalse(project.screen_ready(path))
        (home / "b.png").unlink()
        self.assertEqual(list(project.stale_screens()), ["main"])

    def test_errors_in_the_output(self):
        """HyperFrames 의 출력에서 화면의 잘못만 고른다."""
        font = "Could not embed local font {}: ENOENT: no such file or directory"
        blocked = "Connecting to 'https://a.test/x' violates the following Content Security Policy"
        (self.tmp / "내 글꼴.woff2").write_bytes(b"x")
        for text, why in (
            (
                "[BrowserManager] Browser launched\nEmbedded local font file: a.woff2",
                "",
            ),
            (f"[WARN] [Compiler] {font.format('내%20글꼴.woff2?v=1')}", ""),
            (f"[WARN] [Compiler] {font.format('b.woff2')}", "b.woff2"),
            ("[Browser:PAGEERROR] x is not defined", "x is not defined"),
            ("[FileServer] 404 Not Found: /none.png", "/none.png"),
            ("  [media_load_failed] image media failed", "image media failed"),
            (
                "[Browser:ERROR] EMG-PAGE-ERROR 예외: 가\n[Browser:PAGEERROR] 나",
                "예외: 가",
            ),
            (
                f"[Browser:ERROR] {blocked}\nx EMG-PAGE-ERROR 예외: 가",
                "https://a.test/x",
            ),
        ):
            with self.subTest(text):
                got = emg_page.render_error(text, self.tmp)
                self.assertIn(why, got)
                self.assertEqual(bool(why), bool(got))
        self.assertNotIn(
            "나", emg_page.render_error("EMG-PAGE-ERROR 가\nPAGEERROR 나", self.tmp)
        )

    def checked(self, project, times, **parts):
        """시안 앞의 화면 살피기를 가짜 HyperFrames 로. 부른 인자들."""
        clean = {
            "browserSkipped": False,
            "lint": {"findings": []},
            "runtime": {"findings": []},
        }
        text = parts.pop("text", None) or json.dumps({**clean, **parts})
        done = subprocess.CompletedProcess([], 0, text, "")
        with mock.patch.object(emg, "run_quiet", return_value=done) as ran:
            try:
                emg.check_screens(project, times)
            finally:
                self.calls = ran.call_args_list
        return [c.args[0] for c in self.calls]

    def test_screens_are_checked_once(self):
        """화면: 통과한 화면과 시각은 다시 살피지 않음"""
        project = emg.Project(self.root)
        project.tools["hyperframes"], project.hyper = "hyper", "0"
        for times, want in (
            ([0, 1.5], "0,0.9"),
            ([0, 1.5], None),
            ([0, 2.5, 9], "1.9,2.967"),
        ):
            got = self.checked(project, times)
            self.assertEqual(
                [a[a.index("--at") + 1] for a in got], [want] if want else []
            )
            for call in self.calls:
                _, kw = emg._low(call.args[0], {"env": call.kwargs["env"]})
                self.assertEqual(kw["env"]["CI"], "1")  # 없으면 브라우저가 5분 남는다
        page = self.root / "screens/main/index.html"
        page.write_text(page.read_text("utf-8") + " ", "utf-8")
        self.assertEqual(len(self.checked(project, [0])), 1)

    def test_only_real_errors_stop_a_draft(self):
        project = emg.Project(self.root)
        project.tools["hyperframes"], project.hyper = "hyper", "0"
        bad = {"severity": "error", "message": "EMG-PAGE-ERROR 예외: x"}
        soft = {"severity": "warning", "message": "좁음"}
        for part in ("lint", "runtime"):
            with self.subTest(part):
                rows = {
                    part: {"findings": [soft, bad]},
                    "browserSkipped": part == "lint",
                }
                with self.assertRaises(emg.Stop) as got:
                    self.checked(project, [0], **rows)
                self.assertEqual(got.exception.code, 2)
                self.assertIn("예외: x", got.exception.message)
                self.assertNotIn("좁음", got.exception.message)
        for lost in (
            {"text": "Error: no browser"},
            {"browserSkipped": True},
            {"runtime": None},
        ):
            with self.subTest(lost), self.assertRaises(emg.Stop) as got:
                self.checked(project, [0], **lost)
            self.assertEqual(got.exception.code, 1)
        fine = {"layout": {"findings": [bad]}, "lint": {"findings": [soft]}}
        self.assertEqual(
            len(self.checked(project, [0], **fine)), 1
        )  # 앞의 실패는 적지 않았다
        self.assertEqual(self.checked(project, [0]), [])

    def test_tool_failure_is_not_blamed_on_the_page(self):
        """화면: 브라우저가 못 떴거나 닫히지 않은 것은 종료 1"""
        project = emg.Project(self.root)
        project.tools["hyperframes"], project.hyper = "hyper", "0"
        page = {"severity": "error", "message": "EMG-PAGE-ERROR 예외: x"}
        for code, message, skipped in (
            ("check_runtime_failure", "Failed to launch the browser process", True),
            ("check_cleanup_failure", "Browser process did not exit", False),
        ):
            tool = {"code": code, "severity": "error", "message": message}
            for found, want, words in (([tool], 1, message), ([tool, page], 2, "x")):
                rows = {"runtime": {"findings": found}, "browserSkipped": skipped}
                with self.subTest(code, want=want):
                    with self.assertRaises(emg.Stop) as got:
                        self.checked(project, [0], **rows)
                    self.assertEqual(got.exception.code, want)
                    self.assertIn(words, got.exception.message)
                    self.assertEqual(message in got.exception.message, want == 1)

    def test_sandbox_is_named_before_the_page(self):
        """화면: 샌드박스가 브라우저를 막으면 화면을 고치라기에 앞서 샌드박스 밖을 말함"""
        project = emg.Project(self.root)
        project.tools["hyperframes"], project.hyper = "hyper", "0"
        project.hyper_env = {"HYPERFRAMES_BROWSER_PATH": "x"}
        page = project.html_screens()["main"]
        said = "{} setup process exited without a result"  # HyperFrames 0.8.216 의 글
        lost = {"code": "check_runtime_failure", "severity": "error"}
        found = [{**lost, "message": said.format("browser")}]
        with self.assertRaises(emg.Stop) as got:
            self.checked(project, [0], runtime={"findings": found}, browserSkipped=True)
        self.assertEqual(got.exception.code, 1)
        self.assertRegex(got.exception.message, "샌드박스 밖에서.*승인.*화면을 고칠 것")
        for text in (said.format("lint"), "Error: disk full"):
            done = subprocess.CompletedProcess([], 1, "", text)
            for work in (
                lambda: project.render_screen("main", page, project.screen_folder(page)),
                lambda: emg._snapshots(project, [0], temp_folder(self)),
            ):
                with self.subTest(text), mock.patch.object(
                    emg, "run_quiet", return_value=done
                ), contextlib.redirect_stdout(io.StringIO()), self.assertRaises(
                    emg.Stop
                ) as got:
                    work()
                self.assertEqual(got.exception.code, 1)
                self.assertIn(text, got.exception.message)
                self.assertEqual("샌드박스 밖" in got.exception.message, "setup" in text)

    def test_force_stops_when_a_file_cannot_be_removed(self):
        with mock.patch.object(
            shutil, "rmtree", side_effect=PermissionError(13, "x", "a.png")
        ), self.assertRaises(PermissionError):
            emg._remove(self.root)

    def test_time_limit_ends_the_children(self):
        """시간 제한이 띄운 자식을 끝낸다. Windows 에서는 그 아래까지. 돌아온 시간이 아니라 PID 를 본다."""
        note = self.tmp / "pids"
        parent = (
            "import os, subprocess, sys\n"
            "p = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(120)'])\n"
            f"open({str(note)!r}, 'w').write(f'{{os.getpid()}} {{p.pid}}')\n"
            "p.wait()"
        )
        for limit in (2, 10, 50):  # 느린 PC 에서는 파이썬이 뜨는 데만 2초가 넘는다
            with self.assertRaises(subprocess.TimeoutExpired):
                emg.run_quiet([sys.executable, "-c", parent], timeout=limit)
            if note.exists():
                break
        child, grandchild = map(int, note.read_text().split())
        ended = [child, grandchild] if os.name == "nt" else [child]
        self.assertEqual(still_there(ended, 5), {})
        if os.name != "nt":  # 약속하지 않은 것. 시험이 남기지 않게 끝낸다
            os.kill(grandchild, signal.SIGKILL)

    def test_limits_can_be_changed(self):
        """기다리는 초는 장마다 늘고, 환경변수로 바꾼다. 잘못 적으면 렌더 전에 2."""
        self.assertEqual([emg.tool_limit(n) for n in (0, 90)], [300, 1200])
        with env(EMG_TOOL_LIMIT="20", EMG_STALL="2.5"):
            self.assertEqual(emg.tool_limit(90), 20)
            self.assertEqual(emg.Project(self.root).stall, 2.5)
        for name in ("EMG_TOOL_LIMIT", "EMG_STALL"):
            for text in ("0", "-1", "nan", "inf", "1분"):
                with self.subTest(name, text=text), env(**{name: text}):
                    self.stops(2, name, emg.Project, self.root)

    def test_progress_while_scanning(self):
        """자세를 살피는 동안에도 5초마다 진행 줄을 낸다."""
        lines = ["EMG-SCAN 1/9", "Fra:1 x", "EMG-SCAN 9/9", "EMG hero 1/2 .1"]
        rows = ["자세 1/9", "자세 9/9", "층 hero 1/2"]
        for tick, want in ((5, []), (-1, rows)):
            tail, said = [], io.StringIO()
            with mock.patch.object(emg, "TICK", tick):
                with contextlib.redirect_stdout(said):
                    emg._follow(lines, tail)
            got = re.findall(r"^(?:자세|층 \S+) \d+/\d+", said.getvalue(), re.M)
            self.assertEqual(got, want)
            self.assertEqual(tail, lines)
        with mock.patch.dict(sys.modules):  # Blender 쪽이 그 줄을 정말 내는지
            blend = test_fake_blender.load()
            for name, value in (("panel_rows", ({}, [])), ("solids", [])):
                setattr(blend, name, lambda value=value: value)
            blend.fingerprints = lambda *args: {}
            blend.state["cfg"] = {"length": 1}
            shots = [{"id": i, "t": i, "scale": 1, "samples": 1} for i in range(3)]
            with contextlib.redirect_stdout(io.StringIO()) as said:
                blend.survey(lambda t: None, shots)
        self.assertEqual(
            said.getvalue(), "".join(f"EMG-SCAN {n}/3\n" for n in (1, 2, 3))
        )

    def test_each_picture_has_its_own_limit(self):
        """그림마다 멈춤 감시를 새로 건다. 한 번만 걸면 오래 걸리는 렌더 전체를 끊는다."""
        done = []

        def render(**_):
            done.append("render")
            path = blend.bpy.context.scene.render.filepath
            pathlib.Path(path).write_bytes(b"x")

        with mock.patch.dict(sys.modules):
            blend = test_fake_blender.load()
            blend.alarm = lambda: done.append("alarm")
            blend.bpy.ops.render.render = render
            for name in ("a.png", "b.png"):
                blend.shoot(self.tmp / name, 1)
        self.assertEqual(done, ["alarm", "render"] * 2)

    def test_compositor_gate(self):
        """블렌더: 판마다 컴포지터를 가려 막음"""
        with mock.patch.dict(sys.modules):
            blend = test_fake_blender.load()
        row = types.SimpleNamespace(
            collection=types.SimpleNamespace(
                name="c", hide_render=False, hide_viewport=False
            ),
            **dict.fromkeys(
                ("exclude", "hide_viewport", "holdout", "indirect_only"), False
            ),
            children=[],
        )
        layer = types.SimpleNamespace(
            layer_collection=row, material_override=None, world_override=None
        )
        tree = types.SimpleNamespace(name="tree")
        bare, full = (types.SimpleNamespace(node_group=g) for g in (None, tree))
        rows = [  # (판, 장면의 칸, 막는지)
            ((4, 5, 18), {"use_nodes": False}, False),
            ((4, 5, 18), {"use_nodes": True}, True),
            ((5, 0, 0), {"use_nodes": True, "compositing_node_group": None}, False),
            ((5, 0, 0), {"use_nodes": True, "compositing_node_group": tree}, True),
            (
                (5, 3, 1),
                {"compositing_node_group": None, "compositor_effects": [bare]},
                False,
            ),
            (
                (5, 3, 1),
                {"compositing_node_group": None, "compositor_effects": None},
                False,
            ),
            (
                (5, 3, 1),
                {"compositing_node_group": None, "compositor_effects": [bare, full]},
                True,
            ),
        ]
        for version, cells, refused in rows:
            render = types.SimpleNamespace(use_freestyle=False)
            scene = types.SimpleNamespace(sequence_editor=None, render=render, **cells)
            with self.subTest(version, **cells), mock.patch.object(
                blend.bpy.app, "version", version, create=True
            ):
                if refused:
                    self.stops(2, "컴포지터", blend.refuse_stage, scene, layer)
                else:
                    blend.refuse_stage(scene, layer)

    def test_color_mask(self):
        """블렌더: 색을 고른 마스크의 메모리"""
        colors = ["#102030", "#f0e0d0", "#30a050", "#304050"]
        want = np.array([[int(c[i : i + 2], 16) for i in (1, 3, 5)] for c in colors])
        # 여러 색 사이에 고르게 흩어진 그림. 거리가 같은 자리도 든다
        raw = np.random.default_rng(3).integers(0, 256, (1024, 1024, 4), np.uint8)
        raw[:8, :, :3] = (0x20, 0x30, 0x40)  # 첫째와 넷째의 한가운데
        near = [((raw[..., :3] - c) ** 2).sum(-1) for c in want]
        near = np.argmin(near, 0)
        with mock.patch.dict(sys.modules):
            blend = test_fake_blender.load()
        blend.in_project = lambda path: path
        image = blend.bpy.data.images.load.return_value = types.SimpleNamespace(
            size=(1024, 1024), colorspace_settings=types.SimpleNamespace()
        )

        def fill(out):
            out[:] = raw[::-1].ravel()
            out /= 255

        image.pixels = types.SimpleNamespace(foreach_get=fill)
        blend.bpy.data.images = types.SimpleNamespace(
            load=lambda *a, **k: image, remove=lambda image: None
        )
        for pick in (0, 1, 3):
            with self.subTest(pick):
                tracemalloc.start()
                try:
                    mask = blend.picture_mask("a.png", colors, pick)
                    peak = tracemalloc.get_traced_memory()[1] / 2**20
                finally:
                    tracemalloc.stop()
                self.assertLess(peak, 60)
                alpha = raw[..., 3].astype(np.float32) / 255
                np.testing.assert_allclose(mask, alpha * (near == pick), atol=1e-6)
        self.stops(2, "비어", blend.picture_mask, "a.png", colors, 4)

    def test_cmd_gets_the_whole_path(self):
        if os.name != "nt":
            self.skipTest(OTHER_OS + "cmd 는 Windows 에만 있음")
        tool = self.tmp / "R&D" / "tool.cmd"
        tool.parent.mkdir()
        show = "import json, sys; print(json.dumps(sys.argv[1:]))"
        write_tool(tool, f'@"{sys.executable}" -c "{show}" %*\r\n')
        done = emg.run_quiet([tool, tool.parent / "a", "--at", "0,1"])
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(json.loads(done.stdout), [str(tool.parent / "a"), "--at", "0,1"])

    def test_ffmpeg_version(self):
        for text, want in (
            ("ffmpeg version 8.1.2-full", "8.1.2"),
            ("ffmpeg version n7.1", "7.1"),
            ("ffmpeg version N-1234-gab built with gcc 13.2.0", "N-1234-gab"),
        ):
            done = subprocess.CompletedProcess([], 0, text, "")
            with self.subTest(text), mock.patch.object(
                emg, "run_quiet", return_value=done
            ):
                self.assertEqual(emg.version("ffmpeg", "x"), want)

    def test_slow_ffmpeg_is_not_usable(self):
        """투명 영상을 만들 수 있는지 물었는데 답이 없으면 쓸 수 없는 도구다. 다른 도구의 줄은 그대로 낸다."""

        def slow(args, timeout=None, **_):
            if "-h" in args:
                raise subprocess.TimeoutExpired(args, timeout)
            return subprocess.CompletedProcess(args, 0, "version 8.1", "")

        names = ("EMG_FFMPEG", "EMG_HYPERFRAMES", "EMG_BLENDER")
        with env(**dict.fromkeys(names, __file__)), mock.patch.object(
            emg, "run_quiet", slow
        ):
            code, text = inside("doctor")
            self.assertEqual(code, 3, text)
            self.assertIn("ffmpeg: 쓸 수 없음. ffmpeg: 실행하지 못함", text)
            self.assertIn("\nnumpy: ", text)
            code, text = inside("build", self.root)
            self.assertEqual(code, 3, text)
            self.assertIn("멈춤(3): ffmpeg: 실행하지 못함", text)
            self.assertNotIn("EMG_TOOL_LIMIT", text)

    def machine(self, **folders):
        """PATH 의 폴더마다 Blender 가 하나씩 있는 PC. 값은 답할 판이고, 비면 답하지 않는다."""
        name = "blender.exe" if os.name == "nt" else "blender"
        paths = {n: self.tmp / n / name for n in folders}
        for path in paths.values():
            path.parent.mkdir()
            path.touch()
        home = str(self.tmp)
        cells = {"PATH": os.pathsep.join(str(p.parent) for p in paths.values())}
        cells.update({"HOME": home, "ProgramFiles": home, "ProgramFiles(x86)": home})

        def ask(tool, program, *words):
            found = folders[pathlib.Path(program).parent.name]
            text = f"Blender {found}\n\tbuild date: 2026-01-01" if found else ""
            return subprocess.CompletedProcess([], 0 if found else 1, text, "x")

        def pick(written="", **given):
            got = emg_tools.pick_blender(ask, written, {**cells, **given}, home)
            where = pathlib.Path(got["program"]).parent.name
            return where, got["tested"], len(got["notes"])

        return paths, pick

    def test_choosing_blender(self):
        """돌려 본 가장 새 판을 고르고, 먼저 찾은 것을 지나치면 알린다."""
        paths, pick = self.machine(a="4.2.0", b="5.3.1", c="4.5.18", d="5.10.0")
        self.assertEqual(pick(), ("b", True, 1))
        # 이 프로젝트를 그린 판이 있으면 새 판을 깐 것만으로 바꾸지 않는다. 못 쓰는 판이면 따르지 않는다
        self.assertEqual(pick("4.5.18"), ("c", True, 1))
        self.assertEqual(pick("5.10.0"), ("d", False, 2))
        for written in ("4.2.0", "4.5.17"):
            self.assertEqual(pick(written), ("b", True, 1))
        # 환경변수로 준 것은 맞지 않아도 바꾸지 않는다. EMG_BLENDER 가 먼저다
        shared = {"BANKER_BLENDER": str(paths["c"])}
        self.assertEqual(pick(**shared), ("c", True, 0))
        self.assertEqual(pick("5.3.1", **shared), ("c", True, 0))
        self.assertEqual(pick(**shared, EMG_BLENDER=str(paths["b"])), ("b", True, 0))
        with self.assertRaises(emg.Stop) as got:
            pick(EMG_BLENDER=str(paths["a"]))
        self.assertEqual(got.exception.code, 3)
        for word in ("4.2.0", "4.5", str(paths["a"])):
            self.assertIn(word, got.exception.message)

    def test_refused_blender_is_passed_over(self):
        """emg: 운영체제가 실행을 거절한 블렌더는 지나쳐 다음 것을 고름"""
        paths, _ = self.machine(a="", b="")
        bad, good = paths["a"], paths["b"]
        bad.write_bytes(b"\x7fELF" + bytes(range(256)) * 4)  # 이 PC 에서 돌 수 없는 파일
        bad.chmod(0o755)
        real = subprocess.Popen

        def machine(refusal=None):
            """good 만 답하는 PC. refusal 이 없으면 bad 는 정말로 띄워 본다."""

            def start_(args, **kw):
                if str(good) in args:
                    said = "print('Blender 4.5.18')"
                    return real([sys.executable, "-c", said], **kw)
                if refusal and str(bad) in args:
                    raise refusal
                return real(args, **kw)

            return mock.patch.object(emg.subprocess, "Popen", start_)

        home = str(self.tmp / "none")
        cells = {"PATH": os.pathsep.join(str(p.parent) for p in (bad, good))}
        cells.update({"HOME": home, "ProgramFiles": home, "ProgramFiles(x86)": home})
        for refusal in (
            None,
            OSError(86, "Bad CPU type in executable"),  # 칩이 다른 Mac 용
            OSError(26, "Text file busy"),
            OSError(8, "%1 is not a valid Win32 application", None, 193),
        ):
            with self.subTest(refusal), machine(refusal):
                got = emg_tools.pick_blender(emg._ask, "", cells, home)
                self.assertEqual(got["program"], str(good))
                self.assertEqual(len(got["notes"]), 1)
                only = {**cells, "PATH": str(bad.parent)}
                self.stops(3, str(bad if refusal is None else refusal.strerror),
                           emg_tools.pick_blender, emg._ask, "", only, home)

    def test_no_blender_fits(self):
        """쓸 것이 없으면 3. 돌려 보지 않은 판만 있으면 가장 새 것을 알리고 쓴다."""
        for folders, word in (
            ({"e": "6.0.0"}, "6.0.0"),
            ({"f": ""}, "판을 읽지 못함"),
            ({}, "BANKER_BLENDER"),
        ):
            with self.subTest(word):
                self.stops(3, word, self.machine(**folders)[1])
        _, pick = self.machine(g="", h="5.4.0", i="5.10.1")
        self.assertEqual(pick(), ("i", False, 2))

    def test_shared_blender_name(self):
        """BANKER_BLENDER 도 명령줄까지 이어진다."""
        with env(EMG_BLENDER="", BANKER_BLENDER=str(self.tmp / "none")):
            code, text = inside("build", self.root, "--plan")
        self.assertEqual(code, 3, text)
        self.assertIn("BANKER_BLENDER 가 가리키는 파일이 없음", text)

    def test_missing_library(self):
        """emg: 빠진 라이브러리의 이름을 말함"""
        script = self.tmp / "lost.py"
        script.write_text(
            "import sys\nsys.stderr.write('blender: error while loading shared libraries: "
            "libXrender.so.1: cannot open shared object file\\n')\nsys.exit(127)\n",
            "utf-8",
        )
        tool = fake_tool(self.tmp, "blender", script)
        with env(EMG_BLENDER=tool):
            for command_ in (["doctor"], ["build", self.root, "--plan"]):
                code, text = inside(*command_)
                self.assertEqual(code, 3, text)
                for word in ("종료 127", "libXrender.so.1", f'ldd "{tool}"'):
                    self.assertIn(word, text)

    def test_crash_help(self):
        """죽은 까닭. macOS 의 SIGSEGV 는 단정하지 않고, CPU 에 없는 명령은 어느 OS 의 꼴이든 알아본다."""
        help_ = emg_tools.crash_help
        for code in (-11, 139):
            for apple in (False, True):
                text = help_(code, "", "darwin", apple)
                self.assertRegex(text, "Metal.*못했을 수.*샌드박스 밖.*승인")
                self.assertEqual("5.3" in text, apple)
            self.assertEqual(help_(code, "", "linux", False), "")
        for code, said in (
            (-4, ""),
            (132, ""),
            (0xC000001D, ""),
            (11, "Error   : EXCEPTION_ILLEGAL_INSTRUCTION"),
            (1, "line 3: 812 Illegal instruction (core dumped)"),
        ):
            with self.subTest(code):
                text = help_(code, said, "linux", False)
                self.assertRegex(text, "CPU.*가상 머신.*4.5 LTS")
        for code, said in ((1, ""), (-9, ""), (0, "Illegal instruction")):
            self.assertEqual(help_(code, said, "linux", False), "")

    def test_which_blender_to_install(self):
        """Intel Mac 에는 5.x 를 권하지 않고, Apple Silicon 에는 5.3 이상을 권한다. Rosetta 도 알아본다."""
        want = emg_tools.wanted_blender
        self.assertRegex(want("darwin", False), "4.5 LTS")
        self.assertNotRegex(want("darwin", False), r"5\.[1-9]")
        self.assertIn("5.3", want("darwin", True))
        for system in ("linux", "win32"):
            self.assertRegex(want(system, False), "4.5.*6.0")
        for machine, said, apple in (
            ("arm64", b"", True),
            ("x86_64", b"1\n", True),
            ("x86_64", b"", False),
        ):
            done = subprocess.CompletedProcess([], 0, said)
            with mock.patch.object(sys, "platform", "darwin"), mock.patch.object(
                emg_tools.platform, "machine", return_value=machine
            ), mock.patch.object(emg_tools.subprocess, "run", return_value=done):
                self.assertEqual(emg_tools.apple_chip(), apple)

    def test_threads(self):
        """0 이면 모든 코어를 쓰고, 소수는 Blender 가 버린다. 1 에서 1024 까지만 받는다."""
        for bad in ("0", "-1", "1025", "2.5", "x", ""):
            with self.subTest(bad):
                code, text = cli("build", self.root, f"--threads={bad}")
                self.assertEqual(code, 2, text)
                self.assertIn("1024", text)
        for good in ("1", "1024"):
            self.assertEqual(
                emg._parser().parse_args(["build", "p", "--threads", good]).threads,
                int(good),
            )

    def test_smoke_uses_every_function(self):
        """emg: 자가 점검이 공개 함수를 모두 씀"""
        guide = (SKILL / "references/authoring.md").read_text("utf-8")
        part = guide.split("### 함수")[1].split("## 4.")[0]
        names = {*re.findall(r"^\| `(\w+)\(", part, re.M), "match", "stand"}
        self.assertIn("from_png", names)
        self.assertEqual(len(names), 14)
        scene = (ASSETS / "smoke/scene.py").read_text("utf-8")

        def lost(text):
            calls = (n for n in ast.walk(ast.parse(text)) if isinstance(n, ast.Call))
            return names - {getattr(n.func, "id", "") for n in calls}

        self.assertEqual(lost(scene), set())
        self.assertEqual(lost(scene.replace("emit(", "plastic(")), {"emit"})

    def test_plan_and_force_exclude_each_other(self):
        code, text = cli("build", self.root, "--plan", "--force")
        self.assertEqual(code, 2, text)

    def test_written_version_stands_in_for_a_missing_hyperframes(self):
        with env(EMG_HYPERFRAMES=str(self.tmp / "none")):
            project = emg.Project(self.root)
            project.plan = {"hyperframes": "0.8.217"}
            self.assertEqual(project.hyper_version(), "0.8.217")
            self.assertIn("0.8.217", project.notes[0])

    def test_tools(self):
        with env(EMG_BLENDER=str(self.tmp / "none.exe")):
            self.stops(3, "EMG_BLENDER", emg.need, emg.find_tools(), "blender")
            code, text = cli("build", self.root, "--plan")
            self.assertEqual(code, 3, text)
            self.assertIn("EMG_BLENDER", text)
            code, text = cli("doctor", "--json")
            self.assertEqual(code, 3)
            rows = {r["name"]: r for r in json.loads(text)}
            self.assertFalse(rows["blender"]["ok"])
            self.assertTrue(rows["numpy"]["ok"])
        with env(EMG_FFMPEG=__file__):
            self.assertEqual(emg.find_tools()["ffmpeg"], os.path.abspath(__file__))

    def test_force_keeps_the_cache_when_a_tool_is_missing(self):
        """다른 PC 에서 옮겨 온 층은 여기서 다시 만들 수 없다. 파일은 있고 판을 답하지 못하는 도구도 같다."""
        kept = [self.root / f"cache/{x}/a.png" for x in ("layers", "screens")]
        for path in kept:
            path.parent.mkdir(parents=True)
            path.write_bytes(b"x")
        tools = {}
        for name, text in (("good", SILENT), ("mute", MUTE)):
            (self.tmp / f"{name}.py").write_text(text, "utf-8")
            tools[name] = fake_tool(self.tmp, name, self.tmp / f"{name}.py")
        names = ("ffmpeg", "hyperframes", "blender")
        good = {f"EMG_{name.upper()}": tools["good"] for name in (*names, "ffprobe")}
        good["EMG_HYPERFRAMES"] = fake_hyper(self.tmp)
        good["EMG_TOOL_LIMIT"] = "2"  # 막지 못하면 오래 기다리지 않고 실패한다
        for name in names:
            for bad in (str(self.tmp / "none"), tools["mute"]):
                with self.subTest(name, bad=bad):
                    with env(**{**good, f"EMG_{name.upper()}": bad}):
                        code, text = inside("build", self.root, "--force")
                    self.assertEqual(code, 3, text)
                    self.assertIn(f"멈춤(3): {name}: ", text)
                    self.assertTrue(all(path.is_file() for path in kept))

    def test_init_refuses_a_used_folder(self):
        before = sorted(p.name for p in self.root.iterdir())
        self.assertEqual(cli("init", self.root)[0], 2)
        self.assertEqual(before, sorted(p.name for p in self.root.iterdir()))

    def test_estimate(self):
        project = emg.Project(self.root)
        missing = {"a": ("hero", False), "b": ("hero", False), "c": ("hero", True)}
        got = emg.estimate(project, missing, {"hero": 2})
        self.assertEqual(got["motion"], 4)
        self.assertEqual(got["still"], 2 * 1.5**2 * 64 / 16)
        self.assertIsNone(emg.estimate(project, missing, {}))

    def test_plan_uses_the_seconds_the_draft_took(self):
        """emg: draft 뒤의 build --plan 이 예상 시간을 모른다고 하지 않음"""
        self.edit(screens={})
        layers = self.root / "cache/layers"
        layers.mkdir(parents=True)
        (layers / "a.png").write_bytes(b"x")  # draft 가 한 장만 그려 재어 둔 상태
        keys = {"f0000": "a", "f0001": "b", "first": "c", "last": "c"}
        plan = {
            "shots": {shot: {"layers": {"hero": key}} for shot, key in keys.items()},
            "files": {
                k: {"layer": "hero", "secs": s} for k, s in zip("abc", (2, None, None))
            },
        }
        (self.root / "cache/plan.json").write_text(json.dumps(plan), "utf-8")
        with mock.patch.object(emg.Project, "current", lambda project: True):
            code, text = inside("build", self.root, "--plan")
        self.assertEqual(code, 0, text)
        self.assertIn(
            "입체 층: 새 그림 2장, 정식 렌더 예상 20초(움직임 2초, 정지 그림 18초)",
            text,
        )

    def test_stand(self):
        """블렌더: stand 는 바닥에, on 을 주면 받침 위에 놓음"""
        with mock.patch.dict(sys.modules):
            blend = test_fake_blender.load()

        def thing(name, *levels, parts=()):
            place = types.SimpleNamespace(z=7.0)  # 앞 자세가 남긴 높이
            return types.SimpleNamespace(
                name=name,
                levels=levels,
                location=place,
                parent=None,
                type="MESH",
                children_recursive=list(parts),
            )

        blend.points = lambda o: np.array([[0, 0, o.location.z + z] for z in o.levels])
        blend.state["cfg"] = {"size": [1440, 900]}
        floor = blend.FLOOR_RATIO * 9
        base, box = thing("base", -0.24, 0.24), thing("box", -0.95, 0.95)
        blend.stand(base)
        self.assertAlmostEqual(base.location.z, floor + 0.24, places=5)
        for _ in range(2):  # 다시 불러도 같은 자리
            blend.stand(box, on=base)
            self.assertAlmostEqual(box.location.z, floor + 0.48 + 0.95, places=5)
        blend.stand(box)
        self.assertAlmostEqual(box.location.z, floor + 0.95, places=5)
        whole = thing("whole", -1, 1, parts=[base])
        for on in (whole, base):
            self.stops(2, "자기 위에", blend.stand, whole, on)

    def test_one_build_at_a_time(self):
        with emg.lock(self.root / "cache"):
            code, text = cli("build", self.root, "--plan")
        self.assertEqual(code, 1, text)
        self.assertIn("실행 중", text)

    def test_functions_are_short(self):
        """이 스킬의 파이썬과 재생 코드의 함수는 50줄을 넘지 않는다."""
        long = []
        for path in [*HERE.glob("*.py"), *ASSETS.rglob("*.py")]:
            for node in ast.walk(ast.parse(path.read_text("utf-8"))):
                if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    if node.end_lineno - node.lineno >= 50:
                        long.append(f"{path.name} {node.name}")
        lines = (ASSETS / "player.js").read_text("utf-8").split("\n")
        for i, line in enumerate(lines):
            hit = re.match(r"( *)(?:async )?function (\w+)", line)
            if hit and lines.index(hit[1] + "}", i) - i >= 50:
                long.append(f"player.js {hit[2]}")
        self.assertEqual(long, [])

    def test_documents_match_the_code(self):
        text = "".join(documents().values())
        for cell in (
            *emg.TOP,
            *emg.DEFAULTS["camera"],
            *emg.DEFAULTS["samples"],
            "maxBytes",
            "floor",
            "screen",
            "color",
            "src",
            "start",
        ):
            self.assertIn(f"`{cell}`", text.replace(".", "`"), cell)
        for word in (
            "--at",
            "--plan",
            "--force",
            "--threads",
            "--json",
            "--smoke",
            "doctor",
            "init",
            "draft",
            "build",
        ):
            self.assertIn(word, text)
        code = "".join(
            (HERE / f).read_text("utf-8")
            for f in ("emg.py", "emg_tools.py", "emg_smoke.py")
        )
        # 명령 묶음은 다른 프로그램의 것이고, others 는 npm 의 것
        prose = re.sub(r"```text.*?```", "", text, flags=re.S)
        others = {"--prefix", "--ignore-scripts"}
        for flag in set(re.findall(r"(?<![\w-])--[a-z-]+", prose)) - others:
            self.assertIn(flag, code, flag)
        for name in re.findall(r"\b(?:EMG|BANKER|HYPERFRAMES)_[A-Z_]+", text):
            self.assertTrue(name in code or name[4:].lower() in emg_tools.NEED, name)
        for name in ("BLENDER", "HYPERFRAMES", "FFMPEG", "FFPROBE"):
            self.assertIn(f"`EMG_{name}`", documents()["install.md"])
        codes = re.findall(r"^\| ([0-9]) \|", text, re.M)
        self.assertEqual(codes, ["0", "1", "2", "3"])

    def test_support_is_what_was_run(self):
        """emg: 지원 범위에 돌려 본 것만 있고, 문서끼리와 코드가 같은 판을 말함"""
        docs = documents()
        for name, text in docs.items():
            for word in ("확인하지 못한 브라우저", "미확인", "확인 못 함", "돌려 보지 못"):
                self.assertNotIn(word, text, name)
        skill, install = docs["SKILL.md"], docs["install.md"]
        support = section(skill, "지원 범위")
        for word in ("Windows x64", "Intel Mac", "Apple Silicon Mac", "Linux x64"):
            self.assertIn(word, support)
        for name in ("iPhone", "Android", "Safari"):
            self.assertNotIn(name, support)
        lines = (SKILL.parents[1] / "README.md").read_text("utf-8").splitlines()
        [readme] = [n for n in lines if n.startswith("  - `editable-motion-graphic`: Windows x64")]
        self.assertIn("Intel Mac, Apple Silicon Mac, Linux x64", readme)
        self.assertIn(f"HyperFrames {emg_tools.HYPERFRAMES}", readme)
        for text in (skill, install, readme):
            self.assertIn(emg_tools.BLENDER_RANGE, text)
            self.assertIn(", ".join(emg_tools.BLENDERS), text)
            self.assertIn("Python 3.11 부터 3.15", text)
        mac = section(install, "macOS")
        self.assertRegex(mac, r"blender-4\.5\.\d+-macos-x64\.dmg")
        self.assertRegex(mac, r"blender-5\.3\.\d+-macos-arm64\.dmg")
        ran = re.findall(
            r"(?m)^\| (\w+ (?:x64|arm64)).*?\| ([\d., ]+) \|",
            section(install, "돌려 본 PC"),
        )
        self.assertEqual(
            [pc for pc, _ in ran],
            ["Linux x64", "Windows x64", "macOS x64", "macOS arm64"],
        )
        series = {v.rpartition(".")[0] for _, line in ran for v in line.split(", ")}
        self.assertEqual(series, set(emg_tools.BLENDERS))
        # 돌려 본 설치 줄만 둔다. brew 는 Apple Silicon Mac 의 ffmpeg 만 돌려 봤다
        self.assertNotIn("winget", install)
        brew = "Apple Silicon Mac 의 ffmpeg 와 ffprobe 는 `brew install ffmpeg`"
        self.assertEqual(install.count("brew"), mac.count(brew))

    def test_skill_stops_and_reports(self):
        """emg: 못 본 것을 완료라 하지 않고, 물을 수 없으면 멈출 자리가 있음"""
        skill = documents()["SKILL.md"]
        self.assertEqual(skill.count("못 본 항목은 이름을 적어"), 1)
        self.assertRegex(section(skill, "절차"), "맨 끝이 `지금 할 일` 이면 아직 마지막 답이 아니다.*사용자에게 묻지 않는다")
        last = section(skill, "절차").strip().split("\n")[-1]
        self.assertRegex(last, "새 프로젝트.*시안.*수정.*build --plan")
        self.assertRegex(section(skill, "런타임"), "request_user_input")
        self.assertIn("`run_in_background: false`", section(skill, "절차"))
        self.assertRegex(section(skill, "절차"), "화면의 글자를 바꾸면 .*`alt`")
        self.assertRegex(section(skill, "절차"), "요청한 것만 고친다.*요청 밖의 것을 짚으면.*고치지 않고 끝 보고에 적어 사용자가 정하게")
        self.assertRegex(section(skill, "보고"), "`report <폴더> --verdict .*전부를 마지막 답에 그대로.*`마지막 답:` 줄만")
        self.assertTrue(emg.COPY.startswith("마지막 답:"))
        self.assertRegex(section(skill, "런타임"), "확인하는 에이전트 .*`general-purpose`.*읽기만 하는 유형은 쓰지 않음")
        line = re.search(r"\n(APPROVE, 결과 .*)\n", documents()["check.md"])[1]
        line = line.replace("<결과 번호>", "0a1b2c3d").replace("<이름. 없으면 없음>", "없음")
        for kind in ("play", "still"):
            line = line.replace("<네 자리>", emg._seen_code("0a1b2c3d", kind), 1)
        line = line.replace("<수>", "2")
        self.assertEqual(emg._verdict_gap(line, "0a1b2c3d") + emg._left_unseen(line), "")
        for name in ("motion-graphic-make", "codebase-video", "video-gen", "video-build-guide"):
            self.assertIn(f"| `{name}` |", section(skill, "언제 쓰나"))

    def test_words_on_a_panel_are_html(self):
        """emg: 글자가 있는 판은 움직이지 않아도 HTML 로 쓰게 하고, 글에 실은 본보기가 화면 검사를 통과함"""
        docs = documents()
        for name in ("SKILL.md", "authoring.md"):
            self.assertIn("받은 사진이나 화면을 그대로 비출 때만", docs[name])
            self.assertNotRegex(docs[name], "움직이지 않(으면|는 화면은) .*(png|PNG)")
        self.assertRegex(section(docs["SKILL.md"], "절차"), "판에 비칠 화면\\. 글자가 있으면 움직이지 않아도 HTML")
        (self.root / "screens/main/index.html").write_text(short_screen(), "utf-8")
        self.assertEqual(emg.load_config(self.root)["screens"]["main"]["size"], [1280, 800])
        self.edit(fps=4)  # 한 장보다 짧은 화면
        self.assertEqual(emg.Project(self.root).screen_times("main", [0, 1.5]), [0, 0])

    def test_links_in_the_documents(self):
        """emg: 문서가 가리키는 참조 파일과 절이 있고, 참조 파일은 모두 SKILL.md 에서 갈 수 있음"""
        docs = documents()
        for name, text in docs.items():
            for file, title in re.findall(r"`(?:references/)?(\w+\.md)`(?: 의 \"([^\"]+)\")?", text):
                self.assertIn(file, docs, name)
                if title:
                    self.assertRegex(docs[file], rf"(?m)^#+ (?:\d+\. )?{re.escape(title)}$")
        for name in set(docs) - {"SKILL.md"}:
            self.assertIn(f"`references/{name}`", docs["SKILL.md"])

    def test_license(self):
        """emg: Blender 의 파이썬 기능을 부르는 파일에만 GPL-3.0-or-later 가 있음"""
        mark = "# SPDX-License-Identifier: GPL-3.0-or-later"
        files = [p for p in SKILL.rglob("*.py") if not p.name.startswith("test_")]
        uses = {p: imports(p) for p in files}
        blender = {"bpy"}
        while True:  # bpy 를 가져오는 파일과, 그런 파일을 가져오는 파일까지
            more = blender | {p.stem for p in files if uses[p] & blender}
            if more == blender:
                break
            blender = more
        found = {p for p in files if uses[p] & blender}
        want = ("scripts/emg_blend.py", "assets/example/scene.py", "assets/smoke/scene.py")
        self.assertEqual(found, {SKILL / name for name in want})
        for path in files:
            first = path.read_text("utf-8").split("\n")[0]
            (self.assertEqual if path in found else self.assertNotEqual)(first, mark, path)
        text = (SKILL / "COPYING-GPL-3.0.md").read_text("utf-8")
        self.assertRegex(text, r"^ +GNU GENERAL PUBLIC LICENSE\n +Version 3, 29 June 2007")
        said = section(documents()["SKILL.md"], "라이선스")
        for word in ("GPL-3.0-or-later", "COPYING-GPL-3.0.md", "MIT", "scene.py", *want):
            self.assertIn(word, said)
        # 블렌더 안에서 도는 파일은 이 스킬의 다른 파일을 가져오지 않는다
        self.assertFalse({n for n in uses[SKILL / want[0]] if n.startswith("emg")} - {"emg_blend"})

    def test_document_finds_a_python(self):
        """SKILL.md 의 파이썬 고르기는 이 파이썬을 고르고, 코드와 같은 판을 말한다."""
        text = (SKILL / "SKILL.md").read_text("utf-8")
        low, high = emg_tools.PYTHONS
        ask = re.search(r'`<후보> -c "([^"`]+)"`', text)[1]
        span = f"{low} <= sys.version_info[:2] <= {high}"
        self.assertIn(span, ask)
        for name in ("emg.test.mjs", "test_emg.py"):
            self.assertIn(span, (HERE / name).read_text("utf-8"), name)
        for version, code in ((None, 0), ((3, 10), 1), ((3, 16), 1)):
            # 꾸러미를 가져온 뒤에 바꾼다. 먼저 바꾸면 numpy 가 다른 까닭으로 깨진다
            fake = (
                f"; sys.version_info = {version}; sys.exit("
                if version
                else "; sys.exit("
            )
            code_text = ask.replace("; sys.exit(", fake)
            done = subprocess.run([sys.executable, "-c", code_text], **hidden())
            self.assertEqual(done.returncode, code, version)
        for minor in range(low[1], high[1] + 1):
            self.assertIn(f"`python3.{minor}`", text)
            self.assertIn(f"`py -3.{minor}`", text)


COLORS = {"ball": "#f0a32f", "box": "#2f6fdb", "ring": "#e4573d", "frame": "#e9edf3"}
CONFIG = {
    "size": [480, 300],
    "fps": 30,
    "length": 4.5,
    "params": {**COLORS, "enter": 0.5, "hop": 3.3},
    "camera": {"elev": 4, "lens": 100},
    "samples": {"motion": 8, "still": 8},
    "stillScale": 1.5,
    "screens": {
        "main": {"src": "screens/main/index.html", "size": [1280, 800], "start": 0.0}
    },
    "shadow": {"color": "#16233f", "floor": 0.8, "screen": 0.45},
    "film": {"maxBytes": 240000},
    "alt": "예",
}
TIMES = [0.0, 0.8, 1.1, 2.6, 3.6, 4.5]
KINDS = {"hero", "panel.main", "shadow", "screenshadow.main"}
# (build 의 글, pose 의 글, 설정, 메시지에 있을 말)
MISTAKES = [
    ('return p["missing"]', "pass", {}, r"scene\.py 5줄: KeyError"),
    ("return ball(1)", "s.location.x += .1", {}, "앞 호출에 기댐"),
    (
        "return ball(1)",
        "\n\nraise ValueError('여기')",
        {},
        r"scene\.py 9줄: ValueError: 여기",
    ),
    ("return ball(1)", "pass", {"screens": CONFIG["screens"]}, "main"),
    ("return screen('other', 4)", "pass", {}, r"scene\.py 5줄: .*other"),
    ("return from_png('flat.png', 2)", "pass", {}, "투명한 곳이 없는"),
    ("return from_png('../flat.png', 2)", "pass", {}, "ref/ 에 둘 것"),
    ("return from_png('screens/flat.png', 2)", "pass", {}, "ref/ 에 둘 것"),
    (
        "return ball(1)",
        "import sys\nsys.exit()",
        {},
        r"scene\.py 8줄: SystemExit",
    ),
    (
        "o = ball(1)\no.modifiers.new('p', 'PARTICLE_SYSTEM')\nreturn o",
        "pass",
        {},
        "입자",
    ),
    (
        "o = ball(1)\nbox((1, 1, 1)).parent = o\no.instance_type = 'VERTS'\nreturn o",
        "pass",
        {},
        "인스턴스",
    ),
    (
        "d = bpy.data.volumes.new('v')\no = bpy.data.objects.new('v', d)\n"
        "bpy.context.scene.collection.objects.link(o)",
        "pass",
        {},
        "VOLUME",
    ),
]
# 설정을 하나씩 바꿔, 지문이 달라지거나 막히는지 보는 장면
SNEAKY = """
e = __import__("emg_blend")
scene, layer = bpy.context.scene, bpy.context.view_layer
o, wire = ball(1), tube([(0, 0, 1), (1, 0, 2), (2, 0, 1)], .1)
aside = bpy.data.collections.new("aside")
scene.collection.children.link(aside)
override = plastic("#ffffff")

def look():
    layer.update()
    return e.fingerprints(["hero"], 1, 8)

def change(block, name, value):
    before = getattr(block, name)
    setattr(block, name, value)
    return lambda: setattr(block, name, before)

def refused(word, *args):
    back = change(*args)
    try:
        look()
    except e.Stop as stop:
        assert word in stop.message, stop.message
    else:
        raise AssertionError(f"막지 않음: {args}")
    back()

def seen(*args):
    before = look()
    back = change(*args)
    assert look() != before, f"지문이 그대로임: {args}"
    back()
    assert look() == before, f"되돌려도 다름: {args}"

refused("컬렉션", aside, "hide_render", True)
refused("컬렉션", layer.layer_collection.children["aside"], "holdout", True)
refused("컬렉션", layer.layer_collection.children["aside"], "exclude", True)
if bpy.app.version < (5, 0):
    refused("컴포지터", scene, "use_nodes", True)
else:
    nodes = bpy.data.node_groups.new("c", "CompositorNodeTree")
    refused("컴포지터", scene, "compositing_node_group", nodes)
    for effect in getattr(scene, "compositor_effects", ()):
        refused("컴포지터", effect, "node_group", nodes)
refused("Freestyle", scene.render, "use_freestyle", True)
refused("texture_mesh", o.data, "texture_mesh", ball(.5).data)
refused("덮기", layer, "material_override", override)
refused("빛", scene.objects["key"].light_linking, "receiver_collection", aside)
refused("hide_viewport", o, "hide_viewport", True)
o.hide_set(True)
refused("눈 단추", o, "pass_index", 0)
o.hide_set(False)
letters = bpy.data.curves.new("letters", "FONT")
scene.collection.objects.link(bpy.data.objects.new("letters", letters))
fonts = pathlib.Path(bpy.utils.system_resource("DATAFILES", path="fonts"))
font = bpy.data.fonts.load(str(next(fonts.glob("DejaVuSansMono*"))))
refused("ref/ 에 둘 것", letters, "font", font)
bevel = o.modifiers.new("bevel", "BEVEL")
refused("변형", bevel, "show_viewport", False)
for name in ("one", "two"):
    o.data.uv_layers.new(name=name)
    o.data.color_attributes.new(name + "c", "FLOAT_COLOR", "POINT")
o.data.uv_layers["one"].active_render = True
before = look()
o.data.uv_layers["two"].active_render = True
assert look() != before, "UV 층"
o.data.color_attributes.render_color_index = 0
seen(o.data.color_attributes, "render_color_index", 1)
seen(wire.data, "render_resolution_u", 1)
seen(o.cycles, "is_caustics_caster", True)
seen(layer, "samples", 3)
seen(layer, "use_sky", False)
seen(o, "name", "other")
seen(o.data, "use_auto_texspace", False)

def note(block):
    before = look()
    block["mine"] = .5
    assert look() != before, f"사용자 값: {block}"
    del block["mine"]
    assert look() == before, f"되돌려도 다름: {block}"

for block in (scene, layer, scene.world, o, o.data, scene.objects["key"].data):
    note(block)

# 숨긴 상대와 굽는 곡선의 값은 렌더할 때만 드러난다
cutter = box((1, 1, 1), 0)
cutter.hide_render = True
levels = cutter.modifiers.new("levels", "SUBSURF")
cut = o.modifiers.new("cut", "BOOLEAN")
cut.object = cutter
seen(levels, "render_levels", 3)
section = tube([(0, 0, 0), (.1, 0, .1), (.2, 0, 0)], 0)
section.data.dimensions = "2D"
wire.data.bevel_mode = "OBJECT"
wire.data.bevel_object = section
seen(section.data, "render_resolution_u", 5)

# 변형이 가리키는 숨긴 곡선이 다시 가리키는 숨긴 단면
guide, rib = tube([(0, 0, 0), (1, 0, 0), (2, 0, 0)], .1), tube([(0, 0, 0), (.1, 0, .1), (.2, 0, 0)], 0)
guide.hide_render = rib.hide_render = True
rib.data.dimensions = "2D"
guide.data.bevel_mode = "OBJECT"
guide.data.bevel_object = rib
o.modifiers.new("bend", "CURVE").object = guide
seen(rib.data, "render_resolution_u", 5)

kinds = [k.identifier for k in bpy.types.Attribute.bl_rna.properties["data_type"].enum_items]
for kind, cell in (("QUATERNION", "value"), ("FLOAT4", "vector")):
    if kind in kinds:
        o.data.attributes.new(kind, kind, "POINT")
        before = look()
        setattr(o.data.attributes[kind].data[0], cell, (.5, .5, .5, .5))
        assert look() != before, kind
known, e.VALUES["FLOAT_VECTOR"] = e.VALUES["FLOAT_VECTOR"], "none"
refused("의 종류 FLOAT_VECTOR", o, "pass_index", 0)
e.VALUES["FLOAT_VECTOR"] = known
"""


class Blend(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.blender = emg.find_tools()["blender"]
        if not cls.blender:
            raise unittest.SkipTest(NO_TOOL + "blender")
        cls.tmp = pathlib.Path(tempfile.mkdtemp(dir=TMP))
        cls.addClassCleanup(shutil.rmtree, cls.tmp, ignore_errors=True)
        cls.example = cls.tmp / "example"
        cls.example.mkdir()
        shutil.copy(SKILL / "assets" / "example" / "scene.py", cls.example)
        # 여러 시험이 견주는 바탕. 6장, 네 종류의 층
        cls.base = cls.run_job(cls.example, CONFIG, TIMES, "all")

    @classmethod
    def run_job(
        cls, folder, config, times, render="none", cache="cache", match=None, code=0
    ):
        shots = [
            {"id": f"f{i:04d}", "t": t, "scale": 1.0, "samples": 8}
            for i, t in enumerate(times)
        ]
        job = {
            "scene": str(folder / "scene.py"),
            "config": config,
            "shots": shots,
            "cache": str(folder / cache),
            "render": render,
            "result": str(folder / "result.json"),
            "match": str(folder / "match") if match else None,
            "stall": 100,
        }
        (folder / "job.json").write_text(json.dumps(job), "utf-8")
        done = emg.run_quiet(
            [
                cls.blender,
                "-b",
                "-noaudio",
                "--factory-startup",
                "--python-exit-code",
                "1",
                "-t",
                "8",
                "--python",
                HERE / "emg_blend.py",
                "--",
                folder / "job.json",
                folder / ".render.lock",
            ],
            timeout=110,
        )
        if done.returncode != code:
            raise AssertionError(
                f"종료 {done.returncode}\n{done.stdout[-3000:]}{done.stderr}"
            )
        result = json.loads((folder / "result.json").read_text("utf-8"))
        result["log"] = done.stdout
        return result

    def scene(self, name, build, pose="pass", head="", **config):
        """짧은 장면 하나짜리 프로젝트."""
        folder = self.tmp / name
        folder.mkdir()
        lines = [
            "from emg_blend import *",
            "from emg_blend import bpy, math",
            head,
            "def build(p):",
            textwrap.indent(textwrap.dedent(build), "    "),
            "def pose(s, t, p):",
            textwrap.indent(textwrap.dedent(pose), "    "),
        ]
        (folder / "scene.py").write_text("\n".join(lines) + "\n", "utf-8")
        return folder, {**copy.deepcopy(CONFIG), "screens": {}, "params": {}, **config}

    def picture(self, result, shot, layer, folder=None, cache="cache"):
        key = result["shots"][shot]["layers"][layer]
        path = (folder or self.example) / cache / f"{key}.png"
        with Image.open(path) as image:
            self.assertEqual(image.mode, "RGBA")
            return np.asarray(image, np.int32)

    def drawn(self, result):
        """새로 렌더한 층 종류."""
        return {f["layer"] for f in result["files"].values() if f["secs"] is not None}

    def layers(self, result):
        return {k: v["layers"] for k, v in result["shots"].items()}

    def test_layers_are_transparent_pngs(self):
        self.assertEqual(len(self.base["shots"]), 6)
        for shot, row in self.base["shots"].items():
            self.assertEqual(set(row["layers"]), KINDS)
            for layer, key in row["layers"].items():
                self.assertRegex(key, r"^[0-9a-f]{32}$")
                a = self.picture(self.base, shot, layer)[..., 3]
                half = 2 if "shadow" in layer else 1
                self.assertEqual(a.shape, (300 // half, 480 // half))
                self.assertGreater(
                    a.max(), 0 if layer.startswith("screens") else 100, layer
                )
                self.assertEqual(
                    max(a[0, 0], a[0, -1], a[-1, 0], a[-1, -1]), 0, (shot, layer)
                )
                x0, y0, x1, y1 = self.base["files"][key]["rect"]
                ys, xs = np.nonzero(a)
                h, w = a.shape
                self.assertTrue(
                    x0 * w - 1 <= xs.min() and xs.max() <= x1 * w + 1, (shot, layer)
                )
                self.assertTrue(
                    y0 * h - 1 <= ys.min() and ys.max() <= y1 * h + 1, (shot, layer)
                )
        self.assertFalse(list((self.example / "cache").glob("part-*")))
        # 2.6초와 4.5초는 같은 자세라 여섯 장에 그림 다섯
        self.assertRegex(self.base["log"], r"(?m)^EMG hero 5/5 \d")

    def test_example_keeps_away_from_the_edge(self):
        for shot in self.base["shots"]:
            for layer in ("hero", "panel.main", "shadow"):
                a = self.picture(self.base, shot, layer)[..., 3]
                # 맨 가의 한 줄은 잡음 제거가 남기는 얼룩이고 합성이 지운다. 그 안쪽을 본다
                edge = np.concatenate([a[2], a[-3], a[:, 2], a[:, -3]])
                self.assertLess(edge.max(), 25, (shot, layer))

    def test_panel_corners(self):
        panel = self.base["shots"]["f0005"]["panels"]["main"]
        quad, outer = np.array(panel["quad"]), np.array(panel["outer"])
        # 왼위, 오위, 오아래, 왼아래
        self.assertTrue(quad[0][0] < quad[1][0] and quad[3][0] < quad[2][0])
        self.assertTrue(quad[0][1] < quad[3][1] and quad[1][1] < quad[2][1])
        self.assertAlmostEqual(panel["radius"], 0.16 / 5.4, places=5)
        self.assertTrue(all(30 < z < 50 for z in panel["depth"]))
        ys, xs = np.nonzero(
            self.picture(self.base, "f0005", "panel.main")[..., 3] > 127
        )
        seen = [xs.min(), ys.min(), xs.max() + 1, ys.max() + 1]
        np.testing.assert_allclose([*outer.min(0), *outer.max(0)], seen, atol=2.5)

    def test_ring_has_a_hole_and_true_color(self):
        folder, config = self.scene(
            "ring",
            """
            turn = [(math.cos(i * math.pi / 40), math.sin(i * math.pi / 40)) for i in range(80)]
            loops = [[(2 * x, 2 * y) for x, y in turn], [(x, y) for x, y in turn]]
            return plate(loops, mat=plastic("#e4573d"))
            """,
        )
        result = self.run_job(folder, config, [0.0], "all")
        a = self.picture(result, "f0000", "hero", folder)
        self.assertEqual(a[150, 240, 3], 0)
        self.assertEqual(a[150, 190, 3], 255)
        np.testing.assert_allclose(a[150, 190, :3], (0xE4, 0x57, 0x3D), atol=8)
        xs = np.nonzero(a[150, :, 3] > 127)[0]
        self.assertAlmostEqual(xs.max() + 1 - xs.min(), 4 * 480 / 14.4, delta=2.5)

    def test_colors_leave_the_shadows_alone(self):
        config = copy.deepcopy(CONFIG)
        config["params"]["ball"] = "#3c9d5b"
        folder = self.tmp / "recolor"
        shutil.copytree(self.example, folder)
        again = self.run_job(folder, CONFIG, TIMES, "all")
        self.assertEqual(self.drawn(again), set())
        self.assertEqual(self.layers(again), self.layers(self.base))
        ball = self.run_job(folder, config, TIMES, "all")
        self.assertEqual(self.drawn(ball), {"hero", "panel.main"})
        config["params"]["frame"] = "#c8d4ee"
        both = self.run_job(folder, config, TIMES[3:], "all")
        self.assertEqual(self.drawn(both), {"hero", "panel.main"})
        # 고친 뒤의 증분과 빈 캐시에서 새로 만든 것이 화소까지 같다
        fresh = self.run_job(folder, config, TIMES[3:], "all", cache="fresh")
        self.assertEqual(self.drawn(fresh), KINDS)
        self.assertEqual(self.layers(fresh), self.layers(both))
        for shot, row in both["shots"].items():
            for layer in row["layers"]:
                np.testing.assert_array_equal(
                    self.picture(both, shot, layer, folder),
                    self.picture(fresh, shot, layer, folder, "fresh"),
                )

    def test_timing_only_touches_new_poses(self):
        times = [i / 10 for i in range(46)]
        before = self.run_job(self.example, CONFIG, times)
        config = copy.deepcopy(CONFIG)
        config["params"]["hop"] = 3.4
        after = self.run_job(self.example, config, times)
        old, new = self.layers(before), self.layers(after)
        moved = {k for k in old if old[k] != new[k]}
        self.assertEqual(moved, {"f0034", "f0035", "f0036", "f0037", "f0038", "f0039"})
        # 멈춰 있는 동안의 장은 모두 같은 그림이다
        self.assertEqual(old["f0020"], old["f0033"])
        self.assertEqual(old["f0000"], old["f0005"])

    def test_repeated_poses_and_negative_zero(self):
        folder, config = self.scene(
            "repeat",
            """
            parts = [ball(1, plastic("#2f6fdb")), tube([(0, 0, 1), (1, 0, 2), (2, 0, 1)], .1),
                     blob([((0, 0, -1), (.5, .5, .5)), ((.6, 0, -1), (.4, .4, .4))])]
            return group("all", parts)
            """,
            """
            turn = t % 1.0
            tiny = -1e-7 if t >= 1 else 1e-7           # 반올림하면 음의 0 과 0 으로 갈린다
            s.location = (tiny, tiny, math.sin(2 * math.pi * turn))
            """,
        )
        rows = self.layers(
            self.run_job(folder, config, [0, 0.25, 0.5, 1, 1.25, 1.5, 2.25])
        )
        self.assertEqual(rows["f0000"], rows["f0003"])
        self.assertEqual(rows["f0001"], rows["f0004"])
        self.assertEqual(rows["f0001"], rows["f0006"])
        self.assertNotEqual(rows["f0000"], rows["f0001"])
        self.assertEqual(set(rows["f0000"]), {"hero", "shadow"})

    def outlines(self, folder):
        """본뜰 그림 넷을 folder 에 그린다."""
        big = Image.new("L", (1600, 1600))
        draw = ImageDraw.Draw(big)
        # 오목한 각이 둘인 디귿 모양에 네모 구멍
        draw.polygon(
            [
                (200, 200),
                (1400, 200),
                (1400, 700),
                (800, 700),
                (800, 1000),
                (1400, 1000),
                (1400, 1400),
                (200, 1400),
            ],
            fill=255,
        )
        draw.rectangle([400, 450, 650, 1150], fill=0)
        mark = Image.new("RGBA", (400, 400), "#333333")
        mark.putalpha(big.resize((400, 400), Image.LANCZOS))
        mark.save(folder / "mark.png")
        two = Image.new("RGBA", (400, 300))
        draw = ImageDraw.Draw(two)
        draw.rectangle([20, 40, 180, 260], fill="#ff0000")
        draw.ellipse([210, 60, 370, 240], fill="#0000ff")
        two.save(folder / "two.png")
        # 모서리의 반지름보다 가는 끝에서도 윤곽이 지켜진다
        thin = Image.new("RGBA", (600, 200))
        ImageDraw.Draw(thin).polygon([(20, 40), (580, 100), (20, 160)], fill="#000000")
        thin.save(folder / "thin.png")
        wide = Image.new("RGBA", (300, 200))
        ImageDraw.Draw(wide).rectangle([50, 50, 249, 149], fill="#000000")
        wide.save(folder / "wide.png")
        return mark, thin, wide

    def test_from_png_and_match(self):
        folder, config = self.scene(
            "trace",
            """
            a = from_png("mark.png", 4, plastic("#2f6fdb"), bevel=.1)
            b = from_png("two.png", 3, plastic("#e4573d"), colors=["#ff0000", "#0000ff"], pick=1,
                         name="blue")
            a.location.x, b.location.x = -3, 3
            c = match(box((2, .4, 1), .02, plastic("#888888")), "wide.png")
            return a, b, c, from_png("thin.png", 1, plastic("#888888"), bevel=.2)
            """,
            "for i, o in enumerate(s): o.rotation_euler.z = 1 + i + t",
        )
        mark, thin, wide = self.outlines(folder)
        result = self.run_job(folder, config, [0.0], match=True)
        rows = {m["name"]: m for m in result["match"]}
        self.assertEqual(set(rows), {"mark", "blue", "box", "thin"})
        self.assertEqual(rows["blue"]["colors"], ["#ff0000", "#0000ff"])
        self.assertEqual(rows["blue"]["pick"], 1)
        # 알려진 좋은 답: 파란 타원만 남긴 그림. 붉은 네모와 견주면 떨어져야 한다
        blue, red = Image.new("RGBA", (400, 300)), Image.new("RGBA", (400, 300))
        ImageDraw.Draw(blue).ellipse([210, 60, 370, 240], fill="#0000ff")
        ImageDraw.Draw(red).rectangle([20, 40, 180, 260], fill="#ff0000")
        self.assertGreater(iou(mark, rows["mark"]["png"]), 0.97)
        self.assertGreater(iou(blue, rows["blue"]["png"]), 0.97)
        self.assertLess(iou(red, rows["blue"]["png"]), 0.9)
        self.assertGreater(iou(thin, rows["thin"]["png"]), 0.97)
        self.assertGreater(iou(wide, rows["box"]["png"]), 0.97)

    def test_scene_mistakes_stop_with_two(self):
        folder, config = self.scene("mistake", 'return p["missing"]')
        solid = Image.new("RGB", (64, 64), "#ffffff")
        solid.save(folder / "flat.png")
        for i, (build, pose, more, want) in enumerate(MISTAKES):
            with self.subTest(want=want):
                here, config = self.scene(f"mistake{i}", build, pose, **more)
                shutil.copy(folder / "flat.png", here)
                result = self.run_job(here, config, [0.0, 1.0], code=2)
                self.assertEqual(result["error"]["code"], 2)
                self.assertRegex(result["error"]["message"], want)

    def test_print_sees_or_refuses_every_change(self):
        """그림을 바꾸는 설정은 지문을 바꾸거나 종료 2 로 막힌다. 둘 다 아니면 옛 그림이 남는다."""
        folder, config = self.scene(
            "sneaky",
            SNEAKY,
        )
        self.run_job(folder, config, [0.0])

    def test_name_reaches_the_material(self):
        """블렌더: 이름을 바꾸면 그 물건의 층을 새로 그림"""
        folder, config = self.scene(
            "names",
            """
            mat = plastic("#ffffff")
            tree = mat.node_tree
            tree.nodes.clear()
            info = tree.nodes.new("ShaderNodeObjectInfo")
            glow = tree.nodes.new("ShaderNodeEmission")
            out = tree.nodes.new("ShaderNodeOutputMaterial")
            tree.links.new(info.outputs["Random"], glow.inputs[0])
            tree.links.new(glow.outputs[0], out.inputs[0])
            return ball(1, mat, name=p["name"])
            """,
        )
        seen = []
        for name, drawn in (("one", {"hero", "shadow"}), ("two", {"hero"})):
            config["params"]["name"] = name
            result = self.run_job(folder, config, [0.0], "all")
            self.assertEqual(self.drawn(result), drawn)
            seen.append(self.picture(result, "f0000", "hero", folder)[150, 240, :3])
        self.assertGreater(abs(seen[0] - seen[1]).max(), 10)

    def test_same_scene_twice(self):
        """블렌더: 같은 장면을 두 번 만들면 새 장 0"""
        folder = self.tmp / "twice"
        shutil.copytree(ASSETS / "smoke", folder)
        emg_smoke._mark(folder)
        emg_smoke._picture_screen(folder)
        config = emg.load_config(folder)
        first = self.run_job(folder, config, [0.0, 0.25], "all")
        self.assertEqual(self.drawn(first), KINDS)
        again = self.run_job(folder, config, [0.0, 0.25], "all")
        self.assertEqual(self.layers(again), self.layers(first))
        self.assertEqual(self.drawn(again), set())

    def test_stand_on_a_base(self):
        """블렌더: 얹은 물건이 받침에 묻히거나 뜨지 않음"""
        build = """
            return group("base", [box((3, 2, .5))]), box((1.5, 1.5, 1.5))
            """
        pose = """
            base, top = s
            base.location.x = top.location.x = t
            top.rotation_euler.y = t
            stand(base)
            stand(top, on=base)
            gap = points(top)[:, 2].min() - points(base.children[0])[:, 2].max()
            if abs(gap) > 1e-4:
                raise ValueError(f"틈 {gap:.2f}")
            """
        times = [0.0, 0.3, 1.0]
        self.run_job(*self.scene("rest", build, pose), times)
        # on 을 빼면 받침의 높이만큼 묻힌다. 위의 통과가 뜻을 갖게 한다
        sunk = self.scene("sunk", build, pose.replace(", on=base", ""))
        result = self.run_job(*sunk, times, code=2)
        self.assertIn("틈 -0.50", result["error"]["message"])

    def test_called_from_another_folder(self):
        """블렌더: 다른 폴더에서 불러도 같은 그림을 읽음"""
        folder, config = self.scene(
            "relative",
            """
            mat = plastic("#ffffff")
            tree = mat.node_tree
            tree.nodes.clear()
            leaf = tree.nodes.new("ShaderNodeTexImage")
            # Windows 의 Blender 는 상대 경로의 그림을 읽지 못한다. 작업 폴더에 기대는 것은 그대로 본다
            leaf.image = bpy.data.images.load(str(pathlib.Path("ref/paint.png").resolve()))
            glow = tree.nodes.new("ShaderNodeEmission")
            out = tree.nodes.new("ShaderNodeOutputMaterial")
            tree.links.new(leaf.outputs[0], glow.inputs[0])
            tree.links.new(glow.outputs[0], out.inputs[0])
            return ball(1, mat)
            """,
            head="import pathlib",
        )
        (folder / "project.json").write_text(json.dumps(config), "utf-8")
        other = self.tmp / "other folder"
        for home, color in ((folder, "#0000ff"), (other, "#ff0000")):
            (home / "ref").mkdir(parents=True)
            Image.new("RGB", (8, 8), color).save(home / "ref/paint.png")
        project = emg.Project(folder)
        with contextlib.chdir(other):
            result = project.blend(project.shots()[:1], "all", project.layers, 8)
        a = self.picture(result, "f0000", "hero", folder, "cache/layers")
        red, _, blue = a[150, 240, :3]
        self.assertTrue(blue > 200 and red < 50, (red, blue))

    def test_match_leaves_the_prints_alone(self):
        """정면 그림을 뽑은 실행과 안 뽑은 실행의 지문이 같다."""
        folder, config = self.scene(
            "front", 'return match(ball(1, plastic("#2f6fdb")), "mark.png")'
        )
        mark = Image.new("RGBA", (64, 64))
        ImageDraw.Draw(mark).ellipse((8, 8, 56, 56), fill="#2f6fdb")
        mark.save(folder / "mark.png")
        plain = self.run_job(folder, config, [0.0])
        again = self.run_job(folder, config, [0.0], match=True)
        self.assertEqual((len(plain["match"]), len(again["match"])), (0, 1))
        self.assertEqual(self.layers(again), self.layers(plain))

    def test_each_layer_shows_only_its_own(self):
        """panel.<이름> 에는 그 판만 나오고, 숨긴 묶음의 조명과 뒤쪽 빛은 그림자를 바꾸지 않는다."""
        build = """
            lamp = bpy.data.lights.new("lamp", "POINT")
            lamp.energy = p["lamp"]
            o = bpy.data.objects.new("lamp", lamp)
            bpy.context.scene.collection.objects.link(o)
            o.location = (0, -4, 3)
            for rim in (x for x in bpy.context.scene.objects if "emg_rim" in x):
                rim.data.energy *= p["rim"]
            off = group("off", [o])
            off.hide_render = True
            a, b, c = screen("a", 4), screen("b", 4), ball(.6)
            a.location.x, b.location.x, c.location = -3.5, 3.5, (0, -1, 0)
            """
        folder, config = self.scene("pair", build)
        config["screens"] = {n: dict(CONFIG["screens"]["main"]) for n in "ab"}
        config["params"] = {"lamp": 100, "rim": 1}
        one = self.run_job(folder, config, [0.0], "all")
        left, right = (
            self.picture(one, "f0000", f"panel.{n}", folder)[..., 3] for n in "ab"
        )
        self.assertGreater(left[:, :240].max(), 250)
        self.assertEqual(left[:, 240:].max(), 0)
        self.assertGreater(right[:, 240:].max(), 250)
        self.assertEqual(right[:, :240].max(), 0)
        config["params"] = {"lamp": 20000, "rim": 5}
        two = self.run_job(folder, config, [0.0], "all", cache="other")
        a, b = self.layers(one)["f0000"], self.layers(two)["f0000"]
        shadows = {k for k in a if "shadow" in k}
        self.assertEqual({k for k in a if a[k] == b[k]}, shadows)
        for layer in shadows:
            np.testing.assert_array_equal(
                self.picture(one, "f0000", layer, folder),
                self.picture(two, "f0000", layer, folder, "other"),
            )

    def test_picture_material_and_hidden_panel(self):
        folder, config = self.scene(
            "paint",
            """
            mat = plastic("#ffffff")
            tree = mat.node_tree
            leaf = tree.nodes.new("ShaderNodeTexImage")
            leaf.image = bpy.data.images.load(str(p["here"]) + "/paint.png")
            tree.links.new(leaf.outputs[0], tree.nodes["Principled BSDF"].inputs["Base Color"])
            return ball(1, mat), screen("main", 4), screen("back", 4)
            """,
            """
            s[1].hide_render = t > .5
            s[1].location.x = 3
            s[2].location.x, s[2].rotation_euler.z = -3, math.pi
            """,
        )
        config["params"]["here"] = folder.as_posix()
        config["screens"] = {
            n: dict(CONFIG["screens"]["main"]) for n in ("main", "back")
        }
        Image.new("RGB", (8, 8), "#2f6fdb").save(folder / "paint.png")
        first = self.run_job(folder, config, [0.0, 1.0])
        Image.new("RGB", (8, 8), "#e4573d").save(folder / "paint.png")
        second = self.run_job(folder, config, [0.0, 1.0])
        a, b = self.layers(first)["f0000"], self.layers(second)["f0000"]
        self.assertEqual(
            set(a), KINDS | {"panel.back"}
        )  # 뒤로 돌아선 판에는 화면 그림자가 없다
        self.assertEqual(
            {k for k in a if a[k] != b[k]}, {"hero", "panel.main", "panel.back"}
        )
        self.assertEqual(set(first["shots"]["f0001"]["panels"]), {"back"})
        self.assertEqual(
            set(self.layers(first)["f0001"]), {"hero", "panel.back", "shadow"}
        )


def iou(ref, render, size=300):
    """윤곽의 네모를 맞춰 겹친 비율. 가로세로 비율이 다르면 그만큼 떨어진다."""
    masks = []
    for image in (ref, Image.open(render)):
        alpha = image.convert("RGBA").getchannel("A").point(lambda v: 255 * (v > 127))
        alpha = alpha.crop(alpha.getbbox())
        k = size / max(alpha.size)
        alpha = alpha.resize([round(v * k) for v in alpha.size])
        canvas = Image.new("L", (size, size))
        canvas.paste(alpha, ((size - alpha.width) // 2, (size - alpha.height) // 2))
        masks.append(np.asarray(canvas) > 127)
    return (masks[0] & masks[1]).sum() / (masks[0] | masks[1]).sum()


W, H = 480, 300
FOCAL = 480 * 100 / 36
INK = "#16233f"


def solid(size, color, box=None, alpha=1.0):
    """한 색의 네모가 든 곱한 알파 배열."""
    a = np.zeros((size[1], size[0], 4), np.float32)
    x0, y0, x1, y1 = box or (0, 0, *size)
    a[y0:y1, x0:x1] = [*(c * alpha for c in color), alpha]
    return a


def panel(center, turn=0.0, size=(4.0, 2.5)):
    """핀홀 카메라가 본 판 하나. center 는 (오른쪽, 위, 카메라 앞 거리), turn 은 세로축의 도."""
    c, s = np.cos(np.radians(turn)), np.sin(np.radians(turn))
    points, depth = [], []
    for u, v in ((-0.5, 0.5), (0.5, 0.5), (0.5, -0.5), (-0.5, -0.5)):
        x, y = center[0] + u * size[0] * c, center[1] + v * size[1]
        z = center[2] + u * size[0] * s
        points.append([W / 2 + FOCAL * x / z, H / 2 - FOCAL * y / z])
        depth.append(z)
    return {"quad": points, "outer": points, "depth": depth, "radius": 0.0}


def edges(alpha):
    """그려진 네모의 네 모서리를 알파에서 화소보다 잘게 읽는다."""
    rows = np.where(alpha.max(1) > 0.9)[0]
    cols = np.where(alpha.max(0) > 0.9)[0]
    rows = rows[len(rows) // 4 : -len(rows) // 4]
    cols = cols[len(cols) // 4 : -len(cols) // 4]

    def first(line):
        i = int(np.argmax(line > 0.5))
        return i + 0.5 - (line[i] - 0.5) / (line[i] - line[i - 1])

    n = alpha.shape
    left = np.polyfit(rows + 0.5, [first(alpha[r]) for r in rows], 1)
    right = np.polyfit(rows + 0.5, [n[1] - first(alpha[r][::-1]) for r in rows], 1)
    top = np.polyfit(cols + 0.5, [first(alpha[:, c]) for c in cols], 1)
    bottom = np.polyfit(cols + 0.5, [n[0] - first(alpha[:, c][::-1]) for c in cols], 1)

    def cross(side, level):
        y = (level[0] * side[1] + level[1]) / (1 - level[0] * side[0])
        return [side[0] * y + side[1], y]

    return np.array(
        [cross(left, top), cross(right, top), cross(right, bottom), cross(left, bottom)]
    )


class Comp(unittest.TestCase):
    def setUp(self):
        self.tmp = pathlib.Path(tempfile.mkdtemp(dir=TMP))
        self.addCleanup(shutil.rmtree, self.tmp, True)

    def stop(self, code, call, *args):
        with self.assertRaises(emg.Stop) as caught:
            call(*args)
        self.assertEqual(caught.exception.code, code)
        return caught.exception.message

    # U3 곱한 알파

    def test_u3_no_dark_fringe(self):
        """투명한 곳의 숨은 색은 검정. 줄여도 가장자리는 물건의 색으로 남아야 한다."""
        a = np.zeros((300, 300, 4), np.uint8)
        y, x = np.mgrid[0:300, 0:300]
        a[np.hypot(x - 150, y - 150) < 120] = (230, 60, 40, 255)
        path = self.tmp / "disc.png"
        Image.fromarray(a).save(path)

        def fringe(image):
            b = np.asarray(image.convert("RGBA")).astype(int)
            edge = b[(b[..., 3] > 20) & (b[..., 3] < 235)]
            self.assertGreater(len(edge), 20)
            return np.abs(edge[:, :3] - (230, 60, 40)).max()

        small = comp.load(path, (77, 77))
        self.assertLessEqual(fringe(comp.straight(small)), 8)
        # 반례: 곱하지 않고 줄이면 검은 색이 샌다. 이 시험이 그것을 잡는다
        naive = np.dstack(
            [
                np.asarray(Image.fromarray(a[..., c]).resize((77, 77), Image.BICUBIC))
                for c in range(4)
            ]
        )
        self.assertGreater(fringe(Image.fromarray(naive)), 60)
        comp.save_webp(small, self.tmp / "disc.webp")
        with Image.open(self.tmp / "disc.webp") as saved:
            self.assertEqual(saved.size, (77, 77))
            white = Image.new("RGBA", saved.size, "white")
            white.alpha_composite(saved.convert("RGBA"))
        want = small[..., :3] + (1 - small[..., 3:])
        got = np.asarray(white.convert("RGB"), float) / 255
        self.assertLess(np.abs(got - want).mean(), 0.02)

    def test_u3_over(self):
        base, top = solid((2, 2), (1, 0, 0)), solid((2, 2), (0, 0, 1), alpha=0.25)
        np.testing.assert_allclose(
            comp.over(base, top)[0, 0], [0.75, 0, 0.25, 1], atol=1e-6
        )
        clear = np.zeros_like(base)
        np.testing.assert_allclose(comp.over(clear, top), top)
        np.testing.assert_allclose(comp.over(top, clear), top)

    def test_u3_straight_spreads_color(self):
        a = solid((64, 40), (0.2, 0.6, 0.4), (20, 10, 40, 30))
        b = np.asarray(comp.straight(a))
        self.assertEqual(b.shape, (40, 64, 4))
        self.assertEqual(b[0, 0, 3], 0)
        self.assertLess(np.abs(b[..., :3].astype(int) - (51, 153, 102)).max(), 3)

    # U4 원근

    def test_u4_corner_positions(self):
        image = Image.new("RGBA", (640, 400), "white")
        cases = {
            "정면": [[60, 40], [380, 40], [380, 240], [60, 240]],
            "비스듬": [[70.3, 60.7], [390.2, 30.4], [402.6, 262.1], [58.8, 221.5]],
            "거의 옆": [[200, 60], [226.5, 48], [226.5, 246], [200, 230]],
            "아주 작음": [[100.4, 80.2], [117.1, 81.0], [116.6, 92.3], [100.9, 91.5]],
        }
        for name, quad in cases.items():
            with self.subTest(name):
                base = np.zeros((H, W, 4), np.float32)
                a = comp.put(base, comp.warp(image, quad, 0))
                miss = np.hypot(*(edges(a[..., 3]) - quad).T).max()
                self.assertLess(miss, 1.0 if name != "아주 작음" else 0.5)
                self.assertEqual(base.max(), 0)
                # 반례: 1.5 px 옮긴 자리와는 맞지 않아야 한다
                moved = np.hypot(*(edges(a[..., 3]) - np.add(quad, 1.5)).T).max()
                self.assertGreater(moved, 1.0)

    def test_u4_tiny_panel_does_not_drift(self):
        """자리를 아주 조금씩 옮기면 그림의 가운데도 그만큼만 옮아간다."""
        image = Image.new("RGBA", (1280, 800), "white")
        quad = np.array([[100, 80], [107, 80], [107, 84.4], [100, 84.4]])
        for shift in (0, 0.25, 0.5, 0.75):
            x, y, a = comp.warp(image, quad + shift, 0)
            weight = a[..., 3] / a[..., 3].sum()
            cx = x + (weight.sum(0) * (np.arange(a.shape[1]) + 0.5)).sum()
            cy = y + (weight.sum(1) * (np.arange(a.shape[0]) + 0.5)).sum()
            self.assertLess(np.hypot(cx - 103.5 - shift, cy - 82.2 - shift), 0.1)
            self.assertAlmostEqual(a[..., 3].sum() / (7 * 4.4), 1, delta=0.12)
        self.assertIsNone(comp.warp(image, [[5, 5], [6, 5], [6, 6], [5, 6]], 0))

    def test_u4_picture_is_not_flipped_and_stays_sharp(self):
        image = Image.new("RGBA", (640, 400), "white")
        draw = ImageDraw.Draw(image)
        for at, color in (((0, 0), "red"), ((320, 0), "lime"), ((320, 200), "blue")):
            draw.rectangle((*at, at[0] + 319, at[1] + 199), fill=color)
        base = np.zeros((H, W, 4), np.float32)
        quad = [[60, 40], [380, 40], [380, 240], [60, 240]]
        a = comp.put(base, comp.warp(image, quad, 0.05))
        self.assertGreater(a[90, 140, 0] - a[90, 140, 1], 0.9)
        self.assertGreater(a[90, 300, 1] - a[90, 300, 0], 0.9)
        self.assertGreater(a[190, 300, 2] - a[190, 300, 0], 0.9)
        self.assertLess(a[41, 61, 3], 0.05)  # 둥근 모서리
        self.assertGreater(a[41, 90, 3], 0.95)
        # 옆으로 돌아선 판에서도 세로 줄무늬가 뭉개지지 않는다
        stripes = Image.new("RGBA", (640, 400), "white")
        draw = ImageDraw.Draw(stripes)
        for y in range(0, 400, 16):
            draw.rectangle((0, y, 639, y + 7), fill="black")
        x, y, a = comp.warp(stripes, [[200, 40], [212, 40], [212, 240], [200, 240]], 0)
        column = a[20:-20, 200 - x + 6, 0]
        self.assertGreater(column.max() - column.min(), 0.8)

    def test_u4_far_outside_is_clipped(self):
        image = Image.new("RGBA", (64, 40), "white")
        quad = [[-9000, -4000], [9000, -4000], [9000, 4000], [-9000, 4000]]
        x, y, a = comp.warp(image, quad, 0, (W, H))
        self.assertEqual((x, y, a.shape[:2]), (0, 0, (H, W)))
        away = np.array([[0, 0], [90, 0], [90, 60], [0, 60]]) + (W + 50, 0)
        self.assertIsNone(comp.warp(image, away, 0, (W, H)))
        base = solid((W, H), (1, 1, 1))
        np.testing.assert_array_equal(comp.put(base, comp.warp(image, away, 0)), base)
        self.assertIs(comp.put(base, None), base)

    # U7 판의 앞뒤

    def test_u7_order_of_two(self):
        near, far = panel((0, 0, 38)), panel((1, 0.5, 42))
        for names in (["n", "f"], ["f", "n"]):
            self.assertEqual(
                comp.panel_order({"n": near, "f": far}, names), (["f", "n"], [])
            )

    def test_u7_center_depth_would_be_wrong(self):
        """비스듬한 큰 판의 가운데는 멀지만 겹친 자리에서는 앞에 있다."""
        big = panel((0, 0, 40), 60, (12, 3))
        small = panel((-2.4, 0, 39), 0, (1, 1))
        self.assertGreater(np.mean(big["depth"]), np.mean(small["depth"]))
        for names in (["big", "small"], ["small", "big"]):
            order, pierce = comp.panel_order({"big": big, "small": small}, names)
            self.assertEqual((order, pierce), (["small", "big"], []))

    def test_u7_names_decide_when_nothing_else_does(self):
        apart = {"a": panel((-4, 0, 38)), "b": panel((4, 0, 42))}
        plane = {"a": panel((-1, 0, 40)), "b": panel((1, 0, 40))}
        for pair in (apart, plane):
            for names in (["a", "b"], ["b", "a"]):
                self.assertEqual(comp.panel_order(pair, names), (names, []))
        # 옆으로 완전히 돌아서 선이 된 판은 겹치지 않는 것으로 본다
        line = panel((0, 0, 40), 90)
        for p in line["outer"]:
            p[0] = W / 2
        order, pierce = comp.panel_order(
            {"a": panel((0, 0, 40)), "b": line}, ["a", "b"]
        )
        self.assertEqual((order, pierce), (["a", "b"], []))
        self.assertEqual(comp.panel_order({}, ["a"]), ([], []))

    def test_u7_three_panels(self):
        three = {
            "a": panel((0, 0, 38)),
            "b": panel((0.5, 0, 40)),
            "c": panel((1, 0, 42)),
        }
        order, pierce = comp.panel_order(three, ["a", "b", "c"])
        self.assertEqual((order, pierce), (["c", "b", "a"], []))
        # a 와 c 는 겹치지 않아도 b 를 거쳐 차례가 선다
        chain = {
            "a": panel((-3, 0, 36)),
            "b": panel((0, 0, 40)),
            "c": panel((3, 0, 44)),
        }
        self.assertEqual(
            comp.panel_order(chain, ["a", "b", "c"]), (["c", "b", "a"], [])
        )

    def test_u7_ring_of_panels(self):
        """셋이 서로 물고 돌면 바른 차례가 없다. 어긋난 쌍이 나와야 한다."""

        def bar(spin):
            c, s = np.cos(np.radians(spin)), np.sin(np.radians(spin))
            outer, depth = [], []
            for u, v in ((-4, 0.4), (4, 0.4), (4, -0.4), (-4, -0.4)):
                x, y = u * c - (v + 1.2) * s, u * s + (v + 1.2) * c
                z = 40 + u * 0.5
                outer.append([W / 2 + FOCAL * x / z, H / 2 - FOCAL * y / z])
                depth.append(z)
            return {"quad": outer, "outer": outer, "depth": depth, "radius": 0}

        ring = {"a": bar(0), "b": bar(120), "c": bar(240)}
        order, pierce = comp.panel_order(ring, ["a", "b", "c"])
        self.assertEqual(sorted(order), ["a", "b", "c"])
        self.assertEqual(len(pierce), 1)
        # 고리보다 앞에 있기만 한 판 d. 비스듬해서 가운데는 가장 멀지만 어느 판도 뚫지 않는다
        spots = [
            [W / 2 - 60, 90],
            [W / 2 + 660, 90],
            [W / 2 + 660, 210],
            [W / 2 - 60, 210],
        ]
        four = {**ring, "d": {"outer": spots, "depth": [20, 80, 80, 20]}}
        free = [
            n
            for n in "abc"
            if not comp.panel_order({n: ring[n], "d": four["d"]}, [n, "d"])[1]
        ]
        self.assertEqual(free, ["a", "b", "c"])
        order, pierce = comp.panel_order(four, ["a", "b", "c", "d"])
        self.assertEqual((order[-1], len(pierce)), ("d", 1))
        self.assertNotIn("d", pierce[0])
        two = {n: ring[n] for n in "ab"}
        self.assertEqual(comp.panel_order(two, ["a", "b"])[1], [])

    def scene(self, panels, hero=None, extra=()):
        """층마다 색이 다른 그림을 만들고 compose 가 받는 꼴로 돌려준다."""
        colors = {"a": ((1, 0, 0), (1, 1, 0)), "b": ((0, 0, 1), (0, 1, 1))}
        layers, files, screens = {}, {}, {}

        def add(name, a, rect=(0, 0, 1, 1)):
            print_ = f"{len(files):032x}"
            comp.straight(a).save(self.tmp / f"{print_}.png")
            layers[name] = print_
            files[print_] = {"layer": name, "rect": list(rect), "secs": None}

        add("shadow", solid((W // 2, H // 2), (0, 0, 0), alpha=0.015))
        for name, p in panels.items():
            frame, screen = colors[name]
            mask = Image.new("L", (W, H), 0)
            ImageDraw.Draw(mask).polygon([tuple(q) for q in p["outer"]], fill=255)
            m = np.asarray(mask, np.float32)[..., None] / 255
            add(f"panel.{name}", m * np.array([*frame, 1], np.float32))
            Image.new("RGB", (64, 40), tuple(int(c * 255) for c in screen)).save(
                self.tmp / f"{name}.png"
            )
            screens[name] = self.tmp / f"{name}.png"
        for name in extra:
            add(f"screenshadow.{name}", solid((W // 2, H // 2), (0, 0, 0)))
        add("hero", hero if hero is not None else np.zeros((H, W, 4), np.float32))
        cfg = {
            "size": [W, H],
            "screens": dict.fromkeys(panels),
            "shadow": {"color": INK, "floor": 0.8, "screen": 0.5},
        }
        return {"layers": layers, "panels": panels}, files, self.tmp, screens, cfg

    def inner(self, p, k=0.7):
        """화면 자리를 틀보다 작게."""
        q = np.array(p["outer"])
        return {**p, "quad": (q.mean(0) + (q - q.mean(0)) * k).tolist()}

    def test_u7_compose_front_panel_stays(self):
        panels = {
            "a": self.inner(panel((0, 0, 38))),
            "b": self.inner(panel((1.4, 0, 42))),
        }
        a = comp.compose(*self.scene(panels), (W, H), "0.00초")
        self.assertEqual(a.shape, (H, W, 4))
        np.testing.assert_allclose(a[H // 2, W // 2], [1, 1, 0, 1], atol=0.02)
        x = int(panels["a"]["outer"][1][0]) - 4  # a 의 틀이 b 의 화면을 가린다
        np.testing.assert_allclose(a[H // 2, x], [1, 0, 0, 1], atol=0.02)
        x = int(panels["b"]["outer"][1][0]) - 3
        np.testing.assert_allclose(a[H // 2, x], [0, 0, 1, 1], atol=0.02)
        self.assertEqual(a[0, 0, 3], 0)

    def test_u7_compose_scales_with_size(self):
        panels = {"a": self.inner(panel((0, 0, 38)))}
        big = comp.compose(*self.scene(panels), (W * 3 // 2, H * 3 // 2), "0.00초")
        self.assertEqual(big.shape, (H * 3 // 2, W * 3 // 2, 4))
        q = np.array(panels["a"]["quad"]) * 1.5
        yellow = (big[..., 1] > 0.5).nonzero()
        self.assertLess(abs(yellow[1].min() - q[0, 0]), 1.5)
        self.assertLess(abs(yellow[0].max() + 1 - q[2, 1]), 1.5)

    def test_u7_back_side_has_no_screen(self):
        for turn, shown in ((0, True), (180, False)):
            panels = {"a": self.inner(panel((0, 0, 38), turn))}
            a = comp.compose(*self.scene(panels, extra=["a"]), (W, H), "0.00초")
            pixel = a[H // 2, W // 2]
            if shown:  # 노랑에 그림자 절반이 얹힌다
                np.testing.assert_allclose(pixel, [0.543, 0.569, 0.124, 1], atol=0.02)
            else:  # 틀의 색 그대로
                np.testing.assert_allclose(pixel, [1, 0, 0, 1], atol=0.02)

    def test_u7_piercing_panels(self):
        panels = {"a": panel((0, 0, 40), 30), "b": panel((0, 0, 40), -30)}
        self.assertEqual(comp.panel_order(panels, ["a", "b"])[1], [("a", "b")])
        message = self.stop(2, comp.compose, *self.scene(panels), (W, H), "1.50초")
        self.assertIn("1.50초", message)
        self.assertIn("a", message)
        cover = solid((W, H), (0, 1, 0), (120, 60, 360, 240))
        a = comp.compose(*self.scene(panels, cover), (W, H), "1.50초")
        np.testing.assert_allclose(a[H // 2, W // 2], [0, 1, 0, 1], atol=0.01)
        half = solid((W, H), (0, 1, 0), (120, 60, 240, 240))
        self.stop(2, comp.compose, *self.scene(panels, half), (W, H), "1.50초")
        # 큰 정지 그림에서도 같은 자리를 본다
        big = (W * 3 // 2, H * 3 // 2)
        self.stop(2, comp.compose, *self.scene(panels, half), big, "끝")
        comp.compose(*self.scene(panels, cover), big, "끝")
        # 물건으로 가린 동안에는 가운데가 가까운 판을 앞에 둔다
        near = {"a": panel((0, 0, 39.8), 30), "b": panel((0, 0, 40), -30)}
        for names in (["a", "b"], ["b", "a"]):
            self.assertEqual(comp.panel_order(near, names)[0], ["b", "a"])

    def test_u7_depth_is_not_linear_on_the_picture(self):
        """크게 비스듬한 판. 깊이를 그대로 견주면 뚫는 자리를 놓친다."""
        wide = {
            "quad": [],
            "outer": [[100, 100], [300, 100], [300, 200], [100, 200]],
            "depth": [20, 80, 80, 20],
            "radius": 0,
        }
        # 그림의 한가운데에서 wide 의 깊이는 50 이 아니라 32 다
        flat = {**wide, "outer": [[190, 100], [210, 100], [210, 200], [190, 200]]}
        for depth, order in ((40, ["f", "w"]), (26, ["w", "f"])):
            pair = {"w": wide, "f": {**flat, "depth": [depth] * 4}}
            self.assertEqual(comp.panel_order(pair, ["w", "f"]), (order, []))

    def test_u7_screen_corners_and_shadow(self):
        """둥근 모서리에는 틀이 보이고, 화면 위 그림자는 화면 끝까지 진하다."""
        p = {**self.inner(panel((0, 0, 38))), "radius": 0.2}
        shot = self.scene({"a": p})
        x, y = (int(v) + 3 for v in p["quad"][0])
        np.testing.assert_allclose(
            comp.compose(*shot, (W, H), "0")[y, x], [1, 0, 0, 1], atol=0.03
        )
        p["radius"] = 0
        layers, files, *rest = self.scene({"a": p}, extra=["a"])
        q, pad = np.array(p["quad"]), W / 60
        rect = [
            (q[0][0] - pad) / W,
            (q[0][1] - pad) / H,
            (q[2][0] + pad) / W,
            (q[2][1] + pad) / H,
        ]
        files[layers["layers"]["screenshadow.a"]]["rect"] = rect
        a = comp.compose(layers, files, *rest, (W, H), "0")
        middle = a[H // 2, W // 2]
        for at in ((H // 2, x), (y, W // 2)):
            np.testing.assert_allclose(a[at], middle, atol=0.03)

    # U8 윤곽

    def shape(self, name, size, points, color="#d04a2b"):
        image = Image.new("RGBA", (size[0] * 4, size[1] * 4))
        ImageDraw.Draw(image).polygon([(x * 4, y * 4) for x, y in points], fill=color)
        image.resize(size, Image.BOX).save(self.tmp / name)
        return self.tmp / name

    def test_u8_same_and_other_outline(self):
        ell = np.array([[0, 0], [4, 0], [4, 7], [9, 7], [9, 10], [0, 10]], float)
        ref = self.shape("ref.png", (200, 200), ell * 15 + 20)
        same = self.shape("same.png", (480, 300), ell * 21.7 + (173.4, 31.8))
        out = self.tmp / "match.png"
        self.assertGreaterEqual(comp.outline_iou(ref, same, out), 0.99)
        with Image.open(out) as image:
            self.assertEqual(image.size[0], 3 * comp.VIEW)
        box = self.shape(
            "box.png", (300, 300), [[50, 50], [250, 50], [250, 250], [50, 250]]
        )
        self.assertLess(comp.outline_iou(ref, box, out), 0.95)
        flip = self.shape("flip.png", (300, 300), ell * (-20, 20) + (240, 40))
        self.assertLess(comp.outline_iou(ref, flip, out), 0.95)
        # 가로만 늘린 것은 같은 모양이 아니다
        wide = self.shape("wide.png", (480, 300), ell * (30, 20) + 20)
        self.assertLess(comp.outline_iou(ref, wide, out), 0.95)

    def test_u8_part_outside_the_view_counts(self):
        """기준의 창 밖으로 뻗은 꼬리도 어긋난 넓이다."""
        box = np.array([[0, 0], [100, 0], [100, 100], [0, 100]], float)
        ref = self.shape("ref.png", (200, 200), box + 50)
        tail = np.array(
            [
                [0, 0],
                [100, 0],
                [100, 48],
                [400, 48],
                [400, 52],
                [100, 52],
                [100, 100],
                [0, 100],
            ],
            float,
        )
        long = self.shape("tail.png", (480, 200), tail + 50)
        iou = comp.outline_iou(ref, long, self.tmp / "o.png")
        self.assertAlmostEqual(iou, 10000 / 11200, delta=0.01)

    def test_u8_thin_against_full(self):
        """넓이가 크게 달라 볼 자리가 그림 밖으로 나가도 멈추지 않는다."""
        thin = self.shape(
            "thin.png", (300, 300), [[10, 148], [290, 148], [290, 152], [10, 152]]
        )
        box = self.shape(
            "box.png", (300, 300), [[5, 5], [295, 5], [295, 295], [5, 295]]
        )
        self.assertLess(comp.outline_iou(thin, box, self.tmp / "o.png"), 0.5)

    def test_u8_hairline(self):
        """머리카락 같은 기준도 그림을 터뜨리지 않고 낮은 값을 돌려준다."""
        box = self.shape(
            "box.png", (400, 320), [[5, 5], [395, 5], [395, 315], [5, 315]]
        )
        for thick in (1, 3):
            line = Image.new("RGBA", (1000, 1000))
            ImageDraw.Draw(line).rectangle((10, 500, 990, 499 + thick), fill="black")
            line.save(self.tmp / "line.png")
            with warnings.catch_warnings():
                warnings.simplefilter("error")
                got = comp.outline_iou(self.tmp / "line.png", box, self.tmp / "o.png")
            self.assertLess(got, 0.2)

    def test_u8_one_color_and_empty(self):
        ref = Image.new("RGBA", (200, 100), "#ffffff")
        draw = ImageDraw.Draw(ref)
        draw.ellipse((10, 10, 90, 90), fill="#2060d0")
        draw.rectangle((120, 20, 180, 80), fill="#d02020")
        ref.save(self.tmp / "two.png")
        disc = Image.new("RGBA", (400, 400))
        ImageDraw.Draw(disc).ellipse((100, 100, 340, 340), fill="#888888")
        disc.save(self.tmp / "disc.png")
        colors, out = ["#ffffff", "#2060d0", "#d02020"], self.tmp / "o.png"
        args = (self.tmp / "two.png", self.tmp / "disc.png", out, colors)
        self.assertGreaterEqual(comp.outline_iou(*args, 1), 0.98)
        self.assertLess(comp.outline_iou(*args, 2), 0.95)
        Image.new("RGBA", (50, 50)).save(self.tmp / "none.png")
        message = self.stop(2, comp.outline_iou, args[0], self.tmp / "none.png", out)
        self.assertIn("none.png", message)

    # U9 그림자

    def test_u9_shadow_edges_are_clear(self):
        """얼룩이 네모를 꽉 채운 그림자. 네모의 네 변과 바깥은 알파 0, 가운데는 남는다."""
        a = np.zeros((H // 2, W // 2, 4), np.uint8)
        rect = (0.1, 0.2, 0.9, 0.95)
        x0, y0, x1, y1 = (round(v * n) for v, n in zip(rect, (W // 2, H // 2) * 2))
        a[y0:y1, x0:x1, 3] = 4  # 옅은 얼룩
        a[60:110, x0:x1, 3] = a[y0:y1, 90:150, 3] = 200  # 네 변에 닿는 짙은 그늘
        path = self.tmp / "shadow.png"
        Image.fromarray(a).save(path)
        for size in ((W, H), (W * 3 // 2, H * 3 // 2)):
            s = comp.shadow_layer(path, rect, INK, 0.5, size)
            self.assertEqual(
                (s.shape, s.dtype), ((size[1], size[0], 4), np.dtype("float32"))
            )
            alpha, (w, h) = s[..., 3], size
            x0, y0, x1, y1 = (round(v * n) for v, n in zip(rect, (w, h) * 2))
            for side in (
                alpha[y0:y1, x0],
                alpha[y0:y1, x1 - 1],
                alpha[y0, x0:x1],
                alpha[y1 - 1, x0:x1],
            ):
                self.assertEqual(side.max(), 0)
            outside = alpha.copy()
            outside[y0:y1, x0:x1] = 0
            self.assertEqual(outside.max(), 0)
            self.assertEqual(alpha[int(h * 0.3), int(w * 0.8)], 0)  # 얼룩만 있던 자리
            middle = s[int(h * 0.55), int(w * 0.5)]
            self.assertAlmostEqual(
                middle[3], (200 / 255 - 0.02) / 0.98 * 0.5, delta=0.01
            )
            np.testing.assert_allclose(
                middle[:3] / middle[3], [0x16 / 255, 0x23 / 255, 0x3F / 255], atol=0.01
            )

    def test_u9_whole_frame_corners(self):
        """그림을 꽉 채운 그림자도 네 구석이 투명해진다. 손대지 않은 것은 걸린다."""
        a = np.zeros((H // 2, W // 2, 4), np.uint8)
        a[..., 3] = 120
        path = self.tmp / "full.png"
        Image.fromarray(a).save(path)
        s = comp.shadow_layer(path, (0, 0, 1, 1), INK, 0.8, (W, H))
        for side in (s[0], s[-1], s[:, 0], s[:, -1]):
            self.assertEqual(side[..., 3].max(), 0)
        comp.check_corners(s, "0.00초")
        message = self.stop(2, comp.check_corners, comp.load(path, (W, H)), "0.00초")
        self.assertIn("안쪽으로 옮기", message)
        one = np.zeros((H, W, 4), np.float32)
        one[-1, -1, 3] = 0.01
        message = self.stop(2, comp.check_corners, one, "2.30초")
        self.assertIn("오른쪽 아래", message)
        self.assertNotIn("왼쪽", message)
        self.assertIn("2.30초", message)

    def test_sheet(self):
        a = solid((40, 30), (0, 0, 1), (10, 10, 20, 20))
        comp.sheet([("0.00", a), ("last", a)], self.tmp / "sheet.png")
        with Image.open(self.tmp / "sheet.png") as image:
            self.assertEqual(image.size, (80, 58))
            self.assertEqual(image.getpixel((55, 43)), (0, 0, 255))
            self.assertEqual(image.getpixel((2, 40)), comp.PAPER)

    # I5 영상

    def ffmpeg(self):
        tool = emg.find_tools()["ffmpeg"]
        if not tool or not emg.has_alpha(tool):
            self.skipTest(NO_TOOL + "ffmpeg(libvpx-vp9 의 yuva420p)")
        return tool

    def frames(self, count, noise=False):
        """움직이는 원과 반투명한 네모. 마지막 두 장은 색이 통째로 바뀐다. noise 는 반 크기."""
        folder = self.tmp / "100% frames"
        folder.mkdir()
        rng, last = np.random.default_rng(7), None
        k = 1 if noise else 2
        w, h = 160 * k, 100 * k
        y, x = np.mgrid[0:h, 0:w]
        for i in range(count):
            box = [n * k for n in (30, 60, 130, 85)]
            a = solid((w, h), (0.086, 0.137, 0.247), box, 0.4)
            color = (0.9, 0.3, 0.2) if i < count - 2 else (0.1, 0.7, 0.5)
            m = np.hypot(x - (45 + 6 * i) * k, y - 45 * k) < 25 * k
            m = m.astype(np.float32)[..., None]
            if noise:
                rgb = rng.random((h, w, 3), np.float32)
                top = np.dstack([rgb * m, m])
            else:
                top = m * np.array([*color, 1], np.float32)
            last = comp.over(a, top)
            comp.straight(last).save(folder / f"{i:04d}.png")
        return folder, last

    def test_i5_one_key_frame(self):
        """그림이 통째로 바뀌는 장에서도 키프레임이 새로 끼지 않는다.

        장 수는 줄이지 않는다. 간격 설정을 뺀 인코더도 16장 안팎부터는 키프레임을 끼우지 않아,
        줄이면 결함을 잡지 못한다(ffmpeg 7.0.2 와 8.1.3 에서 확인). 대신 그림을 작게 한다.
        """
        tool, folder = self.ffmpeg(), self.tmp / "cut"
        folder.mkdir()
        rng = np.random.default_rng(3)
        noise = [rng.integers(0, 255, (100, 160, 4), np.uint8) for _ in range(2)]
        for i in range(20):
            a = noise[i >= 14].copy()
            a[..., 3] = 255
            Image.fromarray(a).save(folder / f"{i:04d}.png")
        comp.encode(folder, 20, 30, 10**8, self.tmp / "cut.webm", tool)
        self.assertEqual(self.keys(tool, self.tmp / "cut.webm"), (20, 1))

    def test_i5_record_written_twice(self):
        """ffmpeg 6.1 처럼 첫 훑기의 기록이 두 번 적혀도 만든다. 20장은 기록 끝에 = 이 없어 그대로 두면 읽지 못한다."""
        tool, real, twice = self.ffmpeg(), comp.run_quiet, []

        def doubled(args, **cells):
            done = real(args, **cells)
            args = [str(a) for a in args]
            if "-pass" in args and args[args.index("-pass") + 1] == "1":
                log = pathlib.Path(args[args.index("-passlogfile") + 1] + "-0.log")
                text = log.read_bytes()
                if text[: len(text) // 2] * 2 != text:
                    log.write_bytes(text * 2)
                twice.append(log)
            return done

        folder, _ = self.frames(20)
        self.addCleanup(setattr, comp, "run_quiet", real)
        comp.run_quiet = doubled
        comp.encode(folder, 20, 30, 10**8, self.tmp / "film.webm", tool)
        self.assertEqual(len(twice), 1)
        self.assertEqual(self.keys(tool, self.tmp / "film.webm"), (20, 1))

    def test_i5_lost_frames(self):
        """말없이 장을 버리는 ffmpeg. 미리 보지 않고 다시 만들고, 그래도 모자라면 1"""
        tool, real, said = self.ffmpeg(), comp.run_quiet, []

        def short(args, **cells):
            args = [str(a) for a in args]
            if "-lag-in-frames" in args and args[args.index("-pass") + 1] == "2":
                said.append(args[args.index("-lag-in-frames") + 1])
                if said[-1] in self.bad:
                    args[args.index("-frames:v") + 1] = "2"
            return real(args, **cells)

        folder, _ = self.frames(4)
        out = self.tmp / "film.webm"
        self.addCleanup(setattr, comp, "run_quiet", real)
        comp.run_quiet = short
        self.bad = {"25"}
        comp.encode(folder, 4, 30, 10**8, out, tool)
        self.assertEqual(self.keys(tool, out), (4, 1))
        self.assertEqual(said[0], "25")
        self.assertEqual(set(said[1:]), {"0"})
        out.unlink()
        self.bad = {"25", "0"}
        message = self.stop(1, comp.encode, folder, 4, 30, 10**8, out, tool)
        self.assertIn("4장 가운데 2장만", message)
        self.assertFalse(out.exists())

    def test_i5_finds_the_sharpest_that_fits(self):
        """평평한 그림은 crf 를 올려도 용량이 천천히 준다. 상한 바로 밑의 crf 를 찾아야 한다."""
        sizes = {c: round(4001 * 0.994 ** (c - 36)) for c in range(30, 64)}

        def fake(args, **_):
            args = [str(a) for a in args]
            if "-pass" not in args:  # 영상에 든 장을 세는 부름
                return subprocess.CompletedProcess(args, 0, "#tb\n0, 0, 0\n", "")
            if args[args.index("-pass") + 1] == "2":
                size = sizes[int(args[args.index("-crf") + 1])]
                pathlib.Path(args[-1]).write_bytes(bytes(size))
            else:
                (folder / "pass-0.log").write_text("기록", "utf-8")
            return subprocess.CompletedProcess(args, 0, "", "")

        folder = self.tmp / "fake"
        folder.mkdir()
        (folder / "0000.png").touch()
        real, comp.run_quiet = comp.run_quiet, fake
        self.addCleanup(setattr, comp, "run_quiet", real)
        for limit in range(min(sizes.values()), max(sizes.values()) + 20, 25):
            got = comp.encode(folder, 1, 30, limit, self.tmp / "f.webm", "ffmpeg")
            best = min(c for c in sizes if sizes[c] <= limit)
            self.assertLessEqual(got["bytes"], limit)
            self.assertLessEqual(
                got["crf"] - best, 8 if got["crf"] <= 36 else 4, (limit, got)
            )

    def decode(self, tool, film):
        """libvpx 로 풀어야 알파가 나온다. ffmpeg 의 기본 해독기는 알파를 버린다."""
        folder = self.tmp / "decoded"
        folder.mkdir()
        done = emg.run_quiet(
            [
                tool,
                "-v",
                "error",
                "-c:v",
                "libvpx-vp9",
                "-i",
                film,
                "-pix_fmt",
                "rgba",
                folder / "%04d.png",
            ]
        )
        self.assertEqual(done.returncode, 0, done.stderr[-500:])
        return sorted(folder.glob("*.png"))

    def keys(self, tool, film):
        """framecrc 는 키프레임이 아닌 묶음의 줄에만 F= 를 붙인다."""
        done = emg.run_quiet(
            [tool, "-v", "error", "-i", film, "-c", "copy", "-f", "framecrc", "-"]
        )
        lines = [k for k in done.stdout.splitlines() if k and not k.startswith("#")]
        return len(lines), sum("F=" not in k for k in lines)

    def same_colors(self, film, still, last):
        """영상의 끝 장, 저장한 끝 그림, 저장하기 전의 그림이 같은 색인지."""

        def paper(a):
            return a[..., :3] + (1 - a[..., 3:])

        self.assertLess(np.abs(paper(film) - paper(still)).mean(), 0.01)
        # 한 색이 넓게 칠해진 자리에서 색이 어긋나지 않는다
        flat = np.abs(
            paper(film)[70:110, 180:216] - paper(still)[70:110, 180:216]
        ).mean()
        self.assertLess(flat, 0.015)
        # 정지 그림의 화질. 알파는 그대로, 색은 눈에 띄지 않게
        self.assertLess(np.abs(still[..., 3] - last[..., 3]).max(), 0.01)
        self.assertLess(np.abs(paper(still) - paper(last)).mean(), 0.004)

    def test_i5_film(self):
        tool = self.ffmpeg()
        folder, last = self.frames(10)
        out = self.tmp / "film.webm"
        result = comp.encode(folder, 10, 30, 240000, out, tool)
        self.assertEqual(result["bytes"], out.stat().st_size)
        self.assertLessEqual(result["bytes"], 240000)
        self.assertEqual(result["tried"][result["crf"]], result["bytes"])
        self.assertEqual(self.keys(tool, out), (10, 1))
        # 반례: 키프레임을 하나 더 끼운 영상은 둘로 세어진다
        two = self.tmp / "two.webm"
        emg.run_quiet(
            [
                tool,
                "-v",
                "error",
                "-c:v",
                "libvpx-vp9",
                "-i",
                out,
                "-c:v",
                "libvpx-vp9",
                "-force_key_frames",
                "0.2",
                two,
            ]
        )
        self.assertEqual(self.keys(tool, two), (10, 2))
        shots = self.decode(tool, out)
        self.assertEqual(len(shots), 10)
        film = comp.load(shots[-1])
        self.assertEqual(film[0, 0, 3], 0)
        self.assertGreater(film[90, 198, 3], 0.98)
        self.assertAlmostEqual(film[150, 70, 3], 0.4, delta=0.03)
        comp.save_webp(last, self.tmp / "last.webp")
        still = comp.load(self.tmp / "last.webp")

        self.same_colors(film, still, last)
        said = emg.run_quiet([tool, "-hide_banner", "-i", out]).stderr
        self.assertRegex(said, r"yuva?420p\(tv, smpte170m/bt709/bt709")

    def test_i5_film_alpha(self):
        """투명한 영상은 잰 값을 주고, 알파가 없거나 막혔거나 표시가 없는 영상은 1"""
        tool, film = self.ffmpeg(), self.tmp / "film.webm"
        make_film(tool, film, True)
        self.assertEqual(comp.film_alpha(film, FRAMES, tool), (0, 255))
        # 표시만 지운 영상. 브라우저는 알파를 읽지 않는다
        good, bare = film.read_bytes(), self.tmp / "bare.webm"
        bare.write_bytes(good.replace(comp.ALPHA_MODE, bytes.fromhex("53c08100"), 1))
        self.assertIn("ALPHA_MODE 0", self.stop(1, comp.film_alpha, bare, FRAMES, tool))
        make_film(tool, film, False)
        message = self.stop(1, comp.film_alpha, film, FRAMES, tool)
        self.assertIn("투명하지 않습니다", message)
        self.assertIn("255, ALPHA_MODE 0", message)
        folder, _ = self.frames(3)
        for path in folder.glob("*.png"):  # 알파는 있으나 배경이 칠해진 그림
            with Image.open(path) as image:
                comp._flat(image).convert("RGBA").save(path)
        comp.encode(folder, 3, 30, 10**8, film, tool)
        message = self.stop(1, comp.film_alpha, film, 3, tool)
        self.assertIn("255, ALPHA_MODE 1", message)
        self.assertIn("재지 못했", self.stop(1, comp.film_alpha, film, 4, tool))

    def test_i5_size_limit(self):
        tool = self.ffmpeg()
        folder, _ = self.frames(3, noise=True)
        out = self.tmp / "film.webm"
        out.write_bytes(b"old")
        message = self.stop(1, comp.encode, folder, 3, 30, 500, out, tool)
        self.assertEqual(out.read_bytes(), b"old")
        self.assertIn("crf 63", message)
        advice = int(re.search(r"film\.maxBytes 를 (\d+)", message)[1])
        good = comp.encode(folder, 3, 30, advice, out, tool)
        self.assertLessEqual(out.stat().st_size, advice)
        self.assertLessEqual(good["crf"], 36)
        # 상한을 줄이면 crf 를 올려서 맞춘다
        tight = int(good["tried"][36] * 0.8)
        less = comp.encode(folder, 3, 30, tight, out, tool)
        self.assertGreater(less["crf"], 36)
        self.assertLessEqual(out.stat().st_size, tight)
        self.assertLessEqual(len(less["tried"]), comp.TRIES)

    def test_i5_bad_input(self):
        tool = self.ffmpeg()
        folder, _ = self.frames(4)
        (folder / "0002.png").unlink()
        out = self.tmp / "film.webm"
        self.assertIn(
            "0002.png", self.stop(1, comp.encode, folder, 4, 30, 9999, out, tool)
        )
        (folder / "0002.png").write_bytes(b"broken")
        self.assertIn(
            "ffmpeg", self.stop(1, comp.encode, folder, 3, 30, 9999, out, tool)
        )
        self.assertFalse(out.exists())
        # 없는 파일은 Windows 에서 띄우지 못하고, 그 밖에서는 nice 가 답 없이 끝난다
        try:
            self.assertFalse(emg.has_alpha(self.tmp / "no-such-tool"))
        except emg.Stop as lost:
            self.assertEqual(lost.code, 3)
        self.assertFalse(emg.has_alpha(sys.executable))


LOOSE = """
from emg_blend import ball, box, from_png, group, plastic, screen, stand


def build(p):
    s = {"ball": ball(.8, plastic(p["ball"]), loc=(p["x"], 0, 0))}
    if p.get("ref"):
        s["cut"] = from_png(p["ref"], 3, plastic("#336699"))
    for i, (name, turn) in enumerate(p.get("panels", {}).items()):
        s[name] = screen(name, 5)
        s[name].rotation_euler.z = turn
        s[name].location.y = 3
    return s


def pose(s, t, p):
    if "cut" in s:
        s["cut"].rotation_euler.z = .6 + t
    s["ball"].location.z = p.get("rise", 0) * t
"""


def write_tool(path, text):
    """실행할 수 있는 글 파일. cmd 는 .cmd 를 UTF-8 이 아니라 그 PC 의 글자표로 읽는다."""
    path.write_text(text, "oem" if os.name == "nt" else "utf-8", newline="")
    path.chmod(0o755)


def fake_tool(folder, name, script):
    """파이썬 글 script 를 부르는 실행 파일. 진짜 도구처럼 UTF-8 로 적는다."""
    call = f'"{sys.executable}" -X utf8 -B "{script}"'
    path = folder / (f"{name}.cmd" if os.name == "nt" else name)
    text = f"@{call} %*\r\n" if os.name == "nt" else f'#!/bin/sh\nexec {call} "$@"\n'
    write_tool(path, text)
    return str(path)


def fake_blender(folder):
    return fake_tool(folder, "blender", HERE / "test_fake_blender.py")


def headless(folder, text="#!/bin/sh\necho 152\n"):
    """이름만 chrome-headless-shell 인 것. 판만 답한다."""
    path = folder / "chrome-headless-shell"
    path.write_text(text)
    path.chmod(0o755)
    return str(path)


def fake_hyper(folder, name="hyperframes", **cells):
    """가짜 HyperFrames. cells 는 이 도구에만 주는 test_fake_hyper 의 환경 변수."""
    cells = {"EMG_FAKE_BROWSER": headless(folder), **cells}
    script = folder / f"{name}.py"
    script.write_text(
        f"import os, runpy\nos.environ.update({cells!r})\n"
        f"runpy.run_path({str(HERE / 'test_fake_hyper.py')!r}, run_name='__main__')\n",
        "utf-8",
    )
    return fake_tool(folder, name, script)


def path_without(*names):
    """names 라는 실행 파일이 든 폴더를 뺀 PATH."""
    ends = ("", ".exe", ".cmd")
    return os.pathsep.join(
        folder
        for folder in os.environ["PATH"].split(os.pathsep)
        if not any(
            os.path.isfile(os.path.join(folder, n + e)) for n in names for e in ends
        )
    )


# 시험이 문(gate)을 열어 줄 때까지 pose 에서 나오지 않는 장면. ball 이 없으면 가짜 Blender 로도 돈다
WAITING = """import pathlib
import time


def build(p):
    if p["ball"]:
        from emg_blend import ball
        ball(1)


def pose(s, t, p):
    gate = pathlib.Path(p["gate"])
    (gate / "inside").touch()
    while not (gate / "open").exists():
        time.sleep(.05)
"""
ENDLESS = """def build(p):
    if p["ball"]:
        from emg_blend import ball
        ball(1)


def pose(s, t, p):
    while True:
        t += 1
"""
# 판과 쓸 수 있는지는 답하지만 일을 맡기면 끝나지 않는 도구
SILENT = """import sys, time
for flag, answer in (("--version", "0.8.216"), ("-version", "ffmpeg version 9.1"), ("-h", "yuva420p")):
    if flag in sys.argv:
        print(answer)
        sys.exit()
time.sleep(600)
"""
# 도는 것처럼 보이지만 판을 답하지 못하는 도구
MUTE = """import sys
print("yuva420p" if "-h" in sys.argv else "")
"""


@contextlib.contextmanager
def hangup(how):
    """SIGHUP 을 받는 법을 잠시 바꾼다. 무시하는 것은 그동안 띄운 프로세스에도 이어진다."""
    before = signal.signal(signal.SIGHUP, how)
    try:
        yield
    finally:
        signal.signal(signal.SIGHUP, before)


class Cutting:
    """build 를 도중에 끊는 일. 가짜 Blender 와 진짜 Blender 의 묶음이 함께 쓴다."""

    REAL = True

    def with_fake_blender(self):
        """이 시험 동안 Blender 를 가짜로 바꾼다."""
        self.tmp = temp_folder(self)
        self.log = self.tmp / "blender.log"
        self.log.touch()
        self.enterContext(
            env(EMG_BLENDER=fake_blender(self.tmp), EMG_FAKE_LOG=str(self.log))
        )

    def project(self, scene, **params):
        """화면이 없는 작은 프로젝트."""
        root = pathlib.Path(tempfile.mkdtemp(prefix="cut ", dir=self.tmp))
        (root / "scene.py").write_text(scene, "utf-8")
        params = {"ball": self.REAL, "pose": True, "gate": str(root / "out"), **params}
        cfg = {
            "size": [96, 60],
            "fps": 4,
            "length": 0.5,
            "stillScale": 1,
            "samples": {"motion": 1, "still": 1},
            "alt": "시험",
            "params": params,
        }
        (root / "project.json").write_text(json.dumps(cfg), "utf-8")
        (root / "out").mkdir()
        return root

    @contextlib.contextmanager
    def building(self, root, ready, **options):
        """build 를 띄우고 ready 가 참이 되면 (프로세스, 그 아래의 PID 들)을 준다. 나갈 때 모두 끝낸다."""
        said, mine = self.tmp / f"{root.name}.txt", {}
        with open(said, "wb") as out, subprocess.Popen(
            command("build", root),
            stdout=out,
            stderr=subprocess.STDOUT,
            env={**os.environ, "PYTHONIOENCODING": "utf-8"},
            **hidden(),
            **options,
        ) as p:
            try:
                wait_until(
                    lambda: ready() or p.poll() is not None, "Blender 가 뜨지 않음"
                )
                self.assertIsNone(p.poll(), said.read_text("utf-8"))
                mine = below(p.pid)
                self.assertTrue(mine)
                yield p, mine
            finally:
                kill_tree(p)
                for pid in still_there(mine):
                    with contextlib.suppress(OSError):
                        os.kill(pid, signal.SIGTERM if os.name == "nt" else 9)

    def check_signals(self):
        if os.name == "nt":
            self.skipTest(OTHER_OS + "Windows 에는 SIGTERM 이 없음")
        for number in (signal.SIGTERM, signal.SIGHUP):
            root = self.project(WAITING)
            ready = root / "out/inside"
            with self.subTest(number), hangup(signal.SIG_DFL), self.building(
                root, ready.exists
            ) as (p, mine):
                p.send_signal(number)
                self.assertEqual(still_there(mine, 5), {})
                self.assertEqual(p.wait(30), 1)
                text = (self.tmp / f"{root.name}.txt").read_text("utf-8")
                self.assertIn("멈춤(1): 멈춤 신호를 받음", text)
                self.assertNotIn("Traceback", text)
                self.assertEqual(list((root / "cache").glob("work-*")), [])

    def check_forced(self):
        """도구만 강제로 끝나도, 남은 Blender 가 사라질 때까지 둘째는 그리지 않는다."""
        root = self.project(WAITING)
        ready = root / "out/inside"
        with self.building(root, ready.exists) as (p, mine):
            p.kill()
            p.wait()
            before = emg._tree(root / "cache")
            with env(EMG_STALL="30"):  # 함께 그리게 되면 20분을 기다리지 않고 실패한다
                code, text = inside("build", root)
            self.assertEqual(code, 1, text)
            self.assertIn("앞 실행의 Blender 가 아직 끝나지 않음", text)
            self.assertEqual(still_there(mine), mine)
            self.assertEqual(emg._tree(root / "cache"), before)
            (root / "out/open").touch()
            self.assertEqual(still_there(mine, 60), {})
        code, text = inside("build", root)
        self.assertEqual(code, 0, text)

    def check_endless(self):
        root = self.project(ENDLESS)
        with env(EMG_STALL="20" if self.REAL else "2"):
            code, text = inside("build", root)
        self.assertEqual(code, 1, text)
        self.assertRegex(text, r"scene\.py (8|9)줄에서 \d+초 동안 끝나지 않아")
        self.assertIn("EMG_STALL", text)
        with emg.lock(root / "cache"):
            self.assertEqual(list((root / "cache").glob("work-*")), [])


def need_ffmpeg():
    tool = emg.find_tools()["ffmpeg"]
    if not tool or not emg.has_alpha(tool):
        raise unittest.SkipTest(NO_TOOL + "ffmpeg(libvpx-vp9 의 yuva420p)")


class Fake(Cutting, unittest.TestCase):
    """실행을 도중에 끊는다. Blender 는 가짜이고 화면은 없어서 ffmpeg 만 있으면 된다."""

    REAL = False
    setUpClass, setUp = staticmethod(need_ffmpeg), Cutting.with_fake_blender

    def logged(self, word, count=1):
        return lambda: self.log.read_text("utf-8").split("\n").count(word) >= count

    def test_signals(self):
        """emg: SIGTERM 뒤 자식이 없음"""
        self.check_signals()

    def test_forced_end(self):
        """emg: 강제로 끝난 뒤 남은 블렌더와 함께 그리지 않음"""
        self.check_forced()

    def test_endless_pose(self):
        """emg: 끝나지 않는 pose 를 줄 번호와 함께 끊음"""
        self.check_endless()

    def test_signal_during_doctor(self):
        """도구 하나를 살피다 신호를 받으면 다음 도구로 넘어가지 않고 끝난다."""
        if os.name == "nt":
            self.skipTest(OTHER_OS + "Windows 에는 SIGTERM 이 없음")
        silent = self.tmp / "silent.py"
        silent.write_text("import time; time.sleep(600)", "utf-8")
        tool = fake_tool(self.tmp, "silent", silent)
        with env(EMG_BLENDER=tool, EMG_HYPERFRAMES=tool):
            p = subprocess.Popen(command("doctor"), stderr=subprocess.PIPE)
            self.addCleanup(p.stderr.close)
            self.addCleanup(kill_tree, p)
            wait_until(lambda: below(p.pid), "도구를 부르지 않음")
            p.send_signal(signal.SIGTERM)
            self.assertEqual(p.wait(30), 1)

    def test_group_end(self):
        """emg: timeout 으로 끊어도 블렌더가 남지 않음

        timeout 은 자식에게, 이어 묶음 전체에 신호를 보낸다. Blender 를 새 세션으로 띄우면 여기서 남는다.
        """
        if os.name == "nt":
            self.skipTest(OTHER_OS + "Windows 에는 프로세스 묶음의 신호가 없음")
        for number in (signal.SIGTERM, signal.SIGKILL):
            root = self.project(WAITING)
            ready = (root / "out/inside").exists
            with self.subTest(number):
                with self.building(root, ready, start_new_session=True) as (p, mine):
                    p.send_signal(number)
                    os.killpg(p.pid, number)
                    self.assertEqual(still_there(mine, 5), {})

    def test_ignored_signal(self):
        """nohup 으로 띄운 build 는 터미널이 닫혀도 끝까지 간다."""
        if os.name == "nt":
            self.skipTest(OTHER_OS + "Windows 에는 SIGHUP 이 없음")
        root = self.project(WAITING)
        with hangup(signal.SIG_IGN):
            with self.building(root, (root / "out/inside").exists) as (p, _):
                p.send_signal(signal.SIGHUP)
                (root / "out/open").touch()
                self.assertEqual(p.wait(90), 0)

    def late(self, root, name):
        """잠금을 얻기 전에 멈춘 Blender 를 하나 남긴다. (그 PID, 문을 여는 폴더)."""
        gate = self.tmp / name
        gate.mkdir()
        with env(EMG_FAKE_GATE=str(gate)):
            p = subprocess.Popen(
                command("build", root),
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                **hidden(),
            )
        self.addCleanup(kill_tree, p)
        wait_until(self.logged("start"), "Blender 가 뜨지 않음")
        mine = below(p.pid)
        self.addCleanup((gate / "start").touch)  # 시험이 실패해도 남지 않게 문을 연다
        self.addCleanup((gate / "go").touch)
        p.kill()
        p.wait()
        return mine, gate

    def test_late_blender(self):
        """emg: 늦게 뜬 블렌더는 그리지 않음"""
        for first_wins in (False, True):
            root = self.project(WAITING, pose=False)
            self.log.write_text("", "utf-8")
            with self.subTest(first_wins=first_wins):
                mine, late = self.late(root, f"late{first_wins}")
                gate = self.tmp / f"gate{first_wins}"
                gate.mkdir()

                def made(cache=root / "cache"):
                    """캐시에 남은 것. 도구가 제 일을 마치면 지우는 작업 폴더는 뺀다."""
                    return [x for x in emg._tree(cache) if not x[0].startswith("work-")]

                if not first_wins:
                    (gate / "start").touch()
                ready = self.logged(*(("start", 2) if first_wins else ("lock",)))
                with env(EMG_FAKE_GATE=str(gate)):
                    with self.building(root, ready) as (p, _):
                        before = made()
                        (late / "start").touch()
                        if first_wins:
                            wait_until(
                                self.logged("lock"), "앞 Blender 가 잠금을 얻지 못함"
                            )
                            (gate / "start").touch()
                            self.assertEqual(p.wait(90), 1)
                            said = self.tmp / f"{root.name}.txt"
                            self.assertIn(emg.STILL_RENDERING, said.read_text("utf-8"))
                            (late / "go").touch()
                        self.assertEqual(still_there(mine, 60), {})
                        self.assertTrue(self.logged("busy")())
                        self.assertEqual(made(), before)
                        (gate / "go").touch()
                        self.assertEqual(p.wait(90), int(first_wins))
                self.assertEqual(self.logged("render all")(), not first_wins)
                self.assertEqual("layers" in str(made()), not first_wins)

    def test_silent_tools(self):
        """emg: 답하지 않는 HyperFrames 와 ffmpeg"""
        script = self.tmp / "silent.py"
        script.write_text(SILENT, "utf-8")
        tools = {
            "FFMPEG": fake_tool(self.tmp, "silent", script),
            "HYPERFRAMES": fake_hyper(self.tmp, "silent-hyper", EMG_FAKE_HANG="1"),
        }
        page = self.tmp / "page"
        start(page)  # HTML 화면이 있는 예제
        flat = self.project(WAITING, pose=False)
        for name, root, command_ in (
            ("HYPERFRAMES", page, "draft"),
            ("HYPERFRAMES", page, "build"),
            ("FFMPEG", flat, "build"),
        ):
            with self.subTest(name, command=command_):
                with env(EMG_TOOL_LIMIT="2", **{f"EMG_{name}": tools[name]}):
                    code, text = inside(command_, root)
                self.assertEqual(code, 1, text)
                self.assertIn("2초 안에 끝나지 않아", text)
                self.assertIn("EMG_TOOL_LIMIT", text)
                left = [c for c in commands() if str(self.tmp / "silent") in c]
                self.assertEqual(left, [])
                with emg.lock(root / "cache"):
                    self.assertEqual(list((root / "cache").glob("work-*")), [])

    def test_progress_while_composing(self):
        root, said = self.project(WAITING, pose=False), io.StringIO()
        with mock.patch.object(emg, "TICK", -1), contextlib.redirect_stdout(said):
            self.assertEqual(emg.build(root, False, False, 1), 0)
        self.assertEqual(
            re.findall(r"^합성 (\d)/(\d)장", said.getvalue(), re.M),
            [("0", "5"), ("1", "5"), ("2", "5")],
        )


class Result(Cutting, unittest.TestCase):
    """캐시와 결과. Blender 는 가짜이고 화면은 없어서 ffmpeg 만 있으면 된다."""

    REAL = False
    setUpClass, setUp = staticmethod(need_ffmpeg), Cutting.with_fake_blender

    def small(self, **params):
        """끊지 않고 끝까지 만드는 프로젝트."""
        return self.project(WAITING, pose=False, **params)

    def paint(self, root, **cells):
        path = root / "project.json"
        cfg = json.loads(path.read_text("utf-8"))
        cfg["params"].update(cells.pop("params", {}))
        path.write_text(json.dumps({**cfg, **cells}), "utf-8")

    def built(self, root, code=0):
        got, text = inside("build", root)
        self.assertEqual(got, code, text)
        self.assertNotIn("Traceback", text)
        return text

    def ball(self, root):
        """가운데 장의 공. (한가운데의 색, 가운데의 가로 자리)."""
        a = pixels(root / "cache/middle.png")
        x = np.nonzero(a[30, :, 3] > 200)[0].mean()
        return a[30, round(x), :3], x

    def test_middle_picture(self):
        """emg: 가운데 장이 늘 지금 영상의 것"""
        root, middle = self.small(), "cache/middle.png"
        for color, strong in (("#ff0000", 0), ("#0000ff", 2)):
            self.paint(root, length=1.2, params={"ball": color})
            self.built(root)
            rgb, x = self.ball(root)
            self.assertGreater(rgb[strong], 180)
            self.assertLess(max(np.delete(rgb, strong)), 80)
            # 6장 가운데 셋째. 처음 장의 공은 38, 끝 장의 공은 19 에 있다
            self.assertAlmostEqual(x, 27.7, delta=1.5)
        good = (root / middle).read_bytes()
        for spoil in (lambda p: p.unlink(), lambda p: p.write_bytes(b"old")):
            spoil(root / middle)
            self.assertIn("그대로", self.built(root))
            self.assertEqual((root / middle).read_bytes(), good)
        film = root / "out/film.webm"
        film.write_bytes(film.read_bytes() + b"\0")  # 다른 영상
        code, text = inside("draft", root)
        self.assertEqual(code, 0, text)
        self.assertFalse((root / middle).exists())
        self.built(root)
        self.assertEqual((root / middle).read_bytes(), good)

    def test_middle_failure(self):
        """가운데 장을 풀지 못하면 1 이고 앞서 만든 결과는 그대로다."""
        root = self.small()
        self.built(root)
        before = hashes(root / "out")
        self.paint(root, params={"ball": "#00ff00"})
        with env(EMG_FFMPEG=self.wrapped("if '-update' in sys.argv: sys.exit(0)")):
            self.assertIn("장을 풀지 못했습니다", self.built(root, 1))
        self.assertEqual(before, hashes(root / "out"))

    def wrapped(self, first):
        """진짜 ffmpeg 를 부르기 전에 first 를 하는 껍데기."""
        script = self.tmp / "wrapped.py"
        call = [emg.find_tools()["ffmpeg"]]
        script.write_text(
            f"import subprocess, sys\n{first}\n"
            f"sys.exit(subprocess.call({call!r} + sys.argv[1:]))\n",
            "utf-8",
        )
        return fake_tool(self.tmp, "wrapped", script)

    def other_sum(self, png):
        """화소를 적은 덩이의 검사값만 틀린 PNG. 풀리기는 하고 verify 만 알아낸다."""
        at = png.index(b"IDAT")
        end = at + 4 + int.from_bytes(png[at - 4 : at], "big")
        png = png[:end] + bytes([png[end] ^ 1]) + png[end + 1 :]
        with Image.open(io.BytesIO(png)) as image:
            image.convert("RGBA")
        return png

    def test_cut_layer(self):
        """emg: 잘린 층은 그 장만 다시 그림"""
        root = self.small()
        self.built(root)
        plan = json.loads((root / "cache/plan.json").read_text("utf-8"))
        path = root / f"cache/layers/{plan['shots']['f0001']['layers']['hero']}.png"
        whole = path.read_bytes()
        path.write_bytes(whole[: len(whole) // 2])
        with env(EMG_BLENDER=str(self.tmp / "none")):
            self.built(root, 3)
        self.assertIn("층 hero: 새 장 1,", inside("build", root, "--plan")[1])
        self.built(root)
        report = json.loads((root / "out/report.json").read_text("utf-8"))
        # 결과가 같아 보고서는 그대로다. 다시 그린 것은 파일로 본다
        self.assertEqual(path.read_bytes(), whole)
        self.assertTrue(report["film"]["bytes"])
        # 크기가 같게 깨진 것은 합성할 때 알아내고, 그 파일을 말한다
        self.paint(root, shadow={"floor": 0.1})
        for spoiled in (whole[:-60] + bytes(60), self.other_sum(whole)):
            path.write_bytes(spoiled)
            text = self.built(root, 1)
            self.assertIn(path.name, text)
            self.assertNotIn("프로그램", text)
        path.unlink()
        self.assertIn("끝남", self.built(root))
        report = json.loads((root / "out/report.json").read_text("utf-8"))
        self.assertEqual(sum(r["new"] for r in report["layers"].values()), 1)

    def test_check_is_left(self):
        """emg: 결과가 바뀐 build 만 확인이 남았다는 줄로 끝남"""
        root = self.small()
        self.assertNotIn(emg.CHECK_LEFT, inside("build", root, "--plan")[1])
        self.assertEqual(self.built(root).splitlines()[-1], emg.CHECK_LEFT)
        self.assertNotIn(emg.CHECK_LEFT, self.built(root))
        (root / "out/player.js").write_text("", "utf-8")
        text = self.built(root)
        self.assertIn("바꾼 파일: player.js", text)
        self.assertEqual(text.splitlines()[-1], emg.CHECK_LEFT)
        self.assertIn("report --verdict", emg.CHECK_LEFT)

    def test_lines_for_the_report(self):
        """emg: 보고에 옮길 줄이 build 마다 다 있고, 대체 글만 고쳐도 앞서 그린 장 수가 남음"""

        def lines(text):
            """보고에 옮길 줄. 이름마다 내용."""
            rows = text.split("보고에 옮길 줄", 1)[1].splitlines()[1:]
            rows = itertools.takewhile(lambda n: n.startswith("- "), rows)
            return dict(n[2:].split(": ", 1) for n in rows)

        root = self.small()
        self.paint(root, stillScale=1.5)
        first = lines(self.built(root))
        self.assertRegex(first.pop("확인 판정"), r"^비어 있음\. 결과 [0-9a-f]{8} 를 본 판정이 필요함$")
        size = (root / "out/film.webm").stat().st_size
        self.assertEqual(first["결과 폴더"], str((root / "out").resolve()))
        self.assertEqual(
            first["영상"],
            f"{size}바이트, 0.5초(3장), 96x60. 첫 그림과 끝 그림은 144x90",
        )
        drawn = first.pop("이번 build 에서 새로 그린 장")
        self.assertRegex(drawn, r"^입체 층 [1-9]\d*장, 정지 그림 \d+장\. 다시 쓴 장: 입체 층 \d+장, ")
        self.assertEqual(first["알림"], "없음")
        secs = json.loads((root / "out/report.json").read_text("utf-8"))["secs"]
        took = first.pop("이번 build 에 걸린 시간")
        whole = re.fullmatch(r"([\d.]+)초\(화면 [\d.]+초, 입체 층 [\d.]+초, 합성 [\d.]+초, 영상 [\d.]+초\)", took)
        self.assertAlmostEqual(float(whole[1]), sum(secs.values()), places=1)
        kept = {
            **first,
            "지금 영상을 만든 build 에서 새로 그린 장": drawn,
            "지금 영상을 만든 build 에 걸린 시간": took,
        }
        self.assertEqual(len(kept), len(first) + 2)
        self.paint(root, alt="다른 글")
        for word in ("바꾼 파일: index.html", "바뀐 것이 없어"):  # 다시 돌려도 같은 줄이 나온다
            text = self.built(root)
            self.assertIn(word, text)
            again = lines(text)
            self.assertRegex(again.pop("확인 판정"), "^비어 있음")
            now = again.pop("이번 build 에서 새로 그린 장")
            self.assertRegex(now, r"^입체 층 0장, 정지 그림 0장\. ")
            now = again.pop("이번 build 에 걸린 시간")
            self.assertRegex(now, r"^[\d.]+초\(화면 [\d.]+초, 입체 층 [\d.]+초\)$")
            self.assertEqual(again, kept)

    def test_number_is_filled_in(self):
        """emg: 결과 번호는 build 가 report.json 과 확인 에이전트에게 줄 글에 채우고, 번호 없는 판정은 새로 받게 함"""
        root = self.small()

        def told():
            """build 가 낸 번호. 에이전트가 읽는 두 자리와 같아야 한다."""
            number = re.search(r"결과 (\w{8}) 를 본", self.built(root))[1]
            report = json.loads((root / "out/report.json").read_text("utf-8"))
            self.assertEqual((next(iter(report)), report["number"]), ("number", number))
            form = (root / "cache/check.md").read_text("utf-8")
            self.assertIn(f"\nAPPROVE, 결과 {number}, 재생 확인 <네 자리>, 대체 확인 <네 자리>, 못 본 항목: ", form)
            for word in ("<폴더>", "<확인 폴더>", "<S>", "<결과 번호>", "<앞의 승인>", "```"):
                self.assertNotIn(word, form)
            place = root.resolve().as_posix()
            room = json.loads((root / "cache/check-dir.json").read_text("utf-8"))["dir"]
            room = pathlib.Path(room).as_posix()
            self.assertIn(f'serve.mjs" "{place}/out" --state "{room}/play.json"', form)
            self.assertIn(f'serve.mjs" "{room}/no-film" --state "{room}/still.json"', form)
            self.assertTrue(pathlib.Path(re.search(r'node "(.+?serve\.mjs)"', form)[1]).is_file())
            return number, report["output"]

        first, output = told()
        self.paint(root, alt="다른 글")
        second, same = told()
        self.assertNotEqual(first, second)
        self.assertEqual(output, same)
        rest = "못 본 항목: 없음, 서버: 띄움 1 끔 1"
        for given in (f"APPROVE, 결과 {output}, {rest}", f"APPROVE, {rest}"):
            code, text = inside("report", root, "--verdict", given)
            head = text.splitlines()[0]
            self.assertEqual(code, 1)
            self.assertIn("결과 번호가 없음. 채워 넣지 말고 새 에이전트", head)
            self.assertNotIn(second, head)

    @staticmethod
    def said(word, of, unseen="없음", servers="띄움 2 끔 2", codes=None):
        """확인 에이전트의 마지막 줄."""
        play, still = codes or [emg._seen_code(of, k) for k in ("play", "still")]
        return f"{word}, 결과 {of}, 재생 확인 {play}, 대체 확인 {still}, 못 본 항목: {unseen}, 서버: {servers}"

    def test_unseen_pictures(self):
        """emg: 그림 속의 확인 번호가 없거나 다르면 못 본 항목이 없다는 승인을 받지 않고, 맞는 번호를 말하지 않음"""
        root = self.small()
        of = re.search(r"비어 있음\. 결과 (\w{8}) ", self.built(root))[1]
        play, still = (emg._seen_code(of, k) for k in ("play", "still"))
        # 2026-12-28 세션: 대체 그림을 "해당 없음" 이라 하고도 못 본 항목이 없다고 함
        for line, lost in (
            (f"APPROVE, 결과 {of}, 못 본 항목: 없음, 서버: 띄움 1 끔 1", "재생, 대체"),
            (self.said("APPROVE", of, codes=(play, "없음")), "대체"),
            (self.said("APPROVE", of, codes=(play, play)), "대체"),
            (self.said("APPROVE", of, codes=(still, still)), "재생"),
        ):
            with self.subTest(line):
                code, text = inside("report", root, "--verdict", line)
                head = text.splitlines()[0]
                self.assertEqual(code, 1)
                self.assertIn(f"미완료: 못 본 항목이 없다면서 {lost} 확인 번호가 없거나 다름", head)
                self.assertFalse({play, still} & set(re.findall(r"\d+", head)))
        line = self.said("APPROVE", of, "3. 재생", codes=("없음", still))
        for want in (1, 0):  # 한 번 더 받게 하고, 그래도 남으면 그대로 보고한다
            code, text = inside("report", root, "--verdict", line)
            self.assertEqual(code, want)
            self.assertIn("못 본 항목이 있어 완료는 아님", text.splitlines()[0])
            told = [emg.ASK["unseen"][1]] if want else [emg.ASK["unseen"][2], emg.COPY]
            self.assertEqual(text.splitlines()[-len(told) :], told)

    def test_unseen_names(self):
        """emg: 못 본 항목에 정해진 이름이 아닌 것이 있으면 완료로 받지 않고, 묻지 말고 다시 받게 하며, 그 횟수에 끝이 있음"""
        root = self.small()
        of = re.search(r"비어 있음\. 결과 (\w{8}) ", self.built(root))[1]
        # 2026-12-28 Rocky 8 세션의 두 줄. 네 항목을 다 보고도 report.json 의 알파를 다시 재지 않은 것을 못 본 것으로 셈
        again = "알파 최솟값 직접 재측정"
        over = "투명 바탕 합성의 직접 판정(알파 수치는 report.json 으로만 확인)"
        for turn, unseen in enumerate((again, over, again)):
            code, text = inside("report", root, "--verdict", self.said("APPROVE", of, unseen))
            head = text.splitlines()[0]
            told = [emg.ASK["names"][1]] if turn < 2 else [emg.ASK["names"][2], emg.COPY]
            self.assertEqual(code, 1)
            self.assertIn(f"미완료: 못 본 항목에 정해진 이름이 아닌 것이 있음({unseen.split('(')[0]})", head)
            self.assertEqual(text.splitlines()[-len(told) :], told)
        code, text = inside("report", root, "--verdict", self.said("APPROVE", of))
        self.assertEqual((code, text.splitlines()[0]), (0, "editable-motion-graphic 완료"))
        self.paint(root, alt="다른 글")
        of = re.search(r"비어 있음\. 결과 (\w{8}) ", self.built(root))[1]
        text = inside("report", root, "--verdict", self.said("APPROVE", of, again))[1]
        self.assertEqual(text.splitlines()[-1], emg.ASK["names"][1], "새 결과는 처음부터 셈")

    def test_unseen_field(self):
        """emg: 못 본 항목 칸을 읽는 법. 없음 뒤에 붙은 것과 빠진 칸도 다 봤다는 말로 세지 않음"""
        for field, want in (
            ("못 본 항목: 없음, 서버: 띄움 2 끔 2", ([], [])),
            ("못 본 항목: 없음", ([], [])),
            ("못 본 항목: 3. 재생(서버가 안 뜸, 두 번), 대체, 서버: 띄움 0 끔 0", (["재생", "대체 그림"], [])),
            ("못 본 항목: 영상 가운데 장, 첫 그림과 끝 그림", (["가운데 장", "첫 그림과 끝 그림"], [])),
            ("못 본 항목: 없음, 재생, 서버: 띄움 2 끔 2", (["재생"], [])),
            ("못 본 항목: 재생, ALPHA_MODE 태그, 서버: 띄움 2 끔 2", (["재생"], ["ALPHA_MODE 태그"])),
            ("못 본 항목: 재생\nAPPROVE, 못 본 항목: 없음, 서버: 띄움 2 끔 2", (["재생"], [])),
            ("못 본 항목: , 서버: 띄움 2 끔 2", ([], ["빈 칸"])),
            ("서버: 띄움 2 끔 2", ([], ["못 본 항목 칸이 없음"])),
        ):
            with self.subTest(field):
                self.assertEqual(emg._unseen(field), want)
        form = documents()["check.md"]
        names = ", ".join(dict.fromkeys(emg.ITEMS.values()))
        self.assertIn(f"못 본 항목에는 이 네 이름만 쓴다: {names}. ", form)
        for number, name in enumerate(("첫 그림과 끝 그림", "영상 가운데 장", "재생", "대체 그림"), 1):
            self.assertRegex(form, rf"\n{number}\. {name}[(:]")
        self.assertIn("알파와 크기는 본 것", form)

    def test_check_folder(self):
        """emg: 확인 폴더는 build 가 TMPDIR 안에 만들고, 다음 build 와 완료 보고가 지움. 남의 폴더는 지우지 않음"""
        # 2026-12-28 세션: 에이전트가 /tmp 를 직접 골라 macOS 의 샌드박스에 막힘
        root = self.small()
        place = root.parent / "임시 자리"
        place.mkdir()
        mark = root / "cache/check-dir.json"

        def room():
            text = self.built(root)
            number = re.search(r"비어 있음\. 결과 (\w{8}) ", text)[1]
            folder = pathlib.Path(json.loads(mark.read_text("utf-8"))["dir"])
            self.assertEqual(folder.parent, place.resolve())
            return folder, number

        with mock.patch.dict(os.environ, {"TMPDIR": str(place)}), mock.patch.object(tempfile, "tempdir", None):
            first, _ = room()
            names = sorted(p.name for p in (first / "no-film").iterdir())
            self.assertEqual(names, sorted([*emg.MEDIA[1:], *emg.PAGE_FILES, "report.json"]))
            second, number = room()
            self.assertEqual([p.name for p in place.iterdir()], [second.name])
            copied = json.loads((second / "no-film/report.json").read_text("utf-8"))
            self.assertEqual(copied["number"], number)
            codes = [emg._seen_code(number, k) for k in ("play", "still")]
            line = "APPROVE, 결과 {}, 재생 확인 {}, 대체 확인 {}, 못 본 항목: 없음, 서버: 띄움 2 끔 {}"
            self.assertEqual(inside("report", root, "--verdict", "REJECT")[0], 1)
            inside("report", root, "--verdict", line.format(number, *codes, 1))
            self.assertTrue(second.is_dir(), "새 에이전트가 다시 쓴다")
            code, text = inside("report", root, "--verdict", line.format(number, *codes, 2))
            self.assertEqual((code, second.exists()), (0, False), text)
            other = place / "emg-check-other"
            other.mkdir()
            for owner in (None, {"project": str(root.parent)}):
                if owner:
                    (other / mark.name).write_text(json.dumps(owner), "utf-8")
                mark.write_text(json.dumps({"dir": str(other)}), "utf-8")
                room()
                self.assertTrue(other.is_dir())

    def test_report_needs_a_verdict(self):
        """emg: 지금 결과를 본 APPROVE 를 받아야 보고가 완성되고, 글자를 고치면 앞 판정은 쓰지 못함"""
        root, said = self.small(), self.said

        def number():
            return re.search(r"비어 있음\. 결과 (\w{8}) ", self.built(root))[1]

        self.assertIn("build 를 다시 돌릴 것", inside("report", root)[1])
        first = number()
        for line, why in (
            ("", "판정을 받지 않음"),
            (f"보류(APPROVE, REJECT 미결정), 결과 {first}", "하나로 나오지 않음"),
            (said("REJECT", first), "REJECT 임"),
            (said("APPROVE", "00000000"), "앞의 결과를 본 판정"),
        ):
            with self.subTest(line):
                code, text = inside("report", root, "--verdict", line)
                self.assertEqual(code, 1)
                self.assertRegex(text, rf"^editable-motion-graphic 미완료: [^\n]*{why}")
                self.assertEqual(text.splitlines()[-1], emg.CHECK_LEFT)
        code, text = inside("report", root, "--verdict", said("APPROVE", first))
        self.assertEqual(code, 0)
        self.assertEqual(text.splitlines()[0], "editable-motion-graphic 완료")
        self.assertRegex(text, r"\n- 영상: \d+바이트, 0\.5초[^\n]*\n- 이번 build 에서 새로 그린 장: ")
        # 2026-12-28 Rocky 8 세션: 완료 뒤에 할 일이 적혀 있지 않아 줄을 골라 표현을 바꿔 답함
        self.assertEqual(text.splitlines()[-2:], ["- 확인 판정: " + said("APPROVE", first), emg.COPY])
        for line, want, why in (
            (said("APPROVE", first, "3. 재생"), 1, "못 본 항목이 있어 완료는 아님"),
            (said("APPROVE", first, servers="띄움 2 끔 1"), 0, "서버를 모두 껐는지"),
        ):
            code, text = inside("report", root, "--verdict", line)
            self.assertEqual(code, want)
            self.assertRegex(text, rf"^editable-motion-graphic 판정은 APPROVE\. [^\n]*{why}")
        self.assertEqual(number(), first)  # 바뀐 것이 없으면 앞 판정이 그대로 맞는다
        self.paint(root, alt="다른 글")
        self.assertNotEqual(number(), first)
        code, text = inside("report", root, "--verdict", said("APPROVE", first))
        self.assertEqual(code, 1)
        self.assertIn("앞의 결과를 본 판정", text)
        (root / "out/index.html").write_text("손으로 고침", "utf-8")
        self.assertEqual(inside("report", root)[0], 1)

    def test_check_values(self):
        """emg: 확인 에이전트에게 넘길 잰 값. 알파 없는 영상은 결과로 내지 않음"""
        root = self.small()
        self.paint(root, stillScale=1.5, params={"ball": "#ff0000"})
        text = self.built(root)
        report = json.loads((root / "out/report.json").read_text("utf-8"))
        clear, pixel, size = report["check"]
        self.assertRegex(clear, r"알파 최솟값 [0-8], 최댓값 2\d\d, ALPHA_MODE 1\. ")
        self.assertIn("yuv420p 로 보이는 것은 투명 VP9 의 정상 표시", pixel)
        self.assertIn("영상 96x60, first.webp 144x90, last.webp 144x90", size)
        self.assertIn("stillScale 1.5", size)
        self.assertEqual(text.splitlines()[-4:-1], report["check"])
        before = hashes(root / "out")
        self.paint(root, params={"ball": "#00ff00"})
        # 알파를 버리는 ffmpeg
        drop = "sys.argv = [a.replace('yuva420p', 'yuv420p') for a in sys.argv]"
        with env(EMG_FFMPEG=self.wrapped(f"if '-pass' in sys.argv: {drop}")):
            self.assertIn("배경이 투명하지 않습니다", self.built(root, 1))
        self.assertEqual(before, hashes(root / "out"))

    def test_plan_without_sizes(self):
        """층의 크기를 적지 않은 옛 계획은 처음 볼 때 채운다."""
        root = self.small()
        self.built(root)
        path = root / "cache/plan.json"
        plan = json.loads(path.read_text("utf-8"))
        self.assertEqual(plan["sizes"], emg._sizes(root / "cache/layers"))
        sizes = plan.pop("sizes")
        path.write_text(json.dumps(plan), "utf-8")
        self.assertIn("그대로", self.built(root))
        self.assertEqual(json.loads(path.read_text("utf-8"))["sizes"], sizes)

    def test_other_ffmpeg(self):
        """emg: ffmpeg 의 판이 바뀌면 다시 구움"""
        root = self.small()
        self.built(root)
        say = "if '-version' in sys.argv: print('ffmpeg version 0.1.2'); sys.exit()"
        with env(EMG_FFMPEG=self.wrapped(say)):
            text = self.built(root)
            self.assertIn("영상 만드는 중", text)
            self.assertIn("그대로", self.built(root))
        report = json.loads((root / "out/report.json").read_text("utf-8"))
        self.assertEqual(report["tools"]["ffmpeg"], "0.1.2")
        for name, now in comp.VERSIONS.items():
            self.assertEqual(report["tools"][name], now)


class Hyper(unittest.TestCase):
    """HyperFrames 와 그것이 쓰는 node, 브라우저, ffprobe 를 블렌더보다 먼저 봄. ffmpeg 만 진짜다."""

    setUpClass = staticmethod(need_ffmpeg)

    def setUp(self):
        self.tmp = temp_folder(self)
        self.logs = {n: self.tmp / f"{n}.log" for n in ("blender", "hyper")}
        for log in self.logs.values():
            log.touch()
        self.enterContext(
            env(
                EMG_BLENDER=fake_blender(self.tmp),
                EMG_FAKE_LOG=str(self.logs["blender"]),
                EMG_HYPERFRAMES=fake_hyper(self.tmp),
                EMG_FAKE_HYPER_LOG=str(self.logs["hyper"]),
            )
        )
        self.root = self.tmp / "p"
        start(self.root)
        self.edit(size=[96, 60], fps=4, length=0.5, samples={"motion": 1, "still": 1})

    def edit(self, **cells):
        path = self.root / "project.json"
        cfg = json.loads(path.read_text("utf-8"))
        path.write_text(json.dumps({**cfg, **cells}), "utf-8")

    def called(self, log="hyper"):
        """그 뒤로 불린 일. 블렌더는 낱말, HyperFrames 는 {args, env}. 읽고 비운다."""
        rows = self.logs[log].read_text("utf-8").splitlines()
        self.logs[log].write_text("", "utf-8")
        return rows if log == "blender" else [json.loads(r) for r in rows]

    def runs(self, code, *args):
        got, text = inside(*args)
        self.assertEqual(got, code, text)
        self.assertNotIn("Traceback", text)
        return text

    def refuses(self, word):
        """doctor, draft, build 가 모두 3 이고 word 를 말한다. 그리는 일은 하나도 부르지 않는다."""
        for args in (("doctor",), ("draft", self.root), ("build", self.root)):
            with self.subTest(word, command=args[0]):
                text = self.runs(3, *args)
                self.assertIn(word, text)
                drawn = {"check", "snapshot", "render"}
                self.assertFalse(drawn & {r["args"][0] for r in self.called()})
                asked = self.called("blender")
                self.assertEqual(asked, ["version"] if args == ("doctor",) else [])

    def test_full_chrome(self):
        """emg: 브라우저가 전체판이면 3, 스냅숏을 부르지 않음"""
        full = self.tmp / ("chrome.exe" if os.name == "nt" else "google-chrome")
        full.touch()
        with env(EMG_HYPERFRAMES=fake_hyper(self.tmp, "a", EMG_FAKE_BROWSER=str(full))):
            self.refuses(f"전체판 Chrome 은 쓰지 않음: {full}")
        with env(EMG_HYPERFRAMES=fake_hyper(self.tmp, "b", EMG_FAKE_BROWSER="")):
            self.refuses("hyperframes browser ensure")
            text = self.runs(3, "draft", self.root)
            self.assertIn("ECONNREFUSED 127.0.0.1:9", text)
            for word in ("google-chrome", "Any Chrome", "already-installed"):
                self.assertNotIn(word, text)  # HyperFrames 는 전체판을 쓰라고 한다
            with env(HYPERFRAMES_BROWSER_PATH="/none"):
                self.assertIn(
                    "환경변수 HYPERFRAMES_BROWSER_PATH=/none 를 고치거나 뺌",
                    self.runs(3, "draft", self.root),
                )

    def test_browser_without_its_libraries(self):
        """브라우저가 뜨지 못하는 것은 화면의 잘못이 아니다. 3 과 빠진 라이브러리의 이름."""
        if not sys.platform.startswith("linux"):
            self.skipTest(OTHER_OS + "배포판 꾸러미가 빠지는 것은 Linux 뿐임")
        said = "error while loading shared libraries: libnspr4.so: cannot open"
        headless(self.tmp, f"#!/bin/sh\necho '{said}' >&2\nexit 127\n")
        self.refuses("libnspr4.so")

    def test_ffprobe(self):
        """emg: ffprobe 가 없으면 블렌더 전에 3"""
        home = self.tmp / "ff"
        home.mkdir()
        script = home / "ffmpeg.py"
        real = emg.find_tools()["ffmpeg"]
        script.write_text(
            f"import subprocess, sys\nsys.exit(subprocess.call([{real!r}] + sys.argv[1:]))\n",
            "utf-8",
        )
        with env(
            EMG_FFMPEG=fake_tool(home, "ffmpeg", script),
            EMG_FFPROBE="",
            PATH=path_without("ffprobe"),
        ):
            self.refuses("ffprobe: 찾지 못함")
            answer = home / "ffprobe.py"
            answer.write_text(MUTE, "utf-8")
            beside = fake_tool(home, "ffprobe", answer)
            self.refuses("ffprobe: 판을 읽지 못함")
            answer.write_text("print('ffprobe version 9.1')", "utf-8")
            self.assertEqual(emg.find_tools()["ffprobe"], beside)
            for args in (("doctor",), ("draft", self.root), ("build", self.root)):
                self.runs(0, *args)

    def test_blocked_by_macos(self):
        """macOS 가 격리 표시 때문에 끝낸 ffmpeg 이면 푸는 법을, 뜨지 않는 도구이면 그 자리를 말한다."""
        self.assertIn(
            'xattr -d com.apple.quarantine "/a/ffmpeg"',
            emg_tools.blocked(-9, "/a/ffmpeg", "darwin"),
        )
        for code, system in ((-9, "linux"), (1, "darwin"), (0, "darwin")):
            self.assertEqual(emg_tools.blocked(code, "/a/ffmpeg", system), "")
        lost = str(self.tmp / "ffmpeg.exe")
        pathlib.Path(lost).write_text("프로그램이 아님", "utf-8")
        with self.assertRaises(emg.Stop) as got:
            emg.version("ffmpeg", lost)
        self.assertEqual(got.exception.code, 3)
        self.assertIn(lost, got.exception.message)

    def test_node_versions(self):
        """emg: 받아 주는 Node 의 목록"""
        both = ("22.21.0", "22.24.0", "24.13.1", "24.19.0", "26.13.0")
        neither = ("18.20.4", "22.20.0", "23.11.1", "24.4.1", "25.3.0", "25.9.0")
        neither += ("26.12.1", "27.0.0", "26.13.0-nightly2026", "x")
        rows = [(v, True, True) for v in both] + [(v, False, False) for v in neither]
        rows += [("24.5.0", True, False), ("24.13.0", True, False)]
        for version, others, windows in rows:
            with self.subTest(version):
                got = [not emg_tools.node_problem("v" + version, w) for w in (0, 1)]
                self.assertEqual(got, [others, windows])
        said = emg_tools.node_problem("v23.11.1", False)
        for low in ("22.21.0", "24.5.0", "26.13.0", "motion-graphic-setup"):
            self.assertIn(low, said)
        self.assertIn("24.13.1", emg_tools.node_problem("v24.13.0", True))

    def test_blocked_node(self):
        """emg: 막힌 Node 에서 HyperFrames 의 코드가 돌지 않음"""
        tool = fake_hyper(self.tmp, "old", EMG_FAKE_NODE="v24.4.1")
        with env(EMG_HYPERFRAMES=tool):
            for args in (("doctor",), ("draft", self.root), ("build", self.root)):
                with self.subTest(args[0]):
                    text = self.runs(3, *args)
                    self.assertIn("지금은 v24.4.1", text)
                    self.assertEqual(self.called(), [])

    def test_real_node(self):
        """진짜 node 도 HyperFrames 의 코드보다 먼저 판을 적고 끝난다. 공백, 한글, 따옴표가 든 임시 폴더에서도."""
        node = shutil.which("node")
        if not node:
            self.skipTest(NO_TOOL + "node")
        home = self.tmp / ("내 폴더" if os.name == "nt" else '내 "폴더\\')
        home.mkdir()
        trace, script = self.tmp / "trace", self.tmp / "hyper.mjs"
        script.write_text(
            'import { appendFileSync } from "node:fs";\n'
            f"appendFileSync({json.dumps(str(trace))}, 'x');\n"
            "console.log('0.8.216');\n",
            "utf-8",
        )
        call = f'"{node}" "{script}"' if os.name == "nt" else None
        tool = self.tmp / ("real.cmd" if os.name == "nt" else "real")
        quoted = " ".join(shlex.quote(x) for x in (node, str(script)))
        write_tool(
            tool, f"@{call} %*\r\n" if call else f'#!/bin/sh\nexec {quoted} "$@"\n'
        )
        want = subprocess.run([node, "-p", "process.version"], capture_output=True)
        want = want.stdout.decode().strip()
        tools = {"hyperframes": str(tool)}
        with mock.patch.object(tempfile, "tempdir", str(home)):
            with env(NODE_OPTIONS="--max-old-space-size=512"):
                with mock.patch.object(emg_tools, "node_problem", return_value=""):
                    version, path = emg_tools.ask_node(tools, emg._ask)
                    self.assertEqual("v" + version, want)
                    self.assertTrue(os.path.samefile(path, node))
                    self.assertFalse(trace.exists())
                    self.assertEqual(emg.hyper_version(tools)[0], "0.8.216")
                    self.assertEqual(trace.read_text(), "x")
                with mock.patch.object(emg_tools, "NODES", {}):
                    with self.assertRaises(emg.Stop) as got:
                        emg.hyper_version(tools)
                self.assertEqual(got.exception.code, 3)
                self.assertIn(want, got.exception.message)
                self.assertEqual(trace.read_text(), "x")
            with env(NODE_OPTIONS="--no-such-option"):  # node 가 뜨지 못한다
                with self.assertRaises(emg.Stop) as got:
                    emg_tools.ask_node(tools, emg._ask)
            self.assertIn("--no-such-option", got.exception.message)

    def test_node_of_hyperframes(self):
        """emg: PATH 의 node 가 아니라 HyperFrames 의 node 를 봄"""
        homes = {}
        for version in ("v24.19.0", "v24.4.1"):
            homes[version] = self.tmp / version
            homes[version].mkdir()
            fake_hyper(homes[version], "node", EMG_FAKE_NODE=version)
        for first, own, code in (
            ("v24.19.0", "v24.4.1", 3),
            ("v24.4.1", "v24.19.0", 0),
        ):
            name = "node.cmd" if os.name == "nt" else "node"
            shell = self.tmp / ("shim.cmd" if os.name == "nt" else "shim")
            call = f'"{homes[own] / name}"'
            text = (
                f"@{call} %*\r\n"
                if os.name == "nt"
                else f'#!/bin/sh\nexec {call} "$@"\n'
            )
            write_tool(shell, text)
            path = os.pathsep.join([str(homes[first]), os.environ["PATH"]])
            with self.subTest(own), env(PATH=path, EMG_HYPERFRAMES=str(shell)):
                self.assertTrue(shutil.which("node").startswith(str(homes[first])))
                text = self.runs(code, "draft", self.root)
                self.assertEqual("지금은 v24.4.1" in text, code == 3)

    def test_ready_screens(self):
        """emg: 화면이 최신이면 HyperFrames 를 보지 않음"""
        self.runs(0, "build", self.root)
        page = self.root / "screens/main/index.html"
        good = page.read_text("utf-8")
        lost = {
            "찾지": {"EMG_HYPERFRAMES": str(self.tmp / "none")},
            "v23.11.1": {"EMG_FAKE_NODE": "v23.11.1"},
            "ffprobe": {"EMG_FFPROBE": str(self.tmp / "none")},
        }
        for i, (word, cells) in enumerate(lost.items()):
            with self.subTest(word), env(**cells):
                self.edit(shadow={"floor": 0.1 * i})
                self.called()
                text = self.runs(0, "build", self.root)
                self.assertIn("끝남", text)
                notes = json.loads((self.root / "out/report.json").read_text("utf-8"))[
                    "notes"
                ]
                if word != "ffprobe":  # 판까지는 멀쩡해서 알릴 것이 없다
                    self.assertIn("적힌 판(0.8.216)", notes[0])
                self.assertFalse(
                    [r["args"] for r in self.called() if r["args"] != ["--version"]]
                )
                page.write_text(good.replace("이번 주", f"{i}째 주"), "utf-8")
                before = hashes(self.root / "out")
                self.assertIn("멈춤(3)", self.runs(3, "build", self.root))
                self.assertEqual(before, hashes(self.root / "out"))
                page.write_text(good, "utf-8")

    def test_scope_after_approval(self):
        """emg: 승인된 뒤 화면 글만 바뀐 build 는 판정의 범위를 check.md 에 적고, 처음과 장면이 바뀐 build 는 적지 않음"""
        # 2026-12-30 세션: 요일 글자만 바꿔 달라는데, 확인자가 앞에서 승인된 상자의 자리로 REJECT 해 입체 층을 다시 그림
        page, form = self.root / "screens/main/index.html", self.root / "cache/check.md"

        def judged(word, unseen="없음"):
            """새로 build 하고 판정을 준다. (check.md 의 범위, 결과 번호, report 의 글)."""
            text = self.runs(0, "build", self.root)
            number = re.search(r"비어 있음\. 결과 (\w{8}) ", text)[1]
            told = re.search(r"\n앞의 결과 (\w{8}) .*이번에 바뀐 것: (.*)\.\n그래서 REJECT 의 까닭은", form.read_text("utf-8"))
            line = Result.said(word, number, unseen)
            return told and told.groups(), number, inside("report", self.root, "--verdict", line)[1].splitlines()

        def words(old, new):
            text = page.read_text("utf-8")
            self.assertIn(old, text)
            page.write_text(text.replace(old, new), "utf-8")

        scope, _, said = judged("REJECT")
        self.assertEqual((scope, said[-1]), (None, emg.CHECK_LEFT), "처음 build")
        words("이번 주", "지난 주")
        self.assertIsNone(judged("APPROVE", "재생")[0], "승인된 적이 없음")
        words("지난 주", "다음 주")
        scope, first, said = judged("APPROVE")
        self.assertEqual((scope, said[-1]), (None, emg.COPY), "못 본 것이 남은 승인은 세지 않음")
        words("다음 주", "이번 달")
        self.called("blender")
        scope, _, said = judged("REJECT")
        self.assertEqual(scope, (first, "화면 main"))
        self.assertNotIn("render", " ".join(self.called("blender")))
        self.assertEqual((said[0], said[-1]), (f"editable-motion-graphic 미완료: {emg.REJECTED}", emg.KEPT_REJECT))
        scope, second, said = judged("APPROVE")
        self.assertEqual((scope, said[-1]), ((first, "화면 main"), emg.COPY + emg.KEPT_COPY))
        self.edit(alt="다른 글")
        scope, third, _ = judged("APPROVE")
        self.assertEqual(scope, (second, "없거나 페이지의 대체 글과 재생 코드"))
        self.assertNotEqual(second, third)
        words("이번 달", "올해")
        params = json.loads((self.root / "project.json").read_text("utf-8"))["params"]
        self.edit(params={**params, "ball": "#00ff00"})
        scope, _, said = judged("REJECT")
        self.assertEqual((scope, said[-1]), (None, emg.CHECK_LEFT), "장면이 바뀜")

    def test_png_screens_need_no_hyperframes(self):
        """화면이 모두 PNG 이면 HyperFrames, node, ffprobe 가 없어도 된다."""
        Image.new("RGB", (64, 40), "#ffffff").save(self.root / "screens/main.png")
        self.edit(screens={"main": {"src": "screens/main.png"}})
        none = str(self.tmp / "none")
        with env(EMG_HYPERFRAMES=none, EMG_FFPROBE=none):
            for command_ in ("draft", "build"):
                self.runs(0, command_, self.root)

    def test_picture_has_no_words_to_edit(self):
        """emg: 화면이 PNG 면 draft 와 build 가 글자를 고칠 원본이 없다고 알리되 막지 않고, HTML 이면 말하지 않음"""
        told = "화면 main: screens/main.png 은 그림이라 나중에 글자를 고칠 원본이 없음"
        steps = (("draft",), ("build",), ("build", "--plan"))
        for step in steps:
            self.assertNotIn("고칠 원본", self.runs(0, step[0], self.root, *step[1:]))
        Image.new("RGB", (64, 40), "#ffffff").save(self.root / "screens/main.png")
        self.edit(screens={"main": {"src": "screens/main.png"}})
        for step in steps:
            text = self.runs(0, step[0], self.root, *step[1:])
            self.assertIn(told, text)
            self.assertIn("받은 사진이나 화면이면 그대로 둠", text)
            self.assertNotRegex(text, "(?m)^- 알림: .*원본")
        self.assertRegex(text, "screens/main/index.html 로 다시 씀.*5절에 본보기")

    def test_relative_paths(self):
        """emg: 상대 경로의 EMG 변수"""
        home = self.tmp / "here"
        home.mkdir()
        real = emg.find_tools()
        for name in ("ffmpeg", "ffprobe"):
            script = home / f"{name}.py"
            script.write_text(
                f"import subprocess, sys\nsys.exit(subprocess.call([{real[name]!r}] + sys.argv[1:]))\n",
                "utf-8",
            )
            fake_tool(home, name, script)
        with contextlib.chdir(home), env(EMG_FFMPEG="ffmpeg", EMG_FFPROBE="./ffprobe"):
            text = self.runs(0, "doctor")
            for name in ("ffmpeg", "ffprobe"):
                self.assertRegex(text, rf"(?m)^{name}: .* {re.escape(str(home))}")
            tools = emg.find_tools()
        self.assertTrue(all(os.path.isabs(p) for p in tools.values()))
        path = os.pathsep.join([str(home), os.environ["PATH"]])
        with env(PATH=path, EMG_FFMPEG="ffmpeg"):  # PATH 에 있는 이름
            self.assertEqual(emg.find_tools()["ffmpeg"], tools["ffmpeg"])

    def test_windows_names(self):
        """Windows 에서는 확장자 없는 hyperframes 를 고르지 않는다."""
        for name in ("hyperframes", "hyperframes.cmd", "ffmpeg.exe"):
            (self.tmp / name).touch()
            (self.tmp / name).chmod(0o755)
        with env(PATH=str(self.tmp)), mock.patch.object(emg_tools.os, "name", "nt"):
            for call, text, want in (
                (emg_tools._which, "hyperframes", "hyperframes.cmd"),
                (emg_tools._given, str(self.tmp / "hyperframes"), "hyperframes.cmd"),
                (emg_tools._which, "ffmpeg", "ffmpeg.exe"),
                (emg_tools._given, str(self.tmp / "ffmpeg"), "ffmpeg.exe"),
            ):
                self.assertEqual(call(text), str(self.tmp / want))

    def test_what_hyperframes_gets(self):
        """찾은 브라우저, ffmpeg, ffprobe 의 절대 경로를 모든 명령이 받는다."""
        for command_ in ("draft", "build"):
            self.runs(0, command_, self.root)
        tools = emg.find_tools()
        want = {
            "HYPERFRAMES_BROWSER_PATH": str(self.tmp / "chrome-headless-shell"),
            "PRODUCER_HEADLESS_SHELL_PATH": str(self.tmp / "chrome-headless-shell"),
            "HYPERFRAMES_FFMPEG_PATH": tools["ffmpeg"],
            "HYPERFRAMES_FFPROBE_PATH": tools["ffprobe"],
        }
        rows = {r["args"][0]: r["env"] for r in self.called()}
        for command_ in ("check", "snapshot", "render"):
            self.assertEqual({k: rows[command_].get(k) for k in want}, want, command_)
        for command_, cells in rows.items():
            self.assertEqual(cells["HTTPS_PROXY"], "http://127.0.0.1:9", command_)

    def test_versions_in_the_documents(self):
        """emg: 문서와 코드의 HyperFrames 판이 같음"""
        text, skill = "".join(documents().values()), documents()["SKILL.md"]
        code = "".join(p.read_text("utf-8") for p in HERE.glob("emg*.py"))
        self.assertEqual(
            set(re.findall(r"hyperframes@([\d.]+\d)", text + code)), {"0.8.216"}
        )
        self.assertEqual(emg_tools.HYPERFRAMES, "0.8.216")
        self.assertIn("| HyperFrames 0.8.216 |", skill)
        for lows in emg_tools.NODES.values():
            for low in lows:
                self.assertIn(".".join(map(str, low)), skill)


class Smoke(Hyper):
    """자가 점검. 돌려 보지 않은 판이면 그 도구의 점검만 먼저 돈다. ffmpeg 만 진짜다."""

    def setUp(self):
        super().setUp()
        self.home = self.tmp / "cache home"
        cells = dict.fromkeys(("XDG_CACHE_HOME", "LOCALAPPDATA"), str(self.home))
        self.enterContext(env(**cells))

    def edit_page(self, text):
        page = self.root / "screens/main/index.html"
        page.write_text(page.read_text("utf-8").replace("이번 주", text), "utf-8")

    def picture_screen(self):
        Image.new("RGB", (64, 40), "#ffffff").save(self.root / "screens/main.png")
        self.edit(screens={"main": {"src": "screens/main.png"}})

    def rendered(self):
        """그 뒤로 Blender 가 장면을 연 횟수."""
        return sum(r.startswith("render ") for r in self.called("blender"))

    def checked(self):
        """그 뒤로 HyperFrames 가 점검의 화면을 렌더한 횟수. 멀쩡한 것과 깨진 것 하나씩이다."""
        pages = [r["args"][1] for r in self.called() if r["args"][0] == "render"]
        return sum(not p.startswith(str(self.root.resolve())) for p in pages)

    def notes(self):
        return json.loads((self.root / "out/report.json").read_text("utf-8"))["notes"]

    def test_blender_versions(self):
        """emg: 블렌더 판마다의 종료 코드"""
        self.picture_screen()
        for version in ("4.4.0", "6.0.0"):
            for command_ in (["doctor"], ["draft", self.root], ["build", self.root]):
                with self.subTest(version, command=command_[0]):
                    with env(EMG_FAKE_VERSION=version):
                        text = self.runs(3, *command_)
                    self.assertIn(f"{version} 은 쓸 수 없는 판", text)
                    self.assertEqual(set(self.called("blender")), {"version"})
        for version in ("4.5.18", "5.2.6", "5.3.1"):
            with self.subTest(version), env(EMG_FAKE_VERSION=version):
                self.called("blender")
                self.runs(0, "build", self.root)
                self.assertEqual((self.rendered(), self.notes()), (1, []))
        with env(EMG_FAKE_VERSION="5.4.0"):
            text = self.runs(0, "build", self.root)
            self.assertEqual(self.rendered(), 3)  # 점검이 두 번 열고, 제 장면을 한 번
            self.assertIn("Blender 점검 중", text)
            self.assertIn("알림: Blender 5.4.0 은 돌려 보지 않은 판", text)
            self.assertIn("5.4.0", self.notes()[0])
            for command_, times in (("draft", 2), ("build", 0)):  # 한 번 통과하면 그만
                self.runs(0, command_, self.root)
                self.assertEqual(self.rendered(), times, command_)
            self.assertIn("돌려 보지 않은 판", self.runs(0, "doctor"))
            self.assertEqual(self.rendered(), 0)

    def test_failed_check(self):
        """점검에 떨어진 판으로는 그리지 않는다. 떨어진 것은 적지 않는다."""
        self.picture_screen()
        for spoil, word in (
            ("color", "정면 색"),
            ("print", "지문이 다름"),
            ("outline", "윤곽이 기준 그림과 다름: ball IoU"),
        ):
            with env(EMG_FAKE_VERSION="5.4.0", EMG_FAKE_SPOIL=spoil):
                for command_ in ("draft", "build"):
                    with self.subTest(spoil, command=command_):
                        text = self.runs(3, command_, self.root)
                        self.assertIn("Blender 점검에 실패함", text)
                        self.assertIn(word, text)
        self.assertFalse((self.root / "out").exists())
        self.assertFalse(self.home.exists())
        with env(EMG_FAKE_VERSION="5.4.0"):
            self.runs(0, "build", self.root)

    def test_blender_dies_while_drawing(self):
        """emg: 그리다 죽은 블렌더의 종료 코드와 까닭을 말함"""
        self.picture_screen()
        with env(EMG_FAKE_SPOIL="die"):
            for command_ in ("draft", "build"):
                with self.subTest(command_):
                    text = self.runs(1, command_, self.root)
                    self.assertIn("Blender 가 132 로 끝남", text)
                    self.assertRegex(text, "CPU 에 없는 명령.*4.5 LTS")
        self.assertFalse((self.root / "out/film.webm").exists())

    def test_unusable_blender_and_ready_layers(self):
        """emg: 층이 최신이면 못 쓰는 블렌더가 있어도 0"""
        self.runs(0, "build", self.root)
        lost = self.tmp / "mute.py"
        lost.write_text(MUTE, "utf-8")
        for name, cells in (
            ("판을 읽지 못함", {"EMG_BLENDER": fake_tool(self.tmp, "mute", lost)}),
            ("6.0.0", {"EMG_FAKE_VERSION": "6.0.0"}),
        ):
            with self.subTest(name), env(**cells):
                for command_ in (["--plan"], []):
                    self.edit(shadow={"floor": 0.1 * len(name + str(command_)) % 1})
                    text = self.runs(0, "build", self.root, *command_)
                    self.assertRegex(
                        text, rf"알림: Blender .*적힌 판\(4.5.18\).*{name}"
                    )
                gone = next((self.root / "cache/layers").glob("*.png"))
                gone.rename(self.tmp / "gone.png")
                self.assertIn(name, self.runs(3, "build", self.root))
                (self.tmp / "gone.png").rename(gone)

    def test_other_hyperframes_without_blender(self):
        """emg: 블렌더 없이 다른 판의 HyperFrames"""
        self.runs(0, "build", self.root)
        self.edit_page("다음 주")
        self.called()
        none = str(self.tmp / "none")
        with env(EMG_BLENDER=none, EMG_FAKE_HYPER="0.8.217", EMG_FAKE_BLIND="1"):
            text = self.runs(3, "build", self.root)
            self.assertIn("HyperFrames 점검에 실패함", text)
            self.assertIn("알아보지 못함", text)
        self.called()
        with env(EMG_BLENDER=none, EMG_FAKE_HYPER="0.8.217"):
            text = self.runs(0, "build", self.root)
            self.assertIn("알림: HyperFrames 0.8.217 은 돌려 보지 않은 판", text)
            self.assertRegex(text, r"새로 그린 장: 화면 main [1-9]\d*장, 입체 층 0장, 정지 그림 0장")
            self.assertRegex(text, r"(?m)^- 알림: .*HyperFrames 0\.8\.217")
            self.assertIn("motion-graphic-make 도", " ".join(self.notes()))
            self.assertEqual(self.checked(), 2)
            self.edit_page("다음 주")
            self.edit(shadow={"floor": 0.3})
            self.runs(0, "build", self.root)
            self.assertEqual(self.checked(), 0)

    def test_other_blender_without_hyperframes(self):
        """emg: HyperFrames 없이 안 돌려 본 블렌더"""
        self.picture_screen()
        with env(EMG_HYPERFRAMES=str(self.tmp / "none"), EMG_FAKE_VERSION="5.4.0"):
            text = self.runs(0, "build", self.root)
        self.assertIn("알림: Blender 5.4.0", text)
        self.assertEqual(self.called(), [])

    def test_records_are_separate(self):
        """emg: 점검 기록은 도구마다 따로"""
        cells = {"EMG_FAKE_VERSION": "5.4.0", "EMG_FAKE_HYPER": "0.8.217"}

        def ran(**more):
            """새 프로젝트를 하나 만들 때 돈 점검들."""
            shutil.rmtree(self.root / "cache", ignore_errors=True)
            with env(**{**cells, **more}):
                text = self.runs(0, "build", self.root)
            return set(re.findall(r"^(\w+) 점검 중", text, re.M))

        self.assertEqual(ran(), {"Blender", "HyperFrames"})
        self.assertEqual(ran(), set())
        self.assertEqual(ran(EMG_FAKE_HYPER="0.8.218"), {"HyperFrames"})
        self.assertEqual(ran(EMG_FAKE_VERSION="5.5.0"), {"Blender"})
        self.assertEqual(ran(EMG_FAKE_NODE="v26.13.0"), {"HyperFrames"})
        self.assertEqual(ran(), set())  # 앞의 통과도 남아 있다
        with open(os.environ["EMG_BLENDER"], "a", encoding="utf-8") as tool:
            tool.write("\n")  # 같은 판을 다시 깐 것
        self.assertEqual(ran(), {"Blender"})
        for book in self.home.rglob("*.json"):  # 깨진 기록은 없는 것으로 본다
            book.write_text("{", "utf-8")
        self.assertEqual(ran(), {"Blender", "HyperFrames"})

    def test_cache_that_cannot_be_written(self):
        """통과를 적지 못하는 샌드박스에서도 그린다. 다음에 다시 점검한다."""
        self.home.write_text("폴더가 아님", "utf-8")
        self.picture_screen()
        with env(EMG_FAKE_VERSION="5.4.0"):
            for _ in range(2):
                self.edit(length=0.5 + 0.25 * _)
                self.assertIn("점검 중", self.runs(0, "build", self.root))

    def test_doctor_smoke(self):
        """한 점검이 떨어져도 다른 점검은 끝까지 돌고, 둘 다 되면 처음부터 끝까지 만들어 본다."""
        for cells, bad in (
            ({}, set()),
            ({"EMG_FAKE_SPOIL": "color"}, {"Blender 점검"}),
            ({"EMG_BLENDER": str(self.tmp / "none")}, {"blender", "Blender 점검"}),
            ({"EMG_FAKE_BLIND": "1"}, {"HyperFrames 점검"}),
        ):
            with self.subTest(bad), env(**cells):
                rows = json.loads(
                    self.runs(3 if bad else 0, "doctor", "--smoke", "--json")
                )
                self.assertEqual({r["name"] for r in rows if not r["ok"]}, bad)
                names = [r["name"] for r in rows][8:]
                self.assertEqual(names[:2], ["Blender 점검", "HyperFrames 점검"])
                self.assertEqual(names[2:], [] if bad else ["전체 점검"])
        self.assertIn("전체 점검: 통과", self.runs(0, "doctor", "--smoke"))
        self.assertEqual(
            sorted(p.name for p in (ASSETS / "smoke").iterdir()),
            ["project.json", "scene.py", "screens"],
        )

    def test_where_blender_runs(self):
        """emg: 소스의 사본 폴더에서, 사용자의 OCIO 없이 부름"""
        self.picture_screen()
        with env(OCIO="/none/config.ocio"):
            for command_ in ("draft", "build"):
                self.runs(0, command_, self.root)
        rows = {r for r in self.called("blender") if r.startswith("scene folder")}
        self.assertEqual(rows, {"scene folder True, OCIO False"})


class Page(unittest.TestCase):
    """깨진 화면을 알아내는지. HyperFrames 와 ffmpeg 는 진짜, Blender 는 가짜다."""

    BROKEN = {  # 이름: (화면을 깨는 법, 메시지에 있을 말)
        "예외": (
            ("function draw(t) {", "function draw(t) { if (t > 0.1) lost();"),
            "lost",
        ),
        "문법 오류": (("function draw(t) {", "function draw(t) { let let"), "let"),
        "없는 그림": (("</body>", '<img src="none.png"></body>'), "없음: none.png"),
        "없는 글꼴": (("KR-Bold.woff2", "KR-None.woff2"), "없음: NotoSansKR-None"),
        "점 폴더의 그림": (("</body>", '<img src=".art/a.png"></body>'), "점으로"),
        "스크립트가 준 글꼴": (
            (
                "draw(0);",
                'document.body.style.font = "20px Nope Sans, Screen";\n'
                'document.body.append("x"); draw(0);',
            ),
            '없는 글꼴: "Nope Sans"',
        ),
        "스크립트가 부른 것": (
            (
                "</body>",
                """<style>@font-face { font-family: Far; src: local("No Such Font") }
                #far { font-family: Far, serif }</style><i id="far">x</i>
                <script>document.body.append(Object.assign(new Image(), { src: "no" + "ne.png" }));
                Promise.reject(new Error("싫음"));</script></body>""",
            ),
            "none.png|싫음|Far",
        ),
    }

    @classmethod
    def setUpClass(cls):
        tools = emg.find_tools()
        lost = [n for n in ("hyperframes", "ffmpeg", "ffprobe") if not tools[n]]
        if lost:
            raise unittest.SkipTest(NO_TOOL + ", ".join(lost))
        cls.tmp = pathlib.Path(tempfile.mkdtemp(dir=TMP))
        cls.addClassCleanup(shutil.rmtree, cls.tmp, True)
        cls.log = cls.tmp / "blender.log"
        cls.enterClassContext(
            env(EMG_BLENDER=fake_blender(cls.tmp), EMG_FAKE_LOG=str(cls.log))
        )
        cls.base = cls.tmp / "R&D 폴더"
        start(cls.base)
        path = cls.base / "project.json"
        cfg = json.loads(path.read_text("utf-8"))
        cfg.update(size=[320, 200], fps=4, length=1, samples={"motion": 1, "still": 1})
        path.write_text(json.dumps(cfg), "utf-8")
        cls.change(cls.base, 'data-duration="3"', 'data-duration="0.5"')
        code, text = cli("build", cls.base)  # 받은 예제의 화면은 잘못이 없다
        if code:
            raise AssertionError(text)

    @staticmethod
    def change(root, old, new):
        page = root / "screens/main/index.html"
        text = page.read_text("utf-8")
        assert old in text, old
        page.write_text(text.replace(old, new), "utf-8")

    def copy(self, name, change=None, made=True):
        """바탕의 사본. made 가 거짓이면 아직 한 번도 만들지 않은 프로젝트."""
        root = self.tmp / name
        skip = () if made else ("cache", "out")
        shutil.copytree(self.base, root, ignore=shutil.ignore_patterns(*skip))
        if change:
            self.change(root, *change)
        return root

    def test_broken_screens(self):
        """화면: 다섯 가지 깨진 화면은 build 와 draft 에서 2"""
        for name, (change, words) in self.BROKEN.items():
            root = self.copy(name, change)
            art = root / "screens/main/.art"
            art.mkdir()
            Image.new("RGB", (4, 4)).save(art / "a.png")
            before = [emg._tree(root / x) for x in ("cache/screens", "out")]
            self.assertTrue(all(before))
            for command_ in ("draft", "build"):
                with self.subTest(name, command=command_):
                    code, text = cli(command_, root)
                    self.assertEqual(code, 2, text)
                    for word in words.split("|"):
                        self.assertIn(word, text)
                    self.assertNotIn("Traceback", text)
                    after = [emg._tree(root / x) for x in ("cache/screens", "out")]
                    self.assertEqual(before, after)

    def test_harmless_screens(self):
        """화면: 그림에 잘못이 없는 화면은 막지 않음

        브라우저가 알리기만 하는 ResizeObserver 의 말, 글꼴을 정하지 않은 글자, 늦게 더한 글꼴.
        """
        extra = """<p id="late" style="font-family: 'Screen'">late</p>
        <button>go</button><code>x = 1</code>
        <script>
          document.body.append("plain");
          const grow = document.getElementById("late");
          let left = 9;
          new ResizeObserver(() => {
            if (left-- > 0) grow.style.height = grow.offsetHeight + 1 + "px";
          }).observe(grow);
          const face = new FontFace("Late", 'url("NotoSansKR-Bold.woff2")');
          grow.style.fontFamily = "Late";
          face.load().then(() => document.fonts.add(face));
        </script></body>"""
        root = self.copy("harmless", ("</body>", extra))
        for command_ in ("draft", "build"):
            with self.subTest(command_):
                code, text = cli(command_, root)
                self.assertEqual(code, 0, text)

    def test_no_blender_for_a_broken_screen(self):
        """화면: 깨진 화면이면 블렌더를 부르지 않음"""
        root = self.copy("first", self.BROKEN["예외"][0], made=False)
        for command_ in ("draft", "build"):
            with self.subTest(command_):
                self.log.write_text("", "utf-8")
                code, text = cli(command_, root)
                self.assertEqual(code, 2, text)
                self.assertEqual(
                    set(self.log.read_text("utf-8").split("\n")), {"version", ""}
                )

    def test_no_headless_shell(self):
        """화면: headless shell 이 없으면 받지 않고 2분 안에 3"""
        root = self.copy("nothing", made=False)
        home = self.tmp / "빈 홈"
        home.mkdir()
        self.log.write_text("", "utf-8")
        cells = {k: str(home) for k in ("HOME", "USERPROFILE", "LOCALAPPDATA")}
        gone = ("HYPERFRAMES_BROWSER_PATH", "PRODUCER_HEADLESS_SHELL_PATH")
        with env(**cells, **dict.fromkeys(gone, "")):
            t0 = time.monotonic()
            code, text = cli("draft", root)
        self.assertEqual(code, 3, text)
        self.assertLess(time.monotonic() - t0, 120)
        self.assertIn("browser: ", text)
        self.assertNotIn("Any Chrome", text)
        self.assertEqual(self.log.read_text("utf-8"), "")
        self.assertEqual([p for p in home.rglob("*chrome*") if p.is_file()], [])

    def test_only_the_given_ffmpeg(self):
        """PATH 에 ffmpeg 와 ffprobe 가 없고 환경변수로만 준 PC 에서도 HTML 화면을 그린다."""
        tools = emg.find_tools()
        cells = {f"EMG_{n.upper()}": tools[n] for n in ("ffmpeg", "ffprobe")}
        # node 가 같은 폴더에 있을 수 있어 따로 앞에 둔다
        node = self.tmp / "node only"
        node.mkdir()
        if os.name != "nt":
            (node / "node").symlink_to(shutil.which("node"))
        cells["PATH"] = str(node) + os.pathsep + path_without("ffmpeg", "ffprobe")
        cells["EMG_HYPERFRAMES"] = tools["hyperframes"]
        with env(**cells):
            code, text = cli("build", self.copy("given", made=False))
        self.assertEqual(code, 0, text)

    def test_another_address_is_not_reached(self):
        """화면의 스크립트가 다른 주소를 불러도 요청이 나가지 않는다. 그 주소를 말하고 2 로 끝난다."""
        asked = []

        class Other(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                asked.append(self.path)
                self.send_error(404)

            def log_message(self, *args):
                pass

        with http.server.ThreadingHTTPServer(("127.0.0.1", 0), Other) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            address = f"http://127.0.0.1:{server.server_port}"
            script = f'<script>fetch("{address}/a"); import("{address}/b");</script>'
            root = self.copy("reach", ("</body>", script + "</body>"))
            emg.load_config(root)  # 글로만 보는 검사는 이것을 모른다
            for command_ in ("draft", "build"):
                with self.subTest(command_):
                    code, text = cli(command_, root)
                    self.assertEqual(code, 2, text)
                    self.assertIn(address, text)
            server.shutdown()
        self.assertEqual(asked, [])

    def test_short_screen(self):
        """화면: 글에 실은 글자 한 줄짜리 본보기가 draft 와 build 에서 그대로 나옴"""
        root = self.copy("short", made=False)
        (root / "screens/main/index.html").write_text(short_screen(), "utf-8")
        for command_ in ("draft", "build"):
            code, text = cli(command_, root)
            self.assertEqual(code, 0, text)
        picture = pixels(next((root / "cache/screens").rglob("*.png")))
        self.assertEqual(picture.shape[:2], (800, 1280))
        dark = np.argwhere(picture[..., :3].max(axis=2) < 90)
        self.assertGreater(len(dark), 20_000)
        middle = (dark.min(axis=0) + dark.max(axis=0)) / 2
        np.testing.assert_allclose(middle, (400, 640), atol=25)

    def test_font_name_with_a_space(self):
        """HyperFrames 가 미리 싣지 못하는 글꼴 주소도 브라우저가 읽으면 잘못이 아니다."""
        root = self.copy("space", ("KR-Bold.woff2", "%20Bold.woff2?v=1"))
        home = root / "screens/main"
        os.replace(home / "NotoSansKR-Bold.woff2", home / "NotoSans Bold.woff2")
        code, text = cli("build", root)
        self.assertEqual(code, 0, text)

    def test_without_korean_fonts(self):
        """화면: 한글 글꼴이 없는 환경"""
        if not sys.platform.startswith("linux"):
            self.skipTest(OTHER_OS + "fontconfig 는 Linux 에만 있음")
        files = sorted(pathlib.Path("/usr/share/fonts").rglob("*.ttf"))
        latin = [f for f in files if re.match(r"(DejaVu|Liberation)", f.name)]
        if not latin:
            self.skipTest(NO_TOOL + "라틴 글꼴(DejaVu 나 Liberation)")
        only = self.tmp / "fonts"
        only.mkdir()
        shutil.copy(latin[0], only)
        config = self.tmp / "fonts.conf"
        config.write_text(
            f"<fontconfig><dir>{only}</dir><cachedir>{only}/cache</cachedir></fontconfig>"
        )
        bold = 'src: url("NotoSansKR-Bold.woff2") format("woff2")'
        local = (bold, 'src: local("Malgun Gothic"), local("Noto Sans CJK KR")')
        hanja = ("이번 주", "이번 週")
        rows = [
            ("shipped", None, "draft", 0, "시안"),
            ("shipped", None, "build", 0, "끝남"),
            ("local", local, "draft", 2, "읽지 못한 글꼴: Screen 700"),
            ("hanja", hanja, "build", 2, "없는 글자: 週"),
        ]
        with env(FONTCONFIG_FILE=str(config)):
            for name, change, command_, want, word in rows:
                with self.subTest(name, command=command_):
                    root = self.copy(f"{name}-{command_}", change, made=False)
                    code, text = cli(command_, root)
                    self.assertEqual(code, want, text)
                    self.assertIn(word, text)
                    self.assertEqual("없는 글자" in text, want == 2, text)

    def test_nothing_is_left_running(self):
        """화면: 끝난 뒤 남은 프로세스 0"""

        def left():
            return [c for c in commands() if str(self.tmp) in c]

        nap = [sys.executable, "-c", "import time; time.sleep(60)", str(self.tmp)]
        with subprocess.Popen(nap, **hidden()) as p:
            seen = left()
            kill_tree(p)
        self.assertTrue(seen)  # 남은 것이 있으면 이 방법으로 보인다
        code, text = cli("draft", self.copy("alone", made=False))
        self.assertEqual(code, 0, text)
        for _ in range(10):  # 끝나는 중인 것은 기다린다
            if not left():
                break
            time.sleep(0.5)
        self.assertEqual(left(), [])

    def test_a_page_that_never_ends(self):
        """emg: 멈춘 화면에서 HyperFrames 를 끊음"""
        # 시계로 멈추면 빠른 PC 에서는 그 전에 렌더가 끝난다. 둘째 장을 찍을 때 멈춘다
        loop = """<script>addEventListener("hf-seek", (e) => {
            while (e.detail.time > 0);
        })</script>"""
        root = self.copy("loop", ("</body>", loop + "</body>"))
        # 바쁜 PC 에서는 브라우저가 뜨는 데만 몇 분이 걸린다
        for limit in (20, 60, 180, 900):
            seen = {}
            with env(EMG_TOOL_LIMIT=str(limit)), subprocess.Popen(
                command("build", root),
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
                **hidden(),
            ) as p:
                self.addCleanup(kill_tree, p)
                while p.poll() is None:
                    seen.update(below(p.pid))
                    time.sleep(0.5)
                said = p.stderr.read().decode("utf-8", "replace")
            self.assertEqual(p.returncode, 1, said)
            self.assertIn("끝나지 않아", said)
            self.assertEqual(still_there(seen, 10), {})
            if any("headless" in line for line in seen.values()):
                break
        self.assertTrue(any("headless" in line for line in seen.values()), seen)
        self.assertEqual(list((root / "cache").glob("work-*")), [])


class Tools:
    """도구를 모두 쓰는 묶음의 바탕."""

    @classmethod
    def setUpClass(cls):
        tools = emg.find_tools()
        lost = [n for n, p in tools.items() if not p]
        if lost:
            raise unittest.SkipTest(NO_TOOL + ", ".join(lost))
        cls.tmp = pathlib.Path(tempfile.mkdtemp(dir=TMP))
        cls.addClassCleanup(shutil.rmtree, cls.tmp, True)

    @staticmethod
    def write(root, cfg):
        (root / "project.json").write_text(json.dumps(cfg, ensure_ascii=False), "utf-8")

    def run_ok(self, *args):
        code, text = cli(*args)
        self.assertEqual(code, 0, text)
        return text


class Small(Tools):
    """작은 프로젝트 하나. 시험 이름의 차례로 돌며 이어 고친다."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.root = cls.tmp / "R&D"  # 명령으로 읽힐 수 있는 글자가 든 경로
        start(cls.root)
        page = cls.root / "screens/main/index.html"
        text = page.read_text("utf-8")
        page.write_text(text.replace('data-duration="3"', 'data-duration="1"'), "utf-8")
        cfg = json.loads((cls.root / "project.json").read_text("utf-8"))
        cfg.update(
            size=[480, 300], fps=4, length=1.25, samples={"motion": 8, "still": 8}
        )
        cfg["params"].update(enter=0.5, hop=0.6)
        cls.write(cls.root, cfg)

    def edit(self, change):
        cfg = json.loads((self.root / "project.json").read_text("utf-8"))
        change(cfg)
        self.write(self.root, cfg)

    def report(self, root=None):
        return json.loads(((root or self.root) / "out/report.json").read_text("utf-8"))

    def new(self, text):
        """--plan 의 줄에서 층마다 새 장의 수."""
        return {n: int(k) for n, k in re.findall(r"층 (.+?): 새 장 (\d+)", text)}


class Build(Small, unittest.TestCase):
    """draft 와 build 전체."""

    def test_a_first_build(self):
        text = self.run_ok("build", self.root, "--plan")
        self.assertEqual(self.new(text)["hero"], 4)  # 6장 가운데 자세가 다른 것은 넷
        self.assertIn("모름", text)
        self.assertFalse((self.root / "out").exists())
        self.run_ok("build", self.root)
        report = self.report()
        self.assertEqual(report["film"]["frames"], 6)
        self.assertLessEqual(report["film"]["bytes"], 240000)
        self.assertGreater(report["layers"]["hero"]["secs"], 0)
        for name in ("first", "last"):
            self.assertEqual(
                Image.open(self.root / f"out/{name}.webp").size, (720, 450)
            )
        page = (self.root / "out/index.html").read_text("utf-8")
        self.assertIn('data-length="1.25"', page)
        self.assertNotIn("<style", page)

    def test_b_nothing_changed(self):
        before = hashes(self.root / "out")
        text = self.run_ok("build", self.root)
        self.assertIn("그대로", text)
        self.assertEqual(before, hashes(self.root / "out"))
        self.assertIn("새로 그릴 것 없음", self.run_ok("build", self.root, "--plan"))
        self.edit(lambda c: c.update(alt="다른 <글>"))
        self.assertIn("바꾼 파일: index.html", self.run_ok("build", self.root))
        self.assertIn(
            'alt="다른 &lt;글&gt;"', (self.root / "out/index.html").read_text("utf-8")
        )
        self.assertEqual(before["film.webm"], hashes(self.root / "out")["film.webm"])

    def test_c_screen_text_without_blender(self):
        before = hashes(self.root / "out")
        page = self.root / "screens/main/index.html"
        page.write_text(page.read_text("utf-8").replace("이번 주", "지난 주"), "utf-8")
        with env(EMG_BLENDER=str(self.tmp / "none")):
            self.run_ok("build", self.root)
        report = self.report()
        self.assertTrue(report["screens"]["main"]["new"])
        self.assertEqual({r["new"] for r in report["layers"].values()}, {0})
        self.assertIn("Blender", report["notes"][0])
        self.assertNotEqual(before["film.webm"], hashes(self.root / "out")["film.webm"])
        self.edit(lambda c: c.update(shadow={"floor": 0.7}))
        with env(EMG_HYPERFRAMES=str(self.tmp / "none")):
            self.run_ok("build", self.root)
            self.assertIn("HyperFrames", self.report()["notes"][0])
            self.assertIn("알림: HyperFrames", self.run_ok("build", self.root))

    def test_ca_half_a_screen_cache(self):
        """그림이 하나만 남은 화면은 다시 렌더한다."""
        homes = list((self.root / "cache/screens").iterdir())
        self.assertEqual(len(homes), 2)  # 처음 글자와 고친 글자
        before = {p: hashes(p) for p in homes}
        for home in homes:
            for picture in sorted(home.glob("*.png"))[1:]:
                picture.unlink()
        self.assertIn(
            "화면 main: 새 그림 4장", self.run_ok("build", self.root, "--plan")
        )
        self.assertIn("화면 main 렌더 중", self.run_ok("build", self.root))
        self.assertEqual(sum(hashes(p) == before[p] for p in homes), 1)

    def test_cb_mixed_results_are_made_again(self):
        """결과를 바꾸다 멈춘 뒤 소스를 되돌려도 섞인 결과를 최신으로 보지 않는다."""
        path, out = self.root / "project.json", self.root / "out"
        good, before = path.read_text("utf-8"), hashes(out)
        aside = self.tmp / "last.webp"
        os.replace(out / "last.webp", aside)
        (out / "last.webp").mkdir()  # 바꿀 수 없는 파일을 흉내낸다
        self.edit(lambda c: c.update(shadow={"floor": 0.2}))
        code, text = cli("build", self.root)
        self.assertEqual(code, 1, text)
        self.assertIn("last.webp", text)
        self.assertNotEqual(before["film.webm"], hashes(out)["film.webm"])
        (out / "last.webp").rmdir()
        os.replace(aside, out / "last.webp")
        path.write_text(good, "utf-8")
        self.assertNotIn("그대로", self.run_ok("build", self.root))
        after = hashes(out)
        for name in emg.MEDIA:
            self.assertEqual(before[name], after[name], name)

    def test_d_what_each_edit_costs(self):
        """SKILL.md 의 「무엇을 고치면」 표를 줄마다. 렌더하지 않고 --plan 의 수로 본다."""
        path = self.root / "project.json"
        good, scene = (
            path.read_text("utf-8"),
            (self.root / "scene.py").read_text("utf-8"),
        )
        every = {"hero", "panel.main", "shadow", "screenshadow.main"}
        rows = [
            ("그림자", lambda c: c.update(shadow={"floor": 0.5}), set()),
            ("화면 시작", lambda c: c["screens"]["main"].update(start=0.1), set()),
            (
                "물건 색",
                lambda c: c["params"].update(ball="#00aa88"),
                {"hero", "panel.main"},
            ),
            (
                "판 색",
                lambda c: c["params"].update(frame="#334455"),
                {"hero", "panel.main"},
            ),
            ("정지 배율", lambda c: c.update(stillScale=2), set()),
        ]
        for name, change, layers in rows:
            with self.subTest(name):
                path.write_text(good, "utf-8")
                self.edit(change)
                new = self.new(self.run_ok("build", self.root, "--plan"))
                self.assertEqual(
                    {k for k, v in new.items() if v and k != "정지 그림"}, layers
                )
                if name == "정지 배율":
                    self.assertEqual(new["정지 그림"], 8)
        path.write_text(good, "utf-8")
        shape = "from emg_blend import ball as more\n" + scene.replace(
            "def build(p):", "def build(p):\n    more(.3, loc=(0, -1, 0))", 1
        )
        (self.root / "scene.py").write_text(shape, "utf-8")
        new = self.new(self.run_ok("build", self.root, "--plan"))
        self.assertEqual({k for k, v in new.items() if v} - {"정지 그림"}, every)
        (self.root / "scene.py").write_text(scene, "utf-8")

    def test_g_too_small_a_limit_keeps_the_old_result(self):
        before = hashes(self.root / "out")
        self.edit(lambda c: c.update(film={"maxBytes": 1000}))
        code, text = cli("build", self.root)
        self.assertEqual(code, 1, text)
        self.assertIn("film.maxBytes", text)
        self.assertEqual(before, hashes(self.root / "out"))
        self.assertEqual([], list((self.root / "cache").glob("work-*")))

    def test_h_draft(self):
        self.edit(lambda c: c.update(film={"maxBytes": 240000}))
        page = self.root / "screens/main/index.html"
        page.write_text(page.read_text("utf-8").replace("지난 주", "다음 주"), "utf-8")
        before = sorted(p.name for p in (self.root / "cache/screens").iterdir())
        self.edit(lambda c: c["params"].update(ring="#123456"))
        text = self.run_ok("draft", self.root, "--at", "0,1.25")
        self.assertRegex(text, r"정지 그림 \d+초")
        self.assertRegex(text, r"화면 main: 새 그림 4장, 예상 \d+초")
        self.assertEqual(
            before, sorted(p.name for p in (self.root / "cache/screens").iterdir())
        )
        self.assertGreater(pixels(self.root / "out/draft.png").shape[1], 480)
        self.assertEqual(cli("draft", self.root, "--at", "9")[0], 2)


class Again(Small, unittest.TestCase):
    """한 번 만든 뒤에 고치거나 끊고 다시 만든다."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        code, text = cli("build", cls.root)
        if code:
            raise AssertionError(text)

    def test_e_edit_equals_a_fresh_build(self):
        """증분 결과와 빈 캐시의 결과가 화소까지 같다. 지문이 빠뜨린 속성이 있으면 여기서 걸린다."""
        self.edit(lambda c: c["params"].update(ball="#00aa88", enter=0.7))
        self.run_ok("build", self.root)
        fresh = self.tmp / "fresh"
        shutil.copytree(self.root, fresh)
        self.run_ok("build", fresh, "--force")
        report = json.loads((fresh / "out/report.json").read_text("utf-8"))
        self.assertGreater(report["layers"]["hero"]["new"], 0)
        self.assertGreater(report["layers"]["shadow"]["new"], 0)
        self.assertTrue(report["screens"]["main"]["new"])
        plan = json.loads((fresh / "cache/plan.json").read_text("utf-8"))
        keys = {k for s in plan["shots"].values() for k in s["layers"].values()}
        self.assertGreater(len(keys), 8)
        for key in keys:
            a, b = (pixels(r / f"cache/layers/{key}.png") for r in (self.root, fresh))
            self.assertTrue((a == b).all(), plan["files"][key])

    def test_f_interrupted_build_goes_on(self):
        layers = self.root / "cache/layers"
        shutil.rmtree(layers)
        with subprocess.Popen(
            command("build", self.root),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            **hidden(),
        ) as p:
            end = time.time() + 90
            while (
                len(list(layers.glob("*.png"))) < 4
                and p.poll() is None
                and time.time() < end
            ):
                time.sleep(0.05)
            self.assertIsNone(p.poll(), "끊기 전에 끝남")
            kill_tree(p)
        time.sleep(1)
        done = {
            f.name: f.stat().st_mtime_ns
            for f in layers.glob("*.png")
            if not f.name.startswith("part-")
        }  # 쓰다 끊긴 장
        self.assertGreaterEqual(len(done), 3)
        for name in done:
            pixels(layers / name)
        self.assertTrue(list((self.root / "cache").glob("work-*")), "끊긴 자국이 없음")
        self.run_ok("build", self.root)
        self.assertEqual([], list((self.root / "cache").glob("work-*")))
        for name, when in done.items():
            self.assertEqual(when, (layers / name).stat().st_mtime_ns)

    def test_fa_scene_edited_while_rendering(self):
        """렌더하는 동안 고친 장면은 다음 build 가 다시 렌더한다."""
        layers, scene = self.root / "cache/layers", self.root / "scene.py"
        good = scene.read_text("utf-8")
        shutil.rmtree(layers, ignore_errors=True)
        with subprocess.Popen(
            command("build", self.root),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            **hidden(),
        ) as p:
            end = time.time() + 90
            while (
                not list(layers.glob("*.png"))
                and p.poll() is None
                and time.time() < end
            ):
                time.sleep(0.05)
            self.assertIsNone(p.poll(), "고치기 전에 끝남")
            scene.write_text(good.replace("ball(.8,", "ball(.6,"), "utf-8")
            self.assertEqual(p.wait(120), 0)
        self.assertNotEqual(good, scene.read_text("utf-8"))
        self.assertGreater(
            self.new(self.run_ok("build", self.root, "--plan"))["hero"], 0
        )
        scene.write_text(good, "utf-8")
        self.assertEqual(self.new(self.run_ok("build", self.root, "--plan"))["hero"], 0)


class Loose(Cutting, Tools, unittest.TestCase):
    """시험마다 제 프로젝트를 만든다."""

    def test_signals(self):
        """emg: SIGTERM 뒤 자식이 없음"""
        self.check_signals()

    def test_forced_end(self):
        """emg: 강제로 끝난 뒤 남은 블렌더와 함께 그리지 않음"""
        self.check_forced()

    def test_endless_pose(self):
        """emg: 끝나지 않는 pose 를 줄 번호와 함께 끊음"""
        self.check_endless()

    def test_doctor_smoke(self):
        """emg: doctor --smoke"""
        home = str(self.tmp / "smoke cache")
        with env(XDG_CACHE_HOME=home, LOCALAPPDATA=home):
            text = self.run_ok("doctor", "--smoke")
            for name in ("Blender", "HyperFrames", "전체"):
                self.assertIn(f"{name} 점검: 통과", text)
            # 잡음 제거(OpenImageDenoise)가 빠진 빌드를 흉내낸다
            script = self.tmp / "noisy.py"
            hide = "import _cycles; _cycles.with_openimagedenoise = False"
            script.write_text(
                "import subprocess, sys\nargs = sys.argv[1:]\n"
                "if '--python' in args:\n    at = args.index('--python')\n"
                f"    args[at:at] = ['--python-expr', {hide!r}]\n"
                f"sys.exit(subprocess.call([{emg.find_tools()['blender']!r}, *args]))\n",
                "utf-8",
            )
            with env(EMG_BLENDER=fake_tool(self.tmp, "noisy", script)):
                code, text = cli("doctor", "--smoke")
        self.assertEqual(code, 3, text)
        self.assertRegex(text, "Blender 점검: 쓸 수 없음.*OPENIMAGEDENOISE")
        self.assertIn("HyperFrames 점검: 통과", text)

    def loose(self, **params):
        """화면 판을 마음대로 놓는 작은 장면. 화면은 PNG 한 장이라 HyperFrames 가 필요 없다."""
        root = self.tmp / f"loose{len(list(self.tmp.iterdir()))}"
        (root / "screens").mkdir(parents=True)
        (root / "ref").mkdir()
        screens = {}
        for name in params.get("panels", {}):
            Image.new("RGB", (320, 200), "#ddeeff").save(root / f"screens/{name}.png")
            screens[name] = {"src": f"screens/{name}.png"}
        (root / "scene.py").write_text(LOOSE, "utf-8")
        self.write(
            root,
            {
                "size": [480, 300],
                "fps": 2,
                "length": 0.5,
                "alt": "시험",
                "samples": {"motion": 4, "still": 4},
                "screens": screens,
                "params": {"ball": "#cc3344", "x": 0, **params},
            },
        )
        return root

    def test_outline(self):
        root = self.loose(ref="ref/a.png", x=0)
        shape = Image.new("RGBA", (400, 400))
        draw = ImageDraw.Draw(shape)
        draw.polygon(
            [(40, 40), (360, 40), (360, 360), (200, 220), (40, 360)], fill="#223344"
        )
        draw.ellipse((160, 90, 240, 170), fill=(0, 0, 0, 0))
        shape.save(root / "ref/a.png")
        text = self.run_ok("draft", root, "--at", "0")
        got = float(re.search(r"IoU (\d\.\d+)", text)[1])
        self.assertGreaterEqual(got, 0.95)
        self.assertGreater(pixels(root / "out/match.png").shape[1], 900)
        # 만든 모양은 그대로 두고 견줄 그림만 바꾼다
        scene = (root / "scene.py").read_text("utf-8")
        scene = scene.replace("from_png,", "from_png, match,", 1).replace(
            "    return s\n", '    match(s["ball"], "ref/a.png")\n    return s\n', 1
        )
        (root / "scene.py").write_text(scene, "utf-8")
        code, text = cli("draft", root, "--at", "0")
        self.assertEqual(code, 1, text)
        self.assertIn("ball IoU", text)
        Image.new("RGB", (50, 50), "red").save(root / "ref/a.png")
        self.assertEqual(cli("draft", root, "--at", "0")[0], 2)

    def test_tall_picture(self):
        """세로로 긴 그림. 판이 잘리지 않고 비율이 그대로다."""
        root = self.loose(panels={"a": 0}, x=0)
        cfg = json.loads((root / "project.json").read_text("utf-8"))
        self.write(root, {**cfg, "size": [300, 480]})
        self.run_ok("build", root)
        last = pixels(root / "out/last.webp")
        self.assertEqual(last.shape[:2], (720, 450))
        ys, xs = np.nonzero(last[..., 3] > 200)
        self.assertGreater(min(xs.min(), 450 - xs.max()), 5)
        plan = json.loads((root / "cache/plan.json").read_text("utf-8"))
        quad = np.array(plan["shots"]["f0000"]["panels"]["a"]["quad"])
        wide, high = np.ptp(quad[:, 0]), np.ptp(quad[:, 1])
        self.assertAlmostEqual(wide / high, 1.6, delta=0.1)

    def test_bad_scenes(self):
        for params, word in (
            ({"x": 7, "rise": 9}, "안쪽으로"),
            ({"panels": {"a": 0.7, "b": -0.7}, "x": 5}, "뚫"),
        ):
            with self.subTest(word):
                code, text = cli("draft", self.loose(**params), "--at", "0.5")
                self.assertEqual(code, 2, text)
                self.assertIn(word, text)
        root = self.loose()
        (root / "scene.py").write_text(
            "def build(p):\n    return 1 / 0\n\n\ndef pose(s, t, p):\n    pass\n",
            "utf-8",
        )
        code, text = cli("draft", root)
        self.assertEqual(code, 2, text)
        self.assertRegex(text, r"scene\.py.*2.*ZeroDivisionError")


SITE = "http://emg.test"
OTHER = "http://other.test"
CSP = (
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; "
    "media-src 'self'"
)
TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript",
    ".css": "text/css",
    ".webp": "image/webp",
    ".webm": "video/webm",
}
SIZE = (320, 200)
FRAMES = 30

FIGURE = re.search(r"<figure.*</figure>", emg.PAGE, re.S)[0]
# 다른 이름의 영상으로 바꿀 자리
assert FIGURE.count('src="film.webm"') == FIGURE.count(" data-emg ") == 1
# Player 를 돌릴 브라우저. 쉼표로 잇는다. firefox, webkit
ENGINES = os.environ.get("EMG_TEST_ENGINES") or "chromium"
PAGE = """<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>t</title>
<link rel="stylesheet" href="player.css">{head}<script src="player.js" defer></script></head>
<body>{body}</body></html>"""

# 페이지보다 먼저 돌아 알림, CSP 위반, 끝 그림이 너무 일찍 보인 일을 모은다
WATCH = """(() => {
  window.log = [];
  window.violations = [];
  window.early = 0;
  addEventListener('securitypolicyviolation', (e) => violations.push(e.violatedDirective), true);
  addEventListener('emg:state', (e) => {
    log.push([e.target.id, e.detail.state, e.detail.reason || '']);
    // 짧은 영상은 밖에서 묻는 사이에 끝날 수 있어, 트는 순간의 모습을 안에서 적는다
    if (e.detail.state === 'playing') {
      window.atPlay = ['.emg-first', 'video', '.emg-last', '.emg-replay'].map((s) => {
        const style = getComputedStyle(e.target.querySelector(s));
        return style.display === 'none' ? null : Number(style.opacity);
      });
    }
  });
  const look = () => {
    const last = document.querySelector('.emg-last');
    const done = log.some((row) => row[1] === 'ended' || row[1] === 'fallback');
    if (last && !done && Number(getComputedStyle(last).opacity) > 0) early += 1;
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
})()"""
NO_CALLBACK = "delete HTMLVideoElement.prototype.requestVideoFrameCallback"
# 첫 장이 오지 않는 브라우저. 기다리는 모습은 1초도 안 가므로 기다리기 시작할 때 페이지 안에서 적는다
SILENT_CALLBACK = """HTMLVideoElement.prototype.requestVideoFrameCallback = function () {
  window.warm = ['.emg-first', 'video', '.emg-last'].map((s) =>
    Number(getComputedStyle(this.closest('.emg').querySelector(s)).opacity));
  return 1;
}"""
# 끝 그림이 바로 풀려도 녹아들기가 생략되지 않는지 본다. 아직 받지 못한 그림은 진짜 브라우저처럼 기다린다
INSTANT_DECODE = """((decode) => {
  HTMLImageElement.prototype.decode = function () {
    return this.complete ? Promise.resolve() : decode.call(this);
  };
})(HTMLImageElement.prototype.decode)"""
# 재생이 시작되는 순간에 멈춘다. 밖에서 멈추면 짧은 영상이 먼저 끝날 수 있다
PAUSED = """document.addEventListener('emg:state', (e) => {
    if (e.detail.state === 'playing') e.target.querySelector('video').pause();
  }, true);"""
AWAY = (
    PAUSED
    + """window.away = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => away })"""
)
BLOCKED = """HTMLMediaElement.prototype.play = () =>
  Promise.reject(new DOMException('no', 'NotAllowedError'))"""


# 상태가 바뀔 때마다 그때 영상의 구석과 전체에서 가장 진한 알파를 보고한다
REPORT = """addEventListener('emg:state', (e) => {
  const film = e.target.querySelector('video');
  const pen = Object.assign(document.createElement('canvas'), { width: 320, height: 200 }).getContext('2d');
  const most = (...box) => Math.max(...pen.getImageData(...box).data.filter((_, i) => i % 4 === 3));
  pen.drawImage(film, 0, 0);
  const row = { state: e.detail.state, reason: e.detail.reason || '', corner: most(0, 0, 8, 8), film: most(0, 0, 320, 200) };
  fetch('report', { method: 'POST', body: JSON.stringify({ ...row, agent: navigator.userAgent }) });
});"""


def figure(name="a", film="film.webm", attrs="", length=1):
    """build 가 내는 마크업 그대로. 이름, 영상, 길이와 속성만 바꾼다."""
    text = FIGURE.format(length=length, w=SIZE[0], h=SIZE[1], alt="끝 그림")
    text = text.replace(" data-emg ", f' id="{name}" data-emg{attrs} ')
    return text.replace('src="film.webm"', f'src="{film}"')


def part_of(data, asked):
    """Range 를 붙인 요청의 답. (상태, 더할 머리글, 내용). Safari 는 이것이 없으면 영상을 틀지 않는다."""
    span = re.match(r"bytes=(\d+)-(\d*)", asked or "")
    if not span:
        return 200, {"Accept-Ranges": "bytes"}, data
    start = int(span[1])
    end = min(int(span[2] or len(data) - 1), len(data) - 1)
    head = {
        "Accept-Ranges": "bytes",
        "Content-Range": f"bytes {start}-{end}/{len(data)}",
    }
    return 206, head, data[start : end + 1]


def fill_site(site, ffmpeg):
    for name in ("player.js", "player.css"):
        shutil.copy(ASSETS / name, site / name)
    make_film(ffmpeg, site / "film.webm", True)
    make_still(site / "first.webp", (255, 0, 0, 255), 40)
    make_still(site / "last.webp", (0, 160, 0, 255), 220)


def watcher(site, rows):
    """site 를 여는 서버. 페이지가 보고한 상태를 rows 에 모은다."""
    head = '<script src="report.js"></script>'
    (site / "report.js").write_text(REPORT, "utf-8")
    (site / "index.html").write_text(PAGE.format(head=head, body=figure()), "utf-8")

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            path = site / (self.path.split("?")[0].strip("/") or "index.html")
            if path.parent != site or not path.is_file():
                self.send_error(404)
                return
            code, head, body = part_of(path.read_bytes(), self.headers["Range"])
            self.send_response(code)
            for name, value in {**head, "Content-Type": TYPES[path.suffix]}.items():
                self.send_header(name, value)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            with contextlib.suppress(ConnectionError):  # 앞만 읽고 끊는 브라우저가 있다
                self.wfile.write(body)

        def do_POST(self):
            size = int(self.headers["Content-Length"])
            rows.append(json.loads(self.rfile.read(size)))
            self.send_response(204)
            self.end_headers()

        def log_message(self, *args):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def verdict(rows):
    """(종료 코드, 판정). 투명하게 재생했거나 끝 그림으로 바꿨으면 0."""
    done = [r for r in rows if r["state"] in ("ended", "fallback")]
    if not done:
        return 1, "끝까지 가지 못함"
    if done[0]["state"] == "fallback":
        return 0, f"대체 그림. 까닭: {done[0]['reason']}"
    seen = [(r["corner"], r["film"]) for r in rows if r["state"] == "playing"]
    # 손실 압축이라 투명한 곳도 0 이 아니라 1 로 읽힐 수 있다
    if not seen or seen[0][0] > 5 or seen[0][1] < 250:
        return (
            1,
            f"재생했지만 바탕이 투명하지 않음. (구석, 가장 진한 곳)의 알파: {seen}",
        )
    return 0, "투명하게 재생함"


def watch(seconds=600):
    ffmpeg = emg.find_tools()["ffmpeg"]
    if not ffmpeg:
        sys.exit(NO_TOOL + "ffmpeg")
    rows, end = [], time.monotonic() + seconds
    with tempfile.TemporaryDirectory(dir=TMP) as folder:
        site = pathlib.Path(folder).resolve()
        fill_site(site, ffmpeg)
        with watcher(site, rows) as server:
            print(f"열 주소: http://127.0.0.1:{server.server_port}/", flush=True)
            while time.monotonic() < end:
                if any(r["state"] in ("ended", "fallback") for r in rows):
                    break
                time.sleep(0.2)
            server.shutdown()
    for row in rows:
        print(json.dumps(row, ensure_ascii=False))
    code, why = verdict(rows)
    print(f"판정: {why}")
    return code


def make_film(ffmpeg, path, clear, rate=30):
    """오른쪽으로 가는 파란 네모. clear 가 거짓이면 알파가 없는 영상."""
    raw = bytearray()
    for i in range(FRAMES):
        frame = Image.new("RGBA", SIZE, (0, 0, 0, 0))
        frame.paste((0, 0, 255, 255), (40 + i * 5, 60, 100 + i * 5, 120))
        raw += frame.tobytes()
    pixels = "yuva420p" if clear else "yuv420p"
    subprocess.run(
        [
            ffmpeg,
            "-v",
            "error",
            "-y",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgba",
            "-s",
            "%dx%d" % SIZE,
            "-r",
            str(rate),
            "-i",
            "-",
            "-c:v",
            "libvpx-vp9",
            "-pix_fmt",
            pixels,
            "-auto-alt-ref",
            "0",
            "-deadline",
            "realtime",
            "-cpu-used",
            "8",
            "-threads",
            "2",
            str(path),
        ],
        input=bytes(raw),
        check=True,
        timeout=60,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )


def make_still(path, color, left):
    """물건 색과 자리는 그림마다 다르고, 아래의 반투명 그림자는 같다."""
    image = Image.new("RGBA", SIZE, (0, 0, 0, 0))
    image.paste(color, (left, 60, left + 60, 120))
    image.paste((0, 0, 0, 128), (130, 150, 190, 180))
    image.save(path, lossless=True, exact=True)


def each_engine(case):
    """시험마다 EMG_TEST_ENGINES 의 브라우저로 한 번씩 돈다."""

    def wrap(test):
        @functools.wraps(test)
        def run(self):
            for name, self.browser in self.browsers.items():
                with self.subTest(engine=name):
                    test(self)

        return run

    for name in [n for n in vars(case) if n.startswith("test_")]:
        setattr(case, name, wrap(getattr(case, name)))
    return case


@each_engine
class Player(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        try:
            from playwright.sync_api import Error, sync_playwright
        except ImportError as error:
            raise unittest.SkipTest(NO_TOOL + error.name)
        ffmpeg = emg.find_tools().get("ffmpeg")
        if not ffmpeg:
            raise unittest.SkipTest(NO_TOOL + "ffmpeg")
        # 화면을 찍기 전에 웹 글꼴을 기다리지 않는다. 이 페이지들에는 웹 글꼴이 없고, 스크립트를
        # 붙잡아 둔 페이지에서는 기다림이 끝나지 않는다
        with env(PW_TEST_SCREENSHOT_NO_FONTS_READY="1"):
            cls.playwright = sync_playwright().start()
        cls.addClassCleanup(cls.playwright.stop)
        cls.browsers = {}
        for name in ENGINES.split(","):
            try:
                # 실행 파일을 고르지 않으면 창 없는 것이 뜬다
                browser = getattr(cls.playwright, name.strip()).launch()
            except Error as error:
                if "Executable doesn't exist" not in error.message:
                    raise
                raise unittest.SkipTest(f"{NO_TOOL}{name}(Playwright 의 것)") from error
            cls.browsers[name.strip()] = browser
            cls.addClassCleanup(browser.close)
        cls.site = pathlib.Path(tempfile.mkdtemp(dir=TMP)).resolve()
        cls.addClassCleanup(shutil.rmtree, cls.site, ignore_errors=True)
        fill_site(cls.site, ffmpeg)
        (cls.site / "pad.css").write_text("figure { padding: 20px }", "utf-8")
        (cls.site / "tall.css").write_text(
            "#a > .emg-first { height: 2400px }", "utf-8"
        )
        make_film(ffmpeg, cls.site / "opaque.webm", False)
        make_film(ffmpeg, cls.site / "long.webm", True, rate=5)  # 6초

    def open(
        self, body=None, script="", missing=(), held=(), csp=CSP, head="", **options
    ):
        """페이지를 연다. missing 은 404, held 는 답하지 않을 파일."""
        context = self.browser.new_context(
            viewport={"width": 320, "height": 400}, **options
        )
        self.addCleanup(context.close)
        page = context.new_page()
        page.set_default_timeout(30000)
        page.held = []
        page.errors = []
        page.on(
            "console",
            lambda m: page.errors.append(m.text) if m.type == "error" else None,
        )
        page.on("pageerror", lambda e: page.errors.append(str(e)))
        html = PAGE.format(head=head, body=body or figure())

        def answer(route):
            name = route.request.url.rsplit("/", 1)[1]
            if name in held:
                page.held.append(route)
            else:
                self.answer(route, name, None if name in missing else html, csp)

        context.route("**/*", answer)
        page.add_init_script(WATCH)
        if script:
            page.add_init_script(script)
        page.goto(SITE + "/", wait_until="commit" if held else "load")
        self.addCleanup(self.release, page)
        return page

    def answer(self, route, name, html, csp):
        """요청 하나에 답한다. 이름이 비었으면 html 을, 아니면 그 파일을. html 이 None 이면 404."""
        headers = {"Content-Security-Policy": csp}
        if name == "":
            headers["Content-Type"] = TYPES[".html"]
            route.fulfill(status=200, headers=headers, body=html)
            return
        path = self.site / name
        if html is None or not path.is_file():
            route.fulfill(status=404, headers=headers, body="")
            return
        headers["Content-Type"] = TYPES[path.suffix]
        asked = route.request.headers.get("range")
        code, more, body = part_of(path.read_bytes(), asked)
        route.fulfill(status=code, headers={**headers, **more}, body=body)

    def release(self, page):
        """붙잡아 둔 요청을 놓아 준다. 놓지 않으면 끝날 때 경고가 나온다."""
        for route in page.held:
            route.abort()

    def states(self, page, name="a"):
        return page.evaluate(
            "n => log.filter(r => r[0] === n).map(r => r[1] + r[2])", name
        )

    def wait_log(self, page, state, count=1):
        page.wait_for_function(
            "([s, n]) => log.filter(r => r[1] === s).length >= n", arg=[state, count]
        )

    def opacity(self, page, name="a"):
        return page.evaluate(
            """n => ['.emg-first', 'video', '.emg-last'].map(s =>
            Number(getComputedStyle(document.querySelector('#' + n + ' ' + s)).opacity))""",
            name,
        )

    def wait_opacity(self, page, want, name="a"):
        page.wait_for_function(
            """([n, want]) => ['.emg-first', 'video', '.emg-last'].map(s =>
            getComputedStyle(document.querySelector('#' + n + ' ' + s)).opacity).join() ===
            want""",
            arg=[name, want],
        )

    def wait_last(self, page, name="a"):
        """끝 그림만 보일 때까지 기다리고, 실제 화소도 끝 그림인지 본다."""
        self.wait_opacity(page, "0,0,1", name)
        shot = self.shot(page, name)
        self.assertEqual(shot.getpixel((250, 90)), (0, 160, 0))
        self.assertEqual(shot.getpixel((70, 90)), (255, 255, 255))

    def shot(self, page, name="a"):
        data = page.locator("#" + name).screenshot()
        return Image.open(io.BytesIO(data)).convert("RGB")

    def check_clean(self, page):
        self.assertEqual(page.evaluate("violations"), [])
        self.assertEqual(page.errors, [])

    def check_fallback(self, page, reason):
        self.wait_log(page, "fallback")
        self.assertEqual(self.states(page)[-1], "fallback" + reason)
        self.assertNotIn("ended", self.states(page))
        self.wait_last(page)
        self.assertTrue(page.locator(".emg-replay").is_visible())
        self.assertEqual(page.evaluate("violations"), [])
        self.assertEqual(page.evaluate("early"), 0)

    def test_plays_once_and_replays(self):
        page = self.open()
        self.wait_log(page, "playing")
        self.assertEqual(page.evaluate("atPlay"), [0, 1, 0, None])
        shot = self.shot(page)
        self.assertEqual(shot.getpixel((5, 5)), (255, 255, 255))
        self.wait_log(page, "ended")
        self.wait_last(page)
        self.assertEqual(self.states(page), ["waiting", "playing", "ended"])
        self.assertEqual(page.evaluate("early"), 0)
        page.locator(".emg-replay").click()
        self.wait_log(page, "ended", 2)
        self.wait_last(page)
        self.assertEqual(self.states(page), ["waiting", "playing", "ended"] * 2)
        self.assertEqual(page.evaluate("atPlay"), [0, 1, 0, 0])
        self.assertTrue(
            page.evaluate(
                "() => { const el = document.querySelector('.emg');"
                " return EMG.mount(el) === EMG.mount(el) && EMG.mount(el).state === 'ended'; }"
            )
        )
        self.check_clean(page)

    def test_waits_until_visible(self):
        page = self.open('<img width="1" height="900" alt="">' + figure())
        page.wait_for_timeout(600)
        self.assertEqual(self.states(page), ["waiting"])
        self.assertEqual(self.opacity(page), [1, 0, 0])
        page.evaluate("scrollTo(0, 900 - innerHeight + 30)")  # 200 가운데 30 만 보인다
        page.wait_for_timeout(300)
        self.assertEqual(self.states(page), ["waiting"])
        page.evaluate("document.querySelector('.emg').scrollIntoView()")
        self.wait_log(page, "ended")
        self.assertEqual(self.states(page), ["waiting", "playing", "ended"])

    def test_taller_than_the_window(self):
        """창의 네 배가 넘는 그래픽은 25% 가 보일 수 없다. 창을 채우면 시작해야 한다."""
        page = self.open(
            '<img width="1" height="900" alt="">' + figure(),
            head='<link rel="stylesheet" href="tall.css">',
        )
        page.wait_for_timeout(300)
        self.assertEqual(self.states(page), ["waiting"])
        page.evaluate("scrollTo(0, 1500)")
        self.wait_log(page, "ended")

    def test_film_404(self):
        missing = ["film.webm"]
        page = self.open(missing=missing)
        self.check_fallback(page, "error")
        page.locator(".emg-replay").click()
        self.wait_log(page, "fallback", 2)
        self.assertEqual(self.states(page), ["waiting", "fallbackerror"] * 2)
        missing.clear()  # 파일이 생긴 뒤에는 단추로 되살아난다
        page.locator(".emg-replay").click()
        self.wait_log(page, "ended")

    def test_blocked(self):
        page = self.open(script=BLOCKED)
        self.check_fallback(page, "blocked")
        self.check_clean(page)

    def test_no_frame_callback_and_melt(self):
        page = self.open(script=NO_CALLBACK + ";" + INSTANT_DECODE)
        self.check_fallback(page, "no-frame-callback")
        # 0.4초짜리 움직임이라 밖에서 기다리면 놓친다. 누른 자리에서 다음 장이 나오기 전에 붙잡는다
        caught = page.evaluate("""async () => {
            document.querySelector('.emg-replay').click();
            await null;
            const moves = document.getAnimations();
            for (const a of moves) {
                a.pause();
                a.currentTime = 200;
            }
            return moves.length;
        }""")
        self.assertGreaterEqual(caught, 2)
        first, _, last = self.opacity(page)
        self.assertAlmostEqual(first, 0.5, places=2)
        self.assertAlmostEqual(last, 0.5, places=2)
        # 두 그림에 같이 있는 반투명 그림자는 녹아드는 중간에도 옅어지지 않는다
        self.assertAlmostEqual(self.shot(page).getpixel((160, 165))[0], 127, delta=3)
        self.check_clean(page)

    def test_timeouts(self):
        silent = self.open(script=SILENT_CALLBACK)
        # 첫 장을 기다리는 동안 영상을 합성기에 올려 둔다
        # 식으로 주면 둘째 확인부터 페이지의 CSP 가 막는다. 첫 확인에 값이 없는 느린 기계에서만 드러난다
        warm = silent.wait_for_function("() => window.warm").json_value()
        self.assertEqual(warm, [1, 0.001, 0])
        self.check_fallback(silent, "timeout")
        begin = time.monotonic()
        held = self.open(held=["film.webm"])
        self.check_fallback(held, "timeout")
        self.assertGreater(time.monotonic() - begin, 3.9)
        self.assertTrue(held.held)

    def test_stalled_and_hidden(self):
        """멈춘 영상은 시간 제한에 걸리고, 가려진 탭에서 멈춘 시간은 세지 않는다."""
        stalled, away = self.open(script=PAUSED), self.open(script=AWAY)
        for page in (stalled, away):
            self.wait_log(page, "playing")
        away.evaluate("away = true")
        away.wait_for_timeout(4600)
        self.assertTrue(
            away.evaluate("""() => {
            const film = document.querySelector('video');
            return film.paused && !film.ended;
        }""")
        )
        away.evaluate("""() => {
            away = false;
            document.dispatchEvent(new Event('visibilitychange'));
            document.querySelector('video').play();
        }""")
        self.wait_log(away, "ended")
        self.assertEqual(self.states(away), ["waiting", "playing", "ended"])
        self.check_fallback(stalled, "timeout")

    def test_broken_neighbor_and_padding(self):
        """앞의 그래픽이 깨져도 뒤는 돈다. 페이지가 준 여백에도 세 장이 겹친다."""
        body = '<figure class="emg" data-emg><img src="first.webp" alt=""></figure>'
        page = self.open(body + figure(), head='<link rel="stylesheet" href="pad.css">')
        self.wait_log(page, "ended")
        self.assertIn("EMG", page.errors[0])
        boxes = page.evaluate("""() => [...document.querySelectorAll('#a > img, #a > video')]
            .map((e) => { const r = e.getBoundingClientRect();
                          return [r.x, r.y, r.width, r.height].join(); })""")
        self.assertEqual(len(set(boxes)), 1, boxes)

    def test_opaque_film(self):
        page = self.open(figure(film="opaque.webm"))
        self.check_fallback(page, "no-alpha")
        self.assertNotIn("playing", self.states(page))
        self.check_clean(page)

    def test_script_off(self):
        page = self.open(java_script_enabled=False)
        page.wait_for_timeout(300)
        shot = self.shot(page)
        self.assertEqual(shot.getpixel((250, 90)), (0, 160, 0))
        self.assertEqual(shot.getpixel((70, 90)), (255, 255, 255))
        self.assertFalse(page.locator(".emg-replay").is_visible())

    def test_script_missing_or_late(self):
        missing = self.open(missing=["player.js"])
        late = self.open(held=["player.js"])
        self.assertEqual(self.opacity(missing), [1, 0, 0])
        self.wait_last(missing)
        self.assertEqual(missing.evaluate("violations"), [])
        self.wait_last(late)
        late.held.pop().fulfill(
            status=200,
            content_type="text/javascript",
            body=(self.site / "player.js").read_text("utf-8"),
        )
        self.wait_log(late, "ended")
        self.assertEqual(self.states(late), ["ended"])
        self.wait_last(late)
        late.locator(".emg-replay").click()
        self.wait_log(late, "ended", 2)
        self.assertEqual(self.states(late), ["ended", "waiting", "playing", "ended"])

    def test_file_address(self):
        path = self.site / "index.html"
        path.write_text(PAGE.format(head="", body=figure()), "utf-8")
        context = self.browser.new_context(viewport={"width": 320, "height": 400})
        self.addCleanup(context.close)
        page = context.new_page()
        page.add_init_script(WATCH)
        page.goto(path.as_uri())
        self.wait_log(page, "ended")
        self.assertEqual(self.states(page), ["waiting", "playing", "ended"])
        self.wait_last(page)

    def test_film_from_other_origin(self):
        csp = CSP.replace("media-src 'self'", "media-src " + OTHER)
        page = self.open(figure(film=OTHER + "/film.webm"), csp=csp)
        self.wait_log(page, "ended")
        self.assertEqual(self.states(page), ["waiting", "playing", "ended"])
        self.wait_last(page)
        self.check_clean(page)

    def test_two_on_a_page(self):
        body = figure("a") + figure("b", film="gone.webm")
        page = self.open(body, head='<script src="player.js" defer></script>')
        self.wait_log(page, "ended")
        self.assertEqual(self.states(page, "a"), ["waiting", "playing", "ended"])
        self.assertEqual(self.states(page, "b"), ["waiting", "fallbackerror"])
        self.wait_last(page, "a")
        self.wait_last(page, "b")
        page.locator("#a .emg-replay").click()
        self.wait_log(page, "ended", 2)
        self.assertEqual(len(self.states(page, "a")), 6)
        self.assertEqual(len(self.states(page, "b")), 2)

    def button(self, page):
        """단추에 보이는 글. 보이지 않으면 빈 글."""
        return page.evaluate("""() => {
            const button = document.querySelector('.emg-replay');
            return getComputedStyle(button).opacity > 0 && button.checkVisibility()
                ? button.textContent : '';
        }""")

    def test_long_film_can_be_stopped(self):
        """emg: 긴 영상은 멈출 수 있음"""
        page = self.open(figure(film="long.webm", length=6))
        self.wait_log(page, "playing")
        self.assertEqual(self.button(page), "멈춤")
        page.locator(".emg-replay").click()
        self.wait_log(page, "ended")
        self.wait_last(page)
        self.assertEqual(self.button(page), "다시 보기")
        film = "document.querySelector('video')"
        self.assertTrue(page.evaluate(f"{film}.paused && {film}.currentTime < 5.5"))
        page.locator(".emg-replay").click()
        self.wait_log(page, "playing", 2)
        self.assertEqual(self.button(page), "멈춤")
        page.keyboard.press("Enter")  # 글이 바뀌어도 초점은 단추에 남아 있다
        self.wait_log(page, "ended", 2)
        self.assertEqual(self.states(page), ["waiting", "playing", "ended"] * 2)
        page.locator(".emg-replay").click()
        self.wait_log(page, "playing", 3)
        page.evaluate("EMG.mount(document.querySelector('.emg')).destroy()")
        self.assertEqual(self.button(page), "")
        self.assertEqual(page.locator(".emg-replay").text_content(), "다시 보기")
        page.evaluate("EMG.mount(document.querySelector('.emg'))")
        self.wait_log(page, "playing", 4)
        page.locator(".emg-replay").click()
        self.assertEqual(self.button(page), "다시 보기")
        self.check_clean(page)

    def test_button_words(self):
        """단추의 두 글은 마크업에서 고친다. 5초를 넘지 않으면 재생하는 동안 단추가 숨는다."""
        text = figure(film="long.webm", length=5.1)
        page = self.open(text.replace("멈춤", "Stop").replace("다시 보기", "<b>Go</b>"))
        self.wait_log(page, "playing")
        self.assertEqual(self.button(page), "Stop")
        page.locator(".emg-replay").click()
        self.assertEqual(page.locator(".emg-replay").inner_html(), "<b>Go</b>")
        short = self.open(figure(length=4.5))
        self.wait_log(short, "playing")
        self.assertEqual(short.evaluate("atPlay"), [0, 1, 0, None])

    def test_watch_page(self):
        """자동으로 다룰 수 없는 브라우저에서 재생을 보는 페이지. --watch 가 이것을 쓴다."""
        for film, want in (
            ("film.webm", (0, "투명하게 재생함")),
            ("opaque.webm", (0, "대체 그림. 까닭: no-alpha")),
        ):
            site, rows = pathlib.Path(tempfile.mkdtemp(dir=self.site)), []
            for path in self.site.glob("*.*"):
                shutil.copy(path, site)
            shutil.copy(self.site / film, site / "film.webm")
            with self.subTest(film), watcher(site, rows) as server:
                page = self.browser.new_page()
                page.goto(f"http://127.0.0.1:{server.server_port}/")
                wait_until(lambda: verdict(rows)[0] == 0, "판정이 나지 않음", 30)
                page.close()
                server.shutdown()
                self.assertEqual(verdict(rows), want)
        seen = [{"state": "playing", "corner": 255, "film": 255}, {"state": "ended"}]
        self.assertEqual(verdict(seen)[0], 1)  # 네모난 바탕이 보이는 브라우저
        self.assertEqual(verdict(seen[:1])[0], 1)
        seen[0].update(corner=0, film=0)
        self.assertEqual(verdict(seen)[0], 1)  # 아무것도 그리지 않은 브라우저

    def test_reduced_motion(self):
        """기본은 끝 그림과 단추. data-reduced="play" 를 붙인 것만 저절로 튼다."""
        still = self.open(reduced_motion="reduce")
        still.wait_for_timeout(400)
        self.assertEqual(self.states(still), ["ended"])
        self.wait_last(still)
        still.locator(".emg-replay").click()
        self.wait_log(still, "ended", 2)
        self.assertEqual(self.states(still), ["ended", "waiting", "playing", "ended"])
        still.evaluate("""() => {
            const el = document.querySelector('.emg');
            EMG.mount(el).destroy();
            EMG.mount(el);
        }""")
        self.assertEqual(self.states(still)[4:], ["ended"])
        play = figure(attrs=' data-reduced="play"')
        for body, how in ((play, "reduce"), (None, "no-preference")):
            page = self.open(body, reduced_motion=how)
            self.wait_log(page, "ended")
            self.assertEqual(self.states(page), ["waiting", "playing", "ended"])
        # 스크립트가 붙기 전의 CSS 도 같다
        for body, want in ((None, "0,0,1"), (play, "1,0,0")):
            page = self.open(body, held=["player.js"], reduced_motion="reduce")
            self.wait_opacity(page, want)
            self.assertEqual(self.states(page), [])

    def test_destroy_is_silent(self):
        page = self.open()
        self.wait_log(page, "playing")
        page.evaluate("""() => {
            const el = document.querySelector('.emg');
            window.old = EMG.mount(el);
            old.destroy();
            old.destroy();
            old.replay();
            document.querySelector('.emg-replay').click();
            el.querySelector('video').play();
        }""")
        page.wait_for_timeout(1600)
        self.assertEqual(self.states(page), ["waiting", "playing"])
        self.wait_last(page)
        self.assertFalse(page.locator(".emg-replay").is_visible())
        page.evaluate("EMG.mount(document.querySelector('.emg'))")
        self.wait_log(page, "ended")
        self.assertEqual(self.states(page), ["waiting", "playing"] * 2 + ["ended"])
        # 재생 전에 없애도 시간 제한과 첫 장 알림이 남지 않는다
        held = self.open(script=SILENT_CALLBACK)
        held.evaluate("EMG.mount(document.querySelector('.emg')).destroy()")
        held.wait_for_timeout(1000)
        self.assertEqual(self.states(held), ["waiting"])
        # 끝 그림이 없으면 보이던 장을 지우지 않는다
        bare = self.open(missing=["last.webp"])
        self.wait_log(bare, "playing")
        bare.evaluate("EMG.mount(document.querySelector('.emg')).destroy()")
        self.assertEqual(self.opacity(bare), [0, 1, 0])


class Lines(unittest.TestResult):
    """묶음 하나의 결과를 시험마다 한 줄로 낸다.

    한 줄은 다음 시험이 시작할 때나 묶음이 끝날 때 나간다. 묶음을 여닫는 데서 난 오류도 어느
    시험의 줄에든 실려야 하기 때문이다.
    """

    def __init__(self, rows):
        super().__init__()
        self.left = {r["test"]: r for r in rows}
        self.now, self.bad = None, 0

    def startTest(self, test):
        self.flush()
        super().startTest(test)
        self.now, self.begin = test._testMethodName, time.monotonic()

    def stopTest(self, test):
        super().stopTest(test)
        self.secs = time.monotonic() - self.begin

    def flush(self):
        """끝난 시험의 줄을 낸다. 그 사이에 쌓인 실패가 있으면 실패, 없고 건너뜀이 있으면 건너뜀."""
        wrong = "\n".join(text for _, text in self.failures + self.errors)
        why = "\n".join(text for _, text in self.skipped)
        self.failures, self.errors, self.skipped = [], [], []
        if self.now is None:
            return wrong, why
        self.send(self.now, wrong, why, self.secs)
        self.now = None
        return "", ""

    def send(self, test, wrong, why, secs=0.0):
        result = "fail" if wrong else "skip" if why else "ok"
        self.bad += bool(wrong) or (STRICT and why.startswith(NO_TOOL))
        tell(self.left.pop(test), result, wrong or why, secs)

    def rest(self):
        """묶음을 열지 못해 돌지 않은 시험들."""
        wrong, why = self.flush()
        for test in list(self.left):
            self.send(test, wrong or ("" if why else "시험이 돌지 않음"), why)


def run_json(rows):
    """묶음마다 돌리고 실패한 시험의 수를 돌려준다. 시험이 적는 글은 표준 오류로 보낸다."""
    bad, here = 0, sys.modules[__name__]
    with contextlib.redirect_stdout(sys.stderr):
        for group in dict.fromkeys(r["group"] for r in rows):
            mine = [r for r in rows if r["group"] == group]
            names = [f"{group}.{r['test']}" for r in mine]
            result = Lines(mine)
            unittest.defaultTestLoader.loadTestsFromNames(names, here).run(result)
            result.rest()
            bad += result.bad
    return bad


def run_text(rows):
    names = [f"{r['group']}.{r['test']}" for r in rows]
    suite = unittest.defaultTestLoader.loadTestsFromNames(names, sys.modules[__name__])
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    for case, why in result.skipped:
        print("건너뜀:", case, why)
    lacking = [why for _, why in result.skipped if why.startswith(NO_TOOL)]
    return not result.wasSuccessful() or (STRICT and lacking)


if __name__ == "__main__":
    if "--watch" in sys.argv:
        sys.exit(watch())
    run = run_json if "--json" in sys.argv else run_text
    sys.exit(1 if run(picked(WORDS)) else 0)
