"""A small Earth in orthographic projection: Natural Earth 110m coastlines (from the
app's own data), a thin sunlit crescent, and the three Roman ground stations."""
import json, math, os
from lib import INK, DATA, LIGHT, pl, circ, poly, arc

COAST = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "coast.json")))
# White Sands (NASA, New Mexico), New Norcia (ESA, Western Australia), Misasa (JAXA, Japan)
STATIONS = [(32.50, -106.61), (-31.05, 116.19), (36.13, 138.37)]


def ortho(lat, lon, lat0, lon0):
    p, l, p0, l0 = map(math.radians, (lat, lon, lat0, lon0))
    cosc = math.sin(p0) * math.sin(p) + math.cos(p0) * math.cos(p) * math.cos(l - l0)
    x = math.cos(p) * math.sin(l - l0)
    y = math.cos(p0) * math.sin(p) - math.sin(p0) * math.cos(p) * math.cos(l - l0)
    return x, y, cosc


def draw(cx, cy, r, op, lat0=8.0, lon0=180.0, sun_dx=-1.0, sun_dy=-0.15, coast_op=0.34):
    """Returns (base, glow). The Sun lies toward (sun_dx, sun_dy) on screen, nearly behind
    the Earth as seen from L2, so the disc is night side with a thin lit crescent."""
    base, glow = [], []
    if op <= 0.003:
        return base, glow
    base.append(circ(cx, cy, r, "#08111d", 0.98 * op))
    # coastlines, front hemisphere only
    for line in COAST:
        run = []
        for lon, lat in line:
            x, y, c = ortho(lat, lon, lat0, lon0)
            if c > 0.02:
                run.append((cx + x * r, cy - y * r))
            else:
                if len(run) > 1:
                    base.append(pl(run, "#7f9bb8", 0.8, coast_op * op))
                run = []
        if len(run) > 1:
            base.append(pl(run, "#7f9bb8", 0.8, coast_op * op))
    # the crescent: a lit limb toward the Sun
    n = math.hypot(sun_dx, sun_dy)
    a0 = math.atan2(sun_dy / n, sun_dx / n)
    outer = arc(cx, cy, r, a0 - 1.25, a0 + 1.25, 60)
    k = 0.86
    # inner edge: a smaller circle pushed toward the Sun, so the lit band thins at its tips
    inner = arc(cx + (1 - k) * r * sun_dx / n, cy + (1 - k) * r * sun_dy / n, r * k, a0 + 1.25, a0 - 1.25, 60)
    base.append(poly(outer + inner, "#cfe6ff", 0.5 * op))
    glow.append(poly(outer + inner, "#9fd0ff", 0.45 * op))
    # atmosphere
    base.append(circ(cx, cy, r + 1.5, None, 0, "#8fc4ff", 1.6, 0.35 * op))
    glow.append(circ(cx, cy, r + 2, None, 0, "#6fb0ff", 3.0, 0.4 * op))
    return base, glow


def station_xy(i, cx, cy, r, lat0=8.0, lon0=180.0):
    lat, lon = STATIONS[i]
    x, y, c = ortho(lat, lon, lat0, lon0)
    return (cx + x * r, cy - y * r), c
