# SPDX-License-Identifier: GPL-3.0-or-later
"""쏟아져 쌓이는 물건(원두, 동전, 공). 강체 계산을 한 번 해서 파일로 남기고, 다음부터는 읽는다.

p = pour.Pour(item, 120, start=(0, 0, 1.1), solids=[cup, table], into=cup, over=1.6, seconds=SECONDS)   build 안에서
p.show(t)                                                                                              pose 안에서
item 은 알갱이 하나로 쓸 물체다. 화면에는 그 복사본만 나온다. solids 는 움직이지 않는 물체여야 한다.
seconds 는 계산할 길이다. 장면의 길이(SECONDS)를 준다.
"""

import hashlib
import json
import math
import os
import random

import bpy
from mathutils import Matrix, Quaternion, Vector
from mathutils.geometry import convex_hull_2d

ALL = []  # check 가 밖으로 나간 개수를 본다. 읽는 이름 name, items, lost, allow 는 바꾸지 않는다
CACHE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "out", "cache")


def points(o, place=None):
    """물체 모양의 점과 면. place 는 점을 옮길 행렬이고, 주지 않으면 월드 자리로."""
    e = o.evaluated_get(bpy.context.evaluated_depsgraph_get())
    me, place = e.to_mesh(), place or e.matrix_world
    pts, faces = [place @ v.co for v in me.vertices], [tuple(p.vertices) for p in me.polygons]
    e.to_mesh_clear()
    return pts, faces


def outline(pts, count=48):
    """사방 count 방향으로 가장 먼 점만. 부딪힘 계산은 이 점들의 볼록한 겉모양이면 충분하고 훨씬 빠르다."""
    keep = set()
    for i in range(count):
        z, a = 1 - (2 * i + 1) / count, i * 2.399963
        d = Vector((math.sqrt(1 - z * z) * math.cos(a), math.sqrt(1 - z * z) * math.sin(a), z))
        keep.add(max(range(len(pts)), key=lambda k: pts[k].dot(d)))
    return [pts[k] for k in sorted(keep)]


def section(shape, z):
    """높이 z 의 가로 단면을 감싼 볼록한 선의 점 (x, y) 목록. 단면에 넓이가 없으면(평평한 판) 위에서 본 모양."""
    pts, faces = shape
    sides = {tuple(sorted(e)) for f in faces for e in zip(f, f[1:] + f[:1])}
    cut = [pts[a].lerp(pts[b], (z - pts[a].z) / (pts[b].z - pts[a].z)).to_2d() for a, b in sides if (pts[a].z < z) != (pts[b].z < z)]
    for flat in (cut, [p.to_2d() for p in pts]):
        ring = [flat[i] for i in convex_hull_2d(flat)] if flat else []
        if abs(sum(a.cross(b) for a, b in zip(ring, ring[1:] + ring[:1]))) > 1e-9:
            break
    return ring


def within(ring, p):
    """볼록한 선 안에 있는지."""
    turns = [(b - a).cross(p.to_2d() - a) for a, b in zip(ring, ring[1:] + ring[:1])]
    return min(turns) >= 0 or max(turns) <= 0


def lanes(count, size, spread, rng):
    """알갱이가 서로 겹치지 않게 세로 줄에 놓는다. (x, y, 줄 위 높이) 목록."""
    out, s = [], 0.0
    for _ in range(count):
        while True:
            a, d = rng.uniform(0, 2 * math.pi), spread * math.sqrt(rng.random())
            p = Vector((d * math.cos(a), d * math.sin(a), s))
            if all((p - q).length > size * 1.05 for q in out[-60:]):
                break
            s += size * 0.04
        out.append(p)
    return out


