import * as THREE from 'three';
import { FIELD_GLSL, type LunarField } from './field';

/** Sites per side of the atlas, and texels per side of one site. */
const GRID = 4;
const TILE = 96;

/**
 * Distances probed toward the Sun, each `stride` times the last. A crest that falls between two probes
 * moves the shadow edge by many metres, so far relief needs fine steps; but its shadow changes slowly
 * across a site, so a coarse grid of points is enough for it. `detail` is the smallest relief that
 * is evaluated, as a share of its distance.
 */
const NEAR = { from: 0.8, stride: 1.08, layers: 64, texels: TILE, detail: 0.04 };
const FAR = { from: NEAR.from * NEAR.stride ** NEAR.layers, stride: 1.02, layers: 246, texels: 24, detail: 0.01 };

/**
 * One layer per probed distance, all in a single instanced draw. Looping over the distances inside
 * the fragment shader would be the obvious way, but Direct3D's compiler unrolls the terrain function
 * into every step and needs most of a minute for it.
 */
const VERT = /* glsl */ `
uniform vec3 uProbe;
flat out float vDistance;
void main() {
  vDistance = uProbe.x * pow(uProbe.y, float(gl_InstanceID));
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/**
 * For every point of a site: the height below which the relief up-sun hides the Sun (relative to the
 * site's base), and how gradually the light fades across that line; first for near relief, then for
 * far relief, which has been drawn beforehand. The depth test keeps the layer that reaches highest.
 */
const FRAG = /* glsl */ `
precision highp float;
precision highp int;
layout(location = 0) out vec4 outColor;
flat in float vDistance;
uniform vec4 uArea;
/** First distance, stride and detail of the range being drawn. */
uniform vec3 uProbe;
/** Corner and width of the square being drawn, in texels. */
uniform vec3 uTile;
uniform vec3 uSun;
uniform sampler2D uFar;
${FIELD_GLSL}
void main() {
  vec2 uv = (gl_FragCoord.xy - uTile.xy) / uTile.z;
  vec2 p = uArea.xy + (uv * 2.0 - 1.0) * uArea.z;
  float albedo;
  float ceiling = lunarHeight(p + uSun.xy * vDistance, vDistance * uProbe.z, albedo) - vDistance * uSun.z - uArea.w;
  gl_FragDepth = clamp(0.5 - ceiling / 12000.0, 0.0, 1.0);
  outColor = vec4(ceiling, max(0.02, vDistance * 0.0047), texture(uFar, uv).xy);
}`;

/** Uniforms that place one site in the atlas; shared by all of its materials. */
export interface SunGateUniforms {
  uGateMap: { value: THREE.Texture };
  /** Centre x, centre z, half-width and base height of the covered square. */
  uGateArea: { value: THREE.Vector4 };
  uGateTile: { value: THREE.Vector2 };
}

/**
 * Sunlight for hardware standing in or near terrain shadow. The shadow map only knows about nearby
 * casters, not a crater rim a kilometre up-sun, so each site gets a small map of how high the ridge
 * shadow reaches there. A tower can then have its feet in the dark and its head in the light.
 */
export class SunGates {
  private readonly target: THREE.WebGLRenderTarget;
  private readonly far: THREE.WebGLRenderTarget;
  private readonly material: THREE.ShaderMaterial;
  /** Draws every layer of one site; its shader can be compiled ahead of the first bake. */
  readonly layers: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly queue = new Set<SunGateUniforms>();
  private readonly camera = new THREE.Camera();
  private used = 0;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    field: LunarField,
    sun: { dx: number; dz: number; tan: number },
  ) {
    this.target = new THREE.WebGLRenderTarget(GRID * TILE, GRID * TILE, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
    });
    this.target.scissorTest = true;
    this.far = new THREE.WebGLRenderTarget(FAR.texels, FAR.texels, { type: THREE.HalfFloatType, format: THREE.RGBAFormat });
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        ...field.uniforms,
        uArea: { value: new THREE.Vector4() },
        uTile: { value: new THREE.Vector3() },
        uProbe: { value: new THREE.Vector3() },
        uFar: { value: null },
        uSun: { value: new THREE.Vector3(sun.dx, sun.dz, sun.tan) },
      },
    });
    const quad = new THREE.PlaneGeometry(2, 2);
    const layers = new THREE.InstancedBufferGeometry();
    layers.setAttribute('position', quad.getAttribute('position'));
    layers.setIndex(quad.getIndex());
    layers.instanceCount = 1;
    this.layers = new THREE.Mesh(layers, this.material);
    this.layers.frustumCulled = false;
  }

  /** Reserves a slot in the atlas. Call `bake` before it is first drawn. */
  allocate(): SunGateUniforms {
    const i = this.used++;
    if (i >= GRID * GRID) throw new Error('Sun gate atlas is full');
    return {
      uGateMap: { value: this.target.texture },
      uGateArea: { value: new THREE.Vector4() },
      uGateTile: { value: new THREE.Vector2(i % GRID, Math.floor(i / GRID)) },
    };
  }

  /** Covers the square of the given half-width around (x, z), from the next frame on. */
  bake(gate: SunGateUniforms, x: number, z: number, half: number, baseY: number) {
    gate.uGateArea.value.set(x, z, half, baseY);
    this.queue.add(gate);
  }

  /** Draws what has been asked for since the last call. Call once per frame, before rendering. */
  flush() {
    if (!this.queue.size) return;
    const previous = this.renderer.getRenderTarget();
    const { uArea, uFar } = this.material.uniforms;
    for (const gate of this.queue) {
      uArea.value.copy(gate.uGateArea.value);
      uFar.value = null;
      this.draw(this.far, FAR, 0, 0);
      uFar.value = this.far.texture;
      const { x, y } = gate.uGateTile.value;
      this.draw(this.target, NEAR, x * TILE, y * TILE);
    }
    this.queue.clear();
    this.renderer.setRenderTarget(previous);
  }

  /** Draws all probes of one range into a square of the target. */
  private draw(target: THREE.WebGLRenderTarget, range: typeof NEAR, x: number, y: number) {
    this.material.uniforms.uTile.value.set(x, y, range.texels);
    this.material.uniforms.uProbe.value.set(range.from, range.stride, range.detail);
    this.layers.geometry.instanceCount = range.layers;
    target.scissor.set(x, y, range.texels, range.texels);
    this.renderer.setRenderTarget(target);
    this.renderer.clear();
    this.renderer.render(this.layers, this.camera);
  }
}

/** `float sunGate(vec3 p)`: share of the Sun that reaches a world position within the site. */
export const SUN_GATE_GLSL = /* glsl */ `
uniform sampler2D uGateMap;
uniform vec4 uGateArea;
uniform vec2 uGateTile;
float sunGate(vec3 p) {
  vec2 uv = (p.xz - uGateArea.xy) / uGateArea.z * 0.5 + 0.5;
  uv = clamp(uv, ${(1 / TILE).toFixed(5)}, ${(1 - 1 / TILE).toFixed(5)});
  vec4 g = texture2D(uGateMap, (uv + uGateTile) / ${GRID.toFixed(1)});
  vec2 open = smoothstep(-g.yw, g.yw, p.y - uGateArea.w - g.xz);
  return min(open.x, open.y);
}`;
