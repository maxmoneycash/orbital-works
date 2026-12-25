"""Roman's first pictures, read from STScI's zoomable copies at whatever size is wanted.

    python roman.py fetch PLACE SIDE OUT.png          the whole picture, about SIDE pixels on its long side
    python roman.py pictures OUTDIR [PLACE ...]        for the app: each picture small, and a close-up of each find

NASA and STScI let these be used freely with credit: NASA, STScI, Caltech/IPAC.
"""
import json, math, os, re, subprocess, sys, tempfile
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
HERE = os.path.dirname(os.path.abspath(__file__))
ID = {'carina': '01M8T3MQVVB82KNJ2RBHKEM0ND', 'orion': '01M8PTVR3M16AVNEX6S6D1HV45', 'abell': '01M8G3A09A2C9YBP30DJNDAQNK', 'fornax': '01M89HW1PJ88FH3T7X9EATNR95', 'lmc': '01M84PD57MCHYM3B4JF4878WPS', 'core': '01M8S7KHFSSGZG3Y26GBBRKDS8'}
AT = 'https://stsci-opo.org/STScI-{}/manifest'
curl = lambda *a, **k: subprocess.run(['curl', '-sSf', '--retry', '4', '-m', '300', *a], check=True, **k)
def info(place, seen={}):
    if place not in seen:
        s = curl(AT.format(ID[place]) + '.dzi', capture_output=True, text=True).stdout; n = lambda k: re.search(k + r'="(\w+)"', s)[1]
        seen[place] = int(n('Width')), int(n('Height')), n('Format'), int(n('TileSize')), int(n('Overlap'))
    return seen[place]
def fetch(place, side, box=None):
    """box: left, top, right, bottom as fractions of the picture; side: pixels across the whole picture's long side."""
    W, H, fmt, T, O = info(place); top = math.ceil(math.log2(max(W, H))); l = top
    while max(W, H) / 2 ** (top - l) > side: l -= 1
    l = min(top, l + 1) if max(W, H) / 2 ** (top - l) < side * 0.999 and l < top else l
    k = 2 ** (top - l); w, h = math.ceil(W / k), math.ceil(H / k)
    x0, y0, x1, y1 = [int(v) for v in ((max(0, box[0]) * w, max(0, box[1]) * h, min(1, box[2]) * w, min(1, box[3]) * h) if box else (0, 0, w, h))]
    out = Image.new('RGB', (x1 - x0, y1 - y0)); jobs = [(c, r) for c in range(x0 // T, (x1 - 1) // T + 1) for r in range(y0 // T, (y1 - 1) // T + 1)]
    with tempfile.TemporaryDirectory() as d:
        curl('-Z', '--parallel-max', '8', '-K', '-', input=''.join(f'url = "{AT.format(ID[place])}_files/{l}/{c}_{r}.{fmt}"\noutput = "{d}/{c}_{r}"\n' for c, r in jobs), text=True)
        for c, r in jobs:
            im = Image.open(f'{d}/{c}_{r}').convert('RGB'); ox, oy = O if c else 0, O if r else 0
            out.paste(im.crop((ox, oy, min(im.width, ox + T), min(im.height, oy + T))), (c * T - x0, r * T - y0))
    return out
def close(place, x, y, w, px=640):
    W, H, *_ = info(place); h = w * W / H; im = fetch(place, min(max(W, H), px / w * max(1, H / W)), (x - w / 2, y - h / 2, x + w / 2, y + h / 2)); im.thumbnail((px, px), Image.LANCZOS); return im
if __name__ == '__main__':
    if sys.argv[1] == 'fetch': im = fetch(sys.argv[2], int(sys.argv[3])); im.save(sys.argv[4]); print(sys.argv[2], im.size)
    else:
        P = json.load(open(f'{HERE}/places.json')); out = sys.argv[2]
        for p in sys.argv[3:] or [p for p in P if p in ID]:
            os.makedirs(f'{out}/{p}', exist_ok=True); im = fetch(p, 1800); im.thumbnail((1800, 1400), Image.LANCZOS); im.save(f'{out}/{p}/picture.webp', quality=80); names = []
            for f in P[p]['finds']: close(p, f['x'], f['y'], f['w']).save(f"{out}/{p}/{f['id']}.webp", quality=84); names.append(f['id'])
            print(p, im.size, names, {n: os.path.getsize(f'{out}/{p}/{n}.webp') // 1024 for n in ['picture', *names]})
