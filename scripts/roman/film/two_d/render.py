"""render.py <seq> [--sheet STEP] [--frames A:B] [--jobs 4]
Renders FILM/frames/2d_<seq>/fNNNNN.png, or a contact sheet of every STEP-th frame."""
import argparse, importlib, os, sys, time
from multiprocessing import Pool
from PIL import Image, ImageDraw
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lib

def _one(args):
    name, i, out = args
    m = importlib.import_module(f"seq_{name}")
    t = i / lib.FPS
    base, glow, fade = m.frame(t)
    img = lib.composite(lib.doc(base), lib.doc(glow) if glow else None, fade, seed=i)
    img.save(out, compress_level=1)
    return i

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("seq"); ap.add_argument("--sheet", type=int); ap.add_argument("--frames")
    ap.add_argument("--jobs", type=int, default=4); ap.add_argument("--at")
    a = ap.parse_args()
    m = importlib.import_module(f"seq_{a.seq}")
    n = m.N
    if a.sheet or a.at:
        d = os.path.join(lib.FILM, "two_d", "sheets", a.seq); os.makedirs(d, exist_ok=True)
        idx = [int(x) for x in a.at.split(",")] if a.at else list(range(0, n, a.sheet)) + [n - 1]
    else:
        d = os.path.join(lib.FILM, "frames", f"2d_{a.seq}"); os.makedirs(d, exist_ok=True)
        lo, hi = (map(int, a.frames.split(":")) if a.frames else (0, n))
        idx = list(range(lo, hi))
    jobs = [(a.seq, i, os.path.join(d, f"f{i:05d}.png")) for i in idx]
    t0 = time.time()
    with Pool(a.jobs) as p:
        for k, _ in enumerate(p.imap_unordered(_one, jobs)):
            if k % 30 == 0:
                print(f"{k}/{len(jobs)} {time.time()-t0:.0f}s", flush=True)
    print(f"done {len(jobs)} frames in {time.time()-t0:.0f}s")
    if a.sheet or a.at:
        cols = 4; tw, th = 480, 270
        rows = (len(idx) + cols - 1) // cols
        sheet = Image.new("RGB", (cols * tw, rows * th), (40, 40, 40))
        g = ImageDraw.Draw(sheet)
        for k, i in enumerate(idx):
            im = Image.open(os.path.join(d, f"f{i:05d}.png")).resize((tw, th), Image.LANCZOS)
            sheet.paste(im, ((k % cols) * tw, (k // cols) * th))
            g.text(((k % cols) * tw + 6, (k // cols) * th + 4), f"{i} ({i/30:.1f}s)", fill=(255, 80, 80))
        sp = os.path.join(lib.FILM, "two_d", "sheets", f"{a.seq}_sheet.png")
        sheet.save(sp); print(sp)

if __name__ == "__main__":
    main()
