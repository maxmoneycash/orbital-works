"""Bake deep-space ephemerides from JPL Horizons into public/data/deep-space.json.

Geocentric positions, ICRF equatorial frame, km — the frame the globe's
inertial satellites live in (TEME differs by well under a degree). Roman's
published predict is re-issued as the mission flies; re-run this to refresh:

    python3 scripts/roman/fetch_ephem.py

Standard library plus curl.
"""
import json, math, subprocess, sys, time, urllib.parse, urllib.request
from pathlib import Path

API = "https://ssd.jpl.nasa.gov/api/horizons.api"
OUT = Path(__file__).resolve().parents[2] / "public" / "data" / "deep-space.json"

# name: (Horizons id, start, stop, step)
BODIES = {
    # The way out, finely. The Roman mission in the game flies on from the end of this by itself
    # (src/game/roman-track.ts) and is balanced on it, so its end stays where it is.
    "roman":  ("-211", "2026-08-30 12:00", "2026-10-19 13:00", "30 m"),
    "jwst":   ("-170", "2026-08-01", "2027-12-31", "1 d"),
    "euclid": ("-680", "2026-08-01", "2027-12-31", "1 d"),
    "moon":   ("301",  "2026-08-01", "2027-12-31", "6 h"),
    "sun":    ("10",   "2026-08-01", "2027-12-31", "1 d"),
}
# And what came after, more coarsely: the arrival at L2 on 11 December 2026 and the orbit there. None: to the end of the published predict.
LATER = {"roman": ("2026-10-19 13:00", "2027-12-31", "6 h")}


def query(cmd: str, start: str, stop: str, step: str) -> str:
    q = {
        "format": "text", "COMMAND": f"'{cmd}'", "OBJ_DATA": "NO", "MAKE_EPHEM": "YES",
        "EPHEM_TYPE": "VECTORS", "CENTER": "'500@399'", "START_TIME": f"'{start}'",
        "STOP_TIME": f"'{stop}'", "STEP_SIZE": f"'{step}'", "REF_PLANE": "FRAME",
        "REF_SYSTEM": "ICRF", "VEC_TABLE": "1", "CSV_FORMAT": "YES", "OUT_UNITS": "KM-S",
    }
    url = API + "?" + urllib.parse.urlencode(q)
    # curl trusts the system keychain, which networks that re-sign TLS rely on;
    # Python's own CA bundle often doesn't. Verification stays on either way.
    try:
        return subprocess.run(["curl", "-sS", "--max-time", "120", url],
                              check=True, capture_output=True, text=True).stdout
    except (OSError, subprocess.CalledProcessError):
        with urllib.request.urlopen(url, timeout=120) as r:
            return r.read().decode()


def rows(text: str):
    out, on = [], False
    for line in text.splitlines():
        if line.startswith("$$SOE"):
            on = True
        elif line.startswith("$$EOE"):
            break
        elif on:
            p = [s.strip() for s in line.split(",")]
            out.append((float(p[0]), float(p[2]), float(p[3]), float(p[4])))
    return out


def bridge(P, i0, i1, h):
    """Rows i0..i1 of P (positions, h seconds apart) from the path on either side of them:
    the curve of fifth degree that leaves with the speed and pull it had and arrives with those it has."""
    d1 = lambda i, s: [(-11 * P[i][c] + 18 * P[i + s][c] - 9 * P[i + 2 * s][c] + 2 * P[i + 3 * s][c]) / (6 * h * s) for c in range(3)]
    d2 = lambda i, s: [(2 * P[i][c] - 5 * P[i + s][c] + 4 * P[i + 2 * s][c] - P[i + 3 * s][c]) / (h * h) for c in range(3)]
    a, b = i0 - 1, i1 + 1
    T = (b - a) * h
    va, vb, aa, ab = d1(a, -1), d1(b, 1), d2(a, -1), d2(b, 1)
    out = []
    for i in range(i0, i1 + 1):
        u = (i - a) * h / T
        u2, u3, u4, u5 = u * u, u ** 3, u ** 4, u ** 5
        k = (1 - 10 * u3 + 15 * u4 - 6 * u5, 10 * u3 - 15 * u4 + 6 * u5, (u - 6 * u3 + 8 * u4 - 3 * u5) * T, (-4 * u3 + 7 * u4 - 3 * u5) * T,
             (u2 - 3 * u3 + 3 * u4 - u5) * T * T / 2, (u3 - 2 * u4 + u5) * T * T / 2)
        out.append([k[0] * P[a][c] + k[1] * P[b][c] + k[2] * va[c] + k[3] * vb[c] + k[4] * aa[c] + k[5] * ab[c] for c in range(3)])
    return out


