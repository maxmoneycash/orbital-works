"""The ground under the way down: photographs laid over the globe and the Moon where the app zooms in on them.

    python3 scripts/world/ground.py WORK      (WORK: a folder to keep what is fetched; needs the network once)

public/world/coast-{far,mid,near}.webp   the coast of Texas round the launch pad, 18, 4 and 0.8 degrees across
public/world/pole.webp                   the Moon's south pole, 548 km across, polar stereographic
and a .lite.webp of each at half the size, for phones.

The coast is NASA's Blue Marble and the Landsat mosaic (WELD), by way of NASA's Global Imagery Browse Services; the
pole is the Lunar Reconnaissance Orbiter's wide-angle mosaic (NASA/GSFC/Arizona State University), by way of Moon
Trek. All free to use. The mosaic of the coast has holes where there were clouds over the sea, so the sea is drawn:
turquoise where it is shallow, dark further out. The land is as it was photographed.
"""
import concurrent.futures as cf, io, pathlib, sys, urllib.request
import numpy as np
from PIL import Image
from scipy import ndimage as nd

OUT = pathlib.Path(__file__).resolve().parents[2] / 'public/world'
WORK = pathlib.Path(sys.argv[1]); WORK.mkdir(parents=True, exist_ok=True); OUT.mkdir(parents=True, exist_ok=True)
LAT, LON, N = 25.9968, -97.1566, 2048
KM = 111.2 * np.cos(np.radians(LAT))   # one degree of longitude there
GIBS = 'https://wvs.earthdata.nasa.gov/api/v1/snapshot?REQUEST=GetSnapshot&CRS=EPSG:4326&FORMAT=image/jpeg'
WELD = 'Landsat_WELD_CorrectedReflectance_TrueColor_Global_Annual'
TREK = 'https://trek.nasa.gov/tiles/Moon/SP/LRO_WAC_Mosaic_SPole60_100m_v02/1.0.0/default/default028mm'


def get(url):
    for k in range(4):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'}), timeout=60).read()
        except Exception as e:
            why = e
    raise SystemExit(f'{url}: {why}')


def coast(name, layer, time, half):
    f = WORK / f'{name}.jpg'
    if not f.exists():
        f.write_bytes(get(f'{GIBS}&LAYERS={layer}&TIME={time}&BBOX={LAT - half},{LON - half},{LAT + half},{LON + half}&WIDTH={N}&HEIGHT={N}'))
    return np.asarray(Image.open(f).convert('RGB')).astype(np.float32)


def pole(name, level, k):
    """k tiles each way from the pole."""
    f = WORK / f'{name}.png'
    if not f.exists():
        c, im = 2 ** (level - 1), Image.new('L', (k * 512, k * 512))
        with cf.ThreadPoolExecutor(16) as ex:
            for (r, q), b in ex.map(lambda rq: (rq, get(f'{TREK}/{level}/{rq[0]}/{rq[1]}.png')), [(r, q) for r in range(c - k, c + k) for q in range(c - k, c + k)]):
                im.paste(Image.open(io.BytesIO(b)).convert('L'), ((q - c + k) * 256, (r - c + k) * 256))
        im.save(f)
    return np.asarray(Image.open(f)).astype(np.float32)


def joined(a, w=90):
    """The mosaic is of four quarters, each photographed in a light of its own, which meet in a cross at the pole. Along the
    joins the brighter side goes down softly to what the darker one has there, as at the edge of a shadow: no straight line is
    left, and nothing is put in."""
    for _ in range(2):
        n, x = a.shape[1] // 2, np.arange(w); t = np.clip(1 - (x + .5) / w, 0, 1); t = t * t * (3 - 2 * t)
        left, right = a[:, n - 1 - x], a[:, n + x]                      # (each from the join outwards)
        near = [nd.gaussian_filter1d(q[:, :14].mean(1), 5) + 3 for q in (left, right)]; low = np.minimum(*near)
        a = a.copy()
        a[:, n - 1 - x] = left * (1 + (low / near[0] - 1)[:, None] * t); a[:, n + x] = right * (1 + (low / near[1] - 1)[:, None] * t)
        a = a.T
    return a


