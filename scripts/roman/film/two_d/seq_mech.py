"""MECHANICAL: 10 s. (a) The WFI element wheel, face-on, stepping filter to filter on
a detent, its passband lit on a 0.48-2.3 um chart. (b) The secondary mirror on its six
struts: each strut's length is solved from the mirror's pose (shown x1000). (c) The
high-gain antenna's two-axis gimbal holds the dish on Earth while the body turns."""
import math
import numpy as np
from lib import *
import elev, earth

N = 300

# ------------------------------------------------------------- (a) the wheel --
FILTERS = [("F062", 0.48, 0.76), ("F087", 0.76, 0.977), ("F106", 0.927, 1.192), ("F129", 1.131, 1.454),
           ("F158", 1.380, 1.774), ("F184", 1.683, 2.000), ("F213", 1.95, 2.30), ("F146", 0.927, 2.000),
           ("GRISM", 1.00, 1.93), ("PRISM", 0.75, 1.80), ("DARK", None, None)]
TINT = ["#d9a46a", "#c47a8a", "#9a7ac4", "#6f8fd0", "#5fb0c8", "#5cc49a", "#8fc46a", "#c4b46a", "#a0a8b8", "#b8a0b8", "#0a0a0c"]
STEPS = [(0.75, 1.35), (1.55, 2.15), (2.35, 2.95)]   # F106 -> F129 -> F158 -> F184
START = 2
WC, WR, SR, SD = (720, 540), 330, 228, 64
TEETH = 132


def wheel_pos(t):
    """Slots advanced, with a detent at each stop, and how fast it is moving."""
    pos, speed = 0.0, 0.0
    for a, b in STEPS:
        pos += detent(seg(t, a, b))
        if a < t < b:
            speed = max(speed, math.sin(math.pi * seg(t, a, b - 0.12)))
    return pos, speed


def gear(cx, cy, r, n, rot, depth):
    pts = []
    for k in range(n * 4 + 1):
        a = rot + 2 * math.pi * k / (n * 4)
        rr = r + (depth if (k % 4) in (1, 2) else 0)
        pts.append((cx + rr * math.cos(a), cy + rr * math.sin(a)))
    return pts


