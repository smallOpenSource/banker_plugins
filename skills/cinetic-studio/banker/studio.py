"""cinetic-studio 의 실행기. 파이썬 표준 라이브러리만 쓴다.

원본 scripts/review.py 는 흠이 나온 때와 돌지 못한 때의 종료 코드가 같고, 옵션을 빼면 검사도 빠진다.
이 실행기가 옵션을 정해 늘 새 폴더에 돌리고, 승인과 확인 판정을 지금 영상에 묶어 보고 글을 낸다.

명령: doctor, font, approve, check, report. 쓰는 법은 SKILL.md 와 --help.
종료 코드: 0 됨, 1 흠이나 남은 일, 2 인자나 자료가 틀림, 3 도구 없음.
옛 python3(3.6)에서도 읽혀야 판이 낮다고 알릴 수 있다.
"""

import argparse
import ast
import glob
import hashlib
import json
import os
import re
import secrets
import shlex
import shutil
import signal
import struct
import subprocess
import sys
import tempfile
import time
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
SKILL = HERE.parent
REVIEW = SKILL / "scripts" / "review.py"
MIN_PYTHON = (3, 11)
MIN_UTIL = (57, 28)  # FFmpeg 5.1 의 libavutil. 배포판이 바꾼 판 글보다 믿을 만하다
WINDOWS = sys.platform == "win32"
STATE = "state.json"
FONT = "NotoSansKR-Regular.otf"
FONT_SHA = "69975a0ac8472717870aefeab0a4d52739308d90856b9955313b2ad5e0148d68"
FONT_LICENSE = "OFL-noto-sans-kr.md"
# Codex 의 npm 설치는 스킬 폴더 이름 앞에 banker- 를 붙인다
FONT_SKILLS = ("video-gen", "banker-video-gen")
UNPACK = (
    "const z=require('zlib'),f=require('fs');"
    "f.writeFileSync(process.argv[2],z.brotliDecompressSync(f.readFileSync(process.argv[1])),{flag:'wx'})"
)
# 불러올 이름, 꾸러미 이름, 없으면 막히는 일
PACKAGES = (
    ("numpy", "numpy", "렌더와 소리 합치기"),
    ("scipy", "scipy", "글자 모양 바꾸기"),
    ("skia", "skia-python", "글자와 도형 그리기"),
    ("uharfbuzz", "uharfbuzz", "글자 짜기"),
    ("cv2", "opencv-python-headless", "효과"),
)
PINS = {
    "skia-python": "144.1",
    "uharfbuzz": "0.57.0",
    "opencv-python-headless": "5.1.0.95",
    "playwright": "1.64.1",
}
GATES = {"story": "이야기와 문구", "pictures": "장면 그림", "music": "음악"}
PRODUCTS = {
    "real": "실제 제품",
    "fictional": "지어낸 제품. 영상 속 이름, 화면, 수치는 사실이 아님",
    "none": "제품 없음",
}
SCREENS = {
    "captured": "실제 화면을 찍은 것",
    "rebuilt": "실제 화면을 보고 다시 그린 것",
    "mixed": "찍은 것과 다시 그린 것이 섞임",
    "invented": "지어낸 화면",
    "none": "제품 화면 없음",
}
SOLID_SECONDS = 0.5  # 이보다 긴 단색 구간은 까닭을 적어야 넘어간다
STILL_SECONDS = 2.0  # 이보다 오래 멈춘 구간도 같다
MOSTLY = 0.9  # 이만큼이 단색이거나 멈춰 있으면 까닭이 있어도 흠이다
ROUNDS = 4  # 흠이나 REJECT 가 이만큼 이어지면 고쳐 보기를 멈춘다
ASKS = 2  # 같은 검사에서 승인 기록이나 판정을 다시 받게 하는 횟수
# 실행기가 값과 함께 따로 적는 원본의 오류
OWN = (
    "Unexpected picture dimensions.",
    "Wrong number of frames for the requested running time.",
    "Unexpected frame rate.",
)
NOTHING = re.compile(
    r"^(?:(?:해당(?: ?사항)?[이은]? ?)?없(?:음|었음|습니다|다)|none|no|n/?a|not applicable|null|nothing|false|[-–—]*)$",
    re.I,
)
# 이 말이 든 글은 보인 것에 한 답이 아니라 처음 부탁 글로 본다
REQUEST = re.compile(
    r"(?:묻지|물어\s*보지|질문하지)\s*(?:말|마|않)|답(?:해|할)\s*(?:줄\s*)?사람이\s*없|(?:don'?t|do not|without) ask",
    re.I,
)
TOGETHER = 30  # 묻지 않았다고 적은 지 이만큼(초) 안에 다른 관문의 답이 오면 받지 않는다
# 관문을 적은 길마다 보고에 보일 말과, 그 글이 무엇인지
WAYS = {
    "answer": ("승인받음", "사용자의 답"),
    "unasked": ("승인받지 않음", "까닭"),
    "request": ("부탁 글에 있음", "부탁 글에서 옮긴 뜻(글자 그대로가 아닐 수 있음)"),
    "doubt": ("승인받지 않음", "답으로 볼 수 없는 말"),
}
# review.py 가 편집표를 보고 묻는 말. 여기 없는 말은 원문 그대로 보인다
QUESTIONS = {
    "Try this phrase on mute. Are any of its words already familiar?": "소리 없이 이 문구를 읽어 볼 것. 읽을 시간이 짧은데 이미 익숙한 낱말이 있는가",
    "What should the eye follow through this contact?": "이 이음매에서 눈이 무엇을 따라가야 하는가",
    "Is this a walkthrough? Could the result leave the interface?": "화면을 차례로 훑는 설명인가. 결과를 화면 밖으로 꺼내 보일 수 있는가",
    "Which of these lines changes the picture as it reads?": "이 문구들 가운데 읽히는 동안 그림을 바꾸는 것은 무엇인가",
    "What idea does the object reveal with each change of view?": "보는 각도가 바뀔 때마다 물체가 어떤 뜻을 드러내는가",
    "What visible detail links this beat to the next?": "이 묶음과 다음 묶음을 잇는, 눈에 보이는 것은 무엇인가",
    "Try this join with a fixed camera. What does the lens add?": "카메라를 고정하고 이 이음매를 볼 것. 카메라 움직임이 더하는 것은 무엇인가",
    "Do the words stay clear long enough to read?": "글자가 읽을 만큼 오래 또렷한가",
    "Does this effect need a full second away from the task?": "이 효과가 할 일을 떠나 1초를 넘게 쓸 만한가",
    "Could the viewer see this change happen in the product?": "이 변화를 제품 안에서 일어나는 것으로 보일 수 있는가",
    "Does the final frame identify the product?": "마지막 장만 보고 어떤 제품인지 알 수 있는가",
    "Does the mark stay visible through the last frame?": "상표가 마지막 장까지 보이는가",
    "Check the settled mark and the last sound.": "멈춘 상표와 마지막 소리를 확인할 것",
    "What connects this stretch to the product?": "이 구간은 제품과 어떻게 이어지는가",
}
# 확인하는 에이전트가 여는 그림의 종류, 그림마다 든 것, 한글로 부르는 말
LOOKS = {
    "overview": ("영상 전체에서 고르게 뽑은 36장", "전체"),
    "edit": ("묶음마다 한 장", "묶음"),
    "words": ("문구마다 한 줄(읽히기 직전, 처음, 가운데, 마지막, 직후)", "문구"),
    "join": ("이음매마다 한 줄", "이음매"),
    "strip": ("까닭을 적은 장(주황 테두리)과 그 앞뒤의 이어진 장들", "앞뒤"),
}
DIGIT_ROWS = (
    "75557",
    "26227",
    "71747",
    "71717",
    "55711",
    "74717",
    "74757",
    "71111",
    "75757",
    "75717",
)  # 0부터 9까지. 다섯 줄, 줄마다 3비트


class Stop(Exception):
    """정해진 종료 코드로 끝낸다. todo 는 다음에 할 일 하나."""

    def __init__(self, code, text, todo=""):
        Exception.__init__(self, text)
        self.code, self.todo = code, todo


