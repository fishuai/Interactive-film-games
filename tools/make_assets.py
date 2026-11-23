#!/usr/bin/env python3
"""Generate atmospheric placeholder backgrounds (PPM) for the FMV demo.

These are stand-ins for the client's generated video. Each scene gets a
1600x900 still that ffmpeg turns into a slow Ken-Burns clip with a scene
label burned in.

Usage: py tools/make_assets.py
"""
from __future__ import annotations

import math
import os
from array import array

W, H = 1600, 900
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "assets", "_bg")


def new_buf():
    return array("f", [0.0]) * (W * H * 3)


def clamp(v):
    return 0.0 if v < 0 else (1.0 if v > 1 else v)


def put(buf, x, y, color, alpha=1.0):
    if x < 0 or y < 0 or x >= W or y >= H:
        return
    i = (y * W + x) * 3
    a = clamp(alpha)
    if a >= 0.999:
        buf[i] = color[0]
        buf[i + 1] = color[1]
        buf[i + 2] = color[2]
    else:
        ia = 1.0 - a
        buf[i] = buf[i] * ia + color[0] * a
        buf[i + 1] = buf[i + 1] * ia + color[1] * a
        buf[i + 2] = buf[i + 2] * ia + color[2] * a


def add(buf, x, y, color, amount):
    if x < 0 or y < 0 or x >= W or y >= H:
        return
    i = (y * W + x) * 3
    buf[i] += color[0] * amount
    buf[i + 1] += color[1] * amount
    buf[i + 2] += color[2] * amount


def vgrad(buf, stops):
    """stops: [(pos, (r,g,b)), ...] top->bottom."""
    for y in range(H):
        p = y / (H - 1)
        c = stops[-1][1]
        for k in range(len(stops) - 1):
            p0, c0 = stops[k]
            p1, c1 = stops[k + 1]
            if p0 <= p <= p1:
                t = 0.0 if p1 == p0 else (p - p0) / (p1 - p0)
                t = t * t * (3 - 2 * t)
                c = tuple(c0[j] + (c1[j] - c0[j]) * t for j in range(3))
                break
        for x in range(W):
            put(buf, x, y, c)


def glow(buf, cx, cy, rx, ry, color, strength=1.0, power=2.2):
    x0, x1 = max(0, int(cx - rx)), min(W, int(cx + rx))
    y0, y1 = max(0, int(cy - ry)), min(H, int(cy + ry))
    for y in range(y0, y1):
        dy = (y - cy) / ry
        for x in range(x0, x1):
            dx = (x - cx) / rx
            d = math.sqrt(dx * dx + dy * dy)
            if d < 1.0:
                f = (1.0 - d) ** power
                add(buf, x, y, color, f * strength)


def fog(buf, cy, height, color, strength=0.35, seed=0.0):
    for y in range(max(0, int(cy - height)), min(H, int(cy + height))):
        dy = abs(y - cy) / height
        band = (1.0 - dy) ** 1.6
        for x in range(0, W, 2):
            n = 0.65 + 0.35 * math.sin(x * 0.004 + seed + y * 0.01)
            add(buf, x, y, color, band * strength * n * 0.5)
            add(buf, x + 1, y, color, band * strength * n * 0.5)


def rect(buf, x0, y0, x1, y1, color, alpha=1.0):
    for y in range(max(0, int(y0)), min(H, int(y1))):
        for x in range(max(0, int(x0)), min(W, int(x1))):
            put(buf, x, y, color, alpha)


def poly(buf, pts, color, alpha=1.0):
    ys = [p[1] for p in pts]
    for y in range(max(0, int(min(ys))), min(H, int(max(ys)) + 1)):
        xs = []
        for i in range(len(pts)):
            x0, y0 = pts[i]
            x1, y1 = pts[(i + 1) % len(pts)]
            if (y0 <= y < y1) or (y1 <= y < y0):
                t = (y - y0) / (y1 - y0)
                xs.append(x0 + (x1 - x0) * t)
        xs.sort()
        for i in range(0, len(xs) - 1, 2):
            for x in range(max(0, int(xs[i])), min(W, int(xs[i + 1]) + 1)):
                put(buf, x, y, color, alpha)


