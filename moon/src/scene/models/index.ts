import type { ModelId } from '../../data/types';
import { comms, moonfall } from './comms';
import { habitat } from './habitat';
import { blueMoonMk1, blueMoonMk2, im4 } from './landers';
import { reactor, solarRtg } from './power';
import { cruiser, griffin, ltv } from './rovers';
import { starship } from './starship';
import type { BuiltModel, ModelContext } from './types';

export type { BuiltModel, ModelContext } from './types';

export function buildModel(id: ModelId, ctx: ModelContext): BuiltModel {
  switch (id) {
    case 'starship-hls':
      return starship(ctx);
    case 'blue-moon-mk2':
      return blueMoonMk2(ctx);
    case 'blue-moon-mk1':
      return blueMoonMk1(ctx);
    case 'griffin-flip':
      return griffin(ctx);
    case 'im4-drill':
      return im4(ctx);
    case 'ltv':
      return ltv(ctx);
    case 'moonfall':
      return moonfall(ctx);
    case 'comms':
      return comms(ctx);
    case 'solar-rtg':
      return solarRtg(ctx);
    case 'reactor':
      return reactor(ctx);
    case 'habitat':
      return habitat(ctx);
    case 'cruiser':
      return cruiser(ctx);
  }
}

/** How the ground is prepared under each model; the terrain grades itself to match. */
export interface SiteSpec {
  /** The ground is exactly level (local y = 0) out to this radius, in metres. */
  flat: number;
  /** The graded ground has blended back into the natural slope at this radius. */
  blend: number;
  /** Landing sites: radius of the sintered pad. The terrain adds a plume-scoured halo and a low berm. */
  pad?: number;
}

export const SITES: Record<ModelId, SiteSpec> = {
  'starship-hls': { flat: 40, blend: 92, pad: 34 },
  'blue-moon-mk2': { flat: 28, blend: 70, pad: 24 },
  'blue-moon-mk1': { flat: 13, blend: 42, pad: 9 },
  'griffin-flip': { flat: 17, blend: 48, pad: 11 },
  'im4-drill': { flat: 13, blend: 44, pad: 9 },
  ltv: { flat: 16, blend: 46 },
  moonfall: { flat: 13, blend: 36 },
  comms: { flat: 14, blend: 44 },
  'solar-rtg': { flat: 24, blend: 62 },
  reactor: { flat: 24, blend: 58 },
  habitat: { flat: 20, blend: 52 },
  cruiser: { flat: 16, blend: 54 },
};
