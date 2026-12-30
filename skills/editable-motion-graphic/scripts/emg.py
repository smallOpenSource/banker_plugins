"""수정 가능한 모션 그래픽의 명령줄.

  python -B emg.py doctor [--json] [--smoke]       도구마다 찾은 자리와 판, 빠진 것이 막는 일.
                                                   --smoke 는 작은 장면을 끝까지 만들어 봄
  python -B emg.py init <폴더>                     예제 프로젝트를 복사
  python -B emg.py draft <폴더> [--at 초,초,..]    작은 시안, 기준 그림과의 견줌, 예상 시간
  python -B emg.py build <폴더> [--plan | --force] [--threads N]
                                                   바뀐 층과 화면만 렌더하고 합성해 out/ 을 냄

종료 코드: 0 끝남, 1 렌더나 합성 실패, 2 설정, 장면, 화면의 잘못, 3 필요한 도구가 없음.
이 파일은 표준 라이브러리만 쓴다. Pillow 와 numpy 가 없어도 doctor 가 돌아야 하기 때문이다.
문법은 파이썬 3.6 이 읽는 것만 쓴다. 옛 파이썬에서도 어느 판이 필요한지 말해야 하기 때문이다.
"""

import argparse
import contextlib
import copy
import hashlib
import html
import importlib
import json
import math
import os
import pathlib
import re
import shutil
import signal
import struct
import subprocess
import sys
import tempfile
import time
import unicodedata

import emg_page
from emg_tools import (
    HYPERFRAMES,
    NEED,
    Stop,
    ask_browser,
    ask_node,
    blocked,
    crash_help,
    ending,
    find_tools,
    hyper_env,
    hyper_note,
    need,
    pick_blender,
    python_problem,
    sandbox_help,
)

