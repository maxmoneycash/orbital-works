"""Give a picture without its stars a depth, and pack it for the app.

    python shape.py WORKDIR PLACE OUTDIR

Depth cannot be read off one picture. What is used here, in this order: the
cavities astronomers know (a bubble blown by young stars is a hollow, its rim
stands forward), then the picture itself: dust that hides what is behind it is
in front, bright walls are further in. Seen from where Roman is, the result is
the picture again, pixel for pixel; only what is behind what is modelled.

Lengths are in half heights of the picture; z grows away from Earth.
"""
import json, sys, os
import cv2, numpy as np

work, place, out = sys.argv[1:4]
R = json.load(open(os.path.join(os.path.dirname(__file__), 'places.json')))[place]
os.makedirs(out, exist_ok=True)
gas = cv2.imread(f'{work}/gas.png', cv2.IMREAD_UNCHANGED)[:, :, ::-1].astype(np.float32) / 65535
mask = cv2.imread(f'{work}/mask.png', 0).astype(np.float32) / 255
H, W = gas.shape[:2]; A = W / H
blur = lambda x, s: cv2.GaussianBlur(x, (0, 0), s * W / 2048)
v, u = np.mgrid[0:H, 0:W].astype(np.float32); u = (u + .5) / W; v = (v + .5) / H
X, Y = (u * 2 - 1) * A, 1 - v * 2

L = gas @ np.float32([0.3, 0.55, 0.15]); mx, mn = gas.max(2), gas.min(2)
sat = (mx - mn) / np.maximum(mx, 0.02); red = np.clip((gas[:, :, 0] - gas[:, :, 2]) / np.maximum(mx, 0.02), 0, 1)
L10, L60 = blur(L, 10), blur(L, 60)
# Dust in front: darker than what surrounds it, and red (it lets the longest light through), or just dark.
dark = np.clip((blur(L, 26) - blur(L, 1.5)) / np.maximum(blur(L, 26), 0.03) - 0.10, 0, 1)
dust = np.clip(dark * (0.55 + 1.6 * red * sat) * 2.0, 0, 1); dust = blur(dust, 1.2)
if R.get('clouds'):   # whole dark clouds in front of a bright field, large and small, not threads against gas
    c = R['clouds']; g = lambda a, b: np.clip((blur(L, a) - blur(L, b)) / np.maximum(blur(L, a), 0.02) - c.get('from', 0.12), 0, 1)
    dust = blur(np.clip((g(150, 3) * 1.0 + g(50, 2) * 0.8) * c.get('gain', 2.2), 0, 1), 1.5)
if R.get('nodust'): dust = dust * 0
detail = np.clip((L10 - L) / np.maximum(L60, 0.05), -1, 1)

d = np.zeros((H, W), np.float32); inside = np.zeros_like(d)
cool = blur(gas[:, :, 2] - gas[:, :, 0], 5); cool /= np.maximum(blur(mx, 5), 0.03)      # blue against red: hot gas against dust
for b in R.get('bowls', []):
    cx, cy = (b['x'] * 2 - 1) * A, 1 - b['y'] * 2; t = np.radians(b.get('turn', 0))
    dx, dy = X - cx, Y - cy; ex, ey = dx * np.cos(t) + dy * np.sin(t), -dx * np.sin(t) + dy * np.cos(t)
    q = np.sqrt((ex / b['rx']) ** 2 + (ey / b['ry']) ** 2)
    if b['deep'] < 0: d += b['deep'] * np.clip(1 - q ** 2, 0, 1); continue
    # The hollow's edge is where the picture has it: an oval says roughly where, then hot blue gas against the dust round it, and brightness.
    edge = (1 - q) * b.get('firm', 2.2) + b.get('hue', 1.1) * cool + b.get('lit', 1.2) * (blur(L, 6) - blur(L, 70)) / np.maximum(L60, 0.05)
    m = ((edge > 0) & (q < 1.45)).astype(np.uint8)
    k = lambda r: cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (r, r))
    m = cv2.morphologyEx(cv2.morphologyEx(m, cv2.MORPH_CLOSE, k(23)), cv2.MORPH_OPEN, k(9))
    lab, nn = cv2.connectedComponents(m)[1], 0; own = np.bincount(lab[(q < 0.6) & (m > 0)].ravel()).argmax(); m = (lab == own).astype(np.uint8)
    # Its coast rounded off to a chosen size of bay.
    m = (blur(m.astype(np.float32), b.get('coast', 5)) > 0.5).astype(np.uint8)
    holes = cv2.morphologyEx(m, cv2.MORPH_CLOSE, k(41)); m = np.maximum(m, holes * (q < 0.75))
    # Cliffs at the edge, a floor in the middle.
    far = cv2.distanceTransform(m.astype(np.uint8), cv2.DIST_L2, 5) / H * 2; r = min(b['rx'], b['ry']) * b.get('floor', 0.85)
    bowl = (1 - (1 - np.clip(far / r, 0, 1)) ** 2) ** b.get('power', 0.62)
    away = cv2.distanceTransform(1 - m.astype(np.uint8), cv2.DIST_L2, 5) / H * 2; rim = np.exp(-(away / (0.20 * r)) ** 2) * (1 - np.clip(far / (0.06 * r), 0, 1))
    d = d + b['deep'] * blur(bowl.astype(np.float32), 2.2) - b.get('rim', 0.25) * b['deep'] * blur(rim.astype(np.float32), 5)
    inside = np.maximum(inside, blur(bowl.astype(np.float32), 3))