# ---------------------------------------------------------------- 하위 프로세스와 파일


def _kill(p):
    """자식이 띄운 ffmpeg 까지 끈다."""
    if WINDOWS:
        killer = os.path.join(
            os.environ.get("SystemRoot", "C:\\Windows"), "System32", "taskkill.exe"
        )
        null = subprocess.DEVNULL
        subprocess.call(
            [killer, "/PID", str(p.pid), "/T", "/F"],
            stdin=null,
            stdout=null,
            stderr=null,
        )
    else:
        try:
            os.killpg(p.pid, signal.SIGKILL)
        except OSError:
            pass
    p.kill()
    p.wait()


def run(cmd, limit, log=None, cwd=None):
    """(종료 코드, 출력). 시간이 다 되면 종료 코드는 None.

    출력은 파일로 받는다. 파이프로 받으면 끄고도 남은 손자 프로세스가 쥐고 있어 읽기가 끝나지 않을 수 있다.
    """
    out = open(str(log), "x+b") if log else tempfile.TemporaryFile()
    more = {"creationflags": 0x08000000} if WINDOWS else {"start_new_session": True}
    with out:
        p = subprocess.Popen(
            [str(c) for c in cmd],
            stdin=subprocess.DEVNULL,
            stdout=out,
            stderr=subprocess.STDOUT,
            cwd=str(cwd) if cwd else None,
            **more,
        )
        try:
            code = p.wait(limit)
        except subprocess.TimeoutExpired:
            _kill(p)
            code = None
        except BaseException:
            _kill(p)
            raise
        out.seek(0)
        return code, out.read().decode("utf-8", "replace")


def digest(path):
    h = hashlib.sha256()
    with open(str(path), "rb") as f:
        for part in iter(lambda: f.read(1 << 20), b""):
            h.update(part)
    return h.hexdigest()


def quote(word):
    """붙여 넣을 수 있는 꼴. Git Bash 가 역슬래시를 지우므로 경로는 앞에서 / 로 바꿔 둔다."""
    word = str(word)
    if re.match(r"^[\w./:=+@-]+$", word):
        return word
    return '"%s"' % word if WINDOWS else shlex.quote(word)


def python_line(script, *args):
    head = [Path(sys.executable).as_posix(), "-B", "-X", "utf8", script.as_posix()]
    return " ".join(quote(a) for a in head + list(args))


def line_for(*args):
    return python_line(HERE / "studio.py", *args)


def own_folder(parent, name):
    """parent 안의 폴더. 없으면 만든다. 다른 곳을 가리키는 링크면 쓰지 않는다."""
    path = parent / name
    if not os.path.lexists(str(path)):
        path.mkdir()
    real, want = (
        os.path.realpath(str(path)),
        os.path.join(os.path.realpath(str(parent)), name),
    )
    if not path.is_dir() or os.path.normcase(real) != os.path.normcase(want):
        raise Stop(2, "폴더가 아니거나 다른 곳을 가리키는 링크라 쓰지 않음: %s" % path)
    return path


def film_folder(text):
    try:
        folder = Path(text).resolve()
    except OSError as e:
        raise Stop(2, "영상 폴더를 읽지 못함: %s" % e) from e
    if not folder.is_dir():
        raise Stop(2, "영상 폴더가 없음. 먼저 만들 것: %s" % folder)
    if folder == SKILL or SKILL in folder.parents:
        raise Stop(2, "스킬 폴더 안에는 쓰지 않음. 작업 폴더 안에 영상 폴더를 만들 것")
    return folder


def local_file(text, base=None):
    path = Path(text)
    path = (base / path) if base and not path.is_absolute() else path
    try:
        path = path.resolve()
        found = path.is_file()
    except OSError:
        found = False
    if not found:
        raise Stop(2, "있는 로컬 파일이 아님: %s" % text)
    return path


def read_json(path, what):
    try:
        with open(str(path), encoding="utf-8-sig") as f:
            return json.load(f)
    except (OSError, ValueError) as e:
        raise Stop(2, "읽지 못함(%s): %s (%s)" % (what, path, e)) from e


def load(folder):
    path = folder / "studio" / STATE
    saved = read_json(path, "실행기의 기록") if path.is_file() else {}
    if not isinstance(saved, dict):
        raise Stop(2, "실행기의 기록이 깨짐: %s" % path)
    saved.setdefault("gates", {})
    return saved


def save(folder, state):
    home = own_folder(folder, "studio")
    fd, temp = tempfile.mkstemp(prefix="state-", suffix=".tmp", dir=str(home))
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(state, f, ensure_ascii=False, indent=1)
    for left in range(20, -1, -1):
        try:
            return os.replace(temp, str(home / STATE))
        except PermissionError:  # Windows 의 백신이나 색인이 잠깐 잡고 있을 때
            if not left:
                raise
            time.sleep(0.1)


def named(folder, path):
    """영상 폴더 안이면 그 안의 이름, 아니면 절대 경로."""
    try:
        return path.relative_to(folder).as_posix()
    except ValueError:
        return path.as_posix()


# ---------------------------------------------------------------- doctor


def ffmpeg_help():
    if WINDOWS:
        return "ffmpeg.org/download.html 의 Windows 절이 잇는 빌드의 zip 을 풀고, ffmpeg.exe 와 ffprobe.exe 가 든 폴더를 PATH 맨 앞에 둠"
    if sys.platform == "darwin":
        return "Apple Silicon Mac 은 brew install ffmpeg. Intel Mac 은 ffmpeg.org/download.html 의 macOS 절이 잇는 정적 빌드(ffmpeg 와 ffprobe 둘)를 PATH 맨 앞에 둠"
    return "ffmpeg.org/download.html 의 Linux 절이 잇는 정적 빌드(ffmpeg 와 ffprobe 둘)를 풀고 그 폴더를 PATH 맨 앞에 둠. Rocky 8 과 RHEL 8 의 RPM Fusion 은 4.4 라 안 됨"


def program(name):
    """PATH 의 실행 파일. Windows 에서는 .exe 만. 원본 스크립트가 이름만으로 부르기 때문이다."""
    path = shutil.which(name)
    return None if path and WINDOWS and not path.lower().endswith(".exe") else path


def media_tool(name):
    """(되는지, 보일 글)."""
    path = program(name)
    if not path:
        return False, "%s: PATH 에 없음" % name
    try:
        _, text = run([path, "-hide_banner", "-version"], 60)
        coders = (
            run([path, "-hide_banner", "-encoders"], 60)[1]
            if name == "ffmpeg"
            else "libx264"
        )
    except OSError as e:
        return False, "%s: 실행하지 못함(%s)" % (name, e)
    said = re.search(r"%s version (\S+)" % name, text)
    util = re.search(r"libavutil\s+(\d+)\.\s*(\d+)\.", text)
    label = "%s %s (%s)" % (name, said.group(1) if said else "판 모름", path)
    if not util:
        return False, "%s: 판을 읽지 못함" % label
    if tuple(int(n) for n in util.groups()) < MIN_UTIL:
        return False, "%s: 5.1 이상이어야 함" % label
    if not re.search(r"\blibx264\b", coders):
        return False, "%s: libx264 가 들어 있지 않음" % label
    return True, label


def package(module, name):
    code = "import %s; from importlib.metadata import version; print(version(%r))" % (
        module,
        name,
    )
    # 도는 곳을 이 폴더로 둬서 사용자 폴더의 같은 이름 파일을 불러오지 않는다
    done, text = run([sys.executable, "-B", "-X", "utf8", "-c", code], 120, cwd=HERE)
    last = (text.strip().splitlines() or ["답 없음"])[-1]
    return done == 0, last


def library_hint(text):
    if re.search(r"lib(GL|EGL|fontconfig)\b", text):
        return "Rocky, RHEL 은 sudo dnf install -y mesa-libGL mesa-libEGL fontconfig. Debian, Ubuntu 는 sudo apt-get install -y libgl1 libegl1 libfontconfig1"
    if "DLL load failed" in text:
        return "Microsoft Visual C++ 재배포 묶음(x64)이 있어야 함"
    return ""


