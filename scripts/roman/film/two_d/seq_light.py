"""LIGHT: 12 s. The elevation draws on; starlight falls on the primary, the secondary
sends it back through the primary's hole to focus at FM1, the aft optics fold it into
the WFI; then an exploded view: the element wheel turns a slot and the mosaic fills."""
import math, random
import numpy as np
from lib import *
import elev

N = 360
PATHS = elev.ray_paths()
VIEW = [(0.0, -0.75, 6.35, 80), (3.8, -0.75, 6.35, 80), (5.6, 0.30, 4.20, 470),
        (6.7, 0.42, 4.12, 520), (7.9, 0.80, 3.70, 1150)]
FRONT = [(1.7, 0.0), (3.0, 1.0), (3.55, 2.0), (4.45, 3.0), (4.85, 4.0), (5.25, 5.0),
         (5.85, 6.0), (6.45, 7.0), (7.0, 8.0), (7.4, 9.0)]
TRAIN = [(0.0, 1.0), (0.85, 0.62), (1.7, 0.5), (2.55, 0.42)]
MIRRORS = {1: "pm", 2: "sm", 4: "FM1", 5: "FM2", 6: "TM", 7: "FOLD"}


def s_front(t):
    return mono(t, FRONT) if t >= FRONT[0][0] else -1.0


def d_of(cum, s):
    if s <= 0:
        return 0.0
    i = int(math.floor(s))
    if i >= len(cum) - 1:
        return cum[-1]
    return cum[i] + (s - i) * (cum[i + 1] - cum[i])


def at_s(path, s):
    i = int(math.floor(s)); i = min(i, len(path) - 2)
    u = s - i
    a, b = path[i], path[i + 1]
    return (a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u)


def fold_mirrors(view, op):
    """FM1, FM2, the tertiary and the WFI fold, oriented by the beam they turn."""
    out = []
    nodes = [(0.0, elev.F_Z)] + elev.POST
    for i, nm in ((1, "FM1"), (2, "FM2"), (3, "TM"), (4, "FOLD")):
        tg, n = elev.mirror_tangent(nodes[i - 1], nodes[i], nodes[i + 1])
        half = elev.POST_HALF[i - 1] * 1.45 + 0.02
        cx, cy = nodes[i]
        if nm == "TM":   # concave: a shallow arc
            pts = [(cx + tg[0] * u * half + n[0] * 0.25 * (u * half) ** 2 / half * 0.4,
                    cy + tg[1] * u * half + n[1] * 0.25 * (u * half) ** 2 / half * 0.4) for u in np.linspace(-1, 1, 15)]
        else:
            pts = [(cx - tg[0] * half, cy - tg[1] * half), (cx + tg[0] * half, cy + tg[1] * half)]
        # a thin backing behind each face
        back = [(x - n[0] * 0.018, y - n[1] * 0.018) for x, y in pts]
        out.append(pl(view.pts(back), INK, 1.0, 0.3 * op))
        out.append(pl(view.pts(pts), "#eef2f6", 2.0, 0.85 * op))
    return out


# ------------------------------------------------------- exploded focal plane --
PSI, PHI = math.radians(-14), math.radians(50)
PITCH, ACT = 0.048, 0.0409
WHEEL_R, SLOT_R, SLOT_D, WHEEL_H = 0.16, 0.115, 0.054, 0.22
FILTERS = ["F062", "F087", "F106", "F129", "F158", "F184", "F213", "F146", "GRISM", "PRISM", "DARK"]
TINT = ["#d9a46a", "#c47a8a", "#9a7ac4", "#6f8fd0", "#5fb0c8", "#5cc49a", "#8fc46a", "#c4b46a", "#a0a8b8", "#b8a0b8", "#0a0a0c"]
ACTIVE0 = 4


def proj(u, v, h, S, Xc, Yc):
    x1 = u * math.cos(PSI) - v * math.sin(PSI)
    y1 = u * math.sin(PSI) + v * math.cos(PSI)
    return (Xc + S * x1, Yc - S * (h * math.cos(PHI) + y1 * math.sin(PHI)))


def detectors():
    out = []
    for i in range(18):
        col, row = i % 6, i // 6
        uu = col - 2.5
        cu, cv = uu * PITCH, (row - 1) * PITCH + 0.0037 * uu * uu
        rot = math.radians(-2.2 * uu)
        out.append((cu, cv, rot, math.hypot(cu, cv)))
    return out


