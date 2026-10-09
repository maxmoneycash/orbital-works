#!/bin/zsh
# Render every sequence of the film into frames/, then cut it. Each step resumes:
# frames already on disk are skipped.
cd "$(dirname "$0")"
[ -f traj.json ] || python3 fetch_traj.py
[ -d tex ] || python3 make_tex.py
[ -f roman.blend ] || blender -b --factory-startup --python build_blend.py
for shot in open deploy hero explode reassemble beauty; do
  blender -b roman.blend --python film_render.py -- $shot frames 0 99999 100 64 | grep -E "^\[film\] DONE|rror"
done
blender -b --factory-startup --python film_orbit.py -- frames 0 360 100 48 | grep -E "^\[orbit\] DONE|rror"
python3 orbit_overlay.py frames
for seq in light power mech; do python3 two_d/render.py $seq; done
python3 assemble.py
