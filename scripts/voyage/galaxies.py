"""Cut the galaxies out of one of Roman's deep pictures, each with its own pixels.

    python galaxies.py PICTURE.png WORKDIR [--atlas 2048] [--most 1500]

Writes atlas.png (the cut-outs, side by side, as light on black), galaxies.npy
(where each is, how large, how round and which way it leans, its colour), and
stars.npy (everything too small to have a shape, and the Milky Way's own stars,
which Roman's spikes give away).
"""
import argparse, os
import cv2, numpy as np
from scipy import ndimage as ndi

ap = argparse.ArgumentParser(); ap.add_argument('src'); ap.add_argument('out')
ap.add_argument('--atlas', type=int, default=2048); ap.add_argument('--most', type=int, default=1600); ap.add_argument('--points', type=int, default=40000)
ap.add_argument('--skip', default='', help='x,y,r;... places (fractions of the width) handled another way')
a = ap.parse_args(); os.makedirs(a.out, exist_ok=True)
img = cv2.imread(a.src, cv2.IMREAD_COLOR)[:, :, ::-1].astype(np.float32) / 255; H, W = img.shape[:2]
sees = cv2.erode(cv2.morphologyEx((img.max(2) > 0.012).astype(np.uint8), cv2.MORPH_CLOSE, np.ones((41, 41), np.uint8)), np.ones((9, 9), np.uint8))
sky = np.array([np.median(img[:, :, c][sees > 0]) for c in range(3)], np.float32); img = np.clip(img - sky - 0.012, 0, None) * sees[..., None]
L = img @ np.float32([0.35, 0.40, 0.25])

