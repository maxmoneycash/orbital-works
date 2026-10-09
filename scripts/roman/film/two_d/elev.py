"""Roman in side elevation (model y right, z up; sun side, -y, on the left), in metres,
from roman_dims.py and the bounds of the built Blender scene. Plus the optical trace."""
import math
import numpy as np
from lib import rect

# ---------------------------------------------------------------- optics --
PM_Z, PM_R, PM_K, PM_DIA, PM_HOLE = 5.35, 5.76, -1.0, 2.40, 0.25
SM_Z, SM_DIA = 7.746152, 0.62
F_Z = 4.30  # Cassegrain focus, at Fold Mirror 1 (FM1's beam footprint is 3.5 cm)
# Secondary solved as the hyperboloid confocal with the primary's focus and F:
_f1 = PM_Z + PM_R / 2 - SM_Z          # primary focus above the secondary vertex
_f2 = SM_Z - F_Z
SM_R = 2 * _f1 * _f2 / (_f2 - _f1)
SM_K = -((_f2 + _f1) / (_f2 - _f1)) ** 2


def sag(r, R, k):
    c = 1 / R
    return c * r * r / (1 + math.sqrt(max(0.0, 1 - (1 + k) * c * c * r * r)))


def dsag(r, R, k, h=1e-6):
    return (sag(abs(r) + h, R, k) - sag(abs(r) - h, R, k)) / (2 * h) * (1 if r >= 0 else -1)


def pm_z(y):
    return PM_Z + sag(abs(y), PM_R, PM_K)


def sm_z(y):
    return SM_Z + sag(abs(y), SM_R, SM_K)


def _reflect(d, n):
    return d - 2 * np.dot(d, n) * n


def trace(y0, top=14.0):
    """A ray parallel to the boresight at offset y0: [entry, PM hit, SM hit, F]."""
    p = np.array([y0, pm_z(y0)])
    n = np.array([-dsag(y0, PM_R, PM_K), 1.0]); n /= np.linalg.norm(n)
    d = _reflect(np.array([0.0, -1.0]), n)
    t = 0.0
    for _ in range(60):
        q = p + d * t
        f = q[1] - sm_z(q[0])
        t -= f / (d[1] - dsag(q[0], SM_R, SM_K) * d[0])
    q = p + d * t
    return [(y0, top), (p[0], p[1]), (q[0], q[1]), (0.0, F_Z)]


# post-focus path (schematic folds inside the real AOM / WFI envelopes)
FM1 = (0.0, 4.22)
FM2 = (-0.27, 4.22)
TM = (0.10, 3.88)
FOLD = (0.80, 4.52)
WHEEL = (0.798, 3.85)
FPA = (0.80, 3.386)
POST = [FM1, FM2, TM, FOLD, WHEEL, FPA]
POST_HALF = [0.018, 0.05, 0.105, 0.07, 0.042, 0.075]   # beam half-widths at each node
RAYS = [-1.16, -0.92, -0.68, -0.45, 0.45, 0.68, 0.92, 1.16]


def _dir(a, b):
    v = np.array(b) - np.array(a)
    return v / np.linalg.norm(v)


def mirror_tangent(prev, node, nxt):
    """Unit vector along a fold mirror's face: perpendicular to (out - in)."""
    din, dout = _dir(prev, node), _dir(node, nxt)
    n = dout - din
    n /= np.linalg.norm(n)
    return np.array([-n[1], n[0]]), n


def ray_paths():
    """Full model-space polylines for each ray, through every node."""
    nodes = [(0.0, F_Z)] + POST
    tangents = []
    for i, node in enumerate(POST):
        prev = nodes[i]
        nxt = POST[i + 1] if i + 1 < len(POST) else None
        if nxt is None or node == WHEEL:
            tangents.append(np.array([1.0, 0.0]))          # wheel and focal plane: light passes / lands
        else:
            tangents.append(mirror_tangent(prev, node, nxt)[0])
    paths = []
    umax = max(abs(r) for r in RAYS)
    for y0 in RAYS:
        u = y0 / umax
        pts = trace(y0)
        for node, half, tg in zip(POST, POST_HALF, tangents):
            pts.append((node[0] + u * half * tg[0], node[1] + u * half * tg[1]))
        paths.append(pts)
    # uncross: for each node, flip the whole bundle's offsets if that shortens it
    for k in range(4, 4 + len(POST)):
        keep = sum(math.dist(p[k - 1], p[k]) for p in paths)
        flipped = []
        for p, y0 in zip(paths, RAYS):
            node = POST[k - 4]
            fx, fy = 2 * node[0] - p[k][0], 2 * node[1] - p[k][1]
            flipped.append((fx, fy))
        alt = sum(math.dist(p[k - 1], f) for p, f in zip(paths, flipped))
        if alt < keep - 1e-9:
            for p, f in zip(paths, flipped):
                p[k] = f
    return paths


