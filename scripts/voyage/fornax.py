"""Fornax A: a galaxy as deep as it is wide, made of stars, and the things around it.

    python fornax.py PICTURE.png WORKDIR OUTDIR      (after starless.py; before shape.py)

The glow says how much starlight there is along each line of sight. The stars
drawn here are spread along it the way an old round galaxy's are, more of them
the brighter it glows. Its neighbour, the spiral NGC 1317, is cut out as a disc;
NASA says which of the two is nearer is not yet known.
"""
import json, os, subprocess, sys
import cv2, numpy as np
from pack import galaxies
src, work, out = sys.argv[1:4]; here = os.path.dirname(os.path.abspath(__file__)); os.makedirs(out, exist_ok=True); rng = np.random.default_rng(4)
R = json.load(open(f'{here}/places.json'))['fornax']; img = cv2.imread(src).astype(np.float32) / 255; H, W = img.shape[:2]; A = W / H
gas = cv2.imread(f'{work}/gas-all.png' if os.path.exists(f'{work}/gas-all.png') else f'{work}/gas.png', cv2.IMREAD_UNCHANGED); cv2.imwrite(f'{work}/gas-all.png', gas); gas = gas.astype(np.float32) / 65535; gh, gw = gas.shape[:2]

# Stars and small galaxies left in the glow would be columns, seen from the side: out of the glow they go, and into the things around it.
m = 640; low = cv2.resize(gas, (m, int(m / A)), interpolation=cv2.INTER_AREA); eight = (np.clip(low, 0, 1) * 255).astype(np.uint8); round_ = cv2.GaussianBlur(cv2.medianBlur(eight, 41).astype(np.float32) / 255, (0, 0), 5); fine = cv2.GaussianBlur(cv2.medianBlur(eight, 13).astype(np.float32) / 255, (0, 0), 2)
vv, uu = np.mgrid[0:low.shape[0], 0:m]; uu = (uu + .5) / m; vv = (vv + .5) / low.shape[0]; inside = [np.hypot((uu - b['x']) * 2 * A / b['rx'] / k, (vv - b['y']) * 2 / b['ry'] / k) for b, k in zip(R['balls'], (1, 2.1))]
out_ = np.clip((np.minimum(inside[0] / 0.86, inside[1] / 0.9) - 1) * 8, 0, 1)[..., None]; smooth = fine * (1 - out_) + np.minimum(round_, fine) * out_; lump = (low - smooth).max(2) > 0.014 + 0.05 * (1 - out_[..., 0]) + 0.10 * (inside[0] < 0.30); lump &= inside[0] > 0.20
lump = cv2.GaussianBlur(cv2.dilate(lump.astype(np.float32), np.ones((9, 9), np.uint8)), (0, 0), 2.0); K = cv2.resize(lump, (gw, gh), interpolation=cv2.INTER_CUBIC).clip(0, 1)[..., None]; gas = gas * (1 - K) + np.minimum(gas, cv2.resize(smooth, (gw, gh), interpolation=cv2.INTER_CUBIC)) * K

