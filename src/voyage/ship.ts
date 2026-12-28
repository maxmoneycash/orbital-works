/** Starship, for flying: the upper stage, lit by wherever it is. Nose along -z. */
import * as THREE from 'three';
import { get, type PlaceData } from './load';

/** The ship's length, half heights of the picture. Drawn a hundred trillion times too big; the screen says so. */
export const LENGTH = 0.05;

/** Its six engines, in the model's metres: three small ones in the middle, three wide ones round them. x, z, width of the bell. */
const ENGINES = [[0.44, -0.74, 1.3], [-0.70, -0.02, 1.3], [0.44, 0.62, 1.3], [3.18, 0.01, 2.3], [-1.66, -2.79, 2.3], [-1.65, 2.79, 2.3]];
/** One flame each: a strip that always turns its flat side to the camera. */
const FLAME_V = /* glsl */ `attribute vec4 engine; uniform float uLong; varying vec2 vP; varying float vSeed;
  void main() { vec3 base = (modelViewMatrix * vec4(engine.x, .4, engine.y, 1.)).xyz, tip = (modelViewMatrix * vec4(engine.x, .4 - uLong * (engine.z * 3. + 6.), engine.y, 1.)).xyz;
    vec3 axis = tip - base, side = normalize(cross(axis, base)); float wide = length((modelViewMatrix * vec4(engine.z, 0., 0., 0.)).xyz);
    vP = vec2(position.x, position.y); vSeed = engine.w; gl_Position = projectionMatrix * vec4(base + axis * position.y + side * position.x * wide * (.62 + .9 * position.y), 1.); }`;
const FLAME_F = /* glsl */ `varying vec2 vP; varying float vSeed; uniform float uK, uT; void main() {
  float along = vP.y, across = abs(vP.x), core = exp(-across * across * 9.), body = exp(-across * across * 3.2) * smoothstep(1., .55, across);
  float flick = .93 + .07 * sin(uT * 71. + vSeed * 9.) * sin(uT * 43. + vSeed * 4.), fade = pow(1. - along, 1.8);
  float knots = 1. + .8 * exp(-along * 3.) * sin(along * 44. - vSeed);
  vec3 c = vec3(.60, .74, 1.) * core * knots * 1.3 + mix(vec3(.45, .50, 1.), vec3(.95, .45, .75), smoothstep(0., .8, along)) * body * .7;
  gl_FragColor = vec4(c * fade * flick * (.45 + 1.15 * uK), 0.); }`;

export class Ship {
  readonly group = new THREE.Group();
  readonly lights = new THREE.Group();
  private body = new THREE.Group();
  private plume: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private glows: THREE.Sprite[] = [];
  private glowGeometry?: THREE.BufferGeometry;
  private frame = new THREE.Group();
  private key = new THREE.DirectionalLight(0xffffff, 2.4);
  private fill = new THREE.HemisphereLight(0xffffff, 0x222233, 0.5);
  /** From where you look: the steel facing you is never quite black. */
  private front = new THREE.DirectionalLight(0xdfe6ff, 1.1);
  private steel: THREE.MeshStandardMaterial[] = [];
  /** A soft round glow. */
  readonly dot: THREE.CanvasTexture;
  ready = false;

