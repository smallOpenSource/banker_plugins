"""자가 점검. 돌려 보지 않은 판의 Blender 와 HyperFrames 가 이 스킬의 일을 맞게 하는지 작은 장면으로 본다.

둘은 따로 돈다. 한쪽의 점검이 다른 쪽의 도구를 요구하지 않는다.
통과는 사용자 캐시에 도구마다 따로 적고, 실패는 적지 않는다. 배포한 폴더에는 아무것도 쓰지 않는다.
"""

import contextlib
import hashlib
import io
import json
import os
import pathlib
import subprocess
import tempfile

import emg
from emg import Stop

SMOKE = emg.ASSETS / "smoke"
BROKEN = '<script>throw new Error("emg-smoke")</script>'
SHOT = {"id": "t0", "t": 0, "scale": 1.0, "samples": 8}
KINDS = {"hero", "panel", "shadow", "screenshadow"}
FRONT = (0.4, 0.5)  # 0초의 그림에서 params 의 ball 색인 면이 카메라를 보는 자리(비율)
NEAR = 12  # 그 자리의 색이 준 색과 다를 수 있는 값(0~255)
KEPT = 20  # 도구마다 적어 두는 통과의 수


def cache():
    """통과를 적는 폴더. 저장소의 다른 스킬과 같은 자리다."""
    if os.name == "nt":
        base = os.environ.get("LOCALAPPDATA") or pathlib.Path.home() / "AppData/Local"
    else:
        base = os.environ.get("XDG_CACHE_HOME") or pathlib.Path.home() / ".cache"
    return pathlib.Path(base) / "banker" / "editable-motion-graphic"


def _file(path):
    """실행 파일이 바뀌었는지 알 만큼만. 수백 MB 를 해시하지 않는다."""
    info = os.stat(path)
    return [os.path.abspath(path), info.st_size, info.st_mtime_ns]


def _code(*names):
    return [hashlib.sha256((emg.HERE / n).read_bytes()).hexdigest() for n in names]


def _once(name, parts, work, force):
    """통과한 적이 없으면 work 를 돌리고 적는다. force 면 늘 돌린다. 실패하면 점검의 이름과 3."""
    key, book = emg._sha(parts, emg._tree(SMOKE)), cache() / f"smoke-{name}.json"
    known = emg._read_json(book)
    known = known if isinstance(known, list) else []
    if key in known and not force:
        return
    if not force:
        print(f"{name} 점검 중. 돌려 보지 않은 판이라 한 번 확인함", flush=True)
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            work()
    except (Stop, OSError, subprocess.TimeoutExpired) as e:
        why = e.message if isinstance(e, Stop) else e
        raise Stop(3, f"{name} 점검에 실패함: {why}") from e
    with contextlib.suppress(OSError):  # 적지 못하면 다음에 다시 점검한다
        kept = [k for k in known if k != key][1 - KEPT :]
        emg._write(book, json.dumps([*kept, key]))


@contextlib.contextmanager
def _copy():
    """점검할 프로젝트의 사본. 임시 폴더라 끝나면 지운다."""
    with tempfile.TemporaryDirectory(prefix="emg-", ignore_cleanup_errors=True) as tmp:
        yield emg._copy(SMOKE, pathlib.Path(tmp).resolve() / "smoke")


def _mark(root):
    """장면이 본뜨는 그림."""
    from PIL import Image, ImageDraw

    mark = Image.new("RGBA", (200, 200))
    ImageDraw.Draw(mark).ellipse([10, 10, 189, 189], fill="#2f6fde")
    (root / "ref").mkdir()
    mark.save(root / "ref/mark.png")


# ---- Blender ----


def blender(project, force=False):
    """project 가 고른 Blender 로 공개 함수, 층 네 종류, 잡음 제거, 정면 색, 지문을 본다."""
    picked = project.picked
    code = _code("emg_blend.py", "emg_comp.py")
    parts = [_file(picked["program"]), picked["version"], code]
    _once("Blender", parts, lambda: _blender(picked), force)


def _blender(picked):
    c = emg.comp()
    with _copy() as root:
        _mark(root)
        _picture_screen(root)
        project = emg.Project(root)
        project.picked, project.blender_ready = picked, True
        for folder in (project.out, root / "match"):
            folder.mkdir()
        shots, layers = [SHOT], project.layers
        first = project.blend(shots, "all", layers, emg.SPARE, root / "match")
        again = project.blend(shots, "none", layers, emg.SPARE)
        if first["shots"] != again["shots"]:
            raise Stop(1, "같은 장면을 다시 열었는데 지문이 다름")
        low = emg._match(c, project, first["match"], root / "match")
        if low:
            raise Stop(1, "윤곽이 기준 그림과 다름: " + ", ".join(low))
        _look(c, project, first)


