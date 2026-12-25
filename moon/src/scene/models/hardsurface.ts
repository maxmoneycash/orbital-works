import * as THREE from 'three';

/**
 * Geometry for machined and folded-sheet hardware. Everything here writes UVs in metres, so a texture
 * keeps the same grain on a bracket and on a hull panel (see `RoverKit` in tex-rovers.ts).
 */

export type Vec3 = readonly [number, number, number];
export type Vec2 = readonly [number, number];

/** Collects loose vertices and triangles, then emits an indexed geometry with position, normal and uv. */
class MeshWriter {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly uv: number[] = [];
  private readonly index: number[] = [];

  vertex(p: THREE.Vector3, n: THREE.Vector3, u: number, v: number): number {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    return this.pos.length / 3 - 1;
  }

  /** Adds a triangle wound to face the same way as the normal of its first vertex. */
  triangle(a: number, b: number, c: number) {
    const at = (i: number, k: number) => this.pos[i * 3 + k];
    const ux = at(b, 0) - at(a, 0);
    const uy = at(b, 1) - at(a, 1);
    const uz = at(b, 2) - at(a, 2);
    const vx = at(c, 0) - at(a, 0);
    const vy = at(c, 1) - at(a, 1);
    const vz = at(c, 2) - at(a, 2);
    const facing =
      (uy * vz - uz * vy) * this.nor[a * 3] + (uz * vx - ux * vz) * this.nor[a * 3 + 1] + (ux * vy - uy * vx) * this.nor[a * 3 + 2];
    if (facing >= 0) this.index.push(a, b, c);
    else this.index.push(a, c, b);
  }

  quad(a: number, b: number, c: number, d: number) {
    this.triangle(a, b, c);
    this.triangle(a, c, d);
  }

  build(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setIndex(this.index);
    return geo;
  }
}

const AXES = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];

/**
 * Box with chamfered edges. Flat faces keep flat normals and the chamfers blend between them, so each
 * edge catches the light like a machined radius at a cost of 44 triangles. `cell` splits long faces so
 * baked dust and occlusion have vertices to live on. A bevel of 0 gives a plain 12-triangle box for tiny parts.
 */
export function bevelBox(w: number, h: number, d: number, bevel = 0.01, cell = Infinity): THREE.BufferGeometry {
  const half = [w / 2, h / 2, d / 2];
  const r = Math.min(bevel, half[0] * 0.98, half[1] * 0.98, half[2] * 0.98);
  const segments = half.map((x) => Math.max(1, Math.round((x * 2) / cell)));
  const out = new MeshWriter();
  const p = new THREE.Vector3();
  const along = (axis: number, i: number) => -half[axis] + r + ((half[axis] - r) * 2 * i) / segments[axis];
  const point = (values: [number, number, number]) => p.set(...values).clone();
  const normal = (axis: number, sign: number) => AXES[axis].clone().multiplyScalar(sign);

  for (let a = 0; a < 3; a++) {
    const u = (a + 1) % 3;
    const v = (a + 2) % 3;
    for (const sign of [-1, 1]) {
      // Flat face.
      const grid: number[][] = [];
      for (let i = 0; i <= segments[u]; i++) {
        grid.push([]);
        for (let j = 0; j <= segments[v]; j++) {
          const q: [number, number, number] = [0, 0, 0];
          q[a] = sign * half[a];
          q[u] = along(u, i);
          q[v] = along(v, j);
          // Y always maps to v, so streaks and folds run the same way on every upright face.
          grid[i].push(out.vertex(point(q), normal(a, sign), u === 1 ? q[v] : q[u], u === 1 ? q[u] : q[v]));
        }
      }
      for (let i = 0; i < segments[u]; i++) {
        for (let j = 0; j < segments[v]; j++) out.quad(grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]);
      }
      if (r <= 0) continue;
      // Chamfer shared with the next axis (each of the 12 edges is visited once).
      for (const other of [-1, 1]) {
        let prev: [number, number] | null = null;
        for (let k = 0; k <= segments[v]; k++) {
          const q: [number, number, number] = [0, 0, 0];
          q[v] = along(v, k);
          q[a] = sign * half[a];
          q[u] = other * (half[u] - r);
          const near = out.vertex(point(q), normal(a, sign), q[v], 0);
          q[a] = sign * (half[a] - r);
          q[u] = other * half[u];
          const far = out.vertex(point(q), normal(u, other), q[v], r * 1.4);
          if (prev) out.quad(prev[0], prev[1], far, near);
          prev = [near, far];
        }
      }
    }
  }
  if (r <= 0) return out.build();
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const corner = (axis: number, sign: number, u: number, v: number) => {
          const q: [number, number, number] = [sx * (half[0] - r), sy * (half[1] - r), sz * (half[2] - r)];
          q[axis] = sign * half[axis];
          return out.vertex(point(q), normal(axis, sign), u, v);
        };
        out.triangle(corner(0, sx, 0, 0), corner(1, sy, r, 0), corner(2, sz, 0, r));
      }
    }
  }
  return out.build();
}

