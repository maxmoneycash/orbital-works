"""
film_rig.py -- what moves in the film: deployment, the take-apart, an Earth, cameras.

Everything is a pure function of the shot's state, set per frame before each
render, so any frame can be rendered alone and re-rendered identically.
"""
import bpy, math, os
from mathutils import Vector, Matrix

PUB = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "public", "textures"))


# ------------------------------------------------------------------ easing --
def clamp(x, a=0.0, b=1.0):
    return max(a, min(b, x))


def ease(x):
    """Cubic in-out."""
    x = clamp(x)
    return 4 * x ** 3 if x < 0.5 else 1 - (-2 * x + 2) ** 3 / 2


def ease_sine(x):
    return -(math.cos(math.pi * clamp(x)) - 1) / 2


def span(t, a, b):
    """0 before a, 1 after b, eased between."""
    return ease((t - a) / (b - a)) if b > a else float(t >= a)


def lerp(a, b, t):
    return a + (b - a) * t


def vlerp(a, b, t):
    return Vector(a).lerp(Vector(b), t)


# -------------------------------------------------------------- the model --
class Rig:
    # Take-apart: where each subsystem's pivot goes (metres, model frame), and when.
    # Order: the cover and barrel lift off the optics, the sun shields swing clear,
    # the bus and launch adapter drop away, then the optics themselves separate.
    EXPLODE = {
        "N.DeployableApertureCover":   ((0.0, 0.0, 10.5), (0.00, 0.40)),
        "N.OuterBarrelAssembly":       ((0.0, 0.0, 8.2),  (0.06, 0.48)),
        "N.SolarArraySunShield":       ((0.0, -3.6, 1.4), (0.12, 0.52)),
        "N.LowerInstrumentSunShade":   ((0.0, -3.0, -2.2), (0.16, 0.56)),
        "N.Comms":                     ((0.0, -1.6, -6.4), (0.24, 0.62)),
        "N.LaunchVehicleAdapter":      ((0.0, 0.0, -7.6), (0.26, 0.64)),
        "N.Bus":                       ((0.0, 0.0, -4.6), (0.30, 0.70)),
        "N.WideFieldInstrument":       ((-3.0, 0.8, -2.0), (0.40, 0.80)),
        "N.CoronagraphInstrument":     ((3.0, 0.8, -2.0), (0.42, 0.82)),
        "N.InstrumentCarrier":         ((0.0, 0.0, -2.4), (0.46, 0.84)),
        "N.OTA_Interfaces":            ((0.0, 0.0, -1.3), (0.50, 0.88)),
        "N.AftOpticsModule":           ((0.0, -0.6, -0.8), (0.52, 0.90)),
        "N.TertiaryCollimatorAssembly": ((0.0, 1.0, -0.8), (0.52, 0.90)),
        "N.SecondaryMirrorAssembly":   ((0.0, 0.0, 2.6),  (0.56, 0.94)),
        "N.ForwardStructureAssembly":  ((0.0, 0.0, 1.3),  (0.60, 0.98)),
    }

    def __init__(self):
        self.pivots = {n: bpy.data.objects[n] for n in self.EXPLODE if n in bpy.data.objects}
        self.base = {n: o.location.copy() for n, o in self.pivots.items()}
        self.deploy_parts = []
        for o in bpy.data.objects:
            ax = o.get("deploy_axis")
            if ax:
                i = "XYZ".index(ax)
                self.deploy_parts.append((o, i, o.rotation_euler[i], math.radians(float(o.get("stowed_deg", 0)))))
        self.dac = bpy.data.objects.get("N.DeployableApertureCover")
        self.dac_scale = self.dac.scale.copy() if self.dac else None

    def explode(self, e):
        """e: 0 assembled .. 1 fully apart; each part on its own stagger."""
        for n, o in self.pivots.items():
            off, (a, b) = self.EXPLODE[n]
            k = span(e, a, b)
            o.location = self.base[n] + Vector(off) * k

    def deploy(self, d):
        """d: 0 stowed for launch .. 1 deployed. Sun shield and LISS first, then
        the antenna boom, then the aperture cover unfurls."""
        for o, i, base, stowed in self.deploy_parts:
            name = o.name
            if name.startswith("SASS"):
                k = span(d, 0.00, 0.45)
            elif name.startswith("LISS"):
                k = span(d, 0.15, 0.55)
            else:  # HGA boom and everything on it
                k = span(d, 0.40, 0.75)
            r = list(o.rotation_euler)
            r[i] = base + stowed * (1 - k)
            o.rotation_euler = r
        if self.dac:
            k = span(d, 0.62, 1.0)
            s = self.dac_scale.copy()
            s.z *= lerp(0.10, 1.0, k)
            self.dac.scale = s


