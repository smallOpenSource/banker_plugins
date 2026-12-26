# SPDX-License-Identifier: GPL-3.0-or-later
"""부품 함수: 색과 재질, 모양, 빛, 카메라, 시간. 길이는 m, 앞은 -y, 위는 +z.

모든 모양 함수는 물체를 돌려주고 loc, rot, parent, name 을 받는다.
"""

import math

import bmesh
import bpy
from mathutils import Matrix, Vector

# ---- 색과 재질 ----


def rgb(h):
    """#rrggbb 를 블렌더가 쓰는 선형 색으로 바꾼다."""
    c = [int(h[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)


def _shader(m):
    if bpy.app.version < (5,):
        m.use_nodes = True
    return next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")


def mat(name, color, rough=0.6, metal=0.0, glow=0.0):
    """불투명 재질. glow 는 스스로 빛나는 세기."""
    m = bpy.data.materials.new(name)
    b = _shader(m)
    b.inputs["Base Color"].default_value = (*rgb(color), 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if glow:
        b.inputs["Emission Color"].default_value = (*rgb(color), 1)
        b.inputs["Emission Strength"].default_value = glow
    return m


def clear(name, color="#eef7f5", edge=0.5):
    """얇은 투명판(유리, 비닐). 빛을 꺾지 않아 빠르고, 비스듬한 가장자리만 희게 보인다."""
    m = bpy.data.materials.new(name)
    body = _shader(m)
    body.inputs["Base Color"].default_value = (*rgb(color), 1)
    body.inputs["Roughness"].default_value = 0.4
    nt = m.node_tree
    out = next(n for n in nt.nodes if n.type == "OUTPUT_MATERIAL")
    mix, tr = nt.nodes.new("ShaderNodeMixShader"), nt.nodes.new("ShaderNodeBsdfTransparent")
    tr.inputs[0].default_value = (*rgb(color), 1)
    facing, scale = nt.nodes.new("ShaderNodeLayerWeight"), nt.nodes.new("ShaderNodeMath")
    facing.inputs[0].default_value = 0.25
    scale.operation = "MULTIPLY_ADD"
    scale.inputs[1].default_value, scale.inputs[2].default_value = edge, 0.04
    nt.links.new(facing.outputs["Facing"], scale.inputs[0])
    nt.links.new(scale.outputs[0], mix.inputs[0])
    nt.links.new(tr.outputs[0], mix.inputs[1])
    nt.links.new(body.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], out.inputs[0])
    return m


def mist(name, color="#ffffff", amount=0.6):
    """김, 연기. 가장자리로 갈수록 사라지는 빛나는 막. tube 에 씌우고 양 끝의 굵기를 0 에 가깝게 줄인다."""
    m = bpy.data.materials.new(name)
    _shader(m)
    nt = m.node_tree
    out = next(n for n in nt.nodes if n.type == "OUTPUT_MATERIAL")
    mix, tr, glow, facing = (nt.nodes.new("ShaderNode" + k) for k in ("MixShader", "BsdfTransparent", "Emission", "LayerWeight"))
    front, soft, thin = (nt.nodes.new("ShaderNodeMath") for _ in range(3))
    front.operation, soft.operation, thin.operation = "SUBTRACT", "POWER", "MULTIPLY"
    front.inputs[0].default_value, soft.inputs[1].default_value = 1.0, 4.0
    thin.inputs[1].default_value = amount / 2  # 관은 앞뒤 두 겹
    glow.inputs[0].default_value = (*rgb(color), 1)
    chain = [facing.outputs["Facing"], front.inputs[1], front.outputs[0], soft.inputs[0], soft.outputs[0], thin.inputs[0], thin.outputs[0], mix.inputs[0]]
    for out_of, into in zip(chain[::2], chain[1::2]):
        nt.links.new(out_of, into)
    nt.links.new(tr.outputs[0], mix.inputs[1])
    nt.links.new(glow.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], out.inputs[0])
    return m


# ---- 모양 ----


def put(data, m=None, loc=(0, 0, 0), rot=(0, 0, 0), parent=None, name="part"):
    o = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(o)
    o.location, o.rotation_euler, o.parent = loc, rot, parent
    if m is not None and data is not None:
        data.materials.append(m)
    return o


def empty(**kw):
    """보이지 않는 관절. 여러 물체를 parent 로 묶어 함께 움직인다."""
    return put(None, None, **kw)


def mesh(verts, faces, m, smooth=True, **kw):
    me = bpy.data.meshes.new(kw.get("name", "part"))
    me.from_pydata([tuple(v) for v in verts], [], faces)
    me.validate()
    if smooth:
        me.shade_smooth()
    return put(me, m, **kw)


def _bevel(o, width, seg=4):
    if width > 0:
        b = o.modifiers.new("bevel", "BEVEL")
        b.width, b.segments, b.harden_normals = width, seg, True
        b.limit_method, b.angle_limit = "ANGLE", math.radians(40)
    return o


def box(size, m, r=0.02, **kw):
    """모서리를 둥글린 상자. 원점은 가운데."""
    x, y, z = (s / 2 for s in size)
    v = [(a, b, c) for a in (-x, x) for b in (-y, y) for c in (-z, z)]
    f = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    return _bevel(mesh(v, f, m, **kw), min(r, min(x, y, z) * 0.98))


def slab(outline, h, m, r=0.01, **kw):
    """평면 윤곽(x, y 점 목록, 반시계)을 z 로 h 만큼 세운 판. 잎, 별, 간판 따위."""
    bm = bmesh.new()
    base = bm.faces.new([bm.verts.new((x, y, 0)) for x, y in outline])
    top = bmesh.ops.extrude_face_region(bm, geom=[base])["geom"]
    bmesh.ops.translate(bm, vec=(0, 0, h), verts=[g for g in top if isinstance(g, bmesh.types.BMVert)])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(kw.get("name", "slab"))
    bm.to_mesh(me)
    bm.free()
    me.shade_smooth()
    return _bevel(put(me, m, **kw), min(r, h * 0.49))


def fillet(pts, r, n=5):
    """꺾인 선의 모서리를 둥글린다."""
    pts = [Vector(p) for p in pts]
    if r <= 0:
        return pts
    out = [pts[0]]
    for a, b, c in zip(pts, pts[1:], pts[2:]):
        d = min(r, (a - b).length * 0.45, (c - b).length * 0.45)
        p, q = b + (a - b).normalized() * d, b + (c - b).normalized() * d
        out += [p * (1 - t) ** 2 + b * 2 * t * (1 - t) + q * t * t for t in (i / n for i in range(n + 1))]
    return [*out, pts[-1]]


def lathe(prof, m, r=0.02, seg=72, sx=1.0, sy=1.0, closed=False, **kw):
    """(반지름, 높이) 선을 z 축으로 돌린 회전체. 컵, 병, 바퀴. closed 는 고리 모양."""
    pts = list(prof)
    if closed:
        mid = tuple((a + b) / 2 for a, b in zip(pts[0], pts[1]))
        pts = [mid, *pts[1:], pts[0], mid]
    line = fillet(pts, r)
    turn = [(math.cos(2 * math.pi * k / seg), math.sin(2 * math.pi * k / seg)) for k in range(seg)]
    verts = [(p.x * sx * c, p.x * sy * s, p.y) for p in line for c, s in turn]
    rows = range(len(line) - 1)
    faces = [(i * seg + k, i * seg + (k + 1) % seg, (i + 1) * seg + (k + 1) % seg, (i + 1) * seg + k) for i in rows for k in range(seg)]
    o = mesh(verts, faces, m, **kw)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.holes_fill(bm, edges=bm.edges, sides=seg)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(o.data)
    bm.free()
    o.data.shade_smooth()
    o.data.set_sharp_from_angle(angle=math.radians(50))
    return o


def cyl(radius, h, m, top=None, r=0.01, seg=56, **kw):
    """원통이나 원뿔대. 원점은 바닥 가운데."""
    top = radius if top is None else top
    return lathe([(0, 0), (radius, 0), (top, h), (0, h)], m, r=r, seg=seg, **kw)


def torus(ring, thick, m, **kw):
    prof = [(ring + thick * math.cos(a), thick * math.sin(a)) for a in (math.pi * i / 10 for i in range(21))]
    return lathe(prof, m, r=0, **kw)


def ball(size, m, shape=None, nu=48, nv=32, **kw):
    """타원체. size 는 가운데에서 겉면까지의 세 길이(반지름). shape(방향) 이 있으면 방향마다 겉면 위치를 정한다."""
    verts = []
    for i in range(nv + 1):
        e = math.pi * (i / nv - 0.5)
        for k in range(nu):
            a = 2 * math.pi * k / nu
            d = Vector((math.cos(e) * math.cos(a), math.cos(e) * math.sin(a), math.sin(e)))
            verts.append(shape(d) if shape else [d[j] * size[j] for j in range(3)])
    faces = [(i * nu + k, i * nu + (k + 1) % nu, (i + 1) * nu + (k + 1) % nu, (i + 1) * nu + k) for i in range(nv) for k in range(nu)]
    return mesh(verts, faces, m, **kw)


def tube(pts, radii, m, r=0.0, res=6, **kw):
    """점을 잇는 관. radii 는 숫자 하나나 점마다의 목록(이때 r 은 0). 휘는 모양은 set_tube 로 바꾼다."""
    path = fillet(pts, r, 8)
    c = bpy.data.curves.new(kw.get("name", "tube"), "CURVE")
    c.dimensions, c.bevel_depth, c.bevel_resolution, c.use_fill_caps = "3D", 1.0, res, True
    s = c.splines.new("POLY")
    s.points.add(len(path) - 1)
    s.use_smooth = True
    o = put(c, m, **kw)
    set_tube(o, path, radii if hasattr(radii, "__len__") else [radii] * len(path))
    return o


def set_tube(o, pts, radii=None):
    """관의 점(과 굵기)을 바꾼다. pose 안에서 쓴다."""
    for i, (p, q) in enumerate(zip(o.data.splines[0].points, pts)):
        p.co = (*q, 1)
        if radii:
            p.radius = radii[i]


def capsule_line(a, b, ra, rb):
    """양 끝이 둥근 짧은 관의 점과 굵기."""
    a, b = Vector(a), Vector(b)
    u = (b - a).normalized()
    ang = [math.radians(x) for x in (85, 60, 35, 0)]
    pts = [a - u * ra * math.sin(x) for x in ang] + [b + u * rb * math.sin(x) for x in reversed(ang)]
    return pts, [ra * math.cos(x) for x in ang] + [rb * math.cos(x) for x in reversed(ang)]


def capsule(a, b, ra, rb, m, **kw):
    """a 에서 b 까지 양 끝이 둥근 막대. 굵기는 ra 에서 rb 로."""
    pts, radii = capsule_line(a, b, ra, rb)
    return tube(pts, radii, m, **kw)


def backdrop(m, y=3.0, half=20.0, curve=2.5):
    """바닥과 뒷벽이 둥글게 이어지는 배경. 바닥은 z = 0."""
    prof = fillet([(-half, 0), (y, 0), (y, half)], curve, 24)
    verts = [(sx * half * 2, p.x, p.y) for p in prof for sx in (-1, 1)]
    faces = [(2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2) for i in range(len(prof) - 1)]
    return mesh(verts, faces, m, name="backdrop")  # 면은 위와 앞을 본다


# ---- 빛과 카메라 ----


def _aim(o, target):
    o.rotation_mode = "QUATERNION"
    o.rotation_quaternion = (Vector(target) - o.location).to_track_quat("-Z", "Y")


def lamp(loc, target, size, watt, color="#ffffff", name="lamp"):
    d = bpy.data.lights.new(name, "AREA")
    d.shape, d.size, d.energy, d.color = "DISK", size, watt, rgb(color)
    o = put(d, loc=loc, name=name)
    _aim(o, target)
    return o


def sky(color="#dfeaf5", strength=0.85):
    w = bpy.data.worlds.new("sky")
    bpy.context.scene.world = w
    if bpy.app.version < (5,):
        w.use_nodes = True
    bg = next(n for n in w.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs[0].default_value, bg.inputs[1].default_value = (*rgb(color), 1), strength


def studio(center, radius, key="#fff0dc", fill="#fff1de", power=1.0, side=-1):
    """기본 빛. 주인공 무리의 가운데와 반지름(m)만 주면 거리와 세기를 맞춘다. side 는 주광이 오는 쪽."""
    c, r = Vector(center), radius
    lamp(c + Vector((side * 5.0, -5.0, 8.0)) * r, c, 2.4 * r, 560 * r * r * power, key, "key")
    lamp(c + Vector((-side * 4.6, -3.6, 3.0)) * r, c, 3.4 * r, 40 * r * r * power, fill, "fill")
    sky()


class Camera:
    """카메라. at 은 pose 안에서 매 장 부른다."""

    def __init__(self, lens=50.0):
        self.obj = put(bpy.data.cameras.new("camera"), name="camera")
        self.obj.data.lens, self.obj.data.clip_start = lens, 0.02
        bpy.context.scene.camera = self.obj

    def at(self, eye, target, lens=None):
        self.obj.location = eye
        _aim(self.obj, target)
        if lens:
            self.obj.data.lens = lens

    def orbit(self, center, radius, az, el, fill=0.62, lens=None):
        """가운데와 반지름(m)이 화면 짧은 변의 fill 만큼 차는 거리로 물러나, 정면에서 az 도, 위로 el 도 돌아 본다."""
        lens = lens or self.obj.data.lens
        w, h = bpy.context.scene.get("size", (16, 9))
        half = 18.0 / lens * min(w, h) / max(w, h)
        a, e, d = math.radians(az), math.radians(el), radius / (fill * half)
        way = Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e)))
        self.at(Vector(center) + way * d, center, lens)


# ---- 시간 ----


def ease(t, a, b):
    """a 초에 0, b 초에 1. 처음과 끝이 부드럽다."""
    x = min(1.0, max(0.0, (t - a) / (b - a)))
    return x * x * x * (x * (6 * x - 15) + 10)


def mix(a, b, k):
    """숫자나 점을 k(0~1)만큼 섞는다."""
    if hasattr(a, "__len__"):
        return Vector(a).lerp(Vector(b), k)
    return a + (b - a) * k


def along(pts, k):
    """점 목록을 지나는 부드러운 길의 k(0~1) 위치."""
    p = [Vector(pts[0]), *[Vector(q) for q in pts], Vector(pts[-1])]
    x = min(max(k, 0.0), 1.0) * (len(pts) - 1)
    i = min(int(x), len(pts) - 2)
    t, (a, b, c, d) = x - i, p[i : i + 4]
    return 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t**3)


def turn(axis, deg):
    """축(X, Y, Z) 둘레로 deg 도 도는 행렬."""
    return Matrix.Rotation(math.radians(deg), 4, axis)
