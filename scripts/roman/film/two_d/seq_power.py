"""POWER & DATA: 12 s. Sunlight on the array's cells becomes current that runs to the
bus and out to the instruments, the telescope and the antenna; a zoom into one WFI pixel
(photon -> HgCdTe -> electron -> indium bump -> silicon readout -> a number); then the
data runs to the high-gain antenna and down to the three ground stations."""
import math, random
import numpy as np
from lib import *
import elev, earth

N = 360
VIEW = [(0.0, -1.45, 6.35, 80), (5.25, -1.45, 6.35, 80), (6.35, 0.80, 3.386, 2400),
        (8.3, 0.80, 3.386, 2400), (9.4, -1.2, 4.6, 92), (12.0, -1.27, 4.55, 90)]

# harness, model (y, z): two feeds off the array's rows, down the barrel's flank to the bus
FEEDS = [[(-2.28, 6.35), (-1.84, 6.35), (-1.84, 2.90), (-1.40, 2.45), (-1.40, 1.62), (-1.00, 1.22)],
         [(-2.28, 3.55), (-1.89, 3.55), (-1.89, 2.86), (-1.45, 2.41), (-1.45, 1.58), (-1.02, 1.16)]]
PBOX = (-1.0, 0.85, -0.3, 1.35)
DIST = {
    "wfi": [(-0.3, 1.08), (0.55, 1.08), (0.55, 1.78), (0.72, 1.92)],
    "cgi": [(-0.3, 1.20), (0.25, 1.20), (0.25, 1.92)],
    "tel": [(-0.62, 1.35), (-0.62, 1.70), (-0.98, 2.40), (-0.98, 4.55), (-1.22, 5.05), (-1.22, 5.34)],
    "hga": [(-1.0, 0.95), (-1.69, 0.72), (-2.05, 0.58), (-3.42, 0.90)],
}
DATA_PATH = [(0.80, 3.38), (0.80, 3.30), (0.98, 3.30), (0.98, 0.72), (0.0, 0.72), (-1.69, 0.72),
             (-2.05, 0.60), (-3.42, 0.92), (-3.70, 0.91), (-4.02, 0.91)]
SUN_Z = np.linspace(2.36, 7.50, 15)
CELL_Z = np.arange(2.27, 7.62, 0.12)
EARTH = (390, 560, 118)


def offset(path, d):
    """A parallel copy of a polyline, d metres to its left."""
    out = []
    for i, p in enumerate(path):
        a = path[max(0, i - 1)]; b = path[min(len(path) - 1, i + 1)]
        dx, dy = b[0] - a[0], b[1] - a[1]
        n = math.hypot(dx, dy) or 1
        out.append((p[0] - dy / n * d, p[1] + dx / n * d))
    return out


def pulses(scr, t, t0, speed, gap, color, n=6, op=1.0, tail=60, r=2.6):
    """A stream of pulses along a screen polyline, starting at t0."""
    base, glow = [], []
    cum = cumlen(scr)
    L = cum[-1]
    if t < t0 or L < 2:
        return base, glow
    head = (t - t0) * speed
    for k in range(n):
        d = head - k * gap
        if d <= 0:
            break
        if d - tail > L:
            continue
        b, g = photon(scr, d, tail, color, r, op * (1 - 0.1 * k), 1.6, cum, 5)
        base += b; glow += g
    return base, glow


# ---------------------------------------------------------------- the pixel --
P = 330
CX = [960 - P, 960, 960 + P]
Y_TOP, Y_JN, Y_ABS, Y_BUMP0, Y_BUMP1, Y_ROIC0, Y_ROIC1 = 300, 470, 540, 552, 640, 652, 868
_r = random.Random(3)
# photon arrivals in the centre pixel: a few, then a stream
ARRIVE = [6.55, 6.85, 7.05, 7.22, 7.38, 7.52, 7.64, 7.75, 7.85, 7.94, 8.02, 8.09, 8.15, 8.21]
PHOTONS = [(ta, _r.uniform(-0.28, 0.28) * P, _r.uniform(340, 470), 0) for ta in ARRIVE]
PHOTONS += [(ta, _r.uniform(-0.28, 0.28) * P, _r.uniform(340, 470), side) for side in (-1, 1)
            for ta in (6.95 + 0.37 * side + _r.uniform(0, 0.2), 7.6 + _r.uniform(0, 0.3))]
