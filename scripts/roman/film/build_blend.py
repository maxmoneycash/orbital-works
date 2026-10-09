"""
build_blend.py -- build the Roman model (roman_build + roman_materials) and save it
as roman.blend next to this script, for film_render.py to load.

    blender -b --factory-startup --python build_blend.py
"""
import bpy, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.dirname(HERE)
sys.path.insert(0, SRC); os.chdir(SRC)
import roman_build, roman_materials
roman_build.RUN_QC = False
roman_build.main()
roman_materials.main()
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(HERE, "roman.blend"))
print("[film] saved roman.blend")
