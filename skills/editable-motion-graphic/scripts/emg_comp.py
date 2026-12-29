"""Blender 층과 화면 그림을 겹치고, 정지 그림과 투명 영상으로 내보낸다.

계산은 모두 곱한 알파(색에 투명도를 미리 곱한 값, float32 0~1)로 한다. 배열은 (세로, 가로, 4).
보통 알파로는 저장할 때만 되돌린다. 자리는 설정의 size 를 기준으로 한 px, 왼위가 원점이다.
"""

import functools
import math
import os
import pathlib
import re
import shutil

import numpy as np
import PIL
from PIL import Image, ImageDraw

from emg import Stop, run_quiet, tool_limit

VERSIONS = {"Pillow": PIL.__version__, "numpy": np.__version__}
PAD = 3  # 화면 그림 둘레에 두르는 투명한 띠(px)
FINE = 3  # 원근으로 옮길 때 몇 배로 크게 그렸다가 줄일지
STAIN = 0.02  # 그림자 층 전체에 깔리는 옅은 얼룩의 알파
FADE = (
    0.06,
    0.03,
)  # 바닥 그림자 네모의 가장자리를 녹이는 폭. 그림의 가로와 세로에 대한 비율
SCREEN_FADE = (
    0.012,
    0.012,
)  # 화면 위 그림자. 렌더 네모의 여유(가로의 1/60)보다 좁아야 화면이 옅지 않다
SAME_PLANE = 2e-4  # 1/깊이 의 차가 이 비율 안이면 같은 면으로 본다
COVERED = 0.98  # 물건의 알파가 이 값 이상이면 뒤가 가려진 것으로 본다
CRF_FIRST, CRF_MIN, CRF_MAX = 36, 30, 63
CRF_SLOPE = 0.046  # crf 를 1 올리면 용량이 약 4.6% 준다(다음 crf 를 어림하는 데만 쓴다)
AHEAD = 25  # 인코더가 미리 볼 장 수
TRIES = 7
VIEW = 900  # 윤곽을 견주는 정사각형의 한 변(px)
PAPER = (243, 245, 247)


# 그림 한 장


def _picture(path):
    """그림을 끝까지 풀어 RGBA 로. 깨졌으면 그 파일의 이름을 말하고 멈춘다."""
    try:
        with Image.open(path) as image:
            image.verify()  # 뒤가 0 으로 채워진 PNG 는 푸는 것만으로 드러나지 않는다
        with Image.open(path) as image:
            return image.convert("RGBA")
    except Exception as e:
        # 번호가 있는 것은 없는 파일이나 권한의 문제다. 그림 탓이 아니다
        if getattr(e, "errno", None) or isinstance(e, MemoryError):
            raise
        raise Stop(
            1,
            f"그림이 깨져 읽지 못했습니다: {path} ({e}). cache 폴더의 파일이면 지우고 "
            "다시 실행하십시오.",
        ) from e


def load(path, size=None):
    """PNG 를 곱한 알파로 읽는다. 곱한 채로 크기를 바꿔야 가장자리에 검은 테가 없다."""
    a = np.asarray(_picture(path), np.float32) / 255
    a = np.dstack([a[..., :3] * a[..., 3:], a[..., 3]])
    if size is None or (a.shape[1], a.shape[0]) == tuple(size):
        return a
    channels = [
        Image.fromarray(a[..., c]).resize(tuple(size), Image.BICUBIC) for c in range(4)
    ]
    return _legal(np.dstack([np.asarray(c) for c in channels]))


def _legal(a):
    """부드럽게 늘리면 값이 조금 넘친다. 곱한 색은 알파보다 클 수 없다."""
    a = a.clip(0, 1)
    a[..., :3] = np.minimum(a[..., :3], a[..., 3:])
    return a


def over(base, top):
    return top + base * (1 - top[..., 3:])