def sea(a, km):
    """The open sea of the Landsat mosaic drawn afresh. `km`: how wide the picture is."""
    s = nd.gaussian_filter(a, (1.2, 1.2, 0))
    wet = (s[..., 2] > s[..., 0] + 7) | (s.max(-1) < 46)
    # what the mosaic has nothing for, out at the edge, and the streaks beside it
    edge = nd.binary_dilation(nd.binary_opening(s.max(-1) < 3, iterations=6), iterations=26)
    wet = nd.binary_closing(wet | edge, iterations=5)
    # sand and soil stay, however narrow: the barrier island is a hundred metres across in places
    dry = (s[..., 0] > s[..., 2] + 3) & (s.max(-1) > 44) & ~edge
    lab, n = nd.label(dry, np.ones((3, 3)))
    dry = np.isin(lab, np.flatnonzero(np.bincount(lab.ravel()) > 60)) & (lab > 0)
    wet &= ~dry
    lab, n = nd.label(wet)
    big = np.zeros(n + 1, bool)
    big[np.unique(lab[:, -40:-20])] = True   # (what reaches the right-hand side; the last pixels are lost to the closing)
    big[0] = False
    gulf = big[lab]
    gulf[:, -24:], gulf[:12], gulf[-12:] = gulf[:, -25:-24], gulf[12:13], gulf[-13:-12]
    # what is left of a cloud out at sea is not an island
    lab, n = nd.label(~gulf)
    main = np.bincount(lab.ravel())[1:].argmax() + 1
    off = nd.minimum(nd.distance_transform_edt(lab != main), lab, np.arange(1, n + 1)) * km / N
    gulf |= np.isin(lab, np.flatnonzero(off > 1.5) + 1)
    f = nd.gaussian_filter(nd.distance_transform_edt(gulf) * km / N, 5 * N / 2048)
    keys = np.array([0, 1.2, 5, 16, 60, 200.0])
    cols = np.array([[92, 128, 118], [54, 108, 112], [24, 76, 92], [12, 48, 76], [8, 30, 62], [7, 24, 54.0]])
    w = np.stack([np.interp(f, keys, cols[:, i]) for i in range(3)], -1)
    rng = np.random.default_rng(4)
    for sd, k in ((90, 5.0), (24, 2.2)):
        m = nd.gaussian_filter(rng.standard_normal((N, N)), sd * N / 2048)
        w *= 1 + (m / m.std())[..., None] * k / 100
    m = nd.gaussian_filter(gulf.astype(np.float32), 1.1)[..., None]
    return a * (1 - m) + w * m


def deep(a):
    """The Blue Marble's sea is whole, but black: drawn over in the colours of the closer pictures. Only what is certainly sea."""
    s = nd.gaussian_filter(a, (1.2, 1.2, 0))
    wet = nd.binary_opening((s[..., 0] < 20) & (s[..., 2] >= s[..., 1] - 2), iterations=2)
    lab, _ = nd.label(wet)
    wet = np.isin(lab, [k for k in (lab[1100, 1200], lab[-4, 4]) if k])
    f = nd.gaussian_filter(nd.distance_transform_edt(wet) * 18 * KM / N, 4)
    w = np.stack([np.interp(f, [0, 5, 25, 90], c) for c in ([24, 14, 9, 8], [70, 52, 32, 27], [84, 76, 62, 56])], -1)
    m = nd.gaussian_filter(wet.astype(np.float32), 1.2)[..., None] * .92
    return a * (1 - m) + w * m


def save(a, name, q=80):
    im = Image.fromarray(np.clip(a, 0, 255).astype('uint8'))
    for suffix, n, k in (('', N, q), ('.lite', N // 2, q - 6)):
        f = OUT / f'{name}{suffix}.webp'
        im.resize((n, n), Image.LANCZOS).save(f, quality=k, method=6)
        print(f.name, f.stat().st_size // 1024, 'KB')


far, mid, near = coast('far', 'BlueMarble_NextGeneration', '2004-08-01', 9), coast('mid', WELD, '2000-12-01', 2), coast('near', WELD, '2000-12-01', .4)
save(deep(far * np.array([1.12, 1.06, 1.0]) + 3), 'coast-far')
save(sea(mid, 4 * KM), 'coast-mid')
save(sea(near, .8 * KM), 'coast-near')
save(joined(pole('pole', 5, 4)), 'pole', 76)   # (the finest the service has: 268 m a pixel)
