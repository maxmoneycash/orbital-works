import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import type { AntiAliasing } from '../graphics';

export class PostProcessing {
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private smaaPass: SMAAPass;
  /**
   * Ambient occlusion, made on first use: the soft contact shade where parts
   * meet, which is most of what makes close-up hardware read as physical.
   * Off unless asked for (the Roman story's close shots).
   */
  private aoPass: GTAOPass | null = null;
  private aoType: typeof GTAOPass | 'idle' | 'loading' | 'failed' = 'idle';
  private aoRequested = false;

  constructor(
    renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    private camera: THREE.Camera
  ) {
    this.composer = new EffectComposer(renderer);
    this.composer.addPass(new RenderPass(scene, camera));

    // Half-resolution bloom for performance
    const w = Math.round(window.innerWidth / 2);
    const h = Math.round(window.innerHeight / 2);
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(w, h),
      0.6,   // strength
      0.2,   // radius
      0.95   // threshold
    );
    this.composer.addPass(this.bloomPass);

    this.smaaPass = new SMAAPass(window.innerWidth, window.innerHeight);
    this.smaaPass.enabled = false;
    this.composer.addPass(this.smaaPass);

    this.composer.addPass(new OutputPass());
  }

  setSize(width: number, height: number) {
    this.composer.setSize(width, height);
    this.bloomPass.resolution.set(Math.round(width / 2), Math.round(height / 2));
    this.smaaPass.setSize(width, height);
  }

  setPixelRatio(ratio: number) {
    this.composer.setPixelRatio(ratio);
  }

  /** Detach the lost context's dispose listeners before the next resize.
   * Keep the passes and their shared fullscreen geometry intact. */
  releaseTargets() {
    const bloom = this.bloomPass, aa = this.smaaPass, ao = this.aoPass;
    for (const target of [
      this.composer.renderTarget1, this.composer.renderTarget2,
      bloom.renderTargetBright, ...bloom.renderTargetsHorizontal, ...bloom.renderTargetsVertical,
      aa.edgesRT, aa.weightsRT,
    ]) target.dispose();
    if (ao) {
      ao.gtaoRenderTarget.dispose();
      ao.pdRenderTarget.dispose();
      if ('normalRenderTarget' in ao && ao.normalRenderTarget instanceof THREE.WebGLRenderTarget) {
        ao.normalRenderTarget.dispose();
      }
    }
  }

  render() {
    this.composer.render();
  }

  /** Fetch the shaders alongside Roman. Only a live close-up frame may
   * allocate render targets, so an interrupted flight can't turn AO on. */
  prepareAO() {
    if (this.aoType !== 'idle') return;
    this.aoType = 'loading';
    void import('three/examples/jsm/postprocessing/GTAOPass.js').then(
      ({ GTAOPass }) => { this.aoType = GTAOPass; },
      (error) => { this.aoType = 'failed'; console.warn('Ambient occlusion unavailable', error); },
    );
  }

  /** Ambient occlusion over `radius` world units, or off. */
  setAO(on: boolean, radius = 0.01) {
    if (!on) {
      this.aoRequested = false;
      if (this.aoPass) this.aoPass.enabled = false;
      return;
    }
    if (!this.aoPass) {
      // Retry a failed import on a fresh approach, never on every frame.
      if (!this.aoRequested) {
        this.aoRequested = true;
        if (this.aoType === 'failed') this.aoType = 'idle';
        this.prepareAO();
      }
      if (typeof this.aoType !== 'function') return;
      const size = new THREE.Vector2();
      this.composer.renderer.getSize(size);
      this.aoPass = new this.aoType(this.scene, this.camera, size.x, size.y);
      this.aoPass.output = this.aoType.OUTPUT.Default;
      this.composer.insertPass(this.aoPass, 1);
      this.composer.setSize(size.x, size.y);
    }
    this.aoPass.enabled = true;
    this.aoPass.blendIntensity = 1;
    this.aoPass.updateGtaoMaterial({ radius, distanceExponent: 1.6, thickness: radius * 0.6, scale: 1.15, samples: 16 });
    this.aoPass.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
  }

  setBloomEnabled(on: boolean) {
    this.bloomPass.enabled = on;
  }

  setAntiAliasing(mode: AntiAliasing) {
    this.smaaPass.enabled = mode === 'smaa';
  }

  get bloomStrength(): number { return this.bloomPass.strength; }
  set bloomStrength(v: number) { this.bloomPass.strength = v; }
  get bloomRadius(): number { return this.bloomPass.radius; }
  set bloomRadius(v: number) { this.bloomPass.radius = v; }
  get bloomThreshold(): number { return this.bloomPass.threshold; }
  set bloomThreshold(v: number) { this.bloomPass.threshold = v; }
}
