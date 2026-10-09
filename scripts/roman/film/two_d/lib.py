"""Shared plumbing for the 2D sequences: easing, view transforms, SVG builders,
rsvg rasterising and a numpy composite (background grid, bloom, grain)."""
import io, math, os, subprocess
import numpy as np
from PIL import Image, ImageFilter

W, H = 1920, 1080
FPS = 30
HERE = os.path.dirname(os.path.abspath(__file__))
FILM = os.path.dirname(HERE)
def _fonts():
    """Static Overpass Mono instances (FilmMono 400, FilmMonoMed 500) cut from the app's
    variable font -- Pango matches variable fonts unreliably -- and a fontconfig file
    that points at them without touching the system's fonts."""
    d = os.path.join(HERE, "fonts")
    if not os.path.exists(os.path.join(d, "FilmMonoMed.ttf")):
        from fontTools.ttLib import TTFont
        from fontTools.varLib.instancer import instantiateVariableFont
        src = os.path.join(FILM, "..", "..", "..", "public", "fonts", "overpass-mono-var-latin.woff2")
        os.makedirs(d, exist_ok=True)
        for name, wght in (("FilmMono", 400), ("FilmMonoMed", 500)):
            f = TTFont(src)
            f.flavor = None
            f = instantiateVariableFont(f, {"wght": wght})
            for rec in f["name"].names:
                if rec.nameID in (1, 4, 6, 16):
                    rec.string = name
                elif rec.nameID == 17:
                    rec.string = "Regular"
            f.save(os.path.join(d, name + ".ttf"))
    conf = os.path.join(HERE, "fonts.conf")
    with open(conf, "w") as fh:
        fh.write(
            '<?xml version="1.0"?>\n<!DOCTYPE fontconfig SYSTEM "fonts.dtd">\n<fontconfig>\n'
            f'  <dir>{d}</dir>\n'
            '  <include ignore_missing="yes">/usr/local/etc/fonts/fonts.conf</include>\n'
            '  <include ignore_missing="yes">/opt/homebrew/etc/fonts/fonts.conf</include>\n'
            f'  <cachedir>{os.path.join(HERE, "fccache")}</cachedir>\n</fontconfig>\n')
    return conf


ENV = dict(os.environ, FONTCONFIG_FILE=_fonts(), PANGOCAIRO_BACKEND="fc")

# palette
INK = "#d8dde3"
LIGHT = "#ffe7b0"
LIGHT_HOT = "#fff6e2"
POWER = "#44ff44"
DATA = "#9fe8ff"
MECH = "#ffb347"
MONO = "FilmMonoMed"


# ------------------------------------------------------------------ timing --
def clamp(x, a=0.0, b=1.0):
    return a if x < a else b if x > b else x


def ease(x):
    """Cubic in-out."""
    x = clamp(x)
    return 4 * x * x * x if x < 0.5 else 1 - (-2 * x + 2) ** 3 / 2


def ease_out(x):
    x = clamp(x)
    return 1 - (1 - x) ** 3


def ease_in(x):
    x = clamp(x)
    return x * x * x


def smooth(x):
    x = clamp(x)
    return x * x * (3 - 2 * x)


def seg(t, a, b):
    return clamp((t - a) / (b - a)) if b > a else float(t >= a)


def win(t, a, b, fi=0.45, fo=0.45):
    """0 -> 1 over [a, a+fi], 1 -> 0 over [b-fo, b]."""
    return ease(seg(t, a, a + fi)) * (1 - ease(seg(t, b - fo, b)))


def detent(x, overshoot=0.08):
    """A step that eases in, overshoots a hair and settles: a detent."""
    x = clamp(x)
    if x < 0.78:
        return ease(x / 0.78) * (1 + overshoot)
    u = (x - 0.78) / 0.22
    return 1 + overshoot * (1 - smooth(u))


def keyed(t, keys, fn=ease):
    """Piecewise interpolation through (time, value) keys, eased per segment.
    Values may be numbers or tuples."""
    if t <= keys[0][0]:
        return keys[0][1]
    for (t0, v0), (t1, v1) in zip(keys, keys[1:]):
        if t <= t1:
            u = fn((t - t0) / (t1 - t0)) if t1 > t0 else 1.0
            if isinstance(v0, tuple):
                return tuple(a + (b - a) * u for a, b in zip(v0, v1))
            return v0 + (v1 - v0) * u
    return keys[-1][1]


