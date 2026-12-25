"""Roman's full-size picture of each find, for when you are close to it: the clouds, and the stars.

    python detail.py WORKDIR OUTDIR [PLACE ...]

`near` in places.json is how much of the picture's width it covers. The clouds,
without their stars, go in FIND-near.webp: the app paints them over the whole
picture's gas there (src/voyage/gas.ts), same light, finer. The stars the whole
picture was too coarse to show one by one go in FIND-stars.bin, as in stars.bin.
Where each is in the sky is Roman's; how deep is modelled, as for the rest.
"""
import json, os, subprocess, sys
import cv2, numpy as np
from roman import close
here = os.path.dirname(os.path.abspath(__file__)); args = [a for a in sys.argv[1:] if not a.startswith('--')]; work, out = args[:2]; P = json.load(open(f'{here}/places.json'))
REC = [('x', '<u2'), ('y', '<u2'), ('z', '<u2'), ('c', 'u1', 3), ('f', 'u1')]
q = lambda x, a, b: np.clip((x - a) / (b - a) * 65535, 0, 65535).astype('<u2')
for p in args[2:] or P:
    meta = json.load(open(f'{out}/{p}/place.json')); A = meta['aspect']; whole = np.fromfile(f'{out}/{p}/stars.bin', dtype=REC); wx, wy, wf = whole['x'] / 65535, whole['y'] / 65535, 2.0 ** ((whole['f'].astype(float) - 80) / 16)
    form = cv2.imread(f'{out}/{p}/form.webp', 0); fh = form.shape[0] // 5; whole_gas = cv2.imread(f'{out}/{p}/gas.webp').astype(np.float32) / 255; gh, gw = whole_gas.shape[:2]
    for k, f in enumerate(P[p].get('finds', [])):
        if 'near' not in f: continue
        d = f'{work}/{p}-{f["id"]}'; os.makedirs(d, exist_ok=True); src = f'{d}/src.png'
        if not os.path.exists(src): close(p, f['x'], f['y'], f['near'], 1536).save(src)
        n = cv2.imread(src).shape[1]; keep = ['--keep', f['keep']] if f.get('keep') else []
        if not os.path.exists(f'{d}/gas.png') or '--again' in sys.argv: subprocess.run([sys.executable, f'{here}/starless.py', src, d, '--width', str(n), '--small', str(f.get('small', 9)), '--floor', str(f.get('floor', 0.05)), '--k', str(f.get('k', 3.5)), *keep], check=True, stdout=subprocess.DEVNULL)
        gas = cv2.imread(f'{d}/gas.png', cv2.IMREAD_UNCHANGED).astype(np.float32) / 65535; name = f'{out}/{p}/{f["id"]}-near.webp'; h, w = gas.shape[:2]
        # Broadly the same light as the whole picture has there, or its edge would show.
        u, v = np.meshgrid((f['x'] + ((np.arange(w) + .5) / w - .5) * f['near']) * gw - .5, (f['y'] + ((np.arange(h) + .5) / h - .5) * f['near'] * A) * gh - .5); base = cv2.remap(whole_gas, u.astype(np.float32), v.astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        soft = lambda a: cv2.GaussianBlur(a, (0, 0), w / 9); gas = gas * np.clip((soft(base) + .01) / (soft(gas) + .01), .5, 2)
        cv2.imwrite(name, (np.clip(gas, 0, 1) * 255 + .5).astype(np.uint8), [cv2.IMWRITE_WEBP_QUALITY, 82])

        # The stars: those the whole picture already has are left to it, and say how the two compare in brightness.
        S = np.load(f'{d}/stars.npy')
        if f.get('ball'):   # the middle of a cluster is one white spot in the picture: too many to tell apart. As many as it is bright there, in its own colour.
            r0 = np.random.default_rng(21); im = cv2.imread(src).astype(np.float32)[:, :, ::-1] / 255; h0, w0 = im.shape[:2]; yy, xx = np.mgrid[0:h0, 0:w0]; q0 = np.hypot(xx - w0 / 2, yy - h0 / 2) / w0; L = cv2.GaussianBlur(im.mean(2), (0, 0), w0 / 90)
            P0 = np.clip(L - np.median(L[q0 > .3]), 0, None) ** 1.6 * (q0 < .28); i = r0.choice(P0.size, f.get('fill', 3500), p=(P0 / P0.sum()).ravel()); iy, ix = np.unravel_index(i, P0.shape); c0 = im[iy, ix]; few = np.percentile(S[:, 5], 30); own = np.hypot(S[:, 0] - .5, S[:, 1] - .5) > .03
            S = np.vstack([S[own][:, :6], np.c_[(ix + r0.random(len(i))) / w0, (iy + r0.random(len(i))) / h0, c0 / np.maximum(c0.max(1, keepdims=True), .01), few * (r0.random(len(i)) + .02) ** -.7]])
        x, y = f['x'] + (S[:, 0] - .5) * f['near'], f['y'] + (S[:, 1] - .5) * f['near'] * A; rng = np.random.default_rng(k + 3)
        near = (np.abs(wx - f['x']) < f['near'] * .55) & (np.abs(wy - f['y']) < f['near'] * A * .55); X, Y, F = wx[near], wy[near], wf[near]; mine = np.zeros(len(S), bool); ratio = []
        for i in range(len(X)):
            r = np.hypot((x - X[i]) * A, y - Y[i]); j = np.argmin(r)
            if r[j] < 2.2e-4 * max(1, A): mine[(r < 3e-4)] = True; ratio.append(S[j, 5] / F[i])
        scale = float(np.median(ratio)) if len(ratio) > 7 else (n / f['near'] / 7700) ** 2
        S, x, y = S[~mine], x[~mine], y[~mine]; flux = S[:, 5] / scale; o = np.argsort(-flux)[: f.get('stars', 5000)]; S, x, y, flux = S[o], x[o], y[o], flux[o]
        at = lambda t, u, v: form[t * fh + min(fh - 1, int(v * fh)), min(form.shape[1] - 1, int(u * form.shape[1]))] / 255
        deep = f['z'] if 'z' in f else meta['finds'][k]; s = (2.4 + deep) / 2.4; reach = f['near'] * A * s
        if f.get('ball'):   # a cluster: as deep as it is wide
            r = np.hypot((x - f['x']) * 2 * A, (y - f['y']) * 2) * s; z = deep + rng.normal(0, 1, len(x)) * np.maximum(r, reach * .10) * .8
        else: z = deep + np.where(rng.random(len(x)) < .35, -rng.uniform(0, 1.1, len(x)), rng.uniform(0, .9, len(x))) * reach * f.get('spread', 1.0)
        rec = np.zeros(len(x), dtype=REC); rec['x'], rec['y'], rec['z'], rec['c'], rec['f'] = q(x, 0, 1), q(y, 0, 1), q(z, -2, 3), np.clip(S[:, 2:5] * 255, 0, 255).astype('u1'), np.clip(np.log2(np.maximum(flux, 0.03)) * 16 + 80, 0, 255).astype('u1')
        rec.tofile(f'{out}/{p}/{f["id"]}-stars.bin')
        print(p, f['id'], gas.shape[:2], os.path.getsize(name) // 1024, 'KB', len(rec), 'more stars, against', len(X), 'matched', len(ratio), 'scale', round(scale, 1), 'flux', np.percentile(flux, [5, 50, 95]).round(2) if len(flux) else '', 'front', round(meta['lo'] - .9 + at(3, f['x'], f['y']) * (meta['hi'] - meta['lo'] + .9), 3), 'dust', round(at(4, f['x'], f['y']), 2), flush=True)