def mend(name, r, h):
    """Horizons answers 0, 0, 0 where a spacecraft's files leave a hole. Returns the rows and the holes, as Unix ms."""
    P = [list(x[1:]) for x in r]
    holes, i = [], 0
    while i < len(P):
        if any(P[i]):
            i += 1
            continue
        j = i
        while j + 1 < len(P) and not any(P[j + 1]):
            j += 1
        if i < 4 or j + 4 >= len(P):
            sys.exit(f"{name}: a hole at the end of the path")
        # How good is it? The same length of path, a little later, where the truth is known.
        n = j - i + 1
        k = j + 12
        off = max(math.dist(x, y) for x, y in zip(bridge(P, k, k + n - 1, h), P[k:k + n])) if k + n + 4 < len(P) else float("nan")
        for m, x in enumerate(bridge(P, i, j, h)):
            P[i + m] = x
        ms = lambda q: round((r[q][0] - 2440587.5) * 86400000)
        holes.append([ms(i - 1), ms(j + 1)])
        print(f"{name:7s} hole of {n} rows, {n * h / 86400:.1f} days, bridged; the same bridge elsewhere is off by at most {off:,.0f} km")
        i = j + 1
    return [(r[q][0], *P[q]) for q in range(len(P))], holes


def last_epoch(text: str) -> str | None:
    """Horizons says where a spacecraft's predict ends; take it as the stop."""
    marker = 'after A.D. '
    i = text.find(marker)
    if i < 0:
        return None
    # "2026-OCT-19 13:01:09.1824 TDB" -> "2026-OCT-19 13:01"
    return text[i + len(marker):].split(" TDB")[0][:17]


def main():
    data = {
        "source": "JPL Horizons (ssd.jpl.nasa.gov), geocentric vectors",
        "frame": "ICRF equatorial, geocentric, km",
        "fetched": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "bodies": {},
    }
    def series(name, cmd, start, stop, step):
        if stop is None:
            probe = query(cmd, start, "2030-01-01", step)
            stop = last_epoch(probe)
            if not stop:
                sys.exit(f"{name}: could not find the end of the published predict")
        r = rows(query(cmd, start, stop, step))
        if len(r) < 2:
            sys.exit(f"{name}: no rows")
        jd0 = r[0][0]
        dt = (r[1][0] - jd0) * 86400.0
        r, holes = mend(name, r, dt)
        far = max(math.sqrt(x * x + y * y + z * z) for _, x, y, z in r)
        print(f"{name:7s} {len(r):5d} rows  {start} -> {stop}  max {far:,.0f} km")
        return {
            "horizons": cmd,
            **({"holes": holes} if holes else {}),
            "t0": round((jd0 - 2440587.5) * 86400000),  # Unix ms (TDB, ~69 s from UTC: ignored)
            "step": round(dt),
            "n": len(r),
            "xyz": [round(v) for row in r for v in row[1:]],
        }
    for name, (cmd, *when) in BODIES.items():
        data["bodies"][name] = series(name, cmd, *when)
        if name in LATER:
            data["bodies"][name]["later"] = series(name, cmd, *LATER[name])
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(data, separators=(",", ":")))
    print(f"wrote {OUT} ({OUT.stat().st_size / 1024:.0f} KB)")


if __name__ == "__main__":
    main()