# Blobs at every size: where the picture is brighter than its surroundings on the scale of the blob itself.
found = []
for s in [1.6 * 1.42 ** i for i in range(11)]:
    k = max(1, int(s // 3)); im = cv2.resize(L, (W // k, H // k), interpolation=cv2.INTER_AREA) if k > 1 else L; t = s / k
    r = cv2.GaussianBlur(im, (0, 0), t) - cv2.GaussianBlur(im, (0, 0), t * 1.6)
    pk = (r == cv2.dilate(r, np.ones((5, 5), np.uint8))) & (r > 0.010 + 0.004 / t) & (r > 0.13 * cv2.GaussianBlur(im, (0, 0), t))
    ys, xs = np.nonzero(pk); found += [(x * k + k / 2, y * k + k / 2, s, float(v)) for x, y, v in zip(xs, ys, r[ys, xs])]
F = np.array(found, np.float32); F = F[np.argsort(-F[:, 3] * F[:, 2] ** 0.35)]
print('blobs', len(F))
# Keep the size each object answers to best; drop the smaller and larger echoes of it.
keep = []; grid = {}
for x, y, s, v in F:
    c = (int(x // 64), int(y // 64)); near = [q for i in (-1, 0, 1) for j in (-1, 0, 1) for q in grid.get((c[0] + i, c[1] + j), [])]
    if any(np.hypot(x - X, y - Y) < max(1.15 * S, 0.75 * s) for X, Y, S, V in near): continue
    keep.append((x, y, s, v)); grid.setdefault(c, []).append((x, y, s, v))
K = np.array(keep, np.float32); print('objects', len(K))

Ls = cv2.GaussianBlur(L, (0, 0), 0.8)
def middle(x, y, s):
    """The brightest point near a blob's middle, to a pixel."""
    r = int(max(2, s)); y0, x0 = max(0, int(y) - r), max(0, int(x) - r); w = Ls[y0:int(y) + r + 1, x0:int(x) + r + 1]; m = w > 0.985 * w.max(); yy, xx = np.nonzero(m); return x0 + xx.mean(), y0 + yy.mean()
def rays(x, y, near=16, out=58):
    """How many narrow rays leave a point. A ray keeps its direction as it goes out; a neighbour is only at one distance."""
    th = np.arange(720) / 720 * 2 * np.pi; m = []
    for r in np.geomspace(near, out, 9):
        px, py = x + np.cos(th) * r, y + np.sin(th) * r
        if px.min() < 0 or py.min() < 0 or px.max() >= W - 1 or py.max() >= H - 1: return 0
        v = Ls[(py + .5).astype(int), (px + .5).astype(int)]; m.append((v + 0.004) / (ndi.median_filter(v, 41, mode='wrap') + 0.004))
    p = ndi.gaussian_filter1d(np.median(m, 0), 1.2, mode='wrap'); return int(((p > 1.22) & (p == ndi.maximum_filter1d(p, 19, mode='wrap'))).sum())
def flow(p, known):
    """Fill what is not known from what is round it, the near before the far."""
    h, w = known.shape
    if min(h, w) <= 3: return p * known[..., None] + (p * known[..., None]).sum((0, 1)) / max(known.sum(), 1e-6) * (1 - known[..., None])
    half = ((w + 1) // 2, (h + 1) // 2); k = cv2.resize(known, half, interpolation=cv2.INTER_AREA); q = cv2.resize(p * known[..., None], half, interpolation=cv2.INTER_AREA) / np.maximum(k, 1e-6)[..., None]
    up = cv2.resize(flow(q * (k > 0)[..., None], np.clip(k * 2, 0, 1)), (w, h), interpolation=cv2.INTER_LINEAR); return p * known[..., None] + cv2.GaussianBlur(up, (0, 0), 1.0) * (1 - known[..., None])
gal, pts = [], []
for x, y, s, v in K:
    xi, yi = int(x), int(y); peak = L[max(0, yi - 2):yi + 3, max(0, xi - 2):xi + 3].max()
    if peak > 0.80:
        mx_, my_ = middle(x, y, s)
        near = rays(mx_, my_); far = rays(mx_, my_, 70, 170) if s > 11 else 0      # rays only far out are neighbours round a big smooth galaxy
        w = img[max(0, yi - 5):yi + 6, max(0, xi - 5):xi + 6]; burnt = (w.min(2) > 0.86).mean()                    # a star's middle is burnt out; a galaxy's is not
        if near >= 7 or (burnt > 0.29 and far >= 10): pts.append((mx_, my_, s, 1, peak)); continue
    (gal if s >= 3.0 else pts).append((x, y, s, 0, peak))
# What lies on a bright star's spikes or in its glare is a piece of it.
glare = [(x, y, s * 3.2) for x, y, s, star, peak in pts if star and s > 7]
clear = lambda g: g[3] or all(np.hypot(g[0] - X, g[1] - Y) > R for X, Y, R in glare)
gal = [g for g in gal if clear(g)]; pts = [g for g in pts if clear(g)]
for q in filter(None, a.skip.split(';')):
    X, Y, R = map(float, q.split(',')); gal = [g for g in gal if np.hypot(g[0] / W - X, (g[1] - Y * H) / W) > R]
print('stars of ours', sum(p[3] for p in pts), 'galaxies with a shape', len(gal), 'without', len(pts))

# Shapes, then cut-outs, largest first, packed on shelves.
gal.sort(key=lambda g: -g[2] * (0.5 + g[4])); A = a.atlas; atlas = np.zeros((A, A, 3), np.float32); rec = []; sx = sy = 0; shelf = 0; cuts = []
# Smallest first, each taken out of the picture as it is cut: a galaxy seen on top of a larger one is not cut again with it.
taken = np.zeros((H, W), np.float32)      # where something was cut out already
for x, y, s, _, peak in sorted(gal[: a.most], key=lambda g: g[2]):
    R = int(np.ceil(s * 3.0)); x0, y0 = int(x) - R, int(y) - R; n = 2 * R + 1
    if x0 < 0 or y0 < 0 or x0 + n >= W or y0 + n >= H: continue
    p = img[y0:y0 + n, x0:x0 + n]; l = L[y0:y0 + n, x0:x0 + n]; yy, xx = np.mgrid[-R:R + 1, -R:R + 1].astype(np.float32); rr = np.hypot(xx, yy)
    w = np.clip(l, 0, 0.6) * np.exp(-(rr / (2.2 * s)) ** 2); m = w.sum() + 1e-6; ux, uy = (w * xx).sum() / m, (w * yy).sum() / m
    # Where a neighbour in front of a large one was cut out there is a flat hole: the light round it flows in.
    gone = taken[y0:y0 + n, x0:x0 + n]
    if s > 8 and (gone * (rr < 2.8 * s)).max() > 0.15:
        p = flow(p, (cv2.dilate(gone, np.ones((3, 3), np.uint8)) < 0.03).astype(np.float32)); l = p @ np.float32([0.35, 0.40, 0.25]); w = np.clip(l, 0, 0.6) * np.exp(-(rr / (2.2 * s)) ** 2); m = w.sum() + 1e-6; ux, uy = (w * xx).sum() / m, (w * yy).sum() / m
    cxx, cyy, cxy = (w * (xx - ux) ** 2).sum() / m, (w * (yy - uy) ** 2).sum() / m, (w * (xx - ux) * (yy - uy)).sum() / m
    ev, vec = np.linalg.eigh([[cxx, cxy], [cxy, cyy]]); ratio = float(np.sqrt(max(ev[0], 1e-3) / max(ev[1], 1e-3))); ang = float(np.arctan2(vec[1, 1], vec[0, 1]))
    # Its own light and nothing of its neighbours': an oval window that follows its shape.
    c, z = np.cos(ang), np.sin(ang); e1 = (xx - ux) * c + (yy - uy) * z; e2 = -(xx - ux) * z + (yy - uy) * c; q = np.hypot(e1, e2 / max(ratio, 0.35)) / (s * 2.95)
    win = np.clip((1 - q) * 2.2, 0, 1); win *= win * (3 - 2 * win)
    if s > 14:  # a large smooth one: small bright things toward its edge are not part of it
        soft = cv2.medianBlur((np.clip(l, 0, 1) * 255).astype(np.uint8), int(s // 3) * 2 + 1).astype(np.float32) / 255; far = np.clip((q - 0.42) * 6, 0, 1); hold = np.clip(soft * 1.25 / np.maximum(l, 1e-4), 0, 1); p = p * (1 - far + far * hold)[..., None]
    edge = (q > 0.86) & (q < 1.12); under = np.median(p[edge], 0) if edge.sum() > 8 else 0; cut = np.clip(p - under, 0, None) * win[..., None]
    img[y0:y0 + n, x0:x0 + n] = np.clip(img[y0:y0 + n, x0:x0 + n] - cut, 0, None); L[y0:y0 + n, x0:x0 + n] = img[y0:y0 + n, x0:x0 + n] @ np.float32([0.35, 0.40, 0.25])
    if s > 3.5: taken[y0:y0 + n, x0:x0 + n] = np.maximum(taken[y0:y0 + n, x0:x0 + n], win)
    col = (cut * l[..., None]).sum((0, 1)); col = col / max(col.max(), 1e-6)
    cuts.append((cut, x + ux, y + uy, s, ratio, ang, col, float(cut.sum())))
size = lambda c: max(12, min(int(np.ceil(c[0].shape[0] * 0.86)), 236))
cuts.sort(key=lambda c: -size(c))
for cut, x, y, s, ratio, ang, col, light in cuts:
    n = size((cut,)); 
    if sx + n + 2 > A: sx = 0; sy += shelf + 2; shelf = 0
    if sy + n + 2 > A: break
    atlas[sy + 1:sy + 1 + n, sx + 1:sx + 1 + n] = cv2.resize(cut, (n, n), interpolation=cv2.INTER_AREA) if n != cut.shape[0] else cut
    rec.append((x / W, y / H, cut.shape[0] / 2 / W, ratio, ang, *col, light, (sx + 1) / A, (sy + 1) / A, n / A)); sx += n + 2; shelf = max(shelf, n)
G = np.array(rec, np.float32); np.save(f'{a.out}/galaxies.npy', G)
cv2.imwrite(f'{a.out}/atlas.png', (np.clip(atlas, 0, 1)[:, :, ::-1] * 255 + 0.5).astype(np.uint8))
S = []
for x, y, s, star, peak in pts:
    xi, yi = int(x), int(y); k = int(3 + 2.2 * s) if star else 2; p = img[max(0, yi - k):yi + k + 1, max(0, xi - k):xi + k + 1]
    if not star: ring = img[max(0, yi - 7):yi + 8, max(0, xi - 7):xi + 8].reshape(-1, 3); p = np.clip(p - np.median(ring, 0), 0, None)  # its own light, not that of a large neighbour it lies on
    c = p.sum((0, 1)); f = float(c.max()); mild = p[p.min(2) < 0.8] if star else p.reshape(-1, 3); col = (mild if len(mild) else p.reshape(-1, 3)).sum(0)
    S.append((x / W, y / H, *(col / max(col.max(), 1e-6)), f, star))
S = np.array(S, np.float32); S = S[np.argsort(-S[:, 5])][: a.points]; np.save(f'{a.out}/stars.npy', S)
print('cut out', len(G), 'points', len(S), 'atlas used', round((sy + shelf) / A, 2))
