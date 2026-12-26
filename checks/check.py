#!/usr/bin/env python3
"""A second look at the seven discoveries in Roman's picture of the Large Magellanic Cloud that only their finders had looked at.

    git clone --depth 1 https://github.com/macrogrants/skydex
    python3 checks/check.py skydex

It reads the brightness that each finder measured and published, and nothing else of theirs: none of their scripts and none of
their results. It writes checks/results.json and the figures. numpy, scipy and matplotlib; about four minutes."""
import csv, glob, json, math, os, re, sys
import numpy as np
from scipy.optimize import least_squares

HERE = os.path.dirname(os.path.abspath(__file__)); CODE = os.path.join(sys.argv[1] if len(sys.argv) > 1 else 'skydex', 'findings', 'code')
num = lambda x: float(x) if x not in ('', 'nan', 'None', None) else np.nan
def table(*path): return list(csv.DictReader(l for l in open(os.path.join(CODE, *path), encoding='utf-8') if not l.startswith('#')))
def col(rows, k): return np.array([num(r[k]) for r in rows])
def mad(y): return 1.4826 * np.nanmedian(np.abs(y - np.nanmedian(y)))
def least(A, y): c = np.linalg.lstsq(A, y, rcond=None)[0]; return c, y - A @ c
def waves(t, f, n=1): return np.column_stack([g(2 * np.pi * h * f * t) for h in range(1, n + 1) for g in (np.cos, np.sin)])
def strength(t, y, fr):
    """How much better than nothing a wave of each frequency fits, in units of the noise: about 1 for no wave at all."""
    y = y - y.mean(); out = []
    for i in range(0, len(fr), 2000):
        a = 2 * np.pi * np.outer(fr[i:i + 2000], t - t[0]); c, s = np.cos(a), np.sin(a); cc, ss, cs = (c * c).sum(1), (s * s).sum(1), (c * s).sum(1); yc, ys = c @ y, s @ y
        out.append((ss * yc ** 2 + cc * ys ** 2 - 2 * cs * yc * ys) / (cc * ss - cs ** 2) / (2 * y.var()))
    return np.concatenate(out)
def sun_time(mjd, ra, dec):
    """Seconds that light from there reaches the Sun after it reaches Earth."""
    n = mjd - 51544.5; g = np.radians(357.528 + .9856003 * n); l = np.radians(280.460 + .9856474 * n + 1.915 * np.sin(g) + .02 * np.sin(2 * g)); r = 1.00014 - .01671 * np.cos(g); e = np.radians(23.439); a, d = np.radians([ra, dec])
    return -499.005 * r * (np.cos(l) * np.cos(d) * np.cos(a) + np.cos(e) * np.sin(l) * np.cos(d) * np.sin(a) + np.sin(e) * np.sin(l) * np.sin(d))
OUT, FIG = {}, {}

def pointing():
    """Where the telescope pointed in each exposure of November 29 and 30, in pixels from the first: from David Rubin's table."""
    e = table('roman-lmc-wfi01-shallow-dips', 'epochs.csv'); return col(e, 'mjd'), col(e, 'dx'), col(e, 'dy')