/** Flat plate cut to a plan outline (x, y), `thickness` deep in Z and centred on z = 0, with chamfered rims. */
export function plate(outline: readonly Vec2[], thickness: number, bevel = 0.006, holes: readonly (readonly Vec2[])[] = []) {
  const toPath = (pts: readonly Vec2[]) => pts.map(([x, y]) => new THREE.Vector2(x, y));
  const shape = new THREE.Shape(toPath(outline));
  for (const h of holes) shape.holes.push(new THREE.Path(toPath(h)));
  const b = Math.min(bevel, thickness * 0.45);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness - b * 2,
    bevelEnabled: b > 0,
    bevelThickness: b,
    bevelSize: b,
    bevelOffset: -b,
    bevelSegments: 1,
    curveSegments: 6,
  });
  geo.translate(0, 0, -thickness / 2 + b);
  return geo;
}

/**
 * Solid of revolution about +Y. `profile` lists [radius, y] down the visible surface with the outside on
 * the right-hand side of travel (bottom to top for an outer wall). Each step keeps its own flat normal,
 * so shoulders and grooves stay crisp, unless `smooth` is set. `arc` limits it to a sector [start, sweep].
 */
export function turned(
  profile: readonly Vec2[],
  segments = 20,
  smooth = false,
  arc: Vec2 = [0, Math.PI * 2],
): THREE.BufferGeometry {
  const out = new MeshWriter();
  const steps = profile.length - 1;
  const normals: Vec2[] = [];
  for (let i = 0; i < steps; i++) {
    const dr = profile[i + 1][0] - profile[i][0];
    const dy = profile[i + 1][1] - profile[i][1];
    const len = Math.hypot(dr, dy) || 1;
    normals.push([dy / len, -dr / len]);
  }
  const normalAt = (step: number, end: number): Vec2 => {
    const other = end === 0 ? step - 1 : step + 1;
    if (!smooth || other < 0 || other >= steps) return normals[step];
    const x = normals[step][0] + normals[other][0];
    const y = normals[step][1] + normals[other][1];
    const len = Math.hypot(x, y) || 1;
    return [x / len, y / len];
  };
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  let run = 0;
  for (let i = 0; i < steps; i++) {
    const length = Math.hypot(profile[i + 1][0] - profile[i][0], profile[i + 1][1] - profile[i][1]);
    const round = Math.max(profile[i][0], profile[i + 1][0]);
    let prev: [number, number] | null = null;
    for (let k = 0; k <= segments; k++) {
      const a = arc[0] + (k / segments) * arc[1];
      const ring: number[] = [];
      for (const end of [0, 1]) {
        const [r, y] = profile[i + end];
        const [nr, ny] = normalAt(i, end);
        p.set(Math.sin(a) * r, y, Math.cos(a) * r);
        n.set(Math.sin(a) * nr, ny, Math.cos(a) * nr);
        ring.push(out.vertex(p, n, a * round, run + end * length));
      }
      if (prev) {
        if (profile[i][0] > 1e-5) out.triangle(prev[0], ring[0], ring[1]);
        if (profile[i + 1][0] > 1e-5) out.triangle(prev[1], prev[0], ring[1]);
      }
      prev = [ring[0], ring[1]];
    }
    run += length;
  }
  return out.build();
}

