"""The way round each place for a lap: laid by hand, smoothed, and kept above the ground.

    python way.py [PLACE ..] [--write]

ways.json has the points as they were laid: across and down the picture, and how
deep (half heights behind its plane), with the finds the way should pass near.
What comes out is a smooth closed line through them, as evenly spaced points:
printed with how it measures up, or with --write put into src/voyage/places.ts.
A way that changed needs a new edition there (`v`), a new gold time and a new
flight to follow: /voyage-lab.html?fly=PLACE, then lap({keen: 1.1}) in its console
flies one by itself. Gold is about 1.45 times what the steady hand takes.
"""
import json, os, re, sys
import cv2, numpy as np
here = os.path.dirname(os.path.abspath(__file__)); root = f'{here}/../..'; EYE, N = 2.4, 480

def place(pid):
    d = f'{root}/public/voyage/{pid}'; m = json.load(open(f'{d}/place.json')); A = m['aspect']
    if 'glare' in m:      # a star's leftover light: as high as it is bright, before it has sunk
        n = m['glare'][0]; back = -0.92 * (np.fromfile(f'{d}/glare.bin', np.uint8)[:n * n].reshape(n, n) / 255) ** 1.5; return A, back, 0.11, .735
    f = cv2.imread(f'{d}/relief.webp', 0).astype(float); h = f.shape[0] // 2; G = m['ground']; return A, G['lo'] + f[:h] / 255 * (G['hi'] - G['lo']), 0.24, .52
def world(A, p): u, v, d = np.array(p, float).T; s = (EYE + d) / EYE; return np.stack([(2 * u - 1) * A * s, (1 - 2 * v) * s, -d], 1)
def picture(A, P): d = -P[:, 2]; s = (EYE + d) / EYE; return P[:, 0] / (A * s) * .5 + .5, .5 - P[:, 1] / s * .5, d
def even(S, n=N): Q = np.vstack([S, S[:1]]); L = np.r_[0, np.cumsum(np.linalg.norm(np.diff(Q, axis=0), axis=1))]; t = np.arange(n) / n * L[-1]; return np.stack([np.interp(t, L, Q[:, c]) for c in range(3)], 1), L[-1]
def curve(P):
    """Closed, through every point, as three.js draws it."""
    out = []; n = len(P)
    for i in range(n):
        a, b, c, d = (P[(i + k - 1) % n] for k in range(4)); x, y, z = (max(np.linalg.norm(q - p) ** 2, 1e-8) ** .25 for p, q in ((a, b), (b, c), (c, d)))
        t1 = ((b - a) / x - (c - a) / (x + y) + (c - b) / y) * y; t2 = ((c - b) / y - (d - b) / (y + z) + (d - c) / z) * y; t = np.linspace(0, 1, 200, endpoint=False)[:, None]
        out.append(b + t1 * t + (-3 * b + 3 * c - 2 * t1 - t2) * t * t + (2 * b - 2 * c + t1 + t2) * t ** 3)
    return even(np.vstack(out))
def there(pid, u, v):
    """How deep a find is."""
    at = json.load(open(f'{here}/ground.json'))[pid]['at_finds']; i = int(np.argmin([np.hypot(a - u, b - v) for a, b in at])); return json.load(open(f'{root}/public/voyage/{pid}/place.json'))['finds'][i]
def under(A, back, S):
    """How far the line is above the ground."""
    u, v, d = picture(A, S); h, w = back.shape; i = np.clip((u * w).astype(int), 0, w - 1); j = np.clip((v * h).astype(int), 0, h - 1); return back[j, i] - d

def way(pid):
    R = json.load(open(f'{here}/ways.json'))[pid]; A, back, keep, wide = place(pid); O, T = curve(world(A, R['way'])); by = [world(A, [[u, v, there(pid, u, v) - .02]])[0] for u, v, *_ in R['by']]; wide = R.get('wide', wide); O[:, 2] += np.clip(keep - under(A, back, O), 0, 2); k = np.fft.fftfreq(N, 1 / N) * 2 * np.pi / T
    soften = lambda X: np.real(np.fft.ifft(np.fft.fft(X, axis=0) / (1 + R['smooth'] * k ** 4)[:, None], axis=0))
    for _ in range(260):      # smooth it; see where it is too low, too far out or too far from a find; move what is smoothed; again
        S = soften(O); add = np.zeros_like(S)
        for p in by:
            D = np.linalg.norm(S - p, axis=1); i = D.argmin()
            if .30 < D[i] < .6: q = np.abs(np.arange(N) - i); q = np.minimum(q, N - q) * T / N; add += (p - S[i]) * (D[i] - .29) / D[i] * .35 * np.exp(-(q / .34) ** 2)[:, None]
        low = np.clip(keep - under(A, back, S), 0, 1)
        for _ in range(6): low = np.maximum(low, .45 * (np.roll(low, 2) + np.roll(low, -2)))
        add[:, 2] += low * .4; s = (EYE - S[:, 2]) / EYE; w, h = A * s * wide, s * wide; add[:, 0] += (np.clip(S[:, 0], -w, w) - S[:, 0]) * .6; add[:, 1] += (np.clip(S[:, 1], -h, h) - S[:, 1]) * .6
        for _ in range(8): add = .5 * add + .25 * (np.roll(add, 4, 0) + np.roll(add, -4, 0))
        O = O + add * .5
    S, T = even(soften(O)); n = max(16, round(T / .27)); P = np.round(np.stack(picture(A, S[(np.arange(n) / n * N).astype(int)]), 1), 3)
    S, T = curve(world(A, P)); print(f'{pid:8s} {T:.2f} half heights, {round(T / .6)} rings, {under(A, back, S).min():.2f} above the ground at its lowest, finds passed at', ' '.join(f'{np.linalg.norm(S - p, axis=1).min():.2f}' for p in by)); return P

if __name__ == '__main__':
    names = [a for a in sys.argv[1:] if a[0] != '-'] or list(json.load(open(f'{here}/ways.json'))); f = f'{root}/src/voyage/places.ts'; text = open(f).read(); n = lambda x: re.sub(r'^-0$', '0', f'{x:.3f}'.rstrip('0').rstrip('.'))
    for pid in names:
        line = 'way: [' + ', '.join(f'[{n(a)}, {n(b)}, {n(c)}]' for a, b, c in way(pid)); i = text.index(f"id: '{pid}'"); j = text.index('way: [[', i); e = text.index(']] }', j); text = text[:j] + line + text[e + 1:]
    if '--write' in sys.argv: open(f, 'w').write(text)