# ── 1. The same beat, twice ──
def twice():
    R = table('roman-lmc-j052034-692621', 'lightcurve_J052034.44-692621.8.csv'); t = col(R, 'mjd_utc'); y = col(R, 'f146_mag'); p = np.array([r['program'] for r in R]); t = t + sun_time(t, 80.143518, -69.43939) / 86400; keep = np.zeros(len(t), bool)
    for q in ('1018', '1006'): m = p == q; keep[m] = np.abs(y[m] - np.median(y[m])) < 5 * mad(y[m])
    t, y, p = t[keep], y[keep], p[keep]; o = np.argsort(t); t, y, p = t[o], y[o], p[o]; new, old = p == '1018', p == '1006'; T, Y = t[new], y[new]; t0 = T[0]; night = (T > T[0] + 5).astype(int); level = np.eye(2)[night]; N = 4
    def left(f): c, r = least(np.c_[level, waves(T - t0, f, N)], Y); return (r ** 2).sum(), c, r
    fr = np.linspace(24 / 1.3262, 24 / 1.3243, 4001); s = np.array([left(f)[0] for f in fr]); k = s.argmin(); f = fr[k]; _, c, r = left(f); sig = r.std(ddof=2 + 2 * N); w = slice(max(0, k - 60), k + 61); ef = 1 / math.sqrt(np.polyfit(fr[w] - f, s[w] / sig ** 2, 2)[0]); shape = lambda x: waves(x - t0, f, N) @ c[2:]
    # The clock of late November, turned back to the 9th: how far off is it?
    u, z = t[old], y[old]; best = []
    for d in np.linspace(-.5, .5, 2001): q, r = least(np.c_[np.ones(len(u)), shape(u - d / f)], z); best.append(((r ** 2).sum(), d, q[1], q[0]))
    best = np.array(best); i = best[:, 0].argmin(); e = best[best[:, 0] < best[i, 0] * (1 + 1 / (len(u) - 3)), 1]; ph = np.linspace(0, 1, 400, endpoint=False); m = shape(t0 + ph / f)
    # A separate team's own list of stars that change
    near = [(math.hypot((num(r['ra']) - 80.143518) * math.cos(math.radians(69.439)), num(r['dec']) + 69.43939) * 3600, r) for g in sorted(glob.glob(os.path.join(CODE, 'roman-lmc-short-period-variable-candidates', 'periodic_*.csv'))) for r in csv.DictReader(open(g))]; sep, other = min(near, key=lambda x: x[0])
    OUT['twice'] = dict(period_h=24 / f, period_err_h=24 / f ** 2 * ef, range_mag=float(np.ptp(m)), beats_between=[float((t0 - u[-1]) * f), float((t0 - u[0]) * f)], off_beats=float(best[i, 1]), off_err=float((e.max() - e.min()) / 2), off_s=float(best[i, 1] / f * 86400), off_err_s=float((e.max() - e.min()) / 2 / f * 86400), size_then=float(best[i, 2]), points=[int(new.sum()), int(old.sum())], other_team=dict(id=other['id'], sep_arcsec=sep, period_h=num(other['P_h']), err_h=num(other['eP_h'])))
    FIG['twice'] = dict(ph=((T - t0) * f) % 1, y=-(Y - level @ c[:2]), ph2=((u - t0) * f) % 1, y2=-(z - best[i, 3]), x=ph, m=-m)