def mono(t, keys):
    """Monotone cubic (Fritsch-Carlson) through (time, value) keys: C1, never overshoots."""
    xs = [k[0] for k in keys]; ys = [k[1] for k in keys]
    n = len(xs)
    if t <= xs[0]:
        return ys[0]
    if t >= xs[-1]:
        return ys[-1]
    d = [(ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]) for i in range(n - 1)]
    m = [0.0] * n
    for i in range(1, n - 1):
        m[i] = 0.0 if d[i - 1] * d[i] <= 0 else 3 * (d[i - 1] + d[i]) / ((2 * d[i] + d[i - 1]) / d[i - 1] + (d[i] + 2 * d[i - 1]) / d[i])
    m[0], m[-1] = d[0], d[-1]
    i = 0
    while t > xs[i + 1]:
        i += 1
    h = xs[i + 1] - xs[i]; u = (t - xs[i]) / h
    h00, h10, h01, h11 = 2*u**3 - 3*u**2 + 1, u**3 - 2*u**2 + u, -2*u**3 + 3*u**2, u**3 - u**2
    return h00 * ys[i] + h10 * h * m[i] + h01 * ys[i + 1] + h11 * h * m[i + 1]


# -------------------------------------------------------------------- view --
class View:
    """Model (y, z) metres -> screen px. z up, y right; centre (cy, cz) at (X0, Y0)."""

    def __init__(self, cy, cz, s, X0=W / 2, Y0=H / 2):
        self.cy, self.cz, self.s, self.X0, self.Y0 = cy, cz, s, X0, Y0

    def p(self, y, z):
        return (self.X0 + (y - self.cy) * self.s, self.Y0 - (z - self.cz) * self.s)

    def pts(self, pts):
        return [self.p(y, z) for y, z in pts]

    def inv(self, X, Y):
        return ((X - self.X0) / self.s + self.cy, -(Y - self.Y0) / self.s + self.cz)


def view_keys(t, keys):
    """keys: (time, cy, cz, scale). Scale moves log-linearly; a zoom turns about the one
    point that sits at the same place on screen in both views, like a lens zooming."""
    if t <= keys[0][0]:
        k = keys[0]
        return View(k[1], k[2], k[3])
    for a, b in zip(keys, keys[1:]):
        if t <= b[0]:
            u = ease((t - a[0]) / (b[0] - a[0]))
            sa, sb = a[3], b[3]
            s = math.exp(math.log(sa) + (math.log(sb) - math.log(sa)) * u)
            lin = View(a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u, s)
            if abs(math.log(sb / sa)) < 0.05:
                return lin
            py = (a[1] * sa - b[1] * sb) / (sa - sb)
            pz = (a[2] * sa - b[2] * sb) / (sa - sb)
            X = W / 2 + (py - a[1]) * sa
            Y = H / 2 - (pz - a[2]) * sa
            if not (-W < X < 2 * W and -H < Y < 2 * H):
                return lin
            return View(py - (py - a[1]) * sa / s, pz - (pz - a[2]) * sa / s, s)
    k = keys[-1]
    return View(k[1], k[2], k[3])


# --------------------------------------------------------------- polylines --
def plen(pts):
    return sum(math.dist(a, b) for a, b in zip(pts, pts[1:]))


def cumlen(pts):
    out = [0.0]
    for a, b in zip(pts, pts[1:]):
        out.append(out[-1] + math.dist(a, b))
    return out


def point_at(pts, d, cum=None):
    """Point at arc length d along pts (clamped)."""
    cum = cum or cumlen(pts)
    if d <= 0:
        return pts[0]
    if d >= cum[-1]:
        return pts[-1]
    for i in range(1, len(cum)):
        if cum[i] >= d:
            u = (d - cum[i - 1]) / max(1e-9, cum[i] - cum[i - 1])
            a, b = pts[i - 1], pts[i]
            return (a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u)
    return pts[-1]


def sub(pts, d0, d1, cum=None):
    """The piece of pts between arc lengths d0 and d1."""
    cum = cum or cumlen(pts)
    d0, d1 = max(0.0, d0), min(cum[-1], d1)
    if d1 <= d0:
        return []
    out = [point_at(pts, d0, cum)]
    for i in range(1, len(pts) - 1):
        if d0 < cum[i] < d1:
            out.append(pts[i])
    out.append(point_at(pts, d1, cum))
    return out


def trunc(pts, p):
    if p >= 1:
        return list(pts)
    cum = cumlen(pts)
    return sub(pts, 0, cum[-1] * clamp(p), cum)


def arc(cx, cy, r, a0, a1, n=48):
    return [(cx + r * math.cos(a0 + (a1 - a0) * i / n), cy + r * math.sin(a0 + (a1 - a0) * i / n)) for i in range(n + 1)]


