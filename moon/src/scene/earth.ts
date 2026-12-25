import * as THREE from 'three';
import { makeSlicer } from './async';
import { mulberry32 } from './noise';
import { bakeCube, cubePass, FAR_DEPTH_GLSL, NOISE_GLSL, SKY_DISTANCE } from './stars';
import { proceduralEarthTexture } from './textures';

/** Where the Earth day map came from; exposed for diagnostics and tests. */
export type EarthSource = 'loading' | 'blue-marble' | 'procedural';

/** Earth is drawn 2.8 degrees wide; the real 1.9 would be about 34 px on a 900 px tall view. */
const ANGULAR_RADIUS = THREE.MathUtils.degToRad(1.4);
/** Half-size of the quad in Earth radii: room for the atmosphere and its antialiased edge. */
const QUAD_MARGIN = 1.08;
/** One turn in 26 minutes: just visible through a long lens, still at a glance. */
const SPIN_RATE = 0.004;
/** Longitude facing the Moon at start: evening over Arabia, day over Africa, night over India and China. */
const START_LONGITUDE = THREE.MathUtils.degToRad(38);

const FLOW_FACE = 256;
const SURFACE_FACE = 1024;

// ---------------------------------------------------------------------------
// Weather

interface Storm {
  lon: number;
  lat: number;
  /** Radius of the circulation in radians of arc. */
  radius: number;
  /** Turns wound up at the centre: about one for a mid-latitude low, more for a hurricane. */
  turns: number;
}

const TROPICAL_STORMS: readonly Storm[] = [
  { lon: -38, lat: 17, radius: 0.1, turns: 2.4 },
  { lon: 62, lat: -16, radius: 0.09, turns: 2.6 },
  { lon: 134, lat: 19, radius: 0.12, turns: 2.6 },
  { lon: -112, lat: 15, radius: 0.09, turns: 2.4 },
];
const LOWS_PER_HEMISPHERE = 7;
const STORM_COUNT = TROPICAL_STORMS.length + 2 * LOWS_PER_HEMISPHERE;

/** Lows are strung along both storm tracks at irregular spacing, as on any real weather map. */
function stormUniforms() {
  const rand = mulberry32(417);
  const storms: Storm[] = [...TROPICAL_STORMS];
  for (const hemisphere of [1, -1]) {
    for (let i = 0; i < LOWS_PER_HEMISPHERE; i++) {
      storms.push({
        lon: ((i + 0.7 * rand()) / LOWS_PER_HEMISPHERE) * 360 + (hemisphere > 0 ? 12 : 0),
        lat: hemisphere * (46 + 14 * rand()),
        radius: 0.13 + 0.13 * rand(),
        turns: 0.5 + 0.45 * rand(),
      });
    }
  }
  const centers = storms.map((s) => {
    const p = globePoint(s.lon, s.lat);
    return new THREE.Vector4(p.x, p.y, p.z, s.radius);
  });
  // Cyclones turn counterclockwise in the north and clockwise in the south.
  const spins = storms.map((s) => Math.sign(s.lat) * s.turns * Math.PI * 2);
  return { uStorms: { value: centers }, uSpins: { value: spins } };
}

/** Unit vector in the globe's frame (y to the north pole, x to longitude 0). */
function globePoint(lonDeg: number, latDeg: number, out = new THREE.Vector3()): THREE.Vector3 {
  const lon = THREE.MathUtils.degToRad(lonDeg);
  const lat = THREE.MathUtils.degToRad(latDeg);
  return out.set(Math.cos(lat) * Math.cos(lon), Math.sin(lat), -Math.cos(lat) * Math.sin(lon));
}

/**
 * Where the air above each point came from: traces every texel back through trade winds,
 * westerlies, eddies and cyclones. Sampling cloud noise at the origin instead of the texel is what
 * draws it out into fronts, filaments and spirals.
 */
const FLOW_BAKE = /* glsl */ `
uniform vec4 uStorms[${STORM_COUNT}];
uniform float uSpins[${STORM_COUNT}];
varying vec3 vDir;
${NOISE_GLSL}
const int STEPS = 28;
vec3 wind(vec3 p) {
  float lat = asin(clamp(p.y, -1.0, 1.0));
  float track = (abs(lat) - 0.82) / 0.26;
  float trades = lat / 0.36;
  vec3 v = vec3(p.z, 0.0, -p.x) * (0.75 * exp(-track * track) - 0.4 * exp(-trades * trades));
  v += cross(p, simplexGrad(p * 2.1 + 3.7).xyz) * 0.15;
  v += cross(p, simplexGrad(p * 5.3 - 8.1).xyz) * 0.05;
  for (int i = 0; i < ${STORM_COUNT}; i++) {
    vec3 c = uStorms[i].xyz;
    float near = exp(-2.0 * (1.0 - dot(p, c)) / (uStorms[i].w * uStorms[i].w));
    v += near * (uSpins[i] * cross(c, p) + 0.12 * abs(uSpins[i]) * (c - p * dot(p, c)));
  }
  return v;
}
void main() {
  vec3 p = normalize(vDir);
  for (int i = 0; i < STEPS; i++) p = normalize(p - wind(p) / float(STEPS));
  gl_FragColor = vec4(p, 1.0);
}`;