def straight(a):
    """곱한 알파를 8비트 보통 알파 그림으로 바꾼다.

    투명한 곳에는 가까운 색을 번지게 넣는다. 비워 두면 줄이거나 압축할 때 검은 색이 샌다.
    """
    levels = [a]
    while min(levels[-1].shape[:2]) > 2:
        p = levels[-1]
        p = np.pad(p, ((0, p.shape[0] % 2), (0, p.shape[1] % 2), (0, 0)), "edge")
        levels.append((p[::2, ::2] + p[1::2, ::2] + p[::2, 1::2] + p[1::2, 1::2]) / 4)
    # 가장 거친 단계에도 빈 칸이 있을 수 있어 평균 색에서 시작한다
    total = a.sum((0, 1))
    color = np.zeros_like(levels[-1][..., :3]) + total[:3] / max(total[3], 1e-6)
    for p in reversed(levels):
        own = p[..., :3] / np.maximum(p[..., 3:], 1e-6)
        if color.shape != own.shape:
            color = color.repeat(2, 0).repeat(2, 1)[: p.shape[0], : p.shape[1]]
        trust = np.minimum(1, p[..., 3:] * 64)
        color = color * (1 - trust) + own * trust
    out = np.dstack([color, a[..., 3]]).clip(0, 1)
    return Image.fromarray((out * 255 + 0.5).astype(np.uint8))


