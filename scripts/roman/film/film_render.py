"""
film_render.py -- render the film's 3D shots from roman.blend.

    blender -b roman.blend --python film_render.py -- <shot> stills <t,t,...> [pct] [samples]
    blender -b roman.blend --python film_render.py -- <shot> frames <from> <to> [pct] [samples]

Frames land in frames/<shot>/f00000.png (existing frames are skipped, so a run resumes).
"""
import bpy, sys, os, math, time
from mathutils import Vector, Euler

FILM = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, FILM)
import film_look, film_rig
from film_rig import span, ease, ease_sine, lerp, vlerp, aim

FPS = 30
C = Vector((0, 0, 6.2))          # the observatory's middle


def orbit(center, radius, deg, z):
    a = math.radians(deg)
    return Vector((center.x + radius * math.cos(a), center.y + radius * math.sin(a), z))


# --------------------------------------------------------------------- shots --
# Each returns the frame's state for local time t (seconds).
def s_open(t):
    """Macro across the sunlit cells, rising and pulling back to the whole observatory."""
    u = ease_sine(t / 7.0)
    p0, t0 = Vector((-3.0, -4.4, 3.0)), Vector((-0.4, -2.25, 4.4))
    p1, t1 = Vector((-14.5, -24.0, 11.5)), Vector((0.0, -0.4, 6.3))
    arc = Vector((-2.2, 0.0, 1.4)) * math.sin(math.pi * u)
    return dict(cam=p0.lerp(p1, u) + arc, tgt=t0.lerp(t1, ease(t / 7.0)), lens=lerp(22, 32, u),
                dof=-1, fstop=lerp(2.0, 11, u), deploy=1, explode=0, sun=(68, 0, 14))


def s_deploy(t):
    """Just after separation: Earth below, the observatory unfolds, then falls away from us."""
    d = span(t, 0.6, 7.6)
    back = span(t, 7.4, 12.0)
    a = lerp(-12, -36, ease_sine(t / 12.0))
    near = orbit(C, 30.0, a, 7.6)
    far = orbit(C, 150.0, a - 6, 34.0)
    cam = near.lerp(far, back ** 1.5)
    edir = Vector((-0.92, 0.18, -0.36)).normalized()
    # aim at the observatory, swinging toward Earth as we pull back so its limb stays in frame
    to_c = (C + Vector((0, 0, lerp(-0.6, 0.6, d))) - cam).normalized()
    look = to_c.lerp(edir, 0.30 * back).normalized()
    return dict(cam=cam, tgt=cam + look * 30.0, lens=lerp(33, 42, back), dof=None,
                deploy=d, explode=0, sun=(70, 0, 0),
                earth=dict(dir=tuple(edir), dist_km=21000, spin=lerp(0, 0.002, t / 12.0)))


def sun_toward(d):
    """Sun rotation (degrees) for light travelling along direction d."""
    q = Vector(d).normalized().to_track_quat('-Z', 'Y')
    return tuple(math.degrees(x) for x in q.to_euler())


def s_hero(t):
    """At L2: a low sweep across the sun side, looking up at the observatory."""
    u = ease_sine(t / 7.0)
    cam = orbit(C, lerp(23.5, 20.5, u), lerp(-75, -18, u), lerp(2.0, 4.6, u))
    return dict(cam=cam, tgt=C + Vector((0, 0, -0.5)), lens=29, dof=None, deploy=1, explode=0,
                sun=(64, 0, -8), earth=dict(dir=(0.25, 0.96, 0.12), dist_km=1.5e6, spin=0.0))


def explode_frame(t, e):
    """Camera for the take-apart: the stack runs diagonally away from us, lit from our side."""
    u = ease_sine(t / 12.0)
    ctr = vlerp((0, 0, 6.2), (0, 0, 6.6), ease(e))
    ang = math.radians(lerp(40, 62, u))
    side = Vector((math.cos(ang), math.sin(ang), 0.0))
    dist = lerp(16, 31.0, ease(e))
    cam = ctr + side * dist + Vector((0, 0, lerp(-9.0, -12.0, ease(e))))
    up = (side * -0.55 + Vector((0, 0, 1))).normalized()
    up = up.lerp(side.cross(Vector((0, 0, 1))) * -1, 0.55).normalized()
    sun = sun_toward(-(side * 0.8) + Vector((0.3, 0.5, -0.6)))
    return dict(cam=cam, tgt=ctr, lens=30, up=tuple(up), dof=None, deploy=1, explode=e, sun=sun)