for g in R.get('hills', []):  # broad rises (negative: toward us) and falls
    d += g['z'] * np.exp(-(((X - (g['x'] * 2 - 1) * A) / g['r']) ** 2 + ((Y - (1 - g['y'] * 2)) / g['r']) ** 2))
low = blur(L, 45); low = (low - low.mean()) / (low.std() + 1e-6)
d += R.get('glow', 0.05) * np.clip(low, -2, 2.5) * (1 - 0.6 * inside)
# Relief: what is brighter than its surroundings catches the light, so it stands out toward the stars (and us); three sizes of it.
for s1, s2, k in ((2.2, 9, 0.5), (7, 28, 1.0), (22, 80, 1.5)):
    d -= R.get('relief', 0.11) * k * np.clip((blur(L, s1) - blur(L, s2)) / np.maximum(blur(L, s2), 0.04), -0.8, 0.8) * (1 - 0.35 * inside)
d = blur(d, 1.2)
if R.get('steepest', 1.2):
    # No wall steeper than this (1: 45 degrees). A picture has one line of pixels for a cliff, so a steep one is all streaks from close by; the same hollow made wider keeps its shape and shows the picture.
    S = R.get('steepest', 1.2); w = 1536 if A > 1 else 1280; a = cv2.resize(d, (w, round(H * w / W)), interpolation=cv2.INTER_AREA); step = S * 2 / a.shape[0]; cross = cv2.getStructuringElement(cv2.MORPH_CROSS, (3, 3)); full = np.ones((3, 3), np.uint8)
    def under(e):
        for _ in range(int((e.max() - e.min()) / step) + 2): e = np.minimum(e, np.minimum(cv2.erode(e, cross) + step, cv2.erode(e, full) + step * 1.414))
        return e
    d = blur(cv2.resize((under(a) - under(-a)) / 2, (W, H), interpolation=cv2.INTER_CUBIC), 1.2)

thick = R.get('thick', 0.014) * (1 + 1.4 * np.clip(1 - blur(np.abs(detail), 14) * 6, 0, 1)) * (1 - 0.4 * dust)
N = 0.7 + 4.2 * np.clip(blur(L, 3), 0, 1) ** 0.7
if R.get('nebula'):
    # A field of stars with a few clouds in it: only the clouds are gas, and they are violet here. The rest is stars too faint to tell apart, a thin haze.
    vio = np.clip((np.minimum(gas[:, :, 0], gas[:, :, 2]) - gas[:, :, 1]) / np.maximum(blur(mx, 2), 0.05) - R['nebula'].get('from', 0.05), 0, 1) * np.clip(mx * 4, 0, 1)
    neb = np.clip(blur(vio, 6) * R['nebula'].get('gain', 9), 0, 1); neb = np.maximum(neb, np.clip(blur(vio, 2.5) * 6, 0, 1) * np.clip(blur(neb, 20) * 3, 0, 1))
    N = R['nebula'].get('haze', 0.10) + 3.2 * neb; d += R['nebula'].get('lift', -0.10) * blur(neb, 10)
