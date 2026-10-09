"""sheet.py <seq> [step]: contact sheet of every step-th rendered frame (plus the last)."""
import glob, os, sys
from PIL import Image, ImageDraw
FILM = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
seq, step = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 30
files = sorted(glob.glob(f"{FILM}/frames/2d_{seq}/f*.png"))
pick = files[::step] + ([files[-1]] if (len(files) - 1) % step else [])
cols, tw, th = 4, 480, 270
rows = (len(pick) + cols - 1) // cols
sheet = Image.new("RGB", (cols * tw, rows * th), (40, 40, 40))
g = ImageDraw.Draw(sheet)
for k, f in enumerate(pick):
    i = int(os.path.basename(f)[1:6])
    sheet.paste(Image.open(f).resize((tw, th), Image.LANCZOS), ((k % cols) * tw, (k // cols) * th))
    g.text(((k % cols) * tw + 6, (k // cols) * th + 4), f"{i} ({i/30:.1f}s)", fill=(255, 80, 80))
out = f"{FILM}/two_d/sheets/{seq}_final.png"
sheet.save(out); print(out, len(files), "frames")
