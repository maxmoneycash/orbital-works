"""
Where a point of the sky is in each of Roman's pictures (public/voyage), and the other way round for small steps.

NASA's pictures say nothing about where they point. wcs.json does: for each, a flat map of the sky round `at`
(right ascension and declination, degrees), then a polynomial of degree `deg` into the picture, in picture heights.
It was fitted by laying catalogue stars (AT-HYG, from Gaia and Tycho-2) over the bright stars that ground.py cut out
of the same picture: `stars` of them matched, and `miss` is how far off they are, typically, in arcseconds.
One pixel of the sharpest squares is 0.2 to 1.7 arcseconds.
"""
import json, math, os
import numpy as np
W = json.load(open(os.path.join(os.path.dirname(__file__), 'wcs.json')))

def flat(ra, dec, r0, d0):
    ra, dec, r0, d0 = map(np.radians, (ra, dec, r0, d0)); c = np.sin(d0) * np.sin(dec) + np.cos(d0) * np.cos(dec) * np.cos(ra - r0)
    return np.degrees(np.cos(dec) * np.sin(ra - r0) / c), np.degrees((np.cos(d0) * np.sin(dec) - np.sin(d0) * np.cos(dec) * np.cos(ra - r0)) / c)
def place(k, ra, dec):
    """Fractions across and down picture k, and whether each point is inside it."""
    w = W[k]; ra = np.atleast_1d(np.asarray(ra, float)); dec = np.atleast_1d(np.asarray(dec, float)); xi, eta = flat(ra, dec, *w['at']); x, y = -xi, -eta
    q = np.stack([x ** i * y ** j for i in range(w['deg'] + 1) for j in range(w['deg'] + 1 - i)], 1) @ np.array(w['M']); u, v = q[:, 0] / w['aspect'], q[:, 1]
    near = np.hypot(((ra - w['at'][0] + 540) % 360 - 180) * np.cos(np.radians(dec)), dec - w['at'][1]) < 4; return u, v, near & (u > 0) & (u < 1) & (v > 0) & (v < 1)
def turn(k, ra, dec):
    """A point, and what a degree east and a degree north of it are in picture heights: how the sky is turned there."""
    e = 1 / 3600; u, v, _ = place(k, [ra, ra + e / math.cos(math.radians(dec)), ra], [dec, dec, dec + e]); p = np.stack([u * W[k]['aspect'], v], 1); return float(u[0]), float(v[0]), np.stack([(p[1] - p[0]) / e, (p[2] - p[0]) / e], 1)
# Things everybody knows the place of, and where NASA's captions put them in the same pictures (src/voyage/places.ts).
KNOWN = {'The Trapezium': ('orion', 83.8186, -5.3897, .5235, .500), 'NGC 1916': ('lmc', 79.6575, -69.4067, .5814, .7355), 'Sagittarius A*': ('core', 266.4168, -29.0078, .398, .6235), 'NGC 1316': ('fornax', 50.6738, -37.2082, .469, .456), 'NGC 1317': ('fornax', 50.6845, -37.1037, .3675, .3755)}
def width(k, ra, dec, arcsec):
    """How much of the picture's width that many arcseconds are."""
    return arcsec / 3600 * math.sqrt(abs(np.linalg.det(turn(k, ra, dec)[2]))) / W[k]['aspect']
if __name__ == '__main__':
    for name, (k, ra, dec, x, y) in KNOWN.items(): u, v, _ = place(k, ra, dec); print(f'{name}: {u[0]:.4f}, {v[0]:.4f}; NASA has it at {x}, {y}, {math.hypot((u[0] - x) * W[k]["aspect"], v[0] - y) * 100:.1f}% of the picture\'s height away')
