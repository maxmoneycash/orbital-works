"""
What people have found in Roman's first pictures, put where it is in them: orbital-works.vercel.app/found

  python3 scripts/found/build.py PATH/TO/skydex        (git clone --depth 1 https://github.com/macrogrants/skydex)

Skydex is macrogrants' open list of discoveries: findings CC BY 4.0, code MIT. list.json is what is shown of it and in
what words; everything else comes out of the finders' own tables. Writes

  src/voyage/found.json                 each discovery: where, who, what was measured, who has checked it
  public/voyage/PLACE/found/ID.webp     the finder's close-up, turned the way the picture lies
  public/voyage/PLACE/found/stars.bin   the crowds: stars that change, eleven numbers each (record() below)

Needs numpy, OpenCV and PyYAML. Places come from sky.py, lines from curves.py. Raise EDITION in src/voyage/places.ts afterwards.
"""
import csv, datetime, glob, json, math, os, subprocess, sys
import cv2, numpy as np, yaml
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import curves, sky
ROOT = os.path.dirname(os.path.dirname(HERE)); PICS = f'{ROOT}/public/voyage'; SKYDEX = sys.argv[1] if len(sys.argv) > 1 else sys.exit(__doc__); FIND = f'{SKYDEX}/findings'; curves.CODE = f'{FIND}/code'
LIST = json.load(open(f'{HERE}/list.json')); EYE = 2.4
rows = curves.rows

# ── What Skydex says of an entry ──
def entry(i):
    head = yaml.safe_load(open(f'{FIND}/{i}.md', encoding='utf-8').read().split('\n---', 1)[0].lstrip('-')); assert not head.get('withdrawn'), i; return head
def handle(name): return name.split('(@')[-1].split(')')[0].lower().lstrip('@') if '@' in name else name.lower()
def checked(i, head):
    """Who else has looked at it: whoever wrote a follow-up and is not who found it."""
    who = []
    for f in sorted(glob.glob(f'{FIND}/followups/{i}/*.md')):
        a = str(yaml.safe_load(open(f, encoding='utf-8').read().split('\n---', 1)[0].lstrip('-')).get('author', '')); n = a.split(' (')[0].strip()
        if handle(a) not in str(head.get('discoverer', '')).lower() and n not in who: who.append(n)
    return who
def spot(head):
    """The place an entry gives for itself."""
    c = head.get('coords') or head; return float(c.get('ra_deg', c.get('ra'))), float(c.get('dec_deg', c.get('dec')))
TABLES = {  # which of an entry's tables has its places, and what its columns are called
    'peyton-survey-1-roman-galaxies': ('thirty_galaxies.csv', 'number', 'ra_deg', 'dec_deg'), 'roman-wfi-three-strong-lenses': ('catalog.csv', 'designation', 'ra_deg', 'dec_deg'), 'roman-wfi-four-strong-lenses': ('catalog.csv', 'name', 'ra_deg', 'dec_deg'),
    'roman-xray-optically-dark-and-dual-agn': ('novel_9_discoveries.csv', 'name', 'ra_deg', 'dec_deg'), 'lmc-bar-four-massive-star-episodic-events': ('catalog_4.csv', 'name', 'ra_deg', 'dec_deg'), 'roman-1083-orion-capricornus-tracklets': ('catalog.csv', 'candidate', 'ra_deg', 'dec_deg'),
    'roman-past-grb-host-candidates': ('trackB_table.csv', 'burst', 'ra', 'dec'), 'webb-roman-25-changed-stars-galactic-centre': ('stars.csv', 'star', 'ra', 'dec'), 'vvv-roman-faded-giants-galactic-centre': ('stars.csv', 'star', 'ra', 'dec'), 'roman-j175114-290014-bulge-brightening-candidates': ('candidates_published.csv', 'name', 'ra_deg', 'dec_deg'),
}
def row(i, name):
    f, key, ra, de = TABLES[i]; r = next(x for x in rows(i, f) if x[key] == name); return float(r[ra]), float(r[de]), r