def s_explode(t):
    """Taken apart along the boresight."""
    return explode_frame(t, span(t, 0.4, 8.2))


def s_reassemble(t):
    """The same view, everything returning home."""
    return explode_frame(12.0 + t, 1 - span(t, 0.05, 4.4))


def s_beauty(t):
    """The last look: low on the sun side, pushing in as the light slides over the edge."""
    u = ease_sine(t / 8.0)
    cam = orbit(C, lerp(30, 22, u), lerp(-150, -128, u), lerp(1.0, 2.4, u))
    sun = (lerp(58, 66, u), 0, lerp(-36, -6, u))
    return dict(cam=cam, tgt=C + Vector((0, 0, lerp(0.4, 1.4, u))), lens=lerp(28, 32, u), dof=None,
                deploy=1, explode=0, sun=sun, earth=dict(dir=(0.35, 0.93, 0.05), dist_km=1.5e6, spin=0.0))


SHOTS = {"open": (s_open, 7.0), "deploy": (s_deploy, 12.0), "hero": (s_hero, 7.0),
         "explode": (s_explode, 12.0), "reassemble": (s_reassemble, 6.0), "beauty": (s_beauty, 8.0)}


# -------------------------------------------------------------------- apply --
class Film:
    def __init__(self):
        film_look.apply_look()
        self.rig = film_rig.Rig()
        self.cam = film_rig.make_camera()
        self.sun = bpy.data.objects["Sun"]
        self.earth = None

    def ensure_earth(self):
        if self.earth is None:
            self.earth = film_rig.build_earth(1.0, self.sun)
        return self.earth

    def apply(self, st):
        self.rig.deploy(st.get("deploy", 1))
        self.rig.explode(st.get("explode", 0))
        sx, sy, sz = st.get("sun", (68, 0, 14))
        self.sun.rotation_euler = Euler((math.radians(sx), math.radians(sy), math.radians(sz)))
        ed = st.get("earth")
        if ed:
            e = self.ensure_earth()
            # scaled 1:1000 (km -> m): the same angle on the sky, inside the clip range
            e.hide_render = False
            for ch in e.children: ch.hide_render = False
            k = 1.0 if ed["dist_km"] < 1e5 else 0.01
            dist, r = ed["dist_km"] * k, 6371.0 * k
            e.location = C + Vector(ed["dir"]).normalized() * dist
            e.scale = (r, r, r)
            e.rotation_euler = Euler((math.radians(23.4), 0, ed.get("spin", 0) + math.radians(-40)))
            self.cam.data.clip_end = dist + r * 2
            film_rig.update_sun(e, self.sun)
        elif self.earth is not None:
            self.earth.hide_render = True
            for ch in self.earth.children: ch.hide_render = True
        aim(self.cam, st["cam"], st["tgt"], st["lens"], up=st.get("up", (0, 0, 1)),
            dof=st.get("dof"), fstop=st.get("fstop", 2.8))
        if not ed:
            self.cam.data.clip_end = 400


def main():
    a = sys.argv[sys.argv.index("--") + 1:]
    shot, mode = a[0], a[1]
    fn, dur = SHOTS[shot]
    film = Film()
    sc = bpy.context.scene
    if mode == "stills":
        times = [float(x) for x in a[2].split(",")]
        pct = int(a[3]) if len(a) > 3 else 50
        samples = int(a[4]) if len(a) > 4 else 32
        film_look.render_settings(pct=pct, samples=samples)
        for t in times:
            film.apply(fn(t))
            sc.render.filepath = f"{FILM}/still_{shot}_{t:05.2f}.png"
            t0 = time.time(); bpy.ops.render.render(write_still=True)
            print(f"[film] {shot} t={t:.2f}: {time.time()-t0:.1f}s", flush=True)
    else:
        lo, hi = int(a[2]), min(int(a[3]), int(round(dur * FPS)))
        pct = int(a[4]) if len(a) > 4 else 100
        samples = int(a[5]) if len(a) > 5 else 64
        film_look.render_settings(pct=pct, samples=samples)
        out = f"{FILM}/frames/{shot}"
        os.makedirs(out, exist_ok=True)
        for f in range(lo, hi):
            path = f"{out}/f{f:05d}.png"
            if os.path.exists(path):
                continue
            film.apply(fn(f / FPS))
            sc.render.filepath = path
            t0 = time.time(); bpy.ops.render.render(write_still=True)
            print(f"[film] {shot} {f}/{hi}: {time.time()-t0:.1f}s", flush=True)
        print(f"[film] DONE {shot} {lo}-{hi}", flush=True)


main()