  constructor() {
    this.group.add(this.body);
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('engine', new THREE.InstancedBufferAttribute(Float32Array.from(ENGINES.flatMap(([x, z, w], i) => [x, z, w, i])), 4)); g.instanceCount = ENGINES.length;
    this.plume = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: FLAME_V, fragmentShader: FLAME_F, uniforms: { uK: { value: 0 }, uT: { value: 0 }, uLong: { value: 1 } }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, toneMapped: false }));
    this.plume.frustumCulled = false; this.plume.renderOrder = 3; this.frame.add(this.plume); this.frame.name = 'engines';
    const c = document.createElement('canvas'); c.width = c.height = 64; const q = c.getContext('2d')!, r = q.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(225,235,255,1)'); r.addColorStop(0.22, 'rgba(150,175,255,.55)'); r.addColorStop(1, 'rgba(110,110,255,0)'); q.fillStyle = r; q.fillRect(0, 0, 64, 64); this.dot = new THREE.CanvasTexture(c);
    for (const [x, z, w] of ENGINES) { const s = this.glow(); s.position.set(x, 0.1, z); s.userData.w = w; s.renderOrder = 4; this.glows.push(s); this.frame.add(s); }
    this.lights.add(this.key, this.key.target, this.fill, this.front, this.front.target);
  }

  // Three shares one quad across all sprites. Give this ship and its rival
  // a local quad so disposing a picture cannot touch the gallery's buffers.
  glow(color = 0xffffff) {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.dot, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false,
    }));
    this.glowGeometry ??= sprite.geometry.clone();
    sprite.geometry = this.glowGeometry;
    return sprite;
  }

  async load(signal?: AbortSignal, progress?: (k: number) => void): Promise<void> {
    const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([import('three/examples/jsm/loaders/GLTFLoader.js'), import('three/examples/jsm/libs/meshopt_decoder.module.js')]);
    signal?.throwIfAborted();
    progress?.(1 / 3);
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    // Pictures inside the model as plain images: fetching them back out of it sometimes fails.
    loader.register((parser) => { (parser as unknown as { textureLoader: THREE.TextureLoader }).textureLoader = new THREE.TextureLoader(parser.options.manager); return { name: 'plain_images' }; });
    const bytes = await (await get(`${import.meta.env.BASE_URL}models/starship.glb`, signal)).arrayBuffer();
    signal?.throwIfAborted();
    progress?.(2 / 3);
    const gl = await loader.parseAsync(bytes, '');
    signal?.throwIfAborted();
    // Nose forward, flaps level, tiles down.
    const box = new THREE.Box3().setFromObject(gl.scene), size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3());
    gl.scene.position.sub(mid); const roll = new THREE.Group(), turn = new THREE.Group(); roll.add(gl.scene); this.frame.position.copy(mid).negate(); this.frame.position.y += box.min.y; roll.add(this.frame); roll.rotation.y = Math.PI / 2; turn.add(roll); turn.rotation.x = -Math.PI / 2; turn.scale.setScalar(LENGTH / size.y);
    gl.scene.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined; if (m?.isMeshStandardMaterial) { this.steel.push(m); m.envMapIntensity = 1.25; } });
    this.body.add(turn); this.ready = true;
    progress?.(1);
  }

  /** The hull again, all of it in one material; nothing until it has loaded. */
  hull(m: THREE.Material): THREE.Object3D { const c = this.body.clone(true); c.rotation.set(0, 0, 0); c.getObjectByName('engines')?.removeFromParent(); c.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = m; }); return c; }

  /** What the steel reflects: the picture, all round. */
  surround(p: PlaceData, r: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
    // Half as fine as it could be: a phone cannot blend between full ones, and would reflect nothing at all.
    const w = 64, h = 32, px = new Uint16Array(w * h * 4), { tint } = p, half = THREE.DataUtils.toHalfFloat;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
      const th = ((y + 0.5) / h) * Math.PI, ph = ((x + 0.5) / w) * Math.PI * 2, dx = Math.sin(th) * Math.cos(ph), dy = Math.cos(th), dz = Math.sin(th) * Math.sin(ph);
      const u = Math.min(tint.w - 1, Math.floor((dx * 0.5 + 0.5) * tint.w)), v = Math.min(tint.h - 1, Math.floor((0.5 - dy * 0.5) * tint.h)), k = (dz < 0 ? 3.2 : 1.1), j = (v * tint.w + u) * 3;
      const low = 0.05 + 0.22 * Math.max(0, dy) ** 3; px[i] = half(tint.rgb[j] * k + low); px[i + 1] = half(tint.rgb[j + 1] * k + low); px[i + 2] = half(tint.rgb[j + 2] * k + low * 1.12); px[i + 3] = half(1);
    }
    const eq = new THREE.DataTexture(px, w, h, THREE.RGBAFormat, THREE.HalfFloatType); eq.mapping = THREE.EquirectangularReflectionMapping; eq.minFilter = eq.magFilter = THREE.LinearFilter; eq.needsUpdate = true;
    const gen = new THREE.PMREMGenerator(r);
    // The owner disposes the complete render target, including the framebuffer.
    try { return gen.fromEquirectangular(eq); }
    finally { gen.dispose(); eq.dispose(); }
  }

  /** tint: the gas's light where the ship is. push: 0 cruising, 1 flat out. */
  update(dt: number, push: number, bank: number, sun: THREE.Vector3, tint: THREE.Color, eye: THREE.Vector3, /** More light from where you look. */ lit = 1) {
    this.front.intensity = 1.1 * lit;
    const at = this.group.position; this.front.position.subVectors(eye, at).normalize().multiplyScalar(0.6).add(at); this.front.position.y += 0.35; this.front.target.position.copy(at);
    this.body.rotation.z = bank; const u = this.plume.material.uniforms; u.uK.value = push; u.uT.value += dt; u.uLong.value = 0.9 + 2.3 * push;
    for (const s of this.glows) s.scale.setScalar(s.userData.w * (1.9 + 1.5 * push));
    this.key.position.copy(this.group.position).addScaledVector(sun.clone().sub(this.group.position).normalize(), 1); this.key.target.position.copy(this.group.position);
    const m = Math.max(tint.r, tint.g, tint.b, 0.05); this.key.intensity = 2.8; this.key.color.setRGB(0.55 + (0.45 * tint.r) / m, 0.55 + (0.45 * tint.g) / m, 0.55 + (0.45 * tint.b) / m); this.fill.color.copy(tint).multiplyScalar(1 / m); this.fill.intensity = 0.7 + 0.8 * Math.min(1, m * 2);
  }
  dispose() {
    this.group.traverse(o => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    this.glowGeometry?.dispose();
    this.plume.material.dispose();
    this.dot.dispose();
    for (const s of this.glows) s.material.dispose();
  }
}

