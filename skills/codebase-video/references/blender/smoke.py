# SPDX-License-Identifier: GPL-3.0-or-later
"""doctor --smoke 가 그리는 작은 장면. kit 의 공개 함수를 모두 불러 이 블렌더 판에서 되는지 본다.

kit 에 함수를 더하면 여기서도 부른다. 빠뜨리면 parts.test.mjs 가 떨어진다.
"""

import math

import parts as P
import people
import pour

SECONDS = 1
HERO, S = [], {}


def steam_line(t):
    return [(0.6 + 0.015 * math.sin(2 * t + i), -0.12, 0.70 + 0.05 * i) for i in range(6)]


def build():
    wood, white = P.mat("wood", "#c99a6b", 0.7), P.mat("white", "#ffffff", 0.5)
    P.backdrop(P.mat("wall", "#dfe6e2", 0.9))
    table = P.box((0.5, 0.4, 0.5), wood, loc=(0.75, 0, 0.25), name="table")
    cup = P.lathe([(0, 0), (0.08, 0), (0.11, 0.16), (0.095, 0.16), (0.07, 0.012), (0, 0.012)], white, r=0.004, loc=(0.75, 0, 0.5), name="cup")
    P.cyl(0.06, 0.18, P.clear("glass"), loc=(0.6, -0.12, 0.5), name="glass")
    S["steam"] = P.tube(steam_line(0), [0.002, 0.02, 0.03, 0.03, 0.02, 0.002], P.mist("steam"), name="steam")
    P.slab([(0, 0), (0.24, 0), (0.12, 0.2)], 0.03, wood, loc=(1.25, 0.1, 0.02), rot=(math.radians(75), 0, 0), name="slab")
    P.torus(0.10, 0.025, white, loc=(1.65, 0, 0.126), rot=(math.radians(90), 0, 0), name="ring")
    P.capsule((1.4, -0.35, 0.06), (1.7, -0.35, 0.06), 0.05, 0.04, wood, name="capsule")
    S["bead"] = P.ball((0.03, 0.03, 0.03), white, name="bead")
    S["man"] = people.Person("man")
    P.cyl(0.16, 0.32, wood, loc=(-0.95, 0.25, 0), name="stool")
    S["woman"] = people.Person("woman", style="tied", glasses=True, apron="#e8b04a")
    S["pin"] = P.box((0.03, 0.16, 0.03), wood, r=0.005, name="pin")
    S["peas"] = pour.Pour(P.ball((0.02, 0.02, 0.02), wood, name="pea"), 8, (0.75, 0, 0.8), [cup, table], cup, over=0.3, seconds=SECONDS)
    HERO.append(cup)
    S["cam"] = P.Camera(50)
    P.studio((0.3, 0, 0.7), 0.9)


def pose(t):
    k = P.ease(t, 0, 1)
    man, woman = S["man"], S["woman"]
    man.stand((0, 0, 0), face=20, sink=0.02)
    man.foot("R", (-0.05, -0.11, 0))
    man.hand("L", P.mix((0.3, -0.3, 0.9), (0.35, -0.3, 1.0), k), fwd=(0.8, -0.5, 0), palm=(0, 0, -1))
    woman.sit((-0.95, 0.25, 0), seat=0.32)
    woman.look(side=10 * k, up=5)
    woman.face.blink(k)
    woman.hand("R", (-1.12, -0.05, P.mix(0.80, 0.86, k)), curl=0.7, size=0.015)
    S["pin"].matrix_basis = woman.grip("R", size=0.015)
    S["bead"].location = P.along([(1.2, -0.5, 0.2), (1.5, -0.55, 0.35), (1.8, -0.5, 0.2)], 0.2 + 0.4 * k)
    P.set_tube(S["steam"], steam_line(t))
    S["peas"].show(t)
    S["cam"].orbit((0.35, 0, 0.75), 0.9, 10, 10)
