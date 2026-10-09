"""
orbit_overlay.py -- draw Roman's path, the Moon's orbit and the L2 marker over
the orbit frames, projected through each frame's own Blender camera.

    python3 orbit_overlay.py stills            # still_orbit_*.png -> still_orbit_*_ov.png
    python3 orbit_overlay.py frames [from to]  # frames/orbit_bg -> frames/orbit
"""
import json, math, os, sys, glob
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageChops

FILM = os.path.dirname(os.path.abspath(__file__))
ROMAN = np.load(f"{FILM}/roman_rot.npy") / 1000.0
MOON = np.load(f"{FILM}/moon_rot.npy") / 1000.0
R_EARTH = 6.371
L2 = np.array([1501.5, 0.0, 0.0])
GREEN = (68, 255, 68)
SS = 2  # supersampling


def font(px):
    for p in glob.glob(f"{FILM}/two_d/fonts/FilmMonoMed.ttf") + glob.glob(f"{FILM}/fonts/*.ttf"):
        try:
            return ImageFont.truetype(p, px)
        except Exception:
            pass
    return ImageFont.load_default()


class Cam:
    def __init__(self, c):
        M = np.array(c["m"])
        self.pos = M[:3, 3]
        self.R = M[:3, :3]                      # columns: right, up, back
        self.w, self.h = c["w"], c["h"]
        self.f = c["lens"] / (c["sensor"] / 2) * (self.w / 2)   # focal length in px

    def project(self, P):
        P = np.atleast_2d(P)
        v = (P - self.pos) @ self.R             # camera space: x right, y up, z back
        z = -v[:, 2]
        ok = z > 1e-3
        x = self.w / 2 + self.f * v[:, 0] / np.where(ok, z, 1)
        y = self.h / 2 - self.f * v[:, 1] / np.where(ok, z, 1)
        return np.stack([x, y], 1), ok, z

    def hidden_by_earth(self, P):
        """True where Earth stands between the camera and the point."""
        P = np.atleast_2d(P)
        d = P - self.pos
        L = np.linalg.norm(d, axis=1)
        u = d / L[:, None]
        b = u @ self.pos
        c = self.pos @ self.pos - R_EARTH ** 2
        disc = b * b - c
        t = -b - np.sqrt(np.maximum(disc, 0))
        return (disc > 0) & (t > 0) & (t < L - 0.5)


def polyline(draw, pts, ok, color, width, alpha_fn=None):
    for i in range(len(pts) - 1):
        if not (ok[i] and ok[i + 1]):
            continue
        a = alpha_fn(i) if alpha_fn else 255
        if a <= 0:
            continue
        draw.line([tuple(pts[i] * SS), tuple(pts[i + 1] * SS)], fill=(*color, int(a)), width=int(width * SS))