const LIGHT_V = /* glsl */ `varying vec3 vN, vV; void main() { vec4 e = modelViewMatrix * vec4(position, 1.); vN = normalMatrix * normal; vV = -e.xyz; gl_Position = projectionMatrix * e; }`;
const LIGHT_F = /* glsl */ `varying vec3 vN, vV; uniform vec3 uHue; uniform float uK; void main() { float rim = pow(1. - abs(dot(normalize(vN), normalize(vV))), 1.4); gl_FragColor = vec4(uHue * (.14 + 1.15 * rim) * uK, 0.); }`;
/** Another flight round the same way, somebody else's or your own best: the same ship made of light, and the line it leaves. */
export class Ghost {
  readonly group = new THREE.Group(); readonly tail: THREE.Line; private bank = new THREE.Group(); private mat: THREE.ShaderMaterial; private spark: THREE.Sprite; private hull = false; private a = new THREE.Vector3(); private b = new THREE.Vector3(); private c = new THREE.Vector3(); private lean = 0;
  private static TAIL = 30;
  constructor(private ship: Ship) {
    this.mat = new THREE.ShaderMaterial({ vertexShader: LIGHT_V, fragmentShader: LIGHT_F, uniforms: { uHue: { value: new THREE.Color(0.62, 0.86, 1) }, uK: { value: 0 } }, transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, toneMapped: false });
    this.spark = ship.glow(0x9fd4ff); this.spark.position.z = LENGTH * 0.5; this.spark.scale.setScalar(LENGTH * 0.9); this.group.add(this.bank, this.spark); this.group.rotation.order = 'YXZ';
    const n = Ghost.TAIL, g = new THREE.BufferGeometry(), k = new Float32Array(n * 3); for (let i = 0; i < n; i++) { const f = (1 - i / (n - 1)) ** 1.6; k.set([0.35 * f, 0.62 * f, 0.85 * f], i * 3); } g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('color', new THREE.BufferAttribute(k, 3));
    this.tail = new THREE.Line(g, new THREE.LineBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false })); this.tail.frustumCulled = false; this.group.visible = this.tail.visible = false;
  }
  /** where: its place, so many seconds before or after now. k: how much of it is seen; close to your own ship or in front of the camera it thins out, to leave the view. */
  update(dt: number, where: (dt: number, out: THREE.Vector3) => THREE.Vector3, k: number, own: THREE.Vector3, eye: THREE.Vector3) {
    if (!this.hull && this.ship.ready) { this.hull = true; this.bank.add(this.ship.hull(this.mat)); }
    this.group.visible = this.tail.visible = k > 0.01; if (k <= 0.01) return; const { a, b, c } = this; where(0, a); where(0.12, b); where(0.5, c); this.group.position.copy(a); const f = b.sub(a).normalize(), g = c.sub(a).normalize(), yaw = Math.atan2(f.x, -f.z), pitch = Math.asin(THREE.MathUtils.clamp(f.y, -1, 1)), turn = Math.atan2(Math.sin(Math.atan2(g.x, -g.z) - yaw), Math.cos(Math.atan2(g.x, -g.z) - yaw));
    this.lean += (THREE.MathUtils.clamp(-turn * 1.8, -0.9, 0.9) - this.lean) * (1 - Math.exp(-dt * 4)); this.group.rotation.set(pitch, -yaw, 0); this.bank.rotation.z = this.lean; const near = THREE.MathUtils.smoothstep(a.distanceTo(own), 0.04, 0.16) * THREE.MathUtils.smoothstep(a.distanceTo(eye), 0.12, 0.30); this.mat.uniforms.uK.value = k * near; this.spark.material.opacity = 0.8 * k * near;
    const p = this.tail.geometry.attributes.position as THREE.BufferAttribute; for (let i = 0; i < Ghost.TAIL; i++) { where(-0.05 * i - 0.04, c); p.setXYZ(i, c.x, c.y, c.z); } p.needsUpdate = true; (this.tail.material as THREE.LineBasicMaterial).opacity = k * near;
  }
  dispose() { this.mat.dispose(); this.spark.material.dispose(); this.tail.geometry.dispose(); (this.tail.material as THREE.Material).dispose(); }
}