def section_wheel(t, op):
    base, glow = [], []
    if op <= 0.003:
        return base, glow
    pos, speed = wheel_pos(t)
    rot = -2 * math.pi / 11 * pos                          # slots move anticlockwise into the beam
    active = int(round(START + pos)) % 11
    cx, cy = WC
    amber = clamp(speed * 1.3)
    # the disc, its gear ring, the drive pinion
    disc = arc(cx, cy, WR, 0, 2 * math.pi, 120)
    base.append(poly(disc, "#0c0f13", 0.95 * op))
    base.append(poly(disc, "#ffffff", 0.02 * op))
    ring = gear(cx, cy, WR, TEETH, rot, 7)
    base.append(pl(ring, INK, 1.0, 0.42 * op * (1 - amber)))
    if amber > 0:
        base.append(pl(ring, MECH, 1.2, 0.85 * op * amber))
        glow.append(pl(ring, MECH, 1.4, 0.35 * op * amber))
    base.append(pl(arc(cx, cy, WR - 16, 0, 2 * math.pi, 120), INK, 1.0, 0.3 * op))
    pa = math.radians(-38)
    pr = 46
    px, py = cx + (WR + 7 + pr + 3) * math.cos(pa), cy + (WR + 7 + pr + 3) * math.sin(pa)
    prot = -rot * WR / pr + 0.12
    pg = gear(px, py, pr, 18, prot, 7)
    base.append(poly(pg, "#0c0f13", 0.95 * op))
    base.append(pl(pg, MECH if amber > 0.05 else INK, 1.2, (0.42 + 0.45 * amber) * op))
    if amber > 0:
        glow.append(pl(pg, MECH, 1.4, 0.35 * op * amber))
    base.append(circ(px, py, 10, None, 0, INK, 1.2, 0.5 * op))
    # the motor behind the pinion
    mx, my = px + 70 * math.cos(pa), py + 70 * math.sin(pa)
    base.append(poly(rect(mx - 26, my - 40, mx + 26, my + 40), "#ffffff", 0.03 * op, INK, 1.0, 0.35 * op))
    # hub and its bolts
    base.append(pl(arc(cx, cy, 58, 0, 2 * math.pi, 48), INK, 1.3, 0.55 * op))
    base.append(pl(arc(cx, cy, 20, 0, 2 * math.pi, 32), INK, 1.0, 0.4 * op))
    for k in range(6):
        a = rot + k * math.pi / 3
        base.append(circ(cx + 40 * math.cos(a), cy + 40 * math.sin(a), 3.2, None, 0, INK, 1.0, 0.5 * op))
    # the beam: fixed at the top of the wheel
    bx, by = cx, cy - SR
    # slots, with lightening cut-outs between them
    for k in range(11):
        a = -math.pi / 2 + 2 * math.pi * (k - START) / 11 + rot
        sx, sy = cx + SR * math.cos(a), cy + SR * math.sin(a)
        a2 = a + math.pi / 11
        cut = [(cx + r_ * math.cos(a2 + w_), cy + r_ * math.sin(a2 + w_)) for r_, w_ in
               ((95, -0.12), (150, -0.07), (150, 0.07), (95, 0.12), (95, -0.12))]
        base.append(pl(cut, INK, 1.0, 0.22 * op))
        circle = arc(sx, sy, SD, 0, 2 * math.pi, 48)
        base.append(poly(circle, TINT[k], (0.9 if k == 10 else 0.3) * op))
        base.append(pl(circle, INK, 1.2, 0.55 * op))
        base.append(pl(arc(sx, sy, SD + 7, 0, 2 * math.pi, 48), INK, 0.8, 0.25 * op))   # retaining ring
        name = FILTERS[k][0]
        if name == "GRISM":
            for j in range(-5, 6):
                yy = j * SD / 6
                xx = math.sqrt(max(0, SD * SD - yy * yy)) * 0.92
                base.append(pl([(sx - xx, sy + yy), (sx + xx, sy + yy)], INK, 0.7, 0.32 * op))
        if name == "PRISM":
            tri = [(sx + 26 * math.cos(b), sy + 26 * math.sin(b)) for b in (-math.pi / 2, math.pi / 6, math.pi * 5 / 6, -math.pi / 2)]
            base.append(pl(tri, INK, 1.0, 0.5 * op))
        inbeam = clamp(1 - math.hypot(sx - bx, sy - by) / (SD * 1.1))
        if inbeam > 0 and k != 10:
            base.append(poly(circle, TINT[k], 0.4 * inbeam * op))
            base.append(poly(circle, LIGHT, 0.08 * inbeam * op))
            glow.append(poly(circle, TINT[k], 0.25 * inbeam * op))
    # the beam's footprint marker, fixed
    base.append(pl(arc(bx, by, SD + 16, 0, 2 * math.pi, 64), LIGHT, 1.0, 0.5 * op, "4 6"))
    glow.append(circ(bx, by, SD * 0.6, LIGHT, 0.12 * op))
    # passband chart: every element's band, the one in the beam lit
    x0, x1, y0 = 1210, 1740, 330
    lam = lambda l: x0 + (l - 0.48) / (2.30 - 0.48) * (x1 - x0)
    base.append(pl([(x0, y0 + 330), (x1, y0 + 330)], INK, 1.0, 0.45 * op))
    for l in (0.5, 1.0, 1.5, 2.0):
        base.append(pl([(lam(l), y0 + 330), (lam(l), y0 + 338)], INK, 1.0, 0.45 * op))
    for k, (name, l0, l1) in enumerate(FILTERS[:10]):
        yy = y0 + k * 31
        on = 1.0 if k == active else 0.0
        if k == active and amber > 0:
            on = 1 - amber * 0.6
        base.append(pl([(lam(l0), yy), (lam(l1), yy)], INK, 3.0, 0.18 * op))
        if on > 0:
            base.append(pl([(lam(l0), yy), (lam(l1), yy)], TINT[k], 4.0, 0.95 * on * op))
            glow.append(pl([(lam(l0), yy), (lam(l1), yy)], TINT[k], 4.0, 0.5 * on * op))
            base.append(text(lam(l1) + 16, yy + 7, name, 20, 0.7 * on * op))
    base.append(text(x0, y0 + 366, "0.48", 18, 0.5 * op, "middle"))
    base.append(text(x1, y0 + 366, "2.3 µm", 18, 0.5 * op, "middle"))
    return base, glow


