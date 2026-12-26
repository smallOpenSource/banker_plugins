# SPDX-License-Identifier: GPL-3.0-or-later
"""Blender 안에서만 도는 층. 장면의 도구 모음, 지문, 층 렌더.

  blender -b -noaudio --factory-startup --python-exit-code 1 -t <N> \\
          --python emg_blend.py -- job.json <잠금 파일>

좌표: 화면 가로가 늘 14.4 단위. +X 오른쪽, +Z 위, 앞면은 -Y. 카메라는 -Y 쪽에서 +Y 를 본다.
앞을 보는 면은 재질에 준 색 그대로 나온다(빛의 세기를 그렇게 맞춤). 색을 미리 밝히거나 어둡게 하지 않는다.
물건마다 맡은 일(ROLE)이 있다: hero 물건, frame 판의 틀, face 화면 자리, floor 그림자 받이.
"""
import faulthandler
import hashlib
import json
import math
import os
import pathlib
import re
import runpy
import sys
import time
import traceback

import bpy
import numpy as np
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector, geometry

# Blender 는 --python 으로 준 파일의 폴더를 찾는 길에 넣지 않는다
sys.dont_write_bytecode = True
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

WIDTH = 14.4
FLOOR_RATIO = -0.2933
ROLE, PANEL = "emg_role", "emg_panel"
NEUTRAL = "#b4b8be"
SOLID = {"MESH", "CURVE", "FONT", "SURFACE"}
UNSEEN = {"EMPTY", "LIGHT", "CAMERA", "ARMATURE", "LATTICE", "SPEAKER"}

state = {"cfg": None, "root": None, "panels": {}, "matches": [], "files": {}, "properties": {},
         "stall": None, "lock": None}