# ── The pictures ──
class Picture:
    def __init__(s, k):
        s.k = k; s.meta = json.load(open(f'{PICS}/{k}/place.json')); s.A = s.meta['aspect']; g = s.meta['ground']; s.grid = g['grid']; im = cv2.imread(f'{PICS}/{k}/relief.webp', 0).astype(np.float32); h = im.shape[0] // 2; s.edge = im[h:] / 255
        s.lift = np.fromfile(f'{PICS}/{k}/lift.bin', '<f4').reshape(-1, 10); s.sheet = cv2.imread(f'{PICS}/{k}/lift.webp').astype(np.float32) / 255; s.tiles = {}
    def lit(s, u, v): h, w = s.edge.shape; return s.edge[np.minimum(h - 1, (np.asarray(v) * h).astype(int)), np.minimum(w - 1, (np.asarray(u) * w).astype(int))]
    def crop(s, u, v, w, n):
        """n by n pixels of the sharpest squares: w of the picture's width, round a point."""
        cols, rws = s.grid; W, H = cols * 1008, rws * 1008; c = (np.arange(n) + .5) / n - .5; x = (u + c * w) * W - .5; y = (v + c * w * s.A) * H - .5; x0, y0 = int(math.floor(x[0])) - 2, int(math.floor(y[0])) - 2; pw, ph = int(math.ceil(x[-1])) + 4 - x0, int(math.ceil(y[-1])) + 4 - y0; out = np.zeros((ph, pw, 3), np.uint8)
        for r in range(max(0, y0) // 1008, min(rws - 1, (y0 + ph) // 1008) + 1):
            for q in range(max(0, x0) // 1008, min(cols - 1, (x0 + pw) // 1008) + 1):
                t = s.tiles.setdefault((q, r), cv2.imread(f'{PICS}/{s.k}/hd/{q}_{r}.webp')[8:1016, 8:1016]); X, Y = q * 1008 - x0, r * 1008 - y0; a, b, c0, d = max(0, X), max(0, Y), min(pw, X + 1008), min(ph, Y + 1008); out[b:d, a:c0] = t[b - Y:d - Y, a - X:c0 - X]
        return cv2.remap(out, *np.meshgrid((x - x0).astype(np.float32), (y - y0).astype(np.float32)), cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
    def whole(s, u, v, w, n):
        """The same with the stars and galaxies that ground.py cut out of it put back: the picture as NASA made it."""
        c = s.crop(u, v, w, n).astype(np.float32) / 255; S = s.sheet.shape[1]
        for x, y, _, half, _, _, cx, cy, cw, _ in s.lift:
            if abs(x - u) > w / 2 + half or abs(y - v) > (w / 2 + half) * s.A: continue
            cell = s.sheet[int(cy * S):int((cy + cw) * S), int(cx * S):int((cx + cw) * S)]; m = 2 * half / w * n / cell.shape[0]; M = np.float32([[m, 0, ((x - u) / w + .5) * n - m * cell.shape[1] / 2], [0, m, ((y - v) / (w * s.A) + .5) * n - m * cell.shape[0] / 2]]); c = 1 - (1 - c) * (1 - np.clip(cv2.warpAffine(cell, M, (n, n), flags=cv2.INTER_LINEAR) - .008, 0, 1))
        return c
smooth = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
blur = lambda a, s: cv2.GaussianBlur(a, (0, 0), s)
def clean(c):
    """Specks of noise off the dark, and the faint parts smoothed. What is bright stays as the finder had it."""
    n = max(c.shape[:2]) / 200; S = blur(np.minimum(c.max(2), .6), 2.4 * n); k, j = smooth(.16, .40, S)[..., None], smooth(.07, .17, S)[..., None]; return ((c * k + blur(c, 1.15 * n) * (1 - k)) * j + blur(c, 2.2 * n) * (1 - j)) * smooth(.018, .085, S)[..., None]
def closeup(P, ra, dec, img, across, out=512, scale=None, at=None, hide=(), line=None, lift=1., negative=False, glow=False, soft=0):
    """
    The finder's picture of a thing (north up, east left, `across` arcseconds wide), turned to lie in Roman's and laid on its
    dark, light on light. What the finder wrote over it (`hide`) is NASA's own again. `glow`: a cloud, not a thing on black: its
    colours are kept, and moved to where NASA's are. Gives the patch, where its middle is and how wide.
    """
    h, w = img.shape[:2]; c = img.astype(np.float32) / 255; ok = np.ones((h, w), np.float32)
    for x0, y0, x1, y1 in hide: ok[y0:y1, x0:x1] = 0
    if line: m = np.zeros((h, w), np.uint8); cv2.line(m, tuple(line[:2]), tuple(line[2:]), 255, 5); c = cv2.inpaint((c * 255).astype(np.uint8), m, 4, cv2.INPAINT_TELEA).astype(np.float32) / 255      # a ruler laid across it
    if soft: c = blur(c, soft)
    if negative: c = blur(c, 5); q = c.min(2); lo = np.percentile(q, 2); c = np.clip((lo - q) / (lo - q.min()), 0, 1)[..., None] ** .8 * np.array([.70, .84, 1.], np.float32)      # black on white, made light on dark
    if scale: across = 2 * scale * min(at[0], w - at[0], at[1], h - at[1]) * 1.12
    a = scale or across / w; mid = at or (w / 2, h / 2); u, v, J = sky.turn(P.k, ra, dec); inv = np.linalg.inv(J) * 3600; near = sky.width(P.k, ra, dec, across); full = near / .984375; side = full * P.A; g = ((np.mgrid[0:out, 0:out] + .5) / out - .5) * side; E, N = inv @ np.stack([g[1].ravel(), g[0].ravel()])
    if not glow and not negative: c = clean(np.clip(c * lift - np.percentile(c.reshape(-1, 3), 18, axis=0) * .9, 0, 1))
    mx, my = (mid[0] - E / a - .5).reshape(out, out).astype(np.float32), (mid[1] - N / a - .5).reshape(out, out).astype(np.float32); C = cv2.remap(c, mx, my, cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE); M = blur(cv2.remap(ok, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0), out / 170)[..., None]
    nasa = lambda u, v: P.crop(u, v, full, out).astype(np.float32) / 255       # a little more than is shown: the edge the squares share (ground.ts)
    # NASA's picture and the finder's show the same thing: slide one over the other until they agree, by under an arcsecond.
    p = nasa(u, v); per = out / (full * P.grid[0] * 1008); q = [blur(cv2.cvtColor(np.clip(x, 0, 1).astype(np.float32), cv2.COLOR_BGR2GRAY), per * .6) for x in (C, p)]; ring = np.hypot(*(np.mgrid[0:out, 0:out] / out * 2 - 1)) < .8; best = (-2, 0, 0); most = int(min(.8 / across, .12) * out); step = max(1, most // 12)
    for dy in range(-most, most + 1, step):
        for dx in range(-most, most + 1, step): r = float(np.corrcoef(np.roll(q[0], (dy, dx), (0, 1))[ring], q[1][ring])[0, 1]); best = max(best, (r, dx, dy))
    r, dx, dy = best if best[0] > .55 else (best[0], 0, 0); u += dx / out * full; v += dy / out * full * P.A; p = nasa(u, v)
    if glow: lo = np.stack([blur(p[..., i], out / 9) - blur(C[..., i], out / 9) for i in range(3)], 2); R = np.clip(C + lo * .82, 0, 1)
    else: dark = np.percentile(p.reshape(-1, 3), 35, axis=0); R = 1 - (1 - np.clip(C, 0, 1) * .94) * (1 - dark * .8)
    s = out / 14; under = np.stack([p[..., i] - blur(p[..., i], s) + blur(R[..., i] * M[..., 0], s) / (blur(M[..., 0], s) + 1e-3) for i in range(3)], 2) if hide else p      # under what was written over it: NASA's own, in the shade of what is round it
    return np.clip((R * M + under * (1 - M)) * 255 + .5, 0, 255).astype(np.uint8), u, v, near, (round(r, 2), round(math.hypot(dx, dy) / out * across, 2))

# ── Crowds ──
KIND = {'DSCT': 0, 'EW': 1, 'EA': 2, 'ROT/ELL': 3, 'RRL': 4, 'UNCL': 5}; SLOW, RULER, FADED, CHANGED, ROSE = 6, 7, 8, 9, 10
def record(u, v, hours, swing, warm, kind, bright, phase, field=0, number=0, again=0):
    """Eleven 16-bit numbers: across and down the picture; minutes a beat takes, by 50; how far it swings, thousandths; colour, 0 blue to 255 red; what kind; how bright, 0 to 255; where in its beat it starts; the detector, and whether the same beat was seen on another night (times 32); its number there, in two halves."""
    return [round(u * 65535), round(v * 65535), min(65535, round(hours * 3000)), min(1000, round(swing * 1000)), round(255 * min(1, max(0, warm))), kind, round(255 * min(1, max(0, bright))), phase, field + 32 * again, number & 0xFFFF, number >> 16]
def rnd(n): return (n * 40503 + 12345) & 0xFFFF
def lmc_stars():
    out = []; r = [x for f in sorted(glob.glob(f'{curves.CODE}/roman-lmc-short-period-variable-candidates/periodic_*.csv')) for x in csv.DictReader(open(f)) if not x['known'].strip()]
    u, v, ok = sky.place('lmc', [float(x['ra']) for x in r], [float(x['dec']) for x in r]); col = np.array([float(x['col']) if x['col'] not in ('', 'nan') else np.nan for x in r]); lo, hi = np.nanpercentile(col, [4, 96])
    for i, x in enumerate(r):
        if not ok[i]: continue
        w, n = x['id'].split()[1].split('-'); out.append(record(u[i], v[i], float(x['P_h']), float(x['amp']), .45 if np.isnan(col[i]) else (col[i] - lo) / (hi - lo), KIND[x['cls']], (23.6 - float(x['f146'])) / 5, rnd(i), int(w), int(n), {'C': 2, 'N': 1}.get(x['dA'], 0)))
    n = len(out); r = [x for x in rows('roman-lmc-rr-lyrae-eight-filter-pl', 'rrlyrae_catalog.csv') if x['ogle_confirmed'] == 'True']; u, v, ok = sky.place('lmc', [float(x['ra']) for x in r], [float(x['dec']) for x in r])
    for i, x in enumerate(r):
        if ok[i]: out.append(record(u[i], v[i], float(x['period']) * 24, float(x['f146_amplitude'] or .3), .5, RULER, .95, rnd(i + 90000)))
    return out, {'beat': n, 'ruler': len(out) - n}
def core_stars():
    out, count, taken = [], {}, set(); leads = [row(i, name)[:2] for i, name in (('webb-roman-25-changed-stars-galactic-centre', 'J174651.38-283154.4'), ('vvv-roman-faded-giants-galactic-centre', '13538264002560'), ('roman-j175114-290014-bulge-brightening-candidates', 'Roman J175114.97-290014.5'))]
    def add(name, pts, kind, swing, warm=.7):
        u, v, ok = sky.place('core', [p[0] for p in pts], [p[1] for p in pts]); k = 0
        for i in np.where(ok)[0]:
            key = (round(pts[i][0], 4), round(pts[i][1], 4))
            if key in taken: continue
            if any(math.hypot((key[0] - a) * .87, key[1] - b) < .0004 for a, b in leads): k += 1; taken.add(key); continue      # it has a line of its own
            taken.add(key); k += 1; out.append(record(u[i], v[i], 9 + (rnd(len(out)) % 600) / 100, swing[i] if isinstance(swing, list) else swing, warm, kind, .8, rnd(len(out) * 7 + 3)))
        count[name] = k
    a = [x for x in rows('roman-1054-bulge-ir-variables', 'candidates.csv') if x['confidence'] != 'known']; b = [x for w in ('02-05', '06-18') for x in rows(f'roman-1054-bulge-ir-variables-wfi{w}', 'candidates.csv') if x['tier'] == 'strong']
    add('restless', [(float(x['ra']), float(x['dec'])) for x in a + b], SLOW, .5)
    for name, i, kind in (('eighteen', 'vvv-roman-faded-giants-galactic-centre', FADED), ('changed', 'webb-roman-25-changed-stars-galactic-centre', CHANGED)): add(name, [(float(x['ra']), float(x['dec'])) for x in rows(i, 'stars.csv') if x['status'] == 'counted'], kind, .9)
    add('thirteen', [(float(x['ra_deg']), float(x['dec_deg'])) for x in rows('roman-j175114-290014-bulge-brightening-candidates', 'candidates_published.csv')], ROSE, .9); return out, count
def movers():
    """The eleven, each from where it was first seen to where it was last."""
    out = []
    for x in rows('roman-1083-orion-capricornus-tracklets', 'catalog.csv'):
        if x['field'] != 'Orion': continue
        ra, de, h = float(x['ra_deg']), float(x['dec_deg']), float(x['span_h']); e, n = float(x['east_arcsec_h']) / 3600 * h, float(x['north_arcsec_h']) / 3600 * h; c = math.cos(math.radians(de)); u, v, ok = sky.place('orion', [ra - e / c / 2, ra + e / c / 2], [de - n / 2, de + n / 2])
        if ok.all(): out.append([round(float(q), 6) for q in (u[0], v[0], u[1], v[1])])
    return out

# ── All of it ──
def main():
    heads, places, said = {}, {}, []; commit = subprocess.run(['git', '-C', SKYDEX, 'log', '-1', '--format=%h %cs'], capture_output=True, text=True).stdout.split()
    for k, pl in LIST['places'].items():
        P = Picture(k); d = f'{PICS}/{k}/found'; os.makedirs(d, exist_ok=True); [os.remove(f) for f in glob.glob(f'{d}/*') if not f.endswith('og.jpg')]; crowd, count = {'lmc': lmc_stars, 'core': core_stars}.get(k, lambda: ([], {}))(); finds = []
        if crowd: np.array(crowd, '<u2').tofile(f'{d}/stars.bin')
        for f in pl['finds']:
            f = dict(f); pey = f.get('peyton')
            if pey:
                f['entry'] = 'peyton-survey-1-roman-galaxies'; ra, dec, r = row(f['entry'], f'Peyton-{pey}'); f['title'], f['text'], wide = r['note'], r['what'], float(r['picture_width_arcsec']); own = f"{FIND}/assets/{f['entry']}/peyton-{pey}.webp"; own = next((x for x in glob.glob(f"{FIND}/assets/{f['entry']}/*{pey}*.webp") if 'all-30' not in x), None)
                if own: img, hide = cv2.imread(own), []
                else: s = cv2.imread(f"{FIND}/assets/{f['entry']}/all-30-galaxies.webp"); n = pey - 38; x, y = 7 + n % 6 * 206, 7 + n // 6 * 206; img, hide = s[y:y + 198, x:x + 198], [[0, 0, 36, 30]]
                f['pic'] = {'img': img, 'fov': wide, 'hide': hide}; f['across'] = wide * .94
            i = f['entry']; h = heads.setdefault(i, entry(i)); o = {'id': f['id'], 'title': f['title'], 'text': f['text']}
            if f.get('lead'): q = [c for c in crowd if c[5] == (RULER if f['id'] == 'ruler' else SLOW)]; m = np.array(q)[:, :2] / 65535; far = np.sort(np.hypot((m[:, None, 0] - m[None, :, 0]) * P.A, m[:, None, 1] - m[None, :, 1]), 1)[:, 12]; far[(np.abs(m - .5) > .4).any(1)] = 9; u, v = m[far.argmin()]; ra = dec = None      # in the thick of them
            elif 'spot' in f: u, v = f['spot']; ra = dec = None
            else:
                if not pey: ra, dec = f['at'] if 'at' in f else row(i, f['row'])[:2] if 'row' in f else spot(h)
                a, b, ok = sky.place(k, ra, dec); u, v = float(a[0]), float(b[0]); assert ok[0], (k, f['id'], 'is not in the picture')
                if 'nudge' in f: one = sky.width(k, ra, dec, 1); u += f['nudge'][0] * one; v += f['nudge'][1] * one * P.A      # an X-ray telescope sees where it comes from to an arcsecond or so: onto what is there, right and down
            pic = f.get('pic'); note = ''
            if pic:
                img = pic.get('img'); hide = pic.get('hide', [])
                if img is None: img = cv2.imread(f"{FIND}/assets/{pic['file']}")
                if 'box' in pic: x0, y0, x1, y1 = pic['box']; img = img[y0:y1, x0:x1]
                C, u, v, near, note = closeup(P, ra, dec, img, pic.get('fov'), scale=pic.get('scale'), at=pic.get('at'), hide=hide, line=pic.get('line'), lift=pic.get('lift', 1.), negative=pic.get('negative', False), glow=pic.get('glow', False), soft=pic.get('soft', 0)); cv2.imwrite(f"{d}/{f['id']}.webp", C, [cv2.IMWRITE_WEBP_QUALITY, 88]); o['near'] = round(near, 6)
            o.update(x=round(float(u), 6), y=round(float(v), 6))
            if 'spot' in f or f.get('lead') or f['id'] in count: o['crowd'] = True
            if 'from' in f: o.update(w=.2); o['from'] = f['from']
            else: o['w'] = round(sky.width(k, ra, dec, f['across']) if ra is not None else sky.width(k, *{'lmc': (80.4, -69.4), 'core': (266.4, -29)}[k], f['across']), 6)
            if f.get('whole'): near = sky.width(k, ra, dec, f['whole']); cv2.imwrite(f"{d}/{f['id']}.webp", (np.clip(P.whole(u, v, near / .984375, 512), 0, 1) * 255 + .5).astype(np.uint8), [cv2.IMWRITE_WEBP_QUALITY, 88]); o['near'] = round(near, 6)      # its galaxy was cut out to stand in front, far from what is round it: here both are together again
            if 'curve' in f: o['line'] = curves.ALL[f['curve']]()
            who = checked(i, h); o.update(also=f['also']) if 'also' in f else None; o.update(entry=i, by=LIST['by'][i], seen=LIST['seen'].get(i) or (f"Checked by {' and '.join(who)}." if who else 'Checked by Max, with Claude.' if i in LIST['ours'] else '')); o.update(check=LIST['ours'][i]) if i in LIST['ours'] else None; finds.append(o); said.append((k, f['id'], round(o['x'], 4), round(o['y'], 4), 'lit %.2f' % P.lit(u, v), note, bool(o['seen'])))
        n = len({(x['entry'], x['id']) for x in finds}); extra = sum(n for q, n in count.items() if q != 'ruler') + (len(movers()) - 1 if k == 'orion' else 0); dup = {'lmc': 2, 'core': 4}.get(k, 0); places[k] = {'line': pl['line'], 'count': n - dup + extra, 'finds': finds}      # those standing for a crowd are counted in it
        if crowd: places[k]['stars'] = len(crowd); places[k]['crowds'] = count
        if k == 'orion': places[k]['paths'] = movers()
    used = {e for p in places.values() for f in p['finds'] for e in [f['entry'], *f.get('also', [])]}; assert not any(checked(e, entry(e)) for p in places.values() for f in p['finds'] for e in f.get('also', [])); seen = {f['entry'] for p in places.values() for f in p['finds'] if f['seen']}
    json.dump({'from': commit[0], 'asOf': commit[1], 'entries': len(used), 'checked': len(seen), 'places': places}, open(f'{ROOT}/src/voyage/found.json', 'w'), ensure_ascii=False, separators=(',', ':'))
    for x in said: print(*x)
    print(commit, 'entries', len(used), 'checked by someone else', len(seen)); [print(k, p['count'], p.get('crowds', '')) for k, p in places.items()]
if __name__ == '__main__': main()
