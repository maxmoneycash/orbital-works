# Roman film

The portfolio film of the Nancy Grace Roman Space Telescope: the observatory in
Blender, its real trip from Earth to L2, the take-apart, and 2D animations of how
its light, power and mechanisms work. About 90 seconds at 1920×1080, 30 fps, silent.

```sh
./render_all.sh        # everything, resumable; then the cut lands in ~/Movies/Orbital Works/
```

or step by step:

| Step | Command | Output |
|---|---|---|
| Trajectory (JPL Horizons, via curl) | `python3 fetch_traj.py` | `traj.json`, `roman_rot.npy`, `moon_rot.npy` |
| Surface textures | `python3 make_tex.py` | `tex/` (solar cells, radiator tiles, carbon twill) |
| Model | `blender -b --factory-startup --python build_blend.py` | `roman.blend` from `../roman_build.py` + `../roman_materials.py` |
| A 3D shot | `blender -b roman.blend --python film_render.py -- <shot> frames 0 99999 100 64` | `frames/<shot>/` |
| Framing checks | `blender -b roman.blend --python film_render.py -- <shot> stills 0,4,8 50 32` | `still_<shot>_*.png` |
| The trip out | `blender -b --factory-startup --python film_orbit.py -- frames 0 360` then `python3 orbit_overlay.py frames` | `frames/orbit/` |
| 2D sequences | `python3 two_d/render.py light\|power\|mech` | `frames/2d_<seq>/` |
| The cut | `python3 assemble.py` (`--preview` for a fast encode) | `roman-film.mp4`, `-web.mp4`, `-poster.jpg` |

Shots (`film_render.py`): `open`, `deploy`, `hero`, `explode`, `reassemble`, `beauty`.
Every frame is a pure function of its time, so any frame renders alone and identically.

## How it is made

- **Look** (`film_look.py`): every material is rebuilt for EEVEE with ray tracing.
  Multi-layer insulation is faceted crinkle whose detail fades with distance; the solar
  array carries the 3,902-cell texture on its sun face only; radiators are mirror tiles.
  One hard 0.53° Sun, a cool earthshine fill, AgX, a little bloom.
- **Rig** (`film_rig.py`): deployment uses the hinge data the model carries
  (`deploy_axis`, `stowed_deg`); the take-apart moves NASA's subsystem pivots on a stagger.
  Earth near the observatory is drawn at 1:1000 so it fills the same angle on the sky.
- **Trip out** (`film_orbit.py`, `orbit_overlay.py`): Roman (`RST_merged`), the Moon and
  the Sun from Horizons, in the Sun–Earth rotating frame, so the loop around L2 shows.
  The path, Moon orbit and L2 marker are drawn per frame through the Blender camera.
- **2D** (`two_d/`): SVG per frame rasterised by `rsvg-convert`; fonts are cut from the
  app's Overpass Mono on first run.

Schematic, not measured: the light path after the secondary (fold positions in a side
view; the real path turns toward the instrument), the secondary's prescription (solved
to focus at FM1), harness routes, the pixel cross-section's proportions, the filter-wheel
drive and the hexapod's motion (exaggerated ×1000).

Credits: Earth and planet textures, Solar System Scope (CC BY 4.0); Moon, NASA SVS;
trajectory, NASA/JPL Horizons; Overpass Mono (SIL OFL).

Needs Blender 4.5, `rsvg-convert` (librsvg), ffmpeg, and Python 3 with numpy, Pillow and fontTools.
