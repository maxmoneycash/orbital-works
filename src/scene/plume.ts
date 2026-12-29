import * as THREE from 'three';

/**
 * Glowing gas and light: a tube that is brightest where you look through the
 * most of it, fading along its length. The nozzle end is uv.y = 1.
 */
const GLOW_VERT = /* glsl */ `
varying float vAlong;
varying vec3 vN;
varying vec3 vP;
void main() {
  vAlong = 1.0 - uv.y;
  vN = normalMatrix * normal;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vP = mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`;
const GLOW_FRAG = /* glsl */ `
uniform vec3 core;
uniform vec3 edge;
uniform float power;
uniform float time;
uniform float fade;
varying float vAlong;
varying vec3 vN;
varying vec3 vP;
void main() {
  float facing = abs(dot(normalize(vN), normalize(vP)));
  float tail = pow(max(1.0 - vAlong, 0.0), 1.7);
  float body = mix(1.0, tail, fade) * pow(facing, 1.6);
  float beat = 0.88 + 0.12 * sin(vAlong * 34.0 - time * 46.0);
  vec3 c = mix(core, edge, smoothstep(0.0, mix(1.6, 0.55, fade), vAlong + (1.0 - facing) * 0.5));
  gl_FragColor = vec4(c * body * beat * power, 1.0);
}
`;

export function glowMaterial(core: number[], edge: number[], fade = 1) {
  return new THREE.ShaderMaterial({
    uniforms: {
      core: { value: new THREE.Vector3(...core) }, edge: { value: new THREE.Vector3(...edge) },
      power: { value: 0 }, time: { value: 0 }, fade: { value: fade },
    },
    vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  });
}

/** An engine's exhaust, leaving along -z from the origin. */
export class Plume {
  readonly root = new THREE.Group();
  private outer: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private inner: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  constructor(r: number, len: number, core: number[], edge: number[]) {
    const cone = (r0: number, r1: number, h: number, c: number[], e: number[]) => {
      const g = new THREE.CylinderGeometry(r0, r1, h, 20, 1, true);
      g.translate(0, -h / 2, 0);
      g.rotateX(Math.PI / 2);
      const m = new THREE.Mesh(g, glowMaterial(c, e));
      m.frustumCulled = false;
      return m;
    };
    this.outer = cone(r * 0.95, r * 2.7, len, edge, edge.map((v) => v * 0.5));
    this.inner = cone(r * 0.7, r * 0.9, len * 0.62, core, edge);
    this.root.add(this.outer, this.inner);
    this.root.visible = false;
  }
  /** `power` 0 to 1. */
  set(power: number, time: number) {
    this.root.visible = power > 0.01;
    if (!this.root.visible) return;
    const p = Math.min(1, power) * (1 + 0.05 * Math.sin(time * 71) + 0.03 * Math.sin(time * 133));
    this.root.scale.set(0.75 + 0.25 * p, 0.75 + 0.25 * p, 0.35 + 0.65 * p);
    for (const m of [this.outer, this.inner]) { m.material.uniforms.power.value = p; m.material.uniforms.time.value = time; }
  }
}
