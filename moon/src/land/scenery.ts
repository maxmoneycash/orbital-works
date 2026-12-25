import * as THREE from 'three';
import type { Ring } from './flight';

/** The rings of light on the way down: as wide as they are told, never thinner than a line on the screen. */
export class Rings {
  readonly object = new THREE.Group();
  private readonly meshes: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[] = [];
  private readonly geometry: THREE.BufferGeometry;

  constructor(most: number) {
    const n = 96;
    const m = 8;
    const at: number[] = [];
    const index: number[] = [];
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j < m; j++) at.push(Math.cos((i / n) * 2 * Math.PI), Math.sin((i / n) * 2 * Math.PI), (j / m) * 2 * Math.PI);
    }
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < m; j++) {
        const a = i * m + j;
        const b = i * m + ((j + 1) % m);
        index.push(a, a + m, b, b, a + m, b + m);
      }
    }
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
    this.geometry.setIndex(index);
    for (let i = 0; i < most; i++) {
      const mesh = new THREE.Mesh(
        this.geometry,
        new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          uniforms: { uR: { value: 1 }, uT: { value: 1 }, uC: { value: new THREE.Color() } },
          vertexShader: `uniform float uR; uniform float uT;
void main() {
  vec3 p = vec3(position.x, 0.0, position.y) * (uR + cos(position.z) * uT);
  p.y += sin(position.z) * uT;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`,
          fragmentShader: 'uniform vec3 uC; void main() { gl_FragColor = vec4(uC, 1.0); }',
        }),
      );
      mesh.frustumCulled = false;
      mesh.visible = false;
      this.meshes.push(mesh);
      this.object.add(mesh);
    }
  }

  /** @param passed seconds since each was flown through */
  show(rings: Ring[], passed: number[], eye: THREE.Vector3) {
    const next = rings.findIndex((r) => r.got === null);
    for (const [i, mesh] of this.meshes.entries()) {
      const r = rings[i];
      const ago = r && r.got !== null ? (passed[i] ?? 9) / 0.55 : 0;
      mesh.visible = r !== undefined && ago < 1;
      if (!mesh.visible) continue;
      const u = mesh.material.uniforms;
      mesh.position.set(r.x, r.y, r.z);
      u.uR.value = r.r * (1 + ago * 0.55);
      u.uT.value = THREE.MathUtils.clamp(eye.distanceTo(mesh.getWorldPosition(new THREE.Vector3())) * 0.0016, 0.16, 2.4) * (i === next ? 1.2 : 0.8);
      const a = (1 - ago) * (r.got !== null ? 1 : i === next ? 1 : i === next + 1 ? 0.55 : 0.3);
      if (r.got === false) u.uC.value.setRGB(2.2 * a, 0.25 * a, 0.1 * a);
      else u.uC.value.setRGB(1.5 * a, 1.45 * a, 1.35 * a);
    }
  }

  hide() {
    for (const mesh of this.meshes) mesh.visible = false;
  }
}

const BITS = 130;

/**
 * What is left when she comes down too hard. There is no air: no fireball and no smoke, only a flash, and every
 * piece on its own long arc until the ground stops it.
 */
export class Wreck {
  readonly object = new THREE.Group();
  private readonly flash: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private readonly bits: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private readonly at = new Float32Array(BITS * 3);
  private readonly speed = new Float32Array(BITS * 3);
  private readonly spin = new Float32Array(BITS * 4);
  private readonly size = new Float32Array(BITS * 3);
  private readonly rest = new Uint8Array(BITS);
  private readonly turn = new THREE.Quaternion();
  private readonly axis = new THREE.Vector3();
  private readonly place = new THREE.Vector3();
  private readonly scale = new THREE.Vector3();
  private readonly matrix = new THREE.Matrix4();
  private t = 0;

