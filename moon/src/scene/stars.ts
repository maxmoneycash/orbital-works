import * as THREE from 'three';
import { nextTask } from './async';
import { mulberry32 } from './noise';

// ---------------------------------------------------------------------------
// Shared GLSL and the GPU cubemap baker (also used by earth.ts)

/** Radius of every sky object's placement sphere: beyond the terrain, inside the camera's far plane. */
export const SKY_DISTANCE = 24000;

/** Pins a sky vertex to the far plane, so terrain and hardware always win the depth test early. */
export const FAR_DEPTH_GLSL = /* glsl */ `
vec4 atFarPlane(vec4 clip) {
#ifdef USE_REVERSED_DEPTH_BUFFER
  return vec4(clip.xy, 0.0, clip.w);
#else
  return vec4(clip.xyw, clip.w);
#endif
}`;

/** 3D simplex noise with its analytic gradient (xyz = gradient, w = value in about -1..1) and fractal sums. */
export const NOISE_GLSL = /* glsl */ `
vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx) * 2.0 - 1.0;
}
vec4 simplexGrad(vec3 p) {
  vec3 i = floor(p + dot(p, vec3(1.0 / 3.0)));
  vec3 x0 = p - i + dot(i, vec3(1.0 / 6.0));
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g, l.zxy);
  vec3 i2 = max(g, l.zxy);
  vec3 x1 = x0 - i1 + 1.0 / 6.0;
  vec3 x2 = x0 - i2 + 1.0 / 3.0;
  vec3 x3 = x0 - 0.5;
  vec4 w = max(0.5 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  vec3 g0 = hash33(i);
  vec3 g1 = hash33(i + i1);
  vec3 g2 = hash33(i + i2);
  vec3 g3 = hash33(i + 1.0);
  vec4 d = vec4(dot(g0, x0), dot(g1, x1), dot(g2, x2), dot(g3, x3));
  vec4 w2 = w * w;
  vec4 w4 = w2 * w2;
  vec4 k = -8.0 * w2 * w * d;
  vec3 grad = w4.x * g0 + w4.y * g1 + w4.z * g2 + w4.w * g3 + k.x * x0 + k.y * x1 + k.z * x2 + k.w * x3;
  return 52.0 * vec4(grad, dot(w4, d));
}
float simplex(vec3 p) { return simplexGrad(p).w; }
float fbm(vec3 p, int octaves, float gain) {
  float amp = 1.0;
  float sum = 0.0;
  float norm = 0.0;
  for (int i = 0; i < octaves; i++) {
    sum += amp * simplex(p);
    norm += amp;
    amp *= gain;
    p = p * 2.03 + vec3(17.1, -9.7, 5.3);
  }
  return sum / norm;
}`;

/** Per-face axes (s, t, normal as columns), following the GL cubemap convention. */
const FACE_AXES = [
  [0, 0, -1, 0, -1, 0, 1, 0, 0],
  [0, 0, 1, 0, -1, 0, -1, 0, 0],
  [1, 0, 0, 0, 0, 1, 0, 1, 0],
  [1, 0, 0, 0, 0, -1, 0, -1, 0],
  [1, 0, 0, 0, -1, 0, 0, 0, 1],
  [-1, 0, 0, 0, -1, 0, 0, 0, -1],
].map((axes) => new THREE.Matrix3().fromArray(axes));

