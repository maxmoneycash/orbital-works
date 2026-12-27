/** tsx scripts/world/camera-check.ts
 * Project the tracked point through both real Three.js cameras. */
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CameraController } from '../../src/interaction/camera-controller';

const viewport = { innerWidth: 358, innerHeight: 800 };
Object.assign(globalThis, { window: viewport });
const globe = new THREE.PerspectiveCamera(45, 358 / 800, 0.01, 10000);
const map = new THREE.OrthographicCamera(-1, 1, 1, -1);
const camera = new CameraController(globe, map);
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
viewport.innerWidth = 1210;
globe.aspect = viewport.innerWidth / viewport.innerHeight;
globe.updateProjectionMatrix();
camera.setViewOffset(0, 0);
camera.updateFrame(0.1, 0, false);
check(0, 0);
camera.setViewOffset(175, 0);
for (let i = 0; i < 20; i++) camera.updateFrame(0.1, 0, false);
check(-175, 0);
viewport.innerWidth = 358;
globe.aspect = viewport.innerWidth / viewport.innerHeight;
globe.updateProjectionMatrix();
camera.setViewOffset(0, 217);
for (let i = 0; i < 20; i++) camera.updateFrame(0.1, 0, false);
check(0, -217);
camera.setViewOffset(0, 0);
camera.updateFrame(0.1, 0, false);
check(0, 0);
console.log('ok   globe, map and pointer alignment after width and panel changes');
