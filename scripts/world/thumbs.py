"""The five round pictures of the strip of places: public/places.webp, side by side, 88 pixels each.

    python3 scripts/world/thumbs.py [ROMAN.png]

The Earth and the Moon are drawn from the tracker's own maps; the pad and deep space are cut out of the
pictures the app opens on. ROMAN is a square picture of the telescope (from the tracker, close to it);
without one the picture that is there now is kept.
"""
import sys, pathlib
import numpy as np
from PIL import Image

HERE = pathlib.Path(__file__).resolve().parents[2] / 'public'
N, BIG = 88, 352


def ball(path, lon, lat, sun, gain=1.0, rim=(0, 0, 0)):
    """A globe, seen from over (lon, lat), lit from `sun` (right, up, towards you)."""
    m = np.asarray(Image.open(path).convert('RGB')).astype(float) / 255
    y, x = np.mgrid[0:BIG, 0:BIG]
    x, y = (x + .5) / BIG * 2 - 1, 1 - (y + .5) / BIG * 2
    r2 = x * x + y * y
    z = np.sqrt(np.clip(1 - r2, 0, 1))
    a, o = np.radians(lat), np.radians(lon)
    # the point on the sphere: tipped by the latitude, turned by the longitude
    Y, Z = y * np.cos(a) + z * np.sin(a), z * np.cos(a) - y * np.sin(a)
    la, lo = np.arcsin(np.clip(Y, -1, 1)), np.arctan2(x, Z) + o
    H, W = m.shape[:2]
    c = m[np.clip(((.5 - la / np.pi) * H).astype(int), 0, H - 1), ((lo / (2 * np.pi) + .5) * W).astype(int) % W]
    s = np.array(sun) / np.linalg.norm(sun)
    light = np.clip((x * s[0] + y * s[1] + z * s[2]) * 1.35 + .12, .05, 1)[..., None]
    out = c * light * gain + np.array(rim) * ((1 - z) ** 3)[..., None] * light
    out[r2 > 1] = 0
    return Image.fromarray((np.clip(out, 0, 1) * 255).astype('uint8'))


def cut(path, x, y, side):
    im = Image.open(path).convert('RGB')
    return im.crop((int(x - side / 2), int(y - side / 2), int(x + side / 2), int(y + side / 2)))


now = HERE / 'places.webp'
roman = Image.open(sys.argv[1]).convert('RGB') if len(sys.argv) > 1 else Image.open(now).convert('RGB').crop((N * 3, 0, N * 4, N)) if now.exists() else Image.new('RGB', (N, N))
parts = [cut(HERE / 'starship-pad-phone.webp', 442, 190, 250), ball(HERE / 'textures/earth/thumb.webp', -72, 18, (-.5, .35, .8), 1.25, (.35, .55, 1)),
         ball(HERE / 'textures/moon/thumb.webp', 0, 0, (-.65, .25, .7), 1.25), roman, cut(HERE / 'voyage/orion/card.webp', 440, 420, 430)]
sheet = Image.new('RGB', (N * 5, N))
for i, p in enumerate(parts):
    sheet.paste(p.resize((N, N), Image.LANCZOS), (N * i, 0))
sheet.save(now, quality=88, method=6)
print(now, now.stat().st_size)
