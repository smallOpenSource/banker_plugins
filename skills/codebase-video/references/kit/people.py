# SPDX-License-Identifier: GPL-3.0-or-later
"""사람 모형. 키 약 1.6 m, 머리가 큰 장난감 비율. 앞은 -y, 그 사람의 왼손이 +x 쪽이다.

p = Person(top="#5b8fb9")            build 안에서 한 번
p.stand((0, 0, 0), face=20)          pose 안에서 몸부터: 서기나 앉기, 숙이기, 고개
p.hand("R", 점, fwd=(0, -1, 0), palm=(0, 0, -1), curl=0.4)   그다음 손
손을 부르지 않은 팔은 옆에 늘어뜨린다. 자세는 모두 월드 좌표다.
HERO 에는 p.face.head, SOLID 에는 p.hands["R"].root 를 적는다. 눈 깜박임은 p.face.blink(k).
"""

import math

import parts as P
from mathutils import Matrix, Vector

SIDES = {"L": 1, "R": -1}
HIP, CHEST, HEAD = 0.66, 0.50, 0.60  # 바닥에서 골반, 골반에서 어깨, 골반에서 머리 밑
ARM, LEG = (0.255, 0.245), (0.275, 0.268)
PALM = Vector((0, 0.084, -0.017))  # 손목에서 본 손바닥 겉면
ALL = []  # check 가 팔이 닿지 않는 때를 찾으려고 본다. 읽는 이름 name, over 는 바꾸지 않는다


def two_bone(a, b, bones, pole):
    """두 마디(팔, 다리)의 꺾이는 자리와, 닿지 못해 남은 거리."""
    v, reach = b - a, sum(bones)
    d = min(max(v.length, 1e-4), reach * 0.999)
    u = v.normalized()
    x = (bones[0] ** 2 - bones[1] ** 2 + d * d) / (2 * d)
    side = pole - u * pole.dot(u)
    side = side.normalized() if side.length > 1e-5 else u.orthogonal().normalized()
    return a + u * x + side * math.sqrt(max(bones[0] ** 2 - x * x, 0)), max(0.0, v.length - reach)


def bent(a, k, b, n, top=1.0, soft=0.2):
    """a, 꺾이는 자리 k, b 를 잇는 점 n 개. 꺾이는 곳은 둥글다. top 은 어디까지 그릴지."""
    out = []
    for i in range(n):
        u = top * i / (n - 1)
        if abs(u - 0.5) >= soft / 2:
            out.append(a.lerp(k, u * 2) if u < 0.5 else k.lerp(b, u * 2 - 1))
            continue
        s, p, q = (u - 0.5 + soft / 2) / soft, a.lerp(k, 1 - soft), k.lerp(b, soft)
        out.append(p.lerp(k, s).lerp(k.lerp(q, s), s))
    return out


def ramp(a, b, n):
    return [a + (b - a) * i / (n - 1) for i in range(n)]


