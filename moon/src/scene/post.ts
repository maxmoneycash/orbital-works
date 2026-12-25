import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const MIPS = 6;

/**
 * Layer of things so thin and soft that nobody sees at which resolution they are drawn, such as dust. They get a
 * target of their own with one pixel per CSS pixel and no multisampling, because layer upon layer of them over
 * the whole screen would cost more than everything else together.
 */
export const VEIL_LAYER = 1;

/** For materials on the veil layer. `uVeil` is zero while they are drawn with everything else. */
export const VEIL_UNIFORMS = {
  uSceneDepth: { value: null as THREE.Texture | null },
  /** The size of a pixel of the veil in the scene's texture, then near and far of the camera. */
  uVeil: { value: new THREE.Vector4() },
};

/** `float veilFade(float depth)`: 0 behind what stands in the scene, 1 in front of it; `depth` is the distance along the view axis. */
export const VEIL_GLSL = /* glsl */ `
uniform sampler2D uSceneDepth;
uniform vec4 uVeil;
float isInFront(vec2 at, float depth) {
  float z = texture2D(uSceneDepth, at).r;
  float scene = uVeil.z * uVeil.w / (uVeil.w - z * (uVeil.w - uVeil.z));
  return smoothstep(-0.05, 0.1, scene - depth);
}
float veilFade(float depth) {
  if (uVeil.x == 0.0) return 1.0;
  vec2 at = gl_FragCoord.xy * uVeil.xy;
  vec2 pixel = 1.0 / vec2(textureSize(uSceneDepth, 0));
  // Several tests make a soft edge. A pixel of the veil covers four of the scene, or else has only its neighbours.
  if (uVeil.x > 1.3 * pixel.x) {
    vec4 o = 0.25 * vec4(uVeil.xy, -uVeil.xy);
    return 0.25 * (isInFront(at + o.xy, depth) + isInFront(at + o.zy, depth) + isInFront(at + o.xw, depth) + isInFront(at + o.zw, depth));
  }
  vec3 o = vec3(pixel, 0.0);
  float around = isInFront(at + o.xz, depth) + isInFront(at - o.xz, depth) + isInFront(at + o.zy, depth) + isInFront(at - o.zy, depth);
  return 0.5 * isInFront(at, depth) + 0.125 * around;
}`;

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 1.0, 1.0);
}`;

/** 13-tap downsample. The first step also keeps only light above the threshold, softly and capped. */
const DOWN_FRAG = /* glsl */ `
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uThreshold;
varying vec2 vUv;
#ifdef PREFILTER
  uniform vec2 uPart;
