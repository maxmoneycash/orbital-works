"""
film_look.py -- the film's realism pass over roman.blend (roman_build + roman_materials).

Every material is rebuilt from scratch for EEVEE (ray traced) at film resolution:
  * MLI: faceted crinkle -- each Voronoi cell is a flat facet tipped at random,
    with its own roughness -- in two octaves, plus quilting seams, so the Sun
    breaks into glints the way real blanketing does.
  * Solar array: 3,902-cell texture (make_tex.py) on the sun face only; the
    back of each panel is white composite.
  * Radiators: second-surface mirror tiles, each tile a hair off flat.
  * Composite: carbon twill; white paint with mottled roughness.
Textures are mapped by object position in metres, so scale is applied first.
"""
import bpy, math, os, sys
from mathutils import Vector

FILM = os.path.dirname(os.path.abspath(__file__))
TEX = os.path.join(FILM, "tex")
PUB = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "public", "textures"))


# ---------------------------------------------------------------- helpers --
def node(nt, kind, **inputs):
    n = nt.nodes.new(kind)
    for k, v in inputs.items():
        if k in n.inputs:
            n.inputs[k].default_value = v
        else:
            setattr(n, k, v)
    return n


def link(nt, a, b):
    nt.links.new(a, b)


def image(name, path, colorspace="sRGB"):
    img = bpy.data.images.get(name) or bpy.data.images.load(path, check_existing=True)
    img.name = name
    img.colorspace_settings.name = colorspace
    return img


def fresh(mat):
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = node(nt, "ShaderNodeOutputMaterial")
    bsdf = node(nt, "ShaderNodeBsdfPrincipled")
    link(nt, bsdf.outputs["BSDF"], out.inputs["Surface"])
    return nt, bsdf


def obj_coords(nt, scale):
    tc = node(nt, "ShaderNodeTexCoord")
    mp = node(nt, "ShaderNodeVectorMath", operation="SCALE")
    link(nt, tc.outputs["Object"], mp.inputs[0])
    mp.inputs["Scale"].default_value = scale
    return mp.outputs["Vector"], tc


def facets(nt, coords, scale):
    """Height of a faceted surface: each Voronoi cell is a plane tipped at random.
    Returns (height, per-cell random colour)."""
    mp = node(nt, "ShaderNodeVectorMath", operation="SCALE")
    link(nt, coords, mp.inputs[0]); mp.inputs["Scale"].default_value = scale
    vor = node(nt, "ShaderNodeTexVoronoi", feature="F1", voronoi_dimensions="3D")
    vor.inputs["Randomness"].default_value = 1.0
    link(nt, mp.outputs["Vector"], vor.inputs["Vector"])
    rel = node(nt, "ShaderNodeVectorMath", operation="SUBTRACT")
    link(nt, mp.outputs["Vector"], rel.inputs[0]); link(nt, vor.outputs["Position"], rel.inputs[1])
    tilt = node(nt, "ShaderNodeVectorMath", operation="MULTIPLY_ADD")
    link(nt, vor.outputs["Color"], tilt.inputs[0])
    tilt.inputs[1].default_value = (2, 2, 2); tilt.inputs[2].default_value = (-1, -1, -1)
    dot = node(nt, "ShaderNodeVectorMath", operation="DOT_PRODUCT")
    link(nt, rel.outputs["Vector"], dot.inputs[0]); link(nt, tilt.outputs["Vector"], dot.inputs[1])
    return dot.outputs["Value"], vor.outputs["Color"]


def bump(nt, height, strength, distance=0.02, normal=None):
    b = node(nt, "ShaderNodeBump", Strength=strength, Distance=distance)
    link(nt, height, b.inputs["Height"])
    if normal is not None:
        link(nt, normal, b.inputs["Normal"])
    return b.outputs["Normal"]