HERE = pathlib.Path(__file__).resolve().parent
ASSETS = HERE.parent / "assets"
TOP = {
    "size",
    "fps",
    "length",
    "params",
    "camera",
    "samples",
    "stillScale",
    "screens",
    "shadow",
    "film",
    "alt",
}
DEFAULTS = {
    "size": [1440, 900],
    "fps": 30,
    "length": 4.5,
    "params": {},
    "camera": {"elev": 4, "lens": 100},
    "samples": {"motion": 16, "still": 64},
    "stillScale": 1.5,
    "screens": {},
    "shadow": {"color": "#16233f", "floor": 0.8, "screen": 0.45},
    "film": {"maxBytes": 240000},
}
MEDIA = ("film.webm", "first.webp", "last.webp")
# 결과가 바뀐 build 의 마지막 줄. 작은 모델이 확인을 건너뛰고 완료라 하는 것을 막는다
CHECK_LEFT = (
    "지금 할 일: 확인 에이전트를 새로 띄워 이 결과의 판정을 받음. 줄 글은 cache/check.md 에 채워져 있음. 글자만 고쳤어도, 앞 판정이 REJECT 였어도 새로 받음. "
    "그 마지막 줄을 report --verdict 에 주면 마지막 답에 적을 글이 완성됨. 판정을 받기 전에는 완료가 아님(SKILL.md 절차 6)"
)
COPY = "마지막 답: 이 줄을 뺀 위의 글 전부를 첫 줄부터 그대로 적음. 표로 바꾸거나 골라 쓰지 않음. 덧붙일 말은 그 아래에 적음"
LINES = "report-lines.json"  # 마지막 build 의 보고에 옮길 줄과 그 결과의 번호
APPROVED = "approved.json"  # 마지막으로 모두 보고 승인받은 결과의 번호와 parts
# 승인된 뒤 화면이나 페이지만 바뀐 결과. 요청 밖의 것을 고쳐 입체 층을 다시 그리지 않게 한다
KEPT = (
    "앞의 결과 {number} 는 이미 APPROVE 를 받았다. 물건, 자리, 움직임, 카메라, 그림자는 그때 그대로다. 이번에 바뀐 것: {changed}.\n"
    "그래서 REJECT 의 까닭은 이번에 바뀐 것이 계획과 다르거나, 무엇이든 깨진 것(빈 화면, 글자 잘림, 재생 안 됨, 대체 그림 안 나옴, 위의 투명도)뿐이다. "
    "그때 그대로인 부분의 모양, 자리, 맞닿은 자리, 취향은 REJECT 의 까닭이 아니다. 항목은 모두 보되, 그런 것은 그 항목에 \"알릴 것: <본 것>\" 으로 적는다.\n"
)
REJECTED = "판정이 REJECT 임"
KEPT_REJECT = (
    "지금 할 일: REJECT 의 까닭을 나눔. 이번에 바꾼 것이나 깨진 것(빈 화면, 글자 잘림, 재생 안 됨)이면 그것만 고쳐 다시 build 하고 새로 판정받음. "
    "앞에서 승인된 그대로인 것(물건, 자리, 움직임)은 고치지 않음. 까닭이 그런 것뿐이면 build 하지 않고, 이 줄을 뺀 위의 글 전부를 마지막 답에 그대로 적고 "
    "그 까닭을 아래에 적어 사용자가 정하게 함"
)
KEPT_COPY = ". 확인 에이전트가 '알릴 것' 으로 적은 것은 고치지 않고 거기에 옮겨 적어 사용자가 정하게 함"
MIDDLE = "middle.png"  # 영상의 가운데 장. middle.json 에 어느 영상의 것인지 적는다
CHECK_FORM = HERE.parent / "references" / "check.md"  # 확인 에이전트에게 줄 글의 틀
CHECK_DIR = "emg-check-"  # 확인 에이전트가 쓰는 시스템 임시 폴더의 이름 앞
CHECK_MARK = "check-dir.json"  # cache/ 에는 그 폴더의 자리, 그 폴더에는 어느 프로젝트의 것인지
# 못 본 항목에 적을 수 있는 이름과 그 다른 꼴. references/check.md 의 1부터 4까지
ITEMS = {
    "첫 그림과 끝 그림": "첫 그림과 끝 그림",
    "가운데 장": "가운데 장",
    "영상 가운데 장": "가운데 장",
    "재생": "재생",
    "대체 그림": "대체 그림",
    "대체": "대체 그림",
}
ASKED = "asked.json"  # 이 결과의 판정을 까닭마다 몇 번 다시 받게 했는지
# 까닭마다 다시 받는 횟수의 끝, 그 전의 마지막 줄, 끝난 뒤의 마지막 줄
ASK = {
    "names": (
        2,
        "지금 할 일: 판정한 확인 에이전트에게 이어서 마지막 줄만 다시 받음. 이을 수 없으면 새로 띄움. build 는 다시 하지 않음. "
        "넘길 글: 'cache/check.md 의 못 본 항목 규칙을 다시 읽고 마지막 줄만 다시 적을 것. 네 항목 가운데 못 본 것이 있으면 그 이름을 적을 것'. "
        "받은 줄은 고치지 않고 report --verdict 에 줌. 사용자에게 묻지 않음",
        "- 못 본 항목이 바르게 적힌 판정을 다시 받지 못함. 완료가 아님",
    ),
    "unseen": (
        1,
        "지금 할 일: 같은 결과로 확인 에이전트를 한 번 더 새로 띄워 처음부터 모두 판정받음. 줄 글은 cache/check.md 에 채워져 있음. build 는 다시 하지 않음. "
        "받은 줄은 고치지 않고 report --verdict 에 줌. 사용자에게 묻지 않음",
        "- 판정을 다시 받아도 못 본 항목이 남음. 완료가 아님",
    ),
}
PAGE_FILES = ("player.js", "player.css", "index.html")
# HyperFrames 는 모르는 글꼴을 Google Fonts 에서 받으면서 화면의 글자를 주소에 싣는다.
# 닫힌 프록시를 줘서 node 가 밖으로 나가는 길을 막는다. 자기 PC 안의 주소는 그대로 둔다.
# 화면을 그리는 브라우저는 이 값을 읽지 않으므로 CSP 로 따로 막는다.
CLOSED = {
    "HYPERFRAMES_NO_TELEMETRY": "1",
    "HYPERFRAMES_NO_UPDATE_CHECK": "1",
    "HYPERFRAMES_NO_AUTO_INSTALL": "1",
    # 없으면 check 뒤에 다음 부름을 기다리는 node 와 브라우저가 5분 동안 남는다
    "CI": "1",
    "DO_NOT_TRACK": "1",
    "NODE_USE_ENV_PROXY": "1",
    **{
        k: "http://127.0.0.1:9"
        for k in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy")
    },
    "NO_PROXY": "127.0.0.1,localhost,::1,[::1]",
    "no_proxy": "127.0.0.1,localhost,::1,[::1]",
}
CSP = (
    "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:; frame-src 'none'; "
    "worker-src blob:"
)
NOT_SCENE = (
    "project.json",
    "screens",
    "cache",
    "out",
)  # 고쳐도 장면을 다시 열지 않는 것
DONE = "done.json"  # 화면 그림의 이름과 크기. 이것과 폴더가 같아야 다 있는 것이다
CHECKED = "checked.json"  # 시안에서 살펴 잘못이 없던 화면의 키와 시각
DRAFT_WIDTH, DRAFT_SAMPLES = 480, 8
# Blender 가 그리는 동안 쥐는 잠금. 도구가 강제로 끝나도 남은 Blender 와 함께 그리지 않게 한다
RENDER_LOCK, RENDER_WAIT = ".render.lock", 10
STILL_RENDERING = "앞 실행의 Blender 가 아직 끝나지 않음. 끝난 뒤 다시 실행할 것"
STALL = 1200  # 자세 하나나 그림 한 장을 기다리는 초
TICK = 5  # 진행 줄의 간격(초)
SPARE = min(1024, max(1, (os.cpu_count() or 4) * 3 // 4))  # Blender 가 쓸 스레드
# 줄 끝을 LF 로 고쳐 해시하는 파일. git 이 OS 마다 줄 끝을 바꿔도 캐시가 이어지게 한다
TEXT = {".py", ".html", ".css", ".js", ".json", ".svg"}


# ---- 자식 프로세스 ----


def _low(args, kw):
    """창 없이, 낮은 우선순위로. OS 마다 갈리는 곳은 여기뿐이다."""
    args = [str(a) for a in args]
    if os.name == "nt":
        kw["creationflags"] = (
            subprocess.CREATE_NO_WINDOW | subprocess.BELOW_NORMAL_PRIORITY_CLASS
        )
        if args[0].lower().endswith((".cmd", ".bat")):
            args = " ".join(
                f'"{a}"' for a in args
            )  # cmd 는 따옴표 밖의 & 에서 명령을 나눈다
    elif shutil.which("nice"):
        args = ["nice", "-n", "10", *args]
    cells = {**os.environ, **CLOSED, **kw.get("env", {})}
    kw["env"] = {k: v for k, v in cells.items() if v is not None}  # None 은 뺀다
    return args, kw


class Halted(BaseException):
    """SIGTERM 이나 SIGHUP 을 받음. Stop 을 잡고 이어 가는 곳에 걸리지 않게 Exception 이 아니다."""

    code, message = 1, "멈춤 신호를 받음"


_signal = {"got": False, "starting": False}


def _halt(*_):
    """첫 신호만 던진다. timeout 은 신호를 두 번 보내므로, 둘째가 자식을 끝내는 일을 끊지 않게 한다."""
    first, _signal["got"] = not _signal["got"], True
    if first and not _signal["starting"]:
        raise Halted


def _catch_signals():
    """macOS 와 Linux 에서 신호로 끝날 때도 자식을 끝내고 나간다. nohup 처럼 무시하게 한 신호는 둔다."""
    for name in () if os.name == "nt" else ("SIGTERM", "SIGHUP"):
        number = getattr(signal, name)
        if signal.getsignal(number) != signal.SIG_IGN:
            signal.signal(number, _halt)


@contextlib.contextmanager
def _child(args, kw, stderr=subprocess.PIPE):
    """자식 하나를 띄운다. 끝나기 전에 예외나 신호가 오면 자식을 끝내고 나간다."""
    args, kw = _low(args, kw)
    p = None
    _signal["starting"] = True  # 띄우는 동안 던지면 PID 를 몰라 자식이 남는다
    try:
        p = subprocess.Popen(
            args,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=stderr,
            text=True,
            encoding="utf-8",
            errors="replace",
            **kw,
        )
        _signal["starting"] = False
        if _signal["got"]:
            raise Halted
        yield p
        p.wait()
    except BaseException:
        if p:
            _end(p)
        raise
    finally:
        _signal["starting"] = False
        if p:
            with p:  # 파이프를 닫고 거둔다
                pass


def run_quiet(args, timeout=None, **kw):
    with _child(args, kw) as p:
        out, err = p.communicate(timeout=timeout)
    return subprocess.CompletedProcess(p.args, p.returncode, out, err)


def _end(p):
    """띄운 자식 하나를 끝낸다. Windows 는 그 아래까지 끝낸다. .cmd 만 끝내면 node 가 출력을 쥐고 남는다."""
    if os.name == "nt":
        subprocess.run(
            ["taskkill", "/PID", str(p.pid), "/T", "/F"],
            capture_output=True,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
    p.kill()


def _seconds(name, default):
    """환경변수로 바꿀 수 있는 초."""
    text = os.environ.get(name)
    if not text:
        return default
    try:
        value = float(text)
    except ValueError:
        value = 0
    if not 1 <= value <= 10**6:
        raise Stop(2, f"환경변수 {name} 은 1 이상의 초여야 함. 지금은 {text!r}")
    return value


def tool_limit(frames):
    """HyperFrames 와 ffmpeg 에 그림 frames 장의 일을 맡길 때 기다리는 초."""
    return _seconds("EMG_TOOL_LIMIT", 300 + 10 * frames)


# ---- 도구 ----


def _ask(name, exe, *words, timeout=120, env=None):
    """도구에게 짧게 묻는다. 답하지 못하면 실행할 수 없는 도구로 본다."""
    try:
        return run_quiet([exe, *words], timeout=timeout, env=env or {})
    except (OSError, subprocess.TimeoutExpired) as e:
        raise Stop(3, f"{name}: 실행하지 못함: {exe}: {e}") from e


def has_alpha(ffmpeg):
    """투명 VP9 를 만들 수 있는 ffmpeg 인지."""
    done = _ask("ffmpeg", ffmpeg, "-hide_banner", "-h", "encoder=libvpx-vp9")
    return "yuva420p" in done.stdout.split()


def version(name, exe):
    """도구의 판. 읽지 못하면 실행할 수 없는 도구로 본다."""
    ff = name.startswith("ff")
    done = _ask(name, exe, "-version" if ff else "--version")
    # ffmpeg 의 개발판은 이름이 숫자가 아니다. 뒤에 나오는 gcc 의 판을 읽지 않게 한다
    hit = re.search(
        r"version n?(\d+\.\d+(?:\.\d+)?|\S+)" if ff else r"(\d+\.\d+(?:\.\d+)?)",
        done.stdout,
    )
    if not hit:
        why = f"{name}: 판을 읽지 못함(종료 {done.returncode}): {exe}"
        raise Stop(3, why + blocked(done.returncode, exe))
    return hit[1]


def hyper_version(tools):
    """(HyperFrames 의 판, 그것을 돌리는 node 의 판). 받아 주지 않는 node 면 멈춘다."""
    node, _ = ask_node(tools, _ask)  # 닫힌 프록시를 모르는 node 로는 판도 묻지 않는다
    return version("hyperframes", tools["hyperframes"]), node


def smoke():
    """자가 점검 모듈. 이 파일을 가져오므로 쓸 때 부른다."""
    return importlib.import_module("emg_smoke")


def comp():
    """합성 모듈. Pillow 나 numpy 가 없으면 여기서 멈춘다."""
    try:
        return importlib.import_module("emg_comp")
    except ModuleNotFoundError as e:
        name = {"PIL": "Pillow", "numpy": "numpy"}.get((e.name or "").split(".")[0])
        if not name:
            raise
        raise Stop(3, f"{name} 가 없음. {NEED[name]}") from e


def _checks(tools):
    """doctor 가 살피는 차례. 이름마다 (판, 자리, 알릴 글)을 답하거나 멈추는 함수."""

    def plain(name):
        return version(name, need(tools, name)), tools[name], ""

    def blender():
        got = pick_blender(_ask)
        return got["version"], got["program"], ". ".join(got["notes"])

    def hyperframes():
        found, _ = hyper_version(tools)
        return found, tools["hyperframes"], hyper_note(found)

    def ffmpeg():
        found = plain("ffmpeg")
        if not has_alpha(found[1]):
            raise Stop(3, NEED["ffmpeg"])
        return found

    def browser():
        ask_node(tools, _ask)
        return "", ask_browser(tools, _ask), ""

    def package(module):
        found = importlib.import_module(module)
        return found.__version__, found.__file__, ""

    return {
        "blender": blender,
        "node": lambda: (*ask_node(tools, _ask), ""),
        "hyperframes": hyperframes,
        "browser": browser,
        "ffmpeg": ffmpeg,
        "ffprobe": lambda: plain("ffprobe"),
        "Pillow": lambda: package("PIL"),
        "numpy": lambda: package("numpy"),
    }


def _tool_rows():
    tools, rows = find_tools(), []
    for name, check in _checks(tools).items():
        row = {
            "name": name,
            "path": tools.get(name),
            "version": None,
            "ok": False,
            "blocks": NEED[name],
        }
        try:
            row["version"], row["path"], warning = check()
            row["ok"] = True
            if warning:
                row["warning"] = warning
        except Stop as e:
            row["blocks"] = e.message
        except ImportError:
            pass
        rows.append(row)
    return rows


def doctor(as_json, with_smoke=False):
    rows = _tool_rows()
    for name, why in smoke().rows() if with_smoke else ():
        row = {"name": name, "path": None, "version": None, "ok": not why}
        rows.append({**row, "blocks": why})
    if as_json:
        print(json.dumps(rows, ensure_ascii=False, indent=1))
    else:
        for r in rows:
            found = f"{r['version'] or ''} {r['path'] or '통과'}".strip()
            state = found if r["ok"] else f"쓸 수 없음. {r['blocks']}"
            print(f"{r['name']}: {state}", r.get("warning", ""))
    return 0 if all(r["ok"] for r in rows) else 3


# ---- 설정 ----


def _bad(where, why):
    raise Stop(2, f"project.json 의 {where}: {why}")


def _number(v, where, low, high, whole=False):
    kind = int if whole else (int, float)
    if isinstance(v, bool) or not isinstance(v, kind) or not low <= v <= high:
        _bad(
            where,
            f"{low} 에서 {high} 사이의 {'정수' if whole else '수'}여야 함. 지금은 {v!r}",
        )
    return v


def _size(v, where):
    if not isinstance(v, list) or len(v) != 2:
        _bad(where, "[가로, 세로] 여야 함")
    for n in v:
        _number(n, where, 16, 8192, whole=True)
        if n % 2:
            _bad(where, f"짝수여야 함. 지금은 {n}")
    return v


def _known(given, allowed, where):
    if not isinstance(given, dict):
        _bad(where or "맨 위", "{ } 묶음이어야 함")
    for key in given:
        if key not in allowed:
            _bad(
                f"{where}.{key}".lstrip("."),
                "모르는 칸. 쓸 수 있는 칸: " + ", ".join(sorted(allowed)),
            )


# 수를 적는 칸: 작은 쪽, 큰 쪽, 정수만인지
NUMBERS = {
    "fps": (1, 60, True),
    "length": (0.1, 60, False),
    "camera.elev": (-80, 80, False),
    "camera.lens": (10, 500, False),
    "samples.motion": (1, 4096, True),
    "samples.still": (1, 4096, True),
    "stillScale": (1, 4, False),
    "shadow.floor": (0, 1, False),
    "shadow.screen": (0, 1, False),
    "film.maxBytes": (1000, 10**9, True),
}


def _read_config(path):
    """적은 칸을 기본값 위에 얹는다. 오타가 말없이 기본값이 되지 않게 모르는 칸은 막는다."""
    try:
        raw = json.loads(path.read_text("utf-8-sig"))
    except (ValueError, UnicodeDecodeError) as e:
        raise Stop(2, f"project.json 을 읽지 못함: {e}") from e
    _known(raw, TOP, "")
    cfg = copy.deepcopy(DEFAULTS)
    for key, value in raw.items():
        if key in ("camera", "samples", "shadow", "film"):
            _known(value, DEFAULTS[key], key)
            cfg[key].update(value)
        else:
            cfg[key] = value
    return cfg


def load_config(root):
    """project.json 을 읽어 검사하고 기본값을 채운다."""
    root = pathlib.Path(root)
    path = root / "project.json"
    if not path.is_file():
        raise Stop(2, f"project.json 이 없음: {root}")
    cfg = _read_config(path)
    _size(cfg["size"], "size")
    for where, limits in NUMBERS.items():
        group, _, key = where.rpartition(".")
        _number((cfg[group] if group else cfg)[key], where, *limits)
    for where in ("params", "screens"):
        if not isinstance(cfg[where], dict):
            _bad(where, "{ } 묶음이어야 함")
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", str(cfg["shadow"]["color"])):
        _bad("shadow.color", "#rrggbb 꼴이어야 함")
    if not isinstance(cfg.get("alt"), str) or not cfg["alt"].strip():
        _bad("alt", "끝 그림을 설명하는 글이 필요함")
    for name, s in cfg["screens"].items():
        cfg["screens"][name] = _screen(root, name, s)
    if not (root / "scene.py").is_file():
        raise Stop(2, f"scene.py 가 없음: {root}")
    return cfg


def _screen(root, name, s):
    where = f"screens.{name}"
    if not re.fullmatch(r"[A-Za-z0-9_-]+", name):
        _bad(where, "이름은 영문자, 숫자, _ 와 - 만")
    _known(s, {"src", "size", "start"}, where)
    src = s.get("src")
    parts = pathlib.PurePosixPath(src).parts if isinstance(src, str) else ()
    # 화면이 screens/ 밖에 있으면 글자만 고쳐도 입체 층의 소스가 바뀐 것으로 잡힌다
    if len(parts) < 2 or parts[0] != "screens" or ".." in parts or "\\" in src:
        _bad(
            where + ".src", "screens/<이름>/index.html 이나 screens/<이름>.png 여야 함"
        )
    path = root / src
    if not path.is_file():
        _bad(where + ".src", f"파일이 없음: {src}")
    start = _number(s.get("start", 0), where + ".start", 0, 60)
    if path.suffix.lower() == ".png":
        size = _png_size(path, where)
        if s.get("size", size) != size:
            _bad(
                where + ".size",
                f"그림의 크기 {size} 와 다름. PNG 화면에는 적지 않아도 됨",
            )
        return {"src": src, "size": size, "start": start}
    if path.name != "index.html" or len(parts) < 3:
        _bad(where + ".src", "HTML 화면은 screens/<이름>/index.html 이어야 함")
    size = _size(s.get("size"), where + ".size")
    _check_html(path, size, where)
    return {"src": src, "size": size, "start": start}


def _png_size(path, where):
    """그림의 크기. 잘린 그림이 렌더를 마친 뒤에야 드러나지 않게 끝까지 풀어 본다."""
    head = path.read_bytes()[:24]
    if len(head) < 24 or head[:8] != b"\x89PNG\r\n\x1a\n":
        _bad(where + ".src", f"PNG 파일이 아니거나 잘렸음: {path.name}")
    with contextlib.suppress(ImportError):  # Pillow 가 없으면 합성에 앞서 3 으로 멈춘다
        image = importlib.import_module("PIL.Image")
        try:
            with image.open(path, formats=["PNG"]) as opened:
                opened.verify()  # 뒤가 0 으로 채워진 파일은 푸는 것만으로 드러나지 않는다
            with image.open(path, formats=["PNG"]) as opened:
                opened.load()
        except Exception as e:
            _bad(where + ".src", f"깨진 PNG 임: {path.name} ({e})")
    return list(struct.unpack(">II", head[16:24]))


def _check_html(path, size, where):
    """화면 폴더 밖을 읽는 화면은 다른 PC 에서 달라지고, 화면 키가 그 변화를 알지 못한다."""
    try:
        root = emg_page.root_cells(path.read_text("utf-8"))
    except UnicodeDecodeError:
        _bad(where + ".src", "index.html 을 UTF-8 로 저장해야 함")
    if not root.get("data-composition-id") or duration(path) <= 0:
        _bad(
            where,
            "index.html 의 루트에 data-composition-id 와 0 보다 큰 data-duration 이 필요함",
        )
    for name, value in (("data-width", size[0]), ("data-height", size[1])):
        if root.get(name) != str(value):
            _bad(
                where + ".size",
                f"index.html 의 {name} 와 다름: {root.get(name)}, {value}",
            )
    home = path.parent.resolve()
    files = {
        f: f.read_text("utf-8-sig", "replace")
        for f in _files(home)
        if f.suffix.lower() in (".html", ".css", ".svg")
    }
    why = emg_page.trouble(home, files)
    if why:
        _bad(where, why)


def duration(path):
    text = pathlib.Path(path).read_text("utf-8")
    try:
        return float(emg_page.root_cells(text).get("data-duration") or 0)
    except ValueError:
        return 0


# ---- 키 ----


def _sha(*parts):
    h = hashlib.sha256()
    for p in parts:
        data = p if isinstance(p, bytes) else json.dumps(p, sort_keys=True).encode()
        h.update(str(len(data)).encode() + b":" + data)
    return h.hexdigest()[:32]


def _files(folder, skip=()):
    """폴더의 파일. 점으로 시작하는 것과 파이썬 캐시는 뺀다."""
    out = []
    for p in sorted(pathlib.Path(folder).rglob("*")):
        parts = p.relative_to(folder).parts
        hidden = any(x.startswith(".") or x == "__pycache__" for x in parts)
        if p.is_file() and not hidden and parts[0] not in skip:
            out.append(p)
    return out


def _content(path):
    """파일의 내용. 글 파일은 줄 끝을 LF 로 고쳐 본다."""
    data = path.read_bytes()
    return data.replace(b"\r\n", b"\n") if path.suffix.lower() in TEXT else data


def _tree(folder, skip=()):
    """파일마다 [이름, 내용의 해시]. OS 마다 다른 파일 차례, 줄 끝, 한글 이름의 꼴에 기대지 않는다."""
    folder, rows = pathlib.Path(folder), []
    for p in _files(folder, skip):
        name = unicodedata.normalize("NFC", p.relative_to(folder).as_posix())
        rows.append([name, hashlib.sha256(_content(p)).hexdigest()])
    return sorted(rows)


def source_key(root, cfg, blender):
    """입체 층에 닿는 것 전부. 같으면 장면을 열지 않는다."""
    part = {
        k: cfg[k]
        for k in ("size", "fps", "length", "params", "camera", "samples", "stillScale")
    }
    part["screens"] = {n: s["size"] for n, s in cfg["screens"].items()}
    files = _tree(root, skip=NOT_SCENE)
    return _sha(part, files, _content(HERE / "emg_blend.py"), blender)


def screen_key(folder, fps, hyperframes):
    return _sha(_tree(folder), fps, hyperframes)


def _copy(folder, to, skip=()):
    """렌더할 사본. 렌더하는 동안 원본을 고쳐도 그림과 키가 같은 내용에서 나온다."""
    for p in _files(folder, skip):
        target = to / p.relative_to(folder)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(p, target)
    return to


HEAD = re.compile(
    r"\ufeff?(?:\s|<!--.*?-->|<!doctype[^>]*>|<html(?:\s[^>]*)?>)*"
    r"(?:<head(?:\s[^>]*)?>)?",
    re.I | re.S,
)


def _close_page(folder):
    """화면 사본이 바깥 주소를 읽지 못하게 하고, 잘못을 콘솔에 적게 하고, 쓰지 않는 타임라인을
    기다리지 않게 한다."""
    page = folder / "index.html"
    text = page.read_text("utf-8")
    top = HEAD.match(text)
    meta = f'<meta http-equiv="Content-Security-Policy" content="{CSP}">'
    text = text[: top.end()] + meta + emg_page.WATCH + text[top.end() :]
    if not any(b"__timelines" in f.read_bytes() for f in _files(folder)):
        text = re.sub(
            r"(\sdata-composition-id\s*=)", r" data-no-timeline\1", text, count=1
        )
    page.write_text(text, "utf-8", newline="")


# ---- 프로젝트 하나 ----


class Project:
    def __init__(self, root):
        self.root = pathlib.Path(root).resolve()
        self.cfg = load_config(self.root)
        self.cache, self.out = self.root / "cache", self.root / "out"
        self.layers = self.cache / "layers"
        self.tools = find_tools()
        self.notes = []
        self.plan = _read_json(self.cache / "plan.json")
        self.report = _read_json(self.out / "report.json")
        self.picked, self.blender_ready = None, False  # 쓸 Blender 와, 살펴보았는지
        self.hyper = self.hyper_lost = None  # 판과, 쓸 수 없는 까닭
        self.node = ""
        self.hyper_env = {}
        self.keys = {}
        self.stall = _seconds("EMG_STALL", STALL)
        tool_limit(0)  # 잘못 적은 초는 오래 걸리는 렌더보다 먼저 알린다

    # 화면

    def html_screens(self):
        return {
            n: self.root / s["src"]
            for n, s in self.cfg["screens"].items()
            if s["src"].endswith(".html")
        }

    def hyper_version(self):
        """HyperFrames 의 판. 쓸 수 없는 PC 에서는 plan.json 에 적힌 판으로 화면 키를 계산한다."""
        if self.hyper is None:
            try:
                self.hyper, self.node = hyper_version(self.tools)
            except Stop as e:
                self.hyper, self.hyper_lost = self.plan.get("hyperframes") or "", e
                self.notes.append(
                    f"HyperFrames 를 쓸 수 없어 적힌 판({self.hyper or '없음'})으로 판정함. "
                    + e.message
                )
        return self.hyper

    def need_hyper(self, force=False):
        """HTML 화면을 그릴 도구가 모두 도는지. 오래 걸리는 일에 앞서 본다.

        돌려 보지 않은 판이면 자가 점검부터 한다. force 면 아는 판도 점검한다.
        """
        self.hyper_version()
        if self.hyper_lost:
            raise self.hyper_lost
        if self.hyper_env:
            return
        browser = ask_browser(self.tools, _ask)
        for name in ("ffmpeg", "ffprobe"):
            version(name, need(self.tools, name))
        env = hyper_env(browser, self.tools)
        if force or self.hyper != HYPERFRAMES:
            smoke().hyper(self, env, force)
            self.notes += filter(None, [hyper_note(self.hyper)])
        self.hyper_env = env

    def run_hyper(self, *words, frames):
        """HyperFrames 를 부른다. frames 는 그릴 장 수."""
        return run_quiet(
            [self.tools["hyperframes"], *words],
            timeout=tool_limit(frames),
            env=self.hyper_env,
        )

    def screen_folder(self, path):
        """렌더한 그림의 자리. 한 번 실행하는 동안은 처음 읽은 내용의 자리를 쓴다."""
        if path not in self.keys:
            self.keys[path] = screen_key(
                path.parent, self.cfg["fps"], self.hyper_version()
            )
        return self.cache / "screens" / self.keys[path]

    def screen_ready(self, path):
        """그림이 빠짐없이 있는가. 지우거나 옮기다 끊긴 폴더는 다시 렌더한다."""
        home = self.screen_folder(path)
        done = _read_json(home / DONE)
        return bool(done) and done == _sizes(home)

    def stale_screens(self):
        return {
            n: p for n, p in self.html_screens().items() if not self.screen_ready(p)
        }

    def render_screens(self):
        """빠진 화면만 연속 그림으로. 화면마다 {새로 그렸는지, 장 수, 초}."""
        rows = {}
        self.keys.clear()  # 도구를 살피는 동안 고친 화면은 지금 내용으로 렌더한다
        for name, path in self.html_screens().items():
            home = self.screen_folder(path)
            t0, new = time.time(), not self.screen_ready(path)
            if new:
                self.render_screen(name, path, home)
            old = self.report.get("screens", {}).get(name, {})
            secs = round(time.time() - t0, 1) if new else old.get("secs")
            rows[name] = {
                "new": new,
                "frames": len(list(home.glob("*.png"))),
                "secs": secs,
            }
        return rows

    def render_screen(self, name, path, home):
        """화면 하나. 장 수를 확인하고 목록을 적은 뒤 폴더째 home 으로 옮긴다."""
        self.need_hyper()  # 살핀 뒤에 고친 화면이면 아직 보지 않았다
        fps = self.cfg["fps"]
        print(f"화면 {name} 렌더 중. {self.screen_frames(path)}장", flush=True)
        home.parent.mkdir(parents=True, exist_ok=True)
        with scratch(self.cache) as tmp:
            page, seq = _copy(path.parent, tmp / "page"), tmp / "seq"
            if screen_key(page, fps, self.hyper) != home.name:
                raise Stop(
                    1, f"화면 {name} 의 파일이 실행하는 동안 바뀜. 다시 실행할 것"
                )
            _close_page(page)
            sequence = ["--format", "png-sequence", "-f", fps, "-w", 1, "--quiet"]
            frames = self.screen_frames(path)
            r = self.run_hyper("render", page, "-o", seq, *sequence, frames=frames)
            why = emg_page.render_error(r.stdout + "\n" + r.stderr, page)
            if why:
                raise Stop(2, f"화면 {name} 에 잘못이 있음. {why}")
            got = len(list(seq.glob("*.png"))) if seq.is_dir() else 0
            if r.returncode or abs(got - frames) > 1:
                said = ending(r.stdout + "\n" + r.stderr)
                why = f"화면 {name} 렌더 실패. {sandbox_help(said)}나온 그림 {got}장"
                raise Stop(1, f"{why}\n{said}")
            _write(seq / DONE, json.dumps(_sizes(seq)))
            _remove(home)
            os.replace(seq, home)

    def screen_frames(self, path):
        return max(1, round(duration(path) * self.cfg["fps"]))

    def screen_times(self, name, times):
        """영상의 시각마다 그 화면의 시각. 화면의 끝을 지나면 마지막 그림의 것."""
        s = self.cfg["screens"][name]
        end = max(0, duration(self.root / s["src"]) - 1 / self.cfg["fps"])
        return [round(min(max(t - s["start"], 0), end), 3) for t in times]

    def screen_at(self, t):
        """영상의 t 초에 화면마다 쓸 그림. 화면의 끝을 지나면 마지막 그림."""
        out = {}
        for name, s in self.cfg["screens"].items():
            path = self.root / s["src"]
            if s["src"].endswith(".html"):
                seq = _listing(self.screen_folder(path))
                i = round((t - s["start"]) * self.cfg["fps"])
                path = seq[min(max(i, 0), len(seq) - 1)]
            out[name] = path
        return out

    # 입체 층

    def shots(self):
        cfg = self.cfg
        count = round(cfg["length"] * cfg["fps"]) + 1
        motion, still = cfg["samples"]["motion"], cfg["samples"]["still"]
        rows = [
            {"id": f"f{i:04d}", "t": i / cfg["fps"], "scale": 1.0, "samples": motion}
            for i in range(count)
        ]
        end = rows[-1]["t"]
        for name, t in (("first", 0.0), ("last", end)):
            rows.append(
                {"id": name, "t": t, "scale": cfg["stillScale"], "samples": still}
            )
        return rows

    def broken(self):
        """적어 둔 것과 크기가 다른 층의 파일 이름. 복사하다 끊긴 캐시에 남는다."""
        written, now = self.plan.get("sizes", {}), _sizes(self.layers)
        return {n for n, size in now.items() if written.get(n, size) != size}

    def missing(self, plan):
        """plan 에서 새로 그려야 할 그림: {지문: (층 이름, 정지 그림인지)}."""
        out, good = {}, _sizes(self.layers).keys() - self.broken()
        for sid, shot in plan["shots"].items():
            for layer, key in shot["layers"].items():
                if f"{key}.png" not in good:
                    out.setdefault(key, (layer, sid in ("first", "last")))
        return out

    def current(self):
        """적힌 계획이 지금 소스와 맞는가. 쓸 수 있는 Blender 가 없으면 적힌 판으로 견준다."""
        if not self.plan.get("source"):
            return False
        written = self.plan["blender"]
        try:
            self.blender = self.pick()["version"]
        except Stop as e:
            self.blender = written
            self.notes.append(
                f"Blender 를 쓸 수 없어 적힌 판({written})으로 판정함. {e.message}"
            )
        return self.plan["source"] == source_key(self.root, self.cfg, self.blender)

    def pick(self):
        """쓸 Blender. 이 프로젝트를 그린 판이 있으면 그것이 먼저다."""
        if not self.picked:
            self.picked = pick_blender(_ask, self.plan.get("blender") or "")
        return self.picked

    def need_blender(self, force=False):
        """쓸 Blender 의 자리. 오래 걸리는 일에 앞서 본다.

        돌려 보지 않은 판이면 자가 점검부터 한다. force 면 아는 판도 점검한다.
        """
        got = self.pick()
        if not self.blender_ready:
            if force or not got["tested"]:
                smoke().blender(self, force)
            self.notes += got["notes"]
            self.blender_ready = True
        self.blender = got["version"]
        return got["program"]

    def blend(self, shots, render, cache, threads, match=None):
        """Blender 를 한 번 부른다. 진행 줄을 옮겨 적고 result.json 의 내용을 돌려준다.

        사본을 렌더하고 그 사본의 소스 키를 source 에 담는다.
        """
        exe = self.need_blender()
        cache.mkdir(parents=True, exist_ok=True)
        with scratch(self.cache) as tmp:
            source = _copy(self.root, tmp / "source", NOT_SCENE)
            job = {
                "scene": str(source / "scene.py"),
                "config": self.cfg,
                "shots": shots,
                "cache": str(cache),
                "render": render,
                "result": str(tmp / "result.json"),
                "match": str(match) if match else None,
                "stall": self.stall,
            }
            (tmp / "job.json").write_text(json.dumps(job), "utf-8")
            ask = [tmp / "job.json", self.cache / RENDER_LOCK]
            code, tail = _run_blender(exe, threads, ask, source)
            if "EMG-BUSY" in tail:
                raise Stop(1, STILL_RENDERING)
            _check_stall(tmp, self.stall)
            result = _read_json(tmp / "result.json")
            result["source"] = source_key(source, self.cfg, result.get("blender"))
        if result.get("error"):
            raise Stop(result["error"]["code"], result["error"]["message"])
        if code or not result.get("shots"):
            said = "\n".join([*tail[-15:], crash_help(code, "\n".join(tail))])
            raise Stop(1, f"Blender 가 {code} 로 끝남\n{said}".rstrip())
        return result

    def scan(self, render, threads, match=None):
        """장면을 열어 계획을 새로 만든다. render 가 none 이 아니면 plan.json 에 적는다."""
        if render != "none":
            for name in self.broken():  # 있는 파일은 다시 그리지 않으므로 먼저 치운다
                (self.layers / name).unlink()
        result = self.blend(self.shots(), render, self.layers, threads, match)
        plan = {
            "source": result["source"],
            "blender": result["blender"],
            "shots": result["shots"],
            "files": result["files"],
            "hyperframes": self.hyper or self.plan.get("hyperframes"),
        }
        self.blender = result["blender"]
        if render != "none":
            self.save_plan({**plan, "sizes": _sizes(self.layers)})
        return plan, result

    def fill_plan(self):
        """적힌 계획에 HyperFrames 의 판과, 옛 계획에 없는 층의 크기를 채운다."""
        plan = {"sizes": _sizes(self.layers), **self.plan}
        if self.hyper:
            plan["hyperframes"] = self.hyper
        if plan != self.plan:
            self.save_plan(plan)

    def save_plan(self, plan):
        self.plan = plan
        _write(self.cache / "plan.json", json.dumps(plan))


def _run_blender(exe, threads, ask, folder):
    """Blender 를 창 없이 돌린다. ask 는 일을 적은 파일과 잠금. (종료 코드, 마지막 출력).

    장면의 상대 경로가 부른 사람의 폴더가 아니라 소스의 사본(folder)에서 풀리게 한다.
    """
    # --python-exit-code 가 없으면 장면이 실패해도 Blender 는 0 으로 끝난다
    head = [exe, "-b", "-noaudio", "--factory-startup", "--python-exit-code", 1]
    script = ["--python", HERE / "emg_blend.py", "--", *ask]
    tail = []
    # 사용자의 OCIO 가 넘어가면 색이 달라진다
    kw = {"cwd": folder, "env": {"OCIO": None}}
    with _child([*head, "-t", threads, *script], kw, subprocess.STDOUT) as p:
        _follow(p.stdout, tail)
    return p.returncode, tail


def _follow(lines, tail):
    """`EMG <층> <끝난 장>/<전체 장> <초>` 와 `EMG-SCAN <살핀 자세>/<전체>` 만 옮겨 적는다."""
    t0 = last = time.time()
    for line in lines:
        tail.append(line.rstrip())
        del tail[:-60]
        hit = re.match(r"EMG(?:-SCAN| (\S+)) (\d+)/(\d+)", line)
        if not hit:
            continue
        layer, done, total = hit[1], int(hit[2]), int(hit[3])
        if time.time() - last <= TICK and not (layer and done == total):
            continue
        last = time.time()
        if layer:
            left = (last - t0) / done * (total - done)
            print(f"층 {layer} {done}/{total}장, 남은 시간 약 {left:.0f}초", flush=True)
        else:
            print(f"자세 {done}/{total}개 살핌", flush=True)


def _check_stall(tmp, limit):
    """Blender 가 멈춰 스스로 끝났으면 멈춘 자리를 말한다. 자리는 faulthandler 가 적은 글에서 읽는다."""
    with contextlib.suppress(OSError):
        text = (tmp / "stall.md").read_text("utf-8", "replace")
        if text:
            # 가장 안쪽의 줄이 먼저 나온다. 폴더의 한글은 풀어 적혀 있어 작업 폴더의 이름으로 찾는다
            mine = re.escape(tmp.name) + r"[\\/]source[\\/]"
            hit = re.search(rf'File "[^"\n]*{mine}([^"\n]+)", line (\d+)', text)
            at = f"{hit[1]} {hit[2]}줄에서 " if hit else ""
            raise Stop(
                1,
                f"{at}{limit:g}초 동안 끝나지 않아 Blender 를 끝냄. 끝나지 않는 반복이 "
                "아니라 오래 걸리는 장면이면 환경변수 EMG_STALL(초)을 늘릴 것",
            )


def _read_json(path):
    with contextlib.suppress(OSError, ValueError):
        return json.loads(pathlib.Path(path).read_text("utf-8"))
    return {}


def _write(path, text):
    """다 쓴 뒤 이름을 바꾼다. 끊겨도 반쪽 파일이 남지 않는다."""
    path = pathlib.Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".part")
    tmp.write_text(text, "utf-8", newline="\n")
    os.replace(tmp, path)


def _sizes(folder):
    return {p.name: p.stat().st_size for p in folder.glob("*.png")}


def _remove(folder):
    """지우지 못한 것이 있으면 멈춘다. 남은 파일을 새것으로 알면 안 된다."""
    if folder.exists():
        shutil.rmtree(folder)


_seen = {}


def _listing(folder):
    if folder not in _seen:
        _seen[folder] = sorted(folder.glob("*.png"))
    return _seen[folder]


@contextlib.contextmanager
def scratch(cache):
    """끝나면 지우는 작업 폴더. 캐시와 같은 디스크라 이름만 바꿔 옮길 수 있다."""
    cache.mkdir(parents=True, exist_ok=True)
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="work-", dir=cache))
    try:
        yield tmp
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def _grab(f, on=True):
    """열린 파일의 첫 바이트를 OS 잠금으로 쥐거나 놓는다. 남이 쥐고 있으면 거짓."""
    try:
        if os.name == "nt":
            import msvcrt

            f.seek(0)
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK if on else msvcrt.LK_UNLCK, 1)
        else:
            import fcntl

            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB if on else fcntl.LOCK_UN)
    except OSError:
        return False
    return True


