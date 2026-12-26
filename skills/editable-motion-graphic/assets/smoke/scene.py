# SPDX-License-Identifier: GPL-3.0-or-later
"""자가 점검의 장면. references/authoring.md 의 함수 표에 있는 함수를 모두 한 번은 쓴다.

0초에 상자의 앞면이 그림의 가로 0.4, 세로 0.5 자리에 온다. emg_smoke.py 가 거기서 정면 색을 잰다.
"""
from emg_blend import (ball, blob, box, bump, emit, from_png, glide, group, match, math, plastic,
                       plate, screen, stand, tube)


def ring(radius, count=48):
    turns = [2 * math.pi * i / count for i in range(count)]
    return [(radius * math.cos(a), radius * math.sin(a)) for a in turns]


def build(p):
    blue, red = plastic(p["blue"]), plastic(p["red"])
    top = [plate([ring(.5), ring(.25)], mat=red, thick=.3, bevel=.06, name="ring"),
           tube([(-1, 0, 0), (-1.4, 0, .4), (-1.8, 0, 0)], .1, blue),
           ball(.12, emit(p["ball"]), loc=(-1, 0, .6), name="light")]
    return {
        "front": box((1.6, .6, 1.6), .1, plastic(p["ball"]), loc=(-1.44, -1, 0)),
        "ball": match(ball(.5, blue), "ref/mark.png"),
        "mark": from_png("ref/mark.png", 1, red, thick=.3),
        "blob": blob([((0, 0, 0), (.4, .4, .4)), ((.4, 0, .1), (.3, .3, .3))], red, res=.1),
        "top": group("top", top),
        "main": screen("main", 3),
    }


def pose(s, t, p):
    k = glide(t, 0, .4)
    s["ball"].location = (-3.8, -.4 * k, 0)
    stand(s["ball"])
    s["ball"].location.z += .2 * bump(t, .1, .3)
    s["mark"].location = (0, -1.2, 0)
    stand(s["mark"])
    s["blob"].location = (-2.8, -1.4, 0)
    stand(s["blob"])
    s["top"].location = (-2.2, .4, 1.9)
    s["main"].location = (2, .6, 0)
    s["main"].rotation_euler.z = -.1 * k
    stand(s["main"])