class Hand:
    """손목이 원점, 손가락은 +y, 손등은 +z, 엄지는 thumb(+1, -1)의 x 쪽."""

    def __init__(self, m, thumb, name):
        self.thumb, self.root = thumb, P.empty(name=name)
        kw = dict(parent=self.root)
        P.ball(None, m, shape=self._palm, nu=32, nv=24, name=name + " palm", **kw)
        zero = [(0, 0.001 * i, 0) for i in range(10)]
        self.fingers = [P.tube(zero, self._round(0.0118, 0.0098), m, name=name + " finger", **kw) for _ in range(4)]
        self.big = P.tube(zero, self._round(0.0142, 0.0112), m, name=name + " thumb", **kw)
        self.curl(0.3)

    @staticmethod
    def _palm(d):
        box = [math.copysign(abs(c) ** 0.62, c) for c in d]
        return Vector((box[0] * 0.040 * (1 + 0.10 * d.y), 0.043 + box[1] * 0.045, box[2] * 0.0175))

    @staticmethod
    def _round(a, b):
        return [a * 0.8, *ramp(a, b, 7), b * 0.75, b * 0.2]

    @staticmethod
    def _chain(base, way, up, bones, angles, tip):
        """마디마다 손바닥 쪽(-up)으로 굽는 손가락."""
        pts, at, a = [base], base, 0.0
        for bone, ang in zip(bones, angles):
            for _ in range(2):
                a += ang / 2
                at = at + (way * math.cos(a) - up * math.sin(a)) * bone / 2
                pts.append(at)
        end = way * math.cos(a) - up * math.sin(a)
        return [base - way * 0.01, *pts, at + end * tip * 0.6, at + end * tip]

    def curl(self, k, thumb=None):
        """0 은 편 손, 1 은 주먹. 엄지는 따로 줄 수 있다."""
        up = Vector((0, 0, 1))
        for i, o in enumerate(self.fingers):
            x = (i - 1.5) * 0.0205 * self.thumb
            size = (1.0, 1.08, 1.03, 0.86)[3 - i]
            way = Vector(((i - 1.5) * 0.07 * self.thumb * (1 - k), 1, 0)).normalized()
            bend = [math.radians(a * k + b) for a, b in ((72, 4), (88, 8), (52, 6))]
            P.set_tube(o, self._chain(Vector((x, 0.080, -0.001)), way, up, [b * size for b in (0.033, 0.025, 0.018)], bend, 0.009))
        t = k if thumb is None else thumb
        way = Vector((self.thumb * (0.72 - 0.75 * t), 0.80, -0.10 - 0.45 * t)).normalized()
        inward = Vector((self.thumb, 0, 0.6)).normalized()
        base = Vector((self.thumb * 0.030, 0.026, -0.006))
        P.set_tube(self.big, self._chain(base, way, inward, (0.034, 0.028, 0.016), [math.radians(a * t + 5) for a in (18, 34, 30)], 0.010))


class Face:
    """머리와 얼굴. 원점은 머리 밑 가운데, 앞은 -y."""

    def __init__(self, root, skin, hair, style, glasses, name):
        self.kw, self.name = dict(parent=root), name
        ink, white = P.mat(name + " ink", "#2b2523", 0.35), P.mat(name + " white", "#ffffff", 0.4)
        blush, lip = P.mat(name + " blush", "#e79a86", 0.8), P.mat(name + " lip", "#a8574b", 0.7)
        self.head = P.ball(None, skin, shape=self.surface, name=name + " head", **self.kw)
        self.lids = []
        for s in (-1, 1):
            eye = self.spot((0.0135, 0.009, 0.0205), ink, s * 22, 0, 0.995, "eye")
            P.ball((0.0045, 0.004, 0.0055), white, loc=(-0.004, -0.0075, 0.008), parent=eye, name=name + " glint")
            self.lids.append(eye)
            self.spot((0.024, 0.005, 0.016), blush, s * 39, -17, 0.985, "cheek")
            self.spot((0.014, 0.024, 0.034), skin, s * 92, -3, 1.03, "ear")
            brow = [self.on(s * (13 + 4.5 * i), 17 + 2.2 * math.sin(i * math.pi / 4), 1.012) for i in range(5)]
            P.tube(brow, [0.003, 0.0048, 0.0052, 0.0045, 0.002], hair, name=name + " brow", **self.kw)
        self.spot((0.016, 0.019, 0.016), skin, 0, -10, 1.03, "nose")
        smile = [self.on(-14 + 28 * i / 8, -31 + 6 * (abs(i - 4) / 4) ** 2, 1.006) for i in range(9)]
        P.tube(smile, [0.0018, *[0.0042] * 7, 0.0018], lip, name=name + " mouth", **self.kw)
        self.hair(hair, style)
        if glasses:
            self.glasses(ink)

    @staticmethod
    def surface(d, k=1.0):
        n = 1 - 0.17 * _soft(-d.z, 0.1, 1.0)
        return Vector((0.150 * d.x * n * k, 0.156 * d.y * n * k, 0.180 * d.z * k + 0.172))

    def on(self, az, el, k=1.0):
        """얼굴 겉면의 점. az 는 정면에서 옆으로, el 은 위로(도)."""
        a, e = math.radians(az), math.radians(el)
        return self.surface(Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e))), k)

    def spot(self, size, m, az, el, k, what):
        return P.ball(size, m, nu=24, nv=16, loc=self.on(az, el, k), rot=(0, 0, math.radians(az)), name=f"{self.name} {what}", **self.kw)

    def hair(self, m, style):
        line, thick, comb = HAIR[style]

        def shell(d):
            el, az = math.degrees(math.asin(max(-1, min(1, d.z)))), math.degrees(math.atan2(d.x, -d.y))
            on = _soft(el - line(az), -2, 6)
            lock = comb * (0.6 * math.sin(math.radians(az * 9 + el * 3)) + 0.4 * math.sin(math.radians(az * 23 - el * 5)))
            k = 0.93 + (0.07 + thick + lock) * on
            if style != "bob" or el > 0 or on == 0:
                return self.surface(d, k)
            side = self.surface(Vector((d.x, d.y, 0)).normalized(), k)  # 옆과 뒤는 아래로 곧게 내려온다
            return Vector((side.x, side.y, 0.172 + 0.215 * d.z * on + 0.18 * d.z * (1 - on)))

        P.ball(None, m, shape=shell, nu=180, nv=110, name=self.name + " hair", **self.kw)
        if style == "tied":
            P.ball((0.07, 0.072, 0.068), m, loc=(0, 0.175, 0.255), name=self.name + " bun", **self.kw)

    def glasses(self, m):
        for s in (-1, 1):
            ring = P.torus(0.040, 0.0034, m, loc=self.on(s * 22, 0, 1.07), name=self.name + " lens", **self.kw)
            ring.rotation_euler = (math.radians(90), 0, math.radians(s * 14))
        P.tube([self.on(a, 4, 1.09) for a in (-8, 0, 8)], 0.003, m, name=self.name + " bridge", **self.kw)

    def blink(self, k):
        """0 은 뜬 눈, 1 은 감은 눈."""
        for e in self.lids:
            e.scale.z = 1 - 0.9 * k