class Pour:
    """start 에서 over 초 동안 count 개가 흘러나와 solids 위에 쌓인다. after 는 흘러나오기 시작하는 시각이고 음수면 미리 쌓인다."""

    def __init__(self, item, count, start, solids, into, *, seconds, spread=0.05, over=1.5, after=0.0, seed=1, friction=0.5, bounce=0.1, allow=0, name="pour"):
        self.name, self.allow, self.into, self.seconds = name, allow, into, seconds
        self.fps = bpy.context.scene.render.fps
        self.pre = math.ceil(max(0.0, -after) * self.fps)
        self.friction, self.bounce = friction, bounce
        bpy.context.view_layer.update()
        self.size = max(item.dimensions)
        line = lanes(count, self.size, spread, random.Random(seed))
        self.speed = max(line[-1].z / over, 0.05)
        self.leave = [after + p.z / self.speed for p in line]
        self.spots = [Vector(start) + Vector((p.x, p.y, 0)) for p in line]
        self.steps = self.pre + math.ceil(seconds * self.fps) + 1
        self.scale = item.matrix_world.to_scale()
        shapes = [points(item, Matrix.Diagonal(self.scale).to_4x4()), *(points(o) for o in solids)]
        self.way = self.load(shapes, [count, list(start), spread, over, after, seed, friction, bounce, self.steps, self.fps], seed)
        self.items = [self.copy(item, i) for i in range(count)]
        item.hide_render = True
        self.lost = self.count_lost()
        ALL.append(self)

    def copy(self, item, i):
        """계산한 자리가 곧 월드 자리가 되게 item 의 부모, 자리, 방향을 떼고 크기만 남긴다."""
        o = item.copy()
        o.parent, o.scale = None, self.scale
        o.name, o.rotation_mode = f"{self.name}{i:03d}", "QUATERNION"
        bpy.context.scene.collection.objects.link(o)
        return o

    # ---- 저장과 계산 ----

    def load(self, shapes, facts, seed):
        """모양과 인자가 같으면 저장한 결과를 읽고, 아니면 계산해서 저장한다."""
        text = json.dumps([facts, [[[round(x, 5) for x in p] for p in pts] for pts, _ in shapes]])
        with open(os.path.abspath(__file__), "rb") as f:
            key = hashlib.sha256(text.encode() + f.read()).hexdigest()[:16]
        path = os.path.join(CACHE, f"pour-{key}.json")
        if not os.path.exists(path):
            way = self.solve(shapes, random.Random(seed + 1))
            os.makedirs(CACHE, exist_ok=True)
            with open(path + ".part", "w", encoding="utf-8") as f:
                json.dump(way, f)
            os.replace(path + ".part", path)
        with open(path, encoding="utf-8") as f:
            return json.load(f)

    def solve(self, shapes, rng):
        """작은 물건은 계산이 거칠어 알갱이를 0.3 m 로 키워서 계산하고 되돌린다."""
        sc, k = bpy.context.scene, 0.3 / self.size
        old = sc.gravity.copy(), sc.frame_current
        bpy.ops.rigidbody.world_add()
        w = sc.rigidbody_world
        w.substeps_per_frame, w.solver_iterations = 12, 20
        w.point_cache.frame_start, w.point_cache.frame_end = 1, self.steps + 1
        sc.gravity = (0, 0, -9.81 * k)
        walls = [self.body(pts, faces, k, "PASSIVE", "MESH") for pts, faces in shapes[1:]]
        mid = sum(shapes[0][0], Vector()) / len(shapes[0][0])
        hull = outline([p - mid for p in shapes[0][0]])
        balls = [self.body(hull, [], k, "ACTIVE", "CONVEX_HULL") for _ in self.spots]
        for i, o in enumerate(balls):
            self.release(o, i, k, rng)
        way = [self.record(balls, f + 1, k, mid) for f in range(self.steps)]
        bpy.ops.rigidbody.world_remove()
        for o in walls + balls:
            bpy.data.meshes.remove(o.data)
        sc.gravity = old[0]
        sc.frame_set(old[1])
        return way

    def body(self, pts, faces, k, kind, shape):
        me = bpy.data.meshes.new("body")
        me.from_pydata([p * k for p in pts], [], faces)
        o = bpy.data.objects.new("body", me)
        bpy.context.scene.collection.objects.link(o)
        bpy.context.view_layer.objects.active = o
        bpy.ops.rigidbody.object_add(type=kind)
        b = o.rigid_body
        b.collision_shape, b.friction, b.restitution = shape, self.friction, self.bounce
        b.use_margin, b.collision_margin = True, 0.004
        b.linear_damping, b.angular_damping = 0.05, 0.25
        return o

    def release(self, o, i, k, rng):
        """나올 때까지는 같은 빠르기로 내려오게 묶어 두고, 나오는 순간 놓는다.

        자리는 장마다 적는다. 처음과 끝만 적으면 사이가 부드럽게 휘어, 알갱이끼리 겹친 채 놓인다.
        """
        o.rotation_mode = "QUATERNION"
        o.rotation_quaternion = Quaternion((rng.gauss(0, 1), rng.gauss(0, 1), rng.gauss(0, 1)), rng.uniform(0, 6.28))
        free = 1 + max(1, self.pre + round(self.leave[i] * self.fps))
        for f in range(1, free + 1):
            o.location = (self.spots[i] + Vector((0, 0, self.speed * (free - f) / self.fps))) * k
            o.keyframe_insert("location", frame=f)
        for f, held in ((1, True), (free, False)):
            o.rigid_body.kinematic = held
            o.rigid_body.keyframe_insert("kinematic", frame=f)

    def record(self, balls, f, k, mid):
        sc = bpy.context.scene
        sc.frame_set(f)
        out = []
        for o in balls:
            m = o.evaluated_get(bpy.context.evaluated_depsgraph_get()).matrix_world
            q = m.to_quaternion()
            p = m.translation / k - q @ mid
            out.append([round(x, 5) for x in (*p, *q)])
        return out

    # ---- 보이기 ----

    def at(self, i, t):
        """알갱이 i 의 t 초 자리와 방향. 장 사이 시각은 앞뒤를 섞는다."""
        if t > self.seconds + 1.001 / self.fps:
            raise ValueError(f"{self.name} 은 {self.seconds}초까지만 계산함. {t:.2f}초를 보이려면 pour.Pour 의 seconds 를 장면 길이로 늘림")
        x = min(max(self.pre + t * self.fps, 0.0), self.steps - 1.0)
        a, b, k = self.way[int(x)][i], self.way[min(int(x) + 1, self.steps - 1)][i], x % 1
        return Vector(a[:3]).lerp(Vector(b[:3]), k), Quaternion(a[3:]).slerp(Quaternion(b[3:]), k)

    def show(self, t):
        """나오기 전 알갱이는 나올 자리에 숨겨 둔다. 먼 곳에 숨기면 번짐이 줄무늬로 남는다."""
        for i, o in enumerate(self.items):
            o.hide_render = t < self.leave[i]
            o.location, o.rotation_quaternion = self.at(i, max(t, min(self.leave[i], self.seconds)))

    def count_lost(self):
        """마지막에 into 밖에 있는 개수. 아직 나오지 않은 것과, 입구 위에서 떨어지는 중이거나 수북이 쌓인 것은 세지 않는다."""
        shape = points(self.into)
        low, high = (f(p.z for p in shape[0]) for f in (min, max))
        edge, rings, lost = 0.02 * (high - low), {}, 0  # 맨 위와 맨 아래는 모서리가 둥글어 조금 안쪽의 단면을 본다
        for i, wait in enumerate(self.leave):
            p = self.at(i, self.seconds)[0]
            z = round(min(max(p.z, low + edge), high - edge), 3)
            if wait > self.seconds:
                continue
            rings[z] = rings.get(z) or section(shape, z)
            lost += p.z < low or not within(rings[z], p)
        return lost
