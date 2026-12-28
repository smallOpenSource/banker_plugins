# SPDX-License-Identifier: GPL-3.0-or-later
"""블렌더가 부르는 실행기. 사용: blender -b --factory-startup --python-exit-code 1 -P run.py -- <일감.json>

장면 파일은 SECONDS, build(), pose(t) 를 가진다. pose 는 시간만의 함수라 어느 장부터 그려도 같은 그림이 나온다.
번짐(BLUR)을 켜면 블렌더가 장 사이 시각의 자리도 물으므로, pose 는 소수 시각에도 답해야 한다.
"""

import importlib.util
import json
import os
import sys
import time
import traceback

import bpy

sys.dont_write_bytecode = True
HERE, PARENT = os.path.dirname(os.path.abspath(__file__)), os.getppid()


def load(job):
    """장면 파일을 부른다. 부품(kit)과 장면 폴더의 다른 파일도 import 할 수 있다."""
    sys.path[:0] = [HERE, os.path.join(job["dir"], "kit"), os.path.dirname(job["shot"])]
    spec = importlib.util.spec_from_file_location("shot", job["shot"])
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def setup(job):
    """크기, 표본, 잡음 제거, 색. 빛 튕김은 모형 화풍에 충분한 만큼만."""
    sc = bpy.context.scene
    r, c = sc.render, sc.cycles
    r.engine, sc["size"] = "CYCLES", job["size"]
    r.resolution_x, r.resolution_y, r.resolution_percentage = *job["size"], job["scale"]
    r.fps = job["fps"]
    r.image_settings.file_format, r.image_settings.color_mode = "PNG", "RGB"
    c.device, c.samples, c.seed = "CPU", job["samples"], 3
    c.use_adaptive_sampling, c.adaptive_threshold = True, 0.04
    c.use_denoising, c.denoiser = True, "OPENIMAGEDENOISE"
    c.max_bounces, c.diffuse_bounces, c.glossy_bounces, c.transmission_bounces = 5, 3, 2, 2
    c.transparent_max_bounces, c.caustics_reflective, c.caustics_refractive = 12, False, False
    c.use_light_tree = False
    sc.view_settings.view_transform, sc.view_settings.look = job["color"], "None"


class Player:
    """시각이 바뀔 때마다 pose 를 부른다. 블렌더가 삼키는 오류를 붙잡아 두었다가 다시 낸다."""

    def __init__(self, shot, fps):
        self.shot, self.fps, self.error = shot, fps, None
        bpy.app.handlers.frame_change_pre.clear()
        bpy.app.handlers.frame_change_pre.append(self.step)

    def step(self, scene, *_):
        try:
            self.shot.pose(scene.frame_current_final / self.fps)
        except Exception:
            self.error = self.error or traceback.format_exc()

    def show(self, f):
        bpy.context.scene.frame_set(f)
        self.check()

    def check(self):
        if self.error:
            raise RuntimeError("pose 오류\n" + self.error)


def shoot(player, f, path):
    """장 하나를 그린다. 다 그린 뒤에만 제 이름을 붙여, 끊겨도 깨진 장이 남지 않는다.

    그리는 동안 부른 도구가 죽었으면 버린다. 이 폴더는 이미 새로 부른 도구의 것일 수 있다.
    """
    draft = f"{path[:-4]}.{os.getpid()}.part.png"
    player.show(f)
    bpy.context.scene.render.filepath = draft
    bpy.ops.render.render(write_still=True)
    player.check()
    if os.getppid() != PARENT:
        os.remove(draft)
        return
    os.replace(draft, path)


def widen(job):
    """사방으로 pad 화소를 더 그리게 한다. 잡음 제거가 가장자리에 남기는 띠는 도구가 잘라 낸다."""
    pad, (w, h), r = job["pad"], job["size"], bpy.context.scene.render
    r.resolution_x, r.resolution_y = w + 2 * pad, h + 2 * pad
    for cam in bpy.data.cameras:
        cam.sensor_width *= 1 + 2 * pad / max(w, h)


def zoom(job):
    """화면의 한 자리만 그린다. zoom 은 [가운데 x, 가운데 y, 배율], 왼쪽 위가 (0, 0)."""
    x, y, k = job["zoom"]
    half, r = 0.5 / k, bpy.context.scene.render
    x, y = (min(max(v, half), 1 - half) for v in (x, 1 - y))
    r.use_border, r.use_crop_to_border = True, True
    r.border_min_x, r.border_max_x, r.border_min_y, r.border_max_y = x - half, x + half, y - half, y + half


def draw(job, player):
    """받은 장을 차례로 그린다. 첫 장은 늘 그리고, 시간 상한에 걸릴 것 같거나 부른 도구가 죽으면 멈춘다."""
    start, worst = job["start"], 0.0
    for i, f in enumerate(job["frames"]):
        late = job["limit"] and i and time.time() - start + worst * 1.3 > job["limit"]
        if late or os.getppid() != PARENT:
            print("CBV STOP", flush=True)
            return
        t = time.time()
        shoot(player, f, os.path.join(job["out"], f"{f:05d}.png"))
        spent = time.time() - t
        worst = max(worst, spent)
        print(f"CBV FRAME {f} {spent:.2f}", flush=True)


def inspect(player, total):
    import checks

    for line in checks.run(player, total):
        print("CBV CHECK " + json.dumps(line, ensure_ascii=False), flush=True)


def main():
    with open(sys.argv[sys.argv.index("--") + 1], encoding="utf-8") as f:
        job = json.load(f)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    setup(job)
    shot = load(job)
    total = round(shot.SECONDS * job["fps"])
    print(f"CBV TOTAL {total}", flush=True)
    if job["do"] != "count" and total > 0:
        shot.build()
        player = Player(shot, job["fps"])
        blur, r = getattr(shot, "BLUR", 0), bpy.context.scene.render
        r.use_motion_blur, r.motion_blur_shutter = bool(blur), blur or 0.5
        # 장 사이에 렌더 자료를 이어 쓰면 빠르다. 번짐을 켜면 쓰지 않는다. 블렌더 5.3.1 에서
        # 움직이던 물건이 멈춘 뒤 처음 그린 장의 음영이 깨졌다
        r.use_persistent_data = not blur
        if job["do"] == "check":
            inspect(player, total)
        else:
            zoom(job) if job["zoom"] else widen(job)
            draw(job, player)
    print("CBV DONE", flush=True)


main()