class Stop(Exception):
    """까닭을 말하고 멈춘다. code 는 emg.py 의 종료 코드. 라이선스가 다른 파일에서 가져오지 않고 여기 둔다."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


# ---- 끝나지 않는 실행 ----

def hold(path):
    """이 캐시에 그리는 Blender 는 하나뿐이다. 다른 것이 있으면 거짓. 프로세스가 끝나면 저절로 풀린다."""
    lock = state["lock"] = open(path, "a+b")  # 닫으면 풀리므로 끝까지 들고 있는다
    try:
        if os.name == "nt":
            import msvcrt
            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        return False
    return True


def alarm():
    """정한 초 안에 다시 불리지 않으면 멈춘 자리를 stall.md 에 적고 프로세스를 끝낸다.

    자세마다, 그림마다 부른다. 파이썬의 끝없는 반복도, Blender 안에서 멈춘 것도 끊는다.
    """
    seconds, file = state["stall"]
    faulthandler.dump_traceback_later(seconds, exit=True, file=file)


# ---- 시간 ----

def glide(t, a, b):
    """a 초에서 b 초까지 0 에서 1. 천천히 떠나 길게 멎는다."""
    x = min(1, max(0, (t - a) / (b - a)))
    return 1 - (1 - x ** 1.25) ** 3.2


def bump(t, a, d):
    """a 초에 떠서 d 초 뒤 내려앉는 한 번의 높이. 0 에서 1 을 지나 0."""
    x = (t - a) / d
    return math.sin(math.pi * x) if 0 < x < 1 else 0.0


# ---- 무대 ----

def height():
    w, h = state["cfg"]["size"]
    return WIDTH * h / w


def add_camera(elev, lens):
    """망원 렌즈라 원근이 약하다. 센서를 가로에 맞춰 세로 그림에서도 가로가 14.4 단위다."""
    data = bpy.data.cameras.new("camera")
    data.lens = lens
    data.sensor_width = 36
    data.sensor_fit = "HORIZONTAL"
    data.clip_end = 400
    far = lens * WIDTH / 36
    tilt = math.radians(elev)
    cam = link(data, "camera")
    cam.location = (0, -far * math.cos(tilt), far * math.sin(tilt))
    cam.rotation_euler = (math.pi / 2 - tilt, 0, 0)
    bpy.context.scene.camera = cam
    return cam


def add_lights():
    """왼쪽 위 앞의 주광, 오른쪽의 약한 보조광, 뒤 위의 테두리광, 모서리에만 맺히는 번쩍임."""
    def area(name, loc, size, power, color=(1, 1, 1), gloss=False):
        # 멀리 두어 화면 어디서나 밝기가 같다. 거리 2.5배라 세기는 그 제곱
        loc = Vector(loc) * 2.5
        data = bpy.data.lights.new(name, "AREA")
        data.shape = "DISK"
        data.size = size * 2.5
        data.energy = power * 6.25
        data.color = color
        data.diffuse_factor, data.specular_factor = (0, 1) if gloss else (1, 0)
        o = link(data, name, loc)
        o.rotation_euler = (-loc).to_track_quat("-Z", "Y").to_euler()
        o.visible_diffuse, o.visible_glossy = not gloss, gloss
        return o

    area("key", (-24, -34, 33), 26, 30000)
    area("fill", (40, -28, 6), 30, 5200, (.93, .965, 1))
    area("rim", (10, 34, 36), 22, 11000)["emg_rim"] = 1
    # 번쩍임을 주광에서 떼어 두어야 앞을 보는 면의 색이 뜨지 않는다
    area("sheen", (-30, -16, 38), 30, 20000, gloss=True)


def add_sky():
    """환경빛. 위가 밝고 아래가 어둡다. 반사에는 카메라 쪽을 어둡게 해 앞면이 뿌옇지 않게 한다."""
    world = bpy.data.worlds.new("sky")
    bpy.context.scene.world = world
    use_nodes(world)
    # 은은한 하늘이라 작은 표로 충분하다. 자동이면 렌더마다 표를 만드는 데 0.3초가 든다
    world.cycles.sampling_method = "MANUAL"
    world.cycles.sample_map_resolution = 256
    tree = world.node_tree
    tree.nodes.clear()
    new, wire = tree.nodes.new, tree.links.new

    def ramp(source, low, high, to_low, to_high, smooth=False):
        n = new("ShaderNodeMapRange")
        if smooth:
            n.interpolation_type = "SMOOTHSTEP"
        for key, value in zip(("From Min", "From Max", "To Min", "To Max"),
                              (low, high, to_low, to_high)):
            n.inputs[key].default_value = value
        wire(source, n.inputs[0])
        return n.outputs[0]

    axes = new("ShaderNodeSeparateXYZ")
    wire(new("ShaderNodeTexCoord").outputs["Generated"], axes.inputs[0])
    up = ramp(axes.outputs["Z"], -1, 1, .16, .52)
    front = ramp(axes.outputs["Y"], -.55, .1, 0, .6, smooth=True)
    dim = new("ShaderNodeMath")
    dim.operation = "MULTIPLY"
    wire(up, dim.inputs[0])
    wire(front, dim.inputs[1])
    mix = new("ShaderNodeMix")
    wire(new("ShaderNodeLightPath").outputs["Is Glossy Ray"], mix.inputs[0])
    wire(up, mix.inputs[2])
    wire(dim.outputs[0], mix.inputs[3])
    back = new("ShaderNodeBackground")
    back.inputs[0].default_value = (.93, .96, 1, 1)
    wire(mix.outputs[0], back.inputs[1])
    wire(back.outputs[0], new("ShaderNodeOutputWorld").inputs[0])


def set_render():
    s = bpy.context.scene
    s.view_settings.view_transform = "Standard"
    s.view_settings.look = "None"
    r = s.render
    r.engine = "CYCLES"
    r.resolution_x, r.resolution_y = state["cfg"]["size"]
    r.resolution_percentage = 100
    r.film_transparent = True
    r.filter_size = 1.3
    r.use_crop_to_border = False
    r.image_settings.file_format = "PNG"
    r.image_settings.color_mode = "RGBA"
    r.image_settings.color_depth = "8"
    r.image_settings.compression = 40
    # 층마다 보이는 것과 재질이 바뀌므로 앞 렌더의 자료를 이어 쓰지 않는다
    r.use_persistent_data = False
    c = s.cycles
    c.device = "CPU"
    c.seed = 7
    c.use_adaptive_sampling = True
    c.adaptive_threshold = .02
    c.use_denoising = True
    c.denoiser = "OPENIMAGEDENOISE"
    c.denoising_input_passes = "RGB_ALBEDO_NORMAL"
    c.denoising_prefilter = "ACCURATE"
    c.max_bounces = 6
    c.diffuse_bounces = 2
    c.glossy_bounces = 2
    c.transmission_bounces = 6
    c.transparent_max_bounces = 8
    c.caustics_reflective = c.caustics_refractive = False
    c.film_transparent_glass = True


def set_stage():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    set_render()
    add_camera(**state["cfg"]["camera"])
    add_lights()
    add_sky()
    s = 30
    data = bpy.data.meshes.new("floor")
    data.from_pydata([(-s, -s, 0), (s, -s, 0), (s, s, 0), (-s, s, 0)], [], [(0, 1, 2, 3)])
    link(data, "floor", (0, 0, FLOOR_RATIO * height()))[ROLE] = "floor"
    # 그림자 층은 모든 재질을 이것으로 덮는다. 그래야 색을 고쳐도 그림자가 그대로다
    state["neutral"] = plastic(NEUTRAL, rough=.9, shade=0, spec=0, lift=0)


# ---- 재질 ----

def use_nodes(block):
    """5.0 부터는 늘 켜져 있고, 이 칸은 6.0 에서 없어진다."""
    if bpy.app.version < (5, 0):
        block.use_nodes = True


def linear(color):
    """'#rrggbb' 를 선형 RGB 셋으로."""
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", str(color)):
        raise Stop(2, f"색은 #rrggbb 꼴이어야 함. 지금은 {color!r}")
    v = [int(color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in v]


def plastic(color, rough=.38, shade=.10, spec=.35, lift=.15, name="plastic"):
    """부드러운 장난감 플라스틱. shade 는 비스듬한 가장자리를 어둡게, lift 는 그늘을 밝게 하는 정도."""
    # 앞을 보는 면에 반사로 더해지는 빛(선형, 잰 값)을 색에서 미리 뺀다
    c = [max(0, x - .0060 * spec / .35) for x in linear(color)]
    mat = bpy.data.materials.new(name)
    use_nodes(mat)
    new, wire = mat.node_tree.nodes.new, mat.node_tree.links.new
    skin = mat.node_tree.nodes["Principled BSDF"]
    skin.inputs["Roughness"].default_value = rough
    skin.inputs["Specular IOR Level"].default_value = spec
    skin.inputs["Emission Strength"].default_value = lift
    edge = new("ShaderNodeMix")
    edge.data_type = "RGBA"
    edge.inputs[6].default_value = (*c, 1)
    dark = (1 - 2.2 * shade, 1 - 2.2 * shade, 1 - 1.7 * shade)
    edge.inputs[7].default_value = (*[x * k for x, k in zip(c, dark)], 1)
    facing = new("ShaderNodeLayerWeight")
    facing.inputs[0].default_value = .35
    wire(facing.outputs["Facing"], edge.inputs[0])
    # 스스로 내는 빛만큼 조명 몫을 줄여 정면 색을 지킨다
    lit = new("ShaderNodeMix")
    lit.data_type = "RGBA"
    lit.inputs[0].default_value = lift
    lit.inputs[7].default_value = (0, 0, 0, 1)
    wire(edge.outputs[2], lit.inputs[6])
    wire(lit.outputs[2], skin.inputs["Base Color"])
    wire(edge.outputs[2], skin.inputs["Emission Color"])
    return mat


def emit(color, strength=1.0, name="emit"):
    """조명을 받지 않고 준 색 그대로인 면."""
    mat = bpy.data.materials.new(name)
    use_nodes(mat)
    tree = mat.node_tree
    tree.nodes.clear()
    glow = tree.nodes.new("ShaderNodeEmission")
    glow.inputs[0].default_value = (*linear(color), 1)
    glow.inputs[1].default_value = strength
    out = tree.nodes.new("ShaderNodeOutputMaterial")
    tree.links.new(glow.outputs[0], out.inputs[0])
    return mat


# ---- 도형 ----

def link(data, name, loc=(0, 0, 0), rot=(0, 0, 0), mat=None):
    """자료를 장면에 넣는다. rot 은 도."""
    o = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(o)
    o.location = loc
    o.rotation_euler = [math.radians(a) for a in rot]
    if mat:
        data.materials.clear()
        data.materials.append(mat)
    return o


def round_edges(o, radius, segments):
    m = o.modifiers.new("bevel", "BEVEL")
    m.width = radius
    m.segments = segments
    m.limit_method = "ANGLE"
    m.angle_limit = math.radians(35)
    return o


def box(size, r=.1, mat=None, loc=(0, 0, 0), rot=(0, 0, 0), name="box"):
    """둥근 모서리 상자. size 는 (가로 x, 두께 y, 세로 z)."""
    x, y, z = (v / 2 for v in size)
    data = bpy.data.meshes.new(name)
    data.from_pydata([(i, j, k) for i in (-x, x) for j in (-y, y) for k in (-z, z)], [],
                     [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4),
                      (1, 5, 7, 3)])
    data.shade_smooth()
    o = link(data, name, loc, rot, mat)
    return round_edges(o, min(r, min(size) / 2 * .98), 6) if r else o


def sphere(rows):
    """[((x, y, z), (rx, ry, rz)), ...] 의 공들을 메시 하나로.

    bmesh 의 공은 모서리와 면의 차례가 돌릴 때마다 달라 지문이 갈린다. 그래서 점을 직접 놓는다.
    """
    u, v = 64, 40
    spots, faces = [], []
    for loc, size in rows:
        n = len(spots)
        ring = [(math.sin(a) * math.cos(b), math.sin(a) * math.sin(b), math.cos(a))
                for a in (math.pi * i / v for i in range(1, v))
                for b in (2 * math.pi * j / u for j in range(u))]
        ball_spots = [(0, 0, 1), *ring, (0, 0, -1)]
        spots += [[c + r * k for c, r, k in zip(loc, size, p)] for p in ball_spots]
        last = n + len(ball_spots) - 1
        for j in range(u):
            k = (j + 1) % u
            faces.append((n, n + 1 + j, n + 1 + k))
            faces.append((last, last - u + k, last - u + j))
            for i in range(v - 2):
                a = n + 1 + i * u
                faces.append((a + j, a + u + j, a + u + k, a + k))
    data = bpy.data.meshes.new("ball")
    data.from_pydata(spots, [], faces)
    data.shade_smooth()
    return data


def ball(radius, mat=None, loc=(0, 0, 0), rot=(0, 0, 0), name="ball"):
    """공. radius 는 수 하나나 (x, y, z) 셋."""
    size = (radius,) * 3 if isinstance(radius, (int, float)) else radius
    return link(sphere([((0, 0, 0), size)]), name, loc, rot, mat)


def blob(balls, mat=None, res=.06, relax=8, name="blob"):
    """공들을 매끈하게 이어 붙인 덩어리. balls 는 [((x, y, z), (rx, ry, rz)), ...]."""
    o = link(sphere(balls), name, mat=mat)
    m = o.modifiers.new("join", "REMESH")
    m.mode = "VOXEL"
    m.voxel_size = res
    m.use_smooth_shade = True
    m = o.modifiers.new("relax", "SMOOTH")
    m.factor = .5
    m.iterations = relax
    return o


def tube(points, radius, mat=None, closed=False, name="tube"):
    """점들을 지나는 매끈한 둥근 관."""
    c = bpy.data.curves.new(name, "CURVE")
    c.dimensions = "3D"
    c.bevel_depth = radius
    c.bevel_resolution = 6
    c.use_fill_caps = True
    line = c.splines.new("BEZIER")
    line.bezier_points.add(len(points) - 1)
    line.use_cyclic_u = closed
    for p, q in zip(line.bezier_points, points):
        p.co = q
        p.handle_left_type = p.handle_right_type = "AUTO"
    return link(c, name, mat=mat)


def plate(loops, height=None, mat=None, thick=.5, bevel=.08, loc=(0, 0, 0), rot=(0, 0, 0),
          name="plate"):
    """닫힌 고리들을 두께와 둥근 모서리가 있는 입체로. 안쪽 고리는 구멍이다.

    loops 는 (x, 위가 + 인 y) 점 목록의 목록. height 를 주면 그 높이로 맞추고 가운데를 원점에 둔다.
    """
    loops = [np.asarray(loop, float) for loop in loops]
    if not loops or any(loop.ndim != 2 or len(loop) < 3 for loop in loops):
        raise Stop(2, f"{name}: 고리마다 점이 셋 이상이어야 함")
    if height is not None:
        every = np.vstack(loops)
        low, high = every.min(0), every.max(0)
        loops = [(loop - (low + high) / 2) * height / (high[1] - low[1]) for loop in loops]
    data = solid(loops, thick, min(bevel, thick / 2), name)
    return link(data, name, loc, rot, mat)


def distances(spots, loops):
    """점마다 윤곽까지의 거리. 안쪽이 +. 점을 칸으로 묶어 칸마다 가까운 선분만 본다."""
    start = np.vstack(loops)
    end = np.vstack([np.roll(loop, -1, 0) for loop in loops])
    run = end - start
    square = (run ** 2).sum(1) + 1e-12
    longest = math.sqrt(square.max())
    out = np.empty(len(spots))
    _, tile = np.unique(np.floor(spots / 14), axis=0, return_inverse=True)
    tile = tile.ravel()
    order = np.argsort(tile, kind="stable")
    for here in np.split(order, np.nonzero(np.diff(tile[order]))[0] + 1):
        p = spots[here]
        middle = p.mean(0)
        reach = np.hypot(*(p - middle).T).max()
        far = np.hypot(*(start - middle).T)
        near = far <= far.min() + 2 * (reach + longest)
        x, y = p[:, :1], p[:, 1:]
        dx, dy = x - start[near, 0], y - start[near, 1]
        k = np.clip((dx * run[near, 0] + dy * run[near, 1]) / square[near], 0, 1)
        d = np.hypot(dx - k * run[near, 0], dy - k * run[near, 1]).min(1)
        # 오른쪽으로 그은 선이 윤곽을 홀수 번 지나면 안쪽이다. 구멍도 이 셈에 들어 있다
        cross = (start[:, 1] > y) != (end[:, 1] > y)
        slope = run[:, 0] / np.where(run[:, 1] == 0, 1e-12, run[:, 1])
        inside = (cross & (x < start[:, 0] + (y - start[:, 1]) * slope)).sum(1) % 2
        out[here] = np.where(inside, d, -d)
    return out


def split_edges(loop):
    """점은 그대로 두고 1 보다 긴 변만 나눈다. 각이 깎이지 않는다."""
    out = []
    for a, b in zip(loop, np.roll(loop, -1, 0)):
        n = max(1, math.ceil(np.hypot(*(b - a))))
        out.append(a + (b - a) * np.arange(n)[:, None] / n)
    return np.vstack(out)


def solid(loops, thick, bevel, name):
    """윤곽 안을 채운 메시. 앞뒤 면의 깊이를 윤곽까지의 거리로 정해 모서리를 굴린다.

    곡선의 bevel 은 오목한 각과 가는 끝에서 스스로 꼬인다. 거리로 정하면 어떤 윤곽도 지켜진다.
    """
    every = np.vstack(loops)
    # 아래의 모든 셈은 step 을 1 로 본 자리에서 한다
    step = (every.max(0) - every.min(0)).max() / 200
    low = every.min(0) - 2 * step
    loops = [split_edges((loop - low) / step) for loop in loops]
    wide, tall = np.vstack(loops).max(0).astype(int) + 3
    grid = np.stack(np.meshgrid(np.arange(wide), np.arange(tall)), -1).reshape(-1, 2)
    depth = distances(grid.astype(float), loops).reshape(tall, wide)
    # 가는 모양에서는 모서리의 반지름을 반폭까지 줄인다
    r = min(bevel / step, depth.max() * .98)
    rings = list(loops)
    for turn in np.linspace(0, math.pi / 2, 8)[1:]:
        rings += [resample(c - .5, 1) for c in contours(depth, r * (1 - math.cos(turn)))]
    spots, edges = [], []
    for ring in rings:
        n = len(spots)
        spots += [Vector(p) for p in ring]
        edges += [(n + i, n + (i + 1) % len(ring)) for i in range(len(ring))]
    spots, _, faces, *_ = geometry.delaunay_2d_cdt(spots, edges, [], 1, 1e-4)
    spots = np.array([tuple(p) for p in spots])
    faces = np.array([f for f in faces if len(f) == 3])
    faces = faces[distances(spots[faces].mean(1), loops) > 1e-4]
    d = np.clip(distances(spots, loops), 0, r)
    d[d < 2e-3] = 0
    out = step * np.sqrt(r * r - (r - d) ** 2) + max(thick / 2 - r * step, 0)
    x, z = (spots * step + low).T
    n = len(spots)
    walls = {}
    for f in faces.tolist():
        for a, b in zip(f, f[1:] + f[:1]):
            # 두 면이 함께 쓰는 변은 지워지고 바깥 변만 남는다
            if walls.pop((b, a), None) is None:
                walls[a, b] = (b, a, a + n, b + n)
    data = bpy.data.meshes.new(name)
    data.from_pydata(np.r_[np.c_[x, -out, z], np.c_[x, out, z]].tolist(), [],
                     faces.tolist() + (faces[:, ::-1] + n).tolist() + list(walls.values()))
    data.validate()                           # 겹친 면이 있으면 지운다
    data.shade_smooth()
    data.set_sharp_from_angle(angle=math.radians(40))
    # 평평한 앞뒤 면까지 매끈하게 하면 큰 삼각형마다 얼룩이 진다
    for face in data.polygons:
        face.use_smooth = abs(face.normal.y) < .999
    return data


def group(name, parts):
    """조각들을 빈 부모 하나에 묶는다. 이것을 돌리고 옮긴다."""
    o = link(None, name)
    for part in parts:
        part.parent = o
    return o


def family(o):
    return [o, *o.children_recursive]


def points(o):
    """계산이 끝난 물건의 점들(세계 좌표)."""
    ready = o.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = ready.to_mesh()
    a = np.empty(len(mesh.vertices) * 3, np.float32)
    mesh.vertices.foreach_get("co", a)
    ready.to_mesh_clear()
    m = np.array(ready.matrix_world)
    return a.reshape(-1, 3) @ m[:3, :3].T + m[:3, 3]


def span(o):
    """물건의 (가장 낮은 높이, 가장 높은 높이)."""
    z = np.concatenate([points(c)[:, 2] for c in family(o) if c.type in SOLID])
    return float(z.min()), float(z.max())


def stand(o, on=None):
    """물건의 가장 낮은 점을 바닥에 놓는다. on 을 주면 그 물건의 가장 높은 점에 얹는다.

    크기와 각도를 정한 뒤에 부른다. on 의 자리는 그 앞에 정해 둔다.
    """
    if o.parent:
        raise Stop(2, f"stand: {o.name} 은 묶음의 조각임. 맨 위 부모에 쓸 것")
    if on is not None and on in family(o):
        raise Stop(2, f"stand: {o.name} 을 자기 위에 얹을 수 없음. on 에는 받침이 될 다른 물건을 줄 것")
    # 앞 자세의 높이에서 재면 실수의 끝자리가 달라져 같은 자세가 다른 그림이 된다
    o.location.z = 0
    level = FLOOR_RATIO * height() if on is None else span(on)[1]
    o.location.z = round(level - span(o)[0], 5)


# ---- 화면 판 ----

def screen(name, width, frame="#e9edf3", r=.16, rim=.07, thick=.14):
    """앱 화면을 담는 얇은 틀. 화면 자리는 비워 그리고 그림은 합성이 입힌다. 부모 하나를 돌려준다."""
    if name not in state["cfg"]["screens"]:
        raise Stop(2, f"screen(\"{name}\"): project.json 의 screens 에 이 이름이 없음")
    if name in state["panels"]:
        raise Stop(2, f"screen(\"{name}\"): 같은 이름을 두 번 만듦")
    w, h = state["cfg"]["screens"][name]["size"]
    tall = width * h / w
    front = -thick / 2
    body = slab(width + 2 * rim, tall + 2 * rim, r + rim, thick, plastic(frame, .38, .08))
    face = slab(width, tall, r, 0, plastic("#f4f6f9", .6))
    face.location.y = front - .004
    body[ROLE], face[ROLE] = "frame", "face"
    body[PANEL] = face[PANEL] = name
    root = group(name, [body, face])
    state["panels"][name] = {
        "root": root, "radius": r / width,
        "quad": corners(width, tall, front - .004),
        "outer": corners(width + 2 * rim, tall + 2 * rim, front)}
    return root


def corners(w, h, y):
    """왼위, 오위, 오아래, 왼아래."""
    return [Vector((x * w / 2, y, z * h / 2)) for x, z in ((-1, 1), (1, 1), (1, -1), (-1, -1))]


def slab(w, h, r, thick, mat):
    """앞에서 보면 둥근 네모인 판. thick 이 0 이면 앞면 하나."""
    ring = []
    for sx, sz, turn in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)):
        for a in np.radians(np.linspace(turn, turn + 90, 13)):
            ring.append((sx * (w / 2 - r) + r * math.cos(a), sz * (h / 2 - r) + r * math.sin(a)))
    n = len(ring)
    data = bpy.data.meshes.new("slab")
    if not thick:
        data.from_pydata([(x, 0, z) for x, z in ring], [], [range(n)])
        return link(data, "slab", mat=mat)
    sides = [((i + 1) % n, i, i + n, (i + 1) % n + n) for i in range(n)]
    data.from_pydata([(x, y, z) for y in (-thick / 2, thick / 2) for x, z in ring], [],
                     [range(n), range(2 * n - 1, n - 1, -1), *sides])
    data.shade_smooth()
    return round_edges(link(data, "slab", mat=mat), thick * .32, 4)


# ---- 그림의 윤곽 ----

def in_project(path, what="그림"):
    """소스 키가 보는 자리의 파일만 받는다. 다른 곳의 파일은 내용이 바뀌어도 알아채지 못한다."""
    root = state["root"].resolve()
    full = (root / path).resolve()
    parts = full.relative_to(root).parts if root in full.parents else (".",)
    if parts[0] in ("screens", "cache", "out") or any(x.startswith(".") for x in parts):
        raise Stop(2, f"{what}: 장면이 읽는 파일은 프로젝트 폴더의 ref/ 에 둘 것: {path}")
    if not full.is_file():
        raise Stop(2, f"{what}: 파일이 없음: {path}")
    return full


def keep_nearest(mask, a, colors, pick):
    """가장 가까운 색이 pick 번째가 아닌 자리를 지운다. 거리가 같으면 앞 번호의 것이다. a 는 고쳐 쓴다.

    색마다 하나씩 잰다. 한꺼번에 재면 4096x4096 그림에서 2.5 GB 를 쓴다.
    """
    if pick not in range(len(colors)):
        mask[:] = 0
        return
    a *= 255                                  # 저장된 값 그대로 견준다
    np.round(a, 2, out=a)                     # 8비트 그림의 거리가 정수로 떨어져 같은 거리가 갈리지 않는다

    def far(color):
        return sum((a[..., k] - np.float32(int(color[2 * k + 1:2 * k + 3], 16))) ** 2
                   for k in range(3))

    mine = far(colors[pick])
    for i, color in enumerate(colors):
        if i != pick:
            mask[far(color) <= mine if i < pick else far(color) < mine] = 0


def picture_mask(path, colors, pick):
    """본뜰 자리의 마스크(0~1, 첫 줄이 위). colors 를 주면 가장 가까운 색이 pick 번째인 자리만."""
    image = bpy.data.images.load(str(in_project(path)), check_existing=False)
    image.colorspace_settings.name = "Non-Color"
    image.alpha_mode = "CHANNEL_PACKED"
    w, h = image.size
    a = np.empty(w * h * 4, np.float32)
    image.pixels.foreach_get(a)
    bpy.data.images.remove(image)
    a = a.reshape(h, w, 4)[::-1]
    mask = a[..., 3].copy()
    if colors:
        keep_nearest(mask, a, colors, pick)
    elif mask.min() > .99:
        raise Stop(2, f"{path}: 투명한 곳이 없는 그림임. 배경을 지운 PNG 를 쓰거나 colors 로 색을 고를 것")
    if mask.max() < .5:
        raise Stop(2, f"{path}: 본뜰 자리가 비어 있음")
    return mask


def contours(field, level=.5):
    """배열에서 값 level 의 등고선을 닫힌 고리들로. 점은 (x, y), 화소 가운데가 정수 + 0.5."""
    f = np.pad(field, 1)
    inside = f > level
    kind = (inside[:-1, :-1] * 1 + inside[:-1, 1:] * 2 + inside[1:, 1:] * 4 + inside[1:, :-1] * 8)
    # 네 귀의 안팎(왼위 1, 오위 2, 오아래 4, 왼아래 8)마다 선이 드나드는 변
    steps = {1: ["LT"], 2: ["TR"], 3: ["LR"], 4: ["RB"], 5: ["LT", "RB"], 6: ["TB"], 7: ["LB"],
             8: ["BL"], 9: ["BT"], 10: ["TR", "BL"], 11: ["BR"], 12: ["RL"], 13: ["RT"],
             14: ["TL"]}
    follow = {}
    for y, x in zip(*np.nonzero((kind > 0) & (kind < 15))):
        side = {"T": (y, x, 0), "B": (y + 1, x, 0), "L": (y, x, 1), "R": (y, x + 1, 1)}
        for a, b in steps[kind[y, x]]:
            follow[side[a]] = side[b]

    def point(key):
        y, x, down = key
        a, b = f[y, x], f[y + down, x + 1 - down]
        k = (level - a) / (b - a)
        return (x - .5, y + k - .5) if down else (x + k - .5, y - .5)

    loops = []
    while follow:
        key, loop = next(iter(follow)), []
        while key in follow:
            loop.append(point(key))
            key = follow.pop(key)
        loops.append(np.array(loop))
    return loops


def resample(loop, step):
    """닫힌 고리의 점을 같은 간격으로."""
    q = np.vstack([loop, loop[:1]])
    far = np.r_[0, np.cumsum(np.hypot(*np.diff(q, axis=0).T))]
    n = max(8, round(far[-1] / step))
    at = np.arange(n) * far[-1] / n
    return np.c_[np.interp(at, far, q[:, 0]), np.interp(at, far, q[:, 1])]


def soften(p, sigma, closed):
    """점들을 가우스로 고른다. 열린 선은 끝점을 붙든 채(끝에서 점대칭으로 늘려) 고른다."""
    n = len(p)
    r = int(3 * sigma + 1) if closed else min(int(3 * sigma + 1), n - 1)
    if closed:
        wide = p[np.arange(-r, n + r) % n]
    else:
        wide = np.vstack([2 * p[0] - p[r:0:-1], p, 2 * p[-1] - p[-2:-r - 2:-1]])
    k = np.exp(-.5 * (np.arange(-r, r + 1) / max(sigma, .3)) ** 2)
    k /= k.sum()
    return np.c_[np.convolve(wide[:, 0], k, "valid"), np.convolve(wide[:, 1], k, "valid")]


def bends(p, reach, limit=30):
    """limit 도보다 꺾이는 자리(각)의 번호."""
    s = soften(p, 1.2, True)
    a, b = s - np.roll(s, reach, 0), np.roll(s, -reach, 0) - s
    turn = np.abs(np.arctan2(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0], (a * b).sum(1)))
    near = np.max([np.roll(turn, j) for j in range(-reach + 1, reach)], axis=0)
    found = np.nonzero((turn > math.radians(limit)) & (turn >= near))[0]
    return [int(c) for i, c in enumerate(found) if i == 0 or c - found[i - 1] > 1]


def outline(mask):
    """마스크에서 매끈한 윤곽 고리들을 얻는다(화소). 각은 살리고 그 사이만 고르게 한다."""
    step, soft, reach = .5, 2.0, 3.0
    loops = []
    for loop in contours(mask):
        x, y = loop.T
        if abs(np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1))) / 2 < 12:
            continue                      # 화소 몇 개짜리 티끌
        p = resample(loop, step)
        n = len(p)
        cuts = bends(p, int(reach / step))
        if not cuts:
            p = soften(p, soft / step, True)
        else:
            runs = []
            for c, d in zip(cuts, cuts[1:] + cuts[:1]):
                length = (d - c) % n or n
                run = p[(c + np.arange(length + 1)) % n]
                runs.append(soften(run, min(soft / step, length / 6), False)[:-1])
            p = np.vstack(runs)
        loops.append(soften(p, .7, True))  # 각을 아주 조금 굴린다
    return loops


def from_png(path, height, mat=None, thick=.5, bevel=.08, colors=None, pick=0, iou=.95, name=None):
    """PNG 의 윤곽을 입체로 만들고 그 그림에 match 를 붙인다."""
    loops = outline(picture_mask(path, colors, pick))
    if not loops:
        raise Stop(2, f"{path}: 윤곽을 찾지 못함. 더 큰 그림을 쓸 것")
    loops = [resample(loop, 1.0) * (1, -1) for loop in loops]
    o = plate(loops, height, mat, thick, bevel, name=name or pathlib.Path(path).stem)
    return attach(o, path, iou, colors, pick)


def match(o, path, iou=.95, colors=None, pick=0):
    """물건에 기준 그림을 붙인다. 정면 윤곽을 견주는 일은 draft 가 한다."""
    picture_mask(path, colors, pick)          # 쓸 수 없는 그림이면 여기서 멈춘다
    return attach(o, path, iou, colors, pick)


def attach(o, path, iou, colors, pick):
    ref = in_project(path).relative_to(state["root"].resolve()).as_posix()
    state["matches"].append({"object": o, "name": o.name, "ref": ref,
                             "iou": iou, "colors": colors, "pick": pick})
    return o


# ---- 장면 파일 ----

def scene_line(error):
    """예외가 지나간 프로젝트 파일의 마지막 줄. 없으면 None."""
    root = state["root"]
    if isinstance(error, SyntaxError) and error.filename:
        frames = [(error.filename, error.lineno)]
    else:
        frames = [(f.filename, f.lineno) for f in traceback.extract_tb(error.__traceback__)]
    for name, line in reversed(frames):
        path = pathlib.Path(name)
        if path.is_absolute() and path.resolve().is_relative_to(root):
            return f"{path.resolve().relative_to(root).as_posix()} {line}줄"
    return None


def call_scene(work, *args):
    """장면의 코드를 부른다. 그 안의 예외는 줄 번호를 담아 코드 2."""
    try:
        return work(*args)
    except (Exception, SystemExit) as e:
        where = scene_line(e)
        if where is None:
            raise
        what = e.message if isinstance(e, Stop) else f"{type(e).__name__}: {e}"
        raise Stop(e.code if isinstance(e, Stop) else 2, f"{where}: {what}") from e


def open_scene(path):
    """장면을 만들고 pose(t) 를 돌려준다."""
    sys.modules["emg_blend"] = sys.modules[__name__]
    sys.path.insert(0, str(path.parent))
    module = call_scene(runpy.run_path, str(path))
    for name in ("build", "pose"):
        if not callable(module.get(name)):
            raise Stop(2, f"{path.name}: {name} 함수가 없음")
    params = state["cfg"]["params"]
    things = call_scene(module["build"], params)
    missing = set(state["cfg"]["screens"]) - set(state["panels"])
    if missing:
        raise Stop(2, "장면에 screen() 이 없는 화면: " + ", ".join(sorted(missing)))

    def pose(t):
        alarm()
        call_scene(module["pose"], things, t, params)
        bpy.context.view_layer.update()

    return pose


# ---- 지문 ----

# 렌더에 닿지 않고 돌릴 때마다 달라질 수 있는 칸. 여기 없는 속성은 모두 지문에 든다
QUIET = {"rna_type", "name", "name_full", "session_uid", "users", "original", "preview",
         "asset_data", "library", "override_library", "library_weak_reference", "is_evaluated",
         "execution_time", "persistent_uid"}
QUIET_RENDER = {"filepath", "threads", "threads_mode", "bake"}
# 물건의 자리는 matrix_world 하나가 말한다. 각도 0 과 360 도는 같은 그림이다
PLACED = {"location", "scale", "dimensions", "bound_box", "rotation_euler", "rotation_quaternion",
          "rotation_axis_angle", "rotation_mode", "delta_location", "delta_scale",
          "delta_rotation_euler", "delta_rotation_quaternion", "matrix_world", "matrix_local",
          "matrix_basis", "matrix_parent_inverse"}
VALUES = {"FLOAT_VECTOR": "vector", "FLOAT2": "vector", "FLOAT4": "vector",
          "FLOAT_COLOR": "color", "BYTE_COLOR": "color"}


def tidy(a):
    """1e-5 로 반올림. 0.0 을 더해 음의 0 을 없앤다. 끝자리 때문에 같은 자세가 갈리지 않게 한다."""
    return np.round(np.asarray(a, np.float64), 5) + 0.0


def plain(v):
    """값 하나를 repr 이 늘 같은 꼴로."""
    if isinstance(v, float):
        return round(v, 5) + 0.0
    if isinstance(v, (set, frozenset)):
        return sorted(v)
    if isinstance(v, (str, int, bool, bytes, type(None))):
        return v
    if hasattr(v, "to_dict"):
        return plain(v.to_dict())
    if isinstance(v, dict):
        return [(k, plain(v[k])) for k in sorted(v)]
    if hasattr(v, "__getitem__"):             # Color, Vector, Matrix 는 __iter__ 가 없다
        return [plain(x) for x in v]
    raise Stop(2, f"지문에 넣을 수 없는 값: {type(v).__name__}")


def digest(*parts):
    h = hashlib.sha256()
    for part in parts:
        if isinstance(part, np.ndarray):
            h.update(f"{part.dtype}{part.shape}".encode())
            h.update(part.tobytes())
        else:
            h.update(repr(part).encode("utf-8"))
        h.update(b"|")
    return h.hexdigest()[:32]


def file_digest(path, owner):
    full = in_project(bpy.path.abspath(path), owner)
    info = full.stat()
    key = (str(full), info.st_mtime_ns, info.st_size)
    known = state["files"]
    if key not in known:
        known[key] = hashlib.sha256(full.read_bytes()).hexdigest()
    return known[key]


def image_facts(image):
    """그림은 이름이나 자리가 아니라 내용으로 안다."""
    if image.source not in ("FILE", "GENERATED"):
        raise Stop(2, f"그림 {image.name}: 연속 그림과 동영상 재질은 쓸 수 없음. 화면 HTML 에 넣을 것")
    if image.packed_file:
        content = hashlib.sha256(image.packed_file.data).hexdigest()
    elif image.source == "FILE" and not image.is_dirty:
        content = file_digest(image.filepath, f"그림 {image.name}")
    else:
        a = np.empty(len(image.pixels), np.float32)
        image.pixels.foreach_get(a)
        content = digest(tidy(a))
    return [content, tuple(image.size), image.alpha_mode, image.colorspace_settings.name]


def facts(block, seen=None):
    """Blender 자료의 속성을 빠짐없이 돌며 값의 목록으로. 이미 지난 자료는 번호로 적는다."""
    seen = {} if seen is None else seen
    kind = block.bl_rna.identifier
    key = (block.as_pointer(), kind)
    if key in seen:
        return seen[key]
    seen[key] = len(seen)
    if isinstance(block, bpy.types.Image):
        return image_facts(block)
    if isinstance(block, bpy.types.Object):
        return ["Object", tidy(block.matrix_world).tolist(), *beyond(block, seen)]
    out = [kind]
    for name, sort in properties(block, kind):
        value = getattr(block, name)
        if sort == "POINTER":
            value = None if value is None else facts(value, seen)
        elif sort == "COLLECTION":
            value = [facts(x, seen) for x in value]
        elif sort == "FILE_PATH" and value:
            value = file_digest(value, kind)
        else:
            value = plain(value)
        out.append((name, value))
    return out


def properties(block, kind):
    """이 종류의 속성 이름과 갈래. 장마다 되풀이하므로 한 번만 읽는다."""
    known = state["properties"]
    if kind not in known:
        skip = QUIET | QUIET_RENDER if kind == "RenderSettings" else QUIET
        known[kind] = [(p.identifier, p.subtype if p.type == "STRING" else p.type)
                       for p in block.bl_rna.properties if p.identifier not in skip]
    return known[kind]


def values(block, skip=frozenset()):
    """블록 자신의 값만. 가리키는 다른 자료는 뺀다."""
    return [(p.identifier, plain(getattr(block, p.identifier))) for p in block.bl_rna.properties
            if p.type not in ("POINTER", "COLLECTION") and p.identifier not in QUIET | skip]


def owned(block):
    """사용자가 붙인 값. 재질이 이름으로 읽는다. 애드온이 등록한 칸과 자료를 가리키는 값은 뺀다."""
    known = block.bl_rna.properties
    return [(k, plain(block[k])) for k in sorted(block.keys())
            if k not in known and not hasattr(block[k], "bl_rna")]


def links(data, seen):
    """곡선과 글자가 가리키는 물건들. 굵기와 굽는 길을 정한다."""
    found = (getattr(data, p.identifier) for p in data.bl_rna.properties
             if p.type == "POINTER" and p.fixed_type.identifier == "Object")
    return [facts(o, seen) for o in found if o]


def beyond(o, seen):
    """변형이나 곡선이 가리키는 물건의 값. 렌더에서만 쓰는 값은 계산이 끝난 모양에 보이지 않는다."""
    rows = [facts(m, seen) for m in o.modifiers]
    return rows + [values(o.data), links(o.data, seen)] if o.data else rows


def object_facts(o):
    """물건 자신의 값. 보임 여부, 물건 색, 사용자가 붙인 값. 자리는 뺀다."""
    o = o.original       # 렌더에서만 쓰는 값은 고쳐도 계산된 사본에 바로 옮겨지지 않는다
    out = [owned(o), values(o, PLACED), values(o.cycles)]
    # 렌더에서만 쓰는 값은 계산이 끝난 메시에 보이지 않으므로 설정도 넣는다
    if o.type in SOLID - {"MESH"}:
        out += [values(o.data), links(o.data, {})]
    return out + [facts(m) for m in o.modifiers]


def shape_digest(o):
    """계산이 끝난 물건의 자리, 점, 면, 모든 속성."""
    parts = [object_facts(o), tidy(o.matrix_world)]
    mesh = o.to_mesh()
    parts.append([u.name for u in mesh.uv_layers if u.active_render])
    parts.append(mesh.color_attributes.render_color_index)
    starts = np.empty(len(mesh.polygons), np.int32)
    mesh.polygons.foreach_get("loop_start", starts)
    parts.append(starts)
    for a in mesh.attributes:
        field = VALUES.get(a.data_type, "value")
        parts.append((a.name, a.data_type, a.domain))
        if not len(a.data):
            continue
        if a.data_type == "STRING":
            parts.append([x.value for x in a.data])
            continue
        first = getattr(a.data[0], field, None)
        if first is None:
            raise Stop(2, f"{o.name}: 속성 {a.name} 의 종류 {a.data_type} 는 쓸 수 없음. 지울 것")
        width = 1 if isinstance(first, (int, float)) else np.size(plain(first))
        whole = a.data_type.startswith("INT") or a.data_type == "BOOLEAN"
        values = np.empty(len(a.data) * width, np.int32 if whole else np.float32)
        if a.data_type == "BOOLEAN":
            values = values.astype(bool)
        a.data.foreach_get(field, values)
        parts.append(values if whole else tidy(values))
    o.to_mesh_clear()
    return digest(*parts)


def coat_digest(o, known):
    """물건의 재질들. known 은 이 자세에서 이미 본 재질의 지문."""
    used = [slot.material for slot in o.material_slots]
    if o.type == "MESH":
        used += list(o.data.materials)        # 노드 변형이 붙인 재질은 여기에만 있다
    out = []
    for m in used:
        key = m and m.as_pointer()
        if key not in known:
            known[key] = digest(facts(m.original) if m else None)
        out.append(known[key])
    return out


def refuse(o):
    """지문이 담지 못하는 종류는 말없이 옛 그림을 쓰게 되므로 막는다."""
    why = None
    if o.type not in SOLID | UNSEEN:
        why = f"{o.type} 종류"
    elif len(o.particle_systems):
        why = "입자와 털"
    elif o.instance_type != "NONE":
        why = "인스턴스"
    elif o.library or o.data and o.data.library:
        why = "바깥 연결 파일"
    elif o.light_linking.receiver_collection or o.light_linking.blocker_collection:
        why = "물건을 고르는 빛"
    elif (o.hide_viewport or o.hide_get()) and not hidden(o):
        why = "hide_viewport 와 눈 단추"
    elif any(m.show_viewport != m.show_render for m in o.modifiers):
        why = "화면과 렌더에서 다르게 켠 변형"
    trees = [s.material.node_tree for s in o.material_slots if s.material]
    if any(volume(tree) for tree in trees):
        why = "부피 재질"
    if why:
        raise Stop(2, f"{o.name}: 쓸 수 없는 것: {why}. 메시로 바꾸고, 숨길 때는 hide_render 를 쓸 것")


def refuse_data(o):
    """물건의 자료 가운데 지문이 담지 못하는 것."""
    if o.type == "MESH" and o.data.texture_mesh:
        raise Stop(2, f"{o.name}: 쓸 수 없는 것: texture_mesh. 텍스처 자리를 UV 로 둘 것")
    if o.type == "FONT":
        for name in ("font", "font_bold", "font_italic", "font_bold_italic"):
            font = getattr(o.data, name)
            if font and font.filepath != "<builtin>" and not font.packed_file:
                in_project(bpy.path.abspath(font.filepath), f"글꼴 {font.name}")


def refuse_stage(scene, layer):
    """장면 전체에 걸리는 설정 가운데 지문이 담지 못하는 것."""
    def tree(node):
        yield node
        for child in node.children:
            yield from tree(child)

    for row in tree(layer.layer_collection):
        c = row.collection
        if any((c.hide_render, c.hide_viewport, row.exclude, row.hide_viewport, row.holdout,
                row.indirect_only)):
            raise Stop(2, f"컬렉션 {c.name}: 숨길 때는 물건의 hide_render 를 쓸 것")
    editor = scene.sequence_editor
    if compositing(scene) or editor and len(editor.strips_all):
        raise Stop(2, "컴포지터와 영상 편집기는 쓸 수 없음. 합성은 emg.py 가 함")
    if layer.material_override or layer.world_override:
        raise Stop(2, "뷰 레이어의 재질과 환경 덮기는 쓸 수 없음. 물건의 재질을 바꿀 것")
    if scene.render.use_freestyle:
        raise Stop(2, "Freestyle 은 쓸 수 없음. 선은 메시나 tube 로 만들 것")


def compositing(scene):
    """컴포지터가 켜졌는가. 5.0 부터 use_nodes 는 늘 참이고, 노드 묶음이 따로 있다.

    5.3 부터는 효과가 여럿이고 compositing_node_group 은 그 가운데 고른 하나다. 5.2 에는 목록이 없다.
    """
    if bpy.app.version < (5, 0):
        return scene.use_nodes
    effects = getattr(scene, "compositor_effects", None) or ()
    return bool(scene.compositing_node_group) or any(e.node_group for e in effects)


def volume(tree):
    return tree and any(n.type in ("OUTPUT_MATERIAL", "OUTPUT_WORLD")
                        and n.inputs["Volume"].is_linked for n in tree.nodes)


def check_kinds(graph):
    if len(bpy.data.libraries):
        raise Stop(2, "바깥 연결 파일은 쓸 수 없음. 장면 안에 직접 만들 것")
    if volume(bpy.context.scene.world and bpy.context.scene.world.node_tree):
        raise Stop(2, "환경의 부피는 쓸 수 없음")
    refuse_stage(bpy.context.scene, bpy.context.view_layer)
    for o in bpy.context.scene.objects:
        refuse(o)
        refuse_data(o)
    for item in graph.object_instances:
        # 곡선과 글자는 자기 모양도 인스턴스로 나온다. 노드 변형이 없으면 그것뿐이다
        own = item.parent and item.parent.type != "MESH"
        if item.is_instance and not (own and all(m.type != "NODES" for m in item.parent.modifiers)):
            raise Stop(2, f"{item.parent.name}: 인스턴스는 쓸 수 없음. 메시로 바꿀 것")


# ---- 층 ----

def hidden(o):
    """부모를 숨기면 자식도 숨은 것으로 본다. Blender 자신은 물려주지 않는다."""
    while o:
        if o.hide_render:
            return True
        o = o.parent
    return False


def solids():
    return [o for o in bpy.context.scene.objects if o.type in SOLID]


def role(o):
    return o.get(ROLE, "hero")


def present(layer, o):
    """이 층의 그림에 닿는 물건인지. 지문과 렌더가 같은 답을 쓴다."""
    kind, _, name = layer.partition(".")
    r = role(o)
    if hidden(o):
        return False
    if kind == "screenshadow":
        return r == "hero" or r == "face" and o[PANEL] == name
    return r in ("hero", "frame") or r == "floor" and kind == "shadow"


def in_view(layer, o):
    """이 층에서 카메라에 보이는 물건인지."""
    kind, _, name = layer.partition(".")
    r = role(o)
    if kind == "hero":
        return r == "hero"
    if kind == "shadow":
        return r == "floor"
    return r == ("frame" if kind == "panel" else "face") and o[PANEL] == name


def is_rim(o):
    return o.type == "LIGHT" and "emg_rim" in o


def fingerprints(layers, scale, samples):
    """지금 자세의 층마다 지문."""
    scene = bpy.context.scene
    graph = bpy.context.evaluated_depsgraph_get()
    check_kinds(graph)
    light, dim = [], []
    for o in scene.objects:
        if o.type == "LIGHT" and not hidden(o):
            ready = o.evaluated_get(graph)
            one = (object_facts(o), tidy(ready.matrix_world).tolist(), facts(o.data), owned(o.data))
            light.append(one)
            if not is_rim(o):
                dim.append(one)
    camera = scene.camera.evaluated_get(graph)
    whole = [owned(b) for b in (scene, bpy.context.view_layer, scene.world) if b]
    stage = digest(state["maker"], scale, samples, tidy(camera.matrix_world), whole,
                   facts(scene.camera.data), facts(scene.world), facts(scene.render),
                   facts(scene.cycles), facts(scene.view_settings), facts(scene.display_settings),
                   values(bpy.context.view_layer), facts(bpy.context.view_layer.cycles))
    seen = [o for o in solids() if not hidden(o)]
    shape = {o: shape_digest(o.evaluated_get(graph)) for o in seen}
    known = {}
    coat = {o: coat_digest(o.evaluated_get(graph), known) for o in seen}
    out = {}
    for layer in layers:
        here = [o for o in seen if present(layer, o)]
        if "shadow" in layer:
            out[layer] = digest(layer, stage, digest(dim), [(role(o), shape[o]) for o in here])
        else:
            # 재질은 물건의 이름(Random)과 메시의 텍스처 자리도 읽는다. 그림자에는 닿지 않는다
            what = [(role(o), o.get(PANEL), shape[o], coat[o], o.name, values(o.data),
                     owned(o.data)) for o in here]
            out[layer] = digest(layer, stage, digest(light), what)
    return out


def project(world):
    """세계의 점들을 (화면 비율 x, 위에서 잰 비율 y, 카메라 앞 거리)로."""
    s = bpy.context.scene
    seen = [world_to_camera_view(s, s.camera, Vector(p)) for p in world]
    return np.array([(v.x, 1 - v.y, v.z) for v in seen])


def panel_rows():
    """판마다 네 모서리와, 앞면이 카메라를 보는 판의 이름들."""
    rows, facing = {}, []
    size = np.array(state["cfg"]["size"])
    eye = bpy.context.scene.camera.matrix_world.translation
    for name, p in state["panels"].items():
        if hidden(p["root"]):
            continue
        m = p["root"].matrix_world
        quad, outer = (project([m @ c for c in p[k]]) for k in ("quad", "outer"))
        rows[name] = {"quad": (quad[:, :2] * size).round(3).tolist(),
                      "outer": (outer[:, :2] * size).round(3).tolist(),
                      "depth": outer[:, 2].round(5).tolist(), "radius": round(p["radius"], 6)}
        normal = m.to_3x3() @ Vector((0, -1, 0))
        if normal.dot(eye - m @ p["quad"][0]) > 0:
            facing.append(name)
    return rows, facing


def corners_of(objects):
    graph = bpy.context.evaluated_depsgraph_get()
    ready = [o.evaluated_get(graph) for o in objects]
    return [o.matrix_world @ Vector(c) for o in ready for c in o.bound_box]


def render_rect(layer):
    """그릴 네모(0~1, 왼위 원점). 빈 곳을 건너뛰어 빨라진다."""
    here = [o for o in solids() if present(layer, o)]
    if layer == "shadow":
        # 빛이 왼쪽 위 앞에서 오므로 그림자는 오른쪽 뒤로 길다
        at = np.array(corners_of([o for o in here if role(o) != "floor"]))
        (x0, y0, _), (x1, y1, top) = at.min(0), at.max(0)
        z = next(o for o in here if role(o) == "floor").matrix_world.translation.z
        far = max(1.5, top - z)
        world = [(x, y, z) for x in (x0 - .6 * far, x1 + 1.1 * far)
                 for y in (y0 - 1.2 * far, y1 + 2.2 * far)]
        pad = 0
    else:
        world = corners_of([o for o in here if in_view(layer, o)])
        pad = 1 / 60                          # 가로의 비율. 1440 에서 24 px
    at = project(world)[:, :2]
    w, h = state["cfg"]["size"]
    pads = np.array([pad, pad * w / h])
    low = np.clip(at.min(0) - pads, 0, 1).round(4)
    high = np.clip(at.max(0) + pads, 0, 1).round(4)
    if min(high - low) <= 0:
        return [0.0, 0.0, 1.0, 1.0]           # 모두 화면 밖. 빈 네모는 Blender 가 받지 않는다
    return [float(v) for v in (*low, *high)]


def shoot(path, samples):
    """임시 이름으로 렌더하고 이름을 바꾼다. 끊겨도 반쪽 그림이 남지 않는다."""
    start = time.time()
    part = path.with_name("part-" + path.name)
    scene = bpy.context.scene
    keep, scene.cycles.samples = scene.cycles.samples, samples
    scene.render.filepath = str(part)
    alarm()
    try:
        bpy.ops.render.render(write_still=True)
    finally:
        scene.cycles.samples = keep           # 지문에 드는 값이라 바뀐 채 두면 안 된다
    os.replace(part, path)
    return round(time.time() - start, 2)


def render_layer(layer, rect, scale, samples, path):
    """한 층만 투명 PNG 로. 끝나면 장면을 되돌린다."""
    scene = bpy.context.scene
    r = scene.render
    shadow = "shadow" in layer
    keep = [(o, o.visible_camera, o.is_holdout, o.is_shadow_catcher) for o in solids()]
    shown = [(o, o.hide_render) for o in scene.objects]
    there = {o: present(layer, o) for o in solids()}
    for o in scene.objects:
        if o.type == "LIGHT":
            o.hide_render = hidden(o)
    for o, on in there.items():
        o.hide_render = not on
        # 물건 층에서 판은 뒤로 간 물건을 잘라 내기만 한다
        cut = layer == "hero" and role(o) == "frame"
        o.visible_camera = o.visible_camera and (in_view(layer, o) or cut)
        o.is_holdout = o.is_holdout or cut
        if role(o) != "hero":
            o.is_shadow_catcher = shadow and in_view(layer, o)
    if shadow:
        # 뒤쪽 빛을 켜 두면 앞으로 둘째 그림자가 생긴다
        for o in filter(is_rim, scene.objects):
            o.hide_render = True
        bpy.context.view_layer.material_override = state["neutral"]
        scale = scale / 2
    w, h = state["cfg"]["size"]
    r.resolution_x, r.resolution_y = round(w * scale), round(h * scale)
    r.use_border = True
    r.border_min_x, r.border_max_x = rect[0], rect[2]
    r.border_min_y, r.border_max_y = 1 - rect[3], 1 - rect[1]
    try:
        return shoot(path, samples)
    finally:
        bpy.context.view_layer.material_override = None
        r.use_border = False
        r.resolution_x, r.resolution_y = w, h
        for o, camera, holdout, catcher in keep:
            o.visible_camera, o.is_holdout, o.is_shadow_catcher = camera, holdout, catcher
        for o, off in shown:
            o.hide_render = off


# ---- 기준 그림과 견줄 정면 그림 ----

def render_matches(folder):
    """match 를 붙인 물건만 정면에서 화면 가득. build 직후, pose 를 부르기 전의 자세다."""
    scene = bpy.context.scene
    r = scene.render
    base = scene.camera
    keep = [(o, o.hide_render) for o in scene.objects]
    data = bpy.data.cameras.new("front")
    data.type = "ORTHO"
    data.clip_end = 400
    front = link(data, "front")
    front.rotation_euler = (math.pi / 2, 0, 0)
    scene.camera = front
    out = []
    folder.mkdir(parents=True, exist_ok=True)
    for i, m in enumerate(state["matches"]):
        mine = [o for o in family(m["object"]) if o.type in SOLID]
        for o in solids():
            o.hide_render = o not in mine
        at = np.vstack([points(o) for o in mine])
        low, high = at.min(0), at.max(0)
        w, h = (high - low)[[0, 2]]
        data.ortho_scale = max(w, h) * 1.1
        front.location = ((low[0] + high[0]) / 2, low[1] - 50, (low[2] + high[2]) / 2)
        r.resolution_x, r.resolution_y = (max(64, round(640 * v / max(w, h))) for v in (w, h))
        path = folder / f"match-{i:02d}.png"
        shoot(path, 16)
        out.append({**{k: v for k, v in m.items() if k != "object"}, "png": str(path)})
    scene.camera = base
    bpy.data.objects.remove(front)
    r.resolution_x, r.resolution_y = state["cfg"]["size"]
    for o, off in keep:
        o.hide_render = off
    return out


# ---- 작업 ----

def survey(pose, shots):
    """모든 시각의 자세를 잡아 층마다 지문과 그릴 네모를 낸다."""
    rows, files = {}, {}

    def look(shot):
        pose(shot["t"])
        panels, facing = panel_rows()
        # 물건이나 판이 하나도 없는 층은 만들지 않는다
        kinds = {role(o) for o in solids() if not hidden(o)}
        layers = ["hero"] if "hero" in kinds else []
        layers += [f"panel.{n}" for n in panels]
        layers += ["shadow"] if kinds & {"hero", "frame"} else []
        layers += [f"screenshadow.{n}" for n in facing if "hero" in kinds]
        return fingerprints(layers, shot["scale"], shot["samples"]), panels

    for i, shot in enumerate(shots, 1):
        prints, panels = look(shot)
        rows[shot["id"]] = {"layers": prints, "panels": panels}
        for layer, key in prints.items():
            if key not in files:
                files[key] = {"layer": layer, "rect": render_rect(layer), "secs": None}
        print(f"EMG-SCAN {i}/{len(shots)}", flush=True)
    # 앞 호출에 기대는 pose 는 고친 장만 다시 그릴 때 다른 그림을 낸다. 차례를 뒤섞어 다시 잡아 본다
    pose(state["cfg"]["length"])
    n = len(shots)
    for i in sorted({0, n // 4, n // 2, 3 * n // 4, n - 1}, key=lambda i: (i % 2, i)):
        if look(shots[i])[0] != rows[shots[i]["id"]]["layers"]:
            raise Stop(2, f"scene.py: pose 가 앞 호출에 기댐({shots[i]['t']:g}초의 자세가 부를 때마다 "
                          "다름). t 만 보고 값을 그대로 놓을 것. 난수는 seed 를 고정할 것")
    return rows, files


def choose(shots, rows, files, cache, mode):
    """그릴 것을 [(장, [지문, ...])] 으로. sample 은 층 종류마다 가장 큰 것 하나."""
    todo, taken = [], set()
    for shot in shots:
        keys = []
        for key in rows[shot["id"]]["layers"].values():
            if key not in taken and not (cache / f"{key}.png").exists():
                taken.add(key)
                keys.append(key)
        todo.append((shot, keys))
    if mode == "none":
        return []
    if mode == "sample":
        best = {}
        for shot, keys in todo:
            for key in keys:
                x0, y0, x1, y1 = files[key]["rect"]
                rank = (shot["scale"] ** 2 * shot["samples"], -(x1 - x0) * (y1 - y0))
                kind = files[key]["layer"].partition(".")[0]
                if kind not in best or rank < best[kind][0]:
                    best[kind] = (rank, shot, key)
        todo = [(shot, [key]) for _, shot, key in best.values()]
    return [(shot, keys) for shot, keys in todo if keys]


def render_all(pose, todo, files, cache):
    total, done = {}, {}
    for _, keys in todo:
        for key in keys:
            total[files[key]["layer"]] = total.get(files[key]["layer"], 0) + 1
    for shot, keys in todo:
        pose(shot["t"])
        for key in keys:
            row = files[key]
            layer = row["layer"]
            row["secs"] = render_layer(layer, row["rect"], shot["scale"], shot["samples"],
                                       cache / f"{key}.png")
            done[layer] = done.get(layer, 0) + 1
            print(f"EMG {layer} {done[layer]}/{total[layer]} {row['secs']}", flush=True)


def run(job, result, save):
    state["cfg"] = job["config"]
    scene = pathlib.Path(job["scene"]).resolve()
    state["root"] = scene.parent
    code = pathlib.Path(__file__).read_bytes().replace(b"\r\n", b"\n")
    state["maker"] = [bpy.app.version_string, state["cfg"]["size"],
                      hashlib.sha256(code).hexdigest()]
    alarm()
    set_stage()
    pose = open_scene(scene)
    if job.get("match"):
        result["match"] = render_matches(pathlib.Path(job["match"]).resolve())
    result["shots"], result["files"] = survey(pose, job["shots"])
    save()
    cache = pathlib.Path(job["cache"]).resolve()
    cache.mkdir(parents=True, exist_ok=True)
    todo = choose(job["shots"], result["shots"], result["files"], cache, job["render"])
    render_all(pose, todo, result["files"], cache)
    save()


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    work, lock = sys.argv[sys.argv.index("--") + 1:]
    if not hold(lock):
        print("EMG-BUSY", flush=True)
        sys.exit(1)
    job = json.loads(pathlib.Path(work).read_text("utf-8"))
    target = pathlib.Path(job["result"]).resolve()
    state["stall"] = job["stall"], open(target.with_name("stall.md"), "w")
    result = {"blender": bpy.app.version_string.split()[0], "shots": {}, "files": {}, "match": [],
              "error": None}

    def save():
        part = target.with_name("part-" + target.name)
        part.write_text(json.dumps(result, ensure_ascii=False), "utf-8")
        os.replace(part, target)

    try:
        run(job, result, save)
    except Exception as e:
        if not isinstance(e, Stop):
            traceback.print_exc()
            e = Stop(1, f"Blender 층의 실패. {type(e).__name__}: {e}")
        result["error"] = {"code": e.code, "message": e.message}
        save()
        print(e.message, flush=True)
        sys.exit(e.code)
    finally:
        faulthandler.cancel_dump_traceback_later()


if __name__ == "__main__":
    # 장면이 emg_blend 를 import 하므로 모듈을 하나로 맞춘다
    import emg_blend
    emg_blend.main()