def hull(points):
    """Convex hull (monotone chain), counter-clockwise."""
    pts = sorted(set((round(x, 2), round(y, 2)) for x, y in points))
    if len(pts) < 3:
        return pts
    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    lo, hi = [], []
    for p in pts:
        while len(lo) >= 2 and cross(lo[-2], lo[-1], p) <= 0:
            lo.pop()
        lo.append(p)
    for p in reversed(pts):
        while len(hi) >= 2 and cross(hi[-2], hi[-1], p) <= 0:
            hi.pop()
        hi.append(p)
    return lo[:-1] + hi[:-1]


def rect(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)]


# ------------------------------------------------------------------- svg --
def _p(pts):
    return " ".join(f"{x:.1f},{y:.1f}" for x, y in pts)


def pl(pts, color=INK, w=1.4, op=0.5, dash=None, cap="round", extra=""):
    if len(pts) < 2 or op <= 0.003:
        return ""
    d = f' stroke-dasharray="{dash}"' if dash else ""
    return (f'<polyline points="{_p(pts)}" fill="none" stroke="{color}" stroke-width="{w:.2f}" '
            f'stroke-opacity="{op:.3f}" stroke-linecap="{cap}" stroke-linejoin="round"{d}{extra}/>')


def poly(pts, fill="#ffffff", op=0.04, stroke=None, w=1.4, sop=0.5):
    if len(pts) < 3 or (op <= 0.003 and (stroke is None or sop <= 0.003)):
        return ""
    s = f' stroke="{stroke}" stroke-width="{w:.2f}" stroke-opacity="{sop:.3f}" stroke-linejoin="round"' if stroke else ""
    return f'<polygon points="{_p(pts)}" fill="{fill}" fill-opacity="{op:.3f}"{s}/>'


def circ(x, y, r, fill=LIGHT, op=1.0, stroke=None, w=1.4, sop=0.5):
    if op <= 0.003 and (stroke is None or sop <= 0.003):
        return ""
    s = f' stroke="{stroke}" stroke-width="{w:.2f}" stroke-opacity="{sop:.3f}"' if stroke else ""
    f = f'fill="{fill}" fill-opacity="{op:.3f}"' if fill else 'fill="none"'
    return f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{max(r, 0.01):.2f}" {f}{s}/>'


def text(x, y, s, size=20, op=0.6, anchor="start", color="#ffffff", family=MONO, ls=None):
    if op <= 0.003:
        return ""
    ls = size * 0.14 if ls is None else ls
    s = s.replace("&", "&amp;").replace("<", "&lt;")
    return (f'<text x="{x:.1f}" y="{y:.1f}" font-family="{family}" font-size="{size}" letter-spacing="{ls:.2f}" '
            f'text-anchor="{anchor}" fill="{color}" fill-opacity="{op:.3f}">{s}</text>')


def label(anchor, txt, op, side=1, gap=120, dy=0, size=20, color="#ffffff", dot=True, lx=None):
    """An engineering callout: dot on the part, a leader and the label.
    The leader draws on with op; the text follows."""
    if op <= 0.003:
        return []
    x, y = anchor
    ex = lx if lx is not None else x + side * gap
    ey = y + dy
    draw = ease(clamp(op * 1.6))
    knee = (x + side * min(abs(ex - x), 18) if dy else x, ey) if dy else None
    path = [(x, y)] + ([knee] if knee else []) + [(ex, ey)]
    out = [pl(trunc(path, draw), INK, 1.1, 0.42 * op)]
    if dot:
        out.append(circ(x, y, 2.6, "#ffffff", 0.8 * op))
    tx = ex + side * 12
    out.append(text(tx, ey + size * 0.36, txt, size, 0.62 * ease(seg(op, 0.35, 1.0)), "start" if side > 0 else "end", color))
    return out


def photon(pts, d, tail, color=LIGHT, head_r=3.2, op=1.0, w=2.0, cum=None, steps=7):
    """A glowing head at arc length d with a tail fading behind it.
    Returns (base elements, glow elements)."""
    cum = cum or cumlen(pts)
    if op <= 0.003 or d <= 0 or d - tail >= cum[-1]:
        return [], []
    base, glow = [], []
    for k in range(steps):
        a = d - tail * (k + 1) / steps
        b = d - tail * k / steps
        piece = sub(pts, a, b, cum)
        if len(piece) >= 2:
            o = op * (1 - k / steps) ** 1.6
            base.append(pl(piece, color, w, 0.9 * o))
            glow.append(pl(piece, color, w + 1.5, 0.8 * o))
    if d <= cum[-1]:
        hx, hy = point_at(pts, d, cum)
        base.append(circ(hx, hy, head_r * 0.7, LIGHT_HOT if color == LIGHT else color, op))
        glow.append(circ(hx, hy, head_r * 1.5, color, op))
    return base, glow