# ── 2. Every fifteen minutes ──
def quarter():
    R = table('roman-lmc-15min-ir-variable', 'barycentric-F146.csv'); v = col(R, 'visit').astype(int); t = col(R, 'barycentric_mid_BJD_TDB'); y = col(R, 'variable'); b = col(R, 'brighter_star'); n = y.copy(); nb = b.copy(); t0 = 2461354.4045
    for k in range(4): m = v == k; n[m] = y[m] / np.nanmedian(y[m]); nb[m] = b[m] / np.nanmedian(b[m])
    ok = np.isfinite(n) & (np.abs(n - 1) < 3); alone = []
    for k in range(4):
        m = ok & (v == k); T = np.ptp(t[m]); fr = np.arange(1440 / 60, 1440 / 5, .05 / T); w = strength(np.sort(t[m]), n[m][np.argsort(t[m])], fr); alone.append(1440 / fr[w.argmax()])
    G = lambda m: np.eye(4)[v[m]]; f0 = 1 / .01053719; fr = np.linspace(f0 - .5, f0 + .5, 20001); s = np.array([(least(np.c_[G(ok), waves(t[ok] - t0, x, 5)], n[ok])[1] ** 2).sum() for x in fr[::10]]); a = fr[::10][s.argmin()]; fr = np.linspace(a - .01, a + .01, 2001); s = np.array([(least(np.c_[G(ok), waves(t[ok] - t0, x, 5)], n[ok])[1] ** 2).sum() for x in fr]); f = fr[s.argmin()]; sig2 = s.min() / (ok.sum() - 14); w = np.abs(fr - f) < .004; ef = 1 / math.sqrt(np.polyfit(fr[w] - f, s[w] / sig2, 2)[0])
    m = ok & (v == 3); c, _ = least(np.c_[np.ones(m.sum()), waves(t[m] - t0, f, 5)], n[m]); late = []
    for k in (0, 1, 2):
        w = ok & (v == k); q = np.array([(least(np.c_[np.ones(w.sum()), waves(t[w] - d / f - t0, f, 5) @ c[1:]], n[w])[1] ** 2).sum() for d in np.linspace(-.5, .5, 1001)]); i = q.argmin(); e = np.linspace(-.5, .5, 1001)[q < q[i] * (1 + 1 / (w.sum() - 3))]; late.append([float((t[m].min() - np.median(t[w])) * f), float(np.linspace(-.5, .5, 1001)[i]), float(np.ptp(e) / 2)])
    # Is every second pulse different? Then it is really thirty minutes.
    rng = np.random.default_rng(3); w = ok & (v >= 2); ph = (t[w] - t0) * f; cyc = np.floor(ph).astype(int); cyc -= cyc.min(); A = np.c_[G(w)[:, 2:], waves(t[w] - t0, f, 5)]; r1 = (least(A, n[w])[1] ** 2).sum()
    def two(o): return r1 / (least(np.c_[A, A[:, 2:] * (2 * o[:, None] - 1)], n[w])[1] ** 2).sum() - 1
    real = two(cyc % 2); null = np.array([two(rng.integers(0, 2, cyc.max() + 1)[cyc]) for _ in range(1000)])
    # The neighbour half an arcsecond away, on the same clock
    w = m & np.isfinite(nb); q, r = least(np.c_[np.ones(w.sum()), waves(t[w] - t0, f)], nb[w]); q2, _ = least(np.c_[np.ones(w.sum()), waves(t[w] - t0, f)], n[w]); p = ((t[m] - t0) * f) % 1; bins = np.arange(20) / 20; med = np.array([np.median(n[m][(p >= x) & (p < x + .05)]) for x in bins])
    # Each colour, two weeks earlier
    R = table('roman-lmc-15min-ir-variable', 'photometry.csv'); col8 = []
    for k in sorted({r['filter'] for r in R}):
        q_ = [r for r in R if r['filter'] == k]; tt = col(q_, 'midpoint_min_since_2026_11_09_UTC') / 1440; yy = col(q_, 'faint_nJy'); g = np.isfinite(yy); tt, yy = tt[g], yy[g] / np.median(yy[g]); fit = lambda z: least(np.c_[np.ones(len(tt)), waves(tt, f)], z); a, r_ = fit(yy); amp = math.hypot(a[1], a[2]); col8.append([k.upper(), 100 * amp, 100 * r_.std(ddof=3) * math.sqrt(2 / len(tt)), float(np.mean([math.hypot(*fit(rng.permutation(yy))[0][1:3]) >= amp for _ in range(2000)]))])
    OUT['quarter'] = dict(period_min=1440 / f, period_err_min=1440 / f ** 2 * ef, each_visit_alone_min=alone, late=late, bright_over_faint=float(med.max() / med.min()), thirty_minutes=dict(gain=float(real), chance=float(np.mean(null >= real))), star_swing_pct=100 * math.hypot(q2[1], q2[2]), neighbour_swing_pct=100 * math.hypot(q[1], q[2]), neighbour_err_pct=100 * r.std() * math.sqrt(2 / w.sum()), colours=col8)
    FIG['quarter'] = dict(p=[((t[ok & (v == k)] - t0) * f) % 1 for k in range(4)], n=[n[ok & (v == k)] for k in range(4)], colours=col8)