  constructor(environment: THREE.Texture) {
    this.flash = new THREE.Mesh(
      new THREE.SphereGeometry(1, 32, 20),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uA: { value: 0 } },
        vertexShader: 'varying vec3 vN; varying vec3 vE; void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vE = normalize(-p.xyz); gl_Position = projectionMatrix * p; }',
        fragmentShader: 'uniform float uA; varying vec3 vN; varying vec3 vE; void main() { float c = pow(max(dot(vN, vE), 0.0), 2.4); gl_FragColor = vec4(vec3(26.0, 19.0, 11.0) * c * uA, 1.0); }',
      }),
    );
    this.flash.frustumCulled = false;
    this.bits = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xb9bcc0, metalness: 0.7, roughness: 0.42, envMap: environment, emissive: 0xff6a1c, emissiveIntensity: 0 }), BITS);
    this.bits.frustumCulled = false;
    this.bits.castShadow = true;
    this.object.add(this.flash, this.bits);
    this.object.visible = false;
  }

  /** @param at the middle of her when it happened, `along` the way she pointed; `go` is how she was moving */
  burst(at: THREE.Vector3, along: THREE.Vector3, go: THREE.Vector3) {
    this.t = 0;
    this.object.visible = true;
    this.flash.position.copy(at);
    for (let i = 0; i < BITS; i++) {
      const k = i * 3;
      const a = Math.random() * Math.PI * 2;
      const e = Math.random() ** 1.5 * 1.25;
      const v = 6 + Math.random() ** 2 * 44;
      const s = (Math.random() - 0.5) * 40;
      this.at[k] = at.x + along.x * s + (Math.random() - 0.5) * 7;
      this.at[k + 1] = Math.max(1, at.y + along.y * s + (Math.random() - 0.5) * 7);
      this.at[k + 2] = at.z + along.z * s + (Math.random() - 0.5) * 7;
      this.speed[k] = Math.cos(a) * Math.cos(e) * v + go.x * 0.5;
      this.speed[k + 1] = 1.5 + Math.sin(e) * v * 0.72;
      this.speed[k + 2] = Math.sin(a) * Math.cos(e) * v + go.z * 0.5;
      this.axis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      this.spin.set([this.axis.x, this.axis.y, this.axis.z, (Math.random() - 0.5) * 7], i * 4);
      const big = i < 14;
      this.size.set(big ? [1 + Math.random() * 3.4, 2 + Math.random() * 7, 0.18] : [0.2 + Math.random() * 1.1, 0.2 + Math.random() * 1.9, 0.1 + Math.random() * 0.3], k);
      this.rest[i] = 0;
    }
  }

  clear() {
    this.object.visible = false;
  }

  update(dt: number, ground: (x: number, z: number) => number) {
    if (!this.object.visible) return;
    this.t += dt;
    const { t } = this;
    this.flash.visible = t < 0.7;
    this.flash.scale.setScalar(14 + 62 * (1 - Math.exp(-t * 7)));
    this.flash.material.uniforms.uA.value = Math.exp(-t * 6.5);
    this.bits.material.emissiveIntensity = 3.2 * Math.exp(-t * 0.9);
    for (let i = 0; i < BITS; i++) {
      const k = i * 3;
      if (!this.rest[i]) {
        this.speed[k + 1] -= 1.62 * dt;
        for (let j = 0; j < 3; j++) this.at[k + j] += this.speed[k + j] * dt;
        const floor = ground(this.at[k], this.at[k + 2]) + 0.1;
        if (this.at[k + 1] < floor) {
          this.at[k + 1] = floor;
          // The dust takes most of it: one low bounce, or two.
          if (this.speed[k + 1] > -1.4) this.rest[i] = 1;
          this.speed[k] *= 0.45;
          this.speed[k + 1] *= -0.28;
          this.speed[k + 2] *= 0.45;
          this.spin[i * 4 + 3] *= 0.4;
        }
      }
      const s = i * 4;
      this.axis.set(this.spin[s], this.spin[s + 1], this.spin[s + 2]);
      // It turns as long as it flies.
      if (!this.rest[i]) this.spin[s + 3] = this.spin[s + 3];
      this.turn.setFromAxisAngle(this.axis, this.spin[s + 3] * Math.min(t, 40));
      this.matrix.compose(this.place.set(this.at[k], this.at[k + 1], this.at[k + 2]), this.turn, this.scale.set(this.size[k], this.size[k + 1], this.size[k + 2]));
      this.bits.setMatrixAt(i, this.matrix);
    }
    this.bits.instanceMatrix.needsUpdate = true;
  }
}
