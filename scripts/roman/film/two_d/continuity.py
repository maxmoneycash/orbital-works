"""continuity.py <seq>: mean |frame[i] - frame[i-1]| at quarter size, and the frames whose
change jumps well above their neighbours' (a pop or a cut where there should be motion)."""
import glob, sys
import numpy as np
from PIL import Image
import os
d = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "frames", f"2d_{sys.argv[1]}")
files = sorted(glob.glob(f"{d}/f*.png"))
prev, diffs = None, []
for f in files:
    a = np.asarray(Image.open(f).convert("L").resize((480, 270)), np.float32)
    if prev is not None:
        diffs.append(float(np.abs(a - prev).mean()))
    prev = a
diffs = np.array(diffs)
med = np.median(diffs)
print(f"{len(files)} frames; median change {med:.3f}, max {diffs.max():.3f} at {int(diffs.argmax()) + 1}")
for i in range(len(diffs)):
    lo, hi = max(0, i - 3), min(len(diffs), i + 4)
    nb = np.median(np.delete(diffs[lo:hi], i - lo))
    if diffs[i] > max(3 * nb, nb + 0.6):
        print(f"  spike at frame {i + 1} ({(i + 1) / 30:.2f}s): {diffs[i]:.3f} vs neighbours {nb:.3f}")
