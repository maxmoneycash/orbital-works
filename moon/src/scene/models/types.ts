import type * as THREE from 'three';

export interface ModelContext {
  /** Ground height in the asset's local frame (relative to its origin). */
  groundLocal(lx: number, lz: number): number;
  /** Converts a world XZ to the asset's local frame. */
  worldToLocal(x: number, z: number): { x: number; z: number };
  /** World XZ of another asset in the data set, if present. */
  assetPosition(id: string): { x: number; z: number } | undefined;
  /** Sun direction in the asset's local frame. */
  sunLocal: THREE.Vector3;
  /** True on phones and other constrained devices: prefer fewer segments and instances. */
  lowPower: boolean;
}

/** What a lander needs to fly its touchdown. Positions are in the frame of `body`. */
export interface LanderSpec {
  /** Everything that flies; it stands where it was built once it has landed. */
  body: THREE.Object3D;
  /** Exit of each running engine; `axis` is where the exhaust goes, straight down if left out. */
  nozzles: { at: THREE.Vector3; radius: number; axis?: THREE.Vector3 }[];
  /** Colour of the exhaust. */
  tint: number;
  /** Scale of the approach and of the dust: 1 for a robotic cargo lander. */
  size: number;
  /** Cargo, crew and rovers that are only there after the landing. */
  unloaded?: THREE.Object3D[];
}

export interface BuiltModel {
  root: THREE.Group;
  update(t: number, dt: number): void;
  /** Approximate footprint radius, used for the selection ring. */
  radius: number;
  /** Groups of fine detail (from `PartBuilder.build()`), hidden when the camera is far away. */
  detail?: THREE.Object3D[];
  /** Keep animating while the footprint is off-screen (e.g. the model owns an orbiting relay). */
  alwaysUpdate?: boolean;
  /** Set on hardware that arrives under its own power. */
  lander?: LanderSpec;
}
