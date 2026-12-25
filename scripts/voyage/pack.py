"""Shared by deep.py and fornax.py: write galaxies as the app reads them."""
import os
import cv2, numpy as np
def galaxies(out, G, z, disc, atlas, rng):
    """G: rows from galaxies.py. disc: which lean as flat discs (the others are round, and always face the viewer). Returns the atlas's size."""
    lean = np.arccos(np.clip(G[:, 3], 0.30, 1)) * np.where(rng.random(len(G)) < 0.5, 1, -1)
    nx, ny, nz = -np.sin(G[:, 4]) * np.sin(lean), np.cos(G[:, 4]) * np.sin(lean), np.cos(lean)
    rec = np.zeros(len(G), dtype=[('at', '<f4', 3), ('half', '<f4'), ('slope', '<f4', 2), ('uv', '<f4', 3), ('disc', '<f4')])
    rec['at'] = np.c_[G[:, 0], G[:, 1], z]; rec['half'] = G[:, 2]; rec['slope'] = np.c_[-nx / nz, -ny / nz] * disc[:, None]; rec['uv'] = G[:, 9:12]; rec['disc'] = disc
    rec.tofile(f'{out}/galaxies.bin')
    used = min(atlas.shape[0], int(np.ceil(((G[:, 10] + G[:, 11]).max() * atlas.shape[1]) / 256) * 256)); atlas = atlas[:used]
    cv2.imwrite(f'{out}/atlas.webp', atlas, [cv2.IMWRITE_WEBP_QUALITY, 88]); return [atlas.shape[1], atlas.shape[0]]