DETS = detectors()
RANK = sorted(range(18), key=lambda i: DETS[i][3])
_rng = random.Random(7)
STARS = [[(_rng.uniform(-0.48, 0.48), _rng.uniform(-0.48, 0.48), _rng.random() ** 3) for _ in range(34)] for _ in range(18)]


def square(cu, cv, rot, half, h, P):
    c, s = math.cos(rot), math.sin(rot)
    pts = []
    for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1), (-1, -1)):
        x, y = a * half, b * half
        pts.append(P(cu + x * c - y * s, cv + x * s + y * c, h))
    return pts


def oblique(t, op):
    base, glow = [], []
    if op <= 0.003:
        return base, glow
    sc = 0.9 + 0.1 * ease(seg(t, 7.65, 8.9))
    S, Xc, Yc = 2050 * sc, 960, 820
    P = lambda u, v, h: proj(u, v, h, S, Xc, Yc)
    # wheel turn: one slot, with a detent
    turn = detent(seg(t, 8.85, 9.75))
    moving = math.sin(math.pi * seg(t, 8.85, 9.6))
    theta = 2 * math.pi / 11 * turn
    wv = SLOT_R                      # wheel centre sits back so the active slot is over the mosaic
    # through-put of the beam during the move (a slot edge crosses it)
    thru = 1 - 0.7 * moving
    # ---- mosaic
    for i, (cu, cv, rot, r) in enumerate(DETS):
        k = RANK.index(i)
        L = ease(seg(t, 9.6 + 0.05 * k, 10.5 + 0.05 * k))
        pkg = square(cu, cv, rot, 0.0235, 0, P)
        act = square(cu, cv, rot, ACT / 2, 0, P)
        base.append(poly(pkg, "#ffffff", 0.025 * op, INK, 1.0, 0.32 * op))
        base.append(poly(act, "#1d1634", 0.95 * op, INK, 1.2, 0.55 * op))
        if L > 0:
            base.append(poly(act, LIGHT, 0.07 * L * op))
            c, s_ = math.cos(rot), math.sin(rot)
            for (x, y, b) in STARS[i]:
                vis = clamp((L - b * 0.5) * 2.2)
                if vis <= 0:
                    continue
                X, Y = P(cu + (x * c - y * s_) * ACT, cv + (x * s_ + y * c) * ACT, 0)
                rr = 0.7 + 1.8 * b
                col = "#ffffff" if b > 0.3 else "#ffe9c4"
                base.append(circ(X, Y, rr, col, (0.45 + 0.55 * b) * vis * op))
                if b > 0.25:
                    glow.append(circ(X, Y, rr * 1.4, LIGHT, 0.7 * b * vis * op))
    # ---- light: fanning out from the active slot to the mosaic (under the wheel)
    slot = P(0, 0, WHEEL_H)
    beam = op * (0.5 + 0.5 * thru) * ease(seg(t, 8.0, 8.7))
    fan = beam * thru * ease(seg(t, 8.35, 9.0))
    if fan > 0:
        corners = []
        for (cu, cv, rot, r) in DETS:
            corners += square(cu, cv, rot, ACT / 2, 0, P)[:4]
        hh = hull(corners + [slot])
        base.append(poly(hh, LIGHT, 0.05 * fan))
        for (cu, cv, rot, r) in DETS:
            tgt = P(cu, cv, 0)
            base.append(pl([slot, tgt], LIGHT, 0.9, 0.2 * fan))
            glow.append(pl([slot, tgt], LIGHT, 1.0, 0.06 * fan))
    # ---- element wheel
    wc = (0, wv)
    rim = [P(wc[0] + WHEEL_R * math.cos(a), wc[1] + WHEEL_R * math.sin(a), WHEEL_H) for a in np.linspace(0, 2 * math.pi, 97)]
    rim_lo = [P(wc[0] + WHEEL_R * math.cos(a), wc[1] + WHEEL_R * math.sin(a), WHEEL_H - 0.012) for a in np.linspace(math.pi, 2 * math.pi, 49)]
    base.append(poly(rim, "#0b0d10", 0.92 * op))
    base.append(poly(rim, "#ffffff", 0.03 * op))
    base.append(pl(rim_lo, INK, 1.0, 0.35 * op))
    amber = clamp(moving * 1.4)
    base.append(pl(rim, INK, 1.5, 0.6 * op * (1 - amber)))
    if amber > 0:
        base.append(pl(rim, MECH, 1.8, 0.9 * op * amber))
        glow.append(pl(rim, MECH, 2.0, 0.5 * op * amber))
    hub = [P(wc[0] + 0.022 * math.cos(a), wc[1] + 0.022 * math.sin(a), WHEEL_H) for a in np.linspace(0, 2 * math.pi, 33)]
    base.append(pl(hub, INK, 1.2, 0.5 * op))
    for k in range(11):
        a = -math.pi / 2 + 2 * math.pi * (k - ACTIVE0) / 11 - theta
        sc_ = (wc[0] + SLOT_R * math.cos(a), wc[1] + SLOT_R * math.sin(a))
        ring = [P(sc_[0] + SLOT_D / 2 * math.cos(b), sc_[1] + SLOT_D / 2 * math.sin(b), WHEEL_H) for b in np.linspace(0, 2 * math.pi, 41)]
        spoke = [P(wc[0] + 0.03 * math.cos(a + math.pi / 11), wc[1] + 0.03 * math.sin(a + math.pi / 11), WHEEL_H),
                 P(wc[0] + (WHEEL_R - 0.008) * math.cos(a + math.pi / 11), wc[1] + (WHEEL_R - 0.008) * math.sin(a + math.pi / 11), WHEEL_H)]
        base.append(pl(spoke, INK, 0.8, 0.14 * op))
        dist = math.hypot(sc_[0], sc_[1])                 # from the beam axis
        inbeam = clamp(1 - dist / (SLOT_D * 0.9))
        base.append(poly(ring, TINT[k], (0.9 if k == 10 else 0.32) * op))
        base.append(pl(ring, INK, 1.1, 0.55 * op))
        if FILTERS[k] == "GRISM":
            for j in range(-3, 4):
                yy = j * SLOT_D / 8
                xx = math.sqrt(max(0, (SLOT_D / 2) ** 2 - yy ** 2)) * 0.9
                base.append(pl([P(sc_[0] - xx, sc_[1] + yy, WHEEL_H), P(sc_[0] + xx, sc_[1] + yy, WHEEL_H)], INK, 0.7, 0.35 * op))
        if FILTERS[k] == "PRISM":
            tri = [P(sc_[0] + 0.016 * math.cos(b), sc_[1] + 0.016 * math.sin(b), WHEEL_H) for b in (math.pi / 2, math.pi * 7 / 6, math.pi * 11 / 6, math.pi / 2)]
            base.append(pl(tri, INK, 0.9, 0.5 * op))
        if inbeam > 0 and k != 10:
            base.append(poly(ring, LIGHT, 0.26 * inbeam * beam))
            base.append(poly(ring, TINT[k], 0.3 * inbeam * beam))
            glow.append(poly(ring, LIGHT, 0.3 * inbeam * beam))
    # ---- the shaft from the tertiary, nearer than the wheel: drawn over it
    if beam > 0:
        tops = [P(du, 0.02, 0.95) for du in np.linspace(-0.05, 0.05, 7)]
        base.append(poly([tops[0], tops[-1], slot], LIGHT, 0.045 * beam))
        for tp in tops:
            base.append(pl([tp, slot], LIGHT, 1.0, 0.24 * beam))
            glow.append(pl([tp, slot], LIGHT, 1.2, 0.08 * beam))
    # ---- labels
    lab = []
    a_w = P(wc[0] + WHEEL_R * math.cos(0.15), wc[1] + WHEEL_R * math.sin(0.15), WHEEL_H)
    lab += label(a_w, "FILTER WHEEL", win(t, 8.55, 10.9, 0.5, 0.5) * op, side=1, gap=150)
    a_m = P(3 * PITCH + 0.02, 0.0, 0)
    lab += label(a_m, "18 DETECTORS · 300 MP", win(t, 9.95, 13.0, 0.55, 0.3) * op, side=1, gap=120)
    return base + lab, glow