/** Day-map helpers: equirectangular lookup, and telling open water from land by its blue excess. */
const DAY_GLSL = /* glsl */ `
vec2 equirect(vec3 p) {
  return vec2(atan(-p.z, p.x) * 0.15915494 + 0.5, asin(clamp(p.y, -1.0, 1.0)) * 0.31830989 + 0.5);
}
vec3 globeDir(float lonDeg, float latDeg) {
  vec2 a = radians(vec2(lonDeg, latDeg));
  return vec3(cos(a.y) * cos(a.x), sin(a.y), -cos(a.y) * sin(a.x));
}
float waterMask(vec3 albedo) {
  return smoothstep(1.5, 2.4, albedo.b / (albedo.r + 0.003));
}`;

/** Bakes R = cloud thickness, B = open water; the city lights are added into G on top. */
const SURFACE_BAKE = /* glsl */ `
uniform samplerCube uFlow;
uniform sampler2D uDay;
uniform vec4 uStorms[${STORM_COUNT}];
varying vec3 vDir;
${NOISE_GLSL}
${DAY_GLSL}
float bell(float x, float center, float width) {
  float d = (x - center) / width;
  return exp(-d * d);
}
/** Distance to the nearest and second-nearest cell centre: the honeycomb of marine stratocumulus. */
vec2 cellular(vec3 p) {
  vec3 base = floor(p);
  vec2 nearest = vec2(9.0);
  for (int i = 0; i < 27; i++) {
    vec3 cell = base + vec3(i % 3, (i / 3) % 3, i / 9) - 1.0;
    vec3 d = cell + 0.5 + 0.45 * hash33(cell) - p;
    float d2 = dot(d, d);
    nearest = d2 < nearest.x ? vec2(d2, nearest.x) : vec2(nearest.x, min(nearest.y, d2));
  }
  return sqrt(nearest);
}
/** The cool eastern sides of the subtropical oceans, where low cloud sheets sit for weeks. */
float cloudSheets(vec3 p) {
  float s = exp(-22.0 * (1.0 - dot(p, globeDir(-83.0, -19.0))));
  s += exp(-22.0 * (1.0 - dot(p, globeDir(3.0, -17.0))));
  s += exp(-24.0 * (1.0 - dot(p, globeDir(-130.0, 29.0))));
  s += exp(-30.0 * (1.0 - dot(p, globeDir(100.0, -28.0))));
  s += exp(-34.0 * (1.0 - dot(p, globeDir(-24.0, 29.0))));
  return s;
}
/** The subtropical jet often drags a band of high cloud from the tropical Atlantic across the Sahara. */
float saharanPlume(vec3 p, vec3 warp) {
  vec3 axis = normalize(cross(globeDir(-24.0, 9.0), globeDir(26.0, 33.0)));
  float across = dot(p + 0.09 * warp, axis) / 0.075;
  return exp(-across * across - 9.0 * (1.0 - dot(p, globeDir(4.0, 23.0))));
}
void main() {
  vec3 p = normalize(vDir);
  vec3 q = normalize(textureCube(uFlow, p).xyz);
  // Small clouds live for hours, not days: they drift only part of the way.
  vec3 m = normalize(mix(p, q, 0.22));
  float lat = asin(clamp(p.y, -1.0, 1.0));
  float polar = abs(lat);

  vec3 ground = textureLod(uDay, equirect(p), 0.0).rgb;
  vec3 wander = vec3(fbm(q * 3.0 + 41.0, 4, 0.6), fbm(q * 3.0 + 57.0, 4, 0.6), fbm(q * 3.0 + 73.0, 4, 0.6));
  vec3 region = textureLod(uDay, equirect(normalize(p + 0.3 * wander)), 4.0).rgb;
  float water = waterMask(ground);
  float desert = smoothstep(0.1, 0.3, region.r) * (1.0 - smoothstep(0.7, 1.2, region.b / region.r));

  float storm = 0.0;
  for (int i = 0; i < ${STORM_COUNT}; i++) {
    float r2 = 2.0 * (1.0 - dot(p, uStorms[i].xyz)) / (uStorms[i].w * uStorms[i].w);
    float hurricane = step(uStorms[i].w, 0.125);
    storm += exp(-r2 * 1.3) * (0.75 + 0.75 * hurricane) - 2.0 * hurricane * exp(-r2 * 320.0);
  }

  // How moist the air is: storm tracks and the equatorial rain belt, dry subtropics and deserts.
  float moisture = 0.2 * bell(polar, 0.95, 0.36) + 0.16 * bell(lat, 0.09, 0.12) - 0.14 * bell(polar, 0.42, 0.16)
    + 0.3 * storm - 0.5 * desert + 0.75 * fbm(q * 2.1 + 5.0, 4, 0.55);

  // Fronts: long bands drawn out by the wind, torn up along their length by smaller convection.
  vec3 curl = vec3(fbm(m * 9.0, 4, 0.55), fbm(m * 9.0 + 19.0, 4, 0.55), fbm(m * 9.0 - 23.0, 4, 0.55));
  float fronts = fbm(q * vec3(4.0, 5.5, 4.0) + 2.0, 7, 0.55);
  float torn = fbm(m * 17.0 + curl * 1.6, 7, 0.66);
  float density = 0.1 + moisture + 0.95 * fronts + 0.8 * torn;
  float deck = smoothstep(-0.05, 0.62, density) * clamp(0.86 + 0.9 * torn, 0.35, 1.1);

  // Stratocumulus sheets and fair-weather cumulus: broken cells over the drier oceans.
  vec2 cell = cellular(m * 78.0 + curl * 2.4);
  float honeycomb = smoothstep(0.0, 0.3, cell.y - cell.x);
  float sheets = smoothstep(0.25, 0.85, cloudSheets(p) + 0.9 * curl.x + 0.5 * torn) * water;
  float puffs = smoothstep(0.0, 0.42, fbm(m * 60.0 + curl * 3.0, 5, 0.72) + 0.4 * curl.y);
  float scattered = smoothstep(-0.25, 0.25, curl.z + 0.5 * fronts + 0.08 * water - 0.6 * desert);
  float low = max(sheets * (0.25 + 0.75 * honeycomb) * clamp(0.62 + 0.9 * torn, 0.1, 1.0), scattered * puffs * 0.75);

  // Tropical thunderstorms: bright clumps with soft anvils.
  float belt = bell(lat, 0.07, 0.2) * (1.0 - desert);
  float towers = belt * smoothstep(0.02, 0.36, fbm(m * 11.0 + curl * 1.3, 7, 0.66) + 0.3 * moisture + 0.1 * belt);

  float cirrus = 0.32 * smoothstep(0.0, 0.6, fbm(q * vec3(8.0, 18.0, 8.0) + curl * 0.8, 6, 0.6)) * smoothstep(-0.2, 0.4, moisture);

  float plume = saharanPlume(p, wander) * smoothstep(-0.5, 0.3, fbm(m * vec3(14.0, 30.0, 14.0) + curl, 7, 0.64));
  cirrus = max(cirrus, 0.9 * plume);

  float clear = (1.0 - clamp(deck, 0.0, 0.97)) * (1.0 - low) * (1.0 - 0.95 * towers) * (1.0 - cirrus);
  gl_FragColor = vec4(1.0 - clear, 0.0, water, 1.0);
}`;