@contextlib.contextmanager
def _hold(path, why, wait=0):
    """파일 잠금을 쥔다. 프로세스가 죽으면 저절로 풀린다. wait 초 안에 얻지 못하면 why 로 멈춘다."""
    with open(path, "a+b") as f:
        end = time.monotonic() + wait
        while not _grab(f):
            if time.monotonic() >= end:
                raise Stop(1, why)
            time.sleep(0.2)
        try:
            yield
        finally:
            _grab(f, on=False)


@contextlib.contextmanager
def lock(cache):
    """프로젝트마다 하나. 도구만 끝나고 남은 Blender 가 있으면 그것이 끝나야 들어간다."""
    cache.mkdir(parents=True, exist_ok=True)
    with _hold(cache / ".lock", "이 프로젝트의 다른 draft 나 build 가 실행 중"):
        with _hold(cache / RENDER_LOCK, STILL_RENDERING, RENDER_WAIT):
            for old in cache.glob("work-*"):  # 강제로 끊긴 앞 실행이 남긴 폴더
                shutil.rmtree(old, ignore_errors=True)
        yield


# ---- 예상 시간 ----


def tally(plan, missing):
    """층마다 {새 장, 다시 쓸 장}. 정지 그림은 따로 센다."""
    rows = {}
    seen = set()
    for sid, shot in plan["shots"].items():
        for layer, key in shot["layers"].items():
            name = "still" if sid in ("first", "last") else layer
            row = rows.setdefault(name, {"new": 0, "reused": 0})
            row["new" if key in missing and key not in seen else "reused"] += 1
            seen.add(key)
    return rows