# ── 3. A dead star, trembling ──
def ember():
    D = 'roman-j052051-691151-pulsating-white-dwarf-candidate'; R = table(D, 'lightcurve.csv'); t = col(R, 'mjd_mid'); K = ('cat_psf', 'pix_ap15', 'pix_ap25'); rng = np.random.default_rng(11); h = (t - t[0]) * 24; knots = np.arange(0, h.max() + 3, 3.); slow = np.array([np.interp(h, knots, np.eye(len(knots))[k]) for k in range(len(knots))]).T
    def flat(y): m = np.isfinite(y) & (np.abs(y - np.nanmedian(y)) < 5 * mad(y)); c, _ = least(slow[m], y[m]); return m, (y - slow @ c)[m]
    def take(T, Q, fs): return least(np.c_[np.ones(len(T)), *[waves(T - T[0], x) for x in fs]], Q)[1] if len(fs) else Q - Q.mean()
    def peak(T, Q, lo=60, hi=378, step=.02): fr = np.arange(lo, hi, step); w = strength(T, Q, fr); i = w.argmax(); return fr[i], float(w[i])
    found = {}
    for k in K:
        m, Q = flat(col(R, k)); T = t[m]; fs, got = [], []
        for _ in range(4): f, z = peak(T, take(T, Q, fs)); fs.append(f); got.append([86400 / f, z])
        found[k] = got
    m, Q = flat(col(R, 'cat_psf')); T = t[m]; fs = [86400 / 420.02, 86400 / 330.35, 86400 / 366.43, 86400 / 425.59]
    for _ in range(12):
        for i in range(4): g = fs[i] + np.linspace(-.12, .12, 49); s = [(take(T, Q, fs[:i] + [x] + fs[i + 1:]) ** 2).sum() for x in g]; fs[i] = float(g[int(np.argmin(s))])
    e = take(T, Q, fs); sg = e.std(ddof=13); ea = sg * math.sqrt(2 / len(T)); c, _ = least(np.c_[np.ones(len(T)), *[waves(T - T[0], x) for x in fs]], Q); amp = [math.hypot(c[1 + 2 * i], c[2 + 2 * i]) for i in range(4)]; ef = [math.sqrt(6 / len(T)) * sg / (math.pi * np.ptp(T) * a) for a in amp]
    two = take(T, Q, fs[:2]); fr = np.arange(60, 378, .12); top = np.array([strength(T, rng.permutation(two), fr).max() for _ in range(3000)]); z3 = float(strength(T, two, np.arange(fs[2] - .5, fs[2] + .5, .01)).max()); echo = take(T, Q, [fs[0], fs[1], 2 * fs[0], 2 * fs[1], fs[0] + fs[1], fs[1] - fs[0], 2 * fs[0] - fs[1], 2 * fs[1] - fs[0]]); z3e = float(strength(T, echo, np.arange(fs[2] - .5, fs[2] + .5, .01)).max())
    half = []
    for w in (T < np.median(T), T >= np.median(T)): f, z = peak(T[w], take(T[w], Q[w], [peak(T[w], Q[w], 204, 207)[0], peak(T[w], Q[w], 260, 263)[0]])); half.append([86400 / f, z])
    # The pointing repeats every 108 exposures. Take out anything at all that repeats with it.
    st = np.diff(t) * 86400; n = np.r_[0, np.cumsum(np.maximum(1, np.round(st / np.median(st))))].astype(int)[m]; day = 1 / (np.polyfit(n, T, 1)[0] * 108); A = np.c_[np.ones(len(T)), *[waves(T - T[0], x) for x in fs], np.eye(108)[n % 108][:, 1:]]; c, r = least(A, Q); rk = np.linalg.matrix_rank(A); cov = np.linalg.pinv(A.T @ A) * (r ** 2).sum() / (len(T) - rk); strict = [[100 * math.hypot(c[1 + 2 * i], c[2 + 2 * i]), 100 * math.sqrt((cov[1 + 2 * i, 1 + 2 * i] + cov[2 + 2 * i, 2 + 2 * i]) / 2)] for i in range(4)]
    # 31 other stars of the same night, added together
    S = {}
    for k in range(1, 5):
        for r_ in table('roman-lmc-wfi01-shallow-dips', f'curves{k}.csv'): S.setdefault(r_['label'], []).append((num(r_['mjd_utc']), num(r_['clean'])))
    S = [np.array(v).T for v in S.values()]; B = [r_ for r_ in table('roman-lmc-15min-ir-variable', 'barycentric-F146.csv') if r_['visit'] == '3']; S += [(col(B, 'barycentric_mid_BJD_TDB') - 2400000.5, col(B, k)) for k in [f'standard_{i}' for i in range(1, 9)] + ['brighter_star']]; shared = []
    for x in fs:
        V, W = [], []
        for a, b in S:
            g = np.isfinite(b); a, b = a[g], b[g] / np.median(b[g]) - 1; hh = (a - a[0]) * 24; kn = np.arange(0, hh.max() + 3, 3.); L = np.array([np.interp(hh, kn, np.eye(len(kn))[i]) for i in range(len(kn))]).T; g = np.abs(b - np.median(b)) < 5 * mad(b); q, _ = least(L[g], b[g]); b = (b - L @ q)[g]; a = a[g]; q, _ = least(waves(a - t[0], x), b); V.append(q); W.append(len(a) / (2 * b.var()))
        V, W = np.array(V), np.array(W); shared.append([100 * math.hypot(*((V * W[:, None]).sum(0) / W.sum())), 100 / math.sqrt(W.sum())])
    fast = np.arange(400, 1500, .02); left = take(T, Q, [fs[0], fs[1], fs[3]]); zf = strength(T, left, fast); OUT['ember'] = dict(beats=[dict(seconds=86400 / f, err=86400 / f ** 2 * d, size_pct=100 * a, size_err=100 * ea) for f, d, a in zip(fs, ef, amp)], in_each_measurement=found, third=dict(strength=z3, after_echoes_removed=z3e, best_of_3000_shuffles=float(top.max()), typical_shuffle=float(np.median(top)), each_half_of_the_night=half, best_faster_beat_instead=[86400 / fast[zf.argmax()], float(zf.max())]), pointing_harmonic_off_per_day=[float(f - round(f / day) * day) for f in fs], one_night_resolves_per_day=1 / np.ptp(T), anything_repeating_with_the_pointing_removed=strict, other_stars=dict(n=len(S), shared_wobble_pct=shared), exposures=len(T))
    fr = np.arange(150, 330, .05); FIG['ember'] = dict(s=86400 / fr, a=strength(T, Q, fr), b=strength(T, two, fr), top=float(top.max()), at=[86400 / f for f in fs])

