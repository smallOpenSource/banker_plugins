"""도구 찾기, 받아 주는 판, 설치 안내.

emg.py 가 맨 위에서 가져오는 파일이다. 옛 파이썬에서도 안내를 낼 수 있게 표준 라이브러리와
파이썬 3.6 이 읽는 문법만 쓴다.
"""

import json
import os
import pathlib
import platform
import re
import shutil
import subprocess
import sys
import sysconfig
import tempfile

PYTHONS = ((3, 11), (3, 15))  # 돌려 본 판의 처음과 끝
HYPERFRAMES = "0.8.216"  # 돌려 본 판
# 블렌더의 찾는 차례, 판 방침, 고르는 법은 codebase-video 의 references/find-blender.mjs 와 같다.
# scripts/blender-policy.test.mjs 가 둘을 견준다
BLENDERS = ("4.5", "5.2", "5.3")  # 돌려 본 계열
BLENDER_RANGE = "4.5 이상 6.0 미만"
BLENDER_ENV = ("EMG_BLENDER", "BANKER_BLENDER")  # 앞의 것이 먼저
# 받아 주는 Node. 계열마다 (macOS 와 Linux, Windows) 의 가장 낮은 판이고, 없는 계열은 막는다.
# 이보다 낮은 판은 닫힌 프록시를 모른다. Windows 의 24.13.0 까지는 HyperFrames 가 폴더를 지울 때
# 한글 경로에서 프로세스가 죽는다.
NODES = {
    22: ((22, 21, 0), (22, 21, 0)),
    24: ((24, 5, 0), (24, 13, 1)),
    26: ((26, 13, 0), (26, 13, 0)),
}
# HyperFrames 를 돌리는 node 의 판과 자리를 적고, HyperFrames 의 코드가 돌기 전에 끝낸다
NODE_NOTE = """require("fs").writeFileSync(
  __dirname + "/node.json", JSON.stringify([process.version, process.execPath]));
process.exit(0);
"""
# 전체판 Chrome 을 쓰라는 HyperFrames 의 말. Windows 에서 그대로 하면 로그온 실패가 쌓여 계정이 잠긴다
FULL_CHROME = re.compile(
    r"Google[ \\/]*Chrome|google-chrome|chromium-browser|Chrome/Chromium|Any Chrome"
    r"|(?:installed|system|which) Chrome",
    re.I,
)