def estimate(project, missing, secs):
    """남은 입체 렌더의 예상 초. secs 는 층마다 한 장의 초. 모르는 층이 있으면 None."""
    cfg = project.cfg
    ratio = cfg["stillScale"] ** 2 * cfg["samples"]["still"] / cfg["samples"]["motion"]
    motion = still = 0
    for layer, is_still in missing.values():
        if not secs.get(layer):
            return None
        if is_still:
            still += secs[layer] * ratio
        else:
            motion += secs[layer]
    return {"motion": motion, "still": still}


def tell_estimate(project, plan):
    """draft 와 build --plan 이 함께 쓴다. 이 계획에서 잰 초가 앞 보고서의 것보다 먼저다."""
    missing = project.missing(plan)
    old = {k: v.get("secs") for k, v in project.report.get("layers", {}).items()}
    guess = estimate(project, missing, {**old, **layer_secs(plan)})
    if not missing:
        print("입체 층: 새로 그릴 것 없음")
    elif guess is None:
        print(f"입체 층: 새 그림 {len(missing)}장. 예상 시간은 모름(잰 기록이 없음)")
    else:
        print(
            f"입체 층: 새 그림 {len(missing)}장, 정식 렌더 예상 "
            f"{guess['motion'] + guess['still']:.0f}초"
            f"(움직임 {guess['motion']:.0f}초, 정지 그림 {guess['still']:.0f}초)"
        )
    for name, path in project.stale_screens().items():
        old = project.report.get("screens", {}).get(name, {}).get("secs")
        text = f"예상 {old:.0f}초" if old else "예상 시간은 모름(잰 기록이 없음)"
        print(f"화면 {name}: 새 그림 {project.screen_frames(path)}장, {text}")
    old = project.report.get("secs", {})
    if old.get("encode"):
        print(f"합성과 영상: 예상 {old['compose'] + old['encode']:.0f}초")
    else:
        print("합성과 영상: 예상 시간은 모름(잰 기록이 없음)")


