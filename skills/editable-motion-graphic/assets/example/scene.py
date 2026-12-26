# SPDX-License-Identifier: GPL-3.0-or-later
# Blender 의 파이썬 기능을 부르는 파일이라 GPL 임. 이 파일에서 시작한 scene.py 를 나눠 줄 때도 걸리고,
# 만든 영상과 그림에는 걸리지 않음
"""예제 장면. 가운데 모인 물건 셋이 옆으로 비키고, 화면 판이 뒤에서 나와 선다. 끝에 공이 한 번 튄다.

색과 시각은 project.json 의 params 에서 읽는다. 값을 고치면 바뀐 층과 장만 다시 렌더된다.
단위는 화면 가로가 14.4. +X 오른쪽, +Z 위, 앞은 -Y 다.
"""
from emg_blend import ball, box, bump, glide, math, plastic, plate, screen, stand


def circle(radius, count=72):
    turns = [2 * math.pi * i / count for i in range(count)]
    return [(radius * math.cos(a), radius * math.sin(a)) for a in turns]


def between(a, b, k):
    return a + (b - a) * k


def build(p):
    """한 번 부른다. 물건을 만들어 돌려주면 pose 의 s 로 들어온다."""
    return {
        "ball": ball(.8, plastic(p["ball"])),
        "box": box((1.5, 1.5, 1.5), .28, plastic(p["box"])),
        "ring": plate([circle(1.35), circle(.72)], mat=plastic(p["ring"]), thick=.6, bevel=.16,
                      name="ring"),
        "main": screen("main", 5.4, frame=p["frame"]),
    }


def pose(s, t, p):
    """t 초의 자세. 앞 호출에 기대지 않고 값을 그대로 놓는다."""
    k = glide(t, p["enter"], p["enter"] + .9)

    # 이름, 처음 자리(x, y), 끝 자리(x, y), 처음 각도, 끝 각도
    moves = [("ring", (0, .9), (-3.7, .5), 0, 24),
             ("box", (-1.35, -.4), (-4.7, -1.0), -18, 14),
             ("ball", (1.35, -.6), (-2.6, -1.2), 0, 30)]
    for name, start, end, turn, last in moves:
        o = s[name]
        o.location = (between(start[0], end[0], k), between(start[1], end[1], k), 0)
        o.rotation_euler = (0, 0, math.radians(between(turn, last, k)))
        stand(o)
    s["ball"].location.z += .9 * bump(t, p["hop"], .6)

    # 판은 물건 뒤에서 작게 시작해 오른쪽에 선다
    main = s["main"]
    main.scale = (between(.05, 1, k),) * 3
    main.location = (between(0, 1.2, k), between(2.2, .9, k), 0)
    main.rotation_euler = (0, 0, math.radians(-14 * k))
    stand(main)