# ── 4. A flare ──
def flare():
    R = [r for r in table('roman-commissioning-stellar-flare-candidates', 'lightcurves.csv') if r['name'] == 'lmc_wfi04_d1_21040']; h = col(R, 'hours_from_fitted_peak'); y = col(R, 'psf_flux_residual'); T = col(R, 'mjd_mid'); m = np.isfinite(h) & np.isfinite(y); h, y, T = h[m], y[m], T[m]; o = np.argsort(h); h, y, T = h[o], y[o], T[o]; s = mad(np.diff(y)) / math.sqrt(2); base = lambda p: p[0] + p[1] * h / 10
    up = lambda x, r: np.exp(np.maximum(np.minimum(x, 0) / r, -60))
    def event(p): t0, a, r, d1, d2, w = p[2:8]; x = h - t0; r, d1, d2 = np.abs([r, d1, d2]) + 1e-3; w = 1 / (1 + math.exp(-w)); return a * np.where(x < 0, up(x, r), w * np.exp(-np.maximum(x, 0) / d1) + (1 - w) * np.exp(-np.maximum(x, 0) / d2))
    def slowly(p): t0, a, r, d = p[2:6]; r, d = abs(r) + 1e-3, abs(d) + 1e-3; r, d = max(r, d), min(r, d); x = h - t0; return a * np.where(x < 0, up(x, r), np.exp(-np.maximum(x, 0) / d))
    bell = lambda p: p[3] * np.exp(-.5 * ((h - p[2]) / p[4]) ** 2)
    def lens(p): u = np.sqrt(p[4] ** 2 + ((h - p[2]) / p[3]) ** 2); return abs(p[5]) * ((u * u + 2) / (u * np.sqrt(u * u + 4)) - 1)
    def go(F, starts): return min(((np.minimum(((F(q.x) + base(q.x) - y) / s) ** 2, 25).sum(), q.x) for q in (least_squares(lambda p: (F(p) + base(p) - y) / s, p0, loss='soft_l1') for p0 in starts)), key=lambda z: z[0])
    a = go(event, [[0, 0, t0, .12, r, .5, 3, 0] for t0 in (-.3, 0, .3) for r in (.05, .3)]); b = go(slowly, [[0, 0, t0, .12, r, d] for t0 in (0, .5, 1, 1.5) for r in (.5, 1, 2) for d in (.1, .5, 1)]); c = go(bell, [[0, 0, t0, .1, w] for t0 in (0, .5, 1.5) for w in (.5, 1, 2)]); d = go(lens, [[0, 0, t0, te, u, .1] for t0 in (0, .7) for te in (1, 3) for u in (.3, 1)]); p = a[1]; model = event(p); quiet = np.minimum(((y - np.polyval(np.polyfit(h, y, 1), h)) / s) ** 2, 25).sum()
    # An afterglow in the detector would stay on its pixels. Does the flare, as the telescope steps the star about?
    mj, dx, dy = pointing(); j = np.array([np.abs(mj - x).argmin() for x in T]); k = (np.abs(mj[j] - T) * 86400 < 40) & (h > -.3) & (h < 2.5); cell = np.round(np.c_[dx[j], dy[j]]).astype(int); size = []
    for q in sorted({tuple(x) for x in cell[k]}): i = k & (cell == q).all(1); w = model[i] ** 2; size.append([*map(int, q), float(((y - base(p))[i] / model[i] * w).sum() / w.sum()), float(s / math.sqrt(w.sum())), int(i.sum())])
    v = model / model.max(); top = h[model.argmax()]; first = h[(h < top) & (v > .1)][0]; half = h[(h > top) & (v < .5)][0]; OUT['flare'] = dict(jump_pct=100 * float(model.max()), up_minutes=float((top - first) * 60), half_gone_minutes=float((half - top) * 60), misfit=dict(fast_up_slow_down=a[0], slow_up_fast_down=b[0], bell=c[0], gravity_lens=d[0], nothing=quiet), points=len(h), size_at_each_pointing=size)
    FIG['flare'] = dict(h=h - p[2], y=100 * (y - base(p)), m=100 * model, size=size)

