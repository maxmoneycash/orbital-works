"""Place the galaxies galaxies.py cut out, and pack them for the app.

    python deep.py WORKDIR PLACE OUTDIR

Two distances are known: the cluster in front, and the one behind it. Our own
stars are in front of everything. For the rest, smaller and redder is taken to
be further, which is true of galaxies in general and not of each one. Distances
are squeezed (each step back is a multiple, not a sum), or it would be mostly
empty.
"""
import json, os, sys
import cv2, numpy as np
from pack import galaxies

work, place, out = sys.argv[1:4]; R = json.load(open(os.path.join(os.path.dirname(__file__), 'places.json')))[place]; os.makedirs(out, exist_ok=True)
G, S = np.load(f'{work}/galaxies.npy'), np.load(f'{work}/stars.npy'); rng = np.random.default_rng(5)
A = R['aspect']; near, far = R['near'], R['far']       # billions of light-years
back = lambda D: R.get('squeeze', 1.05) * np.log(np.maximum(D, 0.2) / near['D'])
def close(x, y, c): return np.hypot(x - c['x'], (y - c['y']) / A) < c['r']

red = G[:, 5] - G[:, 7]; size = G[:, 2] * 7750 / 3.0     # colour, and size as galaxies.py measured it
D = 1.0 + 4.6 * (3 / size) * rng.uniform(0.6, 1.4, len(G)) + 4.0 * np.clip(red, 0, 1)
z = back(D)
mine = (size > near.get('size', 7)) & (red < 0.30) & (rng.random(len(G)) < 0.9); z[mine] = rng.normal(0, 0.17, mine.sum()).clip(-0.4, 0.4)
gold = close(G[:, 0], G[:, 1], far) & (red > 0.04) & (size < 24); z[gold] = back(far['D']) + rng.normal(0, 0.06, gold.sum())
for f in R.get('pin', []):                               # a galaxy with a distance of its own
    i = np.argmin(np.hypot(G[:, 0] - f['x'], (G[:, 1] - f['y']) / A)); z[i] = back(f['D'])
# Smooth and round, or a disc that leans: only what is clearly flat or blue is taken for a disc.
disc = (G[:, 3] < 0.80) & ((red < 0.05) | (G[:, 3] < 0.5)) & (size < 26)
size_px = galaxies(out, G, z, disc, cv2.imread(f'{work}/atlas.png'), rng)

own = S[:, 6] > 0; r2 = S[:, 2] - S[:, 4]; zs = back(2.2 + 5.5 * rng.random(len(S)) + 3.5 * np.clip(r2, 0, 1)); zs[own] = rng.uniform(-2.0, -0.6, own.sum())
g2 = close(S[:, 0], S[:, 1], far) & (r2 > 0.1) & ~own; zs[g2] = back(far['D']) + rng.normal(0, 0.09, g2.sum())
lo, hi = -0.4, R['deep']
q = lambda x, a, b: np.clip((x - a) / (b - a) * 65535, 0, 65535).astype('<u2')
st = np.zeros(len(S), dtype=[('x', '<u2'), ('y', '<u2'), ('z', '<u2'), ('c', 'u1', 3), ('f', 'u1')])
st['x'], st['y'], st['z'], st['c'], st['f'] = q(S[:, 0], 0, 1), q(S[:, 1], 0, 1), q(zs, -2, 3), np.clip(S[:, 2:5] * 255, 0, 255).astype('u1'), np.clip(np.log2(np.maximum(S[:, 5], 0.05)) * 16 + 80, 0, 255).astype('u1')
st.tofile(f'{out}/stars.bin')
# No gas here: a dark, empty picture stands in for it, with the colours of the field for the ship's steel.
tone = np.full((44, 64, 3), 0, np.float32)
for g in G: tone[min(43, int(g[1] * 44)), min(63, int(g[0] * 64))] += g[5:8] * min(g[8], 400) / 900
cv2.imwrite(f'{out}/gas.webp', (np.clip(cv2.GaussianBlur(tone, (0, 0), 2.5), 0, 1)[:, :, ::-1] * 255).astype(np.uint8), [cv2.IMWRITE_WEBP_QUALITY, 90])
cv2.imwrite(f'{out}/form.webp', np.zeros((44 * 5, 64), np.uint8), [cv2.IMWRITE_WEBP_QUALITY, 90])
finds = []
for p in R.get('finds', []): finds.append(round(float(back(p['D'])), 3))
json.dump({'aspect': A, 'lo': lo, 'hi': hi, 'stars': len(S), 'galaxies': len(G), 'atlas': size_px, 'finds': finds}, open(f'{out}/place.json', 'w'))
print(place, len(G), 'galaxies', int(disc.sum()), 'discs', int(mine.sum()), 'in the near cluster', int(gold.sum()), 'in the far one,', {f: f'{os.path.getsize(out + "/" + f) // 1024}K' for f in os.listdir(out)}, size_px)