def layer_secs(plan):
    """층마다 움직임 한 장의 평균 초. 정지 그림은 크기와 표본이 달라 섞지 않는다."""
    still = {
        k for sid in ("first", "last") for k in plan["shots"][sid]["layers"].values()
    }
    rows = {}
    for key, f in plan["files"].items():
        if f.get("secs") and key not in still:
            rows.setdefault(f["layer"], []).append(f["secs"])
    return {k: sum(v) / len(v) for k, v in rows.items()}


def tell_notes(project):
    for note in project.notes:
        print("알림:", note)
    for name, s in project.cfg["screens"].items():
        if s["src"].lower().endswith(".png"):
            print(
                f"화면 {name}: {s['src']} 은 그림이라 나중에 글자를 고칠 원본이 없음. 글자를 그려 넣은 것이면 "
                f"screens/{name}/index.html 로 다시 씀(references/authoring.md 5절에 본보기). "
                "받은 사진이나 화면이면 그대로 둠"
            )


# ---- draft ----


def draft(root, at, threads):
    c = comp()
    project = Project(root)
    cfg = project.cfg
    times = at or [0, cfg["length"] / 2, cfg["length"]]
    if min(times) < 0 or max(times) > cfg["length"]:
        raise Stop(2, f"--at 은 0 에서 {cfg['length']} 사이의 초여야 함")
    with lock(project.cache), scratch(project.cache) as tmp:
        if project.html_screens():
            project.need_hyper()
        project.need_blender()
        # 깨진 화면은 오래 걸리는 입체 층보다 먼저 알린다
        check_screens(project, times)
        (tmp / "match").mkdir()
        if not _middle_is_from(project, project.out / "film.webm"):
            (project.cache / MIDDLE).unlink(missing_ok=True)
        plan, result = project.scan("sample", threads, tmp / "match")
        times = sorted({*times, *_crossings(c, project, plan)})
        check_screens(project, times)
        rows, trouble = _small_frames(c, project, times, threads, tmp)
        project.out.mkdir(exist_ok=True)
        if rows:
            c.sheet(rows, project.out / "draft.png")
            print(f"시안: {project.out / 'draft.png'}")
        low = _match(c, project, result["match"], tmp)
        tell_estimate(project, plan)
        tell_notes(project)
    if trouble:
        raise trouble
    if low:
        raise Stop(1, "윤곽이 기준 그림과 다름: " + ", ".join(low))
    return 0


