"""Roman, Moon and Sun, geocentric ICRF vectors (km), launch to one year on, from JPL Horizons."""
import json, os, re, subprocess, urllib.parse
API = "https://ssd.jpl.nasa.gov/api/horizons.api"
def vectors(cmd, start, stop, step):
    q = {"format": "text", "COMMAND": f"'{cmd}'", "OBJ_DATA": "NO", "MAKE_EPHEM": "YES", "EPHEM_TYPE": "VECTORS",
         "CENTER": "'500@399'", "START_TIME": f"'{start}'", "STOP_TIME": f"'{stop}'", "STEP_SIZE": f"'{step}'",
         "REF_PLANE": "FRAME", "VEC_TABLE": "1", "CSV_FORMAT": "YES", "OUT_UNITS": "KM-S"}
    txt = subprocess.run(["curl", "-s", "--max-time", "120", API + "?" + urllib.parse.urlencode(q)], capture_output=True, text=True, check=True).stdout
    body = txt.split("$$SOE")[1].split("$$EOE")[0]
    rows = []
    for line in body.strip().splitlines():
        f = [x.strip() for x in line.split(",")]
        rows.append([float(f[0]), float(f[2]), float(f[3]), float(f[4])])
    src = re.search(r"Target body name: (.*)", txt).group(1).strip()
    return src, rows
out = {}
for name, cmd in (("roman", "-211"), ("moon", "301"), ("sun", "10")):
    src, rows = vectors(cmd, "2026-08-30 12:00", "2027-08-30 12:00", "6 h")
    out[name] = {"source": src, "jd_xyz": rows}
    print(name, src, len(rows), rows[0][1:], rows[-1][1:])
HERE = os.path.dirname(os.path.abspath(__file__))
json.dump(out, open(os.path.join(HERE, "traj.json"), "w"))

# Sun-Earth rotating frame: x away from the Sun, z along Earth's orbital angular momentum
import numpy as np
R = np.array([r[1:] for r in out["roman"]["jd_xyz"]]); M = np.array([r[1:] for r in out["moon"]["jd_xyz"]])
S = np.array([r[1:] for r in out["sun"]["jd_xyz"]])
ex = -S / np.linalg.norm(S, axis=1, keepdims=True)
h = np.cross(S, np.gradient(S, axis=0)); ez = -h / np.linalg.norm(h, axis=1, keepdims=True)
ey = np.cross(ez, ex)
rot = lambda P: np.stack([np.sum(P * ex, 1), np.sum(P * ey, 1), np.sum(P * ez, 1)], 1)
np.save(os.path.join(HERE, "roman_rot.npy"), rot(R)); np.save(os.path.join(HERE, "moon_rot.npy"), rot(M))
print("wrote traj.json, roman_rot.npy, moon_rot.npy")
