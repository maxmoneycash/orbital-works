"""
What was measured of single stars, as lines to draw and to light the star by: out of the tables their finders put on Skydex.
Each gives `y`, 96 brightnesses from the start to the end of the line, 0 the faintest and 100 the brightest of them;
`dots`, where along it the measurements are, when there are few enough to count; how much time it is; and how many
seconds it takes on the screen. Only `ember` is a fit: that star's flicker is smaller than one picture's error.
"""
import csv, json, math, os
import numpy as np
N = 96
CODE = ''
def rows(*path):
    with open(os.path.join(CODE, *path), encoding='utf-8') as f: return list(csv.DictReader(l for l in f if not l.startswith('#')))
flux = lambda m: 10 ** (-0.4 * np.asarray(m, float))
def pack(t, y, span, secs, dots=None, lo=None, hi=None):
    """Brightness at times t (0 to 1), evenly. lo, hi: what 0 and 100 are, when it is not the faintest and the brightest of them."""
    t, y = np.asarray(t, float), np.asarray(y, float); o = np.argsort(t); q = np.interp(np.linspace(0, 1, N), t[o], y[o]); lo = min(q.min(), y.min()) if lo is None else lo; hi = max(q.max(), y.max()) if hi is None else hi
    c = {'y': [int(round(v)) for v in (q - lo) / (hi - lo) * 100], 'span': span, 'secs': secs}
    if dots is not None: c['dots'] = [[round(float(a), 3), int(round((b - lo) / (hi - lo) * 100))] for a, b in dots]
    return c
def binned(t, y, a, b, n=N):
    """The middle one of every bin of a long run of pictures, a to b; bins with none are left out."""
    e = np.linspace(a, b, n + 1); i = np.digitize(t, e) - 1; have = [k for k in range(n) if (i == k).any()]; return (np.array(have) + .5) / n, np.array([np.median(y[i == k]) for k in have])
def folded(t, y, period, turns=3, n=24):
    """A star that repeats: every beat laid over the others, and the result shown a few times over."""
    p = (t / period) % 1; i = (p * n).astype(int) % n; m = np.array([np.median(y[i == k]) for k in range(n)]); m = np.roll(m, -int(m.argmin())); m = (np.roll(m, 1) + 2 * m + np.roll(m, -1)) / 4; m = np.concatenate([np.tile(m, turns), m[:1]]); return np.linspace(0, 1, len(m)), m
def years(points, a, b, span, secs, lo=None, hi=None):
    """A few measurements, days or years apart. points: (when, brightness)."""
    p = sorted(points); t = [(y - a) / (b - a) for y, _ in p]; return pack([0, *t, 1], [p[0][1], *[f for _, f in p], p[-1][1]], span, secs, list(zip(t, [f for _, f in p])), lo, hi)

def quarter():
    r = [x for x in rows('roman-lmc-15min-ir-variable', 'barycentric-F146.csv') if x['variable'] not in ('', 'nan')]; v = np.array([x['visit'] for x in r]); t = np.array([float(x['barycentric_mid_BJD_TDB']) for x in r]) - 2461354.4045; y = np.array([float(x['variable']) for x in r])
    for k in set(v): y[v == k] /= np.median(y[v == k])
    return pack(*folded(t * 1440, y, 15.17356), '45 minutes', 7)
def hour():
    r = rows('roman-j052226-692032-hour-long-brightening', 'lightcurve.csv'); t = np.array([float(x['mjd']) for x in r]); y = np.array([float(x['psf_flux_ratio']) for x in r]); mid = 61374.4639; return pack(*binned((t - mid) * 24, y, -4, 4, 72), '8 hours', 9)
def ember():
    f = {x['mode']: x for x in rows('roman-j052051-691151-pulsating-white-dwarf-candidate', 'pulsation_fits.csv') if x['photometry'] == 'catalogue PSF' and x['part'] == 'all'}; s = np.linspace(0, 3600, 400); y = sum(float(f[k]['amp']) * np.sin(2 * math.pi * (s / float(f[k]['P_s']) + float(f[k]['phase_cyc']))) for k in ('f1', 'f2')); return pack(s / 3600, y, 'an hour', 12)
def cover():
    r = [x for x in rows('roman-lmc-j052043-691331', 'lightcurve_J052043.53-691331.8.csv') if float(x['mjd_utc']) > 61373]; t = np.array([float(x['mjd_utc']) for x in r]); return pack(*binned(t, flux([x['f146_mag'] for x in r]), t.min(), t.max()), '21 hours', 10)
def giant():
    g = json.load(open(os.path.join(CODE, 'lmc-bar-four-massive-star-episodic-events', 'lightcurves_4.json')))['2MASS J05202362-6933268']['gaia']; t = np.array(g['mjd']); return pack((t - t.min()) / (t.max() - t.min()), flux(g['g']), '2014 to 2019', 9)
def flare():
    r = [x for x in rows('roman-commissioning-stellar-flare-candidates', 'lightcurves.csv') if x['name'] == 'lmc_wfi04_d1_21040' and x['psf_flux_residual'] and x['hours_from_fitted_peak']]; t = np.array([float(x['hours_from_fitted_peak']) for x in r]); return pack(*binned(t, np.array([float(x['psf_flux_residual']) for x in r]), -4, 9, 80), '13 hours', 9)
