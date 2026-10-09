"""
make_textures.py
Tileable textures for the observatory's materials, written to public/models/tex/.

    python3 scripts/roman/make_textures.py

mli.webp -- crumpled multi-layer insulation. Real blanket foil is a sheet of
    small flat facets meeting at sharp creases, not smooth noise, which is why
    it glitters: each facet catches the Sun at its own angle. Two octaves of
    Voronoi facets, each with its own random tilt, give that; a little fine
    noise breaks up the flats. R, G: the tangent-space normal's x and y
    (z is rebuilt in the shader). B: roughness, varying from facet to facet.
"""
import os
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', '..', 'public', 'models', 'tex')
S = 1024
rng = np.random.default_rng(7)


def voronoi_ids(n_cells, size, rng):
    """Nearest seed per pixel on a torus (so the tile wraps), and the distance to the border."""
    pts = rng.random((n_cells, 2)) * size
    ys, xs = np.mgrid[0:size, 0:size].astype(np.float32)
    best = np.full((size, size), np.inf, np.float32)
    second = np.full((size, size), np.inf, np.float32)
    ids = np.zeros((size, size), np.int32)
    for i, (px, py) in enumerate(pts):
        dx = np.abs(xs - px); dx = np.minimum(dx, size - dx)
        dy = np.abs(ys - py); dy = np.minimum(dy, size - dy)
        d = dx * dx + dy * dy
        closer = d < best
        second = np.where(closer, best, np.minimum(second, d))
        best = np.where(closer, d, best)
        ids = np.where(closer, i, ids)
    return ids, np.sqrt(second) - np.sqrt(best)


def facets(n_cells, tilt_deg, rng):
    ids, edge = voronoi_ids(n_cells, S, rng)
    ang = np.radians(tilt_deg) * np.sqrt(rng.random(n_cells))
    az = rng.random(n_cells) * 2 * np.pi
    nx, ny = np.sin(ang) * np.cos(az), np.sin(ang) * np.sin(az)
    return nx[ids], ny[ids], edge, ids


def blur_wrap(a, r):
    """Box blur on a torus, r pixels."""
    k = 2 * r + 1
    c = np.cumsum(np.pad(a, ((0, 0), (r + 1, r)), mode='wrap'), axis=1)
    a = (c[:, k:] - c[:, :-k]) / k
    c = np.cumsum(np.pad(a, ((r + 1, r), (0, 0)), mode='wrap'), axis=0)
    return (c[k:, :] - c[:-k, :]) / k


def mli():
    # Big facets (creases of the outer layer), then small ones riding on them.
    ax, ay, aedge, aid = facets(150, 14, rng)
    bx, by, bedge, _ = facets(700, 6, rng)
    # Soften facet edges by a pixel so creases are crisp but not aliased.
    ax, ay = blur_wrap(ax, 1), blur_wrap(ay, 1)
    bx, by = blur_wrap(bx, 1), blur_wrap(by, 1)
    # Fine grain: the foil's own texture.
    g = blur_wrap(rng.standard_normal((S, S)).astype(np.float32), 2)
    gx = (np.roll(g, -1, 1) - np.roll(g, 1, 1)) * 0.3
    gy = (np.roll(g, -1, 0) - np.roll(g, 1, 0)) * 0.3
    nx, ny = ax + bx + gx, ay + by + gy
    # Creases are a touch rougher than the flats; each big facet differs a little.
    crease = np.exp(-np.minimum(aedge, bedge * 1.6) / 2.2)
    rough = 0.22 + 0.16 * rng.random(aid.max() + 1)[aid] + 0.25 * crease
    rough = np.clip(rough, 0, 1)
    img = np.stack([np.clip(nx * 0.5 + 0.5, 0, 1), np.clip(ny * 0.5 + 0.5, 0, 1), rough], -1)
    Image.fromarray((img * 255 + 0.5).astype(np.uint8), 'RGB').save(os.path.join(OUT, 'mli.webp'), quality=92, method=6)


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    mli()
    for f in sorted(os.listdir(OUT)):
        print(f, os.path.getsize(os.path.join(OUT, f)) // 1024, 'KB')