T_FALL, T_DRIFT, T_STACK = 0.30, 0.28, 0.42


def bump_shape(cx, w=0.46 * P):
    pts = []
    for s in np.linspace(0, 1, 16):
        y = Y_BUMP0 + (Y_BUMP1 - Y_BUMP0) * s
        bulge = 1 + 0.12 * math.sin(math.pi * s)
        pts.append((cx + w / 2 * bulge, y))
    for s in np.linspace(1, 0, 16):
        y = Y_BUMP0 + (Y_BUMP1 - Y_BUMP0) * s
        bulge = 1 + 0.12 * math.sin(math.pi * s)
        pts.append((cx - w / 2 * bulge, y))
    return pts


def electron_path(cx, x0, y0):
    return [(cx + x0, y0), (cx + x0 * 0.4, Y_JN + 30), (cx, Y_ABS + 6), (cx, Y_BUMP1 + 6), (cx, 712), (cx + 52, 712), (cx + 52, 748)]


def pixel(t, op):
    base, glow = [], []
    if op <= 0.003:
        return base, glow
    x0, x1 = CX[0] - P / 2, CX[2] + P / 2
    # light region above
    # passivation + absorber
    base.append(poly(rect(x0, Y_TOP - 10, x1, Y_TOP), "#8a90a0", 0.18 * op, INK, 1.0, 0.35 * op))
    base.append(poly(rect(x0, Y_TOP, x1, Y_ABS), "#2a2340", 0.92 * op, INK, 1.3, 0.5 * op))
    for k in range(-30, 60):                       # crystal hatch
        a = x0 + k * 22
        seg_ = [(a, Y_ABS), (a + (Y_ABS - Y_TOP) * 0.6, Y_TOP)]
        base.append(pl(seg_, "#ffffff", 0.7, 0.035 * op))
    # pixel boundaries (dashed) and n-type implants with their junctions
    for i, cx in enumerate(CX):
        if i:
            base.append(pl([(cx - P / 2, Y_TOP), (cx - P / 2, Y_ABS)], INK, 1.0, 0.22 * op, "4 6"))
        imp = [(cx - 0.3 * P, Y_ABS)] + [(cx + 0.3 * P * math.cos(a), Y_ABS - 62 * math.sin(a)) for a in np.linspace(math.pi, 0, 30)] + [(cx + 0.3 * P, Y_ABS)]
        base.append(poly(imp, "#4b3f70", 0.9 * op))
        base.append(pl(imp, "#c9c2e8", 1.2, 0.45 * op))
    # contacts, indium bumps, underfill, ROIC pads
    base.append(poly(rect(x0, Y_BUMP0, x1, Y_ROIC0), "#ffffff", 0.025 * op))
    for cx in CX:
        base.append(poly(rect(cx - 0.21 * P, Y_ABS, cx + 0.21 * P, Y_BUMP0), "#c8cdd4", 0.55 * op, INK, 1.0, 0.5 * op))
        bs = bump_shape(cx)
        base.append(poly(bs, "#a7aeb8", 0.5 * op, "#e6eaef", 1.2, 0.6 * op))
        base.append(pl([(cx - 0.12 * P, Y_BUMP0 + 14), (cx - 0.13 * P, Y_BUMP1 - 14)], "#ffffff", 2.0, 0.18 * op))  # sheen
        base.append(poly(rect(cx - 0.21 * P, Y_BUMP1, cx + 0.21 * P, Y_ROIC0), "#c8cdd4", 0.5 * op, INK, 1.0, 0.5 * op))
    # silicon readout: metal layers, a unit cell per pixel, the column bus
    base.append(poly(rect(x0, Y_ROIC0, x1, Y_ROIC1), "#11161c", 0.95 * op, INK, 1.3, 0.5 * op))
    for k, y in enumerate((676, 690, 830, 846)):
        base.append(pl([(x0 + 8, y), (x1 - 8, y)], "#8fa0b4", 0.8, 0.13 * op, "18 6" if k % 2 else None))
    for cx in CX:
        base.append(pl([(cx, Y_ROIC0), (cx, 712)], INK, 1.2, 0.5 * op))           # via
        base.append(pl([(cx - 18, 712), (cx + 52, 712)], INK, 1.2, 0.5 * op))
        base.append(poly(rect(cx - 26, 700, cx - 10, 724), "#ffffff", 0.05 * op, INK, 1.1, 0.5 * op))  # transistor
        base.append(pl([(cx + 52, 712), (cx + 52, 742)], INK, 1.2, 0.5 * op))
        base.append(pl([(cx + 38, 742), (cx + 66, 742)], INK, 1.6, 0.6 * op))      # capacitor
        base.append(pl([(cx + 38, 752), (cx + 66, 752)], INK, 1.6, 0.6 * op))
        base.append(pl([(cx + 52, 752), (cx + 52, 800), (cx + 130, 800)], INK, 1.0, 0.35 * op))
    base.append(pl([(CX[0] + 130, 800), (x1 + 40, 800), (x1 + 40, 760), (1560, 760)], INK, 1.0, 0.35 * op))
    # incoming light from above
    base.append(poly([(CX[1] - 0.32 * P, 130), (CX[1] + 0.32 * P, 130), (CX[1] + 0.3 * P, Y_TOP - 10), (CX[1] - 0.3 * P, Y_TOP - 10)],
                     LIGHT, 0.035 * op * ease(seg(t, 6.4, 6.9))))
    # photons -> electrons
    arrived = 0
    for ta, dx, yabs, side in PHOTONS:
        cx = CX[1 + side]
        w = 0.55 if side else 1.0
        fall = seg(t, ta - T_FALL, ta)
        if 0 < fall < 1:
            y = 110 + (yabs - 110) * ease_in(fall) ** 0.8
            b, g = photon([(cx + dx, 90), (cx + dx, yabs)], y - 90, 70, LIGHT, 3.2, op * w, 2.0)
            base += b; glow += g
        fl = 1 - seg(t, ta, ta + 0.35)
        if t >= ta and fl > 0:
            glow.append(circ(cx + dx, yabs, 12 * (1.2 - fl), LIGHT, 0.7 * fl * op * w))
            # the hole drifts up and fades
            base.append(circ(cx + dx, yabs - 30 * (1 - fl), 4.2, None, 0, INK, 1.2, 0.7 * fl * op * w))
        ep = electron_path(cx, dx, yabs)
        u = seg(t, ta, ta + T_DRIFT + T_STACK)
        if 0 < u < 1:
            cum = cumlen(ep)
            d = cum[-1] * ease(u)
            b, g = photon(ep, d, 34, POWER, 2.8, op * w, 1.6, cum, 5)
            base += b; glow += g
        if u >= 1 and side == 0:
            arrived += 1
    # charge on the centre pixel's capacitor
    q = clamp(arrived / len(ARRIVE))
    if q > 0:
        cx = CX[1]
        base.append(poly(rect(cx + 36, 742, cx + 68, 752), POWER, (0.15 + 0.5 * q) * op))
        glow.append(poly(rect(cx + 36, 742, cx + 68, 752), POWER, 0.5 * q * op))
    # the number: counts electron by electron, then the stream runs it up
    first = sum(1 for ta in ARRIVE if t >= ta + T_DRIFT + T_STACK)
    stream = ease(seg(t, 7.6, 8.55))
    dn = int(first + stream * 2847 * clamp((first - 4) / 10))
    dn = min(dn, 2847) if t < 8.55 else 2847
    rd = ease(seg(t, 6.6, 7.0))
    base.append(poly(rect(1560, 728, 1790, 792), "#0d1418", 0.9 * op * rd, DATA, 1.2, 0.5 * op * rd))
    base.append(text(1675, 772, f"{dn:05d}", 34, 0.95 * op * rd, "middle", DATA, MONO, 6))
    glow.append(text(1675, 772, f"{dn:05d}", 34, 0.35 * op * rd, "middle", DATA, MONO, 6))
    # labels: a pitch dimension, then the stack, all on the left
    pd = win(t, 6.35, 7.55, 0.45, 0.4) * op
    if pd > 0:
        a, b = CX[1] - P / 2, CX[1] + P / 2
        base.append(pl(trunc([(a, 262), (b, 262)], ease(pd * 1.5)), INK, 1.0, 0.5 * pd))
        base.append(pl([(a, 254), (a, 270)], INK, 1.0, 0.5 * pd))
        base.append(pl([(b, 254), (b, 270)], INK, 1.0, 0.5 * pd))
        base.append(text((a + b) / 2, 244, "10 µm", 20, 0.62 * ease(seg(pd, 0.35, 1)), "middle"))
    lx = x0 - 90
    base += label((x0, 420), "HgCdTe", win(t, 6.7, 9.0, 0.45, 0.5) * op, side=-1, lx=lx)
    base += label((CX[0] - 0.24 * P, 596), "INDIUM", win(t, 7.2, 9.0, 0.45, 0.5) * op, side=-1, lx=lx)
    base += label((x0, 760), "SILICON READOUT", win(t, 7.65, 9.0, 0.45, 0.5) * op, side=-1, lx=lx)
    return base, glow