def pip_lines(names, folder):
    new = sys.version_info[:2] >= (3, 12)
    pins = dict(
        PINS, numpy="2.6.0" if new else "2.4.6", scipy="1.18.1" if new else "1.17.1"
    )
    python, lines = Path(sys.executable).as_posix(), []
    if sys.prefix == sys.base_prefix:
        home = "%s/.venv" % (folder.as_posix() if folder else "<영상 폴더>")
        lines.append("%s -m venv %s" % (quote(python), quote(home)))
        python = home + ("/Scripts/python.exe" if WINDOWS else "/bin/python")
    want = " ".join("%s==%s" % (n, pins[n]) for n in names)
    return lines + ["%s -m pip install --only-binary :all: %s" % (quote(python), want)]


def browser():
    """캔버스 뽑기에 쓸 브라우저. Windows 의 Chrome 은 새 프로필마다 빈 암호로 로그온해 봐 계정이 잠길 수 있어 뺀다."""
    home = Path.home()
    default = {
        "win32": Path(os.environ.get("LOCALAPPDATA", str(home))) / "ms-playwright",
        "darwin": home / "Library" / "Caches" / "ms-playwright",
    }.get(sys.platform, home / ".cache" / "ms-playwright")
    root = os.environ.get("PLAYWRIGHT_BROWSERS_PATH") or str(default)
    found = sorted(glob.glob(os.path.join(glob.escape(root), "chromium*")))
    if found:
        return "Playwright 의 Chromium (%s)" % found[-1]
    if WINDOWS:
        return ""
    chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    path = shutil.which("google-chrome") or (chrome if os.path.exists(chrome) else "")
    return "%s. --channel chrome 으로 씀" % path if path else ""


def doctor_packages():
    """(보일 줄, 빠진 꾸러미, 도움말)."""
    rows, lost, hints = [], [], []
    for module, name, blocks in PACKAGES:
        good, said = package(module, name)
        rows.append(
            (
                good,
                "%s %s" % (name, said)
                if good
                else "%s: %s. 막는 일: %s" % (name, said, blocks),
            )
        )
        if not good:
            hint = library_hint(said)
            hints.append(hint) if hint else lost.append(name)
    return rows, lost, sorted(set(hints))


def optional_tools(fit, folder):
    """없어도 막지 않는 도구를 보인다."""
    canvas = fit and package("playwright", "playwright")
    seen = browser()
    print(
        "골라 씀: 캔버스 뽑기에만 쓰는 playwright %s, 브라우저 %s"
        % (canvas[1] if canvas and canvas[0] else "없음", seen or "없음")
    )
    if fit and not canvas[0]:
        print(
            "캔버스 뽑기를 할 때만, 사용자에게 물은 뒤 설치할 것(브라우저의 판도 짝이 맞아야 함):"
        )
        print("\n".join("- %s" % h for h in pip_lines(["playwright"], folder)))
    print(
        "골라 씀: 한글 글꼴 풀기(font)에만 쓰는 node %s" % (program("node") or "없음")
    )


def doctor(a):
    folder = film_folder(a.dir) if a.dir else None
    now = "%d.%d.%d" % sys.version_info[:3]
    fit = sys.version_info[:2] >= MIN_PYTHON
    rows = [
        (
            fit,
            "파이썬 %s (%s)%s"
            % (now, sys.executable, "" if fit else ": 3.11 이상이어야 함"),
        )
    ]
    lost, hints = (
        [],
        [
            "python3.11 이상을 설치함(setup-python 스킬). Rocky 8 의 python3 은 3.6 이라 python3.11 로 부름"
        ],
    )
    if fit:
        more, lost, hints = doctor_packages()
        rows += more
    tools = [media_tool(n) for n in ("ffmpeg", "ffprobe")]
    rows += tools
    if not all(good for good, _ in tools):
        hints.append(ffmpeg_help())
    for good, text in rows:
        print("%s %s" % ("됨  " if good else "안 됨", text))
    optional_tools(fit, folder)
    if all(good for good, _ in rows):
        print("모두 됨")
        return 0
    if lost:
        hints = pip_lines(lost, folder) + hints
    print("설치하기 전에 사용자에게 물을 것:")
    print("\n".join("- %s" % h for h in hints))
    if lost:
        print(
            "- 인터넷이 없으면 같은 OS 와 파이썬의 PC 에서 받은 휠 폴더를 pip 줄 끝에 --no-index --find-links <폴더> 로 줌"
        )
    print("이것 없이도 되는 일: assets 의 HTML 8개, sound.py suggest, review.py --plan")
    return 3


def need_media():
    bad = [
        text
        for good, text in (media_tool(n) for n in ("ffmpeg", "ffprobe"))
        if not good
    ]
    if bad:
        raise Stop(3, ". ".join(bad), "사용자에게 묻고 설치함. " + ffmpeg_help())


# ---------------------------------------------------------------- font


def font_source():
    skills = SKILL.parent
    for name in FONT_SKILLS:
        path = skills / name / "vendor" / "fonts"
        if (path / (FONT + ".br")).is_file():
            return path
    raise Stop(
        2,
        "video-gen 스킬의 글꼴을 찾지 못함. 찾은 폴더: %s, 이름: %s. banker 를 다시 설치"
        % (skills, ", ".join(FONT_SKILLS)),
    )


def put_new(path, data):
    """새 파일로만 쓴다. 있는 파일이나 링크는 건드리지 않는다."""
    try:
        with open(str(path), "xb") as f:
            f.write(data)
    except FileExistsError:
        raise Stop(2, "이미 있는 파일이라 덮지 않음: %s" % path) from None


def font(a):
    fonts = own_folder(film_folder(a.dir), "fonts")
    target = fonts / FONT
    if os.path.lexists(str(target)):
        if target.is_file() and digest(target) == FONT_SHA:
            print("이미 있음: %s" % target)
            return 0
        raise Stop(2, "같은 이름의 다른 파일이 있어 덮지 않음: %s" % target)
    source, node = font_source(), program("node")
    if not node:
        raise Stop(
            3,
            "글꼴을 풀 node 가 PATH 에 없음",
            "node 를 설치하거나, 사용자가 가진 굵기 400~500 의 정적 한글 TTF 나 OTF 를 %s 에 둠"
            % fonts,
        )
    with tempfile.TemporaryDirectory(dir=str(fonts)) as temp:
        out = Path(temp) / FONT
        code, text = run([node, "-e", UNPACK, source / (FONT + ".br"), out], 120)
        if code != 0 or not out.is_file() or digest(out) != FONT_SHA:
            raise Stop(
                2,
                "글꼴을 풀지 못했거나 원본과 다름. banker 를 다시 설치. %s"
                % text.strip()[-300:],
            )
        put_new(target, out.read_bytes())
    if not os.path.lexists(str(fonts / FONT_LICENSE)):
        put_new(fonts / FONT_LICENSE, (source / FONT_LICENSE).read_bytes())
    print("글꼴: %s (Noto Sans KR, 굵기 400, SIL OFL 1.1)" % target)
    return 0


# ---------------------------------------------------------------- approve


def lines_of(edit):
    """화면 문구만 차례로. 장 번호만 고친 편집표는 다시 묻지 않는다."""
    rows = read_json(edit, "편집표")
    if not isinstance(rows, list) or not all(isinstance(r, dict) for r in rows):
        raise Stop(2, "편집표는 묶음의 JSON 목록이어야 함: %s" % edit)
    return [str(r["line"]).strip() for r in rows if "line" in r]


def question_key(row):
    return "q%d-%s" % (row[0], hashlib.sha256(row[1].encode("utf-8")).hexdigest()[:6])


def in_korean(question):
    return QUESTIONS.get(question, question)