def overlay(bg, cam, day, t_frac):
    W, H = bg.size
    if W != cam.w:  # a reduced-size still: scale the projection with it
        cam.f *= W / cam.w; cam.w, cam.h = W, H
    layer = Image.new("RGBA", (W * SS, H * SS), (0, 0, 0, 0))
    g = ImageDraw.Draw(layer)
    wide = min(1.0, max(0.0, (cam_distance(cam) - 300) / 1200))   # 0 near Earth .. 1 wide

    # the Moon's track over the month around now: a faint ring
    i0 = int(max(0, day * 4 - 60)); i1 = int(min(len(MOON) - 1, day * 4 + 60))
    mp, mok, _ = cam.project(MOON[i0:i1])
    polyline(g, mp, mok & ~cam.hidden_by_earth(MOON[i0:i1]), (210, 215, 225), 1.3, lambda i: 60 * (0.35 + 0.65 * wide))

    # Roman's path so far, brightening toward the head
    n = int(day * 4) + 1
    pts = ROMAN[:n]
    if day > 0:
        frac = day * 4 - (n - 1)
        head = ROMAN[n - 1] + (ROMAN[min(n, len(ROMAN) - 1)] - ROMAN[n - 1]) * frac
        pts = densify(np.vstack([pts, head]))
        pp, pok, _ = cam.project(pts)
        vis = pok & ~cam.hidden_by_earth(pts)
        N = len(pts)
        polyline(g, pp, vis, GREEN, 2.4, lambda i: 120 + 135 * (i / max(1, N - 1)) ** 0.6)
        hp, hok, _ = cam.project(head)
        if hok[0] and not cam.hidden_by_earth(head)[0]:
            x, y = hp[0] * SS
            for r, a in ((16, 40), (9, 90), (4.5, 255)):
                g.ellipse([x - r * SS, y - r * SS, x + r * SS, y + r * SS], fill=(*((230, 255, 230) if r < 5 else GREEN), a))
    # L2: a small crosshair, once we can see that far
    lp, lok, _ = cam.project(L2)
    inside = lok[0] and 0.07 * W < lp[0][0] < 0.85 * W and 0.08 * H < lp[0][1] < 0.92 * H
    if inside and wide > 0.05:
        x, y = lp[0] * SS; a = int(150 * wide); r = 9 * SS
        g.line([x - r, y, x - r * 0.4, y], fill=(255, 255, 255, a), width=SS)
        g.line([x + r * 0.4, y, x + r, y], fill=(255, 255, 255, a), width=SS)
        g.line([x, y - r, x, y - r * 0.4], fill=(255, 255, 255, a), width=SS)
        g.line([x, y + r * 0.4, x, y + r], fill=(255, 255, 255, a), width=SS)
        f = font(17 * SS)
        g.text((x + 16 * SS, y - 24 * SS), "L2", font=f, fill=(255, 255, 255, int(170 * wide)))
        f2 = font(13 * SS)
        g.text((x + 16 * SS, y - 4 * SS), "1.5 MILLION KM", font=f2, fill=(255, 255, 255, int(110 * wide)))
    # Earth and Moon as soft glows once they shrink below a few pixels
    for P, col in ((np.zeros(3), (110, 170, 255)), (sample(MOON, day), (220, 220, 225))):
        p, ok, z = cam.project(P)
        if ok[0]:
            rad = (R_EARTH if col[0] == 110 else 1.737) / z[0] * cam.f
            if rad < 6:
                x, y = p[0] * SS; k = (6 - rad) / 6
                for r, a in ((10, 50), (5, 120), (2.2, 255)):
                    g.ellipse([x - r * SS, y - r * SS, x + r * SS, y + r * SS], fill=(*col, int(a * k)))

    small = layer.resize((W, H), Image.LANCZOS)
    glow = small.filter(ImageFilter.GaussianBlur(5))
    out = bg.convert("RGBA")
    out = Image.alpha_composite(out, glow)
    out = Image.alpha_composite(out, small)
    return out.convert("RGB")


def densify(P):
    """Split each segment so Earth can hide part of one: fine near Earth, coarser out at L2."""
    out = [P[:1]]
    for i in range(len(P) - 1):
        k = 24 if i < 8 else 3
        u = np.linspace(0, 1, k + 1)[1:, None]
        out.append(P[i] + (P[i + 1] - P[i]) * u)
    return np.vstack(out)


def sample(arr, day):
    i = day * 4.0
    i0 = int(max(0, min(len(arr) - 2, math.floor(i))))
    f = i - i0
    return arr[i0] * (1 - f) + arr[i0 + 1] * f


def cam_distance(cam):
    return float(np.linalg.norm(cam.pos))


def main():
    cams = json.load(open(f"{FILM}/orbit_cams.json"))
    if sys.argv[1] == "stills":
        for k, c in sorted(cams.items()):
            if not k.startswith("still_"):
                continue
            src = f"{FILM}/still_orbit_{k[6:]}.png"
            if os.path.exists(src):
                overlay(Image.open(src), Cam(c), c["day"], 0).save(src.replace(".png", "_ov.png"))
                print("overlay", k, round(c["day"], 1))
    else:
        lo = int(sys.argv[2]) if len(sys.argv) > 2 else 0
        hi = int(sys.argv[3]) if len(sys.argv) > 3 else 10 ** 6
        os.makedirs(f"{FILM}/frames/orbit", exist_ok=True)
        for k, c in sorted(cams.items()):
            if not k.startswith("f"):
                continue
            f = int(k[1:])
            if not (lo <= f < hi):
                continue
            src = f"{FILM}/frames/orbit_bg/{k}.png"
            dst = f"{FILM}/frames/orbit/{k}.png"
            if os.path.exists(src) and not os.path.exists(dst):
                overlay(Image.open(src), Cam(c), c["day"], 0).save(dst)
        print("overlay frames done")


main()