# ------------------------------------------------------------------- frame --
def frame(t):
    fade = ease(seg(t, 0.0, 0.4))
    view = view_keys(t, VIEW)
    e_op = 1 - ease(seg(t, 7.45, 8.2))
    base, glow = [], []
    if e_op > 0.003:
        gain = {g: e_op for g in ("bus", "ic", "oba", "dac", "sass", "liss", "hga", "pm", "sm", "aom", "tca", "wfi", "cgi", "wheel", "fpa")}
        base += elev.draw(view, t, t0=0.15, spread=1.9, dur=0.75, gain=gain)
        base += fold_mirrors(view, e_op * ease(seg(t, 1.9, 2.6)))
        scr = [view.pts(p) for p in PATHS]
        cums = [cumlen(p) for p in scr]
        sf = s_front(t)
        # lit beam behind the front, filled between the outer rays
        if sf > 0:
            for k in range(min(int(math.ceil(sf)), 9)):
                u = clamp(sf - k)
                if k < 2:
                    pairs = ((0, 3), (4, 7))
                else:
                    pairs = ((0, 7),)
                for a, b in pairs:
                    A0, A1 = scr[a][k], at_s(scr[a], k + u)
                    B0, B1 = scr[b][k], at_s(scr[b], k + u)
                    base.append(poly([A0, A1, B1, B0], LIGHT, 0.055 * e_op))
            for r, (p, cum) in enumerate(zip(scr, cums)):
                d = d_of(cum, sf)
                lit = sub(p, 0, d, cum)
                base.append(pl(lit, LIGHT, 1.1, 0.34 * e_op))
                glow.append(pl(lit, LIGHT, 1.1, 0.10 * e_op))
            # photons: the front and a train behind it
            for delay, inten in TRAIN:
                s = s_front(t - delay)
                if s <= 0:
                    continue
                for r, (p, cum) in enumerate(zip(scr, cums)):
                    d = d_of(cum, s)
                    if s >= 9.0 and delay == 0:
                        continue
                    b_, g_ = photon(p, d, 150, LIGHT, 3.0, inten * e_op, 2.0, cum)
                    base += b_; glow += g_
            # mirror flashes as the front arrives
            for node, nm in MIRRORS.items():
                hit = sf - node
                if 0 <= hit < 1.2:
                    fl = (1 - hit / 1.2) ** 2 * e_op
                    if nm in ("pm", "sm"):
                        for it in elev.ITEMS:
                            if it.get("name", "").startswith(nm):
                                pts = view.pts(it["pts"])
                                base.append(pl(pts, LIGHT_HOT, 2.4, 0.8 * fl))
                                glow.append(pl(pts, LIGHT, 2.4, (0.55 if nm == "pm" else 0.3) * fl))
                    else:
                        X, Y = view.p(*elev.POST[node - 4])
                        glow.append(circ(X, Y, 6, LIGHT, 0.9 * fl))
            # the focus
            ff = win(sf, 2.9, 4.4, 0.12, 0.9)
            if ff > 0:
                X, Y = view.p(0.0, elev.F_Z)
                base.append(circ(X, Y, 2.2, LIGHT_HOT, ff * e_op))
                glow.append(circ(X, Y, 5, LIGHT, ff * e_op))
            # coronagraph branch: faint, behind
            cb = ease(seg(t, 4.5, 6.2))
            if cb > 0:
                cp = view.pts(elev.CGI_PATH)
                base.append(pl(trunc(cp, cb), LIGHT, 1.0, 0.2 * e_op, "3 5"))
                cc = cumlen(cp)
                b_, g_ = photon(cp, cc[-1] * cb, 70, LIGHT, 2.2, 0.55 * e_op * (1 - seg(cb, 0.92, 1.0)), 1.4, cc)
                base += b_; glow += g_
        # labels
        def lx(v):
            return v.p(1.98, 0)[0] + 60
        pm_a = view.p(1.2, elev.pm_z(1.2))
        base += label(pm_a, "PRIMARY 2.4 M", win(t, 2.85, 5.0, 0.5, 0.5) * e_op, lx=lx(view))
        sm_a = view.p(0.3875, elev.sm_z(0.31) + 0.1)
        base += label(sm_a, "SECONDARY", win(t, 3.45, 4.75, 0.45, 0.45) * e_op, lx=lx(view))
        nodes = [(0.0, elev.F_Z)] + elev.POST
        tm_a = view.p(elev.TM[0] - 0.16, elev.TM[1] - 0.01)
        base += label(tm_a, "TERTIARY", win(t, 5.75, 7.35, 0.5, 0.5) * e_op, side=-1, gap=150)
    ob = ease(seg(t, 7.65, 8.45))
    b2, g2 = oblique(t, ob)
    base += b2; glow += g2
    return base, glow, fade
