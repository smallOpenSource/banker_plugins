# SPDX-License-Identifier: GPL-3.0-or-later
"""그림으로 놓치기 쉬운 흠을 수치로 찾는다: 겹친 면, 파고듦, 닿지 않는 팔, 튀는 움직임, 화면 밖, 볼 것이 없는 짝.

장면 파일이 줄 수 있는 것
- HERO: 늘 화면 안에 있어야 하는 물체 목록. 비어 있으면 그것도 흠. SOLID 에 없는 물체에 파고든 것도 본다(Strays)
- SOLID: [(움직이는 물체, 막는 물체, 허용 깊이 m)] 파고들면 안 되는 짝. 딸린 물체까지 보고, 숨긴 물체는 보지 않는다
- JUMP: 한 장 사이에 움직여도 되는 거리(화면 높이에 견준 비율, 기본 0.12).
  앞뒤 장은 거의 멈춰 있는데 한 장만 이 값의 1/4 넘게 움직여도 튐으로 본다(팔꿈치가 뒤집힐 때)
"""

import json
import math
import sys
from collections import defaultdict
from itertools import combinations

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import intersect_ray_tri

FACE_MIN = 2e-5  # 이보다 작은 면(m^2)은 보지 않는다
GAP = 4e-4  # 두 면이 이보다 가까우면 같은 자리로 본다
SINK = 0.006, 0.05  # 적지 않은 짝은 이 깊이(m)와 주인공의 가장 얇은 쪽의 이 비율 가운데 큰 값까지 둔다
STILL = 1e-3  # 원점이 이보다 덜 옮겼으면(m) 그 물체에 붙은 부품으로 본다
THIN = 1e-3  # 겹친 자리의 넓이를 긴 쪽으로 나눈 값(m)이 이보다 작으면 스친 것


def facing(o, dg, eye):
    """물체의 면 가운데 카메라를 보는 것. 삼각형마다 (법선, 원점에서의 거리, 세 점). 등진 면(놓인 물건의 밑면)은 보이지 않아 뺀다."""
    e = o.evaluated_get(dg)
    me = e.to_mesh()
    if me is None:
        return
    mw, nm = e.matrix_world, e.matrix_world.to_3x3().inverted_safe().transposed()
    pts, seen = [mw @ v.co for v in me.vertices], {}
    for p in me.polygons:
        n = (nm @ p.normal).normalized()
        if p.area >= FACE_MIN and n.dot(eye - pts[p.vertices[0]]) > 0:
            seen[p.index] = n
    me.calc_loop_triangles()
    for tri in me.loop_triangles:
        n = seen.get(tri.polygon_index)
        if n:
            q = [pts[i] for i in tri.vertices]
            yield n, n.dot(q[0]), q
    e.to_mesh_clear()


def plane_key(n):
    """같은 쪽을 보는 면끼리 묶는 열쇠. 마주 보는 면은 보이지 않으니 따로 묶인다."""
    return tuple(round(x * 200) for x in n)


def cross(a, b, c):
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def flatten(q, flat):
    """평면의 삼각형을 축 하나를 버려 2차원으로. 도는 쪽을 맞춘다."""
    q = [tuple(v[i] for i in range(3) if i != flat) for v in q]
    return q if cross(*q) > 0 else q[::-1]


def overlap(p, q):
    """2차원 삼각형 둘이 겹친 넓이. 스치기만 하면 0."""
    for i in range(3):
        a, b, out = q[i - 1], q[i], []
        for c, d in zip(p[-1:] + p[:-1], p):
            s, e = cross(a, b, c), cross(a, b, d)
            if (s >= 0) != (e >= 0):
                out.append(tuple(c[k] + (d[k] - c[k]) * s / (s - e) for k in (0, 1)))
            if e >= 0:
                out.append(d)
        p = out
        if len(p) < 3:
            return 0.0
    area = sum(cross(p[0], c, d) for c, d in zip(p[1:], p[2:])) / 2
    wide = max(((c[0] - d[0]) ** 2 + (c[1] - d[1]) ** 2) ** 0.5 for c in p for d in p)
    return area if area > THIN * wide else 0.0


def layers(faces):
    """같은 쪽을 보는 (거리, 이름, 삼각형)을 같은 평면끼리 나눈다. 물체가 하나뿐인 평면은 뺀다."""
    faces.sort(key=lambda f: f[0])
    start = 0
    for i in range(1, len(faces) + 1):
        if i == len(faces) or faces[i][0] - faces[i - 1][0] > GAP:
            if len({name for _, name, _ in faces[start:i]}) > 1:
                yield faces[start:i]
            start = i