if R.get('tilt'): d += X * R['tilt'][0] + Y * R['tilt'][1]
held = np.zeros_like(d)
for b in R.get('balls', []):   # a galaxy: as deep as it is wide
    q = np.hypot((X - (b['x'] * 2 - 1) * A) / b['rx'], (Y - (1 - b['y'] * 2)) / b['ry']); far = b.get('reach', 1.4); T = np.sqrt(np.clip(1 - (q / far) ** 2, 0, 1)) * np.clip(b.get('core', 0.2) + q * 1.6, 0, 1); thick = np.maximum(thick * (q > far), b['deep'] * T + 0.01); N = N * (1 - np.clip(1.4 - q, 0, 1)) + (b.get('much', 1.2) * np.clip(blur(L, 2) * 3.2, 0, 1) ** 0.7 + 0.02) * np.clip(1.4 - q, 0, 1)
    d = d * (1 - np.clip((1.3 - q) * 3, 0, 1)) + b.get('z', 0) * np.clip((1.3 - q) * 3, 0, 1); held = np.maximum(held, np.clip((1.42 - q) * 2.4, 0, 1))
if R.get('balls'):   # a small bright thing in a galaxy's glow is as deep as it is wide, not as deep as the galaxy, or from the side it is a needle
    small = np.clip((blur(L, 4) - blur(L, 22)) / np.maximum(blur(L, 22), .02) * 2.2 - .20, 0, 1)
    for b in R['balls']: small *= np.clip((np.hypot((X - (b['x'] * 2 - 1) * A) / b['rx'], (Y - (1 - b['y'] * 2)) / b['ry']) - .22) * 12, 0, 1)
    small = np.clip(blur(small, 6) * 1.6, 0, 1); thick = thick * (1 - small) + .016 * small
if R.get('alone'): N = N * held   # nothing but the galaxies glows: the faint sky between them is not a sheet of gas
if R.get('only'): N = N * np.clip(blur(L, 5) * R['only'], 0, 1)
edge = cv2.distanceTransform((mask > 0.5).astype(np.uint8), cv2.DIST_L2, 5) / W
N *= np.clip(edge / R.get('feather', 0.045), 0, 1) ** 1.3

# The dust is a layer of its own, standing off the wall it hides; thicker dust stands further off.
D2 = np.clip(blur(dust, 1.0) * 1.5 - 0.12, 0, 1); lab = cv2.connectedComponentsWithStats((D2 > 0.12).astype(np.uint8)); keep = np.isin(lab[1], [i for i in range(1, lab[0]) if lab[2][i, 4] > R.get('speck', 260)]); D2 *= blur(keep.astype(np.float32), 2)
wall = blur(d, 24)
if R.get('clouds'):   # each cloud at a distance of its own
    r0 = np.random.default_rng(11); far = cv2.resize(cv2.GaussianBlur(r0.standard_normal((14, 14)).astype(np.float32), (0, 0), 1.0), (W, H), interpolation=cv2.INTER_CUBIC); far = (far - far.mean()) / far.std(); wall = wall + R['clouds'].get('spread', 0.16) * far - R['clouds'].get('off', 0.35)
d2 = wall - R.get('dust', 0.14) * (0.5 + 1.0 * blur(D2, 14) / max(1e-6, blur(D2, 14).max())) - 0.05 * blur(D2, 4)
if R.get('clouds'):   # and all of a cloud at the same distance, or it is a sheet standing at a slant and vanishes edge on
    one = cv2.connectedComponents((blur(D2, 5) > 0.10).astype(np.uint8))[1]; mean = -R['clouds'].get('off', 0.35) - R['clouds'].get('spread', 0.16) * 0.6 * np.random.default_rng(5).uniform(-1, 1, one.max() + 1)
    w2 = blur((one > 0).astype(np.float32), 16) + 1e-4; level = blur(mean[one].astype(np.float32) * (one > 0), 16) / w2; d2 = level - 0.03 * blur(D2, 4)
lo, hi = float(np.percentile(d, 0.05)), float(np.percentile(d, 99.95)); d = np.clip(d, lo, hi)
w = 1536 if A > 1 else 1280; h = round(H * w / W); small = lambda x: cv2.resize(x, (w, h), interpolation=cv2.INTER_AREA)
strip = np.vstack([small((d - lo) / (hi - lo)), small(np.clip(thick / R.get('thickmax', 0.2), 0, 1)), small(np.clip(N / 6, 0, 1)), small((d2 - lo + 0.9) / (hi - lo + 0.9)), small(D2 * np.clip(edge / 0.03, 0, 1))])
cv2.imwrite(f'{out}/form.webp', (np.clip(strip, 0, 1) * 255 + 0.5).astype(np.uint8), [cv2.IMWRITE_WEBP_QUALITY, 94])
cv2.imwrite(f'{out}/gas.webp', (np.clip(gas, 0, 1)[:, :, ::-1] * 255 + 0.5).astype(np.uint8), [cv2.IMWRITE_WEBP_QUALITY, 88])

