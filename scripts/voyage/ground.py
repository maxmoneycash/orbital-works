"""Roman's picture as ground to stand over: its own pixels, sharp, on the shape shape.py gave it.

    python ground.py PICTURE.png WORKDIR PLACE OUTDIR [--finds NEARDIR]

Writes, for the app (src/voyage/ground.ts):
  hd/C_R.webp, md/C_R.webp   the picture in squares, 1024 and 512 pixels, eight and four of them shared with the next
  relief.webp                how far back each point is, and under it how much is left near the picture's ragged edge
  lift.webp, lift.bin        the brightest stars (and a cluster's near galaxies), cut out of the picture to stand in front of it
  FIND-true.webp             Roman's full size round a find, where that is finer than the squares

Nothing is painted that Roman did not see. Where something was lifted off, what is
round it flows in; seen from where Roman was, the two add up to the picture again.
"""
import json, os, sys
import cv2, numpy as np
from roman import close
args = [a for a in sys.argv[1:] if not a.startswith('--')]; src, work, place, out = args[:4]; here = os.path.dirname(os.path.abspath(__file__)); R = json.load(open(f'{here}/ground.json'))[place]
cols, rows = R['grid']; IN, PAD = 1008, 8; W, H = cols * IN, rows * IN; rng = np.random.default_rng(9)
full = cv2.imread(src, cv2.IMREAD_COLOR); A = full.shape[1] / full.shape[0]; img = cv2.resize(full, (W, H), interpolation=cv2.INTER_AREA if W <= full.shape[1] else cv2.INTER_CUBIC); del full
meta = json.load(open(f'{out}/place.json')); px = 2 / H      # one pixel, half heights (down; across it is very nearly the same)