def _picture_screen(root):
    """화면을 PNG 로 바꾼다. HyperFrames 가 없어도 되게."""
    from PIL import Image

    path = root / "project.json"
    cfg = json.loads(path.read_text("utf-8"))
    for name, s in cfg["screens"].items():
        Image.new("RGB", s["size"], "#ddeeff").save(root / f"screens/{name}.png")
        cfg["screens"][name] = {"src": f"screens/{name}.png"}
    emg._write(path, json.dumps(cfg, ensure_ascii=False))


def _look(c, project, result):
    """한 장을 겹쳐 층의 종류, 정면 색, 잡음, 투명한 구석을 본다."""
    cfg, shot = project.cfg, result["shots"][SHOT["id"]]
    kinds = {layer.partition(".")[0] for layer in shot["layers"]}
    if kinds != KINDS:
        raise Stop(1, "나오지 않은 층: " + ", ".join(sorted(KINDS - kinds)))
    a = c.compose(
        shot,
        result["files"],
        project.layers,
        project.screen_at(0),
        cfg,
        cfg["size"],
        "0초",
    )
    c.check_corners(a, "0초")
    x, y = (round(n * k) for n, k in zip(cfg["size"], FRONT))
    here = a[y - 4 : y + 5, x - 4 : x + 5].reshape(-1, 4) * 255
    color = cfg["params"]["ball"]
    want = [*(int(color[i : i + 2], 16) for i in (1, 3, 5)), 255]
    far = abs(here - want).max()
    if far > NEAR:
        got = [round(float(v)) for v in here.mean(0)]
        raise Stop(
            1, f"정면 색이 준 색({want})과 다름. 평균 {got}, 가장 큰 차 {far:.0f}"
        )


# ---- HyperFrames ----


def hyper(project, env, force=False):
    """project 가 찾은 HyperFrames 가 멀쩡한 화면은 그리고 깨진 화면은 알아보는지. env 는 확인한 도구들."""
    tools, version = project.tools, project.hyper
    browser = env["HYPERFRAMES_BROWSER_PATH"]
    parts = [
        [_file(tools["hyperframes"]), version, project.node],
        _file(browser),
        _code("emg.py", "emg_page.py", "emg_tools.py"),
    ]
    _once("HyperFrames", parts, lambda: _hyper(tools, version, env), force)


def _hyper(tools, version, env):
    with _copy() as root:
        project = emg.Project(root)
        project.tools, project.hyper, project.hyper_env = tools, version, env
        works = (lambda: emg.check_screens(project, [0, 0.25]), project.render_screens)
        for work in works:
            work()
        page = root / "screens/main/index.html"
        text = page.read_text("utf-8")
        page.write_text(text.replace("</body>", BROKEN + "</body>"), "utf-8")
        for work in works:
            _refused(work)


def _refused(work):
    try:
        work()
    except Stop as e:
        if e.code == 2 and "emg-smoke" in e.message:
            return
        raise
    raise Stop(1, "스크립트가 예외를 던진 화면을 알아보지 못함")


# ---- doctor --smoke ----


def rows():
    """두 점검을 따로 돌리고, 둘 다 되면 처음부터 끝까지 만들어 본다. 점검마다 (이름, 까닭)."""
    project, out = emg.Project(SMOKE), []
    for name, work in (
        ("Blender 점검", project.need_blender),
        ("HyperFrames 점검", project.need_hyper),
    ):
        out.append((name, _why(lambda: work(force=True))))
    if any(why for _, why in out):
        return out
    return [*out, ("전체 점검", _why(_whole))]


def _why(work):
    """멈춘 까닭. 잘 끝나면 빈 글."""
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            work()
    except Stop as e:
        return e.message
    except (OSError, subprocess.TimeoutExpired) as e:
        return str(e)
    return ""


def _whole():
    """시안, 렌더, 다시 렌더. 바뀐 것이 없는 둘째 렌더는 아무것도 새로 만들지 않아야 한다."""
    with _copy() as root:
        _mark(root)
        emg.draft(root, None, emg.SPARE)
        emg.build(root, False, False, emg.SPARE)
        out, said = emg.Project(root).out, io.StringIO()
        before = emg._tree(out)
        with contextlib.redirect_stdout(said):
            emg.build(root, False, False, emg.SPARE)
        if "바뀐 것이 없어" not in said.getvalue() or emg._tree(out) != before:
            raise Stop(1, f"바뀐 것이 없는데 다시 만듦\n{said.getvalue()[-600:]}")
