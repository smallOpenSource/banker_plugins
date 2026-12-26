"""시험이 쓰는 가짜 Blender. 장면을 열지 않고 층마다 간단한 도형을 그린다. 배포되지 않는다.

emg.py 가 부르는 꼴 그대로 받는다: --version, 또는 ... --python emg_blend.py -- job.json <잠금 파일>
잠금, 작업 읽기, 결과 쓰기, 멈춘 실행 끊기는 emg_blend.py 의 것을 그대로 쓴다. 그리는 일만 가짜다.
params 에 pose 가 있으면 장면 파일도 정말로 열어 pose(0) 을 부른다.

EMG_FAKE_LOG      부른 일을 한 줄씩 적을 파일
EMG_FAKE_VERSION  답할 판
EMG_FAKE_SPOIL    color 면 물건의 색을, print 면 지문을 부를 때마다, outline 이면 본뜬 윤곽을 틀리게 낸다.
                  die 면 층을 다 그리고 결과를 적기 전에 CPU 에 없는 명령을 만난 셸의 끝 코드로 죽는다
EMG_FAKE_GATE     폴더. 잠금을 얻기 전에 그 안의 start 를, 얻은 뒤에 go 를 기다린다
"""

import hashlib
import json
import os
import pathlib
import sys
import time
import types

VERSION = os.environ.get("EMG_FAKE_VERSION", "4.5.18")


def note(text):
    if os.environ.get("EMG_FAKE_LOG"):
        with open(os.environ["EMG_FAKE_LOG"], "a", encoding="utf-8") as log:
            log.write(text + "\n")


def gate(name):
    """시험이 파일을 만들 때까지 기다린다. 시험이 먼저 죽어도 남지 않게 5분에서 끝난다."""
    end = time.monotonic() + 300
    folder = os.environ.get("EMG_FAKE_GATE")
    while folder and not os.path.exists(os.path.join(folder, name)):
        if time.monotonic() > end:
            sys.exit(f"{name} 을 기다리다 끝남")
        time.sleep(0.05)


def quad(size, place):
    """오른쪽에 선 판. place 는 몇 번째 화면인지."""
    w, h = size
    left, top = w * (0.45 + 0.05 * place), h * (0.2 + 0.05 * place)
    right, bottom = left + w * 0.4, top + h * 0.4
    return [[left, top], [right, top], [right, bottom], [left, bottom]]


def draw(layer, k, size, params):
    """층 하나. k(0~1)에 따라 공이 왼쪽으로 옮아간다."""
    from PIL import Image, ImageDraw  # 판만 묻는 부름을 느리게 하지 않게 여기서

    image = Image.new("RGBA", size)
    pen, (w, h) = ImageDraw.Draw(image), size
    kind, _, name = layer.partition(".")
    x, r = w * (0.4 - 0.2 * k), h * 0.15
    ball = params.get("ball", "#f2b33d")
    if os.environ.get("EMG_FAKE_SPOIL") == "color":
        ball = "#000000"
    if kind == "hero":
        pen.ellipse([x - r, h * 0.5 - r, x + r, h * 0.5 + r], fill=ball)
    elif kind == "panel":
        a, _, c, _ = quad(size, name != "main")
        pad = w / 60
        pen.rectangle([a[0] - pad, a[1] - pad, c[0] + pad, c[1] + pad], fill="#e9edf3")
    else:
        pen.ellipse([x - r, h * 0.65, x + r, h * 0.8], fill=(0, 0, 0, 120))
    return image