def _soft(x, a, b):
    x = min(1.0, max(0.0, (x - a) / (b - a)))
    return x * x * (3 - 2 * x)


def _short(az):
    a = abs(az)
    return 34 + 5 * math.sin(math.radians(az * 2 + 40)) - 30 * _soft(a, 45, 72) + 8 * _soft(a, 80, 92) - 50 * _soft(a, 98, 128)


def _parted(az):
    a = abs(az)
    return 28 + 10 * math.sin(math.radians(az + 25)) - 46 * _soft(a, 42, 78) - 20 * _soft(a, 95, 140)


def _bob(az):
    a = abs(az)
    return 26 + 8 * math.sin(math.radians(az + 25)) - 74 * _soft(a, 46, 66)


HAIR = {"short": (_short, 0.085, 0.010), "tied": (_parted, 0.055, 0.005), "bob": (_bob, 0.100, 0.006)}


class Limb:
    """팔이나 다리 하나: 천과 맨살 관."""

    N = 22

    def __init__(self, cloth, skin, wide, cover, name):
        zero = [(0, 0, 0.01 * i) for i in range(self.N)]
        self.cover = cover
        self.cloth = P.tube(zero, [wide[0] * k for k in (0.12, 0.60, 0.89)] + ramp(wide[0], wide[1], self.N - 3), cloth, res=8, name=name + " sleeve")
        self.skin = P.tube(zero, [*ramp(wide[2], wide[2] * 0.84, self.N - 2), wide[2] * 0.70, wide[2] * 0.3], skin, res=7, name=name)

    def place(self, a, b, bones, pole):
        k, over = two_bone(a, b, bones, pole)
        end = b if over == 0 else a + (b - a).normalized() * sum(bones)
        line = bent(a, k, end, self.N, self.cover)
        line[:4] = [a - (k - a).normalized() * w for w in (0.062, 0.050, 0.028, 0.0)]  # 어깨 끝은 둥글게
        P.set_tube(self.cloth, line)
        P.set_tube(self.skin, bent(a, k, end, self.N))
        return over


