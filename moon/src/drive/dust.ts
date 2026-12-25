import * as THREE from 'three';
import { mulberry32 } from '../scene/noise';
import { LUNAR_GRAVITY, type RoverPhysics, type WheelState } from './physics';

/** Grains thrown per second and wheel at full effort. */
const RATE = { high: 1100, low: 260 };
const CAPACITY = { high: 10000, low: 2400 };
/** Fenders and the grains' own collisions keep the spray below this climb rate (m/s). */
const MAX_CLIMB = 3.1;
/** Seconds after which any grain has fallen back. */
const LONGEST_FLIGHT = 6;

const VERTEX = /* glsl */ `
attribute vec4 aThrow;
attribute vec2 aBorn;
uniform float uTime;
uniform float uScale;
uniform vec3 uSunDir;
varying float vAlpha;
varying float vLight;
void main() {
  float age = uTime - aBorn.x;
  float life = (aThrow.y + sqrt(aThrow.y * aThrow.y + 0.5)) / ${LUNAR_GRAVITY};
  float k = age / life;
  if (k < 0.0 || k >= 1.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  vec3 p = position + aThrow.xyz * age;
  p.y -= ${LUNAR_GRAVITY / 2} * age * age;
  vec4 view = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * view;
  float size = aThrow.w * (1.0 + k) * uScale / max(0.2, -view.z);
  gl_PointSize = clamp(size, 1.2, 5.0);
  // A grain smaller than a pixel covers only part of it; one right at the lens would be a blob.
  vAlpha = min(1.0, size / 1.2) * smoothstep(0.6, 3.5, -view.z) * smoothstep(0.0, 0.05, k) * (1.0 - smoothstep(0.55, 1.0, k));
  // Seen against the Sun, fine dust lights up.
  float glare = pow(max(dot(normalize(p - cameraPosition), uSunDir), 0.0), 8.0);
  vLight = aBorn.y * (0.26 + 0.6 * glare) + 0.008;
}`;

const FRAGMENT = /* glsl */ `
varying float vAlpha;
varying float vLight;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float a = (1.0 - smoothstep(0.1, 1.0, dot(c, c))) * vAlpha * 0.42;
  if (a < 0.004) discard;
  gl_FragColor = vec4(vec3(0.98, 0.95, 0.9) * vLight, a);
}`;

/**
 * Regolith thrown by the wheels. Without air every grain flies its own parabola and falls straight
 * back, so the vertex shader solves the whole flight; the CPU only writes the moment of launch into a
 * ring buffer. One draw call.
 */
export class DustSpray {
  readonly object: THREE.Points;
  private readonly spawn: THREE.BufferAttribute;
  private readonly toss: THREE.BufferAttribute;
  private readonly born: THREE.BufferAttribute;
  private readonly material: THREE.ShaderMaterial;
  private readonly random = mulberry32(4711);
  private readonly rate: number;
  private readonly due: number[];
  private next = 0;
  private time = 0;
  private readonly forward = new THREE.Vector3();
  private readonly left = new THREE.Vector3();