def story(a, folder):
    """편집표를 원본의 검사에 한 번 넣어 보고, 승인할 값을 모은다."""
    if not re.match(r"^[1-9]\d*x[1-9]\d*$", a.size or "") or not a.fps or not a.seconds:
        raise Stop(
            2,
            "story 에는 --size 1920x1080 --fps 60 --seconds 24 꼴의 셋이 모두 있어야 함",
        )
    if not (0 < a.fps < 1000 and 0 < a.seconds < 36000):
        raise Stop(2, "--fps 와 --seconds 는 양수여야 함")
    if not a.product or not a.screens:
        raise Stop(
            2,
            "story 에는 --product(%s)와 --screens(%s)가 있어야 함"
            % (", ".join(PRODUCTS), ", ".join(SCREENS)),
        )
    edit = local_file(a.edit, folder)
    lines = lines_of(edit)
    code, text = run(
        [
            sys.executable,
            "-B",
            "-X",
            "utf8",
            REVIEW,
            "--plan",
            edit,
            "--fps",
            "%g" % a.fps,
            "--seconds",
            "%g" % a.seconds,
        ],
        120,
    )
    if code != 0:
        raise Stop(2, "편집표를 읽지 못함: %s" % text.strip()[-400:])
    asks = [(question_key(q), in_korean(q[1])) for q in json.loads(text)["questions"]]
    if asks:
        print(
            "편집표를 본 질문. %s 에 열쇠마다 답 한 줄을 적어 둘 것(편집표가 바뀌면 열쇠도 바뀜):"
            % (folder / "answers.json")
        )
        print("\n".join("- %s: %s" % row for row in asks))
    keep = {
        "size": a.size,
        "fps": a.fps,
        "seconds": a.seconds,
        "product": a.product,
        "screens": a.screens,
    }
    return dict(keep, edit=named(folder, edit), lines=lines), [edit]


def same_again(a, folder, flag, text):
    """받은 명령에서 답 자리만 바꾼 명령."""
    args = ["approve", "--dir", folder.as_posix(), "--gate", a.gate]
    if a.shown:
        args += ["--shown"] + [Path(x).as_posix() for x in a.shown]
    if a.gate == "story":
        args += ["--size", a.size, "--fps", "%g" % a.fps, "--seconds", "%g" % a.seconds]
        args += ["--edit", Path(a.edit).as_posix()]
        args += ["--product", a.product, "--screens", a.screens]
    return line_for(*(args + (["--silent"] if a.silent else []) + [flag, text]))


def doubt(a, state):
    """--answer 의 글을 보인 것에 한 답으로 볼 수 없는 까닭. 볼 수 있으면 빈 글."""
    if REQUEST.search(a.answer):
        return "보인 것에 한 답이 아니라 처음 부탁 글로 보임"
    alone = state.get("alone") or {}
    if (
        alone.get("gate", a.gate) != a.gate
        and 0 <= time.time() - alone["at"] < TOGETHER
    ):
        return (
            "바로 앞에서 %s 관문을 사용자에게 묻지 않은 것으로 적음"
            % GATES[alone["gate"]]
        )
    return ""


def way_of(a, folder, state):
    """관문을 적을 길. 답으로 볼 수 없으면 두 번까지 돌려보내고, 그 뒤에는 승인받지 않은 것으로 적는다."""
    if a.in_request is not None:
        return "request"
    why = doubt(a, state) if a.answer is not None else ""
    if a.answer is not None and not why:
        state.pop("alone", None)
        return "answer"
    state["alone"] = {"gate": a.gate, "at": time.time()}
    if not why:
        return "unasked"
    tries = state.setdefault("doubts", {})
    tries[a.gate] = tries.get(a.gate, 0) + 1
    if tries[a.gate] > ASKS:
        return "doubt"
    save(folder, state)
    flag, text = (
        ("--in-request", "<부탁 글에서 음악을 말한 대목>")
        if a.gate == "music"
        else ("--unasked", "<묻지 않은 까닭>")
    )
    raise Stop(
        2,
        "%s: %s. --answer 에는 보인 파일을 본 뒤에 사용자가 한 말만 적음. 그런 말을 받았으면 그 대목만 적음"
        % (GATES[a.gate], why),
        same_again(a, folder, flag, text),
    )


def approve(a):
    folder = film_folder(a.dir)
    word = (a.answer or a.unasked or a.in_request or "").strip()
    if NOTHING.match(word):
        raise Stop(
            2,
            "--answer 에는 사용자가 한 답을, --unasked 에는 묻지 못한 까닭을, --in-request 에는 부탁 글의 말을 적음",
        )
    if a.in_request is not None and a.gate != "music":
        raise Stop(2, "--in-request 는 music 에만 씀. 나머지는 --unasked 와 까닭")
    record, files = story(a, folder) if a.gate == "story" else ({}, [])
    files += [f for f in (local_file(x, folder) for x in a.shown) if f not in files]
    if a.silent and a.gate != "music":
        raise Stop(2, "--silent 는 music 에만 씀")
    if not files and not a.silent:
        raise Stop(
            2,
            "사용자에게 보인 파일을 --shown 으로 줌%s"
            % (". 소리 없이 가면 --silent" if a.gate == "music" else ""),
        )
    state = load(folder)
    way = way_of(a, folder, state)
    record.update(
        files=[{"path": named(folder, f), "sha256": digest(f)} for f in files],
        silent=bool(a.silent),
        way=way,
        words=word,
    )
    state["gates"][a.gate] = record
    save(folder, state)
    print(
        "%s: %s. 파일 %d개의 sha256 을 남김" % (GATES[a.gate], WAYS[way][0], len(files))
    )
    return 0


def gate_problem(folder, gate, record):
    """이 관문을 지금 것의 승인으로 볼 수 없는 까닭. 볼 수 있으면 빈 글."""
    if not record:
        return "기록 없음"
    if gate == "story":
        edit = folder / record["edit"]
        return (
            ""
            if edit.is_file() and lines_of(edit) == record["lines"]
            else "승인한 뒤 화면 문구가 바뀜"
        )
    for row in record["files"]:
        path = folder / row["path"]
        if not path.is_file() or digest(path) != row["sha256"]:
            return "승인한 뒤 바뀜(%s)" % row["path"]
    return ""


def approve_line(folder, gate):
    more = {
        "story": [
            "--size",
            "<가로x세로>",
            "--fps",
            "<장 수>",
            "--seconds",
            "<초>",
            "--product",
            "<%s>" % "|".join(PRODUCTS),
            "--screens",
            "<%s>" % "|".join(SCREENS),
        ],
        "pictures": ["--shown", "<보인 그림>"],
        "music": ["--shown", "<음원>"],
    }[gate]
    return (
        "%s 관문: 사용자에게 보이고 받은 답을 남김(물을 수 없으면 --answer 대신 --unasked 와 까닭): %s"
        % (
            GATES[gate],
            line_for(
                "approve",
                "--dir",
                folder.as_posix(),
                "--gate",
                gate,
                *(more + ["--answer", "<사용자의 답>"]),
            ),
        )
    )


# ---------------------------------------------------------------- check


def new_check(folder):
    home = own_folder(folder, "studio")
    for n in range(1, 10000):
        path = home / ("check-%03d" % n)
        try:
            path.mkdir()
            return path
        except FileExistsError:
            continue
    raise Stop(2, "검사 폴더가 너무 많음: %s" % home)


def spans(rows, fps, seconds, kind, what):
    """정한 초보다 긴 구간마다 (열쇠, 물을 글)."""
    long = [(a, b) for a, b in rows if (b - a + 1) / fps > seconds]
    return [
        (
            "%s%d-%d" % (kind, a, b),
            "%.1f초부터 %.1f초까지 %s" % (a / fps, (b + 1) / fps, what),
        )
        for a, b in sorted(long)
    ]


def size_flaws(got, plan):
    size, frames = (
        "%dx%d" % tuple(got["dimensions"]),
        round(plan["seconds"] * plan["fps"]),
    )
    flaws = []
    if size != plan["size"]:
        flaws.append("크기가 %s. 승인한 크기는 %s" % (size, plan["size"]))
    if abs(got["fps"] - plan["fps"]) > 0.001:
        flaws.append("초당 %g장. 승인한 것은 %g장" % (got["fps"], plan["fps"]))
    if got["frames"] != frames:
        flaws.append(
            "모두 %d장(%.2f초). 승인한 길이는 %d장(%g초)"
            % (got["frames"], got["seconds"], frames, plan["seconds"])
        )
    return flaws


