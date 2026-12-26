"""
Makes each picture go on for ever.   python3 scripts/voyage/endless.py [--choose] [PLACE...]     (numpy, scipy, Pillow)

public/voyage/PLACE/free.webp   eight grey maps one above the other, over the whole picture: how high the ground stands with
                                its rim laid flat; four of how much a copy covers those drawn before it (for a copy of the
                                second, third and fourth kind, and for one of the first, which covers everything it has a
                                share in); and what its red, green and blue are multiplied by near its edges
public/voyage/PLACE/place.json  "free": how far apart the copies stand, which of them are turned round, and the heights' range

A copy is NASA's picture, untouched in the middle. Where two meet, three things happen. Every other one is turned by half a
turn, in whichever pattern lets like edges meet (choose()). Their broad colours and shapes become one another's over a wide
band, their fine ones over a narrow band: so there is no edge to see, and nothing is seen twice. And where a mosaic has a notch
in its side, the next copy shows through it. Wherever two lie over each other the ground is only its broad shape, the same for
both: they are drawn as two landscapes, and would stick out of one another at every bump. src/voyage/endless.ts lays them out.
"""
import json, pathlib, sys
import numpy as np
from PIL import Image
from scipy import ndimage as nd

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT, RECIPE = ROOT / 'public/voyage', json.loads((ROOT / 'scripts/voyage/ground.json').read_text())
N = 100                                             # points to a half height
SPAN = 1.6                                          # colours are multiplied by 2 to the power of -SPAN to SPAN
# How wide the bands are (shares of the way from copy to copy; half heights), and what counts as broad (half heights).
BANDS = {'wide': .30, 'fine': .13, 'broad': .13}
TUNE = {'core': {'wide': .46, 'fine': .20, 'broad': .055}, 'tree': {'wide': .42, 'fine': .18, 'broad': .07}, 'lmc': {'wide': .40, 'fine': .20},
        'abell': {'wide': .40, 'fine': .20}, 'fornax': {'wide': .34, 'fine': .20, 'broad': .10}}

blur = nd.gaussian_filter
soft = lambda t: np.clip(t, 0, 1) ** 2 * (3 - 2 * np.clip(t, 0, 1))
def fit(a, w, h, how=Image.BILINEAR):
    if a.ndim == 3: return np.stack([fit(a[..., c], w, h, how) for c in range(a.shape[2])], -1)
    return np.asarray(Image.fromarray(a.astype(np.float32)).resize((w, h), how))


class Picture:
    def __init__(s, place):
        s.place, s.meta = place, json.loads((OUT / place / 'place.json').read_text())
        s.t = {**BANDS, **TUNE.get(place, {})}; A = s.A = s.meta['aspect']; g, r = s.meta['ground'], RECIPE[place]
        both = np.asarray(Image.open(OUT / place / 'relief.webp').convert('L')).astype(np.float32); H, W = both.shape[0] // 2, both.shape[1]
        deep = g['lo'] + blur(both[:H], 1) / 255 * (g['hi'] - g['lo'])
        # How far in from the ragged edge, and from that the rim that ground.py put round the picture: taken off again.
        off = nd.distance_transform_edt(np.pad(both[H:] > 5, 1), sampling=(2 / H, 2 * A / W))[1:-1, 1:-1]
        rim = blur(r.get('bowl', .45) * np.clip(1 - off / r.get('rim', .85), 0, 1) ** 2, .05 * H / 2)
        s.w, s.h = int(round(2 * A * N)), 2 * N; s.flat = fit(-(deep + rim), s.w, s.h); s.off = fit(off, s.w, s.h)
        s.x, s.y = np.meshgrid((np.arange(s.w) + .5) / s.w * 2 * A - A, 1 - (np.arange(s.h) + .5) / s.h * 2)
        # What it is broadly, colour and height; past its edges, what is nearest.
        img = fit(np.asarray(Image.open(OUT / place / 'ground.webp').convert('RGB')).astype(np.float32), s.w, s.h, Image.BOX); have = (s.off > .04).astype(np.float32); k = s.t['broad'] * N; steps = []
        for f in (1, 2.2, 4.5):
            d = blur(have, k * f) + 1e-5; steps.append((np.stack([blur(img[..., c] * have, k * f) for c in range(3)] + [blur(s.flat * have, k * f)], -1) / d[..., None], d))
        t, u = np.clip(steps[0][1] * 2.2 - .15, 0, 1)[..., None], np.clip(steps[1][1] * 2.2 - .12, 0, 1)[..., None]
        s.broad = steps[0][0] * t + (steps[1][0] * u + steps[2][0] * (1 - u)) * (1 - t); s.sure = soft((s.off - .015) / .30)

    def at(s, a, x, y):
        """A map of the picture at points of it, half heights from its middle; and which of those are past its sides."""
        h, w = a.shape[:2]; p = [(.5 - y / 2) * h - .5, (x / (2 * s.A) + .5) * w - .5]; f = lambda c: nd.map_coordinates(c, p, order=1, mode='nearest')
        return (np.stack([f(a[..., c]) for c in range(a.shape[2])], -1) if a.ndim == 3 else f(a)), (np.abs(x) > s.A) | (np.abs(y) > 1)

    def round(s, L, reach=1):
        """The copies round one: which, how far off, and whether it is turned against it."""
        a, b = L['turn']
        for j in range(-reach, reach + 1):
            for i in range(-4, 5):
                if i or j: yield i, j, i * L['px'] + j * L['ox'], j * L['py'], (a * i + b * j) % 2