# ------------------------------------------------------------------- camera --
def make_camera(name="FilmCam"):
    cd = bpy.data.cameras.get(name) or bpy.data.cameras.new(name)
    cam = bpy.data.objects.get(name) or bpy.data.objects.new(name, cd)
    if cam.name not in bpy.context.scene.collection.objects:
        bpy.context.scene.collection.objects.link(cam)
    cd.sensor_width = 36.0
    cd.clip_start, cd.clip_end = 0.05, 60000
    bpy.context.scene.camera = cam
    return cam


def aim(cam, pos, tgt, lens, up=(0, 0, 1), roll=0.0, dof=None, fstop=2.8):
    pos, tgt, up = Vector(pos), Vector(tgt), Vector(up)
    f = (tgt - pos).normalized()
    r = f.cross(up)
    if r.length < 1e-6:
        r = f.cross(Vector((0, 1, 0)))
    r.normalize()
    u = r.cross(f)
    if roll:
        R = Matrix.Rotation(roll, 3, f)
        r, u = R @ r, R @ u
    M = Matrix((r, u, -f)).transposed().to_4x4()
    M.translation = pos
    cam.matrix_world = M
    cam.data.lens = lens
    cam.data.dof.use_dof = dof is not None
    if dof is not None:
        cam.data.dof.focus_distance = dof if dof > 0 else (tgt - pos).length
        cam.data.dof.aperture_fstop = fstop