def flow(p, w):
    """Fill what is not known (w 0) from what is round it, the near before the far."""
    h, k = w.shape
    if min(h, k) <= 3: return p * w[..., None] + (p * w[..., None]).sum((0, 1)) / max(w.sum(), 1e-6) * (1 - w[..., None])
    half = ((k + 1) // 2, (h + 1) // 2); lw = cv2.resize(w, half, interpolation=cv2.INTER_AREA); lp = cv2.resize(p * w[..., None], half, interpolation=cv2.INTER_AREA) / np.maximum(lw, 1e-6)[..., None]
    up = cv2.resize(flow(lp * (lw > 0)[..., None], np.clip(lw * 3, 0, 1)), (k, h), interpolation=cv2.INTER_LINEAR); return p * w[..., None] + cv2.GaussianBlur(up, (0, 0), .8) * (1 - w[..., None])

# ── The shape ──
ny, nx = rows * 56, cols * 56; small = lambda x: cv2.resize(x, (nx + 1, ny + 1), interpolation=cv2.INTER_AREA); per = ny / 2      # points in one half height
low = cv2.resize(img, (nx + 1, ny + 1), interpolation=cv2.INTER_AREA).astype(np.float32) / 255; L = low @ np.float32([.15, .55, .3]); g = lambda x, s: cv2.GaussianBlur(x, (0, 0), s * per)
V, U = np.mgrid[0:ny + 1, 0:nx + 1].astype(np.float32); U /= nx; V /= ny
if R['kind'] == 'cloud':
    form = cv2.imread(f'{work}/form-kept.webp' if os.path.exists(f'{work}/form-kept.webp') else f'{out}/form.webp', 0).astype(np.float32) / 255; h = form.shape[0] // 5; d = meta['lo'] + small(form[:h]) * (meta['hi'] - meta['lo']); dust = small(form[4 * h:]) if form.shape[0] >= 5 * h else 0 * d
    d = g(d, .008) - R.get('dust', .05) * g(dust, R.get('wide', .03))
else:       # no form was made for these: a gentle one. Bright is near, and some places are known to be further back.
    if R['kind'] == 'warm': L = np.clip((low[..., 2] - low[..., 0]) * 1.5 + .35 * L, 0, 1)      # warm dust stands in front of cold light
    w = R.get('soft', .05); d = R.get('at', 0) - R.get('rise', .3) * (g(L, w) / max(1e-6, np.percentile(g(L, w), 99.8))).clip(0, 1) ** R.get('power', .7)
    for b in R.get('hollows', []): d += b['deep'] * np.exp(-((((U - b['x']) * 2 * A) ** 2 + ((V - b['y']) * 2) ** 2) / b['r'] ** 2))
    if R.get('roll'): n = cv2.resize(rng.standard_normal((7, 9)).astype(np.float32), (nx + 1, ny + 1), interpolation=cv2.INTER_CUBIC); d += R['roll'] * g(n, .12)
# No slope steeper than this: a picture has one line of pixels for a cliff.
step = R.get('steepest', .72) / per; cross = cv2.getStructuringElement(cv2.MORPH_CROSS, (3, 3)); full3 = np.ones((3, 3), np.uint8)
def under(e):
    for _ in range(int((e.max() - e.min()) / step) + 2): e = np.minimum(e, np.minimum(cv2.erode(e, cross) + step, cv2.erode(e, full3) + step * 1.414))
    return e
d = g((under(d.astype(np.float32)) - under(-d.astype(np.float32))) / 2, .006)
tiny = cv2.resize(img, (W // 8, H // 8), interpolation=cv2.INTER_AREA); have = (tiny.max(2) > 3).astype(np.uint8); have = cv2.morphologyEx(have, cv2.MORPH_CLOSE, np.ones((15, 15), np.uint8)); n, lab, st, _ = cv2.connectedComponentsWithStats(have); have = (lab == 1 + np.argmax(st[1:, 4])).astype(np.uint8); have = cv2.copyMakeBorder(have, 1, 1, 1, 1, cv2.BORDER_CONSTANT, value=0)
# How far in from the ragged edge; the outermost bit, where the mosaic is all teeth, is not shown.
off = cv2.distanceTransform(have, cv2.DIST_L2, 5)[1:-1, 1:-1] * 8 * px; edge = small(np.clip((off - .03) / R.get('fade', .12), 0, 1).astype(np.float32)); edge = edge * edge * (3 - 2 * edge)
# Its rim comes up toward Earth all the way round, like a bowl's: whoever flies low over it has the picture on every side, not the black it ends in. No steeper than half upright, or its stars would be streaks.
d -= g(R.get('bowl', .45) * np.clip(1 - small(off.astype(np.float32)) / R.get('rim', .85), 0, 1) ** 2, .05); lo, hi = float(d.min()), float(d.max())
cv2.imwrite(f'{out}/relief.webp', (np.vstack([(d - lo) / (hi - lo), edge]) * 255 + .5).clip(0, 255).astype(np.uint8), [cv2.IMWRITE_WEBP_QUALITY, 96])
deep = lambda u, v: float(cv2.remap(d, np.float32([[u * nx]]), np.float32([[v * ny]]), cv2.INTER_LINEAR)[0, 0])

# ── What stands in front of it ──
# A cluster stands in front of an empty sky. How bright that is, block by block: what is there where nothing is.
sky = None; disc_ = lambda k: cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * int(k) + 1,) * 2)
if R.get('galaxies'):
    t8 = cv2.resize(img, (W // 8, H // 8), interpolation=cv2.INTER_AREA).astype(np.float32); sky = np.float32([[np.percentile(t8[y * 63:y * 63 + 63, x * 63:x * 63 + 63].reshape(-1, 3), 45, axis=0) for x in range(W // 504)] for y in range(H // 504)]); sky = cv2.resize(cv2.medianBlur(sky, 3), (W // 8, H // 8), interpolation=cv2.INTER_LINEAR); sky = cv2.GaussianBlur(sky, (0, 0), 30) / 255
    holes = []; hole = np.zeros((H, W), np.uint8)
def bare(x0, y0, n, p, m):
    """What stays when something is lifted off that sky, with all of its light, out to the last of its glow: the sky, and the small things beside it."""
    yy, xx = np.mgrid[0:n, 0:n]; win = 1 - ramp(.86, 1, np.hypot(xx - n / 2 + .5, yy - n / 2 + .5) / (n / 2))[..., None]; s = cv2.resize(sky[y0 // 8:(y0 + n) // 8 + 1, x0 // 8:(x0 + n) // 8 + 1], (n, n), interpolation=cv2.INTER_LINEAR); soft = cv2.GaussianBlur(cv2.morphologyEx(p, cv2.MORPH_OPEN, disc_(5)), (0, 0), 2)
    b = np.minimum(p, s + np.clip(p - soft, 0, 1) * (1 - m) + rng.normal(0, .004, p.shape)); holes.append((x0, y0, n, m)); hole[y0:y0 + n, x0:x0 + n] |= m[..., 0] > .1; return np.clip(p + (b - p) * win, 0, 1).astype(np.float32)
ramp = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1)); cut = []; spared = [(f['x'], f['y'], f['near'] / 2) for f in R.get('finds', [])]
def clean(p, behind):
    """What was in front, as light laid over what was behind it (a screen, not a sum: a burnt-out middle stays white wherever it is seen). No star is green."""
    s = np.clip((p - behind) / np.maximum(1 - behind, .02), 0, 1); s[..., 1] = np.minimum(s[..., 1], .5 * (s[..., 2] + np.maximum(s[..., 0], s[..., 2] * .55)) + .02); return s
def grain(cx, cy, r, glow, n):
    """The small-scale unevenness of the picture just beside a star, for where the star hid it: smooth, it would be a bald spot."""
    best = None
    for a in np.arange(8) * np.pi / 4:
        x0, y0 = int(cx + np.cos(a) * glow * 2.3) - r, int(cy + np.sin(a) * glow * 2.3) - r
        if x0 < 0 or y0 < 0 or x0 + n > W or y0 + n > H: continue
        q = img[y0:y0 + n, x0:x0 + n].astype(np.float32) / 255; f = np.clip(q - cv2.GaussianBlur(q, (0, 0), 7), -.10, .10); s = float(np.abs(f).mean())
        if best is None or s < best[0]: best = (s, f)
    return best[1] if best else np.zeros((n, n, 3), np.float32)
def take(cx, cy, core, name=''):
    """Lift a star off: its middle, its glow and its twelve spikes. What is left behind flows in from round it."""
    glow = 6 + 5.2 * core if core > 1.5 else 0; long = 16 * core if core > 4 else 0; r = int(min(420, max(glow * 1.35, long * 1.02, 9))) + 3; x0, y0 = int(cx) - r, int(cy) - r; n = 2 * r + 1
    if x0 < 0 or y0 < 0 or x0 + n > W or y0 + n > H: return
    p = img[y0:y0 + n, x0:x0 + n].astype(np.float32) / 255; yy, xx = np.mgrid[0:n, 0:n]; q = np.hypot(xx - (cx - x0), yy - (cy - y0)); light = p.max(2)
    if not glow:     # a small one: out to where it no longer stands out
        ring = [np.median(light[(q >= k) & (q < k + 1)]) for k in range(r - 1)]; far = np.median(light[q > r - 3]); glow = next((k for k in range(2, r - 2) if ring[k] < far + .05 * (light[r, r] - far) + .008), r - 3) + 1.5
    m = (q < glow).astype(np.float32)
    if long:
        s = np.zeros((n, n), np.uint8)
        for k in range(12): a = np.pi * k / 6; cv2.line(s, (int(cx - x0), int(cy - y0)), (int(cx - x0 + np.cos(a) * long), int(cy - y0 + np.sin(a) * long)), 1, max(3, int(core * .55)))
        m = np.maximum(m, s)
    if sky is not None: b = bare(x0, y0, n, p, np.clip(cv2.GaussianBlur(cv2.dilate(m, disc_(2)), (0, 0), 1.5), 0, 1)[..., None].astype(np.float32)); cut.append((clean(p, b), (x0 + n / 2) / W, (y0 + n / 2) / H, n / 2 / W, core, glow * px)); img[y0:y0 + n, x0:x0 + n] = (b * 255 + rng.random(p.shape)).astype(np.uint8); return
    known = np.clip(1 - cv2.GaussianBlur(m, (0, 0), 1.0) * 1.6, 0, 1); behind = flow(p, known.astype(np.float32)); behind = np.clip(behind + grain(cx, cy, r, glow, n) * (1 - known)[..., None], 0, 1); star = clean(p, behind)
    # Only what clearly is the star goes with it: a last faint disc of cloud stays on the ground, where it was.
    k = ramp(.012, .09, star.max(2))[..., None]; star = star * k; img[y0:y0 + n, x0:x0 + n] = (np.clip(np.minimum(p, behind + (p - behind) * (1 - k)), 0, 1) * 255 + rng.random(p.shape)).astype(np.uint8); cut.append((star, (x0 + n / 2) / W, (y0 + n / 2) / H, n / 2 / W, core, glow * px))
S = np.load(f'{work}/stars.npy'); was = R['made']; own = S[S[:, 6] > 0] if S.shape[1] > 6 and R.get('own') else S; own = own[np.argsort(-own[:, 5])]
for x, y, f in own[: R['lift'] * 3, [0, 1, 5]]:
    if len(cut) >= R['lift']: break
    if edge[int(y * ny), int(x * nx)] < .5 or any(abs(x - a) < c and abs(y - b) < c * A for a, b, c in spared): continue
    core = np.sqrt(max(f - 25, 0) / (9.6 * np.pi)) * W / was; cx, cy = x * W, y * H; k = int(4 + core); w = img[max(0, int(cy) - k):int(cy) + k + 1, max(0, int(cx) - k):int(cx) + k + 1].max(2).astype(np.float32)
    if w.size == 0 or w.max() < 60: continue
    j = np.argwhere(w > .97 * w.max()).mean(0); cy, cx = max(0, int(cy) - k) + j[0], max(0, int(cx) - k) + j[1]; take(cx, cy, core)
print(place, (W, H), 'relief', round(lo, 2), round(hi, 2), 'lifted', len(cut), 'cores', np.percentile([c[4] for c in cut], [10, 50, 90, 99]).round(1) if cut else '', flush=True)
if R.get('galaxies'):    # a cluster's near galaxies, as galaxies.py cut them, taken off the ground here
    B = np.fromfile(f'{work}/cut/galaxies.bin', '<f4').reshape(-1, 10); atlas = cv2.imread(f'{work}/cut/atlas.webp'); T = atlas.shape[1]; near = B[B[:, 2] < R['galaxies']]; rest = B[B[:, 2] >= R['galaxies']]; rest = rest[np.argsort(-rest[:, 3])][: R.get('more', 0)].copy()
    for g0 in rest: g0[2] = deep(g0[0], g0[1]) - (.08 + .55 * rng.random())      # the larger of the ones behind: a little in front of the wall of the rest
    near = np.vstack([near, rest]); near = near[[not any(abs(x - a) < c and abs(y - b) < c * A for a, b, c in spared) for x, y in near[:, :2]]]      # not where Roman's full size is laid over the ground
    for g0 in sorted(near.tolist(), key=lambda q: -q[3]):
        u, v, z, half, *_, ax, ay, a1, disc = g0; n = int(round(half * 2 * W)); x0, y0 = int(round(u * W - n / 2)), int(round(v * H - n / 2))
        if n < 6 or x0 < 0 or y0 < 0 or x0 + n > W or y0 + n > H: continue
        c = atlas[int(round(ay * T)):int(round((ay + a1) * T)), int(round(ax * T)):int(round((ax + a1) * T))]; c = cv2.resize(c, (n, n), interpolation=cv2.INTER_CUBIC).astype(np.float32); p = img[y0:y0 + n, x0:x0 + n].astype(np.float32)
        m = np.clip(cv2.GaussianBlur(c.max(2), (0, 0), 1.5) / 10 - .3, 0, 1); m = np.clip(cv2.GaussianBlur(cv2.dilate(m, disc_(1 + n * .025)), (0, 0), 1 + n * .012), 0, 1)
        if n > 60:      # a wider piece: its halo goes on past the one it was measured in
            k = min(int(n * .28), x0, y0, W - x0 - n, H - y0 - n); x0 -= k; y0 -= k; n += 2 * k; half = n / 2 / W; m = cv2.copyMakeBorder(m, k, k, k, k, cv2.BORDER_CONSTANT, value=0)
        m = m[..., None].astype(np.float32); p = img[y0:y0 + n, x0:x0 + n].astype(np.float32) / 255; behind = bare(x0, y0, n, p, m); img[y0:y0 + n, x0:x0 + n] = (behind * 255 + .5).astype(np.uint8); light = clean(p, behind)
        if n > 80:      # a large one again, out of Roman's full size
            t = int(min(n * 3, 400 if half > .016 else 128)); t = int(min(n * 4, 640)) if any(np.hypot((u - a) * A, v - b) < .006 for a, b in R['at_finds']) else t; fine = f'{work}/fine-{u:.4f}-{v:.4f}-{t}.png'
            if not os.path.exists(fine): close(place, u, v, half * 2, t).save(fine)
            hd = cv2.resize(cv2.imread(fine), (t, t), interpolation=cv2.INTER_AREA).astype(np.float32) / 255; to = (hd.shape[1], hd.shape[0]); big = lambda x: cv2.resize(x, to, interpolation=cv2.INTER_CUBIC); mh = np.clip(big(m), 0, 1)[..., None]; light = clean(hd * mh + big(p) * (1 - mh), big(behind))
        cut.append((light, u, v, half, -1, z, *g0[4:6], disc))
    # Nobody has seen the sky behind a galaxy. A bare disc of it would be a hole, so it goes on as it is right beside it.
    t8 = cv2.resize(img, (W // 8, H // 8), interpolation=cv2.INTER_AREA).astype(np.float32).max(2)
    for x0, y0, n, m in holes:
        best = None; here = float(sky[min(H // 8 - 1, (y0 + n // 2) // 8), min(W // 8 - 1, (x0 + n // 2) // 8)].max() * 255)
        for far in (1.05, 1.5, 2.1, 2.9, 4):
            for a in np.arange(14) * np.pi / 7 + far:
                x, y = int(x0 + np.cos(a) * far * n), int(y0 + np.sin(a) * far * n)
                if x < 0 or y < 0 or x + n > W or y + n > H: continue
                s = t8[y // 8:(y + n) // 8 + 1, x // 8:(x + n) // 8 + 1]; cost = 260 * float((hole[y:y + n:3, x:x + n:3] > 0).mean()) + 2.5 * abs(float(np.percentile(s, 48)) - here) + .25 * float(np.percentile(s, 98)) + 900 * float((s < 2).mean()) + far
                if best is None or cost < best[0]: best = (cost, x, y)
        if best: _, x, y = best; img[y0:y0 + n, x0:x0 + n] = (img[y0:y0 + n, x0:x0 + n] * (1 - m) + img[y:y + n, x:x + n] * m + .5).astype(np.uint8); hole[y0:y0 + n, x0:x0 + n][m[..., 0] > .5] = 0
    # And whatever smooth light is still left over from what was lifted.
    soft = cv2.resize(img, (W // 4, H // 4), interpolation=cv2.INTER_AREA).astype(np.float32) / 255; soft = cv2.GaussianBlur(cv2.morphologyEx(soft, cv2.MORPH_OPEN, disc_(4)), (0, 0), 3); soft = np.clip(soft - cv2.resize(sky, (W // 4, H // 4)) - .006, 0, 1) * 255
    for y in range(0, H, 504): img[y:y + 504] = np.clip(img[y:y + 504] - cv2.warpAffine(soft, np.float32([[4, 0, 1.5], [0, 4, 1.5 - y]]), (W, 504), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE) + .5, 0, 255).astype(np.uint8)
if cut:     # side by side in one picture, largest first
    size = [int(np.clip(min(c[0].shape[0], 40 + .30 * c[0].shape[0]) if len(c) < 7 else c[0].shape[0], 10, 256 if len(c) < 7 else 640)) for c in cut]; order = np.argsort(-np.array(size)); T = 2048; sheet = np.zeros((4096, T, 3), np.float32); rec = np.zeros((len(cut), 10), '<f4'); sx = sy = shelf = 0; k = 0
    for i in order:
        c, n = cut[i], size[i]
        if sx + n + 2 > T: sx = 0; sy += shelf + 2; shelf = 0
        assert sy + n + 2 <= 4096, f'no room for {len(cut) - k} of what was lifted: make the pieces smaller'
        sheet[sy + 1:sy + 1 + n, sx + 1:sx + 1 + n] = cv2.resize(c[0], (n, n), interpolation=cv2.INTER_AREA) if n != c[0].shape[0] else c[0]
        if len(c) > 6: z, slope, disc = c[5], c[6:8], 1 if c[8] else .5
        else:       # a little above the ground, or well in front of it: the largest are the nearest to us
            # The larger it is, the more there is hidden behind it: it stays close enough to go on hiding it. The small ones are anywhere between there and here.
            z = deep(c[1], c[2]) - (.012 + 1.1 * c[5] + .02 * rng.random() if c[4] > 2.5 else .03 + .55 * rng.random() ** 2.2); slope, disc = (0, 0), 0
        rec[k] = (c[1], c[2], z, c[3], *slope, (sx + 1) / T, (sy + 1) / T, n / T, disc); k += 1; sx += n + 2; shelf = max(shelf, n)
    tall = int(np.ceil((sy + shelf + 2) / 256) * 256); rec[:k].tofile(f'{out}/lift.bin'); cv2.imwrite(f'{out}/lift.webp', (sheet[:tall] * 255 + .5).clip(0, 255).astype(np.uint8), [cv2.IMWRITE_WEBP_QUALITY, 90])
else: k = tall = 0; T = 2048

# ── The squares ──
for n in ('hd', 'md'): os.makedirs(f'{out}/{n}', exist_ok=True)
wide = cv2.copyMakeBorder(img, PAD, PAD, PAD, PAD, cv2.BORDER_REFLECT_101); total = [0, 0]
for r in range(rows):
    for c in range(cols):
        t = wide[r * IN:r * IN + IN + 2 * PAD, c * IN:c * IN + IN + 2 * PAD]
        for i, (n, im) in enumerate((('hd', t), ('md', cv2.resize(t, (512, 512), interpolation=cv2.INTER_AREA)))): f = f'{out}/{n}/{c}_{r}.webp'; cv2.imwrite(f, im, [cv2.IMWRITE_WEBP_QUALITY, R.get('quality', 80)]); total[i] += os.path.getsize(f)
cv2.imwrite(f'{out}/ground.webp', cv2.resize(img, (1536 if A > 1 else 1280, round((1536 if A > 1 else 1280) / A)), interpolation=cv2.INTER_AREA), [cv2.IMWRITE_WEBP_QUALITY, 82])
stands = [c for c in cut if len(c) > 6]; back = lambda x, y: next((c[5] for c in stands if np.hypot((c[1] - x) * A, c[2] - y) < .004), None); sharp = []
for f in R.get('finds', []):      # Roman's full size round a find
    src1 = f'{work}/../near/{place}-{f["id"]}/src.png'; os.makedirs(os.path.dirname(src1), exist_ok=True)
    if not os.path.exists(src1): close(place, f['x'], f['y'], f['near'], 1536).save(src1)
    cv2.imwrite(f'{out}/{f["id"]}-true.webp', cv2.imread(src1), [cv2.IMWRITE_WEBP_QUALITY, R.get('quality', 80)]); sharp.append(f['id'])
meta['ground'] = {'grid': [cols, rows], 'lo': round(lo, 4), 'hi': round(hi, 4), 'lift': int(k), 'sheet': [T, tall], 'close': sharp}; meta['finds'] = [round(z if (z := back(*p)) is not None else deep(*p), 3) for p in R['at_finds']]; json.dump(meta, open(f'{out}/place.json', 'w'))
print(place, f'squares {cols * rows}, sharp {total[0] / 1e6:.1f} MB, half {total[1] / 1e6:.1f} MB, lift {k} on {T}x{tall} ({os.path.getsize(f"{out}/lift.webp") // 1024 if k else 0}K), relief {os.path.getsize(f"{out}/relief.webp") // 1024}K, finds {meta["finds"]}')
