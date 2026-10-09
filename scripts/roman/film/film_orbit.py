"""
film_orbit.py -- the trip out: Earth and Moon at true scale, the camera pulling
back from Earth to the whole Earth-Moon-L2 system.

Frame of reference: Sun-Earth rotating, 1 unit = 1,000 km, Earth at the origin,
+X away from the Sun (L2 at ~+1,500), +Z ecliptic north. Positions are JPL
Horizons (RST_merged for Roman, DE441 for the Moon and Sun), see fetch_traj.py.

Blender renders the bodies and the stars; orbit_overlay.py then draws Roman's
path, the Moon's orbit and the L2 marker over each frame from the camera data
this script writes to orbit_cams.json.

    blender -b --factory-startup --python film_orbit.py -- stills <t,...> [pct] [samples]
    blender -b --factory-startup --python film_orbit.py -- frames <from> <to> [pct] [samples]
"""
import bpy, sys, os, math, json, time
import numpy as np
from mathutils import Vector, Euler

FILM = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, FILM)
import film_look, film_rig
from film_rig import ease, ease_sine, lerp, aim

FPS, DUR = 30, 12.0
PUB = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "public", "textures"))
ROMAN = np.load(f"{FILM}/roman_rot.npy") / 1000.0       # 6-hourly samples, km -> units
MOON = np.load(f"{FILM}/moon_rot.npy") / 1000.0
DAY_END = 300.0


def sample(arr, day):
    i = day * 4.0
    i0 = int(max(0, min(len(arr) - 2, math.floor(i))))
    f = i - i0
    return arr[i0] * (1 - f) + arr[i0 + 1] * f


_R = np.linalg.norm(ROMAN, axis=1)


def day_at(t):
    """Mission day at film time t. On the way out Roman stays about half the camera's
    distance from Earth, so the path grows with the view; once the view is wide the
    clock runs on to show the loops around L2."""
    pos, tgt, _ = camera_at(t)
    want = 0.55 * pos.length
    out_end = int(32 * 4)                       # Roman reaches L2's distance around day 32
    matched = float(np.interp(want, _R[:out_end], np.arange(out_end) / 4.0))
    late = span_t(t, 6.0, DUR - 0.6)
    return lerp(matched, DAY_END, late) if late > 0 else matched


def span_t(t, a, b):
    x = max(0.0, min(1.0, (t - a) / (b - a)))
    return x * x * (3 - 2 * x)


def camera_at(t):
    """From 32,000 km off Earth's terminator, out along a log spiral to the whole system."""
    u = ease_sine(min(1.0, t / (DUR - 0.4)))
    T0, T1 = Vector((15.0, 5.0, 3.4)), Vector((760.0, 0.0, 30.0))
    P0 = Vector((-6.0, -30.0, 9.0))
    d0 = (P0 - T0).normalized()
    d1 = Vector((-0.30, -0.80, 0.52)).normalized()
    D0, D1 = (P0 - T0).length, 3150.0
    d = d0.slerp(d1, u)
    dist = math.exp(lerp(math.log(D0), math.log(D1), u))
    # the target leaves Earth on the same log clock, so the framing grows with the view
    k = (dist - D0) / (D1 - D0)
    tgt = T0.lerp(T1, k)
    return tgt + d * dist, tgt, lerp(30, 34, u)


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    film_look.build_world(stars=0.55)
    sun = bpy.data.objects.new("Sun", bpy.data.lights.new("Sun", "SUN"))
    sun.data.energy = 5.6
    sun.data.color = (1.0, 0.975, 0.94)
    sun.data.angle = math.radians(0.53)
    sc.collection.objects.link(sun)
    # light travels along +X: the Sun is far off at -X
    sun.rotation_euler = Vector((1, 0, 0)).to_track_quat('-Z', 'Y').to_euler()
    film_look.render_settings(samples=32)
    film_look.compositor()
    film_look.gpu()

    earth = film_rig.build_earth(6.371, sun)
    earth.rotation_euler = Euler((math.radians(23.4), 0, math.radians(110)))
    film_rig.update_sun(earth, sun)

    bpy.ops.mesh.primitive_uv_sphere_add(segments=128, ring_count=64, radius=1.737)
    moon = bpy.context.active_object
    moon.name = "Moon"
    bpy.ops.object.shade_smooth()
    m = bpy.data.materials.new("Moon"); m.use_nodes = True
    nt = m.node_tree; b = nt.nodes["Principled BSDF"]
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(f"{PUB}/moon/color.webp")
    nt.links.new(tex.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = 0.95
    moon.data.materials.append(m)

    cam = film_rig.make_camera()
    cam.data.clip_start, cam.data.clip_end = 0.5, 20000
    return sc, cam, moon


def main():
    a = sys.argv[sys.argv.index("--") + 1:]
    mode = a[0]
    sc, cam, moon = build()
    cams_path = f"{FILM}/orbit_cams.json"
    cams = json.load(open(cams_path)) if os.path.exists(cams_path) else {}

    def apply(t):
        pos, tgt, lens = camera_at(t)
        aim(cam, pos, tgt, lens, up=(0, 0, 1))
        day = day_at(t)
        moon.location = Vector(sample(MOON, day).tolist())
        moon.rotation_euler = Euler((0, 0, math.atan2(moon.location.y, moon.location.x) + math.pi))
        return day

    def record(key, day):
        mw = cam.matrix_world
        cams[key] = {"m": [list(r) for r in mw], "lens": cam.data.lens, "sensor": cam.data.sensor_width,
                     "w": sc.render.resolution_x, "h": sc.render.resolution_y, "day": day}

    if mode == "stills":
        times = [float(x) for x in a[1].split(",")]
        film_look.render_settings(pct=int(a[2]) if len(a) > 2 else 50, samples=int(a[3]) if len(a) > 3 else 24)
        for t in times:
            day = apply(t)
            sc.render.filepath = f"{FILM}/still_orbit_{t:05.2f}.png"
            bpy.ops.render.render(write_still=True)
            record(f"still_{t:05.2f}", day)
            print(f"[orbit] t={t:.2f} day={day:.1f}", flush=True)
    else:
        lo, hi = int(a[1]), min(int(a[2]), int(DUR * FPS))
        film_look.render_settings(pct=int(a[3]) if len(a) > 3 else 100, samples=int(a[4]) if len(a) > 4 else 48)
        out = f"{FILM}/frames/orbit_bg"
        os.makedirs(out, exist_ok=True)
        for f in range(lo, hi):
            day = apply(f / FPS)
            record(f"f{f:05d}", day)
            path = f"{out}/f{f:05d}.png"
            if os.path.exists(path):
                continue
            sc.render.filepath = path
            t0 = time.time(); bpy.ops.render.render(write_still=True)
            if f % 30 == 0:
                print(f"[orbit] {f}/{hi}: {time.time()-t0:.1f}s", flush=True)
        print("[orbit] DONE", flush=True)
    json.dump(cams, open(cams_path, "w"))


main()