# the coronagraph's pick-off: off the beam just past focus, POMA -> TOMA -> CGI
CGI_PATH = [(0.02, 4.60), (0.60, 4.60), (0.72, 4.15), (0.86, 4.00), (0.90, 2.45)]


# -------------------------------------------------------------- elevation --
# Each item: dict(pts, kind, grp, order). kind: struct | fill | mirror | detail | hidden | dark
ITEMS = []


def add(pts, kind="struct", grp="", order=0.5, **kw):
    ITEMS.append(dict(pts=pts, kind=kind, grp=grp, order=order, **kw))


def hexapod():
    br, tr = 1.31, 0.34
    base_z, top_z = PM_Z + 0.22, SM_Z
    fh, hh = math.radians(38), math.radians(13)
    out = []
    for pc in (270.0, 30.0, 150.0):
        for sg in (-1, 1):
            a_b = math.radians(pc) + sg * fh
            a_t = math.radians(pc) + sg * hh
            out.append(((br * math.cos(a_b), br * math.sin(a_b), base_z), (tr * math.cos(a_t), tr * math.sin(a_t), top_z)))
    return out  # (x, y, z) pairs


def build():
    ITEMS.clear()
    # launch vehicle adapter + bus
    add([(-1.525, 0.0), (1.525, 0.0), (1.475, 0.30), (-1.475, 0.30), (-1.525, 0.0)], "fill", "bus", 0.02)
    add(rect(-1.69, 0.30, 1.69, 1.70), "fill", "bus", 0.05)
    for y in (-1.15, -0.4, 0.4, 1.15):
        add([(y, 0.40), (y, 1.60)], "detail", "bus", 0.12)
    for y0 in (-1.6, 1.38):
        add(rect(y0, 0.48, y0 + 0.22, 1.52), "detail", "bus", 0.14)       # radiator panels
        for k in range(9):
            z = 0.56 + k * 0.115
            add([(y0 + 0.03, z), (y0 + 0.19, z)], "detail", "bus", 0.16, op=0.6)
    for sg in (-1, 1):
        add([(sg * 1.55, 0.30), (sg * 1.62, 0.18), (sg * 1.42, 0.18), (sg * 1.45, 0.30)], "detail", "bus", 0.1)
    # primary structure, open upper bay (z 1.70 - 2.80): longerons on the hex corners
    for y in (-1.69, 0.0, 1.69):
        add([(y, 1.70), (y, 2.80)], "struct", "bus", 0.18)
    for a, b in ((-1.69, 0.0), (0.0, 1.69)):
        add([(a, 1.70), (b, 2.80)], "detail", "bus", 0.2)
        add([(b, 1.70), (a, 2.80)], "detail", "bus", 0.2)
    # instrument carrier deck
    add(rect(-1.60, 2.80, 1.60, 3.35), "fill", "ic", 0.24)
    for y in np.arange(-1.45, 1.5, 0.25):
        add([(y, 2.84), (y + 0.12, 3.31)], "detail", "ic", 0.26, op=0.45)
    # OBA stand (z 2.80 - 4.20): outer longerons and the braced side bays
    for sg in (-1, 1):
        add([(sg * 1.732, 2.80), (sg * 1.732, 4.20)], "struct", "oba", 0.28)
        add([(sg * 1.732, 2.80), (sg * 0.95, 3.50), (sg * 1.732, 4.20)], "detail", "oba", 0.3)
        add([(sg * 0.95, 2.80), (sg * 0.95, 4.20)], "detail", "oba", 0.3, op=0.5)
    add([(-1.732, 4.20), (1.732, 4.20)], "detail", "oba", 0.3)
    # OBA shroud z 4.20 - 7.80: blanketed wall in section, round bore inside
    for sg in (-1, 1):
        wall = [(sg * 1.68, 4.20), (sg * 1.68, 7.68), (sg * 1.78, 7.68), (sg * 1.78, 4.20), (sg * 1.68, 4.20)]
        add(wall, "fill", "oba", 0.34, fop=0.07)
        for z in (4.20, 5.17, 6.58, 7.22):      # external frames
            add(rect(sg * 1.78, z - 0.03, sg * 1.90, z + 0.03), "struct", "oba", 0.36)
        for k in range(6):                      # baffle vanes in the bore
            z = 5.95 + k * 0.32
            add([(sg * 1.68, z), (sg * 1.47, z + 0.05)], "detail", "oba", 0.4)
    # front ring + stepped keel on the sun side
    add([(-2.41, 7.68), (1.86, 7.68), (1.86, 7.80), (-2.41, 7.80), (-2.41, 7.68)], "fill", "oba", 0.42, fop=0.08)
    add([(-2.41, 7.68), (-2.41, 7.36), (-2.10, 7.36), (-2.10, 7.12), (-1.78, 7.12)], "struct", "oba", 0.43)
    # deployable aperture cover: sun-side wall full height, the anti-sun side cut on a slant
    dac = [(-2.38, 7.80), (-2.38, 12.70), (-1.27, 12.70), (-1.27, 11.92), (0.57, 7.80), (-2.38, 7.80)]
    add(dac, "fill", "dac", 0.5, fop=0.018)
    add([(-2.30, 7.86), (-2.30, 12.64)], "detail", "dac", 0.54)                 # ridge boom
    add([(-1.34, 12.62), (-1.34, 11.96), (0.42, 7.86)], "detail", "dac", 0.55)  # eave boom
    for k in range(1, 5):
        z = 7.8 + k * 0.98
        ys = -1.27 + (0.57 + 1.27) * (11.92 - z) / (11.92 - 7.80) if z < 11.92 else -1.27
        add([(-2.38, z), (ys, z)], "detail", "dac", 0.56, op=0.35)
    # solar array sun shield, edge-on: two rows of panels on standoffs
    for z0, z1 in ((2.21, 4.91), (4.95, 7.64)):
        add(rect(-2.31, z0, -2.25, z1), "fill", "sass", 0.6, fop=0.12, kind2="cells")
    for z in (2.55, 3.55, 4.55, 5.35, 6.35, 7.30):
        add([(-2.25, z), (-1.78, z)], "detail", "sass", 0.62)
        add([(-2.25, z), (-1.78, z + 0.28)], "detail", "sass", 0.63, op=0.45)
    # lower instrument sun shade, on the bus
    add(rect(-2.32, 0.05, -2.20, 2.15), "fill", "liss", 0.64, fop=0.06)
    for z in (0.40, 1.25, 1.95):
        add([(-2.20, z), (-1.69, z)], "detail", "liss", 0.65)
    # high-gain antenna: boom, two-axis gimbal, 1.7 m dish (bowl to the Sun/Earth side)
    add([(-2.05, 0.55), (-3.47, 0.90)], "struct", "hga", 0.66, w=2.4)
    dish = [(-3.70 - 0.38 * (dz / 0.85) ** 2, 0.91 + dz) for dz in np.linspace(-0.85, 0.85, 41)]
    add(dish, "mirror", "hga", 0.7, op=0.75)
    add([(-3.66, 0.30), (-3.58, 0.91), (-3.66, 1.52)], "detail", "hga", 0.71)      # back ribs
    add([(-4.06, 0.13), (-4.02, 0.91), (-4.06, 1.69)], "detail", "hga", 0.72, op=0.6)  # feed struts
    add(rect(-4.06, 0.86, -3.98, 0.96), "struct", "hga", 0.72)
    # ---- telescope, in section ------------------------------------------------
    # aft metering structure, primary bipods, stray-light baffle
    add(rect(-1.275, 4.65, 1.275, 4.93), "fill", "pm", 0.74, fop=0.035)
    for y in (-1.0, -0.62, -0.25, 0.25, 0.62, 1.0):
        add([(y, 4.67), (y, 4.91)], "detail", "pm", 0.75)
    for i in range(3):
        a = 2 * math.pi * i / 3
        for sg in (-1, 1):
            add([(1.122 * math.sin(a + sg * 0.18), 4.93), (1.008 * math.sin(a), 5.19)], "detail", "pm", 0.76)
    add([(-0.25, 4.93), (-0.25, 5.88)], "struct", "pm", 0.77)
    add([(0.25, 4.93), (0.25, 5.88)], "struct", "pm", 0.77)
    # primary: lightweighted substrate (honeycomb core) under the conic face
    for sg in (-1, 1):
        ys = np.linspace(sg * PM_HOLE, sg * PM_DIA / 2, 40)
        face = [(y, pm_z(y)) for y in ys]
        add(face, "mirror", "pm", 0.8, w=2.2, name=f"pm{sg}")
        back = [(sg * PM_DIA / 2, pm_z(sg * PM_DIA / 2)), (sg * PM_DIA / 2, 5.20), (sg * PM_HOLE, 5.20), (sg * PM_HOLE, PM_Z)]
        add(back, "struct", "pm", 0.81)
        for y in np.arange(0.31, 1.18, 0.075):
            add([(sg * y, 5.205), (sg * y, pm_z(sg * y) - 0.006)], "detail", "pm", 0.82, op=0.42)
    # forward metering hoop, alignment drives, hexapod, secondary
    for sg in (-1, 1):
        add(rect(sg * 1.27, 5.35, sg * 1.33, 5.57), "fill", "sm", 0.84, fop=0.1)
        add(rect(sg * 1.134 - 0.045, 5.57, sg * 1.134 + 0.045, 5.75), "struct", "sm", 0.85)
    add(rect(-0.045, 5.57, 0.045, 5.75), "struct", "sm", 0.85)
    for (x0, y0, z0), (x1, y1, z1) in hexapod():
        add([(y0, z0 + 0.18), (y1, z1 + 0.05)], "struct", "sm", 0.87, w=1.6)
    ys = np.linspace(-SM_DIA / 2, SM_DIA / 2, 31)
    add([(y, sm_z(y)) for y in ys], "mirror", "sm", 0.9, w=2.2, name="sm")
    edge = sm_z(SM_DIA / 2)
    add(rect(-0.3875, edge, 0.3875, edge + 0.20), "fill", "sm", 0.9, fop=0.08)
    for k in range(3):
        y = 0.16 * math.sin(2 * math.pi * k / 3 + 0.4)
        add(rect(y - 0.025, edge + 0.20, y + 0.025, edge + 0.32), "struct", "sm", 0.91)
    # aft optics module and its bipods
    add(rect(-0.35, 3.80, 0.35, 4.40), "fill", "aom", 0.92, fop=0.05)
    for i in range(3):
        a = 2 * math.pi * i / 3
        for sg in (-1, 1):
            add([(0.75 * math.sin(a + sg * 0.22), 4.65), (0.30 * math.sin(a), 4.40)], "detail", "aom", 0.93)
    # tertiary collimator assembly (coronagraph channel), behind: hidden lines
    add(rect(0.42, 3.85, 1.02, 4.35), "hidden", "tca", 0.94)
    # instruments: WFI in front, coronagraph behind it
    add(rect(-0.06, 1.85, 1.66, 4.25), "fill", "wfi", 0.95, fop=0.035)
    add([(1.66, 4.25), (1.66, 5.15), (1.15, 5.15), (1.15, 4.25)], "struct", "wfi", 0.96)
    add(rect(1.66, 2.0, 1.71, 4.12), "struct", "wfi", 0.96)
    for k in range(10):
        z = 2.12 + k * 0.2
        add([(1.71, z), (1.76, z)], "detail", "wfi", 0.97)
    add(rect(0.17, 1.85, 1.48, 4.25), "hidden", "cgi", 0.97)
    # element wheel (edge-on) and the focal plane
    add(rect(0.734, 3.841, 1.194, 3.859), "struct", "wheel", 0.98, w=1.6)
    for k in range(11):
        a = -math.pi / 2 + 2 * math.pi * k / 11
        y = 0.964 + 0.166 * math.cos(a)
        add(rect(y - 0.0425, 3.835, y + 0.0425, 3.838), "detail", "wheel", 0.98, op=0.6)
    # 3 rows of H4RG-10s, 40.9 mm active each, on their mount
    add(rect(0.725, 3.380, 0.875, 3.392), "fill", "fpa", 0.99, fop=0.5, dark=True)
    add(rect(0.69, 3.30, 0.91, 3.380), "detail", "fpa", 0.99)
    return ITEMS