# ── 5. A small shadow ──
def shadow():
    mj, dx, dy = pointing(); A = {}; rng = np.random.default_rng(8)
    for k in range(1, 5):
        for r in table('roman-lmc-wfi01-shallow-dips', f'curves{k}.csv'): A.setdefault(r['label'], []).append((num(r['hours']), num(r['raw']), num(r['clean'])))
    q = np.array(A['20404']).T; trap = lambda p, t: p[4] + p[5] * (t - 10) / 10 - p[1] * np.clip((p[2] / 2 - np.abs(t - p[0])) / (p[3] * p[2]), 0, 1); got = {}
    for nm, v in (('as cleaned by the finder', q[2]), ('as measured', q[1])):
        m = np.isfinite(v); t, y = q[0][m], v[m] / np.nanmedian(v) - 1; s = mad(np.diff(y)) / math.sqrt(2); best = min(((np.minimum(((trap(z.x, t) - y) / s) ** 2, 25).sum(), z.x) for z in (least_squares(lambda p: (trap(p, t) - y) / s, [17., .015, w, g, 0, 0], loss='soft_l1', bounds=([15, -.1, .5, .02, -.1, -.1], [19, .1, 9, .5, .1, .1])) for w in (2, 4, 5) for g in (.1, .3))), key=lambda z: z[0]); got[nm] = dict(depth_pct=100 * best[1][1], at_h=best[1][0], lasts_h=best[1][2], misfit=best[0], misfit_without=np.minimum(((y - np.polyval(np.polyfit(t, y, 1), t)) / s) ** 2, 25).sum())
        if nm[0] == 'a' and 'cleaned' in nm: P, M, H, Y, S = best[1], m, t, y, s
    inn = np.abs(H - P[0]) < P[2] * (.5 - P[3]); out = np.abs(H - P[0]) > P[2] * .6; cell = np.round(np.c_[dx, dy]).astype(int)[M]; D = []
    for z in sorted({tuple(x) for x in cell}):
        k = (cell == z).all(1); a, b = k & inn, k & out
        if a.sum() >= 4 and b.sum() >= 8: D.append([*map(int, z), 100 * float(Y[b].mean() - Y[a].mean()), 100 * S * math.sqrt(1 / a.sum() + 1 / b.sum())])
    d = np.array(D); w = 1 / d[:, 3] ** 2; mu = (w * d[:, 2]).sum() / w.sum(); res = Y - trap(P, H); W = P[2]
    def deepest(z): return max(z[(np.abs(H - c) < W * 1.5) & (np.abs(H - c) >= W / 2)].mean() - z[np.abs(H - c) < W / 2].mean() for c in np.arange(W / 2 + .3, H.max() - W / 2 - .3, .25))
    g = np.array_split(np.arange(len(res)), 21); null = np.array([deepest(np.concatenate([res[g[i]] * (1 if rng.random() < .5 else -1) for i in rng.permutation(21)])) for _ in range(1000)])
    # All 22 stars: do their dips come at the same time?
    C = table('roman-lmc-wfi01-shallow-dips', 'catalog.csv'); t = np.sort([num(r[k]) for r in C for k in ('t1', 't2') if r[k]]); scan = lambda t, w: max(np.searchsorted(t, x + w, 'right') - i for i, x in enumerate(t)); pairs = lambda t, w: sum(np.searchsorted(t, x + w, 'right') - i - 1 for i, x in enumerate(t)); u = [np.sort(rng.uniform(1.4, 19.7, len(t))) for _ in range(20000)]; W0 = 1.35; i0 = max(range(len(t)), key=lambda i: np.searchsorted(t, t[i] + W0, 'right') - i)
    OUT['shadow'] = dict(star=got, same_at_every_pointing=dict(n=len(D), average_pct=float(mu), chi2=float((w * (d[:, 2] - mu) ** 2).sum())), own_noise=dict(real_pct=100 * float(deepest(Y)), deepest_of_1000_pct=100 * float(null.max()), typical_pct=100 * float(np.median(null))), bunching=dict(dips=len(t), most_in_81_minutes=int(scan(t, W0)), from_h=float(t[i0]), chance=float(np.mean([scan(x, W0) >= scan(t, W0) for x in u])), pairs_within_half_hour=int(pairs(t, .5)), pairs_expected=float(np.mean([pairs(x, .5) for x in u[:5000]])), pairs_chance=float(np.mean([pairs(x, .5) >= pairs(t, .5) for x in u]))))
    e = np.arange(0, 21.6, .4); i = np.digitize(H, e); FIG['shadow'] = dict(h=H, y=100 * (1 + Y), bh=np.array([H[i == k].mean() for k in np.unique(i) if (i == k).sum() > 5]), by=np.array([100 * (1 + Y[i == k].mean()) for k in np.unique(i) if (i == k).sum() > 5]), x=np.linspace(0, 21.2, 600), m=100 * (1 + trap(P, np.linspace(0, 21.2, 600))), t=t, bunch=[float(t[i0]), float(t[i0] + W0)], mine=float(P[0]))

