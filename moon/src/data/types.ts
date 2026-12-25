export type StatusId = 'flown' | 'hardware-in-test' | 'contracted' | 'planned';
export type CategoryId = 'landers' | 'habitats' | 'power' | 'mobility' | 'comms';
export type ModelId =
  | 'starship-hls'
  | 'blue-moon-mk2'
  | 'blue-moon-mk1'
  | 'griffin-flip'
  | 'im4-drill'
  | 'ltv'
  | 'moonfall'
  | 'comms'
  | 'solar-rtg'
  | 'reactor'
  | 'habitat'
  | 'cruiser';

export interface SourceLink {
  label: string;
  url: string;
}

export interface Phase {
  id: number;
  name: string;
  title: string;
  startYear: number;
  endYear: number;
  color: string;
  description: string;
}

export interface Category {
  id: CategoryId;
  label: string;
}

export interface Status {
  id: StatusId;
  label: string;
  color: string;
}

export interface XZ {
  x: number;
  z: number;
}

export interface MoonAsset {
  id: string;
  name: string;
  shortName: string;
  model: ModelId;
  category: CategoryId;
  phases: number[];
  status: StatusId;
  contractors: string[];
  targetTimeframe: string;
  /** Decimal year when the asset appears on the surface in "Build by year" mode. */
  arrivalYear: number;
  site: string;
  position: XZ;
  rotationDeg: number;
  labelHeight: number;
  focusDistance: number;
  description: string;
  latestUpdate: { date: string; text: string };
  specs: { label: string; value: string }[];
  sources: SourceLink[];
}

export interface CraterFeature {
  id: string;
  name: string;
  type: 'crater';
  x: number;
  z: number;
  radius: number;
  depth: number;
  rimHeight: number;
  description: string;
}

export interface RidgeFeature {
  id: string;
  name: string;
  type: 'ridge';
  x: number;
  z: number;
  x2: number;
  z2: number;
  width: number;
  height: number;
  description: string;
}

export interface MesaFeature {
  id: string;
  name: string;
  type: 'mesa';
  x: number;
  z: number;
  radius: number;
  height: number;
  description: string;
}

export type TerrainFeature = (CraterFeature | RidgeFeature | MesaFeature) & {
  /** Where its name stands on the map, if not in the middle. */
  label?: XZ;
};

export interface CameraPose {
  target: XZ;
  distance: number;
  azimuthDeg: number;
  elevationDeg: number;
}

export interface CameraView extends CameraPose {
  id: string;
  label: string;
  /** What its button says where there is little room, if the label is long. */
  short?: string;
  /** Where to stand instead when the window is upright, as on a phone. */
  portrait?: CameraPose;
}

export interface TimelineEntry {
  year: number;
  label: string;
  detail: string;
  assetId?: string;
}

export interface NewsUpdate {
  id: string;
  /** "YYYY-MM-DD" for a dated item, or "YYYY-MM" when only the month is known. */
  date: string;
  title: string;
  summary: string;
  category: CategoryId;
  assetIds: string[];
  source: SourceLink;
  /** Optional bullet list of what changed in the data set with this update. */
  changes?: string[];
}

export interface MoonBaseData {
  $schemaVersion: number;
  /** ISO date (YYYY-MM-DD) of the last data refresh. */
  lastUpdated: string;
  meta: {
    title: string;
    subtitle: string;
    disclaimer: string;
    /** Where the code of the game is published. */
    sourceCode: string;
    primarySources: SourceLink[];
  };
  timelineRange: { start: number; end: number };
  phases: Phase[];
  categories: Category[];
  statuses: Status[];
  environment: {
    sunAzimuthDeg: number;
    sunElevationDeg: number;
    earthAzimuthDeg: number;
    earthElevationDeg: number;
  };
  terrain: {
    size: number;
    seed: number;
    features: TerrainFeature[];
  };
  views: CameraView[];
  assets: MoonAsset[];
  timeline: TimelineEntry[];
  updates: NewsUpdate[];
}