# ---------------------------------------------------------- (b) the hexapod --
HEX = elev.hexapod()
RISE = elev.SM_Z - (elev.PM_Z + 0.22)
FEET = [(f[0], f[1], 0.0) for f, h in HEX]
HEADS = [(h[0], h[1], RISE) for f, h in HEX]
PSI_H, PHI_H, S_H = math.radians(24), math.radians(17), 275
CH = (960, 880)
POSE = [(3.6, (0, 0, 0, 0, 0)), (4.25, (0.07, 0, 0, 0, 0)), (4.85, (0.07, -0.05, 0, 0, 2.4)),
        (5.45, (-0.04, -0.05, 0.05, 2.2, 2.4)), (6.0, (-0.04, 0.03, -0.03, -1.6, -0.8)), (6.55, (0, 0, 0, 0, 0))]


def P3(x, y, z):
    x1 = x * math.cos(PSI_H) - y * math.sin(PSI_H)
    dpt = x * math.sin(PSI_H) + y * math.cos(PSI_H)
    return (CH[0] + S_H * x1, CH[1] - S_H * (z * math.cos(PHI_H) + dpt * math.sin(PHI_H))), dpt


def pose_at(t):
    return keyed(t, POSE)


def head_world(h, pose):
    tx, ty, tz, rx, ry = pose
    rx, ry = math.radians(rx), math.radians(ry)
    x, y, z = h[0], h[1], h[2] - RISE
    y, z = y * math.cos(rx) - z * math.sin(rx), y * math.sin(rx) + z * math.cos(rx)
    x, z = x * math.cos(ry) + z * math.sin(ry), -x * math.sin(ry) + z * math.cos(ry)
    return (x + tx, y + ty, z + RISE + tz)


def platform_pt(pose, x, y, z):
    return head_world((x, y, z + RISE), pose)