def circle(buf, cx, cy, r, color, alpha=1.0):
    for y in range(max(0, int(cy - r)), min(H, int(cy + r))):
        for x in range(max(0, int(cx - r)), min(W, int(cx + r))):
            if (x - cx) ** 2 + (y - cy) ** 2 <= r * r:
                put(buf, x, y, color, alpha)


def line(buf, x0, y0, x1, y1, color, alpha=1.0, width=1):
    steps = int(max(abs(x1 - x0), abs(y1 - y0))) + 1
    for s in range(steps + 1):
        t = s / steps
        x = int(x0 + (x1 - x0) * t)
        y = int(y0 + (y1 - y0) * t)
        for ox in range(-width, width + 1):
            for oy in range(-width, width + 1):
                if ox * ox + oy * oy <= width * width:
                    put(buf, x + ox, y + oy, color, alpha)


def vignette(buf, amount=0.55, power=2.4):
    cx, cy = W / 2, H / 2
    maxd = math.sqrt(cx * cx + cy * cy)
    for y in range(H):
        dy = (y - cy) / maxd
        for x in range(W):
            dx = (x - cx) / maxd
            d = math.sqrt(dx * dx + dy * dy)
            f = 1.0 - amount * (d ** power)
            i = (y * W + x) * 3
            buf[i] *= f
            buf[i + 1] *= f
            buf[i + 2] *= f


def grain(buf, seed=1.0, amount=0.018):
    n = 0
    for y in range(0, H):
        for x in range(0, W, 2):
            n = (n * 1103515245 + 12345 + int(seed * 97)) & 0x7FFFFFFF
            v = ((n >> 8) & 255) / 255.0 - 0.5
            for k in range(3):
                i = (y * W + x) * 3 + k
                buf[i] = clamp(buf[i] + v * amount)
                buf[i + 1] = clamp(buf[i + 1] + v * amount)


def save(buf, name):
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, name + ".ppm")
    data = bytearray(W * H * 3)
    for i, v in enumerate(buf):
        data[i] = 0 if v <= 0 else (255 if v >= 1 else int(v * 255 + 0.5))
    with open(path, "wb") as f:
        f.write(b"P6\n%d %d\n255\n" % (W, H))
        f.write(data)
    print("wrote", path)


# ---------------------------------------------------------------- scenes

def menu():
    b = new_buf()
    vgrad(b, [(0, (0.016, 0.035, 0.047)), (0.55, (0.035, 0.078, 0.094)), (1, (0.012, 0.027, 0.033))])
    glow(b, 1180, 420, 620, 430, (0.23, 0.42, 0.42), 0.42, 2.6)
    glow(b, 330, 690, 560, 300, (0.34, 0.29, 0.17), 0.16, 2.4)
    fog(b, 560, 190, (0.34, 0.52, 0.52), 0.42, 0.8)
    fog(b, 690, 130, (0.30, 0.44, 0.46), 0.32, 2.2)
    # distant breakwater
    poly(b, [(0, 690), (430, 665), (900, 690), (1600, 672), (1600, 706), (0, 706)], (0.02, 0.05, 0.055), 0.85)
    # lighthouse silhouette, far right
    poly(b, [(1260, 660), (1300, 300), (1345, 300), (1385, 660)], (0.012, 0.026, 0.03), 0.95)
    rect(b, 1292, 262, 1354, 302, (0.012, 0.026, 0.03), 0.95)
    glow(b, 1323, 280, 70, 50, (0.95, 0.72, 0.38), 0.55, 2.0)
    add(b, 1323, 280, (0.95, 0.72, 0.38), 0.9)
    vignette(b, 0.68, 2.2)
    save(b, "menu")


