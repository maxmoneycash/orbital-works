import { loadSetting, saveSetting } from '../storage';

export type QualityTier = 'performance' | 'balanced' | 'high';
export type QualitySetting = 'auto' | QualityTier;

export const QUALITY_SETTINGS: QualitySetting[] = ['auto', 'high', 'balanced', 'performance'];

export interface QualityProfile {
  tier: QualityTier;
  /** Renderer pixel ratio after the tier cap and the governor's scale. */
  pixelRatio: number;
  shadowMapSize: number;
  bloom: boolean;
  /** MSAA samples on the HDR render target. */
  msaa: number;
  /** Fraction of the rocks that is drawn. */
  boulders: number;
  /** Mesh fineness of the terrain: quads between the camera and the edge of each level. */
  terrainDetail: number;
  /** Multiplier on the distance at which fine model detail is hidden. */
  detailScale: number;
}

type TierSpec = Omit<QualityProfile, 'tier' | 'pixelRatio'> & { pixelRatioCap: number };

const TIERS: Record<QualityTier, { desktop: TierSpec; mobile: TierSpec }> = {
  high: {
    desktop: { pixelRatioCap: 2, shadowMapSize: 4096, bloom: true, msaa: 4, boulders: 1, terrainDetail: 140, detailScale: 1.3 },
    mobile: { pixelRatioCap: 2, shadowMapSize: 2048, bloom: true, msaa: 4, boulders: 1, terrainDetail: 140, detailScale: 1.1 },
  },
  balanced: {
    desktop: { pixelRatioCap: 1.5, shadowMapSize: 2048, bloom: true, msaa: 4, boulders: 0.7, terrainDetail: 110, detailScale: 1 },
    mobile: { pixelRatioCap: 1.5, shadowMapSize: 1024, bloom: true, msaa: 2, boulders: 0.7, terrainDetail: 110, detailScale: 0.85 },
  },
  performance: {
    desktop: { pixelRatioCap: 1, shadowMapSize: 1024, bloom: false, msaa: 0, boulders: 0.35, terrainDetail: 80, detailScale: 0.6 },
    mobile: { pixelRatioCap: 1, shadowMapSize: 1024, bloom: false, msaa: 0, boulders: 0.35, terrainDetail: 80, detailScale: 0.5 },
  },
};

const ORDER: QualityTier[] = ['performance', 'balanced', 'high'];
const SCALES = [1, 0.85, 0.7];
const STORAGE_KEY = 'graphics';
/** Where Auto settled last time on this device, so the next visit starts there. */
const AUTO_KEY = 'graphics-auto';

/** Average frame time (ms) above which the governor steps quality down, unless the display is slower still. */
const SLOW_MS = 22;
const WINDOW_MS = 2000;
/** Ignored after every start or tier change while shaders compile and buffers upload. */
const GRACE_MS = 3000;
/** A longer gap is a hidden tab or a sleeping laptop, not a slow frame. */
const PAUSE_MS = 1000;
/** Frames left undrawn to time the display itself; the first few still wait for earlier work. */
const PROBE_FRAMES = 9;
const PROBE_SETTLE = 4;
/** How long (ms) a measured refresh interval is trusted before it is measured again. */
const PROBE_TRUST = 60_000;

/**
 * Picks a graphics tier and, in Auto mode, governs it by measured frame time: when the 2 s average
 * exceeds ~22 ms it lowers the pixel ratio and then the tier, faster the further off it is.
 *
 * A battery saver or a slow display can hold frames back just like a slow graphics chip. So before
 * giving anything up, a few frames are left undrawn: if they come no faster, quality is not the cause.
 *
 * Frames are locked to the display, so spare capacity cannot be measured. Once frames have kept up
 * with the display for a while, Auto tries one step up instead; if that turns out too slow it steps
 * back and waits twice as long before the next try. An explicit tier is never changed.
 */
export class QualityManager {
  setting: QualitySetting;
  private tier: QualityTier;
  private scaleIndex = 0;
  private acc = 0;
  private frames = 0;
  /** The display's own refresh interval, as far as it is known: measured, or the best window average since. */
  private refresh = 1000 / 60;
  private probe: number[] | null = null;
  /** Milliseconds of frames since the refresh interval was last measured. */
  private probeAge = Infinity;
  /** How old a measurement may get while a slow display excuses slow frames; doubles with every check. */
  private trust = PROBE_TRUST;
  private steadyWindows = 0;
  private slowWindows = 0;
  private grace = 0;
  /** Steady windows required before trying a step up; doubles after every forced step down. */
  private patience = 4;
  private readonly ceiling: QualityTier;
  lastAverageMs = 0;

  constructor(
    private mobile: boolean,
    private onChange: (profile: QualityProfile) => void,
  ) {
    const saved = loadSetting<QualitySetting>(STORAGE_KEY, 'auto');
    this.setting = QUALITY_SETTINGS.includes(saved) ? saved : 'auto';
    this.ceiling = this.initialAutoTier();
    this.tier = this.setting === 'auto' ? this.ceiling : this.setting;
    if (this.setting === 'auto') this.restoreAuto();
  }

  /** True while the display is being timed: skip drawing, the last picture stays up. */
  get probing(): boolean {
    return this.probe !== null;
  }

