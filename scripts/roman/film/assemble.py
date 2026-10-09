"""
assemble.py -- cut the film: every sequence in story order, crossfaded, graded
lightly (a little grain and vignette), encoded as a master and a web cut.

    python3 assemble.py [--preview]
"""
import os, subprocess, sys

FILM = os.path.dirname(os.path.abspath(__file__))
DEST = os.path.expanduser("~/Movies/Orbital Works")
FPS = 30
XF = 0.6           # crossfade, seconds

# (frames dir, crossfade into the NEXT shot[, first frame used]); shots in DIP cut through black
DIP = {"deploy", "orbit"}   # the jumps in scale: Earth beside the observatory, then the whole system
CUT = [
    ("open", XF),
    ("deploy", 1.2, 45),   # skip its slow first 1.5 s; the pull-back dissolves into the trip out
    ("orbit", 1.0),
    ("hero", XF),
    ("explode", 0.8, 60),  # parts start moving ~2 s in
    ("2d_light", XF),
    ("2d_power", XF),
    ("2d_mech", 0.8),
    ("reassemble", XF, 30),
    ("beauty", 0.0),
]


def count(name):
    d = f"{FILM}/frames/{name}"
    return len([f for f in os.listdir(d) if f.endswith(".png")]) if os.path.isdir(d) else 0


def main():
    preview = "--preview" in sys.argv
    shots = [(c[0], c[1], count(c[0]) - (c[2] if len(c) > 2 else 0), c[2] if len(c) > 2 else 0) for c in CUT]
    missing = [n for n, _, c, _ in shots if c <= 0]
    if missing:
        sys.exit(f"missing frames: {missing}")
    args = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
    for n, _, _, start in shots:
        args += ["-framerate", str(FPS), "-start_number", str(start), "-i", f"{FILM}/frames/{n}/f%05d.png"]
    # chain xfades; each offset is where the next shot starts fading in
    parts, t, prev = [], 0.0, "[0:v]"
    for i in range(1, len(shots)):
        dur_prev = shots[i - 1][2] / FPS
        xf = shots[i - 1][1]
        t += dur_prev - xf
        out = f"[v{i}]"
        kind = "fadeblack" if shots[i - 1][0] in DIP else "fade"
        parts.append(f"{prev}[{i}:v]xfade=transition={kind}:duration={xf}:offset={t:.4f}{out}")
        prev = out
    total = t + shots[-1][2] / FPS
    grade = (f"{prev}fade=t=in:st=0:d=0.8,fade=t=out:st={total - 1.6:.3f}:d=1.6,"
             "vignette=angle=PI/5.5:mode=forward,noise=alls=3:allf=t,format=yuv420p[out]")
    parts.append(grade)
    args += ["-filter_complex", ";".join(parts), "-map", "[out]", "-r", str(FPS)]
    os.makedirs(DEST, exist_ok=True)
    master = f"{DEST}/roman-film{'-preview' if preview else ''}.mp4"
    if preview:
        args += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-tag:v", "avc1", "-movflags", "+faststart", master]
    else:
        args += ["-c:v", "libx264", "-preset", "slow", "-crf", "15", "-profile:v", "high", "-tag:v", "avc1",
                 "-movflags", "+faststart", master]
    print(f"cutting {len(shots)} shots, {total:.1f} s -> {master}")
    subprocess.run(args, check=True)
    if not preview:
        web = f"{DEST}/roman-film-web.mp4"
        subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", master, "-c:v", "libx264",
                        "-preset", "slow", "-crf", "23", "-profile:v", "high", "-tag:v", "avc1",
                        "-movflags", "+faststart", web], check=True)
        subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-ss", "12.5", "-i", master,
                        "-frames:v", "1", "-q:v", "2", f"{DEST}/roman-film-poster.jpg"], check=True)
    for f in sorted(os.listdir(DEST)):
        if f.startswith("roman-film"):
            print(f, os.path.getsize(f"{DEST}/{f}") // 1024, "KB")


main()