def dip():
    r = [x for n in range(1, 5) for x in rows('roman-lmc-wfi01-shallow-dips', f'curves{n}.csv') if x['label'] == '20404' and x['clean'] not in ('', 'nan')]; t = np.array([float(x['hours']) for x in r]); return pack(*binned(t, np.array([float(x['clean']) for x in r]), t.min(), t.max(), 64), '21 hours', 10)
def twice():
    r = [x for x in rows('roman-lmc-j052034-692621', 'lightcurve_J052034.44-692621.8.csv') if float(x['mjd_utc']) > 61373]; return pack(*folded(np.array([float(x['mjd_utc']) for x in r]) * 24, flux([x['f146_mag'] for x in r]), 1.3252), '4 hours', 7)

def burst():
    r = [x for x in rows('roman-j175132-fourteenfold-brightening', 'brightness.csv') if x['times_brighter']]; d = lambda s: int(s[8:10]) + (int(s[11:13]) + int(s[14:16]) / 60) / 24; p = sorted((d(x['date_utc']), float(x['times_brighter'])) for x in r); a, b = p[0][0] - .4, p[-1][0] + .4; t = [(q - a) / (b - a) for q, _ in p]; y = [f for _, f in p]; return pack([0, *t, 1], [y[0], *y, y[-1]], '12 days', 7, list(zip(t, y)))
def yearly(star): return [(float(x['year']) + .5, float(flux(float(x['median_mag'])))) for x in rows('vvv-roman-faded-giants-galactic-centre', 'vista_yearly.csv') if x['star'] == star and x['filter'] == 'Ks']
def gone(): return years([*yearly('13538264018360'), (2025.69, float(flux(16.9))), (2026.75, float(flux(17.7))), (2026.80, float(flux(18.1)))], 2010, 2027, '2010 to 2026', 9)
def eighteen():
    s = '13538264002560'; f = np.median([float(x['fade_0p4']) for x in rows('vvv-roman-faded-giants-galactic-centre', 'fades.csv') if x['star'] == s and x['filter'] == 'F213']); y = yearly(s); return years([*y, (2026.8, float(np.median([b for _, b in y]) * flux(f)))], 2010, 2027, '2010 to 2026', 9)
def rise(): return years([(15.5, 10 ** (-.4 * .74)), (29.7, 1), (38.4, 10 ** (.4 * .80)), (49.4, 10 ** (-.4 * .43))], 13, 52, '5 weeks', 8)               # days from 31 August 2026, against 29/30 September (its Evidence)
def seven(): return years([(13.2, .14), (13.99, .14), (38.1, 1), (42.3, .56)], 11, 45, '4 weeks', 8)                                                       # days from 31 August; brightness.csv
def back(): return years([(19.5, 2.4), (20.5, 2.4), (38, 1.41), (42.3, 1.3), (50, 1.18)], 18, 51.5, 'a month', 8, 1)                                            # days from 31 August; its Results. The foot of the line is how bright it was from 2010 to 2019
def quint():
    r = [x for x in rows('quintuplet-emission-line-star-faded', 'vista_points.csv') if x['band'] == 'Ks']; y = np.array([2000 + (float(x['mjd']) - 51544.5) / 365.25 for x in r]); f = flux([x['mag'] for x in r]); p = [(float(y[y.astype(int) == k].mean()), float(np.median(f[y.astype(int) == k]))) for k in sorted(set(y.astype(int)))]; return years([*p, (2024.62, float(flux(12.03))), (2026.72, float(flux(13.385))), (2026.77, float(flux(13.385)))], 2010, 2027.3, '2010 to 2026', 9)
def pair(): return years([(19.6, .15), (20.9, .14), (30.5, 10 ** (-.4 * 1.58)), (38, 10 ** (-.4 * 1.18)), (49.9, 10 ** (-.4 * 1.18))], 18, 51.5, 'a month', 8, 0, 1)      # days from 31 August; light_curves.csv, star 2. The top is how bright it was until 2024
def changed():
    x = [x for x in rows('webb-roman-25-changed-stars-galactic-centre', 'stars.csv') if x['star'] == 'J174651.38-283154.4'][0]; a, b = float(flux(x['webb_old'])), float(flux(x['webb_2026'])); return years([(2023.21, a), (2026.70, b), (2026.77, float(flux(x['roman_8oct'])))], 2023, 2027, '2023 to 2026', 7)
def thirteen():
    p = {}
    for x in rows('roman-j175114-290014-bulge-brightening-candidates', 'lead_points.csv'):
        if x['filt'] in ('F213', 'F184', 'F146'): p.setdefault(x['filt'], []).append((float(x['mjd']) - 61283.5, float(x['rel_flux'])))
    q = sorted(p['F213']); return years(q, q[0][0] - 1, q[-1][0] + 1, '5 weeks', 8)
def woke(): return years([(2010.3, 1), (2012, 1), (2013.5, 1), (2015.7, 1), (2026.77, 10 ** (.4 * 2.34))], 2010, 2027.4, '2010 to 2026', 9)                          # its Evidence: flat in 161 pictures, then this
def dimmed(): return years([(float(x['year']), float(flux(x['mag']))) for x in rows('roman-orion-j05345802-deep-dimming', 'photometry.csv') if x['band'] == 'J'] + [(2026.77, float(flux(16.92)))], 2000, 2027.6, '2000 to 2026', 9)
ALL = {f.__name__: f for f in (quarter, hour, ember, cover, giant, flare, dip, twice, burst, gone, eighteen, rise, seven, back, quint, pair, changed, thirteen, woke, dimmed)}