def check_screens(project, times):
    """시안에 쓸 시각의 화면에 잘못이 없는지 본다. 잘못이 없던 (화면, 시각)은 다시 보지 않는다."""
    book = project.cache / CHECKED
    for name, path in project.html_screens().items():
        with scratch(project.cache) as tmp:
            page = _copy(path.parent, tmp / "page")
            key = _sha(
                screen_key(page, project.cfg["fps"], project.hyper_version()),
                emg_page.WATCH,
            )
            done = _read_json(book)
            old = done.pop(key, [])
            new = sorted(set(project.screen_times(name, times)) - set(old))
            if not new:
                continue
            print(f"화면 {name} 살피는 중", flush=True)
            _close_page(page)
            at = ",".join(f"{t:g}" for t in new)
            options = ["--json", "--at", at, "--no-contrast"]
            r = project.run_hyper("check", page, *options, frames=len(new))
        report = _answer(r.stdout)
        why, lost = emg_page.check_error(report)
        if why:
            raise Stop(2, f"화면 {name} 에 잘못이 있음. {why}")
        if lost:
            said = ending(r.stderr if report else r.stdout + "\n" + r.stderr)
            again = sandbox_help(lost + said) + "한 번 더 돌리고, 같으면 화면을 고칠 것"
            raise Stop(1, f"화면 {name} 을 살피지 못함. {again}. {lost}\n{said}")
        kept = dict(list(done.items())[-20:])
        _write(book, json.dumps({**kept, key: sorted([*old, *new])}))


def _answer(text):
    try:
        return json.loads(text)
    except ValueError:
        return None


def _small_frames(c, project, times, threads, tmp):
    """시안의 그림들. ([(이름, 배열)], 처음 만난 잘못이나 None)."""
    cfg, width = project.cfg, DRAFT_WIDTH
    scale = width / cfg["size"][0]
    size = [width, round(cfg["size"][1] * scale)]
    shots = [
        {"id": f"t{i}", "t": t, "scale": scale, "samples": DRAFT_SAMPLES}
        for i, t in enumerate(times)
    ]
    small = project.blend(shots, "all", tmp / "layers", threads)
    screens = _snapshots(project, times, tmp)
    trouble, rows = None, []
    for i, t in enumerate(times):
        shot, when = small["shots"][f"t{i}"], f"{t:.2f}초"
        try:
            a = c.compose(
                shot, small["files"], tmp / "layers", screens[i], cfg, size, when
            )
            c.check_corners(a, when)
        except Stop as e:
            trouble = trouble or e
            continue
        rows.append((f"{t:g} s", a))
    return rows, trouble


def _crossings(c, project, plan):
    """두 판이 서로 뚫는 시각. 이어진 구간마다 첫 장 하나를 시안에 더한다."""
    names, out, was = list(project.cfg["screens"]), [], False
    for shot in project.shots()[:-2]:
        now = bool(c.panel_order(plan["shots"][shot["id"]]["panels"], names)[1])
        if now and not was:
            out.append(shot["t"])
        was = now
    return out


def _snapshots(project, times, tmp):
    """시안에 쓸 화면 그림. 화면 전체를 렌더하지 않고 필요한 시각만 찍는다."""
    rows = [{} for _ in times]
    for name, s in project.cfg["screens"].items():
        path = project.root / s["src"]
        if not s["src"].endswith(".html"):
            for row in rows:
                row[name] = path
            continue
        local = project.screen_times(name, times)
        folder, each = tmp / f"snap-{name}", sorted(set(local))
        at = ",".join(f"{t:g}" for t in each)
        page = _copy(path.parent, tmp / f"page-{name}")
        _close_page(page)
        options = ["-o", folder, "--at", at, "--no-end", "--keep"]
        r = project.run_hyper("snapshot", page, *options, frames=len(each))
        for row, t in zip(rows, local):
            row[name] = folder / f"at-{t:g}s.png"
            if not row[name].is_file():
                said = ending(r.stdout + "\n" + r.stderr)
                why = f"화면 {name} 의 {t:g}초를 찍지 못함. {sandbox_help(said)}".rstrip()
                raise Stop(1, f"{why}\n{said}")
    return rows


def _match(c, project, items, tmp):
    """기준 그림마다 윤곽 IoU 를 재고 out/match.png 한 장에 모은다. 문턱 아래인 것을 돌려준다."""
    low, sheets = [], []
    for i, m in enumerate(items):
        sheets.append(tmp / f"match-{i}.png")
        got = c.outline_iou(
            project.root / m["ref"], m["png"], sheets[-1], m["colors"], m["pick"]
        )
        print(f"윤곽 {m['name']}: IoU {got:.3f}, 문턱 {m['iou']}")
        if got < m["iou"]:
            low.append(f"{m['name']} IoU {got:.3f}, 문턱 {m['iou']}")
    if sheets:
        c.stack(sheets, project.out / "match.png")
        print(f"견줌: {project.out / 'match.png'}")
    return low


# ---- build ----


def build(root, plan_only, force, threads):
    project = Project(root)
    with lock(project.cache):
        if force:
            return _build(project, None, threads, force)
        plan = project.plan if project.current() else None
        if plan_only:
            plan = plan or project.scan("none", threads)[0]
            for name, row in tally(plan, project.missing(plan)).items():
                label = "정지 그림" if name == "still" else name
                print(f"층 {label}: 새 장 {row['new']}, 다시 쓸 장 {row['reused']}")
            tell_estimate(project, plan)
            tell_notes(project)
            return 0
        return _build(project, plan, threads)


def _ready(project, plan, force):
    """오래 걸리는 렌더 전에 뒤에서 쓸 도구가 모두 도는지 본다. (합성 모듈, ffmpeg, 도구의 판)."""
    c = comp()
    ffmpeg = need(project.tools, "ffmpeg")
    versions = {"ffmpeg": version("ffmpeg", ffmpeg), **c.VERSIONS}
    if not has_alpha(ffmpeg):
        raise Stop(
            3,
            "ffmpeg: libvpx-vp9 가 yuva420p 를 받지 않아 투명 영상을 만들 수 없음",
        )
    if project.stale_screens() or force and project.html_screens():
        project.need_hyper()
    if plan is None or project.missing(plan):
        project.need_blender()
    if force:
        for name in ("layers", "screens"):  # 도구를 모두 확인한 뒤에 지운다
            _remove(project.cache / name)
        project.report.pop("output", None)  # 영상과 보고서도 다시 만든다
    return c, ffmpeg, versions


def _render_layers(project, plan, threads):
    """빠진 입체 층을 그린다. (계획, 층마다 {새 장, 다시 쓴 장, 한 장의 초})."""
    new = set()
    if plan is None or project.missing(plan):
        plan, _ = project.scan("all", threads)
        if project.missing(plan):
            raise Stop(1, "렌더가 끝났는데 빠진 층이 있음")
        new = {k for k, f in plan["files"].items() if f["secs"] is not None}
    layers = tally(plan, new)
    fresh = layer_secs(plan)
    for name, row in layers.items():
        old = project.report.get("layers", {}).get(name, {}).get("secs")
        row["secs"] = fresh.get(name) or old
    return plan, layers


def _build(project, plan, threads, force=False):
    c, ffmpeg, versions = _ready(project, plan, force)
    secs, t0 = {}, time.time()
    # 깨진 화면은 오래 걸리는 입체 층보다 먼저 알린다
    screens = project.render_screens()
    secs["screens"], t0 = round(time.time() - t0, 1), time.time()
    plan, layers = _render_layers(project, plan, threads)
    secs["blender"] = round(time.time() - t0, 1)
    project.fill_plan()
    parts = _parts(project, plan, versions)
    output, old = _sha(parts), project.report
    tell_notes(project)
    with scratch(project.cache) as tmp:
        _page(project, tmp)
        # 결과를 바꾸다 끊기면 옛 보고서 옆에 새 영상이 남는다. 그래서 내용까지 견준다
        if old.get("output") == output and old.get("files") == _media(project.out):
            _middle(c, project, project.out / "film.webm", tmp, ffmpeg)
            return _swap_page(project, tmp, secs, _drawn(layers, screens))
        film = _compose(c, project, plan, tmp, secs, ffmpeg)
        check = _check(c, project, tmp, film["frames"], ffmpeg)
        report = {
            "output": output,
            "parts": parts,
            "check": check,
            "files": _media(tmp),
            "layers": layers,
            "screens": screens,
            "secs": secs,
            "film": film,
            "cacheBytes": sum(p.stat().st_size for p in project.cache.rglob("*.png")),
            "notes": project.notes,
            "tools": {
                "blender": project.blender,
                "hyperframes": project.hyper,
                **versions,
            },
        }
        _write(tmp / "report.json", json.dumps(report, ensure_ascii=False, indent=1))
        project.out.mkdir(exist_ok=True)
        for name in (*MEDIA, *PAGE_FILES, "report.json"):
            os.replace(tmp / name, project.out / name)
    print(f"끝남: {project.out}. 영상 {film['bytes']}바이트, crf {film['crf']}")
    _tell_report(project, report, secs)
    print(*check, sep="\n")
    print(CHECK_LEFT)
    return 0


def _drawn(layers, screens):
    """새로 그린 장과 다시 쓴 장. 보고에 그대로 옮길 글."""

    def count(word):
        solid = sum(r[word] for n, r in layers.items() if n != "still")
        rows = [
            f"화면 {n} {s['frames'] if s['new'] == (word == 'new') else 0}장"
            for n, s in screens.items()
        ]
        still = layers["still"][word]
        return ", ".join([*rows, f"입체 층 {solid}장", f"정지 그림 {still}장"])

    return f"{count('new')}. 다시 쓴 장: {count('reused')}"


def _took(secs):
    """걸린 시간의 합과 나눈 것. 보고에 그대로 옮길 글."""
    names = {
        "screens": "화면",
        "blender": "입체 층",
        "compose": "합성",
        "encode": "영상",
    }
    rows = ", ".join(f"{word} {secs[k]:g}초" for k, word in names.items() if k in secs)
    return f"{round(sum(secs.values()), 1):g}초({rows})"