def section_hexapod(t, op):
    base, glow = [], []
    if op <= 0.003:
        return base, glow
    pose = pose_at(t)
    pose_b = pose_at(t - 1 / 30)
    L0 = [math.dist(f, h) for f, h in zip(FEET, HEADS)]
    heads = [head_world(h, pose) for h in HEADS]
    heads_b = [head_world(h, pose_b) for h in HEADS]
    dL = [math.dist(f, h) - l for f, h, l in zip(FEET, heads, L0)]
    vL = [abs(math.dist(f, a) - math.dist(f, b)) * 30 for f, a, b in zip(FEET, heads, heads_b)]
    # the forward metering hoop: back half first
    def ring(r, z, a0, a1, n=72):
        return [P3(r * math.cos(a), r * math.sin(a), z)[0] for a in np.linspace(a0, a1, n)]
    back0 = -PSI_H
    for z in (-0.22, 0.0):
        base.append(pl(ring(1.31, z, back0, back0 + math.pi), INK, 1.2, 0.35 * op))
    # the primary inside the hoop, and the light it sends up to the secondary
    pm = ring(1.2, -0.095, 0, 2 * math.pi, 96)
    base.append(poly(pm, "#dfe6ee", 0.07 * op, "#eef2f6", 1.4, 0.55 * op))
    base.append(pl(ring(0.25, -0.22, 0, 2 * math.pi, 40), INK, 1.0, 0.45 * op))
    sm_c = P3(*platform_pt(pose, 0, 0, 0))[0]
    cone = ring(1.2, -0.095, 0, 2 * math.pi, 24)
    for k in range(0, 24, 2):
        base.append(pl([cone[k], sm_c], LIGHT, 0.8, 0.12 * op))
    base.append(poly(hull(cone + [sm_c]), LIGHT, 0.03 * op))
    # struts, back to front
    order = sorted(range(6), key=lambda i: -(P3(*FEET[i])[1] + P3(*heads[i])[1]))
    for i in order:
        f, h = FEET[i], heads[i]
        fs, hs = P3(*f)[0], P3(*h)[0]
        d = [h[k] - f[k] for k in range(3)]
        L = math.sqrt(sum(c * c for c in d))
        sleeve = [P3(f[0] + d[0] * u, f[1] + d[1] * u, f[2] + d[2] * u)[0] for u in (0.0, 0.62 / L)]   # actuator body
        hot = clamp(vL[i] / 0.12)
        ext = clamp(abs(dL[i]) / 0.06)
        base.append(pl([fs, hs], INK, 1.6, 0.6 * op))
        base.append(pl(sleeve, INK, 5.0, 0.35 * op))
        if hot > 0.02 or ext > 0.02:
            o = max(hot, 0.45 * ext)
            base.append(pl([fs, hs], MECH, 1.8, 0.85 * o * op))
            base.append(pl(sleeve, MECH, 5.0, 0.8 * o * op))
            glow.append(pl(sleeve, MECH, 5.0, 0.45 * o * op))
        # the actuator at the foot
        base.append(poly(rect(fs[0] - 9, fs[1] - 13, fs[0] + 9, fs[1] + 5), "#0c0f13", 0.95 * op, MECH if hot > 0.1 else INK, 1.1, (0.5 + 0.4 * hot) * op))
    # hoop: front half
    for z in (-0.22, 0.0):
        base.append(pl(ring(1.31, z, back0 + math.pi, back0 + 2 * math.pi), INK, 1.3, 0.55 * op))
    for a in np.linspace(back0 + math.pi, back0 + 2 * math.pi, 9):
        p0 = P3(1.31 * math.cos(a), 1.31 * math.sin(a), 0)[0]
        p1 = P3(1.31 * math.cos(a), 1.31 * math.sin(a), -0.22)[0]
        base.append(pl([p0, p1], INK, 1.0, 0.25 * op))
    # the secondary: rest position as a ghost, then the mirror where it is
    def sm_outline(pz, r, pose_):
        return [P3(*platform_pt(pose_, r * math.cos(a), r * math.sin(a), pz))[0] for a in np.linspace(0, 2 * math.pi, 64)]
    ghost = sm_outline(0.0, 0.31, (0, 0, 0, 0, 0))
    base.append(pl(ghost, INK, 1.0, 0.3 * op, "4 5"))
    housing_lo = sm_outline(0.04, 0.3875, pose)
    housing_hi = sm_outline(0.24, 0.3875, pose)
    base.append(poly(housing_hi, "#0c0f13", 0.95 * op))
    side = [housing_lo[k] for k in range(16, 49)] + [housing_hi[k] for k in range(48, 15, -1)]
    base.append(poly(side, "#11151a", 0.95 * op, INK, 1.2, 0.5 * op))
    base.append(poly(housing_hi, "#ffffff", 0.03 * op, INK, 1.2, 0.55 * op))
    mirror = sm_outline(0.0, 0.31, pose)
    base.append(poly(mirror, "#dfe6ee", 0.22 * op, "#eef2f6", 1.8, 0.85 * op))
    for k in range(3):                                   # fine-focus drives on top
        a = 2 * math.pi * k / 3 + 0.4
        c0 = P3(*platform_pt(pose, 0.16 * math.cos(a), 0.16 * math.sin(a), 0.24))[0]
        c1 = P3(*platform_pt(pose, 0.16 * math.cos(a), 0.16 * math.sin(a), 0.36))[0]
        base.append(pl([c0, c1], INK, 6.0, 0.4 * op))
    anchor = P3(*platform_pt(pose, 0.39, 0, 0.14))[0]
    base += label(anchor, "×1000", win(t, 4.1, 6.45, 0.45, 0.45) * op, side=1, gap=120)
    return base, glow


