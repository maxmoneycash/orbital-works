/** tsx scripts/world/camera-check.ts
 * Project the tracked point through both real Three.js cameras. */
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { MAP_W, MAP_H } from '../../src/constants';
import { CameraController } from '../../src/interaction/camera-controller';

const viewport = { innerWidth: 358, innerHeight: 800 };
Object.assign(globalThis, { window: viewport });
const globe = new THREE.PerspectiveCamera(45, 358 / 800, 0.01, 10000);
const map = new THREE.OrthographicCamera(-1, 1, 1, -1);
const camera = new CameraController(globe, map);
function resize(width: number, height: number) {
  viewport.innerWidth = width;
  viewport.innerHeight = height;
  globe.aspect = width / height;
  globe.updateProjectionMatrix();
  camera.updateCamera2dProjection();
}

function check(x: number, y: number) {
  globe.updateMatrixWorld();
  map.updateMatrixWorld();
  for (const view of [globe, map]) {
    const center = new THREE.Vector3().project(view);
    const actual = [center.x * viewport.innerWidth / 2, -center.y * viewport.innerHeight / 2];
    const label = view.type + ' ' + actual.join(', ') + ' vs ' + [x, y].join(', ');
    assert(Math.abs(actual[0] - x) < 0.5, label);
    assert(Math.abs(actual[1] - y) < 0.5, label);
    assert(center.unproject(view).length() < 1e-6, 'pointer picks the same target');
  }
}

camera.setViewOffset(0, 173);
camera.updateFrame(0.1, 0, false);
check(0, -173);
camera.updateCamera2dProjection();
check(0, -173);
resize(1210, 800);
camera.setViewOffset(0, 0);
camera.updateFrame(0.1, 0, false);
check(0, 0);
camera.setViewOffset(175, 0);
for (let i = 0; i < 20; i++) camera.updateFrame(0.1, 0, false);
check(-175, 0);
resize(358, 800);
camera.setViewOffset(0, 217);
for (let i = 0; i < 20; i++) camera.updateFrame(0.1, 0, false);
check(0, -217);
camera.setViewOffset(0, 0);
camera.updateFrame(0.1, 0, false);
check(0, 0);
// The mission occupies the right column in landscape. Rotation and opening
// a full-width tool must release the horizontal offset in both projections.
for (const [width, height, side] of [[568, 320, 320], [844, 390, 388], [390, 844, 0]]) {
  resize(width, height);
  const above = side ? 0 : 227;
  camera.setViewOffset(side / 2, above);
  for (let i = 0; i < 20; i++) camera.updateFrame(0.1, 0, false);
  check(-side / 2, -above);
}
console.log('ok   globe, map and pointer alignment after width and panel changes');

// Rotation can precede the ResizeObserver's first measurement. Neither the
// outgoing sheet nor the easing from it should throw the target offscreen.
resize(320, 568);
camera.setViewOffset(0, 375 / 2);
camera.updateFrame(0.1, 0, false);
check(0, -187.5);
resize(568, 320);
camera.setViewOffset(0, 375 / 2);
camera.updateFrame(1 / 60, 0, false);
check(0, -187.5 * 320 / 568);
camera.setViewOffset(0, 258 / 2);
for (let frame = 0; frame < 40; frame++) {
  camera.updateFrame(1 / 60, 0, false);
  const y = -new THREE.Vector3().project(globe).y * viewport.innerHeight / 2;
  assert(y + 160 > 0 && y + 160 < 62, 'target stays in view above the sheet');
  check(0, y);
}
check(0, -129);
console.log('ok   both views keep the target visible through rotation and a late sheet measurement');

// A finger held still after a drag is not a throw.
camera.orbitWithVelocity(24, 0);
const held = camera.targetAngleX;
for (let i = 0; i < 30; i++) camera.updateFrame(1 / 60, 0, false);
assert.equal(camera.targetAngleX, held);
camera.startInertia();
camera.updateFrame(1 / 60, 0, false);
assert.equal(camera.targetAngleX, held, 'releasing after a pause does not restart a swipe');
camera.stopInertia();
camera.orbitWithVelocity(12, 0);
const swiped = camera.targetAngleX;
camera.startInertia();
camera.updateFrame(1 / 60, 0, false);
const released = camera.targetAngleX;
assert(released < swiped, 'a quick swipe still carries on after release');
camera.stopInertia();
camera.updateFrame(0.1, 0, false);
assert.equal(camera.targetAngleX, released, 'an interruption ends momentum');