// ---------------------------------------------------------------------------
// City lights

/** Longitude, latitude (degrees) and population (millions) of the metropolitan areas that light the night side. */
// prettier-ignore
const CITIES: readonly number[] = [
  // East and south-east Asia
  139.7, 35.7, 37, 135.5, 34.7, 19, 136.9, 35.2, 9, 130.4, 33.6, 5, 141.4, 43.1, 2.5, 140.9, 38.3, 2, 132.5, 34.4, 2,
  127, 37.5, 25, 129, 35.2, 7, 127.4, 36.3, 2, 121.5, 25.1, 8, 120.3, 22.7, 3, 120.7, 24.2, 3, 116.4, 39.9, 20,
  117.2, 39.1, 13, 121.4, 31.2, 27, 118.8, 32.1, 8, 120.2, 30.3, 8, 120.6, 31.3, 8, 114.3, 30.6, 9, 113.3, 23.1, 20,
  114, 22.6, 20, 104.1, 30.7, 11, 106.5, 29.6, 11, 108.9, 34.3, 8, 113.6, 34.8, 7, 117, 36.7, 6, 120.4, 36.1, 6,
  123.4, 41.8, 7, 126.6, 45.8, 6, 125.3, 43.9, 4, 121.6, 38.9, 5, 114.5, 38, 5, 112.5, 37.9, 4, 117.3, 31.9, 5,
  113, 28.2, 5, 115.9, 28.7, 4, 119.3, 26.1, 4, 118.1, 24.5, 4, 102.7, 25, 4, 108.3, 22.8, 3.5, 106.7, 26.6, 3,
  103.8, 36.1, 3, 87.6, 43.8, 3, 121.5, 29.9, 4, 120.7, 28, 4, 117.2, 34.3, 3, 111.7, 40.8, 2, 106.9, 47.9, 1.5,
  105.9, 21, 8, 106.7, 10.8, 10, 100.5, 13.8, 15, 121, 14.6, 22, 123.9, 10.3, 3, 106.8, -6.2, 32, 107.6, -6.9, 6,
  112.7, -7.3, 7, 110.4, -7, 3, 98.7, 3.6, 4, 101.7, 3.1, 8, 103.9, 1.3, 6, 96.1, 16.8, 5, 104.9, 11.6, 2,
  // South and central Asia
  90.4, 23.8, 21, 91.8, 22.4, 5, 88.4, 22.6, 15, 77.2, 28.6, 31, 72.9, 19.1, 21, 77.6, 13, 12, 80.2, 13, 11,
  78.5, 17.4, 10, 72.6, 23, 8, 73.9, 18.5, 7, 72.8, 21.2, 7, 75.8, 26.9, 4, 80.9, 26.8, 4, 80.3, 26.4, 3, 79.1, 21.1, 3,
  75.9, 22.7, 3, 85.1, 25.6, 3, 77, 11, 3, 76.3, 10, 3, 83.3, 17.7, 2, 76.8, 30.7, 2, 75.9, 30.9, 2, 67, 24.9, 16,
  74.3, 31.5, 13, 73, 33.6, 5, 73.1, 31.4, 4, 71.5, 30.2, 2, 79.9, 6.9, 3, 85.3, 27.7, 2, 69.2, 34.5, 4, 69.3, 41.3, 3,
  76.9, 43.3, 2, 71.4, 51.2, 1.2,
  // Middle East
  51.4, 35.7, 14, 59.6, 36.3, 3, 51.7, 32.7, 2.5, 46.3, 38.1, 2, 44.4, 33.3, 7, 47.8, 30.5, 2, 48, 29.4, 4, 46.7, 24.7, 8,
  39.2, 21.5, 5, 50.1, 26.4, 3, 51.5, 25.3, 3, 55.3, 25.2, 6, 54.4, 24.4, 2.5, 58.4, 23.6, 1.5, 44.2, 15.3, 3, 34.8, 32.1, 4,
  35.9, 32, 3, 35.5, 33.9, 2.4, 36.3, 33.5, 3, 29, 41, 15, 32.9, 39.9, 5, 27.1, 38.4, 3, 49.9, 40.4, 2.5, 44.8, 41.7, 1.2,
  // Europe
  37.6, 55.8, 17, 30.3, 59.9, 5.5, 30.5, 50.4, 3, 36.2, 50, 1.4, 35, 48.4, 1, 27.6, 53.9, 2, 21, 52.2, 3, 19, 50.3, 2.7,
  14.4, 50.1, 2, 16.4, 48.2, 2.4, 19, 47.5, 2.5, 26.1, 44.4, 2.2, 23.3, 42.7, 1.3, 20.5, 44.8, 1.5, 23.7, 38, 3.5,
  12.5, 41.9, 4, 9.2, 45.5, 7, 14.3, 40.9, 4, 7.7, 45.1, 2, 2.4, 48.9, 12, 4.9, 45.8, 2, 5.4, 43.3, 1.8, 3.1, 50.6, 1.5,
  -0.1, 51.5, 14, -1.9, 52.5, 4, -2.2, 53.5, 4, -1.5, 53.8, 2, -4.2, 55.9, 1.7, -6.2, 53.3, 1.8, 4.7, 52.2, 7, 4.4, 50.9, 4,
  7.1, 51.5, 9, 8.6, 50.1, 4, 11.6, 48.1, 3, 13.4, 52.5, 4.5, 10, 53.5, 3, 9.2, 48.8, 3, -3.7, 40.4, 6.7, 2.1, 41.4, 5,
  -0.4, 39.5, 1.7, -9.1, 38.7, 2.9, 12.5, 55.7, 2, 18.1, 59.3, 2.2, 10.7, 59.9, 1.5, 24.9, 60.2, 1.5, 8.5, 47.4, 1.5,
  44, 56.3, 1.2, 49.1, 55.8, 1.3, 50.2, 53.2, 1.2, 39.7, 47.2, 1.2, 60.6, 56.8, 1.5, 73.4, 55, 1.2, 82.9, 55, 1.6,
  // Africa
  31.2, 30, 21, 30, 31.1, 5.5, 31, 30.8, 6, 31, 28.1, 2, 31.7, 26.6, 2, 32.7, 25.7, 1.5, 3, 36.7, 4, 10.2, 36.8, 2.4,
  13.2, 32.8, 1.5, -7.6, 33.5, 4, -6.8, 34, 2, 3.4, 6.6, 15, 3.9, 7.4, 4, 7.5, 9, 3, 8.5, 12, 4, 7, 4.9, 3, -0.2, 5.7, 4,
  -1.6, 6.7, 3, -4, 5.4, 5, -17.4, 14.7, 3, 32.5, 15.6, 6, 38.7, 9, 5, 36.8, -1.3, 5, 32.6, 0.3, 3.5, 39.2, -6.8, 7,
  15.3, -4.4, 15, 13.3, -8.9, 9, 28, -26.2, 13, 30.9, -29.8, 3.5, 18.5, -33.9, 4.5, 31, -17.8, 2, 28.3, -15.4, 2.5,
  // North and central America
  -74, 40.7, 20, -75.2, 40, 6, -71.1, 42.4, 5, -77, 38.9, 9, -87.8, 41.9, 9.5, -83.2, 42.4, 4.3, -79.5, 43.7, 7,
  -73.6, 45.5, 4.3, -84.4, 33.8, 6, -80.3, 26.1, 6, -82.4, 28, 3, -81.4, 28.5, 2.5, -80.8, 35.2, 2.6, -97, 32.8, 7.6,
  -95.4, 29.8, 7, -98.5, 29.4, 2.5, -97.7, 30.3, 2.2, -90.1, 30, 1.3, -90.3, 38.6, 2.8, -93.2, 45, 3.6, -94.6, 39.1, 2.2,
  -105, 39.7, 3, -112, 33.5, 5, -115.2, 36.2, 2.3, -111.9, 40.7, 2, -118.1, 34, 18, -117.1, 32.8, 4, -122.1, 37.7, 8,
  -122.3, 47.6, 4, -122.7, 45.5, 2.4, -123, 49.2, 2.6, -114.1, 51, 1.5, -113.5, 53.5, 1.4, -80, 40.4, 2.3, -81.7, 41.4, 2,
  -84.5, 39.1, 2.2, -83, 40, 2.1, -86.2, 39.8, 2, -86.8, 36.2, 2, -99.1, 19.4, 22, -103.3, 20.7, 5, -100.3, 25.7, 5,
  -90.5, 14.6, 3, -82.4, 23, 2, -69.9, 18.5, 3.5, -79.5, 9, 2,
  // South America
  -74.1, 4.7, 11, -75.6, 6.3, 4, -76.5, 3.4, 2.7, -66.9, 10.4, 3, -78.5, -0.2, 2.7, -79.9, -2.1, 3, -76.9, -12, 11,
  -63.2, -17.8, 2, -70.6, -33.5, 7, -58.5, -34.7, 15, -60.7, -33, 1.5, -64.2, -31.4, 1.6, -56.1, -34.8, 1.8, -57.6, -25.3, 3,
  -46.6, -23.5, 22, -43.4, -22.8, 13, -44, -19.9, 6, -47.9, -15.8, 4.7, -38.4, -12.9, 4, -35, -8.1, 4, -38.6, -3.8, 4,
  -49.3, -25.5, 3.6, -51.1, -30, 4, -49.3, -16.7, 2.7, -60, -3.1, 2.2, -48.4, -1.5, 2.3,
  // Oceania
  151, -33.8, 5.3, 145.1, -37.8, 5.2, 153, -27.5, 2.6, 116, -32, 2.1, 138.6, -34.9, 1.4, 174.8, -36.9, 1.6,
];