def add(nt, a, b, wa=1.0, wb=1.0):
    m1 = node(nt, "ShaderNodeMath", operation="MULTIPLY_ADD")
    link(nt, a, m1.inputs[0]); m1.inputs[1].default_value = wa
    m2 = node(nt, "ShaderNodeMath", operation="MULTIPLY")
    link(nt, b, m2.inputs[0]); m2.inputs[1].default_value = wb
    link(nt, m2.outputs[0], m1.inputs[2])
    return m1.outputs[0]


def maprange(nt, v, a, b, c, d):
    m = node(nt, "ShaderNodeMapRange")
    link(nt, v, m.inputs["Value"])
    m.inputs["From Min"].default_value, m.inputs["From Max"].default_value = a, b
    m.inputs["To Min"].default_value, m.inputs["To Max"].default_value = c, d
    return m.outputs["Result"]


def sep(nt, col):
    s = node(nt, "ShaderNodeSeparateColor")
    link(nt, col, s.inputs["Color"])
    return s


# -------------------------------------------------------------- materials --
def near_factor(nt, d0, d1, far=0.0):
    """1 within d0 metres of the camera, `far` beyond d1: detail too small to resolve fades out."""
    cam = node(nt, "ShaderNodeCameraData")
    return maprange(nt, cam.outputs["View Distance"], d0, d1, 1.0, far)


