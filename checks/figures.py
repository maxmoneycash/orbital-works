"""The seven figures of checks/README.md, out of what check.py has just worked out."""
import os, tempfile
import numpy as np
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib import font_manager

HERE = os.path.dirname(os.path.abspath(__file__)); BLUE, ORANGE, AQUA, INK, SOFT, HAIR = '#338ced', '#e76624', '#00a888', '#efefef', '#9c9c9c', '#2a2a2a'
def face():
    """Geist, the site's own, in two weights. Without fonttools and brotli: whatever there is."""
    try:
        from fontTools.ttLib import TTFont; from fontTools.varLib.instancer import instantiateVariableFont; d = tempfile.mkdtemp()
        for w in (400, 500):
            f = instantiateVariableFont(TTFont(os.path.join(HERE, '..', 'public', 'fonts', 'geist-var-latin.woff2')), {'wght': w}); f.flavor = None; p = os.path.join(d, f'{w}.ttf')
            for n in f['name'].names:
                if n.nameID in (1, 16): n.string = 'Geist'
            f['OS/2'].usWeightClass = w; f.save(p); font_manager.fontManager.addfont(p)
        return 'Geist'
    except Exception as e: print('Geist not used:', e); return 'DejaVu Sans'
def start(*shape, w=7.2, h=3.0, **k):
    fig, ax = plt.subplots(*shape, figsize=(w, h), squeeze=False, **k); fig.patch.set_facecolor('#000')
    for a in ax.ravel():
        a.set_facecolor('#000'); [a.spines[s].set_visible(False) for s in ('top', 'right', 'left')]; a.spines['bottom'].set_color(HAIR); a.tick_params(colors=SOFT, length=0, labelsize=8.5, pad=5); a.grid(axis='y', color=HAIR, lw=.6); a.set_axisbelow(True)
    return fig, ax
def name(a, x='', y=''):
    a.set_xlabel(x, color=SOFT, fontsize=8.5, labelpad=6)
    if y: a.set_title(y, color=SOFT, fontsize=8.5, loc='left', pad=9)
def key(a, items, x=1.0, y=1.045):
    h = [plt.Line2D([], [], marker='o' if s == 'o' else None, ls='' if s == 'o' else s, color=c, ms=6, lw=2) for c, _, s in items]; l = a.legend(h, [t for _, t, _ in items], loc='lower right', bbox_to_anchor=(x, y - .02), ncol=len(items), frameon=False, fontsize=8.5, handletextpad=.45, columnspacing=1.5, borderpad=0, handlelength=1.4); [t.set_color(INK) for t in l.get_texts()]
def dots(a, x, y, c, s=16, **k): a.scatter(x, y, s=s, c=c, linewidths=k.pop('ring', .8), edgecolors='#000', zorder=k.pop('z', 3), **k)
def say(a, x, y, t, c=INK, **k): a.annotate(t, (x, y), color=c, fontsize=k.pop('size', 8.5), ha=k.pop('ha', 'center'), va=k.pop('va', 'bottom'), xytext=k.pop('off', (0, 6)), textcoords='offset points', zorder=9, **k)
def save(fig, n): fig.savefig(os.path.join(HERE, f'{n}.webp'), dpi=200, facecolor='#000', bbox_inches='tight', pad_inches=.18, pil_kwargs=dict(quality=92, method=6)); plt.close(fig)

