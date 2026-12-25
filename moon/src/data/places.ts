import { data } from '.';
import type { CameraView, TerrainFeature, XZ } from './types';

/** The craters, the ridge and the mountain on the map. They are selected like assets, by an id of their own. */
export const placeById = new Map<string, TerrainFeature>(data.terrain.features.map((f) => [f.id, f]));

const KIND: Record<TerrainFeature['type'], string> = { crater: 'Crater', ridge: 'Ridge', mesa: 'Mountain' };

export const kindOf = (place: TerrainFeature): string => KIND[place.type];

export const middleOf = (f: TerrainFeature): XZ =>
  f.type === 'ridge' ? { x: (f.x + f.x2) / 2, z: (f.z + f.z2) / 2 } : f;

/**
 * Where to see a ridge from: at a slant, with the ground it links at both ends, or lengthwise when the window is
 * upright. Distances go by its length.
 */
export function viewOfRidge(f: Extract<TerrainFeature, { type: 'ridge' }>): CameraView {
  const length = Math.hypot(f.x2 - f.x, f.z2 - f.z);
  const lengthwise = (Math.atan2(f.x2 - f.x, f.z2 - f.z) * 180) / Math.PI;
  const target = middleOf(f);
  return {
    id: f.id,
    label: f.name,
    target,
    distance: length * 1.18,
    azimuthDeg: lengthwise - 40,
    elevationDeg: 34,
    portrait: { target, distance: length * 1.5, azimuthDeg: lengthwise, elevationDeg: 32 },
  };
}