class Person:
    def __init__(
        self,
        name="person",
        skin="#f2c9a9",
        hair="#3b2b24",
        top="#5b8fb9",
        bottom="#46536b",
        shoes="#f4f1ea",
        style="short",
        sleeve=0.93,
        glasses=False,
        apron=None,
    ):
        self.name, self.over = name, {}
        m = {
            k: P.mat(f"{name} {k}", c, r)
            for k, c, r in (("skin", skin, 0.6), ("hair", hair, 0.55), ("top", top, 0.8), ("bottom", bottom, 0.8), ("shoes", shoes, 0.6))
        }
        self.root = P.empty(name=name)
        self.hip = P.empty(parent=self.root, name=name + " hip")
        self.neck = P.empty(parent=self.hip, name=name + " neck")
        self._torso(m, apron)
        self.face = Face(self.neck, m["skin"], m["hair"], style, glasses, name)
        cuff = 0.050 if sleeve > 0.6 else 0.058
        self.arms = {s: Limb(m["top"], m["skin"], (0.064, cuff, 0.033), sleeve, f"{name} arm {s}") for s in SIDES}
        self.legs = {s: Limb(m["bottom"], m["skin"], (0.083, 0.062, 0.040), 0.97, f"{name} leg {s}") for s in SIDES}
        self.hands = {s: Hand(m["skin"], -v, f"{name} hand {s}") for s, v in SIDES.items()}
        self.feet = {s: self._shoe(m["shoes"], s) for s in SIDES}
        ALL.append(self)

    def _torso(self, m, apron):
        body = [
            (0.0, -0.07),
            (0.135, -0.065),
            (0.152, -0.02),
            (0.146, 0.10),
            (0.143, 0.22),
            (0.153, 0.36),
            (0.150, 0.44),
            (0.120, 0.515),
            (0.062, 0.565),
            (0.0, 0.57),
        ]
        kw = dict(parent=self.hip, sx=1.14, sy=0.80)
        P.lathe(body, m["top"], r=0.05, name=self.name + " torso", **kw)
        P.lathe([(0, -0.17), (0.09, -0.165), (0.143, -0.10), (0.143, 0.0), (0, 0.01)], m["bottom"], r=0.05, name=self.name + " hips", **kw)
        P.lathe([(0.056, 0.545), (0.070, 0.548), (0.062, 0.585), (0.050, 0.585)], m["top"], r=0.008, closed=True, parent=self.hip, name=self.name + " collar")
        P.cyl(0.048, 0.12, m["skin"], parent=self.hip, loc=(0, 0, 0.53), name=self.name + " throat")
        if apron:
            self._apron(P.mat(self.name + " apron", apron, 0.85), body)

    def _apron(self, m, body):
        """앞치마: 몸통 앞면을 조금 띄워 덮는 판."""
        rows = [(0.178, -0.25), (0.178, -0.245), (0.176, -0.10), *[(r + 0.012, z) for r, z in body[2:6]], (0.160, 0.395), (0.159, 0.40)]
        verts, cols = [], 17
        for r, z in rows:
            wide = 72 if z < 0.24 else 36
            for i in range(cols):
                a = math.radians(-wide + 2 * wide * i / (cols - 1))
                verts.append((r * 1.14 * math.sin(a), -r * 0.86 * math.cos(a), z))
        faces = [(j * cols + i, j * cols + i + 1, (j + 1) * cols + i + 1, (j + 1) * cols + i) for j in range(len(rows) - 1) for i in range(cols - 1)]
        o = P.mesh(verts, faces, m, parent=self.hip, name=self.name + " apron")
        o.modifiers.new("thick", "SOLIDIFY").thickness = 0.008
        o.modifiers.new("soft", "SUBSURF").render_levels = 1

    def _shoe(self, m, side):
        root = P.empty(name=f"{self.name} foot {side}")

        def shape(d):
            box = [math.copysign(abs(c) ** 0.7, c) for c in d]
            return Vector((box[0] * 0.052, -0.045 + box[1] * 0.115, max(-0.0, 0.036 + box[2] * (0.040 + 0.012 * d.y))))

        P.ball(None, m, shape=shape, parent=root, name=f"{self.name} shoe {side}")
        return root

    # ---- 자세. 몸을 먼저, 손을 나중에 ----

    def _body(self, loc, face, hip, lean, twist):
        self.root.location, self.root.rotation_euler.z = loc, math.radians(face)
        self.hip.location = (0, 0, hip)
        self.hip.rotation_euler = (math.radians(lean), 0, math.radians(twist))
        self.neck.location = (0, -0.008, HEAD)
        self.neck.rotation_euler = (math.radians(-lean * 0.55), 0, 0)
        self.world = Matrix.Translation(loc) @ P.turn("Z", face)
        self.chest = self.world @ Matrix.Translation((0, 0, hip)) @ P.turn("Z", twist) @ P.turn("X", lean)
        self.lean = lean
        for s in SIDES:
            self.hang(s)

    def stand(self, loc=(0, 0, 0), face=0, lean=0, twist=0, sink=0.0):
        """서기. face 는 바라보는 방향(0 이면 -y, 양수면 그 사람 왼쪽으로), lean 은 앞으로 숙임(도)."""
        self._body(loc, face, HIP - sink, lean, twist)
        for s, v in SIDES.items():
            self.foot(s, self.world @ Vector((v * 0.085, 0.01, 0)))

    def sit(self, loc=(0, 0, 0), seat=0.32, face=0, lean=4, twist=0):
        """앉기. seat 는 앉는 면의 높이(0.28~0.36), loc 는 엉덩이 아래 바닥."""
        self._body(loc, face, seat + 0.135, lean, twist)
        for s, v in SIDES.items():
            self.foot(s, self.world @ Vector((v * 0.10, -0.27, 0)))

    def look(self, side=0, up=0, tilt=0):
        """고개. 왼쪽으로 side, 위로 up, 기울임 tilt(도)."""
        self.neck.rotation_euler = [math.radians(a) for a in (-up - self.lean * 0.55, tilt, side)]

    def foot(self, side, at, toe=6):
        v, at = SIDES[side], Vector(at)
        turn = self.world.to_euler().z + math.radians(v * toe)
        self.feet[side].location, self.feet[side].rotation_euler.z = at, turn
        hip = self.chest @ Vector((v * 0.082, 0, -0.06))
        ahead = self.world.to_3x3() @ Vector((v * 0.06, -1, 0.1))
        self.over["foot " + side] = self.legs[side].place(hip, at + Vector((0, 0, 0.062)), LEG, ahead)

    def hand(self, side, at, fwd=(0, -1, 0), palm=(0, 0, -1), curl=0.3, thumb=None, elbow=None, size=0.01):
        """반지름 size 인 물건의 가운데가 at 에 오게 손바닥을 댄다.

        fwd 는 손가락 쪽, palm 은 손바닥이 보는 쪽, elbow 는 팔꿈치가 나갈 쪽.
        palm 이 fwd 와 나란하면(기본값으로 아래를 짚을 때) 손바닥은 아래로 뻗은 손이면 몸 쪽, 위로 뻗은 손이면 앞을 본다.
        """
        v = SIDES[side]
        y = Vector(fwd).normalized()
        z = -self._across(y, Vector(palm).normalized())
        rot = Matrix((y.cross(z), y, z)).transposed()
        wrist = Vector(at) - rot @ (PALM - Vector((0, 0, size)))
        pole = Vector(elbow) if elbow else self.chest.to_3x3() @ Vector((v * 0.55, 0.35, -1))
        shoulder = self.chest @ Vector((v * 0.158, 0.0, CHEST - 0.018))
        self.over["hand " + side] = self.arms[side].place(shoulder, wrist + rot @ Vector((0, 0.022, 0)), ARM, pole)
        h = self.hands[side]
        h.root.rotation_mode, h.root.location, h.root.rotation_quaternion = "QUATERNION", wrist, rot.to_quaternion()
        h.curl(curl, thumb)

    def _across(self, fwd, palm):
        """palm 을 fwd 와 직각이 되게 눕힌다. 둘이 나란하면 정할 수 없어, 앞으로 뻗은 손을 아래나 위로 돌린 자세로 본다."""
        flat, ahead = palm - fwd * palm.dot(fwd), self.world.to_3x3() @ Vector((0, -1, 0))
        if flat.length < 0.02:
            other = -ahead if palm.dot(fwd) > 0 else ahead
            flat = other - fwd * other.dot(fwd)
        if flat.length < 0.02:
            flat = Vector((0, 0, -1)) - fwd * -fwd.z
        return flat.normalized()

    def hang(self, side):
        """팔을 옆에 자연스럽게 늘어뜨린다."""
        v, r = SIDES[side], self.world.to_3x3()
        at = self.chest @ Vector((v * 0.235, 0, CHEST)) + Vector((0, 0, -0.545)) + r @ Vector((0, -0.055, 0))
        self.hand(side, at, fwd=r @ Vector((-v * 0.05, -0.25, -1)), palm=r @ Vector((-v, 0.15, 0)), curl=0.32, elbow=r @ Vector((v * 0.5, 1, 0)))

    def grip(self, side, size=0.01):
        """쥔 물건의 가운데 행렬. o.matrix_basis = p.grip("R") 처럼 쓴다(+y 손가락 쪽, +z 손등 쪽)."""
        h = self.hands[side].root
        return Matrix.LocRotScale(h.location, h.rotation_quaternion, None) @ Matrix.Translation(PALM - Vector((0, 0, size)))