SVG_HEAD = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">')


DEFS = ('<defs><radialGradient id="sun" cx="0.5" cy="0.5" r="0.5">'
        '<stop offset="0" stop-color="#fff3d6" stop-opacity="0.55"/>'
        '<stop offset="0.12" stop-color="#ffe7b0" stop-opacity="0.32"/>'
        '<stop offset="0.4" stop-color="#ffd890" stop-opacity="0.09"/>'
        '<stop offset="1" stop-color="#ffd890" stop-opacity="0"/></radialGradient></defs>')


def doc(elems):
    return SVG_HEAD + DEFS + "".join(e for e in elems if e) + "</svg>"


# -------------------------------------------------------------- raster --
def rsvg(svg):
    r = subprocess.run(["rsvg-convert", "-w", str(W), "-h", str(H), "-f", "png"], input=svg.encode(),
                       capture_output=True, env=ENV, check=True)
    return np.asarray(Image.open(io.BytesIO(r.stdout)).convert("RGBA"), np.float32) / 255.0


_BG = None


def background():
    global _BG
    if _BG is not None:
        return _BG
    y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    nx, ny = (x - W / 2) / (W / 2), (y - H / 2) / (H / 2)
    r = np.sqrt(nx ** 2 * 0.85 + ny ** 2)
    bg = np.empty((H, W, 3), np.float32)
    bg[:] = np.array([5, 6, 7], np.float32) / 255
    gx = (np.abs(((x - W / 2) % 48)) < 1).astype(np.float32)
    gy = (np.abs(((y - H / 2) % 48)) < 1).astype(np.float32)
    grid = np.maximum(gx, gy)
    fade = 1 - np.clip((r - 0.25) / 0.85, 0, 1) ** 1.5
    bg += (grid * 0.035 * fade)[..., None]
    vig = 1 - 0.38 * np.clip((r - 0.45) / 0.85, 0, 1) ** 2
    bg *= vig[..., None]
    _BG = bg
    return bg


def _box(a, r, axis):
    """Moving average of width 2r+1 along axis, edges clamped (cumsum)."""
    if r < 1:
        return a
    pad = [(0, 0)] * a.ndim
    pad[axis] = (r + 1, r)
    c = np.cumsum(np.pad(a, pad, mode="edge"), axis=axis, dtype=np.float32)
    n = a.shape[axis]
    hi = np.take(c, np.arange(2 * r + 1, 2 * r + 1 + n), axis=axis)
    lo = np.take(c, np.arange(0, n), axis=axis)
    return (hi - lo) / (2 * r + 1)


def _gauss(a, sigma):
    r = max(1, int(round((math.sqrt(12 * sigma * sigma / 3 + 1) - 1) / 2)))
    for _ in range(3):
        a = _box(_box(a, r, 0), r, 1)
    return a


def _blur(img, radius, down):
    """Gaussian blur in float, at 1/down resolution for the wide halos."""
    if down > 1:
        small = img[::down, ::down]
        bl = _gauss(small, radius / down)
        return np.repeat(np.repeat(bl, down, 0), down, 1)[: img.shape[0], : img.shape[1]]
    return _gauss(img, radius)


def composite(base_svg, glow_svg, fade=1.0, seed=0, bloom=1.0):
    bg = background()
    b = rsvg(base_svg)
    a = b[..., 3:4]
    out = bg * (1 - a) + b[..., :3] * a
    if glow_svg:
        g = rsvg(glow_svg)
        e = g[..., :3] * g[..., 3:4]
        if e.max() > 0.002:
            out = out + bloom * (0.55 * _blur(e, 3, 1) + 0.5 * _blur(e, 12, 2) + 0.42 * _blur(e, 42, 4))
    # soft shoulder above 0.82 so hot cores roll off instead of clipping
    k = 0.82
    hi = out > k
    out[hi] = k + (1 - k) * (1 - np.exp(-(out[hi] - k) / (1 - k)))
    out *= fade
    rng = np.random.default_rng(seed)
    out += rng.normal(0, 0.006, out.shape[:2]).astype(np.float32)[..., None]
    return Image.fromarray(np.clip(out * 255 + 0.5, 0, 255).astype(np.uint8), "RGB")