def draw(F, O):
    plt.rcParams['font.family'] = face(); light = lambda m: 100 * 10 ** (.4 * np.asarray(m))
    # 1
    d, o = F['twice'], O['twice']; P = o['period_h'] * 60; fig, ax = start(1, 1); a = ax[0, 0]; dots(a, d['ph'] * P, light(d['y']), BLUE, 7, ring=0, alpha=.45); i = np.argsort(d['x']); a.plot(np.r_[d['x'][i], 1] * P, light(np.r_[d['m'][i], d['m'][i][0]]), color=INK, lw=2, zorder=4); dots(a, d['ph2'] * P, light(d['y2']), ORANGE, 30, z=5); a.set_xlim(0, P); name(a, 'minutes into the beat', 'brightness, % of its usual'); key(a, [(BLUE, 'November 17 and 29', 'o'), (ORANGE, 'three weeks earlier, on the same clock', 'o')]); save(fig, 'twice')
    # 2
    d, o = F['quarter'], O['quarter']; P = o['period_min']; fig, ax = start(1, 2, gridspec_kw=dict(width_ratios=[1.75, 1], wspace=.2)); a, b = ax[0]
    for ks, c, s, z in (((3,), BLUE, 7, 2), ((2,), AQUA, 13, 3), ((0, 1), ORANGE, 24, 4)):
        for k in ks: [dots(a, (d['p'][k] + r) * P, d['n'][k], c, s, ring=.5 if s > 10 else 0, z=z, alpha=.55 if s < 10 else 1) for r in (0, 1)]
    a.set_xlim(0, 2 * P); a.set_ylim(.4, 2.2); name(a, 'minutes', 'brightness'); key(a, [(ORANGE, 'Nov 9', 'o'), (AQUA, 'Nov 17', 'o'), (BLUE, 'Nov 29', 'o')])
    MU = dict(F062=.62, F087=.87, F106=1.06, F129=1.29, F146=1.46, F158=1.58, F184=1.84, F213=2.13); x = [MU[c[0]] for c in d['colours']]; y = [c[1] for c in d['colours']]; e = [c[2] for c in d['colours']]; b.errorbar(x, y, e, fmt='none', ecolor=BLUE, elinewidth=1.5, zorder=2); dots(b, x, y, BLUE, 42); b.set_ylim(0, 60); b.set_xlim(.4, 2.35); say(b, .62, 2, 'nothing in visible light', off=(9, 0), ha='left', va='center'); name(b, 'colour, microns', 'how far it swings, %'); save(fig, 'quarter')
    # 3
    d, o = F['ember'], O['ember']; fig, ax = start(2, 1, h=3.9, sharex=True, gridspec_kw=dict(hspace=.42))
    for a, y, t, m in ((ax[0, 0], d['a'], 'strength of each beat, as measured', (0, 1)), (ax[1, 0], d['b'], 'with those two taken out', (2, 3))):
        a.plot(d['s'], y, color=BLUE, lw=1.6, solid_joinstyle='round'); name(a, '', t); a.set_xlim(265, 560); a.set_ylim(0, 72 if m[0] == 0 else 33)
        for k in m: f = d['at'][k]; say(a, f, y[np.abs(d['s'] - f).argmin()], f'{f:.0f} seconds', off=(0, 5))
    a.axhline(d['top'], color=SOFT, lw=1.2, dashes=(5, 3.5)); say(a, 558, d['top'], 'the most that chance made in 3,000 tries', SOFT, ha='right', off=(0, 4)); a.set_xlabel('seconds from one beat to the next', color=SOFT, fontsize=8.5, labelpad=6); save(fig, 'ember')
    # 4
    d, o = F['flare'], O['flare']; fig, ax = start(1, 2, gridspec_kw=dict(width_ratios=[1.9, 1], wspace=.18)); a, b = ax[0]; dots(a, d['h'], d['y'], BLUE, 9, ring=0, alpha=.6); a.plot(d['h'], d['m'], color=INK, lw=1.8, zorder=4); a.set_xlim(-5, 12); name(a, 'hours', 'how much brighter, %'); s = d['size']; x = np.arange(len(s)) + 1; b.errorbar(x, [q[2] for q in s], [q[3] for q in s], fmt='none', ecolor=BLUE, elinewidth=1.5); dots(b, x, [q[2] for q in s], BLUE, 34); b.axhline(1, color=SOFT, lw=1.2, dashes=(5, 3.5), zorder=1); b.set_ylim(0, 1.5); b.set_xticks([1, 7, 14]); name(b, '14 places on the camera', 'size of the flare at each'); save(fig, 'flare')
    # 5
    d, o = F['shadow'], O['shadow']; fig, ax = start(2, 1, h=3.7, sharex=True, gridspec_kw=dict(height_ratios=[3.2, 1], hspace=.42)); a, b = ax[:, 0]; dots(a, d['h'], d['y'], BLUE, 6, ring=0, alpha=.3); a.plot(d['x'], d['m'], color=INK, lw=1.8, zorder=3); dots(a, d['bh'], d['by'], BLUE, 34, z=4); a.set_ylim(97, 101.6); a.set_xlim(0, 21.3); a.set_xticks([0, 5, 10, 15, 20]); name(a, '', 'brightness, % of its usual')
    lo, hi = d['bunch']; near = (d['t'] >= lo - 1e-6) & (d['t'] <= hi); b.grid(False); b.set_yticks([]); b.set_ylim(0, 1); b.vlines(d['t'][~near], .15, .75, color=BLUE, lw=2); b.vlines(d['t'][near], .15, .75, color=ORANGE, lw=2); i = np.abs(d['t'] - d['mine']).argmin(); b.vlines(d['t'][i], .05, .85, color=INK, lw=2.5); say(b, d['t'][i], .85, 'this star', off=(0, 1)); say(b, (lo + hi) / 2, .75, f"{o['bunching']['most_in_81_minutes']} within 81 minutes", off=(0, 3)); name(b, 'hours', 'when each dip on the list of 22 stars came'); save(fig, 'shadow')
    # 6
    d = F['giant']; r = d['res']['against 2014 and 2015']; fig, ax = start(1, 2, gridspec_kw=dict(width_ratios=[1.45, 1], wspace=.2)); a, b = ax[0]; g0 = d['g'][d['t'] < 2016].mean(); w0 = d['w1'][d['tn'] < 2015.9].mean(); i = np.argsort(d['t']); j = np.argsort(d['tn']); a.plot(d['t'][i], d['g'][i] - g0, color=BLUE, lw=2); dots(a, d['t'], d['g'] - g0, BLUE, 16); a.plot(d['tn'][j], d['w1'][j] - w0, color=ORANGE, lw=2); dots(a, d['tn'], d['w1'] - w0, ORANGE, 26, z=5); a.invert_yaxis(); a.set_xlim(2014.2, 2020); a.set_xticks([2015, 2017, 2019]); name(a, '', 'magnitudes lost since 2015'); a.legend([plt.Line2D([], [], color=c, lw=2) for c in (BLUE, ORANGE)], ['visible light', 'infrared'], loc='upper right', frameon=False, fontsize=8.5, labelcolor=INK, handlelength=1.4, borderaxespad=0)
    MU = dict(bp=.51, g=.62, rp=.78, w1=3.4, w2=4.6); x = [MU[k] for k in d['dust']]; y = [r['lost_mag'][k] for k in d['dust']]; k = list(d['dust'].values()); b.plot(x[:4], [r['dust_alone']['green_mag'] * q for q in k[:4]], color=SOFT, lw=1.5, dashes=(5, 3.5)); q = r['dust_and_an_equal_loss']; b.plot(x[:4], [q['green_mag'] * z + q['equal_mag'] for z in k[:4]], color=INK, lw=1.8); dots(b, x, y, BLUE, 46, z=5); b.set_xscale('log'); b.set_xticks([.5, 1, 2, 4.6]); b.set_xticklabels(['0.5', '1', '2', '4.6']); b.minorticks_off(); b.set_ylim(1.0, -.17); b.set_yticks([0, .2, .4, .6, .8, 1]); b.set_xlim(.45, 5.4); say(b, 4.6, y[-1], 'warm dust glowing?', SOFT, off=(7, 7), ha='right'); say(b, 1.5, .28, 'dust alone', SOFT, off=(-14, 4), ha='right'); say(b, 1.2, .62, 'dust, and the star\nfading in every colour', off=(6, -8), va='top', ha='left'); name(b, 'colour, microns', 'lost by 2017, colour by colour'); save(fig, 'giant')
    # 7
    d, o = F['ruler'], O['ruler']; fig, ax = start(1, 1); a = ax[0, 0]; dots(a, d['p'], d['k'], BLUE, 26, alpha=.85); x = np.geomspace(.36, .86, 50); real = -.848 - 2.320 * np.log10(x) - .249 + .03; a.plot(x, real + d['md'], color=INK, lw=2, zorder=5); a.plot(x, real + 18.477, color=SOFT, lw=1.5, dashes=(5, 3.5), zorder=4); a.invert_yaxis(); a.set_xscale('log'); a.set_xlim(.355, .87); a.set_xticks([.4, .5, .6, .7, .8]); a.set_xticklabels(['0.4', '0.5', '0.6', '0.7', '0.8']); a.minorticks_off(); say(a, .855, 18.52, f"their beats put them {o['distance_kpc'] * 3261.56 / 1000:.0f},000 light-years away", ha='right', off=(0, 0)); say(a, .70, -.848 - 2.320 * np.log10(.70) - .249 + .03 + 18.477, 'the accepted 162,000', SOFT, off=(-8, 7), ha='right'); name(a, 'days from one beat to the next', 'brightness in the infrared, magnitudes'); save(fig, 'ruler')