# -------------------------------------------------------------------- Earth --
def build_earth(radius, sun_obj):
    """A textured Earth: day map, city lights on the night side, a cloud shell,
    and a thin atmosphere whose glow follows the lit limb. Returns the root
    empty; move/scale it to place the planet."""
    root = bpy.data.objects.new("EarthRoot", None)
    bpy.context.scene.collection.objects.link(root)

    def sphere(name, r, segs=256, rings=128):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=rings, radius=r)
        o = bpy.context.active_object
        o.name = name
        for c in list(o.users_collection):
            c.objects.unlink(o)
        bpy.context.scene.collection.objects.link(o)
        bpy.ops.object.shade_smooth()
        o.parent = root
        o.visible_shadow = False
        return o

    def img(path, cs="sRGB"):
        im = bpy.data.images.load(path, check_existing=True)
        im.colorspace_settings.name = cs
        return im

    # the sun's direction, written into every Earth material each frame
    def sun_input(nt):
        v = nt.nodes.new("ShaderNodeCombineXYZ")
        v.name = "SunDir"
        return v

    # ---- surface
    earth = sphere("Earth", radius)
    m = bpy.data.materials.new("EarthSurface"); m.use_nodes = True
    nt = m.node_tree; nt.nodes.clear(); N, L = nt.nodes, nt.links
    out = N.new("ShaderNodeOutputMaterial")
    b = N.new("ShaderNodeBsdfPrincipled")
    tc = N.new("ShaderNodeTexCoord")
    day = N.new("ShaderNodeTexImage"); day.image = img(f"{PUB}/earth/color.webp")
    night = N.new("ShaderNodeTexImage"); night.image = img(f"{PUB}/earth/night.webp")
    for t in (day, night):
        L.new(tc.outputs["UV"], t.inputs["Vector"])
    L.new(day.outputs["Color"], b.inputs["Base Color"])
    # oceans glossy, land matte: blue-dominant pixels are water
    sp = N.new("ShaderNodeSeparateColor"); L.new(day.outputs["Color"], sp.inputs["Color"])
    wet = N.new("ShaderNodeMath"); wet.operation = "SUBTRACT"
    L.new(sp.outputs["Blue"], wet.inputs[0]); L.new(sp.outputs["Red"], wet.inputs[1])
    rr = N.new("ShaderNodeMapRange"); L.new(wet.outputs[0], rr.inputs["Value"])
    rr.inputs["From Min"].default_value, rr.inputs["From Max"].default_value = 0.02, 0.12
    rr.inputs["To Min"].default_value, rr.inputs["To Max"].default_value = 0.85, 0.32
    L.new(rr.outputs["Result"], b.inputs["Roughness"])
    b.inputs["Specular IOR Level"].default_value = 0.6
    # city lights where the Sun has set
    geo = N.new("ShaderNodeNewGeometry")
    sd = sun_input(nt)
    dot = N.new("ShaderNodeVectorMath"); dot.operation = "DOT_PRODUCT"
    L.new(geo.outputs["Normal"], dot.inputs[0]); L.new(sd.outputs["Vector"], dot.inputs[1])
    dark = N.new("ShaderNodeMapRange"); L.new(dot.outputs["Value"], dark.inputs["Value"])
    dark.inputs["From Min"].default_value, dark.inputs["From Max"].default_value = 0.05, -0.15
    L.new(night.outputs["Color"], b.inputs["Emission Color"])
    em = N.new("ShaderNodeMath"); em.operation = "MULTIPLY"
    L.new(dark.outputs["Result"], em.inputs[0]); em.inputs[1].default_value = 2.2
    L.new(em.outputs[0], b.inputs["Emission Strength"])
    L.new(b.outputs["BSDF"], out.inputs["Surface"])
    earth.data.materials.append(m)

    # ---- clouds
    clouds = sphere("Clouds", radius * 1.006)
    m = bpy.data.materials.new("EarthClouds"); m.use_nodes = True
    nt = m.node_tree; nt.nodes.clear(); N, L = nt.nodes, nt.links
    out = N.new("ShaderNodeOutputMaterial")
    tc = N.new("ShaderNodeTexCoord")
    ct = N.new("ShaderNodeTexImage"); ct.image = img(f"{PUB}/earth/clouds.webp")
    L.new(tc.outputs["UV"], ct.inputs["Vector"])
    dif = N.new("ShaderNodeBsdfPrincipled")
    dif.inputs["Base Color"].default_value = (0.95, 0.96, 0.98, 1)
    dif.inputs["Roughness"].default_value = 0.95
    tr = N.new("ShaderNodeBsdfTransparent")
    mix = N.new("ShaderNodeMixShader")
    a = N.new("ShaderNodeSeparateColor"); L.new(ct.outputs["Color"], a.inputs["Color"])
    L.new(ct.outputs["Alpha"] if ct.image.alpha_mode != 'NONE' else a.outputs["Red"], mix.inputs["Fac"])
    L.new(tr.outputs["BSDF"], mix.inputs[1]); L.new(dif.outputs["BSDF"], mix.inputs[2])
    L.new(mix.outputs["Shader"], out.inputs["Surface"])
    try: m.surface_render_method = "BLENDED"
    except Exception: pass
    clouds.data.materials.append(m)

    # ---- atmosphere: a rim of blue on the lit side, a thread of it at the terminator
    atmo = sphere("Atmosphere", radius * 1.028, 192, 96)
    m = bpy.data.materials.new("EarthAtmosphere"); m.use_nodes = True
    nt = m.node_tree; nt.nodes.clear(); N, L = nt.nodes, nt.links
    out = N.new("ShaderNodeOutputMaterial")
    lw = N.new("ShaderNodeLayerWeight"); lw.inputs["Blend"].default_value = 0.35
    rim = N.new("ShaderNodeMath"); rim.operation = "POWER"
    L.new(lw.outputs["Facing"], rim.inputs[0]); rim.inputs[1].default_value = 3.2
    geo = N.new("ShaderNodeNewGeometry"); sd = sun_input(nt)
    dot = N.new("ShaderNodeVectorMath"); dot.operation = "DOT_PRODUCT"
    L.new(geo.outputs["Normal"], dot.inputs[0]); L.new(sd.outputs["Vector"], dot.inputs[1])
    lit = N.new("ShaderNodeMapRange"); L.new(dot.outputs["Value"], lit.inputs["Value"])
    lit.inputs["From Min"].default_value, lit.inputs["From Max"].default_value = -0.25, 0.35
    k = N.new("ShaderNodeMath"); k.operation = "MULTIPLY"
    L.new(rim.outputs[0], k.inputs[0]); L.new(lit.outputs["Result"], k.inputs[1])
    s = N.new("ShaderNodeMath"); s.operation = "MULTIPLY"; L.new(k.outputs[0], s.inputs[0]); s.inputs[1].default_value = 6.0
    emi = N.new("ShaderNodeEmission"); emi.inputs["Color"].default_value = (0.28, 0.55, 1.0, 1)
    L.new(s.outputs[0], emi.inputs["Strength"])
    tr = N.new("ShaderNodeBsdfTransparent")
    add = N.new("ShaderNodeAddShader")
    L.new(tr.outputs["BSDF"], add.inputs[0]); L.new(emi.outputs["Emission"], add.inputs[1])
    L.new(add.outputs["Shader"], out.inputs["Surface"])
    try:
        m.surface_render_method = "BLENDED"
        m.use_backface_culling = True
    except Exception:
        pass
    atmo.data.materials.append(m)
    atmo.visible_shadow = False

    root["mats"] = ["EarthSurface", "EarthAtmosphere"]
    update_sun(root, sun_obj)
    return root


def update_sun(root, sun_obj):
    d = (sun_obj.matrix_world.to_3x3() @ Vector((0, 0, 1))).normalized()  # towards the Sun
    for mn in root["mats"]:
        n = bpy.data.materials[mn].node_tree.nodes.get("SunDir")
        if n:
            n.inputs[0].default_value, n.inputs[1].default_value, n.inputs[2].default_value = d