def judge(got, plan, silent):
    """(흠, 까닭을 적어야 넘어갈 것). 원본의 종료 0 이 막지 않는 검은 화면과 멈춘 화면도 본다."""
    flaws = size_flaws(got, plan) + [
        "review.py: %s" % e for e in got["errors"] if e not in OWN
    ]
    look, n, fps = got["inspect"], got["frames"], got["fps"]
    for name, what in (
        ("near_solid_runs", "검은 화면이나 단색 화면"),
        ("low_motion_runs", "멈춘 화면"),
    ):
        if sum(b - a + 1 for a, b in look[name]) >= MOSTLY * n:
            flaws.append("영상의 거의 모두가 %s" % what)
    if silent and got.get("audio"):
        flaws.append("소리 없이 가기로 했는데 소리 트랙이 있음")
    asks = spans(
        look["near_solid_runs"],
        fps,
        SOLID_SECONDS,
        "solid",
        "검은 화면이나 단색 화면. 일부러 둔 것인가",
    )
    asks += spans(
        look["low_motion_runs"],
        fps,
        STILL_SECONDS,
        "still",
        "거의 멈춘 화면. 일부러 둔 것인가",
    )
    asks += [
        (question_key(q), "%d번 장: %s" % (q[0], in_korean(q[1])))
        for q in got.get("edit", {}).get("questions", [])
    ]
    return flaws, asks


def answers(folder):
    path = folder / "answers.json"
    if not path.is_file():
        return {}
    rows = read_json(path, "답")
    if not isinstance(rows, dict):
        raise Stop(2, "답은 열쇠와 글의 JSON 이어야 함: %s" % path)
    return {
        k: " ".join(v.split())
        for k, v in rows.items()
        if isinstance(v, str) and not NOTHING.match(v.strip())
    }


def span_of(key):
    """답의 열쇠가 가리키는 첫 장과 마지막 장. 열쇠가 아니면 None."""
    m = re.match(r"^(?:q(\d+)-[0-9a-f]{6}|(?:solid|still)(\d+)-(\d+))$", key)
    return m and tuple(int(x) for x in (m.group(1, 1) if m.group(1) else m.group(2, 3)))