class Stop(Exception):
    """까닭을 말하고 멈춘다. code 는 종료 코드."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


def python_problem():
    """받아 주지 않는 파이썬이면 그 안내, 아니면 빈 글."""
    if PYTHONS[0] <= tuple(sys.version_info[:2]) <= PYTHONS[1]:
        return ""
    low, high = (".".join(map(str, v)) for v in PYTHONS)
    now = ".".join(map(str, sys.version_info[:3]))
    return (
        f"Python {low} 에서 {high} 까지만 받음. 지금은 {now}: {sys.executable}. "
        f"python{high} 부터 python{low} 까지 차례로 찾아 그 이름으로 다시 부르고, 없으면 "
        "setup-python 스킬로 설치함. Rocky 8 과 RHEL 8 에서는 python3.11 로 부름"
    )


def pip_advice(package):
    """지금 도는 파이썬에 package 를 넣는 방법. 다른 파이썬에 넣으면 여기서는 계속 없다."""
    mark = os.path.join(sysconfig.get_path("stdlib"), "EXTERNALLY-MANAGED")
    if sys.prefix == sys.base_prefix and os.path.isfile(mark):
        inside = "Scripts\\python.exe" if os.name == "nt" else "bin/python"
        way = (
            f'이 파이썬은 pip 를 막음. "{sys.executable}" -m venv <새 폴더> 로 만든 '
            f"<새 폴더>/{inside} 에 -m pip install {package} 를 하고, 그 파이썬으로 emg.py 를 부름. "
            "Debian 과 Ubuntu 는 python3-venv 꾸러미가 먼저 있어야 함"
        )
    else:
        way = f'설치 명령: "{sys.executable}" -m pip install {package}'
    # PowerShell 은 따옴표로 시작하면 글로 본다. cmd 와 Git Bash 에서는 & 가 문법 오류다
    if os.name == "nt":
        way += ". PowerShell 에서는 맨 앞에 & 를 붙임"
    return way + (
        ". 인터넷이 없으면 받아 둔 wheel 의 폴더를 주어 끝에 "
        "--no-index --find-links <폴더> 를 붙임"
    )


# ---- 찾기 ----


def _names(name):
    """찾을 파일의 이름. 확장자 없는 hyperframes 는 셸 스크립트라 Windows 가 실행하지 못한다."""
    if os.name != "nt" or os.path.splitext(name)[1]:
        return [name]
    order = (".cmd", ".exe") if name == "hyperframes" else (".exe", ".cmd")
    return [name + end for end in order]


def _which(name, folder=""):
    """PATH 나 folder 에 있는 실행 파일의 절대 경로."""
    found = (shutil.which(os.path.join(folder, n)) for n in _names(name))
    return next((os.path.abspath(p) for p in found if p), None)


def _given(text):
    """환경변수가 가리키는 실행 파일의 절대 경로. 상대 경로와 PATH 에 있는 이름도 받는다."""
    files = [n for n in _names(text) if os.path.isfile(n)]
    return os.path.abspath(files[0]) if files else _which(text)


def _env_name(name, env=os.environ):
    """이 도구의 자리를 준 환경변수의 이름. 없으면 빈 글."""
    names = BLENDER_ENV if name == "blender" else ("EMG_" + name.upper(),)
    return next((n for n in names if env.get(n)), "")


def find_tools():
    """환경변수, PATH, OS 의 표준 자리 차례로 찾는다. 환경변수가 없는 파일을 가리키면 None.

    ffprobe 는 PATH 보다 ffmpeg 의 폴더를 먼저 본다. blender 는 먼저 찾은 것이고, 실제로 쓸 것은
    판을 물어 pick_blender 가 고른다.
    """
    tools = {}
    for name in ("blender", "hyperframes", "ffmpeg", "ffprobe"):
        env = _env_name(name)
        if env:
            tools[name] = _given(os.environ[env])
        elif name == "blender":
            tools[name] = next(iter(found_blenders()), None)
        else:
            beside = name == "ffprobe" and tools["ffmpeg"]
            near = beside and _which(name, os.path.dirname(beside))
            tools[name] = near or _which(name)
    return tools


NEED = {
    "blender": f"입체 층을 렌더함. Blender {BLENDER_RANGE}을 설치하거나 EMG_BLENDER 나 "
    "BANKER_BLENDER 에 실행 파일을 지정",
    "hyperframes": "HTML 화면을 그림으로 렌더함. HyperFrames 를 전역 설치"
    f"(npm i -g hyperframes@{HYPERFRAMES})하거나 EMG_HYPERFRAMES 를 지정하거나 화면을 PNG 로 둠",
    "node": "HyperFrames 를 돌림",
    "browser": "HTML 화면을 그리는 chrome-headless-shell",
    "ffmpeg": "투명 VP9 를 만듦. libvpx-vp9 가 든 ffmpeg 를 설치하거나 EMG_FFMPEG 를 지정",
    "ffprobe": "HTML 화면을 그릴 때 HyperFrames 가 씀. ffmpeg 와 같은 폴더에 두거나 EMG_FFPROBE 를 지정",
    "Pillow": "층을 합성함. " + pip_advice("pillow"),
    "numpy": "층을 합성함. " + pip_advice("numpy"),
}


def need(tools, name):
    if tools[name]:
        return tools[name]
    env = _env_name(name)
    why = f"{env} 가 가리키는 파일이 없음: {os.environ[env]}" if env else "찾지 못함"
    raise Stop(3, f"{name}: {why}. {NEED[name]}")


# ---- 블렌더 ----
# ask(이름, 실행 파일, 낱말..., timeout, env) 는 도구에게 짧게 묻고 끝난 프로세스를 돌려준다


def _versions(folder, pattern):
    """폴더에서 이름이 맞는 것을 새 판부터."""

    def order(name):
        parts = re.split(r"(\d+)", name.lower())
        return [int(x) if i % 2 else x for i, x in enumerate(parts)]

    try:
        names = [n for n in os.listdir(folder) if re.match(pattern, n)]
    except OSError:
        return []
    return [os.path.join(folder, n) for n in sorted(names, key=order, reverse=True)]


def blender_places(system=sys.platform, env=os.environ, root="/"):
    """찾아볼 자리를 차례로. PATH, OS 의 표준 자리. root 는 뿌리 폴더(시험에서 바꿈)."""
    windows = system == "win32"
    name = "blender.exe" if windows else "blender"
    dirs = (env.get("PATH") or env.get("Path") or "").split(";" if windows else ":")
    found = [os.path.join(d, name) for d in dirs if d]
    home, homes = env.get("HOME") or "", []
    if windows:
        for key, usual in (
            ("ProgramFiles", "C:\\Program Files"),
            ("ProgramFiles(x86)", "C:\\Program Files (x86)"),
        ):
            folder = os.path.join(env.get(key) or usual, "Blender Foundation")
            homes += _versions(folder, "Blender")
    elif system == "darwin":
        for base in (root, home):
            apps = _versions(os.path.join(base, "Applications"), r"Blender.*\.app$")
            homes += [os.path.join(app, "Contents", "MacOS") for app in apps]
        name = "Blender"
    else:
        homes = _versions(os.path.join(home, "blender"), "blender-")
        homes += _versions(os.path.join(root, "opt"), "blender")
        homes.append(os.path.join(root, "snap", "bin"))
    return found + [os.path.join(h, name) for h in homes]


def found_blenders(env=os.environ, root="/"):
    """그 자리에 있는 것 모두. 링크로 같은 파일을 가리키는 것은 앞의 것만."""
    out = {}
    for path in blender_places(sys.platform, env, root):
        if os.path.isfile(path):
            out.setdefault(os.path.realpath(path), os.path.abspath(path))
    return list(out.values())


def blender_verdict(version):
    """old 는 4.5 아래, new 는 6.0 부터, tested 는 돌려 본 계열, untested 는 그 밖."""
    major, minor = map(int, version.split(".")[:2])
    if (major, minor) < (4, 5):
        return "old"
    if major >= 6:
        return "new"
    return "tested" if f"{major}.{minor}" in BLENDERS else "untested"


def choose_blender(found, written=""):
    """written 과 같은 판, 돌려 본 가장 새 판, 돌려 보지 않은 가장 새 판. 같은 판이면 앞의 것."""

    def rank(x):
        kind = blender_verdict(x["version"])
        newer = tuple(map(int, x["version"].split(".")))
        return x["version"] == written, kind == "tested", newer

    fit = [x for x in found if x["version"]]
    fit = [x for x in fit if blender_verdict(x["version"]) in ("tested", "untested")]
    return max(fit, key=rank, default=None)


def apple_chip():
    """Apple Silicon 인가. Rosetta 로 도는 파이썬은 x86_64 라고 답하므로 칩에게도 묻는다."""
    if sys.platform != "darwin":
        return False
    if platform.machine() == "arm64":
        return True
    ask = ["/usr/sbin/sysctl", "-n", "hw.optional.arm64"]
    done = subprocess.run(ask, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    return done.stdout.strip() == b"1"


def wanted_blender(system=sys.platform, apple=None):
    """이 PC 에 깔 판. Blender 5.0 부터는 Intel Mac 용이 나오지 않는다."""
    if system != "darwin":
        return BLENDER_RANGE
    if apple_chip() if apple is None else apple:
        return BLENDER_RANGE + ". Apple Silicon 은 5.3 이상을 권함"
    return "4.5 LTS. 그 뒤로는 Intel Mac 용이 나오지 않음"


def _ask_blender(program, ask):
    """{program, version, why}. 답하지 않으면 version 이 비고 why 가 그 까닭이다."""
    row = {"program": program, "version": "", "why": ""}
    try:
        done = ask("blender", program, "--version")
    except Stop as e:
        return {**row, "why": e.message}
    hit = re.search(r"Blender (\d+\.\d+\.\d+)", done.stdout)
    if hit:
        return {**row, "version": hit.group(1)}
    said = [x for x in done.stderr.splitlines() if x.strip()][-3:]
    help_ = crash_help(done.returncode, done.stdout + done.stderr)
    if "shared libraries" in done.stderr:
        help_ += (
            "빠진 라이브러리가 든 배포판 꾸러미를 설치함. 모두 보려면 "
            f'ldd "{program}" | grep "not found"'
        )
    head = f"blender: 판을 읽지 못함(종료 {done.returncode}): {program}"
    return {**row, "why": "\n".join(filter(None, [head, *said, help_]))}


def pick_blender(ask, written="", env=os.environ, root="/"):
    """쓸 블렌더 {program, version, tested, notes}. 쓸 것이 없으면 멈춘다. notes 는 사용자에게 알릴 글.

    환경변수로 준 것이 있으면 그것만 보고, 맞지 않아도 다른 것으로 바꾸지 않는다.
    written 은 이 프로젝트의 층을 그린 판이다. 새 판을 옆에 깐 것만으로 모든 층을 다시 그리지 않게 한다.
    """
    given = _env_name("blender", env)
    if given:
        found = [need({"blender": _given(env[given])}, "blender")]
    else:
        found = found_blenders(env, root)
    if not found:
        want = wanted_blender()
        raise Stop(
            3, f"blender: 찾지 못함. 이 PC 에 맞는 판: {want}. {NEED['blender']}"
        )
    found = [_ask_blender(program, ask) for program in found]
    best = choose_blender(found, written)
    if not best:
        raise _unfit(next((x for x in found if x["version"]), found[0]))
    tested = blender_verdict(best["version"]) == "tested"
    return {**best, "tested": tested, "notes": _blender_notes(best, tested, found[0])}


def _blender_notes(best, tested, first):
    notes = []
    if first is not best:
        notes.append(
            f"먼저 찾은 Blender({first['version'] or '답하지 않음'}, {first['program']}) 대신 "
            f"{best['version']} 을 씀: {best['program']}. 직접 정하려면 환경변수 "
            + " 나 ".join(BLENDER_ENV)
        )
    if not tested:
        notes.append(
            f"Blender {best['version']} 은 돌려 보지 않은 판. "
            "자가 점검(doctor --smoke)을 통과할 때만 씀"
        )
    return notes


def _unfit(row):
    why = row["why"] or (
        f"blender: {row['version']} 은 쓸 수 없는 판: {row['program']}. "
        f"필요한 판: {wanted_blender()}"
    )
    return Stop(3, why)


# 신호, 신호에 128 을 더하는 셸, Windows 의 끝 코드와 Blender 나 셸이 적는 글
ILLEGAL = (-4, 132, 0xC000001D)
SEGFAULT = (-11, 139, 0xC0000005)
SAID_ILLEGAL = re.compile("EXCEPTION_ILLEGAL_INSTRUCTION|Illegal instruction")
SAID_SEGFAULT = re.compile("EXCEPTION_ACCESS_VIOLATION|Segmentation fault")


def crash_help(code, text, system=sys.platform, apple=None):
    """Blender 가 죽은 모양에서 까닭과 할 일을 말한다. 모르면 빈 글."""
    if code in ILLEGAL or code and SAID_ILLEGAL.search(text):
        return (
            "이 CPU 에 없는 명령을 만남. 옛 CPU 이거나 CPU 기능을 가린 가상 머신에서 남. 가상 "
            "머신이면 CPU 종류를 호스트와 같게 바꾸고, Blender 5.x 이면 4.5 LTS 로 바꿔 봄"
        )
    fault = code in SEGFAULT or code and SAID_SEGFAULT.search(text)
    if not fault or system != "darwin":
        return ""
    return (
        "기본 Metal 장치를 얻지 못했을 수 있음. 샌드박스 안이면 샌드박스 밖에서 다시 부름"
        "(Codex 는 승인을 청함)"
        + (
            ". Blender 5.3 이상은 그래픽 장치가 없어도 뜸"
            if (apple_chip() if apple is None else apple)
            else ""
        )
    )


# ---- HyperFrames 와 그것이 쓰는 도구 ----


def blocked(code, program, system=sys.platform):
    """macOS 는 브라우저로 받은 서명 없는 프로그램을 오류 글 없이 SIGKILL 로 끝낸다. 그때 할 일."""
    if system != "darwin" or code != -9:
        return ""
    return (
        ". 브라우저로 받은 파일이면 macOS 가 막은 것임. 받은 곳이 맞으면 "
        f'xattr -d com.apple.quarantine "{program}"'
    )


def ask_node(tools, ask):
    """HyperFrames 를 실제로 돌리는 node 의 (판, 자리). 받아 주지 않는 판이면 멈춘다.

    PATH 의 node 를 보지 않는다. Windows 의 .cmd 는 옆의 node.exe 를 먼저 쓰고, 판 관리 도구는
    다른 판을 띄울 수 있다.
    """
    exe = need(tools, "hyperframes")
    with tempfile.TemporaryDirectory(prefix="emg-", ignore_cleanup_errors=True) as tmp:
        note = pathlib.Path(tmp) / "note.cjs"
        note.write_text(NODE_NOTE, "utf-8")
        path = re.sub(r'(["\\])', r"\\\1", note.as_posix())
        options = f'--require "{path}" ' + os.environ.get("NODE_OPTIONS", "")
        done = ask(
            "hyperframes", exe, "--version", env={"NODE_OPTIONS": options.strip()}
        )
        try:
            text = note.with_name("node.json").read_text("utf-8")
        except OSError:
            why = f"이것을 돌리는 node 의 판을 읽지 못함: {exe}"
            raise Stop(
                3, f"hyperframes: {why}\n{ending(done.stderr)}".strip()
            ) from None
    version, path = json.loads(text)
    problem = node_problem(version)
    if problem:
        raise Stop(3, f"node: {problem}. 지금은 {version}: {path}")
    return version.lstrip("v"), path


def node_problem(version, windows=os.name == "nt"):
    """받아 주지 않는 Node 이면 그 안내, 아니면 빈 글."""
    hit = re.match(r"v?(\d+)\.(\d+)\.(\d+)$", version)
    now = tuple(map(int, hit.groups())) if hit else (0,)
    lows = {major: low[windows] for major, low in NODES.items()}
    if now >= lows.get(now[0], (sys.maxsize,)):
        return ""
    rows = [f"{m} 계열은 {'.'.join(map(str, low))} 이상" for m, low in lows.items()]
    return f"Node 의 {', '.join(rows)}만 받음. motion-graphic-setup 스킬의 1절로 설치함"


def hyper_note(version):
    """돌려 보지 않은 HyperFrames 이면 알릴 글, 아니면 빈 글."""
    if version == HYPERFRAMES:
        return ""
    return (
        f"HyperFrames {version} 은 돌려 보지 않은 판. 자가 점검(doctor --smoke)을 통과할 때만 씀. "
        f"돌려 본 판으로 바꾸려면 사용자에게 묻고 npm i -g hyperframes@{HYPERFRAMES}. "
        "전역 설치는 PC 에 하나라 motion-graphic-make 도 그 판을 쓰게 됨"
    )


def ask_browser(tools, ask):
    """HyperFrames 가 쓸 chrome-headless-shell 의 절대 경로. 전체판 Chrome 이면 멈춘다."""
    done = ask("browser", tools["hyperframes"], "browser", "path", timeout=60)
    path = os.path.abspath(done.stdout.strip().split("\n")[-1].strip() or os.sep)
    name = os.path.basename(path).lower()
    found = not done.returncode and os.path.isfile(path)
    if found and name in ("chrome-headless-shell", "chrome-headless-shell.exe"):
        _starts(path, ask)
        return path
    why = f"전체판 Chrome 은 쓰지 않음: {path}" if found else "찾지 못함"
    names = ("HYPERFRAMES_BROWSER_PATH", "PRODUCER_HEADLESS_SHELL_PATH")
    given = [f"{n}={os.environ[n]}" for n in names if os.environ.get(n)]
    raise Stop(
        3,
        f"browser: {why}. HTML 화면은 chrome-headless-shell 로만 그림. "
        + (f"환경변수 {', '.join(given)} 를 고치거나 뺌. " if given else "")
        + "사용자에게 묻고 hyperframes browser ensure 로 받음. 인터넷이 없으면 다른 PC 에서 받은 "
        "chrome-headless-shell 의 경로를 HYPERFRAMES_BROWSER_PATH 로 줌"
        + ("" if found else "\n" + ending(done.stdout + done.stderr)),
    )


def _starts(browser, ask):
    """Linux 의 최소 설치에는 브라우저가 쓰는 라이브러리가 없다. 화면의 잘못으로 보이지 않게 먼저 띄워 본다."""
    if not sys.platform.startswith("linux"):
        return
    done = ask("browser", browser, "--version", timeout=60)
    if done.returncode:
        raise Stop(
            3,
            f"browser: chrome-headless-shell 이 뜨지 않음(종료 {done.returncode}). 아래에 라이브러리 "
            "이름이 있으면 그것이 든 배포판 꾸러미를 사용자에게 묻고 설치함\n"
            + ending(done.stderr),
        )


def hyper_env(browser, tools):
    """확인한 도구를 HyperFrames 가 그대로 쓰게 하는 환경."""
    return {
        "HYPERFRAMES_BROWSER_PATH": browser,
        "PRODUCER_HEADLESS_SHELL_PATH": browser,  # render 는 이것이 있으면 이것을 쓴다
        "HYPERFRAMES_FFMPEG_PATH": tools["ffmpeg"],
        "HYPERFRAMES_FFPROBE_PATH": tools["ffprobe"],
    }


def sandbox_help(text):
    """HyperFrames 가 띄운 node 의 답이 사라졌으면 할 일을, 아니면 빈 글. Codex 의 Linux 샌드박스에서 늘 난다."""
    if "setup process exited without a result" not in text:
        return ""
    return "샌드박스 안이면 샌드박스 밖에서 다시 부름(Codex 는 승인을 청함). "


def ending(text):
    """도구가 낸 글의 끝. 전체판 Chrome 을 권하는 줄은 뺀다."""
    rows = [x for x in text.splitlines() if x.strip() and not FULL_CHROME.search(x)]
    return "\n".join(rows)[-600:]
