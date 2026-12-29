import * as THREE from 'three';
import { EARTH_RADIUS_KM, MAP_W, FP_RINGS, FP_PTS, TWO_PI } from '../constants';

export const FP_VERTICES = (FP_RINGS + 1) * FP_PTS;
export const FP_INDICES = FP_RINGS * FP_PTS * 6;

// Reusable temporaries — avoid per-call allocations
const _sNorm = new THREE.Vector3();
const _up = new THREE.Vector3();
const _u = new THREE.Vector3();
const _v = new THREE.Vector3();

// Pre-computed sin/cos table for azimuth angles (FP_PTS points around circle)
const _cosAlpha = new Float32Array(FP_PTS + 1);
const _sinAlpha = new Float32Array(FP_PTS + 1);
for (let k = 0; k <= FP_PTS; k++) {
  const alpha = (TWO_PI * k) / FP_PTS;
  _cosAlpha[k] = Math.cos(alpha);
  _sinAlpha[k] = Math.sin(alpha);
}

// One scratch grid shared by the globe and the map. Each call overwrites
// every coordinate, so the map can project the points in place.
type Grid = { x: number; y: number; z: number }[][];
let grid: Grid | undefined;

export function computeFootprintGrid(satPos: THREE.Vector3): Grid | null {
  const r = satPos.length();
  if (r <= EARTH_RADIUS_KM) return null;
  grid ??= Array.from({ length: FP_RINGS + 1 }, () =>
    Array.from({ length: FP_PTS }, () => ({ x: 0, y: 0, z: 0 }))
  );

  const theta = Math.acos(EARTH_RADIUS_KM / r);
  _sNorm.copy(satPos).normalize();

  if (Math.abs(_sNorm.y) > 0.99) _up.set(1, 0, 0); else _up.set(0, 1, 0);
  _u.crossVectors(_up, _sNorm).normalize();
  _v.crossVectors(_sNorm, _u);

  const snx = _sNorm.x, sny = _sNorm.y, snz = _sNorm.z;
  const ux = _u.x, uy = _u.y, uz = _u.z;
  const vx = _v.x, vy = _v.y, vz = _v.z;

  for (let i = 0; i <= FP_RINGS; i++) {
    const a = theta * (i / FP_RINGS);
    const dPlane = EARTH_RADIUS_KM * Math.cos(a);
    const rCircle = EARTH_RADIUS_KM * Math.sin(a);
    const ring = grid[i];
    for (let k = 0; k < FP_PTS; k++) {
      const pt = ring[k];
      pt.x = snx * dPlane + ux * _cosAlpha[k] * rCircle + vx * _sinAlpha[k] * rCircle;
      pt.y = sny * dPlane + uy * _cosAlpha[k] * rCircle + vy * _sinAlpha[k] * rCircle;
      pt.z = snz * dPlane + uz * _cosAlpha[k] * rCircle + vz * _sinAlpha[k] * rCircle;
    }
  }

  return grid;
}

/** Preserve the winding and diagonals of the two triangles per cell.
 * The globe shares a static index. On the map, use adjacent copies of
 * existing vertices to close the footprint across the date line. */
export function writeFootprintIndices(
  indices: Uint16Array | Uint32Array, offset: number, base: number, projected?: Grid, copy = 0,
): number {
  for (let i = 0; i < FP_RINGS; i++) {
    for (let k = 0; k < FP_PTS; k++) {
      const next = (k + 1) % FP_PTS;
      const a = base + k;
      let b = base + next, c = a + FP_PTS, d = b + FP_PTS;
      if (projected) {
        const inner = projected[i], outer = projected[i + 1];
        const x = inner[k].x, xb = inner[next].x, xc = outer[k].x, xd = outer[next].x;
        if (Math.max(x, xb, xc, xd) - Math.min(x, xb, xc, xd) > MAP_W * 0.4) {
          const sb = Math.round((x - xb) / MAP_W);
          const sc = Math.round((x - xc) / MAP_W);
          const sd = Math.round((x - xd) / MAP_W);
          // Don't index outside this satellite's three copies or span a pole.
          if (Math.abs(copy + sb) > 1 || Math.abs(copy + sc) > 1 || Math.abs(copy + sd) > 1) continue;
          const bx = xb + sb * MAP_W, cx = xc + sc * MAP_W, dx = xd + sd * MAP_W;
          if (Math.max(x, bx, cx, dx) - Math.min(x, bx, cx, dx) > MAP_W * 0.4) continue;
          b += sb * FP_VERTICES;
          c += sc * FP_VERTICES;
          d += sd * FP_VERTICES;
        }
      }
      indices[offset++] = a;
      indices[offset++] = c;
      indices[offset++] = b;
      indices[offset++] = b;
      indices[offset++] = c;
      indices[offset++] = d;
    }
    base += FP_PTS;
  }
  return offset;
}