#endif
vec3 tap(vec2 o) {
  #ifdef PREFILTER
    vec3 c = texture2D(uSource, min(vUv * uPart + o * uTexel, uPart - 0.5 * uTexel)).rgb;
    float l = max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-4);
    float knee = clamp(l - uThreshold + 0.6, 0.0, 1.2);
    float kept = max(knee * knee / 2.4, l - uThreshold);
    // A cap and a brightness-weighted average keep single hot pixels from flickering.
    c *= min(kept, 8.0) / l;
    return c / (1.0 + 0.25 * dot(c, vec3(0.2126, 0.7152, 0.0722)));
  #else
    return texture2D(uSource, vUv + o * uTexel).rgb;
  #endif
}
void main() {
  vec3 inner = tap(vec2(-1.0, -1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, 1.0));
  vec3 centre = tap(vec2(0.0));
  vec3 cross = tap(vec2(-2.0, 0.0)) + tap(vec2(2.0, 0.0)) + tap(vec2(0.0, -2.0)) + tap(vec2(0.0, 2.0));
  vec3 corners = tap(vec2(-2.0, -2.0)) + tap(vec2(2.0, -2.0)) + tap(vec2(-2.0, 2.0)) + tap(vec2(2.0, 2.0));
  gl_FragColor = vec4(inner * 0.125 + centre * 0.125 + cross * 0.0625 + corners * 0.03125, 1.0);
}`;

const UP_FRAG = /* glsl */ `
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uWeight;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(uSource, vUv).rgb * 4.0;
  c += (texture2D(uSource, vUv + vec2(uTexel.x, 0.0)).rgb + texture2D(uSource, vUv - vec2(uTexel.x, 0.0)).rgb
      + texture2D(uSource, vUv + vec2(0.0, uTexel.y)).rgb + texture2D(uSource, vUv - vec2(0.0, uTexel.y)).rgb) * 2.0;
  c += texture2D(uSource, vUv + uTexel).rgb + texture2D(uSource, vUv - uTexel).rgb
     + texture2D(uSource, vUv + vec2(uTexel.x, -uTexel.y)).rgb + texture2D(uSource, vUv + vec2(-uTexel.x, uTexel.y)).rgb;
  gl_FragColor = vec4(c / 16.0 * uWeight, 1.0);
}`;

/** Veil and bloom composite, ACES tone curve, sRGB encoding and a one-bit dither against banding in the shadows. */
const FINAL_FRAG = /* glsl */ `
#include <tonemapping_pars_fragment>
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform sampler2D uVeilMap;
uniform vec2 uPart;
uniform float uStrength;
uniform bool uVeiled;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(uScene, vUv * uPart).rgb;
  if (uVeiled) {
    vec4 veil = texture2D(uVeilMap, vUv);
    c = c * (1.0 - veil.a) + veil.rgb;
  }
  if (uStrength > 0.0) c += texture2D(uBloom, vUv).rgb * uStrength;
  c = ACESFilmicToneMapping(c);
  c = sRGBTransferOETF(vec4(c, 1.0)).rgb;
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  gl_FragColor = vec4(c + (n - 0.5) / 255.0, 1.0);
}`;

/**
 * HDR chain: one multisampled scene target, a mip-chain bloom that only real emitters reach, and a
 * single composite to the screen.
 */
export class PostChain {
  readonly target: THREE.WebGLRenderTarget;
  bloomEnabled = true;
  bloomStrength = 0.55;
  private readonly veil = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
  private readonly mips: THREE.WebGLRenderTarget[] = [];
  private readonly prefilter: THREE.ShaderMaterial;
  private readonly down: THREE.ShaderMaterial;
  private readonly up: THREE.ShaderMaterial;
  private readonly final: THREE.ShaderMaterial;
  private readonly quad = new FullScreenQuad();
  private readonly clearColor = new THREE.Color();
  /** The share of `target` that is drawn to, from its lower left corner. */
  private readonly part = new THREE.Vector2(1, 1);

  constructor(threshold: number) {
    this.target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4, resolveDepthBuffer: false });
    this.target.depthTexture = new THREE.DepthTexture(4, 4);
    for (let i = 0; i < MIPS; i++) {
      this.mips.push(new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false }));
    }
    const base = { vertexShader: VERT, depthTest: false, depthWrite: false, toneMapped: false };
    const source = () => ({ uSource: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.prefilter = new THREE.ShaderMaterial({
      ...base,
      defines: { PREFILTER: '' },
      fragmentShader: DOWN_FRAG,
      uniforms: { ...source(), uThreshold: { value: threshold }, uPart: { value: this.part } },
    });
    this.down = new THREE.ShaderMaterial({ ...base, fragmentShader: DOWN_FRAG, uniforms: { ...source(), uThreshold: { value: 0 } } });
    this.up = new THREE.ShaderMaterial({
      ...base,
      fragmentShader: UP_FRAG,
      uniforms: { ...source(), uWeight: { value: 1 } },
      transparent: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
    });
    this.final = new THREE.ShaderMaterial({
      ...base,
      fragmentShader: FINAL_FRAG,
      uniforms: {
        uScene: { value: this.target.texture },
        uPart: { value: this.part },
        uBloom: { value: this.mips[0].texture },
        uVeilMap: { value: this.veil.texture },
        uVeiled: { value: false },
        uStrength: { value: 0 },
        toneMappingExposure: { value: 1 },
      },
    });
  }

  /**
   * Size in device pixels, how many of them make a CSS pixel, and MSAA samples. The scene target takes hundreds of
   * megabytes, which a busy computer needs up to a third of a second to hand out. With `reuse`, a smaller picture
   * therefore takes only a part of the target that is already there, until `trim`.
   */
  setSize(w: number, h: number, pixelRatio: number, samples: number, reuse = false) {
    const { target } = this;
    if (target.samples !== samples) {
      target.samples = samples;
      target.dispose();
      target.setSize(w, h);
    } else if (!reuse || w > target.width || h > target.height) {
      target.setSize(w, h);
    }
    target.viewport.set(0, 0, w, h);
    this.part.set(w / target.width, h / target.height);
    const share = Math.min(1, 1 / pixelRatio);
    this.veil.setSize(Math.ceil(w * share), Math.ceil(h * share));
    this.mips.forEach((m, i) => m.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1))));
  }

  /** Gives up a target that is larger than the picture, because it makes every frame dearer. Best while nothing moves. */
  trim() {
    if (this.part.x === 1 && this.part.y === 1) return;
    const { z: w, w: h } = this.target.viewport;
    this.target.setSize(w, h);
    this.part.set(1, 1);
  }

  /** @param veiled something on the veil layer is to be seen */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, veiled: boolean) {
    this.target.resolveDepthBuffer = veiled;
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, camera);
    if (veiled) this.renderVeil(renderer, scene, camera);
    if (this.bloomEnabled) this.renderBloom(renderer);
    const u = this.final.uniforms;
    u.uVeiled.value = veiled;
    u.uStrength.value = this.bloomEnabled ? this.bloomStrength : 0;
    u.toneMappingExposure.value = renderer.toneMappingExposure;
    this.draw(renderer, this.final, null);
  }

  private renderVeil(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    const { width, height } = this.veil;
    const { mask } = camera.layers;
    renderer.getClearColor(this.clearColor);
    const clearAlpha = renderer.getClearAlpha();
    VEIL_UNIFORMS.uSceneDepth.value = this.target.depthTexture;
    VEIL_UNIFORMS.uVeil.value.set(this.part.x / width, this.part.y / height, camera.near, camera.far);
    camera.layers.set(VEIL_LAYER);
    // Everything stands where it stood a moment ago.
    scene.matrixWorldAutoUpdate = false;
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.veil);
    renderer.render(scene, camera);
    renderer.setClearColor(this.clearColor, clearAlpha);
    scene.matrixWorldAutoUpdate = true;
    camera.layers.mask = mask;
    VEIL_UNIFORMS.uVeil.value.setScalar(0);
    VEIL_UNIFORMS.uSceneDepth.value = null;
  }

  private renderBloom(renderer: THREE.WebGLRenderer) {
    let source = this.target;
    this.mips.forEach((mip, i) => {
      this.filter(renderer, i === 0 ? this.prefilter : this.down, source, mip);
      source = mip;
    });
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    for (let i = MIPS - 1; i > 0; i--) {
      this.up.uniforms.uWeight.value = 0.75;
      this.filter(renderer, this.up, this.mips[i], this.mips[i - 1]);
    }
    renderer.autoClear = autoClear;
  }

  private filter(renderer: THREE.WebGLRenderer, m: THREE.ShaderMaterial, from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget) {
    m.uniforms.uSource.value = from.texture;
    m.uniforms.uTexel.value.set(1 / from.width, 1 / from.height);
    this.draw(renderer, m, to);
  }

  private draw(renderer: THREE.WebGLRenderer, m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null) {
    this.quad.material = m;
    renderer.setRenderTarget(to);
    this.quad.render(renderer);
  }
}