# The spiral next door comes out, and the glow behind it is filled in from around it.
n = R['neighbour']; cx, cy, r = n['x'] * gw, n['y'] * gh, n['r'] * gw; yy, xx = np.mgrid[0:gh, 0:gw]; q = np.hypot(xx - cx, yy - cy) / r
ring = np.array([np.median(gas[(q > 1) & (q < 1.25) & (np.abs(np.arctan2(yy - cy, xx - cx) - t) < 0.35)], 0) for t in np.linspace(-2.7, 2.7, 10)]); th = np.arctan2(yy, xx)
hole = (q < 1.02).astype(np.uint8); small = cv2.resize(gas, (gw // 4, gh // 4), interpolation=cv2.INTER_AREA); h4 = cv2.resize(hole, (gw // 4, gh // 4), interpolation=cv2.INTER_NEAREST)
fillin = cv2.inpaint((np.clip(small, 0, 1) * 255).astype(np.uint8), h4, 5, cv2.INPAINT_TELEA).astype(np.float32) / 255; fillin = cv2.resize(cv2.GaussianBlur(fillin, (0, 0), 3), (gw, gh), interpolation=cv2.INTER_CUBIC)
k = np.clip((1.02 - q) * 12, 0, 1)[..., None]; body = gas * (1 - k) + fillin * k; cv2.imwrite(f'{work}/gas.png', (np.clip(body, 0, 1) * 65535).astype(np.uint16))
R0 = int(n['r'] * W * 1.02); X0, Y0 = int(n['x'] * W), int(n['y'] * H); big = cv2.resize(body, (W, H), interpolation=cv2.INTER_CUBIC)
cut = np.clip(img[Y0 - R0:Y0 + R0 + 1, X0 - R0:X0 + R0 + 1] - big[Y0 - R0:Y0 + R0 + 1, X0 - R0:X0 + R0 + 1] * 0.96, 0, 1); yy, xx = np.mgrid[-R0:R0 + 1, -R0:R0 + 1]; cut *= np.clip((1 - np.hypot(xx, yy) / R0) * 5, 0, 1)[..., None]

# Everything far beyond: galaxies, found with the glow taken away.
flat = np.clip(img - np.clip(cv2.resize(gas, (W, H), interpolation=cv2.INTER_CUBIC) - 0.012, 0, 1), 0, 1); cv2.imwrite(f'{work}/flat.png', (flat * 255).astype(np.uint8))
subprocess.run([sys.executable, f'{here}/galaxies.py', f'{work}/flat.png', f'{work}/far', '--most', '700', '--skip', f"{R['balls'][0]['x']},{R['balls'][0]['y']},0.05;{n['x']},{n['y']},{n['r']}"], check=True)
G, S, at = np.load(f'{work}/far/galaxies.npy'), np.load(f'{work}/far/stars.npy'), cv2.imread(f'{work}/far/atlas.png')
size = G[:, 2] * W / 3.0; red = G[:, 5] - G[:, 7]; z = np.clip(0.9 + 1.7 * np.log(12 / size) * 0.6 + 0.5 * np.clip(red, 0, 1) + rng.normal(0, 0.15, len(G)), 0.75, 2.7)
disc = (G[:, 3] < 0.8) & (size < 40)
s = 380; row = np.zeros((s + 2, at.shape[1], 3), np.uint8); row[1:s + 1, 1:s + 1] = (cv2.resize(cut, (s, s), interpolation=cv2.INTER_AREA) * 255).astype(np.uint8)
used = int(np.ceil((G[:, 10] + G[:, 11]).max() * at.shape[0])) + 2; at = np.vstack([at[:used], row]); w = at.shape[1]
G = np.vstack([[n['x'], n['y'], (2 * R0 + 1) / 2 / W, 0.93, 0.4, 1, 1, 1, 999, 1 / w, (used + 1) / w, s / w], G]).astype(np.float32); z = np.r_[n['z'], z]; disc = np.r_[True, disc]
pad = (-at.shape[0]) % 256; at = np.vstack([at, np.zeros((pad, w, 3), np.uint8)]); atlas = galaxies(out, G, z, disc, at, rng)

# Its own stars: where the glow is, as many as it is bright, through its whole depth.
b = R['balls'][0]; L = body.mean(2); sky = np.percentile(L[L > 0.003], 20); lum = np.clip(L - sky - 0.004, 0, 0.6) ** 0.75; X = (np.arange(gw) + .5) / gw; Y = (np.arange(gh) + .5) / gh
XX, YY = np.meshgrid(X, Y); qq = np.hypot(((XX - b['x']) * 2 * A) / b['rx'], ((YY - b['y']) * 2) / b['ry']); p = (lum * (qq < 1.12)).ravel(); p /= p.sum()
i = rng.choice(len(p), R['own'], p=p); u, v = (i % gw + rng.random(len(i))) / gw, (i // gw + rng.random(len(i))) / gh; qi = qq.ravel()[i]
T = b['deep'] * np.sqrt(np.clip(1.06 - qi ** 2, 0.02, 1)) * np.clip(b.get('core', 0.2) + qi * 1.6, 0, 1); zi = b.get('z', 0) + rng.normal(0, 0.72, len(i)) * T
c = body.reshape(-1, 3)[i][:, ::-1]; c = c / np.maximum(c.max(1, keepdims=True), 1e-4); gold = rng.random((len(i), 1)); c = c * (1 - 0.35 * gold) + np.float32([1, 0.78, 0.52]) * 0.35 * gold; f = 0.35 * (1 - rng.random(len(i))) ** -0.55
own = np.c_[u, v, np.clip(c, 0, 1), np.clip(f, 0.3, 14), zi]
# Our own stars in front; the faintest galaxies, as points, behind.
star = S[:, 6] > 0; zs = np.where(star, rng.uniform(-2.0, -0.6, len(S)), rng.uniform(0.9, 2.8, len(S))); far = np.c_[S[:, :6], zs]
allS = np.vstack([own, far[:26000]]).astype(np.float32); allS = allS[np.argsort(-allS[:, 5])]; np.save(f'{work}/stars.npy', allS)
json.dump({'galaxies': len(G), 'atlas': atlas}, open(f'{work}/extra.json', 'w')); print('fornax', len(G), 'galaxies', len(own), 'of its stars', int(star.sum()), 'of ours', atlas)
