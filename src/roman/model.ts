/**
 * Loading and indexing the Roman model for the explorer.
 *
 * The .glb comes out of scripts/roman (npm run roman:glb). Every mesh carries
 * `userData.subsystem` and `userData.part` extras; the parts that fold for
 * launch carry `deploy_axis` and `stowed_deg`, with their origin already on
 * the hinge. glTF is Y-up, so the observatory's long axis is +Y here, from the
 * launch adapter at y = 0 to the aperture cover's rim at y ≈ 12.70, and the
 * sun side (Blender −Y) is +Z.
 */
import * as THREE from 'three';
import { afterVisible } from '../world/visible-time';

export const MODEL_URL = `${import.meta.env.BASE_URL}models/roman.glb`;
export const LENGTH = 12.7;

export interface Deployable {
  node: THREE.Object3D;
  axis: 'x' | 'y' | 'z';
  /** Radians, from the deployed pose as built. */
  stowed: number;
  base: number;
}

export interface RomanModel {
  root: THREE.Object3D;
  meshes: THREE.Mesh[];
  bySubsystem: Map<string, THREE.Mesh[]>;
  byPart: Map<string, THREE.Mesh>;
  deployables: Deployable[];
  /** Parent pivot of the aperture cover; its origin is the cover's base. */
  dac: THREE.Object3D | null;
  detectors: THREE.Mesh[];
  /** Uniforms shared by every detector's sky projection. */
  sky: { map: { value: THREE.Texture | null }; vp: { value: THREE.Matrix4 }; gain: { value: number } };
}

export const subsystemOf = (o: THREE.Object3D | null): string | null => {
  for (let n = o; n; n = n.parent) if (typeof n.userData?.subsystem === 'string') return n.userData.subsystem;
  return null;
};
export const partOf = (o: THREE.Object3D | null): string | null => {
  for (let n = o; n; n = n.parent) if (typeof n.userData?.part === 'string') return n.userData.part;
  return null;
};

let cached: Promise<RomanModel> | null = null;

export function loadRomanModel(): Promise<RomanModel> {
  cached ??= load().catch(error => {
    cached = null;
    throw error;
  });
  return cached;
}

async function load() {
  const controller = new AbortController();
  // A missing decoder can be rewritten to an HTML page. Feeding that to
  // a worker leaves every primitive waiting for a reply that never comes.
  async function get(url: string) {
    const response = await fetch(url, { signal: controller.signal });
    if (response.status !== 200 || /^text\/html\b/i.test(response.headers.get('content-type') ?? '')) {
      throw new Error('Missing Roman asset: ' + url);
    }
    return response;
  }

  // Bound the whole attempt, including a stalled body or a silent worker,
  // without consuming the visitor's allowance while the tab is hidden.
  let stop!: () => void;
  const deadline = new Promise<never>((_, reject) => {
    stop = afterVisible(document, 45_000, () => reject(new Error('Roman model timed out')));
  });
  try {
    const path = `${import.meta.env.BASE_URL}draco/`;
    const [{ decodeModel }, glb, wrapper, wasm] = await Promise.race([Promise.all([
      import('./model-detail'),
      get(MODEL_URL).then(r => r.arrayBuffer()),
      get(path + 'draco_wasm_wrapper.js').then(r => r.text()),
      get(path + 'draco_decoder.wasm').then(r => r.arrayBuffer()),
    ]), deadline]);
    const header = new DataView(glb);
    if (glb.byteLength < 12 || header.getUint32(0, true) !== 0x46546c67 || header.getUint32(8, true) !== glb.byteLength) {
      throw new Error('Incomplete Roman geometry');
    }
    return await decodeModel(glb, wrapper, wasm, deadline);
  } finally {
    stop();
    controller.abort();
  }
}

/** Exact world-space bounds of a set of meshes. */
export function boundsOf(meshes: THREE.Object3D[], out = new THREE.Box3()): THREE.Box3 {
  out.makeEmpty();
  const b = new THREE.Box3();
  for (const m of meshes) {
    m.updateWorldMatrix(true, false);
    out.union(b.setFromObject(m, true));
  }
  return out;
}