def _tell_report(project, report, secs, now=None):
    """보고에 옮길 줄. secs 는 이번 build 의 시간. now 는 영상을 그대로 둔 build 가 그린 장이고, report 는 그 영상을 만든 build 의 것."""
    cfg, film = project.cfg, report["film"]
    (w, h), made = cfg["size"], _drawn(report["layers"], report["screens"])
    big = "x".join(str(round(n * cfg["stillScale"])) for n in cfg["size"])
    notes = dict.fromkeys([*report["notes"], *project.notes])
    lines = [
        f"- 결과 폴더: {project.out}",
        f"- 영상: {film['bytes']}바이트, {cfg['length']:g}초({film['frames']}장), {w}x{h}. "
        f"첫 그림과 끝 그림은 {big}",
        f"- 이번 build 에서 새로 그린 장: {now or made}",
        *([f"- 지금 영상을 만든 build 에서 새로 그린 장: {made}"] if now else []),
        f"- 이번 build 에 걸린 시간: {_took(secs)}",
        *(
            [f"- 지금 영상을 만든 build 에 걸린 시간: {_took(report['secs'])}"]
            if now
            else []
        ),
        f"- 알림: {' / '.join(notes) or '없음'}",
    ]
    number = _result_number(project.out)
    parts = report["parts"]
    kept = _kept(project, parts)
    saved = {"number": number, "lines": lines, "parts": parts, "kept": bool(kept)}
    _write(project.cache / LINES, json.dumps(saved, ensure_ascii=False))
    _write_number(project, report, number, kept)
    print("보고에 옮길 줄. 아직 마지막 답이 아님. 판정을 받아 report 로 완성함")
    print(*lines, sep="\n")
    print(f"- 확인 판정: 비어 있음. 결과 {number} 를 본 판정이 필요함")


def _kept(project, parts):
    """앞의 승인 뒤로 화면이나 페이지만 바뀌었으면 확인 에이전트에게 줄 판정의 범위. 처음이거나 장면이 바뀌었으면 빈 글."""
    old = _read_json(project.cache / APPROVED)
    if old.get("look") != parts["look"]:
        return ""
    screens = [n for n, key in parts["screens"].items() if old["screens"][n] != key]
    changed = (
        f"화면 {', '.join(screens)}"
        if screens
        else "없거나 페이지의 대체 글과 재생 코드"
    )
    return KEPT.format(number=old["number"], changed=changed)


def _write_number(project, report, number, kept):
    """같은 번호를 report.json 과 확인 에이전트에게 줄 글에 적는다. 손으로 옮기면 다른 값을 번호로 적는다."""
    if report.get("number") != number:
        rest = {k: v for k, v in report.items() if k != "number"}
        text = json.dumps({"number": number, **rest}, ensure_ascii=False, indent=1)
        _write(project.out / "report.json", text)
    form = re.search(r"```text\n(.*?)```", CHECK_FORM.read_text("utf-8"), re.S)[1]
    form = form.replace("<앞의 승인>\n", kept)
    room = _new_check_dir(project)
    known = {"폴더": project.root, "확인 폴더": room, "S": HERE.parent}
    for word, path in known.items():
        form = form.replace(f"<{word}>", path.as_posix())
    _write(project.cache / "check.md", form.replace("<결과 번호>", number))


def _new_check_dir(project):
    """확인 에이전트가 쓸 폴더. 에이전트가 /tmp 를 직접 고르면 샌드박스가 막을 수 있어 여기서 TMPDIR 을 따라 만든다."""
    _drop_check_dir(project.root)
    room = pathlib.Path(tempfile.mkdtemp(prefix=CHECK_DIR)).resolve()
    _write(room / CHECK_MARK, json.dumps({"project": str(project.root)}))
    _write(project.cache / CHECK_MARK, json.dumps({"dir": str(room)}))
    (room / "no-film").mkdir()
    for name in (*MEDIA[1:], *PAGE_FILES, "report.json"):
        shutil.copyfile(project.out / name, room / "no-film" / name)
    return room


def _drop_check_dir(root):
    """앞의 확인용 폴더를 지운다. 이 프로젝트가 만든 것이라는 표가 안에 있을 때만."""
    saved = _read_json(root / "cache" / CHECK_MARK) or {}
    room = pathlib.Path(saved.get("dir", ""))
    owner = _read_json(room / CHECK_MARK) or {}
    if not room.name.startswith(CHECK_DIR) or owner.get("project") != str(root):
        return
    for state in (s for s in ("play.json", "still.json") if (room / s).is_file()):
        _stop_server(room / state)
    shutil.rmtree(room, ignore_errors=True)


def _stop_server(state):
    """확인하다 끊겨 남은 서버를 끈다. 끄지 못해도 요청이 없으면 스스로 꺼진다."""
    node = shutil.which("node")
    if node:
        args = [node, str(HERE / "serve.mjs"), "--stop", "--state", str(state)]
        with contextlib.suppress(OSError, subprocess.TimeoutExpired):
            # Windows 에서 콘솔 창을 띄우지 않는다
            quiet = getattr(subprocess, "CREATE_NO_WINDOW", 0)
            subprocess.run(args, capture_output=True, timeout=30, creationflags=quiet)


def _result_number(out):
    """결과의 번호. 판정이 지금의 결과를 본 것인지 견준다. 파일 하나만 바뀌어도 달라진다."""
    return _sha(*[_hash(out / n) for n in (*MEDIA, *PAGE_FILES)])[:8]


def report(folder, verdict):
    """마지막 답에 적을 글. verdict 는 확인 에이전트의 마지막 줄 그대로."""
    root = pathlib.Path(folder).resolve()
    saved = _read_json(root / "cache" / LINES)
    if not saved or saved["number"] != _result_number(root / "out"):
        raise Stop(1, "마지막 build 가 낸 결과가 아님. build 를 다시 돌릴 것")
    why, left = _verdict_gap(verdict, saved["number"]), CHECK_LEFT
    if saved["kept"] and why.startswith(REJECTED):
        why, left = REJECTED, KEPT_REJECT
    known, odd = _unseen(verdict)
    if odd and not why:
        why = f"못 본 항목에 정해진 이름이 아닌 것이 있음({', '.join(odd)})"
        _, left = _ask_again(root, saved["number"], "names")
    lost = "" if why else _left_unseen(verdict)
    head = f"미완료: {why}" if why else f"판정은 APPROVE. {lost}" if lost else "완료"
    print(f"editable-motion-graphic {head}", *saved["lines"], sep="\n")
    print(f"- 확인 판정: {verdict or '받지 않음'}")
    again = bool(why)
    if known and not why:
        again, left = _ask_again(root, saved["number"], "unseen")
    elif not why:
        left = ""
    if left:
        print(left)
    if not left.startswith("지금 할 일"):
        print(COPY + (KEPT_COPY if saved["kept"] else ""))
    if not why and not known:
        approved = {"number": saved["number"], **saved["parts"]}
        _write(root / "cache" / APPROVED, json.dumps(approved, ensure_ascii=False))
    if not why and not lost:
        _drop_check_dir(root)
    return 1 if again else 0


def _unseen(verdict):
    """판정의 못 본 항목을 정해진 이름과 그 밖의 것으로 나눈다. 둘 다 비어야 모두 본 것이다."""
    fields = re.findall(r"못 본 항목 *: *(.*?)(?:,? *서버 *:|$)", verdict, re.M)
    if not fields:
        return [], ["못 본 항목 칸이 없음"]
    known, odd = [], []
    for field in fields:
        # 괄호 안은 까닭이다. 그 안의 쉼표로 나누지 않는다
        for row in re.sub(r"\([^()]*\)", "", field).split(","):
            name = re.sub(r"^\d+\. *", "", row.strip(" .*`"))
            if name in ITEMS:
                known.append(ITEMS[name])
            elif name != "없음":
                odd.append(name or "빈 칸")
    return known, odd


def _ask_again(root, number, kind):
    """이 결과의 판정을 다시 받게 할지와 report 의 마지막 줄. 결과가 바뀌면 처음부터 센다."""
    limit, todo, over = ASK[kind]
    path = root / "cache" / ASKED
    asked = _read_json(path) or {}
    if asked.get("number") != number:
        asked = {"number": number}
    times = asked.get(kind, 0)
    if times >= limit:
        return False, over
    _write(path, json.dumps({**asked, kind: times + 1}))
    return True, todo


def _verdict_gap(verdict, number):
    """이 결과의 승인으로 볼 수 없는 까닭. 승인이면 빈 글."""
    said = set(re.findall(r"\b(?:APPROVE|REJECT)\b", verdict))
    if not verdict:
        return "확인 에이전트의 판정을 받지 않음"
    if len(said) != 1:
        return "판정이 APPROVE 나 REJECT 하나로 나오지 않음"
    if number not in verdict:
        # 지금의 번호를 여기서 말하면 그것을 판정에 채워 넣는다
        if re.search(r"결과 *[0-9a-f]{8}\b", verdict):
            return "판정한 결과의 번호가 지금 결과의 번호가 아님. 앞의 결과를 본 판정임"
        return "판정에 결과 번호가 없음. 채워 넣지 말고 새 에이전트에게 판정받을 것"
    if said == {"REJECT"}:
        return f"{REJECTED}. 고쳐서 다시 build 할 것"
    return _not_watched(verdict, number) or ""


def _seen_code(number, kind):
    """이 결과의 재생(play)이나 대체 그림(still)을 본 사람만 아는 번호. watch.mjs 의 seenCode 와 같은 셈."""
    digest = hashlib.sha256(f"{number} {kind}".encode()).hexdigest()
    return f"{int(digest[:8], 16) % 10000:04d}"


def _not_watched(verdict, number):
    """못 본 것이 없다는 판정에서, 그림 속의 확인 번호로 드러난 보지 않은 것."""
    if any(_unseen(verdict)):
        return ""
    lost = [
        word
        for word, kind in (("재생", "play"), ("대체", "still"))
        if not re.search(rf"{word} 확인 *{_seen_code(number, kind)}\b", verdict)
    ]
    # 맞는 번호를 여기서 말하면 그것을 판정에 채워 넣는다
    return lost and (
        f"못 본 항목이 없다면서 {', '.join(lost)} 확인 번호가 없거나 다름. "
        "채워 넣지 말고 새 에이전트에게 판정받을 것"
    )


