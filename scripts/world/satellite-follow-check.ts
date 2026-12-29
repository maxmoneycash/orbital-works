// Project the live lock through the real controller, with the tracker frame's
// own choice of target. No renderer, wall clock or catalogue requests.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, Script } from 'node:vm';
import * as THREE from 'three';
import { getMapCoordinates } from '../../src/astro/coordinates';
import { DRAW_SCALE, MAP_W, EARTH_RADIUS_KM } from '../../src/constants';
import { CameraController } from '../../src/interaction/camera-controller';
import { TargetLock, ViewMode } from '../../src/types';

const app = readFileSync('src/app.ts', 'utf8');
const lock = new Script(app.slice(app.indexOf('// Target lock follows'), app.indexOf('if (this.trip) this.advance')));
const screen = { innerWidth: 1280, innerHeight: 800 };
Object.assign(globalThis, { window: screen });
const radius = EARTH_RADIUS_KM + 420;
let centered = 0, samples = 0, visible = 0, globeSamples = 0;
let settled = 0;
let eased = true, steered = true;
for (const [width, height, sheet] of [[1280, 800, 0], [358, 760, 332]]) {
  Object.assign(screen, { innerWidth: width, innerHeight: height });
  for (const still of [false, true]) for (const viewMode of [ViewMode.VIEW_3D, ViewMode.VIEW_2D]) {
    const globe = new THREE.PerspectiveCamera(45, width / height, 0.01, 1e4);
    const map = new THREE.OrthographicCamera(-1, 1, 1, -1);
    const camera = new CameraController(globe, map);
    camera.snapDistance(6);
    camera.setViewOffset(0, sheet / 2);
    camera.updateFrame(0.1, 0, false);
    const currentPos = new THREE.Vector3();
    const uiStore = { lockedSatNoradId: null as number | null };
    const frame = createContext({
      TargetLock, ViewMode, viewMode, camera, uiStore, activeLock: TargetLock.SAT,
      lockedSat: { currentPos, noradId: 25544 }, epoch: 26355, gmstDeg: 0, cfg: { earthRotationOffset: 0 },
      getMapCoordinates, MAP_W, DRAW_SCALE, lockMapPoint: {}, tmpVec3: new THREE.Vector3(),
      moonScene: { update() {} }, orreryCtrl: { isOrreryMode: false }, worldStore: { still },
    });
    function update() {
      lock.runInContext(frame);
      uiStore.lockedSatNoradId = frame.activeLock === TargetLock.SAT ? 25544 : null;
      camera.updateFrame(1 / 60, 0, frame.activeLock === TargetLock.SAT);
    }
    // Begin behind Earth. First approach, then a moving inclined orbit
    // crossing the map seam, and a user-controlled change of viewing angle.
    const isMap = viewMode === ViewMode.VIEW_2D;
    for (let i = 0; i <= 120; i++) {
      const angle = Math.PI * (i / 60 - 0.75);
      currentPos.set(Math.sin(angle), 0.78 * Math.cos(angle), 0.625 * Math.cos(angle)).setLength(radius);
      if (i === 90 && !isMap) camera.orbit(40, 15);
      update();
      if (!i && !still) {
        eased &&= camera.target3d.distanceTo(camera.targetTarget3d) > 0;
        for (let j = 0; j < 90; j++) update();
      }
      const pos = currentPos.clone().divideScalar(DRAW_SCALE);
      if (!isMap) {
        globeSamples++;
        if (globe.position.clone().sub(pos).dot(pos) > 0) visible++;
        if (i === 120) {
          const yaw = Math.atan2(pos.x, pos.z);
          steered &&= Math.abs(Math.sin(camera.targetAngleX - yaw) - Math.sin(-0.2)) < 1e-6;
          assert.equal(camera.targetDistance, 6, 'keep manual zoom');
        }
      }
      const point = getMapCoordinates(currentPos, 0, 0);
      const projection = isMap ? map : globe;
      projection.updateMatrixWorld();
      const ndc = (isMap ? new THREE.Vector3(point.x, -point.y, 0) : pos).project(projection);
      const miss = Math.hypot(ndc.x * width, ndc.y * height - sheet) / 2;
      samples++;
      if (miss < 0.5) centered++;
    }
    // Hiding a followed object releases to Earth. Once that motion has
    // settled, switching projections must not replay the return flight.
    if (!still) {
      frame.activeLock = TargetLock.EARTH;
      for (let i = 0; i < 150; i++) update();
      frame.viewMode = isMap ? ViewMode.VIEW_3D : ViewMode.VIEW_2D;
      update();
      const released = isMap ? camera.target3d.length() : camera.target2d.length();
      if (released < 0.001) settled++;
    }
    // Home should never replay the turns accumulated while following.
    camera.setAngleX(camera.angleX + 20 * Math.PI);
    camera.resetView(still);
    assert(Math.abs(camera.angleX - camera.targetAngleX) <= Math.PI, 'Home takes the short way');
    if (still) {
      assert.equal(camera.angleX, camera.targetAngleX);
      assert.equal(camera.target3d.length(), 0);
      assert.equal(camera.target2d.length(), 0);
      assert.equal(camera.distance, 35);
    }
  }
}
console.log('Centered within half a pixel:', centered, '/', samples, 'on the visible side:', visible, '/', globeSamples);
console.log('First frame settled after releasing Follow and switching views:', settled, '/ 4');
assert.equal(settled, 4);
assert.equal(centered, samples);
assert.equal(visible, globeSamples);
assert(eased, 'approach eases into the lock');
assert(steered, 'preserve drag offset');
assert(app.indexOf('this.satManager.propagatePositions(') < app.indexOf('// Target lock follows'),
  'the camera must use the position that will be drawn this frame');
