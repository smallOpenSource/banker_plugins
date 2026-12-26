# SPDX-License-Identifier: GPL-3.0-or-later
"""예시 장면: 화분에서 싹이 자라 잎 두 장이 펴진다. 이 파일을 주제에 맞게 새로 쓴다."""

import math

import parts as P

SECONDS = 4
BLUR = 0.35
HERO = []  # 화면 안에 늘 있어야 하는 물체. check 가 본다

S = {}  # build 가 만든 것을 pose 가 쓴다


def leaf(m):
    """잎 한 장. 원점은 잎자루 쪽, 끝은 +x."""
    n = 14
    side = [(0.30 * i / n, 0.075 * math.sin(math.pi * (i / n) ** 0.8)) for i in range(n + 1)]
    outline = [(x, -y) for x, y in side] + [(x, y) for x, y in reversed(side[1:-1])]
    return P.slab(outline, 0.012, m, r=0.005, name="leaf")


def build():
    clay, soil = P.mat("clay", "#d9825b", 0.7), P.mat("soil", "#5a3d2e", 0.95)
    green, wall = P.mat("green", "#5fa463", 0.55), P.mat("wall", "#f3dcc0", 0.9)
    P.backdrop(wall)
    pot = [(0, 0), (0.17, 0), (0.23, 0.30), (0.26, 0.30), (0.26, 0.37), (0.22, 0.37), (0.21, 0.31), (0, 0.31)]
    HERO.append(P.lathe(pot, clay, r=0.012, name="pot"))
    P.lathe([(0, 0.318), (0.212, 0.318), (0.0, 0.345)], soil, r=0.03, name="soil")
    S["stem"] = P.tube([(0, 0, i * 0.01) for i in range(9)], [0.016 - 0.0008 * i for i in range(9)], green, name="stem")
    S["leaves"] = [leaf(green), leaf(green)]
    S["cam"] = P.Camera(lens=60)
    P.studio((0, 0, 0.35), 0.5)


def stem_line(k):
    """k(0~1) 만큼 자란 줄기."""
    return [(0.03 * math.sin(i / 8 * 2.4) * k, 0, 0.30 + (0.05 + 0.40 * k) * i / 8) for i in range(9)]


def pose(t):
    grow, spread = P.ease(t, 0.2, 2.6), P.ease(t, 1.4, 3.4)
    line = stem_line(grow)
    P.set_tube(S["stem"], line)
    for i, o in enumerate(S["leaves"]):
        o.location = line[-1]
        o.scale = [0.25 + 0.75 * spread] * 3
        o.rotation_euler = (0, math.radians(-80 + 52 * spread), math.radians(180 * i - 12))
    S["cam"].orbit((0, 0, 0.42), 0.50, az=-16 + 30 * P.ease(t, 0, 4), el=14)