# Stars: a place in the picture is a direction; how far along it is modelled. Those the dust has reddened are behind it.
S = np.load(f'{work}/stars.npy'); rng = np.random.default_rng(7); S = S[: R.get('stars', 45000)]
at = lambda m: m[np.clip((S[:, 1] * H).astype(int), 0, H - 1), np.clip((S[:, 0] * W).astype(int), 0, W - 1)]
wall, ins = at(d), at(inside); redd = np.clip(S[:, 2] - S[:, 4], -1, 1)
z = rng.normal(0.25, 0.62, len(S)) + 0.55 * redd
near = rng.random(len(S)) < 0.16; z[near] = rng.uniform(-1.7, -0.5, near.sum())
# Young blue stars inside a bubble are the ones that blew it.
own = (ins > 0.12) & (redd < 0.12) & (rng.random(len(S)) < 0.75); z[own] = wall[own] - rng.uniform(0.03, 0.30, own.sum())
kind = R.get('starfield')
if kind:   # the stars are the place: spread through a layer (a disc seen at a slant) or a bulge; a few of our own pass in front
    sx, sy = (S[:, 0] * 2 - 1) * A, 1 - S[:, 1] * 2; t = R.get('tilt', [0, 0]); z = sx * t[0] + sy * t[1] + kind.get('at', 0) + rng.normal(0, kind['deep'], len(S)) + kind.get('red', 0) * redd
    n0 = rng.random(len(S)) < kind.get('near', 0.03); z[n0] = rng.uniform(-1.8, -0.45, n0.sum())
    for c in R.get('clumps', []):  # a cluster is one ball of stars
        q = np.hypot(S[:, 0] - c['x'], (S[:, 1] - c['y']) / A) / c['r']; m = (q < 1) & (rng.random(len(S)) < 1.15 - 0.7 * q); z[m] = c.get('z', 0) + (c['x'] * 2 - 1) * A * t[0] + (1 - c['y'] * 2) * t[1] + rng.normal(0, 0.42, m.sum()) * c['r'] * 2 * A
z = np.clip(z, -1.75, 2.4)
if S.shape[1] > 6: z = np.clip(S[:, 6], -1.75, 2.9)   # worked out already
q = lambda x, a, b: np.clip((x - a) / (b - a) * 65535, 0, 65535).astype('<u2')
f = np.clip(np.log2(np.maximum(S[:, 5], 0.05)) * 16 + 80, 0, 255).astype('u1')
rec = np.zeros(len(S), dtype=[('x', '<u2'), ('y', '<u2'), ('z', '<u2'), ('c', 'u1', 3), ('f', 'u1')])
rec['x'], rec['y'], rec['z'], rec['c'], rec['f'] = q(S[:, 0], 0, 1), q(S[:, 1], 0, 1), q(z, -2, 3), np.clip(S[:, 2:5] * 255, 0, 255).astype('u1'), f
rec.tofile(f'{out}/stars.bin')
fz = lambda p: float(d[min(H - 1, int(p['y'] * H)), min(W - 1, int(p['x'] * W))])
extra = json.load(open(f'{work}/extra.json')) if os.path.exists(f'{work}/extra.json') else {}
json.dump({**extra, 'aspect': A, 'lo': lo, 'hi': hi, 'thick': R.get('thickmax', 0.2), 'soft': R.get('soft', 0), 'stars': len(S), 'finds': [round(fz(p), 3) for p in R.get('finds', [])]}, open(f'{out}/place.json', 'w'))
cv2.imwrite(f'{work}/form-view.jpg', np.hstack([cv2.applyColorMap((cv2.resize((d - lo) / (hi - lo), (800, round(800 / A))) * 255).astype(np.uint8), cv2.COLORMAP_MAGMA), cv2.cvtColor((cv2.resize(np.clip(N / 6, 0, 1), (800, round(800 / A))) * 255).astype(np.uint8), cv2.COLOR_GRAY2BGR), cv2.cvtColor((cv2.resize(D2, (800, round(800 / A))) * 255).astype(np.uint8), cv2.COLOR_GRAY2BGR)]))
print(place, 'depth', round(lo, 2), 'to', round(hi, 2), {f: f'{os.path.getsize(out + "/" + f) // 1024}K' for f in os.listdir(out)})