def survey(job):
    """장마다 층의 지문과 판의 자리. 자세가 같은 장은 지문도 같다."""
    cfg, shots, files, todo = job["config"], {}, {}, {}
    scene = pathlib.Path(job["scene"]).read_bytes().hex()
    if os.environ.get("EMG_FAKE_SPOIL") == "print":
        scene += str(time.time_ns())
    begin = cfg["params"].get("enter", 0)
    for shot in job["shots"]:
        k = round(min(1, max(0, shot["t"] - begin) / 0.9), 4)
        scale = (
            round(cfg["size"][0] * shot["scale"]),
            round(cfg["size"][1] * shot["scale"]),
        )
        layers = {}
        both = [
            f"{kind}.{n}" for n in cfg["screens"] for kind in ("panel", "screenshadow")
        ]
        for layer in ["hero", *both, "shadow"]:
            size = tuple(n // 2 for n in scale) if "shadow" in layer else scale
            seed = [VERSION, layer, k, size, shot["samples"], cfg["params"], scene]
            key = hashlib.sha256(json.dumps(seed, sort_keys=True).encode()).hexdigest()[
                :32
            ]
            layers[layer] = key
            files[key] = {"layer": layer, "rect": [0, 0, 1, 1], "secs": None}
            todo[key] = (layer, k, size, cfg["params"])
        panels = {
            name: {
                "quad": quad(cfg["size"], name != "main"),
                "outer": quad(cfg["size"], name != "main"),
                "depth": [40 + (name != "main")] * 4,
                "radius": 0.02,
            }
            for name in cfg["screens"]
        }
        shots[shot["id"]] = {"layers": layers, "panels": panels}
    return shots, files, todo


def run(blend, job, result, save):
    """emg_blend.run 의 자리."""
    note(f"render {job['render']}")
    here = os.path.samefile(os.getcwd(), pathlib.Path(job["scene"]).parent)
    note(f"scene folder {here}, OCIO {'OCIO' in os.environ}")
    if job["config"]["params"].get("pose"):
        scene = pathlib.Path(job["scene"]).resolve()
        blend.state.update(cfg=job["config"], root=scene.parent)
        blend.open_scene(scene)(0)
    result["shots"], result["files"], todo = survey(job)
    cache = pathlib.Path(job["cache"])
    cache.mkdir(parents=True, exist_ok=True)
    if job["render"] != "none":
        for key, args in todo.items():
            if not (cache / f"{key}.png").exists():
                draw(*args).save(cache / f"{key}.png")
                result["files"][key]["secs"] = 0.01
                print(f"EMG {args[0]} 1/1 0.01", flush=True)
    if os.environ.get("EMG_FAKE_SPOIL") == "die":
        os._exit(132)
    if os.environ.get("EMG_FAKE_SPOIL") == "outline" and job["match"]:
        result["match"] = [wrong_outline(pathlib.Path(job["match"]))]
    save()


def wrong_outline(folder):
    """점검의 기준 그림은 동그라미인데 가는 막대를 낸다."""
    from PIL import Image, ImageDraw

    image = Image.new("RGBA", (120, 120))
    ImageDraw.Draw(image).rectangle([10, 55, 110, 65], fill="#2f6fde")
    image.save(folder / "match-00.png")
    ask = {"name": "ball", "ref": "ref/mark.png", "colors": None, "pick": 0, "iou": 0.95}
    return {**ask, "png": str(folder / "match-00.png")}


class Stub(types.ModuleType):
    """무엇을 읽고 불러도 되는 빈 모듈."""

    def __getattr__(self, name):
        if name.startswith("__"):
            raise AttributeError(name)
        setattr(self, name, Stub(name))
        return getattr(self, name)

    def __call__(self, *args, **cells):
        return Stub("answer")


def load():
    """Blender 밖에서 연 emg_blend. 장면을 그리는 함수는 쓸 수 없다."""
    names = ("bpy", "bpy_extras", "bpy_extras.object_utils", "mathutils")
    sys.modules.update({name: Stub(name) for name in names})
    import emg_blend

    emg_blend.bpy.app.version_string = VERSION
    return emg_blend


def main():
    if "--version" in sys.argv:
        note("version")
        print(f"Blender {VERSION}")
        return
    note("start")
    gate("start")
    blend = load()
    hold = blend.hold

    def held(path):
        got = hold(path)
        note("lock" if got else "busy")
        if got:
            gate("go")
        return got

    blend.hold = held
    blend.run = lambda *args: run(blend, *args)
    blend.main()


if __name__ == "__main__":
    main()