def told_frames(folder, plan):
    """까닭을 적은 자리마다 앞뒤와 함께 뽑을 장. 영상 밖의 장을 청하면 원본이 검사를 멈추므로, 편집표에 있는 장까지만 청한다."""
    rows = read_json(folder / plan["edit"], "편집표")
    rows = [r for r in rows if isinstance(r, dict)] if isinstance(rows, list) else []
    marks = [r.get(k) for r in rows for k in ("frame", "readable")]
    last = max([f for f in marks if type(f) is int] or [0])
    places = [x for x in map(span_of, answers(folder)) if x]
    return sorted({min((a + b) // 2, last) for a, b in places if a <= last})


def review_command(folder, movie, plan, out, silent):
    cmd = [sys.executable, "-B", "-X", "utf8", REVIEW, movie, "--out", out]
    cmd += [
        "--web",
        "--strict-cadence",
        "--auto",
        "--html",
        "--launch",
        "--max-peak=-1",
    ]
    cmd += [
        "--fps",
        "%.12g" % plan["fps"],
        "--seconds",
        "%.12g" % plan["seconds"],
        "--size",
        plan["size"],
    ]
    cmd += ["--edit", folder / plan["edit"]] + (["--silent"] if silent else [])
    frames = told_frames(folder, plan)
    return cmd + (["--frame"] + [str(f) for f in frames] if frames else [])


def run_review(folder, movie, plan, silent, limit):
    """새 폴더에 원본 검사를 돌린다. 새 report.json 이 있으면 검사한 것, 없으면 돌지 못한 것이다."""
    home = new_check(folder)
    before = digest(movie)
    log = home / "review.log"
    code, text = run(
        review_command(folder, movie, plan, home / "review", silent), limit, log=log
    )
    if code is None:
        raise Stop(
            1,
            "검사가 %d초 안에 끝나지 않음" % limit,
            "더 긴 시간을 줘 다시 검사함: %s" % check_line(folder, movie, limit * 2),
        )
    done = home / "review" / "report.json"
    if not done.is_file():
        last = (text.strip().splitlines() or ["출력 없음"])[-1]
        raise Stop(
            2,
            "검사하지 못함(흠이 나온 것이 아님). 영상이나 편집표를 읽지 못했을 수 있음: %s. 전체 출력은 %s"
            % (last, log),
        )
    if digest(movie) != before:
        raise Stop(
            1,
            "검사하는 동안 영상이 바뀜",
            "렌더가 끝난 뒤 다시 검사함: %s" % check_line(folder, movie),
        )
    return home, before, read_json(done, "검사 결과")


def check_line(folder, movie, limit=0):
    args = ["check", "--dir", folder.as_posix(), Path(movie).as_posix()]
    return line_for(*(args + (["--limit", str(limit)] if limit else [])))


def png(path, width, height, body):
    def chunk(tag, data):
        return (
            struct.pack("!I", len(data))
            + tag
            + data
            + struct.pack("!I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    head = struct.pack("!IIBBBBB", width, height, 8, 2, 0, 0, 0)
    data = (
        chunk(b"IHDR", head)
        + chunk(b"IDAT", zlib.compress(body, 2))
        + chunk(b"IEND", b"")
    )
    put_new(path, b"\x89PNG\r\n\x1a\n" + data)


def band(width, code):
    """모음 그림 위에 붙일 번호 띠. 여는 사람만 읽는다."""
    s = max(4, min(width // 40, 16))
    rows = [b"\0" + b"\xff" * (3 * width)] * s
    for y in range(5):
        cells = "0" + "0".join(
            "{:03b}".format(int(DIGIT_ROWS[int(d)][y])) for d in code
        )
        ink = b"".join((b"\0" if c == "1" else b"\xff") * (3 * s) for c in cells)[
            : 3 * width
        ]
        rows += [b"\0" + ink + b"\xff" * (3 * width - len(ink))] * s
    return b"".join(rows + rows[:s]), 7 * s


def stamp(source, target, code):
    """review.py 가 쓴 그림(8비트 RGB, 거름 없음)의 위에 번호를 붙인 새 그림."""
    raw, at, packed = source.read_bytes(), 8, b""
    width, height = struct.unpack("!II", raw[16:24])
    while at < len(raw):
        size = struct.unpack("!I", raw[at : at + 4])[0]
        if raw[at + 4 : at + 8] == b"IDAT":
            packed += raw[at + 8 : at + 8 + size]
        at += 12 + size
    body = zlib.decompress(packed)
    if len(body) != (3 * width + 1) * height:
        raise Stop(2, "모음 그림의 꼴이 다름: %s" % source)
    top, tall = band(width, code)
    png(target, width, height + tall, top + body)


def kind_of(name):
    return re.match(r"(?:look-\d+-)?([a-z]*)", name).group(1)


def cells(sheet, span):
    """모음 그림에서 span 안의 장이 놓인 칸들(1부터)."""
    frames = sheet.get("frames_in_reading_order", [])
    return [i for i, f in enumerate(frames, 1) if span[0] <= f <= span[1]]


def chosen(sheets, keys):
    """확인할 모음 그림들. 까닭을 적은 장이 든 그림이 없으면 그 장의 앞뒤를 뽑은 그림을 더한다."""
    picked = [s for s in sheets if kind_of(s["file"]) in LOOKS]
    strips = [s for s in picked if kind_of(s["file"]) == "strip"]
    picked = [s for s in picked if s not in strips]
    for span in map(span_of, keys):
        if not any(cells(s, span) for s in picked):
            picked += [s for s in strips if cells(s, span)][:1]
    return picked


def looks(home, sheets, number):
    """확인하는 에이전트가 열 그림과, 그 번호를 본 사람만 아는 값의 해시."""
    made = []
    for i, name in enumerate([s["file"] for s in sheets], 1):
        code = "%04d" % secrets.randbelow(10000)
        path = home / ("look-%02d-%s" % (i, name))
        stamp(home / "review" / name, path, code)
        made.append({"path": path.name, "seen": seen(number, i, code)})
    return made


def seen(number, i, code):
    return hashlib.sha256(("%s %d %s" % (number, i, code)).encode()).hexdigest()


def reason_lines(sheets, pictures, told):
    """까닭마다 질문, 까닭, 그 장이 든 그림과 칸."""
    rows = []
    for key, text in told:
        spots = [(p["path"], cells(s, span_of(key))) for s, p in zip(sheets, pictures)]
        where = [
            "%s 의 %s째 칸" % (name, "%d~%d" % (at[0], at[-1]) if at[1:] else at[0])
            for name, at in spots
            if at
        ]
        rows.append(
            "- %s\n  - 볼 곳: %s"
            % (
                text,
                ", ".join(where) or "그 장을 뽑지 못함. 가장 가까운 앞뒤 장으로 봄",
            )
        )
    return "\n".join(rows) or "없음"


def write_verify(folder, home, plan, number, pictures, reasons):
    form = (HERE / "verify.md").read_text(encoding="utf-8")
    kinds = {kind_of(p["path"]) for p in pictures}
    fill = {
        "<영상 폴더>": folder.as_posix(),
        "<편집표>": (folder / plan["edit"]).as_posix(),
        "<검사 결과>": (home / "review" / "report.json").as_posix(),
        "<검사 번호>": number,
        "<그림 목록>": "\n".join(
            "%d. %s" % (i, (home / p["path"]).as_posix())
            for i, p in enumerate(pictures, 1)
        ),
        "<그림 설명>": "\n".join(
            "- `%s`: %s" % (k, LOOKS[k][0]) for k in LOOKS if k in kinds
        ),
        "<이음매 판정>": "`join` 그림에서 앞뒤가 이어지는가. 한 장만 튀는 것이 없는가"
        if "join" in kinds
        else "이 영상에는 이음매 그림이 없다. `이음매 없음. 판정하지 않음` 이라고만 적는다",
        "<까닭 판정>": "까닭을 적은 것이 없다. `까닭 없음. 판정하지 않음` 이라고만 적는다"
        if reasons == "없음"
        else '위 "적어 둔 까닭" 마다 볼 곳을 보고, 까닭이 말하는 물체, 색, 자리, 움직임이 그 장과 앞뒤 장에 실제로 보이는가. 보이지 않는 것을 말하면 어긋남이다. 영상의 다른 자리에서 일어난 일을 그 장의 일로 적은 것도 어긋남이다. 만든 뜻과 소리처럼 그림으로 알 수 없는 말은 판정하지 않는다',
        "<번호 자리>": " ".join(["<네 자리>"] * len(pictures)),
        "<까닭 목록>": reasons,
    }
    for key, value in fill.items():
        form = form.replace(key, value)
    put_new(home / "verify.md", form.encode("utf-8"))


def facts(got, movie):
    audio, blank = got.get("audio") or {}, "재지 못함"
    loud, peak = audio.get("integrated_lufs"), audio.get("true_peak_dbtp")
    return {
        "bytes": movie.stat().st_size,
        "size": "%dx%d" % tuple(got["dimensions"]),
        "fps": got["fps"],
        "seconds": got["seconds"],
        "audio": audio
        and "통합 %s LUFS, 최고 %s dBTP"
        % (blank if loud is None else loud, blank if peak is None else peak),
        "color": got.get("headers", {}).get("coverage", ""),
    }


def shown_todo(folder, movie, state, open_asks, flaws):
    """검사 뒤에 할 일 하나."""
    again = check_line(folder, movie)
    if state["failed"] >= ROUNDS:
        return "흠이 %d번 이어짐. 더 고치지 말고 미완료로 보고함: %s" % (
            state["failed"],
            line_for("report", "--dir", folder.as_posix(), Path(movie).as_posix()),
        )
    if flaws:
        return "흠을 고쳐 새 이름으로 렌더하고, 그 영상으로 다시 검사함: %s" % again
    if open_asks:
        return (
            "그 자리를 열어 보고, 일부러 둔 것이면 %s 파일에 열쇠마다 까닭 한 줄을 적음. 아니면 영상을 고침. 그 뒤 다시 검사함: %s"
            % (folder / "answers.json", again)
        )
    return verdict_todo(folder, state)


def check(a):
    folder = film_folder(a.dir)
    movie = local_file(a.movie, folder if not os.path.exists(a.movie) else None)
    state = load(folder)
    plan = state["gates"].get("story")
    wrong = gate_problem(folder, "story", plan)
    if wrong:
        raise Stop(1, "%s: %s" % (GATES["story"], wrong), approve_line(folder, "story"))
    need_media()
    silent = bool((state["gates"].get("music") or {}).get("silent"))
    home, sha, got = run_review(folder, movie, plan, silent, a.limit)
    number = hashlib.sha256(("%s %s" % (sha, home.name)).encode()).hexdigest()[:8]
    flaws, asks = judge(got, plan, silent)
    told = answers(folder)
    open_asks = [row for row in asks if row[0] not in told]
    reasons = [(k, "%s 까닭: %s" % (text, told[k])) for k, text in asks if k in told]
    sheets = chosen(got["sheets"], [key for key, _ in reasons])
    pictures = looks(home, sheets, number)
    write_verify(
        folder, home, plan, number, pictures, reason_lines(sheets, pictures, reasons)
    )
    state["failed"] = state.get("failed", 0) + 1 if flaws or open_asks else 0
    state["check"] = {
        "home": home.name,
        "movie": movie.as_posix(),
        "sha256": sha,
        "number": number,
        "facts": facts(got, movie),
        "edit": digest(folder / plan["edit"]),
        "looks": pictures,
        "flaws": flaws,
        "open": ["%s: %s" % row for row in open_asks],
        "told": [text for _, text in reasons],
        "answers": {key: told[key] for key, _ in reasons},
    }
    state["asked"] = {}
    save(folder, state)
    print("검사 %s. 결과 폴더: %s" % (number, home))
    print(
        "\n".join(
            ["흠: %s" % f for f in flaws]
            + ["까닭이 없음: %s: %s" % row for row in open_asks]
        )
        or "흠 없음"
    )
    print("지금 할 일: %s" % shown_todo(folder, movie, state, open_asks, flaws))
    return 1 if flaws or open_asks else 0


# ---------------------------------------------------------------- report


def verdict_todo(folder, state):
    now = state["check"]
    return (
        "확인하는 에이전트를 새로 띄워 %s 파일을 읽고 판정하게 함. 받은 마지막 줄을 고치지 않고 줌: %s"
        % (
            (folder / "studio" / now["home"] / "verify.md").as_posix(),
            line_for(
                "report",
                "--dir",
                folder.as_posix(),
                now["movie"],
                "--verdict",
                "<받은 마지막 줄>",
            ),
        )
    )


def lost_items(verdict):
    """판정 줄의 못 본 항목들. 칸이 없으면 None."""
    lost = re.search(r"못 본 항목 *: *(.+)$", verdict)
    if not lost:
        return None
    items = [x.strip(" .`*") for x in re.split(r"[,;]", lost.group(1))]
    return [x for x in items if not NOTHING.match(x)]


def in_list(item, pictures):
    """못 본 항목 하나가 열어야 할 그림을 말하는지. 이름의 일부, 번호, 뭉뚱그린 말이면 그렇다고 본다."""
    text, kinds = item.lower(), {kind_of(p["path"]) for p in pictures}

    def names(kind):
        korean = LOOKS[kind][1] if kind in LOOKS else kind
        return re.search(
            r"(?<![a-z])%s(?![a-z])|%s\s*(?:모음\s*)?(?:그림|시트)" % (kind, korean),
            text,
        )

    # 다른 자리의 앞뒤 그림은 열지 말라고 한 것이다
    for name in re.findall(r"strip-\d+", text):
        if not any(name in p["path"] for p in pictures):
            text = re.sub(name + r"(?:\.png)?(?:\s*(?:그림|시트))?", "", text)
    if any(names(k) for k in kinds) or re.search(r"모두|전부|나머지|\ball\b", text):
        return True
    other = [k for k in LOOKS if k not in kinds and names(k)]
    if other:  # 목록에 없는 종류의 이름과 장 수에 든 숫자는 번호가 아니다
        text = re.sub(
            r"(?:look-\w+-)?(?:%s)[-\w.]*|\d+\s*장" % "|".join(other), "", text
        )
    elif re.search(r"그림|시트|이미지|picture|image|sheet|\.png", text):
        return True
    text = re.sub(r"[\d.]+\s*(?:초|px|pt|%|ms)", "", text)
    return any(1 <= int(n) <= len(pictures) for n in re.findall(r"\d+", text))


def verdict_gap(verdict, now):
    """승인으로 볼 수 없는 까닭. 맞는 번호는 말하지 않는다. 말하면 그것을 판정에 채워 넣는다."""
    if not verdict:
        return "확인하는 에이전트의 판정을 받지 않음"
    said = set(re.findall(r"\b(?:APPROVE|REJECT|REVISE)\b", verdict))
    if len(said) != 1:
        return "판정이 APPROVE, REJECT, REVISE 가운데 하나로 나오지 않음"
    if now["number"] not in verdict:
        return "판정에 이 검사의 번호가 없음. 앞의 영상을 본 판정일 수 있음"
    if said != {"APPROVE"}:
        return said.pop()
    codes = re.search(r"확인 번호 *:? *((?:\d{4}[ ,]*)+)", verdict)
    codes = re.findall(r"\d{4}", codes.group(1)) if codes else []
    want = [p["seen"] for p in now["looks"]]
    if [seen(now["number"], i, c) for i, c in enumerate(codes, 1)] != want:
        return "그림에 적힌 확인 번호가 없거나 다름. 그림을 열지 않은 판정일 수 있음"
    items = lost_items(verdict)
    if items is None:
        return "못 본 항목이 남음(칸이 없음)"
    left = [x for x in items if in_list(x, now["looks"])]
    return "열지 않은 그림이 남음(%s)" % ", ".join(left) if left else ""


def once_more(folder, state, kind):
    """이 검사에서 같은 까닭으로 돌려보낼 수 있는지. 끝이 있어야 같은 자리를 맴돌지 않는다."""
    times = state["asked"].get(kind, 0)
    state["asked"][kind] = times + 1
    save(folder, state)
    return times < ASKS


def rejected(folder, state, verdict, word):
    """REJECT 와 REVISE(까닭만 어긋남)를 함께 센다. 같은 판정을 두 번 세지 않는다."""
    if state["asked"].get("reject") != verdict:
        state["asked"]["reject"] = verdict
        state["rejects"] = state.get("rejects", 0) + 1
        save(folder, state)
    if state["rejects"] < ROUNDS:
        if word == "REVISE":
            raise Stop(
                1,
                "확인 판정이 REVISE. 적어 둔 까닭이 그림과 다름",
                "판정이 짚은 장을 열어 보고 %s 의 까닭을 실제로 보이는 대로 고친 뒤 같은 영상을 다시 검사함: %s"
                % (
                    folder / "answers.json",
                    check_line(folder, state["check"]["movie"]),
                ),
            )
        raise Stop(
            1,
            "확인 판정이 REJECT",
            "판정이 짚은 흠을 고쳐 새 이름으로 렌더하고 다시 검사함: %s"
            % check_line(folder, "<새 영상>"),
        )
    return "확인 판정이 %s. %d번 고쳐도 승인받지 못함" % (word, state["rejects"])


def gate_states(folder, state):
    """(관문, 막는 까닭, 적은 길). 까닭이 빈 글이면 막지 않는다."""
    rows = []
    for gate in GATES:
        record = state["gates"].get(gate)
        wrong = gate_problem(folder, gate, record)
        rows.append((gate, wrong, (record or {}).get("way", "unasked")))
    return rows


def gate_head(folder, state):
    """보고 첫 줄에 붙일, 승인 없이 지난 관문."""
    rows = gate_states(folder, state)
    free = [GATES[g] for g, wrong, way in rows if wrong or way in ("unasked", "doubt")]
    said = [GATES[g] for g, wrong, way in rows if not wrong and way == "request"]
    text = ". 승인받지 않은 관문: %s" % (", ".join(free) or "없음")
    return text + (". 부탁 글대로 한 관문: %s" % ", ".join(said) if said else "")


def unfinished(folder, state, movie, verdict, alone):
    """완료라 할 수 없는 까닭. 아직 할 일이 있으면 Stop."""
    now = state["check"]
    if now["flaws"] or now["open"]:
        if state["failed"] < ROUNDS:
            raise Stop(
                1,
                "검사에서 나온 것이 남음",
                shown_todo(folder, movie, state, now["open"], now["flaws"]),
            )
        return "검사에서 나온 흠이 남음"
    for gate, wrong, _ in gate_states(folder, state):
        if wrong:
            if once_more(folder, state, gate):
                raise Stop(
                    1, "%s: %s" % (GATES[gate], wrong), approve_line(folder, gate)
                )
            return "승인이 없음(%s: %s)" % (GATES[gate], wrong)
    # 이 검사가 이미 받은 REJECT 나 REVISE 를 --no-agent 로 덮지 못한다
    if alone and not state["asked"].get("reject"):
        return "독립 검토 없음(확인하는 에이전트를 띄울 수 없음: %s)" % alone
    verdict = state["asked"]["reject"] if alone else verdict
    gap = verdict_gap(verdict, now)
    if gap in ("REJECT", "REVISE"):
        return rejected(folder, state, verdict, gap)
    if gap and once_more(folder, state, "verdict"):
        raise Stop(1, gap, "빠진 것을 채워 넣지 말 것. " + verdict_todo(folder, state))
    return gap


def gate_lines(folder, state):
    rows = []
    for gate, wrong, way in gate_states(folder, state):
        record, (said, label) = state["gates"].get(gate), WAYS[way]
        said = "승인 없음(%s)" % wrong if wrong else said
        words = ". %s: %s" % (label, record["words"]) if record else ""
        rows.append("- %s: %s%s" % (GATES[gate], said, words))
    return rows


def origin_lines(state):
    plan, music = state["gates"].get("story"), state["gates"].get("music")
    rows = (
        [
            "- 제품: %s" % PRODUCTS[plan["product"]],
            "- 제품 화면: %s" % SCREENS[plan["screens"]],
        ]
        if plan
        else []
    )
    if not music:
        return rows
    names = "없음" if music["silent"] else ", ".join(f["path"] for f in music["files"])
    rights = (
        ""
        if music["silent"]
        else ". 이용 조건과 표기할 것은 확인하지 않음. 음원의 출처에서 직접 확인할 것"
    )
    return rows + ["- 음원: %s%s" % (names, rights)]


def review_line(state, verdict, alone):
    if not alone:
        return "- 확인 판정: %s" % (verdict or "받지 않음")
    had = state["asked"].get("reject")
    return "- 확인 판정: %s" % (had or "받지 않음. 독립 검토 없음. 까닭: %s" % alone)


def takes_one_name(path):
    """rebuild.py 가 새 영상 이름 하나만 받는지. 돌리지 않고 글로만 보고, 알 수 없으면 아니라고 한다."""
    try:
        nodes = list(ast.walk(ast.parse(path.read_bytes())))
    except (OSError, SyntaxError, ValueError):
        return False
    names, spots = 0, set()
    for node in nodes:
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
            if node.func.attr == "add_subparsers":
                return False
            if node.func.attr == "add_argument" and node.args:
                if not str(getattr(node.args[0], "value", "-")).startswith("-"):
                    names += 1
                elif any(k.arg == "required" for k in node.keywords):
                    return False
        elif isinstance(node, ast.Subscript) and isinstance(node.value, ast.Attribute):
            if node.value.attr == "argv":
                spots.add(getattr(node.slice, "value", None))
    return names == 1 if names else spots - {0} == {1}


def rebuild_line(folder, movie):
    script = folder / "rebuild.py"
    if not script.is_file():
        return "- 다시 만드는 명령: 없음. 영상 폴더에 rebuild.py 가 없음"
    if not takes_one_name(script):
        return (
            "- 다시 만드는 명령: 없음. rebuild.py 가 새 영상 이름 하나를 받는 꼴이 아님"
        )
    stem, n = Path(movie).stem + "-rebuild", 1
    new = folder / (stem + ".mp4")
    while os.path.lexists(str(new)):
        n += 1
        new = folder / ("%s-%d.mp4" % (stem, n))
    return "- 다시 만드는 명령(돌려 보지 않음): %s" % python_line(
        script, new.as_posix()
    )


def film_lines(folder, state, verdict, alone):
    now = state["check"]
    got = now["facts"]
    rows = [
        "- 영상: %s" % now["movie"],
        "- 길이 %.2f초, 크기 %s, 초당 %g장, 용량 %.1fMB"
        % (got["seconds"], got["size"], got["fps"], got["bytes"] / 1e6),
        "- 소리: %s"
        % (got["audio"] + ". 소리는 크기만 쟀고 듣지 않음" if got["audio"] else "없음"),
    ]
    rows += ["- 남은 흠: %s" % t for t in now["flaws"] + now["open"]]
    rows += ["- 까닭을 적고 넘긴 것: %s" % t for t in now["told"]]
    blind = "보통 속도로 이어 보지 않고 뽑은 장만 봄. 직접 끝까지 보고 들어 볼 것"
    if got["color"]:
        blind += ". 파일 머리의 색 표시는 일부만 읽힘"
    rows.append("- 못 본 것: %s" % blind)
    rows.append(review_line(state, verdict, alone))
    notes = [x for x in lost_items(verdict) or [] if not in_list(x, now["looks"])]
    if notes:
        rows.append(
            "- 확인한 에이전트의 참고(확인할 그림 목록에 없는 것): %s"
            % ", ".join(notes)
        )
    rows.append(
        "- 검사 폴더: %s. 작업용이므로 영상과 함께 넘기지 않음"
        % (folder / "studio" / now["home"]).as_posix()
    )
    rows.append(rebuild_line(folder, now["movie"]))
    return rows


def send(head, rows):
    print(
        "\n".join(["[보낼 글]", "cinetic-studio %s" % head] + rows + ["[보낼 글 끝]"])
    )


def stopped(folder, state):
    """정식 렌더 앞에서 멈춘 때의 글."""
    if not state["gates"]:
        raise Stop(
            2, "남긴 관문이 없어 보고할 것이 없음", approve_line(folder, "story")
        )
    files = sorted({f["path"] for r in state["gates"].values() for f in r["files"]})
    rows = (
        gate_lines(folder, state)
        + origin_lines(state)
        + ["- 볼 것: %s" % (folder / f).as_posix() for f in files]
    )
    send(
        "멈춤: 정식 렌더 전" + gate_head(folder, state),
        rows + ["- 완성한 영상은 없음"],
    )
    return 0


def report(a):
    folder, verdict = film_folder(a.dir), a.verdict.strip()
    alone = " ".join((a.no_agent or "").split())
    if a.no_agent is not None and (NOTHING.match(alone) or not a.movie):
        raise Stop(
            2, "--no-agent 에는 영상과 함께, 에이전트를 띄울 수 없는 까닭을 적음"
        )
    state = load(folder)
    if not a.movie:
        return stopped(folder, state)
    movie = local_file(a.movie, folder if not os.path.exists(a.movie) else None)
    now, plan = state.get("check"), state["gates"].get("story")
    if not now or now["sha256"] != digest(movie):
        raise Stop(
            1,
            "이 영상을 검사한 기록이 없음",
            "먼저 검사함: %s" % check_line(folder, movie),
        )
    if not (folder / plan["edit"]).is_file() or now["edit"] != digest(
        folder / plan["edit"]
    ):
        raise Stop(
            1, "검사한 뒤 편집표가 바뀜", "다시 검사함: %s" % check_line(folder, movie)
        )
    told = answers(folder)
    if any(told.get(k) != v for k, v in now.get("answers", {}).items()):
        raise Stop(
            1,
            "검사한 뒤 answers.json 의 까닭이 바뀜",
            "다시 검사함: %s" % check_line(folder, movie),
        )
    why = unfinished(folder, state, movie, verdict, alone)
    head = "미완료: %s" % why if why else "완료"
    head += gate_head(folder, state).replace(". 승인받지 않은 관문: 없음", "")
    send(
        head,
        film_lines(folder, state, verdict, alone)
        + gate_lines(folder, state)
        + origin_lines(state),
    )
    return 1 if why else 0


# ---------------------------------------------------------------- 명령줄


def parser():
    top = argparse.ArgumentParser(description="cinetic-studio 의 실행기")
    subs = top.add_subparsers(dest="command")
    subs.required = True
    p = subs.add_parser("doctor", help="파이썬, 꾸러미, ffmpeg, 브라우저를 봄")
    p.add_argument("--dir", help="영상 폴더. 설치 줄에 넣음")
    p = subs.add_parser("font", help="한글 글꼴을 영상 폴더의 fonts 에 풂")
    p.add_argument("--dir", required=True)
    p = subs.add_parser("approve", help="관문에서 보인 파일과 사용자의 답을 남김")
    p.add_argument("--dir", required=True)
    p.add_argument("--gate", required=True, choices=list(GATES))
    p.add_argument("--shown", nargs="+", default=[], help="사용자에게 보인 파일")
    who = p.add_mutually_exclusive_group(required=True)
    who.add_argument("--answer", help="보인 파일을 본 뒤에 사용자가 한 말")
    who.add_argument("--unasked", help="묻지 않은 까닭. 보고 첫 줄에 드러남")
    who.add_argument(
        "--in-request",
        help="music: 음악이나 소리 없음을 정한 대목을 부탁 글에서 글자 그대로 옮김",
    )
    p.add_argument("--size", help="story: 가로x세로")
    p.add_argument("--fps", type=float, help="story: 초당 장 수")
    p.add_argument("--seconds", type=float, help="story: 길이(초)")
    p.add_argument("--edit", default="edit.json", help="story: 편집표")
    p.add_argument("--product", choices=list(PRODUCTS))
    p.add_argument("--screens", choices=list(SCREENS))
    p.add_argument("--silent", action="store_true", help="music: 소리 없이 감")
    p = subs.add_parser("check", help="완성 영상을 새 폴더에서 검사")
    p.add_argument("--dir", required=True)
    p.add_argument("movie")
    p.add_argument("--limit", type=int, default=1800, help="검사의 시간 제한(초)")
    p = subs.add_parser(
        "report", help="마지막 답에 옮길 글. 영상을 빼면 정식 렌더 전에 멈춘 보고"
    )
    p.add_argument("--dir", required=True)
    p.add_argument("movie", nargs="?")
    who = p.add_mutually_exclusive_group()
    who.add_argument("--verdict", default="", help="확인하는 에이전트의 마지막 줄")
    who.add_argument(
        "--no-agent",
        metavar="까닭",
        help="에이전트를 띄울 수 없는 까닭. 바로 미완료 글을 내고 까닭을 거기 실음",
    )
    return top


def main(argv=None):
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    a = parser().parse_args(argv)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))
    try:
        if a.command != "doctor" and sys.version_info[:2] < MIN_PYTHON:
            raise Stop(
                3,
                "파이썬 3.11 이상이어야 함. 지금은 %d.%d" % sys.version_info[:2],
                "빠진 것을 봄: %s" % line_for("doctor"),
            )
        if a.command == "check" and a.limit < 1:
            raise Stop(2, "--limit 는 1 이상")
        return {
            "doctor": doctor,
            "font": font,
            "approve": approve,
            "check": check,
            "report": report,
        }[a.command](a)
    except Stop as e:
        print("오류: %s" % e if e.code > 1 else "아직: %s" % e)
        if e.todo:
            print("지금 할 일: %s" % e.todo)
        return e.code
    except OSError as e:
        print("오류: 파일을 읽거나 쓰지 못함: %s" % e)
        return 2


if __name__ == "__main__":
    sys.exit(main())