def neighbors(faces):
    """한 평면에서 상자가 겹치는 다른 물체의 삼각형 짝. 왼쪽부터 훑으며 이미 지나간 것은 버린다."""
    rows = sorted(((min(x), max(x), min(y), max(y), name, q) for _, name, q in faces for x, y in [zip(*q)]), key=lambda r: r[0])
    live = []
    for r in rows:
        live = [s for s in live if s[1] > r[0]]
        for s in live:
            if s[4] != r[4] and s[2] < r[3] and r[2] < s[3]:
                yield tuple(sorted((s[4], r[4]))), s[5], r[5]
        live.append(r)


def same_plane(objs, dg, eye):
    """서로 다른 물체의 면이 같은 쪽을 보며 같은 평면에서 겹친 곳. Cycles 에서 검은 얼룩이 된다."""
    groups, hits = defaultdict(list), defaultdict(float)
    for o in objs:
        for n, d, q in facing(o, dg, eye):
            key = plane_key(n)
            groups[key].append((d, o.name, flatten(q, max(range(3), key=lambda i: abs(key[i])))))
    for faces in groups.values():
        for plane in layers(faces):
            for pair, p, q in neighbors(plane):
                hits[pair] += overlap(p, q)
    return {pair: area for pair, area in hits.items() if area > 1e-4}


def visible_meshes():
    """그려지는 물체. 쏟아지는 알갱이는 서로 닿고 빠르게 떨어지는 것이 옳아 뺀다."""
    pour = sys.modules.get("pour")
    grains = {o.name for p in (pour.ALL if pour else []) for o in p.items}
    return [o for o in bpy.context.scene.objects if o.type in ("MESH", "CURVE") and not o.hide_render and o.name not in grains]


def edges(face):
    return zip(face, face[1:] + face[:1])


def shell(pts, tris):
    """겉면이 닫혔으면 1, 닫혔는데 면이 안쪽을 보면 -1, 열렸으면(종이 한 겹, 배경) 0."""
    spot = [tuple(round(x, 6) for x in p) for p in pts]
    sides = defaultdict(int)
    for tri in tris:
        for a, b in edges([spot[i] for i in tri]):
            sides[min(a, b), max(a, b)] += a != b
    if any(n % 2 for n in sides.values()):
        return 0
    return 1 if sum(pts[a].dot(pts[b].cross(pts[c])) for a, b, c in tris) >= 0 else -1


