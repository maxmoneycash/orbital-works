"""Split one of Roman's pictures into its stars and what is left without them.

    python starless.py PICTURE.png OUTDIR [--width 2048]

Writes gas.png (the picture with its stars taken out, small), mask.png (where the
picture has data) and stars.npy: x, y (0..1 across the picture), r, g, b (0..1,
the star's own light), flux. Everything comes from the picture's own pixels.
"""
import argparse, os
import cv2, numpy as np
from scipy import ndimage as ndi

ap = argparse.ArgumentParser()
ap.add_argument('src'); ap.add_argument('out')
ap.add_argument('--width', type=int, default=3072)
ap.add_argument('--small', type=int, default=9, help='window that swallows a faint star, px')
ap.add_argument('--k', type=float, default=5.0, help='how far above its surroundings a star must stand, in local noise')
ap.add_argument('--floor', type=float, default=0.05)
ap.add_argument('--max', type=int, default=120000)
ap.add_argument('--keep', default='', help='x,y,r;... places (fractions of the width) so bright that they look like a star but are gas')
a = ap.parse_args()
os.makedirs(a.out, exist_ok=True)
img = cv2.imread(a.src, cv2.IMREAD_COLOR)[:, :, ::-1].astype(np.float32) / 255
H, W = img.shape[:2]
L = img.max(2)

# Where there is data: the mosaic's own edge, with its small gaps closed.
have = (L > 0.012).astype(np.uint8)
gap = cv2.morphologyEx(1 - have, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))  # nothing was seen here, inside the edge or out
have = cv2.morphologyEx(have, cv2.MORPH_CLOSE, np.ones((61, 61), np.uint8))
lab, n = ndi.label(have); have = (lab == (1 + np.argmax(ndi.sum(have, lab, range(1, n + 1))))).astype(np.uint8)
have = cv2.erode(have, np.ones((5, 5), np.uint8))

# Big stars first: saturated cores, their halos and spikes, masked by how big the core is.
core = (img.min(2) > 0.86).astype(np.uint8)
for q in filter(None, a.keep.split(';')):
    kx, ky, kr = map(float, q.split(',')); cv2.circle(core, (int(kx * W), int(ky * H)), int(kr * W), 0, -1)
lab, n = ndi.label(core); big = np.zeros((H, W), np.uint8); bright = []
for i, s in enumerate(ndi.find_objects(lab), 1):
    m = lab[s] == i; area = int(m.sum())
    if area < 12: continue
    cy, cx = ndi.center_of_mass(m); cy += s[0].start; cx += s[1].start
    r = np.sqrt(area / np.pi); bright.append((cx, cy, r))
    cv2.circle(big, (int(cx), int(cy)), int(6 + 5.2 * r), 1, -1)
    if r > 5:  # its twelve spikes
        for q in range(12):
            t = np.pi * q / 6 + 0.0
            for off in (0,): cv2.line(big, (int(cx), int(cy)), (int(cx + np.cos(t + off) * 16 * r), int(cy + np.sin(t + off) * 16 * r)), 1, max(2, int(r * 0.5)))
print('bright stars', len(bright))

# Everything else: a star is small and stands above what is around it, so a low percentile of its neighbourhood is the gas.
u8 = (np.clip(img, 0, 1) * 255).astype(np.uint8)
def low(im, k):  # median, then an opening, keeps edges of gas and drops points
    m = np.dstack([cv2.medianBlur(im[:, :, c], k) for c in range(3)])
    e = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))
    return np.minimum(m, cv2.add(cv2.GaussianBlur(cv2.morphologyEx(im, cv2.MORPH_OPEN, e), (0, 0), k / 4), (6, 6, 6, 0)))
g1 = low(u8, a.small); g2 = low(g1, a.small * 2 + 1)
gas = cv2.GaussianBlur(np.minimum(g1, cv2.add(g2, (14, 14, 14, 0))), (0, 0), 1.2).astype(np.float32) / 255