build()


# ----------------------------------------------------------------- drawing --
from lib import INK, pl, poly, trunc, ease, seg, clamp

STYLE = {
    "struct": dict(color=INK, w=1.4, op=0.5),
    "detail": dict(color=INK, w=1.0, op=0.26),
    "fill": dict(color=INK, w=1.4, op=0.5),
    "mirror": dict(color="#eef2f6", w=2.0, op=0.88),
    "hidden": dict(color=INK, w=1.0, op=0.22, dash="5 6"),
}


def draw(view, t, t0=0.15, spread=1.9, dur=0.75, gain=None, only=None):
    """Elevation strokes, drawn on in `order`, from t0. gain: grp -> brightness."""
    out = []
    for it in ITEMS:
        if only and it["grp"] not in only:
            continue
        g = (gain or {}).get(it["grp"], 1.0)
        if g <= 0.003:
            continue
        a = t0 + it["order"] * spread
        p = ease(seg(t, a, a + dur))
        if p <= 0:
            continue
        st = STYLE[it["kind"]]
        w = it.get("w", st["w"])
        op = st["op"] * it.get("op", 1.0) * g
        pts = view.pts(it["pts"])
        if it["kind"] == "fill":
            # big fills thin out as the view zooms in, so close-ups stay airy
            fo = it.get("fop", 0.04) * ease(seg(p, 0.6, 1.0)) * g * min(1.0, (110 / view.s) ** 0.5)
            if it.get("dark"):
                out.append(poly(pts, "#20183a", 0.9 * ease(seg(p, 0.5, 1)) * g))
            else:
                out.append(poly(pts, "#ffffff", fo))
        out.append(pl(trunc(pts, p), st["color"], w, op, st.get("dash")))
    return out