class Solid:
    """한 장에서 본 물체 하나의 겉모양(월드 자리)."""

    kinds = {}  # 겉면이 닫혔는지는 장마다 바뀌지 않아 한 번만 센다

    def __init__(self, o, dg):
        e = o.evaluated_get(dg)
        me = e.to_mesh()
        me.calc_loop_triangles()
        local, tris = [v.co.copy() for v in me.vertices], [tuple(t.vertices) for t in me.loop_triangles]
        e.to_mesh_clear()
        if o.name not in self.kinds:
            self.kinds[o.name] = shell(local, tris)
        self.closed, flip = self.kinds[o.name] != 0, self.kinds[o.name] < 0
        if flip != (e.matrix_world.determinant() < 0):
            tris = [t[::-1] for t in tris]
        self.pts, self.tris = [e.matrix_world @ p for p in local], tris
        self.tree = BVHTree.FromPolygons(self.pts, tris, all_triangles=True)
        self.low, self.high = (Vector([f((p[i] for p in self.pts), default=e) for i in range(3)]) for f, e in ((min, 1e9), (max, -1e9)))

    def near(self, p):
        return all(self.low[i] <= p[i] <= self.high[i] for i in range(3))

    def depth(self, pts):
        """점들이 겉면 안으로 들어간 깊이(m). 안에 든 점은 가장 가까운 겉면을 등지고 곧장 떨어져 있다.
        비스듬히 떨어진 점은 얇은 물체의 모서리 바깥이라 세지 않는다."""
        most = 0.0
        for p in pts:
            if self.near(p):
                spot, normal, _, far = self.tree.find_nearest(p)
                if far > most and (p - spot).dot(normal) < -0.7 * far:
                    most = far
        return most

    def crossed(self, other):
        """other 와 만나는 삼각형마다, 만난 점 둘의 가운데. 꼭짓점이 모두 바깥인 채 꿰뚫은 자리는 이 점들로 안다."""
        met = defaultdict(list)
        for i, k in self.tree.overlap(other.tree):
            mine, its = [self.pts[n] for n in self.tris[i]], [other.pts[n] for n in other.tris[k]]
            met[i] += [p for x, y in ((mine, its), (its, mine)) for p in pierced(x, y)]
        for spots in met.values():
            for a, b in combinations(spots[:: len(spots) // 24 + 1], 2):
                yield (a + b) / 2


def pierced(tri, wall):
    """삼각형 tri 의 변이 삼각형 wall 을 지나는 점."""
    for a, b in edges(tri):
        p = intersect_ray_tri(*wall, b - a, a)
        if p is not None and (p - a).dot(b - a) <= (b - a).length_squared:
            yield p


def depth(a, b):
    """두 물체가 서로 파고든 깊이(m). a 는 움직이는 쪽이다.

    한쪽의 꼭짓점만 보면 큰 것이 작은 것에 박히거나 막대가 엇갈린 것을 놓친다. 그래서 양쪽에서 재고, 겉면이 만나는 자리의
    점도 잰다. 어느 점이든 상대의 겉면까지의 거리라, 허용 깊이만큼만 겹친 것은 어느 쪽에서 재도 그 깊이를 넘지 않는다.
    a 의 겉면이 열려 있으면 a 의 안이 어디인지 알 수 없어 b 에서 a 를 재지 않는다.
    """
    if any(a.low[i] > b.high[i] or b.low[i] > a.high[i] for i in range(3)):
        return 0.0
    most = max(b.depth(a.pts), b.depth(a.crossed(b)))
    return max(most, a.depth(b.pts), a.depth(b.crossed(a))) if a.closed else most


def family(o):
    """물체와 그 아래 딸린 물체 가운데 그려지는 것."""
    return [x for x in (o, *o.children_recursive) if x.type in ("MESH", "CURVE") and not x.hide_render]


def pair(mover, solid):
    """견줄 두 묶음. 한쪽이 다른 쪽에 딸렸으면(경첩에 묶인 뚜껑, 손에 묶은 펜) 큰 묶음에서 작은 묶음을 뺀다.
    빼지 않으면 뚜껑의 꼭지처럼 박아 만든 부품이 제 몸통과 견주어진다."""
    a, b = family(mover), family(solid)
    if mover in solid.children_recursive:
        return a, [x for x in b if x not in a]
    return [x for x in a if x not in b], b


def top(o):
    """o 가 든 묶음의 맨 위 물체."""
    return top(o.parent) if o.parent else o


def room(o, dg):
    """물체를 감싼 상자의 가장 낮은 점과 가장 높은 점(월드 자리)."""
    e = o.evaluated_get(dg)
    pts = [e.matrix_world @ Vector(c) for c in e.bound_box]
    return [[f(p[i] for p in pts) for i in range(3)] for f in (min, max)]


def meet(a, b):
    return all(a[0][i] <= b[1][i] and b[0][i] <= a[1][i] for i in range(3))


class Strays:
    """SOLID 에 적지 않은 짝 가운데 주인공이 낀 것. 24개쯤의 시각에서 본다.

    서로 옮겨 다니는 물체끼리 파고들면 흠이다. 늘 같은 자리에 붙어 있는 것(몸통에 박은 바퀴, 화분에 심은 줄기)은 일부러 박은
    부품일 수 있어 흠으로 세지 않고 이름만 낸다. 한 묶음(parent)의 부품끼리는 보지 않는다.
    겉면이 열린 물체는 안쪽을 알 수 없어 재지 않는다. 면이 위와 앞을 보는 kit 의 배경만 잰다.
    """

    def __init__(self, shot):
        self.heroes = getattr(shot, "HERO", [])
        self.solid = getattr(shot, "SOLID", [])
        sides = ([[x.name for x in (o, *o.children_recursive)] for o in row[:2]] for row in self.solid)
        self.listed = {frozenset((a, b)) for one, two in sides for a in one for b in two}
        self.near, self.open, self.deep, self.places = {}, {}, {}, []

    def look(self, f, dg):
        objs = visible_meshes()
        rooms, made, done = {o.name: room(o, dg) for o in objs}, {}, set()
        self.places.append({o.name: o.matrix_world.copy() for o in objs})
        for hero in self.heroes:
            parts = [x for x in family(hero) if x.name in rooms]
            if not parts:
                continue
            low, high = ([pick(rooms[x.name][k][i] for x in parts) for i in range(3)] for k, pick in enumerate((min, max)))
            limit = max(SINK[0], SINK[1] * min(b - a for a, b in zip(low, high)))
            for a, b in self.pairs(parts, [o for o in objs if top(o) != top(hero)], rooms, done):
                self.measure(hero, a, b, limit, made, dg, f)

    def pairs(self, parts, others, rooms, done):
        """상자가 겹치는 짝. 주인공끼리의 짝은 한 번만 낸다."""
        for a in parts:
            for b in others:
                key = frozenset((a.name, b.name))
                if key not in self.listed and key not in done and meet(rooms[a.name], rooms[b.name]):
                    done.add(key)
                    yield a, b

    def measure(self, hero, a, b, limit, made, dg, f):
        for o in (a, b):
            made[o.name] = made.get(o.name) or Solid(o, dg)
        what = f"{hero.name} > {b.name}"
        if not made[b.name].closed and not b.name.startswith("backdrop"):
            self.open[what] = True
            return
        self.near[what] = True
        most = depth(made[a.name], made[b.name])
        if most > max(limit, self.deep.get(what, (0,))[0]):
            self.deep[what] = (most, f, a.name, b.name)

    def joined(self, a, b):
        """한쪽의 원점이 다른 쪽에서 볼 때 늘 같은 자리인가. 제자리에서 도는 바퀴도 붙은 것이다."""
        rows = [(p[a], p[b]) for p in self.places if a in p and b in p]
        for one in (rows, [r[::-1] for r in rows]):
            spots = [x.inverted_safe() @ y.translation for x, y in one]
            if max((s - spots[0]).length for s in spots) < STILL:
                return True
        return False

    def tell(self, watch):
        """파고든 것은 흠으로 적고, 무엇을 보았는지는 흠이 아니라 사실이라 따로 낸다."""
        stuck = {}
        for what, (most, f, a, b) in self.deep.items():
            if self.joined(a, b):
                stuck[what] = round(most * 1000, 1)
            else:
                watch.note("파고듦", what + "(SOLID 에 없음)", round(most * 1000, 1), f)
        facts = {"solid": [f"{a.name} > {b.name}" for a, b, _ in self.solid], "near": [*self.near], "stuck": stuck, "open": [*self.open]}
        print("CBV PAIRS " + json.dumps(facts, ensure_ascii=False), flush=True)


def on_screen(parts, cam):
    """물체들의 상자를 합친 화면 범위(x0, x1, y0, y1). 0~1 이 화면 안."""
    pts = [world_to_camera_view(bpy.context.scene, cam, o.matrix_world @ Vector(c)) for o in parts for c in o.bound_box]
    if min(p.z for p in pts) <= 0:
        return None
    return min(p.x for p in pts), max(p.x for p in pts), min(p.y for p in pts), max(p.y for p in pts)


class Watch:
    """장마다 보면서 물체 짝마다 가장 나쁜 값과 그 시각만 남긴다."""

    def __init__(self, shot):
        self.shot, self.worst, self.last, self.moves = shot, {}, {}, {}
        self.jump = getattr(shot, "JUMP", 0.12)
        self.unseen = {}  # 한 번도 그려지지 않은 주인공과 짝. 끝까지 남으면 흠이다

    def note(self, kind, what, value, f):
        if value > self.worst.get((kind, what), (0, 0))[0]:
            self.worst[kind, what] = (value, f)

    def drawn(self, kind, what, *sides):
        """이 장에 모두 그려지는지. 빈 물체이거나 숨긴 채면 볼 것이 없다."""
        seen = all(sides)
        self.unseen[kind, what] = self.unseen.get((kind, what), True) and not seen
        return seen

    def solids(self, f, dg):
        made = {}
        for mover, solid, allow in getattr(self.shot, "SOLID", []):
            what, sides = f"{mover.name} > {solid.name}", pair(mover, solid)
            if not self.drawn("짝 없음", what, *sides):
                continue
            for o in (*sides[0], *sides[1]):
                made[o.name] = made.get(o.name) or Solid(o, dg)
            most = max(depth(made[a.name], made[b.name]) for a in sides[0] for b in sides[1])
            if most > allow:
                self.note("파고듦", what, round(most * 1000, 1), f)

    def heroes(self, f, cam):
        for o in getattr(self.shot, "HERO", []):
            parts = family(o)
            if not self.drawn("주인공 없음", o.name, parts):
                continue
            r = on_screen(parts, cam)
            out = 1.0 if r is None else max(-r[0], r[1] - 1, -r[2], r[3] - 1)
            if out > 0.005:
                self.note("화면 밖", o.name, round(out * 100, 1), f)

    def jumps(self, f, cam, dg):
        """물체 상자의 가운데가 한 장 사이에 옮긴 거리. 점만 변하는 물체(팔)도 잡는다. 가운데가 두 장 모두 화면 밖이면 0."""
        r, now = bpy.context.scene.render, {}
        for o in visible_meshes():
            box = o.evaluated_get(dg).bound_box
            p = world_to_camera_view(bpy.context.scene, cam, o.matrix_world @ (sum((Vector(c) for c in box), Vector()) / 8))
            now[o.name] = (p.x * r.resolution_x / r.resolution_y, p.y, 0 <= p.x <= 1 and 0 <= p.y <= 1)
            self.pace(o.name, now[o.name], p.z > 0, f)
        self.last = now

    def pace(self, name, here, front, f):
        """이번 장의 거리와 앞 두 장의 거리를 견준다."""
        old = self.last.get(name)
        if not old or not front:
            self.moves[name] = (0.0, 0.0)
            return
        far = ((here[0] - old[0]) ** 2 + (here[1] - old[1]) ** 2) ** 0.5 if old[2] or here[2] else 0.0
        before, last = self.moves.get(name, (0.0, 0.0))
        if far > self.jump:
            self.note("튐", name, round(far * 100, 1), f)
        if last > self.jump / 4 and last > 4 * max(before, far):
            self.note("튐", name, round(last * 100, 1), f - 1)
        self.moves[name] = (last, far)


def reach(watch, f):
    """사람의 팔다리가 닿지 못한 거리. 영상 폴더의 people.py 가 주는 ALL, name, over 만 읽는다."""
    people = sys.modules.get("people")
    for p in people.ALL if people else []:
        for part, over in p.over.items():
            if over > 0.004:
                watch.note("닿지 않음", f"{p.name} {part}", round(over * 1000, 1), f)


def spill(watch, f):
    """쏟은 물건 가운데 그릇 밖으로 나간 개수. 영상 폴더의 pour.py 가 주는 ALL, name, items, lost, allow 만 읽는다."""
    pour = sys.modules.get("pour")
    for p in pour.ALL if pour else []:
        if p.lost > p.allow:
            watch.note("밖으로 나감", p.name, p.lost, f)


class Lens:
    """카메라가 처음 장에서 가장 많이 달라진 만큼: 돈 각도, 옮긴 거리(m), 배율. 흠이 아니라 사실이라 따로 낸다."""

    def __init__(self):
        self.first, self.turn, self.shift, self.wide = None, 0.0, 0.0, []

    def look(self, cam, dg):
        spot, way, _ = cam.matrix_world.decompose()
        self.first = self.first or (spot, way)
        by = self.first[1].rotation_difference(way)  # by.angle 은 0 가까이에서 어림이 커 멈춘 카메라도 0.1도로 나올 수 있다
        self.turn = max(self.turn, math.degrees(2 * math.atan2(math.hypot(by.x, by.y, by.z), abs(by.w))))
        self.shift = max(self.shift, (spot - self.first[0]).length)
        self.wide.append(cam.calc_matrix_camera(dg, x=16, y=9)[0][0])

    def tell(self):
        """실행기의 줄(CBV CHECK)은 흠으로 세어지므로 여기서 바로 찍는다."""
        facts = {"turn": round(self.turn, 1), "shift": round(self.shift, 3), "zoom": round(max(self.wide) / min(self.wide), 2)}
        print("CBV CAMERA " + json.dumps(facts), flush=True)


def run(player, total):
    """모든 장을 훑어 걸린 것만 돌려준다. 겹친 면은 6개 시각에서 본다."""
    watch, lens, stops = Watch(player.shot), Lens(), {round(i * (total - 1) / 5) for i in range(6)}
    strays, step = Strays(player.shot), total // 24 + 1
    if not getattr(player.shot, "HERO", []):
        watch.note("주인공 없음", "HERO", 1, 0)
    for f in range(total):
        player.show(f)
        dg, cam = bpy.context.evaluated_depsgraph_get(), bpy.context.scene.camera
        watch.solids(f, dg)
        if f % step == 0 or f == total - 1:
            strays.look(f, dg)
        lens.look(cam, dg)
        watch.heroes(f, cam)
        watch.jumps(f, cam, dg)
        reach(watch, f)
        if f in stops:
            for (a, b), area in same_plane(visible_meshes(), dg, cam.matrix_world.translation).items():
                watch.note("겹친 면", f"{a} = {b}", round(area * 1e4, 1), f)
    lens.tell()
    strays.tell(watch)
    spill(watch, total - 1)
    for (kind, what), never in watch.unseen.items():
        if never:
            watch.note(kind, what, 1, 0)
    unit = {"밖으로 나감": "개", "파고듦": "mm", "닿지 않음": "mm", "화면 밖": "%", "튐": "%", "겹친 면": "cm2", "주인공 없음": "", "짝 없음": ""}
    return [dict(kind=k, what=w, value=v, unit=unit[k], at=round(f / player.fps, 2)) for (k, w), (v, f) in sorted(watch.worst.items())]