const LIGHTS_VERT = /* glsl */ `
uniform mat3 uFace;
uniform sampler2D uDay;
attribute float brightness;
varying float vBrightness;
${DAY_GLSL}
void main() {
  vec3 onFace = position * uFace;
  vBrightness = brightness * (1.0 - waterMask(textureLod(uDay, equirect(position), 0.0).rgb));
  gl_PointSize = 3.0;
  gl_Position = vec4(onFace.xy, 0.0, onFace.z);
}`;

const LIGHTS_FRAG = /* glsl */ `
varying float vBrightness;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  gl_FragColor = vec4(0.0, vBrightness * exp(-dot(d, d) * 9.0), 0.0, 0.0);
}`;

/** Every city becomes a bright core with suburbs and, further out, a scatter of dim towns. */
function cityLights(uniforms: Record<string, THREE.IUniform>): THREE.Points {
  const rand = mulberry32(88);
  const position: number[] = [];
  const brightness: number[] = [];
  const p = new THREE.Vector3();
  for (let i = 0; i < CITIES.length; i += 3) {
    const size = Math.sqrt(CITIES[i + 2]);
    const count = Math.round(6 + 14 * size);
    for (let k = 0; k < count; k++) {
      const town = rand() < 0.45;
      const reach = town ? 0.6 + 3.2 * rand() : (0.03 + 0.1 * size) * -Math.log(1 - rand());
      const angle = rand() * Math.PI * 2;
      const lat = CITIES[i + 1] + Math.sin(angle) * reach;
      const lon = CITIES[i] + (Math.cos(angle) * reach) / Math.cos(THREE.MathUtils.degToRad(lat));
      globePoint(lon, lat, p);
      position.push(p.x, p.y, p.z);
      brightness.push(town ? 0.05 + 0.2 * rand() ** 3 : 0.12 + 0.35 * rand() ** 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('brightness', new THREE.Float32BufferAttribute(brightness, 1));
  const material = new THREE.ShaderMaterial({
    vertexShader: LIGHTS_VERT,
    fragmentShader: LIGHTS_FRAG,
    uniforms,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  return points;
}

// ---------------------------------------------------------------------------
// The visible Earth

const EARTH_VERT = /* glsl */ `
varying vec2 vDisc;
${FAR_DEPTH_GLSL}
void main() {
  vDisc = position.xy * ${QUAD_MARGIN.toFixed(3)};
  gl_Position = atFarPlane(projectionMatrix * modelViewMatrix * vec4(position, 1.0));
}`;

/**
 * Earth on a camera-facing quad. From 60 radii away the view is practically orthographic, so the
 * disc coordinates give the exact surface normal, a mathematically round limb and the haze above
 * it, with no geometry to facet. Output is linear HDR, premultiplied, so the disc hides the stars.
 *
 * Light is single Rayleigh scattering in a plane-parallel atmosphere over a sunlit surface: the
 * same few terms give blue oceans, a pale bright limb, and warm light at the terminator only.
 */
const EARTH_FRAG = /* glsl */ `
uniform sampler2D uDay;
uniform samplerCube uSurface;
uniform mat3 uToGlobe;   // disc frame (x right, y up, z to the viewer) to the turning globe
uniform vec3 uSun;       // toward the Sun, disc frame
uniform float uFade;
uniform float uCities;   // brightness of city lights
varying vec2 vDisc;
${DAY_GLSL}
/** Radiance of a white sunlit surface, matching the scene's Sun (5.2 / pi). */
const vec3 SUNLIGHT = vec3(1.0, 0.985, 0.965) * 1.655;
/** Vertical optical depth of the clear atmosphere at red, green and blue wavelengths. */
const vec3 AIR = vec3(0.046, 0.1, 0.235);
/** The same along the Sun's low path at the terminator, where ozone and haze take more of the green. */
const vec3 DUSK = vec3(0.036, 0.13, 0.26);
/** Scale height of the visible air in Earth radii, thickened about 2.5 times to survive at this size. */
const float AIR_HEIGHT = 0.0032;

/** Path length through the atmosphere relative to straight down. */
float airMass(float cosine) { return 1.0 / (cosine + 0.026 * exp(-9.0 * cosine)); }

/** Day-map lookup without a seam where longitude wraps: use whichever coordinate is continuous here. */
vec3 dayMap(vec3 p) {
  vec2 uv = equirect(p);
  float wrapped = fract(uv.x + 0.5) - 0.5;
  uv.x = fwidth(uv.x) <= fwidth(wrapped) + 1e-4 ? uv.x : wrapped;
  return texture2D(uDay, uv).rgb;
}

/** Sunlight glinting off waves: Cox-Munk slope statistics for a moderate breeze. */
float seaGlint(vec3 n, float sunCos, float viewCos) {
  vec3 h = normalize(uSun + vec3(0.0, 0.0, 1.0));
  float c2 = max(dot(n, h), 0.05);
  c2 *= c2;
  float fresnel = 0.02 + 0.98 * pow(1.0 - dot(uSun, h), 5.0);
  return fresnel * exp(-(1.0 - c2) / c2 / 0.036) / 0.036 / (4.0 * max(sunCos, 0.06) * max(viewCos, 0.1) * c2 * c2);
}

void main() {
  float r = length(vDisc);
  float pixel = length(vec2(dFdx(vDisc.x), dFdy(vDisc.x)));
  float inside = clamp((1.0 - r) / pixel + 0.5, 0.0, 1.0);
  vec3 n = vec3(vDisc / max(r, 1.0), sqrt(max(1.0 - r * r, 0.0)));
  float viewCos = n.z;
  float sunCos = dot(n, uSun);

  // Refraction and scattering carry light a few degrees past the terminator.
  float lit = 0.03 * log(1.0 + exp(clamp(sunCos / 0.03, -30.0, 30.0)));
  float sunPath = airMass(lit);
  float viewPath = airMass(viewCos);
  float phase = 0.75 * (1.0 + uSun.z * uSun.z);

  vec3 color = vec3(0.0);
  if (inside > 0.0) {
    vec3 p = uToGlobe * n;
    vec4 surface = textureCube(uSurface, p);
    vec3 albedo = dayMap(p);
    float cloud = surface.r;
    float water = surface.b;

    // Clouds stand above the ground: look toward the Sun for what shades this spot, near the
    // terminator from further away, and let the same difference model the cloud tops.
    vec3 toSun = uToGlobe * (uSun - n * sunCos);
    float sunward = textureCube(uSurface, normalize(p + toSun * 0.007 / max(sunCos, 0.22)), 1.0).r;
    float shadow = 1.0 - 0.6 * sunward * (1.0 - cloud);
    float relief = clamp(1.0 + 0.9 * (cloud - sunward), 0.55, 1.35);

    // The day map is stretched for contrast and colour; bring bright land and ice back to real albedos.
    albedo = mix(vec3(dot(albedo, vec3(0.3, 0.6, 0.1))), albedo, 0.84) / (1.0 + 0.55 * albedo.r);
    vec3 ground = albedo * lit * shadow + water * shadow * lit * min(0.6 * seaGlint(n, sunCos, viewCos), 0.5) * (1.0 - cloud);
    vec3 below = ground * exp(-0.4 * DUSK * sunPath - 0.5 * AIR * min(viewPath, 7.0));
    float cloudAlbedo = 1.06 * cloud / (cloud + 0.2);
    vec3 tops = vec3(cloudAlbedo * lit * relief) * exp(-0.16 * DUSK * sunPath);
    float cover = smoothstep(0.02, 0.85, cloud);

    vec3 air = 0.4 * phase * lit / (lit + viewCos + 0.02) * (1.0 - exp(-AIR * (sunPath + viewPath))) * (1.0 - 0.6 * cover * smoothstep(0.0, 0.35, viewCos));
    color = SUNLIGHT * (mix(below, tops, cover) + air * exp(-0.25 * DUSK * sunPath));

    float night = 1.0 - smoothstep(-0.24, -0.1, sunCos);
    color += vec3(1.0, 0.72, 0.42) * uCities * surface.g * night * (1.0 - 0.92 * cover) * smoothstep(0.0, 0.3, viewCos);
  }

  // Above the limb: the grazing column thins with height, blue reaching highest. Widened to at
  // least a pixel, with the brightness lowered to match, so it never breaks up.
  float height = max(r - 1.0, 0.0);
  float spread = AIR_HEIGHT + 0.45 * pixel;
  vec3 column = 1.0 - exp(-AIR * 45.0 * exp(-height / spread));
  vec3 halo = SUNLIGHT * 0.4 * phase * column * exp(-0.35 * DUSK * sunPath) * smoothstep(-0.07, 0.16, sunCos);
  color = color * inside + halo * (AIR_HEIGHT / spread) * (1.0 - inside);

  gl_FragColor = vec4(color, inside) * uFade;
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** NASA's cloud-free Blue Marble, decoded off the main thread; a procedural map if it is unavailable. */
async function loadDayMap(): Promise<{ map: THREE.Texture; source: EarthSource }> {
  const url = `${import.meta.env.BASE_URL}moon/textures/earth-blue-marble.jpg`;
  try {
    const loader = new THREE.ImageBitmapLoader();
    loader.setOptions({ imageOrientation: 'flipY', premultiplyAlpha: 'none' });
    const map = new THREE.Texture(await loader.loadAsync(url));
    map.flipY = false;
    return { map, source: 'blue-marble' };
  } catch {
    console.warn(`Earth texture ${url} could not be loaded; using the procedural fallback.`);
    return { map: await proceduralEarthTexture(makeSlicer(8)), source: 'procedural' };
  }
}

export class Earth {
  readonly mesh: THREE.Mesh;
  source: EarthSource = 'loading';
  private material: THREE.ShaderMaterial;
  private surface = new THREE.WebGLCubeRenderTarget(SURFACE_FACE, {
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  private dayMap: Promise<THREE.Texture>;
  private baked = false;
  private spin: number;
  /** Disc frame to the globe at zero spin; the spin is applied on top every frame. */
  private discToGlobe: THREE.Matrix4;
  private spinMatrix = new THREE.Matrix4();

  constructor(earthDir: THREE.Vector3, sunDir: THREE.Vector3, equatorial: THREE.Matrix4) {
    const toViewer = earthDir.clone().normalize().negate();
    const right = new THREE.Vector3(0, 1, 0).cross(toViewer).normalize();
    const up = new THREE.Vector3().crossVectors(toViewer, right);
    const discToWorld = new THREE.Matrix4().makeBasis(right, up, toViewer);
    const worldToDisc = discToWorld.clone().transpose();

    // The globe's axis is the celestial pole, so Earth hangs south-up with the right seasonal lean.
    const north = new THREE.Vector3(0, 0, 1).applyMatrix4(equatorial);
    const axisX = new THREE.Vector3(1, 0, 0).applyMatrix4(equatorial);
    const worldToGlobe = new THREE.Matrix4()
      .makeBasis(axisX, north, new THREE.Vector3().crossVectors(axisX, north))
      .transpose();
    this.discToGlobe = worldToGlobe.multiply(discToWorld);
    const facing = new THREE.Vector3(0, 0, 1).applyMatrix4(this.discToGlobe);
    this.spin = Math.atan2(-facing.z, facing.x) - START_LONGITUDE;

    this.material = new THREE.ShaderMaterial({
      vertexShader: EARTH_VERT,
      fragmentShader: EARTH_FRAG,
      uniforms: {
        uDay: { value: null },
        uSurface: { value: this.surface.texture },
        uToGlobe: { value: new THREE.Matrix3() },
        uSun: { value: sunDir.clone().normalize().applyMatrix4(worldToDisc) },
        uFade: { value: 0 },
        uCities: { value: 0.75 },
      },
      transparent: true,
      depthWrite: false,
      premultipliedAlpha: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.mesh.name = 'earth';
    this.mesh.position.copy(toViewer).multiplyScalar(-SKY_DISTANCE);
    this.mesh.quaternion.setFromRotationMatrix(discToWorld);
    this.mesh.scale.setScalar(SKY_DISTANCE * Math.tan(ANGULAR_RADIUS) * QUAD_MARGIN);

    this.dayMap = loadDayMap().then(({ map, source }) => {
      map.colorSpace = THREE.SRGBColorSpace;
      map.wrapS = THREE.RepeatWrapping;
      map.wrapT = THREE.ClampToEdgeWrapping;
      map.minFilter = THREE.LinearMipmapLinearFilter;
      map.generateMipmaps = true;
      map.anisotropy = 8;
      map.needsUpdate = true;
      this.source = source;
      return map;
    });
  }

  /** Bakes the weather and city lights once the day map is in, then lets Earth fade in. */
  async bake(renderer: THREE.WebGLRenderer) {
    const day = await this.dayMap;
    const uFace = { value: new THREE.Matrix3() };
    const storms = stormUniforms();
    const flow = new THREE.WebGLCubeRenderTarget(FLOW_FACE, { depthBuffer: false, type: THREE.HalfFloatType });
    await bakeCube(renderer, flow, uFace, [cubePass(FLOW_BAKE, { uFace, ...storms })]);
    await bakeCube(renderer, this.surface, uFace, [
      cubePass(SURFACE_BAKE, { uFace, uFlow: { value: flow.texture }, uDay: { value: day }, uStorms: storms.uStorms }),
      cityLights({ uFace, uDay: { value: day } }),
    ]);
    flow.dispose();
    this.material.uniforms.uDay.value = day;
    this.baked = true;
  }

  update(dt: number) {
    const u = this.material.uniforms;
    if (this.baked) u.uFade.value = Math.min(1, u.uFade.value + dt * 2);
    this.spin += dt * SPIN_RATE;
    this.spinMatrix.makeRotationY(-this.spin).multiply(this.discToGlobe);
    (u.uToGlobe.value as THREE.Matrix3).setFromMatrix4(this.spinMatrix);
  }
}