/** Replaces the inner corners of a polyline with short arcs of radius ~`corner`. */
function filletPath(points: readonly Vec3[], corner: number, arc: number): THREE.Vector3[] {
  const pts = points.map((q) => new THREE.Vector3(...q));
  if (corner <= 0 || pts.length < 3) return pts;
  const path = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const before = pts[i - 1].clone().sub(pts[i]);
    const after = pts[i + 1].clone().sub(pts[i]);
    const cut = Math.min(corner, before.length() * 0.45, after.length() * 0.45);
    const a = pts[i].clone().addScaledVector(before.normalize(), cut);
    const b = pts[i].clone().addScaledVector(after.normalize(), cut);
    for (let k = 0; k <= arc; k++) {
      const t = k / arc;
      // Quadratic blend through the corner: tangent to both legs.
      path.push(
        a
          .clone()
          .multiplyScalar((1 - t) * (1 - t))
          .addScaledVector(pts[i], 2 * t * (1 - t))
          .addScaledVector(b, t * t),
      );
    }
  }
  path.push(pts[pts.length - 1]);
  return path;
}

interface SweepSection {
  /** Closed outline in the (side, up) plane of the path. */
  outline: Vec2[];
  /** Hard edges between outline sides, for box sections; round tubes blend. */
  hard: boolean;
}

function sweep(path: THREE.Vector3[], section: SweepSection, up: THREE.Vector3, scaleAt: (t: number) => number) {
  const out = new MeshWriter();
  const { outline, hard } = section;
  const count = outline.length;
  const lengths = [0];
  for (let i = 1; i < path.length; i++) lengths.push(lengths[i - 1] + path[i].distanceTo(path[i - 1]));
  const total = lengths[lengths.length - 1] || 1;
  const perimeter = [0];
  for (let k = 1; k <= count; k++) {
    const [x0, y0] = outline[k - 1];
    const [x1, y1] = outline[k % count];
    perimeter.push(perimeter[k - 1] + Math.hypot(x1 - x0, y1 - y0));
  }

  const rings: { p: THREE.Vector3; side: THREE.Vector3; top: THREE.Vector3; tangent: THREE.Vector3; scale: number }[] = [];
  let reference = up.clone();
  for (let i = 0; i < path.length; i++) {
    const back = i > 0 ? path[i].clone().sub(path[i - 1]).normalize() : null;
    const ahead = i < path.length - 1 ? path[i + 1].clone().sub(path[i]).normalize() : null;
    const tangent = back && ahead ? back.add(ahead).normalize() : (back ?? ahead)!;
    if (Math.abs(reference.dot(tangent)) > 0.98) reference = AXES[Math.abs(tangent.z) < 0.7 ? 2 : 0].clone();
    const side = reference.clone().cross(tangent).normalize();
    const top = tangent.clone().cross(side).normalize();
    reference = top.clone();
    rings.push({ p: path[i], side, top, tangent, scale: scaleAt(lengths[i] / total) });
  }

  const place = (i: number, k: number) => {
    const { p, side, top, scale } = rings[i];
    const [x, y] = outline[k % count];
    return p.clone().addScaledVector(side, x * scale).addScaledVector(top, y * scale);
  };
  const facing = (i: number, x: number, y: number) =>
    rings[i].side.clone().multiplyScalar(x).addScaledVector(rings[i].top, y).normalize();
  const edgeNormal = (k: number): Vec2 => {
    const [x0, y0] = outline[k % count];
    const [x1, y1] = outline[(k + 1) % count];
    return [y1 - y0, x0 - x1];
  };

  for (let k = 0; k < count; k++) {
    const flat = edgeNormal(k);
    let prev: [number, number] | null = null;
    for (let i = 0; i < path.length; i++) {
      const n0 = hard ? flat : outline[k];
      const n1 = hard ? flat : outline[(k + 1) % count];
      const a = out.vertex(place(i, k), facing(i, n0[0], n0[1]), perimeter[k], lengths[i]);
      const b = out.vertex(place(i, k + 1), facing(i, n1[0], n1[1]), perimeter[k + 1], lengths[i]);
      if (prev) out.quad(prev[0], prev[1], b, a);
      prev = [a, b];
    }
  }
  for (const i of [0, path.length - 1]) {
    const n = rings[i].tangent.clone().multiplyScalar(i === 0 ? -1 : 1);
    const centre = out.vertex(rings[i].p, n, 0, 0);
    let prev = out.vertex(place(i, 0), n, outline[0][0], outline[0][1]);
    for (let k = 1; k <= count; k++) {
      const [x, y] = outline[k % count];
      const next = out.vertex(place(i, k), n, x, y);
      out.triangle(centre, prev, next);
      prev = next;
    }
  }
  return out.build();
}