  private initialAutoTier(): QualityTier {
    const dpr = window.devicePixelRatio || 1;
    const cores = navigator.hardwareConcurrency || 4;
    if (this.mobile) return cores >= 8 && dpr <= 3 ? 'balanced' : 'performance';
    if (cores <= 4) return 'balanced';
    // Very dense displays push four times the pixels of a 1080p panel.
    return dpr > 2.5 ? 'balanced' : 'high';
  }

  private restoreAuto() {
    const last = loadSetting<{ tier?: QualityTier; scale?: number }>(AUTO_KEY, {});
    const tier = ORDER.indexOf(last.tier as QualityTier);
    if (tier < 0 || tier > ORDER.indexOf(this.ceiling)) return;
    this.tier = ORDER[tier];
    if (last.scale === 1 || last.scale === 2) this.scaleIndex = last.scale;
  }

  get profile(): QualityProfile {
    const { pixelRatioCap, ...spec } = TIERS[this.tier][this.mobile ? 'mobile' : 'desktop'];
    const dpr = Math.min(window.devicePixelRatio || 1, pixelRatioCap);
    return { ...spec, tier: this.tier, pixelRatio: Math.max(0.6, dpr * SCALES[this.scaleIndex]) };
  }

  setSetting(setting: QualitySetting) {
    this.setting = setting;
    saveSetting(STORAGE_KEY, setting);
    this.tier = setting === 'auto' ? this.ceiling : setting;
    this.scaleIndex = 0;
    this.steadyWindows = 0;
    this.patience = 4;
    this.resetWindow();
    this.onChange(this.profile);
  }

  /** Call when rendering (re)starts or the tier changes: measurements restart after a short grace period. */
  resetWindow() {
    this.acc = 0;
    this.frames = 0;
    this.slowWindows = 0;
    this.probe = null;
    this.grace = GRACE_MS;
  }

  /** Feed the real frame interval (ms) once per rendered frame. */
  sample(frameMs: number) {
    if (frameMs > PAUSE_MS) return;
    this.probeAge += frameMs;
    if (this.probe) {
      this.probe.push(frameMs);
      if (this.probe.length === PROBE_FRAMES) this.finishProbe();
      return;
    }
    if (this.grace > 0) {
      this.grace -= frameMs;
      return;
    }
    this.acc += frameMs;
    this.frames++;
    if (this.acc < WINDOW_MS) return;
    const avg = this.acc / this.frames;
    this.lastAverageMs = avg;
    this.refresh = Math.min(this.refresh, avg);
    this.acc = 0;
    this.frames = 0;
    if (this.setting === 'auto') this.govern(avg);
  }

  private finishProbe() {
    const settled = this.probe!.slice(PROBE_SETTLE).sort((a, b) => a - b);
    this.refresh = settled[settled.length >> 1];
    this.probe = null;
    this.probeAge = 0;
    if (this.refresh * 1.3 <= SLOW_MS) this.trust = PROBE_TRUST;
    this.govern(this.lastAverageMs);
  }

  private govern(avg: number) {
    const slow = Math.max(SLOW_MS, this.refresh * 1.3);
    // Only a slow display excuses these frames, so check now and then that it still is one.
    if (avg > SLOW_MS && avg <= slow && this.probeAge > this.trust) {
      this.trust = Math.min(this.trust * 2, PROBE_TRUST * 8);
      this.probe = [];
      return;
    }
    if (avg > slow) {
      this.steadyWindows = 0;
      // Two slow windows in a row (4 s) before giving anything up, unless it is really struggling.
      if (++this.slowWindows < 2 && avg < slow * 2) return;
      if (this.probeAge > PROBE_TRUST) {
        this.probe = [];
        return;
      }
      const steps = avg > slow * 2 ? 3 : avg > slow * 1.4 ? 2 : 1;
      let changed = false;
      for (let i = 0; i < steps; i++) changed = this.stepDown() || changed;
      this.patience = Math.min(64, this.patience * 2);
      if (changed) this.apply();
      return;
    }
    this.slowWindows = 0;
    // Keeping pace with the display, or comfortably above 60 on a faster one.
    if (avg > Math.max(this.refresh * 1.12, 14)) {
      this.steadyWindows = 0;
    } else if (++this.steadyWindows >= this.patience) {
      this.steadyWindows = 0;
      if (this.stepUp()) this.apply();
    }
  }

  private apply() {
    saveSetting(AUTO_KEY, { tier: this.tier, scale: this.scaleIndex });
    this.resetWindow();
    this.onChange(this.profile);
  }

  private stepDown(): boolean {
    if (this.scaleIndex < SCALES.length - 1) {
      this.scaleIndex++;
      return true;
    }
    const i = ORDER.indexOf(this.tier);
    if (i === 0) return false;
    this.tier = ORDER[i - 1];
    this.scaleIndex = 0;
    return true;
  }

  private stepUp(): boolean {
    if (this.scaleIndex > 0) {
      this.scaleIndex--;
      return true;
    }
    const i = ORDER.indexOf(this.tier);
    if (i >= ORDER.indexOf(this.ceiling)) return false;
    this.tier = ORDER[i + 1];
    // Re-enter the higher tier at reduced resolution and earn full resolution separately.
    this.scaleIndex = SCALES.length - 1;
    return true;
  }
}