def fill(im, w):
    """Fill where w is 0 from what is around it, coarse to fine (push and pull)."""
    if min(im.shape[:2]) < 3 or w.min() >= 0.999: return np.where(w[..., None] > 1e-4, im, im[w > 0].mean(0) if (w > 0).any() else 0)
    size = ((im.shape[1] + 1) // 2, (im.shape[0] + 1) // 2)
    wl = cv2.resize(w, size, interpolation=cv2.INTER_AREA); cl = cv2.resize(im * w[..., None], size, interpolation=cv2.INTER_AREA) / np.maximum(wl, 1e-5)[..., None]
    lo = fill(cl.astype(np.float32), np.clip(wl * 4, 0, 1).astype(np.float32))
    up = cv2.GaussianBlur(cv2.resize(lo, (im.shape[1], im.shape[0]), interpolation=cv2.INTER_LINEAR), (0, 0), 1.0)
    return (im * w[..., None] + up * (1 - w[..., None])).astype(np.float32)
def patch(im, bad, feather=3):
    """Fill the marked places, with a little of the grain around them so that they do not look wiped."""
    w = np.clip(1 - cv2.GaussianBlur(cv2.dilate(bad.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(np.float32), (0, 0), feather) * 2.2, 0, 1) * (bad == 0)
    return fill(im, w.astype(np.float32))

out = (have == 0) | (cv2.dilate(gap, np.ones((9, 9), np.uint8)) > 0)
gas = patch(gas, (big > 0) | out, 4)
# What still stands out as a small round spot is a star too: mark, fill, twice, from larger to smaller.
yy, xx = np.mgrid[-30:31, -30:31]
for k, thr in ((61, 0.055), (31, 0.04), (17, 0.03)):
    g = gas.max(2); base = cv2.medianBlur((g * 255).astype(np.uint8), min(k * 2 + 1, 121)).astype(np.float32) / 255
    d = cv2.GaussianBlur(g, (0, 0), 1.5) - base
    spot = (d > thr + 0.10 * base); lab, n = ndi.label(spot); bad = np.zeros((H, W), np.uint8)
    area = ndi.sum(spot, lab, range(1, n + 1)) if n else []
    for i, sl in enumerate(ndi.find_objects(lab)):
        h, w = sl[0].stop - sl[0].start, sl[1].stop - sl[1].start; A = area[i]
        # Round and small: a star. Long, ragged or large: gas.
        if max(h, w) > k or A < 0.42 * h * w or max(h, w) > 1.9 * min(h, w) + 2: continue
        cv2.circle(bad, ((sl[1].start + sl[1].stop) // 2, (sl[0].start + sl[0].stop) // 2), int(0.75 * max(h, w)) + 3, 1, -1)
    gas = patch(gas, (bad > 0) | out, 2); print('spots', k, int(ndi.label(bad)[1]))

# A filled place has no detail of its own: give it cloud of the same strength as the gas round it, or it is a bald spot up close.
rng = np.random.default_rng(3); cloud = sum(w * (lambda n: (n - n.mean()) / n.std())(cv2.resize(cv2.GaussianBlur(rng.standard_normal((H // k + 1, W // k + 1)).astype(np.float32), (0, 0), 2), (W, H), interpolation=cv2.INTER_CUBIC)) for k, w in ((3, 0.35), (8, 0.55), (20, 0.75)))
soft_hole = cv2.GaussianBlur(cv2.erode((big > 0).astype(np.uint8), np.ones((5, 5), np.uint8)).astype(np.float32), (0, 0), 7)
rough = np.abs(gas.mean(2) - cv2.GaussianBlur(gas.mean(2), (0, 0), 18)) / np.maximum(cv2.GaussianBlur(gas.mean(2), (0, 0), 18), 0.02); rough = cv2.GaussianBlur(rough * (big == 0), (0, 0), 90) / np.maximum(cv2.GaussianBlur((big == 0).astype(np.float32), (0, 0), 90), 0.05)
gas = np.clip(gas * (1 + (cloud * rough * 1.1 * soft_hole)[..., None]), 0, 1)

# The stars: local peaks in what was taken out.
res = np.clip(img - gas, 0, None); R = res.max(2) * have; R[big > 0] = 0
peak = (R == cv2.dilate(R, np.ones((5, 5), np.uint8)))
noise = cv2.GaussianBlur(R, (0, 0), 24)
ys, xs = np.nonzero(peak & (R > np.maximum(a.floor, a.k * 0.35 * noise)))
box = cv2.boxFilter(res, -1, (5, 5), normalize=False); wide = cv2.boxFilter(res, -1, (3, 3), normalize=False)
flux = box[ys, xs].max(1); order = np.argsort(-flux)[:a.max]; ys, xs, flux = ys[order], xs[order], flux[order]
col = wide[ys, xs]; col = col / np.maximum(col.max(1, keepdims=True), 1e-6)
rows = [np.c_[xs / W, ys / H, col, flux]]
def hue(p, r):
    """A burnt-out star's colour: its middle is white in the picture, so it is read off its glow, less whatever is behind it."""
    h, w = p.shape[:2]; y, x = np.mgrid[0:h, 0:w]; q = np.hypot(x - w // 2, y - h // 2) / max(r, 1); back = np.median(p[(q > 2.4) & (q < 3)], 0) if ((q > 2.4) & (q < 3)).sum() > 8 else np.zeros(3)
    e = np.clip(p - back, 0, None); m = (q < 2.2) & (e.max(2) > 0.10) & (p.max(2) < 0.985); c = e[m].mean(0) if m.sum() > 6 else np.ones(3); return c / max(c.max(), 1e-6)
B = []
for cx, cy, r in bright:
    y0, y1, x0, x1 = [int(v) for v in (max(0, cy - 3 * r - 3), min(H, cy + 3 * r + 4), max(0, cx - 3 * r - 3), min(W, cx + 3 * r + 4))]
    c = hue(img[y0:y1, x0:x1], r)
    B.append([cx / W, cy / H, *c, 25 + 3.2 * np.pi * r * r * 3])
if B: rows.insert(0, np.array(B))
S = np.vstack(rows).astype(np.float32); S = S[np.argsort(-S[:, 5])]
np.save(f'{a.out}/stars.npy', S)
w = a.width; h = round(H * w / W)
cv2.imwrite(f'{a.out}/gas.png', (np.clip(cv2.resize(gas, (w, h), interpolation=cv2.INTER_AREA)[:, :, ::-1], 0, 1) * 65535).astype(np.uint16))
cv2.imwrite(f'{a.out}/mask.png', cv2.resize(have * 255, (w, h), interpolation=cv2.INTER_AREA))
cv2.imwrite(f'{a.out}/gas-view.jpg', np.clip(cv2.resize(gas, (1500, round(1500 * H / W)), interpolation=cv2.INTER_AREA)[:, :, ::-1] * 255, 0, 255).astype(np.uint8))
print('stars', len(S), 'flux', np.percentile(S[:, 5], [1, 25, 50, 75, 99]).round(2), 'gas', (w, h))
