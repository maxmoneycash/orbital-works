/** Run the actual tracker input handlers without a WebGL context or a live catalogue. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import * as THREE from 'three';
import { dateToEpoch, epochToGmst, epochToUnix, normalizeEpoch } from '../../src/astro/epoch';
import { latLonToSurface } from '../../src/astro/coordinates';
import { DRAW_SCALE, MAP_W, MAP_H, DEG2RAD, RAD2DEG, EARTH_RADIUS_KM } from '../../src/constants';
import { TargetLock, ViewMode } from '../../src/types';

const app = readFileSync('src/app.ts', 'utf8');
const screen = { innerWidth: 0, innerHeight: 0 };
const observer = { isSet: true, chosen: true, location: { lat: 0, lon: 0 },
  setFromSurface(lat: number, lon: number) { this.location = { lat, lon }; } };
const clock = { epoch: 0, paused: false, warping: false, cancelMotion() { this.warping = false; } };
const ui = { markerVisibility: { observer: true }, hiddenSelectedSats: new Set<number>(), cursorLatLon: { lat: 0, lon: 0 } };
const code = transformSync(app.slice(app.indexOf('export class App')).replace('export class', 'class') + '\nApp', { loader: 'ts', define: { 'import.meta.env.DEV': 'false' } }).code;
const App = runInNewContext(code, {
  THREE, ViewMode, TargetLock, MAP_W, MAP_H, DRAW_SCALE, DEG2RAD, RAD2DEG, EARTH_RADIUS_KM,
  window: screen, observerStore: observer, timeStore: clock, uiStore: ui, latLonToSurface, epochToUnix, epochToGmst,
  normalizeEpoch, chart: { hitRadius: 16 }, feedbackStore: { fire() {} }, FeedbackEvent: {},
});
const mouse = new THREE.Vector2(), ndc = new THREE.Vector2();
const tracker = Object.assign(Object.create(App.prototype), {
  viewMode: ViewMode.VIEW_2D, input: { mousePos: mouse, mouseNDC: ndc, touchCount: 0 },
  activeLock: TargetLock.NONE, orreryCtrl: { isOrreryMode: false }, camera2d: new THREE.OrthographicCamera(),
  census: { group: { visible: false } }, cfg: { earthRotationOffset: 0 }, timeSystem: { getGmstDeg: () => 0 },
  tmpVec3: new THREE.Vector3(), tmpSphere: new THREE.Sphere(), raycaster: new THREE.Raycaster(),
  updateObserverMarker() {}, renderer: { domElement: { style: {} } },
});
let hits = 0, drops = 0, phantom = 0;
for (const [w,h] of [[358,760], [844,390], [1440,900]]) {
  Object.assign(screen, { innerWidth: w, innerHeight: h });
  for (const zoom of [1, 4]) for (const sign of [-1, 1]) {
    const span = MAP_H / zoom;
    const mid = sign * 181 * MAP_W / 360;
    const half = span * w / (2 * h);
    Object.assign(tracker.camera2d, { left: mid - half, right: mid + half, top: span / 2, bottom: -span / 2 });
    observer.location = { lat: 0, lon: -179 * sign };
    mouse.set(w / 2, h / 2);
    if (tracker.hitTestObserver()) hits++;
    // Drop before the next animation frame, across the seam again.
    const dx = -sign * 2 * MAP_W / 360 / span * h;
    mouse.set(w / 2 + dx, h * 0.4);
    ndc.set(2 * dx / w, 0.2);
    tracker.handleObserverDrag();
    if (Math.abs(observer.location.lon - 179 * sign) < 1e-6 && Math.abs(observer.location.lat - 18 / zoom) < 1e-6) drops++;
    observer.chosen = false;
    observer.location = { lat: 0, lon: 0 };
    tracker.camera2d.left = -half;
    tracker.camera2d.right = half;
    mouse.set(w / 2, h / 2);
    if (tracker.hitTestObserver()) phantom++;
    observer.chosen = true;
  }
}
console.log('Wrapped pin hits, same-frame drops and invisible pin hits (12 each):', hits, drops, phantom);

// TLE years are packed into the epoch. A drag past New Year carries the
// calendar date and keeps camera compensation proportional to elapsed time.
let correctTimes = 0, cancelled = 0;
const base = Date.UTC(2027, 0, 1) / 1000;
const tau = 2 * Math.PI;
const period = 86400;
for (const direction of [-1, 1]) {
  clock.epoch = dateToEpoch(new Date((base - direction * 600) * 1000));
  clock.warping = true;
  let m = 0, angle = 0;
  const sat = { noradId: 25544, epochDays: clock.epoch, meanMotion: tau / period, meanAnomaly: 0 };
  Object.assign(tracker, {
    viewMode: ViewMode.VIEW_3D, selectedSats: new Set([sat]), raycaster: { setFromCamera() {} },
    orbitRenderer: { scrubTarget: () => sat, scrubOrbitFromRay: () => ({ M: m }) },
    camera: { angleX: 1, setAngleX(x: number) { angle = x; } },
  });
  assert(tracker.tryStartOrbitScrub());
  if (!clock.warping) cancelled++;
  for (let quarter = 1; quarter <= 8; quarter++) {
    m = (quarter * direction * tau / 4 + 2 * tau) % tau;
    tracker.handleOrbitScrub();
    const want = dateToEpoch(new Date((base + direction * (quarter * period / 4 - 600)) * 1000));
    if (Math.abs(clock.epoch - want) < 1e-9) correctTimes++;
    assert(Math.abs(angle - (1 - direction * quarter * 0.25 * 360.98564736629 * DEG2RAD)) < 1e-7);
  }
}
console.log('Canonical epochs through New Year and superseded warps:', correctTimes, '/16', cancelled, '/2');

// Stationary mouse while switching views or jumping the clock.
const hidden = { noradId: 25544, currentPos: new THREE.Vector3(0, 0, 6800) };
const shown = { noradId: 25545, currentPos: new THREE.Vector3(10, 0, 6800) };
ui.hiddenSelectedSats.add(hidden.noradId);
const globe = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
globe.position.set(0, 0, 10);
globe.updateMatrixWorld();
mouse.set(screen.innerWidth / 2, screen.innerHeight / 2);
ndc.set(0, 0);
let picked;
Object.assign(tracker, { camera3d: globe, raycaster: new THREE.Raycaster(), hoveredSat: hidden,
  satellites: [hidden, shown], selectedSats: new Set([hidden]), toggleSat(sat: unknown) { picked = sat; } });
tracker.detectHover3D();
const hover = tracker.hoveredSat;
tracker.hoveredSat = hidden;
tracker.handleClick({ clientX: mouse.x, clientY: mouse.y });
console.log('Globe hover and pick over a hidden dot:', hover?.noradId, picked?.noradId);
assert.deepEqual([hits, drops, phantom], [12, 12, 0]);
assert.deepEqual([correctTimes, cancelled], [16, 2]);
assert.equal(hover, shown);
assert.equal(picked, shown);

// A pin on the far hemisphere projects to the same point as a near one.
// Reuse the visible marker during a drag, then retire its material on removal.
const { MarkerManager } = await import('../../src/scene/marker-manager');
const noop = () => {};
let labels = 0, retired = 0;
Object.assign(globalThis, { window: screen, document: {
  createElement: () => ({ style: {}, dataset: {}, remove: noop,
    getContext: () => ({ arc: noop, beginPath: noop, lineTo: noop, closePath: noop, fill: noop }) }),
} });
const scene = new THREE.Scene();
const manager = new MarkerManager(scene, [{ id: 'observer', label: 'Observer', color: '#ffffff', defaultVisible: true, markers: [] }],
  { appendChild() { labels++; } } as unknown as HTMLElement);
tracker.markerManager = manager;
for (let i = 0; i < 60; i++) {
  manager.updateGroupMarkers('observer', [{ lat: 0, lon: -90, name: 'Site ' + i }]);
  manager.update(0, 0, globe, 10);
  assert(tracker.hitTestObserver());
}
assert.equal(labels, 1);
(scene.children[0] as THREE.Sprite).material.addEventListener('dispose', () => retired++);
manager.update(180, 0, globe, 10);
assert(!tracker.hitTestObserver());
manager.update(0, 0, globe, 40);
assert(!tracker.hitTestObserver());
manager.updateGroupMarkers('observer', []);
assert.equal(retired, 1);
assert.equal(scene.children.length, 0);

// At wide map scales two copies are visible. The tooltip belongs to the
// actual dot under the pointer, even when another copy is closer to center.
const source = readFileSync('src/ui/ui-updater.ts', 'utf8');
const updaterCode = transformSync(source.slice(source.indexOf('export class UIUpdater')).replace('export class', 'class') + '\nUIUpdater', { loader: 'ts' }).code;
const info = { offsetWidth: 100, offsetHeight: 50, style: { left: '' } };
const label = { hide: noop };
const UIUpdater = runInNewContext(updaterCode, {
  THREE, ViewMode, MAP_W, EARTH_RADIUS_KM, DEG2RAD, MU: 398600, window: screen, document: { querySelectorAll: () => [] },
  observerStore: { isSet: false }, uiStore: { satInfoEl: info, labels: { peri: label, apo: label, aos: label, los: label, tca: label, range: label } },
  getMapCoordinates: () => ({ x: 0, y: 0 }),
});
const updater = new UIUpdater();
let anchored = 0;
for (const [width, height] of [[844, 390], [1440, 900]]) {
  Object.assign(screen, { innerWidth: width, innerHeight: height });
  for (const sign of [-1, 1]) {
    const center = sign * 0.4 * MAP_W;
    const half = 0.75 * MAP_W;
    const pointerX = (sign * MAP_W - center + half) / (2 * half) * width;
    updater.update({ activeSat: null, hoveredSat: shown, selectedSats: new Set(), gmstDeg: 0, cfg: { earthRotationOffset: 0 },
      viewMode: ViewMode.VIEW_2D, camera2d: { left: center - half, right: center + half, top: 1, bottom: -1 },
      pointerX, periSprite3d: {}, apoSprite3d: {} });
    const gap = parseFloat(info.style.left) - pointerX;
    if (Math.min(Math.abs(gap - 15), Math.abs(gap + info.offsetWidth + 15)) < 0.01) anchored++;
  }
}
console.log('Tooltip anchored to the hovered map copy:', anchored, '/4');
assert.equal(anchored, 4);
