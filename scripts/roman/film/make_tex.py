"""Film textures, each tiling seamlessly, sized in metres so Blender maps them by object position.
solar_*: one tile = 0.96 m square = 12 x 8 cells of 8 x 12 cm (3,902 cells over six 2 x 3 m panels).
osr_*:   one tile = 0.48 m square = 12 x 12 second-surface mirror tiles of 4 cm.
twill_*: one tile = 0.04 m of 2x2 carbon twill."""
import numpy as np
from PIL import Image, ImageFilter
import os
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "tex")
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(7)

def save(a, name, mode="RGB"):
    Image.fromarray(np.clip(a * 255 + 0.5, 0, 255).astype(np.uint8), mode).save(f"{OUT}/{name}.png")

def normal_from_height(h, strength):
    gy, gx = np.gradient(h)
    n = np.dstack([-gx * strength, -gy * strength, np.ones_like(h)])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    return n * 0.5 + 0.5

# ---- solar cells -------------------------------------------------------------
S = 4096; cols, rows = 12, 8                      # 8 cm wide, 12 cm tall cells
cw, ch = S / cols, S / rows
y, x = np.mgrid[0:S, 0:S].astype(np.float32)
cx, cy = (x % cw), (y % ch)                       # position inside the cell, px
ci, cj = (x // cw).astype(int), (y // ch).astype(int)
gap = 0.0025 / 0.08 * cw                          # 2.5 mm of substrate between cells
inside = (cx > gap / 2) & (cx < cw - gap / 2) & (cy > gap / 2) & (cy < ch - gap / 2)
# cropped corners, as space cells are cut from round wafers
crop = 0.009 / 0.08 * cw
dx = np.minimum(cx - gap / 2, cw - gap / 2 - cx); dy = np.minimum(cy - gap / 2, ch - gap / 2 - cy)
inside &= (dx + dy) > crop
# per-cell tint: the cover glass and AR coating vary a little cell to cell
tint = rng.normal(0, 1, (rows, cols)).astype(np.float32)
t = tint[cj, ci]
base = np.zeros((S, S, 3), np.float32)
cell = np.stack([0.030 + 0.004 * t, 0.040 + 0.005 * t, 0.095 + 0.012 * t], -1)
# a faint diagonal sheen inside each cell
u = (cx / cw + cy / ch) * 0.5
cell *= (0.85 + 0.3 * u)[..., None]
substrate = np.array([0.20, 0.09, 0.045], np.float32)
base[:] = substrate
base[inside] = cell[inside]
# grid fingers every 2.2 mm, two busbars per cell, all silver
pitch = 0.0022 / 0.08 * cw
finger = inside & ((cy % pitch) < 1.2)
bus = inside & ((np.abs(cx - cw * 0.33) < 3) | (np.abs(cx - cw * 0.67) < 3))
silver = np.array([0.55, 0.56, 0.58], np.float32)
base[finger] = base[finger] * 0.55 + silver * 0.45
base[bus] = silver
# interconnect tabs crossing the gaps between cells, top and bottom
tab = (~inside) & ((np.abs(cx - cw * 0.33) < 5) | (np.abs(cx - cw * 0.67) < 5)) & ((cy < gap) | (cy > ch - gap))
base[tab] = silver * 1.1
save(base, "solar_color")
rough = np.where(inside, 0.06, 0.55).astype(np.float32)
rough[finger] = 0.25; rough[bus | tab] = 0.3
rough += rng.normal(0, 0.01, rough.shape).astype(np.float32)
metal = np.zeros_like(rough); metal[bus | tab] = 1.0; metal[finger] = 0.6
save(np.dstack([rough, metal, np.zeros_like(rough)]), "solar_rm")
h = inside.astype(np.float32) * 1.0
h = np.asarray(Image.fromarray((h * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(2)), np.float32) / 255
h += (bus | tab) * 0.4 + finger * 0.1
save(normal_from_height(h, 1.6), "solar_normal")

# ---- optical solar reflector tiles (radiators) --------------------------------
S = 2048; n = 12; w = S / n
y, x = np.mgrid[0:S, 0:S].astype(np.float32)
tx, ty = x % w, y % w
grout = (tx < 3) | (ty < 3)
ti, tj = (x // w).astype(int), (y // w).astype(int)
tilt = rng.normal(0, 1, (n, n, 2)).astype(np.float32) * 0.06   # each tile sits a hair off flat
nx, ny = tilt[tj, ti, 0], tilt[tj, ti, 1]
nrm = np.dstack([nx, ny, np.ones_like(nx)]); nrm /= np.linalg.norm(nrm, axis=2, keepdims=True)
nrm[grout] = [0, 0, 1]
save(nrm * 0.5 + 0.5, "osr_normal")
col = np.full((S, S, 3), 0.93, np.float32); col[grout] = 0.12
save(col, "osr_color")
r = np.full((S, S), 0.035, np.float32) + rng.normal(0, 1, (n, n))[tj, ti].astype(np.float32) * 0.01; r[grout] = 0.7
save(np.dstack([r, r, r]), "osr_rough")

# ---- carbon twill ----------------------------------------------------------------
S = 512; k = 8; w = S / k
y, x = np.mgrid[0:S, 0:S].astype(np.float32)
i, j = (x // w).astype(int), (y // w).astype(int)
warp = ((i + j) // 2) % 2 == 0                      # 2x2 twill diagonal
fx, fy = (x % w) / w, (y % w) / w
hw = np.where(warp, np.sin(np.pi * fy) ** 0.6, np.sin(np.pi * fx) ** 0.6)
save(normal_from_height(hw.astype(np.float32), 4.0), "twill_normal")
spec = np.where(warp, 0.55 + 0.45 * np.sin(np.pi * fy), 0.55 + 0.45 * np.sin(np.pi * fx)).astype(np.float32)
save(np.dstack([spec, spec, spec]), "twill_spec")
print("textures written")