# ── 6. Behind its own dust ──
def giant():
    J = json.load(open(os.path.join(CODE, 'lmc-bar-four-massive-star-episodic-events', 'lightcurves_4.json')))['2MASS J05202362-6933268']; g, n = J['gaia'], J['neowise_visits']; yr = lambda m: 2000 + (np.array(m, float) - 51544.5) / 365.25; t, tn = yr(g['mjd']), yr(n['mjd']); M = {k: np.array(g[k], float) for k in ('bp', 'g', 'rp')}; W = {k: np.array(n[k], float) for k in ('w1', 'w2')}
    # What dust in the Large Magellanic Cloud does to each colour, as a share of what it does to green light: Wang & Chen 2023, from red supergiants. At 3.4 microns: no more than at 2.2.
    DUST = dict(bp=.985, g=.731, rp=.605, w1=.095, w2=.095); res = {}
    for nm, before, bn in (('against 2014 and 2015', t < 2016, tn < 2015.9), ('against its brightest, in 2016', (t > 2016.35) & (t < 2016.6), (tn > 2016.5) & (tn < 2016.7))):
        faint, fn = (t > 2017.2) & (t < 2017.96), (tn > 2017.2) & (tn < 2018); d = {k: float(M[k][faint].mean() - M[k][before].mean()) for k in M}; d.update({k: float(W[k][fn].mean() - W[k][bn].mean()) for k in W}); A = np.array([[DUST[k], 1] for k in M]); D = np.array([d[k] for k in M]); c, _ = least(A, D); only = float((A[:, 0] * D).sum() / (A[:, 0] ** 2).sum()); res[nm] = dict(lost_mag=d, dust_alone=dict(green_mag=only, predicts_w1_at_most=only * DUST['w1']), dust_and_an_equal_loss=dict(green_mag=float(c[0]), equal_mag=float(c[1]), equal_pct=100 * (1 - 10 ** (-.4 * float(c[1]))), predicts_w1_at_most=float(c[1] + c[0] * DUST['w1'])), green_mag_needed_for_w1=d['w1'] / DUST['w1'])
    OUT['giant'] = dict(bright_over_faint=float(10 ** (.4 * (M['g'].max() - M['g'].min()))), **res); FIG['giant'] = dict(t=t, g=M['g'], tn=tn, w1=W['w1'], res=res, dust=DUST)

