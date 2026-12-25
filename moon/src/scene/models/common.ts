import * as THREE from 'three';
import { matrixAt, type PartBuilder } from '../build';
import { mat } from '../materials';
import { glowTexture, padTexture, treadTrackTexture } from '../textures';
import type { ModelContext } from './types';

export const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
export const TAU = Math.PI * 2;

// ---------------------------------------------------------------------------
// Pick proxies

/** Invisible box pick hull centred at (x, y, z). */
export function proxyBox(b: PartBuilder, w: number, h: number, d: number, x = 0, y = h / 2, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d));
  m.position.set(x, y, z);
  return b.proxy(m);
}

/** Invisible upright cylinder pick hull whose base sits at `y0`. */
export function proxyCyl(b: PartBuilder, radius: number, height: number, y0 = 0, x = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, 10));
  m.position.set(x, y0 + height / 2, z);
  return b.proxy(m);
}

// ---------------------------------------------------------------------------
// Shared parts

/** Parabolic dish opening toward +Y. The material is made double-sided. */
export function dish(radius: number, depth: number, material: THREE.Material, segments = 32): THREE.Mesh {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 12; i++) {
    const r = (i / 12) * radius;
    pts.push(new THREE.Vector2(r, depth * (r / radius) ** 2));
  }
  material.side = THREE.DoubleSide;
  return new THREE.Mesh(new THREE.LatheGeometry(pts, segments), material);
}

/** Rocket engine bell opening toward -Y, throat at the local origin. Double-sided. */
export function engineBell(exitRadius: number, throatRadius: number, length: number, material: THREE.Material, segments = 24) {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    // Rao-style bell: fast expansion near the throat, flattening toward the exit.
    const r = throatRadius + (exitRadius - throatRadius) * Math.pow(t, 0.55);
    pts.push(new THREE.Vector2(r, -t * length));
  }
  material.side = THREE.DoubleSide;
  return new THREE.Mesh(new THREE.LatheGeometry(pts, segments), material);
}

/** What burning propellants look like in a vacuum: hydrogen, methane and storable propellants. */
export const EXHAUST = { hydrolox: 0x9fb8ff, methalox: 0xa79cff, storable: 0xffc7a0 };

/** Height of the finished landing-pad surface above the graded ground. Footpads rest here. */
export const PAD_Y = 0.06;

/**
 * Sintered-regolith landing pad, flush with the graded ground: paver joints, a scorched centre, a
 * dust-feathered rim and low edge lights that chase (one InstancedMesh, animated per-instance colour).
 * The berm around it is part of the terrain itself.
 */
export function landingPad(b: PartBuilder, radius: number, lightColor: number) {
  const disc = new THREE.Mesh(
    new THREE.CircleGeometry(radius * 1.12, 96),
    mat.regolith({
      map: padTexture(),
      color: 0xffffff,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }, 1.8),
  );
  disc.rotation.x = -Math.PI / 2;
  disc.position.y = PAD_Y;
  disc.userData.decor = true;
  disc.userData.noPick = true;
  disc.renderOrder = 1;
  b.attach(disc, { cast: false });

  const n = Math.max(10, Math.round(radius * 0.7));
  const base = new THREE.Color(lightColor);
  const housing = mat.dark({ metalness: 0.4 });
  const lightMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const bodies: THREE.Matrix4[] = [];
  const lenses: THREE.Matrix4[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const x = Math.cos(a) * radius * 0.985;
    const z = Math.sin(a) * radius * 0.985;
    bodies.push(matrixAt(x, PAD_Y + 0.07, z));
    lenses.push(matrixAt(x, PAD_Y + 0.17, z));
  }
  b.instances(new THREE.CylinderGeometry(0.11, 0.16, 0.16, 10), housing, bodies, { detail: true, cast: false });
  const lights = b.instances(new THREE.SphereGeometry(0.085, 8, 6), lightMat, lenses, { cast: false });
  const tmp = new THREE.Color();
  const update = (t: number) => {
    const head = (t * 5) % n;
    for (let i = 0; i < n; i++) {
      const d = Math.min(Math.abs(i - head), n - Math.abs(i - head));
      const k = Math.max(0, 1 - d / 2.5);
      lights.setColorAt(i, tmp.copy(base).multiplyScalar(0.6 + k * 4));
    }
    if (lights.instanceColor) lights.instanceColor.needsUpdate = true;
  };
  update(0);
  return { update };
}

/** Soft pool of lamplight on the ground, for floodlights and headlights (there is no air to light up). */
export function lightPool(color: number, rx: number, rz: number, opacity = 0.35): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(rx * 2, rz * 2);
  geo.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({
      map: glowTexture(),
      color,
      opacity,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }),
  );
  m.userData.noPick = true;
  m.userData.cast = false;
  m.renderOrder = 2;
  return m;
}

/**
 * Wheel tracks pressed into the regolith along a closed drive loop. `path(s)` returns the local
 * XZ centre-line for s in [0, 1). The ribbon is draped on the terrain and marked as decor, so it
 * is hidden while the asset is still a hologram.
 */
export function trackRibbon(
  ctx: ModelContext,
  path: (s: number) => { x: number; z: number },
  opts: { width: number; samples?: number; lift?: number; opacity?: number },
): THREE.Mesh {
  const n = opts.samples ?? 160;
  const half = opts.width / 2;
  const lift = opts.lift ?? 0.09;
  const pos = new Float32Array((n + 1) * 2 * 3);
  const uv = new Float32Array((n + 1) * 2 * 2);
  const index: number[] = [];
  let dist = 0;
  let prev = path(0);
  for (let i = 0; i <= n; i++) {
    const p = path((i % n) / n);
    const q = path(((i + 1) % n) / n);
    const o = path((i - 1 + n) % n / n);
    let tx = q.x - o.x;
    let tz = q.z - o.z;
    const len = Math.hypot(tx, tz) || 1;
    tx /= len;
    tz /= len;
    dist += Math.hypot(p.x - prev.x, p.z - prev.z);
    prev = p;
    for (let side = 0; side < 2; side++) {
      const s = side === 0 ? -1 : 1;
      const x = p.x - tz * half * s;
      const z = p.z + tx * half * s;
      const k = (i * 2 + side) * 3;
      pos[k] = x;
      pos[k + 1] = ctx.groundLocal(x, z) + lift;
      pos[k + 2] = z;
      uv[(i * 2 + side) * 2] = side;
      uv[(i * 2 + side) * 2 + 1] = dist / opts.width;
    }
    if (i < n) {
      const a = i * 2;
      index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({
      map: treadTrackTexture(),
      color: 0xffffff,
      roughness: 1,
      metalness: 0,
      transparent: true,
      opacity: opts.opacity ?? 0.85,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      envMapIntensity: 0,
    }),
  );
  mesh.userData.decor = true;
  mesh.userData.noPick = true;
  mesh.userData.cast = false;
  mesh.renderOrder = 1;
  return mesh;
}