def _left_unseen(verdict):
    """승인한 줄에서 아직 완료라 할 수 없는 것."""
    seen = not any(_unseen(verdict))
    servers = re.search(r"띄움 *(\d+) *끔 *(\d+)", verdict)
    closed = servers and servers[1] == servers[2]
    rows = [
        "" if seen else "못 본 항목이 있어 완료는 아님",
        "" if closed else "확인용 서버를 모두 껐는지 볼 것",
    ]
    return ". ".join(filter(None, rows))


def _media(folder):
    """영상과 그림 둘의 해시. 없는 파일은 뺀다."""
    return {n: _hash(folder / n) for n in MEDIA if (folder / n).is_file()}


def _middle_is_from(project, film):
    """cache/middle.png 가 이 영상에서 푼 그대로인가."""
    pair = [film, project.cache / MIDDLE]
    if not all(p.is_file() for p in pair):
        return False
    return _read_json(project.cache / "middle.json") == [_hash(p) for p in pair]


def _middle(c, project, film, tmp, ffmpeg):
    """영상의 가운데 장을 확인용으로 푼다. 옛 영상의 장이 남아 있으면 그것을 보고 승인하게 된다."""
    if _middle_is_from(project, film):
        return
    number = round(project.cfg["length"] * project.cfg["fps"]) // 2
    c.film_frame(film, number, tmp / MIDDLE, ffmpeg)
    pair = [_hash(film), _hash(tmp / MIDDLE)]
    os.replace(tmp / MIDDLE, project.cache / MIDDLE)
    _write(project.cache / "middle.json", json.dumps(pair))


def _check(c, project, tmp, count, ffmpeg):
    """새 영상의 투명도를 재고 가운데 장을 푼다. 확인하는 에이전트에게 넘길 글."""
    alpha = c.film_alpha(tmp / "film.webm", count, ffmpeg)
    _middle(c, project, tmp / "film.webm", tmp, ffmpeg)
    stills = [tmp / name for name in MEDIA[1:]]
    ratio = project.cfg["stillScale"]
    return c.check_lines(alpha, project.cache / MIDDLE, stills, ratio)


def _hash(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _swap_page(project, tmp, secs, now):
    """영상과 그림이 최신일 때. 대체 글이나 재생 코드만 바뀌었으면 그 파일만 바꾼다."""
    new = [
        n
        for n in PAGE_FILES
        if not (project.out / n).is_file()
        or (project.out / n).read_bytes() != (tmp / n).read_bytes()
    ]
    for name in new:
        os.replace(tmp / name, project.out / name)
    print(
        f"영상과 그림은 그대로 두고 바꾼 파일: {', '.join(new)}"
        if new
        else "바뀐 것이 없어 결과를 그대로 둠"
    )
    _tell_report(project, project.report, secs, now)
    if new:
        print(CHECK_LEFT)
    return 0


def _parts(project, plan, versions):
    """영상과 그림에 닿는 것 전부. 화면마다의 그림(screens)과 그 밖의 것(look). versions 는 합성에 쓰는 도구의 판. 같으면 합성과 인코딩을 건너뛴다."""
    cfg = {k: v for k, v in project.cfg.items() if k != "alt"}
    screens = {
        n: str(project.screen_folder(p).name) for n, p in project.html_screens().items()
    }
    for name, s in cfg["screens"].items():
        if name not in screens:
            screens[name] = _hash(project.root / s["src"])
    # 화면의 파일 이름은 그림에 닿지 않는다. 내용은 screens 가 견준다
    cfg["screens"] = {
        n: {k: v for k, v in s.items() if k != "src"} for n, s in cfg["screens"].items()
    }
    code = [
        p.read_bytes() for p in sorted(HERE.glob("emg*.py")) if p.name != "emg_blend.py"
    ]
    rects = {k: f["rect"] for k, f in plan["files"].items()}
    look = _sha(cfg, plan["shots"], rects, versions, *code)
    return {"look": look, "screens": screens}


def _compose(c, project, plan, tmp, secs, ffmpeg):
    """장마다 겹친 그림을 내고 영상과 정지 그림 둘을 만든다."""
    cfg, t0 = project.cfg, time.time()
    folder = tmp / "frames"
    folder.mkdir()
    shots = project.shots()
    last = image = None
    said = time.time()
    for i, shot in enumerate(shots[:-2]):
        if time.time() - said > TICK:
            said = time.time()
            print(f"합성 {i}/{len(shots)}장", flush=True)
        row, screens = plan["shots"][shot["id"]], project.screen_at(shot["t"])
        # 앞 장과 층도 화면도 같으면 다시 겹치지 않는다
        key = _sha(row, [_hash(p) for p in screens.values()])
        if key != last:
            when = f"{shot['t']:.2f}초"
            a = c.compose(
                row, plan["files"], project.layers, screens, cfg, cfg["size"], when
            )
            c.check_corners(a, when)
            image, last = c.straight(a), key
        image.save(folder / f"{i:04d}.png", compress_level=1)
    big = [round(n * cfg["stillScale"]) for n in cfg["size"]]
    for shot in shots[-2:]:
        row, screens = plan["shots"][shot["id"]], project.screen_at(shot["t"])
        when = f"{shot['t']:.2f}초"
        a = c.compose(row, plan["files"], project.layers, screens, cfg, big, when)
        c.check_corners(a, when)
        c.save_webp(a, tmp / f"{shot['id']}.webp")
    secs["compose"], t0 = round(time.time() - t0, 1), time.time()
    count = len(shots) - 2
    print(f"영상 만드는 중. {count}장", flush=True)
    film = c.encode(
        folder, count, cfg["fps"], cfg["film"]["maxBytes"], tmp / "film.webm", ffmpeg
    )
    secs["encode"] = round(time.time() - t0, 1)
    return {**film, "frames": count}


PAGE = """<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{alt}</title>
<link rel="stylesheet" href="player.css">
<script src="player.js" defer></script>
</head>
<body>
<figure class="emg" data-emg data-length="{length:g}">
  <img class="emg-first" src="first.webp" alt="" width="{w}" height="{h}">
  <video src="film.webm" muted playsinline preload="auto" aria-hidden="true" tabindex="-1"></video>
  <img class="emg-last" src="last.webp" alt="{alt}" width="{w}" height="{h}">
  <button type="button" class="emg-replay" data-stop="멈춤" hidden>다시 보기</button>
</figure>
</body>
</html>
"""


def _page(project, tmp):
    cfg = project.cfg
    w, h = cfg["size"]
    text = PAGE.format(alt=html.escape(cfg["alt"]), length=cfg["length"], w=w, h=h)
    _write(tmp / "index.html", text)
    for name in ("player.js", "player.css"):
        shutil.copyfile(ASSETS / name, tmp / name)


# ---- init 과 명령줄 ----


def init(folder):
    folder = pathlib.Path(folder)
    if folder.exists() and (not folder.is_dir() or any(folder.iterdir())):
        raise Stop(2, f"비어 있지 않아 건드리지 않음: {folder}")
    shutil.copytree(ASSETS / "example", folder, dirs_exist_ok=True)
    print(f"예제를 복사함: {folder}. 다음: draft, build")
    return 0


def _times(text):
    try:
        values = [float(x) for x in text.split(",")]
    except ValueError as e:
        raise argparse.ArgumentTypeError("초를 쉼표로 이어 적음. 예: 0,1.5,4") from e
    if not all(math.isfinite(v) for v in values):
        raise argparse.ArgumentTypeError("초는 유한한 수여야 함")
    return values


def _threads(text):
    """Blender 는 0 을 모든 코어로 읽고 소수는 버린다. 그래서 여기서 막는다."""
    if not re.fullmatch("[0-9]{1,4}", text) or not 1 <= int(text) <= 1024:
        raise argparse.ArgumentTypeError("스레드 수는 1 에서 1024 사이의 정수여야 함")
    return int(text)


def _parser():
    ap = argparse.ArgumentParser(
        prog="emg.py",
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("doctor")
    p.add_argument("--json", action="store_true")
    p.add_argument("--smoke", action="store_true")
    sub.add_parser("init").add_argument("folder")
    p = sub.add_parser("report")
    p.add_argument("folder")
    p.add_argument("--verdict", default="")
    for name in ("draft", "build"):
        p = sub.add_parser(name)
        p.add_argument("folder")
        p.add_argument("--threads", type=_threads, default=SPARE)
        if name == "draft":
            p.add_argument("--at", type=_times)
        else:
            one = p.add_mutually_exclusive_group()
            one.add_argument("--plan", action="store_true")
            one.add_argument("--force", action="store_true")
    return ap


def _run(a):
    if a.cmd == "doctor":
        return doctor(a.json, a.smoke)
    if a.cmd == "init":
        return init(a.folder)
    if a.cmd == "report":
        return report(a.folder, a.verdict.strip())
    if a.cmd == "draft":
        return draft(a.folder, a.at, a.threads)
    return build(a.folder, a.plan, a.force, a.threads)


def main(argv=None):
    problem = python_problem()
    if problem:
        # 옛 파이썬의 stderr 는 LANG=C 에서 한글을 쓰지 못한다
        sys.stderr.buffer.write(f"멈춤(3): {problem}\n".encode("utf-8"))
        return 3
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace")
    a = _parser().parse_args(argv)
    _catch_signals()
    try:
        return _run(a)
    except (Stop, Halted) as e:
        print(f"멈춤({e.code}): {e.message}", file=sys.stderr)
        return e.code
    except OSError as e:
        print(
            f"멈춤(1): 파일을 다루지 못함. 열어 둔 프로그램이 있으면 닫을 것: "
            f"{e.filename2 or e.filename or ''} {e.strerror or e}",
            file=sys.stderr,
        )
        return 1
    except subprocess.TimeoutExpired as e:
        print(
            f"멈춤(1): {e.timeout:.0f}초 안에 끝나지 않아 끝냄. 느린 PC 라면 환경변수 "
            f"EMG_TOOL_LIMIT(초)로 늘릴 것: {e.cmd}",
            file=sys.stderr,
        )
        return 1


if __name__ == "__main__":
    import emg  # emg_comp 가 쓰는 Stop 과 같은 모듈이 되게 한다

    sys.exit(emg.main())