def mat_mli(mat, color, rough=(0.24, 0.42), facet=0.12, seam=0.6, crinkle=0.22, metal=0.72):
    nt, b = fresh(mat)
    co, _ = obj_coords(nt, 1.0)
    h1, c1 = facets(nt, co, 1.0 / facet)
    h2, c2 = facets(nt, co, 1.0 / (facet * 0.3))
    # quilting: tape seams, a soft trough every `seam` metres
    sc = node(nt, "ShaderNodeVectorMath", operation="SCALE")
    link(nt, co, sc.inputs[0]); sc.inputs["Scale"].default_value = 1.0 / seam
    wav = node(nt, "ShaderNodeTexWave", wave_type="BANDS", bands_direction="DIAGONAL")
    wav.inputs["Scale"].default_value = 1.0
    wav.inputs["Distortion"].default_value = 0.0
    link(nt, sc.outputs["Vector"], wav.inputs["Vector"])
    seamh = maprange(nt, wav.outputs["Fac"], 0.0, 0.06, -1.0, 0.0)
    h = add(nt, add(nt, h1, h2, 1.0, 0.35), seamh, 1.0, 0.3)
    # crinkle reads up close; from afar it averages into a soft sheen
    near = near_factor(nt, 3.0, 28.0, 0.12)
    st = node(nt, "ShaderNodeMath", operation="MULTIPLY")
    link(nt, near, st.inputs[0]); st.inputs[1].default_value = crinkle
    bp = node(nt, "ShaderNodeBump", Distance=0.02)
    link(nt, st.outputs[0], bp.inputs["Strength"]); link(nt, h, bp.inputs["Height"])
    link(nt, bp.outputs["Normal"], b.inputs["Normal"])
    # facet roughness break-up, rougher as the facets merge with distance
    r = sep(nt, c1)
    mid = (rough[0] + rough[1]) / 2
    var = node(nt, "ShaderNodeMath", operation="MULTIPLY_ADD")   # (cell - 0.5) * near
    link(nt, r.outputs["Red"], var.inputs[0]); var.inputs[1].default_value = 1.0; var.inputs[2].default_value = -0.5
    varn = node(nt, "ShaderNodeMath", operation="MULTIPLY")
    link(nt, var.outputs[0], varn.inputs[0]); link(nt, near, varn.inputs[1])
    rr = maprange(nt, varn.outputs[0], -0.5, 0.5, rough[0], rough[1])
    far = node(nt, "ShaderNodeMath", operation="MULTIPLY_ADD")
    link(nt, near, far.inputs[0]); far.inputs[1].default_value = -0.08; far.inputs[2].default_value = 0.08
    tot = node(nt, "ShaderNodeMath", operation="ADD")
    link(nt, rr, tot.inputs[0]); link(nt, far.outputs[0], tot.inputs[1])
    link(nt, tot.outputs[0], b.inputs["Roughness"])
    # colour mottling across the sheet
    noi = node(nt, "ShaderNodeTexNoise", noise_dimensions="3D")
    noi.inputs["Scale"].default_value = 1.2
    link(nt, co, noi.inputs["Vector"])
    ramp = node(nt, "ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (*[v * 0.84 for v in color], 1)
    ramp.color_ramp.elements[1].color = (*color, 1)
    link(nt, noi.outputs["Fac"], ramp.inputs["Fac"])
    link(nt, ramp.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Metallic"].default_value = metal


def mat_membrane(mat, color, rough=0.55):
    nt, b = fresh(mat)
    co, _ = obj_coords(nt, 1.0)
    wav = node(nt, "ShaderNodeTexWave", wave_type="BANDS", bands_direction="Z")
    wav.inputs["Scale"].default_value = 1.1
    wav.inputs["Distortion"].default_value = 6.0
    wav.inputs["Detail"].default_value = 3.0
    wav.inputs["Detail Scale"].default_value = 1.4
    link(nt, co, wav.inputs["Vector"])
    noi = node(nt, "ShaderNodeTexNoise", noise_dimensions="3D")
    noi.inputs["Scale"].default_value = 2.4; noi.inputs["Detail"].default_value = 6.0
    link(nt, co, noi.inputs["Vector"])
    h = add(nt, wav.outputs["Fac"], noi.outputs["Fac"], 1.0, 0.6)
    link(nt, bump(nt, h, 0.32, 0.08), b.inputs["Normal"])
    ramp = node(nt, "ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (*[v * 0.8 for v in color], 1)
    ramp.color_ramp.elements[1].color = (*color, 1)
    link(nt, noi.outputs["Fac"], ramp.inputs["Fac"])
    link(nt, ramp.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = 0.35
    b.inputs["Specular IOR Level"].default_value = 0.4


def mat_solar(mat):
    nt, b = fresh(mat)
    co, tc = obj_coords(nt, 1.0 / 0.96)
    col = node(nt, "ShaderNodeTexImage", projection="BOX", projection_blend=0.05)
    col.image = image("solar_color", f"{TEX}/solar_color.png")
    rm = node(nt, "ShaderNodeTexImage", projection="BOX", projection_blend=0.05)
    rm.image = image("solar_rm", f"{TEX}/solar_rm.png", "Non-Color")
    hm = node(nt, "ShaderNodeTexImage", projection="BOX", projection_blend=0.05)
    hm.image = image("solar_normal", f"{TEX}/solar_normal.png", "Non-Color")
    for t in (col, rm, hm):
        link(nt, co, t.inputs["Vector"])
    s = sep(nt, rm.outputs["Color"])
    # the sun face is the panel's local -Y; its back is white composite
    face = node(nt, "ShaderNodeSeparateXYZ")
    link(nt, tc.outputs["Normal"], face.inputs["Vector"])
    sunface = maprange(nt, face.outputs["Y"], -0.2, -0.6, 0.0, 1.0)
    back = (0.62, 0.63, 0.64, 1)
    mixc = node(nt, "ShaderNodeMix", data_type="RGBA")
    link(nt, sunface, mixc.inputs["Factor"])
    mixc.inputs[6].default_value = back
    link(nt, col.outputs["Color"], mixc.inputs[7])
    link(nt, mixc.outputs[2], b.inputs["Base Color"])
    rr = node(nt, "ShaderNodeMix", data_type="FLOAT")
    link(nt, sunface, rr.inputs["Factor"]); rr.inputs[2].default_value = 0.55
    link(nt, s.outputs["Red"], rr.inputs[3])
    link(nt, rr.outputs[0], b.inputs["Roughness"])
    mm = node(nt, "ShaderNodeMath", operation="MULTIPLY")
    link(nt, s.outputs["Green"], mm.inputs[0]); link(nt, sunface, mm.inputs[1])
    link(nt, mm.outputs[0], b.inputs["Metallic"])
    hs = sep(nt, hm.outputs["Color"])
    n = bump(nt, hs.outputs["Blue"], 0.25, 0.004)
    link(nt, n, b.inputs["Normal"])
    # cover glass: a thin clear coat over the cells
    b.inputs["Coat Weight"].default_value = 0.6
    b.inputs["Coat Roughness"].default_value = 0.04
    b.inputs["Coat IOR"].default_value = 1.5


def mat_osr(mat):
    """Radiators: 4 cm second-surface mirror tiles, each one a hair off flat."""
    nt, b = fresh(mat)
    co, _ = obj_coords(nt, 1.0 / 0.48)
    tex = {}
    for k, cs in (("osr_color", "sRGB"), ("osr_rough", "Non-Color"), ("osr_height", "Non-Color")):
        t = node(nt, "ShaderNodeTexImage", projection="BOX", projection_blend=0.05)
        t.image = image(k, f"{TEX}/{k}.png", cs)
        link(nt, co, t.inputs["Vector"])
        tex[k] = t
    link(nt, tex["osr_color"].outputs["Color"], b.inputs["Base Color"])
    link(nt, sep(nt, tex["osr_rough"].outputs["Color"]).outputs["Red"], b.inputs["Roughness"])
    link(nt, bump(nt, tex["osr_height"].outputs["Color"], 0.6, 0.004), b.inputs["Normal"])
    b.inputs["Metallic"].default_value = 1.0


def _min(nt, a, c):
    m = node(nt, "ShaderNodeMath", operation="MINIMUM")
    link(nt, a, m.inputs[0]); link(nt, c, m.inputs[1])
    return m.outputs[0]


def mat_composite(mat, base=(0.035, 0.036, 0.04), rough=0.42):
    nt, b = fresh(mat)
    co, _ = obj_coords(nt, 1.0 / 0.04)
    tw = node(nt, "ShaderNodeTexImage", projection="BOX", projection_blend=0.2)
    tw.image = image("twill_spec", f"{TEX}/twill_spec.png", "Non-Color")
    link(nt, co, tw.inputs["Vector"])
    s = sep(nt, tw.outputs["Color"])
    link(nt, bump(nt, s.outputs["Red"], 0.12, 0.002), b.inputs["Normal"])
    link(nt, maprange(nt, s.outputs["Red"], 0, 1, rough + 0.12, rough - 0.12), b.inputs["Roughness"])
    b.inputs["Base Color"].default_value = (*base, 1)
    b.inputs["Metallic"].default_value = 0.0
    b.inputs["Coat Weight"].default_value = 0.25
    b.inputs["Coat Roughness"].default_value = 0.2


def mat_paint(mat, base=(0.78, 0.78, 0.77), rough=0.48):
    nt, b = fresh(mat)
    co, _ = obj_coords(nt, 1.0)
    noi = node(nt, "ShaderNodeTexNoise", noise_dimensions="3D")
    noi.inputs["Scale"].default_value = 6.0
    noi.inputs["Detail"].default_value = 8.0
    link(nt, co, noi.inputs["Vector"])
    link(nt, maprange(nt, noi.outputs["Fac"], 0.3, 0.7, rough - 0.12, rough + 0.12), b.inputs["Roughness"])
    fine = node(nt, "ShaderNodeTexNoise", noise_dimensions="3D")
    fine.inputs["Scale"].default_value = 900.0
    link(nt, co, fine.inputs["Vector"])
    link(nt, bump(nt, fine.outputs["Fac"], 0.05, 0.001), b.inputs["Normal"])
    ramp = node(nt, "ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (*[v * 0.9 for v in base], 1)
    ramp.color_ramp.elements[1].color = (*base, 1)
    link(nt, noi.outputs["Fac"], ramp.inputs["Fac"])
    link(nt, ramp.outputs["Color"], b.inputs["Base Color"])


def mat_simple(mat, base, metal, rough, **extra):
    nt, b = fresh(mat)
    b.inputs["Base Color"].default_value = (*base, 1)
    b.inputs["Metallic"].default_value = metal
    b.inputs["Roughness"].default_value = rough
    for k, v in extra.items():
        b.inputs[k].default_value = v
    return nt, b


def build_materials():
    M = bpy.data.materials
    mat_mli(M["MLI_Silver"], (0.80, 0.80, 0.82))
    mat_mli(M["MLI_Barrel"], (0.66, 0.67, 0.69), rough=(0.28, 0.46), facet=0.16)
    mat_membrane(M["Visor"], (0.40, 0.41, 0.43))
    if "MLI_Gold" in M: mat_mli(M["MLI_Gold"], (0.85, 0.56, 0.18), rough=(0.08, 0.30))
    mat_solar(M["SolarArray"])
    mat_osr(M["Radiator"])
    mat_composite(M["Composite"])
    mat_composite(M["HGA_Carbon"], base=(0.05, 0.052, 0.058), rough=0.38)
    mat_paint(M["Structure_White"])
    mat_simple(M["Mirror"], (0.97, 0.965, 0.95), 1.0, 0.018)
    mat_simple(M["Baffle_Black"], (0.006, 0.006, 0.007), 0.0, 0.95)
    mat_simple(M["ULE_Glass"], (0.80, 0.81, 0.82), 0.0, 0.22)
    mat_simple(M["Detector"], (0.03, 0.022, 0.05), 0.4, 0.12,
               **{"Thin Film Thickness": 420.0, "Thin Film IOR": 2.2})
    mat_simple(M["Filter"], (0.55, 0.62, 0.75), 0.0, 0.02,
               **{"Transmission Weight": 0.85, "IOR": 1.5, "Thin Film Thickness": 300.0, "Thin Film IOR": 1.8})


# ----------------------------------------------------------- scene set-up --
def apply_scale():
    meshes = [o for o in bpy.data.objects if o.type == "MESH"
              and any(abs(v - 1) > 1e-4 for v in o.scale)]
    for o in meshes:
        if o.data.users > 1:
            o.data = o.data.copy()
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.select_set(True)
    if meshes:
        bpy.context.view_layer.objects.active = meshes[0]
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    print(f"[look] applied scale on {len(meshes)} meshes")


def build_world(stars=0.55):
    w = bpy.data.worlds.get("FilmSpace") or bpy.data.worlds.new("FilmSpace")
    bpy.context.scene.world = w
    w.use_nodes = True
    nt = w.node_tree; nt.nodes.clear()
    out = node(nt, "ShaderNodeOutputWorld")
    tc = node(nt, "ShaderNodeTexCoord")
    env = node(nt, "ShaderNodeTexEnvironment")
    env.image = image("stars", f"{PUB}/stars.webp")
    link(nt, tc.outputs["Generated"], env.inputs["Vector"])
    # keep the faint stars faint: a gentle curve crushes the Milky Way's haze
    gam = node(nt, "ShaderNodeGamma"); gam.inputs["Gamma"].default_value = 1.6
    link(nt, env.outputs["Color"], gam.inputs["Color"])
    bg = node(nt, "ShaderNodeBackground", Strength=stars)
    link(nt, gam.outputs["Color"], bg.inputs["Color"])
    # what metal reflects and what fills the shadows: near black, a little blue
    amb = node(nt, "ShaderNodeBackground", Strength=1.0)
    amb.inputs["Color"].default_value = (0.0016, 0.0022, 0.0040, 1)
    lp = node(nt, "ShaderNodeLightPath")
    mix = node(nt, "ShaderNodeMixShader")
    link(nt, lp.outputs["Is Camera Ray"], mix.inputs["Fac"])
    link(nt, amb.outputs["Background"], mix.inputs[1])
    link(nt, bg.outputs["Background"], mix.inputs[2])
    link(nt, mix.outputs["Shader"], out.inputs["Surface"])
    w["stars_bg"] = bg.name


def build_lights():
    for o in list(bpy.data.objects):
        if o.type == "LIGHT":
            bpy.data.objects.remove(o)
    sc = bpy.context.scene
    def light(name, kind, energy, color=(1, 1, 1), **kw):
        d = bpy.data.lights.new(name, kind)
        d.energy = energy; d.color = color
        for k, v in kw.items():
            try: setattr(d, k, v)
            except Exception: pass
        o = bpy.data.objects.new(name, d)
        sc.collection.objects.link(o)
        return o
    # The Sun from L2: one hard light, 0.53 degrees across.
    sun = light("Sun", "SUN", 5.6, (1.0, 0.975, 0.94), angle=math.radians(0.53))
    sun.rotation_euler = (math.radians(68), 0, math.radians(14))
    try:
        sun.data.use_shadow_jitter = True
        sun.data.shadow_maximum_resolution = 0.002
    except Exception:
        pass
    # Fill: a cool, soft light from the anti-sun side (earthshine, pushed for the camera).
    fill = light("Fill", "SUN", 1.1, (0.60, 0.72, 1.0), angle=math.radians(140))
    fill.rotation_euler = (math.radians(-70), 0, math.radians(-160))
    # Kicker: a hard edge light from above and behind, to draw the silhouette.
    kick = light("Kicker", "SUN", 2.2, (0.95, 0.97, 1.0), angle=math.radians(2))
    kick.rotation_euler = (math.radians(150), 0, math.radians(40))
    return sun


def render_settings(eevee=True, w=1920, h=1080, pct=100, samples=64):
    s = bpy.context.scene
    if eevee:
        for eng in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
            try:
                s.render.engine = eng; break
            except TypeError:
                continue
        e = s.eevee
        for k, v in (("taa_render_samples", samples), ("use_raytracing", True),
                     ("ray_tracing_method", "SCREEN"), ("use_shadows", True),
                     ("shadow_ray_count", 3), ("shadow_step_count", 12),
                     ("use_fast_gi", True), ("fast_gi_method", "GLOBAL_ILLUMINATION"),
                     ("fast_gi_distance", 2.0), ("horizon_quality", 0.8),
                     ("use_shadow_jitter_viewport", False)):
            try: setattr(e, k, v)
            except Exception: pass
        try:
            ro = e.ray_tracing_options
            ro.resolution_scale = "1"; ro.screen_trace_quality = 0.9; ro.screen_trace_thickness = 0.5
            ro.use_denoise = True
        except Exception:
            pass
    else:
        s.render.engine = "CYCLES"
        s.cycles.device = "GPU"; s.cycles.samples = samples; s.cycles.use_denoising = True
    s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = w, h, pct
    s.render.film_transparent = False
    s.view_settings.view_transform = "AgX"
    for look in ("AgX - Medium High Contrast", "Medium High Contrast", "None"):
        try:
            s.view_settings.look = look; break
        except TypeError:
            continue
    s.view_settings.exposure = 0.0
    s.render.image_settings.file_format = "PNG"


def compositor(bloom=0.5):
    """Bloom on the sun's glints, nothing else: the picture stays clean."""
    s = bpy.context.scene
    s.use_nodes = True
    nt = s.node_tree
    nt.nodes.clear()
    rl = nt.nodes.new("CompositorNodeRLayers")
    comp = nt.nodes.new("CompositorNodeComposite")
    gl = nt.nodes.new("CompositorNodeGlare")
    for k, v in (("glare_type", "BLOOM"), ("quality", "HIGH"), ("threshold", 2.2), ("mix", -1 + bloom), ("size", 7)):
        try: setattr(gl, k, v)
        except Exception:
            try: gl.inputs[k.title()].default_value = v
            except Exception: pass
    nt.links.new(rl.outputs["Image"], gl.inputs["Image"])
    nt.links.new(gl.outputs["Image"], comp.inputs["Image"])


def gpu():
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for d in prefs.devices:
        d.use = d.type == "METAL"


def apply_look():
    apply_scale()
    build_materials()
    build_world()
    build_lights()
    render_settings()
    compositor()
    gpu()
    # the reference collection is for QC, not for pictures
    for c in bpy.data.collections:
        if c.name in ("_REFERENCE", "_SCENE"):
            c.hide_render = True


if __name__ == "__main__":
    apply_look()
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(FILM, "film.blend"))
    print("[look] saved film.blend")