def choose(p):
    """Copies as far apart as the ragged edges allow, turned and shifted so that what meets is most alike."""
    A, n = p.A, 30; w, h = int(round(2 * A * n)), 2 * n; sure, broad = fit(p.sure, w, h), fit(p.broad, w, h); found = []
    x, y = np.meshgrid((np.arange(w) + .5) / w * 2 * A - A, 1 - (np.arange(h) + .5) / h * 2)
    for turn in ((0, 0), (1, 0), (0, 1), (1, 1)):
        for py in np.arange(1.05, 1.93, .05):
            for px in np.arange(1.1 * A, 1.93 * A, .07 * A):
                for ox in (0, px / 4, px / 3, px / 2, 2 * px / 3, 3 * px / 4):
                    L = {'px': px, 'py': py, 'ox': ox, 'turn': turn}; held = sure.copy(); apart = both = 0
                    for _, _, dx, dy, t in p.round(L):
                        if abs(dx) >= 2 * A or abs(dy) >= 2: continue
                        q = (x - dx, y - dy); q = (-q[0], -q[1]) if t else q; other, out = p.at(sure, *q); other = np.where(out, 0, other); held += other; m = np.minimum(sure, other)
                        if m.max() > .02: d = np.abs(p.at(broad, *q)[0] - broad); apart += (m * (d[..., :3].mean(-1) / 60 + d[..., 3] * 1.2)).sum(); both += m.sum()
                    if held[(np.abs(x) < px / 2) & (np.abs(y) < py / 2)].min() >= .14: found.append((apart / max(both, 1e-6), px * py, {'px': round(float(px), 3), 'py': round(float(py), 3), 'ox': round(float(ox), 3), 'turn': list(turn)}))
    most = max(f[1] for f in found); return min(found, key=lambda f: f[0] + 1.1 * (most - f[1]) / (4 * A))[2]


def bake(p, L):
    A, x, y = p.A, p.x, p.y; band = lambda v, half, b: soft((half + b - np.abs(v)) / (2 * b)); px, py = L['px'], L['py']
    wide = lambda q: band(q[0], px / 2, p.t['wide'] * px) * band(q[1], py / 2, p.t['wide'] * py)
    fine = lambda q: band(q[0], px / 2, p.t['fine']) * band(q[1], py / 2, p.t['fine'])
    here = lambda dx, dy, t: (dx - x, dy - y) if t else (x - dx, y - dy)
    # Broad colour and height, where every copy round here has its say.
    total, share = p.broad * wide((x, y))[..., None], wide((x, y))
    for _, _, dx, dy, t in p.round(L):
        q = here(dx, dy, t); o = wide(q)
        if o.max() > 1e-4: total = total + p.at(p.broad, *q)[0] * o[..., None]; share = share + o
    broad = total / np.maximum(share, 1e-4)[..., None]; gain = np.clip((broad[..., :3] + 7) / (p.broad[..., :3] + 7), 2 ** -SPAN, 2 ** SPAN)
    # Fine ones, each only near where it belongs. A copy's kind is which of four colours it would have on a chequered floor: two of a kind never touch.
    rest = []
    for i, j, dx, dy, t in p.round(L):
        if abs(dx) < 2 * A and abs(dy) < 2: q = here(dx, dy, t); o, out = p.at(p.sure, *q); rest.append((i, j, np.where(out, 0, o), fine(q)))
    # Where the one that belongs there has nothing, whichever others reach that far come in.
    bare = np.clip(1 - p.sure * fine((x, y)) - sum(o * f for _, _, o, f in rest), 0, 1) * .6 + 1e-5
    own = p.sure * (fine((x, y)) + bare); every = own.copy(); before = [own.copy() for _ in range(4)]
    for i, j, o, f in rest:
        o = o * (f + bare)
        every += o
        for k in range(4):
            if (k + i & 1) + 2 * ((k >> 1) + j & 1) < k: before[k] += o
    share = own / np.maximum(every, 1e-9); any_ = np.clip((share - .015) * 70, 0, 1)                                       # one that hardly has a share in a place is not drawn there at all
    over = [any_ * np.where(before[k] > 1e-7, own / np.maximum(before[k], 1e-9), 0) for k in (1, 2, 3)] + [any_]
    alone = nd.distance_transform_edt(np.pad(share > .992, 1, mode='edge'))[1:-1, 1:-1] / N; flat = broad[..., 3] + (p.flat - p.broad[..., 3]) * soft((alone - .02) / .16)
    flat = flat - np.median(flat[share > .5]); lo, hi = float(flat.min()) - .002, float(flat.max()) + .002;                    # (as much room over a sheet as under it)
    maps = [(flat - lo) / (hi - lo), *over, *(.5 + np.log2(gain[..., c]) / (2 * SPAN) for c in range(3))]
    f = OUT / p.place / 'free.webp'; Image.fromarray((np.vstack(maps) * 255 + .5).clip(0, 255).astype(np.uint8)).save(f, quality=98, method=6)
    return {**L, 'lo': round(lo, 4), 'hi': round(hi, 4), 'span': SPAN}, f.stat().st_size


if __name__ == '__main__':
    again = '--choose' in sys.argv; names = [a for a in sys.argv[1:] if a[0] != '-'] or list(RECIPE)
    for place in names:
        p = Picture(place); L = p.meta.get('free'); L = choose(p) if again or not L else {k: L[k] for k in ('px', 'py', 'ox', 'turn')}
        free, size = bake(p, L); f = OUT / place / 'place.json'; meta = json.loads(f.read_text()); meta['free'] = free; f.write_text(json.dumps(meta) + '\n'); print(place, free, size // 1024, 'KB', flush=True)