const BAKE_VERT = /* glsl */ `
uniform mat3 uFace;
varying vec3 vDir;
void main() {
  vDir = uFace * vec3(position.xy, 1.0);
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/** A full-face pass for `bakeCube`: the fragment shader receives the direction as `vDir`. */
export function cubePass(fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.Mesh {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({ vertexShader: BAKE_VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false }),
  );
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * Renders `passes` (whose materials share the `uFace` uniform passed in) into every face of
 * `target`, one face per task so no frame waits on the whole bake, then frees the passes.
 * Must run outside a render call. Shaders compile in parallel first where the browser allows it.
 */
export async function bakeCube(
  renderer: THREE.WebGLRenderer,
  target: THREE.WebGLCubeRenderTarget,
  uFace: THREE.IUniform<THREE.Matrix3>,
  passes: (THREE.Mesh | THREE.Points)[],
) {
  const scene = new THREE.Scene();
  const camera = new THREE.Camera();
  scene.add(...passes);
  const withTarget = <T>(face: number, run: () => T): T => {
    const previous = renderer.getRenderTarget();
    const previousFace = renderer.getActiveCubeFace();
    const previousLevel = renderer.getActiveMipmapLevel();
    renderer.setRenderTarget(target, face);
    const result = run();
    renderer.setRenderTarget(previous, previousFace, previousLevel);
    return result;
  };
  await withTarget(0, () => renderer.compileAsync(scene, camera));
  const wantsMipmaps = target.texture.generateMipmaps;
  for (let face = 0; face < 6; face++) {
    await nextTask();
    uFace.value.copy(FACE_AXES[face]);
    target.texture.generateMipmaps = wantsMipmaps && face === 5;
    withTarget(face, () => renderer.render(scene, camera));
  }
  for (const pass of passes) {
    pass.geometry.dispose();
    (pass.material as THREE.Material).dispose();
  }
}

// ---------------------------------------------------------------------------
// Celestial frame

/**
 * Ecliptic longitude of the Sun: mid-April. At the lunar south pole the ecliptic is the horizon and
 * the south ecliptic pole is overhead, so this one number sets where the Milky Way stands and how
 * Earth's axis leans. Here the galactic centre rises about 35 degrees left of Earth, away from the
 * Sun, and Earth's north pole tips 20 degrees toward the Moon.
 */
const SUN_ECLIPTIC_LONGITUDE = THREE.MathUtils.degToRad(25);
const OBLIQUITY = THREE.MathUtils.degToRad(23.44);

function equatorialVector(raDeg: number, decDeg: number, out = new THREE.Vector3()): THREE.Vector3 {
  const ra = THREE.MathUtils.degToRad(raDeg);
  const dec = THREE.MathUtils.degToRad(decDeg);
  return out.set(Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec));
}

/** Rotation from equatorial coordinates (x to the vernal equinox, z to the north celestial pole) to the world. */
export function equatorialToWorld(sunDir: THREE.Vector3): THREE.Matrix4 {
  const equinoxAzimuth = Math.atan2(sunDir.x, sunDir.z) + SUN_ECLIPTIC_LONGITUDE;
  const x = new THREE.Vector3(Math.sin(equinoxAzimuth), 0, Math.cos(equinoxAzimuth));
  const z = new THREE.Vector3(0, -1, 0);
  const y = new THREE.Vector3().crossVectors(z, x);
  return new THREE.Matrix4().makeBasis(x, y, z).multiply(new THREE.Matrix4().makeRotationX(-OBLIQUITY));
}

/** Rotation from galactic coordinates (x to the galactic centre, z to the north galactic pole) to the world. */
function galacticToWorld(equatorial: THREE.Matrix4): THREE.Matrix4 {
  const centre = equatorialVector(266.405, -28.936);
  const pole = equatorialVector(192.859, 27.128);
  const y = new THREE.Vector3().crossVectors(pole, centre).normalize();
  const x = new THREE.Vector3().crossVectors(y, pole);
  return new THREE.Matrix4().multiplyMatrices(equatorial, new THREE.Matrix4().makeBasis(x, y, pole));
}

// ---------------------------------------------------------------------------
// Stars

/**
 * The bright southern and zodiacal stars that can stand above a lunar south pole horizon:
 * right ascension and declination (degrees, J2000), visual magnitude, B-V colour index.
 */
// prettier-ignore
const BRIGHT_STARS: readonly number[] = [
  101.29, -16.72, -1.46, 0.0, 95.99, -52.7, -0.74, 0.15, 219.9, -60.83, -0.27, 0.71, 78.63, -8.2, 0.13, -0.03,
  114.83, 5.22, 0.34, 0.42, 24.43, -57.24, 0.46, -0.16, 88.79, 7.41, 0.5, 1.85, 210.96, -60.37, 0.61, -0.23,
  186.65, -63.1, 0.76, -0.24, 68.98, 16.51, 0.86, 1.54, 247.35, -26.43, 0.96, 1.83, 201.3, -11.16, 0.97, -0.23,
  344.41, -29.62, 1.16, 0.09, 191.93, -59.69, 1.25, -0.23, 104.66, -28.97, 1.5, -0.21, 263.4, -37.1, 1.62, -0.22,
  187.79, -57.11, 1.63, 1.59, 81.28, 6.35, 1.64, -0.22, 138.3, -69.72, 1.67, 0.0, 84.05, -1.2, 1.69, -0.18,
  332.06, -46.96, 1.74, -0.13, 85.19, -1.94, 1.77, -0.21, 122.38, -47.34, 1.78, -0.22, 107.1, -26.39, 1.84, 0.68,
  276.04, -34.38, 1.85, -0.03, 125.63, -59.51, 1.86, 1.28, 264.33, -43.0, 1.87, 0.4, 252.17, -69.03, 1.92, 1.44,
  306.41, -56.74, 1.94, -0.2, 131.18, -54.71, 1.96, 0.04, 95.67, -17.96, 1.98, -0.23, 141.9, -8.66, 1.98, 1.44,
  10.9, -17.99, 2.02, 1.02, 283.82, -26.3, 2.05, -0.22, 211.67, -36.37, 2.06, 1.01, 86.94, -9.67, 2.09, -0.17,
  340.67, -46.88, 2.15, 1.6, 190.38, -48.96, 2.17, -0.01, 137.0, -43.43, 2.21, 1.66, 83.0, -0.3, 2.23, -0.22,
  139.27, -59.28, 2.25, 0.18, 120.9, -40.0, 2.25, -0.26, 252.54, -34.29, 2.29, 1.15, 220.48, -47.39, 2.3, -0.2,
  204.97, -53.47, 2.3, -0.22, 218.88, -42.16, 2.31, -0.19, 240.08, -22.62, 2.32, -0.12, 6.57, -42.31, 2.38, 1.09,
  265.62, -39.03, 2.41, -0.22, 111.02, -29.3, 2.45, -0.08, 140.53, -55.01, 2.5, -0.18, 45.57, 4.09, 2.53, 1.64,
  208.89, -47.29, 2.55, -0.22, 83.18, -17.82, 2.58, 0.21, 183.95, -17.54, 2.59, -0.11, 285.65, -29.88, 2.59, 0.08,
  182.09, -50.72, 2.6, -0.12, 84.91, -34.07, 2.64, -0.12, 188.6, -23.4, 2.65, 0.89, 224.63, -43.13, 2.68, -0.22,
  189.3, -69.14, 2.69, -0.2, 161.69, -49.42, 2.69, 0.9, 262.69, -37.3, 2.69, -0.22, 109.29, -37.1, 2.7, 1.62,
  275.25, -29.83, 2.7, 1.38, 222.72, -16.04, 2.75, 0.15, 200.15, -36.71, 2.75, 0.04, 160.74, -64.39, 2.76, -0.22,
  83.86, -5.91, 2.77, -0.24, 233.79, -41.17, 2.78, -0.2, 76.96, -5.09, 2.79, 0.13, 183.79, -58.75, 2.8, -0.23,
  6.44, -77.25, 2.8, 0.62, 276.99, -25.42, 2.81, 1.04, 121.89, -24.3, 2.81, 0.43, 248.97, -28.22, 2.82, -0.25,
  82.06, -20.76, 2.84, 0.82, 238.79, -63.43, 2.85, 0.29, 261.33, -55.53, 2.85, 1.46, 29.69, -61.57, 2.86, 0.28,
  334.63, -60.26, 2.86, 1.39, 326.76, -16.13, 2.87, 0.29, 245.3, -25.59, 2.88, 0.13, 239.71, -26.11, 2.89, -0.19,
  229.73, -68.68, 2.89, 0.0, 111.79, 8.29, 2.9, -0.09, 44.57, -40.3, 2.91, 0.14, 102.48, -50.61, 2.93, 1.2,
  59.51, -13.51, 2.95, 1.59, 262.96, -49.88, 2.95, -0.17, 187.47, -16.52, 2.95, -0.05, 146.78, -65.07, 2.97, 0.27,
  271.45, -30.42, 2.99, 1.0, 182.53, -22.62, 3.0, 1.33, 199.73, -23.17, 3.0, 0.92, 328.48, -37.36, 3.01, -0.12,
  95.08, -30.06, 3.02, -0.19, 105.76, -23.83, 3.02, -0.08, 266.9, -40.13, 3.03, 0.51, 252.97, -38.05, 3.04, -0.2,
  207.4, -42.47, 3.04, -0.17, 274.41, -36.76, 3.11, 1.56, 87.74, -35.77, 3.12, 1.16, 224.79, -42.1, 3.13, -0.2,
  173.94, -63.02, 3.13, -0.04, 254.66, -55.99, 3.13, 1.6, 281.41, -26.99, 3.17, -0.11, 99.44, -43.2, 3.17, -0.11,
  220.63, -64.98, 3.19, 0.24, 72.46, 6.96, 3.19, 0.45, 267.46, -37.04, 3.2, 1.17, 230.34, -40.65, 3.22, -0.22,
  56.81, -74.24, 3.24, 1.62, 68.5, -55.04, 3.27, -0.1, 102.05, -61.94, 3.27, 0.21, 83.78, 9.93, 3.3, -0.18,
  16.52, -46.72, 3.31, 0.89, 286.74, -27.67, 3.32, 1.19, 153.43, -70.04, 3.32, -0.08, 158.01, -61.69, 3.32, -0.09,
  258.04, -43.24, 3.33, 0.41, 63.61, -62.47, 3.35, 0.91, 81.12, -2.4, 3.36, -0.17, 230.67, -44.69, 3.37, -0.18,
];

/** Catalogue stars stop here; fainter ones are drawn from the real magnitude distribution. */
const FIELD_BRIGHTEST = 3.4;
const FIELD_FAINTEST = 7.1;
const FIELD_COUNT = 10500;
/** Slope of log10 N(<m) for naked-eye stars. */
const COUNT_SLOPE = 0.51;
/** Stars lower than this are always hidden by the Moon, even from the highest camera. */
const LOWEST_SINE = Math.sin(THREE.MathUtils.degToRad(-16));

/** Linear colours of blackbodies by B-V index, already softened: the eye sees star colours only faintly. */
const COLOR_INDEX: readonly [number, THREE.Color][] = [
  [-0.3, new THREE.Color(0.7, 0.81, 1)],
  [0, new THREE.Color(0.83, 0.9, 1)],
  [0.45, new THREE.Color(1, 0.98, 0.95)],
  [0.8, new THREE.Color(1, 0.9, 0.77)],
  [1.2, new THREE.Color(1, 0.81, 0.6)],
  [1.9, new THREE.Color(1, 0.68, 0.42)],
];

function starColor(colorIndex: number, out: THREE.Color): THREE.Color {
  let i = 1;
  while (i < COLOR_INDEX.length - 1 && COLOR_INDEX[i][0] < colorIndex) i++;
  const [lowIndex, low] = COLOR_INDEX[i - 1];
  const [highIndex, high] = COLOR_INDEX[i];
  return out.lerpColors(low, high, THREE.MathUtils.clamp((colorIndex - lowIndex) / (highIndex - lowIndex), 0, 1));
}

/**
 * Peak radiance of a star's image. Star fluxes span a factor of 2500 here; the exponent is
 * compressed so the faint ones survive an 8-bit display while the brightest stay below the bloom
 * threshold.
 */
const starRadiance = (magnitude: number) => 0.4 * Math.pow(10, -0.27 * (magnitude - 2));
/** Bright stars also spread a little, as they do on film. */
const starSpread = (magnitude: number) => 1 + 0.13 * Math.max(0, 2.6 - magnitude);

const STAR_VERT = /* glsl */ `
attribute vec4 star;
uniform float uSigma;
varying vec3 vRadiance;
varying float vFalloff;
${FAR_DEPTH_GLSL}
void main() {
  float sigma = uSigma * star.w;
  float size = ceil(sigma * 6.0);
  vRadiance = star.rgb;
  vFalloff = 0.5 * size * size / (sigma * sigma);
  gl_PointSize = size;
  gl_Position = atFarPlane(projectionMatrix * modelViewMatrix * vec4(position, 1.0));
}`;

/** A Gaussian at least 0.7 px wide sums to the same energy wherever it falls on the grid, so nothing twinkles. */
const STAR_FRAG = /* glsl */ `
varying vec3 vRadiance;
varying float vFalloff;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  gl_FragColor = vec4(vRadiance * exp(-vFalloff * dot(d, d)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** The resolved stars: a small real catalogue plus a statistical field, denser toward the galactic plane. */
export class StarField {
  readonly points: THREE.Points;
  private material: THREE.ShaderMaterial;

  constructor(equatorial: THREE.Matrix4, pixelRatio: number) {
    this.material = new THREE.ShaderMaterial({
      vertexShader: STAR_VERT,
      fragmentShader: STAR_FRAG,
      uniforms: { uSigma: { value: 1 } },
      transparent: true,
      depthWrite: false,
      // Adds light, and leaves the alpha of the picture alone: exhaust in front of it is weighted by that.
      blending: THREE.CustomBlending,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
    });
    this.setPixelRatio(pixelRatio);
    this.points = new THREE.Points(StarField.buildGeometry(equatorial), this.material);
    this.points.name = 'stars';
    this.points.frustumCulled = false;
  }

  setPixelRatio(pixelRatio: number) {
    this.material.uniforms.uSigma.value = 0.7 * Math.sqrt(Math.max(1, pixelRatio));
  }

  private static buildGeometry(equatorial: THREE.Matrix4): THREE.BufferGeometry {
    const position: number[] = [];
    const star: number[] = [];
    const color = new THREE.Color();
    const add = (dir: THREE.Vector3, magnitude: number, colorIndex: number) => {
      if (dir.y < LOWEST_SINE) return;
      position.push(dir.x * SKY_DISTANCE, dir.y * SKY_DISTANCE, dir.z * SKY_DISTANCE);
      starColor(colorIndex, color).multiplyScalar(starRadiance(magnitude));
      star.push(color.r, color.g, color.b, starSpread(magnitude));
    };

    const dir = new THREE.Vector3();
    for (let i = 0; i < BRIGHT_STARS.length; i += 4) {
      equatorialVector(BRIGHT_STARS[i], BRIGHT_STARS[i + 1], dir).applyMatrix4(equatorial);
      add(dir, BRIGHT_STARS[i + 2], BRIGHT_STARS[i + 3]);
    }

    const rand = mulberry32(2026);
    const galacticPole = new THREE.Vector3(0, 0, 1).applyMatrix4(galacticToWorld(equatorial));
    let placed = 0;
    while (placed < FIELD_COUNT) {
      const y = LOWEST_SINE + rand() * (1 - LOWEST_SINE);
      const angle = rand() * Math.PI * 2;
      const flat = Math.sqrt(1 - y * y);
      dir.set(Math.cos(angle) * flat, y, Math.sin(angle) * flat);
      const magnitude = FIELD_FAINTEST + Math.log10(1 - rand()) / COUNT_SLOPE;
      const temperature = rand();
      const crowding = Math.exp(-Math.abs(dir.dot(galacticPole)) / 0.2);
      if (magnitude < FIELD_BRIGHTEST || rand() > 0.3 + 0.7 * crowding) continue;
      add(dir, magnitude, -0.2 + 1.7 * temperature * (0.6 + 0.4 * temperature));
      placed++;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute('star', new THREE.Float32BufferAttribute(star, 4));
    return geometry;
  }
}

// ---------------------------------------------------------------------------
// Milky Way

const MILKY_WAY_FACE = 1024;
/** Radiance of the brightest star clouds: barely there beside sunlit ground, clear once the exposure opens up in shadow. */
const MILKY_WAY_RADIANCE = 0.014;

/**
 * Unresolved starlight in galactic coordinates: a thin disc and the central bulge, brightened by
 * named star clouds, cut by filamentary dust, plus the Magellanic Clouds. The dust dims without
 * reddening: brown lanes standing on the horizon read as smoke.
 * Stored as square roots so 8 bits are enough.
 */
const MILKY_WAY_BAKE = /* glsl */ `
uniform mat3 uToGalactic;
varying vec3 vDir;
${NOISE_GLSL}
vec3 galactic(float lonDeg, float latDeg) {
  float l = radians(lonDeg);
  float b = radians(latDeg);
  return vec3(cos(b) * cos(l), cos(b) * sin(l), sin(b));
}
/** Round soft patch of the given angular radius. */
float patchAt(vec3 g, float lonDeg, float latDeg, float radiusDeg) {
  float r = radians(radiusDeg);
  return exp(-(1.0 - dot(g, galactic(lonDeg, latDeg))) * 2.0 / (r * r));
}
void main() {
  vec3 g = uToGalactic * normalize(vDir);
  float lon = atan(g.y, g.x);
  vec3 warp = vec3(fbm(g * 3.0, 4, 0.5), fbm(g * 3.0 + 31.0, 4, 0.5), fbm(g * 3.0 - 17.0, 4, 0.5));
  float lat = asin(clamp(g.z, -1.0, 1.0)) + warp.x * 0.025;

  vec3 inPlane = vec3(normalize(g.xy), 0.0);
  float alongDisc = 0.2 + 0.62 * exp(-lon * lon / 0.75) + 0.4 * patchAt(inPlane, 287.0, 0.0, 17.0)
    + 0.22 * patchAt(inPlane, 312.0, 0.0, 14.0) + 0.18 * patchAt(inPlane, 80.0, 0.0, 16.0);
  float height = 0.055 + 0.05 * exp(-lon * lon / 0.35);
  float disc = alongDisc * (0.75 * exp(-sqrt(lat * lat + 0.0006) / height) + 0.25 * exp(-abs(lat) / 0.24));
  float bulge = exp(-pow(lon * lon / 0.05 + lat * lat / 0.018, 0.62));
  float clouds = fbm(g * 9.0 + warp * 1.6, 6, 0.6);
  disc *= clamp(0.85 + 0.95 * clouds, 0.15, 2.0);
  float starClouds = patchAt(g, 2.0, -4.0, 4.0) * 0.5 + patchAt(g, 10.0, -3.2, 2.2) * 0.4 + patchAt(g, 285.5, -1.0, 3.5) * 0.35
    + patchAt(g, 331.0, -1.6, 3.4) * 0.35;

  // Dust: ragged clouds strung along the midplane, thickest where they split the bulge.
  vec3 stretched = g * vec3(7.0, 7.0, 16.0) + warp * 1.7;
  float blotches = fbm(stretched, 8, 0.62);
  float fine = fbm(stretched * 3.1 + warp * 2.0 + 9.0, 6, 0.64);
  float midplane = lat - 0.008 - 0.04 * exp(-lon * lon / 0.1) + 0.03 * blotches;
  float lane = exp(-midplane * midplane / 0.0016);
  float veil = exp(-midplane * midplane / 0.013);
  float dust = 2.0 * lane * smoothstep(-0.28, 0.3, blotches + 0.45 * fine) + 1.5 * veil * smoothstep(-0.02, 0.42, blotches + 0.6 * fine);
  dust += 1.3 * patchAt(g, 303.0, -0.4, 2.6 + 2.0 * clouds);

  vec3 light = disc * vec3(0.86, 0.92, 1.0) + bulge * vec3(1.0, 0.95, 0.88) + starClouds * vec3(1.0, 0.97, 0.92);
  light *= exp(-1.2 * dust);
  light += vec3(1.0, 0.32, 0.36) * (0.5 * patchAt(g, 287.6, -0.7, 0.75) + 0.25 * patchAt(g, 6.0, -1.2, 0.5));

  vec3 bar = g + warp * 0.012;
  float magellanic = 0.5 * patchAt(bar, 280.0, -33.4, 1.9) + 0.25 * patchAt(bar, 278.5, -32.4, 3.4) + 0.3 * patchAt(bar, 302.6, -44.4, 1.3);
  light += magellanic * vec3(0.85, 0.92, 1.0) * (0.8 + 0.6 * fbm(g * 40.0, 4, 0.6));

  // Stars too faint to resolve leave a fine grain.
  light *= 1.0 + 0.75 * fbm(g * 150.0, 3, 0.8);
  gl_FragColor = vec4(sqrt(max(light, 0.0) * 0.62), 1.0);
}`;

const MILKY_WAY_VERT = /* glsl */ `
varying vec3 vDir;
${FAR_DEPTH_GLSL}
void main() {
  vDir = position;
  gl_Position = atFarPlane(projectionMatrix * modelViewMatrix * vec4(position, 1.0));
}`;

const MILKY_WAY_FRAG = /* glsl */ `
uniform samplerCube uMap;
uniform float uRadiance;
varying vec3 vDir;
void main() {
  vec3 c = textureCube(uMap, vDir).rgb;
  gl_FragColor = vec4(c * c * uRadiance, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** The unresolved sky. Drawn last among opaque objects, so it only shades pixels nothing else covers. */
export class MilkyWay {
  readonly mesh: THREE.Mesh;
  private target = new THREE.WebGLCubeRenderTarget(MILKY_WAY_FACE, { depthBuffer: false });
  private material: THREE.ShaderMaterial;

  constructor(private equatorial: THREE.Matrix4) {
    this.material = new THREE.ShaderMaterial({
      vertexShader: MILKY_WAY_VERT,
      fragmentShader: MILKY_WAY_FRAG,
      uniforms: { uMap: { value: this.target.texture }, uRadiance: { value: 0 } },
      side: THREE.BackSide,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(new THREE.BoxGeometry(SKY_DISTANCE, SKY_DISTANCE, SKY_DISTANCE), this.material);
    this.mesh.name = 'milky-way';
    this.mesh.frustumCulled = false;
  }

  async bake(renderer: THREE.WebGLRenderer) {
    const uFace = { value: new THREE.Matrix3() };
    const toGalactic = new THREE.Matrix3().setFromMatrix4(galacticToWorld(this.equatorial)).transpose();
    await bakeCube(renderer, this.target, uFace, [cubePass(MILKY_WAY_BAKE, { uFace, uToGalactic: { value: toGalactic } })]);
    this.material.uniforms.uRadiance.value = MILKY_WAY_RADIANCE;
  }
}