# ── 7. Stars that measure space ──
def ruler():
    R = [r for r in table('roman-lmc-rr-lyrae-eight-filter-pl', 'rrlyrae_catalog.csv') if r['ogle_confirmed'] == 'True']; P, K = col(R, 'logP_fundamentalized'), col(R, 'f213_mean_ab_1006') - 1.826; ok = np.isfinite(P) & np.isfinite(K) & (col(R, 'f213_n_1006') >= 30); P, K = P[ok], K[ok]; rng = np.random.default_rng(6)
    # How bright they really are: Bhardwaj et al. 2021, from the cluster Messier 53 and Gaia's parallaxes, both in our own galaxy. Metals 1/30 of the Sun's, and 0.03 mag of dust.
    real = -.848 - 2.320 * P + .166 * -1.5; mu = K - real - .03; md = float(np.median(mu)); kpc = lambda m: 10 ** (m / 5 - 2); b = [np.median(mu[rng.integers(0, len(mu), len(mu))]) for _ in range(2000)]; spread = lambda p: float(mad(K + 2.320 * p)); sw = [spread(rng.permutation(P)) for _ in range(2000)]; i, j = np.triu_indices(len(P), 1); g = np.abs(P[i] - P[j]) > 1e-3; slope = float(np.median(((K[i] - K[j])[g] / (P[i] - P[j])[g])))
    OUT['ruler'] = dict(stars=len(P), slope=slope, distance_kpc=float(kpc(md)), err_kpc=float(np.std([kpc(x) for x in b])), known_kpc=49.59, too_far_pct=100 * float(kpc(md) / 49.59 - 1), too_faint_mag=md - 18.477, gaia_only_scale_kpc=float(kpc(float(np.median(K - (-.766 - 2.311 * P + .164 * -1.5) - .03)))), spread_mag=spread(P), spread_if_periods_swapped=[float(min(sw)), float(max(sw))]); FIG['ruler'] = dict(p=10 ** P, k=K, md=md)

if __name__ == '__main__':
    for f in (twice, quarter, ember, flare, shadow, giant, ruler): f(); print(f.__name__, json.dumps(OUT[f.__name__], default=float)[:1500], '\n', flush=True)
    tidy = lambda x: {k: tidy(v) for k, v in x.items()} if isinstance(x, dict) else [tidy(v) for v in x] if isinstance(x, (list, tuple)) else float(f'{float(x):.6g}') if isinstance(x, (float, np.floating)) else int(x) if isinstance(x, np.integer) else x
    json.dump(tidy(OUT), open(os.path.join(HERE, 'results.json'), 'w'), indent=1); import figures; figures.draw(FIG, OUT)