  /** @param density how many times the usual number of grains, and `grain` their size: the intro film can afford more and finer ones */
  constructor(lowPower: boolean, sunDir: THREE.Vector3, wheels: number, density = 1, private readonly grain = 1) {
    const count = (lowPower ? CAPACITY.low : CAPACITY.high) * density;
    this.rate = (lowPower ? RATE.low : RATE.high) * density;
    this.due = new Array<number>(wheels).fill(0);
    const attribute = (size: number, fill: number) =>
      new THREE.BufferAttribute(new Float32Array(count * size).fill(fill), size).setUsage(THREE.DynamicDrawUsage);
    this.spawn = attribute(3, 0);
    this.toss = attribute(4, 0);
    this.born = attribute(2, -1e3);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', this.spawn);
    geometry.setAttribute('aThrow', this.toss);
    geometry.setAttribute('aBorn', this.born);
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { uTime: { value: 0 }, uScale: { value: 800 }, uSunDir: { value: sunDir } },
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    });
    this.object = new THREE.Points(geometry, this.material);
    this.object.frustumCulled = false;
    this.object.renderOrder = 6;
    this.object.name = 'drive-dust';
  }

  /** @param sunlight share of the Sun visible at the rover, 0 to 1 */
  update(dt: number, rover: RoverPhysics, sunlight: number) {
    this.time += dt;
    this.material.uniforms.uTime.value = this.time;
    const first = this.next;
    rover.wheels.forEach((wheel, i) => this.spray(dt, rover, wheel, i, sunlight));
    if (rover.impact > 0.6) this.splash(rover, sunlight);
    rover.impact = 0;
    this.upload(first);
  }

  /** Lets everything that is in the air come down at once, because the rover is somewhere else now. */
  clear() {
    this.time += LONGEST_FLIGHT;
  }

  /** Pixels covered by one metre at one metre distance. */
  setScale(camera: THREE.PerspectiveCamera, pixelHeight: number) {
    this.material.uniforms.uScale.value = pixelHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
  }

  private spray(dt: number, rover: RoverPhysics, wheel: WheelState, index: number, sunlight: number) {
    if (!wheel.grounded) return;
    const rolling = wheel.spin * rover.wheelRadius;
    const pace = Math.min(1, Math.abs(rolling) / 9);
    const effort = Math.min(1, pace * 0.75 + wheel.slip * 0.22);
    if (effort < 0.03) return;
    this.due[index] = Math.min(this.rate * 0.08, this.due[index] + dt * this.rate * effort);
    const { forward, left, random } = this;
    left.set(1, 0, 0).applyQuaternion(rover.quaternion);
    forward.set(0, 0, 1).applyQuaternion(rover.quaternion);
    const direction = Math.sign(rolling) || 1;
    for (; this.due[index] >= 1; this.due[index]--) {
      // A grain leaves the tread a little behind the contact patch, along the tread's own motion.
      const angle = 0.25 + random() * 0.85;
      const pickUp = 0.35 + 0.65 * random();
      const speed = Math.abs(rolling) * pickUp;
      const climb = Math.min(MAX_CLIMB * (0.4 + 0.6 * random()), speed * Math.sin(angle) + wheel.slip * 0.25 * random());
      const along = direction * (Math.abs(rolling) * 0.32 * random() - wheel.slip * 0.3 * pickUp);
      const aside = (random() - 0.5) * (0.5 + 0.12 * Math.abs(rolling));
      const back = -direction * rover.wheelRadius * Math.sin(angle);
      const across = (random() - 0.5) * 0.28;
      const { contact } = wheel;
      // Spread over the time since the last update, or every frame would throw one visible sheet.
      const age = random() * dt;
      this.emit(
        contact.x + forward.x * back + left.x * across - rover.velocity.x * age,
        contact.y + rover.wheelRadius * (1 - Math.cos(angle)) - rover.velocity.y * age,
        contact.z + forward.z * back + left.z * across - rover.velocity.z * age,
        forward.x * along + left.x * aside,
        climb,
        forward.z * along + left.z * aside,
        grainSize(random()) * this.grain,
        sunlight,
        age,
      );
    }
  }

  /** A landing presses a low sheet of dust out from under every wheel. */
  private splash(rover: RoverPhysics, sunlight: number) {
    const { random } = this;
    const strength = Math.min(1, rover.impact / 4);
    const count = Math.round(this.rate * 0.3 * strength);
    for (const { contact } of rover.wheels) {
      for (let i = 0; i < count; i++) {
        const a = random() * Math.PI * 2;
        const speed = (0.6 + 2.4 * random()) * strength;
        const x = Math.sin(a);
        const z = Math.cos(a);
        this.emit(contact.x + x * 0.25, contact.y + 0.04, contact.z + z * 0.25, x * speed, (0.3 + 1.2 * random()) * strength, z * speed, grainSize(random()) * this.grain, sunlight);
      }
    }
  }

  private emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, sunlight: number, age = 0) {
    const i = this.next;
    this.next = (this.next + 1) % this.spawn.count;
    this.spawn.setXYZ(i, x, y, z);
    this.toss.setXYZW(i, vx, vy, vz, size);
    this.born.setXY(i, this.time - age, sunlight);
  }

  /** Sends only the slots written this frame. */
  private upload(first: number) {
    if (first === this.next) return;
    for (const attribute of [this.spawn, this.toss, this.born]) markRing(attribute, first, this.next);
  }
}

/** Mostly fines, with the odd clod (m). */
const grainSize = (u: number) => 0.007 + 0.018 * u ** 5;

/** Queues the items from `first` up to `next` of a ring buffer for upload. */
export function markRing(attribute: THREE.BufferAttribute, first: number, next: number) {
  const { itemSize, count } = attribute;
  if (next > first) attribute.addUpdateRange(first * itemSize, (next - first) * itemSize);
  else {
    attribute.addUpdateRange(first * itemSize, (count - first) * itemSize);
    if (next > 0) attribute.addUpdateRange(0, next * itemSize);
  }
  attribute.needsUpdate = true;
}