# ------------------------------------------------------------------- frame --
def frame(t):
    fade = ease(seg(t, 0.0, 0.4))
    view = view_keys(t, VIEW)
    e_op = 1 - ease(seg(t, 5.85, 6.45)) + ease(seg(t, 8.6, 9.1))
    e_op = clamp(e_op)
    base, glow = [], []
    if e_op > 0.003:
        base += elev.draw(view, t, t0=0.1, spread=1.25, dur=0.6, gain={k: e_op for k in
                          ("bus", "ic", "oba", "dac", "sass", "liss", "hga", "pm", "sm", "aom", "tca", "wfi", "cgi", "wheel", "fpa")})
        # ---- sunlight from the left: the Sun is off frame, its glow on the edge
        sun = ease(seg(t, 0.9, 1.9)) * e_op * (1 - ease(seg(t, 5.2, 6.0)))
        if sun > 0.003:
            base.append(f'<circle cx="-120" cy="560" r="520" fill="url(#sun)" opacity="{sun:.3f}"/>')
        slab_x = view.p(-2.31, 0)[0]
        for k, z in enumerate(SUN_Z):
            Y = view.p(0, z)[1]
            ray = [(-40, Y), (slab_x, Y)]
            t0 = 1.15 + 0.045 * ((k * 7) % 5) / 4          # a plane wave, a little ragged
            lit = ease(seg(t, t0, t0 + 0.9))
            base.append(pl(trunc(ray, lit), LIGHT, 1.0, 0.22 * sun))
            b, g = pulses(ray, t, t0, 1150, 420, LIGHT, 5, 0.9 * sun, 90, 2.6)
            base += b; glow += g
        # ---- cells: light up gold where the light lands, then turn to current
        for k, z in enumerate(CELL_Z):
            hit = seg(t, 1.95 + 0.004 * k, 2.25 + 0.004 * k)
            if hit <= 0:
                continue
            gold = 1 - seg(t, 2.6 + 0.012 * k, 3.1 + 0.012 * k)
            a, b_ = view.p(-2.31, z), view.p(-2.25, z)
            col = LIGHT if gold > 0.5 else POWER
            o = (0.35 + 0.5 * hit) * e_op
            base.append(pl([a, b_], col, 1.6, o))
            glow.append(pl([a, b_], col, 1.8, 0.45 * o))
        # ---- harness: feeds to the bus, then out
        hw = ease(seg(t, 2.3, 3.2)) * e_op
        feeds_scr = []
        for f in FEEDS:
            for dd in (0.0, 0.035):
                s_ = view.pts(offset(f, dd))
                feeds_scr.append(s_)
                base.append(pl(trunc(s_, hw), POWER, 1.0, 0.22 * e_op))
        for k, s_ in enumerate(feeds_scr):
            b, g = pulses(s_, t, 2.7 + 0.08 * k, 330, 130, POWER, 9, 0.95 * e_op * (1 - ease(seg(t, 5.3, 5.9))), 34, 2.4)
            base += b; glow += g
        # the power box in the bus
        charge = ease(seg(t, 3.25, 3.9)) * e_op
        bx = view.pts(rect(*PBOX))
        base.append(poly(bx, "#ffffff", 0.04 * e_op, INK, 1.2, 0.5 * e_op * ease(seg(t, 0.6, 1.2))))
        if charge > 0:
            base.append(poly(bx, POWER, 0.16 * charge))
            glow.append(poly(bx, POWER, 0.25 * charge))
        for k, (nm, path) in enumerate(DIST.items()):
            s_ = view.pts(path)
            dw = ease(seg(t, 3.75 + 0.12 * k, 4.4 + 0.12 * k)) * e_op
            base.append(pl(trunc(s_, dw), POWER, 1.0, 0.22 * e_op, "3 4" if nm == "cgi" else None))
            b, g = pulses(s_, t, 3.95 + 0.12 * k, 300, 110, POWER, 10, 0.9 * e_op * (1 - ease(seg(t, 5.3, 5.9))), 30, 2.3)
            base += b; glow += g
        # the push-in's destination: the WFI focal plane lights up
        fp = win(t, 5.15, 6.5, 0.5, 0.4) * e_op
        if fp > 0:
            bar = view.pts(rect(0.725, 3.380, 0.875, 3.392))
            base.append(poly(bar, LIGHT, 0.5 * fp))
            glow.append(poly(bar, LIGHT, 0.6 * fp))
        # labels
        base += label(view.p(-2.31, 7.60), "3,902 CELLS", win(t, 2.4, 4.7, 0.5, 0.5) * e_op, side=-1, gap=60, dy=-34)
        base += label(view.p(-0.3, 1.1), "4 KW", win(t, 3.55, 5.6, 0.5, 0.5) * e_op, lx=view.p(1.98, 0)[0] + 60)
        base += label(view.p(-0.98, 3.6), "32,000 WIRES", win(t, 4.3, 5.75, 0.5, 0.45) * e_op, lx=view.p(1.98, 0)[0] + 60)
        # ---- data: the WFI to the bus to the antenna, and down to Earth
        dop = ease(seg(t, 9.0, 9.6)) * e_op
        if dop > 0:
            ds = view.pts(DATA_PATH)
            base.append(pl(trunc(ds, ease(seg(t, 9.0, 9.9))), DATA, 1.0, 0.25 * dop))
            b, g = pulses(ds, t, 9.15, 520, 70, DATA, 40, 0.95 * dop, 22, 2.4)
            base += b; glow += g
            # the beam to Earth
            ex, ey, er = EARTH
            feed = view.p(-4.02, 0.91)
            bo = ease(seg(t, 9.75, 10.4)) * dop
            eo = ease(seg(t, 9.3, 10.0)) * e_op
            b, g = earth.draw(ex, ey, er, eo)
            base += b; glow += g
            if bo > 0:
                top, bot = view.p(-4.08, 1.72), view.p(-4.08, 0.10)
                base.append(poly([top, bot, (ex + 0.25 * er, ey + 0.9 * er), (ex + 0.25 * er, ey - 0.9 * er)], DATA, 0.035 * bo))
                for k in range(7):                       # wavefronts leaving the dish
                    ph = ((t - 9.75) * 0.9 + k / 7) % 1.0
                    rr = 30 + ph * (feed[0] - ex - er * 0.6)
                    spread = 0.42 * (1 - 0.5 * ph)            # the arcs narrow as the beam forms
                    wv = arc(feed[0], feed[1], rr, math.pi - spread, math.pi + spread, 24)
                    base.append(pl(wv, DATA, 1.2, 0.5 * bo * math.sin(math.pi * ph)))
                    glow.append(pl(wv, DATA, 1.6, 0.25 * bo * math.sin(math.pi * ph)))
                for i in range(3):                     # packets to each station in turn
                    (sx, sy), c = earth.station_xy(i, ex, ey, er)
                    link = [feed, (sx, sy)]
                    t0 = 10.15 + 0.33 * i
                    b, g = pulses(link, t, t0, 620, 230, DATA, 8, 0.85 * bo, 26, 2.2)
                    base += b; glow += g
                    on = ease(seg(t, t0 + 0.55, t0 + 0.8)) * eo
                    base.append(circ(sx, sy, 3.2, DATA, on))
                    glow.append(circ(sx, sy, 5, DATA, 0.8 * on))
                    for j in range(2):
                        ph = ((t - t0 - 0.6) * 0.8 + j * 0.5) % 1.0 if t > t0 + 0.6 else -1
                        if ph >= 0:
                            base.append(circ(sx, sy, 4 + 22 * ph, None, 0, DATA, 1.0, 0.6 * (1 - ph) * on))
            mid = ((feed[0] + ex + er) / 2, (feed[1] + ey) / 2 - 6)
            ml = win(t, 10.1, 13, 0.5, 0.3) * dop
            base.append(text(mid[0], mid[1] - 64, "500 Mb/s", 20, 0.62 * ml, "middle"))
            el = win(t, 10.7, 13, 0.5, 0.3) * dop
            base.append(text(ex, ey + er + 52, "1.4 TB / DAY", 20, 0.62 * el, "middle"))
    px = win(t, 6.05, 8.95, 0.5, 0.6)
    b, g = pixel(t, px)
    base += b; glow += g
    return base, glow, fade