# ---------------------------------------------------------- (c) the gimbal --
class RotView:
    """A View that also turns the drawing by beta about the model point (ry, rz)."""

    def __init__(self, cy, cz, s, beta, ry, rz, X0=W / 2, Y0=H / 2):
        self.cy, self.cz, self.s, self.b, self.ry, self.rz, self.X0, self.Y0 = cy, cz, s, beta, ry, rz, X0, Y0

    def p(self, y, z):
        c, s_ = math.cos(self.b), math.sin(self.b)
        dy, dz = y - self.ry, z - self.rz
        y2, z2 = self.ry + dy * c - dz * s_, self.rz + dy * s_ + dz * c
        return (self.X0 + (y2 - self.cy) * self.s, self.Y0 - (z2 - self.cz) * self.s)

    def pts(self, pts):
        return [self.p(y, z) for y, z in pts]


BODY_KEYS = [(6.9, 0.0), (7.9, 11.0), (9.0, -7.0), (9.6, -4.0)]
EARTH_C = (300, 300, 74)


def section_gimbal(t, op):
    base, glow = [], []
    if op <= 0.003:
        return base, glow
    beta = math.radians(keyed(t, BODY_KEYS))
    beta_b = math.radians(keyed(t - 1 / 30, BODY_KEYS))
    v = RotView(-1.7, 1.15, 205, beta, 0.0, 1.4, 1060, 610)
    # the observatory's lower half, turning with the body
    keep = ("bus", "ic", "liss", "oba", "sass", "wfi", "cgi", "fpa", "wheel", "aom", "tca")
    for it in elev.ITEMS:
        if it["grp"] in keep and max(z for _, z in it["pts"]) < 3.0:
            st = elev.STYLE[it["kind"]]
            pts = v.pts(it["pts"])
            if it["kind"] == "fill":
                base.append(poly(pts, "#ffffff", it.get("fop", 0.04) * 0.7 * op))
            base.append(pl(pts, st["color"], it.get("w", st["w"]), st["op"] * it.get("op", 1) * op, st.get("dash")))
    # the boom, rigid with the body
    root, gim = v.p(-2.05, 0.55), v.p(-3.47, 0.90)
    base.append(pl([root, gim], INK, 3.4, 0.6 * op))
    base.append(pl([root, gim], "#0c0f13", 1.4, 0.9 * op))
    # Earth drifts a little as the orbit carries Roman round L2
    ex = EARTH_C[0] + 26 * math.sin(0.5 * (t - 7))
    ey = EARTH_C[1] - 14 * math.sin(0.4 * (t - 7))
    b, g = earth.draw(ex, ey, EARTH_C[2], op, sun_dx=-0.4, sun_dy=-1.0)
    base += b; glow += g
    # azimuth joint on the boom end, elevation hinge beyond it
    bd = (gim[0] - root[0], gim[1] - root[1]); bl = math.hypot(*bd); bu = (bd[0] / bl, bd[1] / bl)
    az_c = (gim[0], gim[1])
    el_c = (gim[0] + bu[0] * 30, gim[1] + bu[1] * 30)
    aim = math.atan2(ey - el_c[1], ex - el_c[0])
    az = 0.9 * math.sin(0.9 * (t - 7)) + 0.4 * beta            # the out-of-plane share of the tracking
    az_b = 0.9 * math.sin(0.9 * (t - 7 - 1 / 30)) + 0.4 * beta_b
    turn = abs(beta - beta_b) * 30
    hot_el = clamp(turn / 0.12)
    hot_az = clamp(abs(az - az_b) * 30 / 0.5)
    # az drum: an ellipse across the boom with stripes that run as it turns
    nrm = (-bu[1], bu[0])
    drum = [(az_c[0] + nrm[0] * 18 * math.cos(a) + bu[0] * 6 * math.sin(a), az_c[1] + nrm[1] * 18 * math.cos(a) + bu[1] * 6 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 40)]
    base.append(poly(drum, "#0c0f13", 0.95 * op, MECH if hot_az > 0.1 else INK, 1.3, (0.5 + 0.45 * hot_az) * op))
    for k in range(6):
        a = az * 2 + k * math.pi / 3
        if math.cos(a) > -0.2:
            sx = math.sin(a) * 18
            p0 = (az_c[0] + nrm[0] * sx - bu[0] * 10, az_c[1] + nrm[1] * sx - bu[1] * 10)
            p1 = (az_c[0] + nrm[0] * sx + bu[0] * 10, az_c[1] + nrm[1] * sx + bu[1] * 10)
            base.append(pl([p0, p1], MECH if hot_az > 0.1 else INK, 1.0, (0.3 + 0.5 * hot_az) * op))
    if hot_az > 0.05:
        glow.append(poly(drum, MECH, 0.25 * hot_az * op))
    base.append(pl([az_c, el_c], INK, 3.0, 0.6 * op))
    base.append(circ(el_c[0], el_c[1], 11, "#0c0f13", 0.95 * op, MECH if hot_el > 0.1 else INK, 1.4, (0.55 + 0.4 * hot_el) * op))
    base.append(circ(el_c[0], el_c[1], 3, INK, 0.7 * op))
    if hot_el > 0.05:
        glow.append(circ(el_c[0], el_c[1], 11, MECH, 0.4 * hot_el * op))
    # the dish, held on Earth: a 1.7 m parabolic bowl seen from the side
    ax = (math.cos(aim), math.sin(aim)); pr = (-ax[1], ax[0])
    S = 205
    vx = (el_c[0] + ax[0] * 0.12 * S, el_c[1] + ax[1] * 0.12 * S)
    bowl = [(vx[0] + ax[0] * (0.38 * (u / 0.85) ** 2) * S + pr[0] * u * S, vx[1] + ax[1] * (0.38 * (u / 0.85) ** 2) * S + pr[1] * u * S) for u in np.linspace(-0.85, 0.85, 41)]
    base.append(poly(bowl, "#ffffff", 0.05 * op))
    base.append(pl(bowl, "#eef2f6", 2.0, 0.85 * op))
    for u in (-0.55, 0.0, 0.55):
        rib = [(vx[0] + ax[0] * (0.38 * (u / 0.85) ** 2 - 0.05) * S + pr[0] * u * S, vx[1] + ax[1] * (0.38 * (u / 0.85) ** 2 - 0.05) * S + pr[1] * u * S), el_c]
        base.append(pl(rib, INK, 1.0, 0.3 * op))
    f = 0.85 ** 2 / (4 * 0.38)
    feed = (vx[0] + ax[0] * f * S, vx[1] + ax[1] * f * S)
    rim_a = bowl[0]; rim_b = bowl[-1]
    base.append(pl([rim_a, feed, rim_b], INK, 1.0, 0.4 * op))
    base.append(circ(feed[0], feed[1], 5, "#0c0f13", 0.95 * op, INK, 1.2, 0.6 * op))
    # line of sight, and data riding it
    los = [feed, (ex, ey)]
    base.append(pl(los, DATA, 1.0, 0.3 * op, "5 7"))
    cum = cumlen(los)
    for k in range(6):
        d = ((t - 7.0) * 420 - k * 120) % (cum[-1] + 200)
        if 0 < d < cum[-1]:
            b, g = photon(los, d, 26, DATA, 2.2, 0.8 * op, 1.4, cum, 5)
            base += b; glow += g
    base += label((el_c[0] + 10, el_c[1] + 10), "EL", win(t, 7.5, 10.5, 0.45, 0.3) * op, side=1, gap=60, dy=40)
    base += label((az_c[0] - 18 * nrm[0], az_c[1] - 18 * nrm[1]), "AZ", win(t, 7.7, 10.5, 0.45, 0.3) * op, side=1, gap=60, dy=70)
    return base, glow


# ------------------------------------------------------------------- frame --
def frame(t):
    fade = ease(seg(t, 0.0, 0.4))
    a_op = 1 - ease(seg(t, 3.25, 3.75))
    b_op = ease(seg(t, 3.45, 3.95)) * (1 - ease(seg(t, 6.55, 7.05)))
    c_op = ease(seg(t, 6.75, 7.25))
    base, glow = [], []
    for fn, o in ((section_wheel, a_op), (section_hexapod, b_op), (section_gimbal, c_op)):
        b, g = fn(t, o)
        base += b; glow += g
    return base, glow, fade