// Check screen-space displacement at two scales with the sheet still open.
for (const [w, h, offset, zoom] of [[568, 320, 129, 1], [390, 844, 220, 3]]) {
  resize(w, h);
  camera.resetView();
  camera.snapDistance(14 / zoom);
  camera.setTargetZoom2d(zoom);
  camera.setViewOffset(0, offset);
  camera.updateFrame(0.1, 0, false);
  check(0, -offset);
  camera.pan2dWithVelocity(48, 12);
  camera.pan3dWithVelocity(48, 12);
  camera.updateFrame(0.1, 0, false);
  camera.updateFrame(0.1, 0, false);
  check(48, 12 - offset);

  camera.pan2dWithVelocity(48, 0);
  camera.startInertia();
  for (let i = 0; i < 180; i++) camera.updateFrame(1 / 60, 0, false);
  assert(Math.abs(camera.target2d.x) < MAP_W / 2, 'a short flick keeps the map on screen');
}
console.log('ok   touch pans respect screen pixels and only released swipes coast');

// An unlocked map zooms into the point under the fingers, even while
// the camera is easing or the map is sitting beside/above a sheet.
let worstDrift = 0;
for (const [w, h, side, bottom] of [[390, 844, 0, 360], [568, 320, 0, 238], [844, 390, 388, 0]]) {
  resize(w, h);
  camera.resetView();
  camera.setViewOffset(side / 2, bottom / 2);
  for (let i = 0; i < 30; i++) camera.updateFrame(0.1, 0, false);
  const x = (w - side) * 0.75, y = (h - bottom) * 0.4;
  const anchor = new THREE.Vector3(2 * x / w - 1, 1 - 2 * y / h, 0).unproject(map);
  for (const scale of [1.5, 4 / 3, 0.5]) {
    camera.pinchZoom2d(scale, x, y);
    for (let i = 0; i < 40; i++) {
      camera.updateFrame(1 / 60, 0, false);
      const p = anchor.clone().project(map);
      worstDrift = Math.max(worstDrift, Math.hypot((1 + p.x) * w / 2 - x, (1 - p.y) * h / 2 - y));
    }
  }
}
console.log('Map drift during off-center 2× pinch and return:', worstDrift.toFixed(2), 'px');
assert(worstDrift < 0.5);

// InputHandler has already recognized a pinch at 206 px. The rest of a
// slow spread to 240 px arrives as individual moves smaller than one percent.
function spread(pinch: (scale: number) => void) {
  pinch(206 / 200);
  for (let d = 207; d <= 240; d++) pinch(d / (d - 1));
}
camera.resetView();
spread(scale => camera.pinchZoom3d(scale, 1));
spread(scale => camera.pinchZoom2d(scale));
assert(Math.abs(camera.targetDistance - 35 / 1.2) < 1e-6);
assert(Math.abs(camera.targetZoom2d - 1.2) < 1e-6);
camera.enterSkyView(new THREE.Vector3(), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 0));
spread(scale => camera.pinchSkyZoom(scale));
camera.updateFrame(0.1, 0, false);
assert(Math.abs(camera.skyFov - 90 / 1.2) < 1e-6);
console.log('ok   slow pinches accumulate on the globe, map and sky');

// Drag, coast, wheel and pinch must use CSS pixels, even on the wrapped
// copy of a map. Follow locks do not pass an anchor to the zoom controls.
let panError = 0, wheelError = 0, seamError = 0, blank = 0;
for (const [w, h] of [[358, 760], [844, 390], [1440, 900]]) {
  resize(w, h);
  const c = new CameraController(globe, map);
  const step = () => c.updateFrame(0.1, 0, false);
  const pixels = () => h * c.zoom2d / MAP_H;
  for (const zoom of [1, 4]) {
    c.resetView(true);
    c.setTargetZoom2d(zoom);
    step();
    c.pan2d(80, 0);
    step();
    panError = Math.max(panError, Math.abs(c.target2d.x * pixels() + 80));
    const x = Math.round(w * 0.74), y = h / 2;
    const anchor = () => map.left + (map.right - map.left) * x / w;
    const before = anchor();
    c.applyZoom2d(1, x, y);
    step();
    wheelError = Math.max(wheelError, Math.abs(anchor() - before) * pixels());

    c.setTarget2dXY(MAP_W / 2 - 1, 0);
    step();
    const seam = anchor();
    c.pinchZoom2d(2, x, y);
    for (let i = 0; i < 50; i++) {
      c.updateFrame(1 / 60, 0, false);
      const drift = anchor() - seam;
      seamError = Math.max(seamError, Math.abs(drift - Math.round(drift / MAP_W) * MAP_W) * pixels());
    }
    // Travel more than four full turns at each scale, in both directions.
    for (const dir of [-1, 1]) for (let i = 0; i < 48; i++) {
      c.pan2d(dir * MAP_W * pixels() / 10, 0);
      step();
      if (map.left < -1.5 * MAP_W || map.right > 1.5 * MAP_W) blank++;
    }
  }
}
console.log('Worst pan, wheel, date-line pinch error (px), frames beyond the rendered map:',
  ...[panError, wheelError, seamError].map(n => n.toFixed(2)), blank);
assert(Math.max(panError, wheelError, seamError) < 0.5);
assert.equal(blank, 0);