def harbor():
    b = new_buf()
    vgrad(b, [(0, (0.03, 0.06, 0.075)), (0.45, (0.10, 0.17, 0.18)), (0.62, (0.16, 0.24, 0.24)), (1, (0.05, 0.09, 0.10))])
    glow(b, 980, 330, 520, 280, (0.75, 0.62, 0.42), 0.32, 2.4)
    fog(b, 380, 130, (0.55, 0.62, 0.60), 0.55, 0.3)
    fog(b, 500, 150, (0.50, 0.58, 0.56), 0.45, 1.7)
    fog(b, 610, 120, (0.42, 0.52, 0.50), 0.35, 3.1)
    # water
    rect(b, 0, 610, W, H, (0.03, 0.07, 0.08), 1.0)
    for y in range(612, H, 9):
        line(b, 0, y, W, y + 2, (0.10, 0.18, 0.19), 0.25, 1)
    # cranes / skyline
    for i, (x, h, w) in enumerate([(120, 180, 70), (210, 120, 45), (300, 220, 55), (380, 140, 80), (520, 90, 40)]):
        rect(b, x, 610 - h, x + w, 610, (0.02, 0.045, 0.05), 0.9)
    line(b, 165, 610 - 180, 165, 610 - 300, (0.02, 0.045, 0.05), 0.9, 2)
    line(b, 165, 610 - 300, 250, 610 - 260, (0.02, 0.045, 0.05), 0.9, 2)
    # boat silhouette
    poly(b, [(980, 660), (1080, 740), (1320, 745), (1390, 668), (1290, 690), (1050, 690)], (0.015, 0.03, 0.035), 0.96)
    line(b, 1180, 668, 1180, 540, (0.015, 0.03, 0.035), 0.96, 3)
    glow(b, 1182, 556, 26, 26, (0.95, 0.62, 0.25), 0.8, 2.0)
    glow(b, 1182, 556, 120, 120, (0.95, 0.62, 0.25), 0.18, 2.4)
    vignette(b, 0.6, 2.3)
    save(b, "harbor")


def letter():
    b = new_buf()
    vgrad(b, [(0, (0.10, 0.065, 0.04)), (0.5, (0.24, 0.16, 0.09)), (1, (0.05, 0.035, 0.025))])
    glow(b, 520, 330, 640, 480, (0.95, 0.72, 0.38), 0.30, 2.2)
    # desk grain
    for y in range(0, H, 7):
        line(b, 0, y, W, y, (0.30, 0.20, 0.11), 0.05, 1)
    # paper
    poly(b, [(360, 200), (1180, 172), (1230, 720), (410, 752)], (0.86, 0.80, 0.66), 0.98)
    poly(b, [(360, 200), (1180, 172), (1180, 190), (360, 218)], (0.72, 0.65, 0.51), 0.5)
    for i in range(9):
        y = 300 + i * 40
        line(b, 470, y + 6, 1080 + (i % 3) * 25, y, (0.30, 0.25, 0.18), 0.30, 1)
    # handwriting-ish strokes
    for i in range(3):
        y = 640 + i * 22
        line(b, 470, y, 750 - i * 40, y - 4, (0.22, 0.17, 0.13), 0.45, 1)
    # wax seal
    circle(b, 980, 610, 46, (0.52, 0.15, 0.13), 0.95)
    circle(b, 980, 610, 30, (0.62, 0.22, 0.18), 0.9)
    circle(b, 980, 610, 13, (0.72, 0.32, 0.25), 0.9)
    vignette(b, 0.5, 2.2)
    save(b, "letter")