/** Round tube along a polyline, its corners bent to radius ~`corner`. `taper` scales the far end. */
export function tube(points: readonly Vec3[], radius: number, sides = 8, corner = 0, taper = 1): THREE.BufferGeometry {
  const outline: Vec2[] = [];
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    outline.push([Math.cos(a) * radius, Math.sin(a) * radius]);
  }
  return sweep(filletPath(points, corner, 4), { outline, hard: false }, AXES[1], (t) => 1 + (taper - 1) * t);
}

/**
 * Box-section beam along a polyline, `w` across and `h` tall (measured along `up`), with chamfered edges.
 */
export function beam(
  points: readonly Vec3[],
  w: number,
  h: number,
  opts: { corner?: number; taper?: number; up?: Vec3; bevel?: number } = {},
): THREE.BufferGeometry {
  const x = w / 2;
  const y = h / 2;
  const c = Math.min(opts.bevel ?? 0.012, x * 0.6, y * 0.6);
  const outline: Vec2[] = [
    [x, -y + c],
    [x, y - c],
    [x - c, y],
    [-x + c, y],
    [-x, y - c],
    [-x, -y + c],
    [-x + c, -y],
    [x - c, -y],
  ];
  const taper = opts.taper ?? 1;
  const path = filletPath(points, opts.corner ?? 0, 4);
  return sweep(path, { outline, hard: true }, new THREE.Vector3(...(opts.up ?? [0, 1, 0])), (t) => 1 + (taper - 1) * t);
}

/**
 * Faceted shell from shared vertices: every face is planar-shaded, as folded panels are. Faces list
 * vertex indices in order round the outline; `inside` is any point within the shell, which the normals face away from.
 */
export function facets(vertices: readonly Vec3[], faces: readonly (readonly number[])[], inside: Vec3): THREE.BufferGeometry {
  const out = new MeshWriter();
  const centre = new THREE.Vector3(...inside);
  for (const face of faces) {
    const pts = face.map((i) => new THREE.Vector3(...vertices[i]));
    const n = new THREE.Vector3();
    for (let i = 1; i < pts.length - 1; i++) {
      n.add(pts[i].clone().sub(pts[0]).cross(pts[i + 1].clone().sub(pts[0])));
    }
    n.normalize();
    const mid = pts.reduce((m, q) => m.add(q), new THREE.Vector3()).divideScalar(pts.length);
    if (n.dot(mid.clone().sub(centre)) < 0) n.negate();
    // Texture frame: v follows world up as far as the face allows.
    const v = AXES[Math.abs(n.y) > 0.95 ? 2 : 1].clone();
    v.addScaledVector(n, -v.dot(n)).normalize();
    const u = v.clone().cross(n);
    const ids = pts.map((q) => out.vertex(q, n, q.dot(u), q.dot(v)));
    const hub = out.vertex(mid, n, mid.dot(u), mid.dot(v));
    for (let i = 0; i < ids.length; i++) out.triangle(hub, ids[i], ids[(i + 1) % ids.length]);
  }
  return out.build();
}

/** Rectangle facing +Z with 0..1 UVs, for placards and other artwork. */
export function card(w: number, h: number): THREE.BufferGeometry {
  return new THREE.PlaneGeometry(w, h);
}