def shadow_layer(path, rect, color, opacity, size, fade=FADE):
    """그림자 PNG 의 알파만 써서 색을 입힌다. 렌더한 네모(rect, 0~1)의 네 변에서 알파는 0 이다.

    그림자를 받는 면은 그늘이 없는 곳도 아주 옅게 남긴다. 그대로 두면 네모의 끝이 줄로 보이고
    그림의 네 구석이 투명하지 않다.
    """
    w, h = size
    alpha = _picture(path).getchannel("A").resize((w, h), Image.BICUBIC)
    alpha = np.asarray(alpha, np.float32) / 255
    alpha = ((alpha - STAIN) / (1 - STAIN)).clip(0, 1)
    x0, y0, x1, y1 = rect[0] * w, rect[1] * h, rect[2] * w, rect[3] * h
    x, y = np.arange(w) + 0.5, np.arange(h) + 0.5
    # 1 을 빼서 변에 닿는 화소까지 0 으로 만든다
    ex = ((np.minimum(x - x0, x1 - x) - 1) / (fade[0] * w)).clip(0, 1)
    ey = ((np.minimum(y - y0, y1 - y) - 1) / (fade[1] * h)).clip(0, 1)
    edge = np.minimum(ex[None, :], ey[:, None])
    alpha = alpha * edge * edge * (3 - 2 * edge) * opacity
    rgb = [int(color[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return np.dstack([alpha * c for c in rgb] + [alpha]).astype(np.float32)


# 화면 그림을 판에


@functools.lru_cache(4)
def _round_mask(w, h, radius):
    mask = Image.new("L", (w * 4, h * 4), 0)
    box = (0, 0, w * 4 - 1, h * 4 - 1)
    ImageDraw.Draw(mask).rounded_rectangle(box, radius * w * 4, fill=255)
    return np.asarray(mask.resize((w, h), Image.BOX), np.float32) / 255


def _area(quad):
    """부호 있는 넓이. 왼위, 오위, 오아래, 왼아래 차례가 앞에서 보이면 양수."""
    q = np.asarray(quad, float)
    nx = np.roll(q, -1, 0)
    return float((q[:, 0] * nx[:, 1] - nx[:, 0] * q[:, 1]).sum() / 2)


def warp(image, quad, radius, clip=None):
    """화면 그림(PIL)을 네 모서리에 원근으로 맞춘다. radius 는 그림 가로에 대한 비율.

    돌려주는 값은 (x, y, 배열). 너무 작거나 보이지 않으면 None. clip 은 바탕의 (가로, 세로)이고,
    주면 그 밖은 그리지 않는다(그림 밖으로 크게 나간 판이 메모리를 다 쓰지 않게).
    """
    q = np.asarray(quad, float)
    if abs(_area(q)) < 4:
        return None
    w0, h0 = image.size
    a = np.asarray(image.convert("RGBA"), np.float32) / 255
    alpha = a[..., 3] * _round_mask(w0, h0, radius)
    a = np.dstack([a[..., :3] * alpha[..., None], alpha])
    src = Image.fromarray((a * 255 + 0.5).astype(np.uint8), "RGBa")
    side = np.hypot(*(np.roll(q, -1, 0) - q).T)
    shrink = [max(side[0], side[2]) * FINE / w0, max(side[1], side[3]) * FINE / h0]
    # 크게 줄일 때는 먼저 줄인다. 가로와 세로를 따로 봐야 옆으로 돌아선 판의 글자가 세로로
    # 흐려지지 않는다. BOX 는 정수 배가 아니면 자리가 1/6 px 밀리므로 HAMMING 을 쓴다
    if min(shrink) < 0.75:
        want = [
            n if s >= 0.75 else max(8, round(n * s)) for n, s in zip(src.size, shrink)
        ]
        src = src.resize(want, Image.HAMMING)
    # 투명한 띠를 둘러야 비스듬한 가장자리가 계단지지 않는다. 줄이기 전에 두르면 띠도 얇아져
    # 작은 판의 자리가 화소 단위로 튄다
    left = top = PAD
    right, bottom = PAD + src.width, PAD + src.height
    src = src.crop((-PAD, -PAD, right + PAD, bottom + PAD))
    x0, y0 = np.floor(q.min(0)).astype(int) - 2
    x1, y1 = np.ceil(q.max(0)).astype(int) + 2
    if clip:
        x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, clip[0]), min(y1, clip[1])
        if x1 <= x0 or y1 <= y0:
            return None
    rows, values = [], []
    corners = [(left, top), (right, top), (right, bottom), (left, bottom)]
    for (x, y), (u, v) in zip((q - (x0, y0)) * FINE, corners):
        rows.append([x, y, 1, 0, 0, 0, -u * x, -u * y])
        rows.append([0, 0, 0, x, y, 1, -v * x, -v * y])
        values += [u, v]
    size = (int(x1 - x0), int(y1 - y0))
    fine = (size[0] * FINE, size[1] * FINE)
    coeffs = np.linalg.solve(np.array(rows), np.array(values))
    out = src.transform(fine, Image.PERSPECTIVE, coeffs, Image.BICUBIC)
    out = out.resize(size, Image.HAMMING)
    return int(x0), int(y0), _legal(np.asarray(out, np.float32) / 255)


def put(base, hit):
    """warp 의 결과를 바탕에 겹친다. 바탕 밖으로 나간 자리는 버린다."""
    if hit is None:
        return base
    x, y, top = hit
    h, w = base.shape[:2]
    x0, y0 = max(0, x), max(0, y)
    x1, y1 = min(w, x + top.shape[1]), min(h, y + top.shape[0])
    if x1 <= x0 or y1 <= y0:
        return base
    base = base.copy()
    base[y0:y1, x0:x1] = over(base[y0:y1, x0:x1], top[y0 - y : y1 - y, x0 - x : x1 - x])
    return base


# 판의 앞뒤


def _overlap(a, b):
    """볼록한 두 다각형이 겹친 다각형의 꼭짓점. 1 px 넓이도 겹치지 않으면 None."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    if min(abs(_area(a)), abs(_area(b))) < 1:
        return None
    if _area(b) < 0:
        b = b[::-1]
    points = list(a)
    for start, end in zip(b, np.roll(b, -1, 0)):
        (ex, ey), kept = end - start, []
        side = [ex * (p[1] - start[1]) - ey * (p[0] - start[0]) for p in points]
        for i, p in enumerate(points):
            if side[i - 1] * side[i] < 0:
                k = side[i - 1] / (side[i - 1] - side[i])
                kept.append(points[i - 1] + (p - points[i - 1]) * k)
            if side[i] >= 0:
                kept.append(p)
        points = kept
        if len(points) < 3:
            return None
    return np.array(points) if abs(_area(points)) >= 1 else None


def _nearness(panel, points):
    """판이 놓인 면의 1/깊이 를 화면의 점에서 읽는다. 화면 좌표의 일차식이라 어림이 아니다."""
    q = np.asarray(panel["outer"], float)
    mid = q.mean(0)
    plane = np.column_stack([q - mid, np.ones(4)])
    k = np.linalg.lstsq(plane, 1 / np.asarray(panel["depth"], float), rcond=None)[0]
    return np.column_stack([points - mid, np.ones(len(points))]) @ k


def panel_order(panels, names):
    """(뒤에서 앞 차례의 이름, 뚫는 쌍)을 돌려준다. 정할 까닭이 없으면 names 의 차례."""
    names = [n for n in names if n in panels]
    far = {n: float(np.mean(panels[n]["depth"])) for n in names}
    behind = {n: set() for n in names}  # n 보다 먼저 그려야 하는 판
    wish = {n: set() for n in names}  # 뚫는 쌍. 가운데가 먼 판을 먼저 그리면 좋다
    pierce = []
    for i, a in enumerate(names):
        for b in names[i + 1 :]:
            points = _overlap(panels[a]["outer"], panels[b]["outer"])
            if points is None:
                continue
            na, nb = _nearness(panels[a], points), _nearness(panels[b], points)
            gap = (na - nb) / np.maximum(np.abs(na), np.abs(nb))
            a_front, b_front = gap.max() > SAME_PLANE, gap.min() < -SAME_PLANE
            if a_front and b_front:
                pierce.append((a, b))
                back, front = (b, a) if far[a] < far[b] else (a, b)
                wish[front].add(back)
            elif a_front:
                behind[a].add(b)
            elif b_front:
                behind[b].add(a)
    order, left = [], list(names)
    while left:
        rest = set(left)
        free = [n for n in left if not behind[n] & rest]
        best = [n for n in free if not wish[n] & rest]
        if free:
            pick = (best or free)[0]
        else:
            # 서로 물고 도는 판에는 바른 차례가 없다. 어긋난 쌍을 뚫는 쌍으로 넘긴다.
            # 고리의 앞에 있을 뿐인 판은 먼저 뺀다. 넣으면 멀쩡한 판이 뚫는 것으로 나온다
            ring, front = rest, True
            while front:
                front = {n for n in ring if not any(n in behind[m] for m in ring)}
                ring = ring - front
            pick = max((n for n in left if n in ring), key=far.get)
            pierce += [(pick, n) for n in left if n in behind[pick]]
        order.append(pick)
        left.remove(pick)
    return order, pierce


# 한 장 겹치기


def compose(shot, files, cache, screens, cfg, size, when):
    """한 장을 겹친다. 차례는 바닥 그림자, 먼 판부터 (틀, 화면, 화면 위 그림자), 물건."""
    size = tuple(size)
    scale = size[0] / cfg["size"][0]
    layers, panels, shade = shot["layers"], shot["panels"], cfg["shadow"]

    def png(layer):
        return pathlib.Path(cache) / f"{layers[layer]}.png"

    def shadow(layer, opacity, fade):
        rect = files[layers[layer]]["rect"]
        return shadow_layer(png(layer), rect, shade["color"], opacity, size, fade)

    a = np.zeros((size[1], size[0], 4), np.float32)
    if "shadow" in layers:
        a = shadow("shadow", shade["floor"], FADE)
    order, pierce = panel_order(panels, list(cfg["screens"]))
    for name in order:
        a = over(a, load(png(f"panel.{name}"), size))
        quad = np.asarray(panels[name]["quad"], float) * scale
        if _area(quad) <= 0:  # 뒤로 돌아선 판에는 화면이 보이지 않는다
            continue
        image = _picture(screens[name])
        a = put(a, warp(image, quad, panels[name]["radius"], size))
        if f"screenshadow.{name}" in layers:
            a = over(a, shadow(f"screenshadow.{name}", shade["screen"], SCREEN_FADE))
    hero = load(png("hero"), size) if "hero" in layers else np.zeros_like(a)
    for one, two in pierce:
        points = _overlap(panels[one]["outer"], panels[two]["outer"]) * scale
        mask = Image.new("L", size, 0)
        ImageDraw.Draw(mask).polygon([tuple(p) for p in points], fill=255)
        bare = int(((np.asarray(mask) > 0) & (hero[..., 3] < COVERED)).sum())
        if bare > 4:
            raise Stop(
                2,
                f"{when}: 화면 판 {one} 과 {two} 가 서로 뚫고 지나가는 자리가 "
                f"보입니다({bare} px). scene.py 의 pose 에서 두 판을 앞뒤로 떼거나, "
                "뚫는 동안 겹친 자리를 물건 뒤에 숨기십시오.",
            )
    return over(a, hero)


def check_corners(a, when):
    """재생 코드는 구석이 불투명하면 투명 영상을 못 푸는 브라우저로 본다. 그래서 비워 둔다."""
    corners = {
        "왼쪽 위": a[:2, :2],
        "오른쪽 위": a[:2, -2:],
        "왼쪽 아래": a[-2:, :2],
        "오른쪽 아래": a[-2:, -2:],
    }
    bad = [name for name, part in corners.items() if part[..., 3].max() > 0.5 / 255]
    if bad:
        raise Stop(
            2,
            f"{when}: 그림의 {', '.join(bad)} 구석이 투명하지 않습니다. "
            "물건이나 그림자를 안쪽으로 옮기십시오.",
        )


# 내보내기


def save_webp(a, path):
    """빈 가장자리를 자르지 않는다. 첫 그림, 영상, 끝 그림이 같은 자리에 겹쳐야 한다."""
    straight(a).save(path, "WEBP", quality=86, alpha_quality=100, method=6)


# 색 규격을 적지 않으면 브라우저마다 다른 행렬로 풀어 끝 그림과 색이 어긋난다
FILM_COLOR = (
    "scale=out_color_matrix=bt601:out_range=tv,format=yuva420p,setparams="
    "colorspace=smpte170m:color_primaries=bt709:color_trc=bt709:range=tv"
)

ALPHA_MODE = bytes.fromhex("53c08101")  # WebM 머리의 AlphaMode 1
CLEAR = 8  # 장마다 가장 투명한 자리의 알파가 이보다 크면 배경이 막힌 영상


def _one_record(log):
    """ffmpeg 6.1 은 첫 훑기의 기록을 똑같이 두 번 이어 적고, 둘째 훑기가 그것을 읽지 못하고 멈춘다. 한 벌만 남긴다."""
    text = log.read_bytes()
    half = text[: len(text) // 2]
    if half + half == text:
        log.write_bytes(half)


def _film_pass(folder, count, fps, ffmpeg, step, crf, target, ahead):
    """folder 의 그림을 ffmpeg 로 한 번 훑는다. step 은 1 이나 2, ahead 는 미리 볼 장 수."""
    frames = str(folder).replace("%", "%%") + "/%04d.png"
    # 움직임이 큰 장에서 키프레임이 새로 끼면 그림이 튄다. 가장 짧은 간격과 가장 긴 간격이
    # 같으면 libvpx 가 스스로 끼우지 않으므로 첫 장 하나만 남는다
    gap = ["-g", count + 1, "-keyint_min", count + 1]
    source = ["-framerate", fps, "-start_number", 0, "-i", frames]
    picture = ["-frames:v", count, "-vf", FILM_COLOR]
    codec = ["-c:v", "libvpx-vp9", "-crf", crf, "-b:v", 0, *gap]
    speed = ["-cpu-used", 1, "-threads", 4, "-row-mt", 1]
    speed += ["-auto-alt-ref", 1, "-lag-in-frames", ahead]
    passes = ["-pass", step, "-passlogfile", folder / "pass"]
    # bitexact 가 없으면 실행마다 무작위 번호가 들어가 같은 소스에서도 파일이 달라진다
    webm = ["-metadata:s:v", "alpha_mode=1", "-fflags", "+bitexact", "-f", "webm"]
    # -xerror 가 없으면 깨진 장을 말없이 빼고 0 으로 끝난다
    head = [ffmpeg, "-v", "error", "-xerror", "-y"]
    done = run_quiet(
        [*head, *source, *picture, *codec, *speed, *passes, *webm, target],
        timeout=tool_limit(count),
    )
    if done.returncode:
        raise Stop(
            1, f"ffmpeg 이 영상을 만들지 못했습니다: {done.stderr.strip()[-600:]}"
        )
    if step == 1:
        _one_record(folder / "pass-0.log")


def _find_crf(size_at, max_bytes):
    """상한에 드는 가장 또렷한 crf 를 찾아 가며 잰 용량들. size_at 은 그 crf 로 만든 용량."""
    tried, crf = {}, CRF_FIRST
    low, high = CRF_MIN - 1, CRF_MAX + 1  # low 까지는 넘치고 high 부터는 든다
    while high - low > 1 and len(tried) < TRIES:
        tried[crf] = size_at(crf)
        step = math.ceil(math.log(tried[crf] / max_bytes) / CRF_SLOPE)
        if tried[crf] > max_bytes:
            low = crf
        else:
            high = crf
        if len(tried) == 1:
            if step == 0:
                break
            crf = min(high - 1, max(low + 1, crf + step))
        elif high > CRF_MAX:
            crf = CRF_MAX  # 어림도 넘쳤다. 들 수 있는지부터 보고 사이를 좁힌다
        else:
            crf = (low + high) // 2
    return tried


def encode(folder, count, fps, max_bytes, out, ffmpeg):
    """folder/%04d.png 를 투명 VP9 로 만든다. max_bytes 에 드는 가장 또렷한 crf 를 찾는다.

    두 번 훑어야 움직이는 동안과 멈춘 뒤에 용량을 나눠 쓴다. 상한에 못 들면 out 은 그대로다.
    """
    folder = pathlib.Path(folder)
    gone = [i for i in range(count) if not (folder / f"{i:04d}.png").is_file()]
    if gone:
        # ffmpeg 은 빠진 장에서 말없이 멈춰 짧은 영상을 낸다
        raise Stop(
            1,
            f"영상으로 만들 그림이 {len(gone)}장 없습니다. 첫 번째는 {gone[0]:04d}.png",
        )

    # ffmpeg 4.4 는 앞을 미리 보면 색과 투명도의 장이 어긋나, 그림이 통째로 바뀌는 영상의 끝 장들을
    # 말없이 버리기도 한다. 그때만 미리 보지 않고 다시 만든다
    for ahead in (AHEAD, 0):
        try:
            tried = _film_sizes(folder, count, fps, max_bytes, ffmpeg, ahead)
            break
        except _Lost as e:
            lost = e
    else:
        raise Stop(
            1, f"ffmpeg 이 {count}장 가운데 {lost}장만 영상에 넣었습니다: {ffmpeg}"
        )
    fits = [c for c in tried if tried[c] <= max_bytes]
    if not fits:
        small = min(tried, key=tried.get)
        advice = math.ceil(tried[CRF_FIRST] * 1.05 / 1000) * 1000
        raise Stop(
            1,
            f"영상을 {max_bytes} 바이트 안에 넣지 못했습니다. 가장 작은 결과는 crf {small} 의 "
            f"{tried[small]} 바이트입니다. 또렷한 그림에는 film.maxBytes 를 {advice} 로 "
            "올리기를 권합니다. 그대로 두려면 길이나 크기를 줄이십시오.",
        )
    crf = min(fits)
    shutil.copyfile(folder / f"crf{crf}.webm", out)
    return {"crf": crf, "bytes": tried[crf], "tried": tried}


class _Lost(Exception):
    """영상에 든 장이 준 그림보다 적다."""


def _film_sizes(folder, count, fps, max_bytes, ffmpeg, ahead):
    """crf 마다 crf<수>.webm 을 만들고 잰 용량들. 빠진 장이 있으면 _Lost."""

    def size_at(crf):
        target = folder / f"crf{crf}.webm"
        _film_pass(folder, count, fps, ffmpeg, 2, crf, target, ahead)
        ask = [ffmpeg, "-v", "error", "-i", target, "-c", "copy", "-f", "framecrc", "-"]
        rows = run_quiet(ask, timeout=tool_limit(count)).stdout.splitlines()
        got = sum(bool(row) and not row.startswith("#") for row in rows)
        if got != count:
            raise _Lost(got)
        return target.stat().st_size

    _film_pass(folder, count, fps, ffmpeg, 1, CRF_FIRST, os.devnull, ahead)
    return _find_crf(size_at, max_bytes)


def film_frame(film, number, out, ffmpeg):
    """영상의 number 번째 장을 PNG 로 푼다. ffmpeg 의 기본 해독기는 알파를 버리므로 libvpx 로 푼다."""
    out.unlink(missing_ok=True)
    source = [ffmpeg, "-v", "error", "-y", "-c:v", "libvpx-vp9", "-i", film]
    pick = ["-vf", f"select=eq(n\\,{number}),setpts=0", "-frames:v", 1]
    # update 가 없으면 경로의 % 를 장 번호의 자리로 읽는다
    picture = ["-pix_fmt", "rgba", "-f", "image2", "-update", 1, out]
    done = run_quiet([*source, *pick, *picture], timeout=tool_limit(number))
    if done.returncode or not out.is_file():
        raise Stop(
            1,
            f"영상의 {number}번째 장을 풀지 못했습니다: {done.stderr.strip()[-600:]}",
        )


def film_alpha(film, count, ffmpeg):
    """영상의 모든 장을 libvpx 로 풀어 잰 (알파 최솟값, 최댓값). 투명하지 않은 영상이면 1."""
    source = [ffmpeg, "-v", "error", "-c:v", "libvpx-vp9", "-i", film]
    ask = ["-vf", "format=yuva420p,alphaextract,signalstats,metadata=mode=print:file=-"]
    done = run_quiet([*source, *ask, "-f", "null", "-"], timeout=tool_limit(count))
    low, high = (
        [int(v) for v in re.findall(rf"signalstats\.{name}=(\d+)", done.stdout)]
        for name in ("YMIN", "YMAX")
    )
    if done.returncode or not len(low) == len(high) == count:
        raise Stop(1, f"영상의 투명도를 재지 못했습니다: {done.stderr.strip()[-600:]}")
    # 브라우저는 이 표시가 없으면 알파를 읽지 않는다
    marked = ALPHA_MODE in film.read_bytes()[:4096]
    if max(low) > CLEAR or not marked:
        raise Stop(
            1,
            f"영상의 배경이 투명하지 않습니다: 알파 최솟값이 가장 큰 장은 {max(low)}, "
            f"ALPHA_MODE {int(marked)}. ffmpeg 을 다른 판으로 바꿔 다시 만드십시오.",
        )
    return min(low), max(high)


def check_lines(alpha, middle, stills, ratio):
    """확인하는 에이전트에게 넘길 잰 값. 보통의 도구로 보면 맞는 결과도 틀려 보이는 것들이다."""
    sizes = []
    for path in (middle, *stills):
        with Image.open(path) as image:
            sizes.append("{}x{}".format(*image.size))
    names = ", ".join(f"{p.name} {s}" for p, s in zip(stills, sizes[1:]))
    return [
        f"투명도: 영상의 알파 최솟값 {alpha[0]}, 최댓값 {alpha[1]}, ALPHA_MODE 1. 배경이 투명함",
        "픽셀 형식: ffprobe 와 ffmpeg 의 기본 해독기가 yuv420p 로 보이는 것은 투명 VP9 의 정상 표시임. "
        "그렇게 푼 그림의 배경에 보이는 색 덩어리도 흠이 아님. 직접 풀려면 -i 앞에 -c:v libvpx-vp9 를 줌",
        f"그림 크기: 영상 {sizes[0]}, {names}. 그림 둘은 영상 크기에 stillScale {ratio:g} 를 곱한 것이 계획이고, "
        "페이지에는 영상 크기로 보임",
    ]


# 확인용 그림


def _flat(image):
    base = Image.new("RGBA", image.size, PAPER)
    base.alpha_composite(image)
    return base.convert("RGB")


def _outline(path, colors, pick):
    """고른 색만 남긴 그림과, 윤곽의 가운데, 긴 변, 넓이."""
    a = np.array(_picture(path))
    if colors:
        table = np.array(
            [[int(c[i : i + 2], 16) for i in (1, 3, 5)] for c in colors], float
        )
        near = ((a[..., None, :3] - table) ** 2).sum(-1).argmin(-1)
        a[..., 3][near != pick] = 0
    ys, xs = np.where(a[..., 3] > 127)
    if not len(xs):
        raise Stop(
            2,
            f"{pathlib.Path(path).name}: 견줄 윤곽이 없습니다. 그림이 비었거나 "
            "colors 와 pick 이 맞지 않습니다.",
        )
    x0, y0, x1, y1 = (int(v) for v in (xs.min(), ys.min(), xs.max() + 1, ys.max() + 1))
    side = max(x1 - x0, y1 - y0)
    return Image.fromarray(a), (x0 + x1) / 2, (y0 + y1) / 2, side, len(xs)


def _place(image, scale, x, y):
    """그림의 (x, y) 를 가운데에 두고 scale 배로 키운 VIEW 크기의 네모."""
    # 볼 자리가 그림 밖으로 나가면 resize 가 거부한다. crop 은 빈 자리를 투명하게 채운다
    half = VIEW / 2 / scale
    x0, y0, n = math.floor(x - half), math.floor(y - half), math.ceil(2 * half) + 2
    x, y = x - x0, y - y0
    box = (x - half, y - half, x + half, y + half)
    part = image.crop((x0, y0, x0 + n, y0 + n))
    return part.resize((VIEW, VIEW), Image.BILINEAR, box=box)


def _scorer(want, alpha, area, small):
    """(배율, x, y) 로 놓은 렌더와 기준(want)의 IoU 를 내는 함수."""
    mask = np.asarray(alpha) > 127

    def score(p):
        if p[0] < small:
            return 0.0
        got = np.asarray(_place(alpha, *p)) > 127
        # 볼 자리 밖으로 나간 렌더도 어긋난 넓이로 센다. 빼면 긴 꼬리가 있어도 통과한다
        half = VIEW / 2 / p[0]
        corners = (p[1] - half, p[2] - half, p[1] + half, p[2] + half)
        x0, y0, x1, y1 = (max(0, round(v)) for v in corners)
        lost = (area - mask[y0:y1, x0:x1].sum()) * p[0] ** 2
        return float((got & want).sum() / ((got | want).sum() + lost))

    return score


def _climb(score, starts):
    """크기와 자리를 조금씩 옮겨 가장 잘 맞는 곳을 찾는다. 걸음은 견줌 그림의 px."""
    best, p = max((score(q), q) for q in starts)
    for step in (8, 4, 2, 1, 0.5, 0.25):
        moved = True
        while moved:
            moved = False
            for axis, sign in ((0, 1), (0, -1), (1, 1), (1, -1), (2, 1), (2, -1)):
                q = list(p)
                q[axis] += sign * (p[0] * step / VIEW if axis == 0 else step / p[0])
                value = score(q)
                if value > best + 1e-6:
                    best, p, moved = value, q, True
    return best, p


def outline_iou(ref, render, out, colors=None, pick=0):
    """크기(가로세로 같은 비율)와 자리만 맞춘 뒤 두 윤곽의 IoU 를 잰다.

    out 에는 기준, 렌더, 겹침을 나란히 그린다. 겹침의 회색은 둘 다, 빨강은 기준에만, 파랑은
    렌더에만 있는 자리다. colors 와 pick 은 기준 그림에서 한 색만 볼 때 쓴다.
    """
    r_image, rx, ry, r_side, r_area = _outline(ref, colors, pick)
    s_image, sx, sy, _, s_area = _outline(render, None, 0)
    k = VIEW * 0.88 / r_side
    want = np.asarray(_place(r_image.getchannel("A"), k, rx, ry))
    want = want > min(127, int(want.max()) // 2)  # 한 px 선은 줄이면 옅어진다
    s_alpha = s_image.getchannel("A")
    # 렌더의 긴 변을 견줌 그림의 반보다 작게 줄이는 답은 없다. 막지 않으면 가는 선에서 그림이 터진다
    small = VIEW / 2 / max(s_image.size)
    # 네모의 가운데는 긴 꼬리 하나에 크게 밀린다. 무게 중심을 맞춘 자리도 보고 나은 쪽에서 시작한다
    scale = max(small, k * math.sqrt(r_area / s_area))
    want_y, want_x = (v.mean() + 0.5 - VIEW / 2 for v in np.where(want))
    mass_y, mass_x = (v.mean() + 0.5 for v in np.where(np.asarray(s_alpha) > 127))
    mass = [scale, mass_x - want_x / scale, mass_y - want_y / scale]
    best, p = _climb(_scorer(want, s_alpha, s_area, small), [[scale, sx, sy], mass])
    got = np.asarray(_place(s_alpha, *p)) > 127
    both = np.full((VIEW, VIEW, 3), 255, np.uint8)
    both[want & got] = (196, 200, 206)
    both[want & ~got] = (220, 30, 40)
    both[got & ~want] = (20, 80, 230)
    left = _place(r_image.convert("RGBa"), k, rx, ry).convert("RGBA")
    middle = _place(s_image.convert("RGBa"), *p).convert("RGBA")
    label = f"overlap  IoU {best:.4f}  (red: reference only, blue: render only)"
    items = [("reference", _flat(left)), ("render", _flat(middle))]
    _row([*items, (label, Image.fromarray(both))]).save(out)
    return best


def _row(items):
    """[(이름, RGB 그림)] 을 이름과 함께 한 줄로. Pillow 의 기본 글꼴에는 한글이 없다."""
    width = sum(image.width for _, image in items)
    page = Image.new(
        "RGB", (width, max(image.height for _, image in items) + 28), "white"
    )
    draw, x = ImageDraw.Draw(page), 0
    for name, image in items:
        draw.text((x + 8, 8), name, "black")
        page.paste(image, (x, 28))
        x += image.width
    return page


def sheet(items, path):
    """[(이름, 배열)] 을 밝은 바탕 위에 나란히 놓는다. 이름은 영문과 숫자로 준다."""
    _row([(name, _flat(straight(a))) for name, a in items]).save(path)


def stack(paths, out):
    """그림 여럿을 세로로 이어 붙인다."""
    images = [Image.open(p).convert("RGB") for p in paths]
    page = Image.new(
        "RGB", (max(i.width for i in images), sum(i.height for i in images)), "white"
    )
    y = 0
    for image in images:
        page.paste(image, (0, y))
        y += image.height
    page.save(out)
