"""Roman's coronagraph movie of Beta Carinae, read back into numbers.

    python glare.py MOVIE.mp4 OUTDIR

The movie shows how much of the star's light is left, square by square, while
the instrument learns to cancel it. Its colours are a scale, dark blue to pale
green, so they can be read back: 0 is none, 255 the most in the movie. The app
stands each square up as high as it is bright.
"""
import glob, json, os, subprocess, sys, tempfile
import cv2, numpy as np
src, out = sys.argv[1:3]; os.makedirs(out, exist_ok=True); N, T, CELL = 60, 14, 1080 / 106
with tempfile.TemporaryDirectory() as d:
    subprocess.run(['ffmpeg', '-v', 'error', '-i', src, '-vf', 'fps=10', f'{d}/%03d.png'], check=True); F = [cv2.imread(f)[:, :, ::-1].astype(np.float32) for f in sorted(glob.glob(f'{d}/*.png'))]
F = F[1:]; g = lambda f: (f[:, :, 1] - 28) / 217
# the middle of the disc, from where the light is
m = np.clip(g(F[0]), 0, 1); m = cv2.GaussianBlur(m, (0, 0), 16); y, x = np.nonzero(m > 0.42); cx, cy = (x.min() + x.max()) / 2, (y.min() + y.max()) / 2
i0, j0 = round(cx / CELL - N / 2), round(cy / CELL - N / 2); at = (np.arange(N) + 0.5) * CELL
cube = np.zeros((T, N, N), np.uint8)
for t in range(T):
    # most of what happens is at the start: look more often there
    k = (t / (T - 1)) ** 1.7 * (len(F) - 1); a = int(k); f = g(F[a]) * (1 - (k - a)) + g(F[min(a + 1, len(F) - 1)]) * (k - a)
    for r in range(N):
        yy = int((j0 + r + 0.5) * CELL); row = f[yy - 2:yy + 3].mean(0)
        for c in range(N): xx = int((i0 + c + 0.5) * CELL); cube[t, r, c] = np.clip(row[xx - 2:xx + 3].mean(), 0, 1) * 255
cube.tofile(f'{out}/glare.bin'); json.dump({'aspect': 1, 'lo': -0.9, 'hi': 0.2, 'stars': 0, 'finds': [0, 0, 0], 'glare': [N, T]}, open(f'{out}/place.json', 'w'))
box = lambda s: (int(cx - s), int(cy - s), int(cx + s), int(cy + s))
def save(f, s, name, px):
    a, b, c, d = box(s); cv2.imwrite(f'{out}/{name}.webp', cv2.resize(f[max(0, b):d, max(0, a):c, ::-1].astype(np.uint8), (px, px), interpolation=cv2.INTER_CUBIC), [cv2.IMWRITE_WEBP_QUALITY, 82])
save(F[0], 306, 'picture', 900); save(F[0], 90, 'star', 640); save(F[int(len(F) * 0.24)], 250, 'leak', 640); save(F[-1], 250, 'hole', 640)
print('middle', round(cx), round(cy), 'cells', N, [int(c.max()) for c in cube], {f: os.path.getsize(f'{out}/{f}') // 1024 for f in os.listdir(out)})