def rain_window():
    b = new_buf()
    vgrad(b, [(0, (0.05, 0.09, 0.14)), (0.6, (0.09, 0.15, 0.21)), (1, (0.04, 0.06, 0.08))])
    glow(b, 1100, 460, 380, 320, (0.35, 0.52, 0.62), 0.25, 2.2)
    for i in range(90):
        x = (i * 197) % W
        y = (i * 331) % H
        line(b, x, y, x - 6, y + 70 + (i % 5) * 16, (0.55, 0.68, 0.78), 0.10, 1)
    # window frame
    rect(b, 0, 0, 74, H, (0.02, 0.03, 0.04), 0.98)
    rect(b, W - 74, 0, W, H, (0.02, 0.03, 0.04), 0.98)
    rect(b, 0, 0, W, 60, (0.02, 0.03, 0.04), 0.98)
    rect(b, 0, H - 46, W, H, (0.02, 0.03, 0.04), 0.98)
    rect(b, W // 2 - 10, 60, W // 2 + 10, H - 46, (0.02, 0.03, 0.04), 0.9)
    rect(b, 74, 400, W - 74, 416, (0.02, 0.03, 0.04), 0.9)
    vignette(b, 0.55, 2.1)
    save(b, "rain")


def postmark():
    b = new_buf()
    vgrad(b, [(0, (0.16, 0.15, 0.12)), (1, (0.06, 0.055, 0.05))])
    glow(b, 780, 380, 700, 420, (0.80, 0.68, 0.45), 0.22, 2.2)
    # envelope
    poly(b, [(220, 250), (1330, 220), (1360, 660), (250, 700)], (0.78, 0.70, 0.55), 0.97)
    poly(b, [(220, 250), (790, 470), (1330, 220)], (0.70, 0.62, 0.47), 0.95)
    poly(b, [(220, 250), (790, 470), (250, 700)], (0.66, 0.58, 0.44), 0.6)
    # stamp
    rect(b, 1010, 270, 1200, 430, (0.55, 0.13, 0.12), 0.95)
    rect(b, 1030, 290, 1180, 410, (0.68, 0.55, 0.42), 0.9)
    circle(b, 1105, 350, 42, (0.35, 0.12, 0.10), 0.85)
    # postmark rings
    circle(b, 900, 470, 105, (0.20, 0.18, 0.15), 0.55)
    circle(b, 900, 470, 88, (0.20, 0.18, 0.15), 0.55)
    for i in range(4):
        line(b, 1005, 440 + i * 22, 1160, 436 + i * 22, (0.20, 0.18, 0.15), 0.5, 2)
    vignette(b, 0.5, 2.2)
    save(b, "postmark")


def lighthouse():
    b = new_buf()
    vgrad(b, [(0, (0.015, 0.03, 0.05)), (0.5, (0.05, 0.10, 0.13)), (1, (0.02, 0.04, 0.05))])
    glow(b, 700, 340, 700, 380, (0.35, 0.55, 0.60), 0.22, 2.6)
    fog(b, 500, 160, (0.42, 0.55, 0.57), 0.42, 1.2)
    fog(b, 620, 140, (0.36, 0.48, 0.50), 0.36, 3.4)
    # cliff
    poly(b, [(0, 760), (300, 700), (620, 730), (900, 780), (1600, 720), (1600, 900), (0, 900)], (0.012, 0.025, 0.03), 1.0)
    # tower
    poly(b, [(690, 720), (742, 250), (836, 250), (900, 720)], (0.03, 0.06, 0.07), 1.0)
    poly(b, [(720, 720), (758, 250), (810, 250), (850, 720)], (0.055, 0.09, 0.10), 0.55)
    rect(b, 720, 210, 858, 252, (0.02, 0.045, 0.05), 1.0)
    rect(b, 742, 168, 836, 212, (0.02, 0.045, 0.05), 1.0)
    # lamp
    rect(b, 758, 178, 820, 210, (0.95, 0.78, 0.45), 0.95)
    glow(b, 789, 194, 120, 100, (0.98, 0.76, 0.40), 0.65, 2.0)
    glow(b, 789, 194, 420, 320, (0.98, 0.76, 0.40), 0.22, 2.6)
    # beam
    poly(b, [(789, 194), (1600, 40), (1600, 210)], (0.95, 0.78, 0.45), 0.06)
    poly(b, [(789, 194), (0, 60), (0, 230)], (0.95, 0.78, 0.45), 0.04)
    vignette(b, 0.6, 2.3)
    save(b, "lighthouse")


def postoffice():
    b = new_buf()
    vgrad(b, [(0, (0.08, 0.065, 0.045)), (0.6, (0.16, 0.13, 0.09)), (1, (0.04, 0.035, 0.03))])
    glow(b, 800, 300, 520, 360, (0.85, 0.66, 0.38), 0.25, 2.2)
    # shelves
    for row in range(4):
        y = 180 + row * 150
        rect(b, 80, y, 700, y + 14, (0.09, 0.07, 0.05), 0.95)
        for i in range(9):
            x = 100 + i * 66
            h = 70 + (i * 37 + row * 23) % 50
            rect(b, x, y - h, x + 44, y, (0.30, 0.24, 0.15), 0.8)
    # counter
    rect(b, 0, 700, W, H, (0.06, 0.045, 0.03), 1.0)
    rect(b, 0, 690, W, 710, (0.18, 0.13, 0.08), 0.8)
    # hanging lamp
    line(b, 1150, 0, 1150, 190, (0.02, 0.02, 0.02), 0.9, 2)
    poly(b, [(1090, 230), (1210, 230), (1240, 190), (1060, 190)], (0.10, 0.08, 0.05), 1.0)
    glow(b, 1150, 240, 150, 90, (0.98, 0.75, 0.40), 0.55, 2.0)
    circle(b, 1150, 226, 16, (0.98, 0.86, 0.60), 0.95)
    vignette(b, 0.55, 2.2)
    save(b, "postoffice")


def boat_night():
    b = new_buf()
    vgrad(b, [(0, (0.012, 0.025, 0.05)), (0.45, (0.04, 0.08, 0.13)), (0.7, (0.07, 0.12, 0.16)), (1, (0.015, 0.03, 0.05))])
    glow(b, 420, 250, 300, 220, (0.55, 0.65, 0.75), 0.18, 2.6)
    fog(b, 330, 120, (0.35, 0.45, 0.55), 0.4, 0.4)
    rect(b, 0, 520, W, H, (0.02, 0.05, 0.07), 1.0)
    for y in range(522, H, 11):
        line(b, 0, y, W, y + 3, (0.10, 0.20, 0.24), 0.28, 1)
    # moon reflection
    for y in range(540, H, 8):
        line(b, 380, y, 470, y, (0.60, 0.68, 0.72), 0.08, 1)
    # pier planks bottom left
    for i in range(6):
        y = 690 + i * 40
        rect(b, 0, y, 620 + i * 30, y + 22, (0.05, 0.04, 0.03), 0.9)
    # boat
    poly(b, [(600, 560), (650, 720), (1210, 740), (1300, 620), (1240, 600), (700, 540)], (0.02, 0.03, 0.04), 1.0)
    rect(b, 760, 430, 1130, 570, (0.03, 0.045, 0.055), 1.0)
    for i in range(4):
        rect(b, 800 + i * 80, 470, 840 + i * 80, 540, (0.75, 0.60, 0.35), 0.55)
    # lantern
    line(b, 700, 540, 700, 380, (0.02, 0.03, 0.04), 0.9, 3)
    circle(b, 700, 382, 26, (0.98, 0.78, 0.42), 0.9)
    glow(b, 700, 382, 190, 160, (0.98, 0.70, 0.35), 0.40, 2.2)
    vignette(b, 0.6, 2.2)
    save(b, "boat")


def police():
    b = new_buf()
    vgrad(b, [(0, (0.02, 0.035, 0.06)), (0.55, (0.04, 0.07, 0.11)), (1, (0.02, 0.03, 0.04))])
    glow(b, 250, 400, 480, 380, (0.75, 0.13, 0.13), 0.32, 2.4)
    glow(b, 1280, 380, 480, 380, (0.16, 0.34, 0.85), 0.34, 2.4)
    fog(b, 500, 160, (0.40, 0.45, 0.52), 0.36, 1.5)
    rect(b, 0, 650, W, H, (0.02, 0.035, 0.045), 1.0)
    for y in range(652, H, 10):
        line(b, 0, y, W, y + 4, (0.16, 0.20, 0.26), 0.28, 1)
    for i in range(80):
        x = (i * 233 + 40) % W
        y = (i * 97) % 650
        line(b, x, y, x - 10, y + 60, (0.55, 0.62, 0.72), 0.12, 1)
    # distant car silhouette with light bar
    poly(b, [(600, 640), (620, 590), (760, 580), (800, 610), (910, 620), (915, 660), (600, 665)], (0.015, 0.02, 0.025), 1.0)
    rect(b, 668, 566, 742, 578, (0.85, 0.15, 0.15), 0.9)
    rect(b, 744, 566, 796, 578, (0.20, 0.40, 0.95), 0.9)
    glow(b, 700, 572, 130, 70, (0.85, 0.15, 0.15), 0.35, 2.0)
    glow(b, 770, 572, 130, 70, (0.20, 0.40, 0.95), 0.35, 2.0)
    vignette(b, 0.6, 2.3)
    save(b, "police")


def stay():
    b = new_buf()
    vgrad(b, [(0, (0.10, 0.07, 0.045)), (0.55, (0.24, 0.16, 0.09)), (1, (0.06, 0.04, 0.03))])
    glow(b, 1150, 330, 320, 300, (0.98, 0.72, 0.38), 0.42, 2.1)
    # window with night fog
    rect(b, 180, 150, 760, 610, (0.05, 0.09, 0.12), 1.0)
    rect(b, 180, 150, 760, 610, (0.20, 0.32, 0.38), 0.25)
    for i in range(30):
        x = 200 + (i * 97) % 540
        y = 170 + (i * 53) % 420
        line(b, x, y, x - 8, y + 55, (0.55, 0.65, 0.70), 0.10, 1)
    rect(b, 470, 150, 486, 610, (0.05, 0.035, 0.02), 0.95)
    rect(b, 180, 370, 760, 386, (0.05, 0.035, 0.02), 0.95)
    rect(b, 160, 130, 780, 156, (0.07, 0.05, 0.03), 1.0)
    # desk + lamp
    rect(b, 0, 640, W, H, (0.10, 0.065, 0.04), 1.0)
    rect(b, 0, 630, W, 648, (0.22, 0.15, 0.09), 0.7)
    line(b, 1150, 400, 1150, 200, (0.03, 0.025, 0.02), 0.9, 3)
    poly(b, [(1060, 250), (1240, 250), (1270, 190), (1030, 190)], (0.16, 0.10, 0.05), 1.0)
    glow(b, 1150, 270, 210, 130, (0.98, 0.74, 0.40), 0.55, 2.0)
    circle(b, 1150, 250, 14, (1.0, 0.88, 0.60), 0.95)
    # two cups
    circle(b, 930, 650, 34, (0.55, 0.45, 0.32), 0.9)
    circle(b, 930, 646, 26, (0.18, 0.10, 0.05), 0.9)
    circle(b, 1020, 665, 30, (0.50, 0.40, 0.28), 0.9)
    vignette(b, 0.55, 2.2)
    save(b, "stay")


def dawn():
    b = new_buf()
    vgrad(b, [(0, (0.10, 0.14, 0.20)), (0.35, (0.38, 0.34, 0.34)), (0.52, (0.78, 0.55, 0.38)), (0.62, (0.95, 0.72, 0.48)), (0.7, (0.35, 0.28, 0.24)), (1, (0.08, 0.10, 0.12))])
    glow(b, 1050, 560, 520, 280, (1.0, 0.78, 0.50), 0.55, 2.0)
    circle(b, 1050, 585, 42, (1.0, 0.92, 0.72), 0.85)
    # sea
    rect(b, 0, 630, W, H, (0.12, 0.14, 0.16), 1.0)
    for y in range(632, H, 5):
        t = (y - 630) / (H - 630)
        w = 26 + t * 210
        alpha = 0.16 * (1.0 - t * 0.65)
        seg = 18 + int(t * 40)
        for k in range(-4, 5):
            cx = 1050 + k * (seg + 9)
            line(b, cx - seg / 2, y, cx + seg / 2, y + 1, (0.98, 0.78, 0.52), alpha, 1)
    # headland silhouette
    poly(b, [(0, 720), (260, 680), (430, 700), (520, 740), (0, 780)], (0.02, 0.03, 0.04), 1.0)
    # tiny figures
    line(b, 760, 690, 760, 672, (0.02, 0.03, 0.04), 0.9, 3)
    circle(b, 760, 666, 6, (0.02, 0.03, 0.04), 1.0)
    line(b, 800, 692, 800, 674, (0.02, 0.03, 0.04), 0.9, 3)
    circle(b, 800, 668, 6, (0.02, 0.03, 0.04), 1.0)
    vignette(b, 0.5, 2.1)
    save(b, "dawn")


def main():
    menu()
    harbor()
    letter()
    rain_window()
    postmark()
    lighthouse()
    postoffice()
    boat_night()
    police()
    stay()
    dawn()


if __name__ == "__main__":
    main()
